import test from "node:test";
import assert from "node:assert/strict";
import { loadSource } from "./_ts-loader.mjs";

const { BrowserAccountsController } = await loadSource("browser/controller.ts");
const { MAX_ACCOUNTS } = await loadSource("browser/accounts.ts");

let seed = 0;
function setup({ available = true, openResult = { url: "https://myaccount.google.com/", title: "Google Account" }, openFails, wipeFails, stored } = {}) {
  const calls = []; const saved = []; let openGate = null;
  const native = {
    isAvailable: async () => (available ? { available: true } : { available: false, reason: "The browser engine is built for 64-bit ARM phones." }),
    open: async (o) => { calls.push(["open", o]); if (openGate) await openGate; if (openFails) throw new Error(openFails); return openResult; },
    wipe: async (o) => { calls.push(["wipe", o]); if (wipeFails) throw new Error(wipeFails); },
  };
  const store = { read: () => stored, write: (v) => saved.push(JSON.parse(JSON.stringify(v))) };
  const c = new BrowserAccountsController({ native, store, now: () => new Date("2026-11-29T09:00:00.000Z"), random: () => Uint8Array.from({ length: 6 }, (_, i) => (++seed * 13 + i * 17) % 256) });
  return { c, calls, saved, hold: () => { let go; openGate = new Promise((r) => { go = r; }); return () => { openGate = null; go(); }; } };
}

test("accounts load from storage (junk dropped) and every change is saved", async () => {
  const good = { id: "abc12345", label: "Kai", provider: "google", createdAt: "2026-11-01T00:00:00.000Z" };
  const { c, saved } = setup({ stored: [good, { id: "../bad", label: "x", provider: "google", createdAt: "2026-11-01T00:00:00.000Z" }] });
  assert.deepEqual(c.list().map((a) => a.id), ["abc12345"]);
  const a = c.add("Flow account", "google");
  assert.equal(c.list().length, 2); assert.equal(saved.length, 1); assert.equal(saved[0].length, 2); assert.equal(a.label, "Flow account");
  c.rename(a.id, "Flow main"); assert.equal(saved.at(-1).find((x) => x.id === a.id).label, "Flow main");
});

test("opening an account passes its id, label and start page to the browser, then remembers where the owner left off", async () => {
  const { c, calls, saved } = setup();
  const a = c.add("Work", "google");
  const r = await c.open(a.id, "signin");
  assert.deepEqual(calls[0], ["open", { accountId: a.id, url: "https://accounts.google.com/", label: "Work" }]);
  assert.equal(r.url, "https://myaccount.google.com/");
  const kept = c.list()[0]; assert.equal(kept.lastUrl, "https://myaccount.google.com/"); assert.equal(kept.lastOpenedAt, "2026-11-29T09:00:00.000Z");
  assert.equal(saved.at(-1)[0].lastOpenedAt, "2026-11-29T09:00:00.000Z");
  await c.open(a.id, "flow"); assert.equal(calls[1][1].url, "https://labs.google/fx/tools/flow");
});

test("the first open of a Google account goes to sign-in, later opens to the account page", async () => {
  const { c, calls } = setup();
  const a = c.add("A", "google");
  await c.openDefault(a.id); await c.openDefault(a.id);
  assert.equal(calls[0][1].url, "https://accounts.google.com/"); assert.equal(calls[1][1].url, "https://myaccount.google.com/");
});

test("a browser that cannot run is reported plainly and nothing is attempted", async () => {
  const { c, calls } = setup({ available: false });
  const a = c.add("A", "google");
  assert.deepEqual(await c.availability(), { available: false, reason: "The browser engine is built for 64-bit ARM phones." });
  await assert.rejects(() => c.open(a.id, "signin"), /64-bit ARM/); await assert.rejects(() => c.wipeAndRemove(a.id), /64-bit ARM/);
  assert.equal(calls.length, 0);
});

test("only one browser can be open at a time", async () => {
  const { c, calls, hold } = setup(); const release = hold();
  const a = c.add("A", "google"); const b = c.add("B", "google");
  const first = c.open(a.id, "signin");
  await assert.rejects(() => c.open(b.id, "signin"), /already open/i);
  release(); await first;
  await c.open(b.id, "signin"); assert.equal(calls.filter((x) => x[0] === "open").length, 2);
});

test("a failed open leaves the account list as it was and frees the browser for the next try", async () => {
  const { c } = setup({ openFails: "engine failed to start" });
  const a = c.add("A", "google");
  await assert.rejects(() => c.open(a.id, "signin"), /engine failed to start/);
  assert.equal(c.list()[0].lastOpenedAt, undefined);
  await assert.rejects(() => c.open(a.id, "signin"), /engine failed to start/, "not stuck on 'already open'");
});

test("removing an account first deletes its sign-in data, and keeps the account if that fails", async () => {
  const ok = setup(); const a = ok.c.add("A", "google"); const keep = ok.c.add("B", "google");
  await ok.c.wipeAndRemove(a.id);
  assert.deepEqual(ok.calls, [["wipe", { accountId: a.id }]]); assert.deepEqual(ok.c.list().map((x) => x.id), [keep.id]); assert.deepEqual(ok.saved.at(-1).map((x) => x.id), [keep.id]);
  const bad = setup({ wipeFails: "storage busy" }); const x = bad.c.add("X", "google");
  await assert.rejects(() => bad.c.wipeAndRemove(x.id), /storage busy/);
  assert.equal(bad.c.list().length, 1, "never forget an account whose data could not be deleted");
});

test("unknown ids, invalid names and the account limit give clear errors", async () => {
  const { c } = setup();
  await assert.rejects(() => c.open("nosuchid", "signin"), /not found/i); await assert.rejects(() => c.wipeAndRemove("nosuchid"), /not found/i);
  assert.throws(() => c.add("   ", "google"), /name/i);
  for (let i = 0; i < MAX_ACCOUNTS; i++) c.add(`acct ${i}`, "other");
  assert.throws(() => c.add("one more", "google"), /20/);
});
