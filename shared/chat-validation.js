export const CHAT_MAX_LENGTH = 1000;
export const CHAT_CHAR_COUNTER_THRESHOLD = 800;
export const CHAT_MAX_LINES = 12;
export const CHAT_LINE_COUNTER_THRESHOLD = 9;

const CHAT_DISALLOWED_CONTROL_RE = /(?:(?!\n)[\p{Cc}\p{Cf}])+/gu;

export function normalizeChatText(value) {
  if (typeof value !== 'string') return '';
  return value
    .replace(/\r\n?/g, '\n')
    .replace(/\t/g, '  ')
    .replace(CHAT_DISALLOWED_CONTROL_RE, '')
    .trim();
}

export function validateChatText(
  value,
  { maxLength = CHAT_MAX_LENGTH, maxLines = CHAT_MAX_LINES } = {},
) {
  if (typeof value !== 'string') {
    return {
      ok: false,
      code: 'empty',
      text: '',
      charCount: 0,
      lineCount: 0,
      excessChars: 0,
      excessLines: 0,
      maxLength,
      maxLines,
    };
  }
  const rawCap = maxLength * 8;
  if (value.length > rawCap) {
    const charCount = value.length;
    return {
      ok: false,
      code: 'text_too_long',
      text: '',
      charCount,
      lineCount: 1,
      excessChars: Math.max(1, charCount - maxLength),
      excessLines: 0,
      maxLength,
      maxLines,
    };
  }
  const cleaned = normalizeChatText(value);
  if (!cleaned) {
    return {
      ok: false,
      code: 'empty',
      text: '',
      charCount: 0,
      lineCount: 0,
      excessChars: 0,
      excessLines: 0,
      maxLength,
      maxLines,
    };
  }
  const charCount = cleaned.length;
  const lineCount = cleaned.split('\n').length;
  const excessChars = Math.max(0, charCount - maxLength);
  const excessLines = Math.max(0, lineCount - maxLines);
  if (excessChars > 0) {
    return {
      ok: false,
      code: 'text_too_long',
      text: cleaned,
      charCount,
      lineCount,
      excessChars,
      excessLines,
      maxLength,
      maxLines,
    };
  }
  if (excessLines > 0) {
    return {
      ok: false,
      code: 'too_many_lines',
      text: cleaned,
      charCount,
      lineCount,
      excessChars,
      excessLines,
      maxLength,
      maxLines,
    };
  }
  return {
    ok: true,
    code: null,
    text: cleaned,
    charCount,
    lineCount,
    excessChars: 0,
    excessLines: 0,
    maxLength,
    maxLines,
  };
}

export function sanitizeChatText(value, maxLength = CHAT_MAX_LENGTH, maxLines = CHAT_MAX_LINES) {
  const result = validateChatText(value, { maxLength, maxLines });
  return result.ok ? result.text : '';
}
