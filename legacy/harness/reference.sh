#!/usr/bin/env bash
# Takes a reference screenshot of a staged legacy app in a modern Chromium at the TV's
# 1280x720 CSS viewport, served the same way as legacy/check.sh (127.0.0.1, harness
# Tizen stub). Uses legacy/tests/modern-session.py, the chromium63-session code with a
# modern binary, so the network lock and the screenshot are the same as Chromium 63's.
# Skips cleanly when no modern Chromium is found. Set MODERN_CHROMIUM to pick one.
# Usage: legacy/harness/reference.sh [out-dir] [wait-seconds]   (defaults legacy/.out/main, 8)
# Screenshot: <out-dir>/check/reference.png
set -euo pipefail

LEGACY_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
OUT="$(realpath -m "${1:-$LEGACY_DIR/.out/main}")"
WAIT="${2:-8}"
STAGE="$OUT/tizen"
REPORT_DIR="$OUT/check"
# The CSS viewport a TV lays the app out at (packages/web/src/lib/tv.ts: width=1280).
TV_VIEWPORT="1280x720"

. "$LEGACY_DIR/env.sh"
. "$LEGACY_DIR/harness/start-server.sh"

find_chromium() {
  if [ -n "${MODERN_CHROMIUM:-}" ]; then echo "$MODERN_CHROMIUM"; return; fi
  local candidate
  for candidate in chromium chromium-browser google-chrome google-chrome-stable; do
    if command -v "$candidate" > /dev/null; then command -v "$candidate"; return; fi
  done
  for candidate in "$HOME"/.cache/ms-playwright/chromium-*/chrome-linux64/chrome; do
    if [ -x "$candidate" ]; then echo "$candidate"; return; fi
  done
}

BROWSER="$(find_chromium)"
if [ -z "$BROWSER" ]; then
  echo "reference: no modern Chromium found (set MODERN_CHROMIUM); skipped"
  exit 0
fi
if [ ! -f "$STAGE/index.html" ]; then
  echo "reference: no staged app in $STAGE; run legacy/build.sh first" >&2
  exit 2
fi
mkdir -p "$REPORT_DIR"
rm -f "$REPORT_DIR/reference.png"
trap stop_server EXIT
start_server "$STAGE" "$REPORT_DIR/reference-server.log"
echo "== reference screenshot of $SERVER_URL in $BROWSER, viewport $TV_VIEWPORT"

printf '%s\n' 'wait-for 30 #root > *' "wait $WAIT" \
  "screenshot $REPORT_DIR/reference.png" 'quit' |
  timeout 180 nice -n 10 python3 -I "$LEGACY_DIR/tests/modern-session.py" \
    --browser "$BROWSER" --viewport "$TV_VIEWPORT" "${SERVER_URL}index.html" \
    > "$REPORT_DIR/reference-browser.log" 2>&1 || true

if [ -f "$REPORT_DIR/reference.png" ]; then
  echo "== saved $REPORT_DIR/reference.png"
else
  echo "reference: no screenshot; see $REPORT_DIR/reference-browser.log" >&2
  exit 1
fi
