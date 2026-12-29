package app.ultron.mobile;

import android.content.res.AssetManager;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.Map;

/** What the APK carries for Ubuntu: Ultron's scripts and core skills, and (when built in) the whole system image. */
final class UbuntuAssets {
    private UbuntuAssets() { }

    static Map<String, byte[]> files(AssetManager assets) throws IOException {
        Map<String, byte[]> files = new HashMap<>();
        for (String script : new String[]{"ultron-setup", "ultron-tool", "ultron-skill"}) {
            files.put("usr/local/bin/" + script, read(assets, "ubuntu/" + script));
        }
        files.put("opt/ultron/GUIDE.md", read(assets, "ubuntu/GUIDE.md"));
        files.put("opt/ultron/packages.txt", read(assets, "ubuntu/packages.txt"));
        String[] skills = assets.list("ubuntu/skills");
        if (skills != null) {
            for (String skill : skills) files.put("opt/ultron/skills/" + skill + "/SKILL.md", read(assets, "ubuntu/skills/" + skill + "/SKILL.md"));
        }
        return files;
    }

    /** The built-in image for this processor, or null when this build does not carry one. */
    static Image image(AssetManager assets, String abi) {
        try {
            String path = "ubuntu-rootfs/" + abi;
            String id = new String(read(assets, path + ".id"), StandardCharsets.US_ASCII).trim();
            long size = Long.parseLong(new String(read(assets, path + ".size"), StandardCharsets.US_ASCII).trim());
            assets.open(path + ".txz").close();
            return new Image(path + ".txz", id, size);
        } catch (IOException | NumberFormatException absent) {
            return null;
        }
    }

    static final class Image {
        final String path;
        final String id;
        final long unpackedBytes;

        private Image(String path, String id, long unpackedBytes) {
            this.path = path;
            this.id = id;
            this.unpackedBytes = unpackedBytes;
        }
    }

    private static byte[] read(AssetManager assets, String path) throws IOException {
        try (InputStream input = assets.open(path)) {
            ByteArrayOutputStream output = new ByteArrayOutputStream();
            byte[] buffer = new byte[8192];
            int count;
            while ((count = input.read(buffer)) != -1) output.write(buffer, 0, count);
            return output.toByteArray();
        }
    }
}
