import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import {
  CHAT_IMAGE_MAX_BYTES,
  CHAT_IMAGE_ROOM_MAX_BYTES,
  formatChatFileSize,
  isAllowedChatImageMime,
  isSafeChatAssetUrl,
  normalizeChatAttachmentMetadata,
} from '../shared/chat-attachments.js';
import { populateChatLine } from '../src/chat-format.js';
import { createChatImageController } from '../src/chat-images.js';
import { createHudOverlayManager } from '../src/hud-controls.js';
import { VALID_JPEG_BYTES, VALID_PNG_BYTES, VALID_WEBP_BYTES } from './helpers/image-fixtures.js';
import { joinRoomClient, startRoomServer } from './helpers/room-ws-harness.js';

async function uploadImage(origin, roomId, sessionToken, body, extraHeaders = {}) {
  return fetch(`${origin}/api/rooms/${encodeURIComponent(roomId)}/chat-assets`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: origin,
      ...(sessionToken ? { 'X-Coco-Session-Token': sessionToken } : {}),
      ...extraHeaders,
    },
    body: JSON.stringify(body),
  });
}

test('shared chat-attachments helpers validate URLs, MIME types, metadata, and file sizes', () => {
  assert.equal(isAllowedChatImageMime('image/png'), true);
  assert.equal(isAllowedChatImageMime('image/jpeg'), true);
  assert.equal(isAllowedChatImageMime('image/webp'), true);
  assert.equal(isAllowedChatImageMime('image/svg+xml'), false);
  assert.equal(isAllowedChatImageMime('application/pdf'), false);

  assert.equal(isSafeChatAssetUrl('/api/rooms/main/chat-assets/abc-123'), true);
  assert.equal(isSafeChatAssetUrl('https://evil.example/img.png'), false);
  assert.equal(isSafeChatAssetUrl('/api/rooms/../etc/passwd'), false);

  const normalized = normalizeChatAttachmentMetadata({
    assetId: 'asset-1',
    url: '/api/rooms/main/chat-assets/asset-1',
    mimeType: 'image/png',
    width: 640.4,
    height: 360.6,
    alt: '  plaza\t\nlayout.png  ',
  });
  assert.deepEqual(normalized, {
    assetId: 'asset-1',
    url: '/api/rooms/main/chat-assets/asset-1',
    mimeType: 'image/png',
    width: 640,
    height: 361,
    alt: 'plaza layout.png',
  });
  assert.equal(
    normalizeChatAttachmentMetadata({
      assetId: 'asset-1',
      url: 'javascript:alert(1)',
      mimeType: 'image/png',
    }),
    null,
  );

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
  assert.equal(isSafeChatAssetUrl(pngBody.attachment.url), true);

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

test('chat asset upload validates omitted MIME, disallowed MIME, invalid base64, exact byte limit, and 4 MB JSON parser cap', async (t) => {
  const { origin } = await startRoomServer(t);
  const p1 = await joinRoomClient(t, origin, 'P1');
  const p2 = await joinRoomClient(t, origin, 'P2');

  // Oversized JSON body (> 4 MB) -> 413 image_too_large from JSON body parser middleware.
  const parserTooLargeRes = await fetch(`${origin}/api/rooms/main/chat-assets`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: origin,
      'X-Coco-Session-Token': p1.welcome.resumeToken,
    },
    body: `{"data":"${'a'.repeat(4 * 1024 * 1024 + 64)}"}`,
  });
  assert.equal(parserTooLargeRes.status, 413);
  assert.deepEqual(await parserTooLargeRes.json(), { error: 'image_too_large' });

  // Disallowed declared MIME -> 415 unsupported_media_type.
  const disallowedMimeRes = await uploadImage(origin, 'main', p1.welcome.resumeToken, {
    data: VALID_PNG_BYTES.toString('base64'),
    mimeType: 'image/svg+xml',
  });
  assert.equal(disallowedMimeRes.status, 415);
  assert.deepEqual(await disallowedMimeRes.json(), { error: 'unsupported_media_type' });

  // Empty data and zero-byte base64 -> 400 image_invalid.
  const emptyDataRes = await uploadImage(origin, 'main', p1.welcome.resumeToken, {
    data: '   ',
    mimeType: 'image/png',
  });
  assert.equal(emptyDataRes.status, 400);
  assert.deepEqual(await emptyDataRes.json(), { error: 'image_invalid' });

  const zeroBytesRes = await uploadImage(origin, 'main', p1.welcome.resumeToken, {
    data: '====',
    mimeType: 'image/png',
  });
  assert.equal(zeroBytesRes.status, 400);
  assert.deepEqual(await zeroBytesRes.json(), { error: 'image_invalid' });

  // Exact post-decode size check (CHAT_IMAGE_MAX_BYTES + 1 passes +16 pre-check slack, fails buffer.length > maxBytes) -> 413.
  const nearLimit = Buffer.concat([
    VALID_PNG_BYTES,
    Buffer.alloc(CHAT_IMAGE_MAX_BYTES + 1 - VALID_PNG_BYTES.length, 0x41),
  ]);
  const exactCapRes = await uploadImage(origin, 'main', p2.welcome.resumeToken, {
    data: nearLimit.toString('base64'),
    mimeType: 'image/png',
  });
  assert.equal(exactCapRes.status, 413);
  assert.deepEqual(await exactCapRes.json(), { error: 'image_too_large' });

  // Omitted mimeType falls back to magic-byte detection -> 201 image/png.
  const omittedMimeRes = await uploadImage(origin, 'main', p2.welcome.resumeToken, {
    data: VALID_PNG_BYTES.toString('base64'),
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
