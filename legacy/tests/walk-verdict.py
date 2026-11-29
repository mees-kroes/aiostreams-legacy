#!/usr/bin/python3 -I
"""Walk test verdict from walk.json: every step reached, no uncaught errors, and
focus moved when keys were pressed (at least one Right and one Down press in the
move-focus step).

Usage: walk-verdict.py WALK_JSON     Exit code 0 = PASS, 1 = FAIL.
"""

import json
import sys
from pathlib import Path


def report(passed, text):
    print("  %s  %s" % ("PASS" if passed else "FAIL", text))
    return passed


def main():
    if len(sys.argv) != 2:
        print("Usage: walk-verdict.py WALK_JSON", file=sys.stderr)
        return 2
    path = Path(sys.argv[1])
    if not path.is_file():
        report(False, "walk result exists: %s" % path)
        return 1
    walk = json.loads(path.read_text())
    steps = {step["name"]: step for step in walk["steps"]}

    results = []
    for name in walk["step_names"]:
        step = steps.get(name)
        if step is None:
            results.append(report(False, "step %s reached (walk stopped before it)" % name))
        else:
            results.append(report(step["reached"], "step %s reached: %s" % (name, step["detail"])))

    errors = sum(len(step["uncaught_errors"]) for step in walk["steps"])
    results.append(report(errors == 0, "no uncaught errors during the walk (%d)" % errors))

    presses = [press for step in walk["steps"] for press in step["key_presses"]]
    moved = set(press["key"] for press in presses if press["moved"])
    results.append(report("Right" in moved and "Down" in moved,
                          "focus moved when keys were pressed (%d of %d presses moved it)" % (
                              sum(1 for press in presses if press["moved"]), len(presses))))
    if walk.get("stopped"):
        print("  walk stopped early: %s" % walk["stopped"])
    if all(results):
        return 0
    return 1


if __name__ == "__main__":
    sys.exit(main())
