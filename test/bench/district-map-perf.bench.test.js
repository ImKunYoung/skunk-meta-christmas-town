import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { loadDistrict } from '../../shared/navigation.js';
import '../../src/i18n.js';
import { runDistrictMapVisitorFlushScenario } from '../helpers/district-map-dom.js';

const districtData = JSON.parse(
  fs.readFileSync(new URL('../../shared/district.json', import.meta.url), 'utf8'),
);
loadDistrict(districtData);

test('district map steady-state flush stays under 5 ms/frame for 23 moving peers', () => {
  const { elapsedMs, frames } = runDistrictMapVisitorFlushScenario();
  const msPerFrame = elapsedMs / frames;

  assert.ok(
    msPerFrame < 5,
    `expected < 5 ms/frame for 23 moving peers, got ${msPerFrame.toFixed(3)} ms/frame`,
  );
});
