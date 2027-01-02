import {
  CHAT_ATTACHMENT_ACCEPT,
  CHAT_IMAGE_ALT_MAX_LENGTH,
  CHAT_IMAGE_MAX_BYTES,
  formatChatFileSize,
  getChatAttachmentBadgeLabel,
  getChatAttachmentKind,
  isAllowedChatImageMime,
  normalizeChatAttachmentAlt,
  resolveChatAttachmentMime,
  sanitizeChatAttachmentFilename,
} from '../shared/chat-attachments.js';
import {
  createModalDialogShell,
  wireFocusTrap as defaultWireFocusTrap,
  setElementHidden,
} from './focus.js';
import { normalizeSearchQuery } from './search.js';

export const DEFAULT_CHAT_IMAGE_BLOB_CACHE_LIMIT = 24;
export const DEFAULT_CHAT_IMAGE_OBSERVER_ROOT_MARGIN = '120px 0px';

export function renderHighlightedFilename(nameEl, filename, query = '', targetDoc = document) {
  if (!nameEl) return false;
  const safeName = typeof filename === 'string' ? filename : '';
  if (nameEl.dataset) nameEl.dataset.filename = safeName;
  const normalizedQuery = normalizeSearchQuery(query);
  const resetPlain = () => {
    if (nameEl.dataset?.highlightedQuery) {
      delete nameEl.dataset.highlightedQuery;
      if (typeof nameEl.replaceChildren === 'function') {
        nameEl.replaceChildren(
          typeof targetDoc?.createTextNode === 'function'
            ? targetDoc.createTextNode(safeName)
            : safeName,
        );
      } else {
        if (Array.isArray(nameEl.children)) nameEl.children.length = 0;
        nameEl.textContent = safeName;
      }
      return;
    }
    if (nameEl.textContent !== safeName) {
      nameEl.textContent = safeName;
    }
  };
  if (!normalizedQuery || !safeName) {
    resetPlain();
    return false;
  }
  if (nameEl.dataset?.highlightedQuery === normalizedQuery) {
    return true;
  }
  const lower = safeName.toLowerCase();
  let matchIdx = lower.indexOf(normalizedQuery);
  if (matchIdx === -1) {
    resetPlain();
    return false;
  }
  const mkText = (text) =>
    typeof targetDoc?.createTextNode === 'function' ? targetDoc.createTextNode(text) : text;
  const nodes = [];
  let cursor = 0;
  while (matchIdx !== -1) {
    if (matchIdx > cursor) {
      nodes.push(mkText(safeName.slice(cursor, matchIdx)));
    }
    const mark = targetDoc.createElement('mark');
    mark.className = 'chat-file-name-mark';
    mark.textContent = safeName.slice(matchIdx, matchIdx + normalizedQuery.length);
    nodes.push(mark);
    cursor = matchIdx + normalizedQuery.length;
    matchIdx = lower.indexOf(normalizedQuery, cursor);
  }
  if (cursor < safeName.length) {
    nodes.push(mkText(safeName.slice(cursor)));
  }
  if (typeof nameEl.replaceChildren === 'function') {
    nameEl.replaceChildren(...nodes);
  } else {
    nameEl.textContent = '';
    if (Array.isArray(nameEl.children)) nameEl.children.length = 0;
    nameEl.append(...nodes);
  }
  if (nameEl.dataset) nameEl.dataset.highlightedQuery = normalizedQuery;
  return true;
}

export function createChatImageController({
  hud,
  overlayManager,
  isChatComposerBlocked,
  getActiveRoomId,
  getSessionToken,
  getChatQuery = null,
  showChatStatus,
  clearChatStatus,
  announcer,
  t,
  formatChatTime,
  doc = document,
  fetchFn = globalThis.fetch?.bind(globalThis),
  wireFocusTrap = defaultWireFocusTrap,
  IntersectionObserverCtor = globalThis.IntersectionObserver,
  maxBlobCacheEntries = DEFAULT_CHAT_IMAGE_BLOB_CACHE_LIMIT,
  observerRootMargin = DEFAULT_CHAT_IMAGE_OBSERVER_ROOT_MARGIN,
} = {}) {
  const chatBody = doc.getElementById('chat-body');
  const chatLog = doc.getElementById('chat-log');
  const chatForm = doc.getElementById('chat-form');
  const chatInput = doc.getElementById('chat-input');
  const chatImageInput = doc.getElementById('chat-image-input');
  if (chatImageInput) chatImageInput.accept = CHAT_ATTACHMENT_ACCEPT;
  const chatAttachBtn = doc.getElementById('chat-attach-btn');
  const blobCacheLimit =
    Number.isInteger(maxBlobCacheEntries) && maxBlobCacheEntries > 0
      ? maxBlobCacheEntries
      : DEFAULT_CHAT_IMAGE_BLOB_CACHE_LIMIT;
  let stagedChatImage = null;
  let uploading = false;
  const blobCache = new Map();
  const inFlight = new Map();
  const failedAssets = new Set();
  const expiredAssetUrls = new Set();
  const retryAnnounceAssets = new Set();
  const trackedThumbs = new Set();
  const observedThumbs = new Set();
  const pendingFallback = new Set();
  const thumbMeta = new WeakMap();
  let fallbackFlushScheduled = false;
  let cacheEpoch = 0;
  let activeLightboxMessageId = null;
  let lightboxState = 'idle';

  // Mount staged preview strip dynamically above #chat-form
  let stagedEl = doc.getElementById('chat-staged-attachment');
  if (!stagedEl && chatBody && chatForm) {
    stagedEl = doc.createElement('div');
    stagedEl.id = 'chat-staged-attachment';
    stagedEl.className = 'chat-staged-attachment';
    stagedEl.setAttribute('role', 'region');
    stagedEl.setAttribute('aria-label', t('chat.stagedPreviewAria'));
    stagedEl.dataset.i18nAriaLabel = 'chat.stagedPreviewAria';
    stagedEl.hidden = true;
    stagedEl.innerHTML = `<div class="chat-staged-top"><div class="chat-staged-info"><img id="chat-staged-thumb" class="chat-staged-thumb" alt="" /><span id="chat-staged-file-icon" class="chat-staged-file-icon" aria-hidden="true" hidden><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/></svg></span><span id="chat-staged-meta" class="chat-staged-meta"></span></div><button type="button" id="chat-staged-remove" class="chat-staged-remove target-min" aria-label="${t('chat.stagedRemoveAria')}" data-i18n-aria-label="chat.stagedRemoveAria" title="${t('chat.stagedRemoveAria')}" data-i18n-title="chat.stagedRemoveAria"><svg viewBox="0 0 24 24" aria-hidden="true"><use href="#icon-close"/></svg></button></div><div id="chat-staged-alt-row" class="chat-staged-alt-row"><label for="chat-staged-alt" class="chat-staged-alt-label" data-i18n="chat.stagedAltLabel">${t('chat.stagedAltLabel')}</label><input id="chat-staged-alt" class="chat-staged-alt-input" type="text" maxlength="${CHAT_IMAGE_ALT_MAX_LENGTH}" autocomplete="off" placeholder="${t('chat.stagedAltPlaceholder')}" data-i18n-placeholder="chat.stagedAltPlaceholder" /></div>`;
    chatBody.insertBefore(stagedEl, chatForm);
  }
  const stagedThumb = doc.getElementById('chat-staged-thumb');
  const stagedFileIcon = doc.getElementById('chat-staged-file-icon');
  const stagedMeta = doc.getElementById('chat-staged-meta');
  const stagedRemove = doc.getElementById('chat-staged-remove');
  const stagedAltRow = doc.getElementById('chat-staged-alt-row');
  const stagedAltInput = doc.getElementById('chat-staged-alt');

  // Mount lightbox modal dynamically inside #hud
  let lightboxEl = doc.getElementById('chat-lightbox');
  if (!lightboxEl && hud) {
    lightboxEl = doc.createElement('div');
    lightboxEl.id = 'chat-lightbox';
    lightboxEl.className = 'chat-lightbox';
    lightboxEl.setAttribute('role', 'dialog');
    lightboxEl.setAttribute('aria-modal', 'true');
    lightboxEl.setAttribute('aria-label', t('chat.lightboxAria'));
    lightboxEl.dataset.i18nAriaLabel = 'chat.lightboxAria';
    lightboxEl.hidden = true;
    lightboxEl.innerHTML = `<div class="chat-lightbox-card"><button type="button" id="chat-lightbox-close" class="chat-lightbox-close target-min" aria-label="${t('chat.lightboxCloseAria')}" data-i18n-aria-label="chat.lightboxCloseAria" title="${t('chat.lightboxCloseAria')}" data-i18n-title="chat.lightboxCloseAria"><svg viewBox="0 0 24 24" aria-hidden="true"><use href="#icon-close"/></svg></button><div id="chat-lightbox-media" class="chat-lightbox-media" data-state="idle"><img id="chat-lightbox-img" class="chat-lightbox-img" alt="" /><div id="chat-lightbox-loading" class="chat-lightbox-loading" hidden><span class="chat-image-spinner" aria-hidden="true"></span><span class="chat-lightbox-loading-text" data-i18n="chat.imageLoading">${t('chat.imageLoading')}</span></div><div id="chat-lightbox-error" class="chat-lightbox-error" hidden><svg class="chat-image-error-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="2" ry="2"></rect><circle cx="8.5" cy="8.5" r="1.5"></circle><path d="M21 15l-5-5L5 21"></path><line x1="2" y1="2" x2="22" y2="22"></line></svg><p class="chat-lightbox-error-title" data-i18n="chat.imageLoadErrorTitle">${t('chat.imageLoadErrorTitle')}</p><p class="chat-lightbox-error-hint" data-i18n="chat.imageLoadErrorHint">${t('chat.imageLoadErrorHint')}</p><button type="button" id="chat-lightbox-retry" class="chat-lightbox-retry target-min" data-i18n="chat.imageRetry">${t('chat.imageRetry')}</button></div></div><div class="chat-lightbox-footer"><div class="chat-lightbox-meta"><span id="chat-lightbox-author" class="chat-lightbox-author"></span><span id="chat-lightbox-sep" class="chat-lightbox-sep" aria-hidden="true">·</span><span id="chat-lightbox-caption" class="chat-lightbox-caption"></span></div><time id="chat-lightbox-time" class="chat-lightbox-time"></time></div></div>`;
    hud.append(lightboxEl);
  }
  const lightboxClose = doc.getElementById('chat-lightbox-close');
  const lightboxMedia = doc.getElementById('chat-lightbox-media');
  const lightboxImg = doc.getElementById('chat-lightbox-img');
  const lightboxLoading = doc.getElementById('chat-lightbox-loading');
  const lightboxError = doc.getElementById('chat-lightbox-error');
  const lightboxRetry = doc.getElementById('chat-lightbox-retry');
  const lightboxAuthor = doc.getElementById('chat-lightbox-author');
  const lightboxSep = doc.getElementById('chat-lightbox-sep');
  const lightboxCaption = doc.getElementById('chat-lightbox-caption');
  const lightboxTime = doc.getElementById('chat-lightbox-time');
  const isLightboxOpen = () => Boolean(lightboxEl && !lightboxEl.hidden);

  function getAssetState(assetUrl) {
    if (typeof assetUrl !== 'string' || !assetUrl) return 'idle';
    if (blobCache.has(assetUrl)) return 'loaded';
    if (inFlight.has(assetUrl)) return 'loading';
    if (failedAssets.has(assetUrl)) return 'error';
    return 'idle';
  }

  function clearImageElementSrc(imgEl) {
    if (!imgEl) return;
    imgEl.removeAttribute?.('src');
    if ('src' in imgEl && imgEl.src) imgEl.src = '';
  }

  function setThumbnailState(imgEl, state, src = '') {
    if (!imgEl) return;
    const meta = thumbMeta.get(imgEl);
    if (meta) {
      meta.state = state;
      if (meta.mediaWrap?.dataset) {
        meta.mediaWrap.dataset.state = state;
      }
      if (meta.loadingEl) {
        meta.loadingEl.hidden = state !== 'loading';
      }
      if (state === 'error') {
        setElementHidden(meta.errorEl, false);
        setElementHidden(meta.thumbBtn, true, {
          doc,
          candidates: [meta.retryBtn, chatInput],
        });
      } else {
        setElementHidden(meta.thumbBtn, false);
        setElementHidden(meta.errorEl, true, {
          doc,
          candidates: [meta.thumbBtn, chatInput],
        });
      }
    }
    if (state === 'loaded' && src) {
      imgEl.src = src;
    } else {
      clearImageElementSrc(imgEl);
    }
  }

  function setLightboxState(state, src = '') {
    lightboxState = state;
    if (lightboxMedia?.dataset) {
      lightboxMedia.dataset.state = state;
    }
    if (state === 'loaded' && src) {
      if (lightboxImg) {
        lightboxImg.hidden = false;
        lightboxImg.src = src;
      }
      if (lightboxLoading) lightboxLoading.hidden = true;
      setElementHidden(lightboxError, true, {
        doc,
        candidates: [lightboxClose],
      });
      return;
    }
    clearImageElementSrc(lightboxImg);
    if (lightboxImg && (lightboxLoading || lightboxError)) {
      lightboxImg.hidden = state === 'loading' || state === 'error';
    }
    if (lightboxLoading) {
      lightboxLoading.hidden = state !== 'loading';
    }
    setElementHidden(lightboxError, state !== 'error', {
      doc,
      candidates: [lightboxClose],
    });
  }

  function syncAssetSurfaces(assetUrl, state, blobUrl = '') {
    for (const img of [...trackedThumbs]) {
      if (img.dataset?.assetUrl !== assetUrl) continue;
      if (!isThumbnailConnected(img)) {
        untrackThumb(img);
        continue;
      }
      if (state === 'loaded' || state === 'loading' || state === 'error') {
        unobserveThumb(img);
      }
      setThumbnailState(img, state, blobUrl);
    }
    if (lightboxImg?.dataset?.assetUrl === assetUrl) {
      setLightboxState(state, blobUrl);
    }
  }

  function isThumbnailHidden(imgEl) {
    if (!imgEl) return true;
    if (chatBody?.hidden) return true;
    let cur = imgEl;
    while (cur) {
      if (cur.hidden) return true;
      if (cur === chatBody) break;
      cur = cur.parentElement ?? null;
    }
    return false;
  }

  function isThumbnailConnected(imgEl) {
    if (!imgEl) return false;
    if (imgEl.isConnected === false) return false;
    if (chatLog && typeof chatLog.contains === 'function') {
      return chatLog.contains(imgEl);
    }
    return true;
  }

  function hasImageSrc(imgEl) {
    if (!imgEl) return false;
    if (typeof imgEl.getAttribute === 'function') {
      const attr = imgEl.getAttribute('src');
      if (typeof attr === 'string' && attr.length > 0) return true;
    }
    return typeof imgEl.src === 'string' && imgEl.src.length > 0;
  }

  function isThumbnailVisibleInChatLog(imgEl) {
    if (!imgEl || !isThumbnailConnected(imgEl) || isThumbnailHidden(imgEl)) return false;
    if (
      typeof chatLog?.getBoundingClientRect !== 'function' ||
      typeof imgEl.getBoundingClientRect !== 'function'
    ) {
      return false;
    }
    const chatRect = chatLog.getBoundingClientRect();
    const imgRect = imgEl.getBoundingClientRect();
    if (!chatRect || !imgRect || chatRect.height <= 0 || imgRect.height <= 0) {
      return false;
    }
    return imgRect.bottom > chatRect.top && imgRect.top < chatRect.bottom;
  }

  function isAssetUrlProtected(assetUrl) {
    if (isLightboxOpen() && lightboxImg?.dataset?.assetUrl === assetUrl) {
      return true;
    }
    for (const img of trackedThumbs) {
      if (img.dataset?.assetUrl !== assetUrl) continue;
      if (isThumbnailVisibleInChatLog(img)) return true;
    }
    return false;
  }

  let thumbnailObserver = null;

  function unobserveThumb(imgEl) {
    if (!imgEl) return;
    if (observedThumbs.has(imgEl)) {
      thumbnailObserver?.unobserve?.(imgEl);
      observedThumbs.delete(imgEl);
    }
    pendingFallback.delete(imgEl);
  }

  function untrackThumb(imgEl) {
    unobserveThumb(imgEl);
    trackedThumbs.delete(imgEl);
  }

  function scheduleFallbackFlush() {
    if (fallbackFlushScheduled || pendingFallback.size === 0) return;
    fallbackFlushScheduled = true;
    queueMicrotask(() => {
      fallbackFlushScheduled = false;
      for (const img of [...pendingFallback]) {
        if (!trackedThumbs.has(img)) {
          pendingFallback.delete(img);
          continue;
        }
        if (!isThumbnailConnected(img)) {
          untrackThumb(img);
          continue;
        }
        const meta = thumbMeta.get(img);
        if (hasImageSrc(img) || meta?.state === 'loading' || meta?.state === 'error') {
          pendingFallback.delete(img);
          continue;
        }
        if (isThumbnailHidden(img)) {
          continue;
        }
        pendingFallback.delete(img);
        const assetUrl = img.dataset?.assetUrl;
        if (!assetUrl) continue;
        const resolved = loadAttachmentSrc(assetUrl, img);
        if (resolved) setThumbnailState(img, 'loaded', resolved);
      }
    });
  }

  function observeThumb(imgEl) {
    if (!imgEl) return;
    trackedThumbs.add(imgEl);
    if (thumbnailObserver) {
      if (!observedThumbs.has(imgEl)) {
        observedThumbs.add(imgEl);
        thumbnailObserver.observe(imgEl);
      }
    } else {
      pendingFallback.add(imgEl);
      scheduleFallbackFlush();
    }
  }

  function handleIntersectionEntries(entries) {
    if (!Array.isArray(entries)) return;
    for (const entry of entries) {
      if (!entry?.isIntersecting) continue;
      const img = entry.target;
      if (!img || !trackedThumbs.has(img)) continue;
      if (!isThumbnailConnected(img)) {
        untrackThumb(img);
        continue;
      }
      if (isThumbnailHidden(img)) continue;
      unobserveThumb(img);
      const assetUrl = img.dataset?.assetUrl;
      if (!assetUrl) continue;
      const resolved = loadAttachmentSrc(assetUrl, img);
      if (resolved) setThumbnailState(img, 'loaded', resolved);
    }
  }

  if (typeof IntersectionObserverCtor === 'function') {
    thumbnailObserver = new IntersectionObserverCtor(handleIntersectionEntries, {
      root: chatLog ?? null,
      rootMargin: observerRootMargin,
    });
  }

  function touchBlobCache(assetUrl) {
    if (!blobCache.has(assetUrl)) return '';
    const blobUrl = blobCache.get(assetUrl);
    blobCache.delete(assetUrl);
    blobCache.set(assetUrl, blobUrl);
    return blobUrl;
  }

  function handleEvictedAsset(assetUrl, blobUrl) {
    URL.revokeObjectURL(blobUrl);
    blobCache.delete(assetUrl);
    failedAssets.delete(assetUrl);
    for (const img of [...trackedThumbs]) {
      if (img.dataset?.assetUrl !== assetUrl) continue;
      if (!isThumbnailConnected(img)) {
        untrackThumb(img);
        continue;
      }
      setThumbnailState(img, 'idle');
      observeThumb(img);
    }
  }

  function evictBlobCacheIfNeeded(protectedUrl = null) {
    if (blobCache.size <= blobCacheLimit) return;
    for (const [candidateUrl, candidateBlobUrl] of [...blobCache.entries()]) {
      if (blobCache.size <= blobCacheLimit) break;
      if (candidateUrl === protectedUrl) continue;
      if (isAssetUrlProtected(candidateUrl)) continue;
      handleEvictedAsset(candidateUrl, candidateBlobUrl);
    }
  }

  function setBlobCache(assetUrl, blobUrl) {
    const existing = blobCache.get(assetUrl);
    if (existing && existing !== blobUrl) {
      URL.revokeObjectURL(existing);
    }
    blobCache.delete(assetUrl);
    blobCache.set(assetUrl, blobUrl);
    evictBlobCacheIfNeeded(assetUrl);
  }

  function unobserveContainer(container) {
    if (!container || trackedThumbs.size === 0) return;
    for (const img of [...trackedThumbs]) {
      if (container === img || container.contains?.(img)) {
        untrackThumb(img);
      }
    }
  }

  function syncVisibleAttachments() {
    for (const img of [...trackedThumbs]) {
      if (!isThumbnailConnected(img)) {
        untrackThumb(img);
        continue;
      }
      if (hasImageSrc(img)) {
        unobserveThumb(img);
        continue;
      }
      const meta = thumbMeta.get(img);
      if (meta?.state === 'loading' || meta?.state === 'error') {
        unobserveThumb(img);
        continue;
      }
      if (isThumbnailHidden(img)) continue;
      const assetUrl = img.dataset?.assetUrl;
      if (!assetUrl) continue;
      const cached = touchBlobCache(assetUrl);
      if (cached) {
        setThumbnailState(img, 'loaded', cached);
        unobserveThumb(img);
        continue;
      }
      if (thumbnailObserver) {
        if (observedThumbs.has(img)) {
          thumbnailObserver.unobserve?.(img);
          observedThumbs.delete(img);
        }
        observedThumbs.add(img);
        thumbnailObserver.observe(img);
      } else {
        pendingFallback.delete(img);
        const resolved = loadAttachmentSrc(assetUrl, img);
        if (resolved) setThumbnailState(img, 'loaded', resolved);
      }
    }
  }

  function revokeAssetBlob(assetUrl) {
    if (typeof assetUrl !== 'string' || !assetUrl) return;
    const blobUrl = blobCache.get(assetUrl);
    if (blobUrl) {
      URL.revokeObjectURL(blobUrl);
      blobCache.delete(assetUrl);
    }
    inFlight.delete(assetUrl);
    failedAssets.delete(assetUrl);
    retryAnnounceAssets.delete(assetUrl);
  }

  function clearBlobCache() {
    cacheEpoch += 1;
    for (const blobUrl of blobCache.values()) {
      URL.revokeObjectURL(blobUrl);
    }
    blobCache.clear();
    inFlight.clear();
    failedAssets.clear();
    retryAnnounceAssets.clear();
  }

  function announceImageStatus(message) {
    announcer?.announcePolite?.(message, {
      dedupeKey: 'chat-image-status',
      forceRepeat: true,
    });
  }

  function isAssetFocusedOrInLightbox(assetUrl) {
    if (isLightboxOpen() && lightboxImg?.dataset?.assetUrl === assetUrl) {
      return true;
    }
    const active = doc?.activeElement ?? null;
    if (!active) return false;
    for (const img of trackedThumbs) {
      if (img.dataset?.assetUrl !== assetUrl) continue;
      const meta = thumbMeta.get(img);
      if (meta && (active === meta.thumbBtn || active === meta.retryBtn)) {
        return true;
      }
    }
    return false;
  }

  function loadAttachmentSrc(assetUrl, imgEl, { forceRetry = false } = {}) {
    if (typeof assetUrl !== 'string' || !assetUrl) return '';
    const cached = touchBlobCache(assetUrl);
    if (cached) {
      failedAssets.delete(assetUrl);
      retryAnnounceAssets.delete(assetUrl);
      syncAssetSurfaces(assetUrl, 'loaded', cached);
      if (forceRetry) {
        announceImageStatus(t('chat.imageLoadedAnnounce'));
      }
      return cached;
    }
    const token = getSessionToken?.();
    if (!fetchFn) return '';
    if (!token) {
      if (forceRetry) {
        failedAssets.add(assetUrl);
        retryAnnounceAssets.delete(assetUrl);
        syncAssetSurfaces(assetUrl, 'error');
        announceImageStatus(t('chat.imageLoadErrorTitle'));
      }
      return '';
    }
    failedAssets.delete(assetUrl);
    syncAssetSurfaces(assetUrl, 'loading');
    if (forceRetry) {
      retryAnnounceAssets.add(assetUrl);
      announceImageStatus(t('chat.imageLoading'));
    }
    let pending = inFlight.get(assetUrl);
    if (!pending) {
      const requestEpoch = cacheEpoch;
      pending = fetchFn(assetUrl, {
        headers: {
          'X-Coco-Session-Token': token,
        },
      })
        .then((res) => {
          if (!res?.ok) throw new Error('attachment_fetch_failed');
          return res.blob();
        })
        .then((blob) => {
          if (!blob) throw new Error('attachment_empty_blob');
          if (requestEpoch !== cacheEpoch || inFlight.get(assetUrl) !== pending) {
            return { state: 'stale', blobUrl: '' };
          }
          const blobUrl = URL.createObjectURL(blob);
          setBlobCache(assetUrl, blobUrl);
          failedAssets.delete(assetUrl);
          return { state: 'loaded', blobUrl };
        })
        .catch(() => {
          if (requestEpoch !== cacheEpoch || inFlight.get(assetUrl) !== pending) {
            return { state: 'stale', blobUrl: '' };
          }
          failedAssets.add(assetUrl);
          return { state: 'error', blobUrl: '' };
        })
        .finally(() => {
          if (inFlight.get(assetUrl) === pending) {
            inFlight.delete(assetUrl);
          }
        });
      inFlight.set(assetUrl, pending);
      pending.then((result) => {
        if (!result || result.state === 'stale') return;
        const wasRetry = retryAnnounceAssets.delete(assetUrl);
        const shouldAnnounceError = wasRetry || isAssetFocusedOrInLightbox(assetUrl);
        if (result.state === 'loaded') {
          syncAssetSurfaces(assetUrl, 'loaded', result.blobUrl);
          if (wasRetry) {
            announceImageStatus(t('chat.imageLoadedAnnounce'));
          }
        } else {
          syncAssetSurfaces(assetUrl, 'error');
          if (shouldAnnounceError) {
            announceImageStatus(t('chat.imageLoadErrorTitle'));
          }
        }
      });
    }
    if (imgEl && imgEl !== lightboxImg && !trackedThumbs.has(imgEl)) {
      pending.then((result) => {
        if (result?.state === 'loaded' && imgEl.dataset?.assetUrl === assetUrl) {
          if (isThumbnailConnected(imgEl)) {
            imgEl.src = result.blobUrl;
          }
        }
      });
    }
    return '';
  }

  function retryAsset(assetUrl) {
    if (typeof assetUrl !== 'string' || !assetUrl) return '';
    failedAssets.delete(assetUrl);
    return loadAttachmentSrc(assetUrl, null, { forceRetry: true });
  }

  const detachedPreviewUrls = new Set();

  function clearStagedDom() {
    if (chatImageInput) chatImageInput.value = '';
    if (stagedThumb) {
      stagedThumb.removeAttribute('src');
      stagedThumb.alt = '';
      stagedThumb.hidden = false;
    }
    if (stagedFileIcon) {
      stagedFileIcon.hidden = true;
      if (stagedFileIcon.dataset) delete stagedFileIcon.dataset.badge;
    }
    if (stagedMeta) stagedMeta.textContent = '';
    if (stagedAltRow) stagedAltRow.hidden = false;
    if (stagedAltInput) {
      stagedAltInput.value = '';
      stagedAltInput.disabled = false;
    }
    if (stagedEl) {
      stagedEl.hidden = true;
      if (stagedEl.dataset) delete stagedEl.dataset.kind;
    }
    if (chatAttachBtn) delete chatAttachBtn.dataset.staged;
  }

  function renderStagedDom(staged) {
    const isImage = staged.kind === 'image';
    const sizeLabel = formatChatFileSize(staged.size);
    if (isImage) {
      if (stagedThumb) {
        stagedThumb.hidden = false;
        stagedThumb.onload = () => {
          if (stagedChatImage === staged) {
            staged.width = stagedThumb.naturalWidth || null;
            staged.height = stagedThumb.naturalHeight || null;
          }
        };
        stagedThumb.src = staged.previewUrl;
        stagedThumb.alt = '';
      }
      if (stagedFileIcon) stagedFileIcon.hidden = true;
      if (stagedAltRow) stagedAltRow.hidden = false;
      if (stagedAltInput) {
        stagedAltInput.value = typeof staged.alt === 'string' ? staged.alt : '';
        stagedAltInput.disabled = false;
      }
    } else {
      if (stagedThumb) {
        stagedThumb.removeAttribute('src');
        stagedThumb.alt = '';
        stagedThumb.hidden = true;
      }
      if (stagedFileIcon) {
        stagedFileIcon.hidden = false;
        if (stagedFileIcon.dataset) {
          stagedFileIcon.dataset.badge = getChatAttachmentBadgeLabel(
            staged.mimeType,
            staged.filename,
          );
        }
      }
      if (stagedAltRow) stagedAltRow.hidden = true;
      if (stagedAltInput) {
        stagedAltInput.value = '';
        stagedAltInput.disabled = false;
      }
    }
    if (stagedMeta) {
      stagedMeta.textContent = `${staged.filename} (${sizeLabel})`;
    }
    if (stagedEl) {
      if (stagedEl.dataset) stagedEl.dataset.kind = staged.kind;
      stagedEl.hidden = false;
    }
    if (chatAttachBtn) chatAttachBtn.dataset.staged = 'true';
  }

  function clearStaged({ announce = false } = {}) {
    if (stagedChatImage?.previewUrl) {
      detachedPreviewUrls.delete(stagedChatImage.previewUrl);
      URL.revokeObjectURL(stagedChatImage.previewUrl);
    }
    stagedChatImage = null;
    clearStagedDom();
    if (announce) {
      clearChatStatus?.();
      announcer?.announcePolite(t('chat.stagedRemovedAnnounce'), {
        dedupeKey: 'chat-staged-removed',
        forceRepeat: true,
      });
    }
  }

  function detachStaged() {
    if (!stagedChatImage || uploading) return null;
    const detached = stagedChatImage;
    if (detached.kind === 'image' && stagedAltInput && typeof stagedAltInput.value === 'string') {
      detached.alt = stagedAltInput.value;
    }
    if (detached.previewUrl) {
      detachedPreviewUrls.add(detached.previewUrl);
    }
    stagedChatImage = null;
    clearStagedDom();
    return detached;
  }

  function restoreStaged(staged) {
    if (uploading) return false;
    if (!staged) {
      clearStaged({ announce: false });
      return false;
    }
    if (stagedChatImage && stagedChatImage !== staged) {
      clearStaged({ announce: false });
    }
    if (staged.previewUrl) {
      detachedPreviewUrls.delete(staged.previewUrl);
    }
    stagedChatImage = staged;
    renderStagedDom(staged);
    return true;
  }

  function disposeDetachedStaged(staged) {
    const previewUrl = staged?.previewUrl;
    if (!previewUrl || staged === stagedChatImage) return;
    detachedPreviewUrls.delete(previewUrl);
    URL.revokeObjectURL(previewUrl);
  }

  function stageFile(file) {
    if (!file || uploading) return false;
    if (isChatComposerBlocked?.()) {
      const prompt = t('chat.dmPrompt');
      showChatStatus?.(prompt);
      announcer?.announcePolite(prompt, { dedupeKey: 'chat-dm-prompt', forceRepeat: true });
      return false;
    }
    const resolvedMime = resolveChatAttachmentMime(file.type, file.name);
    if (!resolvedMime) {
      const notice = t('chat.imageUnsupportedType');
      showChatStatus?.(notice);
      announcer?.announcePolite(notice, { dedupeKey: 'chat-image-unsupported', forceRepeat: true });
      if (chatImageInput) chatImageInput.value = '';
      return false;
    }
    if (!Number.isFinite(file.size) || file.size <= 0 || file.size > CHAT_IMAGE_MAX_BYTES) {
      const notice = t('chat.imageTooLarge');
      showChatStatus?.(notice);
      announcer?.announcePolite(notice, { dedupeKey: 'chat-image-too-large', forceRepeat: true });
      if (chatImageInput) chatImageInput.value = '';
      return false;
    }
    clearStaged({ announce: false });
    const kind = getChatAttachmentKind(resolvedMime) ?? 'file';
    const isImage = kind === 'image';
    const ext =
      resolvedMime === 'image/jpeg' ? 'jpg' : resolvedMime === 'image/webp' ? 'webp' : 'png';
    const rawName =
      typeof file.name === 'string' && file.name.trim()
        ? file.name.trim()
        : isImage
          ? `screenshot.${ext}`
          : '';
    const filename = sanitizeChatAttachmentFilename(rawName, resolvedMime);
    const previewUrl = isImage ? URL.createObjectURL(file) : '';
    const sizeLabel = formatChatFileSize(file.size);
    const staged = {
      file,
      kind,
      previewUrl,
      filename,
      alt: '',
      size: file.size,
      mimeType: resolvedMime,
      width: null,
      height: null,
    };
    stagedChatImage = staged;
    renderStagedDom(staged);
    clearChatStatus?.();
    announcer?.announcePolite(
      t(isImage ? 'chat.stagedAnnounce' : 'chat.stagedFileAnnounce', {
        name: filename,
        size: sizeLabel,
      }),
      {
        dedupeKey: 'chat-staged-added',
        forceRepeat: true,
      },
    );
    return true;
  }

  async function uploadStaged() {
    const staged = stagedChatImage;
    if (!staged?.file) return { ok: false, errorKey: 'chat.imageUploadFailed' };
    const roomId = getActiveRoomId?.();
    const token = getSessionToken?.();
    if (!roomId || !token || !fetchFn) {
      return { ok: false, errorKey: 'chat.imageOfflineRejected' };
    }
    try {
      const isImage = staged.kind === 'image';
      const altSource = isImage
        ? stagedAltInput && typeof stagedAltInput.value === 'string'
          ? stagedAltInput.value
          : staged.alt
        : '';
      const formData = new FormData();
      formData.append('file', staged.file, staged.filename);
      formData.append('filename', staged.filename);
      formData.append('mimeType', staged.mimeType);
      if (isImage && staged.width !== null && staged.width !== undefined) {
        formData.append('width', String(staged.width));
      }
      if (isImage && staged.height !== null && staged.height !== undefined) {
        formData.append('height', String(staged.height));
      }
      formData.append('alt', normalizeChatAttachmentAlt(altSource));
      const response = await fetchFn(`/api/rooms/${encodeURIComponent(roomId)}/chat-assets`, {
        method: 'POST',
        headers: {
          'X-Coco-Session-Token': token,
        },
        body: formData,
      });
      if (!response.ok) {
        let errorCode = '';
        try {
          const errBody = await response.json();
          errorCode = typeof errBody?.error === 'string' ? errBody.error : '';
        } catch {
          // Fallback to status code mapping below.
        }
        if (response.status === 413 || errorCode === 'image_too_large') {
          return { ok: false, errorKey: 'chat.imageTooLarge' };
        }
        if (errorCode === 'invalid_utf8_encoding') {
          return { ok: false, errorKey: 'chat.fileInvalidUtf8' };
        }
        if (errorCode === 'invalid_json_syntax') {
          return { ok: false, errorKey: 'chat.fileInvalidJson' };
        }
        if (response.status === 415 || errorCode === 'unsupported_media_type') {
          return { ok: false, errorKey: 'chat.imageUnsupportedType' };
        }
        if (response.status === 429 || errorCode === 'rate_limited') {
          return { ok: false, errorKey: 'chat.imageRateLimited' };
        }
        if (response.status === 507 || errorCode === 'chat_storage_full') {
          return { ok: false, errorKey: 'chat.imageStorageFull' };
        }
        return { ok: false, errorKey: 'chat.imageUploadFailed' };
      }
      const data = await response.json();
      if (!data?.attachment?.assetId) {
        return { ok: false, errorKey: 'chat.imageUploadFailed' };
      }
      return { ok: true, attachment: data.attachment };
    } catch {
      return { ok: false, errorKey: 'chat.imageUploadFailed' };
    }
  }

  const lightboxShell = createModalDialogShell({
    modal: lightboxEl,
    backdrop: null,
    closeBtn: lightboxClose,
    initialFocusEl: lightboxClose,
    isOpen: isLightboxOpen,
    onClose: (reason) => {
      overlayManager?.close('chat-lightbox', { reason });
    },
    wireFocusTrap: wireFocusTrap
      ? (modal, opts) => wireFocusTrap(modal, { ...opts, target: doc })
      : null,
  });

  function applyLightboxState(open) {
    if (!lightboxEl) return;
    if (open) {
      lightboxShell.open();
    } else {
      lightboxShell.close();
      activeLightboxMessageId = null;
      if (lightboxImg) {
        delete lightboxImg.dataset.assetUrl;
        lightboxImg.alt = '';
      }
      setLightboxState('idle');
      evictBlobCacheIfNeeded();
    }
  }

  function openLightbox(payload, triggerEl = null) {
    if (!lightboxEl || !payload?.attachment?.url) return;
    activeLightboxMessageId = payload.messageId ?? null;
    if (lightboxImg) {
      lightboxImg.dataset.assetUrl = payload.attachment.url;
      lightboxImg.alt =
        normalizeChatAttachmentAlt(payload.attachment.alt) || t('chat.imageAltFallback');
      const resolvedSrc = loadAttachmentSrc(payload.attachment.url, lightboxImg);
      if (resolvedSrc) {
        setLightboxState('loaded', resolvedSrc);
      } else if (!inFlight.has(payload.attachment.url)) {
        setLightboxState(failedAssets.has(payload.attachment.url) ? 'error' : 'idle');
      }
    }
    if (lightboxAuthor) {
      lightboxAuthor.textContent = payload.name ?? '';
      if (payload.color) {
        lightboxAuthor.style.color = payload.color;
      } else {
        lightboxAuthor.style.removeProperty('color');
      }
    }
    const caption = typeof payload.text === 'string' ? payload.text.trim() : '';
    if (lightboxCaption) {
      lightboxCaption.textContent = caption;
      lightboxCaption.hidden = !caption;
    }
    if (lightboxSep) {
      lightboxSep.hidden = !caption;
    }
    if (lightboxTime) {
      const ts = Number.isFinite(payload.timestamp) ? payload.timestamp : Date.now();
      lightboxTime.dateTime = new Date(ts).toISOString();
      lightboxTime.textContent = formatChatTime(ts);
    }
    if (overlayManager) {
      overlayManager.open('chat-lightbox', { opener: triggerEl });
    } else {
      applyLightboxState(true);
    }
  }

  overlayManager?.register('chat-lightbox', {
    element: lightboxEl,
    fallbackTrigger: chatInput,
    isOpen: isLightboxOpen,
    open: () => applyLightboxState(true),
    close: () => applyLightboxState(false),
  });

  stagedRemove?.addEventListener('click', () => {
    clearStaged({ announce: true });
    chatInput?.focus?.();
  });
  stagedAltInput?.addEventListener('input', () => {
    if (stagedChatImage) {
      stagedChatImage.alt = stagedAltInput.value;
    }
  });
  stagedAltInput?.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' || event.isComposing || event.keyCode === 229) return;
    event.preventDefault?.();
    chatForm?.requestSubmit?.();
  });
  lightboxEl?.addEventListener('click', (event) => {
    if (event.target === lightboxEl) {
      overlayManager?.close('chat-lightbox', { reason: 'pointer' });
    }
  });
  lightboxRetry?.addEventListener('click', (event) => {
    event?.stopPropagation?.();
    const assetUrl = lightboxImg?.dataset?.assetUrl;
    if (!assetUrl) return;
    retryAsset(assetUrl);
  });

  async function submitStaged({
    text,
    target,
    scope,
    replyToId,
    chatSubmit,
    isSocketOpen,
    sendPayload,
    onSent,
  }) {
    if (!stagedChatImage || uploading) return;
    uploading = true;
    if (chatAttachBtn) chatAttachBtn.disabled = true;
    if (chatSubmit) chatSubmit.disabled = true;
    if (stagedAltInput) stagedAltInput.disabled = true;
    showChatStatus?.(t('chat.imageUploading'));
    let uploadedAttachment = null;
    try {
      const uploadResult = await uploadStaged();
      if (!uploadResult.ok) {
        const errMsg = t(uploadResult.errorKey);
        if (uploadResult.errorKey === 'chat.imageStorageFull') {
          showChatStatus?.(errMsg, { persist: true });
        } else {
          showChatStatus?.(errMsg);
        }
        announcer?.announcePolite(errMsg, {
          dedupeKey: 'chat-image-upload-error',
          forceRepeat: true,
        });
        return;
      }
      uploadedAttachment = {
        assetId: uploadResult.attachment.assetId,
        alt: uploadResult.attachment.alt,
      };
    } finally {
      uploading = false;
      if (chatAttachBtn) chatAttachBtn.disabled = false;
      if (chatSubmit) chatSubmit.disabled = false;
      if (stagedAltInput) stagedAltInput.disabled = false;
    }
    if (!isSocketOpen?.()) {
      showChatStatus?.(t('chat.imageOfflineRejected'));
      return;
    }
    const isGroupTarget = Boolean(
      target?.isGroup && Array.isArray(target.ids) && target.ids.length >= 2,
    );
    const payload = target
      ? {
          type: 'chat',
          text,
          ...(isGroupTarget ? { toIds: [...target.ids] } : { to: target.id }),
          attachment: uploadedAttachment,
          ...(replyToId ? { replyTo: replyToId } : {}),
        }
      : {
          type: 'chat',
          text,
          scope,
          attachment: uploadedAttachment,
          ...(replyToId ? { replyTo: replyToId } : {}),
        };
    sendPayload?.(payload);
    clearStaged({ announce: false });
    onSent?.({ target, scope });
  }

  function applyExpiredDownloadState(downloadBtn, labelEl, filename) {
    if (downloadBtn) {
      downloadBtn.disabled = true;
      downloadBtn.removeAttribute?.('aria-disabled');
      downloadBtn.removeAttribute?.('aria-busy');
      if (downloadBtn.dataset) {
        delete downloadBtn.dataset.downloading;
        downloadBtn.dataset.expired = 'true';
      }
      downloadBtn.setAttribute?.('aria-label', t('chat.fileDownloadExpired', { name: filename }));
    }
    if (labelEl) {
      if (labelEl.dataset) labelEl.dataset.i18n = 'chat.fileUnavailable';
      labelEl.textContent = t('chat.fileUnavailable');
    }
  }

  async function downloadFileAttachment(attachment, downloadBtn, labelEl, targetDoc = doc) {
    const assetUrl = attachment?.url;
    if (typeof assetUrl !== 'string' || !assetUrl) return false;
    const filename = sanitizeChatAttachmentFilename(
      attachment.filename ?? attachment.alt ?? '',
      attachment.mimeType,
    );
    const token = getSessionToken?.();
    if (!token || !fetchFn) {
      const errMsg = t('chat.fileDownloadFailed', { name: filename });
      showChatStatus?.(errMsg);
      announcer?.announcePolite?.(errMsg, {
        dedupeKey: 'chat-file-download-error',
        forceRepeat: true,
      });
      return false;
    }
    if (downloadBtn) {
      if (
        downloadBtn.disabled ||
        downloadBtn.getAttribute?.('aria-disabled') === 'true' ||
        downloadBtn.dataset?.downloading === 'true'
      ) {
        return false;
      }
      downloadBtn.setAttribute?.('aria-disabled', 'true');
      downloadBtn.setAttribute?.('aria-busy', 'true');
      if (downloadBtn.dataset) downloadBtn.dataset.downloading = 'true';
    }
    if (labelEl) {
      labelEl.textContent = t('chat.fileDownloading');
    }
    let expired = false;
    try {
      const res = await fetchFn(assetUrl, {
        headers: {
          'X-Coco-Session-Token': token,
        },
      });
      if (res?.status === 404) {
        expired = true;
        expiredAssetUrls.add(assetUrl);
        applyExpiredDownloadState(downloadBtn, labelEl, filename);
        const errMsg = t('chat.fileDownloadExpired', { name: filename });
        showChatStatus?.(errMsg);
        announcer?.announcePolite?.(errMsg, {
          dedupeKey: 'chat-file-download-error',
          forceRepeat: true,
        });
        return false;
      }
      if (!res?.ok) throw new Error('file_download_failed');
      const blob = await res.blob();
      if (!blob) throw new Error('file_download_empty');
      const blobUrl = URL.createObjectURL(blob);
      const link = targetDoc.createElement('a');
      link.href = blobUrl;
      link.download = filename;
      link.rel = 'noopener';
      if (link.style) link.style.display = 'none';
      targetDoc.body?.append?.(link);
      link.click?.();
      link.remove?.();
      setTimeout(() => {
        URL.revokeObjectURL(blobUrl);
      }, 1000);
      announcer?.announcePolite?.(t('chat.fileDownloadedAnnounce', { name: filename }), {
        dedupeKey: 'chat-file-downloaded',
        forceRepeat: true,
      });
      return true;
    } catch {
      const errMsg = t('chat.fileDownloadFailed', { name: filename });
      showChatStatus?.(errMsg);
      announcer?.announcePolite?.(errMsg, {
        dedupeKey: 'chat-file-download-error',
        forceRepeat: true,
      });
      return false;
    } finally {
      if (!expired) {
        if (downloadBtn) {
          downloadBtn.removeAttribute?.('aria-disabled');
          downloadBtn.removeAttribute?.('aria-busy');
          if (downloadBtn.dataset) delete downloadBtn.dataset.downloading;
        }
        if (labelEl) {
          labelEl.textContent = t('chat.fileDownload');
        }
      }
    }
  }

  function renderAttachment(container, payload, targetDoc = doc) {
    const attachment = payload?.attachment;
    if (!container || !attachment?.url) return;
    const isSlot = container.className === 'chat-attachment';
    const mediaWrap = isSlot ? container : targetDoc.createElement('div');
    if (!isSlot) mediaWrap.className = 'chat-attachment';
    mediaWrap.textContent = '';

    const isImage = attachment.kind
      ? attachment.kind === 'image'
      : !attachment.mimeType || isAllowedChatImageMime(attachment.mimeType);

    if (!isImage) {
      if (mediaWrap.dataset) mediaWrap.dataset.kind = 'file';
      const filename = sanitizeChatAttachmentFilename(
        attachment.filename ?? attachment.alt ?? '',
        attachment.mimeType,
      );
      const sizeLabel =
        typeof attachment.bytes === 'number' && Number.isFinite(attachment.bytes)
          ? formatChatFileSize(attachment.bytes)
          : '';
      const badgeLabel = getChatAttachmentBadgeLabel(attachment.mimeType, filename);

      const card = targetDoc.createElement('div');
      card.className = 'chat-file-card';
      card.setAttribute('role', 'group');
      card.setAttribute(
        'aria-label',
        t('chat.fileCardAria', { name: filename, size: sizeLabel || badgeLabel }),
      );

      const badgeEl = targetDoc.createElement('span');
      badgeEl.className = 'chat-file-badge';
      badgeEl.setAttribute('aria-hidden', 'true');
      badgeEl.textContent = badgeLabel;

      const infoEl = targetDoc.createElement('div');
      infoEl.className = 'chat-file-info';

      const nameEl = targetDoc.createElement('span');
      nameEl.className = 'chat-file-name';
      nameEl.title = filename;
      const activeQuery =
        typeof payload?.searchQuery === 'string'
          ? payload.searchQuery
          : typeof getChatQuery === 'function'
            ? getChatQuery()
            : '';
      renderHighlightedFilename(nameEl, filename, activeQuery, targetDoc);

      infoEl.append(nameEl);
      if (sizeLabel) {
        const sizeEl = targetDoc.createElement('span');
        sizeEl.className = 'chat-file-size';
        sizeEl.textContent = sizeLabel;
        infoEl.append(sizeEl);
      }

      const ns = 'http://www.w3.org/2000/svg';
      const mkSvg = (tag) =>
        targetDoc.createElementNS
          ? targetDoc.createElementNS(ns, tag)
          : targetDoc.createElement(tag);
      const dlIcon = mkSvg('svg');
      dlIcon.setAttribute('class', 'chat-file-download-icon');
      dlIcon.setAttribute('viewBox', '0 0 24 24');
      dlIcon.setAttribute('fill', 'none');
      dlIcon.setAttribute('stroke', 'currentColor');
      dlIcon.setAttribute('stroke-width', '2');
      dlIcon.setAttribute('stroke-linecap', 'round');
      dlIcon.setAttribute('stroke-linejoin', 'round');
      dlIcon.setAttribute('aria-hidden', 'true');
      const dlPath = mkSvg('path');
      dlPath.setAttribute('d', 'M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4');
      const dlPoly = mkSvg('polyline');
      dlPoly.setAttribute('points', '7 10 12 15 17 10');
      const dlLine = mkSvg('line');
      dlLine.setAttribute('x1', '12');
      dlLine.setAttribute('y1', '15');
      dlLine.setAttribute('x2', '12');
      dlLine.setAttribute('y2', '3');
      dlIcon.append(dlPath, dlPoly, dlLine);

      const dlLabel = targetDoc.createElement('span');
      dlLabel.className = 'chat-file-download-label';
      dlLabel.dataset.i18n = 'chat.fileDownload';
      dlLabel.textContent = t('chat.fileDownload');

      const downloadBtn = targetDoc.createElement('button');
      downloadBtn.type = 'button';
      downloadBtn.className = 'chat-file-download target-min';
      downloadBtn.dataset.assetId = attachment.assetId ?? '';
      downloadBtn.dataset.assetUrl = attachment.url;
      downloadBtn.setAttribute(
        'aria-label',
        t('chat.fileDownloadAria', { name: filename, size: sizeLabel || badgeLabel }),
      );
      downloadBtn.append(dlIcon, dlLabel);
      downloadBtn.addEventListener('click', (event) => {
        event?.stopPropagation?.();
        void downloadFileAttachment(attachment, downloadBtn, dlLabel, targetDoc);
      });
      if (expiredAssetUrls.has(attachment.url)) {
        applyExpiredDownloadState(downloadBtn, dlLabel, filename);
      }

      card.append(badgeEl, infoEl, downloadBtn);
      mediaWrap.append(card);
      if (!isSlot) container.append(mediaWrap);
      return;
    }

    if (mediaWrap.dataset) mediaWrap.dataset.kind = 'image';

    const thumbBtn = targetDoc.createElement('button');
    thumbBtn.type = 'button';
    thumbBtn.className = 'chat-attachment-btn';
    thumbBtn.dataset.assetId = attachment.assetId;
    thumbBtn.dataset.assetUrl = attachment.url;
    const altText = normalizeChatAttachmentAlt(attachment.alt);
    thumbBtn.setAttribute(
      'aria-label',
      altText
        ? t('chat.imageOpenLightboxWithAltAria', { name: payload.name ?? '', alt: altText })
        : t('chat.imageOpenLightboxAria', { name: payload.name ?? '' }),
    );

    const img = targetDoc.createElement('img');
    img.className = 'chat-attachment-thumb';
    img.alt = altText || t('chat.imageAltFallback');
    img.loading = 'lazy';
    img.decoding = 'async';
    img.dataset.assetUrl = attachment.url;
    if (attachment.width) img.width = attachment.width;
    if (attachment.height) img.height = attachment.height;
    trackedThumbs.add(img);

    const loadingEl = targetDoc.createElement('span');
    loadingEl.className = 'chat-attachment-loading';
    loadingEl.setAttribute('aria-hidden', 'true');
    loadingEl.hidden = true;
    const spinnerEl = targetDoc.createElement('span');
    spinnerEl.className = 'chat-image-spinner';
    const loadingText = targetDoc.createElement('span');
    loadingText.className = 'chat-attachment-loading-text';
    loadingText.dataset.i18n = 'chat.imageLoading';
    loadingText.textContent = t('chat.imageLoading');
    loadingEl.append(spinnerEl, loadingText);

    const expandBadge = targetDoc.createElement('span');
    expandBadge.className = 'chat-attachment-expand';
    expandBadge.setAttribute('aria-hidden', 'true');
    const ns = 'http://www.w3.org/2000/svg';
    const mkSvg = (tag) =>
      targetDoc.createElementNS ? targetDoc.createElementNS(ns, tag) : targetDoc.createElement(tag);
    const expandIcon = mkSvg('svg');
    expandIcon.setAttribute('viewBox', '0 0 24 24');
    expandIcon.setAttribute('aria-hidden', 'true');
    const useEl = mkSvg('use');
    useEl.setAttribute('href', '#icon-expand');
    expandIcon.append(useEl);
    expandBadge.append(expandIcon);

    thumbBtn.append(img, loadingEl, expandBadge);
    thumbBtn.addEventListener('click', (event) => {
      event?.stopPropagation?.();
      openLightbox(payload, thumbBtn);
    });

    const errorEl = targetDoc.createElement('div');
    errorEl.className = 'chat-attachment-error';
    errorEl.hidden = true;
    const errorIcon = mkSvg('svg');
    errorIcon.setAttribute('class', 'chat-image-error-icon');
    errorIcon.setAttribute('viewBox', '0 0 24 24');
    errorIcon.setAttribute('fill', 'none');
    errorIcon.setAttribute('stroke', 'currentColor');
    errorIcon.setAttribute('stroke-width', '1.6');
    errorIcon.setAttribute('stroke-linecap', 'round');
    errorIcon.setAttribute('stroke-linejoin', 'round');
    errorIcon.setAttribute('aria-hidden', 'true');
    const errRect = mkSvg('rect');
    errRect.setAttribute('x', '3');
    errRect.setAttribute('y', '3');
    errRect.setAttribute('width', '18');
    errRect.setAttribute('height', '18');
    errRect.setAttribute('rx', '2');
    errRect.setAttribute('ry', '2');
    const errCircle = mkSvg('circle');
    errCircle.setAttribute('cx', '8.5');
    errCircle.setAttribute('cy', '8.5');
    errCircle.setAttribute('r', '1.5');
    const errPath = mkSvg('path');
    errPath.setAttribute('d', 'M21 15l-5-5L5 21');
    const errSlash = mkSvg('line');
    errSlash.setAttribute('x1', '2');
    errSlash.setAttribute('y1', '2');
    errSlash.setAttribute('x2', '22');
    errSlash.setAttribute('y2', '22');
    errorIcon.append(errRect, errCircle, errPath, errSlash);

    const errorText = targetDoc.createElement('span');
    errorText.className = 'chat-attachment-error-text';
    errorText.dataset.i18n = 'chat.imageLoadErrorTitle';
    errorText.textContent = t('chat.imageLoadErrorTitle');

    const retryBtn = targetDoc.createElement('button');
    retryBtn.type = 'button';
    retryBtn.className = 'chat-attachment-retry target-min';
    retryBtn.dataset.i18n = 'chat.imageRetry';
    retryBtn.textContent = t('chat.imageRetry');
    retryBtn.addEventListener('click', (event) => {
      event?.stopPropagation?.();
      retryAsset(attachment.url);
    });
    errorEl.append(errorIcon, errorText, retryBtn);

    thumbMeta.set(img, {
      mediaWrap,
      thumbBtn,
      loadingEl,
      errorEl,
      retryBtn,
      state: 'idle',
    });

    mediaWrap.append(thumbBtn, errorEl);
    if (!isSlot) container.append(mediaWrap);

    const cachedSrc = touchBlobCache(attachment.url);
    if (cachedSrc) {
      setThumbnailState(img, 'loaded', cachedSrc);
    } else if (inFlight.has(attachment.url)) {
      setThumbnailState(img, 'loading');
    } else if (failedAssets.has(attachment.url)) {
      setThumbnailState(img, 'error');
    } else {
      setThumbnailState(img, 'idle');
      observeThumb(img);
    }
  }

  return {
    hasStaged: () => Boolean(stagedChatImage),
    isUploading: () => uploading,
    getBlobCacheSize: () => blobCache.size,
    getObservedCount: () => observedThumbs.size,
    getAssetState,
    getLightboxState: () => lightboxState,
    stageFile,
    clearStaged,
    detachStaged,
    restoreStaged,
    disposeDetachedStaged,
    uploadStaged,
    submitStaged,
    loadAttachmentSrc,
    retryAsset,
    openLightbox,
    renderAttachment,
    syncFilenameHighlights(
      container = chatLog,
      query = typeof getChatQuery === 'function' ? getChatQuery() : '',
      targetDoc = doc,
    ) {
      if (!container || typeof container.querySelectorAll !== 'function') return;
      const nameEls = container.querySelectorAll('.chat-file-name');
      for (const nameEl of nameEls) {
        const filename = nameEl.dataset?.filename || nameEl.title || nameEl.textContent || '';
        renderHighlightedFilename(nameEl, filename, query, targetDoc);
      }
    },
    unobserveContainer,
    syncVisibleAttachments,
    handleMessageDeleted(messageId, assetUrl) {
      if (assetUrl) {
        revokeAssetBlob(assetUrl);
        expiredAssetUrls.delete(assetUrl);
      }
      if (activeLightboxMessageId && messageId === activeLightboxMessageId) {
        overlayManager?.close('chat-lightbox', { reason: 'programmatic' });
      }
    },
    reset() {
      for (const img of [...observedThumbs]) {
        thumbnailObserver?.unobserve?.(img);
      }
      observedThumbs.clear();
      pendingFallback.clear();
      trackedThumbs.clear();
      expiredAssetUrls.clear();
      clearStaged({ announce: false });
      for (const url of detachedPreviewUrls) {
        URL.revokeObjectURL(url);
      }
      detachedPreviewUrls.clear();
      clearBlobCache();
      overlayManager?.close('chat-lightbox', { reason: 'programmatic', restoreFocus: false });
    },
  };
}
