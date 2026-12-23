import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildPromptRenderKey } from '../src/minimap.js';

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
