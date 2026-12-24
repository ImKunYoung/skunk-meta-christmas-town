import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

const html =
  fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8') +
  fs.readFileSync(new URL('../src/district-map-modal.js', import.meta.url), 'utf8');
const styleCss =
  fs.readFileSync(new URL('../src/style.css', import.meta.url), 'utf8') +
  '\n' +
  fs.readFileSync(new URL('../src/district-map-modal.css', import.meta.url), 'utf8') +
  '\n' +
  fs.readFileSync(new URL('../src/photo-mode.css', import.meta.url), 'utf8');

test('src/style.css defines shared reflow primitives and removes absolute positioning from .arrival-controls', () => {
  for (const primitive of ['.reflow-header', '.reflow-row', '.reflow-btn', '.reflow-pill']) {
    assert.ok(
      styleCss.includes(`${primitive} {`),
      `Expected shared primitive ${primitive} in src/style.css`,
    );
  }

  const arrivalControlsRule = styleCss.match(/\.arrival-controls\s*\{([^}]*)\}/);
  assert.ok(arrivalControlsRule, 'Expected .arrival-controls rule in src/style.css');
  assert.doesNotMatch(
    arrivalControlsRule[1],
    /position:\s*absolute/,
    '.arrival-controls must use normal flow instead of position: absolute',
  );

  const mobile650Block = styleCss.match(/@media \(max-width: 650px\)\s*\{([\s\S]*?)\n\}/);
  assert.ok(mobile650Block, 'Expected @media (max-width: 650px) block in src/style.css');
  assert.doesNotMatch(
    mobile650Block[1],
    /\.arrival-controls\s*\{/,
    'Mobile 650px block must not reposition .arrival-controls with top/right offsets',
  );
});

test('src/style.css allows text wrapping and flexible height on Photo Mode, Settings, Chat, Emotes, and District Map controls', () => {
  const photoBtnRule = styleCss.match(/\.photo-btn\s*\{([^}]*)\}/);
  assert.ok(photoBtnRule, 'Expected .photo-btn rule in src/style.css');
  assert.match(photoBtnRule[1], /white-space:\s*normal/);
  assert.match(photoBtnRule[1], /overflow-wrap:\s*break-word/);
  assert.match(photoBtnRule[1], /min-height:\s*44px/);

  const settingsActionBtnRule = styleCss.match(/\.settings-actions > button\s*\{([^}]*)\}/);
  assert.ok(settingsActionBtnRule, 'Expected .settings-actions > button rule in src/style.css');
  assert.match(settingsActionBtnRule[1], /white-space:\s*normal/);
  assert.match(settingsActionBtnRule[1], /overflow-wrap:\s*break-word/);

  const chatUnreadRule = styleCss.match(/\.chat-unread\s*\{([^}]*)\}/);
  assert.ok(chatUnreadRule, 'Expected .chat-unread rule in src/style.css');
  assert.match(chatUnreadRule[1], /min-height:\s*19px/);
  assert.match(chatUnreadRule[1], /height:\s*auto/);

  const emoteBtnRule = styleCss.match(/\.emote-btn\s*\{([^}]*)\}/);
  assert.ok(emoteBtnRule, 'Expected .emote-btn rule in src/style.css');
  assert.match(emoteBtnRule[1], /min-height:\s*32px/);
  assert.match(emoteBtnRule[1], /height:\s*auto/);

  const journalFilterRowRule = styleCss.match(/\.journal-filter-row\s*\{([^}]*)\}/);
  assert.ok(journalFilterRowRule, 'Expected .journal-filter-row rule in src/style.css');
  assert.match(journalFilterRowRule[1], /flex-wrap:\s*wrap/);
});

test('index.html applies shared reflow classes while preserving all required element IDs', () => {
  for (const id of [
    'arrival-controls',
    'motion-toggle',
    'arrival-locale-toggle',
    'photo-bar',
    'photo-view-toggle',
    'chat-unread',
  ]) {
    assert.ok(html.includes(`id="${id}"`), `Expected index.html to preserve id="${id}"`);
  }

  assert.match(html, /id="arrival-controls"[^>]*class="[^"]*\breflow-header\b/);
  assert.match(html, /id="motion-toggle"[^>]*class="[^"]*\breflow-btn\b/);
  assert.match(html, /id="arrival-locale-toggle"[^>]*class="[^"]*\breflow-btn\b/);
  assert.match(html, /id="photo-view-toggle"[^>]*class="[^"]*\breflow-btn\b/);
  assert.match(html, /id="chat-unread"[^>]*class="[^"]*\breflow-pill\b/);
  assert.match(html, /class="[^"]*\bmap-detail-actions\b[^"]*\breflow-row\b/);
  assert.match(html, /class="[^"]*\bjournal-filter-row\b[^"]*\breflow-row\b/);
});
