#!/usr/bin/python3 -I
"""Package test: the unsigned .wgt exists, holds config.xml and index.html, and holds
none of the harness stub, the test files or your own private text.

Private text: put one entry per line (for example the address of your own server) in
legacy/tests/private-text.local. That file is ignored by git. The package must contain none
of the entries. Without the file, this part of the check is skipped.

Usage: package-check.py WGT_FILE     Exit code 0 = PASS, 1 = FAIL.
"""

import sys
import zipfile
from pathlib import Path

PRIVATE_TEXT_FILE = Path(__file__).resolve().parent / "private-text.local"

# Names that only the harness and the tests use.
FORBIDDEN_NAMES = ["tizen-stub", "avplay-recorder", "fixture-addon", "serve-app", "walk.py",
                   "walk.sh", "static-check", "package-check", "modern-session", "harness/",
                   "tests/"]

# Text that only the harness stub and the test files contain.
FORBIDDEN_TEXT = [b"[tizen-stub]", b"__walkAvplayCalls", b"Walk Fixture", b"aiosfx"]

MAX_ENTRY_BYTES = 200 * 1024 * 1024


def report(passed, text):
    print("  %s  %s" % ("PASS" if passed else "FAIL", text))
    return passed


def read_private_text():
    """Entries from the local file, as bytes. An empty list when the file is missing."""
    if not PRIVATE_TEXT_FILE.is_file():
        return []
    entries = []
    for line in PRIVATE_TEXT_FILE.read_text().splitlines():
        line = line.strip()
        if line and not line.startswith("#"):
            entries.append(line.encode())
    return entries


def main():
    if len(sys.argv) != 2:
        print("Usage: package-check.py WGT_FILE", file=sys.stderr)
        return 2
    wgt = Path(sys.argv[1])
    if not report(wgt.is_file(), "package exists: %s" % wgt):
        return 1
    try:
        archive = zipfile.ZipFile(str(wgt))
    except zipfile.BadZipFile:
        report(False, "package is a readable zip file")
        return 1

    with archive:
        names = archive.namelist()
        results = [
            report("config.xml" in names, "contains config.xml"),
            report("index.html" in names, "contains index.html"),
        ]
        bad_names = [n for n in names if any(word in n for word in FORBIDDEN_NAMES)]
        results.append(report(not bad_names, "no harness or test files by name%s" % (
            "" if not bad_names else ": " + ", ".join(bad_names[:5]))))

        private_text = read_private_text()
        stub_hits = []
        private_hits = []
        for info in archive.infolist():
            if info.is_dir() or info.file_size > MAX_ENTRY_BYTES:
                continue
            data = archive.read(info)
            for text in FORBIDDEN_TEXT:
                if text in data:
                    stub_hits.append("%s (%s)" % (info.filename, text.decode()))
            for text in private_text:
                if text in data:
                    private_hits.append(info.filename)
        results.append(report(not stub_hits, "no harness stub or test text inside files%s" % (
            "" if not stub_hits else ": " + ", ".join(stub_hits[:5]))))
        if private_text:
            results.append(report(not private_hits, "no private text inside files%s" % (
                "" if not private_hits else ": " + ", ".join(private_hits[:5]))))
        else:
            print("  SKIP  private text check (no %s)" % PRIVATE_TEXT_FILE.name)
        print("  (%d files in the package)" % len(names))
    if all(results):
        return 0
    return 1


if __name__ == "__main__":
    sys.exit(main())
