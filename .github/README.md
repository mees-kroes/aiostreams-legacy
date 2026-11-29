# AIOStreams Legacy

AIOStreams Legacy is an unofficial build of the [AIOStreams](https://github.com/Viren070/AIOStreams) TV app for older Samsung TVs. It is for people whose TV is too old for the official app.

This repository is AIOStreams. Viren070 and the AIOStreams contributors wrote the app. This repository changes none of their source files. It adds one folder, [`legacy/`](../legacy), that builds the same TV app for an older browser engine. It also adds this README.

The AIOStreams project does not support this build. Do not report problems with this build to the AIOStreams project.

## How this was made

AI coding agents (Claude) wrote almost all of `legacy/` in one night, on 2026-11-29. One person directed the work and did not read every line. No person has reviewed the code in full. Treat this build as an experiment.

## Status

On 2026-11-29 one person installed the first test build on one real Samsung TV. The app starts and can be used there. Sideways lists scrolled wrongly on that TV. See "Known problems".

All other tests ran on a desktop computer in Chromium 63. Chromium 63 is the browser engine of 2019 Samsung TVs.

| Check | Result |
|---|---|
| AIOStreams core tests (`pnpm -F core test`) | 126 of 126 pass |
| Scripted walk through 14 screens in Chromium 63 at 1280 x 720 | 14 of 14 screens reached, 0 uncaught errors |
| Home screen compared with a current Chromium | 0.0% image difference |
| Title page compared with a current Chromium | 0.1% image difference |
| Scroll check in Chromium 63: home rows, the page and an episode row follow focus, lite mode on and off | 8 of 8 pass |
| Lite mode switch in the app in Chromium 63: hint, panel, keys, turning lite mode off and on | 9 of 9 steps pass |
| Static check of the built files | Fails. See "Known problems". |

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

- On the TV, sideways lists jumped to the left, and later items were out of reach, for example later episodes of a season. The cause was the stand-in for `focus({ preventScroll })`, which Chromium 63 lacks: it undid the row's own scroll. This is fixed and tested in desktop Chromium 63. It is not confirmed on a TV yet.
- ASS subtitles do not work. The subtitle workers (jassub) do not parse in Chromium 63.
- Watch party does not work. It needs BigInt, and Chromium 63 has no BigInt.
- 35 CSS rules that use `:has()` have no effect.
- The spoiler blur is missing.
- Dates and numbers use English formatting only.
- The focus ring has square corners.
- The version dialog sits about 16 px too high.
- The CSS is 57% larger than the official build (705 kB, up from 450 kB). The effect on TV speed is not measured.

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

The package installs as a separate app named "AIOStreams Legacy" (app id `AIOSLegacy.aiostreams`). It is based on AIOStreams 2.38.1 (TV app version 0.13.0), upstream commit `89f03f6f1`.

## License

AIOStreams Legacy has the same license as AIOStreams: AGPL-3.0. See [`LICENSE`](../LICENSE).
