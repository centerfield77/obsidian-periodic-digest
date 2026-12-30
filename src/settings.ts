import { App, Notice, PluginSettingTab, Setting } from "obsidian";
import crypto from "node:crypto";
import type PeriodicDigestPlugin from "./main";
import {
  InsertPlacement,
  LlmProviderType,
  PeriodType,
  TemplateSource,
  UiLanguage,
} from "./types";
import { PROMPT_PRESETS } from "./presets";
import { testCliConnection } from "./llm/runner";
import { PreviewDigestModal } from "./modals";
import {
  formatMonthKey,
  formatWeekKey,
  getLogicalDateKey,
  parseDateKey,
} from "./dateUtils";
import { detectEffectiveWeekStart } from "./writer/periodicNotes";

type SettingsTabId = "general" | "daily" | "weekly" | "monthly";

function shortId(): string {
  return crypto.randomBytes(3).toString("hex");
}

export class PeriodicDigestSettingTab extends PluginSettingTab {
  private activeTab: SettingsTabId = "general";

  constructor(app: App, private plugin: PeriodicDigestPlugin) {
    super(app, plugin);
  }

  private t(ja: string, en: string): string {
    return this.plugin.settings.language === "ja" ? ja : en;
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();
    containerEl.addClass("periodic-digest-settings");

    containerEl.createEl("h2", { text: "Periodic Digest" });

    const nav = containerEl.createDiv({ cls: "periodic-digest-tabs" });
    const tabs: Array<{ id: SettingsTabId; label: string }> = [
      { id: "general", label: this.t("基本設定 & AI CLI", "General & AI CLI") },
      { id: "daily", label: "Daily" },
      { id: "weekly", label: "Weekly" },
      { id: "monthly", label: "Monthly" },
    ];

    for (const tab of tabs) {
      const btn = nav.createEl("button", {
        text: tab.label,
        cls: `periodic-digest-tab-btn${this.activeTab === tab.id ? " is-active" : ""}`,
      });
      btn.addEventListener("click", () => {
        this.activeTab = tab.id;
        this.display();
      });
    }

    if (this.activeTab === "general") {
      this.renderGeneralTab(containerEl);
    } else {
      this.renderPeriodTab(containerEl, this.activeTab);
    }
  }

  private renderGeneralTab(containerEl: HTMLElement): void {
    const s = this.plugin.settings;
    const d = this.plugin.deviceSettings;

    const intro = containerEl.createDiv({ cls: "periodic-digest-card" });
    intro.createEl("strong", {
      text: this.t(
        "✨ OAuth や API キーの設定は不要です",
        "✨ Zero OAuth or API Key Setup Required"
      ),
    });
    intro.createEl("div", {
      cls: "periodic-digest-hint",
      text: this.t(
        "選んだサブスク AI CLI（agy / claude / codex）に既に接続されている公式プラグインや MCP（Google Calendar / Google Docs & Drive / Slack MCP 等・複数アカウント対応）、ログイン済みの gh CLI、ローカルのセッション履歴をそのまま読み取り専用で自動収集します。",
        "Periodic Digest automatically uses the plugins & MCPs already signed into your AI CLI (Google Calendar, Google Docs/Drive, Slack MCP across multiple accounts), your logged-in `gh` CLI, and local session transcripts in read-only mode."
      ),
    });

    new Setting(containerEl)
      .setName(this.t("使用するサブスク AI CLI", "Subscription AI CLI"))
      .setDesc(
        this.t(
          "普段ログインしている公式 CLI を選択してください（追加の API 課金は発生しません）。",
          "Select the authenticated subscription CLI installed on your machine."
        )
      )
      .addDropdown((dd) =>
        dd
          .addOption("agy", "Antigravity CLI (agy)")
          .addOption("claude", "Claude Code CLI (claude)")
          .addOption("codex", "Codex CLI / ChatGPT (codex)")
          .addOption("custom", "Custom CLI")
          .setValue(s.defaultLlmProvider)
          .onChange(async (val) => {
            s.defaultLlmProvider = val as LlmProviderType;
            await this.plugin.saveSettings();
            this.display();
          })
      )
      .addButton((btn) =>
        btn
          .setButtonText(this.t("接続テスト", "Test CLI"))
          .setCta()
          .onClick(async () => {
            btn.setDisabled(true);
            btn.setButtonText(this.t("確認中…", "Testing…"));
            const res = await testCliConnection({ settings: s, device: d });
            btn.setDisabled(false);
            btn.setButtonText(this.t("接続テスト", "Test CLI"));
            if (res.ok) {
              new Notice(`CLI (${res.provider}) OK: ${res.message}`);
            } else {
              new Notice(`CLI (${res.provider}) Error: ${res.message}`, 8000);
            }
          })
      );

    if (s.defaultLlmProvider === "custom" || d.llmProviderOverride === "custom") {
      new Setting(containerEl)
        .setName(this.t("カスタム CLI コマンド", "Custom CLI command"))
        .addText((txt) =>
          txt
            .setPlaceholder("ollama run qwen3")
            .setValue(s.customCliCommand)
            .onChange(async (v) => {
              s.customCliCommand = v;
              await this.plugin.saveSettings();
            })
        );
    }

    new Setting(containerEl)
      .setName(
        this.t(
          "期間を指定して一括生成（初回導入時のまとめ作り・バックフィル）",
          "Backfill Date Range (Start Date -> Today)"
        )
      )
      .setDesc(
        this.t(
          "指定した開始日から今日（または任意の終了日）までの Daily・Weekly・Monthly を順番に一括生成します。",
          "Generate Daily, Weekly, and Monthly digests sequentially from a chosen start date through today."
        )
      )
      .addButton((btn) =>
        btn
          .setButtonText(this.t("期間を指定して一括生成…", "Backfill Date Range…"))
          .onClick(() => this.plugin.openBackfillModal())
      );

    containerEl.createEl("h3", {
      text: this.t("自動収集するデータソース", "Automatic Data Sources"),
    });

    new Setting(containerEl)
      .setName(
        this.t(
          "AI CLI の連携プラグイン & MCP（Google Calendar / Docs / Slack 等）",
          "AI CLI connected plugins & MCPs (Google Calendar, Docs/Drive, Slack, etc.)"
        )
      )
      .setDesc(
        this.t(
          "CLI にサインイン済みの全アカウント（複数 Google / 複数 Slack 等）から読み取り専用で当日の予定・編集ドキュメント・発言を取得します。",
          "Queries integrations connected to your selected CLI across all signed-in accounts in strict read-only mode."
        )
      )
      .addToggle((tg) =>
        tg.setValue(s.enableAgentIntegrations).onChange(async (v) => {
          s.enableAgentIntegrations = v;
          await this.plugin.saveSettings();
        })
      );

    new Setting(containerEl)
      .setName(
        this.t(
          "GitHub（ログイン済みの gh CLI からクラウドセッションの Commit / PR を自動取得）",
          "GitHub (auto-discover logged-in `gh` CLI accounts)"
        )
      )
      .addToggle((tg) =>
        tg.setValue(s.enableAutoGitHub).onChange(async (v) => {
          s.enableAutoGitHub = v;
          await this.plugin.saveSettings();
        })
      );

    new Setting(containerEl)
      .setName(
        this.t(
          "ローカルの Claude Code / Antigravity 作業ログ",
          "Local Claude Code & Antigravity session transcripts"
        )
      )
      .addToggle((tg) =>
        tg.setValue(s.enableLocalAgentLogs).onChange(async (v) => {
          s.enableLocalAgentLogs = v;
          await this.plugin.saveSettings();
        })
      );

    new Setting(containerEl)
      .setName(
        this.t(
          "Obsidian Vault 内で作成・更新したノート",
          "Created & modified notes in this Obsidian Vault"
        )
      )
      .addToggle((tg) =>
        tg.setValue(s.includeVaultActivity).onChange(async (v) => {
          s.includeVaultActivity = v;
          await this.plugin.saveSettings();
        })
      );

    containerEl.createEl("h3", {
      text: this.t("日付区切り & 複数端末（2台持ち Mac）同期", "Day Boundary & Multi-Mac Sync"),
    });

    const fmtHour = (h: number) => `${String(h).padStart(2, "0")}:00`;
    const boundarySetting = new Setting(containerEl)
      .setName(this.t("日付の区切り時刻（深夜作業対応）", "Logical day boundary hour"))
      .setDesc(
        this.t(
          `現在の1日の範囲: 当日 ${fmtHour(s.dayBoundaryHour)} 〜 翌日 ${fmtHour(s.dayBoundaryHour)}（深夜に作業しても翌 ${fmtHour(s.dayBoundaryHour)} までは当日のノートに含まれます）。`,
          `Current logical day: ${fmtHour(s.dayBoundaryHour)} today -> ${fmtHour(s.dayBoundaryHour)} tomorrow.`
        )
      )
      .addSlider((sl) =>
        sl
          .setLimits(0, 8, 1)
          .setValue(s.dayBoundaryHour)
          .setDynamicTooltip()
          .onChange(async (val) => {
            s.dayBoundaryHour = val;
            boundarySetting.setDesc(
              this.t(
                `現在の1日の範囲: 当日 ${fmtHour(val)} 〜 翌日 ${fmtHour(val)}（深夜に作業しても翌 ${fmtHour(val)} までは当日のノートに含まれます）。`,
                `Current logical day: ${fmtHour(val)} today -> ${fmtHour(val)} tomorrow.`
              )
            );
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName(this.t("この Mac の識別名（複数 Mac 差分マージ用）", "This Mac's label"))
      .setDesc(
        this.t(
          `端末ID: ${d.deviceId} — 別々のアカウントにログインしている2台の Mac で Vault を開くと、未実行の Mac 側の差分だけが自動で既存の日記に追記マージされます。`,
          `Device ID: ${d.deviceId} — When using 2 Macs with different logged-in accounts, opening Obsidian on the second Mac automatically merges its delta.`
        )
      )
      .addText((txt) =>
        txt.setValue(d.deviceLabel).onChange((v) => {
          d.deviceLabel = v.trim() || d.deviceId;
          this.plugin.saveDeviceSettings();
        })
      );

    new Setting(containerEl)
      .setName(this.t("表示言語 / UI Language", "UI Language"))
      .addDropdown((dd) =>
        dd
          .addOption("ja", "日本語")
          .addOption("en", "English")
          .setValue(s.language)
          .onChange(async (val) => {
            s.language = val as UiLanguage;
            await this.plugin.saveSettings();
            this.display();
          })
      );

    // Collapsible optional settings (kept out of the way!)
    const adv = containerEl.createEl("details", { cls: "periodic-digest-card" });
    adv.createEl("summary", {
      text: this.t(
        "詳細オプション（iCal .ics URL 追加 / 除外パス / 端末別 CLI 上書き）",
        "Advanced Options (iCal .ics URLs, Excluded Paths, Per-Device CLI Overrides)"
      ),
    });

    new Setting(adv)
      .setName(this.t("iCal (.ics) カレンダー URL の追加（任意）", "Optional iCal (.ics) URLs"))
      .setDesc(
        this.t(
          "プラグイン連携を使わないカレンダーがあれば、非公開 iCal URL を貼るだけで予定を取得できます。",
          "Paste secret iCal (.ics) URLs for any extra calendars not connected to your AI CLI."
        )
      )
      .addButton((btn) =>
        btn.setButtonText(this.t("＋ URL を追加", "+ Add .ics URL")).onClick(async () => {
          s.icalFeeds.push({
            id: shortId(),
            label: `Calendar ${s.icalFeeds.length + 1}`,
            url: "",
            enabled: true,
          });
          await this.plugin.saveSettings();
          this.display();
        })
      );

    for (const [idx, feed] of s.icalFeeds.entries()) {
      new Setting(adv)
        .addText((txt) =>
          txt
            .setPlaceholder("Label")
            .setValue(feed.label)
            .onChange(async (v) => {
              feed.label = v.trim() || "Calendar";
              await this.plugin.saveSettings();
            })
        )
        .addText((txt) =>
          txt
            .setPlaceholder("https://calendar.google.com/calendar/ical/.../basic.ics")
            .setValue(feed.url)
            .onChange(async (v) => {
              feed.url = v.trim();
              await this.plugin.saveSettings();
            })
        )
        .addButton((btn) =>
          btn
            .setWarning()
            .setButtonText("×")
            .onClick(async () => {
              s.icalFeeds.splice(idx, 1);
              await this.plugin.saveSettings();
              this.display();
            })
        );
    }

    new Setting(adv)
      .setName(this.t("この Mac 専用の CLI 上書き", "CLI override on this Mac"))
      .addDropdown((dd) =>
        dd
          .addOption("inherit", this.t("共通設定に従う", "Use shared setting"))
          .addOption("agy", "Antigravity CLI (agy)")
          .addOption("claude", "Claude Code CLI (claude)")
          .addOption("codex", "Codex CLI (codex)")
          .addOption("custom", "Custom CLI")
          .setValue(d.llmProviderOverride)
          .onChange((val) => {
            d.llmProviderOverride = val as "inherit" | LlmProviderType;
            this.plugin.saveDeviceSettings();
          })
      );

    new Setting(adv)
      .setName(this.t("モデル指定（任意）", "Model override (optional)"))
      .addText((txt) =>
        txt.setValue(s.llmModelOverride).onChange(async (v) => {
          s.llmModelOverride = v.trim();
          await this.plugin.saveSettings();
        })
      );

    new Setting(adv)
      .setName(this.t("起動時の同期ウォームアップ待機（秒）", "Startup sync delay (seconds)"))
      .addText((txt) =>
        txt.setValue(String(s.startupDelaySeconds)).onChange(async (v) => {
          const n = Number.parseInt(v, 10);
          if (Number.isFinite(n) && n >= 5 && n <= 600) {
            s.startupDelaySeconds = n;
            await this.plugin.saveSettings();
          }
        })
      );

    adv.createEl("div", {
      cls: "periodic-digest-hint",
      text: this.t(
        "除外パスパターン（1行に1つ・機密案件フォルダの除外用）:",
        "Excluded path patterns (one per line):"
      ),
    });
    const exArea = adv.createEl("textarea", {
      cls: "periodic-digest-textarea",
      placeholder: "secret-client\n*/nda-project/*",
    });
    exArea.value = s.excludePathPatterns.join("\n");
    exArea.addEventListener("change", async () => {
      s.excludePathPatterns = exArea.value
        .split("\n")
        .map((x) => x.trim())
        .filter(Boolean);
      await this.plugin.saveSettings();
    });
  }

  private renderPeriodTab(containerEl: HTMLElement, period: PeriodType): void {
    const s = this.plugin.settings;
    const p = s.periods[period];
    const lang = s.language;

    new Setting(containerEl)
      .setName(this.t(`${period.toUpperCase()} 自動まとめを有効化`, `Enable ${period} digest`))
      .addToggle((tg) =>
        tg.setValue(p.enabled).onChange(async (v) => {
          p.enabled = v;
          await this.plugin.saveSettings();
        })
      );

    const boundaryStr = `${String(s.dayBoundaryHour).padStart(2, "0")}:00`;
    type TimingMode = "finalize-only" | "preview-and-finalize" | "manual-only";
    const currentTimingMode: TimingMode = !p.catchUpOnStartup && !p.autoScheduleEnabled
      ? "manual-only"
      : p.autoScheduleEnabled
        ? "preview-and-finalize"
        : "finalize-only";

    new Setting(containerEl)
      .setName(this.t("自動生成のタイミング", "Auto-generation timing"))
      .setDesc(
        period === "daily"
          ? this.t(
              `1日の区切り（翌 ${boundaryStr}）に対して、いつ自動で日記を作るかを選びます。`,
              `Choose when digests are automatically generated relative to your ${boundaryStr} day cutoff.`
            )
          : period === "weekly"
            ? this.t(
                "1週間の終わりに対して、いつ自動で週次レビューを作るかを選びます。",
                "Choose when weekly reviews are automatically generated."
              )
            : this.t(
                "月末に対して、いつ自動で月次レビューを作るかを選びます。",
                "Choose when monthly reviews are automatically generated."
              )
      )
      .addDropdown((dd) =>
        dd
          .addOption(
            "finalize-only",
            period === "daily"
              ? this.t("翌日（確定後に1回）★推奨", "Once after day ends (Recommended)")
              : period === "weekly"
                ? this.t("週明け（確定後に1回）★推奨", "Once after week ends (Recommended)")
                : this.t("月初（確定後に1回）★推奨", "Once after month ends (Recommended)")
          )
          .addOption(
            "preview-and-finalize",
            period === "daily"
              ? this.t("夜の仮生成 ＋ 翌日に確定更新", "Evening draft + next-day finalize")
              : period === "weekly"
                ? this.t("週末夜に仮生成 ＋ 週明け確定", "Weekend draft + next-week finalize")
                : this.t("月末夜に仮生成 ＋ 月初に確定", "Month-end draft + next-month finalize")
          )
          .addOption(
            "manual-only",
            this.t("手動実行のみ", "Manual run only")
          )
          .setValue(currentTimingMode)
          .onChange(async (val) => {
            const mode = val as TimingMode;
            if (mode === "finalize-only") {
              p.catchUpOnStartup = true;
              p.autoScheduleEnabled = false;
            } else if (mode === "preview-and-finalize") {
              p.catchUpOnStartup = true;
              p.autoScheduleEnabled = true;
            } else {
              p.catchUpOnStartup = false;
              p.autoScheduleEnabled = false;
            }
            await this.plugin.saveSettings();
            this.display();
          })
      );

    // Visual explanation box so the behavior relative to dayBoundaryHour is 100% transparent
    const flowCard = containerEl.createDiv({ cls: "periodic-digest-card" });
    if (currentTimingMode === "finalize-only") {
      flowCard.createEl("div", {
        cls: "periodic-digest-hint",
        text:
          period === "daily"
            ? this.t(
                `💡 動き方: 当日 ${boundaryStr} 〜 翌日 ${boundaryStr} の1日が完全に終わったあと、翌朝などに Mac を開いた時（スリープ復帰・Obsidian起動・${boundaryStr} 跨ぎ時）に前日分の確定版を1回だけ自動生成します。2台目の Mac を開いた時は未取得の差分だけを自動マージします。`,
                `💡 How it works: After the ${boundaryStr} -> ${boundaryStr} logical day finishes, the finalized digest runs once automatically when you next open/wake your Mac. Opening a second Mac merges only its missing delta.`
              )
            : this.t(
                `💡 動き方: 対象期間が完全に終わったあと（${boundaryStr} 以降）、次に Mac を開いた時に確定版を1回だけ自動生成します。`,
                `💡 How it works: Once the period finishes (past ${boundaryStr}), the review is generated once automatically when you next open/wake your Mac.`
              ),
      });
    } else if (currentTimingMode === "preview-and-finalize") {
      flowCard.createEl("div", {
        cls: "periodic-digest-hint",
        text:
          period === "daily"
            ? this.t(
                `💡 動き方（2段階更新）:\n① 夜（${p.scheduleTime}）に、その時点までの「途中まとめ（仮状態）」を一度ノートに書き出します（寝る前の振り返り用）。\n② その後 ${p.scheduleTime} 〜 翌 ${boundaryStr} に深夜作業をした場合でも、翌日（${boundaryStr} 以降）に Mac を開いた時に自動で深夜作業分も含めた「確定版」へ更新されるため、深夜分が漏れることはありません。`,
                `💡 How it works (2-stage):\n1) Writes an evening draft at ${p.scheduleTime} so you can review your day before bed.\n2) Any late-night work between ${p.scheduleTime} and ${boundaryStr} is automatically folded into the finalized version after ${boundaryStr} when you next wake/open your Mac.`
              )
            : this.t(
                `💡 動き方: 最終日の夜（${p.scheduleTime}）に一度仮まとめを作成し、深夜分の更新があれば翌期間に入ったあと自動で確定版へ更新します。`,
                `💡 How it works: Creates an evening draft at ${p.scheduleTime} on the final day, then finalizes after ${boundaryStr} if any late-night updates occurred.`
              ),
      });

      new Setting(flowCard)
        .setName(this.t("夜の仮まとめを作成する時刻", "Evening draft time (HH:mm)"))
        .setDesc(
          this.t(
            `普段まだ Mac を開いている夜の時刻（例: 22:00 や 23:00）を指定します（※区切り時刻の ${boundaryStr} にする必要はありません）。`,
            `Pick an evening hour when your Mac is usually awake (e.g. 22:00). Do not set this to ${boundaryStr}.`
          )
        )
        .addText((txt) =>
          txt
            .setPlaceholder("22:00")
            .setValue(p.scheduleTime)
            .onChange(async (v) => {
              if (/^\d{1,2}:\d{2}$/.test(v.trim())) {
                p.scheduleTime = v.trim();
                await this.plugin.saveSettings();
              }
            })
        );
    } else {
      flowCard.createEl("div", {
        cls: "periodic-digest-hint",
        text: this.t(
          "💡 自動実行は行いません。左リボンの ✨ ボタンやコマンドパレットから好きなタイミングで実行できます。",
          "💡 Automatic runs are disabled. Trigger manually anytime via the ✨ ribbon icon or Command Palette."
        ),
      });
    }

    if (currentTimingMode !== "manual-only") {
      new Setting(containerEl)
        .setName(
          period === "daily"
            ? this.t("遡って自動補完・2台目 Mac と差分マージする日数", "Lookback days for catch-up & multi-Mac sync")
            : period === "weekly"
              ? this.t("遡って確認する過去の週数", "Lookback weeks")
              : this.t("遡って確認する過去の月数", "Lookback months")
        )
        .setDesc(
          this.t(
            "しばらく Mac を開かなかった日や、もう片方の Mac を数日ぶりに開いた時に何期間前まで遡って補完するかを設定します。",
            "How many completed past periods to check for missing digests or second-Mac deltas."
          )
        )
        .addText((txt) =>
          txt.setValue(String(p.catchUpLookback)).onChange(async (v) => {
            const n = Number.parseInt(v, 10);
            if (Number.isFinite(n) && n >= 1 && n <= 14) {
              p.catchUpLookback = n;
              await this.plugin.saveSettings();
            }
          })
        );
    }

    containerEl.createEl("h3", {
      text: this.t("1. ノートテンプレートと差し込み位置", "1. Note Template & Placement"),
    });

    new Setting(containerEl)
      .setName(this.t("ノート設定・テンプレートの参照元", "Note path & template source"))
      .addDropdown((dd) =>
        dd
          .addOption(
            "periodic-notes",
            this.t("Periodic / Daily Notes を継承", "Inherit Periodic / Daily Notes")
          )
          .addOption(
            "inline",
            this.t("プラグイン内で直接編集", "Edit inline in plugin")
          )
          .setValue(p.templateSource)
          .onChange(async (v) => {
            p.templateSource = v as TemplateSource;
            await this.plugin.saveSettings();
            this.display();
          })
      );

    if (p.templateSource === "inline") {
      new Setting(containerEl)
        .setName(this.t("保存先フォルダ & ファイル名フォーマット", "Folder & Filename format"))
        .addText((txt) =>
          txt
            .setPlaceholder("02_Daily")
            .setValue(p.inlineFolder)
            .onChange(async (v) => {
              p.inlineFolder = v.trim();
              await this.plugin.saveSettings();
            })
        )
        .addText((txt) =>
          txt
            .setPlaceholder(
              period === "daily" ? "YYYY-MM-DD" : period === "weekly" ? "gggg-[W]ww" : "YYYY-MM"
            )
            .setValue(p.inlineFormat)
            .onChange(async (v) => {
              p.inlineFormat = v.trim();
              await this.plugin.saveSettings();
            })
        );

      containerEl.createEl("div", {
        text: this.t(
          "ノート新規作成テンプレート（{{date:YYYY-MM-DD}}, {{monday:YYYY-MM-DD}}, {{ai_digest}} 対応）:",
          "Inline note creation template:"
        ),
        cls: "periodic-digest-hint",
      });
      const noteTplArea = containerEl.createEl("textarea", {
        cls: "periodic-digest-textarea",
      });
      noteTplArea.value = p.inlineNoteTemplate;
      noteTplArea.addEventListener("change", async () => {
        p.inlineNoteTemplate = noteTplArea.value;
        await this.plugin.saveSettings();
      });
    }

    new Setting(containerEl)
      .setName(this.t("ダイジェストの差し込み位置", "Digest insertion placement"))
      .setDesc(
        this.t(
          "マーカー内のみを更新するため、手書きのメモや日記は上書きされません。",
          "Updates stay strictly inside HTML comment markers so handwritten notes stay safe."
        )
      )
      .addDropdown((dd) =>
        dd
          .addOption("append", this.t("ノートの末尾", "End of note"))
          .addOption(
            "placeholder",
            this.t("{{ai_digest}} の位置", "At {{ai_digest}}")
          )
          .addOption("before-heading", this.t("指定見出しの直前", "Before heading"))
          .addOption("after-heading", this.t("指定見出しの直下", "After heading"))
          .setValue(p.insertPlacement)
          .onChange(async (v) => {
            p.insertPlacement = v as InsertPlacement;
            await this.plugin.saveSettings();
            this.display();
          })
      );

    if (p.insertPlacement === "before-heading" || p.insertPlacement === "after-heading") {
      new Setting(containerEl)
        .setName(this.t("目印にする見出し行", "Target heading line"))
        .addText((txt) =>
          txt
            .setPlaceholder("### 日記")
            .setValue(p.targetHeading)
            .onChange(async (v) => {
              p.targetHeading = v;
              await this.plugin.saveSettings();
            })
        );
    }

    containerEl.createEl("h3", {
      text: this.t(
        "2. まとめ方のカスタマイズ（出力骨格 & 自然言語指示）",
        "2. Summarization Style (Markdown Skeleton & Natural-Language Prompt)"
      ),
    });

    const matchingPresets = PROMPT_PRESETS.filter((pr) => pr.period === period);
    new Setting(containerEl)
      .setName(this.t("プリセットから読み込む", "Load from preset"))
      .addDropdown((dd) => {
        dd.addOption("", this.t("-- プリセットを選択 --", "-- Select a preset --"));
        for (const pr of matchingPresets) {
          dd.addOption(pr.id, pr.name[lang]);
        }
        dd.onChange(async (presetId) => {
          const found = matchingPresets.find((x) => x.id === presetId);
          if (!found) return;
          p.outputFormatTemplate = found.outputFormatTemplate[lang];
          p.naturalLanguageInstruction = found.naturalLanguageInstruction[lang];
          await this.plugin.saveSettings();
          this.display();
        });
      });

    containerEl.createEl("div", {
      text: this.t(
        "AI が出力する Markdown フォーマット（見出し・箇条書きの骨格）:",
        "Desired Output Markdown Skeleton:"
      ),
      cls: "periodic-digest-hint",
    });
    const formatArea = containerEl.createEl("textarea", {
      cls: "periodic-digest-textarea-lg",
    });
    formatArea.value = p.outputFormatTemplate;
    formatArea.addEventListener("change", async () => {
      p.outputFormatTemplate = formatArea.value;
      await this.plugin.saveSettings();
    });

    containerEl.createEl("div", {
      text: this.t(
        "まとめ方の指示（自然言語で自由に記述）:",
        "Natural-language summarization instructions:"
      ),
      cls: "periodic-digest-hint",
    });
    const instrArea = containerEl.createEl("textarea", {
      cls: "periodic-digest-textarea",
    });
    instrArea.value = p.naturalLanguageInstruction;
    instrArea.addEventListener("change", async () => {
      p.naturalLanguageInstruction = instrArea.value;
      await this.plugin.saveSettings();
    });

    const actionSetting = new Setting(containerEl)
      .setName(this.t("プレビュー & 手動実行", "Preview & Manual Run"))
      .setDesc(
        this.t(
          "ノートを書き換えずにプレビューするか、今すぐ実際のノートへ本番生成・一括生成を実行できます。",
          "Preview output in a modal without modifying notes, or write directly to your vault."
        )
      )
      .addButton((btn) =>
        btn
          .setButtonText(this.t("プレビュー（試し書き）", "Dry-Run Preview"))
          .onClick(async () => {
            btn.setDisabled(true);
            btn.setButtonText(this.t("生成中…", "Generating…"));
            try {
              const now = new Date();
              const todayKey = getLogicalDateKey(now, s.dayBoundaryHour);
              const todayDate = parseDateKey(todayKey);
              const weekStart = detectEffectiveWeekStart(this.app, s);

              const outcome =
                period === "daily"
                  ? await this.plugin.orchestrator.generateDailyDigest({
                      dateKey: todayKey,
                      dryRun: true,
                    })
                  : period === "weekly"
                    ? await this.plugin.orchestrator.generateRollupDigest({
                        period: "weekly",
                        periodKey: formatWeekKey(todayDate, weekStart),
                        dryRun: true,
                      })
                    : await this.plugin.orchestrator.generateRollupDigest({
                        period: "monthly",
                        periodKey: formatMonthKey(todayDate),
                        dryRun: true,
                      });

              const meta = `Period: ${outcome.periodKey} | Local/GitHub items: ${outcome.itemsCollected}${
                outcome.errors.length > 0 ? ` | Warnings: ${outcome.errors.join("; ")}` : ""
              }`;
              new PreviewDigestModal(
                this.app,
                `Preview (${period.toUpperCase()} - ${outcome.periodKey})`,
                outcome.markdown || "(No data available to summarize for this period yet)",
                meta
              ).open();
            } catch (e) {
              new Notice(
                `Preview failed: ${e instanceof Error ? e.message : String(e)}`,
                8000
              );
            } finally {
              btn.setDisabled(false);
              btn.setButtonText(this.t("プレビュー（試し書き）", "Dry-Run Preview"));
            }
          })
      )
      .addButton((btn) =>
        btn
          .setButtonText(
            period === "daily"
              ? this.t("今日分をノートに生成", "Generate Today")
              : period === "weekly"
                ? this.t("今週分をノートに生成", "Generate This Week")
                : this.t("今月分をノートに生成", "Generate This Month")
          )
          .setCta()
          .onClick(async () => {
            btn.setDisabled(true);
            try {
              const now = new Date();
              const todayKey = getLogicalDateKey(now, s.dayBoundaryHour);
              const todayDate = parseDateKey(todayKey);
              const weekStart = detectEffectiveWeekStart(this.app, s);

              if (period === "daily") {
                await this.plugin.orchestrator.generateDailyDigest({
                  dateKey: todayKey,
                  force: true,
                });
              } else if (period === "weekly") {
                await this.plugin.orchestrator.generateRollupDigest({
                  period: "weekly",
                  periodKey: formatWeekKey(todayDate, weekStart),
                  force: true,
                });
              } else {
                await this.plugin.orchestrator.generateRollupDigest({
                  period: "monthly",
                  periodKey: formatMonthKey(todayDate),
                  force: true,
                });
              }
            } catch (e) {
              new Notice(
                `Generation failed: ${e instanceof Error ? e.message : String(e)}`,
                8000
              );
            } finally {
              btn.setDisabled(false);
            }
          })
      );

    if (period === "daily") {
      actionSetting.addButton((btn) =>
        btn
          .setButtonText(this.t("期間指定で一括生成…", "Date Range…"))
          .onClick(() => this.plugin.openBackfillModal())
      );
    }
  }
}
