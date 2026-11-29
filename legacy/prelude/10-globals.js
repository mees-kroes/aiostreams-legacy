// globalThis: native from Chrome 71. Code the build does not compile (workers
// excepted) may name it before core-js would supply it.
if (typeof globalThis === 'undefined') {
  window.globalThis = window;
}
