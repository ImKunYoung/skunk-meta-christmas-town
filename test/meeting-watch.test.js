import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import http from 'node:http';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { createCityServer } from '../server/index.js';
import {
  buildMeetingWatchEmbedUrl,
  buildYouTubeEmbedUrl,
  computeMeetingWatchPositionSec,
  createIdleMeetingWatch,
  formatMeetingWatchTime,
  MEETING_WATCH_DRIFT_THRESHOLD_SEC,
  MEETING_WATCH_EMBED_ORIGINS,
  MEETING_WATCH_IFRAME_SANDBOX,
  MEETING_WATCH_ORIGIN,
  normalizeMeetingWatch,
  parseMeetingWatchUrl,
  parseYouTubeVideoId,
  validateMeetingWatchAction,
} from '../shared/meeting.js';
import { spots } from '../shared/navigation.js';
import { MEETING_SLIDE_READER_HTML } from '../src/hud-meeting-reader.js';
import {
  applyMeetingWatchPacket,
  createPrivateMeetingRuntime,
  createPrivateZoneHudController,
  MEETING_WATCH_ANNOUNCE_KEY,
} from '../src/hud-meeting-runtime.js';
import { loadLocaleMessages, localizeSpot, setLocale, t } from '../src/i18n-core.js';
import { createMeetingWatchPlayer } from '../src/meeting-watch.js';
import { joinRoomClient, startRoomServer, teleportToSpot } from './helpers/room-ws-harness.js';

const MEETING_CSS = readFileSync(new URL('../src/hud-meeting-reader.css', import.meta.url), 'utf8');

function httpGet(port, path) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path, method: 'GET' }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () =>
        resolve({
          status: res.statusCode,
          headers: res.headers,
          body: Buffer.concat(chunks).toString('utf8'),
        }),
      );
    });
    req.on('error', reject);
    req.end();
  });
}

test('parseYouTubeVideoId accepts canonical YouTube watch, short, embed URLs and 11-char IDs', () => {
  const validInputs = [
    'dQw4w9WgXcQ',
    '  dQw4w9WgXcQ  ',
    'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    'https://youtube.com/watch?v=dQw4w9WgXcQ&t=42s',
    'https://m.youtube.com/watch?v=dQw4w9WgXcQ',
    'https://youtu.be/dQw4w9WgXcQ',
    'https://youtu.be/dQw4w9WgXcQ?si=abcdef',
    'https://www.youtube.com/embed/dQw4w9WgXcQ',
    'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ',
    'http://youtu.be/AbC_123-xyz',
  ];

  for (const input of validInputs) {
    const parsed = parseYouTubeVideoId(input);
    assert.equal(parsed.ok, true, `expected valid YouTube input: ${input}`);
    assert.match(parsed.videoId, /^[A-Za-z0-9_-]{11}$/);
    assert.equal(parsed.canonicalUrl, `https://youtu.be/${parsed.videoId}`);
  }

  const embedUrl = buildYouTubeEmbedUrl('dQw4w9WgXcQ', { origin: 'https://coco.example' });
  assert.ok(embedUrl.startsWith(`${MEETING_WATCH_ORIGIN}/embed/dQw4w9WgXcQ?`));
  assert.ok(embedUrl.includes('enablejsapi=1'));
  assert.ok(embedUrl.includes('origin=https%3A%2F%2Fcoco.example'));
  assert.equal(buildYouTubeEmbedUrl('not-valid'), null);
});

test('parseYouTubeVideoId rejects non-YouTube domains, unsupported embeds, and malformed IDs', () => {
  const invalidInputs = [
    '',
    '   ',
    null,
    12345678901,
    'shortId',
    'tooLongVideoId123',
    'dQw4w9WgXc!',
    'https://vimeo.com/123456789',
    'https://www.figma.com/file/abc123/Design',
    'https://docs.google.com/document/d/12345678901/edit',
    'https://miro.com/app/board/o9J_l12345=/',
    'https://www.notion.so/Workspace-12345678901',
    'https://example.com/watch?v=dQw4w9WgXcQ',
    'https://youtube.com.evil.test/watch?v=dQw4w9WgXcQ',
    'https://www.youtube.com/channel/UC123456789',
    'https://www.youtube.com/playlist?list=PL1234567890',
    'https://youtu.be/dQw4w9WgXcQ/extra',
    'javascript:alert(1)',
    'data:text/html,<script>alert(1)</script>',
  ];

  for (const input of invalidInputs) {
    const parsed = parseYouTubeVideoId(input);
    assert.equal(parsed.ok, false, `expected rejection for: ${String(input)}`);
    assert.equal(parsed.error, 'watch_url_invalid');
  }
});

test('watch state helpers compute live playback timestamps and validate actions', () => {
  const idle = createIdleMeetingWatch();
  assert.equal(idle.status, 'idle');
  assert.equal(idle.videoId, null);
  assert.equal(computeMeetingWatchPositionSec(idle, 5000), 0);

  const playing = normalizeMeetingWatch(
    {
      status: 'playing',
      videoId: 'dQw4w9WgXcQ',
      title: 'Demo Video',
      positionSec: 30,
      durationSec: 120,
      updatedAtMs: 10_000,
    },
    { serverNow: 10_000, localNow: 12_000 },
  );
  assert.equal(playing.updatedAtMs, 12_000);
  assert.equal(computeMeetingWatchPositionSec(playing, 17_500), 35.5);
  assert.equal(computeMeetingWatchPositionSec(playing, 500_000), 120);

  assert.equal(formatMeetingWatchTime(0), '00:00');
  assert.equal(formatMeetingWatchTime(102), '01:42');
  assert.equal(formatMeetingWatchTime(3725), '1:02:05');

  assert.equal(
    validateMeetingWatchAction({ action: 'load', url: 'https://example.com/1' }).ok,
    false,
  );
  assert.equal(
    validateMeetingWatchAction({ action: 'load', url: 'https://vimeo.com/123456789' }).ok,
    true,
  );
  assert.equal(
    validateMeetingWatchAction({ action: 'load', url: 'https://youtu.be/dQw4w9WgXcQ' }).ok,
    true,
  );
  assert.equal(validateMeetingWatchAction({ action: 'seek' }).ok, false);
  assert.equal(validateMeetingWatchAction({ action: 'seek', positionSec: -5 }).ok, false);
  assert.equal(validateMeetingWatchAction({ action: 'seek', positionSec: 42 }).ok, true);
  assert.equal(validateMeetingWatchAction({ action: 'clear' }).ok, true);
});

test('parseMeetingWatchUrl recognizes all six allowlisted providers and rejects unsafe or unsupported URLs', () => {
  const validCases = [
    {
      input: 'dQw4w9WgXcQ',
      provider: 'youtube',
      mode: 'video',
      resourceId: 'dQw4w9WgXcQ',
      embedPrefix: 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?',
    },
    {
      input: 'https://vimeo.com/123456789',
      provider: 'vimeo',
      mode: 'video',
      resourceId: '123456789',
      embedPrefix: 'https://player.vimeo.com/video/123456789?',
    },
    {
      input: 'https://player.vimeo.com/video/987654321?h=abc123def',
      provider: 'vimeo',
      mode: 'video',
      resourceId: '987654321',
      embedPrefix: 'https://player.vimeo.com/video/987654321?',
    },
    {
      input: 'https://www.loom.com/share/abcdef0123456789abcdef0123456789',
      provider: 'loom',
      mode: 'video',
      resourceId: 'abcdef0123456789abcdef0123456789',
      embedPrefix: 'https://www.loom.com/embed/abcdef0123456789abcdef0123456789',
    },
    {
      input: 'https://www.figma.com/file/checkout-redesign',
      provider: 'figma',
      mode: 'interactive',
      resourceId: 'checkout-redesign',
      embedPrefix: 'https://www.figma.com/embed?',
    },
    {
      input: 'https://www.figma.com/proto/abc123XYZ/Checkout-Flow?node-id=1-2',
      provider: 'figma',
      mode: 'interactive',
      resourceId: 'abc123XYZ',
      embedPrefix: 'https://www.figma.com/embed?',
    },
    {
      input: 'https://miro.com/app/board/o9J_l12345=/',
      provider: 'miro',
      mode: 'interactive',
      resourceId: 'o9J_l12345=',
      embedPrefix: 'https://miro.com/app/live-embed/o9J_l12345=/',
    },
    {
      input: 'https://docs.google.com/document/d/1AbCdEfGhIjKlMnOpQrStUvWxYz/edit',
      provider: 'google_docs',
      mode: 'interactive',
      resourceId: 'document/1AbCdEfGhIjKlMnOpQrStUvWxYz',
      embedPrefix: 'https://docs.google.com/document/d/1AbCdEfGhIjKlMnOpQrStUvWxYz/preview',
    },
    {
      input: 'https://docs.google.com/presentation/d/1AbCdEfGhIjKlMnOpQrStUvWxYz/edit',
      provider: 'google_docs',
      mode: 'interactive',
      resourceId: 'presentation/1AbCdEfGhIjKlMnOpQrStUvWxYz',
      embedPrefix: 'https://docs.google.com/presentation/d/1AbCdEfGhIjKlMnOpQrStUvWxYz/embed',
    },
  ];

  for (const tc of validCases) {
    const parsed = parseMeetingWatchUrl(tc.input);
    assert.equal(parsed.ok, true, `expected valid Watch input: ${tc.input}`);
    assert.equal(parsed.provider, tc.provider);
    assert.equal(parsed.mode, tc.mode);
    assert.equal(parsed.resourceId, tc.resourceId);
    assert.ok(
      parsed.embedUrl.startsWith(tc.embedPrefix),
      `expected embedUrl ${parsed.embedUrl} to start with ${tc.embedPrefix}`,
    );
    const normalized = normalizeMeetingWatch({
      status: tc.mode === 'interactive' ? 'interactive' : 'playing',
      provider: parsed.provider,
      mode: parsed.mode,
      resourceId: parsed.resourceId,
      embedUrl: parsed.embedUrl,
      canonicalUrl: parsed.canonicalUrl,
      videoId: parsed.videoId,
    });
    assert.equal(normalized.provider, tc.provider);
    assert.equal(normalized.mode, tc.mode);
    assert.equal(normalized.resourceId, tc.resourceId);
    assert.equal(
      buildMeetingWatchEmbedUrl(normalized)?.startsWith(tc.embedPrefix),
      true,
      `expected buildMeetingWatchEmbedUrl for ${tc.provider}`,
    );
  }

  const invalidInputs = [
    '',
    '   ',
    null,
    'javascript:alert(1)',
    'data:text/html,<script>alert(1)</script>',
    'http://vimeo.com/123456789',
    'http://www.figma.com/file/checkout-redesign',
    'http://miro.com/app/board/o9J_l12345=/',
    'http://docs.google.com/document/d/1AbCdEfGhIjKlMnOpQrStUvWxYz/edit',
    'https://user:pass@vimeo.com/123456789',
    'https://vimeo.com.evil.test/123456789',
    'https://figma.com.evil.test/file/checkout-redesign',
    'https://docs.google.com.evil.test/document/d/1AbCdEfGhIjKlMnOpQrStUvWxYz/edit',
    'https://www.figma.com/embed?url=https%3A%2F%2Fevil.example%2Fphish',
    'https://www.notion.so/Workspace-12345678901',
    'https://example.com/watch?v=dQw4w9WgXcQ',
  ];

  for (const input of invalidInputs) {
    const parsed = parseMeetingWatchUrl(input);
    assert.equal(parsed.ok, false, `expected rejection for: ${String(input)}`);
    assert.equal(parsed.error, 'watch_url_invalid');
  }
});

test('server Content-Security-Policy allows only the six Watch embed origins in frame-src and preserves frame-ancestors and object-src', async (t) => {
  const server = createCityServer(null);
  server.http.listen(0, '127.0.0.1');
  await once(server.http, 'listening');
  t.after(() => {
    if (server.http.listening) return server.stop();
  });

  const res = await httpGet(server.http.address().port, '/api/rooms');
  assert.equal(res.status, 200);
  const csp = String(res.headers['content-security-policy'] ?? '');
  const expectedFrameSrc = MEETING_WATCH_EMBED_ORIGINS.join(' ');
  assert.equal(
    expectedFrameSrc,
    'https://www.youtube-nocookie.com https://player.vimeo.com https://www.loom.com https://www.figma.com https://miro.com https://docs.google.com',
  );
  assert.ok(csp.includes(`frame-src ${expectedFrameSrc};`));
  assert.match(csp, /(?:^|;\s*)frame-ancestors 'none'(?:;|$)/);
  assert.match(csp, /(?:^|;\s*)object-src 'none'(?:;|$)/);
  assert.match(csp, /(?:^|;\s*)script-src 'self' 'wasm-unsafe-eval'(?:;|$)/);
  assert.doesNotMatch(csp, /frame-src[^;]*\*/);
  assert.doesNotMatch(csp, /frame-src[^;]*youtube\.com/);
});

test('meeting_watch syncs load/play/pause/seek/clear, persists after creator leaves/disconnects, and enforces presenter & zone locks', async (t) => {
  const { origin } = await startRoomServer(t, { teleportIntervalMs: 0 });
  const host = await joinRoomClient(t, origin, 'Host', { roomId: 'watch-room' });
  const presenter = await joinRoomClient(t, origin, 'Presenter', { roomId: 'watch-room' });
  const viewer = await joinRoomClient(t, origin, 'Viewer', { roomId: 'watch-room' });

  assert.equal(host.welcome.meetingWatches['meeting-consejo'].status, 'idle');

  // Outside spot -> rejected silently.
  presenter.send({
    type: 'meeting_watch',
    action: 'load',
    spotId: 'meeting-consejo',
    url: 'https://youtu.be/dQw4w9WgXcQ',
  });
  await delay(60);
  assert.equal(viewer.inbox.filter((m) => m.type === 'meeting_watch').length, 0);

  // Move all three into meeting-consejo.
  await teleportToSpot(host, 'meeting-consejo');
  await teleportToSpot(presenter, 'meeting-consejo');
  await teleportToSpot(viewer, 'meeting-consejo');

  // Invalid unsupported URL -> rejected.
  presenter.send({
    type: 'meeting_watch',
    action: 'load',
    spotId: 'meeting-consejo',
    url: 'https://example.com/video/123456',
  });
  await delay(60);
  assert.equal(viewer.inbox.filter((m) => m.type === 'meeting_watch').length, 0);

  // Presenter loads a valid YouTube video.
  presenter.send({
    type: 'meeting_watch',
    action: 'load',
    spotId: 'meeting-consejo',
    url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    title: 'Q4 Spatial Audio Demo',
    durationSec: 375,
  });
  const loaded = await viewer.nextPacket((m) => m.type === 'meeting_watch' && m.action === 'load');
  assert.equal(loaded.spotId, 'meeting-consejo');
  assert.equal(loaded.watch.videoId, 'dQw4w9WgXcQ');
  assert.equal(loaded.watch.status, 'playing');
  assert.equal(loaded.watch.title, 'Q4 Spatial Audio Demo');

  // Presenter claims presenter lock.
  presenter.send({ type: 'meeting_slide', action: 'claim', spotId: 'meeting-consejo' });
  await viewer.nextPacket(
    (m) => m.type === 'meeting_presenter' && m.presenterId === presenter.welcome.self.id,
  );

  // Viewer cannot pause/seek/clear while presenter lock is held by presenter.
  viewer.send({
    type: 'meeting_watch',
    action: 'pause',
    spotId: 'meeting-consejo',
    positionSec: 5,
  });
  viewer.send({ type: 'meeting_watch', action: 'clear', spotId: 'meeting-consejo' });
  await delay(60);
  assert.equal(
    presenter.inbox.filter((m) => m.type === 'meeting_watch' && m.action !== 'load').length,
    0,
  );

  // Presenter seeks to 102s and pauses.
  presenter.send({
    type: 'meeting_watch',
    action: 'seek',
    spotId: 'meeting-consejo',
    positionSec: 102,
  });
  const seeked = await viewer.nextPacket((m) => m.type === 'meeting_watch' && m.action === 'seek');
  assert.equal(seeked.watch.positionSec, 102);
  assert.equal(seeked.watch.status, 'playing');

  // Room host can still control playback while presenter holds presenter lock.
  host.send({
    type: 'meeting_watch',
    action: 'pause',
    spotId: 'meeting-consejo',
    positionSec: 105,
  });
  const hostPaused = await viewer.nextPacket(
    (m) => m.type === 'meeting_watch' && m.action === 'pause',
  );
  assert.equal(hostPaused.watch.status, 'paused');
  assert.equal(hostPaused.watch.positionSec, 105);

  // Resume playback so we can verify persistence + late joiner live timestamp.
  host.send({
    type: 'meeting_watch',
    action: 'play',
    spotId: 'meeting-consejo',
    positionSec: 105,
  });
  await viewer.nextPacket((m) => m.type === 'meeting_watch' && m.action === 'play');

  // Original creator (presenter) disconnects -> video session MUST persist in the spot!
  presenter.close();
  await delay(120);

  // Late joiner connects and receives live synchronized position >= 105s.
  const lateJoiner = await joinRoomClient(t, origin, 'LateJoiner', { roomId: 'watch-room' });
  const welcomeWatch = lateJoiner.welcome.meetingWatches['meeting-consejo'];
  assert.equal(welcomeWatch.videoId, 'dQw4w9WgXcQ');
  assert.equal(welcomeWatch.status, 'playing');
  assert.ok(
    welcomeWatch.positionSec >= 105,
    `expected live position >= 105, got ${welcomeWatch.positionSec}`,
  );

  // Host clears the video.
  host.send({ type: 'meeting_watch', action: 'clear', spotId: 'meeting-consejo' });
  const cleared = await viewer.nextPacket(
    (m) => m.type === 'meeting_watch' && m.action === 'clear',
  );
  assert.equal(cleared.watch.status, 'idle');
  assert.equal(cleared.watch.videoId, null);
});

test('meeting_watch supports Vimeo video sync and interactive Figma/Miro/Google Docs embeds while rejecting playback actions in interactive mode', async (t) => {
  const { origin } = await startRoomServer(t, { teleportIntervalMs: 0 });
  const host = await joinRoomClient(t, origin, 'Host', { roomId: 'watch-multi-room' });
  const viewer = await joinRoomClient(t, origin, 'Viewer', { roomId: 'watch-multi-room' });

  await teleportToSpot(host, 'meeting-consejo');
  await teleportToSpot(viewer, 'meeting-consejo');

  // 1. Load Vimeo video -> video mode supports play/pause/seek.
  host.send({
    type: 'meeting_watch',
    action: 'load',
    spotId: 'meeting-consejo',
    url: 'https://vimeo.com/123456789',
    title: 'Product Walkthrough',
    durationSec: 180,
  });
  const vimeoLoaded = await viewer.nextPacket(
    (m) => m.type === 'meeting_watch' && m.action === 'load',
  );
  assert.equal(vimeoLoaded.watch.provider, 'vimeo');
  assert.equal(vimeoLoaded.watch.mode, 'video');
  assert.equal(vimeoLoaded.watch.resourceId, '123456789');
  assert.equal(vimeoLoaded.watch.status, 'playing');

  host.send({
    type: 'meeting_watch',
    action: 'pause',
    spotId: 'meeting-consejo',
    positionSec: 24,
  });
  const vimeoPaused = await viewer.nextPacket(
    (m) => m.type === 'meeting_watch' && m.action === 'pause',
  );
  assert.equal(vimeoPaused.watch.provider, 'vimeo');
  assert.equal(vimeoPaused.watch.status, 'paused');
  assert.equal(vimeoPaused.watch.positionSec, 24);

  // 2. Load interactive Figma file -> status is interactive, and play/pause/seek are rejected.
  host.send({
    type: 'meeting_watch',
    action: 'load',
    spotId: 'meeting-consejo',
    url: 'https://www.figma.com/file/checkout-redesign',
    title: 'Checkout Flow v3',
  });
  const figmaLoaded = await viewer.nextPacket(
    (m) => m.type === 'meeting_watch' && m.action === 'load' && m.watch.provider === 'figma',
  );
  assert.equal(figmaLoaded.watch.mode, 'interactive');
  assert.equal(figmaLoaded.watch.status, 'interactive');
  assert.equal(figmaLoaded.watch.resourceId, 'checkout-redesign');
  assert.ok(figmaLoaded.watch.embedUrl.startsWith('https://www.figma.com/embed?'));

  const beforeInteractiveActions = viewer.inbox.filter((m) => m.type === 'meeting_watch').length;
  host.send({ type: 'meeting_watch', action: 'play', spotId: 'meeting-consejo', positionSec: 5 });
  host.send({ type: 'meeting_watch', action: 'pause', spotId: 'meeting-consejo', positionSec: 5 });
  host.send({ type: 'meeting_watch', action: 'seek', spotId: 'meeting-consejo', positionSec: 10 });
  await delay(60);
  assert.equal(
    viewer.inbox.filter((m) => m.type === 'meeting_watch').length,
    beforeInteractiveActions,
  );

  // 3. Presenter lock blocks viewer from clearing or replacing the interactive embed.
  host.send({ type: 'meeting_slide', action: 'claim', spotId: 'meeting-consejo' });
  await viewer.nextPacket(
    (m) => m.type === 'meeting_presenter' && m.presenterId === host.welcome.self.id,
  );
  viewer.send({
    type: 'meeting_watch',
    action: 'load',
    spotId: 'meeting-consejo',
    url: 'https://miro.com/app/board/o9J_l12345=/',
  });
  viewer.send({ type: 'meeting_watch', action: 'clear', spotId: 'meeting-consejo' });
  await delay(60);
  assert.equal(
    viewer.inbox.filter((m) => m.type === 'meeting_watch').length,
    beforeInteractiveActions,
  );

  // 4. Host can clear the interactive embed.
  host.send({ type: 'meeting_watch', action: 'clear', spotId: 'meeting-consejo' });
  const cleared = await viewer.nextPacket(
    (m) => m.type === 'meeting_watch' && m.action === 'clear',
  );
  assert.equal(cleared.watch.status, 'idle');
  assert.equal(cleared.watch.provider, null);
  assert.equal(cleared.watch.resourceId, null);
});

test('createMeetingWatchPlayer enforces nocookie origin, corrects drift > 1.5s, and surfaces autoplay Unmute and Play prompt', () => {
  const posted = [];
  const winListeners = new Map();
  const fakeContentWindow = {
    postMessage(data, targetOrigin) {
      posted.push({ data: JSON.parse(data), targetOrigin });
    },
  };
  const fakeIframe = {
    hidden: true,
    src: 'about:blank',
    contentWindow: fakeContentWindow,
    attrs: new Map(),
    setAttribute(k, v) {
      this.attrs.set(k, v);
    },
    addEventListener() {},
    removeEventListener() {},
  };
  const fakeWin = {
    addEventListener(type, fn) {
      winListeners.set(type, fn);
    },
    removeEventListener(type) {
      winListeners.delete(type);
    },
  };

  let now = 10_000;
  let lastAutoplayBlocked = false;
  const player = createMeetingWatchPlayer({
    iframeEl: fakeIframe,
    win: fakeWin,
    origin: 'https://coco.example',
    nowFn: () => now,
    onAutoplayBlocked: (blocked) => {
      lastAutoplayBlocked = blocked;
    },
  });

  const watchState = {
    status: 'playing',
    videoId: 'dQw4w9WgXcQ',
    title: 'Keynote',
    positionSec: 40,
    durationSec: 300,
    updatedAtMs: 10_000,
  };
  player.syncToState(watchState, { nowMs: now });
  assert.equal(fakeIframe.hidden, false);
  assert.ok(fakeIframe.src.startsWith(`${MEETING_WATCH_ORIGIN}/embed/dQw4w9WgXcQ?`));
  assert.equal(fakeIframe.attrs.get('referrerpolicy'), 'strict-origin-when-cross-origin');
  assert.ok(posted.every((entry) => entry.targetOrigin === MEETING_WATCH_ORIGIN));

  // Foreign origin message is ignored.
  const onMessage = winListeners.get('message');
  onMessage({
    origin: 'https://evil.example',
    source: fakeContentWindow,
    data: JSON.stringify({ event: 'onReady' }),
  });
  assert.equal(player.getSnapshot().ready, false);

  // Ready from youtube-nocookie triggers initial seek & play.
  posted.length = 0;
  onMessage({
    origin: MEETING_WATCH_ORIGIN,
    source: fakeContentWindow,
    data: JSON.stringify({ event: 'onReady' }),
  });
  assert.equal(player.getSnapshot().ready, true);
  assert.ok(posted.some((m) => m.data.func === 'seekTo' && m.data.args[0] === 40));
  assert.ok(posted.some((m) => m.data.func === 'playVideo'));

  // Simulate playing with drift > 1.5s (server is at 50s, player reports 45s -> drift 5s).
  posted.length = 0;
  now = 20_000; // server live pos = 50s
  onMessage({
    origin: MEETING_WATCH_ORIGIN,
    source: fakeContentWindow,
    data: JSON.stringify({
      event: 'infoDelivery',
      info: {
        playerState: 1,
        currentTime: 45,
        duration: 300,
      },
    }),
  });
  assert.ok(MEETING_WATCH_DRIFT_THRESHOLD_SEC === 1.5);
  assert.ok(posted.some((m) => m.data.func === 'seekTo' && Math.abs(m.data.args[0] - 50) < 0.01));

  // Local mute/volume send local commands only.
  posted.length = 0;
  player.setMuted(true);
  player.setVolume(45);
  assert.ok(posted.some((m) => m.data.func === 'mute'));
  assert.ok(posted.some((m) => m.data.func === 'setVolume' && m.data.args[0] === 45));
  assert.equal(player.getSnapshot().volume, 45);
  assert.equal(player.getSnapshot().muted, false);

  // Unmute and Play clears autoplay prompt and sends unMute + seekTo + playVideo.
  posted.length = 0;
  player.unmuteAndPlay(watchState);
  assert.equal(lastAutoplayBlocked, false);
  assert.ok(posted.some((m) => m.data.func === 'unMute'));
  assert.ok(posted.some((m) => m.data.func === 'seekTo'));
  assert.ok(posted.some((m) => m.data.func === 'playVideo'));

  player.destroy();
});

test('createMeetingWatchPlayer adapts Vimeo postMessage sync, Loom embed mode, and interactive embeds without transport handshakes', () => {
  const posted = [];
  const winListeners = new Map();
  const fakeContentWindow = {
    postMessage(data, targetOrigin) {
      posted.push({ data: JSON.parse(data), targetOrigin });
    },
  };
  const fakeIframe = {
    hidden: true,
    src: 'about:blank',
    contentWindow: fakeContentWindow,
    attrs: new Map(),
    setAttribute(k, v) {
      this.attrs.set(k, v);
    },
    addEventListener() {},
    removeEventListener() {},
  };
  const fakeWin = {
    addEventListener(type, fn) {
      winListeners.set(type, fn);
    },
    removeEventListener(type) {
      winListeners.delete(type);
    },
  };

  let now = 20_000;
  const player = createMeetingWatchPlayer({
    iframeEl: fakeIframe,
    win: fakeWin,
    nowFn: () => now,
  });

  // 1. Vimeo adapter exchanges postMessage with https://player.vimeo.com.
  const vimeoState = {
    status: 'playing',
    provider: 'vimeo',
    mode: 'video',
    resourceId: '123456789',
    embedUrl: 'https://player.vimeo.com/video/123456789?dnt=1',
    canonicalUrl: 'https://vimeo.com/123456789',
    positionSec: 15,
    durationSec: 120,
    updatedAtMs: 20_000,
  };
  player.syncToState(vimeoState, { nowMs: now });
  assert.equal(fakeIframe.hidden, false);
  assert.equal(fakeIframe.src, 'https://player.vimeo.com/video/123456789?dnt=1');
  assert.equal(fakeIframe.attrs.get('sandbox'), MEETING_WATCH_IFRAME_SANDBOX);
  assert.equal(fakeIframe.attrs.get('referrerpolicy'), 'strict-origin-when-cross-origin');
  assert.ok(posted.length > 0);
  assert.ok(posted.every((entry) => entry.targetOrigin === 'https://player.vimeo.com'));

  const onMessage = winListeners.get('message');
  posted.length = 0;
  onMessage({
    origin: 'https://player.vimeo.com',
    source: fakeContentWindow,
    data: JSON.stringify({ event: 'ready' }),
  });
  assert.equal(player.getSnapshot().ready, true);
  assert.ok(posted.some((m) => m.data.method === 'setCurrentTime' && m.data.value === 15));
  assert.ok(posted.some((m) => m.data.method === 'play'));

  // Vimeo drift correction (> 1.5s).
  posted.length = 0;
  now = 30_000; // live pos = 25s
  onMessage({
    origin: 'https://player.vimeo.com',
    source: fakeContentWindow,
    data: JSON.stringify({ event: 'timeupdate', data: { seconds: 19, duration: 120 } }),
  });
  assert.ok(
    posted.some((m) => m.data.method === 'setCurrentTime' && Math.abs(m.data.value - 25) < 0.01),
  );

  // 2. Loom loads in embed mode without postMessage transport handshake.
  posted.length = 0;
  player.syncToState(
    {
      status: 'playing',
      provider: 'loom',
      mode: 'video',
      resourceId: 'abcdef0123456789abcdef0123456789',
      embedUrl: 'https://www.loom.com/embed/abcdef0123456789abcdef0123456789',
      canonicalUrl: 'https://www.loom.com/share/abcdef0123456789abcdef0123456789',
      positionSec: 0,
      updatedAtMs: now,
    },
    { nowMs: now },
  );
  assert.equal(fakeIframe.src, 'https://www.loom.com/embed/abcdef0123456789abcdef0123456789');
  assert.equal(posted.length, 0);
  assert.equal(player.getSnapshot().provider, 'loom');
  assert.equal(player.getSnapshot().ready, true);

  // 3. Interactive Figma embed skips transport handshakes and marks ready immediately.
  posted.length = 0;
  player.syncToState(
    {
      status: 'interactive',
      provider: 'figma',
      mode: 'interactive',
      resourceId: 'checkout-redesign',
      embedUrl:
        'https://www.figma.com/embed?embed_host=coco&url=https%3A%2F%2Fwww.figma.com%2Ffile%2Fcheckout-redesign',
      canonicalUrl: 'https://www.figma.com/file/checkout-redesign',
      positionSec: 0,
      updatedAtMs: now,
    },
    { nowMs: now },
  );
  assert.ok(fakeIframe.src.startsWith('https://www.figma.com/embed?'));
  assert.equal(posted.length, 0);
  assert.equal(player.getSnapshot().mode, 'interactive');
  assert.equal(player.getSnapshot().ready, true);

  player.destroy();
});

test('meeting drawer markup has 7 tabs in order, nocookie iframe referrerpolicy, and locked-zone CSS hides Watch body', () => {
  const tabIds = [
    ...MEETING_SLIDE_READER_HTML.matchAll(/id="(meeting-[a-z]+-toggle)"[^>]*role="tab"/g),
  ].map((m) => m[1]);
  assert.deepEqual(tabIds, [
    'meeting-slide-toggle',
    'meeting-screen-toggle',
    'meeting-watch-toggle',
    'meeting-timer-toggle',
    'meeting-poll-toggle',
    'meeting-notes-toggle',
    'meeting-board-toggle',
  ]);
  assert.match(
    MEETING_SLIDE_READER_HTML,
    /id="meeting-watch-iframe"[^>]*sandbox="allow-scripts allow-same-origin allow-presentation allow-popups allow-forms"[^>]*referrerpolicy="strict-origin-when-cross-origin"/,
  );
  assert.match(MEETING_SLIDE_READER_HTML, /id="meeting-watch-interactive-bar"[^>]*hidden/);
  assert.match(
    MEETING_SLIDE_READER_HTML,
    /id="meeting-watch-open-link"[^>]*target="_blank"[^>]*rel="noopener noreferrer"/,
  );
  assert.match(
    MEETING_CSS,
    /\.meeting-slide-reader\[data-zone-access="locked"\]\s+\.meeting-watch-body/,
  );

  // Verify applyMeetingWatchPacket updates map and calls onWatchUpdated.
  const watches = new Map();
  let updated = null;
  const ok = applyMeetingWatchPacket(
    {
      type: 'meeting_watch',
      action: 'load',
      spotId: 'meeting-consejo',
      watch: {
        status: 'playing',
        videoId: 'dQw4w9WgXcQ',
        positionSec: 0,
        updatedAtMs: 1000,
      },
      serverNow: 1000,
    },
    {
      meetingWatches: watches,
      onWatchUpdated: (w) => {
        updated = w;
      },
      nowFn: () => 1000,
    },
  );
  assert.equal(ok, true);
  assert.equal(updated.videoId, 'dQw4w9WgXcQ');
  assert.equal(watches.get('meeting-consejo').status, 'playing');

  // Verify controller supports expanding Watch tab exclusively.
  const makeEl = (id) => ({
    id,
    hidden: true,
    tabIndex: -1,
    dataset: {},
    setAttribute() {},
    scrollIntoView() {},
  });
  const watchToggleEl = makeEl('meeting-watch-toggle');
  const watchBodyEl = makeEl('meeting-watch-body');
  const slideToggleEl = makeEl('meeting-slide-toggle');
  const slideBodyEl = makeEl('meeting-slide-body');
  const controller = createPrivateZoneHudController({
    slideToggleEl,
    slideBodyEl,
    watchToggleEl,
    watchBodyEl,
  });
  controller.setSlideExpanded(true);
  assert.equal(slideBodyEl.hidden, false);
  assert.equal(watchBodyEl.hidden, true);
  controller.setWatchExpanded(true);
  assert.equal(slideBodyEl.hidden, true);
  assert.equal(watchBodyEl.hidden, false);
});

function createFocusAwareWatchDom() {
  const doc = {
    body: null,
    activeElement: null,
    contains(node) {
      return Boolean(doc.body?.contains(node));
    },
  };

  const byId = new Map();

  function makeEl(tag, id = '') {
    const attrs = new Map();
    const listeners = new Map();
    let hidden = false;
    let disabled = false;

    const el = {
      tagName: tag.toUpperCase(),
      id,
      type: '',
      value: '',
      max: '100',
      inert: false,
      isConnected: true,
      dataset: {},
      style: {},
      parentNode: null,
      parentElement: null,
      childNodes: [],
      ownerDocument: doc,
      focusCalls: [],
      textContent: '',
      get hidden() {
        return hidden;
      },
      set hidden(next) {
        const nextHidden = Boolean(next);
        if (nextHidden && !hidden && doc.activeElement && el.contains(doc.activeElement)) {
          doc.activeElement = doc.body;
        }
        hidden = nextHidden;
      },
      get disabled() {
        return disabled;
      },
      set disabled(next) {
        const nextDisabled = Boolean(next);
        if (nextDisabled && !disabled && doc.activeElement === el) {
          doc.activeElement = doc.body;
        }
        disabled = nextDisabled;
      },
      setAttribute(name, value) {
        attrs.set(name, String(value));
      },
      getAttribute(name) {
        return attrs.get(name) ?? null;
      },
      hasAttribute(name) {
        return attrs.has(name);
      },
      removeAttribute(name) {
        attrs.delete(name);
      },
      focus(opts) {
        el.focusCalls.push(opts ?? null);
        doc.activeElement = el;
      },
      contains(node) {
        if (!node) return false;
        if (node === el) return true;
        return el.childNodes.some((child) => child.contains(node));
      },
      appendChild(child) {
        child.parentNode = el;
        child.parentElement = el;
        el.childNodes.push(child);
        return child;
      },
      addEventListener(type, fn) {
        const list = listeners.get(type) ?? [];
        list.push(fn);
        listeners.set(type, list);
      },
      dispatchEvent(event) {
        for (const fn of listeners.get(event.type) ?? []) {
          fn({ preventDefault() {}, target: el, ...event });
        }
      },
      scrollIntoView() {},
    };

    if (id) byId.set(id, el);
    return el;
  }

  const body = makeEl('body');
  doc.body = body;
  doc.activeElement = body;

  const reader = makeEl('section', 'meeting-slide-reader');
  const watchToggleEl = makeEl('button', 'meeting-watch-toggle');
  const watchBodyEl = makeEl('div', 'meeting-watch-body');
  const watchSummaryEl = makeEl('span', 'meeting-watch-summary');
  const watchFormEl = makeEl('form', 'meeting-watch-form');
  const watchUrlInputEl = makeEl('input', 'meeting-watch-url-input');
  const watchLoadBtnEl = makeEl('button', 'meeting-watch-load-btn');
  const watchClearBtnEl = makeEl('button', 'meeting-watch-clear-btn');
  const watchErrorEl = makeEl('p', 'meeting-watch-error');
  watchErrorEl.hidden = true;
  const watchStageEl = makeEl('div', 'meeting-watch-stage');
  const watchEmptyEl = makeEl('div', 'meeting-watch-empty');
  const watchOverlayTopEl = makeEl('div', 'meeting-watch-overlay-top');
  const watchTitlePillEl = makeEl('span', 'meeting-watch-title-pill');
  const watchStatusPillEl = makeEl('span', 'meeting-watch-status-pill');
  const watchStatusLabelEl = makeEl('span', 'meeting-watch-status-label');
  const watchAutoplayPromptEl = makeEl('div', 'meeting-watch-autoplay-prompt');
  watchAutoplayPromptEl.hidden = true;
  const watchUnmutePlayBtnEl = makeEl('button', 'meeting-watch-unmute-play-btn');
  const watchPlayBtnEl = makeEl('button', 'meeting-watch-play-btn');
  const watchTimeEl = makeEl('span', 'meeting-watch-time');
  const watchSeekEl = makeEl('input', 'meeting-watch-seek');
  const watchMuteBtnEl = makeEl('button', 'meeting-watch-mute-btn');
  const watchVolumeEl = makeEl('input', 'meeting-watch-volume');

  body.appendChild(reader);
  reader.appendChild(watchToggleEl);
  reader.appendChild(watchSummaryEl);
  reader.appendChild(watchBodyEl);
  watchBodyEl.appendChild(watchFormEl);
  watchFormEl.appendChild(watchUrlInputEl);
  watchFormEl.appendChild(watchLoadBtnEl);
  watchFormEl.appendChild(watchClearBtnEl);
  watchBodyEl.appendChild(watchErrorEl);
  watchBodyEl.appendChild(watchStageEl);
  watchStageEl.appendChild(watchEmptyEl);
  watchStageEl.appendChild(watchOverlayTopEl);
  watchOverlayTopEl.appendChild(watchTitlePillEl);
  watchOverlayTopEl.appendChild(watchStatusPillEl);
  watchStatusPillEl.appendChild(watchStatusLabelEl);
  watchStageEl.appendChild(watchAutoplayPromptEl);
  watchAutoplayPromptEl.appendChild(watchUnmutePlayBtnEl);
  watchBodyEl.appendChild(watchPlayBtnEl);
  watchBodyEl.appendChild(watchTimeEl);
  watchBodyEl.appendChild(watchSeekEl);
  watchBodyEl.appendChild(watchMuteBtnEl);
  watchBodyEl.appendChild(watchVolumeEl);

  return {
    doc,
    byId,
    getElementById: (id) => byId.get(id) ?? null,
    elements: {
      reader,
      watchToggleEl,
      watchBodyEl,
      watchSummaryEl,
      watchFormEl,
      watchUrlInputEl,
      watchLoadBtnEl,
      watchClearBtnEl,
      watchErrorEl,
      watchStageEl,
      watchEmptyEl,
      watchOverlayTopEl,
      watchTitlePillEl,
      watchStatusPillEl,
      watchStatusLabelEl,
      watchAutoplayPromptEl,
      watchUnmutePlayBtnEl,
      watchPlayBtnEl,
      watchTimeEl,
      watchSeekEl,
      watchMuteBtnEl,
      watchVolumeEl,
    },
  };
}

test('Watch tab error state sets aria-invalid, aria-describedby, announces assertively, and clears on input, load, and reset', async () => {
  await setLocale('en');
  await loadLocaleMessages('en', 'meeting');
  assert.doesNotMatch(
    MEETING_SLIDE_READER_HTML,
    /id="meeting-watch-error"[^>]*\b(?:role="alert"|aria-live=)/,
  );

  const consejo = spots.find((s) => s.id === 'meeting-consejo');
  assert.ok(consejo);

  const { doc, byId, getElementById, elements } = createFocusAwareWatchDom();
  const assertiveAnnouncements = [];
  const resetKeys = [];
  const announcer = {
    announcePolite: () => {},
    announceAssertive: (text, opts) => assertiveAnnouncements.push({ text, opts }),
    resetKey: (key) => resetKeys.push(key),
  };

  const runtime = createPrivateMeetingRuntime({
    mountSlideReader: () => byId.get('meeting-slide-reader'),
    getElementById,
    getActiveZone: () => consejo,
    getSelf: () => ({
      id: 'self-1',
      name: 'Elena',
      x: consejo.x,
      north: consejo.north,
      floor: consejo.floor,
    }),
    triggerMeetingWatchAction: () => true,
    announcer,
    t,
    localizeSpot,
  });

  runtime.setActiveZone(consejo);

  // 1. Invalid URL submission associates error, announces assertively with dedicated dedupeKey, and focuses input.
  elements.watchUrlInputEl.value = 'https://example.com/unsupported/123456';
  elements.watchFormEl.dispatchEvent({ type: 'submit', preventDefault() {} });
  assert.equal(elements.watchErrorEl.hidden, false);
  assert.equal(elements.watchErrorEl.textContent, t('meeting.watchErrorInvalidUrl'));
  for (const name of ['YouTube', 'Vimeo', 'Loom', 'Figma', 'Miro', 'Google Docs']) {
    assert.ok(
      elements.watchErrorEl.textContent.includes(name),
      `expected error message to mention ${name}`,
    );
  }
  assert.equal(elements.watchUrlInputEl.getAttribute('aria-invalid'), 'true');
  assert.equal(elements.watchUrlInputEl.getAttribute('aria-describedby'), 'meeting-watch-error');
  assert.equal(doc.activeElement, elements.watchUrlInputEl);
  assert.equal(assertiveAnnouncements.length, 1);
  assert.equal(assertiveAnnouncements[0].text, t('meeting.watchErrorInvalidUrl'));
  assert.equal(assertiveAnnouncements[0].opts.dedupeKey, 'meeting-watch-error');
  assert.notEqual(assertiveAnnouncements[0].opts.dedupeKey, MEETING_WATCH_ANNOUNCE_KEY);

  // 2. Typing into the URL input clears ARIA error attributes and resets dedupeKey without announcing.
  elements.watchUrlInputEl.value = 'https://youtu.be/dQw4w9WgXcQ';
  elements.watchUrlInputEl.dispatchEvent({ type: 'input' });
  assert.equal(elements.watchErrorEl.hidden, true);
  assert.equal(elements.watchErrorEl.textContent, '');
  assert.equal(elements.watchUrlInputEl.getAttribute('aria-invalid'), null);
  assert.equal(elements.watchUrlInputEl.getAttribute('aria-describedby'), null);
  assert.equal(assertiveAnnouncements.length, 1);
  assert.ok(resetKeys.includes('meeting-watch-error'));
  assert.ok(!resetKeys.includes(MEETING_WATCH_ANNOUNCE_KEY));

  // 3. Re-trigger error, then reset runtime -> clears error state and resets dedupeKey without announcing.
  elements.watchUrlInputEl.value = 'not-a-url';
  elements.watchFormEl.dispatchEvent({ type: 'submit', preventDefault() {} });
  assert.equal(elements.watchUrlInputEl.getAttribute('aria-invalid'), 'true');
  assert.equal(assertiveAnnouncements.length, 2);

  resetKeys.length = 0;
  runtime.reset();
  assert.equal(elements.watchErrorEl.hidden, true);
  assert.equal(elements.watchErrorEl.textContent, '');
  assert.equal(elements.watchUrlInputEl.getAttribute('aria-invalid'), null);
  assert.equal(elements.watchUrlInputEl.getAttribute('aria-describedby'), null);
  assert.equal(assertiveAnnouncements.length, 2);
  assert.ok(resetKeys.includes('meeting-watch-error'));

  // 4. Headless / null announcer still updates ARIA and visible error state safely, and video load clears it.
  const domNoAnnouncer = createFocusAwareWatchDom();
  let watchState = createIdleMeetingWatch();
  const controller = createPrivateZoneHudController({
    ...domNoAnnouncer.elements,
    slideReaderEl: domNoAnnouncer.elements.reader,
    getWatch: () => watchState,
    announcer: null,
    t,
    localizeSpot,
  });
  controller.setWatchError('Invalid URL');
  assert.equal(domNoAnnouncer.elements.watchErrorEl.hidden, false);
  assert.equal(domNoAnnouncer.elements.watchErrorEl.textContent, 'Invalid URL');
  assert.equal(domNoAnnouncer.elements.watchUrlInputEl.getAttribute('aria-invalid'), 'true');
  assert.equal(
    domNoAnnouncer.elements.watchUrlInputEl.getAttribute('aria-describedby'),
    'meeting-watch-error',
  );

  watchState = {
    status: 'playing',
    videoId: 'dQw4w9WgXcQ',
    title: 'Demo',
    positionSec: 0,
    durationSec: 120,
    updatedAtMs: 1000,
  };
  controller.setActiveZone(consejo);
  assert.equal(domNoAnnouncer.elements.watchErrorEl.hidden, true);
  assert.equal(domNoAnnouncer.elements.watchErrorEl.textContent, '');
  assert.equal(domNoAnnouncer.elements.watchUrlInputEl.getAttribute('aria-invalid'), null);
  assert.equal(domNoAnnouncer.elements.watchUrlInputEl.getAttribute('aria-describedby'), null);
});

test('renderWatch restores focus instead of dropping to document.body when disabling or hiding Watch controls', () => {
  setLocale('en');
  const consejo = spots.find((s) => s.id === 'meeting-consejo');
  assert.ok(consejo);

  const { doc, elements } = createFocusAwareWatchDom();
  let watchState = {
    status: 'playing',
    videoId: 'dQw4w9WgXcQ',
    title: 'Demo Video',
    positionSec: 10,
    durationSec: 120,
    updatedAtMs: 1000,
  };
  let presenter = null;
  let playerSnap = {
    ready: true,
    muted: false,
    volume: 75,
    durationSec: 120,
    currentTimeSec: 10,
    autoplayBlocked: true,
    title: 'Demo Video',
  };
  let focusWorldCalls = 0;

  const controller = createPrivateZoneHudController({
    ...elements,
    slideReaderEl: elements.reader,
    getSlide: () => ({ id: 'slide-1', title: 'Agenda', bullets: [] }),
    getWatch: () => watchState,
    getPresenter: () => presenter,
    getSelfId: () => 'viewer-1',
    getIsRoomHost: () => false,
    getWatchPlayerSnapshot: () => playerSnap,
    focusWorld: () => {
      focusWorldCalls += 1;
    },
    nowFn: () => 1000,
    t,
    localizeSpot,
  });

  controller.setActiveZone(consejo);
  controller.setWatchExpanded(true);
  assert.equal(elements.reader.hidden, false);
  assert.equal(elements.watchAutoplayPromptEl.hidden, false);
  assert.equal(elements.watchClearBtnEl.disabled, false);
  assert.equal(elements.watchPlayBtnEl.disabled, false);
  assert.equal(elements.watchSeekEl.disabled, false);

  // 1. Hiding watchAutoplayPromptEl while Unmute and Play button is focused restores focus to watchUrlInputEl.
  elements.watchUnmutePlayBtnEl.focus();
  assert.equal(doc.activeElement?.id, elements.watchUnmutePlayBtnEl.id);
  playerSnap = { ...playerSnap, autoplayBlocked: false };
  controller.syncWatch(consejo.id);
  assert.equal(elements.watchAutoplayPromptEl.hidden, true);
  assert.equal(doc.activeElement?.id, elements.watchUrlInputEl.id);

  // 2. Disabling watchClearBtnEl, watchPlayBtnEl, and watchSeekEl when video is cleared moves focus to watchUrlInputEl.
  for (const control of [elements.watchClearBtnEl, elements.watchPlayBtnEl, elements.watchSeekEl]) {
    watchState = {
      status: 'playing',
      videoId: 'dQw4w9WgXcQ',
      title: 'Demo Video',
      positionSec: 10,
      durationSec: 120,
      updatedAtMs: 1000,
    };
    controller.syncWatch(consejo.id);
    control.focus();
    assert.equal(doc.activeElement?.id, control.id);

    watchState = createIdleMeetingWatch();
    controller.syncWatch(consejo.id);
    assert.equal(control.disabled, true);
    assert.equal(doc.activeElement?.id, elements.watchUrlInputEl.id);
  }

  // 3. Presenter lock disabling watchUrlInputEl, watchLoadBtnEl, watchClearBtnEl, watchPlayBtnEl, or watchSeekEl
  // keeps focus inside the Watch panel on watchMuteBtnEl.
  for (const control of [
    elements.watchUrlInputEl,
    elements.watchLoadBtnEl,
    elements.watchClearBtnEl,
    elements.watchPlayBtnEl,
    elements.watchSeekEl,
  ]) {
    presenter = null;
    watchState = {
      status: 'playing',
      videoId: 'dQw4w9WgXcQ',
      title: 'Demo Video',
      positionSec: 10,
      durationSec: 120,
      updatedAtMs: 1000,
    };
    controller.syncWatch(consejo.id);
    control.focus();
    assert.equal(doc.activeElement?.id, control.id);

    presenter = { id: 'presenter-2', name: 'Carlos', locked: true };
    controller.syncPresenter(consejo.id);
    assert.equal(control.disabled, true);
    assert.equal(doc.activeElement?.id, elements.watchMuteBtnEl.id);
  }

  // 4. Hiding watchAutoplayPromptEl while presenter-locked restores focus to watchMuteBtnEl (skipping disabled URL/load controls).
  playerSnap = { ...playerSnap, autoplayBlocked: true };
  controller.syncWatch(consejo.id);
  assert.equal(elements.watchAutoplayPromptEl.hidden, false);
  elements.watchUnmutePlayBtnEl.focus();
  playerSnap = { ...playerSnap, autoplayBlocked: false };
  controller.syncWatch(consejo.id);
  assert.equal(elements.watchAutoplayPromptEl.hidden, true);
  assert.equal(doc.activeElement?.id, elements.watchMuteBtnEl.id);

  // 5. Fallback chain: if watchMuteBtnEl is unavailable, focus moves to watchToggleEl; if that is also unavailable, focusWorld runs.
  presenter = null;
  controller.syncPresenter(consejo.id);
  elements.watchMuteBtnEl.hidden = true;
  elements.watchUrlInputEl.focus();
  presenter = { id: 'presenter-2', name: 'Carlos', locked: true };
  controller.syncPresenter(consejo.id);
  assert.equal(doc.activeElement?.id, elements.watchToggleEl.id);

  presenter = null;
  controller.syncPresenter(consejo.id);
  elements.watchToggleEl.hidden = true;
  elements.watchLoadBtnEl.focus();
  presenter = { id: 'presenter-2', name: 'Carlos', locked: true };
  controller.syncPresenter(consejo.id);
  assert.equal(focusWorldCalls, 1);
});

test('Watch HUD switches between interactive and video modes, updates provider chips, exposes external open link, and sends no WS message on invalid URL', async () => {
  await setLocale('en');
  await loadLocaleMessages('en', 'meeting');
  const consejo = spots.find((s) => s.id === 'meeting-consejo');
  assert.ok(consejo);

  const { byId, getElementById, elements } = createFocusAwareWatchDom();
  const makeExtraEl = (id, dataset = {}) => {
    const attrs = new Map();
    const el = {
      id,
      hidden: false,
      disabled: false,
      textContent: '',
      dataset: { ...dataset },
      isConnected: true,
      ownerDocument: elements.reader.ownerDocument,
      childNodes: [],
      contains(node) {
        return node === el;
      },
      setAttribute(k, v) {
        attrs.set(k, String(v));
      },
      getAttribute(k) {
        return attrs.get(k) ?? null;
      },
      focus() {},
    };
    if (id) byId.set(id, el);
    return el;
  };

  const watchProviderChipEls = ['youtube', 'vimeo', 'loom', 'figma', 'miro', 'google_docs'].map(
    (provider) => makeExtraEl('', { watchProvider: provider, active: 'false' }),
  );
  const watchProvidersEl = makeExtraEl('meeting-watch-providers');
  watchProvidersEl.querySelectorAll = () => watchProviderChipEls;
  const watchProviderBadgeEl = makeExtraEl('meeting-watch-provider-badge');
  const watchTitleTextEl = makeExtraEl('meeting-watch-title-text');
  const watchTransportEl = makeExtraEl('meeting-watch-transport');
  const watchSourceEl = makeExtraEl('meeting-watch-source');
  const watchInteractiveBarEl = makeExtraEl('meeting-watch-interactive-bar');
  watchInteractiveBarEl.hidden = true;
  const watchInteractiveSourceEl = makeExtraEl('meeting-watch-interactive-source');
  const watchOpenLinkEl = makeExtraEl('meeting-watch-open-link');

  const sentPackets = [];
  const fakeSocket = {
    readyState: 1,
    send(raw) {
      sentPackets.push(JSON.parse(raw));
    },
  };
  const runtime = createPrivateMeetingRuntime({
    mountSlideReader: () => byId.get('meeting-slide-reader'),
    getElementById,
    getActiveZone: () => consejo,
    getSelf: () => ({
      id: 'self-1',
      name: 'Elena',
      x: consejo.x,
      north: consejo.north,
      floor: consejo.floor,
    }),
    getSocket: () => fakeSocket,
    t,
    localizeSpot,
  });

  runtime.setActiveZone(consejo);

  // Invalid domain triggers inline error and sends NO WebSocket message.
  elements.watchUrlInputEl.value = 'https://not-allowed.example/doc/123';
  elements.watchFormEl.dispatchEvent({ type: 'submit', preventDefault() {} });
  assert.equal(sentPackets.length, 0);
  assert.equal(elements.watchErrorEl.hidden, false);

  // Valid Figma link sends load action with canonical URL.
  elements.watchUrlInputEl.value = 'https://www.figma.com/file/checkout-redesign';
  elements.watchFormEl.dispatchEvent({ type: 'submit', preventDefault() {} });
  assert.equal(sentPackets.length, 1);
  assert.equal(sentPackets[0].type, 'meeting_watch');
  assert.equal(sentPackets[0].action, 'load');
  assert.equal(sentPackets[0].url, 'https://www.figma.com/file/checkout-redesign');

  // Apply server Figma packet -> transport bar hidden, interactive bar & external link shown, Figma chip active.
  runtime.applyPacket({
    type: 'meeting_watch',
    action: 'load',
    spotId: consejo.id,
    actorId: 'self-1',
    actorName: 'Elena',
    watch: {
      status: 'interactive',
      provider: 'figma',
      mode: 'interactive',
      resourceId: 'checkout-redesign',
      embedUrl:
        'https://www.figma.com/embed?embed_host=coco&url=https%3A%2F%2Fwww.figma.com%2Ffile%2Fcheckout-redesign',
      canonicalUrl: 'https://www.figma.com/file/checkout-redesign',
      title: 'Checkout Flow v3',
      positionSec: 0,
      durationSec: 0,
      updatedAtMs: 1000,
    },
    serverNow: 1000,
  });

  assert.equal(watchTransportEl.hidden, true);
  assert.equal(watchInteractiveBarEl.hidden, false);
  assert.equal(watchInteractiveSourceEl.textContent, 'Figma');
  assert.equal(watchOpenLinkEl.hidden, false);
  assert.equal(
    watchOpenLinkEl.getAttribute('href'),
    'https://www.figma.com/file/checkout-redesign',
  );
  assert.equal(watchProviderBadgeEl.textContent, 'Figma ·');
  assert.equal(watchTitleTextEl.textContent, 'Checkout Flow v3');
  assert.equal(elements.watchStatusLabelEl.textContent, t('meeting.watchStatusInteractiveSingle'));
  assert.equal(
    watchProviderChipEls.find((chip) => chip.dataset.watchProvider === 'figma').dataset.active,
    'true',
  );
  assert.equal(
    watchProviderChipEls.find((chip) => chip.dataset.watchProvider === 'youtube').dataset.active,
    'false',
  );

  // Switch to Vimeo video -> transport bar visible, interactive bar hidden, source caption updated to Vimeo.
  runtime.applyPacket({
    type: 'meeting_watch',
    action: 'load',
    spotId: consejo.id,
    actorId: 'self-1',
    actorName: 'Elena',
    watch: {
      status: 'playing',
      provider: 'vimeo',
      mode: 'video',
      resourceId: '123456789',
      embedUrl: 'https://player.vimeo.com/video/123456789?dnt=1',
      canonicalUrl: 'https://vimeo.com/123456789',
      title: 'Demo Walkthrough',
      positionSec: 0,
      durationSec: 120,
      updatedAtMs: 2000,
    },
    serverNow: 2000,
  });

  assert.equal(watchTransportEl.hidden, false);
  assert.equal(watchInteractiveBarEl.hidden, true);
  assert.equal(watchSourceEl.textContent, 'Vimeo');
  assert.equal(
    watchProviderChipEls.find((chip) => chip.dataset.watchProvider === 'vimeo').dataset.active,
    'true',
  );
  assert.equal(
    watchProviderChipEls.find((chip) => chip.dataset.watchProvider === 'figma').dataset.active,
    'false',
  );

  runtime.reset();
});
