import { normalizeSearchQuery } from './search.js';

export const DEFAULT_SEARCH_DEBOUNCE_MS = 300;

export function createSearchFieldController({
  input = null,
  clearBtn = null,
  announcer = null,
  dedupeKey = null,
  debounceMs = DEFAULT_SEARCH_DEBOUNCE_MS,
  onQueryChange = null,
  formatStatus = null,
  onFocus = null,
  setTimer = (...args) => setTimeout(...args),
  clearTimer = (id) => clearTimeout(id),
} = {}) {
  let rawQuery = input?.value ?? '';
  let normalizedQuery = normalizeSearchQuery(rawQuery);
  let debounceTimer = null;

  function syncClearButton() {
    if (clearBtn) {
      clearBtn.hidden = normalizedQuery.length === 0;
    }
  }

  function cancelPendingAnnouncement() {
    if (debounceTimer !== null) {
      clearTimer(debounceTimer);
      debounceTimer = null;
    }
  }

  function emitAnnouncement(summary, { cleared = false, forceRepeat = false } = {}) {
    if (!announcer?.announcePolite || typeof formatStatus !== 'function') return false;
    const message = formatStatus({
      query: rawQuery,
      normalized: normalizedQuery,
      count: summary?.count ?? 0,
      total: summary?.total ?? summary?.count ?? 0,
      cleared,
    });
    if (!message) return false;
    return announcer.announcePolite(message, {
      dedupeKey,
      forceRepeat,
    });
  }

  function scheduleAnnouncement(summary, { cleared = false } = {}) {
    cancelPendingAnnouncement();
    if (!announcer?.announcePolite || typeof formatStatus !== 'function') return;
    debounceTimer = setTimer(() => {
      debounceTimer = null;
      emitAnnouncement(summary, { cleared, forceRepeat: false });
    }, debounceMs);
  }

  function applyQuery(
    nextValue,
    { source = 'programmatic', announce = false, immediate = false, cleared = false } = {},
  ) {
    const prevNormalized = normalizedQuery;
    const strValue = typeof nextValue === 'string' ? nextValue : String(nextValue ?? '');
    rawQuery = strValue;
    normalizedQuery = normalizeSearchQuery(strValue);

    if (input && input.value !== strValue) {
      input.value = strValue;
    }
    syncClearButton();

    const summary = onQueryChange?.(rawQuery, {
      normalized: normalizedQuery,
      previous: prevNormalized,
      source,
    });

    if (!announce) {
      if (source !== 'programmatic') cancelPendingAnnouncement();
      return summary;
    }

    const isCleared = cleared || normalizedQuery.length === 0;
    if (isCleared && !prevNormalized && !cleared) {
      cancelPendingAnnouncement();
      return summary;
    }

    if (immediate) {
      cancelPendingAnnouncement();
      emitAnnouncement(summary, { cleared: isCleared, forceRepeat: true });
    } else {
      scheduleAnnouncement(summary, { cleared: isCleared });
    }
    return summary;
  }

  function clear({ focusInput = true, announce = true } = {}) {
    cancelPendingAnnouncement();
    const summary = applyQuery('', {
      source: 'clear',
      announce,
      immediate: true,
      cleared: true,
    });
    if (focusInput) {
      input?.focus?.();
    }
    return summary;
  }

  function handleInput() {
    applyQuery(input?.value ?? '', {
      source: 'input',
      announce: true,
      immediate: false,
    });
  }

  function handleKeydown(event) {
    if (event.key === 'Escape' && normalizedQuery) {
      event.preventDefault();
      event.stopPropagation();
      clear({ focusInput: true, announce: true });
    }
  }

  function handleClearClick() {
    clear({ focusInput: true, announce: true });
  }

  function handleFocus(event) {
    onFocus?.(event);
  }

  input?.addEventListener('input', handleInput);
  input?.addEventListener('keydown', handleKeydown);
  if (onFocus) {
    input?.addEventListener('focus', handleFocus);
  }
  clearBtn?.addEventListener('click', handleClearClick);
  syncClearButton();

  function destroy() {
    cancelPendingAnnouncement();
    input?.removeEventListener('input', handleInput);
    input?.removeEventListener('keydown', handleKeydown);
    if (onFocus) {
      input?.removeEventListener('focus', handleFocus);
    }
    clearBtn?.removeEventListener('click', handleClearClick);
  }

  return {
    getQuery: () => normalizedQuery,
    getRawQuery: () => rawQuery,
    setQuery: (nextValue, options = {}) => applyQuery(nextValue, options),
    clear,
    cancel: cancelPendingAnnouncement,
    destroy,
  };
}
