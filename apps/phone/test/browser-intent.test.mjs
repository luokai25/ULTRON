import test from "node:test";
import assert from "node:assert/strict";
import { loadSource } from "./_ts-loader.mjs";

const { detectBrowserTask } = await loadSource("browser/intent.ts");
const acct = (id, label, provider = "google") => ({ id, label, provider });
const work = acct("aaaaaaaa", "Work Google"); const home = acct("bbbbbbbb", "Home"); const shop = acct("cccccccc", "Shop", "other");

test("asking to use the browser with one account just runs it", () => {
  const r = detectBrowserTask("Use the browser to open Google Flow and make a picture of a fox", [work]);
  assert.equal(r.kind, "run"); assert.equal(r.account.id, work.id); assert.match(r.goal, /Google Flow/);
});

test("naming an account picks it, in any capitals, and the longest matching name wins", () => {
  assert.equal(detectBrowserTask("in my work google account, open the docs", [work, home]).account.id, work.id);
  assert.equal(detectBrowserTask("Using HOME, open example.com in the browser", [work, home]).account.id, home.id);
  const short = acct("dddddddd", "Work"); const long = acct("eeeeeeee", "Work Google");
  assert.equal(detectBrowserTask("in my Work Google account open the docs", [short, long]).account.id, long.id);
});

test("with several accounts and none named, it asks which", () => {
  const r = detectBrowserTask("open the browser and check the docs", [work, home]);
  assert.equal(r.kind, "choose"); assert.deepEqual(r.accounts.map((a) => a.id), [work.id, home.id]);
});

test("a 'browser:' prefix is an explicit request, and the prefix is not part of the goal", () => {
  const r = detectBrowserTask("browser: go to example.com and read the heading", [work]);
  assert.equal(r.kind, "run"); assert.equal(r.goal, "go to example.com and read the heading");
});

test("no accounts yet", () => { assert.equal(detectBrowserTask("use the browser to open example.com", []).kind, "no_accounts"); });

test("ordinary chat is left alone", () => {
  for (const t of ["what is a browser?", "how do I use the browser on my phone", "explain how browsers work", "check my gmail", "search the web for cats", "write me a poem", "don't use the browser, just answer", "my account is locked, what should I do", "open the pod bay doors", ""]) {
    assert.equal(detectBrowserTask(t, [work, home]).kind, "none", t);
  }
});

test("a very short account name is not matched by accident", () => {
  assert.equal(detectBrowserTask("go on and make it", [acct("ffffffff", "go")]).kind, "none");
});

test("the goal is trimmed and limited in length", () => {
  const r = detectBrowserTask(`   use the browser to ${"x ".repeat(2000)}`, [work]);
  assert.ok(r.goal.length <= 1200); assert.equal(r.goal, r.goal.trim());
});
