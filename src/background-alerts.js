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
  onLocateVisitor = () => {},
  onOpenChat = () => {},
} = {}) {
  let backgroundChatCount = 0;
  let backgroundRingCount = 0;
  let pendingMissedRing = null;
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
    quietMode = false,
    chatAlertsEnabled = true,
    isBlocked = false,
  } = {}) {
    if (!doc?.hidden || isBlocked) return false;
    backgroundChatCount += 1;
    syncDocumentTitle();

    if (!quietMode && chatAlertsEnabled && (dm || hasSelfMention)) {
      const senderKey = id || name || 'unknown';
      const kind = dm ? 'dm' : 'mention';
      const title = t(dm ? 'notify.dmTitle' : 'notify.mentionTitle', { name });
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

  function recordBackgroundRing({
    fromId = '',
    fromName = '',
    rawArea = '',
    area = '',
    x,
    north,
    floor,
    quietMode = false,
    isBlocked = false,
  } = {}) {
    if (!doc?.hidden || quietMode || isBlocked) return false;
    backgroundRingCount += 1;
    pendingMissedRing = { fromId, fromName, rawArea, x, north, floor };
    syncDocumentTitle();

    const senderKey = fromId || fromName || 'unknown';
    const title = t('ring.incomingTitle', { name: fromName });
    const body = area ? t('ring.incomingDetail', { area }) : t('notify.ringBodyFallback');
    dispatchNotification({
      title,
      body,
      tag: `coco-ring-${senderKey}`,
      onClick: () => {
        pendingMissedRing = null;
        backgroundRingCount = 0;
        syncDocumentTitle();
        if (fromId) onLocateVisitor(fromId);
      },
    });
    return true;
  }

  function handleVisibilityChange({
    hidden = Boolean(doc?.hidden),
    chatOpen = false,
    quietMode = false,
    isBlocked = () => false,
  } = {}) {
    if (hidden) return { replayedRing: false };
    closeActiveNotifications();
    const missed = pendingMissedRing;
    pendingMissedRing = null;
    let replayedRing = false;
    if (missed && !quietMode && !(missed.fromId && isBlocked(missed.fromId))) {
      onReplayRing(missed);
      replayedRing = true;
    }
    backgroundRingCount = 0;
    if (chatOpen) {
      backgroundChatCount = 0;
    }
    syncDocumentTitle();
    return { replayedRing };
  }

  function clearChatUnread({ hidden = Boolean(doc?.hidden) } = {}) {
    if (hidden) return;
    backgroundChatCount = 0;
    backgroundRingCount = 0;
    syncDocumentTitle();
  }

  function clearPendingMissedRing() {
    pendingMissedRing = null;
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
        result = await new Promise((resolve) => {
          try {
            const maybePromise = api.requestPermission((legacyResult) => {
              resolve(legacyResult);
            });
            if (maybePromise && typeof maybePromise.then === 'function') {
              maybePromise.then(resolve, () => resolve('default'));
            }
          } catch {
            resolve('default');
          }
        });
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
    closeActiveNotifications();
    syncDocumentTitle();
  }

  return {
    getNotificationState,
    isDesktopAlertsActive,
    getTotalUnread,
    getUiState,
    syncDocumentTitle,
    recordBackgroundChat,
    recordBackgroundRing,
    handleVisibilityChange,
    clearChatUnread,
    clearPendingMissedRing,
    toggleDesktopAlerts,
    reset,
  };
}
