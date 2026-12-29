---
name: web-apps
description: Build a website or small web app and show it on the phone
---
# Web apps

Write the files, serve them on 127.0.0.1 as a background job (`"background":true`), check with curl, then open
with ubuntu.open. Make pages responsive: `<meta name="viewport" content="width=device-width, initial-scale=1">`.

```bash
mkdir -p site && cd site
cat > index.html <<'H'
<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Ultron site</title><h1>It works</h1>
H
python3 -m http.server 8137 --bind 127.0.0.1 >/dev/null 2>&1 &
server=$!
sleep 2
curl -sf http://127.0.0.1:8137/ | grep -q "It works"
kill $server
```

A server with logic, in Node:

```bash
cat > app.js <<'J'
require("http").createServer((q, s) => s.end(JSON.stringify({ ok: true, path: q.url }))).listen(8138, "127.0.0.1");
J
node app.js & server=$!
sleep 2
curl -sf http://127.0.0.1:8138/hi | jq -e .ok
kill $server
```

To give the owner the site as a file: `zip -r /root/outbox/site.zip site`.
