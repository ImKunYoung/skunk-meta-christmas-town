import assert from 'node:assert/strict';
import test from 'node:test';
import { createJsonValidator } from '../server/json-validator.js';
import { CHAT_IMAGE_MAX_BYTES } from '../shared/chat-attachments.js';
import { joinRoomClient, startRoomServer } from './helpers/room-ws-harness.js';

function createLargeJsonBuffer(targetBytes) {
  const items = [];
  let approxBytes = 2;
  let index = 0;
  while (approxBytes < targetBytes) {
    const entry = {
      id: index,
      key: `entry_${index}`,
      values: [index, index + 1, index + 2],
      flag: index % 2 === 0,
    };
    const serialized = JSON.stringify(entry);
    if (approxBytes + serialized.length + 1 > targetBytes) break;
    items.push(entry);
    approxBytes += serialized.length + 1;
    index += 1;
  }
  return Buffer.from(JSON.stringify({ items }), 'utf8');
}

async function uploadAsset(origin, roomId, sessionToken, body) {
  return fetch(`${origin}/api/rooms/${encodeURIComponent(roomId)}/chat-assets`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: origin,
      ...(sessionToken ? { 'X-Coco-Session-Token': sessionToken } : {}),
    },
    body: JSON.stringify(body),
  });
}

test('createJsonValidator validates small JSON synchronously without spawning a worker', async (t) => {
  const validator = createJsonValidator({ syncThresholdBytes: 64 * 1024 });
  t.after(() => validator.close());

  const validBuf = Buffer.from(JSON.stringify({ ok: true, count: 42 }), 'utf8');
  const invalidBuf = Buffer.from('{"broken":', 'utf8');
  const badUtf8Buf = Buffer.from([0x7b, 0xff, 0xfe, 0x7d]);

  assert.deepEqual(await validator.validateJsonBuffer(validBuf), { ok: true });
  assert.deepEqual(await validator.validateJsonBuffer(invalidBuf), {
    ok: false,
    reason: 'invalid_json',
  });
  assert.deepEqual(await validator.validateJsonBuffer(badUtf8Buf), {
    ok: false,
    reason: 'invalid_json',
  });

  const stats = validator.getStats();
  assert.equal(stats.workerSpawnCount, 0);
  assert.equal(stats.workerActive, false);
});

test('createJsonValidator lazily spawns one worker for large JSON and preserves caller buffer', async (t) => {
  const validator = createJsonValidator({ syncThresholdBytes: 1024 });
  t.after(() => validator.close());

  const validLarge = createLargeJsonBuffer(80 * 1024);
  const originalCopy = Buffer.from(validLarge);
  const invalidLarge = Buffer.concat([
    validLarge.subarray(0, validLarge.length - 10),
    Buffer.from('{'),
  ]);
  const badUtf8Large = Buffer.concat([Buffer.alloc(2048, 0x20), Buffer.from([0xff, 0xfe])]);

  assert.deepEqual(await validator.validateJsonBuffer(validLarge), { ok: true });
  assert.deepEqual(validLarge, originalCopy, 'caller buffer must remain intact and non-detached');
  assert.deepEqual(await validator.validateJsonBuffer(invalidLarge), {
    ok: false,
    reason: 'invalid_json',
  });
  assert.deepEqual(await validator.validateJsonBuffer(badUtf8Large), {
    ok: false,
    reason: 'invalid_json',
  });

  const stats = validator.getStats();
  assert.equal(stats.workerSpawnCount, 1);
  assert.equal(stats.workerActive, true);
  assert.equal(stats.workerRestartCount, 0);
});

test('createJsonValidator enforces bounded queue backpressure', async (t) => {
  const slowWorkerCode = `
    import { parentPort } from 'node:worker_threads';
    parentPort.on('message', ({ id }) => {
      setTimeout(() => parentPort.postMessage({ id, valid: true }), 80);
    });
  `;
  const workerUrl = new URL(`data:text/javascript,${encodeURIComponent(slowWorkerCode)}`);
  const validator = createJsonValidator({
    syncThresholdBytes: 8,
    maxQueueSize: 1,
    timeoutMs: 2_000,
    workerUrl,
  });
  t.after(() => validator.close());

  const payload = Buffer.from(JSON.stringify({ payload: 'above-threshold' }), 'utf8');
  const p1 = validator.validateJsonBuffer(payload);
  const p2 = validator.validateJsonBuffer(payload);
  const p3 = validator.validateJsonBuffer(payload);

  const [r1, r2, r3] = await Promise.all([p1, p2, p3]);
  assert.deepEqual(r1, { ok: true });
  assert.deepEqual(r2, { ok: true });
  assert.deepEqual(r3, { ok: false, reason: 'queue_full' });
});

test('createJsonValidator recovers automatically from worker crash and continues queued jobs', async (t) => {
  const crashingWorkerCode = `
    import { parentPort } from 'node:worker_threads';
    const decoder = new TextDecoder('utf-8', { fatal: true });
    parentPort.on('message', ({ id, bytes }) => {
      const text = decoder.decode(bytes);
      if (text.includes('CRASH_ME')) {
        process.exit(1);
      }
      let valid = false;
      try {
        JSON.parse(text);
        valid = true;
      } catch {
        valid = false;
      }
      parentPort.postMessage({ id, valid });
    });
  `;
  const workerUrl = new URL(`data:text/javascript,${encodeURIComponent(crashingWorkerCode)}`);
  const validator = createJsonValidator({
    syncThresholdBytes: 8,
    maxQueueSize: 4,
    timeoutMs: 2_000,
    workerUrl,
  });
  t.after(() => validator.close());

  const crashPayload = Buffer.from(JSON.stringify({ trigger: 'CRASH_ME_NOW' }), 'utf8');
  const okPayload = Buffer.from(JSON.stringify({ healthy: 'after-crash-payload' }), 'utf8');

  const [crashResult, queuedOkResult] = await Promise.all([
    validator.validateJsonBuffer(crashPayload),
    validator.validateJsonBuffer(okPayload),
  ]);

  assert.equal(crashResult.ok, false);
  assert.ok(crashResult.reason === 'worker_exit' || crashResult.reason === 'worker_error');
  assert.deepEqual(queuedOkResult, { ok: true });

  const afterRecovery = await validator.validateJsonBuffer(okPayload);
  assert.deepEqual(afterRecovery, { ok: true });

  const stats = validator.getStats();
  assert.ok(
    stats.workerSpawnCount >= 2,
    `expected worker restart, spawns=${stats.workerSpawnCount}`,
  );
  assert.ok(
    stats.workerRestartCount >= 1,
    `expected restart count >= 1, got ${stats.workerRestartCount}`,
  );
});

test('createJsonValidator times out hung worker, restarts it, and terminates cleanly on close()', async () => {
  const hangOnceWorkerCode = `
    import { parentPort } from 'node:worker_threads';
    const decoder = new TextDecoder('utf-8', { fatal: true });
    parentPort.on('message', ({ id, bytes }) => {
      const text = decoder.decode(bytes);
      if (text.includes('HANG_ME')) {
        return;
      }
      parentPort.postMessage({ id, valid: true });
    });
  `;
  const workerUrl = new URL(`data:text/javascript,${encodeURIComponent(hangOnceWorkerCode)}`);
  const validator = createJsonValidator({
    syncThresholdBytes: 8,
    maxQueueSize: 2,
    timeoutMs: 80,
    workerUrl,
  });

  const hangPayload = Buffer.from(JSON.stringify({ trigger: 'HANG_ME_NOW' }), 'utf8');
  const okPayload = Buffer.from(JSON.stringify({ ok: 'post-timeout-payload' }), 'utf8');

  const [timeoutRes, nextRes] = await Promise.all([
    validator.validateJsonBuffer(hangPayload),
    validator.validateJsonBuffer(okPayload),
  ]);
  assert.deepEqual(timeoutRes, { ok: false, reason: 'timeout' });
  assert.deepEqual(nextRes, { ok: true });

  await validator.close();
  const stats = validator.getStats();
  assert.equal(stats.closed, true);
  assert.equal(stats.workerActive, false);
  assert.deepEqual(await validator.validateJsonBuffer(okPayload), {
    ok: false,
    reason: 'closed',
  });
});

test('POST /api/rooms/:roomId/chat-assets handles large valid/invalid JSON via worker and preserves headers', async (t) => {
  const { server, origin } = await startRoomServer(t, {
    maxConnectionsPerIp: 10,
    deckUploadIpRateBurst: 20,
  });
  const peer = await joinRoomClient(t, origin, 'Clara');

  const largeJson = createLargeJsonBuffer(1_500_000);
  assert.ok(largeJson.length > 64 * 1024 && largeJson.length <= CHAT_IMAGE_MAX_BYTES);

  const validRes = await uploadAsset(origin, 'main', peer.welcome.resumeToken, {
    data: largeJson.toString('base64'),
    mimeType: 'application/json',
    filename: 'large-export.json',
  });
  assert.equal(validRes.status, 201);
  const validBody = await validRes.json();
  assert.equal(validBody.attachment.mimeType, 'application/json');
  assert.equal(validBody.attachment.bytes, largeJson.length);

  const downloadRes = await fetch(`${origin}${validBody.attachment.url}`, {
    headers: { 'X-Coco-Session-Token': peer.welcome.resumeToken },
  });
  assert.equal(downloadRes.status, 200);
  assert.equal(downloadRes.headers.get('content-type'), 'application/json');
  assert.equal(downloadRes.headers.get('x-content-type-options'), 'nosniff');
  assert.match(
    downloadRes.headers.get('content-disposition') ?? '',
    /^attachment; filename="large-export\.json"/,
  );
  assert.deepEqual(Buffer.from(await downloadRes.arrayBuffer()), largeJson);

  const invalidLargeJson = Buffer.concat([
    largeJson.subarray(0, 120 * 1024),
    Buffer.from('{"unterminated": [1, 2'),
  ]);
  const invalidRes = await uploadAsset(origin, 'main', peer.welcome.resumeToken, {
    data: invalidLargeJson.toString('base64'),
    mimeType: 'application/json',
    filename: 'broken-large.json',
  });
  assert.equal(invalidRes.status, 415);
  assert.equal((await invalidRes.json()).error, 'unsupported_media_type');

  await peer.close();
  await server.stop();
});

test('POST /api/rooms/:roomId/chat-assets returns 503 validation_busy on queue overflow and re-checks session after async validation', async (t) => {
  let releaseFirst;
  let firstStartedResolve;
  const firstStarted = new Promise((resolve) => {
    firstStartedResolve = resolve;
  });
  let inFlight = 0;

  const controlledValidator = {
    validateJsonBuffer() {
      inFlight += 1;
      if (inFlight === 1) {
        firstStartedResolve();
        return new Promise((resolve) => {
          releaseFirst = () => resolve({ ok: true });
        });
      }
      return Promise.resolve({ ok: false, reason: 'queue_full' });
    },
    close() {
      return Promise.resolve();
    },
  };

  const { server, origin } = await startRoomServer(t, {
    maxConnectionsPerIp: 10,
    deckUploadIpRateBurst: 20,
    jsonValidator: controlledValidator,
  });
  const peer1 = await joinRoomClient(t, origin, 'Miguel');
  const peer2 = await joinRoomClient(t, origin, 'Rosa');

  const payload = Buffer.from(JSON.stringify({ ok: true }), 'utf8').toString('base64');

  // Start peer1's upload; it pauses inside controlledValidator.
  const upload1Promise = uploadAsset(origin, 'main', peer1.welcome.resumeToken, {
    data: payload,
    mimeType: 'application/json',
    filename: 'first.json',
  });
  await firstStarted;

  // Concurrent upload from peer2 hits queue_full backpressure -> 503 validation_busy.
  const upload2Res = await uploadAsset(origin, 'main', peer2.welcome.resumeToken, {
    data: payload,
    mimeType: 'application/json',
    filename: 'second.json',
  });
  assert.equal(upload2Res.status, 503);
  assert.equal((await upload2Res.json()).error, 'validation_busy');

  // Disconnect peer1 with explicit leave while validation is still pending.
  await peer1.close(true);
  releaseFirst();

  const upload1Res = await upload1Promise;
  assert.equal(upload1Res.status, 401);
  assert.equal((await upload1Res.json()).error, 'unauthorized');
  assert.equal(server.getChatAssetMemoryBytes(), 0, 'abandoned upload must not store asset bytes');

  await peer2.close(true);
});
