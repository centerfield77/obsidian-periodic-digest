import type { App } from "obsidian";
import { PeriodicDigestSettings } from "../types";
import {
  detectEffectiveWeekStart,
  findExistingPeriodNote,
} from "../writer/periodicNotes";
import { getMonthlyWindow, getWeeklyWindow } from "../dateUtils";
import { parseDigestBlock } from "../manifest";

export interface RollupChildInput {
  childNotes: Array<{ key: string; kind: "daily" | "weekly"; content: string }>;
  previousPeriodGoals: string;
  completedTasks: string[];
  childSignatures: Record<string, string>;
  missingDailyKeys: string[];
}

function stripDigestHtmlCommentHeader(markdown: string): string {
  return markdown
    .replace(/<!--\s*PERIODIC-DIGEST:START[\s\S]*?-->/g, "")
    .replace(/<!--\s*PERIODIC-DIGEST:END\s*-->/g, "")
    .trim();
}

/**
 * Extracts goal sections from a previous Weekly or Monthly note (e.g. `### 来週やること`, `### 来月やること`, `### Next Week`, `### Goals`).
 */
export function extractGoalSections(noteMarkdown: string): string {
  const cleaned = stripDigestHtmlCommentHeader(noteMarkdown);
  const lines = cleaned.split("\n");
  const captured: string[] = [];
  let capturing = false;
  let captureLevel = 0;

  const goalHeadingPattern =
    /^(#{1,4})\s*(来週やること|来月やること|来月の過ごし方|次週|次月|next\s+week|next\s+month|goals|try|action\s+items)/i;

  for (const line of lines) {
    const headingMatch = /^(#{1,6})\s+/.exec(line);
    if (headingMatch) {
      const level = headingMatch[1].length;
      if (goalHeadingPattern.test(line.trim())) {
        capturing = true;
        captureLevel = level;
        captured.push(line);
        continue;
      } else if (capturing && level <= captureLevel) {
        capturing = false;
      }
    }
    if (capturing) {
      captured.push(line);
    }
  }

  return captured.join("\n").trim();
}

/**
 * Scans vault markdown files for tasks marked done (`- [x] ... ✅ YYYY-MM-DD`) matching `dateKeys`
 * (compatible with `obsidian-tasks-plugin`).
 */
export async function collectCompletedTasksForDates(
  app: App,
  dateKeys: Set<string>
): Promise<string[]> {
  const files = app.vault.getMarkdownFiles();
  const tasks: string[] = [];
  const doneRegex = /^\s*-\s*\[[xX]\]\s+(.+✅\s*(\d{4}-\d{2}-\d{2}).*)$/;

  for (const file of files) {
    let content: string;
    try {
      content = await app.vault.cachedRead(file);
    } catch {
      continue;
    }
    if (!content.includes("✅")) continue;

    for (const line of content.split("\n")) {
      const m = doneRegex.exec(line);
      if (m && dateKeys.has(m[2])) {
        tasks.push(`- [x] ${m[1].trim()} (${file.basename})`);
        if (tasks.length >= 120) return tasks;
      }
    }
  }
  return tasks;
}

export async function gatherWeeklyRollupInputs(params: {
  app: App;
  weekKey: string;
  settings: PeriodicDigestSettings;
}): Promise<RollupChildInput> {
  const { app, weekKey, settings } = params;
  const weekStart = detectEffectiveWeekStart(app, settings);
  const win = getWeeklyWindow(weekKey, weekStart, settings.dayBoundaryHour);

  const childNotes: Array<{ key: string; kind: "daily" | "weekly"; content: string }> = [];
  const childSignatures: Record<string, string> = {};
  const missingDailyKeys: string[] = [];

  for (const dateKey of win.dateKeys) {
    const file = findExistingPeriodNote(app, "daily", dateKey, settings);
    if (!file) {
      missingDailyKeys.push(dateKey);
      continue;
    }
    const raw = await app.vault.cachedRead(file);
    const parsed = parseDigestBlock(raw);
    if (!parsed.found) {
      missingDailyKeys.push(dateKey);
    }
    childSignatures[`daily:${dateKey}`] = `${file.stat.mtime}:${file.stat.size}`;
    childNotes.push({
      key: dateKey,
      kind: "daily",
      content: stripDigestHtmlCommentHeader(raw),
    });
  }

  let previousPeriodGoals = "";
  const prevWeekFile = findExistingPeriodNote(app, "weekly", win.previousWeekKey, settings);
  if (prevWeekFile) {
    const prevRaw = await app.vault.cachedRead(prevWeekFile);
    previousPeriodGoals = extractGoalSections(prevRaw);
  }

  const completedTasks = await collectCompletedTasksForDates(app, new Set(win.dateKeys));

  return {
    childNotes,
    previousPeriodGoals,
    completedTasks,
    childSignatures,
    missingDailyKeys,
  };
}

export async function gatherMonthlyRollupInputs(params: {
  app: App;
  monthKey: string;
  settings: PeriodicDigestSettings;
}): Promise<RollupChildInput> {
  const { app, monthKey, settings } = params;
  const weekStart = detectEffectiveWeekStart(app, settings);
  const win = getMonthlyWindow(monthKey, weekStart, settings.dayBoundaryHour);
  const monthDateSet = new Set(win.dateKeys);

  const childNotes: Array<{ key: string; kind: "daily" | "weekly"; content: string }> = [];
  const childSignatures: Record<string, string> = {};
  const coveredDates = new Set<string>();

  // Prefer Weekly notes first to keep context concise and incorporate handwritten weekly reflections
  for (const weekKey of win.weekKeys) {
    const wFile = findExistingPeriodNote(app, "weekly", weekKey, settings);
    if (!wFile) continue;
    const raw = await app.vault.cachedRead(wFile);
    if (!raw.trim()) continue;

    childSignatures[`weekly:${weekKey}`] = `${wFile.stat.mtime}:${wFile.stat.size}`;
    childNotes.push({
      key: weekKey,
      kind: "weekly",
      content: stripDigestHtmlCommentHeader(raw),
    });

    const wWin = getWeeklyWindow(weekKey, weekStart, settings.dayBoundaryHour);
    wWin.dateKeys.forEach((d) => coveredDates.add(d));
  }

  // Fallback to Daily notes for any dates in the month whose Weekly note doesn't exist yet
  const missingDailyKeys: string[] = [];
  for (const dateKey of win.dateKeys) {
    if (coveredDates.has(dateKey)) continue;
    const dFile = findExistingPeriodNote(app, "daily", dateKey, settings);
    if (!dFile) {
      missingDailyKeys.push(dateKey);
      continue;
    }
    const raw = await app.vault.cachedRead(dFile);
    childSignatures[`daily:${dateKey}`] = `${dFile.stat.mtime}:${dFile.stat.size}`;
    childNotes.push({
      key: dateKey,
      kind: "daily",
      content: stripDigestHtmlCommentHeader(raw),
    });
  }

  let previousPeriodGoals = "";
  const prevMonthFile = findExistingPeriodNote(app, "monthly", win.previousMonthKey, settings);
  if (prevMonthFile) {
    const prevRaw = await app.vault.cachedRead(prevMonthFile);
    previousPeriodGoals = extractGoalSections(prevRaw);
  }

  const completedTasks = await collectCompletedTasksForDates(app, monthDateSet);

  return {
    childNotes,
    previousPeriodGoals,
    completedTasks,
    childSignatures,
    missingDailyKeys,
  };
}
