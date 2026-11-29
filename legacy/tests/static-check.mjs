// Static test of a staged app folder: do the built JS and CSS contain anything that
// Chromium 63 cannot parse or does not have? Prints one line per item with a count.
// Usage: node static-check.mjs <staged app folder>   Exit code 0 = PASS, 1 = FAIL.
// JS counts come from the syntax tree (acorn), so they are exact; the CSS colour count
// is a text match. static/webgpu-player is skipped: it only runs where WebGPU exists,
// which Chromium 63 never has (legacy/harness/scan.mjs skips it for the same reason).
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { parse } from 'acorn';

function filesUnder(dir) {
  const files = [];
  for (const name of readdirSync(dir, { recursive: true })) {
    const path = join(dir, name);
    if (statSync(path).isFile()) files.push(path);
  }
  return files.sort();
}

function parseFile(text, ecmaVersion) {
  const options = { ecmaVersion, sourceType: 'script', allowHashBang: true };
  try {
    return parse(text, options);
  } catch {
    try {
      return parse(text, { ...options, sourceType: 'module' });
    } catch (error) {
      return { error: error.message };
    }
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
 * True when a BigInt( call only runs where BigInt exists: inside a try block, or in
 * the "yes" branch of an if, ?: or && whose condition mentions BigInt.
 */
function isGuarded(text, ancestors, node) {
  let child = node;
  for (let i = ancestors.length - 1; i >= 0; i--) {
    const parent = ancestors[i];
    if (parent.type === 'TryStatement' && parent.block === child) return true;
    if ((parent.type === 'IfStatement' || parent.type === 'ConditionalExpression') &&
        parent.consequent === child && mentionsBigInt(text, parent.test)) return true;
    if (parent.type === 'LogicalExpression' && parent.operator === '&&' &&
        parent.right === child && mentionsBigInt(text, parent.left)) return true;
    child = parent;
  }
  return false;
}

const PROPERTY_ESCAPE = /\\[pP]\{/;

/** Space-separated rgb()/hsl() with a slash, like rgb(0 0 0 / 0.5) or rgb(var(--c) / 0.5). */
function countSlashColors(text) {
  let count = 0;
  const calls = text.match(/\b(?:rgba?|hsla?)\((?:[^()]|\([^()]*\))*\)/g) || [];
  for (const call of calls) {
    const inside = call.slice(call.indexOf('(') + 1, -1).replace(/\([^()]*\)/g, '');
    if (inside.includes('/') && !inside.includes(',')) count++;
  }
  return count;
}

function newCounter(label, level) {
  return { label, level, total: 0, where: [] };
}

function add(counter, file, n) {
  if (!n) return;
  counter.total += n;
  counter.where.push(`${file}:${n}`);
}

function scanJs(files, root, counters) {
  for (const file of files) {
    const name = relative(root, file);
    const text = readFileSync(file, 'utf8');
    const old = parseFile(text, 2018);
    if (old.error) add(counters.parse, name, 1);
    const tree = parseFile(text, 'latest');
    if (tree.error) {
      add(counters.unreadable, name, 1);
      continue;
    }
    const counts = { bigint: 0, call: 0, regex: 0, string: 0, chain: 0, nullish: 0, color: 0 };
    walk(tree, (node, ancestors) => {
      if (node.type === 'Literal' && node.bigint !== undefined) counts.bigint++;
      if (node.type === 'Literal' && node.regex && PROPERTY_ESCAPE.test(node.regex.pattern)) counts.regex++;
      if (node.type === 'Literal' && typeof node.value === 'string') {
        if (PROPERTY_ESCAPE.test(node.value)) counts.string++;
        counts.color += countSlashColors(node.value);
      }
      if (node.type === 'TemplateElement') counts.color += countSlashColors(node.value.cooked || '');
      if (node.type === 'CallExpression' && node.callee.type === 'Identifier' &&
          node.callee.name === 'BigInt' && !isGuarded(text, ancestors, node)) counts.call++;
      if (node.type === 'ChainExpression') counts.chain++;
      if ((node.type === 'LogicalExpression' && node.operator === '??') ||
          (node.type === 'AssignmentExpression' && node.operator === '??=')) counts.nullish++;
    });
    add(counters.bigint, name, counts.bigint);
    add(counters.call, name, counts.call);
    add(counters.regex, name, counts.regex);
    add(counters.string, name, counts.string);
    add(counters.chain, name, counts.chain);
    add(counters.nullish, name, counts.nullish);
    add(counters.jsColor, name, counts.color);
  }
}

/** A file's CSS: the whole file, or for HTML only its <style> blocks. */
function cssOf(file) {
  const text = readFileSync(file, 'utf8');
  if (!file.endsWith('.html')) return text;
  return (text.match(/<style[^>]*>[\s\S]*?<\/style>/g) || []).join('\n');
}

function scanCss(files, root, counters) {
  for (const file of files) {
    const name = relative(root, file);
    const text = cssOf(file);
    add(counters.cssColor, name, countSlashColors(text));
    add(counters.reducedMotion, name, (text.match(/@media[^{]*prefers-reduced-motion/g) || []).length);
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
    parse: newCounter('JS files that do not parse as ES2018 (newer syntax than Chromium 63 knows)'),
    unreadable: newCounter('JS files that do not parse at all'),
    bigint: newCounter('0n BigInt literals (Chromium 67+)'),
    call: newCounter('BigInt( calls outside a guard (Chromium 67+)'),
    regex: newCounter('\\p{ in a regex literal (Chromium 64+)'),
    string: newCounter('\\p{ in a string, for new RegExp (Chromium 64+)'),
    chain: newCounter('?. optional chaining left over (Chromium 80+)'),
    nullish: newCounter('?? nullish operator left over (Chromium 80+)'),
    jsColor: newCounter('space-separated rgb()/hsl() with a slash, in JS strings (Chromium 65+)'),
    cssColor: newCounter('space-separated rgb()/hsl() with a slash, in CSS (Chromium 65+)'),
    reducedMotion: newCounter('@media (prefers-reduced-motion) rules (Chromium 63 skips them; fine)', 'info'),
  };
  console.log(`  ${js.length} JS files, ${css.length} CSS/HTML files in ${folder}`);
  scanJs(js, folder, counters);
  scanCss(css, folder, counters);
  for (const counter of Object.values(counters)) printCounter(counter);
  const failed = Object.values(counters).some((c) => c.level !== 'info' && c.total > 0);
  process.exit(failed ? 1 : 0);
}

main();
