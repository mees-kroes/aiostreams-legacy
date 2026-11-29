# Source this (". legacy/env.sh") to get the repo's toolchain without touching the system:
# Node 24 unpacked in /home/user/tools/node-24, pnpm 11 through its corepack.
# Caches and temp files go under legacy/.scratch, never /tmp (RAM on the author's computer).
LEGACY_DIR="$(cd "$(dirname "${BASH_SOURCE[0]:-$0}")" && pwd)"
export PATH="/home/user/tools/node-24/bin:$PATH"
export COREPACK_HOME="/home/user/tools/node-24/corepack-home"
export COREPACK_ENABLE_DOWNLOAD_PROMPT=0
export npm_config_store_dir="$LEGACY_DIR/.scratch/pnpm-store"
export pnpm_config_store_dir="$LEGACY_DIR/.scratch/pnpm-store"
export npm_config_cache="$LEGACY_DIR/.scratch/npm-cache"
export TMPDIR="$LEGACY_DIR/.scratch/tmp"
mkdir -p "$TMPDIR"
export npm_config_devdir="$LEGACY_DIR/.scratch/node-gyp"
