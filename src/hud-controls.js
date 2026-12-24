const INTERACTIVE_SELECTOR =
  'summary, button, input, select, textarea, a[href], [tabindex]:not([tabindex="-1"])';

function isNode(value) {
  return Boolean(value && typeof value.contains === 'function');
}

function containsTarget(container, target) {
  return Boolean(container && target && isNode(container) && container.contains(target));
}

function getParentNode(node) {
  return node?.parentElement ?? node?.parent ?? null;
}

function isFocusableElement(target, doc) {
  if (!target || typeof target.focus !== 'function') return false;
  if (target.disabled || target.hidden || target.inert) return false;
  if (target.isConnected === false) return false;
  if (doc && typeof doc.contains === 'function' && !doc.contains(target)) return false;

  let child = target;
  let parent = getParentNode(target);
  while (parent) {
    if (parent.hidden || parent.inert) return false;
    if (
      String(parent.tagName ?? '').toUpperCase() === 'DETAILS' &&
      !parent.open &&
      String(child.tagName ?? '').toUpperCase() !== 'SUMMARY'
    ) {
      return false;
    }
    child = parent;
    parent = getParentNode(parent);
  }
  return true;
}

function isInteractiveOutsideTarget(target, canvas) {
  if (!target || target === canvas) return false;
  if (typeof target.closest !== 'function') return false;
  const interactive = target.closest(INTERACTIVE_SELECTOR);
  return Boolean(interactive && interactive !== canvas);
}

/**
 * Centralized coordinator for HUD popovers and modal overlays.
 * Enforces mutual exclusion, outside-pointer dismissal, Escape dismissal,
 * pointer-lock/pad cleanup, and predictable focus restoration.
 */
export function createHudOverlayManager({
  doc = typeof document !== 'undefined' ? document : null,
  canvas = null,
  focusWorld = () => {},
  releaseLook = () => {},
} = {}) {
  const overlays = new Map();
  const cleanupFns = [];

  function isOverlayOpen(entry) {
    if (entry.isDetails) return Boolean(entry.element?.open);
    return Boolean(entry.isOpen?.());
  }

  function getOpenEntry() {
    for (const entry of overlays.values()) {
      if (isOverlayOpen(entry)) return entry;
    }
    return null;
  }

  function getOpenId() {
    return getOpenEntry()?.id ?? null;
  }

  function hasOpenOverlay() {
    return getOpenEntry() !== null;
  }

  function hasRenderPausingOverlay() {
    for (const entry of overlays.values()) {
      if (entry.pausesWorldRender && isOverlayOpen(entry)) return true;
    }
    return false;
  }

  function restoreFocusFor(entry, reason, customTarget = null) {
    if (reason === 'mutual-exclusion' || reason === 'programmatic') return;
    if (reason === 'pointer') {
      focusWorld();
      return;
    }
    if (reason === 'keyboard') {
      const candidates = [customTarget, entry.lastOpener, entry.trigger, entry.fallbackTrigger];
      for (const target of candidates) {
        if (isFocusableElement(target, doc)) {
          target.focus({ preventScroll: true });
          return;
        }
      }
      focusWorld();
    }
  }

  function closeAll({ reason = 'programmatic', exceptId = null, restoreFocus = false } = {}) {
    let closedAny = false;
    for (const [id, entry] of overlays) {
      if (id === exceptId) continue;
      if (!isOverlayOpen(entry)) continue;
      close(id, { reason, restoreFocus });
      closedAny = true;
    }
    return closedAny;
  }

  function open(id, options = {}) {
    const entry = overlays.get(id);
    if (!entry) return false;
    closeAll({ reason: 'mutual-exclusion', exceptId: id, restoreFocus: false });
    releaseLook();
    entry.lastOpener = options.opener ?? null;
    if (entry.isDetails) {
      if (!entry.element.open) {
        entry.element.open = true;
      }
      entry.onOpen?.(options);
    } else {
      entry.open?.(options);
      entry.onOpen?.(options);
    }
    return true;
  }

  function close(id, { reason = 'programmatic', restoreFocus } = {}) {
    const entry = overlays.get(id);
    if (!entry || !isOverlayOpen(entry)) return false;
    const opener = entry.lastOpener;
    entry.lastOpener = null;
    if (entry.isDetails) {
      entry.element.open = false;
      entry.onClose?.({ reason });
    } else {
      entry.close?.({ reason, restoreFocus: false });
      entry.onClose?.({ reason });
    }
    const shouldRestore =
      restoreFocus !== undefined ? restoreFocus : reason === 'keyboard' || reason === 'pointer';
    if (shouldRestore) {
      restoreFocusFor(entry, reason, opener);
    }
    return true;
  }

  function toggle(id, options = {}) {
    const entry = overlays.get(id);
    if (!entry) return false;
    if (isOverlayOpen(entry)) {
      return close(id, { reason: options.reason ?? 'keyboard' });
    }
    return open(id, options);
  }

  function register(id, config) {
    const triggers = [];
    if (config.trigger) triggers.push(config.trigger);
    if (Array.isArray(config.triggers)) {
      for (const t of config.triggers) {
        if (t && !triggers.includes(t)) triggers.push(t);
      }
    }
    const entry = {
      id,
      element: config.element ?? null,
      trigger: triggers[0] ?? null,
      fallbackTrigger: config.fallbackTrigger ?? null,
      triggers,
      isDetails: Boolean(config.isDetails),
      pausesWorldRender: Boolean(config.pausesWorldRender),
      isOpen: config.isOpen ?? null,
      open: config.open ?? null,
      close: config.close ?? null,
      onOpen: config.onOpen ?? null,
      onClose: config.onClose ?? null,
      lastOpener: null,
    };
    overlays.set(id, entry);

    if (entry.isDetails && entry.element && typeof entry.element.addEventListener === 'function') {
      const handleToggle = () => {
        if (entry.element.open) {
          closeAll({ reason: 'mutual-exclusion', exceptId: id, restoreFocus: false });
          releaseLook();
          entry.onOpen?.({});
        } else {
          entry.lastOpener = null;
          entry.onClose?.({ reason: 'native' });
        }
      };
      entry.element.addEventListener('toggle', handleToggle);
      cleanupFns.push(() => entry.element.removeEventListener('toggle', handleToggle));
    }

    return entry;
  }

  function handleEscape() {
    const active = getOpenEntry();
    if (!active) return false;
    close(active.id, { reason: 'keyboard' });
    return true;
  }

  function handlePointerDown(event) {
    const active = getOpenEntry();
    if (!active) return false;
    const target = event?.target ?? null;
    if (containsTarget(active.element, target)) return false;
    for (const trigger of active.triggers) {
      if (containsTarget(trigger, target)) return false;
    }
    const interactiveOutside = isInteractiveOutsideTarget(target, canvas);
    close(active.id, {
      reason: 'pointer',
      restoreFocus: !interactiveOutside,
    });
    return true;
  }

  function destroy() {
    for (const fn of cleanupFns) fn();
    cleanupFns.length = 0;
    overlays.clear();
  }

  return {
    register,
    open,
    close,
    toggle,
    closeAll,
    getOpenId,
    hasOpenOverlay,
    hasRenderPausingOverlay,
    handleEscape,
    handlePointerDown,
    destroy,
  };
}

/**
 * Dedicated controller for photo mode state, focus transitions, and status announcements.
 * Intentionally kept outside overlayManager.hasOpenOverlay() so canvas pointer drags,
 * selfie orbit, and character shortcuts stay active while photo mode is enabled.
 */
export function createPhotoModeController({
  doc = typeof document !== 'undefined' ? document : null,
  canvas = null,
  trigger = null,
  photoBar = null,
  primaryFocus = null,
  fallbackFocus = [],
  overlayManager = null,
  canEnter = () => true,
  focusWorld = () => {},
  releaseLook = () => {},
  onStateChange = () => {},
  onAnnounce = () => {},
} = {}) {
  let active = false;
  let lastOpener = null;

  function canFocus(el) {
    if (
      !el ||
      el.disabled ||
      el.hidden ||
      typeof el.focus !== 'function' ||
      (doc && !doc.contains(el))
    ) {
      return false;
    }
    const view = doc?.defaultView ?? (typeof window !== 'undefined' ? window : null);
    const getStyle =
      typeof view?.getComputedStyle === 'function' ? (node) => view.getComputedStyle(node) : null;
    let node = el;
    while (node) {
      if (node.hidden || node.inert) return false;
      if (getStyle && (node.nodeType === undefined || node.nodeType === 1)) {
        const style = getStyle(node);
        if (style && (style.display === 'none' || style.visibility === 'hidden')) {
          return false;
        }
      }
      node = getParentNode(node);
    }
    return true;
  }

  function focusFirstEnabledControl() {
    const candidates = [primaryFocus, ...fallbackFocus];
    for (const el of candidates) {
      if (canFocus(el)) {
        el.focus({ preventScroll: true });
        return el;
      }
    }
    return null;
  }

  function restoreElementOrWorld(target) {
    if (canFocus(target)) {
      target.focus({ preventScroll: true });
      return true;
    }
    focusWorld();
    return false;
  }

  function isActive() {
    return active;
  }

  function setActive(nextActive, options = {}) {
    const { reason = 'programmatic', opener = null, announce = true } = options;
    const next = Boolean(nextActive && canEnter());
    if (active === next) return false;

    if (next) {
      lastOpener = opener ?? (reason === 'keyboard' ? trigger : canvas);
      overlayManager?.closeAll?.({ reason: 'mutual-exclusion', restoreFocus: false });
      releaseLook();
      active = true;
      onStateChange(true, { reason });

      if (reason === 'keyboard') {
        if (canvas && opener === canvas) {
          if (doc?.activeElement !== canvas) {
            focusWorld();
          }
        } else if (!focusFirstEnabledControl()) {
          focusWorld();
        }
      } else if (reason === 'pointer') {
        focusWorld();
      }

      if (announce !== false) {
        onAnnounce(true, { reason });
      }
      return true;
    }

    const wasFocusInPhotoBar = containsTarget(photoBar, doc?.activeElement);
    const savedOpener = lastOpener;
    lastOpener = null;
    active = false;
    onStateChange(false, { reason });

    if (reason === 'pointer') {
      focusWorld();
    } else if (reason === 'keyboard') {
      if (wasFocusInPhotoBar) {
        if (savedOpener && savedOpener !== canvas && canFocus(savedOpener)) {
          savedOpener.focus({ preventScroll: true });
        } else {
          restoreElementOrWorld(trigger);
        }
      } else if (savedOpener && savedOpener !== canvas) {
        restoreElementOrWorld(savedOpener);
      } else {
        focusWorld();
      }
    }

    if (announce !== false) {
      onAnnounce(false, { reason });
    }
    return true;
  }

  function toggle(options = {}) {
    return setActive(!active, options);
  }

  return {
    isActive,
    setActive,
    toggle,
  };
}

/**
 * Unified keyboard shortcut dispatcher for world navigation, interactions,
 * emotes, district map (M), microphone mute (V), Q action cycling, and Escape.
 */
export function createShortcutDispatcher({
  isInWorld,
  isEditableTarget,
  hasShortcutModifier,
  canUseCharacterShortcuts,
  isCharacterShortcutsEnabled,
  isPhotoMode = () => false,
  overlayManager,
  getActionCount,
  cycleAction,
  emoteKeys,
  sendEmote,
  raiseHandKey = 'Digit5',
  toggleRaiseHand = () => {},
  toggleMic,
  hasActiveAction,
  triggerInteraction,
  openDistrictMap,
  isDistrictMapOpen,
  closeDistrictMap,
  openControlsHelp = () => {},
  isControlsHelpOpen = () => false,
  closeControlsHelp = () => {},
  canOpenChatWithEnter,
  openChat,
  lookKeys,
  resetCameraPitch,
  handleLookKeyTap,
  characterWalkKeys,
  navigationKeys,
  addKey,
  hasKey,
  releaseLook,
  focusWorld,
  isHudFocused = () => false,
}) {
  return function handleKeyDown(event) {
    if (!isInWorld()) return false;

    if (event.key === 'Escape') {
      if (overlayManager.handleEscape()) {
        event.preventDefault();
        return true;
      }
      releaseLook();
      if (isEditableTarget(event.target) || isHudFocused()) {
        focusWorld();
      }
      return true;
    }

    if (isEditableTarget(event.target)) return false;

    if (
      (event.key === '?' || event.code === 'KeyH') &&
      !event.repeat &&
      !hasShortcutModifier(event)
    ) {
      if (isControlsHelpOpen()) {
        if (!isCharacterShortcutsEnabled()) return false;
        event.preventDefault();
        closeControlsHelp();
        return true;
      }
      if (isPhotoMode() || isDistrictMapOpen() || !canUseCharacterShortcuts(event)) return false;
      event.preventDefault();
      openControlsHelp();
      return true;
    }

    if (event.code === 'KeyM' && !event.repeat && !hasShortcutModifier(event)) {
      if (isPhotoMode() || isControlsHelpOpen()) return false;
      if (isDistrictMapOpen()) {
        if (!isCharacterShortcutsEnabled()) return false;
        event.preventDefault();
        closeDistrictMap();
        return true;
      }
      if (!canUseCharacterShortcuts(event)) return false;
      event.preventDefault();
      openDistrictMap();
      return true;
    }

    if (isDistrictMapOpen() || isControlsHelpOpen()) return false;

    if (event.code === 'KeyQ') {
      if (
        !isPhotoMode() &&
        !event.repeat &&
        getActionCount() >= 2 &&
        canUseCharacterShortcuts(event)
      ) {
        event.preventDefault();
        cycleAction(event.shiftKey ? -1 : 1);
        return true;
      }
      return false;
    }

    if (emoteKeys[event.code]) {
      if (isPhotoMode() || !canUseCharacterShortcuts(event)) return false;
      event.preventDefault();
      sendEmote(emoteKeys[event.code]);
      return true;
    }

    if (raiseHandKey && event.code === raiseHandKey) {
      if (isPhotoMode() || event.repeat || !canUseCharacterShortcuts(event)) return false;
      event.preventDefault();
      toggleRaiseHand();
      return true;
    }

    if (event.code === 'KeyV') {
      if (isPhotoMode() || event.repeat || !canUseCharacterShortcuts(event)) return false;
      event.preventDefault();
      toggleMic();
      return true;
    }

    if (event.code === 'KeyE') {
      if (!isPhotoMode() && hasActiveAction() && canUseCharacterShortcuts(event)) {
        event.preventDefault();
        triggerInteraction();
        return true;
      }
      return false;
    }

    if (
      event.key === 'Enter' &&
      !isPhotoMode() &&
      !overlayManager.hasOpenOverlay() &&
      canOpenChatWithEnter(event)
    ) {
      event.preventDefault();
      openChat();
      return true;
    }

    if (lookKeys.has(event.code)) {
      if (hasShortcutModifier(event) || overlayManager.hasOpenOverlay() || isHudFocused()) {
        return false;
      }
      event.preventDefault();
      if (event.code === 'Home') {
        if (!event.repeat) resetCameraPitch();
        return true;
      }
      if (!event.repeat && !hasKey(event.code)) {
        handleLookKeyTap(event.code);
      }
      addKey(event.code);
      return true;
    }

    if (characterWalkKeys.has(event.code)) {
      if (!canUseCharacterShortcuts(event)) return false;
      event.preventDefault();
      addKey(event.code);
      return true;
    }

    if (
      !navigationKeys.has(event.code) ||
      hasShortcutModifier(event) ||
      overlayManager.hasOpenOverlay() ||
      isHudFocused()
    ) {
      return false;
    }
    event.preventDefault();
    addKey(event.code);
    return true;
  };
}

/**
 * Applies a voice-state change (mic / speaking) for either self or a remote peer
 * and updates only that visitor's HUD roster row without triggering map syncs.
 */
export function applyVoiceStateUpdate({
  id,
  mic,
  speaking,
  self,
  others,
  rosterRows,
  world,
  voice,
  blockedPeers = null,
  updateRosterRowVoice,
}) {
  const nextMic = Boolean(mic);
  const nextSpeaking = Boolean(nextMic && speaking);
  if (self && self.id === id) {
    if (self.mic === nextMic && self.speaking === nextSpeaking) return false;
    self.mic = nextMic;
    self.speaking = nextSpeaking;
    const row = rosterRows.get(self.id);
    if (row) updateRosterRowVoice(row, self);
    return true;
  }
  const peer = others.get(id);
  if (!peer) return false;
  if (peer.mic === nextMic && peer.speaking === nextSpeaking) return false;
  peer.mic = nextMic;
  peer.speaking = nextSpeaking;
  const blocked = Boolean(blockedPeers?.has?.(id));
  world?.setVoice?.(id, {
    mic: peer.mic,
    speaking: peer.speaking && !blocked,
    muted: Boolean(voice?.isPeerMuted?.(id)) || blocked,
  });
  const row = rosterRows.get(id);
  if (row) updateRosterRowVoice(row, peer);
  return true;
}

/**
 * Synchronizes a binary toggle button with WCAG 2.2 SC 4.1.2 / SC 2.5.3 and
 * W3C ARIA APG Button Pattern semantics:
 * - Keeps a stable localized label and accessible name regardless of state.
 * - Sets `aria-pressed` ("true" / "false") and optional `data-state`.
 * - Sets tooltip text (`title`) from the stable label or an explicit tooltip.
 * - Clears or sets `aria-label` and `aria-describedby` cleanly.
 */
export function syncToggleButton(
  button,
  {
    pressed,
    label = undefined,
    labelEl = null,
    state = undefined,
    title = undefined,
    ariaLabel = undefined,
    describedBy = undefined,
  } = {},
) {
  if (!button) return;
  const isPressed = Boolean(pressed);
  button.setAttribute('aria-pressed', String(isPressed));
  if (state !== undefined) {
    if (state === null) {
      if (button.dataset) delete button.dataset.state;
      button.removeAttribute?.('data-state');
    } else if (button.dataset) {
      button.dataset.state = String(state);
    } else {
      button.setAttribute('data-state', String(state));
    }
  }
  if (label !== undefined) {
    if (labelEl) {
      labelEl.textContent = label;
    } else {
      button.textContent = label;
    }
  }
  if (ariaLabel === null) {
    button.removeAttribute?.('aria-label');
  } else if (typeof ariaLabel === 'string') {
    button.setAttribute('aria-label', ariaLabel);
  }
  const nextTitle = title !== undefined ? title : label;
  if (nextTitle === null) {
    button.removeAttribute?.('title');
  } else if (typeof nextTitle === 'string') {
    button.title = nextTitle;
  }
  if (describedBy !== undefined) {
    if (typeof describedBy === 'string' && describedBy.trim()) {
      button.setAttribute('aria-describedby', describedBy.trim());
    } else {
      button.removeAttribute?.('aria-describedby');
    }
  }
}

/**
 * Coordinates an ARIA tablist inside the Settings popover.
 * Supports click selection, ArrowLeft / ArrowRight / Home / End keyboard
 * navigation with wrap-around, and preserves the active tab across the session.
 */
export function createSettingsTabsController({ tabs = [], initialTab = null } = {}) {
  const entries = tabs.filter((entry) => entry?.id && entry?.button && entry?.panel);
  const cleanupFns = [];
  let activeId = entries.find((entry) => entry.id === initialTab)?.id ?? entries[0]?.id ?? null;

  function applyState(nextId, { focus = false } = {}) {
    if (!entries.some((entry) => entry.id === nextId)) return activeId;
    activeId = nextId;
    for (const entry of entries) {
      const selected = entry.id === activeId;
      entry.button.classList?.toggle('is-active', selected);
      entry.button.setAttribute('aria-selected', String(selected));
      entry.button.tabIndex = selected ? 0 : -1;
      entry.panel.hidden = !selected;
      if (selected && focus) {
        entry.button.focus?.({ preventScroll: true });
      }
    }
    return activeId;
  }

  for (let index = 0; index < entries.length; index++) {
    const entry = entries[index];
    const onClick = () => {
      applyState(entry.id);
    };
    const onKeyDown = (event) => {
      if (entries.length === 0) return;
      let targetIndex = -1;
      if (event.key === 'ArrowRight') {
        targetIndex = (index + 1) % entries.length;
      } else if (event.key === 'ArrowLeft') {
        targetIndex = (index - 1 + entries.length) % entries.length;
      } else if (event.key === 'Home') {
        targetIndex = 0;
      } else if (event.key === 'End') {
        targetIndex = entries.length - 1;
      } else {
        return;
      }
      event.preventDefault();
      applyState(entries[targetIndex].id, { focus: true });
    };
    entry.button.addEventListener?.('click', onClick);
    entry.button.addEventListener?.('keydown', onKeyDown);
    cleanupFns.push(() => {
      entry.button.removeEventListener?.('click', onClick);
      entry.button.removeEventListener?.('keydown', onKeyDown);
    });
  }

  if (activeId) {
    applyState(activeId);
  }

  return {
    getActiveTab() {
      return activeId;
    },
    setActiveTab(id, options) {
      return applyState(id, options);
    },
    destroy() {
      for (const fn of cleanupFns.splice(0)) fn();
    },
  };
}

/**
 * Manages the dismissible first-join solo-room welcome banner.
 * Shows only on initial solo join, auto-dismisses after autoDismissMs unless
 * hovered or focused, hides immediately when another visitor joins, and resets
 * dismissal state when leaving the world.
 */
export function createSoloBannerController({
  element = null,
  autoDismissMs = 12000,
  setTimer = setTimeout,
  clearTimer = clearTimeout,
} = {}) {
  let dismissed = false;
  let hovered = false;
  let focused = false;
  let timer = null;

  function cancelTimer() {
    if (timer !== null) {
      clearTimer(timer);
      timer = null;
    }
  }

  function scheduleAutoDismiss() {
    cancelTimer();
    if (!element || element.hidden || dismissed || hovered || focused) return;
    if (!(autoDismissMs > 0)) return;
    timer = setTimer(() => {
      timer = null;
      if (hovered || focused) return;
      dismissed = true;
      if (element) element.hidden = true;
    }, autoDismissMs);
  }

  function hideNow() {
    cancelTimer();
    if (element) element.hidden = true;
  }

  const onMouseEnter = () => {
    hovered = true;
    cancelTimer();
  };
  const onMouseLeave = () => {
    hovered = false;
    scheduleAutoDismiss();
  };
  const onFocusIn = () => {
    focused = true;
    cancelTimer();
  };
  const onFocusOut = (event) => {
    const nextTarget = event?.relatedTarget ?? null;
    if (nextTarget && typeof element?.contains === 'function' && element.contains(nextTarget)) {
      return;
    }
    focused = false;
    scheduleAutoDismiss();
  };

  element?.addEventListener?.('mouseenter', onMouseEnter);
  element?.addEventListener?.('mouseleave', onMouseLeave);
  element?.addEventListener?.('focusin', onFocusIn);
  element?.addEventListener?.('focusout', onFocusOut);

  return {
    show({ hasOthers = false, isReconnect = false } = {}) {
      if (!element || isReconnect || hasOthers || dismissed) {
        hideNow();
        return false;
      }
      element.hidden = false;
      scheduleAutoDismiss();
      return true;
    },
    dismiss() {
      dismissed = true;
      hovered = false;
      focused = false;
      hideNow();
    },
    syncPresence(otherCount = 0) {
      if (otherCount > 0) {
        hideNow();
      }
    },
    reset() {
      dismissed = false;
      hovered = false;
      focused = false;
      hideNow();
    },
    isDismissed() {
      return dismissed;
    },
    isVisible() {
      return Boolean(element && !element.hidden);
    },
    destroy() {
      cancelTimer();
      element?.removeEventListener?.('mouseenter', onMouseEnter);
      element?.removeEventListener?.('mouseleave', onMouseLeave);
      element?.removeEventListener?.('focusin', onFocusIn);
      element?.removeEventListener?.('focusout', onFocusOut);
    },
  };
}

/**
 * Guards microphone level meter DOM writes behind container visibility and dirty-checking,
 * animating the fill bar via compositor-only `transform: scaleX(...)` instead of `width`.
 */
export function createMicLevelRenderer(targets) {
  const entries = (Array.isArray(targets) ? targets : [targets])
    .filter((target) => target && (target.fill || target.meter))
    .map((target) => ({
      isVisible:
        typeof target.isVisible === 'function'
          ? target.isVisible
          : () => Boolean(target.container?.open),
      fill: target.fill ?? null,
      meter: target.meter ?? null,
      lastRenderedPct: 0,
    }));

  let latestPct = 0;

  function render(level, { force = false } = {}) {
    const pct = Math.round(Math.max(0, Math.min(1, Number(level) || 0)) * 100);
    latestPct = pct;
    for (const entry of entries) {
      if (!force && !entry.isVisible()) continue;
      if (pct === entry.lastRenderedPct) continue;
      entry.lastRenderedPct = pct;
      if (entry.fill) entry.fill.style.transform = `scaleX(${pct / 100})`;
      if (entry.meter) entry.meter.setAttribute('aria-valuenow', String(pct));
    }
    return pct;
  }

  function flush() {
    return render(latestPct / 100);
  }

  function reset() {
    return render(0, { force: true });
  }

  return {
    render,
    flush,
    reset,
    get latestPct() {
      return latestPct;
    },
  };
}
