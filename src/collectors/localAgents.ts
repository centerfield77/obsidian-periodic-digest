import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { CollectedActivity, LocalDeviceConfig, TimeWindow } from "../types";

export function isPathExcluded(targetPath: string, patterns: string[]): boolean {
  if (!targetPath) return false;
  const normalized = targetPath.replace(/\\/g, "/").toLowerCase();
  if (normalized.includes("periodic-digest-sandbox-")) return true;

  for (const raw of patterns) {
    const pat = raw.trim().toLowerCase();
    if (!pat) continue;
    if (pat.includes("*")) {
      const regexStr =
        "^" +
        pat
          .replace(/[.+?^${}()|[\]\\]/g, "\\$&")
          .replace(/\*/g, ".*") +
        "$";
      if (new RegExp(regexStr, "i").test(normalized)) return true;
    } else if (normalized.includes(pat.replace(/\\/g, "/"))) {
      return true;
    }
  }
  return false;
}

function listJsonlFilesRecursively(rootDir: string, minMtimeMs: number, maxDepth = 4): string[] {
  const found: string[] = [];
  if (!fs.existsSync(rootDir)) return found;

  function walk(dir: string, depth: number) {
    if (depth > maxDepth) return;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }

    for (const ent of entries) {
      const fullPath = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        walk(fullPath, depth + 1);
      } else if (ent.isFile() && ent.name.endsWith(".jsonl") && !ent.name.endsWith("_full.jsonl")) {
        try {
          const stat = fs.statSync(fullPath);
          if (stat.mtimeMs >= minMtimeMs) {
            found.push(fullPath);
          }
        } catch {
          // ignore unreadable files
        }
      }
    }
  }

  walk(rootDir, 0);
  return found;
}

function extractClaudeTextContent(content: unknown): string {
  if (typeof content === "string") return content.trim();
  if (Array.isArray(content)) {
    return content
      .map((item) => {
        if (item && typeof item === "object" && (item as { type?: string }).type === "text") {
          return String((item as { text?: string }).text || "");
        }
        return "";
      })
      .filter(Boolean)
      .join(" ")
      .trim();
  }
  return "";
}

export function parseClaudeSessionJsonl(params: {
  jsonlContent: string;
  fallbackPath: string;
  deviceLabel: string;
  unitId: string;
  window: TimeWindow;
  excludePatterns: string[];
}): CollectedActivity | null {
  const { jsonlContent, fallbackPath, deviceLabel, unitId, window, excludePatterns } = params;
  const startMs = window.start.getTime();
  const endMs = window.end.getTime();

  let cwd = "";
  const userPrompts: string[] = [];
  let lastAssistantText = "";
  let firstInWindowTs = "";

  for (const line of jsonlContent.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    let obj: Record<string, unknown>;
    try {
      obj = JSON.parse(trimmed) as Record<string, unknown>;
    } catch {
      continue;
    }

    if (typeof obj.cwd === "string" && obj.cwd) {
      cwd = obj.cwd;
    }

    const tsStr = typeof obj.timestamp === "string" ? obj.timestamp : "";
    if (tsStr) {
      const tsMs = Date.parse(tsStr);
      if (!Number.isFinite(tsMs) || tsMs < startMs || tsMs >= endMs) {
        continue;
      }
      if (!firstInWindowTs) firstInWindowTs = tsStr;
    }

    const msg = obj.message as { role?: string; content?: unknown } | undefined;
    const type =
      typeof obj.type === "string"
        ? obj.type
        : typeof msg?.role === "string"
          ? msg.role
          : "";
    if (type === "user") {
      const text = extractClaudeTextContent(msg?.content ?? obj.content);
      if (text && !text.startsWith("<local-command") && userPrompts.length < 8) {
        userPrompts.push(text.replace(/\s+/g, " ").slice(0, 240));
      }
    } else if (type === "assistant") {
      const text = extractClaudeTextContent(msg?.content ?? obj.content);
      if (text) {
        lastAssistantText = text.replace(/\s+/g, " ").slice(0, 320);
      }
    }
  }

  if (!firstInWindowTs || userPrompts.length === 0) {
    return null;
  }

  const projectRef = cwd || fallbackPath;
  if (isPathExcluded(projectRef, excludePatterns)) {
    return null;
  }

  const projectName = cwd ? path.basename(cwd) : path.basename(path.dirname(fallbackPath));
  const detailParts = [`Requests: ${userPrompts.join(" / ")}`];
  if (lastAssistantText) {
    detailParts.push(`Outcome: ${lastAssistantText}`);
  }

  return {
    source: "claude-local",
    unitId,
    accountLabel: deviceLabel,
    timestamp: firstInWindowTs,
    title: `Claude Code (${projectName})`,
    detail: detailParts.join(" | "),
  };
}

function cleanAntigravityUserInput(raw: string): string {
  const match = /<USER_REQUEST>([\s\S]*?)<\/USER_REQUEST>/i.exec(raw);
  const body = match ? match[1] : raw.replace(/<ADDITIONAL_METADATA>[\s\S]*$/i, "");
  return body.replace(/\s+/g, " ").trim();
}

export function parseAntigravityTranscriptJsonl(params: {
  jsonlContent: string;
  filePath: string;
  deviceLabel: string;
  unitId: string;
  window: TimeWindow;
  excludePatterns: string[];
}): CollectedActivity | null {
  const { jsonlContent, filePath, deviceLabel, unitId, window, excludePatterns } = params;
  if (isPathExcluded(filePath, excludePatterns)) {
    return null;
  }

  const startMs = window.start.getTime();
  const endMs = window.end.getTime();
  const userRequests: string[] = [];
  let lastModelReply = "";
  let firstInWindowTs = "";
  const detectedPaths = new Set<string>();

  for (const line of jsonlContent.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    let obj: Record<string, unknown>;
    try {
      obj = JSON.parse(trimmed) as Record<string, unknown>;
    } catch {
      continue;
    }

    const createdAt = typeof obj.created_at === "string" ? obj.created_at : "";
    if (createdAt) {
      const tsMs = Date.parse(createdAt);
      if (!Number.isFinite(tsMs) || tsMs < startMs || tsMs >= endMs) {
        continue;
      }
      if (!firstInWindowTs) firstInWindowTs = createdAt;
    }

    const stepType = typeof obj.type === "string" ? obj.type : "";
    const content = typeof obj.content === "string" ? obj.content : "";

    if (stepType === "USER_INPUT" && content) {
      const cleaned = cleanAntigravityUserInput(content);
      if (cleaned && userRequests.length < 8) {
        userRequests.push(cleaned.slice(0, 240));
      }
    } else if (stepType === "PLANNER_RESPONSE") {
      if (content.trim()) {
        lastModelReply = content.replace(/\s+/g, " ").trim().slice(0, 320);
      }
      const toolCalls = obj.tool_calls as Array<{ args?: Record<string, unknown> }> | undefined;
      for (const tc of toolCalls || []) {
        const p = tc.args?.Path;
        if (typeof p === "string") {
          const cleanP = p.replace(/^"|"$/g, "");
          if (isPathExcluded(cleanP, excludePatterns)) {
            return null;
          }
          detectedPaths.add(cleanP);
        }
      }
    }
  }

  if (!firstInWindowTs || userRequests.length === 0) {
    return null;
  }

  const firstPath = Array.from(detectedPaths)[0];
  const labelHint = firstPath ? path.basename(path.dirname(firstPath)) : "Session";
  const detailParts = [`Requests: ${userRequests.join(" / ")}`];
  if (lastModelReply) {
    detailParts.push(`Outcome: ${lastModelReply}`);
  }

  return {
    source: "antigravity-local",
    unitId,
    accountLabel: deviceLabel,
    timestamp: firstInWindowTs,
    title: `Antigravity (${labelHint})`,
    detail: detailParts.join(" | "),
  };
}

export async function collectLocalAgentActivity(params: {
  deviceConfig: LocalDeviceConfig;
  window: TimeWindow;
  excludePatterns: string[];
}): Promise<CollectedActivity[]> {
  const { deviceConfig, window, excludePatterns } = params;
  const unitId = `local:${deviceConfig.deviceId}`;
  const home = os.homedir();
  const minMtimeMs = window.start.getTime() - 60_000;
  const activities: CollectedActivity[] = [];

  if (deviceConfig.enableClaude) {
    const claudeRoot = deviceConfig.customClaudePath.trim()
      ? deviceConfig.customClaudePath.trim().replace(/^~\//, `${home}/`)
      : path.join(home, ".claude", "projects");

    const files = listJsonlFilesRecursively(claudeRoot, minMtimeMs, 3).slice(0, 60);
    for (const file of files) {
      try {
        const stat = fs.statSync(file);
        if (stat.size > 15 * 1024 * 1024) continue;
        const content = fs.readFileSync(file, "utf8");
        const parsed = parseClaudeSessionJsonl({
          jsonlContent: content,
          fallbackPath: file,
          deviceLabel: deviceConfig.label,
          unitId,
          window,
          excludePatterns,
        });
        if (parsed) activities.push(parsed);
      } catch {
        // skip unreadable transcript
      }
    }
  }

  if (deviceConfig.enableAntigravity) {
    const agyRoots = deviceConfig.customAntigravityPath.trim()
      ? [deviceConfig.customAntigravityPath.trim().replace(/^~\//, `${home}/`)]
      : [
          path.join(home, ".gemini", "antigravity", "brain"),
          path.join(home, ".gemini", "antigravity-cli", "brain"),
        ];

    for (const root of agyRoots) {
      const files = listJsonlFilesRecursively(root, minMtimeMs, 4)
        .filter((f) => path.basename(f) === "transcript.jsonl")
        .slice(0, 60);

      for (const file of files) {
        try {
          const stat = fs.statSync(file);
          if (stat.size > 20 * 1024 * 1024) continue;
          const content = fs.readFileSync(file, "utf8");
          const parsed = parseAntigravityTranscriptJsonl({
            jsonlContent: content,
            filePath: file,
            deviceLabel: deviceConfig.label,
            unitId,
            window,
            excludePatterns,
          });
          if (parsed) activities.push(parsed);
        } catch {
          // skip unreadable transcript
        }
      }
    }
  }

  return activities.sort((a, b) => a.timestamp.localeCompare(b.timestamp));
}
