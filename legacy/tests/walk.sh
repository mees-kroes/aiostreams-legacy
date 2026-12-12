#!/usr/bin/env bash
# Walks the staged legacy TV app through its main screens with remote keys:
# first screen -> server address -> connect -> sign in -> profile pick -> home ->
# move focus -> open a title -> version list -> playback (AVPlay stub) -> player controls
# -> Back home -> search -> settings.
#
# Everything runs inside a private network namespace (only 127.0.0.1 exists): the
# staged app (served with the harness Tizen stub plus an AVPlay call recorder), the
# repo's own AIOStreams server from source with a throwaway database and user, a
# fixture addon with made-up titles, and the browser.
#
# Usage: legacy/tests/walk.sh STAGED_DIR [--browser 56|63|47|modern] [--viewport WxH] [--walk main|scroll|switch|layout]
#   STAGED_DIR: a legacy/build.sh out-dir (uses STAGED_DIR/tizen) or a staged app folder.
#   --browser: default 63. --viewport: CSS viewport, default 1280x720, the size the app
#   lays out at on a TV (packages/web/src/lib/tv.ts sets width=1280; desktop Chromium
#   ignores that meta tag, so the session sets the size). Not for 47: chromium47-session
#   has no --viewport and lays out at 1920x1080.
#   --walk: main (default, walk.py, the screens above), scroll (scroll.py: signs in the
#   same way, then checks that rows and the page follow focus, with lite mode on and off),
#   switch (switch.py: the lite switch's hint and panel in the app, on the first
#   screen, on home and in the player), or layout (layout.py: checks rendered geometry
#   of the docked TV rail, settings 2-col grid, discover card grid, episode list item,
#   and centered modal).
# Output: STAGED_DIR/shots/<browser>/NN-step.png, walk.txt (log), walk.json.
#   --walk scroll: STAGED_DIR/shots/scroll-<browser>/, scroll.txt (log), scroll.json.
#   --walk switch: STAGED_DIR/shots/switch-<browser>/, switch.txt (log), switch.json.
#   --walk layout: STAGED_DIR/shots/layout-<browser>/, layout.txt (log), layout.json.
# Exit code: 0 every step reached, 1 a step was not reached, 2 bad arguments,
# 3 modern browser asked for but none installed (skipped).
set -euo pipefail

TESTS_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
LEGACY_DIR="$(cd "$TESTS_DIR/.." && pwd)"
SELF="$TESTS_DIR/walk.sh"

usage() {
  echo "Usage: legacy/tests/walk.sh STAGED_DIR [--browser 56|63|47|modern] [--viewport WxH] [--walk main|scroll|switch|layout]" >&2
  exit 2
}

STAGED="" BROWSER="63" VIEWPORT="1280x720" WALK="main"
while [ $# -gt 0 ]; do
  case "$1" in
    --browser) [ $# -ge 2 ] || usage; BROWSER="$2"; shift 2 ;;
    --browser=*) BROWSER="${1#--browser=}"; shift ;;
    --viewport) [ $# -ge 2 ] || usage; VIEWPORT="$2"; shift 2 ;;
    --viewport=*) VIEWPORT="${1#--viewport=}"; shift ;;
    --walk) [ $# -ge 2 ] || usage; WALK="$2"; shift 2 ;;
    --walk=*) WALK="${1#--walk=}"; shift ;;
    -h|--help) usage ;;
    *) [ -z "$STAGED" ] || usage; STAGED="$1"; shift ;;
  esac
done
[ -n "$STAGED" ] || usage
case "$BROWSER" in 56|63|47|modern) ;; *) usage ;; esac
case "$VIEWPORT" in [0-9]*x[0-9]*) ;; *) usage ;; esac
case "$WALK" in main|scroll|switch|layout) ;; *) usage ;; esac
if [ "$BROWSER" = 47 ]; then
  VIEWPORT=""
fi

STAGED="$(realpath -m "$STAGED")"
if [ -f "$STAGED/tizen/index.html" ]; then
  APP_DIR="$STAGED/tizen"
elif [ -f "$STAGED/index.html" ]; then
  APP_DIR="$STAGED"
else
  echo "walk: no staged app in $STAGED (expected $STAGED/tizen/index.html)" >&2
  exit 2
fi

# A current Chromium for reference shots: MODERN_CHROMIUM, then the usual names,
# then Playwright's (same search as legacy/harness/reference.sh).
find_modern_chromium() {
  if [ -n "${MODERN_CHROMIUM:-}" ]; then echo "$MODERN_CHROMIUM"; return; fi
  local candidate
  for candidate in chromium chromium-browser google-chrome google-chrome-stable; do
    if command -v "$candidate" > /dev/null; then command -v "$candidate"; return; fi
  done
  for candidate in "$HOME"/.cache/ms-playwright/chromium-*/chrome-linux64/chrome; do
    if [ -x "$candidate" ]; then echo "$candidate"; return; fi
  done
}

case "$BROWSER" in
  56) SESSION_COMMAND='["/home/user/tools/chromium-56/bin/chromium56-session"]' ;;
  63) SESSION_COMMAND='["/home/user/tools/chromium-63/bin/chromium63-session"]' ;;
  47) SESSION_COMMAND='["/home/user/tools/chromium-47/bin/chromium47-session"]' ;;
  modern)
    MODERN="$(find_modern_chromium)"
    if [ -z "$MODERN" ]; then
      echo "walk: no current Chromium or Chrome found on this machine (set MODERN_CHROMIUM); modern walk skipped"
      exit 3
    fi
    SESSION_COMMAND="$(python3 -I -c 'import json, sys; print(json.dumps(sys.argv[1:]))' \
      /usr/bin/python3 -I "$TESTS_DIR/modern-session.py" --browser "$MODERN")"
    ;;
esac

. "$LEGACY_DIR/env.sh"
. "$TESTS_DIR/lib/netns.sh"
enter_private_network "$SELF" "$STAGED" --browser "$BROWSER" --viewport "${VIEWPORT:-1280x720}" \
  --walk "$WALK"

if ! private_network_ok; then
  echo "walk: the private network has more than loopback; refusing to start servers" >&2
  exit 1
fi

. "$TESTS_DIR/lib/test-server.sh"

SHOTS="$STAGED/shots/$BROWSER"
WALK_SCRIPT="$TESTS_DIR/walk.py"
if [ "$WALK" = scroll ]; then
  SHOTS="$STAGED/shots/scroll-$BROWSER"
  WALK_SCRIPT="$TESTS_DIR/scroll.py"
elif [ "$WALK" = switch ]; then
  SHOTS="$STAGED/shots/switch-$BROWSER"
  WALK_SCRIPT="$TESTS_DIR/switch.py"
elif [ "$WALK" = layout ]; then
  SHOTS="$STAGED/shots/layout-$BROWSER"
  WALK_SCRIPT="$TESTS_DIR/layout.py"
fi
RUN_ID="walk-$WALK-$BROWSER-$$"
WORK="$LEGACY_DIR/.scratch/tests-server/$RUN_ID"
mkdir -p "$SHOTS" "$WORK"
APP_PID=""

cleanup() {
  if [ -n "$APP_PID" ] && kill -0 "$APP_PID" 2>/dev/null; then
    kill "$APP_PID" 2>/dev/null || true
    wait "$APP_PID" 2>/dev/null || true
  fi
  stop_test_server
  rm -rf "$WORK"
}
trap cleanup EXIT

echo "== walk: starting the test server (AIOStreams from source, throwaway database)"
if ! start_test_server "$WORK"; then
  cp "$WORK/server.log" "$SHOTS/server.log" 2>/dev/null || true
  echo "walk: test server failed; its log is in $SHOTS/server.log" >&2
  exit 1
fi
node "$TESTS_DIR/server/serve-app.mjs" "$APP_DIR" 0 > "$WORK/serve-app.log" 2>&1 &
APP_PID=$!
APP_URL="$(wait_for_log_line "$WORK/serve-app.log" 's/^serving \(http:[^ ]*\)$/\1/p' "$APP_PID" 10)" || {
  echo "walk: could not serve $APP_DIR" >&2
  exit 1
}
echo "== walk: app $APP_URL, server $AIOS_URL/jellyfin, browser $BROWSER, viewport ${VIEWPORT:-1920x1080 (fixed)}"

status=0
nice -n 10 python3 -I "$WALK_SCRIPT" --browser "$BROWSER" \
  --session-command "$SESSION_COMMAND" --app "${APP_URL}index.html" \
  --server "$AIOS_URL/jellyfin" --user-file "$WORK/test-user.txt" \
  --shots "$SHOTS" --viewport "$VIEWPORT" || status=$?
cp "$WORK/server.log" "$SHOTS/server.log" 2>/dev/null || true
exit "$status"
