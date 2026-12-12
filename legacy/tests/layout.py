#!/usr/bin/python3 -I
"""Rendered layout checks for the legacy TV app (Chromium 56, 63, modern).

Called by walk.sh --walk layout, which starts the servers inside a private
network first. Signs in with walk.py's first six steps, then verifies real
rendered geometry at 1280x720:

  tv-rail            docked TV rail expands on :focus-within (<=70px -> >150px,
                     panel opacity 1 and clipPath none), stays expanded moving
                     Down between rail items, and collapses when focus leaves.
  settings-grid      Settings 2-column grid places [data-sticky] sidebar left
                     of its sibling content panel (200-280px sidebar, >=600px
                     content, aligned tops).
  discover-grid      Discover CardGrid places >=2 cards side by side on the
                     first row with poster height >100px.
  episode-list-item  EpisodeListItem on Fixture Series places thumbnail left of
                     head (thumb.width >= 150px) and synopsis below head.
  modal-center       Modal [role=dialog] is centered in the 1280x720 viewport.
  no-errors          Zero uncaught JS errors across the entire walk.

Writes <shots>/layout.txt, <shots>/layout.json and screenshots 01..06.
Exit code 0 when every check passed, 1 otherwise.

Usage: layout.py --browser 56|63|modern --session-command JSON --app URL
                 --server URL --user-file FILE --shots DIR [--viewport WxH]
"""

import argparse
import importlib.util
import json
import sys
from pathlib import Path

sys.dont_write_bytecode = True
_SPEC = importlib.util.spec_from_file_location("walk", str(Path(__file__).with_name("walk.py")))
walk_module = importlib.util.module_from_spec(_SPEC)
_SPEC.loader.exec_module(walk_module)

EXPECTED_CHECKS = 6

# Plain ES5 (no // comments: eval joins lines with spaces).
MEASURE_RAIL = r"""
(function () {
  var rail = document.querySelector('[data-ui="tv-rail"]');
  if (!rail) return JSON.stringify(null);
  var item = rail.querySelector('[data-ui="nav-item"]');
  if (!item) return JSON.stringify({ rail: true, item: false });
  var panel = item.parentElement;
  var rect = item.getBoundingClientRect();
  var cs = panel ? getComputedStyle(panel) : null;
  var clip = cs ? (cs.clipPath || cs.webkitClipPath || 'none') : 'none';
  var focusedInRail = !!(document.activeElement && rail.contains(document.activeElement));
  return JSON.stringify({
    rail: true,
    item: true,
    width: rect.width,
    height: rect.height,
    opacity: cs ? cs.opacity : null,
    clipPath: clip,
    focusedInRail: focusedInRail,
    activeName: document.activeElement ? document.activeElement.getAttribute('data-name') : null
  });
})()
"""

FOCUS_FIRST_RAIL_ITEM = r"""
(function () {
  var el = document.querySelector('[data-ui="tv-rail"] [data-ui="nav-item"]');
  if (!el) return false;
  el.focus();
  return true;
})()
"""

MEASURE_SETTINGS = r"""
(function () {
  var sidebar = document.querySelector('[data-sticky]');
  if (!sidebar) return JSON.stringify(null);
  var content = sidebar.nextElementSibling;
  if (!content) return JSON.stringify({ sidebar: true, content: false });
  var sr = sidebar.getBoundingClientRect();
  var cr = content.getBoundingClientRect();
  return JSON.stringify({
    sidebar: { left: sr.left, right: sr.right, top: sr.top, bottom: sr.bottom, width: sr.width, height: sr.height },
    content: { left: cr.left, right: cr.right, top: cr.top, bottom: cr.bottom, width: cr.width, height: cr.height }
  });
})()
"""

MEASURE_DISCOVER = r"""
(function () {
  var grid = document.querySelector('[data-ui="card-grid"]');
  if (!grid) return JSON.stringify(null);
  var cards = grid.querySelectorAll('[data-ui="media-card"]');
  var list = cards.length >= 2 ? cards : grid.children;
  if (!list || list.length < 2) return JSON.stringify({ count: list ? list.length : 0 });
  var r0 = list[0].getBoundingClientRect();
  var r1 = list[1].getBoundingClientRect();
  var poster = list[0].querySelector('img, [data-ui="media-card"], a') || list[0];
  var pr = poster.getBoundingClientRect();
  return JSON.stringify({
    count: list.length,
    r0: { left: r0.left, right: r0.right, top: r0.top, bottom: r0.bottom, width: r0.width, height: r0.height },
    r1: { left: r1.left, right: r1.right, top: r1.top, bottom: r1.bottom, width: r1.width, height: r1.height },
    posterHeight: Math.max(r0.height, pr.height)
  });
})()
"""

OPEN_HOME_HAS_ITEMS = r"""
(function () {
  var pages = document.querySelectorAll('[data-page="home"]');
  for (var i = pages.length - 1; i >= 0; i--) {
    var p = pages[i];
    if (p.hasAttribute('inert')) continue;
    var cs = getComputedStyle(p);
    if (cs && cs.visibility === 'hidden') continue;
    return !!p.querySelector('[data-ui=home-rows] [data-ui=media-row-item]');
  }
  return false;
})()
"""

FOCUS_OPEN_HOME_FIRST_POSTER = r"""
(function () {
  var pages = document.querySelectorAll('[data-page="home"]');
  var home = null;
  for (var i = pages.length - 1; i >= 0; i--) {
    var p = pages[i];
    if (p.hasAttribute('inert')) continue;
    var cs = getComputedStyle(p);
    if (cs && cs.visibility === 'hidden') continue;
    home = p;
    break;
  }
  if (!home) return false;
  var row = home.querySelector('[data-ui=home-rows] [data-ui=media-row]');
  var item = row && row.querySelector('[data-ui=media-row-item]');
  var target = item && item.querySelector('a, button, [tabindex]');
  if (!target) return false;
  target.focus();
  return true;
})()
"""

FOCUS_SERIES = r"""
(function () {
  var pages = document.querySelectorAll('[data-page="home"]');
  var home = null;
  for (var i = pages.length - 1; i >= 0; i--) {
    var p = pages[i];
    if (p.hasAttribute('inert')) continue;
    var cs = getComputedStyle(p);
    if (cs && cs.visibility === 'hidden') continue;
    home = p;
    break;
  }
  if (!home) return false;
  var items = home.querySelectorAll('[data-ui=home-rows] [data-ui=media-row-item]');
  for (var j = 0; j < items.length; j++) {
    if (items[j].textContent.indexOf('Fixture Series') < 0) continue;
    var target = items[j].querySelector('a, button, [tabindex]');
    if (target) { target.focus(); return true; }
  }
  return false;
})()
"""

OPEN_ALL_EPISODES_MODAL = r"""
(function () {
  var page = document.querySelector('[data-ui="item-page"]') || document;
  var buttons = page.querySelectorAll('button');
  for (var i = 0; i < buttons.length; i++) {
    var text = (buttons[i].textContent || '').trim().toLowerCase();
    if (text.indexOf('all episodes') >= 0) {
      buttons[i].click();
      return true;
    }
  }
  return false;
})()
"""

MEASURE_EPISODE_LIST_ITEM = r"""
(function () {
  var item = document.querySelector('[data-ui="episode-list-item"]');
  if (!item) return JSON.stringify(null);
  var thumb = item.querySelector('[data-ui="episode-image"]') || item.children[0];
  var head = item.querySelector('[data-ui="episode-head"]') || item.children[1];
  var synopsis = item.querySelector('[data-ui="episode-synopsis"]') || item.children[2];
  function box(el) {
    if (!el) return null;
    var r = el.getBoundingClientRect();
    return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height };
  }
  return JSON.stringify({
    thumb: box(thumb),
    head: box(head),
    synopsis: box(synopsis)
  });
})()
"""

MEASURE_MODAL = r"""
(function () {
  var dialog = document.querySelector('[role="dialog"]');
  if (!dialog) return JSON.stringify(null);
  var r = dialog.getBoundingClientRect();
  return JSON.stringify({
    left: r.left, right: r.right, top: r.top, bottom: r.bottom,
    width: r.width, height: r.height,
    viewW: innerWidth, viewH: innerHeight
  });
})()
"""


class LayoutChecks:
    def __init__(self, walk, shots_dir):
        self.walk = walk
        self.shots_dir = shots_dir
        self.results = []

    def eval(self, expression):
        return self.walk.run("eval " + " ".join(expression.split("\n"))).get("value")

    def eval_json(self, expression):
        value = self.eval(expression)
        return json.loads(value) if isinstance(value, str) else None

    def shot(self, filename):
        path = self.shots_dir / filename
        self.walk.run("screenshot " + str(path))
        return filename

    def add(self, name, passed, detail, data=None):
        self.results.append({
            "check": name,
            "passed": bool(passed),
            "detail": detail,
            "data": data,
        })
        print("  %-18s %s  %s" % (name, "PASS" if passed else "FAIL", detail), flush=True)


def check_tv_rail(checks):
    # Ensure focus starts outside the rail (on first home poster).
    checks.eval("(function () { var el = %s; if (el) el.focus(); return !!el; })()" % walk_module.FIRST_POSTER)
    checks.walk.run("wait 0.5")
    checks.shot("01-rail-closed.png")
    closed = checks.eval_json(MEASURE_RAIL)

    problems = []
    if not closed or not closed.get("item"):
        checks.add("tv-rail", False, "no docked [data-ui=tv-rail] [data-ui=nav-item] found", {"closed": closed})
        return

    closed_opacity = float(closed["opacity"]) if closed.get("opacity") is not None else 1.0
    if closed["width"] > 70:
        problems.append("closed nav-item width %.1fpx > 70px" % closed["width"])
    if closed_opacity >= 0.5:
        problems.append("closed panel opacity %s >= 0.5" % closed["opacity"])

    # Focus first rail item -> rail expands.
    checks.eval(FOCUS_FIRST_RAIL_ITEM)
    checks.walk.run("wait 0.5")
    checks.shot("02-rail-open.png")
    opened = checks.eval_json(MEASURE_RAIL)
    if not opened or not opened.get("item"):
        problems.append("rail disappeared after focus")
    else:
        if opened["width"] <= 150:
            problems.append("open nav-item width %.1fpx <= 150px" % opened["width"])
        if opened.get("opacity") != "1" and (opened.get("opacity") is None or float(opened["opacity"]) < 0.99):
            problems.append("open panel opacity %r != '1'" % opened.get("opacity"))
        if opened.get("clipPath") != "none":
            problems.append("open panel clipPath %r != 'none'" % opened.get("clipPath"))

    # Press Down inside rail -> rail stays expanded without collapsing.
    checks.walk.run("key Down")
    checks.walk.run("wait 0.5")
    moved = checks.eval_json(MEASURE_RAIL)
    if not moved or not moved.get("focusedInRail"):
        problems.append("Down moved focus out of rail")
    else:
        if moved.get("opacity") != "1" and (moved.get("opacity") is None or float(moved["opacity"]) < 0.99):
            problems.append("after Down panel opacity %r != '1'" % moved.get("opacity"))
        if moved.get("clipPath") != "none":
            problems.append("after Down panel clipPath %r != 'none'" % moved.get("clipPath"))

    # Press Right out of rail -> rail collapses back.
    checks.walk.run("key Right")
    checks.walk.run("wait 0.6")
    left_rail = checks.eval_json(MEASURE_RAIL)
    if left_rail and left_rail.get("focusedInRail"):
        checks.walk.run("key Right")
        checks.walk.run("wait 0.6")
        left_rail = checks.eval_json(MEASURE_RAIL)
    if not left_rail or left_rail.get("focusedInRail"):
        problems.append("Right did not leave rail")
    else:
        left_opacity = float(left_rail["opacity"]) if left_rail.get("opacity") is not None else 1.0
        if left_rail["width"] > 70:
            problems.append("rail nav-item width %.1fpx > 70px after leaving" % left_rail["width"])
        if left_opacity >= 0.5:
            problems.append("rail panel opacity %s >= 0.5 after leaving" % left_rail.get("opacity"))

    detail = "; ".join(problems) if problems else (
        "closed %.0fpx (opacity %s) -> open %.0fpx (opacity %s, clip %s) -> stayed open on Down -> collapsed" % (
            closed["width"], closed.get("opacity"), opened["width"], opened.get("opacity"), opened.get("clipPath")))
    checks.add("tv-rail", not problems, detail, {
        "closed": closed, "opened": opened, "after_down": moved, "after_right": left_rail
    })


def check_settings_grid(checks):
    opened = walk_module.open_rail_page(checks.walk, "settings")
    if opened:
        checks.walk.wait_for(20, "[data-sticky]")
    checks.walk.run("wait 1.0")
    checks.shot("03-settings.png")
    data = checks.eval_json(MEASURE_SETTINGS)
    problems = []
    if not opened:
        problems.append("settings page did not open from rail")
    if not data or not data.get("content"):
        problems.append("no [data-sticky] sidebar + sibling content panel found")
    else:
        sb, ct = data["sidebar"], data["content"]
        if sb["right"] > ct["left"] + 4:
            problems.append("sidebar overlaps content (sidebar.right=%.1f > content.left=%.1f + 4)" % (
                sb["right"], ct["left"]))
        if abs(sb["top"] - ct["top"]) >= 24:
            problems.append("sidebar and content tops misaligned (%.1f vs %.1f)" % (sb["top"], ct["top"]))
        if not (200 <= sb["width"] <= 280):
            problems.append("sidebar width %.1fpx outside [200, 280]" % sb["width"])
        if ct["width"] < 600:
            problems.append("content width %.1fpx < 600" % ct["width"])
    detail = "; ".join(problems) if problems else (
        "sidebar %.0fpx left of content %.0fpx (top %.0f vs %.0f)" % (
            data["sidebar"]["width"], data["content"]["width"], data["sidebar"]["top"], data["content"]["top"]))
    checks.add("settings-grid", not problems, detail, data)


def check_discover_grid(checks):
    opened = walk_module.open_rail_page(checks.walk, "discover")
    if opened:
        checks.walk.wait_for(30, "[data-ui=card-grid] [data-ui=media-card], [data-ui=card-grid] > *")
    checks.walk.run("wait 2.0")
    checks.shot("04-discover.png")
    data = checks.eval_json(MEASURE_DISCOVER)
    problems = []
    if not opened:
        problems.append("discover page did not open from rail")
    if not data or data.get("count", 0) < 2 or "r0" not in data:
        problems.append("fewer than 2 cards in [data-ui=card-grid]")
    else:
        r0, r1 = data["r0"], data["r1"]
        if abs(r0["top"] - r1["top"]) >= 8:
            problems.append("first two cards not on same row (top %.1f vs %.1f)" % (r0["top"], r1["top"]))
        if r0["right"] > r1["left"] + 4:
            problems.append("card 0 overlaps card 1 (right %.1f > left %.1f + 4)" % (r0["right"], r1["left"]))
        if data["posterHeight"] <= 100:
            problems.append("poster height %.1fpx <= 100" % data["posterHeight"])
    detail = "; ".join(problems) if problems else (
        "%d cards, row-0 y=%.0f/%.0f, card0.right=%.0f <= card1.left=%.0f, height=%.0fpx" % (
            data["count"], data["r0"]["top"], data["r1"]["top"],
            data["r0"]["right"], data["r1"]["left"], data["posterHeight"]))
    checks.add("discover-grid", not problems, detail, data)


def check_episodes_and_modal(checks):
    # Return to Home and scroll down to mount Row 3 (Fixture Shows / Fixture Series).
    # PageStack keeps a hidden `inert` previous Home earlier in DOM order, so scope
    # all Home queries to the open (non-inert, visible) [data-page="home"].
    walk_module.open_rail_page(checks.walk, "home")
    checks.walk.run("wait-until 30 " + " ".join(OPEN_HOME_HAS_ITEMS.split("\n")))
    checks.walk.run("wait 1.0")
    checks.eval(FOCUS_OPEN_HOME_FIRST_POSTER)
    checks.walk.run("wait 0.4")

    series_focused = bool(checks.eval(FOCUS_SERIES))
    for _ in range(8):
        if series_focused:
            break
        checks.walk.run("key Down")
        checks.walk.run("wait 0.8")
        series_focused = bool(checks.eval(FOCUS_SERIES))
    series_opened = False
    if series_focused:
        checks.walk.run("wait 0.5")
        checks.walk.run("key Enter")
        series_opened = checks.walk.wait_for(
            30, "[data-ui=item-page] [data-ui=episode-number], [data-ui=item-page] [data-ui=episode-image]"
        )
        checks.walk.run("wait 1.5")

    modal_clicked = False
    if series_opened:
        modal_clicked = bool(checks.eval(OPEN_ALL_EPISODES_MODAL))
        if modal_clicked:
            checks.walk.wait_for(15, "[role=dialog] [data-ui=episode-list-item]")
            checks.walk.run("wait 1.0")

    checks.shot("05-episodes.png")
    ep_data = checks.eval_json(MEASURE_EPISODE_LIST_ITEM)
    ep_problems = []
    if not series_opened:
        ep_problems.append("Fixture Series page did not open")
    if not modal_clicked:
        ep_problems.append("All episodes modal trigger button not found")
    if not ep_data or not ep_data.get("thumb") or not ep_data.get("head") or not ep_data.get("synopsis"):
        ep_problems.append("incomplete [data-ui=episode-list-item] geometry: %r" % (ep_data,))
    else:
        thumb, head, syn = ep_data["thumb"], ep_data["head"], ep_data["synopsis"]
        if thumb["right"] > head["left"] + 4:
            ep_problems.append("thumb overlaps head (thumb.right=%.1f > head.left=%.1f + 4)" % (
                thumb["right"], head["left"]))
        if thumb["width"] < 150:
            ep_problems.append("thumb width %.1fpx < 150" % thumb["width"])
        if syn["top"] < head["top"] + 8:
            ep_problems.append("synopsis not below head (synopsis.top=%.1f < head.top=%.1f + 8)" % (
                syn["top"], head["top"]))
        if abs(head["left"] - syn["left"]) > 8:
            ep_problems.append("head and synopsis left edges misaligned (head.left=%.1f vs synopsis.left=%.1f)" % (
                head["left"], syn["left"]))
    ep_detail = "; ".join(ep_problems) if ep_problems else (
        "thumb %.0fpx left of head (%.0f <= %.0f), head/synopsis left %.0f/%.0f, synopsis below head (top %.0f >= %.0f)" % (
            ep_data["thumb"]["width"], ep_data["thumb"]["right"], ep_data["head"]["left"],
            ep_data["head"]["left"], ep_data["synopsis"]["left"],
            ep_data["synopsis"]["top"], ep_data["head"]["top"]))
    checks.add("episode-list-item", not ep_problems, ep_detail, ep_data)

    # Check modal centering while the All episodes dialog is open.
    checks.shot("06-modal.png")
    modal_data = checks.eval_json(MEASURE_MODAL)
    modal_problems = []
    if not modal_data:
        modal_problems.append("no [role=dialog] open")
    else:
        mid = (modal_data["left"] + modal_data["right"]) / 2.0
        if modal_data["left"] <= 80:
            modal_problems.append("modal left %.1f <= 80" % modal_data["left"])
        if modal_data["right"] >= 1200:
            modal_problems.append("modal right %.1f >= 1200" % modal_data["right"])
        if abs(mid - 640.0) >= 80:
            modal_problems.append("modal horizontal center %.1f too far from 640" % mid)
        if modal_data["height"] <= 100:
            modal_problems.append("modal height %.1f <= 100" % modal_data["height"])
    modal_detail = "; ".join(modal_problems) if modal_problems else (
        "dialog [%.0f..%.0f] (mid %.0f), height %.0fpx" % (
            modal_data["left"], modal_data["right"],
            (modal_data["left"] + modal_data["right"]) / 2.0, modal_data["height"]))
    checks.add("modal-center", not modal_problems, modal_detail, modal_data)


def check_no_errors(checks):
    log = checks.walk.run("log")
    errors = log.get("errors", [])
    detail = "0 uncaught JS errors" if not errors else "%d uncaught JS error(s): %s" % (
        len(errors), "; ".join(errors[:3]))
    checks.add("no-errors", len(errors) == 0, detail, {"errors": errors})


def write_text_log(path, browser, browser_version, viewport, results, stopped_reason):
    lines = ["Layout checks in %s (%s, viewport %s)" % (browser, browser_version, viewport), ""]
    for item in results:
        lines.append("%-18s %s - %s" % (item["check"], "PASS" if item["passed"] else "FAIL", item["detail"]))
    lines.append("")
    if stopped_reason:
        lines.append("Stopped early: " + stopped_reason)
    passed = sum(1 for item in results if item["passed"])
    lines.append("Checks passed: %d of %d" % (passed, EXPECTED_CHECKS))
    Path(path).write_text("\n".join(lines) + "\n")


def main():
    parser = argparse.ArgumentParser(prog="layout.py")
    parser.add_argument("--browser", required=True)
    parser.add_argument("--session-command", required=True, help="JSON list: the session command")
    parser.add_argument("--app", required=True, help="URL of the served app's index.html")
    parser.add_argument("--server", required=True, help="Jellyfin address the app connects to")
    parser.add_argument("--user-file", required=True, help="file with uuid= and password= lines")
    parser.add_argument("--shots", required=True, help="folder for screenshots and logs")
    parser.add_argument("--viewport", default="", help="CSS viewport, e.g. 1280x720")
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

    print("Layout checks in %s at %s: %s" % (args.browser, args.viewport or "default", args.app), flush=True)
    stderr_file = open(shots_dir / "session-stderr.txt", "wb")
    stopped_reason = ""
    session = None
    checks = None
    browser_version = "?"
    try:
        session = walk_module.Session(command, stderr_file)
        if not session.start.get("ok"):
            stopped_reason = "browser did not start: %s" % session.start.get("error", "?")
        else:
            browser_version = session.start.get("browser", "?")
            setup_dir = shots_dir / "setup"
            setup_dir.mkdir(parents=True, exist_ok=True)
            walk = walk_module.Walk(session, setup_dir, args.server, user["uuid"], user["password"])
            for step in walk_module.STEPS[:6]:
                if not step(walk):
                    stopped_reason = "sign-in step %s was not reached" % walk.steps[-1]["name"]
                    break
            if not stopped_reason:
                checks = LayoutChecks(walk, shots_dir)
                check_tv_rail(checks)
                check_settings_grid(checks)
                check_discover_grid(checks)
                check_episodes_and_modal(checks)
                check_no_errors(checks)
    except walk_module.SessionGone as error:
        stopped_reason = str(error)
    finally:
        if session is not None:
            session.close()
        stderr_file.close()

    results = checks.results if checks else []
    payload = {
        "browser": args.browser,
        "browser_version": browser_version,
        "viewport": args.viewport or "default",
        "expected": EXPECTED_CHECKS,
        "checks": results,
        "stopped": stopped_reason,
    }
    (shots_dir / "layout.json").write_text(json.dumps(payload, indent=1) + "\n")
    write_text_log(
        shots_dir / "layout.txt",
        args.browser,
        browser_version,
        args.viewport or "default",
        results,
        stopped_reason,
    )
    passed = sum(1 for item in results if item["passed"])
    print("Checks passed: %d of %d%s" % (
        passed, EXPECTED_CHECKS, "" if not stopped_reason else " (" + stopped_reason + ")"))
    print("Log: %s" % (shots_dir / "layout.txt"))
    if passed == EXPECTED_CHECKS and not stopped_reason:
        return 0
    return 1


if __name__ == "__main__":
    sys.exit(main())
