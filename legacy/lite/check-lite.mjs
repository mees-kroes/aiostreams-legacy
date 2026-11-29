// Build check for lite mode (legacy/LITE-MODE.md). Counts, in a staged app:
// - reduced-motion CSS rules (inside @media (prefers-reduced-motion: reduce)),
//   and how many of them have their html.legacy-lite copy,
// - JS reduced-motion sites in the bundle (matchMedia('(prefers-reduced-motion...)')),
// - whether the lite prelude is in, and the lite switch with it.
// Exits 1 when no rule was copied, no JS site is left (upstream renamed
// something), or the prelude or the switch is missing.
// Usage: node legacy/lite/check-lite.mjs <out-dir | staged-dir>
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { LITE_CLASS, isReduceMedia, postcss } from './reduced-motion.ts';

const PRELUDE_MARK = 'legacy.lite';
// The switch's panel id: only lite-switch.js has it.
const SWITCH_MARK = 'legacy-lite-panel';
const JS_SITE = /matchMedia\(\s*(["'`])\(\s*prefers-reduced-motion\s*(:\s*reduce\s*)?\)\1\s*\)/g;

/** <out-dir>/tizen when given an out-dir, else the folder itself. */
function stagedDir(arg) {
  const dir = resolve(arg);
  if (existsSync(join(dir, 'tizen', 'index.html'))) return join(dir, 'tizen');
  if (existsSync(join(dir, 'index.html'))) return dir;
  throw new Error(`check-lite: no index.html in ${dir} or ${join(dir, 'tizen')}`);
}

function filesUnder(dir, extension) {
  const files = [];
  for (const name of readdirSync(dir, { recursive: true })) {
    const path = join(dir, name);
    if (path.endsWith(extension) && statSync(path).isFile()) files.push(path);
  }
  return files.sort();
}

/** Every stylesheet the app loads: CSS files and index.html's inline <style>. */
function stylesheets(dir) {
  const sheets = filesUnder(dir, '.css').map((file) => ({
    name: relative(dir, file),
    css: readFileSync(file, 'utf8'),
  }));
  const html = readFileSync(join(dir, 'index.html'), 'utf8');
  let index = 0;
  for (const match of html.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/gi)) {
    sheets.push({ name: `index.html <style> #${++index}`, css: match[1] });
  }
  return sheets;
}

function insideReduceMedia(node) {
  for (let parent = node.parent; parent; parent = parent.parent) {
    if (isReduceMedia(parent)) return true;
  }
  return false;
}

/** A rule's declarations as text, the same for a rule and its copy. */
function declarationKey(rule) {
  return rule.nodes
    .filter((node) => node.type === 'decl')
    .map((decl) => `${decl.prop}:${decl.value}${decl.important ? '!important' : ''}`)
    .join(';');
}

/** Reduced-motion rules, and how many have a copy under html.legacy-lite. */
function countCss(css) {
  const reduceKeys = [];
  const liteKeys = new Map();
  postcss.parse(css).walkRules((rule) => {
    if (insideReduceMedia(rule)) {
      reduceKeys.push(declarationKey(rule));
    } else if (rule.selectors.some((selector) => selector.includes(`.${LITE_CLASS}`))) {
      const key = declarationKey(rule);
      liteKeys.set(key, (liteKeys.get(key) ?? 0) + 1);
    }
  });
  let copied = 0;
  for (const key of reduceKeys) {
    const left = liteKeys.get(key) ?? 0;
    if (left === 0) continue;
    liteKeys.set(key, left - 1);
    copied++;
  }
  return { rules: reduceKeys.length, copied };
}

function countJs(dir) {
  let reduce = 0;
  let bare = 0;
  for (const file of filesUnder(join(dir, 'static', 'js'), '.js')) {
    for (const match of readFileSync(file, 'utf8').matchAll(JS_SITE)) {
      if (match[2]) reduce++;
      else bare++;
    }
  }
  return { reduce, bare, total: reduce + bare };
}

/** The lite prelude, in index.html or a script next to it (legacy-prelude.js). */
function preludeFile(dir) {
  const candidates = ['index.html', ...readdirSync(dir).filter((name) => name.endsWith('.js'))];
  return candidates.find((name) => readFileSync(join(dir, name), 'utf8').includes(PRELUDE_MARK));
}

/** Whether the prelude file also holds the lite switch (lite-switch.js). */
function hasSwitch(dir, prelude) {
  return !!prelude && readFileSync(join(dir, prelude), 'utf8').includes(SWITCH_MARK);
}

function main() {
  const arg = process.argv[2];
  if (!arg) {
    console.error('Usage: node legacy/lite/check-lite.mjs <out-dir | staged-dir>');
    process.exit(2);
  }
  const dir = stagedDir(arg);
  console.log(`== lite check of ${dir}`);

  let rules = 0;
  let copied = 0;
  for (const sheet of stylesheets(dir)) {
    const count = countCss(sheet.css);
    if (count.rules === 0) continue;
    console.log(`  ${sheet.name}: ${count.rules} reduced-motion rules, ${count.copied} copied`);
    rules += count.rules;
    copied += count.copied;
  }
  const js = countJs(dir);
  const prelude = preludeFile(dir);
  const switchIn = hasSwitch(dir, prelude);

  console.log(`CSS reduced-motion rules: ${rules}, copied under html.${LITE_CLASS}: ${copied}`);
  console.log(
    `JS reduced-motion sites: ${js.total} (matchMedia reduce: ${js.reduce}, bare (prefers-reduced-motion): ${js.bare})`
  );
  console.log(`lite prelude: ${prelude ? `in ${prelude}` : 'missing'}`);
  console.log(`lite switch: ${switchIn ? `in ${prelude}` : 'missing'}`);

  const problems = [];
  if (copied === 0) problems.push('no reduced-motion CSS rule was copied');
  if (js.total === 0) problems.push('no JS reduced-motion site in the bundle');
  if (!prelude) problems.push(`no script mentions ${PRELUDE_MARK}`);
  if (!switchIn) problems.push(`the prelude does not hold the lite switch (${SWITCH_MARK})`);
  if (copied > 0 && copied < rules)
    console.log(`WARN: ${rules - copied} reduced-motion rules have no copy (see the lines above)`);
  if (problems.length) {
    console.log(`RESULT: FAIL (${problems.join('; ')}; upstream renamed something, or lite mode is not wired)`);
    process.exit(1);
  }
  console.log('RESULT: PASS');
}

main();
