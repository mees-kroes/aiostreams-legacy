#!/usr/bin/python3 -I
"""In-app checks of the lite switch (legacy/lite/lite-switch.js).

Called by walk.sh --walk switch, which starts the servers inside a private
network first. One browser session, the steps in order:

  a  at start lite is on and the hint shows and says ON (a browser whose
     default is off gets legacy.lite = 'on' and a reload first)
  b  Play/Pause while the hint shows opens the panel
  c  with the panel open, Down and Right move neither focus nor location.hash
  d  Back closes the panel, keeps focus, and the app does not exit
  e  Play/Pause, Enter: after the reload lite is off and the hint says OFF
  f  signed in (walk.py's steps 1 to 6), on home: Play/Pause opens the panel,
     Back closes it, Right still moves focus
  g  in the video player (walk.py's steps 8 to 11): Play/Pause opens no panel
     and the player pauses (a pause() call on the AVPlay stub)
  h  back on home: Play/Pause, Enter: after the reload lite is on again and
     the app comes back signed in
  i  with the app's root hidden: Play/Pause, Enter still flip the value

The session tool sends only Up, Down, Left, Right, Enter and Back, so
Play/Pause is a KeyboardEvent dispatched on the focused element by eval.

Writes <shots>/switch.txt (a person reads it), switch.json and screenshots.
Exit code 0 when every step passed, 1 otherwise.

Usage: switch.py --browser 63|modern --session-command JSON --app URL
                 --server URL --user-file FILE --shots DIR [--viewport WxH]
"""

import argparse
import importlib.util
import json
import sys
from pathlib import Path

# walk.py is a script beside this one, not a package; -I keeps its folder off sys.path.
# No __pycache__ in the source tree.
sys.dont_write_bytecode = True
_SPEC = importlib.util.spec_from_file_location("walk", str(Path(__file__).with_name("walk.py")))
walk_module = importlib.util.module_from_spec(_SPEC)
_SPEC.loader.exec_module(walk_module)

HINT_ID = "legacy-lite-hint"
PANEL_ID = "legacy-lite-panel"
STEP_COUNT = 9
# The switch opens its panel from a timeout after the key; this covers it.
KEY_SETTLE = 0.6
# The switch reloads 300 ms after OK.
RELOAD_SECONDS = 20
EXIT_LINE = "[tizen-stub] application exit"

# A remote's Play/Pause, keydown then keyup, on the focused element. Chromium 63
# does not take keyCode from the constructor, so it is set on the event.
# Returns whether a listener called preventDefault on the keydown.
PRESS_PLAY_PAUSE = r"""
(function () {
  var target = document.activeElement || document.body;
  function send(type) {
    var e = new KeyboardEvent(type, { key: 'MediaPlayPause', bubbles: true, cancelable: true });
    Object.defineProperty(e, 'keyCode', { get: function () { return 10252; } });
    Object.defineProperty(e, 'which', { get: function () { return 10252; } });
    target.dispatchEvent(e);
    return e.defaultPrevented;
  }
  var taken = send('keydown');
  send('keyup');
  return taken;
})()
"""

# What the page shows of the switch, and the lite state in effect.
STATE = r"""
(function () {
  function shown(id) {
    var el = document.getElementById(id);
    if (!el) return null;
    var box = (el.firstChild || el).getBoundingClientRect();
    var style = getComputedStyle(el);
    var visible = box.width > 0 && box.height > 0 && box.top >= 0 &&
      box.bottom <= innerHeight && style.display !== 'none' && style.visibility !== 'hidden';
    return { text: el.textContent, visible: visible };
  }
  var stored = null;
  try { stored = localStorage.getItem('legacy.lite'); } catch (error) { stored = 'error'; }
  return JSON.stringify({
    lite: document.documentElement.classList.contains('legacy-lite'),
    stored: stored,
    reduce: matchMedia('(prefers-reduced-motion: reduce)').matches,
    hash: location.hash,
    hint: shown('%s'),
    panel: shown('%s')
  });
})()
""" % (HINT_ID, PANEL_ID)

# Lite is on by default below Chromium 85 (lite/lite-prelude.js).
DEFAULT_ON = "Number((/Chrome\\/(\\d+)/.exec(navigator.userAgent) || [0, 0])[1]) < 85"

# Set before OK; a reload clears it. The switch starts on DOMContentLoaded,
# which comes before readyState 'complete' (not before 'interactive').
MARK = "(window.__switchCheckMark = true)"
STARTED = "document.readyState === 'complete'"
RELOADED = "!window.__switchCheckMark && " + STARTED

AUTH_INPUT = "[data-ui=auth-card] input"
SIGN_IN_FORM = "[data-ui=auth-card], input[type=password]"
PAUSE_CALLS = "(%s.match(/(^|\\n)pause\\(/g) || []).length" % walk_module.AVPLAY_CALLS


class StepFailed(Exception):
    """A step could not reach the state it checks; later steps are not run."""


class Checks:
    """The session plus what each step found."""

    def __init__(self, walk, shots_dir):
        self.walk = walk
        self.shots_dir = shots_dir
        self.results = []

    def eval(self, expression):
        return self.walk.run("eval " + " ".join(expression.split("\n"))).get("value")

    def state(self):
        value = self.eval(STATE)
        return json.loads(value) if isinstance(value, str) else {}

    def play_pause(self):
        taken = self.eval(PRESS_PLAY_PAUSE)
        self.walk.run("wait %g" % KEY_SETTLE)
        return bool(taken)

    def key(self, name):
        self.walk.run("key " + name)
        self.walk.run("wait %g" % KEY_SETTLE)

    def exits(self):
        console = self.walk.run("log").get("console", [])
        return sum(1 for line in console if EXIT_LINE in line)

    def ok_and_reload(self):
        """OK on the open panel, then wait for the page the reload brings."""
        self.eval(MARK)
        self.walk.run("key Enter")
        return self.walk.run("wait-until %d %s" % (RELOAD_SECONDS, RELOADED)).get("ok", False)

    def shot(self, name):
        path = self.shots_dir / (name + ".png")
        reply = self.walk.run("screenshot " + str(path))
        return path.name if reply.get("ok") else None

    def add(self, letter, name, passed, detail, shot=None):
        self.results.append({"step": letter, "name": name, "passed": bool(passed),
                             "detail": detail, "screenshot": shot})
        print("  %s %-14s %s  %s" % (letter, name, "PASS" if passed else "FAIL", detail),
              flush=True)
        return passed


def problems_text(problems, fine):
    return "; ".join(problems) if problems else fine


def hint_problems(state, word):
    hint = state.get("hint")
    if not hint:
        return ["no hint"]
    problems = []
    if not hint["visible"]:
        problems.append("hint not visible")
    if ("Reduced animations: %s." % word) not in hint["text"]:
        problems.append("hint says %r" % hint["text"])
    return problems


def step_start(checks):
    if not checks.walk.wait_for(60, AUTH_INPUT) or \
            not checks.walk.run("wait-until 30 " + STARTED).get("ok"):
        raise StepFailed("no first screen within 60 s")
    detail = ""
    if not checks.eval(DEFAULT_ON):
        # Lite is off by default here; the steps below start from lite on.
        checks.eval("localStorage.setItem('legacy.lite', 'on')")
        checks.eval(MARK)
        checks.eval("location.reload()")
        if not checks.walk.run("wait-until %d %s" % (RELOAD_SECONDS, RELOADED)).get("ok") or \
                not checks.walk.wait_for(60, AUTH_INPUT):
            raise StepFailed("no first screen after setting legacy.lite to on")
        detail = " (default off in this browser: legacy.lite set to on first)"
    state = checks.state()
    shot = checks.shot("a-start-hint")
    problems = hint_problems(state, "ON")
    if not state.get("lite"):
        problems.append("html has no legacy-lite class")
    return checks.add("a", "start-hint", not problems,
                      problems_text(problems, "lite on, hint says ON" + detail), shot)


def step_panel_on_hint(checks):
    taken = checks.play_pause()
    state = checks.state()
    shot = checks.shot("b-panel")
    problems = []
    if not state.get("panel"):
        problems.append("no panel")
    elif not state["panel"]["visible"]:
        problems.append("panel not visible")
    if state.get("hint"):
        problems.append("the hint is still there")
    if not taken:
        problems.append("the key was not taken")
    if not checks.add("b", "panel-on-hint", not problems,
                      problems_text(problems, "panel open: %r" % (state.get("panel") or {}).get("text")),
                      shot):
        raise StepFailed("the panel did not open")
    return True


def step_panel_holds_keys(checks):
    focus_before = checks.walk.focus()
    hash_before = checks.state().get("hash")
    checks.key("Down")
    checks.key("Right")
    focus_after = checks.walk.focus()
    state = checks.state()
    problems = []
    if focus_after != focus_before:
        problems.append("focus moved: %s -> %s" % (focus_before, focus_after))
    if state.get("hash") != hash_before:
        problems.append("hash changed: %r -> %r" % (hash_before, state.get("hash")))
    if not state.get("panel"):
        problems.append("the panel closed")
    return checks.add("c", "panel-holds-keys", not problems,
                      problems_text(problems, "Down, Right: focus and hash unchanged"))


def step_back_closes(checks):
    focus_before = checks.walk.focus()
    checks.key("Back")
    checks.walk.run("wait 1")
    state = checks.state()
    focus_after = checks.walk.focus()
    exits = checks.exits()
    problems = []
    if state.get("panel"):
        problems.append("the panel is still open")
    if focus_after != focus_before:
        problems.append("focus moved: %s -> %s" % (focus_before, focus_after))
    if exits:
        problems.append("the app exited")
    if not checks.walk.present(AUTH_INPUT):
        problems.append("the first screen is gone")
    return checks.add("d", "back-closes", not problems,
                      problems_text(problems, "panel closed, focus unchanged, no app exit"))


def step_turn_off(checks):
    checks.play_pause()
    if not checks.state().get("panel"):
        checks.add("e", "turn-off", False, "Play/Pause opened no panel")
        raise StepFailed("no panel to turn lite off")
    if not checks.ok_and_reload():
        checks.add("e", "turn-off", False, "no reload within %d s of OK" % RELOAD_SECONDS)
        raise StepFailed("no reload")
    if not checks.walk.wait_for(30, AUTH_INPUT):
        checks.add("e", "turn-off", False, "no first screen within 30 s of the reload")
        raise StepFailed("no first screen")
    state = checks.state()
    shot = checks.shot("e-after-off")
    problems = hint_problems(state, "OFF")
    if state.get("stored") != "off":
        problems.append("legacy.lite is %r" % state.get("stored"))
    if state.get("lite"):
        problems.append("html still has the legacy-lite class")
    if state.get("reduce"):
        problems.append("matchMedia reduce still matches")
    return checks.add("e", "turn-off", not problems,
                      problems_text(problems, "reloaded: stored off, no class, reduce false, "
                                              "hint says OFF"), shot)


def step_home(checks):
    walk = checks.walk
    for step in walk_module.STEPS[:6]:
        if not step(walk):
            checks.add("f", "home-panel", False, "sign-in step %s not reached" % walk.steps[-1]["name"])
            raise StepFailed("not signed in")
    walk.wait_hint_gone()
    # A first Down puts focus on the page, as the main walk's first press does.
    checks.key("Down")
    focus_before = walk.focus()
    taken = checks.play_pause()
    state = checks.state()
    shot = checks.shot("f-home-panel")
    problems = []
    if taken:
        problems.append("the app took the key")
    if not state.get("panel"):
        problems.append("Play/Pause opened no panel")
    checks.key("Back")
    if checks.state().get("panel"):
        problems.append("Back did not close the panel")
    focus_closed = walk.focus()
    if focus_closed != focus_before:
        problems.append("focus moved while the panel was open: %s -> %s"
                        % (focus_before, focus_closed))
    checks.key("Right")
    focus_after = walk.focus()
    if focus_after == focus_closed:
        problems.append("Right did not move focus after the panel closed")
    return checks.add("f", "home-panel", not problems,
                      problems_text(problems, "panel opened and closed; Right moved focus to %s"
                                    % focus_after), shot)


def step_player(checks):
    walk = checks.walk
    for step in walk_module.STEPS[7:11]:
        if not step(walk):
            checks.add("g", "player-keeps-key", False,
                       "player step %s not reached" % walk.steps[-1]["name"])
            raise StepFailed("no player")
    pauses_before = checks.eval(PAUSE_CALLS) or 0
    taken = checks.play_pause()
    walk.run("wait 1")
    state = checks.state()
    pauses_after = checks.eval(PAUSE_CALLS) or 0
    shot = checks.shot("g-player")
    problems = []
    if state.get("panel"):
        problems.append("a panel opened")
    if not taken:
        problems.append("the player did not take the key")
    if pauses_after <= pauses_before:
        problems.append("no new pause() call (%s before, %s after)" % (pauses_before, pauses_after))
    return checks.add("g", "player-keeps-key", not problems,
                      problems_text(problems, "no panel; pause() calls %s -> %s"
                                    % (pauses_before, pauses_after)), shot)


def step_turn_on(checks):
    walk = checks.walk
    if not walk_module.step_back_home(walk):
        checks.add("h", "turn-on", False, "not back on home")
        raise StepFailed("not on home")
    checks.play_pause()
    if not checks.state().get("panel"):
        checks.add("h", "turn-on", False, "Play/Pause on home opened no panel")
        raise StepFailed("no panel to turn lite on")
    if not checks.ok_and_reload():
        checks.add("h", "turn-on", False, "no reload within %d s of OK" % RELOAD_SECONDS)
        raise StepFailed("no reload")
    shell = walk.wait_for(40, "[data-ui=shell]")
    state = checks.state()
    shot = checks.shot("h-after-on")
    problems = []
    if not shell:
        problems.append("no app shell within 40 s")
    if walk.present(SIGN_IN_FORM):
        problems.append("the sign-in form is back")
    if state.get("stored") != "on":
        problems.append("legacy.lite is %r" % state.get("stored"))
    if not state.get("lite"):
        problems.append("html has no legacy-lite class")
    return checks.add("h", "turn-on", not problems,
                      problems_text(problems, "reloaded: stored on, class back, still signed in"),
                      shot)


def step_hidden_root(checks):
    walk = checks.walk
    # After the hint, so the key goes the way that yields to the app.
    walk.wait_hint_gone()
    hidden = checks.eval("(function () { var root = document.getElementById('root');"
                         " if (!root) return false; root.style.display = 'none'; return true; })()")
    walk.run("wait 0.5")
    stored_before = checks.state().get("stored")
    checks.play_pause()
    panel = checks.state().get("panel")
    shot = checks.shot("i-hidden-root-panel")
    problems = []
    if not hidden:
        problems.append("no #root to hide")
    if not panel:
        problems.append("Play/Pause opened no panel")
    elif not checks.ok_and_reload():
        problems.append("no reload within %d s of OK" % RELOAD_SECONDS)
    state = checks.state()
    if state.get("stored") != "off":
        problems.append("legacy.lite went %r -> %r" % (stored_before, state.get("stored")))
    if state.get("lite"):
        problems.append("html still has the legacy-lite class")
    return checks.add("i", "hidden-root", not problems,
                      problems_text(problems, "root hidden: legacy.lite %r -> %r"
                                    % (stored_before, state.get("stored"))), shot)


STEPS = [
    ("a", "start-hint", step_start),
    ("b", "panel-on-hint", step_panel_on_hint),
    ("c", "panel-holds-keys", step_panel_holds_keys),
    ("d", "back-closes", step_back_closes),
    ("e", "turn-off", step_turn_off),
    ("f", "home-panel", step_home),
    ("g", "player-keeps-key", step_player),
    ("h", "turn-on", step_turn_on),
    ("i", "hidden-root", step_hidden_root),
]


def run_steps(checks):
    """Every step in order; after one that could not reach its state, the rest are not run."""
    for index, (letter, name, step) in enumerate(STEPS):
        try:
            step(checks)
        except StepFailed as error:
            if not checks.results or checks.results[-1]["step"] != letter:
                checks.add(letter, name, False, str(error))
            for later_letter, later_name, _ in STEPS[index + 1:]:
                checks.add(later_letter, later_name, False, "not run: step %s failed" % letter)
            return str(error)
    return ""


def write_text_log(path, browser, results, walk_steps, errors, stopped_reason):
    lines = ["Lite switch checks in %s" % browser, ""]
    for result in results:
        lines.append("%s %s: %s - %s" % (result["step"], result["name"],
                                         "PASS" if result["passed"] else "FAIL", result["detail"]))
        if result["screenshot"]:
            lines.append("   screenshot: %s" % result["screenshot"])
    lines.append("")
    lines.append("Main walk steps used: %s" % (", ".join(
        "%02d %s %s" % (s["number"], s["name"], "reached" if s["reached"] else "NOT REACHED")
        for s in walk_steps) or "none"))
    lines.append("Uncaught errors: %d" % len(errors))
    for line in errors[:5]:
        lines.append("   " + line)
    if stopped_reason:
        lines.append("Stopped early: " + stopped_reason)
    passed = sum(1 for r in results if r["passed"])
    lines.append("Steps passed: %d of %d" % (passed, STEP_COUNT))
    Path(path).write_text("\n".join(lines) + "\n")


def main():
    parser = argparse.ArgumentParser(prog="switch.py")
    parser.add_argument("--browser", required=True)
    parser.add_argument("--session-command", required=True)
    parser.add_argument("--app", required=True)
    parser.add_argument("--server", required=True)
    parser.add_argument("--user-file", required=True)
    parser.add_argument("--shots", required=True)
    parser.add_argument("--viewport", default="")
    args = parser.parse_args()

    shots_dir = Path(args.shots).resolve()
    shots_dir.mkdir(parents=True, exist_ok=True)
    for old in shots_dir.glob("*.png"):
        old.unlink()
    user = walk_module.read_user_file(args.user_file)
    command = json.loads(args.session_command) + ["--wait", "1"]
    if args.viewport:
        command += ["--viewport", args.viewport]
    command.append(args.app)

    print("Lite switch checks in %s at %s" % (args.browser,
                                              args.viewport or "the default viewport"), flush=True)
    stderr_file = open(shots_dir / "session-stderr.txt", "wb")
    stopped_reason = ""
    session = None
    checks = None
    errors = []
    try:
        session = walk_module.Session(command, stderr_file)
        if not session.start.get("ok"):
            stopped_reason = "browser did not start: %s" % session.start.get("error", "?")
        else:
            walk = walk_module.Walk(session, shots_dir, args.server, user["uuid"],
                                    user["password"])
            checks = Checks(walk, shots_dir)
            stopped_reason = run_steps(checks)
            errors = session.step("log").get("errors", [])
            if errors:
                print("  uncaught errors: %d (first: %s)" % (len(errors), errors[0]))
    except walk_module.SessionGone as error:
        stopped_reason = str(error)
    finally:
        if session is not None:
            session.close()
        stderr_file.close()

    results = checks.results if checks else []
    walk_steps = checks.walk.steps if checks else []
    (shots_dir / "switch.json").write_text(json.dumps(
        {"browser": args.browser, "results": results, "walk_steps": walk_steps,
         "uncaught_errors": errors, "stopped": stopped_reason}, indent=1) + "\n")
    write_text_log(shots_dir / "switch.txt", args.browser, results, walk_steps, errors,
                   stopped_reason)
    passed = sum(1 for r in results if r["passed"])
    print("Steps passed: %d of %d%s" % (passed, STEP_COUNT,
                                       "" if not stopped_reason else " (" + stopped_reason + ")"))
    print("Log: %s" % (shots_dir / "switch.txt"))
    if stopped_reason or passed != STEP_COUNT or len(results) != STEP_COUNT:
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
