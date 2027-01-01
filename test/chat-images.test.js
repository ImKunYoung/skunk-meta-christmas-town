import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import {
  CHAT_IMAGE_ALT_MAX_LENGTH,
  CHAT_IMAGE_MAX_BYTES,
  CHAT_IMAGE_ROOM_MAX_BYTES,
  formatChatFileSize,
  isAllowedChatImageMime,
} from '../shared/chat-attachments.js';
import { createAnnouncer } from '../src/announcer.js';
import { populateChatLine } from '../src/chat-format.js';
import { createChatImageController } from '../src/chat-images.js';
import { createHudOverlayManager } from '../src/hud-controls.js';
import { MESSAGES_EN_HUD } from '../src/i18n-en-hud.js';
import { MESSAGES_KO_HUD } from '../src/i18n-ko-hud.js';
import { VALID_JPEG_BYTES, VALID_PNG_BYTES, VALID_WEBP_BYTES } from './helpers/image-fixtures.js';
import { buildChatAssetFormData } from './helpers/multipart-fixtures.js';
import { joinRoomClient, startRoomServer } from './helpers/room-ws-harness.js';

async function uploadImage(origin, roomId, sessionToken, body, extraHeaders = {}) {
  return fetch(`${origin}/api/rooms/${encodeURIComponent(roomId)}/chat-assets`, {
    method: 'POST',
    headers: {
      Origin: origin,
      ...(sessionToken ? { 'X-Coco-Session-Token': sessionToken } : {}),
      ...extraHeaders,
    },
    body: buildChatAssetFormData(body),
  });
}

test('shared chat-attachments helpers validate MIME types and file sizes', () => {
  assert.equal(isAllowedChatImageMime('image/png'), true);
  assert.equal(isAllowedChatImageMime('image/jpeg'), true);
  assert.equal(isAllowedChatImageMime('image/webp'), true);
  assert.equal(isAllowedChatImageMime('image/svg+xml'), false);
  assert.equal(isAllowedChatImageMime('application/pdf'), false);

  assert.equal(formatChatFileSize(512), '512 B');
  assert.equal(formatChatFileSize(420 * 1024), '420 KB');
  assert.equal(formatChatFileSize(1.5 * 1024 * 1024), '1.5 MB');
});

test('POST /api/rooms/:roomId/chat-assets enforces auth, same-origin, magic bytes, 2 MiB cap, and rate limits', async (t) => {
  const { origin } = await startRoomServer(t);
  const alice = await joinRoomClient(t, origin, 'Alice');

  // Missing / invalid session token -> 401
  const unauthRes = await uploadImage(origin, 'main', '', {
    data: VALID_PNG_BYTES.toString('base64'),
    mimeType: 'image/png',
  });
  assert.equal(unauthRes.status, 401);
  assert.equal((await unauthRes.json()).error, 'unauthorized');

  // Cross-origin -> 403
  const crossOriginRes = await uploadImage(
    origin,
    'main',
    alice.welcome.resumeToken,
    { data: VALID_PNG_BYTES.toString('base64'), mimeType: 'image/png' },
    { Origin: 'https://evil.example' },
  );
  assert.equal(crossOriginRes.status, 403);
  assert.equal((await crossOriginRes.json()).error, 'forbidden_origin');

  // Mismatched magic bytes (PNG bytes declared as JPEG) -> 415
  const mismatchRes = await uploadImage(origin, 'main', alice.welcome.resumeToken, {
    data: VALID_PNG_BYTES.toString('base64'),
    mimeType: 'image/jpeg',
  });
  assert.equal(mismatchRes.status, 415);
  assert.equal((await mismatchRes.json()).error, 'unsupported_media_type');

  // Unsupported SVG -> 415
  const svgRes = await uploadImage(origin, 'main', alice.welcome.resumeToken, {
    data: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>').toString('base64'),
    mimeType: 'image/png',
  });
  assert.equal(svgRes.status, 415);

  // Oversized > 2 MiB -> 413
  const oversized = Buffer.concat([VALID_PNG_BYTES, Buffer.alloc(CHAT_IMAGE_MAX_BYTES + 1024)]);
  const tooLargeRes = await uploadImage(origin, 'main', alice.welcome.resumeToken, {
    data: oversized.toString('base64'),
    mimeType: 'image/png',
  });
  assert.equal(tooLargeRes.status, 413);
  assert.equal((await tooLargeRes.json()).error, 'image_too_large');

  // Fresh peer for valid PNG/JPEG/WebP + rate-limit burst test (burst = 3)
  const bob = await joinRoomClient(t, origin, 'Bob');
  const pngRes = await uploadImage(origin, 'main', bob.welcome.resumeToken, {
    data: `data:image/png;base64,${VALID_PNG_BYTES.toString('base64')}`,
    mimeType: 'image/png',
    width: 100,
    height: 80,
    alt: 'bridge.png',
  });
  assert.equal(pngRes.status, 201);
  const pngBody = await pngRes.json();
  assert.equal(pngBody.attachment.mimeType, 'image/png');
  assert.equal(pngBody.attachment.width, 100);
  assert.equal(pngBody.attachment.height, 80);
  assert.equal(pngBody.attachment.alt, 'bridge.png');
  assert.match(
    pngBody.attachment.url,
    /^\/api\/rooms\/[A-Za-z0-9._~%-]+\/chat-assets\/[A-Za-z0-9-]+$/,
  );

  const jpegRes = await uploadImage(origin, 'main', bob.welcome.resumeToken, {
    data: VALID_JPEG_BYTES.toString('base64'),
    mimeType: 'image/jpeg',
  });
  assert.equal(jpegRes.status, 201);

  const webpRes = await uploadImage(origin, 'main', bob.welcome.resumeToken, {
    data: VALID_WEBP_BYTES.toString('base64'),
    mimeType: 'image/webp',
  });
  assert.equal(webpRes.status, 201);

  // 4th immediate upload hits token-bucket rate limit -> 429
  const rateLimitedRes = await uploadImage(origin, 'main', bob.welcome.resumeToken, {
    data: VALID_PNG_BYTES.toString('base64'),
    mimeType: 'image/png',
  });
  assert.equal(rateLimitedRes.status, 429);
  assert.equal((await rateLimitedRes.json()).error, 'rate_limited');
});

test('room chat image broadcasts, replays in history, serves with security headers, and purges on chat_delete', async (t) => {
  const { server, origin } = await startRoomServer(t);
  const alice = await joinRoomClient(t, origin, 'Alice');
  const bob = await joinRoomClient(t, origin, 'Bob');

  const uploadRes = await uploadImage(origin, 'main', alice.welcome.resumeToken, {
    data: VALID_PNG_BYTES.toString('base64'),
    mimeType: 'image/png',
    alt: 'lighting.png',
  });
  assert.equal(uploadRes.status, 201);
  const { attachment } = await uploadRes.json();
  assert.equal(server.getChatAssetMemoryBytes(), VALID_PNG_BYTES.length);

  // Send image-only (empty caption) in room chat
  alice.send({
    type: 'chat',
    text: '',
    scope: 'room',
    attachment: { assetId: attachment.assetId, alt: 'lighting.png' },
  });
  const aliceMsg = await alice.nextPacket(
    (m) => m.type === 'chat' && m.attachment?.assetId === attachment.assetId,
  );
  const bobMsg = await bob.nextPacket(
    (m) => m.type === 'chat' && m.attachment?.assetId === attachment.assetId,
  );
  assert.equal(aliceMsg.text, '');
  assert.equal(bobMsg.attachment.url, attachment.url);

  // Newly joining peer receives attachment in room history
  const carol = await joinRoomClient(t, origin, 'Carol');
  const historyMatch = carol.welcome.history.find((h) => h.messageId === aliceMsg.messageId);
  assert.ok(historyMatch);
  assert.equal(historyMatch.attachment.assetId, attachment.assetId);

  // Authenticated room member fetches asset with security headers
  const assetRes = await fetch(`${origin}${attachment.url}`, {
    headers: { 'X-Coco-Session-Token': carol.welcome.resumeToken },
  });
  assert.equal(assetRes.status, 200);
  assert.equal(assetRes.headers.get('content-type'), 'image/png');
  assert.equal(assetRes.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(assetRes.headers.get('cache-control'), 'private, max-age=3600, immutable');
  assert.match(assetRes.headers.get('content-security-policy') ?? '', /default-src 'self'/);
  assert.match(assetRes.headers.get('content-security-policy') ?? '', /img-src 'self' blob:/);
  const downloaded = Buffer.from(await assetRes.arrayBuffer());
  assert.deepEqual(downloaded, VALID_PNG_BYTES);

  // Reusing an already-attached asset fails with attachment_invalid
  await new Promise((r) => setTimeout(r, 450));
  alice.send({
    type: 'chat',
    text: 'reuse attempt',
    scope: 'room',
    attachment: { assetId: attachment.assetId },
  });
  const reuseErr = await alice.nextPacket((m) => m.type === 'chat_error');
  assert.equal(reuseErr.code, 'attachment_invalid');

  // Deleting message immediately purges binary from server memory -> 404
  alice.send({ type: 'chat_delete', messageId: aliceMsg.messageId });
  await bob.nextPacket((m) => m.type === 'chat_delete' && m.messageId === aliceMsg.messageId);
  assert.equal(server.getChatAssetMemoryBytes(), 0);

  const afterDeleteRes = await fetch(`${origin}${attachment.url}`, {
    headers: { 'X-Coco-Session-Token': bob.welcome.resumeToken },
  });
  assert.equal(afterDeleteRes.status, 404);
});

test('DM and nearby image attachments enforce audience authorization and chatPaused/block guardrails', async (t) => {
  const { origin } = await startRoomServer(t);
  const roomId = 'dm-nearby-room';
  const alice = await joinRoomClient(t, origin, 'Alice', { roomId: roomId });
  const bob = await joinRoomClient(t, origin, 'Bob', { roomId: roomId });
  const carol = await joinRoomClient(t, origin, 'Carol', { roomId: roomId });

  // DM image from Alice to Bob
  const dmUpload = await uploadImage(origin, roomId, alice.welcome.resumeToken, {
    data: VALID_PNG_BYTES.toString('base64'),
    mimeType: 'image/png',
    alt: 'secret-dm.png',
  });
  assert.equal(dmUpload.status, 201);
  const dmAsset = (await dmUpload.json()).attachment;

  alice.send({
    type: 'chat',
    text: 'Private screenshot',
    to: bob.welcome.self.id,
    attachment: { assetId: dmAsset.assetId },
  });
  const bobDm = await bob.nextPacket(
    (m) => m.type === 'chat' && m.dm && m.attachment?.assetId === dmAsset.assetId,
  );
  assert.equal(bobDm.text, 'Private screenshot');

  // Sender & recipient can download DM image
  const aliceGet = await fetch(`${origin}${dmAsset.url}`, {
    headers: { 'X-Coco-Session-Token': alice.welcome.resumeToken },
  });
  assert.equal(aliceGet.status, 200);
  const bobGet = await fetch(`${origin}${dmAsset.url}`, {
    headers: { 'X-Coco-Session-Token': bob.welcome.resumeToken },
  });
  assert.equal(bobGet.status, 200);

  // Carol (not in DM) gets 403
  const carolDmGet = await fetch(`${origin}${dmAsset.url}`, {
    headers: { 'X-Coco-Session-Token': carol.welcome.resumeToken },
  });
  assert.equal(carolDmGet.status, 403);

  // Move Carol far away to test nearby audience isolation
  carol.send({ type: 'teleport', targetType: 'spot', spotId: 'meeting-mirador' });
  await carol.nextPacket((m) => m.type === 'teleport');

  await new Promise((r) => setTimeout(r, 450));
  const nearbyUpload = await uploadImage(origin, roomId, alice.welcome.resumeToken, {
    data: VALID_JPEG_BYTES.toString('base64'),
    mimeType: 'image/jpeg',
    alt: 'nearby.jpg',
  });
  assert.equal(nearbyUpload.status, 201);
  const nearbyAsset = (await nearbyUpload.json()).attachment;

  alice.send({
    type: 'chat',
    text: 'Nearby pic',
    scope: 'nearby',
    attachment: { assetId: nearbyAsset.assetId },
  });
  await bob.nextPacket(
    (m) =>
      m.type === 'chat' && m.scope === 'nearby' && m.attachment?.assetId === nearbyAsset.assetId,
  );

  // Bob (nearby) gets 200, Carol (far away) gets 403
  const bobNearbyGet = await fetch(`${origin}${nearbyAsset.url}`, {
    headers: { 'X-Coco-Session-Token': bob.welcome.resumeToken },
  });
  assert.equal(bobNearbyGet.status, 200);
  const carolNearbyGet = await fetch(`${origin}${nearbyAsset.url}`, {
    headers: { 'X-Coco-Session-Token': carol.welcome.resumeToken },
  });
  assert.equal(carolNearbyGet.status, 403);

  // Host pauses room chat -> Bob cannot send room image
  alice.send({ type: 'room_settings', chatPaused: true });
  await bob.nextPacket((m) => m.type === 'room_settings' && m.roomSettings?.chatPaused === true);

  const pausedUpload = await uploadImage(origin, roomId, bob.welcome.resumeToken, {
    data: VALID_PNG_BYTES.toString('base64'),
    mimeType: 'image/png',
  });
  assert.equal(pausedUpload.status, 201);
  const pausedAsset = (await pausedUpload.json()).attachment;

  bob.send({
    type: 'chat',
    text: 'Should be blocked',
    scope: 'room',
    attachment: { assetId: pausedAsset.assetId },
  });
  const pausedErr = await bob.nextPacket((m) => m.type === 'chat_error');
  assert.equal(pausedErr.code, 'chat_paused');
});

test('per-room 16 MiB cap evicts oldest chat images FIFO and idle room dispose clears memory', async (t) => {
  const { server, origin } = await startRoomServer(t, { roomIdleTtlMs: 80 });
  const roomId = 'fifo-test-room';

  // Use 3 peers so we stay within per-peer upload burst (3 each = 9 uploads of 2 MiB = 18 MiB)
  const peers = [
    await joinRoomClient(t, origin, 'Peer1', { roomId: roomId }),
    await joinRoomClient(t, origin, 'Peer2', { roomId: roomId }),
    await joinRoomClient(t, origin, 'Peer3', { roomId: roomId }),
  ];

  const chunk2MiB = Buffer.concat([
    VALID_PNG_BYTES,
    Buffer.alloc(CHAT_IMAGE_MAX_BYTES - VALID_PNG_BYTES.length, 0x41),
  ]);
  const b64 = chunk2MiB.toString('base64');

  const uploadedUrls = [];
  for (let i = 0; i < 9; i++) {
    const peer = peers[i % peers.length];
    const res = await uploadImage(origin, roomId, peer.welcome.resumeToken, {
      data: b64,
      mimeType: 'image/png',
      alt: `img-${i}.png`,
    });
    assert.equal(res.status, 201);
    const { attachment } = await res.json();
    uploadedUrls.push(attachment.url);
  }

  // Memory is capped at 16 MiB and the very first (oldest) asset was evicted FIFO
  assert.ok(server.getChatAssetMemoryBytes() <= CHAT_IMAGE_ROOM_MAX_BYTES);
  const oldestRes = await fetch(`${origin}${uploadedUrls[0]}`, {
    headers: { 'X-Coco-Session-Token': peers[0].welcome.resumeToken },
  });
  assert.equal(oldestRes.status, 404);

  // Latest asset is still present
  const newestRes = await fetch(`${origin}${uploadedUrls[8]}`, {
    headers: { 'X-Coco-Session-Token': peers[2].welcome.resumeToken },
  });
  assert.equal(newestRes.status, 200);

  // All peers explicitly leave -> idle room dispose clears all chat assets
  for (const peer of peers) {
    peer.send({ type: 'leave' });
  }
  await new Promise((r) => setTimeout(r, 250));
  assert.equal(server.getChatAssetMemoryBytes(), 0);
});

test('populateChatLine renders inline thumbnail with lightbox callback and omits thumbnail on deleted tombstone', () => {
  function makeMockDoc() {
    const createNode = (tagName) => {
      const listeners = new Map();
      const el = {
        tagName: tagName.toUpperCase(),
        className: '',
        classList: {
          add(...cls) {
            const set = new Set(el.className.split(/\s+/).filter(Boolean));
            for (const c of cls) set.add(c);
            el.className = [...set].join(' ');
          },
          remove(...cls) {
            const set = new Set(el.className.split(/\s+/).filter(Boolean));
            for (const c of cls) set.delete(c);
            el.className = [...set].join(' ');
          },
        },
        dataset: {},
        style: { setProperty() {} },
        attrs: {},
        children: [],
        textContent: '',
        setAttribute(k, v) {
          el.attrs[k] = String(v);
        },
        append(...nodes) {
          el.children.push(...nodes);
        },
        replaceChildren(...nodes) {
          el.children = [...nodes];
        },
        addEventListener(type, fn) {
          listeners.set(type, fn);
        },
        click() {
          listeners.get('click')?.({ stopPropagation() {} });
        },
      };
      return el;
    };
    return {
      createElement: createNode,
      createElementNS: (_ns, tag) => createNode(tag),
      createTextNode: (text) => ({ nodeType: 3, textContent: text }),
      createDocumentFragment: () => createNode('fragment'),
    };
  }

  function findFirst(node, pred) {
    if (!node || typeof node !== 'object') return null;
    if (pred(node)) return node;
    for (const child of node.children ?? []) {
      const found = findFirst(child, pred);
      if (found) return found;
    }
    return null;
  }

  const doc = makeMockDoc();
  const line = doc.createElement('li');
  let renderedPayload = null;
  const attachment = {
    assetId: 'asset-42',
    url: '/api/rooms/main/chat-assets/asset-42',
    mimeType: 'image/png',
    width: 320,
    height: 180,
    alt: 'bridge-layout.png',
  };

  populateChatLine(
    line,
    {
      messageId: 'msg-1',
      id: 'p1',
      name: 'Mateo',
      color: '#f4b860',
      text: 'Updated bridge lighting layout',
      timestamp: Date.now(),
      attachment,
    },
    {
      t: (key) => key,
      formatChatTime: () => '9:42 PM',
      renderAttachment: (container, payload, targetDoc) => {
        renderedPayload = payload;
        const btn = targetDoc.createElement('button');
        btn.className = 'chat-attachment-btn';
        const img = targetDoc.createElement('img');
        img.className = 'chat-attachment-thumb';
        img.src = payload.attachment.url;
        img.alt = payload.attachment.alt;
        btn.append(img);
        container.append(btn);
      },
      doc,
    },
  );

  const thumbBtn = findFirst(line, (n) => n.className === 'chat-attachment-btn');
  const thumbImg = findFirst(line, (n) => n.className === 'chat-attachment-thumb');
  assert.ok(thumbBtn, 'Expected inline thumbnail button');
  assert.ok(thumbImg, 'Expected inline thumbnail image');
  assert.equal(thumbImg.src, attachment.url);
  assert.equal(thumbImg.alt, 'bridge-layout.png');
  assert.equal(renderedPayload?.attachment?.assetId, 'asset-42');

  // Deleted tombstone should not render any attachment
  renderedPayload = null;
  populateChatLine(
    line,
    {
      messageId: 'msg-1',
      id: 'p1',
      name: 'Mateo',
      color: '#f4b860',
      text: '',
      timestamp: Date.now(),
      deleted: true,
      attachment,
    },
    {
      t: (key) => key,
      formatChatTime: () => '9:42 PM',
      renderAttachment: () => {
        renderedPayload = 'should-not-run';
      },
      doc,
    },
  );
  assert.equal(renderedPayload, null);
  assert.equal(
    findFirst(line, (n) => n.className === 'chat-attachment-btn'),
    null,
  );
});

test('POST /api/rooms/:roomId/chat-assets gates auth, room lookup, and per-peer rate limit before JSON body parsing', async (t) => {
  const { origin, port } = await startRoomServer(t);

  // Unauthenticated POST (missing token) with malformed JSON returns 401 unauthorized (not 400 image_invalid).
  const malformedUnauth = await fetch(`${origin}/api/rooms/main/chat-assets`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: origin,
    },
    body: '{not-valid-json',
  });
  assert.equal(malformedUnauth.status, 401);
  assert.equal(malformedUnauth.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await malformedUnauth.json(), { error: 'unauthorized' });

  // Invalid session token with malformed JSON returns 401 unauthorized before body parsing.
  const invalidToken = await fetch(`${origin}/api/rooms/main/chat-assets`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: origin,
      'X-Coco-Session-Token': 'dummy-unauth-token',
    },
    body: '{not-valid-json',
  });
  assert.equal(invalidToken.status, 401);
  assert.equal(invalidToken.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await invalidToken.json(), { error: 'unauthorized' });

  // Missing room with a session token and malformed JSON returns uniform 401 unauthorized before body parsing.
  const missingRoom = await fetch(`${origin}/api/rooms/no-such-room/chat-assets`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: origin,
      'X-Coco-Session-Token': 'fake-session-token',
    },
    body: '{not-valid-json',
  });
  assert.equal(missingRoom.status, 401);
  assert.equal(missingRoom.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await missingRoom.json(), { error: 'unauthorized' });

  // Syntactically invalid room ID with a session token and malformed JSON returns 400 invalid_room before body parsing.
  const invalidRoom = await fetch(`${origin}/api/rooms/INVALID_ROOM/chat-assets`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: origin,
      'X-Coco-Session-Token': 'fake-session-token',
    },
    body: '{not-valid-json',
  });
  assert.equal(invalidRoom.status, 400);
  assert.equal(invalidRoom.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await invalidRoom.json(), { error: 'invalid_room' });

  // Unauthenticated or invalid-token POST declaring a 4.5 MiB body responds immediately with 401
  // without waiting for or buffering the request body (proving chatAssetJsonParser is not invoked).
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
              cacheControl: res.headers['cache-control'],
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

  const oversizeNoToken = await postUnconsumedHeaders(
    '/api/rooms/main/chat-assets',
    Math.floor(4.5 * 1024 * 1024),
  );
  assert.equal(oversizeNoToken.status, 401);
  assert.equal(oversizeNoToken.cacheControl, 'no-store');
  assert.deepEqual(oversizeNoToken.body, { error: 'unauthorized' });

  const oversizeBadToken = await postUnconsumedHeaders(
    '/api/rooms/main/chat-assets',
    Math.floor(3.5 * 1024 * 1024),
    { 'X-Coco-Session-Token': 'fake-session-token' },
  );
  assert.equal(oversizeBadToken.status, 401);
  assert.equal(oversizeBadToken.cacheControl, 'no-store');
  assert.deepEqual(oversizeBadToken.body, { error: 'unauthorized' });

  // Authenticated peer sending malformed JSON gets 400 image_invalid without consuming per-peer chatUpload quota.
  const alice = await joinRoomClient(t, origin, 'Alice');
  const malformedAuth = await fetch(`${origin}/api/rooms/main/chat-assets`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: origin,
      'X-Coco-Session-Token': alice.welcome.resumeToken,
    },
    body: '{not-valid-json',
  });
  assert.equal(malformedAuth.status, 400);
  assert.equal(malformedAuth.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await malformedAuth.json(), { error: 'image_invalid' });

  // Alice still has her full burst of 3 valid uploads; after exhausting them, malformed JSON is rejected pre-parse with 429.
  for (let i = 0; i < 3; i++) {
    const okRes = await uploadImage(origin, 'main', alice.welcome.resumeToken, {
      data: VALID_PNG_BYTES.toString('base64'),
      mimeType: 'image/png',
    });
    assert.equal(okRes.status, 201);
  }
  const rateLimitedMalformed = await fetch(`${origin}/api/rooms/main/chat-assets`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: origin,
      'X-Coco-Session-Token': alice.welcome.resumeToken,
    },
    body: '{not-valid-json',
  });
  assert.equal(rateLimitedMalformed.status, 429);
  assert.equal(rateLimitedMalformed.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await rateLimitedMalformed.json(), { error: 'rate_limited' });
});

test('per-IP rate limiting throttles repeated unauthenticated chat asset upload probes', async (t) => {
  const { origin } = await startRoomServer(t, {
    deckUploadIpRateBurst: 3,
    deckUploadIpRateIntervalMs: 60_000,
  });
  const malformedBody = Buffer.from('{not-json', 'utf8');

  for (let i = 0; i < 3; i++) {
    const res = await fetch(`${origin}/api/rooms/main/chat-assets`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: origin,
        'X-Coco-Session-Token': 'dummy-unauth-token',
      },
      body: malformedBody,
    });
    assert.equal(res.status, 401);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await res.json(), { error: 'unauthorized' });
  }

  const throttled = await fetch(`${origin}/api/rooms/main/chat-assets`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: origin,
      'X-Coco-Session-Token': 'dummy-unauth-token',
    },
    body: malformedBody,
  });
  assert.equal(throttled.status, 429);
  assert.equal(throttled.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await throttled.json(), { error: 'rate_limited' });
});

test('chat asset upload validates omitted MIME, disallowed MIME, empty file, exact byte limit, and streaming multipart cap', async (t) => {
  const { origin } = await startRoomServer(t);
  const p1 = await joinRoomClient(t, origin, 'P1');
  const p2 = await joinRoomClient(t, origin, 'P2');

  // Oversized multipart upload (> 2 MiB + metadata budget) -> 413 image_too_large from streaming multipart parser.
  const parserTooLargeRes = await uploadImage(origin, 'main', p1.welcome.resumeToken, {
    bytes: Buffer.alloc(CHAT_IMAGE_MAX_BYTES + 128 * 1024, 0x41),
    mimeType: 'image/png',
    filename: 'huge.png',
  });
  assert.equal(parserTooLargeRes.status, 413);
  assert.deepEqual(await parserTooLargeRes.json(), { error: 'image_too_large' });

  // Disallowed declared MIME -> 415 unsupported_media_type.
  const disallowedMimeRes = await uploadImage(origin, 'main', p1.welcome.resumeToken, {
    bytes: VALID_PNG_BYTES,
    mimeType: 'image/svg+xml',
  });
  assert.equal(disallowedMimeRes.status, 415);
  assert.deepEqual(await disallowedMimeRes.json(), { error: 'unsupported_media_type' });

  // Empty file part -> 400 image_invalid.
  const emptyDataRes = await uploadImage(origin, 'main', p1.welcome.resumeToken, {
    bytes: Buffer.alloc(0),
    mimeType: 'image/png',
  });
  assert.equal(emptyDataRes.status, 400);
  assert.deepEqual(await emptyDataRes.json(), { error: 'image_invalid' });

  // Missing file part -> 400 image_invalid.
  const missingFileForm = new FormData();
  missingFileForm.append('mimeType', 'image/png');
  const zeroBytesRes = await fetch(`${origin}/api/rooms/main/chat-assets`, {
    method: 'POST',
    headers: {
      Origin: origin,
      'X-Coco-Session-Token': p1.welcome.resumeToken,
    },
    body: missingFileForm,
  });
  assert.equal(zeroBytesRes.status, 400);
  assert.deepEqual(await zeroBytesRes.json(), { error: 'image_invalid' });

  // Exact byte limit check (CHAT_IMAGE_MAX_BYTES + 1) -> 413 image_too_large.
  const nearLimit = Buffer.concat([
    VALID_PNG_BYTES,
    Buffer.alloc(CHAT_IMAGE_MAX_BYTES + 1 - VALID_PNG_BYTES.length, 0x41),
  ]);
  const exactCapRes = await uploadImage(origin, 'main', p2.welcome.resumeToken, {
    bytes: nearLimit,
    mimeType: 'image/png',
  });
  assert.equal(exactCapRes.status, 413);
  assert.deepEqual(await exactCapRes.json(), { error: 'image_too_large' });

  // Omitted mimeType falls back to magic-byte detection -> 201 image/png.
  const omittedMimeRes = await uploadImage(origin, 'main', p2.welcome.resumeToken, {
    bytes: VALID_PNG_BYTES,
  });
  assert.equal(omittedMimeRes.status, 201);
  const omittedBody = await omittedMimeRes.json();
  assert.equal(omittedBody.attachment.mimeType, 'image/png');
});

test('non-moderator unattached uploads during chatPaused cannot evict attached room images and are capped per peer', async (t) => {
  const { server, origin } = await startRoomServer(t, {
    maxConnectionsPerIp: 16,
    maxPlayersPerIp: 16,
    deckUploadIpRateBurst: 40,
  });
  const roomId = 'protect-attached-room';
  const host = await joinRoomClient(t, origin, 'Host', { roomId });
  const visitor = await joinRoomClient(t, origin, 'Visitor', { roomId });

  // 1. Host uploads and attaches a 1x1 PNG, verifies GET -> 200, then pauses chat.
  const hostUpload = await uploadImage(origin, roomId, host.welcome.resumeToken, {
    data: VALID_PNG_BYTES.toString('base64'),
    mimeType: 'image/png',
    alt: 'host-pinned.png',
  });
  assert.equal(hostUpload.status, 201);
  const hostAttachment = (await hostUpload.json()).attachment;

  host.send({
    type: 'chat',
    text: 'Host announcement image',
    scope: 'room',
    attachment: { assetId: hostAttachment.assetId },
  });
  await visitor.nextPacket(
    (m) => m.type === 'chat' && m.attachment?.assetId === hostAttachment.assetId,
  );

  const hostInitialGet = await fetch(`${origin}${hostAttachment.url}`, {
    headers: { 'X-Coco-Session-Token': host.welcome.resumeToken },
  });
  assert.equal(hostInitialGet.status, 200);

  host.send({ type: 'room_settings', chatPaused: true });
  await visitor.nextPacket(
    (m) => m.type === 'room_settings' && m.roomSettings?.chatPaused === true,
  );

  // 2. Non-moderator uploads 9 unattached 2 MiB PNGs.
  const padded2MiB = Buffer.concat([
    VALID_PNG_BYTES,
    Buffer.alloc(CHAT_IMAGE_MAX_BYTES - VALID_PNG_BYTES.length, 0x42),
  ]);
  const paddedB64 = padded2MiB.toString('base64');

  const visitorUrls = [];
  for (let i = 0; i < 9; i++) {
    let res = await uploadImage(origin, roomId, visitor.welcome.resumeToken, {
      data: paddedB64,
      mimeType: 'image/png',
      alt: `pad-${i}.png`,
    });
    if (res.status === 429) {
      await new Promise((r) => setTimeout(r, 1600));
      res = await uploadImage(origin, roomId, visitor.welcome.resumeToken, {
        data: paddedB64,
        mimeType: 'image/png',
        alt: `pad-${i}.png`,
      });
    }
    assert.equal(res.status, 201);
    const { attachment } = await res.json();
    visitorUrls.push(attachment.url);
    // Per-peer unattached cap keeps visitor footprint bounded to 1 unattached asset (2 MiB).
    assert.equal(server.getChatAssetMemoryBytes(), VALID_PNG_BYTES.length + CHAT_IMAGE_MAX_BYTES);
  }

  // Host's attached image is still present (200), while visitor's superseded drafts were evicted (404).
  const hostAfterGet = await fetch(`${origin}${hostAttachment.url}`, {
    headers: { 'X-Coco-Session-Token': host.welcome.resumeToken },
  });
  assert.equal(hostAfterGet.status, 200);

  const firstDraftGet = await fetch(`${origin}${visitorUrls[0]}`, {
    headers: { 'X-Coco-Session-Token': visitor.welcome.resumeToken },
  });
  assert.equal(firstDraftGet.status, 404);

  const latestDraftGet = await fetch(`${origin}${visitorUrls[8]}`, {
    headers: { 'X-Coco-Session-Token': visitor.welcome.resumeToken },
  });
  assert.equal(latestDraftGet.status, 200);

  // 3. Multiple distinct non-moderators uploading > 16 MiB unattached still only evict oldest unattached drafts.
  const crowd = [];
  const crowdUrls = [];
  for (let i = 0; i < 8; i++) {
    const peer = await joinRoomClient(t, origin, `Crowd${i}`, { roomId });
    crowd.push(peer);
    const res = await uploadImage(origin, roomId, peer.welcome.resumeToken, {
      data: paddedB64,
      mimeType: 'image/png',
      alt: `crowd-${i}.png`,
    });
    assert.equal(res.status, 201);
    crowdUrls.push((await res.json()).attachment.url);
  }
  assert.ok(server.getChatAssetMemoryBytes() <= CHAT_IMAGE_ROOM_MAX_BYTES);

  // Host's attached image is STILL intact; visitor's older unattached draft was evicted instead.
  const hostAfterCrowdGet = await fetch(`${origin}${hostAttachment.url}`, {
    headers: { 'X-Coco-Session-Token': host.welcome.resumeToken },
  });
  assert.equal(hostAfterCrowdGet.status, 200);

  const visitorEvictedGet = await fetch(`${origin}${visitorUrls[8]}`, {
    headers: { 'X-Coco-Session-Token': visitor.welcome.resumeToken },
  });
  assert.equal(visitorEvictedGet.status, 404);

  // 4. Legitimate DM image upload still works while chatPaused is true.
  await new Promise((r) => setTimeout(r, 1600));
  const dmRes = await uploadImage(origin, roomId, visitor.welcome.resumeToken, {
    data: VALID_PNG_BYTES.toString('base64'),
    mimeType: 'image/png',
    alt: 'paused-dm.png',
  });
  assert.equal(dmRes.status, 201);
  const dmAttachment = (await dmRes.json()).attachment;
  visitor.send({
    type: 'chat',
    text: 'DM while paused',
    to: host.welcome.self.id,
    attachment: { assetId: dmAttachment.assetId },
  });
  const hostDm = await host.nextPacket(
    (m) => m.type === 'chat' && m.dm && m.attachment?.assetId === dmAttachment.assetId,
  );
  assert.equal(hostDm.text, 'DM while paused');
});

test('room full of attached images rejects unattached uploads with 507 without evicting attached images', async (t) => {
  const { server, origin } = await startRoomServer(t, {
    maxConnectionsPerIp: 16,
    maxPlayersPerIp: 16,
  });
  const roomId = 'full-attached-room';

  // Join 4 peers so we can upload & attach 8 x 2 MiB = 16 MiB without hitting per-peer burst limits.
  const senders = [
    await joinRoomClient(t, origin, 'Sender0', { roomId }),
    await joinRoomClient(t, origin, 'Sender1', { roomId }),
    await joinRoomClient(t, origin, 'Sender2', { roomId }),
    await joinRoomClient(t, origin, 'Sender3', { roomId }),
  ];
  const visitor = await joinRoomClient(t, origin, 'Visitor', { roomId });

  const chunk2MiB = Buffer.concat([
    VALID_PNG_BYTES,
    Buffer.alloc(CHAT_IMAGE_MAX_BYTES - VALID_PNG_BYTES.length, 0x43),
  ]);
  const b64 = chunk2MiB.toString('base64');

  const attachedUrls = [];
  for (let i = 0; i < 8; i++) {
    const sender = senders[i % senders.length];
    if (i >= senders.length) {
      await new Promise((r) => setTimeout(r, 450));
    }
    const res = await uploadImage(origin, roomId, sender.welcome.resumeToken, {
      data: b64,
      mimeType: 'image/png',
      alt: `attached-${i}.png`,
    });
    assert.equal(res.status, 201);
    const { attachment } = await res.json();
    sender.send({
      type: 'chat',
      text: `Attached ${i}`,
      scope: 'room',
      attachment: { assetId: attachment.assetId },
    });
    await visitor.nextPacket(
      (m) => m.type === 'chat' && m.attachment?.assetId === attachment.assetId,
    );
    attachedUrls.push(attachment.url);
  }

  assert.equal(server.getChatAssetMemoryBytes(), CHAT_IMAGE_ROOM_MAX_BYTES);

  // Unattached upload must be rejected with 507 chat_storage_full and leave all attached images intact.
  const rejectedRes = await uploadImage(origin, roomId, visitor.welcome.resumeToken, {
    data: VALID_PNG_BYTES.toString('base64'),
    mimeType: 'image/png',
    alt: 'overflow.png',
  });
  assert.equal(rejectedRes.status, 507);
  assert.deepEqual(await rejectedRes.json(), { error: 'chat_storage_full' });
  assert.equal(server.getChatAssetMemoryBytes(), CHAT_IMAGE_ROOM_MAX_BYTES);

  for (const url of attachedUrls) {
    const getRes = await fetch(`${origin}${url}`, {
      headers: { 'X-Coco-Session-Token': visitor.welcome.resumeToken },
    });
    assert.equal(getRes.status, 200);
  }
});

test('abandoned unattached chat assets are cleaned up on chat_paused error and peer disconnect while attached assets survive', async (t) => {
  const { server, origin } = await startRoomServer(t);
  const roomId = 'cleanup-unattached-room';
  const host = await joinRoomClient(t, origin, 'Host', { roomId });
  const bob = await joinRoomClient(t, origin, 'Bob', { roomId });

  // Bob attaches one room image first.
  const attachedUpload = await uploadImage(origin, roomId, bob.welcome.resumeToken, {
    data: VALID_PNG_BYTES.toString('base64'),
    mimeType: 'image/png',
    alt: 'bob-attached.png',
  });
  assert.equal(attachedUpload.status, 201);
  const bobAttached = (await attachedUpload.json()).attachment;
  bob.send({
    type: 'chat',
    text: 'Bob attached image',
    scope: 'room',
    attachment: { assetId: bobAttached.assetId },
  });
  await host.nextPacket((m) => m.type === 'chat' && m.attachment?.assetId === bobAttached.assetId);
  assert.equal(server.getChatAssetMemoryBytes(), VALID_PNG_BYTES.length);

  // Host pauses chat; Bob uploads a draft and tries to send in room chat -> chat_paused cleans up draft.
  host.send({ type: 'room_settings', chatPaused: true });
  await bob.nextPacket((m) => m.type === 'room_settings' && m.roomSettings?.chatPaused === true);

  await new Promise((r) => setTimeout(r, 450));
  const pausedDraftUpload = await uploadImage(origin, roomId, bob.welcome.resumeToken, {
    data: VALID_JPEG_BYTES.toString('base64'),
    mimeType: 'image/jpeg',
    alt: 'paused-draft.jpg',
  });
  assert.equal(pausedDraftUpload.status, 201);
  const pausedDraft = (await pausedDraftUpload.json()).attachment;
  assert.equal(server.getChatAssetMemoryBytes(), VALID_PNG_BYTES.length + VALID_JPEG_BYTES.length);

  bob.send({
    type: 'chat',
    text: 'Blocked while paused',
    scope: 'room',
    attachment: { assetId: pausedDraft.assetId },
  });
  const pausedErr = await bob.nextPacket((m) => m.type === 'chat_error');
  assert.equal(pausedErr.code, 'chat_paused');

  // Abandoned draft is immediately purged from memory.
  assert.equal(server.getChatAssetMemoryBytes(), VALID_PNG_BYTES.length);
  const pausedDraftGet = await fetch(`${origin}${pausedDraft.url}`, {
    headers: { 'X-Coco-Session-Token': bob.welcome.resumeToken },
  });
  assert.equal(pausedDraftGet.status, 404);

  // Bob uploads another unattached draft and then disconnects -> unattached draft is purged, attached image survives.
  const disconnectDraftUpload = await uploadImage(origin, roomId, bob.welcome.resumeToken, {
    data: VALID_WEBP_BYTES.toString('base64'),
    mimeType: 'image/webp',
    alt: 'disconnect-draft.webp',
  });
  assert.equal(disconnectDraftUpload.status, 201);
  assert.equal(server.getChatAssetMemoryBytes(), VALID_PNG_BYTES.length + VALID_WEBP_BYTES.length);

  bob.close();
  await host.nextPacket((m) => m.type === 'leave' && m.id === bob.welcome.self.id);

  assert.equal(server.getChatAssetMemoryBytes(), VALID_PNG_BYTES.length);
  const bobAttachedGet = await fetch(`${origin}${bobAttached.url}`, {
    headers: { 'X-Coco-Session-Token': host.welcome.resumeToken },
  });
  assert.equal(bobAttachedGet.status, 200);
});

test('chat lightbox wires createModalDialogShell inertness, Tab/Shift+Tab focus trap, standard close reasons, and deleted-message fallback focus', (t) => {
  const prevWindow = globalThis.window;
  globalThis.window = {
    getComputedStyle: () => ({ display: 'block', visibility: 'visible' }),
  };
  t.after(() => {
    if (prevWindow === undefined) {
      delete globalThis.window;
    } else {
      globalThis.window = prevWindow;
    }
  });

  const docListeners = new Map();
  const byId = new Map();
  const doc = {
    activeElement: null,
    defaultView: globalThis.window,
    getElementById(id) {
      return byId.get(id) ?? null;
    },
    createElement(tagName) {
      return makeEl(tagName);
    },
    contains(target) {
      return Boolean(target && body.contains(target));
    },
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, new Set());
      docListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      docListeners.get(type)?.delete(fn);
    },
    dispatchEvent(event) {
      for (const fn of docListeners.get(event.type) ?? []) fn(event);
    },
  };

  function makeEl(tagName, { id = '', className = '', attrs = {} } = {}) {
    const listeners = new Map();
    const attrMap = new Map(Object.entries(attrs));
    const el = {
      tagName: tagName.toUpperCase(),
      id,
      className,
      hidden: false,
      disabled: false,
      inert: false,
      isConnected: true,
      parentElement: null,
      children: [],
      dataset: {},
      style: {
        color: '',
        removeProperty(prop) {
          if (prop === 'color') this.color = '';
        },
      },
      ownerDocument: doc,
      focusCalls: [],
      setAttribute(name, value) {
        attrMap.set(name, String(value));
      },
      getAttribute(name) {
        return attrMap.has(name) ? attrMap.get(name) : null;
      },
      hasAttribute(name) {
        if (name === 'disabled') return Boolean(el.disabled);
        return attrMap.has(name);
      },
      removeAttribute(name) {
        attrMap.delete(name);
        if (name === 'src') delete el.src;
      },
      append(...nodes) {
        for (const child of nodes) {
          child.parentElement = el;
          child.isConnected = true;
          el.children.push(child);
        }
      },
      insertBefore(node, ref) {
        node.parentElement = el;
        node.isConnected = true;
        const idx = el.children.indexOf(ref);
        if (idx === -1) el.children.push(node);
        else el.children.splice(idx, 0, node);
        return node;
      },
      remove() {
        if (el.parentElement) {
          el.parentElement.children = el.parentElement.children.filter((c) => c !== el);
          el.parentElement = null;
        }
        el.isConnected = false;
      },
      contains(target) {
        if (!target) return false;
        if (target === el) return true;
        return el.children.some((child) => child.contains(target));
      },
      closest(selector) {
        let cur = el;
        while (cur) {
          if (selector.includes('[hidden]') && cur.hidden) return cur;
          if (selector.includes('[inert]') && cur.inert) return cur;
          if (
            selector.includes('[aria-hidden="true"]') &&
            cur.getAttribute('aria-hidden') === 'true'
          ) {
            return cur;
          }
          cur = cur.parentElement;
        }
        return null;
      },
      querySelectorAll(selector) {
        const matches = [];
        const walk = (node) => {
          for (const child of node.children) {
            if (selector.includes('button') && child.tagName === 'BUTTON') {
              matches.push(child);
            }
            walk(child);
          }
        };
        walk(el);
        return matches;
      },
      getBoundingClientRect() {
        return { width: 40, height: 40 };
      },
      focus(opts) {
        el.focusCalls.push(opts);
        doc.activeElement = el;
      },
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type).add(fn);
      },
      removeEventListener(type, fn) {
        listeners.get(type)?.delete(fn);
      },
      dispatch(type, extra = {}) {
        for (const fn of listeners.get(type) ?? []) {
          fn({ type, target: el, ...extra });
        }
      },
    };
    if (id) byId.set(id, el);
    return el;
  }

  // 2-level DOM hierarchy: body -> [world, livePolite, hud -> [chatPanel, liveStatus, chatLightbox]]
  const body = makeEl('body');
  const world = makeEl('canvas', { id: 'world' });
  const livePolite = makeEl('div', { id: 'hud-live-polite', attrs: { 'aria-live': 'polite' } });
  const hud = makeEl('div', { id: 'hud' });
  const chatPanel = makeEl('section', { id: 'chat-panel' });
  const chatBody = makeEl('div', { id: 'chat-body' });
  const chatForm = makeEl('form', { id: 'chat-form' });
  const chatInput = makeEl('input', { id: 'chat-input' });
  const thumbBtn = makeEl('button', { className: 'chat-attachment-btn' });
  const liveStatus = makeEl('div', { id: 'hud-status', attrs: { role: 'status' } });

  const lightboxEl = makeEl('div', {
    id: 'chat-lightbox',
    className: 'chat-lightbox',
    attrs: { role: 'dialog', 'aria-modal': 'true' },
  });
  lightboxEl.hidden = true;
  const lightboxCard = makeEl('div', { className: 'chat-lightbox-card' });
  const lightboxClose = makeEl('button', {
    id: 'chat-lightbox-close',
    className: 'chat-lightbox-close',
  });
  const lightboxImg = makeEl('img', { id: 'chat-lightbox-img' });
  const lightboxAuthor = makeEl('span', { id: 'chat-lightbox-author' });
  const lightboxSep = makeEl('span', { id: 'chat-lightbox-sep' });
  const lightboxCaption = makeEl('span', { id: 'chat-lightbox-caption' });
  const lightboxTime = makeEl('time', { id: 'chat-lightbox-time' });

  lightboxCard.append(
    lightboxClose,
    lightboxImg,
    lightboxAuthor,
    lightboxSep,
    lightboxCaption,
    lightboxTime,
  );
  lightboxEl.append(lightboxCard);
  chatForm.append(chatInput);
  chatBody.append(thumbBtn, chatForm);
  chatPanel.append(chatBody);
  hud.append(chatPanel, liveStatus, lightboxEl);
  body.append(world, livePolite, hud);

  let focusWorldCount = 0;
  const overlayManager = createHudOverlayManager({
    doc,
    canvas: world,
    focusWorld: () => {
      focusWorldCount += 1;
      world.focus({ preventScroll: true });
    },
  });
  t.after(() => overlayManager.destroy());

  const controller = createChatImageController({
    hud,
    overlayManager,
    t: (key) => key,
    formatChatTime: () => '9:42 PM',
    doc,
    fetchFn: null,
  });

  const payload = {
    messageId: 'msg-img-1',
    name: 'Mateo',
    color: '#f4b860',
    text: 'Plaza lights',
    timestamp: Date.now(),
    attachment: {
      assetId: 'asset-1',
      url: '/api/rooms/main/chat-assets/asset-1',
      alt: 'plaza.png',
    },
  };

  // 1. Opening lightbox sets 2-level inert on non-live siblings, skips live regions, and focuses close button
  thumbBtn.focus();
  controller.openLightbox(payload, thumbBtn);
  assert.equal(lightboxEl.hidden, false);
  assert.equal(chatPanel.inert, true);
  assert.equal(world.inert, true);
  assert.equal(livePolite.inert, false);
  assert.equal(liveStatus.inert, false);
  assert.equal(doc.activeElement, lightboxClose);

  // 2. Tab and Shift+Tab remain trapped on #chat-lightbox-close
  let tabPrevented = false;
  doc.dispatchEvent({
    type: 'keydown',
    key: 'Tab',
    shiftKey: false,
    preventDefault() {
      tabPrevented = true;
    },
  });
  assert.equal(tabPrevented, true);
  assert.equal(doc.activeElement, lightboxClose);

  let shiftTabPrevented = false;
  doc.dispatchEvent({
    type: 'keydown',
    key: 'Tab',
    shiftKey: true,
    preventDefault() {
      shiftTabPrevented = true;
    },
  });
  assert.equal(shiftTabPrevented, true);
  assert.equal(doc.activeElement, lightboxClose);

  // 3. Escape closes lightbox, clears inert, and restores focus to .chat-attachment-btn
  assert.equal(overlayManager.handleEscape(), true);
  assert.equal(lightboxEl.hidden, true);
  assert.equal(chatPanel.inert, false);
  assert.equal(world.inert, false);
  assert.equal(doc.activeElement, thumbBtn);

  // 4. Keyboard activation (detail === 0) of #chat-lightbox-close restores focus to .chat-attachment-btn
  controller.openLightbox(payload, thumbBtn);
  assert.equal(doc.activeElement, lightboxClose);
  lightboxClose.dispatch('click', { detail: 0 });
  assert.equal(lightboxEl.hidden, true);
  assert.equal(chatPanel.inert, false);
  assert.equal(world.inert, false);
  assert.equal(doc.activeElement, thumbBtn);

  // 5. Pointer click (detail > 0) on #chat-lightbox-close focuses #world
  const prevWorldCount = focusWorldCount;
  controller.openLightbox(payload, thumbBtn);
  lightboxClose.dispatch('click', { detail: 1 });
  assert.equal(lightboxEl.hidden, true);
  assert.equal(chatPanel.inert, false);
  assert.equal(world.inert, false);
  assert.equal(focusWorldCount, prevWorldCount + 1);
  assert.equal(doc.activeElement, world);

  // 6. Clicking inside .chat-lightbox-card does NOT dismiss; clicking backdrop (#chat-lightbox) focuses #world
  controller.openLightbox(payload, thumbBtn);
  lightboxEl.dispatch('click', { target: lightboxCard, detail: 1 });
  assert.equal(lightboxEl.hidden, false);
  assert.equal(chatPanel.inert, true);

  lightboxEl.dispatch('click', { target: lightboxEl, detail: 1 });
  assert.equal(lightboxEl.hidden, true);
  assert.equal(chatPanel.inert, false);
  assert.equal(world.inert, false);
  assert.equal(focusWorldCount, prevWorldCount + 2);
  assert.equal(doc.activeElement, world);

  // 7. handleMessageDeleted closes open lightbox and falls back to #chat-input when opener is detached
  controller.openLightbox(payload, thumbBtn);
  assert.equal(doc.activeElement, lightboxClose);
  thumbBtn.remove();
  controller.handleMessageDeleted('msg-img-1', payload.attachment.url);
  assert.equal(lightboxEl.hidden, true);
  assert.equal(chatPanel.inert, false);
  assert.equal(world.inert, false);
  assert.equal(doc.activeElement, chatInput);

  // 8. When #chat-input is also hidden, handleMessageDeleted falls back to focusWorld()
  chatInput.hidden = true;
  controller.openLightbox(payload, thumbBtn);
  assert.equal(doc.activeElement, lightboxClose);
  const beforeDeletedWorldCount = focusWorldCount;
  controller.handleMessageDeleted('msg-img-1', payload.attachment.url);
  assert.equal(lightboxEl.hidden, true);
  assert.equal(focusWorldCount, beforeDeletedWorldCount + 1);
  assert.equal(doc.activeElement, world);

  // 9. reset() keeps restoreFocus: false and does not steal focus
  chatInput.hidden = false;
  controller.openLightbox(payload, thumbBtn);
  assert.equal(doc.activeElement, lightboxClose);
  const beforeResetWorldCount = focusWorldCount;
  controller.reset();
  assert.equal(lightboxEl.hidden, true);
  assert.equal(chatPanel.inert, false);
  assert.equal(focusWorldCount, beforeResetWorldCount);
  assert.equal(doc.activeElement, lightboxClose);
});

test('single visitor attaching 8 x 2 MiB nearby images is bounded per peer and does not block host uploads after disconnect', async (t) => {
  const { server, origin } = await startRoomServer(t);
  const roomId = 'main';
  const host = await joinRoomClient(t, origin, 'Host', { roomId });
  const visitor = await joinRoomClient(t, origin, 'Visitor', { roomId });

  const padded2MiB = Buffer.concat([
    VALID_PNG_BYTES,
    Buffer.alloc(CHAT_IMAGE_MAX_BYTES - VALID_PNG_BYTES.length, 0x44),
  ]);
  const paddedB64 = padded2MiB.toString('base64');

  const nearbyUrls = [];
  for (let i = 0; i < 8; i++) {
    let up = await uploadImage(origin, roomId, visitor.welcome.resumeToken, {
      data: paddedB64,
      mimeType: 'image/png',
      alt: `marker-${i}.png`,
    });
    if (up.status === 429) {
      await new Promise((r) => setTimeout(r, 1600));
      up = await uploadImage(origin, roomId, visitor.welcome.resumeToken, {
        data: paddedB64,
        mimeType: 'image/png',
        alt: `marker-${i}.png`,
      });
    }
    assert.equal(up.status, 201);
    const { attachment } = await up.json();
    if (i > 0) {
      await new Promise((r) => setTimeout(r, 450));
    }
    visitor.send({
      type: 'chat',
      scope: 'nearby',
      text: `marker-${i}`,
      attachment: { assetId: attachment.assetId },
    });
    await visitor.nextPacket(
      (m) =>
        m.type === 'chat' && m.scope === 'nearby' && m.attachment?.assetId === attachment.assetId,
    );
    nearbyUrls.push(attachment.url);
    assert.ok(
      server.getChatAssetMemoryBytes() <= 4 * 1024 * 1024,
      `expected per-peer attached cap <= 4 MiB, got ${server.getChatAssetMemoryBytes()}`,
    );
  }

  // Earliest attached images were evicted by the visitor's own per-peer budget, while the latest two remain.
  const firstGet = await fetch(`${origin}${nearbyUrls[0]}`, {
    headers: { 'X-Coco-Session-Token': visitor.welcome.resumeToken },
  });
  assert.equal(firstGet.status, 404);
  const latestGet = await fetch(`${origin}${nearbyUrls[7]}`, {
    headers: { 'X-Coco-Session-Token': visitor.welcome.resumeToken },
  });
  assert.equal(latestGet.status, 200);

  // Visitor disconnects; host must be able to upload a valid PNG with HTTP 201 (never 507 chat_storage_full).
  visitor.close();
  await host.nextPacket((m) => m.type === 'leave' && m.id === visitor.welcome.self.id);

  const hostRes = await uploadImage(origin, roomId, host.welcome.resumeToken, {
    data: VALID_PNG_BYTES.toString('base64'),
    mimeType: 'image/png',
    alt: 'host-ok.png',
  });
  assert.equal(hostRes.status, 201);
  const hostBody = await hostRes.json();
  assert.equal(hostBody.attachment.mimeType, 'image/png');
  assert.equal(hostBody.attachment.alt, 'host-ok.png');
});

test('disconnected peer attached assets are reclaimed under storage pressure and cleared from chat history', async (t) => {
  const { server, origin } = await startRoomServer(t, {
    maxConnectionsPerIp: 16,
    maxPlayersPerIp: 16,
  });
  const roomId = 'reclaim-disconnected-room';

  const senders = [
    await joinRoomClient(t, origin, 'Sender0', { roomId }),
    await joinRoomClient(t, origin, 'Sender1', { roomId }),
    await joinRoomClient(t, origin, 'Sender2', { roomId }),
    await joinRoomClient(t, origin, 'Sender3', { roomId }),
  ];
  const visitor = await joinRoomClient(t, origin, 'Visitor', { roomId });

  const chunk2MiB = Buffer.concat([
    VALID_PNG_BYTES,
    Buffer.alloc(CHAT_IMAGE_MAX_BYTES - VALID_PNG_BYTES.length, 0x45),
  ]);
  const b64 = chunk2MiB.toString('base64');

  const senderAssets = new Map();
  for (let i = 0; i < 8; i++) {
    const sender = senders[i % senders.length];
    if (i >= senders.length) {
      await new Promise((r) => setTimeout(r, 450));
    }
    const res = await uploadImage(origin, roomId, sender.welcome.resumeToken, {
      data: b64,
      mimeType: 'image/png',
      alt: `room-${i}.png`,
    });
    assert.equal(res.status, 201);
    const { attachment } = await res.json();
    sender.send({
      type: 'chat',
      text: `Room attached ${i}`,
      scope: 'room',
      attachment: { assetId: attachment.assetId },
    });
    const chatPacket = await visitor.nextPacket(
      (m) => m.type === 'chat' && m.attachment?.assetId === attachment.assetId,
    );
    const list = senderAssets.get(sender) ?? [];
    list.push({ url: attachment.url, messageId: chatPacket.messageId });
    senderAssets.set(sender, list);
  }
  assert.equal(server.getChatAssetMemoryBytes(), CHAT_IMAGE_ROOM_MAX_BYTES);

  // While all 4 senders are connected, Visitor's upload is still rejected with 507.
  const fullRes = await uploadImage(origin, roomId, visitor.welcome.resumeToken, {
    data: VALID_PNG_BYTES.toString('base64'),
    mimeType: 'image/png',
    alt: 'blocked.png',
  });
  assert.equal(fullRes.status, 507);
  assert.deepEqual(await fullRes.json(), { error: 'chat_storage_full' });

  // Sender0 disconnects -> Sender0's oldest attached asset can now be reclaimed under pressure.
  const sender0 = senders[0];
  const sender0First = senderAssets.get(sender0)[0];
  sender0.close();
  await visitor.nextPacket((m) => m.type === 'leave' && m.id === sender0.welcome.self.id);

  // Attached room assets still survive until storage pressure occurs.
  assert.equal(server.getChatAssetMemoryBytes(), CHAT_IMAGE_ROOM_MAX_BYTES);

  // Visitor uploads a valid PNG -> succeeds with 201 by evicting Sender0's oldest attached asset.
  const reclaimedRes = await uploadImage(origin, roomId, visitor.welcome.resumeToken, {
    data: VALID_PNG_BYTES.toString('base64'),
    mimeType: 'image/png',
    alt: 'reclaimed.png',
  });
  assert.equal(reclaimedRes.status, 201);
  assert.equal(
    server.getChatAssetMemoryBytes(),
    CHAT_IMAGE_ROOM_MAX_BYTES - CHAT_IMAGE_MAX_BYTES + VALID_PNG_BYTES.length,
  );

  // Evicted asset returns 404, while connected senders' assets remain intact (200).
  const evictedGet = await fetch(`${origin}${sender0First.url}`, {
    headers: { 'X-Coco-Session-Token': visitor.welcome.resumeToken },
  });
  assert.equal(evictedGet.status, 404);

  const connectedAssetGet = await fetch(`${origin}${senderAssets.get(senders[1])[0].url}`, {
    headers: { 'X-Coco-Session-Token': visitor.welcome.resumeToken },
  });
  assert.equal(connectedAssetGet.status, 200);

  // Newly joining peer sees Sender0's message in history without dangling attachment metadata.
  const lateJoiner = await joinRoomClient(t, origin, 'LateJoiner', { roomId });
  const historyEntry = lateJoiner.welcome.history.find(
    (entry) => entry.messageId === sender0First.messageId,
  );
  assert.ok(historyEntry, 'expected original message in history');
  assert.equal(historyEntry.attachment, undefined);
});

function createChatImagesTestHarness(
  t,
  { chatLogRect = { top: 0, bottom: 240, height: 240 } } = {},
) {
  const byId = new Map();
  let blobSeq = 0;
  const createdBlobUrls = [];
  const revokedBlobUrls = [];
  const prevCreateObjectURL = URL.createObjectURL;
  const prevRevokeObjectURL = URL.revokeObjectURL;
  URL.createObjectURL = () => {
    blobSeq += 1;
    const url = `blob:test-chat-image-${blobSeq}`;
    createdBlobUrls.push(url);
    return url;
  };
  URL.revokeObjectURL = (url) => {
    revokedBlobUrls.push(url);
  };
  t.after(() => {
    URL.createObjectURL = prevCreateObjectURL;
    URL.revokeObjectURL = prevRevokeObjectURL;
  });

  function makeEl(tagName, { id = '', className = '', rect = null } = {}) {
    const listeners = new Map();
    const attrs = new Map();
    const el = {
      tagName: tagName.toUpperCase(),
      id,
      className,
      hidden: false,
      isConnected: true,
      parentElement: null,
      children: [],
      dataset: {},
      style: {
        color: '',
        removeProperty(prop) {
          if (prop === 'color') this.color = '';
        },
      },
      _rect: rect,
      setAttribute(name, value) {
        attrs.set(name, String(value));
      },
      getAttribute(name) {
        return attrs.has(name) ? attrs.get(name) : null;
      },
      removeAttribute(name) {
        attrs.delete(name);
        if (name === 'src') delete el.src;
      },
      append(...nodes) {
        for (const child of nodes) {
          child.parentElement = el;
          child.isConnected = el.isConnected;
          el.children.push(child);
        }
      },
      insertBefore(node, ref) {
        node.parentElement = el;
        node.isConnected = el.isConnected;
        const idx = el.children.indexOf(ref);
        if (idx === -1) el.children.push(node);
        else el.children.splice(idx, 0, node);
        return node;
      },
      replaceChildren(...nodes) {
        for (const prev of el.children) {
          prev.parentElement = null;
          prev.isConnected = false;
        }
        el.children = [];
        el.append(...nodes);
      },
      remove() {
        if (el.parentElement) {
          el.parentElement.children = el.parentElement.children.filter((c) => c !== el);
          el.parentElement = null;
        }
        el.isConnected = false;
      },
      contains(target) {
        if (!target) return false;
        if (target === el) return true;
        return el.children.some((child) => child.contains?.(target));
      },
      getBoundingClientRect() {
        return el._rect ?? { top: 0, bottom: 0, height: 0, width: 0 };
      },
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type).add(fn);
      },
      click() {
        for (const fn of listeners.get('click') ?? []) {
          fn({ stopPropagation() {} });
        }
      },
    };
    if (id) byId.set(id, el);
    return el;
  }

  const doc = {
    getElementById: (id) => byId.get(id) ?? null,
    createElement: (tagName) => makeEl(tagName),
    createElementNS: (_ns, tagName) => makeEl(tagName),
  };

  const hud = makeEl('div', { id: 'hud' });
  const chatBody = makeEl('div', { id: 'chat-body' });
  const chatLog = makeEl('ul', { id: 'chat-log', rect: chatLogRect });
  const chatForm = makeEl('form', { id: 'chat-form' });
  const chatInput = makeEl('input', { id: 'chat-input' });
  const lightboxEl = makeEl('div', { id: 'chat-lightbox' });
  lightboxEl.hidden = true;
  const lightboxClose = makeEl('button', { id: 'chat-lightbox-close' });
  const lightboxImg = makeEl('img', { id: 'chat-lightbox-img' });
  const lightboxAuthor = makeEl('span', { id: 'chat-lightbox-author' });
  const lightboxSep = makeEl('span', { id: 'chat-lightbox-sep' });
  const lightboxCaption = makeEl('span', { id: 'chat-lightbox-caption' });
  const lightboxTime = makeEl('time', { id: 'chat-lightbox-time' });

  lightboxEl.append(
    lightboxClose,
    lightboxImg,
    lightboxAuthor,
    lightboxSep,
    lightboxCaption,
    lightboxTime,
  );
  chatForm.append(chatInput);
  chatBody.append(chatLog, chatForm);
  hud.append(chatBody, lightboxEl);

  const observerInstances = [];
  class MockIntersectionObserver {
    constructor(callback, options) {
      this.callback = callback;
      this.options = options;
      this.observed = new Set();
      this.unobserved = [];
      observerInstances.push(this);
    }
    observe(el) {
      this.observed.add(el);
    }
    unobserve(el) {
      this.observed.delete(el);
      this.unobserved.push(el);
    }
    disconnect() {
      this.observed.clear();
    }
    trigger(entries) {
      this.callback(entries, this);
    }
  }

  function findImg(root) {
    if (!root) return null;
    if (root.tagName === 'IMG') return root;
    for (const child of root.children ?? []) {
      const found = findImg(child);
      if (found) return found;
    }
    return null;
  }

  function findBtn(root) {
    if (!root) return null;
    if (root.className === 'chat-attachment-btn') return root;
    for (const child of root.children ?? []) {
      const found = findBtn(child);
      if (found) return found;
    }
    return null;
  }

  return {
    doc,
    hud,
    chatBody,
    chatLog,
    lightboxEl,
    lightboxImg,
    MockIntersectionObserver,
    observerInstances,
    createdBlobUrls,
    revokedBlobUrls,
    findImg,
    findBtn,
  };
}

test('chat image observer defers offscreen thumbnails, skips filter-hidden lines, and loads on unhide/scroll', async (t) => {
  const harness = createChatImagesTestHarness(t);
  const fetchCalls = [];
  let fetchedBytes = 0;
  const SIMULATED_IMAGE_BYTES = 2 * 1024 * 1024;

  const controller = createChatImageController({
    hud: harness.hud,
    getSessionToken: () => 'tok-bench',
    t: (key) => key,
    formatChatTime: () => '9:42 PM',
    doc: harness.doc,
    wireFocusTrap: null,
    IntersectionObserverCtor: harness.MockIntersectionObserver,
    fetchFn: async (url, opts) => {
      fetchCalls.push({ url, token: opts?.headers?.['X-Coco-Session-Token'] });
      fetchedBytes += SIMULATED_IMAGE_BYTES;
      return {
        ok: true,
        async blob() {
          return new Blob([VALID_PNG_BYTES], { type: 'image/png' });
        },
      };
    },
  });

  assert.equal(harness.observerInstances.length, 1);
  const observer = harness.observerInstances[0];
  assert.equal(observer.options.root, harness.chatLog);
  assert.equal(observer.options.rootMargin, '120px 0px');

  // 30-message history benchmark: 8 image attachments (2.0 MiB each), 7 filter-hidden lines, 1 visible.
  const attachmentLines = [];
  for (let i = 0; i < 30; i += 1) {
    const li = harness.doc.createElement('li');
    const hasImage = i < 8;
    const isHidden = i < 7;
    if (hasImage) {
      controller.renderAttachment(
        li,
        {
          messageId: `msg-${i}`,
          name: 'Mateo',
          text: `Image ${i}`,
          timestamp: Date.now(),
          attachment: {
            assetId: `asset-${i}`,
            url: `/api/rooms/main/chat-assets/asset-${i}`,
            width: 320,
            height: 180,
            alt: `img-${i}.png`,
          },
        },
        harness.doc,
      );
      attachmentLines.push(li);
    }
    li.hidden = isHidden;
    harness.chatLog.append(li);
  }

  // Mount triggers 0 eager fetches; all 8 thumbnails are registered with the observer.
  assert.equal(fetchCalls.length, 0);
  assert.equal(fetchedBytes, 0);
  assert.equal(controller.getObservedCount(), 8);

  // Even if the observer fires for all 8 entries, the 7 hidden lines must NOT fetch.
  const imgs = attachmentLines.map((li) => harness.findImg(li));
  observer.trigger(imgs.map((target) => ({ target, isIntersecting: true })));
  await new Promise((r) => setTimeout(r, 0));

  assert.equal(fetchCalls.length, 1);
  assert.equal(fetchCalls[0].url, '/api/rooms/main/chat-assets/asset-7');
  assert.equal(fetchCalls[0].token, 'tok-bench');
  assert.equal(fetchedBytes, SIMULATED_IMAGE_BYTES);
  assert.ok(imgs[7].src.startsWith('blob:'));
  for (let i = 0; i < 7; i += 1) {
    assert.equal(imgs[i].src, undefined);
  }
  assert.equal(controller.getObservedCount(), 7);

  // While #chat-body is hidden, unhiding a line and firing intersection still does not fetch.
  harness.chatBody.hidden = true;
  attachmentLines[0].hidden = false;
  observer.trigger([{ target: imgs[0], isIntersecting: true }]);
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(fetchCalls.length, 1);

  // Opening #chat-body + syncVisibleAttachments re-observes unhydrated visible thumbnails.
  harness.chatBody.hidden = false;
  controller.syncVisibleAttachments();
  observer.trigger([{ target: imgs[0], isIntersecting: true }]);
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(fetchCalls.length, 2);
  assert.equal(fetchCalls[1].url, '/api/rooms/main/chat-assets/asset-0');
  assert.ok(imgs[0].src.startsWith('blob:'));

  // Clicking an unloaded offscreen thumbnail opens lightbox and fetches immediately.
  attachmentLines[1].hidden = false;
  const thumbBtn1 = harness.findBtn(attachmentLines[1]);
  thumbBtn1.click();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(fetchCalls.length, 3);
  assert.equal(fetchCalls[2].url, '/api/rooms/main/chat-assets/asset-1');
  assert.equal(harness.lightboxEl.hidden, false);
  assert.ok(harness.lightboxImg.src.startsWith('blob:'));

  // Re-rendering a cached attachment (e.g. tab switch) sets img.src synchronously with 0 new fetches.
  const rerenderLi = harness.doc.createElement('li');
  controller.renderAttachment(
    rerenderLi,
    {
      messageId: 'msg-1',
      name: 'Mateo',
      text: 'Image 1',
      timestamp: Date.now(),
      attachment: {
        assetId: 'asset-1',
        url: '/api/rooms/main/chat-assets/asset-1',
      },
    },
    harness.doc,
  );
  const rerenderImg = harness.findImg(rerenderLi);
  assert.equal(rerenderImg.src, harness.lightboxImg.src);
  assert.equal(fetchCalls.length, 3);
});

test('chat image LRU blobCache bounds size, refreshes recency, protects visible/lightbox images, and re-observes evicted offscreen thumbnails', async (t) => {
  const harness = createChatImagesTestHarness(t, {
    chatLogRect: { top: 0, bottom: 200, height: 200 },
  });
  const fetchCalls = [];
  const controller = createChatImageController({
    hud: harness.hud,
    getSessionToken: () => 'tok-lru',
    t: (key) => key,
    formatChatTime: () => '9:42 PM',
    doc: harness.doc,
    wireFocusTrap: null,
    IntersectionObserverCtor: harness.MockIntersectionObserver,
    maxBlobCacheEntries: 3,
    fetchFn: async (url) => {
      fetchCalls.push(url);
      return {
        ok: true,
        async blob() {
          return new Blob([VALID_PNG_BYTES], { type: 'image/png' });
        },
      };
    },
  });
  const observer = harness.observerInstances[0];

  const renderLine = (index, rect) => {
    const li = harness.doc.createElement('li');
    const payload = {
      messageId: `lru-msg-${index}`,
      name: 'Mateo',
      text: `LRU ${index}`,
      timestamp: Date.now(),
      attachment: {
        assetId: `lru-${index}`,
        url: `/api/rooms/main/chat-assets/lru-${index}`,
      },
    };
    controller.renderAttachment(li, payload, harness.doc);
    const img = harness.findImg(li);
    img._rect = rect;
    harness.chatLog.append(li);
    return { li, img, payload };
  };

  // img0 is visible in #chat-log, img1 is opened in lightbox, img2 is scrolled offscreen.
  const item0 = renderLine(0, { top: 20, bottom: 120, height: 100 });
  const item1 = renderLine(1, { top: -300, bottom: -200, height: 100 });
  const item2 = renderLine(2, { top: -500, bottom: -400, height: 100 });
  const item3 = renderLine(3, { top: 100, bottom: 180, height: 80 });

  observer.trigger([
    { target: item0.img, isIntersecting: true },
    { target: item1.img, isIntersecting: true },
    { target: item2.img, isIntersecting: true },
  ]);
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(controller.getBlobCacheSize(), 3);
  const img2InitialBlob = item2.img.src;
  assert.ok(img2InitialBlob.startsWith('blob:'));

  // Open item1 in lightbox so both item0 (visible) and item1 (lightbox) are protected.
  controller.openLightbox(item1.payload);
  assert.equal(harness.lightboxEl.hidden, false);

  // Loading item3 exceeds cap (3): item0 and item1 are protected, so offscreen item2 is evicted.
  observer.trigger([{ target: item3.img, isIntersecting: true }]);
  await new Promise((r) => setTimeout(r, 0));

  assert.equal(controller.getBlobCacheSize(), 3);
  assert.ok(harness.revokedBlobUrls.includes(img2InitialBlob));
  assert.equal(item2.img.src, undefined);
  assert.equal(observer.observed.has(item2.img), true);
  assert.ok(item0.img.src.startsWith('blob:'));
  assert.ok(harness.lightboxImg.src.startsWith('blob:'));

  // Scrolling evicted item2 back into view triggers a fresh fetch and repopulates item2.img.src.
  const fetchesBeforeRehydrate = fetchCalls.length;
  observer.trigger([{ target: item2.img, isIntersecting: true }]);
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(fetchCalls.length, fetchesBeforeRehydrate + 1);
  assert.equal(fetchCalls[fetchCalls.length - 1], item2.payload.attachment.url);
  assert.ok(item2.img.src.startsWith('blob:'));
  assert.notEqual(item2.img.src, img2InitialBlob);

  // Unobserving evicted DOM lines and reset() clear observer registrations and cached blobs.
  const extra = renderLine(4, { top: -800, bottom: -700, height: 100 });
  assert.equal(observer.observed.has(extra.img), true);
  controller.unobserveContainer(extra.li);
  assert.equal(observer.observed.has(extra.img), false);

  // Verify LRU recency refresh: touching the oldest offscreen entry keeps it cached when a new entry arrives.
  controller.reset();
  const off0 = renderLine(10, { top: -500, bottom: -400, height: 100 });
  const off1 = renderLine(11, { top: -600, bottom: -500, height: 100 });
  const off2 = renderLine(12, { top: -700, bottom: -600, height: 100 });
  const off3 = renderLine(13, { top: -800, bottom: -700, height: 100 });
  observer.trigger([
    { target: off0.img, isIntersecting: true },
    { target: off1.img, isIntersecting: true },
    { target: off2.img, isIntersecting: true },
  ]);
  await new Promise((r) => setTimeout(r, 0));
  const off0Blob = off0.img.src;
  const off1Blob = off1.img.src;
  // Touch off0 via cache hit so off1 becomes the least recently used entry.
  assert.equal(controller.loadAttachmentSrc(off0.payload.attachment.url), off0Blob);
  observer.trigger([{ target: off3.img, isIntersecting: true }]);
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(controller.getBlobCacheSize(), 3);
  assert.ok(harness.revokedBlobUrls.includes(off1Blob));
  assert.equal(harness.revokedBlobUrls.includes(off0Blob), false);
  assert.equal(controller.loadAttachmentSrc(off0.payload.attachment.url), off0Blob);

  controller.reset();
  assert.equal(controller.getObservedCount(), 0);
  assert.equal(controller.getBlobCacheSize(), 0);
});

test('chat image controller falls back to loading only non-hidden thumbnails when IntersectionObserver is unavailable', async (t) => {
  const harness = createChatImagesTestHarness(t);
  const fetchCalls = [];
  const controller = createChatImageController({
    hud: harness.hud,
    getSessionToken: () => 'tok-fallback',
    t: (key) => key,
    formatChatTime: () => '9:42 PM',
    doc: harness.doc,
    wireFocusTrap: null,
    IntersectionObserverCtor: null,
    fetchFn: async (url) => {
      fetchCalls.push(url);
      return {
        ok: true,
        async blob() {
          return new Blob([VALID_PNG_BYTES], { type: 'image/png' });
        },
      };
    },
  });

  const hiddenLi = harness.doc.createElement('li');
  hiddenLi.hidden = true;
  controller.renderAttachment(
    hiddenLi,
    {
      messageId: 'fb-hidden',
      name: 'Mateo',
      text: 'Hidden',
      timestamp: Date.now(),
      attachment: { assetId: 'fb-1', url: '/api/rooms/main/chat-assets/fb-1' },
    },
    harness.doc,
  );
  harness.chatLog.append(hiddenLi);

  const visibleLi = harness.doc.createElement('li');
  visibleLi.hidden = false;
  controller.renderAttachment(
    visibleLi,
    {
      messageId: 'fb-visible',
      name: 'Mateo',
      text: 'Visible',
      timestamp: Date.now(),
      attachment: { assetId: 'fb-2', url: '/api/rooms/main/chat-assets/fb-2' },
    },
    harness.doc,
  );
  harness.chatLog.append(visibleLi);

  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(fetchCalls, ['/api/rooms/main/chat-assets/fb-2']);
  assert.equal(harness.findImg(hiddenLi).src, undefined);
  assert.ok(harness.findImg(visibleLi).src.startsWith('blob:'));

  // Unhiding the filtered line and syncing loads it in fallback mode.
  hiddenLi.hidden = false;
  controller.syncVisibleAttachments();
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(fetchCalls, [
    '/api/rooms/main/chat-assets/fb-2',
    '/api/rooms/main/chat-assets/fb-1',
  ]);
  assert.ok(harness.findImg(hiddenLi).src.startsWith('blob:'));
});

test('chat image alt text round-trips through upload and broadcast, drops filename fallback, truncates at 200 chars, and allows clearing on attach', async (t) => {
  const { origin } = await startRoomServer(t);
  const alice = await joinRoomClient(t, origin, 'Alice');
  const bob = await joinRoomClient(t, origin, 'Bob');

  // 1. Authored alt text round-trips through upload, WS broadcast, and history.
  const authoredRes = await uploadImage(origin, 'main', alice.welcome.resumeToken, {
    data: VALID_PNG_BYTES.toString('base64'),
    mimeType: 'image/png',
    alt: '  Golden marigold bridge at dusk\t\n ',
  });
  assert.equal(authoredRes.status, 201);
  const authoredAttachment = (await authoredRes.json()).attachment;
  assert.equal(authoredAttachment.alt, 'Golden marigold bridge at dusk');

  alice.send({
    type: 'chat',
    text: 'Check this out',
    scope: 'room',
    attachment: { assetId: authoredAttachment.assetId, alt: authoredAttachment.alt },
  });
  const bobAuthored = await bob.nextPacket(
    (m) => m.type === 'chat' && m.attachment?.assetId === authoredAttachment.assetId,
  );
  assert.equal(bobAuthored.attachment.alt, 'Golden marigold bridge at dusk');

  const carol = await joinRoomClient(t, origin, 'Carol');
  const historyMatch = carol.welcome.history.find((h) => h.messageId === bobAuthored.messageId);
  assert.ok(historyMatch);
  assert.equal(historyMatch.attachment.alt, 'Golden marigold bridge at dusk');

  // 2. Omitting alt while providing filename never falls back to filename (WCAG F30).
  const noAltRes = await uploadImage(origin, 'main', bob.welcome.resumeToken, {
    data: VALID_PNG_BYTES.toString('base64'),
    mimeType: 'image/png',
    filename: 'IMG_0042.PNG',
  });
  assert.equal(noAltRes.status, 201);
  const noAltAttachment = (await noAltRes.json()).attachment;
  assert.equal(noAltAttachment.alt, '');

  bob.send({
    type: 'chat',
    text: '',
    scope: 'room',
    attachment: { assetId: noAltAttachment.assetId, alt: '' },
  });
  const aliceNoAlt = await alice.nextPacket(
    (m) => m.type === 'chat' && m.attachment?.assetId === noAltAttachment.assetId,
  );
  assert.equal(aliceNoAlt.attachment.alt, '');

  // 3. Alt text longer than CHAT_IMAGE_ALT_MAX_LENGTH (200) is truncated.
  const longAlt = 'A'.repeat(CHAT_IMAGE_ALT_MAX_LENGTH + 45);
  const longRes = await uploadImage(origin, 'main', bob.welcome.resumeToken, {
    data: VALID_PNG_BYTES.toString('base64'),
    mimeType: 'image/png',
    alt: longAlt,
  });
  assert.equal(longRes.status, 201);
  const longAttachment = (await longRes.json()).attachment;
  assert.equal(longAttachment.alt.length, CHAT_IMAGE_ALT_MAX_LENGTH);
  assert.equal(longAttachment.alt, 'A'.repeat(CHAT_IMAGE_ALT_MAX_LENGTH));

  // 4. finalizeAttachment allows clearing alt to empty string when rawAttachment.alt is ''.
  await new Promise((r) => setTimeout(r, 450));
  bob.send({
    type: 'chat',
    text: 'Cleared description',
    scope: 'room',
    attachment: { assetId: longAttachment.assetId, alt: '' },
  });
  const aliceCleared = await alice.nextPacket(
    (m) => m.type === 'chat' && m.attachment?.assetId === longAttachment.assetId,
  );
  assert.equal(aliceCleared.attachment.alt, '');
});

test('staged chat image alt text input renders accessible markup, omits filename fallback, handles Enter/IME, disables while uploading, and updates thumbnail/lightbox accessible names', async (t) => {
  const prevFileReader = globalThis.FileReader;
  class MockFileReader {
    readAsDataURL() {
      queueMicrotask(() => {
        this.result = `data:image/png;base64,${VALID_PNG_BYTES.toString('base64')}`;
        this.onload?.();
      });
    }
  }
  globalThis.FileReader = MockFileReader;
  t.after(() => {
    globalThis.FileReader = prevFileReader;
  });

  // Part A: verify dynamically mounted #chat-staged-attachment markup contains H44 label, H67 decorative thumb, and i18n attrs.
  const mountHarness = createChatImagesTestHarness(t);
  createChatImageController({
    hud: mountHarness.hud,
    t: (key) => key,
    formatChatTime: () => '9:42 PM',
    doc: mountHarness.doc,
    wireFocusTrap: null,
    IntersectionObserverCtor: null,
    fetchFn: null,
  });
  const mountedStaged = mountHarness.chatBody.children.find(
    (el) => el.id === 'chat-staged-attachment',
  );
  assert.ok(mountedStaged, 'Expected dynamically mounted #chat-staged-attachment');
  assert.match(
    mountedStaged.innerHTML,
    /<img id="chat-staged-thumb" class="chat-staged-thumb" alt="" \/>/,
  );
  assert.match(
    mountedStaged.innerHTML,
    /<label for="chat-staged-alt" class="chat-staged-alt-label" data-i18n="chat\.stagedAltLabel">/,
  );
  assert.match(
    mountedStaged.innerHTML,
    /<input id="chat-staged-alt" class="chat-staged-alt-input" type="text" maxlength="200" autocomplete="off" placeholder="chat\.stagedAltPlaceholder" data-i18n-placeholder="chat\.stagedAltPlaceholder" \/>/,
  );

  // Part B: interactive staging, upload, Enter/IME submit, disable-during-upload, clearStaged, and accessible names.
  const harness = createChatImagesTestHarness(t);
  const byIdExtra = new Map();
  const makeInteractiveEl = (tagName, id) => {
    const listeners = new Map();
    const el = harness.doc.createElement(tagName);
    el.id = id;
    el.value = '';
    el.disabled = false;
    el.addEventListener = (type, fn) => {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    };
    el.dispatch = (type, event = {}) => {
      for (const fn of listeners.get(type) ?? []) fn({ type, target: el, ...event });
    };
    byIdExtra.set(id, el);
    return el;
  };

  const stagedEl = makeInteractiveEl('div', 'chat-staged-attachment');
  stagedEl.hidden = true;
  const stagedThumb = makeInteractiveEl('img', 'chat-staged-thumb');
  stagedThumb.alt = '';
  const stagedMeta = makeInteractiveEl('span', 'chat-staged-meta');
  const stagedRemove = makeInteractiveEl('button', 'chat-staged-remove');
  const stagedAltInput = makeInteractiveEl('input', 'chat-staged-alt');
  const chatAttachBtn = makeInteractiveEl('button', 'chat-attach-btn');
  const chatSubmit = makeInteractiveEl('button', 'chat-submit');
  stagedEl.append(stagedThumb, stagedMeta, stagedRemove, stagedAltInput);
  harness.chatBody.insertBefore(stagedEl, harness.doc.getElementById('chat-form'));

  let requestSubmitCount = 0;
  const chatForm = harness.doc.getElementById('chat-form');
  chatForm.requestSubmit = () => {
    requestSubmitCount += 1;
  };

  const origGetById = harness.doc.getElementById;
  harness.doc.getElementById = (id) => byIdExtra.get(id) ?? origGetById(id);

  const uploadedBodies = [];
  let releaseUpload = null;
  let disabledDuringUpload = false;
  const tFn = (key, params = {}) => {
    if (key === 'chat.imageOpenLightboxWithAltAria') {
      return `View image from ${params.name} full size: ${params.alt}`;
    }
    if (key === 'chat.imageOpenLightboxAria') {
      return `View image from ${params.name} full size`;
    }
    return key;
  };

  const controller = createChatImageController({
    hud: harness.hud,
    getActiveRoomId: () => 'main',
    getSessionToken: () => 'tok-alt',
    t: tFn,
    formatChatTime: () => '9:42 PM',
    doc: harness.doc,
    wireFocusTrap: null,
    IntersectionObserverCtor: null,
    fetchFn: async (_url, opts) => {
      const formData = opts.body;
      assert.ok(formData instanceof FormData);
      const parsed = {
        alt: formData.get('alt'),
        filename: formData.get('filename'),
        mimeType: formData.get('mimeType'),
        file: formData.get('file'),
      };
      uploadedBodies.push(parsed);
      if (releaseUpload) {
        disabledDuringUpload = stagedAltInput.disabled === true;
        await releaseUpload.promise;
      }
      return {
        ok: true,
        async json() {
          return {
            attachment: {
              assetId: `asset-${uploadedBodies.length}`,
              url: `/api/rooms/main/chat-assets/asset-${uploadedBodies.length}`,
              mimeType: 'image/png',
              alt: parsed.alt,
            },
          };
        },
      };
    },
  });

  const sampleFile = new File([VALID_PNG_BYTES], 'IMG_1234.png', { type: 'image/png' });
  assert.equal(controller.stageFile(sampleFile), true);
  assert.equal(stagedThumb.alt, '');
  assert.equal(stagedAltInput.value, '');

  // Blank alt input uploads empty alt (never filename).
  const blankUpload = await controller.uploadStaged();
  assert.equal(blankUpload.ok, true);
  assert.equal(uploadedBodies[0].alt, '');

  // Authored alt text is normalized and sent.
  stagedAltInput.value = '  Lanterns over the canal\t ';
  stagedAltInput.dispatch('input');
  const authoredUpload = await controller.uploadStaged();
  assert.equal(authoredUpload.ok, true);
  assert.equal(uploadedBodies[1].alt, 'Lanterns over the canal');

  // Alt text exceeding 200 chars is truncated to CHAT_IMAGE_ALT_MAX_LENGTH.
  stagedAltInput.value = 'z'.repeat(CHAT_IMAGE_ALT_MAX_LENGTH + 30);
  stagedAltInput.dispatch('input');
  const truncatedUpload = await controller.uploadStaged();
  assert.equal(truncatedUpload.ok, true);
  assert.equal(uploadedBodies[2].alt.length, CHAT_IMAGE_ALT_MAX_LENGTH);

  // Enter during IME composition does not submit; non-composing Enter calls chatForm.requestSubmit().
  let prevented = false;
  stagedAltInput.dispatch('keydown', {
    key: 'Enter',
    isComposing: true,
    preventDefault() {
      prevented = true;
    },
  });
  assert.equal(requestSubmitCount, 0);
  assert.equal(prevented, false);

  stagedAltInput.dispatch('keydown', {
    key: 'Enter',
    isComposing: false,
    preventDefault() {
      prevented = true;
    },
  });
  assert.equal(requestSubmitCount, 1);
  assert.equal(prevented, true);

  // submitStaged disables #chat-staged-alt during upload and clears/re-enables after send.
  stagedAltInput.value = 'Festival stage lighting';
  stagedAltInput.dispatch('input');
  let resolveUpload;
  releaseUpload = {
    promise: new Promise((resolve) => {
      resolveUpload = resolve;
    }),
  };
  const sentPayloads = [];
  const submitPromise = controller.submitStaged({
    text: 'Stage check',
    target: null,
    scope: 'room',
    replyToId: null,
    chatSubmit,
    isSocketOpen: () => true,
    sendPayload: (payload) => sentPayloads.push(payload),
    onSent: () => {},
  });
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(stagedAltInput.disabled, true);
  resolveUpload();
  await submitPromise;
  releaseUpload = null;
  assert.equal(disabledDuringUpload, true);
  assert.equal(stagedAltInput.disabled, false);
  assert.equal(stagedAltInput.value, '');
  assert.equal(sentPayloads.length, 1);
  assert.equal(sentPayloads[0].attachment.alt, 'Festival stage lighting');

  // clearStaged resets #chat-staged-alt.
  assert.equal(controller.stageFile(sampleFile), true);
  stagedAltInput.value = 'Temporary draft description';
  stagedAltInput.dispatch('input');
  controller.clearStaged();
  assert.equal(stagedAltInput.value, '');
  assert.equal(chatAttachBtn.dataset.staged, undefined);

  // renderAttachment and openLightbox expose authored alt text on thumbBtn aria-label, img.alt, and lightboxImg.alt.
  const authoredLi = harness.doc.createElement('li');
  const authoredPayload = {
    messageId: 'msg-alt-1',
    name: 'Mateo',
    text: '',
    timestamp: Date.now(),
    attachment: {
      assetId: 'a-1',
      url: '/api/rooms/main/chat-assets/a-1',
      alt: 'Sunset over plaza',
    },
  };
  controller.renderAttachment(authoredLi, authoredPayload, harness.doc);
  const authoredBtn = harness.findBtn(authoredLi);
  const authoredImg = harness.findImg(authoredLi);
  assert.equal(
    authoredBtn.getAttribute('aria-label'),
    'View image from Mateo full size: Sunset over plaza',
  );
  assert.equal(authoredImg.alt, 'Sunset over plaza');
  controller.openLightbox(authoredPayload, authoredBtn);
  assert.equal(harness.lightboxImg.alt, 'Sunset over plaza');

  // Blank alt falls back to generic thumbBtn aria-label and chat.imageAltFallback.
  const blankLi = harness.doc.createElement('li');
  const blankPayload = {
    messageId: 'msg-alt-2',
    name: 'Mateo',
    text: '',
    timestamp: Date.now(),
    attachment: {
      assetId: 'a-2',
      url: '/api/rooms/main/chat-assets/a-2',
      alt: '',
    },
  };
  controller.renderAttachment(blankLi, blankPayload, harness.doc);
  const blankBtn = harness.findBtn(blankLi);
  const blankImg = harness.findImg(blankLi);
  assert.equal(blankBtn.getAttribute('aria-label'), 'View image from Mateo full size');
  assert.equal(blankImg.alt, 'chat.imageAltFallback');
  controller.openLightbox(blankPayload, blankBtn);
  assert.equal(harness.lightboxImg.alt, 'chat.imageAltFallback');
});

test('uploadStaged and submitStaged map HTTP 507 chat_storage_full to localized 16 MB guidance and preserve staged image and alt text', async (t) => {
  const prevFileReader = globalThis.FileReader;
  class MockFileReader {
    readAsDataURL() {
      queueMicrotask(() => {
        this.result = `data:image/png;base64,${VALID_PNG_BYTES.toString('base64')}`;
        this.onload?.();
      });
    }
  }
  globalThis.FileReader = MockFileReader;
  t.after(() => {
    globalThis.FileReader = prevFileReader;
  });

  // Verify EN and KO localization strings mention 16 MB storage guidance.
  assert.match(MESSAGES_EN_HUD['chat.imageStorageFull'], /16 MB/);
  assert.match(MESSAGES_KO_HUD['chat.imageStorageFull'], /16MB/);
  assert.ok(MESSAGES_EN_HUD['chat.imageLoading']);
  assert.ok(MESSAGES_KO_HUD['chat.imageLoading']);
  assert.ok(MESSAGES_EN_HUD['chat.imageLoadedAnnounce']);
  assert.ok(MESSAGES_KO_HUD['chat.imageLoadedAnnounce']);
  assert.ok(MESSAGES_EN_HUD['chat.imageLoadErrorTitle']);
  assert.ok(MESSAGES_KO_HUD['chat.imageLoadErrorTitle']);
  assert.ok(MESSAGES_EN_HUD['chat.imageLoadErrorHint']);
  assert.ok(MESSAGES_KO_HUD['chat.imageLoadErrorHint']);
  assert.ok(MESSAGES_EN_HUD['chat.imageRetry']);
  assert.ok(MESSAGES_KO_HUD['chat.imageRetry']);

  for (const [locale, messages] of [
    ['en', MESSAGES_EN_HUD],
    ['ko', MESSAGES_KO_HUD],
  ]) {
    const harness = createChatImagesTestHarness(t);
    const byIdExtra = new Map();
    const makeInteractiveEl = (tagName, id) => {
      const el = harness.doc.createElement(tagName);
      el.id = id;
      el.value = '';
      el.disabled = false;
      byIdExtra.set(id, el);
      return el;
    };

    const stagedEl = makeInteractiveEl('div', 'chat-staged-attachment');
    stagedEl.hidden = true;
    const stagedThumb = makeInteractiveEl('img', 'chat-staged-thumb');
    const stagedMeta = makeInteractiveEl('span', 'chat-staged-meta');
    const stagedRemove = makeInteractiveEl('button', 'chat-staged-remove');
    const stagedAltInput = makeInteractiveEl('input', 'chat-staged-alt');
    const chatAttachBtn = makeInteractiveEl('button', 'chat-attach-btn');
    const chatSubmit = makeInteractiveEl('button', 'chat-submit');
    stagedEl.append(stagedThumb, stagedMeta, stagedRemove, stagedAltInput);
    harness.chatBody.insertBefore(stagedEl, harness.doc.getElementById('chat-form'));

    const origGetById = harness.doc.getElementById;
    harness.doc.getElementById = (id) => byIdExtra.get(id) ?? origGetById(id);

    const statusCalls = [];
    const announced = [];
    const controller = createChatImageController({
      hud: harness.hud,
      getActiveRoomId: () => 'main',
      getSessionToken: () => 'tok-507',
      showChatStatus: (msg, opts) => statusCalls.push({ msg, opts }),
      clearChatStatus: () => statusCalls.push({ cleared: true }),
      announcer: {
        announcePolite: (msg, opts) => announced.push({ msg, opts }),
      },
      t: (key) => messages[key] ?? key,
      formatChatTime: () => '9:42 PM',
      doc: harness.doc,
      wireFocusTrap: null,
      IntersectionObserverCtor: null,
      fetchFn: async () => ({
        ok: false,
        status: 507,
        async json() {
          return { error: 'chat_storage_full' };
        },
      }),
    });

    const sampleFile = new File([VALID_PNG_BYTES], `plaza-${locale}.png`, {
      type: 'image/png',
    });
    assert.equal(controller.stageFile(sampleFile), true);
    stagedAltInput.value = 'Marigold lantern arch';

    const directResult = await controller.uploadStaged();
    assert.deepEqual(directResult, { ok: false, errorKey: 'chat.imageStorageFull' });

    const sentPayloads = [];
    await controller.submitStaged({
      text: 'Sharing a photo',
      target: null,
      scope: 'room',
      replyToId: null,
      chatSubmit,
      isSocketOpen: () => true,
      sendPayload: (payload) => sentPayloads.push(payload),
      onSent: () => {},
    });

    assert.equal(sentPayloads.length, 0);
    assert.equal(controller.hasStaged(), true);
    assert.equal(stagedEl.hidden, false);
    assert.equal(stagedAltInput.value, 'Marigold lantern arch');
    assert.equal(stagedAltInput.disabled, false);
    assert.equal(chatAttachBtn.disabled, false);
    assert.equal(chatSubmit.disabled, false);

    const lastStatus = statusCalls[statusCalls.length - 1];
    assert.equal(lastStatus.msg, messages['chat.imageStorageFull']);
    assert.deepEqual(lastStatus.opts, { persist: true });

    const lastAnnouncement = announced[announced.length - 1];
    assert.equal(lastAnnouncement.msg, messages['chat.imageStorageFull']);
  }
});

test('chat attachment thumbnails track idle/loading/error/loaded states, support Retry across surfaces, and reset LRU-evicted thumbnails to idle', async (t) => {
  const harness = createChatImagesTestHarness(t, {
    chatLogRect: { top: 0, bottom: 200, height: 200 },
  });

  // Mount lightbox dynamically by removing pre-created lightboxEl from harness.
  harness.lightboxEl.remove();
  const origGetById = harness.doc.getElementById;
  const dynamicById = new Map();
  const mountDoc = {
    ...harness.doc,
    getElementById: (id) => {
      if (id === 'chat-lightbox') return dynamicById.get(id) ?? null;
      return dynamicById.get(id) ?? origGetById(id);
    },
  };
  const lightboxEl = harness.doc.createElement('div');
  lightboxEl.id = 'chat-lightbox';
  lightboxEl.hidden = true;
  const lightboxClose = harness.doc.createElement('button');
  lightboxClose.id = 'chat-lightbox-close';
  const lightboxMedia = harness.doc.createElement('div');
  lightboxMedia.id = 'chat-lightbox-media';
  const lightboxImg = harness.doc.createElement('img');
  lightboxImg.id = 'chat-lightbox-img';
  const lightboxLoading = harness.doc.createElement('div');
  lightboxLoading.id = 'chat-lightbox-loading';
  lightboxLoading.hidden = true;
  const lightboxError = harness.doc.createElement('div');
  lightboxError.id = 'chat-lightbox-error';
  lightboxError.hidden = true;
  const lightboxRetry = harness.doc.createElement('button');
  lightboxRetry.id = 'chat-lightbox-retry';
  lightboxError.append(lightboxRetry);
  lightboxMedia.append(lightboxImg, lightboxLoading, lightboxError);
  lightboxEl.append(lightboxClose, lightboxMedia);
  harness.hud.append(lightboxEl);
  for (const el of [
    lightboxEl,
    lightboxClose,
    lightboxMedia,
    lightboxImg,
    lightboxLoading,
    lightboxError,
    lightboxRetry,
  ]) {
    dynamicById.set(el.id, el);
  }

  let fetchMode = 'fail';
  const pendingFetchResolvers = [];
  const fetchCalls = [];
  const controller = createChatImageController({
    hud: harness.hud,
    getSessionToken: () => 'tok-states',
    t: (key) => MESSAGES_EN_HUD[key] ?? key,
    formatChatTime: () => '9:42 PM',
    doc: mountDoc,
    wireFocusTrap: null,
    IntersectionObserverCtor: harness.MockIntersectionObserver,
    maxBlobCacheEntries: 2,
    fetchFn: (url) => {
      fetchCalls.push(url);
      if (fetchMode === 'defer') {
        return new Promise((resolve) => {
          pendingFetchResolvers.push(resolve);
        });
      }
      if (fetchMode === 'fail') {
        return Promise.resolve({ ok: false, status: 503 });
      }
      return Promise.resolve({
        ok: true,
        async blob() {
          return new Blob([VALID_PNG_BYTES], { type: 'image/png' });
        },
      });
    },
  });
  const observer = harness.observerInstances[0];

  function findByClass(root, cls) {
    if (!root) return null;
    if (
      String(root.className ?? '')
        .split(/\s+/)
        .includes(cls)
    )
      return root;
    for (const child of root.children ?? []) {
      const found = findByClass(child, cls);
      if (found) return found;
    }
    return null;
  }

  const renderLine = (index, rect) => {
    const li = harness.doc.createElement('li');
    const payload = {
      messageId: `state-msg-${index}`,
      name: 'Mateo',
      text: `State ${index}`,
      timestamp: Date.now(),
      attachment: {
        assetId: `state-${index}`,
        url: `/api/rooms/main/chat-assets/state-${index}`,
      },
    };
    controller.renderAttachment(li, payload, mountDoc);
    const wrap = findByClass(li, 'chat-attachment');
    const thumbBtn = findByClass(li, 'chat-attachment-btn');
    const loadingEl = findByClass(li, 'chat-attachment-loading');
    const errorEl = findByClass(li, 'chat-attachment-error');
    const retryBtn = findByClass(li, 'chat-attachment-retry');
    const img = harness.findImg(li);
    img._rect = rect;
    harness.chatLog.append(li);
    return { li, wrap, thumbBtn, loadingEl, errorEl, retryBtn, img, payload };
  };

  // 1. Deferred fetch shows loading state, deduplicates lightbox open, then resolves to error on 503.
  const item0 = renderLine(0, { top: 10, bottom: 110, height: 100 });
  assert.equal(item0.wrap.dataset.state, 'idle');
  assert.equal(item0.loadingEl.hidden, true);
  assert.equal(item0.errorEl.hidden, true);
  assert.equal(item0.thumbBtn.hidden, false);

  fetchMode = 'defer';
  observer.trigger([{ target: item0.img, isIntersecting: true }]);
  assert.equal(controller.getAssetState(item0.payload.attachment.url), 'loading');
  assert.equal(item0.wrap.dataset.state, 'loading');
  assert.equal(item0.loadingEl.hidden, false);
  assert.equal(item0.errorEl.hidden, true);
  assert.equal(item0.thumbBtn.hidden, false);

  // Opening lightbox while thumbnail is loading reuses inFlight (no duplicate fetch) and shows lightbox loading.
  controller.openLightbox(item0.payload, item0.thumbBtn);
  assert.equal(fetchCalls.length, 1);
  assert.equal(controller.getLightboxState(), 'loading');
  assert.equal(lightboxMedia.dataset.state, 'loading');
  assert.equal(lightboxLoading.hidden, false);
  assert.equal(lightboxError.hidden, true);
  assert.equal(lightboxImg.hidden, true);

  // Fail the in-flight request -> both thumbnail and lightbox transition to error state.
  pendingFetchResolvers.shift()({ ok: false, status: 503 });
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(controller.getAssetState(item0.payload.attachment.url), 'error');
  assert.equal(item0.wrap.dataset.state, 'error');
  assert.equal(item0.errorEl.hidden, false);
  assert.equal(item0.thumbBtn.hidden, true);
  assert.equal(controller.getLightboxState(), 'error');
  assert.equal(lightboxMedia.dataset.state, 'error');
  assert.equal(lightboxError.hidden, false);
  assert.equal(lightboxLoading.hidden, true);

  // 2. Activating Retry in lightbox recovers BOTH lightbox and thumbnail.
  fetchMode = 'ok';
  lightboxRetry.click();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(fetchCalls.length, 2);
  assert.equal(controller.getAssetState(item0.payload.attachment.url), 'loaded');
  assert.equal(item0.wrap.dataset.state, 'loaded');
  assert.equal(item0.errorEl.hidden, true);
  assert.equal(item0.thumbBtn.hidden, false);
  assert.ok(item0.img.src.startsWith('blob:'));
  assert.equal(controller.getLightboxState(), 'loaded');
  assert.equal(lightboxError.hidden, true);
  assert.equal(lightboxImg.hidden, false);
  assert.equal(lightboxImg.src, item0.img.src);

  // Close lightbox so item0 can be evicted when offscreen.
  lightboxEl.hidden = true;

  // 3. Thumbnail Retry button recovers a failed thumbnail fetch.
  const item1 = renderLine(1, { top: -400, bottom: -300, height: 100 });
  fetchMode = 'fail';
  observer.trigger([{ target: item1.img, isIntersecting: true }]);
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(item1.wrap.dataset.state, 'error');
  assert.equal(item1.errorEl.hidden, false);

  fetchMode = 'ok';
  item1.retryBtn.click();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(item1.wrap.dataset.state, 'loaded');
  assert.equal(item1.errorEl.hidden, true);
  assert.equal(item1.thumbBtn.hidden, false);
  assert.ok(item1.img.src.startsWith('blob:'));

  // 4. LRU eviction resets evicted offscreen thumbnail to 'idle' (never 'error') and re-observes it.
  item0.img._rect = { top: -500, bottom: -400, height: 100 };
  const item2 = renderLine(2, { top: 20, bottom: 120, height: 100 });
  observer.trigger([{ target: item2.img, isIntersecting: true }]);
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(controller.getBlobCacheSize(), 2);
  assert.equal(controller.getAssetState(item0.payload.attachment.url), 'idle');
  assert.equal(item0.wrap.dataset.state, 'idle');
  assert.equal(item0.errorEl.hidden, true);
  assert.equal(item0.loadingEl.hidden, true);
  assert.equal(item0.thumbBtn.hidden, false);
  assert.equal(item0.img.src, undefined);
  assert.equal(observer.observed.has(item0.img), true);

  // Scrolling evicted item0 back into view re-fetches cleanly.
  observer.trigger([{ target: item0.img, isIntersecting: true }]);
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(item0.wrap.dataset.state, 'loaded');
  assert.ok(item0.img.src.startsWith('blob:'));
});

test('chat lightbox error Retry button is keyboard focusable inside existing focus trap and restores focus to Close on retry', async (t) => {
  const byId = new Map();
  const docListeners = new Map();
  let activeElement = null;

  const doc = {
    get activeElement() {
      return activeElement;
    },
    getElementById: (id) => byId.get(id) ?? null,
    createElement: (tagName) => makeEl(tagName),
    contains: (node) => Boolean(node?.isConnected),
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, new Set());
      docListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      docListeners.get(type)?.delete(fn);
    },
    dispatchEvent(event) {
      for (const fn of [...(docListeners.get(event.type) ?? [])]) {
        fn(event);
      }
    },
  };

  function makeEl(tagName, { id = '', className = '', attrs = {} } = {}) {
    const listeners = new Map();
    const attrMap = new Map(Object.entries(attrs));
    const el = {
      tagName: tagName.toUpperCase(),
      id,
      className,
      hidden: false,
      inert: false,
      disabled: false,
      isConnected: true,
      parentElement: null,
      children: [],
      dataset: {},
      ownerDocument: doc,
      style: {
        color: '',
        removeProperty(prop) {
          if (prop === 'color') this.color = '';
        },
      },
      setAttribute(k, v) {
        attrMap.set(k, String(v));
      },
      getAttribute(k) {
        return attrMap.has(k) ? attrMap.get(k) : null;
      },
      hasAttribute(k) {
        return attrMap.has(k);
      },
      removeAttribute(k) {
        attrMap.delete(k);
        if (k === 'src') delete el.src;
      },
      append(...nodes) {
        for (const child of nodes) {
          child.parentElement = el;
          child.isConnected = el.isConnected;
          el.children.push(child);
        }
      },
      insertBefore(node, ref) {
        node.parentElement = el;
        node.isConnected = el.isConnected;
        const idx = el.children.indexOf(ref);
        if (idx === -1) el.children.push(node);
        else el.children.splice(idx, 0, node);
        return node;
      },
      contains(target) {
        if (!target) return false;
        if (target === el) return true;
        return el.children.some((c) => c.contains?.(target));
      },
      closest(selector) {
        let cur = el;
        while (cur) {
          if (selector.includes('[hidden]') && cur.hidden) return cur;
          if (selector.includes('[inert]') && cur.inert) return cur;
          cur = cur.parentElement;
        }
        return null;
      },
      querySelectorAll() {
        const result = [];
        const walk = (node) => {
          for (const child of node.children ?? []) {
            if (child.tagName === 'BUTTON' && !child.disabled) {
              result.push(child);
            }
            walk(child);
          }
        };
        walk(el);
        return result;
      },
      focus() {
        activeElement = el;
      },
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type).add(fn);
      },
      removeEventListener(type, fn) {
        listeners.get(type)?.delete(fn);
      },
      dispatch(type, extra = {}) {
        for (const fn of listeners.get(type) ?? []) {
          fn({ type, target: el, stopPropagation() {}, ...extra });
        }
      },
    };
    if (id) byId.set(id, el);
    return el;
  }

  const prevWindow = globalThis.window;
  globalThis.window = {
    getComputedStyle: () => ({ display: 'block', visibility: 'visible' }),
  };
  const prevCreateObjectURL = URL.createObjectURL;
  const prevRevokeObjectURL = URL.revokeObjectURL;
  URL.createObjectURL = () => 'blob:focus-trap-ok';
  URL.revokeObjectURL = () => {};
  t.after(() => {
    globalThis.window = prevWindow;
    URL.createObjectURL = prevCreateObjectURL;
    URL.revokeObjectURL = prevRevokeObjectURL;
  });

  const body = makeEl('body');
  const world = makeEl('canvas', { id: 'world' });
  const hud = makeEl('div', { id: 'hud' });
  const chatBody = makeEl('div', { id: 'chat-body' });
  const chatForm = makeEl('form', { id: 'chat-form' });
  const chatInput = makeEl('input', { id: 'chat-input' });
  const thumbBtn = makeEl('button', { className: 'chat-attachment-btn' });

  const lightboxEl = makeEl('div', {
    id: 'chat-lightbox',
    className: 'chat-lightbox',
    attrs: { role: 'dialog', 'aria-modal': 'true' },
  });
  lightboxEl.hidden = true;
  const lightboxCard = makeEl('div', { className: 'chat-lightbox-card' });
  const lightboxClose = makeEl('button', { id: 'chat-lightbox-close' });
  const lightboxMedia = makeEl('div', { id: 'chat-lightbox-media' });
  const lightboxImg = makeEl('img', { id: 'chat-lightbox-img' });
  const lightboxLoading = makeEl('div', { id: 'chat-lightbox-loading' });
  lightboxLoading.hidden = true;
  const lightboxError = makeEl('div', { id: 'chat-lightbox-error' });
  lightboxError.hidden = true;
  const lightboxRetry = makeEl('button', { id: 'chat-lightbox-retry' });
  lightboxError.append(lightboxRetry);
  lightboxMedia.append(lightboxImg, lightboxLoading, lightboxError);
  lightboxCard.append(lightboxClose, lightboxMedia);
  lightboxEl.append(lightboxCard);
  chatForm.append(chatInput);
  chatBody.append(thumbBtn, chatForm);
  hud.append(chatBody, lightboxEl);
  body.append(world, hud);

  const overlayManager = createHudOverlayManager({
    doc,
    canvas: world,
    focusWorld: () => world.focus(),
  });
  t.after(() => overlayManager.destroy());

  let shouldFail = true;
  const controller = createChatImageController({
    hud,
    overlayManager,
    getSessionToken: () => 'tok-focus',
    t: (key) => MESSAGES_EN_HUD[key] ?? key,
    formatChatTime: () => '9:42 PM',
    doc,
    fetchFn: async () => {
      if (shouldFail) return { ok: false, status: 500 };
      return {
        ok: true,
        async blob() {
          return new Blob([VALID_PNG_BYTES], { type: 'image/png' });
        },
      };
    },
  });

  thumbBtn.focus();
  controller.openLightbox(
    {
      messageId: 'msg-trap',
      name: 'Mateo',
      text: 'Focus trap test',
      timestamp: Date.now(),
      attachment: {
        assetId: 'trap-1',
        url: '/api/rooms/main/chat-assets/trap-1',
      },
    },
    thumbBtn,
  );
  await new Promise((r) => setTimeout(r, 0));

  assert.equal(lightboxEl.hidden, false);
  assert.equal(lightboxError.hidden, false);
  assert.equal(doc.activeElement, lightboxClose);

  // Shift+Tab from Close wraps to Retry; Tab from Retry wraps back to Close.
  let prevented = false;
  doc.dispatchEvent({
    type: 'keydown',
    key: 'Tab',
    shiftKey: true,
    preventDefault() {
      prevented = true;
    },
  });
  assert.equal(prevented, true);
  assert.equal(doc.activeElement, lightboxRetry);

  prevented = false;
  doc.dispatchEvent({
    type: 'keydown',
    key: 'Tab',
    shiftKey: false,
    preventDefault() {
      prevented = true;
    },
  });
  assert.equal(prevented, true);
  assert.equal(doc.activeElement, lightboxClose);

  // Focusing Retry and activating it moves focus safely back to Close when error hides, then loads image.
  lightboxRetry.focus();
  shouldFail = false;
  lightboxRetry.dispatch('click');
  assert.equal(doc.activeElement, lightboxClose);
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(lightboxError.hidden, true);
  assert.equal(lightboxImg.hidden, false);
  assert.equal(lightboxImg.src, 'blob:focus-trap-ok');
});

test('chat image thumbnails preserve focus across error/retry/recovery and announce retry and error outcomes politely', async (t) => {
  const byId = new Map();
  let activeElement = null;

  const doc = {
    get activeElement() {
      return activeElement;
    },
    getElementById: (id) => byId.get(id) ?? null,
    createElement: (tagName) => makeEl(tagName),
    createElementNS: (_ns, tagName) => makeEl(tagName),
    contains: (node) => Boolean(node?.isConnected),
    addEventListener() {},
    removeEventListener() {},
  };

  function makeEl(tagName, { id = '', className = '', attrs = {} } = {}) {
    const listeners = new Map();
    const attrMap = new Map(Object.entries(attrs));
    const el = {
      tagName: tagName.toUpperCase(),
      id,
      className,
      hidden: false,
      inert: false,
      disabled: false,
      isConnected: true,
      parentElement: null,
      children: [],
      dataset: {},
      ownerDocument: doc,
      textContent: '',
      style: {
        color: '',
        removeProperty(prop) {
          if (prop === 'color') this.color = '';
        },
      },
      setAttribute(k, v) {
        attrMap.set(k, String(v));
      },
      getAttribute(k) {
        return attrMap.has(k) ? attrMap.get(k) : null;
      },
      hasAttribute(k) {
        return attrMap.has(k);
      },
      removeAttribute(k) {
        attrMap.delete(k);
        if (k === 'src') delete el.src;
      },
      append(...nodes) {
        for (const child of nodes) {
          child.parentElement = el;
          child.isConnected = el.isConnected;
          el.children.push(child);
        }
      },
      insertBefore(node, ref) {
        node.parentElement = el;
        node.isConnected = el.isConnected;
        const idx = el.children.indexOf(ref);
        if (idx === -1) el.children.push(node);
        else el.children.splice(idx, 0, node);
        return node;
      },
      contains(target) {
        if (!target) return false;
        if (target === el) return true;
        return el.children.some((c) => c.contains?.(target));
      },
      focus() {
        activeElement = el;
      },
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type).add(fn);
      },
      removeEventListener(type, fn) {
        listeners.get(type)?.delete(fn);
      },
      dispatch(type, extra = {}) {
        for (const fn of listeners.get(type) ?? []) {
          fn({ type, target: el, stopPropagation() {}, ...extra });
        }
      },
    };
    if (id) byId.set(id, el);
    return el;
  }

  function findByClass(root, cls) {
    if (!root) return null;
    if (
      String(root.className ?? '')
        .split(/\s+/)
        .includes(cls)
    ) {
      return root;
    }
    for (const child of root.children ?? []) {
      const found = findByClass(child, cls);
      if (found) return found;
    }
    return null;
  }

  const prevWindow = globalThis.window;
  globalThis.window = {
    getComputedStyle: () => ({ display: 'block', visibility: 'visible' }),
  };
  const prevCreateObjectURL = URL.createObjectURL;
  const prevRevokeObjectURL = URL.revokeObjectURL;
  let blobSeq = 0;
  URL.createObjectURL = () => `blob:retry-focus-${++blobSeq}`;
  URL.revokeObjectURL = () => {};
  t.after(() => {
    globalThis.window = prevWindow;
    URL.createObjectURL = prevCreateObjectURL;
    URL.revokeObjectURL = prevRevokeObjectURL;
  });

  const hud = makeEl('div', { id: 'hud' });
  const chatBody = makeEl('div', { id: 'chat-body' });
  const chatLog = makeEl('ol', { id: 'chat-log' });
  const chatForm = makeEl('form', { id: 'chat-form' });
  const chatInput = makeEl('input', { id: 'chat-input' });
  const politeEl = makeEl('div', { id: 'hud-live-polite' });

  const lightboxEl = makeEl('div', {
    id: 'chat-lightbox',
    className: 'chat-lightbox',
    attrs: { role: 'dialog', 'aria-modal': 'true' },
  });
  lightboxEl.hidden = true;
  const lightboxClose = makeEl('button', { id: 'chat-lightbox-close' });
  const lightboxMedia = makeEl('div', { id: 'chat-lightbox-media' });
  const lightboxImg = makeEl('img', { id: 'chat-lightbox-img' });
  const lightboxLoading = makeEl('div', { id: 'chat-lightbox-loading' });
  lightboxLoading.hidden = true;
  const lightboxError = makeEl('div', { id: 'chat-lightbox-error' });
  lightboxError.hidden = true;
  const lightboxRetry = makeEl('button', { id: 'chat-lightbox-retry' });
  lightboxError.append(lightboxRetry);
  lightboxMedia.append(lightboxImg, lightboxLoading, lightboxError);
  lightboxEl.append(lightboxClose, lightboxMedia);
  chatForm.append(chatInput);
  chatBody.append(chatLog, chatForm);
  hud.append(chatBody, lightboxEl, politeEl);

  const observerInstances = [];
  class MockIntersectionObserver {
    constructor(cb) {
      this.cb = cb;
      observerInstances.push(this);
    }
    observe() {}
    unobserve() {}
    trigger(entries) {
      this.cb(entries);
    }
  }

  const realAnnouncer = createAnnouncer({
    politeEl,
    scheduleFrame: (fn) => {
      fn();
      return 1;
    },
    cancelFrame: () => {},
  });
  const announcements = [];
  const announcer = {
    announcePolite(message, options) {
      const ok = realAnnouncer.announcePolite(message, options);
      announcements.push({ message, options, ok, liveText: politeEl.textContent });
      return ok;
    },
  };

  let sessionToken = 'tok-a11y';
  let fetchMode = 'fail';
  const pendingResolvers = [];

  const controller = createChatImageController({
    hud,
    getSessionToken: () => sessionToken,
    announcer,
    t: (key) => MESSAGES_EN_HUD[key] ?? key,
    formatChatTime: () => '9:42 PM',
    doc,
    wireFocusTrap: null,
    IntersectionObserverCtor: MockIntersectionObserver,
    fetchFn: () => {
      if (fetchMode === 'defer') {
        return new Promise((resolve) => {
          pendingResolvers.push(resolve);
        });
      }
      if (fetchMode === 'fail') {
        return Promise.resolve({ ok: false, status: 503 });
      }
      return Promise.resolve({
        ok: true,
        async blob() {
          return new Blob([VALID_PNG_BYTES], { type: 'image/png' });
        },
      });
    },
  });
  const observer = observerInstances[0];

  function renderItem(id) {
    const li = doc.createElement('li');
    const payload = {
      messageId: `msg-${id}`,
      name: 'Mateo',
      text: `Image ${id}`,
      timestamp: Date.now(),
      attachment: {
        assetId: `asset-${id}`,
        url: `/api/rooms/main/chat-assets/asset-${id}`,
      },
    };
    controller.renderAttachment(li, payload, doc);
    chatLog.append(li);
    return {
      li,
      payload,
      thumbBtn: findByClass(li, 'chat-attachment-btn'),
      errorEl: findByClass(li, 'chat-attachment-error'),
      retryBtn: findByClass(li, 'chat-attachment-retry'),
      img: findByClass(li, 'chat-attachment-thumb'),
    };
  }

  // 1. Unfocused offscreen thumbnail failure stays silent and does not steal focus.
  const unfocusedItem = renderItem('unfocused');
  chatInput.focus();
  fetchMode = 'fail';
  observer.trigger([{ target: unfocusedItem.img, isIntersecting: true }]);
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(unfocusedItem.errorEl.hidden, false);
  assert.equal(unfocusedItem.thumbBtn.hidden, true);
  assert.equal(doc.activeElement, chatInput);
  assert.equal(announcements.length, 0);

  // 2. Focused thumbnail moves focus to Retry on initial failure and announces the error.
  const focusedItem = renderItem('focused');
  focusedItem.thumbBtn.focus();
  fetchMode = 'defer';
  observer.trigger([{ target: focusedItem.img, isIntersecting: true }]);
  assert.equal(doc.activeElement, focusedItem.thumbBtn);
  pendingResolvers.shift()({ ok: false, status: 503 });
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(focusedItem.errorEl.hidden, false);
  assert.equal(focusedItem.thumbBtn.hidden, true);
  assert.equal(doc.activeElement, focusedItem.retryBtn);
  assert.equal(announcements.length, 1);
  assert.equal(announcements[0].message, MESSAGES_EN_HUD['chat.imageLoadErrorTitle']);
  assert.deepEqual(announcements[0].options, {
    dedupeKey: 'chat-image-status',
    forceRepeat: true,
  });
  assert.equal(announcements[0].liveText, MESSAGES_EN_HUD['chat.imageLoadErrorTitle']);

  // 3. Activating Retry moves focus to thumbBtn while loading, back to retryBtn on failed retry,
  //    and announces both loading and repeated failure.
  announcements.length = 0;
  fetchMode = 'defer';
  focusedItem.retryBtn.dispatch('click');
  assert.equal(focusedItem.errorEl.hidden, true);
  assert.equal(focusedItem.thumbBtn.hidden, false);
  assert.equal(doc.activeElement, focusedItem.thumbBtn);
  assert.equal(announcements.length, 1);
  assert.equal(announcements[0].message, MESSAGES_EN_HUD['chat.imageLoading']);

  pendingResolvers.shift()({ ok: false, status: 503 });
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(focusedItem.errorEl.hidden, false);
  assert.equal(focusedItem.thumbBtn.hidden, true);
  assert.equal(doc.activeElement, focusedItem.retryBtn);
  assert.equal(announcements.length, 2);
  assert.equal(announcements[1].message, MESSAGES_EN_HUD['chat.imageLoadErrorTitle']);
  assert.equal(announcements[1].ok, true);

  // 4. Successful retry keeps focus on thumbBtn and announces recovery.
  announcements.length = 0;
  fetchMode = 'ok';
  focusedItem.retryBtn.dispatch('click');
  assert.equal(doc.activeElement, focusedItem.thumbBtn);
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(focusedItem.errorEl.hidden, true);
  assert.equal(focusedItem.thumbBtn.hidden, false);
  assert.equal(doc.activeElement, focusedItem.thumbBtn);
  assert.deepEqual(
    announcements.map((a) => a.message),
    [MESSAGES_EN_HUD['chat.imageLoading'], MESSAGES_EN_HUD['chat.imageLoadedAnnounce']],
  );

  // 5. Lightbox open failure and repeated lightbox retries announce every failure and recovery.
  announcements.length = 0;
  const lightboxItem = renderItem('lightbox');
  fetchMode = 'fail';
  controller.openLightbox(lightboxItem.payload, lightboxItem.thumbBtn);
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(lightboxEl.hidden, false);
  assert.equal(lightboxError.hidden, false);
  assert.deepEqual(
    announcements.map((a) => a.message),
    [MESSAGES_EN_HUD['chat.imageLoadErrorTitle']],
  );

  // First lightbox retry fails.
  announcements.length = 0;
  lightboxRetry.focus();
  lightboxRetry.dispatch('click');
  assert.equal(doc.activeElement, lightboxClose);
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(lightboxError.hidden, false);
  assert.deepEqual(
    announcements.map((a) => a.message),
    [MESSAGES_EN_HUD['chat.imageLoading'], MESSAGES_EN_HUD['chat.imageLoadErrorTitle']],
  );

  // Second lightbox retry also fails (forceRepeat re-announces identical error).
  announcements.length = 0;
  lightboxRetry.focus();
  lightboxRetry.dispatch('click');
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(
    announcements.map((a) => a.message),
    [MESSAGES_EN_HUD['chat.imageLoading'], MESSAGES_EN_HUD['chat.imageLoadErrorTitle']],
  );
  assert.equal(announcements[1].ok, true);

  // Missing token during explicit retry still announces error.
  announcements.length = 0;
  sessionToken = '';
  lightboxRetry.focus();
  lightboxRetry.dispatch('click');
  assert.deepEqual(
    announcements.map((a) => a.message),
    [MESSAGES_EN_HUD['chat.imageLoadErrorTitle']],
  );

  // Restored token + successful lightbox retry announces recovery.
  announcements.length = 0;
  sessionToken = 'tok-a11y';
  fetchMode = 'ok';
  lightboxRetry.focus();
  lightboxRetry.dispatch('click');
  assert.equal(doc.activeElement, lightboxClose);
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(lightboxError.hidden, true);
  assert.equal(lightboxImg.hidden, false);
  assert.deepEqual(
    announcements.map((a) => a.message),
    [MESSAGES_EN_HUD['chat.imageLoading'], MESSAGES_EN_HUD['chat.imageLoadedAnnounce']],
  );
});

test('createChatImageController detachStaged and restoreStaged preserve previewUrl/alt and revoke detached URLs on dispose or reset', async (t) => {
  const createdUrls = [];
  const revokedUrls = [];
  const origCreate = URL.createObjectURL;
  const origRevoke = URL.revokeObjectURL;
  URL.createObjectURL = () => {
    const url = `blob:draft-test-${createdUrls.length + 1}`;
    createdUrls.push(url);
    return url;
  };
  URL.revokeObjectURL = (url) => {
    revokedUrls.push(url);
  };
  t.after(() => {
    URL.createObjectURL = origCreate;
    URL.revokeObjectURL = origRevoke;
  });

  const makeMockEl = () => {
    const attrs = new Map();
    return {
      hidden: true,
      disabled: false,
      value: '',
      textContent: '',
      src: '',
      alt: '',
      dataset: {},
      setAttribute(k, v) {
        attrs.set(k, String(v));
      },
      getAttribute(k) {
        return attrs.get(k) ?? null;
      },
      removeAttribute(k) {
        attrs.delete(k);
        if (k === 'src') this.src = '';
      },
      addEventListener() {},
    };
  };

  const chatAttachBtn = makeMockEl();
  const chatImageInput = makeMockEl();
  const stagedEl = makeMockEl();
  const stagedThumb = makeMockEl();
  const stagedFileIcon = makeMockEl();
  const stagedMeta = makeMockEl();
  const stagedAltRow = makeMockEl();
  const stagedAltInput = makeMockEl();
  const stagedRemove = makeMockEl();

  const elementsById = {
    'chat-attach-btn': chatAttachBtn,
    'chat-image-input': chatImageInput,
    'chat-staged-attachment': stagedEl,
    'chat-staged-thumb': stagedThumb,
    'chat-staged-file-icon': stagedFileIcon,
    'chat-staged-meta': stagedMeta,
    'chat-staged-alt-row': stagedAltRow,
    'chat-staged-alt': stagedAltInput,
    'chat-staged-remove': stagedRemove,
  };

  const controller = createChatImageController({
    doc: {
      getElementById: (id) => elementsById[id] ?? null,
      createElement: () => makeMockEl(),
      addEventListener() {},
      removeEventListener() {},
    },
    t: (k) => MESSAGES_EN_HUD[k] ?? k,
  });

  // 1. Stage an image and type alt text
  const pngFile = new File([VALID_PNG_BYTES], 'plaza.png', { type: 'image/png' });
  assert.equal(controller.stageFile(pngFile), true);
  assert.equal(controller.hasStaged(), true);
  assert.equal(stagedEl.hidden, false);
  assert.equal(stagedThumb.src, 'blob:draft-test-1');
  stagedAltInput.value = 'Festive marigold bridge';

  // 2. Detach into a draft: previewUrl is NOT revoked, alt text is preserved, composer DOM is cleared
  const detachedImage = controller.detachStaged();
  assert.ok(detachedImage);
  assert.equal(detachedImage.previewUrl, 'blob:draft-test-1');
  assert.equal(detachedImage.alt, 'Festive marigold bridge');
  assert.equal(controller.hasStaged(), false);
  assert.equal(stagedEl.hidden, true);
  assert.equal(stagedAltInput.value, '');
  assert.equal(revokedUrls.length, 0);

  // 3. Stage a second attachment (PDF) in another conversation and detach it
  const pdfFile = new File([Buffer.from('%PDF-1.4\n')], 'schedule-update.pdf', {
    type: 'application/pdf',
  });
  assert.equal(controller.stageFile(pdfFile), true);
  const detachedPdf = controller.detachStaged();
  assert.ok(detachedPdf);
  assert.equal(detachedPdf.kind, 'file');
  assert.equal(detachedPdf.filename, 'schedule-update.pdf');

  // 4. Restore first image draft: previewUrl and alt text are restored intact
  assert.equal(controller.restoreStaged(detachedImage), true);
  assert.equal(controller.hasStaged(), true);
  assert.equal(stagedEl.hidden, false);
  assert.equal(stagedThumb.src, 'blob:draft-test-1');
  assert.equal(stagedAltInput.value, 'Festive marigold bridge');
  assert.equal(chatAttachBtn.dataset.staged, 'true');

  // 5. Detach again and stage a second image, then test disposeDetachedStaged + reset cleanup
  const reDetached = controller.detachStaged();
  const secondPng = new File([VALID_PNG_BYTES], 'lantern.png', { type: 'image/png' });
  assert.equal(controller.stageFile(secondPng), true);
  const detachedSecond = controller.detachStaged();
  assert.equal(detachedSecond.previewUrl, 'blob:draft-test-2');

  controller.disposeDetachedStaged(reDetached);
  assert.deepEqual(revokedUrls, ['blob:draft-test-1']);

  controller.reset();
  assert.deepEqual(revokedUrls, ['blob:draft-test-1', 'blob:draft-test-2']);
});
