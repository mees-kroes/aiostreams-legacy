# Lite mode (light animations) for the legacy build

Status: built on 2026-11-29. The wiring is in `legacy/rsbuild.config.ts`, `legacy/css/lower.ts` and `legacy/build.sh`.

## Why

The biggest risk on 2019 TVs is speed, not syntax: React 19 plus this app's animations and effects on a weak TV processor. Upstream's own docs warn the TV app can feel slow on supported sets. Lite mode is the main lever on that.

## The idea: ride upstream's own reduced-motion paths

Upstream already has a reduced-motion version of its animations, kept up to date by upstream itself. Found by grep on 2026-11-29 (upstream 89f03f6f1):

- CSS: `@media (prefers-reduced-motion: reduce)` in `packages/web/src/styles.css` (lines 24, 72)
- JS: `matchMedia('(prefers-reduced-motion: reduce)')` in `lib/page-open.ts:93`, `lib/input/glide.ts:207`, `lib/hosts/shell/back-slide.ts:206`, `lib/playback/use-player.ts:397`, `components/media/media-row.tsx:53`, `components/shell/art-wash.tsx:8`
- React: `useReducedMotion` in `features/trailers/preview.tsx` (trailer previews) and `components/media/random-pick.tsx`

Chromium 63 does not know the `prefers-reduced-motion` media query at all (it arrived in Chrome 74), so on a 2019 TV none of those paths ever switch on. Lite mode switches them on from the legacy layer, without editing upstream source. When upstream adds or changes an animation and gives it a reduced-motion path, lite mode follows by itself.

## How it works (all inside legacy/)

1. Prelude: set `html.legacy-lite` before the app starts. Default ON when the engine is older than Chromium 85 (every TV this build is for). Override with `localStorage['legacy.lite']` = `on` or `off`, so one build can show both.
2. Prelude: while lite is on, `window.matchMedia('(prefers-reduced-motion: reduce)')` answers `matches: true`. This covers the JS sites and `useReducedMotion`.
3. Build step (the CSS pipeline in `legacy/css/`): copy every rule inside `@media (prefers-reduced-motion: reduce)` to the same rule under `html.legacy-lite`. Copy, not move, so newer engines keep the real media query.
4. Extra stylesheet, only under `html.legacy-lite`, for effects upstream does not cover: no `backdrop-filter` (solid background instead), no large blurs or masks, short or no transitions on focus moves. Keep the focus ring instant.
5. A build check that prints how many reduced-motion rules and sites were found. If the count drops to zero after an upstream update, upstream renamed something and the check fails loudly.

## The switch

`lite/lite-switch.js` turns lite mode on or off from the remote. The build joins it into the prelude right after `lite/lite-prelude.js`.

- At every start a hint shows at the bottom of the screen for 8 seconds: "Reduced animations: ON. Press Play/Pause for options." (or OFF).
- Play/Pause on the remote opens a panel (keyCode 10252, key `MediaPlayPause`; Play, keyCode 415 or key `MediaPlay`, does the same). While the hint shows, the key always opens the panel. After that, it opens the panel only when the app did not use the key (did not call `preventDefault`), so the video player keeps Play/Pause.
- In the panel, OK writes the other value to `localStorage['legacy.lite']` and restarts the app, because lite mode is read once at start. Back closes the panel. The panel takes every key while it is open, so no key reaches the app.

The hint and the panel live outside the app's markup: the prelude adds them to `<body>` as plain elements with inline styles, no role and no tabindex, and never focuses them. A switch in the app's settings screen would need an upstream source edit. Outside the app, the switch does not depend on the app's focus navigation, its dialogs or its styles, and it still opens when the app's root element is hidden (tested).

Tests: `lite/lite-switch.test.mjs` (unit tests in a fake page) and `tests/switch.py` (`tests/walk.sh --walk switch`: the hint, the panel, the keys and both restarts in the real app, in Chromium 63 and a current Chromium).

Not verified: that a real Samsung remote delivers Play/Pause to the page outside the video player. The switch and the app both register the key with `tizen.tvinputdevice.registerKey`, but the desktop tests dispatch the key event inside the page.

## Not in scope

- Removing features. Lite mode changes motion and effects only.

## How to measure it

Desktop Chromium cannot show TV speed. On the real TV: film remote-press to focus-move with lite on and lite off (the localStorage override), same screen. Target: under about 250 ms with lite on.
