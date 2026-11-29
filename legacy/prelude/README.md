Every `*.js` file here is concatenated, in file-name order, into `legacy-prelude.js`, which the
build loads with a plain `<script>` before the app bundle (after `boot.js`). Nothing compiles
these files: write them in syntax Chromium 63 parses (ES2017, no `?.`, no `??`). Polyfills that
come from npm packages go through `legacy/js/index.ts` (`source.preEntry`) instead.
