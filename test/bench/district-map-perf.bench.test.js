import assert from 'node:assert/strict';
import fs from 'node:fs';
import { performance } from 'node:perf_hooks';
import { test } from 'node:test';
import { loadDistrict } from '../../shared/navigation.js';
import '../../src/i18n.js';
import { createDistrictMap } from '../../src/district-map.js';
import { buildMapGeometry } from '../../src/map-geometry.js';
import { createDistrictMapMockDom } from '../helpers/district-map-dom.js';

const districtData = JSON.parse(
  fs.readFileSync(new URL('../../shared/district.json', import.meta.url), 'utf8'),
);
loadDistrict(districtData);

test('district map steady-state flush stays under 5 ms/frame for 23 moving peers', () => {
  const { doc } = createDistrictMapMockDom();
  const prevDoc = globalThis.document;
  globalThis.document = doc;
  try {
    const self = {
      id: 'self',
      name: 'Self',
      color: '#ffcb47',
      x: 0,
      north: 74,
      floor: 0.9,
      angle: 0,
    };
    const others = new Map();
    for (let i = 1; i <= 23; i += 1) {
      others.set(`v${i}`, {
        id: `v${i}`,
        name: `Visitor ${i}`,
        color: '#aabbcc',
        x: -10 + (i % 5) * 2,
        north: 70 + Math.floor(i / 5) * 2,
        floor: 0.9,
        angle: 0,
      });
    }
    const map = createDistrictMap({
      geometry: buildMapGeometry(),
      getSelf: () => self,
      getOthers: () => others,
      discoveredSpots: new Set(),
      triggeredEvents: new Set(),
    });
    map.syncVisitors();
    map.open({ tab: 'visitors' });

    const ids = Array.from(others.keys());
    for (let f = 0; f < 20; f += 1) {
      const delta = f % 2 === 0 ? 0.05 : -0.05;
      for (const id of ids) {
        const p = others.get(id);
        p.x += delta;
        p.north += delta;
        map.markVisitorDirty(id);
      }
      map.flushVisitorMoves();
    }

    const frames = 200;
    const t0 = performance.now();
    for (let f = 0; f < frames; f += 1) {
      const delta = f % 2 === 0 ? 0.05 : -0.05;
      for (const id of ids) {
        const p = others.get(id);
        p.x += delta;
        p.north += delta;
        map.markVisitorDirty(id);
      }
      map.flushVisitorMoves();
    }
    const elapsedMs = performance.now() - t0;
    const msPerFrame = elapsedMs / frames;

    assert.ok(
      msPerFrame < 5,
      `expected < 5 ms/frame for 23 moving peers, got ${msPerFrame.toFixed(3)} ms/frame`,
    );
  } finally {
    globalThis.document = prevDoc;
  }
});
