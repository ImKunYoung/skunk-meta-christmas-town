import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { MESSAGES } from '../src/i18n.js';
import {
  applyVoiceDataset,
  createVoiceIcon,
  createVoiceIconGroup,
  SVG_NS,
  syncVoiceBadgeA11y,
} from '../src/voice-badge.js';

function makeMockElement(tag = 'span') {
  const attrs = new Map();
  const children = [];
  return {
    tagName: tag,
    dataset: {},
    children,
    setAttribute(name, value) {
      attrs.set(name, String(value));
    },
    getAttribute(name) {
      return attrs.has(name) ? attrs.get(name) : null;
    },
    removeAttribute(name) {
      attrs.delete(name);
    },
    hasAttribute(name) {
      return attrs.has(name);
    },
    append(...nodes) {
      children.push(...nodes);
    },
  };
}

function makeMockDoc() {
  return {
    createElementNS(ns, tag) {
      const el = makeMockElement(tag);
      el.namespaceURI = ns;
      return el;
    },
  };
}

test('createVoiceIcon and createVoiceIconGroup build aria-hidden SVG icons including #icon-mic-muted', () => {
  const doc = makeMockDoc();
  const icons = createVoiceIconGroup(doc);
  assert.equal(icons.length, 3);

  const expected = [
    ['icon-mic', 'voice-icon voice-icon-mic'],
    ['icon-speaking', 'voice-icon voice-icon-speaking'],
    ['icon-mic-muted', 'voice-icon voice-icon-muted'],
  ];

  icons.forEach((svg, idx) => {
    const [symbolId, className] = expected[idx];
    assert.equal(svg.namespaceURI, SVG_NS);
    assert.equal(svg.tagName, 'svg');
    assert.equal(svg.getAttribute('viewBox'), '0 0 24 24');
    assert.equal(svg.getAttribute('aria-hidden'), 'true');
    assert.equal(svg.getAttribute('class'), className);
    assert.equal(svg.children.length, 1);
    assert.equal(svg.children[0].tagName, 'use');
    assert.equal(svg.children[0].getAttribute('href'), `#${symbolId}`);
  });

  const muteBtnIcon = createVoiceIcon('icon-mic-muted', 'roster-mute-icon', doc);
  assert.equal(muteBtnIcon.getAttribute('aria-hidden'), 'true');
  assert.equal(muteBtnIcon.getAttribute('class'), 'roster-mute-icon');
  assert.equal(muteBtnIcon.children[0].getAttribute('href'), '#icon-mic-muted');
});

test('applyVoiceDataset normalizes voice flags and suppresses speaking when muted or mic is off', () => {
  const el = makeMockElement('li');

  const idle = applyVoiceDataset(el, {});
  assert.deepEqual(idle, { mic: false, speaking: false, muted: false });
  assert.deepEqual(el.dataset, { mic: 'false', muted: 'false', speaking: 'false' });

  const speaking = applyVoiceDataset(el, { mic: true, speaking: true, muted: false });
  assert.deepEqual(speaking, { mic: true, speaking: true, muted: false });
  assert.deepEqual(el.dataset, { mic: 'true', muted: 'false', speaking: 'true' });

  const mutedWhileSpeaking = applyVoiceDataset(el, { mic: true, speaking: true, muted: true });
  assert.deepEqual(mutedWhileSpeaking, { mic: true, speaking: false, muted: true });
  assert.deepEqual(el.dataset, { mic: 'true', muted: 'true', speaking: 'false' });
});

test('syncVoiceBadgeA11y exposes role="img" with localized label when active and hides when idle', () => {
  const badge = makeMockElement('span');

  for (const locale of ['en', 'ko']) {
    const labels = {
      mutedLabel: MESSAGES[locale]['voice.mutedLocally'],
      speakingLabel: MESSAGES[locale]['voice.speaking'],
      micOnLabel: MESSAGES[locale]['voice.micOn'],
    };

    syncVoiceBadgeA11y(badge, { mic: false, speaking: false, muted: false }, labels);
    assert.equal(badge.getAttribute('aria-hidden'), 'true');
    assert.equal(badge.hasAttribute('role'), false);
    assert.equal(badge.hasAttribute('aria-label'), false);

    syncVoiceBadgeA11y(badge, { mic: true, speaking: false, muted: false }, labels);
    assert.equal(badge.hasAttribute('aria-hidden'), false);
    assert.equal(badge.getAttribute('role'), 'img');
    assert.equal(badge.getAttribute('aria-label'), labels.micOnLabel);

    syncVoiceBadgeA11y(badge, { mic: true, speaking: true, muted: false }, labels);
    assert.equal(badge.hasAttribute('aria-hidden'), false);
    assert.equal(badge.getAttribute('role'), 'img');
    assert.equal(badge.getAttribute('aria-label'), labels.speakingLabel);

    syncVoiceBadgeA11y(badge, { mic: true, speaking: false, muted: true }, labels);
    assert.equal(badge.hasAttribute('aria-hidden'), false);
    assert.equal(badge.getAttribute('role'), 'img');
    assert.equal(badge.getAttribute('aria-label'), labels.mutedLabel);

    syncVoiceBadgeA11y(badge, { mic: false, speaking: false, muted: false }, labels);
    assert.equal(badge.getAttribute('aria-hidden'), 'true');
    assert.equal(badge.hasAttribute('role'), false);
    assert.equal(badge.hasAttribute('aria-label'), false);
  }
});

test('HTML sprite, CSS rules, and shared imports keep roster and nameplate voice indicators in sync', () => {
  const html =
    readFileSync(new URL('../index.html', import.meta.url), 'utf8') +
    readFileSync(new URL('../src/hud-shell.js', import.meta.url), 'utf8');
  const css =
    readFileSync(new URL('../src/style.css', import.meta.url), 'utf8') +
    '\n' +
    readFileSync(new URL('../src/hud-shell.css', import.meta.url), 'utf8');
  const hudJs = readFileSync(new URL('../src/hud-session.js', import.meta.url), 'utf8');
  const characterJs = readFileSync(new URL('../src/character.js', import.meta.url), 'utf8');

  assert.match(html, /<symbol id="icon-mic-muted" viewBox="0 0 24 24">/);
  assert.match(
    css,
    /\.avatar-name\[data-muted="true"\] \.voice-icon-muted\s*\{[^}]*display:\s*block/,
  );
  assert.match(css, /#roster li\[data-muted="true"\] \.voice-icon-muted\s*\{[^}]*display:\s*block/);
  assert.match(css, /\.roster-action\s*\{[^}]*min-width:\s*24px;[^}]*min-height:\s*24px;/);
  assert.match(
    css,
    /@media \(pointer: coarse\)[\s\S]*?\.roster-action\s*\{[^}]*min-height:\s*(?:44px|var\(--touch-min\));/,
  );

  assert.match(hudJs, /from '\.\/voice-badge\.js'/);
  assert.match(characterJs, /from '\.\/voice-badge\.js'/);
  assert.doesNotMatch(hudJs, /function voiceBadgeIcon\(/);
  assert.doesNotMatch(characterJs, /function voiceIcon\(/);

  const speakingRule = css.match(/\.avatar-name\[data-speaking="true"\]\s*\{([^}]*)\}/);
  assert.ok(speakingRule, 'expected .avatar-name[data-speaking="true"] rule in src/style.css');
  assert.match(speakingRule[1], /border-color:\s*#45dfa4\s*;/);
  assert.match(speakingRule[1], /box-shadow:\s*0 2px 10px #110d22b8\s*;/);
  assert.doesNotMatch(speakingRule[1], /\banimation\s*:/);

  const speakingAfterRule = css.match(/\.avatar-name\[data-speaking="true"\]::after\s*\{([^}]*)\}/);
  assert.ok(
    speakingAfterRule,
    'expected .avatar-name[data-speaking="true"]::after rule in src/style.css',
  );
  assert.match(speakingAfterRule[1], /content:\s*['"]['"]\s*;/);
  assert.match(speakingAfterRule[1], /position:\s*absolute\s*;/);
  assert.match(speakingAfterRule[1], /inset:\s*0\s*;/);
  assert.match(speakingAfterRule[1], /border-radius:\s*inherit\s*;/);
  assert.match(speakingAfterRule[1], /pointer-events:\s*none\s*;/);
  assert.match(speakingAfterRule[1], /box-shadow:\s*0 0 14px 2px #45dfa459\s*;/);
  assert.match(speakingAfterRule[1], /will-change:\s*opacity\s*;/);
  assert.match(
    speakingAfterRule[1],
    /animation:\s*speaking-pulse\s+1\.8s\s+infinite\s+ease-in-out/,
  );

  const speakingKeyframes = css.match(/@keyframes speaking-pulse\s*\{([\s\S]*?)\n\}/);
  assert.ok(speakingKeyframes, 'expected @keyframes speaking-pulse in src/style.css');
  assert.match(speakingKeyframes[1], /0%,\s*100%\s*\{\s*opacity:\s*0;\s*\}/);
  assert.match(speakingKeyframes[1], /50%\s*\{\s*opacity:\s*1;\s*\}/);
  assert.doesNotMatch(speakingKeyframes[1], /box-shadow/);

  assert.match(
    css,
    /html\[data-motion="paused"\] \.avatar-name\[data-speaking="true"\]::after\s*\{[^}]*animation:\s*none;[^}]*opacity:\s*0\.6;/,
  );
  assert.match(
    css,
    /@media \(prefers-reduced-motion: reduce\)[\s\S]*?\.avatar-name\[data-speaking="true"\]::after\s*\{[^}]*animation:\s*none;[^}]*opacity:\s*0\.6;/,
  );
});

test('syncVoiceBadgeA11y performs zero attribute writes on repeated identical calls and updates cleanly on state or locale changes', () => {
  const base = makeMockElement('span');
  let attrWrites = 0;
  const badge = {
    ...base,
    setAttribute(name, value) {
      attrWrites += 1;
      base.setAttribute(name, value);
    },
    removeAttribute(name) {
      attrWrites += 1;
      base.removeAttribute(name);
    },
  };

  const enLabels = {
    mutedLabel: MESSAGES.en['voice.mutedLocally'],
    speakingLabel: MESSAGES.en['voice.speaking'],
    micOnLabel: MESSAGES.en['voice.micOn'],
  };
  const koLabels = {
    mutedLabel: MESSAGES.ko['voice.mutedLocally'],
    speakingLabel: MESSAGES.ko['voice.speaking'],
    micOnLabel: MESSAGES.ko['voice.micOn'],
  };

  // Initial idle sync writes attributes once; repeating idle writes 0 times.
  syncVoiceBadgeA11y(badge, { mic: false, speaking: false, muted: false }, enLabels);
  assert.equal(badge.getAttribute('aria-hidden'), 'true');
  assert.ok(attrWrites > 0);
  attrWrites = 0;
  syncVoiceBadgeA11y(badge, { mic: false, speaking: false, muted: false }, enLabels);
  assert.equal(attrWrites, 0);

  // Transition idle -> micOn writes role/aria-label/remove aria-hidden; repeating writes 0 times.
  syncVoiceBadgeA11y(badge, { mic: true, speaking: false, muted: false }, enLabels);
  assert.equal(badge.getAttribute('role'), 'img');
  assert.equal(badge.getAttribute('aria-label'), enLabels.micOnLabel);
  assert.equal(badge.hasAttribute('aria-hidden'), false);
  assert.equal(attrWrites, 3);
  attrWrites = 0;
  syncVoiceBadgeA11y(badge, { mic: true, speaking: false, muted: false }, enLabels);
  assert.equal(attrWrites, 0);

  // Active -> active transition (micOn -> speaking) only updates aria-label (1 write).
  syncVoiceBadgeA11y(badge, { mic: true, speaking: true, muted: false }, enLabels);
  assert.equal(attrWrites, 1);
  assert.equal(badge.getAttribute('aria-label'), enLabels.speakingLabel);
  attrWrites = 0;
  syncVoiceBadgeA11y(badge, { mic: true, speaking: true, muted: false }, enLabels);
  assert.equal(attrWrites, 0);

  // Locale change while speaking updates aria-label cleanly (1 write); repeat is 0 writes.
  syncVoiceBadgeA11y(badge, { mic: true, speaking: true, muted: false }, koLabels);
  assert.equal(attrWrites, 1);
  assert.equal(badge.getAttribute('aria-label'), koLabels.speakingLabel);
  attrWrites = 0;
  syncVoiceBadgeA11y(badge, { mic: true, speaking: true, muted: false }, koLabels);
  assert.equal(attrWrites, 0);

  // Transition active -> idle clears role/aria-label and sets aria-hidden="true".
  syncVoiceBadgeA11y(badge, { mic: false, speaking: false, muted: false }, koLabels);
  assert.equal(attrWrites, 3);
  assert.equal(badge.getAttribute('aria-hidden'), 'true');
  assert.equal(badge.hasAttribute('role'), false);
  assert.equal(badge.hasAttribute('aria-label'), false);
  attrWrites = 0;
  syncVoiceBadgeA11y(badge, { mic: false, speaking: false, muted: false }, koLabels);
  assert.equal(attrWrites, 0);
});
