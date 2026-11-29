// Stages the legacy Tizen app from a built web bundle and packs an unsigned .wgt.
// Usage: node stage-tizen.mjs <out-dir>   (reads <out-dir>/web, writes <out-dir>/tizen
// and <out-dir>/AIOStreamsLegacy.wgt). Mirrors packages/smart-tv/scripts/build.mjs,
// which hard-codes its own paths, so it can't be pointed at the legacy bundle.
import {
  cpSync,
  existsSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = fileURLToPath(new URL('../..', import.meta.url));
const SMART_TV = join(REPO, 'packages', 'smart-tv');
const { zipSync } = createRequire(join(SMART_TV, 'package.json'))('fflate');

/** Separate ids and name, so it installs beside the official app. Tizen package ids are 10 letters or digits. */
const PACKAGE_ID = 'AIOSLegacy';
const APP_NAME = 'AIOStreams Legacy';
const WIDGET_ID = 'https://github.com/mees-kroes/aiostreams-legacy';
const WGT_NAME = 'AIOStreamsLegacy.wgt';

/** Replaces `from` once, and stops the build when upstream's text has moved on. */
function replaceOnce(text, from, to, what) {
  const count = text.split(from).length - 1;
  if (count !== 1)
    throw new Error(`legacy stage: expected one "${from}" in ${what}, found ${count}`);
  return text.replace(from, to);
}

function legacyConfigXml(version) {
  let xml = readFileSync(join(SMART_TV, 'tizen', 'config.xml'), 'utf8');
  const what = 'tizen/config.xml';
  xml = replaceOnce(xml, '<widget ', `<widget version="${version}" `, what);
  xml = replaceOnce(xml, 'id="https://github.com/Viren070/AIOStreams"', `id="${WIDGET_ID}"`, what);
  xml = replaceOnce(xml, 'id="AIOStreams.aiostreams" package="AIOStreams"', `id="${PACKAGE_ID}.aiostreams" package="${PACKAGE_ID}"`, what);
  xml = replaceOnce(xml, '<name>AIOStreams</name>', `<name>${APP_NAME}</name>`, what);
  return xml;
}

/** Upstream's boot.js calls anything below Chromium 94 / Tizen 7 too old; this build serves Chromium 63 / Tizen 5.0. */
function legacyBootJs() {
  let js = readFileSync(join(SMART_TV, 'boot.js'), 'utf8');
  const what = 'smart-tv/boot.js';
  js = replaceOnce(js, '+chrome[1] < 94 : tizen ? +tizen[1] < 7', '+chrome[1] < 63 : tizen ? +tizen[1] < 5', what);
  js = replaceOnce(js, 'The app needs a TV from 2023 or newer.', 'The app needs a TV from 2019 or newer.', what);
  return js;
}

function injectScripts(indexFile, scripts) {
  const tags = scripts.map((src) => `<script src="${src}"></script>`).join('');
  const html = readFileSync(indexFile, 'utf8');
  writeFileSync(indexFile, replaceOnce(html, '<head>', `<head>${tags}`, 'index.html'));
}

function writeUnsigned(stage, file) {
  const files = {};
  for (const name of readdirSync(stage, { recursive: true })) {
    const path = join(stage, name);
    if (statSync(path).isFile()) files[name.split(sep).join('/')] = readFileSync(path);
  }
  writeFileSync(file, zipSync(files));
}

function main() {
  const outArg = process.argv[2];
  if (!outArg) throw new Error('Usage: node stage-tizen.mjs <out-dir>');
  const out = resolve(outArg);
  const web = join(out, 'web');
  const stage = join(out, 'tizen');
  if (!existsSync(join(web, 'index.html'))) throw new Error(`legacy stage: no web build in ${web}`);
  const { version } = JSON.parse(readFileSync(join(SMART_TV, 'package.json'), 'utf8'));

  rmSync(stage, { recursive: true, force: true });
  cpSync(web, stage, { recursive: true });
  cpSync(join(SMART_TV, 'tizen'), stage, { recursive: true });
  writeFileSync(join(stage, 'config.xml'), legacyConfigXml(version));
  writeFileSync(join(stage, 'boot.js'), legacyBootJs());
  // boot.js first, so it also reports what stops the prelude or the bundle.
  injectScripts(join(stage, 'index.html'), ['boot.js', '$WEBAPIS/webapis/webapis.js']);
  writeUnsigned(stage, join(out, WGT_NAME));
  console.log(`staged ${stage}`);
  console.log(`packed ${join(out, WGT_NAME)} (unsigned)`);
}

main();
