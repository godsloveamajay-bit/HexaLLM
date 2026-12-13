#!/usr/bin/env bash
# Build the embedded backend sidecar and drop it where Tauri expects it.
#
#   backend/build_sidecar.sh [target-triple]
#
# Result: frontend/src-tauri/binaries/hexallm-backend-<target-triple>
# On macOS pass `universal-apple-darwin` (or set TARGET_TRIPLE) to produce a
# universal2 binary for `tauri build --target universal-apple-darwin`.
set -euo pipefail
cd "$(dirname "$0")"

TARGET_TRIPLE="${1:-${TARGET_TRIPLE:-}}"

VENV="${VENV:-./venv}"
PY="${PY:-$VENV/bin/python}"
if [ ! -x "$PY" ]; then
  PY="$(command -v python3)"
fi

if ! "$PY" -c "import PyInstaller" >/dev/null 2>&1; then
  echo ">> installing PyInstaller into build env"
  "$PY" -m pip install --quiet "pyinstaller>=6.11"
fi

PYI_TARGET_ARCH=""
if [ "$TARGET_TRIPLE" = "universal-apple-darwin" ]; then
  PYI_TARGET_ARCH="universal2"
fi

echo ">> building sidecar (this takes a few minutes)"
rm -rf build/pyinstaller dist/hexallm-backend
PYI_TARGET_ARCH="$PYI_TARGET_ARCH" "$PY" -m PyInstaller \
  --noconfirm --clean \
  --distpath dist \
  --workpath build/pyinstaller \
  hexallm_backend.spec

TRIPLE="${TARGET_TRIPLE:-$(rustc -vV | awk '/^host:/ {print $2}')}"
DEST="../frontend/src-tauri/binaries"
mkdir -p "$DEST"
BIN="dist/hexallm-backend"
if [ -f "$BIN.exe" ]; then BIN="$BIN.exe"; fi

OUT="$DEST/hexallm-backend-$TRIPLE"
if [ -f "$BIN.exe" ]; then OUT="$OUT.exe"; fi
cp "$BIN" "$OUT"
echo ">> sidecar written to $OUT ($(du -h "$OUT" | cut -f1))"
