import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { syncToggleButton } from '../src/audio-check-ui.js';
import { MESSAGES, t } from '../src/i18n.js';

const indexHtml = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const mainSrc = fs.readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
const styleCss = fs.readFileSync(new URL('../src/style.css', import.meta.url), 'utf8');

test('arrival screen places #join-form ahead of #room-panel and collapsible #arrival-audio-check drawer', () => {
  const copyIdx = indexHtml.indexOf('id="entry-copy"');
  const inviteIdx = indexHtml.indexOf('id="invite-preview"');
  const joinIdx = indexHtml.indexOf('id="join-form"');
  const roomIdx = indexHtml.indexOf('id="room-panel"');
  const audioIdx = indexHtml.indexOf('id="arrival-audio-check"');

  assert.ok(inviteIdx > 0, 'expected #invite-preview in index.html');
  assert.ok(copyIdx > inviteIdx, '#entry-copy must appear after #invite-preview');
  assert.ok(joinIdx > copyIdx, '#join-form must appear after #entry-copy');
  assert.ok(roomIdx > joinIdx, '#room-panel must appear after #join-form');
  assert.ok(audioIdx > roomIdx, '#arrival-audio-check must appear after #room-panel');

  const drawerMatch = indexHtml.match(
    /<details id="arrival-audio-check"[^>]*>([\s\S]*?)<\/details>/,
  );
  assert.ok(drawerMatch, 'expected <details id="arrival-audio-check"> in index.html');
  const drawerHtml = drawerMatch[0];

  // Collapsed by default (no open attribute)
  assert.doesNotMatch(
    drawerHtml.match(/<details[^>]*>/)[0],
    /\bopen\b/,
    '#arrival-audio-check must be collapsed by default',
  );

  // Summary exposes visible title and badge without overriding aria-label
  const summaryMatch = drawerHtml.match(/<summary\b[^>]*>([\s\S]*?)<\/summary>/);
  assert.ok(summaryMatch, 'expected <summary> inside #arrival-audio-check');
  assert.doesNotMatch(summaryMatch[0].match(/<summary\b[^>]*>/)[0], /\baria-label=/);
  assert.match(summaryMatch[0], /data-i18n="arrival\.audioCheck"/);
  assert.match(summaryMatch[0], /id="arrival-mic-state-badge"/);

  // Controls inside drawer body
  assert.match(drawerHtml, /id="arrival-mic-device"/);
  assert.match(drawerHtml, /id="arrival-mic-test-toggle"/);
  assert.match(
    drawerHtml,
    /id="arrival-mic-level-meter"[^>]*role="meter"[^>]*aria-valuemin="0"[^>]*aria-valuemax="100"/,
  );
  for (const id of [
    'arrival-mic-test-status',
    'arrival-mic-recovery-note',
    'arrival-speaker-status',
  ]) {
    const tagMatch = drawerHtml.match(new RegExp(`<p\\b[^>]*\\bid="${id}"[^>]*>`));
    assert.ok(tagMatch, `expected <p id="${id}"> inside #arrival-audio-check`);
    assert.match(tagMatch[0], /\bhidden\b/, `#${id} must remain hidden when idle`);
    assert.doesNotMatch(
      tagMatch[0],
      /\brole="(status|alert)"/,
      `#${id} must not declare an inline live-region role`,
    );
    assert.doesNotMatch(
      tagMatch[0],
      /\baria-live=/,
      `#${id} must route announcements through the shared announcer instead of inline aria-live`,
    );
  }
  assert.match(drawerHtml, /id="arrival-mic-mode"/);
  assert.match(
    drawerHtml,
    /id="arrival-join-muted"[^>]*role="switch"[^>]*aria-checked="true"[^>]*aria-labelledby="arrival-join-muted-label"/,
  );
  assert.match(drawerHtml, /id="arrival-speaker-device"/);
  assert.match(drawerHtml, /id="arrival-speaker-test"/);
  assert.match(drawerHtml, /id="arrival-speaker-unsupported"/);
});

test('arrival audio check EN and KO i18n keys exist and match expectations', () => {
  const keys = [
    'arrival.audioCheck',
    'arrival.joinMuted',
    'arrival.joinMutedBadge',
    'arrival.micOnBadge',
    'arrival.testMic',
  ];
  for (const key of keys) {
    assert.ok(MESSAGES.en[key], `missing EN key ${key}`);
    assert.ok(MESSAGES.ko[key], `missing KO key ${key}`);
  }
});

test('src/main.js lazily initializes voice on drawer toggle, stops loopback on collapse/join, and src/hud-session.js applies joinMuted after welcome', () => {
  const hudSrc = fs.readFileSync(new URL('../src/hud-session.js', import.meta.url), 'utf8');
  assert.match(mainSrc, /joinMuted:\s*'coco\.joinMuted'/);
  assert.match(mainSrc, /function ensurePrejoinVoice\(\)/);
  assert.match(
    mainSrc,
    /arrivalAudioCheck\?\.addEventListener\('toggle',\s*\(\)\s*=>\s*\{[\s\S]*?ensurePrejoinVoice\(\)[\s\S]*?voice\?\.testing[\s\S]*?voice\.stopTest\(\)/,
  );

  const submitMatch = mainSrc.match(
    /get\('join-form'\)\.addEventListener\('submit',\s*async\s*\(event\)\s*=>\s*\{[\s\S]*?\n\}\);/,
  );
  assert.ok(submitMatch, 'expected #join-form submit handler in src/main.js');
  assert.match(
    submitMatch[0],
    /if \(voice\?\.testing\)\s*\{\s*voice\.stopTest\(\);/,
    '#join-form submit must stop any active loopback test before connecting',
  );

  assert.match(
    hudSrc,
    /const joinMicAction = resolveJoinMicAction\(\{[\s\S]*?savedJoinMuted[\s\S]*?if \(joinMicAction\.action === 'prompt-away'\)[\s\S]*?else if \(joinMicAction\.action === 'unmute'\)\s*\{\s*requestMicToggle\(\);/,
    'handleWelcome must guard Away joins and start live capture when visitor chose to join unmuted',
  );
  assert.match(
    hudSrc,
    /if \(arrivalAudioCheck\)\s*\{\s*arrivalAudioCheck\.open = false;/,
    'returnToLanding must collapse #arrival-audio-check',
  );
});

test('src/style.css preserves .entry 29.125rem max width and caps .entry-audio-body height with scroll', () => {
  assert.match(styleCss, /\.entry\s*\{\s*width:\s*min\(100%,\s*29\.125rem\)/);
  const bodyBlock = styleCss.match(/\.entry-audio-body\s*\{[^}]*\}/);
  assert.ok(bodyBlock, 'expected .entry-audio-body rule in src/style.css');
  assert.match(bodyBlock[0], /max-height:/);
  assert.match(bodyBlock[0], /overflow-y:\s*auto/);
});

test('arrival screen compacts mobile layout at <=420px width or <=640px height without CSS order reordering', () => {
  const controlsMatch = indexHtml.match(/<div id="arrival-controls"[^>]*>([\s\S]*?)<\/div>/);
  assert.ok(controlsMatch, 'expected #arrival-controls in index.html');
  const motionIdx = controlsMatch[1].indexOf('id="motion-toggle"');
  const localeIdx = controlsMatch[1].indexOf('id="arrival-locale-toggle"');
  assert.ok(motionIdx > 0, 'expected #motion-toggle inside #arrival-controls');
  assert.ok(
    localeIdx > motionIdx,
    'expected #arrival-locale-toggle after #motion-toggle inside #arrival-controls',
  );

  const hudSrc = fs.readFileSync(new URL('../src/hud-session.js', import.meta.url), 'utf8');
  assert.match(
    hudSrc,
    /arrivalControls\.prepend\(motionButton\)/,
    'returnToLanding must prepend #motion-toggle into #arrival-controls to preserve order',
  );

  const mobileArrivalMatch = styleCss.match(
    /@media \(max-width: 420px\), \(max-height: 640px\)\s*\{([\s\S]*?)\n\}/,
  );
  assert.ok(mobileArrivalMatch, 'expected @media (max-width: 420px), (max-height: 640px) block');
  assert.match(mobileArrivalMatch[1], /\.entry-seal\s*\{\s*display:\s*none;\s*\}/);
  assert.match(
    mobileArrivalMatch[1],
    /html\[lang="ko"\]\s+#entry-title[\s\S]*word-break:\s*keep-all/,
  );
  assert.doesNotMatch(
    mobileArrivalMatch[1],
    /\border\s*:/,
    'must not use CSS order reordering on Arrival',
  );
});

test('renderMicTestUI keeps #arrival-mic-test-toggle label static via syncToggleButton across active and inactive states', () => {
  const mediaCheckSrc = fs.readFileSync(
    new URL('../src/arrival-media-check.js', import.meta.url),
    'utf8',
  );
  const fnMatch = mediaCheckSrc.match(
    /function renderMicTestUI\(\{ announce = true \} = \{\}\)\s*\{([\s\S]*?)\n {2}\}/,
  );
  assert.ok(fnMatch, 'expected renderMicTestUI in src/arrival-media-check.js');
  const body = fnMatch[1];

  assert.match(body, /syncToggleButton\(\s*arrivalMicTestToggle,/);
  assert.match(body, /label:\s*t\('arrival\.testMic'\)/);
  assert.doesNotMatch(
    body,
    /arrival\.stopTest/,
    'renderMicTestUI must not swap #arrival-mic-test-toggle label to arrival.stopTest while toggling aria-pressed',
  );

  for (const locale of ['en', 'ko']) {
    const attrs = new Map();
    const labelEl = { textContent: '' };
    const button = {
      dataset: {},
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
    const expectedLabel = t('arrival.testMic', null, locale);

    syncToggleButton(button, {
      pressed: false,
      state: 'off',
      label: expectedLabel,
      labelEl,
      ariaLabel: null,
      describedBy: null,
    });
    assert.equal(button.getAttribute('aria-pressed'), 'false');
    assert.equal(button.dataset.state, 'off');
    assert.equal(labelEl.textContent, expectedLabel);
    assert.equal(button.title, expectedLabel);
    assert.equal(button.getAttribute('aria-label'), null);
    assert.equal(button.getAttribute('aria-describedby'), null);

    syncToggleButton(button, {
      pressed: true,
      state: 'on',
      label: expectedLabel,
      labelEl,
      ariaLabel: null,
      describedBy: 'arrival-mic-test-status',
    });
    assert.equal(button.getAttribute('aria-pressed'), 'true');
    assert.equal(button.dataset.state, 'on');
    assert.equal(labelEl.textContent, expectedLabel);
    assert.equal(button.title, expectedLabel);
    assert.equal(button.getAttribute('aria-label'), null);
    assert.equal(button.getAttribute('aria-describedby'), 'arrival-mic-test-status');
  }
});
