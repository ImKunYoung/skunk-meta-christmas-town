import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

const styleCss =
  fs.readFileSync(new URL('../src/style.css', import.meta.url), 'utf8') +
  '\n' +
  fs.readFileSync(new URL('../src/hud-shell.css', import.meta.url), 'utf8');
const hudSessionJs = fs.readFileSync(new URL('../src/hud-session.js', import.meta.url), 'utf8');

function extractNarrowCoarse420Block(css) {
  const match = css.match(
    /@media\s*\(pointer:\s*coarse\)\s*and\s*\(max-width:\s*420px\)\s*\{([\s\S]*?)\n\}/,
  );
  return match ? match[1] : '';
}

test('setChatOpen syncs data-chat-open state attribute on #hud', () => {
  const fnMatch = hudSessionJs.match(/function setChatOpen\(open\)\s*\{([\s\S]*?)\n {2}\}/);
  assert.ok(fnMatch, 'expected setChatOpen(open) in src/hud-session.js');
  assert.match(
    fnMatch[1],
    /hud\.dataset\.chatOpen\s*=\s*String\(/,
    'expected setChatOpen to set hud.dataset.chatOpen',
  );
});

test('src/style.css renders expanded chat as a full-width bottom-sheet drawer on <= 420px coarse viewports', () => {
  const block = extractNarrowCoarse420Block(styleCss);
  assert.ok(block.length > 0, 'expected @media (pointer: coarse) and (max-width: 420px) block');

  // Hides route-card, emote-bar, and touch-controls when chat is open
  assert.match(block, /#hud\[data-chat-open="true"\]\s+#route-card/);
  assert.match(block, /#hud\[data-chat-open="true"\]\s+#emote-bar/);
  assert.match(block, /#hud\[data-chat-open="true"\]\s+\.touch-controls/);

  // Full-width bottom-sheet drawer spanning all columns
  assert.match(
    block,
    /#hud\[data-chat-open="true"\]\s+\.side-panels\s*\{[^}]*grid-column:\s*1\s*\/\s*-1/,
  );
  assert.match(block, /#hud\[data-chat-open="true"\]\s+\.chat\s*\{[^}]*width:\s*100%/);

  // Single-row segmented scope toggle with 44px touch target
  assert.match(block, /#hud\[data-chat-open="true"\]\s+\.chat-scope\s*\{[^}]*flex-wrap:\s*nowrap/);
  assert.match(
    block,
    /#hud\[data-chat-open="true"\]\s+\.chat-scope-btn\s*\{[^}]*min-height:\s*var\(--touch-min\)/,
  );

  // Flexible chat input alongside 44x44px form buttons and contained emoji popover
  assert.match(block, /#hud\[data-chat-open="true"\]\s+#chat-input\s*\{[^}]*flex:\s*1\s+1\s+auto/);
  assert.match(
    block,
    /#hud\[data-chat-open="true"\]\s+#chat-form\s*>\s*button\s*\{[^}]*min-width:\s*var\(--touch-min\)/,
  );
  assert.match(
    block,
    /#hud\[data-chat-open="true"\]\s+\.chat-emoji-popover\s*\{[^}]*max-width:\s*100%/,
  );

  // Collapsed state: single-row emote bar and height-capped side-panels in both joystick and pad modes
  assert.match(block, /\.emote-bar\s*\{[^}]*flex-wrap:\s*nowrap/);
  assert.match(block, /\.side-panels\s*\{[^}]*max-height:\s*max\(44px,\s*calc\(100dvh\s*-/);
  assert.match(
    block,
    /#hud\[data-touch-mode="pad"\]\s+\.side-panels\s*\{[^}]*max-height:\s*max\(44px,\s*calc\(100dvh\s*-/,
  );
});
