import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { transit } from '../shared/navigation.js';
import {
  CABLE_CABIN_OFFSET_Y,
  CABLE_CYCLE,
  TROLLEY_DECK_OFFSET_Y,
  TROLLEY_SPECS,
} from '../shared/transit.js';
import { createTransitSystem } from '../src/transit.js';

function countGeometryTriangles(geom) {
  return geom.index ? geom.index.count / 3 : geom.attributes.position.count / 3;
}

test('createTransitSystem shares 14 merged geometries and 21 materials across 7 vehicle groups (47 meshes)', () => {
  const originalDispose = THREE.BufferGeometry.prototype.dispose;
  let disposedTempCount = 0;
  THREE.BufferGeometry.prototype.dispose = function patchedDispose(...args) {
    disposedTempCount += 1;
    return originalDispose.apply(this, args);
  };

  let scene;
  try {
    scene = new THREE.Scene();
    createTransitSystem(scene);
  } finally {
    THREE.BufferGeometry.prototype.dispose = originalDispose;
  }

  // 60 temporary trolley primitives + 14 temporary gondola primitives must be disposed
  assert.equal(
    disposedTempCount,
    74,
    'expected all 74 temporary primitive geometries to be disposed',
  );

  const vehicleGroups = scene.children.filter((obj) => obj.isGroup);
  assert.equal(vehicleGroups.length, 7, 'expected 7 vehicle groups (3 trolleys + 4 gondolas)');

  const trolleyGroups = vehicleGroups.slice(0, 3);
  const gondolaGroups = vehicleGroups.slice(3);
  assert.equal(trolleyGroups.length, 3);
  assert.equal(gondolaGroups.length, 4);

  const allMeshes = [];
  const uniqueGeometries = new Set();
  const uniqueMaterials = new Set();

  scene.traverse((obj) => {
    if (!obj.isMesh) return;
    allMeshes.push(obj);
    uniqueGeometries.add(obj.geometry);
    uniqueMaterials.add(obj.material);
    assert.ok(obj.material instanceof THREE.MeshStandardMaterial, 'expected MeshStandardMaterial');
    assert.ok(obj.geometry.attributes.position.count > 0, 'merged geometry must retain vertices');
  });

  assert.equal(allMeshes.length, 47, 'expected 47 total meshes (3*9 + 4*5)');
  assert.equal(uniqueGeometries.size, 14, 'expected 14 unique shared BufferGeometry templates');
  assert.equal(uniqueMaterials.size, 21, 'expected 21 unique MeshStandardMaterial instances');

  // Verify exact per-vehicle mesh counts, template sharing, and triangle counts
  const trolleyTemplateSet = new Set(trolleyGroups[0].children.map((m) => m.geometry));
  assert.equal(trolleyTemplateSet.size, 9, 'expected 9 unique template geometries per trolley');
  for (const tg of trolleyGroups) {
    assert.equal(tg.children.length, 9, 'each trolley group must have 9 merged meshes');
    let tris = 0;
    for (const m of tg.children) {
      assert.ok(
        trolleyTemplateSet.has(m.geometry),
        'all trolleys must share the same 9 template geometries',
      );
      tris += countGeometryTriangles(m.geometry);
    }
    assert.equal(tris, 1244, 'each trolley must preserve exact 1,244 triangle count');
  }

  const gondolaTemplateSet = new Set(gondolaGroups[0].children.map((m) => m.geometry));
  assert.equal(gondolaTemplateSet.size, 5, 'expected 5 unique template geometries per gondola');
  for (const gg of gondolaGroups) {
    assert.equal(gg.children.length, 5, 'each gondola group must have 5 merged meshes');
    let tris = 0;
    for (const m of gg.children) {
      assert.ok(
        gondolaTemplateSet.has(m.geometry),
        'all gondolas must share the same 5 template geometries',
      );
      tris += countGeometryTriangles(m.geometry);
    }
    assert.equal(tris, 236, 'each gondola must preserve exact 236 triangle count');
  }

  // Verify invariant materials are shared across vehicles while variant colors match TROLLEY_SPECS
  for (let i = 3; i < 9; i++) {
    const sharedMat = trolleyGroups[0].children[i].material;
    assert.equal(trolleyGroups[1].children[i].material, sharedMat);
    assert.equal(trolleyGroups[2].children[i].material, sharedMat);
  }
  for (let i = 0; i < TROLLEY_SPECS.length; i++) {
    assert.equal(trolleyGroups[i].children[0].material.color.getHex(), TROLLEY_SPECS[i].body);
    assert.equal(trolleyGroups[i].children[1].material.color.getHex(), TROLLEY_SPECS[i].trim);
    assert.equal(trolleyGroups[i].children[2].material.color.getHex(), TROLLEY_SPECS[i].stripe);
    assert.equal(trolleyGroups[i].children[2].material.emissiveIntensity, 0.65);
  }

  // Gondola invariant materials (indices 0, 1, 3, 4) shared across all 4 gondolas
  for (const idx of [0, 1, 3, 4]) {
    const sharedMat = gondolaGroups[0].children[idx].material;
    for (let g = 1; g < 4; g++) {
      assert.equal(gondolaGroups[g].children[idx].material, sharedMat);
    }
  }
  // Gondola line accent material (index 2) shared between the 2 cabins on each line
  assert.equal(gondolaGroups[0].children[2].material, gondolaGroups[1].children[2].material);
  assert.equal(gondolaGroups[2].children[2].material, gondolaGroups[3].children[2].material);
  assert.notEqual(gondolaGroups[0].children[2].material, gondolaGroups[2].children[2].material);
});

test('update and getRiderPose perform zero Vector3.clone calls and zero per-call Vector3 allocations', () => {
  const scene = new THREE.Scene();
  const sys = createTransitSystem(scene);

  // Advance until a trolley docks at a station and get a cable car docked at t = 0
  sys.update(0, 0.016);
  scene.updateMatrixWorld(true);

  const crownMatches = sys.nearestBoardable(-24, 158, 8.1);
  const dockedCable = crownMatches.find((m) => m.kind === 'cablecar' && m.boardable);
  assert.ok(dockedCable, 'expected docked cable car at Crown Hub at t = 0');

  // Step forward until a trolley is boardable at any station
  let dockedTrolley = null;
  let simTime = 0;
  for (let step = 0; step < 600 && !dockedTrolley; step++) {
    simTime += 0.25;
    sys.update(simTime, 0.25);
    for (const st of transit.trolley.stations) {
      const m = sys
        .nearestBoardable(st.platform[0], st.platform[1], st.platform[2])
        .find((x) => x.kind === 'trolley' && x.boardable);
      if (m) {
        dockedTrolley = m;
        break;
      }
    }
  }
  assert.ok(dockedTrolley, 'expected a trolley to dock at a station');
  scene.updateMatrixWorld(true);

  const trolleyRide = { kind: 'trolley', vehicle: dockedTrolley.vehicle };
  const cableRide = { kind: 'cablecar', vehicle: dockedCable.vehicle };

  const originalClone = THREE.Vector3.prototype.clone;
  const originalApplyMatrix4 = THREE.Vector3.prototype.applyMatrix4;
  let cloneCalls = 0;
  const applyReceivers = new Set();

  THREE.Vector3.prototype.clone = function patchedClone(...args) {
    cloneCalls += 1;
    return originalClone.apply(this, args);
  };
  THREE.Vector3.prototype.applyMatrix4 = function patchedApplyMatrix4(...args) {
    applyReceivers.add(this);
    return originalApplyMatrix4.apply(this, args);
  };

  try {
    for (let i = 0; i < 60; i++) {
      simTime += 1 / 60;
      sys.update(simTime, 1 / 60);
    }
    assert.equal(cloneCalls, 0, 'update must make 0 THREE.Vector3.prototype.clone calls');

    scene.updateMatrixWorld(true);
    applyReceivers.clear();

    for (let i = 0; i < 20; i++) {
      sys.getRiderPose(trolleyRide);
      sys.getRiderPose(cableRide);
    }
    assert.equal(cloneCalls, 0, 'getRiderPose must make 0 THREE.Vector3.prototype.clone calls');
    assert.equal(
      applyReceivers.size,
      1,
      'getRiderPose must reuse a single pre-allocated Vector3 across trolley and cable car calls',
    );
  } finally {
    THREE.Vector3.prototype.clone = originalClone;
    THREE.Vector3.prototype.applyMatrix4 = originalApplyMatrix4;
  }
});

test('getRiderPose, nearestBoardable, and getDisembarkPlatform preserve exact coordinates and station matching', () => {
  const scene = new THREE.Scene();
  const sys = createTransitSystem(scene);

  // Cable car check at t = 0 (docked at Crown Hub start)
  sys.update(0, 0.016);
  scene.updateMatrixWorld(true);
  const cableMatch = sys
    .nearestBoardable(-24, 158, 8.1)
    .find((m) => m.lineId === 'teleferico-norte');
  assert.ok(cableMatch?.boardable);

  const cableRide = { kind: 'cablecar', vehicle: cableMatch.vehicle };
  const cablePose = sys.getRiderPose(cableRide);
  const expectedCable = new THREE.Vector3(0, CABLE_CABIN_OFFSET_Y, 0).applyMatrix4(
    cableMatch.vehicle.mesh.matrixWorld,
  );
  assert.ok(Math.abs(cablePose.x - expectedCable.x) < 1e-9);
  assert.ok(Math.abs(cablePose.north - -expectedCable.z) < 1e-9);
  assert.ok(Math.abs(cablePose.floor - expectedCable.y) < 1e-9);
  assert.equal(cablePose.nearStation?.id, 'teleferico-norte:start');

  const cableDisembark = sys.getDisembarkPlatform(cableRide);
  assert.deepEqual([cableDisembark.x, cableDisembark.north, cableDisembark.floor], [-24, 158, 8.1]);

  // Mid-route cable car check (t = CABLE_CYCLE * 0.5)
  sys.update(CABLE_CYCLE * 0.5, 0.016);
  scene.updateMatrixWorld(true);
  const midCablePose = sys.getRiderPose(cableRide);
  const expectedMidCable = new THREE.Vector3(0, CABLE_CABIN_OFFSET_Y, 0).applyMatrix4(
    cableMatch.vehicle.mesh.matrixWorld,
  );
  assert.ok(Math.abs(midCablePose.x - expectedMidCable.x) < 1e-9);
  assert.ok(Math.abs(midCablePose.north - -expectedMidCable.z) < 1e-9);
  assert.ok(Math.abs(midCablePose.floor - expectedMidCable.y) < 1e-9);
  assert.equal(sys.getDisembarkPlatform(cableRide), null);

  // Trolley check: advance until a trolley docks at a station
  let trolleyMatch = null;
  let simTime = 0;
  for (let step = 0; step < 600 && !trolleyMatch; step++) {
    simTime += 0.25;
    sys.update(simTime, 0.25);
    for (const st of transit.trolley.stations) {
      const m = sys
        .nearestBoardable(st.platform[0], st.platform[1], st.platform[2])
        .find((x) => x.kind === 'trolley' && x.boardable);
      if (m) {
        trolleyMatch = m;
        break;
      }
    }
  }
  assert.ok(trolleyMatch, 'expected a boardable trolley');
  scene.updateMatrixWorld(true);

  const trolleyRide = { kind: 'trolley', vehicle: trolleyMatch.vehicle };
  const trolleyPose = sys.getRiderPose(trolleyRide);
  const expectedTrolley = new THREE.Vector3(0, TROLLEY_DECK_OFFSET_Y, -3.15).applyMatrix4(
    trolleyMatch.vehicle.mesh.matrixWorld,
  );
  assert.ok(Math.abs(trolleyPose.x - expectedTrolley.x) < 1e-9);
  assert.ok(Math.abs(trolleyPose.north - -expectedTrolley.z) < 1e-9);
  assert.ok(Math.abs(trolleyPose.floor - expectedTrolley.y) < 1e-9);
  assert.equal(trolleyPose.nearStation?.id, trolleyMatch.station.id);

  const trolleyDisembark = sys.getDisembarkPlatform(trolleyRide);
  assert.deepEqual(
    [trolleyDisembark.x, trolleyDisembark.north, trolleyDisembark.floor],
    trolleyMatch.station.platform,
  );
});

test('transit vehicles and ETAs advance with simTime while decorative gondola sway stays frozen on ambientTime', () => {
  const scene = new THREE.Scene();
  const sys = createTransitSystem(scene);
  const frozenAmbientTime = 1.25;

  // Initial update at simTime = 0 with frozen ambientTime
  sys.update(0, 0.016, null, frozenAmbientTime);
  scene.updateMatrixWorld(true);

  const cableGroups = scene.children.filter((obj) => obj.isGroup).slice(3);
  const trolleyGroups = scene.children.filter((obj) => obj.isGroup).slice(0, 3);
  const initialTrolleyPos = trolleyGroups[0].position.clone();
  const initialCablePos = cableGroups[0].position.clone();
  const initialSwayX = cableGroups[0].rotation.x;
  const initialSwayZ = cableGroups[0].rotation.z;

  // Check initial waiting ETA at a non-docked trolley station
  const waitingStation = transit.trolley.stations.find(
    (st) =>
      sys
        .nearestBoardable(st.platform[0], st.platform[1], st.platform[2])
        .find((m) => m.kind === 'trolley' && !m.boardable) != null,
  );
  assert.ok(waitingStation, 'expected at least one trolley station with a waiting ETA');
  const initialEta = sys
    .nearestBoardable(
      waitingStation.platform[0],
      waitingStation.platform[1],
      waitingStation.platform[2],
    )
    .find((m) => m.kind === 'trolley').etaSeconds;

  // Advance simulation clock for 2 seconds while ambientTime remains frozen and verify ETA counts down
  let simTime = 0;
  for (let i = 0; i < 40; i++) {
    simTime += 0.05;
    sys.update(simTime, 0.05, null, frozenAmbientTime);
  }
  const midMatch = sys
    .nearestBoardable(
      waitingStation.platform[0],
      waitingStation.platform[1],
      waitingStation.platform[2],
    )
    .find((m) => m.kind === 'trolley');
  assert.ok(
    midMatch.boardable || midMatch.etaSeconds < initialEta,
    'trolley station ETA must decrease or dock while ambientTime is frozen',
  );

  // Advance simulation clock further to 15 seconds (past cable car terminal dwell) while ambientTime stays frozen
  for (let i = 0; i < 260; i++) {
    simTime += 0.05;
    sys.update(simTime, 0.05, null, frozenAmbientTime);
  }
  scene.updateMatrixWorld(true);

  assert.ok(
    trolleyGroups[0].position.distanceTo(initialTrolleyPos) > 1,
    'trolley must advance along track while ambientTime is frozen',
  );
  assert.ok(
    cableGroups[0].position.distanceTo(initialCablePos) > 1,
    'cable car must advance along cable while ambientTime is frozen',
  );
  assert.equal(
    cableGroups[0].rotation.x,
    initialSwayX,
    'decorative gondola pitch sway must remain frozen when ambientTime is paused',
  );
  assert.equal(
    cableGroups[0].rotation.z,
    initialSwayZ,
    'decorative gondola roll sway must remain frozen when ambientTime is paused',
  );
});

test('reduced-motion fallback disembark and next-station teleport always land on validated station platforms', () => {
  const scene = new THREE.Scene();
  const sys = createTransitSystem(scene);

  const validPlatforms = new Set([
    ...transit.trolley.stations.map((st) => st.platform.join(',')),
    ...transit.cablecars.flatMap((line) => [
      line.start.platform.join(','),
      line.end.platform.join(','),
    ]),
  ]);

  // Cable car docked at Crown Hub start at t = 0
  sys.update(0, 0.016, null, 0);
  scene.updateMatrixWorld(true);
  const cableMatch = sys
    .nearestBoardable(-24, 158, 8.1)
    .find((m) => m.lineId === 'teleferico-norte' && m.boardable);
  assert.ok(cableMatch);
  const cableRide = { kind: 'cablecar', vehicle: cableMatch.vehicle };

  // When docked at start, nextStation must be the opposite terminal (end), not start
  const nextCable = sys.getNextStationPlatform(cableRide);
  assert.ok(nextCable);
  assert.equal(nextCable.id, 'teleferico-norte:end');
  assert.ok(validPlatforms.has([nextCable.x, nextCable.north, nextCable.floor].join(',')));

  // Mid-route cable car: default disembark is null, fallback disembark lands on validated next terminal
  sys.update(CABLE_CYCLE * 0.5, 0.016, null, 0);
  scene.updateMatrixWorld(true);
  assert.equal(sys.getDisembarkPlatform(cableRide), null);
  const fallbackCable = sys.getDisembarkPlatform(cableRide, { allowFallback: true });
  assert.ok(fallbackCable, 'fallback disembark must return a valid terminal mid-route');
  assert.ok(
    validPlatforms.has([fallbackCable.x, fallbackCable.north, fallbackCable.floor].join(',')),
  );

  // Trolley docked vs mid-route
  let trolleyMatch = null;
  let simTime = 0;
  for (let step = 0; step < 600 && !trolleyMatch; step++) {
    simTime += 0.25;
    sys.update(simTime, 0.25, null, 0);
    for (const st of transit.trolley.stations) {
      const m = sys
        .nearestBoardable(st.platform[0], st.platform[1], st.platform[2])
        .find((x) => x.kind === 'trolley' && x.boardable);
      if (m) {
        trolleyMatch = m;
        break;
      }
    }
  }
  assert.ok(trolleyMatch);
  const trolleyRide = { kind: 'trolley', vehicle: trolleyMatch.vehicle };

  // When docked, next-station teleport must target a different validated station platform
  const nextTrolley = sys.getNextStationPlatform(trolleyRide);
  assert.ok(nextTrolley);
  assert.notEqual(nextTrolley.id, trolleyMatch.station.id);
  assert.ok(validPlatforms.has([nextTrolley.x, nextTrolley.north, nextTrolley.floor].join(',')));

  // Advance past dwell so trolley is mid-route
  for (let step = 0; step < 40; step++) {
    simTime += 0.25;
    sys.update(simTime, 0.25, null, 0);
  }
  scene.updateMatrixWorld(true);
  assert.equal(sys.getDisembarkPlatform(trolleyRide), null);
  const fallbackTrolley = sys.getDisembarkPlatform(trolleyRide, { allowFallback: true });
  assert.ok(fallbackTrolley, 'fallback disembark must return a valid trolley station mid-route');
  assert.ok(
    validPlatforms.has([fallbackTrolley.x, fallbackTrolley.north, fallbackTrolley.floor].join(',')),
  );
});
