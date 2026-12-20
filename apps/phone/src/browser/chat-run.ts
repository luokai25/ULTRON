import { extractUrls } from "../connectors/chat-tools";
import type { ChatToolsDeps } from "../connectors/chat-tools";
import { startUrl, type BrowserAccount } from "./accounts";
import { runBrowserAgent, type AgentLog, type RunResult } from "./agent";
import { engineFor } from "./agent-policy";
import { GUEST_ACCOUNT } from "./intent";
import type { BrowserNative, CapturedFile } from "./browser-native";
import { FLOW_START_URL, flowAnswer, flowSkill } from "./flow-skill";
import type { PhotoMedia } from "../connectors/chat-tools";
import { b64ToBytes } from "../media-intent";
import { mountBrowserPanel, type PanelUiOptions } from "./panel-ui";

/**
 * Runs one browser task for a chat message: puts the browser panel in the chat, lets the agent work in it while the owner watches,
 * and turns the outcome into the answer. The panel stays open afterwards (the owner closes it) so he can look at the result.
 */

type Complete = (messages: Array<{ role: "system" | "user"; content: string }>, maxTokens: number, signal?: AbortSignal, effort?: "light" | "deep") => Promise<string>;

export type ChatBrowserDeps = {
  accounts(): readonly BrowserAccount[];
  availability(): Promise<{ available: boolean; reason?: string }>;
  native: BrowserNative;
  complete: Complete;
  log: AgentLog;
  /** The chat turn's own Stop. */
  signal: AbortSignal;
  /** The fixed slot above the message box where the card goes. */
  cardHost(): HTMLElement;
  runner: { run: typeof runBrowserAgent; busy(): boolean };
  /** Stores a picture on the phone and returns the chat item that shows it. */
  saveImage?(blob: Blob, info: { title: string; prompt: string; mime: string }): Promise<PhotoMedia>;
  /** How long to wait for the browser view to settle before photographing it. */
  settleMs?: number;
  win?: PanelUiOptions["win"];
};

function answerFor(r: RunResult): string {
  switch (r.status) {
    case "done": return r.summary;
    case "stopped": return "Stopped. Nothing more will be done. The browser is still open below if you want to look; press Close when you are finished.";
    case "failed": return `I could not finish that: ${r.summary}`;
    case "limit": return r.summary;
  }
}

const clip = (s: string, n: number): string => s.replace(/\s+/g, " ").trim().slice(0, n);
const MAX_PICTURES = 8;

export function createChatBrowser(d: ChatBrowserDeps): NonNullable<ChatToolsDeps["browser"]> {
  /** The card of the latest task. A new task closes it first, so two panels are never stacked. */
  let active: { close(): Promise<void> } | null = null;

  /** Moves the kept files into the chat's own storage. Real downloads are preferred; screenshots are the stand-in when there are none. */
  async function importKept(kept: CapturedFile[], prompt: string): Promise<PhotoMedia[]> {
    const downloads = kept.filter((f) => f.kind === "download");
    const chosen = (downloads.length ? downloads : kept).slice(0, MAX_PICTURES);
    const media: PhotoMedia[] = [];
    for (const f of chosen) {
      try {
        const file = await d.native.captureRead({ id: f.id });
        const blob = new Blob([b64ToBytes(file.base64) as BlobPart], { type: file.mime });
        media.push(await d.saveImage!(blob, { title: clip(prompt, 80), prompt: clip(prompt, 300), mime: file.mime }));
      } catch { /* this one could not be kept; the others still count */ }
    }
    for (const f of kept) await d.native.captureDelete({ id: f.id }).catch(() => undefined);
    return media;
  }

  return {
    accounts: () => d.accounts(),
    available: () => d.availability(),
    async run({ goal, account: wanted, skill, prompt }): Promise<string | { text: string; media?: PhotoMedia[] }> {
      const guest = wanted.id === GUEST_ACCOUNT.id;
      const found = guest ? undefined : d.accounts().find((a) => a.id === wanted.id);
      if (!guest && !found) throw new Error("That account was not found.");
      const account: { id: string; label: string; provider: string; lastUrl?: string } = guest ? { id: GUEST_ACCOUNT.id, label: GUEST_ACCOUNT.label, provider: "guest" } : found!;
      const wipeGuest = (): void => { void d.native.wipe({ accountId: GUEST_ACCOUNT.id }).catch(() => undefined); };
      if (d.runner.busy()) throw new Error("A browser task is already running.");

      const isFlow = skill === "flow";
      if (isFlow && (guest || account.provider !== "google")) throw new Error("Google Flow needs a signed-in Google account.");
      if (isFlow && !d.saveImage) throw new Error("This build cannot keep pictures.");
      if (active) { const old = active; active = null; await old.close(); }

      const stop = new AbortController();
      const relay = (): void => stop.abort();
      if (d.signal.aborted) stop.abort(); else d.signal.addEventListener("abort", relay, { once: true });

      const ui = mountBrowserPanel(d.cardHost(), { account: account.label, native: d.native, onStop: () => stop.abort(), ...(d.settleMs !== undefined ? { settleMs: d.settleMs } : {}), ...(guest ? { onClose: wipeGuest } : {}), ...(d.win ? { win: d.win } : {}) });
      active = ui;
      let listeners: Array<{ remove(): Promise<void> | void }> = [];
      const unlisten = (): void => { for (const l of listeners) { try { void l.remove(); } catch { /* nothing to remove */ } } listeners = []; };

      // Pictures kept while the task runs: files the page offered, and screenshots. `waitForNew` lets the loop wait for a download.
      const kept: CapturedFile[] = [];
      let waiters: Array<() => void> = [];
      const keep = (f: CapturedFile): void => { kept.push(f); const w = waiters; waiters = []; for (const fn of w) fn(); };
      try {
        if (guest) await d.native.wipe({ accountId: GUEST_ACCOUNT.id }).catch(() => undefined);
        const first = isFlow ? FLOW_START_URL : extractUrls(goal)[0] ?? (guest ? "https://duckduckgo.com/" : account.lastUrl ?? startUrl(found!, "account"));
        await ui.open(account.id, first);
        if (typeof d.native.addListener === "function") {
          const a = await d.native.addListener("pageChanged", (page) => ui.setPage(page.url, page.title)).catch(() => null);
          if (a) listeners.push(a);
          if (isFlow) { const b = await d.native.addListener("fileCaptured", keep).catch(() => null); if (b) listeners.push(b); }
        }
      } catch (e) { unlisten(); await ui.close(); d.signal.removeEventListener("abort", relay); throw e; }

      let result: RunResult;
      try {
        result = await d.runner.run(goal, {
          native: d.native,
          ask: (prompt, signal) => d.complete([{ role: "system", content: prompt.system }, { role: "user", content: prompt.user }], 500, signal, "light"),
          approve: (req, signal) => ui.approve(req.summary, signal),
          waitForOwner: (question, signal) => ui.waitForOwner(question, signal),
          input: { prepare: () => ui.reveal() },
          log: d.log, account: { id: account.id, label: account.label }, signal: stop.signal, searchEngine: engineFor(account.provider),
          ...(isFlow ? { skill: flowSkill(prompt ?? goal), capture: {
            count: () => kept.length,
            prepare: () => ui.reveal(),
            shot: async (crop) => { keep(await d.native.panelScreenshot({ crop })); },
            waitForNew: (since, ms, sig) => new Promise<boolean>((resolve) => {
              if (kept.length > since) { resolve(true); return; }
              let finished = false;
              const end = (v: boolean): void => { if (finished) return; finished = true; clearTimeout(timer); sig.removeEventListener("abort", onAbort); waiters = waiters.filter((w) => w !== wake); resolve(v); };
              const wake = (): void => end(kept.length > since);
              const onAbort = (): void => end(false);
              const timer = setTimeout(() => end(false), ms);
              waiters.push(wake); sig.addEventListener("abort", onAbort, { once: true });
            }),
          } } : {}),
        });
      } catch (e) { await ui.close(); throw e; }
      finally { d.signal.removeEventListener("abort", relay); unlisten(); }
      if (isFlow) {
        const media = await importKept(kept, prompt ?? goal);
        const text = flowAnswer({ status: result.status, summary: result.summary, saved: media.length });
        ui.finish(text, result.status);
        return media.length ? { text, media } : text;
      }
      ui.finish(answerFor(result), result.status);
      return answerFor(result);
    },
  };
}
