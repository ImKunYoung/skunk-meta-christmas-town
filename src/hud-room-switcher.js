import {
  DEFAULT_ROOM_ID,
  isAutoOverflowRoom,
  isOverflowRoomId,
  normalizeRoomId,
} from '../shared/rooms.js';
import { t } from './i18n-core.js';
import { createRoomChipReconciler, setRoomSlugErrorState } from './room-switcher.js';

function closeSocketGracefully(ws, sendLeave = false) {
  if (!ws) return;
  if (sendLeave && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify({ type: 'leave' }));
  }
  if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
    ws.close(1000);
  }
}

export function createHudRoomSwitcherController({
  switcherEl,
  summaryEl,
  labelEl,
  titleEl,
  formatRoomName,
  findNextOpenOverflowRoom,
  onSwitchRoom = null,
  onCancelReconnect = null,
  onClosePopover = null,
  onPromoteSocket = null,
  onFetchRoomOccupancy = null,
  onShowToast = null,
  onAnnounce = null,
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

  function isSwitching() {
    return Boolean(pendingSwitch);
  }

  function cancelPendingSwitch() {
    const pending = pendingSwitch;
    pendingSwitch = null;
    if (pending?.socket) {
      closeSocketGracefully(pending.socket, false);
    }
    renderStatus();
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
    cancelPendingSwitch();
    onCancelReconnect?.();
    switchTokenSeq += 1;
    const token = switchTokenSeq;
    const wsUrl = new URL('/room', window.location.href);
    if (normalized !== DEFAULT_ROOM_ID) {
      wsUrl.searchParams.set('room', normalized);
    }
    const connection = new WebSocket(wsUrl.href.replace(/^http/, 'ws'));
    connection.binaryType = 'arraybuffer';
    pendingSwitch = { targetRoomId: normalized, socket: connection, token };
    renderStatus();

    const isPending = () => pendingSwitch?.token === token && pendingSwitch.socket === connection;
    const cleanup = () => {
      connection.removeEventListener('open', onOpen);
      connection.removeEventListener('close', onClose);
      connection.removeEventListener('message', onMessage);
    };
    const fail = (rawMessage = null) => {
      cleanup();
      pendingSwitch = null;
      setError(rawMessage ? { rawMessage } : { key: 'room.switchFailed' });
      renderStatus();
      if (switcherEl?.open) onFetchRoomOccupancy?.();
      else onShowToast?.(t('room.switchSummary'), rawMessage || t('room.switchFailed'));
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

  function renderStatus() {
    if (!statusEl) return;
    const state = getState();
    const pendingTargetRoomId = pendingSwitch?.targetRoomId ?? state.pendingTargetRoomId ?? null;
    const { roomSummary, roomFetchFailed } = state;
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
    switchRoom(normalized);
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
    switchRoom,
    cancelPendingSwitch,
    isSwitching,
    handleRoomSwitched,
  };
}
