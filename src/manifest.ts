import { DigestManifest, InsertPlacement, PeriodType } from "./types";

export const MARKER_START_PREFIX = "<!-- PERIODIC-DIGEST:START";
export const MARKER_END = "<!-- PERIODIC-DIGEST:END -->";
export const PLACEHOLDER_TOKEN = "{{ai_digest}}";

export interface ParsedDigestBlock {
  found: boolean;
  manifest: DigestManifest | null;
  innerMarkdown: string;
  startIndex: number;
  endIndex: number;
}

export function parseDigestBlock(markdown: string): ParsedDigestBlock {
  const startRegex = /<!--\s*PERIODIC-DIGEST:START(?:\s+(\{[\s\S]*?\}))?\s*-->/;
  const startMatch = startRegex.exec(markdown);
  if (!startMatch) {
    return {
      found: false,
      manifest: null,
      innerMarkdown: "",
      startIndex: -1,
      endIndex: -1,
    };
  }

  const afterStart = startMatch.index + startMatch[0].length;
  const endRegex = /<!--\s*PERIODIC-DIGEST:END\s*-->/g;
  endRegex.lastIndex = afterStart;
  const endMatch = endRegex.exec(markdown);
  if (!endMatch) {
    return {
      found: false,
      manifest: null,
      innerMarkdown: "",
      startIndex: -1,
      endIndex: -1,
    };
  }

  let manifest: DigestManifest | null = null;
  if (startMatch[1]) {
    try {
      const parsed = JSON.parse(startMatch[1]) as {
        v?: number;
        period?: PeriodType;
        key?: string;
        devices?: DigestManifest["devices"];
        childSignatures?: Record<string, string>;
      };
      if (parsed && parsed.period && parsed.key) {
        manifest = {
          v: 2,
          period: parsed.period,
          key: parsed.key,
          devices: typeof parsed.devices === "object" && parsed.devices ? parsed.devices : {},
          childSignatures: parsed.childSignatures,
        };
      }
    } catch {
      manifest = null;
    }
  }

  const innerMarkdown = markdown.slice(afterStart, endMatch.index).trim();
  const endIndex = endMatch.index + endMatch[0].length;

  return {
    found: true,
    manifest,
    innerMarkdown,
    startIndex: startMatch.index,
    endIndex,
  };
}

export function formatDigestBlock(manifest: DigestManifest, bodyMarkdown: string): string {
  const json = JSON.stringify(manifest);
  const trimmedBody = bodyMarkdown.trim();
  return `${MARKER_START_PREFIX} ${json} -->\n${trimmedBody}\n${MARKER_END}`;
}

export function createEmptyManifest(period: PeriodType, key: string): DigestManifest {
  return {
    v: 2,
    period,
    key,
    devices: {},
  };
}

/**
 * Determines whether THIS device still needs to contribute or finalize its delta for a period note.
 * - If another Mac created the digest (`devices["mac-a"]` exists, `devices["mac-b"]` missing), returns `true` on Mac B!
 * - If this Mac ran earlier before the 04:00 AM day cutoff (`final: false`) and the day has now ended (`isPastWindowEnd`), returns `true` once to finalize!
 * - Once `devices[thisDevice].final === true`, returns `false` so no redundant runs ever fire.
 */
export function shouldDeviceCollectPeriod(params: {
  deviceId: string;
  manifest: DigestManifest | null;
  isPastWindowEnd: boolean;
  force: boolean;
}): boolean {
  const { deviceId, manifest, isPastWindowEnd, force } = params;
  if (force || !manifest) return true;
  const entry = manifest.devices[deviceId];
  if (!entry) return true;
  if (!entry.final && isPastWindowEnd) return true;
  return false;
}

export function upsertDigestBlockInNote(params: {
  noteContent: string;
  manifest: DigestManifest;
  digestMarkdown: string;
  placement: InsertPlacement;
  targetHeading: string;
}): string {
  const { noteContent, manifest, digestMarkdown, placement, targetHeading } = params;
  const renderedBlock = formatDigestBlock(manifest, digestMarkdown);

  const existing = parseDigestBlock(noteContent);
  if (existing.found) {
    return (
      noteContent.slice(0, existing.startIndex) +
      renderedBlock +
      noteContent.slice(existing.endIndex)
    );
  }

  if (noteContent.includes(PLACEHOLDER_TOKEN)) {
    return noteContent.replace(PLACEHOLDER_TOKEN, renderedBlock);
  }

  if (
    (placement === "after-heading" || placement === "before-heading") &&
    targetHeading.trim().length > 0
  ) {
    const escaped = targetHeading.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const headingRegex = new RegExp(`^${escaped}[ \\t]*$`, "m");
    const match = headingRegex.exec(noteContent);
    if (match) {
      if (placement === "before-heading") {
        const before = noteContent.slice(0, match.index).replace(/\s*$/, "");
        const after = noteContent.slice(match.index);
        return `${before ? before + "\n\n" : ""}${renderedBlock}\n\n${after}`;
      } else {
        const lineEnd = match.index + match[0].length;
        const before = noteContent.slice(0, lineEnd);
        const after = noteContent.slice(lineEnd).replace(/^\n*/, "");
        return `${before}\n\n${renderedBlock}${after ? "\n\n" + after : "\n"}`;
      }
    }
  }

  const trimmed = noteContent.replace(/\s*$/, "");
  return trimmed.length > 0 ? `${trimmed}\n\n${renderedBlock}\n` : `${renderedBlock}\n`;
}
