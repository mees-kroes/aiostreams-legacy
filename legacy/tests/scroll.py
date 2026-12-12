#!/usr/bin/python3 -I
"""Scroll checks for the legacy TV app: rows and the page follow focus.

Called by walk.sh --walk scroll, which starts the servers inside a private
network first. Signs in with walk.py's first six steps, then runs the checks
twice, with lite mode on and off (localStorage['legacy.lite'], then a reload):

  preview        a home card that keeps key focus opens its preview in place, and
                 the card's poster no longer covers the opened details (the
                 animated path fades it out; it must not stay with lite on).
  row-right      15 Right presses along a home row of 20+ titles: the row never
                 moves back toward its start, on any animation frame, and the
                 focused card is fully on screen after every press.
  row-left       then 15 Left presses back to card 1: one card per press, the
                 focused card (card 1 too) fully on screen, the row back at
                 scrollLeft 0.
  rows-down      Down through the home rows: the focused card is fully on screen
                 after every press.
  rows-up        then Up as many times, back to the top row, focus on screen.
  quick-down     (lite off) one Down to row 2, then two Down presses 0.12 s apart,
                 each scrolling while the other's eased jump is under way: row 4
                 settles exactly where single presses put it in rows-down (and, in
                 a data-nav-snap box, on its snap line 24 px below the box's top).
                 focus.ts reveal() measures from where eased jumps end, which
                 glide.ts reads from the animations' getComputedTiming().progress.
  episodes       on the 12-episode series, Down into the episode row and Right to
                 its end: the last episode gets focus and is fully on screen.
  episodes-left  then Left back to episode 1: one episode per press, episode 1 on
                 screen, the row back at scrollLeft 0.

Two rules hold for every key press of every check but preview and quick-down:

  bounded draw   on every animation frame the row's drawn position (rowDrawn), the
                 rows' box's (snapDrawn) and the page's (pageDrawn) stay between
                 where they were before the press and where they settle (within
                 DRAW_TOLERANCE px): nothing jumps past its target and back.
  focusin probe  a capture focusin listener on document, the first the page's own
                 code meets after window's, finds every row's scrollLeft, the rows'
                 box's scrollTop and window.scrollY where they were before the
                 press: focus({ preventScroll: true }) moved nothing before the
                 page's focus handlers run (media-row.tsx reads scrollLeft there).

A recorder in the page samples, on every animation frame, the row's scroll
position (scrollLeft, and where its cards are drawn, which counts the eased
transform layers), the rows' box's and the page's.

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
# How far a drawn position may stray outside [before, after] of a press (subpixel
# rounding of eased transforms); more is a jump past the target.
DRAW_TOLERANCE = 2.0
# How far a scroll position at focusin may differ from where it was before the press.
PROBE_TOLERANCE = 1.0
# focus.ts reveal(): a row comes into view this far below the top of a data-nav-snap box.
SNAP_LINE = 24
SNAP_TOLERANCE = 2.0
# Where quick-down's row may settle against where single presses put it (rounding).
LANDING_TOLERANCE = 2.0
# quick-down: the gap between its two presses (the session's key step waits 0.1 s itself),
# then the wait for the glide to settle, short of the 1.2 s after which a focused card
# opens its preview and changes size.
QUICK_GAP = 0.02
QUICK_SETTLE = 0.8
# Checks per lite setting: seven, and quick-down with lite off.
EXPECTED_CHECKS = 7 + 8

# Plain ES5: it runs in Chromium 63 as it is. No // comments: eval sends it as one line.
# innerLayer: the innermost of a scroller's glide layers, whose box counts every layer's
# transform. where(): every scroll position a focus() could move (each row's, the rows'
# box's, the window's). The focusin probe listens on document in the capture phase: only
# window's capture listeners run before it.
RECORDER = r"""
(function () {
  if (window.__scrollRec) return 'already';
  var rec = { frames: [], running: false, row: null, mark: null, probes: [] };
  window.__scrollRec = rec;
  function pageTop() {
    var el = document.scrollingElement || document.documentElement;
    return el.scrollTop;
  }
  function pageDrawn() {
    var layer = document.querySelector('[data-glide-layer=page]');
    return layer ? layer.getBoundingClientRect().top : null;
  }
  function snapBox() {
    return document.querySelector('[data-nav-snap]');
  }
  function innerLayer(box) {
    var layer = null;
    var el = box.firstElementChild;
    while (el && el.hasAttribute('data-glide-layer')) {
      layer = el;
      el = el.firstElementChild;
    }
    return layer;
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
    var snap = snapBox();
    if (snap) {
      var layer = innerLayer(snap);
      frame.snapTop = snap.scrollTop;
      frame.snapDrawn = layer ?
        snap.getBoundingClientRect().top - layer.getBoundingClientRect().top : null;
    }
    rec.frames.push(frame);
    if (rec.running) requestAnimationFrame(sample);
  }
  function where() {
    var rows = document.querySelectorAll('[data-nav-self-scroll]');
    var lefts = [];
    for (var i = 0; i < rows.length; i++) lefts.push(rows[i].scrollLeft);
    var snap = snapBox();
    return { rows: lefts, snapTop: snap ? snap.scrollTop : null, winY: window.pageYOffset };
  }
  document.addEventListener('focusin', function (event) {
    if (!rec.mark) return;
    var at = where();
    var row = rowOf(event.target);
    var rows = document.querySelectorAll('[data-nav-self-scroll]');
    at.row = -1;
    for (var i = 0; i < rows.length; i++) if (rows[i] === row) at.row = i;
    at.t = Math.round(performance.now());
    rec.probes.push(at);
  }, true);
  rec.markNow = function () {
    rec.mark = where();
    rec.probes = [];
    return rec.mark.rows.length;
  };
  rec.takeProbe = function () {
    rec.out = JSON.stringify({ mark: rec.mark, probes: rec.probes });
    rec.mark = null;
    rec.probes = [];
    return rec.out.length;
  };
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
  var homeRows = document.querySelectorAll('[data-ui=home-rows] [data-ui=media-row]');
  var section = el.closest('[data-ui=media-row]');
  var rowIndex = -1;
  for (var j = 0; j < homeRows.length; j++) if (homeRows[j] === section) rowIndex = j;
  return JSON.stringify({
    left: r.left, right: r.right, top: r.top, bottom: r.bottom,
    viewW: innerWidth, viewH: innerHeight,
    clipLeft: clip ? clip.left : null, clipRight: clip ? clip.right : null,
    index: index, count: count, rowIndex: rowIndex,
    rowLeft: row ? row.scrollLeft : null,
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

# Where the focused row (focus.ts shownBox(): its outermost data-nav-box) sits in the
# data-nav-snap box that scrolls the home rows.
SNAP_PLACE = r"""
(function () {
  var el = document.activeElement;
  var snap = document.querySelector('[data-nav-snap]');
  if (!el || !snap) return JSON.stringify(null);
  var box = null;
  for (var up = el.closest('[data-nav-box]'); up;
       up = up.parentElement ? up.parentElement.closest('[data-nav-box]') : null) box = up;
  if (!box) return JSON.stringify(null);
  return JSON.stringify({
    offset: box.getBoundingClientRect().top - snap.getBoundingClientRect().top,
    scrollTop: snap.scrollTop, maxTop: snap.scrollHeight - snap.clientHeight
  });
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

    def take_probe(self):
        """What the focusin probe found since markNow(): {"mark": ..., "probes": [...]}."""
        length = int(self.eval("window.__scrollRec.takeProbe()") or 0)
        text = ""
        for i in range(0, (length + CHUNK - 1) // CHUNK):
            text += self.eval("window.__scrollRec.chunk(%d)" % i) or ""
        return json.loads(text) if text else {"mark": None, "probes": []}

    def focus_box(self):
        return self.eval_json(FOCUS_BOX)

    def shot(self, name):
        path = self.shots_dir / (name + ".png")
        self.walk.run("screenshot " + str(path))
        return path.name

    def add(self, lite, name, passed, detail, trace):
        self.results.append({"lite": lite, "check": name, "passed": bool(passed),
                             "detail": detail, "trace": trace})
        print("  lite %-3s %-13s %s  %s" % (lite, name, "PASS" if passed else "FAIL", detail),
              flush=True)

    def begin(self):
        """Start recording; the frame before the first press, so its first frame counts too."""
        self.eval("window.__scrollRec.start()")
        self.walk.run("wait 0.2")
        return self.take_frames()[-1:]

    def press_checked(self, key, number, last_frame, fields, problems):
        """One key press under the bounded-draw and focusin-probe rules.

        Returns (the press's trace, the frame to measure the next press from, focus box)."""
        self.eval("window.__scrollRec.markNow()")
        self.press(key)
        frames = self.take_frames()
        probe = self.take_probe()
        box = self.focus_box()
        record = {"press": number, "key": key, "frames": frames, "focus": box, "probe": probe}
        series = last_frame + frames
        for field in fields:
            worst, at, low, high = overshoot(series, field)
            record["over_" + field] = worst
            if worst > DRAW_TOLERANCE:
                problems.append("press %d: %s went %.0f px past [%.0f, %.0f] (frame %d)"
                                % (number, field, worst, low, high, at))
        for problem in probe_problems(probe):
            problems.append("press %d: %s" % (number, problem))
        off = outside_screen(box)
        if off:
            problems.append("press %d: focus %s" % (number, off))
        return record, frames[-1:] or last_frame, box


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
        reasons.append("cut off by its row's left edge (%.0f < %.0f)"
                       % (box["left"], box["clipLeft"]))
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


def overshoot(frames, field):
    """How far `field` strays outside [before, after] of a press, at which frame, and the bounds.

    `before` is the first frame's value (the last one before the press), `after` the last
    (settled). Frames without the field are left out."""
    values = [(i, f.get(field)) for i, f in enumerate(frames) if f.get(field) is not None]
    if len(values) < 2:
        return 0.0, -1, 0.0, 0.0
    low = min(values[0][1], values[-1][1])
    high = max(values[0][1], values[-1][1])
    worst = 0.0
    at = -1
    for i, value in values:
        out = max(low - value, value - high, 0.0)
        if out > worst:
            worst = out
            at = i
    return worst, at, low, high


def probe_problems(probe):
    """Where the focusin probe found a scroll position other than before the press."""
    mark = probe.get("mark") if probe else None
    if not mark:
        return ["the focusin probe was not armed"]
    found_list = probe.get("probes", [])
    if not found_list:
        return ["the focusin probe saw no focusin event during the press"]
    problems = []
    for found in found_list:
        for i, (was, now) in enumerate(zip(mark["rows"], found["rows"])):
            if abs(now - was) > PROBE_TOLERANCE:
                problems.append("at focusin row %d%s was at scrollLeft %.0f, before the press %.0f"
                                % (i + 1, " (focus's)" if i == found.get("row") else "", now, was))
        for field, name in (("snapTop", "the rows' box scrollTop"), ("winY", "window.scrollY")):
            was, now = mark.get(field), found.get(field)
            if was is not None and now is not None and abs(now - was) > PROBE_TOLERANCE:
                problems.append("at focusin %s was %.0f, before the press %.0f" % (name, now, was))
    return problems


def summed(problems, limit=4):
    detail = "; ".join(problems[:limit])
    if len(problems) > limit:
        detail += "; ... %d problems in all" % len(problems)
    return detail


ROW_FIELDS = ("rowDrawn", "snapDrawn", "pageDrawn")
PAGE_FIELDS = ("snapDrawn", "pageDrawn")


def check_row_right(checks, lite):
    row = checks.eval(FOCUS_LONG_ROW)
    checks.walk.run("wait %g" % FOCUS_SETTLE)
    if row is None or row < 0:
        checks.add(lite, "row-right", False, "no home row with %d+ titles" % MIN_ROW_TITLES, [])
        return
    last_frame = checks.begin()
    presses = []
    problems = []
    box = checks.focus_box()
    presses.append({"press": 0, "frames": last_frame, "focus": box})
    for number in range(1, RIGHT_PRESSES + 1):
        was = box["index"] if box else -1
        before = last_frame
        record, last_frame, box = checks.press_checked("Right", number, last_frame, ROW_FIELDS,
                                                       problems)
        series = before + record["frames"]
        back_left, _ = moves_back(series, "rowLeft")
        back_drawn, at = moves_back(series, "rowDrawn")
        record["back_scrollLeft"] = back_left
        record["back_drawn"] = back_drawn
        presses.append(record)
        if back_left > BACK_TOLERANCE or back_drawn > BACK_TOLERANCE:
            problems.append("press %d: row moved back %.0f px (scrollLeft) / %.0f px (drawn, frame %d)"
                            % (number, back_left, back_drawn, at))
        # A skipped card is one a remote cannot reach.
        if box and box["index"] != was + 1:
            problems.append("press %d: focus went from card %d to card %d"
                            % (number, was + 1, box["index"] + 1))
    checks.eval("window.__scrollRec.stop()")
    checks.shot("lite-%s-row-right" % lite)
    last = presses[-1]["focus"] if presses else None
    detail = summed(problems) if problems else (
        "15 presses, focus on card %d, row at %.0f px" %
        (last["index"] + 1 if last else 0, presses[-1]["frames"][-1].get("rowLeft", 0)
         if presses and presses[-1]["frames"] else 0))
    checks.add(lite, "row-right", not problems, detail, presses)


def check_row_left(checks, lite):
    """From where row-right left focus (card 16), Left back to card 1."""
    box = checks.focus_box()
    if not box or box["index"] != RIGHT_PRESSES:
        checks.add(lite, "row-left", False, "row-right did not leave focus on card %d (on %s)"
                   % (RIGHT_PRESSES + 1, box["index"] + 1 if box else "nothing"), [])
        return
    last_frame = checks.begin()
    presses = [{"press": 0, "frames": last_frame, "focus": box}]
    problems = []
    for number in range(1, RIGHT_PRESSES + 1):
        was = box["index"] if box else -1
        record, last_frame, box = checks.press_checked("Left", number, last_frame, ROW_FIELDS,
                                                       problems)
        presses.append(record)
        if box and box["index"] != was - 1:
            problems.append("press %d: focus went from card %d to card %d"
                            % (number, was + 1, box["index"] + 1))
    checks.eval("window.__scrollRec.stop()")
    checks.shot("lite-%s-row-left" % lite)
    if box and box["index"] == 0 and box["rowLeft"] is not None and abs(box["rowLeft"]) > 1:
        problems.append("on card 1 the row stayed at scrollLeft %.0f, not 0" % box["rowLeft"])
    detail = summed(problems) if problems else (
        "15 presses back to card %d, row at %.0f px" % (box["index"] + 1, box["rowLeft"]))
    checks.add(lite, "row-left", not problems, detail, presses)


def focus_first_row(checks):
    checks.eval(FOCUS_LONG_ROW.replace("items.length < %d" % MIN_ROW_TITLES, "items.length < 1"))
    checks.walk.run("wait %g" % FOCUS_SETTLE)


def check_rows_down(checks, lite):
    focus_first_row(checks)
    last_frame = checks.begin()
    presses = []
    problems = []
    landings = {}
    rows = checks.eval("document.querySelectorAll('[data-ui=home-rows] [data-ui=media-row]').length")
    for number in range(1, max(2, int(rows or 0))):
        record, last_frame, box = checks.press_checked("Down", number, last_frame, PAGE_FIELDS,
                                                       problems)
        presses.append(record)
        if box:
            landings[box["rowIndex"]] = box["top"]
    checks.eval("window.__scrollRec.stop()")
    checks.shot("lite-%s-rows-down" % lite)
    detail = summed(problems) if problems else "%d Down presses through %s rows" % (
        len(presses), rows)
    checks.add(lite, "rows-down", not problems, detail, presses)
    return len(presses), landings


def check_rows_up(checks, lite, count):
    """From where rows-down left focus, Up as many times: back on the top row."""
    box = checks.focus_box()
    if not box or box["rowIndex"] < 1 or not count:
        checks.add(lite, "rows-up", False, "rows-down did not leave focus below the top row", [])
        return
    last_frame = checks.begin()
    presses = [{"press": 0, "frames": last_frame, "focus": box}]
    problems = []
    for number in range(1, count + 1):
        was = box["rowIndex"] if box else -1
        record, last_frame, box = checks.press_checked("Up", number, last_frame, PAGE_FIELDS,
                                                       problems)
        presses.append(record)
        if box and box["rowIndex"] != was - 1:
            problems.append("press %d: focus went from row %d to row %d"
                            % (number, was + 1, box["rowIndex"] + 1))
    checks.eval("window.__scrollRec.stop()")
    checks.shot("lite-%s-rows-up" % lite)
    detail = summed(problems) if problems else "%d Up presses back to row %d" % (
        count, box["rowIndex"] + 1)
    checks.add(lite, "rows-up", not problems, detail, presses)


def check_quick_down(checks, lite, landings):
    """Three quick Down presses 0.12 s apart (overlapping in-flight glides across rows
    2 -> 3 -> 4 -> 5, above the document bottom clamp) land row 5 where single presses do."""
    focus_first_row(checks)
    checks.press("Down")
    start = checks.focus_box()
    last_frame = checks.begin()
    checks.walk.run("key Down")
    checks.walk.run("wait %g" % QUICK_GAP)
    checks.walk.run("key Down")
    checks.walk.run("wait %g" % QUICK_GAP)
    checks.walk.run("key Down")
    checks.walk.run("wait %g" % QUICK_SETTLE)
    frames = checks.take_frames()
    box = checks.focus_box()
    place = checks.eval_json(SNAP_PLACE)
    checks.eval("window.__scrollRec.stop()")
    checks.shot("lite-%s-quick-down" % lite)
    trace = [{"press": 1, "key": "Down x3", "frames": frames, "focus": box, "place": place}]
    problems = []
    target = 4
    if not start or start["rowIndex"] != 1:
        problems.append("one Down from the top row left focus on row %s, not row 2"
                        % (start["rowIndex"] + 1 if start else "-"))
    elif not box or box["rowIndex"] != target:
        problems.append("three quick Down presses moved focus to row %s, not row %d"
                        % (box["rowIndex"] + 1 if box else "-", target + 1))
    elif target not in landings:
        problems.append("rows-down did not reach row %d to compare with" % (target + 1))
    else:
        miss = box["top"] - landings[target]
        if abs(miss) > LANDING_TOLERANCE:
            problems.append("row %d settled with its card at y %.1f, single presses put it at "
                            "%.1f (off by %+.1f)" % (target + 1, box["top"], landings[target], miss))
    # Verify at least one press arrived while the previous glide was still in flight.
    overlapped = False
    for i in range(1, len(frames)):
        prev, curr = frames[i - 1], frames[i]
        pt0, pt1 = prev.get("pageTop"), curr.get("pageTop")
        pd0 = prev.get("pageDrawn")
        if pt0 is not None and pt1 is not None and pd0 is not None and pt1 > pt0 + 10:
            if abs(pd0 + pt0) > 2.0:
                overlapped = True
                break
        st0, st1 = prev.get("snapTop"), curr.get("snapTop")
        sd0 = prev.get("snapDrawn")
        if st0 is not None and st1 is not None and sd0 is not None and st1 > st0 + 10:
            if abs(sd0 + st0) > 2.0:
                overlapped = True
                break
    if not overlapped:
        problems.append("no quick-down press overlapped an in-flight glide")
    if place is not None:
        miss = place["offset"] - SNAP_LINE
        if place["scrollTop"] < place["maxTop"] - 1 and abs(miss) > SNAP_TOLERANCE:
            problems.append("row settled %.1f px below the rows' box top, not %d (off by %+.1f)"
                            % (place["offset"], SNAP_LINE, miss))
    for field in PAGE_FIELDS:
        worst, at, low, high = overshoot(last_frame + frames, field)
        if worst > DRAW_TOLERANCE:
            problems.append("%s went %.0f px past [%.0f, %.0f] (frame %d)"
                            % (field, worst, low, high, at))
    off = outside_screen(box)
    if off:
        problems.append("focus " + off)
    detail = summed(problems) if problems else (
        "row %d settled with its card at y %.1f, as single presses put it (mid-glide overlap confirmed)"
        % (target + 1, box["top"]))
    checks.add(lite, "quick-down", not problems, detail, trace)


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
    last_frame = checks.begin()
    presses = []
    problems = []
    box = checks.focus_box()
    for number in range(1, RIGHT_PRESSES + 1):
        if box and box["count"] and box["index"] == box["count"] - 1:
            break
        record, last_frame, box = checks.press_checked("Right", number, last_frame, ROW_FIELDS,
                                                       problems)
        presses.append(record)
    checks.eval("window.__scrollRec.stop()")
    checks.shot("lite-%s-episodes" % lite)
    in_row = checks.eval(IN_EPISODE_ROW)
    if not in_row:
        problems.insert(0, "focus is not in the episode row")
    elif box["count"] != EPISODES:
        problems.insert(0, "the episode row has %d cards, expected %d" % (box["count"], EPISODES))
    elif box["index"] != EPISODES - 1:
        problems.insert(0, "focus stopped on episode %d of %d" % (box["index"] + 1, box["count"]))
    detail = summed(problems) if problems else "episode %d of %d focused and on screen" % (
        box["index"] + 1, box["count"])
    checks.add(lite, "episodes", not problems, detail, presses)


def check_episodes_left(checks, lite):
    """From the last episode, where episodes left focus, Left back to episode 1."""
    box = checks.focus_box()
    if not checks.eval(IN_EPISODE_ROW) or not box or box["index"] != EPISODES - 1:
        checks.add(lite, "episodes-left", False, "episodes did not leave focus on episode %d"
                   % EPISODES, [])
        return
    last_frame = checks.begin()
    presses = [{"press": 0, "frames": last_frame, "focus": box}]
    problems = []
    for number in range(1, EPISODES):
        was = box["index"] if box else -1
        record, last_frame, box = checks.press_checked("Left", number, last_frame, ROW_FIELDS,
                                                       problems)
        presses.append(record)
        if box and box["index"] != was - 1:
            problems.append("press %d: focus went from episode %d to episode %d"
                            % (number, was + 1, box["index"] + 1))
    checks.eval("window.__scrollRec.stop()")
    checks.shot("lite-%s-episodes-left" % lite)
    if not checks.eval(IN_EPISODE_ROW):
        problems.insert(0, "focus is not in the episode row")
    elif box["index"] != 0:
        problems.insert(0, "focus stopped on episode %d" % (box["index"] + 1))
    elif box["rowLeft"] is not None and abs(box["rowLeft"]) > 1:
        problems.append("on episode 1 the row stayed at scrollLeft %.0f, not 0" % box["rowLeft"])
    detail = summed(problems) if problems else (
        "%d presses back to episode 1, on screen, row at %.0f px" % (EPISODES - 1, box["rowLeft"]))
    checks.add(lite, "episodes-left", not problems, detail, presses)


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
        check_row_left(checks, lite)
        count, landings = check_rows_down(checks, lite)
        check_rows_up(checks, lite, count)
        # With lite on nothing eases (reduced motion): glides jump, so there is no
        # eased layer for a quick second press to measure against.
        if lite == "off":
            check_quick_down(checks, lite, landings)
        check_episodes(checks, lite)
        check_episodes_left(checks, lite)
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
            snap = [round(f["snapDrawn"]) for f in frames if f.get("snapDrawn") is not None]
            box = press.get("focus") or {}
            line = ("   press %2d%s: %3d frames, scrollLeft %s, drawn %s, focus row %s card %s x %s..%s"
                    % (press["press"], " " + press["key"] if press.get("key") else "",
                       len(frames), summary(lefts), summary(drawn), box.get("rowIndex", -1) + 1,
                       box.get("index", -1) + 1, round(box.get("left", 0)),
                       round(box.get("right", 0))))
            if snap and min(snap) != max(snap):
                line += ", rows' box drawn %s" % summary(snap)
            if "probe" in press:
                found = probe_problems(press["probe"])
                line += ", focusin probe %s" % (
                    "clean" if not found else "%d off (%s)" % (len(found), found[0]))
            if press.get("place"):
                line += ", row %.1f px below the rows' box top" % press["place"]["offset"]
            lines.append(line)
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
    # Two lite settings: seven checks with lite on, eight with lite off (quick-down).
    if stopped_reason or passed != len(results) or len(results) != EXPECTED_CHECKS:
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
