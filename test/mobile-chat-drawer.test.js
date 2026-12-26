import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { syncToggleButton } from '../src/audio-check-ui.js';
import { t } from '../src/i18n.js';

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

test('compact coarse viewports hide #route-card when Tap Pad is active while preserving taller phone rules', () => {
  const compactHeightMatch = styleCss.match(
    /@media\s*\(pointer:\s*coarse\)\s*and\s*\(max-height:\s*680px\)\s*\{([\s\S]*?)\n\}/,
  );
  assert.ok(
    compactHeightMatch,
    'expected @media (pointer: coarse) and (max-height: 680px) block in HUD CSS',
  );
  assert.match(
    compactHeightMatch[1],
    /#hud\[data-touch-mode="pad"\]\s+#route-card\s*\{[^}]*display:\s*none/,
    'expected #route-card to be hidden when data-touch-mode="pad" on compact touch heights',
  );
});

test('setChatOpen releases joystick and closes nav-pad without stealing focus on coarse/compact viewports', () => {
  const fnMatch = hudSessionJs.match(/function setChatOpen\(open\)\s*\{([\s\S]*?)\n {2}\}/);
  assert.ok(fnMatch, 'expected setChatOpen(open) in src/hud-session.js');
  assert.match(
    fnMatch[1],
    /if\s*\(coarsePointer\.matches\s*\|\|\s*window\.innerHeight\s*<\s*920\)\s*\{[\s\S]*?releaseStick\(\);[\s\S]*?overlayManager\.close\('nav-pad',\s*\{\s*reason:\s*'programmatic',\s*restoreFocus:\s*false\s*\}\);/,
    'expected setChatOpen(true) to call releaseStick() and close nav-pad programmatically without restoring focus',
  );
});

test('touch mode toggle keeps static localized touch.modeTapPad label in both states', () => {
  const enHud = fs.readFileSync(new URL('../src/i18n-en-hud.js', import.meta.url), 'utf8');
  const koHud = fs.readFileSync(new URL('../src/i18n-ko-hud.js', import.meta.url), 'utf8');
  assert.match(enHud, /'touch\.modeTapPad':\s*'Tap pad'/);
  assert.match(koHud, /'touch\.modeTapPad':\s*'탭 패드'/);
  assert.match(enHud, /'touch\.modeJoystick':\s*'Joystick'/);
  assert.match(koHud, /'touch\.modeJoystick':\s*'조이스틱'/);

  const fnMatch = hudSessionJs.match(/function updateTouchModeButton\(\)\s*\{([\s\S]*?)\n {2}\}/);
  assert.ok(fnMatch, 'expected updateTouchModeButton() in src/hud-session.js');
  assert.match(
    fnMatch[1],
    /label:\s*t\('touch\.modeTapPad'\)/,
    "expected updateTouchModeButton to always pass label: t('touch.modeTapPad')",
  );
  assert.doesNotMatch(
    fnMatch[1],
    /touch\.modeJoystick/,
    'updateTouchModeButton must not swap label to touch.modeJoystick while toggling aria-pressed',
  );

  for (const locale of ['en', 'ko']) {
    const expectedLabel = t('touch.modeTapPad', null, locale);
    const attrs = new Map([['aria-label', 'stale']]);
    const button = {
      dataset: {},
      textContent: '',
      title: '',
      setAttribute(name, value) {
        attrs.set(name, String(value));
      },
      getAttribute(name) {
        return attrs.has(name) ? attrs.get(name) : null;
      },
      removeAttribute(name) {
        attrs.delete(name);
      },
    };

    for (const usingPad of [false, true]) {
      syncToggleButton(button, {
        pressed: usingPad,
        state: usingPad ? 'on' : 'off',
        label: expectedLabel,
        ariaLabel: null,
      });

      assert.equal(button.getAttribute('aria-pressed'), String(usingPad));
      assert.equal(button.dataset.state, usingPad ? 'on' : 'off');
      assert.equal(button.textContent, expectedLabel);
      assert.equal(button.title, expectedLabel);
      assert.equal(button.getAttribute('aria-label'), null);
    }
  }
});
