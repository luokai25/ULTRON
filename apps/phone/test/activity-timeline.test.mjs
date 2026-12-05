import test from "node:test";
import assert from "node:assert/strict";
import { loadSource } from "./_ts-loader.mjs";

const { ActivityLog, MAX_ENTRIES, MAX_TITLE, MAX_DETAIL } = await loadSource("activity/timeline.ts");

const clock = (start = 1_000) => { let t = start; return () => (t += 10); };
const mk = () => new ActivityLog({ now: clock() });

test("an entry starts running, streams text into its detail, and finishes with a time", () => {
  const log = mk();
  const id = log.start("thought", "Checking the page");
  assert.deepEqual(log.entries()[0], { id, kind: "thought", title: "Checking the page", status: "running", startedAt: 1010 });
  log.append(id, "The sign-in "); log.append(id, "button is below.");
  assert.equal(log.entries()[0].detail, "The sign-in button is below.");
  log.finish(id, {});
  const done = log.entries()[0];
  assert.equal(done.status, "done"); assert.equal(typeof done.endedAt, "number"); assert.ok(done.endedAt > done.startedAt);
});

test("a tool entry can name the account it acts as, change its title, and end in an error with a reason", () => {
  const log = mk();
  const id = log.start("tool", "Click “Create”", { account: "Kai personal", detail: "button #12" });
  assert.equal(log.entries()[0].account, "Kai personal"); assert.equal(log.entries()[0].detail, "button #12");
  log.setTitle(id, "Clicked “Create”");
  log.finish(id, { status: "error", detail: "The page did not change." });
  const e = log.entries()[0]; assert.equal(e.title, "Clicked “Create”"); assert.equal(e.status, "error"); assert.equal(e.detail, "The page did not change.");
});

test("subscribers hear about every change until they unsubscribe", () => {
  const log = mk(); let calls = 0; const stop = log.subscribe(() => { calls++; });
  const id = log.start("tool", "A"); log.append(id, "x"); log.finish(id, {});
  assert.equal(calls, 3); stop(); log.start("tool", "B"); assert.equal(calls, 3);
});

test("titles and details are cleaned and limited, and a capped detail says so once", () => {
  const log = mk();
  const id = log.start("tool", "  Open\u0000 the\n page\t " + "x".repeat(300));
  const title = log.entries()[0].title;
  assert.ok(title.startsWith("Open the page ") && title.length <= MAX_TITLE && title.endsWith("…"));
  log.append(id, "a".repeat(MAX_DETAIL - 5)); log.append(id, "b".repeat(50)); log.append(id, "c".repeat(50));
  const d = log.entries()[0].detail;
  assert.ok(d.length <= MAX_DETAIL + 1); assert.equal([...d].filter((c) => c === "…").length, 1); assert.ok(!d.includes("c"));
  log.append(id, "\u0007bell\u0000"); assert.ok(!log.entries()[0].detail.includes("\u0007"));
  const nl = log.start("thought", "T", { detail: "line1\nline2\ttab" }); assert.equal(log.entries().find((e) => e.id === nl).detail, "line1\nline2\ttab");
});

test("an entry that needs the owner's approval is 'waiting', and the run counts as active until everything is finished", () => {
  const log = mk(); const id = log.start("tool", "Send the message");
  assert.equal(log.active(), true); log.setStatus(id, "waiting"); assert.equal(log.entries()[0].status, "waiting"); assert.equal(log.active(), true);
  log.setStatus(id, "running"); log.finish(id, {}); assert.equal(log.active(), false);
});

test("Stop ends every running or waiting entry as stopped, and leaves finished ones alone", () => {
  const log = mk(); const a = log.start("tool", "A"); const b = log.start("tool", "B"); const c = log.start("tool", "C");
  log.finish(a, {}); log.setStatus(c, "waiting");
  log.finishAll("Stopped by you.");
  const by = Object.fromEntries(log.entries().map((e) => [e.id, e]));
  assert.equal(by[a].status, "done"); assert.equal(by[b].status, "error"); assert.equal(by[b].detail, "Stopped by you."); assert.equal(by[c].status, "error");
  assert.equal(log.active(), false);
});

test("unknown ids are ignored, and finishing twice keeps the first result", () => {
  const log = mk(); const id = log.start("tool", "A");
  log.append("nope", "x"); log.finish("nope", {}); log.setTitle("nope", "x"); log.setStatus("nope", "done");
  log.finish(id, { detail: "first" }); const end = log.entries()[0].endedAt; log.finish(id, { status: "error", detail: "second" });
  assert.equal(log.entries()[0].detail, "first"); assert.equal(log.entries()[0].status, "done"); assert.equal(log.entries()[0].endedAt, end);
});

test("a long run keeps only the newest entries, dropping the oldest finished ones first", () => {
  const log = mk(); const first = log.start("tool", "first"); log.finish(first, {});
  const running = log.start("tool", "still running");
  for (let i = 0; i < MAX_ENTRIES + 10; i++) { const id = log.start("tool", `step ${i}`); log.finish(id, {}); }
  assert.equal(log.entries().length, MAX_ENTRIES);
  assert.ok(!log.entries().some((e) => e.id === first)); assert.ok(log.entries().some((e) => e.id === running), "a step still running is never dropped");
  assert.equal(log.entries().at(-1).title, `step ${MAX_ENTRIES + 9}`);
});

test("a log is saved and restored; a run that was cut off shows as stopped, never as still running", () => {
  const log = mk(); const a = log.start("thought", "Plan", { detail: "go" }); log.finish(a, {}); log.start("tool", "Open page", { account: "Work" });
  const saved = JSON.parse(JSON.stringify(log.toJSON()));
  const back = ActivityLog.parse(saved);
  assert.equal(back.length, 2); assert.equal(back[0].status, "done"); assert.equal(back[1].status, "error"); assert.match(back[1].detail, /stopped before it finished/i); assert.equal(back[1].account, "Work");
});

test("restoring validates what it reads: junk dropped, text and count limited", () => {
  const good = { id: "a1", kind: "tool", title: "T", status: "done", startedAt: 1, endedAt: 2 };
  const out = ActivityLog.parse([good, good, { ...good, id: "a2", kind: "evil" }, { ...good, id: "a3", status: "weird" }, { ...good, id: "a4", startedAt: "x" }, null, "s", 7,
    { ...good, id: "a5", title: "t".repeat(500), detail: "d".repeat(20_000) }]);
  assert.deepEqual(out.map((e) => e.id), ["a1", "a5"]); assert.ok(out[1].title.length <= MAX_TITLE); assert.ok(out[1].detail.length <= MAX_DETAIL + 1);
  assert.deepEqual(ActivityLog.parse("nope"), []); assert.deepEqual(ActivityLog.parse(undefined), []);
  const many = Array.from({ length: 200 }, (_, i) => ({ ...good, id: `n${i}` })); assert.equal(ActivityLog.parse(many).length, MAX_ENTRIES);
});

test("a summary counts steps, tools and how long it took", () => {
  const log = new ActivityLog({ now: clock(0) });
  const t = log.start("thought", "T"); log.finish(t, {}); const a = log.start("tool", "A"); log.finish(a, {}); const b = log.start("tool", "B"); log.finish(b, { status: "error" });
  const s = log.summary(); assert.equal(s.steps, 3); assert.equal(s.tools, 2); assert.equal(s.thoughts, 1); assert.equal(s.failed, 1); assert.ok(s.durationMs > 0);
});
