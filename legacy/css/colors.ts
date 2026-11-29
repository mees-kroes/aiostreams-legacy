// Colour lowering for Chromium 63, which only knows comma-separated rgb()/hsl()
// (the space-separated form with `/ alpha` came in Chrome 65).
//
// The theme keeps colours as channel variables (`--color-brand-500: 97 82 223`,
// packages/ui/theme.css) used as `rgb(var(--color-brand-500) / 0.5)`. No tool can
// lower that through a variable, so the channels become `97, 82, 223` and every
// use becomes `rgba(var(--color-brand-500), 0.5)`. Valid in every engine.
// The theme picker writes the same variables from JS (packages/ui/src/utils/palette.ts);
// legacy/css/index.ts switches that to commas too, or a picked theme would break.
import { rewriteCalls, splitTopLevel, splitWords } from './css-text';

/** A channel triple such as `97 82 223`. */
const CHANNELS = /^\s*(-?[\d.]+%?)\s+(-?[\d.]+%?)\s+(-?[\d.]+%?)\s*$/;

const COLOR_FUNCTIONS = new Set(['rgb', 'rgba', 'hsl', 'hsla']);

/** `97 82 223` -> `97, 82, 223`; null when the value is not a channel triple. */
export function commaChannels(value: string): string | null {
  const match = CHANNELS.exec(value);
  return match ? `${match[1]}, ${match[2]}, ${match[3]}` : null;
}

/** An alpha as a plain number: `50%` -> `0.5` (alpha percentages came in Chrome 66). */
function plainAlpha(alpha: string): string {
  const percent = /^(-?[\d.]+)%$/.exec(alpha.trim());
  return percent ? String(Number(percent[1]) / 100) : alpha.trim();
}

/** `rgb(1 2 3 / .5)` -> `rgba(1, 2, 3, .5)`; `rgb(var(--x) / .5)` -> `rgba(var(--x), .5)`. */
function lowerColorCall(name: string, args: string, channelVars: Set<string>): string | null {
  if (splitTopLevel(args, ',').length > 1) return null;
  const [main, alpha, extra] = splitTopLevel(args, '/');
  if (extra !== undefined) return null;
  const base = name.startsWith('hsl') ? 'hsl' : 'rgb';
  const words = splitWords(main);
  let channels: string;
  if (words.length === 1) {
    const variable = /^var\(\s*(--[\w-]+)\s*\)$/.exec(words[0]);
    if (!variable || !channelVars.has(variable[1])) return null;
    channels = words[0];
  } else if (words.length === 3 && words.every((w) => !/^(none|from)$/i.test(w))) {
    channels = words.join(', ');
  } else {
    return null;
  }
  if (alpha === undefined) return `${base}(${channels})`;
  return `${base}a(${channels}, ${plainAlpha(alpha)})`;
}

/** A declaration value with every space-separated colour function in comma form. */
export function lowerColors(value: string, channelVars: Set<string>): string {
  if (!/(rgb|hsl)a?\(/i.test(value)) return value;
  return rewriteCalls(value, (name, args) =>
    COLOR_FUNCTIONS.has(name) ? lowerColorCall(name, args, channelVars) : null
  );
}
