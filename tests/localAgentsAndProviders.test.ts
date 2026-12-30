import { describe, expect, it } from "vitest";
import {
  isPathExcluded,
  parseAntigravityTranscriptJsonl,
  parseClaudeSessionJsonl,
} from "../src/collectors/localAgents";
import { parseIcsEventsForWindow } from "../src/collectors/ical";
import { buildCliInvocation } from "../src/llm/providers";
import { cleanModelOutput } from "../src/llm/runner";
import { createDefaultSettings } from "../src/presets";
import { extractGoalSections } from "../src/rollup/aggregator";

describe("Zero-config collectors, iCal parser, goal extractor & CLI provider specs", () => {
  const window = {
    periodKey: "2026-12-29",
    start: new Date("2026-12-29T00:00:00Z"),
    end: new Date("2026-12-30T00:00:00Z"),
    isPastWindowEnd: false,
  };

  it("parses Claude Code session JSONL and respects excluded paths", () => {
    const sample = [
      JSON.stringify({
        type: "user",
        cwd: "/Users/alice/dev/my-saas",
        timestamp: "2026-12-29T05:00:00Z",
        message: { role: "user", content: "Implement Stripe webhook signature check" },
      }),
      JSON.stringify({
        type: "assistant",
        cwd: "/Users/alice/dev/my-saas",
        timestamp: "2026-12-29T05:02:00Z",
        message: {
          role: "assistant",
          content: [{ type: "text", text: "Added HMAC verification and unit tests." }],
        },
      }),
    ].join("\n");

    const act = parseClaudeSessionJsonl({
      jsonlContent: sample,
      fallbackPath: "/tmp/s.jsonl",
      deviceLabel: "Work Mac",
      unitId: "local:mac-1",
      window,
      excludePatterns: ["nda-client"],
    });

    expect(act).not.toBeNull();
    expect(act?.title).toBe("Claude Code (my-saas)");

    const excluded = parseClaudeSessionJsonl({
      jsonlContent: sample,
      fallbackPath: "/tmp/s.jsonl",
      deviceLabel: "Work Mac",
      unitId: "local:mac-1",
      window,
      excludePatterns: ["my-saas"],
    });
    expect(excluded).toBeNull();
  });

  it("parses Antigravity transcript.jsonl stripping metadata blocks", () => {
    const sample = [
      JSON.stringify({
        step_index: 0,
        type: "USER_INPUT",
        created_at: "2026-12-29T06:24:29Z",
        content:
          "<USER_REQUEST>\nDesign an Obsidian daily digest plugin\n</USER_REQUEST>\n<ADDITIONAL_METADATA>\ntime\n</ADDITIONAL_METADATA>",
      }),
      JSON.stringify({
        step_index: 1,
        type: "PLANNER_RESPONSE",
        created_at: "2026-12-29T06:25:00Z",
        content: "Here is the zero-config plugin architecture.",
      }),
    ].join("\n");

    const act = parseAntigravityTranscriptJsonl({
      jsonlContent: sample,
      filePath: "/Users/alice/.gemini/antigravity/brain/abc/transcript.jsonl",
      deviceLabel: "Personal Mac",
      unitId: "local:mac-2",
      window,
      excludePatterns: [],
    });

    expect(act).not.toBeNull();
    expect(act?.detail).toContain("Design an Obsidian daily digest plugin");
    expect(act?.detail).not.toContain("ADDITIONAL_METADATA");
  });

  it("parses RFC 5545 .ics calendar events within target window", () => {
    const ics = [
      "BEGIN:VCALENDAR",
      "BEGIN:VEVENT",
      "DTSTART:20261229T020000Z",
      "DTEND:20261229T030000Z",
      "SUMMARY:Architecture Sync",
      "DESCRIPTION:Reviewed Q1 roadmap\\nand rollout",
      "END:VEVENT",
      "BEGIN:VEVENT",
      "DTSTART:20261225T020000Z",
      "DTEND:20261225T030000Z",
      "SUMMARY:Old Meeting",
      "END:VEVENT",
      "END:VCALENDAR",
    ].join("\r\n");

    const events = parseIcsEventsForWindow({
      icsText: ics,
      label: "Work Cal",
      unitId: "ical:1",
      window,
    });
    expect(events).toHaveLength(1);
    expect(events[0].title).toBe("Architecture Sync");
    expect(events[0].detail).toContain("Reviewed Q1 roadmap");
  });

  it("extracts previous week/month goal sections and builds read-only CLI invocations", () => {
    const prevWeekly = `## Weekly: 2026年 第31週
### よかったこと
- リリース完了

### 来週やること
- Acme API: アーキテクチャ資料作成
- Orbit CLI: ストリーミングパーサー実装`;

    expect(extractGoalSections(prevWeekly)).toContain("ストリーミングパーサー実装");

    const settings = createDefaultSettings("en");
    const device = {
      deviceId: "dev-1",
      deviceLabel: "Mac",
      llmProviderOverride: "inherit" as const,
      binaryPaths: { agy: "", claude: "", codex: "", gh: "" },
    };

    const agyReadonly = buildCliInvocation({
      provider: "agy",
      prompt: "Summarize day",
      settings,
      device,
      allowReadOnlyIntegrations: true,
    });
    expect(agyReadonly.command).toBe("agy");
    expect(agyReadonly.args).toContain("--settings");
    expect(agyReadonly.args.join(" ")).toContain("gcalendar readonly");

    const claudeReadonly = buildCliInvocation({
      provider: "claude",
      prompt: "Summarize day",
      settings,
      device,
      allowReadOnlyIntegrations: true,
    });
    expect(claudeReadonly.args).toContain("--allowedTools");
    expect(claudeReadonly.args).toContain("mcp__*");

    expect(cleanModelOutput("```markdown\n### Summary\n- Done\n```")).toBe("### Summary\n- Done");
    expect(isPathExcluded("/tmp/periodic-digest-sandbox-xyz/foo", [])).toBe(true);
  });
});
