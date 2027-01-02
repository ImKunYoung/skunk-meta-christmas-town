import { projectVisitorAvailability } from '../shared/presence.js';

export const FOLLOW_INVITE_TOAST_TTL_MS = 60_000;

export default function createFollowInviteController(input) {
  const opts = Array.isArray(input)
    ? {
        getSelf: input[0],
        getOthers: () => input[1],
        blockedPeers: input[2],
        getSocket: input[3],
        isQuietMode: input[4],
        getWayfinding: input[5],
        t: input[6],
        localizeRegion: input[7],
        showToast: input[8],
        markLocalActivity: input[9],
        requestTeleport: input[10],
        handleIncomingAlert: input[11],
        bg: input[12],
        onSyncPeer: input[13],
      }
    : input;
  const {
    getSelf = opts.self,
    getOthers = opts.others ? () => opts.others : undefined,
    blockedPeers = opts.blocked,
    getSocket = opts.sock,
    isQuietMode = opts.quiet,
    getWayfinding = opts.wf,
    t,
    localizeRegion = opts.loc,
    showToast = opts.toast,
    markLocalActivity = opts.act,
    requestTeleport = opts.tp,
    handleIncomingAlert = opts.alert,
    recordBackgroundFollowInvite = opts.bg
      ? (args) => {
          void opts.bg().then((ctrl) => ctrl?.recordBackgroundFollowInvite(args));
        }
      : null,
    onSyncPeer = opts.sync,
    setTimeoutFn = setTimeout,
    clearTimeoutFn = clearTimeout,
    setIntervalFn = setInterval,
    clearIntervalFn = clearInterval,
    nowFn = () => Date.now(),
  } = opts;
  const cooldownUntil = new Map();
  const cooldownTimers = new Map();
  let cooldownTickInterval = null;

  function stopCooldownIntervalIfEmpty() {
    if (cooldownUntil.size === 0 && cooldownTickInterval !== null) {
      clearIntervalFn(cooldownTickInterval);
      cooldownTickInterval = null;
    }
  }

  function ensureCooldownInterval() {
    if (cooldownTickInterval !== null || cooldownUntil.size === 0) return;
    cooldownTickInterval = setIntervalFn(() => {
      for (const targetId of [...cooldownUntil.keys()]) {
        if (getCooldownRemaining(targetId) <= 0) {
          clearCooldown(targetId);
        }
        onSyncPeer?.(targetId);
      }
      stopCooldownIntervalIfEmpty();
    }, 1000);
    if (cooldownTickInterval && typeof cooldownTickInterval.unref === 'function') {
      cooldownTickInterval.unref();
    }
  }

  function getCooldownRemaining(targetId) {
    if (!targetId) return 0;
    const until = cooldownUntil.get(targetId) ?? 0;
    const remaining = until - nowFn();
    if (remaining <= 0) {
      if (until > 0) cooldownUntil.delete(targetId);
      return 0;
    }
    return remaining;
  }

  function clearCooldown(targetId) {
    if (!targetId) return;
    cooldownUntil.delete(targetId);
    const timer = cooldownTimers.get(targetId);
    if (timer !== undefined) {
      clearTimeoutFn(timer);
      cooldownTimers.delete(targetId);
    }
    stopCooldownIntervalIfEmpty();
  }

  function clearAllCooldowns() {
    cooldownUntil.clear();
    for (const timer of cooldownTimers.values()) {
      clearTimeoutFn(timer);
    }
    cooldownTimers.clear();
    if (cooldownTickInterval !== null) {
      clearIntervalFn(cooldownTickInterval);
      cooldownTickInterval = null;
    }
  }

  function setCooldown(targetId, durationMs) {
    if (!targetId || !(durationMs > 0)) return;
    const clampedMs = Math.ceil(durationMs);
    cooldownUntil.set(targetId, nowFn() + clampedMs);
    const existingTimer = cooldownTimers.get(targetId);
    if (existingTimer !== undefined) clearTimeoutFn(existingTimer);
    const timer = setTimeoutFn(() => {
      cooldownTimers.delete(targetId);
      cooldownUntil.delete(targetId);
      stopCooldownIntervalIfEmpty();
      onSyncPeer?.(targetId);
    }, clampedMs + 30);
    if (timer && typeof timer.unref === 'function') {
      timer.unref();
    }
    cooldownTimers.set(targetId, timer);
    ensureCooldownInterval();
    onSyncPeer?.(targetId);
  }

  function sendPacket(payload) {
    const socket = getSocket?.();
    if (socket?.readyState !== WebSocket.OPEN) return false;
    socket.send(JSON.stringify(payload));
    return true;
  }

  function requestFollowInvite(targetId) {
    const self = getSelf?.();
    if (!self || !targetId) return;
    if (getSocket?.()?.readyState !== WebSocket.OPEN) return;
    if (Boolean(isQuietMode?.()) || self.status === 'busy') {
      showToast(
        t('followInvite.senderUnavailableTitle'),
        t('followInvite.senderUnavailableDetail'),
      );
      return;
    }
    const live = getOthers?.()?.get(targetId);
    if (!live || !projectVisitorAvailability(live, { blockedPeers }).canRing) return;
    if (getCooldownRemaining(targetId) > 0) return;
    markLocalActivity?.();
    sendPacket({ type: 'follow_invite', targetId });
  }

  function sendResponse(fromId, action) {
    if (!fromId) return;
    sendPacket({ type: 'follow_invite_response', fromId, action });
  }

  function resolveUnavailableDetail(unavailableReason) {
    if (unavailableReason === 'quiet') return t('teleport.targetQuietDetail');
    if (unavailableReason === 'busy') return t('teleport.targetBusyDetail');
    return t('teleport.targetUnavailableDetail');
  }

  function showFollowInviteToast({
    fromId = '',
    fromName = '',
    rawArea = '',
    x,
    north,
    ttlMs = FOLLOW_INVITE_TOAST_TTL_MS,
  } = {}) {
    const self = getSelf?.();
    const others = getOthers?.();
    const area = rawArea ? localizeRegion(rawArea).location : '';
    const live = fromId ? others?.get(fromId) : null;
    const targetX = live ? live.x : Number.isFinite(x) ? x : null;
    const targetNorth = live ? live.north : Number.isFinite(north) ? north : null;
    const distance =
      self && targetX !== null && targetNorth !== null
        ? Math.round(Math.hypot(targetX - self.x, targetNorth - self.north))
        : null;
    const detail =
      area && distance !== null
        ? t('followInvite.incomingDetailWithDistance', { area, distance })
        : area
          ? t('followInvite.incomingDetail', { area })
          : t('followInvite.incomingDetailFallback');
    const actions = [];
    if (fromId) {
      actions.push({
        label: t('follow.action'),
        ariaLabel: t('follow.actionAria', { name: fromName }),
        onAction: () => {
          const current = getOthers?.()?.get(fromId);
          if (!current) {
            showToast(t('followInvite.unavailableTitle'), t('followInvite.offlineDetail'));
            return;
          }
          const availability = projectVisitorAvailability(current, { blockedPeers });
          if (!availability.canFollow) {
            showToast(
              t('followInvite.unavailableTitle'),
              resolveUnavailableDetail(availability.unavailableReason),
            );
            return;
          }
          const wfOrPromise = getWayfinding?.();
          const startWith = (wf) => {
            if (!wf?.startFollowing) return;
            const livePeer = getOthers?.()?.get(fromId);
            if (!livePeer || !projectVisitorAvailability(livePeer, { blockedPeers }).canFollow) {
              return;
            }
            if (wf.startFollowing(fromId)) sendResponse(fromId, 'follow');
          };
          if (wfOrPromise && typeof wfOrPromise.then === 'function') {
            void wfOrPromise.then(startWith);
          } else {
            startWith(wfOrPromise);
          }
        },
        secondary: false,
      });
      actions.push({
        label: t('teleport.jumpTo'),
        ariaLabel: t('teleport.jumpToAria', { name: fromName }),
        onAction: () => {
          const current = getOthers?.()?.get(fromId);
          if (!current) {
            showToast(t('teleport.rejectedTitle'), t('teleport.playerUnavailableDetail'));
            return;
          }
          const availability = projectVisitorAvailability(current, { blockedPeers });
          if (!availability.canJump) {
            showToast(
              t('teleport.rejectedTitle'),
              resolveUnavailableDetail(availability.unavailableReason),
            );
            return;
          }
          requestTeleport({ targetType: 'player', playerId: fromId, followInviteFromId: fromId });
        },
        secondary: true,
      });
    }
    const toastDurationMs =
      Number.isFinite(ttlMs) && ttlMs > 0 ? Math.ceil(ttlMs) : FOLLOW_INVITE_TOAST_TTL_MS;
    showToast(t('followInvite.incomingTitle', { name: fromName }), detail, {
      iconId: 'icon-bell',
      actions: actions.length > 0 ? actions : null,
      onDismiss: fromId ? () => sendResponse(fromId, 'decline') : null,
      durationMs: toastDurationMs,
      autoDismiss: true,
      key: fromId ? `follow-invite:${fromId}` : 'follow-invite',
      scope: 'room',
    });
  }

  function handleSocketPacket(packet) {
    if (!packet || typeof packet.type !== 'string') return;
    if (packet.type === 'follow_invite') {
      handleIncomingAlert(packet, {
        senderIdField: 'fromId',
        senderNameField: 'fromName',
        resolveArea: (rawArea) => (rawArea ? localizeRegion(rawArea).location : ''),
        recordBackground: ({ senderId, senderName, ...rest }) =>
          recordBackgroundFollowInvite?.({ fromId: senderId, fromName: senderName, ...rest }),
        showVisible: ({ senderId, senderName, rawArea }) =>
          showFollowInviteToast({
            fromId: senderId,
            fromName: senderName,
            rawArea,
            x: packet.x,
            north: packet.north,
            ttlMs: packet.ttlMs,
          }),
      });
      return;
    }
    if (packet.type === 'follow_invite_sent') {
      setCooldown(packet.targetId, packet.cooldownMs ?? 15_000);
      showToast(t('followInvite.sentTitle', { name: packet.targetName || '' }));
      return;
    }
    if (packet.type === 'follow_invite_rejected') {
      if (packet.reason === 'cooldown') {
        if (packet.targetId && packet.retryAfterMs > 0) {
          setCooldown(packet.targetId, packet.retryAfterMs);
        }
        const seconds = Math.max(1, Math.ceil((packet.retryAfterMs ?? 1000) / 1000));
        showToast(t('followInvite.cooldownTitle'), t('followInvite.cooldownDetail', { seconds }));
        return;
      }
      if (packet.reason === 'sender_unavailable') {
        showToast(
          t('followInvite.senderUnavailableTitle'),
          t('followInvite.senderUnavailableDetail'),
        );
        return;
      }
      const detail =
        packet.reason === 'player_not_found'
          ? t('followInvite.offlineDetail')
          : t('followInvite.unavailableDetail');
      showToast(t('followInvite.unavailableTitle'), detail);
      return;
    }
    if (packet.type === 'follow_invite_response') {
      const responderName = packet.byName || '';
      if (packet.action === 'follow') {
        showToast(t('followInvite.acceptedFollowTitle', { name: responderName }));
      } else if (packet.action === 'jump') {
        showToast(t('followInvite.acceptedJumpTitle', { name: responderName }));
      } else if (packet.action === 'decline') {
        showToast(t('followInvite.declinedTitle', { name: responderName }));
      }
      return;
    }
    if (packet.type === 'follow_invite_response_expired') {
      if (packet.action === 'decline') return;
      showToast(t('followInvite.expiredTitle'), t('followInvite.expiredDetail'));
    }
  }

  return {
    getCooldownRemaining,
    clearCooldown,
    clearAllCooldowns,
    requestFollowInvite,
    showFollowInviteToast,
    handleSocketPacket,
    cd: getCooldownRemaining,
    clr: clearCooldown,
    clrAll: clearAllCooldowns,
    req: requestFollowInvite,
    show: showFollowInviteToast,
    pkt: handleSocketPacket,
  };
}

export { createFollowInviteController };
