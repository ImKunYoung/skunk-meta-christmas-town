import assert from 'node:assert/strict';
import { once } from 'node:events';
import { performance } from 'node:perf_hooks';
import { test } from 'node:test';
import WebSocket from 'ws';
import { createCityServer } from '../../server/index.js';

async function startTestServer(options = {}) {
  const { http, stop } = createCityServer(null, {
    maxConnectionsPerIp: 32,
    maxPlayersPerIp: 32,
    joinRateBurst: 64,
    joinRateIntervalMs: 500,
    ...options,
  });
  http.listen(0, '127.0.0.1');
  await once(http, 'listening');
  const { port } = http.address();
  return {
    origin: `http://127.0.0.1:${port}`,
    wsOrigin: `ws://127.0.0.1:${port}`,
    stop,
  };
}

function connectClient(wsOrigin, origin, roomId = 'main') {
  const url =
    roomId && roomId !== 'main'
      ? `${wsOrigin}/room?room=${encodeURIComponent(roomId)}`
      : `${wsOrigin}/room`;
  const ws = new WebSocket(url, { headers: { origin } });
  ws.on('error', () => {});
  const queue = [];
  const waiters = [];

  ws.on('message', (data, binary) => {
    if (binary) return;
    const packet = JSON.parse(data.toString('utf8'));
    if (waiters.length > 0) {
      const next = waiters.shift();
      next(packet);
    } else {
      queue.push(packet);
    }
  });

  function nextPacket(predicate = () => true, timeoutMs = 4000) {
    return new Promise((resolve, reject) => {
      const idx = queue.findIndex(predicate);
      if (idx !== -1) {
        resolve(queue.splice(idx, 1)[0]);
        return;
      }
      const timer = setTimeout(
        () => reject(new Error('Timed out waiting for WebSocket packet')),
        timeoutMs,
      );
      const check = (packet) => {
        if (predicate(packet)) {
          clearTimeout(timer);
          resolve(packet);
        } else {
          waiters.push(check);
        }
      };
      waiters.push(check);
    });
  }

  return {
    ws,
    async ready() {
      if (ws.readyState !== WebSocket.OPEN) {
        await once(ws, 'open');
      }
    },
    send(payload) {
      ws.send(JSON.stringify(payload));
    },
    nextPacket,
    async close(sendLeave = false) {
      if (ws.readyState === WebSocket.OPEN) {
        if (sendLeave) ws.send(JSON.stringify({ type: 'leave' }));
        const closed = once(ws, 'close');
        ws.close();
        await closed;
      }
    },
  };
}

test('concurrent GET /api/rooms stays responsive (<150ms) during a 4-host x 4-update room_settings passcode burst', async (t) => {
  const srv = await startTestServer({
    maxConnectionsPerIp: 16,
    maxPlayersPerIp: 4,
  });
  t.after(() => srv.stop());

  const hosts = [];
  for (let i = 0; i < 4; i++) {
    const client = connectClient(srv.wsOrigin, srv.origin, `burst-room-${i}`);
    t.after(() => client.close(true));
    await client.ready();
    client.send({ type: 'join', name: `Host${i}` });
    await client.nextPacket((p) => p.type === 'welcome');
    hosts.push(client);
  }

  const latencies = [];
  let probing = true;
  const probeLoop = (async () => {
    while (probing) {
      const start = performance.now();
      const res = await fetch(`${srv.origin}/api/rooms`);
      assert.equal(res.status, 200);
      await res.json();
      latencies.push(performance.now() - start);
      await new Promise((r) => setTimeout(r, 10));
    }
  })();

  for (const host of hosts) {
    for (let j = 0; j < 4; j++) {
      host.send({ type: 'room_settings', passcode: `inert-marker-${j}` });
    }
  }

  await new Promise((r) => setTimeout(r, 400));
  probing = false;
  await probeLoop;

  assert.ok(latencies.length > 0, 'expected at least one GET /api/rooms probe');
  const maxLatencyMs = Math.max(...latencies);
  assert.ok(
    maxLatencyMs < 150,
    `expected max GET /api/rooms latency under 150ms during passcode burst, got ${maxLatencyMs.toFixed(1)}ms`,
  );
});
