#!/usr/bin/env bash
# Walk the app in Chromium 56, Chromium 63, and the modern browser, then write
# non-clobbering side-by-side compare pages:
#   shots/compare.html             (63 vs modern)
#   shots/compare-56-modern.html   (56 vs modern)
#   shots/compare-56-63.html       (56 vs 63)
# Then run the scroll, switch, and layout walks in 56, 63, and modern.
#
#   legacy/tests/shots.sh [STAGED_DIR]      default: legacy/.out/main
#
# Exit 0 when every walk and compare succeeds, 1 otherwise.

set -u
HERE="$(cd "$(dirname "$0")" && pwd)"
OUT="${1:-$HERE/../.out/main}"

# Stagger starts by a few seconds so parallel walks pick distinct X displays.
"$HERE/walk.sh" "$OUT" --browser 56 > "$OUT/walk-56.out" 2>&1 &
PID_56=$!
sleep 5
"$HERE/walk.sh" "$OUT" --browser 63 > "$OUT/walk-63.out" 2>&1 &
PID_63=$!
sleep 5
"$HERE/walk.sh" "$OUT" --browser modern > "$OUT/walk-modern.out" 2>&1 &
PID_MODERN=$!

wait "$PID_56"
EXIT_56=$?
wait "$PID_63"
EXIT_63=$?
wait "$PID_MODERN"
EXIT_MODERN=$?

"$HERE/compare.sh" "$OUT" 63 modern --out "$OUT/shots/compare.html" > "$OUT/compare-63-modern.out" 2>&1
EXIT_COMPARE_63=$?
"$HERE/compare.sh" "$OUT" 56 modern --out "$OUT/shots/compare-56-modern.html" > "$OUT/compare-56-modern.out" 2>&1
EXIT_COMPARE_56=$?
"$HERE/compare.sh" "$OUT" 56 63 --out "$OUT/shots/compare-56-63.html" > "$OUT/compare-56-63.out" 2>&1
EXIT_COMPARE_56_63=$?

"$HERE/walk.sh" "$OUT" --browser 56 --walk scroll > "$OUT/scroll-56.out" 2>&1 &
PID_56=$!
sleep 5
"$HERE/walk.sh" "$OUT" --browser 63 --walk scroll > "$OUT/scroll-63.out" 2>&1 &
PID_63=$!
sleep 5
"$HERE/walk.sh" "$OUT" --browser modern --walk scroll > "$OUT/scroll-modern.out" 2>&1 &
PID_MODERN=$!
wait "$PID_56"
SCROLL_56=$?
wait "$PID_63"
SCROLL_63=$?
wait "$PID_MODERN"
SCROLL_MODERN=$?

"$HERE/walk.sh" "$OUT" --browser 56 --walk switch > "$OUT/switch-56.out" 2>&1 &
PID_56=$!
sleep 5
"$HERE/walk.sh" "$OUT" --browser 63 --walk switch > "$OUT/switch-63.out" 2>&1 &
PID_63=$!
sleep 5
"$HERE/walk.sh" "$OUT" --browser modern --walk switch > "$OUT/switch-modern.out" 2>&1 &
PID_MODERN=$!
wait "$PID_56"
SWITCH_56=$?
wait "$PID_63"
SWITCH_63=$?
wait "$PID_MODERN"
SWITCH_MODERN=$?

"$HERE/walk.sh" "$OUT" --browser 56 --walk layout > "$OUT/layout-56.out" 2>&1 &
PID_56=$!
sleep 5
"$HERE/walk.sh" "$OUT" --browser 63 --walk layout > "$OUT/layout-63.out" 2>&1 &
PID_63=$!
sleep 5
"$HERE/walk.sh" "$OUT" --browser modern --walk layout > "$OUT/layout-modern.out" 2>&1 &
PID_MODERN=$!
wait "$PID_56"
LAYOUT_56=$?
wait "$PID_63"
LAYOUT_63=$?
wait "$PID_MODERN"
LAYOUT_MODERN=$?

echo "Chromium 56:         $(grep -h 'Steps reached' "$OUT/shots/56/walk.txt" 2>/dev/null) (exit $EXIT_56)"
echo "Chromium 63:         $(grep -h 'Steps reached' "$OUT/shots/63/walk.txt" 2>/dev/null) (exit $EXIT_63)"
echo "Modern:              $(grep -h 'Steps reached' "$OUT/shots/modern/walk.txt" 2>/dev/null) (exit $EXIT_MODERN)"
echo "Compare 63/modern:   $OUT/shots/compare.html (exit $EXIT_COMPARE_63)"
echo "Compare 56/modern:   $OUT/shots/compare-56-modern.html (exit $EXIT_COMPARE_56)"
echo "Compare 56/63:       $OUT/shots/compare-56-63.html (exit $EXIT_COMPARE_56_63)"
echo "Scroll, Chromium 56: $(grep -h 'Checks passed' "$OUT/shots/scroll-56/scroll.txt" 2>/dev/null) (exit $SCROLL_56)"
echo "Scroll, Chromium 63: $(grep -h 'Checks passed' "$OUT/shots/scroll-63/scroll.txt" 2>/dev/null) (exit $SCROLL_63)"
echo "Scroll, modern:      $(grep -h 'Checks passed' "$OUT/shots/scroll-modern/scroll.txt" 2>/dev/null) (exit $SCROLL_MODERN)"
echo "Switch, Chromium 56: $(grep -h 'Steps passed' "$OUT/shots/switch-56/switch.txt" 2>/dev/null) (exit $SWITCH_56)"
echo "Switch, Chromium 63: $(grep -h 'Steps passed' "$OUT/shots/switch-63/switch.txt" 2>/dev/null) (exit $SWITCH_63)"
echo "Switch, modern:      $(grep -h 'Steps passed' "$OUT/shots/switch-modern/switch.txt" 2>/dev/null) (exit $SWITCH_MODERN)"
echo "Layout, Chromium 56: $(grep -h 'Checks passed' "$OUT/shots/layout-56/layout.txt" 2>/dev/null) (exit $LAYOUT_56)"
echo "Layout, Chromium 63: $(grep -h 'Checks passed' "$OUT/shots/layout-63/layout.txt" 2>/dev/null) (exit $LAYOUT_63)"
echo "Layout, modern:      $(grep -h 'Checks passed' "$OUT/shots/layout-modern/layout.txt" 2>/dev/null) (exit $LAYOUT_MODERN)"

if [ "$EXIT_56" -ne 0 ] || [ "$EXIT_63" -ne 0 ] || [ "$EXIT_MODERN" -ne 0 ] ||
  [ "$EXIT_COMPARE_63" -ne 0 ] || [ "$EXIT_COMPARE_56" -ne 0 ] || [ "$EXIT_COMPARE_56_63" -ne 0 ] ||
  [ "$SCROLL_56" -ne 0 ] || [ "$SCROLL_63" -ne 0 ] || [ "$SCROLL_MODERN" -ne 0 ] ||
  [ "$SWITCH_56" -ne 0 ] || [ "$SWITCH_63" -ne 0 ] || [ "$SWITCH_MODERN" -ne 0 ] ||
  [ "$LAYOUT_56" -ne 0 ] || [ "$LAYOUT_63" -ne 0 ] || [ "$LAYOUT_MODERN" -ne 0 ]; then
  exit 1
fi
exit 0
