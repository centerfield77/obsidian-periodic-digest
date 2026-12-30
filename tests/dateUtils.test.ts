import { describe, expect, it } from "vitest";
import {
  enumerateDateRangeKeys,
  getDailyWindow,
  getLogicalDateKey,
  getWeeklyWindow,
  renderNoteTemplateVariables,
} from "../src/dateUtils";

describe("dateUtils logical day boundary & Periodic Notes template compatibility", () => {
  it("groups 03:15 AM late-night work into previous logical day when dayBoundaryHour=4", () => {
    const lateNight = new Date(2026, 9, 7, 3, 15, 0); // Oct 7, 2026 03:15 local
    expect(getLogicalDateKey(lateNight, 4)).toBe("2026-10-06");

    const win = getDailyWindow("2026-10-06", 4, lateNight);
    expect(win.isPastWindowEnd).toBe(false);

    const nextMorning = new Date(2026, 9, 7, 9, 0, 0); // Oct 7, 2026 09:00 local
    expect(getDailyWindow("2026-10-06", 4, nextMorning).isPastWindowEnd).toBe(true);
  });

  it("computes ISO week 2026-W40 Monday..Sunday dates matching Periodic Notes", () => {
    const win = getWeeklyWindow("2026-W40", "monday", 4);
    expect(win.dateKeys).toEqual([
      "2026-09-28",
      "2026-09-29",
      "2026-09-30",
      "2026-10-01",
      "2026-10-02",
      "2026-10-03",
      "2026-10-04",
    ]);
    expect(win.previousWeekKey).toBe("2026-W39");
  });

  it("expands Periodic Notes {{monday:YYYY-MM-DD}}..{{sunday:YYYY-MM-DD}} variables", () => {
    const template = `## Weekly: {{date:YYYY}}年 第{{date:ww}}週
月: [[{{monday:YYYY-MM-DD}}]]
日: [[{{sunday:YYYY-MM-DD}}]]`;

    const rendered = renderNoteTemplateVariables(
      template,
      new Date(2026, 8, 28), // 2026-09-28
      "2026-W40",
      "monday"
    );

    expect(rendered).toContain("## Weekly: 2026年 第40週");
    expect(rendered).toContain("月: [[2026-09-28]]");
    expect(rendered).toContain("日: [[2026-10-04]]");
  });

  it("enumerates chronological date, week, and month keys for date-range backfills", () => {
    const range = enumerateDateRangeKeys("2026-09-29", "2026-10-05", "monday");
    expect(range.dateKeys).toEqual([
      "2026-09-29",
      "2026-09-30",
      "2026-10-01",
      "2026-10-02",
      "2026-10-03",
      "2026-10-04",
      "2026-10-05",
    ]);
    expect(range.weekKeys).toEqual(["2026-W40", "2026-W41"]);
    expect(range.monthKeys).toEqual(["2026-09", "2026-10"]);
  });
});
