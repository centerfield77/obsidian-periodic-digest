import { App, Notice } from "obsidian";
import {
  DeviceLocalSettings,
  DigestManifest,
  PeriodType,
  PeriodicDigestSettings,
} from "./types";
import {
  addDays,
  enumerateDateRangeKeys,
  formatDateKey,
  formatMonthKey,
  formatWeekKey,
  getDailyWindow,
  getLogicalDateKey,
  getMonthlyWindow,
  getWeeklyWindow,
  parseDateKey,
} from "./dateUtils";
import {
  createEmptyManifest,
  parseDigestBlock,
  shouldDeviceCollectPeriod,
  upsertDigestBlockInNote,
} from "./manifest";
import { collectZeroConfigLocalData } from "./collectors";
import {
  NO_NEW_ACTIVITY_TOKEN,
  buildDailyPrompt,
  buildRollupPrompt,
} from "./llm/promptBuilder";
import { runSubscriptionLlm } from "./llm/runner";
import {
  detectEffectiveWeekStart,
  findExistingPeriodNote,
  getExpectedPeriodNotePath,
  getOrCreatePeriodNote,
  isObsidianSyncBusy,
} from "./writer/periodicNotes";
import { gatherMonthlyRollupInputs, gatherWeeklyRollupInputs } from "./rollup/aggregator";

export interface DigestRunOutcome {
  period: PeriodType;
  periodKey: string;
  action: "created_or_updated" | "metadata_finalized_only" | "already_up_to_date" | "skipped_empty";
  itemsCollected: number;
  markdown?: string;
  notePath?: string;
  errors: string[];
}

export class DigestOrchestrator {
  private runningKeys = new Set<string>();

  constructor(
    private app: App,
    private getSettings: () => PeriodicDigestSettings,
    private getDeviceSettings: () => DeviceLocalSettings
  ) {}

  async generateDailyDigest(params: {
    dateKey: string;
    force?: boolean;
    dryRun?: boolean;
    silent?: boolean;
  }): Promise<DigestRunOutcome> {
    const { dateKey, force = false, dryRun = false, silent = false } = params;
    const lockKey = `daily:${dateKey}`;
    if (this.runningKeys.has(lockKey)) {
      return {
        period: "daily",
        periodKey: dateKey,
        action: "already_up_to_date",
        itemsCollected: 0,
        errors: [],
      };
    }

    this.runningKeys.add(lockKey);
    try {
      const settings = this.getSettings();
      const device = this.getDeviceSettings();
      const pConfig = settings.periods.daily;
      const now = new Date();
      const window = getDailyWindow(dateKey, settings.dayBoundaryHour, now);

      const expectedNotePath = getExpectedPeriodNotePath(this.app, "daily", dateKey, settings);
      const existingFile = findExistingPeriodNote(this.app, "daily", dateKey, settings);
      const existingNoteText = existingFile ? await this.app.vault.read(existingFile) : "";
      const parsedBlock = parseDigestBlock(existingNoteText);

      const needsRun = shouldDeviceCollectPeriod({
        deviceId: device.deviceId,
        manifest: parsedBlock.manifest,
        isPastWindowEnd: window.isPastWindowEnd,
        force: force || dryRun,
      });

      if (!needsRun && parsedBlock.found) {
        return {
          period: "daily",
          periodKey: dateKey,
          action: "already_up_to_date",
          itemsCollected: 0,
          notePath: expectedNotePath,
          errors: [],
        };
      }

      if (!silent) {
        new Notice(`Periodic Digest: Collecting activity for ${dateKey}…`);
      }

      const localPre = await collectZeroConfigLocalData({
        app: this.app,
        settings,
        device,
        window,
        excludeNotePath: expectedNotePath,
      });

      // Fast path when agent integrations are disabled and local data is completely empty
      if (
        !settings.enableAgentIntegrations &&
        localPre.activities.length === 0 &&
        !force &&
        !dryRun
      ) {
        if (parsedBlock.found && existingFile) {
          const nextManifest = this.markDeviceCollected(
            parsedBlock.manifest || createEmptyManifest("daily", dateKey),
            device,
            window.isPastWindowEnd
          );
          await this.app.vault.process(existingFile, (currentText) =>
            upsertDigestBlockInNote({
              noteContent: currentText,
              manifest: nextManifest,
              digestMarkdown: parsedBlock.innerMarkdown,
              placement: pConfig.insertPlacement,
              targetHeading: pConfig.targetHeading,
            })
          );
          return {
            period: "daily",
            periodKey: dateKey,
            action: "metadata_finalized_only",
            itemsCollected: 0,
            notePath: expectedNotePath,
            errors: localPre.errors,
          };
        }
        return {
          period: "daily",
          periodKey: dateKey,
          action: "skipped_empty",
          itemsCollected: 0,
          errors: localPre.errors,
        };
      }

      // Check if another Mac already contributed to this day's digest.
      // Even when `force` is true (e.g. clicking the ribbon button or forcing backfill on Mac B),
      // we MUST blend with `<existing_digest>` whenever another device contributed so Mac A's exclusive accounts are never wiped!
      const otherDevices = Object.entries(parsedBlock.manifest?.devices || {})
        .filter(([devId]) => devId !== device.deviceId)
        .map(([, info]) => info.label);

      const isCrossDeviceMerge =
        parsedBlock.found &&
        parsedBlock.innerMarkdown.length > 0 &&
        otherDevices.length > 0;

      const handwrittenContext = parsedBlock.found
        ? (
            existingNoteText.slice(0, parsedBlock.startIndex) +
            "\n" +
            existingNoteText.slice(parsedBlock.endIndex)
          ).trim()
        : existingNoteText.trim();

      const prompt = buildDailyPrompt({
        dateKey,
        window,
        periodConfig: pConfig,
        enableAgentIntegrations: settings.enableAgentIntegrations,
        localActivities: localPre.activities,
        handwrittenContext,
        existingDigestToMerge: isCrossDeviceMerge ? parsedBlock.innerMarkdown : undefined,
        existingDeviceLabels: otherDevices,
        currentDeviceLabel: device.deviceLabel,
      });

      if (!silent) {
        new Notice(`Periodic Digest: Summarizing ${dateKey} via AI CLI…`);
      }

      const generatedMarkdown = await runSubscriptionLlm({
        prompt,
        settings,
        device,
        allowReadOnlyIntegrations: settings.enableAgentIntegrations,
      });

      const nextManifest = this.markDeviceCollected(
        parsedBlock.manifest || createEmptyManifest("daily", dateKey),
        device,
        window.isPastWindowEnd
      );

      // In cross-device merge mode, if this second Mac had nothing new to add, keep existing prose untouched!
      if (
        isCrossDeviceMerge &&
        generatedMarkdown.trim() === NO_NEW_ACTIVITY_TOKEN &&
        existingFile &&
        !dryRun
      ) {
        await this.app.vault.process(existingFile, (currentText) =>
          upsertDigestBlockInNote({
            noteContent: currentText,
            manifest: nextManifest,
            digestMarkdown: parsedBlock.innerMarkdown,
            placement: pConfig.insertPlacement,
            targetHeading: pConfig.targetHeading,
          })
        );
        return {
          period: "daily",
          periodKey: dateKey,
          action: "metadata_finalized_only",
          itemsCollected: localPre.activities.length,
          markdown: parsedBlock.innerMarkdown,
          notePath: existingFile.path,
          errors: localPre.errors,
        };
      }

      const finalBody =
        generatedMarkdown.trim() === NO_NEW_ACTIVITY_TOKEN
          ? parsedBlock.innerMarkdown || "(No new activity recorded)"
          : generatedMarkdown;

      if (dryRun) {
        return {
          period: "daily",
          periodKey: dateKey,
          action: "created_or_updated",
          itemsCollected: localPre.activities.length,
          markdown: finalBody,
          errors: localPre.errors,
        };
      }

      const targetFile = await getOrCreatePeriodNote(this.app, "daily", dateKey, settings);
      await this.app.vault.process(targetFile, (currentText) =>
        upsertDigestBlockInNote({
          noteContent: currentText,
          manifest: nextManifest,
          digestMarkdown: finalBody,
          placement: pConfig.insertPlacement,
          targetHeading: pConfig.targetHeading,
        })
      );

      if (!silent) {
        new Notice(`Periodic Digest: Updated ${targetFile.path}`);
      }

      return {
        period: "daily",
        periodKey: dateKey,
        action: "created_or_updated",
        itemsCollected: localPre.activities.length,
        markdown: finalBody,
        notePath: targetFile.path,
        errors: localPre.errors,
      };
    } finally {
      this.runningKeys.delete(lockKey);
    }
  }

  async generateRollupDigest(params: {
    period: "weekly" | "monthly";
    periodKey: string;
    force?: boolean;
    dryRun?: boolean;
    silent?: boolean;
  }): Promise<DigestRunOutcome> {
    const { period, periodKey, force = false, dryRun = false, silent = false } = params;
    const lockKey = `${period}:${periodKey}`;
    if (this.runningKeys.has(lockKey)) {
      return {
        period,
        periodKey,
        action: "already_up_to_date",
        itemsCollected: 0,
        errors: [],
      };
    }

    this.runningKeys.add(lockKey);
    try {
      const settings = this.getSettings();
      const device = this.getDeviceSettings();
      const pConfig = settings.periods[period];
      const weekStart = detectEffectiveWeekStart(this.app, settings);
      const now = new Date();

      const window =
        period === "weekly"
          ? getWeeklyWindow(periodKey, weekStart, settings.dayBoundaryHour, now)
          : getMonthlyWindow(periodKey, weekStart, settings.dayBoundaryHour, now);

      const rollupInput =
        period === "weekly"
          ? await gatherWeeklyRollupInputs({ app: this.app, weekKey: periodKey, settings })
          : await gatherMonthlyRollupInputs({ app: this.app, monthKey: periodKey, settings });

      if (rollupInput.childNotes.length === 0 && rollupInput.completedTasks.length === 0) {
        return {
          period,
          periodKey,
          action: "skipped_empty",
          itemsCollected: 0,
          errors: [],
        };
      }

      const existingFile = findExistingPeriodNote(this.app, period, periodKey, settings);
      const existingText = existingFile ? await this.app.vault.read(existingFile) : "";
      const parsedBlock = parseDigestBlock(existingText);

      // Skip re-running if already finalized AND underlying child notes haven't changed
      if (!force && !dryRun && parsedBlock.found && parsedBlock.manifest?.childSignatures) {
        const prevSigs = JSON.stringify(parsedBlock.manifest.childSignatures);
        const currSigs = JSON.stringify(rollupInput.childSignatures);
        const anyFinal = Object.values(parsedBlock.manifest.devices || {}).some((d) => d.final);
        if (anyFinal && prevSigs === currSigs) {
          return {
            period,
            periodKey,
            action: "already_up_to_date",
            itemsCollected: 0,
            notePath: existingFile?.path,
            errors: [],
          };
        }
      }

      if (!silent) {
        new Notice(`Periodic Digest: Generating ${period} review for ${periodKey}…`);
      }

      const prompt = buildRollupPrompt({
        period,
        periodKey,
        periodConfig: pConfig,
        childNotes: rollupInput.childNotes,
        previousPeriodGoals: rollupInput.previousPeriodGoals,
        completedTasks: rollupInput.completedTasks,
      });

      const generatedMarkdown = await runSubscriptionLlm({
        prompt,
        settings,
        device,
        allowReadOnlyIntegrations: false,
      });

      if (dryRun) {
        return {
          period,
          periodKey,
          action: "created_or_updated",
          itemsCollected: rollupInput.childNotes.length,
          markdown: generatedMarkdown,
          errors: [],
        };
      }

      const nextManifest: DigestManifest = {
        v: 2,
        period,
        key: periodKey,
        devices: {
          ...(parsedBlock.manifest?.devices || {}),
          [device.deviceId]: {
            label: device.deviceLabel,
            at: new Date().toISOString(),
            final: window.isPastWindowEnd,
          },
        },
        childSignatures: rollupInput.childSignatures,
      };

      const targetFile = await getOrCreatePeriodNote(this.app, period, periodKey, settings);
      await this.app.vault.process(targetFile, (currentText) =>
        upsertDigestBlockInNote({
          noteContent: currentText,
          manifest: nextManifest,
          digestMarkdown: generatedMarkdown,
          placement: pConfig.insertPlacement,
          targetHeading: pConfig.targetHeading,
        })
      );

      if (!silent) {
        new Notice(`Periodic Digest: Updated ${targetFile.path}`);
      }

      return {
        period,
        periodKey,
        action: "created_or_updated",
        itemsCollected: rollupInput.childNotes.length,
        markdown: generatedMarkdown,
        notePath: targetFile.path,
        errors: [],
      };
    } finally {
      this.runningKeys.delete(lockKey);
    }
  }

  async runStartupCatchUp(): Promise<void> {
    const settings = this.getSettings();

    let waited = 0;
    while (isObsidianSyncBusy(this.app) && waited < 45_000) {
      await new Promise((r) => window.setTimeout(r, 3000));
      waited += 3000;
    }

    const now = new Date();
    const todayKey = getLogicalDateKey(now, settings.dayBoundaryHour);
    const todayDate = parseDateKey(todayKey);

    if (settings.periods.daily.enabled && settings.periods.daily.catchUpOnStartup) {
      const lookback = Math.max(1, Math.min(14, settings.periods.daily.catchUpLookback || 3));
      for (let offset = lookback; offset >= 1; offset--) {
        const pastDateKey = formatDateKey(addDays(todayDate, -offset));
        try {
          await this.generateDailyDigest({
            dateKey: pastDateKey,
            force: false,
            silent: true,
          });
        } catch (e) {
          console.warn(`[Periodic Digest] Daily catch-up skipped for ${pastDateKey}:`, e);
        }
      }
    }

    if (settings.periods.weekly.enabled && settings.periods.weekly.catchUpOnStartup) {
      const weekStart = detectEffectiveWeekStart(this.app, settings);
      const lookbackWeeks = Math.max(1, Math.min(4, settings.periods.weekly.catchUpLookback || 1));
      for (let w = lookbackWeeks; w >= 1; w--) {
        const pastWeekKey = formatWeekKey(addDays(todayDate, -7 * w), weekStart);
        try {
          await this.generateRollupDigest({
            period: "weekly",
            periodKey: pastWeekKey,
            force: false,
            silent: true,
          });
        } catch (e) {
          console.warn(`[Periodic Digest] Weekly catch-up skipped for ${pastWeekKey}:`, e);
        }
      }
    }

    if (settings.periods.monthly.enabled && settings.periods.monthly.catchUpOnStartup) {
      const prevMonthDate = new Date(todayDate.getFullYear(), todayDate.getMonth() - 1, 1);
      const prevMonthKey = formatMonthKey(prevMonthDate);
      try {
        await this.generateRollupDigest({
          period: "monthly",
          periodKey: prevMonthKey,
          force: false,
          silent: true,
        });
      } catch (e) {
        console.warn(`[Periodic Digest] Monthly catch-up skipped for ${prevMonthKey}:`, e);
      }
    }
  }

  async backfillDateRange(params: {
    startDateKey: string;
    endDateKey: string;
    overwriteExisting: boolean;
    includeRollups: boolean;
    isCancelled?: () => boolean;
    onProgress?: (event: {
      currentStep: number;
      totalSteps: number;
      label: string;
      status: "running" | "updated" | "skipped" | "error";
      detail?: string;
    }) => void;
  }): Promise<{ updatedCount: number; skippedCount: number; errors: string[]; cancelled: boolean }> {
    const {
      startDateKey,
      endDateKey,
      overwriteExisting,
      includeRollups,
      isCancelled,
      onProgress,
    } = params;

    const settings = this.getSettings();
    const weekStart = detectEffectiveWeekStart(this.app, settings);
    const { dateKeys, weekKeys, monthKeys } = enumerateDateRangeKeys(
      startDateKey,
      endDateKey,
      weekStart
    );

    const doWeekly = includeRollups && settings.periods.weekly.enabled;
    const doMonthly = includeRollups && settings.periods.monthly.enabled;
    const totalSteps =
      dateKeys.length + (doWeekly ? weekKeys.length : 0) + (doMonthly ? monthKeys.length : 0);

    let step = 0;
    let updatedCount = 0;
    let skippedCount = 0;
    const allErrors: string[] = [];

    for (const dateKey of dateKeys) {
      if (isCancelled?.()) {
        return { updatedCount, skippedCount, errors: allErrors, cancelled: true };
      }
      step++;
      onProgress?.({
        currentStep: step,
        totalSteps,
        label: `Daily: ${dateKey}`,
        status: "running",
      });

      try {
        const res = await this.generateDailyDigest({
          dateKey,
          force: overwriteExisting,
          silent: true,
        });
        if (res.errors.length > 0) {
          allErrors.push(...res.errors.map((e) => `[${dateKey}] ${e}`));
        }
        if (res.action === "created_or_updated") {
          updatedCount++;
          onProgress?.({
            currentStep: step,
            totalSteps,
            label: `Daily: ${dateKey}`,
            status: "updated",
            detail: res.notePath,
          });
        } else {
          skippedCount++;
          onProgress?.({
            currentStep: step,
            totalSteps,
            label: `Daily: ${dateKey}`,
            status: "skipped",
            detail: res.action,
          });
        }
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        allErrors.push(`[${dateKey}] ${msg}`);
        onProgress?.({
          currentStep: step,
          totalSteps,
          label: `Daily: ${dateKey}`,
          status: "error",
          detail: msg,
        });
      }
    }

    if (doWeekly) {
      for (const weekKey of weekKeys) {
        if (isCancelled?.()) {
          return { updatedCount, skippedCount, errors: allErrors, cancelled: true };
        }
        step++;
        onProgress?.({
          currentStep: step,
          totalSteps,
          label: `Weekly: ${weekKey}`,
          status: "running",
        });

        try {
          const res = await this.generateRollupDigest({
            period: "weekly",
            periodKey: weekKey,
            force: overwriteExisting || updatedCount > 0,
            silent: true,
          });
          if (res.action === "created_or_updated") {
            updatedCount++;
            onProgress?.({
              currentStep: step,
              totalSteps,
              label: `Weekly: ${weekKey}`,
              status: "updated",
              detail: res.notePath,
            });
          } else {
            skippedCount++;
            onProgress?.({
              currentStep: step,
              totalSteps,
              label: `Weekly: ${weekKey}`,
              status: "skipped",
              detail: res.action,
            });
          }
        } catch (e) {
          const msg = e instanceof Error ? e.message : String(e);
          allErrors.push(`[${weekKey}] ${msg}`);
          onProgress?.({
            currentStep: step,
            totalSteps,
            label: `Weekly: ${weekKey}`,
            status: "error",
            detail: msg,
          });
        }
      }
    }

    if (doMonthly) {
      for (const monthKey of monthKeys) {
        if (isCancelled?.()) {
          return { updatedCount, skippedCount, errors: allErrors, cancelled: true };
        }
        step++;
        onProgress?.({
          currentStep: step,
          totalSteps,
          label: `Monthly: ${monthKey}`,
          status: "running",
        });

        try {
          const res = await this.generateRollupDigest({
            period: "monthly",
            periodKey: monthKey,
            force: overwriteExisting || updatedCount > 0,
            silent: true,
          });
          if (res.action === "created_or_updated") {
            updatedCount++;
            onProgress?.({
              currentStep: step,
              totalSteps,
              label: `Monthly: ${monthKey}`,
              status: "updated",
              detail: res.notePath,
            });
          } else {
            skippedCount++;
            onProgress?.({
              currentStep: step,
              totalSteps,
              label: `Monthly: ${monthKey}`,
              status: "skipped",
              detail: res.action,
            });
          }
        } catch (e) {
          const msg = e instanceof Error ? e.message : String(e);
          allErrors.push(`[${monthKey}] ${msg}`);
          onProgress?.({
            currentStep: step,
            totalSteps,
            label: `Monthly: ${monthKey}`,
            status: "error",
            detail: msg,
          });
        }
      }
    }

    return { updatedCount, skippedCount, errors: allErrors, cancelled: false };
  }

  private markDeviceCollected(
    base: DigestManifest,
    device: DeviceLocalSettings,
    isFinal: boolean
  ): DigestManifest {
    return {
      ...base,
      v: 2,
      devices: {
        ...base.devices,
        [device.deviceId]: {
          label: device.deviceLabel,
          at: new Date().toISOString(),
          final: isFinal,
        },
      },
    };
  }
}
