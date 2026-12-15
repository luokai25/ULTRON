import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { loadSource } from "./_ts-loader.mjs";

const require = createRequire(import.meta.url);
const { parseHTML } = require("linkedom");
const { createChatBrowser } = await loadSource("browser/chat-run.ts");
const { createRunner } = await loadSource("browser/agent.ts");
const { ActivityLog } = await loadSource("activity/timeline.ts");

const work = { id: "aaaaaaaa", label: "Work Google", provider: "google", createdAt: "2026-01-01T00:00:00Z", lastUrl: "https://myaccount.google.com/" };
const noUrl = { id: "bbbbbbbb", label: "Home", provider: "google", createdAt: "2026-01-01T00:00:00Z" };
const other = { id: "cccccccc", label: "Shop", provider: "other", createdAt: "2026-01-01T00:00:00Z" };

function setup({ replies = [JSON.stringify({ action: "done", summary: "Opened it." })], showFails = false, hang = false } = {}) {
  const { document } = parseHTML("<!doctype html><html><body><div id='host'></div></body></html>");
  const host = document.getElementById("host");
  const calls = []; const q = [...replies]; const controller = new AbortController();
  const native = {
    panelShow: async (o) => { calls.push(["show", o]); if (showFails) throw new Error("no engine"); }, panelMove: async () => {}, panelHide: async () => { calls.push(["hide"]); },
    agent: async ({ command }) => (command.cmd === "snapshot" ? { ok: true, url: "https://example.test/", title: "T", elements: [], text: "hi" } : { ok: true }),
  };
  const browser = createChatBrowser({
    accounts: () => [work, noUrl, other], availability: async () => ({ available: true }), native,
    complete: hang ? () => new Promise(() => {}) : async () => q.shift() ?? JSON.stringify({ action: "done", summary: "x" }),
    log: new ActivityLog(), signal: controller.signal, cardHost: () => host, runner: createRunner(),
    win: { addEventListener() {}, removeEventListener() {}, requestAnimationFrame: (f) => { f(); return 1; } },
  });
  return { browser, calls, controller, host };
}

test("a link in the request is where the browser opens; the summary is the answer", async () => {
  const t = setup();
  const answer = await t.browser.run({ goal: "open https://example.test/docs and look", account: work });
  assert.equal(answer, "Opened it.");
  assert.equal(t.calls[0][1].url, "https://example.test/docs"); assert.equal(t.calls[0][1].accountId, work.id);
  assert.match(t.host.textContent, /Opened it/); assert.match(t.host.textContent, /Work Google/);
});

test("without a link it opens where the account was last, or its account page", async () => {
  assert.equal((await (async () => { const t = setup(); await t.browser.run({ goal: "check things", account: work }); return t.calls[0][1].url; })()), "https://myaccount.google.com/");
  const t2 = setup(); await t2.browser.run({ goal: "check things", account: noUrl });
  assert.equal(t2.calls[0][1].url, "https://myaccount.google.com/");
  const t3 = setup(); await t3.browser.run({ goal: "check things", account: other });
  assert.equal(t3.calls[0][1].url, "https://www.google.com/");
});

test("only accounts the owner added can be used", async () => {
  const t = setup();
  await assert.rejects(() => t.browser.run({ goal: "x", account: { id: "zzzzzzzz", label: "Stranger" } }), /not found|account/i);
  assert.equal(t.calls.length, 0);
});

test("Stop ends the run, says so, and leaves the panel for the owner to close", async () => {
  const t = setup({ hang: true });
  const run = t.browser.run({ goal: "wander", account: work });
  setTimeout(() => t.controller.abort(), 20);
  const answer = await Promise.race([run, new Promise((_, rej) => setTimeout(() => rej(new Error("did not stop")), 1000))]);
  assert.match(answer, /^Stopped/);
  assert.ok(t.host.querySelector(".bpanel"), "the panel is still there for the owner");
  assert.equal(t.calls.filter((c) => c[0] === "hide").length, 0);
  assert.match(t.host.querySelector(".bpanel-stop").textContent, /Close/);
});

test("if the panel cannot be opened, nothing is left on screen and the error is passed on", async () => {
  const t = setup({ showFails: true });
  await assert.rejects(() => t.browser.run({ goal: "x", account: work }), /no engine/);
  assert.equal(t.host.querySelector(".bpanel"), null);
});

test("two tasks cannot run at once", async () => {
  const t = setup({ replies: [JSON.stringify({ action: "scroll", by: 1 }), JSON.stringify({ action: "done", summary: "ok" })] });
  const first = t.browser.run({ goal: "A", account: work });
  await assert.rejects(() => t.browser.run({ goal: "B", account: work }), /already/i);
  await first;
});
