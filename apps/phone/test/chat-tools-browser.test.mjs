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
