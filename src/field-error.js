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
      input.setAttribute('aria-invalid', 'true');
      if (errorEl?.id) {
        input.setAttribute('aria-describedby', errorEl.id);
      }
    }
    if (announce && announcer) {
      announcer.announceAssertive(message, { dedupeKey, forceRepeat: true });
    }
    return;
  }

  if (errorEl) {
    errorEl.hidden = true;
    errorEl.textContent = '';
  }
  if (input) {
    input.removeAttribute('aria-invalid');
    input.removeAttribute('aria-describedby');
  }
  if (announcer && dedupeKey) {
    announcer.resetKey(dedupeKey);
  }
}

export const setRoomSlugErrorState = setFieldErrorState;
