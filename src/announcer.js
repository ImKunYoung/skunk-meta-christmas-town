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
