export const DEFAULT_ROOM_ID = 'main';
export const ROOM_ID_RE = /^[a-z0-9-]{1,32}$/;
export const OVERFLOW_ROOM_RE = /^main-([2-9]|[1-9]\d+)$/;

export function isValidRoomId(value) {
  return typeof value === 'string' && ROOM_ID_RE.test(value);
}

export function normalizeRoomId(raw) {
  if (typeof raw !== 'string') return null;
  const normalized = raw.trim().toLowerCase();
  return ROOM_ID_RE.test(normalized) ? normalized : null;
}

export function isOverflowRoomId(id) {
  return typeof id === 'string' && OVERFLOW_ROOM_RE.test(id);
}

export function isAutoOverflowRoom(id) {
  return id === DEFAULT_ROOM_ID || isOverflowRoomId(id);
}

export function parseRoomSearch(search) {
  if (typeof search !== 'string' || !search) {
    return { roomId: DEFAULT_ROOM_ID, invalid: false, explicit: false };
  }
  const params = new URLSearchParams(search);
  if (!params.has('room')) {
    return { roomId: DEFAULT_ROOM_ID, invalid: false, explicit: false };
  }
  const raw = params.get('room') ?? '';
  if (!isValidRoomId(raw)) {
    return { roomId: null, invalid: true, explicit: true, raw };
  }
  return { roomId: raw, invalid: false, explicit: true };
}

export function applyRoomParam(href, roomId) {
  const url = new URL(href);
  if (isValidRoomId(roomId) && roomId !== DEFAULT_ROOM_ID) {
    url.searchParams.set('room', roomId);
  } else {
    url.searchParams.delete('room');
  }
  return `${url.pathname}${url.search}${url.hash}`;
}
