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
              `legacy: ${name} still contains the regex property escape ${found[0]}; Chromium 63 throws on it`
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
 * behind a `'gpu' in navigator` check so Chromium 56 parses the chunk cleanly
 * while modern Chromium still loads WebGPU normally.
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
  " ? (new Function('u', 'return import(u)') as (u: string) => Promise<GpuModule>)(" +
  'new URL(__WEBGPU_PLAYER_MODULE__, new URL(__webpack_public_path__, location.href)).href)' +
  " : Promise.reject(new Error('WebGPU unsupported')))";

function pluginWebGpuDynamicImport(): RsbuildPlugin {
  return {
    name: 'legacy:webgpu-dynamic-import',
    setup(api) {
      api.transform({ test: WEBGPU_FILE, enforce: 'pre' }, ({ code }) =>
        replaceOnce(code, WEBGPU_IMPORT_FROM, WEBGPU_IMPORT_TO, 'webgpu.ts dynamic import()')
      );
    },
  };
}

/**
 * RegExp /s (dotAll) came in Chrome 62; versions.ts uses one literal `/^\/(.+)\/([a-z]*)$/s`.
 * Lower it explicitly to `[\s\S]` so no `/s` flag reaches Chromium 56 even if swc keeps it.
 */
const VERSIONS_FILE = /[\\/]packages[\\/]web[\\/]src[\\/]lib[\\/]versions\.ts$/;
const VERSIONS_DOTALL_FROM = 'const SLASHED = /^\\/(.+)\\/([a-z]*)$/s;';
const VERSIONS_DOTALL_TO = 'const SLASHED = /^\\/([\\s\\S]+)\\/([a-z]*)$/;';

function pluginVersionsDotAll(): RsbuildPlugin {
  return {
    name: 'legacy:versions-dotall',
    setup(api) {
      api.transform({ test: VERSIONS_FILE, enforce: 'pre' }, ({ code }) =>
        replaceOnce(code, VERSIONS_DOTALL_FROM, VERSIONS_DOTALL_TO, 'versions.ts SLASHED /s regex')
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
