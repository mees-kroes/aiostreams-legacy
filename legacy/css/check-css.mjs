// Asks Chromium 56 or 63 itself which parts of a built stylesheet it rejects.
// Usage: node legacy/css/check-css.mjs [out-dir] [--browser 56|63]   (default legacy/.out/main, --browser 56)
// Writes <out-dir>/check/css-<browser>/{test.html,data.js}, loads the page with
// chromium56-check / chromium63-check (file://, no server) and prints: selector lists
// the engine rejects (each drops its whole rule), properties left with no value the
// engine accepts (var() values are not tested), and the rule count the engine kept.
// Exit code is the check tool's.
import { execFileSync } from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const LEGACY_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const CHECK_BINS = {
  '56': '/home/user/tools/chromium-56/bin/chromium56-check',
  '63': '/home/user/tools/chromium-63/bin/chromium63-check',
};
const postcss = createRequire(join(LEGACY_DIR, '..', 'packages', 'web', 'package.json'))('postcss');

/** Properties that change nothing on a TV (scroll snapping, printing, scrollbars). */
const IGNORED = /^(scroll-(margin|padding)|print-color-adjust|-ms-|scrollbar-)/;

let browser = '56';
let outArg = null;
const argv = process.argv.slice(2);
for (let i = 0; i < argv.length; i++) {
  const arg = argv[i];
  if (arg === '--browser') {
    if (i + 1 >= argv.length) {
      console.error('Usage: node legacy/css/check-css.mjs [out-dir] [--browser 56|63]');
      process.exit(2);
    }
    browser = argv[++i];
  } else if (arg.startsWith('--browser=')) {
    browser = arg.slice('--browser='.length);
  } else if (arg.startsWith('-')) {
    console.error('Usage: node legacy/css/check-css.mjs [out-dir] [--browser 56|63]');
    process.exit(2);
  } else {
    if (outArg !== null) {
      console.error('Usage: node legacy/css/check-css.mjs [out-dir] [--browser 56|63]');
      process.exit(2);
    }
    outArg = arg;
  }
}
const CHECK = CHECK_BINS[browser];
if (!CHECK) {
  console.error(`check-css: unsupported --browser "${browser}" (expected 56 or 63)`);
  process.exit(2);
}

const out = resolve(outArg || join(LEGACY_DIR, '.out', 'main'));
const cssDir = join(out, 'tizen', 'static', 'css');
const cssFile = readdirSync(cssDir).find((name) => name.endsWith('.css'));
if (!cssFile) throw new Error(`no stylesheet in ${cssDir}`);
const css = readFileSync(join(cssDir, cssFile), 'utf8');

const lists = [];
const props = new Set();
let ruleCount = 0;
postcss.parse(css).walk((node) => {
  if (node.type === 'atrule' && node.name === 'font-face') ruleCount++;
  if (node.type !== 'rule' || /keyframes$/i.test(node.parent?.name ?? '')) return;
  ruleCount++;
  lists.push(node.selector);
  // A property counts as covered when any of its values, prefixed or not, is accepted.
  const values = {};
  node.each((decl) => {
    if (decl.type !== 'decl' || decl.prop.startsWith('--') || /var\(/.test(decl.value)) return;
    if (IGNORED.test(decl.prop)) return;
    (values[decl.prop.replace(/^-webkit-/, '')] ||= []).push([decl.prop, decl.value]);
  });
  for (const pairs of Object.values(values)) props.add(JSON.stringify(pairs));
});

const page = `<!doctype html><html><head><script src="data.js"></script><script>
var style = document.createElement('style'); style.textContent = CSS_TEXT; document.head.appendChild(style);
</script></head><body><div id="root"><p>css check</p></div><script>
function parses(selector) { try { document.querySelector(selector); return true; } catch (e) { return false; } }
var rejected = LISTS.filter(function (list) { return !parses(list); });
console.log('selector lists rejected: ' + rejected.length + ' of ' + LISTS.length);
rejected.slice(0, 40).forEach(function (list) { console.log('  rejected: ' + list.slice(0, 160)); });
var uncovered = PROPS.map(JSON.parse).filter(function (pairs) {
  return !pairs.some(function (pair) { return CSS.supports(pair[0], pair[1]); });
});
console.log('properties with no accepted value: ' + uncovered.length + ' of ' + PROPS.length);
uncovered.forEach(function (pairs) { var last = pairs[pairs.length - 1]; console.log('  uncovered: ' + last[0] + ': ' + last[1].slice(0, 90)); });
var kept = 0;
(function count(rules) { for (var i = 0; i < rules.length; i++) { var r = rules[i];
  if (r.type === 1 || r.type === 5) kept++; else if (r.cssRules && r.type !== 7) count(r.cssRules); } })(style.sheet.cssRules);
console.log('rules kept by the engine: ' + kept + ' of ' + RULES);
</script></body></html>`;

const pageDir = join(out, 'check', `css-${browser}`);
mkdirSync(pageDir, { recursive: true });
// url() targets are not fetched from file://; they would only log failed requests.
const cssText = css.replace(/url\([^)]*\)/g, 'none');
writeFileSync(
  join(pageDir, 'data.js'),
  `window.LISTS=${JSON.stringify(lists)};window.PROPS=${JSON.stringify([...props])};` +
    `window.RULES=${ruleCount};window.CSS_TEXT=${JSON.stringify(cssText)};`
);
writeFileSync(join(pageDir, 'test.html'), page);
console.log(`== Chromium ${browser} CSS check of ${join(cssDir, cssFile)}`);
try {
  const report = execFileSync(CHECK, ['--wait', '3', `file://${join(pageDir, 'test.html')}`], {
    encoding: 'utf8',
    timeout: 120000,
  });
  console.log(report);
} catch (error) {
  console.log(error.stdout ?? String(error));
  process.exitCode = error.status ?? 1;
}
