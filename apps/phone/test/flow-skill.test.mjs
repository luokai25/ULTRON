import test from "node:test";
import assert from "node:assert/strict";
import { loadSource } from "./_ts-loader.mjs";

const f = await loadSource("browser/flow-skill.ts");
const acct = (id, label, provider = "google") => ({ id, label, provider });
const work = acct("aaaaaaaa", "Work Google"); const home = acct("bbbbbbbb", "Home Google"); const shop = acct("cccccccc", "Shop", "other");

test("a request for a picture is a Flow task in the owner's Google account", () => {
  const r = f.detectFlowImage("make a picture of a red fox in the snow", [work]);
  assert.equal(r.kind, "run"); assert.equal(r.account.id, work.id); assert.match(r.prompt, /red fox in the snow/);
  for (const t of ["draw me a dragon over a castle", "generate an image of a neon city at night", "create a logo for my bakery called Crumb", "paint a sunset over the sea"]) assert.equal(f.detectFlowImage(t, [work]).kind, "run", t);
});

test("only Google accounts can be used, and there is no other way to make a picture", () => {
  assert.equal(f.detectFlowImage("make a picture of a fox", []).kind, "no_google_account");
  assert.equal(f.detectFlowImage("make a picture of a fox", [shop]).kind, "no_google_account", "an account that is not a Google account cannot be used");
  assert.equal(f.detectFlowImage("make a picture of a fox", [shop, work]).account.id, work.id);
});

test("with several Google accounts it asks which, or uses the one named", () => {
  const r = f.detectFlowImage("make a picture of a fox", [work, home]);
  assert.equal(r.kind, "choose"); assert.deepEqual(r.accounts.map((a) => a.id), [work.id, home.id]);
  assert.equal(f.detectFlowImage("in my Home Google account, make a picture of a fox", [work, home]).account.id, home.id);
});

test("other messages are left alone: questions, videos, ebooks, ordinary chat", () => {
  for (const t of ["how do I make a picture of a fox in photoshop?", "make a video of a fox running", "write an ebook about foxes", "what is Google Flow?", "hello there", "make me a spreadsheet picture of costs for the app"]) assert.equal(f.detectFlowImage(t, [work]).kind, "none", t);
});

test("the task given to the browser agent carries the description and the owner's own words", () => {
  const goal = f.flowGoal("a red fox in the snow", "make a picture of a red fox in the snow, wide, 2 options");
  assert.match(goal, /Google Flow/); assert.match(goal, /a red fox in the snow/); assert.match(goal, /wide, 2 options/);
  assert.ok(goal.length < 1200);
});

test("the skill knows where Flow is, how to work in it, and when to hand over to the owner", () => {
  assert.equal(f.FLOW_START_URL, "https://labs.google/fx/tools/flow");
  const g = f.flowSkill("a red fox").guidance;
  for (const needle of ["labs.google/fx/tools/flow", "Image", "ask_owner", "Download", "save_image", "wait", "disabled", "choose a model|model must be chosen"]) assert.match(g, new RegExp(needle), needle);
  assert.match(g, /never.*password|password.*never/i);
  assert.match(g, /not.*(video)/i);
});

test("pressing Create or Generate in Flow needs the owner's OK, with a note saying what will be made; Download and Open do not", () => {
  const s = f.flowSkill("a red fox in the snow");
  for (const name of ["Create", "Generate", "Generate image", "Extend", "Animate", "Get credits", "Upgrade", "بدء الإنشاء", "إنشاء", "الإنشاء", "توليد", "Créer", "Crear", "Erstellen"]) assert.match(name, s.extraRisky, name);
  for (const name of ["Download", "Open", "New project", "Settings", "Image", "Share", "تنزيل", "فتح", "مشروع جديد", "الإعدادات", "Télécharger", "Descargar"]) assert.doesNotMatch(name, s.extraRisky, name);
  assert.match(s.approvalNote, /Google Flow/); assert.match(s.approvalNote, /red fox in the snow/);
  assert.ok(f.flowSkill("x".repeat(500)).approvalNote.length < 300);
});

test("the answer never claims a picture that was not saved", () => {
  assert.match(f.flowAnswer({ status: "done", summary: "Made a fox.", saved: 1 }), /Made a fox/);
  assert.equal(f.flowAnswer({ status: "done", summary: "", saved: 2 }), "Here are your 2 pictures, made with Google Flow.");
  assert.equal(f.flowAnswer({ status: "done", summary: "", saved: 1 }), "Here is your picture, made with Google Flow.");
  const none = f.flowAnswer({ status: "done", summary: "I generated the fox.", saved: 0 });
  assert.match(none, /could not save a picture/i); assert.match(none, /nothing to show/i);
  assert.match(f.flowAnswer({ status: "stopped", summary: "Stopped by you.", saved: 0 }), /Stopped/);
  assert.match(f.flowAnswer({ status: "failed", summary: "Flow said: no credits left.", saved: 0 }), /no credits left/);
  assert.match(f.flowAnswer({ status: "stopped", summary: "Stopped by you.", saved: 1 }), /saved before/i);
});
