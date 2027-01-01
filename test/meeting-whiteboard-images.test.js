import assert from 'node:assert/strict';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import {
  isSafeMeetingWhiteboardAssetUrl,
  MEETING_WHITEBOARD_ASSETS_MAX_ROOM_BYTES,
  MEETING_WHITEBOARD_IMAGE_ALT_MAX_LENGTH,
  MEETING_WHITEBOARD_IMAGE_MAX_BYTES,
  MEETING_WHITEBOARD_ITEM_TYPES,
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
  assert.equal(MEETING_WHITEBOARD_ASSETS_MAX_ROOM_BYTES, 20 * 1024 * 1024);
  assert.equal(MEETING_WHITEBOARD_IMAGE_ALT_MAX_LENGTH, 200);

  const safeUrl = '/api/rooms/main/meeting-spots/meeting-consejo/whiteboard/assets/wb-img-12345678';
  assert.equal(isSafeMeetingWhiteboardAssetUrl(safeUrl), true);
  assert.deepEqual(parseMeetingWhiteboardAssetUrl(safeUrl), {
    encodedRoomId: 'main',
    encodedSpotId: 'meeting-consejo',
    assetId: 'wb-img-12345678',
  });
  assert.equal(isSafeMeetingWhiteboardAssetUrl('https://evil.example/a.png'), false);
  assert.equal(isSafeMeetingWhiteboardAssetUrl('javascript:alert(1)'), false);
  assert.equal(isSafeMeetingWhiteboardAssetUrl('data:image/png;base64,AAAA'), false);
  assert.equal(isSafeMeetingWhiteboardAssetUrl('/api/rooms/main/deck/x/assets/y'), false);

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
  assert.ok(isSafeMeetingWhiteboardAssetUrl(pngAsset.assetUrl));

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
