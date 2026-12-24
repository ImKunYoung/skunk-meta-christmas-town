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
