import assert from 'node:assert/strict';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { DEFAULT_MAX_BINARY_ASSET_MEMORY_BYTES } from '../server/room.js';
import { spots } from '../shared/navigation.js';
import { DEFAULT_ROOM_ID } from '../shared/rooms.js';
import { VALID_PNG_BYTES } from './helpers/image-fixtures.js';
import { joinRoomClient, startRoomServer, teleportToSpot } from './helpers/room-ws-harness.js';

const CONSEJO = spots.find((s) => s.id === 'meeting-consejo');
const MIRADOR = spots.find((s) => s.id === 'meeting-mirador');
const OUTSIDE_SPOT = spots.find((s) => s.kind !== 'meeting');

function makePaddedPng(targetBytes) {
  const size = Math.max(VALID_PNG_BYTES.length, targetBytes);
  const buf = Buffer.alloc(size, 0x42);
  VALID_PNG_BYTES.copy(buf, 0);
  return buf;
}

async function uploadChatPng(origin, roomId, token, bytes, filename = 'img.png') {
  const form = new FormData();
  form.append('file', new Blob([bytes], { type: 'image/png' }), filename);
  return fetch(`${origin}/api/rooms/${roomId}/chat-assets`, {
    method: 'POST',
    headers: {
      origin,
      'x-coco-session-token': token,
    },
    body: form,
  });
}

async function uploadWhiteboardPng(origin, roomId, spotId, token, bytes, filename = 'board.png') {
  const form = new FormData();
  form.append('file', new Blob([bytes], { type: 'image/png' }), filename);
  return fetch(`${origin}/api/rooms/${roomId}/meeting-spots/${spotId}/whiteboard/assets`, {
    method: 'POST',
    headers: {
      origin,
      'x-coco-session-token': token,
    },
    body: form,
  });
}

async function uploadImageDeck(origin, roomId, spotId, token, slideBuffers, title = 'Deck') {
  const form = new FormData();
  form.append(
    'manifest',
    JSON.stringify({
      title,
      slides: slideBuffers.map((_, i) => ({
        kind: 'image',
        title: `Slide ${i + 1}`,
        mimeType: 'image/png',
      })),
    }),
  );
  for (let i = 0; i < slideBuffers.length; i += 1) {
    form.append('slides', new Blob([slideBuffers[i]], { type: 'image/png' }), `slide-${i + 1}.png`);
  }
  return fetch(`${origin}/api/rooms/${roomId}/meeting-spots/${spotId}/deck`, {
    method: 'POST',
    headers: {
      origin,
      'x-coco-session-token': token,
    },
    body: form,
  });
}

async function attachChatAsset(client, assetId, text = 'hello') {
  client.send({
    type: 'chat',
    text,
    attachment: { assetId },
  });
  return client.nextPacket(
    (packet) => packet.type === 'chat' && packet.attachment?.assetId === assetId,
  );
}

async function attachWhiteboardImage(client, spotId, asset) {
  client.send({
    type: 'meeting_whiteboard',
    action: 'item_add',
    spotId,
    item: {
      type: 'image',
      x: 0.2,
      y: 0.2,
      w: 0.3,
      h: 0.3,
      assetUrl: asset.assetUrl,
      naturalWidth: asset.naturalWidth ?? 1,
      naturalHeight: asset.naturalHeight ?? 1,
      alt: 'img',
    },
  });
  return client.nextPacket(
    (packet) =>
      packet.type === 'meeting_whiteboard' &&
      packet.action === 'item_add' &&
      packet.spotId === spotId,
  );
}

async function fetchAsset(origin, path, token) {
  return fetch(`${origin}${path}`, {
    headers: {
      origin,
      'x-coco-session-token': token,
    },
  });
}

test('DEFAULT_MAX_BINARY_ASSET_MEMORY_BYTES defaults to 96 MiB and does not scale with maxRooms', async (t) => {
  assert.equal(DEFAULT_MAX_BINARY_ASSET_MEMORY_BYTES, 96 * 1024 * 1024);

  const cap = 4096;
  const { server, origin } = await startRoomServer(t, {
    maxRooms: 16,
    maxBinaryAssetMemoryBytes: cap,
    maxConnectionsPerIp: 40,
    maxPlayersPerIp: 40,
    deckUploadIpRateBurst: 100,
    teleportIntervalMs: 0,
  });

  const client1 = await joinRoomClient(t, origin, 'R1', { roomId: 'cap-r1' });
  const client2 = await joinRoomClient(t, origin, 'R2', { roomId: 'cap-r2' });
  await teleportToSpot(client1, CONSEJO.id);
  await teleportToSpot(client2, CONSEJO.id);

  const chunk = makePaddedPng(3000);
  const deck1 = await uploadImageDeck(
    origin,
    'cap-r1',
    CONSEJO.id,
    client1.welcome.resumeToken,
    [chunk],
    'D1',
  );
  assert.equal(deck1.status, 200);
  assert.equal(server.getBinaryAssetMemoryBytes(), 3000);

  // Second 3000-byte deck on an active spot in another room exceeds 4096 cap -> 507
  const deck2 = await uploadImageDeck(
    origin,
    'cap-r2',
    CONSEJO.id,
    client2.welcome.resumeToken,
    [chunk],
    'D2',
  );
  assert.equal(deck2.status, 507);
  assert.deepEqual(await deck2.json(), { error: 'deck_storage_full' });
  assert.equal(server.getBinaryAssetMemoryBytes(), 3000);
});

test('8-room upload stress test enforces global binary asset budget across chat, whiteboard, and deck uploads', async (t) => {
  const globalCap = 8 * 1024 * 1024; // 8 MiB cap across 8 rooms
  const { server, origin } = await startRoomServer(t, {
    maxRooms: 8,
    maxBinaryAssetMemoryBytes: globalCap,
    maxConnectionsPerIp: 48,
    maxPlayersPerIp: 48,
    deckUploadIpRateBurst: 500,
    deckUploadIpRateIntervalMs: 1,
    teleportIntervalMs: 0,
  });

  const roomIds = [
    DEFAULT_ROOM_ID,
    'stress-2',
    'stress-3',
    'stress-4',
    'stress-5',
    'stress-6',
    'stress-7',
    'stress-8',
  ];
  const clients = [];
  for (let i = 0; i < roomIds.length; i += 1) {
    const client = await joinRoomClient(t, origin, `User${i + 1}`, { roomId: roomIds[i] });
    clients.push({ roomId: roomIds[i], client, token: client.welcome.resumeToken });
  }

  const chatBuf = makePaddedPng(512 * 1024); // 512 KiB
  const boardBuf = makePaddedPng(512 * 1024); // 512 KiB
  const deckBuf = makePaddedPng(768 * 1024); // 768 KiB

  let peakRetainedBytes = 0;
  let peakRssBytes = process.memoryUsage().rss;
  let peakArrayBuffersBytes = process.memoryUsage().arrayBuffers;

  const assertBudgetInvariant = () => {
    const total = server.getBinaryAssetMemoryBytes();
    const sum =
      server.getMeetingDeckMemoryBytes() +
      server.getMeetingWhiteboardAssetMemoryBytes() +
      server.getChatAssetMemoryBytes();
    assert.equal(total, sum, 'getBinaryAssetMemoryBytes must equal sum of per-category counters');
    assert.ok(
      total <= globalCap,
      `Retained binary bytes (${total}) exceeded global cap (${globalCap})`,
    );
    if (total > peakRetainedBytes) peakRetainedBytes = total;
    const mem = process.memoryUsage();
    if (mem.rss > peakRssBytes) peakRssBytes = mem.rss;
    if (mem.arrayBuffers > peakArrayBuffersBytes) peakArrayBuffersBytes = mem.arrayBuffers;
  };

  for (let i = 0; i < clients.length; i += 1) {
    const { roomId, client, token } = clients[i];

    // Upload 2 chat images (1 MiB) and attach the first
    const chatRes1 = await uploadChatPng(origin, roomId, token, chatBuf, `c1-${i}.png`);
    assert.equal(chatRes1.status, 201);
    const chatJson1 = await chatRes1.json();
    await attachChatAsset(client, chatJson1.attachment.assetId, `room ${roomId} img`);
    assertBudgetInvariant();

    const chatRes2 = await uploadChatPng(origin, roomId, token, chatBuf, `c2-${i}.png`);
    assert.equal(chatRes2.status, 201);
    assertBudgetInvariant();

    // Move to meeting spot, upload whiteboard image + slide deck, then leave spot so it becomes inactive
    await teleportToSpot(client, CONSEJO.id);
    const wbRes = await uploadWhiteboardPng(origin, roomId, CONSEJO.id, token, boardBuf);
    assert.equal(wbRes.status, 201);
    const wbJson = await wbRes.json();
    await attachWhiteboardImage(client, CONSEJO.id, wbJson.asset);
    assertBudgetInvariant();

    const deckRes = await uploadImageDeck(
      origin,
      roomId,
      CONSEJO.id,
      token,
      [deckBuf],
      `Deck ${i + 1}`,
    );
    assert.equal(deckRes.status, 200);
    assertBudgetInvariant();

    await teleportToSpot(client, OUTSIDE_SPOT.id);
  }

  assert.ok(peakRetainedBytes > 0, 'stress test should retain assets');
  assert.ok(peakRetainedBytes <= globalCap, 'peak retained bytes must stay within global cap');
  assert.ok(peakRssBytes < 512 * 1024 * 1024, 'RSS should stay well bounded');
  assert.ok(peakArrayBuffersBytes >= 0);
});

test('cross-room reclamation follows deterministic tier order (idle rooms -> unattached -> LRU chat/unreferenced whiteboard -> inactive spots) and refreshes LRU on fetch', async (t) => {
  const unit = 1000;
  const globalCap = 6 * unit; // 6000 bytes
  const { server, origin } = await startRoomServer(t, {
    maxRooms: 8,
    maxBinaryAssetMemoryBytes: globalCap,
    maxConnectionsPerIp: 32,
    maxPlayersPerIp: 32,
    deckUploadIpRateBurst: 200,
    roomIdleTtlMs: 30_000,
    resumeTtlMs: 50,
    teleportIntervalMs: 0,
  });

  const payload = makePaddedPng(unit);

  // Room 1 (will become idle): 1 attached chat image (1000 B)
  const r1 = await joinRoomClient(t, origin, 'IdleUser', { roomId: 'tier-idle' });
  const r1Chat = await (
    await uploadChatPng(origin, 'tier-idle', r1.welcome.resumeToken, payload)
  ).json();
  await attachChatAsset(r1, r1Chat.attachment.assetId, 'idle room img');
  await r1.close();
  await delay(80); // let resume session expire so tier-idle is completely idle

  // Room 2 (active): 1 unattached chat upload (1000 B)
  const r2 = await joinRoomClient(t, origin, 'UnattachedUser', { roomId: 'tier-unattached' });
  const r2Unattached = await (
    await uploadChatPng(origin, 'tier-unattached', r2.welcome.resumeToken, payload)
  ).json();

  // Room 3 (active): 2 attached chat images A and B (2000 B).
  // Fetch A after B is uploaded so A has a newer lastAccessedAt/accessSeq than B.
  const r3 = await joinRoomClient(t, origin, 'ChatUserA', { roomId: 'tier-chat' });
  const r3b = await joinRoomClient(t, origin, 'ChatUserB', { roomId: 'tier-chat' });
  const r3ChatA = await (
    await uploadChatPng(origin, 'tier-chat', r3.welcome.resumeToken, payload, 'a.png')
  ).json();
  await attachChatAsset(r3, r3ChatA.attachment.assetId, 'msg A');
  await delay(5);
  const r3ChatB = await (
    await uploadChatPng(origin, 'tier-chat', r3b.welcome.resumeToken, payload, 'b.png')
  ).json();
  await attachChatAsset(r3b, r3ChatB.attachment.assetId, 'msg B');
  await delay(5);
  // Touch A via GET /chat-assets/:id so B is now the least-recently-used chat attachment!
  const fetchA = await fetchAsset(origin, r3ChatA.attachment.url, r3.welcome.resumeToken);
  assert.equal(fetchA.status, 200);

  // Room 4 (active): inactive meeting spot holding a slide deck (1000 B) + referenced whiteboard image (1000 B)
  const r4 = await joinRoomClient(t, origin, 'SpotUser', { roomId: 'tier-inactive-spot' });
  await teleportToSpot(r4, CONSEJO.id);
  const r4DeckRes = await uploadImageDeck(
    origin,
    'tier-inactive-spot',
    CONSEJO.id,
    r4.welcome.resumeToken,
    [payload],
    'Inactive Deck',
  );
  assert.equal(r4DeckRes.status, 200);
  const r4DeckJson = await r4DeckRes.json();
  const r4DeckAssetUrl = r4DeckJson.deck.slides[0].url;

  const r4WbRes = await uploadWhiteboardPng(
    origin,
    'tier-inactive-spot',
    CONSEJO.id,
    r4.welcome.resumeToken,
    payload,
  );
  assert.equal(r4WbRes.status, 201);
  const r4WbJson = await r4WbRes.json();
  await attachWhiteboardImage(r4, CONSEJO.id, r4WbJson.asset);
  // Move r4 out of CONSEJO so CONSEJO becomes inactive
  await teleportToSpot(r4, OUTSIDE_SPOT.id);

  // Total is now exactly 6000 B (at globalCap)
  assert.equal(server.getBinaryAssetMemoryBytes(), 6 * unit);

  // Room 5 uploads 1000 B -> must evict Tier 1 (idle room) first!
  const r5 = await joinRoomClient(t, origin, 'Uploader', { roomId: 'tier-uploader' });
  await teleportToSpot(r5, CONSEJO.id);
  const u1 = await uploadImageDeck(
    origin,
    'tier-uploader',
    CONSEJO.id,
    r5.welcome.resumeToken,
    [payload],
    'U1',
  );
  assert.equal(u1.status, 200);
  assert.equal(server.getBinaryAssetMemoryBytes(), 6 * unit);
  // Tier 2 (r2Unattached), Tier 3 (A, B), and Tier 4 (r4Deck, r4Wb) must all still exist!
  assert.equal(
    (await fetchAsset(origin, r2Unattached.attachment.url, r2.welcome.resumeToken)).status,
    200,
  );
  assert.equal(
    (await fetchAsset(origin, r3ChatB.attachment.url, r3.welcome.resumeToken)).status,
    200,
  );
  assert.equal((await fetchAsset(origin, r4DeckAssetUrl, r4.welcome.resumeToken)).status, 200);
  assert.equal(
    (await fetchAsset(origin, r4WbJson.asset.assetUrl, r4.welcome.resumeToken)).status,
    200,
  );

  // Re-touch A so B is again strictly older than A (we just fetched B above)
  await delay(5);
  assert.equal(
    (await fetchAsset(origin, r3ChatA.attachment.url, r3.welcome.resumeToken)).status,
    200,
  );

  // Room 5 uploads another 1000 B (whiteboard image on active spot) -> must evict Tier 2 (unattached upload)!
  const u2 = await uploadWhiteboardPng(
    origin,
    'tier-uploader',
    CONSEJO.id,
    r5.welcome.resumeToken,
    payload,
  );
  assert.equal(u2.status, 201);
  await attachWhiteboardImage(r5, CONSEJO.id, (await u2.json()).asset);
  assert.equal(server.getBinaryAssetMemoryBytes(), 6 * unit);
  assert.equal(
    (await fetchAsset(origin, r2Unattached.attachment.url, r2.welcome.resumeToken)).status,
    404,
  );
  // Tier 3 (A, B) and Tier 4 (r4Deck, r4Wb) still intact!
  assert.equal(
    (await fetchAsset(origin, r3ChatA.attachment.url, r3.welcome.resumeToken)).status,
    200,
  );
  assert.equal((await fetchAsset(origin, r4DeckAssetUrl, r4.welcome.resumeToken)).status, 200);

  // Room 5 uploads another 1000 B (attached whiteboard image) -> must evict Tier 3 LRU (B, NOT A)!
  const u3 = await uploadWhiteboardPng(
    origin,
    'tier-uploader',
    CONSEJO.id,
    r5.welcome.resumeToken,
    payload,
  );
  assert.equal(u3.status, 201);
  await attachWhiteboardImage(r5, CONSEJO.id, (await u3.json()).asset);
  assert.equal(server.getBinaryAssetMemoryBytes(), 6 * unit);
  assert.equal(
    (await fetchAsset(origin, r3ChatB.attachment.url, r3.welcome.resumeToken)).status,
    404,
  );
  assert.equal(
    (await fetchAsset(origin, r3ChatA.attachment.url, r3.welcome.resumeToken)).status,
    200,
  );

  // Verify no dangling chat attachment metadata remains for evicted message B when a late joiner joins Room 3
  const r3Late = await joinRoomClient(t, origin, 'LateJoiner', { roomId: 'tier-chat' });
  const msgB = r3Late.welcome.history.find((entry) => entry.text === 'msg B');
  const msgA = r3Late.welcome.history.find((entry) => entry.text === 'msg A');
  assert.ok(msgB, 'msg B text should remain in chat history');
  assert.equal(
    msgB.attachment,
    undefined,
    'evicted chat asset must not leave dangling attachment metadata',
  );
  assert.equal(
    msgA?.attachment?.assetId,
    r3ChatA.attachment.assetId,
    'non-evicted attachment A remains intact',
  );

  // Room 5 uploads 2000 B -> evicts remaining Tier 3 (A) AND oldest Tier 4 (r4Deck)
  // First touch r4Wb so r4Deck is older than r4Wb
  await delay(5);
  assert.equal(
    (await fetchAsset(origin, r4WbJson.asset.assetUrl, r4.welcome.resumeToken)).status,
    200,
  );
  const r5b = await joinRoomClient(t, origin, 'UploaderB', { roomId: 'tier-uploader' });
  await teleportToSpot(r5b, CONSEJO.id);
  const u4 = await uploadWhiteboardPng(
    origin,
    'tier-uploader',
    CONSEJO.id,
    r5b.welcome.resumeToken,
    makePaddedPng(2 * unit),
  );
  assert.equal(u4.status, 201);
  await attachWhiteboardImage(r5b, CONSEJO.id, (await u4.json()).asset);
  assert.equal(server.getBinaryAssetMemoryBytes(), 6 * unit);
  assert.equal(
    (await fetchAsset(origin, r3ChatA.attachment.url, r3.welcome.resumeToken)).status,
    404,
  );
  assert.equal((await fetchAsset(origin, r4DeckAssetUrl, r4.welcome.resumeToken)).status, 404);
  assert.equal(
    (await fetchAsset(origin, r4WbJson.asset.assetUrl, r4.welcome.resumeToken)).status,
    200,
  );
});

test('DEFAULT_ROOM_ID purges all retained binary assets after idle timeout while remaining joinable', async (t) => {
  const { server, origin } = await startRoomServer(t, {
    resumeTtlMs: 50,
    roomIdleTtlMs: 80,
    deckUploadIpRateBurst: 50,
    teleportIntervalMs: 0,
  });

  const client = await joinRoomClient(t, origin, 'DefaultUser', { roomId: DEFAULT_ROOM_ID });
  const token = client.welcome.resumeToken;
  const buf = makePaddedPng(4096);

  // Fill DEFAULT_ROOM_ID with chat, whiteboard, and deck binary assets
  const chatRes = await uploadChatPng(origin, DEFAULT_ROOM_ID, token, buf, 'default-chat.png');
  assert.equal(chatRes.status, 201);
  const chatJson = await chatRes.json();
  await attachChatAsset(client, chatJson.attachment.assetId, 'default room attachment');

  await teleportToSpot(client, CONSEJO.id);
  const wbRes = await uploadWhiteboardPng(origin, DEFAULT_ROOM_ID, CONSEJO.id, token, buf);
  assert.equal(wbRes.status, 201);
  const wbJson = await wbRes.json();
  await attachWhiteboardImage(client, CONSEJO.id, wbJson.asset);

  const deckRes = await uploadImageDeck(
    origin,
    DEFAULT_ROOM_ID,
    CONSEJO.id,
    token,
    [buf],
    'Main Deck',
  );
  assert.equal(deckRes.status, 200);

  assert.equal(server.getChatAssetMemoryBytes(), 4096);
  assert.equal(server.getMeetingWhiteboardAssetMemoryBytes(), 4096);
  assert.equal(server.getMeetingDeckMemoryBytes(), 4096);
  assert.equal(server.getBinaryAssetMemoryBytes(), 3 * 4096);

  // Disconnect all peers and wait for resumeTtlMs + roomIdleTtlMs
  await client.close();
  await delay(220);

  assert.equal(server.getChatAssetMemoryBytes(), 0);
  assert.equal(server.getMeetingWhiteboardAssetMemoryBytes(), 0);
  assert.equal(server.getMeetingDeckMemoryBytes(), 0);
  assert.equal(server.getBinaryAssetMemoryBytes(), 0);

  // Verify DEFAULT_ROOM_ID remains registered and joinable with clean chat metadata
  const newcomer = await joinRoomClient(t, origin, 'Newcomer', { roomId: DEFAULT_ROOM_ID });
  assert.equal(newcomer.welcome.roomId, DEFAULT_ROOM_ID);
  const oldMsg = newcomer.welcome.history.find((entry) => entry.text === 'default room attachment');
  if (oldMsg) {
    assert.equal(
      oldMsg.attachment,
      undefined,
      'purged default room chat message must not retain dangling attachment metadata',
    );
  }
});

test('when all rooms hold protected active-spot assets at global cap, new uploads return HTTP 507 without growing memory', async (t) => {
  const unit = 2000;
  const globalCap = 4 * unit; // 8000 bytes
  const { server, origin } = await startRoomServer(t, {
    maxRooms: 8,
    maxBinaryAssetMemoryBytes: globalCap,
    maxConnectionsPerIp: 24,
    maxPlayersPerIp: 24,
    deckUploadIpRateBurst: 100,
    teleportIntervalMs: 0,
  });

  const buf = makePaddedPng(unit);

  // Room 1: active CONSEJO with deck (2000 B) + referenced whiteboard image (2000 B)
  const r1 = await joinRoomClient(t, origin, 'Host1', { roomId: 'prot-1' });
  await teleportToSpot(r1, CONSEJO.id);
  const r1Deck = await uploadImageDeck(
    origin,
    'prot-1',
    CONSEJO.id,
    r1.welcome.resumeToken,
    [buf],
    'Prot Deck 1',
  );
  assert.equal(r1Deck.status, 200);
  const r1DeckUrl = (await r1Deck.json()).deck.slides[0].url;

  const r1Wb = await uploadWhiteboardPng(origin, 'prot-1', CONSEJO.id, r1.welcome.resumeToken, buf);
  assert.equal(r1Wb.status, 201);
  const r1WbJson = await r1Wb.json();
  await attachWhiteboardImage(r1, CONSEJO.id, r1WbJson.asset);

  // Room 2: active MIRADOR with deck (2000 B) + referenced whiteboard image (2000 B)
  const r2 = await joinRoomClient(t, origin, 'Host2', { roomId: 'prot-2' });
  await teleportToSpot(r2, MIRADOR.id);
  const r2Deck = await uploadImageDeck(
    origin,
    'prot-2',
    MIRADOR.id,
    r2.welcome.resumeToken,
    [buf],
    'Prot Deck 2',
  );
  assert.equal(r2Deck.status, 200);
  const r2DeckUrl = (await r2Deck.json()).deck.slides[0].url;

  const r2Wb = await uploadWhiteboardPng(origin, 'prot-2', MIRADOR.id, r2.welcome.resumeToken, buf);
  assert.equal(r2Wb.status, 201);
  const r2WbJson = await r2Wb.json();
  await attachWhiteboardImage(r2, MIRADOR.id, r2WbJson.asset);

  assert.equal(server.getBinaryAssetMemoryBytes(), globalCap);

  // Room 3 tries chat, whiteboard, and deck uploads -> all must return 507 without growing memory
  const r3 = await joinRoomClient(t, origin, 'Host3', { roomId: 'prot-3' });
  await teleportToSpot(r3, CONSEJO.id);

  const chat507 = await uploadChatPng(origin, 'prot-3', r3.welcome.resumeToken, buf);
  assert.equal(chat507.status, 507);
  assert.deepEqual(await chat507.json(), { error: 'chat_storage_full' });
  assert.equal(server.getBinaryAssetMemoryBytes(), globalCap);

  const wb507 = await uploadWhiteboardPng(
    origin,
    'prot-3',
    CONSEJO.id,
    r3.welcome.resumeToken,
    buf,
  );
  assert.equal(wb507.status, 507);
  assert.deepEqual(await wb507.json(), { error: 'whiteboard_storage_full' });
  assert.equal(server.getBinaryAssetMemoryBytes(), globalCap);

  const deck507 = await uploadImageDeck(
    origin,
    'prot-3',
    CONSEJO.id,
    r3.welcome.resumeToken,
    [buf],
    'Overflow Deck',
  );
  assert.equal(deck507.status, 507);
  assert.deepEqual(await deck507.json(), { error: 'deck_storage_full' });
  assert.equal(server.getBinaryAssetMemoryBytes(), globalCap);

  // All 4 protected assets must remain intact and fetchable
  assert.equal((await fetchAsset(origin, r1DeckUrl, r1.welcome.resumeToken)).status, 200);
  assert.equal(
    (await fetchAsset(origin, r1WbJson.asset.assetUrl, r1.welcome.resumeToken)).status,
    200,
  );
  assert.equal((await fetchAsset(origin, r2DeckUrl, r2.welcome.resumeToken)).status, 200);
  assert.equal(
    (await fetchAsset(origin, r2WbJson.asset.assetUrl, r2.welcome.resumeToken)).status,
    200,
  );

  // Replacing Room 1's existing 2000 B deck with a new 2000 B deck stays within globalCap and succeeds!
  const replaceDeck = await uploadImageDeck(
    origin,
    'prot-1',
    CONSEJO.id,
    r1.welcome.resumeToken,
    [buf],
    'Replaced Deck 1',
  );
  assert.equal(replaceDeck.status, 200);
  assert.equal(server.getBinaryAssetMemoryBytes(), globalCap);
});
