import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';

import {
  HUD_STYLE_FILES,
  readAllHudMarkup,
  readAllHudStyleEntries,
  readAllHudStyles,
} from './helpers/hud-markup.js';

const indexHtml = ['../index.html', '../src/district-map-modal.js', '../src/controls-help-modal.js']
  .map((rel) => fs.readFileSync(new URL(rel, import.meta.url), 'utf8'))
  .concat(readAllHudMarkup())
  .join('\n');
const styleEntries = readAllHudStyleEntries();
const styleCss = readAllHudStyles();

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
  assert.equal(selectTags.length, 15, 'expected all fifteen <select> elements in index.html');

  const customStatusEmojiRule = styleCss.match(/\.custom-status-emoji\s*\{([^}]+)\}/);
  assert.ok(customStatusEmojiRule, 'expected .custom-status-emoji CSS rule in src/hud-shell.css');
  assert.match(customStatusEmojiRule[1], /border:\s*1px solid var\(--input-border\)/);

  const settingsCaptionLangRule = styleCss.match(
    /#settings-home-landmark,\s*#settings-caption-language\s*\{([^}]+)\}/,
  );
  assert.ok(
    settingsCaptionLangRule,
    'expected #settings-home-landmark, #settings-caption-language CSS rule in src/hud-settings-popover.css',
  );
  assert.match(settingsCaptionLangRule[1], /border:\s*1px solid var\(--input-border\)/);

  const transcriptLangRule = styleCss.match(/\.voice-transcript-lang-select\s*\{([^}]+)\}/);
  assert.ok(
    transcriptLangRule,
    'expected .voice-transcript-lang-select CSS rule in src/live-captions-hud.css',
  );
  assert.match(transcriptLangRule[1], /border:\s*1px solid var\(--input-border\)/);

  const statusAutoClearRule = styleCss.match(/\.status-auto-clear-select\s*\{([^}]+)\}/);
  assert.ok(
    statusAutoClearRule,
    'expected .status-auto-clear-select CSS rule in src/hud-room-switcher.css',
  );
  assert.match(statusAutoClearRule[1], /border:\s*1px solid var\(--input-border\)/);

  const coveredIds = new Set([
    'mic-mode',
    'mic-device',
    'speaker-device',
    'webcam-device',
    'graphics-preset',
    'arrival-mic-mode',
    'arrival-mic-device',
    'arrival-speaker-device',
    'arrival-camera-device',
    'custom-status-emoji',
    'settings-home-landmark',
    'settings-caption-language',
    'voice-transcript-language',
    'status-auto-clear',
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

test('HUD_STYLE_FILES auto-discovers every src/*.css stylesheet including invite-share-modal.css', () => {
  const discoveredOnDisk = fs
    .readdirSync(new URL('../src/', import.meta.url))
    .filter((file) => file.endsWith('.css'))
    .map((file) => `src/${file}`)
    .sort();
  assert.deepEqual([...HUD_STYLE_FILES].sort(), discoveredOnDisk);
  assert.ok(
    HUD_STYLE_FILES.includes('src/invite-share-modal.css'),
    'expected src/invite-share-modal.css to be auto-discovered',
  );
  assert.equal(
    HUD_STYLE_FILES[0],
    'src/style.css',
    'expected src/style.css first so :root tokens lead the concatenated stylesheet',
  );
});

test('Invite Share modal controls reuse --input-border and --control-border with WCAG 2.2 SC 1.4.11 contrast', () => {
  const inputBorder = readRootToken('--input-border');
  const controlBorder = readRootToken('--control-border');
  assertOpaqueHex('--input-border', inputBorder);
  assertOpaqueHex('--control-border', controlBorder);

  const modalShell = compositeOver('#241c2cfa', '#120b1a');
  assert.equal(modalShell, '#241c2c', 'expected .invite-modal-shell to composite to #241c2c');

  for (const [label, bg] of [
    ['.invite-url-input fill (#140d1f)', '#140d1f'],
    ['.invite-modal-shell (#241c2c)', modalShell],
  ]) {
    const ratio = contrastRatio(inputBorder, bg);
    assert.ok(
      ratio >= 3,
      `expected --input-border (${inputBorder}) vs ${label} >= 3:1, got ${ratio.toFixed(2)}:1`,
    );
  }

  for (const [label, bg] of [
    ['.invite-scope-group fill (#140d1f)', '#140d1f'],
    ['.invite-modal-shell (#241c2c)', modalShell],
    ['.invite-action-btn fill (#281c38)', '#281c38'],
  ]) {
    const ratio = contrastRatio(controlBorder, bg);
    assert.ok(
      ratio >= 3,
      `expected --control-border (${controlBorder}) vs ${label} >= 3:1, got ${ratio.toFixed(2)}:1`,
    );
  }

  const expectedInviteRules = [
    {
      label: '.invite-scope-group',
      rule: /(?:^|\n)\.invite-scope-group\s*\{([^}]+)\}/,
      decl: /border:\s*1px solid var\(--control-border\)\s*;/,
    },
    {
      label: '.invite-scope-btn',
      rule: /(?:^|\n)\.invite-scope-btn\s*\{([^}]+)\}/,
      decl: /border:\s*1px solid var\(--control-border\)\s*;/,
    },
    {
      label: '.invite-url-input',
      rule: /(?:^|\n)\.invite-url-input\s*\{([^}]+)\}/,
      decl: /border:\s*1px solid var\(--input-border\)\s*;/,
    },
    {
      label: '.invite-action-btn',
      rule: /(?:^|\n)\.invite-action-btn\s*\{([^}]+)\}/,
      decl: /border:\s*1px solid var\(--control-border\)\s*;/,
    },
  ];
  for (const { label, rule, decl } of expectedInviteRules) {
    const match = styleCss.match(rule);
    assert.ok(match, `expected CSS rule for ${label} in src/invite-share-modal.css`);
    assert.match(match[1], decl, `expected ${label} to reference its shared border token`);
    assert.doesNotMatch(
      match[1],
      /border(?:-color)?:\s*[^;]*(?:transparent|#[0-9a-fA-F]{8})/,
      `expected ${label} not to use transparent or alpha-hex borders`,
    );
  }

  // Preserve compliant active, primary, and focus states (WCAG G195 / F78)
  const activeScopeRule = styleCss.match(/(?:^|\n)\.invite-scope-btn\.is-active\s*\{([^}]+)\}/);
  assert.ok(activeScopeRule, 'expected .invite-scope-btn.is-active rule');
  assert.match(activeScopeRule[1], /border-color:\s*#ffcf8f\s*;/);

  const primaryActionRule = styleCss.match(/(?:^|\n)\.invite-action-btn-primary\s*\{([^}]+)\}/);
  assert.ok(primaryActionRule, 'expected .invite-action-btn-primary rule');
  assert.match(primaryActionRule[1], /border-color:\s*#ffcf8f\s*;/);

  const urlFocusRule = styleCss.match(/(?:^|\n)\.invite-url-input:focus-visible\s*\{([^}]+)\}/);
  assert.ok(urlFocusRule, 'expected .invite-url-input:focus-visible rule');
  assert.match(urlFocusRule[1], /outline:\s*2px solid #ffcf87\s*;/);
});

test('Emote Picker popover and items reuse shared border tokens with WCAG 2.2 SC 1.4.11 contrast', () => {
  const controlBorder = readRootToken('--control-border');
  assertOpaqueHex('--control-border', controlBorder);

  const popoverRule = styleCss.match(/(?:^|\n)\.emote-picker-popover\s*\{([^}]+)\}/);
  assert.ok(popoverRule, 'expected .emote-picker-popover rule in src/style.css');
  assert.match(popoverRule[1], /border:\s*1px solid var\(--control-border\)\s*;/);

  const itemRule = styleCss.match(/(?:^|\n)\.emote-picker-item\s*\{([^}]+)\}/);
  assert.ok(itemRule, 'expected .emote-picker-item rule in src/style.css');
  assert.match(itemRule[1], /border:\s*1px solid var\(--control-border\)\s*;/);

  const itemHoverRule = styleCss.match(/(?:^|\n)\.emote-picker-item:hover\s*\{([^}]+)\}/);
  assert.ok(itemHoverRule, 'expected .emote-picker-item:hover rule in src/style.css');
  assert.doesNotMatch(
    itemHoverRule[1],
    /border(?:-color)?:\s*[^;]*#[0-9a-fA-F]{8}/,
    'expected .emote-picker-item:hover not to use an alpha-hex border',
  );
  const hoverTokenMatch = itemHoverRule[1].match(/border-color:\s*var\((--[a-z0-9-]+)\)\s*;/);
  assert.ok(
    hoverTokenMatch && (hoverTokenMatch[1] === '--gold' || hoverTokenMatch[1] === '--input-border'),
    'expected .emote-picker-item:hover to use var(--gold) or var(--input-border)',
  );
  const hoverBorderHex = readRootToken(hoverTokenMatch[1]);
  assertOpaqueHex(`.emote-picker-item:hover (${hoverTokenMatch[1]})`, hoverBorderHex);

  for (const [label, borderHex, bgHex] of [
    ['.emote-picker-popover vs #1c132b', controlBorder, '#1c132b'],
    ['.emote-picker-item vs #261b38', controlBorder, '#261b38'],
    ['.emote-picker-item vs #1c132b', controlBorder, '#1c132b'],
    ['.emote-picker-item:hover vs #36274d', hoverBorderHex, '#36274d'],
    ['.emote-picker-item:hover vs #1c132b', hoverBorderHex, '#1c132b'],
  ]) {
    const ratio = contrastRatio(borderHex, bgHex);
    assert.ok(
      ratio >= 3,
      `expected ${label} (${borderHex} vs ${bgHex}) >= 3:1, got ${ratio.toFixed(2)}:1`,
    );
  }

  // Preserve global :focus-visible outline on .emote-picker-item (WCAG G195 / F78)
  const itemFocusRule = styleCss.match(/(?:^|\n)\.emote-picker-item:focus-visible\s*\{([^}]+)\}/);
  assert.ok(itemFocusRule, 'expected .emote-picker-item:focus-visible rule in src/style.css');
  assert.doesNotMatch(
    itemFocusRule[1],
    /\boutline\s*:\s*(?:none|0)\b/,
    'expected .emote-picker-item:focus-visible not to suppress focus outline',
  );
});

const INTERACTIVE_CONTROL_SELECTOR_RE =
  /(?:^|[\s>+~,(])(?:button|input|select|textarea)\b|\.(?:[a-z0-9-]+-)?(?:btn|button|input|select|textarea|toggle|chip|tab|subtab|item|action|dismiss|close|switch|reset|apply|copy|cancel|mute|kick|block|reply|trigger|scope-group|picker-popover)\b/i;

const INTERACTIVE_STATE_SELECTOR_RE =
  /:(?:hover|focus|active|disabled)|\[(?:aria-|data-)|\.is-(?:active|selected|full|cancelling|undiscovered)/;

// Documented exceptions for pre-existing borderless icon/tab buttons and legacy alpha-hex controls.
// New interactive controls should use var(--control-border) or var(--input-border) instead of adding entries here.
const INTERACTIVE_BORDER_ALLOWLIST = new Map([
  ['src/district-map-modal.css::.map-follow-btn', 'legacy accent alpha-hex button border'],
  ['src/district-map-modal.css::.map-zoom-btn', 'desktop zoom cluster inherits outer group border'],
  [
    'src/district-map-modal.css::.map-zoom-reset',
    'desktop zoom cluster inherits outer group border',
  ],
  ['src/hud-meeting-reader.css::.meeting-slide-nav-btn', 'legacy teal alpha-hex nav button border'],
  [
    'src/meeting-whiteboard-tool.css::.meeting-board-export-btn',
    'legacy amber alpha-hex export button border',
  ],
  ['src/hud-meeting-reader.css::.meeting-timer-input', 'legacy teal alpha-hex input border'],
  ['src/hud-meeting-reader.css::.meeting-poll-input', 'legacy teal alpha-hex input border'],
  [
    'src/hud-meeting-reader.css::.meeting-notes-input, .meeting-notes-textarea',
    'legacy teal alpha-hex notes input border',
  ],
  ['src/hud-modal-chrome.css::.map-icon-btn', 'borderless modal close icon button on desktop'],
  ['src/hud-onboarding.css::.onboarding-dismiss-btn', 'borderless onboarding dismiss icon button'],
  [
    'src/hud-room-switcher.css::.hud-room-host-moderation > .hud-room-gather-btn',
    'legacy accent alpha-hex gather button border',
  ],
  ['src/visitor-controls.css::.roster-volume-reset', 'borderless icon reset button'],
  [
    'src/hud-popover-tabs.css::.settings-tab',
    'inactive tab inside bordered .settings-tabs container',
  ],
  ['src/hud-shell.css::.chat-tab', 'inactive tab inside bordered chat tab header'],
  ['src/chat-rich-ui.css::.chat-react-btn', 'borderless emoji reaction icon button'],
  ['src/chat-rich-ui.css::.chat-edit-input', 'legacy violet alpha-hex inline edit input'],
  ['src/hud-shell.css::.chat-scope-btn', 'inactive scope tab inside bordered .chat-scope-pills'],
  ['src/offline-chat-outbox.css::.chat-outbox-btn', 'legacy accent alpha-hex outbox retry button'],
  [
    'src/chat-emoji-popover.css::#chat-form .chat-emoji-item',
    'legacy borderless chat emoji button',
  ],
  [
    'src/hud-toasts.css::.event-toast-action-secondary',
    'legacy accent alpha-hex toast secondary action',
  ],
  ['src/hud-toasts.css::.event-toast-dismiss', 'legacy accent alpha-hex toast dismiss button'],
  ['src/style.css::.entry-switch', 'forced-colors border placeholder for toggle switch'],
]);

function extractCssRules(css) {
  const stripped = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const rules = [];
  let i = 0;

  function parseBlock() {
    let buf = '';
    while (i < stripped.length) {
      const ch = stripped[i++];
      if (ch === '{') {
        const header = buf.trim();
        buf = '';
        if (header.startsWith('@media') || header.startsWith('@supports')) {
          parseBlock();
        } else if (header.startsWith('@')) {
          let depth = 1;
          while (i < stripped.length && depth > 0) {
            if (stripped[i] === '{') depth++;
            else if (stripped[i] === '}') depth--;
            i++;
          }
        } else {
          let body = '';
          let depth = 1;
          while (i < stripped.length && depth > 0) {
            const c = stripped[i++];
            if (c === '{') depth++;
            else if (c === '}') depth--;
            if (depth > 0) body += c;
          }
          rules.push({ selector: header.replace(/\s+/g, ' '), body });
        }
      } else if (ch === '}') {
        return;
      } else {
        buf += ch;
      }
    }
  }

  parseBlock();
  return rules;
}

function findDisallowedInteractiveBorders(entries, allowlist) {
  const violations = [];
  for (const { file, css } of entries) {
    for (const { selector, body } of extractCssRules(css)) {
      if (!INTERACTIVE_CONTROL_SELECTOR_RE.test(selector)) continue;
      if (/::/.test(selector) || /\s(?:kbd|svg|span)$/.test(selector)) continue;
      if (/-badge\b|-field\b/.test(selector)) continue;
      if (selector === '.chat-reply-target' || selector === '.event-toast.has-action') continue;
      if (INTERACTIVE_STATE_SELECTOR_RE.test(selector)) continue;

      const key = `${file}::${selector}`;
      if (allowlist.has(key)) continue;

      const declarations = [...body.matchAll(/(?:^|;)\s*(border(?:-color)?)\s*:\s*([^;]+)/g)];
      for (const [, prop, rawVal] of declarations) {
        const val = rawVal.trim();
        if (/var\(--/.test(val) || /^(?:0|none)$/.test(val)) continue;
        if (/\btransparent\b/i.test(val)) {
          violations.push(`${key} uses transparent border (${prop}: ${val})`);
        } else if (/#[0-9a-fA-F]{8}\b|rgba\(/i.test(val)) {
          violations.push(`${key} uses alpha border (${prop}: ${val})`);
        } else {
          const hex = val.match(/#[0-9a-fA-F]{6}\b/)?.[0];
          if (hex && contrastRatio(hex, '#281c38') < 3) {
            violations.push(
              `${key} uses low-contrast hardcoded hex border (${prop}: ${val}, ${contrastRatio(hex, '#281c38').toFixed(2)}:1 vs #281c38)`,
            );
          }
        }
      }
    }
  }
  return violations;
}

test('static CSS guardrail rejects unallowlisted low-contrast, alpha-hex, or transparent interactive borders across all src/*.css files', () => {
  const violations = findDisallowedInteractiveBorders(styleEntries, INTERACTIVE_BORDER_ALLOWLIST);
  assert.deepEqual(
    violations,
    [],
    `Found disallowed interactive control borders:\n${violations.join('\n')}`,
  );

  // Ensure none of the fixed Invite Share modal or Emote Picker rules are hidden in the allowlist
  for (const key of [
    'src/invite-share-modal.css::.invite-scope-group',
    'src/invite-share-modal.css::.invite-scope-btn',
    'src/invite-share-modal.css::.invite-url-input',
    'src/invite-share-modal.css::.invite-action-btn',
    'src/style.css::.emote-picker-popover',
    'src/style.css::.emote-picker-item',
  ]) {
    assert.equal(
      INTERACTIVE_BORDER_ALLOWLIST.has(key),
      false,
      `expected fixed selector ${key} not to be allowlisted`,
    );
  }

  // Self-test: synthetic regressions must be caught while shared tokens pass
  const syntheticViolations = findDisallowedInteractiveBorders(
    [
      {
        file: 'src/synthetic.css',
        css: `
          .bad-hex-btn { border: 1px solid #6b5844; }
          .bad-alpha-btn { border: 1px solid #f6ba7059; }
          .bad-transparent-btn { border: 1px solid transparent; }
          .good-token-btn { border: 1px solid var(--control-border); }
          .good-input { border: 1px solid var(--input-border); }
        `,
      },
    ],
    new Map(),
  );
  assert.equal(syntheticViolations.length, 3, 'expected all 3 synthetic regressions to be flagged');
  assert.match(syntheticViolations[0], /\.bad-hex-btn.*low-contrast/);
  assert.match(syntheticViolations[1], /\.bad-alpha-btn.*alpha border/);
  assert.match(syntheticViolations[2], /\.bad-transparent-btn.*transparent border/);
});

test('whiteboard stage border uses opaque --meeting-stage-border token with WCAG 2.2 SC 1.4.11 contrast', () => {
  const stageBorder = readRootToken('--meeting-stage-border');
  assertOpaqueHex('--meeting-stage-border', stageBorder);

  const meetingReaderEntry = styleEntries.find(
    (entry) => entry.file === 'src/hud-meeting-reader.css',
  );
  assert.ok(meetingReaderEntry, 'expected src/hud-meeting-reader.css entry');
  const meetingReaderCss = meetingReaderEntry.css;

  const readerRule = meetingReaderCss.match(/(?:^|\n)\.meeting-slide-reader\s*\{([^}]+)\}/);
  assert.ok(readerRule, 'expected .meeting-slide-reader rule in src/hud-meeting-reader.css');
  const readerBg = readerRule[1].match(/background:\s*(#[0-9a-fA-F]{6,8})/)?.[1];
  assert.ok(readerBg, 'expected background hex on .meeting-slide-reader');

  const whiteboardCssEntry = styleEntries.find(
    (entry) => entry.file === 'src/meeting-whiteboard-tool.css',
  );
  assert.ok(whiteboardCssEntry, 'expected src/meeting-whiteboard-tool.css entry');
  const stageRule = whiteboardCssEntry.css.match(/(?:^|\n)\.meeting-board-stage\s*\{([^}]+)\}/);
  assert.ok(stageRule, 'expected .meeting-board-stage rule in src/meeting-whiteboard-tool.css');
  const stageBg = stageRule[1].match(/background-color:\s*(#[0-9a-fA-F]{6})/)?.[1];
  assert.equal(stageBg?.toLowerCase(), '#0a0c21', 'expected .meeting-board-stage fill #0a0c21');

  assert.match(
    stageRule[1],
    /border:\s*1px solid var\(--meeting-stage-border\)\s*;/,
    'expected .meeting-board-stage to use border: 1px solid var(--meeting-stage-border)',
  );
  assert.doesNotMatch(
    stageRule[1],
    /border(?:-color)?:\s*[^;]*#[0-9a-fA-F]{8}/,
    'expected .meeting-board-stage not to use an alpha-hex border',
  );

  // WCAG 2.2 SC 1.4.11 Non-text Contrast (>= 3:1 against interior, exterior, and worst-case white backdrop)
  const surfaces = [
    { label: '.meeting-board-stage fill (#0a0c21)', hex: '#0a0c21' },
    { label: '.meeting-slide-reader base (#111324)', hex: '#111324' },
    {
      label: '.meeting-slide-reader (#111324f0) composited over #ffffff',
      hex: compositeOver(readerBg, '#ffffff'),
    },
  ];
  for (const { label, hex } of surfaces) {
    const ratio = contrastRatio(stageBorder, hex);
    assert.ok(
      ratio >= 3,
      `expected --meeting-stage-border (${stageBorder}) vs ${label} (${hex}) >= 3:1, got ${ratio.toFixed(2)}:1`,
    );
  }

  // High-contrast preference override sets #44e2cd on .meeting-board-stage
  const moreContrastRule = whiteboardCssEntry.css.match(
    /@media\s*\(prefers-contrast:\s*more\)\s*\{\s*\.meeting-board-stage\s*\{([^}]+)\}\s*\}/,
  );
  assert.ok(
    moreContrastRule,
    'expected @media (prefers-contrast: more) rule for .meeting-board-stage in src/meeting-whiteboard-tool.css',
  );
  const highContrastBorder = moreContrastRule[1].match(
    /border-color:\s*(#[0-9a-fA-F]{6})\s*;/,
  )?.[1];
  assert.equal(
    highContrastBorder?.toLowerCase(),
    '#44e2cd',
    'expected prefers-contrast: more .meeting-board-stage border-color #44e2cd',
  );
  for (const bg of ['#0a0c21', '#111324']) {
    const ratio = contrastRatio(highContrastBorder, bg);
    assert.ok(
      ratio >= 11,
      `expected prefers-contrast: more border (${highContrastBorder}) vs ${bg} >= 11:1, got ${ratio.toFixed(2)}:1`,
    );
  }
});
