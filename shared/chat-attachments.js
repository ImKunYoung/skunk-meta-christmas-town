export const CHAT_IMAGE_MAX_BYTES = 2 * 1024 * 1024;
export const CHAT_IMAGE_ROOM_MAX_BYTES = 16 * 1024 * 1024;
export const CHAT_IMAGE_ALLOWED_MIMES = Object.freeze(['image/png', 'image/jpeg', 'image/webp']);
export const CHAT_DOCUMENT_ALLOWED_MIMES = Object.freeze([
  'application/pdf',
  'text/plain',
  'text/markdown',
  'text/csv',
  'application/json',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
]);
export const CHAT_ATTACHMENT_ALLOWED_MIMES = Object.freeze([
  ...CHAT_IMAGE_ALLOWED_MIMES,
  ...CHAT_DOCUMENT_ALLOWED_MIMES,
]);
export const CHAT_ATTACHMENT_ACCEPT = [
  ...CHAT_IMAGE_ALLOWED_MIMES,
  'application/pdf',
  'text/plain',
  'text/markdown',
  'text/csv',
  'application/json',
  '.pdf',
  '.txt',
  '.md',
  '.markdown',
  '.csv',
  '.json',
  '.docx',
  '.xlsx',
  '.pptx',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
].join(',');
export const CHAT_IMAGE_ALT_MAX_LENGTH = 200;
export const CHAT_IMAGE_MAX_DIMENSION = 4096;
export const CHAT_ATTACHMENT_FILENAME_MAX_LENGTH = 120;

const CHAT_IMAGE_ALLOWED_MIME_SET = new Set(CHAT_IMAGE_ALLOWED_MIMES);
const CHAT_DOCUMENT_ALLOWED_MIME_SET = new Set(CHAT_DOCUMENT_ALLOWED_MIMES);
const CHAT_ATTACHMENT_ALLOWED_MIME_SET = new Set(CHAT_ATTACHMENT_ALLOWED_MIMES);

const CHAT_MIME_META = Object.freeze({
  'image/png': Object.freeze({ ext: 'png', badge: 'PNG', kind: 'image' }),
  'image/jpeg': Object.freeze({ ext: 'jpg', badge: 'JPG', kind: 'image' }),
  'image/webp': Object.freeze({ ext: 'webp', badge: 'WEBP', kind: 'image' }),
  'application/pdf': Object.freeze({ ext: 'pdf', badge: 'PDF', kind: 'file' }),
  'text/plain': Object.freeze({ ext: 'txt', badge: 'TXT', kind: 'file' }),
  'text/markdown': Object.freeze({ ext: 'md', badge: 'MD', kind: 'file' }),
  'text/csv': Object.freeze({ ext: 'csv', badge: 'CSV', kind: 'file' }),
  'application/json': Object.freeze({ ext: 'json', badge: 'JSON', kind: 'file' }),
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': Object.freeze({
    ext: 'docx',
    badge: 'DOCX',
    kind: 'file',
  }),
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': Object.freeze({
    ext: 'xlsx',
    badge: 'XLSX',
    kind: 'file',
  }),
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': Object.freeze({
    ext: 'pptx',
    badge: 'PPTX',
    kind: 'file',
  }),
});

const CHAT_DOCUMENT_EXTENSION_TO_MIME = Object.freeze({
  pdf: 'application/pdf',
  txt: 'text/plain',
  md: 'text/markdown',
  markdown: 'text/markdown',
  csv: 'text/csv',
  json: 'application/json',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
});

const CHAT_MIME_ALIASES = Object.freeze({
  'text/x-markdown': 'text/markdown',
  'application/csv': 'text/csv',
  'text/x-csv': 'text/csv',
  'text/json': 'application/json',
});

const SAFE_ASSET_ID_RE = /^[A-Za-z0-9-]{1,64}$/;
const CONTROL_CHARS_RE = /[\p{Cc}\p{Cf}]+/gu;
const MULTI_SPACE_RE = /\s+/g;
const UNSAFE_FILENAME_CHARS_RE = /["'<>:|?*\\/;]/g;

function normalizeMimeToken(mimeType) {
  if (typeof mimeType !== 'string') return '';
  const semi = mimeType.indexOf(';');
  const base = (semi === -1 ? mimeType : mimeType.slice(0, semi)).trim().toLowerCase();
  return CHAT_MIME_ALIASES[base] ?? base;
}

function extractExtension(filename) {
  if (typeof filename !== 'string') return '';
  const trimmed = filename.trim();
  const dot = trimmed.lastIndexOf('.');
  if (dot <= 0 || dot === trimmed.length - 1) return '';
  return trimmed.slice(dot + 1).toLowerCase();
}

export function isAllowedChatImageMime(mimeType) {
  return typeof mimeType === 'string' && CHAT_IMAGE_ALLOWED_MIME_SET.has(mimeType);
}

export function isAllowedChatDocumentMime(mimeType) {
  const normalized = normalizeMimeToken(mimeType);
  return Boolean(normalized && CHAT_DOCUMENT_ALLOWED_MIME_SET.has(normalized));
}

export function isAllowedChatAttachmentMime(mimeType) {
  const normalized = normalizeMimeToken(mimeType);
  return Boolean(normalized && CHAT_ATTACHMENT_ALLOWED_MIME_SET.has(normalized));
}

export function getChatAttachmentKind(mimeType) {
  const normalized = normalizeMimeToken(mimeType);
  return CHAT_MIME_META[normalized]?.kind ?? null;
}

export function resolveChatAttachmentMime(mimeType, filename = '') {
  const normalized = normalizeMimeToken(mimeType);
  if (CHAT_ATTACHMENT_ALLOWED_MIME_SET.has(normalized)) {
    return normalized;
  }
  const ext = extractExtension(filename);
  if (normalized === 'application/vnd.ms-excel' && ext === 'csv') {
    return 'text/csv';
  }
  if (!normalized || normalized === 'application/octet-stream') {
    return CHAT_DOCUMENT_EXTENSION_TO_MIME[ext] ?? '';
  }
  return '';
}

export function getChatAttachmentBadgeLabel(mimeType, filename = '') {
  const resolved = resolveChatAttachmentMime(mimeType, filename);
  if (resolved && CHAT_MIME_META[resolved]) {
    return CHAT_MIME_META[resolved].badge;
  }
  return 'FILE';
}

export function isValidChatAssetId(assetId) {
  return typeof assetId === 'string' && SAFE_ASSET_ID_RE.test(assetId);
}

export function normalizeChatAttachmentAlt(value) {
  if (typeof value !== 'string') return '';
  const cleaned = value.replace(CONTROL_CHARS_RE, ' ').replace(MULTI_SPACE_RE, ' ').trim();
  if (!cleaned) return '';
  return cleaned.slice(0, CHAT_IMAGE_ALT_MAX_LENGTH).trim();
}

export function sanitizeChatAttachmentFilename(value, mimeType = '') {
  const normalizedMime = normalizeMimeToken(mimeType);
  const meta = CHAT_MIME_META[normalizedMime] ?? null;
  const fallbackExt = meta?.ext ?? 'bin';
  const fallbackBase = meta?.kind === 'image' ? 'image' : 'attachment';
  const fallback = `${fallbackBase}.${fallbackExt}`;

  if (typeof value !== 'string' || !value.trim()) {
    return fallback;
  }
  // Keep only the final path segment if a directory path was supplied.
  const segments = value.split(/[/\\]+/);
  let name = segments[segments.length - 1] ?? '';
  name = name
    .replace(CONTROL_CHARS_RE, '')
    .replace(UNSAFE_FILENAME_CHARS_RE, '_')
    .replace(MULTI_SPACE_RE, ' ')
    .replace(/^\.+/, '')
    .replace(/[. ]+$/, '')
    .trim();

  if (!name) return fallback;
  if (name.length > CHAT_ATTACHMENT_FILENAME_MAX_LENGTH) {
    const dot = name.lastIndexOf('.');
    if (dot > 0 && name.length - dot <= 12) {
      const extPart = name.slice(dot);
      const stemLimit = Math.max(1, CHAT_ATTACHMENT_FILENAME_MAX_LENGTH - extPart.length);
      name = `${name.slice(0, stemLimit).replace(/[. ]+$/, '') || fallbackBase}${extPart}`;
    } else {
      name = name.slice(0, CHAT_ATTACHMENT_FILENAME_MAX_LENGTH).trim();
    }
  }
  return name || fallback;
}

export function formatContentDispositionAttachment(filename, mimeType = '') {
  const safeName = sanitizeChatAttachmentFilename(filename, mimeType);
  const asciiFallback =
    safeName
      .replace(/[^\x20-\x7e]/g, '_')
      .replace(/["\\]/g, '_')
      .replace(/^\.+/, '')
      .trim() || sanitizeChatAttachmentFilename('', mimeType);
  const encoded = encodeURIComponent(safeName).replace(
    /[!'()*]/g,
    (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encoded}`;
}

export function normalizeChatImageDimension(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  const rounded = Math.round(value);
  if (rounded < 1 || rounded > CHAT_IMAGE_MAX_DIMENSION) return null;
  return rounded;
}

export function normalizeChatAttachmentBytes(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  const rounded = Math.round(value);
  if (rounded < 0 || rounded > CHAT_IMAGE_MAX_BYTES) return null;
  return rounded;
}

export function normalizeChatAttachmentMetadata(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const assetId = typeof raw.assetId === 'string' ? raw.assetId.trim() : '';
  const url = typeof raw.url === 'string' ? raw.url.trim() : '';
  const mimeType = normalizeMimeToken(raw.mimeType);
  const kind = getChatAttachmentKind(mimeType);
  if (!isValidChatAssetId(assetId) || !url.startsWith('/api/rooms/') || !kind) {
    return null;
  }
  const filename = sanitizeChatAttachmentFilename(raw.filename ?? '', mimeType);
  const bytes = normalizeChatAttachmentBytes(raw.bytes);
  const width = kind === 'image' ? normalizeChatImageDimension(raw.width) : null;
  const height = kind === 'image' ? normalizeChatImageDimension(raw.height) : null;
  const alt = normalizeChatAttachmentAlt(raw.alt ?? '');
  return {
    assetId,
    url,
    mimeType,
    kind,
    filename,
    ...(bytes !== null ? { bytes } : {}),
    ...(width !== null ? { width } : {}),
    ...(height !== null ? { height } : {}),
    alt,
  };
}

export function formatChatFileSize(bytes) {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes < 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${Math.round(kb)} KB`;
  const mb = kb / 1024;
  return `${mb.toFixed(1)} MB`;
}
