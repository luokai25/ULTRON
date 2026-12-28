# Ultron's Ubuntu

A real Ubuntu 24.04 (Ubuntu Base from Canonical) inside the app, run with [proot](https://github.com/termux/proot). No root, no server, no second app.

## Set up

Settings → **Ultron's Ubuntu** → **Install Ubuntu**. It downloads about 30 MB, checks it against Canonical's SHA-256 list, unpacks it and installs the toolkit (Python with document, data and chart libraries, git, curl, SQLite). **Add dev & media tools** adds a compiler, Node.js, ffmpeg, ImageMagick and pandoc. Allow about 1 GB with the toolkit, more with the extras.

## What Ultron can do with it

| Tool | What it does | Asks first |
| --- | --- | --- |
| `ubuntu.exec` | Run a command; long ones and servers keep running as jobs | Yes |
| `ubuntu.job` | Check, wait for or stop a job | No |
| `ubuntu.write` / `ubuntu.read` | Write and read files inside Ubuntu | No |
| `ubuntu.send` | Save a file to the phone's Downloads, or open the share sheet | Yes |
| `ubuntu.import` | The owner picks a phone file to hand over | The file picker |
| `ubuntu.open` | Open a web app served on `127.0.0.1` in the phone's browser | No |

Ultron builds his own reusable tools with `ultron-tool`; they live in `/root/tools`, survive reinstalls and are listed to him at the start of each task.

A task can take up to 24 steps in one turn (8 without Ubuntu).

## Approval and safety

- The approval dialog offers **Allow once**, **Trust 30 min** and **Cancel**. Only that native dialog can grant trust; the web layer can only end it. Trust is forgotten when the app restarts.
- Ubuntu sees its own files, not the app's keys, chats or other apps. Paths and links are resolved inside Ubuntu.
- proot is not a hardened security boundary: commands run with the app's own Android identity. Do not run untrusted programs, and be careful with **Trust** while Ultron is reading web pages or emails, because text in them could try to steer him.
- Commands can use the network.

## How it works

Android only lets an app execute files shipped inside its APK. `android/tools/build_proot.sh` compiles proot and its loader from pinned source during the Gradle build, and they ship as `libproot.so` and `libproot-loader.so`. Programs inside Ubuntu are loaded by that loader, so they run from app storage.

`UbuntuEnvironment`, `UbuntuJobs` and `TarExtractor` are plain Java. `.github/workflows/ubuntu-environment.yml` installs and uses Ubuntu inside the app on an Android 14 emulator.

## Limits

- Android may stop long jobs when the app is closed by the system or force-stopped; a notification is shown while jobs run. Some phones also limit background child processes.
- No graphical desktop, no systemd, no Docker.
- arm64 and x86_64 only.

The older Termux runtime (`UltronRuntimePlugin`) is separate; its bootstrap was never published.
