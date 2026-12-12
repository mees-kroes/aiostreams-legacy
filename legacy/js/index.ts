import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { RsbuildPlugin } from '@rsbuild/core';
import type { LegacyHooks } from '../hooks';

/**
 * JS stand-ins for Chromium 56+. Plain scripts that run before the app bundle
 * live in legacy/prelude/; this file adds what needs the build: polyfill
 * modules from npm (source.preEntry), the @noble BigInt loader, source
 * transforms for syntax Chromium 56 cannot parse (dynamic import() and regex
 * /s dotAll), and a check for regex syntax swc could not lower. Each one is
 * described in NOTES.md.
 */

const JS_DIR = dirname(fileURLToPath(import.meta.url));

/** @noble/* call BigInt (Chrome 67) while loading; see no-bigint-loader.cjs. */
const NOBLE_MODULES = /[\\/]node_modules[\\/]@noble[\\/]/;

/**
 * Unicode property escapes (\p{...}, Chrome 64) left in the output. swc lowers
 * them in regex literals; one inside a string for `new RegExp` would survive
 * and throw on the TV, so the build warns about it.
 */
const PROPERTY_ESCAPE = /\\\\?[pP]\{[A-Za-z_]+(?:=[A-Za-z_]+)?\}/;

/** Copied as published and only loaded where WebGPU exists (Chrome 113+). */
const WEBGPU_PLAYER = 'static/webgpu-player/';

function pluginNoBigInt(): RsbuildPlugin {
  return {
    name: 'legacy:no-bigint',
    setup(api) {
      api.modifyBundlerChain((chain) => {
        chain.module
          .rule('legacy-no-bigint')
          .test(/\.m?js$/)
          .include.add(NOBLE_MODULES)
          .end()
          .enforce('pre')
          .use('no-bigint')
          .loader(join(JS_DIR, 'no-bigint-loader.cjs'));
      });
    },
  };
}

function pluginPropertyEscapeCheck(): RsbuildPlugin {
  return {
    name: 'legacy:property-escape-check',
    setup(api) {
      api.processAssets({ stage: 'report' }, ({ assets, compilation }) => {
        for (const [name, asset] of Object.entries(assets)) {
          if (!name.endsWith('.js') || name.startsWith(WEBGPU_PLAYER)) continue;
          const text = asset.source().toString();
          const found = PROPERTY_ESCAPE.exec(text);
          if (!found) continue;
          // Warned, not failed: a false match must not block a build.
          compilation.warnings.push(
            new compilation.compiler.webpack.WebpackError(
              `legacy: ${name} still contains the regex property escape ${found[0]}; Chromium 56 / 63 throws on it`
            )
          );
        }
      });
    },
  };
}

/** Replaces `from` once, stopping the build loudly if upstream moved. */
function replaceOnce(code: string, from: string, to: string, what: string): string {
  if (code.split(from).length !== 2) {
    throw new Error(`legacy/js: ${what} no longer matches expected source once; update transform`);
  }
  return code.replace(from, () => to);
}

/**
 * Dynamic import() came in Chrome 63; webgpu.ts has one webpackIgnore import()
 * that only runs on WebGPU-capable browsers. Hide the syntax inside new Function
 * deferred inside Promise.resolve().then(...) behind a `'gpu' in navigator` check
 * so Chromium 56 parses the chunk cleanly, Tizen never calls new Function, and
 * modern browsers under a strict CSP reject cleanly into loadModule()'s error handler.
 */
const WEBGPU_FILE = /[\\/]packages[\\/]web[\\/]src[\\/]lib[\\/]playback[\\/]webgpu\.ts$/;
const WEBGPU_IMPORT_FROM = [
  'import(',
  '    /* webpackIgnore: true */ new URL(',
  '      __WEBGPU_PLAYER_MODULE__,',
  '      new URL(__webpack_public_path__, location.href)',
  '    ).href',
  '  )',
].join('\n');
const WEBGPU_IMPORT_TO =
  "(typeof navigator !== 'undefined' && 'gpu' in navigator" +
  ' ? Promise.resolve(new URL(__WEBGPU_PLAYER_MODULE__, new URL(__webpack_public_path__, location.href)).href)' +
  ".then((u) => (new Function('u', 'return import(u)') as (u: string) => Promise<GpuModule>)(u))" +
  " : Promise.reject(new Error('WebGPU unsupported')))";

export function transformWebGpuSource(code: string): string {
  return replaceOnce(code, WEBGPU_IMPORT_FROM, WEBGPU_IMPORT_TO, 'webgpu.ts dynamic import()');
}

function pluginWebGpuDynamicImport(): RsbuildPlugin {
  return {
    name: 'legacy:webgpu-dynamic-import',
    setup(api) {
      api.transform({ test: WEBGPU_FILE, enforce: 'pre' }, ({ code }) =>
        transformWebGpuSource(code)
      );
    },
  };
}

/**
 * RegExp /s (dotAll) came in Chrome 62; versions.ts uses one literal `/^\/(.+)\/([a-z]*)$/s`
 * and also passes `'s'` dynamically to `new RegExp(rest, flags)` inside `toRegExp()`.
 * Lower the literal to `[\s\S]` and rewrite `toRegExp()` so engines lacking dotAll
 * strip `'s'` and replace unescaped `.` outside `[...]` with `[\s\S]`.
 */
const VERSIONS_FILE = /[\\/]packages[\\/]web[\\/]src[\\/]lib[\\/]versions\.ts$/;
const VERSIONS_DOTALL_FROM = 'const SLASHED = /^\\/(.+)\\/([a-z]*)$/s;';
const VERSIONS_DOTALL_TO = 'const SLASHED = /^\\/([\\s\\S]+)\\/([a-z]*)$/;';
const VERSIONS_TOREGEXP_FROM = [
  "  const kept = [...new Set(`i${all}`)].filter((f) => 'imsu'.includes(f));",
  '  try {',
  "    return new RegExp(rest, kept.join(''));",
  '  } catch {',
  '    return null;',
  '  }',
].join('\n');
const VERSIONS_TOREGEXP_TO = [
  "  let kept = [...new Set(`i${all}`)].filter((f) => 'imsu'.includes(f));",
  "  if (kept.includes('s') && (!('dotAll' in RegExp.prototype) || new RegExp('').dotAll === undefined)) {",
  "    kept = kept.filter((f) => f !== 's');",
  "    let lowered = '';",
  '    let inClass = false;',
  '    for (let i = 0; i < rest.length; i++) {',
  '      const ch = rest[i];',
  "      if (ch === '\\\\' && i + 1 < rest.length) {",
  '        lowered += ch + rest[++i];',
  "      } else if (ch === '[' && !inClass) {",
  '        inClass = true;',
  '        lowered += ch;',
  "      } else if (ch === ']' && inClass) {",
  '        inClass = false;',
  '        lowered += ch;',
  "      } else if (ch === '.' && !inClass) {",
  "        lowered += '[\\\\s\\\\S]';",
  '      } else {',
  '        lowered += ch;',
  '      }',
  '    }',
  '    rest = lowered;',
  '  }',
  '  try {',
  "    return new RegExp(rest, kept.join(''));",
  '  } catch {',
  '    return null;',
  '  }',
].join('\n');

export function transformVersionsSource(code: string): string {
  const withLiteral = replaceOnce(
    code,
    VERSIONS_DOTALL_FROM,
    VERSIONS_DOTALL_TO,
    'versions.ts SLASHED /s regex'
  );
  return replaceOnce(
    withLiteral,
    VERSIONS_TOREGEXP_FROM,
    VERSIONS_TOREGEXP_TO,
    'versions.ts toRegExp() dynamic /s support'
  );
}

function pluginVersionsDotAll(): RsbuildPlugin {
  return {
    name: 'legacy:versions-dotall',
    setup(api) {
      api.transform({ test: VERSIONS_FILE, enforce: 'pre' }, ({ code }) =>
        transformVersionsSource(code)
      );
    },
  };
}

/** Artwork worker calls Blob.prototype.arrayBuffer (Chrome 76); workers get no HTML prelude. */
const ARTWORK_WORKER = /[\\/]packages[\\/]web[\\/]src[\\/]lib[\\/]artwork[\\/]worker\.ts$/;
const WORKER_BLOB_ARRAY_BUFFER = `if (typeof Blob !== 'undefined' && Blob.prototype && !Blob.prototype.arrayBuffer) {
  Blob.prototype.arrayBuffer = function arrayBuffer() {
    var blob = this;
    return new Promise(function (resolve, reject) {
      var reader = new FileReader();
      function failed() { reject(reader.error || new Error('Failed to read Blob as ArrayBuffer')); }
      reader.onload = function () { resolve(reader.result); };
      reader.onerror = failed;
      reader.onabort = failed;
      reader.readAsArrayBuffer(blob);
    });
  };
}\n`;

function pluginArtworkWorkerBlobArrayBuffer(): RsbuildPlugin {
  return {
    name: 'legacy:worker-blob-arraybuffer',
    setup(api) {
      api.transform({ test: ARTWORK_WORKER }, ({ code }) => WORKER_BLOB_ARRAY_BUFFER + code);
    },
  };
}

const jsHooks: LegacyHooks = {
  config: {
    source: {
      preEntry: [join(JS_DIR, 'resize-observer.ts')],
    },
  },
  plugins: [
    pluginNoBigInt(),
    pluginWebGpuDynamicImport(),
    pluginVersionsDotAll(),
    pluginArtworkWorkerBlobArrayBuffer(),
    pluginPropertyEscapeCheck(),
  ],
};

export default jsHooks;
