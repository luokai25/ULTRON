package app.ultron.mobile;

import android.content.Intent;
import android.os.Build;
import androidx.activity.result.ActivityResult;
import android.util.Base64;
import org.json.JSONException;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Account browser sessions for the web layer.
 *
 *   isAvailable()                      whether this phone can run the browser engine
 *   open({ accountId, url, label })    opens the account's browser; resolves when the owner presses Done
 *   wipe({ accountId })                deletes that account's cookies and site data
 *   panelShow({ accountId, url, rect }) shows a small browser panel inside the main screen, over the placeholder at rect (CSS px)
 *   panelMove({ rect }) / panelHide()  moves it / closes the page completely
 *   panelNavigate({ url })             sends the panel's page to an ordinary public https address
 *   panelHistory({ action })           "back", "forward" or "reload" in the panel's page
 *   panelTap({ x, y, viewW, viewH })   a real touch on the panel's page at that spot (the page's own pixels)
 *   panelType({ text, clear?, enter? }) types into the focused field through the keyboard connection
 *   panelScreenshot({ crop })          takes a picture of the part of the panel the page script measured; resolves { id, mime, size, kind }
 *   captureRead({ id }) / captureDelete({ id })  hands a kept picture to the chat (base64) / forgets it
 *   event fileCaptured { id, mime, size, kind }  the page offered a download and it was a picture (kept in the app's private storage)
 *   agent({ command })                 runs one command from a fixed list on the panel's page and returns the page's answer
 *   event pageChanged { url, title }   the panel's page changed or finished loading (address without its query)
 *
 * Nothing here returns cookies or passwords. The full-screen browser returns only the last page's address (without its query)
 * and title. The panel's agent() answers are what the page-control extension reports (see assets/ultron-agent): protected fields
 * never carry a value. Only the app's own screen can call these methods.
 */
@CapacitorPlugin(name = "UltronBrowser")
public final class UltronBrowserPlugin extends Plugin {

    @PluginMethod
    public void isAvailable(PluginCall call) {
        boolean arm64 = false;
        for (String abi : Build.SUPPORTED_ABIS) {
            if ("arm64-v8a".equals(abi)) arm64 = true;
        }
        JSObject result = new JSObject();
        result.put("available", arm64);
        if (!arm64) result.put("reason", "The browser engine is built for 64-bit ARM phones.");
        call.resolve(result);
    }

    @PluginMethod
    public void open(PluginCall call) {
        String accountId = call.getString("accountId");
        String url = call.getString("url");
        String label = call.getString("label", "Account");
        try {
            UltronBrowserRuntime.contextIdFor(accountId);
        } catch (IllegalArgumentException invalid) {
            call.reject("That account id is not valid.");
            return;
        }
        if (!UltronBrowserRuntime.isWebUrl(url)) {
            call.reject("Only web addresses can be opened.");
            return;
        }
        Intent intent = new Intent(getContext(), UltronBrowserActivity.class);
        intent.putExtra(UltronBrowserActivity.EXTRA_ACCOUNT_ID, accountId);
        intent.putExtra(UltronBrowserActivity.EXTRA_URL, url);
        intent.putExtra(UltronBrowserActivity.EXTRA_LABEL, label);
        startActivityForResult(call, intent, "browserResult");
    }

    @ActivityCallback
    private void browserResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        Intent data = result.getData();
        JSObject out = new JSObject();
        out.put("url", data == null ? "" : valueOrEmpty(data.getStringExtra(UltronBrowserActivity.RESULT_URL)));
        out.put("title", data == null ? "" : valueOrEmpty(data.getStringExtra(UltronBrowserActivity.RESULT_TITLE)));
        call.resolve(out);
    }

    @PluginMethod
    public void wipe(PluginCall call) {
        final String contextId;
        try {
            contextId = UltronBrowserRuntime.contextIdFor(call.getString("accountId"));
        } catch (IllegalArgumentException invalid) {
            call.reject("That account id is not valid.");
            return;
        }
        // The engine must be used from the main thread.
        getActivity().runOnUiThread(() -> {
            try {
                UltronBrowserRuntime.get(getContext()).getStorageController().clearDataForSessionContext(contextId);
                call.resolve();
            } catch (RuntimeException failed) {
                call.reject("Could not clear this account's data.", failed);
            }
        });
    }

    @PluginMethod
    public void panelShow(PluginCall call) {
        final String accountId = call.getString("accountId");
        final String url = call.getString("url");
        final JSObject rect = call.getObject("rect");
        try {
            UltronBrowserRuntime.contextIdFor(accountId);
        } catch (IllegalArgumentException invalid) {
            call.reject("That account id is not valid.");
            return;
        }
        if (!UltronBrowserRuntime.isWebUrl(url)) {
            call.reject("Only web addresses can be opened.");
            return;
        }
        final UltronBrowserPanel.Box box = boxOf(rect);
        if (box == null || !box.valid()) {
            call.reject("The panel position is not valid.");
            return;
        }
        getActivity().runOnUiThread(() -> {
            try {
                UltronBrowserPanel.show(getActivity(), getBridge().getWebView(), accountId, url, box, (pageUrl, pageTitle) -> {
                    JSObject ev = new JSObject();
                    ev.put("url", pageUrl);
                    ev.put("title", pageTitle);
                    notifyListeners("pageChanged", ev);
                }, meta -> notifyListeners("fileCaptured", captureInfo(meta)));
                call.resolve();
            } catch (RuntimeException failed) {
                call.reject("Could not open the browser panel.", failed);
            }
        });
    }

    @PluginMethod
    public void panelMove(PluginCall call) {
        final UltronBrowserPanel.Box box = boxOf(call.getObject("rect"));
        if (box == null || !box.valid()) {
            call.reject("The panel position is not valid.");
            return;
        }
        getActivity().runOnUiThread(() -> {
            UltronBrowserPanel.move(box);
            call.resolve();
        });
    }

    @PluginMethod
    public void panelHide(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            UltronBrowserPanel.hide();
            call.resolve();
        });
    }

    @PluginMethod
    public void panelNavigate(PluginCall call) {
        final String url = call.getString("url");
        if (!UltronBrowserPanel.isSafeNavigation(url)) {
            call.reject("That address cannot be opened.");
            return;
        }
        getActivity().runOnUiThread(() -> {
            try {
                UltronBrowserPanel.navigate(url);
                call.resolve();
            } catch (RuntimeException failed) {
                call.reject("Could not open that address.");
            }
        });
    }

    @PluginMethod
    public void panelHistory(PluginCall call) {
        final String action = call.getString("action");
        if (!"back".equals(action) && !"forward".equals(action) && !"reload".equals(action)) {
            call.reject("Unknown action.");
            return;
        }
        getActivity().runOnUiThread(() -> {
            try {
                UltronBrowserPanel.history(action);
                call.resolve();
            } catch (RuntimeException failed) {
                call.reject("Could not do that.");
            }
        });
    }

    @Override
    public void load() {
        UltronBrowserCapture.shared(getContext()).clear();
    }

    @PluginMethod
    public void panelTap(PluginCall call) {
        final double x = call.getData().optDouble("x", Double.NaN);
        final double y = call.getData().optDouble("y", Double.NaN);
        final double viewW = call.getData().optDouble("viewW", Double.NaN);
        final double viewH = call.getData().optDouble("viewH", Double.NaN);
        getActivity().runOnUiThread(() -> UltronBrowserPanel.tap(x, y, viewW, viewH, error -> {
            if (error == null) call.resolve(); else call.reject(error);
        }));
    }

    @PluginMethod
    public void panelType(PluginCall call) {
        final String text = call.getString("text");
        if (text == null || text.length() > 2000) {
            call.reject("bad_text");
            return;
        }
        final boolean clear = Boolean.TRUE.equals(call.getBoolean("clear", false));
        final boolean enter = Boolean.TRUE.equals(call.getBoolean("enter", false));
        getActivity().runOnUiThread(() -> UltronBrowserPanel.type(text, clear, enter, error -> {
            if (error == null) call.resolve(); else call.reject(error);
        }));
    }

    @PluginMethod
    public void panelScreenshot(PluginCall call) {
        final JSObject crop = call.getObject("crop");
        if (crop == null) {
            call.reject("A crop is needed.");
            return;
        }
        final double x = crop.optDouble("x", Double.NaN);
        final double y = crop.optDouble("y", Double.NaN);
        final double width = crop.optDouble("width", Double.NaN);
        final double height = crop.optDouble("height", Double.NaN);
        final double viewW = crop.optDouble("viewW", Double.NaN);
        final double viewH = crop.optDouble("viewH", Double.NaN);
        getActivity().runOnUiThread(() -> UltronBrowserPanel.screenshot(x, y, width, height, viewW, viewH, (meta, error) -> {
            if (meta == null) call.reject(error == null ? "capture_failed" : error);
            else call.resolve(captureInfo(meta));
        }));
    }

    @PluginMethod
    public void captureRead(PluginCall call) {
        final String id = call.getString("id");
        if (!UltronBrowserCapture.isValidId(id)) {
            call.reject("That picture is not valid.");
            return;
        }
        new Thread(() -> {
            byte[] data = UltronBrowserCapture.shared(getContext()).read(id);
            if (data == null) {
                call.reject("That picture is no longer available.");
                return;
            }
            JSObject res = new JSObject();
            res.put("base64", Base64.encodeToString(data, Base64.NO_WRAP));
            res.put("mime", UltronBrowserCapture.sniff(data));
            call.resolve(res);
        }, "ultron-capture-read").start();
    }

    @PluginMethod
    public void captureDelete(PluginCall call) {
        final String id = call.getString("id");
        if (!UltronBrowserCapture.isValidId(id)) {
            call.reject("That picture is not valid.");
            return;
        }
        UltronBrowserCapture.shared(getContext()).delete(id);
        call.resolve();
    }

    /** What the web layer is told about a kept picture. A name chosen by a page is never passed on. */
    private static JSObject captureInfo(UltronBrowserCapture.Meta meta) {
        JSObject cap = new JSObject();
        cap.put("id", meta.id);
        cap.put("mime", meta.mime);
        cap.put("size", meta.size);
        cap.put("kind", meta.kind);
        return cap;
    }

    @PluginMethod
    public void agent(PluginCall call) {
        final JSObject command = call.getObject("command");
        if (command == null) {
            call.reject("A command is needed.");
            return;
        }
        getActivity().runOnUiThread(() -> UltronBrowserPanel.agent(command, reply -> {
            try {
                call.resolve(new JSObject(reply.toString()));
            } catch (JSONException unreadable) {
                call.reject("The page's answer could not be read.");
            }
        }));
    }

    private static UltronBrowserPanel.Box boxOf(JSObject rect) {
        if (rect == null) return null;
        return new UltronBrowserPanel.Box(rect.optDouble("x", Double.NaN), rect.optDouble("y", Double.NaN),
            rect.optDouble("width", Double.NaN), rect.optDouble("height", Double.NaN));
    }

    private static String valueOrEmpty(String value) {
        return value == null ? "" : value;
    }
}
