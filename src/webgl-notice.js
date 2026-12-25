export const DEFAULT_WEBGL_STUCK_MS = 8000;

export function createWebglNoticeController({
  noticeEl,
  messageEl,
  reloadButtonEl,
  t = (key) => key,
  doc = typeof document !== 'undefined' ? document : null,
  focusFallback = () => {},
  announcer = null,
  reload = () => window.location.reload(),
  schedule = (fn, ms) => setTimeout(fn, ms),
  unschedule = (id) => clearTimeout(id),
  stuckTimeoutMs = DEFAULT_WEBGL_STUCK_MS,
} = {}) {
  let timer = null;
  let state = 'hidden';

  function clearTimer() {
    if (timer !== null) {
      unschedule(timer);
      timer = null;
    }
  }

  function guardFocus() {
    const active = doc?.activeElement ?? null;
    if (active && noticeEl?.contains?.(active)) {
      focusFallback();
      return true;
    }
    return false;
  }

  function getMessageKey() {
    return state === 'stuck' ? 'status.webglStuck' : 'status.webglPaused';
  }

  function renderMessage() {
    const text = t(getMessageKey());
    if (messageEl) {
      messageEl.textContent = text;
    }
    return text;
  }

  function onReloadClick() {
    reload();
  }

  reloadButtonEl?.addEventListener?.('click', onReloadClick);

  function showPaused() {
    clearTimer();
    state = 'paused';
    if (noticeEl) {
      noticeEl.dataset.state = 'paused';
      noticeEl.hidden = false;
    }
    const text = renderMessage();
    if (announcer && text) {
      announcer.announceAssertive(text);
    }

    if (stuckTimeoutMs > 0) {
      timer = schedule(() => {
        timer = null;
        if (state !== 'paused') return;
        state = 'stuck';
        if (noticeEl) {
          noticeEl.dataset.state = 'stuck';
        }
        const stuckText = renderMessage();
        if (announcer && stuckText) {
          announcer.announceAssertive(stuckText);
        }
      }, stuckTimeoutMs);
    }
  }

  function hide() {
    clearTimer();
    guardFocus();
    state = 'hidden';
    if (noticeEl) {
      noticeEl.hidden = true;
      delete noticeEl.dataset.state;
      noticeEl.removeAttribute?.('data-state');
    }
    renderMessage();
  }

  function refreshLocale() {
    renderMessage();
  }

  function destroy() {
    clearTimer();
    reloadButtonEl?.removeEventListener?.('click', onReloadClick);
  }

  return {
    showPaused,
    hide,
    refreshLocale,
    getState: () => state,
    isHidden: () => Boolean(noticeEl?.hidden),
    destroy,
  };
}
