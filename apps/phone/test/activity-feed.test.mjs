import test from "node:test";
import assert from "node:assert/strict";
import { loadSource } from "./_ts-loader.mjs";

const { ActivityLog } = await loadSource("activity/timeline.ts");
const { activityStatusFeed } = await loadSource("activity/status-feed.ts");

const mk = () => { let t = 0; return new ActivityLog({ now: () => (t += 1) }); };
const view = (log) => log.entries().map((e) => `${e.title}:${e.status}`);

test("each status message becomes a step, and the previous step is marked done", () => {
  const log = mk(); const feed = activityStatusFeed(log);
  feed.say("Finding the right tool"); feed.say("Preparing the action"); feed.say("Running gmail fetch emails");
  assert.deepEqual(view(log), ["Finding the right tool:done", "Preparing the action:done", "Running gmail fetch emails:running"]);
  feed.end(); assert.deepEqual(view(log).at(-1), "Running gmail fetch emails:done"); assert.equal(log.active(), false);
});

test("the same message twice is one step, and blank messages are ignored", () => {
  const log = mk(); const feed = activityStatusFeed(log);
  feed.say("Searching"); feed.say("Searching"); feed.say("  "); feed.say("");
  assert.deepEqual(view(log), ["Searching:running"]);
});

test("asking for approval shows as waiting, then done once the next step starts", () => {
  const log = mk(); const feed = activityStatusFeed(log);
  feed.say("Preparing the action"); feed.say("Waiting for your approval");
  assert.equal(log.entries()[1].status, "waiting"); assert.equal(log.active(), true);
  feed.say("Running send email"); assert.deepEqual(view(log), ["Preparing the action:done", "Waiting for your approval:done", "Running send email:running"]);
});

test("ending with a problem marks the last step as failed with the reason", () => {
  const log = mk(); const feed = activityStatusFeed(log);
  feed.say("Running add event"); feed.end("The calendar said no."); 
  assert.equal(log.entries()[0].status, "error"); assert.equal(log.entries()[0].detail, "The calendar said no.");
});

test("ending with nothing running changes nothing", () => {
  const log = mk(); const feed = activityStatusFeed(log); feed.end(); feed.end("x");
  assert.equal(log.entries().length, 0);
});

test("a log can be rebuilt from saved entries and keeps numbering after them", () => {
  const first = mk(); const a = first.start("tool", "One"); first.finish(a, {});
  const restored = ActivityLog.from(first.toJSON(), { now: () => 99 });
  assert.equal(restored.entries().length, 1); assert.equal(restored.entries()[0].title, "One");
  const next = restored.start("tool", "Two");
  assert.notEqual(next, a, "new ids never collide with restored ones");
});
