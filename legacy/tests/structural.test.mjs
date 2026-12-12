// Layer-1 structural invariants for the Tizen 4.0 (Chromium 56) legacy overlay.
// Run: node --test legacy/tests/structural.test.mjs
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { parse } from 'acorn';
import { hasTrailingComma } from './static-check.mjs';

const REPO_DIR = fileURLToPath(new URL('../..', import.meta.url));
const LEGACY_DIR = join(REPO_DIR, 'legacy');

/** Returns trailing-comma violations in function params or call/new arguments (Chrome 58+). */
function findParamOrCallTrailingCommas(text) {
  const tree = parse(text, { ecmaVersion: 2017, sourceType: 'script', locations: true });
  const hits = [];
  (function walk(node) {
    if (!node || typeof node.type !== 'string') return;
    if (
      (node.type === 'FunctionDeclaration' ||
        node.type === 'FunctionExpression' ||
        node.type === 'ArrowFunctionExpression') &&
      node.params.length > 0
    ) {
      const last = node.params[node.params.length - 1];
      if (hasTrailingComma(text.slice(last.end, node.body.start))) {
        hits.push(`line ${node.loc.start.line}: trailing comma in function parameters`);
      }
    }
    if ((node.type === 'CallExpression' || node.type === 'NewExpression') && node.arguments.length > 0) {
      const last = node.arguments[node.arguments.length - 1];
      if (hasTrailingComma(text.slice(last.end, node.end))) {
        hits.push(`line ${node.loc.start.line}: trailing comma in call arguments`);
      }
    }
    for (const key of Object.keys(node)) {
      if (key === 'loc') continue;
      const value = node[key];
      if (Array.isArray(value)) value.forEach(walk);
      else walk(value);
    }
  })(tree);
  return hits;
}

test('Layer-1 structural lock: zero upstream edits under packages/ since smart-tv-v0.17.0 and UPSTREAM-EDITS.md stays empty', (t) => {
  const git = (...args) =>
    execFileSync('git', args, { cwd: REPO_DIR, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });

  try {
    git('rev-parse', '--verify', '--quiet', 'smart-tv-v0.17.0^{commit}');
  } catch {
    t.skip('no git ref smart-tv-v0.17.0 in this checkout');
    return;
  }

  const modifiedPackages = git('diff', '--name-only', 'smart-tv-v0.17.0', '--', 'packages/')
    .split('\n')
    .filter(Boolean);
  const untrackedPackages = git('ls-files', '--others', '--exclude-standard', '--', 'packages/')
    .split('\n')
    .filter(Boolean);

  assert.deepEqual(modifiedPackages, [], 'upstream packages/ must not be modified');
  assert.deepEqual(untrackedPackages, [], 'no untracked files may be added under packages/');

  const editsDoc = readFileSync(join(LEGACY_DIR, 'UPSTREAM-EDITS.md'), 'utf8');
  assert.match(editsDoc, /^None so far\.$/m, 'legacy/UPSTREAM-EDITS.md must stay clean (None so far.)');
});

test('stage-tizen.mjs: patches boot.js for Chromium 56 / Tizen 4.0 (2018+) and keeps clean TV config.xml', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'aios-stage-tizen-test-'));
  try {
    const webDir = join(tmp, 'web');
    mkdirSync(webDir, { recursive: true });
    writeFileSync(
      join(webDir, 'index.html'),
      '<!doctype html><html><head><title>test</title></head><body><div id="root"></div></body></html>'
    );

    execFileSync(process.execPath, [join(LEGACY_DIR, 'scripts', 'stage-tizen.mjs'), tmp], {
      cwd: REPO_DIR,
      encoding: 'utf8',
    });

    const bootJs = readFileSync(join(tmp, 'tizen', 'boot.js'), 'utf8');
    assert.ok(
      bootJs.includes('+chrome[1] < 56 : tizen ? +tizen[1] < 4'),
      'staged boot.js must gate at Chrome 56 / Tizen 4'
    );
    assert.ok(
      bootJs.includes('The app needs a TV from 2018 or newer.'),
      'staged boot.js must state 2018 or newer'
    );
    assert.doesNotThrow(
      () => parse(bootJs, { ecmaVersion: 2017, sourceType: 'script' }),
      'staged boot.js must parse as ES2017 (Chromium 56)'
    );
    assert.deepEqual(
      findParamOrCallTrailingCommas(bootJs),
      [],
      'staged boot.js must not contain trailing commas in function params or call arguments (Chromium 58+)'
    );

    const configXml = readFileSync(join(tmp, 'tizen', 'config.xml'), 'utf8');
    assert.match(configXml, /package="AIOSLegacy"/);
    assert.match(configXml, /id="AIOSLegacy\.aiostreams"/);
    assert.match(configXml, /required_version="2\.3"/);
    assert.match(configXml, /<tizen:profile\s+name="tv"\s*\/>/);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('rsbuild.config.ts: targets chrome >= 56', () => {
  const configText = readFileSync(join(LEGACY_DIR, 'rsbuild.config.ts'), 'utf8');
  assert.match(
    configText,
    /['"]chrome\s*>=\s*56['"]/,
    'legacy/rsbuild.config.ts must target chrome >= 56'
  );
  assert.doesNotMatch(
    configText,
    /TARGETS\s*=\s*\[\s*['"]chrome\s*>=\s*63['"]\s*\]/,
    'TARGETS must be lowered from chrome >= 63 to chrome >= 56'
  );
});
