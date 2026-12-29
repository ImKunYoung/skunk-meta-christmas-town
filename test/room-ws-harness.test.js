import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { VALID_JPEG_BYTES, VALID_PNG_BYTES, VALID_WEBP_BYTES } from './helpers/image-fixtures.js';
import {
  buildRoomWsUrl,
  connectRoomClient,
  DEFAULT_BINARY_TIMEOUT_MS,
  DEFAULT_EXPECT_NONE_MS,
  DEFAULT_PACKET_TIMEOUT_MS,
  joinRoomClient,
  startRoomServer,
} from './helpers/room-ws-harness.js';

test('room-ws-harness has no Playwright dependency and exposes standard timeout defaults', () => {
  const harnessSource = readFileSync(
    new URL('./helpers/room-ws-harness.js', import.meta.url),
    'utf8',
  );
  assert.doesNotMatch(harnessSource, /playwright-core/);
  assert.doesNotMatch(harnessSource, /\.\/browser\.js/);
  assert.equal(typeof DEFAULT_PACKET_TIMEOUT_MS, 'number');
  assert.equal(typeof DEFAULT_BINARY_TIMEOUT_MS, 'number');
  assert.equal(typeof DEFAULT_EXPECT_NONE_MS, 'number');
});

test('buildRoomWsUrl converts http/https origins and encodes optional roomId', () => {
  assert.equal(buildRoomWsUrl('http://127.0.0.1:4321'), 'ws://127.0.0.1:4321/room');
  assert.equal(buildRoomWsUrl('https://city.example', 'main'), 'wss://city.example/room?room=main');
  assert.equal(
    buildRoomWsUrl('ws://127.0.0.1:4321', 'team alpha'),
    'ws://127.0.0.1:4321/room?room=team%20alpha',
  );
});

test('image-fixtures exports minimal valid PNG, JPEG, and WebP buffers', () => {
  assert.ok(Buffer.isBuffer(VALID_PNG_BYTES));
  assert.deepEqual([...VALID_PNG_BYTES.subarray(0, 4)], [0x89, 0x50, 0x4e, 0x47]);
  assert.ok(Buffer.isBuffer(VALID_JPEG_BYTES));
  assert.equal(VALID_JPEG_BYTES[0], 0xff);
  assert.equal(VALID_JPEG_BYTES[1], 0xd8);
  assert.ok(Buffer.isBuffer(VALID_WEBP_BYTES));
  assert.equal(VALID_WEBP_BYTES.subarray(0, 4).toString('ascii'), 'RIFF');
  assert.equal(VALID_WEBP_BYTES.subarray(8, 12).toString('ascii'), 'WEBP');
});

test('startRoomServer, connectRoomClient, and joinRoomClient support deferred join, expectNone, binary frames, and auto-teardown', async (t) => {
  const srv = await startRoomServer(t);
  assert.ok(srv.port > 0);
  assert.equal(srv.origin, `http://127.0.0.1:${srv.port}`);
  assert.equal(srv.wsOrigin, `ws://127.0.0.1:${srv.port}`);
  assert.equal(srv.roomWsUrl('fiesta'), `${srv.wsOrigin}/room?room=fiesta`);

  const raw = connectRoomClient(t, srv.origin, { roomId: 'fiesta' });
  await raw.ready();
  raw.send({ type: 'join', name: 'Host' });
  const rawWelcome = await raw.nextPacket('welcome');
  assert.equal(rawWelcome.roomSettings.isHost, true);

  const joined = await joinRoomClient(t, srv.origin, 'Guest', { roomId: 'fiesta' });
  assert.equal(joined.id, joined.welcome.self.id);
  await raw.nextPacket((p) => p.type === 'join' && p.player.id === joined.id);

  await joined.expectNone('chat', 50);
  await assert.rejects(
    () => joined.nextPacket('nonexistent', 40),
    /Timed out waiting for WebSocket packet "nonexistent"/,
  );
  await assert.rejects(() => joined.nextBinary(40), /Timed out waiting for binary frame/);

  await joined.close(true);
  await raw.nextPacket((p) => p.type === 'leave' && p.id === joined.id);
});
