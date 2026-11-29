#!/usr/bin/python3 -I
"""Scroll checks for the legacy TV app: rows and the page follow focus.

Called by walk.sh --walk scroll, which starts the servers inside a private
network first. Signs in with walk.py's first six steps, then runs the checks
twice, with lite mode on and off (localStorage['legacy.lite'], then a reload):

  row-right   15 Right presses along a home row of 20+ titles: the row never
              moves back toward its start, on any animation frame, and the
              focused card is fully on screen after every press.
  rows-down   Down through the home rows: the focused card is fully on screen
              after every press.
  episodes    on the 12-episode series, Down into the episode row and Right to
              its end: the last episode gets focus and is fully on screen.
  preview     a home card that keeps key focus opens its preview in place, and
              the card's poster no longer covers the opened details (the
              animated path fades it out; it must not stay with lite on).

A recorder in the page samples, on every animation frame, the row's scroll
position (scrollLeft, and where its cards are drawn, which counts the eased
transform layers) and the page's.

Writes <shots>/scroll.txt (a person reads it), scroll.json (every trace) and
one screenshot per check. Exit code 0 when every check passed, 1 otherwise.

Usage: scroll.py --browser 63|modern --session-command JSON --app URL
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

# Settle time after a key press: the app's glide and eased layers take 250 ms.
SETTLE = 0.7
# A draw position may wobble by subpixel rounding; more than this is a real move back.
BACK_TOLERANCE = 1.0
# How far a focused card's box may stick out of the screen (rounding).
EDGE_TOLERANCE = 1.0
# The session cuts an eval's text at 2000 characters, so traces come in pieces.
CHUNK = 1800
# After focus is put on a card by script, before the first key: a card that
# keeps focus opens its preview after 1.2 s and eases it open in 0.25 s
# (card-preview.tsx), and a press while it opens may measure cards mid-slide.
# Only Chromium 63 opens it for script focus (the :focus-visible stand-in
# matches any focus), so both browsers wait until it is open.
FOCUS_SETTLE = 2.0
RIGHT_PRESSES = 15
MIN_ROW_TITLES = 20
EPISODES = 12

# Plain ES5: it runs in Chromium 63 as it is.
RECORDER = r"""
(function () {
  if (window.__scrollRec) return 'already';
  var rec = { frames: [], running: false, row: null };
  window.__scrollRec = rec;
  function pageTop() {
    var el = document.scrollingElement || document.documentElement;
    return el.scrollTop;
  }
  function pageDrawn() {
    var layer = document.querySelector('[data-glide-layer=page]');
    return layer ? layer.getBoundingClientRect().top : null;
  }
  function rowOf(el) {
    return el && el.closest ? el.closest('[data-nav-self-scroll]') : null;
  }
  function sample(now) {
    var row = rec.row;
    var frame = { t: Math.round(now), pageTop: pageTop(), pageDrawn: pageDrawn() };
    if (row) {
      var content = row.querySelector('[data-nav-row]');
      frame.rowLeft = row.scrollLeft;
      frame.rowDrawn = content ?
        row.getBoundingClientRect().left - content.getBoundingClientRect().left : null;
    }
    rec.frames.push(frame);
    if (rec.running) requestAnimationFrame(sample);
  }
  rec.start = function () {
    rec.row = rowOf(document.activeElement);
    rec.frames = [];
    if (!rec.running) {
      rec.running = true;
      requestAnimationFrame(sample);
    }
    return !!rec.row;
  };
  rec.take = function () {
    rec.out = JSON.stringify(rec.frames);
    rec.frames = [];
    return rec.out.length;
  };
  rec.chunk = function (i) {
    return rec.out.slice(i * 1800, (i + 1) * 1800);
  };
  rec.stop = function () {
    rec.running = false;
  };
  return 'installed';
})()
"""

# Where the focused element is drawn, against the screen and its row's clip.
FOCUS_BOX = r"""
(function () {
  var el = document.activeElement;
  if (!el || el === document.body) return JSON.stringify(null);
  var r = el.getBoundingClientRect();
  var row = el.closest('[data-nav-self-scroll]');
  var clip = row ? row.getBoundingClientRect() : null;
  var item = el.closest('[data-ui=media-row-item]');
  var index = -1;
  var count = 0;
  if (item && item.parentElement) {
    var items = item.parentElement.children;
    count = items.length;
    for (var i = 0; i < items.length; i++) if (items[i] === item) index = i;
  }
  return JSON.stringify({
    left: r.left, right: r.right, top: r.top, bottom: r.bottom,
    viewW: innerWidth, viewH: innerHeight,
    clipLeft: clip ? clip.left : null, clipRight: clip ? clip.right : null,
    index: index, count: count,
    text: (el.getAttribute('aria-label') || el.textContent || '').trim().slice(0, 60)
  });
})()
"""

# The first home row with at least MIN_ROW_TITLES titles; focus its first card.
FOCUS_LONG_ROW = r"""
(function () {
  var rows = document.querySelectorAll('[data-ui=home-rows] [data-ui=media-row]');
  for (var i = 0; i < rows.length; i++) {
    var items = rows[i].querySelectorAll('[data-ui=media-row-item]');
    if (items.length < %d) continue;
    var target = items[0].querySelector('a, button, [tabindex]');
    if (!target) continue;
    target.focus();
    return i;
  }
  return -1;
})()
""" % MIN_ROW_TITLES

# The home card of the fixture series, focused.
FOCUS_SERIES = r"""
(function () {
  var items = document.querySelectorAll('[data-ui=home-rows] [data-ui=media-row-item]');
  for (var i = 0; i < items.length; i++) {
    if (items[i].textContent.indexOf('Fixture Series') < 0) continue;
    var target = items[i].querySelector('a, button, [tabindex]');
    if (target) { target.focus(); return true; }
  }
  return false;
})()
"""

# The opened preview's poster layer, which covers the details until it is gone.
OPEN_POSTER = r"""
(function () {
  var slide = document.querySelector('[data-ui=media-row-item][data-open]');
  if (!slide) return JSON.stringify(null);
  var poster = slide.querySelector('[data-ui=open-card-poster]');
  if (!poster) return JSON.stringify({ poster: false });
  var style = getComputedStyle(poster);
  return JSON.stringify({ poster: true, opacity: parseFloat(style.opacity),
                          visibility: style.visibility });
})()
"""

IN_EPISODE_ROW = ("!!(document.activeElement && document.activeElement.closest && "
                  "document.activeElement.closest('[data-ui=media-row-item]') && "
                  "document.activeElement.closest('[data-ui=media-row]')"
                  ".querySelector('[data-ui=episode-number], [data-ui=episode-image]'))")


class Checks:
    """The session plus what each check found."""

    def __init__(self, walk, shots_dir):
        self.walk = walk
        self.shots_dir = shots_dir
        self.results = []

    def eval(self, expression):
        return self.walk.run("eval " + " ".join(expression.split("\n"))).get("value")

    def eval_json(self, expression):
        value = self.eval(expression)
        return json.loads(value) if isinstance(value, str) else None

    def press(self, key):
        self.walk.run("key " + key)
        self.walk.run("wait %g" % SETTLE)

    def take_frames(self):
        """The frames recorded since the last take, read in pieces."""
        length = int(self.eval("window.__scrollRec.take()") or 0)
        text = ""
        for i in range(0, (length + CHUNK - 1) // CHUNK):
            text += self.eval("window.__scrollRec.chunk(%d)" % i) or ""
        return json.loads(text) if text else []

    def focus_box(self):
        return self.eval_json(FOCUS_BOX)

    def shot(self, name):
        path = self.shots_dir / (name + ".png")
        self.walk.run("screenshot " + str(path))
        return path.name

    def add(self, lite, name, passed, detail, trace):
        self.results.append({"lite": lite, "check": name, "passed": bool(passed),
                             "detail": detail, "trace": trace})
        print("  lite %-3s %-10s %s  %s" % (lite, name, "PASS" if passed else "FAIL", detail),
              flush=True)


def outside_screen(box):
    """Why a focused box is not fully on screen and inside its row's clip, or ''."""
    if box is None:
        return "nothing focused"
    reasons = []
    if box["left"] < -EDGE_TOLERANCE or box["top"] < -EDGE_TOLERANCE:
        reasons.append("starts off screen")
    if box["right"] > box["viewW"] + EDGE_TOLERANCE:
        reasons.append("right edge %.0f past the screen's %d" % (box["right"], box["viewW"]))
    if box["bottom"] > box["viewH"] + EDGE_TOLERANCE:
        reasons.append("bottom %.0f past the screen's %d" % (box["bottom"], box["viewH"]))
    if box["clipLeft"] is not None and box["left"] < box["clipLeft"] - EDGE_TOLERANCE:
        reasons.append("cut off by its row's left edge")
    if box["clipRight"] is not None and box["right"] > box["clipRight"] + EDGE_TOLERANCE:
        reasons.append("cut off by its row's right edge (%.0f > %.0f)"
                       % (box["right"], box["clipRight"]))
    return ", ".join(reasons)


def moves_back(frames, field):
    """The largest step back of `field` from one frame to the next, and at which frame."""
    worst = 0.0
    at = -1
    for i in range(1, len(frames)):
        before = frames[i - 1].get(field)
        now = frames[i].get(field)
        if before is None or now is None:
            continue
        if before - now > worst:
            worst = before - now
            at = i
    return worst, at


def check_row_right(checks, lite):
    row = checks.eval(FOCUS_LONG_ROW)
    checks.walk.run("wait %g" % FOCUS_SETTLE)
    if row is None or row < 0:
        checks.add(lite, "row-right", False, "no home row with %d+ titles" % MIN_ROW_TITLES, [])
        return
    checks.eval("window.__scrollRec.start()")
    presses = []
    problems = []
    checks.walk.run("wait 0.2")
    # The frame before the press, so a jump back on its first frame counts too.
    last_frame = checks.take_frames()[-1:]
    box = checks.focus_box()
    presses.append({"press": 0, "frames": last_frame, "focus": box})
    for number in range(1, RIGHT_PRESSES + 1):
        was = box["index"] if box else -1
        checks.press("Right")
        frames = checks.take_frames()
        back_left, _ = moves_back(last_frame + frames, "rowLeft")
        back_drawn, at = moves_back(last_frame + frames, "rowDrawn")
        last_frame = frames[-1:] or last_frame
        box = checks.focus_box()
        off = outside_screen(box)
        presses.append({"press": number, "frames": frames, "focus": box,
                        "back_scrollLeft": back_left, "back_drawn": back_drawn})
        if back_left > BACK_TOLERANCE or back_drawn > BACK_TOLERANCE:
            problems.append("press %d: row moved back %.0f px (scrollLeft) / %.0f px (drawn, frame %d)"
                            % (number, back_left, back_drawn, at))
        if off:
            problems.append("press %d: focus %s" % (number, off))
        # A skipped card is one a remote cannot reach.
        if box and box["index"] != was + 1:
            problems.append("press %d: focus went from card %d to card %d"
                            % (number, was + 1, box["index"] + 1))
    checks.eval("window.__scrollRec.stop()")
    checks.shot("lite-%s-row-right" % lite)
    last = presses[-1]["focus"] if presses else None
    detail = "; ".join(problems[:4]) if problems else (
        "15 presses, focus on card %d, row at %.0f px" %
        (last["index"] + 1 if last else 0, presses[-1]["frames"][-1].get("rowLeft", 0)
         if presses and presses[-1]["frames"] else 0))
    if len(problems) > 4:
        detail += "; ... %d problems in all" % len(problems)
    checks.add(lite, "row-right", not problems, detail, presses)


def check_rows_down(checks, lite):
    checks.eval(FOCUS_LONG_ROW.replace("items.length < %d" % MIN_ROW_TITLES, "items.length < 1"))
    checks.walk.run("wait %g" % FOCUS_SETTLE)
    checks.eval("window.__scrollRec.start()")
    presses = []
    problems = []
    rows = checks.eval("document.querySelectorAll('[data-ui=home-rows] [data-ui=media-row]').length")
    for number in range(1, max(2, int(rows or 0))):
        checks.press("Down")
        frames = checks.take_frames()
        box = checks.focus_box()
        presses.append({"press": number, "frames": frames, "focus": box})
        off = outside_screen(box)
        if off:
            problems.append("press %d: focus %s" % (number, off))
    checks.eval("window.__scrollRec.stop()")
    checks.shot("lite-%s-rows-down" % lite)
    detail = "; ".join(problems) if problems else "%d Down presses through %s rows" % (
        len(presses), rows)
    checks.add(lite, "rows-down", not problems, detail, presses)


def open_series(checks):
    if not checks.eval(FOCUS_SERIES):
        return False
    checks.walk.run("wait 0.8")
    checks.walk.run("key Enter")
    if not checks.walk.wait_for(30, "[data-ui=item-page] [data-ui=episode-number], "
                                    "[data-ui=item-page] [data-ui=episode-image]"):
        return False
    checks.walk.run("wait 2")
    return True


def check_episodes(checks, lite):
    if not open_series(checks):
        checks.shot("lite-%s-episodes" % lite)
        checks.add(lite, "episodes", False, "the series page with episodes did not open", [])
        return
    for _ in range(8):
        if checks.eval(IN_EPISODE_ROW):
            break
        checks.press("Down")
    checks.eval("window.__scrollRec.start()")
    presses = []
    box = checks.focus_box()
    for number in range(1, RIGHT_PRESSES + 1):
        if box and box["count"] and box["index"] == box["count"] - 1:
            break
        checks.press("Right")
        frames = checks.take_frames()
        box = checks.focus_box()
        presses.append({"press": number, "frames": frames, "focus": box})
    checks.eval("window.__scrollRec.stop()")
    checks.shot("lite-%s-episodes" % lite)
    in_row = checks.eval(IN_EPISODE_ROW)
    problems = []
    if not in_row:
        problems.append("focus is not in the episode row")
    elif box["count"] != EPISODES:
        problems.append("the episode row has %d cards, expected %d" % (box["count"], EPISODES))
    elif box["index"] != EPISODES - 1:
        problems.append("focus stopped on episode %d of %d" % (box["index"] + 1, box["count"]))
    off = outside_screen(box)
    if in_row and off:
        problems.append("focus " + off)
    detail = "; ".join(problems) if problems else "episode %d of %d focused and on screen" % (
        box["index"] + 1, box["count"])
    checks.add(lite, "episodes", not problems, detail, presses)


def check_preview(checks, lite):
    checks.eval(FOCUS_LONG_ROW)
    checks.walk.run("wait 0.5")
    # A key press, so the card has key focus in both browsers.
    checks.press("Right")
    checks.walk.run("wait %g" % (FOCUS_SETTLE + 1))
    checks.shot("lite-%s-preview" % lite)
    state = checks.eval_json(OPEN_POSTER)
    if state is None:
        checks.add(lite, "preview", False, "no card opened its preview", [])
        return
    hidden = not state["poster"] or state["opacity"] == 0 or state["visibility"] == "hidden"
    detail = "opened, poster hidden" if hidden else (
        "opened, but its poster still covers the details (opacity %g)" % state["opacity"])
    checks.add(lite, "preview", hidden, detail, [])


def back_home(checks):
    for _ in range(4):
        if checks.walk.present("[data-ui=home-rows]") and \
                not checks.walk.present("[data-ui=item-page]"):
            return True
        checks.walk.run("key Back")
        checks.walk.run("wait 2")
    return checks.walk.present("[data-ui=home-rows]")


def set_lite(checks, lite):
    """Set the lite override, reload, and wait for home; True when lite is as asked."""
    checks.eval("(localStorage.setItem('legacy.lite', %s), location.reload(), true)"
                % json.dumps(lite))
    checks.walk.run("wait 2")
    if not checks.walk.wait_for(60, "[data-ui=home-rows] [data-ui=media-row-item]"):
        return False
    # The reload starts the lite switch's hint again; keep it out of the shots.
    checks.walk.wait_hint_gone()
    checks.walk.run("wait 3")
    checks.eval(RECORDER)
    has_class = checks.eval("document.documentElement.classList.contains('legacy-lite')")
    return bool(has_class) == (lite == "on")


def run_checks(checks):
    for lite in ["on", "off"]:
        if not set_lite(checks, lite):
            checks.add(lite, "setup", False, "home did not load with lite %s" % lite, [])
            continue
        check_preview(checks, lite)
        check_row_right(checks, lite)
        check_rows_down(checks, lite)
        check_episodes(checks, lite)
        back_home(checks)


def write_text_log(path, browser, results, stopped_reason):
    lines = ["Scroll checks in %s" % browser, ""]
    for result in results:
        lines.append("lite %s %s: %s - %s" % (result["lite"], result["check"],
                                             "PASS" if result["passed"] else "FAIL",
                                             result["detail"]))
        for press in result["trace"]:
            frames = press.get("frames", [])
            lefts = [f.get("rowLeft") for f in frames if f.get("rowLeft") is not None]
            drawn = [round(f["rowDrawn"]) for f in frames if f.get("rowDrawn") is not None]
            box = press.get("focus") or {}
            lines.append("   press %2d: %3d frames, scrollLeft %s, drawn %s, focus card %s x %s..%s"
                         % (press["press"], len(frames), summary(lefts), summary(drawn),
                            box.get("index", -1) + 1, round(box.get("left", 0)),
                            round(box.get("right", 0))))
        lines.append("")
    if stopped_reason:
        lines.append("Stopped early: " + stopped_reason)
    passed = sum(1 for r in results if r["passed"])
    lines.append("Checks passed: %d of %d" % (passed, len(results)))
    Path(path).write_text("\n".join(lines) + "\n")


def summary(values):
    """first -> min/max -> last, enough to see a move back in the text log."""
    if not values:
        return "-"
    return "%s (min %s, max %s) -> %s" % (values[0], min(values), max(values), values[-1])


def main():
    parser = argparse.ArgumentParser(prog="scroll.py")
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

    print("Scroll checks in %s at %s" % (args.browser, args.viewport or "the default viewport"),
          flush=True)
    stderr_file = open(shots_dir / "session-stderr.txt", "wb")
    stopped_reason = ""
    session = None
    checks = None
    try:
        session = walk_module.Session(command, stderr_file)
        if not session.start.get("ok"):
            stopped_reason = "browser did not start: %s" % session.start.get("error", "?")
        else:
            walk = walk_module.Walk(session, shots_dir, args.server, user["uuid"],
                                    user["password"])
            checks = Checks(walk, shots_dir)
            # Sign in and reach home as the main walk does (its steps 1 to 6).
            for step in walk_module.STEPS[:6]:
                if not step(walk):
                    stopped_reason = "sign-in step %s was not reached" % walk.steps[-1]["name"]
                    break
            if not stopped_reason:
                run_checks(checks)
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
    (shots_dir / "scroll.json").write_text(json.dumps(
        {"browser": args.browser, "results": results, "stopped": stopped_reason}) + "\n")
    write_text_log(shots_dir / "scroll.txt", args.browser, results, stopped_reason)
    passed = sum(1 for r in results if r["passed"])
    print("Checks passed: %d of %d%s" % (passed, len(results),
                                        "" if not stopped_reason else " (" + stopped_reason + ")"))
    print("Log: %s" % (shots_dir / "scroll.txt"))
    # Two lite settings, four checks each.
    if stopped_reason or passed != len(results) or len(results) != 8:
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
