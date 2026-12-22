import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { WebSocket, WebSocketServer } from 'ws';
import { allTransitPlatforms, canStand, floorAt, moveFloor, RUN_SPEED, spawns } from '../shared/navigation.js';
import { VOICE_BACKLOG, VOICE_FRAME_MS, VOICE_HEADER_BYTES, VOICE_ID_BYTES, VOICE_SAMPLES, voiceVolume } from '../shared/voice.js';
import { listenerAuthorities } from './addresses.js';

const CHAT_INTERVAL = 420;
const MOVE_INTERVAL = 40;
const MOVE_BURST = 3;
const POSE_EPSILON = 1e-4;
const MOVE_BACKLOG = 16 * 1024;
const MAX_BACKLOG = 64 * 1024;
const MAX_CREDIT = 1.15;
const VOICE_BURST = 5;
const COLORS = ['#e66559', '#52c6b2', '#e8b357', '#a488e6', '#65a7eb', '#df79b1'];
const TRANSIT_PLATFORMS = allTransitPlatforms();

function normalizeAngle(angle) {
  return Math.atan2(Math.sin(angle), Math.cos(angle));
}

function samePose(player, x, north, floor, angle) {
  return Math.abs(x - player.x) <= POSE_EPSILON
    && Math.abs(north - player.north) <= POSE_EPSILON
    && Math.abs(floor - player.floor) <= POSE_EPSILON
    && Math.abs(normalizeAngle(angle - player.angle)) <= POSE_EPSILON;
}

function consumeMoveToken(peer, now = performance.now()) {
  peer.moveTokens = Math.min(MOVE_BURST, peer.moveTokens + (now - peer.moveRateAt) / MOVE_INTERVAL);
  peer.moveRateAt = now;
  if (peer.moveTokens < 1) return false;
  peer.moveTokens -= 1;
  return true;
}

function text(value, max) {
  if (typeof value !== 'string' || value.length > max) return '';
  return value.replace(/[\p{Cc}\p{Cf}]/gu, ' ').trim();
}

function nearPlatform(x, north, floor, maxDist = 14) {
  let best = null;
  let bestD = Infinity;
  for (const p of TRANSIT_PLATFORMS) {
    const d = Math.hypot(x - p.x, north - p.north);
    if (d <= maxDist && Math.abs(floor - p.floor) <= 4.5 && d < bestD) {
      bestD = d;
      best = p;
    }
  }
  return best;
}

export function attachRoom(http, publicOrigin) {
  const room = new WebSocketServer({ noServer: true, maxPayload: 2048 });
  const players = new Map();
  const awaitingPong = new WeakSet();

  function send(socket, data) {
    if (socket.readyState !== WebSocket.OPEN) return;
    if (socket.bufferedAmount > MAX_BACKLOG) socket.terminate();
    else socket.send(data);
  }

  function broadcast(message, except, { droppable = false } = {}) {
    const data = JSON.stringify(message);
    for (const socket of players.keys()) {
      if (socket === except) continue;
      if (droppable && socket.bufferedAmount >= MOVE_BACKLOG) continue;
      send(socket, data);
    }
  }

  function remove(socket) {
    const peer = players.get(socket);
    if (!peer) return;
    players.delete(socket);
    broadcast({ type: 'leave', id: peer.player.id });
  }

  function join(socket, name) {
    const existing = [...players.values()].map(peer => peer.player);
    if (!name) {
      send(socket, JSON.stringify({ type: 'error', message: 'Enter a name from 1 to 24 characters.' }));
      return;
    }
    if (existing.length >= spawns.length) {
      send(socket, JSON.stringify({ type: 'error', message: 'The district is full. Try again shortly.' }));
      return;
    }
    const [x, north] = spawns.find(([x, n]) => existing.every(p => Math.hypot(x - p.x, n - p.north) > 0.85));
    const color = COLORS.find(value => existing.every(p => p.color !== value)) ?? COLORS[existing.length % COLORS.length];
    const player = { id: randomUUID(), name, color, x, north, floor: floorAt(x, north), angle: 0 };
    const now = performance.now();
    players.set(socket, {
      player, moveAt: now, moveRateAt: now, moveTokens: MOVE_BURST, credit: MAX_CREDIT, chatAt: -Infinity,
      mic: false, voiceAt: -Infinity, voiceCredit: 0, riding: null,
    });
    send(socket, JSON.stringify({ type: 'welcome', self: player, players: existing }));
    broadcast({ type: 'join', player }, socket);
  }

  function move(socket, peer, { x, north, angle }) {
    if (peer.riding) return;
    const now = performance.now();
    peer.credit = Math.min(MAX_CREDIT, peer.credit + (now - peer.moveAt) * (RUN_SPEED + 0.3) / 1000);
    peer.moveAt = now;
    const { player } = peer;
    if (!Number.isFinite(x) || !Number.isFinite(north) || !Number.isFinite(angle)) return;
    const distance = Math.hypot(x - player.x, north - player.north);
    const floor = distance <= peer.credit ? moveFloor(player.x, player.north, x, north, player.floor) : undefined;
    if (floor === undefined) {
      send(socket, JSON.stringify({ type: 'position', x: player.x, north: player.north, floor: player.floor }));
      return;
    }
    const nextAngle = normalizeAngle(angle);
    if (samePose(player, x, north, floor, nextAngle)) return;
    if (!consumeMoveToken(peer, now)) return;
    peer.credit -= distance;
    player.x = x;
    player.north = north;
    player.floor = floor;
    player.angle = nextAngle;
    broadcast({ type: 'move', id: player.id, x, north, floor, angle: player.angle }, socket, { droppable: true });
  }

  function handleTransit(socket, peer, msg) {
    const { player } = peer;
    const mode = msg.mode;
    if (mode === 'board') {
      const plat = nearPlatform(player.x, player.north, player.floor, 16);
      if (!plat || typeof msg.vehicle !== 'string' || msg.vehicle.length > 48) return;
      if (!consumeMoveToken(peer)) return;
      peer.riding = msg.vehicle;
      return;
    }
    if (mode === 'ride') {
      if (!peer.riding) return;
      const { x, north, floor, angle } = msg;
      if (!Number.isFinite(x) || !Number.isFinite(north) || !Number.isFinite(floor) || !Number.isFinite(angle)) return;
      if (Math.abs(x) > 360 || north < -60 || north > 560 || floor < -20 || floor > 90) return;
      const nextAngle = normalizeAngle(angle);
      if (samePose(player, x, north, floor, nextAngle)) return;
      if (!consumeMoveToken(peer)) return;
      player.x = x;
      player.north = north;
      player.floor = floor;
      player.angle = nextAngle;
      broadcast({ type: 'move', id: player.id, x, north, floor, angle: player.angle }, socket, { droppable: true });
      return;
    }
    if (mode === 'disembark') {
      if (!peer.riding) return;
      const now = performance.now();
      if (!consumeMoveToken(peer, now)) return;
      peer.riding = null;
      peer.moveAt = now;
      peer.credit = MAX_CREDIT;
      const { x, north, floor, angle = player.angle } = msg;
      let dest = null;
      if (Number.isFinite(x) && Number.isFinite(north) && Number.isFinite(floor)) {
        const plat = nearPlatform(x, north, floor, 12);
        if (plat && canStand(x, north, floor)) dest = { x, north, floor };
        else if (plat && canStand(plat.x, plat.north, plat.floor)) dest = plat;
      }
      if (!dest) {
        // Fallback to nearest valid transit platform
        let best = TRANSIT_PLATFORMS[0];
        let bestD = Infinity;
        for (const p of TRANSIT_PLATFORMS) {
          const d = Math.hypot(player.x - p.x, player.north - p.north);
          if (d < bestD && canStand(p.x, p.north, p.floor)) {
            bestD = d;
            best = p;
          }
        }
        dest = best;
      }
      if (dest) {
        const nextAngle = Number.isFinite(angle) ? normalizeAngle(angle) : 0;
        const changed = !samePose(player, dest.x, dest.north, dest.floor, nextAngle);
        player.x = dest.x;
        player.north = dest.north;
        player.floor = dest.floor;
        player.angle = nextAngle;
        send(socket, JSON.stringify({ type: 'position', x: player.x, north: player.north, floor: player.floor }));
        if (changed) {
          broadcast({ type: 'move', id: player.id, x: player.x, north: player.north, floor: player.floor, angle: player.angle }, socket, { droppable: true });
        }
      }
    }
  }

  function relayVoice(socket, peer, data) {
    if (!peer?.mic || data.length !== VOICE_SAMPLES) return;
    const now = performance.now();
    peer.voiceCredit = Math.min(VOICE_BURST, peer.voiceCredit + (now - peer.voiceAt) / VOICE_FRAME_MS);
    peer.voiceAt = now;
    if (peer.voiceCredit < 1) return;
    peer.voiceCredit--;

    for (const [target, listener] of players) {
      if (target === socket || target.readyState !== WebSocket.OPEN || target.bufferedAmount >= VOICE_BACKLOG) continue;
      const volume = voiceVolume(peer.player, listener.player, peer.player.floor - listener.player.floor);
      if (!volume) continue;
      const frame = Buffer.allocUnsafe(VOICE_HEADER_BYTES + VOICE_SAMPLES);
      frame.write(peer.player.id, 0, VOICE_ID_BYTES, 'ascii');
      frame[VOICE_ID_BYTES] = volume;
      data.copy(frame, VOICE_HEADER_BYTES);
      target.send(frame);
    }
  }

  room.on('connection', socket => {
    socket.on('pong', () => awaitingPong.delete(socket));
    socket.on('error', () => socket.terminate());
    socket.on('close', () => remove(socket));
    socket.on('message', (data, binary) => {
      const peer = players.get(socket);
      if (binary) {
        relayVoice(socket, peer, data);
        return;
      }
      let message;
      try { message = JSON.parse(data); } catch { return; }
      if (!message || typeof message !== 'object') return;
      if (!peer) {
        if (message.type === 'join') join(socket, text(message.name, 24));
        return;
      }
      if (message.type === 'move') move(socket, peer, message);
      if (message.type === 'transit') handleTransit(socket, peer, message);
      if (message.type === 'mic' && typeof message.enabled === 'boolean') peer.mic = message.enabled;
      if (message.type === 'leave') {
        remove(socket);
        socket.close(1000, 'Left the district');
      }
      if (message.type === 'chat') {
        const line = text(message.text, 280);
        const now = performance.now();
        if (!line || now - peer.chatAt < CHAT_INTERVAL) return;
        peer.chatAt = now;
        broadcast({ type: 'chat', name: peer.player.name, color: peer.player.color, text: line });
      }
    });
  });

  const heartbeat = setInterval(() => {
    for (const socket of room.clients) {
      if (awaitingPong.has(socket)) socket.terminate();
      else if (socket.readyState === WebSocket.OPEN) {
        awaitingPong.add(socket);
        socket.ping();
      }
    }
  }, 15_000).unref();

  http.on('upgrade', (req, socket, head) => {
    const { host, origin } = req.headers;
    const proxied = publicOrigin && host === publicOrigin.host && origin === publicOrigin.origin;
    const direct = origin === `http://${host}` && listenerAuthorities(socket).includes(host);
    if (req.url !== '/room' || (!proxied && !direct)) {
      socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      return;
    }
    room.handleUpgrade(req, socket, head, connection => room.emit('connection', connection));
  });

  return () => {
    clearInterval(heartbeat);
    for (const socket of room.clients) socket.terminate();
    room.close();
  };
}
