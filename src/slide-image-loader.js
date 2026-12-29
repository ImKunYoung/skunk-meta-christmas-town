export const SLIDE_IMAGE_RETRY_COOLDOWN_MS = 5_000;

export function createSlideImageLoader({
  createImage = () => (typeof globalThis.Image === 'function' ? new globalThis.Image() : null),
  now = () => Date.now(),
  retryCooldownMs = SLIDE_IMAGE_RETRY_COOLDOWN_MS,
} = {}) {
  const entries = new Map();
  const subscribers = new Map();
  let nextAttempt = 0;

  function snapshot(entry) {
    return {
      url: entry.url,
      status: entry.status,
      image: entry.image,
      errorAt: entry.errorAt,
    };
  }

  function detachImage(entry) {
    if (!entry?.image) return;
    entry.image.onload = null;
    entry.image.onerror = null;
  }

  function notify(url, state) {
    const listeners = subscribers.get(url);
    if (!listeners || listeners.size === 0) return;
    for (const listener of [...listeners]) {
      listener(state);
    }
  }

  function getStatus(url) {
    if (typeof url !== 'string' || !url) {
      return { url: '', status: 'idle', image: null, errorAt: null };
    }
    const existing = entries.get(url);
    return existing ? snapshot(existing) : { url, status: 'idle', image: null, errorAt: null };
  }

  function load(url, { forceRetry = false } = {}) {
    if (typeof url !== 'string' || !url) {
      return { url: '', status: 'idle', image: null, errorAt: null };
    }
    const existing = entries.get(url);
    if (existing) {
      if ((existing.status === 'loading' || existing.status === 'loaded') && !forceRetry) {
        return snapshot(existing);
      }
      if (existing.status === 'error' && !forceRetry) {
        const elapsed = now() - (existing.errorAt ?? 0);
        if (elapsed < retryCooldownMs) {
          return snapshot(existing);
        }
      }
      detachImage(existing);
      entries.delete(url);
    }

    const image = createImage();
    if (!image) {
      return { url, status: 'idle', image: null, errorAt: null };
    }

    nextAttempt += 1;
    const attempt = nextAttempt;
    const entry = {
      url,
      status: 'loading',
      image,
      errorAt: null,
      attempt,
    };
    entries.set(url, entry);

    image.onload = () => {
      if (entries.get(url) !== entry || entry.attempt !== attempt) return;
      entry.status = 'loaded';
      entry.errorAt = null;
      notify(url, snapshot(entry));
    };

    image.onerror = () => {
      if (entries.get(url) !== entry || entry.attempt !== attempt) return;
      entry.status = 'error';
      entry.errorAt = now();
      notify(url, snapshot(entry));
    };

    image.src = url;
    return snapshot(entry);
  }

  function retry(url) {
    if (typeof url !== 'string' || !url) {
      return { url: '', status: 'idle', image: null, errorAt: null };
    }
    const existing = entries.get(url);
    if (existing) {
      detachImage(existing);
      entries.delete(url);
    }
    const state = load(url, { forceRetry: true });
    if (state.status === 'loading') {
      notify(url, state);
    }
    return state;
  }

  function subscribe(url, listener) {
    if (typeof url !== 'string' || !url || typeof listener !== 'function') {
      return () => {};
    }
    let listeners = subscribers.get(url);
    if (!listeners) {
      listeners = new Set();
      subscribers.set(url, listeners);
    }
    listeners.add(listener);
    return () => {
      const current = subscribers.get(url);
      if (!current) return;
      current.delete(listener);
      if (current.size === 0) {
        subscribers.delete(url);
      }
    };
  }

  function invalidate(url) {
    const existing = entries.get(url);
    if (!existing) return false;
    detachImage(existing);
    entries.delete(url);
    return true;
  }

  function clear() {
    for (const entry of entries.values()) {
      detachImage(entry);
    }
    entries.clear();
  }

  function size() {
    return entries.size;
  }

  return {
    getStatus,
    load,
    retry,
    subscribe,
    invalidate,
    clear,
    size,
  };
}

export const sharedSlideImageLoader = createSlideImageLoader();
