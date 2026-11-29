import { registerPlugin } from "@capacitor/core";

/** The native account browser (src/.../UltronBrowserPlugin.java). It never returns cookies or page contents, only the last address and title. */
export type BrowserNative = {
  isAvailable(): Promise<{ available: boolean; reason?: string }>;
  open(options: { accountId: string; url: string; label: string }): Promise<{ url: string; title: string }>;
  wipe(options: { accountId: string }): Promise<void>;
};

export const nativeBrowser = registerPlugin<BrowserNative>("UltronBrowser");
