import { registerPlugin, type PluginListenerHandle } from "@capacitor/core";

/** Where the web layer's placeholder is, in CSS pixels (from getBoundingClientRect). */
export type PanelRect = { x: number; y: number; width: number; height: number };

/** The fixed list of things Ultron can do on a page. Anything else is refused on both sides. */
export type AgentCommand =
  | { cmd: "snapshot" }
  | { cmd: "click"; id: string }
  | { cmd: "type"; id: string; text: string; submit?: boolean }
  | { cmd: "select"; id: string; value: string }
  | { cmd: "scroll"; to: "top" | "bottom" }
  | { cmd: "scroll"; by: number }
  | { cmd: "wait"; text?: string; ms?: number }
  | { cmd: "read"; id?: string; offset?: number }
  | { cmd: "find"; text: string };

/** What the page-control extension answers. Protected fields never carry a value. */
export type AgentResult = { ok: boolean; error?: string; [key: string]: unknown };

/**
 * The native account browser (src/.../UltronBrowserPlugin.java). The full-screen browser returns only the last address and title.
 * The panel is a small browser inside the main screen that Ultron can operate through `agent`.
 */
export type BrowserNative = {
  isAvailable(): Promise<{ available: boolean; reason?: string }>;
  open(options: { accountId: string; url: string; label: string }): Promise<{ url: string; title: string }>;
  wipe(options: { accountId: string }): Promise<void>;
  panelShow(options: { accountId: string; url: string; rect: PanelRect }): Promise<void>;
  panelMove(options: { rect: PanelRect }): Promise<void>;
  panelHide(): Promise<void>;
  /** Sends the panel's page to an ordinary public https address. */
  panelNavigate(options: { url: string }): Promise<void>;
  panelHistory(options: { action: "back" | "forward" | "reload" }): Promise<void>;
  agent(options: { command: AgentCommand }): Promise<AgentResult>;
  addListener(event: "pageChanged", listener: (page: { url: string; title: string }) => void): Promise<PluginListenerHandle>;
};

export const nativeBrowser = registerPlugin<BrowserNative>("UltronBrowser");
