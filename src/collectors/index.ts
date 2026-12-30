import type { App } from "obsidian";
import {
  CollectedActivity,
  DeviceLocalSettings,
  PeriodicDigestSettings,
  TimeWindow,
} from "../types";
import { collectAutoGitHubActivity } from "./githubAuto";
import { collectLocalAgentActivity } from "./localAgents";
import { collectVaultNoteActivity } from "./vaultActivity";
import { collectIcalFeedActivity } from "./ical";

export interface LocalPreCollectionOutcome {
  activities: CollectedActivity[];
  errors: string[];
}

/**
 * Runs zero-config local collection on THIS machine in parallel:
 * 1. Auto-discovered `gh` CLI GitHub accounts
 * 2. Local Claude Code (`~/.claude`) & Antigravity (`~/.gemini/antigravity`) session logs
 * 3. Obsidian Vault notes created/modified in window
 * 4. Optional `.ics` calendar URLs
 */
export async function collectZeroConfigLocalData(params: {
  app: App;
  settings: PeriodicDigestSettings;
  device: DeviceLocalSettings;
  window: TimeWindow;
  excludeNotePath?: string;
}): Promise<LocalPreCollectionOutcome> {
  const { app, settings, device, window, excludeNotePath } = params;
  const tasks: Array<Promise<{ label: string; items: CollectedActivity[] }>> = [];

  if (settings.enableAutoGitHub) {
    tasks.push(
      collectAutoGitHubActivity({
        window,
        ghBinaryOverride: device.binaryPaths.gh,
      }).then((items) => ({ label: "GitHub (gh CLI)", items }))
    );
  }

  if (settings.enableLocalAgentLogs) {
    tasks.push(
      collectLocalAgentActivity({
        deviceConfig: {
          deviceId: device.deviceId,
          label: device.deviceLabel,
          enabled: true,
          enableClaude: true,
          enableAntigravity: true,
          customClaudePath: "",
          customAntigravityPath: "",
        },
        window,
        excludePatterns: settings.excludePathPatterns,
      }).then((items) => ({ label: "Local Agent Logs", items }))
    );
  }

  if (settings.includeVaultActivity) {
    tasks.push(
      collectVaultNoteActivity({
        app,
        window,
        excludeNotePath,
        excludePatterns: settings.excludePathPatterns,
      }).then((items) => ({ label: "Obsidian Vault", items }))
    );
  }

  for (const feed of settings.icalFeeds) {
    if (!feed.enabled || !feed.url.trim()) continue;
    tasks.push(
      collectIcalFeedActivity({ feed, window }).then((items) => ({
        label: `iCal (${feed.label})`,
        items,
      }))
    );
  }

  const settled = await Promise.allSettled(tasks);
  const activities: CollectedActivity[] = [];
  const errors: string[] = [];

  for (const s of settled) {
    if (s.status === "fulfilled") {
      activities.push(...s.value.items);
    } else {
      errors.push(s.reason instanceof Error ? s.reason.message : String(s.reason));
    }
  }

  return {
    activities: activities.sort((a, b) => a.timestamp.localeCompare(b.timestamp)),
    errors,
  };
}
