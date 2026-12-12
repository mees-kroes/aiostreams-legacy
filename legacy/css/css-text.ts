// Small scanners for CSS selector and value text, shared by the lowering steps.
// They respect backslash escapes, quoted strings and nested brackets, so a
// Tailwind class such as `.hover\:focus-visible\:ring` or `.w-\[min\(1px\,2px\)\]`
// is never mistaken for a pseudo-class, a function or a list separator.

const OPENERS: Record<string, string> = { '(': ')', '[': ']' };

/** Index just past the escape that starts at `i` (a backslash). */
export function skipEscape(text: string, i: number): number {
  let j = i + 1;
  let hexDigits = 0;
  while (hexDigits < 6 && j < text.length && /[0-9a-fA-F]/.test(text[j])) {
    j++;
    hexDigits++;
  }
  if (hexDigits === 0) return Math.min(j + 1, text.length);
  // One whitespace after a hex escape belongs to the escape.
  if (j < text.length && /\s/.test(text[j])) j++;
  return j;
}

/** Index just past the quoted string that starts at `i`. */
function skipString(text: string, i: number): number {
  const quote = text[i];
  let j = i + 1;
  while (j < text.length && text[j] !== quote) {
    j = text[j] === '\\' ? skipEscape(text, j) : j + 1;
  }
  return j + 1;
}

/** True when `text[i]` is the opening `(` of a CSS `url(` token. */
function isUrlOpen(text: string, i: number): boolean {
  return text[i] === '(' && /(?:^|[^-\w])url$/i.test(text.slice(0, i));
}

/** Index of the bracket that closes the `(` or `[` at `i`, or -1. */
export function findClose(text: string, i: number): number {
  // Unquoted CSS <url-token> (e.g. `url(don't.png)`): quotes inside an unquoted
  // url() do NOT open a string; scan raw characters (respecting `\` escapes) to `)`.
  if (isUrlOpen(text, i)) {
    let k = i + 1;
    while (k < text.length && /\s/.test(text[k])) k++;
    if (k < text.length && text[k] !== '"' && text[k] !== "'") {
      while (k < text.length) {
        if (text[k] === '\\') {
          k = skipEscape(text, k);
          continue;
        }
        if (text[k] === ')') return k;
        k++;
      }
      return -1;
    }
  }
  const stack: string[] = [OPENERS[text[i]]];
  let j = i + 1;
  while (j < text.length) {
    const char = text[j];
    if (char === '\\') {
      j = skipEscape(text, j);
      continue;
    }
    if (char === '"' || char === "'") {
      j = skipString(text, j);
      continue;
    }
    if (char === '(' && isUrlOpen(text, j)) {
      const close = findClose(text, j);
      if (close === -1) return -1;
      j = close + 1;
      continue;
    }
    if (OPENERS[char]) stack.push(OPENERS[char]);
    else if (char === stack[stack.length - 1]) {
      stack.pop();
      if (stack.length === 0) return j;
    }
    j++;
  }
  return -1;
}

/**
 * Calls `visit(char, index)` for each character outside brackets, strings and
 * escapes; `visit` returns the index to continue from, or undefined for the next.
 */
function scanTopLevel(
  text: string,
  visit: (char: string, index: number) => number | void
): void {
  let i = 0;
  while (i < text.length) {
    const char = text[i];
    if (char === '\\') {
      i = skipEscape(text, i);
      continue;
    }
    if (char === '"' || char === "'") {
      i = skipString(text, i);
      continue;
    }
    if (OPENERS[char]) {
      const close = findClose(text, i);
      i = close === -1 ? text.length : close + 1;
      continue;
    }
    const next = visit(char, i);
    i = typeof next === 'number' ? next : i + 1;
  }
}

/** Splits at top-level occurrences of `separator` (a single character), trimmed. */
export function splitTopLevel(text: string, separator: string): string[] {
  const parts: string[] = [];
  let start = 0;
  scanTopLevel(text, (char, i) => {
    if (char === separator) {
      parts.push(text.slice(start, i).trim());
      start = i + 1;
    }
  });
  parts.push(text.slice(start).trim());
  return parts;
}

/** Splits at top-level whitespace, dropping empty parts. */
export function splitWords(text: string): string[] {
  const parts: string[] = [];
  let start = 0;
  scanTopLevel(text, (char, i) => {
    if (/\s/.test(char)) {
      if (i > start) parts.push(text.slice(start, i));
      start = i + 1;
    }
  });
  if (start < text.length) parts.push(text.slice(start));
  return parts.filter((part) => part.length > 0);
}

/**
 * Rewrites function calls in a value, innermost first. `rewrite` gets the
 * lower-case function name, its (already rewritten) argument text and the names
 * of the enclosing functions, and returns the replacement or null to keep it.
 */
export function rewriteCalls(
  value: string,
  rewrite: (name: string, args: string, parents: string[]) => string | null,
  parents: string[] = []
): string {
  let out = '';
  let i = 0;
  while (i < value.length) {
    const char = value[i];
    if (char === '\\') {
      const end = skipEscape(value, i);
      out += value.slice(i, end);
      i = end;
      continue;
    }
    if (char === '"' || char === "'") {
      const end = skipString(value, i);
      out += value.slice(i, end);
      i = end;
      continue;
    }
    if (char === '(') {
      const name = /[-\w]*$/.exec(out)?.[0].toLowerCase() ?? '';
      const close = findClose(value, i);
      if (close === -1) return out + value.slice(i);
      const inner = value.slice(i + 1, close);
      // url() holds a raw address, not CSS values.
      const args =
        name === 'url' ? inner : rewriteCalls(inner, rewrite, [...parents, name]);
      const replacement = name ? rewrite(name, args, parents) : null;
      if (replacement === null) out += `(${args})`;
      else out = out.slice(0, out.length - name.length) + replacement;
      i = close + 1;
      continue;
    }
    out += char;
    i++;
  }
  return out;
}
