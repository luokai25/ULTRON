/** The geometry behind the picture viewer: fitting, zooming, panning and swiping. Pure functions, no screen needed. */

export type Size = { w: number; h: number };
export type Point = { x: number; y: number };
/** `x` and `y` move the picture from the centre of the screen, in pixels; `scale` is 1 for the whole picture. */
export type View = { scale: number; x: number; y: number };

export const MIN_SCALE = 1;
export const MAX_SCALE = 8;
export const DOUBLE_TAP_SCALE = 2.5;
const SWIPE_DISTANCE = 60;

export const WHOLE: View = { scale: 1, x: 0, y: 0 };

export const clampScale = (s: number): number => (Number.isFinite(s) ? Math.min(MAX_SCALE, Math.max(MIN_SCALE, s)) : MIN_SCALE);

/** The size of the whole picture on screen: as large as fits, same shape. An unknown size fills the screen. */
export function fit(natural: Size, box: Size): Size {
  if (!(natural.w > 0) || !(natural.h > 0)) return { w: box.w, h: box.h };
  const k = Math.min(box.w / natural.w, box.h / natural.h);
  return { w: natural.w * k, h: natural.h * k };
}

/** Keeps the picture from being dragged off screen: free movement only as far as its edges reach the screen's edges. */
export function clampPan(v: View, content: Size, box: Size): View {
  const scale = clampScale(v.scale);
  const maxX = Math.max(0, (content.w * scale - box.w) / 2);
  const maxY = Math.max(0, (content.h * scale - box.h) / 2);
  return { scale, x: Math.min(maxX, Math.max(-maxX, v.x)) + 0, y: Math.min(maxY, Math.max(-maxY, v.y)) + 0 };
}

/** Zooms to `nextScale` so that the spot under `point` (measured from the screen's centre) stays under it. */
export function zoomAt(v: View, nextScale: number, point: Point, content: Size, box: Size): View {
  const scale = clampScale(nextScale);
  const ratio = scale / v.scale;
  return clampPan({ scale, x: point.x - (point.x - v.x) * ratio, y: point.y - (point.y - v.y) * ratio }, content, box);
}

export const distance = (a: Point, b: Point): number => Math.hypot(a.x - b.x, a.y - b.y);
export const middle = (a: Point, b: Point): Point => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

/** Two fingers: the zoom follows how far apart they are, and the picture follows their middle. */
export function pinchTo(start: View, startDist: number, startMid: Point, dist: number, mid: Point, content: Size, box: Size): View {
  const scale = clampScale(start.scale * (startDist > 0 ? dist / startDist : 1));
  // The spot of the picture that was under the fingers' middle stays under it.
  const qx = (startMid.x - start.x) / start.scale; const qy = (startMid.y - start.y) / start.scale;
  return clampPan({ scale, x: mid.x - scale * qx, y: mid.y - scale * qy }, content, box);
}

/** Double tap: zoom in on that spot, or go back to the whole picture if already zoomed. */
export function toggleZoom(v: View, point: Point, content: Size, box: Size): View {
  return v.scale > 1.05 ? { ...WHOLE } : zoomAt(v, DOUBLE_TAP_SCALE, point, content, box);
}

/** A sideways flick moves to another picture, but only when the picture is not zoomed (then a drag is a pan). */
export function swipeDecision(dx: number, dy: number, scale: number, distanceNeeded = SWIPE_DISTANCE): "next" | "prev" | null {
  if (scale > 1.05) return null;
  if (Math.abs(dx) < distanceNeeded || Math.abs(dx) < Math.abs(dy) * 1.5) return null;
  return dx < 0 ? "next" : "prev";
}
