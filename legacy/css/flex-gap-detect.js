/* Sets html.no-flex-gap where flex containers ignore `gap` (before Chrome 84).
   legacy/css/flex-gap.ts scopes its margin stand-in under that class, so newer
   engines are not spaced twice. Plain ES5: it runs uncompiled, before the app. */
(function () {
  var root = document.documentElement;
  var box = document.createElement('div');
  box.style.cssText =
    'display:flex;flex-direction:column;row-gap:1px;position:absolute;visibility:hidden';
  box.appendChild(document.createElement('div'));
  box.appendChild(document.createElement('div'));
  root.appendChild(box);
  var hasFlexGap = box.scrollHeight === 1;
  root.removeChild(box);
  if (!hasFlexGap) root.classList.add('no-flex-gap');
})();
