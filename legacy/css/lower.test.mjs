// Black-box tests for legacy/css/lower.ts (Chromium 56 + Chromium 63 CSS lowering).
// Run: node --test legacy/css/lower.test.mjs
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

// legacy/css/*.ts uses extensionless relative imports (resolved by rsbuild/jiti at build time);
// register a tiny ESM resolve hook so Node 24's native TypeScript runner imports lower.ts directly.
registerHooks({
  resolve(specifier, context, nextResolve) {
    try {
      return nextResolve(specifier, context);
    } catch (error) {
      if ((specifier.startsWith('./') || specifier.startsWith('../')) && context.parentURL) {
        const candidate = new URL(specifier + '.ts', context.parentURL);
        if (existsSync(fileURLToPath(candidate))) return nextResolve(candidate.href, context);
      }
      throw error;
    }
  },
});

const { lowerStylesheet } = await import('./lower.ts');
const { postcss } = await import('./postcss.ts');
const { parsesInM56, parsesInM63 } = await import('./selectors.ts');
const { LITE_CLASS, isReduceMedia } = await import('../lite/reduced-motion.ts');

/** Top-level comma split respecting (), [] and quotes. */
function splitSelectors(list) {
  const parts = [];
  let depth = 0;
  let quote = '';
  let start = 0;
  for (let i = 0; i < list.length; i++) {
    const ch = list[i];
    if (quote) {
      if (ch === '\\') i++;
      else if (ch === quote) quote = '';
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === '(' || ch === '[') {
      depth++;
    } else if (ch === ')' || ch === ']') {
      depth--;
    } else if (ch === ',' && depth === 0) {
      parts.push(list.slice(start, i).trim());
      start = i + 1;
    }
  }
  parts.push(list.slice(start).trim());
  return parts.filter(Boolean);
}

function insideSupportsNotGrid(node) {
  for (let p = node.parent; p; p = p.parent) {
    if (p.type === 'atrule' && p.name.toLowerCase() === 'supports' && /not\s*\(\s*display\s*:\s*grid\s*\)/i.test(p.params)) {
      return true;
    }
  }
  return false;
}

function insideMedia(node, pattern) {
  for (let p = node.parent; p; p = p.parent) {
    if (p.type === 'atrule' && p.name.toLowerCase() === 'media' && pattern.test(p.params)) {
      return true;
    }
  }
  return false;
}

function declMap(rule) {
  const entries = [];
  rule.walkDecls((d) => entries.push([d.prop.toLowerCase(), d.value.trim(), d.important]));
  return entries;
}

function declarationKey(rule) {
  return rule.nodes
    .filter((n) => n.type === 'decl')
    .map((d) => `${d.prop}:${d.value}${d.important ? '!important' : ''}`)
    .join(';');
}

function insideReduceMedia(node) {
  for (let p = node.parent; p; p = p.parent) {
    if (isReduceMedia(p)) return true;
  }
  return false;
}

// ---------------------------------------------------------------------------------------------
// 1. 4- and 8-digit hex colour lowering (#rgba / #rrggbbaa -> rgba(...) / transparent)

test('hex48: lowers #0000, #fff3, #2e548a80 and custom properties while preserving url() and 3/6-digit hex', () => {
  const input = [
    '.a { color: #0000; background: #fff3; border-color: #2e548a80; }',
    '.b { --tw-shadow: 0 0 #0000; }',
    '.c { background-image: url("data:image/svg+xml,%3Csvg fill=\'%231234\'%3E#1234%3C/svg%3E"); }',
    '.d { color: #fff; background: #112233; }',
  ].join('\n');

  const out = lowerStylesheet(input);
  const root = postcss.parse(out);
  const bySelector = new Map();
  root.walkRules((rule) => bySelector.set(rule.selector, declMap(rule)));

  const a = Object.fromEntries(bySelector.get('.a').map(([p, v]) => [p, v]));
  assert.doesNotMatch(a.color, /#0000\b/, '#0000 was not lowered');
  assert.ok(
    a.color === 'transparent' || /^rgba\(\s*0\s*,\s*0\s*,\s*0\s*,\s*0(?:\.0+)?\s*\)$/i.test(a.color),
    'unexpected #0000 lowering: ' + a.color
  );

  assert.doesNotMatch(a.background, /#fff3\b/i, '#fff3 was not lowered');
  const m3 = /^rgba\(\s*255\s*,\s*255\s*,\s*255\s*,\s*([\d.]+)\s*\)$/i.exec(a.background);
  assert.ok(m3 && Math.abs(Number(m3[1]) - 0.2) < 0.01, 'unexpected #fff3 lowering: ' + a.background);

  assert.doesNotMatch(a['border-color'], /#2e548a80\b/i, '#2e548a80 was not lowered');
  const m8 = /^rgba\(\s*46\s*,\s*84\s*,\s*138\s*,\s*([\d.]+)\s*\)$/i.exec(a['border-color']);
  assert.ok(m8 && Math.abs(Number(m8[1]) - 128 / 255) < 0.01, 'unexpected #2e548a80 lowering: ' + a['border-color']);

  const b = Object.fromEntries(bySelector.get('.b').map(([p, v]) => [p, v]));
  assert.doesNotMatch(b['--tw-shadow'], /#0000\b/, '4-digit hex inside custom property was not lowered');

  const c = Object.fromEntries(bySelector.get('.c').map(([p, v]) => [p, v]));
  assert.match(c['background-image'], /#1234/, 'url() payload must stay untouched');

  const d = Object.fromEntries(bySelector.get('.d').map(([p, v]) => [p, v]));
  assert.equal(d.color, '#fff');
  assert.equal(d.background, '#112233');
});

// ---------------------------------------------------------------------------------------------
// 2. Positive :focus-within lowering (separate native + [data-legacy-focus-within] rules)

test(':focus-within: emits separate [data-legacy-focus-within] and native :focus-within rules with zero mixed selector lists', () => {
  const input = [
    '.group\\/rail:focus-within .a { opacity: 1; }',
    '.group\\/volume:focus-within .w, .group\\/volume:hover .w { width: 6rem; }',
  ].join('\n');

  const out = lowerStylesheet(input);
  const root = postcss.parse(out);
  const rules = [];
  root.walkRules((rule) => rules.push(rule));

  // No rule anywhere may mix :focus-within with another selector in the same selector list.
  for (const rule of rules) {
    const parts = splitSelectors(rule.selector);
    if (parts.some((p) => /:focus-within\b/i.test(p))) {
      assert.equal(
        parts.length,
        1,
        'rule mixes :focus-within with other selectors (drops whole rule in M56): ' + rule.selector
      );
      assert.ok(
        !/\[data-legacy-focus-within\]/.test(rule.selector),
        'rule mixes :focus-within and [data-legacy-focus-within]: ' + rule.selector
      );
    }
  }

  const railRules = rules.filter((r) => r.selector.includes('.group\\/rail'));
  assert.ok(
    railRules.some((r) => r.selector.includes('[data-legacy-focus-within]') && !r.selector.includes(':focus-within')),
    'missing M56 [data-legacy-focus-within] rule for .group\\/rail'
  );
  assert.ok(
    railRules.some((r) => r.selector.includes(':focus-within') && !r.selector.includes('[data-legacy-focus-within]')),
    'missing native :focus-within rule for .group\\/rail (M63/Modern non-regression)'
  );

  const volRules = rules.filter((r) => r.selector.includes('.group\\/volume'));
  assert.ok(
    volRules.some(
      (r) =>
        splitSelectors(r.selector).some((s) => s.includes('[data-legacy-focus-within]')) &&
        !r.selector.includes(':focus-within')
    ),
    'missing M56 [data-legacy-focus-within] rule for shared .group\\/volume list'
  );
  assert.ok(
    volRules.some(
      (r) =>
        splitSelectors(r.selector).some((s) => s.includes(':hover')) && !r.selector.includes(':focus-within')
    ),
    'missing :hover rule split away from :focus-within for .group\\/volume'
  );
  assert.ok(
    volRules.some((r) => r.selector.trim() === '.group\\/volume:focus-within .w'),
    'missing isolated native :focus-within rule for .group\\/volume'
  );
});

// ---------------------------------------------------------------------------------------------
// 3. Hard Invariant #2: Negated :not(:focus-within) safety

test(':not(:focus-within) Hard Invariant #2: never emits an unscoped :not([data-legacy-focus-within]) rule', () => {
  const input = [
    '.x:not(:hover, :focus-within) { filter: blur(8px); }',
    '.y:not(:focus-within) { opacity: 0.5; }',
  ].join('\n');

  const out = lowerStylesheet(input);
  const root = postcss.parse(out);
  const rules = [];
  root.walkRules((rule) => rules.push(rule));

  for (const rule of rules) {
    for (const selector of splitSelectors(rule.selector)) {
      if (/:not\(\s*\[data-legacy-focus-within\]\s*\)/i.test(selector)) {
        assert.match(
          selector,
          /html\[data-legacy-no-focus-within\]/i,
          'unscoped :not([data-legacy-focus-within]) would falsely match on M63/Modern: ' + selector
        );
      }
      // Also make sure :focus-within is never left mixed with :hover in a multi-selector list.
      if (splitSelectors(rule.selector).length > 1) {
        assert.doesNotMatch(
          selector,
          /:focus-within\b/i,
          'multi-selector rule contains :focus-within: ' + rule.selector
        );
      }
    }
  }
});

// ---------------------------------------------------------------------------------------------
// 4. ::placeholder lowering

test('::placeholder: emits both native ::placeholder and ::-webkit-input-placeholder in separate rules', () => {
  const input = 'input::placeholder { color: #999; }';
  const out = lowerStylesheet(input);
  const root = postcss.parse(out);
  const rules = [];
  root.walkRules((rule) => rules.push(rule));

  const nativeRule = rules.find((r) => /input::placeholder\b/.test(r.selector));
  const webkitRule = rules.find((r) => /input::-webkit-input-placeholder\b/.test(r.selector));
  assert.ok(nativeRule, 'missing native input::placeholder rule');
  assert.ok(webkitRule, 'missing M56 input::-webkit-input-placeholder rule');
  assert.notEqual(nativeRule, webkitRule, '::placeholder and ::-webkit-input-placeholder must be in separate rules');
  assert.doesNotMatch(webkitRule.selector, /::placeholder\b/, 'webkit rule must not also contain ::placeholder');
  assert.doesNotMatch(
    nativeRule.selector,
    /::-webkit-input-placeholder\b/,
    'native rule must not share a list with ::-webkit-input-placeholder'
  );
});

// ---------------------------------------------------------------------------------------------
// 5. text-decoration-line lowering

test('text-decoration-line: emits text-decoration stand-in before text-decoration-line', () => {
  const input = [
    '.underline { text-decoration-line: underline; }',
    '.no-underline { text-decoration-line: none; }',
    '.line-through { text-decoration-line: line-through; }',
  ].join('\n');

  const out = lowerStylesheet(input);
  const root = postcss.parse(out);

  for (const [sel, expected] of [
    ['.underline', 'underline'],
    ['.no-underline', 'none'],
    ['.line-through', 'line-through'],
  ]) {
    let found = null;
    root.walkRules((rule) => {
      if (rule.selector === sel) found = declMap(rule);
    });
    assert.ok(found, 'missing rule ' + sel);
    const shorthandIdx = found.findIndex(([p, v]) => p === 'text-decoration' && v === expected);
    const lineIdx = found.findIndex(([p, v]) => p === 'text-decoration-line' && v === expected);
    assert.ok(shorthandIdx >= 0, `${sel}: missing text-decoration: ${expected}`);
    assert.ok(lineIdx >= 0, `${sel}: missing original text-decoration-line: ${expected}`);
    assert.ok(shorthandIdx < lineIdx, `${sel}: text-decoration must precede text-decoration-line`);
  }
});

// ---------------------------------------------------------------------------------------------
// 6. @supports not (display: grid) CSS Grid fallback

const GRID_INPUT = [
  '.grid { display: grid; }',
  '.inline-grid { display: inline-grid; }',
  '.gap-4 { gap: 1rem; }',
  '.gap-x-6 { column-gap: 1.5rem; }',
  '.gap-y-2 { row-gap: 0.5rem; }',
  '.grid-cols-2 { grid-template-columns: repeat(2, minmax(0, 1fr)); }',
  '@media (min-width: 768px) { .md\\:grid-cols-4 { grid-template-columns: repeat(4, minmax(0, 1fr)); } }',
  '.col-span-2 { grid-column: span 2 / span 2; }',
  '.grid-cols-\\[minmax\\(0\\,1fr\\)\\] { grid-template-columns: minmax(0, 1fr); }',
  '.grid-flow-col { grid-auto-flow: column; }',
  '.auto-cols-fr { grid-auto-columns: minmax(0, 1fr); }',
  '.place-items-center { place-items: center; }',
  '.place-content-center { place-content: center; }',
  '#splash { display: grid; place-items: center; }',
].join('\n');

test('CSS Grid fallback: every generated grid fallback rule lives strictly inside @supports not (display: grid)', () => {
  const out = lowerStylesheet(GRID_INPUT);
  const root = postcss.parse(out);

  const supportsRules = [];
  const outsideGridFallback = [];

  root.walkRules((rule) => {
    const inside = insideSupportsNotGrid(rule);
    if (inside) {
      supportsRules.push(rule);
      return;
    }
    const decls = declMap(rule);
    const hasFlex = decls.some(([p, v]) => p === 'display' && (v === 'flex' || v === 'inline-flex'));
    if (
      hasFlex &&
      /(\.grid\b|\.inline-grid\b|\.grid-cols-|\.grid-flow-col\b|#splash\b)/.test(rule.selector)
    ) {
      outsideGridFallback.push(rule.selector);
    }
  });

  assert.ok(supportsRules.length > 0, 'expected generated fallback rules inside @supports not (display: grid)');
  assert.deepEqual(outsideGridFallback, [], 'grid fallback rules leaked outside @supports not (display: grid)');
});

test('CSS Grid fallback: uniform grids, explicit width for Blink 56 aspect-ratio, ,0px var fallbacks, and responsive nth-child reset', () => {
  const out = lowerStylesheet(GRID_INPUT);
  const root = postcss.parse(out);

  const supportsRules = [];
  root.walkRules((rule) => {
    if (insideSupportsNotGrid(rule)) supportsRules.push(rule);
  });

  // .grid and .inline-grid become flex / inline-flex inside @supports not (display: grid).
  assert.ok(
    supportsRules.some(
      (r) =>
        splitSelectors(r.selector).includes('.grid') &&
        declMap(r).some(([p, v]) => p === 'display' && v === 'flex')
    ),
    'missing .grid { display: flex } fallback'
  );
  assert.ok(
    supportsRules.some(
      (r) =>
        splitSelectors(r.selector).includes('.inline-grid') &&
        declMap(r).some(([p, v]) => p === 'display' && v === 'inline-flex')
    ),
    'missing .inline-grid { display: inline-flex } fallback'
  );

  // .grid-cols-2 children MUST have an explicit `width:` declaration (not only flex-basis)
  // so Blink 56's aspect-ratio padding-top percentage resolves accurately.
  const cols2ChildRules = supportsRules.filter(
    (r) => r.selector.includes('.grid-cols-2') && r.selector.includes('>')
  );
  assert.ok(cols2ChildRules.length > 0, 'missing .grid-cols-2 > * fallback rules');
  assert.ok(
    cols2ChildRules.some((r) => declMap(r).some(([p, v]) => p === 'width' && /calc\(/i.test(v))),
    '.grid-cols-2 > * must set explicit width: calc(...) for Blink 56 aspect-ratio compatibility'
  );

  // EVERY calc(...) referencing --legacy-column-gap or --legacy-row-gap MUST carry `, 0px` fallback.
  let sawGapCalc = false;
  for (const rule of supportsRules) {
    for (const [, value] of declMap(rule)) {
      if (/calc\(/i.test(value) && /--legacy-(?:column|row)-gap/.test(value)) {
        sawGapCalc = true;
        for (const m of value.matchAll(/var\(\s*(--legacy-(?:column|row)-gap)\s*([^)]*)\)/g)) {
          assert.match(
            m[2],
            /^,\s*0(?:px)?\s*$/,
            `calc() gap variable missing ", 0px" fallback in "${rule.selector}": ${value}`
          );
        }
      }
    }
  }
  assert.ok(sawGapCalc, 'expected at least one calc() using var(--legacy-column-gap, 0px)');

  // Responsive md:grid-cols-4 MUST reset margin-right on `> *` BEFORE `:nth-child(4n) { margin-right: 0 }`.
  const mdCols4 = supportsRules.filter(
    (r) => insideMedia(r, /min-width\s*:\s*768px/) && r.selector.includes('md\\:grid-cols-4')
  );
  assert.ok(mdCols4.length > 0, 'missing @media (min-width: 768px) .md\\:grid-cols-4 fallback');
  const resetIdx = mdCols4.findIndex(
    (r) =>
      !r.selector.includes(':nth-child') &&
      declMap(r).some(([p, v]) => p === 'margin-right' && /--legacy-column-gap/.test(v))
  );
  const nth4Idx = mdCols4.findIndex(
    (r) =>
      /:nth-child\(\s*4n\s*\)/.test(r.selector) &&
      declMap(r).some(([p, v]) => p === 'margin-right' && /^0(?:px)?$/.test(v))
  );
  assert.ok(resetIdx >= 0, 'md:grid-cols-4 must reset margin-right on > * before :nth-child(4n)');
  assert.ok(nth4Idx >= 0, 'md:grid-cols-4 must zero margin-right on :nth-child(4n)');
  assert.ok(resetIdx < nth4Idx, 'md:grid-cols-4 > * margin-right reset must precede :nth-child(4n)');

  // Verify remaining grid utility & #splash fallbacks exist inside @supports not (display: grid).
  for (const token of [
    '.col-span-2',
    '.grid-cols-\\[minmax\\(0\\,1fr\\)\\]',
    '.grid-flow-col',
    '.auto-cols-fr',
    '.place-items-center',
    '.place-content-center',
    '#splash',
  ]) {
    assert.ok(
      supportsRules.some((r) => r.selector.includes(token)),
      'missing @supports not (display: grid) fallback for ' + token
    );
  }
});

test('CSS Grid fallback cascade order: hand-written @supports overrides at end of CSS appear AFTER generated utility fallbacks', () => {
  const handWritten = [
    '@supports not (display: grid) {',
    '  [data-ui="episode-list-item"] { display: block; }',
    '  .grid-cols-\\[240px\\,1fr\\] { display: flex; }',
    '}',
  ].join('\n');

  const out = lowerStylesheet(GRID_INPUT + '\n' + handWritten);
  const root = postcss.parse(out);

  const ordered = [];
  root.walkRules((rule) => {
    if (insideSupportsNotGrid(rule)) ordered.push(rule.selector);
  });

  const lastUtilityIdx = ordered.reduce(
    (max, sel, i) => (sel.includes('.grid-cols-2') || sel.includes('.md\\:grid-cols-4') ? i : max),
    -1
  );
  const episodeIdx = ordered.findIndex((sel) => sel.includes('[data-ui="episode-list-item"]'));
  const settingsIdx = ordered.findIndex((sel) => sel.includes('.grid-cols-\\[240px\\,1fr\\]'));

  assert.ok(lastUtilityIdx >= 0, 'generated utility grid fallbacks missing');
  assert.ok(episodeIdx > lastUtilityIdx, 'hand-written [data-ui="episode-list-item"] must come AFTER generated utilities');
  assert.ok(settingsIdx > lastUtilityIdx, 'hand-written .grid-cols-[240px,1fr] must come AFTER generated utilities');
});

test('CSS Grid fallback: handles LightningCSS-expanded place-content/place-items/place-self longhands', () => {
  const expanded = [
    '.grid { display: grid; }',
    '.place-content-center { align-content: center; justify-content: center; }',
    '.place-items-center { align-items: center; justify-items: center; }',
    '.place-items-start { align-items: start; justify-items: start; }',
    '.place-items-end { align-items: end; justify-items: end; }',
    '.place-self-center { align-self: center; justify-self: center; }',
    '@media (min-width: 640px) { .sm\\:place-self-start { align-self: start; justify-self: start; } }',
    '#splash { display: grid; align-items: center; justify-items: center; }',
  ].join('\n');

  const out = lowerStylesheet(expanded);
  const root = postcss.parse(out);
  const supportsRules = [];
  root.walkRules((rule) => {
    if (insideSupportsNotGrid(rule)) supportsRules.push(rule);
  });

  // .place-content-center must set align-items: center AND reset .grid:not([class*="grid-cols-"]).place-content-center > *
  assert.ok(
    supportsRules.some(
      (r) =>
        splitSelectors(r.selector).includes('.place-content-center') &&
        declMap(r).some(([p, v]) => p === 'align-items' && v === 'center') &&
        declMap(r).some(([p, v]) => p === 'justify-content' && v === 'center')
    ),
    'expanded .place-content-center missing align-items/justify-content: center'
  );
  assert.ok(
    supportsRules.some(
      (r) =>
        r.selector.includes('.grid:not([class*="grid-cols-"]).place-content-center > *') &&
        declMap(r).some(([p, v]) => p === 'width' && v === 'auto') &&
        declMap(r).some(([p, v]) => p === 'margin-bottom' && v === '0')
    ),
    'expanded .place-content-center missing .grid:not([class*="grid-cols-"]).place-content-center > * child reset'
  );

  // .place-items-center must emit .grid:not([class*="grid-cols-"]).place-items-center > * child reset too
  assert.ok(
    supportsRules.some(
      (r) =>
        r.selector.includes('.grid:not([class*="grid-cols-"]).place-items-center > *') &&
        declMap(r).some(([p, v]) => p === 'width' && v === 'auto') &&
        declMap(r).some(([p, v]) => p === 'margin-bottom' && v === '0')
    ),
    'expanded .place-items-center missing .grid:not([class*="grid-cols-"]).place-items-center > * child reset'
  );

  // .place-items-start / .place-items-end must emit flex-start / flex-end (M56 rejects bare start/end)
  assert.ok(
    supportsRules.some(
      (r) =>
        splitSelectors(r.selector).includes('.place-items-start') &&
        declMap(r).some(([p, v]) => p === 'align-items' && v === 'flex-start') &&
        declMap(r).some(([p, v]) => p === 'justify-content' && v === 'flex-start')
    ),
    'expanded .place-items-start missing align-items/justify-content: flex-start'
  );
  assert.ok(
    supportsRules.some(
      (r) =>
        splitSelectors(r.selector).includes('.place-items-end') &&
        declMap(r).some(([p, v]) => p === 'align-items' && v === 'flex-end') &&
        declMap(r).some(([p, v]) => p === 'justify-content' && v === 'flex-end')
    ),
    'expanded .place-items-end missing align-items/justify-content: flex-end'
  );

  // .place-self-center and .sm:place-self-start
  assert.ok(
    supportsRules.some(
      (r) =>
        splitSelectors(r.selector).includes('.place-self-center') &&
        declMap(r).some(([p, v]) => p === 'align-self' && v === 'center') &&
        declMap(r).some(([p, v]) => p === 'margin-left' && v === 'auto')
    ),
    'expanded .place-self-center missing align-self: center + auto margins'
  );
  assert.ok(
    supportsRules.some(
      (r) =>
        insideMedia(r, /min-width\s*:\s*640px/) &&
        r.selector.includes('.sm\\:place-self-start') &&
        declMap(r).some(([p, v]) => p === 'align-self' && v === 'flex-start') &&
        declMap(r).some(([p, v]) => p === 'margin-left' && v === '0')
    ),
    'expanded .sm:place-self-start missing align-self: flex-start + margin reset'
  );

  // #splash with expanded align-items + justify-items must still stay centered without > * width: 100%
  assert.ok(
    supportsRules.some(
      (r) =>
        splitSelectors(r.selector).includes('#splash') &&
        declMap(r).some(([p, v]) => p === 'display' && v === 'flex') &&
        declMap(r).some(([p, v]) => p === 'align-items' && v === 'center') &&
        declMap(r).some(([p, v]) => p === 'justify-content' && v === 'center')
    ),
    'expanded #splash missing centered flex fallback'
  );
  assert.ok(
    !supportsRules.some((r) => r.selector.includes('#splash > *')),
    'expanded #splash must not emit #splash > * width: 100%'
  );
});

// ---------------------------------------------------------------------------------------------
// 7. check-lite.mjs invariant: reduced-motion rule and html.legacy-lite copy match after lowering

test('check-lite invariant: @media (prefers-reduced-motion: reduce) with #fff3 lowers identically in both original and html.legacy-lite copy', () => {
  const input = '@media (prefers-reduced-motion: reduce) { .a { background: #fff3; } }';
  const out = lowerStylesheet(input);
  assert.doesNotMatch(out, /#fff3\b/i, '#fff3 must be lowered in both original and lite copy');

  const root = postcss.parse(out);
  const reduceKeys = [];
  const liteKeys = [];
  root.walkRules((rule) => {
    if (insideReduceMedia(rule)) reduceKeys.push(declarationKey(rule));
    else if (rule.selectors.some((s) => s.includes(`.${LITE_CLASS}`))) liteKeys.push(declarationKey(rule));
  });

  assert.equal(reduceKeys.length, 1);
  assert.equal(liteKeys.length, 1);
  assert.equal(liteKeys[0], reduceKeys[0], 'declarationKey must match between @media reduce and html.legacy-lite copy');
});

// ---------------------------------------------------------------------------------------------
// 8. Review-fix edge cases: grid.ts, values.ts, selectors.ts, css-text.ts, legacy.css

test('grid.ts: explicit non-grid display (display: flex + align-content/justify-content: center) never gets grid fallbacks', () => {
  const input = [
    '.grid { display: grid; }',
    '.toolbar[data-centered] { display: flex; align-content: center; justify-content: center; }',
    '.inline-bar { display: inline-flex; align-items: center; justify-items: center; }',
  ].join('\n');

  const out = lowerStylesheet(input);
  const root = postcss.parse(out);
  const supportsRules = [];
  root.walkRules((rule) => {
    if (insideSupportsNotGrid(rule)) supportsRules.push(rule);
  });

  assert.equal(
    supportsRules.some((r) => r.selector.includes('.toolbar')),
    false,
    'display: flex rule must not receive grid container or child fallbacks'
  );
  assert.equal(
    supportsRules.some((r) => r.selector.includes('.inline-bar')),
    false,
    'display: inline-flex rule must not receive grid fallbacks'
  );
});

test('grid.ts: .grid sets flex-direction: row, resets inherited gap vars on gapless grids, and preserves .grid.gap-4', () => {
  const input = [
    '.grid { display: grid; }',
    '.gap-4 { gap: 1rem; }',
    '@media (min-width: 1280px) { .xl\\:grid { display: grid; } }',
  ].join('\n');

  const out = lowerStylesheet(input);
  const root = postcss.parse(out);
  const supportsRules = [];
  root.walkRules((rule) => {
    if (insideSupportsNotGrid(rule)) supportsRules.push(rule);
  });

  // First rule inside @supports not (display: grid) resets --legacy-*-gap on gapless grids.
  assert.ok(supportsRules.length > 0);
  const firstSels = splitSelectors(supportsRules[0].selector);
  assert.ok(firstSels.includes('.grid:not([class*="gap-"]) > *'), 'missing .grid gapless reset');
  assert.ok(firstSels.includes('.inline-grid:not([class*="gap-"]) > *'), 'missing .inline-grid gapless reset');
  const firstDecls = Object.fromEntries(declMap(supportsRules[0]).map(([p, v]) => [p, v]));
  assert.equal(firstDecls['--legacy-row-gap'], '0px');
  assert.equal(firstDecls['--legacy-column-gap'], '0px');

  // .grid and responsive .xl:grid set flex-direction: row to reset responsive flex-col xl:grid.
  for (const sel of ['.grid', '.xl\\:grid']) {
    const rule = supportsRules.find(
      (r) => splitSelectors(r.selector).includes(sel) && declMap(r).some(([p, v]) => p === 'display' && v === 'flex')
    );
    assert.ok(rule, 'missing flex fallback for ' + sel);
    assert.ok(
      declMap(rule).some(([p, v]) => p === 'flex-direction' && v === 'row'),
      sel + ' fallback must reset flex-direction: row'
    );
  }

  // .grid.gap-4 > * still gets flex-gap variables (not matched by :not([class*="gap-"])).
  let hasGap4Var = false;
  root.walkRules((rule) => {
    if (rule.selector.includes('.gap-4>*') && declMap(rule).some(([p, v]) => p === '--legacy-row-gap' && v === '1rem')) {
      hasGap4Var = true;
    }
  });
  assert.ok(hasGap4Var, '.gap-4>* flex-gap variable rule must remain intact');
});

test('grid.ts: combined display: grid + cols + place-items: center keeps columns, and grid-cols-2 is not clobbered by place-items-center', () => {
  const input = [
    '.grid { display: grid; }',
    '.grid-cols-2 { grid-template-columns: repeat(2, minmax(0, 1fr)); }',
    '.place-items-center { place-items: center; }',
    '.combo { display: grid; grid-template-columns: repeat(2, 1fr); place-items: center; }',
  ].join('\n');

  const out = lowerStylesheet(input);
  const root = postcss.parse(out);
  const supportsRules = [];
  root.walkRules((rule) => {
    if (insideSupportsNotGrid(rule)) supportsRules.push(rule);
  });

  // Utility place-items-center child reset excludes [class*="grid-cols-"] so grid-cols-2 is not clobbered.
  assert.ok(
    supportsRules.some((r) => r.selector === '.grid:not([class*="grid-cols-"]).place-items-center > *'),
    'place-items-center child reset must exclude grid-cols-* containers'
  );
  assert.equal(
    supportsRules.some((r) => r.selector === '.grid.place-items-center > *'),
    false,
    'unscoped .grid.place-items-center > * must not be emitted'
  );

  // Combined rule with grid-template-columns + place-items: center does not early-return:
  // emits column sizing AND container alignment without width: auto child clobber.
  const comboColRule = supportsRules.find(
    (r) => r.selector.includes('.combo.combo > *') && declMap(r).some(([p, v]) => p === 'width' && /calc\(/i.test(v))
  );
  assert.ok(comboColRule, '.combo must still emit 2-column width fallback');
  assert.ok(
    supportsRules.some(
      (r) =>
        splitSelectors(r.selector).includes('.combo') &&
        declMap(r).some(([p, v]) => p === 'align-items' && v === 'center')
    ),
    '.combo must still emit center alignment'
  );
  assert.equal(
    supportsRules.some(
      (r) => r.selector === '.combo > *' && declMap(r).some(([p, v]) => p === 'width' && v === 'auto')
    ),
    false,
    '.combo must not clobber column widths with width: auto'
  );
});

test('grid.ts: base col-span-full / col-span-2 appear AFTER responsive md:grid-cols-4 rules', () => {
  const input = [
    '.grid { display: grid; }',
    '.grid-cols-2 { grid-template-columns: repeat(2, minmax(0, 1fr)); }',
    '.col-span-full { grid-column: 1 / -1; }',
    '@media (min-width: 768px) { .md\\:grid-cols-4 { grid-template-columns: repeat(4, minmax(0, 1fr)); } .md\\:col-span-2 { grid-column: span 2 / span 2; } }',
  ].join('\n');

  const out = lowerStylesheet(input);
  const root = postcss.parse(out);
  const ordered = [];
  root.walkRules((rule) => {
    if (insideSupportsNotGrid(rule)) ordered.push(rule);
  });

  const mdColsIdx = ordered.findIndex((r) => r.selector.includes('.md\\:grid-cols-4'));
  const colFullIdx = ordered.findIndex((r) => r.selector.includes('.col-span-full'));
  const mdSpanIdx = ordered.findIndex((r) => r.selector.includes('.md\\:col-span-2'));

  assert.ok(mdColsIdx >= 0 && colFullIdx >= 0 && mdSpanIdx >= 0);
  assert.ok(colFullIdx > mdColsIdx, 'base .col-span-full must appear AFTER responsive .md:grid-cols-4');
  assert.ok(mdSpanIdx > colFullIdx, 'responsive .md:col-span-2 must appear AFTER base .col-span-full');
  assert.ok(insideMedia(ordered[mdSpanIdx], /min-width\s*:\s*768px/), '.md:col-span-2 must stay inside @media');
});

test('selectors.ts: :root:not(:focus-within) scopes on :root directly and parsesInM63 differs from parsesInM56', () => {
  const input = ':root:not(:focus-within) .hint { opacity: 0.4; }';
  const out = lowerStylesheet(input);
  const root = postcss.parse(out);
  const selectors = [];
  root.walkRules((r) => selectors.push(r.selector));

  assert.ok(
    selectors.some((s) => s === ':root[data-legacy-no-focus-within]:not([data-legacy-focus-within]) .hint'),
    'expected :root[data-legacy-no-focus-within]:not([data-legacy-focus-within]) .hint, got: ' + selectors.join(' | ')
  );
  assert.equal(
    selectors.some((s) => /html\[data-legacy-no-focus-within\]\s+:root/i.test(s)),
    false,
    'must never emit impossible descendant selector html[...] :root'
  );

  // M56 rejects :focus-within and ::placeholder; M63 accepts both while still rejecting M86+ pseudos.
  assert.equal(parsesInM56('.a:focus-within'), false);
  assert.equal(parsesInM63('.a:focus-within'), true);
  assert.equal(parsesInM56('.a:not(:focus-within)'), false);
  assert.equal(parsesInM63('.a:not(:focus-within)'), true);
  assert.equal(parsesInM56('input::placeholder'), false);
  assert.equal(parsesInM63('input::placeholder'), true);
  assert.equal(parsesInM63('.a:focus-visible'), false);
  assert.equal(parsesInM63('.a:has(.b)'), false);
});

test('values.ts: text-decoration-line rejects invalid "none underline" and accepts valid combinations', () => {
  const input = [
    '.bad { text-decoration-line: none underline; }',
    '.good { text-decoration-line: underline line-through; }',
  ].join('\n');

  const out = lowerStylesheet(input);
  const root = postcss.parse(out);
  const rules = new Map();
  root.walkRules((r) => rules.set(r.selector, declMap(r)));

  const bad = rules.get('.bad');
  assert.equal(
    bad.some(([p]) => p === 'text-decoration'),
    false,
    'invalid "none underline" must not emit text-decoration stand-in'
  );
  const good = rules.get('.good');
  assert.ok(
    good.some(([p, v]) => p === 'text-decoration' && v === 'underline line-through'),
    'valid "underline line-through" must emit text-decoration stand-in'
  );
});

test('css-text.ts / colors.ts: unquoted url(don\'t.png) does not swallow subsequent hex48 or rgb() lowering', () => {
  const input =
    ".bg { background-image: url(don't.png), linear-gradient(#11223344, #0000); background-color: rgb(1 2 3 / 50%); }";
  const out = lowerStylesheet(input);
  const root = postcss.parse(out);
  let decls;
  root.walkRules((r) => {
    decls = Object.fromEntries(declMap(r).map(([p, v]) => [p, v]));
  });

  assert.match(decls['background-image'], /url\(don't\.png\)/, "unquoted url(don't.png) must stay intact");
  assert.doesNotMatch(decls['background-image'], /#11223344/i, '#11223344 after unquoted url() must be lowered');
  assert.doesNotMatch(decls['background-image'], /#0000\b/, '#0000 after unquoted url() must be lowered');
  assert.match(decls['background-image'], /rgba\(17,\s*34,\s*51,\s*0\.2667\)/);
  assert.match(decls['background-image'], /transparent/);
  assert.equal(decls['background-color'], 'rgba(1, 2, 3, 0.5)');
});

test('legacy.css: TopTabs wings keep intrinsic width with abspos center tabs, and episode mobile 40% rules are scoped to max-width: 639.98px', () => {
  const css = readFileSync(new URL('./legacy.css', import.meta.url), 'utf8');
  const root = postcss.parse(css);

  // TopTabs: wings must not flex-grow (flex: 0 0 auto), pages centered via position: absolute + left: 50% + translateX(-50%).
  let foundPagesCenter = false;
  root.walkRules((rule) => {
    if (!rule.selector.includes('1fr_auto_1fr')) return;
    const decls = Object.fromEntries(declMap(rule).map(([p, v]) => [p, v]));
    if (rule.selector.includes('top-tabs-pages')) {
      foundPagesCenter = true;
      assert.equal(decls.position, 'absolute');
      assert.equal(decls.left, '50%');
      assert.equal(decls.transform, 'translateX(-50%)');
    } else if (rule.selector.includes('>')) {
      assert.equal(decls.flex, '0 0 auto', 'TopTabs wings must stay intrinsic width, not flex: 1: ' + rule.selector);
    }
  });
  assert.ok(foundPagesCenter, 'missing centered top-tabs-pages rule in legacy.css');

  // EpisodeListItem: mobile 40% width/margin rules must live inside @media (max-width: 639.98px).
  let sawMobile40 = false;
  root.walkRules((rule) => {
    if (!rule.selector.includes('episode-list-item')) return;
    const decls = declMap(rule);
    if (decls.some(([, v]) => v.includes('40%'))) {
      sawMobile40 = true;
      assert.ok(
        insideMedia(rule, /max-width\s*:\s*639\.98px/),
        'mobile 40% episode-list-item rule must be inside @media (max-width: 639.98px): ' + rule.selector
      );
    }
  });
  assert.ok(sawMobile40, 'expected mobile 40% episode-list-item rules inside max-width: 639.98px');
});
