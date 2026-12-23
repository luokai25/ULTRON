import type { BrowserNative, PanelRect } from "./browser-native";

/**
 * The card that holds the browser panel while Ultron works. It lives in a fixed slot above the message box, outside the scrolling chat,
 * so the browser stays exactly where it is while the chat scrolls. It holds: which account is in use, a Stop button, the placeholder the
 * native browser panel is drawn over, and the two questions Ultron can put to the owner (approve this action? / your turn).
 * Everything shown is put on screen as plain text, never as HTML, because action names come from web pages.
 */

type Measure = () => { left: number; top: number; width: number; height: number; right: number; bottom: number };
export type PanelUiOptions = {
  account: string;
  native: Pick<BrowserNative, "panelShow" | "panelMove" | "panelHide">;
  onStop(): void;
  win?: Pick<Window, "addEventListener" | "removeEventListener"> & {
    requestAnimationFrame?: (cb: () => void) => number;
    visualViewport?: { addEventListener(type: string, cb: () => void): void; removeEventListener(type: string, cb: () => void): void } | null;
  };
  /** Test hook: where the placeholder is. */
  measure?: Measure;
  /** How often the card checks that it is still on screen and where it is. */
  watchMs?: number;
  /** How long reveal waits for the browser view to settle on screen before it is measured. */
  settleMs?: number;
  /** How often the countdown for an unavailable AI model ticks (a second). */
  tickMs?: number;
  /** Shown as a Continue button when a task ended before it was done. */
  onContinue?: () => void;
  /** Called once when the card is closed (for example to wipe a guest browser). */
  onClose?: () => void;
};

const MIN_VISIBLE = 40;
const HIDDEN: PanelRect = { x: 0, y: 0, width: 1, height: 1 };

export function mountBrowserPanel(host: HTMLElement, opts: PanelUiOptions) {
  const doc = host.ownerDocument;
  const win = opts.win ?? (doc.defaultView as unknown as NonNullable<PanelUiOptions["win"]>);
  let collapsed = false; let shown = false; let finished = false; let closed = false; let scheduled = false; let lastKey = ""; let watcher: ReturnType<typeof setInterval> | null = null;
  let ask: HTMLElement | null = null;
  let resumeBtn: HTMLButtonElement | null = null;

  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text?: string): HTMLElementTagNameMap[K] => {
    const n = doc.createElement(tag); n.className = className; if (text !== undefined) n.textContent = text; return n;
  };
  const root = el("div", "bpanel");
  const head = el("div", "bpanel-head");
  const who = el("span", "bpanel-acct", `Using: ${opts.account}`);
  const site = el("span", "bpanel-site");
  const toggle = el("button", "bpanel-toggle", "Hide view"); toggle.setAttribute("type", "button");
  const stop = el("button", "bpanel-stop", "Stop"); stop.setAttribute("type", "button");
  head.append(who, site, toggle, stop);
  const view = el("div", "bpanel-view");
  const status = el("div", "bpanel-status");
  root.append(head, view, status);
  host.append(root);

  const measure: Measure = opts.measure ?? (() => view.getBoundingClientRect());

  /** True when something else on the page is drawn over the card (a menu, a sheet), which the native browser would otherwise hide. */
  function covered(m: ReturnType<Measure>): boolean {
    const at = (doc as unknown as { elementFromPoint?: (x: number, y: number) => Element | null }).elementFromPoint;
    if (typeof at !== "function") return false;
    const points: Array<[number, number]> = [[(m.left + m.right) / 2, (m.top + m.bottom) / 2], [m.left + 12, m.top + 12], [m.right - 12, m.bottom - 12]];
    return points.some(([x, y]) => { const hit = at.call(doc, x, y); return !!hit && !root.contains(hit); });
  }

  /** Where to draw the panel: over the placeholder. Folded away, too small to be useful, or covered by something else: a one-pixel panel. */
  function rect(): PanelRect {
    if (collapsed) return HIDDEN;
    const m = measure();
    const width = m.right - m.left; const height = m.bottom - m.top;
    if (width < MIN_VISIBLE || height < MIN_VISIBLE || covered(m)) return HIDDEN;
    return { x: Math.max(0, Math.round(m.left)), y: Math.max(0, Math.round(m.top)), width: Math.round(width), height: Math.round(height) };
  }

  const sync = (): void => {
    if (!shown || closed || scheduled) return;
    scheduled = true;
    const run = (): void => {
      scheduled = false;
      if (!shown || closed) return;
      const r = rect(); const key = `${r.x},${r.y},${r.width},${r.height}`;
      if (key === lastKey) return;
      lastKey = key;
      void opts.native.panelMove({ rect: r }).catch(() => undefined);
    };
    if (win?.requestAnimationFrame) win.requestAnimationFrame(run); else setTimeout(run, 16);
  };
  // The card does not scroll with the chat, so only changes of the window itself matter: rotating, the keyboard opening or closing.
  const follow = (): void => {
    win?.addEventListener("resize", sync); win?.addEventListener("orientationchange", sync);
    win?.visualViewport?.addEventListener("resize", sync); win?.visualViewport?.addEventListener("scroll", sync);
  };
  const unfollow = (): void => {
    win?.removeEventListener("resize", sync); win?.removeEventListener("orientationchange", sync);
    win?.visualViewport?.removeEventListener("resize", sync); win?.visualViewport?.removeEventListener("scroll", sync);
  };

  /** Folds the browser view away (the card, the account and the questions stay) or brings it back. */
  function setCollapsed(on: boolean): void {
    if (collapsed === on) return;
    collapsed = on;
    root.className = on ? "bpanel collapsed" : "bpanel";
    toggle.textContent = on ? "Show view" : "Hide view";
    lastKey = ""; sync();
  }
  toggle.addEventListener("click", () => setCollapsed(!collapsed));

  async function close(): Promise<void> {
    if (closed) return;
    closed = true; shown = false; unfollow();
    try { opts.onClose?.(); } catch { /* closing must always finish */ }
    if (watcher) { clearInterval(watcher); watcher = null; }
    ask?.remove(); ask = null; root.remove();
    await opts.native.panelHide().catch(() => undefined);
  }

  stop.addEventListener("click", () => { if (finished) void close(); else opts.onStop(); });

  /** One question at a time, with the buttons given. Resolves with the pressed button, or `onAbort` when the run is stopped. */
  function question<T>(text: string, buttons: Array<{ cls: string; label: string; value: T }>, onAbort: T, signal: AbortSignal): Promise<T> {
    ask?.remove();
    if (signal.aborted) return Promise.resolve(onAbort);
    return new Promise<T>((resolve) => {
      const box = el("div", "bpanel-ask");
      box.setAttribute("role", "alert");
      box.append(el("p", "bpanel-q", text));
      const row = el("div", "bpanel-btns");
      const done = (v: T): void => { signal.removeEventListener("abort", abort); box.remove(); if (ask === box) ask = null; resolve(v); };
      const abort = (): void => done(onAbort);
      for (const b of buttons) { const btn = el("button", b.cls, b.label); btn.setAttribute("type", "button"); btn.addEventListener("click", () => done(b.value)); row.append(btn); }
      box.append(row); root.insertBefore(box, status); ask = box;
      signal.addEventListener("abort", abort, { once: true });
    });
  }

  return {
    async open(accountId: string, url: string): Promise<void> {
      const first = rect();
      await opts.native.panelShow({ accountId, url, rect: first });
      lastKey = `${first.x},${first.y},${first.width},${first.height}`;
      shown = true; follow();
      // If the chat is redrawn the card disappears with it, and a native panel must never be left floating on its own. The same check
      // follows the card when another screen covers it.
      watcher = setInterval(() => { if (!root.isConnected) void close(); else sync(); }, opts.watchMs ?? 250);
      (watcher as unknown as { unref?: () => void }).unref?.();
    },
    approve: (summary: string, signal: AbortSignal): Promise<boolean> =>
      question<boolean>(`Ultron wants to: ${summary}`, [{ cls: "bpanel-yes", label: "Approve", value: true }, { cls: "bpanel-no", label: "Decline", value: false }], false, signal),
    waitForOwner: (text: string, signal: AbortSignal): Promise<"continue" | "stop"> => {
      setCollapsed(false); // the owner has to be able to see the page to do his part
      return question<"continue" | "stop">(text, [{ cls: "bpanel-continue", label: "Continue", value: "continue" }, { cls: "bpanel-no", label: "Stop", value: "stop" }], "stop", signal);
    },
    /** Makes sure the browser view is on screen and has settled, so what is on it can be measured and photographed. */
    async reveal(): Promise<void> {
      const wasFolded = collapsed;
      setCollapsed(false);
      await new Promise<void>((r) => setTimeout(r, wasFolded ? (opts.settleMs ?? 400) : Math.min(opts.settleMs ?? 400, 150)));
    },
    /** Shows which site the panel is on: the site only, never the rest of the address. */
    setPage(url: string, _title?: string): void {
      let host = "";
      try { const u = new URL(url); if (u.protocol === "https:" || u.protocol === "http:") host = u.host; } catch { host = ""; }
      site.textContent = host;
    },
    finish(summary: string, kind: "done" | "stopped" | "failed" | "limit"): void {
      finished = true; ask?.remove(); ask = null;
      status.textContent = summary; status.dataset.kind = kind;
      stop.textContent = "Close";
      resumeBtn?.remove(); resumeBtn = null;
      if (kind !== "done" && opts.onContinue) {
        resumeBtn = el("button", "bpanel-resume", "Continue"); resumeBtn.setAttribute("type", "button");
        resumeBtn.addEventListener("click", () => opts.onContinue?.());
        root.append(resumeBtn);
      }
    },
    /** A finished card becomes a working one again, for a task that carries on from where it ended. */
    reopen(): void {
      if (closed) return;
      finished = false; stop.textContent = "Stop";
      status.textContent = ""; delete status.dataset.kind;
      resumeBtn?.remove(); resumeBtn = null;
    },
    isClosed: (): boolean => closed,
    /** No AI model is available: say so, count down to the next try, and let the owner try at once or stop. */
    waitForModel(message: string, seconds: number, signal: AbortSignal): Promise<"retry" | "stop"> {
      ask?.remove(); ask = null;
      if (signal.aborted) return Promise.resolve("stop");
      return new Promise<"retry" | "stop">((resolve) => {
        const box = el("div", "bpanel-ask");
        box.setAttribute("role", "alert");
        box.append(el("p", "bpanel-q", message));
        const count = el("p", "bpanel-count"); box.append(count);
        const row = el("div", "bpanel-btns");
        let left = Math.max(1, Math.round(seconds));
        const paint = (): void => { count.textContent = `Next try in ${left} s`; };
        let timer: ReturnType<typeof setInterval> | null = null;
        const done = (v: "retry" | "stop"): void => { if (timer) clearInterval(timer); signal.removeEventListener("abort", abort); box.remove(); if (ask === box) ask = null; resolve(v); };
        const abort = (): void => done("stop");
        const yes = el("button", "bpanel-yes", "Try now"); yes.setAttribute("type", "button"); yes.addEventListener("click", () => done("retry"));
        const no = el("button", "bpanel-no", "Stop"); no.setAttribute("type", "button"); no.addEventListener("click", () => done("stop"));
        row.append(yes, no); box.append(row); root.insertBefore(box, status); ask = box; paint();
        timer = setInterval(() => { left -= 1; if (left <= 0) done("retry"); else paint(); }, opts.tickMs ?? 1000);
        signal.addEventListener("abort", abort, { once: true });
      });
    },
    close,
  };
}
