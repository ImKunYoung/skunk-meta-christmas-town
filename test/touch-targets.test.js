import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

import { readAllHudStyles } from './helpers/hud-markup.js';

const mainStyleCss = fs.readFileSync(new URL('../src/style.css', import.meta.url), 'utf8');
const indexHtml =
  fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8') +
  fs.readFileSync(new URL('../src/hud-shell.js', import.meta.url), 'utf8') +
  fs.readFileSync(new URL('../src/hud-room-switcher.js', import.meta.url), 'utf8');
const chatFormatJs = fs.readFileSync(new URL('../src/chat-format.js', import.meta.url), 'utf8');
const chatPinnedBarJs = fs.readFileSync(
  new URL('../src/chat-pinned-bar.js', import.meta.url),
  'utf8',
);
const hudRosterUiJs = fs.readFileSync(new URL('../src/hud-roster-ui.js', import.meta.url), 'utf8');
const visitorCardJs = fs.readFileSync(new URL('../src/visitor-card.js', import.meta.url), 'utf8');

const styleCss = [
  '../src/style.css',
  '../src/hud-modal-chrome.css',
  '../src/district-map-modal.css',
  '../src/controls-help-modal.css',
  '../src/photo-mode.css',
]
  .map((rel) => fs.readFileSync(new URL(rel, import.meta.url), 'utf8'))
  .concat(readAllHudStyles())
  .join('\n');

function extractCoarseBlocks(css) {
  const matches = [...css.matchAll(/@media\s*\(pointer:\s*coarse\)\s*\{([\s\S]*?)\n\}/g)];
  return matches.map((m) => m[1]).join('\n');
}

function stripMediaBlocks(css) {
  return css.replace(/@media\s+[^{]+\{[\s\S]*?\n\}/g, '');
}

test('src/style.css defines --target-min: 24px, --target-gap: 4px, and the shared .target-min primitive', () => {
  const rootMatch = mainStyleCss.match(/:root\s*\{([^}]+)\}/);
  assert.ok(rootMatch, 'expected :root rule in src/style.css');
  assert.match(rootMatch[1], /--target-min:\s*24px\s*;/);
  assert.match(rootMatch[1], /--target-gap:\s*4px\s*;/);

  const targetMinRule = mainStyleCss.match(/\.target-min\s*\{([^}]+)\}/);
  assert.ok(targetMinRule, 'expected shared .target-min primitive in src/style.css');
  assert.match(targetMinRule[1], /min-width:\s*var\(--target-min\)\s*;/);
  assert.match(targetMinRule[1], /min-height:\s*var\(--target-min\)\s*;/);
  assert.match(targetMinRule[1], /height:\s*auto\s*;/);
  assert.match(targetMinRule[1], /display:\s*inline-flex\s*;/);
  assert.match(targetMinRule[1], /align-items:\s*center\s*;/);
  assert.match(targetMinRule[1], /justify-content:\s*center\s*;/);
});

test('base fine-pointer rules cover all compact HUD controls without breaking narrow viewports or inline author buttons', () => {
  const baseCss = stripMediaBlocks(styleCss);

  for (const selector of [
    '.wayfinding-btn',
    '.status-pill',
    '.roster-btn',
    '.roster-volume-slider',
    '.roster-volume-reset',
    '.solo-welcome-dismiss',
    '.chat-alert-toggle',
    '.collapse',
    '.chat-jump-latest',
    '.chat-reply-btn',
    '.chat-react-trigger',
    '.chat-target-clear',
    '.chat-pinned-summary',
    '.chat-pinned-toggle',
    '.chat-pinned-unpin',
    '.chat-pinned-item-jump',
    '.chat-reply-quote',
    '.chat-pin-btn',
    '.chat-reply-target-clear',
    '.map-toggle',
    '.event-toast-action',
    '.event-toast-dismiss',
  ]) {
    const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const rule = baseCss.match(new RegExp(`(?:^|\\n)${escaped}\\s*\\{([^}]+)\\}`));
    assert.ok(rule, `expected base fine-pointer rule for ${selector}`);
    assert.match(
      rule[1],
      /min-height:\s*var\(--target-min\)\s*;/,
      `expected ${selector} to enforce min-height: var(--target-min)`,
    );
    assert.match(
      rule[1],
      /min-width:\s*var\(--target-min\)\s*;/,
      `expected ${selector} to enforce min-width: var(--target-min)`,
    );
  }

  const volumeSliderRule = baseCss.match(/(?:^|\n)\.roster-volume-slider\s*\{([^}]+)\}/);
  assert.ok(volumeSliderRule, 'expected base .roster-volume-slider rule');
  assert.match(volumeSliderRule[1], /height:\s*var\(--target-min\)\s*;/);
  assert.match(volumeSliderRule[1], /background-size:\s*100%\s+4px\s*;/);
  assert.match(volumeSliderRule[1], /background-position:\s*center\s*;/);
  assert.match(volumeSliderRule[1], /background-repeat:\s*no-repeat\s*;/);

  const photoZoomSliderRule = baseCss.match(/(?:^|\n)\.photo-zoom-slider\s*\{([^}]+)\}/);
  assert.ok(photoZoomSliderRule, 'expected base .photo-zoom-slider rule');
  assert.match(photoZoomSliderRule[1], /min-width:\s*var\(--target-min\)\s*;/);
  assert.match(photoZoomSliderRule[1], /min-height:\s*var\(--(?:target|touch)-min\)\s*;/);
  assert.match(photoZoomSliderRule[1], /height:\s*var\(--(?:target|touch)-min\)\s*;/);

  const chatActionsRule = baseCss.match(/(?:^|\n)\.chat-header-actions\s*\{([^}]+)\}/);
  assert.ok(chatActionsRule, 'expected base .chat-header-actions rule');
  assert.match(chatActionsRule[1], /gap:\s*var\(--target-gap\)\s*;/);

  const chatPinnedListRule = baseCss.match(/(?:^|\n)\.chat-pinned-list\s*\{([^}]+)\}/);
  assert.ok(chatPinnedListRule, 'expected base .chat-pinned-list rule');
  assert.match(chatPinnedListRule[1], /gap:\s*var\(--target-gap\)\s*;/);

  const chatReplyQuoteRule = baseCss.match(/(?:^|\n)\.chat-reply-quote\s*\{([^}]+)\}/);
  assert.ok(chatReplyQuoteRule, 'expected base .chat-reply-quote rule');
  assert.match(chatReplyQuoteRule[1], /margin:\s*0\s+0\s+var\(--target-gap\)\s*;/);

  // Narrow-viewport media query must not shrink .wayfinding-btn or .map-toggle below 24px
  const narrow650 = mainStyleCss.match(/@media\s*\(max-width:\s*650px\)\s*\{([\s\S]*?)\n\}/);
  assert.ok(narrow650, 'expected @media (max-width: 650px) block');
  assert.doesNotMatch(narrow650[1], /\.wayfinding-btn\s*\{/);
  assert.doesNotMatch(narrow650[1], /\.map-toggle\s*\{/);

  // WCAG 2.2 SC 2.5.8 inline exception: .chat-author-btn remains inline inside chat text
  const authorBtnRule = baseCss.match(/(?:^|\n)\.chat-author-btn\s*\{([^}]+)\}/);
  assert.ok(authorBtnRule, 'expected base .chat-author-btn rule');
  assert.match(authorBtnRule[1], /display:\s*inline\s*;/);
  assert.doesNotMatch(authorBtnRule[1], /--target-min/);

  // Verify HTML and JS apply .target-min primitive to compact HUD controls
  for (const id of [
    'wayfinding-jump',
    'wayfinding-action',
    'solo-welcome-dismiss',
    'chat-alert-toggle',
    'chat-toggle',
    'chat-jump-latest',
    'chat-target-clear',
    'map-toggle',
  ]) {
    const tagMatch = indexHtml.match(new RegExp(`<button\\b[^>]*id="${id}"[^>]*>`));
    assert.ok(tagMatch, `expected button #${id} in index.html`);
    assert.match(
      tagMatch[0],
      /class="[^"]*\btarget-min\b/,
      `expected #${id} in index.html to include .target-min`,
    );
  }
  const statusPills =
    indexHtml.match(/<button\b[^>]*class="[^"]*\bstatus-pill\b[^"]*"[^>]*>/g) ?? [];
  assert.equal(statusPills.length, 3, 'expected 3 .status-pill buttons in index.html');
  for (const pill of statusPills) {
    assert.match(
      pill,
      /class="[^"]*\btarget-min\b/,
      'expected .status-pill to include .target-min',
    );
  }
  assert.match(chatFormatJs, /replyBtn\.className\s*=\s*'chat-reply-btn target-min'/);
  assert.match(chatFormatJs, /reactTrigger\.className\s*=\s*'chat-react-trigger target-min'/);
  assert.match(
    chatFormatJs,
    /quoteBtn\.className\s*=\s*isQuoteDeleted\s*\?\s*'chat-reply-quote target-min is-deleted'\s*:\s*'chat-reply-quote target-min'/,
  );
  assert.match(chatFormatJs, /authorBtn\.className\s*=\s*'chat-author-btn'/);
  assert.match(
    chatPinnedBarJs,
    /chatPinnedJumpLatest\.className\s*=\s*'chat-pinned-summary target-min'/,
  );
  assert.match(chatPinnedBarJs, /jumpBtn\.className\s*=\s*'chat-pinned-item-jump target-min'/);
  assert.match(hudRosterUiJs, /btn\.className\s*=\s*'roster-btn target-min'/);
  assert.match(visitorCardJs, /volumeReset\.className\s*=\s*'roster-volume-reset target-min'/);
});

test('src/style.css defines --touch-min: 44px, --touch-gap: 8px, and coarse-pointer media blocks', () => {
  const rootMatch = styleCss.match(/:root\s*\{([^}]+)\}/);
  assert.ok(rootMatch, 'expected :root rule in src/style.css');
  assert.match(rootMatch[1], /--touch-min:\s*44px\s*;/);
  assert.match(rootMatch[1], /--touch-gap:\s*8px\s*;/);

  const coarseCss = extractCoarseBlocks(styleCss);
  assert.ok(coarseCss.length > 0, 'expected @media (pointer: coarse) blocks in src/style.css');
});

test('src/style.css applies 44px coarse-pointer overrides across all seven surfaces and preserves #hud-invite-btn', () => {
  const coarseCss = extractCoarseBlocks(styleCss);

  for (const selector of [
    '#room-switcher > summary',
    '.room-chip',
    '#room-slug-input',
    '#room-slug-apply',
    '.entry-switch',
    '#motion-toggle',
    '#arrival-locale-toggle',
    '.status-pill',
    '#roster li .roster-btn',
    '.roster-volume-slider',
    '.roster-volume-reset',
    '.chat-reply-btn',
    '.chat-react-trigger',
    '.chat-target-clear',
    '.chat-pinned-summary',
    '.chat-pinned-toggle',
    '.chat-pinned-unpin',
    '.chat-pinned-item-jump',
    '.chat-reply-quote',
    '.chat-pin-btn',
    '.chat-reply-target-clear',
    '.emote-btn',
    '.solo-btn-primary',
    '.solo-btn-secondary',
    '.solo-welcome-dismiss',
    '.event-toast-action',
    '.event-toast-dismiss',
    '#hud-invite-btn',
    '.map-icon-btn',
    '.map-filter-chip',
    '.map-zoom-action',
    '.map-zoom-reset',
    '.help-tab-btn',
    '.help-diag-btn',
    '.photo-zoom-slider',
  ]) {
    assert.ok(
      coarseCss.includes(selector),
      `expected coarse-pointer touch target rule for ${selector}`,
    );
  }

  const coarsePinnedList = coarseCss.match(/\.chat-pinned-list\s*\{([^}]+)\}/);
  assert.ok(coarsePinnedList, 'expected coarse-pointer .chat-pinned-list rule');
  assert.match(coarsePinnedList[1], /gap:\s*var\(--touch-gap\)\s*;/);

  const coarseHelpDiagBtn = coarseCss.match(/\.help-diag-btn\s*\{([^}]+)\}/);
  assert.ok(coarseHelpDiagBtn, 'expected coarse-pointer .help-diag-btn rule');
  assert.match(coarseHelpDiagBtn[1], /min-height:\s*var\(--touch-min\)\s*;/);
  assert.match(coarseHelpDiagBtn[1], /min-width:\s*var\(--touch-min\)\s*;/);

  const coarseHelpTabs = coarseCss.match(/\.help-tabs\s*\{([^}]+)\}/);
  assert.ok(coarseHelpTabs, 'expected coarse-pointer .help-tabs rule');
  assert.match(coarseHelpTabs[1], /flex-wrap:\s*nowrap\s*;/);

  const coarsePhotoSlider = coarseCss.match(/\.photo-zoom-slider\s*\{([^}]+)\}/);
  assert.ok(coarsePhotoSlider, 'expected coarse-pointer .photo-zoom-slider rule');
  assert.match(coarsePhotoSlider[1], /height:\s*var\(--touch-min\)\s*;/);
  assert.match(coarsePhotoSlider[1], /min-height:\s*var\(--touch-min\)\s*;/);

  const coarsePhotoWebkitThumb = coarseCss.match(
    /\.photo-zoom-slider::-webkit-slider-thumb\s*\{([^}]+)\}/,
  );
  const coarsePhotoMozThumb = coarseCss.match(
    /\.photo-zoom-slider::-moz-range-thumb\s*\{([^}]+)\}/,
  );
  assert.ok(coarsePhotoWebkitThumb, 'expected coarse-pointer WebKit photo zoom thumb rule');
  assert.ok(coarsePhotoMozThumb, 'expected coarse-pointer Firefox photo zoom thumb rule');
  for (const thumbBody of [coarsePhotoWebkitThumb[1], coarsePhotoMozThumb[1]]) {
    assert.match(thumbBody, /width:\s*20px\s*;/);
    assert.match(thumbBody, /height:\s*20px\s*;/);
  }

  // Ensure #hud-invite-btn is never shrunk below 44px inside any @media (pointer: coarse) block
  const allCoarseMedia = [
    ...styleCss.matchAll(/@media\s*\(pointer:\s*coarse\)[^{]*\{([\s\S]*?)\n\}/g),
  ]
    .map((m) => m[1])
    .join('\n');
  assert.doesNotMatch(
    allCoarseMedia,
    /#hud-invite-btn\s*\{[^}]*min-width:\s*(?:28|36)px/,
    '#hud-invite-btn must not shrink below 44px on coarse pointers',
  );

  // Narrow 360px block keeps all six >= 44x44px top-bar controls on a single row down to 320px
  const narrow360 = styleCss.match(
    /@media\s*\(pointer:\s*coarse\)\s*and\s*\(max-width:\s*360px\)\s*\{([\s\S]*?)\n\}/,
  );
  assert.ok(narrow360, 'expected @media (pointer: coarse) and (max-width: 360px) block');
  assert.match(narrow360[1], /\.presence\s*\{[^}]*flex-wrap:\s*nowrap/);
  assert.match(narrow360[1], /#leave\s*\{[^}]*min-width:\s*var\(--touch-min\)/);
});

test('src/style.css keeps desktop fine-pointer map pan controls and compact sizing intact', () => {
  const desktopPan = styleCss.match(/\.map-pan-pad\s*\{([^}]+)\}/);
  assert.ok(desktopPan, 'expected desktop .map-pan-pad rule');
  assert.match(desktopPan[1], /display:\s*grid/);

  const desktopSwitch = styleCss.match(/\.entry-switch\s*\{([^}]+)\}/);
  assert.ok(desktopSwitch, 'expected desktop .entry-switch rule');
  assert.match(desktopSwitch[1], /width:\s*34px/);
  assert.match(desktopSwitch[1], /height:\s*20px/);

  // Performance guardrail: no backdrop-filter on modals/overlays
  assert.doesNotMatch(styleCss, /backdrop-filter\s*:/);
});

test('src/district-map-modal.css scales .pin-hit via --pin-hit-scale-desktop by default and --pin-hit-scale on coarse-pointer and narrow screens without expanding focus rings', () => {
  const mapCss = fs.readFileSync(new URL('../src/district-map-modal.css', import.meta.url), 'utf8');

  // Default --pin-hit-scale: 1 and --pin-hit-scale-desktop: 1 on .map-canvas-svg
  const canvasRule = mapCss.match(/\.map-canvas-svg\s*\{([^}]+)\}/);
  assert.ok(canvasRule, 'expected .map-canvas-svg rule');
  assert.match(canvasRule[1], /--pin-hit-scale:\s*1\s*;/);
  assert.match(canvasRule[1], /--pin-hit-scale-desktop:\s*1\s*;/);

  // Base desktop .pin-hit rule applies --pin-hit-scale-desktop transform (not 44px --pin-hit-scale)
  const basePinHit = mapCss.match(/\.pin-hit\s*\{([^}]+)\}/);
  assert.ok(basePinHit, 'expected base .pin-hit rule');
  assert.match(basePinHit[1], /transform:\s*scale\(var\(--pin-hit-scale-desktop,\s*1\)\)\s*;/);
  assert.doesNotMatch(basePinHit[1], /var\(--pin-hit-scale(?![-\w])/);

  // Coarse-pointer or narrow-screen media query scales .pin-hit via 44px --pin-hit-scale
  const pinHitMedia = mapCss.match(
    /@media\s*\(pointer:\s*coarse\),\s*\(max-width:\s*900px\)\s*\{([\s\S]*?)\n\}/,
  );
  assert.ok(pinHitMedia, 'expected @media (pointer: coarse), (max-width: 900px) block');
  assert.match(
    pinHitMedia[1],
    /\.pin-hit\s*\{[^}]*transform:\s*scale\(var\(--pin-hit-scale,\s*1\)\)\s*;/,
  );

  // Focus rings stay anchored to visible pin glyphs rather than .pin-hit
  assert.match(mapCss, /\.map-pin:focus-visible\s*\{\s*outline:\s*none;\s*\}/);
  assert.match(mapCss, /\.transit-pin:focus-visible\s+\.pin-shape\s*\{/);
  assert.match(mapCss, /\.landmark-pin:focus-visible\s+\.pin-halo\s*\{/);
  assert.match(mapCss, /\.landmark-pin:focus-visible\s+\.pin-dot\s*\{/);
  assert.match(mapCss, /\.visitor-pin:focus-visible\s+\.visitor-dot\s*\{/);
});
