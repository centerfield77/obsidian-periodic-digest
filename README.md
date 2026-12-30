![Periodic Digest Hero Banner](./assets/hero-banner.jpg)

# Periodic Digest

[![License: MIT](https://img.shields.io/badge/License-MIT-violet.svg)](./LICENSE)
[![Obsidian Desktop](https://img.shields.io/badge/Obsidian-v1.11.4%2B%20Desktop-7c3aed.svg)](https://obsidian.md)
[![Extra API Cost](https://img.shields.io/badge/Extra%20API%20Cost-%240%20(Uses%20Subscriptions)-10b981.svg)](#how-it-works)
[![PRs Welcome](https://img.shields.io/badge/PRs-welcome-6366f1.svg)](#contributing)

**Turn scattered daily work—across Slack, Google Calendar, Google Docs, GitHub, and AI coding agents—into structured Daily, Weekly, and Monthly notes in Obsidian.**

**Periodic Digest** runs strictly on the **AI subscriptions you already pay for** (**Google Antigravity**, **Claude Code**, or **OpenAI Codex / ChatGPT**) with **$0 extra API billing**, **zero Google Cloud Console setup**, and **zero Slack App boilerplate**.

---

## Why Periodic Digest?

Most AI journaling setups force you to choose between paying per-token API bills, maintaining brittle cloud cron servers, or spending an hour configuring OAuth credentials. Periodic Digest takes a radically simpler approach:

| Capability | Typical AI Note Plugins | DIY Cloud Scripts | **Periodic Digest** |
| :--- | :--- | :--- | :--- |
| **AI Billing** | Pay-as-you-go API keys | Pay-as-you-go API keys | **$0 extra** (uses `agy`, `claude`, or `codex` subscriptions) |
| **SaaS Auth Setup** | Custom OAuth apps & tokens | Manual tokens & secrets | **Zero setup** (reuses CLI plugins, MCPs & `gh` login) |
| **Multi-Account** | Rarely supported | Custom code per workspace | **Built-in** (multiple Google, Slack & GitHub accounts) |
| **2-Mac Sync** | Overwrites or conflicts | Needs remote database | **Automatic Delta Blend** via Obsidian Sync |
| **Weekly & Monthly** | Separate manual prompts | Re-fetches raw APIs | **Pyramid Rollup** (includes handwritten notes & goals) |
| **Handwritten Notes** | Risk of overwriting | Separate files required | **100% Protected** (atomic HTML marker updates) |

---

## What It Looks Like Inside Obsidian

![Periodic Digest Fictional UI Mockup](./assets/ui-mockup.svg)

Your personal thoughts, scratchpad notes, and handwritten diary entries stay completely untouched. Periodic Digest updates **only** its bounded `<!-- PERIODIC-DIGEST:START -->` section—even if you regenerate a note five times in one day.

---

## How It Works

![Zero-Config Collection & Hierarchical Rollup](./assets/workflow-diagram.jpg)

### 1. Zero-Config Multi-Source Collection (Read-Only)
Instead of asking you to create Google Cloud projects or Slack apps, Periodic Digest invokes your authenticated headless AI CLI inside an isolated temporary directory with **strictly scoped read-only permissions**:
- **Meetings & Docs**: Reads connected plugins & MCP connectors (e.g., Antigravity's official **Google Calendar**, **Google Docs**, and **Google Drive** plugins across multiple Google accounts, or official Calendar/Drive MCPs), plus optional paste-only `.ics` calendar URLs.
- **Team Chat**: Queries connected read-only MCPs such as **Slack MCP** (`https://mcp.slack.com/mcp`) across multiple workspaces.
- **Cloud Coding Sessions**: Auto-discovers every GitHub account logged into `gh` CLI (`gh auth status`) to capture commits, branches, PRs, and code reviews created in **Claude Code Web** or **Antigravity Remote Agents**.
- **Local Coding Sessions**: Directly parses local session transcripts from **Claude Code** (`~/.claude/projects`) and **Antigravity** (`~/.gemini/antigravity/brain`)—mutually cross-compatible regardless of which CLI summarizes your day.
- **Vault Activity**: Links notes you created or edited in Obsidian during the day (`[[Note Name]]`).

### 2. Built for Multi-Mac Workflows (2-Mac Delta Blend)
Use a **Work Mac** (logged into company Slack & Google) during the day and a **Personal Mac** (logged into side-project & personal accounts) at night?
- Periodic Digest records a lightweight, invisible device manifest inside `<!-- PERIODIC-DIGEST:START {...} -->` synced naturally via **Obsidian Sync**.
- When you open your second Mac, it waits for Obsidian Sync to settle, collects **only** what is available on that machine, and **blends** new activities into the existing summary—merging shared projects under unified headings, deduplicating shared GitHub PRs, and preserving 100% of your first Mac's entries.

### 3. Late-Night Friendly (`04:00 AM` Logical Day Cutoff)
Code past midnight? Set your **Logical Day Boundary** (default `04:00 AM`) so a coding sprint until `02:30 AM` belongs to *today's* note instead of splitting awkwardly into tomorrow morning. Choose between:
- **Once after day ends (Recommended)**: Automatically generates a single finalized digest the next time you wake or open your Mac after `04:00 AM`.
- **Evening draft + next-day finalize**: Writes an evening draft (e.g., `22:00`) for bedtime reflection, then automatically folds in any `22:00–04:00` late-night work the next morning.

### 4. Pyramid Rollups: Daily → Weekly → Monthly
- **Weekly Review**: Synthesizes all 7 Daily notes (both AI activity logs and your handwritten reflections + completed `obsidian-tasks` items) and evaluates progress against your previous week's goals.
- **Monthly Retrospective**: Synthesizes the month's Weekly reviews (falling back to Daily notes for incomplete weeks) against your previous month's goals to highlight top achievements and focus balance.

### 5. Native `Periodic Notes` Integration & Custom Natural-Language Prompts
- Automatically inherits folders, date formats (`YYYY-MM-DD`, `gggg-[W]ww`, `YYYY-MM`), week start day, and `{{monday:YYYY-MM-DD}}` template syntax from **Periodic Notes**, **Calendar**, and **Core Daily Notes**—or lets you author templates directly inside the plugin.
- Customize **both** the desired **Markdown heading/bullet skeleton** and **plain natural-language instructions** per period, complete with starter presets (English & Japanese) and a non-destructive **Dry-Run Preview** modal.

---

## Quick Start (Under 60 Seconds)

### Step 1: Ensure One Subscription CLI Is Signed In
Install and sign into at least one official CLI on your machine:
- **Google Antigravity**: `agy` (Sign in with Google; optionally enable the 1-click *Google Calendar*, *Google Docs*, and *Google Drive* plugins)
- **Claude Code**: `claude auth login` (optionally connect *Slack MCP* or *Google Workspace* connectors)
- **OpenAI Codex (ChatGPT)**: `codex login`
- *(Or any custom local CLI such as `ollama run qwen3`)*

### Step 2: Install the Plugin
Copy `main.js`, `manifest.json`, and `styles.css` from the latest release into your vault:

```bash
<YourVault>/.obsidian/plugins/periodic-digest/
```

Reload Obsidian and enable **Periodic Digest** under **Settings → Community plugins**.

### Step 3: Pick Your CLI & Run (or Backfill!)
1. Open **Settings → Periodic Digest → General & AI CLI**, select your CLI, and click **Test CLI**.
2. Click the **✨ ribbon icon** to generate today's digest—or click **Backfill Date Range…** to populate digests from any past start date through today in one batch!

---

## Command Palette Reference

| Command | Description |
| :--- | :--- |
| `Generate or update today's daily digest` | Collects & summarizes today's activity |
| `Generate or update yesterday's daily digest` | Collects & summarizes yesterday's activity |
| `Generate daily digest for specific date (YYYY-MM-DD)…` | Targets any specific calendar date |
| `Backfill digests for date range (Start Date -> Today)…` | Batch-generates Daily, Weekly & Monthly notes across a date range with live progress |
| `Generate or update this week's weekly review` | Rolls up the current week's Daily notes |
| `Generate or update last week's weekly review` | Rolls up the previous week's Daily notes |
| `Generate weekly review for specific week (YYYY-Www)…` | Targets any specific ISO week |
| `Generate or update this month's monthly review` | Rolls up the current month's Weekly/Daily notes |
| `Generate or update last month's monthly review` | Rolls up the previous month's Weekly/Daily notes |
| `Generate monthly review for specific month (YYYY-MM)…` | Targets any specific month |
| `Run catch-up & cross-device delta sync now` | Immediately checks past days for missing notes or second-Mac deltas |

---

## Security & Privacy by Design

- **Local-First & Zero Telemetry**: Periodic Digest runs 100% locally on your desktop. There is no Periodic Digest cloud server, analytics, or telemetry.
- **Read-Only Sandboxed Execution**: Headless CLI runs execute with `shell: false` inside an empty ephemeral `os.tmpdir()` directory with mutating tools explicitly denied (`gcalendar/gdrive/gdocs readonly` only; file write/edit tools blocked) to defend against prompt injection from external messages or shared documents.
- **Confidential Path Exclusions**: Exclude sensitive client repositories or vault folders via glob/substring patterns (`Excluded path patterns`).

---

## Development

```bash
npm install
npm test
npm run build
```

## Contributing

Issues and Pull Requests are welcome! Please keep commits and discussions in English.

## License

Released under the [MIT License](./LICENSE).
