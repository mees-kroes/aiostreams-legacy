// Lowers a finished stylesheet for Chromium 56 / 63. Runs on the minified CSS the
// build emits (and on index.html's inline <style>), after lightningcss, so no
// later step can merge a stand-in away. Each step is in its own module.
import type { AtRule, Declaration, Node, Root, Rule } from 'postcss';
import { addMaskCompositeStandIn, aspectRatioStandIn, backdropStandIn } from './boxes';
import { commaChannels, lowerColors } from './colors';
import { addOldGridNames, appendFlexGapStandIn } from './flex-gap';
import { addGridFallbacks } from './grid';
import { copyReducedMotion } from '../lite/reduced-motion';
import { postcss } from './postcss';
import { lowerSelectorList, parsesInM56 } from './selectors';
import {
  insetLonghands,
  lowerValue,
  missingFeatures,
  overflowStandIn,
  textDecorationLineStandIn,
} from './values';

function insideKeyframes(node: Node): boolean {
  for (let parent = node.parent; parent; parent = parent.parent) {
    if (parent.type === 'atrule' && /keyframes$/i.test((parent as AtRule).name)) return true;
  }
  return false;
}

function allDecls(root: Root): Declaration[] {
  const decls: Declaration[] = [];
  root.walkDecls((decl) => {
    decls.push(decl);
  });
  return decls;
}

function allRules(root: Root): Rule[] {
  const rules: Rule[] = [];
  root.walkRules((rule) => {
    if (!insideKeyframes(rule)) rules.push(rule);
  });
  return rules;
}

/** Channel variables in comma form, and every colour function to match. */
function lowerAllColors(root: Root): void {
  const decls = allDecls(root);
  // Only variables used as a whole colour's channels, as in rgb(var(--x) / 1).
  const used = new Set<string>();
  for (const decl of decls) {
    for (const match of decl.value.matchAll(/(?:rgb|hsl)a?\(\s*var\(\s*(--[\w-]+)\s*\)\s*[/)]/gi))
      used.add(match[1]);
  }
  const channelVars = new Set<string>();
  for (const decl of decls) {
    if (!used.has(decl.prop)) continue;
    const commas = commaChannels(decl.value);
    if (commas === null) continue;
    decl.value = commas;
    channelVars.add(decl.prop);
  }
  for (const decl of decls) {
    const lowered = lowerColors(decl.value, channelVars);
    if (lowered !== decl.value) decl.value = lowered;
  }
}

/** Selectors emitted one-per-rule: anything M56 rejects plus ::-webkit-input-placeholder. */
function isIsolatedSelector(selector: string): boolean {
  return !parsesInM56(selector) || /::-webkit-input-placeholder\b/i.test(selector);
}

/** Rewrites selectors; any M56 still can't parse goes into a rule of its own. */
function lowerAllSelectors(root: Root): void {
  for (const rule of allRules(root)) {
    const lowered = lowerSelectorList(rule.selector);
    const parsed = lowered.filter((selector) => !isIsolatedSelector(selector));
    const isolated = lowered.filter(isIsolatedSelector);
    const groups = parsed.length ? [parsed.join(','), ...isolated] : isolated;
    if (groups[0] !== rule.selector) rule.selector = groups[0];
    let previous = rule;
    for (const selector of groups.slice(1)) previous = previous.cloneAfter({ selector });
  }
}

/** A stand-in value for each declaration M63 can't use. */
function addValueStandIns(root: Root): void {
  // Values with var() always parse, so a stand-in in front would never be used:
  // those go into an @supports block after their rule instead.
  const deferred = new Map<Rule, { decls: Declaration[]; tests: Set<string> }>();
  for (const decl of allDecls(root)) {
    const longhands = insetLonghands(decl.prop, decl.value);
    if (longhands) {
      for (const [prop, value] of longhands) decl.cloneBefore({ prop, value });
      continue;
    }
    const overflow = overflowStandIn(decl.prop, decl.value);
    if (overflow) {
      decl.cloneBefore({ value: overflow });
      continue;
    }
    const textDeco = textDecorationLineStandIn(decl.prop, decl.value);
    if (textDeco) {
      decl.cloneBefore({ prop: 'text-decoration', value: textDeco });
      continue;
    }
    const tests = missingFeatures(decl.value);
    if (!tests.length) continue;
    const lowered = lowerValue(decl.value);
    if (lowered === decl.value || missingFeatures(lowered).length) continue;
    const needsSupports = decl.prop.startsWith('--') || /var\(/i.test(decl.value);
    if (!needsSupports) {
      decl.cloneBefore({ value: lowered });
      continue;
    }
    const rule = decl.parent;
    if (!rule || rule.type !== 'rule' || insideKeyframes(rule)) continue;
    const entry = deferred.get(rule as Rule) ?? { decls: [], tests: new Set<string>() };
    entry.decls.push(decl.clone({ value: lowered }));
    for (const test of tests) entry.tests.add(test);
    deferred.set(rule as Rule, entry);
  }
  for (const [rule, { decls, tests }] of deferred) {
    const block = postcss.atRule({ name: 'supports', params: `not (${[...tests].join(' and ')})` });
    block.append(postcss.rule({ selector: rule.selector, nodes: decls }));
    rule.after(block);
  }
}

/** aspect-ratio and backdrop-filter stand-ins after their rules; mask-composite in place. */
function addBoxStandIns(root: Root): void {
  for (const rule of allRules(root)) addMaskCompositeStandIn(rule);
  const blurred = new Set<Rule>();
  for (const decl of allDecls(root)) {
    const rule = decl.parent;
    if (!rule || rule.type !== 'rule' || insideKeyframes(rule)) continue;
    const prop = decl.prop.toLowerCase();
    if (prop === 'aspect-ratio') {
      const standIn = aspectRatioStandIn(rule as Rule, decl.value);
      if (standIn) rule.after(standIn);
    } else if (/^(-webkit-)?backdrop-filter$/.test(prop) && decl.value.trim() !== 'none') {
      if (blurred.has(rule as Rule)) continue;
      blurred.add(rule as Rule);
      rule.after(backdropStandIn(rule as Rule));
    }
  }
}

function addGapStandIns(root: Root): void {
  for (const decl of allDecls(root)) {
    if (!insideKeyframes(decl)) addOldGridNames(decl);
  }
  appendFlexGapStandIn(root);
}

/** The stylesheet text with every Chromium 56 / 63 stand-in added. */
export function lowerStylesheet(css: string): string {
  const root = postcss.parse(css);
  // First, so the lite copies get every stand-in below too (legacy/LITE-MODE.md).
  copyReducedMotion(root);
  lowerAllColors(root);
  lowerAllSelectors(root);
  addValueStandIns(root);
  addBoxStandIns(root);
  addGapStandIns(root);
  addGridFallbacks(root);
  return root.toString();
}
