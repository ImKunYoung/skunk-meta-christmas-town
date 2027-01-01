import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { createSpatialBatchedRuntime } from '../src/spatial-batched-runtime.js';

function createTestRegistry() {
  return {
    get(kind) {
      if (kind !== 'block') return null;
      return (def, { geometries, materials }) => {
        const geo = geometries.get('box', () => new THREE.BoxGeometry(1, 1, 1));
        const matKey = def.mat ?? 'mat-a';
        const mat = materials.get(matKey, { color: 0xffffff });
        const count = def.count ?? 1;
        const instances = [];
        const farInstances = [];
        for (let i = 0; i < count; i++) {
          const m = new THREE.Matrix4().makeTranslation(def.x, 0, def.z);
          instances.push({ geometry: geo, material: mat, matrix: m });
          if (def.withFar) {
            farInstances.push({ geometry: geo, material: mat, matrix: m });
          }
        }
        return { instances, farInstances };
      };
    },
  };
}

function buildRuntime(defs, options = {}) {
  const scene = new THREE.Scene();
  return createSpatialBatchedRuntime({
    scene,
    defs,
    registry: createTestRegistry(),
    options,
    defaults: {
      cellSize: 10,
      maxChunks: 4,
      minCellInstances: 4,
      lodHysteresis: 10,
    },
    groupName: 'TestSpatialRuntime',
    chunkNamePrefix: 'Test_',
    defaultIdPrefix: 'test',
    statsEntryKey: 'items',
    sparseCellMergePolicy: 'overflow-coarsen',
    resolveLodDistances: () => ({ lodDist: 100, nearCullDist: 200, farCullDist: 400 }),
    trackTriangles: true,
  });
}

test('overflow-coarsen merges cells straddling x = 0 and z = 0 without hitting signed fixed points', () => {
  // Four cells placed at gx in {-1, 0} and gz in {-1, 0}, each with 2 materials (8 raw buckets > maxChunks 3).
  const defs = [];
  for (const x of [-5, 5]) {
    for (const z of [-5, 5]) {
      defs.push({ id: `a-${x}-${z}`, kind: 'block', x, z, mat: 'mat-a', count: 5 });
      defs.push({ id: `b-${x}-${z}`, kind: 'block', x, z, mat: 'mat-b', count: 5 });
    }
  }

  const runtime = buildRuntime(defs, { cellSize: 10, maxChunks: 3, minCellInstances: 4 });
  try {
    const stats = runtime.getStats();
    assert.ok(
      stats.chunks <= 3,
      `expected cells straddling x=0/z=0 to converge <= 3 chunks, got ${stats.chunks}`,
    );
    assert.equal(
      stats.chunks,
      2,
      'all 4 origin-straddling cells should merge into 2 material chunks',
    );
  } finally {
    runtime.dispose();
  }
});

test('overflow-coarsen aligns sparse and populated cell levels so sparse cells are never stranded', () => {
  // Two populated cells (>= 6 instances) and one sparse cell (1 instance) across 2 materials + far tier:
  // Raw buckets = 3 cells * 2 mats * 2 tiers = 12 > maxChunks 6.
  const defs = [
    { id: 'pop-1-a', kind: 'block', x: -5, z: -5, mat: 'mat-a', count: 6, withFar: true },
    { id: 'pop-1-b', kind: 'block', x: -5, z: -5, mat: 'mat-b', count: 6, withFar: true },
    { id: 'pop-2-a', kind: 'block', x: 5, z: -5, mat: 'mat-a', count: 6, withFar: true },
    { id: 'pop-2-b', kind: 'block', x: 5, z: -5, mat: 'mat-b', count: 6, withFar: true },
    { id: 'sparse-a', kind: 'block', x: -5, z: 5, mat: 'mat-a', count: 1, withFar: true },
    { id: 'sparse-b', kind: 'block', x: -5, z: 5, mat: 'mat-b', count: 1, withFar: true },
  ];

  const runtime = buildRuntime(defs, { cellSize: 10, maxChunks: 6, minCellInstances: 6 });
  try {
    const stats = runtime.getStats();
    assert.ok(
      stats.chunks <= 6,
      `expected mixed sparse/populated cells to converge <= 6 chunks, got ${stats.chunks}`,
    );
    assert.equal(
      stats.chunks,
      4,
      'sparse and populated cells should merge into 4 (2 mats x 2 tiers) chunks',
    );

    const prefixes = new Set(
      runtime.group.children.map((child) => {
        const match = /^Test_(c\d+)_/.exec(child.name);
        return match ? match[1] : 'level0';
      }),
    );
    assert.equal(
      prefixes.size,
      1,
      `expected single coarsening level prefix without stranded sparse chunks, got ${Array.from(prefixes).join(', ')}`,
    );
  } finally {
    runtime.dispose();
  }
});

test('overflow-coarsen continues through non-monotonic halving steps until within maxChunks', () => {
  // Cells at gz = 0 and gz = 3 (and gx = 0):
  // Step 1 (level 1): floor(0/2)=0 and floor(3/2)=1 -> bucket count stays unchanged (4 >= 4).
  // Step 2 (level 2): floor(0/2)=0 and floor(1/2)=0 -> cells merge, bucket count drops from 4 to 2 <= maxChunks (3).
  const defs = [
    { id: 'south-a', kind: 'block', x: 5, z: 5, mat: 'mat-a', count: 5 },
    { id: 'south-b', kind: 'block', x: 5, z: 5, mat: 'mat-b', count: 5 },
    { id: 'north-a', kind: 'block', x: 5, z: 35, mat: 'mat-a', count: 5 },
    { id: 'north-b', kind: 'block', x: 5, z: 35, mat: 'mat-b', count: 5 },
  ];

  const runtime = buildRuntime(defs, { cellSize: 10, maxChunks: 3, minCellInstances: 4 });
  try {
    const stats = runtime.getStats();
    assert.ok(
      stats.chunks <= 3,
      `expected non-monotonic halving to continue and converge <= 3 chunks, got ${stats.chunks}`,
    );
    assert.equal(stats.chunks, 2);
  } finally {
    runtime.dispose();
  }
});

test('overflow-coarsen terminates cleanly at one spatial key when maxChunks is below distinct material count', () => {
  // 3 distinct materials across 2 distant cells; minimum possible chunks is 3 even when maxChunks = 1.
  const defs = [
    { id: 'c1-a', kind: 'block', x: -100, z: -100, mat: 'mat-a', count: 5 },
    { id: 'c1-b', kind: 'block', x: -100, z: -100, mat: 'mat-b', count: 5 },
    { id: 'c1-c', kind: 'block', x: -100, z: -100, mat: 'mat-c', count: 5 },
    { id: 'c2-a', kind: 'block', x: 100, z: 100, mat: 'mat-a', count: 5 },
    { id: 'c2-b', kind: 'block', x: 100, z: 100, mat: 'mat-b', count: 5 },
    { id: 'c2-c', kind: 'block', x: 100, z: 100, mat: 'mat-c', count: 5 },
  ];

  const runtime = buildRuntime(defs, { cellSize: 10, maxChunks: 1, minCellInstances: 4 });
  try {
    const stats = runtime.getStats();
    assert.equal(stats.chunks, 3, 'should collapse to 1 spatial key (3 material buckets) and stop');
  } finally {
    runtime.dispose();
  }
});
