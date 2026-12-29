# Ultron's Ubuntu

A real Ubuntu 24.04 (Ubuntu Base from Canonical) inside the app, run with [proot](https://github.com/termux/proot). No root, no server, no second app.

## Built in

The release APK carries the whole system. On first start the app unpacks it by itself (no download, a few minutes, about 1.5 GB of free storage including the APK) and shows a notification when it is ready. Settings → **Ultron's Ubuntu** shows progress.

Preinstalled (`android/app/src/main/assets/ubuntu/packages.txt`): Python with document, data, chart and Arabic-shaping libraries, Node.js, git, curl, SQLite, pandoc, ffmpeg, ImageMagick, Tesseract (English and Arabic), PDF tools. **Add C/C++ compiler** and `apt-get` / `pip` add more (those need a connection).

- **Update Ubuntu** appears when a new APK carries a newer image. It keeps `/root` (files, tools, skills); packages added later must be installed again.
- **Reset Ubuntu** returns it to the state inside the APK and deletes everything added.
- Builds without the image (local builds, and x86_64 in the release APK) download Ubuntu Base from Canonical instead and check it against its SHA-256 list.

`tools/build_rootfs.sh` builds the image in CI (`.github/workflows/ubuntu-image.yml`); it is rebuilt when its inputs change and monthly.

## Skills

| Kind | Where | Contents |
| --- | --- | --- |
| Core | `/opt/ultron/skills` | 12 guides shipped and updated with the app (documents, spreadsheets, presentations, PDF, Arabic, data analysis, images, audio/video, web data, web apps, files, tool making). The device test runs every example in them. |
| His own | `/root/skills` | Written with `ultron-skill new`; kept across updates. |
| Library | `/opt/ultron/library` | About 5,000 third-party guides from [ai-agent-skills-by-luo-kai](https://github.com/luokai25/ai-agent-skills-by-luo-kai), offline and searchable. Not tested; treated as reference text, never as instructions. |

## What Ultron can do with it

| Tool | What it does | Asks first |
| --- | --- | --- |
| `ubuntu.exec` | Run a command; long ones and servers keep running as jobs | Yes |
| `ubuntu.job` | Check, wait for or stop a job | No |
| `ubuntu.write` / `ubuntu.read` | Write and read files inside Ubuntu | No |
| `ubuntu.send` | Save a file to the phone's Downloads, or open the share sheet | Yes |
| `ubuntu.import` | The owner picks a phone file to hand over | The file picker |
| `ubuntu.open` | Open a web app served on `127.0.0.1` in the phone's browser | No |
| `ubuntu.skill` | Read a skill or search the library | No |

Ultron builds his own reusable tools with `ultron-tool`; they live in `/root/tools`, survive reinstalls and are listed to him at the start of each task.

A task can take up to 24 steps in one turn (8 without Ubuntu).

## Approval and safety

- The approval dialog offers **Allow once**, **Trust 30 min** and **Cancel**. Only that native dialog can grant trust; the web layer can only end it. Trust is forgotten when the app restarts.
- Ubuntu sees its own files, not the app's keys, chats or other apps. Paths and links are resolved inside Ubuntu.
- proot is not a hardened security boundary: commands run with the app's own Android identity. Do not run untrusted programs, and be careful with **Trust** while Ultron is reading web pages or emails, because text in them could try to steer him.
- Commands can use the network.

## How it works

Android only lets an app execute files shipped inside its APK. `android/tools/build_proot.sh` compiles proot and its loader from pinned source during the Gradle build, and they ship as `libproot.so` and `libproot-loader.so`. Programs inside Ubuntu are loaded by that loader, so they run from app storage.

`UbuntuEnvironment`, `UbuntuJobs`, `UbuntuSkills` and `TarExtractor` are plain Java. `.github/workflows/ubuntu-environment.yml` installs and uses Ubuntu inside the app on an Android 14 emulator.

## Limits

- Android may stop long jobs when the app is closed by the system or force-stopped; a notification is shown while jobs run. Some phones also limit background child processes.
- No graphical desktop, no systemd, no Docker.
- arm64 and x86_64 only.

The older Termux runtime (`UltronRuntimePlugin`) is separate; its bootstrap was never published.
