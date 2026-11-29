// Tests for legacy/lite/reduced-motion.ts. Run: node --test legacy/lite/
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { copyReducedMotionText, liteSelectors } from './reduced-motion.ts';

function copied(css) {
  return copyReducedMotionText(css);
}

test('copies a plain block next to the original, original kept', () => {
  const { css, count } = copied('@media (prefers-reduced-motion:reduce){.a{animation:none}}');
  assert.equal(
    css,
    '@media (prefers-reduced-motion:reduce){.a{animation:none}}html.legacy-lite .a,.a.legacy-lite{animation:none}'
  );
  assert.deepEqual(count, { blocks: 1, copied: 1, skipped: 0 });
});

test('bare (prefers-reduced-motion) counts as reduce, no-preference does not', () => {
  const { css, count } = copied(
    '@media (prefers-reduced-motion){a{transition:none}}@media (prefers-reduced-motion: no-preference){b{animation:x}}'
  );
  assert.match(css, /}html\.legacy-lite a\{transition:none}@media \(prefers-reduced-motion: no-preference\)\{b\{animation:x}}$/);
  assert.equal(count.copied, 1);
});

test('keeps an outer @supports and the rest of an and-query', () => {
  const { css } = copied(
    '@supports (x:y){@media screen and (prefers-reduced-motion: reduce) and (min-width:10px){[data-peek]{transform:none!important}}}'
  );
  assert.equal(
    css,
    '@supports (x:y){@media screen and (prefers-reduced-motion: reduce) and (min-width:10px){[data-peek]{transform:none!important}}' +
      '@media screen and (min-width:10px){html.legacy-lite [data-peek],[data-peek].legacy-lite{transform:none!important}}}'
  );
});

test('query lists: only reduce queries kept, a bare reduce query drops the wrapper', () => {
  assert.match(
    copied('@media print, (prefers-reduced-motion:reduce) and (orientation:landscape){.a{x:y}}').css,
    /}@media \(orientation:landscape\)\{html\.legacy-lite \.a,\.a\.legacy-lite\{x:y}}$/
  );
  assert.match(
    copied('@media (prefers-reduced-motion:reduce) and (min-width:1px), (prefers-reduced-motion:reduce){.a{x:y}}').css,
    /}html\.legacy-lite \.a,\.a\.legacy-lite\{x:y}$/
  );
});

test('negated or or-combined queries are left alone (not taken for reduce blocks)', () => {
  const negated = copied('@media not all and (prefers-reduced-motion:reduce){.a{x:y}}');
  assert.equal(negated.css, '@media not all and (prefers-reduced-motion:reduce){.a{x:y}}');
  assert.deepEqual(negated.count, { blocks: 0, copied: 0, skipped: 0 });
  const or = copied('@media ((prefers-reduced-motion:reduce) or (x)){.a{x:y}}');
  assert.equal(or.count.copied, 0);
});

test('nested reduce queries inside a block are taken apart too', () => {
  const { css, count } = copied(
    '@media (prefers-reduced-motion:reduce){@media (min-width:5px){@media (prefers-reduced-motion){.b{x:y}}}}'
  );
  assert.match(css, /}}}@media \(min-width:5px\)\{html\.legacy-lite \.b,\.b\.legacy-lite\{x:y}}$/);
  assert.deepEqual(count, { blocks: 1, copied: 1, skipped: 0 });
});

test('@keyframes and @font-face stay out of the copy (they would apply everywhere)', () => {
  const { css, count } = copied(
    '@media (prefers-reduced-motion:reduce){@keyframes k{to{opacity:0}}@font-face{font-family:f}.a{x:y}}'
  );
  assert.match(css, /}}html\.legacy-lite \.a,\.a\.legacy-lite\{x:y}$/);
  assert.equal(css.match(/@keyframes/g).length, 1);
  assert.deepEqual(count, { blocks: 1, copied: 1, skipped: 2 });
});

test('selector lists split correctly around commas in :not(), attributes and escapes', () => {
  const { css } = copied(
    "@media (prefers-reduced-motion:reduce){.x\\,y,:not(.a,.b) i,[data-x='a,b']{x:y}}"
  );
  assert.match(
    css,
    /}html\.legacy-lite \.x\\,y,\.x\\,y\.legacy-lite,html\.legacy-lite :not\(\.a,\.b\) i,:not\(\.a,\.b\)\.legacy-lite i,html\.legacy-lite \[data-x='a,b'\],\[data-x='a,b'\]\.legacy-lite\{x:y}$/
  );
});

test('lite selectors: root compounds, type selectors, pseudo-elements, escapes', () => {
  assert.deepEqual(liteSelectors(':root[data-sliding-open]::view-transition-old(root)'), [
    ':root[data-sliding-open].legacy-lite::view-transition-old(root)',
  ]);
  assert.deepEqual(liteSelectors('html:not(.playing) .a'), ['html:not(.playing).legacy-lite .a']);
  assert.deepEqual(liteSelectors('#splash[data-ending] .splash-logo'), [
    'html.legacy-lite #splash[data-ending] .splash-logo',
    '#splash[data-ending].legacy-lite .splash-logo',
  ]);
  assert.deepEqual(liteSelectors('div > a'), ['html.legacy-lite div > a']);
  assert.deepEqual(liteSelectors('[data-tv] .motion-reduce\\:\\[\\[data-tv\\]_\\&\\]\\:x:focus-visible'), [
    'html.legacy-lite [data-tv] .motion-reduce\\:\\[\\[data-tv\\]_\\&\\]\\:x:focus-visible',
    '[data-tv].legacy-lite .motion-reduce\\:\\[\\[data-tv\\]_\\&\\]\\:x:focus-visible',
  ]);
  assert.deepEqual(liteSelectors('.\\31 0 b'), ['html.legacy-lite .\\31 0 b', '.\\31 0.legacy-lite b']);
  assert.deepEqual(liteSelectors('::selection'), ['html.legacy-lite ::selection', '.legacy-lite::selection']);
  assert.deepEqual(liteSelectors('a:hover::before'), ['html.legacy-lite a:hover::before']);
  assert.deepEqual(liteSelectors('[data-x]:before'), ['html.legacy-lite [data-x]:before', '[data-x].legacy-lite:before']);
  assert.deepEqual(liteSelectors(':where(:root:not([data-tv])) :-webkit-any(a,b)'), [
    'html.legacy-lite :where(:root:not([data-tv])) :-webkit-any(a,b)',
    ':where(:root:not([data-tv])).legacy-lite :-webkit-any(a,b)',
  ]);
});

test('stylesheet without reduce blocks is unchanged', () => {
  const input = '.a{x:y}@media (min-width:1px){.b{x:y}}';
  const { css, count } = copied(input);
  assert.equal(css, input);
  assert.deepEqual(count, { blocks: 0, copied: 0, skipped: 0 });
});

test('running it on its own output copies nothing new from the copies', () => {
  const once = copied('@media (prefers-reduced-motion:reduce){.a{x:y}}').css;
  // A second run copies the original block again (the step is meant to run once),
  // but never treats the copy as a reduce block.
  assert.equal(copied(once).count.blocks, 1);
});
