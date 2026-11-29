import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

/**
 * Source-level guards for the account browser. The behaviour itself can only be checked on a phone, so these pin the rules that
 * must never be loosened by accident: an honest browser identity, no way for a page to reach the app, nothing read from the
 * owner's sessions, web pages only, every permission denied, and strict per-account isolation.
 */
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const JAVA = "android/app/src/main/java/app/ultron/mobile/";
const runtime = read(`${JAVA}UltronBrowserRuntime.java`);
const activity = read(`${JAVA}UltronBrowserActivity.java`);
const plugin = read(`${JAVA}UltronBrowserPlugin.java`);
const all = { runtime, activity, plugin };
const code = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, ""); // rules apply to code, not to comments explaining them

test("the browser tells the truth about itself: no user-agent changes, no hidden automation, no fingerprint tricks", () => {
  for (const [name, src] of Object.entries(all)) {
    assert.doesNotMatch(code(src), /userAgentOverride|userAgentMode|setUserAgent|AutomationControlled|navigator\.webdriver|fingerprint|stealth|spoof/i, name);
  }
});

test("a page cannot call into the app, and nothing is read from the owner's sessions", () => {
  for (const [name, src] of Object.entries(all)) {
    assert.doesNotMatch(code(src), /addJavascriptInterface|evaluateJavascript|WebExtension|MessageDelegate|CookieManager|getCookie|SessionStorage|passwordSaver|autofill|Autofill|loginStorage|LoginStorage/, name);
  }
  assert.match(plugin, /clearDataForSessionContext\(contextId\)/, "wiping removes one account's data");
  assert.doesNotMatch(code(plugin), /\.clearData\(|clearDataFromHost|clearDataFromBaseDomain/, "and never everything");
  const keys = [...plugin.matchAll(/out\.put\("(\w+)"/g)].map((m) => m[1]).sort();
  assert.deepEqual(keys, ["title", "url"], "the only things returned to the web layer are the last address and title");
});

test("each account is its own context, built only from a valid id, in agreement with the TypeScript side", () => {
  assert.match(runtime, /Pattern\.compile\("\^\[a-z0-9\]\{8,16\}\$"\)/);
  assert.match(runtime, /return "ultron-acct-" \+ accountId;/);
  const ts = read("src/browser/accounts.ts");
  assert.match(ts, /ID_PATTERN = \/\^\[a-z0-9\]\{8,16\}\$\//, "same id rule on both sides");
  assert.match(ts, /return `ultron-acct-\$\{id\}`/, "same context name on both sides");
  assert.match(activity, /contextIdFor\(accountId\)/); assert.match(activity, /\.contextId\(contextId\)/);
  assert.match(plugin, /contextIdFor\(call\.getString\("accountId"\)\)/);
  assert.doesNotMatch(code(activity), /usePrivateMode\(true\)/, "sessions must persist, or a sign-in would be lost on close");
});

test("only web pages load; file, content, javascript and app-link addresses are never allowed", () => {
  const web = code(runtime);
  assert.match(web, /startsWith\("https:\/\/"\)/); assert.match(web, /startsWith\("http:\/\/"\)/); assert.match(web, /startsWith\("about:"\)/);
  assert.doesNotMatch(web, /"file:|"content:|"javascript:|"intent:|"market:|"data:|"blob:/i);
  assert.match(activity, /isAllowedNavigation\(request\.uri\)/); assert.match(activity, /AllowOrDeny\.DENY/);
  assert.match(plugin, /isWebUrl\(url\)/, "the plugin refuses a non-web start address before opening anything");
  assert.match(activity, /isWebUrl\(startUrl\)/, "and so does the screen itself");
  assert.match(runtime, /url\.length\(\) > 2048/);
});

test("every permission request is denied, and nothing is granted", () => {
  const a = code(activity);
  assert.match(a, /class DenyEverything implements GeckoSession\.PermissionDelegate/);
  assert.match(a, /VALUE_DENY/);
  assert.equal((a.match(/callback\.reject\(\)/g) ?? []).length, 2, "Android permissions and media are both rejected");
  assert.doesNotMatch(a, /VALUE_ALLOW|VALUE_PROMPT|\.grant\(/);
  assert.match(a, /setPermissionDelegate\(new DenyEverything\(\)\)/);
});

test("this milestone has no downloads, and pop-ups load in the same view", () => {
  assert.doesNotMatch(code(activity), /onExternalResponse|DownloadManager|WebResponse/);
  assert.match(activity, /public GeckoResult<GeckoSession> onNewSession/);
  assert.match(activity, /return GeckoResult\.fromValue\(null\);/);
});

test("the engine is hardened: no about:config, no remote debugging, no console output", () => {
  assert.match(runtime, /\.aboutConfigEnabled\(false\)/); assert.match(runtime, /\.remoteDebuggingEnabled\(false\)/); assert.match(runtime, /\.consoleOutput\(false\)/);
  assert.doesNotMatch(code(runtime), /aboutConfigEnabled\(true\)|remoteDebuggingEnabled\(true\)|telemetry|Glean/i);
});

test("addresses handed back to the app never include a query or fragment", () => {
  assert.match(runtime, /static String addressOnly\(String url\)/);
  assert.match(runtime, /indexOf\('\?'\)/); assert.match(runtime, /indexOf\('#'\)/);
  assert.match(activity, /addressOnly\(currentUrl\)/);
});

test("the screen is registered, private to this app, and the plugin is registered", () => {
  const manifest = read("android/app/src/main/AndroidManifest.xml");
  const block = /<activity\s+android:name="\.UltronBrowserActivity"[\s\S]*?\/>/.exec(manifest)?.[0] ?? "";
  assert.ok(block, "the browser activity is declared");
  assert.match(block, /android:exported="false"/); assert.doesNotMatch(block, /intent-filter/);
  assert.match(read(`${JAVA}MainActivity.java`), /registerPlugin\(UltronBrowserPlugin\.class\)/);
  assert.match(plugin, /@CapacitorPlugin\(name = "UltronBrowser"\)/);
});

test("the engine version is pinned exactly and only comes from Mozilla's repository for org.mozilla groups", () => {
  const app = read("android/app/build.gradle"); const root = read("android/build.gradle");
  const pin = /org\.mozilla\.geckoview:geckoview-arm64-v8a:(\d+\.\d+\.\d{14})"/.exec(app);
  assert.ok(pin, "an exact version such as 153.0.20260810162159, never a range or +");
  assert.doesNotMatch(app, /geckoview[^"\n]*:\+|geckoview[^"\n]*:\[|geckoview[^"\n]*latest/i);
  assert.match(root, /url 'https:\/\/maven\.mozilla\.org\/maven2\/'/); assert.match(root, /includeGroupByRegex 'org\\\\\.mozilla\.\*'/);
});

test("the web layer and the native plugin agree on the plugin name and the methods", () => {
  const ts = read("src/browser/browser-native.ts");
  const name = /@CapacitorPlugin\(name = "(\w+)"\)/.exec(plugin)?.[1];
  assert.equal(name, "UltronBrowser");
  assert.match(ts, new RegExp(`registerPlugin<BrowserNative>\\("${name}"\\)`));
  for (const method of ["isAvailable", "open", "wipe"]) {
    assert.match(ts, new RegExp(`${method}\\(`), `${method} is declared for the web layer`);
    assert.match(plugin, new RegExp(`@PluginMethod\\s+public void ${method}\\(PluginCall call\\)`), `${method} exists in the plugin`);
  }
});
