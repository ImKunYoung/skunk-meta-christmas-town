export const LINK_PREVIEW_URL_MAX = 1024;
export const LINK_PREVIEW_DOMAIN_MAX = 128;
export const LINK_PREVIEW_SITE_NAME_MAX = 64;
export const LINK_PREVIEW_TITLE_MAX = 140;
export const LINK_PREVIEW_DESCRIPTION_MAX = 240;

const URL_RE = /https?:\/\/[^\s<>]+/gi;
const TRAIL_PUNCT_RE = /[.,!?;:'"»”’。，]+$/;
const PAIRS = { ')': '(', ']': '[', '}': '{' };

function trimUrlToken(raw) {
  let s = raw;
  while (s) {
    const match = s.match(TRAIL_PUNCT_RE);
    if (match) {
      s = s.slice(0, -match[0].length);
      continue;
    }
    const open = PAIRS[s[s.length - 1]];
    if (open && s.split(s[s.length - 1]).length > s.split(open).length) {
      s = s.slice(0, -1);
      continue;
    }
    break;
  }
  return s;
}

export function isAllowedLinkPreviewPort(parsedUrl) {
  if (!parsedUrl || typeof parsedUrl !== 'object') return false;
  const { protocol, port } = parsedUrl;
  if (protocol === 'http:') {
    return port === '' || port === '80';
  }
  if (protocol === 'https:') {
    return port === '' || port === '443';
  }
  return false;
}

function parseHttpUrl(raw) {
  if (typeof raw !== 'string' || !raw || raw.length > LINK_PREVIEW_URL_MAX) return null;
  try {
    const parsed = new URL(raw);
    if (
      (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') ||
      !parsed.hostname ||
      !isAllowedLinkPreviewPort(parsed)
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function cleanSingleLine(value, maxLength) {
  if (typeof value !== 'string') return '';
  let out = '';
  let prevSpace = false;
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code < 0x20 || code === 0x7f) {
      if (!prevSpace && out.length > 0) {
        out += ' ';
        prevSpace = true;
      }
      continue;
    }
    const ch = value[i];
    if (/\s/.test(ch)) {
      if (!prevSpace && out.length > 0) {
        out += ' ';
        prevSpace = true;
      }
      continue;
    }
    out += ch;
    prevSpace = false;
  }
  const trimmed = out.trim();
  if (!trimmed) return '';
  if (trimmed.length <= maxLength) return trimmed;
  return `${trimmed.slice(0, Math.max(1, maxLength - 1)).trimEnd()}…`;
}

export function formatPreviewDomain(hostname) {
  if (typeof hostname !== 'string') return '';
  const cleaned = hostname
    .trim()
    .toLowerCase()
    .replace(/\.$/, '')
    .replace(/^www\./, '');
  return cleaned.slice(0, LINK_PREVIEW_DOMAIN_MAX);
}

export function extractFirstExternalUrl(text, { sameOrigins = null } = {}) {
  if (typeof text !== 'string' || !text.includes('://')) return null;
  const normalizedOrigins = new Set();
  if (sameOrigins) {
    for (const origin of sameOrigins) {
      if (typeof origin !== 'string' || !origin) continue;
      try {
        normalizedOrigins.add(new URL(origin).origin.toLowerCase());
      } catch {
        normalizedOrigins.add(origin.trim().toLowerCase());
      }
    }
  }

  URL_RE.lastIndex = 0;
  for (let match = URL_RE.exec(text); match; match = URL_RE.exec(text)) {
    const candidate = trimUrlToken(match[0]);
    const parsed = parseHttpUrl(candidate);
    if (!parsed) continue;
    if (normalizedOrigins.has(parsed.origin.toLowerCase())) continue;
    return parsed.href;
  }
  return null;
}

export function normalizeLinkPreview(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const parsed = parseHttpUrl(raw.url);
  if (!parsed) return null;
  const domain =
    cleanSingleLine(
      typeof raw.domain === 'string' && raw.domain.trim()
        ? formatPreviewDomain(raw.domain)
        : formatPreviewDomain(parsed.hostname),
      LINK_PREVIEW_DOMAIN_MAX,
    ) || formatPreviewDomain(parsed.hostname);
  if (!domain) return null;
  const siteName = cleanSingleLine(raw.siteName, LINK_PREVIEW_SITE_NAME_MAX);
  const title = cleanSingleLine(raw.title, LINK_PREVIEW_TITLE_MAX) || domain;
  const description = cleanSingleLine(raw.description, LINK_PREVIEW_DESCRIPTION_MAX);
  return {
    url: parsed.href,
    domain,
    ...(siteName ? { siteName } : {}),
    title,
    ...(description ? { description } : {}),
  };
}

export function linkPreviewsEqual(a, b) {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    a.url === b.url &&
    a.domain === b.domain &&
    (a.siteName ?? '') === (b.siteName ?? '') &&
    a.title === b.title &&
    (a.description ?? '') === (b.description ?? '')
  );
}
