export function syncAriaDescribedByToken(el, id, on) {
  if (!el || !id) return;
  const hasGet = typeof el.getAttribute === 'function';
  const raw = hasGet ? el.getAttribute('aria-describedby') : '';
  const list = String(raw ?? '')
    .split(/\s+/)
    .filter(Boolean);
  if (on) {
    if (!list.includes(id)) el.setAttribute?.('aria-describedby', [...list, id].join(' '));
    return;
  }
  const next = list.filter((t) => t !== id);
  if (next.length) el.setAttribute?.('aria-describedby', next.join(' '));
  else if (raw != null || !hasGet) el.removeAttribute?.('aria-describedby');
}

export function setFieldErrorState({
  input,
  errorEl,
  message,
  announcer = null,
  dedupeKey = errorEl?.id ?? null,
  announce = true,
}) {
  if (message) {
    if (errorEl) {
      errorEl.textContent = message;
      errorEl.hidden = false;
    }
    if (input) {
      input.setAttribute?.('aria-invalid', 'true');
      if (errorEl?.id) {
        syncAriaDescribedByToken(input, errorEl.id, true);
      }
    }
    if (announce && announcer) {
      announcer.announceAssertive?.(message, { dedupeKey, forceRepeat: true });
    }
    return;
  }

  if (errorEl) {
    errorEl.hidden = true;
    errorEl.textContent = '';
  }
  if (input) {
    input.removeAttribute?.('aria-invalid');
    if (errorEl?.id) {
      syncAriaDescribedByToken(input, errorEl.id, false);
    } else {
      input.removeAttribute?.('aria-describedby');
    }
  }
  if (announcer && dedupeKey) {
    announcer.resetKey?.(dedupeKey);
  }
}
