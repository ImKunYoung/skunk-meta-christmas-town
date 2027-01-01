import assert from 'node:assert/strict';
import { monitorEventLoopDelay, performance } from 'node:perf_hooks';
import { test } from 'node:test';
import { createJsonValidator } from '../../server/json-validator.js';
import { CHAT_IMAGE_MAX_BYTES } from '../../shared/chat-attachments.js';
import { joinRoomClient, startRoomServer } from '../helpers/room-ws-harness.js';

function buildDenseJsonPayload(targetBytes = Math.floor(CHAT_IMAGE_MAX_BYTES * 0.96)) {
  const rows = [];
  let bytes = 2;
  let i = 0;
  while (bytes < targetBytes) {
    const row = {
      id: i,
      a: i * 3,
      b: `v${i}`,
      c: [1, 2, 3, i % 7],
      d: { x: i, y: -i, ok: (i & 1) === 0 },
    };
    const chunk = JSON.stringify(row);
    if (bytes + chunk.length + 1 > targetBytes) break;
    rows.push(row);
    bytes += chunk.length + 1;
    i += 1;
  }
  const buf = Buffer.from(JSON.stringify(rows), 'utf8');
  assert.ok(buf.length > 1.8 * 1024 * 1024 && buf.length <= CHAT_IMAGE_MAX_BYTES);
  return buf;
}

function uploadPrebuiltJsonAsset(origin, sessionToken, serializedBody) {
  return fetch(`${origin}/api/rooms/main/chat-assets`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: origin,
      'X-Coco-Session-Token': sessionToken,
    },
    body: serializedBody,
  });
}

async function measureEventLoopWindow(fn) {
  const loopDelay = monitorEventLoopDelay({ resolution: 1 });
  loopDelay.enable();
  let lastTick = performance.now();
  let maxTimerGapMs = 0;
  const tickTimer = setInterval(() => {
    const now = performance.now();
    const gap = now - lastTick;
    if (gap > maxTimerGapMs) maxTimerGapMs = gap;
    lastTick = now;
  }, 40);
  try {
    const result = await fn();
    return {
      result,
      maxEventLoopDelayMs: loopDelay.max / 1e6,
      maxTimerGapMs,
    };
  } finally {
    clearInterval(tickTimer);
    loopDelay.disable();
  }
}

test('worker JSON validator isolates 2 MiB dense JSON parse delay and V8 heap from main thread', async (t) => {
  const validator = createJsonValidator();
  t.after(() => validator.close());

  const payload = buildDenseJsonPayload();
  const warmup = await validator.validateJsonBuffer(payload);
  assert.deepEqual(warmup, { ok: true });

  const heapBefore = process.memoryUsage().heapUsed;
  const single = await measureEventLoopWindow(() => validator.validateJsonBuffer(payload));
  const heapDeltaMb = (process.memoryUsage().heapUsed - heapBefore) / (1024 * 1024);
  assert.deepEqual(single.result, { ok: true });
  assert.ok(
    single.maxEventLoopDelayMs < 25,
    `expected single worker validation event-loop delay < 25ms, got ${single.maxEventLoopDelayMs.toFixed(1)}ms`,
  );
  assert.ok(
    heapDeltaMb < 4,
    `expected main-isolate V8 heap delta < 4 MiB, got ${heapDeltaMb.toFixed(2)} MiB`,
  );

  const burst = await measureEventLoopWindow(() =>
    Promise.all([
      validator.validateJsonBuffer(payload),
      validator.validateJsonBuffer(payload),
      validator.validateJsonBuffer(payload),
    ]),
  );
  for (const item of burst.result) {
    assert.deepEqual(item, { ok: true });
  }
  assert.ok(
    burst.maxEventLoopDelayMs < 25,
    `expected 3-burst worker validation event-loop delay < 25ms, got ${burst.maxEventLoopDelayMs.toFixed(1)}ms`,
  );
});

test('2 MiB dense JSON HTTP upload and 3-upload burst keep event-loop delay and RSS bounded', async (t) => {
  const { origin } = await startRoomServer(t, {
    maxConnectionsPerIp: 16,
    deckUploadIpRateBurst: 32,
  });

  const peer = await joinRoomClient(t, origin, 'BenchPlayer');
  const peer2 = await joinRoomClient(t, origin, 'BurstPlayer');
  const payload = buildDenseJsonPayload();
  const base64Data = payload.toString('base64');
  const singleBody = JSON.stringify({
    data: base64Data,
    mimeType: 'application/json',
    filename: 'single.json',
  });
  const burstBodies = [1, 2, 3].map((n) =>
    JSON.stringify({
      data: base64Data,
      mimeType: 'application/json',
      filename: `burst-${n}.json`,
    }),
  );

  // Warm up worker thread once before measuring steady-state uploads.
  const warmupRes = await uploadPrebuiltJsonAsset(origin, peer.welcome.resumeToken, singleBody);
  assert.equal(warmupRes.status, 201);

  const single = await measureEventLoopWindow(() =>
    uploadPrebuiltJsonAsset(origin, peer.welcome.resumeToken, singleBody),
  );
  assert.equal(single.result.status, 201);
  assert.ok(
    single.maxEventLoopDelayMs < 40,
    `expected single 2 MiB JSON upload event-loop delay < 40ms, got ${single.maxEventLoopDelayMs.toFixed(1)}ms`,
  );

  const burst = await measureEventLoopWindow(() =>
    Promise.all(
      burstBodies.map((body) => uploadPrebuiltJsonAsset(origin, peer2.welcome.resumeToken, body)),
    ),
  );
  for (const res of burst.result) {
    assert.equal(res.status, 201);
  }
  const rssMb = process.memoryUsage().rss / (1024 * 1024);

  assert.ok(
    burst.maxEventLoopDelayMs < 60,
    `expected 3x 2 MiB JSON burst event-loop delay < 60ms, got ${burst.maxEventLoopDelayMs.toFixed(1)}ms`,
  );
  assert.ok(
    burst.maxTimerGapMs < 80,
    `expected 3x 2 MiB JSON burst max 40ms timer gap < 80ms, got ${burst.maxTimerGapMs.toFixed(1)}ms`,
  );
  assert.ok(
    rssMb < 512,
    `expected RSS < 512 MiB during 3x 2 MiB JSON burst, got ${rssMb.toFixed(1)} MiB`,
  );

  await peer.close(true);
  await peer2.close(true);
});
