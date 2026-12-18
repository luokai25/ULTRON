package app.ultron.mobile;

import android.app.Activity;
import android.util.DisplayMetrics;
import android.view.View;
import android.view.ViewGroup;
import android.widget.FrameLayout;
import java.util.List;
import org.json.JSONObject;
import org.mozilla.geckoview.AllowOrDeny;
import org.mozilla.geckoview.GeckoResult;
import org.mozilla.geckoview.GeckoRuntime;
import org.mozilla.geckoview.GeckoSession;
import org.mozilla.geckoview.GeckoSessionSettings;
import org.mozilla.geckoview.GeckoView;

/**
 * A small browser panel drawn INSIDE the main window, over a placeholder the web layer positions. It is not another screen: the
 * chat's web view stops while another screen is in front, which would stall Ultron while it works.
 *
 * It follows every rule of the full-screen browser: ordinary web addresses only, every permission denied, pop-ups load in the
 * same view, no downloads, and one isolated context per account. Hiding the panel closes the page completely, so nothing runs
 * out of sight. Only the address (without its query) and the title leave this class.
 *
 * Everything runs on the main thread.
 */
final class UltronBrowserPanel {
    interface PageListener {
        void onPage(String url, String title);
    }

    /** Where the web layer's placeholder is, in the web layer's own pixels (CSS px). */
    static final class Box {
        final double x, y, width, height;

        Box(double x, double y, double width, double height) {
            this.x = x; this.y = y; this.width = width; this.height = height;
        }

        boolean valid() {
            return ok(x) && ok(y) && ok(width) && ok(height) && width >= 1 && height >= 1;
        }

        private static boolean ok(double v) {
            return !Double.isNaN(v) && !Double.isInfinite(v) && v >= 0 && v <= 10000;
        }
    }

    private static UltronBrowserPanel current;

    private final Activity activity;
    private final View anchor;
    private final ViewGroup content;
    private final String accountId;
    private final UltronBrowserAgent agent = new UltronBrowserAgent();
    private final PageListener listener;
    private GeckoView geckoView;
    private GeckoSession session;
    private String currentUrl = "";
    private String currentTitle = "";

    private UltronBrowserPanel(Activity activity, View anchor, String accountId, PageListener listener) {
        this.activity = activity;
        this.anchor = anchor;
        this.content = activity.findViewById(android.R.id.content);
        this.accountId = accountId;
        this.listener = listener;
    }

    /** Opens the panel for an account, or just moves it if that account's panel is already open. */
    static void show(Activity activity, View anchor, String accountId, String url, Box box, PageListener listener) {
        final String contextId = UltronBrowserRuntime.contextIdFor(accountId);
        if (!UltronBrowserRuntime.isWebUrl(url)) throw new IllegalArgumentException("Only web addresses can be opened.");
        if (!box.valid()) throw new IllegalArgumentException("Bad panel position.");
        if (current != null && current.accountId.equals(accountId)) {
            current.place(box);
            return;
        }
        hide();
        UltronBrowserPanel panel = new UltronBrowserPanel(activity, anchor, accountId, listener);
        current = panel;
        panel.open(contextId, url, box);
    }

    static void move(Box box) {
        if (current != null && box.valid()) current.place(box);
    }

    /** Closes the page for good. The account's cookies stay; only the open page goes. */
    static void hide() {
        UltronBrowserPanel panel = current;
        current = null;
        if (panel != null) panel.close();
    }

    /** Only ordinary public https addresses: no other schemes, no user names in the address, nothing on the phone's own network. */
    static boolean isSafeNavigation(String url) {
        if (url == null || url.length() > 2000 || !url.startsWith("https://") || !UltronBrowserRuntime.isWebUrl(url)) return false;
        String rest = url.substring("https://".length());
        int end = rest.length();
        for (char stop : new char[] {'/', '?', '#'}) {
            int at = rest.indexOf(stop);
            if (at >= 0 && at < end) end = at;
        }
        String authority = rest.substring(0, end);
        if (authority.contains("@")) return false;
        String host = authority;
        int colon = host.lastIndexOf(':');
        if (colon >= 0) host = host.substring(0, colon);
        return !isPrivateHost(host);
    }

    /** Names that only make sense on the phone's own network (or that are not a normal public site name at all). */
    static boolean isPrivateHost(String rawHost) {
        if (rawHost == null) return true;
        String host = rawHost.toLowerCase(java.util.Locale.ROOT);
        if (host.isEmpty() || host.startsWith("[") || host.contains(":")) return true;
        if (!host.matches("^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$") || host.contains("..")) return true;
        if (!host.contains(".")) return true;
        if (host.equals("localhost") || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal") || host.endsWith(".lan") || host.endsWith(".home.arpa")) return true;
        String[] labels = host.split("\\.");
        String last = labels[labels.length - 1];
        if (!last.matches("^[a-z]{2,}$|^xn--[a-z0-9-]+$")) return true; // numbers, hex and the like: an address, not a name
        return false;
    }

    private static boolean isPublicRequest(String uri) {
        if (uri == null) return false;
        if (uri.startsWith("about:")) return true;
        try {
            java.net.URI parsed = new java.net.URI(uri);
            return !isPrivateHost(parsed.getHost());
        } catch (java.net.URISyntaxException bad) {
            return false;
        }
    }

    /** Sends the open page to an address the web layer chose. */
    static void navigate(String url) {
        UltronBrowserPanel panel = current;
        if (panel == null || panel.session == null) throw new IllegalStateException("The browser panel is not open.");
        if (!isSafeNavigation(url)) throw new IllegalArgumentException("That address cannot be opened.");
        panel.agent.loading(true);
        panel.session.loadUri(url);
    }

    static void history(String action) {
        UltronBrowserPanel panel = current;
        if (panel == null || panel.session == null) throw new IllegalStateException("The browser panel is not open.");
        panel.agent.loading(true);
        if ("back".equals(action)) panel.session.goBack();
        else if ("forward".equals(action)) panel.session.goForward();
        else if ("reload".equals(action)) panel.session.reload();
        else { panel.agent.loading(false); throw new IllegalArgumentException("Unknown history action."); }
    }

    static void agent(JSONObject command, UltronBrowserAgent.Reply reply) {
        UltronBrowserPanel panel = current;
        if (panel == null) { reply.done(UltronBrowserAgent.failure("panel_hidden")); return; }
        panel.agent.run(command, reply);
    }

    private void open(String contextId, String url, Box box) {
        GeckoRuntime runtime = UltronBrowserRuntime.get(activity);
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
        geckoView = new GeckoView(activity);
        geckoView.setSession(session);
        content.addView(geckoView, new FrameLayout.LayoutParams(1, 1));
        place(box);
        agent.setVisible(true);
        final UltronBrowserPanel self = this;
        // The extension's channel must be listening before the page loads, so the page is loaded once the extension is ready.
        UltronBrowserAgent.ensure(runtime).accept(
            ext -> {
                if (current == self && session != null) {
                    agent.attachTo(session, ext);
                    session.loadUri(url);
                }
            },
            failure -> {
                // Without the extension the page can still be used by the owner; the agent just reports that it is not ready.
                if (current == self && session != null) session.loadUri(url);
            });
    }

    private void place(Box box) {
        if (geckoView == null) return;
        DisplayMetrics metrics = activity.getResources().getDisplayMetrics();
        int[] a = new int[2];
        int[] c = new int[2];
        anchor.getLocationOnScreen(a);
        content.getLocationOnScreen(c);
        FrameLayout.LayoutParams params = new FrameLayout.LayoutParams(
            Math.max(1, Math.round((float) (box.width * metrics.density))),
            Math.max(1, Math.round((float) (box.height * metrics.density))));
        params.leftMargin = a[0] - c[0] + Math.round((float) (box.x * metrics.density));
        params.topMargin = a[1] - c[1] + Math.round((float) (box.y * metrics.density));
        geckoView.setLayoutParams(params);
    }

    private void close() {
        agent.setVisible(false);
        if (geckoView != null) {
            geckoView.releaseSession();
            content.removeView(geckoView);
            geckoView = null;
        }
        if (session != null) {
            session.close();
            session = null;
        }
    }

    private void tell() {
        if (listener != null) listener.onPage(UltronBrowserRuntime.addressOnly(currentUrl), currentTitle == null ? "" : currentTitle);
    }

    private final class Navigation implements GeckoSession.NavigationDelegate {
        @Override
        public void onLocationChange(GeckoSession s, String url, List<GeckoSession.PermissionDelegate.ContentPermission> perms, Boolean hasUserGesture) {
            if (url == null) return;
            currentUrl = url;
            tell();
        }

        @Override
        public GeckoResult<AllowOrDeny> onLoadRequest(GeckoSession s, LoadRequest request) {
            return GeckoResult.fromValue(UltronBrowserRuntime.isAllowedNavigation(request.uri) && isPublicRequest(request.uri) ? AllowOrDeny.ALLOW : AllowOrDeny.DENY);
        }

        /** window.open and target=_blank load in this same view, so there is only ever one page in the panel. */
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
            tell();
        }

        @Override
        public void onCloseRequest(GeckoSession s) {
            gone();
        }

        @Override
        public void onCrash(GeckoSession s) {
            gone();
        }

        @Override
        public void onKill(GeckoSession s) {
            gone();
        }

        /** The page closed or the engine died: close the panel and tell the web layer there is no page any more. */
        private void gone() {
            if (current == UltronBrowserPanel.this) current = null;
            currentUrl = "";
            currentTitle = "";
            close();
            tell();
        }
    }

    private final class Progress implements GeckoSession.ProgressDelegate {
        @Override
        public void onPageStart(GeckoSession s, String url) {
            agent.loading(true);
        }

        @Override
        public void onPageStop(GeckoSession s, boolean success) {
            agent.loading(false);
            tell();
        }
    }

    /** No page may use the camera, microphone, location, notifications or any other permission. */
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
