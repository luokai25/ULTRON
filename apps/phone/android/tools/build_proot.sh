#!/usr/bin/env bash
# Builds proot (termux fork) as two "native libraries" for the APK:
#   libproot.so         the proot program
#   libproot-loader.so  the loader proot uses to start programs inside Ubuntu
# Android only lets an app execute files from its nativeLibraryDir, so both must ship inside the APK.
#
# Usage: build_proot.sh <out-dir> [CC] [STRIP] [OBJCOPY] [OBJDUMP]
# Sources are pinned: a commit for proot, a SHA-256 for talloc. No binaries are committed to the repository.
set -euo pipefail

OUT="$(mkdir -p "$1" && cd "$1" && pwd)"
# Clang by default, as the Android build uses: a GCC-built proot crashes every program on arm64.
CC_BIN="${2:-clang}"
STRIP_BIN="${3:-strip}"
OBJCOPY_BIN="${4:-objcopy}"
OBJDUMP_BIN="${5:-objdump}"

PROOT_COMMIT="60df4f2af2497ca365502827ac1b43cbc459380c"
TALLOC_VERSION="2.4.2"
TALLOC_SHA256="85ecf9e465e20f98f9950a52e9a411e14320bc555fa257d87697b7e7a9b1d8a6"
TALLOC_URL="http://archive.ubuntu.com/ubuntu/pool/main/t/talloc/talloc_${TALLOC_VERSION}.orig.tar.gz"

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

git init -q "$WORK/proot"
git -C "$WORK/proot" fetch -q --depth 1 https://github.com/termux/proot.git "$PROOT_COMMIT"
git -C "$WORK/proot" checkout -q --detach FETCH_HEAD
# One small fix of our own: translate the epoll_create call that Android blocks on x86_64 (pandoc needs it).
git -C "$WORK/proot" apply "$(cd "$(dirname "$0")" && pwd)/proot-epoll-create.patch"

curl -fsSL --retry 3 -o "$WORK/talloc.tar.gz" "$TALLOC_URL"
echo "$TALLOC_SHA256  $WORK/talloc.tar.gz" | sha256sum -c - >/dev/null
tar xzf "$WORK/talloc.tar.gz" -C "$WORK"
TALLOC="$WORK/talloc-${TALLOC_VERSION}"

# talloc normally configures itself with waf; on Linux/Android these headers are all it needs.
cat > "$TALLOC/replace.h" <<'H'
#include <errno.h>
#include <stdarg.h>
#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>
#include <limits.h>
#ifndef MIN
#define MIN(a,b) ((a)<(b)?(a):(b))
#endif
#define HAVE_VA_COPY 1
#define HAVE_CONSTRUCTOR_ATTRIBUTE 1
#define TALLOC_BUILD_VERSION_MAJOR 2
#define TALLOC_BUILD_VERSION_MINOR 4
#define TALLOC_BUILD_VERSION_RELEASE 2
#define _PUBLIC_ __attribute__((visibility("default")))
H
"$CC_BIN" -O2 -fPIE -I"$TALLOC" -c "$TALLOC/talloc.c" -o "$WORK/talloc.o"
"${AR:-ar}" rcs "$WORK/libtalloc.a" "$WORK/talloc.o"

make -C "$WORK/proot/src" -j"$(nproc)" V=0 \
  CC="$CC_BIN" STRIP="$STRIP_BIN" OBJCOPY="$OBJCOPY_BIN" OBJDUMP="$OBJDUMP_BIN" \
  CFLAGS="-O2 -I$TALLOC -Wno-unused-parameter -Wno-unused-function -DPROOT_UNBUNDLE_LOADER=\\\"/nonexistent\\\"" \
  LDFLAGS="-L$WORK -ltalloc -Wl,-z,noexecstack -Wl,-z,max-page-size=16384" \
  PROOT_UNBUNDLE_LOADER=/nonexistent HAS_LOADER_32BIT= \
  proot loader/loader

cp "$WORK/proot/src/proot" "$OUT/libproot.so"
cp "$WORK/proot/src/loader/loader" "$OUT/libproot-loader.so"
"$STRIP_BIN" "$OUT/libproot.so" || true
chmod 0755 "$OUT/libproot.so" "$OUT/libproot-loader.so"
ls -l "$OUT/libproot.so" "$OUT/libproot-loader.so"
