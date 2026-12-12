# CSS: Chromium 56 / 63 stand-ins

These are working notes from the legacy builds (originally Chromium 63 / Tizen 5.0,
extended to Chromium 56 / Samsung Tizen 4.0, 2018 TVs). Where notes differ from
`legacy/README.md`, `legacy/README.md` is right.

Everything here runs at build time from `legacy/css/index.ts` (the CSS hook module). No file
under `packages/` is edited.

## Added for Chromium 56 (Tizen 4.0, 2018 TVs)

- **4- and 8-digit hex colours (`colors.ts`, Chrome 62):** `#rgba` and `#rrggbbaa` outside
  `url(...)` and strings lower to `transparent` / `rgba(r, g, b, a)`, including inside custom
  properties; 3- and 6-digit hex stay untouched.
- **`:focus-within` (`selectors.ts`, Chrome 60):** positive selectors emit `[data-legacy-focus-within]`
  alongside an isolated native `:focus-within` rule; simple `:not(:focus-within)` copies are
  strictly scoped under `html[data-legacy-no-focus-within]` so M63/Modern never match them.
- **`::placeholder` (`selectors.ts`, Chrome 57):** emits `::-webkit-input-placeholder` and native
  `::placeholder` in separate single-selector rules.
- **`text-decoration-line` (`values.ts`, Chrome 57):** emits `text-decoration` stand-in right before
  `text-decoration-line`.
- **CSS Grid fallback (`grid.ts` + `legacy.css`, Chrome 57):** generates flexbox fallbacks for
  uniform `grid-cols-N` (with explicit `width: calc(...)` for Blink 56 `aspect-ratio`, `, 0px`
  gap variable fallbacks, and responsive `:nth-child` reset at equal `(0,2,0)` specificity),
  `minmax(0,1fr)`, `col-span-K`, `grid-flow-col`, `auto-cols-fr`, `place-*`, `justify-*`, and
  `#splash`, strictly inside `@supports not (display: grid)` inserted BEFORE hand-written
  non-uniform layout overrides in `legacy.css` (`top-tabs`, `settings`, `episode-list-item`,
  `player-stats`, `UI-Modal`).

## Where the stand-ins run

- **Finished stylesheet.** `lower.ts` runs on every emitted `.css` asset in rsbuild's
  `processAssets` stage `dev-tooling`. That stage comes after the lightningcss minimizer, so the
  minimizer can't merge a stand-in away. The steps run in this order: reduced-motion copy,
  colours, selectors, values, boxes, gap, grid fallbacks.
- **index.html inline `<style>`.** `api.modifyHTML` runs the same `lower.ts` on it (the splash
  and `#root[data-arriving]` rules).
- **sonner's stylesheet.** The toast library injects its CSS from JS at runtime, past the CSS
  pipeline. An `api.transform` on `sonner/dist/index.(m)js` lowers the `__insertCSS("...")`
  string at build time.
- **Styles the app builds in JS.** `SOURCE_FIXES` in `index.ts` uses `api.transform` (enforce
  `pre`) to make exact text swaps in three source files. Each swap must match exactly once, or
  the build stops.
- **`flex-gap-detect.js`.** A tiny ES5 script that sets `html.no-flex-gap`. `index.ts` injects
  it inline into `<head>` with `api.modifyHTMLTags`, so no wrapper or prelude edit is needed.
  To load it from `legacy/prelude/` instead, move it and drop the
  `modifyHTMLTags` call. It is idempotent either way.
- **`legacy.css`.** Hand-written overrides appended after the app's own CSS: the toaster top
  offset (`@supports not (top: env(safe-area-inset-top))`) and non-uniform CSS Grid fallbacks
  (`@supports not (display: grid)` for `top-tabs`, `settings`, `episode-list-item`, `player-stats`,
  and `UI-Modal`).
- **`check-css.mjs`.** Asks Chromium 56 or 63 itself what it rejects in a built stylesheet. Run it
  with `node legacy/css/check-css.mjs <out-dir> [--browser 56|63]` after `. legacy/env.sh`.

## Stand-ins

Each entry below covers the shared Chromium 56 / 63 stand-ins (in addition to the Chromium 56
additions above), the Chrome version that made each unnecessary, and what the stand-in does.

### Colours (`colors.ts`, Chrome 65 / 66)

- **Space-separated `rgb()`/`hsl()` with `/ alpha` (Chrome 65).** Literals become
  `rgba(r, g, b, a)`. Alpha percentages (Chrome 66) become plain numbers.
- **Theme channel variables.** `--color-brand-500: 97 82 223` becomes `97, 82, 223`, and every
  `rgb(var(--x) / a)` becomes `rgba(var(--x), a)`. Only variables that are used as a colour's
  whole channel list are touched. The result is valid in every engine.
- **Theme picker.** `packages/ui/src/utils/palette.ts` writes the same variables from JS (theme
  picker, art-wash panels). A `SOURCE_FIXES` entry switches its `${r} ${g} ${b}` to commas.
  Without it, a picked theme would break on every engine.

### Selectors (`selectors.ts`)

Chromium drops a whole rule when one selector in its list is unknown. Every rule's list is
lowered, and any selector that still doesn't parse is moved into its own copy of the rule, so
the rest of the list survives.

- **`:is()`/`:where()` (Chrome 88).** These become `:-webkit-any()` when every argument is a
  compound selector, which M63 supports. Otherwise there is one selector per argument; an
  argument's ancestors go in front, e.g. `.dark\:x:is(.dark *)` becomes `.dark .dark\:x`.
- **`:not()` with a list, a compound, or a nested `:is()` (Chrome 88).** These become a chain of
  `:not(simple)`, or one selector per alternative (`not(a.b)` = `not(a)` or `not(b)`). This
  includes the 330 `:not(:-webkit-any(:lang(ae),...))` that lightningcss writes for logical
  properties (start/end).
- **`:where()` adds no specificity, and M63 can't copy that.** Two Tailwind base shapes are
  kept weak so they don't outrank utility classes: `input:where([type=text])` becomes
  `[type=text]`, and `input:where(:not([type]))` becomes `input`. Without this, every text
  field turned white (from @tailwindcss/forms). Side effect: the forms text-field base also
  reaches other `<input>` types with no `type` attribute (color, range); later type rules fix
  checkbox, radio and file.
- **`:focus-visible` (Chrome 86) becomes `:focus`.** A TV only has key focus, so they match the
  same thing. The JS side, `matches(':focus-visible')`, is the JS layer's
  `prelude/60-selectors.js`.

### Values (`values.ts`)

Each stand-in goes in front of its original when the value has no `var()`. When the value has
`var()`, it goes into an `@supports not (<feature>)` copy of the rule placed after it, because
a value with `var()` always parses and a stand-in in front of it would never be used.

- **`env(safe-area-inset-*)` (Chrome 69)** becomes its fallback, else `0px`. A TV has no notch.
- **`min()`/`max()`/`clamp()` (Chrome 79)** become the argument that wins on the TV layout
  (1280 x 720, 16px rem; `packages/web/src/lib/tv.ts`). When an argument depends on the
  element, `min()` keeps its fixed cap, `max()` keeps its element-dependent value, and
  `clamp()` keeps its preferred value. An expression that takes its place gets `calc()`.
- **`dvh`/`svh`/`lvh` (Chrome 108) become `vh`.**
- **`lh` (Chrome 109) becomes `1.5em`.**
- **`overflow: clip` (Chrome 90) gets `hidden` in front.**
- **`inset` (Chrome 87) gets top/right/bottom/left in front.** Lightningcss already does this
  for the stylesheet; this one is for index.html's inline style.

### Boxes (`boxes.ts`, each stand-in in `@supports not (...)`)

- **`aspect-ratio` (Chrome 88).** A floated `::before` with `padding-top: <h/w>%` plus a
  clearing `::after`. Cards and posters keep their artwork `absolute inset-0`, so they hold
  their shape. Verified in M63: a poster 128x192, the same as modern.
- **`aspect-ratio` on a pseudo-element.** The episode card's `before:aspect-video` focus frame
  gets the `padding-top` itself.
- **`backdrop-filter` (Chrome 76).** No blur, so the panel gets
  `rgba(var(--color-gray-950), 0.94)` as a near-solid background.

### Gap (`flex-gap.ts`)

- **Grid `gap`/`row-gap`/`column-gap` (Chrome 66 for grid).** `grid-gap`/`grid-row-gap`/
  `grid-column-gap` go in front.
- **Flex gap (Chrome 84).** This only applies under `html.no-flex-gap`. The class is set by
  `flex-gap-detect.js`, which measures a two-child column flex box with `row-gap: 1px`.
  - Each gap class hands its sizes to its children as `--legacy-row-gap`/`--legacy-column-gap`.
    Every other element is reset to `0px`, so nothing inherits.
  - Each flex utility (`flex`, `inline-flex`, `flex-col`, `md:flex-row`, `flex-wrap`, ...) on a
    container that also has a `gap-` class turns those sizes into margins with `> * + *`.
  - Rules that are their own flex container with a gap (sonner's toasts) get explicit margins.
  - About 90 rules in total. Verified in M63: row, column, responsive `flex-col md:flex-row`,
    nested containers, grid.

### Toaster offset (`legacy.css`, Chrome 69)

`app.tsx` gives sonner `calc(24px + env(safe-area-inset-top))` as its top offset. Under
`@supports not (top: env(...))`, the toaster gets `top: 24px`.

## Measured (Chromium 63, `check-css.mjs`)

| | before (legacy/.out/main) | after (legacy/.out/css) |
|---|---|---|
| selector lists the engine rejects (whole rule lost) | 761 of 7625 | 138 of 7848, each alone in its rule |
| properties with no accepted value | 141 of 2680 | 61 of 2737 (gap, aspect-ratio, backdrop-filter have stand-ins elsewhere) |
| rules the engine keeps | 6892 of 7653 | 7738 of 7876 |

- **Stylesheet size:** 619 kB (70.8 kB gzip) before, 692 kB (73.4 kB gzip) after.
- **The 138 rejected rules:**
  - 94 are spoiler-blur rules: `:not(:is(..., [data-menu-open]>*))` has a complex argument.
  - 35 use `:has()`.
  - 7 use `::view-transition-*`.
  - 2 use `:-moz-*`.
  - None of them shares its rule with another selector.

## Not covered

- **`:has()` (Chrome 105).** 35 rules: score and meta row tweaks, a few layout refinements.
  They are dropped on M63-M104.
- **Spoiler blur.** Its `:not()` holds a complex selector, so episode art is not blurred on
  M63-M87 even with the setting on.
- **`display: contents` (Chrome 65).** `.contents` stays a block box on M63-M64. This affects
  the mini player wrapper (`app/player/page.tsx`) and the settings fieldsets
  (`app/settings/audio.tsx:66`, `subtitles.tsx:111`). Their children lose the parent's gap or
  space-y spacing.
- **`mask-image` without a prefix.** Not needed: lightningcss already writes `-webkit-mask-*`
  next to every one (checked: 27 of 27).
- **Cosmetic only:** `subgrid` (117), `content-visibility` (85), `container-type`,
  `text-wrap: balance`, `overscroll-behavior`, `scrollbar-*`, `animation-timeline` (its rules
  sit in `@supports`, so they are skipped as intended), `overflow-wrap: anywhere`.
- **`min()`/`max()` choices are approximate where an argument is a `var()`.** For example,
  `calc(min(85vh, var(--hero-height)) + ...)` keeps `85vh`, while the real value is
  `--hero-height` (36rem). That makes the hero about 36px taller.
- **Flex gap limits:**
  - A child's own margin on the gap axis is overridden. `ml-auto`, `mx-auto`, `m-auto`,
    `mt-auto` and `my-auto` are restored.
  - Hidden or absolute first children still count.
  - A wrapping row spaces each child on its right and bottom.
  - A flex container made by a component rule, with a gap that comes from a utility class,
    gets no margins (none found).
  - RTL: margins are left/top.
- **Server CSS and the user's custom CSS** (`theme-styles.tsx`) go in as written. A user who
  writes `--color-*: r g b` there gets broken colours on every engine in this build.
- **Not checked visually:** screens past "Add a server". No local Jellyfin server was used.
- **Logo visibility.** In the modern-Chromium reference the sign-in logo is not visible; in
  M63 it is. The stylesheet is the same for both, so this is not caused by CSS. Not looked into.

## Styles set from JS with values M63 lacks

Fixed, because they are visible early:

- `components/media/hero.tsx:424`: the hero dots used `rgb(255 255 255 / x)`. Now they use
  `rgba(255, 255, 255, x)`.
- `lib/artwork/background.ts:44`: the art-wash panel rule used `:is(${PANELS})`. Now it uses
  `:-webkit-any(...)`.
- `packages/ui/src/utils/palette.ts:29`: the channel triples now have commas (see Colours).
- sonner's injected stylesheet, and the toaster's top offset.

Not fixed (not on the first screens):

- `features/player/seek-bar.tsx:182`: `left: clamp(var(--half), x%, calc(100% - var(--half)))`
  is invalid before Chrome 79. The seek preview loses its position.
- `components/shell/glass-surface.tsx:184`: `backdropFilter` in a style attribute has no effect
  before Chrome 76. The glass bar's CSS stand-in (solid background) still applies.
- `components/media/card-preview.tsx:156/204`: `style.aspectRatio = 'auto' | ''`. This is a
  no-op on M63 and harmless.
- `matches(':focus-visible')` in card-preview.tsx:81, cards.tsx:430, background.ts:321,
  lib/input/focus.ts:69 and ui combobox.tsx:346, plus `:has(` in ui modal.tsx:228. These are
  selector calls, handled by the JS layer's `prelude/60-selectors.js`.
