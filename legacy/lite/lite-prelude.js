// Lite mode (legacy/LITE-MODE.md): sets html.legacy-lite and turns on
// upstream's own reduced-motion paths. Default on below Chromium 85 (every TV
// this build is for); localStorage 'legacy.lite' = 'on' or 'off' overrides.
// prefers-reduced-motion is native from Chrome 74, so on Chromium 63 those
// paths never switch on by themselves.

(function () {
  var STORAGE_KEY = 'legacy.lite';
  var LITE_CLASS = 'legacy-lite';
  var FIRST_FULL_CHROME = 85;

  function chromeVersion() {
    var match = /Chrome\/(\d+)/.exec(navigator.userAgent);
    return match ? Number(match[1]) : 0;
  }

  function onByDefault() {
    var version = chromeVersion();
    if (version) return version < FIRST_FULL_CHROME;
    // 2017-2019 Samsung user agents carry no Chrome/NN token.
    return !!window.tizen;
  }

  function storedChoice() {
    try {
      return window.localStorage.getItem(STORAGE_KEY);
    } catch (error) {
      // Storage can be switched off; then the default applies.
      return null;
    }
  }

  function liteIsOn() {
    var choice = storedChoice();
    if (choice === 'on') return true;
    if (choice === 'off') return false;
    return onByDefault();
  }

  if (!liteIsOn()) return;

  document.documentElement.classList.add(LITE_CLASS);

  if (typeof window.matchMedia !== 'function') return;

  // The queries the app and the motion library ask, with their answer under
  // lite. The motion library asks the bare '(prefers-reduced-motion)'.
  var ANSWERS = {
    '(prefers-reduced-motion:reduce)': { media: '(prefers-reduced-motion: reduce)', matches: true },
    '(prefers-reduced-motion)': { media: '(prefers-reduced-motion)', matches: true },
    '(prefers-reduced-motion:no-preference)': {
      media: '(prefers-reduced-motion: no-preference)',
      matches: false,
    },
  };

  function noop() {}

  // A MediaQueryList whose answer never changes while the page runs: lite is
  // read once at start, so no 'change' ever fires and listeners are not kept.
  function fixedMediaQueryList(answer) {
    return {
      media: answer.media,
      matches: answer.matches,
      onchange: null,
      addListener: noop,
      removeListener: noop,
      addEventListener: noop,
      removeEventListener: noop,
      dispatchEvent: function () {
        return true;
      },
    };
  }

  var nativeMatchMedia = window.matchMedia;

  window.matchMedia = function matchMedia(query) {
    var key = String(query).replace(/\s+/g, '').toLowerCase();
    if (Object.prototype.hasOwnProperty.call(ANSWERS, key)) {
      return fixedMediaQueryList(ANSWERS[key]);
    }
    return nativeMatchMedia.call(window, query);
  };
})();
