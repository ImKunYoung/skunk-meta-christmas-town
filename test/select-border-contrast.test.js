import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';

const indexHtml = ['../index.html', '../src/district-map-modal.js', '../src/controls-help-modal.js']
  .map((rel) => fs.readFileSync(new URL(rel, import.meta.url), 'utf8'))
  .join('\n');
const styleCss = [
  '../src/style.css',
  '../src/district-map-modal.css',
  '../src/controls-help-modal.css',
  '../src/photo-mode.css',
]
  .map((rel) => fs.readFileSync(new URL(rel, import.meta.url), 'utf8'))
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
  assert.equal(selectTags.length, 8, 'expected all eight <select> elements in index.html');

  const coveredIds = new Set([
    'mic-mode',
    'mic-device',
    'speaker-device',
    'graphics-preset',
    'arrival-mic-mode',
    'arrival-mic-device',
    'arrival-speaker-device',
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
