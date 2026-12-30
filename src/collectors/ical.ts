import { requestUrl } from "obsidian";
import { CollectedActivity, IcalFeedConfig, TimeWindow } from "../types";

function parseIcsDate(rawVal: string): Date | null {
  const val = rawVal.trim();
  // Format: YYYYMMDDTHHMMSSZ or YYYYMMDDTHHMMSS or YYYYMMDD
  const dtMatch = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?$/.exec(val);
  if (!dtMatch) return null;

  const year = Number(dtMatch[1]);
  const month = Number(dtMatch[2]) - 1;
  const day = Number(dtMatch[3]);
  const hour = dtMatch[4] ? Number(dtMatch[4]) : 0;
  const min = dtMatch[5] ? Number(dtMatch[5]) : 0;
  const sec = dtMatch[6] ? Number(dtMatch[6]) : 0;
  const isUtc = dtMatch[7] === "Z";

  if (isUtc) {
    return new Date(Date.UTC(year, month, day, hour, min, sec));
  }
  return new Date(year, month, day, hour, min, sec);
}

function unescapeIcsText(s: string): string {
  return s
    .replace(/\\n/gi, " ")
    .replace(/\\,/g, ",")
    .replace(/\\;/g, ";")
    .replace(/\\\\/g, "\\")
    .replace(/\s+/g, " ")
    .trim();
}

export function parseIcsEventsForWindow(params: {
  icsText: string;
  label: string;
  unitId: string;
  window: TimeWindow;
}): CollectedActivity[] {
  const { icsText, label, unitId, window } = params;
  // Unfold RFC 5545 folded lines (CRLF + space/tab)
  const unfolded = icsText.replace(/\r?\n[ \t]/g, "");
  const lines = unfolded.split(/\r?\n/);

  const startMs = window.start.getTime();
  const endMs = window.end.getTime();
  const results: CollectedActivity[] = [];

  let inEvent = false;
  let summary = "";
  let description = "";
  let status = "";
  let dtStart: Date | null = null;
  let dtEnd: Date | null = null;

  for (const line of lines) {
    if (line === "BEGIN:VEVENT") {
      inEvent = true;
      summary = "";
      description = "";
      status = "";
      dtStart = null;
      dtEnd = null;
      continue;
    }
    if (line === "END:VEVENT") {
      if (inEvent && dtStart && status.toUpperCase() !== "CANCELLED") {
        const sMs = dtStart.getTime();
        const eMs = dtEnd ? dtEnd.getTime() : sMs;
        // Include event if it overlaps with [window.start, window.end)
        if (sMs < endMs && eMs > startMs) {
          results.push({
            source: "ical-calendar",
            unitId,
            accountLabel: label,
            timestamp: dtStart.toISOString(),
            title: summary || "(Calendar Event)",
            detail: description ? description.slice(0, 280) : "Scheduled event",
          });
        }
      }
      inEvent = false;
      continue;
    }
    if (!inEvent) continue;

    const colonIdx = line.indexOf(":");
    if (colonIdx <= 0) continue;
    const propKey = line.slice(0, colonIdx).split(";")[0].toUpperCase();
    const propVal = line.slice(colonIdx + 1);

    if (propKey === "SUMMARY") {
      summary = unescapeIcsText(propVal);
    } else if (propKey === "DESCRIPTION") {
      description = unescapeIcsText(propVal);
    } else if (propKey === "STATUS") {
      status = propVal.trim();
    } else if (propKey === "DTSTART") {
      dtStart = parseIcsDate(propVal);
    } else if (propKey === "DTEND") {
      dtEnd = parseIcsDate(propVal);
    }
  }

  return results.sort((a, b) => a.timestamp.localeCompare(b.timestamp));
}

export async function collectIcalFeedActivity(params: {
  feed: IcalFeedConfig;
  window: TimeWindow;
}): Promise<CollectedActivity[]> {
  const { feed, window } = params;
  const url = feed.url.trim().replace(/^webcal:\/\//i, "https://");
  if (!url) return [];

  const resp = await requestUrl({ url, method: "GET" });
  return parseIcsEventsForWindow({
    icsText: resp.text,
    label: feed.label || "Calendar",
    unitId: `ical:${feed.id}`,
    window,
  });
}
