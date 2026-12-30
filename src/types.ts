export type PeriodType = "daily" | "weekly" | "monthly";

export type LlmProviderType = "agy" | "claude" | "codex" | "custom";

export type UiLanguage = "ja" | "en";

export type TemplateSource = "periodic-notes" | "inline";

export type InsertPlacement =
  | "placeholder"
  | "after-heading"
  | "before-heading"
  | "append";

export interface IcalFeedConfig {
  id: string;
  label: string;
  url: string;
  enabled: boolean;
}

export interface PeriodConfig {
  enabled: boolean;
  autoScheduleEnabled: boolean;
  /** "HH:mm" in local time */
  scheduleTime: string;
  catchUpOnStartup: boolean;
  /** Number of past periods to inspect on startup catch-up (e.g. 3 days, 1 week, 1 month) */
  catchUpLookback: number;
  templateSource: TemplateSource;
  inlineFolder: string;
  inlineFormat: string;
  inlineNoteTemplate: string;
  insertPlacement: InsertPlacement;
  targetHeading: string;
  outputFormatTemplate: string;
  naturalLanguageInstruction: string;
}

export interface PeriodicDigestSettings {
  language: UiLanguage;
  /** Logical day cutoff hour (0-12). E.g. 4 means 04:00 AM -> next 04:00 AM counts as one day. */
  dayBoundaryHour: number;
  weekStart: "monday" | "sunday";
  /** Seconds to wait after Obsidian startup so Obsidian Sync finishes pulling remote edits */
  startupDelaySeconds: number;

  defaultLlmProvider: LlmProviderType;
  llmModelOverride: string;
  customCliCommand: string;
  cliTimeoutSeconds: number;

  /** Let the subscription CLI query its connected MCPs & plugins (Slack, Google Calendar, Docs/Drive) in read-only mode */
  enableAgentIntegrations: boolean;
  /** Automatically discover all logged-in `gh` CLI accounts on this device and fetch commits/PRs/reviews */
  enableAutoGitHub: boolean;
  /** Automatically parse local ~/.claude and ~/.gemini/antigravity session transcripts on this device */
  enableLocalAgentLogs: boolean;
  /** Include notes created/modified in this Obsidian Vault during the day */
  includeVaultActivity: boolean;

  /** Optional paste-only secret iCal (.ics) URLs for calendars not connected via agent plugins */
  icalFeeds: IcalFeedConfig[];

  excludePathPatterns: string[];

  periods: Record<PeriodType, PeriodConfig>;
}

/** Stored in app.saveLocalStorage (NOT synced across devices via Obsidian Sync) */
export interface DeviceLocalSettings {
  deviceId: string;
  deviceLabel: string;
  llmProviderOverride: "inherit" | LlmProviderType;
  binaryPaths: {
    agy: string;
    claude: string;
    codex: string;
    gh: string;
  };
}

export type ActivitySourceType =
  | "github"
  | "claude-local"
  | "antigravity-local"
  | "obsidian-vault"
  | "ical-calendar";

export interface CollectedActivity {
  source: ActivitySourceType;
  unitId: string;
  accountLabel: string;
  timestamp: string;
  title: string;
  detail: string;
  url?: string;
}

export interface LocalDeviceConfig {
  deviceId: string;
  label: string;
  enabled: boolean;
  enableClaude: boolean;
  enableAntigravity: boolean;
  customClaudePath: string;
  customAntigravityPath: string;
}

export interface ManifestDeviceEntry {
  label: string;
  at: string;
  final: boolean;
}

export interface DigestManifest {
  v: 2;
  period: PeriodType;
  key: string;
  /** Maps deviceId -> last collection state on that machine */
  devices: Record<string, ManifestDeviceEntry>;
  /** For weekly/monthly rollups: signature of underlying child notes included */
  childSignatures?: Record<string, string>;
}

export interface TimeWindow {
  periodKey: string;
  start: Date;
  end: Date;
  isPastWindowEnd: boolean;
}
