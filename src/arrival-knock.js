import { setFieldErrorState } from './field-error.js';
import { t } from './i18n-core.js';
import { createKnockSession } from './knock-session.js';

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
  const knockSession = createKnockSession();

  function cancel({ sendCancel = true, showCancelledStatus = false } = {}) {
    if (!knockSession.cancel({ sendCancel })) return;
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

    const finishWithError = (statusKey, vars = null, { focusPasscode = false } = {}) => {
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

    knockSession.start({
      roomId,
      name,
      passcode,
      onAdmitted: (admissionToken) => {
        if (knockCancelButton) knockCancelButton.hidden = true;
        onAdmitted?.(admissionToken);
      },
      onDenied: () => {
        finishWithError('knock.deniedStatus', { room: roomLabel });
      },
      onExpired: ({ reason }) => {
        const key = reason === 'room_closed' ? 'knock.roomClosedStatus' : 'knock.expiredStatus';
        finishWithError(key, { room: roomLabel });
        fetchRoomOccupancy?.();
      },
      onRoomNotLocked: () => {
        if (knockCancelButton) knockCancelButton.hidden = true;
        onRoomUnlocked?.();
      },
      onError: ({ code }) => {
        if (code === 'passcode_required' || code === 'invalid_passcode') {
          finishWithError(
            code === 'invalid_passcode' ? 'knock.invalidPasscode' : 'knock.passcodeRequired',
            null,
            { focusPasscode: true },
          );
        } else {
          finishWithError(KNOCK_ERROR_KEYS[code] ?? 'status.unreachable');
        }
      },
      onClose: () => {
        finishWithError('status.connectionLost');
      },
    });
  }

  return {
    start,
    cancel,
    isPending: () => knockSession.isPending(),
  };
}
