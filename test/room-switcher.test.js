import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  buildRoomWebSocketUrl,
  closeRoomSocketGracefully,
  deriveRoomOccupancySnapshot,
  deriveSavedRoomChips,
  getRoomDotState,
  openRoomWebSocket,
} from '../src/room-occupancy.js';

test('getRoomDotState classifies open, 75% busy ceiling, full, and nullish rooms', () => {
  assert.equal(getRoomDotState(null), 'open');
  assert.equal(getRoomDotState(undefined), 'open');

  // Capacity 24 -> Math.ceil(24 * 0.75) === 18
  assert.equal(getRoomDotState({ players: 0, capacity: 24 }), 'open');
  assert.equal(getRoomDotState({ players: 17, capacity: 24 }), 'open');
  assert.equal(getRoomDotState({ players: 18, capacity: 24 }), 'busy');
  assert.equal(getRoomDotState({ players: 23, capacity: 24 }), 'busy');
  assert.equal(getRoomDotState({ players: 24, capacity: 24 }), 'full');
  assert.equal(getRoomDotState({ players: 25, capacity: 24 }), 'full');

  // Non-divisible capacity 10 -> Math.ceil(10 * 0.75) === 8
  assert.equal(getRoomDotState({ players: 7, capacity: 10 }), 'open');
  assert.equal(getRoomDotState({ players: 8, capacity: 10 }), 'busy');
  assert.equal(getRoomDotState({ players: 10, capacity: 10 }), 'full');
});

test('deriveRoomOccupancySnapshot applies capacity fallback, zero-player active room fallback, and chipRooms assembly', () => {
  const roomSummary = {
    rooms: [{ id: 'main', players: 18, capacity: 24, isOverflow: false }],
    totalPlayers: 18,
  };

  // Active room present in summary (busy threshold)
  const busySnap = deriveRoomOccupancySnapshot({
    roomSummary,
    activeRoomId: 'main',
  });
  assert.equal(busySnap.capacity, 24);
  assert.equal(busySnap.current.id, 'main');
  assert.equal(busySnap.current.players, 18);
  assert.equal(busySnap.isFull, false);
  assert.equal(busySnap.dotState, 'busy');
  assert.equal(busySnap.nextOverflow, null);
  assert.deepEqual(
    busySnap.chipRooms.map((r) => r.id),
    ['main'],
  );

  // Active overflow room absent from summary uses zero-player fallback and is appended to chipRooms
  const missingOverflowSnap = deriveRoomOccupancySnapshot({
    roomSummary,
    activeRoomId: 'main-2',
  });
  assert.deepEqual(missingOverflowSnap.current, {
    id: 'main-2',
    players: 0,
    capacity: 24,
    isOverflow: true,
  });
  assert.equal(missingOverflowSnap.dotState, 'open');
  assert.deepEqual(
    missingOverflowSnap.chipRooms.map((r) => r.id),
    ['main', 'main-2'],
  );

  // Active custom room absent from summary has isOverflow: false
  const missingCustomSnap = deriveRoomOccupancySnapshot({
    roomSummary: { ...roomSummary, capacityPerRoom: 16 },
    activeRoomId: 'team-fiesta',
  });
  assert.equal(missingCustomSnap.capacity, 16);
  assert.deepEqual(missingCustomSnap.current, {
    id: 'team-fiesta',
    players: 0,
    capacity: 16,
    isOverflow: false,
  });
});

test('deriveRoomOccupancySnapshot handles nextOverflow lookup, includeOverflow gating, and deduplication', () => {
  const fullSummary = {
    rooms: [{ id: 'main', players: 24, capacity: 24, isOverflow: false }],
    totalPlayers: 24,
    capacityPerRoom: 24,
  };

  // Full auto-overflow room looks up nextOverflow and appends it when not already in byId
  let finderCalls = 0;
  const withOverflow = deriveRoomOccupancySnapshot({
    roomSummary: fullSummary,
    activeRoomId: 'main',
    findNextOpenOverflowRoom: () => {
      finderCalls += 1;
      return { id: 'main-2', players: 0, capacity: 24, isOverflow: true };
    },
  });
  assert.equal(finderCalls, 1);
  assert.equal(withOverflow.isFull, true);
  assert.equal(withOverflow.dotState, 'full');
  assert.equal(withOverflow.nextOverflow?.id, 'main-2');
  assert.deepEqual(
    withOverflow.chipRooms.map((r) => r.id),
    ['main', 'main-2'],
  );

  // includeOverflow: false skips nextOverflow lookup and chip insertion
  let skippedCalls = 0;
  const withoutOverflow = deriveRoomOccupancySnapshot({
    roomSummary: fullSummary,
    activeRoomId: 'main',
    findNextOpenOverflowRoom: () => {
      skippedCalls += 1;
      return { id: 'main-2', players: 0, capacity: 24, isOverflow: true };
    },
    includeOverflow: false,
  });
  assert.equal(skippedCalls, 0);
  assert.equal(withoutOverflow.nextOverflow, null);
  assert.deepEqual(
    withoutOverflow.chipRooms.map((r) => r.id),
    ['main'],
  );

  // Null nextOverflow leaves chipRooms unchanged
  const nullOverflow = deriveRoomOccupancySnapshot({
    roomSummary: fullSummary,
    activeRoomId: 'main',
    findNextOpenOverflowRoom: () => null,
  });
  assert.equal(nullOverflow.nextOverflow, null);
  assert.deepEqual(
    nullOverflow.chipRooms.map((r) => r.id),
    ['main'],
  );

  // Existing nextOverflow in byId is not duplicated in chipRooms
  const existingOverflowSummary = {
    rooms: [
      { id: 'main', players: 24, capacity: 24, isOverflow: false },
      { id: 'main-2', players: 5, capacity: 24, isOverflow: true },
    ],
    totalPlayers: 29,
    capacityPerRoom: 24,
  };
  const dedupedOverflow = deriveRoomOccupancySnapshot({
    roomSummary: existingOverflowSummary,
    activeRoomId: 'main',
    findNextOpenOverflowRoom: () => existingOverflowSummary.rooms[1],
  });
  assert.equal(dedupedOverflow.nextOverflow?.id, 'main-2');
  assert.deepEqual(
    dedupedOverflow.chipRooms.map((r) => r.id),
    ['main', 'main-2'],
  );

  // Full custom (non-auto-overflow) room does not look up nextOverflow
  const customFullSummary = {
    rooms: [{ id: 'team-fiesta', players: 24, capacity: 24, isOverflow: false }],
    totalPlayers: 24,
    capacityPerRoom: 24,
  };
  let customCalls = 0;
  const customFull = deriveRoomOccupancySnapshot({
    roomSummary: customFullSummary,
    activeRoomId: 'team-fiesta',
    findNextOpenOverflowRoom: () => {
      customCalls += 1;
      return { id: 'main-2', players: 0, capacity: 24, isOverflow: true };
    },
  });
  assert.equal(customCalls, 0);
  assert.equal(customFull.nextOverflow, null);
  assert.deepEqual(
    customFull.chipRooms.map((r) => r.id),
    ['team-fiesta'],
  );
});

test('buildRoomWebSocketUrl and openRoomWebSocket construct /room URLs and configure arraybuffer binaryType', () => {
  assert.equal(
    buildRoomWebSocketUrl('main', 'http://localhost:3000/?room=old'),
    'ws://localhost:3000/room',
  );
  assert.equal(
    buildRoomWebSocketUrl('', 'https://town.example/district?foo=bar'),
    'wss://town.example/room',
  );
  assert.equal(
    buildRoomWebSocketUrl('main-2', 'https://town.example/district'),
    'wss://town.example/room?room=main-2',
  );
  assert.equal(
    buildRoomWebSocketUrl('team-fiesta', 'http://127.0.0.1:4173/'),
    'ws://127.0.0.1:4173/room?room=team-fiesta',
  );

  class FakeWebSocket {
    constructor(url) {
      this.url = url;
      this.binaryType = 'blob';
    }
  }

  const wsDefault = openRoomWebSocket('main', {
    baseHref: 'https://town.example/',
    WebSocketImpl: FakeWebSocket,
  });
  assert.equal(wsDefault.url, 'wss://town.example/room');
  assert.equal(wsDefault.binaryType, 'arraybuffer');

  const wsCustom = openRoomWebSocket('team-fiesta', {
    baseHref: 'http://localhost:3000/',
    WebSocketImpl: FakeWebSocket,
  });
  assert.equal(wsCustom.url, 'ws://localhost:3000/room?room=team-fiesta');
  assert.equal(wsCustom.binaryType, 'arraybuffer');
});

test('closeRoomSocketGracefully respects readyState and sendLeave across all WebSocket states', () => {
  const CONNECTING = 0;
  const OPEN = 1;
  const CLOSING = 2;
  const CLOSED = 3;

  function makeSocket(readyState) {
    const events = [];
    return {
      CONNECTING,
      OPEN,
      CLOSING,
      CLOSED,
      readyState,
      events,
      send(payload) {
        events.push({ type: 'send', payload });
      },
      close(code) {
        events.push({ type: 'close', code });
      },
    };
  }

  // Nullish socket is a safe no-op
  assert.doesNotThrow(() => closeRoomSocketGracefully(null, true));
  assert.doesNotThrow(() => closeRoomSocketGracefully(undefined, false));

  // OPEN with sendLeave = true sends leave frame then closes with 1000
  const openWithLeave = makeSocket(OPEN);
  closeRoomSocketGracefully(openWithLeave, true);
  assert.deepEqual(openWithLeave.events, [
    { type: 'send', payload: JSON.stringify({ type: 'leave' }) },
    { type: 'close', code: 1000 },
  ]);

  // OPEN with sendLeave = false skips leave frame and closes with 1000
  const openNoLeave = makeSocket(OPEN);
  closeRoomSocketGracefully(openNoLeave, false);
  assert.deepEqual(openNoLeave.events, [{ type: 'close', code: 1000 }]);

  // CONNECTING with sendLeave = true skips send (not OPEN) and closes with 1000
  const connecting = makeSocket(CONNECTING);
  closeRoomSocketGracefully(connecting, true);
  assert.deepEqual(connecting.events, [{ type: 'close', code: 1000 }]);

  // CLOSING and CLOSED neither send nor close
  const closing = makeSocket(CLOSING);
  closeRoomSocketGracefully(closing, true);
  assert.deepEqual(closing.events, []);

  const closed = makeSocket(CLOSED);
  closeRoomSocketGracefully(closed, true);
  assert.deepEqual(closed.events, []);
});

test('getRoomDotState returns locked when room.locked is true', () => {
  assert.equal(getRoomDotState({ players: 2, capacity: 24, locked: true }), 'locked');
  assert.equal(getRoomDotState({ players: 24, capacity: 24, locked: true }), 'locked');
  assert.equal(getRoomDotState({ players: 2, capacity: 24, locked: false }), 'open');
});

test('deriveRoomOccupancySnapshot merges localOccupancy and roomSettings for unlisted and listed active rooms without mutating roomSummary', () => {
  const roomSummary = {
    rooms: [{ id: 'main', players: 1, capacity: 24, isOverflow: false }],
    totalPlayers: 1,
    capacityPerRoom: 24,
  };

  const unlistedSnap = deriveRoomOccupancySnapshot({
    roomSummary,
    activeRoomId: 'team-fiesta',
    localOccupancy: {
      players: 3,
      occupantPreview: ['Maya', 'Mateo', 'Sofia'],
    },
    roomSettings: {
      unlisted: true,
      locked: true,
      hasPasscode: false,
      isHost: false,
    },
  });
  assert.equal(unlistedSnap.current.players, 3);
  assert.deepEqual(unlistedSnap.current.occupantPreview, ['Maya', 'Mateo', 'Sofia']);
  assert.equal(unlistedSnap.current.unlisted, true);
  assert.equal(unlistedSnap.current.locked, true);
  assert.equal(unlistedSnap.current.hasPasscode, false);
  assert.equal(unlistedSnap.dotState, 'locked');
  assert.deepEqual(
    unlistedSnap.chipRooms.map((r) => r.id),
    ['main', 'team-fiesta'],
  );
  assert.equal(unlistedSnap.chipRooms[1].players, 3);
  assert.equal(roomSummary.rooms.length, 1);

  const listedSnap = deriveRoomOccupancySnapshot({
    roomSummary,
    activeRoomId: 'main',
    localOccupancy: {
      players: 4,
      occupantPreview: ['Maya', 'Mateo', 'Sofia', 'Diego'],
    },
    roomSettings: {
      unlisted: false,
      locked: false,
      hasPasscode: true,
      isHost: true,
    },
  });
  assert.equal(listedSnap.current.players, 4);
  assert.equal(listedSnap.current.hasPasscode, true);
  assert.equal(listedSnap.chipRooms[0].players, 4);
  assert.equal(listedSnap.chipRooms[0].hasPasscode, true);
  // Original summary entry remains unmutated
  assert.equal(roomSummary.rooms[0].players, 1);
  assert.equal(roomSummary.rooms[0].hasPasscode, undefined);
});

test('deriveSavedRoomChips merges live occupancy, falls back to 0 / capacity for idle/unlisted rooms, and deduplicates favorites from recents', () => {
  const roomSummary = {
    rooms: [
      { id: 'main', players: 12, capacity: 24, isOverflow: false },
      { id: 'team-fiesta', players: 4, capacity: 24, isOverflow: false },
      { id: 'coffee-chat', players: 2, capacity: 24, isOverflow: false },
    ],
    totalPlayers: 18,
    capacityPerRoom: 24,
  };

  const { favoriteChips, recentChips } = deriveSavedRoomChips({
    roomSummary,
    favoriteRooms: ['team-fiesta', 'design-crit'],
    recentRooms: ['team-fiesta', 'friday-hangout', 'coffee-chat'],
    activeRoomId: 'main',
  });

  assert.deepEqual(
    favoriteChips.map((r) => ({
      id: r.id,
      players: r.players,
      capacity: r.capacity,
      isFavorite: r.isFavorite,
      isIdle: r.isIdle,
    })),
    [
      { id: 'team-fiesta', players: 4, capacity: 24, isFavorite: true, isIdle: false },
      { id: 'design-crit', players: 0, capacity: 24, isFavorite: true, isIdle: true },
    ],
  );

  // team-fiesta is deduplicated out of recents because it is already in favorites.
  assert.deepEqual(
    recentChips.map((r) => ({
      id: r.id,
      players: r.players,
      capacity: r.capacity,
      isFavorite: r.isFavorite,
      isIdle: r.isIdle,
    })),
    [
      { id: 'friday-hangout', players: 0, capacity: 24, isFavorite: false, isIdle: true },
      { id: 'coffee-chat', players: 2, capacity: 24, isFavorite: false, isIdle: false },
    ],
  );

  // Active unlisted favorite merges localOccupancy and roomSettings instead of showing 0 / capacity.
  const activeUnlisted = deriveSavedRoomChips({
    roomSummary,
    favoriteRooms: ['design-crit'],
    recentRooms: [],
    activeRoomId: 'design-crit',
    localOccupancy: { players: 3, occupantPreview: ['Maya', 'Mateo', 'Sofia'] },
    roomSettings: { unlisted: true, locked: false, hasPasscode: true },
  });
  assert.equal(activeUnlisted.favoriteChips[0].players, 3);
  assert.equal(activeUnlisted.favoriteChips[0].unlisted, true);
  assert.equal(activeUnlisted.favoriteChips[0].hasPasscode, true);
  assert.equal(activeUnlisted.favoriteChips[0].isIdle, false);

  // Works when roomSummary is null (falls back to 0 / 24).
  const offlineSaved = deriveSavedRoomChips({
    roomSummary: null,
    favoriteRooms: ['design-crit'],
    recentRooms: ['friday-hangout'],
  });
  assert.equal(offlineSaved.favoriteChips[0].players, 0);
  assert.equal(offlineSaved.favoriteChips[0].capacity, 24);
  assert.equal(offlineSaved.favoriteChips[0].isIdle, true);
  assert.equal(offlineSaved.recentChips[0].players, 0);
  assert.equal(offlineSaved.recentChips[0].capacity, 24);
  assert.equal(offlineSaved.recentChips[0].isIdle, true);
});
