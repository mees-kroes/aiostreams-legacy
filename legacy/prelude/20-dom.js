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

  function scrollPositions(el) {
    var saved = [];
    for (var node = el.parentNode; node && node.nodeType === 1; node = node.parentNode) {
      saved.push({ node: node, top: node.scrollTop, left: node.scrollLeft });
    }
    return saved;
  }

  function restore(saved, x, y) {
    for (var i = 0; i < saved.length; i++) {
      var entry = saved[i];
      if (entry.node.scrollTop !== entry.top) entry.node.scrollTop = entry.top;
      if (entry.node.scrollLeft !== entry.left) entry.node.scrollLeft = entry.left;
    }
    if (window.scrollX !== x || window.scrollY !== y) window.scrollTo(x, y);
  }

  function wrapFocus(proto) {
    var nativeFocus = proto.focus;
    proto.focus = function focus(options) {
      if (!options || !options.preventScroll) return nativeFocus.call(this);
      var saved = scrollPositions(this);
      var x = window.scrollX;
      var y = window.scrollY;
      nativeFocus.call(this);
      restore(saved, x, y);
    };
  }

  wrapFocus(HTMLElement.prototype);
  if (window.SVGElement && SVGElement.prototype.focus) wrapFocus(SVGElement.prototype);
})();
