import { DEFAULT_ROOM_ID, isAutoOverflowRoom, isOverflowRoomId } from '../shared/rooms.js';
import { findAdjacentEntry, reconcileChildren } from './focus.js';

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

export function setFieldErrorState({ input, errorEl, message }) {
  if (message) {
    if (errorEl) {
      errorEl.textContent = message;
      errorEl.hidden = false;
    }
    if (input) {
      input.setAttribute('aria-invalid', 'true');
      if (errorEl?.id) {
        input.setAttribute('aria-describedby', errorEl.id);
      }
    }
    return;
  }

  if (errorEl) {
    errorEl.hidden = true;
    errorEl.textContent = '';
  }
  if (input) {
    input.removeAttribute('aria-invalid');
    input.removeAttribute('aria-describedby');
  }
}

export const setRoomSlugErrorState = setFieldErrorState;

export function createRoomChipReconciler({
  roomList,
  focusFallback = null,
  onSelect,
  formatRoomName,
  getFullLabel,
  doc = typeof document !== 'undefined' ? document : null,
}) {
  const chipMap = new Map();
  let previousKeys = [];

  function render(chipRooms, activeRoomId) {
    if (!roomList || !doc) return;

    const activeEl = doc.activeElement ?? null;
    const wasFocusedInList = Boolean(
      activeEl && typeof roomList.contains === 'function' && roomList.contains(activeEl),
    );
    let focusedKey = null;
    if (wasFocusedInList) {
      for (const [id, entry] of chipMap) {
        if (
          entry.chip === activeEl ||
          (typeof entry.chip.contains === 'function' && entry.chip.contains(activeEl))
        ) {
          focusedKey = id;
          break;
        }
      }
    }

    const nextIds = new Set();
    const nextOrder = [];
    const desiredNodes = [];

    for (const r of chipRooms) {
      if (!r || nextIds.has(r.id)) continue;
      nextIds.add(r.id);
      nextOrder.push(r.id);

      let entry = chipMap.get(r.id);
      if (!entry) {
        const chip = doc.createElement('button');
        chip.type = 'button';
        chip.className = 'room-chip';
        const labelSpan = doc.createElement('span');
        const countSpan = doc.createElement('span');
        countSpan.className = 'room-chip-count';
        chip.append(labelSpan, countSpan);
        const roomId = r.id;
        chip.addEventListener('click', () => onSelect?.(roomId));
        entry = { chip, labelSpan, countSpan };
        chipMap.set(r.id, entry);
      }

      const isActive = r.id === activeRoomId;
      const isFull = r.players >= r.capacity;
      entry.chip.classList.toggle('is-active', isActive);
      entry.chip.classList.toggle('is-full', isFull);
      const pressed = String(isActive);
      if (entry.chip.getAttribute('aria-pressed') !== pressed) {
        entry.chip.setAttribute('aria-pressed', pressed);
      }

      const labelText = formatRoomName(r.id);
      if (entry.labelSpan.textContent !== labelText) {
        entry.labelSpan.textContent = labelText;
      }

      const countText = isFull
        ? `${r.players}/${r.capacity} · ${getFullLabel()}`
        : `${r.players}/${r.capacity}`;
      if (entry.countSpan.textContent !== countText) {
        entry.countSpan.textContent = countText;
      }

      desiredNodes.push(entry.chip);
    }

    reconcileChildren(roomList, desiredNodes, doc);

    for (const [id] of chipMap) {
      if (!nextIds.has(id)) chipMap.delete(id);
    }

    if (wasFocusedInList) {
      if (focusedKey !== null && chipMap.has(focusedKey)) {
        if (doc.activeElement !== activeEl && typeof activeEl.focus === 'function') {
          activeEl.focus({ preventScroll: true });
        }
      } else {
        const adjacentChip =
          (focusedKey !== null
            ? findAdjacentEntry(previousKeys, focusedKey, chipMap)?.chip
            : null) ??
          chipMap.values().next().value?.chip ??
          null;
        const fallbackEl = typeof focusFallback === 'function' ? focusFallback() : focusFallback;
        const target = adjacentChip ?? fallbackEl;
        if (target && typeof target.focus === 'function') {
          target.focus({ preventScroll: true });
        }
      }
    }

    previousKeys = nextOrder;
  }

  return { render };
}
