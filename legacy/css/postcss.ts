// postcss from packages/web (a direct dependency there), so the overlay needs no
// copy of its own; `import type` lines elsewhere are erased at load time.
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type postcssModule from 'postcss';

const WEB_PACKAGE = join(
  dirname(fileURLToPath(import.meta.url)),
  '..',
  '..',
  'packages',
  'web',
  'package.json'
);

export const postcss = createRequire(WEB_PACKAGE)('postcss') as typeof postcssModule;
