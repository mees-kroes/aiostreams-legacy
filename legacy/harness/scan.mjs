// Static scan of a built folder for what Chromium 56 (Tizen 4.0) can't parse or lacks.
// Usage: node scan.mjs <folder>
// JS: each file is parsed as ES2017 (acorn) to check parseability, then walked as latest
// so every syntax feature M56 can't parse is counted exactly from the syntax tree. Then
// text patterns for missing APIs are counted.
// CSS: text patterns for features M56 lacks. Text counts are approximate (minified
// code, strings); parse errors and syntax counts are exact.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'acorn';

const JS_PATTERNS = [
  ['BigInt( call [Chrome 67]', /\bBigInt\(/g],
  ['\\p{ unicode property escape, in regex literals and strings [Chrome 64]', /\\\\?[pP]\{/g],
  ['regex named group (?<name>, in regex literals and strings [Chrome 64]', /\(\?<(?![=!])/g],
  ['globalThis [Chrome 71]', /\bglobalThis\b/g],
  ['ResizeObserver [Chrome 64]', /\bResizeObserver\b/g],
  ['AbortController [Chrome 66]', /\bAbortController\b/g],
  ['DOMRect / DOMRectReadOnly [Chrome 61]', /\bDOMRect(?:ReadOnly)?\b/g],
  ['Intl.PluralRules [Chrome 63]', /\bPluralRules\b/g],
  ['Intl.RelativeTimeFormat/ListFormat/DisplayNames/Segmenter', /\b(?:RelativeTimeFormat|ListFormat|DisplayNames|Segmenter)\b/g],
  ['.getAnimations( [Chrome 84]', /\.getAnimations\(/g],
  [':focus-within in selector strings [Chrome 60]', /:focus-within/g],
  [':focus-visible in selector strings [Chrome 86]', /:focus-visible/g],
  [':has( in selector strings [Chrome 105]', /:has\(/g],
  ['space-separated rgb( with slash [Chrome 65]', /rgba?\(\s*[^\s,()]+\s+[^\s,()]+\s+[^\s,()]+\s*\/[^)]*\)/g],
];

const CSS_PATTERNS = [
  ['4/8-digit hex #rgba / #rrggbbaa [Chrome 62]', /(?<![\w-])#[0-9a-fA-F]{4}(?:[0-9a-fA-F]{4})?(?![0-9a-fA-F\w-])/g],
  ['space-separated rgb( with slash [Chrome 65]', /rgba?\(\s*[^,()]+?\s+[^,()]+?\s+[^,()]+?\s*\/[^)]*\)/g],
  ['rgb(var(...) / a) [Chrome 65]', /rgba?\(var\([^)]*\)\s*\/[^)]*\)/g],
  ['display: grid / inline-grid [Chrome 57]', /display:\s*(?:inline-)?grid\b/g],
  ['gap / row-gap / column-gap (flex gap: Chrome 84)', /(?<![\w-])(?:row-|column-)?gap:/g],
  ['aspect-ratio [Chrome 88]', /(?<![\w-])aspect-ratio:/g],
  ['text-decoration-line [Chrome 57]', /(?<![\w-])text-decoration-line:/g],
  ['::placeholder [Chrome 57]', /::placeholder\b/g],
  [':focus-within [Chrome 60]', /:focus-within\b/g],
  [':focus-visible [Chrome 86]', /:focus-visible/g],
  [':is( [Chrome 88]', /:is\(/g],
  [':where( [Chrome 88]', /:where\(/g],
  [':has( [Chrome 105]', /:has\(/g],
  [':not( with a list or nested selector [Chrome 88]', /:not\([^()]*(?:,|\()/g],
  ['inset: [Chrome 87]', /(?<![\w-])inset:/g],
  ['min( / max( / clamp( [Chrome 79]', /(?<![\w-])(?:min|max|clamp)\(/g],
  ['backdrop-filter [Chrome 76]', /(?<![\w-])backdrop-filter:/g],
  ['display: contents [Chrome 65]', /display:\s*contents/g],
  ['dvh / svh / lvh units [Chrome 108]', /\d(?:dvh|svh|lvh|dvw|svw|lvw)\b/g],
  ['@supports', /@supports/g],
  ['@layer [Chrome 99]', /@layer/g],
  ['CSS nesting & [Chrome 112]', /\{[^{}]*(?<!\\)&[^{}]*\{/g],
];

function filesUnder(dir) {
  const files = [];
  for (const name of readdirSync(dir, { recursive: true })) {
    const path = join(dir, name);
    if (statSync(path).isFile()) files.push(path);
  }
  return files.sort();
}

function count(text, pattern) {
  return (text.match(pattern) || []).length;
}

/** A file's text to scan; for an HTML file, only its <style> blocks. */
function textOf(file) {
  const text = readFileSync(file, 'utf8');
  if (!file.endsWith('.html')) return text;
  const blocks = text.match(/<style[^>]*>[\s\S]*?<\/style>/g) || [];
  return blocks.join('\n');
}

export function hasTrailingComma(slice) {
  const tokens = slice.replace(/\/\/[^\r\n]*|\/\*[\s\S]*?\*\/|\s+/g, '');
  const head = tokens.includes('=>') ? tokens.slice(0, tokens.indexOf('=>')) : tokens;
  return head.endsWith(',)');
}

/** Syntax Chromium 56 can't parse, by syntax tree node. */
export const SYNTAX_CHECKS = [
  ['import(...) dynamic import [Chrome 63]', (n) => n.type === 'ImportExpression'],
  ['regex /s dotAll flag [Chrome 62]', (n) => Boolean(n.regex) && n.regex.flags.includes('s')],
  [
    'object spread {...x} [Chrome 60]',
    (n) => n.type === 'ObjectExpression' && n.properties.some((p) => p.type === 'SpreadElement'),
  ],
  [
    'object rest {a, ...r} [Chrome 60]',
    (n) => n.type === 'ObjectPattern' && n.properties.some((p) => p.type === 'RestElement'),
  ],
  ['for await (... of ...) [Chrome 63]', (n) => n.type === 'ForOfStatement' && Boolean(n.await)],
  [
    'async function* generator [Chrome 63]',
    (n) => (n.type === 'FunctionDeclaration' || n.type === 'FunctionExpression') && n.async && n.generator,
  ],
  [
    'trailing comma in function params/calls [Chrome 58]',
    (n, text) => {
      if (
        (n.type === 'FunctionDeclaration' ||
          n.type === 'FunctionExpression' ||
          n.type === 'ArrowFunctionExpression') &&
        n.params.length > 0
      ) {
        return hasTrailingComma(text.slice(n.params[n.params.length - 1].end, n.body.start));
      }
      if ((n.type === 'CallExpression' || n.type === 'NewExpression') && n.arguments.length > 0) {
        return hasTrailingComma(text.slice(n.arguments[n.arguments.length - 1].end, n.end));
      }
      return false;
    },
  ],
  ['BigInt literal 0n [Chrome 67]', (n) => n.type === 'Literal' && n.bigint !== undefined],
  ['optional chaining ?. [Chrome 80]', (n) => n.type === 'ChainExpression'],
  [
    'nullish ?? / ??= [Chrome 80]',
    (n) =>
      (n.type === 'LogicalExpression' && n.operator === '??') ||
      (n.type === 'AssignmentExpression' && n.operator === '??='),
  ],
  ['catch without binding [Chrome 66]', (n) => n.type === 'CatchClause' && n.param === null],
  ['regex literal with \\p{ [Chrome 64]', (n) => Boolean(n.regex) && /\\[pP]\{/.test(n.regex.pattern)],
  ['regex literal with named group [Chrome 64]', (n) => Boolean(n.regex) && /\(\?<(?![=!])/.test(n.regex.pattern)],
];

/** Parsed as a classic script, else as a module (module workers use import.meta). */
function parseTree(text, ecmaVersion) {
  const options = { ecmaVersion, sourceType: 'script', allowHashBang: true };
  try {
    return { tree: parse(text, options) };
  } catch (scriptError) {
    try {
      return { tree: parse(text, { ...options, sourceType: 'module' }), module: true };
    } catch (moduleError) {
      return { error: `as script: ${scriptError.message}; as module: ${moduleError.message}` };
    }
  }
}

/** Calls visit on every node of the tree. */
function walk(node, visit) {
  visit(node);
  for (const key of Object.keys(node)) {
    const value = node[key];
    if (Array.isArray(value)) {
      for (const item of value) if (item && typeof item.type === 'string') walk(item, visit);
    } else if (value && typeof value.type === 'string') {
      walk(value, visit);
    }
  }
}

function scanSyntax(files, root) {
  const totals = SYNTAX_CHECKS.map(() => ({ total: 0, where: [] }));
  let es2017Failures = 0;
  let latestFailures = 0;
  for (const file of files) {
    const text = readFileSync(file, 'utf8');
    const es2017 = parseTree(text, 2017);
    if (es2017.error) {
      es2017Failures++;
      console.log(`  ES2017 parse error (newer syntax than Chromium 56): ${relative(root, file)}: ${es2017.error}`);
    }
    const { tree, error, module } = parseTree(text, 'latest');
    if (module) console.log(`  parsed as a module (import.meta needs Chrome 64 in workers): ${relative(root, file)}`);
    if (error) {
      latestFailures++;
      console.log(`  parse error: ${relative(root, file)}: ${error}`);
      continue;
    }
    const counts = SYNTAX_CHECKS.map(() => 0);
    walk(tree, (node) => {
      SYNTAX_CHECKS.forEach(([, test], i) => {
        if (test(node, text)) counts[i]++;
      });
    });
    counts.forEach((n, i) => {
      if (n) {
        totals[i].total += n;
        totals[i].where.push(`${relative(root, file)}:${n}`);
      }
    });
  }
  console.log(`  files that don't parse as ES2017 (Chromium 56): ${es2017Failures}`);
  console.log(`  files that don't parse at all: ${latestFailures}`);
  SYNTAX_CHECKS.forEach(([label], i) => printCount(label, totals[i].total, totals[i].where));
}

function printCount(label, total, where) {
  const top = where.slice(0, 4).join(', ') + (where.length > 4 ? ', ...' : '');
  console.log(`  ${String(total).padStart(5)}  ${label}${total ? `   (${top})` : ''}`);
}

function scanGroup(title, files, patterns, root, withParse) {
  console.log(`\n== ${title} (${files.length} files)`);
  if (withParse) scanSyntax(files, root);
  for (const [label, pattern] of patterns) {
    let total = 0;
    const where = [];
    for (const file of files) {
      const n = count(textOf(file), pattern);
      if (n) {
        total += n;
        where.push(`${relative(root, file)}:${n}`);
      }
    }
    printCount(label, total, where);
  }
}

function main() {
  const root = process.argv[2];
  if (!root) {
    console.error('Usage: node scan.mjs <folder>');
    process.exit(2);
  }
  const files = filesUnder(root);
  // The webgpu player is served as published and only runs where WebGPU exists, never on M56/M63.
  const isPlayer = (f) => f.includes('/webgpu-player/');
  const js = files.filter((f) => f.endsWith('.js') && !isPlayer(f));
  // index.html carries inline CSS (<style>) that the CSS pipeline never sees.
  const css = files.filter((f) => f.endsWith('.css') || f.endsWith('index.html'));
  scanGroup('JS (static/webgpu-player excluded)', js, JS_PATTERNS, root, true);
  scanGroup('CSS (and index.html inline)', css, CSS_PATTERNS, root, false);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
