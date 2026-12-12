# JS stand-ins for Chromium 63

These are working notes from the first build. Some numbers here are older than the ones in
`legacy/README.md`. Where the two differ, `legacy/README.md` is right.

What the legacy build adds so the current app parses and runs on Chromium 63 (Samsung Tizen 5.0,
2019 TVs). Every stand-in checks for the native feature first, so on 2020-2022 sets (M69, M76,
M85) only the ones those engines still lack take effect. "Native from" is the Chrome version
that made each one unnecessary.

## Done by the build, no stand-in needed

- Syntax (`?.`, `??`, class fields, catch without binding, ...): swc lowers it for the
  `chrome >= 63` target set in `legacy/rsbuild.config.ts`.
- Regex `\p{...}` property escapes (Chrome 64) and named groups (Chrome 64): swc lowers them in
  regex literals to explicit ranges, including `lib/input/keys.ts` and the reaction emoji test.
  `pluginPropertyEscapeCheck` in `index.ts` warns at build time if one survives in the output
  (for example inside a string passed to `new RegExp`), since that would throw on the TV.
  `static/webgpu-player/` is skipped: it is copied as published and loads only where WebGPU
  exists (Chrome 113+).
- `Array.prototype.flat`/`flatMap` (69), `Object.fromEntries` (73), `String.prototype.replaceAll`
  (85), `Promise.allSettled` (76), `Array.prototype.at` (92), `structuredClone` (98),
  `queueMicrotask` (71), `Symbol.prototype.description` (70): core-js usage polyfills, added
  where compiled code calls them. Code the build does not compile (the prelude, workers) gets none.

## legacy/prelude/ (plain ES5 scripts, run before the bundle)

- `10-globals.js` - `globalThis`, native from Chrome 71. For code that names it before core-js
  would supply it.
- `20-dom.js`
  - `HTMLImageElement.prototype.decode`, native from Chrome 64. Called at module load by the AVIF
    probe in `lib/artwork/reads.ts`; without it the entry stops before React starts. The stand-in
    resolves on `load` and rejects on `error`, so AVIF is correctly reported as unsupported.
  - `Element.prototype.toggleAttribute`, native from Chrome 69. Called on `<html>` in the first
    render (theme and background code); without it React unmounts the root.
  - `focus({ preventScroll })`, native from Chrome 64. The remote-key focus code
    (`lib/input/focus.ts`) scrolls rows itself; without this the engine scrolls as well and rows
    jump. Chromium 63 scrolls the element into view before it fires `focus`/`focusin`. A capture
    listener on window, added once when the prelude loads (before any app listener), puts the
    element's scrolling ancestors and the window back where `focus()` found them before the first
    page handler runs, so `media-row.tsx` reads the real `scrollLeft` and moves the row from
    there. When `focus()` returns, every write the handlers made is kept (also a write of 0 where
    the engine had clamped to 0); with no focus event at all, the positions `focus()` found.
    Nested calls from inside a handler each keep their own snapshot.
  - `Blob.prototype.arrayBuffer`, native from Chrome 76, so `File` has it too. Read through
    `FileReader.readAsArrayBuffer`; rejects with `reader.error`. Used by the subtitle font upload
    (`lib/subtitles/font-file.ts`) and subtitle files.
- `25-logical-style.js`
  - `style.marginInline*`/`paddingInline*`/`*Block*`, native from Chrome 69: mapped to the
    `-webkit-` start/end/before/after properties.
  - `style.insetInline*`/`insetBlock*`, native from Chrome 87, so Chrome 69-86 need it too:
    block start/end are `top`/`bottom`; inline start/end are `left`/`right`, swapped when
    `<html dir="rtl">` (read on every use, since `lib/i18n.ts` sets it later). Used by the account
    menu (`top-account-menu.tsx`).
- `30-abort.js`
  - `AbortController` / `AbortSignal`, native from Chrome 66. Used in effects at start; without
    it React unmounts the root. Has `abort(reason)`, `aborted`, `reason`, `onabort`,
    `addEventListener` (with `once`), `throwIfAborted`, `AbortSignal.abort()` and
    `AbortSignal.timeout()`. It keeps its own listener list because EventTarget can't be
    constructed or subclassed before Chrome 64.
  - `fetch(url, { signal })`, native from Chrome 66. Before that the option is ignored. The
    wrapper rejects the promise with the signal's reason when it fires; the request itself runs
    on. The app's 10 s server probe (`lib/jellyfin/servers.ts`) and TanStack Query's cancelling
    depend on that rejection.
  - `addEventListener(type, fn, { signal })`, native from Chrome 90, so every target TV lacks it.
    framer-motion removes its press and hover listeners by aborting such a signal; without this
    they pile up.
- `40-animation.js`
  - `Animation.finished`, native from Chrome 84. Added to each animation `element.animate()`
    returns; resolves on `finish`, rejects with an AbortError on `cancel`. Used by the card
    preview and the art wash.
  - `Element.prototype.getAnimations`, native from Chrome 84. Lists the element's animations
    started with `element.animate()` that are still running, or finished and held by
    `fill: forwards|both`. CSS transitions and CSS animations are not listed.
  - `Animation.effect`, native from Chrome 75. A plain object (not a `KeyframeEffect`) with
    `getComputedTiming()` giving only `progress`: `null` when idle, cancelled, without a current
    time, or finished without `fill: forwards|both` (then 1); otherwise the timing's easing
    (`linear`, `ease*`, `cubic-bezier()`; anything else runs linear) at
    `(currentTime - delay) / duration`, clamped. One forward iteration only. `glide.ts` reads it to
    hand a held key's glide over without a snap.
  - `KeyframeEffect`, a global from Chrome 75. A constructor that throws, present only so
    `animation.effect instanceof KeyframeEffect` (glass surface) answers false instead of
    throwing. The stand-in `effect` is not one, so the glass surface falls back to measured sizes.
- `50-intl.js` - the app builds these while rendering, so a missing one unmounts the page. Output
  is plain English or neutral, not localized.
  - `Intl.RelativeTimeFormat`, native from Chrome 71: "5 min. ago", "in 3 days", and with
    `numeric: 'auto'` "yesterday" / "tomorrow".
  - `Intl.ListFormat`, native from Chrome 72: joins with ", " (no localized "and").
  - `Intl.DisplayNames`, native from Chrome 81: knows no names; `of(code)` returns the code, or
    undefined with `fallback: 'none'`, as the spec does for an unknown code. Callers fall back to
    their own names (`lib/languages.ts`) or the code (`lib/i18n.ts`, so the language picker shows
    e.g. "Nl").
  - `Intl.Segmenter`, native from Chrome 87: grapheme segments only (also for other
    granularities), approximated as code points with joiners, variation selectors, skin tones,
    combining marks and flag pairs kept together.
- `60-selectors.js` - `matches`, `webkitMatchesSelector`, `closest`, `querySelector` and
  `querySelectorAll` throw a SyntaxError on `:focus-visible` (Chrome 86), `:is()`/`:where()`
  (Chrome 88), `:has()` (Chrome 105) and `:not()` lists (Chrome 88). The app calls
  `el.matches(':focus-visible')` on every focus change. When the native call throws for a
  selector with one of these, it is retried with `:focus` for `:focus-visible` (a TV only has key
  focus) and `:-webkit-any(` for `:is(`/`:where(`; if that still fails, the list parts that
  parse are kept (a part with `:has()` or a `:not()` list is dropped). When nothing parses: `matches` false,
  `closest`/`querySelector` null, `querySelectorAll` empty. Other bad selectors still throw.
  Rewrites are cached per selector.

## legacy/js/ (build hooks, `index.ts`)

- `resize-observer.ts` (via `source.preEntry`) - `ResizeObserver` and `ResizeObserverEntry` from
  `@juggle/resize-observer` 3.4.0 (overlay devDependency), native from Chrome 64. Rows, the
  player and the glass surfaces measure themselves with it.
- `no-bigint-loader.cjs` (rule `legacy-no-bigint`, `enforce: 'pre'`, only `node_modules/@noble/*`)
  - BigInt is native from Chrome 67 and cannot be polyfilled. `@noble/hashes` and
  `@noble/ciphers` (pulled in by `lib/party/crypto.ts`, in an initial chunk) call `BigInt(...)`
  while loading (`_u64.js`, the SHA-512 table in `sha2.js`, `utils.js`), which stopped the whole
  app with `ReferenceError: BigInt is not defined`. The loader gives each such module its own
  BigInt: the real one where it exists, else a stand-in that returns a "no BigInt" value.
  Creating and passing such values never throws, so modules load; any math with one once no
  @noble module is loading throws a TypeError naming the module. Tables built from them while
  loading (SHA-512's round constants) would be wrong, so the module's 64-bit class is switched
  off (`MODULES` in the loader: `SHA2_64B.prototype.process` throws). A @noble module that names
  BigInt and is not in `MODULES` stops the build. Tests: `no-bigint-loader.test.mjs`.
  - Still works on Chromium 63-66: loading, SHA-256 and PBKDF2-SHA-256 (they use 32-bit math).
  - Does not work on Chromium 63-66: AES-GCM (`seal`/`unseal`; it also needs
    `DataView.prototype.setBigUint64`, Chrome 67, and throws a TypeError), and any 64-bit hash
    (SHA-512/384 throw; SHA-3 would stop the build until classified). So
    **watch party does not work on 2019 TVs**: sealing a party message throws, unsealing returns
    null. 2020+ sets (M69+) have real BigInt and are unaffected.

## Known JS gaps left

- `static/assets/jassub-worker*.js` (ASS/SSA subtitle renderer) are module workers copied as
  published: ES2022 syntax and `import.meta` (module workers need Chrome 80). The prelude does not
  reach workers. ASS subtitles will not render on 2019 TVs.
- `Intl.DateTimeFormat` `hourCycle` (Chrome 73) is ignored, so the 12/24-hour setting has no
  effect on M63-M72; the locale default applies.
- `Intl.NumberFormat` `formatToParts` (64) and `style: 'unit'` (77), `Intl.Locale` (74,
  `app/calendar/page.tsx` catches it and uses Monday), `WeakRef` (84), `navigator.clipboard`
  (66) and `crypto.randomUUID` (92; the one caller catches it) have no stand-in.
- The `inert` attribute (Chrome 102) has no effect on any target TV.
- One inline style set from JS uses `rgb(255 255 255 / x)` (Chrome 65); the engine ignores it.
  That is a colour problem for the CSS layer.
