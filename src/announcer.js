const defaultScheduleFrame = (fn) => {
  if (typeof requestAnimationFrame === 'function') {
    return requestAnimationFrame(fn);
  }
  return setTimeout(fn, 0);
};

const defaultCancelFrame = (id) => {
  if (typeof cancelAnimationFrame === 'function') {
    cancelAnimationFrame(id);
    return;
  }
  clearTimeout(id);
};

export function createAnnouncer({
  politeEl = null,
  assertiveEl = null,
  scheduleFrame = defaultScheduleFrame,
  cancelFrame = defaultCancelFrame,
  now = () => Date.now(),
} = {}) {
  const channels = {
    polite: { el: politeEl, frameId: null },
    assertive: { el: assertiveEl, frameId: null },
  };
  const lastByKey = new Map();

  function announce(channelName, message, options = {}) {
    const channel = channels[channelName];
    if (!channel?.el) return false;

    const text = String(message ?? '').trim();
    if (!text) return false;

    const { dedupeKey = null, throttleMs = 0, forceRepeat = false } = options;
    const timestamp = now();

    if (dedupeKey) {
      const prev = lastByKey.get(dedupeKey);
      if (prev && !forceRepeat) {
        if (prev.channel === channelName && prev.text === text) {
          return false;
        }
        if (throttleMs > 0 && timestamp - prev.at < throttleMs) {
          return false;
        }
      }
      lastByKey.set(dedupeKey, { channel: channelName, text, at: timestamp });
    } else if (throttleMs > 0) {
      const channelKey = `__channel:${channelName}`;
      const prev = lastByKey.get(channelKey);
      if (prev && !forceRepeat && timestamp - prev.at < throttleMs) {
        return false;
      }
      lastByKey.set(channelKey, { channel: channelName, text, at: timestamp });
    }

    if (channel.frameId !== null) {
      cancelFrame(channel.frameId);
      channel.frameId = null;
    }

    // Clear first and write on the next animation frame so assistive
    // technologies re-announce identical repeated messages.
    channel.el.textContent = '';
    channel.frameId = scheduleFrame(() => {
      channel.frameId = null;
      channel.el.textContent = text;
    });
    return true;
  }

  function resetKey(dedupeKey) {
    if (!dedupeKey) return;
    lastByKey.delete(dedupeKey);
  }

  function destroy() {
    for (const channel of Object.values(channels)) {
      if (channel.frameId !== null) {
        cancelFrame(channel.frameId);
        channel.frameId = null;
      }
    }
    lastByKey.clear();
  }

  return {
    announcePolite(message, options) {
      return announce('polite', message, options);
    },
    announceAssertive(message, options) {
      return announce('assertive', message, options);
    },
    resetKey,
    destroy,
  };
}

export function announceMicTestStatus(
  announcer,
  {
    noteText = '',
    guideText = '',
    active = false,
    pending = false,
    isTimeout = false,
    inWorld = false,
    announce = true,
  } = {},
) {
  if (!announcer) return false;
  if (!noteText) {
    announcer.resetKey('mic-test-status');
    return false;
  }
  if (!announce) return false;
  if (pending || active || isTimeout) {
    return announcer.announcePolite(noteText, { dedupeKey: 'mic-test-status' });
  }
  if (guideText) {
    if (inWorld) {
      announcer.resetKey('mic-test-status');
      return false;
    }
    return announcer.announceAssertive(`${noteText} ${guideText}`, {
      dedupeKey: 'mic-test-status',
    });
  }
  return announcer.announceAssertive(noteText, { dedupeKey: 'mic-test-status' });
}

export function announceSpeakerStatus(announcer, statusText = '', { announce = true } = {}) {
  if (!announcer) return false;
  if (!statusText) {
    announcer.resetKey('speaker-status');
    return false;
  }
  if (!announce) return false;
  return announcer.announcePolite(statusText, { dedupeKey: 'speaker-status' });
}

export function formatToastAnnouncement({
  title = '',
  detail = '',
  actionLabel = null,
  actionAriaLabel = null,
  actionLabels = null,
  dismissLabel = null,
  t = null,
} = {}) {
  const cleanTitle = String(title ?? '').trim();
  const cleanDetail = String(detail ?? '').trim();
  const message = cleanDetail
    ? cleanTitle
      ? `${cleanTitle} — ${cleanDetail}`
      : cleanDetail
    : cleanTitle;
  const actions = Array.isArray(actionLabels)
    ? actionLabels.map((item) => String(item ?? '').trim()).filter(Boolean)
    : [];
  const fallbackAction = String(actionAriaLabel || actionLabel || '').trim();
  const action = actions.length > 0 ? actions.join(', ') : fallbackAction;
  if (!action) return message;
  const dismiss = String(dismissLabel || '').trim();
  if (dismiss && typeof t === 'function') {
    return t('toast.interactiveAnnouncement', { message, action, dismiss });
  }
  if (dismiss) {
    return `${message}. ${action} or ${dismiss}.`;
  }
  return `${message}. ${action}.`;
}
