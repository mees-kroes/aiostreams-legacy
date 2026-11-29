# Sourced by check.sh and reference.sh: serves $1 on 127.0.0.1 and sets
# SERVER_PID and SERVER_URL. The caller's EXIT trap stops it (stop_server).
start_server() {
  local folder="$1" log="$2"
  node "$LEGACY_DIR/harness/serve.mjs" "$folder" 0 > "$log" 2>&1 &
  SERVER_PID=$!
  SERVER_URL=""
  for _ in $(seq 1 100); do
    SERVER_URL="$(sed -n 's/^serving \(http:[^ ]*\)$/\1/p' "$log")"
    if [ -n "$SERVER_URL" ]; then return 0; fi
    if ! kill -0 "$SERVER_PID" 2>/dev/null; then break; fi
    sleep 0.1
  done
  echo "harness: server did not start:" >&2
  cat "$log" >&2
  return 1
}

stop_server() {
  if [ -n "${SERVER_PID:-}" ]; then
    kill "$SERVER_PID" 2>/dev/null || true
    wait "$SERVER_PID" 2>/dev/null || true
  fi
}
