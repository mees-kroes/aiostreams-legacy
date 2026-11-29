#!/usr/bin/env bash
# Serves a staged legacy app on 127.0.0.1 (with the harness Tizen stub) and loads it in
# Chromium 63 through chromium63-check at the TV's 1280x720 CSS viewport. Prints the
# report and saves it with a screenshot of the end of the wait.
# Usage: legacy/check.sh [out-dir] [wait-seconds]   (defaults legacy/.out/main, 20)
# Report: <out-dir>/check/chromium63.txt, screenshot <out-dir>/check/chromium63.png.
# Exit code is chromium63-check's (0 = PASS).
set -euo pipefail

LEGACY_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
OUT="$(realpath -m "${1:-$LEGACY_DIR/.out/main}")"
WAIT="${2:-20}"
CHECK="/home/user/tools/chromium-63/bin/chromium63-check"
STAGE="$OUT/tizen"
# The CSS viewport a TV lays the app out at (packages/web/src/lib/tv.ts: width=1280).
TV_VIEWPORT="1280x720"
REPORT_DIR="$OUT/check"

. "$LEGACY_DIR/env.sh"
. "$LEGACY_DIR/harness/start-server.sh"

if [ ! -f "$STAGE/index.html" ]; then
  echo "legacy/check.sh: no staged app in $STAGE; run legacy/build.sh first" >&2
  exit 2
fi
if [ ! -x "$CHECK" ]; then
  echo "legacy/check.sh: $CHECK not found (see /home/user/tools/chromium-63/README.md)" >&2
  exit 2
fi
mkdir -p "$REPORT_DIR"

trap stop_server EXIT
start_server "$STAGE" "$REPORT_DIR/server.log"
echo "== Chromium 63 check of $SERVER_URL ($STAGE), viewport $TV_VIEWPORT, wait ${WAIT}s"

status=0
nice -n 10 "$CHECK" --wait "$WAIT" --viewport "$TV_VIEWPORT" \
  --screenshot "$REPORT_DIR/chromium63.png" "${SERVER_URL}index.html" \
  > "$REPORT_DIR/chromium63.txt" 2>&1 || status=$?
cat "$REPORT_DIR/chromium63.txt"
echo "== report saved to $REPORT_DIR/chromium63.txt"
# Screens past the first one: legacy/tests/walk.sh drives chromium63-session with the
# remote keys (Back included) and saves one screenshot per step.
echo "== screens past the first: legacy/tests/walk.sh (see legacy/README.md)"
exit "$status"
