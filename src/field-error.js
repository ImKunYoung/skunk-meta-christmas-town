export function setFieldErrorState({ input, errorEl, message }) {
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
}

export const setRoomSlugErrorState = setFieldErrorState;
