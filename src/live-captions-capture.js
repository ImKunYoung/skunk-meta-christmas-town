export const CAPTION_MAX_LENGTH = 240;
const RESTART_DELAY_MS = 250;
const FATAL_ERRORS = new Set(['not-allowed', 'service-not-allowed', 'language-not-supported']);

export function getSpeechRecognitionConstructor(
  win = typeof window !== 'undefined' ? window : null,
) {
  if (!win) return null;
  return win.SpeechRecognition ?? win.webkitSpeechRecognition ?? null;
}

export function resolveCaptionLocale(locale = 'en') {
  return locale === 'ko' ? 'ko-KR' : 'en-US';
}

export function sanitizeCaptionText(value, maxLength = CAPTION_MAX_LENGTH) {
  if (typeof value !== 'string') return '';
  const cleaned = value
    .replace(/[\p{Cc}\p{Cf}]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return '';
  return cleaned.length > maxLength ? cleaned.slice(0, maxLength).trimEnd() : cleaned;
}

/**
 * Manages browser-side SpeechRecognition capture while the local mic is
 * transmitting and live captions are enabled.
 */
export function createVoiceCaptionCapture({
  getSpeechRecognition = () => getSpeechRecognitionConstructor(),
  getLocale = () => 'en',
  isEnabled = () => false,
  isTransmitting = () => false,
  sendCaption = () => {},
  onError = null,
  setTimer = (fn, delay) => setTimeout(fn, delay),
  clearTimer = (id) => clearTimeout(id),
} = {}) {
  let recognition = null;
  let active = false;
  let activeLang = '';
  let restartTimer = null;
  let seq = 0;
  let lastSentKey = '';
  let closed = false;
  let fatalError = false;

  function isSupported() {
    return typeof getSpeechRecognition?.() === 'function';
  }

  function clearRestartTimer() {
    if (restartTimer !== null) {
      clearTimer(restartTimer);
      restartTimer = null;
    }
  }

  function shouldRun() {
    return (
      !closed && !fatalError && isSupported() && Boolean(isEnabled()) && Boolean(isTransmitting())
    );
  }

  function teardownRecognition({ abort = false } = {}) {
    clearRestartTimer();
    const current = recognition;
    recognition = null;
    active = false;
    activeLang = '';
    lastSentKey = '';
    if (!current) return;
    current.onresult = null;
    current.onerror = null;
    current.onend = null;
    try {
      if (abort && typeof current.abort === 'function') {
        current.abort();
      } else if (typeof current.stop === 'function') {
        current.stop();
      }
    } catch {
      // Ignore already-stopped recognition instances.
    }
  }

  function emitTranscript(rawText, isFinal) {
    if (!shouldRun()) return;
    const text = sanitizeCaptionText(rawText);
    if (!text) return;
    const key = `${isFinal ? '1' : '0'}:${text}`;
    if (!isFinal && key === lastSentKey) return;
    lastSentKey = isFinal ? '' : key;
    seq += 1;
    sendCaption({ text, isFinal: Boolean(isFinal), seq });
  }

  function startRecognition() {
    if (!shouldRun()) return false;
    const RecognitionCtor = getSpeechRecognition?.();
    if (typeof RecognitionCtor !== 'function') return false;

    const lang = resolveCaptionLocale(getLocale());
    if (recognition && active && activeLang === lang) {
      return true;
    }

    teardownRecognition({ abort: true });

    let instance;
    try {
      instance = new RecognitionCtor();
    } catch (error) {
      onError?.(error);
      return false;
    }

    instance.continuous = true;
    instance.interimResults = true;
    instance.maxAlternatives = 1;
    instance.lang = lang;

    instance.onresult = (event) => {
      if (recognition !== instance) return;
      const results = event?.results;
      if (!results || typeof results.length !== 'number') return;
      const startIndex =
        typeof event.resultIndex === 'number' && event.resultIndex >= 0 ? event.resultIndex : 0;
      let finalChunk = '';
      let interimChunk = '';
      for (let i = startIndex; i < results.length; i++) {
        const result = results[i];
        const transcript = result?.[0]?.transcript;
        if (typeof transcript !== 'string' || !transcript.trim()) continue;
        if (result.isFinal) {
          finalChunk = finalChunk ? `${finalChunk} ${transcript.trim()}` : transcript.trim();
        } else {
          interimChunk = interimChunk ? `${interimChunk} ${transcript.trim()}` : transcript.trim();
        }
      }
      if (finalChunk) emitTranscript(finalChunk, true);
      if (interimChunk) emitTranscript(interimChunk, false);
    };

    instance.onerror = (event) => {
      if (recognition !== instance) return;
      const code = typeof event?.error === 'string' ? event.error : '';
      if (FATAL_ERRORS.has(code)) {
        fatalError = true;
        teardownRecognition({ abort: true });
      }
      onError?.(event);
    };

    instance.onend = () => {
      if (recognition !== instance) return;
      recognition = null;
      active = false;
      activeLang = '';
      if (!shouldRun()) return;
      clearRestartTimer();
      restartTimer = setTimer(() => {
        restartTimer = null;
        if (shouldRun()) startRecognition();
      }, RESTART_DELAY_MS);
    };

    recognition = instance;
    active = true;
    activeLang = lang;
    try {
      instance.start();
      return true;
    } catch (error) {
      recognition = null;
      active = false;
      activeLang = '';
      onError?.(error);
      return false;
    }
  }

  function sync() {
    if (shouldRun()) {
      const desiredLang = resolveCaptionLocale(getLocale());
      if (!recognition || !active || activeLang !== desiredLang) {
        startRecognition();
      }
    } else if (recognition || restartTimer !== null) {
      teardownRecognition({ abort: false });
    }
  }

  function restart() {
    fatalError = false;
    if (!shouldRun()) {
      teardownRecognition({ abort: true });
      return false;
    }
    teardownRecognition({ abort: true });
    return startRecognition();
  }

  function refreshLocale() {
    if (!shouldRun()) return;
    const nextLang = resolveCaptionLocale(getLocale());
    if (recognition && active && activeLang !== nextLang) {
      teardownRecognition({ abort: true });
      startRecognition();
    }
  }

  function stop() {
    teardownRecognition({ abort: false });
  }

  function close() {
    closed = true;
    teardownRecognition({ abort: true });
  }

  return {
    isSupported,
    sync,
    restart,
    refreshLocale,
    stop,
    close,
    get active() {
      return active;
    },
    get lang() {
      return activeLang;
    },
  };
}
