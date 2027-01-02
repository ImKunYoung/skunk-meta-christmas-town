import * as THREE from 'three';
import { createInstanceCollector, parseHexColor } from './batched-mesh-utils.js';
import { applySharedCityPbrToMaterial } from './city-pbr.js';
import { applyContactAoEdgeWearShader } from './contact-ao-edge-wear.js';
import { GRAPHICS_PRESETS, scaleParticleCount } from './graphics.js';
import { buildParticleVertexShader, createParticleShaderMaterial } from './particles.js';
import { createSpatialBatchedRuntime } from './spatial-batched-runtime.js';

export const WIZARDING_MODULE_KINDS = Object.freeze([
  'village-gateway',
  'cobble-street',
  'crooked-storefront',
  'village-square',
  'lantern-post',
]);

const WIZARDING_CLEARANCE = {
  MIN_GATEWAY_WIDTH: 2.6,
  MIN_GATEWAY_HEIGHT: 3.4,
  MIN_STREET_WIDTH: 3.6,
  MIN_SQUARE_WIDTH: 10.0,
  MIN_SQUARE_DEPTH: 10.0,
  CURB_HEIGHT: 1.05,
  CURB_THICKNESS: 0.42,
  PARAPET_HEIGHT: 1.1,
  PARAPET_THICKNESS: 0.48,
};

export const WIZARDING_SPATIAL_CELL_SIZE = 72;
export const WIZARDING_MAX_CHUNKS = 24;
export const WIZARDING_LOD_HYSTERESIS = 14;

// Isolated wizarding village performance budgets (independent of town overlays and Gothic castle).
export const WIZARDING_TRIANGLE_CEILING = 30_000;
export const WIZARDING_DRAW_CALL_CEILING = 28;
export const WIZARDING_MATERIAL_CEILING = 6;

const DEFAULT_BRICK_COLOR = 0xa86452;
const DEFAULT_WINDOW_GLOW = 0xffcf70;
const DEFAULT_LANTERN_GLOW = 0xffb84d;

const CANDLE_BODY_HEIGHT = 0.38;
const CANDLE_FLAME_HEIGHT = 0.15;
const CANDLE_MAX_BOB_AMP = 0.16;

function finiteOr(value, fallback) {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function positiveOr(value, fallback) {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : fallback;
}

function createSeededRandom(seed) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

function hashSeed(text, fallback = 4242) {
  if (typeof text !== 'string' || !text) return fallback >>> 0;
  let h = 2166136261 >>> 0;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h || fallback;
}

function resolveWizardingLodPreset(graphicsSettings) {
  if (typeof graphicsSettings === 'string') {
    return GRAPHICS_PRESETS[graphicsSettings] ?? GRAPHICS_PRESETS.high;
  }
  if (graphicsSettings && typeof graphicsSettings === 'object') {
    const base =
      typeof graphicsSettings.preset === 'string'
        ? (GRAPHICS_PRESETS[graphicsSettings.preset] ?? GRAPHICS_PRESETS.high)
        : GRAPHICS_PRESETS.high;
    return { ...base, ...graphicsSettings };
  }
  return GRAPHICS_PRESETS.high;
}

function resolveWizardingLodDistances(graphicsSettings) {
  const lodPreset = resolveWizardingLodPreset(graphicsSettings);
  const nearCullDist = Number.isFinite(lodPreset.overlayCullDistance)
    ? lodPreset.overlayCullDistance
    : GRAPHICS_PRESETS.high.overlayCullDistance;
  const farCullDist = Number.isFinite(lodPreset.drawDistance)
    ? lodPreset.drawDistance
    : GRAPHICS_PRESETS.high.drawDistance;
  const lodDist = Math.min(
    Number.isFinite(lodPreset.overlayLodDistance)
      ? lodPreset.overlayLodDistance
      : GRAPHICS_PRESETS.high.overlayLodDistance,
    farCullDist,
  );
  return { lodDist, nearCullDist, farCullDist };
}

const WIZARDING_MATERIAL_PBR_SETS = Object.freeze({
  'cobble-stone': 'paving',
  'aged-brick': 'masonry',
  'dark-timber': 'wood',
  'slate-roof': 'masonry',
  'wrought-iron': 'metal',
});

function getWizardingMaterialPreset(key) {
  switch (key) {
    case 'cobble-stone':
      return {
        color: 0x736b7b,
        roughness: 0.86,
        metalness: 0.04,
      };
    case 'aged-brick':
      return {
        color: 0xffffff,
        roughness: 0.82,
        metalness: 0.03,
      };
    case 'dark-timber':
      return {
        color: 0x3a2820,
        roughness: 0.78,
        metalness: 0.05,
      };
    case 'slate-roof':
      return {
        color: 0x262e42,
        roughness: 0.66,
        metalness: 0.14,
      };
    case 'wrought-iron':
      return {
        color: 0x1b1e28,
        roughness: 0.42,
        metalness: 0.74,
      };
    case 'bay-window-glow':
      return {
        color: 0xffffff,
        emissive: 0xffffff,
        emissiveIntensity: 1.45,
        roughness: 0.2,
        metalness: 0.05,
      };
    default:
      return undefined;
  }
}

const WIZARDING_EMISSIVE_MATERIALS = new Set(['bay-window-glow']);
const WIZARDING_EMISSIVE_SHADER = {
  cacheKey: 'wizarding-batched-emissive-vcolor',
  userDataFlag: 'wizardingBatchedEmissiveApplied',
};

const WIZARDING_GEOMETRY_FACTORIES = {
  'unit-box': () => new THREE.BoxGeometry(1, 1, 1),
  'oct-column': () => new THREE.CylinderGeometry(0.45, 0.52, 1, 8, 1),
  'taper-post': () => new THREE.CylinderGeometry(0.06, 0.1, 1, 6, 1),
  'spire-cap': () => new THREE.ConeGeometry(0.65, 1, 6, 1),
  'lantern-orb': () => new THREE.SphereGeometry(0.18, 6, 5),
  'iron-ring': () => new THREE.TorusGeometry(0.5, 0.055, 5, 10),
};

function getMaterial(materials, key) {
  return materials.get(key, getWizardingMaterialPreset(key));
}

function getGeometry(geometries, key) {
  return geometries.get(key, WIZARDING_GEOMETRY_FACTORIES[key]);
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

function addWallMountedFixture(
  collector,
  geometries,
  materials,
  toWorldXZ,
  {
    lx,
    wallLn,
    faceSign = 1,
    bracketY,
    yaw,
    embed = 0.12,
    outreach = 0.36,
    bracketWidth = 0.08,
    bracketHeight = 0.08,
    hangingBoard = null,
    lantern = null,
  },
) {
  const ironMat = getMaterial(materials, 'wrought-iron');
  const bracketLen = embed + outreach;
  const bracketCenterLn = wallLn + faceSign * (outreach - embed) * 0.5;
  const [bx, bz] = toWorldXZ(lx, bracketCenterLn);
  collector.pushBox([bx, bracketY, bz], [bracketWidth, bracketHeight, bracketLen], ironMat, {
    rotation: [0, yaw, 0],
  });

  if (hangingBoard) {
    const boardLn = wallLn + faceSign * hangingBoard.offsetLn;
    const [sx, sz] = toWorldXZ(lx, boardLn);
    collector.pushBox([sx, hangingBoard.y, sz], hangingBoard.size, hangingBoard.material, {
      rotation: [0, yaw, 0],
    });
    const boardTop = hangingBoard.y + hangingBoard.size[1] * 0.5;
    const rodBottom = boardTop - 0.03;
    const rodTop = bracketY;
    const rodH = Math.max(0.04, rodTop - rodBottom);
    const rodCenterY = (rodTop + rodBottom) * 0.5;
    const rodT = hangingBoard.rodThickness ?? 0.04;
    const halfSpan = hangingBoard.hangerSpacing ?? hangingBoard.size[2] * 0.32;
    for (const hangerSign of [-1, 1]) {
      const [hx, hz] = toWorldXZ(lx, boardLn + hangerSign * halfSpan);
      collector.pushBox([hx, rodCenterY, hz], [rodT, rodH, rodT], ironMat, {
        rotation: [0, yaw, 0],
      });
    }
  }

  if (lantern) {
    const capGeo = getGeometry(geometries, 'spire-cap');
    const orbGeo = getGeometry(geometries, 'lantern-orb');
    const glowMat = getMaterial(materials, 'bay-window-glow');
    const orbLn = wallLn + faceSign * (lantern.offsetLn ?? outreach - 0.06);
    const [ox, oz] = toWorldXZ(lx, orbLn);
    const [sx, sy, sz] = lantern.scale ?? [0.95, 1.15, 0.95];
    const orbTop = lantern.y + 0.18 * sy;
    const stemBottom = orbTop - 0.02;
    const stemTop = bracketY;
    const stemH = Math.max(0.04, stemTop - stemBottom);
    const stemT = lantern.stemThickness ?? 0.04;
    collector.pushBox([ox, (stemTop + stemBottom) * 0.5, oz], [stemT, stemH, stemT], ironMat, {
      rotation: [0, yaw, 0],
    });
    const hoodScale = lantern.hoodScale ?? [0.3 * sx, 0.16, 0.3 * sz];
    const hoodY = orbTop + hoodScale[1] * 0.15;
    collector.push(capGeo, ironMat, [ox, hoodY, oz], {
      scale: hoodScale,
    });
    collector.push(orbGeo, glowMat, [ox, lantern.y, oz], {
      scale: [sx, sy, sz],
      color: lantern.color,
    });
  }
}

function addLanternAssembly(
  collector,
  geometries,
  materials,
  wx,
  floor,
  wz,
  yaw,
  glowColor,
  armSign = 1,
) {
  const postGeo = getGeometry(geometries, 'taper-post');
  const orbGeo = getGeometry(geometries, 'lantern-orb');
  const capGeo = getGeometry(geometries, 'spire-cap');
  const ironMat = getMaterial(materials, 'wrought-iron');
  const glowMat = getMaterial(materials, 'bay-window-glow');

  // Stepped cast-iron plinth + tapered post
  collector.pushBox([wx, floor + 0.22, wz], [0.34, 0.44, 0.34], ironMat, {
    rotation: [0, yaw, 0],
  });
  collector.push(postGeo, ironMat, [wx, floor + 1.95, wz], {
    scale: [1, 3.3, 1],
  });

  // Curved iron scroll bracket arm extending into street
  const armLen = 0.68;
  const cosY = Math.cos(yaw);
  const sinY = Math.sin(yaw);
  const armX = wx + armSign * (armLen * 0.5) * cosY;
  const armZ = wz - armSign * (armLen * 0.5) * sinY;
  collector.pushBox([armX, floor + 3.52, armZ], [armLen, 0.08, 0.08], ironMat, {
    rotation: [0, yaw, 0],
  });

  const tipX = wx + armSign * armLen * cosY;
  const tipZ = wz - armSign * armLen * sinY;
  // Lantern hood + glowing amber orb
  collector.push(capGeo, ironMat, [tipX, floor + 3.42, tipZ], {
    scale: [0.34, 0.26, 0.34],
  });
  collector.push(orbGeo, glowMat, [tipX, floor + 3.16, tipZ], {
    scale: [0.95, 1.2, 0.95],
    color: glowColor,
  });
  collector.pushBox([tipX, floor + 2.94, tipZ], [0.18, 0.06, 0.18], ironMat, {
    rotation: [0, yaw, 0],
  });
}

function buildVillageGateway(def, { geometries, materials }) {
  const x = finiteOr(def.x, 0);
  const north = finiteOr(def.north, 0);
  const floor = finiteOr(def.floor, 0);
  const yaw = finiteOr(def.yaw, 0);
  const openingWidth = Math.max(
    WIZARDING_CLEARANCE.MIN_GATEWAY_WIDTH,
    positiveOr(def.openingWidth, 4.4),
  );
  const height = Math.max(WIZARDING_CLEARANCE.MIN_GATEWAY_HEIGHT, positiveOr(def.height, 5.6));
  const depth = positiveOr(def.depth, 1.8);
  const pierWidth = positiveOr(def.pierWidth, 0.9);
  const thresholdHalfDepth = Math.max(depth * 0.5, positiveOr(def.thresholdHalfDepth, 1.7));
  const glowColor = parseHexColor(def.lanternColor, DEFAULT_LANTERN_GLOW);
  const foundationBase =
    typeof def.foundationBase === 'number' &&
    Number.isFinite(def.foundationBase) &&
    def.foundationBase < floor
      ? def.foundationBase
      : null;

  const boxGeo = getGeometry(geometries, 'unit-box');
  const orbGeo = getGeometry(geometries, 'lantern-orb');
  const capGeo = getGeometry(geometries, 'spire-cap');
  const stoneMat = getMaterial(materials, 'cobble-stone');
  const timberMat = getMaterial(materials, 'dark-timber');
  const slateMat = getMaterial(materials, 'slate-roof');
  const glowMat = getMaterial(materials, 'bay-window-glow');

  const { toWorldXZ } = createLocalTransform(x, north, yaw);
  const collector = createInstanceCollector(boxGeo, { defaultOrder: 'YXZ' });
  const farCollector = createInstanceCollector(boxGeo, { defaultOrder: 'YXZ' });

  const pierOffset = openingWidth * 0.5 + pierWidth * 0.5;
  const archSpringY = floor + height - 1.45;

  // Raised cobblestone threshold sill (top at floor + 0.012) clearing Mirador deck (floor) and cobble-street (floor - 0.012)
  const [tx, tz] = toWorldXZ(0, 0);
  collector.pushBox(
    [tx, floor - 0.148, tz],
    [openingWidth + pierWidth * 2 + 0.3, 0.32, thresholdHalfDepth * 2],
    stoneMat,
    { rotation: [0, yaw, 0], color: 0x6f687a },
  );
  farCollector.pushBox(
    [tx, floor - 0.168, tz],
    [openingWidth + pierWidth * 2, 0.36, thresholdHalfDepth * 2],
    stoneMat,
    { rotation: [0, yaw, 0] },
  );

  // Flanking stone masonry piers with stepped bases, capitals, and hanging wrought-iron lanterns
  for (const side of [-1, 1]) {
    const [px, pz] = toWorldXZ(side * pierOffset, 0);
    collector.pushBox([px, floor + height * 0.5, pz], [pierWidth, height, depth], stoneMat, {
      rotation: [0, yaw, 0],
      color: 0x777082,
    });
    farCollector.pushBox([px, floor + height * 0.5, pz], [pierWidth, height, depth], stoneMat, {
      rotation: [0, yaw, 0],
    });
    // Base plinth & capital trim (plinth underside lowered 40 mm to clear pier body underside)
    collector.pushBox([px, floor + 0.26, pz], [pierWidth + 0.22, 0.6, depth + 0.22], stoneMat, {
      rotation: [0, yaw, 0],
      color: 0x635d6e,
    });
    collector.pushBox([px, archSpringY, pz], [pierWidth + 0.26, 0.28, depth + 0.26], stoneMat, {
      rotation: [0, yaw, 0],
      color: 0x867f92,
    });
    // Small slate finial cap on each pier
    collector.push(capGeo, slateMat, [px, floor + height + 0.72, pz], {
      rotation: [0, yaw, 0],
      scale: [pierWidth * 0.95, 1.35, depth * 0.6],
    });

    // Hanging wrought-iron lantern anchored into the east and west faces of each pier
    const bracketLx = side * (openingWidth * 0.5 + Math.min(0.22, pierWidth * 0.5));
    const bracketEmbed = Math.min(0.12, depth * 0.25);
    for (const faceSign of [-1, 1]) {
      addWallMountedFixture(collector, geometries, materials, toWorldXZ, {
        lx: bracketLx,
        wallLn: faceSign * (depth * 0.5),
        faceSign,
        bracketY: floor + 3.45,
        yaw,
        embed: bracketEmbed,
        outreach: 0.34,
        lantern: {
          offsetLn: 0.28,
          y: floor + 3.16,
          scale: [0.95, 1.15, 0.95],
          hoodScale: [0.28, 0.16, 0.28],
          color: glowColor,
        },
      });
    }

    if (foundationBase !== null) {
      const fH = floor - 0.04 - foundationBase;
      if (fH > 0) {
        collector.pushBox(
          [px, foundationBase + fH * 0.5, pz],
          [pierWidth + 0.25, fH, depth + 0.25],
          stoneMat,
          { rotation: [0, yaw, 0], color: 0x585364 },
        );
        farCollector.pushBox(
          [px, foundationBase + fH * 0.5, pz],
          [pierWidth + 0.25, fH, depth + 0.25],
          stoneMat,
          { rotation: [0, yaw, 0] },
        );
      }
    }
  }

  // Arched stone voussoirs + keystone spanning openingWidth
  const archSpan = openingWidth + 0.4;
  const segments = 5;
  for (let i = 0; i < segments; i++) {
    const t = (i + 0.5) / segments;
    const angle = Math.PI * (0.16 + t * 0.68);
    const lx = -Math.cos(angle) * (archSpan * 0.5);
    const ly = archSpringY + Math.sin(angle) * 1.15;
    const [vx, vz] = toWorldXZ(lx, 0);
    const tilt = -(angle - Math.PI * 0.5) * 0.72;
    const voussoirDepthScale = i === 2 ? 0.92 : i % 2 === 0 ? 0.88 : 0.84;
    collector.pushBox(
      [vx, ly, vz],
      [archSpan / segments + 0.14, 0.52, depth * voussoirDepthScale],
      stoneMat,
      {
        rotation: [0, yaw, tilt],
        color: i === 2 ? 0x90879c : 0x766f80,
      },
    );
  }

  // Carved dark-timber lintel beam + pitched slate gatehouse gable + central glowing lantern crest
  const totalSpan = openingWidth + pierWidth * 2 + 0.4;
  collector.pushBox([tx, floor + height + 0.16, tz], [totalSpan, 0.36, depth + 0.18], timberMat, {
    rotation: [0, yaw, 0],
  });
  for (const slopeSide of [-1, 1]) {
    const [rx, rz] = toWorldXZ(0, slopeSide * (depth * 0.34));
    collector.pushBox(
      [rx, floor + height + 0.82, rz],
      [totalSpan + 0.3, 0.22, depth * 0.82],
      slateMat,
      {
        rotation: [slopeSide * 0.58, yaw, 0],
      },
    );
  }
  farCollector.pushBox([tx, floor + height + 0.55, tz], [totalSpan, 1.1, depth + 0.2], slateMat, {
    rotation: [0, yaw, 0],
  });

  // Glowing magical village crest orb under the keystone
  collector.push(orbGeo, glowMat, [tx, floor + height - 0.18, tz], {
    scale: [1.3, 1.3, 1.3],
    color: glowColor,
  });

  return { instances: collector.instances, farInstances: farCollector.instances };
}

function buildCobbleStreet(def, { geometries, materials }) {
  const floor = finiteOr(def.floor, 0);
  const width = Math.max(WIZARDING_CLEARANCE.MIN_STREET_WIDTH, positiveOr(def.width, 6.2));
  const curbH = positiveOr(def.curbHeight, WIZARDING_CLEARANCE.CURB_HEIGHT);
  const curbT = positiveOr(def.curbThickness, WIZARDING_CLEARANCE.CURB_THICKNESS);
  const glowColor = parseHexColor(def.lanternColor, DEFAULT_LANTERN_GLOW);
  const foundationBase =
    typeof def.foundationBase === 'number' &&
    Number.isFinite(def.foundationBase) &&
    def.foundationBase < floor
      ? def.foundationBase
      : null;

  const boxGeo = getGeometry(geometries, 'unit-box');
  const stoneMat = getMaterial(materials, 'cobble-stone');
  const timberMat = getMaterial(materials, 'dark-timber');

  const collector = createInstanceCollector(boxGeo, { defaultOrder: 'YXZ' });
  const farCollector = createInstanceCollector(boxGeo, { defaultOrder: 'YXZ' });

  let pts = Array.isArray(def.points) && def.points.length >= 2 ? def.points : null;
  if (!pts) {
    const x = finiteOr(def.x, 0);
    const north = finiteOr(def.north, 0);
    const yaw = finiteOr(def.yaw, 0);
    const halfL = positiveOr(def.length, 16.0) * 0.5;
    const cosY = Math.cos(yaw);
    const sinY = Math.sin(yaw);
    pts = [
      [x + halfL * sinY, north - halfL * cosY, floor],
      [x - halfL * sinY, north + halfL * cosY, floor],
    ];
  }

  const halfW = width * 0.5;
  const paverTints = [0x6e677a, 0x7a7185, 0x655f71, 0x82798d];

  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i];
    const p1 = pts[i + 1];
    const h0 = finiteOr(p0[2], floor);
    const h1 = finiteOr(p1[2], floor);
    const midY = (h0 + h1) * 0.5;
    const dx = p1[0] - p0[0];
    const dn = p1[1] - p0[1];
    const segLen = Math.hypot(dx, dn);
    if (segLen < 1e-4) continue;

    const ux = dx / segLen;
    const un = dn / segLen;
    const segYaw = Math.atan2(-ux, un);
    const midX = (p0[0] + p1[0]) * 0.5;
    const midN = (p0[1] + p1[1]) * 0.5;
    const { toWorldXZ } = createLocalTransform(midX, midN, segYaw);

    // Cobblestone roadbed slab with alternating vertical stagger to avoid bend & transition Z-fighting
    const [cx, cz] = toWorldXZ(0, 0);
    const slabLen = segLen + 0.65;
    const slabStagger = i % 2 === 0 ? -0.012 : -0.024;
    const slabTop = midY + slabStagger;
    collector.pushBox([cx, slabTop - 0.24, cz], [width + curbT * 2, 0.48, slabLen], stoneMat, {
      rotation: [0, segYaw, 0],
      color: 0x6c6578,
    });
    farCollector.pushBox([cx, slabTop - 0.26, cz], [width + curbT * 2, 0.52, slabLen], stoneMat, {
      rotation: [0, segYaw, 0],
    });

    // Subtle cobblestone runner inlays along the lane positioned relative to staggered roadbed top
    const rows = Math.max(2, Math.round(segLen / 3.2));
    for (let r = 0; r < rows; r++) {
      const ln = -segLen * 0.5 + ((r + 0.5) / rows) * segLen;
      const offset = (r % 2 === 0 ? -1 : 1) * (width * 0.22);
      const [px, pz] = toWorldXZ(offset, ln);
      collector.pushBox([px, slabTop - 0.006, pz], [width * 0.36, 0.024, 1.35], stoneMat, {
        rotation: [0, segYaw, 0],
        color: paverTints[(i * 3 + r) % paverTints.length],
      });
    }

    // Flanking low stone curbs / parapets matching collider positions
    const curbBaseY = midY + (i % 2 === 0 ? 0 : 0.012);
    if (def.curbs !== false) {
      const curbOffset = halfW + curbT * 0.5;
      for (const side of [-1, 1]) {
        const [bx, bz] = toWorldXZ(side * curbOffset, 0);
        collector.pushBox(
          [bx, curbBaseY + curbH * 0.5, bz],
          [curbT, curbH, segLen + 0.28],
          stoneMat,
          {
            rotation: [0, segYaw, 0],
            color: 0x625b6d,
          },
        );
        // Coping cap along curb top
        collector.pushBox(
          [bx, curbBaseY + curbH + 0.06, bz],
          [curbT + 0.1, 0.12, segLen + 0.3],
          timberMat,
          { rotation: [0, segYaw, 0] },
        );
      }
    }

    // Alternating wrought-iron streetlamps seated flush atop the timber curb coping
    if (def.lanterns !== false) {
      const lanternSide = i % 2 === 0 ? -1 : 1;
      const [lx, lz] = toWorldXZ(lanternSide * (halfW + curbT * 0.5), 0);
      const lanternBaseY = def.curbs !== false ? curbBaseY + curbH + 0.12 : midY;
      addLanternAssembly(
        collector,
        geometries,
        materials,
        lx,
        lanternBaseY,
        lz,
        segYaw,
        glowColor,
        -lanternSide,
      );
    }

    // Supporting stone viaduct piers beneath the street so nothing floats over the abyss
    if (foundationBase !== null && i % 2 === 0) {
      const pierH = midY - 0.45 - foundationBase;
      if (pierH > 0.5) {
        for (const side of [-1, 1]) {
          const [fx, fz] = toWorldXZ(side * (halfW - 0.4), 0);
          collector.pushBox([fx, foundationBase + pierH * 0.5, fz], [1.4, pierH, 1.6], stoneMat, {
            rotation: [0, segYaw, 0],
            color: 0x554f61,
          });
          farCollector.pushBox(
            [fx, foundationBase + pierH * 0.5, fz],
            [1.4, pierH, 1.6],
            stoneMat,
            {
              rotation: [0, segYaw, 0],
            },
          );
        }
      }
    }
  }

  return { instances: collector.instances, farInstances: farCollector.instances };
}

function buildCrookedStorefront(def, { geometries, materials }) {
  const x = finiteOr(def.x, 0);
  const north = finiteOr(def.north, 0);
  const floor = finiteOr(def.floor, 0);
  const yaw = finiteOr(def.yaw, 0);
  const width = positiveOr(def.width, 6.4);
  const depth = positiveOr(def.depth, 5.2);
  const stories = Math.max(1, Math.min(4, Math.round(positiveOr(def.stories, 2))));
  const storyHeight = positiveOr(def.storyHeight, 3.3);
  const lean = finiteOr(def.lean, 0.045);
  const brickColor = parseHexColor(def.brickColor, DEFAULT_BRICK_COLOR);
  const upperColor = parseHexColor(def.upperColor, 0xd8c3a5);
  const windowColor = parseHexColor(def.windowColor, DEFAULT_WINDOW_GLOW);
  const foundationBase =
    typeof def.foundationBase === 'number' &&
    Number.isFinite(def.foundationBase) &&
    def.foundationBase < floor
      ? def.foundationBase
      : null;

  const boxGeo = getGeometry(geometries, 'unit-box');
  const stoneMat = getMaterial(materials, 'cobble-stone');
  const brickMat = getMaterial(materials, 'aged-brick');
  const timberMat = getMaterial(materials, 'dark-timber');
  const slateMat = getMaterial(materials, 'slate-roof');
  const glowMat = getMaterial(materials, 'bay-window-glow');

  const { toWorldXZ } = createLocalTransform(x, north, yaw);
  const collector = createInstanceCollector(boxGeo, { defaultOrder: 'YXZ' });
  const farCollector = createInstanceCollector(boxGeo, { defaultOrder: 'YXZ' });

  const [cx, cz] = toWorldXZ(0, 0);
  const totalWallH = stories * storyHeight;

  // Stone cellar plinth & optional deep foundation pier (plinth bottom lowered 40 mm to clear brick underside)
  collector.pushBox([cx, floor + 0.23, cz], [width + 0.24, 0.54, depth + 0.24], stoneMat, {
    rotation: [0, yaw, 0],
    color: 0x625b6e,
  });
  // Front cobblestone apron bridging the setback between plinth and street/plaza slab (top 6 mm below floor)
  const [apronX, apronZ] = toWorldXZ(0, depth * 0.5 + 0.44);
  collector.pushBox([apronX, floor - 0.226, apronZ], [width + 0.16, 0.44, 0.8], stoneMat, {
    rotation: [0, yaw, 0],
    color: 0x6c6578,
  });
  if (foundationBase !== null) {
    const fH = floor - foundationBase;
    collector.pushBox(
      [cx, foundationBase + fH * 0.5, cz],
      [width * 0.92, fH, depth * 0.92],
      stoneMat,
      {
        rotation: [0, yaw, 0],
        color: 0x524c5d,
      },
    );
    farCollector.pushBox(
      [cx, foundationBase + fH * 0.5, cz],
      [width * 0.9, fH, depth * 0.9],
      stoneMat,
      {
        rotation: [0, yaw, 0],
      },
    );
  }

  // Ground floor brick body
  collector.pushBox([cx, floor + storyHeight * 0.5, cz], [width, storyHeight, depth], brickMat, {
    rotation: [0, yaw, 0],
    color: brickColor,
  });
  farCollector.pushBox([cx, floor + totalWallH * 0.5, cz], [width, totalWallH, depth], brickMat, {
    rotation: [0, yaw, 0],
    color: brickColor,
  });

  // Ground floor dark-timber corner posts & shopfront fascia lintel (+ln faces the street!)
  const frontLn = depth * 0.5;
  const postHeight = Math.max(0.1, storyHeight - 0.04);
  for (const sx of [-1, 1]) {
    const [px, pz] = toWorldXZ(sx * (width * 0.5 - 0.09), frontLn - 0.08);
    collector.pushBox([px, floor + storyHeight * 0.5, pz], [0.24, postHeight, 0.24], timberMat, {
      rotation: [0, yaw, 0],
    });
  }
  const [fx, fz] = toWorldXZ(0, frontLn + 0.04);
  collector.pushBox([fx, floor + storyHeight - 0.17, fz], [width + 0.28, 0.28, 0.26], timberMat, {
    rotation: [0, yaw, 0],
  });

  // Protruding glowing bay window on the front facade (+ln)
  const bayW = Math.min(width * 0.48, 2.8);
  const bayH = 1.95;
  const bayD = 0.6;
  const bayLx = -width * 0.16;
  const [bwx, bwz] = toWorldXZ(bayLx, frontLn + bayD * 0.45);
  collector.pushBox([bwx, floor + 1.55, bwz], [bayW, bayH, bayD], glowMat, {
    rotation: [0, yaw, 0],
    color: windowColor,
  });
  // Bay window timber frame, sill, underside corbels, mullions, and tiny slate awning
  collector.pushBox([bwx, floor + 0.55, bwz], [bayW + 0.18, 0.16, bayD + 0.14], timberMat, {
    rotation: [0, yaw, 0],
  });
  for (const corbelSign of [-1, 1]) {
    const [bcx, bcz] = toWorldXZ(bayLx + corbelSign * (bayW * 0.38), frontLn + bayD * 0.38);
    collector.pushBox([bcx, floor + 0.34, bcz], [0.14, 0.3, 0.52], timberMat, {
      rotation: [0, yaw, 0],
    });
  }
  collector.pushBox([bwx, floor + 2.58, bwz], [bayW + 0.22, 0.16, bayD + 0.18], slateMat, {
    rotation: [0.22, yaw, 0],
  });
  for (const mx of [-bayW * 0.48, 0, bayW * 0.48]) {
    const [mwx, mwz] = toWorldXZ(bayLx + mx, frontLn + bayD * 0.92);
    collector.pushBox([mwx, floor + 1.55, mwz], [0.1, bayH, 0.1], timberMat, {
      rotation: [0, yaw, 0],
    });
  }
  const [hmX, hmZ] = toWorldXZ(bayLx, frontLn + bayD * 0.92);
  collector.pushBox([hmX, floor + 1.55, hmZ], [bayW + 0.06, 0.09, 0.1], timberMat, {
    rotation: [0, yaw, 0],
  });

  // Arched/timber shop door next to the bay window + glowing transom (door bottom raised 20 mm)
  const doorLx = width * 0.28;
  const [dx, dz] = toWorldXZ(doorLx, frontLn + 0.05);
  collector.pushBox([dx, floor + 1.16, dz], [1.18, 2.28, 0.16], timberMat, {
    rotation: [0, yaw, 0],
  });
  collector.pushBox([dx, floor + 1.85, dz], [0.76, 0.58, 0.2], glowMat, {
    rotation: [0, yaw, 0],
    color: windowColor,
  });

  // Hanging wrought-iron shop sign & lantern anchored into frontLn
  addWallMountedFixture(collector, geometries, materials, toWorldXZ, {
    lx: doorLx,
    wallLn: frontLn,
    faceSign: 1,
    bracketY: floor + 2.95,
    yaw,
    embed: 0.12,
    outreach: 1.26,
    hangingBoard: {
      offsetLn: 0.56,
      y: floor + 2.52,
      size: [0.1, 0.58, 0.72],
      material: timberMat,
      hangerSpacing: 0.24,
    },
    lantern: {
      offsetLn: 1.18,
      y: floor + 2.7,
      scale: [0.85, 1.0, 0.85],
      hoodScale: [0.26, 0.16, 0.26],
      color: DEFAULT_LANTERN_GLOW,
    },
  });

  // Crooked cantilevered upper stories with half-timber beams, rotated trim & underside corbels
  let topY = floor + storyHeight;
  for (let s = 1; s < stories; s++) {
    const overhang = 0.28 * s;
    const rearOffset = 0.03 * s;
    const storyW = width + 0.36 * s;
    const storyD = depth + overhang - rearOffset;
    const storyLn = overhang * 0.5 + rearOffset * 0.5;
    const storyLean = lean * (s % 2 === 1 ? 1 : -0.85);
    const storyCenterLx = storyLean * 1.4;
    const [ux, uz] = toWorldXZ(storyCenterLx, storyLn);
    const centerY = topY + storyHeight * 0.5;
    const cosL = Math.cos(storyLean);
    const sinL = Math.sin(storyLean);
    const toStoryWorld = (localX, localY, ln) => {
      const rotLx = storyCenterLx + localX * cosL - localY * sinL;
      const rotY = centerY + localX * sinL + localY * cosL;
      const [wx, wz] = toWorldXZ(rotLx, ln);
      return [wx, rotY, wz];
    };

    collector.pushBox([ux, centerY, uz], [storyW, storyHeight, storyD], brickMat, {
      rotation: [0, yaw, storyLean],
      color: upperColor,
    });

    // Timber corbels supporting the cantilevered front overhang
    const prevFrontLn = frontLn + 0.28 * (s - 1);
    const corbelLn = prevFrontLn + 0.09;
    const corbelH = 0.28;
    for (const corbelFrac of [-0.38, 0, 0.38]) {
      const [ocx, undersideY, ocz] = toStoryWorld(corbelFrac * width, -storyHeight * 0.5, corbelLn);
      collector.pushBox(
        [ocx, undersideY - corbelH * 0.5 + 0.06, ocz],
        [0.14, corbelH, 0.34],
        timberMat,
        { rotation: [0, yaw, 0] },
      );
    }

    // Half-timber horizontal sill, top plate, and vertical studs rotated in the story frame
    const uFrontLn = storyLn + storyD * 0.5 + 0.04;
    collector.pushBox(
      toStoryWorld(0, -storyHeight * 0.5 + 0.12, uFrontLn),
      [storyW + 0.16, 0.22, 0.18],
      timberMat,
      {
        rotation: [0, yaw, storyLean],
      },
    );
    collector.pushBox(
      toStoryWorld(0, storyHeight * 0.5 - 0.12, uFrontLn),
      [storyW + 0.16, 0.22, 0.18],
      timberMat,
      {
        rotation: [0, yaw, storyLean],
      },
    );
    const studHeight = Math.max(0.1, storyHeight - 0.04);
    for (const studFrac of [-0.46, -0.15, 0.15, 0.46]) {
      collector.pushBox(
        toStoryWorld(studFrac * storyW, 0, uFrontLn),
        [0.16, studHeight, 0.16],
        timberMat,
        {
          rotation: [0, yaw, storyLean],
        },
      );
    }

    // Two glowing mullioned upper windows rotated in the story frame
    for (const wxFrac of [-0.28, 0.28]) {
      const winPos = toStoryWorld(wxFrac * storyW, 0.05, uFrontLn + 0.05);
      collector.pushBox(winPos, [1.18, 1.38, 0.16], glowMat, {
        rotation: [0, yaw, storyLean],
        color: windowColor,
      });
      collector.pushBox(winPos, [0.09, 1.42, 0.22], timberMat, {
        rotation: [0, yaw, storyLean],
      });
      collector.pushBox(winPos, [1.22, 0.09, 0.22], timberMat, {
        rotation: [0, yaw, storyLean],
      });
    }

    topY += storyHeight;
  }

  // Steep pitched slate roof + crooked chimney stack
  const roofH = Math.max(2.8, width * 0.48);
  const roofW = width + 0.36 * (stories - 1) + 0.8;
  const roofD = depth + 0.28 * (stories - 1) + 0.85;
  const slopeLen = Math.hypot(roofW * 0.5, roofH);
  const slopeAngle = Math.atan2(roofH, roofW * 0.5);

  for (const side of [-1, 1]) {
    const [rx, rz] = toWorldXZ(side * (roofW * 0.26), 0.14 * (stories - 1));
    collector.pushBox([rx, topY + roofH * 0.48, rz], [slopeLen + 0.25, 0.26, roofD], slateMat, {
      rotation: [0, yaw, -side * slopeAngle + lean * 0.35],
    });
  }
  farCollector.pushBox([cx, topY + roofH * 0.45, cz], [roofW * 0.9, roofH, roofD * 0.9], slateMat, {
    rotation: [0, yaw, lean * 0.35],
  });

  // Gable infill triangle approximation + timber ridge beam
  const [rgx, rgz] = toWorldXZ(0, 0.14 * (stories - 1));
  collector.pushBox(
    [rgx, topY + roofH * 0.34, rgz],
    [roofW * 0.52, roofH * 0.68, roofD * 0.84],
    brickMat,
    {
      rotation: [0, yaw, lean * 0.35],
      color: upperColor,
    },
  );
  collector.pushBox([rgx, topY + roofH + 0.08, rgz], [0.24, 0.24, roofD + 0.2], timberMat, {
    rotation: [0, yaw, 0],
  });

  // Crooked chimney stack
  const [chx, chz] = toWorldXZ(width * 0.28, -depth * 0.18);
  collector.pushBox([chx, topY + roofH * 0.85, chz], [0.78, 2.5, 0.78], brickMat, {
    rotation: [0.05, yaw, -lean * 1.4],
    color: brickColor,
  });
  collector.pushBox([chx, topY + roofH * 0.85 + 1.32, chz], [0.94, 0.22, 0.94], stoneMat, {
    rotation: [0.05, yaw, -lean * 1.4],
    color: 0x5c5568,
  });

  return { instances: collector.instances, farInstances: farCollector.instances };
}

function buildVillageSquare(def, { geometries, materials }) {
  const x = finiteOr(def.x, 0);
  const north = finiteOr(def.north, 0);
  const floor = finiteOr(def.floor, 0);
  const yaw = finiteOr(def.yaw, 0);
  const width = Math.max(WIZARDING_CLEARANCE.MIN_SQUARE_WIDTH, positiveOr(def.width, 24.0));
  const depth = Math.max(WIZARDING_CLEARANCE.MIN_SQUARE_DEPTH, positiveOr(def.depth, 22.0));
  const wallT = positiveOr(def.parapetThickness, WIZARDING_CLEARANCE.PARAPET_THICKNESS);
  const parapetH = positiveOr(def.parapetHeight, WIZARDING_CLEARANCE.PARAPET_HEIGHT);
  const northOpening = Math.max(0, finiteOr(def.northOpening, 0));
  const southOpening = Math.max(0, finiteOr(def.southOpening, 0));
  const eastOpening = Math.max(0, finiteOr(def.eastOpening, 0));
  const westOpening = Math.max(0, finiteOr(def.westOpening, 0));
  const monumentRadius = finiteOr(def.monumentRadius, 1.5);
  const glowColor = parseHexColor(def.lanternColor, DEFAULT_LANTERN_GLOW);
  const crystalColor = parseHexColor(def.crystalColor, 0x8be9fd);
  const foundationBase =
    typeof def.foundationBase === 'number' &&
    Number.isFinite(def.foundationBase) &&
    def.foundationBase < floor
      ? def.foundationBase
      : null;

  const boxGeo = getGeometry(geometries, 'unit-box');
  const colGeo = getGeometry(geometries, 'oct-column');
  const ringGeo = getGeometry(geometries, 'iron-ring');
  const orbGeo = getGeometry(geometries, 'lantern-orb');
  const capGeo = getGeometry(geometries, 'spire-cap');

  const stoneMat = getMaterial(materials, 'cobble-stone');
  const timberMat = getMaterial(materials, 'dark-timber');
  const slateMat = getMaterial(materials, 'slate-roof');
  const ironMat = getMaterial(materials, 'wrought-iron');
  const glowMat = getMaterial(materials, 'bay-window-glow');

  const { toWorldXZ } = createLocalTransform(x, north, yaw);
  const collector = createInstanceCollector(boxGeo, { defaultOrder: 'YXZ' });
  const farCollector = createInstanceCollector(boxGeo, { defaultOrder: 'YXZ' });

  const halfW = width * 0.5;
  const halfD = depth * 0.5;
  const [cx, cz] = toWorldXZ(0, 0);

  // Main cobblestone plaza slab (extended 10 mm past parapet outer faces to clear lowered parapet bases)
  collector.pushBox(
    [cx, floor - 0.28, cz],
    [width + wallT * 2 + 0.02, 0.56, depth + wallT * 2 + 0.02],
    stoneMat,
    {
      rotation: [0, yaw, 0],
      color: 0x6f687b,
    },
  );
  farCollector.pushBox(
    [cx, floor - 0.3, cz],
    [width + wallT * 2, 0.6, depth + wallT * 2],
    stoneMat,
    {
      rotation: [0, yaw, 0],
    },
  );

  // Decorative concentric cobblestone inlay border (8 mm vertical steps clear 4 mm coplanar threshold)
  collector.pushBox([cx, floor - 0.004, cz], [width * 0.68, 0.024, depth * 0.68], stoneMat, {
    rotation: [0, yaw, 0],
    color: 0x7d748a,
  });
  collector.pushBox([cx, floor + 0.004, cz], [width * 0.36, 0.024, depth * 0.36], stoneMat, {
    rotation: [0, yaw, 0],
    color: 0x665f73,
  });

  // Deep supporting foundation piers beneath the village square
  if (foundationBase !== null) {
    const fH = floor - 0.5 - foundationBase;
    if (fH > 0.5) {
      for (const sx of [-1, 1]) {
        for (const sn of [-1, 1]) {
          const [fx, fz] = toWorldXZ(sx * (halfW - 2.2), sn * (halfD - 2.2));
          collector.pushBox([fx, foundationBase + fH * 0.5, fz], [2.4, fH, 2.4], stoneMat, {
            rotation: [0, yaw, 0],
            color: 0x544e60,
          });
          farCollector.pushBox([fx, foundationBase + fH * 0.5, fz], [2.4, fH, 2.4], stoneMat, {
            rotation: [0, yaw, 0],
          });
        }
      }
    }
  }

  // Split perimeter parapet walls matching deriveVillageSquare colliders
  const pushWall = (axis, fixedCoord, spanHalf, opening) => {
    const halfOpen = opening > 0 ? Math.min(spanHalf - 0.5, opening * 0.5) : 0;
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
      const parapetBaseOffset = 0.03;
      const parapetBodyH = parapetH + parapetBaseOffset;
      collector.pushBox(
        [wx, floor + parapetH - parapetBodyH * 0.5, wz],
        [sx, parapetBodyH, sz],
        stoneMat,
        {
          rotation: [0, yaw, 0],
          color: 0x625b6e,
        },
      );
      collector.pushBox(
        [wx, floor + parapetH + 0.06, wz],
        [sx + 0.08, 0.12, sz + 0.08],
        timberMat,
        {
          rotation: [0, yaw, 0],
        },
      );
    }
  };

  pushWall('x', halfD + wallT * 0.5, halfW + wallT, northOpening);
  pushWall('x', -(halfD + wallT * 0.5), halfW + wallT, southOpening);
  pushWall('n', halfW + wallT * 0.5, halfD, eastOpening);
  pushWall('n', -(halfW + wallT * 0.5), halfD, westOpening);

  // Corner wrought-iron lantern posts framing the square
  for (const sx of [-1, 1]) {
    for (const sn of [-1, 1]) {
      const [lx, lz] = toWorldXZ(sx * (halfW - 0.8), sn * (halfD - 0.8));
      addLanternAssembly(collector, geometries, materials, lx, floor, lz, yaw, glowColor, -sx);
    }
  }

  // Central magical lantern obelisk / cauldron-fountain monument
  if (monumentRadius > 0) {
    collector.push(colGeo, stoneMat, [cx, floor + 0.45, cz], {
      scale: [monumentRadius * 1.9, 0.9, monumentRadius * 1.9],
      color: 0x6b6477,
    });
    collector.push(colGeo, stoneMat, [cx, floor + 1.35, cz], {
      scale: [monumentRadius * 1.1, 0.9, monumentRadius * 1.1],
      color: 0x7c748a,
    });
    collector.push(colGeo, ironMat, [cx, floor + 2.75, cz], {
      scale: [0.55, 2.0, 0.55],
    });
    collector.push(ringGeo, ironMat, [cx, floor + 4.15, cz], {
      rotation: [0, yaw + 0.4, 0],
      scale: [1.5, 1.5, 1.5],
    });
    collector.push(ringGeo, ironMat, [cx, floor + 4.15, cz], {
      rotation: [0, yaw + 1.97, 0.35],
      scale: [1.35, 1.35, 1.35],
    });
    collector.push(orbGeo, glowMat, [cx, floor + 4.15, cz], {
      scale: [2.2, 2.5, 2.2],
      color: crystalColor,
    });
    collector.push(capGeo, slateMat, [cx, floor + 5.25, cz], {
      scale: [0.75, 0.95, 0.75],
    });
    farCollector.push(colGeo, stoneMat, [cx, floor + 2.2, cz], {
      scale: [monumentRadius * 1.4, 4.4, monumentRadius * 1.4],
    });
    farCollector.push(orbGeo, glowMat, [cx, floor + 4.2, cz], {
      scale: [2.4, 2.6, 2.4],
      color: crystalColor,
    });
  }

  return { instances: collector.instances, farInstances: farCollector.instances };
}

function buildLanternPost(def, { geometries, materials }) {
  const x = finiteOr(def.x, 0);
  const north = finiteOr(def.north, 0);
  const floor = finiteOr(def.floor, 0);
  const yaw = finiteOr(def.yaw, 0);
  const glowColor = parseHexColor(def.lanternColor, DEFAULT_LANTERN_GLOW);
  const armSign = def.armSide === -1 ? -1 : 1;

  const boxGeo = getGeometry(geometries, 'unit-box');
  const collector = createInstanceCollector(boxGeo, { defaultOrder: 'YXZ' });
  addLanternAssembly(collector, geometries, materials, x, floor, -north, yaw, glowColor, armSign);
  return { instances: collector.instances, farInstances: [] };
}

const WIZARDING_BUILDERS = new Map([
  ['village-gateway', buildVillageGateway],
  ['cobble-street', buildCobbleStreet],
  ['crooked-storefront', buildCrookedStorefront],
  ['village-square', buildVillageSquare],
  ['lantern-post', buildLanternPost],
]);

/**
 * Extracts floating candle & ambient sparkle zones from cobble-street and village-square defs.
 */
export function deriveWizardingAtmosphereZones(moduleDefs = []) {
  if (!Array.isArray(moduleDefs) || moduleDefs.length === 0) return [];
  const zones = [];
  for (let i = 0; i < moduleDefs.length; i++) {
    const def = moduleDefs[i];
    if (!def || typeof def !== 'object') continue;
    if (def.atmosphere === false) continue;

    if (def.kind === 'cobble-street' && Array.isArray(def.points) && def.points.length >= 2) {
      const floor = finiteOr(def.floor, 8.1);
      const width = positiveOr(def.width, 6.2);
      zones.push({
        id: def.id ?? `wizarding-street-${i}`,
        kind: 'street',
        points: def.points,
        floor,
        width,
        candleCount: Number.isFinite(def.candleCount) ? Math.trunc(def.candleCount) : 28,
        sparkleCount: Number.isFinite(def.sparkleCount) ? Math.trunc(def.sparkleCount) : 96,
      });
    } else if (def.kind === 'village-square') {
      const x = finiteOr(def.x, 0);
      const north = finiteOr(def.north, 0);
      const floor = finiteOr(def.floor, 8.1);
      const width = positiveOr(def.width, 24.0);
      const depth = positiveOr(def.depth, 22.0);
      zones.push({
        id: def.id ?? `wizarding-square-${i}`,
        kind: 'square',
        x,
        north,
        floor,
        width,
        depth,
        candleCount: Number.isFinite(def.candleCount) ? Math.trunc(def.candleCount) : 24,
        sparkleCount: Number.isFinite(def.sparkleCount) ? Math.trunc(def.sparkleCount) : 84,
      });
    }
  }
  return zones;
}

function buildWizardingZoneSignature(zones) {
  if (zones.length === 0) return '';
  const parts = new Array(zones.length);
  for (let i = 0; i < zones.length; i++) {
    const z = zones[i];
    if (z.kind === 'street') {
      const pts = z.points.map((p) => `${p[0]},${p[1]}`).join(';');
      parts[i] =
        `street:${JSON.stringify(z.id)}:${pts}:${z.floor},${z.width},${z.candleCount},${z.sparkleCount}`;
    } else {
      parts[i] =
        `square:${JSON.stringify(z.id)}:${z.x},${z.north},${z.floor},${z.width},${z.depth},${z.candleCount},${z.sparkleCount}`;
    }
  }
  return parts.join('|');
}

/**
 * Floating candles (InstancedMesh wax bodies + HDR flames) and ambient sparkle particles
 * (THREE.Points shader) suspended above the wizarding village high street and village square.
 */
export function createWizardingAtmosphere(initialDefs = []) {
  const group = new THREE.Group();
  group.name = 'WizardingVillageAtmosphere';

  const bodyGeometry = new THREE.CylinderGeometry(0.052, 0.064, CANDLE_BODY_HEIGHT, 6, 1);
  const bodyMaterial = new THREE.MeshStandardMaterial({
    color: 0xf7ecd6,
    emissive: 0xffa644,
    emissiveIntensity: 0.32,
    roughness: 0.76,
    metalness: 0.02,
    fog: true,
  });

  const flameGeometry = new THREE.ConeGeometry(0.044, CANDLE_FLAME_HEIGHT, 5, 1);
  const flameMaterial = new THREE.MeshBasicMaterial({
    color: new THREE.Color().setRGB(2.55, 1.52, 0.46),
    toneMapped: false,
    fog: true,
  });

  const sparkleMaterial = createParticleShaderMaterial({
    size: 0.22,
    opacity: 0.88,
    maxPointSize: 24,
    vertexShader: buildParticleVertexShader({
      attributes: 'attribute vec4 aParams;',
      body: /* glsl */ `
        float riseSpan = aParams.x;
        float speed = aParams.y;
        float phase = aParams.z;
        float sway = aParams.w;
        float cycle = fract(uTime * speed + phase);
        vec3 p = position;
        p.x += sin(uTime * 0.85 + phase * 6.28318) * sway;
        p.y += cycle * riseSpan;
        p.z += cos(uTime * 0.72 + phase * 6.28318) * sway;
      `,
    }),
  });

  const sparklePalette = [
    new THREE.Color('#ffd46b'),
    new THREE.Color('#c89bff'),
    new THREE.Color('#7ce8ff'),
    new THREE.Color('#ffae52'),
  ];

  let pointScale = 1;
  let density = 1;
  let lastZoneSignature = null;
  let lastAnimatedTime = 0;
  let lastReducedMotion = false;
  let disposed = false;
  const dummy = new THREE.Object3D();
  const zoneEntries = [];
  const halfHysteresis = WIZARDING_LOD_HYSTERESIS * 0.5;
  sparkleMaterial.uniforms.uScale.value = pointScale;

  function resolveCullDistance(cullDistance) {
    if (typeof cullDistance === 'number' && Number.isFinite(cullDistance)) {
      return cullDistance;
    }
    if (typeof cullDistance === 'string') {
      return (GRAPHICS_PRESETS[cullDistance] ?? GRAPHICS_PRESETS.high).overlayCullDistance;
    }
    if (cullDistance && typeof cullDistance === 'object') {
      if (Number.isFinite(cullDistance.overlayCullDistance)) {
        return cullDistance.overlayCullDistance;
      }
      if (typeof cullDistance.preset === 'string') {
        return (GRAPHICS_PRESETS[cullDistance.preset] ?? GRAPHICS_PRESETS.high).overlayCullDistance;
      }
    }
    return GRAPHICS_PRESETS.high.overlayCullDistance;
  }

  function applyZonePose(entry, t, reducedMotion) {
    const { candles, bodyMesh, flameMesh } = entry;
    if (!bodyMesh || !flameMesh || bodyMesh.count === 0) return;
    for (let i = 0; i < bodyMesh.count; i++) {
      const c = candles[i];
      const bob = reducedMotion ? 0 : Math.sin(t * c.speed + c.phase) * c.amp;
      const y = c.y + bob;
      dummy.position.set(c.x, y, c.z);
      dummy.rotation.set(0, c.phase, 0);
      dummy.scale.set(c.scale, c.scale, c.scale);
      dummy.updateMatrix();
      bodyMesh.setMatrixAt(i, dummy.matrix);

      const flicker = reducedMotion ? 1 : 0.86 + Math.sin(t * 9.5 + c.phase * 3.1) * 0.16;
      dummy.position.set(
        c.x,
        y + (CANDLE_BODY_HEIGHT * 0.5 + CANDLE_FLAME_HEIGHT * 0.45) * c.scale,
        c.z,
      );
      dummy.scale.set(c.scale * 0.95, c.scale * flicker, c.scale * 0.95);
      dummy.updateMatrix();
      flameMesh.setMatrixAt(i, dummy.matrix);
    }
    bodyMesh.instanceMatrix.needsUpdate = true;
    flameMesh.instanceMatrix.needsUpdate = true;
  }

  function sampleZonePoint(zone, rand) {
    if (zone.kind === 'street') {
      const segIdx = Math.floor(rand() * (zone.points.length - 1));
      const p0 = zone.points[segIdx];
      const p1 = zone.points[segIdx + 1];
      const t = rand();
      const bx = p0[0] + (p1[0] - p0[0]) * t;
      const bn = p0[1] + (p1[1] - p0[1]) * t;
      const spread = (rand() - 0.5) * Math.max(2.0, zone.width - 1.2);
      return { x: bx, z: -(bn + spread), floor: zone.floor };
    }
    const sx = (rand() - 0.5) * Math.max(4.0, zone.width - 3.0);
    const sn = (rand() - 0.5) * Math.max(4.0, zone.depth - 3.0);
    return { x: zone.x + sx, z: -(zone.north + sn), floor: zone.floor };
  }

  function clearZones() {
    for (const entry of zoneEntries) {
      if (entry.bodyMesh) {
        group.remove(entry.bodyMesh);
        entry.bodyMesh.dispose();
      }
      if (entry.flameMesh) {
        group.remove(entry.flameMesh);
        entry.flameMesh.dispose();
      }
      if (entry.sparklePoints) {
        group.remove(entry.sparklePoints);
        entry.sparklePoints.geometry.dispose();
      }
    }
    zoneEntries.length = 0;
    lastZoneSignature = null;
  }

  function buildZone(zone) {
    const rand = createSeededRandom(hashSeed(zone.id));
    const candles = [];
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;

    for (let i = 0; i < zone.candleCount; i++) {
      const pt = sampleZonePoint(zone, rand);
      const baseY = pt.floor + 3.6 + rand() * 3.1;
      const amp = 0.06 + rand() * (CANDLE_MAX_BOB_AMP - 0.06);
      const speed = 0.8 + rand() * 0.9;
      const phase = rand() * Math.PI * 2;
      const scale = 0.85 + rand() * 0.35;
      candles.push({ x: pt.x, y: baseY, z: pt.z, amp, speed, phase, scale });
      minX = Math.min(minX, pt.x);
      maxX = Math.max(maxX, pt.x);
      minY = Math.min(minY, baseY - 0.5);
      maxY = Math.max(maxY, baseY + 0.6);
      minZ = Math.min(minZ, pt.z);
      maxZ = Math.max(maxZ, pt.z);
    }

    let bodyMesh = null;
    let flameMesh = null;
    if (candles.length > 0) {
      bodyMesh = new THREE.InstancedMesh(bodyGeometry, bodyMaterial, candles.length);
      bodyMesh.name = `wizarding-candles-body:${zone.id}`;
      flameMesh = new THREE.InstancedMesh(flameGeometry, flameMaterial, candles.length);
      flameMesh.name = `wizarding-candles-flame:${zone.id}`;

      const center = new THREE.Vector3(
        (minX + maxX) * 0.5,
        (minY + maxY) * 0.5,
        (minZ + maxZ) * 0.5,
      );
      const radius =
        Math.hypot(maxX - minX, maxY - minY, maxZ - minZ) * 0.5 + CANDLE_MAX_BOB_AMP + 1.0;
      const sphere = new THREE.Sphere(center, radius);
      bodyMesh.boundingSphere = sphere.clone();
      flameMesh.boundingSphere = sphere.clone();
      bodyMesh.frustumCulled = true;
      flameMesh.frustumCulled = true;

      group.add(bodyMesh);
      group.add(flameMesh);
    }

    let sparklePoints = null;
    const sparkleCount = zone.sparkleCount;
    if (sparkleCount > 0) {
      const positions = new Float32Array(sparkleCount * 3);
      const colors = new Float32Array(sparkleCount * 3);
      const params = new Float32Array(sparkleCount * 4);
      for (let i = 0; i < sparkleCount; i++) {
        const pt = sampleZonePoint(zone, rand);
        const y0 = pt.floor + 0.6 + rand() * 4.5;
        positions[i * 3] = pt.x;
        positions[i * 3 + 1] = y0;
        positions[i * 3 + 2] = pt.z;

        const c = sparklePalette[Math.floor(rand() * sparklePalette.length)];
        colors[i * 3] = c.r;
        colors[i * 3 + 1] = c.g;
        colors[i * 3 + 2] = c.b;

        params[i * 4] = 2.4 + rand() * 3.2; // riseSpan
        params[i * 4 + 1] = 0.08 + rand() * 0.14; // speed
        params[i * 4 + 2] = rand(); // phase
        params[i * 4 + 3] = 0.25 + rand() * 0.55; // sway
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
      geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
      geo.setAttribute('aParams', new THREE.BufferAttribute(params, 4));
      geo.computeBoundingSphere();
      if (geo.boundingSphere) {
        geo.boundingSphere.radius += 5.5;
      }
      sparklePoints = new THREE.Points(geo, sparkleMaterial);
      sparklePoints.name = `wizarding-sparkles:${zone.id}`;
      sparklePoints.frustumCulled = true;
      group.add(sparklePoints);
    }

    const zoneSphere = bodyMesh?.boundingSphere ?? sparklePoints?.geometry?.boundingSphere ?? null;
    zoneEntries.push({
      id: zone.id,
      candles,
      bodyMesh,
      flameMesh,
      sparklePoints,
      sparkleCount,
      activeCandles: candles.length,
      activeSparkles: sparkleCount,
      cx: zoneSphere ? zoneSphere.center.x : 0,
      cz: zoneSphere ? zoneSphere.center.z : 0,
      radius: zoneSphere ? zoneSphere.radius : 0,
      culled: false,
      poseDirty: false,
      staticPoseApplied: false,
    });
  }

  function applyDensity() {
    for (let i = 0; i < zoneEntries.length; i++) {
      const entry = zoneEntries[i];
      if (entry.bodyMesh && entry.flameMesh) {
        const nextCandles = scaleParticleCount(entry.candles.length, density);
        const grewCandles = nextCandles > entry.activeCandles;
        entry.activeCandles = nextCandles;
        entry.bodyMesh.count = nextCandles;
        entry.flameMesh.count = nextCandles;
        entry.bodyMesh.visible = !entry.culled && nextCandles > 0;
        entry.flameMesh.visible = !entry.culled && nextCandles > 0;
        if (grewCandles) {
          if (entry.culled) {
            entry.poseDirty = true;
            entry.staticPoseApplied = false;
          } else {
            applyZonePose(entry, lastReducedMotion ? 0 : lastAnimatedTime, lastReducedMotion);
            entry.poseDirty = false;
            entry.staticPoseApplied = lastReducedMotion;
          }
        }
      }
      if (entry.sparklePoints) {
        const activeSparkles = scaleParticleCount(entry.sparkleCount, density);
        entry.activeSparkles = activeSparkles;
        entry.sparklePoints.geometry.setDrawRange(0, activeSparkles);
        entry.sparklePoints.visible = !entry.culled && activeSparkles > 0;
      }
    }
  }

  function update(elapsed = 0, opts) {
    if (disposed || zoneEntries.length === 0) return;
    const reducedMotion = Boolean(opts?.reducedMotion);
    const cameraPosition = opts?.cameraPosition ?? null;
    const hasCamera =
      cameraPosition !== null &&
      Number.isFinite(cameraPosition.x) &&
      Number.isFinite(cameraPosition.z);
    const camX = hasCamera ? cameraPosition.x : 0;
    const camZ = hasCamera ? cameraPosition.z : 0;
    const cullDistance = hasCamera ? resolveCullDistance(opts?.cullDistance) : Infinity;

    let anyVisible = false;
    for (let i = 0; i < zoneEntries.length; i++) {
      const entry = zoneEntries[i];
      const wasCulled = entry.culled;
      let nextCulled = false;

      if (hasCamera) {
        const dx = entry.cx - camX;
        const dz = entry.cz - camZ;
        const distSq = dx * dx + dz * dz;
        const toCull = cullDistance + entry.radius + halfHysteresis;
        const fromCull = cullDistance + entry.radius - halfHysteresis;
        const toCullSq = toCull > 0 ? toCull * toCull : 0;
        const fromCullSq = fromCull > 0 ? fromCull * fromCull : 0;

        nextCulled = wasCulled;
        if (wasCulled) {
          if (distSq < fromCullSq) nextCulled = false;
        } else if (distSq > toCullSq) {
          nextCulled = true;
        }
      }

      if (nextCulled !== wasCulled) {
        entry.culled = nextCulled;
        if (entry.bodyMesh && entry.flameMesh) {
          const showCandles = !nextCulled && entry.activeCandles > 0;
          entry.bodyMesh.visible = showCandles;
          entry.flameMesh.visible = showCandles;
        }
        if (entry.sparklePoints) {
          entry.sparklePoints.visible = !nextCulled && entry.activeSparkles > 0;
        }
      }

      if (nextCulled) continue;
      anyVisible = true;

      if (reducedMotion) {
        if (!entry.staticPoseApplied || entry.poseDirty || wasCulled) {
          applyZonePose(entry, 0, true);
          entry.staticPoseApplied = true;
          entry.poseDirty = false;
        }
      } else {
        applyZonePose(entry, elapsed, false);
        entry.staticPoseApplied = false;
        entry.poseDirty = false;
      }
    }

    lastReducedMotion = reducedMotion;
    if (anyVisible) {
      if (reducedMotion) {
        if (sparkleMaterial.uniforms.uTime.value !== 0) {
          sparkleMaterial.uniforms.uTime.value = 0;
        }
      } else {
        lastAnimatedTime = elapsed;
        sparkleMaterial.uniforms.uTime.value = elapsed;
      }
    }
  }

  function syncZones(defs = []) {
    if (disposed) return 0;
    const zones = deriveWizardingAtmosphereZones(defs);
    const signature = buildWizardingZoneSignature(zones);
    if (signature === lastZoneSignature) {
      return zoneEntries.length;
    }
    clearZones();
    for (const zone of zones) {
      buildZone(zone);
    }
    lastZoneSignature = signature;
    applyDensity();
    update(0, { reducedMotion: false });
    return zoneEntries.length;
  }

  syncZones(initialDefs);

  return {
    group,
    syncZones,
    update,
    setScale(nextScale) {
      if (Number.isFinite(nextScale) && nextScale > 0) {
        pointScale = nextScale;
        sparkleMaterial.uniforms.uScale.value = pointScale;
      }
    },
    setDensity(nextDensity) {
      if (Number.isFinite(nextDensity) && nextDensity >= 0) {
        density = nextDensity;
        applyDensity();
      }
    },
    getStats() {
      let candles = 0;
      let sparkles = 0;
      for (const e of zoneEntries) {
        candles += e.bodyMesh?.count ?? 0;
        sparkles += e.sparklePoints?.visible ? e.sparklePoints.geometry.drawRange.count : 0;
      }
      return {
        zones: zoneEntries.length,
        candles,
        sparkles,
        drawCalls: zoneEntries.reduce(
          (acc, e) =>
            acc +
            (e.bodyMesh?.visible ? 1 : 0) +
            (e.flameMesh?.visible ? 1 : 0) +
            (e.sparklePoints?.visible ? 1 : 0),
          0,
        ),
      };
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      clearZones();
      bodyGeometry.dispose();
      bodyMaterial.dispose();
      flameGeometry.dispose();
      flameMaterial.dispose();
      sparkleMaterial.dispose();
    },
  };
}

export function buildWizardingVillageModules(scene, moduleDefs = [], options = {}) {
  return createSpatialBatchedRuntime({
    scene,
    defs: moduleDefs,
    registry: WIZARDING_BUILDERS,
    options,
    defaults: {
      cellSize: WIZARDING_SPATIAL_CELL_SIZE,
      maxChunks: WIZARDING_MAX_CHUNKS,
      minCellInstances: 1,
      lodHysteresis: WIZARDING_LOD_HYSTERESIS,
    },
    groupName: 'WizardingVillageModules',
    chunkNamePrefix: 'wizarding-chunk:',
    chunkTierSeparator: ':',
    defaultIdPrefix: 'wizarding',
    statsEntryKey: 'modules',
    emissiveMaterialKeys: WIZARDING_EMISSIVE_MATERIALS,
    emissiveShader: WIZARDING_EMISSIVE_SHADER,
    resolveLodDistances: resolveWizardingLodDistances,
    lodMoveThresholdSq: 0,
    trackTriangles: true,
    castShadow: false,
    receiveShadow: false,
    onCreateMaterial(material, key) {
      const pbrSet = WIZARDING_MATERIAL_PBR_SETS[key];
      if (pbrSet) {
        applySharedCityPbrToMaterial(material, pbrSet, { worldSpace: true, contactAo: false });
        applyContactAoEdgeWearShader(material, { mode: 'object-base' });
      }
      if (WIZARDING_EMISSIVE_MATERIALS.has(key)) {
        material.userData.altitudeFogEmissive = true;
      }
    },
  });
}

export function buildWizardingVillageRuntime(
  scene,
  moduleDefs = [],
  { pointScale = 1, particleDensity = 1, cellSize = WIZARDING_SPATIAL_CELL_SIZE, ...options } = {},
) {
  const village = buildWizardingVillageModules(scene, moduleDefs, { cellSize, ...options });
  const atmosphere = createWizardingAtmosphere(moduleDefs);
  atmosphere.setScale(pointScale);
  atmosphere.setDensity(particleDensity);
  scene.add(atmosphere.group);

  let hasLodCamera = false;
  const cachedLodCamera = { x: 0, z: 0 };
  let cachedCullDistance;
  const atmosphereUpdateOpts = {
    reducedMotion: false,
    cameraPosition: null,
    cullDistance: undefined,
  };

  function resolveOverlayCullDistance(graphicsSettings) {
    if (typeof graphicsSettings === 'number' && Number.isFinite(graphicsSettings)) {
      return graphicsSettings;
    }
    if (typeof graphicsSettings === 'string') {
      return (GRAPHICS_PRESETS[graphicsSettings] ?? GRAPHICS_PRESETS.high).overlayCullDistance;
    }
    if (graphicsSettings && typeof graphicsSettings === 'object') {
      if (Number.isFinite(graphicsSettings.overlayCullDistance)) {
        return graphicsSettings.overlayCullDistance;
      }
      if (typeof graphicsSettings.preset === 'string') {
        return (GRAPHICS_PRESETS[graphicsSettings.preset] ?? GRAPHICS_PRESETS.high)
          .overlayCullDistance;
      }
    }
    return undefined;
  }

  return {
    ...village,
    mount(defs) {
      const count = village.mount(defs);
      atmosphere.syncZones(defs);
      return count;
    },
    updateLod(cameraPosition, graphicsSettings, opts) {
      if (
        cameraPosition &&
        Number.isFinite(cameraPosition.x) &&
        Number.isFinite(cameraPosition.z)
      ) {
        cachedLodCamera.x = cameraPosition.x;
        cachedLodCamera.z = cameraPosition.z;
        hasLodCamera = true;
      }
      const nextCull = resolveOverlayCullDistance(graphicsSettings);
      if (nextCull !== undefined) {
        cachedCullDistance = nextCull;
      }
      return village.updateLod(cameraPosition, graphicsSettings, opts);
    },
    setAtmosphereScale(scale) {
      atmosphere.setScale(scale);
    },
    setAtmosphereDensity(density) {
      atmosphere.setDensity(density);
    },
    updateAtmosphere(elapsed, opts, cameraPosition, graphicsSettings) {
      if (typeof opts === 'boolean' || opts == null) {
        atmosphereUpdateOpts.reducedMotion = Boolean(opts);
        atmosphereUpdateOpts.cameraPosition =
          cameraPosition ?? (hasLodCamera ? cachedLodCamera : null);
        const explicitCull = resolveOverlayCullDistance(graphicsSettings);
        atmosphereUpdateOpts.cullDistance =
          explicitCull !== undefined ? explicitCull : cachedCullDistance;
        atmosphere.update(elapsed, atmosphereUpdateOpts);
        return;
      }
      if (cameraPosition !== undefined || graphicsSettings !== undefined) {
        atmosphereUpdateOpts.reducedMotion = Boolean(opts.reducedMotion);
        atmosphereUpdateOpts.cameraPosition = opts.cameraPosition ?? cameraPosition ?? null;
        const explicitCull =
          opts.cullDistance !== undefined
            ? opts.cullDistance
            : resolveOverlayCullDistance(graphicsSettings);
        atmosphereUpdateOpts.cullDistance =
          explicitCull !== undefined ? explicitCull : cachedCullDistance;
        atmosphere.update(elapsed, atmosphereUpdateOpts);
        return;
      }
      atmosphere.update(elapsed, opts);
    },
    getAtmosphereStats() {
      return atmosphere.getStats();
    },
    dispose() {
      scene.remove(atmosphere.group);
      atmosphere.dispose();
      village.dispose();
    },
  };
}
