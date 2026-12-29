import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { WebSocket } from 'ws';
import { createCityServer } from '../server/index.js';
import {
  detectImageMimeFromMagicBytes,
  MEETING_DECK_MAX_SLIDES,
  MEETING_DECK_MAX_TOTAL_BYTES,
  normalizeMeetingDeckMetadata,
  parseMarkdownSlideDeck,
} from '../shared/meeting.js';
import { spots } from '../shared/navigation.js';
import { MEETING_SLIDE_READER_HTML } from '../src/hud-meeting-reader.js';
import {
  applyMeetingDeckPacket,
  createPrivateMeetingRuntime,
  createPrivateZoneHudController,
  formatMeetingSlideAnnouncement,
  prepareCustomSlideDeckUpload,
} from '../src/hud-meeting-runtime.js';
import { t as translateHud } from '../src/i18n.js';

const CONSEJO = spots.find((s) => s.id === 'meeting-consejo');
const MIRADOR = spots.find((s) => s.id === 'meeting-mirador');

// Minimal valid 1x1 PNG bytes (67 bytes)
const VALID_PNG_BYTES = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64',
);
// Minimal valid JPEG header + EOI
const VALID_JPEG_BYTES = Buffer.from([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0xff, 0xd9,
]);
// Minimal valid WebP RIFF....WEBP header
const VALID_WEBP_BYTES = Buffer.from([
  0x52, 0x49, 0x46, 0x46, 0x14, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x20,
]);

async function startServer(t, roomOptions = {}) {
  const server = createCityServer(null, roomOptions);
  await new Promise((resolve) => server.http.listen(0, '127.0.0.1', resolve));
  const { port } = server.http.address();
  const origin = `http://127.0.0.1:${port}`;
  t.after(() => server.stop());
  return { server, origin, port };
}

async function joinPeer(t, origin, name, roomId = 'main', joinOptions = {}) {
  const url = `${origin.replace('http:', 'ws:')}/room?room=${encodeURIComponent(roomId)}`;
  const ws = new WebSocket(url, { origin });
  const queue = [];
  const waiters = [];
  ws.on('message', (raw) => {
    const msg = JSON.parse(raw.toString('utf8'));
    const idx = waiters.findIndex((w) => w.pred(msg));
    if (idx !== -1) {
      const [w] = waiters.splice(idx, 1);
      clearTimeout(w.timer);
      w.resolve(msg);
    } else {
      queue.push(msg);
    }
  });
  ws.on('error', () => {});
  await new Promise((resolve, reject) => {
    ws.once('open', resolve);
    ws.once('error', reject);
  });
  t.after(() => {
    if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
      ws.close();
    }
  });
  function take(predOrType, timeoutMs = 3000) {
    const pred = typeof predOrType === 'string' ? (m) => m.type === predOrType : predOrType;
    const queuedIdx = queue.findIndex(pred);
    if (queuedIdx !== -1) {
      return Promise.resolve(queue.splice(queuedIdx, 1)[0]);
    }
    return new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error(`Timed out waiting for packet: ${String(predOrType)}`)),
        timeoutMs,
      );
      waiters.push({ pred, resolve, timer });
    });
  }
  ws.send(JSON.stringify({ type: 'join', name, ...joinOptions }));
  const welcome = await take('welcome');
  return {
    ws,
    welcome,
    take,
    send(payload) {
      ws.send(JSON.stringify(payload));
    },
    async teleportToSpot(spotId) {
      ws.send(JSON.stringify({ type: 'teleport', targetType: 'spot', spotId }));
      await take((m) => m.type === 'teleport' && m.spotId === spotId);
    },
  };
}

test('parseMarkdownSlideDeck splits slides by --- and validates slide counts', () => {
  const md = [
    '# Sprint 12 Kickoff',
    '## Goals & Priorities',
    '- Ship custom slide decks',
    '- Verify CSP and memory cleanup',
    '---',
    '# Architecture Review',
    'Same-origin assets + compact WS metadata',
    '* Express upload endpoint',
    '* 768x384 CanvasTexture wall',
    '---',
    'Q&A Session',
    '1. Open questions',
    '2. Next steps',
  ].join('\n');

  const parsed = parseMarkdownSlideDeck(md, { deckTitle: 'Sprint 12' });
  assert.equal(parsed.ok, true);
  assert.equal(parsed.title, 'Sprint 12');
  assert.equal(parsed.slides.length, 3);
  assert.deepEqual(parsed.slides[0], {
    kind: 'text',
    title: 'Sprint 12 Kickoff',
    subtitle: 'Goals & Priorities',
    bullets: ['Ship custom slide decks', 'Verify CSP and memory cleanup'],
  });
  assert.equal(parsed.slides[1].title, 'Architecture Review');
  assert.equal(parsed.slides[1].subtitle, 'Same-origin assets + compact WS metadata');
  assert.deepEqual(parsed.slides[1].bullets, [
    'Express upload endpoint',
    '768x384 CanvasTexture wall',
  ]);
  assert.equal(parsed.slides[2].title, 'Q&A Session');
  assert.deepEqual(parsed.slides[2].bullets, ['Open questions', 'Next steps']);

  const empty = parseMarkdownSlideDeck('   \n---\n   ');
  assert.deepEqual(empty, { ok: false, error: 'deck_empty' });

  const tooMany = parseMarkdownSlideDeck(
    Array.from({ length: MEETING_DECK_MAX_SLIDES + 1 }, (_, i) => `# Slide ${i + 1}`).join(
      '\n---\n',
    ),
  );
  assert.deepEqual(tooMany, { ok: false, error: 'deck_too_many_slides' });
});

test('detectImageMimeFromMagicBytes accepts PNG/JPEG/WebP and rejects SVG/HTML', () => {
  assert.equal(detectImageMimeFromMagicBytes(VALID_PNG_BYTES), 'image/png');
  assert.equal(detectImageMimeFromMagicBytes(VALID_JPEG_BYTES), 'image/jpeg');
  assert.equal(detectImageMimeFromMagicBytes(VALID_WEBP_BYTES), 'image/webp');
  assert.equal(
    detectImageMimeFromMagicBytes(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>')),
    null,
  );
  assert.equal(
    detectImageMimeFromMagicBytes(Buffer.from('<!DOCTYPE html><script>alert(1)</script>')),
    null,
  );
  assert.equal(detectImageMimeFromMagicBytes(Buffer.from('short')), null);
});

test('normalizeMeetingDeckMetadata only accepts safe same-origin deck asset URLs', () => {
  const valid = normalizeMeetingDeckMetadata({
    id: 'deck-1',
    title: 'Diagrams',
    slides: [
      {
        kind: 'image',
        title: 'Arch',
        alt: 'System diagram',
        url: '/api/rooms/main/meeting-spots/meeting-consejo/deck/deck-1/assets/asset-1',
      },
      {
        kind: 'image',
        title: 'Evil',
        alt: 'External',
        url: 'https://evil.example/x.png',
      },
    ],
  });
  assert.equal(valid.slides.length, 1);
  assert.equal(valid.slides[0].title, 'Arch');
  assert.equal(valid.slides[0].alt, 'System diagram');
});

test('Markdown deck upload syncs across peers, cycles exact slide count, and hydrates late joiners', async (t) => {
  const { origin } = await startServer(t);
  const presenter = await joinPeer(t, origin, 'Ana');
  const attendee = await joinPeer(t, origin, 'Beto');
  await presenter.teleportToSpot(CONSEJO.id);
  await attendee.teleportToSpot(CONSEJO.id);

  const markdown = Array.from(
    { length: 6 },
    (_, i) => `# Custom Slide ${i + 1}\n- Bullet ${i + 1}`,
  ).join('\n---\n');

  const uploadRes = await fetch(`${origin}/api/rooms/main/meeting-spots/${CONSEJO.id}/deck`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: origin,
      'X-Coco-Session-Token': presenter.welcome.resumeToken,
    },
    body: JSON.stringify({ title: 'Sprint Review', markdown }),
  });
  assert.equal(uploadRes.status, 200);
  const uploadBody = await uploadRes.json();
  assert.equal(uploadBody.deck.slides.length, 6);
  assert.equal(uploadBody.slideIndex, 0);

  const deckPacket = await attendee.take('meeting_deck');
  assert.equal(deckPacket.action, 'upload');
  assert.equal(deckPacket.spotId, CONSEJO.id);
  assert.equal(deckPacket.deck.slides.length, 6);
  assert.equal(deckPacket.slideIndex, 0);

  // Cycle backward from 0 -> should wrap to index 5 (6th slide), NOT 3!
  presenter.send({ type: 'meeting_slide', action: 'prev', spotId: CONSEJO.id });
  const wrappedBack = await attendee.take('meeting_slide');
  assert.equal(wrappedBack.slideIndex, 5);

  // Late joiner at default spawn does not receive out-of-range deck metadata in welcome,
  // and hydrates both the 6-slide custom deck and slide index 5 via silent sync on approach.
  const lateJoiner = await joinPeer(t, origin, 'Clara');
  assert.equal(lateJoiner.welcome.meetingSlides[CONSEJO.id], 0);
  assert.equal(lateJoiner.welcome.meetingDecks[CONSEJO.id], null);
  assert.equal(lateJoiner.welcome.meetingDecks[MIRADOR.id], null);
  await lateJoiner.teleportToSpot(CONSEJO.id);
  const lateSync = await lateJoiner.take('meeting_deck');
  assert.equal(lateSync.action, 'sync');
  assert.equal(lateSync.spotId, CONSEJO.id);
  assert.equal(lateSync.slideIndex, 5);
  assert.equal(lateSync.deck.slides.length, 6);
  assert.equal(lateSync.deck.title, 'Sprint Review');

  // Cycle forward from 5 -> wraps back to 0.
  presenter.send({ type: 'meeting_slide', action: 'next', spotId: CONSEJO.id });
  const wrappedFwd = await attendee.take('meeting_slide');
  assert.equal(wrappedFwd.slideIndex, 0);
});

test('image deck upload serves same-origin assets under strict CSP, rejects SVG/oversized without closing WS, and frees memory on replace/reset/close', async (t) => {
  const { server, origin } = await startServer(t);
  const presenter = await joinPeer(t, origin, 'Diego');
  await presenter.teleportToSpot(CONSEJO.id);

  // Reject SVG even if declared as image/png — WS stays open.
  const svgBase64 = Buffer.from(
    '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
  ).toString('base64');
  const svgRes = await fetch(`${origin}/api/rooms/main/meeting-spots/${CONSEJO.id}/deck`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: origin,
      'X-Coco-Session-Token': presenter.welcome.resumeToken,
    },
    body: JSON.stringify({
      title: 'SVG Attack',
      slides: [{ kind: 'image', title: 'Bad', mimeType: 'image/png', data: svgBase64 }],
    }),
  });
  assert.equal(svgRes.status, 415);
  assert.deepEqual(await svgRes.json(), { error: 'unsupported_media_type' });
  assert.equal(presenter.ws.readyState, WebSocket.OPEN);

  // Reject oversized deck (> 5 MB) — WS stays open.
  const oversized = Buffer.alloc(MEETING_DECK_MAX_TOTAL_BYTES + 1024, 0x41);
  VALID_PNG_BYTES.copy(oversized, 0);
  const bigRes = await fetch(`${origin}/api/rooms/main/meeting-spots/${CONSEJO.id}/deck`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: origin,
      'X-Coco-Session-Token': presenter.welcome.resumeToken,
    },
    body: JSON.stringify({
      title: 'Too Big',
      slides: [
        { kind: 'image', title: 'Big', mimeType: 'image/png', data: oversized.toString('base64') },
      ],
    }),
  });
  assert.equal(bigRes.status, 413);
  assert.deepEqual(await bigRes.json(), { error: 'deck_too_large' });
  assert.equal(presenter.ws.readyState, WebSocket.OPEN);

  // Upload valid PNG + WebP deck.
  const imgRes = await fetch(`${origin}/api/rooms/main/meeting-spots/${CONSEJO.id}/deck`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: origin,
      'X-Coco-Session-Token': presenter.welcome.resumeToken,
    },
    body: JSON.stringify({
      title: 'Visual Deck',
      slides: [
        {
          kind: 'image',
          title: 'Slide One',
          alt: 'Architecture diagram',
          mimeType: 'image/png',
          data: VALID_PNG_BYTES.toString('base64'),
        },
        {
          kind: 'image',
          title: 'Slide Two',
          alt: 'Timeline chart',
          mimeType: 'image/webp',
          data: VALID_WEBP_BYTES.toString('base64'),
        },
      ],
    }),
  });
  assert.equal(imgRes.status, 200);
  const { deck } = await imgRes.json();
  assert.equal(deck.slides.length, 2);
  assert.equal(
    server.getMeetingDeckMemoryBytes(),
    VALID_PNG_BYTES.length + VALID_WEBP_BYTES.length,
  );

  // Fetch same-origin asset and verify headers + CSP.
  const assetRes = await fetch(`${origin}${deck.slides[0].url}`);
  assert.equal(assetRes.status, 200);
  assert.equal(assetRes.headers.get('content-type'), 'image/png');
  assert.equal(assetRes.headers.get('x-content-type-options'), 'nosniff');
  assert.match(assetRes.headers.get('content-security-policy') ?? '', /default-src 'self'/);
  const fetchedBytes = Buffer.from(await assetRes.arrayBuffer());
  assert.deepEqual(fetchedBytes, VALID_PNG_BYTES);

  // Presenter exhausted burst=3 (SVG + oversized + valid upload), so next rapid call hits 429 without closing WS.
  const rateLimited = await fetch(`${origin}/api/rooms/main/meeting-spots/${CONSEJO.id}/deck`, {
    method: 'DELETE',
    headers: {
      Origin: origin,
      'X-Coco-Session-Token': presenter.welcome.resumeToken,
    },
  });
  assert.equal(rateLimited.status, 429);
  assert.equal(presenter.ws.readyState, WebSocket.OPEN);

  // Collaborator in the same spot resets via WebSocket -> frees memory and invalidates old asset URL.
  const collaborator = await joinPeer(t, origin, 'Elena');
  await collaborator.teleportToSpot(CONSEJO.id);
  collaborator.send({ type: 'meeting_deck', action: 'reset', spotId: CONSEJO.id });
  const resetPacket = await presenter.take(
    (m) => m.type === 'meeting_deck' && m.action === 'reset',
  );
  assert.equal(resetPacket.deck, null);
  assert.equal(resetPacket.slideIndex, 0);
  assert.equal(server.getMeetingDeckMemoryBytes(), 0);

  const goneRes = await fetch(`${origin}${deck.slides[0].url}`);
  assert.equal(goneRes.status, 404);
});

test('presenter lock blocks non-presenters from uploading or resetting while allowing presenter and room host to reset', async (t) => {
  const { origin } = await startServer(t);
  // Custom room so first joiner (host) has room host privileges.
  const host = await joinPeer(t, origin, 'Host', 'team-sync');
  const presenter = await joinPeer(t, origin, 'Presenter', 'team-sync');
  const attendee = await joinPeer(t, origin, 'Attendee', 'team-sync');
  await host.teleportToSpot(MIRADOR.id);
  await presenter.teleportToSpot(MIRADOR.id);
  await attendee.teleportToSpot(MIRADOR.id);

  // Presenter claims lock.
  presenter.send({ type: 'meeting_slide', action: 'claim', spotId: MIRADOR.id });
  await attendee.take('meeting_presenter');

  // Attendee cannot upload while presenter holds lock.
  const blockedUpload = await fetch(
    `${origin}/api/rooms/team-sync/meeting-spots/${MIRADOR.id}/deck`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: origin,
        'X-Coco-Session-Token': attendee.welcome.resumeToken,
      },
      body: JSON.stringify({ markdown: '# Blocked\n- Nope' }),
    },
  );
  assert.equal(blockedUpload.status, 403);
  assert.deepEqual(await blockedUpload.json(), { error: 'presenter_locked' });

  // Presenter uploads custom deck.
  const okUpload = await fetch(`${origin}/api/rooms/team-sync/meeting-spots/${MIRADOR.id}/deck`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: origin,
      'X-Coco-Session-Token': presenter.welcome.resumeToken,
    },
    body: JSON.stringify({ markdown: '# Slide A\n---\n# Slide B' }),
  });
  assert.equal(okUpload.status, 200);
  await host.take('meeting_deck');

  // Non-presenter attendee cannot reset while locked.
  const blockedReset = await fetch(
    `${origin}/api/rooms/team-sync/meeting-spots/${MIRADOR.id}/deck`,
    {
      method: 'DELETE',
      headers: {
        Origin: origin,
        'X-Coco-Session-Token': attendee.welcome.resumeToken,
      },
    },
  );
  assert.equal(blockedReset.status, 403);

  // Room host CAN reset back to default four festival slides even while presenter holds lock.
  const hostReset = await fetch(`${origin}/api/rooms/team-sync/meeting-spots/${MIRADOR.id}/deck`, {
    method: 'DELETE',
    headers: {
      Origin: origin,
      'X-Coco-Session-Token': host.welcome.resumeToken,
    },
  });
  assert.equal(hostReset.status, 200);
  const resetMsg = await presenter.take((m) => m.type === 'meeting_deck' && m.action === 'reset');
  assert.equal(resetMsg.deck, null);
});

test('createPresentationScreens renders custom text and letterboxed image slides and resets cleanly', async () => {
  const prevDoc = globalThis.document;
  const prevImage = globalThis.Image;
  const drawImageCalls = [];
  const createdImages = [];

  globalThis.Image = class FakeImage {
    constructor() {
      this.naturalWidth = 1600;
      this.naturalHeight = 800;
      this.onload = null;
      this.onerror = null;
      this._src = '';
      createdImages.push(this);
    }
    set src(val) {
      this._src = val;
    }
    get src() {
      return this._src;
    }
  };
  globalThis.document = {
    createElement(tag) {
      assert.equal(tag, 'canvas');
      return {
        width: 0,
        height: 0,
        getContext() {
          return {
            fillStyle: '',
            strokeStyle: '',
            lineWidth: 0,
            font: '',
            createLinearGradient: () => ({ addColorStop() {} }),
            fillRect() {},
            strokeRect() {},
            measureText: (txt) => ({ width: String(txt).length * 8 }),
            fillText() {},
            drawImage(img, dx, dy, dw, dh) {
              drawImageCalls.push({ src: img.src, dx, dy, dw, dh });
            },
          };
        },
      };
    },
  };

  try {
    const { createPresentationScreens } = await import('../src/presentation-screens.js');
    const screens = createPresentationScreens(new THREE.Scene());
    const slide1 = screens.setDeck(CONSEJO.id, {
      id: 'img-deck',
      title: 'Diagrams',
      slides: [
        {
          kind: 'image',
          title: 'Diagram 1',
          alt: 'System diagram',
          url: '/api/rooms/main/meeting-spots/meeting-consejo/deck/img-deck/assets/a1',
        },
        {
          kind: 'text',
          title: 'Notes',
          subtitle: 'Follow-up',
          bullets: ['Action item 1'],
        },
      ],
    });
    assert.equal(slide1.kind, 'image');
    assert.equal(slide1.total, 2);
    assert.equal(slide1.isCustomDeck, true);
    assert.equal(createdImages.length, 1);

    // Simulate image load completion -> triggers letterboxed drawImage on 768x384 canvas.
    createdImages[0].onload();
    assert.equal(drawImageCalls.length, 1);
    assert.ok(drawImageCalls[0].dw <= 712 && drawImageCalls[0].dh <= 296);

    // Step to slide 2 -> text slide; step again -> wraps to 0 (2-slide custom deck).
    const slide2 = screens.stepSlide(CONSEJO.id, 1);
    assert.equal(slide2.kind, 'text');
    assert.equal(slide2.index, 1);
    assert.equal(screens.stepSlide(CONSEJO.id, 1).index, 0);

    // Reset deck returns to 4 built-in festival slides.
    const restored = screens.setDeck(CONSEJO.id, null);
    assert.equal(restored.total, 4);
    assert.equal(restored.isCustomDeck, false);
  } finally {
    globalThis.document = prevDoc;
    globalThis.Image = prevImage;
  }
});

test('HUD renderSlide previews custom image slides, announces deck updates, and prepareCustomSlideDeckUpload rejects SVG', async () => {
  const mkEl = () => ({
    hidden: false,
    disabled: false,
    textContent: '',
    alt: '',
    src: '',
    dataset: {},
    attrs: new Map(),
    setAttribute(k, v) {
      this.attrs.set(k, String(v));
    },
    removeAttribute(k) {
      this.attrs.delete(k);
      if (k === 'src') this.src = '';
    },
    replaceChildren() {},
  });

  const slideReaderEl = mkEl();
  const slideImageWrapEl = mkEl();
  const slideImageEl = mkEl();
  const slideTitleEl = mkEl();
  const slideSubtitleEl = mkEl();
  const slideBulletsEl = mkEl();
  const slideFooterEl = mkEl();
  const slideDeckUploadEl = mkEl();
  const slideDeckResetEl = mkEl();

  const activeSlide = {
    spotId: CONSEJO.id,
    index: 0,
    total: 2,
    kind: 'image',
    title: 'Wireframe',
    subtitle: '',
    bullets: [],
    url: '/api/rooms/main/meeting-spots/meeting-consejo/deck/d1/assets/a1',
    alt: 'Homepage wireframe sketch',
    footer: 'SLIDE 1 / 2',
    isCustomDeck: true,
  };

  const controller = createPrivateZoneHudController({
    slideReaderEl,
    slideImageWrapEl,
    slideImageEl,
    slideTitleEl,
    slideSubtitleEl,
    slideBulletsEl,
    slideFooterEl,
    slideDeckUploadEl,
    slideDeckResetEl,
    getSlide: () => activeSlide,
    getPresenter: () => null,
    getSelfId: () => 'p1',
  });

  controller.setActiveZone(CONSEJO);
  assert.equal(slideImageWrapEl.hidden, false);
  assert.equal(slideImageEl.src, activeSlide.url);
  assert.equal(slideImageEl.alt, 'Homepage wireframe sketch');
  assert.equal(slideDeckResetEl.hidden, false);

  const imgAnnounce = formatMeetingSlideAnnouncement(activeSlide, { t: translateHud });
  assert.match(imgAnnounce, /Wireframe/);
  assert.match(imgAnnounce, /Homepage wireframe sketch/);

  // Apply meeting_deck upload packet and verify announcement.
  const announcements = [];
  const applied = applyMeetingDeckPacket(
    {
      type: 'meeting_deck',
      action: 'upload',
      spotId: CONSEJO.id,
      slideIndex: 0,
      presenterId: 'p1',
      presenterName: 'Ana',
      deck: {
        id: 'd1',
        title: 'Sprint Deck',
        slides: [{ kind: 'text', title: 'Kickoff', subtitle: '', bullets: ['Item 1'] }],
      },
    },
    {
      spots: [CONSEJO],
      self: { id: 'p1', name: 'Ana', x: CONSEJO.x, north: CONSEJO.north, floor: CONSEJO.floor },
      world: {
        setMeetingDeck: (_spotId, deck) => ({
          spotId: CONSEJO.id,
          index: 0,
          total: deck.slides.length,
          kind: 'text',
          title: deck.slides[0].title,
          isCustomDeck: true,
        }),
      },
      announcer: {
        announcePolite(msg) {
          announcements.push(msg);
        },
      },
      showToast() {},
    },
  );
  assert.equal(applied, true);
  assert.equal(announcements.length, 1);

  // prepareCustomSlideDeckUpload rejects SVG files.
  const svgReject = await prepareCustomSlideDeckUpload([
    {
      name: 'evil.svg',
      type: 'image/svg+xml',
      async arrayBuffer() {
        return new ArrayBuffer(0);
      },
    },
  ]);
  assert.deepEqual(svgReject, { ok: false, error: 'unsupported_media_type' });
});

test('MEETING_SLIDE_READER_HTML removes #meeting-slide-deck-input from tab order with hidden and tabindex="-1"', () => {
  const inputMatch = MEETING_SLIDE_READER_HTML.match(
    /<input\b[^>]*id="meeting-slide-deck-input"[^>]*>/,
  );
  assert.ok(inputMatch, 'expected #meeting-slide-deck-input element in MEETING_SLIDE_READER_HTML');
  const inputTag = inputMatch[0];
  assert.match(inputTag, /\bhidden\b/);
  assert.match(inputTag, /\btabindex="-1"/);
  assert.doesNotMatch(inputTag, /\bsr-only\b/);
  assert.match(inputTag, /data-i18n-aria-label="meeting\.deckInputAria"/);
});

test('activating #meeting-slide-deck-upload synchronously triggers #meeting-slide-deck-input.click() and processes change events', async () => {
  const makeInteractiveEl = () => {
    const listeners = new Map();
    return {
      hidden: false,
      disabled: false,
      textContent: '',
      value: 'stale.md',
      files: [],
      dataset: {},
      clickCount: 0,
      addEventListener(type, handler) {
        const list = listeners.get(type) ?? [];
        list.push(handler);
        listeners.set(type, list);
      },
      dispatch(type, event = {}) {
        for (const handler of listeners.get(type) ?? []) {
          handler(event);
        }
      },
      click() {
        this.clickCount += 1;
      },
      setAttribute() {},
      removeAttribute() {},
      replaceChildren() {},
    };
  };

  const slideDeckUploadEl = makeInteractiveEl();
  const slideDeckInputEl = makeInteractiveEl();
  const slideDeckErrorEl = makeInteractiveEl();
  const elements = new Map([
    ['meeting-slide-deck-upload', slideDeckUploadEl],
    ['meeting-slide-deck-input', slideDeckInputEl],
    ['meeting-slide-deck-error', slideDeckErrorEl],
  ]);

  const fetchCalls = [];
  let resolveUpload;
  const uploadFinished = new Promise((resolve) => {
    resolveUpload = resolve;
  });

  createPrivateMeetingRuntime({
    mountSlideReader: () => null,
    getElementById: (id) => elements.get(id) ?? null,
    getActiveZone: () => CONSEJO,
    getSelf: () => ({ id: 'p1', name: 'Ana' }),
    getRoomId: () => 'main',
    getSessionToken: () => 'tok-123',
    fetchFn: async (url, init) => {
      fetchCalls.push({ url, init });
      resolveUpload();
      return {
        ok: true,
        status: 200,
        async json() {
          return { ok: true };
        },
      };
    },
  });

  // Activating the visible upload button clears the input value and synchronously calls input.click().
  slideDeckUploadEl.dispatch('click');
  assert.equal(slideDeckInputEl.value, '');
  assert.equal(slideDeckInputEl.clickCount, 1);

  // Selecting a Markdown file fires the change handler and submits the parsed deck.
  slideDeckInputEl.files = [
    {
      name: 'agenda.md',
      type: 'text/markdown',
      async text() {
        return '# Agenda\n- Item 1';
      },
    },
  ];
  slideDeckInputEl.dispatch('change');
  await uploadFinished;

  assert.equal(fetchCalls.length, 1);
  assert.equal(fetchCalls[0].url, `/api/rooms/main/meeting-spots/${CONSEJO.id}/deck`);
  assert.equal(fetchCalls[0].init.method, 'POST');
  const payload = JSON.parse(fetchCalls[0].init.body);
  assert.equal(payload.title, 'agenda');
  assert.match(payload.markdown, /# Agenda/);
});

test('24-client deck upload and slide flips fan out only to nearby peers and silent sync hydrates approaching and returning peers', async (t) => {
  const { origin } = await startServer(t, {
    maxConnectionsPerIp: 32,
    maxPlayersPerIp: 24,
    teleportIntervalMs: 0,
  });

  const peers = [];
  for (let i = 0; i < 24; i += 1) {
    const peer = await joinPeer(t, origin, `Peer${i + 1}`);
    const received = [];
    peer.ws.on('message', (raw) => {
      const msg = JSON.parse(raw.toString('utf8'));
      if (msg.type === 'meeting_deck' || msg.type === 'meeting_slide') {
        received.push(msg);
      }
    });
    peer.received = received;
    peers.push(peer);
  }

  const [presenter, attendee, ...distant] = peers;
  await presenter.teleportToSpot(CONSEJO.id);
  await attendee.teleportToSpot(CONSEJO.id);

  // Upload a 2-slide image deck at meeting-consejo.
  const uploadRes = await fetch(`${origin}/api/rooms/main/meeting-spots/${CONSEJO.id}/deck`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: origin,
      'X-Coco-Session-Token': presenter.welcome.resumeToken,
    },
    body: JSON.stringify({
      title: 'Scoped Visual Deck',
      slides: [
        {
          kind: 'image',
          title: 'Image 1',
          alt: 'First diagram',
          mimeType: 'image/png',
          data: VALID_PNG_BYTES.toString('base64'),
        },
        {
          kind: 'image',
          title: 'Image 2',
          alt: 'Second diagram',
          mimeType: 'image/webp',
          data: VALID_WEBP_BYTES.toString('base64'),
        },
      ],
    }),
  });
  assert.equal(uploadRes.status, 200);
  const { deck } = await uploadRes.json();

  await presenter.take((m) => m.type === 'meeting_deck' && m.action === 'upload');
  await attendee.take((m) => m.type === 'meeting_deck' && m.action === 'upload');

  // Flip to slide 1.
  presenter.send({ type: 'meeting_slide', action: 'next', spotId: CONSEJO.id });
  assert.equal((await presenter.take('meeting_slide')).slideIndex, 1);
  assert.equal((await attendee.take('meeting_slide')).slideIndex, 1);

  // Sync barrier via chat so any unexpected room-wide packet would have arrived at distant peers.
  presenter.send({ type: 'chat', text: 'fanout-barrier' });
  await distant[distant.length - 1].take('chat');

  const uploadDeliveries = peers.filter((p) =>
    p.received.some((m) => m.type === 'meeting_deck' && m.action === 'upload'),
  ).length;
  const slideDeliveries = peers.filter((p) =>
    p.received.some((m) => m.type === 'meeting_slide'),
  ).length;
  assert.equal(uploadDeliveries, 2, 'Only presenter and nearby attendee should receive upload');
  assert.equal(slideDeliveries, 2, 'Only presenter and nearby attendee should receive slide flip');
  for (const farPeer of distant) {
    assert.equal(farPeer.received.length, 0, 'Distant peer must receive 0 deck/slide packets');
  }

  // Distant peer teleports into meeting-consejo -> receives silent sync with active deck + slide 1.
  const traveler = distant[0];
  await traveler.teleportToSpot(CONSEJO.id);
  const syncIn = await traveler.take((m) => m.type === 'meeting_deck' && m.action === 'sync');
  assert.equal(syncIn.spotId, CONSEJO.id);
  assert.equal(syncIn.slideIndex, 1);
  assert.equal(syncIn.deck.id, deck.id);
  assert.equal(syncIn.deck.slides.length, 2);

  // Traveler leaves for meeting-mirador; presenter resets deck while traveler is away.
  await traveler.teleportToSpot(MIRADOR.id);
  traveler.received.length = 0;
  presenter.send({ type: 'meeting_deck', action: 'reset', spotId: CONSEJO.id });
  await presenter.take((m) => m.type === 'meeting_deck' && m.action === 'reset');
  await attendee.take((m) => m.type === 'meeting_deck' && m.action === 'reset');
  presenter.send({ type: 'chat', text: 'reset-barrier' });
  await traveler.take('chat');
  assert.equal(traveler.received.length, 0, 'Away peer must not receive reset while out of range');

  // Returning to meeting-consejo sends a silent sync with deck: null to restore default slides.
  await traveler.teleportToSpot(CONSEJO.id);
  const syncReset = await traveler.take((m) => m.type === 'meeting_deck' && m.action === 'sync');
  assert.equal(syncReset.spotId, CONSEJO.id);
  assert.equal(syncReset.deck, null);
  assert.equal(syncReset.slideIndex, 0);
});

test('applyMeetingDeckPacket handles action sync silently without bell, toast, celebration, or announcement', () => {
  const bells = [];
  const toasts = [];
  const announcements = [];
  const celebrates = [];
  const worldCalls = [];

  const world = {
    setMeetingDeck(spotId, deck, slideIndex) {
      worldCalls.push({ spotId, deckId: deck?.id ?? null, slideIndex });
      return {
        spotId,
        index: slideIndex,
        total: deck ? deck.slides.length : 4,
        kind: 'text',
        title: deck ? deck.slides[slideIndex].title : 'Default',
        isCustomDeck: Boolean(deck),
      };
    },
    celebrate(kind, x, north, floor) {
      celebrates.push({ kind, x, north, floor });
    },
  };

  const syncedDeck = applyMeetingDeckPacket(
    {
      type: 'meeting_deck',
      action: 'sync',
      spotId: CONSEJO.id,
      slideIndex: 1,
      deck: {
        id: 'sync-deck-1',
        title: 'Synced Deck',
        slides: [
          { kind: 'text', title: 'Slide 1', subtitle: '', bullets: ['A'] },
          { kind: 'text', title: 'Slide 2', subtitle: '', bullets: ['B'] },
        ],
      },
    },
    {
      spots: [CONSEJO],
      self: { id: 'p2', name: 'Beto', x: CONSEJO.x, north: CONSEJO.north, floor: CONSEJO.floor },
      world,
      playBell: () => bells.push(true),
      showToast: (title, detail) => toasts.push({ title, detail }),
      announcer: { announcePolite: (msg) => announcements.push(msg) },
    },
  );
  assert.equal(syncedDeck, true);
  assert.deepEqual(worldCalls, [{ spotId: CONSEJO.id, deckId: 'sync-deck-1', slideIndex: 1 }]);
  assert.equal(bells.length, 0);
  assert.equal(toasts.length, 0);
  assert.equal(announcements.length, 0);
  assert.equal(celebrates.length, 0);

  // Silent reset sync (deck: null) restores defaults without feedback.
  const syncedReset = applyMeetingDeckPacket(
    {
      type: 'meeting_deck',
      action: 'sync',
      spotId: CONSEJO.id,
      slideIndex: 0,
      deck: null,
    },
    {
      spots: [CONSEJO],
      self: { id: 'p2', name: 'Beto', x: CONSEJO.x, north: CONSEJO.north, floor: CONSEJO.floor },
      world,
      playBell: () => bells.push(true),
      showToast: (title, detail) => toasts.push({ title, detail }),
      announcer: { announcePolite: (msg) => announcements.push(msg) },
    },
  );
  assert.equal(syncedReset, true);
  assert.deepEqual(worldCalls[1], { spotId: CONSEJO.id, deckId: null, slideIndex: 0 });
  assert.equal(bells.length, 0);
  assert.equal(toasts.length, 0);
  assert.equal(announcements.length, 0);
  assert.equal(celebrates.length, 0);
});

test('createPresentationScreens defers distant image loads and texture redraws while preserving getSlide metadata', async () => {
  const prevDoc = globalThis.document;
  const prevImage = globalThis.Image;
  const createdImages = [];
  const drawCalls = [];

  globalThis.Image = class FakeImage {
    constructor() {
      this.naturalWidth = 800;
      this.naturalHeight = 400;
      this.onload = null;
      this.onerror = null;
      this._src = '';
      createdImages.push(this);
    }
    set src(val) {
      this._src = val;
    }
    get src() {
      return this._src;
    }
  };
  globalThis.document = {
    createElement(tag) {
      assert.equal(tag, 'canvas');
      return {
        width: 0,
        height: 0,
        getContext() {
          return {
            fillStyle: '',
            strokeStyle: '',
            lineWidth: 0,
            font: '',
            createLinearGradient: () => ({ addColorStop() {} }),
            fillRect() {
              drawCalls.push('fillRect');
            },
            strokeRect() {},
            measureText: (txt) => ({ width: String(txt).length * 8 }),
            fillText() {},
            drawImage() {
              drawCalls.push('drawImage');
            },
          };
        },
      };
    },
  };

  try {
    const { createPresentationScreens } = await import('../src/presentation-screens.js');
    const screens = createPresentationScreens(new THREE.Scene(), undefined, {
      deferOffscreen: true,
    });
    // Viewer at default spawn (>160m from both meeting spots).
    screens.setViewer({ x: 0, north: 3, floor: 0 });
    drawCalls.length = 0;

    const imageDeck = {
      id: 'deferred-img-deck',
      title: 'Deferred Visuals',
      slides: [
        {
          kind: 'image',
          title: 'Big Slide',
          alt: 'Deferred chart',
          url: '/api/rooms/main/meeting-spots/meeting-consejo/deck/deferred-img-deck/assets/a1',
        },
      ],
    };

    const meta = screens.setDeck(CONSEJO.id, imageDeck, 0);
    assert.equal(meta.kind, 'image');
    assert.equal(meta.title, 'Big Slide');
    assert.equal(meta.url, imageDeck.slides[0].url);
    assert.equal(createdImages.length, 0, 'Distant viewer must not start new Image() fetch');
    assert.equal(drawCalls.length, 0, 'Distant viewer must not redraw distant CanvasTexture');

    // getSlide still returns accurate metadata while texture load is deferred.
    const queried = screens.getSlide(CONSEJO.id);
    assert.equal(queried.deckId, 'deferred-img-deck');
    assert.equal(queried.title, 'Big Slide');
    assert.equal(queried.url, imageDeck.slides[0].url);

    // Entering range flushes the dirty screen and initiates the image load.
    screens.setViewer({ x: CONSEJO.x, north: CONSEJO.north, floor: CONSEJO.floor });
    assert.equal(createdImages.length, 1);
    assert.equal(createdImages[0].src, imageDeck.slides[0].url);
    createdImages[0].onload();
    assert.ok(drawCalls.includes('drawImage'));
  } finally {
    globalThis.document = prevDoc;
    globalThis.Image = prevImage;
  }
});

test('unauthenticated and unauthorized deck requests return uniform 401 responses for existing unlisted and nonexistent rooms', async (t) => {
  const { origin } = await startServer(t);
  await joinPeer(t, origin, 'Host', 'secret-standup', { unlisted: true });
  const peerRoomA = await joinPeer(t, origin, 'Alice', 'room-alpha');

  // Confirm the unlisted custom room is hidden from GET /api/rooms.
  const roomsRes = await fetch(`${origin}/api/rooms`);
  assert.equal(roomsRes.status, 200);
  const roomsBody = await roomsRes.json();
  assert.equal(
    roomsBody.rooms.some((r) => r.id === 'secret-standup'),
    false,
  );

  // 1. Missing X-Coco-Session-Token returns 401 unauthorized (with Cache-Control: no-store)
  // identically for an active unlisted room, a nonexistent room, and even malformed JSON / invalid room IDs.
  for (const roomId of ['secret-standup', 'nonexistent-standup', 'INVALID_ROOM']) {
    const delRes = await fetch(`${origin}/api/rooms/${roomId}/meeting-spots/${CONSEJO.id}/deck`, {
      method: 'DELETE',
    });
    assert.equal(delRes.status, 401);
    assert.equal(delRes.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await delRes.json(), { error: 'unauthorized' });

    const postRes = await fetch(`${origin}/api/rooms/${roomId}/meeting-spots/${CONSEJO.id}/deck`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });
    assert.equal(postRes.status, 401);
    assert.equal(postRes.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await postRes.json(), { error: 'unauthorized' });
  }

  // Missing token is rejected before JSON body parsing, so invalid JSON still yields 401.
  const malformedNoToken = await fetch(
    `${origin}/api/rooms/secret-standup/meeting-spots/${CONSEJO.id}/deck`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{not-valid-json',
    },
  );
  assert.equal(malformedNoToken.status, 401);
  assert.equal(malformedNoToken.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await malformedNoToken.json(), { error: 'unauthorized' });

  // 2. Fake session token or a valid peer's token from room A returns identical 401 unauthorized
  // for both an active unlisted room (room C) and a nonexistent room (room B).
  for (const token of ['fake-session-token', peerRoomA.welcome.resumeToken]) {
    for (const roomId of ['secret-standup', 'nonexistent-standup']) {
      const delRes = await fetch(`${origin}/api/rooms/${roomId}/meeting-spots/${CONSEJO.id}/deck`, {
        method: 'DELETE',
        headers: { 'X-Coco-Session-Token': token },
      });
      assert.equal(delRes.status, 401);
      assert.equal(delRes.headers.get('cache-control'), 'no-store');
      assert.deepEqual(await delRes.json(), { error: 'unauthorized' });

      const postRes = await fetch(
        `${origin}/api/rooms/${roomId}/meeting-spots/${CONSEJO.id}/deck`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Coco-Session-Token': token,
          },
          body: '{}',
        },
      );
      assert.equal(postRes.status, 401);
      assert.equal(postRes.headers.get('cache-control'), 'no-store');
      assert.deepEqual(await postRes.json(), { error: 'unauthorized' });
    }
  }

  // 3. Syntactically invalid room ID with a present session token still returns 400 invalid_room.
  const invalidRoomRes = await fetch(
    `${origin}/api/rooms/INVALID_ROOM/meeting-spots/${CONSEJO.id}/deck`,
    {
      method: 'DELETE',
      headers: { 'X-Coco-Session-Token': peerRoomA.welcome.resumeToken },
    },
  );
  assert.equal(invalidRoomRes.status, 400);
  assert.equal(invalidRoomRes.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await invalidRoomRes.json(), { error: 'invalid_room' });
});
