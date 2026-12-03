import test from "node:test";
import assert from "node:assert/strict";
import { loadSource } from "./_ts-loader.mjs";

const pa = await loadSource("provider-adapters.ts");
const el = await loadSource("model-eligibility.ts");
const cloud = await loadSource("cloud-messages.ts");

const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
const JPG = "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAAMCAgMCAgMDAwMEAwMEBQgFBQQEBQoHBwYIDAoMDAsKCwsNDhIQDQ4RDgsLEBYQERMUFRUVDA8XGBYUGBIUFRT/2wBDAQMEBAUEBQkFBQkUDQsNFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBT/wAARCAABAAEDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAj/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFAEBAAAAAAAAAAAAAAAAAAAAAP/EABQRAQAAAAAAAAAAAAAAAAAAAAD/2gAMAwEAAhEDEQA/AL+AB//Z";
const NOTE = /could not be shown|cannot see pictures/i;

test("only real, reasonably small raster pictures are accepted as image data", () => {
  assert.deepEqual(pa.parseImageDataUrl(PNG), { mime: "image/png", data: PNG.split(",")[1] });
  assert.equal(pa.parseImageDataUrl(JPG).mime, "image/jpeg");
  for (const ok of ["image/webp", "image/gif"]) assert.equal(pa.parseImageDataUrl(`data:${ok};base64,AAAA`).mime, ok);
  for (const bad of ["data:image/svg+xml;base64,AAAA", "data:text/html;base64,AAAA", "https://x.example/a.png", "javascript:alert(1)", "data:image/png,plain", "data:image/png;base64,@@@@", "data:image/png;base64,", "", null, 5, undefined])
    assert.equal(pa.parseImageDataUrl(bad), null, String(bad));
  assert.equal(pa.parseImageDataUrl("data:image/png;base64," + "A".repeat(pa.MAX_IMAGE_DATA_URL_CHARS)), null, "too large");
});

test("OpenAI-style providers get the picture as an image part after the text, on that message only", () => {
  const req = pa.buildChatRequest("groq", "k", { model: "meta-llama/llama-4-scout-17b-16e-instruct", maxTokens: 300, temperature: 0.3, canSeeImages: true, messages: [
    { role: "system", content: "Be brief." }, { role: "user", content: "earlier" }, { role: "assistant", content: "ok" }, { role: "user", content: "What is in this?", images: [PNG, JPG] }] });
  const body = JSON.parse(req.body);
  assert.deepEqual(body.messages.slice(0, 3), [{ role: "system", content: "Be brief." }, { role: "user", content: "earlier" }, { role: "assistant", content: "ok" }]);
  assert.deepEqual(body.messages[3].content, [{ type: "text", text: "What is in this?" }, { type: "image_url", image_url: { url: PNG } }, { type: "image_url", image_url: { url: JPG } }]);
  assert.ok(!("images" in body.messages[3]), "the app's own field is not leaked to the provider");
});

test("a model that cannot see pictures never receives the picture, and is told so", () => {
  const body = JSON.parse(pa.buildChatRequest("groq", "k", { model: "llama-3.3-70b-versatile", maxTokens: 300, temperature: 0.3, canSeeImages: false, messages: [{ role: "user", content: "Read this", images: [PNG] }] }).body);
  assert.equal(typeof body.messages[0].content, "string"); assert.match(body.messages[0].content, /^Read this\n\n/); assert.match(body.messages[0].content, NOTE);
  assert.ok(!JSON.stringify(body).includes("iVBORw0KGgo"), "no picture bytes in the request");
  const dflt = JSON.parse(pa.buildChatRequest("groq", "k", { model: "m", maxTokens: 300, temperature: 0.3, messages: [{ role: "user", content: "x", images: [PNG] }] }).body);
  assert.match(dflt.messages[0].content, NOTE, "the default is to not send pictures");
});

test("Gemini gets the picture as inline data after the text", () => {
  const body = JSON.parse(pa.buildChatRequest("google_ai_studio", "k", { model: "gemini-2.5-flash", maxTokens: 300, temperature: 0.3, canSeeImages: true, messages: [
    { role: "system", content: "S" }, { role: "user", content: "Describe it", images: [PNG] }] }).body);
  assert.deepEqual(body.contents[0].parts, [{ text: "Describe it" }, { inlineData: { mimeType: "image/png", data: PNG.split(",")[1] } }]);
  assert.deepEqual(body.systemInstruction, { parts: [{ text: "S" }] });
  const blind = JSON.parse(pa.buildChatRequest("google_ai_studio", "k", { model: "gemini-2.5-flash", maxTokens: 300, temperature: 0.3, canSeeImages: false, messages: [{ role: "user", content: "Describe it", images: [PNG] }] }).body);
  assert.equal(blind.contents[0].parts.length, 1); assert.match(blind.contents[0].parts[0].text, NOTE); assert.ok(!JSON.stringify(blind).includes("inlineData"));
});

test("a picture with no words still goes through, and consecutive user messages keep every picture", () => {
  const only = JSON.parse(pa.buildChatRequest("groq", "k", { model: "m", maxTokens: 300, temperature: 0.3, canSeeImages: true, messages: [{ role: "user", content: "", images: [PNG] }] }).body);
  assert.deepEqual(only.messages[0].content, [{ type: "image_url", image_url: { url: PNG } }]);
  const g = pa.toGeminiContents([{ role: "user", content: "one" }, { role: "user", content: "two", images: [JPG] }], true);
  assert.equal(g.contents.length, 1); assert.deepEqual(g.contents[0].parts.map((p) => Object.keys(p)[0]), ["text", "inlineData"]); assert.equal(g.contents[0].parts[0].text, "one\n\ntwo");
  const gOnly = pa.toGeminiContents([{ role: "user", content: " ", images: [PNG] }], true);
  assert.deepEqual(gOnly.contents[0].parts, [{ inlineData: { mimeType: "image/png", data: PNG.split(",")[1] } }]);
});

test("pictures are kept when messages are prepared for the cloud: valid ones only, at most four, even with no text", () => {
  const out = cloud.prepareCloudChatMessages([{ role: "system", content: "s" }, { role: "user", content: "look", images: [PNG, "https://evil/x.png", JPG, PNG, PNG, PNG, PNG] }, { role: "user", content: "   ", images: [JPG] }, { role: "assistant", content: "a", images: [PNG] }]);
  assert.equal(out[1].images.length, 4); assert.ok(out[1].images.every((u) => u.startsWith("data:image/")));
  assert.deepEqual(out[2], { role: "user", content: "", images: [JPG] }, "a picture alone is a message");
  assert.equal(out[3].images, undefined, "only the user's pictures are sent");
  assert.deepEqual(cloud.prepareCloudChatMessages([{ role: "user", content: "hi" }])[0], { role: "user", content: "hi" });
});

test("which free models can see pictures: the catalogue's own flag, with name hints for models it does not list", () => {
  assert.equal(el.supportsImages("google_ai_studio", "gemini-2.5-flash"), true);
  assert.equal(el.supportsImages("groq", "meta-llama/llama-4-scout-17b-16e-instruct"), true);
  assert.equal(el.supportsImages("groq", "llama-3.3-70b-versatile"), false);
  assert.equal(el.supportsImages("groq", "llama-3.1-8b-instant"), false);
  for (const name of ["pixtral-12b-2409", "llava-v1.6", "qwen2.5-vl-72b", "some-model-vision", "glm-4.6v-flash"]) assert.equal(el.supportsImages("mistral", name), true, name);
  for (const name of ["mistral-large", "codestral", "qwen3-32b", "devstral"]) assert.equal(el.supportsImages("mistral", name), false, name);
});

test("when a picture is attached, models that can see it are tried first and the rest keep their order", () => {
  const models = ["llama-3.3-70b-versatile", "meta-llama/llama-4-scout-17b-16e-instruct", "qwen3-32b", "llama-3.1-8b-instant"];
  assert.deepEqual(el.visionFirst("groq", models), ["meta-llama/llama-4-scout-17b-16e-instruct", "llama-3.3-70b-versatile", "qwen3-32b", "llama-3.1-8b-instant"]);
  assert.deepEqual(el.visionFirst("groq", ["a", "b"]), ["a", "b"]);
});
