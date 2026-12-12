// Writes STAGED_DIR/shots/compare.html (or --out FILE): one row per walk step with the
// screenshots of two walks side by side (default: Chromium 63 and a current Chromium) and
// a rough difference number. For people, not for code: open it in any browser and scroll.
// Usage: node compare.mjs STAGED_DIR [LEFT RIGHT] [--out FILE]   (default LEFT=63 RIGHT=modern)
// Difference: both pictures are shrunk to 192x108 by averaging, then it is the share of
// those small cells whose colour differs by more than DIFF_THRESHOLD in any channel.
import { existsSync, readFileSync, writeFileSync, renameSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { inflateSync } from 'node:zlib';

const SMALL_WIDTH = 192;
const SMALL_HEIGHT = 108;
const DIFF_THRESHOLD = 24;

/** Decode an 8-bit, non-interlaced RGB or RGBA PNG to { width, height, channels, pixels }. */
function decodePng(file) {
  const data = readFileSync(file);
  if (data.readUInt32BE(0) !== 0x89504e47) throw new Error('not a PNG');
  let offset = 8;
  let width = 0;
  let height = 0;
  let channels = 0;
  const idat = [];
  while (offset < data.length) {
    const length = data.readUInt32BE(offset);
    const type = data.toString('ascii', offset + 4, offset + 8);
    const body = data.subarray(offset + 8, offset + 8 + length);
    if (type === 'IHDR') {
      width = body.readUInt32BE(0);
      height = body.readUInt32BE(4);
      const depth = body[8];
      const colorType = body[9];
      const interlace = body[12];
      if (depth !== 8 || interlace !== 0) throw new Error('unsupported PNG layout');
      if (colorType === 2) channels = 3;
      else if (colorType === 6) channels = 4;
      else throw new Error('unsupported PNG colour type ' + colorType);
    } else if (type === 'IDAT') {
      idat.push(body);
    } else if (type === 'IEND') {
      break;
    }
    offset += 12 + length;
  }
  const raw = inflateSync(Buffer.concat(idat));
  return { width, height, channels, pixels: unfilter(raw, width, height, channels) };
}

function paeth(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

function unfilter(raw, width, height, channels) {
  const stride = width * channels;
  const out = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const source = y * (stride + 1) + 1;
    const row = y * stride;
    const previous = row - stride;
    for (let x = 0; x < stride; x++) {
      const value = raw[source + x];
      const left = x >= channels ? out[row + x - channels] : 0;
      const up = y > 0 ? out[previous + x] : 0;
      const upLeft = y > 0 && x >= channels ? out[previous + x - channels] : 0;
      let result = value;
      if (filter === 1) result = value + left;
      else if (filter === 2) result = value + up;
      else if (filter === 3) result = value + ((left + up) >> 1);
      else if (filter === 4) result = value + paeth(left, up, upLeft);
      out[row + x] = result & 0xff;
    }
  }
  return out;
}

/** Average colour of each cell of a SMALL_WIDTH x SMALL_HEIGHT grid, as RGB triples. */
function shrink(image) {
  const small = new Float64Array(SMALL_WIDTH * SMALL_HEIGHT * 3);
  const counts = new Float64Array(SMALL_WIDTH * SMALL_HEIGHT);
  for (let y = 0; y < image.height; y++) {
    const cellY = Math.min(SMALL_HEIGHT - 1, Math.floor((y * SMALL_HEIGHT) / image.height));
    for (let x = 0; x < image.width; x++) {
      const cellX = Math.min(SMALL_WIDTH - 1, Math.floor((x * SMALL_WIDTH) / image.width));
      const cell = cellY * SMALL_WIDTH + cellX;
      const pixel = (y * image.width + x) * image.channels;
      small[cell * 3] += image.pixels[pixel];
      small[cell * 3 + 1] += image.pixels[pixel + 1];
      small[cell * 3 + 2] += image.pixels[pixel + 2];
      counts[cell] += 1;
    }
  }
  for (let cell = 0; cell < counts.length; cell++) {
    for (let c = 0; c < 3; c++) small[cell * 3 + c] /= counts[cell] || 1;
  }
  return small;
}

/** Percentage of small cells that differ, or null when a picture is missing or unreadable. */
function differencePercent(leftFile, rightFile) {
  if (!leftFile || !rightFile || !existsSync(leftFile) || !existsSync(rightFile)) return null;
  try {
    const left = shrink(decodePng(leftFile));
    const right = shrink(decodePng(rightFile));
    let differing = 0;
    for (let cell = 0; cell < SMALL_WIDTH * SMALL_HEIGHT; cell++) {
      for (let c = 0; c < 3; c++) {
        if (Math.abs(left[cell * 3 + c] - right[cell * 3 + c]) > DIFF_THRESHOLD) {
          differing += 1;
          break;
        }
      }
    }
    return (100 * differing) / (SMALL_WIDTH * SMALL_HEIGHT);
  } catch {
    return null;
  }
}

function escapeHtml(text) {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function readWalk(shotsDir, browser) {
  const file = join(shotsDir, browser, 'walk.json');
  if (!existsSync(file)) return null;
  return JSON.parse(readFileSync(file, 'utf8'));
}

function stepByName(walk, name) {
  if (!walk) return null;
  return walk.steps.find((step) => step.name === name) ?? null;
}

function cellHtml(browser, step) {
  if (!step) return '<td class="missing">step not reached in this walk</td>';
  const status = step.reached ? '<span class="ok">reached</span>' : '<span class="bad">NOT reached</span>';
  const errors = step.uncaught_errors.length
    ? `<div class="bad">${step.uncaught_errors.length} uncaught error(s)</div>`
    : '';
  const picture = step.screenshot
    ? `<a href="${escapeHtml(browser)}/${escapeHtml(step.screenshot)}"><img src="${escapeHtml(browser)}/${escapeHtml(step.screenshot)}" alt=""></a>`
    : '<div class="missing">no screenshot</div>';
  return `<td>${picture}<div>${status}: ${escapeHtml(step.detail)}</div>${errors}</td>`;
}

function differenceText(percent) {
  if (percent === null) return 'n/a';
  return `${percent.toFixed(1)}%`;
}

function buildPage(left, right, leftWalk, rightWalk, rows) {
  const title = (walk, name) =>
    walk ? `${escapeHtml(name)} (${escapeHtml(walk.browser_version)})` : `${escapeHtml(name)} (no walk)`;
  const body = rows
    .map(
      (row) => `<tr><th>${escapeHtml(row.number)}. ${escapeHtml(row.name)}<div class="diff">different: ${differenceText(row.percent)}</div></th>
${cellHtml(left, row.left)}
${cellHtml(right, row.right)}</tr>`
    )
    .join('\n');
  return `<!doctype html>
<html><head><meta charset="utf-8"><title>Walk screenshots: ${escapeHtml(left)} and ${escapeHtml(right)}</title>
<style>
body { font-family: sans-serif; background: #f4f4f4; color: #111; margin: 16px; }
table { border-collapse: collapse; width: 100%; }
th, td { border: 1px solid #ccc; padding: 8px; vertical-align: top; background: #fff; }
th { width: 12em; text-align: left; }
img { width: 100%; max-width: 900px; display: block; border: 1px solid #999; }
.ok { color: #176c2a; font-weight: bold; }
.bad { color: #b00020; font-weight: bold; }
.missing { color: #777; }
.diff { font-weight: normal; margin-top: 6px; }
</style></head><body>
<h1>Walk screenshots side by side</h1>
<p>Each row is one step of the walk through the TV app. Left: ${title(leftWalk, left)}. Right: ${title(rightWalk, right)}.
"different" is a rough share of the screen that looks different (0% = same picture). Click a picture to see it full size.</p>
<table>
<tr><th>Step</th><th>${escapeHtml(left)}</th><th>${escapeHtml(right)}</th></tr>
${body}
</table></body></html>
`;
}

function parseArgs(argv) {
  const pos = [];
  let outArg = null;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--out') {
      if (i + 1 >= argv.length) return null;
      outArg = argv[++i];
    } else if (arg.startsWith('--out=')) {
      outArg = arg.slice('--out='.length);
    } else if (arg.startsWith('-')) {
      return null;
    } else {
      pos.push(arg);
    }
  }
  if (pos.length < 1 || pos.length > 4) return null;
  const [stagedArg, left = '63', right = 'modern', fourthOut] = pos;
  return { stagedArg, left, right, outArg: outArg ?? fourthOut ?? null };
}

function main() {
  const parsed = parseArgs(process.argv.slice(2));
  if (!parsed) {
    console.error('Usage: node compare.mjs STAGED_DIR [LEFT RIGHT] [--out FILE]');
    process.exit(2);
  }
  const { stagedArg, left, right, outArg } = parsed;
  const shotsDir = join(resolve(stagedArg), 'shots');
  const leftWalk = readWalk(shotsDir, left);
  const rightWalk = readWalk(shotsDir, right);
  if (!leftWalk && !rightWalk) {
    console.error(`compare: no walk results in ${shotsDir}/${left} or ${shotsDir}/${right}; run walk.sh first`);
    process.exit(1);
  }
  const names = (leftWalk ?? rightWalk).step_names;
  const rows = names.map((name, index) => {
    const leftStep = stepByName(leftWalk, name);
    const rightStep = stepByName(rightWalk, name);
    const leftFile = leftStep?.screenshot ? join(shotsDir, left, leftStep.screenshot) : null;
    const rightFile = rightStep?.screenshot ? join(shotsDir, right, rightStep.screenshot) : null;
    return { number: index + 1, name, left: leftStep, right: rightStep, percent: differencePercent(leftFile, rightFile) };
  });
  const out = outArg ? resolve(outArg) : join(shotsDir, 'compare.html');
  const temp = out + '.tmp';
  writeFileSync(temp, buildPage(left, right, leftWalk, rightWalk, rows));
  renameSync(temp, out);
  for (const row of rows) console.log(`  ${String(row.number).padStart(2, '0')} ${row.name.padEnd(16)} different: ${differenceText(row.percent)}`);
  console.log(`compare: wrote ${out}`);
}

main();
