// Static test of a staged app folder: do the built JS and CSS contain anything that
// Chromium 56 (Tizen 4.0) cannot parse or does not have? Prints one line per item with a count.
// Usage: node static-check.mjs <staged app folder>   Exit code 0 = PASS, 1 = FAIL.
// JS counts come from the syntax tree (acorn) and CSS counts from the PostCSS AST, so they
// are exact. static/webgpu-player is skipped (only runs where WebGPU exists). Known-unsupported
// jassub-worker files (ASS/SSA wasm renderer, unused by AVPlay) are reported as INFO.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'acorn';

const postcss = createRequire(new URL('../../packages/web/package.json', import.meta.url))('postcss');

function filesUnder(dir) {
  const files = [];
  for (const name of readdirSync(dir, { recursive: true })) {
    const path = join(dir, name);
    if (statSync(path).isFile()) files.push(path);
  }
  return files.sort();
}

function isJassubWorker(relName) {
  return /(?:^|\/)(?:static\/assets|static\/js\/async)\/jassub-worker[^/]*\.js$/.test(relName);
}

/** Classic script parse only (no module fallback: Chromium 56 lacks ES modules). */
function parseScript(text, ecmaVersion) {
  try {
    return parse(text, { ecmaVersion, sourceType: 'script', allowHashBang: true });
  } catch (error) {
    return { error: error.message };
  }
}

/** Diagnostic latest-syntax parse (falls back to module only for AST counting after ES2017 script check fails). */
function parseDiagnostic(text) {
  const asScript = parseScript(text, 'latest');
  if (!asScript.error) return asScript;
  try {
    return parse(text, { ecmaVersion: 'latest', sourceType: 'module', allowHashBang: true });
  } catch (error) {
    return { error: error.message };
  }
}

/** Calls visit(node, ancestors) on every node of the tree. */
function walk(node, visit, ancestors = []) {
  visit(node, ancestors);
  const inner = ancestors.concat([node]);
  for (const key of Object.keys(node)) {
    const value = node[key];
    if (Array.isArray(value)) {
      for (const item of value) if (item && typeof item.type === 'string') walk(item, visit, inner);
    } else if (value && typeof value.type === 'string') {
      walk(value, visit, inner);
    }
  }
}

function mentionsBigInt(text, node) {
  return node && /BigInt/.test(text.slice(node.start, node.end));
}

/**
 * True when a BigInt( call is inside core-js's internal to-big-int helper
 * (only invoked by BigInt TypedArray/DataView entrypoints, never at startup).
 */
function isCoreJsToBigInt(text, ancestors) {
  for (let i = ancestors.length - 1; i >= 0; i--) {
    const parent = ancestors[i];
    if (parent.type === 'FunctionExpression' || parent.type === 'FunctionDeclaration') {
      const body = text.slice(parent.start, parent.end);
      return body.includes("Can't convert number to bigint") && body.length < 300;
    }
  }
  return false;
}

/**
 * True when a BigInt( call only runs where BigInt exists: inside a try block, or in
 * the "yes" branch of an if, ?: or && whose condition mentions BigInt.
 */
function isGuarded(text, ancestors, node) {
  let child = node;
  for (let i = ancestors.length - 1; i >= 0; i--) {
    const parent = ancestors[i];
    if (parent.type === 'TryStatement' && parent.block === child) return true;
    if (
      (parent.type === 'IfStatement' || parent.type === 'ConditionalExpression') &&
      parent.consequent === child &&
      mentionsBigInt(text, parent.test)
    )
      return true;
    if (
      parent.type === 'LogicalExpression' &&
      parent.operator === '&&' &&
      parent.right === child &&
      mentionsBigInt(text, parent.left)
    )
      return true;
    child = parent;
  }
  return false;
}

export function hasTrailingComma(slice) {
  const tokens = slice.replace(/\/\/[^\r\n]*|\/\*[\s\S]*?\*\/|\s+/g, '');
  const head = tokens.includes('=>') ? tokens.slice(0, tokens.indexOf('=>')) : tokens;
  return head.endsWith(',)');
}

const PROPERTY_ESCAPE = /\\[pP]\{/;
const NAMED_GROUP = /\(\?<[A-Za-z_$]/;
const HEX_48 = /(?<![\w-])#[0-9a-fA-F]{4}(?:[0-9a-fA-F]{4})?(?![0-9a-fA-F\w-])/g;

/** Space-separated rgb()/hsl() with a slash, like rgb(0 0 0 / 0.5) or rgb(var(--c) / 0.5). */
function countSlashColors(text, { stripTailwindClassTokens = false } = {}) {
  const cleaned = stripTailwindClassTokens ? text.replace(/(?:^|[\s:-])\[[^\s\]]+\]/g, ' ') : text;
  let count = 0;
  const calls = cleaned.match(/\b(?:rgba?|hsla?)\((?:[^()]|\([^()]*\))*\)/g) || [];
  for (const call of calls) {
    if (call.includes('<alpha-value>')) continue;
    const inside = call.slice(call.indexOf('(') + 1, -1).replace(/\([^()]*\)/g, '');
    if (inside.includes('/') && !inside.includes(',')) count++;
  }
  return count;
}

/** Top-level comma split of a CSS selector list (respects (), [], quotes). */
function splitSelectors(list) {
  const parts = [];
  let depth = 0;
  let quote = '';
  let start = 0;
  for (let i = 0; i < list.length; i++) {
    const ch = list[i];
    if (quote) {
      if (ch === '\\') i++;
      else if (ch === quote) quote = '';
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === '(' || ch === '[') {
      depth++;
    } else if (ch === ')' || ch === ']') {
      depth--;
    } else if (ch === ',' && depth === 0) {
      parts.push(list.slice(start, i).trim());
      start = i + 1;
    }
  }
  parts.push(list.slice(start).trim());
  return parts.filter(Boolean);
}

function newCounter(label, level) {
  return { label, level, total: 0, where: [] };
}

function add(counter, file, n) {
  if (!n) return;
  counter.total += n;
  counter.where.push(`${file}:${n}`);
}

export function scanJsText(text) {
  const old = parseScript(text, 2017);
  const tree = parseDiagnostic(text);
  const counts = {
    parse: old.error ? 1 : 0,
    unreadable: tree.error ? 1 : 0,
    importExpr: 0,
    dotAll: 0,
    objSpreadRest: 0,
    forAwait: 0,
    asyncGen: 0,
    trailingComma: 0,
    bigint: 0,
    call: 0,
    coreJsBigInt: 0,
    regex: 0,
    regexNamed: 0,
    string: 0,
    chain: 0,
    nullish: 0,
    color: 0,
  };
  if (tree.error) return counts;
  walk(tree, (node, ancestors) => {
    if (node.type === 'ImportExpression') counts.importExpr++;
    if (node.type === 'ObjectExpression') {
      for (const prop of node.properties) if (prop.type === 'SpreadElement') counts.objSpreadRest++;
    }
    if (node.type === 'ObjectPattern') {
      for (const prop of node.properties) if (prop.type === 'RestElement') counts.objSpreadRest++;
    }
    if (node.type === 'ForOfStatement' && node.await) counts.forAwait++;
    if (
      (node.type === 'FunctionDeclaration' || node.type === 'FunctionExpression') &&
      node.async &&
      node.generator
    ) {
      counts.asyncGen++;
    }
    if (
      (node.type === 'FunctionDeclaration' ||
        node.type === 'FunctionExpression' ||
        node.type === 'ArrowFunctionExpression') &&
      node.params.length > 0
    ) {
      const last = node.params[node.params.length - 1];
      if (hasTrailingComma(text.slice(last.end, node.body.start))) counts.trailingComma++;
    }
    if ((node.type === 'CallExpression' || node.type === 'NewExpression') && node.arguments.length > 0) {
      const last = node.arguments[node.arguments.length - 1];
      if (hasTrailingComma(text.slice(last.end, node.end))) counts.trailingComma++;
    }
    if (node.type === 'Literal' && node.bigint !== undefined) counts.bigint++;
    if (node.type === 'Literal' && node.regex) {
      if (node.regex.flags.includes('s')) counts.dotAll++;
      if (PROPERTY_ESCAPE.test(node.regex.pattern)) counts.regex++;
      if (NAMED_GROUP.test(node.regex.pattern)) counts.regexNamed++;
    }
    if (node.type === 'Literal' && typeof node.value === 'string') {
      if (PROPERTY_ESCAPE.test(node.value)) counts.string++;
      counts.color += countSlashColors(node.value, { stripTailwindClassTokens: true });
    }
    if (node.type === 'TemplateElement') {
      counts.color += countSlashColors(node.value.cooked || '', { stripTailwindClassTokens: true });
    }
    if (
      node.type === 'CallExpression' &&
      node.callee.type === 'Identifier' &&
      node.callee.name === 'BigInt' &&
      !isGuarded(text, ancestors, node)
    ) {
      if (isCoreJsToBigInt(text, ancestors)) counts.coreJsBigInt++;
      else counts.call++;
    }
    if (node.type === 'ChainExpression') counts.chain++;
    if (
      (node.type === 'LogicalExpression' && node.operator === '??') ||
      (node.type === 'AssignmentExpression' && node.operator === '??=')
    ) {
      counts.nullish++;
    }
  });
  return counts;
}

function scanJs(files, root, counters) {
  for (const file of files) {
    const name = relative(root, file);
    if (isJassubWorker(name)) {
      add(counters.jassubInfo, name, 1);
      continue;
    }
    const text = readFileSync(file, 'utf8');
    const counts = scanJsText(text);
    add(counters.parse, name, counts.parse);
    add(counters.unreadable, name, counts.unreadable);
    add(counters.importExpr, name, counts.importExpr);
    add(counters.dotAll, name, counts.dotAll);
    add(counters.objSpreadRest, name, counts.objSpreadRest);
    add(counters.forAwait, name, counts.forAwait);
    add(counters.asyncGen, name, counts.asyncGen);
    add(counters.trailingComma, name, counts.trailingComma);
    add(counters.bigint, name, counts.bigint);
    add(counters.call, name, counts.call);
    add(counters.coreJsBigInt, name, counts.coreJsBigInt);
    add(counters.regex, name, counts.regex);
    add(counters.regexNamed, name, counts.regexNamed);
    add(counters.string, name, counts.string);
    add(counters.chain, name, counts.chain);
    add(counters.nullish, name, counts.nullish);
    add(counters.jsColor, name, counts.color);
  }
}

/** A file's CSS: the whole file, or for HTML only the contents of its <style> blocks. */
function cssOf(file) {
  const text = readFileSync(file, 'utf8');
  if (!file.endsWith('.html')) return text;
  const blocks = [];
  for (const m of text.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/gi)) blocks.push(m[1]);
  return blocks.join('\n');
}

function parentContextKey(rule) {
  const chain = [];
  for (let p = rule.parent; p && p.type !== 'root'; p = p.parent) {
    if (p.type === 'atrule') chain.push(`@${p.name.toLowerCase()} ${p.params.replace(/\s+/g, ' ').trim()}`);
  }
  return chain.reverse().join(' > ');
}

function declsKey(rule) {
  return rule.nodes
    .filter((n) => n.type === 'decl')
    .map((d) => `${d.prop.trim().toLowerCase()}:${d.value.trim()}${d.important ? '!important' : ''}`)
    .join(';');
}

const SCOPED_NO_FOCUS_WITHIN = /(?:^|[^-\w])html\[data-legacy-no-focus-within\]|:root\[data-legacy-no-focus-within\]/i;

export function scanCssText(text) {
  const reducedMotion = (text.match(/@media[^{]*prefers-reduced-motion/g) || []).length;
  const parsed = postcss.parse(text);
  let slashColorCount = 0;
  let hex48Count = 0;
  let unsplitFocusWithin = 0;
  let unscopedNotFocusWithin = 0;
  const webkitPlaceholderKeys = new Set();
  const placeholderRules = [];

  parsed.walkDecls((decl) => {
    slashColorCount += countSlashColors(decl.value);
    const noUrls = decl.value.replace(/url\([^)]*\)/gi, '');
    hex48Count += (noUrls.match(HEX_48) || []).length;
  });

  parsed.walkRules((rule) => {
    const parts = splitSelectors(rule.selector);
    if (parts.length > 1 && parts.some((p) => /:focus-within\b/i.test(p))) {
      unsplitFocusWithin++;
    }
    for (const p of parts) {
      if (/:not\([^)]*\[data-legacy-focus-within\][^)]*\)/i.test(p) && !SCOPED_NO_FOCUS_WITHIN.test(p)) {
        unscopedNotFocusWithin++;
      }
    }
    const hasPlaceholder = parts.some((p) => /::placeholder\b/i.test(p));
    const hasWebkitPlaceholder = parts.some((p) => /::-webkit-input-placeholder\b/i.test(p));
    if (hasPlaceholder) {
      placeholderRules.push({ rule, parts });
    }
    if (hasWebkitPlaceholder && parts.length === 1) {
      webkitPlaceholderKeys.add(`${parentContextKey(rule)}\0${parts[0].trim()}\0${declsKey(rule)}`);
    }
  });

  let uncoveredPlaceholder = 0;
  for (const { rule, parts } of placeholderRules) {
    if (parts.length > 1) {
      uncoveredPlaceholder++;
      continue;
    }
    const companion = parts[0].replace(/::placeholder\b/gi, '::-webkit-input-placeholder').trim();
    const key = `${parentContextKey(rule)}\0${companion}\0${declsKey(rule)}`;
    if (!webkitPlaceholderKeys.has(key)) uncoveredPlaceholder++;
  }

  return {
    reducedMotion,
    cssColor: slashColorCount,
    hex48: hex48Count,
    placeholder: uncoveredPlaceholder,
    focusWithin: unsplitFocusWithin,
    unscopedFocusWithin: unscopedNotFocusWithin,
  };
}

function scanCss(files, root, counters) {
  for (const file of files) {
    const name = relative(root, file);
    const counts = scanCssText(cssOf(file));
    add(counters.reducedMotion, name, counts.reducedMotion);
    add(counters.cssColor, name, counts.cssColor);
    add(counters.hex48, name, counts.hex48);
    add(counters.placeholder, name, counts.placeholder);
    add(counters.focusWithin, name, counts.focusWithin);
    add(counters.unscopedFocusWithin, name, counts.unscopedFocusWithin);
  }
}

function printCounter(counter) {
  const word = counter.level === 'info' ? 'INFO' : counter.total ? 'FAIL' : 'PASS';
  const top = counter.where.slice(0, 3).join(', ') + (counter.where.length > 3 ? ', ...' : '');
  console.log(`  ${word}  ${String(counter.total).padStart(4)}  ${counter.label}${counter.total ? `   (${top})` : ''}`);
}

function main() {
  const root = process.argv[2];
  if (!root) {
    console.error('Usage: node static-check.mjs <staged app folder>');
    process.exit(2);
  }
  const folder = resolve(root);
  const files = filesUnder(folder).filter((f) => !f.includes('/webgpu-player/'));
  const js = files.filter((f) => f.endsWith('.js'));
  const css = files.filter((f) => f.endsWith('.css') || f.endsWith('.html'));
  const counters = {
    parse: newCounter('JS files that do not parse as classic ES2017 scripts (newer syntax or ES module syntax)'),
    unreadable: newCounter('JS files that do not parse at all'),
    importExpr: newCounter('import(...) dynamic imports (Chromium 63+)'),
    dotAll: newCounter('regex /s dotAll flags (Chromium 62+)'),
    objSpreadRest: newCounter('object spread/rest {...x} (Chromium 60+)'),
    forAwait: newCounter('for await (... of ...) loops (Chromium 63+)'),
    asyncGen: newCounter('async function* generators (Chromium 63+)'),
    trailingComma: newCounter('trailing commas in function params or call arguments (Chromium 58+)'),
    bigint: newCounter('0n BigInt literals (Chromium 67+)'),
    call: newCounter('BigInt( calls outside a guard (Chromium 67+)'),
    regex: newCounter('\\p{ in a regex literal (Chromium 64+)'),
    regexNamed: newCounter('(?<name> named group in a regex literal (Chromium 64+)'),
    string: newCounter('\\p{ in a string, for new RegExp (Chromium 64+)'),
    chain: newCounter('?. optional chaining left over (Chromium 80+)'),
    nullish: newCounter('?? nullish operator left over (Chromium 80+)'),
    jsColor: newCounter('space-separated rgb()/hsl() with a slash, in JS strings (Chromium 65+)'),
    cssColor: newCounter('space-separated rgb()/hsl() with a slash, in CSS (Chromium 65+)'),
    hex48: newCounter('4/8-digit hex colours #rgba / #rrggbbaa in CSS (Chromium 62+)'),
    placeholder: newCounter('unprefixed ::placeholder rules without matching ::-webkit-input-placeholder companion (Chromium 57+)'),
    focusWithin: newCounter('unsplit :focus-within sharing a selector list with other selectors (Chromium 60+)'),
    unscopedFocusWithin: newCounter('unscoped :not([data-legacy-focus-within]) missing html/:root[data-legacy-no-focus-within] (Hard Invariant #2)'),
    coreJsBigInt: newCounter('core-js internal to-big-int helper (dead on M56 unless BigInt APIs called)', 'info'),
    jassubInfo: newCounter('known-unsupported jassub-worker files skipped from strict M56 gate', 'info'),
    reducedMotion: newCounter('@media (prefers-reduced-motion) rules (Chromium 56/63 skip them; fine)', 'info'),
  };
  console.log(`  ${js.length} JS files, ${css.length} CSS/HTML files in ${folder}`);
  scanJs(js, folder, counters);
  scanCss(css, folder, counters);
  for (const counter of Object.values(counters)) printCounter(counter);
  const failed = Object.values(counters).some((c) => c.level !== 'info' && c.total > 0);
  process.exit(failed ? 1 : 0);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
