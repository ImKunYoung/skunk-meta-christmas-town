import {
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
} = {}) {
  const chatBody = doc.getElementById('chat-body');
  const chatForm = doc.getElementById('chat-form');
  const chatInput = doc.getElementById('chat-input');
  const chatImageInput = doc.getElementById('chat-image-input');
  const chatAttachBtn = doc.getElementById('chat-attach-btn');
  let stagedChatImage = null;
  let uploading = false;
  const blobCache = new Map();
  const inFlight = new Map();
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
    stagedEl.innerHTML = `<div class="chat-staged-info"><img id="chat-staged-thumb" class="chat-staged-thumb" alt="" /><span id="chat-staged-meta" class="chat-staged-meta"></span></div><button type="button" id="chat-staged-remove" class="chat-staged-remove target-min" aria-label="${t('chat.stagedRemoveAria')}" data-i18n-aria-label="chat.stagedRemoveAria" title="${t('chat.stagedRemoveAria')}" data-i18n-title="chat.stagedRemoveAria"><svg viewBox="0 0 24 24" aria-hidden="true"><use href="#icon-close"/></svg></button>`;
    chatBody.insertBefore(stagedEl, chatForm);
  }
  const stagedThumb = doc.getElementById('chat-staged-thumb');
  const stagedMeta = doc.getElementById('chat-staged-meta');
  const stagedRemove = doc.getElementById('chat-staged-remove');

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
    for (const blobUrl of blobCache.values()) {
      URL.revokeObjectURL(blobUrl);
    }
    blobCache.clear();
    inFlight.clear();
  }

  function loadAttachmentSrc(assetUrl, imgEl) {
    if (typeof assetUrl !== 'string' || !assetUrl) return '';
    const cached = blobCache.get(assetUrl);
    if (cached) return cached;
    const token = getSessionToken?.();
    if (!token || !fetchFn) return '';
    let pending = inFlight.get(assetUrl);
    if (!pending) {
      pending = fetchFn(assetUrl, {
        headers: {
          'X-Coco-Session-Token': token,
        },
      })
        .then((res) => (res.ok ? res.blob() : null))
        .then((blob) => {
          if (!blob) return null;
          const blobUrl = URL.createObjectURL(blob);
          blobCache.set(assetUrl, blobUrl);
          return blobUrl;
        })
        .catch(() => null)
        .finally(() => {
          inFlight.delete(assetUrl);
        });
      inFlight.set(assetUrl, pending);
    }
    pending.then((blobUrl) => {
      if (blobUrl && imgEl && imgEl.dataset?.assetUrl === assetUrl) {
        imgEl.src = blobUrl;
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
      stagedThumb.alt = filename;
    }
    if (stagedMeta) {
      stagedMeta.textContent = `${filename} (${sizeLabel})`;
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
          alt: staged.filename,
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

  const isLightboxOpen = () => Boolean(lightboxEl && !lightboxEl.hidden);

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
    }
  }

  function openLightbox(payload, triggerEl = null) {
    if (!lightboxEl || !payload?.attachment?.url) return;
    activeLightboxMessageId = payload.messageId ?? null;
    if (lightboxImg) {
      lightboxImg.dataset.assetUrl = payload.attachment.url;
      lightboxImg.alt = payload.attachment.alt || t('chat.imageAltFallback');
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
    thumbBtn.setAttribute(
      'aria-label',
      t('chat.imageOpenLightboxAria', { name: payload.name ?? '' }),
    );

    const img = targetDoc.createElement('img');
    img.className = 'chat-attachment-thumb';
    img.alt = attachment.alt || t('chat.imageAltFallback');
    img.loading = 'lazy';
    img.decoding = 'async';
    img.dataset.assetUrl = attachment.url;
    if (attachment.width) img.width = attachment.width;
    if (attachment.height) img.height = attachment.height;
    const resolved = loadAttachmentSrc(attachment.url, img);
    if (resolved) img.src = resolved;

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
  }

  return {
    hasStaged: () => Boolean(stagedChatImage),
    isUploading: () => uploading,
    stageFile,
    clearStaged,
    uploadStaged,
    submitStaged,
    loadAttachmentSrc,
    openLightbox,
    renderAttachment,
    handleMessageDeleted(messageId, assetUrl) {
      if (assetUrl) revokeAssetBlob(assetUrl);
      if (activeLightboxMessageId && messageId === activeLightboxMessageId) {
        overlayManager?.close('chat-lightbox', { reason: 'programmatic' });
      }
    },
    reset() {
      clearStaged({ announce: false });
      clearBlobCache();
      overlayManager?.close('chat-lightbox', { reason: 'programmatic', restoreFocus: false });
    },
  };
}
