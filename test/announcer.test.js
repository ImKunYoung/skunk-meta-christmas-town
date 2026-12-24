import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { createAnnouncer } from '../src/announcer.js';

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
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');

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
