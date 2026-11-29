# Sourced by walk.sh and test.sh. Runs the calling script again inside a private
# network namespace that has only a loopback interface. Everything the tests start
# (static server, AIOStreams server, fixture addon, browser) can then reach
# 127.0.0.1 and nothing else: not the internet and not the LAN.
# No root needed: an unprivileged user namespace maps us to root just long enough
# to bring loopback up, then a second one maps us back to our own user id.

# Usage: enter_private_network "$0" "$@"   (returns only when already inside)
enter_private_network() {
  if [ "${LEGACY_TESTS_PRIVATE_NET:-}" = 1 ]; then
    return 0
  fi
  exec unshare --user --map-root-user --net sh -c '
    ip link set lo up || exit 1
    uid="$1"; gid="$2"; shift 2
    exec unshare --user --map-user="$uid" --map-group="$gid" \
      env LEGACY_TESTS_PRIVATE_NET=1 "$@"
  ' sh "$(id -u)" "$(id -g)" "$@"
}

# True when the only network interface is loopback.
private_network_ok() {
  local others
  others="$(ip -o link show | awk -F': ' '{print $2}' | grep -v '^lo$' || true)"
  [ -z "$others" ]
}
