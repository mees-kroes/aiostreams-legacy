// Tests for legacy/prelude/*.js in a fake page. Run: node --test legacy/prelude/prelude.test.mjs
//
// Each prelude file runs in a node:vm context whose window is built here: a small DOM with
// event dispatch (capture, target, bubble through window), scroll positions, styles, Blob and
// FileReader, and element.animate(), shaped like Chromium 63 (Tizen 5.0) or a current Chromium.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';
import { parse } from 'acorn';

const PRELUDE_DIR = new URL('./', import.meta.url);
const REPO_DIR = new URL('../../', import.meta.url);
const PRELUDE_FILES = readdirSync(PRELUDE_DIR)
  .filter((name) => name.endsWith('.js'))
  .sort();
const source = (name) => readFileSync(new URL(name, PRELUDE_DIR), 'utf8');

// ---------------------------------------------------------------------------------------------
// The fake page.

/**
 * A window shaped like Chromium 63 unless told otherwise. Fresh classes every time, so what one
 * test's prelude puts on a prototype never reaches another test.
 */
function makePage(options = {}) {
  const {
    nativePreventScroll = false,
    nativeBlobArrayBuffer = false,
    nativeMarginInline = false,
    nativeInsetInline = false,
    nativeAnimate = true,
    nativeGetAnimations = false,
    nativeEffect = false,
    nativeKeyframeEffect = false,
    nativeDecode = false,
    nativeToggleAttribute = false,
  } = options;

  const page = {
    plans: new Map(),
    firesFocusEvents: true,
    listenerErrors: [],
    readerFails: false,
    readerError: null,
    reads: [],
  };

  // -- events -----------------------------------------------------------------------------------
  const stores = new WeakMap();
  const listenersOf = (target) => {
    let list = stores.get(target);
    if (!list) stores.set(target, (list = []));
    return list;
  };
  const captureOf = (opts) => (typeof opts === 'boolean' ? opts : !!(opts && opts.capture));
  function addListener(target, type, listener, opts) {
    if (!listener) return;
    const capture = captureOf(opts);
    const list = listenersOf(target);
    if (list.some((e) => e.type === type && e.listener === listener && e.capture === capture)) return;
    const once = !!(opts && typeof opts === 'object' && opts.once);
    list.push({ type, listener, capture, once, removed: false });
  }
  function removeListener(target, type, listener, opts) {
    const capture = captureOf(opts);
    const list = listenersOf(target);
    for (let i = 0; i < list.length; i++) {
      const e = list[i];
      if (e.type === type && e.listener === listener && e.capture === capture) {
        e.removed = true;
        list.splice(i, 1);
        return;
      }
    }
  }
  function invoke(target, event, wantCapture) {
    event.currentTarget = target === windowObject ? windowObject : target;
    for (const entry of listenersOf(target).slice()) {
      if (entry.removed || entry.type !== event.type || entry.capture !== wantCapture) continue;
      if (entry.once) removeListener(target, entry.type, entry.listener, entry.capture);
      try {
        if (typeof entry.listener === 'function') entry.listener.call(event.currentTarget, event);
        else entry.listener.handleEvent(event);
      } catch (error) {
        // A browser reports a listener's exception and goes on with the next one.
        page.listenerErrors.push(error);
      }
      if (event._stopImmediate) return;
    }
  }
  function parentFor(node) {
    if (node === windowObject) return null;
    if (node === document) return windowObject;
    return node.parentNode || null;
  }
  function dispatch(target, event) {
    const path = [];
    for (let node = target; node; node = parentFor(node)) path.unshift(node);
    event.target = target;
    event._path = path.slice().reverse();
    event.eventPhase = 1;
    for (let i = 0; i < path.length - 1 && !event._stop; i++) invoke(path[i], event, true);
    if (!event._stop) {
      event.eventPhase = 2;
      invoke(target, event, true);
      if (!event._stop) invoke(target, event, false);
    }
    if (event.bubbles) {
      event.eventPhase = 3;
      for (let i = path.length - 2; i >= 0 && !event._stop; i--) invoke(path[i], event, false);
    }
    event.eventPhase = 0;
    event.currentTarget = null;
    return !event.defaultPrevented;
  }
  page.listenerCount = (target) => listenersOf(target).length;

  class Event {
    constructor(type, init = {}) {
      this.type = type;
      this.bubbles = !!init.bubbles;
      this.cancelable = !!init.cancelable;
      this.relatedTarget = init.relatedTarget || null;
      this.target = null;
      this.currentTarget = null;
      this.eventPhase = 0;
      this.defaultPrevented = false;
      this.isTrusted = true;
      this.timeStamp = Date.now();
      this._stop = false;
      this._stopImmediate = false;
      this._path = [];
    }
    stopPropagation() {
      this._stop = true;
    }
    stopImmediatePropagation() {
      this._stop = true;
      this._stopImmediate = true;
    }
    preventDefault() {
      if (this.cancelable) this.defaultPrevented = true;
    }
    composedPath() {
      return this._path.slice();
    }
  }
  class FocusEvent extends Event {}

  class EventTarget {
    addEventListener(type, listener, opts) {
      addListener(this, type, listener, opts);
    }
    removeEventListener(type, listener, opts) {
      removeListener(this, type, listener, opts);
    }
    dispatchEvent(event) {
      return dispatch(this, event);
    }
  }

  // -- nodes and scrolling ------------------------------------------------------------------------
  const view = { x: 0, y: 0 };
  const clamp = (value, max) => Math.max(0, Math.min(max, Number(value) || 0));

  class Node extends EventTarget {
    constructor() {
      super();
      this.parentNode = null;
      this.childNodes = [];
    }
    appendChild(child) {
      if (child.parentNode) child.parentNode.removeChild(child);
      child.parentNode = this;
      this.childNodes.push(child);
      return child;
    }
    removeChild(child) {
      const at = this.childNodes.indexOf(child);
      if (at >= 0) this.childNodes.splice(at, 1);
      child.parentNode = null;
      return child;
    }
    contains(other) {
      for (let node = other; node; node = node.parentNode) if (node === this) return true;
      return false;
    }
    get isConnected() {
      for (let node = this; node; node = node.parentNode) if (node === document) return true;
      return false;
    }
    get ownerDocument() {
      return document;
    }
    get firstChild() {
      return this.childNodes[0] || null;
    }
  }

  class Element extends Node {
    constructor(tag) {
      super();
      this.nodeType = 1;
      this.tagName = String(tag).toUpperCase();
      this.nodeName = this.tagName;
      this.attributes = {};
      this.dir = '';
      this.id = '';
      this.scrollWidth = 100000;
      this.scrollHeight = 100000;
      this.clientWidth = 1000;
      this.clientHeight = 600;
      this._left = 0;
      this._top = 0;
      this.style = new CSSStyleDeclaration();
    }
    get parentElement() {
      return this.parentNode && this.parentNode.nodeType === 1 ? this.parentNode : null;
    }
    get children() {
      return this.childNodes.filter((node) => node.nodeType === 1);
    }
    get firstElementChild() {
      return this.children[0] || null;
    }
    get scrollLeft() {
      return this._left;
    }
    set scrollLeft(value) {
      this._left = clamp(value, this.scrollWidth - this.clientWidth);
    }
    get scrollTop() {
      return this._top;
    }
    set scrollTop(value) {
      this._top = clamp(value, this.scrollHeight - this.clientHeight);
    }
    scrollTo(a, b) {
      if (a && typeof a === 'object') {
        if ('left' in a) this.scrollLeft = a.left;
        if ('top' in a) this.scrollTop = a.top;
      } else {
        this.scrollLeft = a;
        this.scrollTop = b;
      }
    }
    scroll(a, b) {
      this.scrollTo(a, b);
    }
    scrollBy(a, b) {
      if (a && typeof a === 'object') this.scrollTo(this.scrollLeft + (a.left || 0), this.scrollTop + (a.top || 0));
      else this.scrollTo(this.scrollLeft + (a || 0), this.scrollTop + (b || 0));
    }
    getAttribute(name) {
      return Object.prototype.hasOwnProperty.call(this.attributes, name) ? this.attributes[name] : null;
    }
    setAttribute(name, value) {
      this.attributes[name] = String(value);
      if (name === 'dir') this.dir = String(value);
    }
    hasAttribute(name) {
      return Object.prototype.hasOwnProperty.call(this.attributes, name);
    }
    removeAttribute(name) {
      delete this.attributes[name];
      if (name === 'dir') this.dir = '';
    }
    getBoundingClientRect() {
      return { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0, x: 0, y: 0 };
    }
    getClientRects() {
      return [];
    }
  }
  if (nativeToggleAttribute) {
    Element.prototype.toggleAttribute = function toggleAttribute(name, force) {
      const on = force === undefined ? !this.hasAttribute(name) : !!force;
      if (on) this.setAttribute(name, '');
      else this.removeAttribute(name);
      return on;
    };
  }

  class HTMLElement extends Element {}
  // Chromium 63's focus(): scrolls the element into view (whatever the options say), then makes
  // it the active element and fires focus and focusin. A current engine reads preventScroll.
  HTMLElement.prototype.focus = function focus(focusOptions) {
    const prevent = nativePreventScroll ? !!(focusOptions && focusOptions.preventScroll) : false;
    if (!this.isConnected) return;
    if (!prevent) scrollIntoView(this);
    if (!page.firesFocusEvents || document.activeElement === this) return;
    const old = document.activeElement;
    document.activeElement = this;
    if (old && old !== document.body) {
      dispatch(old, new FocusEvent('blur', { relatedTarget: this }));
      dispatch(old, new FocusEvent('focusout', { bubbles: true, relatedTarget: this }));
    }
    dispatch(this, new FocusEvent('focus', { relatedTarget: old }));
    dispatch(this, new FocusEvent('focusin', { bubbles: true, relatedTarget: old }));
  };
  HTMLElement.prototype.blur = function blur() {};

  function scrollIntoView(el) {
    const plan = page.plans.get(el);
    if (!plan) return;
    for (const [node, to] of plan.boxes || []) {
      if ('left' in to) node.scrollLeft = to.left;
      if ('top' in to) node.scrollTop = to.top;
    }
    if (plan.window) {
      view.x = plan.window.x;
      view.y = plan.window.y;
    }
  }

  // <html>: its scroll position is the window's (document.scrollingElement).
  class HTMLHtmlElement extends HTMLElement {
    get scrollLeft() {
      return view.x;
    }
    set scrollLeft(value) {
      view.x = clamp(value, 100000);
    }
    get scrollTop() {
      return view.y;
    }
    set scrollTop(value) {
      view.y = clamp(value, 100000);
    }
  }

  class SVGElement extends Element {}

  class HTMLImageElement extends HTMLElement {
    constructor() {
      super('img');
      this.complete = true;
      this.naturalWidth = 1;
    }
  }
  if (nativeDecode) HTMLImageElement.prototype.decode = function decode() {
    return Promise.resolve();
  };

  // -- styles -------------------------------------------------------------------------------------
  const STYLE_NAMES = [
    'top',
    'right',
    'bottom',
    'left',
    'webkitMarginStart',
    'webkitMarginEnd',
    'webkitMarginBefore',
    'webkitMarginAfter',
    'webkitPaddingStart',
    'webkitPaddingEnd',
    'webkitPaddingBefore',
    'webkitPaddingAfter',
  ];
  const MARGIN_NAMES = [
    'marginInlineStart',
    'marginInlineEnd',
    'marginBlockStart',
    'marginBlockEnd',
    'paddingInlineStart',
    'paddingInlineEnd',
    'paddingBlockStart',
    'paddingBlockEnd',
  ];
  const INSET_NAMES = ['insetInlineStart', 'insetInlineEnd', 'insetBlockStart', 'insetBlockEnd'];
  const camel = (name) => String(name).replace(/^-/, '').replace(/-([a-z])/g, (_, c) => c.toUpperCase());
  class CSSStyleDeclaration {
    constructor() {
      Object.defineProperty(this, '_values', { value: {}, enumerable: false });
    }
    setProperty(name, value) {
      const key = camel(name);
      if (key in this) this[key] = value == null ? '' : String(value);
    }
    getPropertyValue(name) {
      const key = camel(name);
      return key in this ? this[key] : '';
    }
    removeProperty(name) {
      const old = this.getPropertyValue(name);
      this.setProperty(name, '');
      return old;
    }
  }
  // Like an engine's, each known property is an accessor on the prototype.
  function nativeStyleProperty(name) {
    Object.defineProperty(CSSStyleDeclaration.prototype, name, {
      configurable: true,
      enumerable: true,
      get() {
        return this._values[name] || '';
      },
      set(value) {
        this._values[name] = value == null ? '' : String(value);
      },
    });
  }
  STYLE_NAMES.forEach(nativeStyleProperty);
  if (nativeMarginInline) MARGIN_NAMES.forEach(nativeStyleProperty);
  if (nativeInsetInline) INSET_NAMES.forEach(nativeStyleProperty);

  function getComputedStyle(el) {
    let direction = 'ltr';
    for (let node = el; node && node.nodeType === 1; node = node.parentNode) {
      if (node.dir === 'rtl' || node.dir === 'ltr') {
        direction = node.dir;
        break;
      }
    }
    return {
      direction,
      overflowX: 'hidden',
      overflowY: 'auto',
      position: 'static',
      getPropertyValue(name) {
        return camel(name) === 'direction' ? direction : '';
      },
    };
  }

  // -- documents ----------------------------------------------------------------------------------
  class Document extends Node {
    constructor() {
      super();
      this.nodeType = 9;
      this.nodeName = '#document';
      this.readyState = 'loading';
    }
    createElement(tag) {
      if (String(tag).toLowerCase() === 'img') return new HTMLImageElement();
      return new HTMLElement(tag);
    }
    createDocumentFragment() {
      return new Node();
    }
    get scrollingElement() {
      return this.documentElement;
    }
    get dir() {
      return this.documentElement.dir;
    }
    set dir(value) {
      this.documentElement.dir = String(value);
    }
    hasFocus() {
      return true;
    }
    querySelector() {
      return null;
    }
    querySelectorAll() {
      return [];
    }
  }
  const document = new Document();
  document.documentElement = new HTMLHtmlElement('html');
  document.appendChild(document.documentElement);
  document.body = document.documentElement.appendChild(new HTMLElement('body'));
  document.head = null;
  document.activeElement = document.body;

  // -- Blob and FileReader ------------------------------------------------------------------------
  const encoder = new TextEncoder();
  class Blob {
    constructor(parts = [], blobOptions = {}) {
      const chunks = [];
      for (const part of parts) {
        if (typeof part === 'string') chunks.push(encoder.encode(part));
        else if (part instanceof Blob) chunks.push(part._bytes);
        else if (ArrayBuffer.isView(part)) chunks.push(new Uint8Array(part.buffer, part.byteOffset, part.byteLength));
        else if (Object.prototype.toString.call(part) === '[object ArrayBuffer]') chunks.push(new Uint8Array(part));
        else chunks.push(encoder.encode(String(part)));
      }
      const size = chunks.reduce((sum, c) => sum + c.length, 0);
      const bytes = new Uint8Array(size);
      let at = 0;
      for (const c of chunks) {
        bytes.set(c, at);
        at += c.length;
      }
      Object.defineProperty(this, '_bytes', { value: bytes, enumerable: false });
      this.size = size;
      this.type = blobOptions.type || '';
    }
  }
  if (nativeBlobArrayBuffer) Blob.prototype.arrayBuffer = function arrayBuffer() {
    return Promise.resolve(this._bytes.slice().buffer);
  };
  class File extends Blob {
    constructor(parts, name, fileOptions) {
      super(parts, fileOptions);
      this.name = name;
    }
  }
  page.readerCalls = [];
  class FileReader extends EventTarget {
    constructor() {
      super();
      this.readyState = 0;
      this.result = null;
      this.error = null;
      this.onload = null;
      this.onerror = null;
      this.onloadend = null;
      this.onabort = null;
    }
    _fire(type) {
      const event = new Event(type);
      event.target = this;
      if (typeof this['on' + type] === 'function') this['on' + type](event);
      dispatch(this, event);
    }
    readAsArrayBuffer(blob) {
      page.readerCalls.push(blob);
      this.readyState = 1;
      setTimeout(() => {
        this.readyState = 2;
        if (page.readerFails) {
          this.error = page.readerError;
          this._fire('error');
        } else {
          this.result = blob._bytes.slice().buffer;
          this._fire('load');
        }
        this._fire('loadend');
      }, 0);
    }
    readAsText() {
      throw new Error('the stand-in should read an ArrayBuffer');
    }
    readAsDataURL() {
      throw new Error('the stand-in should read an ArrayBuffer');
    }
    abort() {}
  }

  // -- Web Animations -----------------------------------------------------------------------------
  // Chromium 63's Animation: playState, currentTime, events, cancel(); no `effect`, no `finished`.
  class Animation extends EventTarget {
    constructor(keyframes, timing) {
      super();
      this.playState = 'pending';
      this.currentTime = 0;
      this.startTime = null;
      this.playbackRate = 1;
      this.id = '';
      this.onfinish = null;
      this.oncancel = null;
      Object.defineProperty(this, '_timing', { value: timing, enumerable: false });
      if (nativeEffect) {
        Object.defineProperty(this, '_nativeEffect', {
          value: { getComputedTiming: () => ({ progress: 0.25 }), native: true },
          enumerable: false,
        });
      }
    }
    cancel() {
      this.playState = 'idle';
      this.currentTime = null;
      dispatch(this, new Event('cancel'));
    }
    finish() {
      this.playState = 'finished';
      dispatch(this, new Event('finish'));
    }
    play() {
      this.playState = 'running';
    }
    pause() {
      this.playState = 'paused';
    }
  }
  if (nativeEffect) {
    Object.defineProperty(Animation.prototype, 'effect', {
      configurable: true,
      enumerable: true,
      get() {
        return this._nativeEffect;
      },
    });
  }
  if (nativeAnimate) {
    Element.prototype.animate = function animate(keyframes, timing) {
      return new Animation(keyframes, timing);
    };
  }
  if (nativeGetAnimations) Element.prototype.getAnimations = function getAnimations() {
    return [];
  };

  // -- the window ---------------------------------------------------------------------------------
  const windowObject = {
    document,
    navigator: { userAgent: 'Mozilla/5.0 (X11; Linux x86_64) Chrome/63.0.3239.0 Safari/537.36' },
    Event,
    FocusEvent,
    EventTarget,
    Node,
    Element,
    HTMLElement,
    HTMLHtmlElement,
    SVGElement,
    HTMLImageElement,
    Document,
    CSSStyleDeclaration,
    Blob,
    File,
    FileReader,
    Animation,
    DOMException,
    TextEncoder,
    console,
    setTimeout,
    clearTimeout,
    getComputedStyle,
    requestAnimationFrame: (fn) => setTimeout(() => fn(Date.now()), 16),
    cancelAnimationFrame: (id) => clearTimeout(id),
    addEventListener: (type, listener, opts) => addListener(windowObject, type, listener, opts),
    removeEventListener: (type, listener, opts) => removeListener(windowObject, type, listener, opts),
    dispatchEvent: (event) => dispatch(windowObject, event),
    scrollTo(a, b) {
      if (a && typeof a === 'object') {
        if ('left' in a) view.x = clamp(a.left, 100000);
        if ('top' in a) view.y = clamp(a.top, 100000);
      } else {
        view.x = clamp(a, 100000);
        view.y = clamp(b, 100000);
      }
    },
    scrollBy(a, b) {
      if (a && typeof a === 'object') windowObject.scrollTo(view.x + (a.left || 0), view.y + (a.top || 0));
      else windowObject.scrollTo(view.x + (a || 0), view.y + (b || 0));
    },
  };
  windowObject.scroll = windowObject.scrollTo;
  if (nativeKeyframeEffect) windowObject.KeyframeEffect = function KeyframeEffect() {};
  for (const [name, axis] of [
    ['scrollX', 'x'],
    ['pageXOffset', 'x'],
    ['scrollY', 'y'],
    ['pageYOffset', 'y'],
  ]) {
    Object.defineProperty(windowObject, name, { enumerable: true, configurable: true, get: () => view[axis] });
  }
  windowObject.window = windowObject;
  windowObject.self = windowObject;
  windowObject.globalThis = windowObject;

  page.window = windowObject;
  page.document = document;
  page.view = view;
  page.context = vm.createContext(windowObject);
  return page;
}

function load(page, name) {
  vm.runInContext(source(name), page.context, { filename: name });
  return page;
}

/** Appends a chain of new elements under `parent`, outermost first; returns them. */
function chain(page, parent, ...tags) {
  const made = [];
  let at = parent;
  for (const tag of tags) {
    at = at.appendChild(page.document.createElement(tag));
    made.push(at);
  }
  return made;
}

// ---------------------------------------------------------------------------------------------
// S2: the prelude is loaded raw, so it must parse in Chromium 63.

function walkTree(node, visit) {
  if (!node || typeof node.type !== 'string') return;
  visit(node);
  for (const key of Object.keys(node)) {
    if (key === 'loc') continue;
    const value = node[key];
    if (Array.isArray(value)) value.forEach((child) => walkTree(child, visit));
    else if (value && typeof value.type === 'string') walkTree(value, visit);
  }
}

/** What in `text` Chromium 63 can't run as a plain script, or what S2 rules out; [] when clean. */
function syntaxProblems(text) {
  const found = [];
  try {
    parse(text, { ecmaVersion: 2018, sourceType: 'script' });
  } catch (error) {
    found.push('does not parse as ES2018: ' + error.message);
  }
  let tree;
  try {
    tree = parse(text, { ecmaVersion: 'latest', sourceType: 'script', locations: true });
  } catch (error) {
    if (!found.length) found.push('does not parse: ' + error.message);
    return found;
  }
  walkTree(tree, (node) => {
    const at = 'line ' + node.loc.start.line + ': ';
    if (node.type === 'ArrowFunctionExpression') found.push(at + 'arrow function');
    if (node.type === 'VariableDeclaration' && node.kind !== 'var') found.push(at + node.kind);
    if (node.type === 'ChainExpression') found.push(at + 'optional chaining (?.)');
    if (node.type === 'LogicalExpression' && node.operator === '??') found.push(at + 'nullish coalescing (??)');
    if (node.type === 'Literal' && typeof node.bigint === 'string') found.push(at + 'BigInt literal');
    if (node.type === 'Identifier' && node.name === 'BigInt') found.push(at + 'BigInt');
    if (node.type === 'Literal' && node.regex) {
      // Both arrived in Chrome 64; acorn's ES2018 accepts them.
      if (/\(\?<[A-Za-z_$]/.test(node.regex.pattern)) found.push(at + 'regex named group');
      if (/\\[pP]\{/.test(node.regex.pattern)) found.push(at + 'regex property escape');
    }
  });
  return found;
}

test('S2: the syntax gate itself catches what Chromium 63 cannot run', () => {
  for (const bad of [
    'const a = 1;',
    'let b = 2;',
    'var f = () => 1;',
    'var c = a?.b;',
    'var d = a ?? b;',
    'var e = 10n;',
    'var g = BigInt(1);',
    'var h = /(?<year>\\d+)/;',
    'try { x(); } catch { }',
  ]) {
    assert.notDeepEqual(syntaxProblems(bad), [], 'not caught: ' + bad);
  }
  const clean = 'var o = { get x() { return 1; }, y: [1, 2,], }; function f(a) { return a || o.x; }';
  assert.deepEqual(syntaxProblems(clean), []);
});

for (const name of PRELUDE_FILES) {
  test(`S2: ${name} parses as Chromium 63 script syntax (var/function, no => ?. ?? BigInt)`, () => {
    assert.deepEqual(syntaxProblems(source(name)), []);
  });
}

test('S2: the joined legacy-prelude.js (prelude/*.js in name order) parses as one script', () => {
  const parts = ['/* legacy prelude: runs before the app bundle */'];
  for (const name of PRELUDE_FILES) parts.push(`/* ${name} */`, source(name));
  assert.deepEqual(syntaxProblems(parts.join('\n')), []);
});

// ---------------------------------------------------------------------------------------------
// S1: nothing upstream is edited.

test('S1: the only files changed since smart-tv-v0.16.0 are under legacy/ and .github/README.md', (t) => {
  const git = (...args) =>
    execFileSync('git', args, { cwd: REPO_DIR, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  try {
    git('rev-parse', '--verify', '--quiet', 'smart-tv-v0.16.0^{commit}');
  } catch {
    t.skip('no git checkout with the smart-tv-v0.16.0 tag here');
    return;
  }
  const changed = git('diff', '--name-only', 'smart-tv-v0.16.0')
    .split('\n')
    .concat(git('ls-files', '--others', '--exclude-standard').split('\n'))
    .filter(Boolean);
  const upstream = changed.filter((path) => !path.startsWith('legacy/') && path !== '.github/README.md');
  assert.deepEqual(upstream, []);
  const edits = readFileSync(new URL('legacy/UPSTREAM-EDITS.md', REPO_DIR), 'utf8');
  assert.match(edits, /^None so far\.$/m);
});

// ---------------------------------------------------------------------------------------------
// S3: on a current engine every stand-in stays out of the way.

/** Every own property (value or accessor functions) of the objects a prelude may touch. */
function surface(page) {
  const w = page.window;
  const targets = {
    window: w,
    'Element.prototype': w.Element.prototype,
    'HTMLElement.prototype': w.HTMLElement.prototype,
    'SVGElement.prototype': w.SVGElement.prototype,
    'HTMLImageElement.prototype': w.HTMLImageElement.prototype,
    'CSSStyleDeclaration.prototype': w.CSSStyleDeclaration.prototype,
    'Blob.prototype': w.Blob.prototype,
    'File.prototype': w.File.prototype,
    'FileReader.prototype': w.FileReader.prototype,
    'Animation.prototype': w.Animation.prototype,
    'EventTarget.prototype': w.EventTarget.prototype,
  };
  const out = {};
  for (const [label, object] of Object.entries(targets)) {
    for (const key of Reflect.ownKeys(object)) {
      const d = Object.getOwnPropertyDescriptor(object, key);
      out[label + '.' + String(key)] = d.get || d.set ? [d.get, d.set] : d.value;
    }
  }
  out['listeners on window'] = page.listenerCount(w);
  out['listeners on document'] = page.listenerCount(page.document);
  out['listeners on <html>'] = page.listenerCount(page.document.documentElement);
  return out;
}

const MODERN = {
  nativePreventScroll: true,
  nativeBlobArrayBuffer: true,
  nativeMarginInline: true,
  nativeInsetInline: true,
  nativeGetAnimations: true,
  nativeEffect: true,
  nativeKeyframeEffect: true,
  nativeDecode: true,
  nativeToggleAttribute: true,
};

for (const name of ['20-dom.js', '25-logical-style.js', '40-animation.js']) {
  test(`S3: ${name} changes nothing on a current engine (no wrapper, no property, no listener)`, () => {
    const page = makePage(MODERN);
    const before = surface(page);
    load(page, name);
    const after = surface(page);
    assert.deepEqual(Object.keys(after).sort(), Object.keys(before).sort());
    for (const key of Object.keys(before)) {
      const [was, now] = [before[key], after[key]];
      if (Array.isArray(was)) assert.ok(was[0] === now[0] && was[1] === now[1], key + ' was replaced');
      else assert.equal(now, was, key);
    }
  });
}

// ---------------------------------------------------------------------------------------------
// B1: focus({ preventScroll: true }) on an engine that scrolls before firing focus events.

const PRE = { left: 1104, top: 300, y: 50 };
const ENGINE = { left: 408, top: 120, y: 0 };

/**
 * A TV home screen: the page (window) scrolls, a [data-nav-snap] box scrolls rows up and down,
 * a row scrolls cards sideways. Focus is on `from`; focusing `card` makes the engine scroll all
 * three (to ENGINE unless told otherwise) before any focus event fires.
 */
function homeScreen(pageOptions = {}, engine = ENGINE, pre = PRE) {
  const page = makePage(pageOptions);
  load(page, '20-dom.js');
  const { document } = page;
  const [main, snap] = chain(page, document.body, 'main', 'div');
  const [, row, content] = chain(page, snap, 'section', 'div', 'div');
  const [, from] = chain(page, content, 'div', 'a');
  const [, card] = chain(page, content, 'div', 'a');
  document.activeElement = from;
  row.scrollLeft = pre.left;
  snap.scrollTop = pre.top;
  page.window.scrollTo(0, pre.y);
  page.plans.set(card, {
    boxes: [
      [row, { left: engine.left }],
      [snap, { top: engine.top }],
    ],
    window: { x: 0, y: engine.y },
  });
  const where = () => ({ left: row.scrollLeft, top: snap.scrollTop, y: page.window.scrollY });
  return { page, document, main, snap, row, content, from, card, where };
}

test('B1: the engine stand-in really scrolls before focus events (sanity check of the fake page)', () => {
  const s = homeScreen();
  const seen = [];
  s.row.addEventListener('focusin', () => seen.push(s.where()));
  s.card.focus();
  assert.deepEqual(seen, [{ left: ENGINE.left, top: ENGINE.top, y: ENGINE.y }]);
  assert.deepEqual(s.where(), { left: ENGINE.left, top: ENGINE.top, y: ENGINE.y });
  assert.equal(s.document.activeElement, s.card);
});

test('B1 trap 1: every focus/focusin listener, even a window capture one added after the prelude, sees the scroll focus() found', () => {
  const s = homeScreen();
  const seen = {};
  const look = (label) => () => {
    seen[label] = s.where();
  };
  // Added after the prelude loaded and before focus() is called, as the app's are.
  s.page.window.addEventListener('focus', look('window capture focus'), true);
  s.page.window.addEventListener('focusin', look('window capture focusin'), true);
  s.document.addEventListener('focusin', look('document capture focusin'), true);
  s.card.addEventListener('focus', look('target focus'));
  s.row.addEventListener('focusin', look('row focusin (bubble)'));
  s.document.addEventListener('focusin', look('document focusin (bubble)'));
  s.page.window.addEventListener('focusin', look('window focusin (bubble)'));
  s.card.focus({ preventScroll: true });
  const expected = { left: PRE.left, top: PRE.top, y: PRE.y };
  for (const label of [
    'window capture focus',
    'window capture focusin',
    'document capture focusin',
    'target focus',
    'row focusin (bubble)',
    'document focusin (bubble)',
    'window focusin (bubble)',
  ]) {
    assert.deepEqual(seen[label], expected, label + ' saw the engine scroll, not where focus() found it');
  }
  assert.deepEqual(s.where(), expected);
  assert.equal(s.document.activeElement, s.card);
});

test('B1 trap 2: a focusin handler that moves the row to 0, where the engine had clamped it too, keeps 0', () => {
  // Left onto card 1: the row was at 184 and the engine scrolled it to 0 to show the card.
  const s = homeScreen({}, { left: 0, top: PRE.top, y: PRE.y }, { left: 184, top: PRE.top, y: PRE.y });
  const read = [];
  s.row.addEventListener('focusin', () => {
    read.push(s.row.scrollLeft);
    s.row.scrollLeft = 0;
  });
  s.card.focus({ preventScroll: true });
  assert.deepEqual(read, [184], 'the handler did not see where focus() found the row');
  assert.equal(s.row.scrollLeft, 0, 'the handler moved the row to 0 and focus() put it back');
});

test('B1 trap 2b: media-row style handler (writes only when its target differs from what it reads) lands on 0', () => {
  const s = homeScreen({}, { left: 0, top: PRE.top, y: PRE.y }, { left: 184, top: PRE.top, y: PRE.y });
  const writes = [];
  s.row.addEventListener('focusin', () => {
    const from = s.row.scrollLeft;
    const to = 0;
    if (to === from) return;
    s.row.scrollLeft = to;
    writes.push({ from, to: s.row.scrollLeft });
  });
  s.card.focus({ preventScroll: true });
  assert.deepEqual(writes, [{ from: 184, to: 0 }], 'the row handler did not get to move the row (and ease it)');
  assert.equal(s.row.scrollLeft, 0);
});

test('B1 trap 3: a focusin handler that reads 1104 and moves the row to 920 keeps 920', () => {
  const s = homeScreen();
  const read = [];
  s.row.addEventListener('focusin', () => {
    read.push(s.row.scrollLeft);
    s.row.scrollLeft = 920;
  });
  s.card.focus({ preventScroll: true });
  assert.deepEqual(read, [PRE.left]);
  assert.deepEqual(s.where(), { left: 920, top: PRE.top, y: PRE.y });
});

test('B1: a handler writing the window and the snap box keeps those writes, the rest goes back', () => {
  const s = homeScreen();
  s.document.addEventListener('focusin', () => {
    s.snap.scrollTop = 450;
    s.page.window.scrollTo(0, 75);
  });
  s.card.focus({ preventScroll: true });
  assert.deepEqual(s.where(), { left: PRE.left, top: 450, y: 75 });
});

test('B1 trap 4: no focus event at all (already focused): focus() leaves no engine scroll behind', () => {
  const s = homeScreen();
  s.document.activeElement = s.card;
  let events = 0;
  s.page.window.addEventListener('focusin', () => events++, true);
  s.card.focus({ preventScroll: true });
  assert.equal(events, 0);
  assert.deepEqual(s.where(), { left: PRE.left, top: PRE.top, y: PRE.y });
});

test('B1 trap 4b: no focus event at all (page not focused): focus() leaves no engine scroll behind', () => {
  const s = homeScreen();
  s.page.firesFocusEvents = false;
  s.card.focus({ preventScroll: true });
  assert.deepEqual(s.where(), { left: PRE.left, top: PRE.top, y: PRE.y });
  // And the next focus that does fire events still works.
  s.page.firesFocusEvents = true;
  const seen = [];
  s.row.addEventListener('focusin', () => seen.push(s.row.scrollLeft));
  s.card.focus({ preventScroll: true });
  assert.deepEqual(seen, [PRE.left]);
  assert.deepEqual(s.where(), { left: PRE.left, top: PRE.top, y: PRE.y });
});

test('B1 trap 5a: focus() without preventScroll is the engine\'s own, scroll and all', () => {
  for (const args of [[], [{}], [{ preventScroll: false }]]) {
    const s = homeScreen();
    const seen = [];
    s.row.addEventListener('focusin', () => seen.push(s.where()));
    s.card.focus(...args);
    const engine = { left: ENGINE.left, top: ENGINE.top, y: ENGINE.y };
    assert.deepEqual(seen, [engine], JSON.stringify(args));
    assert.deepEqual(s.where(), engine, JSON.stringify(args));
    assert.equal(s.document.activeElement, s.card);
  }
});

test('B1 trap 5b: an engine that reads preventScroll keeps its own focus()', () => {
  const page = makePage({ nativePreventScroll: true });
  const native = page.window.HTMLElement.prototype.focus;
  const windowListeners = page.listenerCount(page.window);
  load(page, '20-dom.js');
  assert.equal(page.window.HTMLElement.prototype.focus, native);
  assert.equal(page.listenerCount(page.window), windowListeners);
});

test('B1 trap 5c: focus({ preventScroll: true }) again from inside a focusin handler restores both cleanly', () => {
  const s = homeScreen();
  const [, rowB, contentB] = chain(s.page, s.snap, 'section', 'div', 'div');
  const [, cardB] = chain(s.page, contentB, 'div', 'a');
  rowB.scrollLeft = 552;
  s.page.plans.set(cardB, {
    boxes: [
      [rowB, { left: 0 }],
      [s.snap, { top: 700 }],
    ],
    window: { x: 0, y: 10 },
  });
  const seen = {};
  s.card.addEventListener('focusin', () => {
    seen.outer = { ...s.where(), rowB: rowB.scrollLeft };
    cardB.focus({ preventScroll: true });
    seen.afterInner = { ...s.where(), rowB: rowB.scrollLeft };
  });
  cardB.addEventListener('focusin', () => {
    seen.inner = { ...s.where(), rowB: rowB.scrollLeft };
    rowB.scrollLeft = 184;
  });
  const listeners = s.page.listenerCount(s.page.window);
  s.card.focus({ preventScroll: true });
  const found = { left: PRE.left, top: PRE.top, y: PRE.y, rowB: 552 };
  assert.deepEqual(seen.outer, found, 'outer handler');
  assert.deepEqual(seen.inner, found, 'inner handler');
  assert.deepEqual(seen.afterInner, { ...found, rowB: 184 }, 'after the inner focus() returned');
  assert.deepEqual({ ...s.where(), rowB: rowB.scrollLeft }, { ...found, rowB: 184 }, 'after both returned');
  assert.equal(s.document.activeElement, cardB);
  assert.equal(s.page.listenerCount(s.page.window), listeners, 'focus() left listeners behind');

  // And a plain focus({ preventScroll: true }) afterwards still works.
  const later = [];
  s.row.addEventListener('focusin', () => later.push(s.row.scrollLeft));
  s.card.focus({ preventScroll: true });
  assert.deepEqual(later, [PRE.left]);
  assert.equal(s.row.scrollLeft, PRE.left);
});

test('B1: many focus() calls do not pile up listeners or leak a stale snapshot', () => {
  const s = homeScreen();
  const listeners = s.page.listenerCount(s.page.window);
  for (let i = 0; i < 5; i++) {
    s.document.activeElement = s.from;
    s.row.scrollLeft = 1104 - i * 184;
    s.card.focus({ preventScroll: true });
    assert.equal(s.row.scrollLeft, 1104 - i * 184, 'press ' + i);
  }
  assert.equal(s.page.listenerCount(s.page.window), listeners);
  assert.deepEqual(s.page.listenerErrors, []);
});

// ---------------------------------------------------------------------------------------------
// B2: Animation.effect.getComputedTiming().progress for glide.ts.

/** A CSS cubic-bezier timing function, solved by bisection, for expected values. */
function cubicBezier(x1, y1, x2, y2) {
  const at = (t, a, b) => 3 * (1 - t) * (1 - t) * t * a + 3 * (1 - t) * t * t * b + t * t * t;
  return (x) => {
    if (x <= 0) return 0;
    if (x >= 1) return 1;
    let lo = 0;
    let hi = 1;
    let t = x;
    for (let i = 0; i < 80; i++) {
      t = (lo + hi) / 2;
      if (at(t, x1, x2) < x) lo = t;
      else hi = t;
    }
    return at(t, y1, y2);
  };
}
const EASINGS = {
  linear: (x) => x,
  ease: cubicBezier(0.25, 0.1, 0.25, 1),
  'ease-in': cubicBezier(0.42, 0, 1, 1),
  'ease-out': cubicBezier(0, 0, 0.58, 1),
  'ease-in-out': cubicBezier(0.42, 0, 0.58, 1),
  'cubic-bezier(0.5, 0, 0.5, 1)': cubicBezier(0.5, 0, 0.5, 1),
};

/** An animation from el.animate(keyframes, timing); with no arguments, el.animate(keyframes). */
function animated(...args) {
  const [timing, pageOptions = {}] = args;
  const page = load(makePage(pageOptions), '40-animation.js');
  const el = page.document.body.appendChild(page.document.createElement('div'));
  const keyframes = [{ transform: 'translateY(100px)' }, { transform: 'none' }];
  const animation = args.length ? el.animate(keyframes, timing) : el.animate(keyframes);
  return { page, el, animation };
}

function progressAt(animation, playState, currentTime) {
  animation.playState = playState;
  animation.currentTime = currentTime;
  assert.ok(animation.effect, 'element.animate() gave an Animation without `effect`');
  assert.equal(typeof animation.effect.getComputedTiming, 'function', 'effect has no getComputedTiming()');
  const timing = animation.effect.getComputedTiming();
  assert.ok(timing && typeof timing === 'object', 'getComputedTiming() gave no object');
  return timing.progress;
}

test('B2: animate() gives an effect that is not a KeyframeEffect (glass-surface.tsx skips it)', () => {
  const { page, animation } = animated({ duration: 250, easing: 'ease-out' });
  assert.ok(animation.effect, 'element.animate() gave an Animation without `effect`');
  assert.equal(typeof animation.effect.getComputedTiming, 'function');
  const isKeyframeEffect = vm.runInContext('(function (a) { return a.effect instanceof KeyframeEffect; })', page.context);
  assert.equal(isKeyframeEffect(animation), false);
});

test('B2: linear progress at the start, halfway and the end', () => {
  const { animation } = animated({ duration: 250, easing: 'linear' });
  assert.equal(progressAt(animation, 'pending', 0), 0);
  assert.equal(progressAt(animation, 'running', 0), 0);
  assert.equal(progressAt(animation, 'running', 125), 0.5);
  assert.equal(progressAt(animation, 'running', 250), 1);
});

test('B2: glide.ts easings: ease-out and cubic-bezier(0.5, 0, 0.5, 1)', () => {
  // Chromium 63 solves cubic-bezier with epsilon = 1 / (200 * duration_s),
  // which differs from exact CSS by up to ~0.010 at 250 ms; matching the
  // engine's solver keeps glide.ts aligned with getBoundingClientRect().
  const press = animated({ duration: 250, easing: 'ease-out' }).animation;
  const half = progressAt(press, 'running', 125);
  assert.ok(half > 0.6 && half < 0.75, 'ease-out at 0.5 gave ' + half);
  assert.ok(Math.abs(half - EASINGS['ease-out'](0.5)) < 0.015, 'ease-out at 0.5 gave ' + half);

  const held = animated({ duration: 400, easing: 'cubic-bezier(0.5, 0, 0.5, 1)' }).animation;
  assert.ok(Math.abs(progressAt(held, 'running', 200) - 0.5) < 0.001);
  const early = progressAt(held, 'running', 100);
  assert.ok(early < 0.25, 'cubic-bezier(0.5, 0, 0.5, 1) at 0.25 gave ' + early);
  assert.ok(Math.abs(early - EASINGS['cubic-bezier(0.5, 0, 0.5, 1)'](0.25)) < 0.015, 'gave ' + early);
});

test('B2: every named easing and cubic-bezier() matches CSS along the way', () => {
  for (const [easing, curve] of Object.entries(EASINGS)) {
    const { animation } = animated({ duration: 1000, easing });
    for (const t of [0, 0.1, 0.25, 0.5, 0.75, 0.9, 1]) {
      const p = progressAt(animation, 'running', t * 1000);
      assert.ok(Math.abs(p - curve(t)) < 0.015, `${easing} at ${t}: ${p}, expected ${curve(t).toFixed(4)}`);
    }
  }
});

test('B2: finished: null with no fill, 1 with forwards or both', () => {
  for (const [fill, expected] of [
    [undefined, null],
    ['none', null],
    ['auto', null],
    ['backwards', null],
    ['forwards', 1],
    ['both', 1],
  ]) {
    const timing = { duration: 250, easing: 'ease-out' };
    if (fill !== undefined) timing.fill = fill;
    const { animation } = animated(timing);
    assert.equal(progressAt(animation, 'finished', 250), expected, 'fill ' + fill);
  }
});

test('B2: cancelled, idle or without a current time: null', () => {
  const cancelled = animated({ duration: 250, easing: 'ease-out', fill: 'both' }).animation;
  progressAt(cancelled, 'running', 100);
  cancelled.cancel();
  assert.equal(cancelled.effect.getComputedTiming().progress, null, 'after cancel()');
  // Replaying after cancel() clears the cancelled state and updateTiming does not throw.
  cancelled.play();
  assert.equal(typeof cancelled.effect.updateTiming, 'function');
  cancelled.effect.updateTiming({ duration: 250 });
  assert.ok(progressAt(cancelled, 'running', 125) > 0.6, 'after cancel() then play()');

  const idle = animated({ duration: 250, easing: 'ease-out', fill: 'both' }).animation;
  assert.equal(progressAt(idle, 'idle', 100), null, 'idle');

  const noTimeRun = animated({ duration: 250, easing: 'ease-out', fill: 'both' }).animation;
  assert.equal(progressAt(noTimeRun, 'running', null), null, 'running, currentTime null');

  const noTimePend = animated({ duration: 250, easing: 'ease-out', fill: 'both' }).animation;
  assert.equal(progressAt(noTimePend, 'pending', null), null, 'pending, currentTime null');
});

test('B1: focusin handler that calls stopPropagation() still keeps its scroll write', () => {
  const s = homeScreen({}, { left: 408, top: PRE.top, y: PRE.y }, PRE);
  const read = [];
  s.row.addEventListener('focusin', (event) => {
    read.push(s.row.scrollLeft);
    s.row.scrollLeft = 920;
    event.stopPropagation();
  });
  s.card.focus({ preventScroll: true });
  assert.deepEqual(read, [PRE.left], 'handler reads pre-focus scrollLeft');
  assert.equal(s.row.scrollLeft, 920, 'scroll write kept even when focusin does not bubble to window');
  assert.equal(s.where().y, PRE.y);
});

test('B2: duration 0 gives no NaN', () => {
  for (const [state, time] of [
    ['pending', 0],
    ['running', 0],
    ['finished', 0],
  ]) {
    for (const fill of ['none', 'forwards']) {
      const { animation } = animated({ duration: 0, fill });
      const p = progressAt(animation, state, time);
      assert.ok(p === null || (typeof p === 'number' && p >= 0 && p <= 1), `${state} fill ${fill}: ${p}`);
    }
  }
  const { animation } = animated({ duration: 0, fill: 'forwards' });
  assert.equal(progressAt(animation, 'finished', 0), 1);
  const bare = animated().animation;
  const p = progressAt(bare, 'running', 0);
  assert.ok(p === null || (p >= 0 && p <= 1), 'animate() without timing: ' + p);
});

test('B2: a number for timing is the duration, with linear easing', () => {
  const { animation } = animated(250);
  assert.equal(progressAt(animation, 'running', 0), 0);
  assert.equal(progressAt(animation, 'running', 125), 0.5);
  assert.equal(progressAt(animation, 'running', 250), 1);
});

test('B2: a delay is waited out first', () => {
  const none = animated({ duration: 200, delay: 100, easing: 'linear' }).animation;
  const before = progressAt(none, 'running', 50);
  assert.ok(before === null || before === 0, 'before the delay, no fill: ' + before);
  assert.equal(progressAt(none, 'running', 200), 0.5);
  assert.equal(progressAt(none, 'running', 300), 1);
  const both = animated({ duration: 200, delay: 100, easing: 'linear', fill: 'both' }).animation;
  assert.equal(progressAt(both, 'running', 50), 0, 'before the delay, fill both');
});

test('B2: progress follows the animation as it plays (read live, not once)', () => {
  const { animation } = animated({ duration: 100, easing: 'linear' });
  const effect = animation.effect;
  assert.ok(effect, 'element.animate() gave an Animation without `effect`');
  animation.playState = 'running';
  for (const t of [10, 40, 90]) {
    animation.currentTime = t;
    assert.equal(effect.getComputedTiming().progress, t / 100);
  }
});

test('B2: finished and getAnimations still work as before', async () => {
  const { el, animation } = animated({ duration: 100, fill: 'forwards' });
  assert.ok(animation.finished && typeof animation.finished.then === 'function');
  assert.deepEqual(Array.from(el.getAnimations()), [animation]);
  animation.finish();
  assert.equal(await animation.finished, animation);
  assert.deepEqual(Array.from(el.getAnimations()), [animation]);
});

test('B2 S3: a native effect is left alone', () => {
  // Chrome 75 to 83: effect and KeyframeEffect, but no getAnimations, so the prelude wraps animate().
  const { animation } = animated({ duration: 250 }, { nativeEffect: true, nativeKeyframeEffect: true });
  assert.equal(animation.effect, animation._nativeEffect);
  assert.equal(animation.effect.getComputedTiming().progress, 0.25);
});

// ---------------------------------------------------------------------------------------------
// B3: Blob.prototype.arrayBuffer (and so File's), through FileReader.

const settles = (promise, ms = 1000) =>
  Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error('the promise never settled')), ms)),
  ]);

function blobPage(pageOptions = {}) {
  return load(makePage(pageOptions), '20-dom.js');
}

const isArrayBuffer = (value) => Object.prototype.toString.call(value) === '[object ArrayBuffer]';

test('B3: blob.arrayBuffer() resolves with the exact bytes', async () => {
  const page = blobPage();
  assert.equal(typeof page.window.Blob.prototype.arrayBuffer, 'function', 'no Blob.prototype.arrayBuffer');
  const bytes = [0, 1, 127, 128, 254, 255, 0, 42];
  const blob = new page.window.Blob([new Uint8Array(bytes)], { type: 'application/octet-stream' });
  const result = await settles(blob.arrayBuffer());
  assert.ok(isArrayBuffer(result), 'not an ArrayBuffer: ' + Object.prototype.toString.call(result));
  assert.deepEqual([...new Uint8Array(result)], bytes);
  assert.deepEqual(page.readerCalls, [blob], 'not read with FileReader.readAsArrayBuffer');
});

test('B3: empty and UTF-8 blobs', async () => {
  const page = blobPage();
  assert.equal(typeof page.window.Blob.prototype.arrayBuffer, 'function', 'no Blob.prototype.arrayBuffer');
  const empty = await settles(new page.window.Blob([]).arrayBuffer());
  assert.ok(isArrayBuffer(empty));
  assert.equal(empty.byteLength, 0);
  const text = await settles(new page.window.Blob(['héllo ✓']).arrayBuffer());
  assert.deepEqual([...new Uint8Array(text)], [...new TextEncoder().encode('héllo ✓')]);
});

test('B3: a File (a subtitle font upload) has it too', async () => {
  const page = blobPage();
  const file = new page.window.File([new Uint8Array([0x00, 0x01, 0x00, 0x00])], 'font.ttf');
  assert.equal(typeof file.arrayBuffer, 'function', 'no File.prototype.arrayBuffer');
  assert.deepEqual([...new Uint8Array(await settles(file.arrayBuffer()))], [0, 1, 0, 0]);
});

test('B3: a read error rejects with the reader\'s error', async () => {
  const page = blobPage();
  assert.equal(typeof page.window.Blob.prototype.arrayBuffer, 'function', 'no Blob.prototype.arrayBuffer');
  const error = new Error('NotReadableError: the file could not be read');
  page.readerFails = true;
  page.readerError = error;
  await assert.rejects(settles(new page.window.Blob(['x']).arrayBuffer()), (reason) => {
    assert.equal(reason, error);
    return true;
  });
});

test('B3: a read error with no reader.error still rejects with an Error', async () => {
  const page = blobPage();
  assert.equal(typeof page.window.Blob.prototype.arrayBuffer, 'function', 'no Blob.prototype.arrayBuffer');
  page.readerFails = true;
  page.readerError = null;
  await assert.rejects(settles(new page.window.Blob(['x']).arrayBuffer()), (reason) => {
    assert.ok(reason, 'rejected with nothing');
    assert.notEqual(reason.message, 'the promise never settled', 'never settled');
    assert.equal(typeof reason.message, 'string');
    return true;
  });
});

test('B3 S3: a native Blob.prototype.arrayBuffer is kept', () => {
  const page = makePage({ nativeBlobArrayBuffer: true });
  const native = page.window.Blob.prototype.arrayBuffer;
  load(page, '20-dom.js');
  assert.equal(page.window.Blob.prototype.arrayBuffer, native);
});

// ---------------------------------------------------------------------------------------------
// B4: inset-inline/inset-block names in inline styles (TopAccountMenu's style.insetInlineEnd).

function stylePage(pageOptions) {
  const page = load(makePage(pageOptions), '25-logical-style.js');
  const el = page.document.body.appendChild(page.document.createElement('div'));
  return { page, el, style: el.style };
}

// Chrome 69 to 86 have the margin names but not the inset ones; Chromium 63 has neither.
for (const [label, nativeMarginInline] of [
  ['without marginInlineEnd (Chromium 63)', false],
  ['with marginInlineEnd but no insetInlineEnd (Chrome 69-86)', true],
]) {
  test(`B4 ${label}: insetBlockStart/End are top/bottom`, () => {
    const { style } = stylePage({ nativeMarginInline });
    assert.ok('insetInlineEnd' in style, 'style has no insetInlineEnd');
    style.insetBlockStart = '4px';
    style.insetBlockEnd = '6px';
    assert.equal(style.top, '4px');
    assert.equal(style.bottom, '6px');
    assert.equal(style.insetBlockStart, '4px');
    assert.equal(style.insetBlockEnd, '6px');
    style.top = '9px';
    assert.equal(style.insetBlockStart, '9px', 'read back from top');
  });

  test(`B4 ${label}: insetInlineStart/End are left/right left to right`, () => {
    for (const dir of ['', 'ltr']) {
      const { page, style } = stylePage({ nativeMarginInline });
      page.document.documentElement.dir = dir;
      assert.ok('insetInlineStart' in style, 'style has no insetInlineStart');
      style.insetInlineStart = '10px';
      style.insetInlineEnd = '12px';
      assert.equal(style.left, '10px', `dir="${dir}"`);
      assert.equal(style.right, '12px', `dir="${dir}"`);
      assert.equal(style.insetInlineStart, '10px');
      assert.equal(style.insetInlineEnd, '12px');
      style.insetInlineEnd = '';
      assert.equal(style.right, '', 'clearing it clears right');
    }
  });

  test(`B4 ${label}: insetInlineStart/End are right/left right to left, set after the prelude ran`, () => {
    const { page, style } = stylePage({ nativeMarginInline });
    // The app sets <html dir> once it knows the language, long after the prelude.
    page.document.documentElement.dir = 'rtl';
    style.insetInlineStart = '10px';
    style.insetInlineEnd = '12px';
    assert.equal(style.right, '10px');
    assert.equal(style.left, '12px');
    assert.equal(style.insetInlineStart, '10px');
    assert.equal(style.insetInlineEnd, '12px');
  });
}

test('B4: the margin and padding names still map to -webkit- ones on Chromium 63', () => {
  const { style } = stylePage({ nativeMarginInline: false });
  style.marginInlineEnd = '8px';
  style.paddingInlineStart = '2px';
  assert.equal(style.webkitMarginEnd, '8px');
  assert.equal(style.webkitPaddingStart, '2px');
});

test('B4 S3: native inset names are kept', () => {
  const page = makePage({ nativeMarginInline: true, nativeInsetInline: true });
  const proto = page.window.CSSStyleDeclaration.prototype;
  const names = ['insetInlineStart', 'insetInlineEnd', 'insetBlockStart', 'insetBlockEnd'];
  const before = names.map((name) => Object.getOwnPropertyDescriptor(proto, name));
  load(page, '25-logical-style.js');
  names.forEach((name, i) => {
    const d = Object.getOwnPropertyDescriptor(proto, name);
    assert.equal(d.get, before[i].get, name);
    assert.equal(d.set, before[i].set, name);
  });
});
