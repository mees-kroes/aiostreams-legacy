# AIOStreams Legacy

An unofficial build of the [AIOStreams](https://github.com/Viren070/AIOStreams) Smart TV app for older Samsung Tizen TVs (2018–2022, Tizen 4.0+ / Chromium 56+).

Everything lives in [`legacy/`](../legacy) as a build overlay with zero edits to upstream AIOStreams source files. It installs alongside the official app as **AIOStreams Legacy** (`AIOSLegacy.aiostreams`).

> [!NOTE]
> This is an unofficial community build and is not supported by the AIOStreams team. Please report any issues with this build in this repository rather than upstream.

## Supported TVs

One unified `.wgt` package covers all supported Tizen 4.0+ TVs. Older TVs automatically use lightweight compatibility fallbacks while newer ones keep native browser features (like CSS Grid) untouched.

| Model Year | Tizen | Engine | Status |
|---|---|---|---|
| 2023 and newer | 7.0+ | Chromium 94+ | Use the [official AIOStreams app](https://github.com/Viren070/AIOStreams) |
| 2020–2022 | 5.5–6.5 | Chromium 69–85 | Supported |
| 2019 | 5.0 | Chromium 63 | Supported (confirmed on hardware) |
| 2018 | 4.0 | Chromium 56 | Supported (verified in Chromium 56; hardware test pending) |
| 2017 and older | 3.0 | Chromium 47 | Not supported |

## Installing

1. Download the latest unsigned `AIOStreamsLegacy.wgt` from [Releases](https://github.com/mees-kroes/aiostreams-legacy/releases).
2. Sign and sideload it onto your Samsung TV using Tizen Studio / Device Manager (the same process as upstream's Samsung TV guide).
3. Launch **AIOStreams Legacy** and connect to your AIOStreams server.

## Lite Mode (Reduced Animations)

Older TV CPUs struggle with heavy transitions and blur effects, so Lite Mode turns on automatically on TVs below Chromium 85 using AIOStreams' built-in reduced-motion paths.

- Press **Play/Pause** on your remote to toggle Lite Mode on or off (an 8-second hint appears on launch; afterward Play/Pause opens the toggle whenever a video isn't playing).
- You can also force it via `localStorage['legacy.lite'] = 'on'` or `'off'` (see [`legacy/LITE-MODE.md`](../legacy/LITE-MODE.md)).

## Known Limitations

- **ASS/SSA subtitles** are not supported (the `jassub` worker requires a newer JS engine than Chromium 56–63). Plain text (`SRT`/`VTT`) and `PGS` subtitles work normally.
- **Watch Party** is unavailable on Tizen 4.0–5.0 (requires `BigInt`, added in Chromium 67).
- **Hardware codecs:** 2018+ Samsung TVs do not decode DTS audio, and AV1 requires 2020+ models.
- **2018 TV HTTPS certificates:** Some un-updated 2018 Tizen 4.0 TVs lack Let's Encrypt's `ISRG Root X1` CA certificate. If your server fails HTTPS on a 2018 TV, use a certificate chained to an older root (such as ZeroSSL / USERTrust) or test over LAN HTTP.
- **Minor visual differences:** Focus rings have square corners (rounded outlines require Chromium 94+), date/number formatting is English-only, and a few modern-only CSS effects (`:has()`, spoiler blur) are skipped.

## Building from Source

Requires Node 24+ and pnpm 11. See [`legacy/README.md`](../legacy/README.md) for local paths and the Chromium 56/63 automated test suite.

```sh
. legacy/env.sh
legacy/build.sh
```

The unsigned package is written to `legacy/.out/main/AIOStreamsLegacy.wgt`.

## Credits & License

Built on upstream [AIOStreams](https://github.com/Viren070/AIOStreams) (`smart-tv-v0.17.0`, commit `ac5e6736b`) by Viren070 and contributors. The `legacy/` compatibility overlay was largely written by AI coding agents under human direction and verified with automated Chromium 56, Chromium 63, and modern Chromium test suites.

Licensed under **AGPL-3.0**, matching upstream AIOStreams. See [`LICENSE`](../LICENSE).
