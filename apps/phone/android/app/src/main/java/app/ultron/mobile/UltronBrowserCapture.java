package app.ultron.mobile;

import android.content.Context;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.security.SecureRandom;

/**
 * Where pictures taken from the browser panel (a download Google Flow offered, or a screenshot of the picture on screen) wait until
 * the chat picks them up. Only real pictures are kept: the file's own first bytes decide (never the name or type a page claims), size
 * and count are limited, and files live in the app's private storage under a random name. Nothing is kept in shared storage, and a
 * file can only be read back by its exact random name.
 */
final class UltronBrowserCapture {
    static final long MAX_BYTES = 25L * 1024 * 1024;
    static final int MAX_FILES = 12;
    static final long MAX_TOTAL_BYTES = 60L * 1024 * 1024;

    static final class Meta {
        final String id;
        final String mime;
        final long size;
        final String kind;

        Meta(String id, String mime, long size, String kind) {
            this.id = id; this.mime = mime; this.size = size; this.kind = kind;
        }
    }

    private static UltronBrowserCapture shared;
    private final File dir;
    private final SecureRandom random = new SecureRandom();

    private UltronBrowserCapture(Context context) {
        dir = new File(context.getFilesDir(), "captures");
        //noinspection ResultOfMethodCallIgnored
        dir.mkdirs();
    }

    static synchronized UltronBrowserCapture shared(Context context) {
        if (shared == null) shared = new UltronBrowserCapture(context.getApplicationContext());
        return shared;
    }

    static boolean isValidId(String id) {
        return id != null && id.matches("^[a-f0-9]{16}$");
    }

    /** The picture type judged from the file's first bytes, or null when it is not a picture we keep. */
    static String sniff(byte[] b) {
        if (b == null || b.length < 12) return null;
        if (b[0] == (byte) 0x89 && b[1] == 0x50 && b[2] == 0x4E && b[3] == 0x47) return "image/png";
        if (b[0] == (byte) 0xFF && b[1] == (byte) 0xD8 && b[2] == (byte) 0xFF) return "image/jpeg";
        if (b[0] == 'G' && b[1] == 'I' && b[2] == 'F' && b[3] == '8') return "image/gif";
        if (b[0] == 'R' && b[1] == 'I' && b[2] == 'F' && b[3] == 'F' && b[8] == 'W' && b[9] == 'E' && b[10] == 'B' && b[11] == 'P') return "image/webp";
        return null;
    }

    /** Reads at most `max` bytes. Returns null if the stream is longer than that. */
    static byte[] readLimited(InputStream in, long max) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] buf = new byte[16 * 1024];
        long total = 0;
        int n;
        while ((n = in.read(buf)) > 0) {
            total += n;
            if (total > max) return null;
            out.write(buf, 0, n);
        }
        return out.toByteArray();
    }

    synchronized Meta save(byte[] data, String kind) {
        if (data == null || data.length == 0 || data.length > MAX_BYTES) return null;
        String mime = sniff(data);
        if (mime == null) return null;
        File[] existing = dir.listFiles();
        long total = 0;
        int count = 0;
        if (existing != null) {
            for (File f : existing) { total += f.length(); count++; }
        }
        if (count >= MAX_FILES || total + data.length > MAX_TOTAL_BYTES) return null;
        byte[] raw = new byte[8];
        random.nextBytes(raw);
        StringBuilder id = new StringBuilder();
        for (byte value : raw) id.append(String.format("%02x", value & 0xFF));
        try (FileOutputStream out = new FileOutputStream(new File(dir, id.toString()))) {
            out.write(data);
        } catch (IOException failed) {
            return null;
        }
        return new Meta(id.toString(), mime, data.length, kind);
    }

    synchronized byte[] read(String id) {
        if (!isValidId(id)) return null;
        File f = new File(dir, id);
        if (!f.isFile() || f.length() > MAX_BYTES) return null;
        try (FileInputStream in = new FileInputStream(f)) {
            return readLimited(in, MAX_BYTES);
        } catch (IOException failed) {
            return null;
        }
    }

    synchronized void delete(String id) {
        if (!isValidId(id)) return;
        //noinspection ResultOfMethodCallIgnored
        new File(dir, id).delete();
    }

    synchronized void clear() {
        File[] existing = dir.listFiles();
        if (existing == null) return;
        for (File f : existing) {
            //noinspection ResultOfMethodCallIgnored
            f.delete();
        }
    }
}
