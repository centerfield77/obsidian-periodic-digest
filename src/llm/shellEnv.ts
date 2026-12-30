import { execFile } from "node:child_process";
import os from "node:os";
import path from "node:path";

let cachedEnv: NodeJS.ProcessEnv | null = null;

const COMMON_EXTRA_PATHS =
  process.platform === "win32"
    ? []
    : [
        "/opt/homebrew/bin",
        "/usr/local/bin",
        path.join(os.homedir(), ".local", "bin"),
        path.join(os.homedir(), ".cargo", "bin"),
        path.join(os.homedir(), ".volta", "bin"),
        path.join(os.homedir(), ".mise", "shims"),
        path.join(os.homedir(), ".asdf", "shims"),
      ];

/**
 * Resolves the user's interactive login shell PATH once so GUI-launched Obsidian
 * can find Homebrew, nvm, mise, volta, ~/.local/bin, etc.
 */
export async function resolveShellEnv(): Promise<NodeJS.ProcessEnv> {
  if (cachedEnv) return cachedEnv;

  const baseEnv: NodeJS.ProcessEnv = { ...process.env };
  if (process.platform === "win32") {
    cachedEnv = baseEnv;
    return cachedEnv;
  }

  const userShell = process.env.SHELL || "/bin/zsh";
  const resolvedPath = await new Promise<string | null>((resolve) => {
    execFile(
      userShell,
      ["-lic", 'printf "__PATH_START__%s__PATH_END__" "$PATH"'],
      { timeout: 4000 },
      (err, stdout) => {
        if (err || !stdout) {
          resolve(null);
          return;
        }
        const m = /__PATH_START__([\s\S]*?)__PATH_END__/.exec(stdout);
        resolve(m ? m[1] : null);
      }
    );
  });

  const existingParts = (resolvedPath || baseEnv.PATH || "").split(path.delimiter).filter(Boolean);
  for (const extra of COMMON_EXTRA_PATHS) {
    if (!existingParts.includes(extra)) {
      existingParts.push(extra);
    }
  }

  baseEnv.PATH = existingParts.join(path.delimiter);
  cachedEnv = baseEnv;
  return cachedEnv;
}

export function resolveBinaryCommand(
  defaultName: string,
  overridePath?: string
): string {
  if (overridePath && overridePath.trim().length > 0) {
    const trimmed = overridePath.trim();
    if (trimmed.startsWith("~/")) {
      return path.join(os.homedir(), trimmed.slice(2));
    }
    return trimmed;
  }
  return defaultName;
}
