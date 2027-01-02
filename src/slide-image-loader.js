export const SLIDE_IMAGE_RETRY_COOLDOWN_MS = 5_000;

export function createSlideImageLoader({
  createImage = () => (typeof globalThis.Image === 'function' ? new globalThis.Image() : null),
  now = () => Date.now(),
  retryCooldownMs = SLIDE_IMAGE_RETRY_COOLDOWN_MS,
  getSessionToken = null,
  fetchFn = null,
  createObjectURL = null,
  revokeObjectURL = null,
} = {}) {
  const entries = new Map();
  const subscribers = new Map();
  const scopeUrls = new Map();
  const urlRefCounts = new Map();
  let nextAttempt = 0;
  let tokenProvider = typeof getSessionToken === 'function' ? getSessionToken : null;

  function revokeBlobUrl(url) {
    if (!url) return;
    if (typeof revokeObjectURL === 'function') {
      revokeObjectURL(url);
    } else if (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
      URL.revokeObjectURL(url);
    }
  }

  function snapshot(entry) {
    return {
      url: entry.url,
      src: entry.objectUrl || entry.url,
      status: entry.status,
      image: entry.image,
      errorAt: entry.errorAt,
    };
  }

  function detachImage(entry) {
    if (!entry) return;
    entry.abort?.abort();
    entry.abort = null;
    if (entry.image) {
      entry.image.onload = null;
      entry.image.onerror = null;
    }
    if (entry.objectUrl) {
      revokeBlobUrl(entry.objectUrl);
      entry.objectUrl = null;
    }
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
      return { url: '', src: '', status: 'idle', image: null, errorAt: null };
    }
    const existing = entries.get(url);
    return existing
      ? snapshot(existing)
      : { url, src: tokenProvider ? '' : url, status: 'idle', image: null, errorAt: null };
  }

  function load(url, { forceRetry = false } = {}) {
    if (typeof url !== 'string' || !url) {
      return { url: '', src: '', status: 'idle', image: null, errorAt: null };
    }
    const useAuthFetch = typeof tokenProvider === 'function';
    const token = useAuthFetch ? (tokenProvider() ?? '') : '';
    const existing = entries.get(url);
    if (existing) {
      if ((existing.status === 'loading' || existing.status === 'loaded') && !forceRetry) {
        return snapshot(existing);
      }
      if (existing.status === 'error' && !forceRetry) {
        if (!useAuthFetch || existing.token === token) {
          const elapsed = now() - (existing.errorAt ?? 0);
          if (elapsed < retryCooldownMs) {
            return snapshot(existing);
          }
        }
      }
      detachImage(existing);
      entries.delete(url);
    }

    if (useAuthFetch) {
      if (!token) {
        return { url, src: '', status: 'idle', image: null, errorAt: null };
      }
      const doFetch =
        typeof fetchFn === 'function'
          ? fetchFn
          : typeof fetch === 'function'
            ? (...args) => fetch(...args)
            : null;
      const toBlobUrl =
        typeof createObjectURL === 'function'
          ? createObjectURL
          : typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function'
            ? (blob) => URL.createObjectURL(blob)
            : null;
      if (!doFetch || !toBlobUrl) {
        return { url, src: '', status: 'idle', image: null, errorAt: null };
      }

      nextAttempt += 1;
      const attempt = nextAttempt;
      const abort = typeof AbortController === 'function' ? new AbortController() : null;
      const entry = {
        url,
        status: 'loading',
        image: null,
        objectUrl: null,
        abort,
        token,
        errorAt: null,
        attempt,
      };
      entries.set(url, entry);

      const isStale = () => entries.get(url) !== entry || entry.attempt !== attempt;
      const markError = () => {
        if (isStale()) return;
        detachImage(entry);
        entry.image = null;
        entry.status = 'error';
        entry.errorAt = now();
        notify(url, snapshot(entry));
      };

      let fetchPromise;
      try {
        fetchPromise = Promise.resolve(
          doFetch(url, {
            headers: { 'X-Coco-Session-Token': token },
            ...(abort ? { signal: abort.signal } : {}),
          }),
        );
      } catch {
        markError();
        return snapshot(entry);
      }

      fetchPromise
        .then((res) => {
          if (isStale()) return null;
          if (!res?.ok) {
            markError();
            return null;
          }
          return res.blob();
        })
        .then((blob) => {
          if (!blob || isStale()) return;
          const objectUrl = toBlobUrl(blob);
          if (!objectUrl) {
            markError();
            return;
          }
          if (isStale()) {
            revokeBlobUrl(objectUrl);
            return;
          }
          entry.abort = null;
          entry.objectUrl = objectUrl;
          const image = createImage();
          if (!image) {
            entry.status = 'loaded';
            entry.errorAt = null;
            notify(url, snapshot(entry));
            return;
          }
          entry.image = image;
          image.onload = () => {
            if (isStale()) return;
            entry.status = 'loaded';
            entry.errorAt = null;
            notify(url, snapshot(entry));
          };
          image.onerror = () => {
            markError();
          };
          image.src = objectUrl;
        })
        .catch(() => {
          markError();
        });

      return snapshot(entry);
    }

    const image = createImage();
    if (!image) {
      return { url, src: url, status: 'idle', image: null, errorAt: null };
    }

    nextAttempt += 1;
    const attempt = nextAttempt;
    const entry = {
      url,
      status: 'loading',
      image,
      objectUrl: null,
      abort: null,
      token: '',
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
      return { url: '', src: '', status: 'idle', image: null, errorAt: null };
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

  function setScopeUrls(scopeKey, urls) {
    if (typeof scopeKey !== 'string' || !scopeKey) return;
    const nextSet = new Set();
    if (urls && typeof urls[Symbol.iterator] === 'function') {
      for (const url of urls) {
        if (typeof url === 'string' && url) {
          nextSet.add(url);
        }
      }
    }
    const prevSet = scopeUrls.get(scopeKey) ?? null;
    for (const url of nextSet) {
      if (!prevSet?.has(url)) {
        urlRefCounts.set(url, (urlRefCounts.get(url) ?? 0) + 1);
      }
    }
    if (prevSet) {
      for (const url of prevSet) {
        if (!nextSet.has(url)) {
          const remaining = (urlRefCounts.get(url) ?? 1) - 1;
          if (remaining <= 0) {
            urlRefCounts.delete(url);
            invalidate(url);
          } else {
            urlRefCounts.set(url, remaining);
          }
        }
      }
    }
    if (nextSet.size > 0) {
      scopeUrls.set(scopeKey, nextSet);
    } else {
      scopeUrls.delete(scopeKey);
    }
  }

  function releaseScope(scopeKey) {
    setScopeUrls(scopeKey, null);
  }

  function clear() {
    for (const entry of entries.values()) {
      detachImage(entry);
    }
    entries.clear();
    scopeUrls.clear();
    urlRefCounts.clear();
  }

  function size() {
    return entries.size;
  }

  function setSessionTokenProvider(provider) {
    tokenProvider = typeof provider === 'function' ? provider : null;
  }

  return {
    getStatus,
    load,
    retry,
    subscribe,
    invalidate,
    setScopeUrls,
    releaseScope,
    clear,
    size,
    setSessionTokenProvider,
  };
}

export function resolveSlideImageLoader({
  slideImageLoader,
  getSessionToken,
  fetchFn,
  createObjectURL,
  revokeObjectURL,
} = {}) {
  const hasCustomImageLoaderOpts =
    typeof getSessionToken === 'function' ||
    typeof fetchFn === 'function' ||
    typeof createObjectURL === 'function' ||
    typeof revokeObjectURL === 'function';
  return (
    slideImageLoader ??
    (hasCustomImageLoaderOpts
      ? createSlideImageLoader({
          getSessionToken,
          fetchFn,
          createObjectURL,
          revokeObjectURL,
        })
      : createSlideImageLoader())
  );
}

export const sharedSlideImageLoader = createSlideImageLoader();
