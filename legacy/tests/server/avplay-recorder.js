// Test only, appended after legacy/harness/tizen-stub.js by serve-app.mjs:
// records every webapis.avplay call (method and short argument text) in
// window.__walkAvplayCalls, so the walk can print what the player asked for.
// Getters (getState, getCurrentTime...) are polled all the time and left out.
// It also plays a pretend 90-minute film (see the end), so the player controls show.
// Plain ES5: it runs before anything else on Chromium 47 and 63.
(function () {
  var avplay = window.webapis && window.webapis.avplay;
  if (!avplay) return;
  var calls = [];
  window.__walkAvplayCalls = calls;

  function argumentText(value) {
    if (typeof value === 'function') return 'function';
    if (typeof value === 'string') return JSON.stringify(value.slice(0, 200));
    if (value === null || typeof value !== 'object') return String(value);
    try {
      return JSON.stringify(value).slice(0, 200);
    } catch (error) {
      return '[object]';
    }
  }

  function wrap(name, original) {
    return function () {
      var parts = [];
      for (var i = 0; i < arguments.length; i++) parts.push(argumentText(arguments[i]));
      if (calls.length < 500) calls.push(name + '(' + parts.join(', ') + ')');
      return original.apply(this, arguments);
    };
  }

  for (var name in avplay) {
    if (typeof avplay[name] !== 'function') continue;
    if (name.indexOf('get') === 0) continue;
    avplay[name] = wrap(name, avplay[name]);
  }

  // A pretend 90-minute film, so the player leaves its spinner and can show its
  // controls: buffering ends right after play(), and the clock runs while playing.
  var DURATION_MS = 90 * 60 * 1000;
  var listener = {};
  var positionMs = 0;
  var playingSince = null;

  function now() {
    return new Date().getTime();
  }
  function currentMs() {
    if (playingSince === null) return positionMs;
    return Math.min(DURATION_MS, positionMs + now() - playingSince);
  }
  function tell(name) {
    if (typeof listener[name] === 'function') listener[name]();
  }

  var setListener = avplay.setListener;
  avplay.setListener = function (value) {
    listener = value || {};
    return setListener.apply(this, arguments);
  };
  var play = avplay.play;
  avplay.play = function () {
    var result = play.apply(this, arguments);
    if (playingSince === null) playingSince = now();
    tell('onbufferingstart');
    setTimeout(function () { tell('onbufferingcomplete'); }, 300);
    return result;
  };
  var pause = avplay.pause;
  avplay.pause = function () {
    positionMs = currentMs();
    playingSince = null;
    return pause.apply(this, arguments);
  };
  var stop = avplay.stop;
  avplay.stop = function () {
    positionMs = 0;
    playingSince = null;
    return stop.apply(this, arguments);
  };
  var seekTo = avplay.seekTo;
  avplay.seekTo = function (ms) {
    positionMs = Math.max(0, Math.min(DURATION_MS, Number(ms) || 0));
    if (playingSince !== null) playingSince = now();
    return seekTo.apply(this, arguments);
  };
  avplay.getDuration = function () { return DURATION_MS; };
  avplay.getCurrentTime = function () { return currentMs(); };
})();
