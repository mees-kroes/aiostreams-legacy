// Colour lowering for Chromium 56 / 63:
// - 4- and 8-digit hex (#rgba / #rrggbbaa, Chrome 62) -> transparent / rgba(r, g, b, a).
// - Space-separated rgb()/hsl() with `/ alpha` (Chrome 65) and alpha % (Chrome 66)
//   -> comma-separated rgba()/hsla().
//
// The theme keeps colours as channel variables (`--color-brand-500: 97 82 223`,
// packages/ui/theme.css) used as `rgb(var(--color-brand-500) / 0.5)`. No tool can
// lower that through a variable, so the channels become `97, 82, 223` and every
// use becomes `rgba(var(--color-brand-500), 0.5)`. Valid in every engine.
// The theme picker writes the same variables from JS (packages/ui/src/utils/palette.ts);
// legacy/css/index.ts switches that to commas too, or a picked theme would break.
import { findClose, rewriteCalls, skipEscape, splitTopLevel, splitWords } from './css-text';

/** A channel triple such as `97 82 223`. */
const CHANNELS = /^\s*(-?[\d.]+%?)\s+(-?[\d.]+%?)\s+(-?[\d.]+%?)\s*$/;

const COLOR_FUNCTIONS = new Set(['rgb', 'rgba', 'hsl', 'hsla']);

/** `97 82 223` -> `97, 82, 223`; null when the value is not a channel triple. */
export function commaChannels(value: string): string | null {
  const match = CHANNELS.exec(value);
  return match ? `${match[1]}, ${match[2]}, ${match[3]}` : null;
}

/** Convert 4-digit (#rgba) or 8-digit (#rrggbbaa) hex digits to transparent or rgba(). */
function hex48ToRgba(hex: string): string {
  let r: number;
  let g: number;
  let b: number;
  let a: number;
  if (hex.length === 4) {
    r = parseInt(hex[0] + hex[0], 16);
    g = parseInt(hex[1] + hex[1], 16);
    b = parseInt(hex[2] + hex[2], 16);
    a = parseInt(hex[3] + hex[3], 16);
  } else {
    r = parseInt(hex.slice(0, 2), 16);
    g = parseInt(hex.slice(2, 4), 16);
    b = parseInt(hex.slice(4, 6), 16);
    a = parseInt(hex.slice(6, 8), 16);
  }
  if (r === 0 && g === 0 && b === 0 && a === 0) return 'transparent';
  const alpha = Math.round((a / 255) * 10000) / 10000;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

/** Lower 4/8-digit hex colours outside url(...) and quoted strings; preserve 3/6-digit hex. */
function lowerHex48(value: string): string {
  if (!value.includes('#')) return value;
  let out = '';
  let i = 0;
  while (i < value.length) {
    const char = value[i];
    if (char === '\\') {
      const end = skipEscape(value, i);
      out += value.slice(i, end);
      i = end;
      continue;
    }
    if (char === '"' || char === "'") {
      const quote = char;
      let j = i + 1;
      while (j < value.length && value[j] !== quote) {
        j = value[j] === '\\' ? skipEscape(value, j) : j + 1;
      }
      const end = Math.min(j + 1, value.length);
      out += value.slice(i, end);
      i = end;
      continue;
    }
    if (char === '(' && /(?:^|[^-\w])url$/i.test(out)) {
      const close = findClose(value, i);
      const end = close === -1 ? value.length : close + 1;
      out += value.slice(i, end);
      i = end;
      continue;
    }
    if (char === '#' && (i === 0 || !/[\w-]/.test(value[i - 1]))) {
      let j = i + 1;
      while (j < value.length && /[0-9a-fA-F]/.test(value[j])) j++;
      const hex = value.slice(i + 1, j);
      const followedByIdent = j < value.length && /[\w-]/.test(value[j]);
      if (!followedByIdent && (hex.length === 4 || hex.length === 8)) {
        out += hex48ToRgba(hex);
        i = j;
        continue;
      }
    }
    out += char;
    i++;
  }
  return out;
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

/** A declaration value with 4/8-digit hex and space-separated colour functions lowered. */
export function lowerColors(value: string, channelVars: Set<string>): string {
  let out = value.includes('#') ? lowerHex48(value) : value;
  if (/(rgb|hsl)a?\(/i.test(out)) {
    out = rewriteCalls(out, (name, args) =>
      COLOR_FUNCTIONS.has(name) ? lowerColorCall(name, args, channelVars) : null
    );
  }
  return out;
}
