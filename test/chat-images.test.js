import assert from 'node:assert/strict';
import test from 'node:test';
import { WebSocket } from 'ws';
import { createCityServer } from '../server/index.js';
import {
  CHAT_IMAGE_MAX_BYTES,
  CHAT_IMAGE_ROOM_MAX_BYTES,
  formatChatFileSize,
  isAllowedChatImageMime,
  isSafeChatAssetUrl,
  normalizeChatAttachmentMetadata,
} from '../shared/chat-attachments.js';
import { populateChatLine } from '../src/chat-format.js';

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

async function joinPeer(t, origin, name, roomId = 'main') {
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
  ws.send(JSON.stringify({ type: 'join', name }));
  const welcome = await take('welcome');
  return {
    ws,
    welcome,
    take,
    send(payload) {
      ws.send(JSON.stringify(payload));
    },
    close() {
      ws.close();
    },
  };
}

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
  const { origin } = await startServer(t);
  const alice = await joinPeer(t, origin, 'Alice');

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
  const bob = await joinPeer(t, origin, 'Bob');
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
  const { server, origin } = await startServer(t);
  const alice = await joinPeer(t, origin, 'Alice');
  const bob = await joinPeer(t, origin, 'Bob');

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
  const aliceMsg = await alice.take(
    (m) => m.type === 'chat' && m.attachment?.assetId === attachment.assetId,
  );
  const bobMsg = await bob.take(
    (m) => m.type === 'chat' && m.attachment?.assetId === attachment.assetId,
  );
  assert.equal(aliceMsg.text, '');
  assert.equal(bobMsg.attachment.url, attachment.url);

  // Newly joining peer receives attachment in room history
  const carol = await joinPeer(t, origin, 'Carol');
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
  const reuseErr = await alice.take((m) => m.type === 'chat_error');
  assert.equal(reuseErr.code, 'attachment_invalid');

  // Deleting message immediately purges binary from server memory -> 404
  alice.send({ type: 'chat_delete', messageId: aliceMsg.messageId });
  await bob.take((m) => m.type === 'chat_delete' && m.messageId === aliceMsg.messageId);
  assert.equal(server.getChatAssetMemoryBytes(), 0);

  const afterDeleteRes = await fetch(`${origin}${attachment.url}`, {
    headers: { 'X-Coco-Session-Token': bob.welcome.resumeToken },
  });
  assert.equal(afterDeleteRes.status, 404);
});

test('DM and nearby image attachments enforce audience authorization and chatPaused/block guardrails', async (t) => {
  const { origin } = await startServer(t);
  const roomId = 'dm-nearby-room';
  const alice = await joinPeer(t, origin, 'Alice', roomId);
  const bob = await joinPeer(t, origin, 'Bob', roomId);
  const carol = await joinPeer(t, origin, 'Carol', roomId);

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
  const bobDm = await bob.take(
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
  await carol.take((m) => m.type === 'teleport');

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
  await bob.take(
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
  await bob.take((m) => m.type === 'room_settings' && m.roomSettings?.chatPaused === true);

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
  const pausedErr = await bob.take((m) => m.type === 'chat_error');
  assert.equal(pausedErr.code, 'chat_paused');
});

test('per-room 16 MiB cap evicts oldest chat images FIFO and idle room dispose clears memory', async (t) => {
  const { server, origin } = await startServer(t, { roomIdleTtlMs: 80 });
  const roomId = 'fifo-test-room';

  // Use 3 peers so we stay within per-peer upload burst (3 each = 9 uploads of 2 MiB = 18 MiB)
  const peers = [
    await joinPeer(t, origin, 'Peer1', roomId),
    await joinPeer(t, origin, 'Peer2', roomId),
    await joinPeer(t, origin, 'Peer3', roomId),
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
