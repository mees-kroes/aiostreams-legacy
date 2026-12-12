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

  function skipEscape(text, i) {
    var j = i + 1;
    var hex = 0;
    while (hex < 6 && j < text.length && /[0-9a-fA-F]/.test(text.charAt(j))) {
      j++;
      hex++;
    }
    if (hex === 0) return Math.min(j + 1, text.length);
    if (j < text.length && /\s/.test(text.charAt(j))) j++;
    return j;
  }

  function skipString(text, i) {
    var quote = text.charAt(i);
    var j = i + 1;
    while (j < text.length && text.charAt(j) !== quote) {
      j = text.charAt(j) === '\\' ? skipEscape(text, j) : j + 1;
    }
    return j < text.length ? j + 1 : j;
  }

  var NEWER_PSEUDO_AT = /^:(?:focus-visible(?![-\w])|focus-within(?![-\w])|is\(|where\(|has\(|not\()/i;
  var FOCUS_VISIBLE_AT = /^:focus-visible(?![-\w])/i;
  var FOCUS_WITHIN_AT = /^:focus-within(?![-\w])/i;
  var IS_WHERE_AT = /^:(?:is|where)\(/i;

  function hasNewerPseudo(selector) {
    var text = String(selector);
    var i = 0;
    while (i < text.length) {
      var ch = text.charAt(i);
      if (ch === '\\') {
        i = skipEscape(text, i);
      } else if (ch === '"' || ch === "'") {
        i = skipString(text, i);
      } else if (ch === ':') {
        if (text.charAt(i + 1) === ':') {
          i += 2;
        } else if (NEWER_PSEUDO_AT.test(text.slice(i))) {
          return true;
        } else {
          i++;
        }
      } else {
        i++;
      }
    }
    return false;
  }

  // A TV only has key focus, so :focus stands in for :focus-visible.
  // :-webkit-any() is M56/M63's :is() for simple selectors.
  // :focus-within is rewritten only on engines that lack it (M56); M63 keeps native :focus-within.
  // Quoted strings and backslash escapes are copied verbatim so attribute values are never corrupted.
  function replacePseudos(selector) {
    var out = '';
    var i = 0;
    while (i < selector.length) {
      var ch = selector.charAt(i);
      if (ch === '\\') {
        var escEnd = skipEscape(selector, i);
        out += selector.slice(i, escEnd);
        i = escEnd;
      } else if (ch === '"' || ch === "'") {
        var strEnd = skipString(selector, i);
        out += selector.slice(i, strEnd);
        i = strEnd;
      } else if (ch === ':') {
        if (selector.charAt(i + 1) === ':') {
          out += '::';
          i += 2;
        } else {
          var tail = selector.slice(i);
          var m;
          if ((m = FOCUS_VISIBLE_AT.exec(tail))) {
            out += ':focus';
            i += m[0].length;
          } else if (!hasFocusWithin && (m = FOCUS_WITHIN_AT.exec(tail))) {
            out += '[data-legacy-focus-within]';
            i += m[0].length;
          } else if ((m = IS_WHERE_AT.exec(tail))) {
            out += ':-webkit-any(';
            i += m[0].length;
          } else {
            out += ch;
            i++;
          }
        }
      } else {
        out += ch;
        i++;
      }
    }
    return out;
  }

  function rewrite(selector) {
    var simpler = replacePseudos(selector);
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
    if (rewrites.size >= 500) rewrites.clear();
    rewrites.set(text, result);
    return result;
  }

  // Only selectors with these (outside quoted strings and escapes) get the fallback;
  // any other bad selector still throws, as it does natively.
  function isNewerSyntax(error, selector) {
    return !!(error && error.name === 'SyntaxError' && hasNewerPseudo(selector));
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
