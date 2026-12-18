import test from "node:test";
import assert from "node:assert/strict";
import { loadSource } from "./_ts-loader.mjs";

const mg = await loadSource("media-intent.ts");
const tf = await loadSource("think-filter.ts");

test("what counts as a request to make a picture or a video", () => {
  const yes = { image: ["generate an image of a red fox in snow", "make me a logo for my coffee shop", "draw me a dragon over a castle at night", "create a poster about summer music", "can you make a picture of the moon over the sea", "design an icon for a weather app"], video: ["make a video about a rocket launch", "create a short animation of a bouncing ball", "generate a video of a city at night", "produce a reel about healthy breakfast ideas"] };
  for (const [kind, list] of Object.entries(yes)) for (const m of list) assert.equal(mg.detectMediaIntent(m)?.kind, kind, m);
  for (const no of ["how do I make a video go viral", "what is an image classifier", "write a python function that draws a circle", "make me an ebook about drawing", "explain how photos are compressed", "draw conclusions from this data", "make a presentation about images"]) assert.equal(mg.detectMediaIntent(no), null, no);
  assert.equal(mg.detectMediaIntent("generate an image of a red fox in snow please").prompt, "red fox in snow");
});

test("reasoning is split from the answer, including while it streams", () => {
  const a = tf.splitThinking("<think>The user wants X.\nLet me plan.</think>Here is the answer.");
  assert.deepEqual([a.thought, a.answer, a.open], ["The user wants X.\nLet me plan.", "Here is the answer.", false]);
  const streaming = tf.splitThinking("<think>Still working on this");
  assert.deepEqual([streaming.thought, streaming.answer, streaming.open], ["Still working on this", "", true]);
  const lone = tf.splitThinking("reasoning here</think>\nFinal answer.");
  assert.deepEqual([lone.thought, lone.answer], ["reasoning here", "Final answer."]);
  assert.deepEqual(tf.splitThinking("no tags here"), { thought: "", answer: "no tags here", open: false });
  assert.equal(tf.visibleReply("<think>only reasoning</think>"), "only reasoning", "never shows an empty reply");
  assert.equal(tf.stripThinking("<think>a</think>Hi <think>b</think>there"), "Hi there");
});
