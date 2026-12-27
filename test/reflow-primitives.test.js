import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

import { readAllHudMarkup, readAllHudStyles } from './helpers/hud-markup.js';

const html =
  fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8') +
  readAllHudMarkup() +
  fs.readFileSync(new URL('../src/district-map-modal.js', import.meta.url), 'utf8');
const styleCss =
  fs.readFileSync(new URL('../src/style.css', import.meta.url), 'utf8') +
  '\n' +
  readAllHudStyles() +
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

test('src/style.css and src/district-map-modal.css allow multi-line wrapping on wayfinding, minimap, and journal labels', () => {
  const wayfindingPillRule = styleCss.match(/\.wayfinding-pill\s*\{([^}]*)\}/);
  assert.ok(wayfindingPillRule, 'Expected .wayfinding-pill rule in src/style.css');
  assert.match(wayfindingPillRule[1], /height:\s*auto/);
  assert.doesNotMatch(wayfindingPillRule[1], /border-radius:\s*999px/);

  const wayfindingTextRule = styleCss.match(/\.wayfinding-text\s*\{([^}]*)\}/);
  assert.ok(wayfindingTextRule, 'Expected .wayfinding-text rule in src/style.css');
  assert.match(wayfindingTextRule[1], /white-space:\s*normal/);
  assert.match(wayfindingTextRule[1], /overflow-wrap:\s*break-word/);
  assert.doesNotMatch(wayfindingTextRule[1], /white-space:\s*nowrap/);
  assert.doesNotMatch(wayfindingTextRule[1], /text-overflow:\s*ellipsis/);

  const wayfindingBtnRule = styleCss.match(/\.wayfinding-btn\s*\{([^}]*)\}/);
  assert.ok(wayfindingBtnRule, 'Expected .wayfinding-btn rule in src/style.css');
  assert.doesNotMatch(wayfindingBtnRule[1], /white-space:\s*nowrap/);

  const routeNameRule = styleCss.match(/#route-name\s*\{([^}]*)\}/);
  assert.ok(routeNameRule, 'Expected #route-name rule in src/style.css');
  assert.match(routeNameRule[1], /white-space:\s*normal/);
  assert.match(routeNameRule[1], /overflow-wrap:\s*break-word/);
  assert.match(routeNameRule[1], /height:\s*auto/);
  assert.match(routeNameRule[1], /line-height:\s*1\.25/);
  assert.doesNotMatch(routeNameRule[1], /white-space:\s*nowrap/);
  assert.doesNotMatch(routeNameRule[1], /text-overflow:\s*ellipsis/);

  const routeWaypointRule = styleCss.match(/\.route-waypoint\s*\{([^}]*)\}/);
  assert.ok(routeWaypointRule, 'Expected .route-waypoint rule in src/style.css');
  assert.match(routeWaypointRule[1], /white-space:\s*normal/);
  assert.match(routeWaypointRule[1], /overflow-wrap:\s*break-word/);
  assert.match(routeWaypointRule[1], /height:\s*auto/);
  assert.match(routeWaypointRule[1], /line-height:\s*1\.25/);
  assert.doesNotMatch(routeWaypointRule[1], /white-space:\s*nowrap/);
  assert.doesNotMatch(routeWaypointRule[1], /text-overflow:\s*ellipsis/);

  const journalItemBtnRule = styleCss.match(
    /\.journal-item-btn,\s*\.visitor-card-btn\s*\{([^}]*)\}/,
  );
  assert.ok(journalItemBtnRule, 'Expected .journal-item-btn rule in src/district-map-modal.css');
  assert.match(journalItemBtnRule[1], /height:\s*auto/);
  assert.match(journalItemBtnRule[1], /min-width:\s*0/);

  const journalItemTitleRule = styleCss.match(/\.journal-item-title\s*\{([^}]*)\}/);
  assert.ok(
    journalItemTitleRule,
    'Expected .journal-item-title rule in src/district-map-modal.css',
  );
  assert.match(journalItemTitleRule[1], /white-space:\s*normal/);
  assert.match(journalItemTitleRule[1], /overflow-wrap:\s*break-word/);
  assert.match(journalItemTitleRule[1], /line-height:\s*1\.3/);
  assert.doesNotMatch(journalItemTitleRule[1], /white-space:\s*nowrap/);
  assert.doesNotMatch(journalItemTitleRule[1], /text-overflow:\s*ellipsis/);

  assert.match(
    styleCss,
    /html\[lang="ko"\]\s+\.wayfinding-text\s*\{[^}]*word-break:\s*keep-all/,
    'Expected Korean word-break: keep-all on .wayfinding-text',
  );
  assert.match(
    styleCss,
    /html\[lang="ko"\]\s+#route-name,\s*html\[lang="ko"\]\s+\.route-waypoint\s*\{[^}]*word-break:\s*keep-all/,
    'Expected Korean word-break: keep-all on #route-name and .route-waypoint',
  );
  assert.match(
    styleCss,
    /html\[lang="ko"\]\s+\.journal-item-title\s*\{[^}]*word-break:\s*keep-all/,
    'Expected Korean word-break: keep-all on .journal-item-title',
  );
});

test('index.html applies shared reflow classes while preserving all required element IDs', () => {
  for (const id of [
    'arrival-controls',
    'motion-toggle',
    'arrival-locale-toggle',
    'photo-bar',
    'photo-view-toggle',
    'chat-unread',
    'wayfinding-pill',
    'wayfinding-text',
    'wayfinding-jump',
    'wayfinding-action',
    'route-name',
    'route-waypoint',
  ]) {
    assert.ok(html.includes(`id="${id}"`), `Expected index.html to preserve id="${id}"`);
  }

  assert.match(html, /id="arrival-controls"[^>]*class="[^"]*\breflow-header\b/);
  assert.match(html, /id="motion-toggle"[^>]*class="[^"]*\breflow-btn\b/);
  assert.match(html, /id="arrival-locale-toggle"[^>]*class="[^"]*\breflow-btn\b/);
  assert.match(html, /id="photo-view-toggle"[^>]*class="[^"]*\breflow-btn\b/);
  assert.match(html, /id="chat-unread"[^>]*class="[^"]*\breflow-pill\b/);
  assert.match(html, /id="wayfinding-pill"[^>]*class="[^"]*\breflow-row\b/);
  assert.match(html, /id="wayfinding-jump"[^>]*class="[^"]*\breflow-btn\b/);
  assert.match(html, /id="wayfinding-action"[^>]*class="[^"]*\breflow-btn\b/);
  assert.match(html, /class="[^"]*\bmap-detail-actions\b[^"]*\breflow-row\b/);
  assert.match(html, /class="[^"]*\bjournal-filter-row\b[^"]*\breflow-row\b/);
});

test('src/hud-shell.css constrains .nav-pad to the viewport, floats it on short viewports, and preserves coarse-pointer docking', () => {
  const hudShellCss = fs.readFileSync(
    new URL('../src/hud-nav-controls.css', import.meta.url),
    'utf8',
  );

  const baseNavPadRule = hudShellCss.match(/\n\.nav-pad\s*\{([^}]*)\}/);
  assert.ok(baseNavPadRule, 'Expected base .nav-pad rule in src/hud-shell.css');
  assert.match(baseNavPadRule[1], /box-sizing:\s*border-box/);
  assert.match(baseNavPadRule[1], /max-height:\s*100%/);
  assert.match(baseNavPadRule[1], /max-width:\s*calc\(100vw - 20px\)/);
  assert.match(baseNavPadRule[1], /overflow-x:\s*hidden/);
  assert.match(baseNavPadRule[1], /overflow-y:\s*auto/);
  assert.match(baseNavPadRule[1], /overscroll-behavior:\s*contain/);
  assert.match(baseNavPadRule[1], /scroll-padding-block:\s*8px/);
  assert.match(baseNavPadRule[1], /touch-action:\s*pan-y/);

  const navBtnRule = hudShellCss.match(/\n\.nav-btn\s*\{([^}]*)\}/);
  assert.ok(navBtnRule, 'Expected .nav-btn rule in src/hud-shell.css');
  assert.match(navBtnRule[1], /touch-action:\s*none/);

  const shortHeightIdx = hudShellCss.indexOf('@media (max-height: 660px)');
  const coarseIdx = hudShellCss.indexOf('@media (pointer: coarse)');
  assert.ok(
    shortHeightIdx !== -1,
    'Expected @media (max-height: 660px) block in src/hud-shell.css',
  );
  assert.ok(coarseIdx !== -1, 'Expected @media (pointer: coarse) block in src/hud-shell.css');
  assert.ok(
    shortHeightIdx < coarseIdx,
    '@media (max-height: 660px) must appear before @media (pointer: coarse)',
  );

  const shortHeightBlock = hudShellCss.slice(shortHeightIdx, coarseIdx);
  const shortNavPadRule = shortHeightBlock.match(/\.nav-pad\s*\{([^}]*)\}/);
  assert.ok(shortNavPadRule, 'Expected .nav-pad rule inside @media (max-height: 660px)');
  assert.match(shortNavPadRule[1], /position:\s*fixed/);
  assert.match(shortNavPadRule[1], /right:\s*max\(10px,\s*env\(safe-area-inset-right\)\)/);
  assert.match(shortNavPadRule[1], /bottom:\s*max\(10px,\s*env\(safe-area-inset-bottom\)\)/);
  assert.match(shortNavPadRule[1], /z-index:\s*6/);
  assert.match(shortNavPadRule[1], /max-height:\s*calc\(100vh - 20px\)/);
  assert.match(shortNavPadRule[1], /max-width:\s*calc\(100vw - 20px\)/);
  assert.match(
    shortHeightBlock,
    /@supports\s*\(height:\s*100dvh\)\s*\{[\s\S]*?\.nav-pad\s*\{[^}]*max-height:\s*calc\(100dvh - 20px\)/,
  );

  const coarseBlock = hudShellCss.slice(coarseIdx);
  const coarseNavPadRule = coarseBlock.match(/\n {2}\.nav-pad\s*\{([^}]*)\}/);
  assert.ok(coarseNavPadRule, 'Expected .nav-pad rule inside @media (pointer: coarse)');
  assert.match(coarseNavPadRule[1], /position:\s*static/);
  assert.match(coarseNavPadRule[1], /inset:\s*auto/);
  assert.match(coarseNavPadRule[1], /grid-row:\s*5/);
  assert.match(coarseNavPadRule[1], /z-index:\s*3/);
});

test('room switcher popover grids constrain column tracks and wrap custom form rows for 320px reflow', () => {
  const hudShellCss = fs.readFileSync(
    new URL('../src/hud-room-switcher.css', import.meta.url),
    'utf8',
  );
  const baseStyleCss = fs.readFileSync(new URL('../src/style.css', import.meta.url), 'utf8');

  for (const selector of [
    '.hud-room-popover',
    '.room-presence-tabpanel',
    '.hud-room-passcode-prompt',
    '.hud-room-host-controls',
    '.room-custom-privacy',
  ]) {
    const escaped = selector.replace('.', '\\.');
    const rule = hudShellCss.match(new RegExp(`${escaped}\\s*\\{([^}]*)\\}`));
    assert.ok(rule, `Expected ${selector} rule in src/hud-shell.css`);
    assert.match(
      rule[1],
      /grid-template-columns:\s*minmax\(0,\s*1fr\)/,
      `${selector} must constrain grid tracks with minmax(0, 1fr)`,
    );
    assert.match(rule[1], /min-width:\s*0/, `${selector} must allow shrinking with min-width: 0`);
  }

  const popoverHeadRule = hudShellCss.match(/\.hud-room-popover-head\s*\{([^}]*)\}/);
  assert.ok(popoverHeadRule, 'Expected .hud-room-popover-head rule in src/hud-shell.css');
  assert.match(popoverHeadRule[1], /min-width:\s*0/);
  assert.match(popoverHeadRule[1], /flex-wrap:\s*wrap/);

  const secondaryBtnRule = hudShellCss.match(/\.hud-room-secondary-btn\s*\{([^}]*)\}/);
  assert.ok(secondaryBtnRule, 'Expected .hud-room-secondary-btn rule in src/hud-shell.css');
  assert.match(secondaryBtnRule[1], /max-width:\s*100%/);

  assert.match(
    hudShellCss,
    /html\[lang="ko"\]\s+\.hud-room-status,\s*html\[lang="ko"\]\s+\.hud-room-note\s*\{[^}]*word-break:\s*keep-all[^}]*overflow-wrap:\s*break-word/,
    'Expected Korean room status and note rules to combine word-break: keep-all with overflow-wrap: break-word',
  );

  for (const selector of ['.room-switcher-body', '.room-custom-group']) {
    const escaped = selector.replace('.', '\\.');
    const rule = baseStyleCss.match(new RegExp(`${escaped}\\s*\\{([^}]*)\\}`));
    assert.ok(rule, `Expected ${selector} rule in src/style.css`);
    assert.match(
      rule[1],
      /grid-template-columns:\s*minmax\(0,\s*1fr\)/,
      `${selector} must constrain grid tracks with minmax(0, 1fr)`,
    );
    assert.match(rule[1], /min-width:\s*0/, `${selector} must allow shrinking with min-width: 0`);
  }

  const customRowRule = baseStyleCss.match(/\.room-custom-row\s*\{([^}]*)\}/);
  assert.ok(customRowRule, 'Expected .room-custom-row rule in src/style.css');
  assert.match(customRowRule[1], /flex-wrap:\s*wrap/);
  assert.match(customRowRule[1], /min-width:\s*0/);
  assert.match(customRowRule[1], /max-width:\s*100%/);

  const customRowInputRule = baseStyleCss.match(/\.room-custom-row input\s*\{([^}]*)\}/);
  assert.ok(customRowInputRule, 'Expected .room-custom-row input rule in src/style.css');
  assert.match(customRowInputRule[1], /flex:\s*1 1 10rem/);
  assert.match(customRowInputRule[1], /min-width:\s*0/);
  assert.match(customRowInputRule[1], /max-width:\s*100%/);

  const customApplyRule = baseStyleCss.match(/\.room-custom-apply\s*\{([^}]*)\}/);
  assert.ok(customApplyRule, 'Expected .room-custom-apply rule in src/style.css');
  assert.match(customApplyRule[1], /max-width:\s*100%/);
});
