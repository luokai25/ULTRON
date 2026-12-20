import test from "node:test";
import assert from "node:assert/strict";
import { loadSource } from "./_ts-loader.mjs";

const ct = await loadSource("connectors/chat-tools.ts");
const work = { id: "aaaaaaaa", label: "Work Google", provider: "google" };
const home = { id: "bbbbbbbb", label: "Home", provider: "google" };
const base = (over = {}) => ({ http: { get: async () => { throw new Error("no network in this test"); }, bytes: async () => ({}) }, parse: () => ({}), complete: async () => "", approve: async () => "deny", status: () => {}, webEnabled: false, ...over });

test("a request to use the browser is handed to the browser agent and its summary is the answer", async () => {
  const runs = [];
  const out = await ct.gatherToolContext("use the browser to open the docs", [], base({ browser: { accounts: () => [work], available: async () => ({ available: true }), run: async (req) => { runs.push(req); return "I opened the docs."; } } }));
  assert.deepEqual(runs.map((r) => [r.goal, r.account.id]), [["use the browser to open the docs", work.id]]);
  assert.equal(out.directAnswer, "I opened the docs.");
});

test("with several accounts it asks which one instead of guessing", async () => {
  let ran = false;
  const out = await ct.gatherToolContext("open the browser and read the news", [], base({ browser: { accounts: () => [work, home], available: async () => ({ available: true }), run: async () => { ran = true; return "x"; } } }));
  assert.equal(ran, false); assert.match(out.directAnswer, /Which account/); assert.match(out.directAnswer, /Work Google/); assert.match(out.directAnswer, /Home/); assert.match(out.directAnswer, /guest/i);
});

test("with no accounts the browser is used as a guest", async () => {
  const runs = [];
  const out = await ct.gatherToolContext("use the browser to open example.com", [], base({ browser: { accounts: () => [], available: async () => ({ available: true }), run: async (req) => { runs.push(req); return "Opened."; } } }));
  assert.equal(out.directAnswer, "Opened."); assert.match(runs[0].account.label, /Guest/);
});

test("if this phone cannot run the browser, it says so", async () => {
  let ran = false;
  const out = await ct.gatherToolContext("use the browser to open example.com", [], base({ browser: { accounts: () => [work], available: async () => ({ available: false, reason: "The browser engine is built for 64-bit ARM phones." }), run: async () => { ran = true; return "x"; } } }));
  assert.equal(ran, false); assert.match(out.directAnswer, /64-bit ARM/);
});

test("ordinary messages never reach the browser agent", async () => {
  let ran = false;
  for (const t of ["what is a browser?", "write me a poem", "check my gmail"]) {
    await ct.gatherToolContext(t, [], base({ browser: { accounts: () => [work], available: async () => ({ available: true }), run: async () => { ran = true; return "x"; } } }));
  }
  assert.equal(ran, false);
});

test("an agent that fails gives a plain message, and Stop (an abort) still propagates", async () => {
  const failing = await ct.gatherToolContext("use the browser to open example.com", [], base({ browser: { accounts: () => [work], available: async () => ({ available: true }), run: async () => { throw new Error("engine crashed"); } } }));
  assert.match(failing.directAnswer, /could not|couldn't/i); assert.match(failing.directAnswer, /engine crashed/);
  await assert.rejects(() => ct.gatherToolContext("use the browser to open example.com", [], base({ browser: { accounts: () => [work], available: async () => ({ available: true }), run: async () => { throw new DOMException("Stopped", "AbortError"); } } })), { name: "AbortError" });
});

/* ---------- pictures are made with Google Flow, and only with Google Flow ---------- */

const flowDeps = (over = {}) => ({ accounts: () => [work], available: async () => ({ available: true }), run: async () => ({ text: "Here is your picture, made with Google Flow.", media: [{ id: "art1", kind: "image", title: "fox", mime: "image/png", source: "flow" }] }), ...over });

test("a request for a picture goes to Flow in the Google account, and the pictures come back with the answer", async () => {
  const runs = [];
  const out = await ct.gatherToolContext("make a picture of a red fox in the snow", [], base({ browser: flowDeps({ run: async (req) => { runs.push(req); return { text: "Here is your picture, made with Google Flow.", media: [{ id: "art1", kind: "image", title: "fox", mime: "image/png", source: "flow" }] }; } }) }));
  assert.equal(runs[0].skill, "flow"); assert.equal(runs[0].account.id, work.id); assert.match(runs[0].prompt, /red fox in the snow/); assert.match(runs[0].goal, /Google Flow/);
  assert.match(out.directAnswer, /made with Google Flow/); assert.equal(out.media.length, 1); assert.equal(out.media[0].id, "art1");
});

test("without a signed-in Google account it says what to do, and nothing else is tried", async () => {
  let ran = false;
  const out = await ct.gatherToolContext("make a picture of a red fox", [], base({ browser: flowDeps({ accounts: () => [], run: async () => { ran = true; return "x"; } }) }));
  assert.equal(ran, false); assert.match(out.directAnswer, /Google Flow/); assert.match(out.directAnswer, /Accounts & Browser/); assert.equal(out.media, undefined);
});

test("with several Google accounts it asks which one for Flow", async () => {
  const home = { id: "bbbbbbbb", label: "Home Google", provider: "google" };
  const out = await ct.gatherToolContext("make a picture of a red fox", [], base({ browser: flowDeps({ accounts: () => [work, home] }) }));
  assert.match(out.directAnswer, /Which Google account/); assert.match(out.directAnswer, /Home Google/);
});

test("on a build without the account browser, a picture request is declined plainly instead of using anything else", async () => {
  const out = await ct.gatherToolContext("make a picture of a red fox", [], base({}));
  assert.match(out.directAnswer, /Google Flow/); assert.match(out.directAnswer, /Android app/i);
});

test("if the browser cannot run on this phone it says why; a plain-text result still works", async () => {
  const no = await ct.gatherToolContext("make a picture of a fox", [], base({ browser: flowDeps({ available: async () => ({ available: false, reason: "The browser engine is built for 64-bit ARM phones." }) }) }));
  assert.match(no.directAnswer, /64-bit ARM/);
  const plain = await ct.gatherToolContext("make a picture of a fox", [], base({ browser: flowDeps({ run: async () => "Stopped." }) }));
  assert.equal(plain.directAnswer, "Stopped."); assert.equal(plain.media, undefined);
});

test("ordinary chat and video requests are not sent to Flow", async () => {
  let ran = false;
  for (const t of ["how do I draw a fox in procreate?", "make a video of a fox", "write a poem"]) await ct.gatherToolContext(t, [], base({ browser: flowDeps({ run: async () => { ran = true; return "x"; } }) }));
  assert.equal(ran, false);
});
