import { MAX_STEPS, buildStepPrompt, decide, parseModelAction, toCommand, toNav, type ModelAction, type PageSnapshot, type SearchEngine, type SnapshotElement } from "./agent-policy";
import type { AgentCommand, AgentResult, CaptureCrop } from "./browser-native";

/**
 * The browser agent loop. Each round: look at the page, ask the model for ONE action, let the safety policy decide (allow, ask the
 * owner, or refuse), run it, and record it in the activity box. It never types secrets, never approves for itself, and stops within
 * one step when the owner presses Stop.
 *
 * Everything outside this file is passed in (the browser panel, the model, the approval prompt), so the loop runs and is tested
 * without a phone.
 */

export type RunStatus = "done" | "stopped" | "failed" | "limit";
/** Everything needed to carry on a run later from the same step: the history, the notes and how far it got. The page itself stays open. */
export type RunState = { goal: string; history: string[]; notes: string[]; stepsDone: number; readResult: string };
export type RunResult = { status: RunStatus; summary: string; steps: number; state: RunState };

export type AgentLog = {
  start(kind: "thought" | "tool" | "text", title: string, opts?: { detail?: string; account?: string; status?: "running" | "waiting" | "done" | "error" }): string;
  finish(id: string, result: { status?: "done" | "error"; title?: string; detail?: string }): void;
  setStatus(id: string, status: "running" | "waiting" | "done" | "error"): void;
  setTitle(id: string, title: string): void;
  finishAll(reason: string): void;
};

export type AgentLimits = { maxSteps: number; stepMs: number; nativeMs: number; runMs: number; notReadyRetries: number; notReadyDelayMs: number; maxModelWaitMs: number };

export type AgentDeps = {
  native: {
    agent(options: { command: AgentCommand }): Promise<AgentResult>;
    panelNavigate(options: { url: string }): Promise<void>;
    panelHistory(options: { action: "back" | "forward" | "reload" }): Promise<void>;
    /** Real touch and real typing, like a person. When these are missing (or fail) the page script does the click or the typing. */
    panelTap?(options: { x: number; y: number; viewW: number; viewH: number }): Promise<void>;
    panelType?(options: { text: string; clear?: boolean; enter?: boolean }): Promise<void>;
  };
  /** Brings the browser view on screen and settles it, so a tap lands where it was measured. */
  input?: { prepare(): Promise<void> };
  /** The model call. Must stop when the signal is aborted. */
  ask(prompt: { system: string; user: string }, signal: AbortSignal): Promise<string>;
  /** Shows the owner what is about to happen. Resolves true only when the OWNER says yes. Must close when the signal is aborted. */
  approve(request: { summary: string; account: string }, signal: AbortSignal): Promise<boolean>;
  /** Hands the browser panel to the owner (for example to sign in) until he presses Continue or Stop. */
  waitForOwner(question: string, signal: AbortSignal): Promise<"continue" | "stop">;
  log: AgentLog;
  account: { id: string; label: string };
  signal: AbortSignal;
  /** Carry on an earlier run from where it ended, instead of starting again. */
  resume?: RunState;
  /** When no AI model is available: shows the owner a countdown with Try now / Stop. Resolves when it is time to try again. */
  waitForModel?(info: { message: string; seconds: number; attempt: number }, signal: AbortSignal): Promise<"retry" | "stop">;
  /** How long until a key is expected to be usable again (from the keys' cooldowns), or null when unknown. */
  modelWait?(): Promise<number | null>;
  /** Where `search` goes. Defaults to DuckDuckGo. */
  searchEngine?: SearchEngine;
  /** A skill: extra guidance for the model, extra words that need the owner's OK, and a note shown with each such question. */
  skill?: { name: string; guidance: string; extraRisky?: RegExp; approvalNote?: string };
  /** Keeping pictures: files the page offers, and screenshots of the picture on screen. */
  capture?: {
    /** How many pictures have been kept so far. */
    count(): number;
    /** Waits until more than `since` pictures are kept (a download arrived), up to `ms`. */
    waitForNew(since: number, ms: number, signal: AbortSignal): Promise<boolean>;
    /** Makes sure the browser view is on screen and settled before it is measured and photographed. */
    prepare(): Promise<void>;
    /** Photographs the measured part of the panel and keeps the picture. */
    shot(crop: CaptureCrop): Promise<void>;
  };
  limits?: Partial<AgentLimits>;
  sleep?: (ms: number) => Promise<void>;
};

const DEFAULTS: AgentLimits = { maxSteps: MAX_STEPS, stepMs: 60_000, nativeMs: 20_000, runMs: 30 * 60_000, notReadyRetries: 20, notReadyDelayMs: 500, maxModelWaitMs: 90 * 60_000 };
const MAX_INVALID = 3;
const MAX_REFUSED = 5;
const MAX_FAILED = 5;
const MAX_ASKS = 5;
const MAX_NOTES = 20;
const REPEAT_HINT = 3;
const REPEAT_FAIL = 5;

const clip = (s: unknown, n: number): string => String(s ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, n);
/** Page text keeps its line breaks (headings, list items, table rows). */
const clipText = (s: unknown, n: number): string => String(s ?? "").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, " ").replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim().slice(0, n);

/** Trouble that passes: a limit that resets, no key free right now, a slow or unreachable provider. Waiting can fix these. */
const TEMPORARY = /no model is ready|no working provider key|no provider key|rate.?limit|too many requests|\b429\b|quota|exhaust|cooldown|try again|temporar|overload|capacity|\b50[0234]\b|timed out|time.?out|took too long|network|failed to fetch|fetch failed|connection|offline|unavailable/i;
const PAUSES = [20, 40, 60, 120, 180, 300];

class Timeout extends Error { constructor(what: string) { super(`${what} took too long`); this.name = "Timeout"; } }

function limit<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Timeout(what)), ms);
    p.then((v) => { clearTimeout(timer); resolve(v); }, (e) => { clearTimeout(timer); reject(e); });
  });
}

type Raced<T> = { stopped: true } | { stopped: false; value: T };

/** Resolves as soon as the signal aborts, without waiting for the work, so Stop is never held up by a slow page or model. */
function raceStop<T>(p: Promise<T>, signal: AbortSignal): Promise<Raced<T>> {
  return new Promise<Raced<T>>((resolve, reject) => {
    if (signal.aborted) { p.catch(() => undefined); resolve({ stopped: true }); return; }
    const onAbort = (): void => resolve({ stopped: true });
    signal.addEventListener("abort", onAbort, { once: true });
    p.then((value) => { signal.removeEventListener("abort", onAbort); resolve({ stopped: false, value }); }, (e) => { signal.removeEventListener("abort", onAbort); reject(e); });
  });
}

const ERROR_TEXT: Record<string, string> = {
  panel_hidden: "The browser panel was closed.", page_not_ready: "The page is not ready yet.", page_changed: "The page changed.", timeout: "The page did not answer in time.",
  protected_field: "That is a protected field.", unknown_id: "That element is gone.", not_visible: "That element is not visible.", disabled: "That control is disabled.",
  busy: "Another command is still running.", bad_command: "The command was not valid.", no_such_option: "That option is not in the list.", not_a_text_field: "That is not a text field.",
  not_a_select: "That is not a list.", nav_failed: "That address could not be opened.", capture_failed: "The picture could not be saved.", no_image: "There is no picture big enough on the page.", not_an_image: "That is not a picture.", too_small: "That picture is too small to save.", failed: "The page could not do that.",
};
const errorText = (code: unknown): string => ERROR_TEXT[String(code)] ?? "The page could not do that.";

/** Reads the extension's answer into a snapshot, keeping only known fields. A protected field never keeps a value. */
function toSnapshot(r: AgentResult): PageSnapshot {
  const elements: SnapshotElement[] = [];
  if (Array.isArray(r.elements)) {
    for (const raw of r.elements.slice(0, 200)) {
      if (!raw || typeof raw !== "object") continue;
      const e = raw as Record<string, unknown>;
      if (typeof e.id !== "string" || !/^e\d{1,9}$/.test(e.id)) continue;
      const state = Array.isArray(e.state) ? e.state.filter((x): x is string => typeof x === "string").slice(0, 6) : [];
      const item: SnapshotElement = { id: e.id, role: clip(e.role, 20), name: clip(e.name, 80), state };
      if (!state.includes("protected") && typeof e.value === "string" && e.value) item.value = clip(e.value, 80);
      if (typeof e.href === "string" && e.href) item.href = clip(e.href, 90);
      if (typeof e.size === "string" && e.size) item.size = clip(e.size, 12);
      if (typeof e.inView === "boolean") item.inView = e.inView;
      if (typeof e.inputType === "string" && e.inputType) item.inputType = clip(e.inputType, 20);
      if (typeof e.placeholder === "string" && e.placeholder) item.placeholder = clip(e.placeholder, 60);
      if (Array.isArray(e.options)) item.options = e.options.filter((o): o is string => typeof o === "string").slice(0, 15).map((o) => clip(o, 40));
      elements.push(item);
    }
  }
  const snap: PageSnapshot = { url: clip(r.url, 500), title: clip(r.title, 120), elements, text: clipText(r.text, 6000), truncated: r.truncated === true };
  const sc = r.scroll as Record<string, unknown> | undefined;
  if (sc && typeof sc.y === "number" && typeof sc.height === "number" && typeof sc.view === "number") snap.scroll = { y: sc.y, height: sc.height, view: sc.view };
  return snap;
}

/** An address as shown to the owner: site and path, no query. */
function where(url: string): string { try { const u = new URL(url); return clip(u.host + (u.pathname === "/" ? "" : u.pathname), 80); } catch { return clip(url, 80); } }

function describe(a: ModelAction, snap: PageSnapshot): { title: string; past: string } {
  const named = (id: string): string => { const e = snap.elements.find((x) => x.id === id); return e?.name ? `“${clip(e.name, 60)}”` : "an unnamed control"; };
  switch (a.action) {
    case "click": return { title: `Click ${named(a.id)}`, past: `clicked ${a.id} (${named(a.id)})` };
    case "type": return { title: `Type into ${named(a.id)}${a.submit ? " and press Enter" : ""}`, past: `typed into ${a.id} (${named(a.id)})${a.submit ? " and pressed Enter" : ""}` };
    case "select": return { title: `Choose “${clip(a.value, 40)}” in ${named(a.id)}`, past: `chose “${clip(a.value, 40)}” in ${a.id} (${named(a.id)})` };
    case "scroll": { const t = "to" in a ? `to the ${a.to}` : a.by >= 0 ? "down" : "up"; return { title: `Scroll ${t}`, past: `scrolled ${t}` }; }
    case "wait": return { title: a.text ? `Wait for “${clip(a.text, 40)}”` : "Wait for the page", past: a.text ? `waited for “${clip(a.text, 40)}”` : "waited" };
    case "read": return { title: a.id ? `Read ${named(a.id)}` : a.offset ? "Read more of the page" : "Read the page", past: a.id ? `read ${a.id}` : a.offset ? `read the page from character ${a.offset}` : "read the page" };
    case "save_image": return { title: "Save the picture", past: a.id ? `saved the picture ${a.id}` : "saved the biggest picture in view" };
    case "find": return { title: `Find “${clip(a.text, 40)}” on the page`, past: `looked for “${clip(a.text, 40)}” on the page` };
    case "goto": { const w = where(a.url); return { title: `Open ${w}`, past: `opened ${w}` }; }
    case "search": return { title: `Search for “${clip(a.query, 60)}”`, past: `searched for “${clip(a.query, 60)}”` };
    case "back": return { title: "Go back", past: "went back" };
    case "forward": return { title: "Go forward", past: "went forward" };
    case "reload": return { title: "Reload the page", past: "reloaded the page" };
    case "done": return { title: "Finish", past: "finished" };
    case "ask_owner": return { title: "Ask you", past: "asked the owner" };
  }
}

export async function runBrowserAgent(goal: string, deps: AgentDeps): Promise<RunResult> {
  const L: AgentLimits = { ...DEFAULTS, ...(deps.limits ?? {}) };
  const { log, signal, account } = deps;
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const started = Date.now();
  const history: string[] = [...(deps.resume?.history ?? [])];
  const notes: string[] = [...(deps.resume?.notes ?? [])];
  const engine: SearchEngine = deps.searchEngine ?? "duckduckgo";
  const base = deps.resume?.stepsDone ?? 0;
  let steps = base; let invalid = 0; let refused = 0; let failed = 0; let asks = 0; let readResult = deps.resume?.readResult ?? ""; let lastKey = ""; let repeat = 0;

  const end = (status: RunStatus, summary: string): RunResult => {
    if (status === "stopped") log.finishAll(summary); else log.finishAll(status === "done" ? "Finished." : summary);
    return { status, summary, steps, state: { goal, history: [...history], notes: [...notes], stepsDone: steps, readResult } };
  };
  const stopped = (): RunResult => end("stopped", "Stopped by you.");

  async function readPage(): Promise<{ ok: true; snap: PageSnapshot } | { ok: false; result: RunResult }> {
    for (let attempt = 0; attempt <= L.notReadyRetries; attempt++) {
      let raced: Raced<AgentResult>;
      try { raced = await raceStop(limit(deps.native.agent({ command: { cmd: "snapshot" } }), L.nativeMs, "The page"), signal); }
      catch { return { ok: false, result: end("failed", "The page did not answer, so I stopped.") }; }
      if (raced.stopped) return { ok: false, result: stopped() };
      const r = raced.value;
      if (r.ok) return { ok: true, snap: toSnapshot(r) };
      if (r.error === "panel_hidden") return { ok: false, result: end("failed", "The browser panel was closed, so I stopped.") };
      if (["page_not_ready", "page_changed", "busy", "timeout"].includes(String(r.error))) {
        const waited = await raceStop(sleep(L.notReadyDelayMs), signal);
        if (waited.stopped) return { ok: false, result: stopped() };
        continue;
      }
      return { ok: false, result: end("failed", `I could not read the page (${errorText(r.error)})`) };
    }
    return { ok: false, result: end("failed", "The page never became ready, so I stopped.") };
  }

  const canHuman = (): boolean => !!deps.input && typeof deps.native.panelTap === "function" && typeof deps.native.panelType === "function";
  const normal = (t: string): string => t.replace(/\s+/g, " ").trim().toLowerCase();

  /** A real touch at the middle of the control. False means it could not be done and nothing was touched. */
  async function humanTap(id: string): Promise<boolean> {
    try {
      await deps.input!.prepare();
      const w = await deps.native.agent({ command: { cmd: "where", id } });
      if (!w.ok) return false;
      const x = Number(w.x); const y = Number(w.y); const width = Number(w.width); const height = Number(w.height);
      if (![x, y, width, height, Number(w.viewW), Number(w.viewH)].every(Number.isFinite)) return false;
      await deps.native.panelTap!({ x: x + width / 2, y: y + height / 2, viewW: Number(w.viewW), viewH: Number(w.viewH) });
      return true;
    } catch { return false; }
  }

  /** Types for real, then reads the field back. Null means "use the page script instead" (nothing was sent with Enter). */
  async function humanType(id: string, text: string, submit: boolean): Promise<AgentResult | null> {
    if (!(await humanTap(id))) return null;
    await sleep(250);
    try { await deps.native.panelType!({ text, clear: true, enter: submit }); } catch { return null; }
    if (submit) return { ok: true };
    await sleep(200);
    try {
      const back = await deps.native.agent({ command: { cmd: "read", id } });
      const got = back.ok && typeof back.text === "string" ? normal(back.text) : "";
      return got.includes(normal(text).slice(0, 30)) ? { ok: true } : null;
    } catch { return null; }
  }

  /** Measures the picture on screen and keeps a screenshot of exactly that part of the panel. */
  async function saveImage(id: string | undefined): Promise<AgentResult> {
    const cap = deps.capture;
    if (!cap) return { ok: false, error: "capture_failed" };
    try {
      await cap.prepare();
      const box = await deps.native.agent({ command: id ? { cmd: "box", id } : { cmd: "box" } });
      if (!box.ok) return { ok: false, error: String(box.error ?? "capture_failed") };
      const crop: CaptureCrop = { x: Number(box.x), y: Number(box.y), width: Number(box.width), height: Number(box.height), viewW: Number(box.viewW), viewH: Number(box.viewH) };
      await cap.shot(crop);
      return { ok: true };
    } catch { return { ok: false, error: "capture_failed" }; }
  }

  /**
   * Asks the model for the next action. Trouble that passes (every key used up, a rate limit, a slow provider) never ends the run:
   * it is retried at once, then the run pauses on this step with a countdown and tries again, as often as needed. History, notes and
   * the open page are untouched, so the run carries on from this exact step.
   */
  async function askModel(prompt: { system: string; user: string }, thought: string): Promise<{ text: string } | { result: RunResult }> {
    let quick = 0; let pauses = 0; let waitedMs = 0; let waitRow: string | null = null;
    const closeRow = (detail: string): void => { if (waitRow) { log.finish(waitRow, { detail }); waitRow = null; } };
    for (;;) {
      try {
        const raced = await raceStop(limit(deps.ask(prompt, signal), L.stepMs, "The model"), signal);
        if (raced.stopped) return { result: stopped() };
        closeRow("An AI model is available again, so I carried on.");
        return { text: raced.value };
      } catch (e) {
        if (signal.aborted) return { result: stopped() };
        const raw = e instanceof Error ? e.message : String(e);
        if (!(e instanceof Timeout) && !TEMPORARY.test(raw)) {
          const message = `The model failed: ${clip(raw, 200)}`;
          log.finish(thought, { status: "error", title: "The model did not answer", detail: message });
          closeRow("Stopped.");
          return { result: end("failed", message) };
        }
        if (quick < 2) {
          quick++;
          const w = await raceStop(sleep(1500 * quick), signal);
          if (w.stopped) return { result: stopped() };
          continue;
        }
        quick = 0; pauses++;
        let seconds = PAUSES[Math.min(pauses, PAUSES.length) - 1]!;
        try { const known = await deps.modelWait?.(); if (typeof known === "number" && known > 0) seconds = Math.min(300, Math.max(5, Math.ceil(known / 1000) + 2)); } catch { /* keep the usual pause */ }
        if (waitedMs + seconds * 1000 > L.maxModelWaitMs) {
          log.finish(thought, { status: "error", title: "No AI model was available" });
          closeRow("Gave up waiting.");
          return { result: end("failed", "No AI model has been available for a long time. Nothing is lost: say “continue” when a key works again (add one under LLM API KEYS if you like) and I will carry on from this step.") };
        }
        const message = `No AI model is available right now (every key is used up or busy). I will try again in ${seconds} seconds and carry on from this step.`;
        if (!waitRow) waitRow = log.start("tool", "Waiting for an AI model", { status: "waiting", account: account.label, detail: message });
        else log.setTitle(waitRow, "Waiting for an AI model");
        const decision = deps.waitForModel
          ? await raceStop(deps.waitForModel({ message, seconds, attempt: pauses }, signal), signal)
          : await raceStop(sleep(seconds * 1000).then((): "retry" => "retry"), signal);
        if (decision.stopped || decision.value === "stop") { closeRow("Stopped."); return { result: stopped() }; }
        waitedMs += seconds * 1000;
      }
    }
  }

  for (let i = 1; i <= L.maxSteps; i++) {
    const n = base + i;
    if (signal.aborted) return stopped();
    if (Date.now() - started > L.runMs) return end("limit", "Stopped because this run took too long.");

    const page = await readPage();
    if (!page.ok) return page.result;
    const snap = page.snap;
    steps = n;

    const thought = log.start("thought", "Thinking about the next step", { account: account.label });
    const prompt = buildStepPrompt({ goal, accountLabel: account.label, snapshot: snap, history, stepNo: n, maxSteps: base + L.maxSteps, notes, ...(readResult ? { readResult } : {}), ...(deps.capture ? { saved: deps.capture.count() } : {}), ...(deps.skill ? { skill: { name: deps.skill.name, guidance: deps.skill.guidance } } : {}) });
    readResult = "";
    const answer = await askModel(prompt, thought);
    if ("result" in answer) return answer.result;
    const text = answer.text;
    if (signal.aborted) return stopped();

    const parsed = parseModelAction(text);
    if (!parsed.ok) {
      log.finish(thought, { status: "error", title: "That reply was not a usable action", detail: parsed.error });
      history.push(`step ${n}: your reply was not a valid action (${parsed.error}). Reply with ONE JSON object and nothing else, for example {"why":"open it","action":"click","id":"e3"}`);
      if (++invalid >= MAX_INVALID) return end("failed", "The model kept giving replies I could not use, so I stopped.");
      continue;
    }
    invalid = 0;
    const action = parsed.action; const info = describe(action, snap);
    if (parsed.note) { notes.push(parsed.note); if (notes.length > MAX_NOTES) notes.shift(); }
    const detail = [parsed.why, parsed.note ? `Note: ${parsed.note}` : ""].filter(Boolean).join("\n");
    log.finish(thought, { title: parsed.why || info.title, ...(detail ? { detail } : {}) });

    if (action.action === "done") return end("done", action.summary || "Done.");

    if (action.action === "ask_owner") {
      if (++asks > MAX_ASKS) return end("failed", "I asked for your help too many times, so I stopped.");
      const row = log.start("tool", `Needs you: ${action.question}`, { status: "waiting", account: account.label });
      const raced = await raceStop(deps.waitForOwner(action.question, signal), signal);
      if (raced.stopped) return stopped();
      if (raced.value === "stop") { log.finish(row, { status: "error", detail: "You stopped the run." }); return stopped(); }
      log.finish(row, { detail: "You carried on." });
      history.push(`step ${n}: the owner did the step himself and pressed Continue`);
      continue;
    }

    const key = JSON.stringify(action) + "|" + snap.url + "|" + (snap.scroll?.y ?? "") + "|" + snap.text.length + "|" + snap.elements.length;
    repeat = key === lastKey ? repeat + 1 : 1; lastKey = key;

    const decision = decide(action, snap, deps.skill?.extraRisky ? { extraRisky: deps.skill.extraRisky } : {});
    if (decision.kind === "refuse") {
      const row = log.start("tool", info.title, { account: account.label });
      log.finish(row, { status: "error", title: `Not allowed: ${info.title}`, detail: decision.reason });
      history.push(`step ${n}: refused by the app (${decision.reason})`);
      if (++refused >= MAX_REFUSED) return end("failed", "I kept trying things that are not allowed, so I stopped.");
      continue;
    }

    if (repeat >= REPEAT_FAIL) return end("failed", "I was going in circles, repeating the same action, so I stopped.");
    const row = log.start("tool", info.title, { account: account.label, ...(action.action === "type" ? { detail: `Typed: ${clip(action.text, 200)}` } : {}) });
    if (decision.kind === "approve") {
      const question = deps.skill?.approvalNote ? `${decision.summary}. ${deps.skill.approvalNote}` : decision.summary;
      log.setStatus(row, "waiting"); log.setTitle(row, `Waiting for your approval: ${question}`);
      const raced = await raceStop(deps.approve({ summary: question, account: account.label }, signal), signal);
      if (raced.stopped) return stopped();
      if (raced.value !== true) {
        log.finish(row, { status: "error", title: `Declined: ${decision.summary}`, detail: "You said no, so it was not done." });
        history.push(`step ${n}: the owner declined: ${decision.summary}`);
        continue;
      }
      // The page may have moved on while the owner was reading. Only run the action if the same control is still there.
      const again = await readPage();
      if (!again.ok) return again.result;
      const was = "id" in action ? snap.elements.find((e) => e.id === action.id) : undefined;
      const now = "id" in action ? again.snap.elements.find((e) => e.id === action.id) : undefined;
      if (was && (!now || now.role !== was.role || now.name !== was.name)) {
        log.finish(row, { status: "error", title: `Not done: ${decision.summary}`, detail: "The page changed while waiting for your answer, so nothing was done." });
        history.push(`step ${n}: the page changed while waiting for approval, so the action was not run`);
        continue;
      }
      log.setStatus(row, "running"); log.setTitle(row, info.title);
    }

    const nav = toNav(action, engine);
    const command = nav ? null : toCommand(action);
    if (!nav && !command && action.action !== "save_image") return end("failed", "The model asked for something the browser cannot do.");
    const keptBefore = deps.capture?.count() ?? 0;
    const clicked = action.action === "click" ? snap.elements.find((x) => x.id === action.id) : undefined;
    const expectsFile = !!deps.capture && !!clicked && /\b(download|save|export)\b/i.test(clicked.name);
    let result: AgentResult;
    try {
      const work: Promise<AgentResult> = action.action === "save_image" ? saveImage(action.id)
        : action.action === "click" && canHuman() ? (async (): Promise<AgentResult> => ((await humanTap(action.id)) ? { ok: true } : deps.native.agent({ command: command! })))()
        : action.action === "type" && canHuman() ? (async (): Promise<AgentResult> => (await humanType(action.id, action.text, action.submit === true)) ?? deps.native.agent({ command: command! }))()
        : nav
        ? (nav.kind === "goto" ? deps.native.panelNavigate({ url: nav.url }) : deps.native.panelHistory({ action: nav.action })).then((): AgentResult => ({ ok: true }), (): AgentResult => ({ ok: false, error: "nav_failed" }))
        : deps.native.agent({ command: command! });
      const raced = await raceStop(limit(work, L.nativeMs, "The page"), signal);
      if (raced.stopped) return stopped();
      result = raced.value;
    } catch { result = { ok: false, error: "timeout" }; }
    if (signal.aborted) return stopped();

    if (result.ok) {
      failed = 0; refused = 0;
      log.finish(row, { detail: action.action === "wait" && result.found === false ? "The text did not appear." : "Done." });
      let fileNote = "";
      if (action.action === "save_image") fileNote = " (a picture was saved)";
      if (expectsFile && deps.capture) {
        const got = await raceStop(deps.capture.waitForNew(keptBefore, 10_000, signal), signal);
        if (got.stopped) return stopped();
        fileNote = got.value ? " (a file was saved)" : " (no file arrived: the page may want another click, such as choosing a size; otherwise use save_image on the open picture)";
      }
      history.push(`step ${n}: ${info.past} → ok${action.action === "wait" && result.found === false ? " (the text did not appear)" : ""}${fileNote}`);
      if (action.action === "read" && typeof result.text === "string") {
        readResult = result.text + (typeof result.next === "number" ? `\n[More of this page is available: read with offset ${result.next} (of ${String(result.total ?? "?")} characters)]` : "");
      }
      if (action.action === "find") {
        const count = typeof result.count === "number" ? result.count : 0;
        const matches = Array.isArray(result.matches) ? result.matches.filter((m): m is string => typeof m === "string").slice(0, 8) : [];
        readResult = count ? `${count} match${count === 1 ? "" : "es"} for “${action.text}”:\n${matches.map((m) => `- …${m}…`).join("\n")}` : `No matches for “${action.text}” on this page.`;
      }
      if (repeat >= REPEAT_HINT) history.push(`(you have repeated this exact action ${repeat} times and nothing changed; it is not working, try something different)`);
    } else {
      if (result.error === "panel_hidden") { log.finish(row, { status: "error", detail: errorText(result.error) }); return end("failed", "The browser panel was closed, so I stopped."); }
      log.finish(row, { status: "error", detail: errorText(result.error) });
      history.push(`step ${n}: ${info.past} → failed: ${String(result.error ?? "error")} (${errorText(result.error)})`);
      if (++failed >= MAX_FAILED) return end("failed", "Things kept failing on the page, so I stopped.");
    }
  }
  return end("limit", `Stopped after ${L.maxSteps} steps without finishing. Say “continue” and I will carry on from here.`);
}

/** Only one run at a time. */
export function createRunner(): { run(goal: string, deps: AgentDeps): Promise<RunResult>; busy(): boolean } {
  let running = false;
  return {
    busy: () => running,
    async run(goal, deps) {
      if (running) throw new Error("A browser task is already running.");
      running = true;
      try { return await runBrowserAgent(goal, deps); } finally { running = false; }
    },
  };
}
