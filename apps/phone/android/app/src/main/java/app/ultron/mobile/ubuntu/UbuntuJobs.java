package app.ultron.mobile.ubuntu;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;

/** Commands running in Ubuntu. Short ones are awaited; long ones (servers, builds) keep running and are polled. */
public final class UbuntuJobs {
    private static final int HEAD = 8 * 1024;
    private static final int TAIL = 24 * 1024;
    private static final int MAX_RUNNING = 6;
    private static final int MAX_REMEMBERED = 30;

    public interface Listener { void changed(Job job, int running); }

    public static final class Job {
        public final String id;
        public final String command;
        public final long startedAt = System.currentTimeMillis();
        private final ByteArrayOutputStream head = new ByteArrayOutputStream();
        private final byte[] tail = new byte[TAIL];
        private long total;
        private volatile String status = "running";
        private volatile int exitCode = -1;
        private volatile long endedAt;
        private volatile UbuntuEnvironment.Running run;
        private volatile String stopReason;
        private final java.util.concurrent.CountDownLatch done = new java.util.concurrent.CountDownLatch(1);

        private Job(String id, String command) {
            this.id = id;
            this.command = command;
        }

        public String status() { return status; }
        public int exitCode() { return exitCode; }
        public long elapsedMs() { return (endedAt == 0 ? System.currentTimeMillis() : endedAt) - startedAt; }

        private synchronized void append(byte[] data, int length) {
            int toHead = Math.max(0, Math.min(length, HEAD - head.size()));
            head.write(data, 0, toHead);
            for (int i = toHead; i < length; i++) tail[(int) ((total + i - toHead) % TAIL)] = data[i];
            total += length - toHead;
        }

        public synchronized String output() {
            String start = new String(head.toByteArray(), StandardCharsets.UTF_8);
            if (total == 0) return start;
            int kept = (int) Math.min(total, TAIL);
            byte[] end = new byte[kept];
            long first = total - kept;
            for (int i = 0; i < kept; i++) end[i] = tail[(int) ((first + i) % TAIL)];
            String gap = total > TAIL ? "\n[... " + (total - TAIL) + " bytes omitted ...]\n" : "";
            return start + gap + new String(end, StandardCharsets.UTF_8);
        }

        public boolean await(long ms) throws InterruptedException { return done.await(ms, TimeUnit.MILLISECONDS); }
    }

    private final UbuntuEnvironment environment;
    private final Listener listener;
    private final Map<String, Job> jobs = new LinkedHashMap<>();
    private final AtomicInteger counter = new AtomicInteger();

    public UbuntuJobs(UbuntuEnvironment environment, Listener listener) {
        this.environment = environment;
        this.listener = listener;
    }

    public synchronized int running() {
        int count = 0;
        for (Job job : jobs.values()) if (job.status.equals("running")) count++;
        return count;
    }

    public synchronized Job get(String id) { return jobs.get(id); }

    public synchronized List<Job> list() { return new ArrayList<>(jobs.values()); }

    /** Runs a shell command line in a login shell inside Ubuntu. */
    public Job start(String command, String workdir, long timeoutMs) throws IOException {
        if (command == null || command.trim().isEmpty() || command.length() > 32_000 || command.indexOf('\0') >= 0) {
            throw new IOException("A command of at most 32,000 characters is required.");
        }
        final Job job;
        synchronized (this) {
            if (running() >= MAX_RUNNING) throw new IOException("Too many Ubuntu jobs are running. Stop one first.");
            java.util.Iterator<Job> old = jobs.values().iterator();
            while (jobs.size() >= MAX_REMEMBERED && old.hasNext()) if (!old.next().status.equals("running")) old.remove();
            job = new Job("u" + Long.toString(System.currentTimeMillis(), 36) + "-" + counter.incrementAndGet(), command);
            List<String> argv = new ArrayList<>();
            argv.add("/bin/bash");
            argv.add("-lc");
            argv.add(command);
            job.run = environment.start(workdir, argv, true);
            jobs.put(job.id, job);
        }
        final Process process = job.run.process;
        try { process.getOutputStream().close(); } catch (IOException ignored) { }
        Thread reader = new Thread(() -> {
            byte[] buffer = new byte[4096];
            try (InputStream input = process.getInputStream()) {
                int count;
                while ((count = input.read(buffer)) != -1) job.append(buffer, count);
            } catch (IOException ignored) { }
        }, "ultron-ubuntu-output");
        reader.start();
        new Thread(() -> {
            try {
                if (!process.waitFor(timeoutMs, TimeUnit.MILLISECONDS)) {
                    job.stopReason = "timed_out";
                    job.run.kill();
                }
                job.exitCode = process.waitFor();
                reader.join(2000);
            } catch (InterruptedException interrupted) {
                job.stopReason = "stopped";
                job.run.kill();
            }
            job.run.release();
            job.endedAt = System.currentTimeMillis();
            job.status = job.stopReason != null ? job.stopReason : job.exitCode == 0 ? "succeeded" : "failed";
            job.done.countDown();
            listener.changed(job, running());
        }, "ultron-ubuntu-wait").start();
        listener.changed(job, running());
        return job;
    }

    public boolean stop(String id) {
        Job job = get(id);
        if (job == null || !job.status.equals("running")) return false;
        job.stopReason = "stopped";
        job.run.kill();
        return true;
    }

    public void stopAll() { for (Job job : list()) stop(job.id); }

    // ---------------------------------------------------------------- files

    /** Writes a file inside Ubuntu. The path travels as an argument and the content on stdin. */
    public void writeFile(String path, byte[] content, boolean append) throws Exception {
        writeFile(path, new java.io.ByteArrayInputStream(content), append);
    }

    public void writeFile(String path, InputStream content, boolean append) throws Exception {
        List<String> argv = new ArrayList<>();
        argv.add("/bin/sh");
        argv.add("-c");
        argv.add("mkdir -p \"$(dirname -- \"$1\")\" && cat " + (append ? ">>" : ">") + " \"$1\"");
        argv.add("sh");
        argv.add(UbuntuEnvironment.guestPath(path));
        ByteArrayOutputStream errors = new ByteArrayOutputStream();
        UbuntuEnvironment.Running run = environment.start("/", argv, true);
        Process process = run.process;
        Thread drain = drain(process.getInputStream(), errors, 4096);
        try (OutputStream input = process.getOutputStream()) {
            byte[] buffer = new byte[64 * 1024];
            int count;
            while ((count = content.read(buffer)) != -1) input.write(buffer, 0, count);
        }
        finish(run, drain, errors);
    }

    /** Streams a file (or a directory listing) from Ubuntu into output, refusing more than maxBytes. */
    public long readFile(String path, OutputStream output, long maxBytes) throws Exception {
        List<String> argv = new ArrayList<>();
        argv.add("/bin/sh");
        argv.add("-c");
        argv.add("if [ -d \"$1\" ]; then ls -la -- \"$1\"; elif [ -f \"$1\" ]; then cat -- \"$1\"; else echo \"No such file: $1\" >&2; exit 1; fi");
        argv.add("sh");
        argv.add(UbuntuEnvironment.guestPath(path));
        UbuntuEnvironment.Running run = environment.start("/", argv, false);
        Process process = run.process;
        ByteArrayOutputStream errors = new ByteArrayOutputStream();
        Thread drain = drain(process.getErrorStream(), errors, 4096);
        process.getOutputStream().close();
        long total = 0;
        try (InputStream input = process.getInputStream()) {
            byte[] buffer = new byte[64 * 1024];
            int count;
            while ((count = input.read(buffer)) != -1) {
                total += count;
                if (total > maxBytes) {
                    run.kill();
                    run.release();
                    throw new IOException("The file is larger than " + (maxBytes / 1024) + " KB.");
                }
                output.write(buffer, 0, count);
            }
        }
        finish(run, drain, errors);
        return total;
    }

    private static Thread drain(InputStream input, ByteArrayOutputStream sink, int limit) {
        Thread thread = new Thread(() -> {
            byte[] buffer = new byte[1024];
            try {
                int count;
                while ((count = input.read(buffer)) != -1) if (sink.size() < limit) sink.write(buffer, 0, count);
            } catch (IOException ignored) { }
        });
        thread.start();
        return thread;
    }

    private static void finish(UbuntuEnvironment.Running run, Thread drain, ByteArrayOutputStream errors) throws Exception {
        Process process = run.process;
        boolean ended = process.waitFor(5, TimeUnit.MINUTES);
        if (!ended) run.kill();
        run.release();
        if (!ended) throw new IOException("The file operation timed out.");
        drain.join(2000);
        if (process.exitValue() != 0) throw new IOException(new String(errors.toByteArray(), StandardCharsets.UTF_8).trim());
    }
}
