import * as THREE from 'three';
import { createInstanceCollector, parseHexColor } from './batched-mesh-utils.js';
import { applySharedCityPbrToMaterial } from './city-pbr.js';
import { applyContactAoEdgeWearShader } from './contact-ao-edge-wear.js';
import { wrapDistrictRuntimeWithOverlayEffect } from './district-overlay-effect-runtime.js';
import { createGothicHallCandles } from './gothic-hall-candles.js';
import { GRAPHICS_PRESETS } from './graphics.js';
import { createSpatialBatchedRuntime } from './spatial-batched-runtime.js';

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

function resolveGothicLodDistances(graphicsSettings) {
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
  return {
    lodDist: Math.min(rawLodDist, farCullDist),
    nearCullDist,
    farCullDist,
  };
}

const GOTHIC_MATERIAL_PBR_SETS = Object.freeze({
  'weathered-stone': 'masonry',
  'dark-slate': 'masonry',
  'wrought-iron': 'metal',
});

function getGothicMaterialPreset(key) {
  switch (key) {
    case 'weathered-stone':
      return {
        color: 0x5a5d6e,
        roughness: 0.84,
        metalness: 0.04,
      };
    case 'dark-slate':
      return {
        color: 0x24293a,
        roughness: 0.68,
        metalness: 0.14,
      };
    case 'wrought-iron':
      return {
        color: 0x1b1e28,
        roughness: 0.45,
        metalness: 0.72,
      };
    case 'stained-glass':
      return {
        color: 0xffffff,
        emissive: 0xffffff,
        emissiveIntensity: 0.92,
        roughness: 0.44,
        metalness: 0.05,
      };
    default:
      return undefined;
  }
}

const GOTHIC_EMISSIVE_MATERIALS = new Set(['stained-glass']);
const GOTHIC_EMISSIVE_SHADER = Object.freeze({
  cacheKey: 'gothic-batched-emissive-vcolor',
  userDataFlag: 'gothicBatchedEmissiveApplied',
});

function createGablePrismGeometry() {
  const geo = new THREE.BufferGeometry();
  const invSqrt5 = 1 / Math.sqrt(5);
  const nx = 2 * invSqrt5;
  const ny = invSqrt5;
  // Unit triangular prism: x in [-0.5, 0.5], y in [0, 1] (apex at (0, 1)), z in [-0.5, 0.5].
  const positions = new Float32Array([
    // Front triangle (+Z)
    -0.5, 0, 0.5, 0.5, 0, 0.5, 0, 1, 0.5,
    // Back triangle (-Z)
    0.5, 0, -0.5, -0.5, 0, -0.5, 0, 1, -0.5,
    // Bottom face (-Y)
    -0.5, 0, -0.5, 0.5, 0, -0.5, 0.5, 0, 0.5, -0.5, 0, 0.5,
    // Right slope (+X, +Y)
    0.5, 0, 0.5, 0.5, 0, -0.5, 0, 1, -0.5, 0, 1, 0.5,
    // Left slope (-X, +Y)
    -0.5, 0, -0.5, -0.5, 0, 0.5, 0, 1, 0.5, 0, 1, -0.5,
  ]);
  const normals = new Float32Array([
    0,
    0,
    1,
    0,
    0,
    1,
    0,
    0,
    1,
    0,
    0,
    -1,
    0,
    0,
    -1,
    0,
    0,
    -1,
    0,
    -1,
    0,
    0,
    -1,
    0,
    0,
    -1,
    0,
    0,
    -1,
    0,
    nx,
    ny,
    0,
    nx,
    ny,
    0,
    nx,
    ny,
    0,
    nx,
    ny,
    0,
    -nx,
    ny,
    0,
    -nx,
    ny,
    0,
    -nx,
    ny,
    0,
    -nx,
    ny,
    0,
  ]);
  const uvs = new Float32Array([
    0, 0, 1, 0, 0.5, 1, 0, 0, 1, 0, 0.5, 1, 0, 0, 1, 0, 1, 1, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1, 0, 0, 1,
    0, 1, 1, 0, 1,
  ]);
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex([
    0, 1, 2, 3, 4, 5, 6, 7, 8, 6, 8, 9, 10, 11, 12, 10, 12, 13, 14, 15, 16, 14, 16, 17,
  ]);
  return geo;
}

// All shared geometries are indexed with matching (position, normal, uv)
// attributes so instances sharing a material pool into a single BatchedMesh.
const GOTHIC_GEOMETRY_FACTORIES = {
  'unit-box': () => new THREE.BoxGeometry(1, 1, 1),
  'gable-prism': createGablePrismGeometry,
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
  const collector = createInstanceCollector(boxGeo);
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

  const entryWidth = Math.max(0, finiteOr(def.entryWidth, 0));
  const entryOffset = finiteOr(def.entryOffset, 0);
  if (def.walkableDeck !== false && entryWidth > 0 && entryAngle !== null) {
    const wallT = GOTHIC_CLEARANCE.PARAPET_THICKNESS;
    const entryIdx =
      entrySide === 'south' ? 0 : entrySide === 'east' ? 2 : entrySide === 'north' ? 4 : 6;
    const axis = entrySide === 'north' || entrySide === 'south' ? 'x' : 'n';
    pushOctagonalEntryParapets(
      collector,
      toWorldXZ,
      yaw,
      entryIdx,
      axis,
      ringR,
      entryWidth,
      entryOffset,
      wallT,
      deckFloor,
      parapetH,
      stoneMat,
      slateMat,
    );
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
    const far = createInstanceCollector(boxGeo);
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
  const collector = createInstanceCollector(boxGeo);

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
    const far = createInstanceCollector(boxGeo);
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
  const collector = createInstanceCollector(boxGeo);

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

  const colInset = Math.min(0.25, length * 0.1);
  for (let i = 0; i <= bayCount; i++) {
    const colLn = -halfL + colInset + (i / bayCount) * (length - colInset * 2);
    for (const side of [-1, 1]) {
      const [px, pz] = toWorldXZ(side * (halfW + wallThickness * 0.25), colLn);
      collector.push(pillarGeo, stoneMat, [px, floor + (springY - floor) * 0.5, pz], {
        rotation: [0, yaw, 0],
        scale: [1.1, springY - floor, 1.1],
      });

      const [rx, rz] = toWorldXZ(side * (halfW * 0.5), colLn);
      collector.pushBox([rx, springY + ribRise * 0.5, rz], [ribLen, 0.24, 0.28], stoneMat, {
        rotation: [0, yaw, -side * ribAngle],
        order: 'YXZ',
      });
    }

    if (i < bayCount && !def.openArcade) {
      const midLn = -halfL + (i + 0.5) * bayLen;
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
    const far = createInstanceCollector(boxGeo);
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
    if (def.openArcade) {
      const colBaseY = floor + wallH;
      const colH = Math.max(0.1, springY - colBaseY);
      const colW = 0.44;
      for (let i = 0; i <= bayCount; i++) {
        const colLn = -halfL + colInset + (i / bayCount) * (length - colInset * 2);
        for (const side of [-1, 1]) {
          const [px, pz] = toWorldXZ(side * (halfW + wallThickness * 0.25), colLn);
          far.pushBox([px, colBaseY + colH * 0.5, pz], [colW, colH, colW], stoneMat, {
            rotation: [0, yaw, 0],
          });
        }
      }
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

  const { toWorldXZ } = createLocalTransform(x, north, yaw);
  const collector = createInstanceCollector(boxGeo);

  const baseH = height * 0.66;
  const merlonH = height - baseH;
  const halfL = length * 0.5;
  const northOpening = Math.max(0, finiteOr(def.northOpening, 0));
  const northOpeningOffset = finiteOr(def.northOpeningOffset, 0);
  const northOpenMin =
    northOpening > 0 ? Math.max(-halfL, northOpeningOffset - northOpening * 0.5) : 0;
  const northOpenMax =
    northOpening > 0 ? Math.min(halfL, northOpeningOffset + northOpening * 0.5) : 0;
  const hasNorthOpening = northOpening > 0 && northOpenMax > northOpenMin;
  const northSegments = hasNorthOpening
    ? [
        [-halfL, northOpenMin],
        [northOpenMax, halfL],
      ]
    : [[-halfL, halfL]];

  // Main breastwork wall (optionally split around northOpening).
  for (const [a, b] of northSegments) {
    const segLen = b - a;
    if (segLen <= 0.1) continue;
    const [bx, bz] = toWorldXZ((a + b) * 0.5, 0);
    collector.pushBox([bx, floor + baseH * 0.5, bz], [segLen, baseH, thickness], stoneMat, {
      rotation: [0, yaw, 0],
    });
  }

  // Alternating merlons with dark-slate coping stones.
  const merlonCount = Math.max(2, Math.min(14, Math.floor(length / 1.35)));
  const stride = length / merlonCount;
  const merlonW = stride * 0.56;
  for (let i = 0; i < merlonCount; i++) {
    const lx = -halfL + (i + 0.5) * stride;
    if (
      hasNorthOpening &&
      lx + merlonW * 0.5 > northOpenMin - 0.04 &&
      lx - merlonW * 0.5 < northOpenMax + 0.04
    ) {
      continue;
    }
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
    if (hasNorthOpening) {
      const [ox, oz] = toWorldXZ((northOpenMin + northOpenMax) * 0.5, 0);
      collector.pushBox(
        [ox, floor + deckOffset - walkwayThick * 0.5, oz],
        [northOpenMax - northOpenMin, walkwayThick, thickness],
        stoneMat,
        {
          rotation: [0, yaw, 0],
        },
      );
    }

    if (def.southParapet === true) {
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
    const far = createInstanceCollector(boxGeo);
    for (const [a, b] of northSegments) {
      const segLen = b - a;
      if (segLen <= 0.1) continue;
      const [bx, bz] = toWorldXZ((a + b) * 0.5, 0);
      far.pushBox([bx, floor + height * 0.5, bz], [segLen, height, thickness], stoneMat, {
        rotation: [0, yaw, 0],
      });
    }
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
  const slateMat = getGothicMaterial(materials, 'dark-slate');
  const ironMat = getGothicMaterial(materials, 'wrought-iron');
  const glassMat = getGothicMaterial(materials, 'stained-glass');

  const { z, toWorldXZ } = createLocalTransform(x, north, yaw);
  const collector = createInstanceCollector(boxGeo);

  const sillH = 0.42;
  const lintelH = 0.28;
  const jambW = 0.28;
  const pierW = 0.42;
  const pierDepth = thickness + 0.14;
  const pierCapH = 0.14;
  const innerW = Math.max(0.8, width - jambW * 2);
  const clearH = Math.max(1.0, height - sillH - lintelH);
  const roseDiameter = Math.min(innerW * 0.92, clearH * 0.38);
  const roseOuterR = roseDiameter * 0.5;
  const lancetH = clearH - roseDiameter;
  const roseScale = roseOuterR / (0.555 * 1.85);
  const roseY = floor + sillH + lancetH + roseOuterR;

  // Stone sill, flanking jambs, and enclosing masonry surround piers with dark-slate caps.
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
    const [spx, spz] = toWorldXZ(side * (width * 0.5 + pierW * 0.5 - 0.04), 0);
    collector.pushBox([spx, floor + height * 0.5, spz], [pierW, height, pierDepth], stoneMat, {
      rotation: [0, yaw, 0],
    });
    collector.pushBox(
      [spx, floor + height + pierCapH * 0.5, spz],
      [pierW + 0.08, pierCapH, pierDepth + 0.08],
      slateMat,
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
    const far = createInstanceCollector(boxGeo);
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
  const collector = createInstanceCollector(boxGeo);
  const halfW = width * 0.5;
  const foundationBase =
    typeof def.foundationBase === 'number' &&
    Number.isFinite(def.foundationBase) &&
    def.foundationBase < floor
      ? def.foundationBase
      : floor;
  const totalShaftH = deckFloor - foundationBase;
  const upperDeckHeight = positiveOr(def.upperDeckHeight, 0);
  const upperDeckFloor = upperDeckHeight > 0 ? deckFloor + upperDeckHeight : deckFloor;
  const canopyBaseFloor = upperDeckHeight > 0 ? upperDeckFloor : deckFloor;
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
  const pilasterH = upperDeckHeight > 0 ? upperDeckFloor - foundationBase + 0.2 : totalShaftH + 0.2;
  for (const sx of [-1, 1]) {
    for (const sn of [-1, 1]) {
      const [bx, bz] = toWorldXZ(sx * halfW, sn * halfW);
      collector.pushBox(
        [bx, foundationBase + pilasterH * 0.5, bz],
        [0.76, pilasterH, 0.76],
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

  // Perimeter parapet railings around the elevated observatory deck (single-tier) or
  // full upper belfry shaft, helical staircase, and 45 m upper deck (multi-tier).
  const entrySide = def.entrySide ?? 'south';
  const entryWidth = positiveOr(def.entryWidth, 0);
  const railOffset = halfW - wallT * 0.5;

  if (upperDeckHeight <= 0) {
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
  } else {
    // Upper belfry masonry shaft (deckFloor -> upperDeckFloor) with tall Gothic lookout bays.
    const innerHalf = Math.max(1.4, halfW - wallT);
    const doorHeadroom = 3.4;
    const friezeH = Math.min(1.2, upperDeckHeight * 0.18);
    const ewSpan = Math.max(0.4, width - wallT * 2);
    const belfryWallDefs = [
      ['north', 'x', railOffset, width],
      ['south', 'x', -railOffset, width],
      ['east', 'n', railOffset, ewSpan],
      ['west', 'n', -railOffset, ewSpan],
    ];
    for (const [sideName, axis, fixedCoord, spanLen] of belfryWallDefs) {
      const halfSpan = spanLen * 0.5;
      const isEntry = sideName === entrySide;
      const pushWallSeg = (segStart, segEnd, yMin, yMax, mat = stoneMat, thick = wallT, color) => {
        const segLen = segEnd - segStart;
        const segH = yMax - yMin;
        if (segLen <= 0.08 || segH <= 0.08) return;
        const midAlong = (segStart + segEnd) * 0.5;
        const [wx, wz] =
          axis === 'x' ? toWorldXZ(midAlong, fixedCoord) : toWorldXZ(fixedCoord, midAlong);
        const dims = axis === 'x' ? [segLen, segH, thick] : [thick, segH, segLen];
        collector.pushBox([wx, yMin + segH * 0.5, wz], dims, mat, {
          rotation: [0, yaw, 0],
          ...(color !== undefined ? { color } : {}),
        });
      };

      const lowerTop = isEntry
        ? Math.min(upperDeckFloor - friezeH, deckFloor + doorHeadroom)
        : deckFloor + parapetH;
      if (isEntry && entryWidth > 0) {
        const halfOpen = Math.min(halfSpan - 0.3, entryWidth * 0.5);
        pushWallSeg(-halfSpan, -halfOpen, deckFloor, lowerTop);
        pushWallSeg(halfOpen, halfSpan, deckFloor, lowerTop);
      } else if (!isEntry) {
        pushWallSeg(-halfSpan, halfSpan, deckFloor, lowerTop);
      }

      // Upper frieze band immediately below upperDeckFloor.
      const friezeBottom = upperDeckFloor - friezeH;
      pushWallSeg(-halfSpan, halfSpan, friezeBottom, upperDeckFloor);

      // Doorway lintel on entrySide + twin tall Gothic belfry bays with stained-glass transoms.
      const bayBottom = isEntry ? Math.min(friezeBottom, lowerTop + 0.8) : lowerTop;
      if (isEntry && bayBottom > lowerTop) {
        pushWallSeg(-halfSpan, halfSpan, lowerTop, bayBottom);
      }
      const bayH = friezeBottom - bayBottom;
      if (bayH > 0.6) {
        const edgePierW = Math.min(1.4, spanLen * 0.16);
        const centerPierW = Math.min(0.84, spanLen * 0.1);
        pushWallSeg(-halfSpan, -halfSpan + edgePierW, bayBottom, friezeBottom);
        pushWallSeg(halfSpan - edgePierW, halfSpan, bayBottom, friezeBottom);
        pushWallSeg(-centerPierW * 0.5, centerPierW * 0.5, bayBottom, friezeBottom);

        // Glowing stained-glass lancet transoms recessed inside the twin upper bays.
        const glassH = Math.min(1.8, bayH * 0.35);
        const glassMinY = friezeBottom - glassH;
        const leftOpen0 = -halfSpan + edgePierW + 0.06;
        const leftOpen1 = -centerPierW * 0.5 - 0.06;
        const rightOpen0 = centerPierW * 0.5 + 0.06;
        const rightOpen1 = halfSpan - edgePierW - 0.06;
        pushWallSeg(
          leftOpen0,
          leftOpen1,
          glassMinY,
          friezeBottom - 0.04,
          glassMat,
          0.14,
          glassColor,
        );
        pushWallSeg(
          rightOpen0,
          rightOpen1,
          glassMinY,
          friezeBottom - 0.04,
          glassMat,
          0.14,
          glassColor,
        );
      }
    }

    // Internal perimeter helical staircase (deckFloor -> upperDeckFloor) matching deriveClockAstronomyTower.
    const stairW = Math.max(GOTHIC_CLEARANCE.MIN_STAIR_WIDTH, Math.min(2.0, innerHalf * 0.45));
    const atriumHalf = Math.max(0.5, innerHalf - stairW);
    const flightRun = atriumHalf * 2;
    const flightCount = Math.max(4, Math.ceil(upperDeckHeight / (flightRun * 0.65)));
    const risePerFlight = upperDeckHeight / flightCount;
    const startWall = entrySide === 'west' ? 2 : 0;
    const innerRailT = 0.24;
    const innerRailOffset = atriumHalf - innerRailT * 0.5;
    const stepsPerFlight = Math.max(6, Math.min(12, Math.round(flightRun / 0.55)));
    const treadRun = flightRun / stepsPerFlight;
    const treadThick = Math.max(0.16, risePerFlight / stepsPerFlight + 0.06);
    const slopeLen = Math.hypot(flightRun, risePerFlight);
    const pitch = Math.atan2(risePerFlight, flightRun);
    const flightStanchionCount = Math.max(3, Math.min(10, Math.round(flightRun / 1.1)));
    const cornerBounds = [
      [-innerHalf, -atriumHalf, atriumHalf, innerHalf],
      [atriumHalf, innerHalf, atriumHalf, innerHalf],
      [atriumHalf, innerHalf, -innerHalf, -atriumHalf],
      [-innerHalf, -atriumHalf, -innerHalf, -atriumHalf],
    ];

    for (let i = 0; i < flightCount; i++) {
      const wallIdx = (startWall + i) % 4;
      const y0 = deckFloor + i * risePerFlight;
      const y1 = i === flightCount - 1 ? upperDeckFloor : deckFloor + (i + 1) * risePerFlight;
      const midY = (y0 + y1) * 0.5;
      const stairYaw = yaw - (wallIdx * Math.PI) / 2;

      for (let s = 0; s < stepsPerFlight; s++) {
        const t = (s + 0.5) / stepsPerFlight;
        const along = -atriumHalf + t * flightRun;
        const sy = y0 + t * risePerFlight - treadThick * 0.5;
        let lx = 0;
        let ln = 0;
        if (wallIdx === 0) {
          lx = -(atriumHalf + stairW * 0.5);
          ln = along;
        } else if (wallIdx === 1) {
          lx = along;
          ln = atriumHalf + stairW * 0.5;
        } else if (wallIdx === 2) {
          lx = atriumHalf + stairW * 0.5;
          ln = -along;
        } else {
          lx = -along;
          ln = -(atriumHalf + stairW * 0.5);
        }
        const [tx, tz] = toWorldXZ(lx, ln);
        collector.pushBox([tx, sy, tz], [stairW - 0.04, treadThick, treadRun + 0.04], stoneMat, {
          rotation: [0, stairYaw, 0],
        });
      }

      // Inner sloped stone balustrade and wrought-iron handrail along the central atrium edge.
      let rxL = 0;
      let rnL = 0;
      if (wallIdx === 0) rxL = -innerRailOffset;
      else if (wallIdx === 1) rnL = innerRailOffset;
      else if (wallIdx === 2) rxL = innerRailOffset;
      else rnL = -innerRailOffset;
      const [rx, rz] = toWorldXZ(rxL, rnL);
      collector.pushBox(
        [rx, midY + parapetH * 0.32, rz],
        [innerRailT, parapetH * 0.64, slopeLen],
        stoneMat,
        {
          rotation: [pitch, stairYaw, 0],
          order: 'YXZ',
        },
      );
      collector.pushBox([rx, midY + parapetH, rz], [innerRailT * 0.6, 0.1, slopeLen], ironMat, {
        rotation: [pitch, stairYaw, 0],
        order: 'YXZ',
      });

      // Wrought-iron stanchions connecting sloped stone balustrade to iron handrail.
      for (let s = 0; s < flightStanchionCount; s++) {
        const t = (s + 0.5) / flightStanchionCount;
        const along = -atriumHalf + t * flightRun;
        const stairY = y0 + t * (y1 - y0);
        let sxL = 0;
        let snL = 0;
        if (wallIdx === 0) {
          sxL = -innerRailOffset;
          snL = along;
        } else if (wallIdx === 1) {
          sxL = along;
          snL = innerRailOffset;
        } else if (wallIdx === 2) {
          sxL = innerRailOffset;
          snL = -along;
        } else {
          sxL = -along;
          snL = -innerRailOffset;
        }
        const [stx, stz] = toWorldXZ(sxL, snL);
        collector.pushBox(
          [stx, stairY + parapetH * 0.75, stz],
          [0.07, parapetH * 0.5, 0.07],
          ironMat,
          {
            rotation: [0, stairYaw, 0],
          },
        );
      }

      // Solid stone spandrel wall beneath Flight 0 so the lower deck underside stays sealed.
      if (i === 0) {
        const spandrelH = Math.max(0.4, risePerFlight * 0.5);
        collector.pushBox(
          [rx, deckFloor + spandrelH * 0.5, rz],
          [innerRailT - 0.02, spandrelH, flightRun - 0.04],
          stoneMat,
          {
            rotation: [0, stairYaw, 0],
          },
        );
      }

      // Intermediate corner landing slab connecting flight i to flight i + 1.
      if (i < flightCount - 1) {
        const [lx0, lx1, ln0, ln1] = cornerBounds[wallIdx];
        const [cx, cz] = toWorldXZ((lx0 + lx1) * 0.5, (ln0 + ln1) * 0.5);
        collector.pushBox(
          [cx, y1 - 0.14, cz],
          [lx1 - lx0 - 0.04, 0.28, ln1 - ln0 - 0.04],
          stoneMat,
          {
            rotation: [0, yaw, 0],
          },
        );
      }
    }

    // Upper belfry walkable deck slabs at upperDeckFloor with stairwell opening + inner guardrail.
    const lastWall = (startWall + flightCount - 1) % 4;
    const deckThick = 0.32;
    const pushUpperDeckSlab = (lx0, lx1, ln0, ln1) => {
      const [dx, dz] = toWorldXZ((lx0 + lx1) * 0.5, (ln0 + ln1) * 0.5);
      collector.pushBox(
        [dx, upperDeckFloor - deckThick * 0.5, dz],
        [lx1 - lx0 - 0.02, deckThick, ln1 - ln0 - 0.02],
        stoneMat,
        {
          rotation: [0, yaw, 0],
        },
      );
    };
    const pushUpperGuardrail = (lx, ln, w, d) => {
      const [gx, gz] = toWorldXZ(lx, ln);
      collector.pushBox(
        [gx, upperDeckFloor + parapetH * 0.35, gz],
        [w, parapetH * 0.7, d],
        stoneMat,
        {
          rotation: [0, yaw, 0],
        },
      );
      collector.pushBox(
        [gx, upperDeckFloor + parapetH, gz],
        [w > d ? w : w * 0.65, 0.1, d > w ? d : d * 0.65],
        ironMat,
        {
          rotation: [0, yaw, 0],
        },
      );
      const spanLen = Math.max(w, d);
      const guardStanchionCount = Math.max(2, Math.min(10, Math.round(spanLen / 1.1)));
      for (let s = 0; s < guardStanchionCount; s++) {
        const offset = -spanLen * 0.5 + ((s + 0.5) / guardStanchionCount) * spanLen;
        const [stx, stz] = w > d ? toWorldXZ(lx + offset, ln) : toWorldXZ(lx, ln + offset);
        collector.pushBox(
          [stx, upperDeckFloor + parapetH * 0.75, stz],
          [0.07, parapetH * 0.5, 0.07],
          ironMat,
          {
            rotation: [0, yaw, 0],
          },
        );
      }
    };
    if (lastWall === 0) {
      pushUpperDeckSlab(-atriumHalf, innerHalf, -innerHalf, innerHalf);
      pushUpperDeckSlab(-innerHalf, -atriumHalf, atriumHalf, innerHalf);
      pushUpperGuardrail(
        -innerRailOffset,
        (-innerHalf + atriumHalf) * 0.5,
        innerRailT,
        innerHalf + atriumHalf,
      );
    } else if (lastWall === 1) {
      pushUpperDeckSlab(-innerHalf, innerHalf, -innerHalf, atriumHalf);
      pushUpperDeckSlab(atriumHalf, innerHalf, atriumHalf, innerHalf);
      pushUpperGuardrail(
        (-innerHalf + atriumHalf) * 0.5,
        innerRailOffset,
        innerHalf + atriumHalf,
        innerRailT,
      );
    } else if (lastWall === 2) {
      pushUpperDeckSlab(-innerHalf, atriumHalf, -innerHalf, innerHalf);
      pushUpperDeckSlab(atriumHalf, innerHalf, -innerHalf, -atriumHalf);
      pushUpperGuardrail(
        innerRailOffset,
        (innerHalf - atriumHalf) * 0.5,
        innerRailT,
        innerHalf + atriumHalf,
      );
    } else {
      pushUpperDeckSlab(-innerHalf, innerHalf, -atriumHalf, innerHalf);
      pushUpperDeckSlab(-innerHalf, -atriumHalf, -innerHalf, -atriumHalf);
      pushUpperGuardrail(
        (innerHalf - atriumHalf) * 0.5,
        -innerRailOffset,
        innerHalf + atriumHalf,
        innerRailT,
      );
    }

    // Full 4-sided perimeter parapet with dark-slate coping around the 45.00 m upper belfry deck.
    const upperEwLen = Math.max(0.1, width - wallT * 2);
    const upperEwCapLen = Math.max(0.1, width - wallT * 2 - 0.08);
    const upperSides = [
      [0, railOffset, width, wallT, 0, railOffset, width + 0.08, wallT + 0.08],
      [0, -railOffset, width, wallT, 0, -railOffset, width + 0.08, wallT + 0.08],
      [railOffset, 0, wallT, upperEwLen, railOffset, 0, wallT + 0.08, upperEwCapLen],
      [-railOffset, 0, wallT, upperEwLen, -railOffset, 0, wallT + 0.08, upperEwCapLen],
    ];
    for (const [lx, ln, sw, sd, capLx, capLn, capSw, capSd] of upperSides) {
      const [rx, rz] = toWorldXZ(lx, ln);
      collector.pushBox([rx, upperDeckFloor + parapetH * 0.5, rz], [sw, parapetH, sd], stoneMat, {
        rotation: [0, yaw, 0],
      });
      const [cx, cz] = toWorldXZ(capLx, capLn);
      collector.pushBox(
        [cx, upperDeckFloor + parapetH + 0.06, cz],
        [capSw, 0.12, capSd],
        slateMat,
        {
          rotation: [0, yaw, 0],
        },
      );
    }
  }

  // Open astronomy observatory canopy: 4 corner iron columns, ring beam, diagonal truss,
  // axial spindle-mounted armillary rings, and dark-slate spire seated directly on the ring beam.
  const domeBaseY = canopyBaseFloor + 3.4;
  const colOffset = halfW - 0.45;
  const beamH = 0.24;
  const beamY = domeBaseY + beamH * 0.5;
  const spireBaseY = domeBaseY + beamH;
  for (const sx of [-1, 1]) {
    for (const sn of [-1, 1]) {
      const [px, pz] = toWorldXZ(sx * colOffset, sn * colOffset);
      collector.pushBox([px, canopyBaseFloor + 1.7, pz], [0.24, 3.4, 0.24], ironMat, {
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
    const far = createInstanceCollector(boxGeo);
    const farShaftH = canopyBaseFloor - foundationBase;
    far.pushBox([x, foundationBase + farShaftH * 0.5, z], [width, farShaftH, width], stoneMat, {
      rotation: [0, yaw, 0],
    });
    for (const sx of [-1, 1]) {
      for (const sn of [-1, 1]) {
        const [px, pz] = toWorldXZ(sx * colOffset, sn * colOffset);
        far.pushBox([px, canopyBaseFloor + 1.7, pz], [0.24, 3.4, 0.24], ironMat, {
          rotation: [0, yaw, 0],
        });
      }
    }
    far.pushBox([x, beamY, z], [ringSpan, beamH, ringSpan], ironMat, {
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
  const bottomLandingDepth = Math.max(0, finiteOr(def.bottomLandingDepth, landingDepth));
  const topLandingDepth = Math.max(0, finiteOr(def.topLandingDepth, landingDepth));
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
  const collector = createInstanceCollector(boxGeo);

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
  const hasPierBase = typeof def.pierBase === 'number' && Number.isFinite(def.pierBase);
  const basePierW = Math.min(0.44, railThickness + 0.16);
  const groundedPierW = Math.max(basePierW, 0.68);
  let bottomPierSpec = null;
  let topPierSpec = null;
  if (bottomLandingDepth > 0) {
    const [bx, bz] = toWorldXZ(0, -halfRun - bottomLandingDepth * 0.5);
    collector.pushBox(
      [bx, floor + deckOffset - 0.16, bz],
      [width + railThickness * 2, 0.32, bottomLandingDepth],
      stoneMat,
      {
        rotation: [0, yaw, 0],
      },
    );
    const hasBottomPierBase =
      typeof def.bottomPierBase === 'number' && Number.isFinite(def.bottomPierBase);
    const bottomPierBase = hasBottomPierBase
      ? def.bottomPierBase
      : def.groundBottomLanding === true && hasPierBase
        ? def.pierBase
        : null;
    if (bottomPierBase !== null && bottomPierBase < floor + deckOffset - 0.32) {
      const bottomBasePierD = Math.min(0.44, Math.max(0.24, bottomLandingDepth * 0.45));
      const bottomGroundedPierD = Math.min(bottomLandingDepth, Math.max(bottomBasePierD, 0.68));
      const bottomPierH = floor + deckOffset - 0.32 - bottomPierBase;
      const bottomFootH = Math.min(1.8, bottomPierH * 0.5);
      const bottomPierLn = -halfRun - bottomLandingDepth + bottomGroundedPierD * 0.5;
      bottomPierSpec = {
        baseY: bottomPierBase,
        height: bottomPierH,
        depth: bottomGroundedPierD,
        ln: bottomPierLn,
      };
      for (const side of [-1, 1]) {
        const [px, pz] = toWorldXZ(side * (halfW + railThickness * 0.5), bottomPierLn);
        collector.pushBox(
          [px, bottomPierBase + 0.01 + (bottomPierH - 0.01) * 0.5, pz],
          [groundedPierW, bottomPierH - 0.01, bottomGroundedPierD],
          stoneMat,
          {
            rotation: [0, yaw, 0],
          },
        );
        collector.pushBox(
          [px, bottomPierBase + bottomFootH * 0.5, pz],
          [groundedPierW + 0.36, bottomFootH, bottomGroundedPierD + 0.36],
          slateMat,
          {
            rotation: [0, yaw, 0],
          },
        );
      }
    }
  }
  if (topLandingDepth > 0) {
    const [tx, tz] = toWorldXZ(0, halfRun + topLandingDepth * 0.5);
    collector.pushBox(
      [tx, topFloor + deckOffset - 0.16, tz],
      [width + railThickness * 2, 0.32, topLandingDepth],
      stoneMat,
      {
        rotation: [0, yaw, 0],
      },
    );
    const topPierBase = hasPierBase && def.pierBase < floor ? def.pierBase : floor;
    const isTopGrounded = topPierBase < floor;
    const pierH = topFloor + deckOffset - 0.32 - topPierBase;
    const topBasePierD = Math.min(0.44, Math.max(0.24, topLandingDepth * 0.45));
    const topGroundedPierD = Math.min(topLandingDepth, Math.max(topBasePierD, 0.68));
    if (pierH > 0.05) {
      const pierW = isTopGrounded ? groundedPierW : basePierW;
      const pierD = isTopGrounded ? topGroundedPierD : topBasePierD;
      const pierLn = halfRun + topLandingDepth - pierD * 0.5;
      const footH = isTopGrounded ? Math.min(1.8, pierH * 0.5) : 0;
      if (isTopGrounded) {
        topPierSpec = {
          baseY: topPierBase,
          height: pierH,
          depth: pierD,
          ln: pierLn,
        };
      }
      for (const side of [-1, 1]) {
        const [px, pz] = toWorldXZ(side * (halfW + railThickness * 0.5), pierLn);
        const stonePierMinY = isTopGrounded ? topPierBase + 0.01 : topPierBase;
        const stonePierH = isTopGrounded ? pierH - 0.01 : pierH;
        collector.pushBox(
          [px, stonePierMinY + stonePierH * 0.5, pz],
          [pierW, stonePierH, pierD],
          stoneMat,
          {
            rotation: [0, yaw, 0],
          },
        );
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
  }

  // Twin sloped stone stringer beams under treads, balustrades, wrought-iron stanchions, handrails,
  // top-landing side railings, and newel lanterns.
  const slopeLen = Math.hypot(run, rise);
  const pitch = Math.atan2(rise, run);
  const midY = (floor + topFloor) * 0.5;
  const railOffset = halfW + railThickness * 0.5;
  const stanchionCount = Math.max(3, Math.min(10, Math.round(run / 1.1)));
  const landingStanchions =
    topLandingDepth > 0 ? Math.max(1, Math.min(4, Math.round(topLandingDepth / 0.8))) : 0;
  const bottomRailSides = new Set(
    Array.isArray(def.bottomLandingRailSides) ? def.bottomLandingRailSides : [],
  );
  const hasBottomLeftRail = bottomRailSides.has('left');
  const hasBottomRightRail = bottomRailSides.has('right');
  const hasBottomBackRail = bottomRailSides.has('back');
  const bottomLandingStanchions =
    bottomLandingDepth > 0 ? Math.max(1, Math.min(4, Math.round(bottomLandingDepth / 0.8))) : 0;
  const endPostH = railHeight + 0.1;
  const endPostSize = railThickness + 0.06;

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

    // Opt-in side railings along the bottom landing depth.
    if (
      bottomLandingDepth > 0 &&
      ((side === -1 && hasBottomLeftRail) || (side === 1 && hasBottomRightRail))
    ) {
      const landingRailLen = Math.max(0.05, bottomLandingDepth - endPostSize * 0.5);
      const landingMidLn = -halfRun - landingRailLen * 0.5;
      const [lx, lz] = toWorldXZ(side * railOffset, landingMidLn);
      collector.pushBox(
        [lx, floor + railHeight * 0.35, lz],
        [railThickness, railHeight * 0.7, landingRailLen],
        stoneMat,
        {
          rotation: [0, yaw, 0],
        },
      );
      collector.pushBox(
        [lx, floor + railHeight, lz],
        [railThickness * 0.65, 0.1, landingRailLen],
        ironMat,
        {
          rotation: [0, yaw, 0],
        },
      );
      for (let i = 0; i < bottomLandingStanchions; i++) {
        const t = (i + 0.5) / bottomLandingStanchions;
        const ln = -halfRun - t * landingRailLen;
        const [stx, stz] = toWorldXZ(side * railOffset, ln);
        collector.pushBox(
          [stx, floor + railHeight * 0.75, stz],
          [0.07, railHeight * 0.5, 0.07],
          ironMat,
          {
            rotation: [0, yaw, 0],
          },
        );
      }
      const [ex, ez] = toWorldXZ(
        side * railOffset,
        -halfRun - bottomLandingDepth + endPostSize * 0.5,
      );
      collector.pushBox(
        [ex, floor + endPostH * 0.5, ez],
        [endPostSize, endPostH, endPostSize],
        slateMat,
        {
          rotation: [0, yaw, 0],
        },
      );
    }

    // Extended side railings along the elevated top landing depth.
    if (topLandingDepth > 0) {
      const landingRailLen = Math.max(0.05, topLandingDepth - endPostSize * 0.5);
      const landingMidLn = halfRun + landingRailLen * 0.5;
      const [lx, lz] = toWorldXZ(side * railOffset, landingMidLn);
      collector.pushBox(
        [lx, topFloor + railHeight * 0.35, lz],
        [railThickness, railHeight * 0.7, landingRailLen],
        stoneMat,
        {
          rotation: [0, yaw, 0],
        },
      );
      collector.pushBox(
        [lx, topFloor + railHeight, lz],
        [railThickness * 0.65, 0.1, landingRailLen],
        ironMat,
        {
          rotation: [0, yaw, 0],
        },
      );
      for (let i = 0; i < landingStanchions; i++) {
        const t = (i + 0.5) / landingStanchions;
        const ln = halfRun + t * landingRailLen;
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
      const [ex, ez] = toWorldXZ(side * railOffset, halfRun + topLandingDepth - endPostSize * 0.5);
      collector.pushBox(
        [ex, topFloor + endPostH * 0.5, ez],
        [endPostSize, endPostH, endPostSize],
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

  // Opt-in back railing along the outer edge of the bottom landing.
  if (bottomLandingDepth > 0 && hasBottomBackRail) {
    const postLn = -halfRun - bottomLandingDepth + endPostSize * 0.5;
    const backRailLen = Math.max(0.05, railOffset * 2 - endPostSize);
    const backStanchions = Math.max(1, Math.min(4, Math.round(backRailLen / 0.8)));
    const [bx, bz] = toWorldXZ(0, postLn);
    collector.pushBox(
      [bx, floor + railHeight * 0.35, bz],
      [backRailLen, railHeight * 0.7, railThickness],
      stoneMat,
      {
        rotation: [0, yaw, 0],
      },
    );
    collector.pushBox(
      [bx, floor + railHeight, bz],
      [backRailLen, 0.1, railThickness * 0.65],
      ironMat,
      {
        rotation: [0, yaw, 0],
      },
    );
    for (let i = 0; i < backStanchions; i++) {
      const t = (i + 0.5) / backStanchions;
      const lx = -backRailLen * 0.5 + t * backRailLen;
      const [stx, stz] = toWorldXZ(lx, postLn);
      collector.pushBox(
        [stx, floor + railHeight * 0.75, stz],
        [0.07, railHeight * 0.5, 0.07],
        ironMat,
        {
          rotation: [0, yaw, 0],
        },
      );
    }
    for (const side of [-1, 1]) {
      if ((side === -1 && hasBottomLeftRail) || (side === 1 && hasBottomRightRail)) {
        continue;
      }
      const [ex, ez] = toWorldXZ(side * railOffset, postLn);
      collector.pushBox(
        [ex, floor + endPostH * 0.5, ez],
        [endPostSize, endPostH, endPostSize],
        slateMat,
        {
          rotation: [0, yaw, 0],
        },
      );
    }
  }

  const out = {
    id: def.id ?? 'gothic-staircase',
    instances: collector.instances,
    instanceCount: collector.instances.length,
  };
  if (def.farLod !== false) {
    const far = createInstanceCollector(boxGeo);
    const totalW = width + railThickness * 2;
    const rampThick = Math.max(0.32, treadThick);
    const [rx, rz] = toWorldXZ(0, 0);
    far.pushBox([rx, midY - rampThick * 0.5, rz], [totalW, rampThick, slopeLen], stoneMat, {
      rotation: [pitch, yaw, 0],
      order: 'YXZ',
    });
    if (bottomLandingDepth > 0) {
      const [bx, bz] = toWorldXZ(0, -halfRun - bottomLandingDepth * 0.5);
      far.pushBox(
        [bx, floor + deckOffset - 0.16, bz],
        [totalW, 0.32, bottomLandingDepth],
        stoneMat,
        {
          rotation: [0, yaw, 0],
        },
      );
      if (bottomPierSpec) {
        const [px, pz] = toWorldXZ(0, bottomPierSpec.ln);
        far.pushBox(
          [px, bottomPierSpec.baseY + bottomPierSpec.height * 0.5, pz],
          [Math.max(groundedPierW, width * 0.72), bottomPierSpec.height, bottomPierSpec.depth],
          stoneMat,
          {
            rotation: [0, yaw, 0],
          },
        );
      }
    }
    if (topLandingDepth > 0) {
      const [tx, tz] = toWorldXZ(0, halfRun + topLandingDepth * 0.5);
      far.pushBox(
        [tx, topFloor + deckOffset - 0.16, tz],
        [totalW, 0.32, topLandingDepth],
        stoneMat,
        {
          rotation: [0, yaw, 0],
        },
      );
      if (topPierSpec) {
        const [px, pz] = toWorldXZ(0, topPierSpec.ln);
        far.pushBox(
          [px, topPierSpec.baseY + topPierSpec.height * 0.5, pz],
          [Math.max(groundedPierW, width * 0.72), topPierSpec.height, topPierSpec.depth],
          stoneMat,
          {
            rotation: [0, yaw, 0],
          },
        );
      }
    }
    out.farInstances = far.instances;
  }
  return out;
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
  const collector = createInstanceCollector(boxGeo);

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

  const out = {
    id: def.id ?? 'gothic-balcony',
    instances: collector.instances,
    instanceCount: collector.instances.length,
  };
  if (def.farLod !== false) {
    const far = createInstanceCollector(boxGeo);
    far.pushBox(
      [x, floor + deckOffset - slabThick * 0.5, z],
      [width + railThickness * 2, slabThick, depth + railThickness],
      stoneMat,
      { rotation: [0, yaw, 0] },
    );
    const farParapetH = Math.max(0.1, railHeight - deckOffset);
    far.pushBox(
      [fx, floor + deckOffset + farParapetH * 0.5, fz],
      [width + railThickness * 2, farParapetH, railThickness],
      slateMat,
      { rotation: [0, yaw, 0] },
    );
    if (pierBase !== null) {
      const farPierTopY = floor - 0.36;
      const farPierH = farPierTopY - pierBase;
      const pierW = width * 0.82;
      const pierD = Math.min(1.0, depth * 0.38);
      const [px, pz] = toWorldXZ(0, -halfD + pierD * 0.5);
      far.pushBox([px, pierBase + farPierH * 0.5, pz], [pierW, farPierH, pierD], stoneMat, {
        rotation: [0, yaw, 0],
      });
    }
    out.farInstances = far.instances;
  }
  return out;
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
  const collector = createInstanceCollector(boxGeo);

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
    [totalDeckW + 0.36, corniceH, Math.max(0.1, length - 0.04)],
    slateMat,
    {
      rotation: [0, yaw, 0],
    },
  );

  // Flanking crenellated parapets + flush slate coping + glowing guide lanterns.
  const railOffset = halfW + railThickness * 0.5;
  const copingH = 0.14;
  const parapetBaseY = floor + deckOffset;
  const copingBottomY = Math.max(parapetBaseY + 0.1, floor + parapetH - copingH * 0.5);
  const parapetWallH = copingBottomY - parapetBaseY;
  const copingY = copingBottomY + copingH * 0.5;
  for (const side of [-1, 1]) {
    const [rx, rz] = toWorldXZ(side * railOffset, 0);
    collector.pushBox(
      [rx, parapetBaseY + parapetWallH * 0.5, rz],
      [railThickness, parapetWallH, length],
      stoneMat,
      {
        rotation: [0, yaw, 0],
      },
    );
    collector.pushBox([rx, copingY, rz], [railThickness + 0.12, copingH, length], slateMat, {
      rotation: [0, yaw, 0],
    });
  }

  // Grounded stone piers extending cleanly to pierBase (abyss plane z = -20.25) + pointed stone arches.
  const pierCount = archBays + 1;
  const bayLen = length / archBays;
  const pierH = Math.max(2.0, pierTopY - pierBase);
  const capH = Math.min(0.7, pierH * 0.25);
  const footH = Math.min(2.0, Math.max(0.25, pierH - capH - 0.5));
  const pierColBottom = pierBase + footH;
  const pierColH = Math.max(0.25, pierTopY - capH - pierColBottom);
  const pierThick = 1.9;
  const pierW = totalDeckW + 0.6;

  for (let i = 0; i < pierCount; i++) {
    const ln = -halfL + 1.0 + (i / (pierCount - 1)) * (length - 2.0);
    const [px, pz] = toWorldXZ(0, ln);
    // Main grounded stone pier column (stacked between abyss footing and upper capital).
    collector.pushBox(
      [px, pierColBottom + pierColH * 0.5, pz],
      [pierW, pierColH, pierThick],
      stoneMat,
      {
        rotation: [0, yaw, 0],
      },
    );
    collector.pushBox(
      [px, pierBase + footH * 0.5, pz],
      [pierW + 1.1, footH, pierThick + 1.1],
      slateMat,
      {
        rotation: [0, yaw, 0],
      },
    );
    collector.pushBox(
      [px, pierTopY - capH * 0.5, pz],
      [pierW + 0.45, capH, pierThick + 0.45],
      slateMat,
      {
        rotation: [0, yaw, 0],
      },
    );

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
      // Spandrel infill wall above arch crown (kept clear of adjacent pier capitals).
      const spandrelLen = Math.min(bayLen * 0.55, Math.max(0.2, span - (pierThick + 0.45) - 0.04));
      const [mx, mz] = toWorldXZ(0, midLn);
      collector.pushBox([mx, pierTopY - 0.55, mz], [totalDeckW - 0.6, 1.1, spandrelLen], stoneMat, {
        rotation: [0, yaw, 0],
      });
    }
  }

  const out = {
    id: def.id ?? 'arched-viaduct',
    instances: collector.instances,
    instanceCount: collector.instances.length,
  };
  if (def.farLod !== false) {
    const far = createInstanceCollector(boxGeo);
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

function pushOctagonalEntryParapets(
  collector,
  toWorldXZ,
  yaw,
  entryIdx,
  axis,
  ringR,
  opening,
  openingOffset,
  wallT,
  floor,
  parapetH,
  stoneMat,
  slateMat,
) {
  const merlonCount = 8;
  const halfAngle = Math.PI / merlonCount;
  const edgeLen = 2 * ringR * Math.sin(halfAngle);
  const openStart = openingOffset - opening * 0.5;
  const openEnd = openingOffset + opening * 0.5;
  const merlonExt = 0.09 / edgeLen;
  const jambInset = (wallT * 0.5 * Math.tan(halfAngle)) / edgeLen;
  const prevEdge = (entryIdx + merlonCount - 1) % merlonCount;

  const copingH = 0.14;
  const wallH = Math.max(0.1, parapetH - copingH * 0.5);
  const copingY = floor + wallH + copingH * 0.5;

  for (const edgeIdx of [prevEdge, entryIdx]) {
    const aAngle = (edgeIdx * Math.PI * 2) / merlonCount;
    const bAngle = (((edgeIdx + 1) % merlonCount) * Math.PI * 2) / merlonCount;
    const ax = Math.sin(aAngle) * ringR;
    const an = -Math.cos(aAngle) * ringR;
    const bx = Math.sin(bAngle) * ringR;
    const bn = -Math.cos(bAngle) * ringR;
    const uA = axis === 'x' ? ax : an;
    const uB = axis === 'x' ? bx : bn;
    const tA = (openStart - uA) / (uB - uA);
    const tB = (openEnd - uA) / (uB - uA);
    const tOpen0 = Math.min(tA, tB);
    const tOpen1 = Math.max(tA, tB);

    const parts = [
      [0, Math.min(1, tOpen0), false, tOpen0 > 0 && tOpen0 < 1],
      [Math.max(0, tOpen1), 1, tOpen1 > 0 && tOpen1 < 1, false],
    ];
    const segA = yaw + ((edgeIdx + 0.5) * Math.PI * 2) / merlonCount;

    for (const [rawS0, rawS1, clipStart, clipEnd] of parts) {
      if (rawS1 <= rawS0) continue;
      let s0 = rawS0;
      let s1 = rawS1;
      if (edgeIdx === prevEdge && s0 === 0) s0 -= merlonExt;
      if (edgeIdx === entryIdx && s1 === 1) s1 += merlonExt;
      if (clipStart) s0 += jambInset;
      if (clipEnd) s1 -= jambInset;
      const segLen = (s1 - s0) * edgeLen;
      if (segLen <= 0.1) continue;
      const sMid = (s0 + s1) * 0.5;
      const midLx = ax + sMid * (bx - ax);
      const midLn = an + sMid * (bn - an);
      const [wx, wz] = toWorldXZ(midLx, midLn);
      collector.pushBox([wx, floor + wallH * 0.5, wz], [segLen, wallH, wallT], stoneMat, {
        rotation: [0, segA, 0],
      });
      collector.pushBox([wx, copingY, wz], [segLen, copingH, wallT + 0.08], slateMat, {
        rotation: [0, segA, 0],
      });
    }
  }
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
  openingOffset = 0,
) {
  const offset = finiteOr(openingOffset, 0);
  const halfOpen = opening > 0 ? Math.min(spanHalf - 0.4, opening * 0.5) : 0;
  let segments;
  if (halfOpen > 0) {
    const openStart = Math.max(-spanHalf, Math.min(spanHalf, offset - halfOpen));
    const openEnd = Math.max(-spanHalf, Math.min(spanHalf, offset + halfOpen));
    segments = [
      [-spanHalf, openStart],
      [openEnd, spanHalf],
    ];
  } else {
    segments = [[-spanHalf, spanHalf]];
  }

  const copingH = 0.14;
  const wallH = Math.max(0.1, parapetH - copingH * 0.5);
  const copingY = floor + wallH + copingH * 0.5;
  for (const [a, b] of segments) {
    const segLen = b - a;
    if (segLen <= 0.1) continue;
    const mid = (a + b) * 0.5;
    const [wx, wz] = axis === 'x' ? toWorldXZ(mid, fixedCoord) : toWorldXZ(fixedCoord, mid);
    const sx = axis === 'x' ? segLen : wallT;
    const sz = axis === 'x' ? wallT : segLen;
    collector.pushBox([wx, floor + wallH * 0.5, wz], [sx, wallH, sz], stoneMat, {
      rotation: [0, yaw, 0],
    });
    collector.pushBox([wx, copingY, wz], [sx + 0.08, copingH, sz + 0.08], slateMat, {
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
  const collector = createInstanceCollector(boxGeo);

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
  const footH = Math.min(2.2, Math.max(0.25, pierH - 0.5));
  const pierColBottom = pierBase + footH;
  const pierColH = Math.max(0.25, pierTopY - pierColBottom);
  for (const sx of [-1, 0, 1]) {
    for (const sn of [-1, 1]) {
      const [px, pz] = toWorldXZ(sx * (halfW - 3.2), sn * (halfD - 3.2));
      collector.pushBox([px, pierColBottom + pierColH * 0.5, pz], [3.6, pierColH, 3.6], stoneMat, {
        rotation: [0, yaw, 0],
      });
      collector.pushBox([px, pierBase + footH * 0.5, pz], [4.6, footH, 4.6], slateMat, {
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
    const far = createInstanceCollector(boxGeo);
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

  const boxGeo = getGothicGeometry(geometries, 'unit-box');
  const gableGeo = getGothicGeometry(geometries, 'gable-prism');
  const discGeo = getGothicGeometry(geometries, 'clock-disc');
  const ringGeo = getGothicGeometry(geometries, 'rose-ring');
  const stoneMat = getGothicMaterial(materials, 'weathered-stone');
  const slateMat = getGothicMaterial(materials, 'dark-slate');
  const ironMat = getGothicMaterial(materials, 'wrought-iron');
  const glassMat = getGothicMaterial(materials, 'stained-glass');

  const { z, toWorldXZ } = createLocalTransform(x, north, yaw);
  const collector = createInstanceCollector(boxGeo);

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

  // Flanking stone nave walls framed with dado, lintel, and piers around stained-glass lancets.
  const wallOffset = halfW + wallT * 0.5;
  const bays = Math.max(3, Math.min(6, Math.round(length / 5.5)));
  const bayLen = length / bays;
  const glassW = Math.min(bayLen * 0.42, Math.max(0.4, bayLen - 0.36));
  const glassH = Math.max(0.5, Math.min(height - 0.6, height * 0.48));
  const dadoH = Math.max(0.3, Math.min(height - glassH - 0.3, height * 0.3));
  const glassBottomY = floor + dadoH;
  const glassTopY = glassBottomY + glassH;
  const lintelH = Math.max(0.18, height - dadoH - glassH);
  const endPierLen = (bayLen - glassW) * 0.5;
  const midPierLen = bayLen - glassW;
  const pierY = glassBottomY + glassH * 0.5;
  for (const side of [-1, 1]) {
    const [wx, wz] = toWorldXZ(side * wallOffset, 0);
    collector.pushBox([wx, floor + dadoH * 0.5, wz], [wallT, dadoH, length], stoneMat, {
      rotation: [0, yaw, 0],
    });
    collector.pushBox([wx, glassTopY + lintelH * 0.5, wz], [wallT, lintelH, length], stoneMat, {
      rotation: [0, yaw, 0],
    });
    for (const endLn of [-halfL + endPierLen * 0.5, halfL - endPierLen * 0.5]) {
      const [px, pz] = toWorldXZ(side * wallOffset, endLn);
      collector.pushBox([px, pierY, pz], [wallT, glassH, endPierLen], stoneMat, {
        rotation: [0, yaw, 0],
      });
    }
    for (let i = 1; i < bays; i++) {
      const pierLn = -halfL + i * bayLen;
      const [px, pz] = toWorldXZ(side * wallOffset, pierLn);
      collector.pushBox([px, pierY, pz], [wallT, glassH, midPierLen], stoneMat, {
        rotation: [0, yaw, 0],
      });
    }
    for (let i = 0; i < bays; i++) {
      const ln = -halfL + (i + 0.5) * bayLen;
      const [gx, gz] = toWorldXZ(side * wallOffset, ln);
      collector.pushBox([gx, pierY, gz], [0.16, glassH, glassW], glassMat, {
        rotation: [0, yaw, 0],
        color: i % 2 === 0 ? primaryGlass : secondaryGlass,
      });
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

  // Gable triangle dimensions matching the underside of the pitched slate roof.
  // Tuck 0.04 m into the 0.34 m slate roof thickness (still 0.30 m below the roof top)
  // and inset prism thickness from wallT so stone faces never Z-fight with walls, roof, or portal.
  const gableUndersideRise =
    1.25 + halfW * 0.52 * Math.tan(pitchAngle) - 0.17 / Math.cos(pitchAngle);
  const gableH = Math.max(0.2, gableUndersideRise + 0.04);
  const gableW = Math.min(halfW + wallT - 0.02, gableH / Math.tan(pitchAngle)) * 2;
  const gableT = Math.max(0.12, wallT - 0.06);

  // North apse wall with glowing rose window medallion and gable infill.
  if (closeNorth) {
    const northLn = halfL + wallT * 0.5;
    const [nx, nz] = toWorldXZ(0, northLn);
    collector.pushBox(
      [nx, floor + height * 0.5, nz],
      [width + wallT * 2, height, wallT],
      stoneMat,
      {
        rotation: [0, yaw, 0],
      },
    );
    collector.push(gableGeo, stoneMat, [nx, floor + height, nz], {
      rotation: [0, yaw, 0],
      scale: [gableW, gableH, gableT],
    });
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

  // Optional split south facade spandrel walls, header lintel, and gable infill flanking a central south opening.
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
    const headerH = Math.min(0.62, Math.max(0, height - GOTHIC_CLEARANCE.MIN_ARCH_HEIGHT));
    if (headerH > 0.05) {
      const headerT = Math.max(0.12, wallT - 0.16);
      const [hx, hz] = toWorldXZ(0, southLn + 0.06);
      collector.pushBox(
        [hx, floor + height - headerH * 0.5, hz],
        [halfOpen * 2, headerH, headerT],
        stoneMat,
        {
          rotation: [0, yaw, 0],
        },
      );
    }
    const [gx, gz] = toWorldXZ(0, southLn);
    collector.push(gableGeo, stoneMat, [gx, floor + height, gz], {
      rotation: [0, yaw, 0],
      scale: [gableW, gableH, gableT],
    });
  }

  const out = {
    id: def.id ?? 'candlelit-hall',
    instances: collector.instances,
    instanceCount: collector.instances.length,
  };
  if (def.farLod !== false) {
    const far = createInstanceCollector(boxGeo);
    const farHallH = floor + height - pierTopY;
    far.pushBox(
      [x, pierTopY + farHallH * 0.5, z],
      [width + wallT * 2, farHallH, length],
      stoneMat,
      {
        rotation: [0, yaw, 0],
      },
    );
    far.pushBox([x, floor + height + 1.2, z], [width + 1.0, 2.2, length + 0.6], slateMat, {
      rotation: [0, yaw, 0],
    });
    for (const sx of [-1, 1]) {
      for (const sn of [-0.65, 0.65]) {
        const [px, pz] = toWorldXZ(sx * (halfW - 0.8), sn * halfL);
        far.pushBox([px, pierBase + pierH * 0.5, pz], [2.4, pierH, 2.4], stoneMat, {
          rotation: [0, yaw, 0],
        });
      }
    }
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
  return createSpatialBatchedRuntime({
    scene,
    defs: moduleDefs,
    registry,
    options,
    defaults: {
      cellSize: GOTHIC_SPATIAL_CELL_SIZE,
      maxChunks: GOTHIC_MAX_CHUNKS,
      minCellInstances: GOTHIC_MIN_CELL_INSTANCES,
      lodHysteresis: GOTHIC_LOD_HYSTERESIS,
    },
    groupName: 'GothicCastleDistrict',
    chunkNamePrefix: 'Gothic_',
    defaultIdPrefix: 'gothic',
    statsEntryKey: 'modules',
    emissiveMaterialKeys: GOTHIC_EMISSIVE_MATERIALS,
    emissiveShader: GOTHIC_EMISSIVE_SHADER,
    sparseCellMergePolicy: 'overflow-coarsen',
    resolveLodDistances: resolveGothicLodDistances,
    lodMoveThresholdSq: 0,
    trackTriangles: true,
    onCreateMaterial(material, key) {
      const pbrSet = GOTHIC_MATERIAL_PBR_SETS[key];
      if (pbrSet) {
        applySharedCityPbrToMaterial(material, pbrSet, { worldSpace: true, contactAo: false });
        applyContactAoEdgeWearShader(material, { mode: 'world-terrace', primitiveEdges: true });
      }
    },
  });
}

export function buildGothicCastleRuntime(
  scene,
  moduleDefs = [],
  {
    pointScale = 1,
    particleDensity = 1,
    cellSize = GOTHIC_SPATIAL_CELL_SIZE,
    ...castleOptions
  } = {},
) {
  const castle = buildGothicCastleModules(scene, moduleDefs, undefined, {
    cellSize,
    ...castleOptions,
  });
  const candles = createGothicHallCandles(moduleDefs);

  return wrapDistrictRuntimeWithOverlayEffect({
    scene,
    runtime: castle,
    effect: candles,
    pointScale,
    particleDensity,
    methodNames: {
      setScale: 'setCandleScale',
      setDensity: 'setCandleDensity',
      update: 'updateCandles',
      getStats: 'getCandleStats',
    },
  });
}
