# Sourced by walk.sh. Starts, inside the private network (lib/netns.sh), the
# repo's own AIOStreams server from source (tsx) with a throwaway SQLite database
# under legacy/.scratch/tests-server/<run>, plus the fixture addon, and creates one
# throwaway local user that uses the fixture addon.
#
# Sets: FIXTURE_PID FIXTURE_URL AIOS_PID AIOS_URL AIOS_UUID AIOS_PASSWORD
# stop_test_server stops both by PID.

TESTS_DIR="${TESTS_DIR:-$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)}"
REPO_DIR="$(cd "$TESTS_DIR/../.." && pwd)"
# tsx as a loader inside one node process, so AIOS_PID is the server itself.
TSX_LOADER="$REPO_DIR/node_modules/tsx/dist/loader.mjs"
SERVER_ENTRY="$REPO_DIR/packages/server/src/server.ts"

# Wait until a log file has a line matching a sed pattern; print the match.
wait_for_log_line() {
  local log="$1" pattern="$2" pid="$3" seconds="$4" found=""
  local tries=$((seconds * 10))
  for _ in $(seq 1 "$tries"); do
    found="$(sed -n "$pattern" "$log" | head -n 1)"
    if [ -n "$found" ]; then echo "$found"; return 0; fi
    if ! kill -0 "$pid" 2>/dev/null; then return 1; fi
    sleep 0.1
  done
  return 1
}

free_port() {
  python3 -I -c 'import socket; s = socket.socket(); s.bind(("127.0.0.1", 0)); print(s.getsockname()[1]); s.close()'
}

start_fixture_addon() {
  local log="$1"
  node "$TESTS_DIR/server/fixture-addon.mjs" 0 > "$log" 2>&1 &
  FIXTURE_PID=$!
  FIXTURE_URL="$(wait_for_log_line "$log" 's/^fixture addon \(http:[^ ]*\)$/\1/p' "$FIXTURE_PID" 10)" || {
    echo "test server: fixture addon did not start, see $log" >&2
    return 1
  }
}

start_aiostreams() {
  local work="$1" port
  port="$(free_port)"
  AIOS_URL="http://127.0.0.1:$port"
  mkdir -p "$work/data"
  # Throwaway values for a throwaway database; nothing here is a real secret.
  local secret
  secret="$(head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n')"
  (
    cd "$work" || exit 1
    exec env NODE_ENV=production PORT="$port" BASE_URL="$AIOS_URL" \
      SECRET_KEY="$secret" DATABASE_URI="sqlite://$work/data/db.sqlite" \
      DISABLE_RATE_LIMITS=true \
      TSX_TSCONFIG_PATH="$TESTS_DIR/server/tsconfig.json" \
      nice -n 10 node --import "file://$TSX_LOADER" "$SERVER_ENTRY"
  ) > "$work/server.log" 2>&1 &
  AIOS_PID=$!
  wait_for_log_line "$work/server.log" '/Server running on port/p' "$AIOS_PID" 120 > /dev/null || {
    echo "test server: AIOStreams did not start, see $work/server.log" >&2
    return 1
  }
}

# Creates the throwaway user through the normal API (POST /api/v1/user).
create_test_user() {
  local work="$1" body reply
  AIOS_PASSWORD="walk-$(head -c 9 /dev/urandom | od -An -tx1 | tr -d ' \n')"
  body="$(node -e '
    const [manifestUrl, password] = process.argv.slice(1);
    const config = {
      presets: [{
        type: "custom", instanceId: "fixture", enabled: true,
        options: { name: "Walk Fixture", manifestUrl },
      }],
      formatter: { id: "gdrive" },
      sortCriteria: { global: [] },
    };
    console.log(JSON.stringify({ config, password }));
  ' "$FIXTURE_URL" "$AIOS_PASSWORD")"
  reply="$(curl -s --max-time 30 -H 'Content-Type: application/json' \
    --data-binary "$body" "$AIOS_URL/api/v1/user")"
  echo "$reply" > "$work/create-user.json"
  AIOS_UUID="$(node -e '
    const reply = JSON.parse(process.argv[1] || "{}");
    process.stdout.write((reply.data && reply.data.uuid) || "");
  ' "$reply" 2>/dev/null)"
  if [ -z "$AIOS_UUID" ]; then
    echo "test server: could not create the test user, reply in $work/create-user.json" >&2
    return 1
  fi
  printf 'uuid=%s\npassword=%s\nserver=%s\n' "$AIOS_UUID" "$AIOS_PASSWORD" "$AIOS_URL" > "$work/test-user.txt"
}

start_test_server() {
  local work="$1"
  mkdir -p "$work"
  start_fixture_addon "$work/fixture.log" || return 1
  start_aiostreams "$work" || return 1
  create_test_user "$work" || return 1
}

stop_test_server() {
  local pid
  for pid in "${AIOS_PID:-}" "${FIXTURE_PID:-}"; do
    if [ -n "$pid" ] && kill -0 "$pid" 2>/dev/null; then
      kill "$pid" 2>/dev/null || true
      wait "$pid" 2>/dev/null || true
    fi
  done
}
