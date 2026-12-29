export const DEFAULT_PTT_KEY = 'KeyB';

export const PTT_KEY_PRESETS = Object.freeze([
  Object.freeze({ code: 'Space', label: 'Space' }),
  Object.freeze({ code: 'KeyB', label: 'B' }),
  Object.freeze({ code: 'KeyT', label: 'T' }),
  Object.freeze({ code: 'CapsLock', label: 'Caps Lock' }),
]);

export const RESERVED_PTT_KEYS = new Set(
  'KeyW KeyA KeyS KeyD KeyV KeyE KeyQ KeyM KeyP KeyC KeyH Digit1 Digit2 Digit3 Digit4 Digit5 ArrowUp ArrowDown ArrowLeft ArrowRight PageUp PageDown Home Equal Minus NumpadAdd NumpadSubtract Enter NumpadEnter Tab Escape ShiftLeft ShiftRight ControlLeft ControlRight AltLeft AltRight MetaLeft MetaRight OSLeft OSRight ContextMenu'.split(
    ' ',
  ),
);

const SAFE_KEY_CODE_RE = /^[A-Za-z][A-Za-z0-9]*$/;

const KEY_LABELS = {
  CapsLock: 'Caps Lock',
  Backquote: '`',
  Backslash: '\\',
  BracketLeft: '[',
  BracketRight: ']',
  Semicolon: ';',
  Quote: "'",
  Comma: ',',
  Period: '.',
  Slash: '/',
  Equal: '=',
  Minus: '-',
  NumpadAdd: 'Num +',
  NumpadSubtract: 'Num -',
  NumpadMultiply: 'Num *',
  NumpadDivide: 'Num /',
  NumpadDecimal: 'Num .',
  NumpadEnter: 'Enter',
  Escape: 'Esc',
};

export function isReservedPttKeyCode(code) {
  return typeof code === 'string' && RESERVED_PTT_KEYS.has(code);
}

export function isValidPttKeyCode(code) {
  return (
    typeof code === 'string' &&
    code.length > 0 &&
    code.length <= 32 &&
    code !== 'Unidentified' &&
    SAFE_KEY_CODE_RE.test(code) &&
    !RESERVED_PTT_KEYS.has(code)
  );
}

export function parseSavedPttKey(raw) {
  return isValidPttKeyCode(raw) ? raw : DEFAULT_PTT_KEY;
}

export function formatPttKeyLabel(code) {
  if (typeof code !== 'string' || !code) return 'B';
  return (
    KEY_LABELS[code] ||
    code
      .replace(/^(Control|OS|Meta|Shift|Alt)(Left|Right)$/, (_, m) =>
        m === 'Control' ? 'Ctrl' : m === 'OS' ? 'Meta' : m,
      )
      .replace(/^(Key|Digit|Arrow)/, '')
      .replace(/^Page(Up|Down)$/, 'Page $1')
      .replace(/^Numpad(\d)$/, 'Num $1')
  );
}

export function validatePttKeyEvent(event) {
  if (!event || typeof event !== 'object') return { status: 'invalid', code: '', label: '' };
  const code = typeof event.code === 'string' ? event.code : '';
  if (code === 'Escape' || event.key === 'Escape') {
    return { status: 'cancel', code: 'Escape', label: 'Esc' };
  }
  if (!code || code === 'Unidentified' || !SAFE_KEY_CODE_RE.test(code)) {
    return { status: 'invalid', code, label: '' };
  }
  const label = formatPttKeyLabel(code);
  if (event.ctrlKey || event.metaKey || event.altKey || RESERVED_PTT_KEYS.has(code)) {
    return { status: 'reserved', code, label };
  }
  return { status: 'ok', code, label };
}
