import {
  applyRoomParam,
  DEFAULT_ROOM_ID,
  isAutoOverflowRoom,
  isOverflowRoomId,
} from '../shared/rooms.js';

export function syncArrivalPasscodeField(field, hasPasscode) {
  if (field) {
    field.hidden = !(field.dataset.required === '1' || Boolean(hasPasscode));
  }
}

export function resetArrivalPasscodeField(field, input) {
  if (field) {
    field.hidden = true;
    delete field.dataset.required;
  }
  if (input) input.value = '';
}

export function syncRoomUrl(roomId) {
  try {
    window.history.replaceState(null, '', applyRoomParam(window.location.href, roomId));
  } catch {
    // Ignore history errors in restricted browsing contexts.
  }
}

export function findNextOpenOverflowRoom(summary) {
  if (!summary) return null;
  const byId = new Map(summary.rooms.map((r) => [r.id, r]));
  const maxSearch = (summary.maxRooms ?? 8) + 16;
  for (let n = 2; n <= maxSearch; n++) {
    const id = `${DEFAULT_ROOM_ID}-${n}`;
    const existing = byId.get(id);
    if (existing) {
      if (existing.players < existing.capacity) return existing;
      continue;
    }
    if (summary.rooms.length < (summary.maxRooms ?? 8)) {
      return { id, players: 0, capacity: summary.capacityPerRoom ?? 24, isOverflow: true };
    }
  }
  return null;
}

export function getRoomDotState(room) {
  if (!room) return 'open';
  if (room.locked) return 'locked';
  if (room.players >= room.capacity) return 'full';
  if (room.players >= Math.ceil(room.capacity * 0.75)) return 'busy';
  return 'open';
}

export function deriveRoomOccupancySnapshot({
  roomSummary,
  activeRoomId,
  findNextOpenOverflowRoom = null,
  includeOverflow = true,
  localOccupancy = null,
  roomSettings = null,
}) {
  const capacity = roomSummary.capacityPerRoom ?? 24;
  const rooms = roomSummary.rooms;
  const byId = new Map(rooms.map((r) => [r.id, r]));
  const summaryCurrent = byId.get(activeRoomId);
  const baseCurrent = summaryCurrent ?? {
    id: activeRoomId,
    players: 0,
    capacity,
    isOverflow: isOverflowRoomId(activeRoomId),
  };
  const current =
    localOccupancy || roomSettings
      ? {
          ...baseCurrent,
          ...(Number.isFinite(localOccupancy?.players) && localOccupancy.players >= 0
            ? { players: localOccupancy.players }
            : null),
          ...(localOccupancy?.occupantPreview?.length
            ? { occupantPreview: localOccupancy.occupantPreview }
            : null),
          ...(roomSettings
            ? {
                locked: Boolean(roomSettings.locked),
                hasPasscode: Boolean(roomSettings.hasPasscode),
                unlisted: Boolean(roomSettings.unlisted),
              }
            : null),
        }
      : baseCurrent;
  const isFull = current.players >= current.capacity;
  const dotState = getRoomDotState(current);
  const nextOverflow =
    includeOverflow && isFull && isAutoOverflowRoom(activeRoomId)
      ? (findNextOpenOverflowRoom?.(roomSummary) ?? null)
      : null;
  const chipRooms =
    summaryCurrent && current !== summaryCurrent
      ? rooms.map((r) => (r.id === activeRoomId ? current : r))
      : [...rooms];
  if (!byId.has(activeRoomId)) {
    chipRooms.push(current);
  }
  if (nextOverflow && !byId.has(nextOverflow.id) && nextOverflow.id !== activeRoomId) {
    chipRooms.push(nextOverflow);
  }
  return { capacity, byId, current, isFull, dotState, nextOverflow, chipRooms };
}

export { deriveSavedRoomChips } from './saved-rooms.js';

export function buildRoomWebSocketUrl(roomId, baseHref = window.location.href) {
  const wsUrl = new URL('/room', baseHref);
  if (roomId && roomId !== DEFAULT_ROOM_ID) {
    wsUrl.searchParams.set('room', roomId);
  }
  return wsUrl.href.replace(/^http/, 'ws');
}

export function openRoomWebSocket(
  roomId,
  { baseHref = window.location.href, WebSocketImpl = WebSocket } = {},
) {
  const connection = new WebSocketImpl(buildRoomWebSocketUrl(roomId, baseHref));
  connection.binaryType = 'arraybuffer';
  return connection;
}

export function closeRoomSocketGracefully(ws, sendLeave = false) {
  if (!ws) return;
  const openState = ws.OPEN ?? WebSocket.OPEN;
  const connectingState = ws.CONNECTING ?? WebSocket.CONNECTING;
  if (sendLeave && ws.readyState === openState) {
    ws.send(JSON.stringify({ type: 'leave' }));
  }
  if (ws.readyState === openState || ws.readyState === connectingState) {
    ws.close(1000);
  }
}

export function startEarlyRoomJoin({
  roomId,
  name,
  invite = null,
  homeSpotId = null,
  passcode = '',
  admissionToken = '',
  unlisted = false,
  baseHref = window.location.href,
  WebSocketImpl = WebSocket,
}) {
  const connection = openRoomWebSocket(roomId, { baseHref, WebSocketImpl });
  const openState = connection.OPEN ?? WebSocketImpl.OPEN ?? 1;
  const payload = { type: 'join', name };
  if (invite) {
    payload.invite = invite;
  } else if (typeof homeSpotId === 'string' && homeSpotId.trim()) {
    payload.homeSpotId = homeSpotId.trim();
  }
  if (unlisted) payload.unlisted = true;
  if (passcode) payload.passcode = passcode;
  if (admissionToken) payload.admissionToken = admissionToken;
  const bufferedEvents = [];
  let attached = false;
  let disposed = false;
  let joinSent = false;

  const sendJoin = () => {
    if (disposed || joinSent) return;
    if (connection.readyState !== openState) return;
    joinSent = true;
    connection.send(JSON.stringify(payload));
  };

  const onOpen = () => {
    if (disposed) {
      closeRoomSocketGracefully(connection, false);
      return;
    }
    sendJoin();
  };

  const onMessage = (event) => {
    if (disposed || attached) return;
    bufferedEvents.push({ type: 'message', data: event.data });
  };

  const onClose = (event) => {
    if (disposed || attached) return;
    bufferedEvents.push({ type: 'close', code: event?.code, reason: event?.reason });
  };

  const detachListeners = () => {
    connection.removeEventListener?.('open', onOpen);
    connection.removeEventListener?.('message', onMessage);
    connection.removeEventListener?.('close', onClose);
  };

  connection.addEventListener('open', onOpen);
  connection.addEventListener('message', onMessage);
  connection.addEventListener('close', onClose);

  if (connection.readyState === openState) {
    sendJoin();
  }

  return {
    connection,
    attach() {
      if (attached || disposed) {
        return { connection, joinSent, admissionToken, bufferedEvents: [] };
      }
      attached = true;
      detachListeners();
      return {
        connection,
        joinSent,
        admissionToken,
        bufferedEvents: bufferedEvents.splice(0, bufferedEvents.length),
      };
    },
    dispose() {
      if (attached || disposed) return;
      disposed = true;
      detachListeners();
      bufferedEvents.length = 0;
      closeRoomSocketGracefully(connection, false);
    },
  };
}
