import { App, TFile, normalizePath } from "obsidian";
import { PeriodType, PeriodicDigestSettings } from "../types";
import {
  formatMomentPattern,
  getStartOfWeekFromKey,
  parseDateKey,
  renderNoteTemplateVariables,
} from "../dateUtils";

export interface ResolvedPeriodNoteSpec {
  folder: string;
  format: string;
  templatePath: string;
  useInlineTemplate: boolean;
  inlineTemplateContent: string;
  weekStart: "monday" | "sunday";
}

const DEFAULT_FORMATS: Record<PeriodType, string> = {
  daily: "YYYY-MM-DD",
  weekly: "gggg-[W]ww",
  monthly: "YYYY-MM",
};

interface PeriodicNotesPluginShape {
  settings?: Record<
    string,
    | {
        enabled?: boolean;
        folder?: string;
        format?: string;
        template?: string;
      }
    | undefined
  >;
}

interface CalendarPluginShape {
  options?: {
    weekStart?: string;
  };
}

interface CoreDailyNotesShape {
  instance?: {
    options?: {
      folder?: string;
      format?: string;
      template?: string;
    };
  };
}

export function detectEffectiveWeekStart(
  app: App,
  settings: PeriodicDigestSettings
): "monday" | "sunday" {
  const calPlugin = (
    app as unknown as { plugins?: { getPlugin?(id: string): CalendarPluginShape | undefined } }
  ).plugins?.getPlugin?.("calendar");

  const calWeekStart = calPlugin?.options?.weekStart?.toLowerCase();
  if (calWeekStart === "monday" || calWeekStart === "sunday") {
    return calWeekStart;
  }
  return settings.weekStart;
}

export function resolvePeriodNoteSpec(
  app: App,
  period: PeriodType,
  settings: PeriodicDigestSettings
): ResolvedPeriodNoteSpec {
  const pConfig = settings.periods[period];
  const weekStart = detectEffectiveWeekStart(app, settings);

  if (pConfig.templateSource === "inline") {
    return {
      folder: (pConfig.inlineFolder || "").trim(),
      format: (pConfig.inlineFormat || "").trim() || DEFAULT_FORMATS[period],
      templatePath: "",
      useInlineTemplate: true,
      inlineTemplateContent: pConfig.inlineNoteTemplate || "",
      weekStart,
    };
  }

  // 1. Check community `periodic-notes` plugin first
  const pnPlugin = (
    app as unknown as {
      plugins?: { getPlugin?(id: string): PeriodicNotesPluginShape | undefined };
    }
  ).plugins?.getPlugin?.("periodic-notes");

  const pnEntry = pnPlugin?.settings?.[period];
  if (pnEntry && pnEntry.enabled !== false) {
    return {
      folder: (pnEntry.folder || "").trim(),
      format: (pnEntry.format || "").trim() || DEFAULT_FORMATS[period],
      templatePath: (pnEntry.template || "").trim(),
      useInlineTemplate: false,
      inlineTemplateContent: pConfig.inlineNoteTemplate || "",
      weekStart,
    };
  }

  // 2. For daily notes, check Obsidian's core `daily-notes` plugin
  if (period === "daily") {
    const coreDaily = (
      app as unknown as {
        internalPlugins?: { getPluginById?(id: string): CoreDailyNotesShape | undefined };
      }
    ).internalPlugins?.getPluginById?.("daily-notes");

    const opts = coreDaily?.instance?.options;
    if (opts) {
      return {
        folder: (opts.folder || "").trim(),
        format: (opts.format || "").trim() || DEFAULT_FORMATS.daily,
        templatePath: (opts.template || "").trim(),
        useInlineTemplate: false,
        inlineTemplateContent: pConfig.inlineNoteTemplate || "",
        weekStart,
      };
    }
  }

  // 3. Fallback to plugin's own inline period settings
  return {
    folder: (pConfig.inlineFolder || "").trim(),
    format: (pConfig.inlineFormat || "").trim() || DEFAULT_FORMATS[period],
    templatePath: "",
    useInlineTemplate: true,
    inlineTemplateContent: pConfig.inlineNoteTemplate || "",
    weekStart,
  };
}

export function anchorDateFromPeriodKey(
  period: PeriodType,
  periodKey: string,
  weekStart: "monday" | "sunday"
): Date {
  if (period === "daily") {
    return parseDateKey(periodKey);
  }
  if (period === "weekly") {
    return getStartOfWeekFromKey(periodKey, weekStart);
  }
  const m = /^(\d{4})-(\d{2})$/.exec(periodKey.trim());
  if (!m) {
    throw new Error(`Invalid month key "${periodKey}". Expected YYYY-MM.`);
  }
  return new Date(Number(m[1]), Number(m[2]) - 1, 1);
}

export function getExpectedPeriodNotePath(
  app: App,
  period: PeriodType,
  periodKey: string,
  settings: PeriodicDigestSettings
): string {
  const spec = resolvePeriodNoteSpec(app, period, settings);
  const anchor = anchorDateFromPeriodKey(period, periodKey, spec.weekStart);
  const formattedName = formatMomentPattern(anchor, spec.format, spec.weekStart);
  const fileName = formattedName.endsWith(".md") ? formattedName : `${formattedName}.md`;
  const combined = spec.folder ? `${spec.folder}/${fileName}` : fileName;
  return normalizePath(combined);
}

export function findExistingPeriodNote(
  app: App,
  period: PeriodType,
  periodKey: string,
  settings: PeriodicDigestSettings
): TFile | null {
  const targetPath = getExpectedPeriodNotePath(app, period, periodKey, settings);
  const abstract = app.vault.getAbstractFileByPath(targetPath);
  return abstract instanceof TFile ? abstract : null;
}

async function ensureFolderExists(app: App, folderPath: string): Promise<void> {
  if (!folderPath) return;
  const parts = normalizePath(folderPath).split("/").filter(Boolean);
  let current = "";
  for (const part of parts) {
    current = current ? `${current}/${part}` : part;
    const existing = app.vault.getAbstractFileByPath(current);
    if (!existing) {
      try {
        await app.vault.createFolder(current);
      } catch {
        // Ignore race if folder was just created
      }
    }
  }
}

async function loadTemplateMarkdown(
  app: App,
  spec: ResolvedPeriodNoteSpec
): Promise<string> {
  if (!spec.useInlineTemplate && spec.templatePath) {
    const candidates = spec.templatePath.endsWith(".md")
      ? [normalizePath(spec.templatePath)]
      : [normalizePath(`${spec.templatePath}.md`), normalizePath(spec.templatePath)];

    for (const candidate of candidates) {
      const file = app.vault.getAbstractFileByPath(candidate);
      if (file instanceof TFile) {
        return app.vault.cachedRead(file);
      }
    }
  }
  return spec.inlineTemplateContent || "";
}

export async function getOrCreatePeriodNote(
  app: App,
  period: PeriodType,
  periodKey: string,
  settings: PeriodicDigestSettings
): Promise<TFile> {
  const existing = findExistingPeriodNote(app, period, periodKey, settings);
  if (existing) return existing;

  const spec = resolvePeriodNoteSpec(app, period, settings);
  const targetPath = getExpectedPeriodNotePath(app, period, periodKey, settings);
  const lastSlash = targetPath.lastIndexOf("/");
  if (lastSlash > 0) {
    await ensureFolderExists(app, targetPath.slice(0, lastSlash));
  }

  const anchor = anchorDateFromPeriodKey(period, periodKey, spec.weekStart);
  const basename = targetPath.split("/").pop()?.replace(/\.md$/i, "") || periodKey;
  const rawTemplate = await loadTemplateMarkdown(app, spec);
  const rendered = rawTemplate
    ? renderNoteTemplateVariables(rawTemplate, anchor, basename, spec.weekStart)
    : "";

  return app.vault.create(targetPath, rendered);
}

/**
 * Checks whether Obsidian's built-in Sync core plugin is currently busy syncing.
 */
export function isObsidianSyncBusy(app: App): boolean {
  try {
    const syncPlugin = (
      app as unknown as {
        internalPlugins?: {
          getPluginById?(id: string): {
            enabled?: boolean;
            instance?: { syncStatus?: string; syncing?: boolean };
          };
        };
      }
    ).internalPlugins?.getPluginById?.("sync");

    if (!syncPlugin?.enabled || !syncPlugin.instance) return false;
    if (syncPlugin.instance.syncing === true) return true;
    const status = (syncPlugin.instance.syncStatus || "").toLowerCase();
    if (status && status !== "fully synced" && status !== "idle" && status !== "paused") {
      return status.includes("sync") || status.includes("download") || status.includes("upload");
    }
    return false;
  } catch {
    return false;
  }
}
