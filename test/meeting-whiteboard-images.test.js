import assert from 'node:assert/strict';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import {
  MEETING_WHITEBOARD_ASSETS_MAX_PEER_BYTES,
  MEETING_WHITEBOARD_ASSETS_MAX_ROOM_BYTES,
  MEETING_WHITEBOARD_ASSETS_MAX_SPOT_BYTES,
  MEETING_WHITEBOARD_COLORS,
  MEETING_WHITEBOARD_IMAGE_ALT_MAX_LENGTH,
  MEETING_WHITEBOARD_IMAGE_MAX_BYTES,
  MEETING_WHITEBOARD_ITEM_TYPES,
  MEETING_WHITEBOARD_MAX_HISTORY,
  MEETING_WHITEBOARD_MAX_ITEMS,
  normalizeMeetingWhiteboardImageAlt,
  parseMeetingWhiteboardAssetUrl,
  validateMeetingWhiteboardItem,
  validateMeetingWhiteboardItemPatch,
} from '../shared/meeting.js';
import { spots } from '../shared/navigation.js';
import { MEETING_SLIDE_READER_HTML as BASE_MEETING_SLIDE_READER_HTML } from '../src/hud-meeting-reader.js';

const MEETING_SLIDE_READER_HTML = `${BASE_MEETING_SLIDE_READER_HTML}\n${whiteboardToolModule.MEETING_BOARD_BODY_HTML}`;

import { createPrivateMeetingRuntime } from '../src/hud-meeting-runtime.js';
import { localizeSpot, setLocale, t } from '../src/i18n.js';
import * as whiteboardToolModule from '../src/meeting-whiteboard-tool.js';
import {
  computeAspectPreservingImageResize,
  computeWhiteboardImageWorldSize,
  exportWhiteboardToPngDataUrl,
} from '../src/meeting-whiteboard-tool.js';
import { VALID_JPEG_BYTES, VALID_PNG_BYTES, VALID_WEBP_BYTES } from './helpers/image-fixtures.js';
import { createFakeMeetingDom } from './helpers/meeting-dom-harness.js';
import { joinRoomClient, startRoomServer, teleportToSpot } from './helpers/room-ws-harness.js';

const CONSEJO = spots.find((s) => s.id === 'meeting-consejo');
const MIRADOR = spots.find((s) => s.id === 'meeting-mirador');

function buildSingleFileMultipart(filename, mime, bytes, fieldName = 'file') {
  const form = new FormData();
  const blob = new Blob([bytes], { type: mime });
  form.append(fieldName, blob, filename);
  return form;
}

async function uploadWhiteboardImageHttp(origin, roomId, spotId, token, filename, mime, bytes) {
  const form = buildSingleFileMultipart(filename, mime, bytes);
  return fetch(`${origin}/api/rooms/${roomId}/meeting-spots/${spotId}/whiteboard/assets`, {
    method: 'POST',
    headers: {
      origin,
      ...(token ? { 'x-coco-session-token': token } : {}),
    },
    body: form,
  });
}

test('shared/meeting.js validates whiteboard image items, safe asset URLs, alt text, and immutable patches', () => {
  assert.ok(MEETING_WHITEBOARD_ITEM_TYPES.includes('image'));
  assert.equal(MEETING_WHITEBOARD_IMAGE_MAX_BYTES, 5 * 1024 * 1024);
  assert.equal(MEETING_WHITEBOARD_ASSETS_MAX_PEER_BYTES, 6 * 1024 * 1024);
  assert.equal(MEETING_WHITEBOARD_ASSETS_MAX_SPOT_BYTES, 8 * 1024 * 1024);
  assert.equal(MEETING_WHITEBOARD_ASSETS_MAX_ROOM_BYTES, 20 * 1024 * 1024);
  assert.ok(MEETING_WHITEBOARD_ASSETS_MAX_PEER_BYTES <= MEETING_WHITEBOARD_ASSETS_MAX_SPOT_BYTES);
  assert.ok(MEETING_WHITEBOARD_ASSETS_MAX_SPOT_BYTES < MEETING_WHITEBOARD_ASSETS_MAX_ROOM_BYTES);
  assert.equal(MEETING_WHITEBOARD_IMAGE_ALT_MAX_LENGTH, 200);

  const safeUrl = '/api/rooms/main/meeting-spots/meeting-consejo/whiteboard/assets/wb-img-12345678';
  assert.deepEqual(parseMeetingWhiteboardAssetUrl(safeUrl), {
    encodedRoomId: 'main',
    encodedSpotId: 'meeting-consejo',
    assetId: 'wb-img-12345678',
  });
  assert.equal(parseMeetingWhiteboardAssetUrl('https://evil.example/a.png'), null);
  assert.equal(parseMeetingWhiteboardAssetUrl('javascript:alert(1)'), null);
  assert.equal(parseMeetingWhiteboardAssetUrl('data:image/png;base64,AAAA'), null);
  assert.equal(parseMeetingWhiteboardAssetUrl('/api/rooms/main/deck/x/assets/y'), null);

  const dirtyAlt = `  Arch\x00\u202e\nDiagram ${'x'.repeat(250)}  `;
  const cleanAlt = normalizeMeetingWhiteboardImageAlt(dirtyAlt);
  assert.equal(cleanAlt.length, MEETING_WHITEBOARD_IMAGE_ALT_MAX_LENGTH);
  assert.ok(cleanAlt.startsWith('Arch Diagram'));
  assert.ok(!cleanAlt.includes('\x00'));
  assert.ok(!cleanAlt.includes('\u202e'));

  const valid = validateMeetingWhiteboardItem({
    type: 'image',
    x: 0.2,
    y: 0.15,
    w: 0.4,
    h: 0.3,
    assetUrl: safeUrl,
    naturalWidth: 800,
    naturalHeight: 600,
    alt: 'Wireframe v2',
  });
  assert.equal(valid.ok, true);
  assert.equal(valid.item.type, 'image');
  assert.equal(valid.item.assetUrl, safeUrl);
  assert.equal(valid.item.naturalWidth, 800);
  assert.equal(valid.item.naturalHeight, 600);
  assert.equal(valid.item.alt, 'Wireframe v2');

  const external = validateMeetingWhiteboardItem({
    type: 'image',
    x: 0.2,
    y: 0.2,
    w: 0.3,
    h: 0.3,
    assetUrl: 'https://evil.example/pic.png',
    naturalWidth: 400,
    naturalHeight: 300,
  });
  assert.equal(external.ok, false);
  assert.equal(external.error, 'item_asset_url_invalid');

  const badDims = validateMeetingWhiteboardItem({
    type: 'image',
    x: 0.2,
    y: 0.2,
    w: 0.3,
    h: 0.3,
    assetUrl: safeUrl,
    naturalWidth: 0,
    naturalHeight: 300,
  });
  assert.equal(badDims.ok, false);
  assert.equal(badDims.error, 'item_dimensions_invalid');

  const patched = validateMeetingWhiteboardItemPatch(
    {
      x: 0.35,
      y: 0.25,
      w: 0.48,
      h: 0.36,
      alt: 'Updated diagram',
      assetUrl: '/api/rooms/main/meeting-spots/meeting-consejo/whiteboard/assets/hijack',
      naturalWidth: 999,
    },
    valid.item,
  );
  assert.equal(patched.ok, true);
  assert.equal(patched.item.x, 0.35);
  assert.equal(patched.item.y, 0.25);
  assert.equal(patched.item.w, 0.48);
  assert.equal(patched.item.h, 0.36);
  assert.equal(patched.item.alt, 'Updated diagram');
  assert.equal(patched.item.assetUrl, safeUrl);
  assert.equal(patched.item.naturalWidth, 800);
});

test('HTTP whiteboard image upload validates PNG/JPEG/WebP, rejects SVG/oversized/unauth/locked, and enforces room budget', async (t) => {
  const { origin } = await startRoomServer(t, {
    whiteboardImageMaxBytes: 1024,
    whiteboardAssetsMaxRoomBytes: 1050,
    deckUploadIpRateBurst: 20,
  });

  const alice = await joinRoomClient(t, origin, 'Alice', { roomId: 'budget-room' });
  const bob = await joinRoomClient(t, origin, 'Bob', { roomId: 'budget-room' });
  const aliceToken = alice.welcome.resumeToken;
  const bobToken = bob.welcome.resumeToken;

  // Outside meeting spot -> 403
  const outsideRes = await uploadWhiteboardImageHttp(
    origin,
    'budget-room',
    CONSEJO.id,
    aliceToken,
    'a.png',
    'image/png',
    VALID_PNG_BYTES,
  );
  assert.equal(outsideRes.status, 403);

  await teleportToSpot(alice, CONSEJO.id);
  await teleportToSpot(bob, CONSEJO.id);

  // Missing session token -> 401
  const noAuthRes = await uploadWhiteboardImageHttp(
    origin,
    'budget-room',
    CONSEJO.id,
    '',
    'a.png',
    'image/png',
    VALID_PNG_BYTES,
  );
  assert.equal(noAuthRes.status, 401);

  // SVG / disguised image -> 415
  const svgRes = await uploadWhiteboardImageHttp(
    origin,
    'budget-room',
    CONSEJO.id,
    aliceToken,
    'evil.png',
    'image/png',
    Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>'),
  );
  assert.equal(svgRes.status, 415);

  // Oversized file (> 1024 configured cap) -> 413
  const bigPng = Buffer.concat([VALID_PNG_BYTES, Buffer.alloc(1100, 0)]);
  const oversizedRes = await uploadWhiteboardImageHttp(
    origin,
    'budget-room',
    CONSEJO.id,
    aliceToken,
    'big.png',
    'image/png',
    bigPng,
  );
  assert.equal(oversizedRes.status, 413);

  // Valid PNG, JPEG, WebP uploads
  const pngRes = await uploadWhiteboardImageHttp(
    origin,
    'budget-room',
    CONSEJO.id,
    aliceToken,
    'diagram.png',
    'image/png',
    VALID_PNG_BYTES,
  );
  assert.equal(pngRes.status, 201);
  const { asset: pngAsset } = await pngRes.json();
  assert.equal(pngAsset.mimeType, 'image/png');
  assert.equal(pngAsset.naturalWidth, 1);
  assert.equal(pngAsset.naturalHeight, 1);
  assert.notEqual(parseMeetingWhiteboardAssetUrl(pngAsset.assetUrl), null);

  // Authenticated GET returns image bytes + immutable private cache header
  const getUnauth = await fetch(`${origin}${pngAsset.assetUrl}`, { headers: { origin } });
  assert.equal(getUnauth.status, 401);

  const getOk = await fetch(`${origin}${pngAsset.assetUrl}`, {
    headers: { origin, 'x-coco-session-token': bobToken },
  });
  assert.equal(getOk.status, 200);
  assert.equal(getOk.headers.get('content-type'), 'image/png');
  assert.equal(getOk.headers.get('cache-control'), 'private, max-age=3600, immutable');
  assert.deepEqual(Buffer.from(await getOk.arrayBuffer()), VALID_PNG_BYTES);

  const jpegRes = await uploadWhiteboardImageHttp(
    origin,
    'budget-room',
    CONSEJO.id,
    aliceToken,
    'photo.jpg',
    'image/jpeg',
    VALID_JPEG_BYTES,
  );
  assert.equal(jpegRes.status, 201);
  const { asset: jpegAsset } = await jpegRes.json();
  assert.equal(jpegAsset.mimeType, 'image/jpeg');

  const webpRes = await uploadWhiteboardImageHttp(
    origin,
    'budget-room',
    CONSEJO.id,
    bobToken,
    'mock.webp',
    'image/webp',
    VALID_WEBP_BYTES,
  );
  assert.equal(webpRes.status, 201);
  const { asset: webpAsset } = await webpRes.json();
  assert.equal(webpAsset.mimeType, 'image/webp');

  // Presenter lock blocks non-presenter upload (403)
  alice.send({ type: 'meeting_slide', action: 'claim', spotId: CONSEJO.id });
  await bob.nextPacket((m) => m.type === 'meeting_presenter' && m.presenterId === alice.id);
  const lockedRes = await uploadWhiteboardImageHttp(
    origin,
    'budget-room',
    CONSEJO.id,
    bobToken,
    'blocked.png',
    'image/png',
    VALID_PNG_BYTES,
  );
  assert.equal(lockedRes.status, 403);
  alice.send({ type: 'meeting_slide', action: 'release', spotId: CONSEJO.id });
  await bob.nextPacket((m) => m.type === 'meeting_presenter' && m.presenterId === null);

  // Attach uploaded assets to the board so they cannot be reclaimed as unattached orphans
  for (const asset of [pngAsset, jpegAsset, webpAsset]) {
    alice.send({
      type: 'meeting_whiteboard',
      spotId: CONSEJO.id,
      action: 'item_add',
      item: {
        type: 'image',
        x: 0.2,
        y: 0.2,
        w: 0.3,
        h: 0.25,
        assetUrl: asset.assetUrl,
        naturalWidth: asset.naturalWidth,
        naturalHeight: asset.naturalHeight,
      },
    });
    await bob.nextPacket(
      (m) =>
        m.type === 'meeting_whiteboard' &&
        m.action === 'item_add' &&
        m.item?.assetUrl === asset.assetUrl,
    );
  }

  // Room memory budget exceeded -> 507 whiteboard_storage_full
  const mediumPng = Buffer.concat([VALID_PNG_BYTES, Buffer.alloc(900, 0)]);
  const fullRes = await uploadWhiteboardImageHttp(
    origin,
    'budget-room',
    CONSEJO.id,
    bobToken,
    'overflow.png',
    'image/png',
    mediumPng,
  );
  assert.equal(fullRes.status, 507);
  const fullJson = await fullRes.json();
  assert.equal(fullJson.error, 'whiteboard_storage_full');
});

test('WS syncs image items across peers, preserves assets on undo/redo, and reclaims memory on clear/page_delete', async (t) => {
  const { server, origin } = await startRoomServer(t);
  const alice = await joinRoomClient(t, origin, 'Alice', { roomId: 'wb-img-sync' });
  const bob = await joinRoomClient(t, origin, 'Bob', { roomId: 'wb-img-sync' });
  const aliceToken = alice.welcome.resumeToken;

  await teleportToSpot(alice, CONSEJO.id);
  await teleportToSpot(bob, CONSEJO.id);

  const upRes = await uploadWhiteboardImageHttp(
    origin,
    'wb-img-sync',
    CONSEJO.id,
    aliceToken,
    'flow.png',
    'image/png',
    VALID_PNG_BYTES,
  );
  assert.equal(upRes.status, 201);
  const { asset: uploaded } = await upRes.json();
  assert.ok(server.getMeetingWhiteboardAssetMemoryBytes() >= VALID_PNG_BYTES.length);

  // Rejects unknown/cross-spot assetUrl on item_add
  alice.send({
    type: 'meeting_whiteboard',
    spotId: CONSEJO.id,
    action: 'item_add',
    item: {
      type: 'image',
      x: 0.2,
      y: 0.2,
      w: 0.4,
      h: 0.3,
      assetUrl: `/api/rooms/wb-img-sync/meeting-spots/${MIRADOR.id}/whiteboard/assets/${uploaded.assetId}`,
      naturalWidth: 1,
      naturalHeight: 1,
    },
  });
  await bob.expectNone((m) => m.type === 'meeting_whiteboard' && m.action === 'item_add');

  // Valid item_add syncs to Bob
  alice.send({
    type: 'meeting_whiteboard',
    spotId: CONSEJO.id,
    action: 'item_add',
    item: {
      type: 'image',
      x: 0.22,
      y: 0.18,
      w: 0.42,
      h: 0.32,
      assetUrl: uploaded.assetUrl,
      naturalWidth: uploaded.naturalWidth,
      naturalHeight: uploaded.naturalHeight,
      alt: 'Architecture',
    },
  });

  const addedMsg = await bob.nextPacket(
    (m) => m.type === 'meeting_whiteboard' && m.action === 'item_add' && m.item?.type === 'image',
  );
  assert.equal(addedMsg.item.assetUrl, uploaded.assetUrl);
  assert.equal(addedMsg.item.alt, 'Architecture');
  const itemId = addedMsg.item.id;

  // Move, resize, and update alt-text
  alice.send({
    type: 'meeting_whiteboard',
    spotId: CONSEJO.id,
    action: 'item_update',
    itemId,
    patch: { x: 0.3, y: 0.25, w: 0.5, h: 0.38, alt: 'Updated Architecture' },
  });
  const updatedMsg = await bob.nextPacket(
    (m) => m.type === 'meeting_whiteboard' && m.action === 'item_update' && m.item?.id === itemId,
  );
  assert.equal(updatedMsg.item.alt, 'Updated Architecture');
  assert.equal(updatedMsg.item.w, 0.5);

  // Delete then undo -> asset stays alive and is restored
  alice.send({
    type: 'meeting_whiteboard',
    spotId: CONSEJO.id,
    action: 'item_delete',
    itemId,
  });
  await bob.nextPacket(
    (m) => m.type === 'meeting_whiteboard' && m.action === 'item_delete' && m.itemId === itemId,
  );
  assert.ok(server.getMeetingWhiteboardAssetMemoryBytes() >= VALID_PNG_BYTES.length);

  alice.send({ type: 'meeting_whiteboard', spotId: CONSEJO.id, action: 'undo' });
  const restoredMsg = await bob.nextPacket(
    (m) =>
      m.type === 'meeting_whiteboard' &&
      m.action === 'undo' &&
      (m.item?.id === itemId || m.whiteboard?.pages?.[0]?.items?.some((it) => it.id === itemId)),
  );
  assert.ok(restoredMsg);

  // Clear board -> unreferenced asset is reclaimed
  alice.send({ type: 'meeting_whiteboard', spotId: CONSEJO.id, action: 'clear' });
  await bob.nextPacket((m) => m.type === 'meeting_whiteboard' && m.action === 'clear');
  assert.equal(server.getMeetingWhiteboardAssetMemoryBytes(), 0);

  // Page delete reclamation: create page 2, upload & place image on page 2, delete page 2
  alice.send({ type: 'meeting_whiteboard', spotId: CONSEJO.id, action: 'page_add' });
  const pageAdded = await bob.nextPacket(
    (m) => m.type === 'meeting_whiteboard' && m.action === 'page_add',
  );
  const page2Id = pageAdded.page.id;

  const upRes2 = await uploadWhiteboardImageHttp(
    origin,
    'wb-img-sync',
    CONSEJO.id,
    aliceToken,
    'page2.png',
    'image/png',
    VALID_PNG_BYTES,
  );
  const { asset: uploaded2 } = await upRes2.json();
  alice.send({
    type: 'meeting_whiteboard',
    spotId: CONSEJO.id,
    pageId: page2Id,
    action: 'item_add',
    item: {
      type: 'image',
      x: 0.25,
      y: 0.25,
      w: 0.35,
      h: 0.28,
      assetUrl: uploaded2.assetUrl,
      naturalWidth: 1,
      naturalHeight: 1,
    },
  });
  await bob.nextPacket(
    (m) =>
      m.type === 'meeting_whiteboard' &&
      m.action === 'item_add' &&
      m.item?.assetUrl === uploaded2.assetUrl,
  );
  assert.ok(server.getMeetingWhiteboardAssetMemoryBytes() >= VALID_PNG_BYTES.length);

  alice.send({
    type: 'meeting_whiteboard',
    spotId: CONSEJO.id,
    action: 'page_delete',
    pageId: page2Id,
  });
  await bob.nextPacket((m) => m.type === 'meeting_whiteboard' && m.action === 'page_delete');
  assert.equal(server.getMeetingWhiteboardAssetMemoryBytes(), 0);
});

test('frontend helpers preserve aspect ratio, layer images below strokes/items, and composite export PNG in z-order', () => {
  // HTML template places images layer before canvas and items layer
  const imagesIdx = MEETING_SLIDE_READER_HTML.indexOf('id="meeting-board-images-layer"');
  const canvasIdx = MEETING_SLIDE_READER_HTML.indexOf('id="meeting-board-canvas"');
  const itemsIdx = MEETING_SLIDE_READER_HTML.indexOf('id="meeting-board-items-layer"');
  assert.ok(imagesIdx > 0 && canvasIdx > imagesIdx && itemsIdx > canvasIdx);
  assert.ok(MEETING_SLIDE_READER_HTML.includes('id="meeting-board-tool-image"'));
  assert.ok(MEETING_SLIDE_READER_HTML.includes('id="meeting-board-image-input"'));

  // 16:9 image maps to square-ish normalized aspect matching stage ratio
  const wide = computeWhiteboardImageWorldSize(1600, 900);
  assert.ok(Math.abs(wide.w / wide.h - 1) < 0.02);

  // Portrait image preserves aspect ratio on 16:9 stage
  const tall = computeWhiteboardImageWorldSize(600, 1200);
  const pixelRatio = (tall.w * 960) / (tall.h * 540);
  assert.ok(Math.abs(pixelRatio - 0.5) < 0.02);

  // Corner resize preserves aspect ratio from SE handle
  const resized = computeAspectPreservingImageResize(
    'se',
    { x: 0.2, y: 0.2, w: 0.4, h: 0.4, naturalWidth: 1600, naturalHeight: 900 },
    0.1,
    0.02,
  );
  const resizedPixelRatio = (resized.w * 960) / (resized.h * 540);
  assert.ok(Math.abs(resizedPixelRatio - 16 / 9) < 0.05);
  assert.equal(resized.x, 0.2);
  assert.equal(resized.y, 0.2);

  // Export composites images -> strokes -> vector items
  const drawOps = [];
  const fakeCtx = {
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    lineCap: 'butt',
    lineJoin: 'miter',
    font: '',
    textAlign: 'left',
    textBaseline: 'alphabetic',
    save() {},
    restore() {},
    fillRect() {},
    beginPath() {},
    arc() {},
    fill() {},
    moveTo() {},
    lineTo() {
      drawOps.push('stroke');
    },
    stroke() {},
    drawImage() {
      drawOps.push('image');
    },
    roundRect() {},
    fillText(txt) {
      drawOps.push(`text:${txt}`);
    },
    measureText(txt) {
      return { width: txt.length * 8 };
    },
  };
  const fakeDoc = {
    createElement() {
      return {
        width: 0,
        height: 0,
        getContext() {
          return fakeCtx;
        },
        toDataURL() {
          return 'data:image/png;base64,FAKE';
        },
      };
    },
  };
  const url = exportWhiteboardToPngDataUrl(
    [
      {
        id: 's1',
        color: '#22d3ee',
        size: 3,
        points: [
          [0.1, 0.1],
          [0.5, 0.5],
        ],
      },
    ],
    fakeDoc,
    [
      {
        id: 'img1',
        type: 'image',
        x: 0.2,
        y: 0.2,
        w: 0.4,
        h: 0.3,
        assetUrl: '/api/rooms/main/meeting-spots/meeting-consejo/whiteboard/assets/wb-1',
        naturalWidth: 800,
        naturalHeight: 600,
      },
      {
        id: 'st1',
        type: 'sticky',
        x: 0.5,
        y: 0.5,
        w: 0.22,
        h: 0.2,
        color: '#fabc45',
        text: 'Top note',
      },
    ],
    {
      resolveImage: () => ({ complete: true, naturalWidth: 800, naturalHeight: 600 }),
    },
  );
  assert.equal(url, 'data:image/png;base64,FAKE');
  const firstImage = drawOps.indexOf('image');
  const firstStroke = drawOps.indexOf('stroke');
  const firstSticky = drawOps.findIndex((op) => op.startsWith('text:Top'));
  assert.ok(firstImage >= 0 && firstStroke > firstImage && firstSticky > firstStroke);
});

test('meeting runtime handles toolbar upload, clipboard paste, and stage drag-and-drop and ignores when locked', async () => {
  setLocale('en');
  const { byId, getElementById } = createFakeMeetingDom({
    preset: 'whiteboard-pages-zoom',
  });
  const sentActions = [];
  const fetchCalls = [];
  const fetchFn = async (url, init) => {
    fetchCalls.push({ url, init });
    return {
      ok: true,
      status: 201,
      async json() {
        return {
          asset: {
            assetId: 'wb-test-1',
            assetUrl: '/api/rooms/main/meeting-spots/meeting-consejo/whiteboard/assets/wb-test-1',
            mime: 'image/png',
            naturalWidth: 640,
            naturalHeight: 360,
            bytes: VALID_PNG_BYTES.length,
          },
        };
      },
    };
  };

  const runtime = createPrivateMeetingRuntime({
    whiteboardToolModule,
    mountSlideReader: () => byId.get('meeting-slide-reader'),
    getElementById,
    getActiveZone: () => CONSEJO,
    getSelf: () => ({
      id: 'peer-a',
      name: 'Alice',
      x: CONSEJO.x,
      north: CONSEJO.north,
      floor: CONSEJO.floor,
    }),
    getRoomId: () => 'main',
    getSessionToken: () => 'tok-123',
    fetchFn,
    triggerMeetingWhiteboardAction: (spotId, payload) => {
      sentActions.push({ spotId, payload });
      return true;
    },
    announcer: {
      announcePolite: () => {},
      resetKey: () => {},
    },
    spots,
    t,
    localizeSpot,
    getLocaleFn: () => 'en',
  });

  runtime.setActiveZone(CONSEJO);
  byId.get('meeting-board-toggle').click();

  // 1. Toolbar file input upload
  const fakeFile = new File([VALID_PNG_BYTES], 'diagram.png', { type: 'image/png' });
  const inputEl = byId.get('meeting-board-image-input');
  inputEl.files = [fakeFile];
  inputEl.dispatchEvent({ type: 'change' });
  await delay(20);
  assert.equal(fetchCalls.length, 1);
  assert.equal(sentActions.length, 1);
  assert.equal(sentActions[0].payload.action, 'item_add');
  assert.equal(sentActions[0].payload.item.type, 'image');
  assert.equal(
    sentActions[0].payload.item.assetUrl,
    '/api/rooms/main/meeting-spots/meeting-consejo/whiteboard/assets/wb-test-1',
  );

  // 2. Clipboard paste on stage
  const stageEl = byId.get('meeting-board-stage');
  stageEl.dispatchEvent({
    type: 'paste',
    target: stageEl,
    preventDefault() {},
    clipboardData: {
      items: [{ kind: 'file', type: 'image/png', getAsFile: () => fakeFile }],
    },
  });
  await delay(20);
  assert.equal(sentActions.length, 2);

  // 3. Drag-and-drop on stage
  stageEl.getBoundingClientRect = () => ({
    left: 0,
    top: 0,
    width: 960,
    height: 540,
  });
  stageEl.dispatchEvent({
    type: 'dragover',
    preventDefault() {},
    dataTransfer: { types: ['Files'] },
  });
  assert.equal(stageEl.dataset.dropActive, 'true');

  stageEl.dispatchEvent({
    type: 'drop',
    clientX: 480,
    clientY: 270,
    preventDefault() {},
    dataTransfer: { files: [fakeFile] },
  });
  await delay(20);
  assert.equal(stageEl.dataset.dropActive, undefined);
  assert.equal(sentActions.length, 3);

  // 4. Ignored when board is locked by another presenter
  runtime.applyPacket({
    type: 'meeting_presenter',
    spotId: CONSEJO.id,
    presenterId: 'peer-b',
    presenterName: 'Bob',
  });
  assert.equal(byId.get('meeting-board-tool-image').disabled, true);
  stageEl.dispatchEvent({
    type: 'paste',
    target: stageEl,
    preventDefault() {},
    clipboardData: {
      items: [{ kind: 'file', type: 'image/png', getAsFile: () => fakeFile }],
    },
  });
  stageEl.dispatchEvent({
    type: 'drop',
    clientX: 480,
    clientY: 270,
    preventDefault() {},
    dataTransfer: { files: [fakeFile] },
  });
  await delay(20);
  assert.equal(sentActions.length, 3);
});

test('per-spot and per-peer quotas isolate meeting spots and prevent cross-spot unattached eviction', async (t) => {
  const { server, origin } = await startRoomServer(t, {
    whiteboardImageMaxBytes: 1024,
    whiteboardAssetsMaxPeerBytes: 600,
    whiteboardAssetsMaxSpotBytes: 900,
    whiteboardAssetsMaxRoomBytes: 1800,
    deckUploadIpRateBurst: 40,
    teleportIntervalMs: 0,
  });

  const alice = await joinRoomClient(t, origin, 'Alice', { roomId: 'quota-iso' });
  const bob = await joinRoomClient(t, origin, 'Bob', { roomId: 'quota-iso' });
  const carol = await joinRoomClient(t, origin, 'Carol', { roomId: 'quota-iso' });
  const aliceToken = alice.welcome.resumeToken;
  const bobToken = bob.welcome.resumeToken;
  const carolToken = carol.welcome.resumeToken;

  await teleportToSpot(alice, CONSEJO.id);
  await teleportToSpot(bob, MIRADOR.id);
  await teleportToSpot(carol, CONSEJO.id);

  // Alice locks meeting-consejo and attaches a 500-byte PNG
  alice.send({ type: 'meeting_zone_lock', spotId: CONSEJO.id, action: 'lock' });
  await alice.nextPacket(
    (m) => m.type === 'meeting_zone_lock' && m.spotId === CONSEJO.id && m.locked === true,
  );

  const padded500 = Buffer.concat([VALID_PNG_BYTES, Buffer.alloc(500 - VALID_PNG_BYTES.length, 0)]);
  const aliceUp1 = await uploadWhiteboardImageHttp(
    origin,
    'quota-iso',
    CONSEJO.id,
    aliceToken,
    'a1.png',
    'image/png',
    padded500,
  );
  assert.equal(aliceUp1.status, 201);
  const { asset: aliceAsset1 } = await aliceUp1.json();

  alice.send({
    type: 'meeting_whiteboard',
    spotId: CONSEJO.id,
    action: 'item_add',
    item: {
      type: 'image',
      x: 0.2,
      y: 0.2,
      w: 0.3,
      h: 0.25,
      assetUrl: aliceAsset1.assetUrl,
      naturalWidth: aliceAsset1.naturalWidth,
      naturalHeight: aliceAsset1.naturalHeight,
    },
  });
  await alice.nextPacket(
    (m) =>
      m.type === 'meeting_whiteboard' &&
      m.action === 'item_add' &&
      m.item?.assetUrl === aliceAsset1.assetUrl,
  );

  // Alice's second 500-byte upload exceeds her 600-byte per-peer cap -> 507
  const aliceUp2 = await uploadWhiteboardImageHttp(
    origin,
    'quota-iso',
    CONSEJO.id,
    aliceToken,
    'a2.png',
    'image/png',
    padded500,
  );
  assert.equal(aliceUp2.status, 507);
  assert.equal((await aliceUp2.json()).error, 'whiteboard_storage_full');

  // Bob in meeting-mirador uploads an unattached 500-byte PNG -> 201
  const bobUnattached = await uploadWhiteboardImageHttp(
    origin,
    'quota-iso',
    MIRADOR.id,
    bobToken,
    'b-inflight.png',
    'image/png',
    padded500,
  );
  assert.equal(bobUnattached.status, 201);
  const { asset: bobInflightAsset } = await bobUnattached.json();

  // Unlock meeting-consejo so Carol can collaborate there and hit the 900-byte per-spot cap
  alice.send({ type: 'meeting_zone_lock', spotId: CONSEJO.id, action: 'unlock' });
  await alice.nextPacket(
    (m) => m.type === 'meeting_zone_lock' && m.spotId === CONSEJO.id && m.locked === false,
  );

  const padded350 = Buffer.concat([VALID_PNG_BYTES, Buffer.alloc(350 - VALID_PNG_BYTES.length, 0)]);
  const carolUp1 = await uploadWhiteboardImageHttp(
    origin,
    'quota-iso',
    CONSEJO.id,
    carolToken,
    'c1.png',
    'image/png',
    padded350,
  );
  assert.equal(carolUp1.status, 201);
  const { asset: carolAsset1 } = await carolUp1.json();
  carol.send({
    type: 'meeting_whiteboard',
    spotId: CONSEJO.id,
    action: 'item_add',
    item: {
      type: 'image',
      x: 0.4,
      y: 0.4,
      w: 0.3,
      h: 0.25,
      assetUrl: carolAsset1.assetUrl,
      naturalWidth: carolAsset1.naturalWidth,
      naturalHeight: carolAsset1.naturalHeight,
    },
  });
  await alice.nextPacket(
    (m) =>
      m.type === 'meeting_whiteboard' &&
      m.action === 'item_add' &&
      m.item?.assetUrl === carolAsset1.assetUrl,
  );

  // Carol tries a 200-byte upload in meeting-consejo: peer is 350+200<=600, but spot is 850+200>900 -> 507
  // This must NOT evict Bob's unattached in-flight upload in meeting-mirador!
  const padded200 = Buffer.concat([VALID_PNG_BYTES, Buffer.alloc(200 - VALID_PNG_BYTES.length, 0)]);
  const carolOverSpot = await uploadWhiteboardImageHttp(
    origin,
    'quota-iso',
    CONSEJO.id,
    carolToken,
    'c2.png',
    'image/png',
    padded200,
  );
  assert.equal(carolOverSpot.status, 507);
  assert.equal((await carolOverSpot.json()).error, 'whiteboard_storage_full');

  // Bob's in-flight unattached asset in meeting-mirador is still intact (GET 200 & item_add works)
  const bobGetRes = await fetch(`${origin}${bobInflightAsset.assetUrl}`, {
    headers: { origin, 'x-coco-session-token': bobToken },
  });
  assert.equal(bobGetRes.status, 200);

  bob.send({
    type: 'meeting_whiteboard',
    spotId: MIRADOR.id,
    action: 'item_add',
    item: {
      type: 'image',
      x: 0.2,
      y: 0.2,
      w: 0.3,
      h: 0.25,
      assetUrl: bobInflightAsset.assetUrl,
      naturalWidth: bobInflightAsset.naturalWidth,
      naturalHeight: bobInflightAsset.naturalHeight,
    },
  });
  await bob.nextPacket(
    (m) =>
      m.type === 'meeting_whiteboard' &&
      m.action === 'item_add' &&
      m.item?.assetUrl === bobInflightAsset.assetUrl,
  );

  // Bob can still upload a tiny PNG in meeting-mirador (500 + 67 <= 600 peer, <= 900 spot, <= 1800 room)
  const bobTiny = await uploadWhiteboardImageHttp(
    origin,
    'quota-iso',
    MIRADOR.id,
    bobToken,
    'tiny.png',
    'image/png',
    VALID_PNG_BYTES,
  );
  assert.equal(bobTiny.status, 201);

  // Alice moving to meeting-mirador still cannot bypass her 600-byte per-peer cap
  await teleportToSpot(alice, MIRADOR.id);
  const aliceCrossSpot = await uploadWhiteboardImageHttp(
    origin,
    'quota-iso',
    MIRADOR.id,
    aliceToken,
    'a3.png',
    'image/png',
    padded200,
  );
  assert.equal(aliceCrossSpot.status, 507);

  // Room memory accounting matches exact bytes stored: 500 (Alice) + 350 (Carol) + 500 (Bob) + 67 (Bob)
  assert.equal(
    server.getMeetingWhiteboardAssetMemoryBytes(),
    padded500.length + padded350.length + padded500.length + VALID_PNG_BYTES.length,
  );
});

test('deleting an image allows replacement upload when near per-peer quota by pruning deleted image history', async (t) => {
  const { server, origin } = await startRoomServer(t, {
    whiteboardImageMaxBytes: 1024,
    whiteboardAssetsMaxPeerBytes: 600,
    whiteboardAssetsMaxSpotBytes: 900,
    whiteboardAssetsMaxRoomBytes: 1800,
    deckUploadIpRateBurst: 20,
  });

  const alice = await joinRoomClient(t, origin, 'Alice', { roomId: 'quota-prune' });
  const aliceToken = alice.welcome.resumeToken;
  await teleportToSpot(alice, CONSEJO.id);

  const padded500 = Buffer.concat([VALID_PNG_BYTES, Buffer.alloc(500 - VALID_PNG_BYTES.length, 0)]);
  const up1 = await uploadWhiteboardImageHttp(
    origin,
    'quota-prune',
    CONSEJO.id,
    aliceToken,
    'first.png',
    'image/png',
    padded500,
  );
  assert.equal(up1.status, 201);
  const { asset: asset1 } = await up1.json();

  alice.send({
    type: 'meeting_whiteboard',
    spotId: CONSEJO.id,
    action: 'item_add',
    item: {
      type: 'image',
      x: 0.2,
      y: 0.2,
      w: 0.3,
      h: 0.25,
      assetUrl: asset1.assetUrl,
      naturalWidth: asset1.naturalWidth,
      naturalHeight: asset1.naturalHeight,
    },
  });
  const added = await alice.nextPacket(
    (m) => m.type === 'meeting_whiteboard' && m.action === 'item_add',
  );

  // Delete image 1 (still referenced in Alice's undo history until quota pressure)
  alice.send({
    type: 'meeting_whiteboard',
    spotId: CONSEJO.id,
    action: 'item_delete',
    itemId: added.item.id,
  });
  await alice.nextPacket((m) => m.type === 'meeting_whiteboard' && m.action === 'item_delete');
  assert.equal(server.getMeetingWhiteboardAssetMemoryBytes(), padded500.length);

  // Uploading a replacement 500-byte image prunes the deleted image from undo history and succeeds
  const up2 = await uploadWhiteboardImageHttp(
    origin,
    'quota-prune',
    CONSEJO.id,
    aliceToken,
    'replacement.png',
    'image/png',
    padded500,
  );
  assert.equal(up2.status, 201);
  assert.equal(server.getMeetingWhiteboardAssetMemoryBytes(), padded500.length);
});

test('selected whiteboard image supports keyboard and toolbar resizing, presenter-lock guards, and Enter focus restoration', () => {
  setLocale('en');
  const { doc, byId, getElementById } = createFakeMeetingDom({
    preset: 'whiteboard-items',
  });
  const sentActions = [];
  const runtime = createPrivateMeetingRuntime({
    whiteboardToolModule,
    mountSlideReader: () => byId.get('meeting-slide-reader'),
    getElementById,
    getActiveZone: () => CONSEJO,
    getSelf: () => ({
      id: 'peer-a',
      name: 'Alice',
      x: CONSEJO.x,
      north: CONSEJO.north,
      floor: CONSEJO.floor,
    }),
    getRoomId: () => 'main',
    getSessionToken: () => 'tok-123',
    triggerMeetingWhiteboardAction: (spotId, payload) => {
      sentActions.push({ spotId, payload });
      return true;
    },
    announcer: {
      announcePolite: () => {},
      resetKey: () => {},
    },
    spots,
    t,
    localizeSpot,
    getLocaleFn: () => 'en',
  });

  runtime.setActiveZone(CONSEJO);
  byId.get('meeting-board-toggle').click();

  const imageItem = {
    id: 'img-1',
    type: 'image',
    x: 0.2,
    y: 0.2,
    w: 0.4,
    h: 0.4,
    assetUrl: '/api/rooms/main/meeting-spots/meeting-consejo/whiteboard/assets/wb-img-1',
    naturalWidth: 1600,
    naturalHeight: 900,
    alt: 'Initial diagram',
    authorId: 'peer-a',
  };
  let revision = 0;
  const applyBoardItem = (item) => {
    revision += 1;
    runtime.applyPacket({
      type: 'meeting_whiteboard',
      spotId: CONSEJO.id,
      action: 'sync',
      revision,
      board: {
        revision,
        strokes: [],
        items: [item],
      },
    });
  };
  applyBoardItem(imageItem);

  const itemsLayer = byId.get('meeting-board-items-layer');
  const getImageGroup = () =>
    itemsLayer.children.find((child) => child.dataset?.itemId === 'img-1');
  const getBodyBtn = () =>
    getImageGroup().children.find((child) => child.className === 'meeting-board-item-body');
  const getImageBar = () =>
    getImageGroup().children.find((child) => child.className === 'meeting-board-image-bar');

  // Unselected image ignores keyboard resize shortcuts
  const bodyBtn = getBodyBtn();
  bodyBtn.dispatchEvent({
    type: 'keydown',
    key: '+',
    target: bodyBtn,
    preventDefault() {},
    stopPropagation() {},
  });
  assert.equal(sentActions.length, 0);

  // Select the image
  bodyBtn.click();
  const bar = getImageBar();
  assert.ok(bar, 'selected unlocked image renders image bar');
  const altInput = bar.children.find((c) => c.className === 'meeting-board-image-alt-input');
  const resizeBtns = bar.children.filter((c) =>
    String(c.className).includes('meeting-board-image-resize'),
  );
  assert.ok(altInput, 'image bar includes alt text input');
  assert.equal(resizeBtns.length, 2, 'image bar includes shrink and enlarge buttons');
  const [shrinkBtn, enlargeBtn] = resizeBtns;
  assert.equal(shrinkBtn.type, 'button');
  assert.equal(enlargeBtn.type, 'button');
  assert.ok(shrinkBtn.className.includes('meeting-board-item-action'));
  assert.ok(shrinkBtn.className.includes('target-min'));
  assert.ok(enlargeBtn.className.includes('meeting-board-item-action'));
  assert.ok(enlargeBtn.className.includes('target-min'));
  assert.equal(shrinkBtn.getAttribute('aria-label'), t('meeting.boardImageResizeSmallerAria'));
  assert.equal(enlargeBtn.getAttribute('aria-label'), t('meeting.boardImageResizeLargerAria'));

  // Keyboard '+' and '=' enlarge by 0.02 (normal) and 0.05 (Shift)
  bodyBtn.dispatchEvent({
    type: 'keydown',
    key: '=',
    shiftKey: false,
    target: bodyBtn,
    preventDefault() {},
    stopPropagation() {},
  });
  assert.equal(sentActions.length, 1);
  assert.equal(sentActions[0].payload.action, 'item_update');
  assert.deepEqual(sentActions[0].payload.patch, { x: 0.2, y: 0.2, w: 0.42, h: 0.42 });

  bodyBtn.dispatchEvent({
    type: 'keydown',
    key: '+',
    shiftKey: true,
    target: bodyBtn,
    preventDefault() {},
    stopPropagation() {},
  });
  assert.equal(sentActions.length, 2);
  assert.deepEqual(sentActions[1].payload.patch, { x: 0.2, y: 0.2, w: 0.45, h: 0.45 });

  // Keyboard '-' and '_' shrink by 0.02 (normal) and 0.05 (Shift)
  bodyBtn.dispatchEvent({
    type: 'keydown',
    key: '-',
    shiftKey: false,
    target: bodyBtn,
    preventDefault() {},
    stopPropagation() {},
  });
  assert.equal(sentActions.length, 3);
  assert.deepEqual(sentActions[2].payload.patch, { x: 0.2, y: 0.2, w: 0.38, h: 0.38 });

  bodyBtn.dispatchEvent({
    type: 'keydown',
    key: '_',
    shiftKey: true,
    target: bodyBtn,
    preventDefault() {},
    stopPropagation() {},
  });
  assert.equal(sentActions.length, 4);
  assert.deepEqual(sentActions[3].payload.patch, { x: 0.2, y: 0.2, w: 0.35, h: 0.35 });

  // Modifier keys (Ctrl/Meta/Alt) are not hijacked
  bodyBtn.dispatchEvent({
    type: 'keydown',
    key: '+',
    ctrlKey: true,
    target: bodyBtn,
    preventDefault() {},
    stopPropagation() {},
  });
  assert.equal(sentActions.length, 4);

  // Single-pointer toolbar shrink and enlarge buttons
  shrinkBtn.dispatchEvent({ type: 'click', shiftKey: false, stopPropagation() {} });
  assert.equal(sentActions.length, 5);
  assert.deepEqual(sentActions[4].payload.patch, { x: 0.2, y: 0.2, w: 0.38, h: 0.38 });

  enlargeBtn.dispatchEvent({ type: 'click', shiftKey: false, stopPropagation() {} });
  assert.equal(sentActions.length, 6);
  assert.deepEqual(sentActions[5].payload.patch, { x: 0.2, y: 0.2, w: 0.42, h: 0.42 });

  // Minimum dimension clamping at 0.04
  applyBoardItem({ ...imageItem, w: 0.05, h: 0.05 });
  shrinkBtn.dispatchEvent({ type: 'click', shiftKey: false, stopPropagation() {} });
  assert.equal(sentActions.length, 7);
  assert.deepEqual(sentActions[6].payload.patch, { x: 0.2, y: 0.2, w: 0.04, h: 0.04 });

  // Restore size and verify alt input Enter restores focus to bodyBtn (and ignores IME composition)
  applyBoardItem(imageItem);
  altInput.focus();
  assert.equal(doc.activeElement, altInput);
  altInput.value = 'Updated diagram';

  // IME composition Enter is ignored
  altInput.dispatchEvent({
    type: 'keydown',
    key: 'Enter',
    isComposing: true,
    preventDefault() {},
    stopPropagation() {},
  });
  assert.equal(doc.activeElement, altInput);
  assert.equal(sentActions.length, 7);

  // Committed Enter updates alt text and restores focus to bodyBtn
  altInput.dispatchEvent({
    type: 'keydown',
    key: 'Enter',
    isComposing: false,
    preventDefault() {},
    stopPropagation() {},
  });
  assert.equal(sentActions.length, 8);
  assert.deepEqual(sentActions[7].payload.patch, { alt: 'Updated diagram' });
  assert.equal(doc.activeElement, bodyBtn);

  // Korean locale labels update on re-render
  setLocale('ko');
  applyBoardItem(imageItem);
  assert.equal(shrinkBtn.getAttribute('aria-label'), t('meeting.boardImageResizeSmallerAria'));
  assert.equal(enlargeBtn.getAttribute('aria-label'), t('meeting.boardImageResizeLargerAria'));
  setLocale('en');

  // Presenter lock hides image bar & resize handles and blocks keyboard resizing
  runtime.applyPacket({
    type: 'meeting_presenter',
    spotId: CONSEJO.id,
    presenterId: 'peer-b',
    presenterName: 'Bob',
  });
  assert.equal(getImageBar(), undefined);
  assert.equal(
    getImageGroup().children.filter((c) => c.className === 'meeting-board-resize-handle').length,
    0,
  );
  bodyBtn.dispatchEvent({
    type: 'keydown',
    key: '+',
    target: bodyBtn,
    preventDefault() {},
    stopPropagation() {},
  });
  assert.equal(sentActions.length, 8);
});

test('post-limit strokes and non-image edits trigger zero reclamation scans while evicted image history still reclaims', async (t) => {
  const { server, origin } = await startRoomServer(t, {
    meetingWhiteboardBurst: 500,
    meetingWhiteboardIntervalMs: 1,
    deckUploadIpRateBurst: 20,
  });

  const alice = await joinRoomClient(t, origin, 'Alice', { roomId: 'gate-strokes' });
  const aliceToken = alice.welcome.resumeToken;
  await teleportToSpot(alice, CONSEJO.id);

  // Upload and attach an image so meetingWhiteboardAssets.size > 0
  const upRes = await uploadWhiteboardImageHttp(
    origin,
    'gate-strokes',
    CONSEJO.id,
    aliceToken,
    'anchor.png',
    'image/png',
    VALID_PNG_BYTES,
  );
  assert.equal(upRes.status, 201);
  const { asset } = await upRes.json();

  alice.send({
    type: 'meeting_whiteboard',
    spotId: CONSEJO.id,
    action: 'item_add',
    item: {
      type: 'image',
      x: 0.2,
      y: 0.2,
      w: 0.3,
      h: 0.25,
      assetUrl: asset.assetUrl,
      naturalWidth: asset.naturalWidth,
      naturalHeight: asset.naturalHeight,
    },
  });
  const addedImg = await alice.nextPacket(
    (m) => m.type === 'meeting_whiteboard' && m.action === 'item_add',
  );
  // Internal cached assetId must not leak to serialized WS payloads
  assert.equal('assetId' in addedImg.item, false);

  // Delete the image so it is only referenced by Alice's undo stack
  alice.send({
    type: 'meeting_whiteboard',
    spotId: CONSEJO.id,
    action: 'item_delete',
    itemId: addedImg.item.id,
  });
  await alice.nextPacket((m) => m.type === 'meeting_whiteboard' && m.action === 'item_delete');

  // Push 48 strokes (undo length reaches 50: [item_add(img), item_delete(img), 48 strokes])
  for (let i = 0; i < MEETING_WHITEBOARD_MAX_HISTORY - 2; i += 1) {
    alice.send({
      type: 'meeting_whiteboard',
      spotId: CONSEJO.id,
      action: 'stroke',
      stroke: {
        tool: 'pen',
        color: MEETING_WHITEBOARD_COLORS[0],
        width: 3,
        points: [
          [0.1, 0.1],
          [0.2, 0.2],
        ],
      },
    });
    await alice.nextPacket((m) => m.type === 'meeting_whiteboard' && m.action === 'stroke');
  }
  assert.equal(server.getMeetingWhiteboardAssetMemoryBytes(), VALID_PNG_BYTES.length);

  // Next 2 strokes evict the 2 image entries from undo -> triggers reclamation and frees the asset
  for (let i = 0; i < 2; i += 1) {
    alice.send({
      type: 'meeting_whiteboard',
      spotId: CONSEJO.id,
      action: 'stroke',
      stroke: {
        tool: 'pen',
        color: MEETING_WHITEBOARD_COLORS[0],
        width: 3,
        points: [
          [0.1, 0.1],
          [0.25, 0.25],
        ],
      },
    });
    await alice.nextPacket((m) => m.type === 'meeting_whiteboard' && m.action === 'stroke');
  }
  assert.equal(server.getMeetingWhiteboardAssetMemoryBytes(), 0);

  // Re-upload a live image on the board so meetingWhiteboardAssets.size > 0 again
  const upRes2 = await uploadWhiteboardImageHttp(
    origin,
    'gate-strokes',
    CONSEJO.id,
    aliceToken,
    'live.png',
    'image/png',
    VALID_PNG_BYTES,
  );
  assert.equal(upRes2.status, 201);
  const { asset: asset2 } = await upRes2.json();
  alice.send({
    type: 'meeting_whiteboard',
    spotId: CONSEJO.id,
    action: 'item_add',
    item: {
      type: 'image',
      x: 0.3,
      y: 0.3,
      w: 0.3,
      h: 0.25,
      assetUrl: asset2.assetUrl,
      naturalWidth: asset2.naturalWidth,
      naturalHeight: asset2.naturalHeight,
    },
  });
  await alice.nextPacket((m) => m.type === 'meeting_whiteboard' && m.action === 'item_add');

  // Record stats once undo is full of non-image strokes at the front
  const before = server.getMeetingWhiteboardAssetReclaimStats();

  // 15 post-limit strokes evict only stroke entries -> zero reclaim calls and zero scans
  for (let i = 0; i < 15; i += 1) {
    alice.send({
      type: 'meeting_whiteboard',
      spotId: CONSEJO.id,
      action: 'stroke',
      stroke: {
        tool: 'pen',
        color: MEETING_WHITEBOARD_COLORS[0],
        width: 3,
        points: [
          [0.1, 0.1],
          [0.3, 0.3],
        ],
      },
    });
    await alice.nextPacket((m) => m.type === 'meeting_whiteboard' && m.action === 'stroke');
  }

  // Undo a stroke (moves non-image stroke to redo), then add & update a sticky (evicts non-image redo + trims non-image undo)
  alice.send({ type: 'meeting_whiteboard', spotId: CONSEJO.id, action: 'undo' });
  await alice.nextPacket((m) => m.type === 'meeting_whiteboard' && m.action === 'undo');

  alice.send({
    type: 'meeting_whiteboard',
    spotId: CONSEJO.id,
    action: 'item_add',
    item: { type: 'sticky', x: 0.5, y: 0.5, w: 0.2, h: 0.2, text: 'Note' },
  });
  const stickyAdded = await alice.nextPacket(
    (m) => m.type === 'meeting_whiteboard' && m.action === 'item_add',
  );
  alice.send({
    type: 'meeting_whiteboard',
    spotId: CONSEJO.id,
    action: 'item_update',
    itemId: stickyAdded.item.id,
    patch: { text: 'Updated note' },
  });
  await alice.nextPacket((m) => m.type === 'meeting_whiteboard' && m.action === 'item_update');

  const after = server.getMeetingWhiteboardAssetReclaimStats();
  assert.equal(after.reclaimCallCount, before.reclaimCallCount);
  assert.equal(after.scanCount, before.scanCount);
  assert.equal(server.getMeetingWhiteboardAssetMemoryBytes(), VALID_PNG_BYTES.length);
});

test('item_add trims past MEETING_WHITEBOARD_MAX_ITEMS with zero scans for stickies and at most one coalesced scan for evicted images', async (t) => {
  const { server, origin } = await startRoomServer(t, {
    meetingWhiteboardBurst: 1000,
    meetingWhiteboardIntervalMs: 1,
    deckUploadIpRateBurst: 20,
  });

  const alice = await joinRoomClient(t, origin, 'Alice', { roomId: 'item-cap-coalesce' });
  const bob = await joinRoomClient(t, origin, 'Bob', { roomId: 'item-cap-coalesce' });
  const aliceToken = alice.welcome.resumeToken;
  await teleportToSpot(alice, CONSEJO.id);
  await teleportToSpot(bob, CONSEJO.id);

  // Upload an image and place it as item #1 on page-1 (by Bob, so Alice's undo stack doesn't hold it yet)
  const upRes = await uploadWhiteboardImageHttp(
    origin,
    'item-cap-coalesce',
    CONSEJO.id,
    aliceToken,
    'evict-me.png',
    'image/png',
    VALID_PNG_BYTES,
  );
  assert.equal(upRes.status, 201);
  const { asset } = await upRes.json();

  // Alice adds the image as item #1 (also enters Alice's undo stack at index 0)
  alice.send({
    type: 'meeting_whiteboard',
    spotId: CONSEJO.id,
    action: 'item_add',
    item: {
      type: 'image',
      x: 0.1,
      y: 0.1,
      w: 0.2,
      h: 0.2,
      assetUrl: asset.assetUrl,
      naturalWidth: 1,
      naturalHeight: 1,
    },
  });
  await alice.nextPacket((m) => m.type === 'meeting_whiteboard' && m.action === 'item_add');

  // Bob fills items #2..#201 (200 stickies) so Alice's undo stack still only has [image]
  for (let i = 0; i < MEETING_WHITEBOARD_MAX_ITEMS - MEETING_WHITEBOARD_MAX_HISTORY; i += 1) {
    bob.send({
      type: 'meeting_whiteboard',
      spotId: CONSEJO.id,
      action: 'item_add',
      item: { type: 'sticky', x: 0.2, y: 0.2, w: 0.1, h: 0.1, text: `b${i}` },
    });
    await bob.nextPacket((m) => m.type === 'meeting_whiteboard' && m.action === 'item_add');
  }

  // Alice fills the remaining 49 items (#202..#250) -> page now has 250 items and Alice's undo has 50 entries with the image at index 0 of BOTH
  for (let i = 0; i < MEETING_WHITEBOARD_MAX_HISTORY - 1; i += 1) {
    const label = `a${i}`;
    alice.send({
      type: 'meeting_whiteboard',
      spotId: CONSEJO.id,
      action: 'item_add',
      item: { type: 'sticky', x: 0.3, y: 0.3, w: 0.1, h: 0.1, text: label },
    });
    await alice.nextPacket(
      (m) => m.type === 'meeting_whiteboard' && m.action === 'item_add' && m.item?.text === label,
    );
  }
  assert.equal(server.getMeetingWhiteboardAssetMemoryBytes(), VALID_PNG_BYTES.length);

  // Alice's next sticky trims BOTH the image at page.items[0] AND the image at alice.undo[0] -> coalesced into 1 scan
  const beforeCoalesced = server.getMeetingWhiteboardAssetReclaimStats();
  alice.send({
    type: 'meeting_whiteboard',
    spotId: CONSEJO.id,
    action: 'item_add',
    item: { type: 'sticky', x: 0.4, y: 0.4, w: 0.1, h: 0.1, text: 'trigger-coalesce' },
  });
  await alice.nextPacket(
    (m) =>
      m.type === 'meeting_whiteboard' &&
      m.action === 'item_add' &&
      m.item?.text === 'trigger-coalesce',
  );
  const afterCoalesced = server.getMeetingWhiteboardAssetReclaimStats();
  assert.equal(afterCoalesced.scanCount - beforeCoalesced.scanCount, 1);
  assert.equal(afterCoalesced.reclaimCallCount - beforeCoalesced.reclaimCallCount, 1);
  assert.equal(server.getMeetingWhiteboardAssetMemoryBytes(), 0);

  // Upload another image so meetingWhiteboardAssets.size > 0, then trim non-image items on page-1 -> 0 scans
  const upRes2 = await uploadWhiteboardImageHttp(
    origin,
    'item-cap-coalesce',
    CONSEJO.id,
    aliceToken,
    'keep-me.png',
    'image/png',
    VALID_PNG_BYTES,
  );
  assert.equal(upRes2.status, 201);

  const beforeStickyTrim = server.getMeetingWhiteboardAssetReclaimStats();
  for (let i = 0; i < 5; i += 1) {
    const label = `trim-sticky-${i}`;
    alice.send({
      type: 'meeting_whiteboard',
      spotId: CONSEJO.id,
      action: 'item_add',
      item: { type: 'sticky', x: 0.5, y: 0.5, w: 0.1, h: 0.1, text: label },
    });
    await alice.nextPacket(
      (m) => m.type === 'meeting_whiteboard' && m.action === 'item_add' && m.item?.text === label,
    );
  }
  const afterStickyTrim = server.getMeetingWhiteboardAssetReclaimStats();
  assert.equal(afterStickyTrim.scanCount, beforeStickyTrim.scanCount);
  assert.equal(afterStickyTrim.reclaimCallCount, beforeStickyTrim.reclaimCallCount);
});

test('near-quota uploads execute at most one room scan across all fallback stages and preserve shared history references', async (t) => {
  const { server, origin } = await startRoomServer(t, {
    whiteboardImageMaxBytes: 1024,
    whiteboardAssetsMaxPeerBytes: 600,
    whiteboardAssetsMaxSpotBytes: 1200,
    whiteboardAssetsMaxRoomBytes: 2400,
    deckUploadIpRateBurst: 40,
  });

  const alice = await joinRoomClient(t, origin, 'Alice', { roomId: 'single-scan-quota' });
  const bob = await joinRoomClient(t, origin, 'Bob', { roomId: 'single-scan-quota' });
  const carol = await joinRoomClient(t, origin, 'Carol', { roomId: 'single-scan-quota' });
  const aliceToken = alice.welcome.resumeToken;
  const carolToken = carol.welcome.resumeToken;
  await teleportToSpot(alice, CONSEJO.id);
  await teleportToSpot(bob, CONSEJO.id);
  await teleportToSpot(carol, CONSEJO.id);

  const padded500 = Buffer.concat([VALID_PNG_BYTES, Buffer.alloc(500 - VALID_PNG_BYTES.length, 0)]);
  const up1 = await uploadWhiteboardImageHttp(
    origin,
    'single-scan-quota',
    CONSEJO.id,
    aliceToken,
    'first.png',
    'image/png',
    padded500,
  );
  assert.equal(up1.status, 201);
  const { asset: asset1 } = await up1.json();

  alice.send({
    type: 'meeting_whiteboard',
    spotId: CONSEJO.id,
    action: 'item_add',
    item: {
      type: 'image',
      x: 0.2,
      y: 0.2,
      w: 0.3,
      h: 0.25,
      assetUrl: asset1.assetUrl,
      naturalWidth: 1,
      naturalHeight: 1,
    },
  });
  const added1 = await alice.nextPacket(
    (m) => m.type === 'meeting_whiteboard' && m.action === 'item_add',
  );

  // 1. Near-quota upload hitting full 6-stage escalation to 507 -> exactly 1 room scan
  const beforeFull = server.getMeetingWhiteboardAssetReclaimStats();
  const fullRes = await uploadWhiteboardImageHttp(
    origin,
    'single-scan-quota',
    CONSEJO.id,
    aliceToken,
    'overflow.png',
    'image/png',
    padded500,
  );
  assert.equal(fullRes.status, 507);
  assert.equal((await fullRes.json()).error, 'whiteboard_storage_full');
  const afterFull = server.getMeetingWhiteboardAssetReclaimStats();
  assert.equal(afterFull.scanCount - beforeFull.scanCount, 1);

  // 2. Bob edits image1 (adding a reference in Bob's undo stack), then Alice deletes image1.
  //    Alice's replacement upload prunes Alice's history, but Bob's undo stack still references image1,
  //    so image1 must NOT be reclaimed when only Alice's per-peer quota is exceeded (spot cap is 1200).
  bob.send({
    type: 'meeting_whiteboard',
    spotId: CONSEJO.id,
    action: 'item_update',
    itemId: added1.item.id,
    patch: { alt: 'Bob edit' },
  });
  const bobUpdated = await alice.nextPacket(
    (m) => m.type === 'meeting_whiteboard' && m.action === 'item_update',
  );
  assert.equal('assetId' in bobUpdated.item, false);

  alice.send({
    type: 'meeting_whiteboard',
    spotId: CONSEJO.id,
    action: 'item_delete',
    itemId: added1.item.id,
  });
  await alice.nextPacket((m) => m.type === 'meeting_whiteboard' && m.action === 'item_delete');

  const beforeShared = server.getMeetingWhiteboardAssetReclaimStats();
  const sharedRes = await uploadWhiteboardImageHttp(
    origin,
    'single-scan-quota',
    CONSEJO.id,
    aliceToken,
    'blocked-by-bob-history.png',
    'image/png',
    padded500,
  );
  assert.equal(sharedRes.status, 507);
  const afterShared = server.getMeetingWhiteboardAssetReclaimStats();
  assert.equal(afterShared.scanCount - beforeShared.scanCount, 1);
  assert.equal(server.getMeetingWhiteboardAssetMemoryBytes(), padded500.length);

  // 3. Once Bob disconnects (clearing Bob's history), image1 is reclaimed.
  //    Carol uploads, attaches, deletes, and uploads a replacement -> prunes Carol's deleted image history
  //    and reclaims asset2 in a SINGLE room scan.
  bob.ws.close();
  await delay(50);
  assert.equal(server.getMeetingWhiteboardAssetMemoryBytes(), 0);

  const up2 = await uploadWhiteboardImageHttp(
    origin,
    'single-scan-quota',
    CONSEJO.id,
    carolToken,
    'solo.png',
    'image/png',
    padded500,
  );
  assert.equal(up2.status, 201);
  const { asset: asset2 } = await up2.json();
  carol.send({
    type: 'meeting_whiteboard',
    spotId: CONSEJO.id,
    action: 'item_add',
    item: {
      type: 'image',
      x: 0.2,
      y: 0.2,
      w: 0.3,
      h: 0.25,
      assetUrl: asset2.assetUrl,
      naturalWidth: 1,
      naturalHeight: 1,
    },
  });
  const added2 = await carol.nextPacket(
    (m) =>
      m.type === 'meeting_whiteboard' &&
      m.action === 'item_add' &&
      m.item?.assetUrl === asset2.assetUrl,
  );
  carol.send({
    type: 'meeting_whiteboard',
    spotId: CONSEJO.id,
    action: 'item_delete',
    itemId: added2.item.id,
  });
  await carol.nextPacket(
    (m) =>
      m.type === 'meeting_whiteboard' && m.action === 'item_delete' && m.itemId === added2.item.id,
  );

  // Replacement upload prunes Carol's deleted image history and reclaims asset2 in a SINGLE room scan
  const beforePrune = server.getMeetingWhiteboardAssetReclaimStats();
  const up3 = await uploadWhiteboardImageHttp(
    origin,
    'single-scan-quota',
    CONSEJO.id,
    carolToken,
    'replacement.png',
    'image/png',
    padded500,
  );
  assert.equal(up3.status, 201);
  const afterPrune = server.getMeetingWhiteboardAssetReclaimStats();
  assert.equal(afterPrune.scanCount - beforePrune.scanCount, 1);
  assert.equal(server.getMeetingWhiteboardAssetMemoryBytes(), padded500.length);
});
