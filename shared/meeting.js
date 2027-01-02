import { validateIceCandidatePayload, validateSdpPayload } from './webrtc-signal.js';

export const MEETING_POLL_QUESTION_MAX_LENGTH = 120;
export const MEETING_POLL_OPTION_MAX_LENGTH = 60;
export const MEETING_POLL_MIN_OPTIONS = 2;
export const MEETING_POLL_MAX_OPTIONS = 4;

export const MEETING_TIMER_MIN_DURATION_MS = 10_000;
export const MEETING_TIMER_MAX_DURATION_MS = 3_600_000;
export const MEETING_TIMER_DEFAULT_DURATION_MS = 300_000;

export const MEETING_NOTES_TITLE_MAX_LENGTH = 100;
export const MEETING_NOTES_BODY_MAX_LENGTH = 2_000;
export const MEETING_NOTES_AUTOSAVE_DEBOUNCE_MS = 800;

export const MEETING_DEFAULT_SLIDE_COUNT = 4;
export const MEETING_DECK_MAX_SLIDES = 20;
export const MEETING_DECK_MAX_TOTAL_BYTES = 5 * 1024 * 1024;
export const MEETING_DECK_MAX_MARKDOWN_BYTES = 64 * 1024;
export const MEETING_DECK_MAX_IMAGE_WIDTH = 1536;
export const MEETING_DECK_MAX_IMAGE_HEIGHT = 768;
const MEETING_DECK_TITLE_MAX_LENGTH = 100;
export const MEETING_SLIDE_TITLE_MAX_LENGTH = 100;
const MEETING_SLIDE_SUBTITLE_MAX_LENGTH = 140;
const MEETING_SLIDE_BULLET_MAX_LENGTH = 160;
const MEETING_SLIDE_MAX_BULLETS = 6;
export const MEETING_SLIDE_ALT_MAX_LENGTH = 200;
export const MEETING_DECK_ALLOWED_IMAGE_MIMES = Object.freeze([
  'image/png',
  'image/jpeg',
  'image/webp',
]);
export const MEETING_WHITEBOARD_ALLOWED_IMAGE_MIMES = MEETING_DECK_ALLOWED_IMAGE_MIMES;
export const MEETING_WHITEBOARD_IMAGE_MAX_BYTES = 5 * 1024 * 1024;
export const MEETING_WHITEBOARD_ASSETS_MAX_PEER_BYTES = 6 * 1024 * 1024;
export const MEETING_WHITEBOARD_ASSETS_MAX_SPOT_BYTES = 8 * 1024 * 1024;
export const MEETING_WHITEBOARD_ASSETS_MAX_ROOM_BYTES = 20 * 1024 * 1024;
export const MEETING_WHITEBOARD_IMAGE_ALT_MAX_LENGTH = MEETING_SLIDE_ALT_MAX_LENGTH;
export const MEETING_WHITEBOARD_IMAGE_MAX_DIM = 8192;

export const MEETING_WHITEBOARD_MAX_STROKES = 600;
export const MEETING_WHITEBOARD_MAX_POINTS_PER_STROKE = 128;
export const MEETING_WHITEBOARD_MAX_ITEMS = 250;
export const MEETING_WHITEBOARD_WORLD_MIN = -4;
export const MEETING_WHITEBOARD_WORLD_MAX = 5;
export const MEETING_WHITEBOARD_WORLD_SPAN =
  MEETING_WHITEBOARD_WORLD_MAX - MEETING_WHITEBOARD_WORLD_MIN;
export const MEETING_WHITEBOARD_MIN_ZOOM = 0.25;
export const MEETING_WHITEBOARD_MAX_ZOOM = 4;
export const MEETING_WHITEBOARD_DEFAULT_CAMERA = Object.freeze({
  centerX: 0.5,
  centerY: 0.5,
  zoom: 1,
});
export const MEETING_WHITEBOARD_VIEWPORT_SYNC_MIN_INTERVAL_MS = 250;
export const MEETING_WHITEBOARD_CURSOR_THROTTLE_MS = 50;
export const MEETING_WHITEBOARD_CURSOR_IDLE_MS = 2_500;
export const MEETING_WHITEBOARD_ITEM_TEXT_MAX_LENGTH = 160;
export const MEETING_WHITEBOARD_MAX_HISTORY = 50;
export const MEETING_WHITEBOARD_MAX_PAGES = 6;
export const MEETING_WHITEBOARD_PAGE_TITLE_MAX_LENGTH = 32;
export const MEETING_WHITEBOARD_DEFAULT_PAGE_ID = 'page-1';
export const MEETING_WHITEBOARD_ZOOM_STEP = 0.25;
export const MEETING_WHITEBOARD_COLORS = Object.freeze([
  '#3ce8c9',
  '#fabc45',
  '#ffb4ab',
  '#e0e0fe',
]);
export const MEETING_WHITEBOARD_DEFAULT_COLOR = MEETING_WHITEBOARD_COLORS[0];
const MEETING_WHITEBOARD_TOOLS = Object.freeze(['pen', 'eraser']);
export const MEETING_WHITEBOARD_ITEM_TYPES = Object.freeze([
  'sticky',
  'text',
  'rect',
  'circle',
  'arrow',
  'image',
]);
export const MEETING_WHITEBOARD_ITEM_DEFAULTS = Object.freeze({
  sticky: Object.freeze({ w: 0.22, h: 0.2 }),
  text: Object.freeze({ w: 0.22, h: 0.09 }),
  rect: Object.freeze({ w: 0.18, h: 0.16 }),
  circle: Object.freeze({ w: 0.16, h: 0.16 }),
  arrow: Object.freeze({ dx: 0.18, dy: 0 }),
  image: Object.freeze({ w: 0.42, h: 0.32 }),
});
const MEETING_WHITEBOARD_ITEM_MIN_SIZE = 0.04;
const MEETING_WHITEBOARD_MIN_WIDTH = 1;
const MEETING_WHITEBOARD_MAX_WIDTH = 16;
export const MEETING_WHITEBOARD_DEFAULT_PEN_WIDTH = 2.5;
export const MEETING_WHITEBOARD_DEFAULT_ERASER_WIDTH = 12;
export const MEETING_POINTER_THROTTLE_MS = 50;
export const MEETING_POINTER_STALE_MS = 3_000;

const MEETING_WHITEBOARD_COLOR_SET = new Set(MEETING_WHITEBOARD_COLORS);
const MEETING_WHITEBOARD_TOOL_SET = new Set(MEETING_WHITEBOARD_TOOLS);
const MEETING_WHITEBOARD_ITEM_TYPE_SET = new Set(MEETING_WHITEBOARD_ITEM_TYPES);
const MEETING_DECK_ALLOWED_IMAGE_MIME_SET = new Set(MEETING_DECK_ALLOWED_IMAGE_MIMES);
const MARKDOWN_SLIDE_SPLIT_RE = /^\s*(?:---+|\*\*\*+|___+)\s*$/m;
const MARKDOWN_HEADING_RE = /^(#{1,6})\s+(.*)$/;
const MARKDOWN_BULLET_RE = /^(?:[-*+]|\d+[.)])\s+(.*)$/;
const MARKDOWN_IMAGE_RE = /!\[([^\]]*)\]\([^)]*\)/g;
const MARKDOWN_LINK_RE = /\[([^\]]+)\]\([^)]*\)/g;
const MARKDOWN_CODE_RE = /`([^`]+)`/g;
const MARKDOWN_STRONG_STAR_RE = /\*\*([^*]+)\*\*/g;
const MARKDOWN_STRONG_UNDER_RE = /__([^_]+)__/g;
const MARKDOWN_EM_STAR_RE = /\*([^*]+)\*/g;
const MARKDOWN_EM_UNDER_RE = /_([^_]+)_/g;
const SAFE_DECK_ASSET_URL_RE =
  /^\/api\/rooms\/[A-Za-z0-9._~%-]+\/meeting-spots\/[A-Za-z0-9._~%-]+\/deck\/[A-Za-z0-9-]+\/assets\/[A-Za-z0-9-]+$/;
export const SAFE_WHITEBOARD_ASSET_URL_RE =
  /^\/api\/rooms\/([A-Za-z0-9._~%-]+)\/meeting-spots\/([A-Za-z0-9._~%-]+)\/whiteboard\/assets\/([A-Za-z0-9-]+)$/;

const CONTROL_CHARS_RE = /[\p{Cc}\p{Cf}]+/gu;
const NOTES_DISALLOWED_CONTROL_RE = /(?:(?!\n)[\p{Cc}\p{Cf}])+/gu;
const MULTI_SPACE_RE = /\s+/g;

function normalizePollText(value, maxLength) {
  if (typeof value !== 'string') return '';
  const cleaned = value.replace(CONTROL_CHARS_RE, ' ').replace(MULTI_SPACE_RE, ' ').trim();
  if (!cleaned) return '';
  return cleaned.slice(0, maxLength).trim();
}

export function normalizeMeetingNoteTitle(value) {
  return normalizePollText(value, MEETING_NOTES_TITLE_MAX_LENGTH);
}

export function normalizeMeetingNoteBody(value) {
  if (typeof value !== 'string') return '';
  const cleaned = value
    .replace(/\r\n?/g, '\n')
    .replace(/\t/g, ' ')
    .replace(NOTES_DISALLOWED_CONTROL_RE, '')
    .trim();
  if (!cleaned) return '';
  return cleaned.slice(0, MEETING_NOTES_BODY_MAX_LENGTH).trimEnd();
}

export function createEmptyMeetingNotes({ revision = 0 } = {}) {
  return {
    title: '',
    body: '',
    revision: Number.isInteger(revision) && revision >= 0 ? revision : 0,
    updatedById: null,
    updatedByName: '',
    updatedAt: null,
  };
}

export function validateMeetingNotesDraft({ title = '', body = '' } = {}) {
  if (
    (title !== undefined && typeof title !== 'string') ||
    (body !== undefined && typeof body !== 'string')
  ) {
    return { ok: false, error: 'notes_invalid' };
  }
  const normalizedTitle = normalizeMeetingNoteTitle(title ?? '');
  const normalizedBody = normalizeMeetingNoteBody(body ?? '');
  if (!normalizedTitle && !normalizedBody) {
    return { ok: false, error: 'notes_empty' };
  }
  return {
    ok: true,
    title: normalizedTitle,
    body: normalizedBody,
  };
}

export function formatMeetingNotesMarkdown({ spotName = '', title = '', body = '' } = {}) {
  const safeSpotName = normalizeMeetingNoteTitle(spotName);
  const safeTitle = normalizeMeetingNoteTitle(title);
  const safeBody = normalizeMeetingNoteBody(body);
  const sections = [];
  if (safeSpotName) sections.push(`# ${safeSpotName}`);
  if (safeTitle) sections.push(`## ${safeTitle}`);
  if (safeBody) sections.push(safeBody);
  return sections.join('\n\n');
}

export function formatMeetingPollMarkdown({ spotName = '', poll = null, labels = {} } = {}) {
  if (!poll || typeof poll !== 'object') return '';
  const safeQuestion = normalizePollText(poll.question, MEETING_POLL_QUESTION_MAX_LENGTH);
  if (!safeQuestion) return '';
  const safeSpotName = normalizeMeetingNoteTitle(spotName);
  const allowMultiple = Boolean(poll.allowMultiple);
  const anonymous = Boolean(poll.anonymous);
  const isClosed = poll.status === 'closed';
  const rawOptions = Array.isArray(poll.options) ? poll.options : [];
  const options = rawOptions
    .map((opt) => ({
      label: normalizePollText(opt?.label, MEETING_POLL_OPTION_MAX_LENGTH),
      votes: Number.isInteger(opt?.votes) && opt.votes >= 0 ? opt.votes : 0,
    }))
    .filter((opt) => opt.label);
  const totalVotes =
    Number.isInteger(poll.totalVotes) && poll.totalVotes >= 0
      ? poll.totalVotes
      : options.reduce((sum, opt) => sum + opt.votes, 0);
  const totalVoters =
    Number.isInteger(poll.totalVoters) && poll.totalVoters >= 0 ? poll.totalVoters : totalVotes;
  const pctDenominator = allowMultiple ? totalVoters : totalVotes;

  const statusLabel = isClosed ? (labels.statusClosed ?? 'Closed') : (labels.statusOpen ?? 'Open');
  const countLabel = allowMultiple
    ? (labels.votersCount ?? (totalVoters === 1 ? '1 voter' : `${totalVoters} voters`))
    : (labels.votesCount ?? (totalVotes === 1 ? '1 vote' : `${totalVotes} votes`));
  const metaParts = [statusLabel, countLabel];
  if (allowMultiple) metaParts.push(labels.multiSelect ?? 'Multi-select');
  if (anonymous) metaParts.push(labels.anonymous ?? 'Anonymous');
  const safeCreator = normalizePollText(poll.createdByName, 60);
  if (safeCreator) {
    metaParts.push(labels.createdBy ?? `by ${safeCreator}`);
  }

  const sections = [];
  if (safeSpotName) sections.push(`# ${safeSpotName}`);
  sections.push(`## ${safeQuestion}`);
  sections.push(metaParts.join(' · '));
  if (options.length > 0) {
    const lines = options.map((opt) => {
      const pct = pctDenominator > 0 ? Math.round((opt.votes / pctDenominator) * 100) : 0;
      return `- ${opt.label}: ${opt.votes} (${pct}%)`;
    });
    sections.push(lines.join('\n'));
  }
  return sections.join('\n\n');
}

export function validatePollDraft({
  question,
  options,
  allowMultiple = false,
  anonymous = false,
} = {}) {
  const normalizedQuestion = normalizePollText(question, MEETING_POLL_QUESTION_MAX_LENGTH);
  if (!normalizedQuestion) {
    return { ok: false, error: 'question_required' };
  }
  if (!Array.isArray(options)) {
    return { ok: false, error: 'options_invalid' };
  }
  const normalizedOptions = [];
  for (const rawOption of options) {
    const label = normalizePollText(rawOption, MEETING_POLL_OPTION_MAX_LENGTH);
    if (label) {
      normalizedOptions.push(label);
    }
  }
  if (
    normalizedOptions.length < MEETING_POLL_MIN_OPTIONS ||
    normalizedOptions.length > MEETING_POLL_MAX_OPTIONS
  ) {
    return { ok: false, error: 'options_count' };
  }
  return {
    ok: true,
    question: normalizedQuestion,
    options: normalizedOptions,
    allowMultiple: Boolean(allowMultiple),
    anonymous: Boolean(anonymous),
  };
}

export function clampMeetingTimerDurationMs(durationMs) {
  if (typeof durationMs !== 'number' || !Number.isFinite(durationMs)) return null;
  const rounded = Math.round(durationMs);
  return Math.min(MEETING_TIMER_MAX_DURATION_MS, Math.max(MEETING_TIMER_MIN_DURATION_MS, rounded));
}

export function createIdleMeetingTimer(durationMs = MEETING_TIMER_DEFAULT_DURATION_MS) {
  const clamped = clampMeetingTimerDurationMs(durationMs) ?? MEETING_TIMER_DEFAULT_DURATION_MS;
  return {
    status: 'idle',
    durationMs: clamped,
    remainingMs: clamped,
    endsAt: null,
    updatedById: null,
    updatedByName: '',
  };
}

export function computeMeetingTimerRemainingMs(timer, nowMs = Date.now()) {
  if (!timer || typeof timer !== 'object') return 0;
  if (timer.status === 'running' && Number.isFinite(timer.endsAt)) {
    return Math.max(0, timer.endsAt - nowMs);
  }
  if (Number.isFinite(timer.remainingMs)) {
    return Math.max(0, timer.remainingMs);
  }
  if (Number.isFinite(timer.durationMs)) {
    return Math.max(0, timer.durationMs);
  }
  return 0;
}

export function formatMeetingTimerClock(ms) {
  const safeMs = Number.isFinite(ms) ? Math.max(0, ms) : 0;
  const totalSeconds = Math.ceil(safeMs / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

export function isAllowedMeetingDeckImageMime(mimeType) {
  return typeof mimeType === 'string' && MEETING_DECK_ALLOWED_IMAGE_MIME_SET.has(mimeType);
}

export function detectImageMimeFromMagicBytes(bytes) {
  if (!bytes || typeof bytes.length !== 'number' || bytes.length < 12) return null;
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return 'image/png';
  }
  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  // WebP: "RIFF" .... "WEBP"
  if (
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return 'image/webp';
  }
  return null;
}

export function normalizeMeetingDeckTitle(value) {
  return normalizePollText(value, MEETING_DECK_TITLE_MAX_LENGTH);
}

export function normalizeMeetingSlideText(value, maxLength) {
  return normalizePollText(value, maxLength);
}

function stripInlineMarkdown(value) {
  let result = String(value ?? '');
  if (result.includes('![')) result = result.replace(MARKDOWN_IMAGE_RE, '$1');
  if (result.includes('[')) result = result.replace(MARKDOWN_LINK_RE, '$1');
  if (result.includes('`')) result = result.replace(MARKDOWN_CODE_RE, '$1');
  if (result.includes('*')) {
    result = result.replace(MARKDOWN_STRONG_STAR_RE, '$1').replace(MARKDOWN_EM_STAR_RE, '$1');
  }
  if (result.includes('_')) {
    result = result.replace(MARKDOWN_STRONG_UNDER_RE, '$1').replace(MARKDOWN_EM_UNDER_RE, '$1');
  }
  return result;
}

export function parseMarkdownSlideDeck(markdownText, { deckTitle = '' } = {}) {
  if (typeof markdownText !== 'string') {
    return { ok: false, error: 'deck_invalid' };
  }
  const normalizedRaw = markdownText.includes('\r')
    ? markdownText.replace(/\r\n?/g, '\n')
    : markdownText;
  const rawSections = normalizedRaw
    .split(MARKDOWN_SLIDE_SPLIT_RE)
    .map((section) => section.trim())
    .filter(Boolean);
  if (rawSections.length === 0) {
    return { ok: false, error: 'deck_empty' };
  }
  if (rawSections.length > MEETING_DECK_MAX_SLIDES) {
    return { ok: false, error: 'deck_too_many_slides' };
  }
  const slides = [];
  for (let i = 0; i < rawSections.length; i++) {
    const section = rawSections[i];
    const sectionLength = section.length;
    let title = '';
    let subtitle = '';
    const bullets = [];
    let lineStart = 0;
    while (lineStart < sectionLength) {
      if (title && bullets.length >= MEETING_SLIDE_MAX_BULLETS) break;
      const newlineIdx = section.indexOf('\n', lineStart);
      const lineEnd = newlineIdx === -1 ? sectionLength : newlineIdx;
      const line = section.slice(lineStart, lineEnd).trim();
      lineStart = lineEnd + 1;
      if (!line) continue;
      const headingMatch = MARKDOWN_HEADING_RE.exec(line);
      if (headingMatch) {
        const cleaned = normalizeMeetingSlideText(
          stripInlineMarkdown(headingMatch[2]),
          title ? MEETING_SLIDE_SUBTITLE_MAX_LENGTH : MEETING_SLIDE_TITLE_MAX_LENGTH,
        );
        if (!cleaned) continue;
        if (!title) {
          title = cleaned;
        } else if (!subtitle) {
          subtitle = cleaned;
        } else if (bullets.length < MEETING_SLIDE_MAX_BULLETS) {
          bullets.push(normalizeMeetingSlideText(cleaned, MEETING_SLIDE_BULLET_MAX_LENGTH));
        }
        continue;
      }
      const bulletMatch = MARKDOWN_BULLET_RE.exec(line);
      if (bulletMatch) {
        if (bullets.length >= MEETING_SLIDE_MAX_BULLETS) continue;
        const cleaned = normalizeMeetingSlideText(
          stripInlineMarkdown(bulletMatch[1]),
          MEETING_SLIDE_BULLET_MAX_LENGTH,
        );
        if (cleaned) {
          bullets.push(cleaned);
        }
        continue;
      }
      const canSetTitle = !title;
      const canSetSubtitle = !canSetTitle && !subtitle && bullets.length === 0;
      const canAddBullet =
        !canSetTitle && !canSetSubtitle && bullets.length < MEETING_SLIDE_MAX_BULLETS;
      if (!canSetTitle && !canSetSubtitle && !canAddBullet) continue;
      const cleaned = normalizeMeetingSlideText(
        stripInlineMarkdown(line),
        canSetTitle
          ? MEETING_SLIDE_TITLE_MAX_LENGTH
          : canSetSubtitle
            ? MEETING_SLIDE_SUBTITLE_MAX_LENGTH
            : MEETING_SLIDE_BULLET_MAX_LENGTH,
      );
      if (!cleaned) continue;
      if (canSetTitle) {
        title = cleaned;
      } else if (canSetSubtitle) {
        subtitle = cleaned;
      } else {
        bullets.push(cleaned);
      }
    }
    if (!title && !subtitle && bullets.length === 0) continue;
    slides.push({
      kind: 'text',
      title: title || `Slide ${slides.length + 1}`,
      subtitle,
      bullets,
    });
  }
  if (slides.length === 0) {
    return { ok: false, error: 'deck_empty' };
  }
  const title = normalizeMeetingDeckTitle(deckTitle) || slides[0].title;
  return {
    ok: true,
    title,
    slides,
  };
}

export function validateTextSlideDeck({ title = '', slides } = {}) {
  if (!Array.isArray(slides) || slides.length === 0) {
    return { ok: false, error: 'deck_empty' };
  }
  if (slides.length > MEETING_DECK_MAX_SLIDES) {
    return { ok: false, error: 'deck_too_many_slides' };
  }
  const normalizedSlides = [];
  for (let i = 0; i < slides.length; i++) {
    const raw = slides[i];
    if (!raw || typeof raw !== 'object') {
      return { ok: false, error: 'deck_invalid' };
    }
    const slideTitle = normalizeMeetingSlideText(raw.title ?? '', MEETING_SLIDE_TITLE_MAX_LENGTH);
    const subtitle = normalizeMeetingSlideText(
      raw.subtitle ?? '',
      MEETING_SLIDE_SUBTITLE_MAX_LENGTH,
    );
    const rawBullets = Array.isArray(raw.bullets) ? raw.bullets : [];
    const bullets = [];
    for (const rawBullet of rawBullets) {
      if (bullets.length >= MEETING_SLIDE_MAX_BULLETS) break;
      const cleaned = normalizeMeetingSlideText(rawBullet, MEETING_SLIDE_BULLET_MAX_LENGTH);
      if (cleaned) bullets.push(cleaned);
    }
    if (!slideTitle && !subtitle && bullets.length === 0) {
      return { ok: false, error: 'deck_invalid' };
    }
    normalizedSlides.push({
      kind: 'text',
      title: slideTitle || `Slide ${i + 1}`,
      subtitle,
      bullets,
    });
  }
  return {
    ok: true,
    title: normalizeMeetingDeckTitle(title) || normalizedSlides[0].title,
    slides: normalizedSlides,
  };
}

export function normalizeMeetingDeckMetadata(deck) {
  if (
    !deck ||
    typeof deck !== 'object' ||
    !Array.isArray(deck.slides) ||
    deck.slides.length === 0
  ) {
    return null;
  }
  const id = typeof deck.id === 'string' && deck.id.trim() ? deck.id.trim().slice(0, 64) : '';
  if (!id) return null;
  const slides = [];
  for (let i = 0; i < Math.min(deck.slides.length, MEETING_DECK_MAX_SLIDES); i++) {
    const raw = deck.slides[i];
    if (!raw || typeof raw !== 'object') continue;
    if (raw.kind === 'image') {
      const url = typeof raw.url === 'string' ? raw.url.trim() : '';
      if (!SAFE_DECK_ASSET_URL_RE.test(url)) continue;
      const slideTitle =
        normalizeMeetingSlideText(raw.title ?? '', MEETING_SLIDE_TITLE_MAX_LENGTH) ||
        `Slide ${slides.length + 1}`;
      const alt = normalizeMeetingSlideText(raw.alt ?? '', MEETING_SLIDE_ALT_MAX_LENGTH);
      slides.push({
        kind: 'image',
        title: slideTitle,
        alt,
        url,
      });
    } else {
      const slideTitle =
        normalizeMeetingSlideText(raw.title ?? '', MEETING_SLIDE_TITLE_MAX_LENGTH) ||
        `Slide ${slides.length + 1}`;
      const subtitle = normalizeMeetingSlideText(
        raw.subtitle ?? '',
        MEETING_SLIDE_SUBTITLE_MAX_LENGTH,
      );
      const bullets = Array.isArray(raw.bullets)
        ? raw.bullets
            .slice(0, MEETING_SLIDE_MAX_BULLETS)
            .map((line) => normalizeMeetingSlideText(line, MEETING_SLIDE_BULLET_MAX_LENGTH))
            .filter(Boolean)
        : [];
      slides.push({
        kind: 'text',
        title: slideTitle,
        subtitle,
        bullets,
      });
    }
  }
  if (slides.length === 0) return null;
  return {
    id,
    title: normalizeMeetingDeckTitle(deck.title) || slides[0].title,
    slides,
    updatedById: typeof deck.updatedById === 'string' ? deck.updatedById : null,
    updatedByName: typeof deck.updatedByName === 'string' ? deck.updatedByName : '',
    updatedAt: Number.isFinite(deck.updatedAt) ? deck.updatedAt : null,
  };
}

function roundNormalizedCoord(value) {
  return Math.round(value * 10_000) / 10_000;
}

export function isAllowedMeetingWhiteboardColor(color) {
  return typeof color === 'string' && MEETING_WHITEBOARD_COLOR_SET.has(color.toLowerCase());
}

export function normalizeMeetingWhiteboardText(value) {
  if (typeof value !== 'string') return '';
  const cleaned = value
    .replace(/\r\n?/g, '\n')
    .replace(/\t/g, ' ')
    .replace(NOTES_DISALLOWED_CONTROL_RE, '')
    .trim();
  if (!cleaned) return '';
  return cleaned.slice(0, MEETING_WHITEBOARD_ITEM_TEXT_MAX_LENGTH).trimEnd();
}

export function normalizeMeetingWhiteboardPageTitle(value, fallbackIndex = 0) {
  const fallback = `Page ${Math.max(1, (Number.isInteger(fallbackIndex) ? fallbackIndex : 0) + 1)}`;
  if (typeof value !== 'string') return fallback;
  const cleaned = normalizeMeetingWhiteboardText(value)
    .replace(/\n+/g, ' ')
    .replace(MULTI_SPACE_RE, ' ')
    .trim();
  if (!cleaned) return fallback;
  return cleaned.slice(0, MEETING_WHITEBOARD_PAGE_TITLE_MAX_LENGTH).trimEnd() || fallback;
}

export function createMeetingWhiteboardPage({
  id = MEETING_WHITEBOARD_DEFAULT_PAGE_ID,
  title = 'Page 1',
  strokes = [],
  items = [],
} = {}) {
  const normalizedId =
    typeof id === 'string' && id.trim()
      ? id.trim().slice(0, 64)
      : MEETING_WHITEBOARD_DEFAULT_PAGE_ID;
  return {
    id: normalizedId,
    title: normalizeMeetingWhiteboardPageTitle(title, 0),
    strokes: Array.isArray(strokes) ? strokes : [],
    items: Array.isArray(items) ? items : [],
  };
}

export function resolveMeetingWhiteboardPage(board, pageId = null) {
  if (!board || typeof board !== 'object') {
    return createMeetingWhiteboardPage();
  }
  const pages = Array.isArray(board.pages) && board.pages.length > 0 ? board.pages : null;
  if (pages) {
    if (typeof pageId === 'string' && pageId) {
      const exact = pages.find((page) => page?.id === pageId);
      if (exact) return exact;
    }
    if (typeof board.activePageId === 'string' && board.activePageId) {
      const active = pages.find((page) => page?.id === board.activePageId);
      if (active) return active;
    }
    return pages[0];
  }
  return createMeetingWhiteboardPage({
    id: MEETING_WHITEBOARD_DEFAULT_PAGE_ID,
    title: 'Page 1',
    strokes: Array.isArray(board.strokes) ? board.strokes : [],
    items: Array.isArray(board.items) ? board.items : [],
  });
}

export function createEmptyMeetingWhiteboard({ revision = 0 } = {}) {
  const firstPage = createMeetingWhiteboardPage({
    id: MEETING_WHITEBOARD_DEFAULT_PAGE_ID,
    title: 'Page 1',
    strokes: [],
    items: [],
  });
  return {
    pages: [firstPage],
    activePageId: firstPage.id,
    strokes: firstPage.strokes,
    items: firstPage.items,
    revision: Number.isInteger(revision) && revision >= 0 ? revision : 0,
    updatedById: null,
    updatedByName: '',
    updatedAt: null,
  };
}

export function validateMeetingWhiteboardStroke(
  rawStroke,
  { maxPoints = MEETING_WHITEBOARD_MAX_POINTS_PER_STROKE } = {},
) {
  if (!rawStroke || typeof rawStroke !== 'object') {
    return { ok: false, error: 'stroke_invalid' };
  }
  const tool = rawStroke.tool === undefined ? 'pen' : rawStroke.tool;
  if (typeof tool !== 'string' || !MEETING_WHITEBOARD_TOOL_SET.has(tool)) {
    return { ok: false, error: 'stroke_tool_invalid' };
  }
  let color = MEETING_WHITEBOARD_DEFAULT_COLOR;
  if (rawStroke.color !== undefined) {
    if (typeof rawStroke.color !== 'string') {
      return { ok: false, error: 'stroke_color_invalid' };
    }
    const lowered = rawStroke.color.trim().toLowerCase();
    if (!MEETING_WHITEBOARD_COLOR_SET.has(lowered)) {
      return { ok: false, error: 'stroke_color_invalid' };
    }
    color = lowered;
  }
  const defaultWidth =
    tool === 'eraser'
      ? MEETING_WHITEBOARD_DEFAULT_ERASER_WIDTH
      : MEETING_WHITEBOARD_DEFAULT_PEN_WIDTH;
  let width = defaultWidth;
  if (rawStroke.width !== undefined) {
    if (typeof rawStroke.width !== 'number' || !Number.isFinite(rawStroke.width)) {
      return { ok: false, error: 'stroke_width_invalid' };
    }
    width =
      Math.round(
        Math.min(
          MEETING_WHITEBOARD_MAX_WIDTH,
          Math.max(MEETING_WHITEBOARD_MIN_WIDTH, rawStroke.width),
        ) * 10,
      ) / 10;
  }
  if (!Array.isArray(rawStroke.points) || rawStroke.points.length === 0) {
    return { ok: false, error: 'stroke_points_empty' };
  }
  if (rawStroke.points.length > maxPoints) {
    return { ok: false, error: 'stroke_points_limit' };
  }
  const points = [];
  for (const rawPoint of rawStroke.points) {
    let rawX;
    let rawY;
    if (Array.isArray(rawPoint) && rawPoint.length >= 2) {
      rawX = rawPoint[0];
      rawY = rawPoint[1];
    } else if (rawPoint && typeof rawPoint === 'object') {
      rawX = rawPoint.x;
      rawY = rawPoint.y;
    } else {
      return { ok: false, error: 'stroke_point_invalid' };
    }
    if (
      typeof rawX !== 'number' ||
      typeof rawY !== 'number' ||
      !Number.isFinite(rawX) ||
      !Number.isFinite(rawY) ||
      rawX < MEETING_WHITEBOARD_WORLD_MIN ||
      rawX > MEETING_WHITEBOARD_WORLD_MAX ||
      rawY < MEETING_WHITEBOARD_WORLD_MIN ||
      rawY > MEETING_WHITEBOARD_WORLD_MAX
    ) {
      return { ok: false, error: 'stroke_point_out_of_bounds' };
    }
    points.push([roundNormalizedCoord(rawX), roundNormalizedCoord(rawY)]);
  }
  return {
    ok: true,
    stroke: {
      tool,
      color,
      width,
      points,
    },
  };
}

function isValidWorldCoord(value) {
  return (
    typeof value === 'number' &&
    Number.isFinite(value) &&
    value >= MEETING_WHITEBOARD_WORLD_MIN &&
    value <= MEETING_WHITEBOARD_WORLD_MAX
  );
}

export function validateMeetingWhiteboardViewport(rawViewport, options = null) {
  if (!rawViewport || typeof rawViewport !== 'object') {
    return { ok: false, error: 'viewport_invalid' };
  }
  const { centerX, centerY, zoom, pageId } = rawViewport;
  if (!isValidWorldCoord(centerX) || !isValidWorldCoord(centerY)) {
    return { ok: false, error: 'viewport_center_out_of_bounds' };
  }
  if (
    typeof zoom !== 'number' ||
    !Number.isFinite(zoom) ||
    zoom < MEETING_WHITEBOARD_MIN_ZOOM ||
    zoom > MEETING_WHITEBOARD_MAX_ZOOM
  ) {
    return { ok: false, error: 'viewport_zoom_out_of_bounds' };
  }
  let validatedPageId = null;
  if (pageId !== undefined && pageId !== null) {
    if (typeof pageId !== 'string') {
      return { ok: false, error: 'viewport_page_invalid' };
    }
    const trimmed = pageId.trim();
    if (!trimmed || trimmed.length > 64) {
      return { ok: false, error: 'viewport_page_invalid' };
    }
    if (Array.isArray(options?.pages) && !options.pages.some((page) => page?.id === trimmed)) {
      return { ok: false, error: 'viewport_page_not_found' };
    }
    validatedPageId = trimmed;
  }
  const viewport = {
    centerX: roundNormalizedCoord(centerX),
    centerY: roundNormalizedCoord(centerY),
    zoom: Math.round(zoom * 1_000) / 1_000,
  };
  if (validatedPageId) {
    viewport.pageId = validatedPageId;
  }
  return {
    ok: true,
    viewport,
  };
}

export function validateMeetingWhiteboardCursor(rawCursor, options = null) {
  if (!rawCursor || typeof rawCursor !== 'object') {
    return { ok: false, error: 'cursor_invalid' };
  }
  const { x, y, pageId } = rawCursor;
  if (!isValidWorldCoord(x) || !isValidWorldCoord(y)) {
    return { ok: false, error: 'cursor_out_of_bounds' };
  }
  if (typeof pageId !== 'string') {
    return { ok: false, error: 'cursor_page_invalid' };
  }
  const trimmedPageId = pageId.trim();
  if (!trimmedPageId || trimmedPageId.length > 64) {
    return { ok: false, error: 'cursor_page_invalid' };
  }
  if (Array.isArray(options?.pages) && !options.pages.some((page) => page?.id === trimmedPageId)) {
    return { ok: false, error: 'cursor_page_not_found' };
  }
  return {
    ok: true,
    cursor: {
      x: roundNormalizedCoord(x),
      y: roundNormalizedCoord(y),
      pageId: trimmedPageId,
    },
  };
}

export function parseMeetingWhiteboardAssetUrl(url) {
  if (typeof url !== 'string') return null;
  const match = SAFE_WHITEBOARD_ASSET_URL_RE.exec(url.trim());
  if (!match) return null;
  return {
    encodedRoomId: match[1],
    encodedSpotId: match[2],
    assetId: match[3],
  };
}

export function normalizeMeetingWhiteboardImageAlt(value) {
  return normalizePollText(value, MEETING_WHITEBOARD_IMAGE_ALT_MAX_LENGTH);
}

export function validateMeetingWhiteboardItem(rawItem) {
  if (!rawItem || typeof rawItem !== 'object') {
    return { ok: false, error: 'item_invalid' };
  }
  const type = rawItem.type;
  if (typeof type !== 'string' || !MEETING_WHITEBOARD_ITEM_TYPE_SET.has(type)) {
    return { ok: false, error: 'item_type_invalid' };
  }
  let color = MEETING_WHITEBOARD_DEFAULT_COLOR;
  if (rawItem.color !== undefined) {
    if (typeof rawItem.color !== 'string') {
      return { ok: false, error: 'item_color_invalid' };
    }
    const lowered = rawItem.color.trim().toLowerCase();
    if (!MEETING_WHITEBOARD_COLOR_SET.has(lowered)) {
      return { ok: false, error: 'item_color_invalid' };
    }
    color = lowered;
  }
  if (!isValidWorldCoord(rawItem.x) || !isValidWorldCoord(rawItem.y)) {
    return { ok: false, error: 'item_coord_invalid' };
  }
  if (rawItem.text !== undefined && typeof rawItem.text !== 'string') {
    return { ok: false, error: 'item_text_invalid' };
  }
  const text = normalizeMeetingWhiteboardText(rawItem.text ?? '');
  const x = roundNormalizedCoord(rawItem.x);
  const y = roundNormalizedCoord(rawItem.y);

  if (type === 'arrow') {
    const rawX2 =
      rawItem.x2 !== undefined
        ? rawItem.x2
        : Math.min(MEETING_WHITEBOARD_WORLD_MAX, x + MEETING_WHITEBOARD_ITEM_DEFAULTS.arrow.dx);
    const rawY2 = rawItem.y2 !== undefined ? rawItem.y2 : y;
    if (!isValidWorldCoord(rawX2) || !isValidWorldCoord(rawY2)) {
      return { ok: false, error: 'item_coord_invalid' };
    }
    return {
      ok: true,
      item: {
        type,
        x,
        y,
        x2: roundNormalizedCoord(rawX2),
        y2: roundNormalizedCoord(rawY2),
        color,
        text,
      },
    };
  }

  const defaults = MEETING_WHITEBOARD_ITEM_DEFAULTS[type];
  const rawW = rawItem.w !== undefined ? rawItem.w : defaults.w;
  const rawH = rawItem.h !== undefined ? rawItem.h : defaults.h;
  if (
    typeof rawW !== 'number' ||
    typeof rawH !== 'number' ||
    !Number.isFinite(rawW) ||
    !Number.isFinite(rawH) ||
    rawW < MEETING_WHITEBOARD_ITEM_MIN_SIZE ||
    rawW > 1 ||
    rawH < MEETING_WHITEBOARD_ITEM_MIN_SIZE ||
    rawH > 1
  ) {
    return { ok: false, error: 'item_size_invalid' };
  }
  const w = roundNormalizedCoord(rawW);
  const h = roundNormalizedCoord(rawH);

  if (type === 'image') {
    const assetUrl = typeof rawItem.assetUrl === 'string' ? rawItem.assetUrl.trim() : '';
    if (!SAFE_WHITEBOARD_ASSET_URL_RE.test(assetUrl)) {
      return { ok: false, error: 'item_asset_url_invalid' };
    }
    const rawNatW = rawItem.naturalWidth;
    const rawNatH = rawItem.naturalHeight;
    if (
      typeof rawNatW !== 'number' ||
      typeof rawNatH !== 'number' ||
      !Number.isFinite(rawNatW) ||
      !Number.isFinite(rawNatH)
    ) {
      return { ok: false, error: 'item_dimensions_invalid' };
    }
    const naturalWidth = Math.round(rawNatW);
    const naturalHeight = Math.round(rawNatH);
    if (
      naturalWidth < 1 ||
      naturalWidth > MEETING_WHITEBOARD_IMAGE_MAX_DIM ||
      naturalHeight < 1 ||
      naturalHeight > MEETING_WHITEBOARD_IMAGE_MAX_DIM
    ) {
      return { ok: false, error: 'item_dimensions_invalid' };
    }
    if (rawItem.alt !== undefined && typeof rawItem.alt !== 'string') {
      return { ok: false, error: 'item_alt_invalid' };
    }
    const alt = normalizeMeetingWhiteboardImageAlt(rawItem.alt ?? '');
    return {
      ok: true,
      item: {
        type: 'image',
        x: roundNormalizedCoord(
          Math.min(x, Math.max(MEETING_WHITEBOARD_WORLD_MIN, MEETING_WHITEBOARD_WORLD_MAX - w)),
        ),
        y: roundNormalizedCoord(
          Math.min(y, Math.max(MEETING_WHITEBOARD_WORLD_MIN, MEETING_WHITEBOARD_WORLD_MAX - h)),
        ),
        w,
        h,
        color,
        text,
        assetUrl,
        naturalWidth,
        naturalHeight,
        alt,
      },
    };
  }

  return {
    ok: true,
    item: {
      type,
      x: roundNormalizedCoord(
        Math.min(x, Math.max(MEETING_WHITEBOARD_WORLD_MIN, MEETING_WHITEBOARD_WORLD_MAX - w)),
      ),
      y: roundNormalizedCoord(
        Math.min(y, Math.max(MEETING_WHITEBOARD_WORLD_MIN, MEETING_WHITEBOARD_WORLD_MAX - h)),
      ),
      w,
      h,
      color,
      text,
    },
  };
}

export function validateMeetingWhiteboardItemPatch(rawPatch, existingItem) {
  if (
    !rawPatch ||
    typeof rawPatch !== 'object' ||
    !existingItem ||
    typeof existingItem !== 'object'
  ) {
    return { ok: false, error: 'item_patch_invalid' };
  }
  const merged = {
    type: existingItem.type,
    x: rawPatch.x !== undefined ? rawPatch.x : existingItem.x,
    y: rawPatch.y !== undefined ? rawPatch.y : existingItem.y,
    color: rawPatch.color !== undefined ? rawPatch.color : existingItem.color,
    text: rawPatch.text !== undefined ? rawPatch.text : existingItem.text,
  };
  if (existingItem.type === 'arrow') {
    merged.x2 = rawPatch.x2 !== undefined ? rawPatch.x2 : existingItem.x2;
    merged.y2 = rawPatch.y2 !== undefined ? rawPatch.y2 : existingItem.y2;
  } else {
    merged.w = rawPatch.w !== undefined ? rawPatch.w : existingItem.w;
    merged.h = rawPatch.h !== undefined ? rawPatch.h : existingItem.h;
    if (existingItem.type === 'image') {
      merged.assetUrl = existingItem.assetUrl;
      merged.naturalWidth = existingItem.naturalWidth;
      merged.naturalHeight = existingItem.naturalHeight;
      merged.alt = rawPatch.alt !== undefined ? rawPatch.alt : (existingItem.alt ?? '');
    }
  }
  return validateMeetingWhiteboardItem(merged);
}

function normalizeMeetingWhiteboardStrokesList(rawStrokes) {
  const source = Array.isArray(rawStrokes) ? rawStrokes : [];
  const strokes = [];
  const startIndex = Math.max(0, source.length - MEETING_WHITEBOARD_MAX_STROKES);
  for (let i = startIndex; i < source.length; i += 1) {
    const item = source[i];
    const validated = validateMeetingWhiteboardStroke(item);
    if (!validated.ok) continue;
    const id =
      typeof item.id === 'string' && item.id.trim()
        ? item.id.trim().slice(0, 64)
        : `stroke-${strokes.length + 1}`;
    strokes.push({
      id,
      ...validated.stroke,
      authorId: typeof item.authorId === 'string' && item.authorId ? item.authorId : null,
      authorName: typeof item.authorName === 'string' ? item.authorName.trim() : '',
      createdAt: Number.isFinite(item.createdAt) ? item.createdAt : null,
    });
  }
  return strokes;
}

function normalizeMeetingWhiteboardItemsList(rawItems) {
  const source = Array.isArray(rawItems) ? rawItems : [];
  const items = [];
  const itemStartIndex = Math.max(0, source.length - MEETING_WHITEBOARD_MAX_ITEMS);
  for (let i = itemStartIndex; i < source.length; i += 1) {
    const rawItem = source[i];
    const validated = validateMeetingWhiteboardItem(rawItem);
    if (!validated.ok) continue;
    const id =
      typeof rawItem.id === 'string' && rawItem.id.trim()
        ? rawItem.id.trim().slice(0, 64)
        : `item-${items.length + 1}`;
    items.push({
      id,
      ...validated.item,
      authorId: typeof rawItem.authorId === 'string' && rawItem.authorId ? rawItem.authorId : null,
      authorName: typeof rawItem.authorName === 'string' ? rawItem.authorName.trim() : '',
      createdAt: Number.isFinite(rawItem.createdAt) ? rawItem.createdAt : null,
      updatedAt: Number.isFinite(rawItem.updatedAt) ? rawItem.updatedAt : null,
    });
  }
  return items;
}

export function normalizeMeetingWhiteboard(raw) {
  if (!raw || typeof raw !== 'object') return createEmptyMeetingWhiteboard();
  const revision = Number.isInteger(raw.revision) && raw.revision >= 0 ? raw.revision : 0;
  const pages = [];
  if (Array.isArray(raw.pages) && raw.pages.length > 0) {
    const seenIds = new Set();
    for (let i = 0; i < raw.pages.length && pages.length < MEETING_WHITEBOARD_MAX_PAGES; i += 1) {
      const rawPage = raw.pages[i];
      if (!rawPage || typeof rawPage !== 'object') continue;
      let pageId =
        typeof rawPage.id === 'string' && rawPage.id.trim()
          ? rawPage.id.trim().slice(0, 64)
          : `page-${pages.length + 1}`;
      if (seenIds.has(pageId)) {
        pageId = `page-${pages.length + 1}`;
        while (seenIds.has(pageId)) {
          pageId = `${pageId}-x`;
        }
      }
      seenIds.add(pageId);
      pages.push({
        id: pageId,
        title: normalizeMeetingWhiteboardPageTitle(rawPage.title, pages.length),
        strokes: normalizeMeetingWhiteboardStrokesList(rawPage.strokes),
        items: normalizeMeetingWhiteboardItemsList(rawPage.items),
      });
    }
  }
  if (pages.length === 0) {
    pages.push({
      id: MEETING_WHITEBOARD_DEFAULT_PAGE_ID,
      title: 'Page 1',
      strokes: normalizeMeetingWhiteboardStrokesList(raw.strokes),
      items: normalizeMeetingWhiteboardItemsList(raw.items),
    });
  }
  const activePage =
    (typeof raw.activePageId === 'string' &&
      raw.activePageId &&
      pages.find((page) => page.id === raw.activePageId)) ||
    pages[0];
  return {
    pages,
    activePageId: activePage.id,
    strokes: activePage.strokes,
    items: activePage.items,
    revision,
    updatedById: typeof raw.updatedById === 'string' && raw.updatedById ? raw.updatedById : null,
    updatedByName: typeof raw.updatedByName === 'string' ? raw.updatedByName.trim() : '',
    updatedAt: Number.isFinite(raw.updatedAt) ? raw.updatedAt : null,
  };
}

export function validateMeetingPointerCoords(raw) {
  if (!raw || typeof raw !== 'object') {
    return { ok: false, error: 'pointer_invalid' };
  }
  const { x, y } = raw;
  if (
    typeof x !== 'number' ||
    typeof y !== 'number' ||
    !Number.isFinite(x) ||
    !Number.isFinite(y) ||
    x < 0 ||
    x > 1 ||
    y < 0 ||
    y > 1
  ) {
    return { ok: false, error: 'pointer_out_of_bounds' };
  }
  return {
    ok: true,
    x: roundNormalizedCoord(x),
    y: roundNormalizedCoord(y),
  };
}

export function normalizeMeetingPointer(raw) {
  if (!raw || typeof raw !== 'object') return null;
  if (typeof raw.presenterId !== 'string' || !raw.presenterId) return null;
  const coords = validateMeetingPointerCoords(raw);
  if (!coords.ok) return null;
  return {
    presenterId: raw.presenterId,
    presenterName: typeof raw.presenterName === 'string' ? raw.presenterName.trim() : '',
    x: coords.x,
    y: coords.y,
    updatedAt: Number.isFinite(raw.updatedAt) ? raw.updatedAt : Date.now(),
  };
}

export const MEETING_SCREEN_MAX_SHARERS = 4;
export const MEETING_SCREEN_MAX_VIEWERS = 12;
export const MEETING_SCREEN_MAX_TOTAL_BITRATE_BPS = 1_500_000;
export const MEETING_SCREEN_MIN_VIEWER_BITRATE_BPS = 150_000;
export const MEETING_SCREEN_DEFAULT_FPS = 30;
export const MEETING_SCREEN_WS_NON_SIGNAL_MAX_BYTES = 2_048;
export const MEETING_SCREEN_WS_MAX_PAYLOAD_BYTES = 16_384;
export const MEETING_SCREEN_SDP_MAX_LENGTH = 12_000;
export const MEETING_SCREEN_ICE_CANDIDATE_MAX_LENGTH = 2_048;
export const MEETING_SCREEN_SESSION_ID_MAX_LENGTH = 64;
export const MEETING_SCREEN_ACTIONS = Object.freeze(['start', 'stop', 'watch', 'unwatch']);
export const MEETING_SCREEN_SIGNAL_TYPES = Object.freeze(['offer', 'answer', 'ice']);
export const MEETING_SCREEN_ANNOTATION_ACTIONS = Object.freeze([
  'pointer',
  'pointer_hide',
  'stroke',
]);
export const MEETING_SCREEN_ANNOTATION_MODES = Object.freeze(['off', 'pointer', 'draw']);
export const MEETING_SCREEN_ANNOTATION_POINTER_THROTTLE_MS = 50;
export const MEETING_SCREEN_ANNOTATION_POINTER_IDLE_MS = 2_000;
export const MEETING_SCREEN_ANNOTATION_STROKE_FADE_MS = 4_000;
export const MEETING_SCREEN_ANNOTATION_MAX_POINTS_PER_SEGMENT = 32;
export const MEETING_SCREEN_ANNOTATION_MAX_POINTS_PER_STROKE = 512;
export const MEETING_SCREEN_ANNOTATION_MAX_STROKES_PER_AUTHOR = 24;
export const MEETING_SCREEN_ANNOTATION_MAX_STROKE_LIFETIME_MS = 12_000;
export const MEETING_SCREEN_ANNOTATION_DEFAULT_POINTER_COLOR = '#fabc45';
export const MEETING_SCREEN_ANNOTATION_DEFAULT_STROKE_COLOR = MEETING_WHITEBOARD_DEFAULT_COLOR;
export const DEFAULT_MEETING_ICE_SERVERS = Object.freeze([
  Object.freeze({ urls: 'stun:stun.l.google.com:19302' }),
  Object.freeze({ urls: 'stun:stun1.l.google.com:19302' }),
]);

const MEETING_SCREEN_ACTION_SET = new Set(MEETING_SCREEN_ACTIONS);
const MEETING_SCREEN_SIGNAL_TYPE_SET = new Set(MEETING_SCREEN_SIGNAL_TYPES);
const MEETING_SCREEN_ANNOTATION_ACTION_SET = new Set(MEETING_SCREEN_ANNOTATION_ACTIONS);
const SAFE_ICE_URL_RE = /^(?:stuns?|turns?):[^\s]{1,256}$/i;

function normalizeBoundedId(value, maxLength = MEETING_SCREEN_SESSION_ID_MAX_LENGTH) {
  if (typeof value !== 'string') return '';
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > maxLength) return '';
  return trimmed;
}

export function validateMeetingScreenAction(message) {
  if (!message || typeof message !== 'object') {
    return { ok: false, error: 'screen_invalid' };
  }
  const action = message.action;
  if (typeof action !== 'string' || !MEETING_SCREEN_ACTION_SET.has(action)) {
    return { ok: false, error: 'screen_action_invalid' };
  }
  let sessionId = null;
  if (message.sessionId !== undefined && message.sessionId !== null) {
    const normalized = normalizeBoundedId(message.sessionId);
    if (!normalized) {
      return { ok: false, error: 'screen_session_invalid' };
    }
    sessionId = normalized;
  }
  return { ok: true, action, sessionId };
}

export function validateMeetingScreenSignal(message) {
  if (!message || typeof message !== 'object') {
    return { ok: false, error: 'signal_invalid' };
  }
  const targetId = normalizeBoundedId(message.targetId);
  if (!targetId) {
    return { ok: false, error: 'signal_target_invalid' };
  }
  const sessionId = normalizeBoundedId(message.sessionId);
  if (!sessionId) {
    return { ok: false, error: 'signal_session_invalid' };
  }
  const signalType = message.signalType;
  if (typeof signalType !== 'string' || !MEETING_SCREEN_SIGNAL_TYPE_SET.has(signalType)) {
    return { ok: false, error: 'signal_type_invalid' };
  }
  if (signalType === 'offer' || signalType === 'answer') {
    const validatedSdp = validateSdpPayload(message.sdp, {
      expectedType: signalType,
      maxLength: MEETING_SCREEN_SDP_MAX_LENGTH,
      typeMismatchError: 'signal_sdp_type_mismatch',
      nonStringError: 'signal_sdp_size_invalid',
    });
    if (!validatedSdp.ok) {
      return validatedSdp;
    }
    return {
      ok: true,
      targetId,
      sessionId,
      signalType,
      sdp: validatedSdp.sdp,
    };
  }
  const validatedCandidate = validateIceCandidatePayload(message.candidate, {
    maxLength: MEETING_SCREEN_ICE_CANDIDATE_MAX_LENGTH,
  });
  if (!validatedCandidate.ok) {
    return validatedCandidate;
  }
  return {
    ok: true,
    targetId,
    sessionId,
    signalType: 'ice',
    candidate: validatedCandidate.candidate,
  };
}

export function validateMeetingScreenAnnotation(message) {
  if (!message || typeof message !== 'object') {
    return { ok: false, error: 'annotation_invalid' };
  }
  const sessionId = normalizeBoundedId(message.sessionId);
  if (!sessionId) {
    return { ok: false, error: 'annotation_session_invalid' };
  }
  const action = message.action;
  if (typeof action !== 'string' || !MEETING_SCREEN_ANNOTATION_ACTION_SET.has(action)) {
    return { ok: false, error: 'annotation_action_invalid' };
  }
  if (action === 'pointer_hide') {
    return { ok: true, action: 'pointer_hide', sessionId };
  }
  if (action === 'pointer') {
    const coords = validateMeetingPointerCoords(message);
    if (!coords.ok) {
      return { ok: false, error: coords.error };
    }
    let color = MEETING_SCREEN_ANNOTATION_DEFAULT_POINTER_COLOR;
    if (message.color !== undefined) {
      if (typeof message.color !== 'string') {
        return { ok: false, error: 'annotation_color_invalid' };
      }
      const lowered = message.color.trim().toLowerCase();
      if (!MEETING_WHITEBOARD_COLOR_SET.has(lowered)) {
        return { ok: false, error: 'annotation_color_invalid' };
      }
      color = lowered;
    }
    return {
      ok: true,
      action: 'pointer',
      sessionId,
      x: coords.x,
      y: coords.y,
      color,
    };
  }
  const validatedStroke = validateMeetingWhiteboardStroke(message.stroke, {
    maxPoints: MEETING_SCREEN_ANNOTATION_MAX_POINTS_PER_SEGMENT,
  });
  if (!validatedStroke.ok) {
    return validatedStroke;
  }
  if (validatedStroke.stroke.tool !== 'pen') {
    return { ok: false, error: 'stroke_tool_invalid' };
  }
  let strokeId = null;
  if (message.strokeId !== undefined && message.strokeId !== null) {
    const normalizedStrokeId = normalizeBoundedId(message.strokeId, 64);
    if (!normalizedStrokeId) {
      return { ok: false, error: 'annotation_stroke_id_invalid' };
    }
    strokeId = normalizedStrokeId;
  }
  const final = message.final === undefined ? true : Boolean(message.final);
  return {
    ok: true,
    action: 'stroke',
    sessionId,
    strokeId,
    final,
    stroke: validatedStroke.stroke,
  };
}

export function computeScreenShareViewerBitrate(
  viewerCount,
  totalBitrateBps = MEETING_SCREEN_MAX_TOTAL_BITRATE_BPS,
) {
  const safeTotal =
    Number.isFinite(totalBitrateBps) && totalBitrateBps > 0
      ? Math.round(totalBitrateBps)
      : MEETING_SCREEN_MAX_TOTAL_BITRATE_BPS;
  const count = Number.isFinite(viewerCount) && viewerCount >= 1 ? Math.floor(viewerCount) : 1;
  const perViewer = Math.floor(safeTotal / count);
  return Math.max(MEETING_SCREEN_MIN_VIEWER_BITRATE_BPS, Math.min(safeTotal, perViewer));
}

function normalizeSingleMeetingScreenShare(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const sessionId = normalizeBoundedId(raw.sessionId);
  const presenterId = normalizeBoundedId(raw.presenterId);
  if (!sessionId || !presenterId) return null;
  return {
    sessionId,
    presenterId,
    presenterName: typeof raw.presenterName === 'string' ? raw.presenterName.trim() : '',
    startedAt: Number.isFinite(raw.startedAt) ? raw.startedAt : null,
  };
}

export function normalizeMeetingScreenShares(raw) {
  if (!raw) return [];
  const list = Array.isArray(raw) ? raw : [raw];
  const seenSessions = new Set();
  const seenPresenters = new Set();
  const result = [];
  for (const item of list) {
    if (result.length >= MEETING_SCREEN_MAX_SHARERS) break;
    const normalized = normalizeSingleMeetingScreenShare(item);
    if (!normalized) continue;
    if (seenSessions.has(normalized.sessionId) || seenPresenters.has(normalized.presenterId)) {
      continue;
    }
    seenSessions.add(normalized.sessionId);
    seenPresenters.add(normalized.presenterId);
    result.push(normalized);
  }
  return result;
}

export function normalizeMeetingScreenShare(raw) {
  if (Array.isArray(raw)) {
    return normalizeMeetingScreenShares(raw);
  }
  return normalizeSingleMeetingScreenShare(raw);
}

function sanitizeIceServerEntry(entry) {
  if (!entry || typeof entry !== 'object') return null;
  const rawUrls = Array.isArray(entry.urls) ? entry.urls : [entry.urls];
  const urls = rawUrls
    .filter((u) => typeof u === 'string' && SAFE_ICE_URL_RE.test(u.trim()))
    .map((u) => u.trim());
  if (urls.length === 0) return null;
  const sanitized = { urls: urls.length === 1 ? urls[0] : urls };
  if (typeof entry.username === 'string' && entry.username.trim()) {
    sanitized.username = entry.username.trim().slice(0, 256);
  }
  if (typeof entry.credential === 'string' && entry.credential.trim()) {
    sanitized.credential = entry.credential.trim().slice(0, 256);
  }
  return sanitized;
}

export function parseIceServersConfig(raw) {
  let list = null;
  if (Array.isArray(raw)) {
    list = raw;
  } else if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) list = parsed;
    } catch {
      list = null;
    }
  }
  if (!list) {
    return DEFAULT_MEETING_ICE_SERVERS.map((entry) => ({ ...entry }));
  }
  const sanitized = [];
  for (const item of list.slice(0, 8)) {
    const clean = sanitizeIceServerEntry(item);
    if (clean) sanitized.push(clean);
  }
  return sanitized.length > 0
    ? sanitized
    : DEFAULT_MEETING_ICE_SERVERS.map((entry) => ({ ...entry }));
}

export const MEETING_WATCH_ORIGIN = 'https://www.youtube-nocookie.com';
export const MEETING_WATCH_DRIFT_THRESHOLD_SEC = 1.5;
export const MEETING_WATCH_MAX_POSITION_SEC = 86_400;
export const MEETING_WATCH_TITLE_MAX_LENGTH = 140;
export const MEETING_WATCH_ACTIONS = Object.freeze(['load', 'play', 'pause', 'seek', 'clear']);
export const MEETING_WATCH_STATUSES = Object.freeze(['idle', 'playing', 'paused', 'interactive']);
export const MEETING_WATCH_MODES = Object.freeze(['video', 'interactive']);
export const MEETING_WATCH_PROVIDERS = Object.freeze([
  'youtube',
  'vimeo',
  'loom',
  'figma',
  'miro',
  'google_docs',
]);
export const MEETING_WATCH_IFRAME_SANDBOX =
  'allow-scripts allow-same-origin allow-presentation allow-popups allow-forms';

export const MEETING_WATCH_PROVIDER_CONFIG = Object.freeze({
  youtube: Object.freeze({
    id: 'youtube',
    label: 'YouTube',
    mode: 'video',
    embedOrigin: 'https://www.youtube-nocookie.com',
    supportsTransportSync: true,
  }),
  vimeo: Object.freeze({
    id: 'vimeo',
    label: 'Vimeo',
    mode: 'video',
    embedOrigin: 'https://player.vimeo.com',
    supportsTransportSync: true,
  }),
  loom: Object.freeze({
    id: 'loom',
    label: 'Loom',
    mode: 'video',
    embedOrigin: 'https://www.loom.com',
    supportsTransportSync: false,
  }),
  figma: Object.freeze({
    id: 'figma',
    label: 'Figma',
    mode: 'interactive',
    embedOrigin: 'https://www.figma.com',
    supportsTransportSync: false,
  }),
  miro: Object.freeze({
    id: 'miro',
    label: 'Miro',
    mode: 'interactive',
    embedOrigin: 'https://miro.com',
    supportsTransportSync: false,
  }),
  google_docs: Object.freeze({
    id: 'google_docs',
    label: 'Google Docs',
    mode: 'interactive',
    embedOrigin: 'https://docs.google.com',
    supportsTransportSync: false,
  }),
});

export const MEETING_WATCH_EMBED_ORIGINS = Object.freeze(
  MEETING_WATCH_PROVIDERS.map(
    (providerId) => MEETING_WATCH_PROVIDER_CONFIG[providerId].embedOrigin,
  ),
);

const YOUTUBE_VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/;
const YOUTUBE_WATCH_HOSTS = new Set(['youtube.com', 'www.youtube.com', 'm.youtube.com']);
const YOUTUBE_SHORT_HOSTS = new Set(['youtu.be', 'www.youtu.be']);
const YOUTUBE_NOCOOKIE_HOSTS = new Set(['youtube-nocookie.com', 'www.youtube-nocookie.com']);
const VIMEO_HOSTS = new Set(['vimeo.com', 'www.vimeo.com']);
const VIMEO_PLAYER_HOSTS = new Set(['player.vimeo.com']);
const VIMEO_VIDEO_ID_RE = /^\d{1,15}$/;
const VIMEO_HASH_RE = /^[A-Za-z0-9]{6,32}$/;
const LOOM_HOSTS = new Set(['loom.com', 'www.loom.com']);
const LOOM_VIDEO_ID_RE = /^[A-Za-z0-9_-]{8,64}$/;
const FIGMA_HOSTS = new Set(['figma.com', 'www.figma.com']);
const FIGMA_TYPES = new Set(['file', 'design', 'proto', 'board', 'slides', 'deck']);
const FIGMA_KEY_RE = /^[A-Za-z0-9_-]{4,128}$/;
const FIGMA_SLUG_RE = /^[A-Za-z0-9._~%-]{1,128}$/;
const FIGMA_NODE_ID_RE = /^[A-Za-z0-9:%_-]{1,64}$/;
const MIRO_HOSTS = new Set(['miro.com', 'www.miro.com']);
const MIRO_BOARD_ID_RE = /^[A-Za-z0-9_=-]{4,128}$/;
const GOOGLE_DOCS_HOSTS = new Set(['docs.google.com']);
const GOOGLE_DOCS_TYPES = new Set(['document', 'spreadsheets', 'presentation']);
const GOOGLE_DOCS_ID_RE = /^[A-Za-z0-9_-]{8,128}$/;
const MEETING_WATCH_ACTION_SET = new Set(MEETING_WATCH_ACTIONS);
const MEETING_WATCH_PROVIDER_SET = new Set(MEETING_WATCH_PROVIDERS);
const MEETING_WATCH_MAX_URL_LENGTH = 1024;

export function isValidYouTubeVideoId(value) {
  return typeof value === 'string' && YOUTUBE_VIDEO_ID_RE.test(value);
}

export function getMeetingWatchProviderConfig(provider) {
  if (typeof provider !== 'string' || !MEETING_WATCH_PROVIDER_SET.has(provider)) return null;
  return MEETING_WATCH_PROVIDER_CONFIG[provider];
}

export function parseYouTubeVideoId(input) {
  if (typeof input !== 'string') {
    return { ok: false, error: 'watch_url_invalid' };
  }
  const trimmed = input.trim();
  if (!trimmed || trimmed.length > 512) {
    return { ok: false, error: 'watch_url_invalid' };
  }
  if (YOUTUBE_VIDEO_ID_RE.test(trimmed)) {
    return {
      ok: true,
      videoId: trimmed,
      canonicalUrl: `https://youtu.be/${trimmed}`,
    };
  }
  let url;
  try {
    url = new URL(trimmed);
  } catch {
    return { ok: false, error: 'watch_url_invalid' };
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    return { ok: false, error: 'watch_url_invalid' };
  }
  if (url.username || url.password) {
    return { ok: false, error: 'watch_url_invalid' };
  }
  const host = url.hostname.toLowerCase();
  const segments = url.pathname.split('/').filter(Boolean);
  let candidateId = null;

  if (YOUTUBE_SHORT_HOSTS.has(host)) {
    if (segments.length === 1) {
      candidateId = segments[0];
    }
  } else if (YOUTUBE_WATCH_HOSTS.has(host)) {
    if (url.pathname === '/watch' || url.pathname === '/watch/') {
      candidateId = url.searchParams.get('v');
    } else if (segments.length === 2 && segments[0] === 'embed') {
      candidateId = segments[1];
    }
  } else if (YOUTUBE_NOCOOKIE_HOSTS.has(host)) {
    if (segments.length === 2 && segments[0] === 'embed') {
      candidateId = segments[1];
    }
  }

  if (!isValidYouTubeVideoId(candidateId)) {
    return { ok: false, error: 'watch_url_invalid' };
  }
  return {
    ok: true,
    videoId: candidateId,
    canonicalUrl: `https://youtu.be/${candidateId}`,
  };
}

export function buildYouTubeEmbedUrl(videoId, { origin = null } = {}) {
  if (!isValidYouTubeVideoId(videoId)) return null;
  const params = new URLSearchParams({
    enablejsapi: '1',
    rel: '0',
    modestbranding: '1',
    playsinline: '1',
  });
  if (typeof origin === 'string' && /^https?:\/\/[^/\s]+$/i.test(origin.trim())) {
    params.set('origin', origin.trim());
  }
  return `${MEETING_WATCH_ORIGIN}/embed/${videoId}?${params.toString()}`;
}

function parseFigmaUrl(url, allowEmbedUnwrap = true) {
  const host = url.hostname.toLowerCase();
  if (!FIGMA_HOSTS.has(host) || url.protocol !== 'https:' || url.username || url.password) {
    return null;
  }
  const segments = url.pathname.split('/').filter(Boolean);
  if (allowEmbedUnwrap && segments.length === 1 && segments[0] === 'embed') {
    const innerRaw = url.searchParams.get('url');
    if (!innerRaw || innerRaw.length > MEETING_WATCH_MAX_URL_LENGTH) return null;
    let innerUrl;
    try {
      innerUrl = new URL(innerRaw);
    } catch {
      return null;
    }
    return parseFigmaUrl(innerUrl, false);
  }
  if (segments.length < 2 || segments.length > 3) return null;
  const [kind, key, slug] = segments;
  if (!FIGMA_TYPES.has(kind) || !FIGMA_KEY_RE.test(key)) return null;
  if (slug !== undefined && !FIGMA_SLUG_RE.test(slug)) return null;

  let canonicalUrl = `https://www.figma.com/${kind}/${key}`;
  if (slug) canonicalUrl += `/${slug}`;
  const nodeId = url.searchParams.get('node-id');
  if (nodeId && FIGMA_NODE_ID_RE.test(nodeId)) {
    canonicalUrl += `?node-id=${encodeURIComponent(nodeId)}`;
  }
  const embedParams = new URLSearchParams({
    embed_host: 'coco',
    url: canonicalUrl,
  });
  return {
    ok: true,
    provider: 'figma',
    mode: 'interactive',
    resourceId: key,
    videoId: null,
    canonicalUrl,
    embedUrl: `https://www.figma.com/embed?${embedParams.toString()}`,
  };
}

export function parseMeetingWatchUrl(input) {
  if (typeof input !== 'string') {
    return { ok: false, error: 'watch_url_invalid' };
  }
  const trimmed = input.trim();
  if (!trimmed || trimmed.length > MEETING_WATCH_MAX_URL_LENGTH) {
    return { ok: false, error: 'watch_url_invalid' };
  }

  const yt = parseYouTubeVideoId(trimmed);
  if (yt.ok) {
    return {
      ok: true,
      provider: 'youtube',
      mode: 'video',
      resourceId: yt.videoId,
      videoId: yt.videoId,
      canonicalUrl: yt.canonicalUrl,
      embedUrl: buildYouTubeEmbedUrl(yt.videoId),
    };
  }

  let url;
  try {
    url = new URL(trimmed);
  } catch {
    return { ok: false, error: 'watch_url_invalid' };
  }
  if (url.protocol !== 'https:') {
    return { ok: false, error: 'watch_url_invalid' };
  }
  if (url.username || url.password) {
    return { ok: false, error: 'watch_url_invalid' };
  }

  const host = url.hostname.toLowerCase();
  const segments = url.pathname.split('/').filter(Boolean);

  if (VIMEO_HOSTS.has(host) || VIMEO_PLAYER_HOSTS.has(host)) {
    let vimeoId = null;
    let hash = null;
    if (VIMEO_PLAYER_HOSTS.has(host)) {
      if (segments.length === 2 && segments[0] === 'video' && VIMEO_VIDEO_ID_RE.test(segments[1])) {
        vimeoId = segments[1];
        const queryHash = url.searchParams.get('h');
        if (queryHash && VIMEO_HASH_RE.test(queryHash)) hash = queryHash;
      }
    } else if (segments.length === 1 && VIMEO_VIDEO_ID_RE.test(segments[0])) {
      vimeoId = segments[0];
    } else if (
      segments.length === 2 &&
      VIMEO_VIDEO_ID_RE.test(segments[0]) &&
      VIMEO_HASH_RE.test(segments[1])
    ) {
      vimeoId = segments[0];
      hash = segments[1];
    } else if (
      segments.length === 3 &&
      segments[0] === 'channels' &&
      VIMEO_VIDEO_ID_RE.test(segments[2])
    ) {
      vimeoId = segments[2];
    } else if (
      segments.length === 3 &&
      segments[0] === 'manage' &&
      segments[1] === 'videos' &&
      VIMEO_VIDEO_ID_RE.test(segments[2])
    ) {
      vimeoId = segments[2];
    } else if (
      segments.length === 4 &&
      segments[0] === 'groups' &&
      segments[2] === 'videos' &&
      VIMEO_VIDEO_ID_RE.test(segments[3])
    ) {
      vimeoId = segments[3];
    }
    if (!vimeoId) return { ok: false, error: 'watch_url_invalid' };
    const embedParams = new URLSearchParams({ dnt: '1' });
    if (hash) embedParams.set('h', hash);
    return {
      ok: true,
      provider: 'vimeo',
      mode: 'video',
      resourceId: vimeoId,
      videoId: null,
      canonicalUrl: hash ? `https://vimeo.com/${vimeoId}/${hash}` : `https://vimeo.com/${vimeoId}`,
      embedUrl: `https://player.vimeo.com/video/${vimeoId}?${embedParams.toString()}`,
    };
  }

  if (LOOM_HOSTS.has(host)) {
    if (
      segments.length === 2 &&
      (segments[0] === 'share' || segments[0] === 'embed') &&
      LOOM_VIDEO_ID_RE.test(segments[1])
    ) {
      const loomId = segments[1];
      return {
        ok: true,
        provider: 'loom',
        mode: 'video',
        resourceId: loomId,
        videoId: null,
        canonicalUrl: `https://www.loom.com/share/${loomId}`,
        embedUrl: `https://www.loom.com/embed/${loomId}`,
      };
    }
    return { ok: false, error: 'watch_url_invalid' };
  }

  if (FIGMA_HOSTS.has(host)) {
    const parsedFigma = parseFigmaUrl(url, true);
    if (parsedFigma) return parsedFigma;
    return { ok: false, error: 'watch_url_invalid' };
  }

  if (MIRO_HOSTS.has(host)) {
    if (
      segments.length === 3 &&
      segments[0] === 'app' &&
      (segments[1] === 'board' || segments[1] === 'live-embed') &&
      MIRO_BOARD_ID_RE.test(segments[2])
    ) {
      const boardId = segments[2];
      return {
        ok: true,
        provider: 'miro',
        mode: 'interactive',
        resourceId: boardId,
        videoId: null,
        canonicalUrl: `https://miro.com/app/board/${boardId}/`,
        embedUrl: `https://miro.com/app/live-embed/${boardId}/`,
      };
    }
    return { ok: false, error: 'watch_url_invalid' };
  }

  if (GOOGLE_DOCS_HOSTS.has(host)) {
    if (
      segments.length >= 3 &&
      GOOGLE_DOCS_TYPES.has(segments[0]) &&
      segments[1] === 'd' &&
      GOOGLE_DOCS_ID_RE.test(segments[2])
    ) {
      const docType = segments[0];
      const docId = segments[2];
      const embedSuffix = docType === 'presentation' ? 'embed' : 'preview';
      return {
        ok: true,
        provider: 'google_docs',
        mode: 'interactive',
        resourceId: `${docType}/${docId}`,
        videoId: null,
        canonicalUrl: `https://docs.google.com/${docType}/d/${docId}/edit`,
        embedUrl: `https://docs.google.com/${docType}/d/${docId}/${embedSuffix}`,
      };
    }
    return { ok: false, error: 'watch_url_invalid' };
  }

  return { ok: false, error: 'watch_url_invalid' };
}

export function isAllowedMeetingWatchEmbedUrl(rawUrl, provider = null) {
  if (
    typeof rawUrl !== 'string' ||
    !rawUrl.trim() ||
    rawUrl.length > MEETING_WATCH_MAX_URL_LENGTH
  ) {
    return false;
  }
  let url;
  try {
    url = new URL(rawUrl);
  } catch {
    return false;
  }
  if (url.protocol !== 'https:' || url.username || url.password) {
    return false;
  }
  if (provider) {
    const config = getMeetingWatchProviderConfig(provider);
    return Boolean(config && url.origin === config.embedOrigin);
  }
  return MEETING_WATCH_EMBED_ORIGINS.includes(url.origin);
}

export function buildMeetingWatchEmbedUrl(watch, { origin = null } = {}) {
  if (!watch || typeof watch !== 'object') return null;
  const provider = watch.provider ?? (isValidYouTubeVideoId(watch.videoId) ? 'youtube' : null);
  if (provider === 'youtube') {
    const videoId = watch.videoId ?? watch.resourceId;
    return buildYouTubeEmbedUrl(videoId, { origin });
  }
  if (
    typeof watch.embedUrl === 'string' &&
    isAllowedMeetingWatchEmbedUrl(watch.embedUrl, provider)
  ) {
    return watch.embedUrl;
  }
  if (typeof watch.canonicalUrl === 'string') {
    const parsed = parseMeetingWatchUrl(watch.canonicalUrl);
    if (parsed.ok && parsed.provider === provider) {
      return parsed.embedUrl;
    }
  }
  return null;
}

export function clampMeetingWatchPositionSec(value, maxSec = MEETING_WATCH_MAX_POSITION_SEC) {
  const num = Number(value);
  if (!Number.isFinite(num) || num < 0) return null;
  const upper =
    Number.isFinite(maxSec) && maxSec > 0
      ? Math.min(MEETING_WATCH_MAX_POSITION_SEC, maxSec)
      : MEETING_WATCH_MAX_POSITION_SEC;
  return Math.round(Math.min(upper, num) * 1000) / 1000;
}

export function normalizeMeetingWatchTitle(value) {
  return normalizePollText(value, MEETING_WATCH_TITLE_MAX_LENGTH);
}

export function createIdleMeetingWatch() {
  return {
    status: 'idle',
    provider: null,
    mode: null,
    resourceId: null,
    embedUrl: null,
    canonicalUrl: null,
    videoId: null,
    title: '',
    positionSec: 0,
    durationSec: 0,
    updatedAtMs: null,
    updatedById: null,
    updatedByName: '',
  };
}

export function computeMeetingWatchPositionSec(watch, nowMs = Date.now()) {
  if (!watch || watch.status === 'idle' || watch.mode === 'interactive') {
    return 0;
  }
  const hasResource = Boolean(
    (typeof watch.resourceId === 'string' && watch.resourceId) ||
      isValidYouTubeVideoId(watch.videoId),
  );
  if (!hasResource) {
    return 0;
  }
  const basePos = clampMeetingWatchPositionSec(watch.positionSec) ?? 0;
  const durationSec = clampMeetingWatchPositionSec(watch.durationSec) ?? 0;
  if (watch.status === 'playing' && Number.isFinite(watch.updatedAtMs) && Number.isFinite(nowMs)) {
    const elapsedSec = Math.max(0, (nowMs - watch.updatedAtMs) / 1000);
    const livePos = basePos + elapsedSec;
    return durationSec > 0
      ? Math.min(durationSec, Math.round(livePos * 1000) / 1000)
      : Math.min(MEETING_WATCH_MAX_POSITION_SEC, Math.round(livePos * 1000) / 1000);
  }
  return durationSec > 0 ? Math.min(durationSec, basePos) : basePos;
}

export function formatMeetingWatchTime(seconds) {
  const safe = Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds) : 0;
  const hours = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  const mm = String(mins).padStart(2, '0');
  const ss = String(secs).padStart(2, '0');
  return hours > 0 ? `${hours}:${mm}:${ss}` : `${mm}:${ss}`;
}

export function normalizeMeetingWatch(raw, { serverNow = null, localNow = Date.now() } = {}) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || raw.status === 'idle') {
    return createIdleMeetingWatch();
  }

  let provider = getMeetingWatchProviderConfig(raw.provider)?.id ?? null;
  let resourceId =
    typeof raw.resourceId === 'string' && raw.resourceId.trim().length > 0
      ? raw.resourceId.trim()
      : null;
  let videoId = isValidYouTubeVideoId(raw.videoId) ? raw.videoId : null;
  let embedUrl = null;
  let canonicalUrl = null;

  if (!provider && videoId) {
    provider = 'youtube';
    resourceId = videoId;
  }

  if (typeof raw.canonicalUrl === 'string' && raw.canonicalUrl.trim()) {
    const parsedCanonical = parseMeetingWatchUrl(raw.canonicalUrl);
    if (parsedCanonical.ok && (!provider || parsedCanonical.provider === provider)) {
      provider = parsedCanonical.provider;
      resourceId = parsedCanonical.resourceId;
      videoId = parsedCanonical.videoId;
      canonicalUrl = parsedCanonical.canonicalUrl;
      embedUrl = parsedCanonical.embedUrl;
    }
  }

  const config = getMeetingWatchProviderConfig(provider);
  if (!config) {
    return createIdleMeetingWatch();
  }

  if (provider === 'youtube') {
    const ytId = isValidYouTubeVideoId(videoId)
      ? videoId
      : isValidYouTubeVideoId(resourceId)
        ? resourceId
        : null;
    if (!ytId) return createIdleMeetingWatch();
    videoId = ytId;
    resourceId = ytId;
    canonicalUrl = canonicalUrl ?? `https://youtu.be/${ytId}`;
    embedUrl = buildYouTubeEmbedUrl(ytId);
  } else {
    if (!resourceId) return createIdleMeetingWatch();
    if (!embedUrl && isAllowedMeetingWatchEmbedUrl(raw.embedUrl, provider)) {
      embedUrl = raw.embedUrl.trim();
    }
    if (!embedUrl) {
      return createIdleMeetingWatch();
    }
    videoId = null;
  }

  const mode = config.mode;
  const status =
    mode === 'interactive' ? 'interactive' : raw.status === 'playing' ? 'playing' : 'paused';
  const positionSec =
    mode === 'interactive' ? 0 : (clampMeetingWatchPositionSec(raw.positionSec) ?? 0);
  const durationSec =
    mode === 'interactive' ? 0 : (clampMeetingWatchPositionSec(raw.durationSec) ?? 0);
  const clockOffset =
    Number.isFinite(serverNow) && Number.isFinite(localNow) ? localNow - serverNow : 0;
  const updatedAtMs = Number.isFinite(raw.updatedAtMs)
    ? Math.round(raw.updatedAtMs + clockOffset)
    : localNow;
  return {
    status,
    provider,
    mode,
    resourceId,
    embedUrl,
    canonicalUrl,
    videoId,
    title: normalizeMeetingWatchTitle(raw.title),
    positionSec,
    durationSec,
    updatedAtMs,
    updatedById: normalizeBoundedId(raw.updatedById) ?? null,
    updatedByName: typeof raw.updatedByName === 'string' ? raw.updatedByName.trim() : '',
  };
}

export function validateMeetingWatchAction(message) {
  if (!message || typeof message !== 'object' || Array.isArray(message)) {
    return { ok: false, error: 'watch_invalid' };
  }
  const action = message.action;
  if (typeof action !== 'string' || !MEETING_WATCH_ACTION_SET.has(action)) {
    return { ok: false, error: 'watch_action_invalid' };
  }
  if (action === 'clear') {
    return { ok: true, action: 'clear' };
  }
  if (action === 'load') {
    const rawInput =
      typeof message.url === 'string' && message.url.trim() ? message.url : message.videoId;
    const parsed = parseMeetingWatchUrl(rawInput);
    if (!parsed.ok) {
      return { ok: false, error: 'watch_url_invalid' };
    }
    let positionSec = 0;
    if (message.positionSec !== undefined) {
      const clamped = clampMeetingWatchPositionSec(message.positionSec);
      if (clamped === null) return { ok: false, error: 'watch_position_invalid' };
      positionSec = parsed.mode === 'interactive' ? 0 : clamped;
    }
    let durationSec = 0;
    if (message.durationSec !== undefined) {
      const clampedDuration = clampMeetingWatchPositionSec(message.durationSec);
      if (clampedDuration === null) return { ok: false, error: 'watch_duration_invalid' };
      durationSec = parsed.mode === 'interactive' ? 0 : clampedDuration;
    }
    return {
      ok: true,
      action: 'load',
      provider: parsed.provider,
      mode: parsed.mode,
      resourceId: parsed.resourceId,
      videoId: parsed.videoId,
      canonicalUrl: parsed.canonicalUrl,
      embedUrl: parsed.embedUrl,
      title: normalizeMeetingWatchTitle(message.title),
      positionSec,
      durationSec,
    };
  }
  let positionSec = null;
  if (message.positionSec !== undefined) {
    positionSec = clampMeetingWatchPositionSec(message.positionSec);
    if (positionSec === null) {
      return { ok: false, error: 'watch_position_invalid' };
    }
  } else if (action === 'seek') {
    return { ok: false, error: 'watch_position_invalid' };
  }
  let durationSec = null;
  if (message.durationSec !== undefined) {
    durationSec = clampMeetingWatchPositionSec(message.durationSec);
    if (durationSec === null) {
      return { ok: false, error: 'watch_duration_invalid' };
    }
  }
  const title = message.title !== undefined ? normalizeMeetingWatchTitle(message.title) : null;
  return {
    ok: true,
    action,
    positionSec,
    durationSec,
    title,
  };
}

export const MEETING_WHITEBOARD_TEMPLATE_IDS = Object.freeze([
  'retro',
  'kanban',
  'brainstorm',
  'matrix_2x2',
]);

export const MEETING_WHITEBOARD_TEMPLATE_TARGET_MODES = Object.freeze(['new_page', 'current_page']);

export const MEETING_WHITEBOARD_TEMPLATES = Object.freeze([
  Object.freeze({
    id: 'retro',
    defaultTitle: 'Retro',
    labelKey: 'meeting.boardTemplateRetro',
    items: Object.freeze([
      Object.freeze({
        type: 'rect',
        x: 0.04,
        y: 0.08,
        w: 0.29,
        h: 0.84,
        color: '#3ce8c9',
        text: '',
      }),
      Object.freeze({
        type: 'rect',
        x: 0.355,
        y: 0.08,
        w: 0.29,
        h: 0.84,
        color: '#fabc45',
        text: '',
      }),
      Object.freeze({
        type: 'rect',
        x: 0.67,
        y: 0.08,
        w: 0.29,
        h: 0.84,
        color: '#ffb4ab',
        text: '',
      }),
      Object.freeze({
        type: 'text',
        x: 0.06,
        y: 0.1,
        w: 0.25,
        h: 0.08,
        color: '#3ce8c9',
        text: 'Went well',
      }),
      Object.freeze({
        type: 'text',
        x: 0.375,
        y: 0.1,
        w: 0.25,
        h: 0.08,
        color: '#fabc45',
        text: 'To improve',
      }),
      Object.freeze({
        type: 'text',
        x: 0.69,
        y: 0.1,
        w: 0.25,
        h: 0.08,
        color: '#ffb4ab',
        text: 'Action items',
      }),
      Object.freeze({
        type: 'sticky',
        x: 0.065,
        y: 0.22,
        w: 0.24,
        h: 0.18,
        color: '#3ce8c9',
        text: 'Wins & highlights…',
      }),
      Object.freeze({
        type: 'sticky',
        x: 0.065,
        y: 0.44,
        w: 0.24,
        h: 0.18,
        color: '#3ce8c9',
        text: 'What helped the team…',
      }),
      Object.freeze({
        type: 'sticky',
        x: 0.38,
        y: 0.22,
        w: 0.24,
        h: 0.18,
        color: '#fabc45',
        text: 'Friction or blockers…',
      }),
      Object.freeze({
        type: 'sticky',
        x: 0.38,
        y: 0.44,
        w: 0.24,
        h: 0.18,
        color: '#fabc45',
        text: 'What could be smoother…',
      }),
      Object.freeze({
        type: 'sticky',
        x: 0.695,
        y: 0.22,
        w: 0.24,
        h: 0.18,
        color: '#ffb4ab',
        text: 'Next sprint action…',
      }),
      Object.freeze({
        type: 'sticky',
        x: 0.695,
        y: 0.44,
        w: 0.24,
        h: 0.18,
        color: '#ffb4ab',
        text: 'Owner & follow-up…',
      }),
    ]),
  }),
  Object.freeze({
    id: 'kanban',
    defaultTitle: 'Kanban',
    labelKey: 'meeting.boardTemplateKanban',
    items: Object.freeze([
      Object.freeze({
        type: 'rect',
        x: 0.04,
        y: 0.08,
        w: 0.29,
        h: 0.84,
        color: '#e0e0fe',
        text: '',
      }),
      Object.freeze({
        type: 'rect',
        x: 0.355,
        y: 0.08,
        w: 0.29,
        h: 0.84,
        color: '#fabc45',
        text: '',
      }),
      Object.freeze({
        type: 'rect',
        x: 0.67,
        y: 0.08,
        w: 0.29,
        h: 0.84,
        color: '#3ce8c9',
        text: '',
      }),
      Object.freeze({
        type: 'text',
        x: 0.06,
        y: 0.1,
        w: 0.25,
        h: 0.08,
        color: '#e0e0fe',
        text: 'To do',
      }),
      Object.freeze({
        type: 'text',
        x: 0.375,
        y: 0.1,
        w: 0.25,
        h: 0.08,
        color: '#fabc45',
        text: 'In progress',
      }),
      Object.freeze({
        type: 'text',
        x: 0.69,
        y: 0.1,
        w: 0.25,
        h: 0.08,
        color: '#3ce8c9',
        text: 'Done',
      }),
      Object.freeze({
        type: 'sticky',
        x: 0.065,
        y: 0.22,
        w: 0.24,
        h: 0.18,
        color: '#e0e0fe',
        text: 'Backlog task…',
      }),
      Object.freeze({
        type: 'sticky',
        x: 0.065,
        y: 0.44,
        w: 0.24,
        h: 0.18,
        color: '#e0e0fe',
        text: 'Next priority…',
      }),
      Object.freeze({
        type: 'sticky',
        x: 0.38,
        y: 0.22,
        w: 0.24,
        h: 0.18,
        color: '#fabc45',
        text: 'Active work…',
      }),
      Object.freeze({
        type: 'sticky',
        x: 0.38,
        y: 0.44,
        w: 0.24,
        h: 0.18,
        color: '#fabc45',
        text: 'In review…',
      }),
      Object.freeze({
        type: 'sticky',
        x: 0.695,
        y: 0.22,
        w: 0.24,
        h: 0.18,
        color: '#3ce8c9',
        text: 'Completed…',
      }),
      Object.freeze({
        type: 'sticky',
        x: 0.695,
        y: 0.44,
        w: 0.24,
        h: 0.18,
        color: '#3ce8c9',
        text: 'Shipped…',
      }),
    ]),
  }),
  Object.freeze({
    id: 'brainstorm',
    defaultTitle: 'Brainstorm',
    labelKey: 'meeting.boardTemplateBrainstorm',
    items: Object.freeze([
      Object.freeze({
        type: 'rect',
        x: 0.37,
        y: 0.38,
        w: 0.26,
        h: 0.24,
        color: '#3ce8c9',
        text: '',
      }),
      Object.freeze({
        type: 'text',
        x: 0.39,
        y: 0.45,
        w: 0.22,
        h: 0.1,
        color: '#3ce8c9',
        text: 'Central topic',
      }),
      Object.freeze({
        type: 'sticky',
        x: 0.08,
        y: 0.1,
        w: 0.22,
        h: 0.18,
        color: '#fabc45',
        text: 'Wild idea…',
      }),
      Object.freeze({
        type: 'sticky',
        x: 0.7,
        y: 0.1,
        w: 0.22,
        h: 0.18,
        color: '#3ce8c9',
        text: 'Quick win…',
      }),
      Object.freeze({
        type: 'sticky',
        x: 0.06,
        y: 0.41,
        w: 0.22,
        h: 0.18,
        color: '#e0e0fe',
        text: 'User insight…',
      }),
      Object.freeze({
        type: 'sticky',
        x: 0.72,
        y: 0.41,
        w: 0.22,
        h: 0.18,
        color: '#ffb4ab',
        text: 'Open question…',
      }),
      Object.freeze({
        type: 'sticky',
        x: 0.08,
        y: 0.72,
        w: 0.22,
        h: 0.18,
        color: '#3ce8c9',
        text: 'Experiment…',
      }),
      Object.freeze({
        type: 'sticky',
        x: 0.7,
        y: 0.72,
        w: 0.22,
        h: 0.18,
        color: '#fabc45',
        text: 'Next step…',
      }),
    ]),
  }),
  Object.freeze({
    id: 'matrix_2x2',
    defaultTitle: '2x2 Matrix',
    labelKey: 'meeting.boardTemplateMatrix',
    items: Object.freeze([
      Object.freeze({
        type: 'rect',
        x: 0.05,
        y: 0.08,
        w: 0.43,
        h: 0.4,
        color: '#3ce8c9',
        text: '',
      }),
      Object.freeze({
        type: 'rect',
        x: 0.52,
        y: 0.08,
        w: 0.43,
        h: 0.4,
        color: '#fabc45',
        text: '',
      }),
      Object.freeze({
        type: 'rect',
        x: 0.05,
        y: 0.52,
        w: 0.43,
        h: 0.4,
        color: '#e0e0fe',
        text: '',
      }),
      Object.freeze({
        type: 'rect',
        x: 0.52,
        y: 0.52,
        w: 0.43,
        h: 0.4,
        color: '#ffb4ab',
        text: '',
      }),
      Object.freeze({
        type: 'text',
        x: 0.07,
        y: 0.1,
        w: 0.36,
        h: 0.07,
        color: '#3ce8c9',
        text: 'Quick wins (High impact)',
      }),
      Object.freeze({
        type: 'text',
        x: 0.54,
        y: 0.1,
        w: 0.36,
        h: 0.07,
        color: '#fabc45',
        text: 'Major projects',
      }),
      Object.freeze({
        type: 'text',
        x: 0.07,
        y: 0.54,
        w: 0.36,
        h: 0.07,
        color: '#e0e0fe',
        text: 'Fill-ins (Low effort)',
      }),
      Object.freeze({
        type: 'text',
        x: 0.54,
        y: 0.54,
        w: 0.36,
        h: 0.07,
        color: '#ffb4ab',
        text: 'Reconsider',
      }),
      Object.freeze({
        type: 'sticky',
        x: 0.08,
        y: 0.21,
        w: 0.24,
        h: 0.18,
        color: '#3ce8c9',
        text: 'High impact, low effort…',
      }),
      Object.freeze({
        type: 'sticky',
        x: 0.55,
        y: 0.21,
        w: 0.24,
        h: 0.18,
        color: '#fabc45',
        text: 'Strategic initiative…',
      }),
      Object.freeze({
        type: 'sticky',
        x: 0.08,
        y: 0.65,
        w: 0.24,
        h: 0.18,
        color: '#e0e0fe',
        text: 'Easy polish…',
      }),
      Object.freeze({
        type: 'sticky',
        x: 0.55,
        y: 0.65,
        w: 0.24,
        h: 0.18,
        color: '#ffb4ab',
        text: 'Defer or drop…',
      }),
    ]),
  }),
]);

const MEETING_WHITEBOARD_TEMPLATES_BY_ID = new Map(
  MEETING_WHITEBOARD_TEMPLATES.map((template) => [template.id, template]),
);

export function getMeetingWhiteboardTemplate(templateId) {
  if (typeof templateId !== 'string') return null;
  const trimmed = templateId.trim();
  if (!trimmed) return null;
  return MEETING_WHITEBOARD_TEMPLATES_BY_ID.get(trimmed) ?? null;
}

export function buildMeetingWhiteboardTemplateItems(templateId) {
  const template = getMeetingWhiteboardTemplate(templateId);
  if (!template) return null;
  const items = [];
  for (const rawItem of template.items) {
    const validated = validateMeetingWhiteboardItem(rawItem);
    if (!validated.ok) return null;
    items.push(validated.item);
  }
  return items;
}
