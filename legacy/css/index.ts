import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { RsbuildPlugin } from '@rsbuild/core';
import type { LegacyHooks } from '../hooks';
import { lowerStylesheet } from './lower';

/**
 * CSS stand-ins for Chromium 63 (see legacy/css/NOTES.md). The finished
 * stylesheets and index.html's inline <style> go through legacy/css/lower.ts;
 * hand-written overrides go in legacy/css/legacy.css, which the build appends
 * after the app's own CSS.
 */

const CSS_DIR = dirname(fileURLToPath(import.meta.url));
const FLEX_GAP_DETECT = join(CSS_DIR, 'flex-gap-detect.js');

/**
 * Styles the app builds in JS, with syntax M63 lacks, rewritten in the source
 * as it is compiled. Each `from` must appear exactly once, or the build stops.
 */
const SOURCE_FIXES = [
  {
    // The theme picker writes channel variables, which the stylesheet now reads as
    // `r, g, b` (legacy/css/colors.ts); without this a picked theme breaks everywhere.
    file: /[\\/]packages[\\/]ui[\\/]src[\\/]utils[\\/]palette\.ts$/,
    from: 'return `${r} ${g} ${b}`;',
    to: 'return `${r}, ${g}, ${b}`;',
  },
  {
    // Hero dots fade between colours: space-separated rgb() came in Chrome 65.
    file: /[\\/]packages[\\/]web[\\/]src[\\/]components[\\/]media[\\/]hero\.tsx$/,
    from: '`rgb(255 255 255 / ${0.4 + 0.6 * lit})`',
    to: '`rgba(255, 255, 255, ${0.4 + 0.6 * lit})`',
  },
  {
    // Art-wash panel colours: :is() came in Chrome 88; every engine this build serves is Chromium.
    file: /[\\/]packages[\\/]web[\\/]src[\\/]lib[\\/]artwork[\\/]background\.ts$/,
    from: ':is(${PANELS})',
    to: ':-webkit-any(${PANELS})',
  },
];

function applySourceFix(code: string, fix: (typeof SOURCE_FIXES)[number]): string {
  if (code.split(fix.from).length !== 2)
    throw new Error(`legacy/css: ${fix.file} no longer holds ${fix.from} once; update SOURCE_FIXES`);
  return code.replace(fix.from, () => fix.to);
}

/** index.html's inline <style> blocks with the same stand-ins as the stylesheet. */
function lowerInlineStyles(html: string): string {
  return html.replace(
    /(<style[^>]*>)([\s\S]*?)(<\/style>)/gi,
    (_, open: string, css: string, close: string) => open + lowerStylesheet(css) + close
  );
}

/** sonner (the toasts) adds its stylesheet from JS, past the CSS pipeline. */
const SONNER_FILE = /[\\/]sonner[\\/]dist[\\/]index\.m?js$/;
const SONNER_CSS_CALL = '__insertCSS("';

/** sonner's built-in stylesheet, a string literal in its JS, with the same stand-ins. */
function lowerSonnerCss(code: string): string {
  const start = code.indexOf(SONNER_CSS_CALL);
  if (start === -1 || code.indexOf(SONNER_CSS_CALL, start + 1) !== -1)
    throw new Error('legacy/css: sonner no longer calls __insertCSS("...") once; update lowerSonnerCss');
  const open = start + SONNER_CSS_CALL.length - 1;
  let close = open + 1;
  while (close < code.length && code[close] !== '"') close += code[close] === '\\' ? 2 : 1;
  const css = JSON.parse(code.slice(open, close + 1)) as string;
  return code.slice(0, open) + JSON.stringify(lowerStylesheet(css)) + code.slice(close + 1);
}

function pluginLegacyCss(): RsbuildPlugin {
  return {
    name: 'legacy:css',
    setup(api) {
      // After the CSS minimizer (optimize-size), so it can't merge a stand-in away.
      api.processAssets({ stage: 'dev-tooling' }, ({ assets, compilation, sources }) => {
        for (const name of Object.keys(assets)) {
          if (!name.endsWith('.css')) continue;
          const css = compilation.getAsset(name)?.source.source().toString() ?? '';
          compilation.updateAsset(name, new sources.RawSource(lowerStylesheet(css)));
        }
      });
      api.modifyHTML((html) => lowerInlineStyles(html));
      for (const fix of SOURCE_FIXES) {
        api.transform({ test: fix.file, enforce: 'pre' }, ({ code }) => applySourceFix(code, fix));
      }
      api.transform({ test: SONNER_FILE, enforce: 'pre' }, ({ code }) => lowerSonnerCss(code));
      // Sets html.no-flex-gap before the page lays out (legacy/css/flex-gap.ts).
      api.modifyHTMLTags(({ headTags, bodyTags }) => {
        headTags.unshift({
          tag: 'script',
          children: readFileSync(FLEX_GAP_DETECT, 'utf8'),
        });
        return { headTags, bodyTags };
      });
    },
  };
}

const cssHooks: LegacyHooks = {
  config: {},
  plugins: [pluginLegacyCss()],
};

export default cssHooks;
