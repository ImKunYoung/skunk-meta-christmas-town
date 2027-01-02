import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import draco3d from 'draco3dgltf';
import * as THREE from 'three';
import { getNodeInstanceTransforms } from '../scripts/optimize-city-glb.js';
import district from '../shared/district.json' with { type: 'json' };
import { buildExpansionOverlays } from '../src/expansion-overlays.js';

const rootDir = new URL('../', import.meta.url);
const MAX_GROUNDING_GAP_M = 0.05;

async function decodeCiudadSceneForRaycast({ excludeBenchMesh = true } = {}) {
  const buf = readFileSync(new URL('public/assets/ciudad.glb', rootDir));
  const jsonLen = buf.readUInt32LE(12);
  const gltf = JSON.parse(buf.subarray(20, 20 + jsonLen).toString('utf8'));
  const binChunk = buf.subarray(20 + jsonLen + 8);

  const decModule = await draco3d.createDecoderModule({});
  const decoder = new decModule.Decoder();

  function decodePrim(prim) {
    const ext = prim.extensions?.KHR_draco_mesh_compression;
    assert.ok(ext, 'expected KHR_draco_mesh_compression on ciudad.glb primitive');
    const bv = gltf.bufferViews[ext.bufferView];
    const data = new Int8Array(
      binChunk.buffer,
      binChunk.byteOffset + (bv.byteOffset || 0),
      bv.byteLength,
    );
    const dbuf = new decModule.DecoderBuffer();
    dbuf.Init(data, data.length);
    const mesh = new decModule.Mesh();
    const status = decoder.DecodeBufferToMesh(dbuf, mesh);
    assert.ok(status.ok(), `Draco decode failed: ${status.error_msg()}`);

    const numPoints = mesh.num_points();
    const numFaces = mesh.num_faces();
    const posAttr = decoder.GetAttributeByUniqueId(mesh, ext.attributes.POSITION);
    const posData = new decModule.DracoFloat32Array();
    decoder.GetAttributeFloatForAllPoints(mesh, posAttr, posData);
    const pos = new Float32Array(numPoints * 3);
    for (let i = 0; i < numPoints * 3; i += 1) pos[i] = posData.GetValue(i);

    const idx = new Uint32Array(numFaces * 3);
    const ia = new decModule.DracoInt32Array();
    for (let i = 0; i < numFaces; i += 1) {
      decoder.GetFaceFromMesh(mesh, i, ia);
      idx[i * 3] = ia.GetValue(0);
      idx[i * 3 + 1] = ia.GetValue(1);
      idx[i * 3 + 2] = ia.GetValue(2);
    }

    decModule.destroy(ia);
    decModule.destroy(posData);
    decModule.destroy(mesh);
    decModule.destroy(dbuf);

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setIndex(new THREE.BufferAttribute(idx, 1));
    geo.computeBoundingBox();
    geo.computeBoundingSphere();
    return geo;
  }

  const meshGeos = gltf.meshes.map((m) => m.primitives.map(decodePrim));
  decModule.destroy(decoder);

  const mat = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
  const root = new THREE.Group();

  const instMat = new THREE.Matrix4();
  const instPos = new THREE.Vector3();
  const instQuat = new THREE.Quaternion();
  const instScale = new THREE.Vector3();

  function addNode(idx, parent) {
    const def = gltf.nodes[idx];
    const obj = new THREE.Group();
    if (def.matrix) {
      obj.applyMatrix4(new THREE.Matrix4().fromArray(def.matrix));
    } else {
      if (def.translation) obj.position.fromArray(def.translation);
      if (def.rotation) obj.quaternion.fromArray(def.rotation);
      if (def.scale) obj.scale.fromArray(def.scale);
    }
    if (def.mesh !== undefined && !(excludeBenchMesh && def.mesh === 6)) {
      const instTransforms = getNodeInstanceTransforms(gltf, binChunk, def);
      if (instTransforms) {
        for (const geo of meshGeos[def.mesh]) {
          const mesh = new THREE.InstancedMesh(geo, mat, instTransforms.length);
          mesh.userData.meshIdx = def.mesh;
          for (let i = 0; i < instTransforms.length; i += 1) {
            const tr = instTransforms[i];
            if (tr.translation) instPos.fromArray(tr.translation);
            else instPos.set(0, 0, 0);
            if (tr.rotation) instQuat.fromArray(tr.rotation);
            else instQuat.set(0, 0, 0, 1);
            if (tr.scale) instScale.fromArray(tr.scale);
            else instScale.set(1, 1, 1);
            mesh.setMatrixAt(i, instMat.compose(instPos, instQuat, instScale));
          }
          mesh.instanceMatrix.needsUpdate = true;
          obj.add(mesh);
        }
      } else {
        for (const geo of meshGeos[def.mesh]) {
          const mesh = new THREE.Mesh(geo, mat);
          mesh.userData.meshIdx = def.mesh;
          obj.add(mesh);
        }
      }
    }
    for (const childIdx of def.children ?? []) {
      addNode(childIdx, obj);
    }
    parent.add(obj);
  }

  for (const nodeIdx of gltf.scenes[gltf.scene ?? 0].nodes ?? []) {
    addNode(nodeIdx, root);
  }
  root.updateMatrixWorld(true);

  return {
    root,
    dispose() {
      for (const geos of meshGeos) {
        for (const geo of geos) geo.dispose();
      }
      mat.dispose();
    },
  };
}

function raycastUpwardSurfaceY(root, x, startY, z) {
  const raycaster = new THREE.Raycaster(
    new THREE.Vector3(x, startY, z),
    new THREE.Vector3(0, -1, 0),
  );
  const hits = raycaster.intersectObject(root, true);
  const normalMat = new THREE.Matrix3();
  for (const hit of hits) {
    if (!hit.face) continue;
    const worldNormal = hit.face.normal
      .clone()
      .applyMatrix3(normalMat.getNormalMatrix(hit.object.matrixWorld))
      .normalize();
    if (worldNormal.y > 0.5) {
      return hit.point.y;
    }
  }
  return null;
}

function extractBucketBounds(built) {
  const mat = new THREE.Matrix4();
  const pos = new THREE.Vector3();
  const quat = new THREE.Quaternion();
  const scale = new THREE.Vector3();
  const out = [];
  for (const mesh of built.group.children) {
    if (!mesh.isBatchedMesh || mesh.name.endsWith('_far')) continue;
    const matHex = mesh.material.color.getHex();
    const isLantern = mesh.material.emissiveIntensity === 1.25;
    const isTrim = !isLantern && mesh.material.emissive.getHex() === 0x3a2040;
    const bucketKind = isLantern
      ? 'lantern'
      : isTrim
        ? 'trim'
        : matHex === 0x3b2854
          ? 'stone'
          : 'iron';
    for (let i = 0; i < mesh.instanceCount; i += 1) {
      mesh.getMatrixAt(i, mat);
      mat.decompose(pos, quat, scale);
      out.push({
        bucketKind,
        pos: pos.clone(),
        scale: scale.clone(),
        matrix: mat.clone(),
      });
    }
  }
  return out;
}

test('all trolley-infill-station piers, lower-city-lantern-pavilion pillars, and alley-17-1 bench are grounded against ciudad.glb', async () => {
  const { root, dispose } = await decodeCiudadSceneForRaycast({ excludeBenchMesh: true });
  try {
    // 1. All 6 trolley-infill-station overlays (all viaduct & tower piers)
    const stations = district.overlays.filter((o) => o.kind === 'trolley-infill-station');
    assert.equal(stations.length, 6, 'expected 6 trolley-infill-station overlays');

    for (const def of stations) {
      const scene = new THREE.Scene();
      const built = buildExpansionOverlays(scene, [def]);
      const items = extractBucketBounds(built);
      built.dispose();

      const deck = def.deck;
      const deckW = Math.max(1, deck.x1 - deck.x0);
      const deckD = Math.max(1, deck.n1 - deck.n0);
      const insetX = Math.min(0.6, deckW * 0.12);
      const insetN = Math.min(0.6, deckD * 0.12);
      const pierCoords = [];
      for (const px of [deck.x0 + insetX, deck.x1 - insetX]) {
        for (const pz of [-(deck.n0 + insetN), -(deck.n1 - insetN)]) {
          pierCoords.push({ label: 'viaduct', x: px, z: pz });
        }
      }
      if (def.towerBounds) {
        const [tx0, tx1, tn0, tn1] = def.towerBounds;
        for (const tx of [tx0 + 0.16, tx1 - 0.16]) {
          for (const tz of [-(tn0 + 0.16), -(tn1 - 0.16)]) {
            pierCoords.push({ label: 'tower', x: tx, z: tz });
          }
        }
      }

      for (const pier of pierCoords) {
        // Find the lowest stone pillar instance at (pier.x, pier.z)
        const matching = items.filter(
          (it) =>
            it.bucketKind === 'stone' &&
            Math.hypot(it.pos.x - pier.x, it.pos.z - pier.z) < 0.05 &&
            it.pos.y < def.floor,
        );
        assert.ok(
          matching.length > 0,
          `${def.id} ${pier.label} pier at (${pier.x.toFixed(2)}, ${pier.z.toFixed(2)}) missing stone pillar`,
        );
        const lowestBottomY = Math.min(...matching.map((it) => it.pos.y - it.scale.y * 1.8));
        const surfaceY = raycastUpwardSurfaceY(root, pier.x, def.groundFloor + 0.5, pier.z);
        assert.ok(
          surfaceY !== null,
          `${def.id} ${pier.label} pier at (${pier.x.toFixed(2)}, ${pier.z.toFixed(2)}) found no upward surface`,
        );
        const gap = lowestBottomY - surfaceY;
        assert.ok(
          gap <= MAX_GROUNDING_GAP_M,
          `${def.id} ${pier.label} pier at (${pier.x.toFixed(2)}, ${pier.z.toFixed(2)}) floats by ${gap.toFixed(3)}m (bottom=${lowestBottomY.toFixed(3)}, ground=${surfaceY.toFixed(3)})`,
        );
      }
    }

    // 2. lower-city-lantern-pavilion 4 corner pillars
    const lowerPav = district.overlays.find((o) => o.id === 'lower-city-lantern-pavilion');
    assert.ok(lowerPav, 'expected lower-city-lantern-pavilion');
    {
      const scene = new THREE.Scene();
      const built = buildExpansionOverlays(scene, [lowerPav]);
      const items = extractBucketBounds(built);
      built.dispose();

      const z = -lowerPav.north;
      for (let i = 0; i < 4; i += 1) {
        const angle = (i * Math.PI) / 2 + Math.PI / 4;
        const px = lowerPav.x + Math.cos(angle) * lowerPav.radius;
        const pz = z + Math.sin(angle) * lowerPav.radius;
        const underPiers = items.filter(
          (it) =>
            it.bucketKind === 'stone' &&
            Math.hypot(it.pos.x - px, it.pos.z - pz) < 0.05 &&
            it.pos.y < lowerPav.floor,
        );
        assert.equal(
          underPiers.length,
          1,
          `lower-city-lantern-pavilion corner[${i}] expected 1 under-pier`,
        );
        const bottomY = underPiers[0].pos.y - underPiers[0].scale.y * 1.8;
        const surfaceY = raycastUpwardSurfaceY(root, px, lowerPav.floor + 0.5, pz);
        assert.ok(surfaceY !== null, `lower-city-lantern-pavilion corner[${i}] missing ground hit`);
        const gap = bottomY - surfaceY;
        assert.ok(
          gap <= MAX_GROUNDING_GAP_M,
          `lower-city-lantern-pavilion corner[${i}] floats by ${gap.toFixed(3)}m (bottom=${bottomY.toFixed(3)}, ground=${surfaceY.toFixed(3)})`,
        );
      }
    }

    // 3. Static bench alley-17-1 (and all alley benches) raycasted from floor + 0.15m
    const alley17 = district.benches.find((b) => b.id === 'alley-17-1');
    assert.ok(alley17, 'expected alley-17-1 bench in shared/district.json');
    const alley17SurfaceY = raycastUpwardSurfaceY(
      root,
      alley17.x,
      alley17.floor + 0.15,
      -alley17.north,
    );
    assert.ok(
      alley17SurfaceY !== null,
      'expected upward-facing Puente de Cristal deck hit under alley-17-1',
    );
    const alley17Gap = Math.abs(alley17.floor - alley17SurfaceY);
    assert.ok(
      alley17Gap <= MAX_GROUNDING_GAP_M,
      `alley-17-1 must sit flush on Puente de Cristal deck (floor=${alley17.floor}, surface=${alley17SurfaceY.toFixed(4)}, gap=${alley17Gap.toFixed(4)}m)`,
    );

    for (const bench of district.benches.filter((b) => b.id.startsWith('alley-'))) {
      const surfaceY = raycastUpwardSurfaceY(root, bench.x, bench.floor + 0.15, -bench.north);
      assert.ok(surfaceY !== null, `${bench.id} missing upward road surface hit`);
      const floatGap = bench.floor - surfaceY;
      assert.ok(
        floatGap <= MAX_GROUNDING_GAP_M,
        `${bench.id} floats ${floatGap.toFixed(4)}m above road deck (floor=${bench.floor}, surface=${surfaceY.toFixed(4)})`,
      );
    }
  } finally {
    dispose();
  }
});

test('plaza-kiosk, lantern-pavilion, and cafe-terrace builders have zero detached sub-parts', () => {
  // 1. plaza-kiosk: 4 corner columns join counter top (floor + 1.1) to roof bottom (floor + 2.0)
  for (const kiosk of district.overlays.filter((o) => o.kind === 'plaza-kiosk')) {
    const scene = new THREE.Scene();
    const built = buildExpansionOverlays(scene, [kiosk]);
    const items = extractBucketBounds(built);
    built.dispose();

    const stoneItems = items.filter((it) => it.bucketKind === 'stone');
    assert.equal(stoneItems.length, 5, `${kiosk.id} expected 1 counter base + 4 corner columns`);
    const columns = stoneItems.slice(1);
    for (let i = 0; i < columns.length; i += 1) {
      const colBottom = columns[i].pos.y - columns[i].scale.y * 1.8;
      const colTop = columns[i].pos.y + columns[i].scale.y * 1.8;
      assert.ok(
        colBottom <= kiosk.floor + 1.1,
        `${kiosk.id} column[${i}] bottom (${colBottom.toFixed(3)}) must seat into counter top (${(kiosk.floor + 1.1).toFixed(3)})`,
      );
      assert.ok(
        colTop >= kiosk.floor + 2.0,
        `${kiosk.id} column[${i}] top (${colTop.toFixed(3)}) must reach roof bottom (${(kiosk.floor + 2.0).toFixed(3)})`,
      );
    }
  }

  // 2. lantern-pavilion: every lantern lies directly beneath a square perimeter beam with a cord joining lantern top to beam underside
  for (const pav of district.overlays.filter((o) => o.kind === 'lantern-pavilion')) {
    const scene = new THREE.Scene();
    const built = buildExpansionOverlays(scene, [pav]);
    const items = extractBucketBounds(built);
    built.dispose();

    const lanterns = items.filter((it) => it.bucketKind === 'lantern');
    const cords = items.filter(
      (it) =>
        it.bucketKind === 'stone' &&
        Math.abs(it.scale.x - 0.04) < 1e-4 &&
        Math.abs(it.scale.y - 0.24) < 1e-4,
    );
    assert.equal(cords.length, lanterns.length, `${pav.id} expected 1 cord per lantern`);

    const halfSpan = pav.radius * Math.SQRT1_2;
    const z = -pav.north;
    for (let i = 0; i < lanterns.length; i += 1) {
      const l = lanterns[i];
      const dx = Math.abs(l.pos.x - pav.x);
      const dz = Math.abs(l.pos.z - z);
      const onBeam = Math.abs(dx - halfSpan) < 1e-4 || Math.abs(dz - halfSpan) < 1e-4;
      assert.ok(
        onBeam && dx <= halfSpan + 1e-4 && dz <= halfSpan + 1e-4,
        `${pav.id} lantern[${i}] at (${l.pos.x.toFixed(3)}, ${l.pos.z.toFixed(3)}) must sit directly beneath a perimeter beam`,
      );

      const cord = cords.find((c) => Math.hypot(c.pos.x - l.pos.x, c.pos.z - l.pos.z) < 1e-4);
      assert.ok(cord, `${pav.id} lantern[${i}] missing suspension cord`);
      const lanternTop = l.pos.y + 0.24 * l.scale.y;
      const beamBottom = pav.floor + 3.47;
      const cordBottom = cord.pos.y - cord.scale.y * 0.5;
      const cordTop = cord.pos.y + cord.scale.y * 0.5;
      assert.ok(
        cordBottom <= lanternTop + 1e-4 && cordTop >= beamBottom - 1e-4,
        `${pav.id} cord[${i}] [${cordBottom.toFixed(3)}, ${cordTop.toFixed(3)}] must bridge lantern top (${lanternTop.toFixed(3)}) to beam underside (${beamBottom.toFixed(3)})`,
      );
    }
  }

  // 3. cafe-terrace: tabletop bottom seats onto pedestal top (floor + 0.72) with zero gap
  for (const cafe of district.overlays.filter((o) => o.kind === 'cafe-terrace')) {
    const scene = new THREE.Scene();
    const built = buildExpansionOverlays(scene, [cafe]);
    const items = extractBucketBounds(built);
    built.dispose();

    const trimItems = items.filter((it) => it.bucketKind === 'trim');
    // 4 beams + 2 tables
    const tables = trimItems.slice(4);
    assert.equal(tables.length, 2, `${cafe.id} expected 2 cafe tables`);
    for (let i = 0; i < tables.length; i += 1) {
      const tableBottom = tables[i].pos.y - 0.04; // CylinderGeometry height 0.08
      const pedestalTop = cafe.floor + 0.72;
      assert.ok(
        tableBottom <= pedestalTop + 1e-6,
        `${cafe.id} table[${i}] bottom (${tableBottom.toFixed(3)}) floats above pedestal top (${pedestalTop.toFixed(3)})`,
      );
    }
  }
});
