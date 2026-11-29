// Flex gap beside text, for the margin stand-in in legacy/css/flex-gap.ts (flex
// gap is native from Chrome 84). That stand-in spaces a gap container's children
// with `> * + *`, which can't see text nodes: in a row title such as
// `Fixture Movies<span>Movies</span>` the span is the first element child and got
// no space. Where html.no-flex-gap is set, this marks each element child of a
// gap container that sits right after text (data-legacy-after-text) or right
// before it (data-legacy-before-text); flex-gap.ts gives those the margin.
// Only attributes React never sets, so React never takes them away.

(function () {
  var root = document.documentElement;
  if (!root.classList.contains('no-flex-gap') || typeof MutationObserver !== 'function') return;

  function isText(node) {
    return !!node && node.nodeType === 3 && /\S/.test(node.data);
  }

  function isGapContainer(node) {
    if (!node || node.nodeType !== 1) return false;
    var classes = node.getAttribute('class');
    return !!classes && classes.indexOf('gap-') !== -1;
  }

  function flag(element, name, on) {
    if (on === element.hasAttribute(name)) return;
    if (on) element.setAttribute(name, '');
    else element.removeAttribute(name);
  }

  function markChildren(container) {
    for (var child = container.firstElementChild; child; child = child.nextElementSibling) {
      flag(child, 'data-legacy-after-text', isText(child.previousSibling));
      flag(child, 'data-legacy-before-text', isText(child.nextSibling));
    }
  }

  function markInside(node) {
    if (node.nodeType !== 1) return;
    if (isGapContainer(node)) markChildren(node);
    var containers = node.querySelectorAll('[class*="gap-"]');
    for (var i = 0; i < containers.length; i++) markChildren(containers[i]);
  }

  var observer = new MutationObserver(function (records) {
    for (var i = 0; i < records.length; i++) {
      var record = records[i];
      var parent = record.type === 'characterData' ? record.target.parentNode : record.target;
      if (isGapContainer(parent)) markChildren(parent);
      var added = record.addedNodes;
      for (var j = 0; j < added.length; j++) markInside(added[j]);
    }
  });
  observer.observe(root, { childList: true, subtree: true, characterData: true });
})();
