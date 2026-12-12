// Small DOM methods the app calls that Chromium 56 / 63 lack. Each is used
// only when the engine has no native one.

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

  function restore(shot) {
    for (var i = 0; i < shot.boxes.length; i++) {
      var entry = shot.boxes[i];
      if (entry.node.scrollTop !== entry.top) entry.node.scrollTop = entry.top;
      if (entry.node.scrollLeft !== entry.left) entry.node.scrollLeft = entry.left;
    }
    if (window.scrollX !== shot.x || window.scrollY !== shot.y) window.scrollTo(shot.x, shot.y);
  }

  // The focus({ preventScroll: true }) calls under way, innermost last. A focus
  // handler may call it again, so there can be more than one.
  var frames = [];

  // Chromium 63 scrolls the element into view before it fires focus and
  // focusin. This capture listener on window, added once here before the app
  // adds any, puts the positions back as focus() found them before the first
  // page handler runs, so a handler (media-row.tsx) reads where the row really
  // was and moves it from there.
  function undoEngineScroll(event) {
    for (var i = frames.length - 1; i >= 0; i--) {
      var frame = frames[i];
      if (frame.el !== event.target) continue;
      if (!frame.undone) {
        frame.undone = true;
        restore(frame.before);
      }
      return;
    }
  }
  window.addEventListener('focus', undoEngineScroll, true);
  window.addEventListener('focusin', undoEngineScroll, true);

  // focus() then leaves the positions as the page's handlers left them, every
  // write kept (also a write of 0 where the engine had clamped to 0 as well).
  // When no focus event fires (already focused, page not focused), the
  // positions focus() found.
  function wrapFocus(proto) {
    var nativeFocus = proto.focus;
    proto.focus = function focus(options) {
      if (!options || !options.preventScroll) return nativeFocus.call(this);
      var el = this;
      var frame = { el: el, before: snapshot(el), undone: false, end: null };
      // Bubble on window, added last: after the page's own focusin handlers.
      function handlersEnd(event) {
        if (event.target === el && frame.undone) frame.end = snapshot(el);
      }
      frames.push(frame);
      window.addEventListener('focusin', handlersEnd);
      try {
        nativeFocus.call(el);
      } finally {
        window.removeEventListener('focusin', handlersEnd);
        for (var i = frames.length - 1; i >= 0; i--) {
          if (frames[i] === frame) {
            frames.splice(i, 1);
            break;
          }
        }
        if (!frame.undone) restore(frame.before);
        else if (frame.end) restore(frame.end);
      }
    };
  }

  wrapFocus(HTMLElement.prototype);
  if (window.SVGElement && SVGElement.prototype.focus) wrapFocus(SVGElement.prototype);
})();

// DOMTokenList.replace: native from Chrome 61.
if (typeof DOMTokenList === 'function' && DOMTokenList.prototype && !DOMTokenList.prototype.replace) {
  DOMTokenList.prototype.replace = function replace(oldToken, newToken) {
    var oldStr = String(oldToken);
    var newStr = String(newToken);
    var has = this.contains(oldStr);
    this.contains(newStr);
    if (!has) return false;
    if (oldStr !== newStr) {
      this.remove(oldStr);
      this.add(newStr);
    }
    return true;
  };
}

// IntersectionObserverEntry.isIntersecting: native from Chrome 58.
if (
  typeof IntersectionObserverEntry === 'function' &&
  IntersectionObserverEntry.prototype &&
  !('isIntersecting' in IntersectionObserverEntry.prototype)
) {
  Object.defineProperty(IntersectionObserverEntry.prototype, 'isIntersecting', {
    configurable: true,
    enumerable: true,
    get: function () {
      if (this.intersectionRatio > 0) return true;
      var rect = this.intersectionRect;
      return !!(rect && (rect.width > 0 || rect.height > 0));
    }
  });
}

// Blob.prototype.arrayBuffer: native from Chrome 76. File inherits it; the
// subtitle font upload (lib/subtitles/font-file.ts) and subtitle files read
// with it. Read through FileReader, which Chromium 63 has.
if (typeof Blob !== 'undefined' && Blob.prototype && !Blob.prototype.arrayBuffer) {
  Blob.prototype.arrayBuffer = function arrayBuffer() {
    var blob = this;
    return new Promise(function (resolve, reject) {
      var reader = new FileReader();
      function failed() {
        reject(reader.error || new Error('Failed to read Blob as ArrayBuffer'));
      }
      reader.onload = function () {
        resolve(reader.result);
      };
      reader.onerror = failed;
      reader.onabort = failed;
      reader.readAsArrayBuffer(blob);
    });
  };
}
