import test from "node:test";
import assert from "node:assert/strict";
import { loadSource } from "./_ts-loader.mjs";

const { detectBrowserTask, GUEST_ACCOUNT } = await loadSource("browser/intent.ts");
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

test("with no accounts at all, the browser is used as a guest, with nothing signed in", () => {
  const r = detectBrowserTask("use the browser to open example.com", []);
  assert.equal(r.kind, "run"); assert.equal(r.account.id, GUEST_ACCOUNT.id); assert.match(r.account.label, /Guest/);
});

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

test("a plain request to go to a site, open an address or search on a site is a browser task", () => {
  const cases = ["go to amazon.com and find wireless headphones under $50", "open https://example.org/docs and read me the first section", "visit youtube and search for lofi beats", "search on amazon for running shoes", "browse to wikipedia.org and look up the Eiffel Tower", "Open booking.com and find a hotel in Paris for 2 nights", "log in to github.com and open my notifications"];
  for (const t of cases) { const r = detectBrowserTask(t, [work]); assert.equal(r.kind, "run", t); assert.equal(r.account.id, work.id, t); }
  for (const t of cases) assert.equal(detectBrowserTask(t, []).account.id, GUEST_ACCOUNT.id, t);
});

test("several accounts and none named: it asks, and offers the guest option", () => {
  assert.equal(detectBrowserTask("go to amazon.com and find headphones", [work, home]).kind, "choose");
});

test("saying 'as a guest' or 'without signing in' uses the guest browser even when accounts exist", () => {
  for (const t of ["as a guest, open example.com and read the heading", "go to example.com without signing in and read it", "use the browser logged out to open example.com"]) {
    const r = detectBrowserTask(t, [work, home]); assert.equal(r.kind, "run", t); assert.equal(r.account.id, GUEST_ACCOUNT.id, t);
  }
});

test("questions, bare links and ordinary searches are not taken over", () => {
  for (const t of ["what is amazon.com?", "tell me about youtube", "https://example.org/docs", "search the web for cats", "is wikipedia.org reliable?", "I opened the door", "write an email to amazon.com support"]) assert.equal(detectBrowserTask(t, [work]).kind, "none", t);
});

const { isContinueRequest } = await loadSource("browser/intent.ts");

test("a short message that only asks to carry on is a request to continue", () => {
  for (const t of ["continue", "Continue.", "continue!", "keep going", "carry on", "resume", "go on", "please continue", "try again", "ultron continue", "continue the task", "كمل", "استمر", "تابع", "أكمل", "واصل", "كمّل"]) assert.equal(isContinueRequest(t), true, t);
});

test("a longer message that happens to contain the word is not", () => {
  for (const t of ["continue reading the chapter about foxes and summarise it", "I want to continue my diet next week", "write a continuation of this story", "", "hello", "stop", "do not continue"]) assert.equal(isContinueRequest(t), false, t);
});
