// Lite mode, CSS half (legacy/LITE-MODE.md): every rule inside
// @media (prefers-reduced-motion: reduce) gets a copy scoped under
// html.legacy-lite, outside that media query. Copy, not move: engines that know
// the query (Chrome 74+) keep upstream's rules as they are.
//
// No relative imports, so plain Node (legacy/lite/check-lite.mjs) and the
// build's config loader can both load this file.
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type postcssModule from 'postcss';
import type { AtRule, ChildNode, Container, Plugin, Root, Rule } from 'postcss';

/** postcss from packages/web, as legacy/css/postcss.ts does. */
const WEB_PACKAGE = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'packages', 'web', 'package.json');
export const postcss = createRequire(WEB_PACKAGE)('postcss') as typeof postcssModule;

export const LITE_CLASS = 'legacy-lite';
const LITE_SCOPE = `html.${LITE_CLASS}`;

/** `(prefers-reduced-motion: reduce)`, and the bare `(prefers-reduced-motion)`, which means the same. */
const REDUCE_FEATURE = /^\(\s*prefers-reduced-motion\s*(:\s*reduce\s*)?\)$/i;
const MENTIONS_REDUCE = /prefers-reduced-motion\s*(:\s*reduce\s*)?\)/i;

/** At-rules whose rules apply under a condition; their copies keep them. */
const CONDITIONAL_AT_RULES = new Set(['media', 'supports', 'container', 'layer', 'document', '-moz-document', 'scope']);

export interface LiteCount {
  /** Outermost @media blocks that ask for reduced motion. */
  blocks: number;
  /** Rules copied under html.legacy-lite. */
  copied: number;
  /** Things left out of a copy (@keyframes, @font-face, queries this file can't take apart). */
  skipped: number;
}

/** Splits on commas outside (), [] and quotes. */
export function splitTopLevel(text: string, separator: RegExp): string[] {
  const parts: string[] = [];
  let depth = 0;
  let quote = '';
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quote) {
      if (ch === '\\') i++;
      else if (ch === quote) quote = '';
      continue;
    }
    if (ch === '\\') i++;
    else if (ch === '"' || ch === "'") quote = ch;
    else if (ch === '(' || ch === '[') depth++;
    else if (ch === ')' || ch === ']') depth--;
    else if (depth === 0 && separator.test(ch)) {
      parts.push(text.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(text.slice(start));
  return parts;
}

/** A media query's parts joined by `and`, outside parentheses. */
function andParts(query: string): string[] {
  const words = splitTopLevel(query.trim(), /\s/).filter((word) => word !== '');
  const parts: string[] = [];
  let current: string[] = [];
  for (const word of words) {
    if (word.toLowerCase() === 'and') {
      parts.push(current.join(' '));
      current = [];
    } else {
      current.push(word);
    }
  }
  parts.push(current.join(' '));
  return parts;
}

/**
 * What is left of one media query once its reduced-motion feature is taken
 * out: '' when nothing is left, null when the query does not ask for reduced
 * motion in a way this file can take apart (negated, inside `or`, ...).
 */
function withoutReduce(query: string): string | null {
  const trimmed = query.trim();
  if (!MENTIONS_REDUCE.test(trimmed)) return null;
  if (/^not\s/i.test(trimmed)) return null;
  const parts = andParts(trimmed);
  const kept = parts.filter((part) => !REDUCE_FEATURE.test(part));
  if (kept.length === parts.length) return null;
  if (kept.some((part) => part === '' || MENTIONS_REDUCE.test(part))) return null;
  return kept.join(' and ');
}

/** True for an @media whose query list asks for reduced motion. */
export function isReduceMedia(node: ChildNode | Container): node is AtRule {
  if (node.type !== 'atrule') return false;
  const atRule = node as AtRule;
  if (atRule.name.toLowerCase() !== 'media') return false;
  return splitTopLevel(atRule.params, /,/).some((query) => withoutReduce(query) !== null);
}

/**
 * The query list the copy keeps: '' for none (the copy goes straight into the
 * parent), null when no query in the list can be taken apart.
 */
function liteParams(params: string): string | null {
  const kept: string[] = [];
  for (const query of splitTopLevel(params, /,/)) {
    const rest = withoutReduce(query);
    if (rest === null) continue;
    if (rest === '') return '';
    if (!kept.includes(rest)) kept.push(rest);
  }
  return kept.length ? kept.join(', ') : null;
}

/** Where a selector's first compound selector ends (at a combinator or the end). */
function firstCompoundEnd(selector: string): number {
  let depth = 0;
  let quote = '';
  for (let i = 0; i < selector.length; i++) {
    const ch = selector[i];
    if (quote) {
      if (ch === '\\') i++;
      else if (ch === quote) quote = '';
      continue;
    }
    if (ch === '\\') {
      i = escapeEnd(selector, i) - 1;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === '(' || ch === '[') {
      depth++;
    } else if (ch === ')' || ch === ']') {
      depth--;
    } else if (depth === 0 && /[\s>+~]/.test(ch)) {
      return i;
    }
  }
  return selector.length;
}

/** The index just past a CSS escape starting at `start` (a backslash). */
function escapeEnd(text: string, start: number): number {
  const hex = /^[0-9a-f]{1,6}/i.exec(text.slice(start + 1));
  if (!hex) return start + 2;
  let end = start + 1 + hex[0].length;
  // One whitespace after a hex escape belongs to the escape.
  if (/\s/.test(text[end] ?? '')) end++;
  return end;
}

/** A pseudo-element at the start of the text: `::x`, or the old one-colon forms. */
const PSEUDO_ELEMENT = /^(::|:(before|after|first-line|first-letter)(?![\w-]))/i;

/** Where `.legacy-lite` goes into a compound: before its pseudo-element, else at the end. */
function classInsertPoint(compound: string): number {
  let depth = 0;
  let quote = '';
  for (let i = 0; i < compound.length; i++) {
    const ch = compound[i];
    if (quote) {
      if (ch === '\\') i++;
      else if (ch === quote) quote = '';
      continue;
    }
    if (ch === '\\') i = escapeEnd(compound, i) - 1;
    else if (ch === '"' || ch === "'") quote = ch;
    else if (ch === '(' || ch === '[') depth++;
    else if (ch === ')' || ch === ']') depth--;
    else if (depth === 0 && ch === ':' && PSEUDO_ELEMENT.test(compound.slice(i))) return i;
  }
  return compound.length;
}

/**
 * The lite versions of one selector. `html.legacy-lite X` for anything under
 * the root; `.legacy-lite` added into the first compound when that compound may
 * be the root itself (`:root[data-tv] x`, `[data-tv] x`, `.dark x`), since the
 * root is not its own descendant. Only <html> carries the class, so the second
 * form matches nothing when the compound is not the root.
 */
export function liteSelectors(selector: string): string[] {
  const trimmed = selector.trim();
  const end = firstCompoundEnd(trimmed);
  const first = trimmed.slice(0, end);
  const rest = trimmed.slice(end);
  const insertAt = classInsertPoint(first);
  const onRoot = `${first.slice(0, insertAt)}.${LITE_CLASS}${first.slice(insertAt)}${rest}`;
  const underRoot = `${LITE_SCOPE} ${trimmed}`;
  if (/^(html(?![\w-])|:root(?![\w-]))/i.test(first)) return [onRoot];
  if (/^[a-z]/i.test(first)) return [underRoot];
  return [underRoot, onRoot];
}

/**
 * Makes `container` (a clone) fit to stand outside its reduced-motion query:
 * rules scoped under html.legacy-lite, inner reduced-motion queries taken
 * apart too, and at-rules that would apply to every engine (@keyframes,
 * @font-face, ...) dropped.
 */
function scopeCopy(container: Container, count: LiteCount): void {
  for (const node of [...container.nodes ?? []]) {
    if (node.type === 'rule') {
      const rule = node as Rule;
      rule.selectors = rule.selectors.flatMap(liteSelectors);
      count.copied++;
    } else if (node.type === 'atrule') {
      scopeAtRule(node as AtRule, count);
    } else {
      // Comments and declarations outside a rule: nothing to copy.
      node.remove();
    }
  }
}

function scopeAtRule(atRule: AtRule, count: LiteCount): void {
  if (isReduceMedia(atRule)) {
    const params = liteParams(atRule.params);
    if (params === null) {
      count.skipped++;
      atRule.remove();
      return;
    }
    scopeCopy(atRule, count);
    if (params === '') atRule.replaceWith([...(atRule.nodes ?? [])]);
    else atRule.params = params;
    return;
  }
  if (CONDITIONAL_AT_RULES.has(atRule.name.toLowerCase()) && atRule.nodes) {
    scopeCopy(atRule, count);
    return;
  }
  count.skipped++;
  atRule.remove();
}

/** Reduced-motion @media blocks with no reduced-motion @media around them. */
function outermostReduceBlocks(root: Root): AtRule[] {
  const blocks: AtRule[] = [];
  root.walkAtRules('media', (atRule) => {
    if (!isReduceMedia(atRule)) return;
    for (let parent = atRule.parent; parent; parent = parent.parent as Container | undefined) {
      if (isReduceMedia(parent as Container)) return;
    }
    blocks.push(atRule);
  });
  return blocks;
}

/**
 * Adds, right after each reduced-motion @media block, a copy of its rules
 * scoped under html.legacy-lite. The copy keeps every other condition around
 * or beside the reduced-motion feature (@supports, `and (min-width: ...)`).
 */
export function copyReducedMotion(root: Root): LiteCount {
  const count: LiteCount = { blocks: 0, copied: 0, skipped: 0 };
  for (const block of outermostReduceBlocks(root)) {
    count.blocks++;
    const params = liteParams(block.params);
    if (params === null) {
      count.skipped++;
      continue;
    }
    const copy = block.clone();
    scopeCopy(copy, count);
    if (!copy.nodes?.length) continue;
    if (params === '') {
      block.after([...copy.nodes]);
    } else {
      copy.params = params;
      block.after(copy);
    }
  }
  return count;
}

/** The same step as a PostCSS plugin, for a postcss([...]) list or tools.postcss. */
export function liteReducedMotion(): Plugin {
  return {
    postcssPlugin: 'legacy-lite-reduced-motion',
    OnceExit(root) {
      copyReducedMotion(root);
    },
  };
}
liteReducedMotion.postcss = true as const;

/** The same step on stylesheet text. */
export function copyReducedMotionText(css: string): { css: string; count: LiteCount } {
  const root = postcss.parse(css);
  const count = copyReducedMotion(root);
  return { css: root.toString(), count };
}
