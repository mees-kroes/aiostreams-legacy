// Live :focus-within stand-in for Chromium 56 (native from Chrome 60).
// Marks <html> with data-legacy-no-focus-within and maintains data-legacy-focus-within
// on the focused element and all its Element ancestors. Diffs ancestor chains on
// focusout against event.relatedTarget so shared ancestors (such as the TV rail) never
// flicker when focus moves between sibling items, and clears stale ancestors if a
// focused element is removed from the DOM without firing focusout.

(function () {
  try {
    document.createDocumentFragment().querySelector(':focus-within');
    return;
  } catch (error) {
    // Engine lacks :focus-within.
  }

  var ATTR = 'data-legacy-focus-within';
  var ROOT_ATTR = 'data-legacy-no-focus-within';
  var root = document.documentElement;
  if (!root) return;

  root.setAttribute(ROOT_ATTR, '');

  var activeChain = [];

  function buildChain(target) {
    var chain = [];
    if (!target || target.nodeType !== 1 || !root.contains(target)) return chain;
    for (var node = target; node && node.nodeType === 1; node = node.parentNode) {
      chain.push(node);
    }
    return chain;
  }

  function applyChain(target) {
    var nextChain = buildChain(target);
    var i;
    for (i = 0; i < activeChain.length; i++) {
      if (nextChain.indexOf(activeChain[i]) === -1) {
        activeChain[i].removeAttribute(ATTR);
      }
    }
    for (i = 0; i < nextChain.length; i++) {
      if (!nextChain[i].hasAttribute(ATTR)) {
        nextChain[i].setAttribute(ATTR, '');
      }
    }
    activeChain = nextChain;
  }

  document.addEventListener(
    'focusin',
    function (event) {
      applyChain(event.target);
    },
    true
  );

  document.addEventListener(
    'focusout',
    function (event) {
      applyChain(event.relatedTarget || null);
    },
    true
  );

  window.addEventListener(
    'blur',
    function (event) {
      if (event.target === event.currentTarget) applyChain(null);
    },
    false
  );

  if (typeof MutationObserver === 'function') {
    var observer = new MutationObserver(function () {
      if (!activeChain.length) return;
      for (var i = 0; i < activeChain.length; i++) {
        if (!root.contains(activeChain[i])) {
          var current = document.activeElement;
          if (current && current !== document.body && current !== root && root.contains(current)) {
            applyChain(current);
          } else {
            applyChain(null);
          }
          return;
        }
      }
    });
    observer.observe(root, { childList: true, subtree: true });
  }

  // Sync if an element already had focus when the prelude loaded.
  var initial = document.activeElement;
  if (initial && initial !== document.body && initial !== root && root.contains(initial)) {
    applyChain(initial);
  }
})();
