export const CAPTION_MAX_LENGTH = 240;
export const CAPTION_LANGUAGE_AUTO = 'auto';
export const CAPTION_LANGUAGE_OPTIONS = Object.freeze([
  { value: 'auto', labelKey: 'hud.captionLanguageAuto', defaultLabel: 'Auto (follow UI language)' },
  { value: 'en-US', label: 'English (en-US)' },
  { value: 'ko-KR', label: '한국어 (ko-KR)' },
  { value: 'es-ES', label: 'Español (es-ES)' },
  { value: 'es-MX', label: 'Español (es-MX)' },
  { value: 'ja-JP', label: '日本語 (ja-JP)' },
  { value: 'zh-CN', label: '中文 (zh-CN)' },
  { value: 'fr-FR', label: 'Français (fr-FR)' },
  { value: 'de-DE', label: 'Deutsch (de-DE)' },
  { value: 'pt-BR', label: 'Português (pt-BR)' },
]);
const CAPTION_LANGUAGE_BY_LOWER = new Map(
  CAPTION_LANGUAGE_OPTIONS.filter((opt) => opt.value !== CAPTION_LANGUAGE_AUTO).map((opt) => [
    opt.value.toLowerCase(),
    opt.value,
  ]),
);
const BCP47_TAG_RE = /^[a-zA-Z]{2,3}(?:-[a-zA-Z0-9]{2,8})*$/;
const RESTART_DELAY_MS = 250;
const FATAL_ERRORS = new Set(['not-allowed', 'service-not-allowed', 'language-not-supported']);

export function getSpeechRecognitionConstructor(
  win = typeof window !== 'undefined' ? window : null,
) {
  if (!win) return null;
  return win.SpeechRecognition ?? win.webkitSpeechRecognition ?? null;
}

export function normalizeCaptionLanguage(value) {
  if (typeof value !== 'string') return CAPTION_LANGUAGE_AUTO;
  const trimmed = value.trim();
  if (!trimmed || trimmed.toLowerCase() === CAPTION_LANGUAGE_AUTO) {
    return CAPTION_LANGUAGE_AUTO;
  }
  const canonical = CAPTION_LANGUAGE_BY_LOWER.get(trimmed.toLowerCase());
  if (canonical) return canonical;
  if (!BCP47_TAG_RE.test(trimmed)) return CAPTION_LANGUAGE_AUTO;
  const parts = trimmed.split('-');
  return parts
    .map((part, index) => {
      if (index === 0) return part.toLowerCase();
      if (part.length === 2) return part.toUpperCase();
      if (part.length === 4) return part[0].toUpperCase() + part.slice(1).toLowerCase();
      return part;
    })
    .join('-');
}

export function resolveCaptionLocale(locale = 'en', spokenLanguage = CAPTION_LANGUAGE_AUTO) {
  const normalized = normalizeCaptionLanguage(spokenLanguage);
  if (normalized !== CAPTION_LANGUAGE_AUTO) {
    return normalized;
  }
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
  getLanguage = () => CAPTION_LANGUAGE_AUTO,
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
  let fatalErrorCode = '';

  function desiredLanguage() {
    return resolveCaptionLocale(getLocale?.(), getLanguage?.());
  }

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

    const lang = desiredLanguage();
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
        fatalErrorCode = code;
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
      const desiredLang = desiredLanguage();
      if (!recognition || !active || activeLang !== desiredLang) {
        startRecognition();
      }
    } else if (recognition || restartTimer !== null) {
      teardownRecognition({ abort: false });
    }
  }

  function restart() {
    fatalError = false;
    fatalErrorCode = '';
    if (!shouldRun()) {
      teardownRecognition({ abort: true });
      return false;
    }
    teardownRecognition({ abort: true });
    return startRecognition();
  }

  function refreshLanguage() {
    if (fatalError && fatalErrorCode === 'language-not-supported') {
      fatalError = false;
      fatalErrorCode = '';
    }
    if (!shouldRun()) {
      if (recognition || restartTimer !== null) {
        teardownRecognition({ abort: false });
      }
      return false;
    }
    const nextLang = desiredLanguage();
    if (!recognition || !active || activeLang !== nextLang) {
      teardownRecognition({ abort: true });
      return startRecognition();
    }
    return true;
  }

  function refreshLocale() {
    if (normalizeCaptionLanguage(getLanguage?.()) !== CAPTION_LANGUAGE_AUTO) {
      return;
    }
    if (fatalError && fatalErrorCode === 'language-not-supported') {
      fatalError = false;
      fatalErrorCode = '';
    }
    if (!shouldRun()) return;
    const nextLang = desiredLanguage();
    if (!recognition || !active || activeLang !== nextLang) {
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
    refreshLanguage,
    refreshLocale,
    stop,
    close,
    get active() {
      return active;
    },
    get lang() {
      return activeLang;
    },
    get errorCode() {
      return fatalErrorCode;
    },
  };
}
