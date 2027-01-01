import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { createSoaringAlebrijes } from '../src/alebrijes.js';
import { applyAtmosphericFogShader } from '../src/atmospheric-fog-shader.js';
import { boneMat, cheekMat, eyeMat, pantsMat, shoeMat } from '../src/calavera.js';
import { createCharacter, createCharacterSystem } from '../src/character.js';
import { optimizeInstancingAsync } from '../src/city-batching.js';
import {
  getDirectDitheringEnabled,
  getDirectDitherMaterialCount,
  isDirectDitherEligible,
  registerDirectDitherMaterial,
  setDirectDitheringEnabled,
  unregisterDirectDitherMaterial,
} from '../src/direct-dithering.js';
import { buildExpansionOverlays, createRuntimeBenches } from '../src/expansion-overlays.js';
import { buildGothicCastleModules } from '../src/gothic-castle-modules.js';
import { GRAPHICS_PRESETS } from '../src/graphics.js';
import { createNpcSystem } from '../src/npcs.js';
import { createTransitSystem } from '../src/transit.js';
import { firmament } from '../src/world.js';
import { withMockDom } from './helpers/mock-dom.js';

test('direct-dithering registry filters ineligible materials and supports allowUnfogged for sky', () => {
  const prevEnabled = getDirectDitheringEnabled();
  try {
    setDirectDitheringEnabled(true);

    const opaqueFogged = new THREE.MeshStandardMaterial({ color: 0x332244 });
    const transparentMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.5,
    });
    const unfoggedMat = new THREE.MeshStandardMaterial({ color: 0x223344, fog: false });
    const noDitherObj = { transparent: false, fog: true };
    const sky = firmament();

    assert.equal(isDirectDitherEligible(opaqueFogged), true);
    assert.equal(isDirectDitherEligible(transparentMat), false);
    assert.equal(isDirectDitherEligible(unfoggedMat), false);
    assert.equal(isDirectDitherEligible(noDitherObj), false);
    assert.equal(isDirectDitherEligible(sky.material), false);
    assert.equal(isDirectDitherEligible(sky.material, { allowUnfogged: true }), true);

    assert.equal(registerDirectDitherMaterial(transparentMat), false);
    assert.equal(transparentMat.dithering, false);

    assert.equal(registerDirectDitherMaterial(unfoggedMat), false);
    assert.equal(unfoggedMat.dithering, false);

    assert.equal(registerDirectDitherMaterial(noDitherObj), false);
    assert.equal('dithering' in noDitherObj, false);

    const prevVersion = opaqueFogged.version;
    assert.equal(registerDirectDitherMaterial(opaqueFogged), true);
    assert.equal(opaqueFogged.dithering, true);
    assert.ok(opaqueFogged.version > prevVersion, 'expected needsUpdate on dithering change');

    assert.equal(registerDirectDitherMaterial(sky.material, { allowUnfogged: true }), true);
    assert.equal(sky.material.dithering, true);

    setDirectDitheringEnabled(false);
    assert.equal(opaqueFogged.dithering, false);
    assert.equal(sky.material.dithering, false);
    assert.equal(transparentMat.dithering, false);
    assert.equal(unfoggedMat.dithering, false);

    opaqueFogged.dispose();
    transparentMat.dispose();
    unfoggedMat.dispose();
    sky.material.uniforms.noiseLut?.value?.dispose?.();
    sky.geometry.dispose();
    sky.material.dispose();
  } finally {
    setDirectDitheringEnabled(prevEnabled);
  }
});

test('bloom-off dithering synchronizes existing and lazy-mounted subsystems and cleans up on dispose', async () => {
  const prevEnabled = getDirectDitheringEnabled();
  assert.equal(GRAPHICS_PRESETS.low.bloom, false, 'Low preset must disable bloom');

  try {
    // Start in Low preset / bloom off before lazy subsystems mount.
    setDirectDitheringEnabled(!GRAPHICS_PRESETS.low.bloom);
    assert.equal(getDirectDitheringEnabled(), true);

    // Module-level shared calavera materials must flip immediately.
    for (const mat of [boneMat, cheekMat, pantsMat, eyeMat, shoeMat]) {
      assert.equal(
        mat.dithering,
        true,
        'calavera material must enable dithering when bloom is off',
      );
    }

    const baseCount = getDirectDitherMaterialCount();

    // Sky dome + simulated ciudad.glb batched mesh
    const sky = firmament();
    registerDirectDitherMaterial(sky.material, { allowUnfogged: true });

    const cityRoot = new THREE.Group();
    const cityGeo = new THREE.BoxGeometry(1, 1, 1);
    cityRoot.add(
      new THREE.Mesh(cityGeo, new THREE.MeshStandardMaterial({ color: 0x334455, roughness: 0.7 })),
      new THREE.Mesh(cityGeo, new THREE.MeshStandardMaterial({ color: 0x553366, roughness: 0.7 })),
    );
    await optimizeInstancingAsync(cityRoot);
    const cityMats = [];
    cityRoot.traverse((obj) => {
      if (obj.isMesh && obj.material) {
        registerDirectDitherMaterial(obj.material);
        cityMats.push(obj.material);
      }
    });

    // Lazy-mounted overlays, benches, Gothic castle, transit, alebrijes, characters, NPCs
    const overlayScene = new THREE.Scene();
    const overlays = buildExpansionOverlays(overlayScene, [
      {
        id: 'dither-stair',
        kind: 'station-stair',
        bounds: [10, 14, 10, 16],
        z0: 0,
        z1: 3,
        axis: 'y',
        accent: '#ff968a',
      },
    ]);

    const benchScene = new THREE.Scene();
    const benches = createRuntimeBenches(benchScene, [
      { id: 'dither-bench', x: 0, north: 5, floor: 0, yaw: 0, runtime: true },
    ]);

    const gothicScene = new THREE.Scene();
    const gothic = buildGothicCastleModules(gothicScene, [
      {
        id: 'dither-gothic-corridor',
        kind: 'ribbed-corridor',
        x: 0,
        north: 7,
        floor: 0,
        width: 4.4,
        length: 12,
        height: 4.8,
        glassColor: '#d9487b',
      },
    ]);

    const transitScene = new THREE.Scene();
    const transitSys = createTransitSystem(transitScene);

    const alebrijeScene = new THREE.Scene();
    const alebrijes = createSoaringAlebrijes(alebrijeScene);

    const benchMats = Array.isArray(benches.mesh.material)
      ? benches.mesh.material
      : [benches.mesh.material];
    const collected = new Set([sky.material, ...cityMats, ...benchMats]);
    const collectOpaqueFogged = (root) => {
      root.traverse((obj) => {
        if (
          obj.isMesh &&
          obj.material &&
          !obj.material.transparent &&
          obj.material.fog !== false &&
          'dithering' in obj.material
        ) {
          collected.add(obj.material);
        }
      });
    };
    collectOpaqueFogged(overlayScene);
    collectOpaqueFogged(gothicScene);
    collectOpaqueFogged(transitScene);
    collectOpaqueFogged(alebrijeScene);

    let localChar;
    let charSystem;
    let npcs;
    withMockDom(({ namesContainer: names }) => {
      const charScene = new THREE.Scene();
      localChar = createCharacter(charScene, names, {
        id: 'dither-local',
        name: 'Coco',
        color: '#442266',
        x: 0,
        north: 0,
        floor: 0,
        angle: 0,
      });
      charSystem = createCharacterSystem(charScene, names);
      charSystem.add({
        id: 'dither-remote',
        name: 'Miguel',
        color: '#cc4422',
        x: 1,
        north: 2,
        floor: 0,
        angle: 0,
      });
      collectOpaqueFogged(charScene);

      const npcScene = new THREE.Scene();
      npcs = createNpcSystem(npcScene, names);
      collectOpaqueFogged(npcScene);

      // All lazy-mounted materials must already have dithering = true without another toggle.
      assert.ok(collected.size >= 15, `expected >= 15 registered materials, got ${collected.size}`);
      for (const mat of collected) {
        assert.equal(
          mat.dithering,
          true,
          `expected dithering=true immediately on mount for ${mat.name || mat.type}`,
        );
      }

      // Toggling bloom back on must disable dithering on every registered material.
      setDirectDitheringEnabled(false);
      for (const mat of collected) {
        assert.equal(
          mat.dithering,
          false,
          `expected dithering=false when bloom is re-enabled for ${mat.name || mat.type}`,
        );
      }
      for (const mat of [boneMat, cheekMat, pantsMat, eyeMat, shoeMat]) {
        assert.equal(mat.dithering, false);
      }

      // Toggling bloom off again must re-enable dithering and bump material.version.
      const prevVersions = new Map([...collected].map((m) => [m, m.version]));
      setDirectDitheringEnabled(true);
      for (const mat of collected) {
        assert.equal(mat.dithering, true);
        assert.ok(
          mat.version > prevVersions.get(mat),
          `expected needsUpdate bump for ${mat.name || mat.type}`,
        );
      }

      localChar.dispose();
      charSystem.dispose();
      npcs.dispose();
    });

    overlays.dispose();
    benches.dispose();
    gothic.dispose();
    transitSys.dispose();
    alebrijes.dispose();
    for (const mat of cityMats) mat.dispose();
    cityGeo.dispose();
    sky.material.uniforms.noiseLut?.value?.dispose?.();
    sky.geometry.dispose();
    sky.material.dispose();

    // All disposed materials must have been unregistered so registry size returns to baseline.
    assert.equal(
      getDirectDitherMaterialCount(),
      baseCount,
      'expected disposed materials to be removed from direct-dithering registry without leaks',
    );
  } finally {
    setDirectDitheringEnabled(prevEnabled);
  }
});

test('applyAtmosphericFogShader registers materials and explicit unregistration stops further updates', () => {
  const prevEnabled = getDirectDitheringEnabled();
  try {
    setDirectDitheringEnabled(false);
    const before = getDirectDitherMaterialCount();

    const mat = applyAtmosphericFogShader(new THREE.MeshStandardMaterial({ color: 0x443355 }));
    assert.equal(getDirectDitherMaterialCount(), before + 1);
    assert.equal(mat.dithering, false);

    setDirectDitheringEnabled(true);
    assert.equal(mat.dithering, true);

    assert.equal(unregisterDirectDitherMaterial(mat), true);
    assert.equal(unregisterDirectDitherMaterial(mat), false);
    assert.equal(getDirectDitherMaterialCount(), before);

    setDirectDitheringEnabled(false);
    assert.equal(mat.dithering, true, 'unregistered material must not be mutated on later toggles');
    mat.dispose();
  } finally {
    setDirectDitheringEnabled(prevEnabled);
  }
});
