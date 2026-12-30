import { describe, expect, it } from "vitest";
import {
  createEmptyManifest,
  parseDigestBlock,
  shouldDeviceCollectPeriod,
  upsertDigestBlockInNote,
} from "../src/manifest";
import { buildDailyPrompt } from "../src/llm/promptBuilder";
import { createDefaultSettings } from "../src/presets";

describe("Zero-config multi-Mac device manifest & non-destructive note writer", () => {
  it("tracks per-device collection state across 2 Macs without any manual account registry", () => {
    const manifest = createEmptyManifest("daily", "2026-12-29");

    // 1. Evening on Mac A (before 04:00 AM day cutoff -> final: false)
    expect(
      shouldDeviceCollectPeriod({
        deviceId: "dev-mac-a",
        manifest: null,
        isPastWindowEnd: false,
        force: false,
      })
    ).toBe(true);

    manifest.devices["dev-mac-a"] = {
      label: "Work Mac",
      at: "2026-12-29T13:00:00Z",
      final: false,
    };

    // Mac A won't re-run before window end unless forced
    expect(
      shouldDeviceCollectPeriod({
        deviceId: "dev-mac-a",
        manifest,
        isPastWindowEnd: false,
        force: false,
      })
    ).toBe(false);

    // 2. Late night on Mac B: dev-mac-b is not in manifest.devices -> runs automatically to merge delta!
    expect(
      shouldDeviceCollectPeriod({
        deviceId: "dev-mac-b",
        manifest,
        isPastWindowEnd: true,
        force: false,
      })
    ).toBe(true);

    manifest.devices["dev-mac-b"] = {
      label: "Personal Mac",
      at: "2026-12-29T20:30:00Z",
      final: true,
    };

    // Mac B is finalized -> never runs again for 2026-12-29
    expect(
      shouldDeviceCollectPeriod({
        deviceId: "dev-mac-b",
        manifest,
        isPastWindowEnd: true,
        force: false,
      })
    ).toBe(false);

    // 3. Next morning on Mac A (past 04:00 AM window end): runs once to finalize any late-evening work
    expect(
      shouldDeviceCollectPeriod({
        deviceId: "dev-mac-a",
        manifest,
        isPastWindowEnd: true,
        force: false,
      })
    ).toBe(true);

    manifest.devices["dev-mac-a"].final = true;

    expect(
      shouldDeviceCollectPeriod({
        deviceId: "dev-mac-a",
        manifest,
        isPastWindowEnd: true,
        force: false,
      })
    ).toBe(false);
  });

  it("inserts before target heading and updates in-place preserving handwritten sections", () => {
    const initialNote = `[[ルーティン]]
### 今日やること

- [ ] タスクA

### メモ
手書きの重要なメモ

### 日記
深夜3時まで作業した`;

    const manifest = createEmptyManifest("daily", "2026-12-29");
    manifest.devices["dev-mac-a"] = {
      label: "Work Mac",
      at: "2026-12-29T22:00:00Z",
      final: false,
    };

    const updated1 = upsertDigestBlockInNote({
      noteContent: initialNote,
      manifest,
      digestMarkdown: "### 今日の活動まとめ\n- Work PR #12",
      placement: "before-heading",
      targetHeading: "### 日記",
    });

    expect(updated1).toContain("手書きの重要なメモ");
    expect(updated1).toContain("深夜3時まで作業した");
    expect(updated1.indexOf("今日の活動まとめ")).toBeLessThan(updated1.indexOf("### 日記"));

    manifest.devices["dev-mac-b"] = {
      label: "Personal Mac",
      at: "2026-12-30T01:00:00Z",
      final: true,
    };
    const updated2 = upsertDigestBlockInNote({
      noteContent: updated1,
      manifest,
      digestMarkdown: "### 今日の活動まとめ\n- Work PR #12\n- Personal project setup",
      placement: "before-heading",
      targetHeading: "### 日記",
    });

    const parsed = parseDigestBlock(updated2);
    expect(parsed.found).toBe(true);
    expect(Object.keys(parsed.manifest?.devices || {})).toEqual(["dev-mac-a", "dev-mac-b"]);
    expect(parsed.innerMarkdown).toContain("Personal project setup");
    expect(updated2).toContain("手書きの重要なメモ");
    expect(updated2).toContain("深夜3時まで作業した");
  });

  it("instructs LLM to blend shared projects and deduplicate shared PRs during 2nd-Mac merge", () => {
    const settings = createDefaultSettings("ja");
    const prompt = buildDailyPrompt({
      dateKey: "2026-12-29",
      window: {
        periodKey: "2026-12-29",
        start: new Date("2026-12-29T04:00:00+09:00"),
        end: new Date("2026-12-30T04:00:00+09:00"),
        isPastWindowEnd: true,
      },
      periodConfig: settings.periods.daily,
      enableAgentIntegrations: true,
      localActivities: [],
      existingDigestToMerge: "### 今日の活動まとめ\n- **Acme API**: PR #88 作成",
      existingDeviceLabels: ["Work Mac"],
      currentDeviceLabel: "Personal Mac",
    });

    expect(prompt).toContain("BLEND SHARED PROJECTS");
    expect(prompt).toContain("DEDUPLICATE & ENRICH");
    expect(prompt).toContain("Work Mac");
  });
});
