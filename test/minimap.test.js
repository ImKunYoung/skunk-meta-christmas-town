import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildPromptRenderKey, createRemotePinCoalescer } from '../src/minimap.js';

test('buildPromptRenderKey dirty-checks visibility, label, segments, and locale', () => {
  const baseOpts = { isTouch: false, shortcutsEnabled: true, locale: 'en' };
  const actionA = { id: 'npc:hector', label: 'Talk to Héctor · Guide' };
  const actionB = { id: 'npc:hector', label: 'Talk to Héctor · Guide' };

  assert.equal(buildPromptRenderKey(null, -1, 0, baseOpts), '');
  assert.equal(
    buildPromptRenderKey(actionA, 0, 1, baseOpts),
    buildPromptRenderKey(actionB, 0, 1, baseOpts),
    'identical prompt fields must produce identical render keys across fresh action objects',
  );

  assert.notEqual(
    buildPromptRenderKey(actionA, 0, 1, baseOpts),
    buildPromptRenderKey({ ...actionA, label: 'Talk to Héctor · Musician' }, 0, 1, baseOpts),
    'label change must invalidate render key',
  );

  assert.notEqual(
    buildPromptRenderKey(actionA, 0, 1, baseOpts),
    buildPromptRenderKey(
      { ...actionA, segments: [{ text: 'Héctor', lang: 'es' }] },
      0,
      1,
      baseOpts,
    ),
    'segments change must invalidate render key',
  );

  assert.notEqual(
    buildPromptRenderKey(actionA, 0, 1, baseOpts),
    buildPromptRenderKey(actionA, 0, 1, { ...baseOpts, locale: 'ko' }),
    'locale change must invalidate render key',
  );

  assert.notEqual(
    buildPromptRenderKey(actionA, 0, 1, baseOpts),
    buildPromptRenderKey(actionA, 0, 1, { ...baseOpts, isTouch: true }),
    'touch mode change must invalidate render key',
  );

  assert.notEqual(
    buildPromptRenderKey(actionA, 0, 1, baseOpts),
    buildPromptRenderKey(actionA, 0, 1, { ...baseOpts, shortcutsEnabled: false }),
    'shortcut toggle must invalidate render key',
  );
});

test('remote pin coalescer batches move bursts into at most one transform write per frame and caches metadata', () => {
  const players = new Map([
    ['p1', { id: 'p1', name: 'Luna', x: 1.0, north: 2.0, floor: 0 }],
    ['p2', { id: 'p2', name: 'Sol', x: 5.0, north: 6.0, floor: 0 }],
  ]);
  const pins = new Map([
    ['p1', { lastTransform: '', lastAriaLabel: '', lastTitle: '' }],
    ['p2', { lastTransform: '', lastAriaLabel: '', lastTitle: '' }],
  ]);
  const transformWrites = [];
  const metadataWrites = [];

  const coalescer = createRemotePinCoalescer({
    getPlayer: (id) => players.get(id),
    getPin: (id) => pins.get(id),
    applyTransform: (entry, value) => transformWrites.push({ entry, value }),
    applyMetadata: (entry, kind, value) => metadataWrites.push({ entry, kind, value }),
  });

  // Burst 5 move packets for p1 within a single animation frame
  for (let i = 1; i <= 5; i++) {
    const p1 = players.get('p1');
    p1.x = 1.0 + i * 0.5;
    p1.north = 2.0 + i * 1.25;
    coalescer.markDirty('p1');
  }
  assert.equal(transformWrites.length, 0, 'move packets must not mutate SVG synchronously');

  // Flush once on next animation frame
  const flushed = coalescer.flush();
  assert.equal(flushed, 1, 'burst of 5 moves must coalesce into 1 transform write');
  assert.equal(transformWrites.length, 1);
  assert.equal(transformWrites[0].value, 'translate(3.50 8.25)');

  // Marking dirty again with unchanged formatted coordinates writes 0 times
  coalescer.markDirty('p1');
  assert.equal(coalescer.flush(), 0, 'unchanged formatted coordinates must skip DOM write');
  assert.equal(transformWrites.length, 1);

  // Leave removes dirty entry before flush
  coalescer.markDirty('p2');
  players.delete('p2');
  coalescer.remove('p2');
  assert.equal(coalescer.flush(), 0, 'removed visitor must not flush');

  // Metadata dirty-checking skips unchanged area labels
  assert.equal(coalescer.updateMetadata(players.get('p1'), 'Marigold Bridge'), true);
  assert.equal(metadataWrites.length, 2);
  assert.equal(coalescer.updateMetadata(players.get('p1'), 'Marigold Bridge'), false);
  assert.equal(metadataWrites.length, 2, 'unchanged area must skip aria-label and title writes');
  assert.equal(coalescer.updateMetadata(players.get('p1'), 'Arrival Gate'), true);
  assert.equal(metadataWrites.length, 4);
});
