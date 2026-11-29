#!/usr/bin/env bash
# Walk the app in Chromium 63 and in the modern browser AT THE SAME TIME, then write the
# side-by-side page. Same result as running walk.sh twice and compare.sh, in about half the time.
#
#   legacy/tests/shots.sh [STAGED_DIR]      default: legacy/.out/main
#
# Exit 0 when both walks reached every step, 1 otherwise.

set -u
HERE="$(cd "$(dirname "$0")" && pwd)"
OUT="${1:-$HERE/../.out/main}"

"$HERE/walk.sh" "$OUT" --browser 63 > "$OUT/walk-63.out" 2>&1 &
PID_63=$!

# Both walks pick a free X display from the same number range. Starting them a few seconds
# apart lets the first one take its display before the second one looks.
sleep 5

"$HERE/walk.sh" "$OUT" --browser modern > "$OUT/walk-modern.out" 2>&1 &
PID_MODERN=$!

wait "$PID_63"
EXIT_63=$?
wait "$PID_MODERN"
EXIT_MODERN=$?

"$HERE/compare.sh" "$OUT" > "$OUT/compare.out" 2>&1
EXIT_COMPARE=$?

echo "Chromium 63: $(grep -h 'Steps reached' "$OUT/shots/63/walk.txt" 2>/dev/null) (exit $EXIT_63)"
echo "Modern:      $(grep -h 'Steps reached' "$OUT/shots/modern/walk.txt" 2>/dev/null) (exit $EXIT_MODERN)"
echo "Compare page: $OUT/shots/compare.html (exit $EXIT_COMPARE)"

if [ "$EXIT_63" -ne 0 ] || [ "$EXIT_MODERN" -ne 0 ] || [ "$EXIT_COMPARE" -ne 0 ]; then
  exit 1
fi
exit 0
