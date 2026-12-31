import { closeRoomSocketGracefully, openRoomWebSocket } from './room-occupancy.js';

const KNOCK_NOTE_MAX_LENGTH = 120;

function sanitizeKnockNote(value) {
  if (typeof value !== 'string') return '';
  const cleaned = value.replace(/\s+/g, ' ').trim();
  if (!cleaned) return '';
  return cleaned.length > KNOCK_NOTE_MAX_LENGTH
    ? cleaned.slice(0, KNOCK_NOTE_MAX_LENGTH).trimEnd()
    : cleaned;
}

export function createKnockSession({
  openSocket = openRoomWebSocket,
  closeSocket = (socket) => closeRoomSocketGracefully(socket, false),
  closeStaleSocket = closeSocket,
} = {}) {
  let active = null;
  let sessionSeq = 0;

  function cancel({ sendCancel = true } = {}) {
    const current = active;
    if (!current) return false;
    active = null;
    current.cleanup();
    const openState = current.socket.OPEN ?? WebSocket.OPEN;
    if (sendCancel && current.socket.readyState === openState) {
      current.socket.send(JSON.stringify({ type: 'knock_cancel' }));
    }
    closeSocket(current.socket);
    return true;
  }

  function start({
    roomId,
    name,
    passcode = '',
    note = '',
    onPending = null,
    onAdmitted = null,
    onDenied = null,
    onExpired = null,
    onRoomNotLocked = null,
    onError = null,
    onClose = null,
  }) {
    cancel({ sendCancel: true });
    sessionSeq += 1;
    const token = sessionSeq;
    const socket = openSocket(roomId);
    const trimmedNote = sanitizeKnockNote(note);

    const cleanup = () => {
      socket.removeEventListener('open', onOpen);
      socket.removeEventListener('message', onMessage);
      socket.removeEventListener('close', onCloseEvent);
    };

    const isCurrent = () => active?.token === token && active.socket === socket;

    const finish = ({ close = false } = {}) => {
      cleanup();
      active = null;
      if (close) closeSocket(socket);
    };

    const onOpen = () => {
      if (!isCurrent()) {
        cleanup();
        closeStaleSocket(socket);
        return;
      }
      const payload = { type: 'knock', name };
      if (passcode) payload.passcode = passcode;
      if (trimmedNote) payload.note = trimmedNote;
      socket.send(JSON.stringify(payload));
    };

    const onMessage = (event) => {
      if (!isCurrent() || event.data instanceof ArrayBuffer) return;
      let packet;
      try {
        packet = JSON.parse(event.data);
      } catch {
        return;
      }
      if (!packet || typeof packet !== 'object') return;
      if (packet.type === 'knock_pending') {
        onPending?.({
          knockId: typeof packet.knockId === 'string' ? packet.knockId : null,
          roomId: typeof packet.roomId === 'string' ? packet.roomId : roomId,
          expiresAt: Number.isFinite(packet.expiresAt) ? packet.expiresAt : null,
          packet,
        });
      } else if (packet.type === 'knock_admitted' && packet.admissionToken) {
        finish({ close: true });
        onAdmitted?.(packet.admissionToken, packet);
      } else if (packet.type === 'knock_denied') {
        finish({ close: true });
        onDenied?.(packet);
      } else if (packet.type === 'knock_expired') {
        finish({ close: true });
        onExpired?.({ reason: packet.reason, packet });
      } else if (packet.type === 'error') {
        finish({ close: true });
        if (packet.code === 'room_not_locked') {
          onRoomNotLocked?.(packet);
        } else {
          onError?.({ code: packet.code, message: packet.message, packet });
        }
      }
    };

    const onCloseEvent = (event) => {
      if (!isCurrent()) return;
      finish({ close: false });
      onClose?.(event);
    };

    active = { roomId, passcode, socket, token, cleanup };
    socket.addEventListener('open', onOpen);
    socket.addEventListener('message', onMessage);
    socket.addEventListener('close', onCloseEvent);
  }

  return {
    start,
    cancel,
    isPending: () => Boolean(active),
    getTargetRoomId: () => active?.roomId ?? null,
    getActive: () => (active ? { roomId: active.roomId, passcode: active.passcode } : null),
  };
}
