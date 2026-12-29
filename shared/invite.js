import {
  MAX_COORD,
  MAX_FLOOR,
  parseInviteSearch,
  parseSpotId,
  parseUuid,
  sanitizeInvitePayload,
} from './invite-parse.js';
import { DEFAULT_ROOM_ID, isValidRoomId } from './rooms.js';

const INVITE_QUERY_KEYS = ['host', 'spot', 'landmark', 'x', 'z', 'floor', 'yaw'];

function roundCoord(value) {
  return Math.round(value * 100) / 100;
}

export { parseInviteSearch, sanitizeInvitePayload };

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
  includeLocation = true,
}) {
  const url = new URL(pathname || '/', origin);
  const params = new URLSearchParams();
  if (isValidRoomId(roomId) && roomId !== DEFAULT_ROOM_ID) {
    params.set('room', roomId);
  }
  if (includeLocation) {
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
  }
  const query = params.toString();
  url.search = query ? `?${query}` : '';
  return url.href;
}

export function buildLandmarkUrl({ origin, pathname = '/', roomId, landmarkId, spotId }) {
  const url = new URL(pathname || '/', origin);
  const params = new URLSearchParams();
  if (isValidRoomId(roomId)) {
    params.set('room', roomId);
  }
  const validLandmark = parseSpotId(landmarkId ?? spotId);
  if (validLandmark) {
    params.set('landmark', validLandmark);
  }
  const query = params.toString();
  url.search = query ? `?${query}` : '';
  return url.href;
}

export function stripInviteParams(href) {
  const url = new URL(href);
  for (const key of INVITE_QUERY_KEYS) {
    url.searchParams.delete(key);
  }
  return `${url.pathname}${url.search}${url.hash}`;
}

export {
  buildCalendarInviteIcs,
  buildGoogleCalendarUrl,
  formatCalendarFilename,
  getNextHalfHourDate,
} from './invite-calendar.js';
