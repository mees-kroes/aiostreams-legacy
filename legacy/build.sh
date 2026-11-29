#!/usr/bin/env bash
# Builds the legacy web bundle and stages the Tizen app.
# Usage: legacy/build.sh [out-dir]   (default legacy/.out/main)
# Writes <out-dir>/web (web bundle), <out-dir>/tizen (staged app folder) and
# <out-dir>/AIOStreamsLegacy.wgt (unsigned). Different out-dirs can build at once.
set -euo pipefail

LEGACY_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO="$(dirname "$LEGACY_DIR")"
OUT="$(realpath -m "${1:-$LEGACY_DIR/.out/main}")"
MARKER="$OUT/.legacy-out"

# The build deletes <out-dir>/web and <out-dir>/tizen: only ever in a folder it made.
if [ -d "$OUT" ] && [ ! -f "$MARKER" ] && [ -n "$(ls -A "$OUT")" ]; then
  echo "legacy/build.sh: $OUT is not empty and was not made by this script; pick another out-dir" >&2
  exit 1
fi
mkdir -p "$OUT"
touch "$MARKER"

. "$LEGACY_DIR/env.sh"

# Reinstall the overlay when its lockfile changed since the last install (pnpm keeps a copy).
if [ ! -f "$LEGACY_DIR/node_modules/.pnpm/lock.yaml" ] ||
  ! cmp -s "$LEGACY_DIR/pnpm-lock.yaml" "$LEGACY_DIR/node_modules/.pnpm/lock.yaml"; then
  (cd "$LEGACY_DIR" && pnpm install --frozen-lockfile)
fi
if [ ! -d "$REPO/node_modules" ]; then
  (cd "$REPO" && nice -n 10 pnpm install --frozen-lockfile)
fi

echo "== legacy web build -> $OUT/web"
(
  cd "$REPO/packages/web"
  LEGACY_WEB_OUT="$OUT/web" nice -n 10 pnpm exec rsbuild build \
    --env-mode standalone --config "$LEGACY_DIR/rsbuild.config.ts"
)

echo "== stage Tizen app -> $OUT/tizen"
node "$LEGACY_DIR/scripts/stage-tizen.mjs" "$OUT"

echo "== lite mode check"
node "$LEGACY_DIR/lite/check-lite.mjs" "$OUT"
