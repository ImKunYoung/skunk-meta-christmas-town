export function parseSavedDesktopAlerts(raw) {
  return raw === 'on';
}

export function formatTabTitle(baseTitle, unreadCount = 0) {
  const title = typeof baseTitle === 'string' ? baseTitle : '';
  const count = Number.isFinite(unreadCount) ? Math.max(0, Math.floor(unreadCount)) : 0;
  return count > 0 ? `(${count}) ${title}` : title;
}

function getNotificationApi(win) {
  if (!win || typeof win.Notification !== 'function') return null;
  return win.Notification;
}

export function createBackgroundAlertController({
  doc = typeof document !== 'undefined' ? document : null,
  win = typeof window !== 'undefined' ? window : null,
  storageKey = 'coco.desktopAlerts',
  readStorage = () => null,
  writeStorage = () => {},
  getBaseTitle = () => '',
  t = (key) => key,
  onReplayRing = () => {},
  onReplayGather = () => {},
  onReplayFollowInvite = () => {},
  onLocateVisitor = () => {},
  onOpenChat = () => {},
} = {}) {
  let backgroundChatCount = 0;
  let backgroundRingCount = 0;
  let pendingMissedRing = null;
  let pendingMissedGather = null;
  let pendingMissedFollowInvite = null;
  let desktopAlertsPreferred = parseSavedDesktopAlerts(readStorage(storageKey));
  let permissionRequestInFlight = false;
  let lastStatusKind = null;
  const activeNotifications = new Set();

  function getNotificationState() {
    const api = getNotificationApi(win);
    if (!api) return 'unsupported';
    const perm = api.permission;
    if (perm === 'granted' || perm === 'denied' || perm === 'default') return perm;
    return 'default';
  }

  function isDesktopAlertsActive() {
    return desktopAlertsPreferred && getNotificationState() === 'granted';
  }

  function getTotalUnread() {
    return backgroundChatCount + backgroundRingCount;
  }

  function syncDocumentTitle() {
    if (!doc) return;
    doc.title = formatTabTitle(getBaseTitle(), getTotalUnread());
  }

  function closeActiveNotifications() {
    for (const notification of Array.from(activeNotifications)) {
      activeNotifications.delete(notification);
      try {
        notification.close?.();
      } catch {}
    }
  }

  function dispatchNotification({ title, body, tag, onClick }) {
    const NotificationCtor = getNotificationApi(win);
    if (!NotificationCtor || !isDesktopAlertsActive()) return null;
    try {
      const options = {};
      if (body) options.body = body;
      if (tag) options.tag = tag;
      const notification = new NotificationCtor(title, options);
      activeNotifications.add(notification);
      const cleanup = () => {
        activeNotifications.delete(notification);
      };
      notification.onclose = cleanup;
      notification.onclick = () => {
        activeNotifications.delete(notification);
        try {
          win?.focus?.();
        } catch {}
        try {
          notification.close?.();
        } catch {}
        onClick?.();
      };
      return notification;
    } catch {
      return null;
    }
  }

  function recordBackgroundChat({
    id = '',
    name = '',
    text = '',
    dm = false,
    hasSelfMention = false,
    hasGroupMention = false,
    groupMentionKind = null,
    quietMode = false,
    status = 'active',
    chatAlertsEnabled = true,
    isMuted = false,
    isBlocked = false,
  } = {}) {
    if (!doc?.hidden || isBlocked) return false;
    const doNotDisturb = Boolean(quietMode) || status === 'busy';
    if (isMuted && (dm || !hasSelfMention || !chatAlertsEnabled || doNotDisturb)) return false;
    backgroundChatCount += 1;
    syncDocumentTitle();

    if (!doNotDisturb && chatAlertsEnabled && (dm || hasSelfMention || hasGroupMention)) {
      const senderKey = id || name || 'unknown';
      const kind = isMuted ? 'mention' : dm ? 'dm' : hasSelfMention ? 'mention' : 'group-mention';
      const titleKey =
        kind === 'dm'
          ? 'notify.dmTitle'
          : kind === 'mention'
            ? 'notify.mentionTitle'
            : groupMentionKind === 'nearby'
              ? 'notify.groupMentionNearbyTitle'
              : 'notify.groupMentionRoomTitle';
      const title = t(titleKey, { name });
      dispatchNotification({
        title,
        body: text,
        tag: `coco-${kind}-${senderKey}`,
        onClick: () => {
          backgroundChatCount = 0;
          syncDocumentTitle();
          onOpenChat();
        },
      });
    }
    return true;
  }

  function recordBackgroundAlert(
    { quietMode = false, status = 'active', isBlocked = false, area = '' } = {},
    { senderId = '', senderName = '', kind, titleKey, detailKey, fallbackKey, missed, onClick },
  ) {
    const doNotDisturb = Boolean(quietMode) || status === 'busy';
    if (!doc?.hidden || doNotDisturb || isBlocked) return false;
    backgroundRingCount += 1;
    if (kind === 'ring') pendingMissedRing = missed;
    else if (kind === 'follow_invite') pendingMissedFollowInvite = missed;
    else pendingMissedGather = missed;
    syncDocumentTitle();

    const senderKey = senderId || senderName || 'unknown';
    dispatchNotification({
      title: t(titleKey, { name: senderName }),
      body: area ? t(detailKey, { area }) : t(fallbackKey),
      tag: `coco-${kind}-${senderKey}`,
      onClick: () => {
        if (kind === 'ring') pendingMissedRing = null;
        else if (kind === 'follow_invite') pendingMissedFollowInvite = null;
        else pendingMissedGather = null;
        backgroundRingCount = 0;
        syncDocumentTitle();
        onClick();
      },
    });
    return true;
  }

  function recordBackgroundRing(opts = {}) {
    const { fromId = '', fromName = '', rawArea = '', x, north, floor } = opts;
    return recordBackgroundAlert(opts, {
      senderId: fromId,
      senderName: fromName,
      kind: 'ring',
      titleKey: 'ring.incomingTitle',
      detailKey: 'ring.incomingDetail',
      fallbackKey: 'notify.ringBodyFallback',
      missed: { fromId, fromName, rawArea, x, north, floor },
      onClick: () => {
        if (fromId) onLocateVisitor(fromId);
      },
    });
  }

  function recordBackgroundGather(opts = {}) {
    const { hostId = '', hostName = '', spotId = null, rawArea = '', x, north, floor } = opts;
    const missed = { hostId, hostName, spotId, rawArea, x, north, floor };
    return recordBackgroundAlert(opts, {
      senderId: hostId,
      senderName: hostName,
      kind: 'gather',
      titleKey: 'gather.inviteTitle',
      detailKey: 'gather.inviteDetail',
      fallbackKey: 'gather.inviteDetailFallback',
      missed,
      onClick: () => onReplayGather(missed),
    });
  }

  function recordBackgroundFollowInvite(opts = {}) {
    const { fromId = '', fromName = '', rawArea = '', x, north, floor } = opts;
    const missed = { fromId, fromName, rawArea, x, north, floor };
    return recordBackgroundAlert(opts, {
      senderId: fromId,
      senderName: fromName,
      kind: 'follow_invite',
      titleKey: 'followInvite.incomingTitle',
      detailKey: 'followInvite.incomingDetail',
      fallbackKey: 'followInvite.incomingDetailFallback',
      missed,
      onClick: () => onReplayFollowInvite(missed),
    });
  }

  function handleVisibilityChange({
    hidden = Boolean(doc?.hidden),
    chatOpen = false,
    quietMode = false,
    status = 'active',
    isBlocked = () => false,
  } = {}) {
    if (hidden) return { replayedRing: false, replayedGather: false, replayedFollowInvite: false };
    closeActiveNotifications();
    const missed = pendingMissedRing;
    pendingMissedRing = null;
    const missedGather = pendingMissedGather;
    pendingMissedGather = null;
    const missedFollowInvite = pendingMissedFollowInvite;
    pendingMissedFollowInvite = null;
    let replayedRing = false;
    let replayedGather = false;
    let replayedFollowInvite = false;
    const doNotDisturb = Boolean(quietMode) || status === 'busy';
    if (missed && !doNotDisturb && !(missed.fromId && isBlocked(missed.fromId))) {
      onReplayRing(missed);
      replayedRing = true;
    }
    if (missedGather && !doNotDisturb && !(missedGather.hostId && isBlocked(missedGather.hostId))) {
      onReplayGather(missedGather);
      replayedGather = true;
    }
    if (
      missedFollowInvite &&
      !doNotDisturb &&
      !(missedFollowInvite.fromId && isBlocked(missedFollowInvite.fromId))
    ) {
      onReplayFollowInvite(missedFollowInvite);
      replayedFollowInvite = true;
    }
    backgroundRingCount = 0;
    if (chatOpen) {
      backgroundChatCount = 0;
    }
    syncDocumentTitle();
    return { replayedRing, replayedGather, replayedFollowInvite };
  }

  function clearChatUnread({ hidden = Boolean(doc?.hidden) } = {}) {
    if (hidden) return;
    backgroundChatCount = 0;
    backgroundRingCount = 0;
    syncDocumentTitle();
  }

  function clearPendingMissedRing() {
    pendingMissedRing = null;
    pendingMissedGather = null;
    pendingMissedFollowInvite = null;
  }

  function getUiState() {
    const perm = getNotificationState();
    if (perm === 'unsupported') {
      return {
        enabled: false,
        disabled: true,
        state: 'unsupported',
        statusKey: 'hud.desktopAlertsUnsupported',
        tone: 'warning',
      };
    }
    if (perm === 'denied') {
      return {
        enabled: false,
        disabled: false,
        state: 'blocked',
        statusKey: 'hud.desktopAlertsBlocked',
        tone: 'warning',
      };
    }
    if (perm === 'granted' && desktopAlertsPreferred) {
      return {
        enabled: true,
        disabled: false,
        state: 'on',
        statusKey: null,
        tone: null,
      };
    }
    return {
      enabled: false,
      disabled: false,
      state: 'off',
      statusKey: lastStatusKind === 'dismissed' ? 'hud.desktopAlertsDismissed' : null,
      tone: lastStatusKind === 'dismissed' ? 'warning' : null,
    };
  }

  async function toggleDesktopAlerts() {
    const api = getNotificationApi(win);
    if (!api) {
      desktopAlertsPreferred = false;
      writeStorage(storageKey, 'off');
      return {
        ...getUiState(),
        announceKey: 'hud.desktopAlertsUnsupported',
      };
    }

    const perm = getNotificationState();
    if (perm === 'denied') {
      desktopAlertsPreferred = false;
      writeStorage(storageKey, 'off');
      return {
        ...getUiState(),
        announceKey: 'hud.desktopAlertsBlocked',
      };
    }

    if (perm === 'granted') {
      lastStatusKind = null;
      desktopAlertsPreferred = !desktopAlertsPreferred;
      writeStorage(storageKey, desktopAlertsPreferred ? 'on' : 'off');
      return {
        ...getUiState(),
        announceKey: desktopAlertsPreferred
          ? 'hud.desktopAlertsEnabledAnnounce'
          : 'hud.desktopAlertsDisabledAnnounce',
      };
    }

    if (permissionRequestInFlight) {
      return { ...getUiState(), announceKey: null };
    }

    permissionRequestInFlight = true;
    try {
      let result = 'default';
      if (typeof api.requestPermission === 'function') {
        try {
          result = await api.requestPermission();
        } catch {
          result = 'default';
        }
      }
      if (result === 'granted') {
        lastStatusKind = null;
        desktopAlertsPreferred = true;
        writeStorage(storageKey, 'on');
        return {
          ...getUiState(),
          announceKey: 'hud.desktopAlertsEnabledAnnounce',
        };
      }
      desktopAlertsPreferred = false;
      writeStorage(storageKey, 'off');
      if (result === 'denied') {
        lastStatusKind = 'blocked';
        return {
          ...getUiState(),
          announceKey: 'hud.desktopAlertsBlocked',
        };
      }
      lastStatusKind = 'dismissed';
      return {
        ...getUiState(),
        announceKey: 'hud.desktopAlertsDismissed',
      };
    } finally {
      permissionRequestInFlight = false;
    }
  }

  function reset() {
    backgroundChatCount = 0;
    backgroundRingCount = 0;
    pendingMissedRing = null;
    pendingMissedGather = null;
    pendingMissedFollowInvite = null;
    closeActiveNotifications();
    syncDocumentTitle();
  }

  return {
    isDesktopAlertsActive,
    getTotalUnread,
    getUiState,
    syncDocumentTitle,
    recordBackgroundChat,
    recordBackgroundRing,
    recordBackgroundGather,
    recordBackgroundFollowInvite,
    handleVisibilityChange,
    clearChatUnread,
    clearPendingMissedRing,
    toggleDesktopAlerts,
    reset,
  };
}
