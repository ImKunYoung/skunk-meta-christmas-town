const FOCUSABLE_SELECTOR = [
  'a[href]:not([tabindex="-1"])',
  'button:not([disabled]):not([tabindex="-1"])',
  'input:not([disabled]):not([type="hidden"]):not([tabindex="-1"])',
  'select:not([disabled]):not([tabindex="-1"])',
  'textarea:not([disabled]):not([tabindex="-1"])',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

function getParentNode(node) {
  return node?.parentElement ?? node?.parent ?? null;
}

function isDirectDetailsSummary(details, target) {
  if (!details || !target) return false;
  let node = target;
  while (node && node !== details) {
    const parent = getParentNode(node);
    if (parent === details && String(node.tagName ?? '').toUpperCase() === 'SUMMARY') {
      return true;
    }
    node = parent;
  }
  return false;
}

function isTargetOrDescendant(target, node) {
  if (!target || !node) return false;
  return node === target || (typeof target.contains === 'function' && target.contains(node));
}

function isHiddenByContainer(container, target, excludeSummary) {
  if (!isTargetOrDescendant(container, target)) return false;
  if (excludeSummary && isDirectDetailsSummary(container, target)) return false;
  return true;
}

export function isFocusableElement(
  target,
  doc = typeof document !== 'undefined' ? document : null,
) {
  if (!target || typeof target.focus !== 'function') return false;
  if (target.disabled || target.hidden || target.inert) return false;
  if (target.isConnected === false) return false;
  if (doc && typeof doc.contains === 'function' && !doc.contains(target)) return false;

  const view = doc?.defaultView ?? (typeof window !== 'undefined' ? window : null);
  const getStyle =
    typeof view?.getComputedStyle === 'function' ? (node) => view.getComputedStyle(node) : null;

  let child = target;
  let node = target;
  while (node) {
    if (node !== target && (node.hidden || node.inert)) return false;
    if (
      node !== target &&
      String(node.tagName ?? '').toUpperCase() === 'DETAILS' &&
      !node.open &&
      String(child.tagName ?? '').toUpperCase() !== 'SUMMARY'
    ) {
      return false;
    }
    if (getStyle && (node.nodeType === undefined || node.nodeType === 1)) {
      const style = getStyle(node);
      if (style && (style.display === 'none' || style.visibility === 'hidden')) {
        return false;
      }
    }
    child = node;
    node = getParentNode(node);
  }
  return true;
}

export function focusElement(
  target,
  { doc = typeof document !== 'undefined' ? document : null, preventScroll = true } = {},
) {
  const targetDoc =
    doc ?? target?.ownerDocument ?? (typeof document !== 'undefined' ? document : null);
  if (!isFocusableElement(target, targetDoc)) return false;
  target.focus({ preventScroll });
  return true;
}

export function restoreFocusBeforeHide(
  container,
  {
    doc = typeof document !== 'undefined' ? document : null,
    candidates = [],
    fallback = null,
    excludeSummary = String(container?.tagName ?? '').toUpperCase() === 'DETAILS',
  } = {},
) {
  if (!container) return false;
  const targetDoc =
    doc ?? container.ownerDocument ?? (typeof document !== 'undefined' ? document : null);
  const active = targetDoc?.activeElement ?? null;
  if (!isHiddenByContainer(container, active, excludeSummary)) {
    return false;
  }

  for (const candidate of candidates) {
    if (!candidate) continue;
    if (isHiddenByContainer(container, candidate, excludeSummary)) continue;
    if (isFocusableElement(candidate, targetDoc)) {
      candidate.focus({ preventScroll: true });
      return true;
    }
  }

  if (typeof fallback === 'function') {
    fallback();
    return true;
  }
  return false;
}

export function restoreFocusBeforeDisable(
  control,
  {
    doc = typeof document !== 'undefined' ? document : null,
    candidates = [],
    fallback = null,
  } = {},
) {
  return restoreFocusBeforeHide(control, {
    doc,
    candidates,
    fallback,
    excludeSummary: false,
  });
}

export function preserveFocusAcrossUpdate(
  container,
  update,
  {
    doc = typeof document !== 'undefined' ? document : null,
    capture = null,
    resolveTarget = null,
    candidates = [],
    fallback = null,
  } = {},
) {
  const targetDoc =
    doc ?? container?.ownerDocument ?? (typeof document !== 'undefined' ? document : null);
  const active = targetDoc?.activeElement ?? null;
  const hadFocus = Boolean(container && active && isTargetOrDescendant(container, active));
  const captured = hadFocus && typeof capture === 'function' ? capture(active) : undefined;

  const result = typeof update === 'function' ? update() : undefined;

  if (!hadFocus) return result;

  const targets = [];
  if (typeof resolveTarget === 'function') {
    const resolved = resolveTarget(captured, active);
    if (Array.isArray(resolved)) {
      targets.push(...resolved);
    } else if (resolved) {
      targets.push(resolved);
    }
  }

  const rawCandidates =
    typeof candidates === 'function' ? candidates(captured, active) : candidates;
  if (Array.isArray(rawCandidates)) {
    targets.push(...rawCandidates);
  }

  for (const target of targets) {
    if (target && isFocusableElement(target, targetDoc)) {
      target.focus({ preventScroll: true });
      return result;
    }
  }

  if (typeof fallback === 'function') {
    fallback(captured, active);
  }
  return result;
}

export function setElementHidden(container, hidden, options) {
  if (!container) return false;
  const nextHidden = Boolean(hidden);
  const restored =
    nextHidden && !container.hidden ? restoreFocusBeforeHide(container, options) : false;
  container.hidden = nextHidden;
  return restored;
}

export function setElementDisabled(control, disabled, options) {
  if (!control) return false;
  const nextDisabled = Boolean(disabled);
  const restored =
    nextDisabled && !control.disabled ? restoreFocusBeforeDisable(control, options) : false;
  control.disabled = nextDisabled;
  return restored;
}

export function getFocusableWithin(container) {
  if (!container) return [];
  return Array.from(container.querySelectorAll(FOCUSABLE_SELECTOR)).filter((el) => {
    if (el.hasAttribute('disabled')) return false;
    const tabIndexAttr = el.getAttribute?.('tabindex');
    if (tabIndexAttr !== null && tabIndexAttr !== undefined) {
      const parsed = Number.parseInt(tabIndexAttr, 10);
      if (!Number.isNaN(parsed) && parsed < 0) return false;
    }
    if (typeof el.tabIndex === 'number' && el.tabIndex < 0) return false;
    if (el.closest('[hidden], [inert], [aria-hidden="true"]')) return false;
    const style = window.getComputedStyle?.(el);
    if (style && (style.display === 'none' || style.visibility === 'hidden')) return false;
    const rect = el.getBoundingClientRect?.();
    if (rect && rect.width === 0 && rect.height === 0) return false;
    return true;
  });
}

export function wireFocusTrap(container, { isOpen, target = document } = {}) {
  if (!container || !target?.addEventListener) return () => {};

  const onKeyDown = (event) => {
    const open = typeof isOpen === 'function' ? isOpen() : !container.hidden;
    if (!open || event.key !== 'Tab') return;
    const focusables = getFocusableWithin(container);
    if (focusables.length === 0) {
      event.preventDefault();
      return;
    }
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    const active =
      'activeElement' in target
        ? target.activeElement
        : (container.ownerDocument?.activeElement ??
          (typeof document !== 'undefined' ? document.activeElement : null));
    if (event.shiftKey) {
      if (active === first || !container.contains(active)) {
        event.preventDefault();
        last.focus({ preventScroll: true });
      }
    } else if (active === last || !container.contains(active)) {
      event.preventDefault();
      first.focus({ preventScroll: true });
    }
  };

  target.addEventListener('keydown', onKeyDown);
  return () => {
    target.removeEventListener?.('keydown', onKeyDown);
  };
}

export function reconcileChildren(
  parent,
  desiredNodes,
  doc = typeof document !== 'undefined' ? document : null,
) {
  if (!parent.childNodes || typeof parent.insertBefore !== 'function') {
    parent.replaceChildren?.(...desiredNodes);
    return;
  }
  const desiredSet = new Set(desiredNodes);
  for (const child of Array.from(parent.childNodes)) {
    if (!desiredSet.has(child)) {
      if (typeof child.remove === 'function') child.remove();
      else parent.removeChild(child);
    }
  }
  for (let i = 0; i < desiredNodes.length; i++) {
    const node = desiredNodes[i];
    const current = parent.childNodes[i] ?? null;
    if (current === node) continue;
    const active = doc?.activeElement ?? null;
    const nodeHadFocus =
      Boolean(active) &&
      (active === node || (typeof node.contains === 'function' && node.contains(active)));
    parent.insertBefore(node, current);
    if (nodeHadFocus && doc?.activeElement !== active && typeof active.focus === 'function') {
      active.focus({ preventScroll: true });
    }
  }
}

export function findAdjacentEntry(previousKeys, focusedKey, nextMap) {
  const idx = previousKeys.indexOf(focusedKey);
  if (idx === -1) return null;
  for (let i = idx + 1; i < previousKeys.length; i++) {
    const entry = nextMap.get(previousKeys[i]);
    if (entry) return entry;
  }
  for (let i = idx - 1; i >= 0; i--) {
    const entry = nextMap.get(previousKeys[i]);
    if (entry) return entry;
  }
  return null;
}

export function isLiveRegionElement(el) {
  if (!el) return false;
  const ariaLive = el.getAttribute?.('aria-live');
  if (ariaLive && ariaLive !== 'off') return true;
  const role = el.getAttribute?.('role');
  return role === 'status' || role === 'alert';
}

export function createBackgroundInertController(
  overlay,
  { levels = 2, exclude = null, initialTargets = [] } = {},
) {
  let inertElements = Array.isArray(initialTargets) ? initialTargets.filter(Boolean) : [];

  function shouldExclude(el) {
    if (!el || el.inert || isLiveRegionElement(el)) return true;
    if (typeof exclude === 'function') return Boolean(exclude(el));
    if (Array.isArray(exclude)) return exclude.includes(el);
    return false;
  }

  function setActive(active) {
    if (active) {
      if (!overlay || inertElements.length > 0) return;
      const targets = [];
      let current = overlay;
      for (let depth = 0; depth < levels; depth++) {
        const parent = getParentNode(current);
        if (!parent?.children) break;
        for (const sibling of parent.children) {
          if (sibling !== current && !shouldExclude(sibling)) {
            targets.push(sibling);
          }
        }
        current = parent;
      }
      for (const el of targets) {
        el.inert = true;
      }
      inertElements = targets;
      return;
    }
    for (const el of inertElements) {
      el.inert = false;
    }
    inertElements = [];
  }

  return {
    setActive,
    isActive: () => inertElements.length > 0,
  };
}

export function createModalDialogShell({
  modal = null,
  backdrop = null,
  closeBtn = null,
  initialFocusEl = null,
  isOpen,
  onClose = null,
  wireFocusTrap: registerFocusTrap = null,
  inertLevels = 2,
} = {}) {
  closeBtn?.addEventListener?.('click', (event) => {
    const reason = event?.detail > 0 ? 'pointer' : 'keyboard';
    onClose?.(reason);
  });
  backdrop?.addEventListener?.('click', () => {
    onClose?.('pointer');
  });

  registerFocusTrap?.(modal, { isOpen });
  const backgroundInert = createBackgroundInertController(modal, { levels: inertLevels });

  return {
    open() {
      if (modal) {
        modal.hidden = false;
      }
      backgroundInert.setActive(true);
      (initialFocusEl ?? closeBtn)?.focus?.({ preventScroll: true });
    },
    close() {
      backgroundInert.setActive(false);
      if (modal) {
        modal.hidden = true;
      }
    },
  };
}

export function resolveTablistNavigationIndex(event, currentIndex, count) {
  if (
    !event ||
    event.altKey ||
    event.ctrlKey ||
    event.metaKey ||
    count <= 0 ||
    currentIndex < 0 ||
    currentIndex >= count
  ) {
    return -1;
  }
  switch (event.key) {
    case 'ArrowRight':
      return (currentIndex + 1) % count;
    case 'ArrowLeft':
      return (currentIndex - 1 + count) % count;
    case 'Home':
      return 0;
    case 'End':
      return count - 1;
    default:
      return -1;
  }
}

export function syncTabElementState(
  button,
  selected,
  { panel = null, toggleActiveClass = true } = {},
) {
  if (!button) return;
  if (toggleActiveClass) {
    button.classList?.toggle('is-active', selected);
  }
  button.setAttribute?.('aria-selected', String(selected));
  button.setAttribute?.('tabindex', selected ? '0' : '-1');
  button.tabIndex = selected ? 0 : -1;
  if (panel) {
    panel.hidden = !selected;
  }
}

export function createTablistController({
  tabs = [],
  initialTab = null,
  fallbackTab = null,
  onSelect = null,
  stopPropagation = false,
  requirePanel = false,
} = {}) {
  const entries = tabs.filter(
    (entry) => entry?.id && entry?.button && (!requirePanel || entry?.panel),
  );
  const cleanupFns = [];
  let activeId =
    entries.find((entry) => entry.id === initialTab)?.id ??
    entries.find((entry) => entry.id === fallbackTab)?.id ??
    entries[0]?.id ??
    fallbackTab ??
    null;

  function applyState(nextId, { focus = false, notify = true, viaKeyboard = false } = {}) {
    if (!entries.some((entry) => entry.id === nextId)) return activeId;
    const previousTab = activeId;
    activeId = nextId;
    for (const entry of entries) {
      const selected = entry.id === activeId;
      syncTabElementState(entry.button, selected, { panel: entry.panel ?? null });
      if (selected && focus) {
        entry.button.focus?.({ preventScroll: true });
      }
    }
    if (notify) {
      onSelect?.(activeId, { previousTab, viaKeyboard });
    }
    return activeId;
  }

  for (let index = 0; index < entries.length; index += 1) {
    const entry = entries[index];
    const onClick = (event) => {
      applyState(entry.id, { focus: false, notify: true, viaKeyboard: event?.detail === 0 });
    };
    const onKeyDown = (event) => {
      const targetIndex = resolveTablistNavigationIndex(event, index, entries.length);
      if (targetIndex === -1) return;
      event.preventDefault?.();
      if (stopPropagation) {
        event.stopPropagation?.();
      }
      applyState(entries[targetIndex].id, { focus: true, notify: true, viaKeyboard: true });
    };
    entry.button.addEventListener?.('click', onClick);
    entry.button.addEventListener?.('keydown', onKeyDown);
    cleanupFns.push(() => {
      entry.button.removeEventListener?.('click', onClick);
      entry.button.removeEventListener?.('keydown', onKeyDown);
    });
  }

  if (activeId !== null) {
    applyState(activeId, { focus: false, notify: false });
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

export function createHoverFocusAutoDismiss({
  element = null,
  doc = typeof document !== 'undefined' ? document : null,
  fallbackTargets = [],
  onRestoreFocus = null,
  canSchedule = () => true,
  getDelayMs = () => 0,
  onAutoDismiss = null,
  setTimer = setTimeout,
  clearTimer = clearTimeout,
} = {}) {
  let hovered = false;
  let focused = false;
  let timer = null;

  function cancelTimer() {
    if (timer !== null) {
      clearTimer(timer);
      timer = null;
    }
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
    if (element) {
      element.hidden = true;
    }
  }

  function schedule() {
    cancelTimer();
    if (!element || element.hidden || hovered || focused) return;
    const allowed = typeof canSchedule === 'function' ? canSchedule() : Boolean(canSchedule);
    if (!allowed) return;
    const delay = typeof getDelayMs === 'function' ? getDelayMs() : getDelayMs;
    if (!(delay > 0)) return;
    timer = setTimer(() => {
      timer = null;
      if (hovered || focused) return;
      onAutoDismiss?.();
      hideNow();
    }, delay);
  }

  function resetInteraction() {
    hovered = false;
    focused = false;
  }

  const onMouseEnter = () => {
    hovered = true;
    cancelTimer();
  };
  const onMouseLeave = () => {
    hovered = false;
    schedule();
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
    schedule();
  };

  element?.addEventListener?.('mouseenter', onMouseEnter);
  element?.addEventListener?.('mouseleave', onMouseLeave);
  element?.addEventListener?.('focusin', onFocusIn);
  element?.addEventListener?.('focusout', onFocusOut);

  function destroy() {
    cancelTimer();
    element?.removeEventListener?.('mouseenter', onMouseEnter);
    element?.removeEventListener?.('mouseleave', onMouseLeave);
    element?.removeEventListener?.('focusin', onFocusIn);
    element?.removeEventListener?.('focusout', onFocusOut);
  }

  return {
    cancelTimer,
    hideNow,
    schedule,
    resetInteraction,
    destroy,
  };
}
