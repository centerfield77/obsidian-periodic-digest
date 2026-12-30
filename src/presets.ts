import { PeriodConfig, PeriodType, PeriodicDigestSettings, UiLanguage } from "./types";

export interface PromptPreset {
  id: string;
  name: Record<UiLanguage, string>;
  period: PeriodType;
  outputFormatTemplate: Record<UiLanguage, string>;
  naturalLanguageInstruction: Record<UiLanguage, string>;
}

export const PROMPT_PRESETS: PromptPreset[] = [
  {
    id: "daily-project-worklog",
    period: "daily",
    name: {
      ja: "案件・プロジェクト別ワークログ（標準）",
      en: "Project-grouped Worklog (Default)",
    },
    outputFormatTemplate: {
      ja: `### 今日の活動まとめ

#### プロジェクト・領域別の進捗
- **{{プロジェクト / アカウント名}}**
  - やったこと・成果・意思決定の要約

#### ミーティング・議論ハイライト（Slack / Docs / Calendar）
- 

#### 明日への引き継ぎ・残タスク
- [ ] `,
      en: `### Daily Activity Digest

#### Progress by Project / Account
- **{{Account / Project}}**
  - Key work, PRs/commits, and decisions

#### Meetings & Discussions (Slack / Docs / Calendar)
- 

#### Follow-ups & Next Actions
- [ ] `,
    },
    naturalLanguageInstruction: {
      ja: "アカウントやプロジェクト（会社・副業・個人など）ごとに分類して整理してください。単なるコミットや発言の羅列ではなく、『何の目的で何をやり、何が決まったか・どこまで進んだか』が後から読んでひと目でわかるようにまとめてください。Slackの挨拶やスタンプ程度の短文返信は無視してください。",
      en: "Group activities by account/workspace and project. Focus on intent, outcomes, and decisions rather than listing raw commits verbatim. Ignore trivial Slack greetings or single-word acknowledgments.",
    },
  },
  {
    id: "daily-timeline",
    period: "daily",
    name: {
      ja: "時系列アクティビティ日記",
      en: "Chronological Timeline Diary",
    },
    outputFormatTemplate: {
      ja: `### 今日のタイムラインと振り返り

#### 時間帯別の動き
- **午前**: 
- **午後**: 
- **夜・深夜**: 

#### 主なアウトプット・決定事項
- `,
      en: `### Daily Timeline & Highlights

#### Flow of the Day
- **Morning**: 
- **Afternoon**: 
- **Evening / Late Night**: 

#### Key Outputs & Decisions
- `,
    },
    naturalLanguageInstruction: {
      ja: "1日の流れが時系列で思い出せるように、午前・午後・夜（深夜作業含む）の動きと主なアウトプットを自然な日本語でまとめてください。",
      en: "Summarize how the day unfolded chronologically across morning, afternoon, and evening/late-night sessions, highlighting key outputs.",
    },
  },
  {
    id: "weekly-reflection",
    period: "weekly",
    name: {
      ja: "週次振り返り・目標対比（標準）",
      en: "Weekly Reflection & Goal Check (Default)",
    },
    outputFormatTemplate: {
      ja: `### 今週の活動サマリー（AI集計）

#### 案件・領域別の主な進捗
- 

#### 先週の「来週やること」に対する達成状況
- 

#### 手書きメモ・日記からのハイライト（出来事・気づき）
- 

#### 来週に向けた課題・持ち越しタスク
- `,
      en: `### Weekly Activity Rollup

#### Accomplishments by Project / Area
- 

#### Progress vs. Last Week's Goals
- 

#### Personal Notes & Diary Highlights
- 

#### Carry-over Tasks & Focus for Next Week
- `,
    },
    naturalLanguageInstruction: {
      ja: "今週7日分のDailyノート（AI活動まとめ＋手書きのメモ・日記・タスク）と、前週の『来週やること』を突き合わせて振り返りやすい材料を整理してください。客観的な開発・業務の進捗だけでなく、手書きの日記やメモに書かれたプライベートの出来事や感情・悩みも優しく拾い上げてください。",
      en: "Synthesize the 7 daily notes (both objective logs and handwritten notes/diary entries) alongside last week's planned goals. Highlight both work accomplishments and personal milestones or reflections.",
    },
  },
  {
    id: "weekly-kpt",
    period: "weekly",
    name: {
      ja: "KPT（Keep / Problem / Try）週次レビュー",
      en: "KPT (Keep / Problem / Try) Weekly Review",
    },
    outputFormatTemplate: {
      ja: `### 今週の KPT レビュー（AI下書き）

#### Keep（よかったこと・続けたいこと）
- 

#### Problem（詰まったこと・課題・反省）
- 

#### Try（来週試すこと・アクション）
- `,
      en: `### Weekly KPT Review

#### Keep
- 

#### Problem
- 

#### Try
- `,
    },
    naturalLanguageInstruction: {
      ja: "1週間の活動ログと手書き日記から、うまく進んだこと（Keep）、時間が溶けた箇所や反省点・未消化タスク（Problem）、来週に向けた改善アクション（Try）を抽出してください。",
      en: "Extract what went well (Keep), blockers or shortfalls (Problem), and concrete next experiments/actions (Try) from the week's notes.",
    },
  },
  {
    id: "monthly-reflection",
    period: "monthly",
    name: {
      ja: "月次振り返り・時間配分レビュー（標準）",
      en: "Monthly Retrospective & Balance Review (Default)",
    },
    outputFormatTemplate: {
      ja: `### 今月の活動サマリー（AI集計）

#### 今月の主な成果トップ3〜5
- 

#### プロジェクト・領域ごとの稼働バランスと進捗
- 

#### 先月の「来月やること」に対する達成・未達
- 

#### プライベートの出来事・コンディション振り返り
- `,
      en: `### Monthly Retrospective Rollup

#### Top 3-5 Achievements This Month
- 

#### Project & Area Balance
- 

#### Progress vs. Last Month's Goals
- 

#### Personal Highlights & Energy / Focus Trends
- `,
    },
    naturalLanguageInstruction: {
      ja: "1ヶ月分のWeeklyノート（および不足週のDailyノート）と前月の目標をもとに、今月達成できた大きな成果、どの案件に集中しどこが手薄になったかのバランス、プライベートや体調・集中力の波が俯瞰できるように自分向けの自然な日本語でまとめてください。",
      en: "Synthesize all weekly and daily notes from the month plus last month's goals. Highlight major deliverables, time/attention balance across projects, goal completion, and personal wellbeing trends.",
    },
  },
];

export function createDefaultSettings(lang: UiLanguage = "ja"): PeriodicDigestSettings {
  const dailyPreset = PROMPT_PRESETS.find((p) => p.id === "daily-project-worklog")!;
  const weeklyPreset = PROMPT_PRESETS.find((p) => p.id === "weekly-reflection")!;
  const monthlyPreset = PROMPT_PRESETS.find((p) => p.id === "monthly-reflection")!;

  const daily: PeriodConfig = {
    enabled: true,
    autoScheduleEnabled: false,
    scheduleTime: "22:00",
    catchUpOnStartup: true,
    catchUpLookback: 3,
    templateSource: "periodic-notes",
    inlineFolder: "Daily",
    inlineFormat: "YYYY-MM-DD",
    inlineNoteTemplate: `# {{date:YYYY-MM-DD}}\n\n### メモ\n\n\n{{ai_digest}}\n`,
    insertPlacement: "append",
    targetHeading: "### 日記",
    outputFormatTemplate: dailyPreset.outputFormatTemplate[lang],
    naturalLanguageInstruction: dailyPreset.naturalLanguageInstruction[lang],
  };

  const weekly: PeriodConfig = {
    enabled: true,
    autoScheduleEnabled: false,
    scheduleTime: "22:30",
    catchUpOnStartup: true,
    catchUpLookback: 1,
    templateSource: "periodic-notes",
    inlineFolder: "Daily/Weekly",
    inlineFormat: "gggg-[W]ww",
    inlineNoteTemplate: `## Weekly: {{date:gggg}}-W{{date:ww}}\n\n{{ai_digest}}\n`,
    insertPlacement: "append",
    targetHeading: "### どんな１週間だった？",
    outputFormatTemplate: weeklyPreset.outputFormatTemplate[lang],
    naturalLanguageInstruction: weeklyPreset.naturalLanguageInstruction[lang],
  };

  const monthly: PeriodConfig = {
    enabled: true,
    autoScheduleEnabled: false,
    scheduleTime: "23:00",
    catchUpOnStartup: true,
    catchUpLookback: 1,
    templateSource: "periodic-notes",
    inlineFolder: "Daily/Monthly",
    inlineFormat: "YYYY-MM",
    inlineNoteTemplate: `## Monthly: {{date:YYYY-MM}}\n\n{{ai_digest}}\n`,
    insertPlacement: "append",
    targetHeading: "### どんな１ヶ月だった？",
    outputFormatTemplate: monthlyPreset.outputFormatTemplate[lang],
    naturalLanguageInstruction: monthlyPreset.naturalLanguageInstruction[lang],
  };

  return {
    language: lang,
    dayBoundaryHour: 4,
    weekStart: "monday",
    startupDelaySeconds: 30,
    defaultLlmProvider: "agy",
    llmModelOverride: "",
    customCliCommand: "",
    cliTimeoutSeconds: 240,
    enableAgentIntegrations: true,
    enableAutoGitHub: true,
    enableLocalAgentLogs: true,
    includeVaultActivity: true,
    icalFeeds: [],
    excludePathPatterns: [],
    periods: {
      daily,
      weekly,
      monthly,
    },
  };
}
