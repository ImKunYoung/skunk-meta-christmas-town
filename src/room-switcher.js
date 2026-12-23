function reconcileChildren(parent, desiredNodes, doc) {
  if (!parent.childNodes || typeof parent.insertBefore !== 'function') {
    parent.replaceChildren?.(...desiredNodes);
    return;
  }
  const desiredSet = new Set(desiredNodes);
  for (const child of Array.from(parent.childNodes)) {
    if (!desiredSet.has(child)) {
      if (typeof child.remove === 'function') child.remove();
      else parent.removeChild(child);
    }
  }
  for (let i = 0; i < desiredNodes.length; i++) {
    const node = desiredNodes[i];
    const current = parent.childNodes[i] ?? null;
    if (current === node) continue;
    const active = doc?.activeElement ?? null;
    const nodeHadFocus =
      Boolean(active) &&
      (active === node || (typeof node.contains === 'function' && node.contains(active)));
    parent.insertBefore(node, current);
    if (nodeHadFocus && doc?.activeElement !== active && typeof active.focus === 'function') {
      active.focus({ preventScroll: true });
    }
  }
}

function findAdjacentEntry(previousKeys, focusedKey, nextMap) {
  const idx = previousKeys.indexOf(focusedKey);
  if (idx === -1) return null;
  for (let i = idx + 1; i < previousKeys.length; i++) {
    const entry = nextMap.get(previousKeys[i]);
    if (entry) return entry;
  }
  for (let i = idx - 1; i >= 0; i--) {
    const entry = nextMap.get(previousKeys[i]);
    if (entry) return entry;
  }
  return null;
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
