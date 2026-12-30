import { formatToastAnnouncement } from './announcer.js';

export const MAX_INTERACTIVE_TOAST_QUEUE = 5;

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
  onStatusCleared = null,
}) {
  let statusTimer;
  let statusScope = null;
  let activeInteractive = null;
  let interactiveQueue = [];
  let toastReturnFocus = null;
  let interactivePaused = false;

  interactiveToast?.addEventListener?.('focusin', (event) => {
    if (isTrackableToastReturnFocus?.(event.relatedTarget)) {
      toastReturnFocus = event.relatedTarget;
    }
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

  function renderActiveInteractive({ preserveFocus = false } = {}) {
    if (!interactiveToast || !activeInteractive) return;
    const entry = activeInteractive;
    let focusedActionIndex = -1;
    if (preserveFocus && doc.activeElement?.classList?.contains?.('event-toast-action')) {
      const existingActionBtns =
        typeof interactiveToast.querySelectorAll === 'function'
          ? [...interactiveToast.querySelectorAll('.event-toast-action')]
          : [];
      focusedActionIndex = existingActionBtns.indexOf(doc.activeElement);
      if (focusedActionIndex < 0) focusedActionIndex = 0;
    }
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
          dismissInteractive({ returnToWorld: true });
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
          dismissInteractive({ returnToWorld: true });
          action.onAction?.();
        });
      }
      renderedActionBtns.push(actionBtn);
    }

    const dismissBtn = doc.createElement('button');
    dismissBtn.type = 'button';
    dismissBtn.className = 'event-toast-dismiss';
    dismissBtn.textContent = t('toast.dismiss');
    dismissBtn.setAttribute('aria-label', t('toast.dismissAria', { title: entry.titleText }));
    dismissBtn.addEventListener('click', (event) => {
      event.stopPropagation();
      dismissInteractive();
      entry.onDismiss?.();
    });

    actions.append(...renderedActionBtns, dismissBtn);
    if (declineRow) {
      interactiveToast.append(copy, actions, declineRow);
    } else {
      interactiveToast.append(copy, actions);
    }
    interactiveToast.hidden = false;
    updateQueueBadge();

    if (focusedActionIndex >= 0 && renderedActionBtns.length > 0) {
      const targetBtn =
        renderedActionBtns[Math.min(focusedActionIndex, renderedActionBtns.length - 1)];
      targetBtn.focus?.({ preventScroll: true });
    } else if (wasDismissFocused) {
      dismissBtn.focus?.({ preventScroll: true });
    }
  }

  function hideInteractiveElement() {
    if (!interactiveToast) return;
    interactiveToast.hidden = true;
    interactiveToast.classList.remove('has-action');
    interactiveToast.removeAttribute('role');
    interactiveToast.removeAttribute('aria-label');
    interactiveToast.replaceChildren();
  }

  function clearInteractiveSlot({ restoreFocus = true, returnToWorld = false } = {}) {
    if (restoreFocus && interactiveToast && !interactiveToast.hidden) {
      restoreInteractiveFocus({ returnToWorld });
    }
    activeInteractive = null;
    toastReturnFocus = null;
    hideInteractiveElement();
  }

  function promoteNextInteractive({ hadFocus = false, returnToWorld = false } = {}) {
    if (interactiveQueue.length === 0) return false;
    activeInteractive = interactiveQueue.shift();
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

  function dismissInteractive({ restoreFocus = true, returnToWorld = false } = {}) {
    if (interactivePaused) return;
    if (!activeInteractive && (!interactiveToast || interactiveToast.hidden)) {
      return;
    }
    const hadFocus = Boolean(interactiveToast?.contains?.(doc.activeElement));
    if (interactiveQueue.length > 0) {
      promoteNextInteractive({ hadFocus: restoreFocus && hadFocus, returnToWorld });
      return;
    }
    clearInteractiveSlot({ restoreFocus, returnToWorld });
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
        activeInteractive = null;
      } else {
        const hadFocus = Boolean(interactiveToast?.contains?.(doc.activeElement));
        if (interactiveQueue.length > 0) {
          promoteNextInteractive({ hadFocus: restoreFocus && hadFocus, returnToWorld });
        } else {
          clearInteractiveSlot({ restoreFocus, returnToWorld });
        }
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
    if (activeInteractive) {
      renderActiveInteractive();
      announceEntry(activeInteractive, { interactive: true });
    } else if (interactiveQueue.length > 0) {
      promoteNextInteractive({ hadFocus: false, returnToWorld: false });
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
        activeInteractive = null;
      } else {
        const hadFocus = Boolean(interactiveToast?.contains?.(doc.activeElement));
        if (interactiveQueue.length > 0) {
          promoteNextInteractive({ hadFocus: restoreFocus && hadFocus, returnToWorld: false });
        } else {
          clearInteractiveSlot({ restoreFocus, returnToWorld: false });
        }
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
