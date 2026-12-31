import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';

const styleCss = fs.readFileSync(new URL('../src/style.css', import.meta.url), 'utf8');
const hudShellCss = fs.readFileSync(new URL('../src/hud-shell.css', import.meta.url), 'utf8');
const chatReplyPinCss = fs.readFileSync(
  new URL('../src/chat-reply-pin.css', import.meta.url),
  'utf8',
);
const roomJs = fs.readFileSync(new URL('../server/room.js', import.meta.url), 'utf8');

function hexToRgba(hex) {
  const clean = hex.replace('#', '');
  const r = Number.parseInt(clean.slice(0, 2), 16);
  const g = Number.parseInt(clean.slice(2, 4), 16);
  const b = Number.parseInt(clean.slice(4, 6), 16);
  const a = clean.length === 8 ? Number.parseInt(clean.slice(6, 8), 16) / 255 : 1;
  return [r, g, b, a];
}

function rgbToHex(r, g, b) {
  return `#${[r, g, b].map((c) => Math.round(c).toString(16).padStart(2, '0')).join('')}`;
}

function compositeOver(fgHex, bgHex) {
  const [fr, fg, fb, fa] = hexToRgba(fgHex);
  const [br, bg, bb] = hexToRgba(bgHex);
  return rgbToHex(fr * fa + br * (1 - fa), fg * fa + bg * (1 - fa), fb * fa + bb * (1 - fa));
}

function mixSrgb(fgHex, fgPercent, otherHex) {
  const [r1, g1, b1] = hexToRgba(fgHex);
  const [r2, g2, b2] = hexToRgba(otherHex);
  const w = fgPercent / 100;
  return rgbToHex(r1 * w + r2 * (1 - w), g1 * w + g2 * (1 - w), b1 * w + b2 * (1 - w));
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
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

function readAvatarPalette() {
  const match = roomJs.match(/const COLORS = \[([^\]]+)\]/);
  assert.ok(match, 'expected COLORS palette in server/room.js');
  const colors = [...match[1].matchAll(/#[0-9a-fA-F]{6}/g)].map((m) => m[0].toLowerCase());
  assert.equal(colors.length, 6, `expected 6 avatar colors, found ${colors.length}`);
  return colors;
}

test('global [aria-busy="true"] dimming excludes live regions while preserving busy control feedback', () => {
  assert.doesNotMatch(
    styleCss,
    /(?:^|\n)\[aria-busy="true"\]\s*\{/,
    'global unscoped [aria-busy="true"] rule would dim #chat-log during silent updates',
  );
  const busyRule = styleCss.match(
    /(?:^|\n)\[aria-busy="true"\]:not\(\[aria-live\]\):not\(\[role="log"\]\):not\(\[role="status"\]\):not\(\[role="alert"\]\)\s*\{([^}]+)\}/,
  );
  assert.ok(
    busyRule,
    'expected [aria-busy="true"] rule in src/style.css scoped away from live regions',
  );
  assert.match(busyRule[1], /cursor:\s*progress\s*;/);
  assert.match(busyRule[1], /opacity:\s*0\.78\s*;/);
});

test('shared --chat-author-color and --chat-pinned-hover-bg tokens are defined and reused across chat surfaces', () => {
  const rootMatch = styleCss.match(/:root\s*\{([^}]+)\}/);
  assert.ok(rootMatch, 'expected :root rule in src/style.css');
  const pinnedHoverMatch = rootMatch[1].match(/--chat-pinned-hover-bg:\s*(#[0-9a-fA-F]{6})\s*;/);
  assert.ok(pinnedHoverMatch, 'expected --chat-pinned-hover-bg opaque hex token in :root');
  assert.equal(pinnedHoverMatch[1].toLowerCase(), '#2a1d42');

  const supportsBlock = styleCss.match(
    /@supports\s*\(color:\s*color-mix\(in srgb,\s*#ffffff 20%,\s*#000000\)\)\s*\{([\s\S]*?)\n\}/,
  );
  assert.ok(
    supportsBlock,
    'expected @supports guard for --chat-author-color color-mix() in src/style.css',
  );
  assert.match(supportsBlock[1], /#chat-log strong/);
  assert.match(supportsBlock[1], /\.chat-author-btn/);
  assert.match(supportsBlock[1], /\.chat-pinned-item-author/);
  assert.match(
    supportsBlock[1],
    /--chat-author-color:\s*color-mix\(in srgb,\s*var\(--avatar-color,\s*#ffda9e\)\s*80%,\s*#ffffff\)\s*;/,
  );

  const authorBtnRule = hudShellCss.match(/(?:^|\n)\.chat-author-btn\s*\{([^}]+)\}/);
  assert.ok(authorBtnRule, 'expected .chat-author-btn rule in src/hud-shell.css');
  assert.match(
    authorBtnRule[1],
    /color:\s*var\(--chat-author-color,\s*var\(--avatar-color,\s*#ffda9e\)\)\s*;/,
  );

  const chatStrongRule = hudShellCss.match(/(?:^|\n)#chat-log strong\s*\{([^}]+)\}/);
  assert.ok(chatStrongRule, 'expected #chat-log strong rule in src/hud-shell.css');
  assert.match(
    chatStrongRule[1],
    /color:\s*var\(--chat-author-color,\s*var\(--avatar-color,\s*#ffda9e\)\)\s*;/,
  );

  const pinnedAuthorRule = chatReplyPinCss.match(/(?:^|\n)\.chat-pinned-item-author\s*\{([^}]+)\}/);
  assert.ok(pinnedAuthorRule, 'expected .chat-pinned-item-author rule in src/chat-reply-pin.css');
  assert.match(
    pinnedAuthorRule[1],
    /color:\s*var\(--chat-author-color,\s*var\(--avatar-color,\s*#ffda9e\)\)\s*;/,
  );

  const pinnedHoverRule = chatReplyPinCss.match(
    /(?:^|\n)\.chat-pinned-item-jump:hover,\s*\n\.chat-pinned-item-jump:focus-visible\s*\{([^}]+)\}/,
  );
  assert.ok(
    pinnedHoverRule,
    'expected .chat-pinned-item-jump:hover/:focus-visible rule in src/chat-reply-pin.css',
  );
  assert.match(
    pinnedHoverRule[1],
    /background:\s*var\(--chat-pinned-hover-bg(?:,\s*#2a1d42)?\)\s*;/,
  );
});

test('all six avatar colors meet WCAG 2.2 SC 1.4.3 (>= 4.5:1) via --chat-author-color across all chat backgrounds', () => {
  const colors = readAvatarPalette();
  const rootMatch = styleCss.match(/:root\s*\{([^}]+)\}/);
  const pinnedHoverBg = rootMatch[1].match(/--chat-pinned-hover-bg:\s*(#[0-9a-fA-F]{6})/)[1];

  const dmBgMatch = hudShellCss.match(
    /#chat-log li\.chat-dm\s*\{[^}]*background:\s*(#[0-9a-fA-F]{8})/,
  );
  const nearbyBgMatch = hudShellCss.match(
    /#chat-log li\.chat-nearby\s*\{[^}]*background:\s*(#[0-9a-fA-F]{8})/,
  );
  const jumpBgMatch = chatReplyPinCss.match(
    /#chat-log li\.is-jump-highlight\s*\{[^}]*background:\s*(#[0-9a-fA-F]{8})/,
  );
  const pinnedDefaultBgMatch = chatReplyPinCss.match(
    /\.chat-pinned-item-jump\s*\{[^}]*background:\s*(#[0-9a-fA-F]{6})/,
  );
  assert.ok(dmBgMatch && nearbyBgMatch && jumpBgMatch && pinnedDefaultBgMatch);

  const roomBg = '#1c132b';
  const surfaces = {
    room: roomBg,
    dm: compositeOver(dmBgMatch[1], roomBg),
    nearby: compositeOver(nearbyBgMatch[1], roomBg),
    jumpHighlight: compositeOver(jumpBgMatch[1], roomBg),
    pinnedDefault: pinnedDefaultBgMatch[1],
    pinnedHover: pinnedHoverBg,
  };

  for (const [surfaceName, bgHex] of Object.entries(surfaces)) {
    for (const color of colors) {
      const lifted = mixSrgb(color, 80, '#ffffff');
      const ratio = contrastRatio(lifted, bgHex);
      assert.ok(
        ratio >= 4.5,
        `expected lifted ${color} (${lifted}) on ${surfaceName} (${bgHex}) >= 4.5:1, got ${ratio.toFixed(2)}:1`,
      );
    }
  }

  // Fallback browsers without color-mix() must still meet >= 4.5:1 on room, DM, nearby, and pinned hover/focus
  for (const surfaceName of ['room', 'dm', 'nearby', 'pinnedDefault', 'pinnedHover']) {
    const bgHex = surfaces[surfaceName];
    for (const color of colors) {
      const ratio = contrastRatio(color, bgHex);
      assert.ok(
        ratio >= 4.5,
        `expected raw fallback ${color} on ${surfaceName} (${bgHex}) >= 4.5:1, got ${ratio.toFixed(2)}:1`,
      );
    }
  }
});
