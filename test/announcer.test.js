import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { announceMicTestStatus, announceSpeakerStatus, createAnnouncer } from '../src/announcer.js';
import { readAllHudMarkup } from './helpers/hud-markup.js';

function createFrameQueue() {
  let nextId = 1;
  const frames = new Map();
  return {
    scheduleFrame(fn) {
      const id = nextId++;
      frames.set(id, fn);
      return id;
    },
    cancelFrame(id) {
      frames.delete(id);
    },
    pendingCount() {
      return frames.size;
    },
    flushAll() {
      const batch = [...frames.entries()];
      frames.clear();
      for (const [, fn] of batch) fn();
    },
  };
}

test('announcer clears target node immediately and writes text on the next animation frame', () => {
  const politeEl = { textContent: 'Old status' };
  const assertiveEl = { textContent: 'Old alert' };
  const frames = createFrameQueue();
  const announcer = createAnnouncer({
    politeEl,
    assertiveEl,
    scheduleFrame: frames.scheduleFrame,
    cancelFrame: frames.cancelFrame,
  });

  assert.equal(announcer.announcePolite('  Wave  '), true);
  assert.equal(politeEl.textContent, '');
  assert.equal(frames.pendingCount(), 1);

  frames.flushAll();
  assert.equal(politeEl.textContent, 'Wave');

  assert.equal(announcer.announceAssertive('Connection lost'), true);
  assert.equal(assertiveEl.textContent, '');
  frames.flushAll();
  assert.equal(assertiveEl.textContent, 'Connection lost');
});

test('announcer forces re-announcement when identical text repeats', () => {
  const politeEl = { textContent: '' };
  const frames = createFrameQueue();
  const announcer = createAnnouncer({
    politeEl,
    scheduleFrame: frames.scheduleFrame,
    cancelFrame: frames.cancelFrame,
  });

  assert.equal(announcer.announcePolite('👋 Wave'), true);
  frames.flushAll();
  assert.equal(politeEl.textContent, '👋 Wave');

  // Repeating identical text clears the node synchronously before re-writing next frame
  assert.equal(announcer.announcePolite('👋 Wave'), true);
  assert.equal(politeEl.textContent, '');
  assert.equal(frames.pendingCount(), 1);

  frames.flushAll();
  assert.equal(politeEl.textContent, '👋 Wave');
});

test('announcer supports dedupeKey, throttleMs, forceRepeat, and resetKey for frequent ETA updates', () => {
  const politeEl = { textContent: '' };
  const frames = createFrameQueue();
  let clock = 1000;
  const announcer = createAnnouncer({
    politeEl,
    scheduleFrame: frames.scheduleFrame,
    cancelFrame: frames.cancelFrame,
    now: () => clock,
  });

  // First ETA announces immediately
  assert.equal(
    announcer.announcePolite('Estación Central · Next trolley in 12s', {
      dedupeKey: 'transit-eta',
      throttleMs: 5000,
    }),
    true,
  );
  frames.flushAll();
  assert.equal(politeEl.textContent, 'Estación Central · Next trolley in 12s');

  // Identical text with same dedupeKey is suppressed even after throttle window
  clock += 6000;
  assert.equal(
    announcer.announcePolite('Estación Central · Next trolley in 12s', {
      dedupeKey: 'transit-eta',
      throttleMs: 5000,
    }),
    false,
  );

  // New text within throttle window is suppressed
  clock = 2000;
  assert.equal(
    announcer.announcePolite('Estación Central · Next trolley in 11s', {
      dedupeKey: 'transit-eta',
      throttleMs: 5000,
    }),
    false,
  );

  // New text after throttle window announces
  clock = 6500;
  assert.equal(
    announcer.announcePolite('Estación Central · Next trolley in 7s', {
      dedupeKey: 'transit-eta',
      throttleMs: 5000,
    }),
    true,
  );
  frames.flushAll();
  assert.equal(politeEl.textContent, 'Estación Central · Next trolley in 7s');

  // forceRepeat bypasses dedupeKey and throttle
  assert.equal(
    announcer.announcePolite('Estación Central · Next trolley in 7s', {
      dedupeKey: 'transit-eta',
      throttleMs: 5000,
      forceRepeat: true,
    }),
    true,
  );
  frames.flushAll();
  assert.equal(politeEl.textContent, 'Estación Central · Next trolley in 7s');

  // resetKey clears prior dedupe/throttle state
  announcer.resetKey('transit-eta');
  assert.equal(
    announcer.announcePolite('Estación Central · Next trolley in 7s', {
      dedupeKey: 'transit-eta',
      throttleMs: 5000,
    }),
    true,
  );
  frames.flushAll();
  assert.equal(politeEl.textContent, 'Estación Central · Next trolley in 7s');
});

test('announcer ignores empty messages and cancels superseded pending frames', () => {
  const politeEl = { textContent: '' };
  const frames = createFrameQueue();
  const announcer = createAnnouncer({
    politeEl,
    scheduleFrame: frames.scheduleFrame,
    cancelFrame: frames.cancelFrame,
  });

  assert.equal(announcer.announcePolite(''), false);
  assert.equal(announcer.announcePolite('   '), false);
  assert.equal(announcer.announceAssertive('Missing element'), false);
  assert.equal(frames.pendingCount(), 0);

  announcer.announcePolite('First message');
  announcer.announcePolite('Second message');
  assert.equal(frames.pendingCount(), 1);
  frames.flushAll();
  assert.equal(politeEl.textContent, 'Second message');

  announcer.announcePolite('Pending before destroy');
  assert.equal(frames.pendingCount(), 1);
  announcer.destroy();
  assert.equal(frames.pendingCount(), 0);
});

test('index.html mounts persistent sr-only live regions and removes live-region roles from the seven HUD surfaces', () => {
  const html =
    readFileSync(new URL('../index.html', import.meta.url), 'utf8') +
    readFileSync(new URL('../src/hud-shell.js', import.meta.url), 'utf8') +
    readFileSync(new URL('../src/hud-connection-banner.js', import.meta.url), 'utf8') +
    readFileSync(new URL('../src/hud-toasts.js', import.meta.url), 'utf8');

  const politeMatch = html.match(/<div\b[^>]*id="hud-live-polite"[^>]*>/);
  assert.ok(politeMatch, 'Expected persistent #hud-live-polite live region in index.html');
  assert.match(politeMatch[0], /\bclass="[^"]*\bsr-only\b[^"]*"/);
  assert.match(politeMatch[0], /\brole="status"/);
  assert.match(politeMatch[0], /\baria-live="polite"/);
  assert.match(politeMatch[0], /\baria-atomic="true"/);
  assert.doesNotMatch(politeMatch[0], /\bhidden\b/);

  const assertiveMatch = html.match(/<div\b[^>]*id="hud-live-assertive"[^>]*>/);
  assert.ok(assertiveMatch, 'Expected persistent #hud-live-assertive live region in index.html');
  assert.match(assertiveMatch[0], /\bclass="[^"]*\bsr-only\b[^"]*"/);
  assert.match(assertiveMatch[0], /\brole="alert"/);
  assert.match(assertiveMatch[0], /\baria-live="assertive"/);
  assert.match(assertiveMatch[0], /\baria-atomic="true"/);
  assert.doesNotMatch(assertiveMatch[0], /\bhidden\b/);

  // Seven visual HUD elements must not carry role="status", role="alert", or aria-live
  for (const id of [
    'mic-status',
    'event-toast',
    'transit-eta',
    'connection-banner',
    'chat-unread',
    'emote-self-badge',
    'webgl-notice',
  ]) {
    const tagMatch = html.match(new RegExp(`<[^>]*\\bid="${id}"[^>]*>`));
    assert.ok(tagMatch, `Expected #${id} in index.html`);
    assert.doesNotMatch(tagMatch[0], /\brole="(status|alert)"/, `#${id} must not be a live region`);
    assert.doesNotMatch(tagMatch[0], /\baria-live=/, `#${id} must not carry aria-live`);
  }

  // #connection-banner uses role="region" with accessible label
  const bannerMatch = html.match(/<div\b[^>]*id="connection-banner"[^>]*>/);
  assert.ok(bannerMatch);
  assert.match(bannerMatch[0], /\brole="region"/);
  assert.match(bannerMatch[0], /\baria-label="Connection status"/);
});

test('chat-target announcements re-announce repeated DM exits with forceRepeat', () => {
  const politeEl = { textContent: '' };
  const frames = createFrameQueue();
  const announcer = createAnnouncer({
    politeEl,
    scheduleFrame: frames.scheduleFrame,
    cancelFrame: frames.cancelFrame,
  });

  assert.equal(
    announcer.announcePolite('Direct message to Sol', {
      dedupeKey: 'chat-target',
      forceRepeat: true,
    }),
    true,
  );
  frames.flushAll();
  assert.equal(politeEl.textContent, 'Direct message to Sol');

  assert.equal(
    announcer.announcePolite('Returned to public chat', {
      dedupeKey: 'chat-target',
      forceRepeat: true,
    }),
    true,
  );
  assert.equal(politeEl.textContent, '');
  frames.flushAll();
  assert.equal(politeEl.textContent, 'Returned to public chat');

  // Repeated exit with identical text still clears and rewrites on the next frame
  assert.equal(
    announcer.announcePolite('Returned to public chat', {
      dedupeKey: 'chat-target',
      forceRepeat: true,
    }),
    true,
  );
  assert.equal(politeEl.textContent, '');
  frames.flushAll();
  assert.equal(politeEl.textContent, 'Returned to public chat');
});

test('src/hud-session.js syncs #chat-input aria-label and announces DM transitions politely', () => {
  const hudSrc = readFileSync(new URL('../src/hud-session.js', import.meta.url), 'utf8');

  const renderMatch = hudSrc.match(/function renderChatTarget\(\) \{[\s\S]*?\n {2}\}/);
  assert.ok(renderMatch, 'Expected renderChatTarget() in src/hud-session.js');
  assert.match(renderMatch[0], /chatInput\.setAttribute\('aria-label', dmLabel\)/);
  assert.match(renderMatch[0], /chatInput\.setAttribute\('aria-label', t\('chat\.inputAria'\)\)/);

  const setMatch = hudSrc.match(
    /function setChatTarget\(player, \{ announce = false \} = \{\}\) \{[\s\S]*?\n {2}\}/,
  );
  assert.ok(
    setMatch,
    'Expected setChatTarget(player, { announce = false } = {}) in src/hud-session.js',
  );
  assert.match(
    setMatch[0],
    /announcer\.announcePolite\(t\('chat\.dmTarget', \{ name: chatTarget\.name \}\), \{[\s\S]*?dedupeKey: 'chat-target'[\s\S]*?forceRepeat: true/,
  );

  const clearMatch = hudSrc.match(
    /function clearChatTarget\(\{ announce = false \} = \{\}\) \{[\s\S]*?\n {2}\}/,
  );
  assert.ok(
    clearMatch,
    'Expected clearChatTarget({ announce = false } = {}) in src/hud-session.js',
  );
  assert.match(clearMatch[0], /const hadTarget = chatTarget !== null;/);
  assert.match(
    clearMatch[0],
    /if \(announce && hadTarget\) \{[\s\S]*?announcer\.announcePolite\(t\('chat\.returnedToPublic'\), \{[\s\S]*?dedupeKey: 'chat-target'[\s\S]*?forceRepeat: true/,
  );

  assert.match(
    hudSrc,
    /chatTargetClear\.addEventListener\('click', \(\) => \{\s*clearChatTarget\(\{ announce: true \}\);/,
  );
  assert.match(
    hudSrc,
    /event\.key === 'Escape' && document\.activeElement === chatInput && chatTarget\) \{\s*event\.preventDefault\(\);\s*clearChatTarget\(\{ announce: true \}\);/,
  );
});

test('index.html removes inline live-region roles from the five hidden audio status notes while keeping hidden intact', () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8') + readAllHudMarkup();

  for (const id of [
    'arrival-mic-test-status',
    'arrival-mic-recovery-note',
    'arrival-speaker-status',
    'mic-test-status',
    'speaker-status',
  ]) {
    const tagMatch = html.match(new RegExp(`<p\\b[^>]*\\bid="${id}"[^>]*>`));
    assert.ok(tagMatch, `Expected <p id="${id}"> in index.html`);
    assert.match(tagMatch[0], /\bhidden\b/, `#${id} must keep the hidden attribute`);
    assert.doesNotMatch(
      tagMatch[0],
      /\brole="(status|alert)"/,
      `#${id} must not declare role="status" or role="alert"`,
    );
    assert.doesNotMatch(tagMatch[0], /\baria-live=/, `#${id} must not declare aria-live`);
  }
});

test('announceMicTestStatus routes pending, active, timeout, and errors through shared announcer with dedupe and reset', () => {
  const politeEl = { textContent: '' };
  const assertiveEl = { textContent: '' };
  const frames = createFrameQueue();
  const announcer = createAnnouncer({
    politeEl,
    assertiveEl,
    scheduleFrame: frames.scheduleFrame,
    cancelFrame: frames.cancelFrame,
  });

  // Pending -> polite
  assert.equal(
    announceMicTestStatus(announcer, {
      noteText: 'Checking microphone…',
      pending: true,
    }),
    true,
  );
  frames.flushAll();
  assert.equal(politeEl.textContent, 'Checking microphone…');

  // Active -> polite
  assert.equal(
    announceMicTestStatus(announcer, {
      noteText: 'Testing mic — speak to check level.',
      active: true,
    }),
    true,
  );
  frames.flushAll();
  assert.equal(politeEl.textContent, 'Testing mic — speak to check level.');

  // 10-second timeout -> polite (works in both arrival and in-world views)
  assert.equal(
    announceMicTestStatus(announcer, {
      noteText: 'Mic test ended after 10 seconds.',
      isTimeout: true,
      inWorld: true,
    }),
    true,
  );
  frames.flushAll();
  assert.equal(politeEl.textContent, 'Mic test ended after 10 seconds.');

  // Duplicate timeout without clearing is deduplicated
  assert.equal(
    announceMicTestStatus(announcer, {
      noteText: 'Mic test ended after 10 seconds.',
      isTimeout: true,
      inWorld: true,
    }),
    false,
  );

  // Locale switch ({ announce: false }) suppresses announcements
  assert.equal(
    announceMicTestStatus(announcer, {
      noteText: '10초가 지나 마이크 테스트가 종료되었습니다.',
      isTimeout: true,
      announce: false,
    }),
    false,
  );
  assert.equal(frames.pendingCount(), 0);

  // Clearing status resets dedupeKey so identical notice re-announces next time
  assert.equal(announceMicTestStatus(announcer, { noteText: '', announce: false }), false);
  assert.equal(
    announceMicTestStatus(announcer, {
      noteText: 'Mic test ended after 10 seconds.',
      isTimeout: true,
    }),
    true,
  );
  frames.flushAll();
  assert.equal(politeEl.textContent, 'Mic test ended after 10 seconds.');

  // Pre-join recoverable error combines error + recovery guide via assertive channel
  assert.equal(
    announceMicTestStatus(announcer, {
      noteText: 'No microphone found.',
      guideText: 'Connect a microphone and try again.',
      inWorld: false,
    }),
    true,
  );
  frames.flushAll();
  assert.equal(assertiveEl.textContent, 'No microphone found. Connect a microphone and try again.');

  // In-world recoverable error defers to showMicRecoveryCard (no duplicate speech) and resets key
  assert.equal(
    announceMicTestStatus(announcer, {
      noteText: 'Checking microphone…',
      pending: true,
      inWorld: true,
    }),
    true,
  );
  frames.flushAll();
  assert.equal(
    announceMicTestStatus(announcer, {
      noteText: 'No microphone found.',
      guideText: 'Connect a microphone and try again.',
      inWorld: true,
    }),
    false,
  );
  assert.equal(frames.pendingCount(), 0);

  // Retrying after in-world recoverable error re-announces pending state
  assert.equal(
    announceMicTestStatus(announcer, {
      noteText: 'Checking microphone…',
      pending: true,
      inWorld: true,
    }),
    true,
  );
  frames.flushAll();
  assert.equal(politeEl.textContent, 'Checking microphone…');

  // Non-recoverable error announces assertively even when in-world
  assert.equal(
    announceMicTestStatus(announcer, {
      noteText: 'Unexpected microphone error.',
      inWorld: true,
    }),
    true,
  );
  frames.flushAll();
  assert.equal(assertiveEl.textContent, 'Unexpected microphone error.');
});

test('announceSpeakerStatus announces fallback politely, suppresses on announce:false, and resets on clear', () => {
  const politeEl = { textContent: '' };
  const frames = createFrameQueue();
  const announcer = createAnnouncer({
    politeEl,
    scheduleFrame: frames.scheduleFrame,
    cancelFrame: frames.cancelFrame,
  });

  const fallbackText = 'Selected speaker unavailable; switched to default output.';
  assert.equal(announceSpeakerStatus(announcer, fallbackText), true);
  frames.flushAll();
  assert.equal(politeEl.textContent, fallbackText);

  // Identical repeat is deduplicated
  assert.equal(announceSpeakerStatus(announcer, fallbackText), false);

  // Locale re-render suppresses announcement
  assert.equal(
    announceSpeakerStatus(announcer, '선택한 스피커를 사용할 수 없어 기본 출력으로 전환했습니다.', {
      announce: false,
    }),
    false,
  );
  assert.equal(frames.pendingCount(), 0);

  // Clearing resets dedupeKey so a subsequent fallback re-announces
  assert.equal(announceSpeakerStatus(announcer, '', { announce: false }), false);
  assert.equal(announceSpeakerStatus(announcer, fallbackText), true);
  frames.flushAll();
  assert.equal(politeEl.textContent, fallbackText);
});

test('src/arrival-media-check.js and src/hud-session.js wire renderMicTestUI and renderSpeakerStatus with { announce } suppression on locale/boot/reset', () => {
  const mediaCheckSrc = readFileSync(
    new URL('../src/arrival-media-check.js', import.meta.url),
    'utf8',
  );
  const hudSrc = readFileSync(new URL('../src/hud-session.js', import.meta.url), 'utf8');

  assert.match(mediaCheckSrc, /function renderMicTestUI\(\{ announce = true \} = \{\}\)/);
  assert.match(mediaCheckSrc, /function renderSpeakerStatus\(\{ announce = true \} = \{\}\)/);
  assert.match(
    mediaCheckSrc,
    /announceMicTestStatus\(announcer,\s*\{[\s\S]*?isTimeout[\s\S]*?announce/,
  );
  assert.match(
    mediaCheckSrc,
    /announceSpeakerStatus\(announcer,\s*statusText,\s*\{\s*announce\s*\}\)/,
  );

  // Locale re-render suppresses announcements
  const localeFn = mediaCheckSrc.match(/function applyLocale\(\)\s*\{[\s\S]*?\n {2}\}/);
  assert.ok(localeFn, 'Expected applyLocale() in src/arrival-media-check.js');
  assert.match(localeFn[0], /renderMicTestUI\(\{ announce: false \}\);/);
  assert.match(localeFn[0], /renderSpeakerStatus\(\{ announce: false \}\);/);

  // Initial mount suppresses announcements
  assert.match(
    mediaCheckSrc,
    /void refreshOutputDevices\(\);\s*renderMicTestUI\(\{ announce: false \}\);\s*renderSpeakerStatus\(\{ announce: false \}\);/,
  );

  // returnToLanding state reset suppresses announcements
  assert.match(
    hudSrc,
    /renderMicLevel\(0, \{ force: true \}\);\s*renderMicTestUI\(\{ announce: false \}\);\s*renderSpeakerStatus\(\{ announce: false \}\);/,
  );
});

test('index.html and src/hud-shell.js remove live-region roles from all seven hidden status regions and mount zero hidden live regions', () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8') + readAllHudMarkup();

  for (const id of [
    'visitor-name-error',
    'room-overflow-notice',
    'room-slug-error',
    'hud-room-status',
    'hud-room-error',
    'chat-typing',
    'photo-countdown',
  ]) {
    const tagMatch = html.match(new RegExp(`<[^>]*\\bid="${id}"[^>]*>`));
    assert.ok(tagMatch, `Expected #${id} in HTML templates`);
    assert.match(tagMatch[0], /\bhidden\b/, `#${id} must keep the hidden attribute`);
    assert.doesNotMatch(
      tagMatch[0],
      /\brole="(status|alert)"/,
      `#${id} must not declare role="status" or role="alert"`,
    );
    assert.doesNotMatch(tagMatch[0], /\baria-live=/, `#${id} must not declare aria-live`);
    assert.doesNotMatch(tagMatch[0], /\baria-atomic=/, `#${id} must not declare aria-atomic`);
  }

  // Global invariant: zero live-region elements in index.html or src/hud-shell.js may carry hidden
  const liveTagPattern = /<[^>]+(?:\brole="(?:status|alert)"|\baria-live=")[^>]*>/g;
  const liveTags = html.match(liveTagPattern) ?? [];
  assert.ok(liveTags.length > 0, 'Expected persistent live regions in HTML templates');
  for (const tag of liveTags) {
    assert.doesNotMatch(
      tag,
      /\bhidden\b/,
      `Live region element must never mount with hidden attribute: ${tag}`,
    );
  }
});

test('src/main.js and src/hud-session.js route room overflow, photo countdown, and chat typing through shared announcer', () => {
  const mainSrc = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
  const hudSrc = readFileSync(new URL('../src/hud-session.js', import.meta.url), 'utf8');
  const hudPhotoSrc = readFileSync(new URL('../src/hud-photo-shell.js', import.meta.url), 'utf8');

  // Room overflow notice: polite announce with dedupeKey, resetKey on hide, suppressed on locale refresh
  assert.match(
    mainSrc,
    /announcer\.announcePolite\(text,\s*\{\s*dedupeKey:\s*'room-overflow-notice'\s*\}\)/,
  );
  assert.match(mainSrc, /announcer\.resetKey\('room-overflow-notice'\)/);
  assert.match(mainSrc, /renderRoomOccupancy\(\{\s*announce:\s*false\s*\}\)/);

  // Photo countdown: assertive announce with forceRepeat, resetKey in hidePhotoCountdown
  assert.match(
    hudPhotoSrc,
    /function hidePhotoCountdown\(\)\s*\{\s*announcer\.resetKey\('photo-countdown'\);/,
  );
  assert.match(
    hudPhotoSrc,
    /announcer\.announceAssertive\(text,\s*\{\s*dedupeKey:\s*'photo-countdown',\s*forceRepeat:\s*true,\s*\}\)/,
  );

  // Chat typing: polite announce with dedupeKey + throttleMs, resetKey when cleared, suppressed on locale refresh
  assert.match(
    hudSrc,
    /announcer\.announcePolite\(text,\s*\{\s*dedupeKey:\s*'chat-typing',\s*throttleMs:\s*CHAT_TYPING_ANNOUNCE_THROTTLE_MS,\s*\}\)/,
  );
  assert.match(hudSrc, /announcer\.resetKey\('chat-typing'\)/);
  assert.match(hudSrc, /renderChatTyping\(\{\s*announce:\s*false\s*\}\)/);
});
