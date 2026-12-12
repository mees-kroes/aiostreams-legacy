// matches / closest / querySelector(All) throw a SyntaxError on pseudo-classes
// the engine does not know: :focus-within (Chrome 60), :focus-visible (Chrome 86),
// :is() and :where() (Chrome 88), :has() (Chrome 105). The app calls
// el.matches(':focus-visible') on every focus change. This retries such a
// selector in a form the engine understands, and never throws for it.

(function () {
  var probeRoot = document.createDocumentFragment();
  // Kept unwrapped: the wrapped one below never throws, so it can't test.
  var nativeFragmentQuery = DocumentFragment.prototype.querySelector;

  function parses(selector) {
    try {
      nativeFragmentQuery.call(probeRoot, selector);
      return true;
    } catch (error) {
      return false;
    }
  }

  var hasFocusWithin = parses(':focus-within');
  if (hasFocusWithin && parses(':focus-visible') && parses(':is(a)') && parses(':where(a)') && parses(':has(a)')) {
    return;
  }

  // Top-level parts of a selector list, split on commas outside (), [] and quotes.
  function splitList(selector) {
    var parts = [];
    var depth = 0;
    var quote = '';
    var start = 0;
    for (var i = 0; i < selector.length; i++) {
      var ch = selector[i];
      if (quote) {
        if (ch === '\\') i++;
        else if (ch === quote) quote = '';
      } else if (ch === '"' || ch === "'") {
        quote = ch;
      } else if (ch === '(' || ch === '[') {
        depth++;
      } else if (ch === ')' || ch === ']') {
        depth--;
      } else if (ch === ',' && depth === 0) {
        parts.push(selector.slice(start, i));
        start = i + 1;
      }
    }
    parts.push(selector.slice(start));
    return parts;
  }

  // A TV only has key focus, so :focus stands in for :focus-visible.
  // :-webkit-any() is M56/M63's :is() for simple selectors.
  // :focus-within is rewritten only on engines that lack it (M56); M63 keeps native :focus-within.
  function rewrite(selector) {
    var simpler = selector
      .replace(/:focus-visible/g, ':focus')
      .replace(/:is\(/g, ':-webkit-any(')
      .replace(/:where\(/g, ':-webkit-any(');
    if (!hasFocusWithin) {
      simpler = simpler.replace(/:focus-within/g, '[data-legacy-focus-within]');
    }
    if (parses(simpler)) return simpler;
    // Keep the list parts that parse; a part with :has() is dropped.
    var kept = splitList(simpler).filter(parses);
    return kept.length ? kept.join(',') : null;
  }

  var rewrites = new Map();

  // The selector to hand the engine, or null when no part of it can work.
  function usable(selector) {
    var text = String(selector);
    if (rewrites.has(text)) return rewrites.get(text);
    var result = parses(text) ? text : rewrite(text);
    rewrites.set(text, result);
    return result;
  }

  // Only selectors with these get the fallback; any other bad selector
  // still throws, as it does natively.
  var NEWER_PSEUDO = /:(?:focus-visible|focus-within|is\(|where\(|has\(|not\()/;

  function isNewerSyntax(error, selector) {
    return error && error.name === 'SyntaxError' && NEWER_PSEUDO.test(String(selector));
  }

  function wrap(proto, name, whenNothingWorks) {
    var native = proto[name];
    if (!native) return;
    proto[name] = function (selector) {
      try {
        return native.call(this, selector);
      } catch (error) {
        if (!isNewerSyntax(error, selector)) throw error;
        var fixed = usable(selector);
        if (fixed === null || fixed === String(selector)) return whenNothingWorks();
        return native.call(this, fixed);
      }
    };
  }

  function noMatch() {
    return false;
  }
  function noElement() {
    return null;
  }
  function noElements() {
    return probeRoot.querySelectorAll('*');
  }

  wrap(Element.prototype, 'matches', noMatch);
  wrap(Element.prototype, 'webkitMatchesSelector', noMatch);
  wrap(Element.prototype, 'closest', noElement);
  wrap(Element.prototype, 'querySelector', noElement);
  wrap(Element.prototype, 'querySelectorAll', noElements);
  wrap(Document.prototype, 'querySelector', noElement);
  wrap(Document.prototype, 'querySelectorAll', noElements);
  wrap(DocumentFragment.prototype, 'querySelector', noElement);
  wrap(DocumentFragment.prototype, 'querySelectorAll', noElements);
})();
