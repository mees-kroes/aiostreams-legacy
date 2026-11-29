// `gap` for Chromium 63.
//
// Grid: M63 only knows the old names grid-gap / grid-row-gap / grid-column-gap
// (plain `gap` for grid came in Chrome 66), so each gap declaration gets the old
// name in front of it. Newer engines read both as the same property.
//
// Flex: gap in flex containers came in Chrome 84, and nothing older has a
// stand-in for it. Margins between the children take its place, but only under
// html.no-flex-gap, which legacy/css/flex-gap-detect.js sets where flex gap is
// missing, so engines that have it are not spaced twice.
//   - each gap class hands its sizes to its children as two variables; one rule
//     at the top gives every child of a gap class 0px first;
//   - each margin utility (mt-2, my-1, mx-3, m-4...) also states its top and left
//     margin as a variable, so the stand-in adds the gap to a child's own margin
//     instead of replacing it;
//   - each flex class (flex, inline-flex, flex-col, md:flex-row, flex-wrap...) on a
//     container that has a gap class turns them into the margin on its axis;
//   - a wrapping container takes the last row's and column's gap back with
//     negative margins, as a wrapping row puts the gap after each child;
//   - a child right after or before a text node (`Title<span>label</span>`) is
//     marked by legacy/prelude/70-flex-gap-text.js, since `> * + *` can't see text.
// The app's flex containers all come from Tailwind classes; a rule that is its
// own flex container with a gap (sonner's toasts) gets its margins directly.
// Known limits: margins from component rules (not utilities) on the gap axis are
// overridden, a child's own right and bottom margins too where the stand-in sets
// them (reverse and wrapping containers); a wrapping container's own right and
// bottom margins are replaced; hidden first children still count.
import type { AtRule, ChildNode, Declaration, Root, Rule } from 'postcss';
import { splitWords } from './css-text';
import { postcss } from './postcss';
import { parsesInM63 } from './selectors';

export const NO_FLEX_GAP_CLASS = 'no-flex-gap';

/** The gap a child's container asks for, set on the child itself so it never inherits. */
const ROW_GAP_VAR = '--legacy-row-gap';
const COLUMN_GAP_VAR = '--legacy-column-gap';
/** A margin utility's own top and left margin, added to the gap. */
const OWN_TOP_VAR = '--legacy-own-mt';
const OWN_LEFT_VAR = '--legacy-own-ml';
/** Set by legacy/prelude/70-flex-gap-text.js on an element right after / before a text node. */
const AFTER_TEXT = '[data-legacy-after-text]';
const BEFORE_TEXT = '[data-legacy-before-text]';

const OLD_GRID_NAMES: Record<string, string> = {
  gap: 'grid-gap',
  'row-gap': 'grid-row-gap',
  'column-gap': 'grid-column-gap',
};

type Kind = 'row-default' | 'row' | 'row-reverse' | 'column' | 'column-reverse' | 'wrap';

interface GapRule {
  selector: string;
  media: string;
  row: string | null;
  column: string | null;
}

interface FlexRule {
  selector: string;
  media: string;
  kind: Kind;
}

/** A selector that is one class, as Tailwind writes its utilities. */
const SINGLE_CLASS = /^\.(?:\\.|[^\s.#[\]:>+~,()\\])+$/;

/** grid-gap in front of gap, and so on. */
export function addOldGridNames(decl: Declaration): void {
  const oldName = OLD_GRID_NAMES[decl.prop.toLowerCase()];
  if (oldName) decl.cloneBefore({ prop: oldName });
}

/** The media query a rule sits in: '' at the top, null inside anything else. */
function mediaOf(rule: Rule): string | null {
  const parent = rule.parent;
  if (!parent) return null;
  if (parent.type === 'root') return '';
  if (parent.type === 'atrule' && (parent as AtRule).name === 'media' && parent.parent?.type === 'root')
    return (parent as AtRule).params;
  return null;
}

function flexKind(prop: string, value: string): Kind | null {
  const v = value.trim().toLowerCase();
  if (prop === 'display' && (v === 'flex' || v === 'inline-flex')) return 'row-default';
  if (prop === 'flex-direction' && ['row', 'row-reverse', 'column', 'column-reverse'].includes(v))
    return v as Kind;
  if (prop === 'flex-wrap' && (v === 'wrap' || v === 'wrap-reverse')) return 'wrap';
  return null;
}

interface Collected {
  gaps: GapRule[];
  flexes: FlexRule[];
  /** Margin utilities: one class, setting margin-top / margin-left. */
  margins: Rule[];
  /** Rules that make their own flex container with a gap (not Tailwind classes, e.g. sonner's toasts). */
  ownFlexGaps: { gap: GapRule; kind: Kind }[];
}

/** The kind of container a rule's own flex declarations make: wrapping wins, then direction. */
function ownKind(kinds: Kind[]): Kind | null {
  if (!kinds.includes('row-default')) return null;
  if (kinds.includes('wrap')) return 'wrap';
  return kinds.find((kind) => kind !== 'row-default') ?? 'row-default';
}

function collect(root: Root): Collected {
  const found: Collected = { gaps: [], flexes: [], margins: [], ownFlexGaps: [] };
  root.walkRules((rule) => {
    const media = mediaOf(rule);
    if (media === null) return;
    let row: string | null = null;
    let column: string | null = null;
    const kinds: Kind[] = [];
    rule.each((node) => {
      if (node.type !== 'decl') return;
      const prop = node.prop.toLowerCase();
      if (prop === 'gap') {
        const [first, second = first] = node.value.trim().split(/\s+/);
        row = first;
        column = second;
      } else if (prop === 'row-gap') row = node.value.trim();
      else if (prop === 'column-gap') column = node.value.trim();
      const kind = flexKind(prop, node.value);
      if (kind) kinds.push(kind);
    });
    if (SINGLE_CLASS.test(rule.selector.trim())) {
      for (const kind of kinds) found.flexes.push({ selector: rule.selector.trim(), media, kind });
      if (Object.keys(ownMargins(rule)).length) found.margins.push(rule);
    }
    if (row === null && column === null) return;
    const kind = ownKind(kinds);
    for (const selector of rule.selectors) {
      if (!parsesInM63(selector)) continue;
      const gap = { selector, media, row, column };
      found.gaps.push(gap);
      if (kind) found.ownFlexGaps.push({ gap, kind });
    }
  });
  return found;
}

/** `0` -> `0px`: calc() can't add a unitless zero to a length. */
function length(value: string): string {
  return value.trim() === '0' ? '0px' : value.trim();
}

/**
 * A margin utility's own top and left margin, e.g. `.my-1{margin-top:.25rem;
 * margin-bottom:.25rem}` -> { top: '.25rem' }, `.m-2{margin:.5rem}` -> top and left
 * '.5rem'. Auto margins are left out: autoMarginRules() restores those.
 */
function ownMargins(rule: Rule): { top?: string; left?: string } {
  const own: { top?: string; left?: string } = {};
  rule.each((node) => {
    if (node.type !== 'decl' || node.important) return;
    const prop = node.prop.toLowerCase();
    if (prop === 'margin') {
      const parts = splitWords(node.value);
      own.top = parts[0];
      own.left = parts[3] ?? parts[1] ?? parts[0];
    } else if (prop === 'margin-top') own.top = node.value;
    else if (prop === 'margin-left') own.left = node.value;
  });
  // Negative margins (-mt-2...) are left out too, to keep the stylesheet small (half
  // the margin utilities are negative): such a child gets the gap alone, as before.
  for (const side of ['top', 'left'] as const) {
    const value = own[side];
    if (value === undefined || /auto/i.test(value) || value.trim().startsWith('-')) delete own[side];
    else own[side] = length(value);
  }
  return own;
}

/**
 * The margins standing in for gap in a container of this kind. With `keepOwn`, each
 * child's own top and left margin (from its margin utility) is kept: added to the
 * gap on the gap axis, kept as it is on the other. Without, those are 0px.
 * Example, column, keepOwn: margin-top: calc(var(--legacy-row-gap) + var(--legacy-own-mt));
 * margin-left: var(--legacy-own-ml).
 */
function marginsFor(kind: Kind, row: string, column: string, keepOwn: boolean): [string, string][] {
  const ownTop = keepOwn ? `var(${OWN_TOP_VAR})` : '0px';
  const ownLeft = keepOwn ? `var(${OWN_LEFT_VAR})` : '0px';
  const plusTop = keepOwn ? `calc(${row} + ${ownTop})` : row;
  const plusLeft = keepOwn ? `calc(${column} + ${ownLeft})` : column;
  switch (kind) {
    case 'row-default':
      return [['margin-left', plusLeft]];
    case 'row':
      return [['margin-left', plusLeft], ['margin-top', ownTop]];
    case 'row-reverse':
      return [['margin-right', column], ['margin-left', ownLeft], ['margin-top', ownTop]];
    case 'column':
      return [['margin-top', plusTop], ['margin-left', ownLeft]];
    case 'column-reverse':
      return [['margin-bottom', row], ['margin-left', ownLeft], ['margin-top', ownTop]];
    case 'wrap':
      return [['margin-right', column], ['margin-bottom', row], ['margin-left', ownLeft], ['margin-top', ownTop]];
  }
}

/** The margin a child right before a text node gets, or null where none is needed. */
function beforeTextMargins(kind: Kind, row: string, column: string): [string, string][] | null {
  if (kind === 'row-default' || kind === 'row') return [['margin-right', column]];
  if (kind === 'column') return [['margin-bottom', row]];
  return null;
}

function marginRule(selector: string, margins: [string, string][]): Rule {
  return postcss.rule({
    selector,
    nodes: margins.map(([prop, value]) => postcss.decl({ prop, value })),
  });
}

function inMedia(media: string, rule: Rule): ChildNode {
  if (!media) return rule;
  const block = postcss.atRule({ name: 'media', params: media });
  block.append(rule);
  return block;
}

/** Auto margins on children push things apart; the stand-in must not take that away. */
function autoMarginRules(): Rule[] {
  const container = `.${NO_FLEX_GAP_CLASS} [class*="gap-"]`;
  const left = ['ml-auto', 'mx-auto', 'm-auto'].map((c) => `${container}>.${c}`);
  const top = ['mt-auto', 'my-auto', 'm-auto'].map((c) => `${container}>.${c}`);
  return [
    postcss.rule({ selectors: left, nodes: [postcss.decl({ prop: 'margin-left', value: 'auto' })] }),
    postcss.rule({ selectors: top, nodes: [postcss.decl({ prop: 'margin-top', value: 'auto' })] }),
  ];
}

/**
 * Every child of a gap class starts with no gap and no own margin; gap classes and
 * margin utilities later override that. One class plus `>*` weighs the same as a
 * utility class, so it goes first in the stylesheet and every utility after it wins.
 * Not scoped under html.no-flex-gap, which would outweigh the utilities; the
 * variables do nothing on their own.
 */
function childDefaultsRule(): Rule {
  return marginRule('[class*="gap-"]>*', [
    [ROW_GAP_VAR, '0px'],
    [COLUMN_GAP_VAR, '0px'],
    [OWN_TOP_VAR, '0px'],
    [OWN_LEFT_VAR, '0px'],
  ]);
}

/** After @charset and @import, which must stay first. */
function prependRule(root: Root, rule: Rule): void {
  let last: ChildNode | undefined;
  root.each((node) => {
    if (node.type === 'atrule' && /^(charset|import)$/i.test((node as AtRule).name)) last = node;
    else return false;
  });
  if (last) last.after(rule);
  else root.prepend(rule);
}

/** Each margin utility also states its own top and left margin, e.g. `.my-1{...;--legacy-own-mt:.25rem}`. */
function addOwnMarginVariables(margins: Rule[]): void {
  for (const rule of margins) {
    const own = ownMargins(rule);
    if (own.top !== undefined) rule.append(postcss.decl({ prop: OWN_TOP_VAR, value: own.top }));
    if (own.left !== undefined) rule.append(postcss.decl({ prop: OWN_LEFT_VAR, value: own.left }));
  }
}

/** The gap sizes each gap class hands to its children, e.g. `.no-flex-gap .gap-2>*{--legacy-row-gap:.5rem;...}`. */
function gapVariableRules(gaps: GapRule[]): ChildNode[] {
  const nodes: ChildNode[] = [];
  for (const gap of gaps) {
    const sizes: [string, string][] = [];
    if (gap.row !== null) sizes.push([ROW_GAP_VAR, length(gap.row)]);
    if (gap.column !== null) sizes.push([COLUMN_GAP_VAR, length(gap.column)]);
    nodes.push(inMedia(gap.media, marginRule(`.${NO_FLEX_GAP_CLASS} ${gap.selector}>*`, sizes)));
  }
  return nodes;
}

/** The children's margins for each flex class, e.g. `.no-flex-gap .flex-col[class*="gap-"]>*+*{...}`. */
function flexMarginRules(flexes: FlexRule[]): ChildNode[] {
  const row = `var(${ROW_GAP_VAR})`;
  const column = `var(${COLUMN_GAP_VAR})`;
  const nodes: ChildNode[] = [];
  // Default rows first, then explicit directions, then wrapping, so later ones win.
  const order: Kind[][] = [['row-default'], ['row', 'row-reverse', 'column', 'column-reverse'], ['wrap']];
  for (const kinds of order) {
    for (const flex of flexes.filter((f) => kinds.includes(f.kind))) {
      const container = `.${NO_FLEX_GAP_CLASS} ${flex.selector}[class*="gap-"]`;
      // Text beside children only for flex classes without a breakpoint, to keep it small.
      const besideText = flex.media === '' && flex.kind !== 'wrap';
      const selectors = flex.kind === 'wrap' ? [`${container}>*`] : [`${container}>*+*`];
      if (besideText) selectors.push(`${container}>${AFTER_TEXT}`);
      const rule = marginRule(selectors.join(','), marginsFor(flex.kind, row, column, true));
      nodes.push(inMedia(flex.media, rule));
      const beforeText = besideText ? beforeTextMargins(flex.kind, row, column) : null;
      if (beforeText) nodes.push(marginRule(`${container}>${BEFORE_TEXT}`, beforeText));
    }
  }
  return nodes;
}

/** `.5rem` -> `-.5rem`, anything else -> calc(-1 * value). */
function negative(value: string): string {
  const v = length(value);
  if (/^[\d.]+[a-z%]*$/i.test(v)) return `-${v}`;
  return `calc(-1 * ${v})`;
}

/**
 * A wrapping container takes back the gap its children put after the last row and
 * column, e.g. `.no-flex-gap .flex-wrap.gap-2{margin-right:-.5rem;margin-bottom:-.5rem}`.
 * Only for the plain .flex-wrap class and gap utilities (one class each), to keep it small.
 */
function wrapContainerRules(flexes: FlexRule[], gaps: GapRule[]): ChildNode[] {
  const nodes: ChildNode[] = [];
  for (const wrap of flexes.filter((f) => f.selector === '.flex-wrap' && f.media === '')) {
    for (const gap of gaps.filter((g) => SINGLE_CLASS.test(g.selector))) {
      const margins: [string, string][] = [];
      if (gap.column !== null) margins.push(['margin-right', negative(gap.column)]);
      if (gap.row !== null) margins.push(['margin-bottom', negative(gap.row)]);
      nodes.push(inMedia(gap.media, marginRule(`.${NO_FLEX_GAP_CLASS} ${wrap.selector}${gap.selector}`, margins)));
    }
  }
  return nodes;
}

/**
 * Adds the flex gap stand-in: one rule at the top, own-margin variables, the rest at
 * the end. The utility part only goes into a stylesheet with gap utilities (the
 * app's): sonner's stylesheet comes later on the page, and its own child defaults
 * would undo the app's margin utilities.
 */
export function appendFlexGapStandIn(root: Root): void {
  const { gaps, flexes, margins, ownFlexGaps } = collect(root);
  if (!gaps.length) return;
  if (gaps.some((gap) => SINGLE_CLASS.test(gap.selector))) {
    prependRule(root, childDefaultsRule());
    addOwnMarginVariables(margins);
    root.append(...gapVariableRules(gaps));
    root.append(...flexMarginRules(flexes));
    root.append(...wrapContainerRules(flexes, gaps));
  }
  for (const { gap, kind } of ownFlexGaps) {
    const margins = marginsFor(kind, length(gap.row ?? '0px'), length(gap.column ?? '0px'), false);
    const children = kind === 'wrap' ? '>*' : '>*+*';
    root.append(inMedia(gap.media, marginRule(`.${NO_FLEX_GAP_CLASS} ${gap.selector}${children}`, margins)));
  }
  root.append(...autoMarginRules());
}
