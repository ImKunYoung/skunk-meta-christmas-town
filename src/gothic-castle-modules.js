import * as THREE from 'three';
import { applyAtmosphericFogShader } from './atmospheric-fog-shader.js';
import { buildStaticBatchedMesh, geometryAttributeSignature } from './batched-mesh-utils.js';
import { getCharacterPbrTextures } from './character-pbr-textures.js';
import { createGothicHallCandles } from './gothic-hall-candles.js';
import { GRAPHICS_PRESETS } from './graphics.js';

export { createGothicHallCandles, deriveGothicHallZones } from './gothic-hall-candles.js';

export const GOTHIC_MODULE_KINDS = Object.freeze([
  'conical-turret',
  'pointed-archway',
  'ribbed-corridor',
  'crenellated-parapet',
  'stained-glass-window',
  'clock-astronomy-tower',
  'gothic-staircase',
  'gothic-balcony',
  'arched-viaduct',
  'castle-courtyard',
  'candlelit-hall',
]);

const GOTHIC_CLEARANCE = {
  MIN_ARCH_WIDTH: 2.2,
  MIN_ARCH_HEIGHT: 3.0,
  MIN_CORRIDOR_WIDTH: 2.4,
  MIN_CORRIDOR_HEIGHT: 3.4,
  MIN_STAIR_WIDTH: 1.8,
  MIN_BALCONY_DEPTH: 1.8,
  MIN_BALCONY_WIDTH: 2.0,
  PARAPET_HEIGHT: 1.1,
  PARAPET_THICKNESS: 0.36,
};

export const GOTHIC_SPATIAL_CELL_SIZE = 120;
export const GOTHIC_MAX_CHUNKS = 32;
export const GOTHIC_MIN_CELL_INSTANCES = 12;
export const GOTHIC_LOD_HYSTERESIS = 15;

// Isolated Gothic district performance budgets (independent of town overlay caps).
export const GOTHIC_TRIANGLE_CEILING = 35_000;
export const GOTHIC_DRAW_CALL_CEILING = 32;
export const GOTHIC_MATERIAL_CEILING = 4;

const DEFAULT_GLASS_PRIMARY = 0xd9487b;
const DEFAULT_GLASS_SECONDARY = 0x5c8cff;
const DEFAULT_CLOCK_GLOW = 0xffd27d;

// Deterministic millimeter-scale vertical deck offsets per abutting module kind
// so adjacent walkable slabs and undercroft tops never share an exact plane.
const GOTHIC_DECK_OFFSET_Y = Object.freeze({
  'castle-courtyard': 0.0,
  'ribbed-corridor': 0.0,
  'pointed-archway': -0.008,
  'crenellated-parapet': -0.008,
  'arched-viaduct': -0.016,
  'candlelit-hall': -0.016,
  'gothic-staircase': -0.016,
  'gothic-balcony': -0.016,
});

function finiteOr(value, fallback) {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function positiveOr(value, fallback) {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : fallback;
}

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

function resolveGothicLodPreset(graphicsSettings) {
  if (typeof graphicsSettings === 'string') {
    return GRAPHICS_PRESETS[graphicsSettings] ?? GRAPHICS_PRESETS.high;
  }
  if (graphicsSettings && typeof graphicsSettings === 'object') {
    const hasLod = Number.isFinite(graphicsSettings.overlayLodDistance);
    const hasCull = Number.isFinite(graphicsSettings.overlayCullDistance);
    const hasFarCull =
      Number.isFinite(graphicsSettings.gothicFarCullDistance) ||
      Number.isFinite(graphicsSettings.drawDistance);
    if (hasLod && hasCull && hasFarCull) {
      return graphicsSettings;
    }
    const base =
      typeof graphicsSettings.preset === 'string'
        ? (GRAPHICS_PRESETS[graphicsSettings.preset] ?? GRAPHICS_PRESETS.high)
        : GRAPHICS_PRESETS.high;
    if (hasLod || hasCull || hasFarCull) {
      return { ...base, ...graphicsSettings };
    }
    return base;
  }
  return GRAPHICS_PRESETS.high;
}

function createResourcePool(createValue) {
  const pool = new Map();
  return {
    get(key, arg) {
      let value = pool.get(key);
      if (!value) {
        value = createValue(arg, key);
        pool.set(key, value);
      }
      return value;
    },
    size() {
      return pool.size;
    },
    dispose() {
      for (const value of pool.values()) {
        value.dispose();
      }
      pool.clear();
    },
  };
}

function geometryTriangleCount(geometry) {
  if (!geometry) return 0;
  const index = geometry.getIndex();
  if (index) return index.count / 3;
  const pos = geometry.getAttribute('position');
  return pos ? pos.count / 3 : 0;
}

function getGothicMaterialPreset(key) {
  const { bone: stonePbr, brushedMetal: ironPbr } = getCharacterPbrTextures();
  switch (key) {
    case 'weathered-stone':
      return {
        color: 0x5a5d6e,
        roughness: 0.84,
        metalness: 0.04,
        roughnessMap: stonePbr.roughnessMap,
        bumpMap: stonePbr.bumpMap,
        bumpScale: 0.025,
      };
    case 'dark-slate':
      return {
        color: 0x24293a,
        roughness: 0.68,
        metalness: 0.14,
        roughnessMap: stonePbr.roughnessMap,
        bumpMap: stonePbr.bumpMap,
        bumpScale: 0.018,
      };
    case 'wrought-iron':
      return {
        color: 0x1b1e28,
        roughness: 0.45,
        metalness: 0.72,
        roughnessMap: ironPbr.roughnessMap,
        bumpMap: ironPbr.bumpMap,
        bumpScale: 0.015,
      };
    case 'stained-glass':
      return {
        color: 0xffffff,
        emissive: 0xffffff,
        emissiveIntensity: 1.35,
        roughness: 0.22,
        metalness: 0.05,
      };
    default:
      return undefined;
  }
}

const GOTHIC_EMISSIVE_MATERIALS = new Set(['stained-glass']);

function applyGothicBatchedEmissiveShader(material) {
  if (material.userData?.gothicBatchedEmissiveApplied) return material;
  material.customProgramCacheKey = () => 'gothic-batched-emissive-vcolor';
  material.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <emissivemap_fragment>',
      '#include <emissivemap_fragment>\n#if defined( USE_BATCHING_COLOR ) || defined( USE_COLOR ) || defined( USE_COLOR_ALPHA ) || defined( USE_INSTANCING_COLOR )\n  totalEmissiveRadiance *= vColor.rgb;\n#endif',
    );
  };
  material.userData = { ...material.userData, gothicBatchedEmissiveApplied: true };
  return material;
}

// All shared geometries are indexed with matching (position, normal, uv)
// attributes so instances sharing a material pool into a single BatchedMesh.
const GOTHIC_GEOMETRY_FACTORIES = {
  'unit-box': () => new THREE.BoxGeometry(1, 1, 1),
  'oct-shaft': () => new THREE.CylinderGeometry(1, 1.04, 1, 8, 1),
  'conical-spire': () => new THREE.ConeGeometry(1.18, 1, 8, 1),
  'hex-pillar': () => new THREE.CylinderGeometry(0.18, 0.22, 1, 6, 1),
  'spire-finial': () => new THREE.ConeGeometry(0.18, 0.7, 4, 1),
  'clock-disc': () => new THREE.CylinderGeometry(0.5, 0.5, 0.08, 12, 1),
  'rose-ring': () => new THREE.TorusGeometry(0.5, 0.055, 5, 10),
  'lantern-orb': () => new THREE.SphereGeometry(0.18, 6, 4),
};

function getGothicMaterial(materials, key) {
  return materials.get(key, getGothicMaterialPreset(key));
}

function getGothicGeometry(geometries, key) {
  return geometries.get(key, GOTHIC_GEOMETRY_FACTORIES[key]);
}

function createGothicCollector(boxGeo) {
  const helper = new THREE.Object3D();
  const instances = [];

  const push = (
    geometry,
    material,
    position,
    { rotation = [0, 0, 0], scale = [1, 1, 1], color, order = 'XYZ' } = {},
  ) => {
    helper.position.set(position[0], position[1], position[2]);
    helper.rotation.order = order;
    helper.rotation.set(rotation[0], rotation[1], rotation[2]);
    helper.scale.set(scale[0], scale[1], scale[2]);
    helper.updateMatrix();
    const inst = { geometry, material, matrix: helper.matrix.clone() };
    if (color !== undefined && color !== null) inst.color = color;
    instances.push(inst);
  };

  const pushBox = (position, scale, material, options) => {
    push(boxGeo, material, position, { ...options, scale });
  };

  return { instances, push, pushBox };
}

function createLocalTransform(x, north, yaw) {
  const z = -north;
  const cosY = Math.cos(yaw);
  const sinY = Math.sin(yaw);
  return {
    z,
    cosY,
    sinY,
    toWorldXZ(lx, ln) {
      return [x + lx * cosY - ln * sinY, z - lx * sinY - ln * cosY];
    },
  };
}

function buildConicalTurret(def, { geometries, materials }) {
  const x = finiteOr(def.x, 0);
  const north = finiteOr(def.north, 0);
  const floor = finiteOr(def.floor, 0);
  const yaw = finiteOr(def.yaw, 0);
  const radius = positiveOr(def.radius, 2.8);
  const shaftHeight = positiveOr(def.shaftHeight, 8.0);
  const spireHeight = positiveOr(def.spireHeight, 5.4);
  const parapetH = positiveOr(def.parapetHeight, GOTHIC_CLEARANCE.PARAPET_HEIGHT);
  const glassColor = parseHexColor(def.glassColor, DEFAULT_GLASS_PRIMARY);
  const deckFloor = floor + shaftHeight;

  const boxGeo = getGothicGeometry(geometries, 'unit-box');
  const shaftGeo = getGothicGeometry(geometries, 'oct-shaft');
  const spireGeo = getGothicGeometry(geometries, 'conical-spire');
  const finialGeo = getGothicGeometry(geometries, 'spire-finial');

  const stoneMat = getGothicMaterial(materials, 'weathered-stone');
  const slateMat = getGothicMaterial(materials, 'dark-slate');
  const ironMat = getGothicMaterial(materials, 'wrought-iron');
  const glassMat = getGothicMaterial(materials, 'stained-glass');

  const { z, toWorldXZ } = createLocalTransform(x, north, yaw);
  const collector = createGothicCollector(boxGeo);
  const foundationBase =
    typeof def.foundationBase === 'number' &&
    Number.isFinite(def.foundationBase) &&
    def.foundationBase < floor
      ? def.foundationBase
      : floor;
  const totalShaftH = deckFloor - foundationBase;
  const mainShaftH = Math.max(0.1, deckFloor - 0.5 - foundationBase);

  // Octagonal stone turret shaft (stopped beneath the flared corbel crown) & flared corbel crown.
  collector.push(shaftGeo, stoneMat, [x, foundationBase + mainShaftH * 0.5, z], {
    rotation: [0, yaw, 0],
    scale: [radius, mainShaftH, radius],
  });
  if (foundationBase < floor) {
    collector.push(shaftGeo, slateMat, [x, foundationBase + 0.9, z], {
      rotation: [0, yaw, 0],
      scale: [radius * 1.18, 1.8, radius * 1.18],
    });
  }
  collector.push(shaftGeo, stoneMat, [x, deckFloor - 0.25, z], {
    rotation: [0, yaw, 0],
    scale: [radius * 1.12, 0.5, radius * 1.12],
  });

  // Glowing lancet slit windows on 4 cardinal faces of the turret shaft.
  const slitH = Math.min(2.2, shaftHeight * 0.34);
  const slitY = floor + shaftHeight * 0.56;
  for (let i = 0; i < 4; i++) {
    const a = yaw + (i * Math.PI) / 2;
    const wx = x + Math.sin(a) * (radius * 1.01);
    const wz = z + Math.cos(a) * (radius * 1.01);
    collector.pushBox([wx, slitY, wz], [0.42, slitH, 0.14], glassMat, {
      rotation: [0, a, 0],
      color: glassColor,
    });
    collector.pushBox([wx, slitY, wz], [0.06, slitH, 0.18], ironMat, {
      rotation: [0, a, 0],
    });
  }

  // Crenellated battlements and continuous octagonal breastwork around the observation deck.
  const merlonCount = 8;
  const ringR = radius * 0.96;
  const entrySide = def.entrySide ?? 'south';
  const entryAngle =
    entrySide === 'north'
      ? Math.PI
      : entrySide === 'east'
        ? Math.PI / 2
        : entrySide === 'west'
          ? -Math.PI / 2
          : entrySide === 'south'
            ? 0
            : null;
  const isEntryMerlon = (idx) => {
    if (def.walkableDeck === false || entryAngle === null) return false;
    const localA = (idx * Math.PI * 2) / merlonCount;
    return (
      Math.abs(Math.atan2(Math.sin(localA - entryAngle), Math.cos(localA - entryAngle))) < 0.45
    );
  };
  const breastworkH = parapetH * 0.62;
  const segR = ringR * Math.cos(Math.PI / merlonCount);
  const segLen = 2 * ringR * Math.sin(Math.PI / merlonCount) + 0.18;
  for (let i = 0; i < merlonCount; i++) {
    const localA = (i * Math.PI * 2) / merlonCount;
    if (!isEntryMerlon(i)) {
      const a = yaw + localA;
      const mx = x + Math.sin(a) * ringR;
      const mz = z + Math.cos(a) * ringR;
      collector.pushBox([mx, deckFloor + parapetH * 0.5, mz], [0.68, parapetH, 0.38], stoneMat, {
        rotation: [0, a, 0],
      });
      collector.pushBox([mx, deckFloor + parapetH + 0.06, mz], [0.74, 0.12, 0.42], slateMat, {
        rotation: [0, a, 0],
      });
    }
    const nextIdx = (i + 1) % merlonCount;
    if (!isEntryMerlon(i) && !isEntryMerlon(nextIdx)) {
      const segA = yaw + ((i + 0.5) * Math.PI * 2) / merlonCount;
      const bx = x + Math.sin(segA) * segR;
      const bz = z + Math.cos(segA) * segR;
      collector.pushBox(
        [bx, deckFloor + breastworkH * 0.5, bz],
        [segLen, breastworkH, 0.36],
        stoneMat,
        {
          rotation: [0, segA, 0],
        },
      );
    }
  }

  // Elevated conical dark-slate roof canopy supported by slender iron corner posts when walkable.
  const spireBaseY = def.walkableDeck !== false ? deckFloor + 3.0 : deckFloor + parapetH * 0.5;
  if (def.walkableDeck !== false) {
    const postOffset = radius * 0.86;
    for (const [lx, ln] of [
      [-postOffset * 0.7, -postOffset * 0.7],
      [postOffset * 0.7, -postOffset * 0.7],
      [postOffset * 0.7, postOffset * 0.7],
      [-postOffset * 0.7, postOffset * 0.7],
    ]) {
      const [px, pz] = toWorldXZ(lx, ln);
      collector.pushBox([px, deckFloor + 1.5, pz], [0.18, 3.0, 0.18], ironMat, {
        rotation: [0, yaw, 0],
      });
    }
  }
  collector.push(spireGeo, slateMat, [x, spireBaseY + spireHeight * 0.5, z], {
    rotation: [0, yaw, 0],
    scale: [radius, spireHeight, radius],
  });
  collector.push(finialGeo, ironMat, [x, spireBaseY + spireHeight + 0.45, z], {
    rotation: [0, yaw, 0],
    scale: [1.1, 1.4, 1.1],
  });

  const out = {
    id: def.id ?? 'conical-turret',
    instances: collector.instances,
    instanceCount: collector.instances.length,
  };
  if (def.farLod !== false) {
    const far = createGothicCollector(boxGeo);
    far.push(shaftGeo, stoneMat, [x, foundationBase + totalShaftH * 0.5, z], {
      rotation: [0, yaw, 0],
      scale: [radius, totalShaftH, radius],
    });
    far.push(spireGeo, slateMat, [x, spireBaseY + spireHeight * 0.5, z], {
      rotation: [0, yaw, 0],
      scale: [radius, spireHeight, radius],
    });
    out.farInstances = far.instances;
  }
  return out;
}

function buildPointedArchway(def, { geometries, materials }) {
  const x = finiteOr(def.x, 0);
  const north = finiteOr(def.north, 0);
  const floor = finiteOr(def.floor, 0);
  const yaw = finiteOr(def.yaw, 0);
  const openingWidth = Math.max(GOTHIC_CLEARANCE.MIN_ARCH_WIDTH, positiveOr(def.openingWidth, 3.2));
  const height = Math.max(GOTHIC_CLEARANCE.MIN_ARCH_HEIGHT, positiveOr(def.height, 4.8));
  const depth = positiveOr(def.depth, 1.4);
  const pierWidth = positiveOr(def.pierWidth, 0.72);
  const glassColor = parseHexColor(def.glassColor, DEFAULT_GLASS_SECONDARY);

  const boxGeo = getGothicGeometry(geometries, 'unit-box');
  const finialGeo = getGothicGeometry(geometries, 'spire-finial');
  const stoneMat = getGothicMaterial(materials, 'weathered-stone');
  const slateMat = getGothicMaterial(materials, 'dark-slate');
  const ironMat = getGothicMaterial(materials, 'wrought-iron');
  const glassMat = getGothicMaterial(materials, 'stained-glass');

  const { z, toWorldXZ } = createLocalTransform(x, north, yaw);
  const collector = createGothicCollector(boxGeo);

  const halfOpen = openingWidth * 0.5;
  const pierOffset = halfOpen + pierWidth * 0.5;
  const springY = floor + height * 0.64;
  const springH = springY - floor;

  // Flanking stone piers with molded plinths and capitals.
  for (const side of [-1, 1]) {
    const [px, pz] = toWorldXZ(side * pierOffset, 0);
    collector.pushBox([px, floor + springH * 0.5, pz], [pierWidth, springH, depth], stoneMat, {
      rotation: [0, yaw, 0],
    });
    collector.pushBox([px, floor + 0.22, pz], [pierWidth + 0.2, 0.44, depth + 0.2], stoneMat, {
      rotation: [0, yaw, 0],
    });
    collector.pushBox([px, springY, pz], [pierWidth + 0.16, 0.22, depth + 0.16], slateMat, {
      rotation: [0, yaw, 0],
    });
  }

  // Pointed Gothic arch voussoir arms meeting at the central apex keystone.
  const apexY = floor + height;
  const archRise = apexY - springY;
  const halfSpan = halfOpen + pierWidth * 0.2;
  const armLen = Math.hypot(halfSpan, archRise);
  const armAngle = Math.atan2(archRise, halfSpan);
  for (const side of [-1, 1]) {
    const midLx = side * (halfSpan * 0.5);
    const midY = springY + archRise * 0.5;
    const [ax, az] = toWorldXZ(midLx, 0);
    collector.pushBox([ax, midY, az], [armLen, 0.42, depth * 0.92], stoneMat, {
      rotation: [0, yaw, -side * armAngle],
      order: 'YXZ',
    });
    // Dark-slate outer hood molding above the pointed arch (narrower than apex keystone).
    collector.pushBox([ax, midY + 0.26, az], [armLen + 0.16, 0.14, depth + 0.08], slateMat, {
      rotation: [0, yaw, -side * armAngle],
      order: 'YXZ',
    });
  }

  // Apex keystone, glowing medallion, and wrought-iron finial.
  collector.pushBox([x, apexY + 0.12, z], [0.52, 0.56, depth + 0.12], stoneMat, {
    rotation: [0, yaw, 0],
  });
  collector.pushBox([x, apexY - 0.12, z], [0.34, 0.34, depth + 0.16], glassMat, {
    rotation: [0, yaw, Math.PI / 4],
    order: 'YXZ',
    color: glassColor,
  });
  collector.push(finialGeo, ironMat, [x, apexY + 0.72, z], {
    rotation: [0, yaw, 0],
    scale: [1.0, 1.1, 1.0],
  });

  // Walkable stone threshold slab matching derived walkable surface.
  if (def.walkable !== false) {
    const walkD = Math.max(depth, 2.4);
    const deckOffset = GOTHIC_DECK_OFFSET_Y['pointed-archway'];
    collector.pushBox(
      [x, floor + deckOffset - 0.14, z],
      [openingWidth + pierWidth * 2, 0.28, walkD],
      stoneMat,
      {
        rotation: [0, yaw, 0],
      },
    );
  }

  const out = {
    id: def.id ?? 'pointed-archway',
    instances: collector.instances,
    instanceCount: collector.instances.length,
  };
  if (def.farLod !== false) {
    const far = createGothicCollector(boxGeo);
    for (const side of [-1, 1]) {
      const [px, pz] = toWorldXZ(side * pierOffset, 0);
      far.pushBox([px, floor + springH * 0.5, pz], [pierWidth, springH, depth], stoneMat, {
        rotation: [0, yaw, 0],
      });
      const [ax, az] = toWorldXZ(side * (halfSpan * 0.5), 0);
      far.pushBox([ax, springY + archRise * 0.5, az], [armLen, 0.42, depth * 0.92], stoneMat, {
        rotation: [0, yaw, -side * armAngle],
        order: 'YXZ',
      });
    }
    out.farInstances = far.instances;
  }
  return out;
}

function buildRibbedCorridor(def, { geometries, materials }) {
  const x = finiteOr(def.x, 0);
  const north = finiteOr(def.north, 0);
  const floor = finiteOr(def.floor, 0);
  const yaw = finiteOr(def.yaw, 0);
  const width = Math.max(GOTHIC_CLEARANCE.MIN_CORRIDOR_WIDTH, positiveOr(def.width, 4.4));
  const length = positiveOr(def.length, 12.0);
  const height = Math.max(GOTHIC_CLEARANCE.MIN_CORRIDOR_HEIGHT, positiveOr(def.height, 4.8));
  const wallThickness = positiveOr(def.wallThickness, 0.48);
  const glassColor = parseHexColor(def.glassColor, DEFAULT_GLASS_PRIMARY);

  const boxGeo = getGothicGeometry(geometries, 'unit-box');
  const pillarGeo = getGothicGeometry(geometries, 'hex-pillar');
  const stoneMat = getGothicMaterial(materials, 'weathered-stone');
  const slateMat = getGothicMaterial(materials, 'dark-slate');
  const glassMat = getGothicMaterial(materials, 'stained-glass');

  const { z, toWorldXZ } = createLocalTransform(x, north, yaw);
  const collector = createGothicCollector(boxGeo);

  const halfW = width * 0.5;
  const halfL = length * 0.5;
  const wallOffset = halfW + wallThickness * 0.5;
  const springY = floor + height * 0.65;
  const apexY = floor + height;

  // Walkable stone corridor floor slab.
  const totalSlabW = width + wallThickness * 2;
  const slabBottomY = floor - 0.32;
  collector.pushBox([x, floor - 0.16, z], [totalSlabW, 0.32, length], stoneMat, {
    rotation: [0, yaw, 0],
  });

  // Transverse pointed vault ribs, engaged columns, and framed clerestory glass openings per bay.
  const wallH = def.openArcade ? GOTHIC_CLEARANCE.PARAPET_HEIGHT : springY - floor;
  const bayCount = Math.max(2, Math.min(8, Math.round(length / 3.6)));
  const bayLen = length / bayCount;
  const pierBase =
    typeof def.pierBase === 'number' && Number.isFinite(def.pierBase) && def.pierBase < slabBottomY
      ? def.pierBase
      : null;
  const pierH = pierBase !== null ? slabBottomY - pierBase : 0;
  const pierThick = Math.min(1.1, bayLen * 0.28);
  if (pierBase !== null) {
    const footH = Math.min(1.8, pierH * 0.5);
    for (let i = 0; i <= bayCount; i++) {
      const ln = -halfL + pierThick * 0.5 + (i / bayCount) * (length - pierThick);
      const [px, pz] = toWorldXZ(0, ln);
      collector.pushBox(
        [px, pierBase + pierH * 0.5, pz],
        [totalSlabW, pierH, pierThick],
        stoneMat,
        {
          rotation: [0, yaw, 0],
        },
      );
      collector.pushBox(
        [px, pierBase + footH * 0.5, pz],
        [totalSlabW + 0.6, footH, pierThick + 0.6],
        slateMat,
        {
          rotation: [0, yaw, 0],
        },
      );
    }
  }
  const ribRise = apexY - springY;
  const ribLen = Math.hypot(halfW, ribRise);
  const ribAngle = Math.atan2(ribRise, halfW);

  const glassW = Math.min(0.9, bayLen * 0.55);
  const glassH = Math.min(1.35, Math.max(0.6, wallH * 0.44));
  const dadoH = Math.max(0.4, Math.min(wallH - glassH - 0.28, wallH * 0.65 - glassH * 0.5));
  const glassBottomY = floor + dadoH;
  const glassTopY = glassBottomY + glassH;
  const lintelH = Math.max(0.18, wallH - dadoH - glassH);

  // Flanking lower parapet (openArcade) or framed clerestory side walls (dado + lintel + piers).
  for (const side of [-1, 1]) {
    const [wx, wz] = toWorldXZ(side * wallOffset, 0);
    if (def.openArcade) {
      collector.pushBox([wx, floor + wallH * 0.5, wz], [wallThickness, wallH, length], stoneMat, {
        rotation: [0, yaw, 0],
      });
    } else {
      collector.pushBox([wx, floor + dadoH * 0.5, wz], [wallThickness, dadoH, length], stoneMat, {
        rotation: [0, yaw, 0],
      });
      collector.pushBox(
        [wx, glassTopY + lintelH * 0.5, wz],
        [wallThickness, lintelH, length],
        stoneMat,
        {
          rotation: [0, yaw, 0],
        },
      );
      const endPierLen = (bayLen - glassW) * 0.5;
      const midPierLen = bayLen - glassW;
      const pierY = glassBottomY + glassH * 0.5;
      for (const endLn of [-halfL + endPierLen * 0.5, halfL - endPierLen * 0.5]) {
        const [px, pz] = toWorldXZ(side * wallOffset, endLn);
        collector.pushBox([px, pierY, pz], [wallThickness, glassH, endPierLen], stoneMat, {
          rotation: [0, yaw, 0],
        });
      }
      for (let i = 1; i < bayCount; i++) {
        const pierLn = -halfL + i * bayLen;
        const [px, pz] = toWorldXZ(side * wallOffset, pierLn);
        collector.pushBox([px, pierY, pz], [wallThickness, glassH, midPierLen], stoneMat, {
          rotation: [0, yaw, 0],
        });
      }
    }
  }

  for (let i = 0; i <= bayCount; i++) {
    const ln = -halfL + (i / bayCount) * length;
    for (const side of [-1, 1]) {
      const [px, pz] = toWorldXZ(side * (halfW + wallThickness * 0.25), ln);
      collector.push(pillarGeo, stoneMat, [px, floor + (springY - floor) * 0.5, pz], {
        rotation: [0, yaw, 0],
        scale: [1.1, springY - floor, 1.1],
      });

      const [rx, rz] = toWorldXZ(side * (halfW * 0.5), ln);
      collector.pushBox([rx, springY + ribRise * 0.5, rz], [ribLen, 0.24, 0.28], stoneMat, {
        rotation: [0, yaw, -side * ribAngle],
        order: 'YXZ',
      });
    }

    if (i < bayCount && !def.openArcade) {
      const midLn = ln + bayLen * 0.5;
      for (const side of [-1, 1]) {
        const [gx, gz] = toWorldXZ(side * wallOffset, midLn);
        collector.pushBox([gx, glassBottomY + glassH * 0.5, gz], [0.14, glassH, glassW], glassMat, {
          rotation: [0, yaw, 0],
          color: glassColor,
        });
      }
    }
  }

  // Longitudinal ridge rib & dark-slate pitched vault roof planes.
  collector.pushBox([x, apexY, z], [0.3, 0.28, length], stoneMat, {
    rotation: [0, yaw, 0],
  });
  for (const side of [-1, 1]) {
    const [rx, rz] = toWorldXZ(side * (halfW * 0.54), 0);
    collector.pushBox(
      [rx, springY + ribRise * 0.5 + 0.16, rz],
      [ribLen + 0.35, 0.16, length],
      slateMat,
      {
        rotation: [0, yaw, -side * ribAngle],
        order: 'YXZ',
      },
    );
  }

  const out = {
    id: def.id ?? 'ribbed-corridor',
    instances: collector.instances,
    instanceCount: collector.instances.length,
  };
  if (def.farLod !== false) {
    const far = createGothicCollector(boxGeo);
    for (const side of [-1, 1]) {
      const [wx, wz] = toWorldXZ(side * wallOffset, 0);
      far.pushBox([wx, floor + wallH * 0.5, wz], [wallThickness, wallH, length], stoneMat, {
        rotation: [0, yaw, 0],
      });
      const [rx, rz] = toWorldXZ(side * (halfW * 0.54), 0);
      far.pushBox(
        [rx, springY + ribRise * 0.5 + 0.16, rz],
        [ribLen + 0.35, 0.16, length],
        slateMat,
        {
          rotation: [0, yaw, -side * ribAngle],
          order: 'YXZ',
        },
      );
    }
    if (pierBase !== null) {
      for (let i = 0; i <= bayCount; i++) {
        const ln = -halfL + pierThick * 0.5 + (i / bayCount) * (length - pierThick);
        const [px, pz] = toWorldXZ(0, ln);
        far.pushBox([px, pierBase + pierH * 0.5, pz], [totalSlabW, pierH, pierThick], stoneMat, {
          rotation: [0, yaw, 0],
        });
      }
    }
    out.farInstances = far.instances;
  }
  return out;
}

function buildCrenellatedParapet(def, { geometries, materials }) {
  const x = finiteOr(def.x, 0);
  const north = finiteOr(def.north, 0);
  const floor = finiteOr(def.floor, 0);
  const yaw = finiteOr(def.yaw, 0);
  const length = positiveOr(def.length, 10.0);
  const height = positiveOr(def.height, 1.45);
  const thickness = positiveOr(def.thickness, 0.56);
  const walkwayWidth = finiteOr(def.walkwayWidth, 0);

  const boxGeo = getGothicGeometry(geometries, 'unit-box');
  const stoneMat = getGothicMaterial(materials, 'weathered-stone');
  const slateMat = getGothicMaterial(materials, 'dark-slate');

  const { z, toWorldXZ } = createLocalTransform(x, north, yaw);
  const collector = createGothicCollector(boxGeo);

  const baseH = height * 0.66;
  const merlonH = height - baseH;

  // Main breastwork wall.
  collector.pushBox([x, floor + baseH * 0.5, z], [length, baseH, thickness], stoneMat, {
    rotation: [0, yaw, 0],
  });

  // Alternating merlons with dark-slate coping stones.
  const merlonCount = Math.max(2, Math.min(14, Math.floor(length / 1.35)));
  const stride = length / merlonCount;
  const merlonW = stride * 0.56;
  for (let i = 0; i < merlonCount; i++) {
    const lx = -length * 0.5 + (i + 0.5) * stride;
    const [mx, mz] = toWorldXZ(lx, 0);
    collector.pushBox(
      [mx, floor + baseH + merlonH * 0.5, mz],
      [merlonW, merlonH, thickness],
      stoneMat,
      {
        rotation: [0, yaw, 0],
      },
    );
    collector.pushBox(
      [mx, floor + height + 0.06, mz],
      [merlonW + 0.08, 0.12, thickness + 0.08],
      slateMat,
      { rotation: [0, yaw, 0] },
    );
  }

  // Optional walkable rampart walkway deck behind (-ln) the parapet.
  const hasWalkway = walkwayWidth >= GOTHIC_CLEARANCE.MIN_STAIR_WIDTH;
  const deckOffset = GOTHIC_DECK_OFFSET_Y['crenellated-parapet'];
  const walkwayThick = 0.32 + deckOffset * 2;
  const walkwayBottomY = floor + deckOffset - walkwayThick;
  if (hasWalkway) {
    const midLn = -thickness * 0.5 - walkwayWidth * 0.5;
    const [wx, wz] = toWorldXZ(0, midLn);
    collector.pushBox(
      [wx, floor + deckOffset - walkwayThick * 0.5, wz],
      [length, walkwayThick, walkwayWidth],
      stoneMat,
      {
        rotation: [0, yaw, 0],
      },
    );

    if (def.southParapet === true) {
      const halfL = length * 0.5;
      const southH = positiveOr(def.southParapetHeight, GOTHIC_CLEARANCE.PARAPET_HEIGHT);
      const southT = positiveOr(def.southParapetThickness, GOTHIC_CLEARANCE.PARAPET_THICKNESS);
      const southOpening = Math.max(0, finiteOr(def.southOpening, 0));
      const southOpeningOffset = finiteOr(def.southOpeningOffset, 0);
      const openMin =
        southOpening > 0 ? Math.max(-halfL, southOpeningOffset - southOpening * 0.5) : 0;
      const openMax =
        southOpening > 0 ? Math.min(halfL, southOpeningOffset + southOpening * 0.5) : 0;
      const segments =
        southOpening > 0 && openMax > openMin
          ? [
              [-halfL, openMin],
              [openMax, halfL],
            ]
          : [[-halfL, halfL]];
      const railLn = -thickness * 0.5 - walkwayWidth + southT * 0.5;
      for (const [a, b] of segments) {
        const segLen = b - a;
        if (segLen <= 0.1) continue;
        const [rx, rz] = toWorldXZ((a + b) * 0.5, railLn);
        collector.pushBox(
          [rx, floor + southH * 0.45, rz],
          [segLen, southH * 0.9, southT],
          stoneMat,
          {
            rotation: [0, yaw, 0],
          },
        );
        collector.pushBox(
          [rx, floor + southH, rz],
          [segLen + 0.08, 0.14, southT + 0.08],
          slateMat,
          {
            rotation: [0, yaw, 0],
          },
        );
      }
    }
  }

  // Optional grounded stone curtain wall and dark-slate abyss footing beneath the walkway/parapet.
  const pierBase =
    typeof def.pierBase === 'number' &&
    Number.isFinite(def.pierBase) &&
    def.pierBase < walkwayBottomY
      ? def.pierBase
      : null;
  const curtainTopY = hasWalkway ? walkwayBottomY : floor;
  const curtainH = pierBase !== null ? curtainTopY - pierBase : 0;
  const curtainDepth = hasWalkway ? walkwayWidth + thickness : thickness;
  const curtainMidLn = hasWalkway ? -walkwayWidth * 0.5 : 0;
  if (pierBase !== null) {
    const footH = Math.min(2.0, curtainH * 0.5);
    const [cx, cz] = toWorldXZ(0, curtainMidLn);
    collector.pushBox(
      [cx, pierBase + curtainH * 0.5, cz],
      [length, curtainH, curtainDepth],
      stoneMat,
      {
        rotation: [0, yaw, 0],
      },
    );
    collector.pushBox(
      [cx, pierBase + footH * 0.5, cz],
      [length + 0.6, footH, curtainDepth + 0.6],
      slateMat,
      {
        rotation: [0, yaw, 0],
      },
    );
  }

  const out = {
    id: def.id ?? 'crenellated-parapet',
    instances: collector.instances,
    instanceCount: collector.instances.length,
  };
  if (def.farLod !== false) {
    const far = createGothicCollector(boxGeo);
    far.pushBox([x, floor + height * 0.5, z], [length, height, thickness], stoneMat, {
      rotation: [0, yaw, 0],
    });
    if (pierBase !== null) {
      const [cx, cz] = toWorldXZ(0, curtainMidLn);
      far.pushBox([cx, pierBase + curtainH * 0.5, cz], [length, curtainH, curtainDepth], stoneMat, {
        rotation: [0, yaw, 0],
      });
    }
    out.farInstances = far.instances;
  }
  return out;
}

function buildStainedGlassWindow(def, { geometries, materials }) {
  const x = finiteOr(def.x, 0);
  const north = finiteOr(def.north, 0);
  const floor = finiteOr(def.floor, 0);
  const yaw = finiteOr(def.yaw, 0);
  const width = positiveOr(def.width, 2.4);
  const height = positiveOr(def.height, 4.2);
  const thickness = positiveOr(def.thickness, 0.44);
  const primaryColor = parseHexColor(def.glassColor, DEFAULT_GLASS_PRIMARY);
  const secondaryColor = parseHexColor(def.secondaryColor, DEFAULT_GLASS_SECONDARY);

  const boxGeo = getGothicGeometry(geometries, 'unit-box');
  const ringGeo = getGothicGeometry(geometries, 'rose-ring');
  const discGeo = getGothicGeometry(geometries, 'clock-disc');

  const stoneMat = getGothicMaterial(materials, 'weathered-stone');
  const ironMat = getGothicMaterial(materials, 'wrought-iron');
  const glassMat = getGothicMaterial(materials, 'stained-glass');

  const { z, toWorldXZ } = createLocalTransform(x, north, yaw);
  const collector = createGothicCollector(boxGeo);

  const sillH = 0.42;
  const lintelH = 0.28;
  const jambW = 0.28;
  const innerW = Math.max(0.8, width - jambW * 2);
  const clearH = Math.max(1.0, height - sillH - lintelH);
  const roseDiameter = Math.min(innerW * 0.92, clearH * 0.38);
  const roseOuterR = roseDiameter * 0.5;
  const lancetH = clearH - roseDiameter;
  const roseScale = roseOuterR / (0.555 * 1.85);
  const roseY = floor + sillH + lancetH + roseOuterR;

  // Stone sill & flanking jambs.
  collector.pushBox(
    [x, floor + sillH * 0.5, z],
    [width + 0.18, sillH, thickness + 0.12],
    stoneMat,
    {
      rotation: [0, yaw, 0],
    },
  );
  for (const side of [-1, 1]) {
    const [jx, jz] = toWorldXZ(side * (width * 0.5 - jambW * 0.5), 0);
    collector.pushBox(
      [jx, floor + sillH + clearH * 0.5, jz],
      [jambW, clearH, thickness],
      stoneMat,
      {
        rotation: [0, yaw, 0],
      },
    );
  }

  // Glowing twin lancet panes separated by a wrought-iron mullion and upper transom bar.
  const paneW = innerW * 0.46;
  const paneY = floor + sillH + lancetH * 0.5;
  for (const side of [-1, 1]) {
    const [px, pz] = toWorldXZ(side * (innerW * 0.25), 0);
    collector.pushBox([px, paneY, pz], [paneW, lancetH, thickness * 0.35], glassMat, {
      rotation: [0, yaw, 0],
      color: side < 0 ? primaryColor : secondaryColor,
    });
  }
  collector.pushBox([x, paneY, z], [0.08, lancetH, thickness * 0.55], ironMat, {
    rotation: [0, yaw, 0],
  });
  collector.pushBox(
    [x, floor + sillH + lancetH * 0.5, z],
    [innerW, 0.08, thickness * 0.55],
    ironMat,
    {
      rotation: [0, yaw, 0],
    },
  );
  collector.pushBox([x, floor + sillH + lancetH, z], [innerW, 0.08, thickness * 0.55], ironMat, {
    rotation: [0, yaw, 0],
  });

  // Upper rose window medallion + iron tracery ring contained between lancets and crown lintel.
  collector.push(discGeo, glassMat, [x, roseY, z], {
    rotation: [Math.PI / 2, yaw, 0],
    order: 'YXZ',
    scale: [roseScale * 1.8, 1.4, roseScale * 1.8],
    color: secondaryColor,
  });
  collector.push(ringGeo, ironMat, [x, roseY, z], {
    rotation: [0, yaw, 0],
    scale: [roseScale * 1.85, roseScale * 1.85, 1.2],
  });

  // Stone crown lintel framing the top of the window.
  collector.pushBox(
    [x, floor + height - lintelH * 0.5, z],
    [width + 0.16, lintelH, thickness + 0.1],
    stoneMat,
    {
      rotation: [0, yaw, 0],
    },
  );

  const out = {
    id: def.id ?? 'stained-glass-window',
    instances: collector.instances,
    instanceCount: collector.instances.length,
  };
  if (def.farLod !== false) {
    const far = createGothicCollector(boxGeo);
    far.pushBox([x, floor + height * 0.5, z], [width, height, thickness * 0.4], glassMat, {
      rotation: [0, yaw, 0],
      color: primaryColor,
    });
    out.farInstances = far.instances;
  }
  return out;
}

function buildClockAstronomyTower(def, { geometries, materials }) {
  const x = finiteOr(def.x, 0);
  const north = finiteOr(def.north, 0);
  const floor = finiteOr(def.floor, 0);
  const yaw = finiteOr(def.yaw, 0);
  const width = Math.max(4.4, positiveOr(def.width, 6.4));
  const shaftHeight = positiveOr(def.shaftHeight, 12.0);
  const parapetH = positiveOr(def.parapetHeight, GOTHIC_CLEARANCE.PARAPET_HEIGHT);
  const wallT = positiveOr(def.wallThickness, 0.52);
  const clockGlow = parseHexColor(def.clockColor, DEFAULT_CLOCK_GLOW);
  const glassColor = parseHexColor(def.glassColor, DEFAULT_GLASS_SECONDARY);
  const deckFloor = floor + shaftHeight;

  const boxGeo = getGothicGeometry(geometries, 'unit-box');
  const discGeo = getGothicGeometry(geometries, 'clock-disc');
  const ringGeo = getGothicGeometry(geometries, 'rose-ring');
  const spireGeo = getGothicGeometry(geometries, 'conical-spire');
  const finialGeo = getGothicGeometry(geometries, 'spire-finial');

  const stoneMat = getGothicMaterial(materials, 'weathered-stone');
  const slateMat = getGothicMaterial(materials, 'dark-slate');
  const ironMat = getGothicMaterial(materials, 'wrought-iron');
  const glassMat = getGothicMaterial(materials, 'stained-glass');

  const { z, toWorldXZ } = createLocalTransform(x, north, yaw);
  const collector = createGothicCollector(boxGeo);
  const halfW = width * 0.5;
  const foundationBase =
    typeof def.foundationBase === 'number' &&
    Number.isFinite(def.foundationBase) &&
    def.foundationBase < floor
      ? def.foundationBase
      : floor;
  const totalShaftH = deckFloor - foundationBase;
  const spireHeight = positiveOr(def.spireHeight, 9.5);

  // Main square tower shaft (grounded to foundationBase when spanning the abyss) + 4 corner Gothic buttress pilasters.
  collector.pushBox(
    [x, foundationBase + totalShaftH * 0.5, z],
    [width, totalShaftH, width],
    stoneMat,
    {
      rotation: [0, yaw, 0],
    },
  );
  if (foundationBase < floor) {
    collector.pushBox([x, foundationBase + 1.1, z], [width + 1.6, 2.2, width + 1.6], slateMat, {
      rotation: [0, yaw, 0],
    });
  }
  for (const sx of [-1, 1]) {
    for (const sn of [-1, 1]) {
      const [bx, bz] = toWorldXZ(sx * halfW, sn * halfW);
      collector.pushBox(
        [bx, foundationBase + totalShaftH * 0.5, bz],
        [0.76, totalShaftH + 0.2, 0.76],
        stoneMat,
        {
          rotation: [0, yaw, 0],
        },
      );
    }
  }

  // Luminous clock faces on all 4 cardinal sides with wrought-iron bezels and clock hands.
  const clockY = floor + shaftHeight * 0.74;
  const clockScale = Math.min(2.6, width * 0.44);
  for (let i = 0; i < 4; i++) {
    const faceYaw = yaw + (i * Math.PI) / 2;
    const fx = x + Math.sin(faceYaw) * (halfW + 0.06);
    const fz = z + Math.cos(faceYaw) * (halfW + 0.06);
    collector.push(discGeo, glassMat, [fx, clockY, fz], {
      rotation: [Math.PI / 2, faceYaw, 0],
      order: 'YXZ',
      scale: [clockScale, 1, clockScale],
      color: clockGlow,
    });
    collector.push(ringGeo, ironMat, [fx, clockY, fz], {
      rotation: [0, faceYaw, 0],
      scale: [clockScale, clockScale, 1.4],
    });
    // Hour & minute clock hands.
    collector.pushBox(
      [fx, clockY + clockScale * 0.14, fz],
      [0.09, clockScale * 0.34, 0.16],
      ironMat,
      {
        rotation: [0, faceYaw, 0],
      },
    );
    collector.pushBox(
      [fx, clockY + clockScale * 0.06, fz],
      [clockScale * 0.28, 0.08, 0.16],
      ironMat,
      { rotation: [0, faceYaw, 0.45], order: 'YXZ' },
    );
  }

  // Perimeter parapet railings around the elevated observatory deck (trimmed at corners).
  const entrySide = def.entrySide ?? 'south';
  const entryWidth = positiveOr(def.entryWidth, 0);
  const railOffset = halfW - wallT * 0.5;
  const hasNorthParapet = entrySide !== 'north' || entryWidth > 0;
  const hasSouthParapet = entrySide !== 'south' || entryWidth > 0;
  const ewMinN = hasSouthParapet ? -halfW + wallT : -halfW;
  const ewMaxN = hasNorthParapet ? halfW - wallT : halfW;
  const ewMidN = (ewMinN + ewMaxN) * 0.5;
  const ewLen = Math.max(0.1, ewMaxN - ewMinN);
  const ewCapMinN = hasSouthParapet ? -halfW + wallT + 0.04 : -halfW - 0.04;
  const ewCapMaxN = hasNorthParapet ? halfW - wallT - 0.04 : halfW + 0.04;
  const ewCapMidN = (ewCapMinN + ewCapMaxN) * 0.5;
  const ewCapLen = Math.max(0.1, ewCapMaxN - ewCapMinN);
  const sides = [
    ['north', 0, railOffset, width, wallT, 0, railOffset, width + 0.08, wallT + 0.08],
    ['south', 0, -railOffset, width, wallT, 0, -railOffset, width + 0.08, wallT + 0.08],
    ['east', railOffset, ewMidN, wallT, ewLen, railOffset, ewCapMidN, wallT + 0.08, ewCapLen],
    ['west', -railOffset, ewMidN, wallT, ewLen, -railOffset, ewCapMidN, wallT + 0.08, ewCapLen],
  ];
  for (const [sideName, lx, ln, sw, sd, capLx, capLn, capSw, capSd] of sides) {
    if (sideName === entrySide) continue;
    const [rx, rz] = toWorldXZ(lx, ln);
    collector.pushBox([rx, deckFloor + parapetH * 0.5, rz], [sw, parapetH, sd], stoneMat, {
      rotation: [0, yaw, 0],
    });
    const [cx, cz] = toWorldXZ(capLx, capLn);
    collector.pushBox([cx, deckFloor + parapetH + 0.06, cz], [capSw, 0.12, capSd], slateMat, {
      rotation: [0, yaw, 0],
    });
  }
  if (entryWidth > 0) {
    if (entrySide === 'north' || entrySide === 'south') {
      pushVisualSplitParapet(
        collector,
        toWorldXZ,
        yaw,
        'x',
        entrySide === 'north' ? railOffset : -railOffset,
        halfW,
        entryWidth,
        wallT,
        deckFloor,
        parapetH,
        stoneMat,
        slateMat,
      );
    } else if (entrySide === 'east' || entrySide === 'west') {
      pushVisualSplitParapet(
        collector,
        toWorldXZ,
        yaw,
        'n',
        entrySide === 'east' ? railOffset : -railOffset,
        halfW - wallT,
        entryWidth,
        wallT,
        deckFloor,
        parapetH,
        stoneMat,
        slateMat,
      );
    }
  }

  // Open astronomy observatory canopy: 4 corner iron columns, ring beam, diagonal truss,
  // axial spindle-mounted armillary rings, and dark-slate spire seated directly on the ring beam.
  const domeBaseY = deckFloor + 3.4;
  const colOffset = halfW - 0.45;
  const beamH = 0.24;
  const beamY = domeBaseY + beamH * 0.5;
  const spireBaseY = domeBaseY + beamH;
  for (const sx of [-1, 1]) {
    for (const sn of [-1, 1]) {
      const [px, pz] = toWorldXZ(sx * colOffset, sn * colOffset);
      collector.pushBox([px, deckFloor + 1.7, pz], [0.24, 3.4, 0.24], ironMat, {
        rotation: [0, yaw, 0],
      });
    }
  }
  const ringSpan = colOffset * 2 + 0.24;
  const innerRingSpan = Math.max(0.24, colOffset * 2 - 0.24);
  for (const sn of [-1, 1]) {
    const [bx, bz] = toWorldXZ(0, sn * colOffset);
    collector.pushBox([bx, beamY, bz], [ringSpan, beamH, 0.24], ironMat, {
      rotation: [0, yaw, 0],
    });
  }
  for (const sx of [-1, 1]) {
    const [bx, bz] = toWorldXZ(sx * colOffset, 0);
    collector.pushBox([bx, beamY, bz], [0.24, beamH, innerRingSpan], ironMat, {
      rotation: [0, yaw, 0],
    });
  }
  const diagLen = colOffset * 2 * Math.SQRT2;
  for (const diagAngle of [Math.PI / 4, -Math.PI / 4]) {
    collector.pushBox([x, beamY, z], [diagLen, beamH * 0.85, 0.18], ironMat, {
      rotation: [0, yaw + diagAngle, 0],
    });
  }

  const armillaryR = Math.min(colOffset * 0.45, 0.62);
  const armillaryScale = armillaryR / 0.5;
  const armillaryY = domeBaseY - armillaryR;
  const spindleBottomY = armillaryY - armillaryR;
  const spindleTopY = spireBaseY + 0.12;
  const spindleH = spindleTopY - spindleBottomY;
  collector.pushBox([x, spindleBottomY + spindleH * 0.5, z], [0.14, spindleH, 0.14], ironMat, {
    rotation: [0, yaw, 0],
  });
  collector.push(ringGeo, ironMat, [x, armillaryY, z], {
    rotation: [0, yaw + Math.PI / 4, 0],
    order: 'YXZ',
    scale: [armillaryScale, armillaryScale, 1.3],
  });
  collector.push(ringGeo, ironMat, [x, armillaryY, z], {
    rotation: [0, yaw - Math.PI / 4, 0],
    order: 'YXZ',
    scale: [armillaryScale * 0.86, armillaryScale * 0.86, 1.3],
  });
  collector.push(discGeo, glassMat, [x, armillaryY, z], {
    rotation: [0, yaw, 0],
    scale: [0.7, 3.5, 0.7],
    color: glassColor,
  });
  collector.push(spireGeo, slateMat, [x, spireBaseY + spireHeight * 0.5, z], {
    rotation: [0, yaw + Math.PI / 4, 0],
    scale: [halfW * 0.85, spireHeight, halfW * 0.85],
  });
  collector.push(finialGeo, ironMat, [x, spireBaseY + spireHeight + 0.4, z], {
    rotation: [0, yaw, 0],
    scale: [1.3, 1.8, 1.3],
  });

  const out = {
    id: def.id ?? 'clock-astronomy-tower',
    instances: collector.instances,
    instanceCount: collector.instances.length,
  };
  if (def.farLod !== false) {
    const far = createGothicCollector(boxGeo);
    far.pushBox([x, foundationBase + totalShaftH * 0.5, z], [width, totalShaftH, width], stoneMat, {
      rotation: [0, yaw, 0],
    });
    far.push(spireGeo, slateMat, [x, spireBaseY + spireHeight * 0.5, z], {
      rotation: [0, yaw + Math.PI / 4, 0],
      scale: [halfW * 0.85, spireHeight, halfW * 0.85],
    });
    // South & north luminous clock faces for crisp distant skyline readability.
    for (const dir of [0, Math.PI]) {
      const faceYaw = yaw + dir;
      const fx = x + Math.sin(faceYaw) * (halfW + 0.08);
      const fz = z + Math.cos(faceYaw) * (halfW + 0.08);
      far.push(discGeo, glassMat, [fx, clockY, fz], {
        rotation: [Math.PI / 2, faceYaw, 0],
        order: 'YXZ',
        scale: [clockScale, 1, clockScale],
        color: clockGlow,
      });
    }
    out.farInstances = far.instances;
  }
  return out;
}

function buildGothicStaircase(def, { geometries, materials }) {
  const x = finiteOr(def.x, 0);
  const north = finiteOr(def.north, 0);
  const floor = finiteOr(def.floor, 0);
  const yaw = finiteOr(def.yaw, 0);
  const width = Math.max(GOTHIC_CLEARANCE.MIN_STAIR_WIDTH, positiveOr(def.width, 2.6));
  const run = positiveOr(def.run, 7.2);
  const rise = finiteOr(def.rise, 3.6);
  const topFloor = floor + rise;
  const landingDepth = Math.max(0, finiteOr(def.landingDepth, 1.6));
  const railThickness = positiveOr(def.railThickness, 0.28);
  const railHeight = positiveOr(def.railHeight, GOTHIC_CLEARANCE.PARAPET_HEIGHT);
  const lanternColor = parseHexColor(def.glassColor, DEFAULT_CLOCK_GLOW);

  const boxGeo = getGothicGeometry(geometries, 'unit-box');
  const orbGeo = getGothicGeometry(geometries, 'lantern-orb');
  const stoneMat = getGothicMaterial(materials, 'weathered-stone');
  const slateMat = getGothicMaterial(materials, 'dark-slate');
  const ironMat = getGothicMaterial(materials, 'wrought-iron');
  const glassMat = getGothicMaterial(materials, 'stained-glass');

  const { toWorldXZ } = createLocalTransform(x, north, yaw);
  const collector = createGothicCollector(boxGeo);

  const halfW = width * 0.5;
  const halfRun = run * 0.5;
  const steps = Math.max(6, Math.min(24, Math.round(run / 0.42)));
  const treadRun = run / steps;
  const treadThick = Math.max(0.14, Math.abs(rise) / steps + 0.08);

  // Stepped weathered-stone treads rising from ln = -halfRun to ln = +halfRun.
  for (let i = 0; i < steps; i++) {
    const t = (i + 0.5) / steps;
    const ln = -halfRun + t * run;
    const sy = floor + t * rise - treadThick * 0.5;
    const [tx, tz] = toWorldXZ(0, ln);
    collector.pushBox([tx, sy, tz], [width, treadThick, treadRun + 0.05], stoneMat, {
      rotation: [0, yaw, 0],
    });
  }

  // Optional bottom and top landing slabs + vertical support piers under the elevated top landing.
  const deckOffset = GOTHIC_DECK_OFFSET_Y['gothic-staircase'];
  if (landingDepth > 0) {
    const [bx, bz] = toWorldXZ(0, -halfRun - landingDepth * 0.5);
    collector.pushBox(
      [bx, floor + deckOffset - 0.16, bz],
      [width + railThickness * 2, 0.32, landingDepth],
      stoneMat,
      {
        rotation: [0, yaw, 0],
      },
    );
    const [tx, tz] = toWorldXZ(0, halfRun + landingDepth * 0.5);
    collector.pushBox(
      [tx, topFloor + deckOffset - 0.16, tz],
      [width + railThickness * 2, 0.32, landingDepth],
      stoneMat,
      {
        rotation: [0, yaw, 0],
      },
    );
    const hasPierBase = typeof def.pierBase === 'number' && Number.isFinite(def.pierBase);
    const topPierBase = hasPierBase && def.pierBase < floor ? def.pierBase : floor;
    const isTopGrounded = topPierBase < floor;
    const pierH = topFloor + deckOffset - 0.32 - topPierBase;
    const basePierW = Math.min(0.44, railThickness + 0.16);
    const basePierD = Math.min(0.44, Math.max(0.24, landingDepth * 0.45));
    const groundedPierW = Math.max(basePierW, 0.68);
    const groundedPierD = Math.min(landingDepth, Math.max(basePierD, 0.68));
    if (pierH > 0.05) {
      const pierW = isTopGrounded ? groundedPierW : basePierW;
      const pierD = isTopGrounded ? groundedPierD : basePierD;
      const pierLn = halfRun + landingDepth - pierD * 0.5;
      const footH = isTopGrounded ? Math.min(1.8, pierH * 0.5) : 0;
      for (const side of [-1, 1]) {
        const [px, pz] = toWorldXZ(side * (halfW + railThickness * 0.5), pierLn);
        collector.pushBox([px, topPierBase + pierH * 0.5, pz], [pierW, pierH, pierD], stoneMat, {
          rotation: [0, yaw, 0],
        });
        if (isTopGrounded) {
          collector.pushBox(
            [px, topPierBase + footH * 0.5, pz],
            [pierW + 0.36, footH, pierD + 0.36],
            slateMat,
            {
              rotation: [0, yaw, 0],
            },
          );
        }
      }
    }

    const hasBottomPierBase =
      typeof def.bottomPierBase === 'number' && Number.isFinite(def.bottomPierBase);
    const bottomPierBase = hasBottomPierBase
      ? def.bottomPierBase
      : def.groundBottomLanding === true && hasPierBase
        ? def.pierBase
        : null;
    if (bottomPierBase !== null && bottomPierBase < floor + deckOffset - 0.32) {
      const bottomPierH = floor + deckOffset - 0.32 - bottomPierBase;
      const bottomFootH = Math.min(1.8, bottomPierH * 0.5);
      const bottomPierLn = -halfRun - landingDepth + groundedPierD * 0.5;
      for (const side of [-1, 1]) {
        const [px, pz] = toWorldXZ(side * (halfW + railThickness * 0.5), bottomPierLn);
        collector.pushBox(
          [px, bottomPierBase + bottomPierH * 0.5, pz],
          [groundedPierW, bottomPierH, groundedPierD],
          stoneMat,
          {
            rotation: [0, yaw, 0],
          },
        );
        collector.pushBox(
          [px, bottomPierBase + bottomFootH * 0.5, pz],
          [groundedPierW + 0.36, bottomFootH, groundedPierD + 0.36],
          slateMat,
          {
            rotation: [0, yaw, 0],
          },
        );
      }
    }
  }

  // Twin sloped stone stringer beams under treads, balustrades, wrought-iron stanchions, handrails,
  // top-landing side railings, and newel lanterns.
  const slopeLen = Math.hypot(run, rise);
  const pitch = Math.atan2(rise, run);
  const midY = (floor + topFloor) * 0.5;
  const railOffset = halfW + railThickness * 0.5;
  const stanchionCount = Math.max(3, Math.min(10, Math.round(run / 1.1)));
  const landingStanchions =
    landingDepth > 0 ? Math.max(1, Math.min(4, Math.round(landingDepth / 0.8))) : 0;

  for (const side of [-1, 1]) {
    // Sloped stone stringer beam inset 0.02 m inward from tread ends along each outer edge.
    const [strX, strZ] = toWorldXZ(side * (halfW - 0.16), 0);
    collector.pushBox(
      [strX, midY - treadThick * 0.5 - 0.14, strZ],
      [0.28, 0.34, slopeLen],
      stoneMat,
      {
        rotation: [pitch, yaw, 0],
        order: 'YXZ',
      },
    );

    const [sx, sz] = toWorldXZ(side * railOffset, 0);
    collector.pushBox(
      [sx, midY + railHeight * 0.35, sz],
      [railThickness, railHeight * 0.7, slopeLen],
      stoneMat,
      {
        rotation: [pitch, yaw, 0],
        order: 'YXZ',
      },
    );
    collector.pushBox([sx, midY + railHeight, sz], [railThickness * 0.65, 0.1, slopeLen], ironMat, {
      rotation: [pitch, yaw, 0],
      order: 'YXZ',
    });

    // Wrought-iron stanchions connecting sloped stone balustrade to iron handrail.
    for (let i = 0; i < stanchionCount; i++) {
      const t = (i + 0.5) / stanchionCount;
      const ln = -halfRun + t * run;
      const stairY = floor + t * rise;
      const [stx, stz] = toWorldXZ(side * railOffset, ln);
      collector.pushBox(
        [stx, stairY + railHeight * 0.75, stz],
        [0.07, railHeight * 0.5, 0.07],
        ironMat,
        {
          rotation: [0, yaw, 0],
        },
      );
    }

    // Extended side railings along the elevated top landing depth.
    if (landingDepth > 0) {
      const landingMidLn = halfRun + landingDepth * 0.5;
      const [lx, lz] = toWorldXZ(side * railOffset, landingMidLn);
      collector.pushBox(
        [lx, topFloor + railHeight * 0.35, lz],
        [railThickness, railHeight * 0.7, landingDepth],
        stoneMat,
        {
          rotation: [0, yaw, 0],
        },
      );
      collector.pushBox(
        [lx, topFloor + railHeight, lz],
        [railThickness * 0.65, 0.1, landingDepth],
        ironMat,
        {
          rotation: [0, yaw, 0],
        },
      );
      for (let i = 0; i < landingStanchions; i++) {
        const t = (i + 0.5) / landingStanchions;
        const ln = halfRun + t * landingDepth;
        const [stx, stz] = toWorldXZ(side * railOffset, ln);
        collector.pushBox(
          [stx, topFloor + railHeight * 0.75, stz],
          [0.07, railHeight * 0.5, 0.07],
          ironMat,
          {
            rotation: [0, yaw, 0],
          },
        );
      }
      const endPostH = railHeight + 0.1;
      const [ex, ez] = toWorldXZ(side * railOffset, halfRun + landingDepth - railThickness * 0.5);
      collector.pushBox(
        [ex, topFloor + endPostH * 0.5, ez],
        [railThickness + 0.06, endPostH, railThickness + 0.06],
        slateMat,
        {
          rotation: [0, yaw, 0],
        },
      );
    }

    // Bottom and top newel posts with glowing stained-glass lantern finials.
    for (const [endLn, endY] of [
      [-halfRun, floor],
      [halfRun, topFloor],
    ]) {
      const [nx, nz] = toWorldXZ(side * railOffset, endLn);
      collector.pushBox(
        [nx, endY + railHeight * 0.55, nz],
        [railThickness + 0.1, railHeight + 0.15, railThickness + 0.1],
        slateMat,
        {
          rotation: [0, yaw, 0],
        },
      );
      collector.push(orbGeo, glassMat, [nx, endY + railHeight + 0.32, nz], {
        scale: [1, 1.25, 1],
        color: lanternColor,
      });
    }
  }

  return {
    id: def.id ?? 'gothic-staircase',
    instances: collector.instances,
    instanceCount: collector.instances.length,
  };
}

function buildGothicBalcony(def, { geometries, materials }) {
  const x = finiteOr(def.x, 0);
  const north = finiteOr(def.north, 0);
  const floor = finiteOr(def.floor, 0);
  const yaw = finiteOr(def.yaw, 0);
  const width = Math.max(GOTHIC_CLEARANCE.MIN_BALCONY_WIDTH, positiveOr(def.width, 5.2));
  const depth = Math.max(GOTHIC_CLEARANCE.MIN_BALCONY_DEPTH, positiveOr(def.depth, 2.8));
  const railThickness = positiveOr(def.railThickness, 0.28);
  const railHeight = positiveOr(def.railHeight, GOTHIC_CLEARANCE.PARAPET_HEIGHT);

  const boxGeo = getGothicGeometry(geometries, 'unit-box');
  const finialGeo = getGothicGeometry(geometries, 'spire-finial');
  const stoneMat = getGothicMaterial(materials, 'weathered-stone');
  const slateMat = getGothicMaterial(materials, 'dark-slate');
  const ironMat = getGothicMaterial(materials, 'wrought-iron');

  const { z, toWorldXZ } = createLocalTransform(x, north, yaw);
  const collector = createGothicCollector(boxGeo);

  const halfW = width * 0.5;
  const halfD = depth * 0.5;

  // Cantilevered stone deck slab + dark-slate trim + underside corbel brackets.
  const deckOffset = GOTHIC_DECK_OFFSET_Y['gothic-balcony'];
  const slabThick = 0.36 + deckOffset;
  collector.pushBox(
    [x, floor + deckOffset - slabThick * 0.5, z],
    [width + railThickness * 2, slabThick, depth + railThickness],
    stoneMat,
    { rotation: [0, yaw, 0] },
  );
  collector.pushBox(
    [x, floor - 0.4, z],
    [width + railThickness * 1.6, 0.08, depth + railThickness * 0.8],
    slateMat,
    { rotation: [0, yaw, 0] },
  );

  const pierBase =
    typeof def.pierBase === 'number' && Number.isFinite(def.pierBase) && def.pierBase < floor - 0.44
      ? def.pierBase
      : null;

  const corbelCount = Math.max(2, Math.min(6, Math.round(width / 1.6)));
  const corbelLen = pierBase !== null ? depth * 0.86 : depth * 0.72;
  const corbelLn = pierBase !== null ? -0.07 * depth : 0;
  for (let i = 0; i < corbelCount; i++) {
    const t = corbelCount === 1 ? 0.5 : i / (corbelCount - 1);
    const lx = -halfW + 0.35 + t * (width - 0.7);
    const [cx, cz] = toWorldXZ(lx, corbelLn);
    collector.pushBox([cx, floor - 0.68, cz], [0.28, 0.52, corbelLen], stoneMat, {
      rotation: [0, yaw, 0],
    });
  }

  // Optional grounded rear stone support bracket and dark-slate abyss footing.
  if (pierBase !== null) {
    const pierTopY = floor - 0.44;
    const pierH = pierTopY - pierBase;
    const pierW = width * 0.82;
    const pierD = Math.min(1.0, depth * 0.38);
    const footH = Math.min(1.8, pierH * 0.5);
    const [px, pz] = toWorldXZ(0, -halfD + pierD * 0.5);
    collector.pushBox([px, pierBase + pierH * 0.5, pz], [pierW, pierH, pierD], stoneMat, {
      rotation: [0, yaw, 0],
    });
    collector.pushBox(
      [px, pierBase + footH * 0.5, pz],
      [pierW + 0.5, footH, pierD + 0.5],
      slateMat,
      {
        rotation: [0, yaw, 0],
      },
    );
  }

  // Front (+ln) stone plinth + wrought-iron top rail and Gothic balusters.
  const frontLn = halfD + railThickness * 0.5;
  const [fx, fz] = toWorldXZ(0, frontLn);
  collector.pushBox(
    [fx, floor + 0.24, fz],
    [width + railThickness * 2, 0.48, railThickness],
    stoneMat,
    {
      rotation: [0, yaw, 0],
    },
  );
  collector.pushBox(
    [fx, floor + railHeight, fz],
    [width + railThickness * 2, 0.09, railThickness * 0.75],
    ironMat,
    { rotation: [0, yaw, 0] },
  );

  const balusterBottom = Math.min(floor + 0.44, floor + railHeight * 0.4);
  const balusterTop = floor + railHeight;
  const balusterH = Math.max(0.1, balusterTop - balusterBottom);
  const balusterY = (balusterBottom + balusterTop) * 0.5;
  const balusterCount = Math.max(3, Math.min(10, Math.round(width / 0.75)));
  for (let i = 0; i < balusterCount; i++) {
    const t = (i + 0.5) / balusterCount;
    const lx = -halfW + t * width;
    const [bx, bz] = toWorldXZ(lx, frontLn);
    collector.pushBox([bx, balusterY, bz], [0.07, balusterH, 0.07], ironMat, {
      rotation: [0, yaw, 0],
    });
  }

  // Side (-lx, +lx) stone plinths, wrought-iron balusters, iron top rails, rear corner posts, and front corner finials.
  const sideBalusterCount = Math.max(2, Math.min(8, Math.round(depth / 0.75)));
  for (const side of [-1, 1]) {
    const sideLx = side * (halfW + railThickness * 0.5);
    const [sx, sz] = toWorldXZ(sideLx, 0);
    collector.pushBox([sx, floor + 0.24, sz], [railThickness, 0.48, depth], stoneMat, {
      rotation: [0, yaw, 0],
    });
    collector.pushBox([sx, floor + railHeight, sz], [railThickness * 0.75, 0.09, depth], ironMat, {
      rotation: [0, yaw, 0],
    });
    for (let i = 0; i < sideBalusterCount; i++) {
      const t = (i + 0.5) / sideBalusterCount;
      const ln = -halfD + t * depth;
      const [sbx, sbz] = toWorldXZ(sideLx, ln);
      collector.pushBox([sbx, balusterY, sbz], [0.07, balusterH, 0.07], ironMat, {
        rotation: [0, yaw, 0],
      });
    }

    // Rear corner stone post anchoring the back edge of each side railing.
    const postH = railHeight + 0.1;
    const [rpx, rpz] = toWorldXZ(sideLx, -halfD);
    collector.pushBox(
      [rpx, floor + postH * 0.5, rpz],
      [railThickness + 0.08, postH, railThickness + 0.08],
      stoneMat,
      {
        rotation: [0, yaw, 0],
      },
    );

    const [px, pz] = toWorldXZ(sideLx, frontLn);
    collector.pushBox(
      [px, floor + postH * 0.5, pz],
      [railThickness + 0.08, postH, railThickness + 0.08],
      stoneMat,
      {
        rotation: [0, yaw, 0],
      },
    );
    collector.push(finialGeo, ironMat, [px, floor + railHeight + 0.35, pz], {
      rotation: [0, yaw, 0],
      scale: [0.85, 0.85, 0.85],
    });
  }

  return {
    id: def.id ?? 'gothic-balcony',
    instances: collector.instances,
    instanceCount: collector.instances.length,
  };
}

function buildArchedViaduct(def, { geometries, materials }) {
  const x = finiteOr(def.x, 0);
  const north = finiteOr(def.north, 0);
  const floor = finiteOr(def.floor, 0);
  const yaw = finiteOr(def.yaw, 0);
  const width = Math.max(GOTHIC_CLEARANCE.MIN_CORRIDOR_WIDTH, positiveOr(def.width, 6.8));
  const length = positiveOr(def.length, 56.0);
  const railThickness = positiveOr(def.railThickness, 0.48);
  const parapetH = positiveOr(def.parapetHeight, GOTHIC_CLEARANCE.PARAPET_HEIGHT);
  const pierBase = finiteOr(def.pierBase, -20.25);
  const archBays = Math.max(2, Math.min(8, Math.round(positiveOr(def.archBays, 4))));
  const lanternColor = parseHexColor(def.glassColor, DEFAULT_CLOCK_GLOW);

  const boxGeo = getGothicGeometry(geometries, 'unit-box');
  const orbGeo = getGothicGeometry(geometries, 'lantern-orb');
  const finialGeo = getGothicGeometry(geometries, 'spire-finial');
  const stoneMat = getGothicMaterial(materials, 'weathered-stone');
  const slateMat = getGothicMaterial(materials, 'dark-slate');
  const ironMat = getGothicMaterial(materials, 'wrought-iron');
  const glassMat = getGothicMaterial(materials, 'stained-glass');

  const { z, toWorldXZ } = createLocalTransform(x, north, yaw);
  const collector = createGothicCollector(boxGeo);

  const halfW = width * 0.5;
  const halfL = length * 0.5;
  const totalDeckW = width + railThickness * 2;

  // Flush stone viaduct deck slab + dark-slate side cornices.
  const deckOffset = GOTHIC_DECK_OFFSET_Y['arched-viaduct'];
  const deckBottomY = floor + deckOffset - 0.56;
  const pierTopY = floor - 0.68;
  const corniceH = Math.max(0.08, deckBottomY - pierTopY);
  collector.pushBox([x, floor + deckOffset - 0.28, z], [totalDeckW, 0.56, length], stoneMat, {
    rotation: [0, yaw, 0],
  });
  collector.pushBox(
    [x, pierTopY + corniceH * 0.5, z],
    [totalDeckW + 0.36, corniceH, length],
    slateMat,
    {
      rotation: [0, yaw, 0],
    },
  );

  // Flanking crenellated parapets + wrought-iron top rails + glowing guide lanterns.
  const railOffset = halfW + railThickness * 0.5;
  for (const side of [-1, 1]) {
    const [rx, rz] = toWorldXZ(side * railOffset, 0);
    collector.pushBox(
      [rx, floor + parapetH * 0.45, rz],
      [railThickness, parapetH * 0.9, length],
      stoneMat,
      {
        rotation: [0, yaw, 0],
      },
    );
    collector.pushBox([rx, floor + parapetH, rz], [railThickness + 0.12, 0.14, length], slateMat, {
      rotation: [0, yaw, 0],
    });
  }

  // Grounded stone piers extending cleanly to pierBase (abyss plane z = -20.25) + pointed stone arches.
  const pierCount = archBays + 1;
  const bayLen = length / archBays;
  const pierH = Math.max(2.0, pierTopY - pierBase);
  const pierColH = Math.max(0.5, pierTopY - 0.7 - pierBase);
  const pierThick = 1.9;
  const pierW = totalDeckW + 0.6;

  for (let i = 0; i < pierCount; i++) {
    const ln = -halfL + 1.0 + (i / (pierCount - 1)) * (length - 2.0);
    const [px, pz] = toWorldXZ(0, ln);
    // Main grounded stone pier column (stopped beneath capital) + stepped abyss footing + upper capital.
    collector.pushBox([px, pierBase + pierColH * 0.5, pz], [pierW, pierColH, pierThick], stoneMat, {
      rotation: [0, yaw, 0],
    });
    collector.pushBox([px, pierBase + 1.0, pz], [pierW + 1.1, 2.0, pierThick + 1.1], slateMat, {
      rotation: [0, yaw, 0],
    });
    collector.pushBox([px, pierTopY - 0.35, pz], [pierW + 0.45, 0.7, pierThick + 0.45], slateMat, {
      rotation: [0, yaw, 0],
    });

    // Twin lantern standards above every pier along both parapets.
    for (const side of [-1, 1]) {
      const [lx, lz] = toWorldXZ(side * railOffset, ln);
      collector.pushBox(
        [lx, floor + parapetH + 0.28, lz],
        [railThickness + 0.18, 0.56, railThickness + 0.18],
        slateMat,
        {
          rotation: [0, yaw, 0],
        },
      );
      collector.pushBox([lx, floor + parapetH + 1.45, lz], [0.12, 1.8, 0.12], ironMat, {
        rotation: [0, yaw, 0],
      });
      collector.push(orbGeo, glassMat, [lx, floor + parapetH + 2.45, lz], {
        scale: [1.3, 1.6, 1.3],
        color: lanternColor,
      });
      collector.push(finialGeo, ironMat, [lx, floor + parapetH + 2.95, lz], {
        rotation: [0, yaw, 0],
        scale: [0.85, 0.85, 0.85],
      });
    }

    // Pointed Gothic stone arch ribs spanning to the next pier.
    if (i < pierCount - 1) {
      const nextLn = -halfL + 1.0 + ((i + 1) / (pierCount - 1)) * (length - 2.0);
      const span = nextLn - ln;
      const midLn = (ln + nextLn) * 0.5;
      const archRise = Math.min(6.4, span * 0.42);
      const archSpringY = pierTopY - archRise;
      const ribLen = Math.hypot(span * 0.5, archRise);
      const ribPitch = Math.atan2(archRise, span * 0.5);

      for (const dir of [-1, 1]) {
        const armLn = midLn + dir * (span * 0.25);
        const [ax, az] = toWorldXZ(0, armLn);
        collector.pushBox(
          [ax, archSpringY + archRise * 0.5, az],
          [totalDeckW - 0.3, 0.72, ribLen],
          stoneMat,
          {
            rotation: [-dir * ribPitch, yaw, 0],
            order: 'YXZ',
          },
        );
      }
      // Spandrel infill wall above arch crown.
      const [mx, mz] = toWorldXZ(0, midLn);
      collector.pushBox(
        [mx, pierTopY - 0.55, mz],
        [totalDeckW - 0.6, 1.1, bayLen * 0.55],
        stoneMat,
        {
          rotation: [0, yaw, 0],
        },
      );
    }
  }

  const out = {
    id: def.id ?? 'arched-viaduct',
    instances: collector.instances,
    instanceCount: collector.instances.length,
  };
  if (def.farLod !== false) {
    const far = createGothicCollector(boxGeo);
    far.pushBox([x, floor - 0.28, z], [totalDeckW, 0.9, length], stoneMat, {
      rotation: [0, yaw, 0],
    });
    for (let i = 0; i < pierCount; i++) {
      const ln = -halfL + 1.0 + (i / (pierCount - 1)) * (length - 2.0);
      const [px, pz] = toWorldXZ(0, ln);
      far.pushBox([px, pierBase + pierH * 0.5, pz], [pierW, pierH, pierThick], stoneMat, {
        rotation: [0, yaw, 0],
      });
    }
    out.farInstances = far.instances;
  }
  return out;
}

function pushVisualSplitParapet(
  collector,
  toWorldXZ,
  yaw,
  axis,
  fixedCoord,
  spanHalf,
  opening,
  wallT,
  floor,
  parapetH,
  stoneMat,
  slateMat,
) {
  const halfOpen = opening > 0 ? Math.min(spanHalf - 0.4, opening * 0.5) : 0;
  const segments =
    halfOpen > 0
      ? [
          [-spanHalf, -halfOpen],
          [halfOpen, spanHalf],
        ]
      : [[-spanHalf, spanHalf]];

  for (const [a, b] of segments) {
    const segLen = b - a;
    if (segLen <= 0.1) continue;
    const mid = (a + b) * 0.5;
    const [wx, wz] = axis === 'x' ? toWorldXZ(mid, fixedCoord) : toWorldXZ(fixedCoord, mid);
    const sx = axis === 'x' ? segLen : wallT;
    const sz = axis === 'x' ? wallT : segLen;
    collector.pushBox([wx, floor + parapetH * 0.45, wz], [sx, parapetH * 0.9, sz], stoneMat, {
      rotation: [0, yaw, 0],
    });
    collector.pushBox([wx, floor + parapetH, wz], [sx + 0.08, 0.14, sz + 0.08], slateMat, {
      rotation: [0, yaw, 0],
    });
  }
}

function buildCastleCourtyard(def, { geometries, materials }) {
  const x = finiteOr(def.x, 0);
  const north = finiteOr(def.north, 0);
  const floor = finiteOr(def.floor, 0);
  const yaw = finiteOr(def.yaw, 0);
  const width = Math.max(8.0, positiveOr(def.width, 36.0));
  const depth = Math.max(8.0, positiveOr(def.depth, 40.0));
  const wallT = positiveOr(def.wallThickness, 0.56);
  const parapetH = positiveOr(def.parapetHeight, 1.35);
  const pierBase = finiteOr(def.pierBase, -20.25);
  const southOpening = Math.max(0, finiteOr(def.southOpening, 6.8));
  const northOpening = Math.max(0, finiteOr(def.northOpening, 9.6));
  const westOpening = Math.max(0, finiteOr(def.westOpening, 0));
  const eastOpening = Math.max(0, finiteOr(def.eastOpening, 0));
  const lanternColor = parseHexColor(def.glassColor, DEFAULT_CLOCK_GLOW);

  const boxGeo = getGothicGeometry(geometries, 'unit-box');
  const orbGeo = getGothicGeometry(geometries, 'lantern-orb');
  const stoneMat = getGothicMaterial(materials, 'weathered-stone');
  const slateMat = getGothicMaterial(materials, 'dark-slate');
  const ironMat = getGothicMaterial(materials, 'wrought-iron');
  const glassMat = getGothicMaterial(materials, 'stained-glass');

  const { z, toWorldXZ } = createLocalTransform(x, north, yaw);
  const collector = createGothicCollector(boxGeo);

  const halfW = width * 0.5;
  const halfD = depth * 0.5;

  // Grand courtyard stone deck + dark-slate undercroft cornice + central ceremonial runner.
  collector.pushBox([x, floor - 0.45, z], [width + wallT * 2, 0.9, depth + wallT * 2], stoneMat, {
    rotation: [0, yaw, 0],
  });
  collector.pushBox(
    [x, floor - 1.0, z],
    [width + wallT * 2 + 0.6, 0.24, depth + wallT * 2 + 0.6],
    slateMat,
    { rotation: [0, yaw, 0] },
  );
  collector.pushBox([x, floor + 0.015, z], [5.4, 0.03, depth - 1.2], slateMat, {
    rotation: [0, yaw, 0],
  });

  // Grounded abyss foundation piers beneath the courtyard deck.
  const pierTopY = floor - 1.1;
  const pierH = Math.max(2.0, pierTopY - pierBase);
  for (const sx of [-1, 0, 1]) {
    for (const sn of [-1, 1]) {
      const [px, pz] = toWorldXZ(sx * (halfW - 3.2), sn * (halfD - 3.2));
      collector.pushBox([px, pierBase + pierH * 0.5, pz], [3.6, pierH, 3.6], stoneMat, {
        rotation: [0, yaw, 0],
      });
      collector.pushBox([px, pierBase + 1.1, pz], [4.6, 2.2, 4.6], slateMat, {
        rotation: [0, yaw, 0],
      });
    }
  }

  // Perimeter crenellated parapet walls with cardinal portal openings.
  pushVisualSplitParapet(
    collector,
    toWorldXZ,
    yaw,
    'x',
    -halfD - wallT * 0.5,
    halfW + wallT,
    southOpening,
    wallT,
    floor,
    parapetH,
    stoneMat,
    slateMat,
  );
  pushVisualSplitParapet(
    collector,
    toWorldXZ,
    yaw,
    'x',
    halfD + wallT * 0.5,
    halfW + wallT,
    northOpening,
    wallT,
    floor,
    parapetH,
    stoneMat,
    slateMat,
  );
  pushVisualSplitParapet(
    collector,
    toWorldXZ,
    yaw,
    'n',
    -halfW - wallT * 0.5,
    halfD,
    westOpening,
    wallT,
    floor,
    parapetH,
    stoneMat,
    slateMat,
  );
  pushVisualSplitParapet(
    collector,
    toWorldXZ,
    yaw,
    'n',
    halfW + wallT * 0.5,
    halfD,
    eastOpening,
    wallT,
    floor,
    parapetH,
    stoneMat,
    slateMat,
  );

  // Courtyard flanking lantern standards along the central ceremonial walkway.
  for (const side of [-1, 1]) {
    for (const ln of [-halfD * 0.55, 0, halfD * 0.55]) {
      const [lx, lz] = toWorldXZ(side * 5.2, ln);
      collector.pushBox([lx, floor + 0.35, lz], [0.7, 0.7, 0.7], slateMat, {
        rotation: [0, yaw, 0],
      });
      collector.pushBox([lx, floor + 1.8, lz], [0.14, 2.2, 0.14], ironMat, {
        rotation: [0, yaw, 0],
      });
      collector.push(orbGeo, glassMat, [lx, floor + 3.05, lz], {
        scale: [1.35, 1.65, 1.35],
        color: lanternColor,
      });
    }
  }

  const out = {
    id: def.id ?? 'castle-courtyard',
    instances: collector.instances,
    instanceCount: collector.instances.length,
  };
  if (def.farLod !== false) {
    const far = createGothicCollector(boxGeo);
    far.pushBox([x, floor - 0.5, z], [width + wallT * 2, 1.4, depth + wallT * 2], stoneMat, {
      rotation: [0, yaw, 0],
    });
    for (const sx of [-1, 1]) {
      for (const sn of [-1, 1]) {
        const [px, pz] = toWorldXZ(sx * (halfW - 3.2), sn * (halfD - 3.2));
        far.pushBox([px, pierBase + pierH * 0.5, pz], [3.8, pierH, 3.8], stoneMat, {
          rotation: [0, yaw, 0],
        });
      }
    }
    out.farInstances = far.instances;
  }
  return out;
}

function buildCandlelitHall(def, { geometries, materials }) {
  const x = finiteOr(def.x, 0);
  const north = finiteOr(def.north, 0);
  const floor = finiteOr(def.floor, 0);
  const yaw = finiteOr(def.yaw, 0);
  const width = Math.max(GOTHIC_CLEARANCE.MIN_CORRIDOR_WIDTH, positiveOr(def.width, 10.0));
  const length = positiveOr(def.length, 24.0);
  const height = Math.max(GOTHIC_CLEARANCE.MIN_CORRIDOR_HEIGHT, positiveOr(def.height, 8.0));
  const wallT = positiveOr(def.wallThickness, 0.56);
  const pierBase = finiteOr(def.pierBase, -20.25);
  const closeNorth = def.closeNorth !== false;
  const primaryGlass = parseHexColor(def.glassColor, DEFAULT_GLASS_PRIMARY);
  const secondaryGlass = parseHexColor(def.secondaryColor, DEFAULT_GLASS_SECONDARY);
  const candleGlow = parseHexColor(def.candleColor, DEFAULT_CLOCK_GLOW);

  const boxGeo = getGothicGeometry(geometries, 'unit-box');
  const orbGeo = getGothicGeometry(geometries, 'lantern-orb');
  const discGeo = getGothicGeometry(geometries, 'clock-disc');
  const ringGeo = getGothicGeometry(geometries, 'rose-ring');
  const stoneMat = getGothicMaterial(materials, 'weathered-stone');
  const slateMat = getGothicMaterial(materials, 'dark-slate');
  const ironMat = getGothicMaterial(materials, 'wrought-iron');
  const glassMat = getGothicMaterial(materials, 'stained-glass');

  const { z, toWorldXZ } = createLocalTransform(x, north, yaw);
  const collector = createGothicCollector(boxGeo);

  const halfW = width * 0.5;
  const halfL = length * 0.5;

  // Stone hall floor slab + grounded undercroft foundation piers.
  const deckOffset = GOTHIC_DECK_OFFSET_Y['candlelit-hall'];
  collector.pushBox(
    [x, floor + deckOffset - 0.35, z],
    [width + wallT * 2, 0.7, length + wallT],
    stoneMat,
    {
      rotation: [0, yaw, 0],
    },
  );
  const pierTopY = floor + deckOffset - 0.7;
  const pierH = Math.max(2.0, pierTopY - pierBase);
  for (const sx of [-1, 1]) {
    for (const sn of [-0.65, 0.65]) {
      const [px, pz] = toWorldXZ(sx * (halfW - 0.8), sn * halfL);
      collector.pushBox([px, pierBase + pierH * 0.5, pz], [2.4, pierH, 2.4], stoneMat, {
        rotation: [0, yaw, 0],
      });
    }
  }

  // Flanking stone nave walls with glowing stained-glass lancets (shifted 0.02 m proud of interior walls).
  const wallOffset = halfW + wallT * 0.5;
  const bays = Math.max(3, Math.min(6, Math.round(length / 5.5)));
  const bayLen = length / bays;
  for (const side of [-1, 1]) {
    const [wx, wz] = toWorldXZ(side * wallOffset, 0);
    collector.pushBox([wx, floor + height * 0.5, wz], [wallT, height, length], stoneMat, {
      rotation: [0, yaw, 0],
    });
    for (let i = 0; i < bays; i++) {
      const ln = -halfL + (i + 0.5) * bayLen;
      const [gx, gz] = toWorldXZ(side * (halfW + 0.06), ln);
      collector.pushBox(
        [gx, floor + height * 0.54, gz],
        [0.16, height * 0.48, bayLen * 0.42],
        glassMat,
        {
          rotation: [0, yaw, 0],
          color: i % 2 === 0 ? primaryGlass : secondaryGlass,
        },
      );
    }
  }

  // Overhead Gothic transverse vault ribs & pitched dark-slate nave roof.
  const pitchAngle = 0.52;
  const roofSlopeW = halfW / Math.cos(pitchAngle) + 0.5;
  for (const side of [-1, 1]) {
    const [rx, rz] = toWorldXZ(side * (halfW * 0.52), 0);
    collector.pushBox([rx, floor + height + 1.25, rz], [roofSlopeW, 0.34, length + 0.8], slateMat, {
      rotation: [0, yaw, -side * pitchAngle],
      order: 'YXZ',
    });
  }
  for (let i = 0; i <= bays; i++) {
    const ln = -halfL + i * bayLen;
    for (const side of [-1, 1]) {
      const [bx, bz] = toWorldXZ(side * (halfW * 0.5), ln);
      collector.pushBox([bx, floor + height - 0.15, bz], [halfW * 1.05, 0.36, 0.42], stoneMat, {
        rotation: [0, yaw, -side * 0.42],
        order: 'YXZ',
      });
    }
  }

  // Floating enchanted candles suspended high above the nave (well above player eye height).
  const candleRows = Math.max(4, bays + 1);
  for (let i = 0; i < candleRows; i++) {
    const ln = -halfL + 2.2 + (i / (candleRows - 1)) * (length - 4.4);
    for (const side of [-1, 0, 1]) {
      const lx = side * (halfW * 0.52);
      const cy = floor + 4.1 + ((i + Math.abs(side)) % 3) * 0.55;
      const [cx, cz] = toWorldXZ(lx, ln);
      collector.pushBox([cx, cy, cz], [0.12, 0.48, 0.12], stoneMat, {
        rotation: [0, yaw, 0],
      });
      collector.push(orbGeo, glassMat, [cx, cy + 0.34, cz], {
        scale: [0.55, 0.85, 0.55],
        color: candleGlow,
      });
    }
  }

  // North apse wall with glowing rose window medallion.
  if (closeNorth) {
    const [nx, nz] = toWorldXZ(0, halfL + wallT * 0.5);
    collector.pushBox(
      [nx, floor + height * 0.5, nz],
      [width + wallT * 2, height, wallT],
      stoneMat,
      {
        rotation: [0, yaw, 0],
      },
    );
    const [rx, rz] = toWorldXZ(0, halfL - 0.05);
    const roseY = floor + height * 0.58;
    collector.push(discGeo, glassMat, [rx, roseY, rz], {
      rotation: [Math.PI / 2, yaw, 0],
      order: 'YXZ',
      scale: [3.2, 1.2, 3.2],
      color: primaryGlass,
    });
    collector.push(ringGeo, ironMat, [rx, roseY, rz], {
      rotation: [0, yaw, 0],
      scale: [3.3, 3.3, 1.2],
    });
  }

  // Optional split south facade spandrel walls flanking a central south opening.
  const southOpening = positiveOr(def.southOpening, 0);
  if (southOpening > 0) {
    const spanHalf = halfW + wallT;
    const halfOpen = Math.min(spanHalf - 0.4, southOpening * 0.5);
    const southLn = -halfL - wallT * 0.5;
    const spandrelBaseY = floor + deckOffset;
    const spandrelH = height - deckOffset;
    for (const [a, b] of [
      [-spanHalf, -halfOpen],
      [halfOpen, spanHalf],
    ]) {
      const segLen = b - a;
      if (segLen <= 0.1) continue;
      const [sx, sz] = toWorldXZ((a + b) * 0.5, southLn);
      collector.pushBox(
        [sx, spandrelBaseY + spandrelH * 0.5, sz],
        [segLen, spandrelH, wallT],
        stoneMat,
        {
          rotation: [0, yaw, 0],
        },
      );
    }
  }

  const out = {
    id: def.id ?? 'candlelit-hall',
    instances: collector.instances,
    instanceCount: collector.instances.length,
  };
  if (def.farLod !== false) {
    const far = createGothicCollector(boxGeo);
    far.pushBox([x, floor + height * 0.5, z], [width + wallT * 2, height, length], stoneMat, {
      rotation: [0, yaw, 0],
    });
    far.pushBox([x, floor + height + 1.2, z], [width + 1.0, 2.2, length + 0.6], slateMat, {
      rotation: [0, yaw, 0],
    });
    out.farInstances = far.instances;
  }
  return out;
}

export function createGothicCastleRegistry() {
  const builders = new Map([
    ['conical-turret', buildConicalTurret],
    ['pointed-archway', buildPointedArchway],
    ['ribbed-corridor', buildRibbedCorridor],
    ['crenellated-parapet', buildCrenellatedParapet],
    ['stained-glass-window', buildStainedGlassWindow],
    ['clock-astronomy-tower', buildClockAstronomyTower],
    ['gothic-staircase', buildGothicStaircase],
    ['gothic-balcony', buildGothicBalcony],
    ['arched-viaduct', buildArchedViaduct],
    ['castle-courtyard', buildCastleCourtyard],
    ['candlelit-hall', buildCandlelitHall],
  ]);

  return {
    register(kind, builder) {
      if (typeof kind !== 'string' || !kind || typeof builder !== 'function') {
        throw new TypeError(
          'Gothic module registration requires a non-empty kind and builder function',
        );
      }
      builders.set(kind, builder);
    },
    get(kind) {
      return builders.get(kind) ?? null;
    },
    kinds() {
      return Array.from(builders.keys());
    },
  };
}

export function buildGothicCastleModules(
  scene,
  moduleDefs = [],
  registry = createGothicCastleRegistry(),
  options = {},
) {
  const cellSize =
    Number.isFinite(options?.cellSize) && options.cellSize > 0
      ? options.cellSize
      : GOTHIC_SPATIAL_CELL_SIZE;
  const maxChunks =
    Number.isFinite(options?.maxChunks) && options.maxChunks > 0
      ? Math.trunc(options.maxChunks)
      : GOTHIC_MAX_CHUNKS;
  const minCellInstances =
    Number.isFinite(options?.minCellInstances) && options.minCellInstances > 0
      ? Math.trunc(options.minCellInstances)
      : GOTHIC_MIN_CELL_INSTANCES;
  const lodHysteresis =
    Number.isFinite(options?.lodHysteresis) && options.lodHysteresis >= 0
      ? options.lodHysteresis
      : GOTHIC_LOD_HYSTERESIS;
  const halfHysteresis = lodHysteresis * 0.5;

  const geometries = createResourcePool((factory) => factory());
  const materials = createResourcePool((optionsArg, key) => {
    const material = new THREE.MeshStandardMaterial(optionsArg);
    if (GOTHIC_EMISSIVE_MATERIALS.has(key)) {
      applyGothicBatchedEmissiveShader(material);
    }
    return applyAtmosphericFogShader(material);
  });

  const group = new THREE.Group();
  group.name = 'GothicCastleDistrict';
  group.matrixAutoUpdate = false;

  const builtIds = new Set();
  const entries = [];
  const rawCells = new Map();
  const builtBuckets = new Map();
  const spatialCells = [];
  const directMeshes = [];

  let drawCalls = 0;
  let totalInstances = 0;
  let totalTriangles = 0;
  let visibleTriangles = 0;
  let totalChunks = 0;
  let nearChunks = 0;
  let farChunks = 0;
  let culledChunks = 0;

  const tempColor = new THREE.Color();
  const tempBox = new THREE.Box3();

  function addInstanceToRawCells(inst, tier) {
    if (!inst?.geometry || !inst?.material || !inst?.matrix) return 0;
    const attrSig = geometryAttributeSignature(inst.geometry);
    if (!attrSig) return 0;

    if (!inst.geometry.boundingBox) inst.geometry.computeBoundingBox();
    const geoBox = inst.geometry.boundingBox;
    let cx;
    let cz;
    let hasBounds = false;
    if (geoBox && !geoBox.isEmpty()) {
      tempBox.copy(geoBox).applyMatrix4(inst.matrix);
      cx = (tempBox.min.x + tempBox.max.x) * 0.5;
      cz = (tempBox.min.z + tempBox.max.z) * 0.5;
      hasBounds = true;
    } else {
      cx = inst.matrix.elements[12];
      cz = inst.matrix.elements[14];
    }

    const gx = Math.floor(cx / cellSize);
    const gz = Math.floor(cz / cellSize);
    const cellKey = `${gx},${gz}`;
    let rawCell = rawCells.get(cellKey);
    if (!rawCell) {
      rawCell = { gx, gz, totalInstances: 0, buckets: new Map() };
      rawCells.set(cellKey, rawCell);
    }

    const subKey = `${tier}|${inst.material.uuid}|${attrSig}`;
    let rawBucket = rawCell.buckets.get(subKey);
    if (!rawBucket) {
      rawBucket = {
        tier,
        material: inst.material,
        attrSig,
        geometries: [],
        matrices: [],
        colors: [],
        hasColor: false,
        triangles: 0,
        bounds: new THREE.Box3().makeEmpty(),
        revision: 0,
      };
      rawCell.buckets.set(subKey, rawBucket);
    }

    const tris = geometryTriangleCount(inst.geometry);
    rawBucket.geometries.push(inst.geometry);
    rawBucket.matrices.push(inst.matrix.clone());
    rawBucket.triangles += tris;
    if (inst.color !== undefined && inst.color !== null) {
      rawBucket.hasColor = true;
      rawBucket.colors.push(inst.color instanceof THREE.Color ? inst.color.clone() : inst.color);
    } else {
      rawBucket.colors.push(null);
    }
    if (hasBounds) {
      rawBucket.bounds.union(tempBox);
    }
    rawBucket.revision += 1;
    rawCell.totalInstances += 1;
    return tris;
  }

  function computeSpatialCellKeys() {
    let rawBucketCount = 0;
    for (const rawCell of rawCells.values()) {
      rawBucketCount += rawCell.buckets.size;
    }

    const cellKeyMap = new Map();
    if (rawBucketCount <= maxChunks) {
      for (const [key, rawCell] of rawCells) {
        cellKeyMap.set(key, `${rawCell.gx},${rawCell.gz}`);
      }
      return cellKeyMap;
    }

    const coords = new Map();
    for (const [key, rawCell] of rawCells) {
      if (rawCell.totalInstances < minCellInstances) {
        coords.set(key, {
          kx: Math.floor(rawCell.gx / 2),
          kz: Math.floor(rawCell.gz / 2),
          level: 1,
        });
      } else {
        coords.set(key, { kx: rawCell.gx, kz: rawCell.gz, level: 0 });
      }
    }

    const formatCoordKey = (c) =>
      c.level === 0 ? `${c.kx},${c.kz}` : `c${c.level}_${c.kx}_${c.kz}`;

    const countMergedBuckets = () => {
      const seen = new Set();
      for (const [key, rawCell] of rawCells) {
        const sKey = formatCoordKey(coords.get(key));
        for (const subKey of rawCell.buckets.keys()) {
          seen.add(`${sKey}|${subKey}`);
        }
      }
      return seen.size;
    };

    let mergedCount = countMergedBuckets();
    while (mergedCount > maxChunks) {
      for (const c of coords.values()) {
        c.kx = Math.floor(c.kx / 2);
        c.kz = Math.floor(c.kz / 2);
        c.level += 1;
      }
      const nextCount = countMergedBuckets();
      if (nextCount >= mergedCount) break;
      mergedCount = nextCount;
    }

    for (const [key, c] of coords) {
      cellKeyMap.set(key, formatCoordKey(c));
    }
    return cellKeyMap;
  }

  function buildChunkMesh(spatialKey, tier, material, sourceBuckets) {
    let totalCount = 0;
    let hasColor = false;
    let chunkTriangles = 0;
    const combinedBounds = new THREE.Box3().makeEmpty();
    for (let i = 0; i < sourceBuckets.length; i++) {
      const rb = sourceBuckets[i];
      totalCount += rb.matrices.length;
      chunkTriangles += rb.triangles;
      if (rb.hasColor) hasColor = true;
      if (!rb.bounds.isEmpty()) combinedBounds.union(rb.bounds);
    }
    if (totalCount === 0) return null;

    let geoList;
    let matList;
    let colList;
    if (sourceBuckets.length === 1) {
      geoList = sourceBuckets[0].geometries;
      matList = sourceBuckets[0].matrices;
      colList = sourceBuckets[0].colors;
    } else {
      geoList = new Array(totalCount);
      matList = new Array(totalCount);
      colList = hasColor ? new Array(totalCount) : null;
      let offset = 0;
      for (let i = 0; i < sourceBuckets.length; i++) {
        const rb = sourceBuckets[i];
        const len = rb.matrices.length;
        for (let j = 0; j < len; j++) {
          geoList[offset] = rb.geometries[j];
          matList[offset] = rb.matrices[j];
          if (colList) colList[offset] = rb.colors[j];
          offset += 1;
        }
      }
    }

    const mesh = buildStaticBatchedMesh({
      count: totalCount,
      material,
      name: `Gothic_${spatialKey}_${tier}`,
      matrixAutoUpdate: false,
      assignBoundingBox: true,
      precomputedBounds: combinedBounds.isEmpty() ? null : combinedBounds,
      scratchBox: tempBox,
      getGeometry: (i) => geoList[i],
      getMatrix: (i) => matList[i],
      getColor: hasColor
        ? (i) => {
            const c = colList[i];
            if (c instanceof THREE.Color) return c;
            if (typeof c === 'number' && Number.isFinite(c)) return tempColor.setHex(c);
            if (typeof c === 'string') return tempColor.set(c);
            return tempColor.setHex(0xffffff);
          }
        : null,
    });
    return mesh ? { mesh, triangles: chunkTriangles } : null;
  }

  function directMeshTriangles() {
    let tris = 0;
    for (let i = 0; i < directMeshes.length; i++) {
      const m = directMeshes[i];
      if (!m?.geometry) continue;
      const perInstance = geometryTriangleCount(m.geometry);
      tris += m.isInstancedMesh ? perInstance * m.count : perInstance;
    }
    return tris;
  }

  function syncSpatialCells() {
    const prevStates = new Map();
    for (let i = 0; i < spatialCells.length; i++) {
      prevStates.set(spatialCells[i].spatialKey, spatialCells[i].lodState);
    }

    const cellMap = new Map();
    for (const built of builtBuckets.values()) {
      if (!built.mesh) continue;
      let cell = cellMap.get(built.spatialKey);
      if (!cell) {
        cell = {
          spatialKey: built.spatialKey,
          bounds: new THREE.Box3().makeEmpty(),
          nearMeshes: [],
          farMeshes: [],
          nearTriangles: 0,
          farTriangles: 0,
        };
        cellMap.set(built.spatialKey, cell);
      }
      if (built.mesh.boundingBox && !built.mesh.boundingBox.isEmpty()) {
        cell.bounds.union(built.mesh.boundingBox);
      }
      if (built.tier === 'far') {
        cell.farMeshes.push(built.mesh);
        cell.farTriangles += built.triangles;
      } else {
        cell.nearMeshes.push(built.mesh);
        cell.nearTriangles += built.triangles;
      }
    }

    spatialCells.length = 0;
    totalChunks = 0;
    nearChunks = 0;
    farChunks = 0;
    culledChunks = 0;
    visibleTriangles = directMeshTriangles();

    for (const cell of cellMap.values()) {
      const hasNear = cell.nearMeshes.length > 0;
      const hasFar = cell.farMeshes.length > 0;
      let cx = 0;
      let cz = 0;
      let radiusXZ = 0;
      if (!cell.bounds.isEmpty()) {
        cx = (cell.bounds.min.x + cell.bounds.max.x) * 0.5;
        cz = (cell.bounds.min.z + cell.bounds.max.z) * 0.5;
        const hx = (cell.bounds.max.x - cell.bounds.min.x) * 0.5;
        const hz = (cell.bounds.max.z - cell.bounds.min.z) * 0.5;
        radiusXZ = Math.hypot(hx, hz);
      }

      let lodState = prevStates.get(cell.spatialKey);
      if (lodState === 'near' && !hasNear) lodState = hasFar ? 'far' : 'culled';
      else if (lodState === 'far' && !hasFar) lodState = hasNear ? 'near' : 'culled';
      else if (!lodState) lodState = hasNear ? 'near' : 'far';

      const showNear = lodState === 'near';
      const showFar = lodState === 'far';
      for (let i = 0; i < cell.nearMeshes.length; i++) {
        cell.nearMeshes[i].visible = showNear;
      }
      for (let i = 0; i < cell.farMeshes.length; i++) {
        cell.farMeshes[i].visible = showFar;
      }

      const cellChunkCount = cell.nearMeshes.length + cell.farMeshes.length;
      totalChunks += cellChunkCount;
      if (lodState === 'near') {
        nearChunks += cell.nearMeshes.length;
        visibleTriangles += cell.nearTriangles;
      } else if (lodState === 'far') {
        farChunks += cell.farMeshes.length;
        visibleTriangles += cell.farTriangles;
      } else {
        culledChunks += cellChunkCount;
      }

      spatialCells.push({
        spatialKey: cell.spatialKey,
        cx,
        cz,
        radiusXZ,
        lodState,
        hasNear,
        hasFar,
        nearMeshes: cell.nearMeshes,
        farMeshes: cell.farMeshes,
        nearTriangles: cell.nearTriangles,
        farTriangles: cell.farTriangles,
      });
    }

    drawCalls = nearChunks + farChunks + directMeshes.length;
  }

  function rebuildDirtyChunks() {
    const cellKeyMap = computeSpatialCellKeys();
    const desired = new Map();

    for (const [rawKey, rawCell] of rawCells) {
      const spatialKey = cellKeyMap.get(rawKey);
      for (const [subKey, rawBucket] of rawCell.buckets) {
        const fullKey = `${spatialKey}|${subKey}`;
        let target = desired.get(fullKey);
        if (!target) {
          target = {
            spatialKey,
            tier: rawBucket.tier,
            material: rawBucket.material,
            attrSig: rawBucket.attrSig,
            rawBuckets: [],
            sigParts: [],
          };
          desired.set(fullKey, target);
        }
        target.rawBuckets.push(rawBucket);
        target.sigParts.push(`${rawKey}:${rawBucket.revision}`);
      }
    }

    for (const [fullKey, existing] of builtBuckets) {
      if (!desired.has(fullKey)) {
        if (existing.mesh) {
          group.remove(existing.mesh);
          existing.mesh.dispose();
        }
        builtBuckets.delete(fullKey);
      }
    }

    for (const [fullKey, target] of desired) {
      const signature = target.sigParts.join(',');
      const existing = builtBuckets.get(fullKey);
      if (existing && existing.signature === signature) {
        continue;
      }
      if (existing?.mesh) {
        group.remove(existing.mesh);
        existing.mesh.dispose();
      }
      const builtChunk = buildChunkMesh(
        target.spatialKey,
        target.tier,
        target.material,
        target.rawBuckets,
      );
      if (builtChunk) {
        group.add(builtChunk.mesh);
        builtBuckets.set(fullKey, {
          spatialKey: target.spatialKey,
          tier: target.tier,
          material: target.material,
          attrSig: target.attrSig,
          mesh: builtChunk.mesh,
          triangles: builtChunk.triangles,
          signature,
        });
      } else {
        builtBuckets.delete(fullKey);
      }
    }

    syncSpatialCells();
  }

  function updateLod(cameraPosition, graphicsSettings) {
    if (!cameraPosition || spatialCells.length === 0) return;
    const camX = cameraPosition.x;
    const camZ = cameraPosition.z;
    if (!Number.isFinite(camX) || !Number.isFinite(camZ)) return;

    const lodPreset = resolveGothicLodPreset(graphicsSettings);
    const fallbackPreset =
      typeof lodPreset?.preset === 'string' && GRAPHICS_PRESETS[lodPreset.preset]
        ? GRAPHICS_PRESETS[lodPreset.preset]
        : GRAPHICS_PRESETS.high;
    const nearCullDist = Number.isFinite(lodPreset.overlayCullDistance)
      ? lodPreset.overlayCullDistance
      : fallbackPreset.overlayCullDistance;
    const farCullDist = Number.isFinite(lodPreset.gothicFarCullDistance)
      ? lodPreset.gothicFarCullDistance
      : Number.isFinite(lodPreset.drawDistance)
        ? lodPreset.drawDistance
        : fallbackPreset.drawDistance;
    const rawLodDist = Number.isFinite(lodPreset.overlayLodDistance)
      ? lodPreset.overlayLodDistance
      : fallbackPreset.overlayLodDistance;
    const lodDist = Math.min(rawLodDist, farCullDist);

    let nextNear = 0;
    let nextFar = 0;
    let nextCulled = 0;
    let nextVisibleTris = directMeshTriangles();

    for (let i = 0; i < spatialCells.length; i++) {
      const cell = spatialCells[i];
      const dx = cell.cx - camX;
      const dz = cell.cz - camZ;
      const distSq = dx * dx + dz * dz;
      const r = cell.radiusXZ;
      const cellCullDist = cell.hasFar ? farCullDist : nearCullDist;
      const toCull = cellCullDist + halfHysteresis + r;
      const fromCull = cellCullDist - halfHysteresis + r;
      const toCullSq = toCull > 0 ? toCull * toCull : 0;
      const fromCullSq = fromCull > 0 ? fromCull * fromCull : 0;

      let nextState = cell.lodState;
      if (cell.hasNear && cell.hasFar) {
        const nearToFar = lodDist + halfHysteresis + r;
        const farToNear = lodDist - halfHysteresis + r;
        const nearToFarSq = nearToFar > 0 ? nearToFar * nearToFar : 0;
        const farToNearSq = farToNear > 0 ? farToNear * farToNear : 0;

        if (nextState === 'near') {
          if (distSq > toCullSq) nextState = 'culled';
          else if (distSq > nearToFarSq) nextState = 'far';
        } else if (nextState === 'far') {
          if (distSq > toCullSq) nextState = 'culled';
          else if (distSq < farToNearSq) nextState = 'near';
        } else {
          if (distSq < farToNearSq) nextState = 'near';
          else if (distSq < fromCullSq) nextState = 'far';
        }
      } else if (cell.hasNear) {
        if (nextState === 'near') {
          if (distSq > toCullSq) nextState = 'culled';
        } else if (distSq < fromCullSq) {
          nextState = 'near';
        }
      } else if (cell.hasFar) {
        if (nextState === 'far') {
          if (distSq > toCullSq) nextState = 'culled';
        } else if (distSq < fromCullSq) {
          nextState = 'far';
        }
      }

      if (nextState !== cell.lodState) {
        cell.lodState = nextState;
        const showNear = nextState === 'near';
        const showFar = nextState === 'far';
        for (let j = 0; j < cell.nearMeshes.length; j++) {
          cell.nearMeshes[j].visible = showNear;
        }
        for (let j = 0; j < cell.farMeshes.length; j++) {
          cell.farMeshes[j].visible = showFar;
        }
      }

      if (nextState === 'near') {
        nextNear += cell.nearMeshes.length;
        nextVisibleTris += cell.nearTriangles;
      } else if (nextState === 'far') {
        nextFar += cell.farMeshes.length;
        nextVisibleTris += cell.farTriangles;
      } else {
        nextCulled += cell.nearMeshes.length + cell.farMeshes.length;
      }
    }

    nearChunks = nextNear;
    farChunks = nextFar;
    culledChunks = nextCulled;
    visibleTriangles = nextVisibleTris;
    drawCalls = nextNear + nextFar + directMeshes.length;
  }

  function mount(defs) {
    if (!Array.isArray(defs) || defs.length === 0) return entries.length;
    let addedAnyInstance = false;

    for (const def of defs) {
      if (!def || typeof def !== 'object') continue;
      const id = def.id ?? `${def.kind ?? 'gothic'}-${entries.length}`;
      if (builtIds.has(id)) continue;
      const builder = registry.get(def.kind);
      if (!builder) continue;
      const built = builder(def, { geometries, materials });
      if (!built) continue;
      const hasInstances = Array.isArray(built.instances);
      const hasFarInstances = Array.isArray(built.farInstances);
      const hasMeshes = Array.isArray(built.meshes);
      if (!hasInstances && !hasFarInstances && !hasMeshes) continue;

      builtIds.add(id);
      let addedInstances = 0;

      if (hasInstances) {
        for (const inst of built.instances) {
          const tris = addInstanceToRawCells(inst, 'near');
          if (tris > 0) {
            addedInstances += 1;
            totalTriangles += tris;
            addedAnyInstance = true;
          }
        }
      }

      if (hasFarInstances) {
        for (const inst of built.farInstances) {
          const tris = addInstanceToRawCells(inst, 'far');
          if (tris > 0) {
            addedInstances += 1;
            totalTriangles += tris;
            addedAnyInstance = true;
          }
        }
      }

      if (hasMeshes) {
        for (const mesh of built.meshes) {
          group.add(mesh);
          directMeshes.push(mesh);
          const perInstance = geometryTriangleCount(mesh.geometry);
          totalTriangles += mesh.isInstancedMesh ? perInstance * mesh.count : perInstance;
        }
        addedInstances += built.instanceCount ?? 0;
      }

      totalInstances += addedInstances;
      entries.push({ id, kind: def.kind });
    }

    if (addedAnyInstance) {
      rebuildDirtyChunks();
    } else {
      visibleTriangles =
        directMeshTriangles() +
        spatialCells.reduce(
          (sum, c) =>
            sum +
            (c.lodState === 'near' ? c.nearTriangles : c.lodState === 'far' ? c.farTriangles : 0),
          0,
        );
      drawCalls = nearChunks + farChunks + directMeshes.length;
    }
    return entries.length;
  }

  mount(moduleDefs);
  scene.add(group);

  return {
    group,
    mount,
    updateLod,
    getStats() {
      return {
        modules: entries.length,
        drawCalls,
        totalInstances,
        triangles: totalTriangles,
        visibleTriangles,
        sharedGeometries: geometries.size(),
        sharedMaterials: materials.size(),
        chunks: totalChunks,
        nearChunks,
        farChunks,
        culledChunks,
      };
    },
    dispose() {
      scene.remove(group);
      for (const built of builtBuckets.values()) {
        if (built.mesh) {
          built.mesh.dispose();
          group.remove(built.mesh);
          built.mesh = null;
        }
      }
      builtBuckets.clear();
      rawCells.clear();
      spatialCells.length = 0;
      for (const mesh of directMeshes) {
        mesh.dispose?.();
        group.remove(mesh);
      }
      directMeshes.length = 0;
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
      totalTriangles = 0;
      visibleTriangles = 0;
      totalChunks = 0;
      nearChunks = 0;
      farChunks = 0;
      culledChunks = 0;
    },
  };
}

export function buildGothicCastleRuntime(
  scene,
  moduleDefs = [],
  { pointScale = 1, particleDensity = 1, cellSize = 48, ...castleOptions } = {},
) {
  const castle = buildGothicCastleModules(scene, moduleDefs, undefined, {
    cellSize,
    ...castleOptions,
  });
  const candles = createGothicHallCandles(moduleDefs);
  candles.setScale(pointScale);
  candles.setDensity(particleDensity);
  scene.add(candles.group);
  return {
    ...castle,
    mount(defs) {
      const count = castle.mount(defs);
      candles.syncZones(defs);
      return count;
    },
    setCandleScale(scale) {
      candles.setScale(scale);
    },
    setCandleDensity(density) {
      candles.setDensity(density);
    },
    updateCandles(elapsed, opts) {
      candles.update(elapsed, typeof opts === 'boolean' ? { reducedMotion: opts } : opts);
    },
    getCandleStats() {
      return candles.getStats();
    },
    dispose() {
      scene.remove(candles.group);
      candles.dispose();
      castle.dispose();
    },
  };
}
