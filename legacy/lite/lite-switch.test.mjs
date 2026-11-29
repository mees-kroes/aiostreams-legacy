// Tests for lite-switch.js in a fake page. Run: node --test legacy/lite/lite-switch.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';

const SOURCE = readFileSync(new URL('./lite-switch.js', import.meta.url), 'utf8');

const PLAY_PAUSE = { keyCode: 10252, key: 'MediaPlayPause' };
const PLAY = { keyCode: 415, key: 'MediaPlay' };
const ENTER = { keyCode: 13, key: 'Enter' };
const BACK = { keyCode: 10009, key: 'XF86Back' };
const ESCAPE = { keyCode: 27, key: 'Escape' };
const DOWN = { keyCode: 40, key: 'ArrowDown' };
const RIGHT = { keyCode: 39, key: 'ArrowRight' };

function fakeElement(tag) {
  const el = {
    tagName: tag.toUpperCase(),
    id: '',
    style: { cssText: '' },
    textContent: '',
    children: [],
    parentNode: null,
    attributes: {},
    appendChild(child) {
      child.parentNode = el;
      el.children.push(child);
      return child;
    },
    removeChild(child) {
      el.children.splice(el.children.indexOf(child), 1);
      child.parentNode = null;
      return child;
    },
    setAttribute(name, value) {
      el.attributes[name] = String(value);
    },
    focus() {
      throw new Error('never focused');
    },
  };
  return el;
}

/** All text under an element, one string per element that has some. */
function texts(el) {
  const found = el.textContent ? [el.textContent] : [];
  for (const child of el.children) found.push(...texts(child));
  return found;
}

/** Runs the switch in a fake page; returns handles to drive it. */
function runSwitch({ lite = true, bodyReady = true, storage = 'works', tizen = null } = {}) {
  const listeners = { window: {}, document: {} };
  const add = (where) => (type, fn, capture) => {
    (listeners[where][type] ||= []).push({ fn, capture: !!capture });
  };
  let now = 0;
  let timers = [];
  const stored = new Map();
  const reloads = [];
  const body = fakeElement('body');
  const document = {
    readyState: bodyReady ? 'complete' : 'loading',
    body: bodyReady ? body : null,
    documentElement: {
      classList: { contains: (name) => lite && name === 'legacy-lite' },
    },
    createElement: fakeElement,
    addEventListener: add('document'),
  };
  const window = {
    document,
    addEventListener: add('window'),
    setTimeout(fn, ms) {
      timers.push({ fn, at: now + (ms || 0) });
      return timers.length;
    },
    location: { reload: () => reloads.push(now) },
    localStorage: {
      setItem(key, value) {
        if (storage === 'throws') throw new Error('QuotaExceededError');
        if (storage === 'drops') return;
        stored.set(key, value);
      },
      getItem: (key) => (stored.has(key) ? stored.get(key) : null),
    },
  };
  if (tizen) window.tizen = tizen;
  window.window = window;
  vm.runInNewContext(SOURCE, window);

  /** Lets `ms` pass, running due timers in order (also ones they start). */
  function advance(ms) {
    const end = now + ms;
    for (;;) {
      timers.sort((a, b) => a.at - b.at);
      const next = timers[0];
      if (!next || next.at > end) break;
      timers.shift();
      now = next.at;
      next.fn();
    }
    now = end;
  }

  /**
   * One keydown through the window's capture listeners, then a fake app that
   * takes trigger keys when `appTakes` (like the player does), then timers at 0.
   */
  function press(key, { repeat = false, appTakes = false } = {}) {
    const event = {
      keyCode: key.keyCode,
      key: key.key,
      repeat,
      defaultPrevented: false,
      stopped: false,
      preventDefault() {
        event.defaultPrevented = true;
      },
      stopImmediatePropagation() {
        event.stopped = true;
      },
    };
    for (const { fn, capture } of listeners.window.keydown || []) {
      if (capture && !event.stopped) fn(event);
    }
    if (!event.stopped && appTakes) event.preventDefault();
    advance(0);
    return event;
  }

  function fire(where, type) {
    for (const { fn } of listeners[where][type] || []) fn({ type });
  }

  const byId = (id) => body.children.find((child) => child.id === id) || null;
  return {
    window,
    document,
    body,
    stored,
    reloads,
    listeners,
    advance,
    press,
    fire,
    hint: () => byId('legacy-lite-hint'),
    panel: () => byId('legacy-lite-panel'),
  };
}

/** Lets the hint run out, so the yield rule applies. */
function afterHint(options) {
  const page = runSwitch(options);
  page.advance(8000);
  assert.equal(page.hint(), null);
  return page;
}

test('registers one capture keydown listener on window at once', () => {
  const page = runSwitch();
  assert.equal(page.listeners.window.keydown.length, 1);
  assert.equal(page.listeners.window.keydown[0].capture, true);
  assert.equal(page.listeners.window.keyup, undefined);
});

test('hint shows the state in effect, for about 8 seconds', () => {
  const on = runSwitch({ lite: true });
  assert.deepEqual(texts(on.hint()), ['Reduced animations: ON. Press Play/Pause for options.']);
  const off = runSwitch({ lite: false });
  assert.deepEqual(texts(off.hint()), ['Reduced animations: OFF. Press Play/Pause for options.']);
  off.advance(7999);
  assert.ok(off.hint());
  off.advance(1);
  assert.equal(off.hint(), null);
  assert.equal(off.body.children.length, 0);
});

test('waits for the body before touching it', () => {
  const page = runSwitch({ bodyReady: false });
  // A trigger key with no body yet does nothing and does not throw.
  const early = page.press(PLAY_PAUSE);
  assert.equal(early.stopped, false);
  assert.equal(early.defaultPrevented, false);
  page.document.body = page.body;
  page.document.readyState = 'interactive';
  page.fire('document', 'DOMContentLoaded');
  page.fire('window', 'load');
  assert.ok(page.hint());
  // One hint only, though both events came.
  assert.equal(page.body.children.length, 1);
});

test('boot window: a trigger key opens the panel at once and is stopped', () => {
  for (const key of [PLAY_PAUSE, PLAY, { keyCode: 0, key: 'MediaPlayPause' }, { keyCode: 415, key: '' }]) {
    const page = runSwitch();
    const event = page.press(key, { appTakes: true });
    assert.equal(event.stopped, true);
    assert.equal(event.defaultPrevented, true);
    assert.ok(page.panel(), JSON.stringify(key));
    // The hint goes when the panel opens.
    assert.equal(page.hint(), null);
  }
});

test('after the hint: opens after the timeout when the app left the key', () => {
  const page = afterHint();
  const event = page.press(PLAY_PAUSE);
  assert.equal(event.stopped, false);
  assert.equal(event.defaultPrevented, false);
  assert.ok(page.panel());
  assert.deepEqual(texts(page.panel()), [
    'Reduced animations: ON',
    'OK: turn off and restart the app',
    'Back: close',
  ]);
});

test('after the hint: the panel opens only after the timeout, not during the key', () => {
  const page = afterHint();
  let openDuringKey = null;
  page.listeners.window.keydown.push({ fn: () => (openDuringKey = !!page.panel()), capture: true });
  page.press(PLAY);
  assert.equal(openDuringKey, false);
  assert.ok(page.panel());
});

test('after the hint: does not open when the app took the key', () => {
  const page = afterHint();
  const event = page.press(PLAY_PAUSE, { appTakes: true });
  assert.equal(event.stopped, false);
  assert.equal(page.panel(), null);
  page.advance(10000);
  assert.equal(page.panel(), null);
});

test('other keys are left alone while the panel is closed', () => {
  const page = runSwitch();
  for (const key of [ENTER, BACK, ESCAPE, DOWN]) {
    const event = page.press(key);
    assert.equal(event.stopped, false);
    assert.equal(event.defaultPrevented, false);
  }
  assert.equal(page.panel(), null);
});

test('panel text says what OK does when lite is off', () => {
  const page = runSwitch({ lite: false });
  page.press(PLAY_PAUSE);
  assert.deepEqual(texts(page.panel()), [
    'Reduced animations: OFF',
    'OK: turn on and restart the app',
    'Back: close',
  ]);
});

test('Enter writes the opposite value, shows Restarting... and reloads', () => {
  for (const [lite, value] of [
    [true, 'off'],
    [false, 'on'],
  ]) {
    const page = runSwitch({ lite });
    page.press(PLAY_PAUSE);
    const event = page.press(ENTER);
    assert.equal(event.stopped, true);
    assert.equal(event.defaultPrevented, true);
    assert.equal(page.stored.get('legacy.lite'), value);
    assert.ok(texts(page.panel()).includes('Restarting...'));
    page.advance(1000);
    assert.equal(page.reloads.length, 1);
    // Keys while restarting do nothing more.
    page.press(ENTER);
    page.press(BACK);
    page.advance(1000);
    assert.equal(page.reloads.length, 1);
    assert.ok(page.panel());
  }
});

test('Back, Escape, XF86Back and a trigger key close without writing', () => {
  for (const key of [BACK, ESCAPE, { keyCode: 0, key: 'XF86Back' }, PLAY_PAUSE, PLAY]) {
    const page = runSwitch();
    page.press(PLAY_PAUSE);
    assert.ok(page.panel());
    const event = page.press(key);
    assert.equal(event.stopped, true, JSON.stringify(key));
    assert.equal(event.defaultPrevented, true);
    assert.equal(page.panel(), null);
    assert.equal(page.stored.size, 0);
    page.advance(10000);
    assert.equal(page.reloads.length, 0);
    assert.equal(page.body.children.length, 0);
  }
});

test('a storage error shows the message and does not reload', () => {
  for (const storage of ['throws', 'drops']) {
    const page = runSwitch({ storage });
    page.press(PLAY_PAUSE);
    page.press(ENTER);
    assert.ok(texts(page.panel()).includes('Cannot save on this TV'), storage);
    page.advance(10000);
    assert.equal(page.reloads.length, 0);
    // Back still closes it.
    page.press(BACK);
    assert.equal(page.panel(), null);
  }
});

test('while the panel is open every other key is stopped and does nothing', () => {
  const page = runSwitch();
  page.press(PLAY_PAUSE);
  for (const key of [DOWN, RIGHT, { keyCode: 38, key: 'ArrowUp' }, { keyCode: 37, key: 'ArrowLeft' }, { keyCode: 65, key: 'a' }, { keyCode: 412, key: 'MediaRewind' }]) {
    const event = page.press(key);
    assert.equal(event.stopped, true, JSON.stringify(key));
    assert.equal(event.defaultPrevented, true);
  }
  assert.ok(page.panel());
  assert.equal(page.stored.size, 0);
});

test('key repeats are ignored', () => {
  // Panel closed, after the hint: a held trigger key does not open it.
  const closed = afterHint();
  const held = closed.press(PLAY_PAUSE, { repeat: true });
  assert.equal(held.stopped, false);
  assert.equal(closed.panel(), null);
  // During the hint too.
  const boot = runSwitch();
  boot.press(PLAY_PAUSE, { repeat: true });
  assert.equal(boot.panel(), null);
  // Panel open: repeats are stopped, but neither flip nor close it.
  const open = runSwitch();
  open.press(PLAY_PAUSE);
  for (const key of [ENTER, BACK, PLAY_PAUSE]) {
    const event = open.press(key, { repeat: true });
    assert.equal(event.stopped, true);
    assert.equal(event.defaultPrevented, true);
  }
  assert.ok(open.panel());
  assert.equal(open.stored.size, 0);
});

test('hint and panel carry no role or tabindex', () => {
  const page = runSwitch();
  const hint = page.hint();
  page.press(PLAY_PAUSE);
  for (const el of [hint, page.panel()]) {
    const all = [el];
    for (let i = 0; i < all.length; i++) all.push(...all[i].children);
    for (const node of all) {
      assert.deepEqual(node.attributes, {});
      assert.equal(node.tabIndex, undefined);
      assert.match(node.tagName, /^(DIV|SPAN)$/);
    }
  }
});

test('Tizen: registers both trigger keys, each on its own', () => {
  const registered = [];
  const page = runSwitch({
    tizen: {
      tvinputdevice: {
        registerKey(name) {
          registered.push(name);
          if (name === 'MediaPlayPause') throw new Error('not supported');
        },
      },
    },
  });
  assert.deepEqual(registered, ['MediaPlayPause', 'MediaPlay']);
  assert.ok(page.hint());
  // No tvinputdevice: nothing to call, nothing thrown.
  assert.ok(runSwitch({ tizen: {} }).hint());
});
