// AbortController, AbortSignal and fetch's `signal` option. Native from
// Chrome 66. The app's 10 s server probe and TanStack Query's cancelling rely
// on fetch rejecting with an AbortError once its signal fires.

(function () {
  if (typeof AbortController === 'function') return;

  function abortError() {
    return new DOMException('signal is aborted without reason', 'AbortError');
  }

  // A plain object with its own listener list: EventTarget can't be
  // subclassed or constructed before Chrome 64. Named apart from the globals
  // so the hoisted declarations don't answer the typeof test above.
  function LegacyAbortSignal() {
    this.aborted = false;
    this.reason = undefined;
    this.onabort = null;
    this._listeners = [];
  }

  LegacyAbortSignal.prototype.addEventListener = function (type, listener, options) {
    if (type !== 'abort' || !listener) return;
    for (var i = 0; i < this._listeners.length; i++) {
      if (this._listeners[i].listener === listener) return;
    }
    var once = !!(options && typeof options === 'object' && options.once);
    this._listeners.push({ listener: listener, once: once });
  };

  LegacyAbortSignal.prototype.removeEventListener = function (type, listener) {
    if (type !== 'abort') return;
    this._listeners = this._listeners.filter(function (entry) {
      return entry.listener !== listener;
    });
  };

  LegacyAbortSignal.prototype.dispatchEvent = function (event) {
    var signal = this;
    var listeners = this._listeners.slice();
    if (typeof this.onabort === 'function') this.onabort.call(this, event);
    listeners.forEach(function (entry) {
      if (entry.once) signal.removeEventListener('abort', entry.listener);
      if (typeof entry.listener === 'function') entry.listener.call(signal, event);
      else entry.listener.handleEvent(event);
    });
    return true;
  };

  LegacyAbortSignal.prototype.throwIfAborted = function () {
    if (this.aborted) throw this.reason;
  };

  function signalAbort(signal, reason) {
    if (signal.aborted) return;
    signal.aborted = true;
    signal.reason = reason === undefined ? abortError() : reason;
    var event = new Event('abort');
    signal.dispatchEvent(event);
  }

  LegacyAbortSignal.abort = function (reason) {
    var signal = new LegacyAbortSignal();
    signalAbort(signal, reason);
    return signal;
  };

  LegacyAbortSignal.timeout = function (ms) {
    var signal = new LegacyAbortSignal();
    setTimeout(function () {
      signalAbort(signal, new DOMException('signal timed out', 'TimeoutError'));
    }, ms);
    return signal;
  };

  function LegacyAbortController() {
    this.signal = new LegacyAbortSignal();
  }

  LegacyAbortController.prototype.abort = function (reason) {
    signalAbort(this.signal, reason);
  };

  window.AbortSignal = LegacyAbortSignal;
  window.AbortController = LegacyAbortController;
})();

// fetch(url, { signal }): Chrome 66 reads the option. Before that the request
// runs on; this makes the promise reject when the signal fires, like native.
(function () {
  if (typeof fetch !== 'function') return;
  var readsSignal = false;
  try {
    new Request('about:blank', {
      get signal() {
        readsSignal = true;
        return undefined;
      },
    });
  } catch (error) {
    // Treated as not reading it.
  }
  if (readsSignal) return;

  var nativeFetch = window.fetch;
  window.fetch = function fetch(input, init) {
    var signal = init && init.signal;
    if (!signal || typeof signal.addEventListener !== 'function') {
      return nativeFetch.apply(window, arguments);
    }
    if (signal.aborted) return Promise.reject(signal.reason);
    return new Promise(function (resolve, reject) {
      function onAbort() {
        reject(signal.reason);
      }
      signal.addEventListener('abort', onAbort);
      nativeFetch.call(window, input, init).then(
        function (response) {
          signal.removeEventListener('abort', onAbort);
          resolve(response);
        },
        function (error) {
          signal.removeEventListener('abort', onAbort);
          reject(error);
        }
      );
    });
  };
})();

// addEventListener(type, fn, { signal }): native from Chrome 90, so every
// target TV lacks it. framer-motion removes its press and hover listeners by
// aborting that signal; without this they pile up on each element.
(function () {
  if (typeof EventTarget !== 'function' || !EventTarget.prototype.addEventListener) return;
  var readsSignal = false;
  var probe = document.createElement('div');
  var noop = function () {};
  var probeOptions = {
    get signal() {
      readsSignal = true;
      return undefined;
    },
  };
  probe.addEventListener('legacy-probe', noop, probeOptions);
  probe.removeEventListener('legacy-probe', noop, probeOptions);
  if (readsSignal) return;

  var nativeAdd = EventTarget.prototype.addEventListener;
  EventTarget.prototype.addEventListener = function addEventListener(type, listener, options) {
    var signal = options && typeof options === 'object' ? options.signal : undefined;
    if (!signal || typeof signal.addEventListener !== 'function') {
      return nativeAdd.call(this, type, listener, options);
    }
    if (signal.aborted) return;
    var target = this;
    nativeAdd.call(this, type, listener, options);
    signal.addEventListener(
      'abort',
      function () {
        target.removeEventListener(type, listener, options);
      },
      { once: true }
    );
  };
})();
