#!/usr/bin/env bash
# Unpacks a built image as an ordinary user, runs it with proot and executes every example in every core skill.
# This is how the arm64 image that phones get is exercised before it ships (Android's own limits are covered by the
# emulator test). Usage: check_rootfs.sh <image.txz>
set -euo pipefail

IMAGE="$(readlink -f "$1")"
HERE="$(cd "$(dirname "$0")" && pwd)"
ASSETS="$HERE/../app/src/main/assets/ubuntu"
WORK="$(mktemp -d)"
trap 'chmod -R u+rwX "$WORK" 2>/dev/null; rm -rf "$WORK"' EXIT

bash "$HERE/build_proot.sh" "$WORK/engine" >/dev/null 2>&1
mkdir -p "$WORK/rootfs" "$WORK/tmp"
tar -xJf "$IMAGE" -C "$WORK/rootfs" --no-same-owner
chmod -R u+rwX "$WORK/rootfs"
mkdir -p "$WORK/rootfs/opt/ultron"
cp -R "$ASSETS/skills" "$ASSETS/packages.txt" "$WORK/rootfs/opt/ultron/"
install -m 755 "$ASSETS/ultron-tool" "$ASSETS/ultron-skill" "$ASSETS/ultron-setup" "$WORK/rootfs/usr/local/bin/"

export PROOT_LOADER="$WORK/engine/libproot-loader.so" PROOT_TMP_DIR="$WORK/tmp"
in_ubuntu() {
  timeout 300 "$WORK/engine/libproot.so" --kill-on-exit --link2symlink --sysvipc -L -0 -r "$WORK/rootfs" \
    -b /dev -b /proc -b /sys -b "$WORK/rootfs/tmp:/dev/shm" -w /root /usr/bin/env -i HOME=/root \
    PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin TERM=dumb LANG=C.UTF-8 MPLBACKEND=Agg /bin/bash -lc "$1" </dev/null
}

python3 - "$ASSETS/skills" "$WORK/rootfs/root/workspace" <<'PY'
import re, sys
from pathlib import Path
for skill in sorted(Path(sys.argv[1]).iterdir()):
    folder = Path(sys.argv[2]) / f"skill-{skill.name}"
    folder.mkdir(parents=True, exist_ok=True)
    blocks = re.findall(r"(?ms)^```(bash|python)\n(.*?)^```$", (skill / "SKILL.md").read_text(encoding="utf-8"))
    for number, (language, body) in enumerate(blocks):
        name = f"example{number}." + ("py" if language == "python" else "sh")
        (folder / name).write_text(body if language == "python" else "set -e\n" + body, encoding="utf-8")
PY

failed=0; total=0
for file in "$WORK"/rootfs/root/workspace/skill-*/example*; do
  total=$((total + 1))
  folder="$(basename "$(dirname "$file")")"; name="$(basename "$file")"
  run=bash; [[ "$name" == *.py ]] && run=python3
  if output="$(in_ubuntu "cd /root/workspace/$folder && $run $name" 2>&1)"; then
    echo "PASS $folder $name"
  else
    failed=$((failed + 1))
    echo "::error::FAIL $folder $name: $(tail -c 600 <<<"$output" | tr '\n' ' ')"
  fi
done
echo "$((total - failed)) of $total skill examples passed"
[ "$failed" = 0 ] && [ "$total" -ge 15 ]
