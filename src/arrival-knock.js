import { setFieldErrorState } from './field-error.js';
import { setElementDisabled, setElementHidden } from './focus.js';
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
  visitorNameInput = null,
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
    setElementDisabled(entryButton, !isWorldLoaded());
    setElementHidden(knockCancelButton, true, {
      candidates: [entryButton, roomPasscodeInput, visitorNameInput],
    });
    if (showCancelledStatus) {
      entryStatus.classList.remove('is-error');
      setEntryStatus('knock.cancelledStatus');
      announcer.announcePolite(t('knock.cancelledStatus'));
    }
  }

  function start({ roomId, name, passcode = '', note = '' }) {
    cancel({ sendCancel: true, showCancelledStatus: false });
    const roomLabel = formatRoomName(roomId);
    setElementHidden(knockCancelButton, false);
    setElementDisabled(entryButton, true, {
      candidates: [knockCancelButton, roomPasscodeInput, visitorNameInput],
    });
    entryStatus.classList.remove('is-error');
    setEntryStatus('knock.waitingStatus', { room: roomLabel });
    announcer.announcePolite(t('knock.waitingStatus', { room: roomLabel }));

    const finishWithError = (statusKey, vars = null, { focusPasscode = false } = {}) => {
      setElementDisabled(entryButton, !isWorldLoaded());
      if (focusPasscode && roomPasscodeField && roomPasscodeInput) {
        setElementHidden(roomPasscodeField, false);
        roomPasscodeField.dataset.required = '1';
      }
      setElementHidden(knockCancelButton, true, {
        candidates: focusPasscode
          ? [roomPasscodeInput, entryButton, visitorNameInput]
          : [entryButton, roomPasscodeInput, visitorNameInput],
      });
      entryStatus.classList.add('is-error');
      setEntryStatus(statusKey, vars);
      announcer.announcePolite(t(statusKey, vars));
      if (focusPasscode && roomPasscodeField && roomPasscodeInput) {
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
      note,
      onAdmitted: (admissionToken) => {
        setElementHidden(knockCancelButton, true, {
          candidates: [entryButton, roomPasscodeInput, visitorNameInput],
        });
        onAdmitted?.(admissionToken);
      },
      onDenied: (packet) => {
        const reason = typeof packet?.reason === 'string' ? packet.reason.trim() : '';
        if (reason) {
          finishWithError('knock.deniedWithReasonStatus', { room: roomLabel, reason });
        } else {
          finishWithError('knock.deniedStatus', { room: roomLabel });
        }
      },
      onExpired: ({ reason }) => {
        const key = reason === 'room_closed' ? 'knock.roomClosedStatus' : 'knock.expiredStatus';
        finishWithError(key, { room: roomLabel });
        fetchRoomOccupancy?.();
      },
      onRoomNotLocked: () => {
        setElementHidden(knockCancelButton, true, {
          candidates: [entryButton, roomPasscodeInput, visitorNameInput],
        });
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
