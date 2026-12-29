import { mountTemplateRoot } from './hud-template-mount.js';

export const SOLO_WELCOME_BANNER_HTML = `<div id="solo-welcome-banner" class="solo-welcome-banner plaque" role="region" aria-label="Solo room welcome" data-i18n-aria-label="solo.bannerRegionAria" hidden>
  <div class="solo-welcome-copy">
    <p class="solo-welcome-title" data-i18n="solo.welcomeTitle">You are the first visitor here</p>
    <p class="solo-welcome-subtitle" data-i18n="solo.welcomeSubtitle">Invite a friend to arrive beside you, or explore landmarks across the city.</p>
  </div>
  <div class="solo-welcome-actions">
    <button id="solo-welcome-invite" type="button" class="solo-btn-primary">
      <svg viewBox="0 0 24 24" aria-hidden="true"><use href="#icon-link"/></svg>
      <span data-i18n="solo.copyInvite">Copy Invite Link</span>
    </button>
    <button id="solo-welcome-map" type="button" class="solo-btn-secondary">
      <svg viewBox="0 0 24 24" aria-hidden="true"><use href="#icon-compass"/></svg>
      <span data-i18n="solo.exploreMap">Explore District Map</span>
    </button>
  </div>
  <button id="solo-welcome-dismiss" type="button" class="solo-welcome-dismiss target-min" data-i18n="solo.dismiss">Dismiss</button>
</div>`;

export function mountSoloWelcomeBanner(hudStack = null, doc = document) {
  return mountTemplateRoot({
    container: hudStack,
    containerId: 'hud-stack',
    existingId: 'solo-welcome-banner',
    html: SOLO_WELCOME_BANNER_HTML,
    anchorId: 'onboarding-checklist',
    fallbackAnchorIds: ['mic-status'],
    doc,
  });
}
