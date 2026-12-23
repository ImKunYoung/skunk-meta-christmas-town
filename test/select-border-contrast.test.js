import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';

const indexHtml = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const styleCss = fs.readFileSync(new URL('../src/style.css', import.meta.url), 'utf8');

function hexToRgb(hex) {
  const clean = hex.replace('#', '');
  return [
    Number.parseInt(clean.slice(0, 2), 16),
    Number.parseInt(clean.slice(2, 4), 16),
    Number.parseInt(clean.slice(4, 6), 16),
  ];
}

function relativeLuminance(hex) {
  const [r, g, b] = hexToRgb(hex).map((v) => {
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
      ratio >= 3,
      `expected :focus-visible (${outlineColorMatch[1]}) vs ${bg} >= 3:1, got ${ratio.toFixed(2)}:1`,
    );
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
