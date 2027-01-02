import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import * as THREE from 'three';
import {
  allTransitPlatforms,
  canStand,
  floorAt,
  moveFloor,
  RUN_SPEED,
  regionAt,
  resolveSlidingStep,
  spots,
  transit,
  WALK_SPEED,
} from '../shared/navigation.js';
import { isEnclosedLocation, quantizeMoveCoord } from '../shared/navigation-shared.js';
import { OVERLAY_GEOMETRY_SPECS, TROLLEY_INFILL_STATION_SPEC } from '../shared/overlay-specs.js';
import {
  CABLE_CABIN_OFFSET_Y,
  CABLE_CYCLE,
  CABLE_ESTE_PASSING_OFFSETS,
  CABLE_NORTE_DEPARTURE_LIFT,
  CABLE_PASSING_OFFSET,
  findVehiclePlatform,
  getCablePassingOffset,
  getCableVerticalOffset,
  getTransitVehicle,
  getTrolleySpecs,
  isPositionOnVehicleRoute,
  TROLLEY_DECK_OFFSET_Y,
  TROLLEY_SPECS,
} from '../shared/transit.js';
import { getCableBoardingPlatformSpecs } from '../shared/transit-platform-specs.js';
import '../src/i18n.js';
import { nearestTransitPlatform } from '../src/journal.js';
import { createLocalPathfinder } from '../src/pathfinding.js';
import {
  buildSlopedRampBox,
  CABLE_TRACK_Y_OFFSET,
  computeCableCarEta,
  createTransitSystem,
  getGondolaTemplateParts,
  getLandingGuardrailSegments,
  getRampTreadSpecs,
  getTerminalRampLayout,
  getTrolleyTemplateParts,
} from '../src/transit.js';
import { decodeCiudadGlb } from './helpers/geometry-audit.js';
import { joinRoomClient, startRoomServer } from './helpers/room-ws-harness.js';
import { worldCounts } from './helpers/world-manifest.js';

function countGeometryTriangles(geom) {
  return geom.index ? geom.index.count / 3 : geom.attributes.position.count / 3;
}

test('createTransitSystem instances shared vehicle parts proportionally to configured trolleys and cable car lines', () => {
  const trolleySpecs = getTrolleySpecs(transit.trolley);
  const trolleyCount = transit.trolley?.points?.length >= 4 ? trolleySpecs.length : 0;
  const cableLineCount = (transit.cablecars ?? []).filter(
    (line) => line.points && line.points.length >= 2,
  ).length;
  const totalCableCars = cableLineCount * 2;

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

  // Temporary primitive geometries must be disposed after merging template buckets,
  // dual-track cable tubes (2 per line), and articulated boarding platform primitives across 3 buckets
  const boardingMesh = scene.children.find((obj) => obj.name === 'cable-boarding-platforms');
  const expectedPlatformTemp =
    cableLineCount > 0 ? (boardingMesh?.userData?.tempGeometryCount ?? 0) : 0;
  if (cableLineCount > 0) {
    assert.ok(
      expectedPlatformTemp > cableLineCount * 2 * 4,
      'articulated boarding platforms must compose more primitives than the prior 4 bare boxes per terminal',
    );
  }
  const expectedCableTemp = cableLineCount > 0 ? totalCableCars + expectedPlatformTemp : 0;
  const expectedDisposed =
    (trolleyCount > 0 ? 84 : 0) + (cableLineCount > 0 ? 17 : 0) + expectedCableTemp;
  assert.equal(
    disposedTempCount,
    expectedDisposed,
    `expected all ${expectedDisposed} temporary primitive geometries to be disposed`,
  );

  const trolleyGroups = scene.children.filter((obj) => obj.isGroup);
  assert.equal(
    trolleyGroups.length,
    0,
    'expected 0 standalone trolley groups now that stripes use InstancedMesh',
  );

  const allMeshes = [];
  const instancedMeshes = [];
  const regularMeshes = [];
  const uniqueGeometries = new Set();
  const uniqueMaterials = new Set();

  scene.traverse((obj) => {
    if (!obj.isMesh) return;
    allMeshes.push(obj);
    if (obj.isInstancedMesh) {
      instancedMeshes.push(obj);
      assert.equal(
        obj.frustumCulled,
        false,
        'every transit InstancedMesh must disable frustumCulled',
      );
    } else {
      regularMeshes.push(obj);
    }
    uniqueGeometries.add(obj.geometry);
    uniqueMaterials.add(obj.material);
    assert.ok(obj.material instanceof THREE.MeshStandardMaterial, 'expected MeshStandardMaterial');
    assert.ok(obj.geometry.attributes.position.count > 0, 'merged geometry must retain vertices');
  });

  const expectedTrolleyInstanced = trolleyCount > 0 ? 9 : 0;
  // 4 plumb cabin shared buckets (iron, gold, cabin, glow) + 2 cable-pitched carriage buckets (carriageIron, carriageGold)
  const expectedGondolaShared = cableLineCount > 0 ? 6 : 0;
  const expectedGondolaAccent = cableLineCount;
  const expectedInstanced =
    expectedTrolleyInstanced + expectedGondolaShared + expectedGondolaAccent;
  // Static runtime meshes: 1 merged dual-track cable mesh per cable line + 3 merged boarding platform meshes (deck, iron, brass)
  const expectedRuntimeStatic = cableLineCount > 0 ? cableLineCount + 3 : 0;
  const expectedGeometries =
    (trolleyCount > 0 ? 9 : 0) + (cableLineCount > 0 ? 7 : 0) + expectedRuntimeStatic;
  // Carriage instanced meshes reuse the shared iron and gold materials (zero new materials)
  const expectedMaterials =
    expectedTrolleyInstanced +
    (cableLineCount > 0 ? 4 : 0) +
    expectedGondolaAccent +
    (cableLineCount > 0 ? 4 : 0);

  assert.equal(
    instancedMeshes.length,
    expectedInstanced,
    `expected ${expectedInstanced} InstancedMesh objects (${expectedTrolleyInstanced} trolley + ${expectedGondolaShared + expectedGondolaAccent} gondola)`,
  );
  assert.equal(
    regularMeshes.length,
    expectedRuntimeStatic,
    `expected ${expectedRuntimeStatic} merged runtime static meshes (${cableLineCount} dual-track cable lines + 3 boarding platform meshes)`,
  );
  assert.equal(
    allMeshes.length,
    expectedInstanced + expectedRuntimeStatic,
    `expected ${expectedInstanced + expectedRuntimeStatic} total draw calls`,
  );
  assert.equal(
    uniqueGeometries.size,
    expectedGeometries,
    `expected ${expectedGeometries} unique BufferGeometry instances`,
  );
  assert.equal(
    uniqueMaterials.size,
    expectedMaterials,
    `expected ${expectedMaterials} unique MeshStandardMaterial instances`,
  );

  // Partition InstancedMeshes by role using count / geometry
  const trolleyInstanced = instancedMeshes.slice(0, expectedTrolleyInstanced);
  const gondolaSharedInstanced = instancedMeshes.slice(
    expectedTrolleyInstanced,
    expectedTrolleyInstanced + expectedGondolaShared,
  );
  const gondolaAccentInstanced = instancedMeshes.slice(
    expectedTrolleyInstanced + expectedGondolaShared,
  );
  assert.equal(trolleyInstanced.length, expectedTrolleyInstanced);
  for (const im of trolleyInstanced) {
    assert.equal(im.count, trolleyCount);
  }
  assert.equal(gondolaSharedInstanced.length, expectedGondolaShared);
  for (const im of gondolaSharedInstanced) {
    assert.equal(im.count, totalCableCars);
  }
  assert.equal(gondolaAccentInstanced.length, expectedGondolaAccent);
  for (const im of gondolaAccentInstanced) {
    assert.equal(im.count, 2);
  }

  // Verify tinted body, trim, and emissive stripe InstancedMesh buckets use white base materials and exact instanceColor values
  const tintedTrolleyMeshes = trolleyInstanced.filter((im) => im.instanceColor != null);
  assert.equal(
    tintedTrolleyMeshes.length,
    3,
    'expected 3 tinted trolley InstancedMesh buckets (body, trim, stripe)',
  );
  const bodyInstanced = tintedTrolleyMeshes.find((im) => im.material.roughness === 0.52);
  const trimInstanced = tintedTrolleyMeshes.find((im) => im.material.roughness === 0.45);
  const stripeInstanced = tintedTrolleyMeshes.find((im) => im.material.roughness === 0.35);
  assert.ok(bodyInstanced, 'expected tinted body InstancedMesh with roughness 0.52');
  assert.ok(trimInstanced, 'expected tinted trim InstancedMesh with roughness 0.45');
  assert.ok(stripeInstanced, 'expected tinted emissive stripe InstancedMesh with roughness 0.35');
  assert.equal(bodyInstanced.material.color.getHex(), 0xffffff);
  assert.equal(trimInstanced.material.color.getHex(), 0xffffff);
  assert.equal(stripeInstanced.material.color.getHex(), 0xffffff);
  assert.equal(stripeInstanced.material.emissive.getHex(), 0xffffff);
  assert.equal(stripeInstanced.material.emissiveIntensity, 0.65);

  const stripeShader = { fragmentShader: '#include <emissivemap_fragment>' };
  stripeInstanced.material.onBeforeCompile(stripeShader);
  assert.match(stripeShader.fragmentShader, /USE_INSTANCING_COLOR/);
  assert.match(stripeShader.fragmentShader, /totalEmissiveRadiance \*= vColor\.rgb/);

  const tmpColor = new THREE.Color();
  for (let i = 0; i < trolleySpecs.length; i++) {
    bodyInstanced.getColorAt(i, tmpColor);
    assert.equal(tmpColor.getHex(), trolleySpecs[i].body);
    trimInstanced.getColorAt(i, tmpColor);
    assert.equal(tmpColor.getHex(), trolleySpecs[i].trim);
    stripeInstanced.getColorAt(i, tmpColor);
    assert.equal(tmpColor.getHex(), trolleySpecs[i].stripe);
  }

  // Verify exact per-trolley triangle count (9 instanced buckets = 1,532)
  const trolleyGeometries = new Set(trolleyInstanced.map((im) => im.geometry));
  assert.equal(trolleyGeometries.size, 9, 'expected 9 unique template geometries per trolley');
  let trolleyTris = 0;
  for (const g of trolleyGeometries) {
    trolleyTris += countGeometryTriangles(g);
  }
  assert.equal(trolleyTris, 1532, 'each trolley must preserve exact 1,532 triangle count');

  // Verify gondola accent buckets share template geometry with distinct per-line materials
  for (let i = 1; i < gondolaAccentInstanced.length; i++) {
    assert.equal(
      gondolaAccentInstanced[i].geometry,
      gondolaAccentInstanced[0].geometry,
      'all cable lines must share the gondola accent template geometry',
    );
    assert.notEqual(
      gondolaAccentInstanced[i].material,
      gondolaAccentInstanced[0].material,
      'each cable line must have its own emissive accent material',
    );
  }

  // Verify exact per-gondola triangle count (6 shared instanced buckets + 1 accent bucket = 344)
  const gondolaGeometries = new Set([
    gondolaAccentInstanced[0].geometry,
    ...gondolaSharedInstanced.map((im) => im.geometry),
  ]);
  assert.equal(gondolaGeometries.size, 7, 'expected 7 unique template geometries per gondola');
  let gondolaTris = 0;
  for (const g of gondolaGeometries) {
    gondolaTris += countGeometryTriangles(g);
  }
  assert.equal(gondolaTris, 344, 'each gondola must preserve exact 344 triangle count');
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

  const trolleyInstanced = scene.children.find((obj) => obj.isInstancedMesh && obj.count === 3);
  const gondolaInstanced = scene.children.find((obj) => obj.isInstancedMesh && obj.count === 4);
  assert.ok(trolleyInstanced, 'expected trolley InstancedMesh with count 3');
  assert.ok(gondolaInstanced, 'expected shared gondola InstancedMesh with count 4');
  const trolleyMatrix = new THREE.Matrix4();
  trolleyInstanced.getMatrixAt(0, trolleyMatrix);
  const initialTrolleyPos = new THREE.Vector3().setFromMatrixPosition(trolleyMatrix);
  const cableMatrix = new THREE.Matrix4();
  gondolaInstanced.getMatrixAt(0, cableMatrix);
  const initialCablePos = new THREE.Vector3().setFromMatrixPosition(cableMatrix);
  const initialDockedUpY = cableMatrix.elements[5];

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

  assert.ok(
    Math.abs(1 - initialDockedUpY) < 1e-12,
    'docked gondola sway at u = 0 must be damped to zero',
  );

  // Advance simulation clock further to 15 seconds (mid-span, past cable car terminal dwell) while ambientTime stays frozen
  for (let i = 0; i < 260; i++) {
    simTime += 0.05;
    sys.update(simTime, 0.05, null, frozenAmbientTime);
  }
  scene.updateMatrixWorld(true);

  trolleyInstanced.getMatrixAt(0, trolleyMatrix);
  const finalTrolleyPos = new THREE.Vector3().setFromMatrixPosition(trolleyMatrix);
  gondolaInstanced.getMatrixAt(0, cableMatrix);
  const midSpanCablePos = new THREE.Vector3().setFromMatrixPosition(cableMatrix);
  const midSpanCableEuler = new THREE.Euler(0, 0, 0, 'XYZ').setFromRotationMatrix(cableMatrix);

  // Advance further mid-span (to 20s) while ambientTime stays frozen; decorative sway must remain constant
  for (let i = 0; i < 100; i++) {
    simTime += 0.05;
    sys.update(simTime, 0.05, null, frozenAmbientTime);
  }
  scene.updateMatrixWorld(true);

  gondolaInstanced.getMatrixAt(0, cableMatrix);
  const finalCablePos = new THREE.Vector3().setFromMatrixPosition(cableMatrix);
  const finalCableEuler = new THREE.Euler(0, 0, 0, 'XYZ').setFromRotationMatrix(cableMatrix);

  assert.ok(
    finalTrolleyPos.distanceTo(initialTrolleyPos) > 1,
    'trolley must advance along track while ambientTime is frozen',
  );
  assert.ok(
    midSpanCablePos.distanceTo(initialCablePos) > 1 &&
      finalCablePos.distanceTo(midSpanCablePos) > 1,
    'cable car must advance along cable while ambientTime is frozen',
  );
  assert.ok(
    Math.abs(finalCableEuler.x - midSpanCableEuler.x) < 1e-6,
    'decorative gondola pitch sway must remain frozen mid-span when ambientTime is paused',
  );
  assert.ok(
    Math.abs(finalCableEuler.z - midSpanCableEuler.z) < 1e-6,
    'decorative gondola roll sway must remain frozen mid-span when ambientTime is paused',
  );
});

test('transit vehicles, gondola sway, and station chimes stay frozen when simTime is frozen and simDt is 0, then resume smoothly', () => {
  const scene = new THREE.Scene();
  const sys = createTransitSystem(scene);

  // Advance to a mid-route state where trolleys and cable cars are moving
  let simTime = 0;
  let ambientTime = 0;
  for (let i = 0; i < 300; i++) {
    simTime += 0.05;
    ambientTime += 0.05;
    sys.update(simTime, 0.05, null, ambientTime);
  }
  scene.updateMatrixWorld(true);

  const trolleyInstanced = scene.children.find((obj) => obj.isInstancedMesh && obj.count === 3);
  const gondolaInstanced = scene.children.find((obj) => obj.isInstancedMesh && obj.count === 4);
  assert.ok(trolleyInstanced, 'expected trolley InstancedMesh with count 3');
  assert.ok(gondolaInstanced, 'expected shared gondola InstancedMesh with count 4');

  const trolleyMatrix = new THREE.Matrix4();
  const pausedTrolleyPositions = [];
  for (let i = 0; i < 3; i++) {
    trolleyInstanced.getMatrixAt(i, trolleyMatrix);
    pausedTrolleyPositions.push(new THREE.Vector3().setFromMatrixPosition(trolleyMatrix));
  }
  const cableMatrix = new THREE.Matrix4();
  const pausedCableStates = [];
  for (let i = 0; i < 4; i++) {
    gondolaInstanced.getMatrixAt(i, cableMatrix);
    pausedCableStates.push({
      pos: new THREE.Vector3().setFromMatrixPosition(cableMatrix),
      euler: new THREE.Euler(0, 0, 0, 'XYZ').setFromRotationMatrix(cableMatrix),
    });
  }

  // Call update across multiple frames with frozen simTime, simDt = 0, and frozen ambientTime
  const chimes = [];
  const onStationChime = (tr, st) => chimes.push({ tr, st });
  for (let i = 0; i < 60; i++) {
    sys.update(simTime, 0, onStationChime, ambientTime);
  }
  scene.updateMatrixWorld(true);

  assert.equal(chimes.length, 0, 'station chimes must not fire while transit simulation is paused');
  for (let i = 0; i < 3; i++) {
    trolleyInstanced.getMatrixAt(i, trolleyMatrix);
    const pos = new THREE.Vector3().setFromMatrixPosition(trolleyMatrix);
    assert.ok(
      pos.distanceTo(pausedTrolleyPositions[i]) < 1e-9,
      `trolley ${i} position must remain frozen while simDt is 0`,
    );
  }
  for (let i = 0; i < 4; i++) {
    gondolaInstanced.getMatrixAt(i, cableMatrix);
    const pos = new THREE.Vector3().setFromMatrixPosition(cableMatrix);
    const euler = new THREE.Euler(0, 0, 0, 'XYZ').setFromRotationMatrix(cableMatrix);
    assert.ok(
      pos.distanceTo(pausedCableStates[i].pos) < 1e-9,
      `cable car ${i} position must remain frozen while simTime is frozen`,
    );
    assert.ok(
      Math.abs(euler.x - pausedCableStates[i].euler.x) < 1e-9,
      `cable car ${i} pitch sway must remain frozen while ambientTime is frozen`,
    );
    assert.ok(
      Math.abs(euler.z - pausedCableStates[i].euler.z) < 1e-9,
      `cable car ${i} roll sway must remain frozen while ambientTime is frozen`,
    );
  }

  // Resume advancing simTime, simDt, and ambientTime and verify smooth continuation without jumping
  simTime += 0.05;
  ambientTime += 0.05;
  sys.update(simTime, 0.05, onStationChime, ambientTime);
  scene.updateMatrixWorld(true);

  for (let i = 0; i < 3; i++) {
    trolleyInstanced.getMatrixAt(i, trolleyMatrix);
    const pos = new THREE.Vector3().setFromMatrixPosition(trolleyMatrix);
    const stepDist = pos.distanceTo(pausedTrolleyPositions[i]);
    assert.ok(
      stepDist < 2,
      `trolley ${i} must resume smoothly without jumping (moved ${stepDist})`,
    );
  }
  for (let i = 0; i < 4; i++) {
    gondolaInstanced.getMatrixAt(i, cableMatrix);
    const pos = new THREE.Vector3().setFromMatrixPosition(cableMatrix);
    const stepDist = pos.distanceTo(pausedCableStates[i].pos);
    assert.ok(
      stepDist < 2,
      `cable car ${i} must resume smoothly without jumping (moved ${stepDist})`,
    );
  }

  for (let i = 0; i < 60; i++) {
    simTime += 0.05;
    ambientTime += 0.05;
    sys.update(simTime, 0.05, onStationChime, ambientTime);
  }
  scene.updateMatrixWorld(true);

  let anyTrolleyMoved = false;
  for (let i = 0; i < 3; i++) {
    trolleyInstanced.getMatrixAt(i, trolleyMatrix);
    const pos = new THREE.Vector3().setFromMatrixPosition(trolleyMatrix);
    if (pos.distanceTo(pausedTrolleyPositions[i]) > 1) {
      anyTrolleyMoved = true;
      break;
    }
  }
  assert.ok(anyTrolleyMoved, 'trolleys must resume advancing once simDt is positive again');

  let anyCableMoved = false;
  for (let i = 0; i < 4; i++) {
    gondolaInstanced.getMatrixAt(i, cableMatrix);
    const pos = new THREE.Vector3().setFromMatrixPosition(cableMatrix);
    if (pos.distanceTo(pausedCableStates[i].pos) > 1) {
      anyCableMoved = true;
      break;
    }
  }
  assert.ok(anyCableMoved, 'cable cars must resume advancing once simTime advances again');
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

test('importing shared/transit.js and running createTransitSystem perform zero polyline sampling and zero spatial indexing', async () => {
  // 1. Cold module import must not eagerly construct vehicles or arc-length/polyline tables.
  const originalHypot = Math.hypot;
  let hypotCalls = 0;
  Math.hypot = (...args) => {
    hypotCalls += 1;
    return originalHypot(...args);
  };
  let freshTransit;
  try {
    freshTransit = await import('../shared/transit.js?lazy-import-check=1');
  } finally {
    Math.hypot = originalHypot;
  }
  assert.equal(
    hypotCalls,
    0,
    'importing shared/transit.js must not eagerly run ensureVehicles or sample routes',
  );

  // 2. Client startup (createTransitSystem + update) must build zero polyline samples and zero grid cells.
  const scene = new THREE.Scene();
  const sys = createTransitSystem(scene);
  sys.update(0, 0.016, null, 0);

  const allVehicleIds = [
    ...TROLLEY_SPECS.map((spec) => spec.id),
    ...(transit.cablecars ?? []).flatMap((line) => [`${line.id}-0`, `${line.id}-1`]),
  ];
  for (const id of allVehicleIds) {
    const vehicle = getTransitVehicle(id);
    assert.ok(vehicle, `expected transit vehicle ${id}`);
    assert.deepEqual(
      vehicle.sampler.getRouteIndexStats(),
      { indexed: false, samplePointCount: 0, gridCellCount: 0 },
      `${id} must have zero polyline samples and zero spatial grid cells after client startup`,
    );
  }

  // 3. First route check lazily indexes only the queried route while other routes stay unindexed.
  const trolleyFresh = freshTransit.getTransitVehicle('trolley-red');
  const northFresh = freshTransit.getTransitVehicle('teleferico-norte-0');
  const eastFresh = freshTransit.getTransitVehicle('teleferico-este-0');
  assert.deepEqual(trolleyFresh.sampler.getRouteIndexStats(), {
    indexed: false,
    samplePointCount: 0,
    gridCellCount: 0,
  });

  freshTransit.isPositionOnVehicleRoute('trolley-red', 0, 0, 0);
  const trolleyStats = trolleyFresh.sampler.getRouteIndexStats();
  assert.equal(trolleyStats.indexed, true);
  assert.ok(trolleyStats.samplePointCount > 0, 'trolley sampler should populate polyline points');
  assert.ok(trolleyStats.gridCellCount > 0, 'trolley sampler should populate spatial grid cells');
  assert.deepEqual(
    northFresh.sampler.getRouteIndexStats(),
    { indexed: false, samplePointCount: 0, gridCellCount: 0 },
    'unqueried cable car route must remain unindexed',
  );
  assert.deepEqual(
    eastFresh.sampler.getRouteIndexStats(),
    { indexed: false, samplePointCount: 0, gridCellCount: 0 },
    'unqueried cable car route must remain unindexed',
  );
});

test('spatial grid isPositionOnVehicleRoute and distanceToRoute match brute-force 3D projection across all routes', () => {
  function bruteForceDistanceToRoute(pts, x, north, floor, floorOffset) {
    let bestSq = Infinity;
    let bestH = Infinity;
    let bestV = Infinity;
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      const af = a[2] + floorOffset;
      const bf = b[2] + floorOffset;
      const abx = b[0] - a[0];
      const abn = b[1] - a[1];
      const abf = bf - af;
      const lenSq = abx * abx + abn * abn + abf * abf;
      let s =
        lenSq > 0 ? ((x - a[0]) * abx + (north - a[1]) * abn + (floor - af) * abf) / lenSq : 0;
      if (s < 0) s = 0;
      else if (s > 1) s = 1;
      const dx = x - (a[0] + abx * s);
      const dn = north - (a[1] + abn * s);
      const df = floor - (af + abf * s);
      const dSq = dx * dx + dn * dn + df * df;
      if (dSq < bestSq) {
        bestSq = dSq;
        bestH = Math.hypot(dx, dn);
        bestV = Math.abs(df);
      }
    }
    return { distance: Math.sqrt(bestSq), horizontal: bestH, vertical: bestV };
  }

  // Deterministic PRNG for reproducible test points.
  let seed = 0x5eed1234;
  function rand() {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  }

  const routeVehicleIds = ['trolley-red', 'teleferico-norte-0', 'teleferico-este-0'];
  for (const id of routeVehicleIds) {
    const vehicle = getTransitVehicle(id);
    assert.ok(vehicle, `expected vehicle ${id}`);
    const sampleCount = Math.max(64, Math.ceil(vehicle.sampler.length / 1.5));
    const pts = [];
    for (let i = 0; i <= sampleCount; i++) {
      pts.push(vehicle.sampler.getPointAt(i / sampleCount));
    }

    const testPoints = [];
    const hTol = vehicle.horizontalTolerance;
    const vTol = vehicle.verticalTolerance;

    // On-route, tight tolerance-boundary, near-route, and far off-route points.
    for (let i = 0; i < 600; i++) {
      const base = vehicle.sampler.getPointAt(rand());
      const mode = i % 5;
      if (mode === 0) {
        // Strictly on-route
        testPoints.push([
          base[0] + (rand() - 0.5) * hTol,
          base[1] + (rand() - 0.5) * hTol,
          base[2] + vehicle.floorOffset + (rand() - 0.5) * vTol,
        ]);
      } else if (mode === 1) {
        // Horizontal boundary (just inside / just outside horizontalTolerance)
        const angle = rand() * Math.PI * 2;
        const radius = hTol + (rand() - 0.5) * 0.08;
        testPoints.push([
          base[0] + Math.cos(angle) * radius,
          base[1] + Math.sin(angle) * radius,
          base[2] + vehicle.floorOffset + (rand() - 0.5) * vTol * 1.8,
        ]);
      } else if (mode === 2) {
        // Vertical boundary (just inside / just outside verticalTolerance)
        const sign = rand() < 0.5 ? -1 : 1;
        testPoints.push([
          base[0] + (rand() - 0.5) * hTol * 1.5,
          base[1] + (rand() - 0.5) * hTol * 1.5,
          base[2] + vehicle.floorOffset + sign * (vTol + (rand() - 0.5) * 0.08),
        ]);
      } else if (mode === 3) {
        // Near-route off-route (same or neighboring 8m grid cell, outside tolerance)
        const angle = rand() * Math.PI * 2;
        const radius = hTol + 0.2 + rand() * 8;
        testPoints.push([
          base[0] + Math.cos(angle) * radius,
          base[1] + Math.sin(angle) * radius,
          base[2] + vehicle.floorOffset + (rand() - 0.5) * 4,
        ]);
      } else {
        // Far off-route (empty grid cells / outside grid bounds)
        testPoints.push([(rand() - 0.5) * 500, (rand() - 0.5) * 500, rand() * 50]);
      }
    }

    // Explicit edge cases: exact endpoints, far out-of-bounds, and NaN coordinates.
    const startPt = pts[0];
    const endPt = pts[pts.length - 1];
    testPoints.push(
      [startPt[0], startPt[1], startPt[2] + vehicle.floorOffset],
      [endPt[0], endPt[1], endPt[2] + vehicle.floorOffset],
      [startPt[0] + hTol - 1e-4, startPt[1], startPt[2] + vehicle.floorOffset + vTol - 1e-4],
      [startPt[0] + hTol + 1e-4, startPt[1], startPt[2] + vehicle.floorOffset],
      [startPt[0], startPt[1], startPt[2] + vehicle.floorOffset + vTol + 1e-4],
      [9999, -9999, 0],
      [Number.NaN, startPt[1], startPt[2] + vehicle.floorOffset],
      [startPt[0], Number.NaN, startPt[2] + vehicle.floorOffset],
      [startPt[0], startPt[1], Number.NaN],
    );

    let mismatches = 0;
    for (const [x, north, floor] of testPoints) {
      const expectedDist = bruteForceDistanceToRoute(pts, x, north, floor, vehicle.floorOffset);
      const expectedOnRoute = expectedDist.horizontal <= hTol && expectedDist.vertical <= vTol;
      const actualOnRoute = isPositionOnVehicleRoute(vehicle, x, north, floor);
      if (actualOnRoute !== expectedOnRoute) {
        mismatches += 1;
      }

      const actualDist = vehicle.sampler.distanceToRoute(x, north, floor, vehicle.floorOffset);
      if (!Number.isFinite(expectedDist.distance)) {
        assert.equal(actualDist.distance, Infinity);
        assert.equal(actualDist.horizontal, Infinity);
        assert.equal(actualDist.vertical, Infinity);
      } else {
        assert.ok(
          Math.abs(actualDist.distance - expectedDist.distance) <= 1e-12,
          `${id} distance mismatch at (${x}, ${north}, ${floor}): ${actualDist.distance} vs ${expectedDist.distance}`,
        );
        assert.ok(
          Math.abs(actualDist.horizontal - expectedDist.horizontal) <= 1e-12,
          `${id} horizontal mismatch at (${x}, ${north}, ${floor}): ${actualDist.horizontal} vs ${expectedDist.horizontal}`,
        );
        assert.ok(
          Math.abs(actualDist.vertical - expectedDist.vertical) <= 1e-12,
          `${id} vertical mismatch at (${x}, ${north}, ${floor}): ${actualDist.vertical} vs ${expectedDist.vertical}`,
        );
      }
    }
    assert.equal(
      mismatches,
      0,
      `expected 0 isPositionOnVehicleRoute mismatches against brute-force scan on ${id}`,
    );
  }
});

test('route sampler wide-tolerance isWithinRoute fallback and distanceToRoute object isolation', () => {
  const vehicle = getTransitVehicle('trolley-red');
  assert.ok(vehicle, 'expected trolley-red vehicle');
  const { sampler, floorOffset } = vehicle;
  const pt = sampler.getPointAt(0.25);

  // Repeated distanceToRoute calls (spatial-grid hit, full-scan fallback, and NaN) must return isolated objects.
  const first = sampler.distanceToRoute(pt[0], pt[1], pt[2] + floorOffset, floorOffset);
  const firstSnapshot = { ...first };
  const second = sampler.distanceToRoute(
    pt[0] + 100,
    pt[1] - 100,
    pt[2] + floorOffset + 20,
    floorOffset,
  );
  const third = sampler.distanceToRoute(Number.NaN, pt[1], pt[2] + floorOffset, floorOffset);

  assert.notEqual(first, second, 'repeated distanceToRoute calls must return distinct objects');
  assert.notEqual(second, third, 'fallback distanceToRoute calls must return distinct objects');
  assert.deepEqual(
    first,
    firstSnapshot,
    'later distanceToRoute calls must not mutate earlier returned result objects',
  );
  assert.ok(second.distance > 10, 'off-route query should report a large distance');
  assert.deepEqual(third, { distance: Infinity, horizontal: Infinity, vertical: Infinity });

  // Wide-tolerance isWithinRoute calls bypass the spatial grid and scan all segments directly.
  const widePoint = [pt[0] + 15, pt[1] - 10, pt[2] + floorOffset + 5];
  const wideDist = sampler.distanceToRoute(widePoint[0], widePoint[1], widePoint[2], floorOffset);
  assert.equal(
    sampler.isWithinRoute(
      widePoint[0],
      widePoint[1],
      widePoint[2],
      floorOffset,
      wideDist.horizontal + 0.5,
      wideDist.vertical + 0.5,
    ),
    true,
    'wide-tolerance fallback should return true when within horizontal and vertical tolerances',
  );
  assert.equal(
    sampler.isWithinRoute(
      widePoint[0],
      widePoint[1],
      widePoint[2],
      floorOffset,
      Math.max(0, wideDist.horizontal - 0.5),
      wideDist.vertical + 50,
    ),
    false,
    'wide-tolerance fallback should return false when horizontal distance exceeds tolerance',
  );
  assert.equal(
    sampler.isWithinRoute(
      widePoint[0],
      widePoint[1],
      widePoint[2],
      floorOffset,
      wideDist.horizontal + 50,
      Math.max(0, wideDist.vertical - 0.5),
    ),
    false,
    'wide-tolerance fallback should return false when vertical distance exceeds tolerance',
  );
  assert.equal(
    sampler.isWithinRoute(Number.NaN, widePoint[1], widePoint[2], floorOffset, 100, 100),
    false,
    'wide-tolerance fallback must return false for NaN coordinates',
  );
  assert.equal(
    sampler.isWithinRoute(Number.NaN, widePoint[1], widePoint[2], floorOffset, Infinity, Infinity),
    false,
    'wide-tolerance fallback must return false for NaN coordinates even with Infinity tolerances',
  );
});

test('nearestBoardable suppresses countdown ETAs and exposes instant station warp targets when motionPaused is true', () => {
  const scene = new THREE.Scene();
  const sys = createTransitSystem(scene);

  // Advance to a mid-route state (t = 13s) where no trolley is docked at Estación Central and no cable car is at Crown Hub start
  sys.update(CABLE_CYCLE * 0.25, 0.016, null, 0);
  scene.updateMatrixWorld(true);

  const stations = transit.trolley.stations;
  const central = stations.find((s) => s.id === 'central');
  assert.ok(central, 'expected central station');
  assert.equal(
    stations.length,
    worldCounts.trolleyStations,
    `expected ${worldCounts.trolleyStations} trolley stations including Velas, NW, West Mirador, West Hills, South, and Lower City infill stops`,
  );

  // Unpaused at Estación Central still returns a numeric ETA countdown
  const unpausedCentral = sys.nearestBoardable(
    central.platform[0],
    central.platform[1],
    central.platform[2],
    { motionPaused: false },
  );
  assert.equal(unpausedCentral.length, 1);
  assert.equal(unpausedCentral[0].boardable, false);
  assert.ok(unpausedCentral[0].etaSeconds > 0);
  assert.match(unpausedCentral[0].label, /\d+s/);

  // Paused at every trolley station without a docked trolley suppresses countdowns and targets the next station in loop order
  const expectedNext = stations.map((st, idx) => [st, stations[(idx + 1) % stations.length]]);
  for (const [current, next] of expectedNext) {
    const matches = sys.nearestBoardable(
      current.platform[0],
      current.platform[1],
      current.platform[2],
      { motionPaused: true },
    );
    assert.equal(matches.length, 1);
    const match = matches[0];
    if (match.boardable) continue;
    assert.equal(match.paused, true);
    assert.equal(match.etaSeconds, null);
    assert.doesNotMatch(match.label, /\d+s/);
    assert.ok(match.warpTarget, `expected warpTarget at ${current.id}`);
    assert.equal(match.warpTarget.id, next.id);
    assert.deepEqual(
      [match.warpTarget.x, match.warpTarget.north, match.warpTarget.floor],
      next.platform,
    );
    assert.ok(match.warpLabel?.startsWith('Go to '));
  }

  // Paused at Crown Hub when neither cable car is docked returns instant-warp targets for both opposite terminals
  const crownPaused = sys.nearestBoardable(-24, 158, 8.1, { motionPaused: true });
  assert.equal(crownPaused.length, 2);
  const byLine = new Map(crownPaused.map((m) => [m.lineId, m]));
  for (const line of transit.cablecars) {
    const m = byLine.get(line.id);
    assert.ok(m, `expected paused match for ${line.id} at Crown Hub`);
    assert.equal(m.boardable, false);
    assert.equal(m.paused, true);
    assert.equal(m.etaSeconds, null);
    assert.doesNotMatch(m.label, /\d+s/);
    assert.equal(m.warpTarget.id, `${line.id}:end`);
    assert.deepEqual([m.warpTarget.x, m.warpTarget.north, m.warpTarget.floor], line.end.platform);
    assert.ok(m.warpLabel?.startsWith('Go to '));
  }

  // Docked vehicles remain boardable even when motionPaused is true, while the staggered line still offers instant warp
  sys.update(0, 0.016, null, 0);
  scene.updateMatrixWorld(true);
  const crownDockedAtZero = sys.nearestBoardable(-24, 158, 8.1, { motionPaused: true });
  assert.equal(crownDockedAtZero.length, 2);
  const norteAtZero = crownDockedAtZero.find((m) => m.lineId === 'teleferico-norte');
  const esteAtZero = crownDockedAtZero.find((m) => m.lineId === 'teleferico-este');
  assert.equal(norteAtZero?.boardable, true);
  assert.equal(norteAtZero?.etaSeconds, 0);
  assert.ok(norteAtZero?.vehicle);
  assert.equal(esteAtZero?.boardable, false);
  assert.equal(esteAtZero?.paused, true);
  assert.equal(esteAtZero?.warpTarget?.id, 'teleferico-este:end');

  sys.update(CABLE_CYCLE * 0.5, 0.016, null, 0);
  scene.updateMatrixWorld(true);
  const crownDockedAtHalf = sys.nearestBoardable(-24, 158, 8.1, { motionPaused: true });
  assert.equal(crownDockedAtHalf.length, 2);
  const norteAtHalf = crownDockedAtHalf.find((m) => m.lineId === 'teleferico-norte');
  const esteAtHalf = crownDockedAtHalf.find((m) => m.lineId === 'teleferico-este');
  assert.equal(esteAtHalf?.boardable, true);
  assert.equal(esteAtHalf?.etaSeconds, 0);
  assert.ok(esteAtHalf?.vehicle);
  assert.equal(norteAtHalf?.boardable, false);
  assert.equal(norteAtHalf?.paused, true);
  assert.equal(norteAtHalf?.warpTarget?.id, 'teleferico-norte:end');
});

test('route sampler getPointAtInto and getTangentAtInto match allocating helpers across closed and open curves', () => {
  const vehicles = [
    getTransitVehicle('trolley-red'),
    getTransitVehicle(`${transit.cablecars[0].id}-0`),
  ];
  const scratchPt = [0, 0, 0];
  const scratchTan = [0, 0, 0];

  for (const vehicle of vehicles) {
    assert.ok(vehicle?.sampler, 'expected transit vehicle sampler');
    const { sampler } = vehicle;
    for (const u of [0, 0.00005, 0.25, 0.5, 0.75, 0.99995, 1]) {
      const freshPt = sampler.getPointAt(u);
      const freshPt2 = sampler.getPointAt(u);
      assert.notEqual(freshPt, freshPt2, 'getPointAt must return a fresh array');

      const outPt = sampler.getPointAtInto(u, scratchPt);
      assert.equal(outPt, scratchPt, 'getPointAtInto must return the caller scratch array');
      assert.deepEqual(outPt, freshPt, `getPointAtInto(${u}) must match getPointAt(${u})`);

      const freshTan = sampler.getTangentAt(u);
      const freshTan2 = sampler.getTangentAt(u);
      assert.notEqual(freshTan, freshTan2, 'getTangentAt must return a fresh array');

      const outTan = sampler.getTangentAtInto(u, scratchTan);
      assert.equal(outTan, scratchTan, 'getTangentAtInto must return the caller scratch array');
      assert.deepEqual(outTan, freshTan, `getTangentAtInto(${u}) must match getTangentAt(${u})`);
    }
  }
});

test('createTransitSystem dirty-gates instanceMatrix uploads during reduced motion, modal pause, and station dwell', () => {
  const scene = new THREE.Scene();
  const sys = createTransitSystem(scene);

  const instancedMeshes = [];
  scene.traverse((obj) => {
    if (obj.isInstancedMesh) instancedMeshes.push(obj);
  });
  assert.equal(instancedMeshes.length, 17);
  const trolleyMeshes = instancedMeshes.filter((im) => im.count === 3);
  const gondolaMeshes = instancedMeshes.filter((im) => im.count !== 3);

  // Initial warmup frame uploads all 17 instanced meshes once
  sys.update(0, 0, null, 0, true);
  const afterWarmupVersions = instancedMeshes.map((im) => im.instanceMatrix.version);
  assert.ok(
    afterWarmupVersions.every((v) => v > 0),
    'initial frame must upload all 17 transit InstancedMeshes',
  );

  // 1. Steady reduced-motion ticks (dt = 0, constant time & swayTime): 0 uploads
  for (let i = 0; i < 30; i++) {
    sys.update(0, 0, null, 0, true);
  }
  assert.deepEqual(
    instancedMeshes.map((im) => im.instanceMatrix.version),
    afterWarmupVersions,
    'steady reduced-motion ticks must not increment instanceMatrix.version',
  );

  // 2. Modal-open ticks (syncInstances = false): logical pose and chimes advance, 0 GPU uploads
  const beforeModalVersions = instancedMeshes.map((im) => im.instanceMatrix.version);
  const crownMatches = sys.nearestBoardable(-24, 158, 8.1);
  const dockedCable = crownMatches.find((m) => m.kind === 'cablecar' && m.boardable);
  assert.ok(dockedCable, 'expected docked cable car at t = 0');
  const riderPoseBefore = sys.getRiderPose({ kind: 'cablecar', vehicle: dockedCable.vehicle });

  let simTime = 0;
  let chimeCount = 0;
  for (let i = 0; i < 60; i++) {
    simTime += 0.25;
    sys.update(
      simTime,
      0.25,
      () => {
        chimeCount += 1;
      },
      simTime,
      false,
    );
  }
  assert.deepEqual(
    instancedMeshes.map((im) => im.instanceMatrix.version),
    beforeModalVersions,
    'modal-open ticks (syncInstances=false) must not increment instanceMatrix.version',
  );
  const riderPoseDuringModal = sys.getRiderPose({ kind: 'cablecar', vehicle: dockedCable.vehicle });
  assert.ok(
    Math.hypot(
      riderPoseDuringModal.x - riderPoseBefore.x,
      riderPoseDuringModal.north - riderPoseBefore.north,
    ) > 1.0,
    'rider pose must continue advancing during modal-open ticks',
  );
  assert.ok(chimeCount > 0, 'station chimes must still fire during modal-open ticks');

  // Closing the modal (syncInstances = true, even with dt = 0) immediately flushes all pending matrices
  sys.update(simTime, 0, null, simTime, true);
  const afterFlushVersions = instancedMeshes.map((im) => im.instanceMatrix.version);
  for (let i = 0; i < instancedMeshes.length; i++) {
    assert.equal(
      afterFlushVersions[i],
      beforeModalVersions[i] + 1,
      `closing modal must flush pending matrix changes for instanced mesh ${i}`,
    );
  }
  const flushedMat = new THREE.Matrix4();
  gondolaMeshes[0].getMatrixAt(dockedCable.vehicle.sharedIndex, flushedMat);
  assert.deepEqual(
    Array.from(flushedMat.elements),
    Array.from(dockedCable.vehicle.mesh.matrix.elements, (v) => Math.fround(v)),
    'flushed instanceMatrix must match vehicle latest mesh.matrix',
  );

  // 3. Docked-trolley ticks skip spline sampling for docked trolleys
  let dockedTrolley = null;
  for (let step = 0; step < 600 && !dockedTrolley; step++) {
    simTime += 0.1;
    sys.update(simTime, 0.1, null, simTime, true);
    for (const st of transit.trolley.stations) {
      const m = sys
        .nearestBoardable(st.platform[0], st.platform[1], st.platform[2])
        .find((x) => x.kind === 'trolley' && x.boardable);
      if (m && m.vehicle.dwell > 1.0) {
        dockedTrolley = m.vehicle;
        break;
      }
    }
  }
  assert.ok(dockedTrolley, 'expected a trolley to enter station dwell');

  // Wrap the shared trolley sampler to count getPointAtInto calls during dwell
  const origGetPointAtInto = dockedTrolley.sampler.getPointAtInto;
  let pointCalls = 0;
  dockedTrolley.sampler.getPointAtInto = (...args) => {
    pointCalls += 1;
    return origGetPointAtInto(...args);
  };
  try {
    // One active step while 1 trolley is docked and 2 are moving -> only 2 spline point calls
    simTime += 1 / 60;
    sys.update(simTime, 1 / 60, null, simTime, true);
    assert.equal(
      pointCalls,
      2,
      'docked trolley must skip spline sampling during station dwell (only 2 moving trolleys sampled)',
    );
  } finally {
    dockedTrolley.sampler.getPointAtInto = origGetPointAtInto;
  }

  // Steady dt=0 tick while docked does not upload trolley meshes
  const trolleyVersionsBefore = trolleyMeshes.map((im) => im.instanceMatrix.version);
  sys.update(simTime, 0, null, simTime, true);
  assert.deepEqual(
    trolleyMeshes.map((im) => im.instanceMatrix.version),
    trolleyVersionsBefore,
    'steady trolley tick must not increment trolley instanceMatrix.version',
  );
});

test('trolley wraparound across t = 0.0 moves smoothly (<= 0.65 m per 0.05 s step) and docks at Estación Central only at st.t = 0.0197', () => {
  const scene = new THREE.Scene();
  const sys = createTransitSystem(scene);
  const central = transit.trolley.stations.find((s) => s.id === 'central');
  assert.ok(central, 'expected central station');

  // Obtain trolley-red reference once it docks at central for the first time, then simulate a full lap through t = 0.0
  let trolleyRed = null;
  let simTime = 0;
  const dt = 0.05;
  for (let i = 0; i < 200 && !trolleyRed; i++) {
    simTime += dt;
    sys.update(simTime, dt, (tr, st) => {
      if (tr.id === 'trolley-red' && st.id === 'central') {
        trolleyRed = tr;
      }
    });
  }
  assert.ok(trolleyRed, 'expected trolley-red to dock at central on initial run');

  // Step through the rest of the loop until trolley-red wraps past t = 0.0 and docks at central again
  const prevPos = trolleyRed.pos.clone();
  let prevT = trolleyRed.t;
  let crossedZero = false;
  let maxStepAcrossZero = 0;
  let dockedAtCentralAfterWrap = false;

  for (let step = 0; step < 4000 && !dockedAtCentralAfterWrap; step++) {
    simTime += dt;
    let chimedAtCentral = false;
    sys.update(simTime, dt, (tr, st) => {
      if (tr.id === 'trolley-red' && st.id === 'central') {
        chimedAtCentral = true;
      }
    });

    const stepDist = trolleyRed.pos.distanceTo(prevPos);
    assert.ok(
      stepDist <= 0.65,
      `trolley-red moved ${stepDist.toFixed(3)} m in one 0.05 s step (t: ${prevT.toFixed(5)} -> ${trolleyRed.t.toFixed(5)}), exceeding 0.65 m`,
    );

    if (prevT > 0.99 && trolleyRed.t < 0.01) {
      crossedZero = true;
      assert.equal(
        trolleyRed.stoppedAt,
        null,
        'trolley-red must not prematurely dock at central when crossing t = 0.0',
      );
      assert.equal(
        chimedAtCentral,
        false,
        'central chime must not fire when crossing t = 0.0 before reaching st.t = 0.0197',
      );
    }
    if (crossedZero) {
      if (stepDist > maxStepAcrossZero) maxStepAcrossZero = stepDist;
      if (chimedAtCentral) {
        assert.equal(trolleyRed.t, central.t, 'trolley-red must dock at exact central.t');
        dockedAtCentralAfterWrap = true;
      }
    }

    prevPos.copy(trolleyRed.pos);
    prevT = trolleyRed.t;
  }

  assert.equal(crossedZero, true, 'expected trolley-red to wrap smoothly across t = 0.0');
  assert.equal(
    dockedAtCentralAfterWrap,
    true,
    'expected trolley-red to dock at Estación Central after wrapping past t = 0.0',
  );
  assert.ok(
    maxStepAcrossZero <= 0.65,
    `max single-frame displacement after wraparound was ${maxStepAcrossZero.toFixed(3)} m`,
  );
});

test('large frame delta crossing multiple trolley stations docks at the earliest crossed station by smallest deltaToStation', () => {
  const scene = new THREE.Scene();
  const sys = createTransitSystem(scene);
  const chimes = [];

  // Advance by a huge dt (60s => 720m => ~0.547 of the loop) from initial offsets (0.0, 0.333, 0.667)
  // trolley-red starts at t=0.0 -> crosses central (0.0197), east (0.1675), north (0.3202), northwest (0.512) -> must pick central
  // trolley-pink starts at t=0.333 -> crosses northwest (0.512), west (0.7044), south (0.869) -> must pick northwest
  // trolley-gold starts at t=0.667 -> crosses west (0.7044), south (0.869), central (0.0197), east (0.1675) -> must pick west
  sys.update(60, 60, (tr, st) => {
    chimes.push([tr.id, st.id]);
  });

  const byVehicle = Object.fromEntries(chimes);
  assert.equal(byVehicle['trolley-red'], 'central');
  assert.equal(byVehicle['trolley-pink'], 'velas');
  assert.equal(byVehicle['trolley-gold'], 'west');
});

test('all ten trolley stations support standability, platform matching, boarding, disembarking, ETA, and infill stair walking', () => {
  const stations = transit.trolley.stations;
  assert.equal(
    stations.length,
    worldCounts.trolleyStations,
    `expected ${worldCounts.trolleyStations} trolley stations`,
  );
  const trolleyMeta = getTransitVehicle('trolley-red');
  assert.ok(trolleyMeta, 'expected trolley-red metadata');
  assert.equal(
    trolleyMeta.platforms.length,
    worldCounts.trolleyStations,
    `server vehicle metadata must sync all ${worldCounts.trolleyStations} stations`,
  );

  // Verify max nonstop leg length is strictly below 205 m
  const loopLen = trolleyMeta.sampler.length;
  let maxLeg = 0;
  for (let i = 0; i < stations.length; i++) {
    const a = stations[i];
    const b = stations[(i + 1) % stations.length];
    const dt = (((b.t - a.t) % 1) + 1) % 1;
    const leg = dt * loopLen;
    if (leg > maxLeg) maxLeg = leg;
  }
  assert.ok(maxLeg < 205, `expected max nonstop leg < 205 m, got ${maxLeg.toFixed(1)} m`);

  // Verify canStand and findVehiclePlatform tolerances for every station
  for (const st of stations) {
    assert.equal(
      canStand(st.platform[0], st.platform[1], st.platform[2]),
      true,
      `platform for ${st.id} must pass canStand`,
    );
    const platMatch = findVehiclePlatform(
      'trolley-red',
      st.platform[0],
      st.platform[1],
      st.platform[2],
    );
    assert.equal(platMatch?.id, `trolley:${st.id}`, `findVehiclePlatform must match ${st.id}`);
    const trackMatch = findVehiclePlatform('trolley-red', st.track[0], st.track[1], st.track[2]);
    assert.equal(
      trackMatch?.id,
      `trolley:${st.id}`,
      `findVehiclePlatform from track must match ${st.id}`,
    );
  }

  // Simulate full lap and confirm boarding, disembarking, and waiting ETA at all 6 stations
  const scene = new THREE.Scene();
  const sys = createTransitSystem(scene);
  const boardedIds = new Set();
  const waitedIds = new Set();
  const disembarkedIds = new Set();

  let simTime = 0;
  for (
    let step = 0;
    step < 1400 &&
    (boardedIds.size < worldCounts.trolleyStations || waitedIds.size < worldCounts.trolleyStations);
    step++
  ) {
    simTime += 0.25;
    sys.update(simTime, 0.25);
    scene.updateMatrixWorld(true);
    for (const st of stations) {
      const m = sys
        .nearestBoardable(st.platform[0], st.platform[1], st.platform[2])
        .find((x) => x.kind === 'trolley');
      assert.ok(m, `expected trolley prompt at ${st.id}`);
      if (m.boardable) {
        boardedIds.add(st.id);
        const dest = sys.getDisembarkPlatform({ kind: 'trolley', vehicle: m.vehicle });
        assert.ok(dest, `expected disembark platform at ${st.id}`);
        assert.equal(dest.id, st.id);
        disembarkedIds.add(st.id);
      } else {
        assert.ok(
          Number.isFinite(m.etaSeconds) && m.etaSeconds > 0,
          `expected positive waiting ETA at ${st.id}`,
        );
        waitedIds.add(st.id);
      }
    }
  }

  assert.equal(
    boardedIds.size,
    worldCounts.trolleyStations,
    `expected boarding at all ${worldCounts.trolleyStations} trolley stations`,
  );
  assert.equal(
    disembarkedIds.size,
    worldCounts.trolleyStations,
    `expected disembarking at all ${worldCounts.trolleyStations} trolley stations`,
  );
  assert.equal(
    waitedIds.size,
    worldCounts.trolleyStations,
    `expected waiting ETAs at all ${worldCounts.trolleyStations} trolley stations`,
  );

  // Verify continuous walking down both infill stair towers from platform to street level
  const walkTo = (start, waypoints) => {
    let [x, n, f] = start;
    for (const [tx, tn] of waypoints) {
      for (let step = 0; step < 500; step++) {
        const dx = tx - x;
        const dn = tn - n;
        const dist = Math.hypot(dx, dn);
        if (dist < 0.12) break;
        const stride = Math.min(0.25, dist);
        const nx = x + (dx / dist) * stride;
        const nn = n + (dn / dist) * stride;
        const nf = moveFloor(x, n, nx, nn, f);
        assert.ok(
          Number.isFinite(nf),
          `stair walk blocked at (${x.toFixed(2)}, ${n.toFixed(2)}, f=${f.toFixed(2)})`,
        );
        x = nx;
        n = nn;
        f = nf;
      }
    }
    return { x, north: n, floor: f, region: regionAt(x, n, f) };
  };

  const nwBottom = walkTo(
    [-120.5, 350, 25.16],
    [
      [-118.9, 349.55],
      [-110.9, 349.55],
      [-110.9, 346.85],
      [-118.9, 346.85],
      [-118.9, 349.55],
      [-110.9, 349.55],
      [-110.9, 346.85],
      [-118.9, 346.85],
      [-118.9, 349.55],
      [-105.0, 349.55],
    ],
  );
  assert.ok(Math.abs(nwBottom.floor - 11.7) < 0.05);
  assert.equal(nwBottom.region?.[0], 'Barrio de los Artistas');

  const southBottom = walkTo(
    [0, 18, 19.2],
    [
      [5.0, 18.4],
      [7.85, 18.4],
      [7.85, 27.0],
      [5.35, 27.0],
      [5.35, 18.4],
      [7.85, 18.4],
      [7.85, 27.0],
      [5.35, 27.0],
      [5.35, 18.4],
      [7.85, 18.4],
      [7.85, 27.0],
      [5.35, 27.0],
      [5.35, 18.4],
      [7.85, 18.4],
      [7.85, 27.0],
      [0.0, 27.0],
      [0.0, 42.0],
    ],
  );
  assert.ok(Math.abs(southBottom.floor - 0) < 0.05);
  assert.equal(southBottom.region?.[0], 'Arrival Gate');

  const velasBottom = walkTo(
    [-2.0, 391.5, 23.8],
    [
      [-2.0, 387.4],
      [-2.0, 372.2],
      [-2.0, 357.0],
      [-2.0, 341.0],
      [-8.0, 341.0],
    ],
  );
  assert.ok(Math.abs(velasBottom.floor - 11.7) < 0.05);
  assert.equal(velasBottom.region?.[0], 'Gran Panteón de las Velas');

  const westHillsBottom = walkTo(
    [-148.5, 61.0, 10.8],
    [
      [-154.5, 61.0],
      [-154.5, 65.2],
      [-153.7, 79.8],
      [-156.3, 79.8],
      [-156.3, 65.2],
      [-153.7, 65.2],
      [-153.7, 79.8],
      [-156.3, 79.8],
      [-156.3, 65.2],
      [-153.7, 65.2],
      [-153.7, 80.5],
      [-155.0, 83.0],
    ],
  );
  assert.ok(Math.abs(westHillsBottom.floor - -3.6) < 0.05);
  assert.equal(westHillsBottom.region?.[0], 'Plaza Abuelita');
});

test('riding a trolley or cable car into an undiscovered station discovers it and keeps disembark prompt intact', async () => {
  const { readFileSync } = await import('node:fs');
  const vm = await import('node:vm');
  const { spots } = await import('../shared/navigation.js');
  const { resolveSpotDiscoveryFeedback } = await import('../src/spot-feedback.js');

  const hudSrc = readFileSync(new URL('../src/hud-session.js', import.meta.url), 'utf8');
  const fnMatch = hudSrc.match(/function checkInteractions\(\)\s*\{[\s\S]*?\n {2}\}/);
  assert.ok(fnMatch, 'expected checkInteractions() in src/hud-session.js');
  const idxSection4 = fnMatch[0].indexOf('// 4. Collect all in-range interaction candidates');
  assert.ok(idxSection4 > 0, 'expected section 4 marker in checkInteractions');
  const trimmedFn = `${fnMatch[0].slice(0, idxSection4)}\n  }`;

  const crownSpot = spots.find((s) => s.id === 'station-crown-hub');
  const miradorEsteSpot = spots.find((s) => s.id === 'station-mirador-este');
  assert.ok(crownSpot && miradorEsteSpot);

  const discoveredSpots = new Set();
  const toasts = [];
  const prompts = [];
  const celebrations = [];
  let persistCalls = 0;
  let syncCalls = 0;
  let nowMs = 1000;
  let currentPose = {
    x: crownSpot.x,
    north: crownSpot.north,
    floor: crownSpot.floor + 2.0,
    nearStation: {
      id: 'teleferico-norte:start',
      name: 'Crown Hub',
      platform: [crownSpot.x, crownSpot.north, crownSpot.floor],
    },
    nextStation: {
      id: 'teleferico-norte:end',
      name: 'Mirador de las Estrellas',
    },
  };

  const sandbox = {
    self: { x: crownSpot.x, north: crownSpot.north, floor: crownSpot.floor + 2.0 },
    riding: { kind: 'cablecar', vehicle: {}, stopRequested: false },
    motion: { paused: false },
    sitting: false,
    photoMode: false,
    place: 'Crown Hub',
    events: [],
    spots,
    alebrijes: [],
    triggeredEvents: new Set(),
    eventCooldowns: new Map(),
    discoveredSpots,
    spottedAlebrijes: new Set(),
    lastAlebrijeSpotCheckAt: -Infinity,
    manualSelectionOrigin: null,
    manualSelectionId: null,
    actionCandidates: [],
    performance: { now: () => nowMs },
    regionAt,
    isEnclosedLocation,
    setTransitEta: () => {},
    localizeStation: (st) => st?.name ?? '',
    localizeSpot: (s) => ({ name: s.name, subtitle: s.subtitle ?? '' }),
    resolveSpotDiscoveryFeedback,
    playFeedbackAudio: () => {},
    ensureSpotFeedback: () =>
      Object.defineProperty({}, 'then', {
        value: (cb) => cb({ resolveSpotDiscoveryFeedback, playFeedbackAudio: () => {} }),
      }),
    persistJournalProgress: () => {
      persistCalls += 1;
    },
    districtMap: {
      syncProgress: () => {
        syncCalls += 1;
      },
    },
    world: {
      yaw: 0,
      pitch: 0,
      celebrate: (...args) => celebrations.push(args),
      setMood: () => {},
      transit: { getRiderPose: () => currentPose },
      alebrijes: { querySighting: () => null },
    },
    cocoAudio: {},
    showToast: (title, detail) => toasts.push({ title, detail }),
    announcer: { announcePolite: () => {} },
    setPrompt: (action) => prompts.push(action),
    resolveSelectedAction: (candidates) => ({
      candidates,
      active: candidates[0] ?? null,
      index: 0,
    }),
    t: (k) => k,
    Math,
    Number,
    Set,
    Map,
    Infinity,
  };

  const checkInteractions = vm.runInNewContext(`(${trimmedFn})`, sandbox);

  // 1. Cable car entering Crown Hub radius discovers station-crown-hub while keeping disembark prompt
  checkInteractions();
  assert.equal(discoveredSpots.has('station-crown-hub'), true);
  assert.equal(persistCalls, 1);
  assert.equal(syncCalls, 1);
  assert.equal(celebrations.length, 1);
  assert.equal(toasts.length, 1);
  assert.ok(toasts[0].title.includes(crownSpot.name));
  assert.equal(prompts.at(-1)?.type, 'disembark');

  // 2. Trolley docking at Estación Mirador Este (balcony slightly outside 6.5m platform radius) discovers it via nearStation
  nowMs += 500;
  sandbox.self = {
    x: miradorEsteSpot.x + 7.2,
    north: miradorEsteSpot.north,
    floor: miradorEsteSpot.floor + 0.85,
  };
  sandbox.riding = { kind: 'trolley', vehicle: {}, stopRequested: false };
  sandbox.motion.paused = true;
  currentPose = {
    x: sandbox.self.x,
    north: sandbox.self.north,
    floor: sandbox.self.floor,
    nearStation: {
      id: 'trolley:east',
      name: 'Estación Mirador Este',
      platform: [miradorEsteSpot.x, miradorEsteSpot.north, miradorEsteSpot.floor],
    },
    nextStation: { id: 'trolley:north', name: 'Estación Panteón Norte' },
  };

  checkInteractions();
  assert.equal(discoveredSpots.has('station-mirador-este'), true);
  assert.equal(persistCalls, 2);
  assert.equal(syncCalls, 2);
  assert.equal(toasts.length, 2);
  assert.ok(toasts[1].title.includes(miradorEsteSpot.name));
  assert.equal(prompts.at(-1)?.type, 'disembark');

  // 3. Trolley docking at Estación Acantilado Noroeste discovers infill station via nearStation
  const nwSpot = spots.find((s) => s.id === 'station-acantilado-noroeste');
  const southSpot = spots.find((s) => s.id === 'station-puerta-sur');
  assert.ok(nwSpot && southSpot);

  nowMs += 500;
  sandbox.self = {
    x: nwSpot.x - 2.89,
    north: nwSpot.north + 6.28,
    floor: nwSpot.floor + 0.85,
  };
  currentPose = {
    x: sandbox.self.x,
    north: sandbox.self.north,
    floor: sandbox.self.floor,
    nearStation: {
      id: 'trolley:northwest',
      name: 'Estación Acantilado Noroeste',
      platform: [nwSpot.x, nwSpot.north, nwSpot.floor],
    },
    nextStation: { id: 'trolley:west', name: 'Estación Mercado Oeste' },
  };
  checkInteractions();
  assert.equal(discoveredSpots.has('station-acantilado-noroeste'), true);
  assert.equal(persistCalls, 3);
  assert.equal(syncCalls, 3);
  assert.equal(toasts.length, 3);
  assert.ok(toasts[2].title.includes(nwSpot.name));

  // 4. Walking onto Estación Puerta Sur deck on foot discovers infill station via spot radius
  nowMs += 500;
  sandbox.riding = null;
  sandbox.motion.paused = false;
  sandbox.self = {
    x: southSpot.x + 1.0,
    north: southSpot.north,
    floor: southSpot.floor,
  };
  checkInteractions();
  assert.equal(discoveredSpots.has('station-puerta-sur'), true);
  assert.equal(persistCalls, 4);
  assert.equal(syncCalls, 4);
  assert.equal(toasts.length, 4);
  assert.ok(toasts[3].title.includes(southSpot.name));
});

test('cable car terminal hold entry fires onCableCarArrival once per arrival at start/end platforms and stays quiet at dt === 0', () => {
  const scene = new THREE.Scene();
  const sys = createTransitSystem(scene);
  const arrivals = [];
  const onCableCarArrival = (cc, terminal) => {
    arrivals.push({
      id: cc.id,
      terminalId: terminal.id,
      platform: terminal.platform,
      isStart: terminal === cc.start,
      isEnd: terminal === cc.end,
    });
  };

  // Initial ticks (including dt === 0) must not emit spurious startup arrivals
  sys.update(0, 0, null, 0, true, onCableCarArrival);
  sys.update(0, 0, null, 0, true, onCableCarArrival);
  assert.equal(arrivals.length, 0, 'expected 0 arrivals on initial/frozen ticks');

  // Step through one full round trip (2 * CABLE_CYCLE)
  const dt = 0.5;
  const totalSteps = Math.ceil((2 * CABLE_CYCLE) / dt);
  for (let step = 1; step <= totalSteps; step++) {
    const simTime = step * dt;
    sys.update(simTime, dt, null, simTime, true, onCableCarArrival);
  }

  // Each of the 4 cable cars (2 lines x 2 cars) visits both start and end once per full cycle = 8 arrivals
  assert.equal(
    arrivals.length,
    8,
    `expected 8 terminal hold arrivals across one full cycle, got ${arrivals.length}`,
  );
  assert.ok(
    arrivals.some((a) => a.isStart),
    'expected start terminal arrivals',
  );
  assert.ok(
    arrivals.some((a) => a.isEnd),
    'expected end terminal arrivals',
  );
  for (const arrival of arrivals) {
    assert.ok(
      Array.isArray(arrival.platform) && arrival.platform.length === 3,
      `expected [x, north, floor] platform coordinates on ${arrival.id}`,
    );
  }
});

test('cable cars stay in 1.0-cycle opposition with 52s symmetric headways, <=32.2s ETA, and >25m Crown Hub separation', () => {
  const scene = new THREE.Scene();
  const sys = createTransitSystem(scene);
  const norteLine = transit.cablecars.find((l) => l.id === 'teleferico-norte');
  const esteLine = transit.cablecars.find((l) => l.id === 'teleferico-este');
  assert.ok(norteLine && esteLine, 'expected both teleferico-norte and teleferico-este');

  // At t = 0: teleferico-norte-0 is docked at Crown Hub start, teleferico-norte-1 is docked at end
  sys.update(0, 0, null, 0);
  const norte0 = sys
    .nearestBoardable(...norteLine.start.platform)
    .find((m) => m.lineId === 'teleferico-norte' && m.boardable)?.vehicle;
  const norte1 = sys
    .nearestBoardable(...norteLine.end.platform)
    .find((m) => m.lineId === 'teleferico-norte' && m.boardable)?.vehicle;
  assert.equal(norte0?.id, 'teleferico-norte-0');
  assert.equal(norte1?.id, 'teleferico-norte-1');

  // At t = 26s: teleferico-este docks at Crown Hub start & end while teleferico-norte passes at u = 0.5
  sys.update(CABLE_CYCLE * 0.5, 0, null, CABLE_CYCLE * 0.5);
  const esteCrown = sys
    .nearestBoardable(...esteLine.start.platform)
    .find((m) => m.lineId === 'teleferico-este' && m.boardable)?.vehicle;
  const esteEnd = sys
    .nearestBoardable(...esteLine.end.platform)
    .find((m) => m.lineId === 'teleferico-este' && m.boardable)?.vehicle;
  assert.ok(esteCrown && esteEnd, 'expected both teleferico-este cabins docked at t = 26s');
  assert.ok(Math.abs(norte0.u - 0.5) < 1e-9, `expected norte-0 at u=0.5 at t=26s, got ${norte0.u}`);
  assert.ok(Math.abs(norte1.u - 0.5) < 1e-9, `expected norte-1 at u=0.5 at t=26s, got ${norte1.u}`);

  const este0 = esteCrown.id.endsWith('-0') ? esteCrown : esteEnd;
  const este1 = este0 === esteCrown ? esteEnd : esteCrown;

  // Re-check t = 0: both teleferico-este cabins pass at u = 0.5000 while teleferico-norte-0 is docked at Crown Hub
  sys.update(0, 0, null, 0);
  assert.equal(norte0.u, 0);
  assert.equal(norte1.u, 1);
  assert.ok(Math.abs(este0.u - 0.5) < 1e-9, `expected este-0 at u=0.5 at t=0, got ${este0.u}`);
  assert.ok(Math.abs(este1.u - 0.5) < 1e-9, `expected este-1 at u=0.5 at t=0, got ${este1.u}`);

  // All 4 cabins keep distinct sway phases so gondolas never sway in lockstep
  const phases = new Set([norte0, norte1, este0, este1].map((cc) => Number(cc.phase.toFixed(6))));
  assert.equal(phases.size, 4, 'expected 4 distinct gondola sway phases');

  // Sample a full 104s (2 * CABLE_CYCLE) round trip at 0.1s steps
  const norteCars = [norte0, norte1];
  const esteCars = [este0, este1];
  let minCrossLineDist = Infinity;
  let maxEta = 0;

  const arrivalTimes = {
    'teleferico-norte:start': [],
    'teleferico-norte:end': [],
    'teleferico-este:start': [],
    'teleferico-este:end': [],
  };
  const arrivalSys = createTransitSystem(new THREE.Scene());
  const onArrival = (cc, terminal) => {
    const endKey = terminal === cc.start ? 'start' : 'end';
    arrivalTimes[`${cc.lineId}:${endKey}`].push(currentTime);
  };
  let currentTime = 0;
  arrivalSys.update(0, 0, null, 0, true, onArrival);

  const stepDt = 0.1;
  const steps = Math.round((2 * CABLE_CYCLE) / stepDt);
  for (let i = 0; i <= steps; i++) {
    const tSec = Number((i * stepDt).toFixed(4));
    sys.update(tSec, stepDt, null, tSec);

    if (i > 0) {
      currentTime = tSec;
      arrivalSys.update(tSec, stepDt, null, tSec, true, onArrival);
    }

    // Exact 1.0-cycle opposition on each line
    for (const [c0, c1] of [norteCars, esteCars]) {
      const cycleDiff = (((c1.cycle - c0.cycle) % 2) + 2) % 2;
      assert.ok(
        Math.abs(cycleDiff - 1.0) < 1e-9,
        `expected 1.0-cycle opposition on ${c0.lineId} at t=${tSec}, got ${cycleDiff}`,
      );
      // Midpoint passing: whenever cabins meet (|u0 - u1| < 1e-6), both are at u = 0.5000
      if (Math.abs(c0.u - c1.u) < 1e-6) {
        assert.ok(
          Math.abs(c0.u - 0.5) < 1e-6,
          `expected ${c0.lineId} midpoint passing at u=0.5 at t=${tSec}, got ${c0.u}`,
        );
      }
    }

    // ETA never exceeds 32.2s for either line at either terminal
    for (const lineCars of [norteCars, esteCars]) {
      for (const endKey of ['start', 'end']) {
        const eta = computeCableCarEta(lineCars, endKey);
        if (eta > maxEta) maxEta = eta;
        assert.ok(
          eta <= 32.2,
          `expected ETA <= 32.2s for ${lineCars[0].lineId}:${endKey} at t=${tSec}, got ${eta}`,
        );
      }
    }

    // Minimum 3D distance between any teleferico-norte and any teleferico-este gondola stays > 25m
    for (const nCar of norteCars) {
      for (const eCar of esteCars) {
        const dist = nCar.pos.distanceTo(eCar.pos);
        if (dist < minCrossLineDist) minCrossLineDist = dist;
      }
    }
  }

  assert.ok(
    minCrossLineDist > 25,
    `expected minimum 3D inter-line gondola separation > 25m, got ${minCrossLineDist.toFixed(2)}m`,
  );
  assert.ok(maxEta <= 32.2, `expected max ETA <= 32.2s, got ${maxEta.toFixed(2)}s`);

  // Verify symmetric 52.00s headways at start and end terminals on both lines
  for (const [key, times] of Object.entries(arrivalTimes)) {
    assert.equal(times.length, 2, `expected 2 arrivals at ${key} per 104s cycle, got ${times}`);
    const headway = times[1] - times[0];
    assert.ok(
      Math.abs(headway - CABLE_CYCLE) <= stepDt + 1e-6,
      `expected ${CABLE_CYCLE}s headway at ${key}, got ${headway.toFixed(2)}s (${times.join(', ')})`,
    );
  }
});

test('West Mirador and Lower City infill stops provide < 60 m default-budget A* walking routes to nearby landmarks', () => {
  const pathfinder = createLocalPathfinder({ floorAt, canStand, moveFloor });
  const platforms = allTransitPlatforms();
  assert.equal(
    platforms.length,
    worldCounts.transitPlatforms,
    `expected ${worldCounts.transitPlatforms} transit platforms`,
  );

  // Verify cafe-velas and candlelit-shrine sit within 70 m (3D) of trolley:velas
  const velasPlatform = platforms.find((p) => p.id === 'trolley:velas');
  assert.ok(velasPlatform, 'expected trolley:velas platform');
  for (const spotId of ['cafe-velas', 'candlelit-shrine']) {
    const spot = spots.find((s) => s.id === spotId);
    assert.ok(spot, `expected spot ${spotId}`);
    const dist3d = Math.hypot(
      spot.x - velasPlatform.x,
      spot.north - velasPlatform.north,
      spot.floor - velasPlatform.floor,
    );
    assert.ok(
      dist3d < 70,
      `expected ${spotId} within 70 m (3D) of trolley:velas, got ${dist3d.toFixed(1)} m`,
    );
  }

  const cases = [
    ['cafe-mirador-west', 'trolley:west-mirador'],
    ['plaza-mirador-w', 'trolley:west-mirador'],
    ['supermarket-grand', 'trolley:lower-city'],
    ['meeting-consejo', 'trolley:lower-city'],
  ];

  for (const [spotId, expectedPlatformId] of cases) {
    const spot = spots.find((s) => s.id === spotId);
    assert.ok(spot, `expected spot ${spotId}`);
    const nearest = nearestTransitPlatform(spot.x, spot.north, spot.floor, platforms);
    assert.equal(
      nearest?.id,
      expectedPlatformId,
      `expected ${spotId} nearest transit to be ${expectedPlatformId}, got ${nearest?.id}`,
    );

    const path = pathfinder.findPath(
      { x: nearest.x, north: nearest.north, floor: nearest.floor },
      { x: spot.x, north: spot.north, floor: spot.floor },
    );
    assert.ok(
      Array.isArray(path) && path.length >= 2,
      `expected default-budget A* path from ${nearest.id} to ${spotId}`,
    );

    let walkDist = 0;
    for (let i = 1; i < path.length; i += 1) {
      walkDist += Math.hypot(path[i].x - path[i - 1].x, path[i].north - path[i - 1].north);
    }
    assert.ok(
      walkDist < 60,
      `expected walking distance from ${nearest.id} to ${spotId} < 60 m, got ${walkDist.toFixed(1)} m`,
    );
  }
});

test('opposing cable car gondolas maintain >= 1.0 m horizontal clearance across full cycle and match server route validation', () => {
  // Deterministic lateral offset endpoints & midpoint peak
  assert.equal(getCablePassingOffset(0, 0), 0);
  assert.equal(getCablePassingOffset(1, 0), 0);
  assert.equal(getCablePassingOffset(0, 1), 0);
  assert.equal(getCablePassingOffset(1, 1), 0);
  assert.ok(Math.abs(getCablePassingOffset(0.5, 0) - CABLE_PASSING_OFFSET) < 1e-12);
  assert.ok(Math.abs(getCablePassingOffset(0.5, 1) + CABLE_PASSING_OFFSET) < 1e-12);

  const scene = new THREE.Scene();
  const sys = createTransitSystem(scene);
  const lines = transit.cablecars ?? [];
  assert.equal(lines.length, 2, 'expected both teleferico-norte and teleferico-este');

  // Collect all 4 gondola vehicles via docked boardable lookups
  const byLine = new Map();
  for (const line of lines) {
    byLine.set(line.id, []);
  }
  for (const probeTime of [0, CABLE_CYCLE * 0.5]) {
    sys.update(probeTime, 0, null, 0);
    for (const line of lines) {
      for (const endKey of ['start', 'end']) {
        const match = sys
          .nearestBoardable(...line[endKey].platform)
          .find((m) => m.lineId === line.id && m.boardable);
        if (match && !byLine.get(line.id).some((v) => v.id === match.vehicle.id)) {
          byLine.get(line.id).push(match.vehicle);
        }
      }
    }
  }

  for (const line of lines) {
    const cars = byLine.get(line.id);
    assert.equal(cars.length, 2, `expected 2 gondolas on ${line.id}`);
  }

  const cabinWidth = 2.55;
  const stepDt = 0.1;
  const steps = Math.round((2 * CABLE_CYCLE) / stepDt);

  for (const line of lines) {
    const [c0, c1] = byLine.get(line.id);
    let minCenterDist = Infinity;

    for (let i = 0; i <= steps; i++) {
      const tSec = Number((i * stepDt).toFixed(4));
      sys.update(tSec, stepDt, null, 0);

      const horizDist = Math.hypot(c0.pos.x - c1.pos.x, c0.pos.z - c1.pos.z);
      if (horizDist < minCenterDist) minCenterDist = horizDist;

      // Both cars' rendered rider poses must pass server-side route validation
      for (const cc of [c0, c1]) {
        const pose = sys.getRiderPose({ kind: 'cablecar', vehicle: cc });
        assert.equal(
          isPositionOnVehicleRoute(cc.id, pose.x, pose.north, pose.floor),
          true,
          `rendered rider pose for ${cc.id} at t=${tSec} (u=${cc.u.toFixed(4)}) must pass isPositionOnVehicleRoute`,
        );
      }
    }

    const minClearance = minCenterDist - cabinWidth;
    assert.ok(
      minClearance >= 1.0,
      `${line.id} opposing cabins must keep >= 1.0 m horizontal clearance (center dist ${minCenterDist.toFixed(3)} m, clearance ${minClearance.toFixed(3)} m)`,
    );
  }
});

test('trolley and gondola templates have zero floating parts, zero wheel embedding, complete pillars, and 0.00 m rider deck float', () => {
  const partToAabb = (p) => {
    if (p.kind === 'box') {
      const c = Math.abs(Math.cos(p.rotateX ?? 0));
      const s = Math.abs(Math.sin(p.rotateX ?? 0));
      const halfY = (p.h * c + p.d * s) / 2;
      const halfZ = (p.h * s + p.d * c) / 2;
      return {
        minX: p.x - p.w / 2,
        maxX: p.x + p.w / 2,
        minY: p.y - halfY,
        maxY: p.y + halfY,
        minZ: p.z - halfZ,
        maxZ: p.z + halfZ,
      };
    }
    if (p.kind === 'sphere') {
      return {
        minX: p.x - p.radius,
        maxX: p.x + p.radius,
        minY: p.y - p.radius,
        maxY: p.y + p.radius,
        minZ: p.z - p.radius,
        maxZ: p.z + p.radius,
      };
    }
    const r = Math.max(p.radiusTop, p.radiusBottom);
    if (Math.abs(Math.abs(p.rotateZ ?? 0) - Math.PI / 2) < 1e-6) {
      return {
        minX: p.x - p.height / 2,
        maxX: p.x + p.height / 2,
        minY: p.y - r,
        maxY: p.y + r,
        minZ: p.z - r,
        maxZ: p.z + r,
      };
    }
    return {
      minX: p.x - r,
      maxX: p.x + r,
      minY: p.y - p.height / 2,
      maxY: p.y + p.height / 2,
      minZ: p.z - r,
      maxZ: p.z + r,
    };
  };

  const aabbTouches = (a, b, eps = 1e-6) =>
    a.minX <= b.maxX + eps &&
    a.maxX >= b.minX - eps &&
    a.minY <= b.maxY + eps &&
    a.maxY >= b.minY - eps &&
    a.minZ <= b.maxZ + eps &&
    a.maxZ >= b.minZ - eps;

  const aabbStrictlyOverlaps = (a, b, eps = 1e-6) =>
    a.minX < b.maxX - eps &&
    a.maxX > b.minX + eps &&
    a.minY < b.maxY - eps &&
    a.maxY > b.minY + eps &&
    a.minZ < b.maxZ - eps &&
    a.maxZ > b.minZ + eps;

  const assertSingleConnectedComponent = (parts, label) => {
    const boxes = parts.map(partToAabb);
    const visited = new Set([0]);
    const queue = [0];
    while (queue.length > 0) {
      const idx = queue.shift();
      for (let j = 0; j < boxes.length; j++) {
        if (!visited.has(j) && aabbTouches(boxes[idx], boxes[j])) {
          visited.add(j);
          queue.push(j);
        }
      }
    }
    const disconnected = parts.filter((_, idx) => !visited.has(idx)).map((p) => p.name);
    assert.deepEqual(disconnected, [], `${label} must have 0 floating/disconnected parts`);
  };

  const assertNoCrossMaterialCoplanarFaces = (parts, label, eps = 1e-4) => {
    const boxes = parts
      .filter((p) => p.kind === 'box' && !p.rotateX)
      .map((p) => ({ part: p, box: partToAabb(p) }));
    const overlaps = [];
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i];
        const b = boxes[j];
        if (a.part.bucket === b.part.bucket) continue;
        const checks = [
          [
            'minX',
            a.box.minX,
            b.box.minX,
            [a.box.minY, a.box.maxY],
            [b.box.minY, b.box.maxY],
            [a.box.minZ, a.box.maxZ],
            [b.box.minZ, b.box.maxZ],
          ],
          [
            'maxX',
            a.box.maxX,
            b.box.maxX,
            [a.box.minY, a.box.maxY],
            [b.box.minY, b.box.maxY],
            [a.box.minZ, a.box.maxZ],
            [b.box.minZ, b.box.maxZ],
          ],
          [
            'minY',
            a.box.minY,
            b.box.minY,
            [a.box.minX, a.box.maxX],
            [b.box.minX, b.box.maxX],
            [a.box.minZ, a.box.maxZ],
            [b.box.minZ, b.box.maxZ],
          ],
          [
            'maxY',
            a.box.maxY,
            b.box.maxY,
            [a.box.minX, a.box.maxX],
            [b.box.minX, b.box.maxX],
            [a.box.minZ, a.box.maxZ],
            [b.box.minZ, b.box.maxZ],
          ],
          [
            'minZ',
            a.box.minZ,
            b.box.minZ,
            [a.box.minX, a.box.maxX],
            [b.box.minX, b.box.maxX],
            [a.box.minY, a.box.maxY],
            [b.box.minY, b.box.maxY],
          ],
          [
            'maxZ',
            a.box.maxZ,
            b.box.maxZ,
            [a.box.minX, a.box.maxX],
            [b.box.minX, b.box.maxX],
            [a.box.minY, a.box.maxY],
            [b.box.minY, b.box.maxY],
          ],
        ];
        for (const [face, v1, v2, r1a, r1b, r2a, r2b] of checks) {
          if (Math.abs(v1 - v2) < eps) {
            const ov1 = Math.min(r1a[1], r1b[1]) - Math.max(r1a[0], r1b[0]);
            const ov2 = Math.min(r2a[1], r2b[1]) - Math.max(r2a[0], r2b[0]);
            if (ov1 > eps && ov2 > eps) {
              overlaps.push(
                `${face}=${v1.toFixed(4)}: ${a.part.name}(${a.part.bucket}) vs ${b.part.name}(${b.part.bucket})`,
              );
            }
          }
        }
      }
    }
    assert.deepEqual(overlaps, [], `${label} must have 0 cross-material coplanar face overlaps`);
  };

  // 1. Trolley template audit
  const trolleyParts = getTrolleyTemplateParts();
  assertSingleConnectedComponent(trolleyParts, 'trolley template');
  assertNoCrossMaterialCoplanarFaces(trolleyParts, 'trolley template');

  const trolleyByName = new Map(trolleyParts.map((p) => [p.name, partToAabb(p)]));
  const woodDeck = trolleyByName.get('wood-deck');
  const mainRoof = trolleyByName.get('main-roof');
  const clerestoryRoof = trolleyByName.get('clerestory-roof');
  const roofBell = trolleyByName.get('roof-bell');

  // Rider deck float = 0.00 m
  assert.equal(TROLLEY_DECK_OFFSET_Y, 0.81);
  assert.ok(
    Math.abs(woodDeck.maxY - TROLLEY_DECK_OFFSET_Y) < 1e-9,
    'trolley rider deck float must be 0.00 m',
  );

  // Zero wheel-to-chassis or wheel-to-deck embedding
  const wheels = trolleyParts.filter((p) => p.name.startsWith('wheel-'));
  assert.equal(wheels.length, 4, 'expected 4 trolley wheels');
  for (const wheel of wheels) {
    const wheelBox = partToAabb(wheel);
    for (const other of trolleyParts) {
      if (other === wheel) continue;
      assert.equal(
        aabbStrictlyOverlaps(wheelBox, partToAabb(other)),
        false,
        `${wheel.name} must not embed into ${other.name}`,
      );
    }
  }

  // Side pillars reach roof bottom (Y = 3.230), close cabin-lower corners at |Z| = 2.30,
  // center interior pillars symmetrically between side windows, and side window header beams
  // close the gap above the side windows up to the roof
  const cabinLower = trolleyByName.get('cabin-lower');
  const expectedPillarZs = [-2.25, -1.0, 0.0, 1.0, 2.25];
  for (const side of ['left', 'right']) {
    const header = trolleyByName.get(`side-header-${side}`);
    assert.ok(header, `missing side-header-${side}`);
    assert.ok(
      header.minY <= 2.87 && header.maxY >= mainRoof.minY,
      `side-header-${side} [${header.minY}, ${header.maxY}] must close window-to-roof gap`,
    );
    for (const pz of expectedPillarZs) {
      const pillar = trolleyByName.get(`side-pillar-${side}-${pz}`);
      assert.ok(pillar, `missing side-pillar-${side}-${pz}`);
      assert.ok(
        Math.abs(pillar.minY - cabinLower.maxY) < 1e-9,
        `side-pillar-${side}-${pz} bottom (${pillar.minY}) must meet cabin-lower top (${cabinLower.maxY})`,
      );
      assert.ok(
        Math.abs(pillar.maxY - mainRoof.minY) < 1e-9,
        `side-pillar-${side}-${pz} top (${pillar.maxY}) must meet roof bottom (${mainRoof.minY})`,
      );
    }
    const rearCorner = trolleyByName.get(`side-pillar-${side}--2.25`);
    const frontCorner = trolleyByName.get(`side-pillar-${side}-2.25`);
    assert.ok(
      Math.abs(rearCorner.minZ - cabinLower.minZ) < 1e-9,
      `side-pillar-${side}--2.25 minZ (${rearCorner.minZ}) must close cabin-lower rear corner (${cabinLower.minZ})`,
    );
    assert.ok(
      Math.abs(frontCorner.maxZ - cabinLower.maxZ) < 1e-9,
      `side-pillar-${side}-2.25 maxZ (${frontCorner.maxZ}) must close cabin-lower front corner (${cabinLower.maxZ})`,
    );
  }

  // Balcony end rails seat into both wood-deck (top 0.810) and balcony-end-rail-trim (bottom 1.600)
  for (const endLabel of ['rear', 'front']) {
    const endRailIron = trolleyByName.get(`balcony-end-rail-iron-${endLabel}`);
    const endRailTrim = trolleyByName.get(`balcony-end-rail-trim-${endLabel}`);
    assert.ok(endRailIron && endRailTrim, `missing balcony end rail parts for ${endLabel}`);
    assert.ok(
      endRailIron.minY < woodDeck.maxY && endRailIron.maxY > endRailTrim.minY,
      `balcony-end-rail-iron-${endLabel} [${endRailIron.minY}, ${endRailIron.maxY}] must seat into wood-deck (${woodDeck.maxY}) and trim (${endRailTrim.minY})`,
    );
  }

  // Articulated scissor pantograph connects base insulator (Y = 3.790) to collector shoe (Y = 4.650)
  const pantoBase = trolleyByName.get('pantograph-base');
  const pantoShoe = trolleyByName.get('pantograph-shoe');
  assert.ok(pantoBase && pantoShoe, 'expected pantograph base insulator and collector shoe');
  assert.ok(
    Math.abs(pantoBase.minY - clerestoryRoof.maxY) < 1e-9,
    `pantograph base (${pantoBase.minY}) must sit on clerestory top (${clerestoryRoof.maxY})`,
  );
  assert.ok(
    pantoShoe.minY <= 4.65 && pantoShoe.maxY >= 4.65,
    `pantograph shoe [${pantoShoe.minY}, ${pantoShoe.maxY}] must span collector height 4.65`,
  );
  for (const strutName of [
    'pantograph-lower-rear',
    'pantograph-lower-front',
    'pantograph-upper-rear',
    'pantograph-upper-front',
  ]) {
    assert.ok(trolleyByName.get(strutName), `missing scissor pantograph strut ${strutName}`);
  }

  // Roof bell seated flush on clerestory roof (Y = 3.790) inside mounting yoke at z = 2.6
  assert.ok(
    Math.abs(roofBell.minY - clerestoryRoof.maxY) < 1e-9,
    `roof bell bottom (${roofBell.minY}) must sit flush on clerestory top (${clerestoryRoof.maxY})`,
  );
  for (const yokeName of ['bell-yoke-left', 'bell-yoke-right']) {
    const yokePost = trolleyByName.get(yokeName);
    assert.ok(yokePost, `missing ${yokeName}`);
    assert.ok(
      Math.abs(yokePost.minY - clerestoryRoof.maxY) < 1e-9,
      `${yokeName} must attach to clerestory top (${clerestoryRoof.maxY})`,
    );
  }
  const yokeTop = trolleyByName.get('bell-yoke-top');
  assert.ok(yokeTop && aabbTouches(yokeTop, roofBell), 'bell-yoke-top must frame roof-bell');

  // Conductor boots anchored to wood deck (Y = 0.810) with legs, arms, and neck connecting torso to head
  const conductorTorso = trolleyByName.get('conductor-torso');
  for (const side of ['left', 'right']) {
    const boot = trolleyByName.get(`conductor-boot-${side}`);
    const leg = trolleyByName.get(`conductor-leg-${side}`);
    const arm = trolleyByName.get(`conductor-arm-${side}`);
    assert.ok(boot && leg && arm, `expected conductor ${side} boot, leg, and arm`);
    assert.ok(
      Math.abs(boot.minY - woodDeck.maxY) < 1e-9,
      `conductor ${side} boot must rest on wood deck`,
    );
    assert.ok(Math.abs(leg.minY - boot.maxY) < 1e-9, `conductor ${side} leg must meet boot top`);
    assert.ok(
      Math.abs(leg.maxY - conductorTorso.minY) < 1e-9,
      `conductor ${side} leg must meet torso bottom`,
    );
    assert.ok(
      aabbTouches(arm, conductorTorso),
      `conductor ${side} arm must attach to torso shoulder`,
    );
  }
  const neck = trolleyByName.get('conductor-neck');
  assert.ok(neck, 'expected conductor neck');
  assert.ok(Math.abs(neck.minY - conductorTorso.maxY) < 1e-9, 'conductor neck must meet torso top');
  assert.ok(
    neck.maxY >= trolleyByName.get('conductor-head').minY,
    'conductor neck must reach conductor head',
  );

  // 2. Gondola template audit
  const gondolaParts = getGondolaTemplateParts();
  assertSingleConnectedComponent(gondolaParts, 'gondola template');
  assertNoCrossMaterialCoplanarFaces(gondolaParts, 'gondola template');

  const gondolaByName = new Map(gondolaParts.map((p) => [p.name, partToAabb(p)]));
  const cabinRoof = gondolaByName.get('cabin-roof');
  const cabinFloor = gondolaByName.get('cabin-floor');
  const lanternRod = gondolaByName.get('lantern-rod');
  const lantern = gondolaByName.get('interior-lantern');

  // Rider floor float = 0.00 m
  assert.equal(CABLE_CABIN_OFFSET_Y, -4.07);
  assert.ok(
    Math.abs(cabinFloor.maxY - CABLE_CABIN_OFFSET_Y) < 1e-9,
    'gondola rider floor float must be 0.00 m',
  );

  // Coplanar separation: trolley deck-stripe bottom clears wood-deck bottom
  const deckStripe = trolleyByName.get('deck-stripe');
  assert.ok(
    deckStripe.minY > woodDeck.minY + 0.005,
    `trolley deck-stripe bottom (${deckStripe.minY}) must clear wood-deck bottom (${woodDeck.minY})`,
  );

  // Coplanar separation: gondola side walls butt against front/rear walls without corner overlap
  const wallRear = gondolaByName.get('wall-rear');
  const wallFront = gondolaByName.get('wall-front');
  const wallLeft = gondolaByName.get('wall-left');
  const wallRight = gondolaByName.get('wall-right');
  for (const [label, sideWall] of [
    ['wall-left', wallLeft],
    ['wall-right', wallRight],
  ]) {
    assert.ok(
      sideWall.minZ >= wallRear.maxZ - 1e-9 && sideWall.maxZ <= wallFront.minZ + 1e-9,
      `gondola ${label} z-range [${sideWall.minZ}, ${sideWall.maxZ}] must butt against wall-rear/wall-front [${wallRear.maxZ}, ${wallFront.minZ}]`,
    );
  }

  // Suspension rod connects interior lantern (Y = -1.900) to cabin roof bottom (Y = -1.840)
  assert.ok(lanternRod, 'expected gondola lantern suspension rod');
  assert.ok(lanternRod.maxY >= cabinRoof.minY, 'lantern rod must reach cabin roof bottom (-1.840)');
  assert.ok(
    lanternRod.minY <= lantern.maxY,
    'lantern rod must reach interior lantern top (-1.900)',
  );

  // Two cylindrical cable sheaves at z = ±0.38, y = 0.05 engage the overhead cable clamp
  const cableClamp = gondolaByName.get('cable-clamp');
  for (const [label, expectedZ] of [
    ['cable-sheave-rear', -0.38],
    ['cable-sheave-front', 0.38],
  ]) {
    const sheavePart = gondolaParts.find((p) => p.name === label);
    assert.ok(sheavePart && sheavePart.kind === 'cylinder', `expected cylindrical ${label}`);
    assert.ok(Math.abs(sheavePart.z - expectedZ) < 1e-9, `${label} must sit at z = ${expectedZ}`);
    assert.ok(Math.abs(sheavePart.y - 0.05) < 1e-9, `${label} must sit at y = 0.05`);
    assert.ok(
      aabbTouches(partToAabb(sheavePart), cableClamp),
      `${label} must attach to cable-clamp`,
    );
  }
});

test('runtime dual-track overhead cable meshes stay within 0.05 m of every gondola cable-clamp across all 201 samples', () => {
  const scene = new THREE.Scene();
  const sys = createTransitSystem(scene);

  try {
    for (const line of transit.cablecars ?? []) {
      const trackMesh = scene.children.find((obj) => obj.name === `cable-track-${line.id}`);
      assert.ok(trackMesh?.isMesh, `expected merged runtime cable mesh for ${line.id}`);
      const posAttr = trackMesh.geometry.attributes.position;
      assert.ok(posAttr && posAttr.count > 0, `cable mesh for ${line.id} must have vertices`);

      // Collect triangle vertices from merged cable mesh to compute exact closest distance to cable surface/centerline
      const indexAttr = trackMesh.geometry.index;
      const vertCount = posAttr.count;
      const vx = new Float32Array(vertCount);
      const vy = new Float32Array(vertCount);
      const vz = new Float32Array(vertCount);
      for (let i = 0; i < vertCount; i++) {
        vx[i] = posAttr.getX(i);
        vy[i] = posAttr.getY(i);
        vz[i] = posAttr.getZ(i);
      }

      // Compute ring centers (7 vertices per ring for radialSegments = 6) along both car tubes
      const vertsPerRing = 7;
      const ringCount = Math.floor(vertCount / vertsPerRing);
      const ringX = new Float64Array(ringCount);
      const ringY = new Float64Array(ringCount);
      const ringZ = new Float64Array(ringCount);
      for (let r = 0; r < ringCount; r++) {
        let sx = 0;
        let sy = 0;
        let sz = 0;
        const base = r * vertsPerRing;
        for (let j = 0; j < 6; j++) {
          sx += vx[base + j];
          sy += vy[base + j];
          sz += vz[base + j];
        }
        ringX[r] = sx / 6;
        ringY[r] = sy / 6;
        ringZ[r] = sz / 6;
      }
      assert.ok(indexAttr && indexAttr.count > 0, 'cable tube geometry should be indexed');

      const ringsPerCar = ringCount / 2;
      for (let k = 0; k < 2; k++) {
        const vehicle = getTransitVehicle(`${line.id}-${k}`);
        assert.ok(vehicle, `expected vehicle ${line.id}-${k}`);
        const ringStart = k * ringsPerCar;
        let maxClampDist = 0;

        for (let i = 0; i <= 200; i++) {
          const u = i / 200;
          const [px, pNorth, pFloor] = vehicle.sampler.getPointAt(u);
          // Cable-clamp center is at local (0, 0.05, 0) in gondola coordinates
          const cx = px;
          const cy = pFloor + 0.05;
          const cz = -pNorth;

          let bestSq = Infinity;
          for (let r = ringStart; r < ringStart + ringsPerCar - 1; r++) {
            const ax = ringX[r];
            const ay = ringY[r];
            const az = ringZ[r];
            const abx = ringX[r + 1] - ax;
            const aby = ringY[r + 1] - ay;
            const abz = ringZ[r + 1] - az;
            const lenSq = abx * abx + aby * aby + abz * abz;
            let s = lenSq > 0 ? ((cx - ax) * abx + (cy - ay) * aby + (cz - az) * abz) / lenSq : 0;
            if (s < 0) s = 0;
            else if (s > 1) s = 1;
            const dx = cx - (ax + abx * s);
            const dy = cy - (ay + aby * s);
            const dz = cz - (az + abz * s);
            const dSq = dx * dx + dy * dy + dz * dz;
            if (dSq < bestSq) bestSq = dSq;
          }
          const dist = Math.sqrt(bestSq);
          if (dist > maxClampDist) maxClampDist = dist;
        }

        assert.ok(
          maxClampDist <= 0.05,
          `${line.id}-${k} cable-clamp must stay within 0.05 m of runtime cable mesh (max ${maxClampDist.toFixed(4)} m)`,
        );
      }
    }
  } finally {
    sys.dispose();
  }
});

test('asymmetric teleferico-este offsets clear Hill_E162L5 colliders and teleferico-norte clears Crown Hub Hillside Stair', () => {
  // Asymmetric teleferico-este passing offset checks
  assert.equal(getCablePassingOffset(0, 0, 'teleferico-este'), 0);
  assert.equal(getCablePassingOffset(1, 1, 'teleferico-este'), 0);
  assert.ok(
    Math.abs(getCablePassingOffset(0.5, 0, 'teleferico-este') - CABLE_ESTE_PASSING_OFFSETS[0]) <
      1e-12,
  );
  assert.ok(
    Math.abs(getCablePassingOffset(0.5, 1, 'teleferico-este') - CABLE_ESTE_PASSING_OFFSETS[1]) <
      1e-12,
  );
  assert.ok(
    Math.abs(getCableVerticalOffset(0, 'teleferico-norte') - CABLE_NORTE_DEPARTURE_LIFT) < 1e-12,
  );
  assert.equal(getCableVerticalOffset(0.5, 'teleferico-norte'), 0);
  assert.equal(getCableVerticalOffset(0, 'teleferico-este'), 0);

  const district = JSON.parse(
    fs.readFileSync(new URL('../shared/district.json', import.meta.url), 'utf8'),
  );
  const hillE162L5Boxes = (district.boxes ?? []).filter(
    (b) =>
      b[0] >= 44.8 &&
      b[1] <= 49.41 &&
      b[2] >= 162.19 &&
      b[3] <= 166.41 &&
      b[4] >= 23.39 &&
      b[5] <= 29.51,
  );
  assert.ok(hillE162L5Boxes.length >= 3, 'expected Hill_E162L5 upper wall colliders in district');

  const crownStairWalks = (district.walks ?? []).filter(
    (w) => w[0] === 'Hillside Stair' && w[1] >= -29 && w[2] <= -22 && w[3] >= 155 && w[4] <= 170,
  );
  assert.ok(crownStairWalks.length > 0, 'expected Crown Hub Hillside Stair walks in district');

  const walkZRangeInFootprint = (w, x0, x1, n0, n1) => {
    if (!(x0 < w[2] && x1 > w[1] && n0 < w[4] && n1 > w[3])) return null;
    if (w.length < 7) return [w[5], w[5]];
    if (w[7] === 'y') {
      const oy0 = Math.max(n0, w[3]);
      const oy1 = Math.min(n1, w[4]);
      const t0 = (oy0 - w[3]) / (w[4] - w[3]);
      const t1 = (oy1 - w[3]) / (w[4] - w[3]);
      const za = w[5] + (w[6] - w[5]) * t0;
      const zb = w[5] + (w[6] - w[5]) * t1;
      return [Math.min(za, zb), Math.max(za, zb)];
    }
    return [Math.min(w[5], w[6]), Math.max(w[5], w[6])];
  };

  // Zero Hill_E162L5 collider intersections across all 201 samples for both teleferico-este gondolas
  for (const id of ['teleferico-este-0', 'teleferico-este-1']) {
    const v = getTransitVehicle(id);
    let hits = 0;
    for (let i = 0; i <= 200; i++) {
      const u = i / 200;
      const pt = v.sampler.getPointAt(u);
      const tan = v.sampler.getTangentAt(u);
      const yaw = Math.atan2(tan[0], -tan[1]);
      const c = Math.abs(Math.cos(yaw));
      const s = Math.abs(Math.sin(yaw));
      const hx = 1.325 * c + 1.425 * s;
      const hn = 1.325 * s + 1.425 * c;
      const x0 = pt[0] - hx;
      const x1 = pt[0] + hx;
      const n0 = pt[1] - hn;
      const n1 = pt[1] + hn;
      const y0 = pt[2] - 4.25;
      const y1 = pt[2] - 1.6;
      if (
        hillE162L5Boxes.some(
          (b) => x0 < b[1] && x1 > b[0] && n0 < b[3] && n1 > b[2] && y0 < b[5] && y1 > b[4],
        )
      ) {
        hits += 1;
      }
    }
    assert.equal(hits, 0, `${id} must have 0 intersections with Hill_E162L5 colliders`);
  }

  // Zero Crown Hub Hillside Stair intersections across all 201 samples for both teleferico-norte gondolas
  for (const id of ['teleferico-norte-0', 'teleferico-norte-1']) {
    const v = getTransitVehicle(id);
    let hits = 0;
    for (let i = 0; i <= 200; i++) {
      const u = i / 200;
      const pt = v.sampler.getPointAt(u);
      const tan = v.sampler.getTangentAt(u);
      const yaw = Math.atan2(tan[0], -tan[1]);
      const c = Math.abs(Math.cos(yaw));
      const s = Math.abs(Math.sin(yaw));
      const hx = 1.325 * c + 1.425 * s;
      const hn = 1.325 * s + 1.425 * c;
      const x0 = pt[0] - hx;
      const x1 = pt[0] + hx;
      const n0 = pt[1] - hn;
      const n1 = pt[1] + hn;
      const y0 = pt[2] - 4.25;
      const y1 = pt[2] - 1.6;
      if (
        crownStairWalks.some((w) => {
          const range = walkZRangeInFootprint(w, x0, x1, n0, n1);
          return range && y0 <= range[1] && y1 >= range[0];
        })
      ) {
        hits += 1;
      }
    }
    assert.equal(hits, 0, `${id} must have 0 intersections with Crown Hub Hillside Stair walks`);
  }
});

test('runtime boarding platforms align within 0.15 m of docked cabin-floor heights at all four terminals and dispose cleanly', () => {
  const scene = new THREE.Scene();
  const sys = createTransitSystem(scene);

  const boardingMesh = scene.children.find((obj) => obj.name === 'cable-boarding-platforms');
  const ironMesh = scene.children.find((obj) => obj.name === 'cable-boarding-platforms-iron');
  const brassMesh = scene.children.find((obj) => obj.name === 'cable-boarding-platforms-brass');
  assert.ok(boardingMesh?.isMesh, 'expected merged runtime boarding platforms deck mesh');
  assert.ok(ironMesh?.isMesh, 'expected merged runtime boarding platforms wrought-iron mesh');
  assert.ok(brassMesh?.isMesh, 'expected merged runtime boarding platforms warm-brass mesh');
  const platformMaterials = new Set([boardingMesh.material, ironMesh.material, brassMesh.material]);
  assert.equal(
    platformMaterials.size,
    3,
    'expected 3 distinct MeshStandardMaterial instances across boarding platform buckets',
  );
  for (const mesh of [boardingMesh, ironMesh, brassMesh]) {
    assert.ok(mesh.material instanceof THREE.MeshStandardMaterial);
    assert.ok(mesh.geometry.attributes.position.count > 0);
  }
  const terminals = boardingMesh.userData?.terminals ?? [];
  assert.equal(terminals.length, 4, 'expected boarding platforms for all 4 cable car terminals');

  for (const line of transit.cablecars ?? []) {
    const vehicle = getTransitVehicle(`${line.id}-0`);
    for (const endKey of ['start', 'end']) {
      const id = `${line.id}:${endKey}`;
      const entry = terminals.find((term) => term.id === id);
      assert.ok(entry, `expected boarding platform entry for ${id}`);
      const u = endKey === 'start' ? 0 : 1;
      const dockedFloorY = vehicle.sampler.getPointAt(u)[2] + CABLE_CABIN_OFFSET_Y;
      const gap = Math.abs(entry.topY - dockedFloorY);
      assert.ok(
        gap <= 0.15,
        `boarding platform at ${id} must align within 0.15 m of docked cabin floor (gap ${gap.toFixed(3)} m)`,
      );
    }
  }

  sys.dispose();
  assert.equal(
    scene.children.length,
    0,
    'dispose() must remove runtime cable and boarding platform meshes cleanly',
  );
});

test('Crown Hub platforms separate North piers from East slab/ramp, stay clear of Hillside Stair and gondolas, and ease East ramp pitch onto Crown Overlook', () => {
  const scene = new THREE.Scene();
  const sys = createTransitSystem(scene);
  try {
    const boardingMesh = scene.children.find((obj) => obj.name === 'cable-boarding-platforms');
    const terminals = boardingMesh?.userData?.terminals ?? [];
    const northStart = terminals.find((term) => term.id === 'teleferico-norte:start');
    const eastStart = terminals.find((term) => term.id === 'teleferico-este:start');
    assert.ok(northStart, 'expected teleferico-norte:start terminal metadata');
    assert.ok(eastStart, 'expected teleferico-este:start terminal metadata');

    const aabbIntersects = (a, b) =>
      a.xMin < b.xMax &&
      a.xMax > b.xMin &&
      a.nMin < b.nMax &&
      a.nMax > b.nMin &&
      a.yMin < b.yMax &&
      a.yMax > b.yMin;

    const eastLayout = getTerminalRampLayout(
      'teleferico-este',
      'start',
      -24,
      158,
      8.1,
      eastStart.dockedFloorY,
    );
    const eastRampBox = {
      xMin: Math.min(eastLayout.rampStart[0], eastLayout.rampEnd[0]),
      xMax: Math.max(eastLayout.rampStart[0], eastLayout.rampEnd[0]),
      nMin: Math.min(eastLayout.rampStart[1], eastLayout.rampEnd[1]) - eastLayout.rampWidth * 0.5,
      nMax: Math.max(eastLayout.rampStart[1], eastLayout.rampEnd[1]) + eastLayout.rampWidth * 0.5,
      yMin: Math.min(eastLayout.rampStart[2], eastLayout.rampEnd[2]) - 0.24,
      yMax: Math.max(eastLayout.rampStart[2], eastLayout.rampEnd[2]),
    };

    // Zero intersections between North piers (including flared plinths/capitals) and East landing slab or ramp
    assert.equal(northStart.pierBoxes.length, 2, 'expected 2 grounded piers under North landing');
    for (const pier of northStart.pierBoxes) {
      assert.equal(
        aabbIntersects(pier, eastStart.landingBounds),
        false,
        `North pier ${JSON.stringify(pier)} must not intersect East landing ${JSON.stringify(eastStart.landingBounds)}`,
      );
      assert.equal(
        aabbIntersects(pier, eastRampBox),
        false,
        `North pier ${JSON.stringify(pier)} must not intersect East ramp ${JSON.stringify(eastRampBox)}`,
      );
    }
    assert.equal(
      aabbIntersects(northStart.landingBounds, eastStart.landingBounds),
      false,
      'North landing slab must not intersect East landing slab',
    );

    // Both Crown Hub landing slabs and piers stay clear of Hillside Stair walk bounds (x=[-28,-23.16], north=[157.9,168.7])
    const hillsideStairBounds = {
      xMin: -28,
      xMax: -23.16,
      nMin: 157.9,
      nMax: 168.7,
      yMin: -4,
      yMax: 25,
    };
    for (const term of [northStart, eastStart]) {
      assert.equal(
        aabbIntersects(term.landingBounds, hillsideStairBounds),
        false,
        `${term.id} landing must stay clear of Hillside Stair walk bounds`,
      );
      for (const pier of term.pierBoxes) {
        assert.equal(
          aabbIntersects(pier, hillsideStairBounds),
          false,
          `${term.id} pier must stay clear of Hillside Stair walk bounds`,
        );
      }
    }

    // East ramp slope is gentler than the prior 35.2 deg pitch and lands cleanly on Crown Overlook (x in [-19, 19], y = 8.1)
    assert.ok(
      eastStart.rampPitchDeg < 30,
      `expected teleferico-este:start ramp pitch < 30 deg (was 35.2 deg), got ${eastStart.rampPitchDeg.toFixed(1)} deg`,
    );
    assert.ok(
      eastLayout.rampEnd[0] >= -19 && eastLayout.rampEnd[0] <= 19,
      `expected East ramp end X (${eastLayout.rampEnd[0]}) to land on Crown Overlook [-19, 19]`,
    );
    assert.equal(
      eastLayout.rampEnd[2],
      8.1,
      'expected East ramp end to land at Crown Overlook y = 8.1 m',
    );
  } finally {
    sys.dispose();
  }
});

test('all four cable cars have zero GLB triangle and district.json collider intersections across 201 route samples and seat on all five pylons', async () => {
  const glbBuf = fs.readFileSync(new URL('../public/assets/ciudad.glb', import.meta.url));
  const { root, dispose } = await decodeCiudadGlb(glbBuf);
  const district = JSON.parse(
    fs.readFileSync(new URL('../shared/district.json', import.meta.url), 'utf8'),
  );

  try {
    // Build 2D spatial grid of world-space GLB triangles for fast 201-sample box-triangle sweep
    const CELL = 10;
    const grid = new Map();
    const v0 = new THREE.Vector3();
    const v1 = new THREE.Vector3();
    const v2 = new THREE.Vector3();
    const instMat = new THREE.Matrix4();
    const combinedMat = new THREE.Matrix4();
    root.traverse((obj) => {
      if (!obj.isMesh) return;
      const pos = obj.geometry.attributes.position;
      const idx = obj.geometry.index;
      const triCount = idx ? idx.count / 3 : pos.count / 3;
      const instanceCount = obj.isInstancedMesh ? obj.count : 1;
      for (let instIdx = 0; instIdx < instanceCount; instIdx += 1) {
        if (obj.isInstancedMesh) {
          obj.getMatrixAt(instIdx, instMat);
          combinedMat.multiplyMatrices(obj.matrixWorld, instMat);
        } else {
          combinedMat.copy(obj.matrixWorld);
        }
        for (let i = 0; i < triCount; i += 1) {
          const i0 = idx ? idx.getX(i * 3) : i * 3;
          const i1 = idx ? idx.getX(i * 3 + 1) : i * 3 + 1;
          const i2 = idx ? idx.getX(i * 3 + 2) : i * 3 + 2;
          v0.fromBufferAttribute(pos, i0).applyMatrix4(combinedMat);
          v1.fromBufferAttribute(pos, i1).applyMatrix4(combinedMat);
          v2.fromBufferAttribute(pos, i2).applyMatrix4(combinedMat);
          const ax = v0.x;
          const an = -v0.z;
          const ay = v0.y;
          const bx = v1.x;
          const bn = -v1.z;
          const by = v1.y;
          const cx = v2.x;
          const cn = -v2.z;
          const cy = v2.y;
          const tri = {
            minX: Math.min(ax, bx, cx),
            maxX: Math.max(ax, bx, cx),
            minN: Math.min(an, bn, cn),
            maxN: Math.max(an, bn, cn),
            minY: Math.min(ay, by, cy),
            maxY: Math.max(ay, by, cy),
            ax,
            an,
            ay,
            bx,
            bn,
            by,
            cx,
            cn,
            cy,
          };
          for (let gx = Math.floor(tri.minX / CELL); gx <= Math.floor(tri.maxX / CELL); gx += 1) {
            for (let gn = Math.floor(tri.minN / CELL); gn <= Math.floor(tri.maxN / CELL); gn += 1) {
              const key = `${gx},${gn}`;
              let list = grid.get(key);
              if (!list) {
                list = [];
                grid.set(key, list);
              }
              list.push(tri);
            }
          }
        }
      }
    });

    const box3 = new THREE.Box3();
    const triObj = new THREE.Triangle();
    const hitsGlb = (x0, x1, n0, n1, y0, y1) => {
      box3.min.set(x0, y0, n0);
      box3.max.set(x1, y1, n1);
      const seen = new Set();
      for (let gx = Math.floor(x0 / CELL); gx <= Math.floor(x1 / CELL); gx += 1) {
        for (let gn = Math.floor(n0 / CELL); gn <= Math.floor(n1 / CELL); gn += 1) {
          const list = grid.get(`${gx},${gn}`);
          if (!list) continue;
          for (const t of list) {
            if (seen.has(t)) continue;
            seen.add(t);
            if (
              t.maxX <= x0 ||
              t.minX >= x1 ||
              t.maxN <= n0 ||
              t.minN >= n1 ||
              t.maxY <= y0 ||
              t.minY >= y1
            ) {
              continue;
            }
            triObj.a.set(t.ax, t.ay, t.an);
            triObj.b.set(t.bx, t.by, t.bn);
            triObj.c.set(t.cx, t.cy, t.cn);
            if (box3.intersectsTriangle(triObj)) return t;
          }
        }
      }
      return null;
    };

    const carIds = [
      'teleferico-norte-0',
      'teleferico-norte-1',
      'teleferico-este-0',
      'teleferico-este-1',
    ];
    for (const id of carIds) {
      const vehicle = getTransitVehicle(id);
      assert.ok(vehicle, `expected vehicle ${id}`);
      let glbHits = 0;
      let boxHits = 0;
      for (let i = 0; i <= 200; i += 1) {
        const u = i / 200;
        const pt = vehicle.sampler.getPointAt(u);
        const tan = vehicle.sampler.getTangentAt(u);
        const yaw = Math.atan2(tan[0], -tan[1]);
        const c = Math.abs(Math.cos(yaw));
        const s = Math.abs(Math.sin(yaw));
        const hx = 1.325 * c + 1.425 * s;
        const hn = 1.325 * s + 1.425 * c;
        const x0 = pt[0] - hx;
        const x1 = pt[0] + hx;
        const n0 = pt[1] - hn;
        const n1 = pt[1] + hn;
        const y0 = pt[2] - 4.25;
        const y1 = pt[2] - 1.6;
        if (hitsGlb(x0, x1, n0, n1, y0, y1)) glbHits += 1;
        if (
          (district.boxes ?? []).some(
            (b) => x0 < b[1] && x1 > b[0] && n0 < b[3] && n1 > b[2] && y0 < b[5] && y1 > b[4],
          )
        ) {
          boxHits += 1;
        }
      }
      assert.equal(glbHits, 0, `${id} must have 0 ciudad.glb intersections across 201 samples`);
      assert.equal(
        boxHits,
        0,
        `${id} must have 0 district.json box collider hits across 201 samples`,
      );
    }

    // Verify every pylon/gantry crossbeam seats both runtime cables directly against its underside
    const expectedPylons = [
      {
        id: 'crown-hub-norte',
        carIds: ['teleferico-norte-0', 'teleferico-norte-1'],
        u: 0,
        beamBottomY: 14.525,
      },
      {
        id: 'crown-hub-este',
        carIds: ['teleferico-este-0', 'teleferico-este-1'],
        u: 0,
        beamBottomY: 14.525,
      },
      {
        id: 'mirador-estrellas',
        carIds: ['teleferico-norte-0', 'teleferico-norte-1'],
        u: 1,
        beamBottomY: 25.025,
      },
      {
        id: 'sala-mirador',
        carIds: ['teleferico-este-0', 'teleferico-este-1'],
        u: 1,
        beamBottomY: 14.525,
      },
    ];
    for (const pylon of expectedPylons) {
      for (const carId of pylon.carIds) {
        const pt = getTransitVehicle(carId).sampler.getPointAt(pylon.u);
        const cableCenterY = pt[2] + CABLE_TRACK_Y_OFFSET;
        const vGap = Math.abs(cableCenterY - pylon.beamBottomY);
        assert.ok(
          vGap <= 0.1,
          `${pylon.id} (${carId}) cable must seat directly against crossbeam underside (gap ${vGap.toFixed(3)} m)`,
        );
        // Confirm actual GLB crossbeam geometry exists directly above the cable anchor
        assert.ok(
          hitsGlb(
            pt[0] - 0.35,
            pt[0] + 0.35,
            pt[1] - 0.35,
            pt[1] + 0.35,
            cableCenterY - 0.05,
            cableCenterY + 0.65,
          ),
          `${pylon.id} (${carId}) expected baked GLB crossbeam geometry seated above cable at (${pt[0].toFixed(2)}, ${pt[1].toFixed(2)}, ${cableCenterY.toFixed(2)})`,
        );
      }
    }

    // Verify Mid Canyon Tower (north=310) and East Canyon Tower (x=98) crossbeams seat both passing cables
    for (const check of [
      {
        id: 'mid-canyon-tower',
        carIds: ['teleferico-norte-0', 'teleferico-norte-1'],
        axis: 1,
        target: 310.0,
      },
      {
        id: 'east-canyon-tower',
        carIds: ['teleferico-este-0', 'teleferico-este-1'],
        axis: 0,
        target: 98.0,
      },
    ]) {
      for (const carId of check.carIds) {
        const sampler = getTransitVehicle(carId).sampler;
        let bestPt = null;
        let bestErr = Infinity;
        for (let i = 0; i <= 400; i += 1) {
          const pt = sampler.getPointAt(i / 400);
          const err = Math.abs(pt[check.axis] - check.target);
          if (err < bestErr) {
            bestErr = err;
            bestPt = pt;
          }
        }
        const cableCenterY = bestPt[2] + CABLE_TRACK_Y_OFFSET;
        assert.ok(
          hitsGlb(
            bestPt[0] - 0.4,
            bestPt[0] + 0.4,
            bestPt[1] - 0.4,
            bestPt[1] + 0.4,
            cableCenterY - 0.05,
            cableCenterY + 0.65,
          ),
          `${check.id} (${carId}) expected baked GLB crossbeam directly above passing cable at (${bestPt[0].toFixed(2)}, ${bestPt[1].toFixed(2)}, ${cableCenterY.toFixed(2)})`,
        );
      }
    }
  } finally {
    dispose();
  }
});

test('pitched gondola carriage keeps front and rear sheaves within 0.02 m of cable slope while hanging cabin stays plumb', () => {
  const scene = new THREE.Scene();
  const sys = createTransitSystem(scene);
  try {
    const instancedMeshes = [];
    scene.traverse((obj) => {
      if (obj.isInstancedMesh) instancedMeshes.push(obj);
    });
    // Shared gondola instanced meshes: indices 9..12 are plumb cabin, 13..14 are pitched carriage
    const cabinIronMesh = instancedMeshes[9];
    const carriageIronMesh = instancedMeshes[13];
    assert.equal(cabinIronMesh.count, 4);
    assert.equal(carriageIronMesh.count, 4);

    const carIds = [
      'teleferico-norte-0',
      'teleferico-norte-1',
      'teleferico-este-0',
      'teleferico-este-1',
    ];
    const mat = new THREE.Matrix4();
    const cabinMat = new THREE.Matrix4();
    const cabinUp = new THREE.Vector3();
    const sheaveWorld = new THREE.Vector3();
    let maxSheaveVerticalGap = 0;

    // Sample full active travel cycle (26 steps covering steep 18.9 deg segments)
    for (let step = 0; step <= 40; step += 1) {
      const tSec = (step / 40) * CABLE_CYCLE;
      sys.update(tSec, 0, null, 0, true);
      for (let idx = 0; idx < carIds.length; idx += 1) {
        const vehicle = getTransitVehicle(carIds[idx]);
        carriageIronMesh.getMatrixAt(idx, mat);
        cabinIronMesh.getMatrixAt(idx, cabinMat);

        // Cabin must remain plumb (world up Y > 0.999 with swayTime = 0)
        cabinUp.set(0, 1, 0).transformDirection(cabinMat);
        assert.ok(
          cabinUp.y > 0.998,
          `${carIds[idx]} hanging cabin must remain plumb (up.y = ${cabinUp.y.toFixed(4)})`,
        );

        // Check both front (z = +0.38) and rear (z = -0.38) cylindrical sheaves against local cable slope
        const centerX = mat.elements[12];
        const centerY = mat.elements[13];
        const centerZ = mat.elements[14];
        // Find matching u on vehicle sampler
        let bestU = 0;
        let bestDistSq = Infinity;
        for (let s = 0; s <= 200; s += 1) {
          const u = s / 200;
          const pt = vehicle.sampler.getPointAt(u);
          const dx = pt[0] - centerX;
          const dy = pt[2] - centerY;
          const dz = -pt[1] - centerZ;
          const dSq = dx * dx + dy * dy + dz * dz;
          if (dSq < bestDistSq) {
            bestDistSq = dSq;
            bestU = u;
          }
        }
        const tan = vehicle.sampler.getTangentAt(bestU);
        const horizTan = Math.hypot(tan[0], tan[1]) || 1;
        const slope = tan[2] / horizTan;

        for (const sz of [-0.38, 0.38]) {
          sheaveWorld.set(0, 0.05, sz).applyMatrix4(mat);
          const horizDisp = Math.hypot(sheaveWorld.x - centerX, sheaveWorld.z - centerZ);
          const signedDisp = sz < 0 ? -horizDisp : horizDisp;
          const expectedCableY = centerY + signedDisp * slope;
          const expectedSheaveY = expectedCableY + 0.05 * Math.cos(Math.atan(slope));
          const verticalDetachment = Math.abs(sheaveWorld.y - expectedSheaveY);
          if (verticalDetachment > maxSheaveVerticalGap) {
            maxSheaveVerticalGap = verticalDetachment;
          }
        }
      }
    }

    assert.ok(
      maxSheaveVerticalGap < 0.02,
      `expected max vertical sheave detachment < 0.02 m across all cable grades, got ${maxSheaveVerticalGap.toFixed(4)} m`,
    );
  } finally {
    sys.dispose();
  }
});

test('all four cable car terminals keep ramp start corners and stringers inside landing edges, clamp guardrails without inversion, and seat stepped risers into sloped slabs', () => {
  const scene = new THREE.Scene();
  const sys = createTransitSystem(scene);
  try {
    const slabThickness = 0.24;
    const inset = 0.04;
    const stringerHalfExtent = 0.02 + 0.04; // sideOffset margin (0.02) + half stringer width (0.04)
    const raycaster = new THREE.Raycaster();
    const downDir = new THREE.Vector3(0, -1, 0);
    const slabMat = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });

    for (const line of transit.cablecars ?? []) {
      const vehicle = getTransitVehicle(`${line.id}-0`);
      for (const endKey of ['start', 'end']) {
        const id = `${line.id}:${endKey}`;
        const [px, pNorth, deckY] = line[endKey].platform;
        const u = endKey === 'start' ? 0 : 1;
        const dockedFloorY = vehicle.sampler.getPointAt(u)[2] + CABLE_CABIN_OFFSET_Y;
        const layout = getTerminalRampLayout(line.id, endKey, px, pNorth, deckY, dockedFloorY);

        const xMin = layout.landingX - layout.landingW * 0.5;
        const xMax = layout.landingX + layout.landingW * 0.5;
        const nMin = layout.landingNorth - layout.landingD * 0.5;
        const nMax = layout.landingNorth + layout.landingD * 0.5;
        const [rx0, rn0, ry0] = layout.rampStart;
        const [rx1, rn1, ry1] = layout.rampEnd;
        const dx = rx1 - rx0;
        const dn = rn1 - rn0;
        const rampHalfSpan = layout.rampWidth * 0.5 + stringerHalfExtent;

        // 1. Ramp start corners and side stringers sit flush on rampSide edge and strictly inside landing bounds
        if (layout.rampSide === 'east' || layout.rampSide === 'west') {
          const expectedX = layout.rampSide === 'east' ? xMax : xMin;
          assert.ok(
            Math.abs(rx0 - expectedX) < 1e-6,
            `${id} rampStart X (${rx0}) must sit flush on ${layout.rampSide} landing edge (${expectedX})`,
          );
          assert.ok(
            Math.abs(dn) < 1e-6,
            `${id} ramp must run orthogonally ${layout.rampSide} (dn = ${dn})`,
          );
          assert.ok(
            rn0 - rampHalfSpan >= nMin - 1e-6 && rn0 + rampHalfSpan <= nMax + 1e-6,
            `${id} ramp start corners & stringers [${(rn0 - rampHalfSpan).toFixed(3)}, ${(rn0 + rampHalfSpan).toFixed(3)}] must stay within [${nMin.toFixed(3)}, ${nMax.toFixed(3)}]`,
          );
        } else {
          const expectedN = layout.rampSide === 'north' ? nMax : nMin;
          assert.ok(
            Math.abs(rn0 - expectedN) < 1e-6,
            `${id} rampStart North (${rn0}) must sit flush on ${layout.rampSide} landing edge (${expectedN})`,
          );
          assert.ok(
            Math.abs(dx) < 1e-6,
            `${id} ramp must run orthogonally ${layout.rampSide} (dx = ${dx})`,
          );
          assert.ok(
            rx0 - rampHalfSpan >= xMin - 1e-6 && rx0 + rampHalfSpan <= xMax + 1e-6,
            `${id} ramp start corners & stringers [${(rx0 - rampHalfSpan).toFixed(3)}, ${(rx0 + rampHalfSpan).toFixed(3)}] must stay within [${xMin.toFixed(3)}, ${xMax.toFixed(3)}]`,
          );
        }

        // Crown Hub East specific checks: centered ramp, solid Crown Overlook deck (zero canyon overhang), SE gantry leg clearance
        if (id === 'teleferico-este:start') {
          assert.ok(
            Math.abs(rn0 - layout.landingNorth) < 1e-6,
            `Crown Hub East rampStart North (${rn0}) must be centered on east landing edge (${layout.landingNorth})`,
          );
          assert.ok(
            xMin >= -19.0 && nMin >= 151.0 && nMax <= 155.05,
            `Crown Hub East landing [${xMin.toFixed(2)}, ${xMax.toFixed(2)}] x [${nMin.toFixed(2)}, ${nMax.toFixed(2)}] must sit on solid Crown Overlook deck clear of canyon overhang and SE gantry leg`,
          );
          // SE gantry leg plinth spans north [155.053, 155.845], shaft [155.110, 155.789] at x in [-18.845, -18.053]
          const finialHalfSpan = layout.rampWidth * 0.5 + 0.02 + 0.0425;
          assert.ok(
            rn0 + finialHalfSpan < 155.05,
            `Crown Hub East ramp north finial (${(rn0 + finialHalfSpan).toFixed(3)}) must clear SE gantry leg (minN 155.053)`,
          );
        }

        // 2. Guardrail segments must be non-inverted, clamped within landing bounds, and clear of the ramp opening
        const rampOpeningHalf = layout.rampWidth * 0.5 + 0.04;
        const segments = getLandingGuardrailSegments(layout);
        assert.ok(segments.length >= 3, `${id} expected guardrails on non-boarding edges`);
        for (const seg of segments) {
          assert.notEqual(seg.side, layout.boardingSide, `${id} boarding side must have no rail`);
          if (seg.axis === 'x') {
            assert.ok(
              seg.x1 > seg.x0,
              `${id} ${seg.side} guardrail must not be inverted (${seg.x0} -> ${seg.x1})`,
            );
            assert.ok(
              seg.x0 >= xMin + inset - 1e-6 && seg.x1 <= xMax - inset + 1e-6,
              `${id} ${seg.side} guardrail [${seg.x0}, ${seg.x1}] must stay within [${xMin + inset}, ${xMax - inset}]`,
            );
            if (seg.side === layout.rampSide) {
              const openMin = rx0 - rampOpeningHalf;
              const openMax = rx0 + rampOpeningHalf;
              assert.ok(
                seg.x1 <= openMin + 1e-6 || seg.x0 >= openMax - 1e-6,
                `${id} ${seg.side} guardrail [${seg.x0}, ${seg.x1}] must not cross ramp opening [${openMin}, ${openMax}]`,
              );
            }
          } else {
            assert.ok(
              seg.n1 > seg.n0,
              `${id} ${seg.side} guardrail must not be inverted (${seg.n0} -> ${seg.n1})`,
            );
            assert.ok(
              seg.n0 >= nMin + inset - 1e-6 && seg.n1 <= nMax - inset + 1e-6,
              `${id} ${seg.side} guardrail [${seg.n0}, ${seg.n1}] must stay within [${nMin + inset}, ${nMax - inset}]`,
            );
            if (seg.side === layout.rampSide) {
              const openMin = rn0 - rampOpeningHalf;
              const openMax = rn0 + rampOpeningHalf;
              assert.ok(
                seg.n1 <= openMin + 1e-6 || seg.n0 >= openMax - 1e-6,
                `${id} ${seg.side} guardrail [${seg.n0}, ${seg.n1}] must not cross ramp opening [${openMin}, ${openMax}]`,
              );
            }
          }
        }

        // 3. Stepped treads: raycast downhill tread bottoms against the sloped ramp slab (zero air gap) and keep uphill noses proud
        const slabGeo = buildSlopedRampBox(
          rx0,
          rn0,
          ry0,
          rx1,
          rn1,
          ry1,
          layout.rampWidth,
          slabThickness,
        );
        const slabMesh = new THREE.Mesh(slabGeo, slabMat);
        slabMesh.updateMatrixWorld(true);
        try {
          const { treads } = getRampTreadSpecs(layout, slabThickness);
          assert.ok(treads.length >= 4, `${id} expected at least 4 stepped treads`);
          for (let ti = 0; ti < treads.length; ti++) {
            const tread = treads[ti];
            // Raycast from above downhill edge to find exact sloped slab top and bottom
            raycaster.set(
              new THREE.Vector3(tread.downhillX, tread.topY + 1.0, -tread.downhillNorth),
              downDir,
            );
            const downHits = raycaster.intersectObject(slabMesh, false);
            assert.ok(
              downHits.length >= 2,
              `${id} tread ${ti} downhill edge must lie above sloped ramp slab`,
            );
            const slabTopY = downHits[0].point.y;
            const slabBotY = downHits[downHits.length - 1].point.y;
            assert.ok(
              tread.bottomY <= slabTopY + 1e-6,
              `${id} tread ${ti} downhill bottom (${tread.bottomY.toFixed(4)}) floats above slab top (${slabTopY.toFixed(4)})`,
            );
            assert.ok(
              tread.bottomY > slabBotY + 0.05,
              `${id} tread ${ti} downhill bottom (${tread.bottomY.toFixed(4)}) protrudes near slab underside (${slabBotY.toFixed(4)})`,
            );

            // Raycast directly downward from downhill tread bottom must hit the sloped slab with zero air gap
            raycaster.set(
              new THREE.Vector3(tread.downhillX, tread.bottomY, -tread.downhillNorth),
              downDir,
            );
            const directHits = raycaster.intersectObject(slabMesh, false);
            assert.ok(
              directHits.length >= 1,
              `${id} tread ${ti} downward raycast from downhill bottom must hit sloped slab`,
            );

            // Uphill tread nose must stay proud of the sloped slab top surface
            raycaster.set(
              new THREE.Vector3(tread.uphillX, tread.topY + 1.0, -tread.uphillNorth),
              downDir,
            );
            const upHits = raycaster.intersectObject(slabMesh, false);
            assert.ok(
              upHits.length >= 1,
              `${id} tread ${ti} uphill edge must lie above sloped ramp slab`,
            );
            const uphillSlabTopY = upHits[0].point.y;
            assert.ok(
              tread.topY > uphillSlabTopY + 0.005,
              `${id} tread ${ti} uphill nose (${tread.topY.toFixed(4)}) must stay proud of slab top (${uphillSlabTopY.toFixed(4)})`,
            );
          }
        } finally {
          slabGeo.dispose();
        }
      }
    }

    // Synthetic off-center edge clamping test: verify inverted split intervals are always skipped
    const offCenterLayouts = [
      {
        landingX: -20.5,
        landingNorth: 155.05,
        landingW: 2.6,
        landingD: 1.6,
        rampStart: [-19.2, 154.4, 10.43],
        rampWidth: 1.4,
        boardingSide: 'north',
        rampSide: 'east',
      },
      {
        landingX: 0,
        landingNorth: 0,
        landingW: 2.0,
        landingD: 2.0,
        rampStart: [-0.9, -1.0, 5.0],
        rampWidth: 1.6,
        boardingSide: 'north',
        rampSide: 'south',
      },
    ];
    for (const synthetic of offCenterLayouts) {
      const xMin = synthetic.landingX - synthetic.landingW * 0.5 + inset;
      const xMax = synthetic.landingX + synthetic.landingW * 0.5 - inset;
      const nMin = synthetic.landingNorth - synthetic.landingD * 0.5 + inset;
      const nMax = synthetic.landingNorth + synthetic.landingD * 0.5 - inset;
      for (const seg of getLandingGuardrailSegments(synthetic)) {
        if (seg.axis === 'x') {
          assert.ok(seg.x1 > seg.x0, 'clamped X guardrail must never invert');
          assert.ok(
            seg.x0 >= xMin - 1e-6 && seg.x1 <= xMax + 1e-6,
            'clamped X guardrail in bounds',
          );
        } else {
          assert.ok(seg.n1 > seg.n0, 'clamped N guardrail must never invert');
          assert.ok(
            seg.n0 >= nMin - 1e-6 && seg.n1 <= nMax + 1e-6,
            'clamped N guardrail in bounds',
          );
        }
      }
    }

    slabMat.dispose();
  } finally {
    sys.dispose();
  }
});

test('all four cable boarding platforms support ramp climb, dockedFloorY standing, and block piers and ramp undersides at deck level', () => {
  const specs = getCableBoardingPlatformSpecs(transit.cablecars);
  assert.equal(specs.length, 4, 'expected 4 cable boarding platform specs');

  for (const spec of specs) {
    const { id, layout, dockedFloorY, platformY, pierBoxes } = spec;

    // 1. Landing top is walkable at dockedFloorY (10.43 m or 20.93 m)
    const landingFloor = floorAt(layout.landingX, layout.landingNorth, dockedFloorY);
    assert.ok(
      landingFloor !== undefined && Math.abs(landingFloor - dockedFloorY) < 1e-4,
      `${id} floorAt(landing) expected ${dockedFloorY}, got ${landingFloor}`,
    );
    assert.equal(
      canStand(layout.landingX, layout.landingNorth, dockedFloorY),
      true,
      `${id} must be standable on landing top at ${dockedFloorY} m`,
    );

    // 2. Ramp midpoint is standable on top and blocked at deck level underneath
    const [rx0, rn0, ry0] = layout.rampStart;
    const [rx1, rn1, ry1] = layout.rampEnd;
    const midX = (rx0 + rx1) * 0.5;
    const midN = (rn0 + rn1) * 0.5;
    const midY = (ry0 + ry1) * 0.5;
    const rampMidFloor = floorAt(midX, midN, midY);
    assert.ok(
      rampMidFloor !== undefined && Math.abs(rampMidFloor - midY) < 1e-3,
      `${id} floorAt(ramp midpoint) expected ${midY.toFixed(3)}, got ${rampMidFloor}`,
    );
    assert.equal(
      canStand(midX, midN, midY),
      true,
      `${id} must be standable on sloped ramp midpoint at ${midY.toFixed(3)} m`,
    );
    assert.equal(
      canStand(midX, midN, platformY),
      false,
      `${id} solid ramp underside must block deck-level standing at (${midX.toFixed(2)}, ${midN.toFixed(2)}, ${platformY})`,
    );

    // 3. Continuous moveFloor climb from rampEnd up to landing top and back down to deck
    const climbedToTop = moveFloor(rx1, rn1, rx0, rn0, platformY);
    assert.ok(
      climbedToTop !== undefined && Math.abs(climbedToTop - dockedFloorY) < 0.05,
      `${id} moveFloor climb to rampStart expected ${dockedFloorY}, got ${climbedToTop}`,
    );
    const climbedToLanding = moveFloor(
      rx0,
      rn0,
      layout.landingX,
      layout.landingNorth,
      climbedToTop,
    );
    assert.ok(
      climbedToLanding !== undefined && Math.abs(climbedToLanding - dockedFloorY) < 1e-4,
      `${id} moveFloor onto landing center expected ${dockedFloorY}, got ${climbedToLanding}`,
    );
    const descendedToRamp = moveFloor(
      layout.landingX,
      layout.landingNorth,
      rx0,
      rn0,
      climbedToLanding,
    );
    const descendedToDeck =
      descendedToRamp !== undefined ? moveFloor(rx0, rn0, rx1, rn1, descendedToRamp) : undefined;
    assert.ok(
      descendedToDeck !== undefined && Math.abs(descendedToDeck - platformY) < 0.05,
      `${id} moveFloor descent to deck expected ${platformY}, got ${descendedToDeck}`,
    );

    // 4. Both support piers block movement at deck elevation
    assert.equal(pierBoxes.length, 2, `${id} expected 2 support piers`);
    for (let pi = 0; pi < pierBoxes.length; pi++) {
      const pier = pierBoxes[pi];
      assert.equal(
        canStand(pier.x, pier.north, platformY),
        false,
        `${id} pier ${pi} at (${pier.x.toFixed(2)}, ${pier.north.toFixed(2)}) must block deck-level standing`,
      );
    }
  }
});

test('cable car ramp side guardrails and extended risers block side-entry traps at 60/120 Hz while preserving straight-on climb and Crown Hub West toe access', () => {
  const specs = getCableBoardingPlatformSpecs(transit.cablecars);
  assert.equal(specs.length, 4, 'expected 4 cable boarding platform specs');

  for (const spec of specs) {
    const { id, layout, platformY, dockedFloorY } = spec;
    const [rx0, rn0] = layout.rampStart;
    const [rx1, rn1] = layout.rampEnd;
    const dx = rx1 - rx0;
    const dn = rn1 - rn0;
    const horiz = Math.hypot(dx, dn);
    const ux = dx / horiz;
    const un = dn / horiz;
    const perpX = un;
    const perpN = -ux;

    // 1. Extended under-ramp risers close ground-level standable cavities behind the ramp toe
    for (let d = 0.08; d <= horiz; d += 0.05) {
      const x = rx1 - ux * d;
      const n = rn1 - un * d;
      assert.equal(
        canStand(x, n, platformY),
        false,
        `${id} must block deck-level standing ${d.toFixed(2)} m behind rampEnd`,
      );
    }

    // 2. Side-entry walk & run simulations at 60 Hz and 120 Hz from both sides record zero traps
    for (const side of [-1, 1]) {
      for (let d = 0.1; d < horiz; d += 0.45) {
        const tx = rx1 - ux * d;
        const tn = rn1 - un * d;
        const sx = tx + perpX * side * (layout.rampWidth * 0.5 + 0.75);
        const sn = tn + perpN * side * (layout.rampWidth * 0.5 + 0.75);
        if (!canStand(sx, sn, platformY)) continue;

        for (const diag of [-0.5, 0, 0.5]) {
          const angle = Math.atan2(-perpX * side + ux * diag, -perpN * side + un * diag);
          for (const speed of [WALK_SPEED, RUN_SPEED]) {
            for (const hz of [60, 120]) {
              let x = sx;
              let n = sn;
              let y = platformY;
              const dt = 1 / hz;
              for (let step = 0; step < hz; step++) {
                const res = resolveSlidingStep(x, n, y, angle, speed * dt);
                if (res) {
                  x = res.x;
                  n = res.north;
                  y = res.floor;
                }
                const dFromEnd = (rx1 - x) * ux + (rn1 - n) * un;
                const latDist = Math.abs((x - rx0) * perpX + (n - rn0) * perpN);
                const trappedUnderRamp =
                  dFromEnd > 0.08 &&
                  dFromEnd < horiz &&
                  latDist < layout.rampWidth * 0.5 &&
                  Math.abs(y - platformY) < 0.05;
                assert.equal(
                  trappedUnderRamp,
                  false,
                  `${id} side=${side} d=${d.toFixed(2)} diag=${diag} speed=${speed} hz=${hz} clipped under ramp at (${x.toFixed(2)}, ${n.toFixed(2)}, ${y.toFixed(2)})`,
                );
              }
            }
          }
        }
      }
    }

    // 3. Straight-on resolveSlidingStep climb and descent succeed cleanly at 60/120 Hz (walk & run)
    for (const speed of [WALK_SPEED, RUN_SPEED]) {
      for (const hz of [60, 120]) {
        const dt = 1 / hz;
        let x = rx1;
        let n = rn1;
        let y = platformY;
        for (let step = 0; step < hz * 3; step++) {
          const remX = layout.landingX - x;
          const remN = layout.landingNorth - n;
          const rem = Math.hypot(remX, remN);
          if (rem < 0.05) break;
          const res = resolveSlidingStep(
            x,
            n,
            y,
            Math.atan2(remX, remN),
            Math.min(rem, speed * dt),
          );
          assert.ok(res, `${id} stalled during straight-on climb (speed=${speed}, hz=${hz})`);
          x = res.x;
          n = res.north;
          y = res.floor;
        }
        assert.ok(
          Math.abs(y - dockedFloorY) < 0.05,
          `${id} straight-on climb expected ${dockedFloorY}, got ${y.toFixed(3)} (speed=${speed}, hz=${hz})`,
        );

        for (let step = 0; step < hz * 3; step++) {
          const remX = rx1 - x;
          const remN = rn1 - n;
          const rem = Math.hypot(remX, remN);
          if (rem < 0.05) break;
          const res = resolveSlidingStep(
            x,
            n,
            y,
            Math.atan2(remX, remN),
            Math.min(rem, speed * dt),
          );
          assert.ok(res, `${id} stalled during straight-on descent (speed=${speed}, hz=${hz})`);
          x = res.x;
          n = res.north;
          y = res.floor;
        }
        assert.ok(
          Math.abs(y - platformY) < 0.05,
          `${id} straight-on descent expected ${platformY}, got ${y.toFixed(3)} (speed=${speed}, hz=${hz})`,
        );
      }
    }
  }

  // 4. Crown Hub West (teleferico-norte:start): approach strip against district.boxes[674] stays passable
  const crownWest = specs.find((s) => s.id === 'teleferico-norte:start');
  assert.ok(crownWest, 'expected teleferico-norte:start spec');
  const enteredFromSouth = moveFloor(-28.23, 154.2, -28.23, 155.5, crownWest.platformY);
  assert.ok(
    enteredFromSouth !== undefined && Math.abs(enteredFromSouth - crownWest.platformY) < 1e-4,
    'Crown Hub West 6.5 cm approach strip must remain reachable from the south',
  );
  const enteredFromNorth = moveFloor(-28.23, 156.6, -28.23, 155.5, crownWest.platformY);
  assert.ok(
    enteredFromNorth !== undefined && Math.abs(enteredFromNorth - crownWest.platformY) < 1e-4,
    'Crown Hub West 6.5 cm approach strip must remain reachable from the north',
  );
  const climbedFromStrip = moveFloor(
    -28.23,
    155.5,
    crownWest.layout.landingX,
    crownWest.layout.landingNorth,
    enteredFromSouth,
  );
  assert.ok(
    climbedFromStrip !== undefined && Math.abs(climbedFromStrip - crownWest.dockedFloorY) < 0.05,
    'Crown Hub West climb from 6.5 cm approach strip must reach dockedFloorY',
  );

  // Sliding diagonally northwest along Crown Hub West south rail guides player to the west strip without clipping under
  let sx = -26.0;
  let sn = 154.2;
  let sy = crownWest.platformY;
  const nwAngle = Math.atan2(-0.8, 0.6);
  for (let step = 0; step < 180; step++) {
    const res = resolveSlidingStep(sx, sn, sy, nwAngle, WALK_SPEED / 60);
    if (res) {
      sx = res.x;
      sn = res.north;
      sy = res.floor;
    }
  }
  assert.ok(
    sx <= -28.2,
    `sliding along Crown Hub West south rail should guide player to ramp foot (x <= -28.20), got x=${sx.toFixed(3)}`,
  );
});

test('all four cable boarding platforms clear every static district.json box and ground cleanly on solid deck in ciudad.glb', async () => {
  const district = JSON.parse(
    fs.readFileSync(new URL('../shared/district.json', import.meta.url), 'utf8'),
  );
  const specs = getCableBoardingPlatformSpecs(district.transit.cablecars);
  assert.equal(specs.length, 4, 'expected 4 cable boarding platform specs');

  const aabbHitsDistrictBox = (a, b) =>
    a.xMin < b[1] &&
    a.xMax > b[0] &&
    a.nMin < b[3] &&
    a.nMax > b[2] &&
    a.yMin < b[5] &&
    a.yMax > b[4];

  const hasStaticDeckAt = (x, north, deckY) =>
    district.walks.some(
      (w) =>
        !w[7] &&
        x >= w[1] - 1e-6 &&
        x <= w[2] + 1e-6 &&
        north >= w[3] - 1e-6 &&
        north <= w[4] + 1e-6 &&
        Math.abs(w[5] - deckY) < 0.05,
    );

  // 1. Zero 3D AABB intersections with every entry in district.boxes (including 674, 1531, 1765, 1768, 1769, 1774, 1775)
  for (const spec of specs) {
    const parts = [
      { label: 'landing', box: spec.landingBounds },
      { label: 'ramp', box: spec.rampBounds },
      ...spec.pierBoxes.map((pier, idx) => ({ label: `pier-${idx}`, box: pier })),
    ];
    for (const part of parts) {
      for (let i = 0; i < district.boxes.length; i++) {
        assert.equal(
          aabbHitsDistrictBox(part.box, district.boxes[i]),
          false,
          `${spec.id} ${part.label} intersects district.boxes[${i}] (${JSON.stringify(district.boxes[i])})`,
        );
      }
    }

    // 2. Every landing corner and pier base sits above solid walkable deck in district.json
    const checkPoints = [
      ['landing-SW', spec.landingBounds.xMin, spec.landingBounds.nMin],
      ['landing-NW', spec.landingBounds.xMin, spec.landingBounds.nMax],
      ['landing-SE', spec.landingBounds.xMax, spec.landingBounds.nMin],
      ['landing-NE', spec.landingBounds.xMax, spec.landingBounds.nMax],
      ...spec.pierBoxes.map((p, idx) => [`pier-${idx}`, p.x, p.north]),
    ];
    for (const [label, x, north] of checkPoints) {
      assert.equal(
        hasStaticDeckAt(x, north, spec.platformY),
        true,
        `${spec.id} ${label} (${x.toFixed(2)}, ${north.toFixed(2)}) must sit above solid deck y=${spec.platformY}`,
      );
    }
  }

  // 3. Verify every landing corner and pier base sits above solid deck within elevation tolerance in ciudad.glb
  const glbBuf = fs.readFileSync(new URL('../public/assets/ciudad.glb', import.meta.url));
  const { root, dispose } = await decodeCiudadGlb(glbBuf);
  try {
    const raycaster = new THREE.Raycaster();
    const down = new THREE.Vector3(0, -1, 0);
    for (const spec of specs) {
      const checkPoints = [
        ['landing-SW', spec.landingBounds.xMin, spec.landingBounds.nMin],
        ['landing-NW', spec.landingBounds.xMin, spec.landingBounds.nMax],
        ['landing-SE', spec.landingBounds.xMax, spec.landingBounds.nMin],
        ['landing-NE', spec.landingBounds.xMax, spec.landingBounds.nMax],
        ...spec.pierBoxes.map((p, idx) => [`pier-${idx}`, p.x, p.north]),
      ];
      for (const [label, x, north] of checkPoints) {
        raycaster.set(new THREE.Vector3(x, spec.platformY + 1.5, -north), down);
        const hits = raycaster.intersectObject(root, true);
        assert.ok(
          hits.length > 0,
          `${spec.id} ${label} (${x.toFixed(2)}, ${north.toFixed(2)}) has no ciudad.glb deck underneath`,
        );
        const glbY = hits[0].point.y;
        const delta = Math.abs(glbY - spec.platformY);
        assert.ok(
          delta <= 0.25,
          `${spec.id} ${label} (${x.toFixed(2)}, ${north.toFixed(2)}) ciudad.glb deck y=${glbY.toFixed(3)} deviates by ${delta.toFixed(3)} m from deck y=${spec.platformY}`,
        );
      }
    }
  } finally {
    dispose();
  }
});

test('hud-session flushes dirty move before board, tracks transitSeq, and reconciles transit_rejected and position riding:false', () => {
  const hudSrc = fs.readFileSync(new URL('../src/hud-session.js', import.meta.url), 'utf8');
  const arrivalMatch = hudSrc.match(
    /function completePlatformArrival\([\s\S]*?\n {2}\}\n\n {2}function disembarkRider\(dest\) \{[\s\S]*?\n {2}\}/,
  );
  const boardMatch = hudSrc.match(
    /if\s*\(act\.type === 'board'\)\s*\{([\s\S]*?)\n {6}return;\n {4}\}/,
  );
  const positionTransitCasesMatch = hudSrc.match(
    /case 'position': \{[\s\S]*?case 'transit_rejected': \{[\s\S]*?\n {8}\}\n {8}case 'teleport':/,
  );
  assert.ok(arrivalMatch, 'expected completePlatformArrival and disembarkRider in hud-session.js');
  assert.ok(boardMatch, 'expected board interaction handler in hud-session.js');
  assert.ok(
    positionTransitCasesMatch,
    'expected position and transit_rejected handlers in hud-session.js',
  );

  const packetCasesBody = positionTransitCasesMatch[0].replace(/\n {8}case 'teleport':$/, '');
  const sent = [];
  const ridingCalls = [];
  let snapCount = 0;
  let envelopeResets = 0;
  let interactionChecks = 0;
  let mapSyncs = 0;

  const sandbox = {
    WebSocket: { OPEN: 1 },
    performance: { now: () => 2500 },
    quantizeMoveCoord,
    canStand: () => true,
    cancelClickToMove: () => {},
    wayfinding: { stopFollowing: () => {} },
    restoreBenchSeatReturnPose: () => false,
    moveEnvelope: {
      reset: () => {
        envelopeResets += 1;
      },
    },
    world: {
      setSitting: () => {},
      setRiding: (val) => {
        ridingCalls.push(val);
      },
      snapLocalVisuals: () => {
        snapCount += 1;
      },
      celebrate: () => {},
    },
    districtMap: {
      syncSelf: () => {
        mapSyncs += 1;
      },
    },
    playBell: () => {},
    localizeTrolley: (v) => v.name ?? v.id,
    localizeCableCar: (v) => v.name ?? v.id,
    localizeStation: (s) => s.name ?? s.id,
    t: (key) => key,
    showToast: () => {},
    updatePlace: () => {},
    checkInteractions: () => {
      interactionChecks += 1;
    },
    motion: { paused: false },
    socket: {
      readyState: 1,
      send: (payload) => sent.push(JSON.parse(payload)),
    },
    self: { x: 15.6123, north: 0.0456, floor: 0, angle: 1.2345, sitting: false },
    riding: null,
    sitting: false,
    activeBenchSeat: null,
    seatSeq: 0,
    transitSeq: 0,
    dirty: true,
    positionDirty: true,
    lastMove: 2400,
    manualSelectionId: 'old-sel',
    manualSelectionOrigin: { x: 0, north: 0 },
    lastRideMoveHintAt: 1000,
  };

  const harnessSrc = `
    ${arrivalMatch[0]}
    function activateBoard(act) {
      if (act.type === 'board') {${boardMatch[1]}
      return;
      }
    }
    function handlePacket(packet) {
      switch (packet.type) {
        ${packetCasesBody}
      }
    }
    ({
      activateBoard,
      disembarkRider,
      handlePacket,
      getState: () => ({
        self: { ...self },
        riding,
        transitSeq,
        dirty,
        positionDirty,
        lastMove,
      }),
    })
  `;

  const api = vm.runInNewContext(harnessSrc, sandbox);
  const trolley = { id: 'trolley-red', name: 'Red Trolley' };

  // 1. Boarding with dirty=true flushes quantized move BEFORE sending board with transitSeq: 1.
  api.activateBoard({
    type: 'board',
    boardable: { kind: 'trolley', vehicle: trolley, station: { id: 'trolley:central' } },
  });
  assert.equal(sent.length, 2);
  assert.deepEqual(sent[0], {
    type: 'move',
    x: quantizeMoveCoord(15.6123),
    north: quantizeMoveCoord(0.0456),
    angle: quantizeMoveCoord(1.2345),
    sitting: false,
  });
  assert.deepEqual(sent[1], {
    type: 'transit',
    mode: 'board',
    vehicle: 'trolley-red',
    transitSeq: 1,
  });
  assert.equal(api.getState().dirty, false);
  assert.equal(api.getState().transitSeq, 1);
  assert.ok(api.getState().riding);
  assert.deepEqual(ridingCalls, [true]);

  // 2. Stale transit_rejected (seq 0) is ignored while riding remains active.
  const snapsBeforeStale = snapCount;
  api.handlePacket({
    type: 'transit_rejected',
    mode: 'board',
    reason: 'out_of_range',
    x: 16.4,
    north: 0,
    floor: 0,
    riding: false,
    transitSeq: 0,
  });
  assert.ok(api.getState().riding, 'stale transit_rejected must be ignored');
  assert.equal(snapCount, snapsBeforeStale);

  // 3. Matching transit_rejected clears riding, calls world.setRiding(false), snaps pose, and updates interactions.
  const checksBeforeReject = interactionChecks;
  const resetsBeforeReject = envelopeResets;
  const syncsBeforeReject = mapSyncs;
  api.handlePacket({
    type: 'transit_rejected',
    mode: 'board',
    reason: 'out_of_range',
    x: 16.4,
    north: 0.25,
    floor: 0,
    riding: false,
    transitSeq: 1,
  });
  assert.equal(api.getState().riding, null);
  assert.deepEqual(ridingCalls, [true, false]);
  assert.equal(api.getState().self.x, 16.4);
  assert.equal(api.getState().self.north, 0.25);
  assert.equal(api.getState().self.floor, 0);
  assert.equal(snapCount, snapsBeforeStale + 1);
  assert.equal(envelopeResets, resetsBeforeReject + 1);
  assert.equal(interactionChecks, checksBeforeReject + 1);
  assert.equal(mapSyncs, syncsBeforeReject + 1);

  // 4. Re-board (transitSeq: 2), then disembarkRider sends disembark with transitSeq: 3.
  api.activateBoard({
    type: 'board',
    boardable: { kind: 'trolley', vehicle: trolley, station: { id: 'trolley:central' } },
  });
  assert.equal(api.getState().transitSeq, 2);
  api.disembarkRider({ id: 'trolley:central', name: 'Central', x: 0, north: 0, floor: 0 });
  assert.equal(api.getState().riding, null);
  assert.equal(api.getState().transitSeq, 3);
  const disembarkPacket = sent[sent.length - 1];
  assert.equal(disembarkPacket.type, 'transit');
  assert.equal(disembarkPacket.mode, 'disembark');
  assert.equal(disembarkPacket.transitSeq, 3);

  // 5. Re-board (transitSeq: 4); position packet with riding: true keeps riding, while riding: false exits riding.
  api.activateBoard({
    type: 'board',
    boardable: { kind: 'trolley', vehicle: trolley, station: { id: 'trolley:central' } },
  });
  assert.equal(api.getState().transitSeq, 4);
  const ridingCallsBeforePos = ridingCalls.length;
  api.handlePacket({ type: 'position', x: 1, north: 2, floor: 3, riding: true });
  assert.ok(api.getState().riding, 'position with riding: true must preserve local riding state');
  assert.equal(ridingCalls.length, ridingCallsBeforePos);

  const checksBeforePosExit = interactionChecks;
  api.handlePacket({ type: 'position', x: 4, north: 5, floor: 0, riding: false });
  assert.equal(api.getState().riding, null);
  assert.equal(api.getState().transitSeq, 5);
  assert.equal(ridingCalls[ridingCalls.length - 1], false);
  assert.equal(api.getState().self.x, 4);
  assert.equal(api.getState().self.north, 5);
  assert.equal(interactionChecks, checksBeforePosExit + 1);
});

test('room transit integration: flushed board succeeds, rejected board replies with transit_rejected, disembark ignores exhausted move bucket, and riding moves trigger corrections', async (t) => {
  let fakeNow = 50_000;
  t.mock.method(performance, 'now', () => fakeNow);
  const advanceClock = (ms) => {
    fakeNow += ms;
  };

  const trolley = getTransitVehicle('trolley-red');
  const plat = trolley.platforms[0];
  assert.ok(plat, 'expected trolley-red to have at least one platform');

  // Flat standable plane around the platform so we can deterministically step 16.4m -> 15.6m.
  const customCanStand = (_x, _north, floor) => Math.abs(floor - plat.floor) <= 0.1;
  const customFloorAt = () => plat.floor;
  const customMoveFloor = (_x0, _n0, _x1, _n1, f0) =>
    Math.abs(f0 - plat.floor) <= 0.1 ? plat.floor : undefined;

  const { origin } = await startRoomServer(t, {
    moveFlushIntervalMs: 1,
    teleportIntervalMs: 0,
    canStand: customCanStand,
    floorAt: customFloorAt,
    moveFloor: customMoveFloor,
  });

  const observer = await joinRoomClient(t, origin, 'Observer');
  const rider = await joinRoomClient(t, origin, 'Rider');
  await observer.nextPacket('join');

  // Teleport rider onto the trolley platform, then walk out to 16.4m (just outside 16m radius).
  rider.send({ type: 'teleport', targetType: 'transit', platformId: plat.id });
  const arrived = await rider.nextPacket('teleport');
  assert.equal(arrived.platformId, plat.id);
  await observer.nextPacket('move');

  let curX = arrived.x;
  const targetOutX = plat.x + 16.4;
  while (Math.abs(targetOutX - curX) > 1e-6) {
    advanceClock(200);
    const delta = targetOutX - curX;
    const step = Math.sign(delta) * Math.min(Math.abs(delta), 0.8);
    curX += step;
    rider.send({ type: 'move', x: curX, north: plat.north, angle: 0, sitting: false });
    await observer.nextPacket('moves');
  }

  // 1. Out-of-range board at 16.4m returns explicit transit_rejected with transitSeq and authoritative pose.
  rider.send({ type: 'transit', mode: 'board', vehicle: trolley.id, transitSeq: 1 });
  const outOfRangeReject = await rider.nextPacket('transit_rejected');
  assert.deepEqual(outOfRangeReject, {
    type: 'transit_rejected',
    mode: 'board',
    reason: 'out_of_range',
    x: curX,
    north: plat.north,
    floor: plat.floor,
    riding: false,
    transitSeq: 1,
  });

  // Invalid vehicle returns transit_rejected; omitting transitSeq preserves legacy payload without transitSeq.
  rider.send({ type: 'transit', mode: 'board', vehicle: 'nonexistent-vehicle' });
  const invalidVehicleReject = await rider.nextPacket('transit_rejected');
  assert.equal(invalidVehicleReject.mode, 'board');
  assert.equal(invalidVehicleReject.reason, 'invalid_vehicle');
  assert.equal(invalidVehicleReject.riding, false);
  assert.equal('transitSeq' in invalidVehicleReject, false);

  // Disembark while not riding returns transit_rejected with reason 'not_riding'.
  rider.send({
    type: 'transit',
    mode: 'disembark',
    x: plat.x,
    north: plat.north,
    floor: plat.floor,
    transitSeq: 2,
  });
  const notRidingReject = await rider.nextPacket('transit_rejected');
  assert.equal(notRidingReject.mode, 'disembark');
  assert.equal(notRidingReject.reason, 'not_riding');
  assert.equal(notRidingReject.transitSeq, 2);

  // 2. Flushed move from 16.4m -> 15.6m immediately followed by board succeeds cleanly with zero transit_rejected.
  advanceClock(200);
  const inRangeX = plat.x + 15.6;
  rider.send({ type: 'move', x: inRangeX, north: plat.north, angle: 0, sitting: false });
  rider.send({ type: 'transit', mode: 'board', vehicle: trolley.id, transitSeq: 3 });

  // 3. Walking move while peer.riding is truthy triggers a rate-limited position correction (riding: true).
  advanceClock(100);
  rider.send({ type: 'move', x: inRangeX - 0.5, north: plat.north, angle: 0.2, sitting: false });
  const ridingCorrection = await rider.nextPacket('position');
  assert.deepEqual(ridingCorrection, {
    type: 'position',
    x: inRangeX,
    north: plat.north,
    floor: plat.floor,
    riding: true,
  });
  assert.equal(
    rider.inbox.filter((p) => p.type === 'transit_rejected').length,
    0,
    'flushed board at 15.6m must not emit transit_rejected',
  );

  // Exhaust correction burst with rapid walking moves while riding: bounded to burst of 3.
  advanceClock(500);
  for (let i = 0; i < 6; i++) {
    rider.send({
      type: 'move',
      x: inRangeX - 0.2 * (i + 1),
      north: plat.north,
      angle: 0,
      sitting: false,
    });
  }
  const c1 = await rider.nextPacket('position');
  const c2 = await rider.nextPacket('position');
  const c3 = await rider.nextPacket('position');
  assert.equal(c1.riding, true);
  assert.equal(c2.riding, true);
  assert.equal(c3.riding, true);
  rider.send({ type: 'chat', text: 'correction-burst-barrier' });
  await rider.nextPacket('chat');
  assert.equal(
    rider.inbox.filter((p) => p.type === 'position').length,
    0,
    'riding move corrections must be rate-limited by peer.rateLimits.correction',
  );

  // 4. Exhaust peer.rateLimits.move with rapid ride packets right before disembark: disembark still succeeds!
  advanceClock(500);
  const [rx0, rn0, rf0] = trolley.sampler.getPointAt(transit.trolley.stations[0].t);
  for (let i = 0; i < 6; i++) {
    rider.send({
      type: 'transit',
      mode: 'ride',
      x: rx0,
      north: rn0,
      floor: rf0 + trolley.floorOffset,
      angle: 0.1 * (i + 1),
    });
  }
  // Immediately disembark in the same tick while peer.rateLimits.move is empty.
  rider.send({
    type: 'transit',
    mode: 'disembark',
    x: plat.x,
    north: plat.north,
    floor: plat.floor,
    angle: 0,
    transitSeq: 4,
  });
  let disembarkPos;
  for (let i = 0; i < 10; i++) {
    const pos = await rider.nextPacket('position');
    if (pos.riding === false) {
      disembarkPos = pos;
      break;
    }
  }
  assert.deepEqual(disembarkPos, {
    type: 'position',
    x: plat.x,
    north: plat.north,
    floor: plat.floor,
    riding: false,
  });

  // Subsequent walking move broadcasts normally to observer after disembark.
  observer.inbox.length = 0;
  advanceClock(200);
  const walkX = plat.x + 0.8;
  rider.send({ type: 'move', x: walkX, north: plat.north, angle: 0.4, sitting: false });
  let walkedEntry = null;
  for (let i = 0; i < 10 && !walkedEntry; i++) {
    const batch = await observer.nextPacket('moves');
    walkedEntry = batch.moves.find(
      (m) => m.id === rider.welcome.self.id && m.x === quantizeMoveCoord(walkX),
    );
  }
  assert.ok(walkedEntry, 'walking move after disembark must broadcast to remote peers');

  // 5. Exhausting peer.rateLimits.transit (burst 4) rejects the 5th board/disembark with rate_limited.
  advanceClock(2000);
  rider.inbox.length = 0;
  // 4 rapid transitions consume all 4 transit tokens: board (1), disembark (2), board (3), disembark (4).
  rider.send({ type: 'transit', mode: 'board', vehicle: trolley.id, transitSeq: 10 });
  rider.send({
    type: 'transit',
    mode: 'disembark',
    x: plat.x,
    north: plat.north,
    floor: plat.floor,
    angle: 0,
    transitSeq: 11,
  });
  rider.send({ type: 'transit', mode: 'board', vehicle: trolley.id, transitSeq: 12 });
  rider.send({
    type: 'transit',
    mode: 'disembark',
    x: plat.x,
    north: plat.north,
    floor: plat.floor,
    angle: 0,
    transitSeq: 13,
  });
  // 5th transition in the same tick is rejected with rate_limited.
  rider.send({ type: 'transit', mode: 'board', vehicle: trolley.id, transitSeq: 14 });
  const rateLimitedReject = await rider.nextPacket('transit_rejected');
  assert.equal(rateLimitedReject.mode, 'board');
  assert.equal(rateLimitedReject.reason, 'rate_limited');
  assert.equal(rateLimitedReject.riding, false);
  assert.equal(rateLimitedReject.transitSeq, 14);
});

function computeSatObbClearance(a, b) {
  const axesA = a.axes;
  const axesB = b.axes;
  const dx = b.center[0] - a.center[0];
  const dy = b.center[1] - a.center[1];
  const dz = b.center[2] - a.center[2];
  let maxSep = -Infinity;

  const testAxis = (ax, ay, az) => {
    const len = Math.hypot(ax, ay, az);
    if (len < 1e-8) return;
    const nx = ax / len;
    const ny = ay / len;
    const nz = az / len;
    const dist = Math.abs(dx * nx + dy * ny + dz * nz);
    const rA =
      a.half[0] * Math.abs(axesA[0][0] * nx + axesA[0][1] * ny + axesA[0][2] * nz) +
      a.half[1] * Math.abs(axesA[1][0] * nx + axesA[1][1] * ny + axesA[1][2] * nz) +
      a.half[2] * Math.abs(axesA[2][0] * nx + axesA[2][1] * ny + axesA[2][2] * nz);
    const rB =
      b.half[0] * Math.abs(axesB[0][0] * nx + axesB[0][1] * ny + axesB[0][2] * nz) +
      b.half[1] * Math.abs(axesB[1][0] * nx + axesB[1][1] * ny + axesB[1][2] * nz) +
      b.half[2] * Math.abs(axesB[2][0] * nx + axesB[2][1] * ny + axesB[2][2] * nz);
    const sep = dist - (rA + rB);
    if (sep > maxSep) maxSep = sep;
  };

  for (let i = 0; i < 3; i++) testAxis(axesA[i][0], axesA[i][1], axesA[i][2]);
  for (let i = 0; i < 3; i++) testAxis(axesB[i][0], axesB[i][1], axesB[i][2]);
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 3; j++) {
      const u = axesA[i];
      const v = axesB[j];
      testAxis(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]);
    }
  }
  return maxSep;
}

function makeAxisAlignedObb(label, xMin, xMax, yMin, yMax, zMin, zMax) {
  return {
    label,
    center: [(xMin + xMax) * 0.5, (yMin + yMax) * 0.5, (zMin + zMax) * 0.5],
    half: [(xMax - xMin) * 0.5, (yMax - yMin) * 0.5, (zMax - zMin) * 0.5],
    axes: [
      [1, 0, 0],
      [0, 1, 0],
      [0, 0, 1],
    ],
  };
}

function templatePartToLocalObb(part) {
  if (part.kind === 'box') {
    const q = new THREE.Quaternion();
    if (part.rotateX) q.setFromAxisAngle(new THREE.Vector3(1, 0, 0), part.rotateX);
    return {
      name: part.name,
      center: new THREE.Vector3(part.x, part.y, part.z),
      half: [part.w * 0.5, part.h * 0.5, part.d * 0.5],
      rot: new THREE.Matrix4().makeRotationFromQuaternion(q),
    };
  }
  if (part.kind === 'cylinder') {
    const r = Math.max(part.radiusTop, part.radiusBottom);
    const q = new THREE.Quaternion();
    if (part.rotateZ) q.setFromAxisAngle(new THREE.Vector3(0, 0, 1), part.rotateZ);
    return {
      name: part.name,
      center: new THREE.Vector3(part.x, part.y, part.z),
      half: [r, part.height * 0.5, r],
      rot: new THREE.Matrix4().makeRotationFromQuaternion(q),
    };
  }
  if (part.kind === 'sphere') {
    return {
      name: part.name,
      center: new THREE.Vector3(part.x, part.y, part.z),
      half: [part.radius, part.radius, part.radius],
      rot: new THREE.Matrix4(),
    };
  }
  return null;
}

function transformLocalObb(local, worldMat) {
  const center = local.center.clone().applyMatrix4(worldMat);
  const full = new THREE.Matrix4().multiplyMatrices(worldMat, local.rot);
  const ex = new THREE.Vector3();
  const ey = new THREE.Vector3();
  const ez = new THREE.Vector3();
  full.extractBasis(ex, ey, ez);
  ex.normalize();
  ey.normalize();
  ez.normalize();
  return {
    label: local.name,
    center: [center.x, center.y, center.z],
    half: local.half,
    axes: [
      [ex.x, ex.y, ex.z],
      [ey.x, ey.y, ey.z],
      [ez.x, ez.y, ez.z],
    ],
  };
}

test('SAT OBB clearance: vintage trolley clears all six trolley-infill-station decks, canopy pillars, guardrail posts, and lanterns across the full loop', () => {
  const district = JSON.parse(
    fs.readFileSync(new URL('../shared/district.json', import.meta.url), 'utf8'),
  );
  const infillStations = district.overlays.filter((o) => o.kind === 'trolley-infill-station');
  assert.equal(infillStations.length, 6, 'expected 6 trolley-infill-station overlays');

  const trolleyVehicle = getTransitVehicle('trolley-red');
  const trolleyParts = getTrolleyTemplateParts().map(templatePartToLocalObb).filter(Boolean);
  assert.ok(trolleyParts.length > 0, 'expected trolley template parts');

  const dummyObj = new THREE.Object3D();
  const SAMPLES = 2000;

  for (const def of infillStations) {
    const { x0, x1, n0, n1 } = def.deck;
    const floor = def.floor;
    const deckW = Math.max(1, x1 - x0);
    const deckD = Math.max(1, n1 - n0);
    const deckCx = (x0 + x1) * 0.5;
    const deckCz = -((n0 + n1) * 0.5);
    const canopyH = TROLLEY_INFILL_STATION_SPEC.canopyHeight;
    const insetX = Math.min(
      TROLLEY_INFILL_STATION_SPEC.maxInset,
      deckW * TROLLEY_INFILL_STATION_SPEC.insetRatio,
    );
    const insetN = Math.min(
      TROLLEY_INFILL_STATION_SPEC.maxInset,
      deckD * TROLLEY_INFILL_STATION_SPEC.insetRatio,
    );
    const px0 = x0 + insetX;
    const px1 = x1 - insetX;
    const pz0 = -(n0 + insetN);
    const pz1 = -(n1 - insetN);
    const colR =
      OVERLAY_GEOMETRY_SPECS.pillar.radiusBottom *
      TROLLEY_INFILL_STATION_SPEC.canopyColumnRadiusScale;
    const fasciaCenterY = floor + canopyH - 0.02;
    const fasciaBottomY = fasciaCenterY - 0.06;
    const lanternR = OVERLAY_GEOMETRY_SPECS.lantern.radius;
    const lanternHalfH = lanternR * 1.2;
    const canopyLanternY = fasciaBottomY - lanternHalfH - 0.008;
    const lanternInwardX = Math.min(0.38, Math.max(0, (px1 - px0) * 0.25));
    const lanternInwardZ = Math.min(0.38, Math.max(0, Math.abs(pz1 - pz0) * 0.25));

    const stationPrims = [
      makeAxisAlignedObb('deck-slab', x0, x1, floor - 0.44, floor, -n1, -n0),
      makeAxisAlignedObb(
        'deck-curb',
        x0 - 0.09,
        x1 + 0.09,
        floor - 0.12,
        floor - 0.02,
        -(n1 + 0.09),
        -(n0 - 0.09),
      ),
      makeAxisAlignedObb(
        'canopy-roof',
        x0 - 0.2,
        x1 + 0.2,
        floor + canopyH,
        floor + canopyH + 0.24,
        -(n1 + 0.2),
        -(n0 - 0.2),
      ),
      makeAxisAlignedObb(
        'canopy-fascia',
        x0 - 0.26,
        x1 + 0.26,
        fasciaCenterY - 0.06,
        fasciaCenterY + 0.06,
        -(n1 + 0.26),
        -(n0 - 0.26),
      ),
      makeAxisAlignedObb(
        'lantern-S-mid',
        deckCx - lanternR,
        deckCx + lanternR,
        canopyLanternY - lanternHalfH,
        canopyLanternY + lanternHalfH,
        pz0 - lanternR,
        pz0 + lanternR,
      ),
      makeAxisAlignedObb(
        'lantern-N-mid',
        deckCx - lanternR,
        deckCx + lanternR,
        canopyLanternY - lanternHalfH,
        canopyLanternY + lanternHalfH,
        pz1 - lanternR,
        pz1 + lanternR,
      ),
    ];

    for (const [xi, px] of [px0, px1].entries()) {
      for (const [zi, pz] of [pz0, pz1].entries()) {
        const corner = `${zi === 0 ? 'S' : 'N'}${xi === 0 ? 'W' : 'E'}`;
        stationPrims.push(
          makeAxisAlignedObb(
            `pillar-${corner}`,
            px - colR,
            px + colR,
            floor,
            floor + canopyH,
            pz - colR,
            pz + colR,
          ),
        );
        const lx = px + Math.sign(deckCx - px) * lanternInwardX;
        const lz = pz + Math.sign(deckCz - pz) * lanternInwardZ;
        stationPrims.push(
          makeAxisAlignedObb(
            `lantern-${corner}`,
            lx - lanternR,
            lx + lanternR,
            canopyLanternY - lanternHalfH,
            canopyLanternY + lanternHalfH,
            lz - lanternR,
            lz + lanternR,
          ),
        );
      }
    }

    for (const [xi, gx] of [x0 + 0.06, x1 - 0.06].entries()) {
      for (const [zi, gn] of [n0 + 0.06, n1 - 0.06].entries()) {
        const corner = `${zi === 0 ? 'S' : 'N'}${xi === 0 ? 'W' : 'E'}`;
        stationPrims.push(
          makeAxisAlignedObb(
            `guardrail-post-${corner}`,
            gx - 0.055,
            gx + 0.055,
            floor,
            floor + 1.05,
            -(gn + 0.055),
            -(gn - 0.055),
          ),
        );
      }
    }

    let minClearance = Infinity;
    let worstDetail = '';
    for (let i = 0; i < SAMPLES; i++) {
      const t = i / SAMPLES;
      const pt = trolleyVehicle.sampler.getPointAt(t);
      if (pt[0] < x0 - 10 || pt[0] > x1 + 10 || pt[1] < n0 - 10 || pt[1] > n1 + 10) {
        continue;
      }
      const tan = trolleyVehicle.sampler.getTangentAt(t);
      const tx = tan[0];
      const ty = tan[2];
      const tz = -tan[1];
      const yaw = Math.atan2(tx, tz);
      const pitch = Math.atan2(ty, Math.hypot(tx, tz));
      dummyObj.position.set(pt[0], pt[2], -pt[1]);
      dummyObj.rotation.set(-pitch, yaw, 0, 'YXZ');
      dummyObj.updateMatrix();
      for (const tp of trolleyParts) {
        const trolleyObb = transformLocalObb(tp, dummyObj.matrix);
        for (const sp of stationPrims) {
          const clearance = computeSatObbClearance(trolleyObb, sp);
          if (clearance < minClearance) {
            minClearance = clearance;
            worstDetail = `t=${t.toFixed(4)} ${tp.name} vs ${sp.label}`;
          }
        }
      }
    }

    assert.ok(
      minClearance > 0,
      `${def.id} must maintain positive SAT OBB clearance from vintage trolley, got ${minClearance.toFixed(4)} m (${worstDetail})`,
    );
  }
});

test('SAT OBB clearance and sway damping: all four cable-car terminals clear docked gondolas under static and animated poses while sway tapers smoothly at u = 0 and u = 1', () => {
  const specs = getCableBoardingPlatformSpecs(transit.cablecars);
  assert.equal(specs.length, 4, 'expected 4 cable boarding platform specs');

  const gondolaParts = getGondolaTemplateParts()
    .filter((p) => !p.carriage)
    .map(templatePartToLocalObb)
    .filter(Boolean);
  assert.ok(gondolaParts.length > 0, 'expected gondola cabin template parts');

  const scene = new THREE.Scene();
  const sys = createTransitSystem(scene);
  try {
    const gondolaInstanced = scene.children.find((obj) => obj.isInstancedMesh && obj.count === 4);
    assert.ok(gondolaInstanced, 'expected shared gondola InstancedMesh with count 4');

    const buildPlatformPrims = (spec) => {
      const { layout, dockedFloorY, slabThickness } = spec;
      const hw = layout.landingW * 0.5;
      const hd = layout.landingD * 0.5;
      const xMin = layout.landingX - hw;
      const xMax = layout.landingX + hw;
      const nMin = layout.landingNorth - hd;
      const nMax = layout.landingNorth + hd;
      const fasciaY = dockedFloorY - slabThickness * 0.38;
      return [
        makeAxisAlignedObb(
          'landing-slab',
          xMin,
          xMax,
          dockedFloorY - slabThickness,
          dockedFloorY,
          -nMax,
          -nMin,
        ),
        makeAxisAlignedObb(
          'fascia-north',
          layout.landingX - (layout.landingW + 0.06) * 0.5,
          layout.landingX + (layout.landingW + 0.06) * 0.5,
          fasciaY - 0.035,
          fasciaY + 0.035,
          -(nMax + 0.03),
          -(nMax - 0.01),
        ),
        makeAxisAlignedObb(
          'fascia-south',
          layout.landingX - (layout.landingW + 0.06) * 0.5,
          layout.landingX + (layout.landingW + 0.06) * 0.5,
          fasciaY - 0.035,
          fasciaY + 0.035,
          -(nMin + 0.01),
          -(nMin - 0.03),
        ),
        makeAxisAlignedObb(
          'fascia-east',
          xMax - 0.01,
          xMax + 0.03,
          fasciaY - 0.035,
          fasciaY + 0.035,
          -(layout.landingNorth + (layout.landingD + 0.06) * 0.5),
          -(layout.landingNorth - (layout.landingD + 0.06) * 0.5),
        ),
        makeAxisAlignedObb(
          'fascia-west',
          xMin - 0.03,
          xMin + 0.01,
          fasciaY - 0.035,
          fasciaY + 0.035,
          -(layout.landingNorth + (layout.landingD + 0.06) * 0.5),
          -(layout.landingNorth - (layout.landingD + 0.06) * 0.5),
        ),
      ];
    };

    const dummyObj = new THREE.Object3D();
    const animatedMatrix = new THREE.Matrix4();
    const tiltRadFromMatrix = (mat) => Math.acos(THREE.MathUtils.clamp(mat.elements[5], -1, 1));

    // Docked simulation times and sharedInstance indices for each terminal:
    // t = 0: teleferico-norte-0 (idx 0) at start (u=0), teleferico-norte-1 (idx 1) at end (u=1)
    // t = CABLE_CYCLE * 0.5 (26s): teleferico-este-0 (idx 2) at end (u=1) or start (u=0)
    const terminalChecks = [
      { id: 'teleferico-norte:start', lineId: 'teleferico-norte', endKey: 'start', simTime: 0 },
      { id: 'teleferico-norte:end', lineId: 'teleferico-norte', endKey: 'end', simTime: 0 },
      {
        id: 'teleferico-este:start',
        lineId: 'teleferico-este',
        endKey: 'start',
        simTime: CABLE_CYCLE * 0.5,
      },
      {
        id: 'teleferico-este:end',
        lineId: 'teleferico-este',
        endKey: 'end',
        simTime: CABLE_CYCLE * 0.5,
      },
    ];

    for (const check of terminalChecks) {
      const spec = specs.find((s) => s.id === check.id);
      assert.ok(spec, `expected platform spec for ${check.id}`);
      const platPrims = buildPlatformPrims(spec);

      // 1. Static docked pose (zero sway) at u = 0 or u = 1
      const u = check.endKey === 'start' ? 0 : 1;
      const vehicle = getTransitVehicle(`${check.lineId}-0`);
      const pt = vehicle.sampler.getPointAt(u);
      const tan = vehicle.sampler.getTangentAt(u);
      const yaw = Math.atan2(tan[0], -tan[1]);
      dummyObj.position.set(pt[0], pt[2], -pt[1]);
      dummyObj.rotation.set(0, yaw, 0, 'XYZ');
      dummyObj.updateMatrix();

      let minStaticClear = Infinity;
      let worstStatic = '';
      for (const gp of gondolaParts) {
        const obb = transformLocalObb(gp, dummyObj.matrix);
        for (const pp of platPrims) {
          const c = computeSatObbClearance(obb, pp);
          if (c < minStaticClear) {
            minStaticClear = c;
            worstStatic = `${gp.name} vs ${pp.label}`;
          }
        }
      }
      assert.ok(
        minStaticClear > 0,
        `${check.id} static docked gondola must clear slab and fascia, got ${(minStaticClear * 100).toFixed(2)} cm (${worstStatic})`,
      );

      // 2. Animated docked poses across multiple swayTime values
      const line = transit.cablecars.find((l) => l.id === check.lineId);
      const termPos = line[check.endKey].platform;
      for (const swayTime of [0, 1.1, 2.3, 3.7, 5.2]) {
        sys.update(check.simTime, 0.016, null, swayTime, true);
        const match = sys
          .nearestBoardable(termPos[0], termPos[1], termPos[2])
          .find((m) => m.lineId === check.lineId && m.boardable);
        assert.ok(match, `expected boardable docked gondola at ${check.id} (t=${check.simTime})`);
        gondolaInstanced.getMatrixAt(match.vehicle.sharedIndex, animatedMatrix);
        const dockedTilt = tiltRadFromMatrix(animatedMatrix);
        assert.ok(
          dockedTilt < 1e-6,
          `${check.id} docked gondola sway must be damped to 0 at swayTime=${swayTime}, got tilt=${dockedTilt}`,
        );

        let minAnimClear = Infinity;
        let worstAnim = '';
        for (const gp of gondolaParts) {
          const obb = transformLocalObb(gp, animatedMatrix);
          for (const pp of platPrims) {
            const c = computeSatObbClearance(obb, pp);
            if (c < minAnimClear) {
              minAnimClear = c;
              worstAnim = `${gp.name} vs ${pp.label}`;
            }
          }
        }
        assert.ok(
          minAnimClear > 0,
          `${check.id} animated docked gondola (swayTime=${swayTime}) must clear slab and fascia, got ${(minAnimClear * 100).toFixed(2)} cm (${worstAnim})`,
        );
      }
    }

    // 3. Verify smooth sway ramp-up near departure and full sway amplitude mid-span (u = 0.5)
    const testSwayTime = 1.1; // non-zero sin and cos
    sys.update(0, 0.016, null, testSwayTime, true);
    gondolaInstanced.getMatrixAt(0, animatedMatrix);
    const dockedMag = tiltRadFromMatrix(animatedMatrix);
    assert.ok(dockedMag < 1e-6, `docked gondola sway magnitude must be 0, got ${dockedMag}`);

    // Mid-span for teleferico-norte-0 at t = CABLE_CYCLE * 0.5 (u = 0.5)
    sys.update(CABLE_CYCLE * 0.5, 0.016, null, testSwayTime, true);
    gondolaInstanced.getMatrixAt(0, animatedMatrix);
    const midMag = tiltRadFromMatrix(animatedMatrix);
    const midTan = getTransitVehicle('teleferico-norte-0').sampler.getTangentAt(0.5);
    const midYaw = Math.atan2(midTan[0], -midTan[1]);
    const expectedMidMat = new THREE.Matrix4().makeRotationFromEuler(
      new THREE.Euler(
        Math.sin(testSwayTime * 1.4) * 0.025,
        midYaw,
        Math.cos(testSwayTime * 1.15) * 0.032,
        'XYZ',
      ),
    );
    const expectedMidMag = tiltRadFromMatrix(expectedMidMat);
    assert.ok(
      Math.abs(midMag - expectedMidMag) < 1e-6,
      `mid-span gondola must keep full sway amplitude (${expectedMidMag.toFixed(5)}), got ${midMag.toFixed(5)}`,
    );

    // Near-terminal transition (teleferico-norte-0 leaving start around raw ~ 0.17 => u ~ 0.03)
    sys.update(CABLE_CYCLE * 0.17, 0.016, null, testSwayTime, true);
    gondolaInstanced.getMatrixAt(0, animatedMatrix);
    const transitionMag = tiltRadFromMatrix(animatedMatrix);
    assert.ok(
      transitionMag > 1e-4 && transitionMag < midMag,
      `near-terminal gondola sway must smoothly taper between 0 and mid-span (${midMag.toFixed(5)}), got ${transitionMag.toFixed(5)}`,
    );
  } finally {
    sys.dispose();
  }
});
