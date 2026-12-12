// Scrolling stand-ins for Chromium 56 (Tizen 4.0).
// - document.documentElement scroll bridge (document.scrollingElement switched from
//   document.body to document.documentElement in Chrome 61).
// - window.scrollTo / scroll / scrollBy with ScrollToOptions.
// - Element.prototype.scrollTo / scroll / scrollBy (native from Chrome 61).
// - Element.prototype.scrollIntoView(options) with block/inline 'center'|'nearest'
//   (Chrome 56 accepts only 'start'|'end' for block and throws TypeError on 'nearest'/'center').

(function () {
  var docEl = document.documentElement;

  function isPageRoot(el) {
    return !!docEl && el === docEl && document.scrollingElement !== docEl;
  }

  // 1. Page scroller bridge when document.scrollingElement is not document.documentElement
  //    (in Chrome < 61 standards mode, scrollingElement is document.body, or null in <head>).
  if (docEl && 'scrollingElement' in document && document.scrollingElement !== docEl) {
    Object.defineProperty(docEl, 'scrollTop', {
      configurable: true,
      enumerable: true,
      get: function () {
        var se = document.scrollingElement;
        if (se && se !== docEl) return se.scrollTop;
        return window.scrollY || window.pageYOffset || 0;
      },
      set: function (value) {
        var se = document.scrollingElement;
        if (se && se !== docEl) {
          se.scrollTop = value;
        } else {
          window.scrollTo(window.scrollX || window.pageXOffset || 0, value);
        }
      }
    });
    Object.defineProperty(docEl, 'scrollLeft', {
      configurable: true,
      enumerable: true,
      get: function () {
        var se = document.scrollingElement;
        if (se && se !== docEl) return se.scrollLeft;
        return window.scrollX || window.pageXOffset || 0;
      },
      set: function (value) {
        var se = document.scrollingElement;
        if (se && se !== docEl) {
          se.scrollLeft = value;
        } else {
          window.scrollTo(value, window.scrollY || window.pageYOffset || 0);
        }
      }
    });
  }

  // 2. window.scrollTo / scroll / scrollBy with option objects.
  var windowScrollReadsOptions = false;
  if (typeof window.scrollTo === 'function') {
    try {
      var curX = window.scrollX || window.pageXOffset || 0;
      var curY = window.scrollY || window.pageYOffset || 0;
      window.scrollTo({
        get left() {
          windowScrollReadsOptions = true;
          return curX;
        },
        top: curY
      });
    } catch (error) {
      windowScrollReadsOptions = false;
    }
  }
  if (!windowScrollReadsOptions && typeof window.scrollTo === 'function') {
    var nativeWinScrollTo = window.scrollTo;
    var nativeWinScrollBy = window.scrollBy;

    function winScrollTo(a, b) {
      if (a && typeof a === 'object') {
        var x = a.left !== undefined ? Number(a.left) : window.scrollX || window.pageXOffset || 0;
        var y = a.top !== undefined ? Number(a.top) : window.scrollY || window.pageYOffset || 0;
        nativeWinScrollTo.call(window, x, y);
        return;
      }
      nativeWinScrollTo.apply(window, arguments);
    }

    function winScrollBy(a, b) {
      if (a && typeof a === 'object') {
        var dx = a.left !== undefined ? Number(a.left) : 0;
        var dy = a.top !== undefined ? Number(a.top) : 0;
        nativeWinScrollBy.call(window, dx, dy);
        return;
      }
      nativeWinScrollBy.apply(window, arguments);
    }

    window.scrollTo = winScrollTo;
    window.scroll = winScrollTo;
    if (typeof nativeWinScrollBy === 'function') window.scrollBy = winScrollBy;
  }

  // 3. Element.prototype.scrollTo / scroll / scrollBy (native from Chrome 61).
  function elementScrollTo(a, b) {
    var x;
    var y;
    var isObj = !!(a && typeof a === 'object');
    if (isObj) {
      x = a.left !== undefined ? Number(a.left) : this.scrollLeft;
      y = a.top !== undefined ? Number(a.top) : this.scrollTop;
    } else {
      x = arguments.length >= 1 ? Number(a) : 0;
      y = arguments.length >= 2 ? Number(b) : 0;
    }
    if (isPageRoot(this)) {
      window.scrollTo(x, y);
      return;
    }
    if (!isObj || a.left !== undefined) this.scrollLeft = x;
    if (!isObj || a.top !== undefined) this.scrollTop = y;
  }

  function elementScrollBy(a, b) {
    var dx;
    var dy;
    if (a && typeof a === 'object') {
      dx = a.left !== undefined ? Number(a.left) : 0;
      dy = a.top !== undefined ? Number(a.top) : 0;
    } else {
      dx = arguments.length >= 1 ? Number(a) : 0;
      dy = arguments.length >= 2 ? Number(b) : 0;
    }
    if (isPageRoot(this)) {
      window.scrollBy(dx, dy);
      return;
    }
    if (dx) this.scrollLeft = this.scrollLeft + dx;
    if (dy) this.scrollTop = this.scrollTop + dy;
  }

  if (typeof Element === 'function' && Element.prototype) {
    if (!Element.prototype.scrollTo) Element.prototype.scrollTo = elementScrollTo;
    if (!Element.prototype.scroll) Element.prototype.scroll = elementScrollTo;
    if (!Element.prototype.scrollBy) Element.prototype.scrollBy = elementScrollBy;
  }

  // 4. Element.prototype.scrollIntoView(options) for block/inline 'center'|'nearest'.
  if (typeof Element === 'function' && Element.prototype && Element.prototype.scrollIntoView) {
    var nativeScrollIntoView = Element.prototype.scrollIntoView;
    var supportsOptions = false;
    try {
      var probeEl = document.createElement('div');
      var readsInline = false;
      nativeScrollIntoView.call(probeEl, {
        block: 'nearest',
        get inline() {
          readsInline = true;
          return 'nearest';
        }
      });
      supportsOptions = readsInline;
    } catch (error) {
      supportsOptions = false;
    }

    if (!supportsOptions) {
      var SCROLLABLE = /auto|scroll|overlay/i;

      function axisDelta(itemStart, itemEnd, viewStart, viewEnd, mode) {
        if (mode === 'start') return itemStart - viewStart;
        if (mode === 'end') return itemEnd - viewEnd;
        if (mode === 'center') {
          return (itemStart + itemEnd) / 2 - (viewStart + viewEnd) / 2;
        }
        // 'nearest'
        if (itemStart >= viewStart && itemEnd <= viewEnd) return 0;
        if (itemStart < viewStart && itemEnd > viewEnd) return 0;
        if (itemStart < viewStart) return itemStart - viewStart;
        return itemEnd - viewEnd;
      }

      Element.prototype.scrollIntoView = function scrollIntoView(arg) {
        if (!this || typeof this.getBoundingClientRect !== 'function') {
          throw new TypeError("Failed to execute 'scrollIntoView' on 'Element': Illegal invocation");
        }
        if (arguments.length === 0 || arg === undefined || arg === null || typeof arg !== 'object') {
          return nativeScrollIntoView.apply(this, arguments);
        }
        // Read options directly without catching so throwing getters propagate.
        var rawBlock = arg.block;
        var rawInline = arg.inline;
        var block = rawBlock === undefined ? 'start' : String(rawBlock);
        var inline = rawInline === undefined ? 'nearest' : String(rawInline);

        var el = this;
        var hitFixed = false;
        for (var node = el.parentNode; node && node.nodeType === 1; node = node.parentNode) {
          if (node === document.body || node === document.documentElement) break;
          var style = typeof window.getComputedStyle === 'function' ? window.getComputedStyle(node) : null;
          if (style && style.position === 'fixed') {
            hitFixed = true;
          }
          var canY =
            node.scrollHeight > node.clientHeight &&
            (!style || SCROLLABLE.test(style.overflowY || style.overflow || ''));
          var canX =
            node.scrollWidth > node.clientWidth &&
            (!style || SCROLLABLE.test(style.overflowX || style.overflow || ''));

          if (canY || canX) {
            var itemRect = el.getBoundingClientRect();
            var boxRect = node.getBoundingClientRect();
            if (canY) {
              var viewTop = boxRect.top + (node.clientTop || 0);
              var viewBottom = viewTop + (node.clientHeight || boxRect.height);
              var dy = axisDelta(itemRect.top, itemRect.bottom, viewTop, viewBottom, block);
              if (dy) node.scrollTop = node.scrollTop + dy;
            }
            if (canX) {
              var viewLeft = boxRect.left + (node.clientLeft || 0);
              var viewRight = viewLeft + (node.clientWidth || boxRect.width);
              var dx = axisDelta(itemRect.left, itemRect.right, viewLeft, viewRight, inline);
              if (dx) node.scrollLeft = node.scrollLeft + dx;
            }
          }
          if (hitFixed) break;
        }

        // Scroll the viewport last unless contained inside a fixed element or disconnected.
        if (!hitFixed && docEl && docEl.contains(el)) {
          var rect = el.getBoundingClientRect();
          var vpW = window.innerWidth || docEl.clientWidth || 0;
          var vpH = window.innerHeight || docEl.clientHeight || 0;
          var vdx = vpW ? axisDelta(rect.left, rect.right, 0, vpW, inline) : 0;
          var vdy = vpH ? axisDelta(rect.top, rect.bottom, 0, vpH, block) : 0;
          if (vdx || vdy) window.scrollBy(vdx, vdy);
        }
      };
    }
  }
})();
