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
  if (!container || typeof container.querySelectorAll !== 'function') return [];
  return Array.from(container.querySelectorAll(FOCUSABLE_SELECTOR)).filter((el) => {
    if (el.disabled || el.hasAttribute?.('disabled')) return false;
    const tabIndexAttr = el.getAttribute?.('tabindex');
    if (tabIndexAttr !== null && tabIndexAttr !== undefined) {
      const parsed = Number.parseInt(tabIndexAttr, 10);
      if (!Number.isNaN(parsed) && parsed < 0) return false;
    }
    if (typeof el.tabIndex === 'number' && el.tabIndex < 0) return false;
    if (el.closest?.('[hidden], [inert], [aria-hidden="true"]')) return false;
    const view = el.ownerDocument?.defaultView ?? (typeof window !== 'undefined' ? window : null);
    const style = view?.getComputedStyle?.(el);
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
        if (String(parent.tagName ?? '').toUpperCase() === 'HTML') break;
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

export function createFullscreenFocusController({
  getStage = null,
  getToolbar = null,
  getInitialFocusCandidates = null,
  getDocument = null,
  inertLevels = 8,
  excludeInert = null,
} = {}) {
  let active = false;
  let activeStage = null;
  let backgroundInert = null;
  let cleanupFocusTrap = null;

  function resolveStage() {
    return typeof getStage === 'function' ? getStage() : getStage;
  }

  function resolveToolbar() {
    return typeof getToolbar === 'function' ? getToolbar() : getToolbar;
  }

  function resolveDoc(stage) {
    const provided = typeof getDocument === 'function' ? getDocument() : getDocument;
    return provided ?? stage?.ownerDocument ?? (typeof document !== 'undefined' ? document : null);
  }

  function focusInitialControl(stage, doc) {
    const toolbar = resolveToolbar();
    if (toolbar) {
      for (const el of getFocusableWithin(toolbar)) {
        if (focusElement(el, { doc })) return true;
      }
    }
    const rawCandidates =
      typeof getInitialFocusCandidates === 'function'
        ? getInitialFocusCandidates()
        : getInitialFocusCandidates;
    if (Array.isArray(rawCandidates)) {
      for (const candidate of rawCandidates) {
        if (focusElement(candidate, { doc })) return true;
      }
    }
    if (stage) {
      for (const el of getFocusableWithin(stage)) {
        if (focusElement(el, { doc })) return true;
      }
    }
    return false;
  }

  function exit() {
    if (!active && !backgroundInert && !cleanupFocusTrap) return false;
    active = false;
    activeStage = null;
    const cleanup = cleanupFocusTrap;
    cleanupFocusTrap = null;
    cleanup?.();
    const inertCtrl = backgroundInert;
    backgroundInert = null;
    inertCtrl?.setActive(false);
    return true;
  }

  function enter() {
    const stage = resolveStage();
    if (!stage) return false;
    if (active && activeStage !== stage) {
      exit();
    }
    const doc = resolveDoc(stage);
    if (!active) {
      backgroundInert = createBackgroundInertController(stage, {
        levels: inertLevels,
        exclude: excludeInert,
      });
      backgroundInert.setActive(true);
      active = true;
      activeStage = stage;
      cleanupFocusTrap = wireFocusTrap(stage, {
        isOpen: () => active && activeStage === stage,
        target: doc ?? stage,
      });
    }
    return focusInitialControl(stage, doc);
  }

  return {
    enter,
    exit,
    isActive: () => active,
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
  const isSelected = Boolean(selected);
  if (toggleActiveClass) {
    button.classList?.toggle('is-active', isSelected);
  }
  const selectedAttr = String(isSelected);
  if (button.getAttribute?.('aria-selected') !== selectedAttr) {
    button.setAttribute?.('aria-selected', selectedAttr);
  }
  const nextTabIndex = isSelected ? 0 : -1;
  const nextTabIndexAttr = String(nextTabIndex);
  if (button.getAttribute?.('tabindex') !== nextTabIndexAttr) {
    button.setAttribute?.('tabindex', nextTabIndexAttr);
  }
  if (button.tabIndex !== nextTabIndex) {
    button.tabIndex = nextTabIndex;
  }
  if (panel && panel.hidden !== !isSelected) {
    panel.hidden = !isSelected;
  }
}

export function createDynamicTablistController({
  tablist = null,
  controlsId = null,
  className = '',
  datasetKey = null,
  onSelect = null,
  onCreateButton = null,
  onUpdateButton = null,
  getFallbackTargets = null,
  onFallback = null,
  stopPropagation = true,
  toggleActiveClass = false,
} = {}) {
  let currentTablist = tablist;
  const entries = new Map();
  let currentOrder = [];

  function resolveTargetDoc(doc) {
    return (
      doc ?? currentTablist?.ownerDocument ?? (typeof document !== 'undefined' ? document : null)
    );
  }

  function findFocusedId(activeEl) {
    if (!activeEl) return null;
    for (const [id, entry] of entries) {
      if (isTargetOrDescendant(entry.button, activeEl)) {
        return id;
      }
    }
    return null;
  }

  function contains(target) {
    if (!target) return false;
    if (isTargetOrDescendant(currentTablist, target)) return true;
    return findFocusedId(target) !== null;
  }

  function sync(
    items = [],
    {
      doc = null,
      suppressFocusRestore = false,
      fallbackTargets = null,
      onFallback: fallbackOverride = null,
    } = {},
  ) {
    if (!currentTablist) return false;
    const targetDoc = resolveTargetDoc(doc);
    if (!targetDoc || typeof targetDoc.createElement !== 'function') return false;

    const prevOrder = currentOrder;
    const safeItems = Array.isArray(items) ? items : [];

    const applyUpdate = () => {
      const desiredNodes = [];
      const nextIds = new Set();
      const nextOrder = [];
      let hasSelected = false;

      for (let index = 0; index < safeItems.length; index += 1) {
        const item = safeItems[index];
        const id = item?.id;
        if (!id) continue;
        nextIds.add(id);
        nextOrder.push(id);
        const isSelected = Boolean(item.selected);
        if (isSelected) hasSelected = true;

        let entry = entries.get(id);
        if (!entry) {
          const button = targetDoc.createElement('button');
          button.type = 'button';
          if (className) button.className = className;
          button.setAttribute?.('role', 'tab');
          if (controlsId) button.setAttribute?.('aria-controls', controlsId);
          entry = { id, button, item };
          button.addEventListener?.('click', (event) => {
            onSelect?.(entry.id, { viaKeyboard: event?.detail === 0, event, item: entry.item });
          });
          button.addEventListener?.('keydown', (event) => {
            const currentIndex = currentOrder.indexOf(entry.id);
            const targetIndex = resolveTablistNavigationIndex(
              event,
              currentIndex,
              currentOrder.length,
            );
            if (targetIndex === -1) return;
            event.preventDefault?.();
            if (stopPropagation) {
              event.stopPropagation?.();
            }
            const targetId = currentOrder[targetIndex];
            const targetEntry = entries.get(targetId);
            if (!targetEntry) return;
            targetEntry.button.focus?.({ preventScroll: true });
            onSelect?.(targetId, { viaKeyboard: true, event, item: targetEntry.item });
          });
          onCreateButton?.(button, entry);
          entries.set(id, entry);
        }

        entry.item = item;
        const { button } = entry;
        if (controlsId && button.getAttribute?.('aria-controls') !== controlsId) {
          button.setAttribute?.('aria-controls', controlsId);
        }
        if (datasetKey && button.dataset && button.dataset[datasetKey] !== id) {
          button.dataset[datasetKey] = id;
        }
        if (typeof item.label === 'string' && button.textContent !== item.label) {
          button.textContent = item.label;
        }
        syncTabElementState(button, isSelected, { toggleActiveClass });
        onUpdateButton?.(button, item, entry);
        desiredNodes.push(button);
      }

      if (!hasSelected && desiredNodes.length > 0) {
        const firstTab = desiredNodes[0];
        if (firstTab.getAttribute?.('tabindex') !== '0') {
          firstTab.setAttribute?.('tabindex', '0');
        }
        if (firstTab.tabIndex !== 0) {
          firstTab.tabIndex = 0;
        }
      }

      reconcileChildren(currentTablist, desiredNodes, targetDoc);
      for (const [id] of entries) {
        if (!nextIds.has(id)) entries.delete(id);
      }
      currentOrder = nextOrder;
    };

    if (suppressFocusRestore) {
      applyUpdate();
      return true;
    }

    preserveFocusAcrossUpdate(currentTablist, applyUpdate, {
      doc: targetDoc,
      capture: (activeEl) => findFocusedId(activeEl),
      resolveTarget: (focusedId) => {
        if (!focusedId) return null;
        const surviving = entries.get(focusedId);
        if (surviving) return surviving.button;
        const adjacent =
          findAdjacentEntry(prevOrder, focusedId, entries) ?? entries.values().next().value ?? null;
        return adjacent?.button ?? null;
      },
      candidates: () => fallbackTargets ?? getFallbackTargets?.() ?? [],
      fallback: fallbackOverride ?? onFallback,
    });
    return true;
  }

  function clear({
    doc = null,
    restoreFocus = false,
    fallbackTargets = null,
    onFallback: fallbackOverride = null,
  } = {}) {
    const targetDoc = resolveTargetDoc(doc);
    const performClear = () => {
      entries.clear();
      currentOrder = [];
      if (!currentTablist) return;
      if (currentTablist.childNodes && typeof currentTablist.insertBefore === 'function') {
        reconcileChildren(currentTablist, [], targetDoc);
      } else if (typeof currentTablist.replaceChildren === 'function') {
        currentTablist.replaceChildren();
      } else {
        currentTablist.textContent = '';
      }
    };

    if (restoreFocus && currentTablist) {
      preserveFocusAcrossUpdate(currentTablist, performClear, {
        doc: targetDoc,
        candidates: () => fallbackTargets ?? getFallbackTargets?.() ?? [],
        fallback: fallbackOverride ?? onFallback,
      });
      return;
    }
    performClear();
  }

  return {
    sync,
    clear,
    contains,
    setTablist(nextTablist) {
      if (nextTablist !== currentTablist) {
        entries.clear();
        currentOrder = [];
        currentTablist = nextTablist ?? null;
      }
    },
    getTablist() {
      return currentTablist;
    },
    getButton(id) {
      return entries.get(id)?.button ?? null;
    },
    getFirstButton() {
      return entries.values().next().value?.button ?? null;
    },
    findAdjacentButton(previousOrder, id) {
      return findAdjacentEntry(previousOrder, id, entries)?.button ?? null;
    },
    getOrder() {
      return [...currentOrder];
    },
    has(id) {
      return entries.has(id);
    },
  };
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
