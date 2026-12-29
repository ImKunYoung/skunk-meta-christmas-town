const HALF_HOUR_MS = 30 * 60 * 1000;
const DEFAULT_CALENDAR_DURATION_MINUTES = 60;
const MAX_CALENDAR_DURATION_MINUTES = 24 * 60;
const DEFAULT_CALENDAR_TITLE = 'Land of the Dead meetup';

function pad2(value) {
  return String(value).padStart(2, '0');
}

function stripControlChars(value, { allowNewlines = false } = {}) {
  if (typeof value !== 'string') return '';
  let out = '';
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (allowNewlines && (code === 10 || code === 13)) {
      out += value[i];
    } else if (code >= 32 && code !== 127) {
      out += value[i];
    }
  }
  return out;
}

function sanitizeSingleLine(value, fallback = '') {
  if (typeof value !== 'string') return fallback;
  const cleaned = stripControlChars(value.replace(/[\r\n]+/g, ' ')).trim();
  return cleaned || fallback;
}

function sanitizeDescription(value) {
  if (typeof value !== 'string') return '';
  return stripControlChars(value.replace(/\r\n/g, '\n').replace(/\r/g, '\n'), {
    allowNewlines: true,
  }).trim();
}

function escapeIcsText(value) {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\n/g, '\\n');
}

function formatIcsUtcTimestamp(date) {
  return (
    `${date.getUTCFullYear()}${pad2(date.getUTCMonth() + 1)}${pad2(date.getUTCDate())}` +
    `T${pad2(date.getUTCHours())}${pad2(date.getUTCMinutes())}${pad2(date.getUTCSeconds())}Z`
  );
}

export function getNextHalfHourDate(now = new Date()) {
  const base = now instanceof Date && !Number.isNaN(now.getTime()) ? now : new Date();
  const nextMs = Math.ceil((base.getTime() + 1) / HALF_HOUR_MS) * HALF_HOUR_MS;
  return new Date(nextMs);
}

function resolveCalendarStartDate(startTime, now = new Date()) {
  if (startTime instanceof Date && !Number.isNaN(startTime.getTime())) {
    return new Date(startTime.getTime());
  }
  if (typeof startTime === 'number' && Number.isFinite(startTime)) {
    const parsed = new Date(startTime);
    if (!Number.isNaN(parsed.getTime())) return parsed;
  }
  if (typeof startTime === 'string') {
    const trimmed = startTime.trim();
    if (trimmed) {
      const normalized = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}(:\d{2})?$/.test(trimmed)
        ? trimmed.replace(' ', 'T')
        : trimmed;
      const parsed = new Date(normalized);
      if (!Number.isNaN(parsed.getTime())) return parsed;
    }
  }
  return getNextHalfHourDate(now);
}

function resolveDurationMinutes(durationMinutes) {
  const parsed = Number(durationMinutes);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return DEFAULT_CALENDAR_DURATION_MINUTES;
  }
  return Math.min(Math.round(parsed), MAX_CALENDAR_DURATION_MINUTES);
}

function composeCalendarDescription(description, url) {
  const cleanDesc = sanitizeDescription(description);
  const cleanUrl = sanitizeSingleLine(url);
  if (!cleanUrl) return cleanDesc;
  if (!cleanDesc) return cleanUrl;
  if (cleanDesc.includes(cleanUrl)) return cleanDesc;
  return `${cleanDesc}\n\n${cleanUrl}`;
}

export function formatCalendarFilename(title, startTime, now = new Date()) {
  const start = resolveCalendarStartDate(startTime, now);
  const cleanTitle = sanitizeSingleLine(title).toLowerCase();
  const slug =
    cleanTitle
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 48) || 'coco-invite';
  const stamp = `${start.getUTCFullYear()}${pad2(start.getUTCMonth() + 1)}${pad2(start.getUTCDate())}-${pad2(start.getUTCHours())}${pad2(start.getUTCMinutes())}`;
  return `${slug}-${stamp}.ics`;
}

export function buildCalendarInviteIcs({
  title,
  startTime,
  durationMinutes = DEFAULT_CALENDAR_DURATION_MINUTES,
  url = '',
  description = '',
  uid,
  now = new Date(),
} = {}) {
  const nowDate = now instanceof Date && !Number.isNaN(now.getTime()) ? now : new Date();
  const startDate = resolveCalendarStartDate(startTime, nowDate);
  const minutes = resolveDurationMinutes(durationMinutes);
  const endDate = new Date(startDate.getTime() + minutes * 60_000);
  const cleanTitle = sanitizeSingleLine(title, DEFAULT_CALENDAR_TITLE);
  const cleanUrl = sanitizeSingleLine(url);
  const fullDescription = composeCalendarDescription(description, cleanUrl);
  const dtStamp = formatIcsUtcTimestamp(nowDate);
  const dtStart = formatIcsUtcTimestamp(startDate);
  const dtEnd = formatIcsUtcTimestamp(endDate);
  const slug =
    cleanTitle
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 24) || 'meetup';
  const resolvedUid = sanitizeSingleLine(uid) || `${dtStart}-${slug}@coco-land-of-the-dead`;

  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Land of the Dead//Invite//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:${resolvedUid}`,
    `DTSTAMP:${dtStamp}`,
    `DTSTART:${dtStart}`,
    `DTEND:${dtEnd}`,
    `SUMMARY:${escapeIcsText(cleanTitle)}`,
  ];
  if (cleanUrl) {
    lines.push(`LOCATION:${escapeIcsText(cleanUrl)}`);
  }
  if (fullDescription) {
    lines.push(`DESCRIPTION:${escapeIcsText(fullDescription)}`);
  }
  if (cleanUrl) {
    lines.push(`URL:${cleanUrl}`);
  }
  lines.push('END:VEVENT', 'END:VCALENDAR');
  return `${lines.join('\r\n')}\r\n`;
}

export function buildGoogleCalendarUrl({
  title,
  startTime,
  durationMinutes = DEFAULT_CALENDAR_DURATION_MINUTES,
  url = '',
  description = '',
  now = new Date(),
} = {}) {
  const nowDate = now instanceof Date && !Number.isNaN(now.getTime()) ? now : new Date();
  const startDate = resolveCalendarStartDate(startTime, nowDate);
  const minutes = resolveDurationMinutes(durationMinutes);
  const endDate = new Date(startDate.getTime() + minutes * 60_000);
  const cleanTitle = sanitizeSingleLine(title, DEFAULT_CALENDAR_TITLE);
  const cleanUrl = sanitizeSingleLine(url);
  const fullDescription = composeCalendarDescription(description, cleanUrl);

  const calendarUrl = new URL('https://calendar.google.com/calendar/render');
  calendarUrl.searchParams.set('action', 'TEMPLATE');
  calendarUrl.searchParams.set('text', cleanTitle);
  calendarUrl.searchParams.set(
    'dates',
    `${formatIcsUtcTimestamp(startDate)}/${formatIcsUtcTimestamp(endDate)}`,
  );
  if (fullDescription) {
    calendarUrl.searchParams.set('details', fullDescription);
  }
  if (cleanUrl) {
    calendarUrl.searchParams.set('location', cleanUrl);
  }
  return calendarUrl.href;
}
