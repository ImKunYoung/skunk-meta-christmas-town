import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';

import { readAllHudMarkup, readAllHudStyles } from './helpers/hud-markup.js';

const indexHtml = ['../index.html', '../src/district-map-modal.js', '../src/controls-help-modal.js']
  .map((rel) => fs.readFileSync(new URL(rel, import.meta.url), 'utf8'))
  .concat(readAllHudMarkup())
  .join('\n');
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

function hexToRgba(hex) {
  const clean = hex.replace('#', '');
  const r = Number.parseInt(clean.slice(0, 2), 16);
  const g = Number.parseInt(clean.slice(2, 4), 16);
  const b = Number.parseInt(clean.slice(4, 6), 16);
  const a = clean.length === 8 ? Number.parseInt(clean.slice(6, 8), 16) / 255 : 1;
  return [r, g, b, a];
}

function compositeOver(fgHex, bgHex) {
  const [fr, fg, fb, fa] = hexToRgba(fgHex);
  const [br, bg, bb] = hexToRgba(bgHex);
  const r = Math.round(fr * fa + br * (1 - fa));
  const g = Math.round(fg * fa + bg * (1 - fa));
  const b = Math.round(fb * fa + bb * (1 - fa));
  return `#${[r, g, b].map((c) => c.toString(16).padStart(2, '0')).join('')}`;
}

function relativeLuminance(hex) {
  const [r, g, b] = hexToRgba(hex)
    .slice(0, 3)
    .map((v) => {
      const s = v / 255;
      return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastRatio(hexA, hexB) {
  const l1 = relativeLuminance(hexA);
  const l2 = relativeLuminance(hexB);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

function readRootToken(name) {
  const rootMatch = styleCss.match(/:root\s*\{([^}]+)\}/);
  assert.ok(rootMatch, 'expected :root rule in src/style.css');
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const tokenMatch = rootMatch[1].match(new RegExp(`${escaped}:\\s*(#[0-9a-fA-F]{6,8})`));
  assert.ok(tokenMatch, `expected ${name} custom property in :root of src/style.css`);
  return tokenMatch[1];
}

function assertOpaqueHex(name, value) {
  assert.match(
    value,
    /^#[0-9a-fA-F]{6}$/,
    `expected ${name} (${value}) to be an opaque 6-digit hex token`,
  );
}

test('CSS unifies all select borders onto --input-border with WCAG 2.2 SC 1.4.11 contrast', () => {
  const tokenMatch = styleCss.match(/--input-border:\s*(#[0-9a-fA-F]{6})/);
  assert.ok(tokenMatch, 'expected --input-border custom property in src/style.css');
  const borderHex = tokenMatch[1];

  // WCAG 2.2 SC 1.4.11 Non-text Contrast (>= 3:1 against select fills and parent surfaces)
  // Settings selects fill (#140e20), .audio-popover (#1c132b),
  // .journal-select fill (#17101f), .map-sidebar composited (#221a2a).
  for (const bg of ['#140e20', '#1c132b', '#17101f', '#221a2a']) {
    const ratio = contrastRatio(borderHex, bg);
    assert.ok(
      ratio >= 3,
      `expected --input-border (${borderHex}) vs ${bg} >= 3:1, got ${ratio.toFixed(2)}:1`,
    );
  }

  const settingsSelectRule = styleCss.match(
    /#mic-device,\s*#mic-mode,\s*#speaker-device,\s*#graphics-preset,\s*#arrival-mic-device,\s*#arrival-mic-mode,\s*#arrival-speaker-device\s*\{([^}]+)\}/,
  );
  assert.ok(settingsSelectRule, 'expected Settings and Arrival select CSS rule in src/style.css');
  assert.match(settingsSelectRule[1], /border:\s*1px solid var\(--input-border\)/);

  const journalSelectRule = styleCss.match(/\.journal-select\s*\{([^}]+)\}/);
  assert.ok(journalSelectRule, 'expected .journal-select CSS rule in src/style.css');
  assert.match(journalSelectRule[1], /border:\s*1px solid var\(--input-border\)/);

  // Preserve global :focus-visible outline (WCAG Technique G195 / Failure F78)
  const focusVisibleRule = styleCss.match(/:focus-visible\s*\{([^}]+)\}/);
  assert.ok(focusVisibleRule, 'expected global :focus-visible rule in src/style.css');
  const outlineColorMatch = focusVisibleRule[1].match(/outline:\s*2px solid\s*(#[0-9a-fA-F]{6})/);
  assert.ok(outlineColorMatch, 'expected 2px solid hex outline on :focus-visible');
  for (const bg of ['#140e20', '#1c132b', '#17101f', '#221a2a']) {
    const ratio = contrastRatio(outlineColorMatch[1], bg);
    assert.ok(
      ratio >= 11,
      `expected :focus-visible (${outlineColorMatch[1]}) vs ${bg} >= 11:1, got ${ratio.toFixed(2)}:1`,
    );
  }
});

test('semantic border tokens meet WCAG 2.2 SC 1.4.11 contrast across adjacent surfaces', () => {
  const edge = readRootToken('--edge');
  const inputBorder = readRootToken('--input-border');
  const controlBorder = readRootToken('--control-border');
  const trackBorder = readRootToken('--track-border');
  const stateSelectedBorder = readRootToken('--state-selected-border');
  const glass = readRootToken('--glass');
  const gold = readRootToken('--gold');

  // Guardrails: preserve decorative --edge and distinct --input-border
  assert.equal(edge.toLowerCase(), '#e9b28642', 'expected decorative --edge token preserved');
  assert.equal(inputBorder.toLowerCase(), '#c9966b', 'expected --input-border token preserved');
  assertOpaqueHex('--control-border', controlBorder);
  assertOpaqueHex('--track-border', trackBorder);
  assertOpaqueHex('--state-selected-border', stateSelectedBorder);

  const glassOnRoot = compositeOver(glass, '#1d142c');
  const mapSidebarOnModal = compositeOver('#20182870', '#241c2c');
  const arrivalDesktopBg = compositeOver('#1c112af9', '#1d142c');
  const arrivalMobileBg = compositeOver('#1c112aea', '#1d142c');

  // --control-border: >= 3.5:1 on #1c132b and #3a3448, and >= 3:1 across all button fills/containers
  const controlSurfaces = [
    { label: '--glass composited', hex: glassOnRoot, min: 3.5 },
    { label: '#1c132b', hex: '#1c132b', min: 3.5 },
    { label: '#3a3448', hex: '#3a3448', min: 3 },
    { label: '.entry-room composited', hex: compositeOver('#170f25d9', arrivalDesktopBg), min: 3 },
    { label: '.room-chip fill', hex: compositeOver('#221635e6', '#170f25'), min: 3 },
    { label: '.roster-mute fill', hex: '#261b39', min: 3 },
    { label: '.roster-block fill', hex: compositeOver('#3b1c29b3', glassOnRoot), min: 3 },
    { label: '.settings-actions > button fill', hex: '#140e20', min: 3 },
    { label: '#chat-form button fill', hex: compositeOver('#9e695c2f', glassOnRoot), min: 3 },
    { label: '.emote-btn fill', hex: compositeOver('#26183cb8', glassOnRoot), min: 3 },
    { label: '.map-toggle fill', hex: compositeOver('#f6ba7014', glassOnRoot), min: 3 },
    { label: '.map-modal-shell', hex: '#241c2c', min: 3 },
    { label: '.map-filter-chip fill', hex: compositeOver('#201828cc', '#241c2c'), min: 3 },
    { label: '.map-zoom-controls', hex: compositeOver('#241c2cf5', '#120b1a'), min: 3 },
    { label: '.map-zoom-btn fill', hex: '#1c1424', min: 3 },
    { label: '.map-sidebar composited', hex: mapSidebarOnModal, min: 3 },
    { label: '.journal-subtab fill', hex: compositeOver('#17101fcc', mapSidebarOnModal), min: 3 },
  ];
  for (const { label, hex, min } of controlSurfaces) {
    const ratio = contrastRatio(controlBorder, hex);
    assert.ok(
      ratio >= min,
      `expected --control-border (${controlBorder}) vs ${label} (${hex}) >= ${min}:1, got ${ratio.toFixed(2)}:1`,
    );
  }

  // --track-border: >= 3.5:1 on #1c112a, #1c132b, #221a2a, and >= 3:1 on desktop/mobile gradients & fills
  const trackSurfaces = [
    { label: '#1c112a', hex: '#1c112a', min: 3.5 },
    { label: '#1c132b', hex: '#1c132b', min: 3.5 },
    { label: '#221a2a', hex: '#221a2a', min: 3.5 },
    { label: 'desktop .arrival gradient', hex: arrivalDesktopBg, min: 3 },
    { label: 'mobile .arrival gradient', hex: arrivalMobileBg, min: 3 },
    { label: '.entry-progress fill', hex: compositeOver('#1a0f24d9', arrivalDesktopBg), min: 3 },
    { label: '.mic-meter fill', hex: '#140e20', min: 3 },
    { label: '.mic-meter parent (--glass)', hex: glassOnRoot, min: 3 },
    { label: '.progress-track fill', hex: '#120b1a', min: 3 },
    { label: '.progress-track parent (.map-sidebar)', hex: mapSidebarOnModal, min: 3 },
  ];
  for (const { label, hex, min } of trackSurfaces) {
    const ratio = contrastRatio(trackBorder, hex);
    assert.ok(
      ratio >= min,
      `expected --track-border (${trackBorder}) vs ${label} (${hex}) >= ${min}:1, got ${ratio.toFixed(2)}:1`,
    );
  }

  // --state-selected-border: >= 7.1:1 on #3a3448 and >= 10.6:1 on --glass
  const awayFillRatio = contrastRatio(stateSelectedBorder, '#3a3448');
  assert.ok(
    awayFillRatio >= 7.1,
    `expected --state-selected-border (${stateSelectedBorder}) vs #3a3448 >= 7.1:1, got ${awayFillRatio.toFixed(2)}:1`,
  );
  const awayGlassRatio = contrastRatio(stateSelectedBorder, glassOnRoot);
  assert.ok(
    awayGlassRatio >= 10.6,
    `expected --state-selected-border (${stateSelectedBorder}) vs --glass (${glassOnRoot}) >= 10.6:1, got ${awayGlassRatio.toFixed(2)}:1`,
  );

  // Guardrail: icon glyphs in .map-toggle, .map-zoom-btn, and #chat-form button remain >= 3:1 (WCAG G207)
  assert.ok(
    contrastRatio(gold, compositeOver('#f6ba7014', glassOnRoot)) >= 3,
    'expected .map-toggle icon (--gold) >= 3:1 contrast',
  );
  assert.ok(
    contrastRatio('#ebdef4', '#1c1424') >= 3,
    'expected .map-zoom-btn icon (#ebdef4) >= 3:1 contrast',
  );
  assert.ok(
    contrastRatio(gold, compositeOver('#9e695c2f', glassOnRoot)) >= 3,
    'expected #chat-form button icon (--gold) >= 3:1 contrast',
  );
});

test('all 14 audited components and audio action buttons reference semantic border tokens', () => {
  const expectedRules = [
    // 3 tracks -> --track-border
    {
      label: '.entry-progress',
      rule: /\.entry-progress\s*\{([^}]+)\}/,
      decl: /border:\s*1px solid var\(--track-border\)/,
    },
    {
      label: '.mic-meter',
      rule: /\.mic-meter\s*\{([^}]+)\}/,
      decl: /border:\s*1px solid var\(--track-border\)/,
    },
    {
      label: '.progress-track',
      rule: /\.progress-track\s*\{([^}]+)\}/,
      decl: /border:\s*1px solid var\(--track-border\)/,
    },
    // 1 pressed state pill -> --state-selected-border
    {
      label: '.status-pill[data-status="away"][aria-pressed="true"]',
      rule: /\.status-pill\[data-status="away"\]\[aria-pressed="true"\]\s*\{([^}]+)\}/,
      decl: /border-color:\s*var\(--state-selected-border\)/,
    },
    // 10 button groups + .audio-popover .audio-action-btn -> --control-border
    {
      label: '.room-chip',
      rule: /(?:^|\n)\.room-chip\s*\{([^}]+)\}/,
      decl: /border:\s*1px solid var\(--control-border\)/,
    },
    {
      label: '.roster-mute',
      rule: /\.roster-mute\s*\{([^}]+)\}/,
      decl: /border:\s*1px solid var\(--control-border\)/,
    },
    {
      label: '.roster-block',
      rule: /\.roster-block\s*\{([^}]+)\}/,
      decl: /border:\s*1px solid var\(--control-border\)/,
    },
    {
      label: '.settings-actions > button',
      rule: /\.settings-actions\s*>\s*button\s*\{([^}]+)\}/,
      decl: /border:\s*1px solid var\(--control-border\)/,
    },
    {
      label: '.audio-popover .audio-action-btn',
      rule: /\.audio-popover\s+\.audio-action-btn,\s*\.entry-audio-check\s+\.audio-action-btn\s*\{([^}]+)\}/,
      decl: /border:\s*1px solid var\(--control-border\)/,
    },
    {
      label: '#chat-form button',
      rule: /#chat-form\s+button\s*\{([^}]+)\}/,
      decl: /border:\s*1px solid var\(--control-border\)/,
    },
    {
      label: '.nav-pad-close',
      rule: /\.nav-pad-close\s*\{([^}]+)\}/,
      decl: /border:\s*1px solid var\(--control-border\)/,
    },
    {
      label: '.nav-btn',
      rule: /\.nav-btn\s*\{([^}]+)\}/,
      decl: /border:\s*1px solid var\(--control-border\)/,
    },
    {
      label: '.emote-btn',
      rule: /(?:^|\n)\.emote-btn\s*\{([^}]+)\}/,
      decl: /border:\s*1px solid var\(--control-border\)/,
    },
    {
      label: '.map-toggle',
      rule: /(?:^|\n)\.map-toggle\s*\{([^}]+)\}/,
      decl: /border:\s*1px solid var\(--control-border\)/,
    },
    {
      label: '.map-filter-chip',
      rule: /\.map-filter-chip\s*\{([^}]+)\}/,
      decl: /border:\s*1px solid var\(--control-border\)/,
    },
    {
      label: '.map-zoom-btn',
      rule: /(?:^|\n)\.map-zoom-btn\s*\{([^}]+)\}/,
      decl: /border:\s*1px solid var\(--control-border\)/,
    },
    {
      label: '.map-zoom-reset',
      rule: /(?:^|\n)\.map-zoom-reset\s*\{([^}]+)\}/,
      decl: /border:\s*1px solid var\(--control-border\)/,
    },
    {
      label: '.journal-subtab',
      rule: /\.journal-subtab\s*\{([^}]+)\}/,
      decl: /border:\s*1px solid var\(--control-border\)/,
    },
  ];

  for (const { label, rule, decl } of expectedRules) {
    const match = styleCss.match(rule);
    assert.ok(match, `expected CSS rule for ${label} in src/style.css`);
    assert.match(match[1], decl, `expected ${label} to use its semantic border token`);
  }
});

test('all select elements in index.html are covered by --input-border CSS rules', () => {
  const selectTags = [...indexHtml.matchAll(/<select\b([^>]*)>/g)];
  assert.equal(selectTags.length, 9, 'expected all nine <select> elements in index.html');

  const customStatusEmojiRule = styleCss.match(/\.custom-status-emoji\s*\{([^}]+)\}/);
  assert.ok(customStatusEmojiRule, 'expected .custom-status-emoji CSS rule in src/hud-shell.css');
  assert.match(customStatusEmojiRule[1], /border:\s*1px solid var\(--input-border\)/);

  const coveredIds = new Set([
    'mic-mode',
    'mic-device',
    'speaker-device',
    'graphics-preset',
    'arrival-mic-mode',
    'arrival-mic-device',
    'arrival-speaker-device',
    'custom-status-emoji',
  ]);
  for (const [, attrs] of selectTags) {
    const idMatch = attrs.match(/\bid="([^"]+)"/);
    const classMatch = attrs.match(/\bclass="([^"]+)"/);
    const id = idMatch?.[1] ?? '';
    const classes = new Set((classMatch?.[1] ?? '').split(/\s+/).filter(Boolean));
    assert.ok(
      coveredIds.has(id) || classes.has('journal-select'),
      `<select id="${id}"> is not covered by a var(--input-border) rule`,
    );
  }
});

test('roster volume slider track, tick, and muted states meet WCAG 2.2 SC 1.4.11 contrast', () => {
  const controlBorder = readRootToken('--control-border');
  const trackBorder = readRootToken('--track-border');
  const dim = readRootToken('--dim');

  const rosterSurface = '#1c132b';
  const mutedRowRule = styleCss.match(/#roster\s+li\[data-muted="true"\]\s*\{([^}]+)\}/);
  assert.ok(mutedRowRule, 'expected muted roster row rule in src/style.css');
  const mutedTintMatch = mutedRowRule[1].match(/background:\s*(#[0-9a-fA-F]{6,8})/);
  assert.ok(mutedTintMatch, 'expected background hex on muted roster row');
  const mutedRowSurface = compositeOver(mutedTintMatch[1], rosterSurface);
  assert.equal(
    mutedRowSurface,
    '#2c192f',
    'expected muted row tint over #1c132b to composite to #2c192f',
  );

  // Unfilled track uses --track-border (not translucent white)
  const sliderRule = styleCss.match(/(?:^|\n)\.roster-volume-slider\s*\{([^}]+)\}/);
  assert.ok(sliderRule, 'expected .roster-volume-slider rule in src/style.css');
  assert.match(sliderRule[1], /var\(--track-border\)\s+var\(--volume-pct,\s*50%\)/);
  assert.match(sliderRule[1], /var\(--track-border\)\s+100%/);
  assert.doesNotMatch(sliderRule[1], /rgba\(\s*255\s*,\s*255\s*,\s*255\s*,\s*0?\.14\s*\)/);

  // 100% baseline tick uses --control-border (WCAG Technique G209)
  const tickRule = styleCss.match(/\.roster-volume-tick\s*\{([^}]+)\}/);
  assert.ok(tickRule, 'expected .roster-volume-tick rule in src/style.css');
  assert.match(tickRule[1], /background:\s*var\(--control-border\)/);

  // Interactive muted volume row omits sub-1 container opacity dimming
  const mutedVolumeRules = [
    ...styleCss.matchAll(/#roster\s+li\[data-muted="true"\]\s+\.roster-volume\s*\{([^}]+)\}/g),
  ];
  for (const [, body] of mutedVolumeRules) {
    const opacityMatch = body.match(/opacity:\s*([0-9.]+)/);
    assert.ok(
      !opacityMatch || Number(opacityMatch[1]) >= 1,
      `expected muted .roster-volume to omit sub-1 opacity, got ${opacityMatch?.[0]}`,
    );
  }

  // Muted slider filled track uses --control-border and unfilled track uses --track-border
  // via background-image so mobile background-size/position/repeat stay intact
  const mutedSliderRule = styleCss.match(
    /#roster\s+li\[data-muted="true"\]\s+\.roster-volume-slider\s*\{([^}]+)\}/,
  );
  assert.ok(mutedSliderRule, 'expected muted .roster-volume-slider rule in src/style.css');
  assert.match(mutedSliderRule[1], /background-image:\s*linear-gradient\(/);
  assert.match(mutedSliderRule[1], /var\(--control-border\)\s+0%/);
  assert.match(mutedSliderRule[1], /var\(--control-border\)\s+var\(--volume-pct,\s*50%\)/);
  assert.match(mutedSliderRule[1], /var\(--track-border\)\s+var\(--volume-pct,\s*50%\)/);
  assert.match(mutedSliderRule[1], /var\(--track-border\)\s+100%/);

  // WebKit and Firefox thumb parity in unmuted and muted states
  const webkitThumbRule = styleCss.match(
    /(?:^|\n)\.roster-volume-slider::-webkit-slider-thumb\s*\{([^}]+)\}/,
  );
  const mozThumbRule = styleCss.match(
    /(?:^|\n)\.roster-volume-slider::-moz-range-thumb\s*\{([^}]+)\}/,
  );
  assert.ok(
    webkitThumbRule && mozThumbRule,
    'expected unmuted WebKit and Firefox slider thumb rules',
  );
  const unmutedThumbHex = webkitThumbRule[1].match(/background:\s*(#[0-9a-fA-F]{6})/)?.[1];
  const unmutedMozThumbHex = mozThumbRule[1].match(/background:\s*(#[0-9a-fA-F]{6})/)?.[1];
  assert.ok(unmutedThumbHex, 'expected opaque hex on unmuted WebKit thumb');
  assert.equal(
    unmutedMozThumbHex,
    unmutedThumbHex,
    'expected WebKit/Firefox unmuted thumb color parity',
  );

  const mutedWebkitThumbRule = styleCss.match(
    /#roster\s+li\[data-muted="true"\]\s+\.roster-volume-slider::-webkit-slider-thumb\s*\{([^}]+)\}/,
  );
  const mutedMozThumbRule = styleCss.match(
    /#roster\s+li\[data-muted="true"\]\s+\.roster-volume-slider::-moz-range-thumb\s*\{([^}]+)\}/,
  );
  assert.ok(
    mutedWebkitThumbRule && mutedMozThumbRule,
    'expected muted WebKit and Firefox slider thumb rules',
  );
  const mutedThumbHex = mutedWebkitThumbRule[1].match(/background:\s*(#[0-9a-fA-F]{6})/)?.[1];
  const mutedMozThumbHex = mutedMozThumbRule[1].match(/background:\s*(#[0-9a-fA-F]{6})/)?.[1];
  assert.ok(mutedThumbHex, 'expected opaque hex on muted WebKit thumb');
  assert.equal(mutedMozThumbHex, mutedThumbHex, 'expected WebKit/Firefox muted thumb color parity');

  // Preserve --dim on muted .roster-volume-value and 2px #ffcf87 :focus-visible ring
  const mutedValueRule = styleCss.match(
    /#roster\s+li\[data-muted="true"\]\s+\.roster-volume-value\s*\{([^}]+)\}/,
  );
  assert.ok(mutedValueRule, 'expected muted .roster-volume-value rule in src/style.css');
  assert.match(mutedValueRule[1], /color:\s*var\(--dim\)/);

  const globalFocusRule = styleCss.match(/(?:^|\n):focus-visible\s*\{([^}]+)\}/);
  assert.ok(globalFocusRule, 'expected global :focus-visible rule in src/style.css');
  assert.match(globalFocusRule[1], /outline:\s*2px solid #ffcf87/);
  assert.match(globalFocusRule[1], /outline-offset:\s*3px/);
  assert.doesNotMatch(
    styleCss,
    /\.roster-volume-slider:focus(?:-visible)?\s*\{[^}]*outline\s*:/,
    'expected .roster-volume-slider to inherit global :focus-visible outline without overriding it',
  );

  // Contrast checks >= 3:1 against both #1c132b and #2c192f
  const surfaces = [
    { label: 'roster surface #1c132b', hex: rosterSurface },
    { label: 'muted row surface #2c192f', hex: mutedRowSurface },
  ];
  const sliderColors = [
    { label: 'unfilled track (--track-border)', hex: trackBorder, min: 3 },
    { label: 'baseline tick & muted fill (--control-border)', hex: controlBorder, min: 3 },
    { label: 'unmuted fill start (#f59e0b)', hex: '#f59e0b', min: 3 },
    { label: 'unmuted fill end & thumb', hex: unmutedThumbHex, min: 3 },
    { label: 'muted thumb', hex: mutedThumbHex, min: 3 },
    { label: 'muted value (--dim)', hex: dim, min: 4.5 },
  ];

  for (const surface of surfaces) {
    for (const color of sliderColors) {
      const ratio = contrastRatio(color.hex, surface.hex);
      assert.ok(
        ratio >= color.min,
        `expected ${color.label} (${color.hex}) vs ${surface.label} (${surface.hex}) >= ${color.min}:1, got ${ratio.toFixed(2)}:1`,
      );
    }
  }
});

test('photo zoom slider track uses --track-border and meets WCAG 2.2 SC 1.4.11 contrast', () => {
  const trackBorder = readRootToken('--track-border');

  const zoomGroupRule = styleCss.match(/(?:^|\n)\.photo-zoom-group\s*\{([^}]+)\}/);
  assert.ok(zoomGroupRule, 'expected .photo-zoom-group rule in src/photo-mode.css');
  const groupBgMatch = zoomGroupRule[1].match(/background:\s*(#[0-9a-fA-F]{6,8})/);
  assert.ok(groupBgMatch, 'expected background hex on .photo-zoom-group');

  const compositedSurface = compositeOver(groupBgMatch[1], '#140d22');
  const ratio = contrastRatio(trackBorder, compositedSurface);
  assert.ok(
    ratio >= 3,
    `expected --track-border (${trackBorder}) vs composited .photo-zoom-group (${compositedSurface}) >= 3:1, got ${ratio.toFixed(2)}:1`,
  );

  const webkitTrackRule = styleCss.match(
    /(?:^|\n)\.photo-zoom-slider::-webkit-slider-runnable-track\s*\{([^}]+)\}/,
  );
  const mozTrackRule = styleCss.match(
    /(?:^|\n)\.photo-zoom-slider::-moz-range-track\s*\{([^}]+)\}/,
  );
  assert.ok(webkitTrackRule, 'expected .photo-zoom-slider::-webkit-slider-runnable-track rule');
  assert.ok(mozTrackRule, 'expected .photo-zoom-slider::-moz-range-track rule');

  for (const [label, rule] of [
    ['WebKit track', webkitTrackRule[1]],
    ['Firefox track', mozTrackRule[1]],
  ]) {
    assert.match(
      rule,
      /background:\s*var\(--track-border\)\s*;/,
      `expected ${label} to use var(--track-border)`,
    );
    assert.doesNotMatch(
      rule,
      /rgba\(\s*255\s*,\s*246\s*,\s*229\s*,\s*0?\.22\s*\)/,
      `expected ${label} to omit low-contrast rgba(255, 246, 229, 0.22)`,
    );
  }
});

test('meeting HUD buttons reuse --control-border and meet WCAG 2.2 SC 1.4.11 contrast', () => {
  const controlBorder = readRootToken('--control-border');
  assertOpaqueHex('--control-border', controlBorder);

  const readerRule = styleCss.match(/(?:^|\n)\.meeting-slide-reader\s*\{([^}]+)\}/);
  assert.ok(readerRule, 'expected .meeting-slide-reader rule in src/hud-shell.css');
  const readerBg = readerRule[1].match(/background:\s*(#[0-9a-fA-F]{6,8})/)?.[1];
  assert.ok(readerBg, 'expected background hex on .meeting-slide-reader');

  for (const backdrop of ['#1d142c', '#000000', '#ffffff']) {
    const compositedSurface = compositeOver(readerBg, backdrop);
    const ratio = contrastRatio(controlBorder, compositedSurface);
    assert.ok(
      ratio >= 3,
      `expected --control-border (${controlBorder}) vs .meeting-slide-reader (${readerBg} over ${backdrop} -> ${compositedSurface}) >= 3:1, got ${ratio.toFixed(2)}:1`,
    );
  }

  const meetingButtonRules = [
    {
      label: '.meeting-slide-lock-btn, .meeting-tool-btn',
      rule: /(?:^|\n)\.meeting-slide-lock-btn,\s*\.meeting-tool-btn\s*\{([^}]+)\}/,
    },
    {
      label: '.meeting-section-toggle',
      rule: /(?:^|\n)\.meeting-section-toggle\s*\{([^}]+)\}/,
    },
    {
      label: '.meeting-timer-preset-btn',
      rule: /(?:^|\n)\.meeting-timer-preset-btn\s*\{([^}]+)\}/,
    },
    {
      label: '.meeting-poll-option-btn',
      rule: /(?:^|\n)\.meeting-poll-option-btn\s*\{([^}]+)\}/,
    },
    {
      label: '.meeting-poll-remove-btn',
      rule: /(?:^|\n)\.meeting-poll-remove-btn\s*\{([^}]+)\}/,
    },
  ];

  for (const { label, rule } of meetingButtonRules) {
    const match = styleCss.match(rule);
    assert.ok(match, `expected CSS rule for ${label} in src/hud-shell.css`);
    assert.match(
      match[1],
      /border:\s*1px solid var\(--control-border\)/,
      `expected ${label} to use border: 1px solid var(--control-border)`,
    );
    const fillHex = match[1].match(/background:\s*(#[0-9a-fA-F]{6,8})/)?.[1];
    assert.ok(fillHex, `expected background hex on ${label}`);
    const ratio = contrastRatio(controlBorder, fillHex);
    assert.ok(
      ratio >= 3,
      `expected --control-border (${controlBorder}) vs ${label} fill (${fillHex}) >= 3:1, got ${ratio.toFixed(2)}:1`,
    );
  }

  // Guardrail: .meeting-slide-lock-btn must not reintroduce semi-transparent border-color override
  const lockBtnRule = styleCss.match(/(?:^|\n)\.meeting-slide-lock-btn\s*\{([^}]+)\}/);
  assert.ok(lockBtnRule, 'expected .meeting-slide-lock-btn rule in src/hud-shell.css');
  assert.doesNotMatch(
    lockBtnRule[1],
    /border(?:-color)?\s*:/,
    'expected .meeting-slide-lock-btn not to override border-color from var(--control-border)',
  );

  // Preserve active #44e2cd state borders on expanded/pressed/primary meeting buttons
  const activeStateRules = [
    {
      label: '.meeting-slide-lock-btn[aria-pressed="true"], .meeting-tool-btn-primary',
      rule: /(?:^|\n)\.meeting-slide-lock-btn\[aria-pressed="true"\],\s*\.meeting-tool-btn-primary\s*\{([^}]+)\}/,
    },
    {
      label: '.meeting-section-toggle[aria-selected="true"]',
      rule: /(?:^|\n)\.meeting-section-toggle\[aria-selected="true"\]\s*\{([^}]+)\}/,
    },
    {
      label: '.meeting-timer-preset-btn[aria-pressed="true"]',
      rule: /(?:^|\n)\.meeting-timer-preset-btn\[aria-pressed="true"\]\s*\{([^}]+)\}/,
    },
    {
      label: '.meeting-poll-option-btn[aria-pressed="true"]',
      rule: /(?:^|\n)\.meeting-poll-option-btn\[aria-pressed="true"\]\s*\{([^}]+)\}/,
    },
  ];
  for (const { label, rule } of activeStateRules) {
    const match = styleCss.match(rule);
    assert.ok(match, `expected active state rule for ${label} in src/hud-shell.css`);
    assert.match(
      match[1],
      /border-color:\s*#44e2cd\s*;/,
      `expected ${label} to preserve active #44e2cd border-color`,
    );
  }
});

test('Plaza Chat and Host Moderation buttons use --control-border and --control-border-danger with WCAG 2.2 SC 1.4.11 contrast', () => {
  const controlBorder = readRootToken('--control-border');
  const controlBorderDanger = readRootToken('--control-border-danger');
  assertOpaqueHex('--control-border', controlBorder);
  assertOpaqueHex('--control-border-danger', controlBorderDanger);

  const controlSurfaces = [
    { label: '--glass composited (#1c132b)', hex: '#1c132b' },
    { label: 'mobile chat panel (#1a1324)', hex: '#1a1324' },
    { label: '.chat-react-bar (#1e1730)', hex: '#1e1730' },
    { label: '.chat-dm-chip fill (#161024)', hex: '#161024' },
    { label: 'Plaza Chat button fill (#29203d)', hex: '#29203d' },
    { label: 'DM message row (#2d2142)', hex: '#2d2142' },
    { label: 'Nearby message row (#162332)', hex: '#162332' },
  ];
  for (const { label, hex } of controlSurfaces) {
    const ratio = contrastRatio(controlBorder, hex);
    assert.ok(
      ratio >= 3,
      `expected --control-border (${controlBorder}) vs ${label} (${hex}) >= 3:1, got ${ratio.toFixed(2)}:1`,
    );
  }

  const kickDesktopFill = compositeOver('#401824e6', '#1c132b');
  const kickMobileFill = compositeOver('#401824e6', '#1a1324');
  assert.equal(
    kickDesktopFill,
    '#3c1825',
    'expected .roster-host-kick desktop fill to composite to #3c1825',
  );
  assert.equal(
    kickMobileFill,
    '#3c1824',
    'expected .roster-host-kick mobile fill to composite to #3c1824',
  );

  const dangerSurfaces = [
    { label: '--glass composited (#1c132b)', hex: '#1c132b' },
    { label: 'mobile panel (#1a1324)', hex: '#1a1324' },
    { label: '.chat-react-bar (#1e1730)', hex: '#1e1730' },
    { label: '.chat-delete-btn fill (#29203d)', hex: '#29203d' },
    { label: '.roster-host-kick desktop fill (#3c1825)', hex: kickDesktopFill },
    { label: '.roster-host-kick mobile fill (#3c1824)', hex: kickMobileFill },
  ];
  for (const { label, hex } of dangerSurfaces) {
    const ratio = contrastRatio(controlBorderDanger, hex);
    assert.ok(
      ratio >= 3,
      `expected --control-border-danger (${controlBorderDanger}) vs ${label} (${hex}) >= 3:1, got ${ratio.toFixed(2)}:1`,
    );
  }

  // Six non-destructive Plaza Chat button rules -> border: 1px solid var(--control-border)
  const chatControlRules = [
    {
      label: '.chat-dm-chip',
      rule: /(?:^|\n)\.chat-dm-chip\s*\{([^}]+)\}/,
    },
    {
      label: '.chat-reply-btn',
      rule: /(?:^|\n)\.chat-reply-btn\s*\{([^}]+)\}/,
    },
    {
      label: '.chat-react-trigger',
      rule: /(?:^|\n)\.chat-react-trigger\s*\{([^}]+)\}/,
    },
    {
      label: '.chat-edit-btn, .chat-delete-btn',
      rule: /(?:^|\n)\.chat-edit-btn,\s*\.chat-delete-btn\s*\{([^}]+)\}/,
    },
    {
      label: '.chat-edit-cancel, .chat-delete-cancel-btn',
      rule: /(?:^|\n)\.chat-edit-cancel,\s*\.chat-delete-cancel-btn\s*\{([^}]+)\}/,
    },
    {
      label: '.chat-reaction-pill',
      rule: /(?:^|\n)\.chat-reaction-pill\s*\{([^}]+)\}/,
    },
  ];
  for (const { label, rule } of chatControlRules) {
    const match = styleCss.match(rule);
    assert.ok(match, `expected CSS rule for ${label} in src/hud-shell.css`);
    assert.match(
      match[1],
      /border:\s*1px solid var\(--control-border\)\s*;/,
      `expected ${label} to use border: 1px solid var(--control-border)`,
    );
    assert.doesNotMatch(
      match[1],
      /border(?:-color)?:\s*[^;]*#[0-9a-fA-F]{8}/,
      `expected ${label} not to use a low-alpha hex border`,
    );
  }

  // Shared host moderation rule sets border: 1px solid var(--control-border)
  const hostActionRule = styleCss.match(
    /(?:^|\n)\.roster-host-mute,\s*\.roster-host-lower-hand,\s*\.roster-host-kick\s*\{([^}]+)\}/,
  );
  assert.ok(hostActionRule, 'expected shared host moderation button rule in src/hud-shell.css');
  assert.match(
    hostActionRule[1],
    /border:\s*1px solid var\(--control-border\)\s*;/,
    'expected shared host moderation buttons to use border: 1px solid var(--control-border)',
  );

  // Two destructive button rules -> border-color: var(--control-border-danger)
  const dangerRules = [
    {
      label: '.chat-delete-btn',
      rule: /\}\n\.chat-delete-btn\s*\{([^}]+)\}/,
    },
    {
      label: '.roster-host-kick',
      rule: /\}\n\.roster-host-kick\s*\{([^}]+)\}/,
    },
  ];
  for (const { label, rule } of dangerRules) {
    const match = styleCss.match(rule);
    assert.ok(match, `expected CSS rule for ${label} in src/hud-shell.css`);
    assert.match(
      match[1],
      /border-color:\s*var\(--control-border-danger\)\s*;/,
      `expected ${label} to use border-color: var(--control-border-danger)`,
    );
    assert.doesNotMatch(
      match[1],
      /border(?:-color)?:\s*[^;]*#[0-9a-fA-F]{8}/,
      `expected ${label} not to use a low-alpha hex border`,
    );
  }

  // Guardrails: preserve hover, pressed/selected, and destructive confirmation border states (WCAG G209)
  const preservedStateRules = [
    {
      label: '.chat-dm-chip[aria-pressed="true"]',
      rule: /\.chat-dm-chip\[aria-pressed="true"\]\s*\{([^}]+)\}/,
      expected: /border-color:\s*#b89af5\s*;/,
    },
    {
      label: '.chat-reply-btn:hover',
      rule: /(?:^|\n)\.chat-reply-btn:hover\s*\{([^}]+)\}/,
      expected: /border-color:\s*#d1bcff\s*;/,
    },
    {
      label: '.chat-react-trigger:hover',
      rule: /\.chat-react-trigger:hover,\s*\.chat-react-trigger:focus-visible,\s*#chat-log li\.is-react-open \.chat-react-trigger\s*\{([^}]+)\}/,
      expected: /border-color:\s*#d1bcff\s*;/,
    },
    {
      label: '.chat-edit-btn:hover',
      rule: /\.chat-edit-btn:hover,\s*\.chat-edit-btn:focus-visible\s*\{([^}]+)\}/,
      expected: /border-color:\s*#d1bcff\s*;/,
    },
    {
      label: '.chat-delete-btn:hover',
      rule: /\.chat-delete-btn:hover,\s*\.chat-delete-btn:focus-visible\s*\{([^}]+)\}/,
      expected: /border-color:\s*#ff9a9a\s*;/,
    },
    {
      label: '.chat-reaction-pill:hover',
      rule: /\.chat-reaction-pill:hover,\s*\.chat-reaction-pill:focus-visible\s*\{([^}]+)\}/,
      expected: /border-color:\s*#d1bcff\s*;/,
    },
    {
      label: '.chat-reaction-pill.is-self',
      rule: /(?:^|\n)\.chat-reaction-pill\.is-self\s*\{([^}]+)\}/,
      expected: /border-color:\s*#f5a623\s*;/,
    },
    {
      label: '.roster-host-kick[data-confirm="true"]',
      rule: /(?:^|\n)\.roster-host-kick\[data-confirm="true"\]\s*\{([^}]+)\}/,
      expected: /border-color:\s*#ff9c94\s*;/,
    },
  ];
  for (const { label, rule, expected } of preservedStateRules) {
    const match = styleCss.match(rule);
    assert.ok(match, `expected preserved state rule for ${label} in src/hud-shell.css`);
    assert.match(match[1], expected, `expected ${label} to preserve its state border color`);
  }
});

test('remaining 13 button selectors and custom status preset hover meet WCAG 2.2 SC 1.4.11 contrast', () => {
  const controlBorder = readRootToken('--control-border');
  const glass = readRootToken('--glass');
  const cream = readRootToken('--cream');
  assertOpaqueHex('--control-border', controlBorder);

  const glassOnRoot = compositeOver(glass, '#1d142c');
  const activeSpeakerPillBg = compositeOver('#170f27eb', '#1d142c');
  const mapSidebarOnModal = compositeOver('#20182870', '#241c2c');
  const arrivalDesktopBg = compositeOver('#1c112af9', '#1d142c');

  const photoBtnFill = compositeOver('#26183ccc', glassOnRoot);
  const darkPillFill = compositeOver('#140e20cc', glassOnRoot);
  const journalCardFill = compositeOver('#241c2c88', mapSidebarOnModal);
  const mobileZoomBtnFill = compositeOver('#1b1722eb', '#120b1a');

  // WCAG 2.2 SC 1.4.11 Non-text Contrast (>= 3:1 against all 13 button fills and parent surfaces)
  const auditedSurfaces = [
    { label: '--glass composited (#1c132b)', hex: glassOnRoot },
    { label: '.photo-btn fill', hex: photoBtnFill },
    { label: '.active-speaker-pill parent', hex: activeSpeakerPillBg },
    { label: '.active-speaker-chip fill', hex: '#221638' },
    { label: '.active-speaker-overflow fill', hex: '#271a40' },
    { label: '.wayfinding-action fill', hex: '#2e263f' },
    {
      label: '.solo-btn-secondary / .mic-dismiss / .connection-return / .custom-status-preset fill',
      hex: darkPillFill,
    },
    { label: '.onboarding-help-btn fill', hex: '#24193d' },
    { label: '.help-diag-btn / .entry-diag-copy fill', hex: '#281c38' },
    { label: '.map-sidebar composited parent', hex: mapSidebarOnModal },
    { label: '.journal-item-btn / .visitor-card-btn fill', hex: journalCardFill },
    { label: 'mobile .map-zoom-action / .map-zoom-reset fill', hex: mobileZoomBtnFill },
    { label: 'desktop .arrival parent', hex: arrivalDesktopBg },
  ];
  for (const { label, hex } of auditedSurfaces) {
    const ratio = contrastRatio(controlBorder, hex);
    assert.ok(
      ratio >= 3,
      `expected --control-border (${controlBorder}) vs ${label} (${hex}) >= 3:1, got ${ratio.toFixed(2)}:1`,
    );
  }

  // All 13 audited button selectors declare var(--control-border)
  const auditedButtonRules = [
    {
      label: '.photo-btn',
      rule: /(?:^|\n)\.photo-btn\s*\{([^}]+)\}/,
      decl: /border:\s*1px solid var\(--control-border\)\s*;/,
    },
    {
      label: '.active-speaker-chip, .active-speaker-overflow',
      rule: /(?:^|\n)\.active-speaker-chip,\s*\.active-speaker-overflow\s*\{([^}]+)\}/,
      decl: /border:\s*1px solid var\(--control-border\)\s*;/,
    },
    {
      label: '.wayfinding-action',
      rule: /(?:^|\n)\.wayfinding-action\s*\{([^}]+)\}/,
      decl: /border:\s*1px solid var\(--control-border\)\s*;/,
    },
    {
      label: '.solo-btn-secondary',
      rule: /\}\n\.solo-btn-secondary\s*\{([^}]+)\}/,
      decl: /border:\s*1px solid var\(--control-border\)\s*;/,
    },
    {
      label: '.mic-dismiss',
      rule: /(?:^|\n)\.mic-dismiss\s*\{([^}]+)\}/,
      decl: /border:\s*1px solid var\(--control-border\)\s*;/,
    },
    {
      label: '.connection-return',
      rule: /(?:^|\n)\.connection-return\s*\{([^}]+)\}/,
      decl: /border:\s*1px solid var\(--control-border\)\s*;/,
    },
    {
      label: '.custom-status-preset',
      rule: /(?:^|\n)\.custom-status-preset\s*\{([^}]+)\}/,
      decl: /border:\s*1px solid var\(--control-border\)\s*;/,
    },
    {
      label: '.onboarding-help-btn',
      rule: /(?:^|\n)\.onboarding-help-btn\s*\{([^}]+)\}/,
      decl: /border:\s*1px solid var\(--control-border\)\s*;/,
    },
    {
      label: '.help-diag-btn',
      rule: /(?:^|\n)\.help-diag-btn\s*\{([^}]+)\}/,
      decl: /border:\s*1px solid var\(--control-border\)\s*;/,
    },
    {
      label: '.journal-item-btn, .visitor-card-btn',
      rule: /(?:^|\n)\.journal-item-btn,\s*\.visitor-card-btn\s*\{([^}]+)\}/,
      decl: /border:\s*1px solid var\(--control-border\)\s*;/,
    },
    {
      label: 'mobile .map-zoom-action, .map-zoom-reset',
      rule: /\n\s+\.map-zoom-action,\s*\.map-zoom-reset\s*\{([^}]+)\}/,
      decl: /border:\s*1px solid var\(--control-border\)\s*;/,
    },
    {
      label: '.entry-diag-copy',
      rule: /(?:^|\n)\.entry-diag-copy\s*\{([^}]+)\}/,
      decl: /border:\s*1px solid var\(--control-border\)\s*;/,
    },
  ];
  for (const { label, rule, decl } of auditedButtonRules) {
    const match = styleCss.match(rule);
    assert.ok(match, `expected CSS rule for ${label}`);
    assert.match(match[1], decl, `expected ${label} to declare var(--control-border)`);
    assert.doesNotMatch(
      match[1],
      /border(?:-color)?:\s*[^;]*var\(--edge\)/,
      `expected ${label} not to use decorative var(--edge)`,
    );
    assert.doesNotMatch(
      match[1],
      /border(?:-color)?:\s*[^;]*#[0-9a-fA-F]{8}/,
      `expected ${label} not to use a low-alpha hex border`,
    );
  }

  // Guardrail: .active-speaker-overflow inherits border: 1px solid var(--control-border)
  // from the shared .active-speaker-chip, .active-speaker-overflow rule without overriding it
  const speakerOverflowRule = styleCss.match(/\}\n\.active-speaker-overflow\s*\{([^}]+)\}/);
  assert.ok(speakerOverflowRule, 'expected .active-speaker-overflow rule in src/hud-shell.css');
  assert.doesNotMatch(
    speakerOverflowRule[1],
    /border(?:-color)?\s*:/,
    'expected .active-speaker-overflow not to override border-color from shared var(--control-border)',
  );

  // .custom-status-preset:hover uses an opaque border color >= 3:1 against #2c2337 and #1c132b
  const presetHoverRule = styleCss.match(/(?:^|\n)\.custom-status-preset:hover\s*\{([^}]+)\}/);
  assert.ok(
    presetHoverRule,
    'expected .custom-status-preset:hover rule in src/hud-room-switcher.css',
  );
  assert.doesNotMatch(
    presetHoverRule[1],
    /border(?:-color)?:\s*[^;]*#[0-9a-fA-F]{8}/,
    'expected .custom-status-preset:hover not to use a low-alpha hex border',
  );
  const hoverBorderTokenMatch = presetHoverRule[1].match(
    /border-color:\s*(#[0-9a-fA-F]{6}|var\(--[a-z0-9-]+\))\s*;/,
  );
  assert.ok(
    hoverBorderTokenMatch,
    'expected opaque hex or CSS custom property border-color on .custom-status-preset:hover',
  );
  const hoverBorderHex = hoverBorderTokenMatch[1].startsWith('var(')
    ? readRootToken(hoverBorderTokenMatch[1].slice(4, -1))
    : hoverBorderTokenMatch[1];
  assertOpaqueHex('.custom-status-preset:hover border-color', hoverBorderHex);

  const presetHoverFill = compositeOver('#3a314288', '#1c132b');
  assert.equal(
    presetHoverFill,
    '#2c2337',
    'expected .custom-status-preset:hover fill over #1c132b to composite to #2c2337',
  );
  for (const [label, bg] of [
    ['composited hover fill (#2c2337)', presetHoverFill],
    ['--glass parent (#1c132b)', '#1c132b'],
  ]) {
    const ratio = contrastRatio(hoverBorderHex, bg);
    assert.ok(
      ratio >= 3,
      `expected .custom-status-preset:hover (${hoverBorderHex}) vs ${label} >= 3:1, got ${ratio.toFixed(2)}:1`,
    );
  }

  // Preserve compliant active, selected, spotlight, and primary button states
  const preservedButtonStates = [
    {
      label: '.photo-btn[aria-pressed="true"]',
      rule: /(?:^|\n)\.photo-btn\[aria-pressed="true"\],\s*\.photo-btn\[aria-expanded="true"\],\s*\.photo-emote-btn\[data-active="true"\]\s*\{([^}]+)\}/,
      expected: /border-color:\s*#ffcf87\s*;/,
    },
    {
      label: '.active-speaker-chip[data-spotlight="true"]',
      rule: /(?:^|\n)\.active-speaker-chip\[data-spotlight="true"\]\s*\{([^}]+)\}/,
      expected: /border-color:\s*#f7be4f99\s*;/,
    },
    {
      label: '.journal-item-btn.is-selected',
      rule: /(?:^|\n)\.journal-item-btn\.is-selected\s*\{([^}]+)\}/,
      expected: /border-color:\s*#f59e0b\s*;/,
    },
    {
      label: '.help-diag-btn-primary',
      rule: /(?:^|\n)\.help-diag-btn-primary\s*\{([^}]+)\}/,
      expected: /border-color:\s*#ffcf8f\s*;/,
    },
  ];
  for (const { label, rule, expected } of preservedButtonStates) {
    const match = styleCss.match(rule);
    assert.ok(match, `expected preserved state rule for ${label}`);
    assert.match(match[1], expected, `expected ${label} to preserve its state border color`);
  }

  // Guardrail: icon glyphs inside .photo-btn, .solo-btn-secondary, and .map-zoom-action stay >= 3:1 (WCAG G207)
  assert.ok(
    contrastRatio(cream, photoBtnFill) >= 3,
    'expected .photo-btn icon (--cream) >= 3:1 contrast',
  );
  assert.ok(
    contrastRatio(cream, darkPillFill) >= 3,
    'expected .solo-btn-secondary icon (--cream) >= 3:1 contrast',
  );
  assert.ok(
    contrastRatio('#ebdef4', mobileZoomBtnFill) >= 3,
    'expected mobile .map-zoom-action icon (#ebdef4) >= 3:1 contrast',
  );
});
