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

  // Late joiner receives both active 6-slide custom deck AND slide index 5 (> 4!).
  const lateJoiner = await joinPeer(t, origin, 'Clara');
  assert.equal(lateJoiner.welcome.meetingSlides[CONSEJO.id], 5);
  assert.equal(lateJoiner.welcome.meetingDecks[CONSEJO.id].slides.length, 6);
  assert.equal(lateJoiner.welcome.meetingDecks[CONSEJO.id].title, 'Sprint Review');
  assert.equal(lateJoiner.welcome.meetingDecks[MIRADOR.id], null);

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

test('prepareCustomSlideDeckUpload leaves alt empty by default and normalizes optional descriptions', async () => {
  const imageFiles = [
    {
      name: 'Q3_Revenue-Chart.png',
      type: 'image/png',
      async arrayBuffer() {
        return VALID_PNG_BYTES.buffer.slice(
          VALID_PNG_BYTES.byteOffset,
          VALID_PNG_BYTES.byteOffset + VALID_PNG_BYTES.byteLength,
        );
      },
    },
    {
      name: 'campus_map.webp',
      type: 'image/webp',
      async arrayBuffer() {
        return VALID_WEBP_BYTES.buffer.slice(
          VALID_WEBP_BYTES.byteOffset,
          VALID_WEBP_BYTES.byteOffset + VALID_WEBP_BYTES.byteLength,
        );
      },
    },
  ];

  const defaultPrepared = await prepareCustomSlideDeckUpload(imageFiles);
  assert.equal(defaultPrepared.ok, true);
  assert.equal(defaultPrepared.payload.slides.length, 2);
  assert.equal(defaultPrepared.payload.slides[0].title, 'Q3 Revenue Chart');
  assert.equal(defaultPrepared.payload.slides[0].alt, '');
  assert.equal(defaultPrepared.payload.slides[1].title, 'campus map');
  assert.equal(defaultPrepared.payload.slides[1].alt, '');

  const described = await prepareCustomSlideDeckUpload(imageFiles, {
    descriptions: ['  Bar chart showing Q3 growth\u0007  ', ''],
  });
  assert.equal(described.ok, true);
  assert.equal(described.payload.slides[0].alt, 'Bar chart showing Q3 growth');
  assert.equal(described.payload.slides[1].alt, '');
});

test('renderSlide avoids duplicating slide.title in slideImageEl.alt, preserves focused draft, and restores focus on lock', () => {
  const doc = { activeElement: null };
  const mkEl = (id) => {
    const el = {
      id,
      hidden: false,
      disabled: false,
      textContent: '',
      value: '',
      alt: '',
      src: '',
      dataset: {},
      ownerDocument: doc,
      focusCount: 0,
      attrs: new Map(),
      focus() {
        this.focusCount += 1;
        doc.activeElement = this;
      },
      contains(node) {
        return node === this || (Array.isArray(this.children) && this.children.includes(node));
      },
      setAttribute(k, v) {
        this.attrs.set(k, String(v));
      },
      removeAttribute(k) {
        this.attrs.delete(k);
        if (k === 'src') this.src = '';
      },
      replaceChildren() {},
    };
    return el;
  };

  const slideReaderEl = mkEl('meeting-slide-reader');
  const slideBodyEl = mkEl('meeting-slide-body');
  const slideToggleEl = mkEl('meeting-slide-toggle');
  const slideImageWrapEl = mkEl('meeting-slide-image-wrap');
  const slideImageEl = mkEl('meeting-slide-image');
  const slideTitleEl = mkEl('meeting-slide-title');
  const slideSubtitleEl = mkEl('meeting-slide-subtitle');
  const slideBulletsEl = mkEl('meeting-slide-bullets');
  const slideFooterEl = mkEl('meeting-slide-footer');
  const slideDeckUploadEl = mkEl('meeting-slide-deck-upload');
  const slideDeckResetEl = mkEl('meeting-slide-deck-reset');
  const slideAltFormEl = mkEl('meeting-slide-alt-form');
  const slideAltInputEl = mkEl('meeting-slide-alt-input');
  const slideAltSaveEl = mkEl('meeting-slide-alt-save');
  slideAltFormEl.children = [slideAltInputEl, slideAltSaveEl];

  let activeSlide = {
    spotId: CONSEJO.id,
    index: 0,
    total: 2,
    kind: 'image',
    title: 'Architecture Diagram',
    subtitle: '',
    bullets: [],
    url: '/api/rooms/main/meeting-spots/meeting-consejo/deck/d1/assets/a1',
    alt: '',
    footer: 'SLIDE 1 / 2',
    isCustomDeck: true,
  };
  let presenterLock = null;

  const controller = createPrivateZoneHudController({
    slideReaderEl,
    slideBodyEl,
    slideToggleEl,
    slideImageWrapEl,
    slideImageEl,
    slideTitleEl,
    slideSubtitleEl,
    slideBulletsEl,
    slideFooterEl,
    slideAltFormEl,
    slideAltInputEl,
    slideAltSaveEl,
    slideDeckUploadEl,
    slideDeckResetEl,
    getSlide: () => activeSlide,
    getPresenter: () => presenterLock,
    getSelfId: () => 'p1',
  });

  // Empty alt renders alt="" instead of repeating slide.title.
  controller.setActiveZone(CONSEJO);
  assert.equal(slideTitleEl.textContent, 'Architecture Diagram');
  assert.equal(slideImageEl.alt, '');
  assert.equal(slideAltFormEl.hidden, false);
  assert.equal(slideAltInputEl.disabled, false);
  assert.equal(slideAltSaveEl.disabled, false);

  // Alt identical to slide.title also renders alt="" to avoid duplicate announcements.
  activeSlide = { ...activeSlide, alt: 'Architecture Diagram' };
  controller.syncSlide(CONSEJO.id);
  assert.equal(slideImageEl.alt, '');

  // Meaningful alt different from slide.title is applied to slideImageEl.alt.
  activeSlide = { ...activeSlide, alt: 'Three services connected to a shared cache' };
  controller.syncSlide(CONSEJO.id);
  assert.equal(slideImageEl.alt, 'Three services connected to a shared cache');
  assert.equal(slideAltInputEl.value, 'Three services connected to a shared cache');

  // Unsaved draft text is preserved while #meeting-slide-alt-input holds focus.
  doc.activeElement = slideAltInputEl;
  slideAltInputEl.value = 'Draft edit in progress';
  controller.syncSlide(CONSEJO.id);
  assert.equal(slideAltInputEl.value, 'Draft edit in progress');

  // When another presenter locks controls, alt form hides/disables and restores focus out of input.
  presenterLock = { presenterId: 'p2', presenterName: 'Beto' };
  controller.syncPresenter(CONSEJO.id);
  assert.equal(slideAltFormEl.hidden, true);
  assert.equal(slideAltInputEl.disabled, true);
  assert.equal(slideAltSaveEl.disabled, true);
  assert.notEqual(doc.activeElement, slideAltInputEl);
  assert.equal(doc.activeElement, slideToggleEl);

  // Non-image slides hide the alt editor even when unlocked.
  presenterLock = null;
  activeSlide = {
    spotId: CONSEJO.id,
    index: 1,
    total: 2,
    kind: 'text',
    title: 'Summary',
    subtitle: '',
    bullets: ['Item 1'],
    footer: 'SLIDE 2 / 2',
    isCustomDeck: true,
  };
  controller.syncSlide(CONSEJO.id);
  assert.equal(slideAltFormEl.hidden, true);
  assert.equal(slideAltInputEl.value, '');
});

test('meeting_deck update_alt broadcasts sanitized alt, preserves slide index, hydrates late joiners, and respects presenter lock', async (t) => {
  const { origin } = await startServer(t);
  const presenter = await joinPeer(t, origin, 'Ana');
  const attendee = await joinPeer(t, origin, 'Beto');
  await presenter.teleportToSpot(CONSEJO.id);
  await attendee.teleportToSpot(CONSEJO.id);

  // Upload a 2-slide image deck with empty alt text.
  const uploadRes = await fetch(`${origin}/api/rooms/main/meeting-spots/${CONSEJO.id}/deck`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: origin,
      'X-Coco-Session-Token': presenter.welcome.resumeToken,
    },
    body: JSON.stringify({
      title: 'Charts',
      slides: [
        {
          kind: 'image',
          title: 'Revenue',
          alt: '',
          mimeType: 'image/png',
          data: VALID_PNG_BYTES.toString('base64'),
        },
        {
          kind: 'image',
          title: 'Latency',
          alt: '',
          mimeType: 'image/webp',
          data: VALID_WEBP_BYTES.toString('base64'),
        },
      ],
    }),
  });
  assert.equal(uploadRes.status, 200);
  await attendee.take((m) => m.type === 'meeting_deck' && m.action === 'upload');

  // Advance to slide 1 (Latency).
  presenter.send({ type: 'meeting_slide', action: 'next', spotId: CONSEJO.id });
  const moved = await attendee.take('meeting_slide');
  assert.equal(moved.slideIndex, 1);

  // Update alt text on slide 1 with control chars and excess length (> 200 chars).
  const longAlt = `  P95 latency\u0007 drops from 180ms to 42ms ${'x'.repeat(220)}  `;
  presenter.send({
    type: 'meeting_deck',
    action: 'update_alt',
    spotId: CONSEJO.id,
    slideIndex: 1,
    alt: longAlt,
  });
  const altPacket = await attendee.take(
    (m) => m.type === 'meeting_deck' && m.action === 'update_alt',
  );
  assert.equal(altPacket.slideIndex, 1);
  assert.equal(altPacket.deck.slides[0].alt, '');
  assert.equal(altPacket.deck.slides[1].alt.length, 200);
  assert.ok(altPacket.deck.slides[1].alt.startsWith('P95 latency drops from 180ms to 42ms'));

  // Late joiner receives the updated alt text.
  const lateJoiner = await joinPeer(t, origin, 'Clara');
  assert.equal(lateJoiner.welcome.meetingSlides[CONSEJO.id], 1);
  assert.equal(
    lateJoiner.welcome.meetingDecks[CONSEJO.id].slides[1].alt,
    altPacket.deck.slides[1].alt,
  );

  // Presenter claims lock; attendee's update_alt is blocked while presenter can clear alt to ''.
  presenter.send({ type: 'meeting_slide', action: 'claim', spotId: CONSEJO.id });
  await attendee.take('meeting_presenter');

  attendee.send({
    type: 'meeting_deck',
    action: 'update_alt',
    spotId: CONSEJO.id,
    slideIndex: 1,
    alt: 'Unauthorized overwrite',
  });

  // Presenter clears alt text to mark image decorative; this packet must arrive first (attendee's was dropped).
  presenter.send({
    type: 'meeting_deck',
    action: 'update_alt',
    spotId: CONSEJO.id,
    slideIndex: 1,
    alt: '   ',
  });
  const clearedPacket = await attendee.take(
    (m) => m.type === 'meeting_deck' && m.action === 'update_alt',
  );
  assert.equal(clearedPacket.presenterId, presenter.welcome.self.id);
  assert.equal(clearedPacket.deck.slides[1].alt, '');

  // Verify applyMeetingDeckPacket handles update_alt and emits polite announcement without bell.
  const announcements = [];
  let bellCalls = 0;
  const applied = applyMeetingDeckPacket(altPacket, {
    spots: [CONSEJO],
    self: { id: 'p2', name: 'Beto', x: CONSEJO.x, north: CONSEJO.north, floor: CONSEJO.floor },
    world: {
      setMeetingDeck: (_spotId, deck, idx) => ({
        spotId: CONSEJO.id,
        index: idx,
        total: deck.slides.length,
        kind: 'image',
        title: deck.slides[idx].title,
        alt: deck.slides[idx].alt,
        url: deck.slides[idx].url,
        isCustomDeck: true,
      }),
    },
    playBell: () => {
      bellCalls += 1;
    },
    announcer: {
      announcePolite(msg) {
        announcements.push(msg);
      },
    },
    showToast() {},
  });
  assert.equal(applied, true);
  assert.equal(bellCalls, 0);
  assert.equal(announcements.length, 1);
  assert.match(announcements[0], /Latency/);
  assert.match(announcements[0], /P95 latency/);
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
