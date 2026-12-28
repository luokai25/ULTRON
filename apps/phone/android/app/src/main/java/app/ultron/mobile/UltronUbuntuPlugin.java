package app.ultron.mobile;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.os.SystemClock;
import android.provider.MediaStore;
import android.provider.OpenableColumns;
import android.webkit.MimeTypeMap;

import androidx.activity.result.ActivityResult;
import androidx.core.content.FileProvider;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.util.HashMap;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;

import app.ultron.mobile.ubuntu.UbuntuEnvironment;
import app.ultron.mobile.ubuntu.UbuntuJobs;

/**
 * Ultron's Ubuntu, exposed to the app. Running a command or sending a file out of Ubuntu needs the owner's approval in a
 * native dialog. The owner may trust Ubuntu commands for 30 minutes; only that dialog can grant it, never the web layer.
 */
@CapacitorPlugin(name = "UltronUbuntu")
public final class UltronUbuntuPlugin extends Plugin {
    private static final long TRUST_MS = 30 * 60 * 1000L;
    private static final int MAX_WRITE_CHARS = 400_000;
    private static final long MAX_READ_BYTES = 64 * 1024;
    private static final long MAX_TRANSFER_BYTES = 512L * 1024 * 1024;

    // Shared across activity re-creation so running jobs are never orphaned.
    private static UbuntuEnvironment environment;
    private static UbuntuJobs jobs;
    private static volatile long trustedUntil;
    private static final AtomicInteger busy = new AtomicInteger();
    private static final AtomicBoolean approvalPending = new AtomicBoolean();
    private static final ExecutorService work = Executors.newCachedThreadPool();
    private static final AtomicBoolean installing = new AtomicBoolean();

    private interface Action { void run() throws Exception; }

    @Override public void load() {
        synchronized (UltronUbuntuPlugin.class) {
            if (environment != null) return;
            final Context context = getContext().getApplicationContext();
            environment = new UbuntuEnvironment(new File(context.getFilesDir(), "ultron-ubuntu"),
                new File(context.getApplicationInfo().nativeLibraryDir));
            jobs = new UbuntuJobs(environment, (job, running) -> {
                UltronUbuntuService.update(context, running + busy.get() > 0);
                if (!job.status().equals("running") && job.elapsedMs() > 20_000) {
                    UltronUbuntuService.notify(context, job.id.hashCode(), "Ubuntu job " + job.status().replace('_', ' '),
                        job.command.length() > 80 ? job.command.substring(0, 80) : job.command);
                }
            });
        }
        run(null, () -> environment.refreshFiles(scripts()));
    }

    private Map<String, byte[]> scripts() throws IOException {
        Map<String, byte[]> files = new HashMap<>();
        String[][] wanted = {{"ultron-setup", "usr/local/bin/ultron-setup"}, {"ultron-tool", "usr/local/bin/ultron-tool"}, {"GUIDE.md", "opt/ultron/GUIDE.md"}};
        for (String[] pair : wanted) {
            try (InputStream input = getContext().getAssets().open("ubuntu/" + pair[0])) {
                ByteArrayOutputStream output = new ByteArrayOutputStream();
                copy(input, output, 1024 * 1024);
                files.put(pair[1], output.toByteArray());
            }
        }
        return files;
    }

    /** Runs blocking work off the bridge thread and turns any failure into a rejected call. */
    private void run(PluginCall call, Action action) {
        work.execute(() -> {
            try {
                action.run();
            } catch (Exception error) {
                if (call != null) call.reject(error.getMessage() == null ? error.getClass().getSimpleName() : error.getMessage());
            }
        });
    }

    @PluginMethod
    public void getStatus(PluginCall call) {
        run(call, () -> {
            JSObject result = new JSObject();
            result.put("engineAvailable", environment.engineAvailable());
            result.put("installed", environment.isInstalled());
            result.put("installing", installing.get());
            result.put("toolkitReady", environment.toolkitReady());
            result.put("fullToolkitReady", environment.fullToolkitReady());
            result.put("version", UbuntuEnvironment.VERSION);
            result.put("runningJobs", jobs.running());
            result.put("trustMinutesLeft", Math.max(0, (trustedUntil - SystemClock.elapsedRealtime() + 59_999) / 60_000));
            result.put("freeBytes", getContext().getFilesDir().getUsableSpace());
            JSArray tools = new JSArray();
            // Ubuntu programs could replace these folders with links; the host must not follow them.
            File home = new File(environment.rootfs(), "root");
            File forge = new File(home, "tools");
            File[] entries = Files.isDirectory(home.toPath(), LinkOption.NOFOLLOW_LINKS)
                && Files.isDirectory(forge.toPath(), LinkOption.NOFOLLOW_LINKS) ? forge.listFiles() : null;
            if (entries != null) {
                java.util.Arrays.sort(entries);
                for (File entry : entries) {
                    File description = new File(entry, "description");
                    if (tools.length() >= 50 || !entry.getName().matches("[a-z][a-z0-9-]{1,39}")
                        || !Files.isDirectory(entry.toPath(), LinkOption.NOFOLLOW_LINKS)) continue;
                    String text = "";
                    if (Files.isRegularFile(description.toPath(), LinkOption.NOFOLLOW_LINKS) && description.length() < 2000) {
                        text = new String(Files.readAllBytes(description.toPath()), StandardCharsets.UTF_8).trim();
                    }
                    tools.put(entry.getName() + (text.isEmpty() ? "" : ": " + text));
                }
            }
            result.put("tools", tools);
            call.resolve(result);
        });
    }

    /** Started only from the Settings button, so the owner has already chosen to download. */
    @PluginMethod
    public void install(PluginCall call) {
        if (!installing.compareAndSet(false, true)) { call.reject("Ubuntu is already being installed."); return; }
        hold(1);
        work.execute(() -> {
            try {
                if (jobs.running() > 0) throw new IOException("Stop running Ubuntu jobs before reinstalling.");
                if (!environment.engineAvailable()) throw new IOException("This build does not include the Ubuntu engine for this processor.");
                environment.downloadAndInstall(Build.SUPPORTED_ABIS[0], scripts(), (phase, done, total) -> {
                    JSObject event = new JSObject();
                    event.put("phase", phase);
                    event.put("done", done);
                    event.put("total", total);
                    notifyListeners("ubuntuProgress", event);
                });
                call.resolve(new JSObject().put("installed", true));
            } catch (Exception error) {
                call.reject(error.getMessage() == null ? "Ubuntu could not be installed." : error.getMessage());
            } finally {
                installing.set(false);
                hold(-1);
            }
        });
    }

    private void hold(int delta) {
        int count = busy.addAndGet(delta);
        UltronUbuntuService.update(getContext().getApplicationContext(), count + jobs.running() > 0);
    }

    /** Installs the toolkit from the Settings button. Runs as a background job that can be followed and stopped. */
    @PluginMethod
    public void setup(PluginCall call) {
        String profile = "full".equals(call.getString("profile")) ? "full" : "core";
        run(call, () -> call.resolve(describe(jobs.start("ultron-setup " + profile, "/root", 2 * 60 * 60 * 1000L))));
    }

    @PluginMethod
    public void exec(PluginCall call) {
        String command = call.getString("command", "");
        boolean background = Boolean.TRUE.equals(call.getBoolean("background", false));
        String workdir = call.getString("workdir", "");
        int waitSeconds = Math.max(1, Math.min(540, call.getInt("waitSeconds", 120)));
        if (command == null || command.trim().isEmpty() || command.length() > 32_000) { call.reject("A command of at most 32,000 characters is required."); return; }
        approve(call, "Run in Ubuntu", command + (background ? "\n\n(keeps running in the background)" : ""), () -> {
            UbuntuJobs.Job job = jobs.start(command, workdir == null || workdir.isEmpty() ? null : UbuntuEnvironment.guestPath(workdir),
                (background ? 12 : 2) * 60 * 60 * 1000L);
            job.await(background ? 3000 : waitSeconds * 1000L);
            call.resolve(describe(job));
        });
    }

    @PluginMethod
    public void job(PluginCall call) {
        String id = call.getString("jobId", "");
        String action = call.getString("action", "status");
        run(call, () -> {
            UbuntuJobs.Job job = jobs.get(id);
            if (job == null) { call.resolve(new JSObject().put("found", false)); return; }
            if ("stop".equals(action)) { jobs.stop(id); job.await(8000); }
            if ("wait".equals(action)) job.await(120_000);
            call.resolve(describe(job));
        });
    }

    @PluginMethod
    public void listJobs(PluginCall call) {
        JSArray list = new JSArray();
        for (UbuntuJobs.Job job : jobs.list()) {
            JSObject item = describe(job);
            item.remove("output");
            list.put(item);
        }
        call.resolve(new JSObject().put("jobs", list));
    }

    @PluginMethod
    public void stopAll(PluginCall call) {
        run(call, () -> { jobs.stopAll(); call.resolve(); });
    }

    private static JSObject describe(UbuntuJobs.Job job) {
        JSObject result = new JSObject();
        result.put("approved", true);
        result.put("found", true);
        result.put("jobId", job.id);
        result.put("command", job.command.length() > 200 ? job.command.substring(0, 200) : job.command);
        result.put("status", job.status());
        result.put("exitCode", job.exitCode());
        result.put("elapsedMs", job.elapsedMs());
        result.put("output", job.output());
        return result;
    }

    // Writing and reading stay inside Ubuntu, so they need no dialog; running what was written does.
    @PluginMethod
    public void write(PluginCall call) {
        String path = call.getString("path");
        String content = call.getString("content");
        boolean append = Boolean.TRUE.equals(call.getBoolean("append", false));
        if (content == null || content.length() > MAX_WRITE_CHARS) { call.reject("Content of at most 400,000 characters is required."); return; }
        run(call, () -> {
            byte[] bytes = content.getBytes(StandardCharsets.UTF_8);
            jobs.writeFile(path, bytes, append);
            call.resolve(new JSObject().put("path", UbuntuEnvironment.guestPath(path)).put("bytes", bytes.length));
        });
    }

    @PluginMethod
    public void read(PluginCall call) {
        String path = call.getString("path");
        run(call, () -> {
            ByteArrayOutputStream output = new ByteArrayOutputStream();
            jobs.readFile(path, output, MAX_READ_BYTES);
            call.resolve(new JSObject().put("content", new String(output.toByteArray(), StandardCharsets.UTF_8)));
        });
    }

    // ---------------------------------------------------------------- phone

    /** Sends a file from Ubuntu to the phone: into Downloads, or to the share sheet. */
    @PluginMethod
    public void sendToPhone(PluginCall call) {
        String path = call.getString("path", "");
        boolean share = Boolean.TRUE.equals(call.getBoolean("share", false)) || Build.VERSION.SDK_INT < Build.VERSION_CODES.Q;
        final String guest;
        try { guest = UbuntuEnvironment.guestPath(path); }
        catch (IllegalArgumentException invalid) { call.reject(invalid.getMessage()); return; }
        approve(call, share ? "Share a file from Ubuntu" : "Save a file to Downloads", guest, () -> {
            String name = guest.substring(guest.lastIndexOf('/') + 1).replaceAll("[\\\\/:*?\"<>|\\p{Cntrl}]", "_");
            if (name.isEmpty() || name.equals(".") || name.equals("..")) throw new IOException("Choose a file, not a folder.");
            File folder = new File(getContext().getCacheDir(), "ubuntu-out");
            File[] previous = folder.listFiles();
            if (previous != null) for (File file : previous) file.delete();
            if (!folder.isDirectory() && !folder.mkdirs()) throw new IOException("Could not prepare the file.");
            File copy = new File(folder, name);
            // readFile lists folders, so refuse them explicitly before copying.
            UbuntuJobs.Job test = jobs.start("test -f " + quote(guest), "/root", 30_000);
            test.await(40_000);
            if (test.exitCode() != 0) throw new IOException("No such file: " + guest);
            long bytes;
            try (OutputStream output = new FileOutputStream(copy)) { bytes = jobs.readFile(guest, output, MAX_TRANSFER_BYTES); }
            String mime = mimeOf(name);
            JSObject result = new JSObject().put("approved", true).put("name", name).put("bytes", bytes);
            if (share) {
                Uri uri = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", copy);
                Intent send = new Intent(Intent.ACTION_SEND).setType(mime).putExtra(Intent.EXTRA_STREAM, uri)
                    .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                getActivity().startActivity(Intent.createChooser(send, "Share " + name));
                call.resolve(result.put("shared", true));
            } else {
                saveToDownloads(copy, name, mime);
                call.resolve(result.put("location", "Downloads/" + name));
            }
        });
    }

    private void saveToDownloads(File source, String name, String mime) throws IOException {
        ContentResolver resolver = getContext().getContentResolver();
        ContentValues values = new ContentValues();
        values.put(MediaStore.MediaColumns.DISPLAY_NAME, name);
        values.put(MediaStore.MediaColumns.MIME_TYPE, mime);
        values.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS);
        values.put(MediaStore.MediaColumns.IS_PENDING, 1);
        Uri uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
        if (uri == null) throw new IOException("Could not create the file in Downloads.");
        try (InputStream input = new FileInputStream(source); OutputStream output = resolver.openOutputStream(uri)) {
            if (output == null) throw new IOException("Could not open the file in Downloads.");
            copy(input, output, MAX_TRANSFER_BYTES);
        } catch (IOException error) {
            resolver.delete(uri, null, null);
            throw error;
        }
        ContentValues done = new ContentValues();
        done.put(MediaStore.MediaColumns.IS_PENDING, 0);
        resolver.update(uri, done, null, null);
    }

    /** The owner picks a file; it is copied to /root/inbox. */
    @PluginMethod
    public void importFromPhone(PluginCall call) {
        if (!environment.isInstalled()) { call.reject("Install Ubuntu in Settings first."); return; }
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType("*/*");
        startActivityForResult(call, intent, "handlePicked");
    }

    @ActivityCallback
    private void handlePicked(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result == null || result.getResultCode() != Activity.RESULT_OK || result.getData() == null || result.getData().getData() == null) {
            call.resolve(new JSObject().put("cancelled", true));
            return;
        }
        Uri uri = result.getData().getData();
        run(call, () -> {
            String name = "file";
            try (Cursor cursor = getContext().getContentResolver().query(uri, new String[]{OpenableColumns.DISPLAY_NAME}, null, null, null)) {
                if (cursor != null && cursor.moveToFirst() && cursor.getString(0) != null) name = cursor.getString(0);
            }
            name = name.replaceAll("[\\\\/\\p{Cntrl}]", "_");
            if (name.equals(".") || name.equals("..")) name = "file";
            try (InputStream input = getContext().getContentResolver().openInputStream(uri)) {
                if (input == null) throw new IOException("Could not open the file.");
                jobs.writeFile("/root/inbox/" + name, input, false);
            }
            call.resolve(new JSObject().put("path", "/root/inbox/" + name));
        });
    }

    /** Opens a web app that Ubuntu is serving, in the phone's browser. Local addresses only. */
    @PluginMethod
    public void openLocal(PluginCall call) {
        Uri uri = Uri.parse(call.getString("url", ""));
        String host = uri.getHost();
        if (!"http".equals(uri.getScheme()) || !("127.0.0.1".equals(host) || "localhost".equals(host))) {
            call.reject("Only http://127.0.0.1 addresses can be opened.");
            return;
        }
        getActivity().startActivity(new Intent(Intent.ACTION_VIEW, uri));
        call.resolve(new JSObject().put("opened", true));
    }

    @PluginMethod
    public void revokeTrust(PluginCall call) {
        trustedUntil = 0;
        call.resolve();
    }

    @PluginMethod
    public void reset(PluginCall call) {
        confirm(call, "Delete Ubuntu?", "This deletes Ubuntu and everything inside it, including files and tools Ultron made there.", "Delete", null, () -> {
            jobs.stopAll();
            trustedUntil = 0;
            environment.reset();
            call.resolve(new JSObject().put("approved", true));
        });
    }

    private void approve(PluginCall call, String title, String detail, Action action) {
        if (SystemClock.elapsedRealtime() < trustedUntil) { run(call, action); return; }
        confirm(call, title, detail + "\n\nUbuntu cannot see your other apps' data, but commands can use the network. "
            + "\"Trust 30 min\" allows further Ubuntu commands and file transfers without asking.", "Allow once", "Trust 30 min", action);
    }

    private void confirm(PluginCall call, String title, String message, String yes, String trust, Action action) {
        if (!approvalPending.compareAndSet(false, true)) { call.reject("Another approval is already waiting."); return; }
        getActivity().runOnUiThread(() -> {
            try {
                AlertDialog.Builder dialog = new AlertDialog.Builder(getActivity())
                    .setTitle(title)
                    .setMessage(message)
                    .setCancelable(false)
                    .setPositiveButton(yes, (d, which) -> { approvalPending.set(false); run(call, action); })
                    .setNegativeButton("Cancel", (d, which) -> {
                        approvalPending.set(false);
                        call.resolve(new JSObject().put("approved", false));
                    });
                if (trust != null) {
                    dialog.setNeutralButton(trust, (d, which) -> {
                        trustedUntil = SystemClock.elapsedRealtime() + TRUST_MS;
                        approvalPending.set(false);
                        run(call, action);
                    });
                }
                dialog.show();
            } catch (RuntimeException error) {
                approvalPending.set(false);
                call.reject("Could not ask for approval.");
            }
        });
    }

    private static String quote(String value) { return "'" + value.replace("'", "'\\''") + "'"; }

    private static String mimeOf(String name) {
        int dot = name.lastIndexOf('.');
        String type = dot < 0 ? null : MimeTypeMap.getSingleton().getMimeTypeFromExtension(name.substring(dot + 1).toLowerCase(java.util.Locale.ROOT));
        return type == null ? "application/octet-stream" : type;
    }

    private static void copy(InputStream input, OutputStream output, long limit) throws IOException {
        byte[] buffer = new byte[64 * 1024];
        long total = 0;
        int count;
        while ((count = input.read(buffer)) != -1) {
            total += count;
            if (total > limit) throw new IOException("The file is too large.");
            output.write(buffer, 0, count);
        }
    }
}
