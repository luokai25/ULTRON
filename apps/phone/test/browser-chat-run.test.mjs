import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { loadSource } from "./_ts-loader.mjs";

const require = createRequire(import.meta.url);
const { parseHTML } = require("linkedom");
const { createChatBrowser } = await loadSource("browser/chat-run.ts");
const { GUEST_ACCOUNT } = await loadSource("browser/intent.ts");
const { createRunner } = await loadSource("browser/agent.ts");
const { ActivityLog } = await loadSource("activity/timeline.ts");

const work = { id: "aaaaaaaa", label: "Work Google", provider: "google", createdAt: "2026-01-01T00:00:00Z", lastUrl: "https://myaccount.google.com/" };
const noUrl = { id: "bbbbbbbb", label: "Home", provider: "google", createdAt: "2026-01-01T00:00:00Z" };
const other = { id: "cccccccc", label: "Shop", provider: "other", createdAt: "2026-01-01T00:00:00Z" };

function setup({ replies = [JSON.stringify({ action: "done", summary: "Opened it." })], showFails = false, hang = false, delay = 0 } = {}) {
  const { document } = parseHTML("<!doctype html><html><body><div id='host'></div></body></html>");
  const host = document.getElementById("host");
  const calls = []; const q = [...replies]; const controller = new AbortController(); const listeners = {};
  const native = {
    panelShow: async (o) => { calls.push(["show", o]); if (showFails) throw new Error("no engine"); }, panelMove: async () => {}, panelHide: async () => { calls.push(["hide"]); }, panelNavigate: async (o) => { calls.push(["nav", o.url]); }, panelHistory: async () => {},
    wipe: async (o) => { calls.push(["wipe", o.accountId]); },
    addListener: async (name, fn) => { listeners[name] = fn; return { remove: async () => { delete listeners[name]; } }; },
    agent: async ({ command }) => (command.cmd === "snapshot" ? { ok: true, url: "https://example.test/", title: "T", elements: [], text: "hi" } : { ok: true }),
  };
  const browser = createChatBrowser({
    accounts: () => [work, noUrl, other], availability: async () => ({ available: true }), native,
    complete: hang ? () => new Promise(() => {}) : async () => { if (delay) await new Promise((r) => setTimeout(r, delay)); return q.shift() ?? JSON.stringify({ action: "done", summary: "x" }); },
    log: new ActivityLog(), signal: controller.signal, cardHost: () => host, runner: createRunner(),
    win: { addEventListener() {}, removeEventListener() {}, requestAnimationFrame: (f) => { f(); return 1; } },
  });
  return { browser, calls, controller, host, listeners };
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

test("a guest task starts and ends with nothing signed in: the guest browser is wiped before and after", async () => {
  const t = setup();
  await t.browser.run({ goal: "open https://example.test/ and read it", account: GUEST_ACCOUNT });
  assert.equal(t.calls.find((c) => c[0] === "show")[1].accountId, GUEST_ACCOUNT.id);
  assert.deepEqual(t.calls.filter((c) => c[0] === "wipe"), [["wipe", GUEST_ACCOUNT.id]]);
  t.host.querySelector(".bpanel-stop").click(); await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(t.calls.filter((c) => c[0] === "wipe"), [["wipe", GUEST_ACCOUNT.id], ["wipe", GUEST_ACCOUNT.id]]);
});

test("searching goes to Google for a Google account and DuckDuckGo otherwise", async () => {
  const g = setup({ replies: [JSON.stringify({ action: "search", query: "cats" }), JSON.stringify({ action: "done", summary: "ok" })] });
  await g.browser.run({ goal: "look up cats", account: work });
  assert.ok(g.calls.some((c) => c[0] === "nav" && c[1] === "https://www.google.com/search?q=cats"));
  const d = setup({ replies: [JSON.stringify({ action: "search", query: "cats" }), JSON.stringify({ action: "done", summary: "ok" })] });
  await d.browser.run({ goal: "look up cats", account: other });
  assert.ok(d.calls.some((c) => c[0] === "nav" && c[1] === "https://duckduckgo.com/?q=cats"));
});

test("the card follows the page: the site name updates as the panel moves around", async () => {
  const t = setup({ delay: 40, replies: [JSON.stringify({ action: "scroll", by: 1 }), JSON.stringify({ action: "done", summary: "ok" })] });
  const run = t.browser.run({ goal: "look", account: work });
  await new Promise((r) => setTimeout(r, 15));
  t.listeners.pageChanged?.({ url: "https://news.example.test/a?b=1", title: "News" });
  await run;
  assert.match(t.host.querySelector(".bpanel-site")?.textContent ?? "", /news\.example\.test/);
});

test("a new task replaces the card of an earlier one instead of stacking a second panel on top", async () => {
  const t = setup();
  await t.browser.run({ goal: "open https://example.test/one", account: work });
  assert.equal(t.host.querySelectorAll(".bpanel").length, 1);
  await t.browser.run({ goal: "open https://example.test/two", account: work });
  assert.equal(t.host.querySelectorAll(".bpanel").length, 1, "only the new card is there");
  const order = t.calls.filter((c) => c[0] === "show" || c[0] === "hide").map((c) => c[0]);
  assert.deepEqual(order, ["show", "hide", "show"], "the old panel is closed before the new one opens");
});
