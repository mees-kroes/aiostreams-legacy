// Tests for legacy/js/no-bigint-loader.cjs: on an engine without BigInt, @noble
// modules still load, and 64-bit math throws instead of giving wrong numbers.
// Run: node --test legacy/js/no-bigint-loader.test.mjs
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import vm from 'node:vm';

const require = createRequire(import.meta.url);
const loader = require('./no-bigint-loader.cjs');

const NOBLE = '/x/node_modules/.pnpm/@noble+hashes@2.4.0/node_modules/@noble';

/** A fresh page; withBigInt false = an engine older than Chrome 67. */
function page(withBigInt, timers = []) {
  const self = withBigInt ? { BigInt } : {};
  return vm.createContext({ self, setTimeout: (fn) => timers.push(fn) });
}

/** Runs the loader's output as one module (its own function scope, as in the bundle). */
function run(context, path, source) {
  const output = loader.call({ resourcePath: path }, source);
  vm.runInContext(`(function () {\n${output}\n})();`, context);
  return context;
}

function load(path, source, withBigInt) {
  return run(page(withBigInt), path, source);
}

// Like _u64.js: BigInt(...) while loading, BigInt math only inside functions.
const U64_LIKE = `
const U32_MASK64 = BigInt(2 ** 32 - 1);
const _32n = BigInt(32);
self.toBig = (h, l) => (BigInt(h >>> 0) << _32n) | BigInt(l >>> 0);
self.lowHalf = (n) => Number(n & U32_MASK64);
self.makeBig = (n) => BigInt(n);
`;

// Like sha2.js: a table built with BigInt math while loading, used by a class later.
const SHA2_LIKE = `
const K = ['0x428a2f98d728ae22'].map((n) => BigInt(n)).map((n) => Number(n & BigInt(0xffffffff)) | 0);
class SHA2_32B { process() { return 'sha256 ok'; } }
class SHA2_64B {
  process() { return K[0]; }
}
self.sha256 = () => new SHA2_32B().process();
self.sha512 = () => new SHA2_64B().process();
`;

// Like sha2.js importing _u64.js: the table math uses the other module's values.
const SHA2_WITH_U64 = `
const K = ['0x428a2f98d728ae22'].map((n) => BigInt(n)).map((n) => self.lowHalf(n));
class SHA2_64B {
  process() { return K[0]; }
}
self.sha512 = () => new SHA2_64B().process();
`;

test('a runtime-only module loads without BigInt', () => {
  const context = load(`${NOBLE}/hashes/_u64.js`, U64_LIKE, false);
  assert.equal(typeof context.self.toBig, 'function');
  assert.equal(context.self.__legacyNoBigIntLoading.length, 0);
});

test('a module may use another module\'s values while loading; its 64-bit class then throws', () => {
  const timers = [];
  const context = page(false, timers);
  run(context, `${NOBLE}/hashes/_u64.js`, U64_LIKE);
  run(context, `${NOBLE}/hashes/sha2.js`, SHA2_WITH_U64);
  assert.throws(() => context.self.sha512(), /BigInt is not available.*@noble\/hashes\/sha2\.js/);
  assert.throws(() => context.self.lowHalf(context.self.makeBig(1)), /@noble\/hashes\/_u64\.js/);
  assert.equal(timers.length, 0);
});

test('BigInt math after loading throws a clear error instead of a wrong number', () => {
  const context = load(`${NOBLE}/hashes/_u64.js`, U64_LIKE, false);
  assert.throws(() => context.self.toBig(1, 2), /BigInt is not available.*Chrome 67.*@noble\/hashes\/_u64\.js/);
  assert.throws(() => context.self.lowHalf(context.self.makeBig(5)), /BigInt is not available/);
  assert.throws(() => String(context.self.makeBig(5)), /BigInt is not available/);
});

test('with a native BigInt the module computes the real values', () => {
  const context = load(`${NOBLE}/hashes/_u64.js`, U64_LIKE, true);
  assert.equal(context.self.toBig(1, 2), 4294967298n);
  assert.equal(context.self.lowHalf(0x1_0000_0005n), 5);
});

test('a module with load-time BigInt tables loads, and its 64-bit class throws', () => {
  const context = load(`${NOBLE}/hashes/sha2.js`, SHA2_LIKE, false);
  assert.equal(context.self.sha256(), 'sha256 ok');
  assert.throws(() => context.self.sha512(), /BigInt is not available.*@noble\/hashes\/sha2\.js/);
});

test('with a native BigInt the 64-bit class keeps working', () => {
  const context = load(`${NOBLE}/hashes/sha2.js`, SHA2_LIKE, true);
  assert.equal(context.self.sha512(), 0xd728ae22 | 0);
});

test('an unclassified module that names BigInt stops the build', () => {
  assert.throws(
    () => loader.call({ resourcePath: `${NOBLE}/hashes/sha3.js` }, 'const a = BigInt(1);'),
    /hashes\/sha3\.js uses BigInt and is not in MODULES/
  );
});

test('a classified module whose class to switch off is gone stops the build', () => {
  assert.throws(
    () => loader.call({ resourcePath: `${NOBLE}/hashes/sha2.js` }, 'const a = BigInt(1);'),
    /no longer has class SHA2_64B/
  );
});

test('a module without BigInt passes through unchanged', () => {
  const source = 'export const x = 1;';
  assert.equal(loader.call({ resourcePath: `${NOBLE}/hashes/sha3.js` }, source), source);
});

test('a runtime module that does BigInt math while loading reports it', () => {
  const thrown = [];
  run(page(false, thrown), `${NOBLE}/ciphers/aes.js`, 'const a = Number(BigInt(3) + 1);');
  assert.equal(thrown.length, 1);
  assert.throws(thrown[0], /did BigInt math while loading/);
});
