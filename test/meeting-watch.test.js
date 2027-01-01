import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import http from 'node:http';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { createCityServer } from '../server/index.js';
import {
  buildYouTubeEmbedUrl,
  computeMeetingWatchPositionSec,
  createIdleMeetingWatch,
  formatMeetingWatchTime,
  MEETING_WATCH_DRIFT_THRESHOLD_SEC,
  MEETING_WATCH_ORIGIN,
  normalizeMeetingWatch,
  parseYouTubeVideoId,
  validateMeetingWatchAction,
} from '../shared/meeting.js';
import { MEETING_SLIDE_READER_HTML } from '../src/hud-meeting-reader.js';
import {
  applyMeetingWatchPacket,
  createPrivateZoneHudController,
} from '../src/hud-meeting-runtime.js';
import { createMeetingWatchPlayer, YT_PLAYER_STATES } from '../src/meeting-watch.js';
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
    validateMeetingWatchAction({ action: 'load', url: 'https://vimeo.com/1' }).ok,
    false,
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

test('server Content-Security-Policy allows only single-origin YouTube frame-src and preserves frame-ancestors and object-src', async (t) => {
  const server = createCityServer(null);
  server.http.listen(0, '127.0.0.1');
  await once(server.http, 'listening');
  t.after(() => {
    if (server.http.listening) return server.stop();
  });

  const res = await httpGet(server.http.address().port, '/api/rooms');
  assert.equal(res.status, 200);
  const csp = String(res.headers['content-security-policy'] ?? '');
  assert.match(csp, /(?:^|;\s*)frame-src https:\/\/www\.youtube-nocookie\.com(?:;|$)/);
  assert.match(csp, /(?:^|;\s*)frame-ancestors 'none'(?:;|$)/);
  assert.match(csp, /(?:^|;\s*)object-src 'none'(?:;|$)/);
  assert.match(csp, /(?:^|;\s*)script-src 'self' 'wasm-unsafe-eval'(?:;|$)/);
  assert.doesNotMatch(csp, /youtube\.com/);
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

  // Invalid non-YouTube URL -> rejected.
  presenter.send({
    type: 'meeting_watch',
    action: 'load',
    spotId: 'meeting-consejo',
    url: 'https://vimeo.com/123456',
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
        playerState: YT_PLAYER_STATES.PLAYING,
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
    /id="meeting-watch-iframe"[^>]*referrerpolicy="strict-origin-when-cross-origin"/,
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
