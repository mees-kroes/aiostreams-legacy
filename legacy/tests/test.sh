#!/usr/bin/env bash
# The legacy TV build's test suite (Chromium 56 / Tizen 4.0 AND Chromium 63 / Tizen 5.0).
# Plain output, one line per check.
#   unit        the overlay's own node --test files (lite mode, BigInt stand-in, CSS lowering,
#               Layer-1 structural invariants, prelude stand-ins and Chromium 56 syntax)
#   static      the built JS and CSS hold nothing Chromium 56 cannot parse or lacks
#   boot-56/63  Chromium 56 / 63 loads the app at 1280x720 with no uncaught error and #root populated
#   walk-56/63  the remote-key walk (walk.sh) reaches every step, no uncaught errors, focus moves
#   scroll-56/63 rows and the page follow focus, lite on and off
#   switch-56/63 the lite switch's hint and panel in the app
#   layout-56/63 rendered geometry of docked TV rail, settings 2-col grid, discover card grid,
#                episode list item, and centered modal
#   package     the unsigned .wgt holds config.xml and index.html and no harness stub,
#               test files or private text
#
# Usage: legacy/tests/test.sh [STAGED_DIR] [--only-56|--only-63]
#   STAGED_DIR: a legacy/build.sh out-dir, default legacy/.out/main
# Exit code: 0 all passed, 1 something failed, 2 bad arguments.
set -euo pipefail

TESTS_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
LEGACY_DIR="$(cd "$TESTS_DIR/.." && pwd)"
CHECK56="/home/user/tools/chromium-56/bin/chromium56-check"
CHECK63="/home/user/tools/chromium-63/bin/chromium63-check"
BOOT_WAIT=20
# The CSS viewport a TV lays the app out at (packages/web/src/lib/tv.ts: width=1280).
TV_VIEWPORT="1280x720"
UNIT_TESTS=(
  "$LEGACY_DIR/lite/reduced-motion.test.mjs"
  "$LEGACY_DIR/lite/lite-prelude.test.mjs"
  "$LEGACY_DIR/js/no-bigint-loader.test.mjs"
  "$LEGACY_DIR/js/index.test.mjs"
  "$LEGACY_DIR/lite/lite-switch.test.mjs"
  "$LEGACY_DIR/prelude/prelude.test.mjs"
  "$LEGACY_DIR/css/lower.test.mjs"
  "$LEGACY_DIR/harness/scan.test.mjs"
  "$LEGACY_DIR/tests/structural.test.mjs"
)

usage() {
  echo "Usage: legacy/tests/test.sh [STAGED_DIR] [--only-56|--only-63]" >&2
  exit 2
}

STAGED_ARG=""
ONLY=""
while [ $# -gt 0 ]; do
  case "$1" in
    --only-56) [ -z "$ONLY" ] || usage; ONLY="56"; shift ;;
    --only-63) [ -z "$ONLY" ] || usage; ONLY="63"; shift ;;
    -h|--help) usage ;;
    -*) usage ;;
    *) [ -z "$STAGED_ARG" ] || usage; STAGED_ARG="$1"; shift ;;
  esac
done

STAGED="$(realpath -m "${STAGED_ARG:-$LEGACY_DIR/.out/main}")"
if [ ! -f "$STAGED/tizen/index.html" ]; then
  echo "test: no staged app in $STAGED/tizen; run legacy/build.sh first" >&2
  exit 2
fi

REEXEC_ARGS=("$STAGED")
if [ -n "$ONLY" ]; then
  REEXEC_ARGS+=("--only-$ONLY")
fi

. "$LEGACY_DIR/env.sh"
. "$TESTS_DIR/lib/netns.sh"
enter_private_network "$TESTS_DIR/test.sh" "${REEXEC_ARGS[@]}"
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
  echo "== unit: node --test (lite mode, BigInt stand-in, CSS lowering, structural, prelude)"
  local status=0
  nice -n 10 node --test --test-reporter=tap "${UNIT_TESTS[@]}" > "$OUT/unit.txt" 2>&1 || status=$?
  grep -E '^# (tests|pass|fail) |^not ok' "$OUT/unit.txt" | sed 's/^/  /' || true
  echo "  full output: $OUT/unit.txt"
  if [ "$status" -eq 0 ]; then result PASS unit; else result FAIL unit; fi
}

test_static() {
  echo "== static: built JS and CSS against what Chromium 56 can parse and has"
  if nice -n 10 node "$TESTS_DIR/static-check.mjs" "$STAGED/tizen"; then
    result PASS static
  else
    result FAIL static
  fi
}

test_boot() {
  local browser="$1"
  local check_bin="$CHECK63"
  if [ "$browser" = "56" ]; then check_bin="$CHECK56"; fi
  echo "== boot-$browser: load the app in Chromium $browser at ${TV_VIEWPORT} for ${BOOT_WAIT} s"
  local log="$OUT/boot-$browser.txt" serve_log="$OUT/boot-$browser-serve.log" pid url status=0
  node "$TESTS_DIR/server/serve-app.mjs" "$STAGED/tizen" 0 > "$serve_log" 2>&1 &
  pid=$!
  url="$(wait_for_log_line "$serve_log" 's/^serving \(http:[^ ]*\)$/\1/p' "$pid" 10)" || {
    kill "$pid" 2>/dev/null || true
    echo "  could not serve the app"
    result FAIL "boot-$browser"
    return
  }
  nice -n 10 "$check_bin" --wait "$BOOT_WAIT" --viewport "$TV_VIEWPORT" \
    --screenshot "$OUT/boot-$browser.png" "${url}index.html" \
    > "$log" 2>&1 || status=$?
  kill "$pid" 2>/dev/null || true
  wait "$pid" 2>/dev/null || true
  rm -f "$serve_log"
  grep -E '^(Uncaught errors|#root|Screenshot|RESULT)' "$log" | sed 's/^/  /'
  sed -n '/^Uncaught errors/,/^$/p' "$log" | sed -n '2,6p' | grep -v '^$' | sed 's/^/  /' || true
  echo "  full report: $log"
  if [ "$status" -eq 0 ]; then result PASS "boot-$browser"; else result FAIL "boot-$browser"; fi
}

test_walk() {
  local browser="$1"
  echo "== walk-$browser: remote-key walk through the main screens in Chromium $browser"
  rm -f "$OUT/$browser/walk.json"
  local status=0
  "$TESTS_DIR/walk.sh" "$STAGED" --browser "$browser" --viewport "$TV_VIEWPORT" || status=$?
  if [ "$status" -eq 0 ] && python3 -I "$TESTS_DIR/walk-verdict.py" "$OUT/$browser/walk.json"; then
    result PASS "walk-$browser"
  else
    result FAIL "walk-$browser"
  fi
}

test_scroll() {
  local browser="$1"
  echo "== scroll-$browser: rows and the page follow focus in Chromium $browser, lite on and off"
  if "$TESTS_DIR/walk.sh" "$STAGED" --browser "$browser" --viewport "$TV_VIEWPORT" --walk scroll; then
    result PASS "scroll-$browser"
  else
    result FAIL "scroll-$browser"
  fi
}

test_switch() {
  local browser="$1"
  echo "== switch-$browser: the lite switch's hint and panel in Chromium $browser"
  if "$TESTS_DIR/walk.sh" "$STAGED" --browser "$browser" --viewport "$TV_VIEWPORT" --walk switch; then
    result PASS "switch-$browser"
  else
    result FAIL "switch-$browser"
  fi
}

test_layout() {
  local browser="$1"
  echo "== layout-$browser: rendered layout checks in Chromium $browser"
  if "$TESTS_DIR/walk.sh" "$STAGED" --browser "$browser" --viewport "$TV_VIEWPORT" --walk layout; then
    result PASS "layout-$browser"
  else
    result FAIL "layout-$browser"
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

BROWSERS=(56 63)
if [ "$ONLY" = "56" ]; then BROWSERS=(56); fi
if [ "$ONLY" = "63" ]; then BROWSERS=(63); fi

test_unit
test_static
for b in "${BROWSERS[@]}"; do
  test_boot "$b"
  test_walk "$b"
  test_scroll "$b"
  test_switch "$b"
  test_layout "$b"
done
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
