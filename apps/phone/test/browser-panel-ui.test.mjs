import test from "node:test";
import { readFileSync } from "node:fs";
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
  return { document, win, host, ui, calls, handlers, setBox: (b) => { box = b; }, stops: () => stops, click: (sel) => host.querySelector(sel).click() };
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

test("the slot for the card is outside the scrolling chat, between it and the message box", () => {
  const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
  const thread = html.indexOf("</main>"); const dock = html.indexOf('id="browser-dock"'); const footer = html.indexOf('<footer class="dock">');
  assert.ok(thread > 0 && dock > thread && footer > dock, "after the scrolling thread, before the composer");
  assert.match(html, /<div id="browser-dock" class="browser-dock"><\/div>/, "empty, so it takes no room until a card is put in it");
  const css = readFileSync(new URL("../src/chatgpt-ui.css", import.meta.url), "utf8");
  assert.match(css, /\.browser-dock:empty\s*\{\s*display:\s*none/);
  assert.match(css, /\.browser-dock\s*\{[^}]*flex:\s*0 0 auto/);
});

test("the panel does not follow scrolling at all: there is nothing to follow", async () => {
  const t = setup();
  await t.ui.open("aaaaaaaa", "https://example.test/");
  assert.equal(t.handlers.scroll, undefined);
  assert.ok(t.handlers.resize, "it still reacts to the window changing size");
});

test("it reacts at once when the keyboard opens or the phone turns (the visual viewport changes)", async () => {
  const t = setup();
  const vv = {}; t.win.visualViewport = { addEventListener: (n, f) => { vv[n] = f; }, removeEventListener: (n) => { delete vv[n]; } };
  await t.ui.open("aaaaaaaa", "https://example.test/");
  t.setBox({ left: 10, top: 60, width: 300, height: 200 }); vv.resize();
  await tick();
  assert.deepEqual(t.calls.at(-1), ["move", { rect: { x: 10, y: 60, width: 300, height: 200 } }]);
  await t.ui.close(); assert.equal(vv.resize, undefined, "the listener is removed when closed");
});

test("Hide view folds the browser away and keeps the card, Show view brings it back", async () => {
  const t = setup();
  await t.ui.open("aaaaaaaa", "https://example.test/");
  const btn = t.host.querySelector(".bpanel-toggle");
  assert.match(btn.textContent, /Hide/);
  btn.click(); await tick();
  assert.deepEqual(t.calls.at(-1), ["move", { rect: { x: 0, y: 0, width: 1, height: 1 } }]);
  assert.match(btn.textContent, /Show/); assert.match(t.host.querySelector(".bpanel").className, /collapsed/);
  assert.match(t.host.textContent, /Work Google/, "the account in use stays visible");
  btn.click(); await tick();
  assert.deepEqual(t.calls.at(-1), ["move", { rect: { x: 10, y: 100, width: 300, height: 260 } }]);
  assert.doesNotMatch(t.host.querySelector(".bpanel").className, /collapsed/);
});

test("when Ultron needs the owner to do something in the browser, the view opens by itself; approvals show even when it is hidden", async () => {
  const t = setup();
  await t.ui.open("aaaaaaaa", "https://example.test/");
  t.click(".bpanel-toggle"); await tick();
  const a = t.ui.approve("Send", new AbortController().signal);
  assert.ok(t.host.querySelector(".bpanel-ask"), "the question is in the card, not in the hidden view");
  t.click(".bpanel-yes"); await a;
  const w = t.ui.waitForOwner("Please sign in.", new AbortController().signal); await tick();
  assert.doesNotMatch(t.host.querySelector(".bpanel").className, /collapsed/);
  assert.deepEqual(t.calls.at(-1), ["move", { rect: { x: 10, y: 100, width: 300, height: 260 } }]);
  t.click(".bpanel-continue"); await w;
});

test("if a menu or anything else is drawn over the card, the browser steps out of the way and comes back when it is clear", async () => {
  const t = setup({ watchMs: 10 });
  let covered = false;
  t.document.elementFromPoint = () => (covered ? t.document.body : t.host.querySelector(".bpanel-view"));
  await t.ui.open("aaaaaaaa", "https://example.test/");
  covered = true; await new Promise((r) => setTimeout(r, 40));
  assert.deepEqual(t.calls.at(-1), ["move", { rect: { x: 0, y: 0, width: 1, height: 1 } }]);
  covered = false; await new Promise((r) => setTimeout(r, 40));
  assert.deepEqual(t.calls.at(-1), ["move", { rect: { x: 10, y: 100, width: 300, height: 260 } }]);
  await t.ui.close();
});

test("reveal brings the browser view back if it was folded away and waits for it to settle before it is measured", async () => {
  const t = setup({ settleMs: 0 });
  await t.ui.open("aaaaaaaa", "https://example.test/");
  t.click(".bpanel-toggle"); await tick();
  assert.match(t.host.querySelector(".bpanel").className, /collapsed/);
  await t.ui.reveal();
  assert.doesNotMatch(t.host.querySelector(".bpanel").className, /collapsed/);
  assert.deepEqual(t.calls.at(-1), ["move", { rect: { x: 10, y: 100, width: 300, height: 260 } }]);
  await t.ui.reveal();   // already visible: nothing breaks
});

/* ---------- waiting for an AI model, and carrying on ---------- */

test("when no AI model is available the card says so with a countdown, and the owner can try now or stop", async () => {
  const t = setup({ tickMs: 5 });
  const a = t.ui.waitForModel("No AI model is available right now. I will carry on from this step.", 3, new AbortController().signal);
  assert.match(t.host.textContent, /No AI model is available/); assert.match(t.host.textContent, /3\s*s/);
  assert.equal(await a, "retry", "the countdown ends by itself and tries again");
  assert.equal(t.host.querySelector(".bpanel-ask"), null);
  const b = t.ui.waitForModel("x", 100, new AbortController().signal);
  t.click(".bpanel-yes"); assert.equal(await b, "retry");
  const c = t.ui.waitForModel("x", 100, new AbortController().signal);
  t.click(".bpanel-no"); assert.equal(await c, "stop");
  const ctl = new AbortController(); const d = t.ui.waitForModel("x", 100, ctl.signal); ctl.abort(); assert.equal(await d, "stop");
  assert.equal(t.host.querySelector(".bpanel-ask"), null);
});

test("the buttons say what they do", async () => {
  const t = setup({ tickMs: 1000 });
  const a = t.ui.waitForModel("x", 100, new AbortController().signal);
  assert.match(t.host.querySelector(".bpanel-yes").textContent, /Try now/); assert.match(t.host.querySelector(".bpanel-no").textContent, /Stop/);
  t.click(".bpanel-yes"); await a;
});

test("a task that did not finish offers Continue, and a finished one does not", async () => {
  let continued = 0;
  const t = setup({ onContinue: () => { continued++; } });
  t.ui.finish("Stopped after 60 steps.", "limit");
  const btn = t.host.querySelector(".bpanel-resume"); assert.ok(btn); assert.match(btn.textContent, /Continue/);
  btn.click(); assert.equal(continued, 1);
  const done = setup({ onContinue: () => {} });
  done.ui.finish("All done.", "done"); assert.equal(done.host.querySelector(".bpanel-resume"), null);
  const none = setup(); none.ui.finish("Stopped.", "stopped"); assert.equal(none.host.querySelector(".bpanel-resume"), null, "no Continue without a way to continue");
});

test("reopen turns a finished card back into a working one", async () => {
  const t = setup({ onContinue: () => {} });
  t.ui.finish("Stopped by you.", "stopped");
  assert.match(t.host.querySelector(".bpanel-stop").textContent, /Close/); assert.equal(t.ui.isClosed(), false);
  t.ui.reopen();
  assert.match(t.host.querySelector(".bpanel-stop").textContent, /Stop/); assert.equal(t.host.querySelector(".bpanel-resume"), null);
  assert.equal(t.host.querySelector(".bpanel-status").textContent, "");
  t.click(".bpanel-stop"); assert.equal(t.stops(), 1, "Stop stops again, instead of closing");
  await t.ui.close(); assert.equal(t.ui.isClosed(), true);
});
