import type { BrowserNative, PanelRect } from "./browser-native";

/**
 * The card in the chat that holds the browser panel while Ultron works: which account is in use, a Stop button, the placeholder the
 * native browser panel is drawn over, and the two questions Ultron can put to the owner (approve this action? / your turn).
 * Everything shown is put on screen as plain text, never as HTML, because action names come from web pages.
 */

type Measure = () => { left: number; top: number; width: number; height: number; right: number; bottom: number };
export type PanelUiOptions = {
  account: string;
  native: Pick<BrowserNative, "panelShow" | "panelMove" | "panelHide">;
  onStop(): void;
  /** The scrolling area the card lives in; the panel is clipped to what is visible there. */
  scrollHost?: HTMLElement | null;
  win?: Pick<Window, "addEventListener" | "removeEventListener"> & { requestAnimationFrame?: (cb: () => void) => number };
  /** Test hook: where the placeholder is. */
  measure?: Measure;
  /** How often the card checks that it is still on screen and where it is. */
  watchMs?: number;
  /** Called once when the card is closed (for example to wipe a guest browser). */
  onClose?: () => void;
};

const MIN_VISIBLE = 40;

export function mountBrowserPanel(host: HTMLElement, opts: PanelUiOptions) {
  const doc = host.ownerDocument;
  const win = opts.win ?? (doc.defaultView as unknown as NonNullable<PanelUiOptions["win"]>);
  let shown = false; let finished = false; let closed = false; let scheduled = false; let lastKey = ""; let watcher: ReturnType<typeof setInterval> | null = null;
  let ask: HTMLElement | null = null;

  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text?: string): HTMLElementTagNameMap[K] => {
    const n = doc.createElement(tag); n.className = className; if (text !== undefined) n.textContent = text; return n;
  };
  const root = el("div", "bpanel");
  const head = el("div", "bpanel-head");
  const who = el("span", "bpanel-acct", `Using: ${opts.account}`);
  const site = el("span", "bpanel-site");
  const stop = el("button", "bpanel-stop", "Stop"); stop.setAttribute("type", "button");
  head.append(who, site, stop);
  const view = el("div", "bpanel-view");
  const status = el("div", "bpanel-status");
  root.append(head, view, status);
  host.append(root);

  const measure: Measure = opts.measure ?? (() => view.getBoundingClientRect());

  /** Where to draw the panel: the placeholder, cut to the visible part of the chat. Too little visible means a one-pixel panel. */
  function rect(): PanelRect {
    const m = measure();
    let { left, top, right, bottom } = m;
    const h = opts.scrollHost;
    if (h && typeof h.getBoundingClientRect === "function") {
      const v = h.getBoundingClientRect();
      left = Math.max(left, v.left); top = Math.max(top, v.top); right = Math.min(right, v.right); bottom = Math.min(bottom, v.bottom);
    }
    const width = right - left; const height = bottom - top;
    if (width < MIN_VISIBLE || height < MIN_VISIBLE) return { x: 0, y: 0, width: 1, height: 1 };
    return { x: Math.max(0, Math.round(left)), y: Math.max(0, Math.round(top)), width: Math.round(width), height: Math.round(height) };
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
  const follow = (): void => { win?.addEventListener("resize", sync); opts.scrollHost?.addEventListener("scroll", sync); };
  const unfollow = (): void => { win?.removeEventListener("resize", sync); opts.scrollHost?.removeEventListener("scroll", sync); };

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
      watcher = setInterval(() => { if (!root.isConnected) void close(); else sync(); }, opts.watchMs ?? 500);
      (watcher as unknown as { unref?: () => void }).unref?.();
    },
    approve: (summary: string, signal: AbortSignal): Promise<boolean> =>
      question<boolean>(`Ultron wants to: ${summary}`, [{ cls: "bpanel-yes", label: "Approve", value: true }, { cls: "bpanel-no", label: "Decline", value: false }], false, signal),
    waitForOwner: (text: string, signal: AbortSignal): Promise<"continue" | "stop"> =>
      question<"continue" | "stop">(text, [{ cls: "bpanel-continue", label: "Continue", value: "continue" }, { cls: "bpanel-no", label: "Stop", value: "stop" }], "stop", signal),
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
    },
    close,
  };
}
