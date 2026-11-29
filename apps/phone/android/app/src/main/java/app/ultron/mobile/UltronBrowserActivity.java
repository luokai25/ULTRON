package app.ultron.mobile;

import android.app.Activity;
import android.content.Intent;
import android.graphics.Color;
import android.graphics.Typeface;
import android.net.Uri;
import android.os.Bundle;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;
import android.widget.Toast;
import java.util.List;
import org.mozilla.geckoview.AllowOrDeny;
import org.mozilla.geckoview.GeckoResult;
import org.mozilla.geckoview.GeckoRuntime;
import org.mozilla.geckoview.GeckoSession;
import org.mozilla.geckoview.GeckoSessionSettings;
import org.mozilla.geckoview.GeckoView;

/**
 * A full-screen browser for one account. The owner signs in and browses here himself; the app never reads passwords, cookies,
 * form contents or page text in this milestone, and the page has no way to call into the app.
 *
 * Deliberately not offered yet: downloads, camera, microphone and location (every request is denied), pop-up windows (they load in
 * this same view), and any address bar. Page dialogs and drop-down menus are not drawn either; see docs/ULTRON-BROWSER.md.
 */
public final class UltronBrowserActivity extends Activity {
    static final String EXTRA_ACCOUNT_ID = "accountId";
    static final String EXTRA_LABEL = "label";
    static final String EXTRA_URL = "url";
    static final String RESULT_URL = "url";
    static final String RESULT_TITLE = "title";

    private GeckoView geckoView;
    private GeckoSession session;
    private TextView addressView;
    private TextView titleView;
    private ProgressBar progressBar;
    private Button backButton;
    private String currentUrl = "";
    private String currentTitle = "";
    private boolean canGoBack = false;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        final String accountId = getIntent().getStringExtra(EXTRA_ACCOUNT_ID);
        final String startUrl = getIntent().getStringExtra(EXTRA_URL);
        final String label = getIntent().getStringExtra(EXTRA_LABEL);
        final String contextId;
        try {
            contextId = UltronBrowserRuntime.contextIdFor(accountId);
        } catch (IllegalArgumentException invalid) {
            finish();
            return;
        }
        if (!UltronBrowserRuntime.isWebUrl(startUrl)) {
            finish();
            return;
        }
        currentUrl = startUrl;
        setContentView(buildLayout(label == null || label.trim().isEmpty() ? "Account" : label.trim()));

        GeckoRuntime runtime = UltronBrowserRuntime.get(this);
        GeckoSessionSettings settings = new GeckoSessionSettings.Builder()
            .contextId(contextId)
            .usePrivateMode(false)
            .build();
        session = new GeckoSession(settings);
        session.setNavigationDelegate(new Navigation());
        session.setContentDelegate(new Content());
        session.setProgressDelegate(new Progress());
        session.setPermissionDelegate(new DenyEverything());
        session.open(runtime);
        geckoView.setSession(session);
        session.loadUri(startUrl);
    }

    private View buildLayout(String label) {
        final int pad = dp(10);
        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(Color.parseColor("#14171c"));

        LinearLayout bar = new LinearLayout(this);
        bar.setOrientation(LinearLayout.HORIZONTAL);
        bar.setGravity(Gravity.CENTER_VERTICAL);
        bar.setPadding(pad, pad, pad, pad);

        backButton = barButton("Back");
        backButton.setEnabled(false);
        backButton.setOnClickListener(v -> { if (session != null && canGoBack) session.goBack(); });
        Button reload = barButton("Reload");
        reload.setOnClickListener(v -> { if (session != null) session.reload(); });

        LinearLayout labels = new LinearLayout(this);
        labels.setOrientation(LinearLayout.VERTICAL);
        labels.setPadding(dp(10), 0, dp(10), 0);
        titleView = new TextView(this);
        titleView.setText(label);
        titleView.setTextColor(Color.parseColor("#f2f4f8"));
        titleView.setTypeface(Typeface.DEFAULT_BOLD);
        titleView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14);
        titleView.setSingleLine(true);
        addressView = new TextView(this);
        addressView.setTextColor(Color.parseColor("#98a2b1"));
        addressView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
        addressView.setSingleLine(true);
        labels.addView(titleView);
        labels.addView(addressView);

        Button done = barButton("Done");
        done.setOnClickListener(v -> finishWithResult());

        bar.addView(backButton);
        bar.addView(reload);
        bar.addView(labels, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
        bar.addView(done);
        root.addView(bar);

        progressBar = new ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal);
        progressBar.setMax(100);
        progressBar.setVisibility(View.INVISIBLE);
        root.addView(progressBar, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(3)));

        geckoView = new GeckoView(this);
        root.addView(geckoView, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f));
        return root;
    }

    private Button barButton(String text) {
        Button b = new Button(this);
        b.setText(text);
        b.setAllCaps(false);
        b.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
        b.setMinHeight(0);
        b.setMinimumHeight(0);
        b.setMinWidth(0);
        b.setMinimumWidth(0);
        b.setPadding(dp(12), dp(6), dp(12), dp(6));
        return b;
    }

    private int dp(int value) {
        return Math.round(TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, value, getResources().getDisplayMetrics()));
    }

    private void finishWithResult() {
        Intent result = new Intent();
        result.putExtra(RESULT_URL, UltronBrowserRuntime.addressOnly(currentUrl));
        result.putExtra(RESULT_TITLE, currentTitle == null ? "" : currentTitle);
        setResult(RESULT_OK, result);
        finish();
    }

    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        if (session != null && canGoBack) {
            session.goBack();
        } else {
            finishWithResult();
        }
    }

    @Override
    protected void onDestroy() {
        if (geckoView != null) geckoView.releaseSession();
        if (session != null) session.close();
        super.onDestroy();
    }

    private void showAddress(String url) {
        if (url == null) return;
        currentUrl = url;
        String host = Uri.parse(url).getHost();
        boolean secure = url.toLowerCase(java.util.Locale.ROOT).startsWith("https://");
        addressView.setText((secure ? "\uD83D\uDD12 " : "Not secure  ") + (host == null ? "" : host));
    }

    /** Which pages may load, and what to do with new windows. */
    private final class Navigation implements GeckoSession.NavigationDelegate {
        @Override
        public void onLocationChange(GeckoSession s, String url, List<GeckoSession.PermissionDelegate.ContentPermission> perms, Boolean hasUserGesture) {
            showAddress(url);
        }

        @Override
        public void onCanGoBack(GeckoSession s, boolean can) {
            canGoBack = can;
            if (backButton != null) backButton.setEnabled(can);
        }

        @Override
        public GeckoResult<AllowOrDeny> onLoadRequest(GeckoSession s, LoadRequest request) {
            return GeckoResult.fromValue(UltronBrowserRuntime.isAllowedNavigation(request.uri) ? AllowOrDeny.ALLOW : AllowOrDeny.DENY);
        }

        /** window.open and target=_blank load in this same view, so there is only ever one page on screen. */
        @Override
        public GeckoResult<GeckoSession> onNewSession(GeckoSession s, String uri) {
            if (UltronBrowserRuntime.isWebUrl(uri) && session != null) session.loadUri(uri);
            return GeckoResult.fromValue(null);
        }
    }

    private final class Content implements GeckoSession.ContentDelegate {
        @Override
        public void onTitleChange(GeckoSession s, String title) {
            currentTitle = title == null ? "" : title;
        }

        @Override
        public void onCloseRequest(GeckoSession s) {
            finishWithResult();
        }

        @Override
        public void onCrash(GeckoSession s) {
            Toast.makeText(UltronBrowserActivity.this, "The browser stopped unexpectedly. Open the account again.", Toast.LENGTH_LONG).show();
            setResult(RESULT_CANCELED);
            finish();
        }

        @Override
        public void onKill(GeckoSession s) {
            Toast.makeText(UltronBrowserActivity.this, "Android closed the browser to free memory. Open the account again.", Toast.LENGTH_LONG).show();
            setResult(RESULT_CANCELED);
            finish();
        }
    }

    private final class Progress implements GeckoSession.ProgressDelegate {
        @Override
        public void onPageStart(GeckoSession s, String url) {
            progressBar.setProgress(0);
            progressBar.setVisibility(View.VISIBLE);
        }

        @Override
        public void onProgressChange(GeckoSession s, int progress) {
            progressBar.setProgress(progress);
        }

        @Override
        public void onPageStop(GeckoSession s, boolean success) {
            progressBar.setVisibility(View.INVISIBLE);
        }
    }

    /** No page may use the camera, microphone, location, notifications or any other permission in this milestone. */
    private static final class DenyEverything implements GeckoSession.PermissionDelegate {
        @Override
        public void onAndroidPermissionsRequest(GeckoSession s, String[] permissions, Callback callback) {
            callback.reject();
        }

        @Override
        public GeckoResult<Integer> onContentPermissionRequest(GeckoSession s, ContentPermission perm) {
            return GeckoResult.fromValue(Integer.valueOf(ContentPermission.VALUE_DENY));
        }

        @Override
        public void onMediaPermissionRequest(GeckoSession s, String uri, MediaSource[] video, MediaSource[] audio, MediaCallback callback) {
            callback.reject();
        }
    }
}
