import {
  CHAT_CHAR_COUNTER_THRESHOLD,
  CHAT_LINE_COUNTER_THRESHOLD,
  CHAT_MAX_LENGTH,
  CHAT_MAX_LINES,
} from '../shared/chat-validation.js';

export {
  CHAT_CHAR_COUNTER_THRESHOLD,
  CHAT_LINE_COUNTER_THRESHOLD,
  CHAT_MAX_LENGTH,
  CHAT_MAX_LINES,
};

export const GROUP_MENTIONS_BY_CHANNEL = Object.freeze({
  room: Object.freeze([
    Object.freeze({
      id: 'group:everyone',
      name: 'everyone',
      lower: 'everyone',
      isSelf: false,
      isGroup: true,
      groupKind: 'everyone',
      descKey: 'chat.mentionEveryoneDesc',
    }),
    Object.freeze({
      id: 'group:here',
      name: 'here',
      lower: 'here',
      isSelf: false,
      isGroup: true,
      groupKind: 'here',
      descKey: 'chat.mentionHereDesc',
    }),
  ]),
  nearby: Object.freeze([
    Object.freeze({
      id: 'group:nearby',
      name: 'nearby',
      lower: 'nearby',
      isSelf: false,
      isGroup: true,
      groupKind: 'nearby',
      descKey: 'chat.mentionNearbyDesc',
    }),
  ]),
});

const MENTION_COLLATOR =
  typeof Intl !== 'undefined' && typeof Intl.Collator === 'function'
    ? new Intl.Collator(undefined, { sensitivity: 'base' })
    : null;

export function insertEmojiAtCursor(value, emoji, start, end = start, maxLength = CHAT_MAX_LENGTH) {
  const current = typeof value === 'string' ? value : '';
  const token = typeof emoji === 'string' ? emoji : '';
  const safeStart = Number.isInteger(start)
    ? Math.max(0, Math.min(current.length, start))
    : current.length;
  const safeEnd = Number.isInteger(end)
    ? Math.max(safeStart, Math.min(current.length, end))
    : safeStart;
  if (!token) return { value: current, cursor: safeEnd, inserted: false };
  const nextValue = current.slice(0, safeStart) + token + current.slice(safeEnd);
  if (nextValue.length > maxLength) {
    return { value: current, cursor: safeEnd, inserted: false };
  }
  return {
    value: nextValue,
    cursor: safeStart + token.length,
    inserted: true,
  };
}

export function findMentionQuery(value, cursor) {
  const text = typeof value === 'string' ? value : '';
  const pos = Number.isInteger(cursor) ? Math.max(0, Math.min(text.length, cursor)) : text.length;
  const before = text.slice(0, pos);
  const at = before.lastIndexOf('@');
  if (at === -1) return null;
  if (at > 0 && !/\s/.test(before[at - 1])) return null;
  const query = before.slice(at + 1);
  if (/[\r\n]/.test(query)) return null;
  if (query.length > 0 && /\s/.test(query[0])) return null;
  return { start: at, end: pos, query };
}

export function filterMentionCandidates(
  others,
  query = '',
  { blockedPeers, selfId, channel = null, t = null } = {},
) {
  const q = typeof query === 'string' ? query.toLowerCase() : '';
  const groupMentions = channel ? GROUP_MENTIONS_BY_CHANNEL[channel] : null;
  const groupMatches = [];
  const seen = new Set();
  if (groupMentions?.length) {
    for (const desc of groupMentions) {
      if (q && !desc.lower.includes(q)) continue;
      seen.add(desc.lower);
      groupMatches.push({
        id: desc.id,
        name: desc.name,
        color: '',
        kind: 'group',
        groupKind: desc.groupKind,
        description: typeof t === 'function' ? t(desc.descKey) : '',
        startsWith: q ? desc.lower.startsWith(q) : true,
      });
    }
    groupMatches.sort((a, b) => (a.startsWith === b.startsWith ? 0 : a.startsWith ? -1 : 1));
  }
  const matches = [];
  if (others) {
    const entries = others instanceof Map ? others.values() : others;
    for (const peer of entries) {
      if (!peer || (selfId && peer.id === selfId)) continue;
      if (blockedPeers?.has(peer.id)) continue;
      const name = typeof peer.name === 'string' ? peer.name.trim() : '';
      if (!name) continue;
      const lower = name.toLowerCase();
      if (seen.has(lower)) continue;
      if (q && !lower.includes(q)) continue;
      seen.add(lower);
      matches.push({
        id: peer.id ?? lower,
        name,
        color: peer.color ?? '',
        startsWith: q ? lower.startsWith(q) : true,
      });
    }
    matches.sort((a, b) => {
      if (a.startsWith !== b.startsWith) return a.startsWith ? -1 : 1;
      return MENTION_COLLATOR
        ? MENTION_COLLATOR.compare(a.name, b.name)
        : a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
    });
  }
  return [
    ...groupMatches.map(({ id, name, color, kind, groupKind, description }) => ({
      id,
      name,
      color,
      kind,
      groupKind,
      description,
    })),
    ...matches.map(({ id, name, color }) => ({ id, name, color })),
  ];
}

export function applyMentionSelection(value, range, name, maxLength = CHAT_MAX_LENGTH) {
  const current = typeof value === 'string' ? value : '';
  const target = typeof name === 'string' ? name.trim() : '';
  if (!range || !target) {
    return { value: current, cursor: current.length, inserted: false };
  }
  const safeStart = Math.max(0, Math.min(current.length, range.start));
  const safeEnd = Math.max(safeStart, Math.min(current.length, range.end));
  const after = current.slice(safeEnd);
  const trailingSpace = after.startsWith(' ') ? '' : ' ';
  const mentionText = `@${target}${trailingSpace}`;
  const nextValue = current.slice(0, safeStart) + mentionText + after;
  if (nextValue.length > maxLength) {
    return { value: current, cursor: safeEnd, inserted: false };
  }
  const nextCursor = safeStart + target.length + 2;
  return {
    value: nextValue,
    cursor: Math.min(nextValue.length, nextCursor),
    inserted: true,
  };
}

function createMentionHint(doc) {
  const hint = doc.createElement('kbd');
  hint.className = 'chat-mention-hint';
  hint.setAttribute('aria-hidden', 'true');
  hint.append(doc.createTextNode('Enter'));
  return hint;
}

function findMentionHint(option) {
  if (!option?.children) return null;
  for (let i = option.children.length - 1; i >= 0; i -= 1) {
    const child = option.children[i];
    if (
      child?.className === 'chat-mention-hint' ||
      child?.classList?.contains?.('chat-mention-hint')
    ) {
      return child;
    }
  }
  return null;
}

function setMentionOptionActive(option, active) {
  const isGroup =
    option.classList?.contains?.('chat-mention-option-group') ||
    (typeof option.className === 'string' &&
      option.className.split(/\s+/).includes('chat-mention-option-group'));
  const base = isGroup ? 'chat-mention-option chat-mention-option-group' : 'chat-mention-option';
  option.className = active ? `${base} is-active` : base;
  option.setAttribute('aria-selected', String(active));
}

export function renderMentionSuggestions(popover, candidates, activeIndex = 0, doc = document) {
  if (!popover) return '';
  popover.replaceChildren();
  let activeId = '';
  for (let i = 0; i < candidates.length; i += 1) {
    const candidate = candidates[i];
    const isActive = i === activeIndex;
    const isGroup = candidate.kind === 'group';
    const option = doc.createElement('div');
    const optionId = `chat-mention-option-${i}`;
    option.id = optionId;
    const baseClass = isGroup
      ? 'chat-mention-option chat-mention-option-group'
      : 'chat-mention-option';
    option.className = isActive ? `${baseClass} is-active` : baseClass;
    option.setAttribute('role', 'option');
    option.setAttribute('aria-selected', String(isActive));
    option.dataset.mentionIndex = String(i);
    if (isGroup) {
      option.dataset.mentionGroup = candidate.groupKind ?? candidate.name;
    }
    if (isActive) activeId = optionId;

    const dot = doc.createElement('span');
    dot.className = 'chat-mention-dot';
    dot.setAttribute('aria-hidden', 'true');
    if (candidate.color) dot.style.setProperty('--avatar-color', candidate.color);

    const nameEl = doc.createElement('span');
    nameEl.className = 'chat-mention-name';
    nameEl.append(doc.createTextNode(isGroup ? `@${candidate.name}` : candidate.name));

    option.append(dot, nameEl);

    if (typeof candidate.description === 'string' && candidate.description) {
      const descEl = doc.createElement('span');
      descEl.className = 'chat-mention-desc';
      descEl.append(doc.createTextNode(candidate.description));
      option.append(descEl);
    }

    if (isActive) {
      option.append(createMentionHint(doc));
    }

    popover.append(option);
  }
  return activeId;
}

export function updateMentionActiveOption(popover, previousIndex, nextIndex, doc = document) {
  const options = popover?.children;
  if (!options || nextIndex < 0 || nextIndex >= options.length) return '';
  const nextOption = options[nextIndex];
  if (!nextOption) return '';

  const prevOption =
    previousIndex >= 0 && previousIndex < options.length ? options[previousIndex] : null;
  let hint = null;
  if (prevOption && prevOption !== nextOption) {
    setMentionOptionActive(prevOption, false);
    hint = findMentionHint(prevOption);
    if (hint) {
      if (typeof hint.remove === 'function') {
        hint.remove();
      } else if (typeof prevOption.removeChild === 'function') {
        prevOption.removeChild(hint);
      }
    }
  }

  setMentionOptionActive(nextOption, true);
  if (!findMentionHint(nextOption)) {
    nextOption.append(hint ?? createMentionHint(doc));
  }
  return nextOption.id || '';
}
