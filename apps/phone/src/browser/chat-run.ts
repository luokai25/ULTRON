import { extractUrls } from "../connectors/chat-tools";
import type { ChatToolsDeps } from "../connectors/chat-tools";
import { startUrl, type BrowserAccount } from "./accounts";
import { runBrowserAgent, type AgentLimits, type AgentLog, type RunResult, type RunState } from "./agent";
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
  /** What survives from one chat message to the next: the open card and the task that can be carried on. Create it once. */
  session?: BrowserSession;
  /** How long until a key is expected to work again (from the keys' cooldowns), or null when unknown. */
  modelWait?(): Promise<number | null>;
  /** Sends "continue" into the chat (the card's Continue button). */
  onContinue?(): void;
  limits?: Partial<AgentLimits>;
  sleep?(ms: number): Promise<void>;
  tickMs?: number;
};

type Ui = ReturnType<typeof mountBrowserPanel>;
type Task = {
  goal: string; prompt: string; isFlow: boolean; guest: boolean;
  account: { id: string; label: string; provider: string; lastUrl?: string };
  ui: Ui; stop: AbortController;
  /** Pictures kept and not yet shown. */
  kept: CapturedFile[]; waiters: Array<() => void>;
  /** Where the task got to, so it can be carried on from there. */
  state: RunState | null;
};
export type BrowserSession = { active: { close(): Promise<void> } | null; last: Task | null };
export const createBrowserSession = (): BrowserSession => ({ active: null, last: null });

const CONTINUE_HINT = " Say “continue” and I will carry on from this step.";
const withHint = (text: string, status: RunResult["status"]): string => (status === "done" || /continue/i.test(text) ? text : text + CONTINUE_HINT);


function answerFor(r: RunResult): string {
  switch (r.status) {
    case "done": return r.summary;
    case "stopped": return withHint("Stopped. Nothing more will be done unless you say so. The browser is still open below if you want to look.", r.status);
    case "failed": return withHint(`I could not finish that: ${r.summary}`, r.status);
    case "limit": return withHint(r.summary, r.status);
  }
}

const clip = (s: string, n: number): string => s.replace(/\s+/g, " ").trim().slice(0, n);
const MAX_PICTURES = 8;

export function createChatBrowser(d: ChatBrowserDeps): NonNullable<ChatToolsDeps["browser"]> {
  const session = d.session ?? createBrowserSession();

  /** Moves the kept files into the chat's own storage. Real downloads are preferred; screenshots are the stand-in when there are none. */
  async function importKept(task: Task): Promise<PhotoMedia[]> {
    const kept = task.kept.splice(0);
    const downloads = kept.filter((f) => f.kind === "download");
    const chosen = (downloads.length ? downloads : kept).slice(0, MAX_PICTURES);
    const media: PhotoMedia[] = [];
    for (const f of chosen) {
      try {
        const file = await d.native.captureRead({ id: f.id });
        const blob = new Blob([b64ToBytes(file.base64) as BlobPart], { type: file.mime });
        media.push(await d.saveImage!(blob, { title: clip(task.prompt, 80), prompt: clip(task.prompt, 300), mime: file.mime }));
      } catch { /* this one could not be kept; the others still count */ }
    }
    for (const f of kept) await d.native.captureDelete({ id: f.id }).catch(() => undefined);
    return media;
  }

  /** One stretch of work on a task: from the start, or carrying on from where an earlier stretch ended. */
  async function segment(task: Task, fresh: boolean): Promise<string | { text: string; media?: PhotoMedia[] }> {
    const stop = new AbortController(); task.stop = stop;
    const relay = (): void => stop.abort();
    if (d.signal.aborted) stop.abort(); else d.signal.addEventListener("abort", relay, { once: true });
    let listeners: Array<{ remove(): Promise<void> | void }> = [];
    const unlisten = (): void => { for (const l of listeners) { try { void l.remove(); } catch { /* nothing to remove */ } } listeners = []; };
    const keep = (f: CapturedFile): void => { task.kept.push(f); const w = task.waiters; task.waiters = []; for (const fn of w) fn(); };
    const ui = task.ui;

    if (typeof d.native.addListener === "function") {
      const a = await d.native.addListener("pageChanged", (page) => ui.setPage(page.url, page.title)).catch(() => null);
      if (a) listeners.push(a);
      if (task.isFlow) { const b = await d.native.addListener("fileCaptured", keep).catch(() => null); if (b) listeners.push(b); }
    }

    let result: RunResult;
    try {
      result = await d.runner.run(task.goal, {
        native: d.native,
        ask: (prompt, signal) => d.complete([{ role: "system", content: prompt.system }, { role: "user", content: prompt.user }], 500, signal, "light"),
        approve: (req, signal) => ui.approve(req.summary, signal),
        waitForOwner: (question, signal) => ui.waitForOwner(question, signal),
        waitForModel: (info, signal) => ui.waitForModel(info.message, info.seconds, signal),
        ...(d.modelWait ? { modelWait: d.modelWait } : {}),
        ...(task.state && !fresh ? { resume: task.state } : {}),
        ...(d.limits ? { limits: d.limits } : {}),
        ...(d.sleep ? { sleep: d.sleep } : {}),
        input: { prepare: () => ui.reveal() },
        log: d.log, account: { id: task.account.id, label: task.account.label }, signal: stop.signal, searchEngine: engineFor(task.account.provider),
        ...(task.isFlow ? { skill: flowSkill(task.prompt), capture: {
          count: () => task.kept.length,
          prepare: () => ui.reveal(),
          shot: async (crop) => { keep(await d.native.panelScreenshot({ crop })); },
          waitForNew: (since, ms, sig) => new Promise<boolean>((resolve) => {
            if (task.kept.length > since) { resolve(true); return; }
            let finished = false;
            const end = (v: boolean): void => { if (finished) return; finished = true; clearTimeout(timer); sig.removeEventListener("abort", onAbort); task.waiters = task.waiters.filter((w) => w !== wake); resolve(v); };
            const wake = (): void => end(task.kept.length > since);
            const onAbort = (): void => end(false);
            const timer = setTimeout(() => end(false), ms);
            task.waiters.push(wake); sig.addEventListener("abort", onAbort, { once: true });
          }),
        } } : {}),
      });
    } finally { d.signal.removeEventListener("abort", relay); unlisten(); }

    task.state = result.state;
    session.last = result.status === "done" ? null : task;
    if (task.isFlow) {
      const media = await importKept(task);
      const text = withHint(flowAnswer({ status: result.status, summary: result.summary, saved: media.length }), result.status);
      ui.finish(text, result.status);
      return media.length ? { text, media } : text;
    }
    const text = answerFor(result);
    ui.finish(text, result.status);
    return text;
  }

  return {
    accounts: () => d.accounts(),
    available: () => d.availability(),
    canResume: () => !!session.last && !session.last.ui.isClosed() && !d.runner.busy(),
    async resume(): Promise<string | { text: string; media?: PhotoMedia[] }> {
      const task = session.last;
      if (!task || task.ui.isClosed()) { session.last = null; throw new Error("There is no task to carry on. Ask me again."); }
      if (d.runner.busy()) throw new Error("A browser task is already running.");
      task.ui.reopen();
      return segment(task, false);
    },
    async run({ goal, account: wanted, skill, prompt }): Promise<string | { text: string; media?: PhotoMedia[] }> {
      const guest = wanted.id === GUEST_ACCOUNT.id;
      const found = guest ? undefined : d.accounts().find((a) => a.id === wanted.id);
      if (!guest && !found) throw new Error("That account was not found.");
      const account: Task["account"] = guest ? { id: GUEST_ACCOUNT.id, label: GUEST_ACCOUNT.label, provider: "guest" } : found!;
      const wipeGuest = (): void => { void d.native.wipe({ accountId: GUEST_ACCOUNT.id }).catch(() => undefined); };
      if (d.runner.busy()) throw new Error("A browser task is already running.");

      const isFlow = skill === "flow";
      if (isFlow && (guest || account.provider !== "google")) throw new Error("Google Flow needs a signed-in Google account.");
      if (isFlow && !d.saveImage) throw new Error("This build cannot keep pictures.");
      // A new task replaces the earlier card, so two panels are never stacked, and the earlier task can no longer be carried on.
      session.last = null;
      if (session.active) { const old = session.active; session.active = null; await old.close(); }

      const task: Task = { goal, prompt: prompt ?? goal, isFlow, guest, account, ui: undefined as unknown as Ui, stop: new AbortController(), kept: [], waiters: [], state: null };
      task.ui = mountBrowserPanel(d.cardHost(), {
        account: account.label, native: d.native, onStop: () => task.stop.abort(),
        ...(d.settleMs !== undefined ? { settleMs: d.settleMs } : {}), ...(d.tickMs !== undefined ? { tickMs: d.tickMs } : {}),
        ...(d.onContinue ? { onContinue: d.onContinue } : {}), ...(d.win ? { win: d.win } : {}),
        onClose: () => { if (session.last === task) session.last = null; if (session.active === task.ui) session.active = null; if (guest) wipeGuest(); },
      });
      session.active = task.ui;
      try {
        if (guest) await d.native.wipe({ accountId: GUEST_ACCOUNT.id }).catch(() => undefined);
        const first = isFlow ? FLOW_START_URL : extractUrls(goal)[0] ?? (guest ? "https://duckduckgo.com/" : account.lastUrl ?? startUrl(found!, "account"));
        await task.ui.open(account.id, first);
      } catch (e) { await task.ui.close(); throw e; }
      try { return await segment(task, true); }
      catch (e) { await task.ui.close(); throw e; }
    },
  };
}
