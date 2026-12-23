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
