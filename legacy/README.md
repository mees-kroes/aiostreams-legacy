# AIOStreams Legacy (Tizen 4.0 / Chromium 56+ overlay)

## Toolchain (copy this first)

The repo wants Node >= 24 and pnpm 11. On the author's computer, Node 24.22.3 is
unpacked in `/home/user/tools/node-24` (official tarball, sha256 checked), with pnpm 11.28.13
through its corepack (shims in the same `bin/`). Nothing is installed system-wide.

```sh
cd /home/user/projects/aiostreams-legacy
. legacy/env.sh          # PATH, COREPACK_HOME, pnpm store, npm cache, node-gyp dir, TMPDIR
node -v                  # v24.22.3
pnpm -v                  # 11.28.13
```

`legacy/env.sh` keeps caches and temp files under `legacy/.scratch` (never `/tmp`, which is RAM
on the author's computer). What it sets, in case you need it by hand:

```sh
export PATH="/home/user/tools/node-24/bin:$PATH"
export COREPACK_HOME="/home/user/tools/node-24/corepack-home"
export COREPACK_ENABLE_DOWNLOAD_PROMPT=0
export npm_config_store_dir=/home/user/projects/aiostreams-legacy/legacy/.scratch/pnpm-store
export pnpm_config_store_dir=/home/user/projects/aiostreams-legacy/legacy/.scratch/pnpm-store
export npm_config_cache=/home/user/projects/aiostreams-legacy/legacy/.scratch/npm-cache
export npm_config_devdir=/home/user/projects/aiostreams-legacy/legacy/.scratch/node-gyp
export TMPDIR=/home/user/projects/aiostreams-legacy/legacy/.scratch/tmp
```

Dependencies: `pnpm install --frozen-lockfile` at the repo root (upstream's), and
`pnpm install --frozen-lockfile` in `legacy/` (the overlay's own, see below). `legacy/build.sh`
runs either when its `node_modules` is missing. Run heavy builds with `nice -n 10`.

## What this is

The current upstream web app (`packages/web`) built for Samsung TVs from 2018 (Tizen 4.0,
Chromium 56) up, as one package beside the official app. Everything lives here, as an overlay on
unmodified upstream source: upstream moves fast, and every edited upstream file is a future merge
conflict. Edits under `packages/` are a last resort, listed with the reason in
`UPSTREAM-EDITS.md`.

## Status (2026-12-12)

Based on AIOStreams 2.39.0/2.39.1, TV app 0.17.0: upstream tag `smart-tv-v0.17.0` (commit `ac5e6736b`,
2026-12-12), merged unchanged. Confirmed working on one real 2019 Samsung TV (Tizen 5.0) on
2026-12-12 (0.16.0); Tizen 4.0 (2018 TVs, Chromium 56.0.2924.0) support and the 0.17.0 merge are
verified in desktop Chromium 56, Chromium 63, and a current Chromium (hardware test on a 2018 Tizen 4.0 TV pending).

Build, test, look:

```sh
. legacy/env.sh
nice -n 10 legacy/build.sh                      # -> legacy/.out/main (ends with the lite-mode check)
legacy/tests/test.sh                            # unit, static, boot/walk/scroll/switch/layout on 56 & 63, package
legacy/tests/walk.sh legacy/.out/main --browser modern   # the same walk in a current Chromium
legacy/tests/compare.sh legacy/.out/main 56 modern --out legacy/.out/main/shots/compare-56-modern.html
legacy/tests/compare.sh legacy/.out/main 63 modern --out legacy/.out/main/shots/compare-63-modern.html
```

Every screenshot is taken by the browser session tools (`chromium56-session`, `chromium63-session`, and
`tests/modern-session.py`, the same code with a current Chromium) at the TV's CSS viewport,
1280x720 (`packages/web/src/lib/tv.ts` sets `width=1280`; desktop Chromium ignores that meta tag,
so the tools set the size with `--viewport`). The walk runs in a private network namespace
against a throwaway AIOStreams server from this repo with a fixture addon; it never touches
another server. Steps: first screen, server address, connect, sign in, profile pick, home, move
focus, open a title (the first poster of the first row, the same in both browsers), version
list, playback (fake AVPlay that plays a pretend 90-minute film), player controls, Back home,
search, settings. Screenshots: `<out>/shots/56/`, `<out>/shots/63/`, `<out>/shots/modern/`. The grey
"This plugin is not supported" box during playback is the desktop stand-in for the TV's video layer.

Three more walks sign in the same way (`walk.sh --walk scroll`, `--walk switch`, and `--walk layout`,
all in `test.sh` for both Chromium 56 and 63). The scroll check (`tests/scroll.py`) presses Right and
Left along a long home row, Down and Up through the home rows (plus rapid Down with lite mode off),
and Right and Left along a 12-episode row, with lite mode on and off (15 of 15 checks pass in
Chromium 56 and 63). The switch check (`tests/switch.py`) drives the lite mode switch in the app
(9 of 9 checks pass in Chromium 56 and 63). The layout check (`tests/layout.py`) verifies real
rendered geometry for the docked TV rail (`:focus-within` expand/collapse), Settings 2-column grid,
Discover multi-column CardGrid, EpisodeListItem thumbnail/title/synopsis alignment, and centered
All Episodes modal (6 of 6 checks pass in Chromium 56 and 63).

Works in both Chromium 56 and Chromium 63 at 1280x720: all 14 walk steps, 0 uncaught errors.
Compared against modern Chromium, Chromium 56 matches at 0.0% diff on first-screen/home/search/playback/controls,
0.1% on title/back-home, 0.4% on versions, and 0.5% on settings.

Added for Tizen 4.0 / Chromium 56 (`js/index.ts`, `prelude/`, `css/grid.ts`, `css/legacy.css`):

- Target lowered to `chrome >= 56` (`rsbuild.config.ts`) and `boot.js` threshold lowered to Chromium 56 / Tizen 4 (2018+).
- Parse-time JS lowering for M56: `webgpu.ts` dynamic `import()` deferred behind a `'gpu' in navigator` + `Promise` guard, and `versions.ts` `/s` (`dotAll`) literal + `toRegExp()` dynamic `/s`/`(?s)` lowered to `[\s\S]`.
- Feature-detected M56 prelude polyfills (zero overhead on M63+/Modern): `DOMRect` / `DOMRectReadOnly` / `ClientRect.prototype.{x,y,toJSON}` (`15-domrect.js`), `DOMTokenList.prototype.replace` (`20-dom.js`), `documentElement` scroll bridge + `Element`/`window` `scrollTo`/`scroll`/`scrollBy` + `scrollIntoView(options)` (`21-scroll.js`), live `[data-legacy-focus-within]` tracking (`22-focus-within.js` + M56-gated `60-selectors.js`), and `Intl.PluralRules` (`50-intl.js`).
- CSS lowering for M56: 4/8-digit hex `#rgba`/`#rrggbbaa` -> `rgba()`/`transparent`, isolated `::-webkit-input-placeholder` and `[data-legacy-focus-within]` companion rules (with negated `:not(:focus-within)` strictly scoped to `html/:root[data-legacy-no-focus-within]`), `text-decoration` stand-ins, and a complete `@supports not (display: grid)` flexbox/float fallback (`css/grid.ts` + `css/legacy.css`) that Chromium 57+ ignores completely.

Fixed for 0.16.0 (prelude, `js/NOTES.md`; unit tests in `prelude/prelude.test.mjs`):

- Rows jumping on Left/Right/Up/Down: Chromium 63 scrolls a focused element into view before
  `focus`/`focusin` fire, so the row handler (`media-row.tsx`) read the engine's scroll, not the
  row's. The `focus({ preventScroll })` stand-in now puts every position back before the first
  page handler runs and keeps whatever the handlers write, also a row moved back to
  `scrollLeft = 0` on card 1 or episode 1.
- Held Up/Down glide snapping: `glide.ts` reads `animation.effect.getComputedTiming().progress`,
  and M63 animations have no `effect`. The prelude adds one that gives progress only (easing,
  delay and fill applied); it is not a `KeyframeEffect`, so the glass surface still skips it.
- `Blob.prototype.arrayBuffer` (Chrome 76), for the custom subtitle font upload in 0.16.0.
- `style.insetInlineEnd` and the other `inset*` logical names (Chrome 87), for the account
  menu's position; also on Chrome 69-86, which have the margin names but not these.

Lite mode (`LITE-MODE.md`, `lite/`) is wired: on by default below Chromium 85,
`localStorage['legacy.lite'] = 'off'` turns it off. Play/Pause on the remote opens its switch
(`LITE-MODE.md`, "The switch").

Known differences on Chromium 63 (seen in the screenshots):

- The focus ring is a square outline: outlines follow border-radius only from Chrome 94.
- The version list sits about 16 px higher and its header is a little tighter; the focused
  version's play circle stays grey (modern: white). Emoji show as plain glyphs (font).
- Rail icon spacing was about 4 px tighter (the divider's own `my-1`/`mx-3` margins were
  replaced by the flex gap stand-in); fixed. Children whose margin comes from
  a component rule or a negative utility still get the gap alone (`css/flex-gap.ts`).

Known gaps, left for later:

- ASS subtitles: the jassub workers do not parse on Chromium 63, and workers get no prelude.
- `:has()` rules are dropped (35 at 0.13.0); spoiler blur (complex `:not()`) does not apply;
  `display: contents` (Chrome 65) is a block box; the seek-bar preview's `clamp()` set from JS
  is ignored (Chrome 79).
- Intl output is English only; the 12/24-hour setting is ignored (Chrome 73).
- RTL horizontal scrolling (`ar`, `he`): Chromium below 85 uses the non-negative RTL `scrollLeft`
  model rather than upstream's negative `scrollLeft` model; untested on Chromium 63.
- Watch party does not work on Chromium 63-66: BigInt math throws a clear TypeError instead of
  giving wrong numbers (`js/no-bigint-loader.cjs`).
- `tests/test.sh` static check passes all 21 M56 JS/CSS gates (jassub workers and core-js's dead
  `to-big-int` helper are reported as `INFO`).
- Speed on a real 2018 Tizen 4.0 TV is unknown (and older 2018 firmware trust stores may lack
  Let's Encrypt's `ISRG Root X1` for HTTPS servers). The stylesheet is 762,492 bytes (77.2 kB gzipped).

## Commands

```sh
legacy/build.sh [out-dir]               # default legacy/.out/main
legacy/check.sh [out-dir] [wait-s]      # Chromium 63 boot report at 1280x720, with a screenshot
legacy/tests/test.sh [out-dir]          # the test set (see above)
legacy/tests/walk.sh <out-dir> [--browser 56|63|modern] [--viewport WxH] [--walk main|scroll|switch|layout]
legacy/tests/compare.sh <out-dir> [left right] [--out FILE]   # side-by-side page of two walks
legacy/harness/reference.sh [out-dir]   # first-screen screenshot in a modern Chromium, 1280x720
node legacy/harness/scan.mjs <folder>   # static scan for syntax and features M56 lacks
```

`build.sh` writes into the out-dir:

- `web/` - the legacy web bundle (rsbuild output)
- `tizen/` - the staged Tizen app folder (what goes into the package)
- `AIOStreamsLegacy.wgt` - unsigned package (sign it per TV, as upstream's README says)
- `.cache/` - this build's swc plugin cache; `.legacy-out` - marks the folder as the script's

Builds with different out-dirs can run at the same time. `build.sh` refuses a non-empty out-dir
it did not create, because it deletes `web/` and `tizen/` inside it.

`check.sh` serves `<out-dir>/tizen` on a free port on 127.0.0.1 and runs `chromium63-check
--viewport 1280x720 --screenshot` against it; report in `<out-dir>/check/chromium63.txt`,
screenshot `<out-dir>/check/chromium63.png`, exit code 0 = PASS.

## Layout

- `rsbuild.config.ts` - wrapper config. Imports upstream's `packages/web/rsbuild.config.ts`,
  then adds: target `chrome >= 56`, core-js 3 usage polyfills (without `es.json.parse`), core-js
  itself excluded from compilation, the out-dir, the prelude and the extra stylesheet, and the
  two hook modules. Rsbuild runs with `packages/web` as its root, so upstream's relative paths,
  `postcss.config.js` and `tailwind.config.ts` apply unchanged.
- `hooks.ts` - the `LegacyHooks` shape: `{ config, plugins }`. `config` is merged over
  upstream's with rsbuild's `mergeRsbuildConfig` (tools.swc, tools.postcss, tools.rspack,
  source, output...); `plugins` are added after upstream's.
- `js/index.ts` - JS hooks (default export `LegacyHooks`).
- `prelude/*.js` - plain scripts joined in name order into `legacy-prelude.js`, loaded before
  the app bundle (after `boot.js`). Not compiled: write syntax M56 parses.
- `css/index.ts` - CSS hooks (default export `LegacyHooks`).
- `css/legacy.css` - extra stylesheet, appended after the app's CSS through the app's own
  PostCSS pipeline (so css hooks apply to it).
- `scripts/stage-tizen.mjs` - stages `<out>/tizen` and packs the `.wgt`: legacy `boot.js`
  (too-old threshold Chromium 56 / Tizen 4, its error display kept), `config.xml` with package
  id `AIOSLegacy`, app id `AIOSLegacy.aiostreams`, widget id `https://github.com/mees-kroes/aiostreams-legacy`, name
  "AIOStreams Legacy". It patches upstream text and stops when that text moves.
- `harness/` - `serve.mjs` (static server on 127.0.0.1 that answers
  `$WEBAPIS/webapis/webapis.js` with `tizen-stub.js`), `tizen-stub.js` (fake `window.tizen` and
  `webapis.avplay`, harness only, never in the package), `start-server.sh`, `reference.sh`,
  `scan.mjs`, `probe.html`.
- `package.json`, `pnpm-workspace.yaml`, `pnpm-lock.yaml` - the overlay is its own pnpm root
  (core-js, acorn), so upstream's lockfile never changes. Add packages with
  `cd legacy && pnpm add -D <pkg>`; hook modules import them normally.
- `lite/` - lite mode (see `LITE-MODE.md`).
- `tests/` - the test set and the walk (`test.sh`, `walk.sh`, `compare.sh`).

Quick look at every screen: `legacy/tests/shots.sh [out-dir]` walks Chromium 63 and the modern browser at the same time and writes `shots/compare.html` (same result as `walk.sh` twice plus `compare.sh`), then runs the scroll and switch checks in both browsers the same way.
