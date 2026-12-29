package app.ultron.mobile.ubuntu;

import java.io.BufferedInputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.zip.GZIPInputStream;

import org.tukaani.xz.XZInputStream;

/**
 * Ultron's Ubuntu: an official Ubuntu Base root filesystem in the app's private storage, run with proot.
 * Plain Java with no Android types, so the same code is exercised by tests on a desktop machine.
 */
public final class UbuntuEnvironment {
    public static final String VERSION = "24.04.5";
    private static final String RELEASE = "https://cdimage.ubuntu.com/ubuntu-base/releases/24.04/release/";
    private static final long MAX_DOWNLOAD = 200L * 1024 * 1024;

    public interface Progress { void update(String phase, long done, long total); }

    private final File base;
    private final File nativeDir;

    public UbuntuEnvironment(File base, File nativeDir) {
        this.base = base;
        this.nativeDir = nativeDir;
    }

    public File rootfs() { return new File(base, "rootfs"); }
    private File marker() { return new File(rootfs(), ".ultron-ubuntu"); }
    private File proot() { return new File(nativeDir, "libproot.so"); }
    private File loader() { return new File(nativeDir, "libproot-loader.so"); }

    public boolean engineAvailable() { return proot().canExecute() && loader().canExecute(); }
    public boolean isInstalled() { return marker().isFile(); }
    public boolean toolkitReady() { return isInstalled() && new File(rootfs(), "var/lib/ultron/toolkit-core").isFile(); }
    /** Id of the built-in image this installation came from; empty when it was downloaded. */
    public String imageId() {
        try {
            for (String line : new String(Files.readAllBytes(marker().toPath()), StandardCharsets.UTF_8).split("\n")) {
                if (line.startsWith("image ")) return line.substring(6).trim();
            }
        } catch (IOException notInstalled) { /* no marker */ }
        return "";
    }

    public boolean fullToolkitReady() { return isInstalled() && new File(rootfs(), "var/lib/ultron/toolkit-full").isFile(); }

    public static String assetName(String abi) {
        if ("arm64-v8a".equals(abi)) return "ubuntu-base-" + VERSION + "-base-arm64.tar.gz";
        if ("x86_64".equals(abi)) return "ubuntu-base-" + VERSION + "-base-amd64.tar.gz";
        throw new IllegalStateException("Ubuntu is not available for this processor: " + abi);
    }

    // ---------------------------------------------------------------- install

    /** Downloads the official image for this processor, checks it against Ubuntu's SHA256SUMS, and installs it. */
    public void downloadAndInstall(String abi, Map<String, byte[]> files, Progress progress) throws Exception {
        String asset = assetName(abi);
        if (!base.isDirectory() && !base.mkdirs()) throw new IOException("Could not create the Ubuntu directory.");
        if (base.getUsableSpace() < 700L * 1024 * 1024) throw new IOException("At least 700 MB of free storage is needed.");
        File archive = new File(base, asset + ".partial");
        try {
            progress.update("checksum", 0, 0);
            java.io.ByteArrayOutputStream sums = new java.io.ByteArrayOutputStream();
            fetch(RELEASE + "SHA256SUMS", sums, 64 * 1024, null, null);
            String expected = null;
            for (String line : sums.toString("UTF-8").split("\\r?\\n")) {
                String[] fields = line.trim().split("\\s+");
                if (fields.length == 2 && fields[1].replaceFirst("^\\*", "").equals(asset)) expected = fields[0].toLowerCase(java.util.Locale.ROOT);
            }
            if (expected == null) throw new IOException("Ubuntu's checksum list does not include " + asset + ".");
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            try (OutputStream output = new FileOutputStream(archive)) {
                fetch(RELEASE + asset, output, MAX_DOWNLOAD, digest, progress);
            }
            StringBuilder hex = new StringBuilder();
            for (byte value : digest.digest()) hex.append(String.format(java.util.Locale.ROOT, "%02x", value & 0xff));
            if (!expected.equals(hex.toString())) throw new IOException("The Ubuntu download failed its SHA-256 check and was rejected.");
            install(archive, files, progress);
        } finally {
            //noinspection ResultOfMethodCallIgnored
            archive.delete();
        }
    }

    private static void fetch(String address, OutputStream output, long limit, MessageDigest digest, Progress progress) throws IOException {
        URL url = new URL(address);
        if (!"https".equals(url.getProtocol()) || !"cdimage.ubuntu.com".equals(url.getHost())) throw new IOException("Untrusted download address.");
        HttpURLConnection connection = (HttpURLConnection) url.openConnection();
        connection.setInstanceFollowRedirects(false);
        connection.setConnectTimeout(20000);
        connection.setReadTimeout(60000);
        try {
            int code = connection.getResponseCode();
            if (code != 200) throw new IOException("Ubuntu download failed with HTTP " + code + ".");
            long total = connection.getContentLengthLong();
            long received = 0, reported = 0;
            try (InputStream input = connection.getInputStream()) {
                byte[] buffer = new byte[64 * 1024];
                int read;
                while ((read = input.read(buffer)) != -1) {
                    received += read;
                    if (received > limit) throw new IOException("Download is larger than expected.");
                    if (digest != null) digest.update(buffer, 0, read);
                    output.write(buffer, 0, read);
                    if (progress != null && received - reported > 512 * 1024) {
                        reported = received;
                        progress.update("download", received, total);
                    }
                }
            }
            if (total > 0 && received != total) throw new IOException("The download was incomplete.");
        } finally {
            connection.disconnect();
        }
    }

    /** Installs a downloaded .tar.gz. */
    public void install(File tarGz, Map<String, byte[]> files, Progress progress) throws IOException {
        try (InputStream input = new GZIPInputStream(new BufferedInputStream(new FileInputStream(tarGz), 64 * 1024), 64 * 1024)) {
            install(input, 0, "", files, progress);
        }
    }

    /**
     * Unpacks the image that ships inside the APK (.tar.xz), so no download is needed.
     * unpackedBytes is used for the space check and for progress.
     */
    public void installImage(InputStream xz, long unpackedBytes, String imageId, Map<String, byte[]> files, Progress progress) throws IOException {
        if (!base.isDirectory() && !base.mkdirs()) throw new IOException("Could not create the Ubuntu directory.");
        long needed = unpackedBytes + 300L * 1024 * 1024;
        if (base.getUsableSpace() < needed) {
            throw new IOException("Ubuntu needs about " + (needed / 1024 / 1024) + " MB of free storage.");
        }
        // The image is compressed with a 16 MB dictionary; refuse anything that would need far more memory.
        try (InputStream input = new XZInputStream(new BufferedInputStream(xz, 64 * 1024), 64 * 1024)) {
            install(input, unpackedBytes, imageId, files, progress);
        }
    }

    /** A previous installation is replaced only after the new one is complete, and /root is kept. */
    private synchronized void install(InputStream tar, long expected, String imageId, Map<String, byte[]> files, Progress progress) throws IOException {
        File staging = new File(base, "rootfs.staging");
        File backup = new File(base, "rootfs.backup");
        deleteTree(staging);
        deleteTree(backup);
        progress.update("unpack", 0, expected);
        TarExtractor.extract(new java.io.FilterInputStream(tar) {
            private long done, reported;

            @Override public int read(byte[] buffer, int offset, int length) throws IOException {
                int count = in.read(buffer, offset, length);
                if (count > 0 && (done += count) - reported > 8 * 1024 * 1024) {
                    reported = done;
                    progress.update("unpack", done, expected);
                }
                return count;
            }
        }, staging);
        if (!new File(staging, "usr/bin/bash").isFile()) throw new IOException("The archive is not an Ubuntu root filesystem.");
        progress.update("configure", 0, 0);
        configure(staging, files);
        boolean had = rootfs().exists();
        if (had && !rootfs().renameTo(backup)) throw new IOException("Could not set aside the previous Ubuntu.");
        if (!staging.renameTo(rootfs())) {
            if (had) backup.renameTo(rootfs());
            throw new IOException("Could not activate the new Ubuntu.");
        }
        if (had) {
            File oldHome = new File(backup, "root");
            File newHome = new File(rootfs(), "root");
            if (Files.isDirectory(oldHome.toPath(), LinkOption.NOFOLLOW_LINKS)) {
                deleteTree(newHome);
                if (!oldHome.renameTo(newHome)) throw new IOException("Your files are safe in rootfs.backup/root but could not be moved.");
            }
            deleteTree(backup);
        }
        Files.write(marker().toPath(), ("ubuntu " + VERSION + "\n" + (imageId.isEmpty() ? "" : "image " + imageId + "\n")).getBytes(StandardCharsets.UTF_8));
    }

    private void configure(File root, Map<String, byte[]> files) throws IOException {
        write(root, "etc/resolv.conf", "nameserver 1.1.1.1\nnameserver 8.8.8.8\n");
        write(root, "etc/hosts", "127.0.0.1 localhost\n::1 localhost ip6-localhost\n");
        write(root, "etc/apt/apt.conf.d/99ultron", "APT::Sandbox::User \"root\";\nAcquire::Retries \"3\";\n");
        write(root, "etc/dpkg/dpkg.cfg.d/99ultron", "force-unsafe-io\n");
        // Android gives the app extra group ids; naming them stops "cannot find name for group ID" noise.
        StringBuilder groups = new StringBuilder();
        File status = new File("/proc/self/status");
        if (status.canRead()) {
            for (String line : new String(Files.readAllBytes(status.toPath()), StandardCharsets.UTF_8).split("\n")) {
                if (!line.startsWith("Groups:")) continue;
                for (String gid : line.substring(7).trim().split("\\s+")) {
                    if (gid.matches("[1-9][0-9]*")) groups.append("android_").append(gid).append(":x:").append(gid).append(":\n");
                }
            }
        }
        File group = new File(root, "etc/group");
        if (group.isFile() && groups.length() > 0) {
            try (OutputStream output = new FileOutputStream(group, true)) { output.write(groups.toString().getBytes(StandardCharsets.UTF_8)); }
        }
        for (String dir : new String[]{"root/workspace", "root/inbox", "root/outbox", "root/tools", "root/skills", "var/lib/ultron", "tmp"}) {
            Files.createDirectories(new File(root, dir).toPath());
        }
        writeFiles(root, files);
    }

    /** Ultron's own helper scripts. Re-written after app updates so fixes reach an existing installation. */
    public void refreshFiles(Map<String, byte[]> files) throws IOException {
        if (isInstalled()) writeFiles(rootfs(), files);
    }

    private static void writeFiles(File root, Map<String, byte[]> files) throws IOException {
        for (Map.Entry<String, byte[]> entry : files.entrySet()) {
            Path target = new File(root, entry.getKey()).toPath();
            // Only fixed system paths owned by Ultron; never follow a link a guest program may have left there.
            Path parent = target.getParent();
            Files.createDirectories(parent);
            if (!parent.toRealPath().startsWith(root.toPath().toRealPath())) continue;
            Files.deleteIfExists(target);
            Files.write(target, entry.getValue());
            if (entry.getKey().startsWith("usr/local/bin/")) target.toFile().setExecutable(true, false);
        }
    }

    private static void write(File root, String path, String text) throws IOException {
        java.util.Map<String, byte[]> one = new java.util.HashMap<>();
        one.put(path, text.getBytes(StandardCharsets.UTF_8));
        writeFiles(root, one);
    }

    public synchronized void reset() throws IOException {
        deleteTree(rootfs());
        deleteTree(new File(base, "rootfs.staging"));
        deleteTree(new File(base, "rootfs.backup"));
    }

    static void deleteTree(File file) throws IOException {
        Path path = file.toPath();
        if (Files.isDirectory(path, LinkOption.NOFOLLOW_LINKS)) {
            file.setReadable(true, true);
            file.setWritable(true, true);
            file.setExecutable(true, true);
            File[] children = file.listFiles();
            if (children != null) for (File child : children) deleteTree(child);
        }
        Files.deleteIfExists(path);
    }

    // ---------------------------------------------------------------- running

    /**
     * A process running inside Ubuntu, with its Linux process id so it can really be stopped: on Android,
     * Process.destroy() and destroyForcibly() only send SIGTERM, which proot ignores.
     */
    public static final class Running {
        public final Process process;
        private final File pidFile;

        private Running(Process process, File pidFile) {
            this.process = process;
            this.pidFile = pidFile;
        }

        /** SIGKILL ends proot, and the kernel then ends everything it was tracing. */
        public void kill() {
            try {
                for (int attempt = 0; attempt < 50 && process.isAlive(); attempt++) {
                    String pid = pidFile.isFile() ? new String(Files.readAllBytes(pidFile.toPath()), StandardCharsets.US_ASCII).trim() : "";
                    if (pid.matches("[1-9][0-9]*")) {
                        new ProcessBuilder(shell(), "-c", "kill -9 " + pid).start().waitFor();
                        process.waitFor(5, java.util.concurrent.TimeUnit.SECONDS);
                        break;
                    }
                    Thread.sleep(20); // still starting
                }
            } catch (IOException failed) {
                process.destroy();
            } catch (InterruptedException interrupted) {
                Thread.currentThread().interrupt();
            }
        }

        public void release() {
            //noinspection ResultOfMethodCallIgnored
            pidFile.delete();
        }
    }

    private static String shell() { return new File("/system/bin/sh").canExecute() ? "/system/bin/sh" : "/bin/sh"; }

    /** Runs argv directly inside Ubuntu (no shell quoting involved). */
    public Running start(String workdir, List<String> command, boolean mergeErrors) throws IOException {
        if (!isInstalled()) throw new IOException("Ubuntu is not installed yet. Install it in Settings.");
        if (!engineAvailable()) throw new IOException("This build does not include the Ubuntu engine for this processor.");
        File root = rootfs();
        File tmp = new File(base, "proot-tmp");
        Files.createDirectories(tmp.toPath());
        File pidFile = File.createTempFile("pid-", "", tmp);
        List<String> argv = new ArrayList<>();
        // The shell records its process id and then becomes proot, which keeps the same id.
        argv.add(shell());
        argv.add("-c");
        argv.add("echo $$ > \"$0\" && exec \"$@\"");
        argv.add(pidFile.getAbsolutePath());
        argv.add(proot().getAbsolutePath());
        argv.add("--kill-on-exit");
        argv.add("--link2symlink");
        argv.add("--sysvipc");
        argv.add("-L");
        argv.add("-0");
        argv.add("-r");
        argv.add(root.getAbsolutePath());
        for (String bind : new String[]{"/dev", "/proc", "/sys", "/proc/self/fd:/dev/fd", new File(root, "tmp").getAbsolutePath() + ":/dev/shm"}) {
            argv.add("-b");
            argv.add(bind);
        }
        fakeProc(argv, "stat", "cpu 0 0 0 0 0 0 0 0 0 0\nbtime 0\n");
        fakeProc(argv, "uptime", "1.00 1.00\n");
        fakeProc(argv, "loadavg", "0.00 0.00 0.00 1/1 1\n");
        fakeProc(argv, "version", "Linux version 6.1.0-ultron\n");
        argv.add("-w");
        argv.add(workdir == null || workdir.isEmpty() ? "/root/workspace" : workdir);
        argv.add("/usr/bin/env");
        argv.add("-i");
        argv.add("HOME=/root");
        argv.add("USER=root");
        argv.add("PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin");
        argv.add("TERM=dumb");
        argv.add("LANG=C.UTF-8");
        argv.add("DEBIAN_FRONTEND=noninteractive");
        argv.add("PIP_BREAK_SYSTEM_PACKAGES=1");
        argv.add("MPLBACKEND=Agg");
        argv.addAll(command);
        ProcessBuilder builder = new ProcessBuilder(argv);
        builder.directory(base);
        builder.environment().clear();
        builder.environment().put("PROOT_LOADER", loader().getAbsolutePath());
        builder.environment().put("PROOT_TMP_DIR", tmp.getAbsolutePath());
        builder.redirectErrorStream(mergeErrors);
        return new Running(builder.start(), pidFile);
    }

    /** Android hides some /proc files from apps; common Linux tools expect them. */
    private void fakeProc(List<String> argv, String name, String content) throws IOException {
        try (InputStream probe = new FileInputStream("/proc/" + name)) {
            if (probe.read() >= 0) return;
        } catch (IOException hidden) { /* provide a stand-in below */ }
        File fake = new File(base, "fake-proc-" + name);
        Files.write(fake.toPath(), content.getBytes(StandardCharsets.UTF_8));
        argv.add("-b");
        argv.add(fake.getAbsolutePath() + ":/proc/" + name);
    }

    /** Guest paths are interpreted by proot, so links inside Ubuntu cannot reach the phone's files. */
    public static String guestPath(String path) {
        if (path == null || path.trim().isEmpty() || path.length() > 1024 || path.indexOf('\0') >= 0) {
            throw new IllegalArgumentException("A valid file path is required.");
        }
        if (path.startsWith("~/")) return "/root/" + path.substring(2);
        return path.startsWith("/") ? path : "/root/workspace/" + path;
    }
}
