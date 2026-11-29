import test from "node:test";
import assert from "node:assert/strict";
import { loadSource } from "./_ts-loader.mjs";

const a = await loadSource("browser/accounts.ts");

const NOW = new Date("2026-11-28T10:00:00.000Z");
let n = 0;
const bytes = () => Uint8Array.from({ length: 6 }, (_, i) => (n * 7 + i * 31) % 256); // distinct per call
const add = (list, label = "Kai personal", provider = "google") => a.createAccount(list, label, provider, NOW, () => { n++; return bytes(); });

test("a new account gets a safe unique id, a clean label and a timestamp, and the old list is untouched", () => {
  const before = [];
  const { list, account } = add(before, "  Kai   personal  ");
  assert.equal(before.length, 0, "the original list is not modified");
  assert.deepEqual(list, [account]);
  assert.match(account.id, /^[a-z0-9]{8,16}$/);
  assert.equal(account.label, "Kai personal"); assert.equal(account.provider, "google"); assert.equal(account.createdAt, "2026-11-28T10:00:00.000Z");
  assert.equal(account.lastOpenedAt, undefined);
});

test("labels must be 1-40 visible characters; control characters are removed", () => {
  assert.throws(() => add([], "   "), /name/i);
  assert.throws(() => add([], ""), /name/i);
  assert.throws(() => add([], "x".repeat(41)), /40/);
  assert.equal(add([], "x".repeat(40)).account.label.length, 40);
  assert.equal(add([], "Work\u0000\u0007 account\n").account.label, "Work account");
  assert.throws(() => add([], "\u0000\u0001"), /name/i, "nothing left after cleaning is empty");
  assert.throws(() => a.createAccount([], "ok", "yahoo", NOW, bytes), /provider/i);
});

test("the same label or the same person can be added twice, each with its own id; ids never collide", () => {
  let list = [];
  const ids = new Set();
  for (let i = 0; i < 8; i++) { const r = add(list, "Flow account"); list = r.list; ids.add(r.account.id); }
  assert.equal(ids.size, 8);
  const fixed = () => Uint8Array.from([1, 2, 3, 4, 5, 6]);
  const first = a.createAccount([], "A", "google", NOW, fixed);
  assert.throws(() => a.createAccount(first.list, "B", "google", NOW, fixed), /id/i, "a source that keeps repeating an id fails clearly instead of overwriting");
});

test("at most 20 accounts", () => {
  let list = []; for (let i = 0; i < a.MAX_ACCOUNTS; i++) list = add(list, `acct ${i}`).list;
  assert.equal(list.length, 20);
  assert.throws(() => add(list, "one too many"), /20/);
});

test("rename, remove and touch change only the named account, and a missing id changes nothing", () => {
  let list = add(add([], "One").list, "Two").list; const [one, two] = list;
  assert.equal(a.renameAccount(list, one.id, "  First ")[0].label, "First"); assert.equal(a.renameAccount(list, one.id, "First")[1].label, "Two");
  assert.throws(() => a.renameAccount(list, one.id, " "), /name/i);
  assert.deepEqual(a.renameAccount(list, "nosuchid", "X"), list);
  assert.deepEqual(a.removeAccount(list, one.id), [two]); assert.deepEqual(a.removeAccount(list, "nosuchid"), list);
  assert.deepEqual(a.touchAccount(list, "nosuchid", "https://x.y/", NOW), list);
  const t = a.touchAccount(list, two.id, "https://labs.google/fx/tools/flow", new Date("2026-11-29T08:00:00.000Z"));
  assert.equal(t[1].lastOpenedAt, "2026-11-29T08:00:00.000Z"); assert.equal(t[1].lastUrl, "https://labs.google/fx/tools/flow"); assert.equal(t[0].lastOpenedAt, undefined);
});

test("only the address is remembered, never its query or fragment (sign-in links carry tokens and emails), and only web pages", () => {
  const { list, account } = add([], "A");
  const kept = a.touchAccount(list, account.id, "https://accounts.google.com/v3/signin/identifier?continue=https%3A%2F%2Fmail&Email=me%40gmail.com&token=abc#frag", NOW)[0];
  assert.equal(kept.lastUrl, "https://accounts.google.com/v3/signin/identifier");
  const stays = a.touchAccount([kept], account.id, "javascript:alert(1)", new Date("2026-11-30T00:00:00.000Z"))[0];
  assert.equal(stays.lastUrl, "https://accounts.google.com/v3/signin/identifier", "a non-web address does not replace it");
  assert.equal(stays.lastOpenedAt, "2026-11-30T00:00:00.000Z", "but the account still counts as opened");
  assert.equal(a.touchAccount(list, account.id, "file:///data/x", NOW)[0].lastUrl, undefined);
  assert.equal(a.touchAccount(list, account.id, "https://x.example/" + "a".repeat(600), NOW)[0].lastUrl, undefined, "over-long addresses are dropped");
});

test("the browser context id is derived from the account id and cannot be forged from anything else", () => {
  assert.equal(a.contextIdFor("abc12345"), "ultron-acct-abc12345");
  for (const bad of ["", "../x", "A B", "abc/12", "x".repeat(40), "ultron-acct-x"]) assert.throws(() => a.contextIdFor(bad), /id/i, JSON.stringify(bad));
});

test("stored data is validated on the way in: junk is dropped, duplicates removed, the cap enforced", () => {
  const good = { id: "abc12345", label: "Good", provider: "google", createdAt: "2026-11-28T10:00:00.000Z", lastOpenedAt: "2026-11-29T10:00:00.000Z", lastUrl: "https://myaccount.google.com/" };
  const parsed = a.parseAccounts([good, good, { ...good, id: "def67890", provider: "weird" }, { ...good, id: "../etc" }, { ...good, id: "ghi11111", label: "" }, { ...good, id: "jkl22222", createdAt: "yesterday" }, null, "x", 5,
    { ...good, id: "mno33333", lastUrl: "javascript:1" }]);
  assert.deepEqual(parsed.map((p) => p.id), ["abc12345", "mno33333"]);
  assert.equal(parsed[1].lastUrl, undefined, "a bad stored address is dropped, the account is kept");
  assert.deepEqual(a.parseAccounts("nope"), []); assert.deepEqual(a.parseAccounts(undefined), []);
  const many = Array.from({ length: 30 }, (_, i) => ({ ...good, id: `id${String(i).padStart(6, "0")}` }));
  assert.equal(a.parseAccounts(many).length, 20);
});

test("start addresses: a Google account signs in at Google, and Flow has its own shortcut", () => {
  assert.equal(a.startUrl({ provider: "google" }, "signin"), "https://accounts.google.com/");
  assert.equal(a.startUrl({ provider: "google" }, "account"), "https://myaccount.google.com/");
  assert.equal(a.startUrl({ provider: "google" }, "flow"), "https://labs.google/fx/tools/flow");
  assert.equal(a.startUrl({ provider: "other" }, "signin"), "https://www.google.com/");
});
