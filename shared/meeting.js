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

export function validatePollDraft({ question, options } = {}) {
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
