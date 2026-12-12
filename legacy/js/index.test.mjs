// Unit tests for legacy/js/index.ts build transforms (WebGPU CSP-safe dynamic import & versions.ts dotAll).
// Run: node --test legacy/js/index.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { test } from 'node:test';
import vm from 'node:vm';
import { parse } from 'acorn';
import { transformVersionsSource, transformWebGpuSource } from './index.ts';

const REPO_DIR = new URL('../../', import.meta.url);
const WEBGPU_PATH = new URL('packages/web/src/lib/playback/webgpu.ts', REPO_DIR);
const VERSIONS_PATH = new URL('packages/web/src/lib/versions.ts', REPO_DIR);

/** Extract `function name(...) { ... }` from TS source and strip types so it runs in node:vm. */
function extractJsFunction(tsSource, signaturePrefix) {
  const start = tsSource.indexOf(signaturePrefix);
  assert.ok(start >= 0, 'could not locate ' + signaturePrefix);
  let depth = 0;
  let end = -1;
  let inString = '';
  for (let i = start; i < tsSource.length; i++) {
    const ch = tsSource[i];
    if (inString) {
      if (ch === '\\') i++;
      else if (ch === inString) inString = '';
    } else if (ch === '"' || ch === "'" || ch === '`') {
      inString = ch;
    } else if (ch === '{') {
      depth++;
    } else if (ch === '}') {
      depth--;
      if (depth === 0) {
        end = i + 1;
        break;
      }
    }
  }
  assert.ok(end > start, 'unbalanced braces for ' + signaturePrefix);
  return stripTypeScriptTypes(tsSource.slice(start, end), { mode: 'strip' });
}

test('transformWebGpuSource: rewrites webgpu.ts dynamic import() to Promise.resolve().then(...) without literal import()', async () => {
  const raw = readFileSync(WEBGPU_PATH, 'utf8');
  const transformed = transformWebGpuSource(raw);

  // Strip TS types and walk the Acorn AST to confirm zero ImportExpression nodes remain.
  const stripped = stripTypeScriptTypes(transformed, { mode: 'strip' });
  const ast = parse(stripped, { ecmaVersion: 'latest', sourceType: 'module' });
  let importExprCount = 0;
  (function walk(node) {
    if (!node || typeof node.type !== 'string') return;
    if (node.type === 'ImportExpression') importExprCount++;
    for (const key of Object.keys(node)) {
      const val = node[key];
      if (Array.isArray(val)) val.forEach(walk);
      else walk(val);
    }
  })(ast);
  assert.equal(importExprCount, 0, 'transformed webgpu.ts must contain zero ImportExpression nodes');
  assert.match(
    transformed,
    /Promise\.resolve\(new URL\(__WEBGPU_PLAYER_MODULE__, new URL\(__webpack_public_path__, location\.href\)\)\.href\)\.then\(\(u\) => \(new Function\('u', 'return import\(u\)'\)/,
    'expected deferred Promise.resolve().then(...) around new Function'
  );

  // Extract loadModule() and run it in two simulated environments:
  // 1) Chromium 56 (no navigator.gpu): rejects cleanly without invoking Function.
  // 2) Modern browser with strict CSP blocking Function(): returns Promise (does NOT throw synchronously)
  //    and loadModule() catches the rejection and resolves to null!
  const loadModuleJs = extractJsFunction(transformed, 'function loadModule(');

  function runLoadModule({ hasGpu, cspBlocksFunction }) {
    const logs = [];
    let functionCalls = 0;
    function FakeFunction(...args) {
      functionCalls++;
      if (cspBlocksFunction) {
        throw new EvalError("Refused to evaluate a string as JavaScript because 'unsafe-eval' is not an allowed source");
      }
      return Function(...args);
    }
    const sandbox = {
      loading: undefined,
      navigator: hasGpu ? { gpu: {} } : {},
      URL,
      location: { href: 'http://127.0.0.1/index.html' },
      __WEBGPU_PLAYER_MODULE__: 'static/webgpu-player/index.js',
      __webpack_public_path__: '/',
      Promise,
      Error,
      Function: FakeFunction,
      appLog(level, msg) {
        logs.push({ level, msg });
      },
    };
    const context = vm.createContext(sandbox);
    const fn = vm.runInContext(`(${loadModuleJs})`, context);
    return { fn, logs, getFunctionCalls: () => functionCalls };
  }

  // Case 1: Chromium 56 / Tizen 4.0 (no navigator.gpu)
  {
    const env = runLoadModule({ hasGpu: false, cspBlocksFunction: true });
    const result = await env.fn();
    assert.equal(result, null);
    assert.equal(env.getFunctionCalls(), 0, 'new Function must never be called when navigator.gpu is absent');
    assert.equal(env.logs.length, 1);
    assert.match(env.logs[0].msg, /WebGPU unsupported/);
  }

  // Case 2: Modern browser with navigator.gpu under strict CSP (new Function throws EvalError)
  {
    const env = runLoadModule({ hasGpu: true, cspBlocksFunction: true });
    let promise;
    assert.doesNotThrow(() => {
      promise = env.fn();
    }, 'CSP EvalError must be deferred inside Promise.resolve().then(), never thrown synchronously');
    const result = await promise;
    assert.equal(result, null, 'loadModule() must recover cleanly to null when CSP blocks new Function');
    assert.equal(env.getFunctionCalls(), 1);
    assert.equal(env.logs.length, 1);
    assert.match(env.logs[0].msg, /unsafe-eval/);
  }
});

test('transformVersionsSource: lowers SLASHED literal and dynamic /s + (?s) in toRegExp() on M56 engines without dotAll', () => {
  const raw = readFileSync(VERSIONS_PATH, 'utf8');
  const transformed = transformVersionsSource(raw);

  assert.doesNotMatch(transformed, /const SLASHED\s*=\s*\/.*\/s\b/, 'SLASHED must not use literal /s flag');
  assert.ok(transformed.includes('const SLASHED = /^\\/([\\s\\S]+)\\/([a-z]*)$/;'));

  const inlineFlagsLine = raw.match(/const INLINE_FLAGS = .*;/)[0];
  const slashedLine = transformed.match(/const SLASHED = .*;/)[0];
  const toRegExpJs = extractJsFunction(transformed, 'export function toRegExp(').replace(/^export\s+/, '');

  // Build an M56-like RegExp constructor: no `dotAll` property on prototype, throws SyntaxError on `s` flag.
  function makeM56Sandbox() {
    const NativeRegExp = RegExp;
    function M56RegExp(pattern, flags) {
      if (flags && String(flags).includes('s')) {
        throw new SyntaxError("Invalid flags supplied to RegExp constructor '" + flags + "'");
      }
      return new NativeRegExp(pattern, flags);
    }
    M56RegExp.prototype = Object.create(Object.prototype);
    assert.equal('dotAll' in M56RegExp.prototype, false);

    const sandbox = {
      RegExp: M56RegExp,
      Set,
      SyntaxError,
    };
    const context = vm.createContext(sandbox);
    return vm.runInContext(`(function () {\n${inlineFlagsLine}\n${slashedLine}\n${toRegExpJs}\nreturn { SLASHED, toRegExp };\n})()`, context);
  }

  const m56 = makeM56Sandbox();

  // Explicit 's' flag: `.` matches newlines.
  const reFlagS = m56.toRegExp('foo.bar', 's');
  assert.ok(reFlagS, 'toRegExp with /s must compile on M56');
  assert.equal(reFlagS.test('foo\nbar'), true);
  assert.equal(reFlagS.test('fooXbar'), true);
  assert.equal(reFlagS.flags.includes('s'), false);

  // Leading inline (?s) flag: `.` matches newlines.
  const reInlineS = m56.toRegExp('(?s)hello.+world');
  assert.ok(reInlineS, 'toRegExp with (?s) must compile on M56');
  assert.equal(reInlineS.test('hello\nmulti\nline\nworld'), true);
  assert.equal(reInlineS.flags.includes('s'), false);

  // Combined (?is) and escaped dot `\.` + escaped backslash before dot `\\.`.
  const reEscapedDot = m56.toRegExp('(?is)^a\\.b$');
  assert.ok(reEscapedDot);
  assert.equal(reEscapedDot.test('a.b'), true);
  assert.equal(reEscapedDot.test('a\nb'), false, 'escaped \\. must stay literal dot');

  const reEscapedSlashDot = m56.toRegExp('^a\\\\.b$', 's');
  assert.ok(reEscapedSlashDot);
  assert.equal(reEscapedSlashDot.test('a\\\nb'), true, '\\\\. has unescaped dot and must match newline');
  assert.equal(reEscapedSlashDot.test('a\\xb'), true);

  // Character classes: `.` inside [...] must stay literal; `.` after [...] (even with `\]` inside) becomes [\s\S].
  const reCharClass = m56.toRegExp('^[.][a\\]b].$', 's');
  assert.ok(reCharClass);
  assert.equal(reCharClass.test('.]\n'), true);
  assert.equal(reCharClass.test('x]\n'), false, '[.] must only match literal dot');
  assert.equal(reCharClass.test('.a\n'), true);

  // SLASHED parses multi-line /pattern/s queries without /s literal flag.
  const match = '/foo\n.bar/s'.match(m56.SLASHED);
  assert.ok(match);
  assert.equal(match[1], 'foo\n.bar');
  assert.equal(match[2], 's');
  const fromSlashed = m56.toRegExp(match[1], match[2]);
  assert.ok(fromSlashed);
  assert.equal(fromSlashed.test('foo\n\nbar'), true);

  // Invalid regex still returns null cleanly.
  assert.equal(m56.toRegExp('[unclosed', 's'), null);

  // Modern engine (native dotAll present): preserves native 's' flag unchanged.
  const modernContext = vm.createContext({ RegExp, Set });
  const modernToRegExp = vm.runInContext(
    `(function () {\n${inlineFlagsLine}\n${toRegExpJs}\nreturn toRegExp;\n})()`,
    modernContext
  );
  const nativeRe = modernToRegExp('foo.bar', 's');
  assert.ok(nativeRe);
  assert.equal(nativeRe.dotAll, true, 'modern engine must keep native dotAll /s flag');
  assert.equal(nativeRe.source, 'foo.bar');
});
