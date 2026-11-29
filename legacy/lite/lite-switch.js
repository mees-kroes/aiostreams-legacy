// Lite mode switch (legacy/LITE-MODE.md): a hint at start and a panel the
// remote opens, to turn reduced animations on or off. Joined into the prelude
// right after lite-prelude.js, so plain ES5 that Chromium 63 parses.
// The hint and panel are plain divs with no role, no tabindex and never
// focused, so the app's focus navigation and dialog detection never see them.

(function () {
  var STORAGE_KEY = 'legacy.lite';
  var LITE_CLASS = 'legacy-lite';
  var HINT_ID = 'legacy-lite-hint';
  var PANEL_ID = 'legacy-lite-panel';
  var HINT_MS = 8000;
  // Long enough for "Restarting..." to reach the screen before the reload.
  var RESTART_DELAY_MS = 300;
  var TOP = 2147483647;

  var hint = null;
  var panel = null;
  var actionLine = null;
  var restarting = false;
  var started = false;

  // The one place that says which remote key opens the panel.
  function isTriggerKey(e) {
    if (e.keyCode === 10252 || e.key === 'MediaPlayPause') return true;
    if (e.keyCode === 415 || e.key === 'MediaPlay') return true;
    return false;
  }

  // TV Back, plus Escape for desktop tests.
  function isBackKey(e) {
    return e.keyCode === 10009 || e.keyCode === 27 || e.key === 'XF86Back';
  }

  function isOkKey(e) {
    return e.keyCode === 13;
  }

  // What is in effect now, not what is stored: the prelude set the class.
  function liteIsOn() {
    return document.documentElement.classList.contains(LITE_CLASS);
  }

  function stateText() {
    return liteIsOn() ? 'ON' : 'OFF';
  }

  function stop(e) {
    e.stopImmediatePropagation();
    e.preventDefault();
  }

  function remove(el) {
    if (el && el.parentNode) el.parentNode.removeChild(el);
  }

  function showHint() {
    hint = document.createElement('div');
    hint.id = HINT_ID;
    // Clicks pass through: the hint only informs.
    hint.style.cssText =
      'position:fixed;left:0;right:0;bottom:48px;z-index:' + TOP + ';' +
      'text-align:center;pointer-events:none';
    var label = document.createElement('span');
    label.style.cssText =
      'display:inline-block;padding:16px 36px;border-radius:999px;' +
      'background:#101010;border:2px solid #ffffff;color:#ffffff;' +
      'font:28px/1.4 sans-serif';
    label.textContent =
      'Reduced animations: ' + stateText() + '. Press Play/Pause for options.';
    hint.appendChild(label);
    document.body.appendChild(hint);
    setTimeout(hideHint, HINT_MS);
  }

  function hideHint() {
    remove(hint);
    hint = null;
  }

  function line(text, css) {
    var el = document.createElement('div');
    el.style.cssText = css;
    el.textContent = text;
    return el;
  }

  function actionText() {
    return liteIsOn()
      ? 'OK: turn off and restart the app'
      : 'OK: turn on and restart the app';
  }

  function openPanel() {
    if (panel || !document.body) return;
    hideHint();
    panel = document.createElement('div');
    panel.id = PANEL_ID;
    panel.style.cssText =
      'position:fixed;left:0;top:0;right:0;bottom:0;z-index:' + TOP + ';' +
      'display:flex;align-items:center;justify-content:center;' +
      'background:rgba(0,0,0,0.75)';
    var card = document.createElement('div');
    card.style.cssText =
      'max-width:900px;padding:48px 64px;border-radius:16px;' +
      'background:#1c1c1c;border:3px solid #ffffff;color:#ffffff;' +
      'font:32px/1.5 sans-serif;text-align:center';
    var title = line(
      'Reduced animations: ' + stateText(),
      'font-size:44px;font-weight:700;margin-bottom:32px'
    );
    card.appendChild(title);
    actionLine = line(actionText(), 'margin-bottom:16px');
    card.appendChild(actionLine);
    card.appendChild(line('Back: close', 'color:#bbbbbb'));
    panel.appendChild(card);
    document.body.appendChild(panel);
  }

  function closePanel() {
    remove(panel);
    panel = null;
    actionLine = null;
  }

  // Storage that is off can throw, or drop the value without a word.
  function save(value) {
    try {
      window.localStorage.setItem(STORAGE_KEY, value);
      return window.localStorage.getItem(STORAGE_KEY) === value;
    } catch (error) {
      return false;
    }
  }

  function flip() {
    var value = liteIsOn() ? 'off' : 'on';
    if (!save(value)) {
      actionLine.textContent = 'Cannot save on this TV';
      return;
    }
    restarting = true;
    actionLine.textContent = 'Restarting...';
    setTimeout(function () {
      window.location.reload();
    }, RESTART_DELAY_MS);
  }

  function onPanelKey(e) {
    if (restarting) return;
    if (isOkKey(e)) {
      flip();
      return;
    }
    if (isBackKey(e) || isTriggerKey(e)) closePanel();
  }

  // Opens the panel only for a press the app left alone, so the player keeps
  // its keys without this file knowing anything about the app.
  function openIfAppLeftIt(e) {
    setTimeout(function () {
      if (!e.defaultPrevented) openPanel();
    }, 0);
  }

  function onKeyDown(e) {
    if (panel) {
      // Nothing reaches the app while the panel is up.
      stop(e);
      if (!e.repeat) onPanelKey(e);
      return;
    }
    if (e.repeat || !isTriggerKey(e)) return;
    if (hint) {
      // During the hint the key is always ours: the way that always works.
      stop(e);
      openPanel();
      return;
    }
    openIfAppLeftIt(e);
  }

  function registerRemoteKeys() {
    var input = window.tizen && window.tizen.tvinputdevice;
    if (!input) return;
    // One at a time, so a key this remote lacks does not stop the other.
    try {
      input.registerKey('MediaPlayPause');
    } catch (error) {}
    try {
      input.registerKey('MediaPlay');
    } catch (error) {}
  }

  function start() {
    if (started || !document.body) return;
    started = true;
    showHint();
  }

  // Capture on window, now: ahead of the app's own listeners.
  window.addEventListener('keydown', onKeyDown, true);
  registerRemoteKeys();

  if (document.body && document.readyState !== 'loading') {
    start();
  } else {
    document.addEventListener('DOMContentLoaded', start);
    window.addEventListener('load', start);
  }
})();
