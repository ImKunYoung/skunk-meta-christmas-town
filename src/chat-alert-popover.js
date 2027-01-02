const CHANNELS = [
  { id: 'room', labelKey: 'chat.tabRoom', noteKey: 'chat.alertMentionsNote' },
  { id: 'nearby', labelKey: 'chat.tabNearby', noteKey: 'chat.alertMentionsNote' },
  { id: 'dm', labelKey: 'chat.tabDm', noteKey: null },
];

export const CHAT_ALERT_POPOVER_HTML = `<div id="chat-alert-popover" class="chat-alert-popover" role="dialog" aria-label="Chat alerts" data-i18n-aria-label="chat.alertPopoverAria" hidden>
  <div class="chat-alert-popover-header">
    <span class="chat-alert-popover-title" data-i18n="chat.alertPopoverTitle">Chat alerts</span>
    <span id="chat-alert-popover-badge" class="chat-alert-popover-badge" hidden></span>
  </div>
  <div class="chat-alert-popover-list">
    <div class="chat-alert-row" data-alert-row="all">
      <div class="chat-alert-row-copy">
        <span class="chat-alert-row-label" data-i18n="chat.alertAllLabel">All alerts</span>
      </div>
      <button type="button" id="chat-alert-switch-all" class="chat-alert-switch" role="switch" aria-checked="true" data-alert-switch="all" aria-label="All alerts" data-i18n-aria-label="chat.alertAllLabel"><span class="chat-alert-switch-knob" aria-hidden="true"></span></button>
    </div>
    <div class="chat-alert-row" data-alert-row="room">
      <div class="chat-alert-row-copy">
        <span class="chat-alert-row-heading">
          <span class="chat-alert-row-label" data-i18n="chat.tabRoom">Room</span>
          <svg class="chat-alert-row-muted-icon" viewBox="0 0 24 24" aria-hidden="true" hidden><use href="#icon-bell"/><path d="M3 3l18 18" fill="none" stroke="currentColor" stroke-width="2"/></svg>
        </span>
        <span id="chat-alert-note-room" class="chat-alert-row-note" data-i18n="chat.alertMentionsNote" hidden>Mentions still chime</span>
      </div>
      <button type="button" id="chat-alert-switch-room" class="chat-alert-switch" role="switch" aria-checked="true" data-alert-switch="room" aria-label="Room" data-i18n-aria-label="chat.tabRoom"><span class="chat-alert-switch-knob" aria-hidden="true"></span></button>
    </div>
    <div class="chat-alert-row" data-alert-row="nearby">
      <div class="chat-alert-row-copy">
        <span class="chat-alert-row-heading">
          <span class="chat-alert-row-label" data-i18n="chat.tabNearby">Nearby</span>
          <svg class="chat-alert-row-muted-icon" viewBox="0 0 24 24" aria-hidden="true" hidden><use href="#icon-bell"/><path d="M3 3l18 18" fill="none" stroke="currentColor" stroke-width="2"/></svg>
        </span>
        <span id="chat-alert-note-nearby" class="chat-alert-row-note" data-i18n="chat.alertMentionsNote" hidden>Mentions still chime</span>
      </div>
      <button type="button" id="chat-alert-switch-nearby" class="chat-alert-switch" role="switch" aria-checked="true" data-alert-switch="nearby" aria-label="Nearby" data-i18n-aria-label="chat.tabNearby"><span class="chat-alert-switch-knob" aria-hidden="true"></span></button>
    </div>
    <div class="chat-alert-row" data-alert-row="dm">
      <div class="chat-alert-row-copy">
        <span class="chat-alert-row-heading">
          <span class="chat-alert-row-label" data-i18n="chat.tabDm">DMs</span>
          <svg class="chat-alert-row-muted-icon" viewBox="0 0 24 24" aria-hidden="true" hidden><use href="#icon-bell"/><path d="M3 3l18 18" fill="none" stroke="currentColor" stroke-width="2"/></svg>
        </span>
      </div>
      <button type="button" id="chat-alert-switch-dm" class="chat-alert-switch" role="switch" aria-checked="true" data-alert-switch="dm" aria-label="DMs" data-i18n-aria-label="chat.tabDm"><span class="chat-alert-switch-knob" aria-hidden="true"></span></button>
    </div>
  </div>
  <div id="chat-alert-muted-dms" class="chat-alert-popover-footer" hidden>
    <span id="chat-alert-muted-dms-count" class="chat-alert-muted-dms-count"></span>
    <button type="button" id="chat-alert-unmute-dms" class="chat-alert-unmute-dms" data-alert-action="unmute-dms" data-i18n="chat.alertUnmuteAllDms">Unmute all</button>
  </div>
</div>`;

export function mountChatAlertPopover(chatHeader = null, doc = document) {
  const target = chatHeader ?? doc.querySelector?.('.chat > header') ?? null;
  if (!target) return null;
  let root = doc.getElementById('chat-alert-popover');
  if (!root) {
    const tpl = doc.createElement('template');
    tpl.innerHTML = CHAT_ALERT_POPOVER_HTML;
    root = tpl.content.firstElementChild ?? null;
    if (root) {
      target.append(root);
    }
  }
  return root;
}

export function createChatAlertPopoverController({
  popover,
  t = (key) => key,
  getState = () => ({ enabled: true, room: false, nearby: false, dm: false, dmPartners: [] }),
  onToggleGlobal = () => {},
  onToggleChannel = () => {},
  onClearMutedDms = () => {},
} = {}) {
  if (!popover) return null;
  const badgeEl = popover.querySelector?.('#chat-alert-popover-badge') ?? null;
  const titleEl = popover.querySelector?.('.chat-alert-popover-title') ?? null;
  const allSwitch = popover.querySelector?.('[data-alert-switch="all"]') ?? null;
  const allLabel = popover.querySelector?.('[data-alert-row="all"] .chat-alert-row-label') ?? null;
  const mutedDmsRow = popover.querySelector?.('#chat-alert-muted-dms') ?? null;
  const mutedDmsCountEl = popover.querySelector?.('#chat-alert-muted-dms-count') ?? null;
  const unmuteDmsBtn = popover.querySelector?.('#chat-alert-unmute-dms') ?? null;
  const channelRows = CHANNELS.map((ch) => ({
    ...ch,
    row: popover.querySelector?.(`[data-alert-row="${ch.id}"]`) ?? null,
    label: popover.querySelector?.(`[data-alert-row="${ch.id}"] .chat-alert-row-label`) ?? null,
    icon: popover.querySelector?.(`[data-alert-row="${ch.id}"] .chat-alert-row-muted-icon`) ?? null,
    note: popover.querySelector?.(`[data-alert-row="${ch.id}"] .chat-alert-row-note`) ?? null,
    toggle: popover.querySelector?.(`[data-alert-switch="${ch.id}"]`) ?? null,
  }));

  function sync() {
    const state = getState();
    const globalOn = Boolean(state.enabled);
    const hasPartialMute =
      globalOn &&
      Boolean(
        state.room ||
          state.nearby ||
          state.dm ||
          (Array.isArray(state.dmPartners) && state.dmPartners.length > 0),
      );
    popover.setAttribute?.('aria-label', t('chat.alertPopoverAria'));
    if (titleEl) titleEl.textContent = t('chat.alertPopoverTitle');
    if (badgeEl) {
      if (!globalOn) {
        badgeEl.textContent = t('chat.alertMutedBadge');
        badgeEl.dataset.state = 'off';
        badgeEl.hidden = false;
      } else if (hasPartialMute) {
        badgeEl.textContent = t('chat.alertPartialBadge');
        badgeEl.dataset.state = 'partial';
        badgeEl.hidden = false;
      } else {
        badgeEl.textContent = '';
        badgeEl.hidden = true;
      }
    }
    if (allLabel) allLabel.textContent = t('chat.alertAllLabel');
    if (allSwitch) {
      allSwitch.setAttribute?.('aria-checked', String(globalOn));
      allSwitch.setAttribute?.('aria-label', t('chat.alertAllLabel'));
    }
    for (const ch of channelRows) {
      const channelMuted = Boolean(state[ch.id]);
      const channelOn = !channelMuted;
      const labelText = t(ch.labelKey);
      const showNote = Boolean(ch.note && globalOn && channelMuted);
      if (ch.label) ch.label.textContent = labelText;
      if (ch.row) {
        ch.row.classList?.toggle?.('is-muted', channelMuted || !globalOn);
        ch.row.classList?.toggle?.('is-global-off', !globalOn);
      }
      if (ch.icon) {
        ch.icon.hidden = !channelMuted;
      }
      if (ch.note) {
        ch.note.textContent = t(ch.noteKey);
        ch.note.hidden = !showNote;
      }
      if (ch.toggle) {
        ch.toggle.setAttribute?.('aria-checked', String(globalOn && channelOn));
        ch.toggle.setAttribute?.('aria-label', labelText);
        ch.toggle.disabled = !globalOn;
        if (showNote && ch.note?.id) {
          ch.toggle.setAttribute?.('aria-describedby', ch.note.id);
        } else {
          ch.toggle.removeAttribute?.('aria-describedby');
        }
      }
    }
    const mutedDmCount = Array.isArray(state.dmPartners) ? state.dmPartners.length : 0;
    if (mutedDmsRow) {
      mutedDmsRow.hidden = mutedDmCount === 0;
    }
    if (mutedDmsCountEl) {
      mutedDmsCountEl.textContent =
        mutedDmCount > 0 ? t('chat.alertMutedDmsCount', { count: mutedDmCount }) : '';
    }
    if (unmuteDmsBtn) {
      unmuteDmsBtn.textContent = t('chat.alertUnmuteAllDms');
    }
  }

  function clampToViewport() {
    if (popover.hidden) return;
    if (popover.style) {
      popover.style.transform = '';
    }
    if (
      typeof popover.getBoundingClientRect !== 'function' ||
      typeof window === 'undefined' ||
      !Number.isFinite(window.innerWidth) ||
      window.innerWidth <= 0
    ) {
      return;
    }
    const rect = popover.getBoundingClientRect();
    if (!rect || rect.width <= 0) return;
    const margin = 8;
    const maxRight = window.innerWidth - margin;
    let dx = 0;
    if (rect.left < margin) {
      dx = margin - rect.left;
      if (rect.right + dx > maxRight) {
        dx = Math.max(margin - rect.left, maxRight - rect.right);
      }
    } else if (rect.right > maxRight) {
      dx = maxRight - rect.right;
      if (rect.left + dx < margin) {
        dx = margin - rect.left;
      }
    }
    if (dx !== 0 && popover.style) {
      popover.style.transform = `translateX(${Math.round(dx)}px)`;
    }
  }

  function handleResize() {
    if (!popover.hidden) {
      clampToViewport();
    }
  }

  function handleClick(event) {
    const actionBtn = event?.target?.closest?.('[data-alert-action]');
    if (actionBtn && !actionBtn.disabled) {
      event.stopPropagation?.();
      if (actionBtn.dataset?.alertAction === 'unmute-dms') {
        onClearMutedDms();
        sync();
        allSwitch?.focus?.({ preventScroll: true });
      }
      return;
    }
    const btn = event?.target?.closest?.('[data-alert-switch]');
    if (!btn || btn.disabled) return;
    event.stopPropagation?.();
    const key = btn.dataset?.alertSwitch;
    const state = getState();
    if (key === 'all') {
      onToggleGlobal(!state.enabled);
    } else if (key === 'room' || key === 'nearby' || key === 'dm') {
      onToggleChannel(key, !state[key]);
    }
    sync();
  }

  popover.addEventListener?.('click', handleClick);
  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('resize', handleResize);
  }
  sync();

  return {
    element: popover,
    sync,
    clampToViewport,
    isOpen: () => !popover.hidden,
    open: () => {
      sync();
      popover.hidden = false;
      clampToViewport();
      allSwitch?.focus?.({ preventScroll: true });
    },
    close: () => {
      popover.hidden = true;
      if (popover.style) {
        popover.style.transform = '';
      }
    },
    destroy: () => {
      popover.removeEventListener?.('click', handleClick);
      if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
        window.removeEventListener('resize', handleResize);
      }
    },
  };
}
