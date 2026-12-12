// Unit tests for legacy/harness/scan.mjs and legacy/tests/static-check.mjs M56 static gates.
// Run: node --test legacy/harness/scan.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parse } from 'acorn';
import { SYNTAX_CHECKS, hasTrailingComma } from './scan.mjs';
import { scanCssText, scanJsText } from '../tests/static-check.mjs';

function walk(node, visit) {
  if (!node || typeof node.type !== 'string') return;
  visit(node);
  for (const key of Object.keys(node)) {
    const val = node[key];
    if (Array.isArray(val)) val.forEach((child) => walk(child, visit));
    else walk(val, visit);
  }
}

const [, trailingCommaCheck] = SYNTAX_CHECKS.find(([label]) => label.includes('trailing comma'));

function countScanTrailingCommas(code) {
  const tree = parse(code, { ecmaVersion: 'latest', sourceType: 'script' });
  let total = 0;
  walk(tree, (node) => {
    if (trailingCommaCheck(node, code)) total++;
  });
  return total;
}

test('scan.mjs & static-check.mjs: trailing-comma check catches parenthesized last args/params and ignores clean calls', () => {
  for (const bad of [
    'foo((1),);',
    'foo(((1)), /* comment */ );',
    'foo((1), // )\n );',
    'foo(a, (b, c),);',
    'new Foo((1),);',
    'function f(a = (1),) { return a; }',
    'function f(a = (1, 2),) { return a; }',
    'var f = (a,) => (a);',
    'var f = (a = (1),) => ({ x: 1 });',
  ]) {
    assert.ok(countScanTrailingCommas(bad) > 0, 'scan.mjs missed trailing comma: ' + bad);
    assert.ok(scanJsText(bad).trailingComma > 0, 'static-check.mjs missed trailing comma: ' + bad);
  }

  for (const good of [
    'foo((1));',
    'foo(1 /* , */ );',
    'foo(a, (b, c));',
    'new Foo((1));',
    'function f(a = (1)) { return a; }',
    'function f(a = (1, 2)) { return a; }',
    'var f = (a) => (a);',
    'var f = a => (a);',
    'var arr = [1, 2,]; var obj = { a: 1, };',
  ]) {
    assert.equal(countScanTrailingCommas(good), 0, 'scan.mjs false positive: ' + good);
    assert.equal(scanJsText(good).trailingComma, 0, 'static-check.mjs false positive: ' + good);
  }

  assert.equal(hasTrailingComma('),)'), true);
  assert.equal(hasTrailingComma('))'), false);
});

test('static-check.mjs: classic app script check rejects ES module import/export syntax', () => {
  const moduleCode = "import x from './x.js'; export function f() { return x; }";
  const res = scanJsText(moduleCode);
  assert.equal(res.parse, 1, 'ES module syntax must fail classic ES2017 script parse check');
  assert.equal(res.unreadable, 0, 'valid ES module should still parse diagnostically');

  const classicCode = 'var x = 1; function f(a) { return a + x; }';
  const clean = scanJsText(classicCode);
  assert.equal(clean.parse, 0);
  assert.equal(clean.unreadable, 0);
  assert.equal(clean.trailingComma, 0);
});

test('static-check.mjs CSS Hard Invariant #2: flags unscoped :not([data-legacy-focus-within]) and accepts html/:root scoping', () => {
  const bad = '.card:not([data-legacy-focus-within]) { opacity: 0.5; }';
  assert.equal(scanCssText(bad).unscopedFocusWithin, 1);

  const badLookalike = '.not-html[data-legacy-no-focus-within] .card:not([data-legacy-focus-within]) { opacity: 0.5; }';
  assert.equal(scanCssText(badLookalike).unscopedFocusWithin, 1);

  const good = [
    'html[data-legacy-no-focus-within] .card:not([data-legacy-focus-within]) { opacity: 0.5; }',
    ':root[data-legacy-no-focus-within]:not([data-legacy-focus-within]) .hint { opacity: 0.4; }',
    '.card:not(:focus-within) { opacity: 0.5; }',
  ].join('\n');
  assert.equal(scanCssText(good).unscopedFocusWithin, 0);
});

test('static-check.mjs CSS ::placeholder: checks per-rule companion match rather than file-wide counts', () => {
  // Unrelated webkit rule in same file MUST NOT mask an uncovered ::placeholder rule!
  const mismatched = [
    'input::placeholder { color: #999; }',
    'textarea::-webkit-input-placeholder { color: #666; }',
  ].join('\n');
  assert.equal(scanCssText(mismatched).placeholder, 1, 'unrelated webkit rule must not cover input::placeholder');

  // Wrong @media context MUST NOT satisfy companion check!
  const wrongMedia = [
    'input::-webkit-input-placeholder { color: #999; }',
    '@media (min-width: 640px) { input::placeholder { color: #999; } }',
  ].join('\n');
  assert.equal(scanCssText(wrongMedia).placeholder, 1, 'top-level webkit rule must not cover @media ::placeholder');

  // Mixed selector list MUST fail!
  const mixed = 'input::placeholder, .other { color: #999; }';
  assert.equal(scanCssText(mixed).placeholder, 1);

  // Exact matching single-selector companions in the same context pass cleanly!
  const matched = [
    'input::-webkit-input-placeholder { color: #999; }',
    'input::placeholder { color: #999; }',
    '@media (min-width: 640px) { .a::-webkit-input-placeholder { opacity: 0.5; } .a::placeholder { opacity: 0.5; } }',
  ].join('\n');
  assert.equal(scanCssText(matched).placeholder, 0);
});
