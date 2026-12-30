import { Notice, Plugin } from "obsidian";
import {
  DeviceLocalSettings,
  PeriodicDigestSettings,
  UiLanguage,
} from "./types";
import { createDefaultSettings } from "./presets";
import {
  loadDeviceLocalSettings,
  saveDeviceLocalSettings,
} from "./deviceStorage";
import { DigestOrchestrator } from "./orchestrator";
import { PeriodicDigestSettingTab } from "./settings";
import { BackfillRangeModal, TargetKeyPromptModal } from "./modals";
import {
  addDays,
  formatDateKey,
  formatMonthKey,
  formatWeekKey,
  getLogicalDateKey,
  parseDateKey,
} from "./dateUtils";
import { detectEffectiveWeekStart } from "./writer/periodicNotes";

function detectInitialLanguage(): UiLanguage {
  try {
    const obsidianLang = window.localStorage?.getItem("language") || "";
    if (obsidianLang.toLowerCase().startsWith("ja")) return "ja";
  } catch {
    // ignore
  }
  return "en";
}

export default class PeriodicDigestPlugin extends Plugin {
  settings: PeriodicDigestSettings = createDefaultSettings("en");
  deviceSettings!: DeviceLocalSettings;
  orchestrator!: DigestOrchestrator;

  private startupTimer: ReturnType<typeof setTimeout> | null = null;
  private wakeCatchUpTimer: ReturnType<typeof setTimeout> | null = null;
  private lastScheduledRuns = new Map<string, string>();
  private lastCatchUpDayKey = "";
  private lastTickEpochMs = Date.now();

  async onload(): Promise<void> {
    await this.loadSettings();
    this.deviceSettings = loadDeviceLocalSettings(this.app);

    this.orchestrator = new DigestOrchestrator(
      this.app,
      () => this.settings,
      () => this.deviceSettings
    );

    this.addSettingTab(new PeriodicDigestSettingTab(this.app, this));

    this.addRibbonIcon("sparkles", "Periodic Digest: Update today's daily digest", () => {
      void this.runTodayDaily();
    });

    this.registerCommands();

    this.registerInterval(
      window.setInterval(() => {
        void this.checkScheduledRuns();
      }, 60_000)
    );

    this.app.workspace.onLayoutReady(() => {
      this.lastCatchUpDayKey = getLogicalDateKey(new Date(), this.settings.dayBoundaryHour);
      const delayMs = Math.max(5, this.settings.startupDelaySeconds || 30) * 1000;
      this.startupTimer = setTimeout(() => {
        void this.orchestrator.runStartupCatchUp();
      }, delayMs);
    });
  }

  onunload(): void {
    if (this.startupTimer) {
      clearTimeout(this.startupTimer);
      this.startupTimer = null;
    }
    if (this.wakeCatchUpTimer) {
      clearTimeout(this.wakeCatchUpTimer);
      this.wakeCatchUpTimer = null;
    }
  }

  async loadSettings(): Promise<void> {
    const defaults = createDefaultSettings(detectInitialLanguage());
    const loaded = (await this.loadData()) as Partial<PeriodicDigestSettings> | null;

    this.settings = {
      ...defaults,
      ...(loaded || {}),
      periods: {
        daily: { ...defaults.periods.daily, ...(loaded?.periods?.daily || {}) },
        weekly: { ...defaults.periods.weekly, ...(loaded?.periods?.weekly || {}) },
        monthly: { ...defaults.periods.monthly, ...(loaded?.periods?.monthly || {}) },
      },
    };
  }

  async saveSettings(): Promise<void> {
    await this.saveData(this.settings);
  }

  saveDeviceSettings(): void {
    saveDeviceLocalSettings(this.app, this.deviceSettings);
  }

  openBackfillModal(): void {
    const todayKey = getLogicalDateKey(new Date(), this.settings.dayBoundaryHour);
    const weekStart = detectEffectiveWeekStart(this.app, this.settings);
    new BackfillRangeModal(
      this.app,
      this.orchestrator,
      todayKey,
      this.settings.language,
      weekStart
    ).open();
  }

  private registerCommands(): void {
    this.addCommand({
      id: "generate-today-daily-digest",
      name: "Generate or update today's daily digest",
      callback: () => void this.runTodayDaily(),
    });

    this.addCommand({
      id: "generate-yesterday-daily-digest",
      name: "Generate or update yesterday's daily digest",
      callback: () => {
        const today = parseDateKey(getLogicalDateKey(new Date(), this.settings.dayBoundaryHour));
        const yesterdayKey = formatDateKey(addDays(today, -1));
        void this.runWithNotice(() =>
          this.orchestrator.generateDailyDigest({
            dateKey: yesterdayKey,
            force: true,
          })
        );
      },
    });

    this.addCommand({
      id: "generate-daily-digest-for-date",
      name: "Generate daily digest for specific date (YYYY-MM-DD)…",
      callback: () => {
        const todayKey = getLogicalDateKey(new Date(), this.settings.dayBoundaryHour);
        new TargetKeyPromptModal(
          this.app,
          "Generate Daily Digest",
          "YYYY-MM-DD",
          todayKey,
          (dateKey) => {
            void this.runWithNotice(() =>
              this.orchestrator.generateDailyDigest({
                dateKey,
                force: true,
              })
            );
          }
        ).open();
      },
    });

    this.addCommand({
      id: "backfill-digests-for-date-range",
      name: "Backfill digests for date range (Start Date -> Today)…",
      callback: () => this.openBackfillModal(),
    });

    this.addCommand({
      id: "generate-this-week-rollup",
      name: "Generate or update this week's weekly review",
      callback: () => {
        const today = parseDateKey(getLogicalDateKey(new Date(), this.settings.dayBoundaryHour));
        const weekStart = detectEffectiveWeekStart(this.app, this.settings);
        const weekKey = formatWeekKey(today, weekStart);
        void this.runWithNotice(() =>
          this.orchestrator.generateRollupDigest({
            period: "weekly",
            periodKey: weekKey,
            force: true,
          })
        );
      },
    });

    this.addCommand({
      id: "generate-last-week-rollup",
      name: "Generate or update last week's weekly review",
      callback: () => {
        const today = parseDateKey(getLogicalDateKey(new Date(), this.settings.dayBoundaryHour));
        const weekStart = detectEffectiveWeekStart(this.app, this.settings);
        const lastWeekKey = formatWeekKey(addDays(today, -7), weekStart);
        void this.runWithNotice(() =>
          this.orchestrator.generateRollupDigest({
            period: "weekly",
            periodKey: lastWeekKey,
            force: true,
          })
        );
      },
    });

    this.addCommand({
      id: "generate-weekly-rollup-for-week",
      name: "Generate weekly review for specific week (YYYY-Www)…",
      callback: () => {
        const today = parseDateKey(getLogicalDateKey(new Date(), this.settings.dayBoundaryHour));
        const weekStart = detectEffectiveWeekStart(this.app, this.settings);
        const weekKey = formatWeekKey(today, weekStart);
        new TargetKeyPromptModal(
          this.app,
          "Generate Weekly Review",
          "YYYY-Www",
          weekKey,
          (targetWeek) => {
            void this.runWithNotice(() =>
              this.orchestrator.generateRollupDigest({
                period: "weekly",
                periodKey: targetWeek,
                force: true,
              })
            );
          }
        ).open();
      },
    });

    this.addCommand({
      id: "generate-this-month-rollup",
      name: "Generate or update this month's monthly review",
      callback: () => {
        const today = parseDateKey(getLogicalDateKey(new Date(), this.settings.dayBoundaryHour));
        const monthKey = formatMonthKey(today);
        void this.runWithNotice(() =>
          this.orchestrator.generateRollupDigest({
            period: "monthly",
            periodKey: monthKey,
            force: true,
          })
        );
      },
    });

    this.addCommand({
      id: "generate-last-month-rollup",
      name: "Generate or update last month's monthly review",
      callback: () => {
        const today = parseDateKey(getLogicalDateKey(new Date(), this.settings.dayBoundaryHour));
        const prevMonth = new Date(today.getFullYear(), today.getMonth() - 1, 1);
        const monthKey = formatMonthKey(prevMonth);
        void this.runWithNotice(() =>
          this.orchestrator.generateRollupDigest({
            period: "monthly",
            periodKey: monthKey,
            force: true,
          })
        );
      },
    });

    this.addCommand({
      id: "generate-monthly-rollup-for-month",
      name: "Generate monthly review for specific month (YYYY-MM)…",
      callback: () => {
        const today = parseDateKey(getLogicalDateKey(new Date(), this.settings.dayBoundaryHour));
        const monthKey = formatMonthKey(today);
        new TargetKeyPromptModal(
          this.app,
          "Generate Monthly Review",
          "YYYY-MM",
          monthKey,
          (targetMonth) => {
            void this.runWithNotice(() =>
              this.orchestrator.generateRollupDigest({
                period: "monthly",
                periodKey: targetMonth,
                force: true,
              })
            );
          }
        ).open();
      },
    });

    this.addCommand({
      id: "run-cross-device-catch-up",
      name: "Run catch-up & cross-device delta sync now",
      callback: async () => {
        new Notice("Periodic Digest: Checking missing digests and cross-device deltas…");
        await this.orchestrator.runStartupCatchUp();
        new Notice("Periodic Digest: Catch-up check complete.");
      },
    });
  }

  private async runTodayDaily(): Promise<void> {
    const todayKey = getLogicalDateKey(new Date(), this.settings.dayBoundaryHour);
    await this.runWithNotice(() =>
      this.orchestrator.generateDailyDigest({
        dateKey: todayKey,
        force: true,
      })
    );
  }

  private async runWithNotice<T extends { errors: string[]; action: string }>(
    fn: () => Promise<T>
  ): Promise<void> {
    try {
      const res = await fn();
      if (res.errors.length > 0) {
        new Notice(`Periodic Digest warnings: ${res.errors.join("; ")}`, 8000);
      } else if (res.action === "skipped_empty") {
        new Notice("Periodic Digest: No activities found for the selected period.");
      }
    } catch (e) {
      new Notice(
        `Periodic Digest error: ${e instanceof Error ? e.message : String(e)}`,
        8000
      );
    }
  }

  private async checkScheduledRuns(): Promise<void> {
    const now = new Date();
    const nowMs = now.getTime();
    const elapsedSinceLastTick = nowMs - this.lastTickEpochMs;
    this.lastTickEpochMs = nowMs;

    const hhmm = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
    const todayKey = getLogicalDateKey(now, this.settings.dayBoundaryHour);
    const todayDate = parseDateKey(todayKey);

    // Trigger catch-up & cross-device delta check when logical day rolls over past dayBoundaryHour (e.g. 04:00)
    // OR when Mac wakes from sleep (interval gap > 5 minutes), even if Obsidian was never quit!
    const dayRolledOver = Boolean(this.lastCatchUpDayKey && this.lastCatchUpDayKey !== todayKey);
    const wokeFromSleep = elapsedSinceLastTick > 5 * 60_000;
    if (dayRolledOver || wokeFromSleep) {
      this.lastCatchUpDayKey = todayKey;
      if (!this.wakeCatchUpTimer) {
        const delayMs = Math.max(5, this.settings.startupDelaySeconds || 30) * 1000;
        this.wakeCatchUpTimer = setTimeout(() => {
          this.wakeCatchUpTimer = null;
          void this.orchestrator.runStartupCatchUp();
        }, delayMs);
      }
    }

    const dCfg = this.settings.periods.daily;
    if (dCfg.enabled && dCfg.autoScheduleEnabled && dCfg.scheduleTime === hhmm) {
      if (this.lastScheduledRuns.get("daily") !== todayKey) {
        this.lastScheduledRuns.set("daily", todayKey);
        try {
          await this.orchestrator.generateDailyDigest({
            dateKey: todayKey,
            force: true,
            silent: true,
          });
        } catch (e) {
          console.warn("[Periodic Digest] Scheduled daily run failed:", e);
        }
      }
    }

    const wCfg = this.settings.periods.weekly;
    const weekStart = detectEffectiveWeekStart(this.app, this.settings);
    const isWeekEndDay = weekStart === "monday" ? now.getDay() === 0 : now.getDay() === 6;
    if (wCfg.enabled && wCfg.autoScheduleEnabled && isWeekEndDay && wCfg.scheduleTime === hhmm) {
      const weekKey = formatWeekKey(todayDate, weekStart);
      if (this.lastScheduledRuns.get("weekly") !== weekKey) {
        this.lastScheduledRuns.set("weekly", weekKey);
        try {
          await this.orchestrator.generateRollupDigest({
            period: "weekly",
            periodKey: weekKey,
            force: true,
            silent: true,
          });
        } catch (e) {
          console.warn("[Periodic Digest] Scheduled weekly run failed:", e);
        }
      }
    }

    const mCfg = this.settings.periods.monthly;
    const tomorrow = addDays(now, 1);
    const isLastDayOfMonth = tomorrow.getDate() === 1;
    if (
      mCfg.enabled &&
      mCfg.autoScheduleEnabled &&
      isLastDayOfMonth &&
      mCfg.scheduleTime === hhmm
    ) {
      const monthKey = formatMonthKey(todayDate);
      if (this.lastScheduledRuns.get("monthly") !== monthKey) {
        this.lastScheduledRuns.set("monthly", monthKey);
        try {
          await this.orchestrator.generateRollupDigest({
            period: "monthly",
            periodKey: monthKey,
            force: true,
            silent: true,
          });
        } catch (e) {
          console.warn("[Periodic Digest] Scheduled monthly run failed:", e);
        }
      }
    }
  }
}
