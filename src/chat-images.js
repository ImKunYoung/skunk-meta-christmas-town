import {
  CHAT_IMAGE_ALT_MAX_LENGTH,
  CHAT_IMAGE_MAX_BYTES,
  formatChatFileSize,
  isAllowedChatImageMime,
  normalizeChatAttachmentAlt,
} from '../shared/chat-attachments.js';
import { createModalDialogShell, wireFocusTrap as defaultWireFocusTrap } from './focus.js';

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
    reader.onerror = () => reject(new Error('read_failed'));
    reader.readAsDataURL(file);
  });
}

export const DEFAULT_CHAT_IMAGE_BLOB_CACHE_LIMIT = 24;
export const DEFAULT_CHAT_IMAGE_OBSERVER_ROOT_MARGIN = '120px 0px';

export function createChatImageController({
  hud,
  overlayManager,
  isChatComposerBlocked,
  getActiveRoomId,
  getSessionToken,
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
  const chatAttachBtn = doc.getElementById('chat-attach-btn');
  const blobCacheLimit =
    Number.isInteger(maxBlobCacheEntries) && maxBlobCacheEntries > 0
      ? maxBlobCacheEntries
      : DEFAULT_CHAT_IMAGE_BLOB_CACHE_LIMIT;
  let stagedChatImage = null;
  let uploading = false;
  const blobCache = new Map();
  const inFlight = new Map();
  const trackedThumbs = new Set();
  const observedThumbs = new Set();
  const pendingFallback = new Set();
  let fallbackFlushScheduled = false;
  let cacheEpoch = 0;
  let activeLightboxMessageId = null;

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
    stagedEl.innerHTML = `<div class="chat-staged-top"><div class="chat-staged-info"><img id="chat-staged-thumb" class="chat-staged-thumb" alt="" /><span id="chat-staged-meta" class="chat-staged-meta"></span></div><button type="button" id="chat-staged-remove" class="chat-staged-remove target-min" aria-label="${t('chat.stagedRemoveAria')}" data-i18n-aria-label="chat.stagedRemoveAria" title="${t('chat.stagedRemoveAria')}" data-i18n-title="chat.stagedRemoveAria"><svg viewBox="0 0 24 24" aria-hidden="true"><use href="#icon-close"/></svg></button></div><div class="chat-staged-alt-row"><label for="chat-staged-alt" class="chat-staged-alt-label" data-i18n="chat.stagedAltLabel">${t('chat.stagedAltLabel')}</label><input id="chat-staged-alt" class="chat-staged-alt-input" type="text" maxlength="${CHAT_IMAGE_ALT_MAX_LENGTH}" autocomplete="off" placeholder="${t('chat.stagedAltPlaceholder')}" data-i18n-placeholder="chat.stagedAltPlaceholder" /></div>`;
    chatBody.insertBefore(stagedEl, chatForm);
  }
  const stagedThumb = doc.getElementById('chat-staged-thumb');
  const stagedMeta = doc.getElementById('chat-staged-meta');
  const stagedRemove = doc.getElementById('chat-staged-remove');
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
    lightboxEl.innerHTML = `<div class="chat-lightbox-card"><button type="button" id="chat-lightbox-close" class="chat-lightbox-close target-min" aria-label="${t('chat.lightboxCloseAria')}" data-i18n-aria-label="chat.lightboxCloseAria" title="${t('chat.lightboxCloseAria')}" data-i18n-title="chat.lightboxCloseAria"><svg viewBox="0 0 24 24" aria-hidden="true"><use href="#icon-close"/></svg></button><div class="chat-lightbox-media"><img id="chat-lightbox-img" class="chat-lightbox-img" alt="" /></div><div class="chat-lightbox-footer"><div class="chat-lightbox-meta"><span id="chat-lightbox-author" class="chat-lightbox-author"></span><span id="chat-lightbox-sep" class="chat-lightbox-sep" aria-hidden="true">·</span><span id="chat-lightbox-caption" class="chat-lightbox-caption"></span></div><time id="chat-lightbox-time" class="chat-lightbox-time"></time></div></div>`;
    hud.append(lightboxEl);
  }
  const lightboxClose = doc.getElementById('chat-lightbox-close');
  const lightboxImg = doc.getElementById('chat-lightbox-img');
  const lightboxAuthor = doc.getElementById('chat-lightbox-author');
  const lightboxSep = doc.getElementById('chat-lightbox-sep');
  const lightboxCaption = doc.getElementById('chat-lightbox-caption');
  const lightboxTime = doc.getElementById('chat-lightbox-time');
  const isLightboxOpen = () => Boolean(lightboxEl && !lightboxEl.hidden);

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
        if (hasImageSrc(img)) {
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
        if (resolved) img.src = resolved;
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
      if (resolved) img.src = resolved;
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
    for (const img of [...trackedThumbs]) {
      if (img.dataset?.assetUrl !== assetUrl) continue;
      if (!isThumbnailConnected(img)) {
        untrackThumb(img);
        continue;
      }
      img.removeAttribute?.('src');
      if ('src' in img && img.src) img.src = '';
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
      if (isThumbnailHidden(img)) continue;
      const assetUrl = img.dataset?.assetUrl;
      if (!assetUrl) continue;
      const cached = touchBlobCache(assetUrl);
      if (cached) {
        img.src = cached;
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
        if (resolved) img.src = resolved;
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
  }

  function clearBlobCache() {
    cacheEpoch += 1;
    for (const blobUrl of blobCache.values()) {
      URL.revokeObjectURL(blobUrl);
    }
    blobCache.clear();
    inFlight.clear();
  }

  function loadAttachmentSrc(assetUrl, imgEl) {
    if (typeof assetUrl !== 'string' || !assetUrl) return '';
    const cached = touchBlobCache(assetUrl);
    if (cached) return cached;
    const token = getSessionToken?.();
    if (!token || !fetchFn) return '';
    let pending = inFlight.get(assetUrl);
    if (!pending) {
      const requestEpoch = cacheEpoch;
      pending = fetchFn(assetUrl, {
        headers: {
          'X-Coco-Session-Token': token,
        },
      })
        .then((res) => (res.ok ? res.blob() : null))
        .then((blob) => {
          if (!blob) return null;
          if (requestEpoch !== cacheEpoch || inFlight.get(assetUrl) !== pending) {
            return null;
          }
          const blobUrl = URL.createObjectURL(blob);
          setBlobCache(assetUrl, blobUrl);
          return blobUrl;
        })
        .catch(() => null)
        .finally(() => {
          if (inFlight.get(assetUrl) === pending) {
            inFlight.delete(assetUrl);
          }
        });
      inFlight.set(assetUrl, pending);
    }
    pending.then((blobUrl) => {
      if (blobUrl && imgEl && imgEl.dataset?.assetUrl === assetUrl) {
        if (imgEl === lightboxImg || isThumbnailConnected(imgEl)) {
          imgEl.src = blobUrl;
        }
      }
    });
    return '';
  }

  function clearStaged({ announce = false } = {}) {
    if (stagedChatImage?.previewUrl) {
      URL.revokeObjectURL(stagedChatImage.previewUrl);
    }
    stagedChatImage = null;
    if (chatImageInput) chatImageInput.value = '';
    if (stagedThumb) {
      stagedThumb.removeAttribute('src');
      stagedThumb.alt = '';
    }
    if (stagedMeta) stagedMeta.textContent = '';
    if (stagedAltInput) {
      stagedAltInput.value = '';
      stagedAltInput.disabled = false;
    }
    if (stagedEl) stagedEl.hidden = true;
    if (chatAttachBtn) delete chatAttachBtn.dataset.staged;
    if (announce) {
      announcer?.announcePolite(t('chat.stagedRemovedAnnounce'), {
        dedupeKey: 'chat-staged-removed',
        forceRepeat: true,
      });
    }
  }

  function stageFile(file) {
    if (!file || uploading) return false;
    if (isChatComposerBlocked?.()) {
      const prompt = t('chat.dmPrompt');
      showChatStatus?.(prompt);
      announcer?.announcePolite(prompt, { dedupeKey: 'chat-dm-prompt', forceRepeat: true });
      return false;
    }
    if (!isAllowedChatImageMime(file.type)) {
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
    const ext = file.type === 'image/jpeg' ? 'jpg' : file.type === 'image/webp' ? 'webp' : 'png';
    const rawName =
      typeof file.name === 'string' && file.name.trim() ? file.name.trim() : `screenshot.${ext}`;
    const filename = normalizeChatAttachmentAlt(rawName) || `screenshot.${ext}`;
    const previewUrl = URL.createObjectURL(file);
    const sizeLabel = formatChatFileSize(file.size);
    const staged = {
      file,
      previewUrl,
      filename,
      alt: '',
      size: file.size,
      mimeType: file.type,
      width: null,
      height: null,
    };
    stagedChatImage = staged;
    if (stagedThumb) {
      stagedThumb.onload = () => {
        if (stagedChatImage === staged) {
          staged.width = stagedThumb.naturalWidth || null;
          staged.height = stagedThumb.naturalHeight || null;
        }
      };
      stagedThumb.src = previewUrl;
      stagedThumb.alt = '';
    }
    if (stagedMeta) {
      stagedMeta.textContent = `${filename} (${sizeLabel})`;
    }
    if (stagedAltInput) {
      stagedAltInput.value = '';
      stagedAltInput.disabled = false;
    }
    if (stagedEl) stagedEl.hidden = false;
    if (chatAttachBtn) chatAttachBtn.dataset.staged = 'true';
    clearChatStatus?.();
    announcer?.announcePolite(t('chat.stagedAnnounce', { name: filename, size: sizeLabel }), {
      dedupeKey: 'chat-staged-added',
      forceRepeat: true,
    });
    return true;
  }

  async function uploadStaged() {
    const staged = stagedChatImage;
    if (!staged) return { ok: false, errorKey: 'chat.imageUploadFailed' };
    const roomId = getActiveRoomId?.();
    const token = getSessionToken?.();
    if (!roomId || !token || !fetchFn) {
      return { ok: false, errorKey: 'chat.imageOfflineRejected' };
    }
    let dataUrl = '';
    try {
      dataUrl = await readFileAsDataUrl(staged.file);
    } catch {
      return { ok: false, errorKey: 'chat.imageUploadFailed' };
    }
    if (!dataUrl) {
      return { ok: false, errorKey: 'chat.imageUploadFailed' };
    }
    try {
      const altSource =
        stagedAltInput && typeof stagedAltInput.value === 'string'
          ? stagedAltInput.value
          : staged.alt;
      const response = await fetchFn(`/api/rooms/${encodeURIComponent(roomId)}/chat-assets`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Coco-Session-Token': token,
        },
        body: JSON.stringify({
          data: dataUrl,
          mimeType: staged.mimeType,
          width: staged.width,
          height: staged.height,
          alt: normalizeChatAttachmentAlt(altSource),
        }),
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
        if (response.status === 415 || errorCode === 'unsupported_media_type') {
          return { ok: false, errorKey: 'chat.imageUnsupportedType' };
        }
        if (response.status === 429 || errorCode === 'rate_limited') {
          return { ok: false, errorKey: 'chat.imageRateLimited' };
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
        lightboxImg.removeAttribute('src');
        delete lightboxImg.dataset.assetUrl;
        lightboxImg.alt = '';
      }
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
        lightboxImg.src = resolvedSrc;
      } else {
        lightboxImg.removeAttribute('src');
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
        showChatStatus?.(errMsg);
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
    const payload = target
      ? {
          type: 'chat',
          text,
          to: target.id,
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

  function renderAttachment(container, payload, targetDoc = doc) {
    const attachment = payload?.attachment;
    if (!container || !attachment?.url) return;
    const isSlot = container.className === 'chat-attachment';
    const mediaWrap = isSlot ? container : targetDoc.createElement('div');
    if (!isSlot) mediaWrap.className = 'chat-attachment';
    mediaWrap.textContent = '';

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
    const cachedSrc = touchBlobCache(attachment.url);
    if (cachedSrc) {
      img.src = cachedSrc;
    }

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

    thumbBtn.append(img, expandBadge);
    thumbBtn.addEventListener('click', (event) => {
      event?.stopPropagation?.();
      openLightbox(payload, thumbBtn);
    });
    mediaWrap.append(thumbBtn);
    if (!isSlot) container.append(mediaWrap);
    if (!cachedSrc) {
      observeThumb(img);
    }
  }

  return {
    hasStaged: () => Boolean(stagedChatImage),
    isUploading: () => uploading,
    getBlobCacheSize: () => blobCache.size,
    getObservedCount: () => observedThumbs.size,
    stageFile,
    clearStaged,
    uploadStaged,
    submitStaged,
    loadAttachmentSrc,
    openLightbox,
    renderAttachment,
    unobserveContainer,
    syncVisibleAttachments,
    handleMessageDeleted(messageId, assetUrl) {
      if (assetUrl) revokeAssetBlob(assetUrl);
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
      clearStaged({ announce: false });
      clearBlobCache();
      overlayManager?.close('chat-lightbox', { reason: 'programmatic', restoreFocus: false });
    },
  };
}
