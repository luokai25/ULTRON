package app.ultron.mobile;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import android.content.Context;
import android.os.Build;
import android.util.Log;

import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;

import org.junit.Test;
import org.junit.runner.RunWith;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.Map;

import app.ultron.mobile.ubuntu.UbuntuEnvironment;
import app.ultron.mobile.ubuntu.UbuntuJobs;

/**
 * The whole Ubuntu path on a real Android system, inside the app's own sandbox: the engine from the APK, the official
 * image from Canonical, apt, files, Ultron's tool forge and the isolation from the app's private data.
 * Needs network. Run by .github/workflows/ubuntu-environment.yml.
 */
@RunWith(AndroidJUnit4.class)
public class UbuntuEnvironmentTest {
    private UbuntuJobs jobs;

    private UbuntuJobs.Job run(String command) throws Exception {
        UbuntuJobs.Job job = jobs.start(command, null, 15 * 60 * 1000L);
        job.await(16 * 60 * 1000L);
        Log.i("UltronUbuntuTest", "$ " + command + "\n[" + job.status() + " " + job.exitCode() + "] " + job.output());
        return job;
    }

    private String ok(String command) throws Exception {
        UbuntuJobs.Job job = run(command);
        assertEquals(command + "\n" + job.output(), "succeeded", job.status());
        return job.output();
    }

    private void expect(String command, String wanted) throws Exception {
        String output = ok(command);
        assertTrue(command + " printed: " + output, output.contains(wanted));
    }

    private void diagnose(String command) throws Exception {
        String output = run(command).output();
        for (String line : output.split("\n")) if (!line.trim().isEmpty()) Log.e("UltronUbuntuTest", "DIAG " + line);
    }

    private void runSkillExamples(Map<String, byte[]> files) throws Exception {
        java.util.regex.Pattern block = java.util.regex.Pattern.compile("(?ms)^```(bash|python)\\n(.*?)^```$");
        int count = 0;
        StringBuilder failures = new StringBuilder();
        for (Map.Entry<String, byte[]> file : files.entrySet()) {
            if (!file.getKey().startsWith("opt/ultron/skills/")) continue;
            String skill = file.getKey().split("/")[3];
            java.util.regex.Matcher match = block.matcher(new String(file.getValue(), StandardCharsets.UTF_8));
            for (int number = 0; match.find(); number++, count++) {
                boolean python = match.group(1).equals("python");
                String path = "/root/workspace/skill-" + skill + "/example" + number + (python ? ".py" : ".sh");
                jobs.writeFile(path, (python ? match.group(2) : "set -e\n" + match.group(2)).getBytes(StandardCharsets.UTF_8), false);
                // Run them all, so one report shows every example that does not work on a device.
                UbuntuJobs.Job job = run("cd /root/workspace/skill-" + skill + " && " + (python ? "python3 " : "bash ") + path);
                if (!job.status().equals("succeeded")) {
                    String output = job.output();
                    String tail = output.substring(Math.max(0, output.length() - 300)).replace('\n', ' ');
                    Log.e("UltronUbuntuTest", "SKILLFAIL " + skill + " " + number + ": " + tail);
                    failures.append(skill).append(' ').append(number).append("; ");
                }
            }
        }
        assertTrue("expected many skill examples, ran " + count, count >= 15);
        if (failures.length() > 0) {
            diagnose("pandoc --version | head -1; cd /tmp; echo '# a' > a.md; pandoc a.md -t html; echo rc=$?");
            diagnose("cd /tmp; pandoc +RTS -V0 -RTS a.md -t html; echo rc=$?");
            diagnose("apt-get update -qq && apt-get install -y -qq strace >/dev/null; cd /tmp; strace -f -o s.txt pandoc a.md -t html >/dev/null 2>&1; "
                + "grep -E 'SIGSYS|ENOSYS|EPERM|EACCES|epoll|eventfd|timer' s.txt | grep -v resumed | head -12");
        }
        assertEquals("skill examples that failed on the device", "", failures.toString());
    }

    @Test public void installsUbuntuAndDoesRealWork() throws Exception {
        Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        UbuntuEnvironment environment = new UbuntuEnvironment(new File(context.getFilesDir(), "ubuntu-test"),
            new File(context.getApplicationInfo().nativeLibraryDir));
        assertTrue("the APK must ship an executable proot", environment.engineAvailable());
        Map<String, byte[]> files = UbuntuAssets.files(context.getAssets());
        UbuntuAssets.Image image = UbuntuAssets.image(context.getAssets(), Build.SUPPORTED_ABIS[0]);
        assertTrue("this test APK must carry the built-in image", image != null);
        jobs = new UbuntuJobs(environment, (job, running) -> { });
        try {
            long started = System.currentTimeMillis();
            try (InputStream input = context.getAssets().open(image.path)) {
                environment.installImage(input, image.unpackedBytes, image.id, files, (phase, done, total) -> { });
            }
            Log.i("UltronUbuntuTest", "unpacked from the APK in " + (System.currentTimeMillis() - started) / 1000 + " s");
            assertTrue(environment.isInstalled() && environment.toolkitReady());
            assertEquals(image.id, environment.imageId());
            expect("id -u; . /etc/os-release; echo $VERSION_ID", "0\n24.04");

            jobs.writeFile("hello.sh", "echo \"written by the app: $1\"\n".getBytes(StandardCharsets.UTF_8), false);
            expect("bash hello.sh yes", "written by the app: yes");

            File secret = new File(context.getFilesDir(), "ubuntu-test-secret");
            Files.write(secret.toPath(), "TOPSECRET".getBytes(StandardCharsets.UTF_8));
            String probe = run("ln -sf " + secret.getAbsolutePath() + " esc; cat esc " + secret.getAbsolutePath()
                + " /proc/" + android.os.Process.myPid() + "/root" + secret.getAbsolutePath() + " 2>&1").output();
            assertFalse("Ubuntu must not read the app's private files", probe.contains("TOPSECRET"));

            // Everything is preinstalled: no apt needed for real work.
            expect("python3 -c 'import docx, openpyxl, pptx, reportlab, pandas, matplotlib; print(6*7)'", "42");
            // Every example in every core skill must run on the device.
            runSkillExamples(files);
            expect("ultron-skill search website | head -3; ultron-skill list | tail -1", "library skills");
            // And apt still works for anything extra.
            ok("apt-get update && apt-get install -y --no-install-recommends tree && tree -L 1 / | head -3");
            expect("ultron-tool new double 'doubles a number' <<'T'\necho $(($1 * 2))\nT\ndouble 21", "42");

            UbuntuJobs.Job sleeper = jobs.start("sleep 300", null, 600_000);
            Thread.sleep(2000);
            jobs.stop(sleeper.id);
            assertTrue("stop did not end the job: " + sleeper.status(), sleeper.await(15_000));
            assertEquals("stopped", sleeper.status());
            expect("sleep 2; n=0; for p in /proc/[0-9]*; do tr '\\0' ' ' < $p/cmdline 2>/dev/null | grep -q '^sleep 30[0]' && n=$((n+1)); done; echo left=$n", "left=0");

            UbuntuJobs.Job slow = jobs.start("sleep 301", null, 3000);
            assertTrue("timeout did not end the job: " + slow.status(), slow.await(20_000));
            assertEquals("timed_out", slow.status());

            ByteArrayOutputStream exported = new ByteArrayOutputStream();
            jobs.readFile("hello.sh", exported, 1024);
            assertTrue("export was: " + exported.toString("UTF-8"), exported.toString("UTF-8").startsWith("echo"));
        } finally {
            jobs.stopAll();
            environment.reset();
        }
        assertFalse(environment.isInstalled());
    }
}
