import {
  CHAT_EDIT_WINDOW_MS,
  getChatReactionLabelKey,
  QUICK_REACTION_EMOJIS,
  summarizeVisibleReactions,
} from '../shared/chat-reactions.js';
import { parseInviteSearch } from '../shared/invite.js';
import { parseRoomSearch } from '../shared/rooms.js';
import { syncToggleButton } from './audio-check-ui.js';
import { setFieldErrorState } from './field-error.js';
import {
  findAdjacentEntry,
  isFocusableElement,
  reconcileChildren,
  restoreFocusBeforeHide,
} from './focus.js';

const URL_RE = /https?:\/\/[^\s<>]+/gi;
const MENTION_COLLATOR =
  typeof Intl !== 'undefined' && typeof Intl.Collator === 'function'
    ? new Intl.Collator(undefined, { sensitivity: 'base' })
    : null;
const TRAIL_PUNCT_RE = /[.,!?;:'"»”’。，]+$/;
const WORD_RE = /[\p{L}\p{N}_]/u;
const PAIRS = { ')': '(', ']': '[', '}': '{' };
const KOREAN_HONORIFIC = '(?:님|씨)';
const KOREAN_PARTICLE =
  '(?:께서는|께서|께는|께도|께|에게는|에게도|에게만|에게서|에게|한테는|한테도|한테만|한테서|한테|이랑|하고|까지|부터|마저|조차|보다|처럼|만큼|같이|이나|이라도|라도|야말로|이에요|이세요|예요|세요|이야|이다|이네|이죠|인가요|인가|이지|은|는|이|가|을|를|의|도|만|와|과|랑|나|야|아)';
const KOREAN_SUFFIX_RE = new RegExp(
  `^(?:${KOREAN_HONORIFIC}${KOREAN_PARTICLE}?|이${KOREAN_PARTICLE}|${KOREAN_PARTICLE})(?=$|[^\\p{L}\\p{N}_])`,
  'u',
);

const isWord = (ch) => Boolean(ch) && WORD_RE.test(ch);

function isMentionBoundary(text, end) {
  if (end >= text.length || !isWord(text[end])) return true;
  return KOREAN_SUFFIX_RE.test(text.slice(end));
}

function trimUrl(raw) {
  let s = raw;
  while (s) {
    const m = s.match(TRAIL_PUNCT_RE);
    if (m) {
      s = s.slice(0, -m[0].length);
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

function safeHref(raw) {
  try {
    const u = new URL(raw);
    return (u.protocol === 'http:' || u.protocol === 'https:') && u.hostname ? u.href : null;
  } catch {
    return null;
  }
}

export function buildMentionNames(selfName = '', activeNames = null) {
  const selfLower = typeof selfName === 'string' ? selfName.trim().toLowerCase() : '';
  const map = new Map();
  const add = (n) => {
    const raw = typeof n === 'string' ? n : n?.name;
    if (typeof raw !== 'string') return;
    const name = raw.trim();
    const lower = name.toLowerCase();
    if (name && !map.has(lower)) map.set(lower, { name, lower, isSelf: lower === selfLower });
  };
  add(selfName);
  if (activeNames) {
    const entries = activeNames instanceof Map ? activeNames.values() : activeNames;
    for (const n of entries) add(n);
  }
  return [...map.values()].sort((a, b) => b.lower.length - a.lower.length);
}

function nextLink(text, from) {
  URL_RE.lastIndex = from;
  for (let m = URL_RE.exec(text); m; m = URL_RE.exec(text)) {
    const label = trimUrl(m[0]);
    const href = label && safeHref(label);
    if (href)
      return { start: m.index, end: m.index + label.length, token: { type: 'link', href, label } };
  }
  return null;
}

function nextMention(text, lower, from, names) {
  if (!names.length) return null;
  for (let at = text.indexOf('@', from); at !== -1; at = text.indexOf('@', at + 1)) {
    if (isWord(text[at - 1])) continue;
    for (const c of names) {
      const end = at + 1 + c.lower.length;
      if (lower.startsWith(c.lower, at + 1) && isMentionBoundary(text, end)) {
        return {
          start: at,
          end,
          token: {
            type: 'mention',
            value: text.slice(at, end),
            targetName: c.name,
            isSelf: c.isSelf,
          },
        };
      }
    }
  }
  return null;
}

const MD_MAX_DEPTH = 4;
const MD_EMPTY_STAR_RE = /^[\s*]+$/;
const MD_EMPTY_TILDE_RE = /^[\s~]+$/;

function nextCode(text, from) {
  let cursor = from;
  while (cursor < text.length) {
    const open = text.indexOf('`', cursor);
    if (open === -1) return null;
    const close = text.indexOf('`', open + 1);
    if (close === -1) return null;
    const value = text.slice(open + 1, close);
    if (value.trim()) {
      return { start: open, end: close + 1, token: { type: 'code', value } };
    }
    cursor = close + 1;
  }
  return null;
}

function findClosingDelimiter(text, from, marker, markerChar) {
  const len = marker.length;
  let i = from;
  while (i <= text.length - len) {
    if (text[i] === '`') {
      const codeClose = text.indexOf('`', i + 1);
      if (codeClose !== -1 && text.slice(i + 1, codeClose).trim()) {
        i = codeClose + 1;
        continue;
      }
    }
    if (text.startsWith(marker, i)) {
      if (len === 1) {
        if (text[i - 1] !== markerChar && text[i + 1] !== markerChar && !/\s/.test(text[i - 1])) {
          return i;
        }
      } else {
        let close = i;
        while (text[close + len] === markerChar) close += 1;
        if (!/\s/.test(text[close - 1])) {
          return close;
        }
        i = close + len;
        continue;
      }
    }
    i += 1;
  }
  return -1;
}

function nextDelimited(text, from, marker, type) {
  const len = marker.length;
  const markerChar = marker[0];
  const emptyRe = markerChar === '*' ? MD_EMPTY_STAR_RE : MD_EMPTY_TILDE_RE;
  let cursor = from;

  while (cursor <= text.length - len * 2) {
    const open = text.indexOf(marker, cursor);
    if (open === -1) return null;
    if (len === 1 && (text[open - 1] === markerChar || text[open + 1] === markerChar)) {
      cursor = open + 1;
      continue;
    }
    if (len === 2 && markerChar === '~' && (text[open - 1] === '~' || text[open + 2] === '~')) {
      cursor = open + 1;
      continue;
    }
    const contentStart = open + len;
    if (contentStart >= text.length || /\s/.test(text[contentStart])) {
      cursor = open + 1;
      continue;
    }
    const close = findClosingDelimiter(text, contentStart + 1, marker, markerChar);
    if (close === -1) {
      cursor = open + len;
      continue;
    }
    const inner = text.slice(contentStart, close);
    if (!inner || emptyRe.test(inner)) {
      cursor = close + len;
      continue;
    }
    return {
      start: open,
      end: close + len,
      type,
      inner,
    };
  }
  return null;
}

function pickEarliestMatch(candidates) {
  let best = null;
  for (const candidate of candidates) {
    if (!candidate) continue;
    if (!best || candidate.start < best.start) {
      best = candidate;
    }
  }
  return best;
}

function tokenizeSegment(input, names, activeMarks, depth) {
  const canMention = Boolean(names && names.length > 0);
  const lower = canMention ? input.toLowerCase() : '';
  const canNest = depth < MD_MAX_DEPTH;
  const allowStrong = canNest && !activeMarks.has('strong');
  const allowEm = canNest && !activeMarks.has('em');
  const allowDel = canNest && !activeMarks.has('del');

  const tokens = [];
  let hasSelfMention = false;
  let hasMention = false;
  let hasLink = false;
  let pos = 0;

  let code = input.includes('`') ? nextCode(input, 0) : null;
  let link = nextLink(input, 0);
  let mention = canMention ? nextMention(input, lower, 0, names) : null;
  let strong = allowStrong && input.includes('**') ? nextDelimited(input, 0, '**', 'strong') : null;
  let em = allowEm && input.includes('*') ? nextDelimited(input, 0, '*', 'em') : null;
  let del = allowDel && input.includes('~~') ? nextDelimited(input, 0, '~~', 'del') : null;

  while (pos < input.length) {
    if (code && code.start < pos) code = nextCode(input, pos);
    if (link && link.start < pos) link = nextLink(input, pos);
    if (mention && mention.start < pos) mention = nextMention(input, lower, pos, names);
    if (strong && strong.start < pos) strong = nextDelimited(input, pos, '**', 'strong');
    if (em && em.start < pos) em = nextDelimited(input, pos, '*', 'em');
    if (del && del.start < pos) del = nextDelimited(input, pos, '~~', 'del');

    const pick = pickEarliestMatch([code, link, mention, strong, em, del]);
    if (!pick) {
      tokens.push({ type: 'text', value: input.slice(pos) });
      break;
    }
    if (pick.start > pos) {
      tokens.push({ type: 'text', value: input.slice(pos, pick.start) });
    }

    if (pick.token) {
      tokens.push(pick.token);
      pos = pick.end;
      if (pick.token.type === 'code') {
        code = pos < input.length ? nextCode(input, pos) : null;
      } else if (pick.token.type === 'link') {
        hasLink = true;
        link = pos < input.length ? nextLink(input, pos) : null;
      } else {
        hasMention = true;
        if (pick.token.isSelf) hasSelfMention = true;
        mention = pos < input.length ? nextMention(input, lower, pos, names) : null;
      }
    } else {
      const nextMarks = new Set(activeMarks);
      nextMarks.add(pick.type);
      const nested = tokenizeSegment(pick.inner, names, nextMarks, depth + 1);
      tokens.push({ type: pick.type, children: nested.tokens });
      if (nested.hasLink) hasLink = true;
      if (nested.hasMention) hasMention = true;
      if (nested.hasSelfMention) hasSelfMention = true;
      pos = pick.end;
      if (pick.type === 'strong') {
        strong = pos < input.length ? nextDelimited(input, pos, '**', 'strong') : null;
      } else if (pick.type === 'em') {
        em = pos < input.length ? nextDelimited(input, pos, '*', 'em') : null;
      } else {
        del = pos < input.length ? nextDelimited(input, pos, '~~', 'del') : null;
      }
    }
  }

  return { tokens, hasSelfMention, hasMention, hasLink };
}

export function tokenizeChatText(
  text,
  { selfName = '', activeNames = [], mentionNames = null } = {},
) {
  const input = typeof text === 'string' ? text : '';
  if (!input) return { tokens: [], hasSelfMention: false, hasMention: false, hasLink: false };
  const hasAt = input.includes('@');
  const names = hasAt
    ? Array.isArray(mentionNames)
      ? mentionNames
      : buildMentionNames(selfName, activeNames)
    : null;
  return tokenizeSegment(input, names, new Set(), 0);
}

const MD_CONTAINER_TAGS = {
  strong: { tag: 'strong', className: 'chat-md-strong' },
  em: { tag: 'em', className: 'chat-md-em' },
  del: { tag: 'del', className: 'chat-md-del' },
};

function appendChatTokens(parent, tokens, doc) {
  for (const tok of tokens) {
    if (tok.type === 'link') {
      const a = doc.createElement('a');
      a.className = 'chat-link';
      a.href = tok.href;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.append(doc.createTextNode(tok.label));
      parent.append(a);
    } else if (tok.type === 'mention') {
      const span = doc.createElement('span');
      span.className = tok.isSelf ? 'chat-mention chat-mention-self' : 'chat-mention';
      span.dataset.mentionSelf = String(Boolean(tok.isSelf));
      span.append(doc.createTextNode(tok.value));
      parent.append(span);
    } else if (tok.type === 'code') {
      const code = doc.createElement('code');
      code.className = 'chat-md-code';
      code.append(doc.createTextNode(tok.value));
      parent.append(code);
    } else if (MD_CONTAINER_TAGS[tok.type]) {
      const spec = MD_CONTAINER_TAGS[tok.type];
      const el = doc.createElement(spec.tag);
      el.className = spec.className;
      appendChatTokens(el, tok.children ?? [], doc);
      parent.append(el);
    } else if (tok.value) {
      parent.append(doc.createTextNode(tok.value));
    }
  }
}

export function renderChatTokens(tokens, doc = document) {
  const frag = doc.createDocumentFragment();
  appendChatTokens(frag, tokens, doc);
  return frag;
}

export function resolveChatLandmarkWarp(
  event,
  { origin, pathname = '/', activeRoomId, validSpotIds = null } = {},
) {
  if (!event || event.defaultPrevented) return null;
  if (event.button !== undefined && event.button !== 0) return null;
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return null;
  const rawTarget = event.target;
  const targetEl = rawTarget?.nodeType === 3 ? rawTarget.parentElement : rawTarget;
  const link = targetEl?.closest?.('a.chat-link');
  if (!link) return null;
  const href = link.getAttribute?.('href') || link.href;
  if (!href || !origin || !activeRoomId) return null;
  let parsed;
  try {
    parsed = new URL(href, origin);
  } catch {
    return null;
  }
  if (parsed.origin !== origin || parsed.pathname !== pathname) return null;
  const room = parseRoomSearch(parsed.search);
  if (room.invalid || room.roomId !== activeRoomId) return null;
  const invite = parseInviteSearch(parsed.search);
  if (!invite?.spotId) return null;
  if (validSpotIds && !validSpotIds.has(invite.spotId)) return null;
  return { spotId: invite.spotId };
}

function resolveEmojiLabel(emoji, t) {
  const labelKey = getChatReactionLabelKey(emoji);
  if (!labelKey || typeof t !== 'function') return emoji;
  const localized = t(labelKey);
  return localized && localized !== labelKey ? localized : emoji;
}

function findDirectChildByClass(parent, className) {
  if (!parent?.children) return null;
  for (let i = 0; i < parent.children.length; i += 1) {
    const child = parent.children[i];
    if (!child) continue;
    if (child.className === className) return child;
    if (typeof child.classList?.contains === 'function') {
      if (child.classList.contains(className)) return child;
    } else if (
      typeof child.className === 'string' &&
      ` ${child.className} `.includes(` ${className} `)
    ) {
      return child;
    }
  }
  return null;
}

function isPressedAttr(el) {
  if (typeof el?.getAttribute === 'function') {
    return el.getAttribute('aria-pressed') === 'true';
  }
  return el?.attributes?.['aria-pressed'] === 'true';
}

function formatReactionPillAria(emoji, count, selfReacted, t) {
  if (typeof t !== 'function') return `${emoji} ${count}`;
  const emojiLabel = resolveEmojiLabel(emoji, t);
  const key =
    count === 1
      ? selfReacted
        ? 'chat.reactPillSingleActiveAria'
        : 'chat.reactPillSingleAria'
      : selfReacted
        ? 'chat.reactPillActiveAria'
        : 'chat.reactPillAria';
  return t(key, { emoji: emojiLabel, count });
}

function formatReactionTooltip(
  { count, selfReacted, peerIds = [] },
  { selfId, selfName, others, t },
) {
  const unknownVisitor = typeof t === 'function' ? t('chat.reactionUnknownVisitor') : 'Visitor';
  const trimmedSelfName = typeof selfName === 'string' ? selfName.trim() : '';
  const names = [];
  const seenIds = new Set();
  for (const peerId of peerIds) {
    if (typeof peerId !== 'string' || !peerId || seenIds.has(peerId)) continue;
    seenIds.add(peerId);
    if (selfId && peerId === selfId) {
      names.push(trimmedSelfName || unknownVisitor);
    } else {
      const peer = others instanceof Map ? others.get(peerId) : others?.[peerId];
      const peerName = typeof peer?.name === 'string' ? peer.name.trim() : '';
      names.push(peerName || unknownVisitor);
    }
  }
  if (names.length === 0 && selfReacted) {
    names.push(trimmedSelfName || unknownVisitor);
  }
  const remaining = Math.max(0, count - names.length);
  if (remaining > 0) {
    if (names.length === 0) {
      if (remaining === 1) return unknownVisitor;
      return typeof t === 'function'
        ? t('chat.reactionVisitorsCount', { count: remaining })
        : `${remaining} visitors`;
    }
    const joined = names.join(', ');
    if (typeof t === 'function') {
      return t(
        remaining === 1 ? 'chat.reactionTooltipMoreSingle' : 'chat.reactionTooltipMorePlural',
        { names: joined, count: remaining },
      );
    }
    return `${joined} +${remaining}`;
  }
  return names.join(', ');
}

const pillReactHandlers = new WeakMap();

function findMatchingQuickReactBtn(reactBar, emoji) {
  if (!reactBar?.children || !emoji) return null;
  for (const btn of reactBar.children) {
    if (btn?.dataset?.reactEmoji === emoji) return btn;
  }
  return null;
}

function findReactionFallbackTarget(line, reactBar, emoji, doc) {
  const isReactOpen = Boolean(line?.classList?.contains?.('is-react-open'));
  const matchingQuickBtn = findMatchingQuickReactBtn(reactBar, emoji);
  const trigger =
    line?.querySelector?.('.chat-react-trigger') ??
    line?.querySelectorAll?.('.chat-react-trigger')?.[0] ??
    null;
  const candidates = isReactOpen
    ? [matchingQuickBtn, trigger, line?.parentNode ?? null]
    : [trigger, matchingQuickBtn, line?.parentNode ?? null];
  for (const candidate of candidates) {
    if (!candidate || typeof candidate.focus !== 'function') continue;
    if (candidate === matchingQuickBtn && !isReactOpen) {
      // Avoid focusing a hidden quick-react button when the bar is closed in a real browser
      const view = doc?.defaultView ?? (typeof window !== 'undefined' ? window : null);
      if (typeof view?.getComputedStyle === 'function' && !isFocusableElement(candidate, doc)) {
        continue;
      }
      if (trigger && typeof trigger.focus === 'function') continue;
    }
    if (isFocusableElement(candidate, doc)) {
      return candidate;
    }
  }
  return null;
}

export function syncChatLineReactions(line, reactions, ctx = {}) {
  const messageId = line?.dataset?.messageId ?? '';
  if (!messageId) return;
  const {
    t,
    onReact,
    selfId = '',
    selfName = '',
    others = null,
    blockedPeers = null,
    doc = document,
  } = ctx;
  const summary = summarizeVisibleReactions(reactions, { blockedPeers });
  const selfReactedSet = new Set();
  for (const item of summary) {
    if (item.selfReacted) selfReactedSet.add(item.emoji);
  }

  const reactBar = findDirectChildByClass(line, 'chat-react-bar');
  if (reactBar?.children) {
    for (const btn of reactBar.children) {
      const emoji = btn.dataset?.reactEmoji ?? '';
      if (!emoji) continue;
      const active = selfReactedSet.has(emoji);
      const pressed = String(active);
      if (btn.getAttribute?.('aria-pressed') !== pressed) {
        btn.setAttribute('aria-pressed', pressed);
      }
      const nextClassName = active
        ? 'chat-react-btn target-min is-self'
        : 'chat-react-btn target-min';
      if (btn.className !== nextClassName) {
        btn.className = nextClassName;
      }
      const emojiLabel = resolveEmojiLabel(emoji, t);
      const nextAriaLabel =
        typeof t === 'function'
          ? t(active ? 'chat.reactRemoveAria' : 'chat.reactAddAria', { emoji: emojiLabel })
          : emoji;
      if (btn.getAttribute?.('aria-label') !== nextAriaLabel) {
        btn.setAttribute('aria-label', nextAriaLabel);
      }
    }
  }

  let pillsEl = findDirectChildByClass(line, 'chat-reactions');
  if (!pillsEl) {
    pillsEl = doc.createElement('div');
    pillsEl.className = 'chat-reactions';
    line.append(pillsEl);
  }

  const existingPills = new Map();
  const previousKeys = [];
  const currentChildren = pillsEl.children ?? pillsEl.childNodes ?? [];
  for (const child of currentChildren) {
    const emoji = child?.dataset?.reactEmoji ?? '';
    if (!emoji || existingPills.has(emoji)) continue;
    existingPills.set(emoji, child);
    previousKeys.push(emoji);
  }

  const activeEl = doc?.activeElement ?? null;
  let focusedEmoji = null;
  if (activeEl) {
    for (const [emoji, pill] of existingPills) {
      if (activeEl === pill || (typeof pill.contains === 'function' && pill.contains(activeEl))) {
        focusedEmoji = emoji;
        break;
      }
    }
  }

  if (summary.length === 0) {
    if (focusedEmoji !== null) {
      const fallback = findReactionFallbackTarget(line, reactBar, focusedEmoji, doc);
      fallback?.focus?.({ preventScroll: true });
    }
    if (currentChildren.length > 0) {
      reconcileChildren(pillsEl, [], doc);
    }
    if (!pillsEl.hidden) {
      pillsEl.hidden = true;
    }
    return;
  }

  if (pillsEl.hidden) {
    pillsEl.hidden = false;
  }
  const desiredPills = [];
  const nextMap = new Map();
  for (const { emoji, count, selfReacted, peerIds } of summary) {
    const countText = String(count);
    let pill = existingPills.get(emoji) ?? null;
    if (!pill) {
      pill = doc.createElement('button');
      pill.type = 'button';
      pill.dataset.reactEmoji = emoji;

      const emojiSpan = doc.createElement('span');
      emojiSpan.className = 'chat-reaction-emoji';
      emojiSpan.setAttribute('aria-hidden', 'true');
      emojiSpan.append(doc.createTextNode(emoji));

      const countSpan = doc.createElement('span');
      countSpan.className = 'chat-reaction-count';
      countSpan.append(doc.createTextNode(countText));

      pill.append(emojiSpan, countSpan);
      pill.addEventListener('click', (event) => {
        event?.stopPropagation?.();
        const handler = pillReactHandlers.get(pill);
        handler?.onReact?.(handler.messageId, handler.emoji);
      });
    } else {
      const countSpan = findDirectChildByClass(pill, 'chat-reaction-count');
      if (countSpan) {
        if (countSpan.textContent !== countText) {
          countSpan.textContent = countText;
        }
        if (countSpan.children?.[0]?.nodeType === 3) {
          countSpan.children[0].text = countText;
          countSpan.children[0].textContent = countText;
        }
      }
    }

    pillReactHandlers.set(pill, { messageId, emoji, onReact });
    const nextPillClass = selfReacted
      ? 'chat-reaction-pill target-min is-self'
      : 'chat-reaction-pill target-min';
    if (pill.className !== nextPillClass) {
      pill.className = nextPillClass;
    }
    if (pill.dataset.reactCount !== countText) {
      pill.dataset.reactCount = countText;
    }
    const pressed = String(selfReacted);
    if (pill.getAttribute?.('aria-pressed') !== pressed) {
      pill.setAttribute('aria-pressed', pressed);
    }
    const nextPillAria = formatReactionPillAria(emoji, count, selfReacted, t);
    if (pill.getAttribute?.('aria-label') !== nextPillAria) {
      pill.setAttribute('aria-label', nextPillAria);
    }
    const tooltip = formatReactionTooltip(
      { count, selfReacted, peerIds },
      { selfId, selfName, others, t },
    );
    if (tooltip) {
      if (pill.title !== tooltip) pill.title = tooltip;
      if (pill.getAttribute?.('title') !== tooltip) pill.setAttribute?.('title', tooltip);
    } else {
      if (pill.title) pill.title = '';
      if (pill.getAttribute?.('title') != null) pill.removeAttribute?.('title');
    }

    desiredPills.push(pill);
    nextMap.set(emoji, pill);
  }

  reconcileChildren(pillsEl, desiredPills, doc);

  if (focusedEmoji !== null) {
    const keptPill = nextMap.get(focusedEmoji) ?? null;
    if (keptPill) {
      if (doc?.activeElement !== keptPill && typeof keptPill.focus === 'function') {
        keptPill.focus({ preventScroll: true });
      }
    } else {
      const adjacentPill = findAdjacentEntry(previousKeys, focusedEmoji, nextMap);
      const target = adjacentPill ?? findReactionFallbackTarget(line, reactBar, focusedEmoji, doc);
      target?.focus?.({ preventScroll: true });
    }
  }
}

function createReactTriggerIcon(doc) {
  if (typeof doc?.createElementNS !== 'function') {
    return doc.createTextNode('+');
  }
  const svgNs = 'http://www.w3.org/2000/svg';
  const svg = doc.createElementNS(svgNs, 'svg');
  svg.setAttribute('viewBox', '0 0 20 20');
  svg.setAttribute('width', '14');
  svg.setAttribute('height', '14');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.7');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');

  const face = doc.createElementNS(svgNs, 'path');
  face.setAttribute('d', 'M17.2 10.8a7.4 7.4 0 1 1-8-8');
  const smile = doc.createElementNS(svgNs, 'path');
  smile.setAttribute('d', 'M7.2 11.8a3.2 3.2 0 0 0 5.4 0');
  const leftEye = doc.createElementNS(svgNs, 'circle');
  leftEye.setAttribute('cx', '7.6');
  leftEye.setAttribute('cy', '8.6');
  leftEye.setAttribute('r', '0.75');
  leftEye.setAttribute('fill', 'currentColor');
  leftEye.setAttribute('stroke', 'none');
  const rightEye = doc.createElementNS(svgNs, 'circle');
  rightEye.setAttribute('cx', '12.2');
  rightEye.setAttribute('cy', '8.6');
  rightEye.setAttribute('r', '0.75');
  rightEye.setAttribute('fill', 'currentColor');
  rightEye.setAttribute('stroke', 'none');
  const plusV = doc.createElementNS(svgNs, 'path');
  plusV.setAttribute('d', 'M15.2 2.4v4.4');
  const plusH = doc.createElementNS(svgNs, 'path');
  plusH.setAttribute('d', 'M13 4.6h4.4');

  svg.append(face, smile, leftEye, rightEye, plusV, plusH);
  return svg;
}

function appendChatChannelBadge(line, container, { dm, scope, to, toName, id, selfId, t, doc }) {
  if (dm) {
    line.classList.add('chat-dm');
    line.dataset.dm = 'true';
    if (to) line.dataset.to = String(to);
    const badge = doc.createElement('span');
    badge.className = 'chat-dm-badge';
    if (selfId && id === selfId) {
      badge.dataset.dmDir = 'out';
      badge.dataset.dmPeer = toName ?? '';
      badge.textContent = t('chat.dmBadgeTo', { name: toName ?? '' });
    } else {
      badge.dataset.dmDir = 'in';
      badge.textContent = t('chat.dmBadgeFrom');
    }
    container.append(badge);
  } else if (scope === 'nearby') {
    line.classList.add('chat-nearby');
    line.dataset.scope = 'nearby';
    const badge = doc.createElement('span');
    badge.className = 'chat-nearby-badge';
    badge.textContent = t('chat.nearbyBadge');
    container.append(badge);
  }
}

function formatReplyQuoteVisibleLabel(name, text) {
  const author = typeof name === 'string' ? name : '';
  const snippet = typeof text === 'string' ? text : '';
  return author ? `${author} ${snippet}`.trim() : snippet;
}

function makeChatEditErrorId(messageId) {
  const safe = String(messageId ?? '').replace(
    /[^A-Za-z0-9_-]/g,
    (ch) => `_${ch.codePointAt(0).toString(16)}_`,
  );
  return `chat-edit-error-${safe || 'msg'}`;
}

export function setChatEditError(input, errorEl, message, errorKey = null, announcer = null) {
  if (errorEl) {
    if (message && errorKey) errorEl.dataset.errorKey = errorKey;
    else delete errorEl.dataset.errorKey;
  }
  setFieldErrorState({ input, errorEl, message: message || null, announcer });
}

export function populateChatLine(line, payload, ctx) {
  const {
    messageId,
    id,
    name,
    color,
    text,
    timestamp,
    dm = false,
    to,
    toName,
    scope = 'room',
    reactions = null,
    replyTo = null,
    editedAt = null,
    deleted = false,
    deletedByHost = false,
    attachment = null,
    isRemoteLive = false,
  } = payload;
  const {
    selfId,
    selfName = '',
    others,
    mentionNames = null,
    blockedPeers,
    isHost = false,
    canModerate = isHost,
    isMessagePinned = null,
    now = Date.now(),
    editWindowMs = CHAT_EDIT_WINDOW_MS,
    t,
    formatChatTime,
    onReply,
    onQuoteReply,
    onJumpToMessage,
    onTogglePin,
    onReplyUnavailable,
    onFeedback,
    onReact,
    onEdit,
    onDelete,
    renderAttachment,
    announcer = null,
    doc = document,
  } = ctx;

  line.replaceChildren();
  line.className = '';
  delete line.dataset.dm;
  delete line.dataset.to;
  delete line.dataset.scope;
  delete line.dataset.deleted;
  delete line.dataset.deletedByHost;
  delete line.dataset.editing;
  if (typeof messageId === 'string' && messageId) {
    line.dataset.messageId = messageId;
  } else {
    delete line.dataset.messageId;
  }
  line.dataset.channel = dm ? 'dm' : scope === 'nearby' ? 'nearby' : 'room';

  const timeEl = doc.createElement('time');
  timeEl.className = 'chat-time';
  timeEl.dateTime = new Date(timestamp).toISOString();
  timeEl.dataset.ts = String(timestamp);
  timeEl.textContent = formatChatTime(timestamp);

  if (deleted) {
    line.classList.add('chat-deleted');
    if (deletedByHost) line.classList.add('chat-deleted-host');
    line.dataset.deleted = 'true';
    line.dataset.deletedByHost = String(Boolean(deletedByHost));
    line.append(timeEl);
    appendChatChannelBadge(line, line, { dm, scope, to, toName, id, selfId, t, doc });
    const tombstone = doc.createElement('span');
    tombstone.className = 'chat-tombstone';
    tombstone.dataset.deletedByHost = String(Boolean(deletedByHost));
    tombstone.textContent = t(deletedByHost ? 'chat.deletedByHost' : 'chat.deletedByAuthor');
    line.append(tombstone);
    return { tokens: [], hasSelfMention: false, hasMention: false, hasLink: false };
  }

  const isIncomingDm = Boolean(dm && (!selfId || id !== selfId));
  const hasMessageId = typeof messageId === 'string' && Boolean(messageId);
  const useInlineRow = isIncomingDm || hasMessageId;
  const contentContainer = useInlineRow ? doc.createElement('div') : line;
  if (useInlineRow) contentContainer.className = 'chat-line-body';

  if (
    replyTo &&
    typeof replyTo === 'object' &&
    typeof replyTo.messageId === 'string' &&
    replyTo.messageId
  ) {
    const isQuoteDeleted = Boolean(replyTo.deleted);
    const quoteBtn = doc.createElement('button');
    quoteBtn.type = 'button';
    quoteBtn.className = isQuoteDeleted
      ? 'chat-reply-quote target-min is-deleted'
      : 'chat-reply-quote target-min';
    quoteBtn.dataset.replyToId = replyTo.messageId;
    quoteBtn.dataset.replyToDeleted = String(isQuoteDeleted);
    quoteBtn.dataset.replyToName = replyTo.name ?? '';
    quoteBtn.dataset.replyToText = isQuoteDeleted ? '' : (replyTo.text ?? '');
    if (!isQuoteDeleted) {
      const visibleLabel = formatReplyQuoteVisibleLabel(replyTo.name, replyTo.text);
      quoteBtn.setAttribute('aria-label', t('chat.quoteJumpAria', { label: visibleLabel }));
    }
    if (!isQuoteDeleted && replyTo.name) {
      const quoteAuthor = doc.createElement('span');
      quoteAuthor.className = 'chat-reply-quote-author';
      quoteAuthor.textContent = replyTo.name;
      quoteBtn.append(quoteAuthor);
    }
    const quoteText = doc.createElement('span');
    quoteText.className = 'chat-reply-quote-text';
    quoteText.textContent = isQuoteDeleted ? t('chat.replyDeleted') : (replyTo.text ?? '');
    quoteBtn.append(quoteText);
    quoteBtn.addEventListener('click', (event) => {
      event?.stopPropagation?.();
      onJumpToMessage?.(replyTo.messageId, { deleted: isQuoteDeleted });
    });
    contentContainer.append(quoteBtn);
  }

  contentContainer.append(timeEl);
  appendChatChannelBadge(line, contentContainer, { dm, scope, to, toName, id, selfId, t, doc });

  const handleIncomingDmReply = () => {
    if (id && blockedPeers?.has(id)) {
      onReplyUnavailable?.('blocked', { id, name });
      return;
    }
    if (!id || !others?.has(id)) {
      onReplyUnavailable?.('offline', { id, name });
      return;
    }
    onReply?.(id);
  };

  if (isIncomingDm) {
    line.classList.add('chat-dm-in');
    const authorBtn = doc.createElement('button');
    authorBtn.type = 'button';
    authorBtn.className = 'chat-author-btn';
    authorBtn.dataset.dmSenderId = id ?? '';
    authorBtn.dataset.dmSenderName = name ?? '';
    authorBtn.setAttribute('aria-label', t('chat.replyAria', { name: name ?? '' }));
    authorBtn.style.setProperty('--avatar-color', color);
    authorBtn.append(doc.createTextNode(name ?? ''));
    authorBtn.addEventListener('click', handleIncomingDmReply);
    contentContainer.append(authorBtn, doc.createTextNode(': '));
  } else {
    const author = doc.createElement('strong');
    author.textContent = name;
    author.style.setProperty('--avatar-color', color);
    contentContainer.append(author, doc.createTextNode(': '));
  }

  const input = typeof text === 'string' ? text : '';
  const formatted = Array.isArray(mentionNames)
    ? tokenizeChatText(input, { mentionNames })
    : input.includes('@')
      ? tokenizeChatText(input, { mentionNames: buildMentionNames(selfName, others) })
      : tokenizeChatText(input);
  if (input) {
    contentContainer.append(renderChatTokens(formatted.tokens, doc));
  }

  if (Number.isFinite(editedAt)) {
    const editedBadge = doc.createElement('span');
    editedBadge.className = 'chat-edited-badge';
    editedBadge.textContent = t('chat.editedBadge');
    contentContainer.append(doc.createTextNode(' '), editedBadge);
  }

  if (
    typeof attachment?.assetId === 'string' &&
    attachment.assetId &&
    typeof attachment.url === 'string' &&
    attachment.url.startsWith('/api/rooms/') &&
    typeof renderAttachment === 'function'
  ) {
    renderAttachment(contentContainer, { ...payload, timestamp, attachment }, doc);
  }

  let actionsContainer = null;
  let reactTrigger = null;
  if (useInlineRow) {
    actionsContainer = doc.createElement('div');
    actionsContainer.className = 'chat-line-actions';
    const canQuoteReply = Boolean(hasMessageId && typeof onQuoteReply === 'function');
    if (isIncomingDm || canQuoteReply) {
      const replyBtn = doc.createElement('button');
      replyBtn.type = 'button';
      replyBtn.className = 'chat-reply-btn target-min';
      replyBtn.dataset.dmSenderId = id ?? '';
      replyBtn.dataset.dmSenderName = name ?? '';
      replyBtn.textContent = t('chat.reply');
      replyBtn.setAttribute('aria-label', t('chat.replyAria', { name: name ?? '' }));
      replyBtn.addEventListener('click', (event) => {
        event?.stopPropagation?.();
        if (isIncomingDm) {
          if (id && blockedPeers?.has(id)) {
            onReplyUnavailable?.('blocked', { id, name });
            return;
          }
          if (!id || !others?.has(id)) {
            onReplyUnavailable?.('offline', { id, name });
            return;
          }
          if (canQuoteReply) {
            onQuoteReply(payload);
            return;
          }
          onReply?.(id);
          return;
        }
        onQuoteReply(payload);
      });
      actionsContainer.append(replyBtn);
    }
    if (hasMessageId) {
      reactTrigger = doc.createElement('button');
      reactTrigger.type = 'button';
      reactTrigger.className = 'chat-react-trigger target-min';
      reactTrigger.setAttribute('aria-expanded', 'false');
      const triggerLabel = typeof t === 'function' ? t('chat.reactTriggerAria') : 'Add reaction';
      reactTrigger.setAttribute('aria-label', triggerLabel);
      reactTrigger.setAttribute('title', triggerLabel);
      reactTrigger.append(createReactTriggerIcon(doc));
      actionsContainer.append(reactTrigger);
    }
    line.append(contentContainer, actionsContainer);
  }

  if (hasMessageId) {
    const isAuthor = Boolean(selfId && id && id === selfId);
    const isRoomChannel = !dm && scope !== 'nearby';
    const withinEditWindow = Number.isFinite(timestamp) && now - timestamp <= editWindowMs;
    const isPinned = Boolean(
      typeof isMessagePinned === 'function' ? isMessagePinned(messageId) : payload.pinned,
    );
    const canPin = Boolean(isHost && isRoomChannel && typeof onTogglePin === 'function');
    const canEdit = Boolean(isAuthor && withinEditWindow && typeof onEdit === 'function');
    const canDelete = Boolean(
      (isAuthor || (canModerate && isRoomChannel)) && typeof onDelete === 'function',
    );
    const isHostModeration = !isAuthor && canModerate && isRoomChannel;

    const reactBar = doc.createElement('div');
    reactBar.className = 'chat-react-bar';
    reactBar.setAttribute('role', 'group');
    reactBar.setAttribute(
      'aria-label',
      typeof t === 'function' ? t('chat.reactBarAria') : 'Quick reactions',
    );
    for (const emoji of QUICK_REACTION_EMOJIS) {
      const btn = doc.createElement('button');
      btn.type = 'button';
      btn.className = 'chat-react-btn target-min';
      btn.dataset.reactEmoji = emoji;
      btn.setAttribute('aria-pressed', 'false');
      btn.append(doc.createTextNode(emoji));
      btn.addEventListener('click', (event) => {
        event?.stopPropagation?.();
        if (event?.detail > 0) btn.blur?.();
        onReact?.(messageId, emoji);
        line.classList?.remove?.('is-react-open');
        reactTrigger?.setAttribute('aria-expanded', 'false');
        if (event?.detail === 0) reactTrigger?.focus?.();
      });
      reactBar.append(btn);
    }

    if (canEdit) {
      const editBtn = doc.createElement('button');
      editBtn.type = 'button';
      editBtn.className = 'chat-edit-btn target-min';
      editBtn.textContent = t('chat.edit');
      editBtn.setAttribute('aria-label', t('chat.editAria'));
      editBtn.addEventListener('click', (event) => {
        event?.stopPropagation?.();
        line.classList?.remove?.('is-react-open');
        reactTrigger?.setAttribute?.('aria-expanded', 'false');
        line.dataset.editing = 'true';
        line.classList.add('is-editing');
        const editForm = doc.createElement('form');
        editForm.className = 'chat-edit-form';

        const editInput = doc.createElement('input');
        editInput.type = 'text';
        editInput.className = 'chat-edit-input';
        editInput.maxLength = CHAT_MAX_LENGTH;
        editInput.value = input;
        editInput.setAttribute('aria-label', t('chat.editInputAria'));

        const saveBtn = doc.createElement('button');
        saveBtn.type = 'submit';
        saveBtn.className = 'chat-edit-save target-min';
        saveBtn.textContent = t('chat.editSave');

        const cancelBtn = doc.createElement('button');
        cancelBtn.type = 'button';
        cancelBtn.className = 'chat-edit-cancel target-min';
        cancelBtn.textContent = t('chat.editCancel');

        const editError = doc.createElement('p');
        editError.className = 'chat-edit-error';
        editError.id = makeChatEditErrorId(messageId);
        editError.hidden = true;

        const setErr = (msg, key = null) =>
          setChatEditError(editInput, editError, msg, key, announcer);

        const restoreLine = ({ focusEdit = false } = {}) => {
          setErr(null);
          delete line.dataset.editing;
          populateChatLine(line, { ...payload, isRemoteLive: false }, ctx);
          if (focusEdit) {
            const restoredTrigger = line.querySelectorAll?.('.chat-react-trigger')?.[0] ?? null;
            const restoredEditBtn = line.querySelectorAll?.('.chat-edit-btn')?.[0] ?? null;
            if (restoredEditBtn && isFocusableElement(restoredEditBtn, doc)) {
              restoredEditBtn.focus({ preventScroll: true });
            } else if (restoredTrigger && isFocusableElement(restoredTrigger, doc)) {
              restoredTrigger.focus({ preventScroll: true });
            }
          }
        };

        const submitEdit = () => {
          const nextText = typeof editInput.value === 'string' ? editInput.value.trim() : '';
          if (!nextText) {
            setErr(t('chat.editEmpty'), 'chat.editEmpty');
            editInput.focus?.();
            return;
          }
          if (nextText === input.trim()) {
            restoreLine({ focusEdit: true });
            return;
          }
          const result = onEdit(messageId, nextText);
          if (result === false || typeof result === 'string' || result?.ok === false) {
            line.dataset.editing = 'true';
            const errorKey = typeof result?.errorKey === 'string' ? result.errorKey : null;
            const errorMsg =
              typeof result === 'string' ? result : result?.error || (errorKey ? t(errorKey) : '');
            if (errorMsg) setErr(errorMsg, errorKey);
            editInput.focus?.();
            return;
          }
          setErr(null);
          delete line.dataset.editing;
        };

        editForm.addEventListener('submit', (submitEvent) => {
          submitEvent?.preventDefault?.();
          submitEvent?.stopPropagation?.();
          submitEdit();
        });
        editInput.addEventListener('input', () => {
          if (!editError.hidden || editInput.getAttribute?.('aria-invalid') === 'true') {
            setErr(null);
          }
        });
        editInput.addEventListener('keydown', (keyEvent) => {
          keyEvent?.stopPropagation?.();
          if (keyEvent?.key === 'Escape') {
            keyEvent?.preventDefault?.();
            restoreLine({ focusEdit: true });
          } else if (keyEvent?.key === 'Enter' && !keyEvent?.isComposing) {
            keyEvent?.preventDefault?.();
            submitEdit();
          }
        });
        cancelBtn.addEventListener('click', (cancelEvent) => {
          cancelEvent?.stopPropagation?.();
          restoreLine({ focusEdit: true });
        });

        editForm.append(editInput, saveBtn, cancelBtn, editError);
        line.replaceChildren(editForm);
        editInput.focus?.();
        editInput.select?.();
      });
      actionsContainer?.append(editBtn);
    }

    if (canPin) {
      const pinBtn = doc.createElement('button');
      pinBtn.type = 'button';
      pinBtn.className = 'chat-pin-btn target-min';
      pinBtn.dataset.pinned = String(isPinned);
      syncToggleButton(pinBtn, {
        pressed: isPinned,
        label: t('chat.pin'),
        ariaLabel: t('chat.pinAria'),
        title: t('chat.pinAria'),
      });
      pinBtn.addEventListener('click', (event) => {
        event?.stopPropagation?.();
        if (event?.detail > 0) pinBtn.blur?.();
        onTogglePin(messageId, !isPinned);
        line.classList?.remove?.('is-react-open');
        reactTrigger?.setAttribute('aria-expanded', 'false');
        if (event?.detail === 0) pinBtn.focus?.({ preventScroll: true });
      });
      actionsContainer?.append(pinBtn);
    }

    if (canDelete) {
      const deleteBtn = doc.createElement('button');
      deleteBtn.type = 'button';
      deleteBtn.className = 'chat-delete-btn target-min';
      deleteBtn.dataset.hostMod = String(isHostModeration);
      deleteBtn.textContent = t('chat.delete');
      deleteBtn.setAttribute(
        'aria-label',
        t(isHostModeration ? 'chat.deleteHostAria' : 'chat.deleteAria'),
      );
      deleteBtn.addEventListener('click', (event) => {
        event?.stopPropagation?.();
        line.classList?.remove?.('is-react-open');
        reactTrigger?.setAttribute?.('aria-expanded', 'false');
        const existingConfirm = findDirectChildByClass(line, 'chat-delete-confirm');
        if (existingConfirm) {
          existingConfirm.remove();
          deleteBtn.focus?.({ preventScroll: true });
          return;
        }
        const confirmBar = doc.createElement('div');
        confirmBar.className = 'chat-delete-confirm';
        confirmBar.setAttribute('role', 'group');

        const confirmBtn = doc.createElement('button');
        confirmBtn.type = 'button';
        confirmBtn.className = 'chat-delete-confirm-btn target-min';
        confirmBtn.textContent = t('chat.deleteConfirm');
        confirmBtn.setAttribute('aria-label', t('chat.deleteConfirmAria'));
        confirmBtn.addEventListener('click', (confirmEvent) => {
          confirmEvent?.stopPropagation?.();
          const chatLog =
            line.closest?.('#chat-log') ??
            line.parentElement ??
            line.parentNode ??
            doc.getElementById?.('chat-log') ??
            null;
          restoreFocusBeforeHide(confirmBar, {
            doc,
            candidates: [deleteBtn, reactTrigger, chatLog],
          });
          confirmBar.remove();
          onDelete(messageId);
        });

        const cancelBtn = doc.createElement('button');
        cancelBtn.type = 'button';
        cancelBtn.className = 'chat-delete-cancel-btn target-min';
        cancelBtn.textContent = t('chat.deleteCancel');
        const cancelConfirm = (cancelEvent) => {
          cancelEvent?.stopPropagation?.();
          confirmBar.remove();
          deleteBtn.focus?.({ preventScroll: true });
        };
        cancelBtn.addEventListener('click', cancelConfirm);

        const handleConfirmKeydown = (keyEvent) => {
          if (keyEvent?.key === 'Escape') {
            keyEvent?.preventDefault?.();
            cancelConfirm(keyEvent);
          }
        };
        confirmBtn.addEventListener('keydown', handleConfirmKeydown);
        cancelBtn.addEventListener('keydown', handleConfirmKeydown);

        confirmBar.append(confirmBtn, cancelBtn);
        line.append(confirmBar);
        confirmBtn.focus?.();
      });
      actionsContainer?.append(deleteBtn);
    }

    const pillsEl = doc.createElement('div');
    pillsEl.className = 'chat-reactions';
    pillsEl.hidden = true;
    line.append(reactBar, pillsEl);
    syncChatLineReactions(line, reactions, ctx);
  }

  if (isRemoteLive) onFeedback?.(formatted.hasSelfMention);
  return formatted;
}

export function findFocusableChatLineControl(
  line,
  doc = typeof document !== 'undefined' ? document : null,
) {
  if (!line || line.hidden) return null;
  const selectors = [
    '.chat-react-trigger',
    '.chat-edit-btn',
    '.chat-delete-btn',
    '.chat-pin-btn',
    '.chat-reply-btn',
    '.chat-author-btn',
    '.chat-reply-quote',
    '.chat-reaction-pill',
  ];
  for (const selector of selectors) {
    const candidate = line.querySelector?.(selector) ?? line.querySelectorAll?.(selector)?.[0];
    if (candidate && isFocusableElement(candidate, doc)) {
      return candidate;
    }
  }
  return null;
}

export function findAdjacentChatLineControl(
  chatLog,
  {
    referenceLine = null,
    previousMessageIds = null,
    focusedIndex = -1,
    doc = typeof document !== 'undefined' ? document : null,
  } = {},
) {
  if (!chatLog?.children) return null;
  const children = Array.from(chatLog.children);
  if (children.length === 0) return null;

  if (referenceLine) {
    const idx = children.indexOf(referenceLine);
    if (idx !== -1) {
      for (let i = idx + 1; i < children.length; i += 1) {
        const control = findFocusableChatLineControl(children[i], doc);
        if (control) return control;
      }
      for (let i = idx - 1; i >= 0; i -= 1) {
        const control = findFocusableChatLineControl(children[i], doc);
        if (control) return control;
      }
      return null;
    }
  }

  if (Array.isArray(previousMessageIds) && focusedIndex >= 0) {
    const nextById = new Map();
    for (const child of children) {
      const id = child?.dataset?.messageId;
      if (id) nextById.set(id, child);
    }
    for (let i = focusedIndex + 1; i < previousMessageIds.length; i += 1) {
      const line = previousMessageIds[i] ? nextById.get(previousMessageIds[i]) : null;
      const control = findFocusableChatLineControl(line, doc);
      if (control) return control;
    }
    for (let i = focusedIndex - 1; i >= 0; i -= 1) {
      const line = previousMessageIds[i] ? nextById.get(previousMessageIds[i]) : null;
      const control = findFocusableChatLineControl(line, doc);
      if (control) return control;
    }
  }

  for (const child of children) {
    if (child === referenceLine) continue;
    const control = findFocusableChatLineControl(child, doc);
    if (control) return control;
  }
  return null;
}

export function renderChatHistoryFragment(entries, ctx) {
  const doc = ctx.doc ?? document;
  const frag = doc.createDocumentFragment();
  const mentionNames = Array.isArray(ctx.mentionNames)
    ? ctx.mentionNames
    : buildMentionNames(ctx.selfName ?? '', ctx.others);
  const sharedCtx = { ...ctx, mentionNames };
  for (const payload of entries) {
    const line = doc.createElement('li');
    populateChatLine(line, payload, sharedCtx);
    frag.append(line);
  }
  return frag;
}

export function refreshChatLogLocale(chatLog, { t, formatChatTime, locale }) {
  for (const timeEl of chatLog.querySelectorAll('.chat-time[data-ts]')) {
    const ts = Number(timeEl.dataset.ts);
    if (Number.isFinite(ts)) timeEl.textContent = formatChatTime(ts, locale);
  }
  for (const badge of chatLog.querySelectorAll('.chat-dm-badge')) {
    badge.textContent =
      badge.dataset.dmDir === 'out'
        ? t('chat.dmBadgeTo', { name: badge.dataset.dmPeer ?? '' })
        : t('chat.dmBadgeFrom');
  }
  for (const badge of chatLog.querySelectorAll('.chat-nearby-badge')) {
    badge.textContent = t('chat.nearbyBadge');
  }
  for (const replyBtn of chatLog.querySelectorAll('.chat-reply-btn')) {
    const peerName = replyBtn.dataset.dmSenderName ?? '';
    replyBtn.textContent = t('chat.reply');
    replyBtn.setAttribute('aria-label', t('chat.replyAria', { name: peerName }));
  }
  for (const authorBtn of chatLog.querySelectorAll('.chat-author-btn')) {
    const peerName = authorBtn.dataset.dmSenderName ?? '';
    authorBtn.setAttribute('aria-label', t('chat.replyAria', { name: peerName }));
  }
  for (const reactTrigger of chatLog.querySelectorAll('.chat-react-trigger')) {
    const triggerLabel = t('chat.reactTriggerAria');
    reactTrigger.setAttribute('aria-label', triggerLabel);
    reactTrigger.setAttribute('title', triggerLabel);
  }
  for (const reactBar of chatLog.querySelectorAll('.chat-react-bar')) {
    reactBar.setAttribute('aria-label', t('chat.reactBarAria'));
  }
  for (const reactBtn of chatLog.querySelectorAll('.chat-react-btn')) {
    const emoji = reactBtn.dataset.reactEmoji ?? '';
    const emojiLabel = resolveEmojiLabel(emoji, t);
    const active = isPressedAttr(reactBtn);
    reactBtn.setAttribute(
      'aria-label',
      t(active ? 'chat.reactRemoveAria' : 'chat.reactAddAria', { emoji: emojiLabel }),
    );
  }
  for (const pill of chatLog.querySelectorAll('.chat-reaction-pill')) {
    const emoji = pill.dataset.reactEmoji ?? '';
    const count = Number(pill.dataset.reactCount ?? 0);
    const active = isPressedAttr(pill);
    pill.setAttribute('aria-label', formatReactionPillAria(emoji, count, active, t));
  }
  for (const tombstone of chatLog.querySelectorAll('.chat-tombstone')) {
    const byHost = tombstone.dataset?.deletedByHost === 'true';
    tombstone.textContent = t(byHost ? 'chat.deletedByHost' : 'chat.deletedByAuthor');
  }
  for (const badge of chatLog.querySelectorAll('.chat-edited-badge')) {
    badge.textContent = t('chat.editedBadge');
  }
  for (const editBtn of chatLog.querySelectorAll('.chat-edit-btn')) {
    editBtn.textContent = t('chat.edit');
    editBtn.setAttribute('aria-label', t('chat.editAria'));
  }
  for (const pinBtn of chatLog.querySelectorAll('.chat-pin-btn')) {
    const pinned = isPressedAttr(pinBtn) || pinBtn.dataset?.pinned === 'true';
    if (pinBtn.dataset) pinBtn.dataset.pinned = String(pinned);
    syncToggleButton(pinBtn, {
      pressed: pinned,
      label: t('chat.pin'),
      ariaLabel: t('chat.pinAria'),
      title: t('chat.pinAria'),
    });
  }
  for (const quoteBtn of chatLog.querySelectorAll('.chat-reply-quote')) {
    const isDeleted = quoteBtn.dataset?.replyToDeleted === 'true';
    if (isDeleted) {
      quoteBtn.removeAttribute('aria-label');
      const textEl = quoteBtn.querySelectorAll?.('.chat-reply-quote-text')?.[0];
      if (textEl) textEl.textContent = t('chat.replyDeleted');
    } else {
      const visibleLabel = formatReplyQuoteVisibleLabel(
        quoteBtn.dataset?.replyToName,
        quoteBtn.dataset?.replyToText,
      );
      quoteBtn.setAttribute('aria-label', t('chat.quoteJumpAria', { label: visibleLabel }));
    }
  }
  for (const deleteBtn of chatLog.querySelectorAll('.chat-delete-btn')) {
    const isHostMod = deleteBtn.dataset?.hostMod === 'true';
    deleteBtn.textContent = t('chat.delete');
    deleteBtn.setAttribute('aria-label', t(isHostMod ? 'chat.deleteHostAria' : 'chat.deleteAria'));
  }
  for (const editInput of chatLog.querySelectorAll('.chat-edit-input')) {
    editInput.setAttribute('aria-label', t('chat.editInputAria'));
  }
  for (const saveBtn of chatLog.querySelectorAll('.chat-edit-save')) {
    saveBtn.textContent = t('chat.editSave');
  }
  for (const cancelBtn of chatLog.querySelectorAll('.chat-edit-cancel')) {
    cancelBtn.textContent = t('chat.editCancel');
  }
  for (const editError of chatLog.querySelectorAll('.chat-edit-error')) {
    const errorKey = editError.dataset?.errorKey;
    if (!editError.hidden && errorKey) {
      editError.textContent = t(errorKey);
    }
  }
  for (const confirmBtn of chatLog.querySelectorAll('.chat-delete-confirm-btn')) {
    confirmBtn.textContent = t('chat.deleteConfirm');
    confirmBtn.setAttribute('aria-label', t('chat.deleteConfirmAria'));
  }
  for (const cancelBtn of chatLog.querySelectorAll('.chat-delete-cancel-btn')) {
    cancelBtn.textContent = t('chat.deleteCancel');
  }
}

export const CHAT_SCROLL_BOTTOM_THRESHOLD = 24;
export const CHAT_MAX_LENGTH = 280;

export function isChatNearBottom(scrollEl, threshold = CHAT_SCROLL_BOTTOM_THRESHOLD) {
  if (!scrollEl) return true;
  const remaining = scrollEl.scrollHeight - scrollEl.scrollTop - scrollEl.clientHeight;
  return remaining <= threshold;
}

export function shouldAutoScrollChat({ isNearBottom = true, isSelf = false, fromHistory = false }) {
  return Boolean(fromHistory || isSelf || isNearBottom);
}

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

export function formatTypingIndicator(entries, t) {
  if (!Array.isArray(entries) || entries.length === 0) return '';
  if (entries.length === 1) {
    const [entry] = entries;
    return entry.dm
      ? t('chat.typingSingleDm', { name: entry.name })
      : t('chat.typingSingle', { name: entry.name });
  }
  if (entries.length === 2) {
    return t('chat.typingTwo', { first: entries[0].name, second: entries[1].name });
  }
  return t('chat.typingMany', { first: entries[0].name, count: entries.length - 1 });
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

export function filterMentionCandidates(others, query = '', { blockedPeers, selfId } = {}) {
  if (!others) return [];
  const entries = others instanceof Map ? others.values() : others;
  const q = typeof query === 'string' ? query.toLowerCase() : '';
  const matches = [];
  const seen = new Set();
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
  return matches.map(({ id, name, color }) => ({ id, name, color }));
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

export function renderMentionSuggestions(popover, candidates, activeIndex = 0, doc = document) {
  if (!popover) return '';
  popover.replaceChildren();
  let activeId = '';
  for (let i = 0; i < candidates.length; i += 1) {
    const candidate = candidates[i];
    const isActive = i === activeIndex;
    const option = doc.createElement('div');
    const optionId = `chat-mention-option-${i}`;
    option.id = optionId;
    option.className = isActive ? 'chat-mention-option is-active' : 'chat-mention-option';
    option.setAttribute('role', 'option');
    option.setAttribute('aria-selected', String(isActive));
    option.dataset.mentionIndex = String(i);
    if (isActive) activeId = optionId;

    const dot = doc.createElement('span');
    dot.className = 'chat-mention-dot';
    dot.setAttribute('aria-hidden', 'true');
    if (candidate.color) dot.style.setProperty('--avatar-color', candidate.color);

    const nameEl = doc.createElement('span');
    nameEl.className = 'chat-mention-name';
    nameEl.append(doc.createTextNode(candidate.name));

    option.append(dot, nameEl);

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
    prevOption.className = 'chat-mention-option';
    prevOption.setAttribute('aria-selected', 'false');
    hint = findMentionHint(prevOption);
    if (hint) {
      if (typeof hint.remove === 'function') {
        hint.remove();
      } else if (typeof prevOption.removeChild === 'function') {
        prevOption.removeChild(hint);
      }
    }
  }

  nextOption.className = 'chat-mention-option is-active';
  nextOption.setAttribute('aria-selected', 'true');
  if (!findMentionHint(nextOption)) {
    nextOption.append(hint ?? createMentionHint(doc));
  }
  return nextOption.id || '';
}
