#!/usr/bin/env bash
# After walk.sh has run in two browsers, writes STAGED_DIR/shots/compare.html (or --out FILE):
# one row per step, the two screenshots side by side, and a rough difference number.
# Usage: legacy/tests/compare.sh STAGED_DIR [LEFT RIGHT] [--out FILE]   (default 63 modern)
set -euo pipefail
TESTS_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
if [ $# -lt 1 ]; then
  echo "Usage: legacy/tests/compare.sh STAGED_DIR [LEFT RIGHT] [--out FILE]" >&2
  exit 2
fi
. "$TESTS_DIR/../env.sh"
exec nice -n 10 node "$TESTS_DIR/compare.mjs" "$@"
