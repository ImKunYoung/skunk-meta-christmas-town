import { DEFAULT_ROOM_ID, isValidRoomId } from './rooms.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SPOT_ID_RE = /^[a-z0-9-]{1,64}$/;
const MAX_COORD = 2000;
const MAX_FLOOR = 500;
const INVITE_QUERY_KEYS = ['host', 'spot', 'x', 'z', 'floor', 'yaw'];

function roundCoord(value) {
  return Math.round(value * 100) / 100;
}

function parseFiniteNumber(raw, maxAbs = Infinity) {
  if (raw === null || raw === undefined) return undefined;
  if (typeof raw === 'string' && raw.trim() === '') return undefined;
  const num = Number(raw);
  if (!Number.isFinite(num) || Math.abs(num) > maxAbs) return undefined;
  return num;
}

function parseUuid(raw) {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  return UUID_RE.test(trimmed) ? trimmed : undefined;
}

function parseSpotId(raw) {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  return SPOT_ID_RE.test(trimmed) ? trimmed : undefined;
}

export function findNearestSpot(spots, x, north, floor) {
  if (!Array.isArray(spots) || !Number.isFinite(x) || !Number.isFinite(north)) return null;
  let best = null;
  let bestDist = Infinity;
  for (const spot of spots) {
    const radius = Number.isFinite(spot.radius) ? spot.radius : 0;
    if (radius <= 0) continue;
    if (Number.isFinite(floor) && Number.isFinite(spot.floor) && Math.abs(floor - spot.floor) > 3) {
      continue;
    }
    const d = Math.hypot(x - spot.x, north - spot.north);
    if (d <= radius && d < bestDist) {
      bestDist = d;
      best = spot;
    }
  }
  return best;
}

export function buildInviteUrl({
  origin,
  pathname = '/',
  roomId,
  hostId,
  x,
  north,
  floor,
  angle,
  spotId,
}) {
  const url = new URL(pathname || '/', origin);
  const params = new URLSearchParams();
  if (isValidRoomId(roomId) && roomId !== DEFAULT_ROOM_ID) {
    params.set('room', roomId);
  }
  const validHost = parseUuid(hostId);
  if (validHost) params.set('host', validHost);
  const validSpot = parseSpotId(spotId);
  if (validSpot) params.set('spot', validSpot);
  if (
    Number.isFinite(x) &&
    Number.isFinite(north) &&
    Number.isFinite(floor) &&
    Math.abs(x) <= MAX_COORD &&
    Math.abs(north) <= MAX_COORD &&
    Math.abs(floor) <= MAX_FLOOR
  ) {
    params.set('x', String(roundCoord(x)));
    params.set('z', String(roundCoord(north)));
    params.set('floor', String(roundCoord(floor)));
    const yaw = Number.isFinite(angle) ? roundCoord(angle) : 0;
    params.set('yaw', String(yaw));
  }
  const query = params.toString();
  url.search = query ? `?${query}` : '';
  return url.href;
}

export function parseInviteSearch(search) {
  if (typeof search !== 'string' || !search) return null;
  const params = new URLSearchParams(search);
  const hostId = parseUuid(params.get('host'));
  const spotId = parseSpotId(params.get('spot'));
  const x = parseFiniteNumber(params.get('x'), MAX_COORD);
  const north = parseFiniteNumber(params.get('z'), MAX_COORD);
  const floor = parseFiniteNumber(params.get('floor'), MAX_FLOOR);
  const yaw = parseFiniteNumber(params.get('yaw'), Math.PI * 100);

  const invite = {};
  if (hostId) invite.hostId = hostId;
  if (spotId) invite.spotId = spotId;
  if (x !== undefined && north !== undefined && floor !== undefined) {
    invite.x = x;
    invite.north = north;
    invite.floor = floor;
    invite.angle = yaw ?? 0;
  }
  return Object.keys(invite).length > 0 ? invite : null;
}

export function sanitizeInvitePayload(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const hostId = parseUuid(raw.hostId);
  const spotId = parseSpotId(raw.spotId);
  const x = parseFiniteNumber(raw.x, MAX_COORD);
  const north = parseFiniteNumber(raw.north, MAX_COORD);
  const floor = parseFiniteNumber(raw.floor, MAX_FLOOR);
  const angle = parseFiniteNumber(raw.angle, Math.PI * 100);

  const invite = {};
  if (hostId) invite.hostId = hostId;
  if (spotId) invite.spotId = spotId;
  if (x !== undefined && north !== undefined && floor !== undefined) {
    invite.x = x;
    invite.north = north;
    invite.floor = floor;
    invite.angle = angle ?? 0;
  }
  return Object.keys(invite).length > 0 ? invite : null;
}

export function stripInviteParams(href) {
  const url = new URL(href);
  for (const key of INVITE_QUERY_KEYS) {
    url.searchParams.delete(key);
  }
  return `${url.pathname}${url.search}${url.hash}`;
}
