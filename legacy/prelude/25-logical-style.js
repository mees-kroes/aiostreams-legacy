// Flow-relative margin and padding names in inline styles set from JS
// (style.marginInlineEnd = ...), native from Chrome 69. Before that the engine
// has no such style property, so React's assignment does nothing: the button
// icon's marginInlineEnd (packages/ui button.tsx) was lost and the icon touched
// its label. Each name is mapped to the engine's -webkit- property with the same
// meaning (start/end follow the text direction, before/after the block flow).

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
