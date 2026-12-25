import { isAutoOverflowRoom, normalizeRoomId } from '../shared/rooms.js';
import { setRoomSlugErrorState } from './field-error.js';
import { t } from './i18n-core.js';
import {
  closeRoomSocketGracefully,
  deriveRoomOccupancySnapshot,
  openRoomWebSocket,
} from './room-occupancy.js';
import { createRoomChipReconciler } from './room-switcher.js';

export function createHudRoomSwitcherController({
  switcherEl,
  summaryEl,
  labelEl,
  titleEl,
  formatRoomName,
  findNextOpenOverflowRoom,
  onSwitchRoom = null,
  onCancelReconnect = null,
  onSwitchFailed = null,
  onClosePopover = null,
  onPromoteSocket = null,
  onFetchRoomOccupancy = null,
  onShowToast = null,
  onAnnounce = null,
  announcer = null,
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
  let pendingSwitch = null;
  let switchTokenSeq = 0;

  const chipReconciler = createRoomChipReconciler({
    roomList: listEl,
    focusFallback: summaryEl,
    onSelect: (roomId) => {
      switchRoom(roomId, { clearCustomInput: true });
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

  function setError({ key = null, vars = null, rawMessage = null, announce = true } = {}) {
    errorState = key || rawMessage ? { key, vars, rawMessage } : null;
    setRoomSlugErrorState({
      input: inputEl,
      errorEl,
      message: resolveErrorMessage(errorState),
      announcer,
      dedupeKey: 'hud-room-error',
      announce,
    });
  }

  function clearError() {
    setError();
  }

  function clearInput() {
    if (inputEl) inputEl.value = '';
  }

  function isSwitching() {
    return Boolean(pendingSwitch);
  }

  function cancelPendingSwitch({ notifyFailure = true } = {}) {
    const pending = pendingSwitch;
    pendingSwitch = null;
    pending?.cleanup?.();
    if (pending?.socket) {
      closeRoomSocketGracefully(pending.socket, false);
    }
    renderStatus();
    if (pending && notifyFailure) {
      onSwitchFailed?.();
    }
  }

  function switchRoom(nextRoomId, { clearCustomInput = false } = {}) {
    if (onSwitchRoom) {
      onSwitchRoom(nextRoomId, { clearCustomInput });
      return true;
    }
    const { hasSelf, sessionName, activeRoomId, roomSummary } = getState();
    if (!hasSelf || !sessionName) return false;
    const normalized = normalizeRoomId(nextRoomId);
    if (!normalized) {
      setError({ key: 'room.customInvalid' });
      return false;
    }
    clearError();
    if (clearCustomInput) clearInput();
    if (normalized === activeRoomId) {
      cancelPendingSwitch();
      onClosePopover?.();
      return true;
    }
    if (roomSummary && !isAutoOverflowRoom(normalized)) {
      const target = roomSummary.rooms.find((r) => r.id === normalized);
      if (target && target.players >= target.capacity) {
        setError({
          key: 'room.customFullNotice',
          vars: {
            room: formatRoomName(normalized),
            players: target.players,
            capacity: target.capacity,
          },
        });
        return false;
      }
    }
    cancelPendingSwitch({ notifyFailure: false });
    onCancelReconnect?.();
    switchTokenSeq += 1;
    const token = switchTokenSeq;
    const connection = openRoomWebSocket(normalized);
    const cleanup = () => {
      connection.removeEventListener('open', onOpen);
      connection.removeEventListener('close', onClose);
      connection.removeEventListener('message', onMessage);
    };
    pendingSwitch = { targetRoomId: normalized, socket: connection, token, cleanup };
    renderStatus();

    const isPending = () => pendingSwitch?.token === token && pendingSwitch.socket === connection;
    const fail = (rawMessage = null) => {
      cleanup();
      pendingSwitch = null;
      setError(rawMessage ? { rawMessage } : { key: 'room.switchFailed' });
      renderStatus();
      if (switcherEl?.open) onFetchRoomOccupancy?.();
      else onShowToast?.(t('room.switchSummary'), rawMessage || t('room.switchFailed'));
      onSwitchFailed?.();
    };
    const onOpen = () => {
      if (!isPending()) {
        cleanup();
        connection.close();
        return;
      }
      connection.send(JSON.stringify({ type: 'join', name: sessionName }));
    };
    const onClose = () => {
      if (isPending()) fail();
    };
    const onMessage = (event) => {
      if (!isPending() || event.data instanceof ArrayBuffer) return;
      const packet = JSON.parse(event.data);
      if (packet.type === 'welcome') {
        cleanup();
        pendingSwitch = null;
        onPromoteSocket?.(connection, normalized, packet);
      } else if (packet.type === 'error') {
        cleanup();
        connection.close();
        fail(packet.message || null);
      }
    };
    connection.addEventListener('open', onOpen);
    connection.addEventListener('close', onClose);
    connection.addEventListener('message', onMessage);
    return true;
  }

  function handleRoomSwitched({ roomId, autoOverflowed }) {
    clearInput();
    clearError();
    render();
    const roomTitle = formatRoomName(roomId);
    onShowToast?.(
      autoOverflowed
        ? t('toast.overflowJoinedTitle', { room: roomTitle })
        : t('toast.roomSwitchedTitle', { room: roomTitle }),
      autoOverflowed ? t('toast.overflowJoinedDetail') : t('toast.roomSwitchedDetail'),
    );
    onAnnounce?.(t('toast.roomSwitchedTitle', { room: roomTitle }), 'room-switch');
  }

  function renderStatus({ announce = true } = {}) {
    if (!statusEl) return;
    const state = getState();
    const pendingTargetRoomId = pendingSwitch?.targetRoomId ?? state.pendingTargetRoomId ?? null;
    const { roomSummary, roomFetchFailed } = state;
    const switching = Boolean(pendingTargetRoomId);
    if (applyEl) applyEl.disabled = switching;
    let statusText = '';
    if (switching) {
      statusText = t('room.switchingTo', {
        room: formatRoomName(pendingTargetRoomId),
      });
    } else if (!roomSummary && switcherEl?.open) {
      statusText = roomFetchFailed ? t('room.unavailable') : t('room.checking');
    }
    if (statusText) {
      statusEl.textContent = statusText;
      statusEl.hidden = false;
      if (announce) {
        announcer?.announcePolite(statusText, { dedupeKey: 'hud-room-status' });
      }
    } else {
      statusEl.hidden = true;
      statusEl.textContent = '';
      announcer?.resetKey('hud-room-status');
    }
  }

  function render({ announce = true } = {}) {
    const { activeRoomId, roomSummary, roomFetchFailed } = getState();
    const label = formatRoomName(activeRoomId);
    if (labelEl) labelEl.textContent = label;
    if (titleEl) titleEl.textContent = label;
    if (summaryEl) {
      summaryEl.setAttribute('aria-label', t('room.hudTriggerAria', { room: label }));
    }
    const snapshot =
      roomSummary && (dotEl || listEl)
        ? deriveRoomOccupancySnapshot({
            roomSummary,
            activeRoomId,
            findNextOpenOverflowRoom,
            includeOverflow: Boolean(listEl),
          })
        : null;
    if (dotEl) {
      if (!roomSummary) {
        dotEl.dataset.state = roomFetchFailed && switcherEl?.open ? 'offline' : 'open';
      } else {
        dotEl.dataset.state = snapshot.dotState;
      }
    }
    renderStatus({ announce });
    if (errorState) {
      setRoomSlugErrorState({
        input: inputEl,
        errorEl,
        message: resolveErrorMessage(errorState),
        announcer,
        dedupeKey: 'hud-room-error',
        announce: false,
      });
    }
    if (!listEl) return;
    if (!snapshot) {
      if (totalMetaEl) totalMetaEl.hidden = true;
      return;
    }
    const { current, chipRooms } = snapshot;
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
    switchRoom(normalized);
  });

  inputEl?.addEventListener('input', () => {
    if (!errorEl.hidden || inputEl.hasAttribute('aria-invalid')) {
      clearError();
    }
  });

  render({ announce: false });

  return {
    render,
    renderStatus,
    setError,
    clearError,
    clearInput,
    switchRoom,
    cancelPendingSwitch,
    isSwitching,
    handleRoomSwitched,
  };
}
