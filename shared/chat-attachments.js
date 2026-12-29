export const CHAT_IMAGE_MAX_BYTES = 2 * 1024 * 1024;
export const CHAT_IMAGE_ROOM_MAX_BYTES = 16 * 1024 * 1024;
export const CHAT_IMAGE_ALLOWED_MIMES = Object.freeze(['image/png', 'image/jpeg', 'image/webp']);
export const CHAT_IMAGE_ALT_MAX_LENGTH = 200;
export const CHAT_IMAGE_MAX_DIMENSION = 4096;

const CHAT_IMAGE_ALLOWED_MIME_SET = new Set(CHAT_IMAGE_ALLOWED_MIMES);
const SAFE_CHAT_ASSET_URL_RE = /^\/api\/rooms\/[A-Za-z0-9._~%-]+\/chat-assets\/[A-Za-z0-9-]+$/;
const SAFE_ASSET_ID_RE = /^[A-Za-z0-9-]{1,64}$/;
const CONTROL_CHARS_RE = /[\p{Cc}\p{Cf}]+/gu;
const MULTI_SPACE_RE = /\s+/g;

export function isAllowedChatImageMime(mimeType) {
  return typeof mimeType === 'string' && CHAT_IMAGE_ALLOWED_MIME_SET.has(mimeType);
}

export function isSafeChatAssetUrl(url) {
  return typeof url === 'string' && SAFE_CHAT_ASSET_URL_RE.test(url);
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

export function normalizeChatImageDimension(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  const rounded = Math.round(value);
  if (rounded < 1 || rounded > CHAT_IMAGE_MAX_DIMENSION) return null;
  return rounded;
}

export function normalizeChatAttachmentMetadata(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const assetId = typeof raw.assetId === 'string' ? raw.assetId.trim() : '';
  if (!isValidChatAssetId(assetId)) return null;
  const url = typeof raw.url === 'string' ? raw.url.trim() : '';
  if (!isSafeChatAssetUrl(url)) return null;
  const mimeType = typeof raw.mimeType === 'string' ? raw.mimeType.trim() : '';
  if (!isAllowedChatImageMime(mimeType)) return null;
  const width = normalizeChatImageDimension(raw.width);
  const height = normalizeChatImageDimension(raw.height);
  const alt = normalizeChatAttachmentAlt(raw.alt ?? '');
  return {
    assetId,
    url,
    mimeType,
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
