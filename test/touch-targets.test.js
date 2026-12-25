import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

const styleCss = [
  '../src/style.css',
  '../src/district-map-modal.css',
  '../src/controls-help-modal.css',
  '../src/photo-mode.css',
]
  .map((rel) => fs.readFileSync(new URL(rel, import.meta.url), 'utf8'))
  .join('\n');

function extractCoarseBlocks(css) {
  const matches = [...css.matchAll(/@media\s*\(pointer:\s*coarse\)\s*\{([\s\S]*?)\n\}/g)];
  return matches.map((m) => m[1]).join('\n');
}

test('src/style.css defines --touch-min: 44px and reusable coarse-pointer utility classes', () => {
  const rootMatch = styleCss.match(/:root\s*\{([^}]+)\}/);
  assert.ok(rootMatch, 'expected :root rule in src/style.css');
  assert.match(rootMatch[1], /--touch-min:\s*44px\s*;/);
  assert.match(rootMatch[1], /--touch-gap:\s*8px\s*;/);

  const coarseCss = extractCoarseBlocks(styleCss);
  assert.ok(coarseCss.length > 0, 'expected @media (pointer: coarse) blocks in src/style.css');

  for (const utility of [
    '.touch-target',
    '.touch-icon-btn',
    '.touch-chip',
    '.touch-tab',
    '.touch-switch',
    '.touch-range',
  ]) {
    assert.ok(
      coarseCss.includes(`${utility} {`),
      `expected reusable coarse-pointer utility ${utility} in @media (pointer: coarse)`,
    );
  }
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
    '.chat-target-clear',
    '.emote-btn',
    '.solo-btn-primary',
    '.solo-btn-secondary',
    '.solo-welcome-dismiss',
    '#hud-invite-btn',
    '.map-icon-btn',
    '.map-filter-chip',
    '.map-zoom-action',
    '.map-zoom-reset',
    '.help-tab-btn',
  ]) {
    assert.ok(
      coarseCss.includes(selector),
      `expected coarse-pointer touch target rule for ${selector}`,
    );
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

  // Narrow 340px block must wrap rather than forcing nowrap overflow
  const narrow340 = styleCss.match(
    /@media\s*\(pointer:\s*coarse\)\s*and\s*\(max-width:\s*340px\)\s*\{([\s\S]*?)\n\}/,
  );
  assert.ok(narrow340, 'expected @media (pointer: coarse) and (max-width: 340px) block');
  assert.doesNotMatch(narrow340[1], /flex-wrap:\s*nowrap/);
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

test('src/district-map-modal.css scales .pin-hit via --pin-hit-scale on coarse-pointer and narrow screens without expanding focus rings', () => {
  const mapCss = fs.readFileSync(new URL('../src/district-map-modal.css', import.meta.url), 'utf8');

  // Default --pin-hit-scale: 1 on .map-canvas-svg
  const canvasRule = mapCss.match(/\.map-canvas-svg\s*\{([^}]+)\}/);
  assert.ok(canvasRule, 'expected .map-canvas-svg rule');
  assert.match(canvasRule[1], /--pin-hit-scale:\s*1\s*;/);

  // Base desktop .pin-hit rule does not apply --pin-hit-scale transform
  const basePinHit = mapCss.match(/\.pin-hit\s*\{([^}]+)\}/);
  assert.ok(basePinHit, 'expected base .pin-hit rule');
  assert.doesNotMatch(basePinHit[1], /--pin-hit-scale/);

  // Coarse-pointer or narrow-screen media query scales .pin-hit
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
