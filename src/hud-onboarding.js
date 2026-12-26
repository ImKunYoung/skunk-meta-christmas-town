export {
  createOnboardingChecklistController,
  ONBOARDING_STORAGE_KEY,
} from './onboarding-checklist.js';

export const ONBOARDING_CHECKLIST_HTML = `<section id="onboarding-checklist" class="onboarding-checklist plaque" aria-labelledby="onboarding-checklist-title" data-state="active" data-input-mode="desktop" data-collapsed="false" data-compact="false" hidden>
  <div class="onboarding-head reflow-row">
    <h2 class="onboarding-heading">
      <button id="onboarding-toggle-btn" type="button" class="onboarding-toggle-btn target-min reflow-btn" aria-expanded="true" aria-controls="onboarding-checklist-body">
        <span id="onboarding-checklist-title" class="onboarding-title" data-i18n="onboarding.title">Quick-start checklist</span>
        <span id="onboarding-checklist-progress" class="onboarding-progress">0 / 4</span>
        <span class="onboarding-chevron" aria-hidden="true">⌄</span>
      </button>
    </h2>
    <div class="onboarding-head-actions">
      <button id="onboarding-help-btn" type="button" class="onboarding-help-btn target-min reflow-btn" aria-haspopup="dialog" aria-controls="controls-help-modal" data-i18n="onboarding.controlsHelp">Controls &amp; help</button>
      <button id="onboarding-dismiss-btn" type="button" class="onboarding-dismiss-btn target-min reflow-btn" data-i18n="onboarding.dismiss">Dismiss</button>
    </div>
  </div>
  <div id="onboarding-checklist-body" class="onboarding-body">
  <ol class="onboarding-steps">
    <li id="onboarding-step-move" class="onboarding-step" data-step="move" data-done="false">
      <svg class="onboarding-step-icon" viewBox="0 0 24 24" aria-hidden="true"><use id="onboarding-step-move-icon" href="#icon-circle"/></svg>
      <span id="onboarding-step-move-status" class="sr-only"></span>
      <div class="onboarding-step-copy">
        <span id="onboarding-step-move-title" class="onboarding-step-title" data-i18n="onboarding.stepMoveTitle">Move around</span>
        <span id="onboarding-step-move-hint" class="onboarding-step-hint" data-i18n="onboarding.stepMoveDesktop">Use WASD or click the ground to walk</span>
      </div>
    </li>
    <li id="onboarding-step-map" class="onboarding-step" data-step="map" data-done="false">
      <svg class="onboarding-step-icon" viewBox="0 0 24 24" aria-hidden="true"><use id="onboarding-step-map-icon" href="#icon-circle"/></svg>
      <span id="onboarding-step-map-status" class="sr-only"></span>
      <div class="onboarding-step-copy">
        <span id="onboarding-step-map-title" class="onboarding-step-title" data-i18n="onboarding.stepMapTitle">Open District Map</span>
        <span id="onboarding-step-map-hint" class="onboarding-step-hint" data-i18n="onboarding.stepMapDesktop">Press M or click the map button</span>
      </div>
    </li>
    <li id="onboarding-step-communicate" class="onboarding-step" data-step="communicate" data-done="false">
      <svg class="onboarding-step-icon" viewBox="0 0 24 24" aria-hidden="true"><use id="onboarding-step-communicate-icon" href="#icon-circle"/></svg>
      <span id="onboarding-step-communicate-status" class="sr-only"></span>
      <div class="onboarding-step-copy">
        <span id="onboarding-step-communicate-title" class="onboarding-step-title" data-i18n="onboarding.stepCommunicateTitle">Try Chat or Voice</span>
        <span id="onboarding-step-communicate-hint" class="onboarding-step-hint" data-i18n="onboarding.stepCommunicateDesktop">Send a Plaza chat message or press V for mic</span>
      </div>
    </li>
    <li id="onboarding-step-emote" class="onboarding-step" data-step="emote" data-done="false">
      <svg class="onboarding-step-icon" viewBox="0 0 24 24" aria-hidden="true"><use id="onboarding-step-emote-icon" href="#icon-circle"/></svg>
      <span id="onboarding-step-emote-status" class="sr-only"></span>
      <div class="onboarding-step-copy">
        <span id="onboarding-step-emote-title" class="onboarding-step-title" data-i18n="onboarding.stepEmoteTitle">Send an Emote</span>
        <span id="onboarding-step-emote-hint" class="onboarding-step-hint" data-i18n="onboarding.stepEmoteDesktop">Press 1–5 or click an emote below</span>
      </div>
    </li>
  </ol>
  <p id="onboarding-complete-msg" class="onboarding-complete-msg" hidden></p>
  </div>
</section>`;

export function mountOnboardingChecklist(hudStack = null, doc = document) {
  const target = hudStack ?? doc.getElementById('hud-stack');
  if (!target) return null;
  let root = doc.getElementById('onboarding-checklist');
  if (!root) {
    const tpl = doc.createElement('template');
    tpl.innerHTML = ONBOARDING_CHECKLIST_HTML;
    root = tpl.content.firstElementChild;
    const anchor = doc.getElementById('mic-status');
    if (anchor && anchor.parentNode === target && typeof target.insertBefore === 'function') {
      target.insertBefore(root, anchor);
    } else {
      target.append(root);
    }
  }
  return root;
}
