#!/usr/bin/python3 -I
"""Walk the legacy TV app through its main screens with remote keys.

Called by walk.sh, which starts the servers inside a private network first.
Drives one browser session (chromium63-session, chromium47-session or
modern-session.py) step by step, saves one screenshot per step and writes:
  <shots>/walk.txt   the log a person reads
  <shots>/walk.json  the same as data, for test.sh and compare.mjs

Usage: walk.py --browser 63|47|modern --session-command JSON --app URL
               --server URL --user-file FILE --shots DIR [--viewport WxH]
"""

import argparse
import json
import os
import select
import subprocess
import sys
import time
from pathlib import Path

# How long one session step may take before the walk gives up on the browser.
STEP_REPLY_SECONDS = 200

AVPLAY_CALLS = "(window.__walkAvplayCalls || []).join('\\n')"

# The lite switch (lite/lite-switch.js) shows a hint for 8 s at every start,
# from DOMContentLoaded on; screenshots are taken once it has gone. readyState
# 'interactive' comes before DOMContentLoaded, 'complete' only after it.
HINT_GONE = "document.readyState === 'complete' && !document.getElementById('legacy-lite-hint')"
HINT_WAIT_SECONDS = 15

# The title every walk opens, so the two browsers' title pages can be compared:
# the first poster of the first row on home.
FIRST_POSTER = ("(function () {"
                " var row = document.querySelector('[data-ui=home-rows] [data-ui=media-row]');"
                " var item = row && row.querySelector('[data-ui=media-row-item]');"
                " return item && item.querySelector('a, button, [tabindex]'); })()")


class SessionGone(Exception):
    pass


class Session:
    """One browser session process: send a step line, read one JSON line back."""

    def __init__(self, command, stderr_file):
        self.process = subprocess.Popen(command, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                        stderr=stderr_file)
        self.buffer = b""
        self.start = self.read_reply()

    def read_reply(self):
        deadline = time.monotonic() + STEP_REPLY_SECONDS
        stdout_fd = self.process.stdout.fileno()
        while b"\n" not in self.buffer:
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                raise SessionGone("the browser session did not answer in time")
            ready, _, _ = select.select([stdout_fd], [], [], remaining)
            if not ready:
                continue
            data = os.read(stdout_fd, 65536)
            if not data:
                raise SessionGone("the browser session ended")
            self.buffer += data
        line, self.buffer = self.buffer.split(b"\n", 1)
        return json.loads(line.decode("utf-8", errors="replace"))

    def step(self, line):
        try:
            self.process.stdin.write((line + "\n").encode("utf-8"))
            self.process.stdin.flush()
        except (BrokenPipeError, OSError):
            raise SessionGone("the browser session ended")
        return self.read_reply()

    def close(self):
        try:
            self.step("quit")
        except (SessionGone, ValueError):
            pass
        try:
            self.process.stdin.close()
        except OSError:
            pass
        try:
            self.process.wait(timeout=30)
        except subprocess.TimeoutExpired:
            self.process.kill()
            self.process.wait(timeout=10)


class Walk:
    """The walk's state: the session, where shots go, and what each step found."""

    def __init__(self, session, shots_dir, server_url, uuid, password):
        self.session = session
        self.shots_dir = shots_dir
        self.server_url = server_url
        self.uuid = uuid
        self.password = password
        self.steps = []
        self.seen_errors = 0
        self.seen_console_errors = 0
        self.notes = []
        self.key_presses = []

    # -- small helpers -----------------------------------------------------

    def run(self, line):
        return self.session.step(line)

    def present(self, selector):
        reply = self.run("eval !!document.querySelector(%s)" % json.dumps(selector))
        return bool(reply.get("value"))

    def wait_for(self, seconds, selector):
        return self.run("wait-for %g %s" % (seconds, selector)).get("ok", False)

    def focus(self):
        return self.run("focus").get("focus", "?")

    def focus_inside(self, selector):
        expression = ("!!(document.activeElement && document.activeElement.closest && "
                      "document.activeElement.closest(%s))" % json.dumps(selector))
        return bool(self.run("eval " + expression).get("value"))

    def press(self, key, settle=0.8):
        """Press a key, return (focus before, focus after)."""
        before = self.focus()
        self.run("key " + key)
        self.run("wait %g" % settle)
        after = self.focus()
        self.key_presses.append({"key": key, "before": before, "after": after,
                                 "moved": before != after})
        return before, after

    def type_into_focused_input(self, text):
        """Enter starts editing a TV text field; then the text goes in."""
        self.run("key Enter")
        self.run("wait 0.5")
        self.run("type " + text)
        self.run("wait 0.3")

    def note(self, text):
        self.notes.append(text)

    def wait_hint_gone(self):
        if not self.run("wait-until %g %s" % (HINT_WAIT_SECONDS, HINT_GONE)).get("ok", False):
            self.note("the lite switch's hint was still on screen after %d s" % HINT_WAIT_SECONDS)

    # -- recording one step ------------------------------------------------

    def record(self, number, name, reached, detail=""):
        shot = self.shots_dir / ("%02d-%s.png" % (number, name))
        shot_reply = self.run("screenshot " + str(shot))
        log = self.run("log")
        errors = log.get("errors", [])
        console_errors = [line for line in log.get("console", [])
                          if line.startswith("console.error") or line.startswith("browser error")]
        step = {
            "number": number,
            "name": name,
            "reached": bool(reached),
            "detail": detail,
            "focus": self.focus(),
            "screenshot": shot.name if shot_reply.get("ok") else None,
            "uncaught_errors": errors[self.seen_errors:],
            "console_errors": console_errors[self.seen_console_errors:],
            "key_presses": self.key_presses,
            "notes": self.notes,
        }
        self.seen_errors = len(errors)
        self.seen_console_errors = len(console_errors)
        self.key_presses = []
        self.notes = []
        self.steps.append(step)
        print("  %02d %-16s %s  %s" % (number, name, "reached" if reached else "NOT REACHED",
                                       detail), flush=True)
        return reached


# -- the walk, one function per step ----------------------------------------

def step_first_screen(walk):
    reached = walk.wait_for(60, "[data-ui=auth-card] input")
    walk.wait_hint_gone()
    walk.run("wait 1.5")
    return walk.record(1, "first-screen", reached, "server address form" if reached else
                       "no server address form within 60 s")


def step_server_address(walk):
    if not walk.focus_inside("input"):
        walk.note("focus was not on the address field; pressed Up to reach it")
        walk.press("Up")
    walk.type_into_focused_input(walk.server_url)
    value = walk.run("eval (document.querySelector('[data-ui=auth-card] input') || {}).value")
    typed = value.get("value") == walk.server_url
    return walk.record(2, "server-address", typed,
                       "address typed" if typed else "address field holds %r" % value.get("value"))


def step_connect(walk):
    walk.run("key Enter")
    reached = walk.wait_for(30, "input[type=password], [data-ui=user-picker]")
    walk.run("wait 1.5")
    return walk.record(3, "connect", reached, "sign-in form" if reached else
                       "no sign-in form within 30 s")


def step_sign_in(walk):
    if walk.present("input[type=password]"):
        if not walk.focus_inside("input"):
            walk.note("focus was not on the user name field; pressed Up to reach it")
            walk.press("Up")
        walk.type_into_focused_input(walk.uuid)
        walk.press("Down")
        walk.type_into_focused_input(walk.password)
        walk.run("key Enter")
    else:
        walk.note("no password form: the server went straight to a user picker")
    reached = walk.wait_for(40, "[data-ui=shell], [data-ui=user-picker-user]")
    walk.run("wait 1")
    return walk.record(4, "sign-in", reached, "signed in" if reached else
                       "still on the sign-in form after 40 s")


def step_profile_pick(walk):
    if walk.present("[data-ui=user-picker-user]") and not walk.present("[data-ui=shell]"):
        walk.run("key Enter")
        reached = walk.wait_for(30, "[data-ui=shell]")
        detail = "profile picked" if reached else "profile picker did not close"
    else:
        reached = walk.present("[data-ui=shell]")
        detail = "no profile picker shown (one profile)"
    return walk.record(5, "profile-pick", reached, detail)


def step_home(walk):
    reached = walk.wait_for(40, "[data-ui=media-row-item]")
    walk.run("wait 3")
    count = walk.run("eval document.querySelectorAll('[data-ui=media-row-item]').length")
    detail = "%s titles in rows" % count.get("value", "?") if reached else "no title rows"
    return walk.record(6, "home", reached, detail)


def step_move_focus(walk):
    for key in ["Down", "Right", "Right", "Down", "Right"]:
        walk.press(key)
    # A press at the edge of the screen may rightly not move focus, so the step
    # counts as reached when at least one Right and one Down press moved it.
    moved = [press for press in walk.key_presses if press["moved"]]
    moved_keys = set(press["key"] for press in moved)
    reached = "Right" in moved_keys and "Down" in moved_keys
    detail = "focus moved on %d of %d key presses" % (len(moved), len(walk.key_presses))
    return walk.record(7, "move-focus", reached, detail)


def step_open_title(walk):
    # Keys were tested in move-focus; here every browser opens the same title.
    found = walk.run("eval (function () { var el = %s; if (el) { el.focus(); } return !!el; })()"
                     % FIRST_POSTER).get("value")
    if found:
        walk.note("focused the first poster of the first row by script")
    else:
        walk.note("no poster in the first row; pressed Enter where focus was")
    walk.run("wait 0.8")
    walk.run("key Enter")
    reached = walk.wait_for(30, "[data-ui=item-page]")
    walk.run("wait 2")
    name = walk.run("eval (document.querySelector('[data-ui=item-name], [data-ui=item-title]') || {}).textContent")
    detail = "title page of %s" % name.get("value") if reached else "no title page within 30 s"
    return walk.record(8, "open-title", reached, detail)


def step_versions(walk):
    walk.note("focus on the title page: " + walk.focus())
    walk.run("key Enter")
    walk.wait_for(20, "[data-ui=versions-list] [data-ui=version], [data-ui=video], "
                      "[data-ui=player-controls]")
    walk.run("wait 1.5")
    if walk.present("[data-ui=versions-list]"):
        count = walk.run("eval document.querySelectorAll('[data-ui=version]').length")
        return walk.record(9, "versions", True, "version list with %s entries" % count.get("value"))
    calls = walk.run("eval " + AVPLAY_CALLS).get("value") or ""
    if calls:
        walk.note("no version list: Enter on the title page started playback directly")
        return walk.record(9, "versions", True, "no version list (played directly)")
    return walk.record(9, "versions", False, "Enter on the title page opened no version list and no player")


def step_playback(walk):
    if walk.present("[data-ui=versions-list]"):
        if not walk.focus_inside("[data-ui=version]"):
            walk.press("Down")
        walk.run("key Enter")
    reached = walk.run("wait-until 30 /(^|\\n)play\\(/.test(%s)" % AVPLAY_CALLS).get("ok", False)
    walk.run("wait 3")
    calls = walk.run("eval " + AVPLAY_CALLS).get("value") or ""
    detail = "AVPlay play() called" if reached else "AVPlay play() not called within 30 s"
    walk.note("AVPlay calls:\n" + (calls or "(none)"))
    return walk.record(10, "playback", reached, detail)


def step_player_controls(walk):
    # The test's AVPlay stub plays a pretend film (server/avplay-recorder.js), so the
    # player leaves its spinner; a key press brings up the controls.
    ready = walk.wait_for(20, "[data-ui=player-controls]:not([data-loading])")
    walk.run("key Up")
    walk.run("wait 1.5")
    detail = "player controls shown" if ready else "player still loading after 20 s"
    return walk.record(11, "player-controls", ready, detail)


def step_back_home(walk):
    for _ in range(5):
        if walk.present("[data-ui=home-rows]") and not walk.present("[data-ui=item-page]") \
                and not walk.present("[data-ui=player-controls]"):
            break
        walk.run("key Back")
        walk.run("wait 2")
    reached = walk.present("[data-ui=home-rows]") and not walk.present("[data-ui=item-page]")
    return walk.record(12, "back-home", reached, "home again" if reached else
                       "not back on home after 5 Back presses")


def open_rail_page(walk, page):
    """Focus the rail's entry for page (by script: the rail keys were tested on home), press Enter."""
    entry = "[data-ui=tv-rail] [data-ui=nav-item][data-name=%s]" % page
    found = walk.run("eval (function () { var el = document.querySelector(%s); if (el) { el.focus(); }"
                     " return !!el; })()" % json.dumps(entry)).get("value")
    if not found:
        return False
    walk.note("focused the rail entry %s by script" % page)
    walk.run("wait 0.5")
    walk.run("key Enter")
    return walk.run("wait-for 20 %s[aria-current=page]" % entry).get("ok", False)


def step_search(walk):
    reached = open_rail_page(walk, "search")
    walk.run("wait 2")
    return walk.record(13, "search", reached, "search page" if reached else "search page did not open")


def step_settings(walk):
    reached = open_rail_page(walk, "settings")
    walk.run("wait 2")
    return walk.record(14, "settings", reached, "settings page" if reached else
                       "settings page did not open")


STEPS = [
    step_first_screen,
    step_server_address,
    step_connect,
    step_sign_in,
    step_profile_pick,
    step_home,
    step_move_focus,
    step_open_title,
    step_versions,
    step_playback,
    step_player_controls,
    step_back_home,
    step_search,
    step_settings,
]

STEP_NAMES = ["first-screen", "server-address", "connect", "sign-in", "profile-pick", "home",
              "move-focus", "open-title", "versions", "playback", "player-controls", "back-home",
              "search", "settings"]


# -- the log ------------------------------------------------------------------

def write_text_log(path, browser, browser_version, steps, stopped_reason):
    lines = ["Walk in %s (%s)" % (browser, browser_version), ""]
    for step in steps:
        lines.append("%02d %s: %s - %s" % (step["number"], step["name"],
                                            "reached" if step["reached"] else "NOT REACHED",
                                            step["detail"]))
        lines.append("   screenshot: %s" % (step["screenshot"] or "not saved"))
        lines.append("   focus: %s" % step["focus"])
        for press in step["key_presses"]:
            lines.append("   key %s: %s -> %s" % (press["key"], "moved" if press["moved"]
                                                   else "focus did not move", press["after"]))
        lines.append("   uncaught errors: %d" % len(step["uncaught_errors"]))
        for line in step["uncaught_errors"]:
            lines.append("     " + line)
        lines.append("   console errors: %d" % len(step["console_errors"]))
        for line in step["console_errors"]:
            lines.append("     " + line)
        for note in step["notes"]:
            for index, text in enumerate(note.split("\n")):
                lines.append(("   note: " if index == 0 else "     ") + text)
        lines.append("")
    if stopped_reason:
        lines.append("Walk stopped early: " + stopped_reason)
    reached = sum(1 for step in steps if step["reached"])
    lines.append("Steps reached: %d of %d" % (reached, len(STEPS)))
    Path(path).write_text("\n".join(lines) + "\n")


def read_user_file(path):
    values = {}
    for line in Path(path).read_text().splitlines():
        name, _, value = line.partition("=")
        values[name.strip()] = value.strip()
    return values


def main():
    parser = argparse.ArgumentParser(prog="walk.py")
    parser.add_argument("--browser", required=True)
    parser.add_argument("--session-command", required=True, help="JSON list: the session command")
    parser.add_argument("--app", required=True, help="URL of the served app's index.html")
    parser.add_argument("--server", required=True, help="Jellyfin address the app connects to")
    parser.add_argument("--user-file", required=True, help="file with uuid= and password= lines")
    parser.add_argument("--shots", required=True, help="folder for screenshots and logs")
    parser.add_argument("--viewport", default="",
                        help="CSS viewport the session lays out at, e.g. 1280x720 (TV size)")
    args = parser.parse_args()

    shots_dir = Path(args.shots).resolve()
    shots_dir.mkdir(parents=True, exist_ok=True)
    for old in shots_dir.glob("*.png"):
        old.unlink()
    user = read_user_file(args.user_file)
    command = json.loads(args.session_command) + ["--wait", "1"]
    if args.viewport:
        command += ["--viewport", args.viewport]
    command.append(args.app)

    print("Walk in %s at %s: %s" % (args.browser, args.viewport or "the default viewport", args.app),
          flush=True)
    stderr_file = open(shots_dir / "session-stderr.txt", "wb")
    stopped_reason = ""
    walk = None
    session = None
    browser_version = "?"
    try:
        session = Session(command, stderr_file)
        if not session.start.get("ok"):
            stopped_reason = "browser did not start: %s" % session.start.get("error", "?")
        else:
            browser_version = session.start.get("browser", "?")
            walk = Walk(session, shots_dir, args.server, user["uuid"], user["password"])
            for step in STEPS:
                if not step(walk):
                    stopped_reason = "step %s was not reached" % walk.steps[-1]["name"]
                    break
    except SessionGone as error:
        stopped_reason = str(error)
    finally:
        if session is not None:
            session.close()
        stderr_file.close()

    steps = walk.steps if walk else []
    result = {"browser": args.browser, "browser_version": browser_version,
              "viewport": args.viewport or "default",
              "step_names": STEP_NAMES, "steps": steps, "stopped": stopped_reason}
    (shots_dir / "walk.json").write_text(json.dumps(result, indent=1) + "\n")
    write_text_log(shots_dir / "walk.txt", args.browser,
                   "%s, viewport %s" % (browser_version, args.viewport or "default"),
                   steps, stopped_reason)
    reached = sum(1 for step in steps if step["reached"])
    print("Steps reached: %d of %d%s" % (reached, len(STEPS),
                                         "" if not stopped_reason else " (" + stopped_reason + ")"))
    print("Log: %s" % (shots_dir / "walk.txt"))
    if reached == len(STEPS):
        return 0
    return 1


if __name__ == "__main__":
    sys.exit(main())
