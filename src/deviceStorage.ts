import type { App } from "obsidian";
import os from "node:os";
import crypto from "node:crypto";
import { DeviceLocalSettings } from "./types";

const LOCAL_STORAGE_KEY = "periodic-digest:device-settings";

function slugifyHostname(host: string): string {
  return (
    host
      .toLowerCase()
      .replace(/\.local$/, "")
      .replace(/[^a-z0-9-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 24) || "device"
  );
}

export function loadDeviceLocalSettings(app: App): DeviceLocalSettings {
  const raw = app.loadLocalStorage(LOCAL_STORAGE_KEY) as Partial<DeviceLocalSettings> | null;
  const host = os.hostname() || "Mac";
  const defaultId = `dev-${slugifyHostname(host)}-${crypto.randomBytes(2).toString("hex")}`;

  const resolved: DeviceLocalSettings = {
    deviceId: raw?.deviceId || defaultId,
    deviceLabel: raw?.deviceLabel || host.replace(/\.local$/, ""),
    llmProviderOverride: raw?.llmProviderOverride || "inherit",
    binaryPaths: {
      agy: raw?.binaryPaths?.agy || "",
      claude: raw?.binaryPaths?.claude || "",
      codex: raw?.binaryPaths?.codex || "",
      gh: raw?.binaryPaths?.gh || "",
    },
  };

  if (!raw?.deviceId) {
    app.saveLocalStorage(LOCAL_STORAGE_KEY, resolved);
  }

  return resolved;
}

export function saveDeviceLocalSettings(app: App, settings: DeviceLocalSettings): void {
  app.saveLocalStorage(LOCAL_STORAGE_KEY, settings);
}
