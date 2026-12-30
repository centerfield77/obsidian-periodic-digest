import type { App } from "obsidian";
import { CollectedActivity, TimeWindow } from "../types";
import { isPathExcluded } from "./localAgents";

export async function collectVaultNoteActivity(params: {
  app: App;
  window: TimeWindow;
  excludeNotePath?: string;
  excludePatterns: string[];
}): Promise<CollectedActivity[]> {
  const { app, window, excludeNotePath, excludePatterns } = params;
  const startMs = window.start.getTime();
  const endMs = window.end.getTime();
  const files = app.vault.getMarkdownFiles();
  const results: CollectedActivity[] = [];

  for (const file of files) {
    if (excludeNotePath && file.path === excludeNotePath) continue;
    if (isPathExcluded(file.path, excludePatterns)) continue;

    const mtime = file.stat.mtime;
    const ctime = file.stat.ctime;
    const createdInWindow = ctime >= startMs && ctime < endMs;
    const modifiedInWindow = mtime >= startMs && mtime < endMs;

    if (!createdInWindow && !modifiedInWindow) continue;

    const action = createdInWindow ? "Created note" : "Updated note";
    const ts = new Date(modifiedInWindow ? mtime : ctime).toISOString();

    results.push({
      source: "obsidian-vault",
      unitId: "vault:notes",
      accountLabel: "Obsidian Vault",
      timestamp: ts,
      title: `[[${file.basename}]]`,
      detail: `${action} (${file.path})`,
    });
  }

  return results
    .sort((a, b) => a.timestamp.localeCompare(b.timestamp))
    .slice(0, 40);
}
