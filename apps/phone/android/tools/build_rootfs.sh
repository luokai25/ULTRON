#!/usr/bin/env bash
# Builds the Ubuntu image that ships inside the APK: Ubuntu Base + Ultron's toolkit + the offline skills library.
# Run as root on a machine of the same architecture:  build_rootfs.sh <assets-dir> <arm64|amd64> [base.tar.gz]
# Output: <assets-dir>/ubuntu-rootfs/<abi>.txz with <abi>.id and <abi>.size next to it.
set -euo pipefail

ASSETS="$(mkdir -p "$1" && cd "$1" && pwd)"
ARCH="$2"
BASE_TAR="${3:-}"
case "$ARCH" in arm64) ABI=arm64-v8a ;; amd64) ABI=x86_64 ;; *) echo "arch must be arm64 or amd64" >&2; exit 2 ;; esac
HERE="$(cd "$(dirname "$0")" && pwd)"
PACKAGES="$HERE/../app/src/main/assets/ubuntu/packages.txt"
VERSION=24.04.5
RELEASE=https://cdimage.ubuntu.com/ubuntu-base/releases/24.04/release
SKILLS_REPO=https://github.com/luokai25/ai-agent-skills-by-luo-kai.git
SKILLS_COMMIT=063ce08e8cd59605f0d11a3a8cab674d491fb236

WORK="$(mktemp -d)"
ROOT="$WORK/rootfs"
mkdir -p "$ROOT"
cleanup() {
  for m in dev/pts dev sys proc; do mountpoint -q "$ROOT/$m" && umount -l "$ROOT/$m"; done
  rm -rf --one-file-system "$WORK"
}
trap cleanup EXIT

if [ -z "$BASE_TAR" ]; then
  NAME="ubuntu-base-$VERSION-base-$ARCH.tar.gz"
  BASE_TAR="$WORK/$NAME"
  curl -fsSL --retry 3 -o "$BASE_TAR" "$RELEASE/$NAME"
  curl -fsSL --retry 3 "$RELEASE/SHA256SUMS" | grep -F "*$NAME" | (cd "$WORK" && sha256sum -c -)
fi
if [ -d "$BASE_TAR" ]; then cp -a "$BASE_TAR/." "$ROOT/"; else tar -xzf "$BASE_TAR" -C "$ROOT"; fi

mount -t proc proc "$ROOT/proc"
mount --rbind /sys "$ROOT/sys"; mount --make-rslave "$ROOT/sys"
mount --rbind /dev "$ROOT/dev"; mount --make-rslave "$ROOT/dev"
rm -f "$ROOT/etc/resolv.conf"
cp /etc/resolv.conf "$ROOT/etc/resolv.conf"
# A service must never start while the image is being built.
printf '#!/bin/sh\nexit 101\n' > "$ROOT/usr/sbin/policy-rc.d"
chmod +x "$ROOT/usr/sbin/policy-rc.d"
if ! grep -rqsw universe "$ROOT/etc/apt/sources.list" "$ROOT/etc/apt/sources.list.d"; then
  sed -i -E 's/^(deb .* main)$/\1 universe/' "$ROOT/etc/apt/sources.list"
fi

LIST="$(grep -vE '^\s*(#|$)' "$PACKAGES" | tr '\n' ' ')"
in_root() { chroot "$ROOT" /usr/bin/env -i HOME=/root PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin LANG=C.UTF-8 DEBIAN_FRONTEND=noninteractive "$@"; }
echo "[$SECONDS s] update"
in_root apt-get -o Acquire::Retries=3 update
# shellcheck disable=SC2086
in_root apt-get -o Acquire::Retries=3 install -y --no-install-recommends $LIST
if [ -n "${PIP_CERT_FILE:-}" ]; then cp "$PIP_CERT_FILE" "$ROOT/tmp/pip-ca.crt"; fi
in_root ${PIP_CERT_FILE:+PIP_CERT=/tmp/pip-ca.crt} pip install --break-system-packages --no-cache-dir python-pptx==1.0.2

echo "[$SECONDS s] skills"
# The offline skills library: every indexed skill of the owner's catalogue, without proprietary-licensed ones.
git init -q "$WORK/skills"
git -C "$WORK/skills" fetch -q --depth 1 "$SKILLS_REPO" "$SKILLS_COMMIT"
git -C "$WORK/skills" checkout -q --detach FETCH_HEAD
python3 "$HERE/pack_skills.py" "$WORK/skills" "$ROOT/opt/ultron/library"

mkdir -p "$ROOT/var/lib/ultron"
touch "$ROOT/var/lib/ultron/toolkit-core"
in_root apt-get clean
rm -rf "$ROOT"/var/lib/apt/lists/* "$ROOT"/var/cache/apt/*.bin "$ROOT"/tmp/* "$ROOT"/usr/share/man/* "$ROOT/usr/sbin/policy-rc.d" "$ROOT"/var/log/*.log
find "$ROOT/usr/share/doc" -type f ! -name copyright -delete
# No screen or GPU exists inside the app, so the graphics drivers ffmpeg drags in are never loaded. Only the
# files go; the package database stays consistent, so apt keeps working.
rm -rf "$ROOT"/usr/lib/*/dri/*.so "$ROOT"/usr/lib/*/libLLVM*.so* "$ROOT"/usr/lib/llvm-*/lib/libLLVM*.so* "$ROOT"/usr/lib/*/libgallium*.so
cp "$WORK/skills/SOURCES.md" "$ROOT/opt/ultron/library/SOURCES.md"
find "$ROOT/usr" -depth -type d -name __pycache__ -exec rm -rf {} +
for m in dev sys proc; do umount -R -l "$ROOT/$m"; done

echo "[$SECONDS s] compress"
OUT="$ASSETS/ubuntu-rootfs"
mkdir -p "$OUT"
du -sb "$ROOT" | cut -f1 > "$OUT/$ABI.size"
# A 16 MiB dictionary keeps the memory needed to unpack on a phone small.
tar --numeric-owner --sort=name -C "$ROOT" -cf - . | xz -T0 --lzma2=preset="${XZ_PRESET:-9}",dict=16MiB > "$OUT/$ABI.txz"
sha256sum "$OUT/$ABI.txz" | cut -c1-16 > "$OUT/$ABI.id"
chmod 644 "$OUT"/*
echo "Image $ABI: $(du -h "$OUT/$ABI.txz" | cut -f1) compressed, $(( $(cat "$OUT/$ABI.size") / 1024 / 1024 )) MiB unpacked, id $(cat "$OUT/$ABI.id")"
