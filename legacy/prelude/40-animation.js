// Web Animations pieces Chromium 63 lacks. Its element.animate() works but
// returns an Animation without `finished`, and elements have no getAnimations.

(function () {
  if (!Element.prototype.animate) return;
  if (Element.prototype.getAnimations) return;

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

  var nativeAnimate = Element.prototype.animate;
  Element.prototype.animate = function animate(keyframes, options) {
    var animation = nativeAnimate.call(this, keyframes, options);
    addFinished(animation);
    track(this, animation, options);
    return animation;
  };

  Element.prototype.getAnimations = function getAnimations() {
    var mine = [];
    for (var i = 0; i < running.length; i++) {
      if (running[i].element === this && isListed(running[i])) mine.push(running[i].animation);
    }
    return mine;
  };

  // KeyframeEffect: a global from Chrome 75. Only so `x instanceof
  // KeyframeEffect` answers false instead of throwing; M63 animations have no
  // `effect` to read.
  if (typeof KeyframeEffect === 'undefined') {
    window.KeyframeEffect = function KeyframeEffect() {
      throw new TypeError('KeyframeEffect is not supported by this engine');
    };
  }
})();
