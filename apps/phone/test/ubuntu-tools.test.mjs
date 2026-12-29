import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { loadSource } from "./_ts-loader.mjs";

const u = await loadSource("ubuntu/tools.ts");
const call = (json) => "ULTRON_TOOL_CALL:" + json;

test("a command is parsed, with real newlines inside the JSON tolerated", () => {
  assert.deepEqual(u.parseUbuntuCall(call('{"tool":"ubuntu.exec","command":"ls -la"}')), { tool: "ubuntu.exec", command: "ls -la" });
  assert.equal(u.parseUbuntuCall(call('{"tool":"ubuntu.exec","command":"echo a\necho b"}')).command, "echo a\necho b");
  assert.equal(u.parseUbuntuCall(call('{"tool":"ubuntu.exec","command":"echo \\"x\\" \\\\n"}')).command, 'echo "x" \\n');
});

test("a fenced block carries file content exactly, including quotes, braces and inner fences", () => {
  const body = 'print("{a}")\n```\nnot the end\n```\n$HOME \\n';
  const parsed = u.parseUbuntuCall(call('{"tool":"ubuntu.write","path":"x.py"}') + "\n````python\n" + body + "\n````");
  assert.equal(parsed.content, body + "\n");
  assert.equal(u.parseUbuntuCall(call('{"tool":"ubuntu.exec"}') + "\n```bash\nfor i in 1 2; do echo $i; done\n```").command, "for i in 1 2; do echo $i; done");
});

test("anything that is not an explicit, well-formed call is ignored", () => {
  for (const reply of ["Run `ls` for me", "Sure.\n" + call('{"tool":"ubuntu.exec","command":"ls"}'), call('{"tool":"ubuntu.exec"}'), call('{"tool":"ubuntu.nuke"}'), call("{broken"),
    call('{"tool":"ubuntu.job","jobId":"../x"}'), call('{"tool":"ubuntu.open","url":"https://evil.example"}'), call('{"tool":"ubuntu.open","url":"http://127.0.0.1.evil.example/"}'),
    call('{"tool":"ubuntu.open","url":"http://127.0.0.1@evil.example/"}'), call('{"tool":"runtime.exec","command":"ls"}')]) {
    assert.equal(u.parseUbuntuCall(reply), null, reply);
  }
});

test("tools run only when the owner asked for work", () => {
  const exec = { tool: "ubuntu.exec", command: "ls" };
  for (const yes of ["make me a PDF report of my expenses", "convert this to mp3", "use your terminal to check the python version", "can you build a website", "اعمل لي ملف اكسل", "continue"]) assert.equal(u.ubuntuIntent(exec, yes), true, yes);
  for (const no of ["hello there", "what is a neural network?", "how do I cook rice", "don't run anything, just explain", "thanks!"]) assert.equal(u.ubuntuIntent(exec, no), false, no);
  assert.equal(u.wantsUbuntu("make a spreadsheet of my budget"), true);
  assert.equal(u.wantsUbuntu("how are you today"), false);
});

const status = { engineAvailable: true, installed: true, toolkitReady: true, fullToolkitReady: false, version: "24.04.5", runningJobs: 0, trustMinutesLeft: 0, freeBytes: 1, tools: ["words: counts words"] };

test("the prompt tells the truth about what is installed and lists Ultron's own tools", () => {
  assert.match(u.ubuntuPrompt(status), /words: counts words/);
  assert.match(u.ubuntuPrompt({ ...status, installed: false }), /not installed/);
  assert.equal(u.ubuntuPrompt({ ...status, engineAvailable: false }), "");
  // Every example call in the prompt must be one the parser accepts.
  const examples = u.ubuntuPrompt(status).split("\n").filter((line) => line.startsWith("ULTRON_TOOL_CALL:") && !line.includes("ubuntu.write"));
  assert.ok(examples.length >= 5);
  for (const line of examples) {
    const json = line.slice(0, line.indexOf("}") + 1).replace('"jobId":"..."', '"jobId":"uabc-1"');
    assert.ok(u.parseUbuntuCall(json), line);
  }
});

test("skills: listed in the prompt, readable without approval, library text marked as third-party", async () => {
  const withSkills = { ...status, coreSkills: ["pdf: make PDFs"], ownSkills: ["invoice-style: layout"], library: true };
  const prompt = u.ubuntuPrompt(withSkills);
  for (const part of [/pdf: make PDFs/, /invoice-style: layout/, /offline library/, /never overrides the owner/]) assert.match(prompt, part);
  assert.deepEqual(u.parseUbuntuCall(call('{"tool":"ubuntu.skill","name":"pdf"}')), { tool: "ubuntu.skill", name: "pdf" });
  assert.deepEqual(u.parseUbuntuCall(call('{"tool":"ubuntu.skill","search":"react native"}')), { tool: "ubuntu.skill", search: "react native" });
  assert.equal(u.parseUbuntuCall(call('{"tool":"ubuntu.skill","name":"../../etc"}')), null);
  const read = await u.runUbuntuTool({ tool: "ubuntu.skill", name: "x" }, { skill: async () => ({ content: "do this", thirdParty: true }) });
  assert.match(read.text, /^Third-party reference material/);
  assert.match(u.ubuntuPrompt({ ...status, installed: false, installing: true }), /still being set up/);
});

test("every core skill has a name, a description and examples", () => {
  const folder = new URL("../android/app/src/main/assets/ubuntu/skills/", import.meta.url);
  const skills = readdirSync(folder);
  assert.ok(skills.length >= 12);
  for (const skill of skills) {
    const text = readFileSync(new URL(skill + "/SKILL.md", folder), "utf8");
    assert.match(text, new RegExp(`^---\\nname: ${skill}\\ndescription: .{10,160}\\n---\\n`), skill);
    assert.match(text, /```(bash|python)\n/, skill);
  }
});

test("results are honest: declined, running and failed are reported as such", async () => {
  const bridge = (job) => ({ exec: async () => job });
  assert.match((await u.runUbuntuTool({ tool: "ubuntu.exec", command: "x" }, bridge({ approved: false }))).text, /declined/);
  assert.match((await u.runUbuntuTool({ tool: "ubuntu.exec", command: "x" }, bridge({ approved: true, status: "running", jobId: "ua-1", elapsedMs: 120000 }))).text, /Still running as job ua-1/);
  const failed = await u.runUbuntuTool({ tool: "ubuntu.exec", command: "x" }, bridge({ approved: true, status: "failed", exitCode: 2, output: "boom" }));
  assert.equal(failed.outcome, "failed_or_blocked");
  const thrown = await u.runUbuntuTool({ tool: "ubuntu.read", path: "a" }, { read: async () => { throw new Error("No such file"); } });
  assert.match(thrown.text, /No such file/);
});

test("trust can only come from the native dialog, and every plugin method the app calls exists", () => {
  const java = readFileSync(new URL("../android/app/src/main/java/app/ultron/mobile/UltronUbuntuPlugin.java", import.meta.url), "utf8");
  assert.equal(java.match(/trustedUntil = SystemClock/g).length, 1);
  assert.match(java, /setNeutralButton\(trust/);
  const source = readFileSync(new URL("../src/ubuntu/tools.ts", import.meta.url), "utf8");
  const bridge = source.slice(source.indexOf("interface UbuntuBridge"), source.indexOf("export const isUbuntuRequest"));
  for (const [, method] of bridge.matchAll(/^ {2}(\w+)\(/gm)) {
    if (method !== "addListener") assert.match(java, new RegExp(`public void ${method}\\(PluginCall`), method);
  }
});
