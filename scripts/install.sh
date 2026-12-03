#!/usr/bin/env bash
# Build Annotate from source and install it. Run this after you change something:
#   scripts/install.sh              # installs to /Applications
#   scripts/install.sh --dest DIR   # installs somewhere else (e.g. ~/Applications)
# Replaces any existing copy and quits it first if it's running.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DEST="/Applications"
while [[ $# -gt 0 ]]; do
  case "$1" in
    --dest) DEST="${2:?--dest needs a directory}"; shift 2 ;;
    -h|--help) sed -n '2,6p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "Unknown option: $1" >&2; exit 2 ;;
  esac
done

fail() { echo "error: $*" >&2; exit 1; }

[[ "$(uname -s)" == "Darwin" ]] || fail "Annotate is a macOS app."
[[ "$(uname -m)" == "arm64" ]] || fail "this build targets Apple silicon (arm64); this Mac is $(uname -m)."
command -v bun   >/dev/null || fail "bun is required (https://bun.sh)."
command -v cargo >/dev/null || fail "Rust is required (https://rustup.rs)."
xcode-select -p  >/dev/null 2>&1 || fail "Xcode command line tools are required: xcode-select --install"

cd "$ROOT"
echo "==> Installing dependencies"
bun install --frozen-lockfile

echo "==> Building (the first Rust build takes a few minutes)"
# "-" = ad-hoc sign the whole bundle (no Apple account needed); fine for an app built on this Mac.
APPLE_SIGNING_IDENTITY="${APPLE_SIGNING_IDENTITY:--}" bun run tauri build --target aarch64-apple-darwin --bundles app

APP="$ROOT/src-tauri/target/aarch64-apple-darwin/release/bundle/macos/Annotate.app"
[[ -d "$APP" ]] || fail "build finished but $APP was not produced."

mkdir -p "$DEST"
if pgrep -x annotate >/dev/null 2>&1; then
  echo "==> Quitting the running Annotate"
  osascript -e 'tell application id "com.matt.annotate" to quit' >/dev/null 2>&1 || true
  for _ in $(seq 1 30); do pgrep -x annotate >/dev/null 2>&1 || break; sleep 0.2; done
  pkill -x annotate 2>/dev/null || true
fi

echo "==> Installing to $DEST/Annotate.app"
rm -rf "$DEST/Annotate.app"
cp -R "$APP" "$DEST/Annotate.app"
# Built locally, so it was never downloaded; make sure macOS doesn't treat it as quarantined.
xattr -dr com.apple.quarantine "$DEST/Annotate.app" 2>/dev/null || true

echo "Installed. Open it from $DEST, or run: open \"$DEST/Annotate.app\""
