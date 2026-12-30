import { App, ButtonComponent, Modal, Notice, Setting } from "obsidian";
import { UiLanguage } from "./types";
import { addDays, enumerateDateRangeKeys, formatDateKey, parseDateKey } from "./dateUtils";
import type { DigestOrchestrator } from "./orchestrator";

export class PreviewDigestModal extends Modal {
  constructor(
    app: App,
    private titleText: string,
    private markdownText: string,
    private metaInfo: string
  ) {
    super(app);
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.createEl("h2", { text: this.titleText });

    if (this.metaInfo) {
      contentEl.createEl("p", {
        text: this.metaInfo,
        cls: "periodic-digest-hint",
      });
    }

    const box = contentEl.createDiv({ cls: "periodic-digest-preview-box" });
    box.setText(this.markdownText || "(Empty output)");

    new Setting(contentEl)
      .addButton((btn) =>
        btn.setButtonText("Copy Markdown").onClick(async () => {
          await navigator.clipboard.writeText(this.markdownText);
          new Notice("Copied preview Markdown to clipboard.");
        })
      )
      .addButton((btn) =>
        btn
          .setButtonText("Close")
          .setCta()
          .onClick(() => this.close())
      );
  }

  onClose(): void {
    this.contentEl.empty();
  }
}

export class TargetKeyPromptModal extends Modal {
  private value: string;

  constructor(
    app: App,
    private headingText: string,
    private placeholderText: string,
    initialValue: string,
    private onSubmit: (val: string) => void
  ) {
    super(app);
    this.value = initialValue;
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.createEl("h3", { text: this.headingText });

    new Setting(contentEl).setName("Target period").addText((txt) => {
      txt
        .setPlaceholder(this.placeholderText)
        .setValue(this.value)
        .onChange((v) => {
          this.value = v.trim();
        });
      txt.inputEl.addEventListener("keydown", (ev) => {
        if (ev.key === "Enter" && this.value) {
          ev.preventDefault();
          this.close();
          this.onSubmit(this.value);
        }
      });
    });

    new Setting(contentEl)
      .addButton((btn) => btn.setButtonText("Cancel").onClick(() => this.close()))
      .addButton((btn) =>
        btn
          .setButtonText("Generate")
          .setCta()
          .onClick(() => {
            if (!this.value) return;
            this.close();
            this.onSubmit(this.value);
          })
      );
  }

  onClose(): void {
    this.contentEl.empty();
  }
}

/**
 * Interactive Date-Range Backfill Modal (`Start Date` -> `End Date`, defaulting End Date to Today).
 */
export class BackfillRangeModal extends Modal {
  private startDateKey: string;
  private endDateKey: string;
  private overwriteExisting = false;
  private includeRollups = true;
  private isRunning = false;
  private cancelRequested = false;

  constructor(
    app: App,
    private orchestrator: DigestOrchestrator,
    private todayKey: string,
    private lang: UiLanguage,
    private weekStart: "monday" | "sunday"
  ) {
    super(app);
    this.endDateKey = todayKey;
    // Default start date to 7 days ago so users can run immediately or change just the start date
    this.startDateKey = formatDateKey(addDays(parseDateKey(todayKey), -6));
  }

  private t(ja: string, en: string): string {
    return this.lang === "ja" ? ja : en;
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass("periodic-digest-settings");

    contentEl.createEl("h2", {
      text: this.t("期間を指定して一括生成（バックフィル）", "Backfill Digests for Date Range"),
    });
    contentEl.createEl("div", {
      cls: "periodic-digest-hint",
      text: this.t(
        "終了日はデフォルトで「今日」になっています。端末Aで一括生成したあと端末Bでも同じ期間を実行すると、端末Aの内容を残したまま端末Bの差分（同一プロジェクトの活動含む）が重複なくブレンド更新されます。",
        "End date defaults to today. Running backfill on a second Mac automatically blends its delta into the first Mac's summaries without duplicating shared projects or losing first-Mac entries."
      ),
    });

    const summaryBadgeEl = contentEl.createDiv({ cls: "periodic-digest-hint" });
    const updateRangeSummary = () => {
      try {
        const { dateKeys, weekKeys, monthKeys } = enumerateDateRangeKeys(
          this.startDateKey,
          this.endDateKey,
          this.weekStart
        );
        summaryBadgeEl.setText(
          this.t(
            `対象期間: ${dateKeys.length} 日分 (${this.startDateKey} 〜 ${this.endDateKey})` +
              (this.includeRollups
                ? ` ＋ Weekly ${weekKeys.length} 件 / Monthly ${monthKeys.length} 件`
                : ""),
            `Target: ${dateKeys.length} days (${this.startDateKey} -> ${this.endDateKey})` +
              (this.includeRollups
                ? ` + ${weekKeys.length} Weekly / ${monthKeys.length} Monthly`
                : "")
          )
        );
      } catch (e) {
        summaryBadgeEl.setText(
          `⚠️ ${e instanceof Error ? e.message : String(e)}`
        );
      }
    };

    new Setting(contentEl)
      .setName(this.t("開始日（From）", "Start date (From)"))
      .setDesc("YYYY-MM-DD")
      .addText((txt) => {
        txt.inputEl.type = "date";
        txt.setValue(this.startDateKey).onChange((v) => {
          this.startDateKey = v.trim();
          updateRangeSummary();
        });
      });

    new Setting(contentEl)
      .setName(this.t("終了日（To・デフォルトは今日）", "End date (To, defaults to today)"))
      .setDesc("YYYY-MM-DD")
      .addText((txt) => {
        txt.inputEl.type = "date";
        txt.setValue(this.endDateKey).onChange((v) => {
          this.endDateKey = v.trim() || this.todayKey;
          updateRangeSummary();
        });
      });

    new Setting(contentEl)
      .setName(
        this.t(
          "Weekly / Monthly の振り返りも続けて生成・更新する",
          "Also roll up Weekly & Monthly notes for this range"
        )
      )
      .addToggle((tg) =>
        tg.setValue(this.includeRollups).onChange((v) => {
          this.includeRollups = v;
          updateRangeSummary();
        })
      );

    new Setting(contentEl)
      .setName(this.t("既に作成済みの日も強制的に再生成する", "Overwrite already generated digests"))
      .setDesc(
        this.t(
          "OFF（推奨）なら、まだ未生成の日（またはこの Mac の差分が未反映の日）だけを効率よく埋めます。",
          "When OFF (recommended), skips days already finalized on this device."
        )
      )
      .addToggle((tg) =>
        tg.setValue(this.overwriteExisting).onChange((v) => {
          this.overwriteExisting = v;
        })
      );

    updateRangeSummary();

    const logBox = contentEl.createDiv({ cls: "periodic-digest-preview-box" });
    logBox.style.display = "none";
    logBox.style.maxHeight = "220px";
    logBox.style.marginTop = "8px";

    let startBtn!: ButtonComponent;
    let cancelBtn!: ButtonComponent;

    new Setting(contentEl)
      .addButton((btn) => {
        cancelBtn = btn;
        btn.setButtonText(this.t("閉じる", "Close")).onClick(() => {
          if (this.isRunning) {
            this.cancelRequested = true;
            cancelBtn.setDisabled(true);
            cancelBtn.setButtonText(this.t("中断中…", "Stopping…"));
          } else {
            this.close();
          }
        });
      })
      .addButton((btn) => {
        startBtn = btn;
        btn
          .setButtonText(this.t("一括生成を開始", "Start Backfill"))
          .setCta()
          .onClick(async () => {
            try {
              enumerateDateRangeKeys(this.startDateKey, this.endDateKey, this.weekStart);
            } catch (e) {
              new Notice(e instanceof Error ? e.message : String(e), 6000);
              return;
            }

            this.isRunning = true;
            this.cancelRequested = false;
            startBtn.setDisabled(true);
            cancelBtn.setButtonText(this.t("中断する", "Stop"));
            logBox.style.display = "block";
            const lines: string[] = [];

            const res = await this.orchestrator.backfillDateRange({
              startDateKey: this.startDateKey,
              endDateKey: this.endDateKey,
              overwriteExisting: this.overwriteExisting,
              includeRollups: this.includeRollups,
              isCancelled: () => this.cancelRequested,
              onProgress: (ev) => {
                const prefix = `[${ev.currentStep}/${ev.totalSteps}] ${ev.label}`;
                if (ev.status === "running") {
                  logBox.setText([...lines, `⏳ ${prefix} …`].join("\n"));
                } else {
                  const icon =
                    ev.status === "updated" ? "✅" : ev.status === "skipped" ? "⏭️" : "❌";
                  lines.push(
                    `${icon} ${prefix} (${ev.status}${ev.detail ? `: ${ev.detail}` : ""})`
                  );
                  logBox.setText(lines.join("\n"));
                }
                logBox.scrollTop = logBox.scrollHeight;
              },
            });

            this.isRunning = false;
            startBtn.setDisabled(false);
            startBtn.setButtonText(this.t("もう一度実行", "Run Again"));
            cancelBtn.setDisabled(false);
            cancelBtn.setButtonText(this.t("閉じる", "Close"));

            const doneLine = res.cancelled
              ? this.t(
                  `\n🛑 中断しました（生成・更新: ${res.updatedCount} 件 / スキップ: ${res.skippedCount} 件）`,
                  `\n🛑 Stopped (Updated: ${res.updatedCount}, Skipped: ${res.skippedCount})`
                )
              : this.t(
                  `\n🎉 完了しました！（生成・更新: ${res.updatedCount} 件 / スキップ: ${res.skippedCount} 件）`,
                  `\n🎉 Complete! (Updated: ${res.updatedCount}, Skipped: ${res.skippedCount})`
                );
            lines.push(doneLine);
            logBox.setText(lines.join("\n"));
            logBox.scrollTop = logBox.scrollHeight;
          });
      });
  }

  onClose(): void {
    if (this.isRunning) {
      this.cancelRequested = true;
    }
    this.contentEl.empty();
  }
}
