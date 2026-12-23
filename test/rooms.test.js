import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  applyRoomParam,
  DEFAULT_ROOM_ID,
  isAutoOverflowRoom,
  isOverflowRoomId,
  isValidRoomId,
  normalizeRoomId,
  parseRoomSearch,
} from '../shared/rooms.js';

test('isValidRoomId and normalizeRoomId enforce lowercase alphanumeric-hyphen slugs up to 32 chars', () => {
  assert.equal(isValidRoomId('main'), true);
  assert.equal(isValidRoomId('main-2'), true);
  assert.equal(isValidRoomId('team-fiesta-2026'), true);
  assert.equal(isValidRoomId('a'.repeat(32)), true);

  assert.equal(isValidRoomId(''), false);
  assert.equal(isValidRoomId('Main'), false);
  assert.equal(isValidRoomId('team_fiesta'), false);
  assert.equal(isValidRoomId('team fiesta'), false);
  assert.equal(isValidRoomId('../etc'), false);
  assert.equal(isValidRoomId('a'.repeat(33)), false);
  assert.equal(isValidRoomId(null), false);

  assert.equal(normalizeRoomId('  Team-Fiesta  '), 'team-fiesta');
  assert.equal(normalizeRoomId('BAD SLUG!'), null);
  assert.equal(normalizeRoomId(''), null);
});

test('isOverflowRoomId and isAutoOverflowRoom classify main and overflow rooms accurately', () => {
  assert.equal(isOverflowRoomId('main'), false);
  assert.equal(isOverflowRoomId('main-1'), false);
  assert.equal(isOverflowRoomId('main-0'), false);
  assert.equal(isOverflowRoomId('main-2'), true);
  assert.equal(isOverflowRoomId('main-12'), true);
  assert.equal(isOverflowRoomId('party-2'), false);

  assert.equal(isAutoOverflowRoom('main'), true);
  assert.equal(isAutoOverflowRoom('main-2'), true);
  assert.equal(isAutoOverflowRoom('party-1'), false);
});

test('parseRoomSearch defaults to main when omitted and flags invalid slugs', () => {
  assert.deepEqual(parseRoomSearch(''), {
    roomId: DEFAULT_ROOM_ID,
    invalid: false,
    explicit: false,
  });
  assert.deepEqual(parseRoomSearch('?spot=ofrenda'), {
    roomId: DEFAULT_ROOM_ID,
    invalid: false,
    explicit: false,
  });
  assert.deepEqual(parseRoomSearch('?room=party-1'), {
    roomId: 'party-1',
    invalid: false,
    explicit: true,
  });
  assert.deepEqual(parseRoomSearch('?room=BAD_SLUG'), {
    roomId: null,
    invalid: true,
    explicit: true,
    raw: 'BAD_SLUG',
  });
  assert.deepEqual(parseRoomSearch('?room='), {
    roomId: null,
    invalid: true,
    explicit: true,
    raw: '',
  });
});

test('applyRoomParam sets room for non-default rooms and removes it for main', () => {
  assert.equal(applyRoomParam('https://coco.example.com/', 'main-2'), '/?room=main-2');
  assert.equal(
    applyRoomParam('https://coco.example.com/?spot=ofrenda#top', 'party-1'),
    '/?spot=ofrenda&room=party-1#top',
  );
  assert.equal(applyRoomParam('https://coco.example.com/?room=party-1&keep=1', 'main'), '/?keep=1');
  assert.equal(applyRoomParam('https://coco.example.com/?room=party-1', 'main'), '/');
});
