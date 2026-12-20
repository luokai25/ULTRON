package app.ultron.mobile;

import android.app.Activity;
import android.graphics.Bitmap;
import android.content.Context;
import android.os.Handler;
import android.os.SystemClock;
import android.view.InputDevice;
import android.view.KeyEvent;
import android.view.MotionEvent;
import android.view.inputmethod.EditorInfo;
import android.view.inputmethod.InputConnection;
import android.view.inputmethod.InputMethodManager;
import android.os.Looper;
import android.util.DisplayMetrics;
import android.view.View;
import android.view.ViewGroup;
import android.widget.FrameLayout;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.List;
import org.json.JSONObject;
import org.mozilla.geckoview.AllowOrDeny;
import org.mozilla.geckoview.GeckoResult;
import org.mozilla.geckoview.GeckoRuntime;
import org.mozilla.geckoview.GeckoSession;
import org.mozilla.geckoview.GeckoSessionSettings;
import org.mozilla.geckoview.GeckoView;
import org.mozilla.geckoview.WebResponse;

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

    /** A picture was kept (a download the page offered, or a screenshot). */
    interface CaptureListener {
        void onCapture(UltronBrowserCapture.Meta meta);
    }

    /** Done: null when it worked, otherwise a short error code. */
    interface InputReply {
        void done(String error);
    }

    /** The view must be at least this big (in pixels) for a tap or typing to make sense; a folded-away panel is 1 pixel. */
    private static final int MIN_INPUT_SIZE = 100;
    static final int MAX_TYPED = 2000;

    interface ShotReply {
        void done(UltronBrowserCapture.Meta meta, String error);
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

        static boolean ok(double v) {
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
    private final CaptureListener captureListener;
    private final UltronBrowserCapture store;
    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private GeckoView geckoView;
    private GeckoSession session;
    private String currentUrl = "";
    private String currentTitle = "";

    private UltronBrowserPanel(Activity activity, View anchor, String accountId, PageListener listener, CaptureListener captureListener) {
        this.activity = activity;
        this.anchor = anchor;
        this.content = activity.findViewById(android.R.id.content);
        this.accountId = accountId;
        this.listener = listener;
        this.captureListener = captureListener;
        this.store = UltronBrowserCapture.shared(activity);
    }

    /** Opens the panel for an account, or just moves it if that account's panel is already open. */
    static void show(Activity activity, View anchor, String accountId, String url, Box box, PageListener listener, CaptureListener captureListener) {
        final String contextId = UltronBrowserRuntime.contextIdFor(accountId);
        if (!UltronBrowserRuntime.isWebUrl(url)) throw new IllegalArgumentException("Only web addresses can be opened.");
        if (!box.valid()) throw new IllegalArgumentException("Bad panel position.");
        if (current != null && current.accountId.equals(accountId)) {
            current.place(box);
            return;
        }
        hide();
        UltronBrowserPanel panel = new UltronBrowserPanel(activity, anchor, accountId, listener, captureListener);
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

    /**
     * A real touch on the browser view, the way a finger does it: a person's tap, not a click made by script. Pages that ignore script
     * clicks (many modern buttons and editors) react to this. (x, y) is in the page's own pixels; viewW and viewH are the page view's size.
     */
    static void tap(double x, double y, double viewW, double viewH, InputReply reply) {
        final UltronBrowserPanel panel = current;
        if (panel == null || panel.geckoView == null || panel.session == null) { reply.done("panel_hidden"); return; }
        final GeckoView view = panel.geckoView;
        if (view.getWidth() < MIN_INPUT_SIZE || view.getHeight() < MIN_INPUT_SIZE) { reply.done("panel_hidden"); return; }
        if (!Box.ok(x) || !Box.ok(y) || !Box.ok(viewW) || !Box.ok(viewH) || viewW < MIN_INPUT_SIZE || viewH < MIN_INPUT_SIZE || x > viewW || y > viewH) { reply.done("bad_position"); return; }
        final float px = (float) (x * view.getWidth() / viewW);
        final float py = (float) (y * view.getHeight() / viewH);
        view.requestFocus();
        final long downTime = SystemClock.uptimeMillis();
        MotionEvent down = MotionEvent.obtain(downTime, downTime, MotionEvent.ACTION_DOWN, px, py, 0);
        down.setSource(InputDevice.SOURCE_TOUCHSCREEN);
        view.dispatchTouchEvent(down);
        down.recycle();
        panel.mainHandler.postDelayed(() -> {
            MotionEvent up = MotionEvent.obtain(downTime, SystemClock.uptimeMillis(), MotionEvent.ACTION_UP, px, py, 0);
            up.setSource(InputDevice.SOURCE_TOUCHSCREEN);
            view.dispatchTouchEvent(up);
            up.recycle();
            panel.mainHandler.postDelayed(() -> reply.done(null), 80);
        }, 70);
    }

    /**
     * Types into the field that has focus through the keyboard connection, like a person typing (so a rich editor sees real input, not
     * text slipped in by script). `clear` first selects all and deletes; `enter` presses Enter at the end. The keyboard is put away after.
     */
    static void type(String raw, boolean clear, boolean enter, InputReply reply) {
        final UltronBrowserPanel panel = current;
        if (panel == null || panel.geckoView == null || panel.session == null) { reply.done("panel_hidden"); return; }
        final GeckoView view = panel.geckoView;
        if (view.getWidth() < MIN_INPUT_SIZE || view.getHeight() < MIN_INPUT_SIZE) { reply.done("panel_hidden"); return; }
        if (raw == null || raw.length() > MAX_TYPED) { reply.done("bad_text"); return; }
        final String text = raw.replaceAll("[\\p{Cntrl}]", " ");
        view.requestFocus();
        final InputConnection ic = view.onCreateInputConnection(new EditorInfo());
        if (ic == null) { reply.done("no_input"); return; }
        if (clear) {
            pressKey(view, KeyEvent.KEYCODE_A, KeyEvent.META_CTRL_ON);
            pressKey(view, KeyEvent.KEYCODE_DEL, 0);
        }
        typeFrom(panel, view, ic, text, 0, enter, reply);
    }

    private static void pressKey(GeckoView view, int code, int meta) {
        final long t = SystemClock.uptimeMillis();
        view.dispatchKeyEvent(new KeyEvent(t, t, KeyEvent.ACTION_DOWN, code, 0, meta));
        view.dispatchKeyEvent(new KeyEvent(t, t, KeyEvent.ACTION_UP, code, 0, meta));
    }

    /** Types in short pieces with a short pause, so the page keeps up. A piece never ends in the middle of a character. */
    private static void typeFrom(UltronBrowserPanel panel, GeckoView view, InputConnection ic, String text, int at, boolean enter, InputReply reply) {
        if (at < text.length()) {
            int end = Math.min(text.length(), at + 40);
            if (end < text.length() && Character.isHighSurrogate(text.charAt(end - 1))) end++;
            final int next = end;
            ic.commitText(text.substring(at, end), 1);
            panel.mainHandler.postDelayed(() -> typeFrom(panel, view, ic, text, next, enter, reply), 25);
            return;
        }
        if (enter) pressKey(view, KeyEvent.KEYCODE_ENTER, 0);
        try {
            InputMethodManager imm = (InputMethodManager) panel.activity.getSystemService(Context.INPUT_METHOD_SERVICE);
            if (imm != null) imm.hideSoftInputFromWindow(view.getWindowToken(), 0);
        } catch (RuntimeException ignored) {
            // the keyboard stays up; nothing else depends on it
        }
        panel.mainHandler.postDelayed(() -> reply.done(null), 120);
    }

    /**
     * Takes a picture of the part of the panel the page script measured (the big picture on screen). The page script gives its
     * position in the page's own pixels and the size of the page's view; the screenshot is scaled to match.
     */
    static void screenshot(double x, double y, double w, double h, double viewW, double viewH, ShotReply reply) {
        final UltronBrowserPanel panel = current;
        if (panel == null || panel.geckoView == null || panel.session == null) { reply.done(null, "panel_hidden"); return; }
        if (!Box.ok(x) || !Box.ok(y) || !Box.ok(w) || !Box.ok(h) || !Box.ok(viewW) || !Box.ok(viewH) || viewW < 100 || viewH < 100) { reply.done(null, "bad_crop"); return; }
        panel.geckoView.capturePixels().accept(
            bitmap -> {
                if (bitmap == null || current != panel) { reply.done(null, "capture_failed"); return; }
                final double k = bitmap.getWidth() / viewW;
                final int left = Math.max(0, (int) Math.round(x * k));
                final int top = Math.max(0, (int) Math.round(y * k));
                final int right = Math.min(bitmap.getWidth(), (int) Math.round((x + w) * k));
                final int bottom = Math.min(bitmap.getHeight(), (int) Math.round((y + h) * k));
                if (right - left < 80 || bottom - top < 80) { reply.done(null, "too_small"); return; }
                new Thread(() -> {
                    UltronBrowserCapture.Meta meta = null;
                    try {
                        Bitmap crop = Bitmap.createBitmap(bitmap, left, top, right - left, bottom - top);
                        ByteArrayOutputStream encoded = new ByteArrayOutputStream();
                        crop.compress(Bitmap.CompressFormat.PNG, 100, encoded);
                        meta = panel.store.save(encoded.toByteArray(), "screenshot");
                    } catch (RuntimeException failed) {
                        meta = null;
                    }
                    final UltronBrowserCapture.Meta kept = meta;
                    panel.mainHandler.post(() -> reply.done(kept, kept == null ? "capture_failed" : null));
                }, "ultron-screenshot").start();
            },
            failure -> reply.done(null, "capture_failed"));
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

        /**
         * A download the page offered (for example Flow's Download button). Only pictures are kept, only while the panel is open, and
         * the file is judged by its own bytes. Anything else is ignored: there are no other downloads.
         */
        @Override
        public void onExternalResponse(GeckoSession s, WebResponse response) {
            if (current != UltronBrowserPanel.this || session == null) return;
            final String uri = response.uri == null ? "" : response.uri;
            if (!(uri.startsWith("https://") || uri.startsWith("blob:https://") || uri.startsWith("data:image/"))) return;
            final InputStream body = response.body;
            if (body == null) return;
            new Thread(() -> {
                byte[] data = null;
                try {
                    data = UltronBrowserCapture.readLimited(body, UltronBrowserCapture.MAX_BYTES);
                } catch (IOException failed) {
                    data = null;
                } finally {
                    try { body.close(); } catch (IOException ignored) { /* nothing to close */ }
                }
                if (data == null) return;
                final UltronBrowserCapture.Meta meta = store.save(data, "download");
                if (meta == null) return;
                mainHandler.post(() -> {
                    if (current == UltronBrowserPanel.this && captureListener != null) captureListener.onCapture(meta);
                    else store.delete(meta.id);
                });
            }, "ultron-capture").start();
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
