import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { loadSource } from "./_ts-loader.mjs";

const require = createRequire(import.meta.url);
const { parseHTML } = require("linkedom");
const { photoCards } = await loadSource("photo-cards.ts");

const item = (n, over = {}) => ({ id: `art${n}`, kind: "image", title: `Fox ${n}`, prompt: `a fox ${n}`, mime: "image/png", source: "flow", ...over });
function setup(items, over = {}) {
  const { document, window } = parseHTML("<!doctype html><html><body></body></html>");
  const opened = []; const downloads = [];
  const deps = {
    doc: document,
    source: async (it) => (over.failFor === it.id ? Promise.reject(new Error("gone")) : `blob:${it.id}`),
    download: async (it) => { downloads.push(it.id); },
    openViewer: (o) => { opened.push({ index: o.index, srcs: o.items.map((i) => i.src), titles: o.items.map((i) => i.title), dl: o.items.map((i) => i.download) }); return { close() {} }; },
    notify: (m) => { (over.notes ??= []).push(m); },
  };
  const node = photoCards(items, deps);
  document.body.append(node);
  const tick = () => new Promise((r) => setTimeout(r, 0));
  return { document, window, node, opened, downloads, deps, tick, q: (s) => node.querySelector(s), all: (s) => [...node.querySelectorAll(s)] };
}
const click = (w, el) => el.dispatchEvent(new w.Event("click", { bubbles: true }));

test("one picture is shown big, like a photo in a chat, with no frame of buttons around it", async () => {
  const t = setup([item(1)]); await t.tick();
  assert.match(t.node.className, /photo-set/); assert.match(t.node.className, /\bone\b/);
  assert.equal(t.all(".photo").length, 1);
  assert.equal(t.q(".photo img").getAttribute("src"), "blob:art1");
  assert.equal(t.q(".photo img").getAttribute("alt"), "Fox 1");
  assert.equal(t.all(".media-actions").length, 0, "no row of Open / Download buttons");
});

test("tapping the picture opens it full screen", async () => {
  const t = setup([item(1)]); await t.tick();
  click(t.window, t.q(".photo"));
  await t.tick();
  assert.equal(t.opened.length, 1); assert.equal(t.opened[0].index, 0); assert.deepEqual(t.opened[0].srcs, ["blob:art1"]);
});

test("several pictures make a grid, and tapping one opens the viewer on that one with all of them to swipe through", async () => {
  const t = setup([item(1), item(2), item(3)]); await t.tick();
  assert.match(t.node.className, /\bmany\b/); assert.equal(t.all(".photo").length, 3);
  click(t.window, t.all(".photo")[1]); await t.tick();
  assert.equal(t.opened[0].index, 1); assert.deepEqual(t.opened[0].srcs, ["blob:art1", "blob:art2", "blob:art3"]); assert.deepEqual(t.opened[0].titles, ["Fox 1", "Fox 2", "Fox 3"]);
});

test("each picture has a small Download button on it, and the viewer's Download saves the picture on screen", async () => {
  const t = setup([item(1), item(2)]); await t.tick();
  click(t.window, t.all(".photo-dl")[1]); await t.tick();
  assert.deepEqual(t.downloads, ["art2"]);
  click(t.window, t.all(".photo")[0]); await t.tick();
  await t.opened[0].dl[0](); assert.deepEqual(t.downloads, ["art2", "art1"]);
});

test("tapping Download does not also open the viewer", async () => {
  const t = setup([item(1)]); await t.tick();
  click(t.window, t.q(".photo-dl")); await t.tick();
  assert.equal(t.opened.length, 0);
});

test("the caption says what it is and where it was made", async () => {
  const t = setup([item(1)]); await t.tick();
  assert.match(t.q(".photo-caption").textContent, /Fox 1/); assert.match(t.q(".photo-caption").textContent, /Google Flow/);
  const other = setup([item(1, { source: undefined })]); await other.tick();
  assert.doesNotMatch(other.q(".photo-caption").textContent, /Flow/);
});

test("a picture that is no longer on the phone says so instead of showing a broken image", async () => {
  const t = setup([item(1), item(2)], { failFor: "art2" }); await t.tick();
  const bad = t.all(".photo")[1];
  assert.match(bad.textContent, /no longer|could not/i); assert.equal(bad.querySelector("img"), null);
  assert.equal(t.all(".photo")[0].querySelector("img").getAttribute("src"), "blob:art1");
});

test("the titles are shown as plain text", async () => {
  const t = setup([item(1, { title: "<img src=x onerror=alert(1)>" })]); await t.tick();
  assert.equal(t.node.querySelectorAll("img").length, 1, "only our own picture, no injected element");
  assert.match(t.q(".photo-caption").textContent, /<img src=x/);
});
