# Ultron's Ubuntu

- /root/workspace  your working folder (commands start here)
- /root/inbox      files the owner sent in from the phone
- /root/outbox     put finished files here, then send them to the phone with ubuntu.send
- /root/tools      tools you built with ultron-tool
- /root/skills     skills you wrote with ultron-skill (core skills: /opt/ultron/skills)

Build a tool once, reuse it: `ultron-tool new NAME "what it does" <<'EOF' ... EOF`, then `ultron-tool list`.
Missing something? `apt-get install -y PACKAGE` or `pip install PACKAGE`.
Servers: run them as background jobs on 127.0.0.1 and open them on the phone with ubuntu.open.
There is no screen, no systemd and no real root; services are plain processes.
Skills: `ultron-skill list`, `ultron-skill search WORDS`, `ultron-skill show NAME`.
