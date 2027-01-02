import { formatToastAnnouncement } from './announcer.js';
import { mountTemplateRoot } from './hud-template-mount.js';

export const MAX_INTERACTIVE_TOAST_QUEUE = 5;

export const HUD_TOAST_SLOT_HTML = `<div id="hud-toast-slot" class="hud-toast-slot">
<div id="interactive-toast" class="event-toast event-toast-interactive plaque" hidden></div>
<div id="event-toast" class="event-toast plaque" hidden></div>
</div>`;

export function mountHudToastSlot(hud = null, doc = document) {
  const slot = mountTemplateRoot({
    container: hud,
    containerId: 'hud',
    existingId: 'hud-toast-slot',
    html: HUD_TOAST_SLOT_HTML,
    doc,
  });
  const container = hud ?? doc.getElementById('hud');
  const bottomCenter = container?.querySelector?.('.hud-bottom-center') ?? null;
  if (
    slot &&
    container &&
    bottomCenter &&
    bottomCenter.parentNode === container &&
    slot.nextSibling !== bottomCenter &&
    typeof container.insertBefore === 'function'
  ) {
    container.insertBefore(slot, bottomCenter);
  }
  return {
    slot,
    interactiveToast: doc.getElementById('interactive-toast'),
    eventToast: doc.getElementById('event-toast'),
  };
}

function normalizeScope(scope) {
  return scope === 'session' ? 'session' : 'room';
}

function normalizeKey(key, dedupeKey) {
  const raw = typeof key === 'string' && key.trim() ? key.trim() : dedupeKey;
  return typeof raw === 'string' && raw.trim() ? raw.trim() : null;
}

function normalizeActions({
  actions = null,
  actionLabel = null,
  actionAriaLabel = null,
  onAction = null,
}) {
  if (Array.isArray(actions) && actions.length > 0) {
    return actions
      .filter((item) => item?.label && (typeof item.onAction === 'function' || item.declinePrompt))
      .map((item) => ({
        label: item.label,
        ariaLabel: item.ariaLabel ?? null,
        onAction: typeof item.onAction === 'function' ? item.onAction : null,
        declinePrompt:
          item.declinePrompt && typeof item.declinePrompt.onSubmit === 'function'
            ? item.declinePrompt
            : null,
        secondary: Boolean(item.secondary),
      }));
  }
  if (actionLabel && typeof onAction === 'function') {
    return [
      {
        label: actionLabel,
        ariaLabel: actionAriaLabel ?? null,
        onAction,
        secondary: false,
      },
    ];
  }
  return [];
}

export function createHudToastController({
  statusToast,
  interactiveToast,
  doc = document,
  announcer,
  t,
  buildLangNodes,
  segmentText,
  createVoiceIcon,
  restoreFocusBeforeHide,
  isTrackableToastReturnFocus,
  focusWorld,
  maxQueueSize = MAX_INTERACTIVE_TOAST_QUEUE,
  setTimeoutFn = setTimeout,
  clearTimeoutFn = clearTimeout,
  nowFn = () => Date.now(),
  onStatusCleared = null,
}) {
  let statusTimer;
  let interactiveTimer;
  let statusScope = null;
  let activeInteractive = null;
  let interactiveQueue = [];
  let toastReturnFocus = null;
  let interactivePaused = false;
  let interactiveHovered = false;
  let interactiveFocused = false;

  interactiveToast?.addEventListener?.('mouseenter', () => {
    interactiveHovered = true;
    syncInteractiveTimerPause();
  });

  interactiveToast?.addEventListener?.('mouseleave', () => {
    interactiveHovered = false;
    syncInteractiveTimerPause();
  });

  interactiveToast?.addEventListener?.('focusin', (event) => {
    if (isTrackableToastReturnFocus?.(event.relatedTarget)) {
      toastReturnFocus = event.relatedTarget;
    }
    interactiveFocused = true;
    syncInteractiveTimerPause();
  });

  interactiveToast?.addEventListener?.('focusout', (event) => {
    const nextTarget = event?.relatedTarget ?? null;
    if (
      nextTarget &&
      typeof interactiveToast?.contains === 'function' &&
      interactiveToast.contains(nextTarget)
    ) {
      return;
    }
    interactiveFocused = false;
    syncInteractiveTimerPause();
  });

  function hasActiveInteractive() {
    return Boolean(activeInteractive && interactiveToast && !interactiveToast.hidden);
  }

  function getQueueLength() {
    return interactiveQueue.length;
  }

  function restoreInteractiveFocus({ returnToWorld = false } = {}) {
    if (!interactiveToast) return false;
    return restoreFocusBeforeHide(interactiveToast, {
      doc,
      candidates: returnToWorld ? [] : [toastReturnFocus],
      fallback: focusWorld,
    });
  }

  function dismissStatus() {
    clearTimeoutFn(statusTimer);
    statusTimer = undefined;
    statusScope = null;
    if (statusToast) {
      statusToast.hidden = true;
      statusToast.replaceChildren();
    }
    onStatusCleared?.();
  }

  function updateQueueBadge() {
    if (!interactiveToast || !activeInteractive) return;
    const existing = interactiveToast.querySelector('.event-toast-queue-badge');
    const count = interactiveQueue.length;
    if (count <= 0) {
      if (existing) {
        if (typeof existing.remove === 'function') {
          existing.remove();
        } else if (existing.parentElement && Array.isArray(existing.parentElement.children)) {
          const idx = existing.parentElement.children.indexOf(existing);
          if (idx >= 0) existing.parentElement.children.splice(idx, 1);
          existing.parentElement = null;
        }
      }
      return;
    }
    const badgeText = t('toast.queueBadge', { count });
    const badgeAria = t('toast.queueBadgeAria', { count });
    if (existing) {
      existing.setAttribute('title', badgeAria);
      const visible = existing.querySelector('.event-toast-queue-count');
      const sr = existing.querySelector('.sr-only');
      if (visible) visible.textContent = badgeText;
      if (sr) sr.textContent = badgeAria;
      return;
    }
    const badge = doc.createElement('span');
    badge.className = 'event-toast-queue-badge';
    badge.setAttribute('title', badgeAria);
    const visible = doc.createElement('span');
    visible.className = 'event-toast-queue-count';
    visible.setAttribute('aria-hidden', 'true');
    visible.textContent = badgeText;
    const sr = doc.createElement('span');
    sr.className = 'sr-only';
    sr.textContent = badgeAria;
    badge.append(visible, sr);
    const actions = interactiveToast.querySelector('.event-toast-actions');
    if (actions && typeof actions.prepend === 'function') {
      actions.prepend(badge);
    } else if (actions) {
      actions.append(badge);
    } else {
      interactiveToast.append(badge);
    }
  }

  function buildTitleAndDetail(title, detail, iconId) {
    const strong = doc.createElement('strong');
    if (iconId) {
      strong.append(...buildLangNodes(segmentText(title)));
    } else {
      strong.append('✦ ', ...buildLangNodes(segmentText(title)));
    }
    const detailNodes = [];
    if (detail) {
      detailNodes.push(' — ', ...buildLangNodes(segmentText(detail)));
    }
    return { strong, detailNodes };
  }

  function announceEntry(entry, { interactive }) {
    if (entry.announce === false) return;
    const actionLabels =
      interactive && Array.isArray(entry.actions)
        ? entry.actions.map((item) => item.ariaLabel || item.label).filter(Boolean)
        : null;
    announcer?.announcePolite?.(
      formatToastAnnouncement({
        title: entry.title,
        detail: entry.detail,
        actionLabel: interactive ? entry.actionLabel : null,
        actionAriaLabel: interactive ? entry.actionAriaLabel : null,
        actionLabels,
        dismissLabel: interactive ? t('toast.dismiss') : null,
        t,
      }),
    );
  }

  function clearInteractiveTimer() {
    if (interactiveTimer !== undefined) {
      clearTimeoutFn(interactiveTimer);
      interactiveTimer = undefined;
    }
  }

  function isEntryTimed(entry) {
    return Boolean(entry && entry.durationMs > 0 && !entry.keepOpen && entry.remainingMs != null);
  }

  function isInteractiveExpired(entry) {
    if (!entry || entry.keepOpen) return false;
    return entry.expiresAt != null && entry.expiresAt <= nowFn();
  }

  function snapshotEntryRemainingMs(entry) {
    if (!entry || entry.remainingMs == null) return null;
    if (entry.timerStartedAt !== null) {
      const elapsed = Math.max(0, nowFn() - entry.timerStartedAt);
      entry.remainingMs = Math.max(1, entry.remainingMs - elapsed);
      entry.timerStartedAt = null;
    }
    return entry.remainingMs;
  }

  function pauseActiveInteractiveTimer() {
    if (!activeInteractive || !isEntryTimed(activeInteractive)) return;
    clearInteractiveTimer();
    snapshotEntryRemainingMs(activeInteractive);
    activeInteractive.expiresAt = null;
    interactiveToast?.setAttribute?.('data-timer-paused', 'true');
  }

  function syncInteractiveTimerPause() {
    if (!interactiveToast || !activeInteractive || interactivePaused) return;
    if (!isEntryTimed(activeInteractive)) {
      interactiveToast.removeAttribute?.('data-timer-paused');
      return;
    }
    if (interactiveHovered || interactiveFocused) {
      pauseActiveInteractiveTimer();
    } else {
      interactiveToast.removeAttribute?.('data-timer-paused');
      if (interactiveTimer === undefined) {
        scheduleInteractiveExpiry(activeInteractive);
      }
    }
  }

  function removeProgressElement() {
    const existing = interactiveToast?.querySelector?.('.event-toast-progress');
    if (!existing) return;
    if (typeof existing.remove === 'function') {
      existing.remove();
    } else if (existing.parentElement && Array.isArray(existing.parentElement.children)) {
      const idx = existing.parentElement.children.indexOf(existing);
      if (idx >= 0) existing.parentElement.children.splice(idx, 1);
      existing.parentElement = null;
    }
  }

  function createProgressElement(entry) {
    const ms = Math.max(1, entry.remainingMs ?? entry.durationMs);
    const progress = doc.createElement('div');
    progress.className = 'event-toast-progress';
    progress.setAttribute('aria-hidden', 'true');
    const bar = doc.createElement('div');
    bar.className = 'event-toast-progress-bar';
    bar.style?.setProperty?.('--toast-progress-start', String(Math.min(1, ms / entry.durationMs)));
    bar.style?.setProperty?.('--toast-duration-ms', `${ms}ms`);
    progress.append(bar);
    return progress;
  }

  function syncKeepOpenButton(keepOpenBtn, entry) {
    if (!keepOpenBtn || !entry) return;
    const kept = Boolean(entry.keepOpen);
    keepOpenBtn.setAttribute('aria-pressed', String(kept));
    keepOpenBtn.textContent = t(kept ? 'toast.keptOpen' : 'toast.keepOpen');
    keepOpenBtn.setAttribute(
      'aria-label',
      t(kept ? 'toast.keptOpenAria' : 'toast.keepOpenAria', { title: entry.titleText }),
    );
  }

  function advanceInteractive(opts) {
    const { restoreFocus = true, returnToWorld = false } = opts;
    const hadFocus = Boolean(interactiveToast?.contains?.(doc.activeElement));
    if (!promoteNextInteractive({ hadFocus: restoreFocus && hadFocus, returnToWorld })) {
      clearInteractiveSlot({ restoreFocus, returnToWorld });
    }
  }

  function scheduleInteractiveExpiry(entry) {
    clearInteractiveTimer();
    if (!isEntryTimed(entry)) {
      interactiveToast?.removeAttribute?.('data-timer-paused');
      return;
    }
    if (interactiveHovered || interactiveFocused) {
      pauseActiveInteractiveTimer();
      return;
    }
    const ms = entry.remainingMs;
    if (ms <= 0) {
      dismissInteractive({ notifyDismiss: false });
      return;
    }
    entry.timerStartedAt = nowFn();
    entry.expiresAt = entry.timerStartedAt + ms;
    interactiveToast?.removeAttribute?.('data-timer-paused');
    interactiveTimer = setTimeoutFn(() => {
      interactiveTimer = undefined;
      if (activeInteractive === entry) {
        entry.timerStartedAt = null;
        entry.remainingMs = 0;
        dismissInteractive({ notifyDismiss: false });
      }
    }, ms);
    interactiveTimer?.unref?.();
  }

  function renderActiveInteractive({ preserveFocus = false } = {}) {
    if (!interactiveToast || !activeInteractive) return;
    const entry = activeInteractive;
    if (isInteractiveExpired(entry)) {
      dismissInteractive({ notifyDismiss: false });
      return;
    }
    let focusedActionIndex = -1;
    if (preserveFocus && doc.activeElement?.classList?.contains?.('event-toast-action')) {
      const existingActionBtns =
        typeof interactiveToast.querySelectorAll === 'function'
          ? [...interactiveToast.querySelectorAll('.event-toast-action')]
          : [];
      focusedActionIndex = existingActionBtns.indexOf(doc.activeElement);
      if (focusedActionIndex < 0) focusedActionIndex = 0;
    }
    const wasKeepOpenFocused =
      preserveFocus && doc.activeElement?.classList?.contains?.('event-toast-keep-open');
    const wasDismissFocused =
      preserveFocus && doc.activeElement?.classList?.contains?.('event-toast-dismiss');

    interactiveToast.replaceChildren();
    interactiveToast.classList.add('has-action');
    interactiveToast.setAttribute('role', 'region');
    interactiveToast.setAttribute('aria-label', t('toast.regionAria'));

    if (!toastReturnFocus && isTrackableToastReturnFocus?.(doc.activeElement)) {
      toastReturnFocus = doc.activeElement;
    }

    const { strong, detailNodes } = buildTitleAndDetail(entry.title, entry.detail, entry.iconId);
    const copy = doc.createElement('span');
    copy.className = 'event-toast-copy';
    if (entry.iconId) {
      copy.append(createVoiceIcon(entry.iconId, 'event-toast-icon'));
    }
    copy.append(strong, ...detailNodes);

    const actions = doc.createElement('div');
    actions.className = 'event-toast-actions';

    const renderedActionBtns = [];
    let declineRow = null;
    for (const action of entry.actions) {
      const actionBtn = doc.createElement('button');
      actionBtn.type = 'button';
      actionBtn.className = action.secondary
        ? 'event-toast-action event-toast-action-secondary'
        : 'event-toast-action';
      actionBtn.textContent = action.label;
      if (action.ariaLabel) {
        actionBtn.setAttribute('aria-label', action.ariaLabel);
      }
      if (action.declinePrompt) {
        const prompt = action.declinePrompt;
        const row = doc.createElement('div');
        row.className = 'event-toast-decline-row';
        row.hidden = true;
        actionBtn.setAttribute('aria-expanded', 'false');

        let selectedPreset = '';
        const chipsWrap = doc.createElement('div');
        chipsWrap.className = 'event-toast-reason-chips';
        const chipButtons = [];

        const inputWrap = doc.createElement('div');
        inputWrap.className = 'event-toast-reason-input-wrap';
        const reasonInput = doc.createElement('input');
        reasonInput.type = 'text';
        reasonInput.className = 'event-toast-reason-input';
        reasonInput.maxLength = 120;
        reasonInput.autocomplete = 'off';
        if (prompt.placeholder) {
          reasonInput.placeholder = prompt.placeholder;
          reasonInput.setAttribute('aria-label', prompt.placeholder);
        }

        const submitDecline = () => {
          const customReason = (reasonInput.value ?? '').trim();
          const finalReason = customReason || selectedPreset;
          dismissInteractive({ returnToWorld: true, notifyDismiss: false });
          prompt.onSubmit(finalReason);
        };

        for (const presetText of Array.isArray(prompt.presets) ? prompt.presets : []) {
          const chipBtn = doc.createElement('button');
          chipBtn.type = 'button';
          chipBtn.className = 'event-toast-reason-chip';
          chipBtn.textContent = presetText;
          chipBtn.setAttribute('aria-pressed', 'false');
          chipBtn.addEventListener('click', (event) => {
            event.stopPropagation();
            const isSame = selectedPreset === presetText;
            selectedPreset = isSame ? '' : presetText;
            for (const other of chipButtons) {
              const pressed = other === chipBtn && !isSame;
              other.setAttribute('aria-pressed', String(pressed));
              other.classList?.toggle?.('is-selected', pressed);
            }
            if (!isSame && reasonInput.value) {
              reasonInput.value = '';
            }
          });
          chipButtons.push(chipBtn);
          chipsWrap.append(chipBtn);
        }

        reasonInput.addEventListener('input', () => {
          if (selectedPreset && (reasonInput.value ?? '').trim()) {
            selectedPreset = '';
            for (const other of chipButtons) {
              other.setAttribute('aria-pressed', 'false');
              other.classList?.remove?.('is-selected');
            }
          }
        });
        reasonInput.addEventListener('keydown', (event) => {
          if (event.key === 'Enter') {
            event.preventDefault();
            event.stopPropagation();
            submitDecline();
          }
        });
        row.addEventListener('keydown', (event) => {
          if (event.key === 'Escape' && !row.hidden) {
            event.preventDefault();
            event.stopPropagation();
            row.hidden = true;
            actionBtn.setAttribute('aria-expanded', 'false');
            actionBtn.focus?.({ preventScroll: true });
          }
        });

        const sendBtn = doc.createElement('button');
        sendBtn.type = 'button';
        sendBtn.className =
          'event-toast-action event-toast-action-secondary event-toast-decline-send';
        sendBtn.textContent = prompt.sendLabel || action.label;
        if (prompt.sendAriaLabel) {
          sendBtn.setAttribute('aria-label', prompt.sendAriaLabel);
        }
        sendBtn.addEventListener('click', (event) => {
          event.stopPropagation();
          submitDecline();
        });

        inputWrap.append(reasonInput, sendBtn);
        row.append(chipsWrap, inputWrap);
        declineRow = row;

        actionBtn.addEventListener('click', (event) => {
          event.stopPropagation();
          const nextOpen = row.hidden;
          row.hidden = !nextOpen;
          actionBtn.setAttribute('aria-expanded', String(nextOpen));
          if (nextOpen) {
            (chipButtons[0] ?? reasonInput)?.focus?.({ preventScroll: true });
          }
        });
      } else {
        actionBtn.addEventListener('click', (event) => {
          event.stopPropagation();
          dismissInteractive({ returnToWorld: true, notifyDismiss: false });
          action.onAction?.();
        });
      }
      renderedActionBtns.push(actionBtn);
    }

    let keepOpenBtn = null;
    if (entry.durationMs > 0) {
      keepOpenBtn = doc.createElement('button');
      keepOpenBtn.type = 'button';
      keepOpenBtn.className = 'event-toast-keep-open';
      syncKeepOpenButton(keepOpenBtn, entry);
      keepOpenBtn.addEventListener('click', (event) => {
        event.stopPropagation();
        if (activeInteractive !== entry) return;
        if (!entry.keepOpen) {
          snapshotEntryRemainingMs(entry);
          entry.keepOpen = true;
          entry.expiresAt = null;
          clearInteractiveTimer();
          interactiveToast.removeAttribute?.('data-timer-paused');
          removeProgressElement();
          syncKeepOpenButton(keepOpenBtn, entry);
        } else {
          entry.keepOpen = false;
          if (!(entry.remainingMs > 0)) entry.remainingMs = entry.durationMs;
          syncKeepOpenButton(keepOpenBtn, entry);
          removeProgressElement();
          interactiveToast.append(createProgressElement(entry));
          syncInteractiveTimerPause();
        }
      });
    }

    const dismissBtn = doc.createElement('button');
    dismissBtn.type = 'button';
    dismissBtn.className = 'event-toast-dismiss';
    dismissBtn.textContent = t('toast.dismiss');
    dismissBtn.setAttribute('aria-label', t('toast.dismissAria', { title: entry.titleText }));
    dismissBtn.addEventListener('click', (event) => {
      event.stopPropagation();
      dismissInteractive();
    });

    actions.append(...renderedActionBtns, ...(keepOpenBtn ? [keepOpenBtn] : []), dismissBtn);
    const nodes = declineRow ? [copy, actions, declineRow] : [copy, actions];
    if (isEntryTimed(entry)) {
      nodes.push(createProgressElement(entry));
    }
    interactiveToast.append(...nodes);
    interactiveToast.hidden = false;
    updateQueueBadge();
    scheduleInteractiveExpiry(entry);

    if (focusedActionIndex >= 0 && renderedActionBtns.length > 0) {
      const targetBtn =
        renderedActionBtns[Math.min(focusedActionIndex, renderedActionBtns.length - 1)];
      targetBtn.focus?.({ preventScroll: true });
    } else if (wasKeepOpenFocused && keepOpenBtn) {
      keepOpenBtn.focus?.({ preventScroll: true });
    } else if (wasDismissFocused) {
      dismissBtn.focus?.({ preventScroll: true });
    }
  }

  function hideInteractiveElement() {
    clearInteractiveTimer();
    interactiveHovered = false;
    interactiveFocused = false;
    if (!interactiveToast) return;
    interactiveToast.hidden = true;
    interactiveToast.classList.remove('has-action');
    interactiveToast.removeAttribute('role');
    interactiveToast.removeAttribute('aria-label');
    interactiveToast.removeAttribute?.('data-timer-paused');
    interactiveToast.replaceChildren();
  }

  function clearInteractiveSlot({ restoreFocus = true, returnToWorld = false } = {}) {
    clearInteractiveTimer();
    if (restoreFocus && interactiveToast && !interactiveToast.hidden) {
      restoreInteractiveFocus({ returnToWorld });
    }
    activeInteractive = null;
    toastReturnFocus = null;
    hideInteractiveElement();
  }

  function promoteNextInteractive({ hadFocus = false, returnToWorld = false } = {}) {
    while (interactiveQueue.length > 0) {
      const next = interactiveQueue.shift();
      if (isInteractiveExpired(next)) continue;
      if (next.expiresAt != null && !next.keepOpen) {
        next.remainingMs = Math.max(1, next.expiresAt - nowFn());
      }
      activeInteractive = next;
      renderActiveInteractive();
      announceEntry(activeInteractive, { interactive: true });
      if (hadFocus) {
        if (returnToWorld) {
          focusWorld?.();
        } else {
          const nextControl =
            interactiveToast?.querySelector('.event-toast-action') ??
            interactiveToast?.querySelector('.event-toast-dismiss');
          nextControl?.focus?.({ preventScroll: true });
        }
      }
      return true;
    }
    return false;
  }

  function dismissInteractive({
    restoreFocus = true,
    returnToWorld = false,
    notifyDismiss = true,
  } = {}) {
    if (
      interactivePaused ||
      (!activeInteractive && (!interactiveToast || interactiveToast.hidden))
    ) {
      return;
    }
    const dismissedEntry = activeInteractive;
    advanceInteractive({ restoreFocus, returnToWorld });
    if (notifyDismiss) dismissedEntry?.onDismiss?.();
  }

  function dismissByKey(key, { restoreFocus = true, returnToWorld = false } = {}) {
    const normalizedKey = normalizeKey(key, null);
    if (!normalizedKey) return false;
    let removed = false;
    if (interactiveQueue.length > 0) {
      const prevLen = interactiveQueue.length;
      interactiveQueue = interactiveQueue.filter((entry) => entry.key !== normalizedKey);
      if (interactiveQueue.length !== prevLen) removed = true;
    }
    if (activeInteractive?.key === normalizedKey) {
      removed = true;
      if (interactivePaused) {
        clearInteractiveTimer();
        activeInteractive = null;
      } else {
        advanceInteractive({ restoreFocus, returnToWorld });
      }
    } else if (removed && activeInteractive && !interactivePaused) {
      updateQueueBadge();
    }
    return removed;
  }

  function clearInteractiveQueue({ includeActive = false, restoreFocus = false } = {}) {
    interactiveQueue = [];
    if (includeActive) {
      if (interactivePaused) {
        activeInteractive = null;
        toastReturnFocus = null;
      } else {
        clearInteractiveSlot({ restoreFocus, returnToWorld: false });
      }
    } else if (activeInteractive && !interactivePaused) {
      updateQueueBadge();
    }
  }

  function setInteractivePaused(paused, { restoreFocus = false } = {}) {
    const nextPaused = Boolean(paused);
    if (nextPaused === interactivePaused) return;
    interactivePaused = nextPaused;
    if (interactivePaused) {
      if (restoreFocus && interactiveToast && !interactiveToast.hidden) {
        restoreInteractiveFocus({ returnToWorld: false });
      }
      toastReturnFocus = null;
      hideInteractiveElement();
      return;
    }
    if (activeInteractive && isInteractiveExpired(activeInteractive)) {
      activeInteractive = null;
    }
    if (activeInteractive) {
      if (activeInteractive.expiresAt != null && !activeInteractive.keepOpen) {
        activeInteractive.remainingMs = Math.max(1, activeInteractive.expiresAt - nowFn());
      }
      renderActiveInteractive();
      announceEntry(activeInteractive, { interactive: true });
    } else if (interactiveQueue.length > 0) {
      if (!promoteNextInteractive({ hadFocus: false, returnToWorld: false })) {
        clearInteractiveSlot({ restoreFocus: false, returnToWorld: false });
      }
    }
  }

  function dismissByScope(scope, { restoreFocus = false } = {}) {
    const targetScope = normalizeScope(scope);
    if (statusScope === targetScope) {
      dismissStatus();
    }
    if (interactiveQueue.length > 0) {
      interactiveQueue = interactiveQueue.filter((entry) => entry.scope !== targetScope);
    }
    if (activeInteractive?.scope === targetScope) {
      if (interactivePaused) {
        clearInteractiveTimer();
        activeInteractive = null;
      } else {
        advanceInteractive({ restoreFocus, returnToWorld: false });
      }
    } else if (activeInteractive && !interactivePaused) {
      updateQueueBadge();
    }
  }

  function dismissAll({ restoreFocus = false } = {}) {
    dismissStatus();
    interactiveQueue = [];
    clearInteractiveSlot({ restoreFocus, returnToWorld: false });
  }

  function refreshInteractiveLocale() {
    if (!hasActiveInteractive()) return;
    interactiveToast.setAttribute('aria-label', t('toast.regionAria'));
    const keepOpenBtn = interactiveToast.querySelector('.event-toast-keep-open');
    if (keepOpenBtn) {
      syncKeepOpenButton(keepOpenBtn, activeInteractive);
    }
    const dismissBtn = interactiveToast.querySelector('.event-toast-dismiss');
    if (dismissBtn) {
      dismissBtn.textContent = t('toast.dismiss');
      dismissBtn.setAttribute(
        'aria-label',
        t('toast.dismissAria', { title: activeInteractive.titleText }),
      );
    }
    updateQueueBadge();
  }

  function showToast(
    title,
    detail,
    {
      iconId = null,
      actionLabel = null,
      actionAriaLabel = null,
      onAction = null,
      actions = null,
      onDismiss = null,
      durationMs = 4800,
      autoDismiss = false,
      announce = true,
      scope = 'room',
      key = null,
      dedupeKey = null,
    } = {},
  ) {
    const normalizedActions = normalizeActions({ actions, actionLabel, actionAriaLabel, onAction });
    const hasAction = normalizedActions.length > 0;
    const normalizedScope = normalizeScope(scope);
    const normalizedKey = normalizeKey(key, dedupeKey);

    if (hasAction) {
      const interactiveDurationMs =
        autoDismiss && Number.isFinite(durationMs) && durationMs > 0 ? Math.ceil(durationMs) : null;
      const entry = {
        title,
        titleText: String(title ?? ''),
        detail,
        iconId,
        actionLabel: normalizedActions[0].label,
        actionAriaLabel: normalizedActions[0].ariaLabel,
        onAction: normalizedActions[0].onAction,
        actions: normalizedActions,
        onDismiss: typeof onDismiss === 'function' ? onDismiss : null,
        durationMs: interactiveDurationMs,
        remainingMs: interactiveDurationMs,
        expiresAt: interactiveDurationMs !== null ? nowFn() + interactiveDurationMs : null,
        timerStartedAt: null,
        keepOpen: false,
        announce,
        scope: normalizedScope,
        key: normalizedKey,
      };

      if (interactivePaused) {
        if (normalizedKey && activeInteractive?.key === normalizedKey) {
          activeInteractive = entry;
          return true;
        }
        if (normalizedKey) {
          const existingIdx = interactiveQueue.findIndex((item) => item.key === normalizedKey);
          if (existingIdx >= 0) {
            interactiveQueue[existingIdx] = entry;
            return true;
          }
        }
        if (interactiveQueue.length >= maxQueueSize) {
          const oldestRoomIdx = interactiveQueue.findIndex((item) => item.scope === 'room');
          if (oldestRoomIdx >= 0) {
            interactiveQueue.splice(oldestRoomIdx, 1);
          } else {
            interactiveQueue.shift();
          }
        }
        interactiveQueue.push(entry);
        return true;
      }

      if (!activeInteractive) {
        activeInteractive = entry;
        renderActiveInteractive();
        announceEntry(entry, { interactive: true });
        return true;
      }

      if (normalizedKey && activeInteractive.key === normalizedKey) {
        const hadFocus = Boolean(interactiveToast?.contains?.(doc.activeElement));
        activeInteractive = entry;
        renderActiveInteractive({ preserveFocus: hadFocus });
        announceEntry(entry, { interactive: true });
        return true;
      }

      if (normalizedKey) {
        const existingIdx = interactiveQueue.findIndex((item) => item.key === normalizedKey);
        if (existingIdx >= 0) {
          interactiveQueue[existingIdx] = entry;
          updateQueueBadge();
          return true;
        }
      }

      if (interactiveQueue.length >= maxQueueSize) {
        const oldestRoomIdx = interactiveQueue.findIndex((item) => item.scope === 'room');
        if (oldestRoomIdx >= 0) {
          interactiveQueue.splice(oldestRoomIdx, 1);
        } else {
          interactiveQueue.shift();
        }
      }

      interactiveQueue.push(entry);
      updateQueueBadge();
      return true;
    }

    // Non-interactive status toast -> dedicated status slot (#event-toast)
    clearTimeoutFn(statusTimer);
    statusTimer = undefined;
    statusScope = normalizedScope;
    onStatusCleared?.();

    if (statusToast) {
      statusToast.replaceChildren();
      const { strong, detailNodes } = buildTitleAndDetail(title, detail, iconId);
      if (iconId) {
        const copy = doc.createElement('span');
        copy.className = 'event-toast-copy';
        copy.append(createVoiceIcon(iconId, 'event-toast-icon'), strong, ...detailNodes);
        statusToast.append(copy);
      } else {
        statusToast.append(strong, ...detailNodes);
      }
      statusToast.hidden = false;
    }

    announceEntry({ title, detail, announce }, { interactive: false });

    statusTimer = setTimeoutFn(() => {
      dismissStatus();
    }, durationMs);

    return true;
  }

  return {
    showToast,
    dismissToast: dismissInteractive,
    dismissByKey,
    clearInteractiveQueue,
    setInteractivePaused,
    dismissStatus,
    dismissByScope,
    dismissAll,
    hasActiveInteractive,
    getQueueLength,
    refreshInteractiveLocale,
  };
}
