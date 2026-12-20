import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";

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
const agent = read(`${JAVA}UltronBrowserAgent.java`);
const panel = read(`${JAVA}UltronBrowserPanel.java`);
const capture = read(`${JAVA}UltronBrowserCapture.java`);
const all = { runtime, activity, plugin, agent, panel, capture };
const screenFiles = { runtime, activity, plugin }; // the full-screen browser and its plumbing: still no extension code at all
const code = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, ""); // rules apply to code, not to comments explaining them

test("the browser tells the truth about itself: no user-agent changes, no hidden automation, no fingerprint tricks", () => {
  for (const [name, src] of Object.entries(all)) {
    assert.doesNotMatch(code(src), /userAgentOverride|userAgentMode|setUserAgent|AutomationControlled|navigator\.webdriver|fingerprint|stealth|spoof/i, name);
  }
});

test("a page cannot call into the app, and nothing is read from the owner's sessions", () => {
  for (const [name, src] of Object.entries(all)) {
    assert.doesNotMatch(code(src), /addJavascriptInterface|evaluateJavascript|CookieManager|getCookie|SessionStorage|passwordSaver|autofill|Autofill|loginStorage|LoginStorage/, name);
  }
  for (const [name, src] of Object.entries(screenFiles)) {
    assert.doesNotMatch(code(src), /WebExtension|MessageDelegate/, `${name}: extension code lives only in UltronBrowserAgent and UltronBrowserPanel`);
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

const COMMANDS = ["box", "click", "find", "read", "scroll", "select", "snapshot", "type", "wait", "where"];

test("only the extension built into the app is installed, from the app's own files, and nothing else", () => {
  const a = code(agent);
  const loads = [...a.matchAll(/ensureBuiltIn\(([^)]*)\)/g)].map((m) => m[1].replace(/\s+/g, " ").trim());
  assert.deepEqual(loads, ['"resource://android/assets/ultron-agent/", "page-agent@ultron.app"']);
  for (const [name, src] of Object.entries(all)) {
    assert.doesNotMatch(code(src), /installWebExtension|\.install\(|installBuiltIn|\.uninstall\(|setAllowedInPrivateBrowsing|\.enable\(/, name);
  }
  assert.ok(existsSync(new URL("../android/app/src/main/assets/ultron-agent/manifest.json", import.meta.url)), "the extension files ship in the app");
  assert.match(read("android/app/src/main/assets/ultron-agent/manifest.json"), /"id":\s*"page-agent@ultron\.app"/, "the id in the app and in the manifest agree");
});

test("a connection is only accepted from our own extension's content script on a web address, and the script only runs in the top page", () => {
  const a = code(agent);
  assert.match(a, /ENV_TYPE_CONTENT_SCRIPT/);
  const manifest = JSON.parse(read("android/app/src/main/assets/ultron-agent/manifest.json"));
  for (const cs of manifest.content_scripts) assert.ok(cs.all_frames === false && !cs.match_about_blank, "never injected into frames inside a page");
  assert.match(a, /EXTENSION_ID\.equals\(/); assert.match(a, /isWebUrl\(/);
  assert.match(a, /incoming\.disconnect\(\)/, "anything else is cut off");
  assert.match(a, /onMessage\(/); assert.match(a, /return GeckoResult\.fromValue\(null\)|return null;/, "one-off messages from pages get no answer");
});

test("the command list is fixed, and the same on the app side as in the extension", () => {
  const java = [...code(agent).matchAll(/"(\w+)"\s*[,)]/g)].map((m) => m[1]);
  const listed = /COMMANDS\s*=\s*new HashSet<>\(Arrays\.asList\(([^)]*)\)\)/.exec(code(agent))?.[1] ?? "";
  assert.deepEqual([...listed.matchAll(/"(\w+)"/g)].map((m) => m[1]).sort(), COMMANDS);
  const js = read("android/app/src/main/assets/ultron-agent/agent.js");
  const keys = /var COMMANDS = \{([^}]*)\}/.exec(js)?.[1] ?? "";
  assert.deepEqual([...keys.matchAll(/(\w+):/g)].map((m) => m[1]).sort(), COMMANDS);
  assert.ok(java.length > 0);
  assert.match(code(agent), /buildCommand\(/, "a command is rebuilt from known fields only, so nothing else passes through");
  for (const key of ["cmd", "id", "text", "submit", "value", "to", "by", "ms", "offset"]) assert.match(code(agent), new RegExp(`"${key}"`), key);
});

test("commands run only while the panel is on screen, one at a time, each with a time limit", () => {
  const a = code(agent);
  assert.match(a, /panel_hidden/); assert.match(a, /busy/); assert.match(a, /AGENT_TIMEOUT_MS\s*=\s*\d+/);
  assert.match(a, /postDelayed\(/); assert.match(a, /page_changed/, "a command in flight when the page changes is answered, not lost");
  const ms = Number(/AGENT_TIMEOUT_MS\s*=\s*(\d+)/.exec(a)?.[1]);
  assert.ok(ms >= 12000 && ms <= 30000, "longer than the longest wait the extension allows (10 s), but not open-ended");
});

test("the panel is part of the main screen, tied to one valid account, and closes everything when hidden", () => {
  const p = code(panel);
  assert.match(p, /contextIdFor\(/); assert.match(p, /isWebUrl\(/); assert.match(p, /usePrivateMode\(false\)/);
  assert.match(p, /android\.R\.id\.content/, "it is drawn inside the main window, not as another screen");
  assert.doesNotMatch(p, /startActivity|Intent\(/);
  assert.match(p, /releaseSession\(\)/); assert.match(p, /session\.close\(\)/);
  assert.match(p, /static void hide\(/);
});

test("the panel keeps every rule of the full-screen browser: web pages only, every permission denied, pop-ups in the same view, no downloads to the phone", () => {
  const p = code(panel);
  assert.match(p, /isAllowedNavigation\(request\.uri\)/); assert.match(p, /AllowOrDeny\.DENY/);
  assert.match(p, /class DenyEverything implements GeckoSession\.PermissionDelegate/);
  assert.equal((p.match(/callback\.reject\(\)/g) ?? []).length, 2);
  assert.doesNotMatch(p, /VALUE_ALLOW|VALUE_PROMPT|\.grant\(/);
  assert.match(p, /setPermissionDelegate\(new DenyEverything\(\)\)/);
  assert.match(p, /public GeckoResult<GeckoSession> onNewSession/); assert.match(p, /return GeckoResult\.fromValue\(null\);/);
  assert.doesNotMatch(p, /DownloadManager|FileProvider|startActivity|openFile/, "nothing is handed to the phone's downloads or other apps; only pictures are kept inside the app");
});

test("page contents are never written to the log, and only the address (no query) and title leave the panel", () => {
  for (const [name, src] of Object.entries({ agent, panel })) assert.doesNotMatch(code(src), /\bLog\.\w\(|System\.out|printStackTrace|Timber/, name);
  assert.match(code(panel), /addressOnly\(/);
  const events = [...code(plugin).matchAll(/ev\.put\("(\w+)"/g)].map((m) => m[1]).sort();
  assert.deepEqual(events, ["title", "url"]);
  assert.match(code(plugin), /notifyListeners\("pageChanged"/);
});

test("the web layer and the plugin agree on the panel and agent methods; only the app's own screen can call them", () => {
  const ts = read("src/browser/browser-native.ts");
  for (const method of ["panelShow", "panelMove", "panelHide", "panelNavigate", "panelHistory", "panelScreenshot", "panelTap", "panelType", "captureRead", "captureDelete", "agent"]) {
    assert.match(ts, new RegExp(`${method}\\(`), `${method} is declared for the web layer`);
    assert.match(plugin, new RegExp(`@PluginMethod\\s+public void ${method}\\(PluginCall call\\)`), `${method} exists in the plugin`);
  }
  assert.match(ts, /pageChanged/);
  assert.match(code(plugin), /contextIdFor\(/, "the panel is opened only for a valid account id");
});

test("the agent can only go to ordinary public https addresses, never to the phone's own network", () => {
  const p = code(panel);
  assert.match(p, /static boolean isSafeNavigation\(/); assert.match(p, /startsWith\("https:\/\/"\)/);
  assert.match(p, /static boolean isPrivateHost\(/);
  for (const needle of ["localhost", ".local", ".internal", ".lan", ".home.arpa"]) assert.ok(p.includes(needle), needle);
  assert.match(p, /\^\[a-z\]\{2,\}\$/, "the last part of the name must be real letters, so no IP address in any spelling (127.x, 10.x, 192.168.x, 169.254.x, decimal, hex) gets through");
  assert.match(p, /!host\.contains\("\."\)/, "a name with no dot is not a public site");
  assert.match(p, /host\.contains\(":"\)/, "IPv6 addresses are refused");
  assert.match(p, /@/, "an address with a user name in it is refused");
  assert.match(p, /isPrivateHost\(/);
  // pages that are already open cannot send the panel to such an address either
  assert.match(p, /isAllowedNavigation\(request\.uri\)\s*&&\s*!?isPrivateRequest\(request\.uri\)|isAllowedNavigation\(request\.uri\)\s*&&\s*isPublicRequest\(request\.uri\)/);
  const pl = code(plugin);
  assert.match(pl, /public void panelNavigate\(PluginCall call\)/); assert.match(pl, /isSafeNavigation\(/);
  assert.match(pl, /public void panelHistory\(PluginCall call\)/);
  for (const action of ["back", "forward", "reload"]) assert.match(pl, new RegExp(`"${action}"`), action);
});

test("while a page is loading the agent answers page_not_ready instead of reading the page that is going away", () => {
  const a = code(agent); const p = code(panel);
  assert.match(a, /LOADING_GRACE_MS\s*=\s*\d+/); assert.match(a, /void loading\(boolean/);
  assert.match(p, /agent\.loading\(true\)/); assert.match(p, /agent\.loading\(false\)/);
  assert.match(p, /onPageStart\(/); assert.match(p, /onPageStop\(/);
});

test("only real pictures are ever kept: the file's own first bytes decide, never the name or type the page claims", () => {
  const c = code(capture);
  for (const sig of ["0x89", "0x50", "0x4E", "0x47", "0xFF", "0xD8", "'R'", "'W'", "'E'", "'B'", "'P'", "'G'", "'I'", "'F'"]) assert.ok(c.includes(sig), sig);
  assert.match(c, /static String sniff\(/);
  assert.match(c, /MAX_BYTES\s*=\s*25L\s*\*\s*1024\s*\*\s*1024/); assert.match(c, /MAX_FILES\s*=\s*12/); assert.match(c, /MAX_TOTAL_BYTES\s*=/);
  assert.match(c, /if \(mime == null\) return null;/, "anything that is not a picture is refused");
});

test("saved pictures stay private to the app, under a random name, and can only be read back by that exact name", () => {
  const c = code(capture);
  assert.match(c, /getFilesDir\(\)/); assert.doesNotMatch(c, /getExternal|Environment\./, "never in shared storage");
  assert.match(c, /SecureRandom/); assert.match(c, /\[a-f0-9\]\{16\}/);
  assert.match(c, /static boolean isValidId\(/);
  assert.match(c, /if \(!isValidId\(id\)\) return null;/); assert.match(c, /void delete\(String id\)/); assert.match(c, /void clear\(\)/);
  const pl = code(plugin);
  assert.match(pl, /UltronBrowserCapture\.isValidId\(id\)/);
  assert.match(pl, /public void load\(\)/, "old pictures are cleared when the app starts");
});

test("the panel keeps a picture only when it is open and the page offered a download, never the other way round", () => {
  const p = code(panel);
  assert.match(p, /onExternalResponse\(GeckoSession s, WebResponse response\)/);
  assert.match(p, /if \(current != UltronBrowserPanel\.this \|\| session == null\) return;/);
  assert.match(p, /startsWith\("https:\/\/"\)/); assert.match(p, /startsWith\("blob:https:\/\/"\)/);
  assert.match(p, /new Thread\(/, "the file is read off the main thread");
  assert.match(p, /UltronBrowserCapture\.MAX_BYTES/);
  assert.match(code(plugin), /cap\.put\("id"/); assert.match(code(plugin), /notifyListeners\("fileCaptured"/);
  const keys = [...code(plugin).matchAll(/cap\.put\("(\w+)"/g)].map((m) => m[1]);
  for (const k of ["id", "mime", "size", "kind"]) assert.ok(keys.includes(k), k);
  assert.ok(!keys.includes("name"), "a page-chosen file name never reaches the web layer");
});

test("a screenshot of the panel is cropped to what the page script measured, and kept only if it is a sensible size", () => {
  const p = code(panel);
  assert.match(p, /capturePixels\(\)/); assert.match(p, /Bitmap\.createBitmap\(/); assert.match(p, /Bitmap\.CompressFormat\.PNG/);
  assert.match(p, /viewW/); assert.match(p, /Math\.max\(0,/); assert.match(p, /Math\.min\(/);
  assert.match(p, /panel_hidden/); assert.match(p, /too_small/);
});

test("a tap is a real touch on the browser view, only when it is on screen, and only inside the page", () => {
  const p = code(panel);
  assert.match(p, /static void tap\(double x, double y, double viewW, double viewH, InputReply reply\)/);
  assert.match(p, /dispatchTouchEvent\(/); assert.match(p, /MotionEvent\.obtain\(/); assert.match(p, /ACTION_DOWN/); assert.match(p, /ACTION_UP/);
  assert.match(p, /MIN_INPUT_SIZE\s*=\s*100/); assert.match(p, /getWidth\(\) < MIN_INPUT_SIZE/); assert.match(p, /panel_hidden/);
  assert.match(p, /x > viewW \|\| y > viewH/); assert.match(p, /bad_position/);
  assert.match(p, /x \* view\.getWidth\(\) \/ viewW/, "the page's pixels are scaled to the view's pixels");
});

test("typing goes through the keyboard connection like a person typing: limited length, no control characters, keyboard put away after", () => {
  const p = code(panel);
  assert.match(p, /static void type\(String raw, boolean clear, boolean enter, InputReply reply\)/);
  assert.match(p, /onCreateInputConnection\(new EditorInfo\(\)\)/); assert.match(p, /commitText\(/);
  assert.match(p, /MAX_TYPED\s*=\s*2000/); assert.match(p, /raw\.length\(\) > MAX_TYPED/);
  assert.match(p, /replaceAll\("\[\\\\p\{Cntrl\}\]", " "\)/, "control characters (including new lines) become spaces");
  assert.match(p, /KEYCODE_A/); assert.match(p, /META_CTRL_ON/); assert.match(p, /KEYCODE_DEL/); assert.match(p, /KEYCODE_ENTER/);
  assert.match(p, /hideSoftInputFromWindow\(/);
  assert.match(p, /isHighSurrogate\(/, "an emoji or rare letter is never cut in half");
  assert.match(p, /getWidth\(\) < MIN_INPUT_SIZE/);
});

test("the plugin passes taps and typing on only from the app's own screen, with its own checks first", () => {
  const pl = code(plugin);
  assert.match(pl, /public void panelTap\(PluginCall call\)/); assert.match(pl, /public void panelType\(PluginCall call\)/);
  assert.match(pl, /text\.length\(\) > 2000/); assert.match(pl, /UltronBrowserPanel\.tap\(/); assert.match(pl, /UltronBrowserPanel\.type\(/);
  assert.match(pl, /runOnUiThread/);
});
