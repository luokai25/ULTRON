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
import app.ultron.mobile.ubuntu.UbuntuSkills;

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
    private static volatile int installPercent;
    private static volatile String installError;
    private static volatile UbuntuAssets.Image image;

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
        image = UbuntuAssets.image(getContext().getAssets(), Build.SUPPORTED_ABIS[0]);
        work.execute(() -> {
            try {
                environment.refreshFiles(UbuntuAssets.files(getContext().getAssets()));
            } catch (IOException ignored) { /* the next install writes them again */ }
            // Built in: set up on first start. A download-era install without the toolkit is upgraded, keeping /root.
            boolean wanted = !environment.isInstalled() || (!environment.toolkitReady() && environment.imageId().isEmpty());
            if (image != null && environment.engineAvailable() && wanted && installing.compareAndSet(false, true)) {
                try { unpack(); } catch (Exception error) { installError = error.getMessage(); }
            }
        });
    }

    /** Installs from the APK when the image is built in, otherwise downloads Ubuntu Base. Releases the install lock. */
    private void unpack() throws Exception {
        hold(1);
        installError = null;
        try {
            if (jobs.running() > 0) throw new IOException("Stop running Ubuntu jobs before reinstalling.");
            if (!environment.engineAvailable()) throw new IOException("This build does not include the Ubuntu engine for this processor.");
            Map<String, byte[]> files = UbuntuAssets.files(getContext().getAssets());
            UbuntuEnvironment.Progress progress = (phase, done, total) -> {
                installPercent = total > 0 ? (int) Math.min(99, done * 100 / total) : 0;
                JSObject event = new JSObject();
                event.put("phase", phase);
                event.put("done", done);
                event.put("total", total);
                notifyListeners("ubuntuProgress", event);
            };
            if (image == null) {
                environment.downloadAndInstall(Build.SUPPORTED_ABIS[0], files, progress);
            } else {
                try (InputStream input = getContext().getAssets().open(image.path)) {
                    environment.installImage(input, image.unpackedBytes, image.id, files, progress);
                }
                UltronUbuntuService.notify(getContext().getApplicationContext(), 7302, "Ubuntu is ready", "Ultron can now write and run code, make files and build tools.");
            }
        } finally {
            installPercent = 0;
            installing.set(false);
            hold(-1);
            notifyListeners("ubuntuProgress", new JSObject().put("phase", "done").put("done", 0).put("total", 0));
        }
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
            result.put("installPercent", installPercent);
            result.put("installError", installError == null ? "" : installError);
            result.put("builtIn", image != null);
            result.put("updateAvailable", image != null && environment.isInstalled() && !image.id.equals(environment.imageId()));
            result.put("toolkitReady", environment.toolkitReady());
            result.put("fullToolkitReady", environment.fullToolkitReady());
            result.put("version", UbuntuEnvironment.VERSION);
            result.put("runningJobs", jobs.running());
            result.put("trustMinutesLeft", Math.max(0, (trustedUntil - SystemClock.elapsedRealtime() + 59_999) / 60_000));
            result.put("freeBytes", getContext().getFilesDir().getUsableSpace());
            result.put("tools", describeFolders("root/tools", "description"));
            result.put("coreSkills", describeFolders("opt/ultron/skills", "SKILL.md"));
            result.put("ownSkills", describeFolders("root/skills", "SKILL.md"));
            result.put("library", new File(environment.rootfs(), "opt/ultron/library/INDEX.tsv").isFile());
            call.resolve(result);
        });
    }

    /** "name: what it is for" for each tool or skill folder. */
    private JSArray describeFolders(String relative, String file) throws IOException {
        JSArray list = new JSArray();
        File folder = environment.rootfs();
        // Ubuntu programs could replace these folders with links; the host must not follow them.
        for (String part : relative.split("/")) {
            folder = new File(folder, part);
            if (!Files.isDirectory(folder.toPath(), LinkOption.NOFOLLOW_LINKS)) return list;
        }
        File[] entries = folder.listFiles();
        if (entries == null) return list;
        java.util.Arrays.sort(entries);
        for (File entry : entries) {
            File about = new File(entry, file);
            if (list.length() >= 50 || !entry.getName().matches(UbuntuSkills.NAME)
                || !Files.isDirectory(entry.toPath(), LinkOption.NOFOLLOW_LINKS)) continue;
            String text = "";
            if (Files.isRegularFile(about.toPath(), LinkOption.NOFOLLOW_LINKS) && about.length() < 100_000) {
                text = new String(Files.readAllBytes(about.toPath()), StandardCharsets.UTF_8);
                if (file.endsWith(".md")) {
                    java.util.regex.Matcher line = java.util.regex.Pattern.compile("(?m)^description: *(.*)$").matcher(text);
                    text = line.find() ? line.group(1) : "";
                }
                text = text.trim();
                if (text.length() > 160) text = text.substring(0, 160);
            }
            list.put(entry.getName() + (text.isEmpty() ? "" : ": " + text));
        }
        return list;
    }

    /** Reading skills changes nothing, so it needs no approval: a name returns the guide, a query searches the library. */
    @PluginMethod
    public void skill(PluginCall call) {
        String name = call.getString("name", "");
        String query = call.getString("search", "");
        run(call, () -> {
            ByteArrayOutputStream output = new ByteArrayOutputStream();
            if (name.isEmpty()) {
                if (query.trim().isEmpty() || query.length() > 200) throw new IOException("Give a skill name or a few search words.");
                jobs.readFile("/opt/ultron/library/INDEX.tsv", output, 4 * 1024 * 1024);
                java.util.List<String> found = UbuntuSkills.search(new String(output.toByteArray(), StandardCharsets.UTF_8), query, 15);
                call.resolve(new JSObject().put("content", found.isEmpty() ? "No library skill matched." : String.join("\n", found)));
                return;
            }
            if (!name.matches(UbuntuSkills.NAME)) throw new IOException("Skill names are lowercase letters, digits and dashes.");
            for (String folder : new String[]{"/root/skills/", "/opt/ultron/skills/", "/opt/ultron/library/"}) {
                try {
                    output.reset();
                    jobs.readFile(folder + name + "/SKILL.md", output, 256 * 1024);
                    call.resolve(new JSObject().put("content", new String(output.toByteArray(), StandardCharsets.UTF_8))
                        .put("thirdParty", folder.endsWith("library/")));
                    return;
                } catch (IOException notThere) { /* try the next place */ }
            }
            throw new IOException("No skill named " + name + ".");
        });
    }

    /** From the Settings button: install, update or repair. Files, tools and skills in /root are kept. */
    @PluginMethod
    public void install(PluginCall call) {
        if (!installing.compareAndSet(false, true)) { call.reject("Ubuntu is already being set up."); return; }
        work.execute(() -> {
            try {
                unpack();
                call.resolve(new JSObject().put("installed", true));
            } catch (Exception error) {
                installError = error.getMessage();
                call.reject(error.getMessage() == null ? "Ubuntu could not be installed." : error.getMessage());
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

    /** Back to factory: everything in Ubuntu goes, and a built-in image is unpacked again. */
    @PluginMethod
    public void reset(PluginCall call) {
        confirm(call, "Reset Ubuntu?", "This deletes every file, tool, skill and package added inside Ultron's Ubuntu.", "Reset", null, () -> {
            if (!installing.compareAndSet(false, true)) throw new IOException("Ubuntu is being set up. Try again shortly.");
            try {
                jobs.stopAll();
                trustedUntil = 0;
                environment.reset();
            } catch (IOException error) {
                installing.set(false);
                throw error;
            }
            if (image != null) unpack(); else installing.set(false);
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
