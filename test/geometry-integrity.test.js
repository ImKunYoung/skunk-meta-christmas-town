import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import * as THREE from 'three';
import { getNodeInstanceTransforms } from '../scripts/optimize-city-glb.js';
import district from '../shared/district.json' with { type: 'json' };
import { canStand, floorAt, surfaceNormalAt } from '../shared/navigation.js';
import {
  deriveOverlayColliders,
  deriveRuntimeBenchColliders,
} from '../shared/overlay-colliders.js';
import { clearWizardingGatewayCorridor } from '../src/city-batching.js';
import { buildExpansionOverlays, createRuntimeBenches } from '../src/expansion-overlays.js';
import {
  buildGothicCastleModules,
  createGothicCastleRegistry,
} from '../src/gothic-castle-modules.js';
import { GRAPHICS_PRESETS } from '../src/graphics.js';
import { createGroundRing } from '../src/ground-ring.js';
import { createVoiceRangeHalo } from '../src/voice-range-halo.js';
import { buildWizardingVillageModules } from '../src/wizarding-village-modules.js';
import { CLOSEUP_VIEWS, parseCloseupCliArgs } from './browser/geometry-closeups.js';
import {
  auditCoplanarRenderOrders,
  auditGeometryTriangles,
  auditOverlayAndBenchGrounding,
  auditOverlayColliderParity,
  auditRuntimeBenchColliderParity,
  auditTransformDeterminants,
  auditTriangleMeshesCoplanar,
  auditWalkableSurfaceGrounding,
  computeDepthBufferStepMm,
  decodeCiudadGlb,
  extractBatchedGroupMeshes,
} from './helpers/geometry-audit.js';
import { diffPngBuffers, encodePngRgba } from './helpers/image-diff.js';
import { decodePng } from './helpers/photometrics.js';
import { VISUAL_AUDIT_EXPANSION_DISTRICTS } from './helpers/visual-audit-manifest.js';

const rootDir = new URL('../', import.meta.url);

// Explicit ratchet ceiling for pre-existing ciudad.glb walkable-surface elevation deltas (> 0.15 m)
// until Blender stair/terrace geometry fixes land; new regressions above this ceiling fail CI.
const CIUDAD_WALKABLE_DELTA_RATCHET_MAX = 200;
const BENCH_SIDE_LAMP_OVERHANG_RATCHET_M = 0.4;
// Explicit ratchet ceilings for pre-existing procedural cross-material coplanar pairs
// (dot > 0.99, plane delta <= 4 mm, overlap area >= 0.05 m²); new regressions fail CI immediately.
const GOTHIC_COPLANAR_RATCHET_MAX = 219;
const WIZARDING_COPLANAR_RATCHET_MAX = 0;
const EXPANSION_OVERLAY_COPLANAR_RATCHET_MAX = 0;

test('ciudad.glb passes degenerate-triangle, positive-determinant, and walkable-surface grounding ratchet audits', async () => {
  const glbBuffer = readFileSync(new URL('public/assets/ciudad.glb', rootDir));
  const decoded = await decodeCiudadGlb(glbBuffer, { excludeBenchMesh: true });
  try {
    let totalTriangles = 0;
    let totalDegenerate = 0;
    let totalNonFinite = 0;

    for (let m = 0; m < decoded.meshGeos.length; m += 1) {
      for (let p = 0; p < decoded.meshGeos[m].length; p += 1) {
        const result = auditGeometryTriangles(decoded.meshGeos[m][p], {
          label: `ciudad-mesh-${m}-prim-${p}`,
        });
        totalTriangles += result.triangleCount;
        totalDegenerate += result.degenerateCount;
        totalNonFinite += result.nonFiniteCount;
      }
    }

    assert.ok(
      totalTriangles > 100_000,
      `expected >100k triangles in ciudad.glb, got ${totalTriangles}`,
    );
    assert.equal(totalNonFinite, 0, `ciudad.glb has ${totalNonFinite} non-finite triangles`);
    assert.equal(
      totalDegenerate,
      0,
      `ciudad.glb has ${totalDegenerate} degenerate zero-area triangles`,
    );

    const detAudit = auditTransformDeterminants(decoded.root, { label: 'ciudad.glb' });
    assert.equal(
      detAudit.negativeDeterminants.length,
      0,
      `ciudad.glb has negative-determinant transforms: ${JSON.stringify(detAudit.negativeDeterminants.slice(0, 5))}`,
    );

    const grounding = auditWalkableSurfaceGrounding({
      ciudadRoot: decoded.root,
      walks: district.walks,
      quads: district.quads,
      maxDeltaM: 0.15,
    });
    assert.ok(grounding.auditedCount > 0, 'expected walkable surfaces to audit');
    assert.ok(
      grounding.mismatches.length <= CIUDAD_WALKABLE_DELTA_RATCHET_MAX,
      `ciudad.glb walkable elevation deltas (${grounding.mismatches.length}) exceeded ratchet ceiling (${CIUDAD_WALKABLE_DELTA_RATCHET_MAX}); sample: ${JSON.stringify(grounding.mismatches.slice(0, 5))}`,
    );
  } finally {
    decoded.dispose();
  }
});

test('every walkable Archetype | ArchCol_* node in ciudad.glb is covered by a merged navigation collider', () => {
  const glbBuffer = readFileSync(new URL('public/assets/ciudad.glb', rootDir));
  const jsonLen = glbBuffer.readUInt32LE(12);
  const gltf = JSON.parse(glbBuffer.subarray(20, 20 + jsonLen).toString('utf8'));
  const binChunk = glbBuffer.subarray(20 + jsonLen + 8);

  const archColMeshes = new Map();
  for (let i = 0; i < (gltf.meshes?.length ?? 0); i += 1) {
    const name = gltf.meshes[i]?.name ?? '';
    if (name.startsWith('Archetype | ArchCol_')) {
      archColMeshes.set(i, name);
    }
  }
  assert.ok(archColMeshes.size > 0, 'expected Archetype | ArchCol_* meshes in ciudad.glb');

  function pointInsideCollider(x, north, zBottom, zTop) {
    for (const b of district.boxes ?? []) {
      if (
        x >= b[0] &&
        x <= b[1] &&
        north >= b[2] &&
        north <= b[3] &&
        zTop > b[4] &&
        zBottom < b[5]
      ) {
        return true;
      }
    }
    for (const o of district.obbs ?? []) {
      if (zTop <= o[6] || zBottom >= o[7]) continue;
      const dx = x - o[0];
      const dy = north - o[1];
      const lx = dx * o[4] + dy * o[5];
      const ly = -dx * o[5] + dy * o[4];
      if (Math.abs(lx) <= o[2] && Math.abs(ly) <= o[3]) {
        return true;
      }
    }
    for (const c of district.circles ?? []) {
      if (zTop <= c[3] || zBottom >= c[4]) continue;
      if (Math.hypot(x - c[0], north - c[1]) <= c[2]) {
        return true;
      }
    }
    return false;
  }

  const walkableColumns = [];
  const uncollided = [];
  const standableCenters = [];

  const localMat = new THREE.Matrix4();
  const pos = new THREE.Vector3();
  const quat = new THREE.Quaternion();
  const scl = new THREE.Vector3();

  function visitNode(nodeIdx, parentMat) {
    const def = gltf.nodes[nodeIdx];
    if (def.matrix) {
      localMat.fromArray(def.matrix);
    } else {
      pos.fromArray(def.translation ?? [0, 0, 0]);
      quat.fromArray(def.rotation ?? [0, 0, 0, 1]);
      scl.fromArray(def.scale ?? [1, 1, 1]);
      localMat.compose(pos, quat, scl);
    }
    const worldMat = parentMat.clone().multiply(localMat);

    if (def.mesh !== undefined && archColMeshes.has(def.mesh)) {
      const instTransforms = getNodeInstanceTransforms(gltf, binChunk, def);
      const instanceMatrices = instTransforms
        ? instTransforms.map((tr) => {
            pos.fromArray(tr.translation ?? [0, 0, 0]);
            quat.fromArray(tr.rotation ?? [0, 0, 0, 1]);
            scl.fromArray(tr.scale ?? [1, 1, 1]);
            return worldMat.clone().multiply(new THREE.Matrix4().compose(pos, quat, scl));
          })
        : [worldMat];

      for (const instWorldMat of instanceMatrices) {
        const worldPos = new THREE.Vector3();
        const worldQuat = new THREE.Quaternion();
        const worldScale = new THREE.Vector3();
        instWorldMat.decompose(worldPos, worldQuat, worldScale);

        const navX = worldPos.x;
        const navNorth = -worldPos.z;
        const navFloor = worldPos.y;
        const height = Math.abs(worldScale.y);
        const resolvedFloor = floorAt(navX, navNorth, navFloor);
        if (resolvedFloor !== undefined && Math.abs(resolvedFloor - navFloor) <= 0.25) {
          const entry = {
            nodeIdx,
            mesh: archColMeshes.get(def.mesh),
            x: Number(navX.toFixed(3)),
            north: Number(navNorth.toFixed(3)),
            floor: Number(resolvedFloor.toFixed(3)),
          };
          walkableColumns.push(entry);
          if (!pointInsideCollider(navX, navNorth, navFloor, navFloor + height)) {
            uncollided.push(entry);
          }
          if (canStand(navX, navNorth, resolvedFloor)) {
            standableCenters.push(entry);
          }
        }
      }
    }

    for (const childIdx of def.children ?? []) {
      visitNode(childIdx, worldMat);
    }
  }

  const identity = new THREE.Matrix4();
  for (const rootIdx of gltf.scenes[gltf.scene ?? 0].nodes ?? []) {
    visitNode(rootIdx, identity);
  }

  assert.equal(
    walkableColumns.length,
    21,
    `expected 21 walkable Archetype | ArchCol_* nodes in ciudad.glb, found ${walkableColumns.length}`,
  );
  assert.equal(
    uncollided.length,
    0,
    `found uncollided walkable Archetype | ArchCol_* nodes: ${JSON.stringify(uncollided)}`,
  );
  assert.equal(
    standableCenters.length,
    0,
    `canStand returned true at Archetype | ArchCol_* centers: ${JSON.stringify(standableCenters)}`,
  );
});

test('expansion overlays and runtime benches pass grounding, collider parity, winding, and determinant audits', () => {
  const grounding = auditOverlayAndBenchGrounding({
    overlays: district.overlays,
    benches: district.benches,
    floorAt,
    maxDeltaM: 0.15,
  });
  assert.equal(
    grounding.overlayDeltas.length,
    0,
    `overlay grounding deltas > 0.15 m: ${JSON.stringify(grounding.overlayDeltas)}`,
  );
  assert.equal(
    grounding.benchDeltas.length,
    0,
    `runtime bench grounding deltas > 0.15 m: ${JSON.stringify(grounding.benchDeltas)}`,
  );

  const overlayScene = new THREE.Scene();
  const overlayBuilt = buildExpansionOverlays(overlayScene, district.overlays);
  try {
    const overlayDets = auditTransformDeterminants(overlayBuilt.group, {
      label: 'expansion-overlays',
    });
    assert.equal(
      overlayDets.negativeDeterminants.length,
      0,
      `expansion overlays contain negative-determinant transforms: ${JSON.stringify(overlayDets.negativeDeterminants.slice(0, 5))}`,
    );

    const overlayMeshes = extractBatchedGroupMeshes(overlayBuilt.group, {
      label: 'expansion-overlays',
    });
    const overlayCoplanarAudit = auditTriangleMeshesCoplanar(overlayMeshes, {
      normalDotThreshold: 0.99,
      planeTolerance: 0.004,
      minOverlapArea: 0.05,
    });
    assert.ok(
      overlayCoplanarAudit.totalTriangles > 0,
      `expected >0 triangles in expansion-overlays, got ${overlayCoplanarAudit.totalTriangles}`,
    );
    assert.equal(
      overlayCoplanarAudit.nonFiniteTriangles.length,
      0,
      `expansion overlays have non-finite triangles: ${JSON.stringify(overlayCoplanarAudit.nonFiniteTriangles)}`,
    );
    assert.equal(
      overlayCoplanarAudit.degenerateTriangles.length,
      0,
      `expansion overlays have degenerate triangles: ${JSON.stringify(overlayCoplanarAudit.degenerateTriangles)}`,
    );
    assert.ok(
      overlayCoplanarAudit.coplanarDiffMaterialPairCount <= EXPANSION_OVERLAY_COPLANAR_RATCHET_MAX,
      `expansion overlays coplanar cross-material pairs (${overlayCoplanarAudit.coplanarDiffMaterialPairCount}) exceeded ratchet ceiling (${EXPANSION_OVERLAY_COPLANAR_RATCHET_MAX}); sample: ${JSON.stringify(overlayCoplanarAudit.coplanarDiffMaterialFaces.slice(0, 5))}`,
    );
  } finally {
    overlayBuilt.dispose();
  }

  const overlayParity = auditOverlayColliderParity({
    overlays: district.overlays,
    buildOverlayScene: buildExpansionOverlays,
    deriveOverlayColliders,
    maxDriftM: 0.05,
  });
  assert.equal(
    overlayParity.drifts.length,
    0,
    `overlay collider drift > 0.05 m: ${JSON.stringify(overlayParity.drifts.slice(0, 5))}`,
  );

  const benchScene = new THREE.Scene();
  const benchBuilt = createRuntimeBenches(benchScene, district.benches);
  assert.ok(benchBuilt, 'expected runtime benches to build');
  try {
    const benchDets = auditTransformDeterminants(benchBuilt.mesh, { label: 'runtime-benches' });
    assert.equal(
      benchDets.negativeDeterminants.length,
      0,
      `runtime benches contain negative-determinant transforms: ${JSON.stringify(benchDets.negativeDeterminants.slice(0, 5))}`,
    );

    const benchTriAudit = auditGeometryTriangles(benchBuilt.mesh.geometry, {
      label: 'runtime-bench-geometry',
      checkOutwardWinding: true,
    });
    assert.equal(
      benchTriAudit.degenerateCount,
      0,
      'runtime bench geometry has degenerate triangles',
    );
    assert.equal(
      benchTriAudit.nonFiniteCount,
      0,
      'runtime bench geometry has non-finite triangles',
    );
    assert.equal(
      benchTriAudit.invertedWinding,
      false,
      'runtime bench geometry has inverted face winding',
    );

    const derivedBenches = deriveRuntimeBenchColliders(district.benches, [], []);
    const benchParity = auditRuntimeBenchColliderParity({
      benches: district.benches,
      benchMesh: benchBuilt.mesh,
      derivedBenchColliders: derivedBenches,
      maxCenterDriftM: 0.02,
      maxOverhangM: BENCH_SIDE_LAMP_OVERHANG_RATCHET_M,
    });
    assert.equal(
      benchParity.centerDrifts.length,
      0,
      `runtime bench collider center/yaw drifts: ${JSON.stringify(benchParity.centerDrifts.slice(0, 5))}`,
    );
    assert.equal(
      benchParity.overhangs.length,
      0,
      `runtime bench collider overhangs exceeded ${BENCH_SIDE_LAMP_OVERHANG_RATCHET_M} m: ${JSON.stringify(benchParity.overhangs.slice(0, 5))}`,
    );
  } finally {
    benchBuilt.dispose();
  }
});

test('Gothic castle and Wizarding village modules pass finite vertex, degenerate triangle, positive determinant, and coplanar ratchet audits', () => {
  assert.equal(
    district.gothicModules.length,
    35,
    `expected 35 gothicModules in shared/district.json, got ${district.gothicModules.length}`,
  );
  assert.equal(
    district.wizardingModules.length,
    16,
    `expected 16 wizardingModules in shared/district.json, got ${district.wizardingModules.length}`,
  );

  for (const { label, defs, build, coplanarRatchetMax, minTriangles } of [
    {
      label: 'gothic-castle-modules',
      defs: district.gothicModules,
      build: (scene, list) => buildGothicCastleModules(scene, list),
      coplanarRatchetMax: GOTHIC_COPLANAR_RATCHET_MAX,
      minTriangles: 10_000,
    },
    {
      label: 'wizarding-village-modules',
      defs: district.wizardingModules,
      build: (scene, list) => buildWizardingVillageModules(scene, list),
      coplanarRatchetMax: WIZARDING_COPLANAR_RATCHET_MAX,
      minTriangles: 5_000,
    },
  ]) {
    const scene = new THREE.Scene();
    const built = build(scene, defs);
    try {
      const detAudit = auditTransformDeterminants(built.group, { label });
      assert.equal(
        detAudit.negativeDeterminants.length,
        0,
        `${label} contain negative-determinant transforms: ${JSON.stringify(detAudit.negativeDeterminants.slice(0, 5))}`,
      );

      const meshes = extractBatchedGroupMeshes(built.group, { label });
      const coplanarAudit = auditTriangleMeshesCoplanar(meshes, {
        normalDotThreshold: 0.99,
        planeTolerance: 0.004,
        minOverlapArea: 0.05,
      });
      assert.ok(
        coplanarAudit.totalTriangles >= minTriangles,
        `expected >=${minTriangles} triangles in ${label}, got ${coplanarAudit.totalTriangles}`,
      );
      assert.equal(
        coplanarAudit.nonFiniteTriangles.length,
        0,
        `${label} has non-finite triangles: ${JSON.stringify(coplanarAudit.nonFiniteTriangles)}`,
      );
      assert.equal(
        coplanarAudit.degenerateTriangles.length,
        0,
        `${label} has degenerate triangles: ${JSON.stringify(coplanarAudit.degenerateTriangles)}`,
      );
      assert.ok(
        coplanarAudit.coplanarDiffMaterialPairCount <= coplanarRatchetMax,
        `${label} coplanar cross-material pairs (${coplanarAudit.coplanarDiffMaterialPairCount}) exceeded ratchet ceiling (${coplanarRatchetMax}); sample: ${JSON.stringify(coplanarAudit.coplanarDiffMaterialFaces.slice(0, 5))}`,
      );
    } finally {
      built.dispose();
    }
  }
});

test('Gothic castle far-LOD silhouettes have zero degenerate triangles, zero cross-chunk coplanar pairs, and cover all 35 modules', () => {
  const scene = new THREE.Scene();
  const built = buildGothicCastleModules(scene, district.gothicModules);
  try {
    const farMeshes = extractBatchedGroupMeshes(built.group, {
      label: 'gothic-castle-modules-far',
      lod: 'far',
      groupByChunk: true,
    });
    const farAudit = auditTriangleMeshesCoplanar(farMeshes, {
      normalDotThreshold: 0.99,
      planeTolerance: 0.004,
      minOverlapArea: 0.05,
    });
    assert.ok(
      farAudit.totalTriangles > 0,
      `expected non-empty Gothic far-LOD geometry, got ${farAudit.totalTriangles} triangles`,
    );
    assert.equal(
      farAudit.nonFiniteTriangles.length,
      0,
      `gothic-castle-modules-far has non-finite triangles: ${JSON.stringify(farAudit.nonFiniteTriangles)}`,
    );
    assert.equal(
      farAudit.degenerateTriangles.length,
      0,
      `gothic-castle-modules-far has degenerate triangles: ${JSON.stringify(farAudit.degenerateTriangles)}`,
    );
    assert.equal(
      farAudit.coplanarDiffMaterialPairCount,
      0,
      `gothic-castle-modules-far has ${farAudit.coplanarDiffMaterialPairCount} cross-chunk/material coplanar pairs: ${JSON.stringify(farAudit.coplanarDiffMaterialFaces.slice(0, 5))}`,
    );
  } finally {
    built.dispose();
  }

  const registry = createGothicCastleRegistry();
  const geoPool = new Map();
  const matPool = new Map();
  const geometries = {
    get(key, factory) {
      if (!geoPool.has(key)) geoPool.set(key, factory());
      return geoPool.get(key);
    },
  };
  const materials = {
    get(key, opts) {
      if (!matPool.has(key)) matPool.set(key, new THREE.MeshStandardMaterial(opts));
      return matPool.get(key);
    },
  };
  try {
    for (const def of district.gothicModules) {
      const builder = registry.get(def.kind);
      assert.ok(builder, `missing builder for gothic module kind "${def.kind}"`);
      const result = builder(def, { geometries, materials });
      assert.ok(
        Array.isArray(result.farInstances) && result.farInstances.length > 0,
        `expected non-empty farInstances for ${def.id} (${def.kind})`,
      );
    }
  } finally {
    for (const geo of geoPool.values()) geo.dispose();
    for (const mat of matPool.values()) mat.dispose();
  }
});

test('ground-ring and voice-range-halo have zero degenerate triangles and strictly unique coplanar renderOrder values', () => {
  const ring = createGroundRing();
  const halo = createVoiceRangeHalo();
  try {
    const decalAudit = auditCoplanarRenderOrders([ring.group, halo.group]);
    assert.ok(
      decalAudit.checkedMeshes >= 3,
      'expected to inspect ground ring and voice halo meshes',
    );
    assert.equal(
      decalAudit.collisions.length,
      0,
      `coplanar decal renderOrder collisions: ${JSON.stringify(decalAudit.collisions)}`,
    );

    // Also verify no renderOrder collisions across both decal systems combined.
    const combinedGroup = new THREE.Group();
    combinedGroup.name = 'combined-ground-decals';
    combinedGroup.add(ring.group, halo.group);
    const combinedAudit = auditCoplanarRenderOrders([combinedGroup]);
    assert.equal(
      combinedAudit.collisions.length,
      0,
      `cross-system coplanar decal renderOrder collisions: ${JSON.stringify(combinedAudit.collisions)}`,
    );

    for (const root of [ring.group, halo.group]) {
      root.traverse((node) => {
        if (!node.isMesh) return;
        const triAudit = auditGeometryTriangles(node.geometry, { label: node.name });
        assert.equal(triAudit.degenerateCount, 0, `${node.name} has degenerate triangles`);
        assert.equal(triAudit.nonFiniteCount, 0, `${node.name} has non-finite triangles`);
      });
    }
  } finally {
    ring.dispose();
    halo.dispose();
  }
});

test('ground-ring and voice-range-halo align to the 28.8 degree Estación Central ramp normal without clipping', () => {
  // Estación Central 28.8° ramp: x in [105, 106.8], north in [101, 109], floor 2.7 -> 7.1 along north.
  const x = 105.9;
  const north = 105.0;
  const rampFloor = floorAt(x, north, 4.9);
  assert.ok(Math.abs(rampFloor - 4.9) < 1e-4, `expected ramp floor 4.9, got ${rampFloor}`);

  const normal = surfaceNormalAt(x, north, rampFloor);
  const expectedSlope = (7.1 - 2.7) / (109 - 101); // 0.55 => atan(0.55) = 28.81°
  const expectedLen = Math.hypot(0, 1, expectedSlope);
  assert.ok(Math.abs(normal.x) < 1e-6, `expected normal.x = 0, got ${normal.x}`);
  assert.ok(
    Math.abs(normal.y - 1 / expectedLen) < 1e-5,
    `expected normal.y ≈ ${(1 / expectedLen).toFixed(5)}, got ${normal.y}`,
  );
  assert.ok(
    Math.abs(normal.z - expectedSlope / expectedLen) < 1e-5,
    `expected normal.z ≈ ${(expectedSlope / expectedLen).toFixed(5)}, got ${normal.z}`,
  );

  const expectedNormalVec = new THREE.Vector3(normal.x, normal.y, normal.z);
  const ring = createGroundRing();
  const halo = createVoiceRangeHalo();
  const conformedHalo = createVoiceRangeHalo({ sampleFloor: floorAt });
  try {
    ring.update({
      hover: { x, north, floor: rampFloor },
      target: { x, north, floor: rampFloor, running: false },
      blocked: { x, north, floor: rampFloor, progress: 0.2 },
      reducedMotion: true,
    });
    halo.update({
      player: { x, north, floor: rampFloor },
      visible: true,
      reducedMotion: true,
    });
    conformedHalo.update({
      player: { x, north, floor: rampFloor },
      visible: true,
      reducedMotion: true,
    });

    ring.group.updateMatrixWorld(true);
    halo.group.updateMatrixWorld(true);
    conformedHalo.group.updateMatrixWorld(true);

    // Check every ground-ring shader slot normal + blockedGroup + standalone voice halo align to ramp normal.
    const uniforms = ring.groundDiscMesh.material.uniforms;
    for (const [label, uniformVec] of [
      ['uHoverNormal', uniforms.uHoverNormal.value],
      ['uTargetNormal', uniforms.uTargetNormal.value],
      ['uBlockedNormal', uniforms.uBlockedNormal.value],
    ]) {
      assert.ok(
        uniformVec.dot(expectedNormalVec) > 0.9999,
        `${label} (${uniformVec.toArray().map((n) => n.toFixed(4))}) did not align with ramp normal`,
      );
    }
    for (const subGroup of [ring.blockedGroup, halo.group]) {
      const alignedUp = new THREE.Vector3(0, 1, 0).applyQuaternion(subGroup.quaternion).normalize();
      assert.ok(
        alignedUp.dot(expectedNormalVec) > 0.9999,
        `${subGroup.name} up vector (${alignedUp.toArray().map((n) => n.toFixed(4))}) did not align with ramp normal`,
      );
    }

    // Verify perimeter vertices rotated by the ground-ring shader's alignXZToNormal stay above the
    // 28.8° ramp plane with zero clipping and within 0.05 m perpendicular distance.
    const targetPos = uniforms.uTargetPos.value;
    const n = uniforms.uTargetNormal.value;
    const k = 1 / (1 + n.y);
    const colX = new THREE.Vector3(1 - n.x * n.x * k, -n.x, -n.x * n.z * k);
    const colZ = new THREE.Vector3(-n.x * n.z * k, -n.z, 1 - n.z * n.z * k);
    for (const [lx, lz] of [
      [0, -0.64],
      [0, 0.64],
    ]) {
      const worldPt = new THREE.Vector3(targetPos.x, targetPos.y, targetPos.z)
        .addScaledVector(colX, lx)
        .addScaledVector(colZ, lz);
      const surfaceAtPt = 2.7 + ((-worldPt.z - 101) / 8) * 4.4;
      const verticalClearance = worldPt.y - surfaceAtPt;
      const perpClearance = verticalClearance * expectedNormalVec.y;
      assert.ok(
        verticalClearance > 0,
        `ground-ring-disc clipped below 28.8° ramp by ${(-verticalClearance).toFixed(4)} m`,
      );
      assert.ok(
        perpClearance <= 0.05,
        `ground-ring-disc perpendicular clearance ${perpClearance.toFixed(4)} m exceeded 0.05 m`,
      );
    }

    // Verify standalone voice-range-halo 3 m inner ring stays parallel to the 28.8° ramp with zero clipping.
    for (const localPt of [new THREE.Vector3(0, 0, -3.0), new THREE.Vector3(0, 0, 3.0)]) {
      const worldPt = localPt.clone().applyMatrix4(halo.group.matrixWorld);
      const rampPlaneY = 2.7 + ((-worldPt.z - 101) / 8) * 4.4;
      const verticalClearance = worldPt.y - rampPlaneY;
      assert.ok(
        verticalClearance > 0,
        `voice-range-halo clipped below 28.8° ramp by ${(-verticalClearance).toFixed(4)} m`,
      );
      assert.ok(
        Math.abs(verticalClearance - 0.06) < 0.005,
        `voice-range-halo deviated from ramp plane: clearance=${verticalClearance.toFixed(4)} m`,
      );
    }

    // Verify terrain-conforming voice-range-halo keeps identity quaternion (no double-tilt) and conforms on ramp.
    assert.ok(
      new THREE.Vector3(0, 1, 0).applyQuaternion(conformedHalo.group.quaternion).y > 0.9999,
      'terrain-conforming voice-range-halo must keep identity quaternion to avoid double-tilting',
    );
  } finally {
    ring.dispose();
    halo.dispose();
    conformedHalo.dispose();
  }
});

test('camera frustum keeps 24-bit Z-buffer step size below 6 mm at 150 m across all graphics presets without clipping', () => {
  const worldSource = readFileSync(new URL('src/world.js', rootDir), 'utf8');
  const nearMatch = worldSource.match(
    /new\s+THREE\.PerspectiveCamera\(\s*VISTA_FOV\s*,\s*1\s*,\s*([0-9.]+)\s*,\s*graphics\.drawDistance\s*\)/,
  );
  assert.ok(nearMatch, 'expected PerspectiveCamera initialization in src/world.js');
  const cameraNear = Number(nearMatch[1]);

  const marginMatch = worldSource.match(/const\s+CAMERA_COLLISION_MARGIN\s*=\s*([0-9.]+);/);
  const floorClearMatch = worldSource.match(/const\s+CAMERA_MIN_FLOOR_CLEARANCE\s*=\s*([0-9.]+);/);
  assert.ok(marginMatch && floorClearMatch, 'expected camera clearance constants in src/world.js');

  const collisionMargin = Number(marginMatch[1]);
  const floorClearance = Number(floorClearMatch[1]);
  assert.ok(
    cameraNear < collisionMargin,
    `camera.near (${cameraNear}) must stay below CAMERA_COLLISION_MARGIN (${collisionMargin})`,
  );
  assert.ok(
    cameraNear < floorClearance,
    `camera.near (${cameraNear}) must stay below CAMERA_MIN_FLOOR_CLEARANCE (${floorClearance})`,
  );

  for (const [presetName, preset] of Object.entries(GRAPHICS_PRESETS)) {
    const stepAt150mMm = computeDepthBufferStepMm(150, cameraNear, preset.drawDistance, 24);
    assert.ok(
      stepAt150mMm < 6.0,
      `preset "${presetName}" (near=${cameraNear}, far=${preset.drawDistance}) has 24-bit Z-buffer step ${stepAt150mMm.toFixed(2)} mm >= 6 mm at 150 m`,
    );
  }
});

test('geometry audit helpers detect deliberate collider offset, inverted scale transform, zero-area triangle, and duplicate decal renderOrder', () => {
  // 1. Deliberate collider offset
  const benchDef = { id: 'synthetic-bench', x: 10, north: 20, floor: 0, yaw: 0, runtime: true };
  const benchScene = new THREE.Scene();
  const benchBuilt = createRuntimeBenches(benchScene, [benchDef]);
  try {
    const shiftedColliders = {
      boxes: [[11.5 - 0.86, 11.5 + 0.86, 20 - 0.22, 20 + 0.22, 0, 0.95]],
      obbs: [],
    };
    const parityResult = auditRuntimeBenchColliderParity({
      benches: [benchDef],
      benchMesh: benchBuilt.mesh,
      derivedBenchColliders: shiftedColliders,
      maxCenterDriftM: 0.05,
    });
    assert.equal(parityResult.centerDrifts.length, 1);
    assert.equal(parityResult.centerDrifts[0].id, 'synthetic-bench');
    assert.ok(parityResult.centerDrifts[0].centerDriftM >= 1.4);
  } finally {
    benchBuilt.dispose();
  }

  // 2. Deliberate negative-scale (inverted winding) transform
  const negGroup = new THREE.Group();
  negGroup.name = 'inverted-root';
  const badMesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial());
  badMesh.name = 'mirrored-box';
  badMesh.scale.set(-1, 1, 1);
  negGroup.add(badMesh);
  const detResult = auditTransformDeterminants(negGroup, { label: 'synthetic' });
  badMesh.geometry.dispose();
  badMesh.material.dispose();
  assert.equal(detResult.negativeDeterminants.length, 1);
  assert.equal(detResult.negativeDeterminants[0].label, 'mirrored-box');
  assert.ok(detResult.negativeDeterminants[0].determinant < 0);

  // 3. Deliberate zero-area degenerate triangle
  const degenGeo = new THREE.BufferGeometry();
  degenGeo.setAttribute(
    'position',
    new THREE.Float32BufferAttribute([0, 0, 0, 1, 0, 0, 2, 0, 0], 3),
  );
  const triResult = auditGeometryTriangles(degenGeo, { label: 'collinear-tri' });
  degenGeo.dispose();
  assert.equal(triResult.degenerateCount, 1);

  // 4. Deliberate duplicate coplanar renderOrder
  const dupGroup = new THREE.Group();
  dupGroup.name = 'duplicate-decal-group';
  const planeGeo = new THREE.PlaneGeometry(1, 1);
  const mat = new THREE.MeshBasicMaterial();
  const layerA = new THREE.Mesh(planeGeo, mat);
  layerA.name = 'layer-a';
  layerA.renderOrder = 6;
  const layerB = new THREE.Mesh(planeGeo, mat);
  layerB.name = 'layer-b';
  layerB.renderOrder = 6;
  dupGroup.add(layerA, layerB);
  const orderResult = auditCoplanarRenderOrders([dupGroup]);
  planeGeo.dispose();
  mat.dispose();
  assert.equal(orderResult.collisions.length, 1);
  assert.equal(orderResult.collisions[0].renderOrder, 6);
  assert.deepEqual(orderResult.collisions[0].meshNames, ['layer-a', 'layer-b']);
});

test('close-up harness covers multi-angle standable viewpoints for ramps, benches, hearths, and bridges, and pixel-diff detects changes', () => {
  const countsByCategory = {};
  for (const view of CLOSEUP_VIEWS) {
    countsByCategory[view.category] = (countsByCategory[view.category] ?? 0) + 1;
    const params = new URLSearchParams(view.query);
    const x = Number(params.get('x'));
    const north = Number(params.get('z'));
    const floor = Number(params.get('floor'));
    const resolvedFloor = floorAt(x, north, floor);
    assert.ok(
      resolvedFloor !== undefined && canStand(x, north, resolvedFloor),
      `close-up view "${view.name}" (${view.query}) is not standable`,
    );
  }

  for (const category of [
    'ramp',
    'aqueduct',
    'bench',
    'hearth',
    'bridge',
    'gothic-castle',
    'wizarding-village',
  ]) {
    assert.ok(
      (countsByCategory[category] ?? 0) >= 2,
      `expected >= 2 close-up angles for "${category}", got ${countsByCategory[category] ?? 0}`,
    );
  }

  for (const requiredCableRamp of [
    'ramp-cable-crown-east',
    'ramp-cable-mirador-estrellas',
    'ramp-cable-sala-mirador',
  ]) {
    assert.ok(
      CLOSEUP_VIEWS.some((v) => v.name === requiredCableRamp && v.category === 'ramp'),
      `expected remote cable-car boarding ramp close-up "${requiredCableRamp}"`,
    );
  }

  const gothicDistrict = VISUAL_AUDIT_EXPANSION_DISTRICTS.find((d) => d.id === 'gothic-castle');
  assert.ok(gothicDistrict, 'expected gothic-castle entry in VISUAL_AUDIT_EXPANSION_DISTRICTS');
  const wizardingXs = district.wizardingModules.map((m) => m.x).filter(Number.isFinite);
  const wizardingNorths = district.wizardingModules.map((m) => m.north).filter(Number.isFinite);

  let upperGothicCloseups = 0;
  let farLodGothicCloseups = 0;
  for (const view of CLOSEUP_VIEWS) {
    const params = new URLSearchParams(view.query);
    const x = Number(params.get('x'));
    const north = Number(params.get('z'));
    const floor = Number(params.get('floor'));
    if (view.category === 'gothic-castle') {
      if (view.farLod) {
        farLodGothicCloseups += 1;
        assert.ok(
          north < gothicDistrict.minNorth,
          `gothic-castle far-LOD close-up "${view.name}" (${x}, ${north}) should be south of the castle footprint`,
        );
      } else {
        assert.ok(
          x >= gothicDistrict.minX &&
            x <= gothicDistrict.maxX &&
            north >= gothicDistrict.minNorth &&
            north <= gothicDistrict.maxNorth,
          `gothic-castle close-up "${view.name}" (${x}, ${north}) outside gothic-castle district bounds`,
        );
        if (floor > 23.7) upperGothicCloseups += 1;
      }
    }
    if (view.category === 'wizarding-village') {
      assert.ok(
        x >= Math.min(...wizardingXs) &&
          x <= Math.max(...wizardingXs) &&
          north >= Math.min(...wizardingNorths) &&
          north <= Math.max(...wizardingNorths),
        `wizarding-village close-up "${view.name}" (${x}, ${north}) outside wizardingModules bounds`,
      );
    }
  }
  assert.ok(
    upperGothicCloseups >= 3,
    `expected >= 3 upper gothic-castle close-ups above 23.7 m, got ${upperGothicCloseups}`,
  );
  assert.ok(
    farLodGothicCloseups >= 1,
    `expected >= 1 far-LOD gothic-castle close-up, got ${farLodGothicCloseups}`,
  );

  const parsed = parseCloseupCliArgs(
    ['--out', '/tmp/out', '--baseline', '/tmp/base', '--max-diff-ratio', '0.02', '--no-assert'],
    {},
  );
  assert.equal(parsed.maxDiffRatio, 0.02);
  assert.equal(parsed.assertDiff, false);
  assert.ok(parsed.outDir.endsWith('/out'));
  assert.ok(parsed.baselineDir.endsWith('/base'));

  // Pixel diff helper round-trip
  const baseRgba = new Uint8Array(4 * 4 * 4).fill(120);
  const curRgba = new Uint8Array(baseRgba);
  curRgba[0] = 200; // change pixel (0, 0) red channel by 80
  const basePng = encodePngRgba(baseRgba, 4, 4);
  const curPng = encodePngRgba(curRgba, 4, 4);

  const sameDiff = diffPngBuffers(basePng, basePng, { channelTolerance: 2 });
  assert.equal(sameDiff.changedPixels, 0);
  assert.equal(sameDiff.changedRatio, 0);
  assert.equal(sameDiff.maxChannelDelta, 0);

  const changedDiff = diffPngBuffers(curPng, basePng, { channelTolerance: 2 });
  assert.equal(changedDiff.changedPixels, 1);
  assert.equal(changedDiff.totalPixels, 16);
  assert.equal(changedDiff.maxChannelDelta, 80);
  assert.ok(changedDiff.diffPng instanceof Uint8Array);
  const decodedDiff = decodePng(changedDiff.diffPng);
  assert.equal(decodedDiff.width, 4);
  assert.equal(decodedDiff.height, 4);
});

test('Mirador del Café Oeste west railing cutout clears wizarding-gateway-east and separates threshold seam from Mirador deck', async () => {
  const glbBuffer = readFileSync(new URL('public/assets/ciudad.glb', rootDir));
  const decoded = await decodeCiudadGlb(glbBuffer, { excludeBenchMesh: true });
  const scene = new THREE.Scene();
  const built = buildWizardingVillageModules(scene, district.wizardingModules);
  try {
    clearWizardingGatewayCorridor(decoded.root);

    // Calling clearWizardingGatewayCorridor a second time must be an idempotent no-op.
    const secondPass = clearWizardingGatewayCorridor(decoded.root);
    assert.equal(secondPass.removedRails, 0, 'second pass must not remove additional rails');
    assert.equal(secondPass.splitRailTris, 0, 'second pass must not split additional rail bars');

    decoded.root.updateMatrixWorld(true);
    const v = new THREE.Vector3();
    const openingEps = 0.02;
    const openingMinZ = -223.2 + openingEps;
    const openingMaxZ = -218.8 - openingEps;
    const railingHits = [];
    const miradorSeamPrimitives = [];
    let seamMatIndex = 10_000;

    decoded.root.traverse((obj) => {
      if (!obj.isMesh || !obj.visible || !obj.geometry?.attributes?.position) return;

      // Verify split rail geometry introduced zero degenerate or non-finite triangles.
      if (obj.position.x === 0 && obj.position.y === 0 && obj.position.z === 0) {
        const triAudit = auditGeometryTriangles(obj.geometry, { label: obj.name || 'ciudad-mesh' });
        assert.equal(
          triAudit.nonFiniteCount,
          0,
          `${obj.name} has non-finite triangles after clearWizardingGatewayCorridor`,
        );
        assert.equal(
          triAudit.degenerateCount,
          0,
          `${obj.name} has degenerate triangles after clearWizardingGatewayCorridor`,
        );
      }

      const pos = obj.geometry.attributes.position;
      const idx = obj.geometry.index;
      const triCount = idx ? Math.floor(idx.count / 3) : Math.floor(pos.count / 3);
      const seamPositions = [];
      const seamIndices = [];
      const instanceCount = obj.isInstancedMesh ? obj.count : 1;
      const instMat = new THREE.Matrix4();
      const combinedMat = new THREE.Matrix4();

      for (let instIdx = 0; instIdx < instanceCount; instIdx += 1) {
        if (obj.isInstancedMesh) {
          obj.getMatrixAt(instIdx, instMat);
          combinedMat.multiplyMatrices(obj.matrixWorld, instMat);
        } else {
          combinedMat.copy(obj.matrixWorld);
        }

        for (let t = 0; t < triCount; t += 1) {
          const i0 = idx ? idx.getX(t * 3) : t * 3;
          const i1 = idx ? idx.getX(t * 3 + 1) : t * 3 + 1;
          const i2 = idx ? idx.getX(t * 3 + 2) : t * 3 + 2;
          v.fromBufferAttribute(pos, i0).applyMatrix4(combinedMat);
          const ax = v.x;
          const ay = v.y;
          const az = v.z;
          v.fromBufferAttribute(pos, i1).applyMatrix4(combinedMat);
          const bx = v.x;
          const by = v.y;
          const bz = v.z;
          v.fromBufferAttribute(pos, i2).applyMatrix4(combinedMat);
          const cx = v.x;
          const cy = v.y;
          const cz = v.z;

          const minX = Math.min(ax, bx, cx);
          const maxX = Math.max(ax, bx, cx);
          const minY = Math.min(ay, by, cy);
          const maxY = Math.max(ay, by, cy);
          const minZ = Math.min(az, bz, cz);
          const maxZ = Math.max(az, bz, cz);

          // Check for any railing geometry still intersecting the 4.40 m gateway archway.
          if (
            maxX >= -216.25 &&
            minX <= -215.65 &&
            maxY >= 8.2 &&
            minY <= 9.5 &&
            maxZ > openingMinZ &&
            minZ < openingMaxZ
          ) {
            railingHits.push({
              mesh: obj.name || obj.parent?.name || 'unnamed',
              x: [Number(minX.toFixed(3)), Number(maxX.toFixed(3))],
              y: [Number(minY.toFixed(3)), Number(maxY.toFixed(3))],
              z: [Number(minZ.toFixed(3)), Number(maxZ.toFixed(3))],
            });
          }

          // Collect Mirador deck region triangles near the gateway seam for cross-asset coplanar audit.
          if (
            maxX >= -219.5 &&
            minX <= -214.0 &&
            maxY >= 7.5 &&
            minY <= 8.6 &&
            maxZ >= -225.5 &&
            minZ <= -216.5
          ) {
            const base = seamPositions.length / 3;
            seamPositions.push(ax, ay, az, bx, by, bz, cx, cy, cz);
            seamIndices.push(base, base + 1, base + 2);
          }
        }
      }

      if (seamIndices.length > 0) {
        miradorSeamPrimitives.push({
          primitiveIndex: miradorSeamPrimitives.length,
          materialIndex: seamMatIndex++,
          materialName: `ciudad:${obj.name || 'mesh'}`,
          positions: new Float32Array(seamPositions),
          indices: new Uint32Array(seamIndices),
        });
      }
    });

    assert.equal(
      railingHits.length,
      0,
      `expected zero railing triangles in wizarding-gateway-east opening, found ${railingHits.length}: ${JSON.stringify(railingHits.slice(0, 5))}`,
    );

    // Include the exact authored Mirador del Café Oeste deck top surface (y = 8.1000 m)
    // alongside the decoded ciudad.glb seam geometry so both quantized and unquantized decks are audited.
    miradorSeamPrimitives.push({
      primitiveIndex: miradorSeamPrimitives.length,
      materialIndex: seamMatIndex++,
      materialName: 'mirador-deck-authored-plane',
      positions: new Float32Array([
        -216.0, 8.1, -200.0, -182.0, 8.1, -200.0, -182.0, 8.1, -232.0, -216.0, 8.1, -232.0,
      ]),
      indices: new Uint32Array([0, 1, 2, 0, 2, 3]),
    });

    // Audit near-LOD Wizarding modules against Mirador deck.
    const wizNearMeshes = extractBatchedGroupMeshes(built.group, { label: 'wizarding-near' });
    const nearSeamAudit = auditTriangleMeshesCoplanar(
      [
        {
          meshIndex: 0,
          name: 'mirador-wizarding-near-seam',
          primitives: [...wizNearMeshes[0].primitives, ...miradorSeamPrimitives],
        },
      ],
      { normalDotThreshold: 0.99, planeTolerance: 0.004, minOverlapArea: 0.05 },
    );
    assert.equal(
      nearSeamAudit.coplanarDiffMaterialPairCount,
      0,
      `expected zero cross-asset coplanar pairs (near-LOD), found ${nearSeamAudit.coplanarDiffMaterialPairCount}: ${JSON.stringify(nearSeamAudit.coplanarDiffMaterialFaces.slice(0, 5))}`,
    );

    // Also audit far-LOD gateway threshold against Mirador deck.
    built.group.updateMatrixWorld(true);
    const farPositions = [];
    const farIndices = [];
    const instMat = new THREE.Matrix4();
    const worldMat = new THREE.Matrix4();
    const va = new THREE.Vector3();
    const vb = new THREE.Vector3();
    const vc = new THREE.Vector3();
    built.group.traverse((obj) => {
      if (!obj.isBatchedMesh) return;
      if (!obj.name.endsWith('_far') && !obj.name.endsWith(':far')) return;
      const pos = obj.geometry?.attributes?.position;
      if (!pos) return;
      const index = obj.geometry.index;
      for (let i = 0; i < obj.instanceCount; i += 1) {
        const geoId = obj.getGeometryIdAt(i);
        const range = obj.getGeometryRangeAt(geoId);
        if (!range) continue;
        obj.getMatrixAt(i, instMat);
        worldMat.multiplyMatrices(obj.matrixWorld, instMat);
        for (let k = 0; k < range.count; k += 3) {
          const i0 = index ? index.getX(range.start + k) : range.start + k;
          const i1 = index ? index.getX(range.start + k + 1) : range.start + k + 1;
          const i2 = index ? index.getX(range.start + k + 2) : range.start + k + 2;
          va.fromBufferAttribute(pos, i0).applyMatrix4(worldMat);
          vb.fromBufferAttribute(pos, i1).applyMatrix4(worldMat);
          vc.fromBufferAttribute(pos, i2).applyMatrix4(worldMat);
          const base = farPositions.length / 3;
          farPositions.push(va.x, va.y, va.z, vb.x, vb.y, vb.z, vc.x, vc.y, vc.z);
          farIndices.push(base, base + 1, base + 2);
        }
      }
    });
    assert.ok(farIndices.length > 0, 'expected far-LOD Wizarding village triangles to audit');
    const farSeamAudit = auditTriangleMeshesCoplanar(
      [
        {
          meshIndex: 0,
          name: 'mirador-wizarding-far-seam',
          primitives: [
            {
              primitiveIndex: 0,
              materialIndex: 0,
              materialName: 'wizarding-far',
              positions: new Float32Array(farPositions),
              indices: new Uint32Array(farIndices),
            },
            ...miradorSeamPrimitives,
          ],
        },
      ],
      { normalDotThreshold: 0.99, planeTolerance: 0.004, minOverlapArea: 0.05 },
    );
    assert.equal(
      farSeamAudit.coplanarDiffMaterialPairCount,
      0,
      `expected zero cross-asset coplanar pairs (far-LOD), found ${farSeamAudit.coplanarDiffMaterialPairCount}: ${JSON.stringify(farSeamAudit.coplanarDiffMaterialFaces.slice(0, 5))}`,
    );
  } finally {
    built.dispose();
    decoded.dispose();
  }
});

test('Gothic corner turret entry parapets have downward corbel support at all 8 ends and zero standable battlement clipping', () => {
  const turrets = district.gothicModules.filter(
    (m) => m.kind === 'conical-turret' && m.walkableDeck !== false,
  );
  assert.equal(
    turrets.length,
    4,
    'expected 4 unlocked Gothic corner turrets in shared/district.json',
  );

  const scene = new THREE.Scene();
  const built = buildGothicCastleModules(scene, turrets);
  scene.updateMatrixWorld(true);
  try {
    const raycaster = new THREE.Raycaster();
    const down = new THREE.Vector3(0, -1, 0);
    const wallT = 0.36;
    const halfAngle = Math.PI / 8;

    const octDist = (lx, ln) => {
      let maxD = -Infinity;
      for (let i = 0; i < 8; i++) {
        const a = ((i + 0.5) * Math.PI * 2) / 8;
        const proj = lx * Math.sin(a) + ln * Math.cos(a);
        if (proj > maxD) maxD = proj;
      }
      return maxD;
    };

    let checkedEnds = 0;
    for (const turret of turrets) {
      const deckY = turret.floor + turret.shaftHeight;
      const ringR = turret.radius * 0.96;
      const segR = ringR * Math.cos(halfAngle);
      const innerApothem = segR - wallT * 0.5;
      const corbelApothem = turret.radius * 1.12 * Math.cos(halfAngle);
      const edgeLen = 2 * ringR * Math.sin(halfAngle);
      const openStart = turret.entryOffset - turret.entryWidth * 0.5;
      const openEnd = turret.entryOffset + turret.entryWidth * 0.5;
      const merlonExt = 0.09 / edgeLen;
      const jambInset = (wallT * 0.5 * Math.tan(halfAngle)) / edgeLen;
      const entryIdx = turret.entrySide === 'east' ? 2 : 6;
      const prevEdge = (entryIdx + 7) % 8;

      for (const edgeIdx of [prevEdge, entryIdx]) {
        const aA = (edgeIdx * Math.PI * 2) / 8;
        const bA = (((edgeIdx + 1) % 8) * Math.PI * 2) / 8;
        const ax = Math.sin(aA) * ringR;
        const an = -Math.cos(aA) * ringR;
        const bx = Math.sin(bA) * ringR;
        const bn = -Math.cos(bA) * ringR;
        const tA = (openStart - an) / (bn - an);
        const tB = (openEnd - an) / (bn - an);
        const tOpen0 = Math.min(tA, tB);
        const tOpen1 = Math.max(tA, tB);
        const parts = [
          [0, Math.min(1, tOpen0), false, tOpen0 > 0 && tOpen0 < 1],
          [Math.max(0, tOpen1), 1, tOpen1 > 0 && tOpen1 < 1, false],
        ];
        for (const [rawS0, rawS1, clipStart, clipEnd] of parts) {
          if (rawS1 <= rawS0) continue;
          let s0 = rawS0;
          let s1 = rawS1;
          if (edgeIdx === prevEdge && s0 === 0) s0 -= merlonExt;
          if (edgeIdx === entryIdx && s1 === 1) s1 += merlonExt;
          if (clipStart) s0 += jambInset;
          if (clipEnd) s1 -= jambInset;
          if ((s1 - s0) * edgeLen <= 0.1) continue;
          for (const s of [s0, s1]) {
            const lx = ax + s * (bx - ax);
            const ln = an + s * (bn - an);
            const wx = turret.x + lx;
            const wz = -(turret.north + ln);
            assert.ok(
              octDist(lx, ln) < corbelApothem,
              `${turret.id}: split-parapet end (${wx.toFixed(3)}, ${(turret.north + ln).toFixed(3)}) must rest inside corbel apothem`,
            );
            // Downward raycast from deckY + 0.05 confirms flat corbel top at deckY,
            // and from deckY - 0.05 confirms solid masonry below the corbel top plane.
            raycaster.set(new THREE.Vector3(wx, deckY + 0.05, wz), down);
            const topHits = raycaster
              .intersectObjects(built.group.children, true)
              .filter((h) => Math.abs(h.point.y - deckY) < 0.02);
            assert.ok(
              topHits.length > 0,
              `${turret.id}: missing flat corbel support beneath parapet end (${wx.toFixed(3)}, ${(turret.north + ln).toFixed(3)})`,
            );
            checkedEnds++;
          }
        }
      }

      // 0.25 m walk-surface grid check via server navigation.
      const sign = turret.entrySide === 'east' ? 1 : -1;
      for (let lx = -turret.radius - 0.5; lx <= turret.radius + 0.5; lx += 0.25) {
        for (let ln = -turret.radius - 0.5; ln <= turret.radius + 0.5; ln += 0.25) {
          const wx = turret.x + lx;
          const wn = turret.north + ln;
          if (!canStand(wx, wn, deckY)) continue;
          const f = floorAt(wx, wn, deckY);
          if (f === undefined || Math.abs(f - deckY) > 0.05) continue;
          if (lx * sign >= turret.radius - 1e-6 && ln >= openStart - 0.05 && ln <= openEnd + 0.05) {
            continue;
          }
          const od = octDist(lx, ln);
          assert.ok(
            od <= corbelApothem,
            `${turret.id}: standable point (${wx.toFixed(2)}, ${wn.toFixed(2)}) hovers off corbel`,
          );
          const inDoorway = lx * sign > 0 && ln >= openStart && ln <= openEnd;
          assert.ok(
            inDoorway || od <= innerApothem,
            `${turret.id}: standable point (${wx.toFixed(2)}, ${wn.toFixed(2)}) clips octagonal battlement`,
          );
        }
      }
    }
    assert.equal(checkedEnds, 16, 'expected 16 supported endpoints across 8 split-parapet flanks');
  } finally {
    built.dispose();
  }
});
