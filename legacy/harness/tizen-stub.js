// Harness only, never shipped: stands in for what a Samsung TV injects
// (window.tizen) and loads ($WEBAPIS/webapis/webapis.js: window.webapis.avplay),
// so the app picks its TV layout in a desktop browser. Nothing plays.
// Plain ES5, as it runs before anything else on Chromium 63.
(function () {
  function noop() {}

  var REMOTE_KEYS = [
    'ChannelUp', 'ChannelDown', '0', '1', '2', '3', '4', '5', '6', '7', '8', '9',
    'MediaPlayPause', 'MediaPlay', 'MediaPause', 'MediaStop', 'MediaRewind',
    'MediaFastForward', 'MediaTrackPrevious', 'MediaTrackNext'
  ];

  var volume = 50;
  var muted = false;

  window.tizen = {
    application: {
      getCurrentApplication: function () {
        return {
          exit: function () {
            console.log('[tizen-stub] application exit');
          }
        };
      }
    },
    systeminfo: {
      getCapability: function (key) {
        if (key === 'http://tizen.org/system/model_name') return 'HARNESS';
        return '';
      }
    },
    tvinputdevice: {
      getSupportedKeys: function () {
        return REMOTE_KEYS.map(function (name) {
          return { name: name };
        });
      },
      registerKey: noop,
      unregisterKey: noop
    },
    tvaudiocontrol: {
      getVolume: function () { return volume; },
      setVolume: function (v) { volume = v; },
      isMute: function () { return muted; },
      setMute: function (m) { muted = m; },
      setVolumeChangeListener: noop,
      unsetVolumeChangeListener: noop
    }
  };

  var state = 'NONE';

  window.webapis = {
    avplay: {
      open: function () { state = 'IDLE'; },
      close: function () { state = 'NONE'; },
      prepareAsync: function (onSuccess) {
        state = 'READY';
        setTimeout(onSuccess, 0);
      },
      play: function () { state = 'PLAYING'; },
      pause: function () { state = 'PAUSED'; },
      stop: function () { state = 'IDLE'; },
      seekTo: function (ms, onSuccess) { setTimeout(onSuccess, 0); },
      getState: function () { return state; },
      getDuration: function () { return 0; },
      getCurrentTime: function () { return 0; },
      setListener: noop,
      setDisplayRect: noop,
      setDisplayMethod: noop,
      setStreamingProperty: noop,
      getTotalTrackInfo: function () { return []; },
      getCurrentStreamInfo: function () { return []; },
      setSelectTrack: noop,
      setSilentSubtitle: noop,
      suspend: noop,
      restore: noop
    }
  };

  console.log('[tizen-stub] window.tizen and webapis.avplay stubbed');
})();
