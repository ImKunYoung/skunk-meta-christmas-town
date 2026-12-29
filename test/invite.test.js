import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  buildCalendarInviteIcs,
  buildGoogleCalendarUrl,
  buildInviteUrl,
  buildLandmarkUrl,
  findNearestSpot,
  formatCalendarFilename,
  getNextHalfHourDate,
  parseInviteSearch,
  sanitizeInvitePayload,
  stripInviteParams,
} from '../shared/invite.js';
import { spots } from '../shared/navigation.js';
import { encodeQrMatrix, renderQrSvg } from '../shared/qr-svg.js';

const SAMPLE_UUID = '123e4567-e89b-12d3-a456-426614174000';

test('buildInviteUrl encodes clean origin, pathname, host UUID, rounded pose, and optional spot without PII', () => {
  const url = buildInviteUrl({
    origin: 'https://coco.example.com',
    pathname: '/',
    hostId: SAMPLE_UUID,
    x: -12.126,
    north: 474.004,
    floor: 18.896,
    angle: 1.574,
    spotId: 'starlight-summit',
  });
  const parsed = new URL(url);
  assert.equal(parsed.origin, 'https://coco.example.com');
  assert.equal(parsed.pathname, '/');
  assert.equal(parsed.searchParams.get('host'), SAMPLE_UUID);
  assert.equal(parsed.searchParams.get('spot'), 'starlight-summit');
  assert.equal(parsed.searchParams.get('x'), '-12.13');
  assert.equal(parsed.searchParams.get('z'), '474');
  assert.equal(parsed.searchParams.get('floor'), '18.9');
  assert.equal(parsed.searchParams.get('yaw'), '1.57');
  assert.equal(parsed.searchParams.has('name'), false);

  const withoutSpot = buildInviteUrl({
    origin: 'http://127.0.0.1:4173',
    pathname: '/city',
    hostId: SAMPLE_UUID,
    x: 2.5,
    north: 70,
    floor: 0.9,
    angle: -0.5,
  });
  const parsedNoSpot = new URL(withoutSpot);
  assert.equal(parsedNoSpot.pathname, '/city');
  assert.equal(parsedNoSpot.searchParams.has('spot'), false);
  assert.equal(parsedNoSpot.searchParams.get('host'), SAMPLE_UUID);
});

test('findNearestSpot matches landmarks within radius and elevation tolerance', () => {
  const summit = spots.find((s) => s.id === 'starlight-summit');
  assert.ok(summit, 'expected starlight-summit in district spots');

  const hit = findNearestSpot(spots, summit.x + 1, summit.north - 1, summit.floor);
  assert.equal(hit?.id, 'starlight-summit');

  const wrongFloor = findNearestSpot(spots, summit.x, summit.north, summit.floor - 10);
  assert.equal(wrongFloor, null);

  const bridge = findNearestSpot(spots, 0, 0, 0);
  assert.equal(bridge, null);
});

test('parseInviteSearch parses valid host, spot, and coordinate queries and ignores malformed inputs', () => {
  const full = parseInviteSearch(
    `?host=${SAMPLE_UUID}&spot=starlight-summit&x=12.5&z=474&floor=18.9&yaw=1.25&foo=bar`,
  );
  assert.deepEqual(full, {
    hostId: SAMPLE_UUID,
    spotId: 'starlight-summit',
    x: 12.5,
    north: 474,
    floor: 18.9,
    angle: 1.25,
  });

  const spotOnly = parseInviteSearch('?spot=cafe-plaza-terrace');
  assert.deepEqual(spotOnly, { spotId: 'cafe-plaza-terrace' });

  const hostOnly = parseInviteSearch(`?host=${SAMPLE_UUID}`);
  assert.deepEqual(hostOnly, { hostId: SAMPLE_UUID });

  const coordsDefaultYaw = parseInviteSearch('?x=0&z=74&floor=0.9');
  assert.deepEqual(coordsDefaultYaw, { x: 0, north: 74, floor: 0.9, angle: 0 });

  // Malformed or partial inputs are ignored cleanly.
  assert.equal(parseInviteSearch(''), null);
  assert.equal(parseInviteSearch(null), null);
  assert.equal(parseInviteSearch(undefined), null);
  assert.equal(parseInviteSearch(123), null);
  assert.equal(parseInviteSearch({ host: SAMPLE_UUID }), null);
  assert.equal(parseInviteSearch('?host=&spot=&x=&z=&floor=&yaw='), null);
  assert.equal(parseInviteSearch('?host=%20%20&spot=%20%20'), null);
  assert.equal(parseInviteSearch('?x=NaN&z=10&floor=0'), null);
  assert.equal(parseInviteSearch('?x=10&z=20'), null);
  assert.equal(parseInviteSearch('?x=99999&z=0&floor=0'), null);
  assert.equal(parseInviteSearch('?host=not-a-uuid&spot=INVALID_SPOT!'), null);

  // Blank or out-of-range yaw falls back to 0 when coordinates are valid.
  assert.deepEqual(parseInviteSearch('?x=0&z=74&floor=0.9&yaw='), {
    x: 0,
    north: 74,
    floor: 0.9,
    angle: 0,
  });
  assert.deepEqual(parseInviteSearch('?x=0&z=74&floor=0.9&yaw=999'), {
    x: 0,
    north: 74,
    floor: 0.9,
    angle: 0,
  });
});

test('parseInviteSearch and sanitizeInvitePayload produce identical results across equivalent inputs', () => {
  const cases = [
    {
      label: 'full invite',
      search: `?host=${SAMPLE_UUID}&spot=starlight-summit&x=12.5&z=474&floor=18.9&yaw=1.25`,
      payload: {
        hostId: SAMPLE_UUID,
        spotId: 'starlight-summit',
        x: '12.5',
        north: '474',
        floor: '18.9',
        angle: '1.25',
      },
    },
    {
      label: 'host only',
      search: `?host=${SAMPLE_UUID}`,
      payload: { hostId: SAMPLE_UUID },
    },
    {
      label: 'spot only',
      search: '?spot=cafe-plaza-terrace',
      payload: { spotId: 'cafe-plaza-terrace' },
    },
    {
      label: 'coords with out-of-range yaw fallback',
      search: '?x=-10&z=25&floor=3&yaw=500',
      payload: { x: -10, north: 25, floor: 3, angle: 500 },
    },
    {
      label: 'coords with empty yaw fallback',
      search: '?x=-10&z=25&floor=3&yaw=',
      payload: { x: '-10', north: '25', floor: '3', angle: '' },
    },
    {
      label: 'empty query values',
      search: '?host=&spot=&x=&z=&floor=&yaw=',
      payload: { hostId: '', spotId: '', x: '', north: '', floor: '', angle: '' },
    },
    {
      label: 'malformed fields',
      search: '?host=bad&spot=BAD!&x=99999&z=0&floor=0',
      payload: { hostId: 'bad', spotId: 'BAD!', x: 99999, north: 0, floor: 0 },
    },
  ];

  for (const { label, search, payload } of cases) {
    assert.deepEqual(
      parseInviteSearch(search),
      sanitizeInvitePayload(payload),
      `expected parity for case: ${label}`,
    );
  }
});

test('sanitizeInvitePayload validates fields and keeps join payload well under 2048 bytes', () => {
  assert.equal(sanitizeInvitePayload(null), null);
  assert.equal(sanitizeInvitePayload([]), null);
  assert.equal(sanitizeInvitePayload({ hostId: 'alice', spotId: '../etc', x: 'bad' }), null);

  const clean = sanitizeInvitePayload({
    hostId: SAMPLE_UUID,
    spotId: 'starlight-summit',
    x: 1.5,
    north: 474,
    floor: 18.9,
    angle: 0.5,
    extra: 'ignored',
  });
  assert.deepEqual(clean, {
    hostId: SAMPLE_UUID,
    spotId: 'starlight-summit',
    x: 1.5,
    north: 474,
    floor: 18.9,
    angle: 0.5,
  });

  const packetBytes = Buffer.byteLength(
    JSON.stringify({ type: 'join', name: 'Marisol', invite: clean }),
    'utf8',
  );
  assert.ok(packetBytes < 512, `expected compact join payload, got ${packetBytes} bytes`);
});

test('stripInviteParams removes consumed invite params while preserving unrelated params and hash', () => {
  const cleaned = stripInviteParams(
    `https://coco.example.com/?room=party-1&host=${SAMPLE_UUID}&spot=starlight-summit&x=1&z=2&floor=3&yaw=0&keep=1#top`,
  );
  assert.equal(cleaned, '/?room=party-1&keep=1#top');

  const rootClean = stripInviteParams('https://coco.example.com/?spot=starlight-summit');
  assert.equal(rootClean, '/');
});

test('buildInviteUrl encodes non-default roomId and omits default main room', () => {
  const overflowUrl = buildInviteUrl({
    origin: 'https://coco.example.com',
    pathname: '/',
    roomId: 'main-2',
    hostId: SAMPLE_UUID,
    x: 1,
    north: 2,
    floor: 0,
    angle: 0,
  });
  assert.equal(new URL(overflowUrl).searchParams.get('room'), 'main-2');

  const customUrl = buildInviteUrl({
    origin: 'https://coco.example.com',
    pathname: '/',
    roomId: 'party-1',
    hostId: SAMPLE_UUID,
    x: 1,
    north: 2,
    floor: 0,
    angle: 0,
  });
  assert.equal(new URL(customUrl).searchParams.get('room'), 'party-1');

  const mainUrl = buildInviteUrl({
    origin: 'https://coco.example.com',
    pathname: '/',
    roomId: 'main',
    hostId: SAMPLE_UUID,
    x: 1,
    north: 2,
    floor: 0,
    angle: 0,
  });
  assert.equal(new URL(mainUrl).searchParams.has('room'), false);
});

test('buildLandmarkUrl encodes validated room and landmark IDs and omits invalid params', () => {
  const mainLandmark = buildLandmarkUrl({
    origin: 'https://coco.example.com',
    pathname: '/',
    roomId: 'main',
    landmarkId: 'starlight-summit',
  });
  assert.equal(mainLandmark, 'https://coco.example.com/?room=main&landmark=starlight-summit');

  const customRoomLandmark = buildLandmarkUrl({
    origin: 'https://coco.example.com',
    pathname: '/city',
    roomId: 'party-1',
    spotId: 'cafe-plaza-terrace',
  });
  assert.equal(
    customRoomLandmark,
    'https://coco.example.com/city?room=party-1&landmark=cafe-plaza-terrace',
  );

  const invalidFields = buildLandmarkUrl({
    origin: 'https://coco.example.com',
    pathname: '/',
    roomId: 'BAD ROOM!',
    landmarkId: '../etc/passwd',
  });
  assert.equal(invalidFields, 'https://coco.example.com/');
});

test('parseInviteSearch treats ?landmark= as an alias for spot and stripInviteParams removes it', () => {
  assert.deepEqual(parseInviteSearch('?room=party-1&landmark=starlight-summit'), {
    spotId: 'starlight-summit',
  });
  assert.deepEqual(parseInviteSearch('?landmark=cafe-plaza-terrace&spot=starlight-summit'), {
    spotId: 'cafe-plaza-terrace',
  });
  assert.deepEqual(parseInviteSearch('?landmark=INVALID!&spot=starlight-summit'), {
    spotId: 'starlight-summit',
  });
  assert.equal(parseInviteSearch('?landmark=INVALID!'), null);
  assert.deepEqual(sanitizeInvitePayload({ landmarkId: 'starlight-summit' }), {
    spotId: 'starlight-summit',
  });

  const stripped = stripInviteParams(
    'https://coco.example.com/?room=party-1&landmark=starlight-summit&keep=1#top',
  );
  assert.equal(stripped, '/?room=party-1&keep=1#top');

  const rootStripped = stripInviteParams('https://coco.example.com/?landmark=starlight-summit');
  assert.equal(rootStripped, '/');
});

test('buildInviteUrl with includeLocation=false produces clean room-root URLs without pose or host params', () => {
  const defaultRoomRoot = buildInviteUrl({
    origin: 'https://coco.example.com',
    pathname: '/',
    roomId: 'main',
    hostId: SAMPLE_UUID,
    x: -12.126,
    north: 474.004,
    floor: 18.896,
    angle: 1.574,
    spotId: 'starlight-summit',
    includeLocation: false,
  });
  assert.equal(defaultRoomRoot, 'https://coco.example.com/');

  const customRoomRoot = buildInviteUrl({
    origin: 'https://coco.example.com',
    pathname: '/city',
    roomId: 'party-1',
    hostId: SAMPLE_UUID,
    x: 10,
    north: 20,
    floor: 1,
    angle: 0.5,
    spotId: 'cafe-plaza-terrace',
    includeLocation: false,
  });
  assert.equal(customRoomRoot, 'https://coco.example.com/city?room=party-1');

  const overflowRoomRoot = buildInviteUrl({
    origin: 'https://coco.example.com',
    pathname: '/',
    roomId: 'main-2',
    hostId: SAMPLE_UUID,
    x: 1,
    north: 2,
    floor: 0,
    angle: 0,
    includeLocation: false,
  });
  assert.equal(overflowRoomRoot, 'https://coco.example.com/?room=main-2');

  const exactSpotDefault = buildInviteUrl({
    origin: 'https://coco.example.com',
    pathname: '/',
    roomId: 'party-1',
    hostId: SAMPLE_UUID,
    x: 1,
    north: 2,
    floor: 0,
    angle: 0.25,
    spotId: 'starlight-summit',
  });
  const parsed = new URL(exactSpotDefault);
  assert.equal(parsed.searchParams.get('room'), 'party-1');
  assert.equal(parsed.searchParams.get('host'), SAMPLE_UUID);
  assert.equal(parsed.searchParams.get('spot'), 'starlight-summit');
  assert.equal(parsed.searchParams.get('x'), '1');
  assert.equal(parsed.searchParams.get('z'), '2');
  assert.equal(parsed.searchParams.get('floor'), '0');
  assert.equal(parsed.searchParams.get('yaw'), '0.25');
});

test('encodeQrMatrix and renderQrSvg generate deterministic ISO QR matrices and crisp inline SVG', () => {
  const shortUrl = 'https://coco.example.com/?room=party-1';
  const longUrl = buildInviteUrl({
    origin: 'https://coco.example.com',
    pathname: '/',
    roomId: 'party-1',
    hostId: SAMPLE_UUID,
    x: -12.13,
    north: 474,
    floor: 18.9,
    angle: 1.57,
    spotId: 'starlight-summit',
  });

  const shortMatrix = encodeQrMatrix(shortUrl);
  const longMatrix = encodeQrMatrix(longUrl);
  assert.equal(shortMatrix.size, 17 + shortMatrix.version * 4);
  assert.equal(longMatrix.size, 17 + longMatrix.version * 4);
  assert.ok(longMatrix.version >= shortMatrix.version);

  // Verify 7x7 finder patterns in top-left, top-right, and bottom-left corners
  const checkFinder = (modules, top, left) => {
    for (let dr = 0; dr < 7; dr++) {
      for (let dc = 0; dc < 7; dc++) {
        const expected =
          dr === 0 || dr === 6 || dc === 0 || dc === 6 || (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4)
            ? 1
            : 0;
        assert.equal(modules[top + dr][left + dc], expected);
      }
    }
  };
  checkFinder(shortMatrix.modules, 0, 0);
  checkFinder(shortMatrix.modules, 0, shortMatrix.size - 7);
  checkFinder(shortMatrix.modules, shortMatrix.size - 7, 0);

  // Verify timing patterns on row 6 and col 6
  for (let i = 8; i < shortMatrix.size - 8; i++) {
    assert.equal(shortMatrix.modules[6][i], i % 2 === 0 ? 1 : 0);
    assert.equal(shortMatrix.modules[i][6], i % 2 === 0 ? 1 : 0);
  }

  const svgA = renderQrSvg(shortUrl, { label: 'QR & "invite" <link>' });
  const svgB = renderQrSvg(shortUrl, { label: 'QR & "invite" <link>' });
  const svgLong = renderQrSvg(longUrl);
  assert.equal(svgA, svgB, 'renderQrSvg must be deterministic');
  assert.notEqual(svgA, svgLong, 'different URLs must produce different QR SVGs');
  assert.match(svgA, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 \d+ \d+"/);
  assert.ok(svgA.includes('role="img"'));
  assert.ok(svgA.includes('shape-rendering="crispEdges"'));
  assert.ok(svgA.includes('aria-label="QR &amp; &quot;invite&quot; &lt;link&gt;"'));
  assert.ok(svgA.includes('<rect '));
  assert.ok(svgA.includes('<path d="M'));

  assert.throws(() => encodeQrMatrix('x'.repeat(400)), RangeError);
});

test('getNextHalfHourDate rounds strictly forward to the next 30-minute boundary', () => {
  assert.equal(
    getNextHalfHourDate(new Date('2026-12-28T14:00:00.000Z')).toISOString(),
    '2026-12-28T14:30:00.000Z',
  );
  assert.equal(
    getNextHalfHourDate(new Date('2026-12-28T14:05:12.500Z')).toISOString(),
    '2026-12-28T14:30:00.000Z',
  );
  assert.equal(
    getNextHalfHourDate(new Date('2026-12-28T14:30:00.000Z')).toISOString(),
    '2026-12-28T15:00:00.000Z',
  );
  assert.equal(
    getNextHalfHourDate(new Date('2026-12-28T23:45:00.000Z')).toISOString(),
    '2026-12-29T00:00:00.000Z',
  );
});

test('buildCalendarInviteIcs emits RFC 5545 VCALENDAR with CRLF lines, UTC times, escaped fields, and join URL', () => {
  const joinUrl = 'https://coco.example.com/?room=studio-sync&spot=cafe-plaza-terrace';
  const now = new Date('2026-12-28T14:05:00.000Z');
  const ics = buildCalendarInviteIcs({
    title: 'Design; Review, Q4 \\ \x00Sync\x07\nExtra',
    startTime: new Date('2026-12-29T22:00:00.000Z'),
    durationMinutes: 90,
    url: joinUrl,
    description: 'Join us, bring slides; path C:\\demo\nNote: Ask host for passcode.',
    now,
  });

  // Every line must use CRLF with no bare LF
  assert.ok(ics.endsWith('\r\n'), 'ICS output must end with CRLF');
  assert.equal(ics.replace(/\r\n/g, '').includes('\n'), false, 'ICS must not contain bare LF');

  const lines = ics.split('\r\n').slice(0, -1);
  assert.equal(lines[0], 'BEGIN:VCALENDAR');
  assert.equal(lines[lines.length - 1], 'END:VCALENDAR');
  assert.ok(lines.includes('VERSION:2.0'));
  assert.ok(lines.includes('BEGIN:VEVENT'));
  assert.ok(lines.includes('END:VEVENT'));
  assert.ok(lines.includes('DTSTAMP:20261228T140500Z'));
  assert.ok(lines.includes('DTSTART:20261229T220000Z'));
  assert.ok(lines.includes('DTEND:20261229T233000Z'));
  assert.ok(
    lines.includes('SUMMARY:Design\\; Review\\, Q4 \\\\ Sync Extra'),
    `unexpected SUMMARY line in: ${lines.join(' | ')}`,
  );
  assert.ok(lines.includes(`LOCATION:${joinUrl}`));
  assert.ok(lines.includes(`URL:${joinUrl}`));
  assert.ok(
    lines.includes(
      `DESCRIPTION:Join us\\, bring slides\\; path C:\\\\demo\\nNote: Ask host for passcode.\\n\\n${joinUrl}`,
    ),
    `unexpected DESCRIPTION line in: ${lines.join(' | ')}`,
  );
});

test('buildCalendarInviteIcs falls back to next 30-minute boundary and 60 min on invalid inputs', () => {
  const now = new Date('2026-12-28T14:12:34.000Z');
  const ics = buildCalendarInviteIcs({
    title: '   ',
    startTime: 'not-a-valid-date',
    durationMinutes: -15,
    url: 'https://coco.example.com/?room=party-1',
    now,
  });

  assert.ok(ics.includes('DTSTART:20261228T143000Z\r\n'));
  assert.ok(ics.includes('DTEND:20261228T153000Z\r\n'));
  assert.ok(ics.includes('SUMMARY:Land of the Dead meetup\r\n'));
});

test('buildGoogleCalendarUrl encodes template query parameters and handles invalid date fallback', () => {
  const joinUrl = 'https://coco.example.com/?room=studio-sync&spot=starlight-summit';
  const now = new Date('2026-12-28T14:10:00.000Z');
  const href = buildGoogleCalendarUrl({
    title: 'Weekly Design Critique\x00',
    startTime: new Date('2026-12-29T18:00:00.000Z'),
    durationMinutes: 30,
    url: joinUrl,
    description: 'Join me right at my current spot.',
    now,
  });
  const parsed = new URL(href);
  assert.equal(parsed.origin, 'https://calendar.google.com');
  assert.equal(parsed.pathname, '/calendar/render');
  assert.equal(parsed.searchParams.get('action'), 'TEMPLATE');
  assert.equal(parsed.searchParams.get('text'), 'Weekly Design Critique');
  assert.equal(parsed.searchParams.get('dates'), '20261229T180000Z/20261229T183000Z');
  assert.equal(parsed.searchParams.get('location'), joinUrl);
  assert.equal(
    parsed.searchParams.get('details'),
    `Join me right at my current spot.\n\n${joinUrl}`,
  );

  // Blank startTime falls back to next 30-minute boundary with default 60 min duration
  const fallbackHref = buildGoogleCalendarUrl({
    title: 'Fallback Meetup',
    startTime: '',
    url: joinUrl,
    now,
  });
  const fallbackParsed = new URL(fallbackHref);
  assert.equal(fallbackParsed.searchParams.get('dates'), '20261228T143000Z/20261228T153000Z');
});

test('formatCalendarFilename sanitizes title into an ASCII .ics filename with fallback slug', () => {
  const start = new Date('2026-12-29T14:30:00.000Z');
  assert.equal(
    formatCalendarFilename('Weekly Design Critique!', start),
    'weekly-design-critique-20261229-1430.ics',
  );
  assert.equal(formatCalendarFilename('🎉🎊', start), 'coco-invite-20261229-1430.ics');
});
