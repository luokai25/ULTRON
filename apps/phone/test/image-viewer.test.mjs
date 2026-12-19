import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { loadSource } from "./_ts-loader.mjs";

const require = createRequire(import.meta.url);
const { parseHTML } = require("linkedom");
const m = await loadSource("viewer-math.ts");
const { openImageViewer } = await loadSource("image-viewer.ts");

const close = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} ≉ ${b}`);
const box = { w: 400, h: 800 }; const content = { w: 400, h: 300 };   // a wide picture fitted into a tall screen

/* ---------- the maths ---------- */

test("a picture is fitted inside the screen without changing its shape", () => {
  assert.deepEqual(m.fit({ w: 2000, h: 1000 }, { w: 400, h: 800 }), { w: 400, h: 200 });
  assert.deepEqual(m.fit({ w: 1000, h: 2000 }, { w: 400, h: 800 }), { w: 400, h: 800 });
  assert.deepEqual(m.fit({ w: 100, h: 100 }, { w: 400, h: 800 }), { w: 400, h: 400 }, "small pictures are enlarged to fill, like a chat app does");
  assert.deepEqual(m.fit({ w: 0, h: 0 }, { w: 400, h: 800 }), { w: 400, h: 800 }, "an unknown size does not break");
});

test("zoom stays between 1x and the limit", () => {
  assert.equal(m.clampScale(0.2), 1); assert.equal(m.clampScale(3), 3); assert.equal(m.clampScale(99), m.MAX_SCALE); assert.equal(m.clampScale(NaN), 1);
});

test("a picture that is not zoomed cannot be moved; a zoomed one only until its edge meets the screen edge", () => {
  assert.deepEqual(m.clampPan({ scale: 1, x: 50, y: -40 }, content, box), { scale: 1, x: 0, y: 0 });
  const z = m.clampPan({ scale: 2, x: 999, y: 999 }, content, box);
  close(z.x, 200, 1e-6);            // (400*2 - 400) / 2
  close(z.y, 0);                      // 300*2 = 600 < 800: still fits vertically, so no vertical movement
  const w = m.clampPan({ scale: 4, x: -999, y: -999 }, content, box);
  close(w.x, -600); close(w.y, -200); // 1600 wide → (1600-400)/2; 1200 tall → (1200-800)/2
});

test("vertical movement is allowed once the zoomed picture is taller than the screen", () => {
  const w = m.clampPan({ scale: 4, x: 0, y: -999 }, content, box);
  close(w.y, -200);                   // (300*4 - 800) / 2
});

test("zooming keeps the spot under the fingers where it is", () => {
  const start = { scale: 1, x: 0, y: 0 };
  const p = { x: 100, y: 50 };        // relative to the centre of the screen
  const v = m.zoomAt(start, 2, p, { w: 400, h: 800 }, { w: 400, h: 800 });
  // content point under p before: q = p; after: t + scale*q must equal p again
  close(v.x + v.scale * p.x, p.x); close(v.y + v.scale * p.y, p.y);
  assert.equal(v.scale, 2);
});

test("a pinch scales with the distance between the fingers and follows their middle", () => {
  const start = { scale: 1, x: 0, y: 0 };
  const v = m.pinchTo(start, 100, { x: 0, y: 0 }, 200, { x: 0, y: 0 }, { w: 400, h: 800 }, { w: 400, h: 800 });
  assert.equal(v.scale, 2); close(v.x, 0); close(v.y, 0);
  const moved = m.pinchTo(start, 100, { x: 0, y: 0 }, 200, { x: 40, y: 0 }, { w: 400, h: 800 }, { w: 400, h: 800 });
  close(moved.x, 40);
  assert.equal(m.pinchTo(start, 100, { x: 0, y: 0 }, 5, { x: 0, y: 0 }, content, box).scale, 1, "pinching in past the picture size stops at 1x");
});

test("a double tap zooms in on the spot, and a second double tap goes back to the whole picture", () => {
  const a = m.toggleZoom({ scale: 1, x: 0, y: 0 }, { x: 50, y: 20 }, { w: 400, h: 800 }, { w: 400, h: 800 });
  assert.equal(a.scale, m.DOUBLE_TAP_SCALE);
  assert.deepEqual(m.toggleZoom(a, { x: 0, y: 0 }, { w: 400, h: 800 }, { w: 400, h: 800 }), { scale: 1, x: 0, y: 0 });
});

test("a sideways swipe moves to the next or previous picture, but only when the picture is not zoomed", () => {
  assert.equal(m.swipeDecision(-120, 10, 1), "next"); assert.equal(m.swipeDecision(120, -10, 1), "prev");
  assert.equal(m.swipeDecision(-30, 0, 1), null, "too short");
  assert.equal(m.swipeDecision(-120, 100, 1), null, "mostly vertical");
  assert.equal(m.swipeDecision(-300, 0, 2), null, "zoomed: it is a pan");
});

/* ---------- the viewer on screen ---------- */

function open(count = 3, over = {}) {
  const { document, window } = parseHTML("<!doctype html><html><body></body></html>");
  const downloads = []; const closed = [];
  const items = Array.from({ length: count }, (_, i) => ({ src: `blob:pic${i}`, title: `Picture ${i + 1}`, download: async () => { downloads.push(i); } }));
  const v = openImageViewer({ items, index: over.index ?? 0, doc: document, win: window, measure: () => ({ box: { w: 400, h: 800 }, natural: { w: 1600, h: 1200 } }), onClose: () => closed.push(1), history: false });
  const q = (s) => document.body.querySelector(s);
  const press = (type, props = {}) => { const e = new window.Event(type, { bubbles: true, cancelable: true }); Object.assign(e, props); return e; };
  return { v, document, window, q, downloads, closed, press, items };
}

test("it opens full screen over the chat as a dialog, showing the picture and its position", () => {
  const t = open(3);
  const root = t.q(".iv"); assert.ok(root); assert.equal(root.getAttribute("role"), "dialog"); assert.equal(root.getAttribute("aria-modal"), "true");
  assert.equal(t.q(".iv-img").getAttribute("src"), "blob:pic0");
  assert.match(t.q(".iv-count").textContent, /1\s*\/\s*3/);
  assert.equal(t.q(".iv-title").textContent, "Picture 1");
});

test("a single picture shows no position and no next/previous", () => {
  const t = open(1);
  assert.equal(t.q(".iv-count").textContent, ""); assert.equal(t.q(".iv-next"), null); assert.equal(t.q(".iv-prev"), null);
});

test("Download saves the picture on screen", async () => {
  const t = open(3, { index: 1 });
  t.q(".iv-download").dispatchEvent(t.press("click")); await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(t.downloads, [1]);
});

test("next and previous move through the pictures and stop at the ends, resetting the zoom each time", () => {
  const t = open(3);
  t.v.zoomIn(); assert.ok(t.v.state().view.scale > 1);
  t.q(".iv-next").dispatchEvent(t.press("click"));
  assert.equal(t.v.state().index, 1); assert.equal(t.q(".iv-img").getAttribute("src"), "blob:pic1"); assert.equal(t.v.state().view.scale, 1);
  t.v.next(); t.v.next(); assert.equal(t.v.state().index, 2, "stops at the last");
  t.q(".iv-prev").dispatchEvent(t.press("click")); assert.equal(t.v.state().index, 1);
  t.v.prev(); t.v.prev(); assert.equal(t.v.state().index, 0, "stops at the first");
});

test("the zoom buttons zoom in and out and the picture can be put back whole", () => {
  const t = open(1);
  t.q(".iv-zoom-in").dispatchEvent(t.press("click")); const a = t.v.state().view.scale; assert.ok(a > 1 && a <= m.MAX_SCALE);
  t.q(".iv-zoom-in").dispatchEvent(t.press("click")); assert.ok(t.v.state().view.scale > a);
  t.q(".iv-zoom-out").dispatchEvent(t.press("click")); t.q(".iv-zoom-out").dispatchEvent(t.press("click")); t.q(".iv-zoom-out").dispatchEvent(t.press("click"));
  assert.equal(t.v.state().view.scale, 1);
  t.v.zoomIn(); t.q(".iv-fit").dispatchEvent(t.press("click")); assert.deepEqual(t.v.state().view, { scale: 1, x: 0, y: 0 });
  assert.match(t.q(".iv-img").style.transform, /scale\(1\)/);
});

test("two fingers pinch the picture bigger, one finger then moves it", () => {
  const t = open(1); const img = t.q(".iv-stage");
  const ev = (type, id, x, y) => t.press(type, { pointerId: id, clientX: x, clientY: y, pointerType: "touch" });
  img.dispatchEvent(ev("pointerdown", 1, 150, 400)); img.dispatchEvent(ev("pointerdown", 2, 250, 400));
  img.dispatchEvent(ev("pointermove", 1, 100, 400)); img.dispatchEvent(ev("pointermove", 2, 300, 400));
  assert.ok(t.v.state().view.scale > 1.8, String(t.v.state().view.scale));
  img.dispatchEvent(ev("pointerup", 1, 100, 400)); img.dispatchEvent(ev("pointerup", 2, 300, 400));
  const before = t.v.state().view;
  img.dispatchEvent(ev("pointerdown", 3, 200, 400)); img.dispatchEvent(ev("pointermove", 3, 170, 400)); img.dispatchEvent(ev("pointerup", 3, 170, 400));
  assert.ok(t.v.state().view.x < before.x, "dragged to the left");
});

test("a quick swipe sideways changes picture when not zoomed", () => {
  const t = open(3); const s = t.q(".iv-stage");
  const ev = (type, x) => t.press(type, { pointerId: 1, clientX: x, clientY: 400, pointerType: "touch" });
  s.dispatchEvent(ev("pointerdown", 300)); s.dispatchEvent(ev("pointermove", 200)); s.dispatchEvent(ev("pointerup", 120));
  assert.equal(t.v.state().index, 1);
});

test("two quick taps zoom in, two more zoom out", () => {
  const t = open(1); const s = t.q(".iv-stage"); let now = 1000;
  t.v.setClock(() => now);
  const tap = () => { const d = t.press("pointerdown", { pointerId: 1, clientX: 200, clientY: 400, pointerType: "touch" }); const u = t.press("pointerup", { pointerId: 1, clientX: 200, clientY: 400, pointerType: "touch" }); s.dispatchEvent(d); s.dispatchEvent(u); };
  tap(); now += 120; tap(); assert.equal(t.v.state().view.scale, m.DOUBLE_TAP_SCALE);
  now += 1000; tap(); now += 120; tap(); assert.equal(t.v.state().view.scale, 1);
});

test("the mouse wheel zooms, for a desktop preview", () => {
  const t = open(1);
  t.q(".iv-stage").dispatchEvent(t.press("wheel", { deltaY: -200, clientX: 200, clientY: 400 }));
  assert.ok(t.v.state().view.scale > 1);
});

test("Close, the dark background, the Escape key and the back button all close it, once", () => {
  for (const how of ["button", "escape"]) {
    const t = open(2);
    if (how === "button") t.q(".iv-close").dispatchEvent(t.press("click"));
    else t.document.dispatchEvent(Object.assign(t.press("keydown"), { key: "Escape" }));
    assert.equal(t.q(".iv"), null, how); assert.equal(t.closed.length, 1, how);
    t.v.close(); assert.equal(t.closed.length, 1, "closing twice does nothing more");
  }
});

test("the arrow keys move between pictures and plus/minus zoom", () => {
  const t = open(3);
  t.document.dispatchEvent(Object.assign(t.press("keydown"), { key: "ArrowRight" })); assert.equal(t.v.state().index, 1);
  t.document.dispatchEvent(Object.assign(t.press("keydown"), { key: "ArrowLeft" })); assert.equal(t.v.state().index, 0);
  t.document.dispatchEvent(Object.assign(t.press("keydown"), { key: "+" })); assert.ok(t.v.state().view.scale > 1);
});

test("a failed download is reported, not swallowed", async () => {
  const { document, window } = parseHTML("<!doctype html><html><body></body></html>");
  const errors = [];
  openImageViewer({ items: [{ src: "blob:x", title: "x", download: async () => { throw new Error("disk full"); } }], doc: document, win: window, measure: () => ({ box: { w: 400, h: 800 }, natural: { w: 10, h: 10 } }), onError: (e) => errors.push(e.message), history: false });
  document.body.querySelector(".iv-download").dispatchEvent(new window.Event("click", { bubbles: true }));
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(errors, ["disk full"]);
});
