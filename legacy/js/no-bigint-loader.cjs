// Rspack loader for @noble/* modules. Chromium < 67 has no BigInt (it cannot
// be polyfilled), and these modules call BigInt(...) while loading, which
// stopped the whole initial chunk. Native from Chrome 67; on M67+ every
// module below uses the real BigInt and nothing here takes effect.
//
// Each module gets its own BigInt: the real one where the engine has it, else
// a stand-in that returns a "no BigInt" value. Module loading still works:
// creating such a value, storing it and passing it around never throw. Any
// math with it once no @noble module is loading (+, &, <<, Number(...),
// String(...)) throws a TypeError that names the module, so 64-bit results are
// never silently wrong. While a module loads (it is on the shared stack
// self.__legacyNoBigIntLoading, set only on engines without BigInt), its tables
// may be built from such values (SHA-512's round constants are): those come
// out as wrong Numbers, so each module that does that has an entry in MODULES
// naming the class to switch off, and the module's footer makes that class throw. A module that is not in MODULES
// stops the build, so an upstream change cannot slip past unclassified.
// What still works on Chromium 63-66: SHA-256 and PBKDF2-SHA-256 (32-bit
// math). What throws: SHA-512/384, AES-GCM (also needs
// DataView.setBigUint64, Chrome 67), any BigInt math. See legacy/js/NOTES.md.

/**
 * Every @noble module that names BigInt, by path under @noble/.
 * - runtime: BigInt only in functions, or only BigInt(...) calls while loading
 *   (no math), so the "no BigInt" values throw where they are used.
 * - disable: [class, method]: the module does BigInt math while loading; on an
 *   engine without BigInt that method throws instead of using wrong tables.
 */
const MODULES = {
  'hashes/_u64.js': { runtime: true },
  'hashes/sha2.js': { disable: ['SHA2_64B', 'process'] },
  'ciphers/utils.js': { runtime: true },
  'ciphers/aes.js': { runtime: true },
};

/** "hashes/sha2.js" from .../node_modules/@noble/hashes/sha2.js, or null. */
function nobleName(resourcePath) {
  const match = /[\\/]@noble[\\/]([\w-]+)[\\/](.+)$/.exec(resourcePath);
  if (!match) return null;
  return `${match[1]}/${match[2].replace(/\\/g, '/')}`;
}

/** Code put in front of the module: its own BigInt, and its entry on the shared load stack. */
function header(name) {
  return `var legacyNoBigIntModule = { name: ${JSON.stringify(name)}, tainted: false };
function legacyNoBigIntError() {
  return new TypeError(${JSON.stringify(
    `BigInt is not available in this engine (native from Chrome 67): @noble/${name} refuses 64-bit math`
  )});
}
function LegacyNoBigIntValue(value) { this.value = value; }
function legacyNoBigIntCoerce(hint) {
  var loading = self.__legacyNoBigIntLoading;
  if (!loading || loading.length === 0) throw legacyNoBigIntError();
  loading[loading.length - 1].tainted = true;
  return hint === 'string' ? String(this.value) : Number(this.value);
}
LegacyNoBigIntValue.prototype.valueOf = legacyNoBigIntCoerce;
LegacyNoBigIntValue.prototype.toString = function () { return legacyNoBigIntCoerce.call(this, 'string'); };
LegacyNoBigIntValue.prototype.toJSON = function () { throw legacyNoBigIntError(); };
if (typeof Symbol === 'function' && Symbol.toPrimitive) LegacyNoBigIntValue.prototype[Symbol.toPrimitive] = legacyNoBigIntCoerce;
function legacyNoBigInt(value) { return new LegacyNoBigIntValue(value); }
var BigInt = typeof self.BigInt === 'function' ? self.BigInt : legacyNoBigInt;
if (BigInt === legacyNoBigInt) {
  self.__legacyNoBigIntLoading = self.__legacyNoBigIntLoading || [];
  self.__legacyNoBigIntLoading.push(legacyNoBigIntModule);
}
`;
}

/**
 * Code put after the module: it has loaded, so take it off the load stack, and
 * switch off what loading got wrong.
 */
function footer(name, entry) {
  const done = `
if (BigInt === legacyNoBigInt) {
  self.__legacyNoBigIntLoading.splice(self.__legacyNoBigIntLoading.indexOf(legacyNoBigIntModule), 1);
`;
  if (entry.disable) {
    const [className, method] = entry.disable;
    return `${done}  ${className}.prototype.${method} = function () { throw legacyNoBigIntError(); };
}
`;
  }
  // Classified as runtime, yet it did BigInt math while loading: say so loudly.
  return `${done}  if (legacyNoBigIntModule.tainted) setTimeout(function () { throw new Error(${JSON.stringify(
    `legacy: @noble/${name} did BigInt math while loading on an engine without BigInt; classify it in legacy/js/no-bigint-loader.cjs`
  )}); });
}
`;
}

function noBigIntLoader(source) {
  if (!/\bBigInt\b/.test(source)) return source;
  const name = nobleName(this.resourcePath || '');
  const entry = name && MODULES[name];
  if (!entry) {
    throw new Error(
      `legacy no-bigint: ${name || this.resourcePath} uses BigInt and is not in MODULES; ` +
        'read it and classify it in legacy/js/no-bigint-loader.cjs'
    );
  }
  if (entry.disable) {
    const [className, method] = entry.disable;
    const hasClass = new RegExp(`\\bclass ${className}\\b`).test(source);
    const hasMethod = new RegExp(`\\n\\s+${method}\\(`).test(source);
    if (!hasClass || !hasMethod) {
      throw new Error(
        `legacy no-bigint: @noble/${name} no longer has class ${className} with ${method}(); ` +
          'update MODULES in legacy/js/no-bigint-loader.cjs'
      );
    }
  }
  return header(name) + source + footer(name, entry);
}

module.exports = noBigIntLoader;
module.exports.MODULES = MODULES;
