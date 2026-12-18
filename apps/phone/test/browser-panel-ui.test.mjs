import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { loadSource } from "./_ts-loader.mjs";

const require = createRequire(import.meta.url);
const { parseHTML } = require("linkedom");
const { mountBrowserPanel } = await loadSource("browser/panel-ui.ts");

function setup(over = {}) {
  const { document } = parseHTML("<!doctype html><html><body><div id='host'></div></body></html>");
  const host = document.getElementById("host");
  const handlers = {};
  const win = { addEventListener: (t, fn) => { handlers[t] = fn; }, removeEventListener: (t) => { delete handlers[t]; }, requestAnimationFrame: (fn) => { fn(); return 1; } };
  const calls = [];
  let box = { left: 10, top: 100, width: 300, height: 260 };
  const native = {
    panelShow: async (o) => { calls.push(["show", o]); }, panelMove: async (o) => { calls.push(["move", o]); }, panelHide: async () => { calls.push(["hide"]); },
  };
  let stops = 0;
  const ui = mountBrowserPanel(host, { account: "Work Google", native, win, onStop: () => { stops++; }, measure: () => ({ ...box, right: box.left + box.width, bottom: box.top + box.height }), ...over });
  return { document, host, ui, calls, handlers, setBox: (b) => { box = b; }, stops: () => stops, click: (sel) => host.querySelector(sel).click() };
}
const tick = () => new Promise((r) => setTimeout(r, 0));

test("it shows which account is in use and has a Stop button", () => {
  const t = setup();
  assert.match(t.host.textContent, /Work Google/); assert.ok(t.host.querySelector(".bpanel-stop"));
  t.click(".bpanel-stop"); assert.equal(t.stops(), 1);
});

test("opening places the browser panel over the placeholder", async () => {
  const t = setup();
  await t.ui.open("aaaaaaaa", "https://example.test/");
  assert.deepEqual(t.calls[0], ["show", { accountId: "aaaaaaaa", url: "https://example.test/", rect: { x: 10, y: 100, width: 300, height: 260 } }]);
});

test("it follows the placeholder when the window changes size or the chat scrolls", async () => {
  const t = setup();
  await t.ui.open("aaaaaaaa", "https://example.test/");
  t.setBox({ left: 10, top: 40, width: 300, height: 260 }); t.handlers.resize();
  await tick();
  assert.deepEqual(t.calls.at(-1), ["move", { rect: { x: 10, y: 40, width: 300, height: 260 } }]);
});

test("the owner can approve or decline, and the question is written as plain text", async () => {
  const t = setup();
  const yes = t.ui.approve("Click “<img src=x onerror=alert(1)>Send” (button) on example.test", new AbortController().signal);
  assert.match(t.host.textContent, /<img src=x/); assert.equal(t.host.querySelector("img"), null);
  t.click(".bpanel-yes"); assert.equal(await yes, true);
  assert.equal(t.host.querySelector(".bpanel-ask"), null, "the prompt goes away");
  const no = t.ui.approve("Delete", new AbortController().signal);
  t.click(".bpanel-no"); assert.equal(await no, false);
});

test("an approval prompt closes by itself when the run is stopped, and counts as no", async () => {
  const t = setup(); const c = new AbortController();
  const p = t.ui.approve("Send", c.signal);
  c.abort();
  assert.equal(await p, false); assert.equal(t.host.querySelector(".bpanel-ask"), null);
  assert.equal(await t.ui.approve("Send", c.signal), false, "an already stopped run never shows a prompt");
});

test("handing the page to the owner shows the question, and Continue or Stop ends the wait", async () => {
  const t = setup();
  const w = t.ui.waitForOwner("Please sign in, then press Continue.", new AbortController().signal);
  assert.match(t.host.textContent, /Please sign in/);
  t.click(".bpanel-continue"); assert.equal(await w, "continue");
  const w2 = t.ui.waitForOwner("Again?", new AbortController().signal);
  t.click(".bpanel-no"); assert.equal(await w2, "stop");
  const c = new AbortController(); const w3 = t.ui.waitForOwner("x", c.signal); c.abort(); assert.equal(await w3, "stop");
});

test("when the run ends, Stop becomes Close; Close takes the panel away completely", async () => {
  const t = setup();
  await t.ui.open("aaaaaaaa", "https://example.test/");
  t.ui.finish("Opened the docs.", "done");
  assert.match(t.host.textContent, /Opened the docs/);
  assert.match(t.host.querySelector(".bpanel-stop").textContent, /Close/);
  t.click(".bpanel-stop"); await tick();
  assert.equal(t.stops(), 0, "Close is not Stop");
  assert.deepEqual(t.calls.at(-1), ["hide"]);
  assert.equal(t.host.querySelector(".bpanel"), null);
});

test("closing stops following the window", async () => {
  const t = setup();
  await t.ui.open("aaaaaaaa", "https://example.test/");
  await t.ui.close();
  assert.equal(t.handlers.resize, undefined);
  assert.equal(t.calls.filter((c) => c[0] === "hide").length, 1);
  await t.ui.close(); assert.equal(t.calls.filter((c) => c[0] === "hide").length, 1, "closing twice hides once");
});

test("if the card disappears from the screen (the chat is redrawn), the native panel is closed too", async () => {
  const t = setup({ watchMs: 10 });
  await t.ui.open("aaaaaaaa", "https://example.test/");
  t.host.querySelector(".bpanel").remove();
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(t.calls.filter((c) => c[0] === "hide").length, 1);
});

test("if the card is covered or hidden (another screen opens), the panel shrinks out of the way and comes back", async () => {
  const t = setup({ watchMs: 10 });
  await t.ui.open("aaaaaaaa", "https://example.test/");
  t.setBox({ left: 0, top: 0, width: 0, height: 0 });
  await new Promise((r) => setTimeout(r, 40));
  assert.deepEqual(t.calls.at(-1), ["move", { rect: { x: 0, y: 0, width: 1, height: 1 } }]);
  t.setBox({ left: 10, top: 100, width: 300, height: 260 });
  await new Promise((r) => setTimeout(r, 40));
  assert.deepEqual(t.calls.at(-1), ["move", { rect: { x: 10, y: 100, width: 300, height: 260 } }]);
  await t.ui.close();
});

test("the card shows which site the panel is on (the site only, never the rest of the address)", () => {
  const t = setup();
  t.ui.setPage("https://shop.example.test/cart?session=SECRET#frag", "Cart");
  assert.match(t.host.querySelector(".bpanel-site").textContent, /shop\.example\.test/);
  assert.doesNotMatch(t.host.textContent, /SECRET|session|cart/i);
  t.ui.setPage("", ""); assert.equal(t.host.querySelector(".bpanel-site").textContent, "");
  t.ui.setPage("javascript:alert(1)", ""); assert.equal(t.host.querySelector(".bpanel-site").textContent, "");
});

test("a callback runs once when the card is closed", async () => {
  let closed = 0;
  const t = setup({ onClose: () => { closed++; } });
  await t.ui.open("aaaaaaaa", "https://example.test/");
  await t.ui.close(); await t.ui.close();
  assert.equal(closed, 1);
});
