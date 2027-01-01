import assert from 'node:assert/strict';
import { test } from 'node:test';
import { detectSharedWorldPosVarying, SHARED_WORLD_POS_VARYINGS } from '../src/shader-world-pos.js';

function makeShader(...varyingNames) {
  const decls = varyingNames.map((name) => `varying vec3 ${name};`).join('\n');
  return `#include <common>\n${decls}\nvoid main() {}\n`;
}

test('SHARED_WORLD_POS_VARYINGS preserves default search order and is frozen', () => {
  assert.deepEqual(SHARED_WORLD_POS_VARYINGS, ['vCocoWorldPos', 'vTriWorldPos']);
  assert.equal(Object.isFrozen(SHARED_WORLD_POS_VARYINGS), true);
});

test('detectSharedWorldPosVarying matches default candidates in priority order', () => {
  assert.equal(
    detectSharedWorldPosVarying(makeShader('vCocoWorldPos'), makeShader('vCocoWorldPos')),
    'vCocoWorldPos',
  );
  assert.equal(
    detectSharedWorldPosVarying(makeShader('vTriWorldPos'), makeShader('vTriWorldPos')),
    'vTriWorldPos',
  );
  assert.equal(
    detectSharedWorldPosVarying(
      makeShader('vTriWorldPos', 'vCocoWorldPos'),
      makeShader('vTriWorldPos', 'vCocoWorldPos'),
    ),
    'vCocoWorldPos',
  );
});

test('detectSharedWorldPosVarying keeps vContactWorldPos and vOrganicWorldPos out of defaults', () => {
  assert.equal(
    detectSharedWorldPosVarying(makeShader('vContactWorldPos'), makeShader('vContactWorldPos')),
    null,
  );
  assert.equal(
    detectSharedWorldPosVarying(makeShader('vOrganicWorldPos'), makeShader('vOrganicWorldPos')),
    null,
  );
});

test('detectSharedWorldPosVarying supports custom candidate lists and priority order', () => {
  const contactCandidates = [...SHARED_WORLD_POS_VARYINGS, 'vContactWorldPos'];
  assert.equal(
    detectSharedWorldPosVarying(
      makeShader('vContactWorldPos'),
      makeShader('vContactWorldPos'),
      contactCandidates,
    ),
    'vContactWorldPos',
  );
  assert.equal(
    detectSharedWorldPosVarying(
      makeShader('vContactWorldPos', 'vTriWorldPos'),
      makeShader('vContactWorldPos', 'vTriWorldPos'),
      contactCandidates,
    ),
    'vTriWorldPos',
  );
  assert.equal(
    detectSharedWorldPosVarying(makeShader('vOrganicWorldPos'), makeShader('vOrganicWorldPos'), [
      'vOrganicWorldPos',
    ]),
    'vOrganicWorldPos',
  );
  assert.equal(
    detectSharedWorldPosVarying(
      makeShader('vCocoWorldPos', 'vTriWorldPos'),
      makeShader('vCocoWorldPos', 'vTriWorldPos'),
      ['vTriWorldPos', 'vCocoWorldPos'],
    ),
    'vTriWorldPos',
  );
});

test('detectSharedWorldPosVarying returns null when varying is declared in only one shader or missing', () => {
  assert.equal(detectSharedWorldPosVarying(makeShader('vCocoWorldPos'), makeShader()), null);
  assert.equal(detectSharedWorldPosVarying(makeShader(), makeShader('vCocoWorldPos')), null);
  assert.equal(
    detectSharedWorldPosVarying(makeShader('vCocoWorldPos'), makeShader('vTriWorldPos')),
    null,
  );
  assert.equal(
    detectSharedWorldPosVarying(
      makeShader('vCocoWorldPos', 'vTriWorldPos'),
      makeShader('vTriWorldPos'),
    ),
    'vTriWorldPos',
  );
  assert.equal(detectSharedWorldPosVarying(makeShader(), makeShader()), null);
});

test('detectSharedWorldPosVarying returns null for non-string shader inputs or empty candidates', () => {
  const valid = makeShader('vCocoWorldPos');
  for (const invalid of [null, undefined, 42, {}, []]) {
    assert.equal(detectSharedWorldPosVarying(invalid, valid), null);
    assert.equal(detectSharedWorldPosVarying(valid, invalid), null);
    assert.equal(detectSharedWorldPosVarying(invalid, invalid), null);
  }
  assert.equal(detectSharedWorldPosVarying(valid, valid, []), null);
  assert.equal(detectSharedWorldPosVarying(valid, valid, null), null);
});
