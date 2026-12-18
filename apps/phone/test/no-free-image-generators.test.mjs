import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const ROOT = new URL("../", import.meta.url).pathname;
const files = (dir) => readdirSync(dir).flatMap((n) => { const p = join(dir, n); return statSync(p).isDirectory() ? files(p) : [p]; });
const sources = files(join(ROOT, "src")).filter((f) => /\.(ts|css|mjs)$/.test(f) && !f.endsWith("free-catalog.generated.ts"));

test("pictures are made with Google Flow only: no free image service is called anywhere in the app, not even as a fallback", () => {
  const banned = /image\.pollinations\.ai|pollinations\.ai\/prompt|stablehorde|aihorde|viaPollinations|viaHorde|generateIllustration|generateImage\s*\(|makeSlideshowVideo|fallbackScenes/i;
  for (const f of sources) assert.doesNotMatch(readFileSync(f, "utf8"), banned, f.replace(ROOT, ""));
  assert.equal(existsSync(join(ROOT, "src/media-gen.ts")), false, "the old generator module is gone");
  assert.equal(existsSync(join(ROOT, "src/video-maker.ts")), false, "the slideshow maker built on those pictures is gone too");
});

test("the docs no longer promise free keyless picture services", () => {
  const doc = readFileSync(join(ROOT, "../../docs/ULTRON-CONNECTORS-WEB.md"), "utf8");
  assert.doesNotMatch(doc, /Pollinations|AI Horde/i);
});
