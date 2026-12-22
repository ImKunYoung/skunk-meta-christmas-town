import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { WebSocket, WebSocketServer } from 'ws';
import { canStand, floorAt, moveFloor, RUN_SPEED, spawns } from '../shared/navigation.js';
import { findVehiclePlatform, getTransitVehicle, isPositionOnVehicleRoute } from '../shared/transit.js';
import { VOICE_BACKLOG, VOICE_FRAME_MS, VOICE_HEADER_BYTES, VOICE_ID_BYTES, VOICE_SAMPLES, voiceVolume } from '../shared/voice.js';
import { listenerAuthorities } from './addresses.js';

const CHAT_INTERVAL = 420;
const MAX_CREDIT = 1.15;
const VOICE_BURST = 5;
const COLORS = ['#e66559', '#52c6b2', '#e8b357', '#a488e6', '#65a7eb', '#df79b1'];

function text(value, max) {
  if (typeof value !== 'string' || value.length > max) return '';
  return value.replace(/[\p{Cc}\p{Cf}]/gu, ' ').trim();
}

export function attachRoom(http, publicOrigin) {
  const room = new WebSocketServer({ noServer: true, maxPayload: 2048 });
  const players = new Map();
  const awaitingPong = new WeakSet();

  function send(socket, data) {
    if (socket.readyState !== WebSocket.OPEN) return;
    if (socket.bufferedAmount > 64 * 1024) socket.terminate();
    else socket.send(data);
  }

  function broadcast(message, except) {
    const data = JSON.stringify(message);
    for (const socket of players.keys()) if (socket !== except) send(socket, data);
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
    players.set(socket, {
      player, moveAt: performance.now(), credit: MAX_CREDIT, chatAt: -Infinity,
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
    peer.credit -= distance;
    player.x = x;
    player.north = north;
    player.floor = floor;
    player.angle = Math.atan2(Math.sin(angle), Math.cos(angle));
    broadcast({ type: 'move', id: player.id, x, north, floor, angle: player.angle }, socket);
  }

  function handleTransit(socket, peer, msg) {
    const { player } = peer;
    const mode = msg.mode;
    const correctPosition = () => {
      send(socket, JSON.stringify({ type: 'position', x: player.x, north: player.north, floor: player.floor }));
    };

    if (mode === 'board') {
      if (peer.riding) return;
      const vehicle = getTransitVehicle(msg.vehicle);
      if (!vehicle) return;
      const plat = findVehiclePlatform(vehicle, player.x, player.north, player.floor, 16, 4.5);
      if (!plat) return;
      peer.riding = {
        vehicle,
        platform: plat,
        at: performance.now(),
        credit: vehicle.boardCredit,
        started: false,
      };
      return;
    }
    if (mode === 'ride') {
      if (!peer.riding) {
        correctPosition();
        return;
      }
      const { x, north, floor, angle } = msg;
      if (!Number.isFinite(x) || !Number.isFinite(north) || !Number.isFinite(floor) || !Number.isFinite(angle)) {
        correctPosition();
        return;
      }
      const { vehicle } = peer.riding;
      if (!isPositionOnVehicleRoute(vehicle, x, north, floor)) {
        correctPosition();
        return;
      }
      const now = performance.now();
      const dt = Math.max(0, (now - peer.riding.at) / 1000);
      const maxCredit = Math.max(4.0, vehicle.maxSpeed * 0.6);
      const cap = peer.riding.started ? maxCredit : vehicle.boardCredit;
      peer.riding.credit = Math.min(cap, peer.riding.credit + dt * (vehicle.maxSpeed + 1.0));
      peer.riding.at = now;
      const distance = Math.hypot(x - player.x, north - player.north, floor - player.floor);
      if (distance > peer.riding.credit) {
        correctPosition();
        return;
      }
      peer.riding.credit = peer.riding.started
        ? peer.riding.credit - distance
        : Math.min(maxCredit, Math.max(0, peer.riding.credit - distance));
      peer.riding.started = true;
      player.x = x;
      player.north = north;
      player.floor = floor;
      player.angle = Math.atan2(Math.sin(angle), Math.cos(angle));
      broadcast({ type: 'move', id: player.id, x, north, floor, angle: player.angle }, socket);
      return;
    }
    if (mode === 'disembark') {
      if (!peer.riding) return;
      const { vehicle } = peer.riding;
      peer.riding = null;
      peer.moveAt = performance.now();
      peer.credit = MAX_CREDIT;
      let nearestPlat = null;
      let bestD = Infinity;
      for (const p of vehicle.platforms) {
        const d = Math.hypot(player.x - p.x, player.north - p.north);
        if (d < bestD && canStand(p.x, p.north, p.floor)) {
          bestD = d;
          nearestPlat = p;
        }
      }
      const { x, north, floor, angle = player.angle } = msg;
      let dest = null;
      if (Number.isFinite(x) && Number.isFinite(north) && Number.isFinite(floor)) {
        const plat = findVehiclePlatform(vehicle, x, north, floor, 12, 4.5);
        const nearRider = plat && (plat === nearestPlat || Math.hypot(player.x - plat.x, player.north - plat.north) <= 28);
        if (nearRider && canStand(x, north, floor)) dest = { x, north, floor };
        else if (nearRider && canStand(plat.x, plat.north, plat.floor)) dest = plat;
      }
      if (!dest) dest = nearestPlat;
      if (dest) {
        player.x = dest.x;
        player.north = dest.north;
        player.floor = dest.floor;
        player.angle = Number.isFinite(angle) ? Math.atan2(Math.sin(angle), Math.cos(angle)) : 0;
        correctPosition();
        broadcast({ type: 'move', id: player.id, x: player.x, north: player.north, floor: player.floor, angle: player.angle }, socket);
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
