// Tests for legacy/lite/lite-prelude.js in a fake page. Run: node --test legacy/lite/*.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';

const SOURCE = readFileSync(new URL('./lite-prelude.js', import.meta.url), 'utf8');

const AGENTS = {
  chromium56: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/56.0.2924.0 Safari/537.36',
  chromium63: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/63.0.3239.0 Safari/537.36',
  chromium85: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/85.0.4183.93 Safari/537.36',
  tizen40: 'Mozilla/5.0 (SMART-TV; LINUX; Tizen 4.0) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 TV Safari/537.36',
  tizen50: 'Mozilla/5.0 (SMART-TV; LINUX; Tizen 5.0) AppleWebKit/537.36 (KHTML, like Gecko) Version/5.0 TV Safari/537.36',
};

/** Runs the prelude in a fake window; returns what the page would see. */
function runPrelude({ agent, tizen = false, stored = null, storageThrows = false }) {
  const classes = new Set();
  const nativeCalls = [];
  const window = {
    navigator: { userAgent: agent },
    document: { documentElement: { classList: { add: (name) => classes.add(name) } } },
    localStorage: {
      getItem(key) {
        if (storageThrows) throw new Error('SecurityError');
        return key === 'legacy.lite' ? stored : null;
      },
    },
    matchMedia(query) {
      nativeCalls.push({ query, self: this });
      return { media: query, matches: false, native: true };
    },
  };
  if (tizen) window.tizen = {};
  window.window = window;
  const nativeMatchMedia = window.matchMedia;
  vm.runInNewContext(SOURCE, window);
  return { classes, window, nativeCalls, nativeMatchMedia };
}

test('on by default below Chromium 85 (Chromium 63 and Chromium 56)', () => {
  for (const agent of [AGENTS.chromium56, AGENTS.chromium63]) {
    const page = runPrelude({ agent });
    assert.ok(page.classes.has('legacy-lite'), agent);
    assert.equal(page.window.matchMedia('(prefers-reduced-motion: reduce)').matches, true, agent);
  }
});

test('off by default from Chromium 85, matchMedia untouched', () => {
  const page = runPrelude({ agent: AGENTS.chromium85, tizen: true });
  assert.equal(page.classes.size, 0);
  assert.equal(page.window.matchMedia, page.nativeMatchMedia);
});

test('Samsung agent without a Chrome token (Tizen 4.0 & 5.0): on only where window.tizen exists', () => {
  for (const agent of [AGENTS.tizen40, AGENTS.tizen50]) {
    assert.ok(runPrelude({ agent, tizen: true }).classes.has('legacy-lite'), agent);
    assert.equal(runPrelude({ agent }).classes.size, 0, agent);
  }
});

test('localStorage legacy.lite overrides both ways', () => {
  assert.equal(runPrelude({ agent: AGENTS.chromium63, stored: 'off' }).classes.size, 0);
  const off = runPrelude({ agent: AGENTS.chromium63, stored: 'off' });
  assert.equal(off.window.matchMedia, off.nativeMatchMedia);
  assert.ok(runPrelude({ agent: AGENTS.chromium85, stored: 'on' }).classes.has('legacy-lite'));
  // Anything else is no choice: the default applies.
  assert.ok(runPrelude({ agent: AGENTS.chromium63, stored: 'yes' }).classes.has('legacy-lite'));
});

test('storage that throws falls back to the default', () => {
  assert.ok(runPrelude({ agent: AGENTS.chromium63, storageThrows: true }).classes.has('legacy-lite'));
});

test('answers the reduced-motion forms callers use, with listener methods', () => {
  const { window } = runPrelude({ agent: AGENTS.chromium63 });
  for (const query of [
    '(prefers-reduced-motion: reduce)',
    '(prefers-reduced-motion:reduce)',
    ' ( PREFERS-REDUCED-MOTION : REDUCE ) ',
    '(prefers-reduced-motion)',
  ]) {
    const list = window.matchMedia(query);
    assert.equal(list.matches, true, query);
    assert.equal(typeof list.addEventListener, 'function');
    assert.equal(typeof list.removeEventListener, 'function');
    assert.equal(typeof list.addListener, 'function');
    assert.equal(typeof list.removeListener, 'function');
    assert.equal(list.dispatchEvent({}), true);
    assert.doesNotThrow(() => list.addEventListener('change', () => {}));
  }
  assert.equal(window.matchMedia('(prefers-reduced-motion: no-preference)').matches, false);
  assert.equal(window.matchMedia('(prefers-reduced-motion: reduce)').media, '(prefers-reduced-motion: reduce)');
});

test('every other query passes through to the native matchMedia, called on window', () => {
  const page = runPrelude({ agent: AGENTS.chromium63 });
  const result = page.window.matchMedia('(pointer: coarse)');
  assert.equal(result.native, true);
  assert.equal(page.nativeCalls.length, 1);
  assert.equal(page.nativeCalls[0].query, '(pointer: coarse)');
  // Inside vm the global is a proxy of the fake window, so compare one of its members.
  assert.equal(page.nativeCalls[0].self.navigator, page.window.navigator);
  // Combined queries are not ours to answer.
  assert.equal(page.window.matchMedia('(prefers-reduced-motion: reduce) and (min-width: 1px)').native, true);
});
