import { DeviceLocalSettings, LlmProviderType, PeriodicDigestSettings } from "../types";
import { resolveBinaryCommand } from "./shellEnv";

export interface CliInvocationSpec {
  provider: LlmProviderType;
  command: string;
  args: string[];
  stdinText?: string;
}

export function getEffectiveProvider(
  settings: PeriodicDigestSettings,
  device: DeviceLocalSettings
): LlmProviderType {
  if (device.llmProviderOverride !== "inherit") {
    return device.llmProviderOverride;
  }
  return settings.defaultLlmProvider;
}

const AGY_READONLY_INTEGRATION_SETTINGS = JSON.stringify({
  permissions: {
    allow: [
      "command(gcalendar readonly)",
      "command(gdrive readonly)",
      "command(gdocs readonly)",
      "command(AGY_ACCOUNT=)",
      "command(gh auth)",
      "command(gh search)",
      "command(gh api)",
      "command(gh pr list)",
      "command(gh pr view)",
      "command(gh issue list)",
      "mcp(*)",
    ],
    deny: [
      "command(regex:.*\\bmutate\\b.*)",
      "command(rm)",
      "command(mv)",
      "command(cp)",
      "command(sudo)",
      "command(git push)",
      "command(git commit)",
    ],
  },
});

/**
 * Builds a safe, non-shell `spawn` invocation for official subscription CLIs.
 * When `allowReadOnlyIntegrations` is true (Daily mode), read-only MCPs and official
 * read-only plugin CLIs (`gcalendar readonly`, `gdrive readonly`, `gdocs readonly`, Slack MCP, etc.)
 * are allowed so zero OAuth configuration is needed inside Obsidian.
 */
export function buildCliInvocation(params: {
  provider: LlmProviderType;
  prompt: string;
  settings: PeriodicDigestSettings;
  device: DeviceLocalSettings;
  allowReadOnlyIntegrations?: boolean;
}): CliInvocationSpec {
  const {
    provider,
    prompt,
    settings,
    device,
    allowReadOnlyIntegrations = false,
  } = params;
  const model = settings.llmModelOverride.trim();

  if (provider === "agy") {
    const command = resolveBinaryCommand("agy", device.binaryPaths.agy);
    const args: string[] = [];
    if (allowReadOnlyIntegrations) {
      args.push("--effort", "low", "--settings", AGY_READONLY_INTEGRATION_SETTINGS);
    } else {
      args.push("--disable-slash-commands", "--sandbox", "--effort", "low");
    }
    if (model) {
      args.push("--model", model);
    }
    args.push("-p", prompt);
    return {
      provider,
      command,
      args,
    };
  }

  if (provider === "claude") {
    const command = resolveBinaryCommand("claude", device.binaryPaths.claude);
    const args = [
      "-p",
      "--no-session-persistence",
      "--disable-slash-commands",
      "--settings",
      '{"disableAllHooks":true}',
    ];
    if (allowReadOnlyIntegrations) {
      args.push(
        "--allowedTools",
        "mcp__*",
        "--disallowedTools",
        "Write,Edit,MultiEdit,Bash,NotebookEdit"
      );
    } else {
      args.push("--strict-mcp-config", "--tools=");
    }
    if (model) {
      args.push("--model", model);
    }
    return {
      provider,
      command,
      args,
      stdinText: prompt,
    };
  }

  if (provider === "codex") {
    const command = resolveBinaryCommand("codex", device.binaryPaths.codex);
    const args = ["exec", "--ephemeral", "--skip-git-repo-check", "-s", "read-only"];
    if (!allowReadOnlyIntegrations) {
      args.push("--ignore-user-config");
    } else {
      args.push("-c", "hooks={}");
    }
    if (model) {
      args.push("-m", model);
    }
    args.push("-");
    return {
      provider,
      command,
      args,
      stdinText: prompt,
    };
  }

  const rawTemplate = settings.customCliCommand.trim();
  if (!rawTemplate) {
    throw new Error("Custom CLI command is empty. Configure it in Periodic Digest settings.");
  }
  const tokens = tokenizeCommand(rawTemplate);
  if (tokens.length === 0) {
    throw new Error("Invalid custom CLI command.");
  }

  let usedPlaceholder = false;
  const resolvedTokens = tokens.map((tok) => {
    if (tok.includes("{{prompt}}")) {
      usedPlaceholder = true;
      return tok.replace(/\{\{prompt\}\}/g, prompt);
    }
    return tok;
  });

  return {
    provider: "custom",
    command: resolveBinaryCommand(resolvedTokens[0]),
    args: resolvedTokens.slice(1),
    stdinText: usedPlaceholder ? undefined : prompt,
  };
}

export function tokenizeCommand(cmd: string): string[] {
  const tokens: string[] = [];
  let current = "";
  let quote: '"' | "'" | null = null;

  for (let i = 0; i < cmd.length; i++) {
    const ch = cmd[i];
    if (quote) {
      if (ch === quote) {
        quote = null;
      } else if (ch === "\\" && quote === '"' && i + 1 < cmd.length) {
        current += cmd[++i];
      } else {
        current += ch;
      }
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (/\s/.test(ch)) {
      if (current.length > 0) {
        tokens.push(current);
        current = "";
      }
    } else {
      current += ch;
    }
  }
  if (current.length > 0) {
    tokens.push(current);
  }
  return tokens;
}
