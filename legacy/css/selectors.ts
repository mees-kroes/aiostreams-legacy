// Selector lowering for Chromium 56 / 63. Chromium drops a whole rule when one
// selector in its list is unknown, so this step rewrites what it can into forms
// M56 parses, and moves every selector it cannot rewrite into a rule of its own.
//
// What M56 lacks (checked in the engine):
//   ::placeholder (Chrome 57)          -> ::-webkit-input-placeholder + native ::placeholder (separate rules)
//   :focus-within (Chrome 60)          -> [data-legacy-focus-within] + native :focus-within (separate rules);
//                                         negated :not(:focus-within) is scoped under html[data-legacy-no-focus-within]
//   :focus-visible (Chrome 86)         -> :focus (a TV only has key focus)
//   :is() / :where() (Chrome 88)       -> :-webkit-any() or one selector per argument
//   :not() with a list or compound (88) -> a chain of :not(simple)
//   :has() (105), ::view-transition-*  -> cannot be rewritten; kept in a rule of their own
// :-webkit-any() takes compound selectors only, :not() simple selectors only.
import { findClose, skipEscape, splitTopLevel } from './css-text';

/** A list may multiply into more selectors than this; past it the selector is kept as it is. */
const MAX_ALTERNATIVES = 64;

const IS_LIKE = new Set([':is', ':where', ':-webkit-any', ':matches']);

/** Pseudo-classes M56 knows that take no argument (:focus-within arrived in Chrome 60). */
const KNOWN_PSEUDO_CLASSES = new Set([
  ':active', ':checked', ':default', ':defined', ':disabled', ':empty',
  ':enabled', ':first-child', ':first-of-type', ':focus',
  ':host', ':hover', ':in-range', ':indeterminate', ':invalid', ':last-child',
  ':last-of-type', ':link', ':only-child', ':only-of-type', ':optional',
  ':out-of-range', ':placeholder-shown', ':read-only', ':read-write',
  ':required', ':root', ':target', ':valid', ':visited', ':-webkit-any-link',
  ':-webkit-autofill', ':-webkit-full-screen',
]);

/** Pseudo-classes M56 knows that take an argument (besides :not and :-webkit-any). */
const KNOWN_FUNCTIONAL = new Set([
  ':lang', ':nth-child', ':nth-last-child', ':nth-of-type', ':nth-last-of-type', ':host',
]);

/** Additional pseudo-classes Chromium 63 supports beyond M56. */
const M63_EXTRA_PSEUDO_CLASSES = new Set([':focus-within']);

/** Pseudo-elements M56 knows (::placeholder arrived in Chrome 57); any ::-webkit-* one parses too. */
const KNOWN_PSEUDO_ELEMENTS = new Set([
  '::before', '::after', '::first-line', '::first-letter', '::selection',
  '::backdrop', ':before', ':after', ':first-line', ':first-letter',
]);

/** Additional pseudo-elements Chromium 63 supports beyond M56. */
const M63_EXTRA_PSEUDO_ELEMENTS = new Set(['::placeholder']);

function hasPseudoClass(name: string, allowM63: boolean): boolean {
  return KNOWN_PSEUDO_CLASSES.has(name) || (allowM63 && M63_EXTRA_PSEUDO_CLASSES.has(name));
}

function hasPseudoElement(name: string, allowM63: boolean): boolean {
  return KNOWN_PSEUDO_ELEMENTS.has(name) || (allowM63 && M63_EXTRA_PSEUDO_ELEMENTS.has(name));
}

interface Part {
  /** Combinator before this compound: '' for the first, else ' ', '>', '+' or '~'. */
  combinator: string;
  compound: string;
}

/** One way to satisfy a compound: ancestors to put in front (ending in a combinator) and simple selectors. */
interface Alternative {
  before: string;
  simples: string[];
}

// ---------------------------------------------------------------------------
// Parsing
// ---------------------------------------------------------------------------

/** A complex selector as compounds and the combinators between them. */
function splitComplex(selector: string): Part[] {
  const parts: Part[] = [];
  let combinator = '';
  let current = '';
  let i = 0;
  const text = selector.trim();
  while (i < text.length) {
    const char = text[i];
    if (char === '\\') {
      const end = skipEscape(text, i);
      current += text.slice(i, end);
      i = end;
      continue;
    }
    if (char === '(' || char === '[') {
      const close = findClose(text, i);
      const end = close === -1 ? text.length : close + 1;
      current += text.slice(i, end);
      i = end;
      continue;
    }
    if (/\s/.test(char) || char === '>' || char === '+' || char === '~') {
      let next = ' ';
      while (i < text.length && /[\s>+~]/.test(text[i])) {
        if (text[i] !== ' ' && !/\s/.test(text[i])) next = text[i];
        i++;
      }
      if (current) parts.push({ combinator, compound: current });
      combinator = next;
      current = '';
      continue;
    }
    current += char;
    i++;
  }
  if (current) parts.push({ combinator, compound: current });
  return parts;
}

/** A compound selector as its simple selectors, in order. */
function splitCompound(compound: string): string[] {
  const simples: string[] = [];
  let i = 0;
  while (i < compound.length) {
    const start = i;
    if (compound[i] === '[') {
      const close = findClose(compound, i);
      i = close === -1 ? compound.length : close + 1;
    } else {
      // The leading '.', '#', ':' or '::', then the name up to the next simple selector.
      if (compound[i] === '.' || compound[i] === '#') i++;
      else if (compound[i] === ':') i += compound[i + 1] === ':' ? 2 : 1;
      while (i < compound.length && !/[.#[:(]/.test(compound[i])) {
        i = compound[i] === '\\' ? skipEscape(compound, i) : i + 1;
      }
      if (compound[i] === '(') {
        const close = findClose(compound, i);
        i = close === -1 ? compound.length : close + 1;
      }
    }
    simples.push(compound.slice(start, i));
  }
  return simples;
}

/** `:not(.a)` -> { name: ':not', args: '.a' }; `.a` -> { name: '.a', args: null }. */
function pseudoParts(simple: string): { name: string; args: string | null } {
  const open = simple.indexOf('(');
  if (!simple.startsWith(':') || open === -1)
    return { name: simple.toLowerCase(), args: null };
  return {
    name: simple.slice(0, open).toLowerCase(),
    args: simple.slice(open + 1, -1),
  };
}

function isTypeSelector(simple: string): boolean {
  return !/^[.#[:]/.test(simple);
}

function isPseudoElement(simple: string): boolean {
  return simple.startsWith('::') || KNOWN_PSEUDO_ELEMENTS.has(simple.toLowerCase());
}

// ---------------------------------------------------------------------------
// Lowering
// ---------------------------------------------------------------------------

/** Every combination of one option from each list, joined; null when there are too many. */
function product(lists: Alternative[][]): Alternative[] | null {
  let result: Alternative[] = [{ before: '', simples: [] }];
  for (const options of lists) {
    const next: Alternative[] = [];
    for (const head of result) {
      for (const option of options) {
        next.push({
          before: head.before + option.before,
          simples: [...head.simples, ...option.simples],
        });
      }
    }
    if (next.length > MAX_ALTERNATIVES) return null;
    result = next;
  }
  return result;
}

/**
 * Simple selectors as one compound: the type selector first, pseudo-elements and
 * what follows them last. Null when two different type selectors can never match.
 */
function joinSimples(simples: string[]): string | null {
  const firstElement = simples.findIndex(isPseudoElement);
  const head = firstElement === -1 ? simples : simples.slice(0, firstElement);
  const tail = firstElement === -1 ? [] : simples.slice(firstElement);
  const types = [...new Set(head.filter(isTypeSelector).map((t) => t.toLowerCase()))];
  const named = types.filter((t) => t !== '*');
  if (named.length > 1) return null;
  const rest = [...new Set(head.filter((s) => !isTypeSelector(s)))];
  let type = named[0] ?? '';
  if (!type && types.length && rest.length + tail.length === 0) type = '*';
  return type + rest.join('') + tail.join('');
}

/** The compound alone when `selector` is a single compound, else null. */
function singleCompound(selector: string): string | null {
  const parts = splitComplex(selector);
  return parts.length === 1 ? parts[0].compound : null;
}

/** True when a compound may go inside :-webkit-any(): no nesting, no pseudo-elements. */
function fitsWebkitAny(compound: string, allowM63 = false): boolean {
  return splitCompound(compound).every((simple) => {
    if (isPseudoElement(simple)) return false;
    const { name, args } = pseudoParts(simple);
    if (args === null) return !simple.startsWith(':') || hasPseudoClass(name, allowM63);
    if (name === ':not') return isPlainSimple(args, allowM63);
    return KNOWN_FUNCTIONAL.has(name);
  });
}

/** One simple selector without arguments that M56 (or M63 when allowM63) knows, e.g. `.a`, `[x]`, `:hover`, `:lang(ar)`. */
function isPlainSimple(text: string, allowM63 = false): boolean {
  const simples = splitCompound(text.trim());
  if (simples.length !== 1) return false;
  const simple = simples[0];
  if (isPseudoElement(simple)) return false;
  const { name, args } = pseudoParts(simple);
  if (args !== null) return name === ':lang' || name.startsWith(':nth-');
  return !simple.startsWith(':') || hasPseudoClass(name, allowM63);
}

/** Options that together mean "not this compound": not(a.b) = not(a) or not(b). */
function negateCompound(compound: string): Alternative[] | null {
  const options: Alternative[] = [];
  for (const simple of splitCompound(compound)) {
    const negated = negateSimple(simple);
    if (negated === null) return null;
    options.push(...negated);
  }
  return options;
}

function negateSimple(simple: string): Alternative[] | null {
  if (isPseudoElement(simple)) return null;
  const { name, args } = pseudoParts(simple);
  if (name === ':not' && args !== null) {
    // not(not(a, b)) = a or b
    const options: Alternative[] = [];
    for (const selector of expandSelectorList(args)) {
      const compound = singleCompound(selector);
      if (compound === null) return null;
      options.push({ before: '', simples: splitCompound(compound) });
    }
    return options;
  }
  if (IS_LIKE.has(name) && args !== null) return negateList(args);
  return [{ before: '', simples: [`:not(${simple})`] }];
}

/** not(a, b) = not(a) and not(b). Null when an argument has a combinator. */
function negateList(args: string): Alternative[] | null {
  const lists: Alternative[][] = [];
  for (const selector of expandSelectorList(args)) {
    const compound = singleCompound(selector);
    if (compound === null) return null;
    const negated = negateCompound(compound);
    if (negated === null) return null;
    lists.push(negated);
  }
  return product(lists);
}

/** :is(a, b) and its kin: a :-webkit-any() when M56 takes it there, else one option per argument. */
function lowerIsLike(simple: string, args: string): Alternative[] {
  const selectors = expandSelectorList(args);
  if (selectors.some((selector) => selector.includes('::')))
    return [{ before: '', simples: [simple] }];
  const compounds = selectors.map(singleCompound);
  const allCompound = compounds.every((c): c is string => c !== null);
  if (allCompound && compounds.length === 1)
    return [{ before: '', simples: splitCompound(compounds[0]) }];
  if (allCompound && compounds.every(fitsWebkitAny))
    return [{ before: '', simples: [`:-webkit-any(${compounds.join(',')})`] }];
  // One option per argument; an argument's ancestors go in front of the compound.
  return selectors.map((selector) => {
    const parts = splitComplex(selector);
    const last = parts[parts.length - 1];
    let before = '';
    for (const part of parts.slice(0, -1)) before += combinatorText(part.combinator) + part.compound;
    if (before) before = before.replace(/^ /, '') + combinatorText(last.combinator);
    return { before, simples: splitCompound(last.compound) };
  });
}

function lowerSimple(simple: string): Alternative[] {
  const { name, args } = pseudoParts(simple);
  if (name === ':focus-visible') return [{ before: '', simples: [':focus'] }];
  if (name === '::placeholder') {
    return [
      { before: '', simples: ['::-webkit-input-placeholder'] },
      { before: '', simples: ['::placeholder'] },
    ];
  }
  if (IS_LIKE.has(name) && args !== null) return lowerIsLike(simple, args);
  if (name === ':not' && args !== null && !isPlainSimple(args) && args.trim().toLowerCase() !== ':focus-within') {
    const negated = negateList(args);
    if (negated !== null) return negated;
  }
  return [{ before: '', simples: [simple] }];
}

function combinatorText(combinator: string): string {
  return combinator === ' ' ? ' ' : combinator;
}

/**
 * :where() adds no specificity, which M63 can't copy, so a plain rewrite of
 * Tailwind's base rules (`input:where([type=text])`, from preflight and
 * @tailwindcss/forms) would outrank utility classes such as bg-transparent.
 * These two shapes keep a single-type-selector compound at utility strength:
 *   input:where([type=text]) -> [type=text]   (only inputs and buttons carry type)
 *   input:where(:not([type])) -> input        (also matches other input types)
 */
function keepWhereWeak(simples: string[]): string[] {
  if (simples.length < 2 || !isTypeSelector(simples[0])) return simples;
  const out: string[] = [];
  let dropType = false;
  for (const simple of simples.slice(1)) {
    const { name, args } = pseudoParts(simple);
    if (name === ':where' && args !== null && /^\[type=["']?[\w-]+["']?\]$/i.test(args.trim())) {
      dropType = true;
      out.push(args.trim());
    } else if (name === ':where' && args !== null && args.trim() === ':not([type])') {
      continue;
    } else {
      out.push(simple);
    }
  }
  return dropType ? out : [simples[0], ...out];
}

/** Phase 1: lower :is/:where/:not/:focus-visible/::placeholder, keeping :focus-within intact. */
function expandSelector(selector: string): string[] {
  const parts = splitComplex(selector);
  let results = [''];
  for (let k = 0; k < parts.length; k++) {
    const lists = keepWhereWeak(splitCompound(parts[k].compound)).map(lowerSimple);
    const alternatives = product(lists);
    if (alternatives === null) return [selector.trim()];
    const next: string[] = [];
    for (const head of results) {
      for (const alternative of alternatives) {
        const compound = joinSimples(alternative.simples);
        if (compound === null) continue;
        const joiner = k === 0 ? '' : combinatorText(parts[k].combinator);
        next.push(head + joiner + alternative.before + compound);
      }
    }
    if (next.length > MAX_ALTERNATIVES) return [selector.trim()];
    results = next;
  }
  return results.length && results[0] ? results : [selector.trim()];
}

function expandSelectorList(list: string): string[] {
  const out: string[] = [];
  for (const selector of splitTopLevel(list, ',')) {
    for (const lowered of expandSelector(selector)) {
      if (!out.includes(lowered)) out.push(lowered);
    }
  }
  return out;
}

/**
 * Scope a selector under html[data-legacy-no-focus-within] (or :root[data-legacy-no-focus-within])
 * so negated :not([data-legacy-focus-within]) can NEVER match on M63/Modern (Hard Invariant #2).
 */
function scopeToNoFocusWithin(selector: string): string {
  const parts = splitComplex(selector);
  if (!parts.length) return selector;
  const firstSimples = splitCompound(parts[0].compound);
  const rootIdx = firstSimples.findIndex((s) => {
    const lower = s.toLowerCase();
    return lower === 'html' || lower === ':root';
  });
  if (rootIdx !== -1) {
    const before = firstSimples.slice(0, rootIdx + 1).join('');
    const rest = firstSimples.slice(rootIdx + 1).join('');
    const tail = parts
      .slice(1)
      .map((p) => combinatorText(p.combinator) + p.compound)
      .join('');
    return `${before}[data-legacy-no-focus-within]${rest}${tail}`;
  }
  return `html[data-legacy-no-focus-within] ${selector}`;
}

/**
 * Phase 2: expand :focus-within into an M56 [data-legacy-focus-within] copy alongside
 * the native :focus-within selector.
 * - Positive :focus-within -> [data-legacy-focus-within] + native :focus-within.
 * - Simple negated :not(:focus-within) -> html[data-legacy-no-focus-within] ... :not([data-legacy-focus-within]) + native.
 * - Unlowered complex :not(...) containing :focus-within -> kept as-is (native only).
 */
function expandFocusWithin(selector: string): string[] {
  const parts = splitComplex(selector);
  let hasPositive = false;
  let hasNegated = false;
  let hasComplex = false;

  const replacedParts = parts.map((part) => {
    const simples = splitCompound(part.compound).map((simple) => {
      const { name, args } = pseudoParts(simple);
      if (name === ':focus-within' && args === null) {
        hasPositive = true;
        return '[data-legacy-focus-within]';
      }
      if (name === ':not' && args !== null) {
        const inner = args.trim().toLowerCase();
        if (inner === ':focus-within') {
          hasNegated = true;
          return ':not([data-legacy-focus-within])';
        }
        if (/:focus-within\b/i.test(args)) {
          hasComplex = true;
        }
      } else if (args !== null && /:focus-within\b/i.test(args)) {
        hasComplex = true;
      }
      return simple;
    });
    return combinatorText(part.combinator) + simples.join('');
  });

  if (hasComplex || (!hasPositive && !hasNegated)) return [selector];
  let m56 = replacedParts.join('');
  if (hasNegated) m56 = scopeToNoFocusWithin(m56);
  return [m56, selector];
}

/** One complex selector as one or more selectors M56 can parse (where that is possible). */
export function lowerSelector(selector: string): string[] {
  const out: string[] = [];
  for (const expanded of expandSelector(selector)) {
    for (const item of expandFocusWithin(expanded)) {
      if (!out.includes(item)) out.push(item);
    }
  }
  return out;
}

/** A selector list, lowered and without repeats. */
export function lowerSelectorList(list: string): string[] {
  const out: string[] = [];
  for (const selector of splitTopLevel(list, ',')) {
    for (const lowered of lowerSelector(selector)) {
      if (!out.includes(lowered)) out.push(lowered);
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// What M56 / M63 parses
// ---------------------------------------------------------------------------

function simpleParses(simple: string, allowM63: boolean): boolean {
  if (isTypeSelector(simple) || /^[.#[]/.test(simple)) return true;
  if (simple.startsWith('::')) {
    const lower = simple.toLowerCase();
    return lower.startsWith('::-webkit-') || hasPseudoElement(lower, allowM63);
  }
  const { name, args } = pseudoParts(simple);
  if (args === null) return hasPseudoClass(name, allowM63) || hasPseudoElement(name, allowM63);
  if (name === ':not') return isPlainSimple(args, allowM63);
  if (name === ':-webkit-any') {
    return splitTopLevel(args, ',').every((selector) => {
      const compound = singleCompound(selector);
      return compound !== null && fitsWebkitAny(compound, allowM63);
    });
  }
  if (name.startsWith(':nth-')) return !/\sof\s/i.test(args);
  return KNOWN_FUNCTIONAL.has(name);
}

/** True when Chromium 56 parses this complex selector. */
export function parsesInM56(selector: string): boolean {
  return splitComplex(selector).every((part) =>
    splitCompound(part.compound).every((simple) => simpleParses(simple, false))
  );
}

/** True when Chromium 63 parses this complex selector (adds :focus-within and ::placeholder). */
export function parsesInM63(selector: string): boolean {
  return splitComplex(selector).every((part) =>
    splitCompound(part.compound).every((simple) => simpleParses(simple, true))
  );
}
