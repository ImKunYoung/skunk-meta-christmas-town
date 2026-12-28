import { renderQrSvg } from '../shared/qr-svg.js';
import { createBackgroundInertController } from './focus.js';

export const INVITE_SHARE_MODAL_HTML = `<div id="invite-share-modal" class="invite-modal" role="dialog" aria-modal="true" aria-labelledby="invite-share-title" hidden>
  <div id="invite-share-backdrop" class="invite-modal-backdrop"></div>
  <div class="invite-modal-shell">
    <header class="invite-modal-header">
      <div class="invite-modal-heading">
        <p class="eyebrow invite-modal-eyebrow" data-i18n="invite.eyebrow">SHARE &amp; INVITE</p>
        <h2 id="invite-share-title" data-i18n="invite.title">Invite Friends</h2>
      </div>
      <div class="invite-modal-actions">
        <span class="invite-shortcut-pill" aria-hidden="true">Esc</span>
        <button id="invite-share-close" type="button" class="map-icon-btn" aria-label="Close invite dialog" data-i18n-aria-label="invite.closeAria">
          <svg aria-hidden="true"><use href="#icon-close"/></svg>
        </button>
      </div>
    </header>

    <div class="invite-modal-body">
      <div class="invite-scope-group" role="group" aria-label="Invite link destination" data-i18n-aria-label="invite.scopeGroupAria">
        <button id="invite-scope-spot" type="button" class="invite-scope-btn is-active" aria-pressed="true" data-i18n="invite.scopeSpot">My exact spot</button>
        <button id="invite-scope-room" type="button" class="invite-scope-btn" aria-pressed="false" data-i18n="invite.scopeRoom">Room entrance</button>
      </div>
      <p id="invite-scope-hint" class="invite-scope-hint" data-i18n="invite.scopeSpotHint">Friends arrive right beside your current location.</p>

      <p id="invite-access-notice" class="invite-access-notice" hidden></p>

      <div class="invite-qr-card">
        <div id="invite-qr-frame" class="invite-qr-frame"></div>
        <p class="invite-qr-caption" data-i18n="invite.qrCaption">Scan with a phone camera to join</p>
      </div>

      <div class="invite-url-group">
        <label for="invite-url-input" class="invite-field-label" data-i18n="invite.urlLabel">Invite link</label>
        <input id="invite-url-input" class="invite-url-input" type="text" readonly spellcheck="false" autocomplete="off" />
      </div>

      <div class="invite-modal-cta">
        <button id="invite-copy-btn" type="button" class="invite-action-btn invite-action-btn-primary">
          <svg viewBox="0 0 24 24" aria-hidden="true"><use href="#icon-copy"/></svg>
          <span data-i18n="invite.copyBtn">Copy link</span>
        </button>
        <button id="invite-native-share-btn" type="button" class="invite-action-btn" hidden>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><line x1="8.6" y1="13.5" x2="15.4" y2="17.5"/><line x1="15.4" y1="6.5" x2="8.6" y2="10.5"/></svg>
          <span data-i18n="invite.shareBtn">Share…</span>
        </button>
      </div>

      <p id="invite-share-status" class="invite-share-status" hidden></p>
    </div>
  </div>
</div>`;

export function mountInviteShareModal(container, doc = document) {
  const existing = doc.getElementById('invite-share-modal');
  if (existing) return existing;
  const tpl = doc.createElement('template');
  tpl.innerHTML = INVITE_SHARE_MODAL_HTML;
  const modal = tpl.content.firstElementChild;
  container.append(modal);
  return modal;
}

export function createInviteShareModal({
  container,
  doc = document,
  nav = typeof navigator !== 'undefined' ? navigator : null,
  isOpen,
  onClose,
  wireFocusTrap,
  getInviteContext,
  onCopy,
  announcer = null,
  t = (key) => key,
}) {
  const modal = mountInviteShareModal(container, doc);
  const backdrop = doc.getElementById('invite-share-backdrop');
  const closeBtn = doc.getElementById('invite-share-close');
  const scopeSpotBtn = doc.getElementById('invite-scope-spot');
  const scopeRoomBtn = doc.getElementById('invite-scope-room');
  const scopeHintEl = doc.getElementById('invite-scope-hint');
  const accessNoticeEl = doc.getElementById('invite-access-notice');
  const qrFrameEl = doc.getElementById('invite-qr-frame');
  const urlInput = doc.getElementById('invite-url-input');
  const copyBtn = doc.getElementById('invite-copy-btn');
  const nativeShareBtn = doc.getElementById('invite-native-share-btn');
  const statusEl = doc.getElementById('invite-share-status');

  let activeScope = 'spot';
  let currentUrl = '';
  let statusKey = null;

  function canNativeShare() {
    return typeof nav?.share === 'function';
  }

  function setStatus(key) {
    statusKey = key;
    if (!statusEl) return;
    if (!key) {
      statusEl.textContent = '';
      statusEl.hidden = true;
      return;
    }
    const text = t(key);
    statusEl.textContent = text;
    statusEl.hidden = false;
    announcer?.announcePolite?.(text);
  }

  function syncScopeButtons() {
    const isSpot = activeScope === 'spot';
    scopeSpotBtn?.classList?.toggle('is-active', isSpot);
    scopeSpotBtn?.setAttribute?.('aria-pressed', isSpot ? 'true' : 'false');
    scopeRoomBtn?.classList?.toggle('is-active', !isSpot);
    scopeRoomBtn?.setAttribute?.('aria-pressed', !isSpot ? 'true' : 'false');
    if (scopeHintEl) {
      scopeHintEl.textContent = t(isSpot ? 'invite.scopeSpotHint' : 'invite.scopeRoomHint');
    }
  }

  function syncAccessNotice(context) {
    if (!accessNoticeEl) return;
    const locked = Boolean(context?.locked);
    const hasPasscode = Boolean(context?.hasPasscode);
    let key = null;
    if (locked && hasPasscode) {
      key = 'invite.noticeLockedPasscode';
    } else if (locked) {
      key = 'invite.noticeLocked';
    } else if (hasPasscode) {
      key = 'invite.noticePasscode';
    }
    if (key) {
      accessNoticeEl.textContent = t(key);
      accessNoticeEl.hidden = false;
    } else {
      accessNoticeEl.textContent = '';
      accessNoticeEl.hidden = true;
    }
  }

  function renderQr(url) {
    if (!qrFrameEl) return;
    if (!url) {
      qrFrameEl.innerHTML = '';
      return;
    }
    try {
      qrFrameEl.innerHTML = renderQrSvg(url, {
        label: t('invite.qrAria'),
      });
    } catch {
      qrFrameEl.innerHTML = '';
    }
  }

  function refresh() {
    const includeLocation = activeScope === 'spot';
    const context = getInviteContext?.() ?? {};
    currentUrl =
      typeof context.buildUrl === 'function' ? String(context.buildUrl(includeLocation) ?? '') : '';
    syncScopeButtons();
    syncAccessNotice(context);
    if (urlInput) {
      urlInput.value = currentUrl;
    }
    renderQr(currentUrl);
    if (nativeShareBtn) {
      nativeShareBtn.hidden = !canNativeShare();
    }
    if (statusEl && statusKey) {
      statusEl.textContent = t(statusKey);
    }
    return currentUrl;
  }

  function setScope(scope) {
    activeScope = scope === 'room' ? 'room' : 'spot';
    setStatus(null);
    return refresh();
  }

  function focusUrlFallback() {
    urlInput?.focus?.({ preventScroll: true });
    urlInput?.select?.();
  }

  closeBtn?.addEventListener('click', (event) => {
    const reason = event.detail > 0 ? 'pointer' : 'keyboard';
    onClose(reason);
  });
  backdrop?.addEventListener('click', () => {
    onClose('pointer');
  });
  scopeSpotBtn?.addEventListener('click', () => {
    if (activeScope !== 'spot') setScope('spot');
  });
  scopeRoomBtn?.addEventListener('click', () => {
    if (activeScope !== 'room') setScope('room');
  });
  urlInput?.addEventListener('focus', () => {
    urlInput.select?.();
  });
  urlInput?.addEventListener('click', () => {
    urlInput.select?.();
  });

  copyBtn?.addEventListener('click', async () => {
    const includeLocation = activeScope === 'spot';
    const result = await onCopy?.({ includeLocation, url: currentUrl });
    const copied = typeof result === 'boolean' ? result : Boolean(result?.copied);
    if (copied) {
      setStatus('invite.copiedStatus');
    } else {
      setStatus('invite.copyFallbackStatus');
      focusUrlFallback();
    }
  });

  nativeShareBtn?.addEventListener('click', async () => {
    if (!canNativeShare()) return;
    const isSpot = activeScope === 'spot';
    try {
      await nav.share({
        title: t('invite.shareTitle'),
        text: t(isSpot ? 'invite.shareTextSpot' : 'invite.shareTextRoom'),
        url: currentUrl,
      });
      setStatus('invite.sharedStatus');
    } catch (err) {
      if (err?.name === 'AbortError') return;
      setStatus('invite.shareFailedStatus');
      focusUrlFallback();
    }
  });

  wireFocusTrap?.(modal, { isOpen });
  const backgroundInert = createBackgroundInertController(modal, { levels: 2 });

  return {
    modal,
    getScope: () => activeScope,
    getUrl: () => currentUrl,
    setScope,
    refresh,
    open({ scope = 'spot' } = {}) {
      activeScope = scope === 'room' ? 'room' : 'spot';
      setStatus(null);
      refresh();
      modal.hidden = false;
      backgroundInert.setActive(true);
      (copyBtn ?? closeBtn)?.focus?.({ preventScroll: true });
    },
    close() {
      backgroundInert.setActive(false);
      modal.hidden = true;
    },
  };
}
