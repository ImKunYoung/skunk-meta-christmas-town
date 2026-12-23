import { isAutoOverflowRoom, isOverflowRoomId, normalizeRoomId } from '../shared/rooms.js';
import { t } from './i18n-core.js';
import { createRoomChipReconciler, setRoomSlugErrorState } from './room-switcher.js';

export function createHudRoomSwitcherController({
  switcherEl,
  summaryEl,
  labelEl,
  titleEl,
  formatRoomName,
  findNextOpenOverflowRoom,
  onSwitchRoom,
  getState,
}) {
  const byIdEl = (id) => switcherEl?.querySelector(`#${id}`) ?? null;
  const dotEl = byIdEl('hud-room-dot');
  const totalMetaEl = byIdEl('hud-room-total-meta');
  const listEl = byIdEl('hud-room-list');
  const statusEl = byIdEl('hud-room-status');
  const errorEl = byIdEl('hud-room-error');
  const formEl = byIdEl('hud-room-custom-form');
  const inputEl = byIdEl('hud-room-slug-input');
  const applyEl = byIdEl('hud-room-slug-apply');
  let errorState = null;

  const chipReconciler = createRoomChipReconciler({
    roomList: listEl,
    focusFallback: summaryEl,
    onSelect: (roomId) => {
      onSwitchRoom(roomId, { clearCustomInput: true });
    },
    formatRoomName,
    getFullLabel: () => t('room.chipFull'),
  });

  function resolveErrorMessage(state) {
    if (!state) return null;
    if (state.rawMessage) return state.rawMessage;
    if (state.key) return t(state.key, state.vars ?? null);
    return null;
  }

  function setError({ key = null, vars = null, rawMessage = null } = {}) {
    errorState = key || rawMessage ? { key, vars, rawMessage } : null;
    setRoomSlugErrorState({
      input: inputEl,
      errorEl,
      message: resolveErrorMessage(errorState),
    });
  }

  function clearError() {
    setError();
  }

  function clearInput() {
    if (inputEl) inputEl.value = '';
  }

  function renderStatus() {
    if (!statusEl) return;
    const { pendingTargetRoomId, roomSummary, roomFetchFailed } = getState();
    const switching = Boolean(pendingTargetRoomId);
    if (applyEl) applyEl.disabled = switching;
    if (switching) {
      statusEl.textContent = t('room.switchingTo', {
        room: formatRoomName(pendingTargetRoomId),
      });
      statusEl.hidden = false;
    } else if (!roomSummary && switcherEl?.open) {
      statusEl.textContent = roomFetchFailed ? t('room.unavailable') : t('room.checking');
      statusEl.hidden = false;
    } else {
      statusEl.hidden = true;
      statusEl.textContent = '';
    }
  }

  function render() {
    const { activeRoomId, roomSummary, roomFetchFailed } = getState();
    const label = formatRoomName(activeRoomId);
    if (labelEl) labelEl.textContent = label;
    if (titleEl) titleEl.textContent = label;
    if (summaryEl) {
      summaryEl.setAttribute('aria-label', t('room.hudTriggerAria', { room: label }));
    }
    if (dotEl) {
      if (!roomSummary) {
        dotEl.dataset.state = roomFetchFailed && switcherEl?.open ? 'offline' : 'open';
      } else {
        const current = roomSummary.rooms.find((r) => r.id === activeRoomId);
        if (current && current.players >= current.capacity) {
          dotEl.dataset.state = 'full';
        } else if (current && current.players >= Math.ceil(current.capacity * 0.75)) {
          dotEl.dataset.state = 'busy';
        } else {
          dotEl.dataset.state = 'open';
        }
      }
    }
    renderStatus();
    if (errorState) {
      setRoomSlugErrorState({
        input: inputEl,
        errorEl,
        message: resolveErrorMessage(errorState),
      });
    }
    if (!listEl) return;
    if (!roomSummary) {
      if (totalMetaEl) totalMetaEl.hidden = true;
      return;
    }
    const capacity = roomSummary.capacityPerRoom ?? 24;
    const byId = new Map(roomSummary.rooms.map((r) => [r.id, r]));
    const current = byId.get(activeRoomId) ?? {
      id: activeRoomId,
      players: 0,
      capacity,
      isOverflow: isOverflowRoomId(activeRoomId),
    };
    if (totalMetaEl) {
      totalMetaEl.textContent =
        roomSummary.rooms.length > 1
          ? t('room.totalOnline', {
              total: roomSummary.totalPlayers,
              rooms: roomSummary.rooms.length,
            })
          : t('room.occupancyOnline', {
              players: current.players,
              capacity: current.capacity,
            });
      totalMetaEl.hidden = false;
    }
    const chipRooms = [...roomSummary.rooms];
    if (!byId.has(activeRoomId)) chipRooms.push(current);
    if (current.players >= current.capacity && isAutoOverflowRoom(activeRoomId)) {
      const nextOverflow = findNextOpenOverflowRoom(roomSummary);
      if (nextOverflow && !byId.has(nextOverflow.id) && nextOverflow.id !== activeRoomId) {
        chipRooms.push(nextOverflow);
      }
    }
    chipReconciler.render(chipRooms, activeRoomId);
  }

  formEl?.addEventListener('submit', (event) => {
    event.preventDefault();
    const normalized = normalizeRoomId(inputEl.value);
    if (!normalized) {
      setError({ key: 'room.customInvalid' });
      inputEl.focus();
      return;
    }
    inputEl.value = normalized;
    onSwitchRoom(normalized);
  });

  inputEl?.addEventListener('input', () => {
    if (!errorEl.hidden || inputEl.hasAttribute('aria-invalid')) {
      clearError();
    }
  });

  render();

  return {
    render,
    renderStatus,
    setError,
    clearError,
    clearInput,
  };
}
