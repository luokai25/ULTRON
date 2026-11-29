package app.ultron.mobile;

import android.content.Intent;
import android.os.Build;
import androidx.activity.result.ActivityResult;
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
 *
 * Nothing here returns cookies, passwords or page contents. The only thing that comes back is the last page's address (without
 * its query) and title, so the account list can show where the owner left off.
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

    private static String valueOrEmpty(String value) {
        return value == null ? "" : value;
    }
}
