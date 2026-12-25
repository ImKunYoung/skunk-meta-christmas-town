const DEFAULT_MAX_ATTEMPTS = 5;
const DEFAULT_BASE_DELAY_MS = 1_000;
const DEFAULT_MAX_DELAY_MS = 16_000;
const DEFAULT_ERROR_KEY = 'connection.error';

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
  let errorKey = '';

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
      errorKey,
    });
  }

  function startAttempt() {
    clearTimer();
    attempt += 1;
    state = 'connecting';
    errorKey = '';
    emit(0);
    onAttempt(attempt);
  }

  function handleDisconnect() {
    clearTimer();
    if (attempt >= maxAttempts) {
      state = 'offline';
      errorKey = '';
      emit(0);
      return;
    }
    const nextAttempt = attempt + 1;
    const delayMs = backoffDelay(nextAttempt, baseDelayMs, maxDelayMs);
    state = 'waiting';
    errorKey = '';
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
    errorKey = '';
    emit(0);
  }

  function fail(key) {
    clearTimer();
    state = 'error';
    errorKey = key || DEFAULT_ERROR_KEY;
    emit(0);
  }

  function cancel() {
    clearTimer();
    attempt = 0;
    state = 'idle';
    errorKey = '';
  }

  return {
    handleDisconnect,
    retryNow,
    handleOnline,
    markConnected,
    fail,
    cancel,
    getState: () => ({ state, attempt, maxAttempts, errorKey }),
  };
}
