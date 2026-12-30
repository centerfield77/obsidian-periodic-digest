import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DeviceLocalSettings, PeriodicDigestSettings } from "../types";
import { buildCliInvocation, getEffectiveProvider } from "./providers";
import { resolveShellEnv } from "./shellEnv";

export async function runSubscriptionLlm(params: {
  prompt: string;
  settings: PeriodicDigestSettings;
  device: DeviceLocalSettings;
  allowReadOnlyIntegrations?: boolean;
}): Promise<string> {
  const { prompt, settings, device, allowReadOnlyIntegrations = false } = params;
  const provider = getEffectiveProvider(settings, device);
  const spec = buildCliInvocation({
    provider,
    prompt,
    settings,
    device,
    allowReadOnlyIntegrations,
  });
  const env = await resolveShellEnv();

  const sandboxDir = fs.mkdtempSync(path.join(os.tmpdir(), "periodic-digest-sandbox-"));
  const timeoutMs = Math.max(20, settings.cliTimeoutSeconds || 240) * 1000;

  try {
    return await new Promise<string>((resolve, reject) => {
      const child = spawn(spec.command, spec.args, {
        cwd: sandboxDir,
        env,
        shell: false,
        stdio: ["pipe", "pipe", "pipe"],
      });

      let stdout = "";
      let stderr = "";
      let timedOut = false;

      const timer = window.setTimeout(() => {
        timedOut = true;
        child.kill("SIGTERM");
        window.setTimeout(() => {
          try {
            child.kill("SIGKILL");
          } catch {
            // ignore
          }
        }, 2000);
      }, timeoutMs);

      child.stdout.on("data", (chunk: Buffer) => {
        stdout += chunk.toString("utf8");
      });

      child.stderr.on("data", (chunk: Buffer) => {
        stderr += chunk.toString("utf8");
      });

      child.on("error", (err) => {
        window.clearTimeout(timer);
        reject(
          new Error(
            `Failed to launch "${spec.command}" (${spec.provider}): ${err.message}. Check that the CLI is installed and signed in.`
          )
        );
      });

      child.on("close", (code) => {
        window.clearTimeout(timer);
        if (timedOut) {
          reject(
            new Error(
              `LLM CLI "${spec.command}" timed out after ${settings.cliTimeoutSeconds}s.`
            )
          );
          return;
        }
        if (code !== 0) {
          const combinedErr = [stderr.trim(), stdout.trim()].filter(Boolean).join(" | ");
          const errSnippet = combinedErr.slice(0, 600) || `exit code ${code}`;
          reject(new Error(`LLM CLI "${spec.command}" failed (${code}): ${errSnippet}`));
          return;
        }

        const cleaned = cleanModelOutput(stdout);
        if (!cleaned) {
          reject(new Error(`LLM CLI "${spec.command}" returned empty output.`));
          return;
        }
        resolve(cleaned);
      });

      if (spec.stdinText !== undefined) {
        child.stdin.write(spec.stdinText, "utf8");
      }
      child.stdin.end();
    });
  } finally {
    try {
      fs.rmSync(sandboxDir, { recursive: true, force: true });
    } catch {
      // ignore cleanup failure
    }
  }
}

export function cleanModelOutput(raw: string): string {
  let out = raw.trim();
  const fenceMatch = /^```(?:markdown|md)?\s*\n([\s\S]*?)\n```$/i.exec(out);
  if (fenceMatch) {
    out = fenceMatch[1].trim();
  }
  out = out
    .replace(/<!--\s*PERIODIC-DIGEST:START[\s\S]*?-->/gi, "")
    .replace(/<!--\s*PERIODIC-DIGEST:END\s*-->/gi, "")
    .trim();
  return out;
}

export async function testCliConnection(params: {
  settings: PeriodicDigestSettings;
  device: DeviceLocalSettings;
}): Promise<{ ok: boolean; provider: string; message: string }> {
  const { settings, device } = params;
  const provider = getEffectiveProvider(settings, device);
  try {
    const reply = await runSubscriptionLlm({
      prompt: "Reply with the exact single word: READY",
      settings: { ...settings, cliTimeoutSeconds: 45 },
      device,
      allowReadOnlyIntegrations: false,
    });
    return {
      ok: true,
      provider,
      message: reply.slice(0, 120),
    };
  } catch (e) {
    return {
      ok: false,
      provider,
      message: e instanceof Error ? e.message : String(e),
    };
  }
}
