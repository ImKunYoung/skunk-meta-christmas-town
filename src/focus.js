const FOCUSABLE_SELECTOR = [
  'a[href]:not([tabindex="-1"])',
  'button:not([disabled]):not([tabindex="-1"])',
  'input:not([disabled]):not([type="hidden"]):not([tabindex="-1"])',
  'select:not([disabled]):not([tabindex="-1"])',
  'textarea:not([disabled]):not([tabindex="-1"])',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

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
