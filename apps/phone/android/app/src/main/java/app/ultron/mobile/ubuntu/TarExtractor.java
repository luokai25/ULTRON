package app.ultron.mobile.ubuntu;

import java.io.EOFException;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.util.ArrayDeque;
import java.util.Deque;

/**
 * Unpacks an (already decompressed) tar stream into a directory that will become a Linux root.
 * Symlinks are resolved the way the guest would see them, so no entry can be written outside the target.
 * Hard links are copied because Android app storage does not allow link().
 */
public final class TarExtractor {
    private static final long MAX_TOTAL_BYTES = 6L * 1024 * 1024 * 1024;
    private final Path root;
    private long total;

    private TarExtractor(File root) throws IOException {
        Files.createDirectories(root.toPath());
        this.root = root.toPath().toRealPath();
    }

    public static int extract(InputStream in, File target) throws IOException {
        return new TarExtractor(target).run(in);
    }

    private int run(InputStream in) throws IOException {
        byte[] header = new byte[512];
        String longName = null, longLink = null;
        int count = 0;
        while (readBlock(in, header)) {
            if (isZero(header)) break;
            checksum(header);
            long size = number(header, 124, 12);
            char type = (char) header[156];
            if (type == 'L' || type == 'K' || type == 'x' || type == 'g') {
                if (size > 1024 * 1024) throw new IOException("Oversized tar metadata.");
                byte[] data = new byte[(int) size];
                readFully(in, data, data.length);
                skip(in, padding(size));
                if (type == 'L') longName = cString(data, 0, data.length);
                else if (type == 'K') longLink = cString(data, 0, data.length);
                else if (type == 'x') {
                    String path = pax(data, "path"), link = pax(data, "linkpath");
                    if (path != null) longName = path;
                    if (link != null) longLink = link;
                }
                continue;
            }
            String name = longName != null ? longName : cString(header, 0, 100);
            if (longName == null) {
                String prefix = cString(header, 345, 155);
                if (!prefix.isEmpty() && cString(header, 257, 6).startsWith("ustar")) name = prefix + "/" + name;
            }
            String link = longLink != null ? longLink : cString(header, 157, 100);
            longName = null;
            longLink = null;
            int mode = (int) number(header, 100, 8);
            long body = (type == '0' || type == '\0' || type == '7') ? size : 0;
            if (entry(in, name, link, type, mode, body)) count++;
            skip(in, (body == 0 ? size : 0) + padding(size));
        }
        return count;
    }

    private boolean entry(InputStream in, String name, String link, char type, int mode, long size) throws IOException {
        Deque<String> parts = split(name);
        if (parts.isEmpty()) return false;
        String leaf = parts.removeLast();
        Path parent = resolve(parts);
        Files.createDirectories(parent);
        Path out = parent.resolve(leaf);
        if (type == '5') {
            if (Files.isSymbolicLink(out)) return false; // usr-merge: keep the link
            if (!Files.isDirectory(out, LinkOption.NOFOLLOW_LINKS)) Files.createDirectory(out);
            chmod(out, mode | 0700);
            return true;
        }
        if (type != '0' && type != '\0' && type != '7' && type != '1' && type != '2') return false; // devices, fifos
        if (Files.isDirectory(out, LinkOption.NOFOLLOW_LINKS)) throw new IOException("Archive replaces a directory: " + name);
        Files.deleteIfExists(out);
        if (type == '2') {
            Files.createSymbolicLink(out, out.getFileSystem().getPath(link));
        } else if (type == '1') {
            Deque<String> targetParts = split(link);
            if (targetParts.isEmpty()) throw new IOException("Bad hard link: " + name);
            String targetLeaf = targetParts.removeLast();
            Path source = resolve(targetParts).resolve(targetLeaf);
            if (Files.isSymbolicLink(source)) Files.createSymbolicLink(out, Files.readSymbolicLink(source));
            else {
                Files.copy(source, out, StandardCopyOption.COPY_ATTRIBUTES);
            }
        } else {
            total += size;
            if (total > MAX_TOTAL_BYTES) throw new IOException("Archive is too large.");
            try (OutputStream output = new FileOutputStream(out.toFile())) {
                byte[] buffer = new byte[64 * 1024];
                long left = size;
                while (left > 0) {
                    int read = in.read(buffer, 0, (int) Math.min(buffer.length, left));
                    if (read < 0) throw new EOFException("Truncated archive.");
                    output.write(buffer, 0, read);
                    left -= read;
                }
            }
            chmod(out, mode | 0600);
        }
        return true;
    }

    private static Deque<String> split(String path) throws IOException {
        Deque<String> parts = new ArrayDeque<>();
        for (String part : path.split("/")) {
            if (part.isEmpty() || part.equals(".")) continue;
            if (part.equals("..")) throw new IOException("Unsafe path in archive: " + path);
            parts.add(part);
        }
        return parts;
    }

    /** Walks a directory path as the guest would, treating absolute symlinks and ".." as relative to the root. */
    private Path resolve(Deque<String> parts) throws IOException {
        Deque<String> todo = new ArrayDeque<>(parts);
        Path current = root;
        int links = 0;
        while (!todo.isEmpty()) {
            String part = todo.removeFirst();
            if (part.isEmpty() || part.equals(".")) continue;
            if (part.equals("..")) {
                if (!current.equals(root)) current = current.getParent();
                continue;
            }
            Path next = current.resolve(part);
            if (Files.isSymbolicLink(next)) {
                if (++links > 40) throw new IOException("Symlink loop in archive.");
                String target = Files.readSymbolicLink(next).toString();
                if (target.startsWith("/")) current = root;
                String[] pieces = target.split("/");
                for (int i = pieces.length - 1; i >= 0; i--) todo.addFirst(pieces[i]);
            } else {
                current = next;
            }
        }
        return current;
    }

    static void chmod(Path path, int mode) {
        File file = path.toFile();
        // java.io permissions work on every Android version the app supports.
        file.setReadable((mode & 0044) != 0, false);
        if ((mode & 0400) != 0) file.setReadable(true, (mode & 0044) == 0);
        file.setWritable((mode & 0200) != 0, true);
        file.setExecutable(false, false);
        if ((mode & 0111) != 0) file.setExecutable(true, (mode & 0011) == 0);
    }

    private static boolean readBlock(InputStream in, byte[] block) throws IOException {
        int offset = 0;
        while (offset < block.length) {
            int read = in.read(block, offset, block.length - offset);
            if (read < 0) {
                if (offset == 0) return false;
                throw new EOFException("Truncated archive.");
            }
            offset += read;
        }
        return true;
    }

    private static void readFully(InputStream in, byte[] data, int length) throws IOException {
        int offset = 0;
        while (offset < length) {
            int read = in.read(data, offset, length - offset);
            if (read < 0) throw new EOFException("Truncated archive.");
            offset += read;
        }
    }

    private static void skip(InputStream in, long count) throws IOException {
        byte[] buffer = new byte[4096];
        while (count > 0) {
            int read = in.read(buffer, 0, (int) Math.min(buffer.length, count));
            if (read < 0) throw new EOFException("Truncated archive.");
            count -= read;
        }
    }

    private static long padding(long size) { return (512 - size % 512) % 512; }

    private static boolean isZero(byte[] block) {
        for (byte b : block) if (b != 0) return false;
        return true;
    }

    private static void checksum(byte[] header) throws IOException {
        long sum = 0;
        for (int i = 0; i < 512; i++) sum += (i >= 148 && i < 156) ? ' ' : header[i] & 0xff;
        if (sum != number(header, 148, 8)) throw new IOException("Corrupt archive (bad tar checksum).");
    }

    private static long number(byte[] data, int offset, int length) {
        if ((data[offset] & 0x80) != 0) {
            long value = data[offset] & 0x7f;
            for (int i = 1; i < length; i++) value = (value << 8) | (data[offset + i] & 0xff);
            return value;
        }
        long value = 0;
        for (int i = offset; i < offset + length; i++) {
            if (data[i] >= '0' && data[i] <= '7') value = value * 8 + data[i] - '0';
            else if (data[i] == 0 && value > 0) break;
        }
        return value;
    }

    private static String cString(byte[] data, int offset, int length) {
        int end = offset;
        while (end < offset + length && data[end] != 0) end++;
        return new String(data, offset, end - offset, StandardCharsets.UTF_8);
    }

    /** Reads one value from pax records of the form "LEN key=value\n". */
    private static String pax(byte[] data, String key) {
        int position = 0;
        while (position < data.length) {
            int space = position;
            while (space < data.length && data[space] != ' ') space++;
            if (space >= data.length) break;
            int length;
            try { length = Integer.parseInt(new String(data, position, space - position, StandardCharsets.US_ASCII)); }
            catch (NumberFormatException bad) { break; }
            if (length <= 0 || position + length > data.length) break;
            String record = new String(data, space + 1, position + length - space - 2, StandardCharsets.UTF_8);
            int equals = record.indexOf('=');
            if (equals > 0 && record.substring(0, equals).equals(key)) return record.substring(equals + 1);
            position += length;
        }
        return null;
    }
}
