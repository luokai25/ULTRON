package app.ultron.mobile;

import android.os.Handler;
import android.os.Looper;
import java.util.Arrays;
import java.util.HashSet;
import java.util.Set;
import org.json.JSONException;
import org.json.JSONObject;
import org.mozilla.geckoview.GeckoResult;
import org.mozilla.geckoview.GeckoRuntime;
import org.mozilla.geckoview.GeckoSession;
import org.mozilla.geckoview.WebExtension;

/**
 * The link between the app and the page-control extension that is built into it (assets/ultron-agent).
 *
 * Only that one extension is ever loaded, from the app's own files. Its content script opens a named channel to the app; this
 * class accepts that channel only from our own extension's content script, on an ordinary web address, and cuts off anything
 * else. The script is injected into the top page only (all_frames is false in its manifest), so frames inside a page never get one. Commands go out one at a time from a FIXED list, each rebuilt from known fields only, each with a time limit, and only
 * while the browser panel is on screen. Replies are handed straight back to the caller; nothing is stored or logged here.
 *
 * Everything runs on the main thread.
 */
final class UltronBrowserAgent {
    static final String EXTENSION_ID = "page-agent@ultron.app";
    static final String NATIVE_APP = "ultronagent";
    /** Longer than the longest wait the extension allows (10 s), but not open-ended. */
    static final long AGENT_TIMEOUT_MS = 15000L;
    /** A page that has not finished loading after this long is read anyway (some pages never stop loading). */
    static final long LOADING_GRACE_MS = 12000L;
    private static final Set<String> COMMANDS = new HashSet<>(Arrays.asList("snapshot", "click", "type", "select", "scroll", "wait", "read", "find", "box", "where"));

    interface Reply {
        void done(JSONObject result);
    }

    private static GeckoResult<WebExtension> extension;

    private final Handler main = new Handler(Looper.getMainLooper());
    private WebExtension.Port port;
    private boolean visible = false;
    private long loadingSince = 0L;
    private int nextId = 1;
    private int pendingId = 0;
    private Reply pendingReply;
    private Runnable pendingTimeout;

    /** The built-in extension, loaded once per engine. A failed load is forgotten so the next attempt can try again. */
    static synchronized GeckoResult<WebExtension> ensure(GeckoRuntime runtime) {
        if (extension == null) {
            GeckoResult<WebExtension> loading = runtime.getWebExtensionController().ensureBuiltIn(
                "resource://android/assets/ultron-agent/", "page-agent@ultron.app");
            extension = loading;
            loading.accept(null, failure -> forget(loading));
        }
        return extension;
    }

    private static synchronized void forget(GeckoResult<WebExtension> failed) {
        if (extension == failed) extension = null;
    }

    /** Listen for the extension's channel in this session. Must be set before the page loads. */
    void attachTo(GeckoSession session, WebExtension ext) {
        session.getWebExtensionController().setMessageDelegate(ext, new Messages(), NATIVE_APP);
    }

    /** A page is loading (or about to): the page that is going away must not be read as if it were the new one. */
    void loading(boolean on) {
        loadingSince = on ? System.currentTimeMillis() : 0L;
    }

    private boolean isLoading() {
        return loadingSince != 0L && System.currentTimeMillis() - loadingSince < LOADING_GRACE_MS;
    }

    void setVisible(boolean on) {
        visible = on;
        if (!on) reset("panel_hidden");
    }

    /** The panel is going away: answer anything still waiting and drop the channel. */
    void reset(String error) {
        finish(failure(error));
        if (port != null) {
            WebExtension.Port old = port;
            port = null;
            old.disconnect();
        }
    }

    /** Runs one command. The reply always comes back exactly once. */
    void run(JSONObject raw, Reply reply) {
        if (!visible) { reply.done(failure("panel_hidden")); return; }
        if (pendingReply != null) { reply.done(failure("busy")); return; }
        if (port == null || isLoading()) { reply.done(failure("page_not_ready")); return; }
        JSONObject command = buildCommand(raw);
        if (command == null) { reply.done(failure("bad_command")); return; }
        final int id = nextId++;
        JSONObject envelope = new JSONObject();
        try {
            envelope.put("id", id);
            envelope.put("command", command);
        } catch (JSONException impossible) {
            reply.done(failure("bad_command"));
            return;
        }
        pendingId = id;
        pendingReply = reply;
        pendingTimeout = () -> { if (pendingId == id) finish(failure("timeout")); };
        main.postDelayed(pendingTimeout, AGENT_TIMEOUT_MS);
        port.postMessage(envelope);
    }

    /** Only known fields of the right kind and size get through; anything else is dropped or refuses the whole command. */
    static JSONObject buildCommand(JSONObject in) {
        if (in == null) return null;
        String cmd = in.optString("cmd", "");
        if (!COMMANDS.contains(cmd)) return null;
        JSONObject out = new JSONObject();
        try {
            out.put("cmd", cmd);
            if (in.has("id")) {
                String id = in.optString("id", "");
                if (!id.matches("^e\\d{1,9}$")) return null;
                out.put("id", id);
            }
            if (in.has("text")) {
                String text = in.optString("text", null);
                if (text == null || text.length() > 2000) return null;
                out.put("text", text);
            }
            if (in.has("value")) {
                String value = in.optString("value", null);
                if (value == null || value.length() > 200) return null;
                out.put("value", value);
            }
            if (in.has("submit")) out.put("submit", in.optBoolean("submit", false));
            if (in.has("to")) {
                String to = in.optString("to", "");
                if (!"top".equals(to) && !"bottom".equals(to)) return null;
                out.put("to", to);
            }
            if (in.has("by")) {
                double by = in.optDouble("by", Double.NaN);
                if (Double.isNaN(by) || Double.isInfinite(by)) return null;
                out.put("by", Math.max(-5000d, Math.min(5000d, by)));
            }
            if (in.has("offset")) {
                double offset = in.optDouble("offset", Double.NaN);
                if (Double.isNaN(offset) || Double.isInfinite(offset) || offset < 0d || offset > 80000d) return null;
                out.put("offset", (int) offset);
            }
            if (in.has("ms")) {
                double ms = in.optDouble("ms", Double.NaN);
                if (Double.isNaN(ms) || Double.isInfinite(ms)) return null;
                out.put("ms", Math.max(0d, Math.min(10000d, ms)));
            }
        } catch (JSONException impossible) {
            return null;
        }
        return out;
    }

    static JSONObject failure(String error) {
        JSONObject o = new JSONObject();
        try {
            o.put("ok", false);
            o.put("error", error);
        } catch (JSONException impossible) {
            // keys and values are plain strings
        }
        return o;
    }

    private void finish(JSONObject result) {
        Reply reply = pendingReply;
        if (reply == null) return;
        pendingReply = null;
        pendingId = 0;
        if (pendingTimeout != null) main.removeCallbacks(pendingTimeout);
        pendingTimeout = null;
        reply.done(result);
    }

    /** One-off messages from pages are ignored; channels are accepted only from our own content script. */
    private final class Messages implements WebExtension.MessageDelegate {
        @Override
        public GeckoResult<Object> onMessage(String nativeApp, Object message, WebExtension.MessageSender sender) {
            return null;
        }

        @Override
        public void onConnect(WebExtension.Port incoming) {
            WebExtension.MessageSender sender = incoming.sender;
            boolean ours = sender != null
                && sender.webExtension != null
                && EXTENSION_ID.equals(sender.webExtension.id)
                && sender.environmentType == WebExtension.MessageSender.ENV_TYPE_CONTENT_SCRIPT
                && UltronBrowserRuntime.isWebUrl(sender.url);
            if (!ours || !visible) {
                incoming.disconnect();
                return;
            }
            if (port != null) {
                finish(failure("page_changed"));
            }
            port = incoming;
            incoming.setDelegate(new Ports());
        }
    }

    private final class Ports implements WebExtension.PortDelegate {
        @Override
        public void onPortMessage(Object message, WebExtension.Port from) {
            if (from != port || !(message instanceof JSONObject)) return;
            JSONObject m = (JSONObject) message;
            JSONObject result = m.optJSONObject("result");
            if (result != null && m.optInt("id", -1) == pendingId) finish(result);
        }

        @Override
        public void onDisconnect(WebExtension.Port from) {
            if (from != port) return;
            port = null;
            finish(failure("page_changed"));
        }
    }
}
