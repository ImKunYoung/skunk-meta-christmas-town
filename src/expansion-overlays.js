import * as THREE from 'three';

const DEFAULT_ACCENT = 0xffc845;
const DEFAULT_SECONDARY = 0x45fff4;
const MAX_LANTERN_COUNT = 24;

function parseHexColor(value, fallback) {
  if (typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 0xffffff) {
    return Math.trunc(value);
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    const match = trimmed.match(/^(?:#|0x)([0-9a-f]{6})$/i);
    if (match) return Number.parseInt(match[1], 16);
  }
  return fallback;
}

function createSharedMaterialPool() {
  const pool = new Map();
  return {
    get(key, options) {
      let mat = pool.get(key);
      if (!mat) {
        mat = new THREE.MeshStandardMaterial(options);
        pool.set(key, mat);
      }
      return mat;
    },
    size() {
      return pool.size;
    },
    dispose() {
      for (const mat of pool.values()) {
        mat.dispose();
      }
      pool.clear();
    },
  };
}

function createSharedGeometryPool() {
  const pool = new Map();
  return {
    get(key, factory) {
      let geo = pool.get(key);
      if (!geo) {
        geo = factory();
        pool.set(key, geo);
      }
      return geo;
    },
    size() {
      return pool.size;
    },
    dispose() {
      for (const geo of pool.values()) {
        geo.dispose();
      }
      pool.clear();
    },
  };
}

function makeStaticInstancedMesh(geometry, material, count) {
  const mesh = new THREE.InstancedMesh(geometry, material, count);
  mesh.matrixAutoUpdate = false;
  mesh.frustumCulled = true;
  return mesh;
}

function buildLanternPavilion(def, { geometries, materials }) {
  const x = Number.isFinite(def.x) ? def.x : 0;
  const north = Number.isFinite(def.north) ? def.north : 0;
  const floor = Number.isFinite(def.floor) ? def.floor : 0;
  const radius = Number.isFinite(def.radius) && def.radius > 0 ? def.radius : 4.0;
  const lanternCount = Math.max(4, Math.min(MAX_LANTERN_COUNT, Math.trunc(def.lanternCount ?? 8)));
  const accent = parseHexColor(def.accent, DEFAULT_ACCENT);
  const secondary = parseHexColor(def.secondary, DEFAULT_SECONDARY);
  const z = -north;

  const pillarGeo = geometries.get('pillar', () => new THREE.CylinderGeometry(0.14, 0.18, 3.6, 8));
  const beamGeo = geometries.get('beam', () => new THREE.BoxGeometry(1.0, 0.16, 0.18));
  const lanternGeo = geometries.get('lantern', () => new THREE.SphereGeometry(0.24, 8, 6));
  const plinthGeo = geometries.get('plinth', () => new THREE.CylinderGeometry(0.55, 0.65, 0.4, 8));

  const stoneMat = materials.get('stone', { color: 0x3b2854, roughness: 0.72 });
  const trimMat = materials.get('trim', {
    color: 0xffffff,
    emissive: 0x3a2040,
    emissiveIntensity: 0.25,
    roughness: 0.45,
  });
  const lanternMat = materials.get('lantern-glow', {
    color: 0xffffff,
    emissive: 0xffd27a,
    emissiveIntensity: 1.4,
    roughness: 0.25,
  });

  const pillarCount = 4;
  const pillars = makeStaticInstancedMesh(pillarGeo, stoneMat, pillarCount);
  const beams = makeStaticInstancedMesh(beamGeo, trimMat, pillarCount);
  const plinths = makeStaticInstancedMesh(plinthGeo, stoneMat, pillarCount);
  const lanterns = makeStaticInstancedMesh(lanternGeo, lanternMat, lanternCount);

  const helper = new THREE.Object3D();
  const color = new THREE.Color();
  const span = radius * Math.SQRT2;

  for (let i = 0; i < pillarCount; i++) {
    const angle = (i * Math.PI) / 2 + Math.PI / 4;
    const px = x + Math.cos(angle) * radius;
    const pz = z + Math.sin(angle) * radius;

    helper.position.set(px, floor + 1.8, pz);
    helper.rotation.set(0, 0, 0);
    helper.scale.set(1, 1, 1);
    helper.updateMatrix();
    pillars.setMatrixAt(i, helper.matrix);

    helper.position.set(px, floor + 0.2, pz);
    helper.updateMatrix();
    plinths.setMatrixAt(i, helper.matrix);

    const nextAngle = ((i + 1) * Math.PI) / 2 + Math.PI / 4;
    const nx = x + Math.cos(nextAngle) * radius;
    const nz = z + Math.sin(nextAngle) * radius;
    helper.position.set((px + nx) * 0.5, floor + 3.55, (pz + nz) * 0.5);
    helper.rotation.set(0, -Math.atan2(nz - pz, nx - px), 0);
    helper.scale.set(span, 1, 1);
    helper.updateMatrix();
    beams.setMatrixAt(i, helper.matrix);
    beams.setColorAt(i, color.setHex(i % 2 === 0 ? accent : secondary));
  }

  for (let i = 0; i < lanternCount; i++) {
    const angle = (i / lanternCount) * Math.PI * 2;
    const lr = radius * 0.88;
    helper.position.set(x + Math.cos(angle) * lr, floor + 3.15, z + Math.sin(angle) * lr);
    helper.rotation.set(0, 0, 0);
    helper.scale.set(1, 1.25, 1);
    helper.updateMatrix();
    lanterns.setMatrixAt(i, helper.matrix);
    lanterns.setColorAt(i, color.setHex(i % 2 === 0 ? accent : secondary));
  }

  for (const mesh of [pillars, beams, plinths, lanterns]) {
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
  }

  return {
    id: def.id ?? 'lantern-pavilion',
    meshes: [pillars, beams, plinths, lanterns],
    instanceCount: pillarCount * 3 + lanternCount,
  };
}

function buildPlazaKiosk(def, { geometries, materials }) {
  const x = Number.isFinite(def.x) ? def.x : 0;
  const north = Number.isFinite(def.north) ? def.north : 0;
  const floor = Number.isFinite(def.floor) ? def.floor : 0;
  const z = -north;
  const accent = parseHexColor(def.accent, DEFAULT_ACCENT);

  const baseGeo = geometries.get('kiosk-base', () => new THREE.BoxGeometry(2.6, 1.1, 1.8));
  const roofGeo = geometries.get('kiosk-roof', () => new THREE.ConeGeometry(2.2, 1.2, 4));
  const stoneMat = materials.get('stone', { color: 0x3b2854, roughness: 0.72 });
  const trimMat = materials.get('trim', {
    color: 0xffffff,
    emissive: 0x3a2040,
    emissiveIntensity: 0.25,
    roughness: 0.45,
  });

  const base = makeStaticInstancedMesh(baseGeo, stoneMat, 1);
  const roof = makeStaticInstancedMesh(roofGeo, trimMat, 1);
  const helper = new THREE.Object3D();
  const color = new THREE.Color();

  helper.position.set(x, floor + 0.55, z);
  helper.rotation.set(0, Number.isFinite(def.yaw) ? def.yaw : 0, 0);
  helper.scale.set(1, 1, 1);
  helper.updateMatrix();
  base.setMatrixAt(0, helper.matrix);

  helper.position.set(x, floor + 2.6, z);
  helper.rotation.set(0, (Number.isFinite(def.yaw) ? def.yaw : 0) + Math.PI / 4, 0);
  helper.updateMatrix();
  roof.setMatrixAt(0, helper.matrix);
  roof.setColorAt(0, color.setHex(accent));

  for (const mesh of [base, roof]) {
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
  }

  return {
    id: def.id ?? 'plaza-kiosk',
    meshes: [base, roof],
    instanceCount: 2,
  };
}

export function createExpansionOverlayRegistry() {
  const builders = new Map([
    ['lantern-pavilion', buildLanternPavilion],
    ['plaza-kiosk', buildPlazaKiosk],
  ]);

  return {
    register(kind, builder) {
      if (typeof kind !== 'string' || !kind || typeof builder !== 'function') {
        throw new TypeError('Overlay registration requires a non-empty kind and builder function');
      }
      builders.set(kind, builder);
    },
    has(kind) {
      return builders.has(kind);
    },
    get(kind) {
      return builders.get(kind) ?? null;
    },
    kinds() {
      return [...builders.keys()];
    },
  };
}

export function buildExpansionOverlays(
  scene,
  overlayDefs = [],
  registry = createExpansionOverlayRegistry(),
) {
  const geometries = createSharedGeometryPool();
  const materials = createSharedMaterialPool();
  const group = new THREE.Group();
  group.name = 'ExpansionOverlays';
  group.matrixAutoUpdate = false;

  const builtIds = new Set();
  const entries = [];
  let drawCalls = 0;
  let totalInstances = 0;

  function mount(defs) {
    if (!Array.isArray(defs) || defs.length === 0) return entries.length;
    for (const def of defs) {
      if (!def || typeof def !== 'object') continue;
      const id = def.id ?? `${def.kind ?? 'overlay'}-${entries.length}`;
      if (builtIds.has(id)) continue;
      const builder = registry.get(def.kind);
      if (!builder) continue;
      const built = builder(def, { geometries, materials });
      if (!built || !Array.isArray(built.meshes)) continue;
      builtIds.add(id);
      for (const mesh of built.meshes) {
        group.add(mesh);
        drawCalls += 1;
      }
      totalInstances += built.instanceCount ?? 0;
      entries.push({ id, kind: def.kind, drawCalls: built.meshes.length });
    }
    return entries.length;
  }

  mount(overlayDefs);
  scene.add(group);

  return {
    group,
    registry,
    mount,
    getStats() {
      return {
        overlays: entries.length,
        drawCalls,
        totalInstances,
        sharedGeometries: geometries.size(),
        sharedMaterials: materials.size(),
      };
    },
    dispose() {
      scene.remove(group);
      for (const child of [...group.children]) {
        child.dispose?.();
        group.remove(child);
      }
      geometries.dispose();
      materials.dispose();
      builtIds.clear();
      entries.length = 0;
      drawCalls = 0;
      totalInstances = 0;
    },
  };
}
