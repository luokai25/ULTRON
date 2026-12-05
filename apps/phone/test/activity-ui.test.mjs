import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { loadSource } from "./_ts-loader.mjs";

const require = createRequire(import.meta.url);
const { parseHTML } = require("linkedom");
const { ActivityLog } = await loadSource("activity/timeline.ts");
const { mountActivity } = await loadSource("activity/activity-ui.ts");

function setup() {
  const { document, window } = parseHTML('<div id="host"></div>');
  let t = 0; const log = new ActivityLog({ now: () => (t += 5) });
  const host = document.getElementById("host");
  const unmount = mountActivity(host, log);
  const tick = () => new Promise((r) => setTimeout(r, 0));
  const click = (el) => el.dispatchEvent(new window.Event("click", { bubbles: true }));
  const rows = () => [...host.querySelectorAll(".act-item")];
  return { document, host, log, unmount, tick, click, rows };
}

test("an empty log draws nothing", async () => {
  const s = setup(); await s.tick();
  assert.equal(s.host.querySelectorAll(".act-item").length, 0); assert.equal(s.host.textContent.trim(), "");
});

test("each step is one row with its kind, a plain-text title and, for browser steps, the account it acts as", async () => {
  const s = setup();
  s.log.start("thought", "Planning the next click", { detail: "x" });
  s.log.start("tool", 'Click <b onmouseover="x">Create</b>', { account: "Kai <i>personal</i>", detail: "button #4" });
  await s.tick();
  const [a, b] = s.rows();
  assert.ok(a.classList.contains("act-thought")); assert.ok(b.classList.contains("act-tool"));
  assert.equal(s.host.querySelectorAll("b, i").length, 0, "names and titles are text, never HTML");
  assert.ok(b.querySelector(".act-title").textContent.includes('<b onmouseover="x">Create</b>')); assert.equal(b.querySelector(".act-acct").textContent, "Kai <i>personal</i>");
});

test("details stay hidden until the row is tapped, and only rows that have details can be opened", async () => {
  const s = setup();
  s.log.start("tool", "With detail", { detail: "the full text" }); s.log.start("tool", "Without detail");
  await s.tick();
  const [withD, without] = s.rows();
  const head = withD.querySelector("button.act-head"); const detail = withD.querySelector(".act-detail");
  assert.equal(head.getAttribute("aria-expanded"), "false"); assert.ok(detail.hasAttribute("hidden"));
  s.click(head);
  const open = s.rows()[0];
  assert.equal(open.querySelector("button.act-head").getAttribute("aria-expanded"), "true"); assert.ok(!open.querySelector(".act-detail").hasAttribute("hidden")); assert.equal(open.querySelector(".act-detail").textContent, "the full text");
  assert.equal(without.querySelector("button"), null, "nothing to open");
  s.click(s.rows()[0].querySelector("button.act-head")); assert.ok(s.rows()[0].querySelector(".act-detail").hasAttribute("hidden"));
});

test("while a step is open and still streaming, it stays open and shows the new text as it arrives", async () => {
  const s = setup();
  const id = s.log.start("thought", "Thinking", { detail: "First" }); const other = s.log.start("tool", "Other", { detail: "kept closed" });
  await s.tick(); s.click(s.rows()[0].querySelector("button.act-head"));
  s.log.append(id, " and then more"); await s.tick();
  const [open, closed] = s.rows();
  assert.equal(open.querySelector("button.act-head").getAttribute("aria-expanded"), "true"); assert.equal(open.querySelector(".act-detail").textContent, "First and then more");
  assert.equal(closed.querySelector("button.act-head").getAttribute("aria-expanded"), "false");
  s.log.finish(id, {}); s.log.finish(other, {}); await s.tick();
  assert.equal(s.rows()[0].querySelector("button.act-head").getAttribute("aria-expanded"), "true", "still open after it finishes, so the owner can read it");
});

test("the state of each step is visible: working, needs your OK, failed, done", async () => {
  const s = setup();
  const run = s.log.start("tool", "Running"); const wait = s.log.start("tool", "Send it"); s.log.setStatus(wait, "waiting");
  const bad = s.log.start("tool", "Broke"); s.log.finish(bad, { status: "error", detail: "no luck" }); const ok = s.log.start("tool", "Fine"); s.log.finish(ok, {});
  await s.tick();
  const [r, w, b, d] = s.rows();
  assert.match(r.querySelector(".act-state").textContent, /working/i); assert.ok(r.classList.contains("act-running")); assert.ok(r.querySelector(".act-spin"));
  assert.match(w.querySelector(".act-state").textContent, /needs your ok/i); assert.ok(w.classList.contains("act-waiting"));
  assert.match(b.querySelector(".act-state").textContent, /failed/i); assert.ok(b.classList.contains("act-error"));
  assert.equal(d.querySelector(".act-state").textContent, ""); assert.ok(d.classList.contains("act-done")); assert.equal(d.querySelector(".act-spin"), null);
  void run;
});

test("short notes are plain lines, not rows to open", async () => {
  const s = setup(); s.log.start("text", "Opening the site now"); await s.tick();
  const note = s.host.querySelector(".act-text"); assert.ok(note); assert.equal(note.textContent, "Opening the site now"); assert.equal(s.host.querySelector("button"), null);
});

test("the box says whether work is still going, and stops updating once removed", async () => {
  const s = setup(); const id = s.log.start("tool", "Go"); await s.tick();
  const box = s.host.querySelector(".activity"); assert.equal(box.getAttribute("data-active"), "true");
  s.log.finish(id, {}); await s.tick(); assert.equal(s.host.querySelector(".activity").getAttribute("data-active"), "false");
  s.unmount(); s.log.start("tool", "Later"); await s.tick();
  assert.equal(s.host.querySelectorAll(".act-item").length, 0, "unmounting clears the box and stops listening");
});
