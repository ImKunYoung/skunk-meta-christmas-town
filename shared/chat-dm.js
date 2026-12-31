export const MAX_GROUP_DM_RECIPIENTS = 8;
export const GROUP_DM_KEY_PREFIX = 'group:';

export function isGroupDmKey(value) {
  return (
    typeof value === 'string' &&
    value.startsWith(GROUP_DM_KEY_PREFIX) &&
    value.length > GROUP_DM_KEY_PREFIX.length
  );
}

export function normalizeRecipientIds(
  rawIds,
  { selfId = null, max = MAX_GROUP_DM_RECIPIENTS } = {},
) {
  if (!Array.isArray(rawIds)) {
    return { ids: [], tooMany: false };
  }
  const seen = new Set();
  const ids = [];
  let tooMany = false;
  for (const raw of rawIds) {
    if (typeof raw !== 'string') continue;
    const trimmed = raw.trim();
    if (!trimmed || (selfId && trimmed === selfId) || seen.has(trimmed)) continue;
    seen.add(trimmed);
    if (ids.length >= max) {
      tooMany = true;
      continue;
    }
    ids.push(trimmed);
  }
  return { ids, tooMany };
}

export function computeGroupDmKey(participantIds) {
  if (!Array.isArray(participantIds)) return null;
  const unique = [];
  const seen = new Set();
  for (const raw of participantIds) {
    if (typeof raw !== 'string') continue;
    const trimmed = raw.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    unique.push(trimmed);
  }
  if (unique.length < 3) return null;
  unique.sort();
  return `${GROUP_DM_KEY_PREFIX}${unique.join(',')}`;
}

export function formatGroupDmLabel(names, { maxVisible = 2 } = {}) {
  if (!Array.isArray(names) || names.length === 0) return '';
  const cleaned = [];
  for (const raw of names) {
    if (typeof raw !== 'string') continue;
    const trimmed = raw.trim();
    if (trimmed) cleaned.push(trimmed);
  }
  if (cleaned.length === 0) return '';
  const limit = Number.isInteger(maxVisible) && maxVisible > 0 ? maxVisible : 2;
  if (cleaned.length <= limit) {
    return cleaned.join(', ');
  }
  const visible = cleaned.slice(0, limit).join(', ');
  const overflow = cleaned.length - limit;
  return `${visible} +${overflow}`;
}
