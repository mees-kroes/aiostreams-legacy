// Web Animations pieces Chromium 63 lacks. Its element.animate() works but
// returns an Animation without `finished` or `effect`, and elements have no
// getAnimations.

(function () {
  if (!Element.prototype.animate) return;
  var needsList = !Element.prototype.getAnimations;
  // Animation.effect: native from Chrome 75. Each animation is checked again
  // below; this only decides whether animate() needs wrapping at all.
  var needsEffect = !(
    typeof Animation !== 'undefined' &&
    Animation.prototype &&
    'effect' in Animation.prototype
  );
  if (!needsList && !needsEffect) return;

  // Animation.finished: native from Chrome 84. The card preview and the art
  // wash chain work on it.
  function addFinished(animation) {
    if ('finished' in animation) return;
    var finished = new Promise(function (resolve, reject) {
      animation.addEventListener('finish', function () {
        resolve(animation);
      });
      animation.addEventListener('cancel', function () {
        reject(new DOMException('The user aborted a request.', 'AbortError'));
      });
    });
    // A cancelled animation nobody waits on must not log an unhandled rejection.
    finished.catch(function () {});
    animation.finished = finished;
  }

  // Element.getAnimations: native from Chrome 84. Only animations started
  // with element.animate() are known; CSS transitions are not listed. Like
  // native, a finished animation stays listed only while its fill holds it.
  var running = [];

  function holdsAfterFinish(options) {
    var fill = options && typeof options === 'object' ? options.fill : undefined;
    return fill === 'forwards' || fill === 'both';
  }

  function isListed(entry) {
    var state = entry.animation.playState;
    if (state === 'idle') return false;
    if (state === 'finished') return entry.holds;
    return true;
  }

  function forget(animation) {
    for (var i = 0; i < running.length; i++) {
      if (running[i].animation === animation) {
        running.splice(i, 1);
        return;
      }
    }
  }

  // Entries of elements gone from the page are dropped, so held fills don't pile up.
  function pruneDetached() {
    running = running.filter(function (entry) {
      return entry.element.isConnected;
    });
  }

  function track(element, animation, options) {
    pruneDetached();
    var holds = holdsAfterFinish(options);
    running.push({ element: element, animation: animation, holds: holds });
    animation.addEventListener('finish', function () {
      if (!holds) forget(animation);
    });
    animation.addEventListener('cancel', function () {
      forget(animation);
    });
  }

  // CSS timing functions. cubicBezier solves x(t) = x by Newton's method (8
  // steps, then bisection), using Blink's 1 / (200 * duration_s) epsilon so
  // progress matches the transform Chromium 63 actually draws when glide.ts
  // subtracts toGo from getBoundingClientRect().
  function cubicBezier(x1, y1, x2, y2) {
    var cx = 3 * x1;
    var bx = 3 * (x2 - x1) - cx;
    var ax = 1 - cx - bx;
    var cy = 3 * y1;
    var by = 3 * (y2 - y1) - cy;
    var ay = 1 - cy - by;
    function sampleX(t) { return ((ax * t + bx) * t + cx) * t; }
    function sampleY(t) { return ((ay * t + by) * t + cy) * t; }
    function slopeX(t) { return (3 * ax * t + 2 * bx) * t + cx; }
    function solveT(x, eps) {
      var t = x;
      var i;
      for (i = 0; i < 8; i++) {
        var error = sampleX(t) - x;
        if (Math.abs(error) < eps) {
          if (t >= 0 && t <= 1) return t;
          break;
        }
        var slope = slopeX(t);
        if (Math.abs(slope) < 1e-6) break;
        t -= error / slope;
      }
      var lo = 0;
      var hi = 1;
      t = x;
      for (i = 0; i < 60; i++) {
        var value = sampleX(t);
        if (Math.abs(value - x) < eps) return t;
        if (value < x) lo = t;
        else hi = t;
        t = (lo + hi) / 2;
      }
      return t;
    }
    return function (x, eps) {
      if (x <= 0) return 0;
      if (x >= 1) return 1;
      return sampleY(solveT(x, eps || 1e-7));
    };
  }

  function linear(x) {
    return x;
  }

  var namedEasings = {
    linear: linear,
    ease: cubicBezier(0.25, 0.1, 0.25, 1),
    'ease-in': cubicBezier(0.42, 0, 1, 1),
    'ease-out': cubicBezier(0, 0, 0.58, 1),
    'ease-in-out': cubicBezier(0.42, 0, 0.58, 1)
  };

  // Anything not understood (steps(), a typo) runs linear.
  function easingFunction(text) {
    var name = String(text == null ? 'linear' : text).replace(/^\s+|\s+$/g, '').toLowerCase();
    if (Object.prototype.hasOwnProperty.call(namedEasings, name)) return namedEasings[name];
    var match = /^cubic-bezier\(([^,]+),([^,]+),([^,]+),([^,)]+)\)$/.exec(name);
    if (!match) return linear;
    var x1 = parseFloat(match[1]);
    var y1 = parseFloat(match[2]);
    var x2 = parseFloat(match[3]);
    var y2 = parseFloat(match[4]);
    if (!isFinite(x1) || !isFinite(y1) || !isFinite(x2) || !isFinite(y2)) return linear;
    if (x1 < 0 || x1 > 1 || x2 < 0 || x2 > 1) return linear;
    return cubicBezier(x1, y1, x2, y2);
  }

  function timingOf(options) {
    var given = typeof options === 'number' ? { duration: options } : options || {};
    var duration = Number(given.duration);
    var delay = Number(given.delay);
    return {
      duration: isFinite(duration) && duration > 0 ? duration : 0,
      delay: isFinite(delay) ? delay : 0,
      ease: easingFunction(given.easing),
      fill: given.fill || 'none'
    };
  }

  // Animation.effect: native from Chrome 75. glide.ts reads
  // effect.getComputedTiming().progress to hand a held key's glide over without
  // a snap. Only progress is given, for one iteration played forwards. It is a
  // plain object, so the glass surface's `instanceof KeyframeEffect` stays false.
  function addEffect(animation, options) {
    if ('effect' in animation) return;
    var timing = timingOf(options);
    var holdsAfter = timing.fill === 'forwards' || timing.fill === 'both';
    var holdsBefore = timing.fill === 'backwards' || timing.fill === 'both';
    var cancelled = false;

    // cancel() marks it at once, before its cancel event is dispatched; play()
    // starts it over. Avoid also latching on the queued 'cancel' event when
    // cancel() is wrapped, or a replay right after cancel() would be clobbered.
    var nativeCancel = animation.cancel;
    if (typeof nativeCancel === 'function') {
      animation.cancel = function cancel() {
        cancelled = true;
        return nativeCancel.apply(this, arguments);
      };
    } else {
      animation.addEventListener('cancel', function () {
        cancelled = true;
      });
    }
    var nativePlay = animation.play;
    if (typeof nativePlay === 'function') {
      animation.play = function play() {
        cancelled = false;
        return nativePlay.apply(this, arguments);
      };
    }

    function progress() {
      var state = animation.playState;
      var time = animation.currentTime;
      if (cancelled || state === 'idle' || time == null) return null;
      if (state === 'finished') return holdsAfter ? 1 : null;
      if (time < timing.delay) return holdsBefore ? 0 : null;
      if (timing.duration <= 0) return 1;
      var t = Math.min(1, Math.max(0, (time - timing.delay) / timing.duration));
      var eps = Math.min(0.05, Math.max(1e-6, 5 / timing.duration));
      return timing.ease(t, eps);
    }

    animation.effect = {
      getComputedTiming: function getComputedTiming() {
        return { progress: progress() };
      },
      updateTiming: function updateTiming() {}
    };
  }

  var nativeAnimate = Element.prototype.animate;
  Element.prototype.animate = function animate(keyframes, options) {
    var animation = nativeAnimate.call(this, keyframes, options);
    if (needsList) {
      addFinished(animation);
      track(this, animation, options);
    }
    addEffect(animation, options);
    return animation;
  };

  if (needsList) {
    Element.prototype.getAnimations = function getAnimations() {
      var mine = [];
      for (var i = 0; i < running.length; i++) {
        if (running[i].element === this && isListed(running[i])) mine.push(running[i].animation);
      }
      return mine;
    };
  }

  // KeyframeEffect: a global from Chrome 75. Only so `x instanceof
  // KeyframeEffect` answers false instead of throwing.
  if (typeof KeyframeEffect === 'undefined') {
    window.KeyframeEffect = function KeyframeEffect() {
      throw new TypeError('KeyframeEffect is not supported by this engine');
    };
  }
})();
