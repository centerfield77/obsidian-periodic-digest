import { requestUrl } from "obsidian";
import { execFile } from "node:child_process";
import { CollectedActivity, TimeWindow } from "../types";
import { resolveBinaryCommand, resolveShellEnv } from "../llm/shellEnv";

export interface DiscoveredGhAccount {
  hostname: string;
  username: string;
  token: string;
}

interface GhAuthStatusJson {
  hosts?: Record<
    string,
    Array<{
      login?: string;
      active?: boolean;
      state?: string;
    }>
  >;
}

/**
 * Automatically discovers every authenticated GitHub account in `gh` CLI on THIS machine
 * with zero manual configuration.
 */
export async function discoverLoggedInGhAccounts(
  ghBinaryOverride?: string
): Promise<DiscoveredGhAccount[]> {
  const env = await resolveShellEnv();
  const ghBin = resolveBinaryCommand("gh", ghBinaryOverride);

  // `gh auth status --json hosts` is available in modern gh CLI; fallback to active `gh auth token`
  const candidates = await new Promise<Array<{ hostname: string; username: string }>>((resolve) => {
    execFile(ghBin, ["auth", "status", "--json", "hosts"], { env, timeout: 8000 }, (err, stdout) => {
      if (!err && stdout) {
        try {
          const parsed = JSON.parse(stdout) as GhAuthStatusJson;
          const list: Array<{ hostname: string; username: string }> = [];
          for (const [host, entries] of Object.entries(parsed.hosts || {})) {
            for (const entry of entries || []) {
              if (entry.login && entry.state !== "error") {
                list.push({ hostname: host, username: entry.login });
              }
            }
          }
          if (list.length > 0) {
            resolve(list);
            return;
          }
        } catch {
          // fallback below
        }
      }
      resolve([{ hostname: "github.com", username: "" }]);
    });
  });

  const resolved: DiscoveredGhAccount[] = [];
  for (const cand of candidates) {
    const args = ["auth", "token", "--hostname", cand.hostname];
    if (cand.username) {
      args.push("--user", cand.username);
    }
    const token = await new Promise<string | null>((resolve) => {
      execFile(ghBin, args, { env, timeout: 15_000 }, (err, stdout) => {
        if (err || !stdout) {
          resolve(null);
          return;
        }
        resolve(stdout.trim() || null);
      });
    });

    if (!token) continue;

    let username = cand.username;
    if (!username) {
      try {
        const apiBase =
          cand.hostname === "github.com"
            ? "https://api.github.com"
            : `https://${cand.hostname}/api/v3`;
        const me = await requestUrl({
          url: `${apiBase}/user`,
          method: "GET",
          headers: {
            Authorization: `Bearer ${token}`,
            Accept: "application/vnd.github+json",
          },
        });
        username = ((me.json as { login?: string })?.login || "").trim();
      } catch {
        username = "";
      }
    }

    if (username) {
      resolved.push({ hostname: cand.hostname, username, token });
    }
  }

  return resolved;
}

export async function collectAutoGitHubActivity(params: {
  window: TimeWindow;
  ghBinaryOverride?: string;
}): Promise<CollectedActivity[]> {
  const { window, ghBinaryOverride } = params;
  const accounts = await discoverLoggedInGhAccounts(ghBinaryOverride);
  if (accounts.length === 0) return [];

  const all: CollectedActivity[] = [];
  const startIso = window.start.toISOString();
  const endIso = window.end.toISOString();
  const rangeQualifier = `${startIso}..${endIso}`;
  const startMs = window.start.getTime();
  const endMs = window.end.getTime();

  for (const acc of accounts) {
    const apiBase =
      acc.hostname === "github.com"
        ? "https://api.github.com"
        : `https://${acc.hostname}/api/v3`;
    const headers: Record<string, string> = {
      Authorization: `Bearer ${acc.token}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
    };
    const unitId = `github:${acc.username}`;
    const label = `GitHub (@${acc.username})`;
    const seen = new Set<string>();

    // 1. PRs created or updated
    try {
      const prQuery = `author:${acc.username} is:pr updated:${rangeQualifier}`;
      const prResp = await requestUrl({
        url: `${apiBase}/search/issues?q=${encodeURIComponent(prQuery)}&sort=updated&order=asc&per_page=50`,
        method: "GET",
        headers,
      });
      const prs =
        ((prResp.json as {
          items?: Array<{
            html_url?: string;
            title?: string;
            number?: number;
            state?: string;
            body?: string;
            updated_at?: string;
            repository_url?: string;
          }>;
        })?.items || []);

      for (const pr of prs) {
        const repoName = (pr.repository_url || "").split("/repos/")[1] || "repo";
        const key = `pr:${repoName}#${pr.number}`;
        if (seen.has(key)) continue;
        seen.add(key);

        all.push({
          source: "github",
          unitId,
          accountLabel: label,
          timestamp: pr.updated_at || startIso,
          title: `[PR] ${repoName}#${pr.number}: ${pr.title || ""} (${pr.state || ""})`,
          detail: (pr.body || "").replace(/\s+/g, " ").trim().slice(0, 280) || "Pull request",
          url: pr.html_url,
        });
      }
    } catch {
      // continue
    }

    // 2. Commits authored/committed (captures cloud agent branches)
    try {
      const commitQuery = `author:${acc.username} committer-date:${rangeQualifier}`;
      const commitResp = await requestUrl({
        url: `${apiBase}/search/commits?q=${encodeURIComponent(commitQuery)}&sort=committer-date&order=asc&per_page=50`,
        method: "GET",
        headers,
      });
      const commits =
        ((commitResp.json as {
          items?: Array<{
            sha?: string;
            html_url?: string;
            repository?: { full_name?: string };
            commit?: { message?: string; committer?: { date?: string } };
          }>;
        })?.items || []);

      for (const c of commits) {
        const shaShort = (c.sha || "").slice(0, 7);
        const repoName = c.repository?.full_name || "repo";
        const key = `commit:${repoName}@${shaShort}`;
        if (seen.has(key)) continue;
        seen.add(key);

        const firstLine = ((c.commit?.message || "").split("\n")[0] || "").trim();
        all.push({
          source: "github",
          unitId,
          accountLabel: label,
          timestamp: c.commit?.committer?.date || startIso,
          title: `[Commit] ${repoName} (${shaShort}): ${firstLine}`,
          detail: firstLine,
          url: c.html_url,
        });
      }
    } catch {
      // continue
    }

    // 3. Recent events (PR reviews, issue comments, branch pushes)
    try {
      const evResp = await requestUrl({
        url: `${apiBase}/users/${encodeURIComponent(acc.username)}/events?per_page=100`,
        method: "GET",
        headers,
      });
      const events =
        ((evResp.json as Array<{
          id?: string;
          type?: string;
          created_at?: string;
          repo?: { name?: string };
          payload?: Record<string, unknown>;
        }>) || []);

      for (const ev of events) {
        if (!ev.created_at) continue;
        const tsMs = Date.parse(ev.created_at);
        if (!Number.isFinite(tsMs) || tsMs < startMs || tsMs >= endMs) continue;
        const repoName = ev.repo?.name || "repo";

        if (ev.type === "PullRequestReviewEvent") {
          const pr = ev.payload?.pull_request as { number?: number; title?: string; html_url?: string } | undefined;
          const review = ev.payload?.review as { state?: string; body?: string; html_url?: string } | undefined;
          all.push({
            source: "github",
            unitId,
            accountLabel: label,
            timestamp: ev.created_at,
            title: `[PR Review] ${repoName}#${pr?.number || ""}: ${pr?.title || ""} (${review?.state || ""})`,
            detail: ((review?.body || "").replace(/\s+/g, " ").trim() || "Reviewed PR").slice(0, 260),
            url: review?.html_url || pr?.html_url,
          });
        } else if (ev.type === "IssueCommentEvent") {
          const issue = ev.payload?.issue as { number?: number; title?: string; html_url?: string } | undefined;
          const comment = ev.payload?.comment as { body?: string; html_url?: string } | undefined;
          all.push({
            source: "github",
            unitId,
            accountLabel: label,
            timestamp: ev.created_at,
            title: `[Comment] ${repoName}#${issue?.number || ""}: ${issue?.title || ""}`,
            detail: ((comment?.body || "").replace(/\s+/g, " ").trim() || "Commented").slice(0, 260),
            url: comment?.html_url || issue?.html_url,
          });
        }
      }
    } catch {
      // continue
    }
  }

  return all.sort((a, b) => a.timestamp.localeCompare(b.timestamp));
}
