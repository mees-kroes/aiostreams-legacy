Every `*.js` file here is concatenated, in file-name order, into `legacy-prelude.js`, which the
build loads with a plain `<script>` before the app bundle (after `boot.js`). Nothing compiles
these files: write them in syntax Chromium 56 parses (`var`, `function`, ES2017 without trailing
commas in function params/calls, no `const`/`let`/`=>`/`?.`/`??`/`BigInt`/`import()`/`/s`/object
spread or rest). Polyfills that come from npm packages go through `legacy/js/index.ts`
(`source.preEntry`) instead.
