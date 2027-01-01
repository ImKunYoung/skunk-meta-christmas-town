import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { computeEmotePickerPosition } from '../src/emote-picker-position.js';

const styleCss = fs.readFileSync(new URL('../src/style.css', import.meta.url), 'utf8');
const hudShellCss = fs.readFileSync(new URL('../src/hud-shell.css', import.meta.url), 'utf8');
const hudOnboardingCss = fs.readFileSync(
  new URL('../src/hud-onboarding.css', import.meta.url),
  'utf8',
);
const hudSessionJs = fs.readFileSync(new URL('../src/hud-session.js', import.meta.url), 'utf8');

test('computeEmotePickerPosition opens upward when top clearance is sufficient and centers horizontally', () => {
  const pos = computeEmotePickerPosition({
    anchorRect: { left: 600, top: 700, width: 44, bottom: 744 },
    popoverWidth: 164,
    popoverHeight: 92,
    viewportWidth: 1280,
    viewportHeight: 800,
  });
  assert.equal(pos.placement, 'top');
  assert.equal(pos.left, 540);
  assert.equal(pos.top, 700 - 6 - 92);
});

test('computeEmotePickerPosition flips downward when top clearance is below popover height on 320x568', () => {
  const pos = computeEmotePickerPosition({
    anchorRect: { left: 220, top: 68, width: 44, bottom: 112 },
    popoverWidth: 212,
    popoverHeight: 110,
    viewportWidth: 320,
    viewportHeight: 568,
  });
  assert.equal(pos.placement, 'bottom');
  assert.equal(pos.top, 118);
  assert.ok(pos.left >= 8, `expected left >= 8, got ${pos.left}`);
  assert.ok(pos.left + 212 <= 320 - 8, `expected right <= 312, got ${pos.left + 212}`);
  assert.ok(pos.top >= 8, `expected top >= 8, got ${pos.top}`);
  assert.ok(pos.top + 110 <= 568 - 8, `expected bottom <= 560, got ${pos.top + 110}`);
});

test('computeEmotePickerPosition flips downward when a prompt sits directly above the anchor', () => {
  const pos = computeEmotePickerPosition({
    anchorRect: { left: 170, top: 410, width: 44, bottom: 454 },
    popoverWidth: 212,
    popoverHeight: 108,
    viewportWidth: 390,
    viewportHeight: 844,
    topBoundary: 404,
  });
  assert.equal(pos.placement, 'bottom');
  assert.equal(pos.top, 460);
  assert.ok(pos.left >= 8 && pos.left + 212 <= 390 - 8);
});

test('computeEmotePickerPosition clamps horizontally near left and right viewport edges', () => {
  const leftEdge = computeEmotePickerPosition({
    anchorRect: { left: 4, top: 300, width: 44, bottom: 344 },
    popoverWidth: 212,
    popoverHeight: 108,
    viewportWidth: 320,
    viewportHeight: 568,
  });
  assert.equal(leftEdge.left, 8);

  const rightEdge = computeEmotePickerPosition({
    anchorRect: { left: 270, top: 300, width: 44, bottom: 344 },
    popoverWidth: 212,
    popoverHeight: 108,
    viewportWidth: 320,
    viewportHeight: 568,
  });
  assert.equal(rightEdge.left, 320 - 8 - 212);
});

test('computeEmotePickerPosition clamps vertically inside viewport margins when both top and bottom are tight', () => {
  const pos = computeEmotePickerPosition({
    anchorRect: { left: 120, top: 60, width: 44, bottom: 104 },
    popoverWidth: 200,
    popoverHeight: 160,
    viewportWidth: 320,
    viewportHeight: 200,
  });
  assert.ok(pos.top >= 8, `expected top >= 8, got ${pos.top}`);
  assert.ok(pos.top + 160 <= 200 - 8, `expected bottom <= 192, got ${pos.top + 160}`);
});

test('emote picker CSS uses fixed positioning and does not force overflow: visible on #emote-bar', () => {
  assert.doesNotMatch(
    styleCss,
    /#emote-bar\[data-picker-open="true"\]\s*\{[^}]*overflow:\s*visible/,
    '#emote-bar[data-picker-open="true"] must not override overflow to visible',
  );
  const popoverRule = styleCss.match(/\.emote-picker-popover\s*\{([^}]+)\}/);
  assert.ok(popoverRule, 'expected .emote-picker-popover rule in src/style.css');
  assert.match(popoverRule[1], /position:\s*fixed\s*;/);
});

test('narrow <= 650px HUD CSS hides .controls, enforces --touch-min on .emote-btn, and expands open chat full-width', () => {
  const narrow650Match = hudShellCss.match(/@media\s*\(max-width:\s*650px\)\s*\{([\s\S]*?)\n\}/);
  assert.ok(narrow650Match, 'expected @media (max-width: 650px) block in src/hud-shell.css');
  const block = narrow650Match[1];

  assert.match(block, /\.controls\s*\{[^}]*display:\s*none\s*;/);
  assert.doesNotMatch(block, /min-width:\s*32px/, 'must not shrink .emote-btn to 32px');
  assert.doesNotMatch(block, /min-height:\s*28px/, 'must not shrink .emote-btn to 28px');
  assert.match(
    block,
    /\.emote-btn\s*\{[^}]*min-width:\s*var\(--touch-min\)[^}]*min-height:\s*var\(--touch-min\)/,
  );
  assert.match(block, /\.emote-btn\s+kbd\s*\{[^}]*display:\s*none\s*;/);
  assert.match(block, /#hud\[data-chat-open="true"\]\s+#route-card/);
  assert.match(block, /#hud\[data-chat-open="true"\]\s+#emote-bar/);
  assert.match(block, /#hud\[data-chat-open="true"\]\s+#meeting-slide-reader/);
  assert.match(
    block,
    /#hud\[data-chat-open="true"\]\s+\.side-panels\s*\{[^}]*grid-column:\s*1\s*\/\s*-1/,
  );
  assert.match(block, /#hud\[data-chat-open="true"\]\s+\.chat\s*\{[^}]*width:\s*100%/);

  assert.match(
    hudOnboardingCss,
    /@media\s*\(pointer:\s*coarse\),\s*\(max-width:\s*650px\)\s*\{[\s\S]*?\.hud-top:has\(#onboarding-checklist/,
  );
});

test('hud-session.js defaults chat collapsed on <= 650px viewports and clamps #emote-picker-popover in applyEmotePickerState', () => {
  assert.match(
    hudSessionJs,
    /function applyEmotePickerState\(open\)[\s\S]*?positionEmotePickerPopover\(\)/,
  );
  assert.match(
    hudSessionJs,
    /function setChatOpen\(open\)[\s\S]*?max-width:\s*650px[\s\S]*?meetingRuntime\?\.collapsePanels\?\.\(/,
  );
  assert.match(
    hudSessionJs,
    /const isNarrowHud\s*=\s*coarsePointer\.matches\s*\|\|\s*\(window\.matchMedia\?\.\('\(max-width:\s*650px\)'\)\?\.matches\s*\?\?\s*window\.innerWidth\s*<=\s*650\);\s*setChatOpen\(!isNarrowHud\);/,
  );
});
