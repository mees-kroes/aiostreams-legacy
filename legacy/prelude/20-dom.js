// Small DOM methods the app calls that Chromium 63 lacks. Each is used only
// when the engine has no native one.

// HTMLImageElement.decode: native from Chrome 64. Called at module load by the
// AVIF probe (lib/artwork/reads.ts), so without it nothing starts.
if (!HTMLImageElement.prototype.decode) {
  HTMLImageElement.prototype.decode = function decode() {
    var image = this;
    return new Promise(function (resolve, reject) {
      function failed() {
        reject(new DOMException('The source image cannot be decoded.', 'EncodingError'));
      }
      if (image.complete) {
        if (image.naturalWidth > 0) resolve();
        else failed();
        return;
      }
      function onLoad() {
        image.removeEventListener('error', onError);
        resolve();
      }
      function onError() {
        image.removeEventListener('load', onLoad);
        failed();
      }
      image.addEventListener('load', onLoad, { once: true });
      image.addEventListener('error', onError, { once: true });
    });
  };
}

// Element.toggleAttribute: native from Chrome 69. The theme and background
// code calls it on <html> during the first render.
if (!Element.prototype.toggleAttribute) {
  Element.prototype.toggleAttribute = function toggleAttribute(name, force) {
    var on = force === undefined ? !this.hasAttribute(name) : !!force;
    if (on) this.setAttribute(name, '');
    else this.removeAttribute(name);
    return on;
  };
}

// focus({ preventScroll }): native from Chrome 64. The remote-key focus code
// scrolls rows itself; without this the engine scrolls too and rows jump.
(function () {
  var readsOption = false;
  try {
    document.createElement('div').focus({
      get preventScroll() {
        readsOption = true;
        return true;
      },
    });
  } catch (error) {
    // An engine that throws on the argument does not read it either.
  }
  if (readsOption) return;

  // Where the element's scrolling ancestors and the window are scrolled to.
  function snapshot(el) {
    var boxes = [];
    for (var node = el.parentNode; node && node.nodeType === 1; node = node.parentNode) {
      boxes.push({ node: node, top: node.scrollTop, left: node.scrollLeft });
    }
    return { boxes: boxes, x: window.scrollX, y: window.scrollY };
  }

  function boxIn(shot, node) {
    for (var i = 0; i < shot.boxes.length; i++) {
      if (shot.boxes[i].node === node) return shot.boxes[i];
    }
    return null;
  }

  // One position to put back: where focus() found it, unless a focus handler
  // moved it on purpose (it differs between the handlers' start and end).
  function pick(before, start, end) {
    if (start === null || end === null || start === end) return before;
    return end;
  }

  // What focus() leaves behind: the positions it found, with every move a
  // focus handler made kept. Without both snapshots, the positions it found.
  function wanted(before, start, end) {
    if (!start || !end) return before;
    var boxes = [];
    for (var i = 0; i < before.boxes.length; i++) {
      var entry = before.boxes[i];
      var first = boxIn(start, entry.node);
      var last = boxIn(end, entry.node);
      boxes.push({
        node: entry.node,
        top: pick(entry.top, first && first.top, last && last.top),
        left: pick(entry.left, first && first.left, last && last.left),
      });
    }
    return {
      boxes: boxes,
      x: pick(before.x, start.x, end.x),
      y: pick(before.y, start.y, end.y),
    };
  }

  function restore(shot) {
    for (var i = 0; i < shot.boxes.length; i++) {
      var entry = shot.boxes[i];
      if (entry.node.scrollTop !== entry.top) entry.node.scrollTop = entry.top;
      if (entry.node.scrollLeft !== entry.left) entry.node.scrollLeft = entry.left;
    }
    if (window.scrollX !== shot.x || window.scrollY !== shot.y) window.scrollTo(shot.x, shot.y);
  }

  // focus() runs the page's focus and focusin handlers, and a handler may
  // scroll on purpose: a TV row moves its focused card to the row's start
  // (media-row.tsx). Chromium 63 scrolls the element into view before those
  // handlers run. Putting every position back as focus() found it undid the
  // row's move too, so rows never moved on and focus left the screen. So the
  // positions are also taken as the handlers start and as they end, and what
  // changed between those two is kept; everything else goes back.
  function wrapFocus(proto) {
    var nativeFocus = proto.focus;
    proto.focus = function focus(options) {
      if (!options || !options.preventScroll) return nativeFocus.call(this);
      var el = this;
      var before = snapshot(el);
      var start = null;
      var end = null;
      // Capture on window: before any handler on the way to the element.
      function handlersStart(event) {
        if (event.target === el && !start) start = snapshot(el);
      }
      // Bubble on window, added last: after the page's own focusin handlers.
      function handlersEnd(event) {
        if (event.target === el) end = snapshot(el);
      }
      window.addEventListener('focus', handlersStart, true);
      window.addEventListener('focusin', handlersStart, true);
      window.addEventListener('focusin', handlersEnd);
      try {
        nativeFocus.call(el);
      } finally {
        window.removeEventListener('focus', handlersStart, true);
        window.removeEventListener('focusin', handlersStart, true);
        window.removeEventListener('focusin', handlersEnd);
      }
      restore(wanted(before, start, end));
    };
  }

  wrapFocus(HTMLElement.prototype);
  if (window.SVGElement && SVGElement.prototype.focus) wrapFocus(SVGElement.prototype);
})();
