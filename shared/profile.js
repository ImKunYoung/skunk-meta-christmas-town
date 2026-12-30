export const PROFILE_ROLE_MAX = 48;
export const PROFILE_BIO_MAX = 140;
export const PROFILE_LINK_LABEL_MAX = 24;
export const PROFILE_LINK_URL_MAX = 200;
export const PROFILE_MAX_LINKS = 2;

function normalizeProfileText(value, maxLength) {
  if (typeof value !== 'string') return '';
  const cleaned = value
    .replace(/[\p{Cc}\p{Cf}]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (cleaned.length <= maxLength) return cleaned;
  let sliced = cleaned.slice(0, maxLength);
  const lastCode = sliced.charCodeAt(sliced.length - 1);
  if (lastCode >= 0xd800 && lastCode <= 0xdbff) {
    sliced = sliced.slice(0, -1);
  }
  return sliced.trim();
}

export function normalizeProfileRole(value) {
  return normalizeProfileText(value, PROFILE_ROLE_MAX);
}

export function normalizeProfileBio(value) {
  return normalizeProfileText(value, PROFILE_BIO_MAX);
}

export function normalizeProfileLinkUrl(value) {
  if (typeof value !== 'string') return '';
  const cleaned = value.replace(/[\p{Cc}\p{Cf}]/gu, '').trim();
  if (!cleaned || cleaned.length > PROFILE_LINK_URL_MAX) return '';
  let parsed;
  try {
    parsed = new URL(cleaned);
  } catch {
    return '';
  }
  if (parsed.protocol !== 'https:') return '';
  if (parsed.username || parsed.password) return '';
  if (!parsed.hostname) return '';
  const href = parsed.href;
  if (href.length > PROFILE_LINK_URL_MAX) return '';
  return href;
}

export function normalizeProfileLinkLabel(value, fallbackUrl = '') {
  const label = normalizeProfileText(value, PROFILE_LINK_LABEL_MAX);
  if (label) return label;
  const normalizedUrl = normalizeProfileLinkUrl(fallbackUrl);
  if (!normalizedUrl) return '';
  try {
    const host = new URL(normalizedUrl).hostname.replace(/^www\./i, '');
    return normalizeProfileText(host, PROFILE_LINK_LABEL_MAX);
  } catch {
    return '';
  }
}

export function normalizeProfileLinks(value) {
  if (!Array.isArray(value)) return [];
  const links = [];
  const seenUrls = new Set();
  for (const entry of value) {
    if (links.length >= PROFILE_MAX_LINKS) break;
    if (!entry) continue;
    const rawUrl = typeof entry === 'string' ? entry : entry.url;
    const url = normalizeProfileLinkUrl(rawUrl);
    if (!url || seenUrls.has(url)) continue;
    seenUrls.add(url);
    const rawLabel = typeof entry === 'string' ? '' : entry.label;
    const label = normalizeProfileLinkLabel(rawLabel, url);
    links.push({ label, url });
  }
  return links;
}

export function normalizeVisitorProfile(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { role: '', bio: '', links: [] };
  }
  return {
    role: normalizeProfileRole(raw.role),
    bio: normalizeProfileBio(raw.bio),
    links: normalizeProfileLinks(raw.links),
  };
}

export function hasVisitorProfile(profile) {
  if (!profile || typeof profile !== 'object') return false;
  return Boolean(
    profile.role || profile.bio || (Array.isArray(profile.links) && profile.links.length > 0),
  );
}

export function visitorProfilesEqual(a, b) {
  const left = normalizeVisitorProfile(a);
  const right = normalizeVisitorProfile(b);
  if (left.role !== right.role || left.bio !== right.bio) return false;
  if (left.links.length !== right.links.length) return false;
  for (let i = 0; i < left.links.length; i += 1) {
    if (left.links[i].label !== right.links[i].label || left.links[i].url !== right.links[i].url) {
      return false;
    }
  }
  return true;
}
