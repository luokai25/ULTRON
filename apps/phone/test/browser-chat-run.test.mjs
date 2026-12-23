import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { loadSource } from "./_ts-loader.mjs";

const require = createRequire(import.meta.url);
const { parseHTML } = require("linkedom");
const { createChatBrowser, createBrowserSession } = await loadSource("browser/chat-run.ts");
const { GUEST_ACCOUNT } = await loadSource("browser/intent.ts");
const { createRunner } = await loadSource("browser/agent.ts");
const { ActivityLog } = await loadSource("activity/timeline.ts");

const work = { id: "aaaaaaaa", label: "Work Google", provider: "google", createdAt: "2026-01-01T00:00:00Z", lastUrl: "https://myaccount.google.com/" };
const noUrl = { id: "bbbbbbbb", label: "Home", provider: "google", createdAt: "2026-01-01T00:00:00Z" };
const other = { id: "cccccccc", label: "Shop", provider: "other", createdAt: "2026-01-01T00:00:00Z" };

function setup({ replies = [JSON.stringify({ action: "done", summary: "Opened it." })], showFails = false, hang = false, delay = 0, elements = [], onClick, withSave = false, shots = [], failRead, reuse, session, modelWait, onContinue, limits, completeImpl, tickMs } = {}) {
  const document = reuse ? reuse.document : parseHTML("<!doctype html><html><body><div id='host'></div></body></html>").document;
  const host = reuse ? reuse.host : document.getElementById("host");
  const calls = reuse ? reuse.calls : []; const q = [...replies]; const controller = new AbortController(); const listeners = reuse ? reuse.listeners : {}; const saved = reuse ? reuse.saved : [];
  const native = reuse ? reuse.native : {
    panelShow: async (o) => { calls.push(["show", o]); if (showFails) throw new Error("no engine"); }, panelMove: async () => {}, panelHide: async () => { calls.push(["hide"]); }, panelNavigate: async (o) => { calls.push(["nav", o.url]); }, panelHistory: async () => {},
    wipe: async (o) => { calls.push(["wipe", o.accountId]); },
    addListener: async (name, fn) => { listeners[name] = fn; return { remove: async () => { delete listeners[name]; } }; },
    agent: async ({ command }) => (command.cmd === "snapshot" ? { ok: true, url: "https://example.test/", title: "T", elements, text: "hi" } : command.cmd === "box" ? { ok: true, x: 10, y: 20, width: 300, height: 200, viewW: 400, viewH: 800 } : (onClick?.(command, listeners), { ok: true })),
    panelScreenshot: async (o) => { calls.push(["shot", o.crop]); return shots.shift() ?? { id: "bbbbbbbbbbbbbbbb", mime: "image/png", size: 9, kind: "screenshot" }; },
    captureRead: async (o) => { calls.push(["read", o.id]); if (o.id === failRead) throw new Error("gone"); return { base64: "iVBORw0KGgo=", mime: "image/png" }; },
    captureDelete: async (o) => { calls.push(["delete", o.id]); },
  };
  const browser = createChatBrowser({
    accounts: () => [work, noUrl, other], availability: async () => ({ available: true }), native,
    complete: completeImpl ?? (hang ? () => new Promise(() => {}) : async () => { if (delay) await new Promise((r) => setTimeout(r, delay)); return q.shift() ?? JSON.stringify({ action: "done", summary: "x" }); }),
    log: new ActivityLog(), signal: controller.signal, cardHost: () => host, runner: createRunner(),
    win: { addEventListener() {}, removeEventListener() {}, requestAnimationFrame: (f) => { f(); return 1; } }, settleMs: 0, sleep: async () => {}, ...(session ? { session } : {}), ...(modelWait ? { modelWait } : {}), ...(onContinue ? { onContinue } : {}), ...(limits ? { limits } : {}), ...(tickMs ? { tickMs } : {}),
    ...(withSave ? { saveImage: async (blob, info) => { saved.push({ size: blob.size, type: blob.type, ...info }); return { id: `art${saved.length}`, kind: "image", title: info.title, prompt: info.prompt, mime: info.mime, source: "flow" }; } } : {}),
  });
  return { browser, calls, controller, host, listeners, saved, native, document };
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

/* ---------- Google Flow ---------- */

const R = (o) => JSON.stringify(o);
const flowReq = (account = work) => ({ goal: "Make a picture in Google Flow. Picture to make: a red fox. The owner's full request: \"make a picture of a red fox\". Save every picture you make.", account, skill: "flow", prompt: "a red fox" });
const DL = [{ id: "e1", role: "button", name: "Download", state: [] }];
const fireDownload = (id = "aaaaaaaaaaaaaaaa") => (command, listeners) => { if (command.cmd === "click") listeners.fileCaptured?.({ id, mime: "image/png", size: 5, kind: "download" }); };

test("a Flow task opens Flow, tells the model about Flow, and shows a picture that Flow's own Download button produced", async () => {
  const t = setup({ withSave: true, elements: DL, onClick: fireDownload(), replies: [R({ action: "click", id: "e1" }), R({ action: "done", summary: "Made a fox." })] });
  const r = await t.browser.run(flowReq());
  assert.equal(t.calls.find((c) => c[0] === "show")[1].url, "https://labs.google/fx/tools/flow");
  assert.equal(typeof r, "object"); assert.equal(r.media.length, 1); assert.equal(r.media[0].kind, "image"); assert.equal(r.media[0].source, "flow");
  assert.match(r.text, /Made a fox/);
  assert.equal(t.saved.length, 1); assert.equal(t.saved[0].type, "image/png"); assert.equal(t.saved[0].prompt, "a red fox");
  assert.deepEqual(t.calls.filter((c) => c[0] === "read" || c[0] === "delete"), [["read", "aaaaaaaaaaaaaaaa"], ["delete", "aaaaaaaaaaaaaaaa"]], "read once, then forgotten");
});

test("when Flow gives no download, save_image photographs the picture on screen", async () => {
  const t = setup({ withSave: true, replies: [R({ action: "save_image" }), R({ action: "done", summary: "" })] });
  const r = await t.browser.run(flowReq());
  assert.deepEqual(t.calls.find((c) => c[0] === "shot")[1], { x: 10, y: 20, width: 300, height: 200, viewW: 400, viewH: 800 });
  assert.equal(r.media.length, 1); assert.equal(r.text, "Here is your picture, made with Google Flow.");
});

test("real downloads are preferred; screenshots of the same pictures are dropped", async () => {
  const t = setup({ withSave: true, elements: DL, onClick: fireDownload(), replies: [R({ action: "save_image" }), R({ action: "click", id: "e1" }), R({ action: "done", summary: "" })] });
  const r = await t.browser.run(flowReq());
  assert.equal(r.media.length, 1);
  const ids = t.calls.filter((c) => c[0] === "delete").map((c) => c[1]).sort();
  assert.deepEqual(ids, ["aaaaaaaaaaaaaaaa", "bbbbbbbbbbbbbbbb"], "the unused screenshot is thrown away too");
  assert.deepEqual(t.calls.filter((c) => c[0] === "read").map((c) => c[1]), ["aaaaaaaaaaaaaaaa"]);
});

test("if nothing was saved the answer says so instead of claiming a picture", async () => {
  const t = setup({ withSave: true, replies: [R({ action: "done", summary: "I generated the fox." })] });
  const r = await t.browser.run(flowReq());
  const text = typeof r === "string" ? r : r.text;
  assert.equal(typeof r === "string" ? undefined : r.media, undefined); assert.match(text, /could not save a picture/i);
});

test("a picture that cannot be kept does not stop the others from being shown", async () => {
  const t = setup({ withSave: true, failRead: "aaaaaaaaaaaaaaaa", elements: DL, onClick: (c, l) => { if (c.cmd === "click") { l.fileCaptured({ id: "aaaaaaaaaaaaaaaa", mime: "image/png", size: 5, kind: "download" }); l.fileCaptured({ id: "cccccccccccccccc", mime: "image/png", size: 5, kind: "download" }); } }, replies: [R({ action: "click", id: "e1" }), R({ action: "done", summary: "" })] });
  const r = await t.browser.run(flowReq());
  assert.equal(r.media.length, 1, "the one that could not be read is skipped");
  assert.deepEqual(t.calls.filter((c) => c[0] === "delete").map((c) => c[1]).sort(), ["aaaaaaaaaaaaaaaa", "cccccccccccccccc"], "both are forgotten either way");
});

test("Flow only runs in a signed-in Google account, never as a guest or in another kind of account", async () => {
  const t = setup({ withSave: true });
  await assert.rejects(() => t.browser.run({ ...flowReq(), account: other }), /Google/);
  await assert.rejects(() => t.browser.run({ ...flowReq(), account: GUEST_ACCOUNT }), /Google/);
  assert.equal(t.calls.filter((c) => c[0] === "show").length, 0);
});

test("pictures saved before Stop are still shown, and the answer says so", async () => {
  const t = setup({ withSave: true, elements: DL, delay: 80, onClick: fireDownload(), replies: [R({ action: "click", id: "e1" })] });
  const run = t.browser.run(flowReq());
  setTimeout(() => t.controller.abort(), 120);
  const r = await run;
  assert.match(r.text, /Stopped/); assert.match(r.text, /saved before/i); assert.equal(r.media.length, 1);
});

/* ---------- carrying on, and waiting for an AI model ---------- */

const scroll = (n) => R({ action: "scroll", by: n });
const sleepMs = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, ms = 1500) { const end = Date.now() + ms; for (;;) { const v = fn(); if (v) return v; if (Date.now() > end) throw new Error("timed out waiting"); await sleepMs(5); } }

test("a task that ran out of steps can be carried on from the next message, on the same page and with the same history", async () => {
  const session = createBrowserSession();
  const one = setup({ session, limits: { maxSteps: 2 }, replies: [scroll(1), scroll(2)] });
  const first = await one.browser.run({ goal: "Look around", account: work });
  assert.match(typeof first === "string" ? first : first.text, /continue/i);
  assert.equal(one.browser.canResume(), true);

  const two = setup({ session, reuse: one, replies: [scroll(3), R({ action: "done", summary: "Finished looking." })] });
  assert.equal(two.browser.canResume(), true, "a new chat message still sees the unfinished task");
  const prompts = []; 
  const r = await two.browser.resume();
  assert.equal(typeof r === "string" ? r : r.text, "Finished looking.");
  assert.equal(two.calls.filter((c) => c[0] === "show").length, 1, "the page was not opened again");
  assert.equal(two.host.querySelectorAll(".bpanel").length, 1);
  assert.equal(two.browser.canResume(), false, "a finished task cannot be carried on");
  void prompts;
});

test("stopping by hand also leaves the task ready to carry on", async () => {
  const session = createBrowserSession();
  const one = setup({ session, hang: true });
  const run = one.browser.run({ goal: "Look around", account: work });
  setTimeout(() => one.controller.abort(), 20);
  const text = await run; assert.match(typeof text === "string" ? text : text.text, /^Stopped/); assert.match(typeof text === "string" ? text : text.text, /continue/i);
  assert.equal(one.browser.canResume(), true);
});

test("nothing to carry on when no task ran, when the card was closed, or while another task is running", async () => {
  const session = createBrowserSession();
  const none = setup({ session }); assert.equal(none.browser.canResume(), false);
  await assert.rejects(() => none.browser.resume(), /no task/i);
  const one = setup({ session, limits: { maxSteps: 1 }, replies: [scroll(1)] });
  await one.browser.run({ goal: "Look", account: work }); assert.equal(one.browser.canResume(), true);
  one.host.querySelector(".bpanel-stop").click(); await sleepMs(5);
  assert.equal(one.browser.canResume(), false, "closing the card ends the task");
});

test("when the AI model is unavailable the card counts down, and Try now carries on from the same step", async () => {
  let calls = 0;
  const complete = async () => { calls++; if (calls <= 3) throw new Error("No model is ready. Add a free provider key under LLM API KEYS."); return R({ action: "done", summary: "Worked after the wait." }); };
  const t = setup({ completeImpl: complete, modelWait: async () => 7000 });
  const run = t.browser.run({ goal: "Look", account: work });
  const ask = await waitFor(() => { const a = t.host.querySelector(".bpanel-ask"); return a && /No AI model/.test(a.textContent) ? a : null; });
  assert.match(ask.textContent, /9\s*s/, "the wait follows the keys' cooldown");
  t.host.querySelector(".bpanel-yes").click();
  const r = await run;
  assert.equal(typeof r === "string" ? r : r.text, "Worked after the wait.");
  assert.equal(t.calls.filter((c) => c[0] === "show").length, 1);
});

test("Stop during the wait for a model stops the task, which can then be carried on", async () => {
  const session = createBrowserSession();
  const t = setup({ session, completeImpl: async () => { throw new Error("rate limit reached (429)"); } });
  const run = t.browser.run({ goal: "Look", account: work });
  await waitFor(() => t.host.querySelector(".bpanel-ask .bpanel-no"));
  t.host.querySelector(".bpanel-ask .bpanel-no").click();
  const r = await run; assert.match(typeof r === "string" ? r : r.text, /^Stopped/);
  assert.equal(t.browser.canResume(), true);
});

test("a task that did not finish offers Continue on its card, which sends 'continue' into the chat", async () => {
  let continued = 0;
  const t = setup({ onContinue: () => { continued++; }, limits: { maxSteps: 1 }, replies: [scroll(1)] });
  await t.browser.run({ goal: "Look", account: work });
  t.host.querySelector(".bpanel-resume").click();
  assert.equal(continued, 1);
});

test("pictures already shown are not shown again when a Flow task is carried on", async () => {
  const session = createBrowserSession();
  const one = setup({ session, withSave: true, elements: DL, onClick: fireDownload("aaaaaaaaaaaaaaaa"), limits: { maxSteps: 1 }, replies: [R({ action: "click", id: "e1" })] });
  const first = await one.browser.run(flowReq());
  assert.equal(first.media.length, 1);
  const two = setup({ session, reuse: one, withSave: true, elements: DL, replies: [R({ action: "done", summary: "" })] });
  const second = await two.browser.resume();
  const text = typeof second === "string" ? second : second.text;
  assert.equal(typeof second === "string" || !second.media, true, "nothing new was saved, so no pictures are repeated");
  assert.match(text, /could not save a picture|nothing to show/i);
  assert.equal(two.calls.filter((c) => c[0] === "read").length, 1, "the first picture was read once, not again");
});

test("the app creates the task session once, outside the per-message code, so 'continue' in a later message finds the task", async () => {
  const { readFileSync } = await import("node:fs");
  const main = readFileSync(new URL("../src/main.ts", import.meta.url), "utf8");
  assert.match(main, /^const browserSession = createBrowserSession\(\);$/m, "created once at the top level");
  assert.equal((main.match(/createBrowserSession\(\)/g) ?? []).length, 1);
  assert.match(main, /session: browserSession/); assert.match(main, /modelWait: nextKeyWaitMs/); assert.match(main, /onContinue:/);
});
