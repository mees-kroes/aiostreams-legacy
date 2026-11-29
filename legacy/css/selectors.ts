// Selector lowering for Chromium 63. Chromium drops a whole rule when one
// selector in its list is unknown, so this step rewrites what it can into forms
// M63 parses, and moves every selector it cannot rewrite into a rule of its own.
//
// What M63 lacks, checked in the engine (legacy/harness/probe.html and legacy/css/NOTES.md):
//   :is() / :where() (Chrome 88)       -> :-webkit-any() or one selector per argument
//   :not() with a list or compound (88) -> a chain of :not(simple)
//   :focus-visible (86)                 -> :focus (a TV only has key focus)
//   :has() (105), ::view-transition-*   -> cannot be rewritten; kept in a rule of their own
// :-webkit-any() takes compound selectors only, :not() simple selectors only.
import { findClose, skipEscape, splitTopLevel } from './css-text';

/** A list may multiply into more selectors than this; past it the selector is kept as it is. */
const MAX_ALTERNATIVES = 64;

const IS_LIKE = new Set([':is', ':where', ':-webkit-any', ':matches']);

/** Pseudo-classes M63 knows that take no argument. */
const KNOWN_PSEUDO_CLASSES = new Set([
  ':active', ':checked', ':default', ':defined', ':disabled', ':empty',
  ':enabled', ':first-child', ':first-of-type', ':focus', ':focus-within',
  ':host', ':hover', ':in-range', ':indeterminate', ':invalid', ':last-child',
  ':last-of-type', ':link', ':only-child', ':only-of-type', ':optional',
  ':out-of-range', ':placeholder-shown', ':read-only', ':read-write',
  ':required', ':root', ':target', ':valid', ':visited', ':-webkit-any-link',
  ':-webkit-autofill', ':-webkit-full-screen',
]);

/** Pseudo-classes M63 knows that take an argument (besides :not and :-webkit-any). */
const KNOWN_FUNCTIONAL = new Set([
  ':lang', ':nth-child', ':nth-last-child', ':nth-of-type', ':nth-last-of-type', ':host',
]);

/** Pseudo-elements M63 knows; any ::-webkit-* one parses too. */
const KNOWN_PSEUDO_ELEMENTS = new Set([
  '::before', '::after', '::first-line', '::first-letter', '::selection',
  '::placeholder', '::backdrop', ':before', ':after', ':first-line', ':first-letter',
]);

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

/** True when a compound may go inside M63's :-webkit-any(): no nesting, no pseudo-elements. */
function fitsWebkitAny(compound: string): boolean {
  return splitCompound(compound).every((simple) => {
    if (isPseudoElement(simple)) return false;
    const { name, args } = pseudoParts(simple);
    if (args === null) return !simple.startsWith(':') || KNOWN_PSEUDO_CLASSES.has(name);
    if (name === ':not') return isPlainSimple(args);
    return KNOWN_FUNCTIONAL.has(name);
  });
}

/** One simple selector without arguments that M63 knows, e.g. `.a`, `[x]`, `:hover`, `:lang(ar)`. */
function isPlainSimple(text: string): boolean {
  const simples = splitCompound(text.trim());
  if (simples.length !== 1) return false;
  const simple = simples[0];
  if (isPseudoElement(simple)) return false;
  const { name, args } = pseudoParts(simple);
  if (args !== null) return name === ':lang' || name.startsWith(':nth-');
  return !simple.startsWith(':') || KNOWN_PSEUDO_CLASSES.has(name);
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
    for (const selector of lowerSelectorList(args)) {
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
  for (const selector of lowerSelectorList(args)) {
    const compound = singleCompound(selector);
    if (compound === null) return null;
    const negated = negateCompound(compound);
    if (negated === null) return null;
    lists.push(negated);
  }
  return product(lists);
}

/** :is(a, b) and its kin: a :-webkit-any() when M63 takes it there, else one option per argument. */
function lowerIsLike(simple: string, args: string): Alternative[] {
  const selectors = lowerSelectorList(args);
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
  if (IS_LIKE.has(name) && args !== null) return lowerIsLike(simple, args);
  if (name === ':not' && args !== null && !isPlainSimple(args)) {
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

/** One complex selector as one or more selectors M63 can parse (where that is possible). */
export function lowerSelector(selector: string): string[] {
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
// What M63 parses
// ---------------------------------------------------------------------------

function simpleParsesInM63(simple: string): boolean {
  if (isTypeSelector(simple) || /^[.#[]/.test(simple)) return true;
  if (simple.startsWith('::'))
    return simple.toLowerCase().startsWith('::-webkit-') || KNOWN_PSEUDO_ELEMENTS.has(simple.toLowerCase());
  const { name, args } = pseudoParts(simple);
  if (args === null) return KNOWN_PSEUDO_CLASSES.has(name) || KNOWN_PSEUDO_ELEMENTS.has(name);
  if (name === ':not') return isPlainSimple(args);
  if (name === ':-webkit-any') {
    return splitTopLevel(args, ',').every((selector) => {
      const compound = singleCompound(selector);
      return compound !== null && fitsWebkitAny(compound);
    });
  }
  if (name.startsWith(':nth-')) return !/\sof\s/i.test(args);
  return KNOWN_FUNCTIONAL.has(name);
}

/** True when Chromium 63 parses this complex selector. */
export function parsesInM63(selector: string): boolean {
  return splitComplex(selector).every((part) =>
    splitCompound(part.compound).every(simpleParsesInM63)
  );
}
