import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  buildInviteUrl,
  buildLandmarkUrl,
  findNearestSpot,
  parseInviteSearch,
  sanitizeInvitePayload,
  stripInviteParams,
} from '../shared/invite.js';
import { spots } from '../shared/navigation.js';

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
