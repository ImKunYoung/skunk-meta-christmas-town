import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { createSoaringAlebrijes } from '../src/alebrijes.js';
import { boneMat, cheekMat, eyeMat, pantsMat, shoeMat } from '../src/calavera.js';
import { createCharacter, createCharacterSystem } from '../src/character.js';
import { createMoodAtmosphereController, INTERIOR_ZONE_FILL } from '../src/city-batching.js';
import { applyPbrMacroVariationShader } from '../src/city-pbr.js';
import { buildExpansionOverlays, createRuntimeBenches } from '../src/expansion-overlays.js';
import {
  applyFresnelRimShader,
  applyFresnelRimToObject,
  buildFresnelRimCacheKey,
  FRESNEL_RIM_PRESETS,
} from '../src/fresnel-rim.js';
import { buildGothicCastleModules, GOTHIC_MATERIAL_CEILING } from '../src/gothic-castle-modules.js';
import { createNpcSystem } from '../src/npcs.js';
import { createTransitSystem } from '../src/transit.js';
import { BLOOM_CONFIG } from '../src/world.js';
import { withMockDom } from './helpers/mock-dom.js';

test('FRESNEL_RIM_PRESETS uses stronger rim on characters than architecture and stays strictly below bloom threshold', () => {
  assert.ok(
    FRESNEL_RIM_PRESETS.character.strength > FRESNEL_RIM_PRESETS.architecture.strength,
    'character rim strength must exceed architecture rim strength',
  );
  for (const [name, preset] of Object.entries(FRESNEL_RIM_PRESETS)) {
    assert.ok(
      preset.maxRadiance < 1.2 && preset.maxRadiance < BLOOM_CONFIG.threshold,
      `${name} maxRadiance (${preset.maxRadiance}) must stay strictly below bloom threshold`,
    );
  }
});

test('applyFresnelRimShader sets deterministic customProgramCacheKey, is idempotent, and chains prior hooks', () => {
  const mat = new THREE.MeshStandardMaterial({ color: 0x221a30, roughness: 0.8 });
  applyPbrMacroVariationShader(mat);

  const prevKey = mat.customProgramCacheKey();
  assert.equal(prevKey, 'city-pbr-macro|coco-contact-ao-wear-v1:world-terrace');

  applyFresnelRimShader(mat, FRESNEL_RIM_PRESETS.architecture);
  const expectedRimKey = buildFresnelRimCacheKey(FRESNEL_RIM_PRESETS.architecture);
  assert.equal(
    mat.customProgramCacheKey(),
    `city-pbr-macro|coco-contact-ao-wear-v1:world-terrace|${expectedRimKey}`,
  );

  // Idempotent on repeated application
  applyFresnelRimShader(mat, FRESNEL_RIM_PRESETS.architecture);
  assert.equal(
    mat.customProgramCacheKey(),
    `city-pbr-macro|coco-contact-ao-wear-v1:world-terrace|${expectedRimKey}`,
  );

  const shader = { fragmentShader: THREE.ShaderLib.standard.fragmentShader };
  mat.onBeforeCompile(shader, null);
  assert.match(shader.fragmentShader, /cocoMacroMod/, 'preserves chained PBR macro shader');
  assert.match(shader.fragmentShader, /cocoRimRadiance/, 'injects Fresnel rim radiance');
  assert.match(shader.fragmentShader, /outgoingLight \+= cocoRimRadiance;/);
  assert.equal(
    (shader.fragmentShader.match(/cocoRimRadiance/g) ?? []).length,
    2,
    'must not duplicate rim snippet',
  );
  mat.dispose();
});

test('applyFresnelRimShader skips transparent and non-MeshStandardMaterial materials', () => {
  const transparentMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    transparent: true,
    opacity: 0.5,
  });
  applyFresnelRimShader(transparentMat, FRESNEL_RIM_PRESETS.architecture);
  assert.equal(transparentMat.onBeforeCompile, THREE.Material.prototype.onBeforeCompile);
  assert.equal(
    transparentMat.customProgramCacheKey,
    THREE.Material.prototype.customProgramCacheKey,
  );

  const basicMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
  applyFresnelRimShader(basicMat, FRESNEL_RIM_PRESETS.architecture);
  assert.equal(basicMat.onBeforeCompile, THREE.Material.prototype.onBeforeCompile);

  transparentMat.dispose();
  basicMat.dispose();
});

test('shared calavera, visitor, NPC, and alebrije materials all carry deterministic Fresnel rim hooks', () => {
  const charKey = buildFresnelRimCacheKey(FRESNEL_RIM_PRESETS.character);
  const alebrijeKey = buildFresnelRimCacheKey(FRESNEL_RIM_PRESETS.alebrije);

  for (const mat of [boneMat, cheekMat, pantsMat, eyeMat, shoeMat]) {
    assert.equal(mat.customProgramCacheKey(), `coco-atmospheric-fog-v1|${charKey}`);
    const shader = { fragmentShader: THREE.ShaderLib.standard.fragmentShader };
    mat.onBeforeCompile(shader, null);
    assert.match(shader.fragmentShader, /cocoRimRadiance/);
  }

  withMockDom(({ namesContainer: names }) => {
    const scene = new THREE.Scene();
    const localChar = createCharacter(scene, names, {
      id: 'local-1',
      name: 'Coco',
      color: '#442266',
      x: 0,
      north: 0,
      floor: 0,
      angle: 0,
    });
    const localMaterials = new Set();
    scene.traverse((obj) => {
      if (
        obj.isMesh &&
        obj.geometry?.type !== 'RingGeometry' &&
        obj.material?.isMeshStandardMaterial &&
        !obj.material.transparent
      ) {
        localMaterials.add(obj.material);
      }
    });
    assert.ok(localMaterials.size >= 6, 'expected local avatar coat and calavera materials');
    for (const mat of localMaterials) {
      assert.ok(
        mat.customProgramCacheKey().includes(charKey),
        'local avatar material must have character Fresnel rim key',
      );
    }
    localChar.destroy?.();

    const charSystem = createCharacterSystem(scene, names);
    charSystem.add({
      id: 'remote-1',
      name: 'Miguel',
      color: '#cc4422',
      x: 1,
      north: 2,
      floor: 0,
      angle: 0,
    });
    let remoteMeshCount = 0;
    scene.traverse((obj) => {
      if (
        obj.isInstancedMesh &&
        obj.geometry?.type !== 'RingGeometry' &&
        obj.material?.isMeshStandardMaterial &&
        !obj.material.transparent
      ) {
        remoteMeshCount++;
        assert.ok(
          obj.material.customProgramCacheKey().includes(charKey),
          'instanced remote visitor material must have character Fresnel rim key',
        );
      }
    });
    assert.ok(remoteMeshCount > 0, 'expected instanced remote visitor meshes');
    charSystem.dispose();

    const npcScene = new THREE.Scene();
    const npcs = createNpcSystem(npcScene, names);
    let npcMatCount = 0;
    const npcSeen = new Set();
    npcScene.traverse((obj) => {
      if (
        obj.isInstancedMesh &&
        obj.material?.isMeshStandardMaterial &&
        !obj.material.transparent
      ) {
        if (!npcSeen.has(obj.material)) {
          npcSeen.add(obj.material);
          npcMatCount++;
          assert.ok(
            obj.material.customProgramCacheKey().includes(charKey),
            'instanced NPC material must have character Fresnel rim key',
          );
        }
      }
    });
    assert.ok(npcMatCount >= 5, `expected >= 5 shared NPC materials, got ${npcMatCount}`);
    npcs.dispose();
  });

  const alebrijeScene = new THREE.Scene();
  const alebrijes = createSoaringAlebrijes(alebrijeScene);
  let alebrijeMats = 0;
  const seenAlebrije = new Set();
  alebrijeScene.traverse((obj) => {
    if (obj.isInstancedMesh && obj.material?.isMeshStandardMaterial) {
      if (!seenAlebrije.has(obj.material)) {
        seenAlebrije.add(obj.material);
        alebrijeMats++;
        assert.equal(
          obj.material.customProgramCacheKey(),
          `alebrije-emissive-vcolor|coco-atmospheric-fog-v1|${alebrijeKey}`,
        );
        const shader = { fragmentShader: THREE.ShaderLib.standard.fragmentShader };
        obj.material.onBeforeCompile(shader, null);
        assert.match(shader.fragmentShader, /totalEmissiveRadiance \*= vColor\.rgb;/);
        assert.match(shader.fragmentShader, /cocoRimRadiance/);
      }
    }
  });
  assert.equal(alebrijeMats, 2);
  alebrijes.dispose();
});

test('createMoodAtmosphereController eases zone fill smoothly between open plazas, stairways, Lower City, and enclosed moods', () => {
  const hemiLight = new THREE.HemisphereLight('#c4a0f5', '#7e3b76', 1.14);
  const personalLight = new THREE.PointLight('#ffb652', 2.1, 16, 1.85);
  const keyLight = new THREE.DirectionalLight('#ffdba8', 1.24);
  const controller = createMoodAtmosphereController({
    scene: { fog: new THREE.FogExp2('#251858', 0.0024) },
    hemiLight,
    personalLight,
    keyLight,
    altitudeFogStrength: { value: 0 },
    updateAtmosphericFogUniforms: () => {},
    sharedFogUniforms: {},
  });
  const cameraDir = new THREE.Vector3(0, 0, -1);
  const baselineGround = new THREE.Color(0x7e3b76);
  const sampleOutdoorFill = (player, mood = 'outdoor', options = null) => {
    controller.step(mood, player, cameraDir, 1, null, BLOOM_CONFIG, options);
    return (hemiLight.intensity - 1.14) / 0.22;
  };

  assert.equal(sampleOutdoorFill(null, 'outdoor'), 0, 'landing vista stays at baseline');
  assert.equal(
    sampleOutdoorFill({ floor: 0.9 }, 'outdoor'),
    0,
    'Plaza of Memories stays at baseline',
  );
  assert.ok(
    Math.abs(hemiLight.groundColor.r - baselineGround.r) < 1e-6,
    'outdoor groundColor.r stays invariant',
  );
  assert.ok(
    Math.abs(hemiLight.groundColor.g - baselineGround.g) < 1e-6,
    'outdoor groundColor.g stays invariant',
  );
  assert.ok(
    Math.abs(hemiLight.groundColor.b - baselineGround.b) < 1e-6,
    'outdoor groundColor.b stays invariant',
  );
  assert.equal(personalLight.distance, 16, 'outdoor personalLight distance stays invariant');
  assert.equal(personalLight.decay, 1.85, 'outdoor personalLight decay stays invariant');
  assert.equal(personalLight.intensity, 2.1, 'outdoor personalLight intensity stays invariant');
  assert.equal(sampleOutdoorFill({ floor: 8.1 }, 'outdoor'), 0, 'Crown Overlook stays at baseline');
  assert.equal(sampleOutdoorFill({ floor: 0 }, 'outdoor'), 0, 'Marigold Bridge stays at baseline');
  assert.ok(
    Math.abs(sampleOutdoorFill({ floor: -3.6 }, 'outdoor') - 1) < 1e-12,
    'Lower City corridor reaches full alley fill',
  );
  assert.ok(
    hemiLight.groundColor.r > baselineGround.r &&
      hemiLight.groundColor.g > baselineGround.g &&
      hemiLight.groundColor.b > baselineGround.b,
    'full zone fill lifts hemiLight.groundColor upward bounce',
  );
  assert.ok(
    Math.abs(hemiLight.intensity - 1.36) < 1e-6,
    'full zone fill boosts hemiLight intensity',
  );
  assert.equal(personalLight.distance, 30, 'full zone fill extends personalLight distance');
  assert.ok(
    Math.abs(personalLight.decay - 1.35) < 1e-6,
    'full zone fill softens personalLight decay',
  );
  assert.ok(
    Math.abs(personalLight.intensity - 3.25) < 1e-6,
    'full zone fill boosts personalLight intensity',
  );
  const midStair = sampleOutdoorFill({ floor: -1.9 }, 'outdoor');
  assert.ok(midStair > 0.4 && midStair < 0.6, `expected smooth mid-stair ramp, got ${midStair}`);
  assert.ok(
    Math.abs(sampleOutdoorFill({ floor: 3.0441 }, 'interior') - INTERIOR_ZONE_FILL) < 1e-6,
    'interior mood engages partial fill on above-ground rooms',
  );
  assert.ok(
    Math.abs(sampleOutdoorFill({ floor: -3.6 }, 'interior') - 1) < 1e-12,
    'underground interior retains full depth fill',
  );

  // Dedicated enclosed presets (tunnel, cave) apply palette-matched fill without overpowering keyLight
  controller.step('tunnel', { floor: 5.4 }, cameraDir, 1, null, BLOOM_CONFIG, { enclosed: true });
  assert.ok(
    hemiLight.color.r > hemiLight.color.b && hemiLight.groundColor.r > hemiLight.groundColor.b,
    'tunnel applies warm amber hemisphere fill',
  );
  assert.ok(
    hemiLight.intensity <= keyLight.intensity,
    'tunnel hemiLight intensity does not overpower keyLight',
  );
  assert.ok(personalLight.distance >= 24 && personalLight.intensity > 2.4);

  controller.step('cave', { floor: 5.4 }, cameraDir, 1, null, BLOOM_CONFIG, { enclosed: true });
  assert.ok(
    hemiLight.color.b > hemiLight.color.r && hemiLight.color.g > hemiLight.color.r,
    'cave hemiLight.color stays cool cyan-teal',
  );
  assert.ok(
    hemiLight.groundColor.b > hemiLight.groundColor.r &&
      hemiLight.groundColor.g > hemiLight.groundColor.r,
    'cave hemiLight.groundColor stays cool cyan-teal',
  );
  assert.ok(
    hemiLight.intensity <= keyLight.intensity,
    'cave hemiLight intensity does not overpower keyLight',
  );
});

test('applyFresnelRimToObject patches unique opaque MeshStandardMaterials across a hierarchy', () => {
  const root = new THREE.Group();
  const sharedMat = new THREE.MeshStandardMaterial({ color: 0x332244 });
  const glassMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    transparent: true,
    opacity: 0.4,
  });
  const geo = new THREE.BoxGeometry(1, 1, 1);
  root.add(
    new THREE.Mesh(geo, sharedMat),
    new THREE.Mesh(geo, sharedMat),
    new THREE.Mesh(geo, glassMat),
  );

  assert.equal(applyFresnelRimToObject(root, FRESNEL_RIM_PRESETS.architecture), 1);
  assert.equal(applyFresnelRimToObject(root, FRESNEL_RIM_PRESETS.architecture), 0);
  geo.dispose();
  sharedMat.dispose();
  glassMat.dispose();
});

test('expansion overlays, runtime benches, Gothic castle, and transit materials chain fog and architecture Fresnel rim', () => {
  const archKey = buildFresnelRimCacheKey(FRESNEL_RIM_PRESETS.architecture);
  const assertFogAndRimCompile = (mat, label) => {
    const shader = {
      uniforms: {},
      vertexShader: THREE.ShaderLib.standard.vertexShader,
      fragmentShader: THREE.ShaderLib.standard.fragmentShader,
    };
    mat.onBeforeCompile(shader, null);
    assert.match(
      shader.fragmentShader,
      /uFogHeightFalloff/,
      `${label} must include atmospheric fog`,
    );
    assert.match(shader.fragmentShader, /cocoRimRadiance/, `${label} must include Fresnel rim`);
    const rimIdx = shader.fragmentShader.indexOf('outgoingLight += cocoRimRadiance;');
    const fogIdx = shader.fragmentShader.indexOf('atmosFogColor');
    assert.ok(
      rimIdx !== -1 && fogIdx !== -1 && rimIdx < fogIdx,
      `${label} must inject Fresnel rim before atmospheric fog attenuation`,
    );
  };

  // Expansion overlays (4-material pool)
  const overlayScene = new THREE.Scene();
  const overlays = buildExpansionOverlays(overlayScene, [
    {
      id: 'rim-pavilion',
      kind: 'lantern-pavilion',
      x: 0,
      north: 10,
      floor: 0,
      lanternCount: 4,
      accent: '#45fff4',
      secondary: '#ff5e8a',
    },
    {
      id: 'rim-stair',
      kind: 'station-stair',
      bounds: [10, 14, 10, 16],
      z0: 0,
      z1: 3,
      axis: 'y',
      accent: '#ff968a',
    },
  ]);
  const overlayMats = [...new Set(overlays.group.children.map((m) => m.material))];
  assert.equal(overlayMats.length, 4);
  for (const mat of overlayMats) {
    const key = mat.customProgramCacheKey();
    assert.ok(
      key.includes('coco-atmospheric-fog-v1') && key.endsWith(`|${archKey}`),
      `unexpected overlay cache key: ${key}`,
    );
    assertFogAndRimCompile(mat, `overlay(${key})`);
  }
  overlays.dispose();

  // Runtime benches
  const benchScene = new THREE.Scene();
  const benches = createRuntimeBenches(benchScene, [
    { id: 'rim-bench', x: 0, north: 5, floor: 0, yaw: 0, runtime: true },
  ]);
  assert.ok(benches);
  const benchMats = Array.isArray(benches.mesh.material)
    ? benches.mesh.material
    : [benches.mesh.material];
  assert.equal(benchMats.length, 5);
  for (const mat of benchMats) {
    assert.equal(mat.customProgramCacheKey(), `coco-atmospheric-fog-v1|${archKey}`);
    assertFogAndRimCompile(mat, `runtime-bench(${mat.name})`);
  }
  benches.dispose();

  // Gothic castle modules (4-material pool)
  const gothicScene = new THREE.Scene();
  const gothic = buildGothicCastleModules(gothicScene, [
    {
      id: 'rim-gothic-corridor',
      kind: 'ribbed-corridor',
      x: 0,
      north: 7,
      floor: 0,
      width: 4.4,
      length: 12,
      height: 4.8,
      glassColor: '#d9487b',
    },
    {
      id: 'rim-gothic-balcony',
      kind: 'gothic-balcony',
      x: 0,
      north: 20,
      floor: 3.6,
      width: 5.4,
      depth: 2.8,
    },
    {
      id: 'rim-gothic-turret',
      kind: 'conical-turret',
      x: -10,
      north: 20,
      floor: 0,
      radius: 2.8,
      shaftHeight: 7.2,
      spireHeight: 5.4,
      entrySide: 'south',
    },
  ]);
  const gothicMats = new Set();
  gothic.group.traverse((obj) => {
    if (obj.isMesh && obj.material) gothicMats.add(obj.material);
  });
  assert.ok(
    gothicMats.size === GOTHIC_MATERIAL_CEILING,
    `expected ${GOTHIC_MATERIAL_CEILING} Gothic materials, got ${gothicMats.size}`,
  );
  const gothicKeys = new Set();
  for (const mat of gothicMats) {
    const key = mat.customProgramCacheKey();
    gothicKeys.add(key);
    assert.ok(
      key.includes('coco-atmospheric-fog-v1') && key.endsWith(`|${archKey}`),
      `unexpected Gothic cache key: ${key}`,
    );
    assertFogAndRimCompile(mat, `gothic(${key})`);
  }
  assert.deepEqual([...gothicKeys].sort(), [
    `city-pbr-macro|coco-contact-ao-wear-v1:world-terrace:prim|coco-atmospheric-fog-v1|${archKey}`,
    `gothic-batched-emissive-vcolor|coco-atmospheric-fog-v1|${archKey}`,
  ]);
  gothic.dispose();

  // Transit vehicles (trolleys and cable cars)
  const transitScene = new THREE.Scene();
  const transitSys = createTransitSystem(transitScene);
  const transitMats = new Set();
  transitScene.traverse((obj) => {
    if (obj.isMesh && obj.material?.isMeshStandardMaterial && !obj.material.transparent) {
      transitMats.add(obj.material);
    }
  });
  assert.ok(transitMats.size > 0, 'expected opaque MeshStandardMaterials on transit vehicles');
  for (const mat of transitMats) {
    const key = mat.customProgramCacheKey();
    assert.ok(
      key.includes('coco-atmospheric-fog-v1') && key.endsWith(`|${archKey}`),
      `unexpected transit cache key: ${key}`,
    );
    assertFogAndRimCompile(mat, `transit(${key})`);
  }
  transitSys.dispose();
});
