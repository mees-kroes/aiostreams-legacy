// Value lowering for Chromium 63: a stand-in value for each declaration that
// uses something M63 does not parse. The original declaration stays for newer
// engines; legacy/css/lower.ts decides where the stand-in goes.
//
//   env(safe-area-inset-*) (Chrome 69)  -> its fallback, else 0px (a TV has no notch)
//   min() / max() / clamp() (Chrome 79) -> the argument that wins on a TV's 1280 x 720 layout
//   dvh / svh / lvh (Chrome 108)        -> vh (a TV's viewport never changes size)
//   lh (Chrome 109)                     -> 1.5em, the app's usual line height
//   overflow: clip (Chrome 90)          -> overflow: hidden
import { rewriteCalls, splitTopLevel } from './css-text';

/** The layout a TV uses (packages/web/src/lib/tv.ts) and the root font size. */
const VIEWPORT = { width: 1280, height: 720 };
const REM_PX = 16;

const MATH = new Set(['min', 'max', 'clamp']);

/** Features a value needs that M63 lacks, as @supports tests. */
const FEATURE_TESTS: [RegExp, string][] = [
  [/(^|[^-\w])env\(/i, '(top: env(safe-area-inset-top))'],
  [/(^|[^-\w])(min|max|clamp)\(/i, '(width: max(1px, 2px))'],
  [/\d(dvh|svh|lvh|dvw|svw|lvw)\b/i, '(height: 1dvh)'],
  [/\dlh\b/i, '(height: 1lh)'],
];

/** The @supports tests for what `value` needs that M63 lacks; empty when nothing. */
export function missingFeatures(value: string): string[] {
  if (/url\(/i.test(value)) return [];
  return FEATURE_TESTS.filter(([pattern]) => pattern.test(value)).map(([, test]) => test);
}

/** A length in px on the TV layout, or null when it depends on the element (%, em, var()). */
function toPx(text: string): number | null {
  const match = /^(-?\d*\.?\d+)(px|rem|vw|vh|vmin|vmax)?$/i.exec(text.trim());
  if (!match) return null;
  const number = Number(match[1]);
  const unit = (match[2] ?? '').toLowerCase();
  const factors: Record<string, number> = {
    '': 1,
    px: 1,
    rem: REM_PX,
    vw: VIEWPORT.width / 100,
    vh: VIEWPORT.height / 100,
    vmin: Math.min(VIEWPORT.width, VIEWPORT.height) / 100,
    vmax: Math.max(VIEWPORT.width, VIEWPORT.height) / 100,
  };
  return number * factors[unit];
}

/**
 * The one argument of min()/max()/clamp() to keep. Computed on the TV layout
 * when every argument is a plain length; otherwise min() keeps its fixed cap,
 * max() its element-dependent value, and clamp() its preferred value.
 */
function pickMathArgument(name: string, args: string[]): string {
  const px = args.map(toPx);
  const known = px.every((value): value is number => value !== null);
  if (name === 'clamp') {
    const [low, preferred, high] = args;
    if (!known || args.length !== 3) return preferred ?? args[0];
    const [lowPx, preferredPx, highPx] = px as number[];
    if (preferredPx < lowPx) return low;
    if (preferredPx > highPx) return high;
    return preferred;
  }
  if (known) {
    const values = px as number[];
    const best = name === 'min' ? Math.min(...values) : Math.max(...values);
    return args[values.indexOf(best)];
  }
  if (name === 'min') return args[px.findIndex((value) => value !== null)] ?? args[0];
  return args[px.findIndex((value) => value === null)] ?? args[0];
}

/** An expression placed where min()/max()/clamp() stood: calc() at the top, brackets inside math. */
function placeExpression(expression: string, parents: string[]): string {
  const text = expression.trim();
  const isSingleToken = !/[\s()]/.test(text) || /^[-\w]+\(.*\)$/s.test(text);
  if (isSingleToken) return text;
  const insideMath = parents.some((parent) => parent === 'calc' || MATH.has(parent));
  return insideMath ? `(${text})` : `calc(${text})`;
}

/** `value` with everything M63 lacks replaced by a stand-in. */
export function lowerValue(value: string): string {
  // Units first, so min()/max() can compare the vh that stands in for dvh.
  let out = value.replace(/(\d*\.?\d+)(dvh|svh|lvh)\b/gi, '$1vh');
  out = out.replace(/(\d*\.?\d+)(dvw|svw|lvw)\b/gi, '$1vw');
  out = out.replace(/(\d*\.?\d+)lh\b/gi, (_, number: string) => `${Number(number) * 1.5}em`);
  return rewriteCalls(out, (name, args, parents) => {
    if (name === 'env') {
      const [, fallback] = splitTopLevel(args, ',');
      return fallback ? fallback : '0px';
    }
    if (MATH.has(name)) {
      const chosen = pickMathArgument(name, splitTopLevel(args, ','));
      return placeExpression(chosen, parents);
    }
    return null;
  });
}

/** `overflow: clip` -> `hidden`; null for any other declaration. */
export function overflowStandIn(prop: string, value: string): string | null {
  if (!/^overflow(-x|-y)?$/i.test(prop)) return null;
  return value.trim().toLowerCase() === 'clip' ? 'hidden' : null;
}

const TEXT_DECO_LINE_RE =
  /^(none|(underline|overline|line-through)(\s+(underline|overline|line-through))*)$/i;

/** `text-decoration-line: underline` -> `text-decoration: underline` (Chrome 57 has text-decoration-line). */
export function textDecorationLineStandIn(prop: string, value: string): string | null {
  if (prop.toLowerCase() !== 'text-decoration-line') return null;
  const v = value.trim();
  if (TEXT_DECO_LINE_RE.test(v)) {
    return v;
  }
  return null;
}

/** `inset: 0` -> its four longhands (Chrome 87 has inset); null for other declarations. */
export function insetLonghands(prop: string, value: string): [string, string][] | null {
  if (prop.toLowerCase() !== 'inset' || /var\(/i.test(value)) return null;
  const parts = value.trim().split(/\s+/);
  const [top, right = top, bottom = top, left = right] = parts;
  return [
    ['top', top],
    ['right', right],
    ['bottom', bottom],
    ['left', left],
  ];
}
