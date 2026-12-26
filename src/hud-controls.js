import { isFocusableElement, restoreFocusBeforeHide } from './focus.js';

const INTERACTIVE_SELECTOR =
  'summary, button, input, select, textarea, a[href], [tabindex]:not([tabindex="-1"])';
const EDITABLE_TAG_NAMES = new Set(['INPUT', 'TEXTAREA', 'SELECT']);
const EDITABLE_SELECTOR = 'input, textarea, select, [contenteditable]';

/**
 * Returns true when the given node is an editable form control or contenteditable element,
 * matching keyboard shortcut gating and HUD pointer-click focus retention semantics.
 */
export function isEditableTarget(target) {
  if (!target || typeof target !== 'object') return false;
  if (typeof HTMLElement !== 'undefined') {
    return (
      (typeof HTMLInputElement !== 'undefined' && target instanceof HTMLInputElement) ||
      (typeof HTMLTextAreaElement !== 'undefined' && target instanceof HTMLTextAreaElement) ||
      (typeof HTMLSelectElement !== 'undefined' && target instanceof HTMLSelectElement) ||
      (target instanceof HTMLElement && Boolean(target.isContentEditable))
    );
  }
  const tagName = String(target.tagName ?? '').toUpperCase();
  return EDITABLE_TAG_NAMES.has(tagName) || Boolean(target.isContentEditable);
}

/**
 * Releases HUD focus back to the world canvas after pointer clicks on non-editable HUD controls,
 * while preserving focus when the click originated in or moved activeElement to an editable field,
 * or when activated via keyboard (event.detail === 0).
 */
export function releaseHudFocusOnClick(
  event,
  { hud, doc = typeof document !== 'undefined' ? document : null, focusWorld = () => {} } = {},
) {
  if (!event || event.detail === 0) return false;
  const target = event.target;
  if (
    target &&
    (isEditableTarget(target) ||
      (typeof target.closest === 'function' && Boolean(target.closest(EDITABLE_SELECTOR))))
  ) {
    return false;
  }
  const activeElement = doc?.activeElement ?? null;
  if (!activeElement || isEditableTarget(activeElement)) return false;
  if (typeof HTMLElement !== 'undefined' && !(activeElement instanceof HTMLElement)) {
    return false;
  }
  if (containsTarget(hud, activeElement)) {
    focusWorld();
    return true;
  }
  return false;
}

function isNode(value) {
  return Boolean(value && typeof value.contains === 'function');
}

function containsTarget(container, target) {
  return Boolean(container && target && isNode(container) && container.contains(target));
}

function getParentNode(node) {
  return node?.parentElement ?? node?.parent ?? null;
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
  let destroyed = false;

  function isContainedInOverlay(entry, target) {
    if (!target) return false;
    if (containsTarget(entry.element, target)) return true;
    for (const trigger of entry.triggers) {
      if (containsTarget(trigger, target)) return true;
    }
    return false;
  }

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
    if (reason === 'programmatic' && restoreFocus !== false) {
      restoreFocusBeforeHide(entry.element, {
        doc,
        candidates: [opener, entry.trigger, entry.fallbackTrigger],
        fallback: focusWorld,
        excludeSummary: entry.isDetails,
      });
    }
    if (entry.isDetails) {
      entry.element.open = false;
      entry.onClose?.({ reason });
    } else {
      entry.close?.({ reason, restoreFocus: false });
      entry.onClose?.({ reason });
    }
    if (reason === 'pointer') {
      releaseLook();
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
      closeOnFocusOut: config.closeOnFocusOut ?? Boolean(config.isDetails),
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

    if (
      entry.closeOnFocusOut &&
      entry.element &&
      typeof entry.element.addEventListener === 'function'
    ) {
      let pointerReleasePending = false;
      let pointerReleaseTimer = null;
      const isPointerWorldRelease = (target) =>
        pointerReleasePending && Boolean(canvas) && target === canvas;
      const handleClickCapture = (event) => {
        if (destroyed || !isOverlayOpen(entry) || !event || !(event.detail > 0)) return;
        pointerReleasePending = true;
        if (pointerReleaseTimer !== null) clearTimeout(pointerReleaseTimer);
        pointerReleaseTimer = setTimeout(() => {
          pointerReleasePending = false;
          pointerReleaseTimer = null;
        }, 0);
      };
      const handleFocusOut = (event) => {
        if (destroyed || !isOverlayOpen(entry)) return;
        const nextTarget = event?.relatedTarget ?? null;
        if (nextTarget) {
          if (isContainedInOverlay(entry, nextTarget)) return;
          if (isPointerWorldRelease(nextTarget)) return;
          close(id, { reason: 'focusout', restoreFocus: false });
          return;
        }
        queueMicrotask(() => {
          if (destroyed || !isOverlayOpen(entry)) return;
          const activeTarget = doc?.activeElement ?? null;
          if (isContainedInOverlay(entry, activeTarget)) return;
          if (isPointerWorldRelease(activeTarget)) return;
          close(id, { reason: 'focusout', restoreFocus: false });
        });
      };
      entry.element.addEventListener('click', handleClickCapture, true);
      entry.element.addEventListener('focusout', handleFocusOut);
      cleanupFns.push(() => {
        entry.element.removeEventListener('click', handleClickCapture, true);
        entry.element.removeEventListener('focusout', handleFocusOut);
        if (pointerReleaseTimer !== null) clearTimeout(pointerReleaseTimer);
      });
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
    destroyed = true;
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
 * Synchronizes navigation pad zoom button disabled states and transfers keyboard
 * focus before disabling the currently active zoom button at zoom bounds.
 */
export function syncNavZoomButtons({
  navZoomIn,
  navZoomOut,
  fallbackTarget = null,
  atMinZoom = false,
  atMaxZoom = false,
  doc = typeof document !== 'undefined' ? document : null,
}) {
  if (navZoomIn && !atMinZoom) {
    navZoomIn.disabled = false;
  }
  if (navZoomOut && !atMaxZoom) {
    navZoomOut.disabled = false;
  }
  if (navZoomIn && atMinZoom) {
    if (doc?.activeElement === navZoomIn) {
      const target = navZoomOut && !atMaxZoom ? navZoomOut : fallbackTarget;
      target?.focus({ preventScroll: true });
    }
    navZoomIn.disabled = true;
  }
  if (navZoomOut && atMaxZoom) {
    if (doc?.activeElement === navZoomOut) {
      const target = navZoomIn && !atMinZoom ? navZoomIn : fallbackTarget;
      target?.focus({ preventScroll: true });
    }
    navZoomOut.disabled = true;
  }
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
  onZoomCamera = () => {},
  onZoomPhoto = null,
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
      if (!canUseCharacterShortcuts(event)) return false;
      event.preventDefault();
      sendEmote(emoteKeys[event.code]);
      return true;
    }

    if (raiseHandKey && event.code === raiseHandKey) {
      if (event.repeat || !canUseCharacterShortcuts(event)) return false;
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

    const isZoomIn =
      event.key === '+' ||
      event.code === 'Equal' ||
      (!event.shiftKey && (event.code === 'NumpadAdd' || event.key === '='));
    const isZoomOut =
      !event.shiftKey &&
      (event.code === 'Minus' || event.code === 'NumpadSubtract' || event.key === '-');
    if (isZoomIn || isZoomOut) {
      if (hasShortcutModifier(event) || overlayManager.hasOpenOverlay() || isHudFocused()) {
        return false;
      }
      if (isPhotoMode()) {
        if (typeof onZoomPhoto !== 'function') {
          return false;
        }
        event.preventDefault();
        onZoomPhoto(isZoomIn ? 1 : -1);
        return true;
      }
      event.preventDefault();
      onZoomCamera(isZoomIn ? -1 : 1);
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

export { createMicLevelRenderer, syncToggleButton } from './audio-check-ui.js';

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
  doc = typeof document !== 'undefined' ? document : null,
  onRestoreFocus = null,
  fallbackTargets = [],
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
      hideNow();
    }, autoDismissMs);
  }

  function hideNow() {
    cancelTimer();
    if (element && !element.hidden) {
      restoreFocusBeforeHide(element, {
        doc,
        candidates: fallbackTargets,
        fallback: onRestoreFocus,
      });
    }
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
 * Coalesces rapid join and leave presence events into a brief batch window,
 * cancels out visitors who both join and leave (or leave and rejoin) inside
 * the same window, and rate-limits alert chimes via a cooldown.
 */
export function createPresenceAlertQueue({
  batchWindowMs = 1200,
  chimeCooldownMs = 3000,
  onFlush = null,
  now = () => Date.now(),
  setTimer = setTimeout,
  clearTimer = clearTimeout,
} = {}) {
  const pendingJoins = new Map();
  const pendingLeaves = new Map();
  let timer = null;
  let lastChimeAt = -Infinity;

  function cancelTimer() {
    if (timer !== null) {
      clearTimer(timer);
      timer = null;
    }
  }

  function flush() {
    cancelTimer();
    if (pendingJoins.size === 0 && pendingLeaves.size === 0) return null;
    const joined = Array.from(pendingJoins, ([id, name]) => ({ id, name }));
    const left = Array.from(pendingLeaves, ([id, name]) => ({ id, name }));
    pendingJoins.clear();
    pendingLeaves.clear();

    const currentTime = now();
    const shouldChime = currentTime - lastChimeAt >= chimeCooldownMs;
    if (shouldChime) {
      lastChimeAt = currentTime;
    }
    const chimeKind = joined.length > 0 ? 'join' : 'leave';
    const batch = { joined, left, chimeKind, shouldChime };
    onFlush?.(batch);
    return batch;
  }

  function enqueue(kind, visitor) {
    if (kind !== 'join' && kind !== 'leave') return false;
    const id = typeof visitor?.id === 'string' ? visitor.id.trim() : '';
    const name = typeof visitor?.name === 'string' ? visitor.name.trim() : '';
    if (!id || !name) return false;

    if (kind === 'join') {
      if (pendingLeaves.has(id)) {
        pendingLeaves.delete(id);
      } else {
        pendingJoins.set(id, name);
      }
    } else if (pendingJoins.has(id)) {
      pendingJoins.delete(id);
    } else {
      pendingLeaves.set(id, name);
    }

    if (pendingJoins.size === 0 && pendingLeaves.size === 0) {
      cancelTimer();
      return true;
    }

    if (timer === null) {
      timer = setTimer(() => {
        timer = null;
        flush();
      }, batchWindowMs);
    }
    return true;
  }

  function reset() {
    cancelTimer();
    pendingJoins.clear();
    pendingLeaves.clear();
    lastChimeAt = -Infinity;
  }

  return {
    enqueue,
    flush,
    reset,
    hasPending() {
      return pendingJoins.size > 0 || pendingLeaves.size > 0;
    },
  };
}
