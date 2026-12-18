package app.ultron.mobile;

import android.content.Intent;
import android.os.Build;
import androidx.activity.result.ActivityResult;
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
                });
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
