export const TOUCH_CONTROLS_HTML = `<div class="touch-controls" id="touch-controls" data-mode="joystick" role="group" aria-label="Touch navigation controls" data-i18n-aria-label="touch.ariaLabel">
  <button id="touch-ptt" type="button" class="plaque touch-ptt" data-state="off" aria-pressed="false" hidden>
    <svg viewBox="0 0 24 24" aria-hidden="true"><use href="#icon-mic"/></svg>
    <span id="touch-ptt-label" data-i18n="touch.pttHold">Hold to talk</span>
  </button>
  <button id="touch-mode-toggle" type="button" class="plaque button-quiet touch-mode-toggle" data-state="off" aria-pressed="false" title="Tap pad" data-i18n-title="touch.modeTapPad" data-i18n="touch.modeTapPad">Tap pad</button>
  <div id="joystick" aria-hidden="true"><span id="joystick-thumb"></span></div>
  <span class="touch-hint" id="touch-hint" data-i18n-html="touch.hintHtml">Push farther to run<br />Drag the scene to look</span>
</div>`;

export function mountTouchControls(hudRoot = null, doc = document) {
  const target = hudRoot ?? doc.getElementById('hud');
  if (!target) return null;
  let root = doc.getElementById('touch-controls');
  if (!root) {
    const tpl = doc.createElement('template');
    tpl.innerHTML = TOUCH_CONTROLS_HTML;
    root = tpl.content.firstElementChild;
    target.append(root);
  }
  return root;
}
