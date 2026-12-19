import { WHOLE, clampPan, distance, fit, middle, pinchTo, swipeDecision, toggleZoom, zoomAt, type Point, type Size, type View } from "./viewer-math";

/**
 * A full-screen picture viewer like a messaging app's: pinch or double-tap to zoom, drag to move, swipe to see the next picture,
 * a Download button, and buttons for zoom as well (so it works without a touch screen too).
 */

export type ViewerItem = { src: string; title: string; download(): Promise<void> };
export type ViewerOptions = {
  items: ViewerItem[];
  index?: number;
  onClose?: () => void;
  onError?: (error: Error) => void;
  doc?: Document;
  win?: Window;
  /** Test hook: how big the screen area and the picture are. */
  measure?: () => { box: Size; natural: Size };
  /** Whether to take part in the back button (history). Off in tests. */
  history?: boolean;
};

const BUTTON_ZOOM = 1.6;
const DOUBLE_TAP_MS = 300;
const TAP_SLOP = 24;

export function openImageViewer(opts: ViewerOptions) {
  const doc = opts.doc ?? document;
  const win = opts.win ?? window;
  const items = opts.items;
  let index = Math.min(Math.max(0, opts.index ?? 0), Math.max(0, items.length - 1));
  let view: View = { ...WHOLE };
  let closed = false;
  let clock: () => number = () => Date.now();
  let usedHistory = false;

  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text?: string): HTMLElementTagNameMap[K] => { const n = doc.createElement(tag); n.className = cls; if (text !== undefined) n.textContent = text; return n; };
  const button = (cls: string, label: string, text: string): HTMLButtonElement => { const b = el("button", cls, text); b.type = "button"; b.setAttribute("aria-label", label); return b; };

  const root = el("div", "iv"); root.setAttribute("role", "dialog"); root.setAttribute("aria-modal", "true"); root.setAttribute("aria-label", "Picture viewer");
  const top = el("div", "iv-top");
  const closeBtn = button("iv-close", "Close", "×");
  const heading = el("div", "iv-heading"); const title = el("div", "iv-title"); const count = el("div", "iv-count"); heading.append(title, count);
  const downloadBtn = button("iv-download", "Download", "Download");
  top.append(closeBtn, heading, downloadBtn);
  const stage = el("div", "iv-stage");
  const img = el("img", "iv-img"); img.setAttribute("draggable", "false");
  stage.append(img);
  const bottom = el("div", "iv-bottom");
  const zoomOutBtn = button("iv-zoom-out", "Zoom out", "−"); const zoomInBtn = button("iv-zoom-in", "Zoom in", "+"); const fitBtn = button("iv-fit", "Show the whole picture", "Fit");
  bottom.append(zoomOutBtn, fitBtn, zoomInBtn);
  root.append(top, stage, bottom);
  let prevBtn: HTMLButtonElement | null = null; let nextBtn: HTMLButtonElement | null = null;
  if (items.length > 1) {
    prevBtn = button("iv-prev", "Previous picture", "‹"); nextBtn = button("iv-next", "Next picture", "›");
    root.append(prevBtn, nextBtn);
  }
  doc.body.append(root);

  const measure = (): { box: Size; natural: Size } => opts.measure?.() ?? {
    box: { w: stage.clientWidth || win.innerWidth, h: stage.clientHeight || win.innerHeight },
    natural: { w: img.naturalWidth, h: img.naturalHeight },
  };
  const content = (): Size => { const m = measure(); return fit(m.natural, m.box); };

  function apply(): void {
    img.style.transform = `translate3d(${view.x}px, ${view.y}px, 0) scale(${view.scale})`;
    fitBtn.hidden = view.scale <= 1.001;
  }
  function setView(next: View): void { const m = measure(); view = clampPan(next, fit(m.natural, m.box), m.box); apply(); }

  function show(i: number): void {
    index = i; view = { ...WHOLE };
    img.setAttribute("src", items[i]!.src); img.setAttribute("alt", items[i]!.title);
    title.textContent = items[i]!.title;
    count.textContent = items.length > 1 ? `${i + 1} / ${items.length}` : "";
    if (prevBtn) prevBtn.disabled = i === 0;
    if (nextBtn) nextBtn.disabled = i === items.length - 1;
    apply();
  }

  const centre = (): Point => ({ x: 0, y: 0 });
  /** A screen position relative to the middle of the stage. */
  const rel = (e: { clientX: number; clientY: number }): Point => {
    const r = typeof stage.getBoundingClientRect === "function" ? stage.getBoundingClientRect() : null;
    const m = measure();
    const left = r && r.width ? r.left : 0; const topY = r && r.height ? r.top : 0;
    return { x: e.clientX - left - m.box.w / 2, y: e.clientY - topY - m.box.h / 2 };
  };

  const api = {
    root,
    state: () => ({ index, view: { ...view } }),
    setClock: (fn: () => number): void => { clock = fn; },
    zoomIn: (): void => setView(zoomAt(view, view.scale * BUTTON_ZOOM, centre(), content(), measure().box)),
    zoomOut: (): void => setView(zoomAt(view, view.scale / BUTTON_ZOOM, centre(), content(), measure().box)),
    reset: (): void => { view = { ...WHOLE }; apply(); },
    next: (): void => { if (index < items.length - 1) show(index + 1); },
    prev: (): void => { if (index > 0) show(index - 1); },
    close,
  };

  function close(): void {
    if (closed) return;
    closed = true;
    doc.removeEventListener("keydown", onKey);
    win.removeEventListener("popstate", onPop);
    root.remove();
    if (usedHistory) { usedHistory = false; try { win.history.back(); } catch { /* nothing to go back to */ } }
    opts.onClose?.();
  }
  function onPop(): void { usedHistory = false; close(); }
  function onKey(e: Event): void {
    const key = (e as KeyboardEvent).key;
    if (key === "Escape") close();
    else if (key === "ArrowRight") api.next();
    else if (key === "ArrowLeft") api.prev();
    else if (key === "+" || key === "=") api.zoomIn();
    else if (key === "-" || key === "_") api.zoomOut();
  }

  closeBtn.addEventListener("click", close);
  zoomInBtn.addEventListener("click", api.zoomIn); zoomOutBtn.addEventListener("click", api.zoomOut); fitBtn.addEventListener("click", api.reset);
  prevBtn?.addEventListener("click", api.prev); nextBtn?.addEventListener("click", api.next);
  downloadBtn.addEventListener("click", () => {
    const label = downloadBtn.textContent; downloadBtn.disabled = true; downloadBtn.textContent = "Saving…";
    items[index]!.download().catch((e: unknown) => { opts.onError?.(e instanceof Error ? e : new Error("Could not download that picture.")); }).finally(() => { downloadBtn.disabled = false; downloadBtn.textContent = label; });
  });
  doc.addEventListener("keydown", onKey);

  // Touch, mouse and pen: one pointer pans (or swipes), two pointers pinch.
  const pointers = new Map<number, Point>();
  let panStart: { p: Point; view: View } | null = null;
  let pinch: { dist: number; mid: Point; view: View } | null = null;
  let swipeFrom: Point | null = null; let moved = false;
  let lastTap: { at: number; p: Point } | null = null;

  stage.addEventListener("pointerdown", (e) => {
    const ev = e as PointerEvent; const p = { x: ev.clientX, y: ev.clientY };
    pointers.set(ev.pointerId, p);
    try { stage.setPointerCapture?.(ev.pointerId); } catch { /* not supported */ }
    if (pointers.size === 1) { panStart = { p, view: { ...view } }; swipeFrom = p; moved = false; }
    else if (pointers.size === 2) {
      const [a, b] = [...pointers.values()] as [Point, Point];
      const mid = middle(a, b); const r = rel({ clientX: mid.x, clientY: mid.y });
      pinch = { dist: distance(a, b), mid: r, view: { ...view } }; panStart = null; swipeFrom = null;
    }
  });
  stage.addEventListener("pointermove", (e) => {
    const ev = e as PointerEvent;
    if (!pointers.has(ev.pointerId)) return;
    pointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
    const m = measure(); const c = fit(m.natural, m.box);
    if (pinch && pointers.size >= 2) {
      const [a, b] = [...pointers.values()] as [Point, Point];
      const mid = middle(a, b);
      view = pinchTo(pinch.view, pinch.dist, pinch.mid, distance(a, b), rel({ clientX: mid.x, clientY: mid.y }), c, m.box); apply(); moved = true;
    } else if (panStart && pointers.size === 1) {
      const p = pointers.get(ev.pointerId)!;
      if (Math.hypot(p.x - panStart.p.x, p.y - panStart.p.y) > 6) moved = true;
      if (panStart.view.scale > 1.001) { view = clampPan({ scale: panStart.view.scale, x: panStart.view.x + (p.x - panStart.p.x), y: panStart.view.y + (p.y - panStart.p.y) }, c, m.box); apply(); }
    }
  });
  const end = (e: Event): void => {
    const ev = e as PointerEvent; const p = { x: ev.clientX, y: ev.clientY };
    const wasSingle = pointers.size === 1;
    pointers.delete(ev.pointerId);
    if (pinch && pointers.size < 2) pinch = null;
    if (!wasSingle) { panStart = null; return; }
    const from = swipeFrom; swipeFrom = null; panStart = null;
    if (!from) return;
    const dx = p.x - from.x; const dy = p.y - from.y;
    const swipe = swipeDecision(dx, dy, view.scale);
    if (swipe) { lastTap = null; if (swipe === "next") api.next(); else api.prev(); return; }
    if (!moved || Math.hypot(dx, dy) < TAP_SLOP) {
      const now = clock();
      if (lastTap && now - lastTap.at < DOUBLE_TAP_MS && Math.hypot(p.x - lastTap.p.x, p.y - lastTap.p.y) < TAP_SLOP * 2) {
        lastTap = null; const m = measure(); setView(toggleZoom(view, rel({ clientX: p.x, clientY: p.y }), fit(m.natural, m.box), m.box));
      } else lastTap = { at: now, p };
    }
  };
  stage.addEventListener("pointerup", end);
  stage.addEventListener("pointercancel", (e) => { const ev = e as PointerEvent; pointers.delete(ev.pointerId); pinch = null; panStart = null; swipeFrom = null; });
  stage.addEventListener("wheel", (e) => {
    const ev = e as WheelEvent; ev.preventDefault?.();
    const m = measure();
    setView(zoomAt(view, view.scale * Math.pow(1.0015, -ev.deltaY), rel(ev), fit(m.natural, m.box), m.box));
  });
  img.addEventListener("load", apply);

  show(index);
  if (opts.history !== false) {
    try { win.history.pushState({ pictureViewer: true }, ""); usedHistory = true; win.addEventListener("popstate", onPop); } catch { /* no history here */ }
  }
  (closeBtn as HTMLButtonElement).focus?.();
  return api;
}
