import { syncAriaDescribedByToken } from './field-error.js';

export function setInlineStatusState({
  statusEl,
  controls = null,
  message = '',
  state = null,
  announcer = null,
  politeness = 'polite',
  dedupeKey = statusEl?.id ?? null,
  throttleMs = 0,
  forceRepeat = false,
  announce = true,
  announcement = null,
  resetOnClear = true,
  toggleHidden = true,
} = {}) {
  const controlList = Array.isArray(controls)
    ? controls.filter(Boolean)
    : controls
      ? [controls]
      : [];
  const text = String(message ?? '').trim();
  const statusId = statusEl?.id ?? null;

  if (text) {
    if (statusEl) {
      if (statusEl.textContent !== text) {
        statusEl.textContent = text;
      }
      if (toggleHidden) {
        statusEl.hidden = false;
      }
      if (statusEl.dataset) {
        if (state) {
          statusEl.dataset.state = state;
        } else if (state === '') {
          delete statusEl.dataset.state;
        }
      }
    }
    if (statusId) {
      for (const control of controlList) {
        syncAriaDescribedByToken(control, statusId, true);
      }
    }
    if (announce && announcer) {
      const spoken = String(announcement ?? text).trim();
      if (spoken) {
        const options = { dedupeKey };
        if (throttleMs > 0) options.throttleMs = throttleMs;
        if (forceRepeat) options.forceRepeat = true;
        if (politeness === 'assertive') {
          announcer.announceAssertive?.(spoken, options);
        } else {
          announcer.announcePolite?.(spoken, options);
        }
      }
    }
    return true;
  }

  if (statusEl) {
    if (toggleHidden) {
      statusEl.hidden = true;
    }
    if (statusEl.textContent !== '') {
      statusEl.textContent = '';
    }
    if (statusEl.dataset && 'state' in statusEl.dataset) {
      delete statusEl.dataset.state;
    }
  }
  if (statusId) {
    for (const control of controlList) {
      syncAriaDescribedByToken(control, statusId, false);
    }
  }
  if (resetOnClear && announcer && dedupeKey) {
    announcer.resetKey?.(dedupeKey);
  }
  return false;
}
