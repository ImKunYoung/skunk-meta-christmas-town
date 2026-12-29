import { findAdjacentEntry, reconcileChildren } from './focus.js';
import {
  deriveSavedRoomChips,
  loadSavedRooms,
  removeSavedRoomFromStorage,
  toggleFavoriteRoomInStorage,
} from './saved-rooms.js';

export function createRoomChipReconciler({
  roomList,
  focusFallback = null,
  onSelect,
  onToggleFavorite = null,
  onRemove = null,
  isFavorite = null,
  formatRoomName,
  getFullLabel,
  getLockedLabel = () => 'Locked',
  getPasscodeLabel = () => 'Passcode required',
  getUnlistedLabel = () => 'Unlisted',
  getStarLabel = (roomName, starred) =>
    starred ? `Unfavorite ${roomName}` : `Favorite ${roomName}`,
  getRemoveLabel = (roomName) => `Remove ${roomName}`,
  doc = typeof document !== 'undefined' ? document : null,
}) {
  const hasActions = Boolean(onToggleFavorite || onRemove);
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
          entry.root === activeEl ||
          (typeof entry.root.contains === 'function' && entry.root.contains(activeEl))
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
        const unlistedBadgeSpan = doc.createElement('span');
        unlistedBadgeSpan.className = 'room-chip-badge is-unlisted';
        unlistedBadgeSpan.hidden = true;
        const lockedBadgeSpan = doc.createElement('span');
        lockedBadgeSpan.className = 'room-chip-badge is-locked';
        lockedBadgeSpan.hidden = true;
        const passcodeBadgeSpan = doc.createElement('span');
        passcodeBadgeSpan.className = 'room-chip-badge is-passcode';
        passcodeBadgeSpan.hidden = true;
        const countSpan = doc.createElement('span');
        countSpan.className = 'room-chip-count';
        headSpan.append(
          labelSpan,
          unlistedBadgeSpan,
          lockedBadgeSpan,
          passcodeBadgeSpan,
          countSpan,
        );
        const previewSpan = doc.createElement('span');
        previewSpan.className = 'room-chip-preview';
        previewSpan.hidden = true;
        chip.append(headSpan, previewSpan);
        const roomId = r.id;
        chip.addEventListener('click', () => onSelect?.(roomId));

        let root = chip;
        let starBtn = null;
        let removeBtn = null;
        if (hasActions) {
          root = doc.createElement('div');
          root.className = 'room-chip-item';
          if (onToggleFavorite) {
            starBtn = doc.createElement('button');
            starBtn.type = 'button';
            starBtn.className = 'room-chip-action room-chip-star';
            starBtn.addEventListener('click', () => onToggleFavorite(roomId));
            root.append(starBtn);
          }
          root.append(chip);
          if (onRemove) {
            removeBtn = doc.createElement('button');
            removeBtn.type = 'button';
            removeBtn.className = 'room-chip-action room-chip-remove';
            removeBtn.textContent = '×';
            removeBtn.addEventListener('click', () => onRemove(roomId));
            root.append(removeBtn);
          }
        }

        entry = {
          root,
          chip,
          starBtn,
          removeBtn,
          headSpan,
          labelSpan,
          unlistedBadgeSpan,
          lockedBadgeSpan,
          passcodeBadgeSpan,
          countSpan,
          previewSpan,
        };
        chipMap.set(r.id, entry);
      }

      const isActive = r.id === activeRoomId;
      const isFull = r.players >= r.capacity;
      const isUnlisted = Boolean(r.unlisted);
      const isLocked = Boolean(r.locked);
      const hasPasscode = Boolean(r.hasPasscode);
      const isIdle = Boolean(r.isIdle) || (r.players === 0 && !isActive && !isLocked);
      const starred =
        typeof isFavorite === 'function' ? Boolean(isFavorite(r.id, r)) : Boolean(r.isFavorite);

      entry.chip.classList.toggle('is-active', isActive);
      entry.chip.classList.toggle('is-full', isFull);
      entry.chip.classList.toggle('is-unlisted', isUnlisted);
      entry.chip.classList.toggle('is-locked', isLocked);
      entry.chip.classList.toggle('is-passcode', hasPasscode);
      entry.chip.classList.toggle('is-idle', isIdle);
      if (entry.root !== entry.chip) {
        entry.root.classList.toggle('is-active', isActive);
        entry.root.classList.toggle('is-full', isFull);
        entry.root.classList.toggle('is-unlisted', isUnlisted);
        entry.root.classList.toggle('is-locked', isLocked);
        entry.root.classList.toggle('is-passcode', hasPasscode);
        entry.root.classList.toggle('is-idle', isIdle);
      }
      const pressed = String(isActive);
      if (entry.chip.getAttribute('aria-pressed') !== pressed) {
        entry.chip.setAttribute('aria-pressed', pressed);
      }

      const labelText = formatRoomName(r.id);
      if (entry.labelSpan.textContent !== labelText) {
        entry.labelSpan.textContent = labelText;
      }

      if (entry.starBtn) {
        const starPressed = String(starred);
        if (entry.starBtn.getAttribute('aria-pressed') !== starPressed) {
          entry.starBtn.setAttribute('aria-pressed', starPressed);
        }
        entry.starBtn.classList.toggle('is-starred', starred);
        const starGlyph = starred ? '★' : '☆';
        if (entry.starBtn.textContent !== starGlyph) {
          entry.starBtn.textContent = starGlyph;
        }
        const starAria = getStarLabel(labelText, starred);
        if (entry.starBtn.getAttribute('aria-label') !== starAria) {
          entry.starBtn.setAttribute('aria-label', starAria);
        }
      }

      if (entry.removeBtn) {
        const removeAria = getRemoveLabel(labelText);
        if (entry.removeBtn.getAttribute('aria-label') !== removeAria) {
          entry.removeBtn.setAttribute('aria-label', removeAria);
        }
      }

      const unlistedText = isUnlisted ? getUnlistedLabel() : '';
      if (entry.unlistedBadgeSpan.textContent !== unlistedText) {
        entry.unlistedBadgeSpan.textContent = unlistedText;
      }
      entry.unlistedBadgeSpan.hidden = !isUnlisted;

      const lockedText = isLocked ? `🔒 ${getLockedLabel()}` : '';
      if (entry.lockedBadgeSpan.textContent !== lockedText) {
        entry.lockedBadgeSpan.textContent = lockedText;
      }
      entry.lockedBadgeSpan.hidden = !isLocked;

      const passcodeText = hasPasscode ? `🔑 ${getPasscodeLabel()}` : '';
      if (entry.passcodeBadgeSpan.textContent !== passcodeText) {
        entry.passcodeBadgeSpan.textContent = passcodeText;
      }
      entry.passcodeBadgeSpan.hidden = !hasPasscode;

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

      desiredNodes.push(entry.root);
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

export function createArrivalSavedRoomsController({
  savedSectionEl = null,
  favoritesGroupEl = null,
  favoritesListEl = null,
  recentGroupEl = null,
  recentListEl = null,
  roomList,
  focusFallback = null,
  getLocalStorage,
  onSelect,
  onChanged = null,
  formatRoomName,
  getFullLabel,
  getLockedLabel = () => 'Locked',
  getPasscodeLabel = () => 'Passcode required',
  getUnlistedLabel = () => 'Unlisted',
  getStarLabel,
  getRemoveLabel,
  doc = typeof document !== 'undefined' ? document : null,
}) {
  const byId = (id) => doc?.getElementById?.(id) ?? null;
  const savedSection = savedSectionEl ?? byId('room-saved-section');
  const favoritesGroup = favoritesGroupEl ?? byId('room-favorites-group');
  const favoritesList = favoritesListEl ?? byId('room-favorites-list');
  const recentGroup = recentGroupEl ?? byId('room-recent-group');
  const recentList = recentListEl ?? byId('room-recent-list');
  let savedRooms = loadSavedRooms(getLocalStorage?.());
  const firstChipButton = (container) => container?.querySelector?.('button') ?? null;

  function refresh() {
    savedRooms = loadSavedRooms(getLocalStorage?.());
    return savedRooms;
  }

  function isFavorite(roomId) {
    return savedRooms.favoriteRooms.includes(roomId);
  }

  function toggleFavorite(roomId) {
    savedRooms = toggleFavoriteRoomInStorage(getLocalStorage?.(), roomId);
    onChanged?.();
  }

  function removeSaved(roomId, options) {
    savedRooms = removeSavedRoomFromStorage(getLocalStorage?.(), roomId, options);
    onChanged?.();
  }

  const favoritesReconciler = favoritesList
    ? createRoomChipReconciler({
        roomList: favoritesList,
        focusFallback: () =>
          firstChipButton(recentList) ?? firstChipButton(roomList) ?? focusFallback,
        onSelect,
        onToggleFavorite: toggleFavorite,
        onRemove: (roomId) => removeSaved(roomId, { scope: 'all' }),
        isFavorite: () => true,
        formatRoomName,
        getFullLabel,
        getLockedLabel,
        getPasscodeLabel,
        getUnlistedLabel,
        getStarLabel,
        getRemoveLabel,
        doc,
      })
    : null;

  const recentReconciler = recentList
    ? createRoomChipReconciler({
        roomList: recentList,
        focusFallback: () =>
          firstChipButton(favoritesList) ?? firstChipButton(roomList) ?? focusFallback,
        onSelect,
        onToggleFavorite: toggleFavorite,
        onRemove: (roomId) => removeSaved(roomId, { scope: 'recent' }),
        isFavorite: () => false,
        formatRoomName,
        getFullLabel,
        getLockedLabel,
        getPasscodeLabel,
        getUnlistedLabel,
        getStarLabel,
        getRemoveLabel,
        doc,
      })
    : null;

  function render({ roomSummary = null, activeRoomId = null } = {}) {
    refresh();
    const { favoriteChips, recentChips } = deriveSavedRoomChips({
      roomSummary,
      favoriteRooms: savedRooms.favoriteRooms,
      recentRooms: savedRooms.recentRooms,
      activeRoomId,
    });
    favoritesReconciler?.render(favoriteChips, activeRoomId);
    recentReconciler?.render(recentChips, activeRoomId);
    if (favoritesGroup) {
      favoritesGroup.hidden = favoriteChips.length === 0;
    }
    if (recentGroup) {
      recentGroup.hidden = recentChips.length === 0;
    }
    if (savedSection) {
      savedSection.hidden = favoriteChips.length === 0 && recentChips.length === 0;
    }
  }

  return { render, isFavorite, toggleFavorite, removeSaved, refresh };
}
