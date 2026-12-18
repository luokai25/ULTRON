import { extractUrls } from "../connectors/chat-tools";
import type { ChatToolsDeps } from "../connectors/chat-tools";
import { startUrl, type BrowserAccount } from "./accounts";
import { runBrowserAgent, type AgentLog, type RunResult } from "./agent";
import { engineFor } from "./agent-policy";
import { GUEST_ACCOUNT } from "./intent";
import type { BrowserNative } from "./browser-native";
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

export function createChatBrowser(d: ChatBrowserDeps): NonNullable<ChatToolsDeps["browser"]> {
  /** The card of the latest task. A new task closes it first, so two panels are never stacked. */
  let active: { close(): Promise<void> } | null = null;
  return {
    accounts: () => d.accounts(),
    available: () => d.availability(),
    async run({ goal, account: wanted }): Promise<string> {
      const guest = wanted.id === GUEST_ACCOUNT.id;
      const found = guest ? undefined : d.accounts().find((a) => a.id === wanted.id);
      if (!guest && !found) throw new Error("That account was not found.");
      const account: { id: string; label: string; provider: string; lastUrl?: string } = guest ? { id: GUEST_ACCOUNT.id, label: GUEST_ACCOUNT.label, provider: "guest" } : found!;
      const wipeGuest = (): void => { void d.native.wipe({ accountId: GUEST_ACCOUNT.id }).catch(() => undefined); };
      if (d.runner.busy()) throw new Error("A browser task is already running.");

      if (active) { const old = active; active = null; await old.close(); }

      const stop = new AbortController();
      const relay = (): void => stop.abort();
      if (d.signal.aborted) stop.abort(); else d.signal.addEventListener("abort", relay, { once: true });

      const ui = mountBrowserPanel(d.cardHost(), { account: account.label, native: d.native, onStop: () => stop.abort(), ...(guest ? { onClose: wipeGuest } : {}), ...(d.win ? { win: d.win } : {}) });
      active = ui;
      let listener: { remove(): Promise<void> | void } | null = null;
      const unlisten = (): void => { try { void listener?.remove(); } catch { /* nothing to remove */ } listener = null; };
      try {
        if (guest) await d.native.wipe({ accountId: GUEST_ACCOUNT.id }).catch(() => undefined);
        const first = extractUrls(goal)[0] ?? (guest ? "https://duckduckgo.com/" : account.lastUrl ?? startUrl(found!, "account"));
        await ui.open(account.id, first);
        if (typeof d.native.addListener === "function") listener = await d.native.addListener("pageChanged", (page) => ui.setPage(page.url, page.title)).catch(() => null);
      } catch (e) { unlisten(); await ui.close(); d.signal.removeEventListener("abort", relay); throw e; }

      let result: RunResult;
      try {
        result = await d.runner.run(goal, {
          native: d.native,
          ask: (prompt, signal) => d.complete([{ role: "system", content: prompt.system }, { role: "user", content: prompt.user }], 500, signal, "light"),
          approve: (req, signal) => ui.approve(req.summary, signal),
          waitForOwner: (question, signal) => ui.waitForOwner(question, signal),
          log: d.log, account: { id: account.id, label: account.label }, signal: stop.signal, searchEngine: engineFor(account.provider),
        });
      } catch (e) { await ui.close(); throw e; }
      finally { d.signal.removeEventListener("abort", relay); unlisten(); }
      ui.finish(answerFor(result), result.status);
      return answerFor(result);
    },
  };
}
