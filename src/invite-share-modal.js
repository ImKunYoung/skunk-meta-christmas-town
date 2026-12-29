import {
  buildCalendarInviteIcs,
  buildGoogleCalendarUrl,
  formatCalendarFilename,
  getNextHalfHourDate,
} from '../shared/invite-calendar.js';
import { renderQrSvg } from '../shared/qr-svg.js';
import { createModalDialogShell } from './focus.js';
import { mountTemplateRoot } from './hud-template-mount.js';

function pad2(value) {
  return String(value).padStart(2, '0');
}

function formatDateTimeLocalValue(date) {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}T${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

function downloadTextBlob(content, filename, doc, urlApi) {
  const blob = new Blob([content], { type: 'text/calendar;charset=utf-8' });
  const objectUrl = urlApi.createObjectURL(blob);
  const link = doc.createElement('a');
  link.href = objectUrl;
  link.download = filename;
  doc.body?.append?.(link);
  link.click?.();
  link.remove?.();
  setTimeout(() => urlApi.revokeObjectURL(objectUrl), 1000);
}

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
        <p id="invite-qr-caption" class="invite-qr-caption" data-i18n="invite.qrCaption">Scan with a phone camera to join</p>
        <div id="invite-qr-fallback" class="invite-qr-fallback" hidden>
          <svg class="invite-qr-fallback-icon" viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <rect x="4" y="4" width="8" height="8" rx="1"/>
            <rect x="6.5" y="6.5" width="3" height="3" fill="currentColor" stroke="none"/>
            <rect x="20" y="4" width="8" height="8" rx="1"/>
            <rect x="22.5" y="6.5" width="3" height="3" fill="currentColor" stroke="none"/>
            <rect x="4" y="20" width="8" height="8" rx="1"/>
            <rect x="6.5" y="22.5" width="3" height="3" fill="currentColor" stroke="none"/>
            <path d="M16 5v4M16 14v3M20 16h3M27 16v3M20 21v2M24 20h4v4M20 27h4M15 24h2v3"/>
            <line x1="3" y1="3" x2="29" y2="29" stroke-width="2.2"/>
          </svg>
          <p id="invite-qr-fallback-title" class="invite-qr-fallback-text" data-i18n="invite.qrUnavailableTitle">QR code unavailable for this link.</p>
          <p id="invite-qr-fallback-hint" class="invite-qr-fallback-text" data-i18n="invite.qrUnavailableHint">Copy or share the invite link below.</p>
        </div>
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

      <div class="invite-schedule-divider" aria-hidden="true"></div>

      <section id="invite-schedule-section" class="invite-schedule-card" aria-labelledby="invite-schedule-heading">
        <h3 id="invite-schedule-heading" class="invite-field-label invite-schedule-heading" data-i18n="invite.scheduleTitle">Schedule for later</h3>
        <div class="invite-schedule-field">
          <label for="invite-schedule-title" class="invite-schedule-label" data-i18n="invite.scheduleEventTitleLabel">Event title</label>
          <input id="invite-schedule-title" class="invite-schedule-input" type="text" maxlength="120" autocomplete="off" placeholder="Land of the Dead meetup" data-i18n-placeholder="invite.scheduleEventTitlePlaceholder" />
        </div>
        <div class="invite-schedule-row">
          <div class="invite-schedule-field">
            <label for="invite-schedule-start" class="invite-schedule-label" data-i18n="invite.scheduleStartLabel">Start time</label>
            <input id="invite-schedule-start" class="invite-schedule-input invite-schedule-input-mono" type="datetime-local" />
          </div>
          <div class="invite-schedule-field">
            <label for="invite-schedule-duration" class="invite-schedule-label" data-i18n="invite.scheduleDurationLabel">Duration</label>
            <select id="invite-schedule-duration" class="invite-schedule-select">
              <option value="30" data-i18n="invite.scheduleDuration30">30 min</option>
              <option value="60" selected data-i18n="invite.scheduleDuration60">60 min</option>
              <option value="90" data-i18n="invite.scheduleDuration90">90 min</option>
            </select>
          </div>
        </div>
        <div class="invite-schedule-actions">
          <button id="invite-download-ics-btn" type="button" class="invite-schedule-btn">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v12"/><path d="m7 10 5 5 5-5"/><path d="M5 20h14"/></svg>
            <span data-i18n="invite.downloadIcsBtn">Download .ics</span>
          </button>
          <button id="invite-google-calendar-btn" type="button" class="invite-schedule-btn">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 5h5v5"/><path d="M10 14 19 5"/><path d="M19 13v5a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h5"/></svg>
            <span data-i18n="invite.googleCalendarBtn">Google Calendar</span>
          </button>
        </div>
      </section>

      <p id="invite-share-status" class="invite-share-status" hidden></p>
    </div>
  </div>
</div>`;

export function mountInviteShareModal(container, doc = document) {
  return mountTemplateRoot({
    container,
    existingId: 'invite-share-modal',
    html: INVITE_SHARE_MODAL_HTML,
    doc,
  });
}

export function createInviteShareModal({
  container,
  doc = document,
  win = typeof window !== 'undefined' ? window : null,
  urlApi = typeof URL !== 'undefined' ? URL : null,
  nav = typeof navigator !== 'undefined' ? navigator : null,
  now = () => new Date(),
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
  const qrCaptionEl = doc.getElementById('invite-qr-caption');
  const qrFallbackEl = doc.getElementById('invite-qr-fallback');
  const qrFallbackTitleEl = doc.getElementById('invite-qr-fallback-title');
  const qrFallbackHintEl = doc.getElementById('invite-qr-fallback-hint');
  const urlInput = doc.getElementById('invite-url-input');
  const copyBtn = doc.getElementById('invite-copy-btn');
  const nativeShareBtn = doc.getElementById('invite-native-share-btn');
  const scheduleTitleInput = doc.getElementById('invite-schedule-title');
  const scheduleStartInput = doc.getElementById('invite-schedule-start');
  const scheduleDurationSelect = doc.getElementById('invite-schedule-duration');
  const downloadIcsBtn = doc.getElementById('invite-download-ics-btn');
  const googleCalendarBtn = doc.getElementById('invite-google-calendar-btn');
  const statusEl = doc.getElementById('invite-share-status');

  let activeScope = 'spot';
  let currentUrl = '';
  let currentContext = {};
  let statusKey = null;
  let titleTouched = false;
  let startTouched = false;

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
    const isHost = Boolean(context?.isHost);
    let key = null;
    if (locked && hasPasscode) {
      key = isHost ? 'invite.noticeLockedPasscode' : 'invite.noticeLockedPasscodeGuest';
    } else if (locked) {
      key = isHost ? 'invite.noticeLocked' : 'invite.noticeLockedGuest';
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

  function showQrFallback() {
    qrFrameEl.innerHTML = '';
    qrFrameEl.hidden = true;
    if (qrCaptionEl) {
      qrCaptionEl.hidden = true;
    }
    if (qrFallbackTitleEl) {
      qrFallbackTitleEl.textContent = t('invite.qrUnavailableTitle');
    }
    if (qrFallbackHintEl) {
      qrFallbackHintEl.textContent = t('invite.qrUnavailableHint');
    }
    if (qrFallbackEl) {
      qrFallbackEl.hidden = false;
    }
  }

  function resolveDefaultTitle(context) {
    const topic = typeof context?.topic === 'string' ? context.topic.trim() : '';
    return topic || t('invite.scheduleDefaultTitle');
  }

  function syncScheduleDefaults(context, { reset = false } = {}) {
    if (scheduleTitleInput && (reset || !titleTouched)) {
      scheduleTitleInput.value = resolveDefaultTitle(context);
    }
    if (scheduleStartInput && (reset || !startTouched || !scheduleStartInput.value)) {
      scheduleStartInput.value = formatDateTimeLocalValue(getNextHalfHourDate(now()));
    }
    if (scheduleDurationSelect && (reset || !scheduleDurationSelect.value)) {
      scheduleDurationSelect.value = '60';
    }
  }

  function resolveStartInputDate() {
    const raw =
      typeof scheduleStartInput?.value === 'string' ? scheduleStartInput.value.trim() : '';
    if (raw) {
      const normalized = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}(:\d{2})?$/.test(raw)
        ? raw.replace(' ', 'T')
        : raw;
      const parsed = new Date(normalized);
      if (!Number.isNaN(parsed.getTime())) {
        return parsed;
      }
    }
    const fallback = getNextHalfHourDate(now());
    if (scheduleStartInput) {
      scheduleStartInput.value = formatDateTimeLocalValue(fallback);
    }
    return fallback;
  }

  function buildCalendarPayload() {
    const context = currentContext ?? {};
    const title = scheduleTitleInput?.value?.trim() || resolveDefaultTitle(context);
    const startDate = resolveStartInputDate();
    const durationMinutes = Number(scheduleDurationSelect?.value) || 60;
    const baseText = t(activeScope === 'spot' ? 'invite.shareTextSpot' : 'invite.shareTextRoom');
    const description = context.hasPasscode
      ? `${baseText}\n${t('invite.schedulePasscodeNote')}`
      : baseText;
    return {
      title,
      startTime: startDate,
      durationMinutes,
      url: currentUrl,
      description,
      now: now(),
    };
  }

  function renderQr(url) {
    if (!qrFrameEl) return;
    if (!url) {
      showQrFallback();
      return;
    }
    try {
      qrFrameEl.innerHTML = renderQrSvg(url, {
        label: t('invite.qrAria'),
      });
      qrFrameEl.hidden = false;
      if (qrCaptionEl) {
        qrCaptionEl.textContent = t('invite.qrCaption');
        qrCaptionEl.hidden = false;
      }
      if (qrFallbackEl) {
        qrFallbackEl.hidden = true;
      }
    } catch {
      showQrFallback();
    }
  }

  function refresh() {
    const includeLocation = activeScope === 'spot';
    const context = getInviteContext?.() ?? {};
    currentContext = context;
    currentUrl =
      typeof context.buildUrl === 'function' ? String(context.buildUrl(includeLocation) ?? '') : '';
    syncScopeButtons();
    syncAccessNotice(context);
    syncScheduleDefaults(context);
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

  const shell = createModalDialogShell({
    modal,
    backdrop,
    closeBtn,
    initialFocusEl: copyBtn ?? closeBtn,
    isOpen,
    onClose,
    wireFocusTrap,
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
  scheduleTitleInput?.addEventListener('input', () => {
    titleTouched = true;
  });
  scheduleStartInput?.addEventListener('input', () => {
    startTouched = true;
  });
  scheduleStartInput?.addEventListener('change', () => {
    startTouched = true;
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

  downloadIcsBtn?.addEventListener('click', () => {
    if (!urlApi?.createObjectURL) return;
    const payload = buildCalendarPayload();
    const ics = buildCalendarInviteIcs(payload);
    const filename = formatCalendarFilename(payload.title, payload.startTime, payload.now);
    downloadTextBlob(ics, filename, doc, urlApi);
    setStatus('invite.icsDownloadedStatus');
  });

  googleCalendarBtn?.addEventListener('click', () => {
    const payload = buildCalendarPayload();
    const googleUrl = buildGoogleCalendarUrl(payload);
    win?.open?.(googleUrl, '_blank', 'noopener,noreferrer');
    setStatus('invite.googleCalendarStatus');
  });

  return {
    modal,
    getScope: () => activeScope,
    refresh,
    open({ scope = 'spot' } = {}) {
      activeScope = scope === 'room' ? 'room' : 'spot';
      titleTouched = false;
      startTouched = false;
      setStatus(null);
      refresh();
      syncScheduleDefaults(currentContext, { reset: true });
      shell.open();
    },
    close() {
      shell.close();
    },
  };
}
