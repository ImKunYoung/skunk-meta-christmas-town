import { DEFAULT_ROOM_ID, isAutoOverflowRoom, isOverflowRoomId } from '../shared/rooms.js';

export function getRoomDotState(room) {
  if (!room) return 'open';
  if (room.players >= room.capacity) return 'full';
  if (room.players >= Math.ceil(room.capacity * 0.75)) return 'busy';
  return 'open';
}

export function deriveRoomOccupancySnapshot({
  roomSummary,
  activeRoomId,
  findNextOpenOverflowRoom = null,
  includeOverflow = true,
}) {
  const capacity = roomSummary.capacityPerRoom ?? 24;
  const rooms = roomSummary.rooms;
  const byId = new Map(rooms.map((r) => [r.id, r]));
  const current = byId.get(activeRoomId) ?? {
    id: activeRoomId,
    players: 0,
    capacity,
    isOverflow: isOverflowRoomId(activeRoomId),
  };
  const isFull = current.players >= current.capacity;
  const dotState = getRoomDotState(current);
  const nextOverflow =
    includeOverflow && isFull && isAutoOverflowRoom(activeRoomId)
      ? (findNextOpenOverflowRoom?.(roomSummary) ?? null)
      : null;
  const chipRooms = [...rooms];
  if (!byId.has(activeRoomId)) {
    chipRooms.push(current);
  }
  if (nextOverflow && !byId.has(nextOverflow.id) && nextOverflow.id !== activeRoomId) {
    chipRooms.push(nextOverflow);
  }
  return { capacity, byId, current, isFull, dotState, nextOverflow, chipRooms };
}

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
