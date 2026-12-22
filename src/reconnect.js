export const DEFAULT_MAX_ATTEMPTS = 5;
export const DEFAULT_BASE_DELAY_MS = 1_000;
export const DEFAULT_MAX_DELAY_MS = 16_000;

export function backoffDelay(
  attempt,
  baseDelayMs = DEFAULT_BASE_DELAY_MS,
  maxDelayMs = DEFAULT_MAX_DELAY_MS,
) {
  const step = Math.max(1, attempt);
  return Math.min(maxDelayMs, baseDelayMs * 2 ** (step - 1));
}

export function createReconnectController({
  maxAttempts = DEFAULT_MAX_ATTEMPTS,
  baseDelayMs = DEFAULT_BASE_DELAY_MS,
  maxDelayMs = DEFAULT_MAX_DELAY_MS,
  onAttempt,
  onStateChange,
  schedule = (fn, ms) => setTimeout(fn, ms),
  unschedule = (id) => clearTimeout(id),
}) {
  let state = 'idle'; // 'idle' | 'waiting' | 'connecting' | 'offline' | 'error'
  let attempt = 0;
  let timer = null;
  let errorMessage = '';

  function clearTimer() {
    if (timer !== null) {
      unschedule(timer);
      timer = null;
    }
  }

  function emit(delayMs = 0) {
    onStateChange?.({
      state,
      attempt,
      maxAttempts,
      delayMs,
      errorMessage,
    });
  }

  function startAttempt() {
    clearTimer();
    attempt += 1;
    state = 'connecting';
    errorMessage = '';
    emit(0);
    onAttempt(attempt);
  }

  function handleDisconnect() {
    clearTimer();
    if (attempt >= maxAttempts) {
      state = 'offline';
      errorMessage = '';
      emit(0);
      return;
    }
    const nextAttempt = attempt + 1;
    const delayMs = backoffDelay(nextAttempt, baseDelayMs, maxDelayMs);
    state = 'waiting';
    errorMessage = '';
    emit(delayMs);
    timer = schedule(() => {
      timer = null;
      startAttempt();
    }, delayMs);
  }

  function retryNow() {
    if (state === 'connecting' || state === 'idle') return false;
    clearTimer();
    if (state === 'offline' || state === 'error') {
      attempt = 0;
    }
    startAttempt();
    return true;
  }

  function handleOnline() {
    if (state === 'waiting') {
      clearTimer();
      startAttempt();
      return true;
    }
    if (state === 'offline') {
      clearTimer();
      attempt = 0;
      startAttempt();
      return true;
    }
    return false;
  }

  function markConnected() {
    clearTimer();
    attempt = 0;
    state = 'idle';
    errorMessage = '';
    emit(0);
  }

  function fail(message) {
    clearTimer();
    state = 'error';
    errorMessage = message || 'Could not reconnect to the district.';
    emit(0);
  }

  function cancel() {
    clearTimer();
    attempt = 0;
    state = 'idle';
    errorMessage = '';
  }

  return {
    handleDisconnect,
    retryNow,
    handleOnline,
    markConnected,
    fail,
    cancel,
    getState: () => ({ state, attempt, maxAttempts, errorMessage }),
  };
}
