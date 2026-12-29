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
import java.util.HashMap;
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

    @Test public void installsUbuntuAndDoesRealWork() throws Exception {
        Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        UbuntuEnvironment environment = new UbuntuEnvironment(new File(context.getFilesDir(), "ubuntu-test"),
            new File(context.getApplicationInfo().nativeLibraryDir));
        assertTrue("the APK must ship an executable proot", environment.engineAvailable());
        Map<String, byte[]> files = new HashMap<>();
        for (String[] pair : new String[][]{{"ultron-setup", "usr/local/bin/ultron-setup"}, {"ultron-tool", "usr/local/bin/ultron-tool"}}) {
            try (InputStream input = context.getAssets().open("ubuntu/" + pair[0])) {
                ByteArrayOutputStream output = new ByteArrayOutputStream();
                byte[] buffer = new byte[4096];
                int count;
                while ((count = input.read(buffer)) != -1) output.write(buffer, 0, count);
                files.put(pair[1], output.toByteArray());
            }
        }
        jobs = new UbuntuJobs(environment, (job, running) -> { });
        try {
            environment.downloadAndInstall(Build.SUPPORTED_ABIS[0], files, (phase, done, total) -> { });
            assertTrue(environment.isInstalled());
            expect("id -u; . /etc/os-release; echo $VERSION_ID", "0\n24.04");

            jobs.writeFile("hello.sh", "echo \"written by the app: $1\"\n".getBytes(StandardCharsets.UTF_8), false);
            expect("bash hello.sh yes", "written by the app: yes");

            File secret = new File(context.getFilesDir(), "ubuntu-test-secret");
            Files.write(secret.toPath(), "TOPSECRET".getBytes(StandardCharsets.UTF_8));
            String probe = run("ln -sf " + secret.getAbsolutePath() + " esc; cat esc " + secret.getAbsolutePath()
                + " /proc/" + android.os.Process.myPid() + "/root" + secret.getAbsolutePath() + " 2>&1").output();
            assertFalse("Ubuntu must not read the app's private files", probe.contains("TOPSECRET"));

            ok("apt-get update && apt-get install -y --no-install-recommends python3-minimal");
            expect("python3 -c 'print(6*7)'", "42");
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
