import type { RsbuildConfig, RsbuildPlugin } from '@rsbuild/core';

/**
 * What legacy/js/index.ts and legacy/css/index.ts each export (default export).
 * The wrapper config (legacy/rsbuild.config.ts) applies both, so filling one in
 * never needs an edit to the wrapper.
 */
export interface LegacyHooks {
  /**
   * Merged over upstream's config with rsbuild's mergeRsbuildConfig, after the
   * overlay's own base settings: tools.swc, tools.postcss, tools.rspack,
   * source.*, output.* and so on. Plugins listed here are ignored; use `plugins`.
   */
  config: RsbuildConfig;
  /** Rsbuild plugins, added after upstream's own and the overlay's base plugin. */
  plugins: RsbuildPlugin[];
}
