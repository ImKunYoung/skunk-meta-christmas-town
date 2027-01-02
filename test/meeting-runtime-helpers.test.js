import assert from 'node:assert/strict';
import test from 'node:test';
import {
  evaluateMeetingSlideFeedback,
  hydrateMeetingMap,
  resolveDoc,
  resolveMeetingActorName,
} from '../src/meeting-runtime-helpers.js';

test('resolveDoc returns the first available ownerDocument or falls back to global document', () => {
  const docA = { id: 'doc-a' };
  const docB = { id: 'doc-b' };

  assert.equal(resolveDoc(null, {}, { ownerDocument: docA }, { ownerDocument: docB }), docA);

  const prevDoc = globalThis.document;
  try {
    const globalDoc = { id: 'global-doc' };
    globalThis.document = globalDoc;
    assert.equal(resolveDoc(null, undefined, {}), globalDoc);

    globalThis.document = undefined;
    assert.equal(resolveDoc(null, undefined, {}), null);
  } finally {
    globalThis.document = prevDoc;
  }
});

test('evaluateMeetingSlideFeedback enforces proximity, presenter, blocked-peer, and quiet-mode guards', () => {
  const spot = { x: 10, north: 20, floor: 0, radius: 6 };
  const nearbySelf = { id: 'self-1', x: 20, north: 20, floor: 2.4 };
  const farHorizontalSelf = { id: 'self-1', x: 20.1, north: 20, floor: 0 };
  const farVerticalSelf = { id: 'self-1', x: 10, north: 20, floor: 2.5 };

  assert.deepEqual(
    evaluateMeetingSlideFeedback({
      self: nearbySelf,
      spot,
      presenterId: 'peer-1',
    }),
    {
      isNearby: true,
      isPresenter: false,
      isBlocked: false,
      shouldPlayEffects: true,
      shouldShowToast: true,
    },
  );

  assert.deepEqual(
    evaluateMeetingSlideFeedback({
      self: farHorizontalSelf,
      spot,
      presenterId: 'peer-1',
    }),
    {
      isNearby: false,
      isPresenter: false,
      isBlocked: false,
      shouldPlayEffects: false,
      shouldShowToast: false,
    },
  );

  assert.deepEqual(
    evaluateMeetingSlideFeedback({
      self: farVerticalSelf,
      spot,
      presenterId: 'peer-1',
    }),
    {
      isNearby: false,
      isPresenter: false,
      isBlocked: false,
      shouldPlayEffects: false,
      shouldShowToast: false,
    },
  );

  assert.deepEqual(
    evaluateMeetingSlideFeedback({
      self: nearbySelf,
      spot,
      presenterId: 'peer-1',
      quietMode: true,
    }),
    {
      isNearby: true,
      isPresenter: false,
      isBlocked: false,
      shouldPlayEffects: false,
      shouldShowToast: false,
    },
  );

  assert.deepEqual(
    evaluateMeetingSlideFeedback({
      self: farHorizontalSelf,
      spot,
      presenterId: 'self-1',
      quietMode: true,
    }),
    {
      isNearby: false,
      isPresenter: true,
      isBlocked: false,
      shouldPlayEffects: false,
      shouldShowToast: true,
    },
  );

  assert.deepEqual(
    evaluateMeetingSlideFeedback({
      self: nearbySelf,
      spot,
      presenterId: 'self-1',
      quietMode: true,
    }),
    {
      isNearby: true,
      isPresenter: true,
      isBlocked: false,
      shouldPlayEffects: true,
      shouldShowToast: true,
    },
  );

  assert.deepEqual(
    evaluateMeetingSlideFeedback({
      self: nearbySelf,
      spot,
      presenterId: 'peer-1',
      blockedPeers: new Set(['peer-1']),
    }),
    {
      isNearby: true,
      isPresenter: false,
      isBlocked: true,
      shouldPlayEffects: false,
      shouldShowToast: false,
    },
  );

  assert.deepEqual(evaluateMeetingSlideFeedback({ self: null, spot, presenterId: 'peer-1' }), {
    isNearby: false,
    isPresenter: false,
    isBlocked: false,
    shouldPlayEffects: false,
    shouldShowToast: false,
  });
});

test('hydrateMeetingMap clears existing entries, skips invalid inputs, and stores normalized values', () => {
  const target = new Map([['stale-spot', { value: 0 }]]);

  hydrateMeetingMap(target, null, (entry) => entry);
  assert.equal(target.size, 0);

  target.set('stale-spot', { value: 0 });
  hydrateMeetingMap(
    target,
    {
      'spot-a': { label: '  Alpha  ' },
      'spot-b': { label: '' },
      'spot-c': { label: 'Beta' },
    },
    (entry) => {
      const trimmed = typeof entry?.label === 'string' ? entry.label.trim() : '';
      return trimmed ? { label: trimmed } : null;
    },
  );

  assert.deepEqual(
    [...target.entries()],
    [
      ['spot-a', { label: 'Alpha' }],
      ['spot-c', { label: 'Beta' }],
    ],
  );
});

test('resolveMeetingActorName preserves both strict and fallbackToSelf resolution modes', () => {
  const self = { id: 'self-1', name: 'Elena' };
  const others = new Map([['peer-1', { name: 'Mateo' }]]);

  // Explicit names take precedence and are trimmed in both modes
  assert.equal(resolveMeetingActorName('  Sofia  ', 'peer-1', others, self), 'Sofia');
  assert.equal(
    resolveMeetingActorName('  Sofia  ', 'peer-1', others, self, { fallbackToSelf: true }),
    'Sofia',
  );

  // Strict mode (default / fallbackToSelf: false)
  assert.equal(resolveMeetingActorName('   ', 'self-1', others, self), 'Elena');
  assert.equal(resolveMeetingActorName('', 'peer-1', others, self), 'Mateo');
  assert.equal(resolveMeetingActorName('', 'unknown-peer', others, self), '');
  assert.equal(resolveMeetingActorName(null, null, others, self), '');

  // Fallback mode (fallbackToSelf: true)
  assert.equal(
    resolveMeetingActorName('', 'peer-1', others, self, { fallbackToSelf: true }),
    'Mateo',
  );
  assert.equal(
    resolveMeetingActorName('', 'unknown-peer', others, self, { fallbackToSelf: true }),
    'Elena',
  );
  assert.equal(
    resolveMeetingActorName(null, null, others, self, { fallbackToSelf: true }),
    'Elena',
  );
  assert.equal(
    resolveMeetingActorName('', 'unknown-peer', others, null, { fallbackToSelf: true }),
    '',
  );
});
