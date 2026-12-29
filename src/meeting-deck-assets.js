export function revokeMeetingAssetUrl(url, revokeObjectURL = null) {
  if (!url) return;
  if (typeof revokeObjectURL === 'function') {
    revokeObjectURL(url);
  } else if (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
    URL.revokeObjectURL(url);
  }
}

export async function fetchMeetingAssetBlobUrl(
  url,
  { token = '', signal = undefined, fetchFn = null, createObjectURL = null, isStale = null } = {},
) {
  if (!url || !token) return null;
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
  if (!doFetch || !toBlobUrl) return null;
  const res = await doFetch(url, {
    headers: { 'X-Coco-Session-Token': token },
    ...(signal ? { signal } : {}),
  });
  if (!res?.ok) return null;
  const blob = await res.blob();
  if (isStale?.()) return null;
  return toBlobUrl(blob);
}

export function loadScreenImageAsset(screen, url, token, cached, deckId, idx, gen, opts, onRender) {
  const drop = () => {
    if (screen.imageCache.get(url) !== cached) return;
    screen.imageCache.delete(url);
    if (cached.objectUrl) {
      revokeMeetingAssetUrl(cached.objectUrl, opts?.revokeObjectURL);
      cached.objectUrl = null;
    }
  };
  const stale = () => screen.imageCacheGen !== gen || screen.imageCache.get(url) !== cached;
  const redraw = () => {
    if ((screen.customDeck?.id ?? null) === deckId && screen.slideIdx === idx) {
      onRender?.();
    }
  };
  if (stale()) return;
  const abort = typeof AbortController === 'function' ? new AbortController() : null;
  cached.abort = abort;
  fetchMeetingAssetBlobUrl(url, {
    token,
    signal: abort?.signal,
    fetchFn: opts?.fetchFn,
    createObjectURL: opts?.createObjectURL,
    isStale: stale,
  })
    .then((objectUrl) => {
      if (!objectUrl) {
        drop();
        return;
      }
      if (stale()) {
        revokeMeetingAssetUrl(objectUrl, opts?.revokeObjectURL);
        return;
      }
      const img = new Image();
      cached.img = img;
      cached.objectUrl = objectUrl;
      img.onload = () => {
        if (stale()) return;
        cached.status = 'loaded';
        redraw();
      };
      img.onerror = () => {
        drop();
        redraw();
      };
      img.src = objectUrl;
    })
    .catch(() => drop());
}
