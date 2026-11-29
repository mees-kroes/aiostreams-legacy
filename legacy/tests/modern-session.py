#!/usr/bin/python3 -I
"""chromium63-session, but in a current Chromium, for reference screenshots.

Loads /home/user/tools/chromium-63/bin/chromium63.py as a module and runs its
session mode with another browser binary. Everything else is the same code: the
host allowlist, the resolver and dead-proxy lock, the WebRTC preference, the
private X server and the steps. Only the binary, the profile folder and the
sandbox flags differ (a current Chromium runs with its full sandbox).

Usage: modern-session.py --browser PATH [--wait SECONDS] [--viewport WxH] URL < steps
"""

import argparse
import importlib.util
import shutil
import sys
from pathlib import Path

TOOL_SCRIPT = Path("/home/user/tools/chromium-63/bin/chromium63.py")
SCRATCH = Path(__file__).resolve().parent.parent / ".scratch"
PROFILE_ROOT = SCRATCH / "tests-modern-profile"
# A current Chromium puts its singleton socket under TMPDIR, and a socket path
# must stay under 108 bytes; the tool's per-profile TMPDIR is too deep for that.
SHORT_TMPDIR = SCRATCH / "t"


def load_tool():
    # Leave no __pycache__ in the tool folder.
    sys.dont_write_bytecode = True
    spec = importlib.util.spec_from_file_location("chromium63_tool", str(TOOL_SCRIPT))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def main():
    parser = argparse.ArgumentParser(prog="modern-session.py")
    parser.add_argument("--browser", required=True, help="path to a current Chromium or Chrome")
    parser.add_argument("--wait", type=float, default=0)
    parser.add_argument("--viewport", metavar="WIDTHxHEIGHT",
                        help="CSS viewport, e.g. 1280x720 (default 1920x1080)")
    parser.add_argument("url")
    args = parser.parse_args()

    tool = load_tool()
    browser = Path(args.browser)
    if not browser.is_file():
        tool.fail("browser binary missing: %s" % browser)
    if args.wait < 0 or args.wait > 600:
        tool.fail("--wait must be between 0 and 600 seconds")
    viewport = tool.parse_viewport(args.viewport) if args.viewport else None

    tool.CHROME = browser
    tool_environment = tool.chrome_environment

    def chrome_environment(profile_dir):
        env = tool_environment(profile_dir)
        SHORT_TMPDIR.mkdir(parents=True, exist_ok=True)
        env["TMPDIR"] = str(SHORT_TMPDIR)
        return env

    tool.chrome_environment = chrome_environment
    tool.PROFILE_ROOT = PROFILE_ROOT
    tool.SANDBOX_FLAGS = []
    tool.QUIET_FLAGS = tool.QUIET_FLAGS + [
        "--disable-features=OptimizationHints,MediaRouter,Translate",
        "--password-store=basic",
        "--ozone-platform=x11",
    ]

    allowed_hosts = tool.build_allowed_hosts([])
    tool.check_start_url(args.url, allowed_hosts)
    tool.check_dead_proxy_is_dead()
    SHORT_TMPDIR.mkdir(parents=True, exist_ok=True)
    before = set(SHORT_TMPDIR.iterdir())
    try:
        return tool.run_session(args.url, allowed_hosts, args.wait, viewport)
    finally:
        remove_new_entries(SHORT_TMPDIR, before)


def remove_new_entries(folder, before):
    """Remove what this run's browser left in folder (it is killed, not closed)."""
    for entry in folder.iterdir():
        if entry not in before and entry.name.startswith("org.chromium.Chromium."):
            shutil.rmtree(str(entry), ignore_errors=True)


if __name__ == "__main__":
    sys.exit(main())
