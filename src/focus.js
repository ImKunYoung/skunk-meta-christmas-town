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

function isHiddenByContainer(container, target, excludeSummary) {
  if (!container || !target) return false;
  const inside =
    target === container ||
    (typeof container.contains === 'function' && container.contains(target));
  if (!inside) return false;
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
    getTargets: () => inertElements.slice(),
  };
}
