import { setNameplateInsets } from './nameplate.js';

function sanitizeInset(value) {
  return Number.isFinite(value) && value > 0 ? value : 0;
}

export function observeNameplateViewport({
  win = typeof window !== 'undefined' ? window : null,
  doc = typeof document !== 'undefined' ? document : null,
  topBar = null,
  hud = null,
  ResizeObserverCtor = typeof ResizeObserver === 'function' ? ResizeObserver : null,
} = {}) {
  const getComputed =
    typeof win?.getComputedStyle === 'function'
      ? win.getComputedStyle.bind(win)
      : typeof getComputedStyle === 'function'
        ? getComputedStyle
        : null;

  function refresh() {
    let safeTop = 0;
    let safeRight = 0;
    let safeBottom = 0;
    let safeLeft = 0;
    const rootEl = doc?.documentElement ?? null;
    if (getComputed && rootEl) {
      const cs = getComputed(rootEl);
      if (cs && typeof cs.getPropertyValue === 'function') {
        safeTop = sanitizeInset(Number.parseFloat(cs.getPropertyValue('--safe-inset-top')));
        safeRight = sanitizeInset(Number.parseFloat(cs.getPropertyValue('--safe-inset-right')));
        safeBottom = sanitizeInset(Number.parseFloat(cs.getPropertyValue('--safe-inset-bottom')));
        safeLeft = sanitizeInset(Number.parseFloat(cs.getPropertyValue('--safe-inset-left')));
      }
    }

    let topBarBottom = 0;
    const barEl = topBar ?? hud?.querySelector?.('.top-bar') ?? null;
    if (barEl && typeof barEl.getBoundingClientRect === 'function') {
      const rect = barEl.getBoundingClientRect();
      if (rect && rect.height > 0 && rect.bottom > 0) {
        topBarBottom = rect.bottom;
      }
    }

    setNameplateInsets({
      top: Math.max(safeTop, topBarBottom),
      right: safeRight,
      bottom: safeBottom,
      left: safeLeft,
    });
  }

  refresh();

  win?.addEventListener?.('resize', refresh);

  let resizeObserver = null;
  if (typeof ResizeObserverCtor === 'function') {
    resizeObserver = new ResizeObserverCtor(refresh);
    const barEl = topBar ?? hud?.querySelector?.('.top-bar') ?? null;
    if (barEl) resizeObserver.observe(barEl);
    if (hud && hud !== barEl) resizeObserver.observe(hud);
  }

  return function dispose() {
    win?.removeEventListener?.('resize', refresh);
    resizeObserver?.disconnect?.();
    resizeObserver = null;
  };
}
