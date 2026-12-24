const URL_RE = /https?:\/\/[^\s<>]+/gi;
const TRAIL_PUNCT_RE = /[.,!?;:'"»”’。，]+$/;
const WORD_RE = /[\p{L}\p{N}_]/u;
const PAIRS = { ')': '(', ']': '[', '}': '{' };

const isWord = (ch) => Boolean(ch) && WORD_RE.test(ch);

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

function buildNames(selfName, activeNames) {
  const selfLower = typeof selfName === 'string' ? selfName.trim().toLowerCase() : '';
  const map = new Map();
  const add = (n) => {
    if (typeof n !== 'string') return;
    const name = n.trim();
    const lower = name.toLowerCase();
    if (name && !map.has(lower)) map.set(lower, { name, lower, isSelf: lower === selfLower });
  };
  add(selfName);
  if (activeNames) for (const n of activeNames) add(n);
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
      if (lower.startsWith(c.lower, at + 1) && !isWord(text[end])) {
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

export function tokenizeChatText(text, { selfName = '', activeNames = [] } = {}) {
  const input = typeof text === 'string' ? text : '';
  if (!input) return { tokens: [], hasSelfMention: false, hasMention: false, hasLink: false };
  const names = buildNames(selfName, activeNames);
  const lower = names.length ? input.toLowerCase() : '';
  const tokens = [];
  let hasSelfMention = false;
  let hasMention = false;
  let hasLink = false;
  let pos = 0;

  while (pos < input.length) {
    const link = nextLink(input, pos);
    const mention = nextMention(input, lower, pos, names);
    const pick =
      link && mention ? (link.start <= mention.start ? link : mention) : (link ?? mention);
    if (!pick) {
      tokens.push({ type: 'text', value: input.slice(pos) });
      break;
    }
    if (pick.start > pos) tokens.push({ type: 'text', value: input.slice(pos, pick.start) });
    tokens.push(pick.token);
    if (pick.token.type === 'link') hasLink = true;
    else {
      hasMention = true;
      if (pick.token.isSelf) hasSelfMention = true;
    }
    pos = pick.end;
  }
  return { tokens, hasSelfMention, hasMention, hasLink };
}

export function renderChatTokens(tokens, doc = document) {
  const frag = doc.createDocumentFragment();
  for (const tok of tokens) {
    if (tok.type === 'link') {
      const a = doc.createElement('a');
      a.className = 'chat-link';
      a.href = tok.href;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.append(doc.createTextNode(tok.label));
      frag.append(a);
    } else if (tok.type === 'mention') {
      const span = doc.createElement('span');
      span.className = tok.isSelf ? 'chat-mention chat-mention-self' : 'chat-mention';
      span.dataset.mentionSelf = String(Boolean(tok.isSelf));
      span.append(doc.createTextNode(tok.value));
      frag.append(span);
    } else if (tok.value) {
      frag.append(doc.createTextNode(tok.value));
    }
  }
  return frag;
}

export function populateChatLine(line, payload, ctx) {
  const {
    id,
    name,
    color,
    text,
    timestamp,
    dm = false,
    toName,
    scope = 'room',
    isRemoteLive = false,
  } = payload;
  const {
    selfId,
    selfName = '',
    others,
    blockedPeers,
    t,
    formatChatTime,
    onReply,
    onFeedback,
    doc = document,
  } = ctx;

  line.replaceChildren();
  line.className = '';
  delete line.dataset.dm;
  delete line.dataset.scope;

  const timeEl = doc.createElement('time');
  timeEl.className = 'chat-time';
  timeEl.dateTime = new Date(timestamp).toISOString();
  timeEl.dataset.ts = String(timestamp);
  timeEl.textContent = formatChatTime(timestamp);

  const isIncomingDm = Boolean(dm && (!selfId || id !== selfId));
  const contentContainer = isIncomingDm ? doc.createElement('div') : line;
  if (isIncomingDm) contentContainer.className = 'chat-line-body';
  contentContainer.append(timeEl);

  if (dm) {
    line.classList.add('chat-dm');
    line.dataset.dm = 'true';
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
    contentContainer.append(badge);
  } else if (scope === 'nearby') {
    line.classList.add('chat-nearby');
    line.dataset.scope = 'nearby';
    const badge = doc.createElement('span');
    badge.className = 'chat-nearby-badge';
    badge.textContent = t('chat.nearbyBadge');
    contentContainer.append(badge);
  }

  const handleIncomingDmReply = () => {
    if (!id || !others?.has(id) || blockedPeers?.has(id)) return;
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

  const activeNames = [];
  if (others) {
    for (const peer of others.values()) {
      if (peer?.name) activeNames.push(peer.name);
    }
  }
  const formatted = tokenizeChatText(text, { selfName, activeNames });
  contentContainer.append(renderChatTokens(formatted.tokens, doc));

  if (isIncomingDm) {
    const replyBtn = doc.createElement('button');
    replyBtn.type = 'button';
    replyBtn.className = 'chat-reply-btn';
    replyBtn.dataset.dmSenderId = id ?? '';
    replyBtn.dataset.dmSenderName = name ?? '';
    replyBtn.textContent = t('chat.reply');
    replyBtn.setAttribute('aria-label', t('chat.replyAria', { name: name ?? '' }));
    replyBtn.addEventListener('click', handleIncomingDmReply);
    line.append(contentContainer, replyBtn);
  }

  if (isRemoteLive) onFeedback?.(formatted.hasSelfMention);
  return formatted;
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
}
