import { TimeWindow } from "./types";

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

export function formatDateKey(date: Date): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

export function parseDateKey(dateKey: string): Date {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey.trim());
  if (!m) {
    throw new Error(`Invalid date key "${dateKey}". Expected YYYY-MM-DD.`);
  }
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 0, 0, 0, 0);
}

export function addDays(date: Date, days: number): Date {
  const d = new Date(date.getTime());
  d.setDate(d.getDate() + days);
  return d;
}

/**
 * Returns the logical YYYY-MM-DD key for a timestamp given `dayBoundaryHour`.
 * Example: at 2026-12-30 02:30 with dayBoundaryHour = 4, returns "2026-12-29".
 */
export function getLogicalDateKey(now: Date, dayBoundaryHour: number): string {
  const shifted = new Date(now.getTime());
  shifted.setHours(shifted.getHours() - dayBoundaryHour);
  return formatDateKey(shifted);
}

export function getDailyWindow(
  dateKey: string,
  dayBoundaryHour: number,
  now: Date = new Date()
): TimeWindow {
  const base = parseDateKey(dateKey);
  const start = new Date(
    base.getFullYear(),
    base.getMonth(),
    base.getDate(),
    dayBoundaryHour,
    0,
    0,
    0
  );
  const nextDay = addDays(base, 1);
  const end = new Date(
    nextDay.getFullYear(),
    nextDay.getMonth(),
    nextDay.getDate(),
    dayBoundaryHour,
    0,
    0,
    0
  );

  return {
    periodKey: dateKey,
    start,
    end,
    isPastWindowEnd: now.getTime() >= end.getTime(),
  };
}

/**
 * Computes ISO-8601 week year and week number (Monday start) or Sunday-start week year/number.
 */
export function getWeekYearAndNumber(
  date: Date,
  weekStart: "monday" | "sunday" = "monday"
): { weekYear: number; weekNumber: number } {
  if (weekStart === "monday") {
    // ISO 8601 week: week 1 is the week with the first Thursday of the year
    const target = new Date(date.getFullYear(), date.getMonth(), date.getDate());
    const dayNr = (target.getDay() + 6) % 7; // Monday = 0 .. Sunday = 6
    target.setDate(target.getDate() - dayNr + 3); // Nearest Thursday
    const weekYear = target.getFullYear();
    const firstThursday = new Date(weekYear, 0, 4);
    const firstDayNr = (firstThursday.getDay() + 6) % 7;
    firstThursday.setDate(firstThursday.getDate() - firstDayNr + 3);
    const weekNumber =
      1 + Math.round((target.getTime() - firstThursday.getTime()) / (7 * 86400 * 1000));
    return { weekYear, weekNumber };
  } else {
    // US / Sunday-start week (moment `gggg` / `ww` with Sunday start: week 1 contains Jan 1)
    const target = new Date(date.getFullYear(), date.getMonth(), date.getDate());
    const dayNr = target.getDay(); // Sunday = 0 .. Saturday = 6
    const saturday = addDays(target, 6 - dayNr);
    const weekYear = saturday.getFullYear();
    const jan1 = new Date(weekYear, 0, 1);
    const jan1Sunday = addDays(jan1, -jan1.getDay());
    const thisSunday = addDays(target, -dayNr);
    const weekNumber =
      1 + Math.round((thisSunday.getTime() - jan1Sunday.getTime()) / (7 * 86400 * 1000));
    return { weekYear, weekNumber };
  }
}

export function formatWeekKey(
  date: Date,
  weekStart: "monday" | "sunday" = "monday"
): string {
  const { weekYear, weekNumber } = getWeekYearAndNumber(date, weekStart);
  return `${weekYear}-W${pad2(weekNumber)}`;
}

export function getStartOfWeekFromKey(
  weekKey: string,
  weekStart: "monday" | "sunday" = "monday"
): Date {
  const m = /^(\d{4})-W(\d{2})$/i.exec(weekKey.trim());
  if (!m) {
    throw new Error(`Invalid week key "${weekKey}". Expected YYYY-Www.`);
  }
  const year = Number(m[1]);
  const week = Number(m[2]);

  if (weekStart === "monday") {
    const jan4 = new Date(year, 0, 4);
    const dayNr = (jan4.getDay() + 6) % 7;
    const week1Monday = addDays(jan4, -dayNr);
    return addDays(week1Monday, (week - 1) * 7);
  } else {
    const jan1 = new Date(year, 0, 1);
    const week1Sunday = addDays(jan1, -jan1.getDay());
    return addDays(week1Sunday, (week - 1) * 7);
  }
}

export function getWeeklyWindow(
  weekKey: string,
  weekStart: "monday" | "sunday",
  dayBoundaryHour: number,
  now: Date = new Date()
): TimeWindow & { dateKeys: string[]; previousWeekKey: string } {
  const firstDay = getStartOfWeekFromKey(weekKey, weekStart);
  const dateKeys: string[] = [];
  for (let i = 0; i < 7; i++) {
    dateKeys.push(formatDateKey(addDays(firstDay, i)));
  }

  const start = new Date(
    firstDay.getFullYear(),
    firstDay.getMonth(),
    firstDay.getDate(),
    dayBoundaryHour,
    0,
    0,
    0
  );
  const afterLastDay = addDays(firstDay, 7);
  const end = new Date(
    afterLastDay.getFullYear(),
    afterLastDay.getMonth(),
    afterLastDay.getDate(),
    dayBoundaryHour,
    0,
    0,
    0
  );

  const prevWeekStart = addDays(firstDay, -7);
  const previousWeekKey = formatWeekKey(prevWeekStart, weekStart);

  return {
    periodKey: weekKey.toUpperCase(),
    start,
    end,
    isPastWindowEnd: now.getTime() >= end.getTime(),
    dateKeys,
    previousWeekKey,
  };
}

export function formatMonthKey(date: Date): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}`;
}

/**
 * Enumerates every YYYY-MM-DD date key from `startDateKey` to `endDateKey` (inclusive),
 * along with the distinct overlapping Weekly (`YYYY-Www`) and Monthly (`YYYY-MM`) keys in order.
 */
export function enumerateDateRangeKeys(
  startDateKey: string,
  endDateKey: string,
  weekStart: "monday" | "sunday" = "monday",
  maxDays = 93
): { dateKeys: string[]; weekKeys: string[]; monthKeys: string[] } {
  const start = parseDateKey(startDateKey);
  const end = parseDateKey(endDateKey);
  if (start.getTime() > end.getTime()) {
    throw new Error("Start date must be on or before end date.");
  }

  const diffDays = Math.round((end.getTime() - start.getTime()) / (86400 * 1000)) + 1;
  if (diffDays > maxDays) {
    throw new Error(`Date range is ${diffDays} days; maximum per batch is ${maxDays} days.`);
  }

  const dateKeys: string[] = [];
  const weekSet = new Set<string>();
  const monthSet = new Set<string>();

  let cursor = new Date(start.getTime());
  while (cursor.getTime() <= end.getTime()) {
    dateKeys.push(formatDateKey(cursor));
    weekSet.add(formatWeekKey(cursor, weekStart));
    monthSet.add(formatMonthKey(cursor));
    cursor = addDays(cursor, 1);
  }

  return {
    dateKeys,
    weekKeys: Array.from(weekSet),
    monthKeys: Array.from(monthSet),
  };
}

export function getMonthlyWindow(
  monthKey: string,
  weekStart: "monday" | "sunday",
  dayBoundaryHour: number,
  now: Date = new Date()
): TimeWindow & { dateKeys: string[]; weekKeys: string[]; previousMonthKey: string } {
  const m = /^(\d{4})-(\d{2})$/.exec(monthKey.trim());
  if (!m) {
    throw new Error(`Invalid month key "${monthKey}". Expected YYYY-MM.`);
  }
  const year = Number(m[1]);
  const monthIdx = Number(m[2]) - 1;
  const firstDay = new Date(year, monthIdx, 1);
  const nextMonthFirstDay = new Date(year, monthIdx + 1, 1);

  const dateKeys: string[] = [];
  const weekKeySet = new Set<string>();
  let cursor = new Date(firstDay.getTime());
  while (cursor.getTime() < nextMonthFirstDay.getTime()) {
    dateKeys.push(formatDateKey(cursor));
    weekKeySet.add(formatWeekKey(cursor, weekStart));
    cursor = addDays(cursor, 1);
  }

  const start = new Date(year, monthIdx, 1, dayBoundaryHour, 0, 0, 0);
  const end = new Date(
    nextMonthFirstDay.getFullYear(),
    nextMonthFirstDay.getMonth(),
    1,
    dayBoundaryHour,
    0,
    0,
    0
  );

  const prevMonthDate = new Date(year, monthIdx - 1, 1);
  const previousMonthKey = formatMonthKey(prevMonthDate);

  return {
    periodKey: monthKey,
    start,
    end,
    isPastWindowEnd: now.getTime() >= end.getTime(),
    dateKeys,
    weekKeys: Array.from(weekKeySet),
    previousMonthKey,
  };
}

/**
 * Formats a limited subset of Moment.js tokens commonly used in Periodic Notes / Daily Notes
 * (`YYYY`, `gggg`, `GGGG`, `YY`, `MM`, `M`, `DD`, `D`, `ww`, `WW`, `w`, `[literal]`).
 */
export function formatMomentPattern(
  date: Date,
  pattern: string,
  weekStart: "monday" | "sunday" = "monday"
): string {
  const { weekYear, weekNumber } = getWeekYearAndNumber(date, weekStart);
  const tokens: Record<string, string> = {
    YYYY: String(date.getFullYear()),
    gggg: String(weekYear),
    GGGG: String(weekYear),
    YY: String(date.getFullYear()).slice(-2),
    MM: pad2(date.getMonth() + 1),
    M: String(date.getMonth() + 1),
    DD: pad2(date.getDate()),
    D: String(date.getDate()),
    ww: pad2(weekNumber),
    WW: pad2(weekNumber),
    w: String(weekNumber),
    W: String(weekNumber),
  };

  return pattern.replace(
    /\[([^\]]*)\]|YYYY|gggg|GGGG|YY|MM|DD|ww|WW|M|D|w|W/g,
    (match, literal) => {
      if (literal !== undefined) return literal as string;
      return tokens[match] ?? match;
    }
  );
}

/**
 * Expands Periodic Notes & core Templates syntax (`{{date:FORMAT}}`, `{{monday:FORMAT}}`..`{{sunday:FORMAT}}`, `{{title}}`).
 */
export function renderNoteTemplateVariables(
  template: string,
  anchorDate: Date,
  title: string,
  weekStart: "monday" | "sunday" = "monday"
): string {
  const weekKey = formatWeekKey(anchorDate, weekStart);
  const weekFirstDay = getStartOfWeekFromKey(weekKey, weekStart);

  // Map weekday name -> offset relative to Monday-based or Sunday-based week
  const weekdayMap: Record<string, Date> = {};
  for (let i = 0; i < 7; i++) {
    const d = addDays(weekFirstDay, i);
    const names = [
      "sunday",
      "monday",
      "tuesday",
      "wednesday",
      "thursday",
      "friday",
      "saturday",
    ];
    weekdayMap[names[d.getDay()]] = d;
  }

  return template
    .replace(/\{\{\s*title\s*\}\}/gi, title)
    .replace(/\{\{\s*date(?::([^}]+))?\s*\}\}/gi, (_, fmt?: string) =>
      formatMomentPattern(anchorDate, (fmt || "YYYY-MM-DD").trim(), weekStart)
    )
    .replace(
      /\{\{\s*(monday|tuesday|wednesday|thursday|friday|saturday|sunday)(?::([^}]+))?\s*\}\}/gi,
      (_, dayName: string, fmt?: string) => {
        const target = weekdayMap[dayName.toLowerCase()] || anchorDate;
        return formatMomentPattern(target, (fmt || "YYYY-MM-DD").trim(), weekStart);
      }
    );
}
