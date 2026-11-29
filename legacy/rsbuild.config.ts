// The legacy build: upstream's packages/web config, unmodified, plus what
// Chromium 63 (Samsung Tizen 5.0, 2019 TVs) needs. Run it through legacy/build.sh,
// from packages/web (rsbuild's root), with --env-mode standalone.
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type {
  ConfigParams,
  RsbuildConfig,
  RsbuildPlugin,
} from '@rsbuild/core';
import upstreamConfig from '../packages/web/rsbuild.config';
import cssHooks from './css/index';
import type { LegacyHooks } from './hooks';
import jsHooks from './js/index';

const LEGACY_DIR = dirname(fileURLToPath(import.meta.url));
const PRELUDE_DIR = join(LEGACY_DIR, 'prelude');
const PRELUDE_FILE = 'legacy-prelude.js';
const STYLESHEET = join(LEGACY_DIR, 'css', 'legacy.css');
const LITE_STYLESHEET = join(LEGACY_DIR, 'lite', 'lite.css');
const CORE_JS_DIR = join(LEGACY_DIR, 'node_modules', 'core-js');

/** The oldest engine the build serves: Tizen 5.0 runs Chromium 63. */
const TARGETS = ['chrome >= 63'];

/** Where the web bundle goes; legacy/build.sh sets it per out-dir, so builds don't share it. */
function distRoot(): string {
  return process.env.LEGACY_WEB_OUT || join(LEGACY_DIR, '.out', 'web');
}

function coreJsVersion(): string {
  const { version } = JSON.parse(
    readFileSync(join(CORE_JS_DIR, 'package.json'), 'utf8')
  ) as { version: string };
  const [major, minor] = version.split('.');
  return `${major}.${minor}`;
}

/** Settings every legacy build gets, before the two hook modules. */
function baseConfig(): RsbuildConfig {
  return {
    output: {
      overrideBrowserslist: TARGETS,
      distPath: { root: distRoot() },
      // Outside rsbuild's root, which it only cleans by default when inside.
      cleanDistPath: true,
      // Polyfills are wired by hand below: rsbuild's own 'usage' mode looks
      // for core-js from packages/web, which upstream doesn't depend on.
      polyfill: 'off',
    },
    tools: {
      swc: {
        // Per out-dir, so two builds at once don't write one cache.
        jsc: { experimental: { cacheRoot: join(distRoot(), '..', '.cache', 'swc') } },
        env: {
          mode: 'usage',
          coreJs: coreJsVersion(),
          shippedProposals: true,
          // Its JSON.parse wrapper made every API response slow on the TV.
          exclude: ['es.json.parse', 'esnext.json.parse'],
        },
      },
    },
    resolve: {
      // The polyfill imports swc adds resolve to the overlay's own core-js.
      alias: { 'core-js': CORE_JS_DIR },
    },
    source: {
      // Upstream compiles node_modules; core-js must not get polyfill imports of itself.
      exclude: [/[\\/]node_modules[\\/]core-js[\\/]/],
    },
  };
}

/** The app's entry, then legacy/css/legacy.css and legacy/lite/lite.css, so their rules come last. */
function withStylesheet(config: RsbuildConfig): void {
  const entry = config.source?.entry as Record<string, unknown> | undefined;
  const app = entry?.index;
  if (typeof app !== 'string')
    throw new Error(
      'legacy: upstream source.entry.index is no longer a string; update withStylesheet'
    );
  entry.index = [app, STYLESHEET, LITE_STYLESHEET];
}

/** legacy/prelude/*.js joined in name order. */
function preludeSource(): string {
  const names = readdirSync(PRELUDE_DIR)
    .filter((name) => name.endsWith('.js'))
    .sort();
  const parts = ['/* legacy prelude: runs before the app bundle */'];
  for (const name of names) {
    parts.push(`/* ${name} */`);
    parts.push(readFileSync(join(PRELUDE_DIR, name), 'utf8'));
  }
  // Lite mode last (legacy/LITE-MODE.md): it wraps matchMedia after the other stand-ins.
  parts.push('/* lite/lite-prelude.js */', readFileSync(join(LEGACY_DIR, 'lite', 'lite-prelude.js'), 'utf8'));
  parts.push('/* lite/lite-switch.js */', readFileSync(join(LEGACY_DIR, 'lite', 'lite-switch.js'), 'utf8'));
  return parts.join('\n');
}

function pluginLegacyBase(hooks: LegacyHooks[]): RsbuildPlugin {
  return {
    name: 'legacy:base',
    setup(api) {
      api.modifyRsbuildConfig((config, { mergeRsbuildConfig }) => {
        const extras = hooks.map((hook) => hook.config);
        const merged = mergeRsbuildConfig(config, baseConfig(), ...extras);
        withStylesheet(merged);
        return merged;
      });
      api.processAssets({ stage: 'additional' }, ({ compilation, sources }) => {
        compilation.emitAsset(
          PRELUDE_FILE,
          new sources.RawSource(preludeSource())
        );
      });
      // A plain script ahead of rsbuild's deferred bundle scripts runs first.
      api.modifyHTMLTags(({ headTags, bodyTags }) => {
        headTags.unshift({ tag: 'script', attrs: { src: PRELUDE_FILE } });
        return { headTags, bodyTags };
      });
    },
  };
}

export default async function legacyConfig(
  params: ConfigParams
): Promise<RsbuildConfig> {
  if (params.envMode !== 'standalone')
    throw new Error('legacy: build with --env-mode standalone');
  const upstream =
    typeof upstreamConfig === 'function'
      ? await upstreamConfig(params)
      : upstreamConfig;
  const hooks = [jsHooks, cssHooks];
  return {
    ...upstream,
    plugins: [
      ...(upstream.plugins ?? []),
      pluginLegacyBase(hooks),
      ...jsHooks.plugins,
      ...cssHooks.plugins,
    ],
  };
}
