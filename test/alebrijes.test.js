import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import * as THREE from 'three';
import district from '../shared/district.json' with { type: 'json' };
import { clipCameraSegment, regionAt } from '../shared/navigation.js';
import { isEnclosedLocation } from '../shared/navigation-shared.js';
import { ARCHETYPE_PROFILES, createSoaringAlebrijes } from '../src/alebrijes.js';
import { resolveAlebrijeGroundPoint } from '../src/district-map.js';
import { localizeAlebrije } from '../src/i18n-core.js';
import { resolveResidentParentDistrict } from '../src/journal.js';
import { worldCounts } from './helpers/world-manifest.js';

function collectBatches(scene) {
  const instancedMeshes = [];
  const pointsList = [];
  let uninstancedMeshes = 0;
  let groups = 0;

  scene.traverse((obj) => {
    if (obj === scene) return;
    if (obj.isInstancedMesh) {
      instancedMeshes.push(obj);
    } else if (obj.isPoints) {
      pointsList.push(obj);
    } else if (obj.isMesh) {
      uninstancedMeshes += 1;
    } else if (obj.isGroup) {
      groups += 1;
    }
  });

  return { instancedMeshes, pointsList, uninstancedMeshes, groups };
}

test('createSoaringAlebrijes builds 3 InstancedMesh batches, 2 shared materials, 3 geometries, and 1 stardust Points batch', () => {
  const scene = new THREE.Scene();
  createSoaringAlebrijes(scene);

  const { instancedMeshes, pointsList, uninstancedMeshes, groups } = collectBatches(scene);
  assert.equal(instancedMeshes.length, 3, 'expected exactly 3 InstancedMesh batches');
  assert.equal(pointsList.length, 1, 'expected exactly 1 stardust THREE.Points draw call');
  assert.equal(uninstancedMeshes, 0, 'expected 0 uninstanced THREE.Mesh objects');
  assert.equal(groups, 0, 'expected 0 THREE.Group objects');

  const counts = instancedMeshes.map((m) => m.count).sort((a, b) => a - b);
  assert.deepEqual(
    counts,
    [worldCounts.alebrijes, worldCounts.alebrijes, worldCounts.alebrijes * 2],
    `expected ${worldCounts.alebrijes} bodies, ${worldCounts.alebrijes} tails, and ${worldCounts.alebrijes * 2} wings`,
  );

  const uniqueGeometries = new Set(instancedMeshes.map((m) => m.geometry));
  const uniqueMaterials = new Set(instancedMeshes.map((m) => m.material));
  assert.equal(uniqueGeometries.size, 3, 'expected 3 shared geometries');
  assert.equal(uniqueMaterials.size, 2, 'expected 2 shared materials');

  const intensities = [...uniqueMaterials]
    .map((mat) => {
      assert.equal(mat.isMeshStandardMaterial, true);
      assert.equal(mat.color.getHex(), 0xffffff);
      assert.equal(mat.emissive.getHex(), 0xffffff);
      assert.equal(mat.roughness, 1.0);
      assert.ok(mat.map instanceof THREE.DataTexture);
      assert.ok(mat.roughnessMap instanceof THREE.DataTexture);
      assert.ok(mat.bumpMap instanceof THREE.DataTexture);
      assert.ok(mat.bumpScale > 0);
      assert.ok(mat.emissiveMap instanceof THREE.DataTexture);
      return mat.emissiveIntensity;
    })
    .sort((a, b) => a - b);
  assert.deepEqual(intensities, [1.25, 1.4]);

  for (const batch of instancedMeshes) {
    assert.equal(batch.frustumCulled, false);
    assert.equal(batch.matrixAutoUpdate, false);
    assert.equal(batch.instanceMatrix.usage, THREE.DynamicDrawUsage);
    assert.ok(batch.instanceColor, 'expected per-instance color buffer');
    assert.equal(batch.instanceColor.count, batch.count);
  }
});

test('shared alebrije materials attach deterministic folk-art PBR and selective emissive DataTextures and dispose them cleanly', () => {
  assert.equal(typeof globalThis.document, 'undefined', 'must run without DOM/canvas polyfill');

  const sceneA = new THREE.Scene();
  const alebrijesA = createSoaringAlebrijes(sceneA);
  const batchesA = collectBatches(sceneA).instancedMeshes;
  const bodyMatA = batchesA.find(
    (m) => m.count === worldCounts.alebrijes && m.material.emissiveIntensity === 1.25,
  )?.material;
  const wingMatA = batchesA.find((m) => m.count === worldCounts.alebrijes * 2)?.material;
  const tailMatA = batchesA.find(
    (m) => m.count === worldCounts.alebrijes && m.material.emissiveIntensity === 1.4,
  )?.material;

  assert.ok(bodyMatA && wingMatA && tailMatA);
  assert.equal(wingMatA, tailMatA, 'wings and tails must share the secondary alebrije material');
  assert.notEqual(bodyMatA, wingMatA, 'body and wing/tail materials must be distinct');

  const slots = [
    ['map', THREE.SRGBColorSpace],
    ['roughnessMap', THREE.NoColorSpace],
    ['bumpMap', THREE.NoColorSpace],
    ['emissiveMap', THREE.NoColorSpace],
  ];

  const allTextures = [];
  for (const [label, mat] of [
    ['body', bodyMatA],
    ['wing', wingMatA],
  ]) {
    assert.equal(
      mat.roughness,
      1.0,
      `${label} roughness must be 1.0 so roughnessMap drives full range`,
    );
    assert.ok(
      mat.bumpScale > 0 && mat.bumpScale <= 0.1,
      `${label} bumpScale must be subtle positive`,
    );

    for (const [slot, expectedColorSpace] of slots) {
      const tex = mat[slot];
      assert.ok(tex instanceof THREE.DataTexture, `${label}.${slot} must be a THREE.DataTexture`);
      allTextures.push(tex);
      assert.equal(tex.colorSpace, expectedColorSpace, `${label}.${slot} colorSpace mismatch`);
      assert.equal(
        tex.wrapS,
        THREE.RepeatWrapping,
        `${label}.${slot} wrapS must be RepeatWrapping`,
      );
      assert.equal(
        tex.wrapT,
        THREE.RepeatWrapping,
        `${label}.${slot} wrapT must be RepeatWrapping`,
      );
      assert.equal(tex.generateMipmaps, true, `${label}.${slot} must enable mipmaps`);
      assert.equal(
        tex.minFilter,
        THREE.LinearMipmapLinearFilter,
        `${label}.${slot} minFilter must be LinearMipmapLinearFilter`,
      );
      assert.equal(
        tex.magFilter,
        THREE.LinearFilter,
        `${label}.${slot} magFilter must be LinearFilter`,
      );

      const { data, width, height } = tex.image;
      assert.ok(width >= 64 && height >= 64, `${label}.${slot} dimensions must be >= 64`);
      assert.equal(data.length, width * height * 4, `${label}.${slot} must be RGBA byte buffer`);

      let minV = 255;
      let maxV = 0;
      let zeroCount = 0;
      const totalPixels = width * height;
      for (let i = 0; i < data.length; i += 4) {
        const v = data[i];
        if (v < minV) minV = v;
        if (v > maxV) maxV = v;
        if (v === 0) zeroCount += 1;
      }
      assert.ok(
        maxV - minV >= 40,
        `${label}.${slot} must have non-flat procedural contrast (${minV}..${maxV})`,
      );

      if (slot === 'emissiveMap') {
        const darkFraction = zeroCount / totalPixels;
        assert.ok(
          darkFraction >= 0.55,
          `${label}.emissiveMap must keep majority of base hide dark (got ${(darkFraction * 100).toFixed(1)}% zero)`,
        );
        assert.ok(
          maxV >= 200,
          `${label}.emissiveMap must contain bright luminous folk-art markings (max=${maxV})`,
        );
      } else if (slot === 'roughnessMap') {
        assert.ok(
          minV <= 85 && maxV >= 170,
          `${label}.roughnessMap must span matte-to-lacquer range (${minV}..${maxV})`,
        );
      }
    }
  }

  assert.equal(
    new Set(allTextures).size,
    8,
    'expected 8 distinct procedural DataTextures (4 body + 4 wing/tail)',
  );
  for (const tex of allTextures) {
    assert.equal(tex.anisotropy, 1, 'default anisotropy must stay 1 when no option is provided');
  }

  // Determinism check across independent flock instances
  const sceneB = new THREE.Scene();
  const alebrijesB = createSoaringAlebrijes(sceneB);
  const batchesB = collectBatches(sceneB).instancedMeshes;
  const bodyMatB = batchesB.find(
    (m) => m.count === worldCounts.alebrijes && m.material.emissiveIntensity === 1.25,
  )?.material;
  const wingMatB = batchesB.find((m) => m.count === worldCounts.alebrijes * 2)?.material;

  for (const [slot] of slots) {
    assert.deepEqual(
      bodyMatA[slot].image.data,
      bodyMatB[slot].image.data,
      `body.${slot} must be deterministic across instances`,
    );
    assert.deepEqual(
      wingMatA[slot].image.data,
      wingMatB[slot].image.data,
      `wing.${slot} must be deterministic across instances`,
    );
    assert.notDeepEqual(
      bodyMatA[slot].image.data,
      wingMatA[slot].image.data,
      `body.${slot} and wing.${slot} must use distinct folk-art patterns`,
    );
  }

  // Disposal check: every procedural texture must be disposed cleanly, and repeated dispose() must not throw
  const disposeCounts = new Map();
  for (const tex of allTextures) {
    disposeCounts.set(tex, 0);
    const origDispose = tex.dispose.bind(tex);
    tex.dispose = () => {
      disposeCounts.set(tex, disposeCounts.get(tex) + 1);
      return origDispose();
    };
  }

  alebrijesA.dispose();
  for (const tex of allTextures) {
    assert.equal(
      disposeCounts.get(tex),
      1,
      'expected every procedural texture to be disposed once',
    );
  }
  assert.doesNotThrow(() => alebrijesA.dispose(), 'repeated dispose() must not throw');
  alebrijesB.dispose();
});

test('createSoaringAlebrijes applies initial anisotropy clamping and supports live setAnisotropy preset updates', () => {
  const collectTextures = (scene) => {
    const mats = [...new Set(collectBatches(scene).instancedMeshes.map((m) => m.material))];
    return mats.flatMap((m) => [m.map, m.roughnessMap, m.bumpMap, m.emissiveMap]);
  };

  // Initial option clamping against maxAnisotropy and invalid values
  const sceneClamped = new THREE.Scene();
  const flockClamped = createSoaringAlebrijes(sceneClamped, undefined, {
    anisotropy: 8,
    maxAnisotropy: 4,
  });
  const clampedTextures = collectTextures(sceneClamped);
  assert.equal(clampedTextures.length, 8);
  for (const tex of clampedTextures) {
    assert.equal(tex.anisotropy, 4, 'initial anisotropy must clamp to maxAnisotropy');
  }
  flockClamped.dispose();

  const sceneInvalid = new THREE.Scene();
  const flockInvalid = createSoaringAlebrijes(sceneInvalid, undefined, {
    anisotropy: 0,
  });
  for (const tex of collectTextures(sceneInvalid)) {
    assert.equal(tex.anisotropy, 1, 'non-positive initial anisotropy must clamp to 1');
  }
  flockInvalid.dispose();

  // Live updates across Low (2x), Medium (4x), High (8x), software cap (1x), and no-op stability
  const scene = new THREE.Scene();
  const flock = createSoaringAlebrijes(scene);
  const textures = collectTextures(scene);
  assert.equal(textures.length, 8);

  for (const tex of textures) {
    assert.equal(tex.anisotropy, 1);
  }

  for (const tier of [2, 4, 8]) {
    const versionsBefore = textures.map((tex) => tex.version);
    assert.equal(flock.setAnisotropy(tier, 8), 8, `expected all 8 maps updated for ${tier}x`);
    textures.forEach((tex, idx) => {
      assert.equal(tex.anisotropy, tier, `expected anisotropy ${tier}x`);
      assert.equal(tex.version, versionsBefore[idx] + 1, 'expected tex.version bump on change');
      assert.equal(tex.generateMipmaps, true);
      assert.equal(tex.minFilter, THREE.LinearMipmapLinearFilter);
      assert.equal(tex.magFilter, THREE.LinearFilter);
    });

    // No-op when anisotropy is unchanged must leave tex.version stable
    const stableVersions = textures.map((tex) => tex.version);
    assert.equal(flock.setAnisotropy(tier, 8), 0, `expected no-op for unchanged ${tier}x`);
    textures.forEach((tex, idx) => {
      assert.equal(tex.anisotropy, tier);
      assert.equal(
        tex.version,
        stableVersions[idx],
        'unchanged anisotropy must not increment tex.version',
      );
    });
  }

  // Software renderer clamp (maxAnisotropy = 1)
  assert.equal(flock.setAnisotropy(8, 1), 8, 'expected clamp to 1 to update all 8 textures');
  for (const tex of textures) {
    assert.equal(tex.anisotropy, 1);
  }
  const versionsAtOne = textures.map((tex) => tex.version);
  assert.equal(flock.setAnisotropy(Number.NaN, 1), 0, 'invalid anisotropy at 1 must be a no-op');
  textures.forEach((tex, idx) => {
    assert.equal(tex.version, versionsAtOne[idx]);
  });

  flock.dispose();
});

test('shared alebrije materials inject per-instance emissive color hook and cache key', () => {
  const scene = new THREE.Scene();
  createSoaringAlebrijes(scene);

  const { instancedMeshes } = collectBatches(scene);
  const materials = [...new Set(instancedMeshes.map((m) => m.material))];
  assert.equal(materials.length, 2);

  for (const mat of materials) {
    const cacheKey = mat.customProgramCacheKey();
    assert.equal(typeof cacheKey, 'string');
    assert.ok(cacheKey.length > 0, 'expected non-empty customProgramCacheKey');

    const mockShader = {
      fragmentShader: THREE.ShaderLib.standard.fragmentShader,
    };
    mat.onBeforeCompile(mockShader, null);
    const guardMatch = mockShader.fragmentShader.match(
      /#include <emissivemap_fragment>\s*#if defined\( USE_COLOR \) \|\| defined\( USE_INSTANCING_COLOR \)\s*(totalEmissiveRadiance \*= vColor\.rgb;)\s*#endif/,
    );
    assert.ok(
      guardMatch,
      'expected emissive radiance to be multiplied by vColor.rgb under defined( USE_COLOR ) || defined( USE_INSTANCING_COLOR )',
    );
    assert.equal(
      guardMatch[1],
      'totalEmissiveRadiance *= vColor.rgb;',
      'expected totalEmissiveRadiance *= vColor.rgb; to remain active after #include <emissivemap_fragment> when USE_INSTANCING_COLOR is defined',
    );
    assert.doesNotMatch(
      mockShader.fragmentShader,
      /#include <emissivemap_fragment>\s*#ifdef USE_COLOR\b/,
      'emissive tint must not be gated exclusively by USE_COLOR',
    );
  }
});

test('alebrije flight produces climb pitch, turn bank roll, bounded tail undulation, positive determinants, and symmetric local wing flapping', () => {
  const scene = new THREE.Scene();
  const alebrijes = createSoaringAlebrijes(scene);

  const { instancedMeshes } = collectBatches(scene);
  const wings = instancedMeshes.find((m) => m.count === worldCounts.alebrijes * 2);
  const bodies = instancedMeshes.find(
    (m) => m.count === worldCounts.alebrijes && m.material.emissiveIntensity === 1.25,
  );
  const tails = instancedMeshes.find(
    (m) => m.count === worldCounts.alebrijes && m.material.emissiveIntensity === 1.4,
  );
  assert.ok(bodies && wings && tails);

  const m = new THREE.Matrix4();
  const mInv = new THREE.Matrix4();
  const mUniformBody = new THREE.Matrix4();
  const mUniformBodyInv = new THREE.Matrix4();
  const mTail = new THREE.Matrix4();
  const mTailLocal = new THREE.Matrix4();
  const pos = new THREE.Vector3();
  const tailPos = new THREE.Vector3();
  const bodyPos = new THREE.Vector3();
  const bodyRear = new THREE.Vector3();
  const colX = new THREE.Vector3();
  const colY = new THREE.Vector3();
  const colZ = new THREE.Vector3();
  const quat = new THREE.Quaternion();
  const scale = new THREE.Vector3();
  const uniformScale = new THREE.Vector3();
  const euler = new THREE.Euler(0, 0, 0, 'YXZ');
  const tailEuler = new THREE.Euler(0, 0, 0, 'YXZ');

  // Setup should invoke update(0), so bodies are immediately placed on their orbits
  bodies.getMatrixAt(0, m);
  pos.setFromMatrixPosition(m);
  assert.ok(Math.abs(pos.x - 32) < 1e-4, `expected initial x=32, got ${pos.x}`);
  assert.ok(Math.abs(pos.y - 26) < 1e-4, `expected initial y=26, got ${pos.y}`);
  assert.ok(Math.abs(pos.z - -78) < 1e-4, `expected initial z=-78, got ${pos.z}`);

  // Advance time and verify climb pitch, bank roll, positive determinants, tail undulation, and wing symmetry
  const t = 1.75;
  alebrijes.update(t);

  const mLeft = new THREE.Matrix4();
  const mRight = new THREE.Matrix4();
  const tipLocal = new THREE.Vector3(2.6, 0, 0);
  const tipLeft = new THREE.Vector3();
  const tipRight = new THREE.Vector3();
  const localLeft = new THREE.Vector3();
  const localRight = new THREE.Vector3();

  let sawPitch = false;
  let sawBank = false;
  let sawTailUndulation = false;
  const wingFlapAngles = new Set();

  for (let i = 0; i < worldCounts.alebrijes; i++) {
    bodies.getMatrixAt(i, m);
    tails.getMatrixAt(i, mTail);
    assert.ok(m.determinant() > 0, `body[${i}] matrix determinant must be positive`);
    assert.ok(mTail.determinant() > 0, `tail[${i}] matrix determinant must be positive`);

    m.decompose(bodyPos, quat, scale);
    euler.setFromQuaternion(quat, 'YXZ');
    if (Math.abs(euler.x) > 0.02) sawPitch = true;
    if (Math.abs(euler.z) > 0.02) sawBank = true;
    assert.ok(Math.abs(euler.x) <= 0.56, `body[${i}] pitch must be bounded`);
    assert.ok(Math.abs(euler.z) <= 0.53, `body[${i}] bank roll must be bounded`);

    // Tail pivots cleanly at body rear (0, 0, -1.2 * body[2]) with zero shear and bounded undulation
    const defs = alebrijes.getDefinitions();
    const profile = ARCHETYPE_PROFILES[defs[i].archetype];
    bodyRear.set(0, 0, -1.2).applyMatrix4(m);
    tailPos.setFromMatrixPosition(mTail);
    assert.ok(
      tailPos.distanceTo(bodyRear) < 1e-4,
      `tail[${i}] (${defs[i].archetype}) must pivot at body rear (gap=${tailPos.distanceTo(bodyRear).toFixed(5)}m)`,
    );
    // Zero lateral shear: basis columns of mTail's 3x3 linear transform must be mutually orthogonal
    mTail.extractBasis(colX, colY, colZ);
    colX.normalize();
    colY.normalize();
    colZ.normalize();
    assert.ok(Math.abs(colX.dot(colY)) < 1e-5, `tail[${i}] must have zero XY shear`);
    assert.ok(Math.abs(colY.dot(colZ)) < 1e-5, `tail[${i}] must have zero YZ shear`);
    assert.ok(Math.abs(colZ.dot(colX)) < 1e-5, `tail[${i}] must have zero ZX shear`);

    mInv.copy(m).invert();
    uniformScale.set(profile.scale, profile.scale, profile.scale);
    mUniformBody.compose(bodyPos, quat, uniformScale);
    mUniformBodyInv.copy(mUniformBody).invert();
    mTailLocal.multiplyMatrices(mUniformBodyInv, mTail);
    mTailLocal.decompose(pos, quat, scale);
    assert.ok(
      Math.abs(pos.x) < 1e-4 &&
        Math.abs(pos.y) < 1e-4 &&
        Math.abs(pos.z + 1.2 * profile.body[2]) < 1e-4,
      `tail[${i}] local pivot must equal (0, 0, ${-1.2 * profile.body[2]}), got (${pos.x}, ${pos.y}, ${pos.z})`,
    );
    tailEuler.setFromQuaternion(quat, 'YXZ');
    assert.ok(Math.abs(tailEuler.x) <= 0.13, `tail[${i}] pitch undulation must be bounded`);
    assert.ok(Math.abs(tailEuler.y) <= 0.25, `tail[${i}] yaw undulation must be bounded`);
    if (Math.abs(tailEuler.x) > 0.01 || Math.abs(tailEuler.y) > 0.01) {
      sawTailUndulation = true;
    }

    wings.getMatrixAt(i * 2, mLeft);
    wings.getMatrixAt(i * 2 + 1, mRight);
    assert.ok(mLeft.determinant() > 0, `left wing[${i}] matrix determinant must be positive`);
    assert.ok(mRight.determinant() > 0, `right wing[${i}] matrix determinant must be positive`);

    // In body-local space, left and right wing tips must mirror symmetrically around X=0 with identical Y and Z
    tipLeft.copy(tipLocal).applyMatrix4(mLeft);
    tipRight.copy(tipLocal).applyMatrix4(mRight);
    localLeft.copy(tipLeft).applyMatrix4(mInv);
    localRight.copy(tipRight).applyMatrix4(mInv);

    assert.ok(
      Math.abs(localLeft.y - localRight.y) < 1e-4,
      `wing tips for alebrije ${i} must flap symmetrically in body-local Y (${localLeft.y} vs ${localRight.y})`,
    );
    assert.ok(
      Math.abs(localLeft.x + localRight.x) < 1e-4 && Math.abs(localLeft.z - localRight.z) < 1e-4,
      `wing tips for alebrije ${i} must mirror laterally in body-local frame`,
    );
    assert.ok(
      Math.abs(tipLeft.distanceTo(bodyPos) - tipRight.distanceTo(bodyPos)) < 1e-4,
      `wing tips for alebrije ${i} must be equidistant from body center`,
    );
    wingFlapAngles.add(Math.round(Math.atan2(localLeft.y, localLeft.x) * 1000));
  }

  assert.equal(sawPitch, true, 'expected non-zero climb pitch during elliptical flight');
  assert.equal(sawBank, true, 'expected non-zero turn bank roll during elliptical flight');
  assert.equal(sawTailUndulation, true, 'expected bounded sinusoidal tail undulation');
  assert.ok(
    wingFlapAngles.size >= 4,
    'expected per-archetype wing beat rates to produce distinct flap angles',
  );
});

test('createSoaringAlebrijes skips instanceMatrix and stardust uploads when time is unchanged', () => {
  const scene = new THREE.Scene();
  const alebrijes = createSoaringAlebrijes(scene);
  const { instancedMeshes } = collectBatches(scene);
  assert.equal(instancedMeshes.length, 3);
  const stardustPos = alebrijes.stardust.points.geometry.attributes.position;

  const initialVersions = instancedMeshes.map((m) => m.instanceMatrix.version);
  const initialStardustVersion = stardustPos.version;
  assert.ok(
    initialVersions.every((v) => v > 0),
    'initial setup update(0) must upload all 3 alebrije batches',
  );

  // Repeated steady reduced-motion ticks at t = 0 must not increment version
  for (let i = 0; i < 30; i++) {
    alebrijes.update(0);
  }
  assert.deepEqual(
    instancedMeshes.map((m) => m.instanceMatrix.version),
    initialVersions,
    'steady time=0 ticks must not increment alebrije instanceMatrix.version',
  );
  assert.equal(
    stardustPos.version,
    initialStardustVersion,
    'steady time=0 ticks must not upload stardust VBO',
  );

  // Advancing time increments all 3 batches once without uploading stardust VBO
  alebrijes.update(0.5);
  const afterAdvanceVersions = instancedMeshes.map((m) => m.instanceMatrix.version);
  assert.deepEqual(
    afterAdvanceVersions,
    initialVersions.map((v) => v + 1),
    'advancing time must upload all 3 alebrije batches',
  );
  assert.equal(
    stardustPos.version,
    initialStardustVersion,
    'steady-state orbit advance must not upload stardust VBO',
  );

  // Repeating the new frozen time again skips uploads
  for (let i = 0; i < 10; i++) {
    alebrijes.update(0.5);
  }
  assert.deepEqual(
    instancedMeshes.map((m) => m.instanceMatrix.version),
    afterAdvanceVersions,
    'steady time=0.5 ticks must not increment alebrije instanceMatrix.version',
  );
});

test('triggerSwoop dives nearest 1-2 alebrijes with stardust burst and returns them to orbit', () => {
  const scene = new THREE.Scene();
  const alebrijes = createSoaringAlebrijes(scene);
  const { instancedMeshes } = collectBatches(scene);
  const bodies = instancedMeshes.find(
    (m) => m.count === worldCounts.alebrijes && m.material.emissiveIntensity === 1.25,
  );
  const stardustPos = alebrijes.stardust.points.geometry.attributes.position;

  alebrijes.update(1.0);
  const defs = alebrijes.getDefinitions();
  assert.equal(defs.length, worldCounts.alebrijes);

  const targetX = 0;
  const targetNorth = 78;
  const targetFloor = 0.9;
  const triggered = alebrijes.triggerSwoop(targetX, targetNorth, targetFloor);
  assert.ok(
    triggered.length >= 1 && triggered.length <= 2,
    'expected 1-2 nearest alebrijes to swoop',
  );

  const swoopIdx = defs.findIndex((d) => d.id === triggered[0]);
  assert.ok(swoopIdx >= 0);

  const stardustVersionBefore = stardustPos.version;
  const m = new THREE.Matrix4();
  const pos = new THREE.Vector3();

  // Mid-swoop (t = 3.5 -> u ~ 0.48): creature should dive low near target and emit stardust burst
  alebrijes.update(3.5);
  bodies.getMatrixAt(swoopIdx, m);
  pos.setFromMatrixPosition(m);
  assert.ok(
    pos.y < defs[swoopIdx].cy - 5,
    `expected swoop dive below orbit cy=${defs[swoopIdx].cy}, got y=${pos.y}`,
  );
  assert.ok(
    pos.y >= targetFloor + 5,
    `expected swoop dive to stay safely above ground, got y=${pos.y}`,
  );
  assert.ok(
    Math.hypot(pos.x - targetX, pos.z - -targetNorth) < 20,
    `expected swooping alebrije near celebration spot, got (${pos.x}, ${pos.z})`,
  );
  assert.ok(
    stardustPos.version > stardustVersionBefore,
    'expected stardust burst upload during swoop flare',
  );

  // After swoop finishes (t = 8.0 -> u > 1): creature returns to its normal elliptical orbit
  alebrijes.update(8.0);
  bodies.getMatrixAt(swoopIdx, m);
  pos.setFromMatrixPosition(m);
  const s = defs[swoopIdx];
  const a = 8.0 * s.speed + swoopIdx * 1.13;
  const expectedX = s.cx + Math.cos(a) * s.rx;
  const expectedY = s.cy + Math.sin(a * 2.0 + swoopIdx * 1.13) * 3.8;
  const expectedZ = s.cz + Math.sin(a) * s.rz;
  assert.ok(Math.abs(pos.x - expectedX) < 1e-4, 'expected return to orbit X after swoop');
  assert.ok(Math.abs(pos.y - expectedY) < 1e-4, 'expected return to orbit Y after swoop');
  assert.ok(Math.abs(pos.z - expectedZ) < 1e-4, 'expected return to orbit Z after swoop');

  // setDensity and setScale forward to stardust
  const reduced = alebrijes.setDensity(0.25);
  assert.equal(alebrijes.stardust.points.geometry.drawRange.count, reduced);
  assert.ok(reduced > 0 && reduced < alebrijes.stardust.points.geometry.attributes.position.count);
  alebrijes.setScale(512);
  assert.equal(alebrijes.stardust.points.material.uniforms.uScale.value, 512);
});

test('all alebrijes in shared/district.json have unique IDs, valid archetypes across all 10 profiles, and valid named districts via regionAt()', () => {
  assert.equal(Array.isArray(district.alebrijes), true);
  assert.equal(district.alebrijes.length, worldCounts.alebrijes);
  const ids = new Set();
  const archetypes = new Set();

  for (const al of district.alebrijes) {
    assert.ok(typeof al.id === 'string' && al.id.length > 0);
    assert.equal(ids.has(al.id), false, `duplicate alebrije id: ${al.id}`);
    ids.add(al.id);
    assert.ok(typeof al.archetype === 'string' && al.archetype.length > 0);
    assert.ok(
      ARCHETYPE_PROFILES[al.archetype],
      `missing ARCHETYPE_PROFILES entry for ${al.archetype}`,
    );
    archetypes.add(al.archetype);
    assert.ok(typeof al.wingBeatRate === 'number' && al.wingBeatRate > 0);
    const resolved = regionAt(al.cx, -al.cz);
    assert.ok(
      resolved && typeof resolved[0] === 'string' && resolved[0].length > 0,
      `alebrije ${al.id} orbit center (${al.cx}, ${-al.cz}) must resolve to a named district`,
    );
    assert.equal(
      isEnclosedLocation({ regionName: al.district }),
      false,
      `alebrije ${al.id} district "${al.district}" must not be an enclosed interior region`,
    );
    const matchesRegionOrParent =
      resolved[0] === al.district ||
      resolveResidentParentDistrict(resolved[0]) === al.district ||
      (al.id === 'alebrije-east-hills-quetzal' && al.district === 'East Hills');
    assert.equal(
      matchesRegionOrParent,
      true,
      `alebrije ${al.id} district "${al.district}" must match regionAt() "${resolved[0]}" or its parent district`,
    );
  }
  assert.equal(
    archetypes.size,
    worldCounts.alebrijeArchetypes,
    `expected ${worldCounts.alebrijeArchetypes} distinct alebrije archetypes`,
  );
});

test('src/world.js initializes alebrijes inside initDistrict() and triggers swoops on alebrije_swoop', () => {
  const worldSrc = readFileSync(new URL('../src/world.js', import.meta.url), 'utf8');
  assert.match(
    worldSrc,
    /if \(kind === 'alebrije_swoop'\)\s*\{\s*alebrijes\?\.triggerSwoop\(x, north, floor,\s*\{\s*reducedMotion:\s*reducedMotionActive \|\| voiceRangeState\.reducedMotion,?\s*\}\);/,
    'world.celebrate must invoke alebrijes.triggerSwoop with reducedMotion on alebrije_swoop',
  );
  assert.ok(
    worldSrc.includes('alebrijes?.setDensity(graphics.particleDensity)'),
    'applyParticleDensity must update alebrijes stardust density',
  );
  assert.ok(
    worldSrc.includes('alebrijes?.setScale(pointScale)'),
    'resize must update alebrijes stardust uScale',
  );
  const initMatch = worldSrc.match(/initDistrict\(\)\s*\{[\s\S]*?\n {4}\}/);
  assert.ok(initMatch, 'expected initDistrict() in src/world.js');
  assert.ok(
    initMatch[0].includes('ensureAlebrijes()'),
    'initDistrict() must initialize alebrijes instead of eager boot',
  );
});

test('querySighting detects overhead and looked-at alebrijes, skips spotted IDs, and stays read-only', () => {
  const scene = new THREE.Scene();
  const alebrijes = createSoaringAlebrijes(scene);
  alebrijes.update(1.5);
  const defs = alebrijes.getDefinitions();
  assert.equal(defs.length, worldCounts.alebrijes);

  // Overhead spotting right beneath the first alebrije's orbit center/current position
  const first = defs[0];
  const initialSighting = alebrijes.querySighting({
    x: first.cx + first.rx,
    north: -first.cz,
    floor: 0,
    overheadDist: 60,
  });
  assert.ok(initialSighting, 'expected overhead sighting for nearby alebrije');
  assert.ok(
    defs.some((d) => d.id === initialSighting.id),
    'sighted ID must match a valid alebrije definition',
  );

  // Looking directly at the sighted alebrije from 55m away (outside overheadDist=36, inside maxHorizDist=85)
  const viewerX = initialSighting.x;
  const viewerNorth = initialSighting.north - 55;
  const viewerFloor = 0;
  const dx = initialSighting.x - viewerX;
  const dy = initialSighting.y - (viewerFloor + 1.65);
  const dz = initialSighting.z - -viewerNorth;
  const yaw = Math.atan2(dx, -dz);
  const pitch = Math.atan2(dy, Math.hypot(dx, dz));

  const otherIds = new Set(defs.filter((d) => d.id !== initialSighting.id).map((d) => d.id));
  const lookedAt = alebrijes.querySighting({
    x: viewerX,
    north: viewerNorth,
    floor: viewerFloor,
    yaw,
    pitch,
    spottedIds: otherIds,
  });
  assert.equal(lookedAt?.id, initialSighting.id, 'looking directly at alebrije must spot it');

  // Looking in the opposite direction outside overhead range must not spot that alebrije
  const lookingAway = alebrijes.querySighting({
    x: viewerX,
    north: viewerNorth,
    floor: viewerFloor,
    yaw: yaw + Math.PI,
    pitch: 0,
    spottedIds: otherIds,
  });
  assert.equal(lookingAway, null, 'looking away outside overhead range must return null');

  // Already-spotted IDs are skipped
  const allSpotted = new Set(defs.map((d) => d.id));
  assert.equal(
    alebrijes.querySighting({
      x: initialSighting.x,
      north: initialSighting.north,
      floor: 0,
      yaw,
      pitch,
      spottedIds: allSpotted,
    }),
    null,
    'already-spotted alebrijes must not be returned again',
  );
});

test('archetype silhouette transforms scale large species above small species and give every archetype a distinct proportion signature', () => {
  const scene = new THREE.Scene();
  const alebrijes = createSoaringAlebrijes(scene);
  alebrijes.update(0.75);

  const defs = alebrijes.getDefinitions();
  const { instancedMeshes } = collectBatches(scene);
  const bodies = instancedMeshes.find(
    (m) => m.count === defs.length && m.material.emissiveIntensity === 1.25,
  );
  const tails = instancedMeshes.find(
    (m) => m.count === defs.length && m.material.emissiveIntensity === 1.4,
  );
  const wings = instancedMeshes.find((m) => m.count === defs.length * 2);
  assert.ok(bodies && tails && wings);

  const mBody = new THREE.Matrix4();
  const mBodyInv = new THREE.Matrix4();
  const mWing = new THREE.Matrix4();
  const mTail = new THREE.Matrix4();
  const mLocal = new THREE.Matrix4();
  const pos = new THREE.Vector3();
  const quat = new THREE.Quaternion();
  const bodyScale = new THREE.Vector3();
  const wingScale = new THREE.Vector3();
  const tailScale = new THREE.Vector3();

  const metricsByArchetype = new Map();
  const ratioSignatures = new Set();

  for (let i = 0; i < defs.length; i++) {
    bodies.getMatrixAt(i, mBody);
    wings.getMatrixAt(i * 2, mWing);
    tails.getMatrixAt(i, mTail);
    assert.ok(mBody.determinant() > 0);
    assert.ok(mWing.determinant() > 0);
    assert.ok(mTail.determinant() > 0);

    mBody.decompose(pos, quat, bodyScale);
    mBodyInv.copy(mBody).invert();

    mLocal.multiplyMatrices(mBodyInv, mWing);
    mLocal.decompose(pos, quat, wingScale);

    mTail.decompose(pos, quat, tailScale);

    const worldBodyLen = bodyScale.z;
    const worldWingSpan = bodyScale.x * wingScale.x;
    const worldTailLen = tailScale.z;
    const bodyVolume = bodyScale.x * bodyScale.y * bodyScale.z;

    metricsByArchetype.set(defs[i].archetype, {
      bodyScale: bodyScale.clone(),
      wingScale: wingScale.clone(),
      tailScale: tailScale.clone(),
      worldBodyLen,
      worldWingSpan,
      worldTailLen,
      bodyVolume,
    });

    const sig = [
      (bodyScale.z / bodyScale.x).toFixed(2),
      (wingScale.x / wingScale.z).toFixed(2),
      (tailScale.z / tailScale.x).toFixed(2),
    ].join('|');
    ratioSignatures.add(sig);
  }

  assert.equal(
    ratioSignatures.size,
    Object.keys(ARCHETYPE_PROFILES).length,
    'expected every archetype to have a distinct body/wing/tail proportion ratio',
  );

  for (const large of ['eagle', 'jaguar', 'serpent']) {
    for (const small of ['hummingbird', 'dragonfly']) {
      const largeM = metricsByArchetype.get(large);
      const smallM = metricsByArchetype.get(small);
      assert.ok(largeM && smallM, `missing metrics for ${large} or ${small}`);
      assert.ok(
        largeM.bodyVolume > smallM.bodyVolume * 2,
        `expected ${large} volume (${largeM.bodyVolume.toFixed(2)}) to be measurably larger than ${small} (${smallM.bodyVolume.toFixed(2)})`,
      );
      assert.ok(
        largeM.worldBodyLen > smallM.worldBodyLen,
        `expected ${large} body length (${largeM.worldBodyLen.toFixed(2)}) > ${small} (${smallM.worldBodyLen.toFixed(2)})`,
      );
    }
  }
});

test('every landmark spot in shared/district.json lies within 85m of the nearest alebrije orbit edge', () => {
  function minDistToOrbitEdge(sx, sn, al) {
    const sz = -sn;
    let best = Infinity;
    for (let step = 0; step < 360; step++) {
      const angle = (step / 360) * Math.PI * 2;
      const ox = al.cx + Math.cos(angle) * al.rx;
      const oz = al.cz + Math.sin(angle) * al.rz;
      const dist = Math.hypot(ox - sx, oz - sz);
      if (dist < best) best = dist;
    }
    return best;
  }

  for (const spot of district.spots) {
    let nearest = Infinity;
    for (const al of district.alebrijes) {
      const d = minDistToOrbitEdge(spot.x, spot.north, al);
      if (d < nearest) nearest = d;
    }
    assert.ok(
      nearest <= 85,
      `spot ${spot.id} at (${spot.x}, ${spot.north}) is ${nearest.toFixed(1)}m from nearest orbit edge (must be <= 85m)`,
    );
  }
});

test('all alebrije_swoop events clamp peak flight speed <= 35 m/s and produce zero obstacle clips', () => {
  const swoopEvents = district.events.filter((ev) => ev.effect === 'alebrije_swoop');
  assert.equal(swoopEvents.length, worldCounts.swoopEvents);

  for (const ev of swoopEvents) {
    const scene = new THREE.Scene();
    const alebrijes = createSoaringAlebrijes(scene);
    const defs = alebrijes.getDefinitions();
    const { instancedMeshes } = collectBatches(scene);
    const bodies = instancedMeshes.find(
      (m) => m.count === defs.length && m.material.emissiveIntensity === 1.25,
    );

    alebrijes.update(1.0);
    const triggered = alebrijes.triggerSwoop(ev.x, ev.north, ev.floor);
    assert.ok(triggered.length >= 1 && triggered.length <= 2);

    let peakSpeed = 0;
    let clipCount = 0;
    const dt = 0.05;
    const m = new THREE.Matrix4();
    const prevById = new Map();

    for (let t = 1.0; t <= 24.0; t += dt) {
      alebrijes.update(t);
      for (const id of triggered) {
        const idx = defs.findIndex((d) => d.id === id);
        bodies.getMatrixAt(idx, m);
        const pos = new THREE.Vector3().setFromMatrixPosition(m);
        if (prevById.has(id)) {
          const prev = prevById.get(id);
          const speed = pos.distanceTo(prev) / dt;
          if (speed > peakSpeed) peakSpeed = speed;
          const frac = clipCameraSegment(prev.x, -prev.z, prev.y, pos.x, -pos.z, pos.y, 0.5);
          if (frac < 1) clipCount += 1;
        }
        prevById.set(id, pos);
      }
    }

    assert.ok(
      peakSpeed <= 35,
      `${ev.id} peak swoop speed ${peakSpeed.toFixed(1)} m/s exceeds 35 m/s ceiling`,
    );
    assert.equal(clipCount, 0, `${ev.id} produced ${clipCount} obstacle box clips during swoop`);
  }
});

test('triggerSwoop ignores out-of-range secondary creatures and lifts swoop arc over injected obstacles', () => {
  const customDefs = [
    {
      id: 'near-falcon',
      archetype: 'falcon',
      cx: 0,
      cy: 30,
      cz: -100,
      rx: 20,
      rz: 20,
      speed: 0.2,
      wingBeatRate: 5.4,
      colA: 0x3da5ff,
      colB: 0xff8c42,
    },
    {
      id: 'far-eagle',
      archetype: 'eagle',
      cx: 300,
      cy: 42,
      cz: -100,
      rx: 20,
      rz: 20,
      speed: 0.2,
      wingBeatRate: 3.5,
      colA: 0xffd04d,
      colB: 0x4df2ff,
    },
  ];

  // Synthetic roof obstacle blocking y <= 18 near the target (0, 100)
  const obstacleCeiling = 18;
  const clipSegment = (x0, n0, y0, x1, n1, y1, radius) => {
    const minY = Math.min(y0, y1) - radius;
    const minDist = Math.min(Math.hypot(x0, n0 - 100), Math.hypot(x1, n1 - 100));
    return minDist < 18 && minY < obstacleCeiling ? 0.5 : 1;
  };

  const scene = new THREE.Scene();
  const alebrijes = createSoaringAlebrijes(scene, customDefs, { clipSegment });
  const { instancedMeshes } = collectBatches(scene);
  const bodies = instancedMeshes.find(
    (m) => m.count === customDefs.length && m.material.emissiveIntensity === 1.25,
  );

  alebrijes.update(0.5);
  const triggered = alebrijes.triggerSwoop(0, 100, 0);
  assert.deepEqual(
    triggered,
    ['near-falcon'],
    'expected out-of-range secondary creature to be ignored when a closer creature is available',
  );

  const m = new THREE.Matrix4();
  const pos = new THREE.Vector3();
  let minYNearTarget = Infinity;
  for (let t = 0.5; t <= 12.0; t += 0.05) {
    alebrijes.update(t);
    bodies.getMatrixAt(0, m);
    pos.setFromMatrixPosition(m);
    if (Math.hypot(pos.x, -pos.z - 100) < 18) {
      if (pos.y < minYNearTarget) minYNearTarget = pos.y;
    }
  }
  assert.ok(
    minYNearTarget >= obstacleCeiling + 1.0,
    `expected lifted swoop arc to clear obstacle ceiling ${obstacleCeiling}m with safety margin, got minY=${minYNearTarget.toFixed(2)}m`,
  );
});

test('syncDefinitions upgrades fallback flock to real district definitions, refreshes colors/stardust, and preserves dispose on count mismatch', () => {
  const scene = new THREE.Scene();
  // Simulate split production arrival before district-nav loads (empty defs -> fallback orbits)
  const alebrijes = createSoaringAlebrijes(scene, []);
  alebrijes.update(1.25);

  const fallbackDefs = alebrijes.getDefinitions();
  assert.equal(fallbackDefs.length, district.alebrijes.length);
  assert.equal(fallbackDefs[0].id, 'alebrije-0');
  assert.equal(fallbackDefs[0].name, undefined);

  const { instancedMeshes } = collectBatches(scene);
  const bodies = instancedMeshes.find(
    (m) => m.count === fallbackDefs.length && m.material.emissiveIntensity === 1.25,
  );
  const wings = instancedMeshes.find((m) => m.count === fallbackDefs.length * 2);
  const tails = instancedMeshes.find(
    (m) => m.count === fallbackDefs.length && m.material.emissiveIntensity === 1.4,
  );
  assert.ok(bodies && wings && tails);

  // Trigger a swoop burst before syncing to verify syncDefinitions clears partial updateRanges
  alebrijes.stardust.burst(0, 20, -50, 0x35fff4, 0xff42cc, 8);
  const stardustGeo = alebrijes.stardust.points.geometry;
  const posVerBefore = stardustGeo.attributes.position.version;
  const colVerBefore = stardustGeo.attributes.color.version;
  const orbitVerBefore = stardustGeo.attributes.aOrbit.version;
  const trailVerBefore = stardustGeo.attributes.aTrail.version;
  const bodyColorVerBefore = bodies.instanceColor.version;
  const wingColorVerBefore = wings.instanceColor.version;
  const tailColorVerBefore = tails.instanceColor.version;

  // Sync with real district.alebrijes definitions
  assert.equal(alebrijes.syncDefinitions(district.alebrijes), true);

  const syncedDefs = alebrijes.getDefinitions();
  assert.deepEqual(
    syncedDefs.map((d) => d.id),
    district.alebrijes.map((d) => d.id),
    'syncDefinitions must replace fallback IDs with real district.json IDs',
  );
  assert.ok(bodies.instanceColor.version > bodyColorVerBefore);
  assert.ok(wings.instanceColor.version > wingColorVerBefore);
  assert.ok(tails.instanceColor.version > tailColorVerBefore);
  assert.ok(stardustGeo.attributes.position.version > posVerBefore);
  assert.ok(stardustGeo.attributes.color.version > colVerBefore);
  assert.ok(stardustGeo.attributes.aOrbit.version > orbitVerBefore);
  assert.ok(stardustGeo.attributes.aTrail.version > trailVerBefore);
  assert.deepEqual(stardustGeo.attributes.position.updateRanges, []);

  // Querying a sighting after sync must emit a real ID with name, lore, and non-empty localization
  const firstReal = district.alebrijes[0];
  const sighting = alebrijes.querySighting({
    x: firstReal.cx + firstReal.rx,
    north: -firstReal.cz,
    floor: 0,
    overheadDist: 60,
  });
  assert.ok(sighting, 'expected overhead sighting after syncDefinitions');
  assert.ok(
    district.alebrijes.some((d) => d.id === sighting.id),
    `expected real alebrije ID, got ${sighting.id}`,
  );
  assert.ok(typeof sighting.def.name === 'string' && sighting.def.name.length > 0);
  assert.ok(typeof sighting.def.lore === 'string' && sighting.def.lore.length > 0);
  const localized = localizeAlebrije(sighting.def, 'en');
  assert.equal(localized.name, sighting.def.name);
  assert.equal(localized.lore, sighting.def.lore);

  // Count mismatch or empty definitions must return false without mutating existing defs
  assert.equal(alebrijes.syncDefinitions([]), false);
  assert.equal(alebrijes.syncDefinitions(null), false);
  assert.equal(alebrijes.syncDefinitions(district.alebrijes.slice(0, 3)), false);
  assert.equal(alebrijes.getDefinitions().length, district.alebrijes.length);

  // dispose() must remove all meshes and stardust points from scene
  alebrijes.dispose();
  const afterDispose = collectBatches(scene);
  assert.equal(afterDispose.instancedMeshes.length, 0);
  assert.equal(afterDispose.pointsList.length, 0);
  assert.equal(scene.children.length, 0);
});

test('src/world.js and src/main.js wire syncAlebrijes after loadDistrictNav()', () => {
  const worldSrc = readFileSync(new URL('../src/world.js', import.meta.url), 'utf8');
  const mainSrc = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');

  assert.ok(
    worldSrc.includes('syncAlebrijes(defs = alebrijeDefs)'),
    'src/world.js must expose syncAlebrijes(defs = alebrijeDefs)',
  );
  assert.ok(
    worldSrc.includes('alebrijes?.syncDefinitions(defs)') &&
      worldSrc.includes('alebrijes?.dispose()'),
    'src/world.js must sync in-place and dispose/recreate on count mismatch',
  );

  const hudSessionMatch = mainSrc.match(
    /const ensureHudSession = createSingleFlightLoader\([\s\S]*?createHudSession\(/,
  );
  assert.ok(hudSessionMatch, 'expected ensureHudSession in src/main.js');
  assert.ok(
    hudSessionMatch[0].includes('world?.syncAlebrijes?.()'),
    'ensureHudSession() must call world?.syncAlebrijes?.() before createHudSession()',
  );

  const inviteMatch = mainSrc.match(/function preloadInviteNav\(\)\s*\{[\s\S]*?\n\}/);
  assert.ok(inviteMatch, 'expected preloadInviteNav() in src/main.js');
  assert.ok(
    inviteMatch[0].includes('world?.syncAlebrijes?.()'),
    'preloadInviteNav() must call world?.syncAlebrijes?.() after loadDistrictNav()',
  );
});

test('stardust syncs active swoop uniforms with zero VBO uploads and matches CPU samplePos dive/flare math', () => {
  const scene = new THREE.Scene();
  const alebrijes = createSoaringAlebrijes(scene);
  const { instancedMeshes } = collectBatches(scene);
  const bodies = instancedMeshes.find(
    (m) => m.count === worldCounts.alebrijes && m.material.emissiveIntensity === 1.25,
  );
  const { geometry, material } = alebrijes.stardust.points;
  const { position, aOrbit, aTrail } = geometry.attributes;
  const { uSwoop0Target, uSwoop0Meta, uSwoop1Meta, uSwoop2Meta, uSwoop3Meta } = material.uniforms;

  assert.equal(uSwoop0Meta.value.x, -1, 'swoop slot 0 should be inactive initially');
  assert.equal(uSwoop1Meta.value.x, -1, 'swoop slot 1 should be inactive initially');
  assert.equal(uSwoop2Meta.value.x, -1, 'swoop slot 2 should be inactive initially');
  assert.equal(uSwoop3Meta.value.x, -1, 'swoop slot 3 should be inactive initially');

  alebrijes.update(1.0);
  const defs = alebrijes.getDefinitions();
  const triggered = alebrijes.triggerSwoop(0, 78, 0.9);
  assert.ok(triggered.length >= 1 && triggered.length <= 2);

  const swoopIdx = defs.findIndex((d) => d.id === triggered[0]);
  assert.equal(uSwoop0Meta.value.x, swoopIdx, 'uSwoop0Meta.x must hold swooping bird index');
  assert.equal(uSwoop0Meta.value.y, 1.0, 'uSwoop0Meta.y must hold swoop startTime');
  assert.ok(uSwoop0Meta.value.z > 0, 'uSwoop0Meta.z must hold positive swoop duration');

  // Advance mid-swoop (before u=0.42 burst) and confirm zero VBO uploads
  const posVBefore = position.version;
  const trailVBefore = aTrail.version;
  const tSample = 2.0;
  alebrijes.update(tSample);
  assert.equal(position.version, posVBefore, 'swoop trail tracking must not upload position VBO');
  assert.equal(aTrail.version, trailVBefore, 'swoop trail tracking must not upload aTrail VBO');

  // Find a trail vertex belonging to swoopIdx and evaluate the exact vertex shader swoop math at tLag = tSample
  let trailVertex = -1;
  for (let i = 0; i < aTrail.count; i++) {
    if (aTrail.array[i * 4 + 3] < 0.5 && aTrail.array[i * 4 + 2] === swoopIdx) {
      trailVertex = i;
      break;
    }
  }
  assert.ok(trailVertex >= 0, 'expected trail vertex tagged with swooping bird index');

  const cx = position.array[trailVertex * 3];
  const cy = position.array[trailVertex * 3 + 1];
  const cz = position.array[trailVertex * 3 + 2];
  const rx = aOrbit.array[trailVertex * 4];
  const rz = aOrbit.array[trailVertex * 4 + 1];
  const speed = aOrbit.array[trailVertex * 4 + 2];
  const phase = aOrbit.array[trailVertex * 4 + 3];
  const a = tSample * speed + phase;
  let gx = cx + Math.cos(a) * rx;
  let gy = cy + Math.sin(a * 2.0 + phase) * 3.8;
  let gz = cz + Math.sin(a) * rz;
  const swTarget = uSwoop0Target.value;
  const swMeta = uSwoop0Meta.value;
  const u = THREE.MathUtils.clamp((tSample - swMeta.y) / swMeta.z, 0, 1);
  const w = Math.sin(Math.PI * u);
  const blend = w * w;
  const flare = u > 0.45 ? Math.sin(((u - 0.45) / 0.55) * Math.PI) * 4.5 : 0;
  gx += (swTarget.x - gx) * blend;
  gz += (swTarget.z - gz) * blend;
  gy += (swTarget.y - gy) * blend + flare * blend + swTarget.w * w;

  const m = new THREE.Matrix4();
  const cpuPos = new THREE.Vector3();
  bodies.getMatrixAt(swoopIdx, m);
  cpuPos.setFromMatrixPosition(m);
  assert.ok(Math.abs(gx - cpuPos.x) < 1e-4, `GPU swoop X (${gx}) must match CPU (${cpuPos.x})`);
  assert.ok(Math.abs(gy - cpuPos.y) < 1e-4, `GPU swoop Y (${gy}) must match CPU (${cpuPos.y})`);
  assert.ok(Math.abs(gz - cpuPos.z) < 1e-4, `GPU swoop Z (${gz}) must match CPU (${cpuPos.z})`);

  const evalGpuTrailPos = (vertexIdx, tNow) => {
    const lag = aTrail.array[vertexIdx * 4];
    const tLag = tNow - lag;
    const cx = position.array[vertexIdx * 3];
    const cy = position.array[vertexIdx * 3 + 1];
    const cz = position.array[vertexIdx * 3 + 2];
    const rx = aOrbit.array[vertexIdx * 4];
    const rz = aOrbit.array[vertexIdx * 4 + 1];
    const speed = aOrbit.array[vertexIdx * 4 + 2];
    const phase = aOrbit.array[vertexIdx * 4 + 3];
    const a = tLag * speed + phase;
    let x = cx + Math.cos(a) * rx;
    let y = cy + Math.sin(a * 2.0 + phase) * 3.8;
    let z = cz + Math.sin(a) * rz;
    const birdIdx = aTrail.array[vertexIdx * 4 + 2];
    const slots = [
      [material.uniforms.uSwoop0Target.value, material.uniforms.uSwoop0Meta.value],
      [material.uniforms.uSwoop1Target.value, material.uniforms.uSwoop1Meta.value],
      [material.uniforms.uSwoop2Target.value, material.uniforms.uSwoop2Meta.value],
      [material.uniforms.uSwoop3Target.value, material.uniforms.uSwoop3Meta.value],
    ];
    for (const [slotTarget, slotMeta] of slots) {
      if (Math.abs(birdIdx - slotMeta.x) < 0.25 && slotMeta.x >= -0.5 && slotMeta.z > 0) {
        const uLag = THREE.MathUtils.clamp((tLag - slotMeta.y) / slotMeta.z, 0, 1);
        const wLag = Math.sin(Math.PI * uLag);
        const blendLag = wLag * wLag;
        const flareLag = uLag > 0.45 ? Math.sin(((uLag - 0.45) / 0.55) * Math.PI) * 4.5 : 0;
        x += (slotTarget.x - x) * blendLag;
        z += (slotTarget.z - z) * blendLag;
        y += (slotTarget.y - y) * blendLag + flareLag * blendLag + slotTarget.w * wLag;
        break;
      }
    }
    return new THREE.Vector3(x, y, z);
  };

  // Find the most lagged trail vertex for swoopIdx (lag ~ 2.0925s) and check continuity across u = 1
  let maxLagVertex = -1;
  let maxLagVal = -1;
  for (let i = 0; i < aTrail.count; i++) {
    if (aTrail.array[i * 4 + 3] < 0.5 && aTrail.array[i * 4 + 2] === swoopIdx) {
      if (aTrail.array[i * 4] > maxLagVal) {
        maxLagVal = aTrail.array[i * 4];
        maxLagVertex = i;
      }
    }
  }
  assert.ok(maxLagVertex >= 0 && maxLagVal > 2.0, 'expected lagged trail vertex > 2.0s');

  const endTime = swMeta.y + swMeta.z;
  const frameDt = 1 / 60;
  alebrijes.update(endTime - frameDt);
  const posBeforeEnd = evalGpuTrailPos(maxLagVertex, endTime - frameDt);

  // Crossing u = 1 must retain the swoop in a uniform slot so the lagged trail does not snap
  alebrijes.update(endTime + frameDt);
  const activeBirdIndicesAtEnd = [
    uSwoop0Meta.value.x,
    uSwoop1Meta.value.x,
    uSwoop2Meta.value.x,
    uSwoop3Meta.value.x,
  ];
  assert.ok(
    activeBirdIndicesAtEnd.includes(swoopIdx),
    'draining swoop must remain in a shader uniform slot right after u = 1',
  );
  const posAfterEnd = evalGpuTrailPos(maxLagVertex, endTime + frameDt);
  const crossStepDist = posAfterEnd.distanceTo(posBeforeEnd);
  assert.ok(
    crossStepDist < 2.0,
    `lagged trail must move smoothly across u = 1 without snapping (moved ${crossStepDist.toFixed(2)}m in 2 frames)`,
  );

  // After duration + TRAIL_MAX_LAG (2.18s), the draining trail expires and uniforms reset to -1
  alebrijes.update(endTime + 2.25);
  assert.equal(
    [uSwoop0Meta.value.x, uSwoop1Meta.value.x, uSwoop2Meta.value.x, uSwoop3Meta.value.x].includes(
      swoopIdx,
    ),
    false,
    'draining swoop slot must reset after startTime + duration + TRAIL_MAX_LAG',
  );

  // After all swoops finish and drain, all 4 uniform slots reset to inactive (-1)
  alebrijes.update(18.0);
  assert.equal(uSwoop0Meta.value.x, -1, 'uSwoop0Meta.x must reset after swoop finishes');
  assert.equal(uSwoop1Meta.value.x, -1, 'uSwoop1Meta.x must reset after swoop finishes');
  assert.equal(uSwoop2Meta.value.x, -1, 'uSwoop2Meta.x must reset after swoop finishes');
  assert.equal(uSwoop3Meta.value.x, -1, 'uSwoop3Meta.x must reset after swoop finishes');
});

test('hasNearby scopes to actual distance and paused reduced-motion expires active swoops via realDt without idle uploads', () => {
  const scene = new THREE.Scene();
  const alebrijes = createSoaringAlebrijes(scene);
  const { instancedMeshes } = collectBatches(scene);
  const stardustPos = alebrijes.stardust.points.geometry.attributes.position;
  const { uSwoop0Meta, uSwoop1Meta } = alebrijes.stardust.points.material.uniforms;

  // Trigger a swoop while ambientTime is paused at 0
  const triggered = alebrijes.triggerSwoop(0, 78, 0);
  assert.ok(triggered.length >= 1);
  assert.ok(uSwoop0Meta.value.x >= 0);

  // hasNearby is true near the swoop target, false across the city
  assert.equal(alebrijes.hasNearby(0, 78, 52), true);
  assert.equal(alebrijes.hasNearby(2000, 2000, 52), false);

  // Advance realDt while ambientTime stays frozen at 0 until swoops expire
  const versionsBeforePause = instancedMeshes.map((m) => m.instanceMatrix.version);
  alebrijes.update(0, 0.5);
  assert.deepEqual(
    instancedMeshes.map((m) => m.instanceMatrix.version),
    versionsBeforePause,
    'paused reduced-motion ticks before swoop expiry must not upload instance matrices',
  );

  for (let step = 0; step < 30; step++) {
    alebrijes.update(0, 0.5);
  }
  assert.equal(uSwoop0Meta.value.x, -1, 'swoop slot 0 must expire under paused reduced-motion');
  assert.equal(uSwoop1Meta.value.x, -1, 'swoop slot 1 must expire under paused reduced-motion');
  assert.equal(alebrijes.hasNearby(2000, 2000, 52), false);

  // Once expired, repeated update(0) and update(0, 0.016) perform zero uploads
  const versionsAfterExpiry = instancedMeshes.map((m) => m.instanceMatrix.version);
  const stardustVersionAfterExpiry = stardustPos.version;
  for (let step = 0; step < 20; step++) {
    alebrijes.update(0);
    alebrijes.update(0, 0.016);
  }
  assert.deepEqual(
    instancedMeshes.map((m) => m.instanceMatrix.version),
    versionsAfterExpiry,
    'idle paused ticks with no active swoop must perform zero instanceMatrix uploads',
  );
  assert.equal(
    stardustPos.version,
    stardustVersionAfterExpiry,
    'idle paused ticks with no active swoop must perform zero stardust VBO uploads',
  );
});

test('createSoaringAlebrijes().getPositions() returns live { id, x, north, floor } coordinates for every flock member', () => {
  const scene = new THREE.Scene();
  const alebrijes = createSoaringAlebrijes(scene);
  const defs = alebrijes.getDefinitions();

  const initial = alebrijes.getPositions();
  assert.equal(initial.length, defs.length);
  for (let i = 0; i < defs.length; i += 1) {
    assert.equal(initial[i].id, defs[i].id);
    assert.equal(Number.isFinite(initial[i].x), true);
    assert.equal(Number.isFinite(initial[i].north), true);
    assert.equal(Number.isFinite(initial[i].floor), true);
  }

  alebrijes.update(4.5);
  const moved = alebrijes.getPositions();
  assert.equal(moved.length, defs.length);
  const movedCount = moved.filter(
    (pos, i) => Math.hypot(pos.x - initial[i].x, pos.north - initial[i].north) > 1,
  ).length;
  assert.equal(
    movedCount,
    defs.length,
    'all soaring alebrijes should advance to new live coordinates after update()',
  );
});

test('riding a trolley or cable car triggers throttled 450ms alebrije sightings while keeping disembark prompt intact', async () => {
  const vm = await import('node:vm');
  const hudSrc = readFileSync(new URL('../src/hud-session.js', import.meta.url), 'utf8');
  const recordMatch = hudSrc.match(/function recordAlebrijeSighting\([\s\S]*?\n {2}\}/);
  assert.ok(recordMatch, 'expected recordAlebrijeSighting() in src/hud-session.js');
  const fnMatch = hudSrc.match(/function checkInteractions\(\)\s*\{[\s\S]*?\n {2}\}/);
  assert.ok(fnMatch, 'expected checkInteractions() in src/hud-session.js');
  const idxSection4 = fnMatch[0].indexOf('// 4. Collect all in-range interaction candidates');
  assert.ok(idxSection4 > 0, 'expected section 4 marker in checkInteractions');
  const trimmedFn = `${fnMatch[0].slice(0, idxSection4)}\n  }`;

  const scene = new THREE.Scene();
  const soaring = createSoaringAlebrijes(scene);
  soaring.update(1.0);
  const targetDef = soaring.getDefinitions()[0];
  const spottedAlebrijes = new Set();
  const toasts = [];
  const announcements = [];
  const prompts = [];
  let queryCalls = 0;
  let persistCalls = 0;
  let syncCalls = 0;
  let nowMs = 1000;

  const sandbox = {
    self: { x: targetDef.cx, north: -targetDef.cz, floor: 10 },
    riding: { kind: 'cablecar', vehicle: {}, stopRequested: false },
    motion: { paused: false },
    sitting: false,
    photoMode: false,
    place: 'Skyway',
    events: [],
    spots: [],
    alebrijes: district.alebrijes,
    triggeredEvents: new Set(),
    eventCooldowns: new Map(),
    discoveredSpots: new Set(),
    spottedAlebrijes,
    lastAlebrijeSpotCheckAt: -Infinity,
    manualSelectionOrigin: null,
    manualSelectionId: null,
    actionCandidates: [],
    performance: { now: () => nowMs },
    setTransitEta: () => {},
    localizeStation: (st) => st?.name ?? '',
    localizeAlebrije: (def) => localizeAlebrije(def),
    persistJournalProgress: () => {
      persistCalls += 1;
    },
    districtMap: {
      syncProgress: () => {
        syncCalls += 1;
      },
      getWaypoint: () => null,
      clearWaypoint: () => {},
    },
    world: {
      yaw: 0,
      pitch: 1.1,
      setMood: () => {},
      transit: {
        getRiderPose: () => ({
          x: targetDef.cx,
          north: -targetDef.cz,
          floor: 10,
          nearStation: null,
          nextStation: { id: 'teleferico-norte:end', name: 'Mirador de las Estrellas' },
        }),
      },
      alebrijes: {
        querySighting: () => {
          queryCalls += 1;
          return {
            id: targetDef.id,
            x: targetDef.cx,
            north: -targetDef.cz,
            def: targetDef,
          };
        },
      },
    },
    cocoAudio: { playAlebrijeSwoop: () => {} },
    showToast: (title, detail) => toasts.push({ title, detail }),
    announcer: { announcePolite: (msg) => announcements.push(msg) },
    setPrompt: (action) => prompts.push(action),
    t: (k) => k,
    Math,
    Number,
    Set,
    Map,
    Infinity,
  };

  const checkInteractions = vm.runInNewContext(
    `(() => {\n${recordMatch[0]}\nreturn (${trimmedFn});\n})()`,
    sandbox,
  );

  // First riding tick triggers querySighting, records sighting, emits toast + polite announcement, and keeps disembark prompt
  checkInteractions();
  assert.equal(queryCalls, 1);
  assert.equal(spottedAlebrijes.has(targetDef.id), true);
  assert.equal(persistCalls, 1);
  assert.equal(syncCalls, 1);
  assert.equal(toasts.length, 1);
  assert.equal(announcements.length, 1);
  assert.equal(prompts.at(-1)?.type, 'disembark');

  // Tick 200ms later is throttled (below 450ms)
  nowMs += 200;
  checkInteractions();
  assert.equal(queryCalls, 1, 'querySighting while riding must stay throttled at 450ms');

  // Tick 450ms later while motion.paused is true also runs querySighting
  nowMs += 300;
  sandbox.motion.paused = true;
  sandbox.resolveSelectedAction = (candidates) => ({
    candidates,
    active: candidates[0] ?? null,
    index: 0,
  });
  checkInteractions();
  assert.equal(queryCalls, 2, 'querySighting must run after 450ms even when motion.paused is true');
  assert.equal(prompts.at(-1)?.type, 'disembark-next');
});

test('hasNearby(400, 400, 52) returns false during a swoop ~256m away and true within maxDist of an alebrije or swoop target', () => {
  const scene = new THREE.Scene();
  const alebrijes = createSoaringAlebrijes(scene);

  // Trigger a swoop at (219, 219) -> hypot(400 - 219, 400 - 219) ~= 256.0m away from (400, 400)
  const triggered = alebrijes.triggerSwoop(219, 219, 0);
  assert.ok(triggered.length >= 1, 'expected at least one alebrije to enter swoop');

  assert.equal(
    alebrijes.hasNearby(400, 400, 52),
    false,
    'hasNearby(400, 400, 52) must return false when active swoop is ~256m away',
  );

  // Within maxDist of the swoop target returns true
  assert.equal(
    alebrijes.hasNearby(219, 219, 52),
    true,
    'hasNearby must return true within maxDist of active swoop target',
  );

  // Within maxDist of a soaring alebrije's current position (first alebrije starts at x=32, z=-78 => north=78) returns true
  assert.equal(
    alebrijes.hasNearby(32, 78, 52),
    true,
    'hasNearby must return true within maxDist of a soaring alebrije current position',
  );
});

test('60-second alebrije_swoop simulation reaches all alebrijes including eastern and hillside districts', () => {
  const swoopEvents = district.events.filter((ev) => ev.effect === 'alebrije_swoop');
  assert.equal(swoopEvents.length, worldCounts.swoopEvents);

  const hits = new Map(district.alebrijes.map((a) => [a.id, 0]));

  for (const ev of swoopEvents) {
    const scene = new THREE.Scene();
    const alebrijes = createSoaringAlebrijes(scene);
    for (let t = 0; t <= 60; t += 0.5) {
      alebrijes.update(t);
      const triggered = alebrijes.triggerSwoop(ev.x, ev.north, ev.floor);
      for (const id of triggered) {
        hits.set(id, (hits.get(id) ?? 0) + 1);
      }
    }
  }

  for (const al of district.alebrijes) {
    assert.ok(
      (hits.get(al.id) ?? 0) >= 1,
      `expected ${al.id} (${al.district}) to receive >= 1 alebrije_swoop hit in 60s simulation`,
    );
  }
  for (const easternId of [
    'alebrije-linternas-moth',
    'alebrije-consejo-xolo',
    'alebrije-station-owl',
  ]) {
    assert.ok(
      (hits.get(easternId) ?? 0) >= 1,
      `expected eastern alebrije ${easternId} to receive local swoop hits`,
    );
  }
});

test('querySighting uses orbit-aware overhead threshold from resolveAlebrijeGroundPoint waypoints while preserving explicit overheadDist overrides', () => {
  const scene = new THREE.Scene();
  const alebrijes = createSoaringAlebrijes(scene, district.alebrijes, {
    clipSegment: () => 1,
  });
  alebrijes.update(2.5);

  for (const al of district.alebrijes) {
    const wp = resolveAlebrijeGroundPoint(al);
    const regionName = regionAt(wp.x, wp.north, wp.floor)?.[0] ?? '';
    assert.equal(
      isEnclosedLocation({ regionName }),
      false,
      `${al.id} resolveAlebrijeGroundPoint waypoint must be outdoor under real regionAt (got "${regionName}")`,
    );
    const otherIds = new Set(district.alebrijes.filter((d) => d.id !== al.id).map((d) => d.id));
    const sighting = alebrijes.querySighting({
      x: wp.x,
      north: wp.north,
      floor: wp.floor,
      spottedIds: otherIds,
    });
    assert.equal(
      sighting?.id,
      al.id,
      `expected positive overhead sighting for ${al.id} from its resolveAlebrijeGroundPoint waypoint`,
    );
  }

  // Explicit caller override overheadDist must still be respected (e.g., tight 10m radius excludes wide orbit)
  const serpent = district.alebrijes.find((a) => a.id === 'alebrije-panteon-serpent');
  assert.ok(serpent);
  const serpentWp = resolveAlebrijeGroundPoint(serpent);
  const nonSerpent = new Set(
    district.alebrijes.filter((d) => d.id !== serpent.id).map((d) => d.id),
  );
  const overridden = alebrijes.querySighting({
    x: serpentWp.x,
    north: serpentWp.north,
    floor: serpentWp.floor,
    overheadDist: 10,
    spottedIds: nonSerpent,
  });
  assert.equal(
    overridden,
    null,
    'explicit caller overheadDist=10 must override orbit-aware default threshold',
  );
});

test('querySighting with requireLook enforces camera cone checks and disables overhead and swoop bypasses', () => {
  const scene = new THREE.Scene();
  const alebrijes = createSoaringAlebrijes(scene);
  alebrijes.update(2.5);
  const defs = alebrijes.getDefinitions();
  const targetDef = defs[0];
  const otherIds = new Set(defs.filter((d) => d.id !== targetDef.id).map((d) => d.id));

  // Locate current world position of targetDef via ambient overhead query from standable Plaza of Memories ground
  const ambient = alebrijes.querySighting({
    x: targetDef.cx,
    north: -targetDef.cz - 6,
    floor: 0.9,
    spottedIds: otherIds,
  });
  assert.equal(ambient?.id, targetDef.id);

  // Viewer well inside overhead radius (15m south of bird)
  const viewerX = ambient.x;
  const viewerNorth = ambient.north - 15;
  const viewerFloor = 0;
  const dx = ambient.x - viewerX;
  const dy = ambient.y - (viewerFloor + 1.65);
  const dz = ambient.z - -viewerNorth;
  const aimYaw = Math.atan2(dx, -dz);
  const aimPitch = Math.atan2(dy, Math.hypot(dx, dz));

  // Framed bird inside cone is credited
  const framed = alebrijes.querySighting({
    x: viewerX,
    north: viewerNorth,
    floor: viewerFloor,
    yaw: aimYaw,
    pitch: aimPitch,
    minCosAngle: 0.85,
    spottedIds: otherIds,
    requireLook: true,
  });
  assert.equal(framed?.id, targetDef.id, 'framed alebrije inside camera cone must be credited');

  // Away-facing shot within overhead radius is rejected
  const away = alebrijes.querySighting({
    x: viewerX,
    north: viewerNorth,
    floor: viewerFloor,
    yaw: aimYaw + Math.PI,
    pitch: 0,
    minCosAngle: 0.85,
    spottedIds: otherIds,
    requireLook: true,
  });
  assert.equal(away, null, 'away-facing shot within overhead radius must not credit alebrije');

  // Downward shot within overhead radius is rejected
  const downward = alebrijes.querySighting({
    x: viewerX,
    north: viewerNorth,
    floor: viewerFloor,
    yaw: aimYaw,
    pitch: -0.4,
    minCosAngle: 0.85,
    spottedIds: otherIds,
    requireLook: true,
  });
  assert.equal(downward, null, 'downward shot within overhead radius must not credit alebrije');

  // Downward shots at every district alebrije orbit center are rejected
  for (const al of district.alebrijes) {
    const wp = resolveAlebrijeGroundPoint(al);
    const nonAl = new Set(defs.filter((d) => d.id !== al.id).map((d) => d.id));
    assert.equal(
      alebrijes.querySighting({
        x: wp.x,
        north: wp.north,
        floor: wp.floor,
        yaw: 0,
        pitch: -0.45,
        minCosAngle: 0.75,
        spottedIds: nonAl,
        requireLook: true,
      }),
      null,
      `downward Photo Mode shot at ${al.id} waypoint must return null`,
    );
  }

  // Exact overhead (horiz === 0): level/downward rejected, straight-up credited
  assert.equal(
    alebrijes.querySighting({
      x: ambient.x,
      north: ambient.north,
      floor: viewerFloor,
      yaw: 0,
      pitch: 0,
      minCosAngle: 0.8,
      spottedIds: otherIds,
      requireLook: true,
    }),
    null,
    'exact-overhead bird must not be credited when looking level',
  );
  assert.equal(
    alebrijes.querySighting({
      x: ambient.x,
      north: ambient.north,
      floor: viewerFloor,
      yaw: 0,
      pitch: Math.PI / 2,
      minCosAngle: 0.8,
      spottedIds: otherIds,
      requireLook: true,
    })?.id,
    targetDef.id,
    'exact-overhead bird must be credited when looking straight up',
  );

  // Non-finite yaw or pitch returns null instead of blind sighting
  for (const badLook of [
    { yaw: null, pitch: aimPitch },
    { yaw: aimYaw, pitch: null },
    { yaw: Number.NaN, pitch: aimPitch },
    { yaw: aimYaw, pitch: Number.POSITIVE_INFINITY },
    {},
  ]) {
    assert.equal(
      alebrijes.querySighting({
        x: ambient.x,
        north: ambient.north,
        floor: viewerFloor,
        ...badLook,
        minCosAngle: 0.68,
        spottedIds: otherIds,
        requireLook: true,
      }),
      null,
      'non-finite yaw or pitch with requireLook must return null',
    );
  }

  // Swooping bird 60m behind camera is spotted in ambient mode (even with overheadDist: 0) but rejected with requireLook: true
  const waveRes = alebrijes.reactToEmote('wave', ambient.x, ambient.north, viewerFloor, {
    actorId: 'cone-test',
  });
  assert.equal(waveRes?.type, 'swoop');
  alebrijes.update(0.5);
  const swoopId = waveRes.id;
  const nonSwoopIds = new Set(defs.filter((d) => d.id !== swoopId).map((d) => d.id));
  const swoopPos = alebrijes.querySighting({
    x: ambient.x,
    north: ambient.north,
    floor: viewerFloor,
    spottedIds: nonSwoopIds,
  });
  assert.equal(swoopPos?.id, swoopId);

  const behindViewerX = swoopPos.x;
  const behindViewerNorth = swoopPos.north - 60;
  const sdx = swoopPos.x - behindViewerX;
  const sdy = swoopPos.y - (viewerFloor + 1.65);
  const sdz = swoopPos.z - -behindViewerNorth;
  const swoopYaw = Math.atan2(sdx, -sdz);
  const swoopPitch = Math.atan2(sdy, Math.hypot(sdx, sdz));

  // Ambient query (requireLook: false) still spots swooping bird behind camera even with overheadDist: 0
  assert.equal(
    alebrijes.querySighting({
      x: behindViewerX,
      north: behindViewerNorth,
      floor: viewerFloor,
      yaw: swoopYaw + Math.PI,
      pitch: 0,
      overheadDist: 0,
      spottedIds: nonSwoopIds,
    })?.id,
    swoopId,
    'ambient querySighting keeps swoop spotting bypass when requireLook is false',
  );

  // Photo Mode (requireLook: true) rejects swooping bird behind camera
  assert.equal(
    alebrijes.querySighting({
      x: behindViewerX,
      north: behindViewerNorth,
      floor: viewerFloor,
      yaw: swoopYaw + Math.PI,
      pitch: 0,
      minCosAngle: 0.8,
      spottedIds: nonSwoopIds,
      requireLook: true,
    }),
    null,
    'requireLook: true must reject swooping bird behind camera',
  );

  // Photo Mode (requireLook: true) credits swooping bird when framed
  assert.equal(
    alebrijes.querySighting({
      x: behindViewerX,
      north: behindViewerNorth,
      floor: viewerFloor,
      yaw: swoopYaw,
      pitch: swoopPitch,
      minCosAngle: 0.8,
      spottedIds: nonSwoopIds,
      requireLook: true,
    })?.id,
    swoopId,
    'requireLook: true must credit swooping bird when framed inside camera cone',
  );
});

test('reactToEmote responds to wave, clap, cheer, and heart with cooldown, range, reducedMotion, and 2-slot swoop bounds', () => {
  const scene = new THREE.Scene();
  const alebrijes = createSoaringAlebrijes(scene);
  const defs = alebrijes.getDefinitions();
  const stardustPos = alebrijes.stardust.points.geometry.attributes.position;
  const swoop0Meta = alebrijes.stardust.points.material.uniforms.uSwoop0Meta.value;
  const swoop1Meta = alebrijes.stardust.points.material.uniforms.uSwoop1Meta.value;

  alebrijes.update(1.0);
  const plaza = defs[0]; // alebrije-plaza-jaguar around (0, 78)

  // Unsupported emote is ignored
  assert.equal(alebrijes.reactToEmote('unknown', plaza.cx, -plaza.cz, 0), null);

  // Out-of-range emote (> MAX_SWOOP_RANGE = 135m from all alebrijes) is ignored
  assert.equal(alebrijes.reactToEmote('wave', 600, 600, 0, { actorId: 'far-player' }), null);

  // wave triggers a swoop on nearest idle alebrije
  const waveRes = alebrijes.reactToEmote('wave', plaza.cx, -plaza.cz, 0, { actorId: 'p1' });
  assert.equal(waveRes?.type, 'swoop');
  assert.equal(waveRes?.emote, 'wave');
  assert.ok(swoop0Meta.x >= 0, 'expected GPU swoop slot 0 to be populated');

  // Immediate repeat by same actor is blocked by cooldown
  assert.equal(
    alebrijes.reactToEmote('cheer', plaza.cx, -plaza.cz, 0, { actorId: 'p1' }),
    null,
    'rapid repeated emote from same actor must respect cooldown',
  );

  // Second distinct actor can trigger cheer -> occupies slot 1
  const cheerRes = alebrijes.reactToEmote('cheer', plaza.cx, -plaza.cz, 0, { actorId: 'p2' });
  assert.equal(cheerRes?.type, 'swoop');
  assert.ok(swoop1Meta.x >= 0, 'expected GPU swoop slot 1 to be populated');

  // Third distinct actor while 2 swoop slots are busy falls back to stardust burst (never exceeds 2 GPU swoop slots)
  const vBefore3 = stardustPos.version;
  const thirdRes = alebrijes.reactToEmote('wave', plaza.cx, -plaza.cz, 0, { actorId: 'p3' });
  assert.equal(thirdRes?.type, 'stardust');
  assert.ok(stardustPos.version > vBefore3, 'expected stardust burst upload when swoop slots full');

  // After cooldown elapses (8s), clap and heart trigger stardust bursts, and reducedMotion forces stardust instead of swoop
  alebrijes.update(10.0);
  const vBeforeClap = stardustPos.version;
  const clapRes = alebrijes.reactToEmote('clap', plaza.cx, -plaza.cz, 0, { actorId: 'p1' });
  assert.equal(clapRes?.type, 'stardust');
  assert.equal(clapRes?.emote, 'clap');
  assert.ok(stardustPos.version > vBeforeClap);

  const heartRes = alebrijes.reactToEmote('heart', plaza.cx, -plaza.cz, 0, { actorId: 'p2' });
  assert.equal(heartRes?.type, 'stardust');
  assert.equal(heartRes?.emote, 'heart');

  alebrijes.update(18.0);
  const reducedRes = alebrijes.reactToEmote('wave', plaza.cx, -plaza.cz, 0, {
    actorId: 'p1',
    reducedMotion: true,
  });
  assert.equal(
    reducedRes?.type,
    'stardust',
    'reducedMotion must emit stardust instead of starting a dive swoop',
  );

  // Verify src/world.js wires triggerLocalEmote and triggerEmote to alebrijes?.reactToEmote
  const worldSrc = readFileSync(new URL('../src/world.js', import.meta.url), 'utf8');
  assert.match(
    worldSrc,
    /triggerLocalEmote\([\s\S]*?alebrijes\?\.reactToEmote\?\.\(emote,\s*origin\.x,\s*origin\.north,\s*origin\.floor/,
    'src/world.js triggerLocalEmote must forward emotes to alebrijes.reactToEmote',
  );
  assert.match(
    worldSrc,
    /triggerEmote\([\s\S]*?alebrijes\?\.reactToEmote\?\.\(emote,\s*origin\.x,\s*origin\.north,\s*origin\.floor/,
    'src/world.js triggerEmote must forward remote emotes to alebrijes.reactToEmote',
  );
});

test('overlapping reactToEmote and triggerSwoop share the 4-slot budget without evicting active or draining trails', () => {
  const scene = new THREE.Scene();
  const alebrijes = createSoaringAlebrijes(scene);
  const defs = alebrijes.getDefinitions();
  const uniforms = alebrijes.stardust.points.material.uniforms;
  const getActiveSlots = () =>
    [
      uniforms.uSwoop0Meta.value.x,
      uniforms.uSwoop1Meta.value.x,
      uniforms.uSwoop2Meta.value.x,
      uniforms.uSwoop3Meta.value.x,
    ].filter((idx) => idx >= 0);

  alebrijes.update(1.0);
  const plaza = defs[0];

  // 2 emote swoops occupy 2 of the 4 uniform slots
  const emote1 = alebrijes.reactToEmote('wave', plaza.cx, -plaza.cz, 0, { actorId: 'e1' });
  const emote2 = alebrijes.reactToEmote('cheer', plaza.cx, -plaza.cz, 0, { actorId: 'e2' });
  assert.equal(emote1?.type, 'swoop');
  assert.equal(emote2?.type, 'swoop');
  const emoteIdx1 = defs.findIndex((d) => d.id === emote1.id);
  const emoteIdx2 = defs.findIndex((d) => d.id === emote2.id);

  // Overlapping landmark triggerSwoop claims the remaining 2 slots without evicting emote swoops
  const landmark1 = alebrijes.triggerSwoop(0, 315, 0);
  assert.equal(landmark1.length, 2, 'triggerSwoop must start 2 swoops when 2 of 4 slots are free');
  const activeAfterOverlap = getActiveSlots();
  assert.equal(activeAfterOverlap.length, 4, 'expected 4 total occupied uniform slots');
  assert.ok(activeAfterOverlap.includes(emoteIdx1), 'emote swoop 1 must not be evicted');
  assert.ok(activeAfterOverlap.includes(emoteIdx2), 'emote swoop 2 must not be evicted');

  // Additional triggerSwoop while all 4 slots are occupied must return [] and evict nothing
  const overflowLandmark = alebrijes.triggerSwoop(118, 122, 0);
  assert.deepEqual(overflowLandmark, [], 'triggerSwoop must not exceed 4-slot budget');
  assert.deepEqual(getActiveSlots(), activeAfterOverlap, 'no active swoop may be evicted');

  // Find shortest swoop end time, advance just past u = 1 so it is draining in trailSwoop
  const metas = [
    uniforms.uSwoop0Meta.value,
    uniforms.uSwoop1Meta.value,
    uniforms.uSwoop2Meta.value,
    uniforms.uSwoop3Meta.value,
  ];
  const minEndTime = Math.min(...metas.map((m) => m.y + m.z));
  alebrijes.update(minEndTime + 0.1);
  assert.equal(
    getActiveSlots().length,
    4,
    'draining trail must still occupy its slot until TRAIL_MAX_LAG elapses',
  );
  assert.deepEqual(
    alebrijes.triggerSwoop(118, 122, 0),
    [],
    'triggerSwoop must respect draining trails occupying the 4-slot budget',
  );
  const emoteWhileDraining = alebrijes.reactToEmote('wave', plaza.cx, -plaza.cz, 0, {
    actorId: 'e3',
  });
  assert.equal(
    emoteWhileDraining?.type,
    'stardust',
    'reactToEmote must fall back to stardust when all 4 slots are occupied by active/draining trails',
  );

  // Reverse order: 2 landmark triggerSwoop calls fill all 4 slots; reactToEmote falls back to stardust
  alebrijes.update(30.0);
  assert.equal(getActiveSlots().length, 0);
  assert.equal(alebrijes.triggerSwoop(0, 78, 0).length, 2);
  assert.equal(alebrijes.triggerSwoop(0, 315, 0).length, 2);
  assert.equal(getActiveSlots().length, 4);
  const emoteWhenLandmarksFull = alebrijes.reactToEmote('wave', plaza.cx, -plaza.cz, 0, {
    actorId: 'e4',
  });
  assert.equal(
    emoteWhenLandmarksFull?.type,
    'stardust',
    'reactToEmote must fall back to stardust when 4 landmark swoops fill all slots',
  );
});

test('paused reduced-motion expires draining trailSwoop via realDt with zero instanceMatrix or VBO uploads', () => {
  const scene = new THREE.Scene();
  const alebrijes = createSoaringAlebrijes(scene);
  const defs = alebrijes.getDefinitions();
  const { instancedMeshes } = collectBatches(scene);
  const stardustPos = alebrijes.stardust.points.geometry.attributes.position;
  const { uSwoop0Meta } = alebrijes.stardust.points.material.uniforms;

  alebrijes.update(1.0);
  const plaza = defs[0];
  const emoteRes = alebrijes.reactToEmote('wave', plaza.cx, -plaza.cz, 0, { actorId: 'rm-1' });
  assert.equal(emoteRes?.type, 'swoop');
  const endTime = uSwoop0Meta.value.y + uSwoop0Meta.value.z;

  // Advance just past u = 1 so the swoop moves into draining trailSwoop
  const pauseTime = endTime + 0.05;
  alebrijes.update(pauseTime);
  assert.ok(uSwoop0Meta.value.x >= 0, 'draining trailSwoop should occupy slot 0');

  // Freeze time at pauseTime and advance realDt until draining trail expires
  const versionsAtPause = instancedMeshes.map((m) => m.instanceMatrix.version);
  const stardustVAtPause = stardustPos.version;

  // Still draining after 0.5s realDt -> zero uploads
  alebrijes.update(pauseTime, 0.5);
  assert.ok(
    uSwoop0Meta.value.x >= 0,
    'draining trailSwoop must remain active before TRAIL_MAX_LAG',
  );
  assert.deepEqual(
    instancedMeshes.map((m) => m.instanceMatrix.version),
    versionsAtPause,
    'paused ticks while trailSwoop drains must not upload instance matrices',
  );
  assert.equal(stardustPos.version, stardustVAtPause);

  // Advance another 3.0s realDt (> TRAIL_MAX_LAG) -> trailSwoop expires, uniform resets, still zero uploads
  alebrijes.update(pauseTime, 3.0);
  assert.equal(uSwoop0Meta.value.x, -1, 'draining trailSwoop must expire via realDt when paused');
  assert.deepEqual(
    instancedMeshes.map((m) => m.instanceMatrix.version),
    versionsAtPause,
    'expiring a draining trailSwoop while paused must not upload instance matrices',
  );
  assert.equal(
    stardustPos.version,
    stardustVAtPause,
    'expiring a draining trailSwoop while paused must not upload stardust VBOs',
  );
});

test('queryNearestAudioTarget returns closest creature in range, populates caller scratch without allocating, reflects swoops, and returns null outside range', () => {
  const scene = new THREE.Scene();
  const alebrijes = createSoaringAlebrijes(scene);

  const scratch = {
    id: '',
    archetype: null,
    wingBeatRate: 0,
    x: 0,
    y: 0,
    z: 0,
    north: 0,
    horizDist: 0,
    dist: 0,
    swooping: false,
  };

  // First alebrije (plaza jaguar) starts at x=32, y=26, z=-78 (north=78)
  const hit = alebrijes.queryNearestAudioTarget(32, 78, 0, 42, scratch);
  assert.equal(hit, scratch, 'must return the caller-owned scratch object directly');
  assert.equal(hit.id, district.alebrijes[0].id);
  assert.equal(hit.archetype, 'jaguar');
  assert.equal(hit.wingBeatRate, district.alebrijes[0].wingBeatRate);
  assert.ok(Math.abs(hit.x - 32) < 1e-4);
  assert.ok(Math.abs(hit.y - 26) < 1e-4);
  assert.ok(Math.abs(hit.z - -78) < 1e-4);
  assert.ok(Math.abs(hit.north - 78) < 1e-4);
  assert.ok(hit.horizDist < 1e-4, `expected ~0 horizDist, got ${hit.horizDist}`);
  assert.ok(Math.abs(hit.dist - (26 - 1.65)) < 1e-3, `expected 3D dist from eyeY, got ${hit.dist}`);
  assert.equal(hit.swooping, false);

  // Far away from all orbits returns null
  assert.equal(alebrijes.queryNearestAudioTarget(2000, 2000, 0, 42, scratch), null);

  // Non-finite or non-positive range returns null
  assert.equal(alebrijes.queryNearestAudioTarget(Number.NaN, 78, 0, 42, scratch), null);
  assert.equal(alebrijes.queryNearestAudioTarget(32, 78, 0, 0, scratch), null);

  // Triggering a swoop near (32, 78) marks the target as swooping and lowers its 3D distance
  const distBeforeSwoop = hit.dist;
  const triggered = alebrijes.triggerSwoop(32, 78, 0);
  assert.ok(triggered.length >= 1);
  alebrijes.update(2.2, 2.2);
  const swoopHit = alebrijes.queryNearestAudioTarget(32, 78, 0, 42, scratch);
  assert.equal(swoopHit, scratch, 'must continue reusing caller scratch during swoop');
  assert.equal(swoopHit.swooping, true, 'must reflect active swoop dive state');
  assert.ok(
    swoopHit.dist < distBeforeSwoop,
    `expected diving alebrije 3D distance (${swoopHit.dist}) < orbit distance (${distBeforeSwoop})`,
  );
});

test('hasNearby with 92m sightline threshold reaches outer-ridge NPCs while default 52m contract stays unchanged for outer arch', () => {
  const scene = new THREE.Scene();
  const alebrijes = createSoaringAlebrijes(scene);
  const outerIds = ['npc-arco-w'];
  const hillsideCoveredIds = ['npc-hill-w-upper-t6', 'npc-crown-musician', 'npc-crown-guide'];
  const targets = [...outerIds, ...hillsideCoveredIds].map((id) => {
    const def = district.npcs.find((n) => n.id === id);
    assert.ok(def, `expected ${id} in shared/district.json`);
    return def;
  });

  const reachedAt92 = new Set();
  const reachedAtDefault52 = new Set();
  // Sample 90s of soaring orbits in 0.5s increments across each NPC's patrol waypoints
  for (let step = 0; step <= 180; step++) {
    alebrijes.update(step * 0.5, 0.5);
    for (const def of targets) {
      for (const [x, north] of def.path) {
        if (alebrijes.hasNearby(x, north, 92)) reachedAt92.add(def.id);
        if (alebrijes.hasNearby(x, north)) reachedAtDefault52.add(def.id);
      }
    }
  }

  for (const id of hillsideCoveredIds) {
    assert.equal(
      reachedAtDefault52.has(id),
      true,
      `expected ${id} to now be reached within default 52m by the hillside alebrijes`,
    );
  }
  for (const id of outerIds) {
    assert.equal(
      reachedAt92.has(id),
      true,
      `expected ${id} to be reachable via hasNearby(x, north, 92) at closest alebrije approach`,
    );
    assert.equal(
      reachedAtDefault52.has(id),
      false,
      `expected default hasNearby(x, north) (52m) contract to remain unchanged for ${id}`,
    );
  }
});

test('reactToEmote returns archetype and finite coordinates for both swoop and stardust reactions', () => {
  const scene = new THREE.Scene();
  const alebrijes = createSoaringAlebrijes(scene);
  const defs = alebrijes.getDefinitions();
  const byId = new Map(defs.map((d) => [d.id, d]));

  alebrijes.update(2.0, 0.016);
  const plaza = defs[0];

  const swoopRes = alebrijes.reactToEmote('wave', plaza.cx, -plaza.cz, 0, { actorId: 'local' });
  assert.ok(swoopRes, 'expected wave to trigger a swoop reaction');
  assert.equal(swoopRes.type, 'swoop');
  assert.equal(swoopRes.emote, 'wave');
  assert.equal(swoopRes.archetype, byId.get(swoopRes.id)?.archetype);
  assert.equal(typeof swoopRes.archetype, 'string');
  assert.ok(Number.isFinite(swoopRes.x), 'swoopRes.x must be finite');
  assert.ok(Number.isFinite(swoopRes.y), 'swoopRes.y must be finite');
  assert.ok(Number.isFinite(swoopRes.north), 'swoopRes.north must be finite');

  const stardustRes = alebrijes.reactToEmote('clap', plaza.cx, -plaza.cz, 0, { actorId: 'peer-2' });
  assert.ok(stardustRes, 'expected clap to trigger a stardust reaction');
  assert.equal(stardustRes.type, 'stardust');
  assert.equal(stardustRes.emote, 'clap');
  assert.equal(stardustRes.archetype, byId.get(stardustRes.id)?.archetype);
  assert.equal(typeof stardustRes.archetype, 'string');
  assert.ok(Number.isFinite(stardustRes.x), 'stardustRes.x must be finite');
  assert.ok(Number.isFinite(stardustRes.y), 'stardustRes.y must be finite');
  assert.ok(Number.isFinite(stardustRes.north), 'stardustRes.north must be finite');
});

test('Reduced Motion stardust burst advances uBurstTime under frozen ambientTime without touching instanceMatrix and stops updating after expiration', () => {
  const scene = new THREE.Scene();
  const alebrijes = createSoaringAlebrijes(scene);
  const defs = alebrijes.getDefinitions();
  const plaza = defs[0];

  const [bodies, wings, tails] = scene.children.filter((c) => c.isInstancedMesh);
  const uniforms = alebrijes.stardust.points.material.uniforms;
  const posAttr = alebrijes.stardust.points.geometry.attributes.position;
  const trailAttr = alebrijes.stardust.points.geometry.attributes.aTrail;

  // Initial normal frame
  alebrijes.update(12.0, 0.5);
  assert.equal(uniforms.uTime.value, 12.0);
  const bodyV0 = bodies.instanceMatrix.version;
  const wingV0 = wings.instanceMatrix.version;
  const tailV0 = tails.instanceMatrix.version;

  // Track uBurstTime writes with a setter spy
  let burstTimeWrites = 0;
  let burstTimeVal = uniforms.uBurstTime.value;
  Object.defineProperty(uniforms.uBurstTime, 'value', {
    configurable: true,
    enumerable: true,
    get() {
      return burstTimeVal;
    },
    set(v) {
      burstTimeWrites += 1;
      burstTimeVal = v;
    },
  });

  // Idle frozen frames before any burst must do zero uniform writes and zero matrix/VBO uploads
  const posVIdle = posAttr.version;
  for (let i = 0; i < 5; i++) {
    alebrijes.update(12.0, 0.5);
  }
  assert.equal(alebrijes.stardust.hasActiveBurst(), false);
  assert.equal(burstTimeWrites, 0, 'idle frozen ticks must perform zero uBurstTime writes');
  assert.equal(posAttr.version, posVIdle, 'idle frozen ticks must perform zero VBO uploads');
  assert.equal(bodies.instanceMatrix.version, bodyV0);
  assert.equal(wings.instanceMatrix.version, wingV0);
  assert.equal(tails.instanceMatrix.version, tailV0);

  // Trigger a Reduced Motion emote burst after the idle frozen stretch
  const res = alebrijes.reactToEmote('wave', plaza.cx, -plaza.cz, 0, {
    actorId: 'local',
    reducedMotion: true,
  });
  assert.equal(res?.type, 'stardust');
  assert.equal(alebrijes.stardust.hasActiveBurst(), true);
  const spawnTime = trailAttr.array[0];
  assert.equal(
    uniforms.uBurstTime.value,
    spawnTime,
    'burst spawnTime must align with current uBurstTime',
  );

  const posVBurst = posAttr.version;
  const trailVBurst = trailAttr.version;

  // Step frozen ambientTime with realDt until burst expires (>= 2.7s)
  for (let step = 0; step < 6; step++) {
    alebrijes.update(12.0, 0.5);
  }
  assert.equal(uniforms.uTime.value, 12.0, 'uTime must remain frozen during Reduced Motion');
  assert.ok(
    uniforms.uBurstTime.value - spawnTime >= 2.7,
    `uBurstTime must advance past max particle duration (>= 2.7s), got ${uniforms.uBurstTime.value - spawnTime}`,
  );
  assert.equal(alebrijes.stardust.hasActiveBurst(), false, 'burst must expire within 3 seconds');
  assert.equal(bodies.instanceMatrix.version, bodyV0, 'bodies must perform zero matrix uploads');
  assert.equal(wings.instanceMatrix.version, wingV0, 'wings must perform zero matrix uploads');
  assert.equal(tails.instanceMatrix.version, tailV0, 'tails must perform zero matrix uploads');
  assert.equal(posAttr.version, posVBurst, 'frozen ticks must not re-upload position VBO');
  assert.equal(trailAttr.version, trailVBurst, 'frozen ticks must not re-upload aTrail VBO');

  // Subsequent frozen ticks after expiration perform zero uniform writes and zero VBO uploads
  const writesAfterExpiry = burstTimeWrites;
  for (let i = 0; i < 5; i++) {
    alebrijes.update(12.0, 0.5);
  }
  assert.equal(
    burstTimeWrites,
    writesAfterExpiry,
    'post-expiry frozen ticks must perform zero uBurstTime uniform writes',
  );
  assert.equal(posAttr.version, posVBurst);
  assert.equal(bodies.instanceMatrix.version, bodyV0);
});

test('Reduced Motion triggerSwoop emits immediate bursts under frozen ambientTime without occupying swoop slots or touching instanceMatrix', () => {
  const scene = new THREE.Scene();
  const alebrijes = createSoaringAlebrijes(scene);
  const defs = alebrijes.getDefinitions();
  const plaza = defs[0];

  const [bodies, wings, tails] = scene.children.filter((c) => c.isInstancedMesh);
  const uniforms = alebrijes.stardust.points.material.uniforms;
  const posAttr = alebrijes.stardust.points.geometry.attributes.position;
  const trailAttr = alebrijes.stardust.points.geometry.attributes.aTrail;
  const getActiveSwoopSlots = () =>
    [
      uniforms.uSwoop0Meta.value.x,
      uniforms.uSwoop1Meta.value.x,
      uniforms.uSwoop2Meta.value.x,
      uniforms.uSwoop3Meta.value.x,
    ].filter((idx) => idx >= 0);

  // Initial normal frame
  alebrijes.update(12.0, 0.5);
  assert.equal(uniforms.uTime.value, 12.0);
  const bodyV0 = bodies.instanceMatrix.version;
  const wingV0 = wings.instanceMatrix.version;
  const tailV0 = tails.instanceMatrix.version;

  let burstTimeWrites = 0;
  let burstTimeVal = uniforms.uBurstTime.value;
  Object.defineProperty(uniforms.uBurstTime, 'value', {
    configurable: true,
    enumerable: true,
    get() {
      return burstTimeVal;
    },
    set(v) {
      burstTimeWrites += 1;
      burstTimeVal = v;
    },
  });

  // Idle frozen ticks before triggerSwoop
  for (let i = 0; i < 4; i++) {
    alebrijes.update(12.0, 0.5);
  }
  assert.equal(burstTimeWrites, 0);

  const triggered = alebrijes.triggerSwoop(plaza.cx, -plaza.cz, 0, { reducedMotion: true });
  assert.ok(
    Array.isArray(triggered) && triggered.length >= 1 && triggered.length <= 2,
    `Reduced Motion triggerSwoop must return 1-2 selected alebrije IDs, got ${JSON.stringify(triggered)}`,
  );
  assert.deepEqual(
    getActiveSwoopSlots(),
    [],
    'Reduced Motion triggerSwoop must not occupy any GPU swoop uniform slots',
  );
  assert.equal(
    alebrijes.stardust.hasActiveBurst(),
    true,
    'Reduced Motion triggerSwoop must immediately activate stardust bursts',
  );
  const spawnTime = trailAttr.array[0];
  assert.equal(uniforms.uBurstTime.value, spawnTime, 'burst spawnTime must align with uBurstTime');

  const posVBurst = posAttr.version;
  const trailVBurst = trailAttr.version;

  // Step frozen ambientTime with realDt until bursts expire (>= 2.7s)
  for (let step = 0; step < 6; step++) {
    alebrijes.update(12.0, 0.5);
  }
  assert.equal(uniforms.uTime.value, 12.0, 'uTime must remain frozen during Reduced Motion');
  assert.ok(
    uniforms.uBurstTime.value - spawnTime >= 2.7,
    `uBurstTime must advance past max burst duration (>= 2.7s), got ${uniforms.uBurstTime.value - spawnTime}`,
  );
  assert.equal(alebrijes.stardust.hasActiveBurst(), false, 'bursts must expire within 3 seconds');
  assert.equal(bodies.instanceMatrix.version, bodyV0, 'bodies must perform zero matrix uploads');
  assert.equal(wings.instanceMatrix.version, wingV0, 'wings must perform zero matrix uploads');
  assert.equal(tails.instanceMatrix.version, tailV0, 'tails must perform zero matrix uploads');
  assert.equal(posAttr.version, posVBurst, 'frozen ticks must not re-upload position VBO');
  assert.equal(trailAttr.version, trailVBurst, 'frozen ticks must not re-upload aTrail VBO');

  // Post-expiry frozen ticks perform zero uBurstTime writes
  const writesAfterExpiry = burstTimeWrites;
  for (let i = 0; i < 5; i++) {
    alebrijes.update(12.0, 0.5);
  }
  assert.equal(
    burstTimeWrites,
    writesAfterExpiry,
    'post-expiry frozen ticks must perform zero uBurstTime uniform writes',
  );

  // Backward compatibility: 3-argument triggerSwoop defaults reducedMotion to false and allocates swoop slots
  const normalTriggered = alebrijes.triggerSwoop(plaza.cx, -plaza.cz, 0);
  assert.ok(normalTriggered.length >= 1, '3-arg triggerSwoop must still trigger normal swoops');
  assert.equal(
    getActiveSwoopSlots().length,
    normalTriggered.length,
    '3-arg triggerSwoop must allocate GPU swoop uniform slots',
  );
});

test('hud-session playAlebrijeEmoteAudio routes swoops and stardust bursts to panned archetype audio and gates distant remote emotes', async () => {
  const vm = await import('node:vm');
  const hudSrc = readFileSync(new URL('../src/hud-session.js', import.meta.url), 'utf8');
  const rangeMatch = hudSrc.match(/const REMOTE_ALEBRIJE_REACTION_AUDIBLE_RANGE = \d+;/);
  const fnMatch = hudSrc.match(/function playAlebrijeEmoteAudio\([\s\S]*?\n {2}\}/);
  assert.ok(rangeMatch, 'expected REMOTE_ALEBRIJE_REACTION_AUDIBLE_RANGE in src/hud-session.js');
  assert.ok(fnMatch, 'expected playAlebrijeEmoteAudio in src/hud-session.js');

  const swoopCalls = [];
  const chimeCalls = [];
  const sandbox = {
    self: { id: 'me', x: 0, north: 78, floor: 0.9 },
    riding: null,
    place: 'Plaza of Memories',
    regionAt,
    isEnclosedLocation,
    world: { yaw: 0 },
    cocoAudio: {
      playAlebrijeSwoop: (pan, archetype, gainScale) =>
        swoopCalls.push({ pan, archetype, gainScale }),
      playAlebrijeChime: (pan, archetype, gainScale) =>
        chimeCalls.push({ pan, archetype, gainScale }),
    },
    Math,
    Number,
  };

  const playAlebrijeEmoteAudio = vm.runInNewContext(
    `(() => {\n${rangeMatch[0]}\n${fnMatch[0]}\nreturn playAlebrijeEmoteAudio;\n})()`,
    sandbox,
  );

  const expectedCurve = (dist) =>
    dist >= 96 ? 0 : dist <= 18 ? 1 : (1 - (dist - 18) / (96 - 18)) ** 2.2;

  // Local swoop to the east at 20m pans right (+0.75) with matching archetype and slight attenuation
  assert.equal(
    playAlebrijeEmoteAudio(
      {
        id: 'alebrije-plaza-jaguar',
        type: 'swoop',
        emote: 'wave',
        archetype: 'jaguar',
        x: 20,
        y: 26,
        north: 78,
      },
      false,
    ),
    true,
  );
  assert.equal(swoopCalls.length, 1);
  assert.equal(swoopCalls[0].archetype, 'jaguar');
  assert.ok(Math.abs(swoopCalls[0].pan - 0.75) < 1e-6);
  assert.ok(Math.abs(swoopCalls[0].gainScale - expectedCurve(20)) < 1e-6);

  // Local stardust burst (clap/heart/Reduced Motion) at 18m reference distance plays at full gain (1.0)
  assert.equal(
    playAlebrijeEmoteAudio(
      {
        id: 'alebrije-canal-owl',
        type: 'stardust',
        emote: 'clap',
        archetype: 'owl',
        x: -18,
        y: 30,
        north: 78,
      },
      false,
    ),
    true,
  );
  assert.equal(chimeCalls.length, 1);
  assert.equal(chimeCalls[0].archetype, 'owl');
  assert.ok(Math.abs(chimeCalls[0].pan - -0.75) < 1e-6);
  assert.equal(chimeCalls[0].gainScale, 1);

  // Mid-range remote reaction (40m) plays panned audio attenuated along the power curve
  assert.equal(
    playAlebrijeEmoteAudio(
      {
        id: 'alebrije-plaza-jaguar',
        type: 'swoop',
        emote: 'cheer',
        archetype: 'quetzal',
        x: 40,
        y: 24,
        north: 78,
      },
      true,
    ),
    true,
  );
  assert.equal(swoopCalls.length, 2);
  assert.equal(swoopCalls[1].archetype, 'quetzal');
  assert.ok(Math.abs(swoopCalls[1].gainScale - expectedCurve(40)) < 1e-6);
  assert.ok(swoopCalls[1].gainScale < 0.6 && swoopCalls[1].gainScale > 0.4);

  // Near-cutoff remote reaction (85m, rawGain ~= 0.013 < 0.03 audibility floor) stays silent
  assert.equal(
    playAlebrijeEmoteAudio(
      {
        id: 'alebrije-canal-owl',
        type: 'stardust',
        emote: 'heart',
        archetype: 'owl',
        x: 85,
        y: 28,
        north: 78,
      },
      true,
    ),
    false,
  );
  assert.equal(chimeCalls.length, 1, 'sub-floor remote reaction must not play audio');

  // Distant remote reaction outside audible range stays silent
  assert.equal(
    playAlebrijeEmoteAudio(
      {
        id: 'alebrije-summit-eagle',
        type: 'swoop',
        emote: 'wave',
        archetype: 'eagle',
        x: 0,
        y: 46,
        north: 465,
      },
      true,
    ),
    false,
  );
  assert.equal(swoopCalls.length, 2, 'out-of-range remote reaction must not play audio');
  assert.equal(chimeCalls.length, 1);

  // Distant local reactions (> 96m, e.g. 130m) remain softly audible at the 0.15 minimum floor
  assert.equal(
    playAlebrijeEmoteAudio(
      {
        id: 'alebrije-summit-eagle',
        type: 'swoop',
        emote: 'wave',
        archetype: 'eagle',
        x: 130,
        y: 46,
        north: 78,
      },
      false,
    ),
    true,
  );
  assert.equal(swoopCalls.length, 3);
  assert.equal(swoopCalls[2].gainScale, 0.15);

  assert.equal(
    playAlebrijeEmoteAudio(
      {
        id: 'alebrije-summit-eagle',
        type: 'stardust',
        emote: 'clap',
        archetype: 'eagle',
        x: -130,
        y: 46,
        north: 78,
      },
      false,
    ),
    true,
  );
  assert.equal(chimeCalls.length, 2);
  assert.equal(chimeCalls[1].gainScale, 0.15);

  // Verify case 'emote' invokes playAlebrijeEmoteAudio for both local and remote emotes
  assert.match(
    hudSrc,
    /case 'emote':[\s\S]*?const reaction = world\.triggerLocalEmote\(packet\.emote,\s*self\);\s*playAlebrijeEmoteAudio\(reaction,\s*false\);/,
  );
  assert.match(
    hudSrc,
    /const reaction = world\.triggerEmote\(packet\.id,\s*packet\.emote,\s*others\.get\(packet\.id\)\);\s*playAlebrijeEmoteAudio\(reaction,\s*true\);/,
  );

  // Enclosed listeners (caves, tunnels, gyms, shops, casas) stay silent for both local and remote reactions
  const enclosedRegions = new Map();
  for (const w of district.walks) {
    if (isEnclosedLocation({ regionName: w[0] }) && !enclosedRegions.has(w[0])) {
      enclosedRegions.set(w[0], {
        x: (w[1] + w[2]) / 2,
        north: (w[3] + w[4]) / 2,
        floor: w[5],
      });
    }
  }
  assert.ok(
    enclosedRegions.size >= 38,
    `expected >= 38 enclosed walk regions, got ${enclosedRegions.size}`,
  );
  const swoopsBeforeIndoor = swoopCalls.length;
  const chimesBeforeIndoor = chimeCalls.length;
  for (const [name, pt] of enclosedRegions) {
    sandbox.self = { id: 'me', x: pt.x, north: pt.north, floor: pt.floor };
    sandbox.place = name;
    sandbox.riding = null;
    assert.equal(
      playAlebrijeEmoteAudio(
        {
          id: 'alebrije-plaza-jaguar',
          type: 'swoop',
          archetype: 'jaguar',
          x: pt.x + 5,
          north: pt.north,
        },
        true,
      ),
      false,
      `remote swoop audio must stay silent inside ${name}`,
    );
    assert.equal(
      playAlebrijeEmoteAudio(
        {
          id: 'alebrije-plaza-jaguar',
          type: 'stardust',
          archetype: 'jaguar',
          x: pt.x + 5,
          north: pt.north,
        },
        false,
      ),
      false,
      `local stardust audio must stay silent inside ${name}`,
    );
  }
  assert.equal(swoopCalls.length, swoopsBeforeIndoor);
  assert.equal(chimeCalls.length, chimesBeforeIndoor);

  // Outdoor Callejón de la Panadería and open-air transit rides keep emote audio active
  const panaderia = district.quads.find((q) => q[0] === 'Callejón de la Panadería');
  assert.ok(panaderia);
  sandbox.self = {
    id: 'me',
    x: (panaderia[1] + panaderia[3] + panaderia[5] + panaderia[7]) / 4,
    north: (panaderia[2] + panaderia[4] + panaderia[6] + panaderia[8]) / 4,
    floor: (panaderia[9] + panaderia[10]) / 2,
  };
  sandbox.place = 'Callejón de la Panadería';
  sandbox.riding = null;
  assert.equal(
    playAlebrijeEmoteAudio(
      {
        id: 'alebrije-plaza-jaguar',
        type: 'swoop',
        archetype: 'jaguar',
        x: sandbox.self.x + 10,
        north: sandbox.self.north,
      },
      true,
    ),
    true,
    'outdoor Callejón de la Panadería must still play emote audio',
  );
  // Open-air trolley riding above an enclosed shop must still play emote audio
  const sampleEnclosed = enclosedRegions.values().next().value;
  sandbox.self = {
    id: 'me',
    x: sampleEnclosed.x,
    north: sampleEnclosed.north,
    floor: sampleEnclosed.floor + 10,
  };
  sandbox.riding = { vehicle: 'trolley' };
  assert.equal(
    playAlebrijeEmoteAudio(
      {
        id: 'alebrije-plaza-jaguar',
        type: 'stardust',
        archetype: 'owl',
        x: sandbox.self.x + 8,
        north: sandbox.self.north,
      },
      true,
    ),
    true,
    'transit rides must still play alebrije emote audio',
  );
});

test('getPositionById returns live coordinates without allocating, supports custom out target, and refreshes after syncDefinitions', () => {
  const scene = new THREE.Scene();
  const alebrijes = createSoaringAlebrijes(scene, district.alebrijes);
  alebrijes.update(2.25);

  const allPositions = alebrijes.getPositions();
  assert.ok(allPositions.length > 1);
  const firstExpected = allPositions[0];
  const secondExpected = allPositions[1];

  const firstRef = alebrijes.getPositionById(firstExpected.id);
  assert.ok(firstRef);
  assert.deepEqual(firstRef, firstExpected);

  // Subsequent lookup reuses the same scratch object reference (0 heap allocations)
  const secondRef = alebrijes.getPositionById(secondExpected.id);
  assert.equal(secondRef, firstRef, 'default getPositionById must reuse scratch object');
  assert.deepEqual(secondRef, secondExpected);

  // Explicit out target is populated and returned without mutating the internal scratch object
  const customOut = { id: '', x: 0, north: 0, floor: 0 };
  const returnedCustom = alebrijes.getPositionById(firstExpected.id, customOut);
  assert.equal(returnedCustom, customOut);
  assert.deepEqual(customOut, firstExpected);
  assert.equal(secondRef.id, secondExpected.id);

  // Unknown or missing IDs return null
  assert.equal(alebrijes.getPositionById('alebrije-does-not-exist'), null);
  assert.equal(alebrijes.getPositionById(null), null);
  assert.equal(alebrijes.getPositionById(''), null);

  // syncDefinitions refreshes the ID lookup map
  const renamedDefs = district.alebrijes.map((def, idx) =>
    idx === 0 ? { ...def, id: 'alebrije-renamed-test' } : { ...def },
  );
  assert.equal(alebrijes.syncDefinitions(renamedDefs), true);
  assert.equal(alebrijes.getPositionById(firstExpected.id), null);
  const renamedPos = alebrijes.getPositionById('alebrije-renamed-test');
  assert.ok(renamedPos);
  assert.equal(renamedPos.id, 'alebrije-renamed-test');
  assert.ok(Number.isFinite(renamedPos.x) && Number.isFinite(renamedPos.north));

  alebrijes.dispose();
});

test('alebrije swoop wing phase integrates over dtTime so per-frame wing delta and cycle count stay bounded from 0s to 300s', () => {
  const jaguarDef = district.alebrijes.find((d) => d.id === 'alebrije-plaza-jaguar');
  assert.ok(jaguarDef, 'expected alebrije-plaza-jaguar in shared/district.json');

  const dt = 1 / 60;
  const swoopWindow = 5.2;
  const steps = Math.round(swoopWindow / dt);
  const maxFlapRate = jaguarDef.wingBeatRate * 1.45;
  const maxAmplitude = 0.58 + 0.14;
  // Theoretical peak per-frame flap delta: amplitude * maxFlapRate * dt + envelope derivative term
  const maxAllowedDelta = maxAmplitude * maxFlapRate * dt + 0.01;
  const expectedHalfCycles = (jaguarDef.wingBeatRate * swoopWindow * (1 + 0.9 / Math.PI)) / Math.PI;

  const mBody = new THREE.Matrix4();
  const mBodyInv = new THREE.Matrix4();
  const mLeft = new THREE.Matrix4();
  const mRight = new THREE.Matrix4();
  const mLocal = new THREE.Matrix4();
  const pos = new THREE.Vector3();
  const quat = new THREE.Quaternion();
  const scale = new THREE.Vector3();
  const euler = new THREE.Euler(0, 0, 0, 'XYZ');

  function readLeftFlap(bodies, wings, idx) {
    bodies.getMatrixAt(idx, mBody);
    wings.getMatrixAt(idx * 2, mLeft);
    wings.getMatrixAt(idx * 2 + 1, mRight);
    assert.ok(mLeft.determinant() > 0, 'left wing determinant must stay positive');
    assert.ok(mRight.determinant() > 0, 'right wing determinant must stay positive');
    mBodyInv.copy(mBody).invert();
    mLocal.multiplyMatrices(mBodyInv, mLeft);
    mLocal.decompose(pos, quat, scale);
    euler.setFromQuaternion(quat, 'XYZ');
    assert.ok(Number.isFinite(euler.z), 'wing flap angle must remain finite');
    return euler.z;
  }

  const results = [];
  for (const startTime of [0, 30, 120, 300]) {
    const scene = new THREE.Scene();
    const alebrijes = createSoaringAlebrijes(scene, [jaguarDef]);
    const { instancedMeshes } = collectBatches(scene);
    const bodies = instancedMeshes.find(
      (m) => m.count === 1 && m.material.emissiveIntensity === 1.25,
    );
    const wings = instancedMeshes.find((m) => m.count === 2);
    assert.ok(bodies && wings);

    if (startTime > 0) {
      alebrijes.update(startTime);
    }
    const startPos = alebrijes.getPositionById(jaguarDef.id);
    assert.ok(startPos);
    const triggered = alebrijes.triggerSwoop(startPos.x, startPos.north, 0);
    assert.deepEqual(triggered, [jaguarDef.id]);

    let prevFlap = readLeftFlap(bodies, wings, 0);
    let maxDelta = 0;
    let halfCycles = 0;
    for (let step = 1; step <= steps; step++) {
      alebrijes.update(startTime + step * dt, dt);
      const flap = readLeftFlap(bodies, wings, 0);
      const delta = Math.abs(flap - prevFlap);
      if (delta > maxDelta) maxDelta = delta;
      if ((prevFlap <= 0 && flap > 0) || (prevFlap >= 0 && flap < 0)) {
        halfCycles += 1;
      }
      prevFlap = flap;
    }

    assert.ok(
      maxDelta > 0.05 && maxDelta <= maxAllowedDelta,
      `startTime=${startTime}s peak wing delta ${maxDelta.toFixed(4)} rad exceeded bound ${maxAllowedDelta.toFixed(4)} rad`,
    );
    assert.ok(
      Math.abs(halfCycles - expectedHalfCycles) <= 1.5,
      `startTime=${startTime}s produced ${halfCycles} half-cycles (expected ~${expectedHalfCycles.toFixed(1)})`,
    );
    results.push({ startTime, maxDelta, halfCycles });
    alebrijes.dispose();
  }

  const deltaSpread =
    Math.max(...results.map((r) => r.maxDelta)) - Math.min(...results.map((r) => r.maxDelta));
  assert.ok(
    deltaSpread < 0.01,
    `peak wing delta must be independent of session duration, got spread ${deltaSpread.toFixed(4)} rad`,
  );
});

test('reduced-motion frozen ticks skip instanceMatrix uploads and syncDefinitions/negative dt keep wing phase finite without jumping', () => {
  const scene = new THREE.Scene();
  const alebrijes = createSoaringAlebrijes(scene, district.alebrijes);
  const { instancedMeshes } = collectBatches(scene);
  const bodies = instancedMeshes.find(
    (m) => m.count === district.alebrijes.length && m.material.emissiveIntensity === 1.25,
  );
  const wings = instancedMeshes.find((m) => m.count === district.alebrijes.length * 2);
  const tails = instancedMeshes.find(
    (m) => m.count === district.alebrijes.length && m.material.emissiveIntensity === 1.4,
  );
  assert.ok(bodies && wings && tails);

  const mBody = new THREE.Matrix4();
  const mBodyInv = new THREE.Matrix4();
  const mWing = new THREE.Matrix4();
  const mLocal = new THREE.Matrix4();
  const pos = new THREE.Vector3();
  const quat = new THREE.Quaternion();
  const scale = new THREE.Vector3();
  const euler = new THREE.Euler(0, 0, 0, 'XYZ');

  function readFlap(idx) {
    bodies.getMatrixAt(idx, mBody);
    wings.getMatrixAt(idx * 2, mWing);
    assert.ok(mWing.determinant() > 0);
    mBodyInv.copy(mBody).invert();
    mLocal.multiplyMatrices(mBodyInv, mWing);
    mLocal.decompose(pos, quat, scale);
    euler.setFromQuaternion(quat, 'XYZ');
    return euler.z;
  }

  alebrijes.update(45.0, 0.016);
  const flapAt45 = readFlap(0);
  const versionsBeforeFrozen = [
    bodies.instanceMatrix.version,
    wings.instanceMatrix.version,
    tails.instanceMatrix.version,
  ];

  // Frozen ticks (time === lastTime) with realDt = 0 and realDt > 0 must skip instanceMatrix uploads
  for (let i = 0; i < 10; i++) {
    alebrijes.update(45.0, i % 2 === 0 ? 0 : 0.016);
  }
  assert.deepEqual(
    [bodies.instanceMatrix.version, wings.instanceMatrix.version, tails.instanceMatrix.version],
    versionsBeforeFrozen,
    'reduced-motion frozen ticks must skip instanceMatrix uploads',
  );
  assert.ok(Math.abs(readFlap(0) - flapAt45) < 1e-6);

  // syncDefinitions resets lastTime = NaN before calling update(syncTime); wingPhase must stay finite and continuous
  const clonedDefs = district.alebrijes.map((def) => ({ ...def }));
  assert.equal(alebrijes.syncDefinitions(clonedDefs), true);
  const flapAfterSync = readFlap(0);
  assert.ok(Number.isFinite(flapAfterSync), 'wing flap must stay finite after syncDefinitions');
  assert.ok(
    Math.abs(flapAfterSync - flapAt45) < 1e-6,
    `syncDefinitions must not jump wing phase (${flapAt45} vs ${flapAfterSync})`,
  );

  // Negative time delta clamps dtTime to 0 so wing phase does not jump or become NaN
  alebrijes.update(44.5, 0.016);
  const flapAfterBackward = readFlap(0);
  assert.ok(Number.isFinite(flapAfterBackward), 'wing flap must stay finite on negative dt');
  assert.ok(
    Math.abs(flapAfterBackward - flapAfterSync) < 1e-6,
    `negative dt must not jump wing phase (${flapAfterSync} vs ${flapAfterBackward})`,
  );

  alebrijes.dispose();
});

test('isEnclosedLocation classifies caves, tunnels, gyms, and indoor buildings while allowing outdoor plazas and terraces', () => {
  // Mood gates
  assert.equal(isEnclosedLocation({ regionName: 'Plaza of Memories', mood: 'cave' }), true);
  assert.equal(isEnclosedLocation({ regionName: 'Plaza of Memories', mood: 'tunnel' }), true);
  assert.equal(isEnclosedLocation({ regionName: 'Plaza of Memories', mood: 'outdoor' }), false);

  // Spot kind gates
  for (const kind of ['cave', 'tunnel', 'fitness', 'meeting', 'supermarket']) {
    assert.equal(
      isEnclosedLocation({ regionName: '', mood: 'outdoor', spotKind: kind }),
      true,
      `expected spotKind=${kind} to be enclosed`,
    );
  }
  for (const kind of ['cafe', 'shop', 'shrine', 'rest', 'concert', 'station']) {
    assert.equal(
      isEnclosedLocation({ regionName: '', mood: 'outdoor', spotKind: kind }),
      false,
      `expected mixed/outdoor spotKind=${kind} without enclosed region to stay unblocked`,
    );
  }

  // Enclosed region patterns
  const enclosedSamples = [
    'Cenote Crystal Cave',
    'Marigold Vault Tunnel',
    'Plaza Fit Gym',
    'Supermercado Cempasúchil · 코코 슈퍼마켓',
    'Mercado Express · 서쪽 슈퍼마켓',
    'Casa del Consejo · 대회의실 센터',
    'Sala Mirador · 스카이 전망 회의실',
    'West Terrace 1 Casa',
    'Plaza Casa',
    'Callejón de la Panadería Casa',
    'Mirador del Acantilado Norte Casa',
    'Lantern Street Shop',
    'Café Marigold',
    'Panadería & Café Abuelita',
    'Café de la Estación · 중앙역 카페',
    'Chocolatería del Acantilado · 절벽 초콜릿 카페',
    'Café del Mirador · 서쪽 전망 카페',
    'Mausoleo de las Velas',
    'Palacio de los Recuerdos',
    'Arrival Checkpoint',
    'Crown Tower',
  ];
  for (const regionName of enclosedSamples) {
    assert.equal(
      isEnclosedLocation({ regionName }),
      true,
      `expected enclosed region "${regionName}" to be gated`,
    );
  }

  // Outdoor exceptions sharing interior vocabulary
  const outdoorSamples = [
    'Plaza Supermercado',
    'Callejón de la Panadería',
    'Mirador del Café Oeste',
    'Chocolatería del Acantilado',
    'Café de la Estación',
    'Plaza of Memories',
    'Plaza Abuelita',
    'Plaza del Consejo',
    'Mirador del Consejo',
    'Plaza Mercado Oeste',
    'Mercado de Guitarras',
    'Paseo del Gimnasio',
    'Acceso Túnel',
    'Rampa del Túnel Sur',
    'Sendero del Cenote',
    'Estación Central',
    '',
  ];
  for (const regionName of outdoorSamples) {
    assert.equal(
      isEnclosedLocation({ regionName }),
      false,
      `expected outdoor region "${regionName}" to stay unblocked`,
    );
  }

  // Verify coverage across all strictly indoor regions in district.interiors
  const interiorRegions = new Set();
  for (const pt of district.interiors) {
    const [x, north, floor] = Array.isArray(pt) ? pt : [pt.x, pt.north, pt.floor];
    const name = regionAt(x, north, floor)?.[0];
    if (name && name !== 'Estación Central') interiorRegions.add(name);
  }
  for (const regionName of interiorRegions) {
    assert.equal(
      isEnclosedLocation({ regionName }),
      true,
      `expected interior region "${regionName}" to be classified as enclosed`,
    );
  }
});

test('checkInteractions computes mood before checkAlebrijeSighting and gates indoor/underground sky sightings while keeping outdoor plazas and transit unblocked', async () => {
  const vm = await import('node:vm');
  const hudSrc = readFileSync(new URL('../src/hud-session.js', import.meta.url), 'utf8');
  const recordMatch = hudSrc.match(/function recordAlebrijeSighting\([\s\S]*?\n {2}\}/);
  assert.ok(recordMatch, 'expected recordAlebrijeSighting() in src/hud-session.js');
  const fnMatch = hudSrc.match(/function checkInteractions\(\)\s*\{[\s\S]*?\n {2}\}/);
  assert.ok(fnMatch, 'expected checkInteractions() in src/hud-session.js');
  const idxSection4 = fnMatch[0].indexOf('// 4. Collect all in-range interaction candidates');
  assert.ok(idxSection4 > 0, 'expected section 4 marker in checkInteractions');
  const trimmedFn = `${fnMatch[0].slice(0, idxSection4)}\n  }`;

  const targetDef = district.alebrijes[0];
  let nowMs = 1000;
  let queryCalls = 0;
  const callOrder = [];
  const spottedAlebrijes = new Set();

  const sandbox = {
    self: { x: 0, north: 0, floor: 0 },
    riding: null,
    motion: { paused: false },
    sitting: false,
    photoMode: false,
    place: '',
    events: [],
    spots: district.spots,
    alebrijes: district.alebrijes,
    triggeredEvents: new Set(),
    eventCooldowns: new Map(),
    discoveredSpots: new Set(district.spots.map((s) => s.id)),
    spottedAlebrijes,
    lastAlebrijeSpotCheckAt: -Infinity,
    manualSelectionOrigin: null,
    manualSelectionId: null,
    actionCandidates: [],
    performance: { now: () => nowMs },
    regionAt,
    isEnclosedLocation,
    setTransitEta: () => {},
    localizeStation: (st) => st?.name ?? '',
    localizeAlebrije: (def) => localizeAlebrije(def),
    persistJournalProgress: () => {},
    districtMap: {
      syncProgress: () => {},
      getWaypoint: () => null,
      clearWaypoint: () => {},
    },
    world: {
      yaw: 0,
      pitch: 0.9,
      setMood: (m) => {
        callOrder.push(`mood:${m}`);
      },
      transit: {
        getRiderPose: () => ({
          x: 0,
          north: 80,
          floor: 10,
          nearStation: null,
          nextStation: null,
        }),
      },
      alebrijes: {
        querySighting: () => {
          queryCalls += 1;
          callOrder.push('querySighting');
          return {
            id: targetDef.id,
            x: targetDef.cx,
            north: -targetDef.cz,
            def: targetDef,
          };
        },
      },
    },
    cocoAudio: { playAlebrijeSwoop: () => {} },
    showToast: () => {},
    announcer: { announcePolite: () => {} },
    setPrompt: () => {},
    t: (k) => k,
    Math,
    Number,
    Set,
    Map,
    Infinity,
  };

  const checkInteractions = vm.runInNewContext(
    `(() => {\n${recordMatch[0]}\nreturn (${trimmedFn});\n})()`,
    sandbox,
  );

  // 1. Cave, tunnel, gym, and every strictly enclosed indoor spot must trigger 0 sky sightings
  const interiorRegionSet = new Set();
  for (const pt of district.interiors) {
    const [x, north, floor] = Array.isArray(pt) ? pt : [pt.x, pt.north, pt.floor];
    const name = regionAt(x, north, floor)?.[0];
    if (name && name !== 'Estación Central') interiorRegionSet.add(name);
  }
  const enclosedSpots = district.spots.filter((s) => {
    const reg = regionAt(s.x, s.north, s.floor)?.[0] ?? '';
    return (
      interiorRegionSet.has(reg) || s.kind === 'cave' || s.kind === 'tunnel' || s.kind === 'fitness'
    );
  });
  assert.equal(enclosedSpots.length, 40, 'expected 40 strictly enclosed/underground spots');

  for (const spot of enclosedSpots) {
    nowMs += 500;
    sandbox.self = { x: spot.x, north: spot.north, floor: spot.floor };
    sandbox.place = regionAt(spot.x, spot.north, spot.floor)?.[0] ?? '';
    spottedAlebrijes.clear();
    const before = queryCalls;
    checkInteractions();
    assert.equal(
      queryCalls,
      before,
      `expected 0 sky sighting queries inside enclosed spot ${spot.id} (${sandbox.place})`,
    );
  }

  // 2. Outdoor plazas and streets sharing interior vocabulary must set mood before querying sightings
  const outdoorSpotIds = [
    'spot-plaza-supermercado',
    'plaza-mirador-w',
    'plaza-acantilado',
    'plaza-estacion',
    'plaza-ofrenda',
  ];
  for (const id of outdoorSpotIds) {
    const spot = district.spots.find((s) => s.id === id);
    assert.ok(spot, `expected outdoor spot ${id}`);
    nowMs += 500;
    callOrder.length = 0;
    spottedAlebrijes.clear();
    sandbox.self = { x: spot.x, north: spot.north, floor: spot.floor };
    sandbox.place = regionAt(spot.x, spot.north, spot.floor)?.[0] ?? '';
    const before = queryCalls;
    checkInteractions();
    assert.equal(
      queryCalls,
      before + 1,
      `expected outdoor spot ${id} (${sandbox.place}) to trigger sky sighting query`,
    );
    assert.deepEqual(
      callOrder,
      ['mood:outdoor', 'querySighting'],
      `expected mood to be computed before querySighting at ${id}`,
    );
  }

  // 3. Callejón de la Panadería outdoor street continues to trigger sky sightings
  const panaderiaQuad = district.quads.find((q) => q[0] === 'Callejón de la Panadería');
  assert.ok(panaderiaQuad, 'expected Callejón de la Panadería quad');
  nowMs += 500;
  spottedAlebrijes.clear();
  sandbox.self = {
    x: (panaderiaQuad[1] + panaderiaQuad[3] + panaderiaQuad[5] + panaderiaQuad[7]) / 4,
    north: (panaderiaQuad[2] + panaderiaQuad[4] + panaderiaQuad[6] + panaderiaQuad[8]) / 4,
    floor: (panaderiaQuad[9] + panaderiaQuad[10]) / 2,
  };
  sandbox.place = 'Callejón de la Panadería';
  const beforePanaderia = queryCalls;
  checkInteractions();
  assert.equal(
    queryCalls,
    beforePanaderia + 1,
    'expected Callejón de la Panadería to allow sky sighting queries',
  );
});

test('alebrije body merge disposes temporary primitives and tail pivot locks to body rear with zero shear across all archetypes and default profile', () => {
  const originalDispose = THREE.BufferGeometry.prototype.dispose;
  let disposedCount = 0;
  THREE.BufferGeometry.prototype.dispose = function patchedDispose(...args) {
    disposedCount += 1;
    return originalDispose.apply(this, args);
  };

  const archetypes = [...Object.keys(ARCHETYPE_PROFILES), 'unknown-default-fallback'];
  const customDefs = archetypes.map((archetype, idx) => ({
    id: `test-alebrije-${idx}`,
    archetype,
    cx: idx * 15,
    cy: 30,
    cz: -80,
    rx: 24,
    rz: 18,
    speed: 0.22,
    wingBeatRate: 5.0,
    colA: 0x35fff4,
    colB: 0xff42cc,
  }));

  const scene = new THREE.Scene();
  let alebrijes;
  try {
    alebrijes = createSoaringAlebrijes(scene, customDefs);
  } finally {
    THREE.BufferGeometry.prototype.dispose = originalDispose;
  }

  // All 4 temporary primitives (torso, head, snout, crest) must be disposed after mergeGeometries
  assert.equal(disposedCount, 4, 'expected 4 temporary body primitive geometries to be disposed');

  const { instancedMeshes } = collectBatches(scene);
  assert.equal(instancedMeshes.length, 3, 'expected 3 InstancedMesh batches');
  const bodies = instancedMeshes.find(
    (m) => m.count === customDefs.length && m.material.emissiveIntensity === 1.25,
  );
  const tails = instancedMeshes.find(
    (m) => m.count === customDefs.length && m.material.emissiveIntensity === 1.4,
  );
  assert.ok(bodies && tails);

  // Merged bodyGeo includes head/snout extending past z = +1.2 and dorsal crest above y = 0.42
  bodies.geometry.computeBoundingBox();
  const bodyBox = bodies.geometry.boundingBox;
  assert.ok(
    bodyBox.min.z <= -1.19 && bodyBox.min.z >= -1.21,
    `body rear must sit at z=-1.2, got ${bodyBox.min.z}`,
  );
  assert.ok(bodyBox.max.z > 1.7, `merged head/snout must extend past z=1.7, got ${bodyBox.max.z}`);
  assert.ok(
    bodyBox.max.y > 0.55,
    `merged dorsal crest must rise above y=0.55, got ${bodyBox.max.y}`,
  );

  // Re-pivoted tailGeo starts at local z = 0 and extends to z = -2.2
  tails.geometry.computeBoundingBox();
  const tailBox = tails.geometry.boundingBox;
  assert.ok(
    Math.abs(tailBox.max.z) < 1e-5,
    `tail base must pivot at local z=0, got ${tailBox.max.z}`,
  );
  assert.ok(
    Math.abs(tailBox.min.z + 2.2) < 1e-5,
    `tail tip must extend to local z=-2.2, got ${tailBox.min.z}`,
  );

  const mBody = new THREE.Matrix4();
  const mTail = new THREE.Matrix4();
  const mUniformBody = new THREE.Matrix4();
  const mUniformBodyInv = new THREE.Matrix4();
  const mTailLocal = new THREE.Matrix4();
  const bodyPos = new THREE.Vector3();
  const bodyQuat = new THREE.Quaternion();
  const bodyScale = new THREE.Vector3();
  const bodyRear = new THREE.Vector3();
  const tailPos = new THREE.Vector3();
  const colX = new THREE.Vector3();
  const colY = new THREE.Vector3();
  const colZ = new THREE.Vector3();
  const localPos = new THREE.Vector3();
  const localQuat = new THREE.Quaternion();
  const localScale = new THREE.Vector3();
  const wagEuler = new THREE.Euler(0, 0, 0, 'YXZ');

  for (const t of [0.5, 2.3]) {
    alebrijes.update(t);
    for (let i = 0; i < customDefs.length; i++) {
      const archetype = customDefs[i].archetype;
      const profile = ARCHETYPE_PROFILES[archetype] ?? {
        scale: 1.35,
        body: [1, 1, 1],
        tail: [1, 1, 1],
      };
      bodies.getMatrixAt(i, mBody);
      tails.getMatrixAt(i, mTail);

      assert.ok(mTail.determinant() > 0, `${archetype} tail determinant must stay positive`);
      bodyRear.set(0, 0, -1.2).applyMatrix4(mBody);
      tailPos.setFromMatrixPosition(mTail);
      assert.ok(
        tailPos.distanceTo(bodyRear) < 1e-4,
        `${archetype} tail base must lock to body rear at t=${t} (gap=${tailPos.distanceTo(bodyRear)})`,
      );

      mTail.extractBasis(colX, colY, colZ);
      colX.normalize();
      colY.normalize();
      colZ.normalize();
      assert.ok(Math.abs(colX.dot(colY)) < 1e-5, `${archetype} tail must have zero XY shear`);
      assert.ok(Math.abs(colY.dot(colZ)) < 1e-5, `${archetype} tail must have zero YZ shear`);
      assert.ok(Math.abs(colZ.dot(colX)) < 1e-5, `${archetype} tail must have zero ZX shear`);

      mBody.decompose(bodyPos, bodyQuat, bodyScale);
      mUniformBody.compose(
        bodyPos,
        bodyQuat,
        localScale.set(profile.scale, profile.scale, profile.scale),
      );
      mUniformBodyInv.copy(mUniformBody).invert();
      mTailLocal.multiplyMatrices(mUniformBodyInv, mTail);
      mTailLocal.decompose(localPos, localQuat, localScale);
      assert.ok(
        Math.abs(localPos.z + 1.2 * profile.body[2]) < 1e-4,
        `${archetype} tail local Z pivot must match -1.2 * body[2]`,
      );
      wagEuler.setFromQuaternion(localQuat, 'YXZ');
      assert.ok(Math.abs(wagEuler.x) <= 0.13, `${archetype} tail pitch wag must stay bounded`);
      assert.ok(Math.abs(wagEuler.y) <= 0.25, `${archetype} tail yaw wag must stay bounded`);
    }
  }
});

test('querySighting and reactToEmote reject all 38 enclosed walk regions and 40 enclosed spots without consuming swoop slots or cooldowns', () => {
  const scene = new THREE.Scene();
  const alebrijes = createSoaringAlebrijes(scene);
  alebrijes.update(2.0);

  const enclosedWalkRegions = new Map();
  for (const w of district.walks) {
    if (isEnclosedLocation({ regionName: w[0] }) && !enclosedWalkRegions.has(w[0])) {
      enclosedWalkRegions.set(w[0], {
        x: (w[1] + w[2]) / 2,
        north: (w[3] + w[4]) / 2,
        floor: w[5],
      });
    }
  }
  assert.ok(
    enclosedWalkRegions.size >= 38,
    `expected at least 38 enclosed walk regions, got ${enclosedWalkRegions.size}`,
  );

  const interiorRegionSet = new Set();
  for (const pt of district.interiors) {
    const [x, north, floor] = Array.isArray(pt) ? pt : [pt.x, pt.north, pt.floor];
    const name = regionAt(x, north, floor)?.[0];
    if (name && name !== 'Estación Central') interiorRegionSet.add(name);
  }
  const enclosedSpots = district.spots.filter((s) => {
    const reg = regionAt(s.x, s.north, s.floor)?.[0] ?? '';
    return (
      interiorRegionSet.has(reg) || s.kind === 'cave' || s.kind === 'tunnel' || s.kind === 'fitness'
    );
  });
  assert.equal(enclosedSpots.length, 40, 'expected 40 strictly enclosed/underground spots');

  const uniforms = alebrijes.stardust.points.material.uniforms;
  const getActiveSwoopCount = () =>
    [
      uniforms.uSwoop0Meta.value.x,
      uniforms.uSwoop1Meta.value.x,
      uniforms.uSwoop2Meta.value.x,
      uniforms.uSwoop3Meta.value.x,
    ].filter((idx) => idx >= 0).length;

  for (const [name, pt] of enclosedWalkRegions) {
    assert.equal(
      alebrijes.querySighting({ x: pt.x, north: pt.north, floor: pt.floor, overheadDist: 200 }),
      null,
      `querySighting must return null inside enclosed walk region "${name}"`,
    );
    assert.equal(
      alebrijes.reactToEmote('wave', pt.x, pt.north, pt.floor, { actorId: 'indoor-actor' }),
      null,
      `reactToEmote(wave) must return null inside enclosed walk region "${name}"`,
    );
    assert.equal(
      alebrijes.reactToEmote('clap', pt.x, pt.north, pt.floor, { actorId: 'indoor-actor' }),
      null,
      `reactToEmote(clap) must return null inside enclosed walk region "${name}"`,
    );
  }

  for (const spot of enclosedSpots) {
    assert.equal(
      alebrijes.querySighting({
        x: spot.x,
        north: spot.north,
        floor: spot.floor,
        overheadDist: 200,
      }),
      null,
      `querySighting must return null inside enclosed spot "${spot.id}"`,
    );
    assert.equal(
      alebrijes.reactToEmote('cheer', spot.x, spot.north, spot.floor, { actorId: 'indoor-actor' }),
      null,
      `reactToEmote(cheer) must return null inside enclosed spot "${spot.id}"`,
    );
  }

  assert.equal(
    getActiveSwoopCount(),
    0,
    'indoor emotes must not occupy any of the 4 shared MAX_SWOOP_SLOTS',
  );

  // Same actor immediately emoting outdoors must succeed (proving indoor emotes did not consume actor or alebrije cooldowns)
  const plaza = district.alebrijes[0];
  const outdoorReaction = alebrijes.reactToEmote('wave', plaza.cx, -plaza.cz - 6, 0.9, {
    actorId: 'indoor-actor',
  });
  assert.equal(
    outdoorReaction?.type,
    'swoop',
    'same actor emoting outdoors right after indoor emotes must still trigger a swoop',
  );
  assert.equal(getActiveSwoopCount(), 1);
});

test('querySighting enforces clipSegment line-of-sight occlusion, viewer doorway enclosure, and outdoor/transit parity', () => {
  const twoDefs = [
    {
      id: 'al-near',
      archetype: 'jaguar',
      cx: 0,
      cy: 24,
      cz: -80,
      rx: 0,
      rz: 0,
      speed: 0,
      wingBeatRate: 4.5,
      colA: 0x35fff4,
      colB: 0xff42cc,
    },
    {
      id: 'al-far',
      archetype: 'owl',
      cx: 0,
      cy: 28,
      cz: -100,
      rx: 0,
      rz: 0,
      speed: 0,
      wingBeatRate: 4.2,
      colA: 0xc8ff35,
      colB: 0x45f2ff,
    },
  ];
  const scene = new THREE.Scene();
  const clipCalls = [];
  const alebrijes = createSoaringAlebrijes(scene, twoDefs, {
    regionAt: (x) => (x < -10 ? ['Lantern Street Shop'] : ['Plaza of Memories']),
    clipSegment: (x0, n0, y0, x1, n1, y1) => {
      clipCalls.push({ x0, n0, y0, x1, n1, y1 });
      // Block sightline to al-near (north = 80), leave al-far (north = 100) unobstructed
      return Math.abs(n1 - 80) < 1 ? 0.35 : 1;
    },
  });
  alebrijes.update(1.0);

  // Closer alebrije is occluded by a wall/cliff -> skips al-near and returns unobstructed al-far
  const unoccluded = alebrijes.querySighting({
    x: 0,
    north: 60,
    floor: 0,
    yaw: 0,
    pitch: 0.55,
    minCosAngle: 0.5,
    requireLook: true,
  });
  assert.equal(
    unoccluded?.id,
    'al-far',
    'occluded closer alebrije must be skipped for unobstructed farther target',
  );
  assert.equal(clipCalls.length, 2);

  // Doorway selfie-orbit bypass prevention: camera outdoors (x = 0) while viewer is indoors (viewerX = -15)
  clipCalls.length = 0;
  const doorwayBlocked = alebrijes.querySighting({
    x: 0,
    north: 60,
    floor: 0,
    viewerX: -15,
    viewerNorth: 60,
    viewerFloor: 0,
    yaw: 0,
    pitch: 0.55,
    minCosAngle: 0.5,
    requireLook: true,
  });
  assert.equal(
    doorwayBlocked,
    null,
    'indoor viewer must suppress sighting even when camera is offset outdoors',
  );
  assert.equal(
    clipCalls.length,
    0,
    'enclosure check must short-circuit before running clipSegment',
  );

  // Explicit enclosed: false (open-air transit) allows sighting above enclosed regions while still running clipSegment
  const transitSighting = alebrijes.querySighting({
    x: -15,
    north: 60,
    floor: 12,
    enclosed: false,
    yaw: 0.35,
    pitch: 0.3,
    minCosAngle: 0.5,
    requireLook: true,
  });
  assert.equal(transitSighting?.id, 'al-far');
  assert.ok(clipCalls.length > 0, 'open-air transit sighting must still check line of sight');

  // Real district outdoor Callejón de la Panadería continues to log unobstructed sightings
  const realScene = new THREE.Scene();
  const realAlebrijes = createSoaringAlebrijes(realScene);
  realAlebrijes.update(2.0);
  const plaza = district.alebrijes[0];
  const plazaSighting = realAlebrijes.querySighting({
    x: plaza.cx,
    north: -plaza.cz - 6,
    floor: 0.9,
  });
  assert.equal(
    plazaSighting?.id,
    plaza.id,
    'outdoor Plaza of Memories must continue logging sightings',
  );
});

test('world.js triggerLocalEmote and triggerEmote still return npcReaction indoors when alebrijes.reactToEmote returns null', async () => {
  const vm = await import('node:vm');
  const worldSrc = readFileSync(new URL('../src/world.js', import.meta.url), 'utf8');
  const localMatch = worldSrc.match(
    /triggerLocalEmote\(emote, origin = null\)\s*\{[\s\S]*?\n {4}\},/,
  );
  const remoteMatch = worldSrc.match(
    /triggerEmote\(id, emote, origin = null\)\s*\{[\s\S]*?\n {4}\},/,
  );
  assert.ok(localMatch, 'expected triggerLocalEmote in src/world.js');
  assert.ok(remoteMatch, 'expected triggerEmote in src/world.js');

  const scene = new THREE.Scene();
  const alebrijes = createSoaringAlebrijes(scene);
  alebrijes.update(2.0);

  const gymSpot = district.spots.find((s) => s.kind === 'fitness');
  assert.ok(gymSpot, 'expected fitness gym spot in district.json');

  const mockNpcReaction = {
    id: 'npc-coach',
    soundKind: 'coach',
    x: gymSpot.x + 1,
    north: gymSpot.north,
    floor: gymSpot.floor,
  };
  let npcCalls = 0;
  const sandbox = {
    characters: { triggerLocalEmote: () => {}, triggerEmote: () => {} },
    npcSystem: {
      reactToEmote: () => {
        npcCalls += 1;
        return 1;
      },
      getLastEmoteReaction: () => mockNpcReaction,
    },
    alebrijes,
    riding: false,
    reducedMotionActive: false,
    voiceRangeState: { reducedMotion: false },
    Number,
  };

  const api = vm.runInNewContext(`({ ${localMatch[0]}\n${remoteMatch[0]} })`, sandbox);

  const localRes = api.triggerLocalEmote('wave', {
    id: 'local-1',
    x: gymSpot.x,
    north: gymSpot.north,
    floor: gymSpot.floor,
  });
  assert.equal(localRes?.npcReaction, mockNpcReaction);
  assert.equal(localRes?.type, undefined);
  assert.equal(npcCalls, 1);

  const remoteRes = api.triggerEmote('peer-2', 'cheer', {
    x: gymSpot.x,
    north: gymSpot.north,
    floor: gymSpot.floor,
  });
  assert.equal(remoteRes?.npcReaction, mockNpcReaction);
  assert.equal(remoteRes?.type, undefined);
  assert.equal(npcCalls, 2);

  const uniforms = alebrijes.stardust.points.material.uniforms;
  const activeSwoops = [
    uniforms.uSwoop0Meta.value.x,
    uniforms.uSwoop1Meta.value.x,
    uniforms.uSwoop2Meta.value.x,
    uniforms.uSwoop3Meta.value.x,
  ].filter((idx) => idx >= 0).length;
  assert.equal(activeSwoops, 0, 'indoor world emotes must claim 0 alebrije swoop slots');
});

test('reactToWorldEvent enforces enclosure, per-source cooldown, slot bounds, stardust fallback, and Reduced Motion', () => {
  const scene = new THREE.Scene();
  const alebrijes = createSoaringAlebrijes(scene);
  alebrijes.update(1.0);
  const uniforms = alebrijes.stardust.points.material.uniforms;
  const stardustPos = alebrijes.stardust.points.geometry.attributes.position;
  const countActiveSlots = () =>
    [
      uniforms.uSwoop0Meta.value.x,
      uniforms.uSwoop1Meta.value.x,
      uniforms.uSwoop2Meta.value.x,
      uniforms.uSwoop3Meta.value.x,
    ].filter((idx) => idx >= 0).length;

  // Unsupported kind or non-finite coords return null
  assert.equal(alebrijes.reactToWorldEvent('crystal_shimmer', 0, 78, 0.9), null);
  assert.equal(alebrijes.reactToWorldEvent('concert_finale', Number.NaN, 78, 0.9), null);

  // Enclosed position returns null
  assert.equal(
    alebrijes.reactToWorldEvent('concert_finale', 0, 78, 0.9, { enclosed: true }),
    null,
    'enclosed world event must be ignored',
  );
  assert.equal(countActiveSlots(), 0);

  // Reduced Motion emits stardust without occupying any swoop slots
  const versionBeforeRm = stardustPos.version;
  const rmRes = alebrijes.reactToWorldEvent('concert_finale', 0, 78, 0.9, {
    reducedMotion: true,
    sourceId: 'rm-concert',
  });
  assert.equal(rmRes?.type, 'stardust');
  assert.ok(rmRes.count >= 1 && rmRes.count <= 2);
  assert.equal(countActiveSlots(), 0, 'Reduced Motion must not occupy swoop slots');
  assert.ok(stardustPos.version > versionBeforeRm, 'Reduced Motion must emit stardust burst');

  // Per-source cooldown blocks immediate repeat from same sourceId
  assert.equal(
    alebrijes.reactToWorldEvent('concert_finale', 0, 78, 0.9, {
      reducedMotion: true,
      sourceId: 'rm-concert',
    }),
    null,
    'per-source cooldown must block immediate repeat',
  );

  // concert_finale claims up to 2 swoop slots
  const finaleRes = alebrijes.reactToWorldEvent('concert_finale', 0, 78, 0.9, {
    sourceId: 'evt-finale',
  });
  assert.equal(finaleRes?.type, 'swoop');
  assert.equal(finaleRes.count, 2, 'concert_finale should claim 2 swoop slots when free');
  assert.equal(countActiveSlots(), 2);

  // Secondary sky event claims at most 1 swoop slot
  const fwRes = alebrijes.reactToWorldEvent('firework_festive', 0, 120, 2.7, {
    sourceId: 'evt-fw',
  });
  assert.equal(fwRes?.type, 'swoop');
  assert.equal(fwRes.count, 1, 'firework_festive must claim at most 1 swoop slot');
  assert.equal(countActiveSlots(), 3);

  // Outdoor transit arrival claims at most 1 swoop slot (reaching MAX_SWOOP_SLOTS = 4)
  const transitRes = alebrijes.reactToWorldEvent('trolley', 114.5, 122, 2.7, {
    sourceId: 'trolley:estacion-central',
  });
  assert.equal(transitRes?.type, 'swoop');
  assert.equal(transitRes.count, 1, 'trolley arrival must claim at most 1 swoop slot');
  assert.equal(countActiveSlots(), 4);

  // With all 4 slots busy, shrine_lanterns falls back to stardust without evicting active swoops
  const slotSnapshot = [
    uniforms.uSwoop0Meta.value.x,
    uniforms.uSwoop1Meta.value.x,
    uniforms.uSwoop2Meta.value.x,
    uniforms.uSwoop3Meta.value.x,
  ];
  const versionBeforeBusy = stardustPos.version;
  const busyRes = alebrijes.reactToWorldEvent('shrine_lanterns', 0, 315, 0, {
    sourceId: 'evt-shrine-busy',
  });
  assert.equal(busyRes?.type, 'stardust', 'busy slots must fall back to stardust burst');
  assert.ok(stardustPos.version > versionBeforeBusy, 'stardust fallback must emit particles');
  assert.deepEqual(
    [
      uniforms.uSwoop0Meta.value.x,
      uniforms.uSwoop1Meta.value.x,
      uniforms.uSwoop2Meta.value.x,
      uniforms.uSwoop3Meta.value.x,
    ],
    slotSnapshot,
    'stardust fallback must never evict active swoop slots',
  );

  // Advancing reactionClock past cooldown (8s) allows the same sourceId again
  alebrijes.update(10.0, 9.0);
  const retryRes = alebrijes.reactToWorldEvent('concert_finale', 0, 78, 0.9, {
    reducedMotion: true,
    sourceId: 'rm-concert',
  });
  assert.equal(retryRes?.type, 'stardust', 'sourceId must unlock after cooldown expires');
});

test('reactToWorldEvent swoops do not trigger distant or behind-camera querySighting swoop bypass', () => {
  const scene = new THREE.Scene();
  const alebrijes = createSoaringAlebrijes(scene);
  alebrijes.update(1.0);

  const transitRes = alebrijes.reactToWorldEvent('trolley', 0, 315, 0, {
    sourceId: 'trolley:panteon-sighting-test',
  });
  assert.equal(transitRes?.type, 'swoop');
  assert.equal(transitRes.ids.length, 1);
  alebrijes.update(1.5, 0.5);

  const swoopId = transitRes.ids[0];
  const swoopPos = alebrijes.getPositionById(swoopId);
  assert.ok(swoopPos, 'expected active world-event swoop position');
  const otherIds = new Set(district.alebrijes.map((d) => d.id).filter((id) => id !== swoopId));

  // Beyond maxHorizDist (even directly in the look cone) must not bypass maxHorizDist
  const farNorth = swoopPos.north - 140;
  const fdx = swoopPos.x - swoopPos.x;
  const fdy = swoopPos.floor - 1.65;
  const fdz = -swoopPos.north - -farNorth;
  const farYaw = Math.atan2(fdx, -fdz);
  const farPitch = Math.atan2(fdy, Math.hypot(fdx, fdz));
  assert.equal(
    alebrijes.querySighting({
      x: swoopPos.x,
      north: farNorth,
      floor: 0,
      yaw: farYaw,
      pitch: farPitch,
      maxHorizDist: 85,
      spottedIds: otherIds,
      enclosed: false,
    }),
    null,
    'world-event swoop beyond maxHorizDist must not bypass range limit',
  );

  // Within maxHorizDist but behind camera and outside overhead radius must not auto-spot
  const behindNorth = swoopPos.north - 60;
  assert.equal(
    alebrijes.querySighting({
      x: swoopPos.x,
      north: behindNorth,
      floor: 0,
      yaw: Math.PI,
      pitch: 0,
      overheadDist: 0,
      maxHorizDist: 85,
      spottedIds: otherIds,
      enclosed: false,
    }),
    null,
    'world-event swoop behind camera must not trigger ambient swoop bypass',
  );

  // Genuinely overhead world-event swoop still spots normally
  assert.equal(
    alebrijes.querySighting({
      x: swoopPos.x,
      north: swoopPos.north,
      floor: 0,
      spottedIds: otherIds,
      enclosed: false,
    })?.id,
    swoopId,
    'world-event swoop directly overhead must still be spotted',
  );
});

test('src/world.js wires major sky celebrations and transit arrivals to alebrijes.reactToWorldEvent', () => {
  const worldSrc = readFileSync(new URL('../src/world.js', import.meta.url), 'utf8');
  assert.match(
    worldSrc,
    /alebrijes\?\.reactToWorldEvent\?\.\(\s*'trolley',\s*platform\[0\],\s*platform\[1\],\s*platform\[2\]/,
    'handleStationChime must forward trolley arrivals to alebrijes?.reactToWorldEvent',
  );
  assert.match(
    worldSrc,
    /alebrijes\?\.reactToWorldEvent\?\.\(\s*'cablecar',\s*platform\[0\],\s*platform\[1\],\s*platform\[2\]/,
    'handleCableCarArrival must forward cablecar arrivals to alebrijes?.reactToWorldEvent',
  );
  assert.match(
    worldSrc,
    /alebrijes\?\.reactToWorldEvent\?\.\(kind,\s*x,\s*north,\s*floor,/,
    'world.celebrate must forward major sky events to alebrijes?.reactToWorldEvent',
  );
});
