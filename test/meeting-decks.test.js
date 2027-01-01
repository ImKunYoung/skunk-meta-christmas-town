import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import * as THREE from 'three';
import { createIpRateLimiter } from '../server/room.js';
import {
  detectImageMimeFromMagicBytes,
  MEETING_DECK_MAX_MARKDOWN_BYTES,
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
import { createSlideImageLoader } from '../src/slide-image-loader.js';
import { VALID_JPEG_BYTES, VALID_PNG_BYTES, VALID_WEBP_BYTES } from './helpers/image-fixtures.js';
import { buildMeetingDeckFormData } from './helpers/multipart-fixtures.js';
import { joinRoomClient, startRoomServer, teleportToSpot } from './helpers/room-ws-harness.js';

const CONSEJO = spots.find((s) => s.id === 'meeting-consejo');
const MIRADOR = spots.find((s) => s.id === 'meeting-mirador');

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
  const { origin } = await startRoomServer(t);
  const presenter = await joinRoomClient(t, origin, 'Ana');
  const attendee = await joinRoomClient(t, origin, 'Beto');
  await teleportToSpot(presenter, CONSEJO.id, { matchSpotId: true });
  await teleportToSpot(attendee, CONSEJO.id, { matchSpotId: true });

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

  const deckPacket = await attendee.nextPacket('meeting_deck');
  assert.equal(deckPacket.action, 'upload');
  assert.equal(deckPacket.spotId, CONSEJO.id);
  assert.equal(deckPacket.deck.slides.length, 6);
  assert.equal(deckPacket.slideIndex, 0);

  // Cycle backward from 0 -> should wrap to index 5 (6th slide), NOT 3!
  presenter.send({ type: 'meeting_slide', action: 'prev', spotId: CONSEJO.id });
  const wrappedBack = await attendee.nextPacket('meeting_slide');
  assert.equal(wrappedBack.slideIndex, 5);

  // Late joiner at default spawn does not receive out-of-range deck metadata in welcome,
  // and hydrates both the 6-slide custom deck and slide index 5 via silent sync on approach.
  const lateJoiner = await joinRoomClient(t, origin, 'Clara');
  assert.equal(lateJoiner.welcome.meetingSlides[CONSEJO.id], 0);
  assert.equal(lateJoiner.welcome.meetingDecks[CONSEJO.id], null);
  assert.equal(lateJoiner.welcome.meetingDecks[MIRADOR.id], null);
  await teleportToSpot(lateJoiner, CONSEJO.id, { matchSpotId: true });
  const lateSync = await lateJoiner.nextPacket('meeting_deck');
  assert.equal(lateSync.action, 'sync');
  assert.equal(lateSync.spotId, CONSEJO.id);
  assert.equal(lateSync.slideIndex, 5);
  assert.equal(lateSync.deck.slides.length, 6);
  assert.equal(lateSync.deck.title, 'Sprint Review');

  // Cycle forward from 5 -> wraps back to 0.
  presenter.send({ type: 'meeting_slide', action: 'next', spotId: CONSEJO.id });
  const wrappedFwd = await attendee.nextPacket('meeting_slide');
  assert.equal(wrappedFwd.slideIndex, 0);
});

test('image deck upload serves same-origin assets under strict CSP, rejects SVG/oversized without closing WS, and frees memory on replace/reset/close', async (t) => {
  const { server, origin } = await startRoomServer(t);
  const presenter = await joinRoomClient(t, origin, 'Diego');
  await teleportToSpot(presenter, CONSEJO.id, { matchSpotId: true });

  // Reject SVG even if declared as image/png — WS stays open.
  const svgBytes = Buffer.from(
    '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
  );
  const svgRes = await fetch(`${origin}/api/rooms/main/meeting-spots/${CONSEJO.id}/deck`, {
    method: 'POST',
    headers: {
      Origin: origin,
      'X-Coco-Session-Token': presenter.welcome.resumeToken,
    },
    body: buildMeetingDeckFormData({
      title: 'SVG Attack',
      slides: [{ kind: 'image', title: 'Bad', mimeType: 'image/png', bytes: svgBytes }],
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
      Origin: origin,
      'X-Coco-Session-Token': presenter.welcome.resumeToken,
    },
    body: buildMeetingDeckFormData({
      title: 'Too Big',
      slides: [{ kind: 'image', title: 'Big', mimeType: 'image/png', bytes: oversized }],
    }),
  });
  assert.equal(bigRes.status, 413);
  assert.deepEqual(await bigRes.json(), { error: 'deck_too_large' });
  assert.equal(presenter.ws.readyState, WebSocket.OPEN);

  // Upload valid PNG + WebP deck.
  const imgRes = await fetch(`${origin}/api/rooms/main/meeting-spots/${CONSEJO.id}/deck`, {
    method: 'POST',
    headers: {
      Origin: origin,
      'X-Coco-Session-Token': presenter.welcome.resumeToken,
    },
    body: buildMeetingDeckFormData({
      title: 'Visual Deck',
      slides: [
        {
          kind: 'image',
          title: 'Slide One',
          alt: 'Architecture diagram',
          mimeType: 'image/png',
          bytes: VALID_PNG_BYTES,
        },
        {
          kind: 'image',
          title: 'Slide Two',
          alt: 'Timeline chart',
          mimeType: 'image/webp',
          bytes: VALID_WEBP_BYTES,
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

  // Fetch same-origin asset with active session token and verify headers + CSP.
  const assetRes = await fetch(`${origin}${deck.slides[0].url}`, {
    headers: {
      Origin: origin,
      'X-Coco-Session-Token': presenter.welcome.resumeToken,
    },
  });
  assert.equal(assetRes.status, 200);
  assert.equal(assetRes.headers.get('content-type'), 'image/png');
  assert.equal(assetRes.headers.get('cache-control'), 'no-store');
  assert.equal(assetRes.headers.get('x-content-type-options'), 'nosniff');
  assert.match(assetRes.headers.get('content-security-policy') ?? '', /default-src 'self'/);
  assert.match(assetRes.headers.get('content-security-policy') ?? '', /img-src 'self' blob:/);
  const fetchedBytes = Buffer.from(await assetRes.arrayBuffer());
  assert.deepEqual(fetchedBytes, VALID_PNG_BYTES);

  // Consume the 3rd burst token (bigRes was aborted at the streaming parser before consuming peer quota).
  const mismatchRes = await fetch(`${origin}/api/rooms/main/meeting-spots/${CONSEJO.id}/deck`, {
    method: 'POST',
    headers: {
      Origin: origin,
      'X-Coco-Session-Token': presenter.welcome.resumeToken,
    },
    body: buildMeetingDeckFormData({
      title: 'Mismatched MIME',
      slides: [{ kind: 'image', title: 'Bad', mimeType: 'image/jpeg', bytes: VALID_PNG_BYTES }],
    }),
  });
  assert.equal(mismatchRes.status, 415);

  // Presenter exhausted burst=3 (SVG + valid upload + mismatched MIME), so next rapid call hits 429 without closing WS.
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
  const collaborator = await joinRoomClient(t, origin, 'Elena');
  await teleportToSpot(collaborator, CONSEJO.id, { matchSpotId: true });
  collaborator.send({ type: 'meeting_deck', action: 'reset', spotId: CONSEJO.id });
  const resetPacket = await presenter.nextPacket(
    (m) => m.type === 'meeting_deck' && m.action === 'reset',
  );
  assert.equal(resetPacket.deck, null);
  assert.equal(resetPacket.slideIndex, 0);
  assert.equal(server.getMeetingDeckMemoryBytes(), 0);

  const goneRes = await fetch(`${origin}${deck.slides[0].url}`, {
    headers: {
      Origin: origin,
      'X-Coco-Session-Token': presenter.welcome.resumeToken,
    },
  });
  assert.equal(goneRes.status, 404);
  assert.equal(goneRes.headers.get('cache-control'), 'no-store');
});

test('meeting deck asset downloads require active room session token, same-origin, and Cache-Control: no-store', async (t) => {
  const { origin } = await startRoomServer(t);
  const host = await joinRoomClient(t, origin, 'Host', { roomId: 'private-board' });
  const guest = await joinRoomClient(t, origin, 'Guest', { roomId: 'private-board' });
  const outsider = await joinRoomClient(t, origin, 'Outsider', { roomId: 'other-room' });
  await teleportToSpot(host, CONSEJO.id, { matchSpotId: true });

  const uploadRes = await fetch(
    `${origin}/api/rooms/private-board/meeting-spots/${CONSEJO.id}/deck`,
    {
      method: 'POST',
      headers: {
        Origin: origin,
        'X-Coco-Session-Token': host.welcome.resumeToken,
      },
      body: buildMeetingDeckFormData({
        title: 'Private Slides',
        slides: [
          {
            kind: 'image',
            title: 'Confidential',
            alt: 'Private room diagram',
            mimeType: 'image/png',
            bytes: VALID_PNG_BYTES,
          },
        ],
      }),
    },
  );
  assert.equal(uploadRes.status, 200);
  const { deck } = await uploadRes.json();
  const assetUrl = deck.slides[0].url;

  // Unauthenticated request -> 401 + Cache-Control: no-store.
  const unauthRes = await fetch(`${origin}${assetUrl}`);
  assert.equal(unauthRes.status, 401);
  assert.equal(unauthRes.headers.get('cache-control'), 'no-store');

  // Cross-origin request even with valid token -> 403 + Cache-Control: no-store.
  const crossOriginRes = await fetch(`${origin}${assetUrl}`, {
    headers: {
      Origin: 'https://evil.example',
      'X-Coco-Session-Token': host.welcome.resumeToken,
    },
  });
  assert.equal(crossOriginRes.status, 403);
  assert.equal(crossOriginRes.headers.get('cache-control'), 'no-store');

  // Token from an active peer in another room -> 401 + Cache-Control: no-store.
  const otherRoomRes = await fetch(`${origin}${assetUrl}`, {
    headers: {
      Origin: origin,
      'X-Coco-Session-Token': outsider.welcome.resumeToken,
    },
  });
  assert.equal(otherRoomRes.status, 401);
  assert.equal(otherRoomRes.headers.get('cache-control'), 'no-store');

  // Active member of the same room (even outside the meeting spot) -> 200 + Cache-Control: no-store.
  const memberRes = await fetch(`${origin}${assetUrl}`, {
    headers: {
      Origin: origin,
      'X-Coco-Session-Token': guest.welcome.resumeToken,
    },
  });
  assert.equal(memberRes.status, 200);
  assert.equal(memberRes.headers.get('cache-control'), 'no-store');
  assert.deepEqual(Buffer.from(await memberRes.arrayBuffer()), VALID_PNG_BYTES);

  // Kick guest from the room -> guest's revoked token must receive 401 + Cache-Control: no-store.
  const guestClosed = new Promise((resolve) => guest.ws.once('close', resolve));
  host.send({ type: 'kick', targetId: guest.welcome.self.id });
  await guest.nextPacket((m) => m.type === 'error' && m.code === 'kicked_by_host');
  await guestClosed;

  const kickedRes = await fetch(`${origin}${assetUrl}`, {
    headers: {
      Origin: origin,
      'X-Coco-Session-Token': guest.welcome.resumeToken,
    },
  });
  assert.equal(kickedRes.status, 401);
  assert.equal(kickedRes.headers.get('cache-control'), 'no-store');

  // Disconnected peer's token must also receive 401 + Cache-Control: no-store.
  const hostClosed = new Promise((resolve) => host.ws.once('close', resolve));
  host.ws.close();
  await hostClosed;

  const disconnectedRes = await fetch(`${origin}${assetUrl}`, {
    headers: {
      Origin: origin,
      'X-Coco-Session-Token': host.welcome.resumeToken,
    },
  });
  assert.equal(disconnectedRes.status, 401);
  assert.equal(disconnectedRes.headers.get('cache-control'), 'no-store');
});

test('presenter lock blocks non-presenters from uploading or resetting while allowing presenter and room host to reset', async (t) => {
  const { origin } = await startRoomServer(t);
  // Custom room so first joiner (host) has room host privileges.
  const host = await joinRoomClient(t, origin, 'Host', { roomId: 'team-sync' });
  const presenter = await joinRoomClient(t, origin, 'Presenter', { roomId: 'team-sync' });
  const attendee = await joinRoomClient(t, origin, 'Attendee', { roomId: 'team-sync' });
  await teleportToSpot(host, MIRADOR.id, { matchSpotId: true });
  await teleportToSpot(presenter, MIRADOR.id, { matchSpotId: true });
  await teleportToSpot(attendee, MIRADOR.id, { matchSpotId: true });

  // Presenter claims lock.
  presenter.send({ type: 'meeting_slide', action: 'claim', spotId: MIRADOR.id });
  await attendee.nextPacket('meeting_presenter');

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
  await host.nextPacket('meeting_deck');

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
  const resetMsg = await presenter.nextPacket(
    (m) => m.type === 'meeting_deck' && m.action === 'reset',
  );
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
    const fetchCalls = [];
    const createdBlobUrls = [];
    const revokedBlobUrls = [];
    let sessionToken = 'expired-token';
    let nextStatus = 401;
    const screens = createPresentationScreens(new THREE.Scene(), undefined, {
      getSessionToken: () => sessionToken,
      fetchFn: async (url, init) => {
        fetchCalls.push({ url, init });
        if (nextStatus !== 200) {
          return { ok: false, status: nextStatus };
        }
        return {
          ok: true,
          status: 200,
          async blob() {
            return new Blob([VALID_PNG_BYTES], { type: 'image/png' });
          },
        };
      },
      createObjectURL: () => {
        const blobUrl = `blob:screen-${createdBlobUrls.length + 1}`;
        createdBlobUrls.push(blobUrl);
        return blobUrl;
      },
      revokeObjectURL: (url) => {
        revokedBlobUrls.push(url);
      },
    });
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
    await new Promise((resolve) => setTimeout(resolve, 0));

    // Initial 401 must not be permanently cached: rejoining with a valid token retries cleanly.
    assert.equal(fetchCalls.length, 1);
    assert.equal(fetchCalls[0].init.headers['X-Coco-Session-Token'], 'expired-token');
    assert.equal(createdImages.length, 0);

    sessionToken = 'active-token';
    nextStatus = 200;
    screens.setSlide(CONSEJO.id, 0);
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(fetchCalls.length, 2);
    assert.equal(fetchCalls[1].init.headers['X-Coco-Session-Token'], 'active-token');
    assert.equal(createdImages.length, 1);
    assert.equal(createdImages[0].src, 'blob:screen-1');

    // Simulate image load completion -> triggers letterboxed drawImage on 1536x708 canvas.
    createdImages[0].onload();
    assert.equal(drawImageCalls.length, 1);
    assert.equal(drawImageCalls[0].src, 'blob:screen-1');
    assert.ok(drawImageCalls[0].dw <= 1448 && drawImageCalls[0].dh <= 572);
    assert.equal(drawImageCalls[0].dw, 1144);
    assert.equal(drawImageCalls[0].dh, 572);

    // Step to slide 2 -> text slide; step again -> wraps to 0 (2-slide custom deck).
    const slide2 = screens.stepSlide(CONSEJO.id, 1);
    assert.equal(slide2.kind, 'text');
    assert.equal(slide2.index, 1);
    assert.equal(screens.stepSlide(CONSEJO.id, 1).index, 0);

    // Reset deck returns to 4 built-in festival slides and revokes cached Blob URL.
    const restored = screens.setDeck(CONSEJO.id, null);
    assert.equal(restored.total, 4);
    assert.equal(restored.isCustomDeck, false);
    assert.deepEqual(revokedBlobUrls, ['blob:screen-1']);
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

  const hudFetchCalls = [];
  const hudRevokedUrls = [];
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
    getSessionToken: () => 'hud-tok-1',
    fetchFn: async (url, init) => {
      hudFetchCalls.push({ url, init });
      return {
        ok: true,
        status: 200,
        async blob() {
          return new Blob([VALID_PNG_BYTES], { type: 'image/png' });
        },
      };
    },
    createObjectURL: () => 'blob:hud-slide-1',
    revokeObjectURL: (url) => {
      hudRevokedUrls.push(url);
    },
  });

  controller.setActiveZone(CONSEJO);
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(slideImageWrapEl.hidden, false);
  assert.equal(hudFetchCalls.length, 1);
  assert.equal(hudFetchCalls[0].url, activeSlide.url);
  assert.equal(hudFetchCalls[0].init.headers['X-Coco-Session-Token'], 'hud-tok-1');
  assert.equal(slideImageEl.src, 'blob:hud-slide-1');
  assert.equal(slideImageEl.alt, 'Homepage wireframe sketch');
  assert.equal(slideDeckResetEl.hidden, false);

  controller.reset();
  assert.deepEqual(hudRevokedUrls, ['blob:hud-slide-1']);
  assert.equal(slideImageEl.src, '');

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

test('POST meeting deck gates auth, room lookup, spot, lock, and rate limit before JSON body parsing', async (t) => {
  const { origin, port } = await startRoomServer(t);

  // Unauthenticated POST with malformed JSON returns 401 unauthorized (not 400 deck_invalid).
  const malformedUnauth = await fetch(`${origin}/api/rooms/main/meeting-spots/${CONSEJO.id}/deck`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: origin,
    },
    body: '{not-valid-json',
  });
  assert.equal(malformedUnauth.status, 401);
  assert.deepEqual(await malformedUnauth.json(), { error: 'unauthorized' });

  // Missing room with a session token and malformed JSON returns uniform 401 unauthorized before body parsing.
  const missingRoom = await fetch(
    `${origin}/api/rooms/no-such-room/meeting-spots/${CONSEJO.id}/deck`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: origin,
        'X-Coco-Session-Token': 'fake-session-token',
      },
      body: '{not-valid-json',
    },
  );
  assert.equal(missingRoom.status, 401);
  assert.deepEqual(await missingRoom.json(), { error: 'unauthorized' });

  // Syntactically invalid room ID with a session token and malformed JSON returns 400 invalid_room before body parsing.
  const invalidRoom = await fetch(
    `${origin}/api/rooms/INVALID_ROOM/meeting-spots/${CONSEJO.id}/deck`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: origin,
        'X-Coco-Session-Token': 'fake-session-token',
      },
      body: '{not-valid-json',
    },
  );
  assert.equal(invalidRoom.status, 400);
  assert.deepEqual(await invalidRoom.json(), { error: 'invalid_room' });

  // Unauthenticated or invalid-token POST declaring an 8.5 MiB or 7.5 MiB body responds immediately with 401
  // without waiting for or buffering the request body (proving deckJsonParser is not invoked).
  function postUnconsumedHeaders(path, declaredContentLength, extraHeaders = {}) {
    return new Promise((resolve, reject) => {
      const req = http.request(
        {
          host: '127.0.0.1',
          port,
          path,
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Content-Length': declaredContentLength,
            Origin: origin,
            ...extraHeaders,
          },
        },
        (res) => {
          const chunks = [];
          res.on('data', (chunk) => chunks.push(chunk));
          res.on('end', () => {
            req.destroy();
            resolve({
              status: res.statusCode,
              body: JSON.parse(Buffer.concat(chunks).toString('utf8')),
            });
          });
        },
      );
      req.on('error', (err) => {
        if (req.res) return;
        reject(err);
      });
      req.flushHeaders();
    });
  }

  const oversize85 = await postUnconsumedHeaders(
    `/api/rooms/main/meeting-spots/${CONSEJO.id}/deck`,
    Math.floor(8.5 * 1024 * 1024),
  );
  assert.equal(oversize85.status, 401);
  assert.deepEqual(oversize85.body, { error: 'unauthorized' });

  const unauth75 = await postUnconsumedHeaders(
    `/api/rooms/main/meeting-spots/${CONSEJO.id}/deck`,
    Math.floor(7.5 * 1024 * 1024),
    { 'X-Coco-Session-Token': 'fake-session-token' },
  );
  assert.equal(unauth75.status, 401);
  assert.deepEqual(unauth75.body, { error: 'unauthorized' });

  // Authenticated peer outside the meeting spot gets 403 not_in_spot before JSON body parsing.
  const outsider = await joinRoomClient(t, origin, 'Outsider');
  const outsideRes = await fetch(`${origin}/api/rooms/main/meeting-spots/${CONSEJO.id}/deck`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: origin,
      'X-Coco-Session-Token': outsider.welcome.resumeToken,
    },
    body: '{not-valid-json',
  });
  assert.equal(outsideRes.status, 403);
  assert.deepEqual(await outsideRes.json(), { error: 'not_in_spot' });
});

test('Markdown deck cap enforces MEETING_DECK_MAX_MARKDOWN_BYTES on server and client', async (t) => {
  const { origin } = await startRoomServer(t);
  const presenter = await joinRoomClient(t, origin, 'Marisol');
  await teleportToSpot(presenter, CONSEJO.id, { matchSpotId: true });

  assert.equal(MEETING_DECK_MAX_MARKDOWN_BYTES, 64 * 1024);

  const oversizedMarkdown = `# Oversized\n${'a'.repeat(MEETING_DECK_MAX_MARKDOWN_BYTES)}`;
  assert.ok(Buffer.byteLength(oversizedMarkdown, 'utf8') > MEETING_DECK_MAX_MARKDOWN_BYTES);

  // Client prepareCustomSlideDeckUpload fails fast via file.size without calling text().
  let textCalled = false;
  const sizeReject = await prepareCustomSlideDeckUpload([
    {
      name: 'huge.md',
      type: 'text/markdown',
      size: MEETING_DECK_MAX_MARKDOWN_BYTES + 1,
      async text() {
        textCalled = true;
        return oversizedMarkdown;
      },
    },
  ]);
  assert.deepEqual(sizeReject, { ok: false, error: 'deck_too_large' });
  assert.equal(textCalled, false);

  // Client prepareCustomSlideDeckUpload also enforces byte length when file.size is absent.
  const textReject = await prepareCustomSlideDeckUpload([
    {
      name: 'huge.md',
      type: 'text/markdown',
      async text() {
        return oversizedMarkdown;
      },
    },
  ]);
  assert.deepEqual(textReject, { ok: false, error: 'deck_too_large' });

  // Server rejects oversized Markdown with HTTP 413 deck_too_large.
  const serverReject = await fetch(`${origin}/api/rooms/main/meeting-spots/${CONSEJO.id}/deck`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: origin,
      'X-Coco-Session-Token': presenter.welcome.resumeToken,
    },
    body: JSON.stringify({ title: 'Too Large MD', markdown: oversizedMarkdown }),
  });
  assert.equal(serverReject.status, 413);
  assert.deepEqual(await serverReject.json(), { error: 'deck_too_large' });

  // Server still accepts Markdown right at the 64 KiB boundary.
  const boundaryPrefix = '# Boundary Deck\n## Subtitle\n- Item 1\n';
  const boundaryMarkdown =
    boundaryPrefix + 'b'.repeat(MEETING_DECK_MAX_MARKDOWN_BYTES - boundaryPrefix.length);
  assert.equal(Buffer.byteLength(boundaryMarkdown, 'utf8'), MEETING_DECK_MAX_MARKDOWN_BYTES);
  const boundaryOk = await fetch(`${origin}/api/rooms/main/meeting-spots/${CONSEJO.id}/deck`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: origin,
      'X-Coco-Session-Token': presenter.welcome.resumeToken,
    },
    body: JSON.stringify({ title: 'Boundary Deck', markdown: boundaryMarkdown }),
  });
  assert.equal(boundaryOk.status, 200);
});

test('parseMarkdownSlideDeck exits early once slide slots fill and preserves exact inline formatting', () => {
  const trailingLines = Array.from(
    { length: 500 },
    (_, i) => `- **Extra ${i}** with _italic_ and \`code\` and [link](https://example.com/${i})`,
  );
  const denseSlide = [
    '# **Sprint** _Goals_',
    '## `API` [Docs](https://example.com)',
    '- Bullet 1 with **bold**',
    '- Bullet 2 with _em_',
    '- Bullet 3 with `inline`',
    '- Bullet 4 with ![img](https://example.com/a.png)',
    '- Bullet 5',
    '- Bullet 6',
    ...trailingLines,
  ].join('\n');

  const bulletOnlySlide = Array.from({ length: 100 }, (_, i) => `- Bullet only ${i + 1}`).join(
    '\n',
  );

  const parsed = parseMarkdownSlideDeck(`${denseSlide}\n---\n${bulletOnlySlide}`);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.slides.length, 2);
  assert.deepEqual(parsed.slides[0], {
    kind: 'text',
    title: 'Sprint Goals',
    subtitle: 'API Docs',
    bullets: [
      'Bullet 1 with bold',
      'Bullet 2 with em',
      'Bullet 3 with inline',
      'Bullet 4 with img',
      'Bullet 5',
      'Bullet 6',
    ],
  });
  assert.deepEqual(parsed.slides[1], {
    kind: 'text',
    title: 'Slide 2',
    subtitle: '',
    bullets: [
      'Bullet only 1',
      'Bullet only 2',
      'Bullet only 3',
      'Bullet only 4',
      'Bullet only 5',
      'Bullet only 6',
    ],
  });
});

test('24-client deck upload and slide flips fan out only to nearby peers and silent sync hydrates approaching and returning peers', async (t) => {
  const { origin } = await startRoomServer(t, {
    maxConnectionsPerIp: 32,
    maxPlayersPerIp: 24,
    teleportIntervalMs: 0,
  });

  const peers = [];
  for (let i = 0; i < 24; i += 1) {
    const peer = await joinRoomClient(t, origin, `Peer${i + 1}`);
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
  await teleportToSpot(presenter, CONSEJO.id, { matchSpotId: true });
  await teleportToSpot(attendee, CONSEJO.id, { matchSpotId: true });

  // Upload a 2-slide image deck at meeting-consejo.
  const uploadRes = await fetch(`${origin}/api/rooms/main/meeting-spots/${CONSEJO.id}/deck`, {
    method: 'POST',
    headers: {
      Origin: origin,
      'X-Coco-Session-Token': presenter.welcome.resumeToken,
    },
    body: buildMeetingDeckFormData({
      title: 'Scoped Visual Deck',
      slides: [
        {
          kind: 'image',
          title: 'Image 1',
          alt: 'First diagram',
          mimeType: 'image/png',
          bytes: VALID_PNG_BYTES,
        },
        {
          kind: 'image',
          title: 'Image 2',
          alt: 'Second diagram',
          mimeType: 'image/webp',
          bytes: VALID_WEBP_BYTES,
        },
      ],
    }),
  });
  assert.equal(uploadRes.status, 200);
  const { deck } = await uploadRes.json();

  await presenter.nextPacket((m) => m.type === 'meeting_deck' && m.action === 'upload');
  await attendee.nextPacket((m) => m.type === 'meeting_deck' && m.action === 'upload');

  // Flip to slide 1.
  presenter.send({ type: 'meeting_slide', action: 'next', spotId: CONSEJO.id });
  assert.equal((await presenter.nextPacket('meeting_slide')).slideIndex, 1);
  assert.equal((await attendee.nextPacket('meeting_slide')).slideIndex, 1);

  // Sync barrier via chat so any unexpected room-wide packet would have arrived at distant peers.
  presenter.send({ type: 'chat', text: 'fanout-barrier' });
  await distant[distant.length - 1].nextPacket('chat');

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
  await teleportToSpot(traveler, CONSEJO.id, { matchSpotId: true });
  const syncIn = await traveler.nextPacket((m) => m.type === 'meeting_deck' && m.action === 'sync');
  assert.equal(syncIn.spotId, CONSEJO.id);
  assert.equal(syncIn.slideIndex, 1);
  assert.equal(syncIn.deck.id, deck.id);
  assert.equal(syncIn.deck.slides.length, 2);

  // Traveler leaves for meeting-mirador; presenter resets deck while traveler is away.
  await teleportToSpot(traveler, MIRADOR.id, { matchSpotId: true });
  traveler.received.length = 0;
  presenter.send({ type: 'meeting_deck', action: 'reset', spotId: CONSEJO.id });
  await presenter.nextPacket((m) => m.type === 'meeting_deck' && m.action === 'reset');
  await attendee.nextPacket((m) => m.type === 'meeting_deck' && m.action === 'reset');
  presenter.send({ type: 'chat', text: 'reset-barrier' });
  await traveler.nextPacket('chat');
  assert.equal(traveler.received.length, 0, 'Away peer must not receive reset while out of range');

  // Returning to meeting-consejo sends a silent sync with deck: null to restore default slides.
  await teleportToSpot(traveler, CONSEJO.id, { matchSpotId: true });
  const syncReset = await traveler.nextPacket(
    (m) => m.type === 'meeting_deck' && m.action === 'sync',
  );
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
  const { sharedSlideImageLoader } = await import('../src/slide-image-loader.js');
  sharedSlideImageLoader.setSessionTokenProvider?.(null);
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

test('starting a custom deck upload moves focus from #meeting-slide-deck-upload to #meeting-slide-toggle before disabling', async () => {
  const events = [];
  const doc = {
    body: { id: 'body', tagName: 'BODY' },
    activeElement: null,
    contains(target) {
      return Boolean(target?.isConnected);
    },
  };
  doc.activeElement = doc.body;

  const makeFocusableEl = (id, tagName = 'BUTTON') => {
    const listeners = new Map();
    let disabled = false;
    const el = {
      id,
      tagName,
      hidden: false,
      inert: false,
      isConnected: true,
      ownerDocument: doc,
      parentElement: null,
      textContent: '',
      value: '',
      files: [],
      dataset: {},
      get disabled() {
        return disabled;
      },
      set disabled(val) {
        disabled = Boolean(val);
        events.push(`${id}.disabled=${disabled}`);
      },
      focus() {
        doc.activeElement = el;
        events.push(`${id}.focus`);
      },
      contains(node) {
        return node === el;
      },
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
      click() {},
      setAttribute() {},
      removeAttribute() {},
      replaceChildren() {},
    };
    return el;
  };

  const slideToggleEl = makeFocusableEl('meeting-slide-toggle', 'BUTTON');
  const slideBodyEl = makeFocusableEl('meeting-slide-body', 'DIV');
  const slideDeckUploadEl = makeFocusableEl('meeting-slide-deck-upload', 'BUTTON');
  const slideDeckInputEl = makeFocusableEl('meeting-slide-deck-input', 'INPUT');
  const slideDeckErrorEl = makeFocusableEl('meeting-slide-deck-error', 'P');
  const worldCanvas = makeFocusableEl('scene', 'CANVAS');

  const elements = new Map([
    ['meeting-slide-toggle', slideToggleEl],
    ['meeting-slide-body', slideBodyEl],
    ['meeting-slide-deck-upload', slideDeckUploadEl],
    ['meeting-slide-deck-input', slideDeckInputEl],
    ['meeting-slide-deck-error', slideDeckErrorEl],
  ]);

  let worldFocusCalls = 0;
  const focusWorld = () => {
    worldFocusCalls += 1;
    worldCanvas.focus();
  };

  let releaseFetch = null;
  let fetchStartedResolve = null;
  let fetchStarted = new Promise((resolve) => {
    fetchStartedResolve = resolve;
  });

  const runtime = createPrivateMeetingRuntime({
    mountSlideReader: () => null,
    getElementById: (id) => elements.get(id) ?? null,
    getActiveZone: () => CONSEJO,
    getSelf: () => ({ id: 'p1', name: 'Ana' }),
    getRoomId: () => 'main',
    getSessionToken: () => 'tok-123',
    focusWorld,
    fetchFn: async () => {
      fetchStartedResolve();
      await new Promise((resolve) => {
        releaseFetch = resolve;
      });
      return {
        ok: true,
        status: 200,
        async json() {
          return { ok: true };
        },
      };
    },
  });
  runtime.setActiveZone(CONSEJO);
  slideBodyEl.hidden = false;

  const makeMarkdownFile = () => [
    {
      name: 'agenda.md',
      type: 'text/markdown',
      async text() {
        return '# Agenda\n- Item 1';
      },
    },
  ];

  // 1. Upload while slideDeckUploadEl is focused moves focus to slideToggleEl BEFORE disabling
  slideDeckUploadEl.focus();
  events.length = 0;
  slideDeckInputEl.files = makeMarkdownFile();
  slideDeckInputEl.dispatch('change');
  await fetchStarted;

  assert.equal(slideDeckUploadEl.disabled, true);
  assert.equal(doc.activeElement, slideToggleEl);
  assert.equal(worldFocusCalls, 0);
  assert.deepEqual(events.slice(0, 2), [
    'meeting-slide-toggle.focus',
    'meeting-slide-deck-upload.disabled=true',
  ]);

  releaseFetch();
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(slideDeckUploadEl.disabled, false);

  // 2. When slideToggleEl is hidden, focus falls back to slideBodyEl
  slideToggleEl.hidden = true;
  fetchStarted = new Promise((resolve) => {
    fetchStartedResolve = resolve;
  });
  slideDeckUploadEl.focus();
  slideDeckInputEl.files = makeMarkdownFile();
  slideDeckInputEl.dispatch('change');
  await fetchStarted;

  assert.equal(slideDeckUploadEl.disabled, true);
  assert.equal(doc.activeElement, slideBodyEl);
  assert.equal(worldFocusCalls, 0);

  releaseFetch();
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(slideDeckUploadEl.disabled, false);

  // 3. When both slideToggleEl and slideBodyEl are hidden, focus falls back to focusWorld
  slideBodyEl.hidden = true;
  fetchStarted = new Promise((resolve) => {
    fetchStartedResolve = resolve;
  });
  slideDeckUploadEl.focus();
  slideDeckInputEl.files = makeMarkdownFile();
  slideDeckInputEl.dispatch('change');
  await fetchStarted;

  assert.equal(slideDeckUploadEl.disabled, true);
  assert.equal(doc.activeElement, worldCanvas);
  assert.equal(worldFocusCalls, 1);

  releaseFetch();
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(slideDeckUploadEl.disabled, false);
});

test('MEETING_SLIDE_READER_HTML moves deck actions out of #meeting-slide-body into collapsible #meeting-deck-panel', () => {
  const bodyStart = MEETING_SLIDE_READER_HTML.indexOf('id="meeting-slide-body"');
  const timerStart = MEETING_SLIDE_READER_HTML.indexOf('id="meeting-timer-body"');
  assert.ok(bodyStart !== -1 && timerStart > bodyStart);
  const slideBodyMarkup = MEETING_SLIDE_READER_HTML.slice(bodyStart, timerStart);

  assert.doesNotMatch(slideBodyMarkup, /meeting-slide-deck-actions/);
  assert.doesNotMatch(slideBodyMarkup, /id="meeting-slide-deck-upload"/);
  assert.doesNotMatch(slideBodyMarkup, /id="meeting-slide-deck-reset"/);
  assert.match(slideBodyMarkup, /id="meeting-slide-deck-attribution"/);

  assert.match(
    MEETING_SLIDE_READER_HTML,
    /id="meeting-deck-toggle"[^>]*aria-expanded="false"[^>]*aria-controls="meeting-deck-panel"/,
  );
  assert.match(MEETING_SLIDE_READER_HTML, /id="meeting-deck-panel"[^>]*\bhidden\b/);
  assert.match(MEETING_SLIDE_READER_HTML, /id="meeting-deck-format-hint"/);
  assert.match(MEETING_SLIDE_READER_HTML, /20 slides, 5 MB/);
  assert.match(MEETING_SLIDE_READER_HTML, /id="meeting-deck-reset-confirm"[^>]*\bhidden\b/);
  assert.match(MEETING_SLIDE_READER_HTML, /id="meeting-slide-deck-reset-confirm"/);
  assert.match(MEETING_SLIDE_READER_HTML, /id="meeting-slide-deck-reset-cancel"/);
});

test('createPresentationScreens exposes deckUpdatedByName for custom decks', async () => {
  const prevDoc = globalThis.document;
  globalThis.document = {
    createElement() {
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
          };
        },
      };
    },
  };
  try {
    const { createPresentationScreens } = await import('../src/presentation-screens.js');
    const screens = createPresentationScreens(new THREE.Scene());
    const slide = screens.setDeck(CONSEJO.id, {
      id: 'deck-attr',
      title: 'Bridge Restoration Plan',
      updatedByName: 'Luis',
      slides: [{ kind: 'text', title: 'Slide One', subtitle: '', bullets: ['Inspection'] }],
    });
    assert.equal(slide.deckTitle, 'Bridge Restoration Plan');
    assert.equal(slide.deckUpdatedByName, 'Luis');
    const resetSlide = screens.setDeck(CONSEJO.id, null);
    assert.equal(resetSlide.deckUpdatedByName, '');
  } finally {
    globalThis.document = prevDoc;
  }
});

test('collapsible deck panel hides from locked-out attendees, displays custom attribution, and requires two-step inline reset confirmation', async () => {
  const makeInteractiveEl = (id, { hidden = false } = {}) => {
    const listeners = new Map();
    const attrs = new Map();
    return {
      id,
      hidden,
      disabled: false,
      textContent: '',
      value: '',
      files: [],
      dataset: {},
      focused: false,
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
      setAttribute(k, v) {
        attrs.set(k, String(v));
      },
      getAttribute(k) {
        return attrs.get(k) ?? null;
      },
      removeAttribute(k) {
        attrs.delete(k);
      },
      focus() {
        this.focused = true;
      },
      replaceChildren() {},
    };
  };

  const els = new Map([
    ['meeting-slide-reader', makeInteractiveEl('meeting-slide-reader', { hidden: true })],
    ['meeting-slide-toggle', makeInteractiveEl('meeting-slide-toggle')],
    ['meeting-slide-body', makeInteractiveEl('meeting-slide-body', { hidden: true })],
    ['meeting-slide-title', makeInteractiveEl('meeting-slide-title')],
    ['meeting-slide-subtitle', makeInteractiveEl('meeting-slide-subtitle')],
    ['meeting-slide-bullets', makeInteractiveEl('meeting-slide-bullets')],
    ['meeting-slide-footer', makeInteractiveEl('meeting-slide-footer')],
    ['meeting-deck-toggle', makeInteractiveEl('meeting-deck-toggle')],
    ['meeting-deck-panel', makeInteractiveEl('meeting-deck-panel', { hidden: true })],
    ['meeting-deck-panel-meta', makeInteractiveEl('meeting-deck-panel-meta')],
    [
      'meeting-slide-deck-attribution',
      makeInteractiveEl('meeting-slide-deck-attribution', { hidden: true }),
    ],
    ['meeting-slide-deck-upload', makeInteractiveEl('meeting-slide-deck-upload')],
    ['meeting-slide-deck-reset', makeInteractiveEl('meeting-slide-deck-reset', { hidden: true })],
    [
      'meeting-deck-reset-confirm',
      makeInteractiveEl('meeting-deck-reset-confirm', { hidden: true }),
    ],
    ['meeting-slide-deck-reset-confirm', makeInteractiveEl('meeting-slide-deck-reset-confirm')],
    ['meeting-slide-deck-reset-cancel', makeInteractiveEl('meeting-slide-deck-reset-cancel')],
    ['meeting-slide-deck-error', makeInteractiveEl('meeting-slide-deck-error', { hidden: true })],
  ]);

  let activeZone = CONSEJO;
  let resetCalls = 0;
  let resetReturnValue = true;
  const toasts = [];
  const customSlide = {
    spotId: CONSEJO.id,
    index: 0,
    total: 3,
    kind: 'text',
    title: 'Upcoming Bridge Restoration',
    subtitle: '',
    bullets: ['Structural inspection begins Monday'],
    footer: 'SLIDE 1 / 3',
    deckId: 'deck-bridge',
    deckTitle: 'Bridge Restoration Plan',
    deckUpdatedByName: 'Luis',
    isCustomDeck: true,
  };

  const runtime = createPrivateMeetingRuntime({
    mountSlideReader: () => els.get('meeting-slide-reader'),
    getElementById: (id) => els.get(id) ?? null,
    getActiveZone: () => activeZone,
    getSelf: () => ({ id: 'self-1', name: 'Ana' }),
    getWorld: () => ({ getMeetingSlide: () => customSlide }),
    triggerMeetingDeckReset: () => {
      resetCalls += 1;
      return resetReturnValue;
    },
    showToast: (title, detail) => toasts.push({ title, detail }),
    t: translateHud,
  });

  runtime.setActiveZone(CONSEJO);
  assert.equal(els.get('meeting-deck-toggle').hidden, false);
  assert.equal(els.get('meeting-deck-panel').hidden, true);
  assert.equal(els.get('meeting-slide-deck-attribution').hidden, false);
  assert.equal(
    els.get('meeting-slide-deck-attribution').textContent,
    'Bridge Restoration Plan · Shared by Luis',
  );
  assert.equal(
    els.get('meeting-deck-panel-meta').textContent,
    'Bridge Restoration Plan · Shared by Luis',
  );

  // Open collapsible Deck panel
  els.get('meeting-deck-toggle').dispatch('click');
  assert.equal(els.get('meeting-deck-panel').hidden, false);
  assert.equal(els.get('meeting-deck-toggle').getAttribute('aria-expanded'), 'true');
  assert.equal(els.get('meeting-slide-deck-reset').hidden, false);
  assert.equal(els.get('meeting-deck-reset-confirm').hidden, true);

  // Clicking Reset deck opens inline confirmation without sending reset
  els.get('meeting-slide-deck-reset').dispatch('click');
  assert.equal(resetCalls, 0);
  assert.equal(els.get('meeting-deck-reset-confirm').hidden, false);
  assert.equal(els.get('meeting-slide-deck-reset').hidden, true);

  // Clicking Cancel closes confirmation without sending reset
  els.get('meeting-slide-deck-reset-cancel').dispatch('click');
  assert.equal(resetCalls, 0);
  assert.equal(els.get('meeting-deck-reset-confirm').hidden, true);
  assert.equal(els.get('meeting-slide-deck-reset').hidden, false);

  // Pressing Escape cancels confirmation first, then closes panel on second Escape
  els.get('meeting-slide-deck-reset').dispatch('click');
  assert.equal(els.get('meeting-deck-reset-confirm').hidden, false);
  els.get('meeting-deck-panel').dispatch('keydown', { key: 'Escape' });
  assert.equal(els.get('meeting-deck-reset-confirm').hidden, true);
  assert.equal(els.get('meeting-deck-panel').hidden, false);
  els.get('meeting-deck-panel').dispatch('keydown', { key: 'Escape' });
  assert.equal(els.get('meeting-deck-panel').hidden, true);

  // Reopen, open confirmation, and close via Deck toggle -> auto-cancels confirmation
  els.get('meeting-deck-toggle').dispatch('click');
  els.get('meeting-slide-deck-reset').dispatch('click');
  assert.equal(els.get('meeting-deck-reset-confirm').hidden, false);
  els.get('meeting-deck-toggle').dispatch('click');
  assert.equal(els.get('meeting-deck-panel').hidden, true);
  assert.equal(els.get('meeting-deck-reset-confirm').hidden, true);

  // Reopen and confirm reset -> invokes triggerMeetingDeckReset once
  els.get('meeting-deck-toggle').dispatch('click');
  els.get('meeting-slide-deck-reset').dispatch('click');
  els.get('meeting-slide-deck-reset-confirm').dispatch('click');
  assert.equal(resetCalls, 1);
  assert.equal(els.get('meeting-deck-reset-confirm').hidden, true);

  // Offline reset displays reset-specific offline error copy
  resetReturnValue = false;
  els.get('meeting-slide-deck-reset').dispatch('click');
  els.get('meeting-slide-deck-reset-confirm').dispatch('click');
  assert.equal(resetCalls, 2);
  assert.equal(els.get('meeting-slide-deck-error').hidden, false);
  assert.equal(
    els.get('meeting-slide-deck-error').textContent,
    translateHud('meeting.deckResetErrorOffline'),
  );

  // Targeted rate-limit error packet renders localized rate-limit error message
  const handled = runtime.applyPacket({
    type: 'meeting_deck',
    action: 'error',
    spotId: CONSEJO.id,
    error: 'rate_limited',
  });
  assert.equal(handled, true);
  assert.equal(
    els.get('meeting-slide-deck-error').textContent,
    translateHud('meeting.deckErrorRateLimited'),
  );
  assert.equal(toasts.at(-1)?.detail, translateHud('meeting.deckErrorRateLimited'));

  // Remote presenter lock hides Deck toggle and closes Deck panel for locked-out attendee
  runtime.applyPacket({
    type: 'meeting_presenter',
    spotId: CONSEJO.id,
    presenterId: 'other-presenter',
    presenterName: 'Luis',
  });
  assert.equal(els.get('meeting-deck-toggle').hidden, true);
  assert.equal(els.get('meeting-deck-panel').hidden, true);
  assert.equal(els.get('meeting-slide-deck-upload').hidden, true);

  // Leaving meeting zone clears panel and attribution
  activeZone = null;
  runtime.setActiveZone(null);
  assert.equal(els.get('meeting-deck-panel').hidden, true);
  assert.equal(els.get('meeting-slide-deck-attribution').hidden, true);
});

test('server handleMeetingDeck sends targeted error packets when locked or rate-limited', async (t) => {
  const { origin } = await startRoomServer(t);
  const presenter = await joinRoomClient(t, origin, 'Ana');
  const attendee = await joinRoomClient(t, origin, 'Beto');
  await teleportToSpot(presenter, CONSEJO.id, { matchSpotId: true });
  await teleportToSpot(attendee, CONSEJO.id, { matchSpotId: true });

  // Presenter claims lock -> attendee reset receives targeted presenter_locked error packet
  presenter.send({ type: 'meeting_slide', action: 'claim', spotId: CONSEJO.id });
  await attendee.nextPacket('meeting_presenter');

  attendee.send({ type: 'meeting_deck', action: 'reset', spotId: CONSEJO.id });
  const lockedErr = await attendee.nextPacket(
    (m) => m.type === 'meeting_deck' && m.action === 'error',
  );
  assert.equal(lockedErr.spotId, CONSEJO.id);
  assert.equal(lockedErr.error, 'presenter_locked');

  // Presenter exhausts deck rate-limit burst (3) -> 4th reset receives targeted rate_limited error packet
  for (let i = 0; i < 3; i += 1) {
    presenter.send({ type: 'meeting_deck', action: 'reset', spotId: CONSEJO.id });
    await presenter.nextPacket((m) => m.type === 'meeting_deck' && m.action === 'reset');
  }
  presenter.send({ type: 'meeting_deck', action: 'reset', spotId: CONSEJO.id });
  const rateLimitErr = await presenter.nextPacket(
    (m) => m.type === 'meeting_deck' && m.action === 'error',
  );
  assert.equal(rateLimitErr.spotId, CONSEJO.id);
  assert.equal(rateLimitErr.error, 'rate_limited');
});

test('meeting.deckResetErrorOffline is localized in both English and Korean', () => {
  assert.equal(
    translateHud('meeting.deckResetErrorOffline', {}, 'en'),
    'Reconnect to the room before resetting the slide deck.',
  );
  const koMsg = translateHud('meeting.deckResetErrorOffline', {}, 'ko');
  assert.match(koMsg, /[가-힣]/);
  assert.notEqual(koMsg, translateHud('meeting.deckErrorOffline', {}, 'ko'));
});

test('unauthenticated and unauthorized deck requests return uniform 401 responses for existing unlisted and nonexistent rooms', async (t) => {
  const { origin } = await startRoomServer(t);
  await joinRoomClient(t, origin, 'Host', {
    roomId: 'secret-standup',
    joinPayload: { unlisted: true },
  });
  const peerRoomA = await joinRoomClient(t, origin, 'Alice', { roomId: 'room-alpha' });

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

test('unauthenticated and unauthorized deck uploads are rejected before JSON body parsing', async (t) => {
  const { origin } = await startRoomServer(t);
  const malformedBody = Buffer.from('{not-json', 'utf8');
  const oversizedBody = Buffer.from(
    `{"title":"probe","markdown":"${'a'.repeat(8 * 1024 * 1024 + 1024)}"}`,
    'utf8',
  );

  // Cross-origin requests still fail with 403 forbidden_origin before auth or parsing.
  const crossOriginRes = await fetch(
    `${origin}/api/rooms/nonexistent-room/meeting-spots/${CONSEJO.id}/deck`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'https://evil.example',
      },
      body: malformedBody,
    },
  );
  assert.equal(crossOriginRes.status, 403);
  assert.equal(crossOriginRes.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await crossOriginRes.json(), { error: 'forbidden_origin' });

  // Nonexistent room with no session token returns uniform 401 before body parsing.
  const missingRoomMalformed = await fetch(
    `${origin}/api/rooms/nonexistent-room/meeting-spots/${CONSEJO.id}/deck`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: malformedBody,
    },
  );
  assert.equal(missingRoomMalformed.status, 401);
  assert.equal(missingRoomMalformed.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await missingRoomMalformed.json(), { error: 'unauthorized' });

  const missingRoomOversized = await fetch(
    `${origin}/api/rooms/nonexistent-room/meeting-spots/${CONSEJO.id}/deck`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: oversizedBody,
    },
  );
  assert.equal(missingRoomOversized.status, 401);
  assert.equal(missingRoomOversized.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await missingRoomOversized.json(), { error: 'unauthorized' });

  // Existing room with no session token returns 401 before body parsing.
  const unauthMalformed = await fetch(`${origin}/api/rooms/main/meeting-spots/${CONSEJO.id}/deck`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: malformedBody,
  });
  assert.equal(unauthMalformed.status, 401);
  assert.equal(unauthMalformed.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await unauthMalformed.json(), { error: 'unauthorized' });

  const unauthOversized = await fetch(`${origin}/api/rooms/main/meeting-spots/${CONSEJO.id}/deck`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: oversizedBody,
  });
  assert.equal(unauthOversized.status, 401);
  assert.equal(unauthOversized.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await unauthOversized.json(), { error: 'unauthorized' });

  // Invalid roomId with a present session token returns 400 invalid_room before body parsing.
  const invalidRoomRes = await fetch(
    `${origin}/api/rooms/bad!room/meeting-spots/${CONSEJO.id}/deck`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Coco-Session-Token': 'invalid-room-probe-token',
      },
      body: malformedBody,
    },
  );
  assert.equal(invalidRoomRes.status, 400);
  assert.equal(invalidRoomRes.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await invalidRoomRes.json(), { error: 'invalid_room' });

  // Authenticated peer outside the meeting spot gets 403 not_in_spot before JSON parsing.
  const outsider = await joinRoomClient(t, origin, 'Outsider');
  const outsideRes = await fetch(`${origin}/api/rooms/main/meeting-spots/${CONSEJO.id}/deck`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: origin,
      'X-Coco-Session-Token': outsider.welcome.resumeToken,
    },
    body: malformedBody,
  });
  assert.equal(outsideRes.status, 403);
  assert.equal(outsideRes.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await outsideRes.json(), { error: 'not_in_spot' });
});

test('per-IP rate limiting throttles repeated unauthenticated deck upload probes', async (t) => {
  const { origin } = await startRoomServer(t, {
    deckUploadIpRateBurst: 3,
    deckUploadIpRateIntervalMs: 60_000,
  });
  const malformedBody = Buffer.from('{not-json', 'utf8');

  for (let i = 0; i < 3; i++) {
    const res = await fetch(`${origin}/api/rooms/main/meeting-spots/${CONSEJO.id}/deck`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: malformedBody,
    });
    assert.equal(res.status, 401);
    assert.deepEqual(await res.json(), { error: 'unauthorized' });
  }

  const throttled = await fetch(`${origin}/api/rooms/main/meeting-spots/${CONSEJO.id}/deck`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: malformedBody,
  });
  assert.equal(throttled.status, 429);
  assert.equal(throttled.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await throttled.json(), { error: 'rate_limited' });
});

test('createIpRateLimiter handles burst, refill, full-bucket pruning, LRU eviction, clear, and disabled limits', () => {
  const disabledInterval = createIpRateLimiter(0, 2, 2);
  assert.equal(disabledInterval.consume('203.0.113.1', 1_000), true);
  assert.equal(disabledInterval.consume('203.0.113.1', 1_000), true);
  assert.equal(disabledInterval.consume('203.0.113.1', 1_000), true);
  disabledInterval.prune(1_000);

  const disabledBurst = createIpRateLimiter(1_000, 0, 2);
  assert.equal(disabledBurst.consume('203.0.113.1', 1_000), true);
  assert.equal(disabledBurst.consume('203.0.113.1', 1_000), true);
  disabledBurst.prune(1_000);

  const limiter = createIpRateLimiter(1_000, 2, 2);

  // IP A spends 1 token (full at t=2000); IP B spends both tokens at t=1500 (0 left, full at t=3500).
  assert.equal(limiter.consume('203.0.113.10', 1_000), true);
  assert.equal(limiter.consume('203.0.113.11', 1_500), true);
  assert.equal(limiter.consume('203.0.113.11', 1_500), true);
  assert.equal(limiter.consume('203.0.113.11', 1_500), false);

  // At t=2000, IP A is refilled to burst while IP B only has 0.5 tokens.
  // Adding IP C at capacity prunes full IP A and preserves throttled IP B.
  assert.equal(limiter.consume('203.0.113.12', 2_000), true);
  assert.equal(limiter.consume('203.0.113.11', 2_000), false);

  // Drain IP C at t=2100 so map order is [IP B (oldest), IP C (most recent)].
  assert.equal(limiter.consume('203.0.113.12', 2_100), true);
  assert.equal(limiter.consume('203.0.113.12', 2_100), false);

  // Adding IP D at capacity evicts LRU IP B while keeping active throttled IP C.
  assert.equal(limiter.consume('203.0.113.13', 2_100), true);
  assert.equal(limiter.consume('203.0.113.12', 2_100), false);
  // Evicted IP B gets a fresh bucket.
  assert.equal(limiter.consume('203.0.113.11', 2_100), true);

  // clear() drops all tracked buckets so throttled IPs can immediately consume again.
  assert.equal(limiter.consume('203.0.113.11', 2_100), true);
  assert.equal(limiter.consume('203.0.113.11', 2_100), false);
  limiter.clear();
  assert.equal(limiter.consume('203.0.113.11', 2_100), true);
});

test('HTTP upload per-IP rate limiter prunes full buckets before LRU eviction and preserves throttled IPs', async (t) => {
  let fakeNow = 600_000;
  t.mock.method(performance, 'now', () => fakeNow);

  const front = new URL('https://district.example:8443');
  const { port } = await startRoomServer(t, {
    publicOrigin: front,
    deckUploadIpRateBurst: 2,
    deckUploadIpRateIntervalMs: 1_000,
    maxDeckUploadIpRateEntries: 2,
  });

  function postDeckProbe(ip) {
    return new Promise((resolve, reject) => {
      const req = http.request(
        {
          host: '127.0.0.1',
          port,
          path: `/api/rooms/main/meeting-spots/${CONSEJO.id}/deck`,
          method: 'POST',
          headers: {
            Host: front.host,
            Origin: front.origin,
            'X-Forwarded-For': ip,
            'Content-Type': 'application/json',
          },
        },
        (res) => {
          const chunks = [];
          res.on('data', (chunk) => chunks.push(chunk));
          res.on('end', () => {
            resolve({
              status: res.statusCode,
              cacheControl: res.headers['cache-control'],
              body: JSON.parse(Buffer.concat(chunks).toString('utf8')),
            });
          });
        },
      );
      req.on('error', reject);
      req.end('{}');
    });
  }

  // Phase 1: Full-bucket pruning before LRU eviction.
  // IP A consumes 1 token (1 left; full after +1000ms).
  assert.equal((await postDeckProbe('203.0.113.90')).status, 401);
  fakeNow += 500;
  // IP B consumes both tokens (0 left; needs +2000ms to be full).
  assert.equal((await postDeckProbe('203.0.113.91')).status, 401);
  assert.equal((await postDeckProbe('203.0.113.91')).status, 401);

  // At +1000ms from IP A's request, IP A is full while IP B has 0.5 tokens.
  fakeNow += 500;
  // IP C arrives at capacity (2/2): IP A is pruned as full, keeping IP B throttled.
  assert.equal((await postDeckProbe('203.0.113.92')).status, 401);

  const ipBThrottled = await postDeckProbe('203.0.113.91');
  assert.equal(ipBThrottled.status, 429);
  assert.equal(ipBThrottled.cacheControl, 'no-store');
  assert.deepEqual(ipBThrottled.body, { error: 'rate_limited' });

  // Phase 2: LRU eviction keeps recently active throttled IP C and evicts oldest IP B.
  fakeNow += 100;
  assert.equal((await postDeckProbe('203.0.113.92')).status, 401);
  const ipCThrottled = await postDeckProbe('203.0.113.92');
  assert.equal(ipCThrottled.status, 429);

  // IP D arrives at capacity: IP B (oldest) is evicted while IP C remains throttled.
  assert.equal((await postDeckProbe('203.0.113.93')).status, 401);

  const ipCStillThrottled = await postDeckProbe('203.0.113.92');
  assert.equal(ipCStillThrottled.status, 429);
  assert.equal(ipCStillThrottled.cacheControl, 'no-store');
  assert.deepEqual(ipCStillThrottled.body, { error: 'rate_limited' });

  // Evicted IP B gets a fresh bucket and passes rate limiting (reaching 401 auth check).
  const ipBFresh = await postDeckProbe('203.0.113.91');
  assert.equal(ipBFresh.status, 401);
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
    slideImageLoader: createSlideImageLoader(),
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
  const { origin } = await startRoomServer(t);
  const presenter = await joinRoomClient(t, origin, 'Ana');
  const attendee = await joinRoomClient(t, origin, 'Beto');
  await teleportToSpot(presenter, CONSEJO.id, { matchSpotId: true });
  await teleportToSpot(attendee, CONSEJO.id, { matchSpotId: true });

  // Upload a 2-slide image deck with empty alt text.
  const uploadRes = await fetch(`${origin}/api/rooms/main/meeting-spots/${CONSEJO.id}/deck`, {
    method: 'POST',
    headers: {
      Origin: origin,
      'X-Coco-Session-Token': presenter.welcome.resumeToken,
    },
    body: buildMeetingDeckFormData({
      title: 'Charts',
      slides: [
        {
          kind: 'image',
          title: 'Revenue',
          alt: '',
          mimeType: 'image/png',
          bytes: VALID_PNG_BYTES,
        },
        {
          kind: 'image',
          title: 'Latency',
          alt: '',
          mimeType: 'image/webp',
          bytes: VALID_WEBP_BYTES,
        },
      ],
    }),
  });
  assert.equal(uploadRes.status, 200);
  await attendee.nextPacket((m) => m.type === 'meeting_deck' && m.action === 'upload');

  // Advance to slide 1 (Latency).
  presenter.send({ type: 'meeting_slide', action: 'next', spotId: CONSEJO.id });
  const moved = await attendee.nextPacket('meeting_slide');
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
  const altPacket = await attendee.nextPacket(
    (m) => m.type === 'meeting_deck' && m.action === 'update_alt',
  );
  assert.equal(altPacket.slideIndex, 1);
  assert.equal(altPacket.deck.slides[0].alt, '');
  assert.equal(altPacket.deck.slides[1].alt.length, 200);
  assert.ok(altPacket.deck.slides[1].alt.startsWith('P95 latency drops from 180ms to 42ms'));

  // Late joiner at default spawn hydrates the updated alt text via silent sync on approach.
  const lateJoiner = await joinRoomClient(t, origin, 'Clara');
  assert.equal(lateJoiner.welcome.meetingSlides[CONSEJO.id], 0);
  assert.equal(lateJoiner.welcome.meetingDecks[CONSEJO.id], null);
  await teleportToSpot(lateJoiner, CONSEJO.id, { matchSpotId: true });
  const lateSync = await lateJoiner.nextPacket('meeting_deck');
  assert.equal(lateSync.action, 'sync');
  assert.equal(lateSync.spotId, CONSEJO.id);
  assert.equal(lateSync.slideIndex, 1);
  assert.equal(lateSync.deck.slides[1].alt, altPacket.deck.slides[1].alt);

  // Presenter claims lock; attendee's update_alt is blocked while presenter can clear alt to ''.
  presenter.send({ type: 'meeting_slide', action: 'claim', spotId: CONSEJO.id });
  await attendee.nextPacket('meeting_presenter');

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
  const clearedPacket = await attendee.nextPacket(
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

test('meeting deck upload validates omitted MIME, disallowed MIME, empty slide, multi-slide cleanup, and JSON/multipart parser limits', async (t) => {
  const { server, origin } = await startRoomServer(t);
  const p1 = await joinRoomClient(t, origin, 'P1');
  const p2 = await joinRoomClient(t, origin, 'P2');
  const p3 = await joinRoomClient(t, origin, 'P3');
  await teleportToSpot(p1, CONSEJO.id, { matchSpotId: true });
  await teleportToSpot(p2, CONSEJO.id, { matchSpotId: true });
  await teleportToSpot(p3, CONSEJO.id, { matchSpotId: true });

  const postDeckJson = (peer, rawBody) =>
    fetch(`${origin}/api/rooms/main/meeting-spots/${CONSEJO.id}/deck`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: origin,
        'X-Coco-Session-Token': peer.welcome.resumeToken,
      },
      body: typeof rawBody === 'string' ? rawBody : JSON.stringify(rawBody),
    });

  const postDeckMultipart = (peer, payload) =>
    fetch(`${origin}/api/rooms/main/meeting-spots/${CONSEJO.id}/deck`, {
      method: 'POST',
      headers: {
        Origin: origin,
        'X-Coco-Session-Token': peer.welcome.resumeToken,
      },
      body: buildMeetingDeckFormData(payload),
    });

  // Malformed JSON -> 400 deck_invalid from JSON body parser middleware.
  const malformedRes = await postDeckJson(p1, '{not-valid-json');
  assert.equal(malformedRes.status, 400);
  assert.deepEqual(await malformedRes.json(), { error: 'deck_invalid' });

  // Oversized JSON body (> 256 KB) -> 413 deck_too_large from JSON body parser middleware.
  const oversizedJson = `{"markdown":"${'a'.repeat(256 * 1024 + 64)}"}`;
  const parserTooLargeRes = await postDeckJson(p1, oversizedJson);
  assert.equal(parserTooLargeRes.status, 413);
  assert.deepEqual(await parserTooLargeRes.json(), { error: 'deck_too_large' });

  // Disallowed declared MIME -> 415 unsupported_media_type.
  const disallowedMimeRes = await postDeckMultipart(p1, {
    title: 'Bad MIME',
    slides: [
      {
        kind: 'image',
        title: 'SVG',
        mimeType: 'image/svg+xml',
        bytes: VALID_PNG_BYTES,
      },
    ],
  });
  assert.equal(disallowedMimeRes.status, 415);
  assert.deepEqual(await disallowedMimeRes.json(), { error: 'unsupported_media_type' });

  // Empty slide bytes -> 400 deck_invalid.
  const emptyDataRes = await postDeckMultipart(p1, {
    title: 'Empty',
    slides: [{ kind: 'image', title: 'Blank', mimeType: 'image/png', bytes: Buffer.alloc(0) }],
  });
  assert.equal(emptyDataRes.status, 400);
  assert.deepEqual(await emptyDataRes.json(), { error: 'deck_invalid' });

  // Base64 image slide over JSON is no longer accepted -> 400 deck_invalid.
  const jsonImageRes = await postDeckJson(p1, {
    title: 'Legacy JSON Image',
    slides: [
      {
        kind: 'image',
        title: 'Legacy',
        mimeType: 'image/png',
        data: VALID_PNG_BYTES.toString('base64'),
      },
    ],
  });
  assert.equal(jsonImageRes.status, 400);
  assert.deepEqual(await jsonImageRes.json(), { error: 'deck_invalid' });

  // Multi-slide failure on slide 2 (mismatched magic bytes) clears slide 1 assets -> 415 and 0 bytes retained.
  const mismatchSlide2Res = await postDeckMultipart(p2, {
    title: 'Partial Fail',
    slides: [
      {
        kind: 'image',
        title: 'Valid Slide',
        mimeType: 'image/png',
        bytes: VALID_PNG_BYTES,
      },
      {
        kind: 'image',
        title: 'Mismatched Slide',
        mimeType: 'image/jpeg',
        bytes: VALID_PNG_BYTES,
      },
    ],
  });
  assert.equal(mismatchSlide2Res.status, 415);
  assert.deepEqual(await mismatchSlide2Res.json(), { error: 'unsupported_media_type' });
  assert.equal(server.getMeetingDeckMemoryBytes(), 0);

  // Omitted mimeType relies on magic bytes detection -> 200.
  const omittedMimeRes = await postDeckMultipart(p3, {
    title: 'Magic Detect',
    slides: [
      {
        kind: 'image',
        title: 'Auto PNG',
        bytes: VALID_PNG_BYTES,
      },
    ],
  });
  assert.equal(omittedMimeRes.status, 200);
  const { deck } = await omittedMimeRes.json();
  assert.equal(deck.slides.length, 1);
  assert.equal(server.getMeetingDeckMemoryBytes(), VALID_PNG_BYTES.length);
  const fetched = await fetch(`${origin}${deck.slides[0].url}`, {
    headers: {
      Origin: origin,
      'X-Coco-Session-Token': p3.welcome.resumeToken,
    },
  });
  assert.equal(fetched.status, 200);
  assert.equal(fetched.headers.get('content-type'), 'image/png');
});

test('MEETING_SLIDE_READER_HTML accepts PDFs and includes inline PDF progress and page-cap markup', () => {
  const inputMatch = MEETING_SLIDE_READER_HTML.match(
    /<input\b[^>]*id="meeting-slide-deck-input"[^>]*>/,
  );
  assert.ok(inputMatch);
  const acceptMatch = inputMatch[0].match(/accept="([^"]+)"/);
  assert.ok(acceptMatch);
  const accepted = acceptMatch[1].split(',');
  for (const token of [
    '.pdf',
    'application/pdf',
    '.md',
    '.markdown',
    'text/markdown',
    'image/png',
    'image/jpeg',
    'image/webp',
  ]) {
    assert.ok(accepted.includes(token), `expected #meeting-slide-deck-input to accept ${token}`);
  }
  for (const id of [
    'meeting-deck-pdf-cap',
    'meeting-deck-pdf-cap-confirm',
    'meeting-deck-pdf-cap-cancel',
    'meeting-deck-pdf-progress',
    'meeting-deck-pdf-bar-track',
    'meeting-deck-pdf-bar-fill',
    'meeting-deck-pdf-cancel',
    'meeting-deck-pdf-truncated',
  ]) {
    assert.ok(
      MEETING_SLIDE_READER_HTML.includes(`id="${id}"`),
      `expected #${id} in MEETING_SLIDE_READER_HTML`,
    );
  }
});

test('prepareCustomSlideDeckUpload rejects mixed selections containing a PDF file', async () => {
  const pdfFile = {
    name: 'slides.pdf',
    type: 'application/pdf',
    async arrayBuffer() {
      return Buffer.from('%PDF-1.7\n').buffer;
    },
  };
  const pngFile = {
    name: 'diagram.png',
    type: 'image/png',
    async arrayBuffer() {
      return VALID_PNG_BYTES.buffer.slice(
        VALID_PNG_BYTES.byteOffset,
        VALID_PNG_BYTES.byteOffset + VALID_PNG_BYTES.byteLength,
      );
    },
  };
  const mdFile = {
    name: 'notes.md',
    type: 'text/markdown',
    async text() {
      return '# Slide 1';
    },
  };

  assert.deepEqual(await prepareCustomSlideDeckUpload([pdfFile, pngFile]), {
    ok: false,
    error: 'pdf_mixed_selection',
  });
  assert.deepEqual(await prepareCustomSlideDeckUpload([pdfFile, mdFile]), {
    ok: false,
    error: 'pdf_mixed_selection',
  });
  assert.deepEqual(await prepareCustomSlideDeckUpload([pdfFile, pdfFile]), {
    ok: false,
    error: 'pdf_mixed_selection',
  });
});

test('meeting runtime renders inline PDF progress, supports mid-render Cancel, >20-page confirm, and localized PDF errors', async () => {
  const makeEl = (id) => {
    const listeners = new Map();
    const attrs = new Map();
    return {
      id,
      hidden: id.includes('pdf') || id.includes('error'),
      disabled: false,
      textContent: '',
      value: '',
      files: [],
      dataset: {},
      style: {},
      addEventListener(type, fn) {
        const list = listeners.get(type) ?? [];
        list.push(fn);
        listeners.set(type, list);
      },
      dispatch(type, event = {}) {
        for (const fn of listeners.get(type) ?? []) {
          fn(event);
        }
      },
      setAttribute(name, val) {
        attrs.set(name, String(val));
      },
      getAttribute(name) {
        return attrs.get(name) ?? null;
      },
      removeAttribute(name) {
        attrs.delete(name);
      },
      focus() {},
      replaceChildren() {},
    };
  };

  const ids = [
    'meeting-slide-deck-upload',
    'meeting-slide-deck-input',
    'meeting-slide-deck-error',
    'meeting-deck-pdf-cap',
    'meeting-deck-pdf-cap-label',
    'meeting-deck-pdf-cap-confirm',
    'meeting-deck-pdf-cap-cancel',
    'meeting-deck-pdf-progress',
    'meeting-deck-pdf-name',
    'meeting-deck-pdf-cancel',
    'meeting-deck-pdf-bar-track',
    'meeting-deck-pdf-bar-fill',
    'meeting-deck-pdf-status',
    'meeting-deck-pdf-bytes',
    'meeting-deck-pdf-truncated',
    'meeting-deck-pdf-truncated-label',
  ];
  const elements = new Map(ids.map((id) => [id, makeEl(id)]));
  const fetchCalls = [];
  const politeAnnouncements = [];
  let activeRasterizeHandler = null;

  createPrivateMeetingRuntime({
    mountSlideReader: () => null,
    getElementById: (id) => elements.get(id) ?? null,
    getActiveZone: () => CONSEJO,
    getSelf: () => ({ id: 'p1', name: 'Ana' }),
    getRoomId: () => 'main',
    getSessionToken: () => 'tok-pdf',
    announcer: {
      announcePolite: (text) => politeAnnouncements.push(text),
      announceAssertive: () => {},
    },
    rasterizePdf: (file, opts) => activeRasterizeHandler(file, opts),
    fetchFn: async (url, init) => {
      fetchCalls.push({ url, init });
      return {
        ok: true,
        status: 200,
        async json() {
          return { ok: true };
        },
      };
    },
  });

  const inputEl = elements.get('meeting-slide-deck-input');
  const uploadEl = elements.get('meeting-slide-deck-upload');
  const errorEl = elements.get('meeting-slide-deck-error');
  const capEl = elements.get('meeting-deck-pdf-cap');
  const capLabelEl = elements.get('meeting-deck-pdf-cap-label');
  const capConfirmEl = elements.get('meeting-deck-pdf-cap-confirm');
  const progressEl = elements.get('meeting-deck-pdf-progress');
  const barTrackEl = elements.get('meeting-deck-pdf-bar-track');
  const barFillEl = elements.get('meeting-deck-pdf-bar-fill');
  const statusEl = elements.get('meeting-deck-pdf-status');
  const bytesEl = elements.get('meeting-deck-pdf-bytes');
  const cancelEl = elements.get('meeting-deck-pdf-cancel');
  const truncatedEl = elements.get('meeting-deck-pdf-truncated');

  const pdfFile = { name: 'Q4_Roadmap.pdf', type: 'application/pdf' };

  // 1. Mid-render Cancel aborts cleanly, hides progress, re-enables Upload deck, and does not POST.
  let releaseCancelWait;
  const cancelDone = new Promise((resolve) => {
    releaseCancelWait = resolve;
  });
  activeRasterizeHandler = async (_file, { signal, onProgress }) => {
    onProgress({
      currentPage: 2,
      totalPages: 10,
      sourcePages: 10,
      totalBytes: 1024 * 1024,
      maxBytes: MEETING_DECK_MAX_TOTAL_BYTES,
      truncated: false,
      fileName: 'Q4_Roadmap.pdf',
    });
    assert.equal(progressEl.hidden, false);
    assert.equal(barTrackEl.getAttribute('aria-valuenow'), '20');
    assert.equal(barFillEl.style.width, '20%');
    assert.equal(statusEl.textContent, 'Rendering page 2 of 10 locally…');
    assert.equal(bytesEl.textContent, '1.0 / 5.0 MB');
    assert.equal(uploadEl.disabled, true);
    cancelEl.dispatch('click');
    assert.equal(signal.aborted, true);
    releaseCancelWait();
    return { ok: false, error: 'pdf_cancelled' };
  };
  inputEl.files = [pdfFile];
  inputEl.dispatch('change');
  await cancelDone;
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(fetchCalls.length, 0);
  assert.equal(progressEl.hidden, true);
  assert.equal(uploadEl.disabled, false);
  assert.equal(errorEl.textContent, '');
  assert.ok(politeAnnouncements.includes(translateHud('meeting.deckPdfCancelledAnnounce')));

  // 2. >20-page PDF shows inline page-cap banner and uploads after presenter confirms.
  let resolveUpload;
  const uploadDone = new Promise((resolve) => {
    resolveUpload = resolve;
  });
  activeRasterizeHandler = async (_file, { onPageCapExceeded, onProgress }) => {
    const confirmedPromise = onPageCapExceeded({
      totalPages: 28,
      maxSlides: MEETING_DECK_MAX_SLIDES,
      fileName: 'Q4_Roadmap.pdf',
    });
    assert.equal(capEl.hidden, false);
    assert.match(capLabelEl.textContent, /28/);
    assert.match(capLabelEl.textContent, /20/);
    capConfirmEl.dispatch('click');
    const confirmed = await confirmedPromise;
    assert.equal(confirmed, true);
    assert.equal(capEl.hidden, true);
    onProgress({
      currentPage: 13,
      totalPages: 20,
      sourcePages: 28,
      totalBytes: Math.round(2.8 * 1024 * 1024),
      maxBytes: MEETING_DECK_MAX_TOTAL_BYTES,
      truncated: true,
      fileName: 'Q4_Roadmap.pdf',
    });
    assert.equal(truncatedEl.hidden, false);
    assert.equal(barTrackEl.getAttribute('aria-valuenow'), '65');
    setTimeout(resolveUpload, 0);
    return {
      ok: true,
      payload: {
        title: 'Q4 Roadmap',
        slides: [
          {
            kind: 'image',
            title: 'Q4 Roadmap (1/20)',
            alt: '',
            mimeType: 'image/webp',
            data: VALID_WEBP_BYTES.toString('base64'),
          },
        ],
      },
    };
  };
  inputEl.files = [pdfFile];
  inputEl.dispatch('change');
  await uploadDone;
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(fetchCalls.length, 1);
  assert.equal(progressEl.hidden, true);
  assert.equal(errorEl.textContent, '');

  // 3. Encrypted PDF shows localized error in #meeting-slide-deck-error.
  activeRasterizeHandler = async () => ({ ok: false, error: 'pdf_encrypted' });
  inputEl.files = [pdfFile];
  inputEl.dispatch('change');
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(errorEl.textContent, translateHud('meeting.deckErrorPdfEncrypted'));
  assert.equal(fetchCalls.length, 1);
});

test('receiving a meeting_deck packet for an inactive room does not clear sharedSlideImageLoader or reset the active room HUD image', async () => {
  const prevDoc = globalThis.document;
  const prevImage = globalThis.Image;
  const createdImages = [];

  globalThis.Image = class FakeImage {
    constructor() {
      this.naturalWidth = 1280;
      this.naturalHeight = 720;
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
            drawImage() {},
          };
        },
      };
    },
  };

  const { createPresentationScreens } = await import('../src/presentation-screens.js');
  const { sharedSlideImageLoader } = await import('../src/slide-image-loader.js');
  sharedSlideImageLoader.clear();
  sharedSlideImageLoader.setSessionTokenProvider(null);

  try {
    const screens = createPresentationScreens(new THREE.Scene());
    const makeEl = (id) => ({
      id,
      hidden: false,
      disabled: false,
      textContent: '',
      alt: '',
      src: '',
      dataset: {},
      attrs: new Map(),
      addEventListener() {},
      setAttribute(k, v) {
        this.attrs.set(k, String(v));
      },
      getAttribute(k) {
        return this.attrs.get(k) ?? null;
      },
      removeAttribute(k) {
        this.attrs.delete(k);
        if (k === 'src') this.src = '';
      },
      replaceChildren() {},
    });
    const elements = new Map(
      [
        'meeting-slide-reader',
        'meeting-slide-image-wrap',
        'meeting-slide-image',
        'meeting-slide-image-loading',
        'meeting-slide-image-error',
        'meeting-slide-deck-error',
      ].map((id) => [id, makeEl(id)]),
    );

    const runtime = createPrivateMeetingRuntime({
      mountSlideReader: () => elements.get('meeting-slide-reader'),
      getElementById: (id) => elements.get(id) ?? null,
      getActiveZone: () => CONSEJO,
      getWorld: () => ({
        getMeetingSlide: (spotId) => screens.getSlide(spotId),
        setMeetingDeck: (spotId, deck, slideIndex) => screens.setDeck(spotId, deck, slideIndex),
      }),
    });

    const consejoUrl = '/api/rooms/main/meeting-spots/meeting-consejo/deck/c1/assets/a1';
    screens.setDeck(CONSEJO.id, {
      id: 'c1',
      title: 'Consejo Deck',
      slides: [{ kind: 'image', title: 'Consejo Slide', alt: 'Consejo chart', url: consejoUrl }],
    });
    runtime.setActiveZone(CONSEJO);
    assert.equal(createdImages.length, 1);
    createdImages[0].onload();

    assert.equal(sharedSlideImageLoader.size(), 1);
    assert.equal(elements.get('meeting-slide-image-wrap').dataset.imageState, 'loaded');
    assert.equal(elements.get('meeting-slide-image').hidden, false);
    assert.equal(elements.get('meeting-slide-image').src, consejoUrl);

    // Receive meeting_deck upload and reset packets for inactive room MIRADOR.
    const miradorUrl = '/api/rooms/main/meeting-spots/meeting-mirador/deck/m1/assets/a1';
    runtime.applyPacket({
      type: 'meeting_deck',
      action: 'upload',
      spotId: MIRADOR.id,
      slideIndex: 0,
      presenterId: 'p2',
      presenterName: 'Beto',
      deck: {
        id: 'm1',
        title: 'Mirador Deck',
        slides: [{ kind: 'image', title: 'Mirador Slide', alt: 'Mirador map', url: miradorUrl }],
      },
    });

    assert.equal(sharedSlideImageLoader.getStatus(consejoUrl).status, 'loaded');
    assert.equal(elements.get('meeting-slide-image-wrap').dataset.imageState, 'loaded');
    assert.equal(elements.get('meeting-slide-image').hidden, false);
    assert.equal(elements.get('meeting-slide-image').src, consejoUrl);

    runtime.applyPacket({
      type: 'meeting_deck',
      action: 'reset',
      spotId: MIRADOR.id,
      slideIndex: 0,
      presenterId: 'p2',
      presenterName: 'Beto',
      deck: null,
    });

    assert.equal(sharedSlideImageLoader.size(), 1);
    assert.equal(sharedSlideImageLoader.getStatus(consejoUrl).status, 'loaded');
    assert.equal(elements.get('meeting-slide-image-wrap').dataset.imageState, 'loaded');
    assert.equal(elements.get('meeting-slide-image').hidden, false);
    assert.equal(elements.get('meeting-slide-image').src, consejoUrl);
  } finally {
    sharedSlideImageLoader.clear();
    sharedSlideImageLoader.setSessionTokenProvider(null);
    globalThis.document = prevDoc;
    globalThis.Image = prevImage;
  }
});

test('PDF deck upload wires AbortSignal, transitions to uploading phase, and cancels cleanly on Cancel click, zone exit, reset, and Escape', async () => {
  const { MESSAGES_EN_MEETING } = await import('../src/i18n-en-meeting.js');
  const { MESSAGES_KO_MEETING } = await import('../src/i18n-ko-meeting.js');
  assert.equal(
    MESSAGES_EN_MEETING['meeting.deckPdfUploading'],
    'Uploading {count} slides to room…',
  );
  assert.equal(
    MESSAGES_KO_MEETING['meeting.deckPdfUploading'],
    '방에 슬라이드 {count}장 업로드 중…',
  );

  let activeElement = null;
  const fakeDoc = {
    get activeElement() {
      return activeElement;
    },
    contains() {
      return true;
    },
  };
  const makeEl = (id) => {
    const listeners = new Map();
    const attrs = new Map();
    const el = {
      id,
      hidden: id.includes('pdf') || id.includes('error') || id === 'meeting-deck-panel',
      disabled: false,
      textContent: '',
      value: '',
      files: [],
      dataset: {},
      style: {},
      ownerDocument: fakeDoc,
      parentNode: null,
      contains(node) {
        return node === el || (Array.isArray(el._children) && el._children.includes(node));
      },
      addEventListener(type, fn) {
        const list = listeners.get(type) ?? [];
        list.push(fn);
        listeners.set(type, list);
      },
      dispatch(type, event = {}) {
        for (const fn of listeners.get(type) ?? []) {
          fn(event);
        }
      },
      setAttribute(name, val) {
        attrs.set(name, String(val));
      },
      getAttribute(name) {
        return attrs.get(name) ?? null;
      },
      removeAttribute(name) {
        attrs.delete(name);
      },
      hasAttribute(name) {
        return attrs.has(name);
      },
      focus() {
        el.focusCount = (el.focusCount ?? 0) + 1;
        activeElement = el;
      },
      replaceChildren() {},
    };
    return el;
  };

  const ids = [
    'meeting-deck-toggle',
    'meeting-deck-panel',
    'meeting-slide-deck-upload',
    'meeting-slide-deck-input',
    'meeting-slide-deck-error',
    'meeting-deck-pdf-cap',
    'meeting-deck-pdf-cap-label',
    'meeting-deck-pdf-cap-confirm',
    'meeting-deck-pdf-cap-cancel',
    'meeting-deck-pdf-progress',
    'meeting-deck-pdf-name',
    'meeting-deck-pdf-cancel',
    'meeting-deck-pdf-bar-track',
    'meeting-deck-pdf-bar-fill',
    'meeting-deck-pdf-status',
    'meeting-deck-pdf-bytes',
    'meeting-deck-pdf-truncated',
    'meeting-deck-pdf-truncated-label',
  ];
  const elements = new Map(ids.map((id) => [id, makeEl(id)]));
  elements.get('meeting-deck-pdf-cap')._children = [
    elements.get('meeting-deck-pdf-cap-confirm'),
    elements.get('meeting-deck-pdf-cap-cancel'),
  ];
  elements.get('meeting-deck-pdf-progress')._children = [elements.get('meeting-deck-pdf-cancel')];

  const politeAnnouncements = [];
  let activeRasterizeHandler = null;
  let activeFetchHandler = null;
  let currentZone = CONSEJO;

  const runtime = createPrivateMeetingRuntime({
    mountSlideReader: () => null,
    getElementById: (id) => elements.get(id) ?? null,
    getActiveZone: () => currentZone,
    getSelf: () => ({ id: 'p1', name: 'Ana' }),
    getRoomId: () => 'main',
    getSessionToken: () => 'tok-pdf-abort',
    announcer: {
      announcePolite: (text) => politeAnnouncements.push(text),
      announceAssertive: () => {},
    },
    rasterizePdf: (file, opts) => activeRasterizeHandler(file, opts),
    fetchFn: (url, init) => activeFetchHandler(url, init),
  });
  runtime.setActiveZone(CONSEJO);

  const deckPanelEl = elements.get('meeting-deck-panel');
  const inputEl = elements.get('meeting-slide-deck-input');
  const uploadEl = elements.get('meeting-slide-deck-upload');
  const errorEl = elements.get('meeting-slide-deck-error');
  const capEl = elements.get('meeting-deck-pdf-cap');
  const progressEl = elements.get('meeting-deck-pdf-progress');
  const barTrackEl = elements.get('meeting-deck-pdf-bar-track');
  const barFillEl = elements.get('meeting-deck-pdf-bar-fill');
  const statusEl = elements.get('meeting-deck-pdf-status');
  const cancelEl = elements.get('meeting-deck-pdf-cancel');

  const pdfFile = { name: 'Q4-Festival-Roadmap.pdf', type: 'application/pdf' };
  const samplePayload = {
    title: 'Q4 Festival Roadmap',
    slides: Array.from({ length: 3 }, (_, idx) => ({
      kind: 'image',
      title: `Slide ${idx + 1}`,
      alt: '',
      mimeType: 'image/webp',
      data: VALID_WEBP_BYTES.toString('base64'),
    })),
  };

  // 1. Two-phase transition + Cancel during in-flight HTTP POST aborts signal and ignores late error response.
  let fetchStartedResolve;
  const fetchStarted = new Promise((resolve) => {
    fetchStartedResolve = resolve;
  });
  let resolveFetch;
  let capturedSignal = null;
  let phaseDuringFetch = null;
  let statusDuringFetch = null;
  let ariaNowDuringFetch = null;
  let cancelDisabledDuringFetch = null;

  activeRasterizeHandler = async (_file, { onProgress }) => {
    onProgress({
      currentPage: 3,
      totalPages: 3,
      sourcePages: 3,
      totalBytes: 1.5 * 1024 * 1024,
      maxBytes: MEETING_DECK_MAX_TOTAL_BYTES,
      truncated: false,
      fileName: pdfFile.name,
    });
    assert.equal(progressEl.dataset.phase, 'rendering');
    assert.equal(barTrackEl.dataset.phase, 'rendering');
    assert.equal(barTrackEl.getAttribute('aria-valuenow'), '100');
    assert.equal(statusEl.textContent, 'Rendering page 3 of 3 locally…');
    return { ok: true, payload: samplePayload };
  };

  activeFetchHandler = (_url, init) => {
    capturedSignal = init?.signal ?? null;
    phaseDuringFetch = progressEl.dataset.phase;
    statusDuringFetch = statusEl.textContent;
    ariaNowDuringFetch = barTrackEl.getAttribute('aria-valuenow');
    cancelDisabledDuringFetch = cancelEl.disabled;
    fetchStartedResolve();
    return new Promise((resolve) => {
      resolveFetch = resolve;
    });
  };

  inputEl.files = [pdfFile];
  inputEl.dispatch('change');
  await fetchStarted;

  assert.ok(capturedSignal instanceof AbortSignal, 'expected AbortSignal passed to fetchFn');
  assert.equal(capturedSignal.aborted, false);
  assert.equal(phaseDuringFetch, 'uploading');
  assert.equal(barTrackEl.dataset.phase, 'uploading');
  assert.equal(ariaNowDuringFetch, null);
  assert.equal(barFillEl.style.width, '100%');
  assert.equal(statusDuringFetch, 'Uploading 3 slides to room…');
  assert.equal(cancelDisabledDuringFetch, false);

  cancelEl.dispatch('click');
  assert.equal(capturedSignal.aborted, true);
  assert.equal(progressEl.hidden, true);
  assert.equal(uploadEl.disabled, false);
  assert.ok(politeAnnouncements.includes(translateHud('meeting.deckPdfCancelledAnnounce')));

  // Even if fetch resolves late with an error status after abort, error UI must not be updated.
  resolveFetch({
    ok: false,
    status: 500,
    async json() {
      return { error: 'deck_failed' };
    },
  });
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(errorEl.textContent, '');

  // 2. Leaving a meeting zone during page-cap confirmation resolves false, hides banner, and unlocks upload.
  politeAnnouncements.length = 0;
  let capPromiseResult = null;
  let capShownResolve;
  const capShown = new Promise((resolve) => {
    capShownResolve = resolve;
  });
  activeRasterizeHandler = async (_file, { onPageCapExceeded }) => {
    const p = onPageCapExceeded({
      totalPages: 35,
      maxSlides: MEETING_DECK_MAX_SLIDES,
      fileName: pdfFile.name,
    });
    capShownResolve();
    capPromiseResult = await p;
    return { ok: false, error: 'pdf_cancelled' };
  };

  inputEl.files = [pdfFile];
  inputEl.dispatch('change');
  await capShown;
  assert.equal(capEl.hidden, false);
  assert.equal(uploadEl.disabled, true);

  currentZone = null;
  runtime.setActiveZone(null);
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(capPromiseResult, false);
  assert.equal(capEl.hidden, true);
  assert.equal(uploadEl.disabled, false);
  assert.equal(politeAnnouncements.length, 0);

  // Verify deckUploadInFlight is unlocked by starting a new upload in MIRADOR.
  currentZone = MIRADOR;
  runtime.setActiveZone(MIRADOR);
  let secondFetchCalls = 0;
  activeRasterizeHandler = async () => ({ ok: true, payload: samplePayload });
  activeFetchHandler = async () => {
    secondFetchCalls += 1;
    return {
      ok: true,
      status: 200,
      async json() {
        return { ok: true };
      },
    };
  };
  inputEl.files = [pdfFile];
  inputEl.dispatch('change');
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(secondFetchCalls, 1);

  // 3. Pressing Escape while #meeting-deck-pdf-cap is open cancels cap prompt before closing deck panel
  //    and returns focus to #meeting-slide-deck-upload.
  runtime.controller.setDeckPanelOpen(true);
  assert.equal(deckPanelEl.hidden, false);
  let escapeCapResult = null;
  let escapeCapShownResolve;
  const escapeCapShown = new Promise((resolve) => {
    escapeCapShownResolve = resolve;
  });
  activeRasterizeHandler = async (_file, { onPageCapExceeded }) => {
    const p = onPageCapExceeded({
      totalPages: 24,
      maxSlides: MEETING_DECK_MAX_SLIDES,
      fileName: pdfFile.name,
    });
    escapeCapShownResolve();
    escapeCapResult = await p;
    return { ok: false, error: 'pdf_cancelled' };
  };

  uploadEl.focusCount = 0;
  inputEl.files = [pdfFile];
  inputEl.dispatch('change');
  await escapeCapShown;
  assert.equal(capEl.hidden, false);

  assert.equal(runtime.handleEscape(), true);
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(escapeCapResult, false);
  assert.equal(capEl.hidden, true);
  assert.equal(deckPanelEl.hidden, false);
  assert.equal(uploadEl.disabled, false);
  assert.equal(activeElement, uploadEl);
  assert.ok(uploadEl.focusCount >= 1);

  // Second Escape closes the deck panel.
  assert.equal(runtime.handleEscape(), true);
  assert.equal(deckPanelEl.hidden, true);

  // 4. Calling runtime.reset() aborts an in-flight upload and cleans up UI state.
  let resetFetchStartedResolve;
  const resetFetchStarted = new Promise((resolve) => {
    resetFetchStartedResolve = resolve;
  });
  let resetSignal = null;
  activeRasterizeHandler = async () => ({ ok: true, payload: samplePayload });
  activeFetchHandler = (_url, init) => {
    resetSignal = init?.signal ?? null;
    resetFetchStartedResolve();
    return new Promise((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(new Error('AbortError')));
    });
  };
  inputEl.files = [pdfFile];
  inputEl.dispatch('change');
  await resetFetchStarted;
  assert.equal(progressEl.hidden, false);
  assert.equal(resetSignal?.aborted, false);

  runtime.reset();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(resetSignal?.aborted, true);
  assert.equal(progressEl.hidden, true);
  assert.equal(uploadEl.disabled, false);
  assert.equal(errorEl.textContent, '');
});
