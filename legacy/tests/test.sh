#!/usr/bin/env bash
# The legacy TV build's small test set. Plain output, one line per check.
#   unit     the overlay's own node --test files (lite mode and its switch, BigInt stand-in,
#            the prelude's stand-ins and its Chromium 63 syntax)
#   static   the built JS and CSS hold nothing Chromium 63 cannot parse or lacks
#   boot     Chromium 63 loads the app at the TV's 1280x720 CSS viewport with no
#            uncaught error and #root gets children
#   walk     the remote-key walk (walk.sh) reaches every step, no uncaught errors,
#            focus moves when keys are pressed
#   scroll   the scroll walk (walk.sh --walk scroll, scroll.py), lite on and off: a home
#            row never moves back on Right presses and keeps focus on screen, Left back to
#            card 1 keeps it on screen, Down and Up through the home rows keep focus on
#            screen, the 12th episode of a season is reachable and Left goes back to the 1st,
#            two quick Down presses land on the snap line (lite off); on every press nothing
#            is drawn past its target and focus handlers find the scroll as it was before
#   switch   the lite switch in the app (walk.sh --walk switch, switch.py): the start hint,
#            the panel on Play/Pause, the panel keeps keys from the app, OK turns lite off
#            and on with a reload, the player keeps Play/Pause
#   package  the unsigned .wgt holds config.xml and index.html and no harness stub,
#            test files or private text
#
# Usage: legacy/tests/test.sh [STAGED_DIR]   (a legacy/build.sh out-dir, default legacy/.out/main)
# Exit code: 0 all passed, 1 something failed, 2 bad arguments.
set -euo pipefail

TESTS_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
LEGACY_DIR="$(cd "$TESTS_DIR/.." && pwd)"
CHECK63="/home/user/tools/chromium-63/bin/chromium63-check"
BOOT_WAIT=20
# The CSS viewport a TV lays the app out at (packages/web/src/lib/tv.ts: width=1280).
TV_VIEWPORT="1280x720"
UNIT_TESTS=("$LEGACY_DIR/lite/reduced-motion.test.mjs" "$LEGACY_DIR/lite/lite-prelude.test.mjs"
  "$LEGACY_DIR/js/no-bigint-loader.test.mjs" "$LEGACY_DIR/lite/lite-switch.test.mjs"
  "$LEGACY_DIR/prelude/prelude.test.mjs")

if [ $# -gt 1 ]; then
  echo "Usage: legacy/tests/test.sh [STAGED_DIR]" >&2
  exit 2
fi
STAGED="$(realpath -m "${1:-$LEGACY_DIR/.out/main}")"
if [ ! -f "$STAGED/tizen/index.html" ]; then
  echo "test: no staged app in $STAGED/tizen; run legacy/build.sh first" >&2
  exit 2
fi

. "$LEGACY_DIR/env.sh"
. "$TESTS_DIR/lib/netns.sh"
enter_private_network "$TESTS_DIR/test.sh" "$STAGED"
. "$TESTS_DIR/lib/test-server.sh"

OUT="$STAGED/shots"
mkdir -p "$OUT"
RESULTS=()

result() {
  RESULTS+=("$1 $2")
  echo "== $2: $1"
  echo
}

test_unit() {
  echo "== unit: node --test (lite mode, BigInt stand-in)"
  local status=0
  nice -n 10 node --test --test-reporter=tap "${UNIT_TESTS[@]}" > "$OUT/unit.txt" 2>&1 || status=$?
  grep -E '^# (tests|pass|fail) |^not ok' "$OUT/unit.txt" | sed 's/^/  /' || true
  echo "  full output: $OUT/unit.txt"
  if [ "$status" -eq 0 ]; then result PASS unit; else result FAIL unit; fi
}

test_static() {
  echo "== static: built JS and CSS against what Chromium 63 can parse and has"
  if nice -n 10 node "$TESTS_DIR/static-check.mjs" "$STAGED/tizen"; then
    result PASS static
  else
    result FAIL static
  fi
}

test_boot() {
  echo "== boot: load the app in Chromium 63 at ${TV_VIEWPORT} for ${BOOT_WAIT} s"
  local log="$OUT/boot-63.txt" serve_log="$OUT/boot-serve.log" pid url status=0
  node "$TESTS_DIR/server/serve-app.mjs" "$STAGED/tizen" 0 > "$serve_log" 2>&1 &
  pid=$!
  url="$(wait_for_log_line "$serve_log" 's/^serving \(http:[^ ]*\)$/\1/p' "$pid" 10)" || {
    kill "$pid" 2>/dev/null || true
    echo "  could not serve the app"
    result FAIL boot
    return
  }
  nice -n 10 "$CHECK63" --wait "$BOOT_WAIT" --viewport "$TV_VIEWPORT" \
    --screenshot "$OUT/boot-63.png" "${url}index.html" \
    > "$log" 2>&1 || status=$?
  kill "$pid" 2>/dev/null || true
  wait "$pid" 2>/dev/null || true
  rm -f "$serve_log"
  grep -E '^(Uncaught errors|#root|Screenshot|RESULT)' "$log" | sed 's/^/  /'
  sed -n '/^Uncaught errors/,/^$/p' "$log" | sed -n '2,6p' | grep -v '^$' | sed 's/^/  /' || true
  echo "  full report: $log"
  if [ "$status" -eq 0 ]; then result PASS boot; else result FAIL boot; fi
}

test_walk() {
  echo "== walk: remote-key walk through the main screens in Chromium 63"
  local status=0
  "$TESTS_DIR/walk.sh" "$STAGED" --browser 63 --viewport "$TV_VIEWPORT" || status=$?
  if python3 -I "$TESTS_DIR/walk-verdict.py" "$OUT/63/walk.json"; then
    result PASS walk
  else
    result FAIL walk
  fi
}

test_scroll() {
  echo "== scroll: rows and the page follow focus in Chromium 63, lite on and off"
  if "$TESTS_DIR/walk.sh" "$STAGED" --browser 63 --viewport "$TV_VIEWPORT" --walk scroll; then
    result PASS scroll
  else
    result FAIL scroll
  fi
}

test_switch() {
  echo "== switch: the lite switch's hint and panel in Chromium 63"
  if "$TESTS_DIR/walk.sh" "$STAGED" --browser 63 --viewport "$TV_VIEWPORT" --walk switch; then
    result PASS switch
  else
    result FAIL switch
  fi
}

test_package() {
  echo "== package: the unsigned .wgt"
  local wgt
  wgt="$(find "$STAGED" -maxdepth 1 -name '*.wgt' -print -quit)"
  if [ -z "$wgt" ]; then
    echo "  FAIL  no .wgt file in $STAGED"
    result FAIL package
    return
  fi
  if python3 -I "$TESTS_DIR/package-check.py" "$wgt"; then
    result PASS package
  else
    result FAIL package
  fi
}

test_unit
test_static
test_boot
test_walk
test_scroll
test_switch
test_package

echo "== summary"
failed=0
for line in "${RESULTS[@]}"; do
  echo "  $line"
  case "$line" in FAIL*) failed=1 ;; esac
done
if [ "$failed" -eq 0 ]; then
  echo "ALL PASSED"
  exit 0
fi
echo "SOME TESTS FAILED (details above)"
exit 1
