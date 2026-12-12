# AIOStreams Legacy

AIOStreams Legacy is an unofficial build of the [AIOStreams](https://github.com/Viren070/AIOStreams) TV app for older Samsung TVs. It is for people whose TV is too old for the official app.

This repository is AIOStreams. Viren070 and the AIOStreams contributors wrote the app. This repository changes none of their source files. It adds one folder, [`legacy/`](../legacy), that builds the same TV app for an older browser engine. It also adds this README.

The AIOStreams project does not support this build. Do not report problems with this build to the AIOStreams project.

## How this was made

AI coding agents (Claude) wrote almost all of `legacy/` in one night, on 2026-11-29, and updated it to AIOStreams 2.39.0 / TV app 0.16.0 on 2026-12-12. One person directed the work and did not read every line. No person has reviewed the code in full. Treat this build as an experiment.

## Status

On 2026-11-29 one person installed the first test build (0.13.0) on one real Samsung TV, where sideways lists scrolled wrongly and scrolling left jumped before animating. On 2026-12-12 the updated 0.16.0 build was installed on one real 2019 Samsung TV (Tizen 5.0) and confirmed working. Other TV models and years have not been tested on hardware yet. See "Known problems".

All other tests ran on a desktop computer in Chromium 63 (the browser engine of 2019 Samsung TVs) and a current Chromium.

| Check | Result |
|---|---|
| Overlay unit tests (`node --test`) | 97 of 97 pass |
| Scripted walk through 14 screens in Chromium 63 at 1280 x 720 | 14 of 14 screens reached, 0 uncaught errors |
| Home screen compared with a current Chromium | 0.0% image difference |
| Title page compared with a current Chromium | 0.1% image difference |
| Scroll check in Chromium 63: home rows (Right/Left), page (Down/Up, quick Down) and episodes (Right/Left), lite mode on and off | 15 of 15 pass (15 of 15 in current Chromium) |
| Lite mode switch in the app in Chromium 63: hint, panel, keys, turning lite mode off and on | 9 of 9 steps pass |
| Package check (`AIOStreamsLegacy.wgt`) | Pass (160 files) |
| Static check of the built files | Fails on known items. See "Known problems". |

These parts are not tested:

- Video playback on a TV. The desktop test uses a stand-in for the Samsung video player (AVPlay).
- Speed on TV hardware.

## Supported TVs

The build targets Chromium 63 and later.

| Model year | Tizen | Browser engine | What to use |
|---|---|---|---|
| 2023 and later | | Chromium 94 and later | The official AIOStreams app |
| 2021 and 2022 | | Chromium 76 and 85 | This build |
| 2020 | 5.5 | Chromium 69 | This build |
| 2019 | 5.0 | Chromium 63 | This build |
| 2018 | 4.0 | Chromium 56 | Not supported |
| 2017 | 3.0 | Chromium 47 | Not supported |

## Known problems

- On the 0.13.0 build, sideways lists jumped when scrolling left before animating back, card 1 / episode 1 could be clipped off screen, and rapid Up/Down presses with lite mode off could overshoot their snap position. The causes were Chromium 63's focus scroll running before page handlers read `scrollLeft` and missing `Animation.effect.getComputedTiming().progress` for glide handoffs. Both are fixed in `legacy/prelude/` and verified in desktop Chromium 63 (15 of 15 scroll checks pass); the 0.16.0 build was confirmed working on one 2019 Samsung TV (Tizen 5.0) on 2026-12-12.
- ASS subtitles do not work. The subtitle workers (jassub) do not parse in Chromium 63.
- Watch party does not work. It needs BigInt, and Chromium 63 has no BigInt.
- `:has()` CSS rules (35 at 0.13.0) have no effect.
- The spoiler blur is missing.
- Dates and numbers use English formatting only.
- The focus ring has square corners.
- The version dialog sits about 16 px too high.
- The CSS is 708 kB (about 57% larger than the 450 kB upstream build measured at 0.13.0). The effect on TV speed is not measured.

## Lite mode

Lite mode reduces animations and effects, because old TVs have slow processors. Lite mode is on by default on engines older than Chromium 85. It switches on the reduced-motion paths that AIOStreams already has.

To turn lite mode on or off, press Play/Pause on the remote. At every start a hint shows this for 8 seconds; during the hint the key always opens the switch. Later it opens the switch only where the app does not use the key, so the video player keeps Play/Pause. In the switch, OK changes the setting and restarts the app, and Back closes it. It is not yet tested whether a real Samsung remote sends Play/Pause to the app outside the video player.

To override the default, set `localStorage['legacy.lite']` to `on` or `off`. See [`legacy/LITE-MODE.md`](../legacy/LITE-MODE.md).

## Build

Warning: nobody has built this on a second computer yet. The scripts contain paths from the author's computer (`/home/user/tools/...` and `/home/user/projects/...`). Change these paths before you run the scripts.

The tests need a local Chromium 63 and the author's helper scripts for it (`chromium63-check`, `chromium63-session`). This repository does not include them yet. Without them you can build, but you cannot run the tests.

You need Node 24 or later and pnpm 11. See [`legacy/README.md`](../legacy/README.md) for the toolchain setup.

```sh
. legacy/env.sh
legacy/build.sh
```

The build writes the package to `legacy/.out/main/AIOStreamsLegacy.wgt`.

The package installs as a separate app named "AIOStreams Legacy" (app id `AIOSLegacy.aiostreams`). It is based on AIOStreams 2.39.0 (TV app version 0.16.0), upstream tag `smart-tv-v0.16.0` (commit `06bce837b`).

## License

AIOStreams Legacy has the same license as AIOStreams: AGPL-3.0. See [`LICENSE`](../LICENSE).
