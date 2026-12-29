import { setFieldErrorState } from './field-error.js';
import { t } from './i18n-core.js';
import { closeRoomSocketGracefully, openRoomWebSocket } from './room-occupancy.js';

const KNOCK_ERROR_KEYS = {
  kicked_by_host: 'knock.kickedByHost',
  room_full: 'status.roomFull',
  knock_rate_limited: 'knock.rateLimited',
  knock_denied_cooldown: 'knock.deniedCooldown',
  knock_queue_full: 'knock.queueFull',
  room_not_found: 'knock.roomNotFound',
  ip_connection_limit: 'status.ipConnectionLimit',
  invalid_name: 'status.invalidName',
};

export function createArrivalKnockController({
  entryButton,
  entryStatus,
  knockCancelButton,
  roomPasscodeField,
  roomPasscodeInput,
  roomPasscodeError,
  announcer,
  formatRoomName,
  setEntryStatus,
  isWorldLoaded,
  fetchRoomOccupancy,
  onAdmitted,
  onRoomUnlocked,
}) {
  let pending = null;

  function cancel({ sendCancel = true, showCancelledStatus = false } = {}) {
    const active = pending;
    if (!active) return;
    pending = null;
    active.cleanup();
    if (sendCancel && active.socket.readyState === WebSocket.OPEN) {
      active.socket.send(JSON.stringify({ type: 'knock_cancel' }));
    }
    closeRoomSocketGracefully(active.socket, false);
    if (knockCancelButton) knockCancelButton.hidden = true;
    entryButton.disabled = !isWorldLoaded();
    if (showCancelledStatus) {
      entryStatus.classList.remove('is-error');
      setEntryStatus('knock.cancelledStatus');
      announcer.announcePolite(t('knock.cancelledStatus'));
    }
  }

  function start({ roomId, name, passcode = '' }) {
    cancel({ sendCancel: true, showCancelledStatus: false });
    const roomLabel = formatRoomName(roomId);
    entryButton.disabled = true;
    entryStatus.classList.remove('is-error');
    setEntryStatus('knock.waitingStatus', { room: roomLabel });
    if (knockCancelButton) knockCancelButton.hidden = false;
    announcer.announcePolite(t('knock.waitingStatus', { room: roomLabel }));

    const knockSocket = openRoomWebSocket(roomId);
    const cleanup = () => {
      knockSocket.removeEventListener('open', onOpen);
      knockSocket.removeEventListener('message', onMessage);
      knockSocket.removeEventListener('close', onClose);
    };
    const isCurrent = () => pending?.socket === knockSocket;
    const finishWithError = (statusKey, vars = null, { focusPasscode = false } = {}) => {
      cleanup();
      pending = null;
      if (knockCancelButton) knockCancelButton.hidden = true;
      entryButton.disabled = !isWorldLoaded();
      entryStatus.classList.add('is-error');
      setEntryStatus(statusKey, vars);
      announcer.announcePolite(t(statusKey, vars));
      if (focusPasscode && roomPasscodeField && roomPasscodeInput) {
        roomPasscodeField.hidden = false;
        roomPasscodeField.dataset.required = '1';
        setFieldErrorState({
          input: roomPasscodeInput,
          errorEl: roomPasscodeError,
          message: t(statusKey, vars),
          announcer,
        });
        roomPasscodeInput.focus({ preventScroll: true });
      }
    };
    const onOpen = () => {
      if (!isCurrent()) {
        cleanup();
        closeRoomSocketGracefully(knockSocket, false);
        return;
      }
      const payload = { type: 'knock', name };
      if (passcode) payload.passcode = passcode;
      knockSocket.send(JSON.stringify(payload));
    };
    const onMessage = (event) => {
      if (!isCurrent() || event.data instanceof ArrayBuffer) return;
      let packet;
      try {
        packet = JSON.parse(event.data);
      } catch {
        return;
      }
      if (packet.type === 'knock_admitted' && packet.admissionToken) {
        cleanup();
        pending = null;
        if (knockCancelButton) knockCancelButton.hidden = true;
        closeRoomSocketGracefully(knockSocket, false);
        onAdmitted?.(packet.admissionToken);
      } else if (packet.type === 'knock_denied') {
        closeRoomSocketGracefully(knockSocket, false);
        finishWithError('knock.deniedStatus', { room: roomLabel });
      } else if (packet.type === 'knock_expired') {
        closeRoomSocketGracefully(knockSocket, false);
        const key =
          packet.reason === 'room_closed' ? 'knock.roomClosedStatus' : 'knock.expiredStatus';
        finishWithError(key, { room: roomLabel });
        fetchRoomOccupancy?.();
      } else if (packet.type === 'error') {
        closeRoomSocketGracefully(knockSocket, false);
        if (packet.code === 'room_not_locked') {
          cleanup();
          pending = null;
          if (knockCancelButton) knockCancelButton.hidden = true;
          onRoomUnlocked?.();
        } else if (packet.code === 'passcode_required' || packet.code === 'invalid_passcode') {
          finishWithError(
            packet.code === 'invalid_passcode' ? 'knock.invalidPasscode' : 'knock.passcodeRequired',
            null,
            { focusPasscode: true },
          );
        } else {
          finishWithError(KNOCK_ERROR_KEYS[packet.code] ?? 'status.unreachable');
        }
      }
    };
    const onClose = () => {
      if (isCurrent()) {
        finishWithError('status.connectionLost');
      }
    };
    pending = { socket: knockSocket, cleanup };
    knockSocket.addEventListener('open', onOpen);
    knockSocket.addEventListener('message', onMessage);
    knockSocket.addEventListener('close', onClose);
  }

  return {
    start,
    cancel,
    isPending: () => Boolean(pending),
  };
}
