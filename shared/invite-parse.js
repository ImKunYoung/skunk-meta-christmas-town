const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SPOT_ID_RE = /^[a-z0-9-]{1,64}$/;
export const MAX_COORD = 2000;
export const MAX_FLOOR = 500;

function parseFiniteNumber(raw, maxAbs = Infinity) {
  if (raw === null || raw === undefined) return undefined;
  if (typeof raw === 'string' && raw.trim() === '') return undefined;
  const num = Number(raw);
  if (!Number.isFinite(num) || Math.abs(num) > maxAbs) return undefined;
  return num;
}

export function parseUuid(raw) {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  return UUID_RE.test(trimmed) ? trimmed : undefined;
}

export function parseSpotId(raw) {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  return SPOT_ID_RE.test(trimmed) ? trimmed : undefined;
}

export function parseInviteSearch(search) {
  if (typeof search !== 'string' || !search) return null;
  const params = new URLSearchParams(search);
  return sanitizeInvitePayload({
    hostId: params.get('host'),
    spotId: parseSpotId(params.get('landmark')) ?? params.get('spot'),
    x: params.get('x'),
    north: params.get('z'),
    floor: params.get('floor'),
    angle: params.get('yaw'),
  });
}

export function sanitizeInvitePayload(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const hostId = parseUuid(raw.hostId);
  const spotId = parseSpotId(raw.spotId) ?? parseSpotId(raw.landmarkId);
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
