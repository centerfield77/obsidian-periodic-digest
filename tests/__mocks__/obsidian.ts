if (typeof (globalThis as { window?: unknown }).window === "undefined") {
  (globalThis as { window?: unknown }).window = globalThis;
}

export function getLanguage(): string {
  return "en";
}

export function normalizePath(p: string): string {
  return p.replace(/\\/g, "/").replace(/\/+/g, "/").replace(/^\/|\/$/g, "");
}

export async function requestUrl(): Promise<{ json: unknown; text: string; status: number }> {
  return { json: {}, text: "", status: 200 };
}

export class TFile {
  path = "";
  basename = "";
  extension = "md";
  stat = { ctime: 0, mtime: 0, size: 0 };
}

export class Notice {
  constructor(_message: string, _timeout?: number) {}
}

export class Plugin {}
export class PluginSettingTab {}
export class Modal {}
export class Setting {}
export class SecretComponent {}
