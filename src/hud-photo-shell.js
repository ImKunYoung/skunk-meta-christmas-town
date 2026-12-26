export {
  clampPhotoZoom,
  formatPhotoZoom,
  fovToPhotoZoom,
  PHOTO_ZOOM_STEP,
  photoZoomToFov,
} from './photo-zoom.js';

export const PHOTO_SHELL_HTML = `<div id="photo-bar" class="photo-bar plaque" role="toolbar" aria-label="Photo mode controls" data-i18n-aria-label="photo.toolbarAria" hidden>
  <button id="photo-shutter" type="button" class="photo-btn photo-btn-shutter reflow-btn" aria-label="Shutter, take photo snapshot (Space)" data-i18n-aria-label="photo.shutterAria">
    <svg viewBox="0 0 24 24" aria-hidden="true"><use href="#icon-photo"/></svg>
    <span id="photo-shutter-label" data-i18n="photo.shutter">Shutter</span>
  </button>
  <button id="photo-move-toggle" type="button" class="photo-btn photo-move-toggle reflow-btn" aria-pressed="false" aria-label="Move, toggle touch movement controls" data-i18n-aria-label="photo.moveToggleAria">
    <svg viewBox="0 0 24 24" aria-hidden="true"><use href="#icon-compass"/></svg>
    <span id="photo-move-label" data-i18n="photo.move">Move</span>
  </button>
  <button id="photo-tools-toggle" type="button" class="photo-btn photo-tools-toggle reflow-btn" aria-expanded="false" aria-controls="photo-tools-drawer" aria-label="Tools, toggle camera options drawer" data-i18n-aria-label="photo.toolsAria">
    <svg viewBox="0 0 24 24" aria-hidden="true"><use href="#icon-sliders"/></svg>
    <span id="photo-tools-label" data-i18n="photo.tools">Tools</span>
  </button>
  <div id="photo-tools-drawer" class="photo-tools-drawer" data-open="false" role="group" aria-labelledby="photo-tools-label">
    <div class="photo-zoom-group">
      <svg viewBox="0 0 24 24" aria-hidden="true"><use href="#icon-search"/></svg>
      <label class="photo-zoom-label" for="photo-zoom" data-i18n="photo.zoom">Zoom</label>
      <input id="photo-zoom" class="photo-zoom-slider" type="range" min="0.8" max="2.2" step="0.05" value="1.0" aria-valuetext="1.0x">
      <output id="photo-zoom-value" class="photo-zoom-value" for="photo-zoom">1.0x</output>
    </div>
    <div id="photo-pose-group" class="photo-pose-group" role="group" aria-label="Photo mode poses" data-i18n-aria-label="photo.posesAria">
      <button type="button" class="photo-btn photo-emote-btn reflow-btn" data-emote="wave" aria-label="Wave 1" data-i18n-aria-label="emote.waveAria" aria-keyshortcuts="1" data-i18n-title="emote.waveAria" title="Wave 1"><span aria-hidden="true">👋</span></button>
      <button type="button" class="photo-btn photo-emote-btn reflow-btn" data-emote="clap" aria-label="Clap 2" data-i18n-aria-label="emote.clapAria" aria-keyshortcuts="2" data-i18n-title="emote.clapAria" title="Clap 2"><span aria-hidden="true">👏</span></button>
      <button type="button" class="photo-btn photo-emote-btn reflow-btn" data-emote="cheer" aria-label="Cheer 3" data-i18n-aria-label="emote.cheerAria" aria-keyshortcuts="3" data-i18n-title="emote.cheerAria" title="Cheer 3"><span aria-hidden="true">🎉</span></button>
      <button type="button" class="photo-btn photo-emote-btn reflow-btn" data-emote="heart" aria-label="Heart 4" data-i18n-aria-label="emote.heartAria" aria-keyshortcuts="4" data-i18n-title="emote.heartAria" title="Heart 4"><span aria-hidden="true">❤️</span></button>
      <button id="photo-raise-hand" type="button" class="photo-btn photo-emote-btn reflow-btn" data-action="raise-hand" aria-pressed="false" aria-label="Raise hand 5" data-i18n-aria-label="emote.raiseHandAria" aria-keyshortcuts="5" data-i18n-title="emote.raiseHandAria" title="Raise hand 5"><svg viewBox="0 0 24 24" aria-hidden="true"><use href="#icon-hand"/></svg></button>
    </div>
    <button id="photo-timer-toggle" type="button" class="photo-btn reflow-btn" aria-pressed="false" aria-label="3s timer, toggle 3-second photo countdown" data-i18n-aria-label="photo.timerAria">
      <svg viewBox="0 0 24 24" aria-hidden="true"><use href="#icon-timer"/></svg>
      <span id="photo-timer-label" data-i18n="photo.timer">3s timer</span>
    </button>
    <button id="photo-copy" type="button" class="photo-btn reflow-btn" aria-label="Copy photo to clipboard" data-i18n-aria-label="photo.copyAria">
      <svg viewBox="0 0 24 24" aria-hidden="true"><use href="#icon-copy"/></svg>
      <span id="photo-copy-label" data-i18n="photo.copy">Copy</span>
    </button>
    <button id="photo-view-toggle" type="button" class="photo-btn reflow-btn" aria-pressed="false" aria-keyshortcuts="c" title="Third-person view (C)" data-i18n-title="hud.cameraThirdPersonTitle">
      <svg viewBox="0 0 24 24" aria-hidden="true"><use href="#icon-camera-view"/></svg>
      <span id="photo-view-label" data-i18n="photo.thirdPerson">3rd person</span>
    </button>
    <button id="photo-selfie-toggle" type="button" class="photo-btn reflow-btn" aria-pressed="false" aria-label="Toggle selfie orbit camera" data-i18n-aria-label="photo.selfieOrbitAria">
      <svg viewBox="0 0 24 24" aria-hidden="true"><use href="#icon-orbit"/></svg>
      <span id="photo-selfie-label" data-i18n="photo.selfieOrbit">Selfie Orbit</span>
    </button>
  </div>
  <button id="photo-exit" type="button" class="photo-btn reflow-btn" aria-label="Exit photo mode (Esc)" data-i18n-aria-label="photo.exitAria">
    <svg viewBox="0 0 24 24" aria-hidden="true"><use href="#icon-close"/></svg>
    <span id="photo-exit-label" data-i18n="photo.exit">Exit</span>
  </button>
</div>
<div id="photo-countdown" class="photo-countdown" hidden></div>
<div id="photo-flash" class="photo-flash" aria-hidden="true"></div>`;

function insertBeforeNotice(container, node, doc) {
  const anchor = doc.getElementById('webgl-notice');
  if (anchor && anchor.parentNode === container && typeof container.insertBefore === 'function') {
    container.insertBefore(node, anchor);
  } else {
    container.append(node);
  }
}

export function mountPhotoShell(container = null, doc = document) {
  const target = container ?? doc.getElementById('app') ?? doc.body;
  let photoRoot = doc.getElementById('photo-bar');
  if (!photoRoot) {
    const tpl = doc.createElement('template');
    tpl.innerHTML = PHOTO_SHELL_HTML;
    const nodes = tpl.content.children
      ? Array.from(tpl.content.children)
      : [tpl.content.firstElementChild].filter(Boolean);
    for (const node of nodes) {
      insertBeforeNotice(target, node, doc);
    }
    photoRoot = nodes[0] ?? doc.getElementById('photo-bar');
  }
  return {
    photoRoot,
    photoCountdown: doc.getElementById('photo-countdown'),
    photoFlash: doc.getElementById('photo-flash'),
  };
}
