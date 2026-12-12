// Flow-relative names in inline styles set from JS (style.marginInlineEnd = ...).
// An engine without such a style property ignores React's assignment: the
// button icon's marginInlineEnd (packages/ui button.tsx) was lost and the icon
// touched its label; the account menu's insetInlineEnd (top-account-menu.tsx)
// left it unplaced.

// margin*/padding* Inline/Block, native from Chrome 69. Each is mapped to the
// engine's -webkit- property with the same meaning (start/end follow the text
// direction, before/after the block flow).
(function () {
  var style = document.documentElement.style;
  if ('marginInlineEnd' in style) return;
  var names = {
    marginInlineStart: 'webkitMarginStart',
    marginInlineEnd: 'webkitMarginEnd',
    marginBlockStart: 'webkitMarginBefore',
    marginBlockEnd: 'webkitMarginAfter',
    paddingInlineStart: 'webkitPaddingStart',
    paddingInlineEnd: 'webkitPaddingEnd',
    paddingBlockStart: 'webkitPaddingBefore',
    paddingBlockEnd: 'webkitPaddingAfter'
  };
  Object.keys(names).forEach(function (name) {
    var webkitName = names[name];
    if (!(webkitName in style)) return;
    Object.defineProperty(CSSStyleDeclaration.prototype, name, {
      configurable: true,
      enumerable: true,
      get: function () { return this[webkitName]; },
      set: function (value) { this[webkitName] = value; }
    });
  });
})();

// inset* Inline/Block, native from Chrome 87, so Chrome 69-86 have the margin
// names above but not these. There is no -webkit- inset, so they map to the
// physical sides: block start/end are top/bottom (horizontal writing only),
// inline start/end are left/right, or right/left when <html dir="rtl">. The
// app sets dir after the prelude runs (lib/i18n.ts), so it is read on every use.
(function () {
  var style = document.documentElement.style;
  if ('insetInlineEnd' in style) return;

  function rtl() {
    var html = document.documentElement;
    return !!html && html.dir === 'rtl';
  }

  function define(name, side) {
    Object.defineProperty(CSSStyleDeclaration.prototype, name, {
      configurable: true,
      enumerable: true,
      get: function () { return this[side()]; },
      set: function (value) { this[side()] = value; }
    });
  }

  define('insetBlockStart', function () { return 'top'; });
  define('insetBlockEnd', function () { return 'bottom'; });
  define('insetInlineStart', function () { return rtl() ? 'right' : 'left'; });
  define('insetInlineEnd', function () { return rtl() ? 'left' : 'right'; });
})();
