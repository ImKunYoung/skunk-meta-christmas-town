import { once } from 'node:events';
import { WebSocket } from 'ws';
import { createCityServer } from '../../server/index.js';

export const DEFAULT_PACKET_TIMEOUT_MS = 3_000;
export const DEFAULT_BINARY_TIMEOUT_MS = 500;
export const DEFAULT_EXPECT_NONE_MS = 120;

export function buildRoomWsUrl(origin, roomId) {
  const wsOrigin = origin.replace(/^http:/, 'ws:').replace(/^https:/, 'wss:');
  const base = `${wsOrigin}/room`;
  if (roomId === undefined || roomId === null) return base;
  return `${base}?room=${encodeURIComponent(roomId)}`;
}

export async function startRoomServer(t, options = {}) {
  const { port = 0, publicOrigin = null, ...roomOptions } = options ?? {};
  const parsedOrigin =
    typeof publicOrigin === 'string' ? new URL(publicOrigin) : (publicOrigin ?? null);
  const server = createCityServer(
    parsedOrigin,
    Object.keys(roomOptions).length > 0 ? roomOptions : undefined,
  );
  server.http.listen(port, '127.0.0.1');
  await once(server.http, 'listening');
  const boundPort = server.http.address().port;
  const origin = `http://127.0.0.1:${boundPort}`;
  const wsOrigin = `ws://127.0.0.1:${boundPort}`;

  let stopPromise = null;
  const stop = () => {
    if (stopPromise) return stopPromise;
    if (!server.http.listening) return Promise.resolve();
    stopPromise = server.stop();
    return stopPromise;
  };

  if (t?.after) {
    t.after(() => stop());
  }

  return {
    server,
    origin,
    wsOrigin,
    port: boundPort,
    roomWsUrl: (roomId) => buildRoomWsUrl(origin, roomId),
    stop,
  };
}

function toPredicate(matcher) {
  if (typeof matcher === 'string') {
    return (packet) => packet.type === matcher;
  }
  return typeof matcher === 'function' ? matcher : () => true;
}

export function connectRoomClient(t, origin, options = {}) {
  const {
    roomId,
    headers,
    wsOptions,
    captureBinary = true,
    packetTimeoutMs = DEFAULT_PACKET_TIMEOUT_MS,
    binaryTimeoutMs = DEFAULT_BINARY_TIMEOUT_MS,
  } = options ?? {};

  const httpOrigin = origin.replace(/^ws:/, 'http:').replace(/^wss:/, 'https:');
  const url = buildRoomWsUrl(origin, roomId);
  const extraHeaders = headers ? { ...headers } : {};
  const hasOriginHeader = Object.keys(extraHeaders).some((key) => key.toLowerCase() === 'origin');
  const wsInit = { ...(wsOptions ?? {}) };
  if (!hasOriginHeader && !Object.hasOwn(wsInit, 'origin')) {
    wsInit.origin = httpOrigin;
  }
  if (Object.keys(extraHeaders).length > 0) {
    wsInit.headers = { ...(wsInit.headers ?? {}), ...extraHeaders };
  }

  const ws = new WebSocket(url, wsInit);
  ws.on('error', () => {});

  const inbox = [];
  const waiters = [];
  const expectNoneWatchers = [];
  const binaryFrames = [];
  const binaryWaiters = [];

  const closePromise = new Promise((resolve) => {
    ws.once('close', (code, reason) => {
      const closedErr = new Error('WebSocket closed before expected packet');
      while (waiters.length > 0) {
        const waiter = waiters.shift();
        clearTimeout(waiter.timer);
        waiter.reject(closedErr);
      }
      while (expectNoneWatchers.length > 0) {
        const watcher = expectNoneWatchers.shift();
        clearTimeout(watcher.timer);
        watcher.resolve();
      }
      while (binaryWaiters.length > 0) {
        const waiter = binaryWaiters.shift();
        clearTimeout(waiter.timer);
        waiter.reject(new Error('WebSocket closed before expected binary frame'));
      }
      resolve({ code, reason: reason.toString() });
    });
  });

  ws.on('message', (data, isBinary) => {
    if (isBinary) {
      if (!captureBinary) return;
      if (binaryWaiters.length > 0) {
        const waiter = binaryWaiters.shift();
        clearTimeout(waiter.timer);
        waiter.resolve(data);
      } else {
        binaryFrames.push(data);
      }
      return;
    }

    let packet;
    try {
      packet = JSON.parse(data.toString('utf8'));
    } catch {
      return;
    }

    for (let i = expectNoneWatchers.length - 1; i >= 0; i -= 1) {
      if (expectNoneWatchers[i].predicate(packet)) {
        const [watcher] = expectNoneWatchers.splice(i, 1);
        clearTimeout(watcher.timer);
        watcher.reject(new Error(`Did not expect matching packet, got ${JSON.stringify(packet)}`));
      }
    }

    const waiterIdx = waiters.findIndex((waiter) => waiter.predicate(packet));
    if (waiterIdx !== -1) {
      const [waiter] = waiters.splice(waiterIdx, 1);
      clearTimeout(waiter.timer);
      waiter.resolve(packet);
      return;
    }

    inbox.push(packet);
  });

  async function ready() {
    if (ws.readyState === WebSocket.OPEN) return;
    if (ws.readyState === WebSocket.CLOSED || ws.readyState === WebSocket.CLOSING) {
      throw new Error('WebSocket closed before opening');
    }
    await new Promise((resolve, reject) => {
      const cleanup = () => {
        ws.off('open', onOpen);
        ws.off('error', onError);
        ws.off('close', onClose);
      };
      const onOpen = () => {
        cleanup();
        resolve();
      };
      const onError = (err) => {
        cleanup();
        reject(err);
      };
      const onClose = () => {
        cleanup();
        reject(new Error('WebSocket closed before opening'));
      };
      ws.once('open', onOpen);
      ws.once('error', onError);
      ws.once('close', onClose);
    });
  }

  function send(payload) {
    ws.send(JSON.stringify(payload));
  }

  function sendBinary(buf) {
    ws.send(buf);
  }

  function nextPacket(matcher = () => true, timeoutMs = packetTimeoutMs) {
    const predicate = toPredicate(matcher);
    const existingIdx = inbox.findIndex(predicate);
    if (existingIdx !== -1) {
      return Promise.resolve(inbox.splice(existingIdx, 1)[0]);
    }
    if (ws.readyState === WebSocket.CLOSED) {
      return Promise.reject(new Error('WebSocket closed before expected packet'));
    }
    return new Promise((resolve, reject) => {
      const label = typeof matcher === 'string' ? ` "${matcher}"` : '';
      const waiter = {
        predicate,
        resolve,
        reject,
        timer: setTimeout(() => {
          const idx = waiters.indexOf(waiter);
          if (idx !== -1) waiters.splice(idx, 1);
          reject(new Error(`Timed out waiting for WebSocket packet${label} (${timeoutMs}ms)`));
        }, timeoutMs),
      };
      waiters.push(waiter);
    });
  }

  function nextBinary(timeoutMs = binaryTimeoutMs) {
    if (binaryFrames.length > 0) {
      return Promise.resolve(binaryFrames.shift());
    }
    if (ws.readyState === WebSocket.CLOSED) {
      return Promise.reject(new Error('WebSocket closed before expected binary frame'));
    }
    return new Promise((resolve, reject) => {
      const waiter = {
        resolve,
        reject,
        timer: setTimeout(() => {
          const idx = binaryWaiters.indexOf(waiter);
          if (idx !== -1) binaryWaiters.splice(idx, 1);
          reject(new Error(`Timed out waiting for binary frame (${timeoutMs}ms)`));
        }, timeoutMs),
      };
      binaryWaiters.push(waiter);
    });
  }

  function expectNone(matcher, waitMs = DEFAULT_EXPECT_NONE_MS) {
    const predicate = toPredicate(matcher);
    const existing = inbox.find(predicate);
    if (existing) {
      return Promise.reject(
        new Error(`Did not expect matching packet, got ${JSON.stringify(existing)}`),
      );
    }
    if (ws.readyState === WebSocket.CLOSED) {
      return Promise.resolve();
    }
    return new Promise((resolve, reject) => {
      const watcher = {
        predicate,
        resolve,
        reject,
        timer: setTimeout(() => {
          const idx = expectNoneWatchers.indexOf(watcher);
          if (idx !== -1) expectNoneWatchers.splice(idx, 1);
          resolve();
        }, waitMs),
      };
      expectNoneWatchers.push(watcher);
    });
  }

  function close(sendLeave = false) {
    if (ws.readyState === WebSocket.OPEN) {
      if (sendLeave) ws.send(JSON.stringify({ type: 'leave' }));
      ws.close();
    } else if (ws.readyState === WebSocket.CONNECTING) {
      ws.terminate();
    }
    return closePromise;
  }

  if (t?.after) {
    t.after(() => close());
  }

  return {
    ws,
    inbox,
    binaryFrames,
    ready,
    send,
    sendBinary,
    nextPacket,
    nextBinary,
    expectNone,
    close,
    closePromise,
  };
}

export async function joinRoomClient(t, origin, name, options = {}) {
  const {
    roomId,
    headers,
    wsOptions,
    captureBinary,
    packetTimeoutMs,
    binaryTimeoutMs,
    resumeToken,
    invite,
    spotId,
    passcode,
    joinPayload,
  } = options ?? {};

  const client = connectRoomClient(t, origin, {
    roomId,
    headers,
    wsOptions,
    captureBinary,
    packetTimeoutMs,
    binaryTimeoutMs,
  });
  await client.ready();

  const packet = { type: 'join', name, ...(joinPayload ?? {}) };
  if (resumeToken) packet.resumeToken = resumeToken;
  if (invite) packet.invite = invite;
  else if (spotId) packet.invite = { spotId };
  if (passcode) packet.passcode = passcode;
  if (roomId) packet.roomId = roomId;

  client.send(packet);
  const welcome = await client.nextPacket('welcome');
  return {
    ...client,
    welcome,
    id: welcome.self?.id ?? welcome.id,
  };
}

export async function teleportToSpot(client, spotId, options = {}) {
  const { matchSpotId = false, timeoutMs } = options ?? {};
  client.send({ type: 'teleport', targetType: 'spot', spotId });
  const matcher = matchSpotId
    ? (packet) => packet.type === 'teleport' && packet.spotId === spotId
    : 'teleport';
  return client.nextPacket(matcher, timeoutMs);
}
