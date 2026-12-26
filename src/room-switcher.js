import { findAdjacentEntry, reconcileChildren } from './focus.js';

export { setFieldErrorState, setRoomSlugErrorState } from './field-error.js';
export {
  buildRoomWebSocketUrl,
  closeRoomSocketGracefully,
  deriveRoomOccupancySnapshot,
  getRoomDotState,
  openRoomWebSocket,
} from './room-occupancy.js';

export function createRoomChipReconciler({
  roomList,
  focusFallback = null,
  onSelect,
  formatRoomName,
  getFullLabel,
  getLockedLabel = () => 'Locked',
  getPasscodeLabel = () => 'Passcode required',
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
        const headSpan = doc.createElement('span');
        headSpan.className = 'room-chip-head';
        const labelSpan = doc.createElement('span');
        labelSpan.className = 'room-chip-label';
        const badgeSpan = doc.createElement('span');
        badgeSpan.className = 'room-chip-badge';
        badgeSpan.hidden = true;
        const countSpan = doc.createElement('span');
        countSpan.className = 'room-chip-count';
        headSpan.append(labelSpan, badgeSpan, countSpan);
        const previewSpan = doc.createElement('span');
        previewSpan.className = 'room-chip-preview';
        previewSpan.hidden = true;
        chip.append(headSpan, previewSpan);
        const roomId = r.id;
        chip.addEventListener('click', () => onSelect?.(roomId));
        entry = { chip, headSpan, labelSpan, badgeSpan, countSpan, previewSpan };
        chipMap.set(r.id, entry);
      }

      const isActive = r.id === activeRoomId;
      const isFull = r.players >= r.capacity;
      const isLocked = Boolean(r.locked);
      const hasPasscode = Boolean(r.hasPasscode);
      entry.chip.classList.toggle('is-active', isActive);
      entry.chip.classList.toggle('is-full', isFull);
      entry.chip.classList.toggle('is-locked', isLocked);
      entry.chip.classList.toggle('is-passcode', hasPasscode);
      const pressed = String(isActive);
      if (entry.chip.getAttribute('aria-pressed') !== pressed) {
        entry.chip.setAttribute('aria-pressed', pressed);
      }

      const labelText = formatRoomName(r.id);
      if (entry.labelSpan.textContent !== labelText) {
        entry.labelSpan.textContent = labelText;
      }

      if (isLocked || hasPasscode) {
        const badgeText = isLocked ? `🔒 ${getLockedLabel()}` : `🔑 ${getPasscodeLabel()}`;
        if (entry.badgeSpan.textContent !== badgeText) {
          entry.badgeSpan.textContent = badgeText;
        }
        entry.badgeSpan.classList.toggle('is-locked', isLocked);
        entry.badgeSpan.classList.toggle('is-passcode', !isLocked && hasPasscode);
        entry.badgeSpan.hidden = false;
      } else {
        if (entry.badgeSpan.textContent !== '') {
          entry.badgeSpan.textContent = '';
        }
        entry.badgeSpan.classList.remove('is-locked', 'is-passcode');
        entry.badgeSpan.hidden = true;
      }

      const countText = isFull
        ? `${r.players}/${r.capacity} · ${getFullLabel()}`
        : `${r.players}/${r.capacity}`;
      if (entry.countSpan.textContent !== countText) {
        entry.countSpan.textContent = countText;
      }

      const previewNames = Array.isArray(r.occupantPreview)
        ? r.occupantPreview.filter((name) => typeof name === 'string' && name.trim()).slice(0, 4)
        : [];
      if (previewNames.length > 0) {
        const overflowCount =
          previewNames.length >= 4
            ? Math.max(
                0,
                (Number.isFinite(r.players) ? r.players : previewNames.length) -
                  previewNames.length,
              )
            : 0;
        const previewText =
          overflowCount > 0
            ? `${previewNames.join(', ')} +${overflowCount}`
            : previewNames.join(', ');
        if (entry.previewSpan.textContent !== previewText) {
          entry.previewSpan.textContent = previewText;
        }
        entry.previewSpan.hidden = false;
        entry.chip.classList.add('has-preview');
      } else {
        if (entry.previewSpan.textContent !== '') {
          entry.previewSpan.textContent = '';
        }
        entry.previewSpan.hidden = true;
        entry.chip.classList.remove('has-preview');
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
