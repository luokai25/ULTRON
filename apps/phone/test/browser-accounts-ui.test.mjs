import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { loadSource } from "./_ts-loader.mjs";

const require = createRequire(import.meta.url);
const { parseHTML } = require("linkedom");
const { BrowserAccountsController } = await loadSource("browser/controller.ts");
const { mountBrowserAccounts } = await loadSource("browser/accounts-ui.ts");

let seed = 100;
function screen({ available = true, stored = [], openFails, wipeFails } = {}) {
  const { document, window } = parseHTML('<div id="root"></div>');
  const calls = []; const saved = [];
  const native = {
    isAvailable: async () => (available ? { available: true } : { available: false, reason: "Needs a 64-bit ARM phone." }),
    open: async (o) => { calls.push(["open", o]); if (openFails) throw new Error(openFails); return { url: "https://myaccount.google.com/", title: "Account" }; },
    wipe: async (o) => { calls.push(["wipe", o]); if (wipeFails) throw new Error(wipeFails); },
  };
  const controller = new BrowserAccountsController({ native, store: { read: () => stored, write: (v) => saved.push(v) }, random: () => Uint8Array.from({ length: 6 }, (_, i) => (++seed * 11 + i * 29) % 256) });
  const root = document.getElementById("root");
  const ready = mountBrowserAccounts(root, controller);
  const tick = () => new Promise((r) => setTimeout(r, 0));
  const click = (el) => { el.dispatchEvent(new window.Event("click", { bubbles: true })); };
  const byText = (text, within = root) => [...within.querySelectorAll("button")].find((b) => b.textContent.trim() === text);
  return { root, calls, saved, controller, ready, tick, click, byText, document, window };
}
const acct = (o) => ({ id: "abc12345", label: "Kai", provider: "google", createdAt: "2026-11-01T00:00:00.000Z", ...o });
const submit = (s, form) => form.dispatchEvent(new s.window.Event("submit", { bubbles: true, cancelable: true }));

test("an empty screen explains what it is for and offers to add an account", async () => {
  const s = screen(); await s.ready;
  assert.match(s.root.textContent, /Accounts & Browser/); assert.match(s.root.textContent, /never sees your passwords/i); assert.match(s.root.textContent, /No accounts yet/i);
  assert.ok(s.byText("Add Google account")); assert.ok(s.byText("Add other account"));
});

test("account names are shown as plain text, never as HTML", async () => {
  const s = screen({ stored: [acct({ label: '<img src=x onerror="alert(1)">Evil' })] }); await s.ready;
  assert.equal(s.root.querySelectorAll("img").length, 0);
  assert.ok(s.root.textContent.includes('<img src=x onerror="alert(1)">Evil'));
});

test("adding an account: the form appears, a name is required, and the new account is listed and saved", async () => {
  const s = screen(); await s.ready;
  s.click(s.byText("Add Google account"));
  const form = s.root.querySelector("form.ba-form"); assert.ok(form, "a name form appears");
  const input = form.querySelector("input"); input.value = "   "; submit(s, form); await s.tick();
  assert.match(s.root.querySelector(".ba-status").textContent, /name/i); assert.equal(s.controller.list().length, 0);
  input.value = "Kai personal"; submit(s, form); await s.tick();
  assert.equal(s.controller.list().length, 1); assert.match(s.root.querySelector(".ba-list").textContent, /Kai personal/); assert.equal(s.saved.length, 1);
  assert.equal(s.root.querySelector("form.ba-form"), null, "the form closes");
});

test("a Google account that was never opened shows Sign in, then Open, and has a Flow shortcut; other accounts do not", async () => {
  const s = screen({ stored: [acct({ id: "aaaaaaaa", label: "G" }), acct({ id: "bbbbbbbb", label: "O", provider: "other" })] }); await s.ready;
  const items = [...s.root.querySelectorAll(".ba-list li")];
  assert.ok(s.byText("Sign in", items[0])); assert.ok(s.byText("Flow", items[0])); assert.equal(s.byText("Flow", items[1]), undefined);
  s.click(s.byText("Sign in", items[0])); await s.tick(); await s.tick();
  assert.deepEqual(s.calls[0], ["open", { accountId: "aaaaaaaa", url: "https://accounts.google.com/", label: "G" }]);
  assert.ok(s.byText("Open", [...s.root.querySelectorAll(".ba-list li")][0]), "after the first visit it says Open");
  s.click(s.byText("Flow", [...s.root.querySelectorAll(".ba-list li")][0])); await s.tick(); await s.tick();
  assert.equal(s.calls[1][1].url, "https://labs.google/fx/tools/flow");
});

test("a failure to open is shown plainly and the screen keeps working", async () => {
  const s = screen({ stored: [acct({})], openFails: "engine failed to start" }); await s.ready;
  s.click(s.byText("Sign in")); await s.tick(); await s.tick();
  assert.match(s.root.querySelector(".ba-status").textContent, /engine failed to start/); assert.ok(s.byText("Sign in"));
});

test("removing asks first, and only after a yes does the account's data get deleted", async () => {
  const s = screen({ stored: [acct({ label: "Work" })] }); await s.ready;
  s.click(s.byText("Remove"));
  assert.match(s.root.textContent, /delete its sign-in data/i); assert.equal(s.calls.length, 0, "nothing happens before the yes");
  s.click(s.byText("Cancel")); await s.tick(); assert.equal(s.calls.length, 0); assert.equal(s.controller.list().length, 1);
  s.click(s.byText("Remove")); s.click(s.byText("Yes, remove")); await s.tick(); await s.tick();
  assert.deepEqual(s.calls, [["wipe", { accountId: "abc12345" }]]); assert.equal(s.controller.list().length, 0); assert.match(s.root.textContent, /No accounts yet/i);
});

test("if the data cannot be deleted the account stays and the reason is shown", async () => {
  const s = screen({ stored: [acct({})], wipeFails: "storage busy" }); await s.ready;
  s.click(s.byText("Remove")); s.click(s.byText("Yes, remove")); await s.tick(); await s.tick();
  assert.equal(s.controller.list().length, 1); assert.match(s.root.querySelector(".ba-status").textContent, /storage busy/);
});

test("renaming uses the same small form, prefilled", async () => {
  const s = screen({ stored: [acct({ label: "Old" })] }); await s.ready;
  s.click(s.byText("Rename")); const form = s.root.querySelector("form.ba-form"); assert.equal(form.querySelector("input").value, "Old");
  form.querySelector("input").value = "New name"; submit(s, form); await s.tick();
  assert.equal(s.controller.list()[0].label, "New name"); assert.match(s.root.querySelector(".ba-list").textContent, /New name/);
});

test("on a phone that cannot run the browser, the buttons are disabled and the reason is shown", async () => {
  const s = screen({ available: false, stored: [acct({})] }); await s.ready;
  assert.match(s.root.textContent, /Needs a 64-bit ARM phone/);
  for (const label of ["Add Google account", "Sign in", "Flow"]) assert.equal(s.byText(label).disabled, true, label);
});
