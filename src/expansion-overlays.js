import * as THREE from 'three';
import { benches as districtBenches } from '../shared/navigation.js';
import {
  CAFE_TERRACE_SPEC,
  CASA_HEARTH_SPEC,
  getLanternPavilionCornerXN,
  getTrolleyInfillLandingPiers,
  LANTERN_PAVILION_SPEC,
  localToWorldXZ,
  OVERLAY_GEOMETRY_SPECS,
  PLAZA_KIOSK_SPEC,
  RUNTIME_BENCH_PARTS,
  TROLLEY_INFILL_STATION_SPEC,
} from '../shared/overlay-specs.js';
import { applyAtmosphericFogShader } from './atmospheric-fog-shader.js';
import { buildStaticBatchedMesh, geometryAttributeSignature } from './batched-mesh-utils.js';
import { getCharacterPbrTextures } from './character-pbr-textures.js';
import { GRAPHICS_PRESETS } from './graphics.js';

export { RUNTIME_BENCH_PARTS };

export const OVERLAY_SPATIAL_CELL_SIZE = 140;
export const OVERLAY_MAX_CHUNKS = 48;
export const OVERLAY_MIN_CELL_INSTANCES = 16;
export const OVERLAY_LOD_HYSTERESIS = 15;

function resolveOverlayLodPreset(graphicsSettings) {
  if (typeof graphicsSettings === 'string') {
    return GRAPHICS_PRESETS[graphicsSettings] ?? GRAPHICS_PRESETS.high;
  }
  if (graphicsSettings && typeof graphicsSettings === 'object') {
    if (
      Number.isFinite(graphicsSettings.overlayLodDistance) &&
      Number.isFinite(graphicsSettings.overlayCullDistance)
    ) {
      return graphicsSettings;
    }
    if (typeof graphicsSettings.preset === 'string') {
      return GRAPHICS_PRESETS[graphicsSettings.preset] ?? GRAPHICS_PRESETS.high;
    }
  }
  return GRAPHICS_PRESETS.high;
}

const DEFAULT_ACCENT = 0xffc845;
const DEFAULT_SECONDARY = 0x45fff4;
const MAX_LANTERN_COUNT = 24;
const STRUCTURAL_CLEARANCE = 0.02;

function anchorOnTop(parentTop, childHeight, embed = 0) {
  return parentTop + childHeight * 0.5 - embed;
}

function anchorBelow(parentBottom, childHeight, embed = 0) {
  return parentBottom - childHeight * 0.5 + embed;
}

function anchorRecessedBelow(parentTop, childHeight, recess = STRUCTURAL_CLEARANCE) {
  return parentTop - recess - childHeight * 0.5;
}

function anchorOutsideEdge(halfWidth, childThickness, clearance = STRUCTURAL_CLEARANCE) {
  return halfWidth + clearance - childThickness * 0.5;
}

function spanBetween(bottomY, topY, embedBottom = 0, embedTop = 0) {
  const y0 = bottomY - embedBottom;
  const y1 = topY + embedTop;
  const height = Math.max(0.02, y1 - y0);
  return { centerY: y0 + height * 0.5, height };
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

function getSharedMaterialPreset(key) {
  const { bone: bonePbr, brushedMetal: metalPbr } = getCharacterPbrTextures();
  switch (key) {
    case 'stone':
      return {
        color: 0x3b2854,
        roughness: 0.72,
        roughnessMap: bonePbr.roughnessMap,
        bumpMap: bonePbr.bumpMap,
        bumpScale: 0.02,
      };
    case 'iron':
      return {
        color: 0x262936,
        roughness: 0.55,
        metalness: 0.55,
        roughnessMap: metalPbr.roughnessMap,
        bumpMap: metalPbr.bumpMap,
        bumpScale: 0.015,
      };
    case 'trim':
      return {
        color: 0xffffff,
        emissive: 0x3a2040,
        emissiveIntensity: 0.25,
        roughness: 0.45,
        roughnessMap: metalPbr.roughnessMap,
        bumpMap: metalPbr.bumpMap,
        bumpScale: 0.012,
      };
    case 'lantern-glow':
      return {
        color: 0xffffff,
        emissive: 0xffffff,
        emissiveIntensity: 1.25,
        roughness: 0.25,
      };
    default:
      return undefined;
  }
}

const BATCHED_EMISSIVE_MATERIALS = new Set(['lantern-glow', 'trim']);

function applyBatchedEmissiveColorShader(material) {
  if (material.userData?.overlayBatchedEmissiveApplied) return material;
  material.customProgramCacheKey = () => 'overlay-batched-emissive-vcolor';
  material.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <emissivemap_fragment>',
      '#include <emissivemap_fragment>\n#if defined( USE_BATCHING_COLOR ) || defined( USE_COLOR ) || defined( USE_COLOR_ALPHA ) || defined( USE_INSTANCING_COLOR )\n  totalEmissiveRadiance *= vColor.rgb;\n#endif',
    );
  };
  material.userData = { ...material.userData, overlayBatchedEmissiveApplied: true };
  return material;
}

const SHARED_GEOMETRY_FACTORIES = {
  pillar: () =>
    new THREE.CylinderGeometry(
      OVERLAY_GEOMETRY_SPECS.pillar.radiusTop,
      OVERLAY_GEOMETRY_SPECS.pillar.radiusBottom,
      OVERLAY_GEOMETRY_SPECS.pillar.height,
      OVERLAY_GEOMETRY_SPECS.pillar.radialSegments,
      1,
      true,
    ),
  beam: () =>
    new THREE.BoxGeometry(
      OVERLAY_GEOMETRY_SPECS.beam.width,
      OVERLAY_GEOMETRY_SPECS.beam.height,
      OVERLAY_GEOMETRY_SPECS.beam.depth,
    ),
  lantern: () =>
    new THREE.SphereGeometry(
      OVERLAY_GEOMETRY_SPECS.lantern.radius,
      OVERLAY_GEOMETRY_SPECS.lantern.widthSegments,
      OVERLAY_GEOMETRY_SPECS.lantern.heightSegments,
    ),
  plinth: () =>
    new THREE.CylinderGeometry(
      OVERLAY_GEOMETRY_SPECS.plinth.radiusTop,
      OVERLAY_GEOMETRY_SPECS.plinth.radiusBottom,
      OVERLAY_GEOMETRY_SPECS.plinth.height,
      OVERLAY_GEOMETRY_SPECS.plinth.radialSegments,
    ),
  'unit-box': () => new THREE.BoxGeometry(1, 1, 1),
  // Open-ended unit prisms (8 tris vs 12 for BoxGeometry) for posts/piers/rails whose ends embed into adjacent solids
  'post-prism': () => {
    const geo = new THREE.CylinderGeometry(Math.SQRT1_2, Math.SQRT1_2, 1, 4, 1, true);
    geo.rotateY(Math.PI / 4);
    return geo;
  },
  'bar-prism-x': () => {
    const geo = new THREE.CylinderGeometry(Math.SQRT1_2, Math.SQRT1_2, 1, 4, 1, true);
    geo.rotateY(Math.PI / 4);
    geo.rotateZ(Math.PI / 2);
    return geo;
  },
  'bar-prism-z': () => {
    const geo = new THREE.CylinderGeometry(Math.SQRT1_2, Math.SQRT1_2, 1, 4, 1, true);
    geo.rotateY(Math.PI / 4);
    geo.rotateX(Math.PI / 2);
    return geo;
  },
  'kiosk-base': () =>
    new THREE.BoxGeometry(
      OVERLAY_GEOMETRY_SPECS.kioskBase.width,
      OVERLAY_GEOMETRY_SPECS.kioskBase.height,
      OVERLAY_GEOMETRY_SPECS.kioskBase.depth,
    ),
  'kiosk-roof': () =>
    new THREE.ConeGeometry(
      OVERLAY_GEOMETRY_SPECS.kioskRoof.radius,
      OVERLAY_GEOMETRY_SPECS.kioskRoof.height,
      OVERLAY_GEOMETRY_SPECS.kioskRoof.radialSegments,
    ),
  'cafe-table': () =>
    new THREE.CylinderGeometry(
      OVERLAY_GEOMETRY_SPECS.cafeTable.radiusTop,
      OVERLAY_GEOMETRY_SPECS.cafeTable.radiusBottom,
      OVERLAY_GEOMETRY_SPECS.cafeTable.height,
      OVERLAY_GEOMETRY_SPECS.cafeTable.radialSegments,
    ),
};

function getSharedMaterial(materials, key) {
  return materials.get(key, getSharedMaterialPreset(key));
}

function getSharedGeometry(geometries, key) {
  return geometries.get(key, SHARED_GEOMETRY_FACTORIES[key]);
}

function createInstanceCollector(boxGeo = null) {
  const helper = new THREE.Object3D();
  const instances = [];

  const push = (
    geometry,
    material,
    position,
    { rotation = [0, 0, 0], scale = [1, 1, 1], color } = {},
  ) => {
    helper.position.set(position[0], position[1], position[2]);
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

function buildLanternPavilion(def, { geometries, materials }) {
  const x = Number.isFinite(def.x) ? def.x : 0;
  const north = Number.isFinite(def.north) ? def.north : 0;
  const floor = Number.isFinite(def.floor) ? def.floor : 0;
  const pierFloor = Number.isFinite(def.pierFloor) ? def.pierFloor : null;
  const radius =
    Number.isFinite(def.radius) && def.radius > 0
      ? def.radius
      : LANTERN_PAVILION_SPEC.defaultRadius;
  const lanternCount = Math.max(4, Math.min(MAX_LANTERN_COUNT, Math.trunc(def.lanternCount ?? 8)));
  const accent = parseHexColor(def.accent, DEFAULT_ACCENT);
  const secondary = parseHexColor(def.secondary, DEFAULT_SECONDARY);

  const pillarGeo = getSharedGeometry(geometries, 'pillar');
  const beamGeo = getSharedGeometry(geometries, 'beam');
  const lanternGeo = getSharedGeometry(geometries, 'lantern');
  const plinthGeo = getSharedGeometry(geometries, 'plinth');
  const postGeo = getSharedGeometry(geometries, 'post-prism');

  const stoneMat = getSharedMaterial(materials, 'stone');
  const trimMat = getSharedMaterial(materials, 'trim');
  const lanternMat = getSharedMaterial(materials, 'lantern-glow');

  const pillarCount = LANTERN_PAVILION_SPEC.pillarCount;
  const collector = createInstanceCollector();
  const farCollector = createInstanceCollector();
  const span = radius * Math.SQRT2;
  const corners = [];
  const beamCenterY = floor + 3.55;
  const beamBottomY = beamCenterY - 0.08;
  const lanternCenterY = floor + 3.15;
  const lanternTopY = lanternCenterY + 0.24 * 1.25;
  const cordSpan = spanBetween(lanternTopY, beamBottomY, 0.11, 0.11);
  const farPillarWidth = OVERLAY_GEOMETRY_SPECS.pillar.radiusBottom * 2;

  for (let i = 0; i < pillarCount; i++) {
    const [px, pn] = getLanternPavilionCornerXN(x, north, radius, i);
    const pz = -pn;
    corners.push([px, pz]);

    const pillarCenterY = anchorOnTop(floor, LANTERN_PAVILION_SPEC.pillarHeight);
    collector.push(pillarGeo, stoneMat, [px, pillarCenterY, pz]);
    farCollector.push(postGeo, stoneMat, [px, pillarCenterY, pz], {
      scale: [farPillarWidth, LANTERN_PAVILION_SPEC.pillarHeight, farPillarWidth],
    });
    collector.push(
      plinthGeo,
      stoneMat,
      [px, anchorOnTop(floor, LANTERN_PAVILION_SPEC.plinthHeight), pz],
      {
        rotation: [0, 0, 0],
        scale: [1, 1, 1],
      },
    );

    if (pierFloor !== null && pierFloor < floor) {
      const underPier = spanBetween(pierFloor, floor);
      collector.push(pillarGeo, stoneMat, [px, underPier.centerY, pz], {
        scale: [1.3, underPier.height / OVERLAY_GEOMETRY_SPECS.pillar.height, 1.3],
      });
      farCollector.push(postGeo, stoneMat, [px, underPier.centerY, pz], {
        scale: [farPillarWidth * 1.3, underPier.height, farPillarWidth * 1.3],
      });
    }

    const [nx, nn] = getLanternPavilionCornerXN(x, north, radius, i + 1);
    const nz = -nn;
    const beamLen = i % 2 === 1 ? Math.max(0.2, span - 0.18) : span;
    const beamPos = [(px + nx) * 0.5, beamCenterY, (pz + nz) * 0.5];
    const beamRot = [0, -Math.atan2(nz - pz, nx - px), 0];
    collector.push(beamGeo, trimMat, beamPos, {
      rotation: beamRot,
      scale: [beamLen, 1, 1],
      color: i % 2 === 0 ? accent : secondary,
    });
    farCollector.push(beamGeo, stoneMat, beamPos, {
      rotation: beamRot,
      scale: [beamLen, 1, 1],
    });
  }

  let lanternIndex = 0;
  for (let side = 0; side < pillarCount; side++) {
    const sideCount =
      Math.floor(lanternCount / pillarCount) + (side < lanternCount % pillarCount ? 1 : 0);
    const [c0x, c0z] = corners[side];
    const [c1x, c1z] = corners[(side + 1) % pillarCount];
    for (let j = 0; j < sideCount; j++) {
      const t = (j + 1) / (sideCount + 1);
      const lx = c0x + (c1x - c0x) * t;
      const lz = c0z + (c1z - c0z) * t;
      collector.push(lanternGeo, lanternMat, [lx, lanternCenterY, lz], {
        scale: [1, 1.25, 1],
        color: lanternIndex % 2 === 0 ? accent : secondary,
      });
      collector.push(postGeo, stoneMat, [lx, cordSpan.centerY, lz], {
        scale: [0.04, cordSpan.height, 0.04],
      });
      lanternIndex += 1;
    }
  }

  return {
    id: def.id ?? 'lantern-pavilion',
    instances: collector.instances,
    farInstances: farCollector.instances,
    instanceCount: collector.instances.length,
  };
}

function buildPlazaKiosk(def, { geometries, materials }) {
  const x = Number.isFinite(def.x) ? def.x : 0;
  const north = Number.isFinite(def.north) ? def.north : 0;
  const floor = Number.isFinite(def.floor) ? def.floor : 0;
  const z = -north;
  const yaw = Number.isFinite(def.yaw) ? def.yaw : 0;
  const accent = parseHexColor(def.accent, DEFAULT_ACCENT);

  const baseGeo = getSharedGeometry(geometries, 'kiosk-base');
  const roofGeo = getSharedGeometry(geometries, 'kiosk-roof');
  const pillarGeo = getSharedGeometry(geometries, 'pillar');
  const stoneMat = getSharedMaterial(materials, 'stone');
  const trimMat = getSharedMaterial(materials, 'trim');

  const collector = createInstanceCollector();
  const farCollector = createInstanceCollector();

  const baseHeight = PLAZA_KIOSK_SPEC.baseHeight;
  const baseTop = floor + baseHeight;
  const roofHeight = OVERLAY_GEOMETRY_SPECS.kioskRoof.height;
  const roofBottom = floor + PLAZA_KIOSK_SPEC.roofCenterY - roofHeight * 0.5;
  const basePos = [x, anchorOnTop(floor, baseHeight), z];
  collector.push(baseGeo, stoneMat, basePos, {
    rotation: [0, yaw, 0],
    scale: [1, 1, 1],
  });
  farCollector.push(baseGeo, stoneMat, basePos, {
    rotation: [0, yaw, 0],
    scale: [1, 1, 1],
  });

  const colSpan = spanBetween(baseTop, roofBottom, 0.05, 0.08);
  for (const [lx, lz] of PLAZA_KIOSK_SPEC.cornerColumnOffsets) {
    const [cx, cz] = localToWorldXZ(x, north, yaw, lx, lz);
    collector.push(pillarGeo, stoneMat, [cx, colSpan.centerY, cz], {
      rotation: [0, yaw, 0],
      scale: [
        PLAZA_KIOSK_SPEC.columnRadiusScale,
        colSpan.height / OVERLAY_GEOMETRY_SPECS.pillar.height,
        PLAZA_KIOSK_SPEC.columnRadiusScale,
      ],
    });
  }

  const roofPos = [x, anchorOnTop(roofBottom, roofHeight), z];
  collector.push(roofGeo, trimMat, roofPos, {
    rotation: [0, yaw + Math.PI / 4, 0],
    scale: [1, 1, 1],
    color: accent,
  });
  farCollector.push(roofGeo, stoneMat, roofPos, {
    rotation: [0, yaw + Math.PI / 4, 0],
    scale: [1, 1, 1],
  });

  return {
    id: def.id ?? 'plaza-kiosk',
    instances: collector.instances,
    farInstances: farCollector.instances,
    instanceCount: collector.instances.length,
  };
}

function buildStationStair(def, { geometries, materials }) {
  const x0 = Number.isFinite(def.x0) ? def.x0 : 0;
  const x1 = Number.isFinite(def.x1) ? def.x1 : x0 + 1.8;
  const n0 = Number.isFinite(def.n0) ? def.n0 : 0;
  const n1 = Number.isFinite(def.n1) ? def.n1 : n0 + 6.0;
  const z0 = Number.isFinite(def.z0) ? def.z0 : 0;
  const z1 = Number.isFinite(def.z1) ? def.z1 : z0 + 4.0;
  const axis = def.axis === 'x' ? 'x' : 'y';
  const accent = parseHexColor(def.accent, DEFAULT_ACCENT);

  const boxGeo = getSharedGeometry(geometries, 'unit-box');
  const postGeo = getSharedGeometry(geometries, 'post-prism');
  const barXGeo = getSharedGeometry(geometries, 'bar-prism-x');
  const barZGeo = getSharedGeometry(geometries, 'bar-prism-z');
  const lanternGeo = getSharedGeometry(geometries, 'lantern');

  const ironMat = getSharedMaterial(materials, 'iron');
  const trimMat = getSharedMaterial(materials, 'trim');
  const lanternMat = getSharedMaterial(materials, 'lantern-glow');

  const collector = createInstanceCollector(boxGeo);
  const farCollector = createInstanceCollector(boxGeo);

  const dx = Math.abs(x1 - x0);
  const dn = Math.abs(n1 - n0);
  const run = axis === 'x' ? dx : dn;
  const width = axis === 'x' ? dn : dx;
  const rise = z1 - z0;
  const slopeLen = Math.hypot(run, rise);
  const steps = Math.max(4, Math.min(32, Math.round(run / 0.38)));
  const treadRun = run / steps;
  const treadThick = Math.max(0.08, Math.min(0.2, Math.abs(rise) / steps + 0.04));

  // Stepped iron treads (inset so tread ends sit cleanly inside the sloped stringers)
  const treadWidth = Math.max(0.2, width - 0.04);
  for (let i = 0; i < steps; i++) {
    const t = (i + 0.5) / steps;
    const stepY = z0 + t * rise - treadThick * 0.5;
    if (axis === 'y') {
      const sn = n0 + t * (n1 - n0);
      collector.pushBox(
        [(x0 + x1) * 0.5, stepY, -sn],
        [treadWidth, treadThick, treadRun + 0.04],
        ironMat,
      );
    } else {
      const sx = x0 + t * (x1 - x0);
      collector.pushBox(
        [sx, stepY, -(n0 + n1) * 0.5],
        [treadRun + 0.04, treadThick, treadWidth],
        ironMat,
      );
    }
  }

  // Twin sloped stringers and handrails
  const midX = (x0 + x1) * 0.5;
  const midN = (n0 + n1) * 0.5;
  const midY = (z0 + z1) * 0.5;
  const halfW = width * 0.5 - 0.06;
  const pitch = axis === 'y' ? Math.atan2(rise, n1 - n0) : Math.atan2(rise, x1 - x0);

  // Far-tier simplified stair silhouette: sloped ramp slab + twin stringers (omits individual treads & lanterns)
  if (axis === 'y') {
    farCollector.push(barZGeo, ironMat, [midX, midY - 0.14, -midN], {
      rotation: [pitch, 0, 0],
      scale: [treadWidth, 0.16, slopeLen],
    });
  } else {
    farCollector.push(barXGeo, ironMat, [midX, midY - 0.14, -midN], {
      rotation: [0, 0, pitch],
      scale: [slopeLen, 0.16, treadWidth],
    });
  }

  for (const side of [-1, 1]) {
    if (axis === 'y') {
      const sx = midX + side * halfW;
      const rotation = [pitch, 0, 0];
      collector.push(barZGeo, ironMat, [sx, midY - 0.14, -midN], {
        rotation,
        scale: [0.12, 0.24, slopeLen],
      });
      farCollector.push(barZGeo, ironMat, [sx, midY - 0.14, -midN], {
        rotation,
        scale: [0.12, 0.24, slopeLen],
      });
      collector.push(barZGeo, trimMat, [sx, midY + 0.94, -midN], {
        rotation,
        scale: [0.1, 0.08, slopeLen],
        color: accent,
      });
      collector.push(barZGeo, ironMat, [sx, midY + 0.48, -midN], {
        rotation,
        scale: [0.06, 0.06, slopeLen],
      });
    } else {
      const sz = -midN + side * halfW;
      const rotation = [0, 0, pitch];
      collector.push(barXGeo, ironMat, [midX, midY - 0.14, sz], {
        rotation,
        scale: [slopeLen, 0.24, 0.12],
      });
      farCollector.push(barXGeo, ironMat, [midX, midY - 0.14, sz], {
        rotation,
        scale: [slopeLen, 0.24, 0.12],
      });
      collector.push(barXGeo, trimMat, [midX, midY + 0.94, sz], {
        rotation,
        scale: [slopeLen, 0.08, 0.1],
        color: accent,
      });
      collector.push(barXGeo, ironMat, [midX, midY + 0.48, sz], {
        rotation,
        scale: [slopeLen, 0.06, 0.06],
      });
    }
  }

  // Vertical railing posts and glowing newel lanterns at bottom and top
  const postCount = Math.max(2, Math.min(8, Math.round(run / 2.0) + 1));
  for (let i = 0; i < postCount; i++) {
    const t = i / (postCount - 1);
    const py = z0 + t * rise;
    const isEnd = i === 0 || i === postCount - 1;
    for (const side of [-1, 1]) {
      const px = axis === 'y' ? midX + side * halfW : x0 + t * (x1 - x0);
      const pz = axis === 'y' ? -(n0 + t * (n1 - n0)) : -midN + side * halfW;
      collector.push(postGeo, ironMat, [px, py + 0.48, pz], { scale: [0.08, 0.96, 0.08] });
      if (isEnd && def.lanterns !== false) {
        collector.push(lanternGeo, lanternMat, [px, py + 1.12, pz], {
          scale: [0.65, 0.85, 0.65],
          color: accent,
        });
      }
    }
  }

  // Optional landing slabs (bottom / top) with grounded piers and open-edge guardrails
  if (Array.isArray(def.landings)) {
    const minStairX = Math.min(x0, x1);
    const maxStairX = Math.max(x0, x1);
    const minStairN = Math.min(n0, n1);
    const maxStairN = Math.max(n0, n1);
    const EDGE_EPS = 0.15;

    for (const land of def.landings) {
      if (!land) continue;
      const lx0 = Number.isFinite(land.x0) ? land.x0 : x0;
      const lx1 = Number.isFinite(land.x1) ? land.x1 : x1;
      const ln0 = Number.isFinite(land.n0) ? land.n0 : n0;
      const ln1 = Number.isFinite(land.n1) ? land.n1 : n1;
      const lz = Number.isFinite(land.floor) ? land.floor : z1;
      const slabThick = 0.24;
      const minLx = Math.min(lx0, lx1);
      const maxLx = Math.max(lx0, lx1);
      const minLn = Math.min(ln0, ln1);
      const maxLn = Math.max(ln0, ln1);
      const lw = maxLx - minLx;
      const ld = maxLn - minLn;

      const landingPos = [
        (minLx + maxLx) * 0.5,
        anchorBelow(lz, slabThick),
        -(minLn + maxLn) * 0.5,
      ];
      collector.pushBox(landingPos, [lw, slabThick, ld], ironMat);
      farCollector.pushBox(landingPos, [lw, slabThick, ld], ironMat);

      // Supporting vertical piers descending from landing underside (lz - slabThick)
      const pierBottom = Number.isFinite(land.groundFloor)
        ? land.groundFloor
        : Number.isFinite(def.groundFloor)
          ? def.groundFloor
          : lz > z0 + 0.3
            ? z0
            : lz - 0.8;
      const pierTop = lz - slabThick + 0.04;
      const pierH = Math.max(0.4, pierTop - pierBottom);
      const pierSpan = spanBetween(pierTop - pierH, pierTop);
      const insetX = Math.min(0.14, lw * 0.2);
      const insetN = Math.min(0.14, ld * 0.2);
      for (const px of [minLx + insetX, maxLx - insetX]) {
        for (const pn of [minLn + insetN, maxLn - insetN]) {
          collector.push(postGeo, ironMat, [px, pierSpan.centerY, -pn], {
            scale: [0.18, pierSpan.height, 0.18],
          });
        }
      }

      // Perimeter guardrails on open drop-off edges (keeping stair and walkway entries clear)
      const openings = { south: [], north: [], west: [], east: [] };
      if (axis === 'y') {
        const isTopLanding = Math.abs(minLn - maxStairN) <= EDGE_EPS;
        const isBottomLanding = Math.abs(maxLn - minStairN) <= EDGE_EPS;
        if (isTopLanding) openings.south.push([minStairX, maxStairX]);
        if (isBottomLanding) openings.north.push([minStairX, maxStairX]);
        const overhangsWest = minLx < minStairX - 0.05;
        const overhangsEast = maxLx > maxStairX + 0.05;
        if (overhangsWest) {
          openings.west.push([minLn, maxLn]);
        } else if (overhangsEast) {
          openings.east.push([minLn, maxLn]);
        } else {
          // Flush landing: leave opposite end open as straight-through walk path
          if (isTopLanding) openings.north.push([minLx, maxLx]);
          else if (isBottomLanding) openings.south.push([minLx, maxLx]);
        }
      } else {
        const isHighLanding = Math.abs(minLx - maxStairX) <= EDGE_EPS;
        const isLowLanding = Math.abs(maxLx - minStairX) <= EDGE_EPS;
        if (isHighLanding) openings.west.push([minStairN, maxStairN]);
        if (isLowLanding) openings.east.push([minStairN, maxStairN]);
        const overhangsSouth = minLn < minStairN - 0.05;
        const overhangsNorth = maxLn > maxStairN + 0.05;
        if (overhangsSouth) {
          openings.south.push([minLx, maxLx]);
        } else if (overhangsNorth) {
          openings.north.push([minLx, maxLx]);
        } else {
          if (isHighLanding) openings.east.push([minLn, maxLn]);
          else if (isLowLanding) openings.west.push([minLn, maxLn]);
        }
      }

      pushSlabGuardrails(collector, {
        minX: minLx,
        maxX: maxLx,
        minN: minLn,
        maxN: maxLn,
        floorY: lz,
        openings,
        postMat: ironMat,
        trimMat,
        accent,
        postGeo,
        barXGeo,
        barZGeo,
      });
    }
  }

  return {
    id: def.id ?? 'station-stair',
    instances: collector.instances,
    farInstances: farCollector.instances,
    instanceCount: collector.instances.length,
  };
}

function mergeIntervals(intervals) {
  if (intervals.length <= 1) return intervals;
  const sorted = intervals.slice().sort((a, b) => a[0] - b[0]);
  const merged = [sorted[0].slice()];
  for (let i = 1; i < sorted.length; i++) {
    const prev = merged[merged.length - 1];
    const curr = sorted[i];
    if (curr[0] <= prev[1] + 1e-4) {
      if (curr[1] > prev[1]) prev[1] = curr[1];
    } else {
      merged.push(curr.slice());
    }
  }
  return merged;
}

function subtractIntervals(start, end, openings) {
  if (openings.length === 0) return [[start, end]];
  const merged = mergeIntervals(openings);
  const segments = [];
  let cursor = start;
  for (const [o0, o1] of merged) {
    const c0 = Math.max(start, o0);
    const c1 = Math.min(end, o1);
    if (c1 <= c0) continue;
    if (c0 - cursor > 0.05) {
      segments.push([cursor, c0]);
    }
    cursor = Math.max(cursor, c1);
  }
  if (end - cursor > 0.05) {
    segments.push([cursor, end]);
  }
  return segments;
}

function pushSlabGuardrails(
  collector,
  {
    minX,
    maxX,
    minN,
    maxN,
    floorY,
    openings,
    postMat,
    trimMat,
    accent,
    postGeo,
    barXGeo,
    barZGeo,
    includeMidRail = true,
    postSpacing = 3.0,
    maxPosts = 5,
  },
) {
  const INSET = 0.08;
  const MIN_SEG = 0.2;
  const edges = [
    { alongX: true, fixed: minN + INSET, start: minX, end: maxX, holes: openings.south ?? [] },
    { alongX: true, fixed: maxN - INSET, start: minX, end: maxX, holes: openings.north ?? [] },
    { alongX: false, fixed: minX + INSET, start: minN, end: maxN, holes: openings.west ?? [] },
    { alongX: false, fixed: maxX - INSET, start: minN, end: maxN, holes: openings.east ?? [] },
  ];
  const placedPosts = [];

  for (const edge of edges) {
    const segments = subtractIntervals(edge.start, edge.end, edge.holes);
    for (const [s0, s1] of segments) {
      const segLen = s1 - s0;
      if (segLen < MIN_SEG) continue;
      const segMid = (s0 + s1) * 0.5;
      if (edge.alongX) {
        const z = -edge.fixed;
        collector.push(barXGeo, trimMat, [segMid, floorY + 0.94, z], {
          scale: [segLen, 0.08, 0.08],
          color: accent,
        });
        if (includeMidRail) {
          collector.push(barXGeo, postMat, [segMid, floorY + 0.48, z], {
            scale: [segLen, 0.06, 0.06],
          });
        }
      } else {
        const x = edge.fixed;
        collector.push(barZGeo, trimMat, [x, floorY + 0.94, -segMid], {
          scale: [0.08, 0.08, segLen],
          color: accent,
        });
        if (includeMidRail) {
          collector.push(barZGeo, postMat, [x, floorY + 0.48, -segMid], {
            scale: [0.06, 0.06, segLen],
          });
        }
      }

      const postCount = Math.max(2, Math.min(maxPosts, Math.round(segLen / postSpacing) + 1));
      for (let i = 0; i < postCount; i++) {
        const t = i / (postCount - 1);
        const coord = s0 + t * segLen;
        const px = edge.alongX ? coord : edge.fixed;
        const pz = edge.alongX ? -edge.fixed : -coord;
        // Deduplicate shared corner posts across adjacent closed edges
        if (placedPosts.some(([ox, oz]) => Math.abs(ox - px) < 0.18 && Math.abs(oz - pz) < 0.18)) {
          continue;
        }
        placedPosts.push([px, pz]);
        // Spans [floorY - 0.06, floorY + 0.96] so posts embed into both slab and top rail
        collector.push(postGeo, postMat, [px, floorY + 0.45, pz], { scale: [0.08, 1.02, 0.08] });
      }
    }
  }
}

function buildTerraceBridge(def, { geometries, materials, terraceBridges = [] }) {
  const x0 = Number.isFinite(def.x0) ? def.x0 : 0;
  const x1 = Number.isFinite(def.x1) ? def.x1 : x0 + 10;
  const n0 = Number.isFinite(def.n0) ? def.n0 : 0;
  const n1 = Number.isFinite(def.n1) ? def.n1 : n0 + 2.1;
  const floor = Number.isFinite(def.floor) ? def.floor : 0;
  const accent = parseHexColor(def.accent, DEFAULT_ACCENT);
  const secondary = parseHexColor(def.secondary, DEFAULT_SECONDARY);

  const boxGeo = getSharedGeometry(geometries, 'unit-box');
  const postGeo = getSharedGeometry(geometries, 'post-prism');
  const barXGeo = getSharedGeometry(geometries, 'bar-prism-x');
  const barZGeo = getSharedGeometry(geometries, 'bar-prism-z');
  const lanternGeo = getSharedGeometry(geometries, 'lantern');

  const ironMat = getSharedMaterial(materials, 'iron');
  const trimMat = getSharedMaterial(materials, 'trim');
  const lanternMat = getSharedMaterial(materials, 'lantern-glow');

  const collector = createInstanceCollector(boxGeo);
  const farCollector = createInstanceCollector(boxGeo);

  const minX = Math.min(x0, x1);
  const maxX = Math.max(x0, x1);
  const minN = Math.min(n0, n1);
  const maxN = Math.max(n0, n1);
  const dx = maxX - minX;
  const dn = maxN - minN;
  const cx = (minX + maxX) * 0.5;
  const cz = -(minN + maxN) * 0.5;
  const alongX = dx >= dn;
  const span = alongX ? dx : dn;
  const width = alongX ? dn : dx;

  // Detect same-floor abutting terrace-bridge spans for junction openings and collinear seams
  const ABUT_EPS = 0.08;
  const FLOOR_EPS = 0.05;
  const MIN_OVERLAP = 0.1;
  const openingsBySide = new Map([
    [-1, []],
    [1, []],
  ]);
  let suppressLowEndPosts = false;

  for (const other of terraceBridges) {
    if (!other || other === def || (def.id && other.id === def.id)) continue;
    const otherFloor = Number.isFinite(other.floor) ? other.floor : 0;
    if (Math.abs(otherFloor - floor) > FLOOR_EPS) continue;
    const ox0 = Number.isFinite(other.x0) ? other.x0 : 0;
    const ox1 = Number.isFinite(other.x1) ? other.x1 : ox0 + 10;
    const on0 = Number.isFinite(other.n0) ? other.n0 : 0;
    const on1 = Number.isFinite(other.n1) ? other.n1 : on0 + 2.1;
    const oMinX = Math.min(ox0, ox1);
    const oMaxX = Math.max(ox0, ox1);
    const oMinN = Math.min(on0, on1);
    const oMaxN = Math.max(on0, on1);
    const oAlongX = oMaxX - oMinX >= oMaxN - oMinN;

    if (oAlongX !== alongX) {
      if (alongX) {
        // Host runs along X: side = -1 is north edge (maxN), side = +1 is south edge (minN)
        const ov0 = Math.max(minX, oMinX);
        const ov1 = Math.min(maxX, oMaxX);
        if (ov1 - ov0 > MIN_OVERLAP) {
          if (Math.abs(oMinN - maxN) <= ABUT_EPS) {
            openingsBySide.get(-1).push([ov0, ov1]);
          }
          if (Math.abs(oMaxN - minN) <= ABUT_EPS) {
            openingsBySide.get(1).push([ov0, ov1]);
          }
        }
      } else {
        // Host runs along N: side = -1 is west edge (minX), side = +1 is east edge (maxX)
        const ov0 = Math.max(minN, oMinN);
        const ov1 = Math.min(maxN, oMaxN);
        if (ov1 - ov0 > MIN_OVERLAP) {
          if (Math.abs(oMaxX - minX) <= ABUT_EPS) {
            openingsBySide.get(-1).push([ov0, ov1]);
          }
          if (Math.abs(oMinX - maxX) <= ABUT_EPS) {
            openingsBySide.get(1).push([ov0, ov1]);
          }
        }
      }
    } else if (alongX) {
      const transverseOverlap = Math.min(maxN, oMaxN) - Math.max(minN, oMinN);
      if (transverseOverlap > MIN_OVERLAP && Math.abs(oMaxX - minX) <= ABUT_EPS) {
        suppressLowEndPosts = true;
      }
    } else {
      const transverseOverlap = Math.min(maxX, oMaxX) - Math.max(minX, oMinX);
      if (transverseOverlap > MIN_OVERLAP && Math.abs(oMaxN - minN) <= ABUT_EPS) {
        suppressLowEndPosts = true;
      }
    }
  }

  // Main iron deck slab and gilded edge trim (offset >= 0.02m outward from deck sides)
  const deckThick = 0.28;
  const deckPos = [cx, anchorBelow(floor, deckThick), cz];
  collector.pushBox(deckPos, [dx, deckThick, dn], ironMat);
  farCollector.pushBox(deckPos, [dx, deckThick, dn], ironMat);

  // Underside longitudinal girders, transverse cross-bracing, and end abutments / piers
  const girderHalfW = Math.max(0.2, width * 0.5 - 0.28);
  const girderLen = Math.max(0.2, span - 0.04);
  const girderCenterY = floor - 0.43; // height 0.34 -> [floor - 0.60, floor - 0.26], embeds into deck underside (floor - 0.28)
  for (const side of [-1, 1]) {
    if (alongX) {
      collector.push(barXGeo, ironMat, [cx, girderCenterY, cz + side * girderHalfW], {
        scale: [girderLen, 0.34, 0.18],
      });
      farCollector.push(barXGeo, ironMat, [cx, girderCenterY, cz + side * girderHalfW], {
        scale: [girderLen, 0.34, 0.18],
      });
    } else {
      collector.push(barZGeo, ironMat, [cx + side * girderHalfW, girderCenterY, cz], {
        scale: [0.18, 0.34, girderLen],
      });
      farCollector.push(barZGeo, ironMat, [cx + side * girderHalfW, girderCenterY, cz], {
        scale: [0.18, 0.34, girderLen],
      });
    }
  }

  const crossSpan = Math.max(0.3, girderHalfW * 2);
  const crossCount = Math.max(2, Math.min(4, Math.round(span / 18) + 1));
  const crossInset = Math.min(0.45, span * 0.08);
  for (let i = 0; i < crossCount; i++) {
    const t = i / (crossCount - 1);
    const coord = (alongX ? minX : minN) + crossInset + t * Math.max(0.1, span - crossInset * 2);
    if (alongX) {
      collector.push(barZGeo, ironMat, [coord, floor - 0.46, cz], {
        scale: [0.14, 0.2, crossSpan],
      });
    } else {
      collector.push(barXGeo, ironMat, [cx, floor - 0.46, -coord], {
        scale: [crossSpan, 0.2, 0.14],
      });
    }
  }

  // End abutments and intermediate piers (full-height when groundFloor is given; bounded corbels otherwise)
  const hasExplicitGround = Number.isFinite(def.groundFloor) && def.groundFloor < floor - 0.6;
  const endInset = Math.min(0.55, span * 0.12);
  const spanStart = (alongX ? minX : minN) + endInset;
  const spanEnd = (alongX ? maxX : maxN) - endInset;
  const pierTop = floor - 0.55; // embeds 0.05m into girder bottom (floor - 0.60)

  if (hasExplicitGround) {
    const pierH = Math.max(0.5, pierTop - def.groundFloor);
    const pierCenterY = pierTop - pierH * 0.5;
    const pierBays = span >= 18 ? Math.max(2, Math.min(6, Math.round(span / 20))) : 1;
    for (let i = 0; i <= pierBays; i++) {
      const t = i / pierBays;
      const coord = spanStart + t * Math.max(0.1, spanEnd - spanStart);
      for (const side of [-1, 1]) {
        const px = alongX ? coord : cx + side * girderHalfW;
        const pz = alongX ? cz + side * girderHalfW : -coord;
        collector.push(postGeo, ironMat, [px, pierCenterY, pz], { scale: [0.28, pierH, 0.28] });
      }
      if (alongX) {
        collector.push(barZGeo, ironMat, [coord, floor - 0.72, cz], {
          scale: [0.24, 0.24, crossSpan + 0.16],
        });
      } else {
        collector.push(barXGeo, ironMat, [cx, floor - 0.72, -coord], {
          scale: [crossSpan + 0.16, 0.24, 0.24],
        });
      }
    }
  } else {
    // Bounded end abutment corbels (staying clear of lower terrace walkways 5.4m below)
    for (const coord of [spanStart, spanEnd]) {
      if (alongX) {
        collector.push(postGeo, ironMat, [coord, floor - 1.18, cz], {
          scale: [0.9, 1.25, crossSpan + 0.24],
        });
      } else {
        collector.push(postGeo, ironMat, [cx, floor - 1.18, -coord], {
          scale: [crossSpan + 0.24, 1.25, 0.9],
        });
      }
    }

    // Intermediate underside pier bents on long spans (>= 18m)
    if (span >= 18) {
      const pierBays = Math.max(2, Math.min(5, Math.round(span / 24)));
      for (let i = 1; i < pierBays; i++) {
        const t = i / pierBays;
        const coord = spanStart + t * Math.max(0.1, spanEnd - spanStart);
        if (alongX) {
          collector.push(postGeo, ironMat, [coord, floor - 1.175, cz], {
            scale: [0.28, 1.25, crossSpan + 0.08],
          });
        } else {
          collector.push(postGeo, ironMat, [cx, floor - 1.175, -coord], {
            scale: [crossSpan + 0.08, 1.25, 0.28],
          });
        }
      }
    }
  }

  const halfW = width * 0.5 - 0.06;
  const trimThick = 0.12;
  const trimHalfW = anchorOutsideEdge(width * 0.5, trimThick, STRUCTURAL_CLEARANCE);
  const spanMin = alongX ? minX : minN;
  const spanMax = alongX ? maxX : maxN;
  for (const side of [-1, 1]) {
    const segments = subtractIntervals(spanMin, spanMax, openingsBySide.get(side));
    for (const [s0, s1] of segments) {
      const segLen = s1 - s0;
      const trimSegLen = Math.max(0.02, segLen - STRUCTURAL_CLEARANCE * 2);
      const segMid = (s0 + s1) * 0.5;
      if (alongX) {
        const rz = cz + side * halfW;
        const trimRz = cz + side * trimHalfW;
        collector.push(barXGeo, trimMat, [segMid, floor - 0.02, trimRz], {
          scale: [trimSegLen, 0.08, trimThick],
          color: accent,
        });
        collector.push(barXGeo, trimMat, [segMid, floor + 0.96, rz], {
          scale: [segLen, 0.08, 0.1],
          color: accent,
        });
        collector.push(barXGeo, ironMat, [segMid, floor + 0.5, rz], {
          scale: [segLen, 0.06, 0.06],
        });
      } else {
        const rx = cx + side * halfW;
        const trimRx = cx + side * trimHalfW;
        const segCz = -segMid;
        collector.push(barZGeo, trimMat, [trimRx, floor - 0.02, segCz], {
          scale: [trimThick, 0.08, trimSegLen],
          color: accent,
        });
        collector.push(barZGeo, trimMat, [rx, floor + 0.96, segCz], {
          scale: [0.1, 0.08, segLen],
          color: accent,
        });
        collector.push(barZGeo, ironMat, [rx, floor + 0.5, segCz], {
          scale: [0.06, 0.06, segLen],
        });
      }
    }
  }

  // Railing posts (end posts inset 0.05m onto deck) & hanging lanterns along the bridge span
  const POST_OPENING_MARGIN = 0.05;
  const POST_END_INSET = 0.05;
  const postCount = Math.max(3, Math.min(10, Math.round(span / 4.5) + 1));
  const lanternStride = postCount > 6 ? 2 : 1;
  const railSpanStart = alongX ? x0 : n0;
  const railSpanEnd = alongX ? x1 : n1;
  const spanDir = Math.sign(railSpanEnd - railSpanStart) || 1;
  const railEndInset = span > POST_END_INSET * 2 ? POST_END_INSET : 0;
  for (let i = 0; i < postCount; i++) {
    const t = i / (postCount - 1);
    const rawCoord = railSpanStart + t * (railSpanEnd - railSpanStart);
    if (suppressLowEndPosts && Math.abs(rawCoord - spanMin) <= ABUT_EPS) continue;
    const coord =
      i === 0
        ? railSpanStart + spanDir * railEndInset
        : i === postCount - 1
          ? railSpanEnd - spanDir * railEndInset
          : rawCoord;
    const hasLantern = i === 0 || i === postCount - 1 || i % lanternStride === 0;
    const lanternColor = i % 2 === 0 ? accent : secondary;
    for (const side of [-1, 1]) {
      const sideOpenings = openingsBySide.get(side);
      let inOpening = false;
      for (const [o0, o1] of sideOpenings) {
        if (coord >= o0 - POST_OPENING_MARGIN && coord <= o1 + POST_OPENING_MARGIN) {
          inOpening = true;
          break;
        }
      }
      if (inOpening) continue;
      const px = alongX ? coord : cx + side * halfW;
      const pz = alongX ? cz + side * halfW : -coord;
      collector.push(postGeo, ironMat, [px, anchorOnTop(floor, 1.04), pz], {
        scale: [0.09, 1.04, 0.09],
      });
      if (hasLantern) {
        collector.push(lanternGeo, lanternMat, [px, floor + 1.24, pz], {
          scale: [0.7, 0.9, 0.7],
          color: lanternColor,
        });
      }
    }
  }

  return {
    id: def.id ?? 'terrace-bridge',
    instances: collector.instances,
    farInstances: farCollector.instances,
    instanceCount: collector.instances.length,
  };
}

function buildTrolleyInfillStation(def, { geometries, materials }) {
  const deck = def.deck;
  if (!deck) return null;
  const x0 = Number.isFinite(deck.x0) ? deck.x0 : 0;
  const x1 = Number.isFinite(deck.x1) ? deck.x1 : x0 + 8;
  const n0 = Number.isFinite(deck.n0) ? deck.n0 : 0;
  const n1 = Number.isFinite(deck.n1) ? deck.n1 : n0 + 6;
  const floor = Number.isFinite(def.floor) ? def.floor : 0;
  const groundFloor = Number.isFinite(def.groundFloor) ? def.groundFloor : floor - 6;
  const pierFloor = Number.isFinite(def.pierFloor)
    ? Math.min(groundFloor, def.pierFloor)
    : groundFloor;
  const accent = parseHexColor(def.accent, DEFAULT_ACCENT);
  const secondary = parseHexColor(def.secondary, DEFAULT_SECONDARY);

  const boxGeo = getSharedGeometry(geometries, 'unit-box');
  const postGeo = getSharedGeometry(geometries, 'post-prism');
  const barXGeo = getSharedGeometry(geometries, 'bar-prism-x');
  const barZGeo = getSharedGeometry(geometries, 'bar-prism-z');
  const pillarGeo = getSharedGeometry(geometries, 'pillar');
  const lanternGeo = getSharedGeometry(geometries, 'lantern');

  const stoneMat = getSharedMaterial(materials, 'stone');
  const trimMat = getSharedMaterial(materials, 'trim');
  const lanternMat = getSharedMaterial(materials, 'lantern-glow');

  const collector = createInstanceCollector(boxGeo);
  const farCollector = createInstanceCollector(boxGeo);

  const pushPillar = (cx, yBottom, yTop, cz, radiusScale = 1) => {
    const height = Math.max(0.4, yTop - yBottom);
    collector.push(pillarGeo, stoneMat, [cx, yBottom + height * 0.5, cz], {
      scale: [radiusScale, height / 3.6, radiusScale],
    });
  };

  const pushLantern = (cx, cy, cz, color) => {
    collector.push(lanternGeo, lanternMat, [cx, cy, cz], {
      scale: [1, 1.2, 1],
      color,
    });
  };

  const deckW = Math.max(1, x1 - x0);
  const deckD = Math.max(1, n1 - n0);
  const deckCx = (x0 + x1) * 0.5;
  const deckCz = -((n0 + n1) * 0.5);

  // Platform deck slab + luminous gold safety curb recessed 0.02m below stone top
  const deckThick = 0.44;
  const deckSlabPos = [deckCx, anchorBelow(floor, deckThick), deckCz];
  collector.pushBox(deckSlabPos, [deckW, deckThick, deckD], stoneMat);
  farCollector.pushBox(deckSlabPos, [deckW, deckThick, deckD], stoneMat);
  collector.pushBox(
    [deckCx, anchorRecessedBelow(floor, 0.1, STRUCTURAL_CLEARANCE), deckCz],
    [deckW + 0.18, 0.1, deckD + 0.18],
    trimMat,
    { color: accent },
  );

  // Canopy columns, fascia roof, and hanging station lanterns (corner lanterns offset inward clear of columns)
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
  const fasciaCenterY = floor + canopyH - 0.02;
  const fasciaBottomY = fasciaCenterY - 0.06;
  const canopyLanternY = anchorBelow(fasciaBottomY, 0.24 * 2 * 1.2, 0.008);
  const lanternInwardX = Math.min(0.38, Math.max(0, (px1 - px0) * 0.25));
  const lanternInwardZ = Math.min(0.38, Math.max(0, Math.abs(pz1 - pz0) * 0.25));
  for (const px of [px0, px1]) {
    for (const pz of [pz0, pz1]) {
      pushPillar(
        px,
        floor,
        floor + canopyH,
        pz,
        TROLLEY_INFILL_STATION_SPEC.canopyColumnRadiusScale,
      );
      // Structural viaduct piers extending from platform down to canyon/ground floor
      pushPillar(
        px,
        pierFloor,
        floor - TROLLEY_INFILL_STATION_SPEC.pierTopOffset,
        pz,
        TROLLEY_INFILL_STATION_SPEC.pierRadiusScale,
      );
      const farColSpan = spanBetween(pierFloor, floor + canopyH);
      const farColWidth =
        OVERLAY_GEOMETRY_SPECS.pillar.radiusBottom *
        2 *
        TROLLEY_INFILL_STATION_SPEC.canopyColumnRadiusScale;
      farCollector.push(postGeo, stoneMat, [px, farColSpan.centerY, pz], {
        scale: [farColWidth, farColSpan.height, farColWidth],
      });
      const lx = px + Math.sign(deckCx - px) * lanternInwardX;
      const lz = pz + Math.sign(deckCz - pz) * lanternInwardZ;
      pushLantern(lx, canopyLanternY, lz, accent);
    }
  }
  const canopyRoofPos = [deckCx, anchorOnTop(floor + canopyH, 0.24), deckCz];
  collector.pushBox(canopyRoofPos, [deckW + 0.4, 0.24, deckD + 0.4], stoneMat);
  farCollector.pushBox(canopyRoofPos, [deckW + 0.4, 0.24, deckD + 0.4], stoneMat);
  collector.pushBox([deckCx, fasciaCenterY, deckCz], [deckW + 0.52, 0.12, deckD + 0.52], trimMat, {
    color: secondary,
  });
  pushLantern(deckCx, canopyLanternY, pz0, secondary);
  pushLantern(deckCx, canopyLanternY, pz1, secondary);

  // Switchback stair tower landings, stepped flights, stanchioned handrails, and perimeter guardrails
  const landings = Array.isArray(def.landings) ? def.landings : [];
  const flights = Array.isArray(def.flights) ? def.flights : [];
  const allSlabs = [
    {
      minX: Math.min(x0, x1),
      maxX: Math.max(x0, x1),
      minN: Math.min(n0, n1),
      maxN: Math.max(n0, n1),
      y: floor,
      isDeck: true,
    },
  ];

  for (const l of landings) {
    const lMinX = Math.min(l[0], l[1]);
    const lMaxX = Math.max(l[0], l[1]);
    const lMinN = Math.min(l[2], l[3]);
    const lMaxN = Math.max(l[2], l[3]);
    const lw = Math.max(0.5, lMaxX - lMinX);
    const ld = Math.max(0.5, lMaxN - lMinN);
    const lcx = (lMinX + lMaxX) * 0.5;
    const lcz = -((lMinN + lMaxN) * 0.5);
    const ly = l[4];
    const landSlabPos = [lcx, anchorBelow(ly, 0.32), lcz];
    collector.pushBox(landSlabPos, [lw, 0.32, ld], stoneMat);
    farCollector.pushBox(landSlabPos, [lw, 0.32, ld], stoneMat);
    collector.pushBox(
      [lcx, anchorRecessedBelow(ly, 0.08, STRUCTURAL_CLEARANCE), lcz],
      [lw + 0.1, 0.08, ld + 0.1],
      trimMat,
      { color: secondary },
    );
    allSlabs.push({ minX: lMinX, maxX: lMaxX, minN: lMinN, maxN: lMaxN, y: ly, isDeck: false });
  }

  // Grounded underside support piers for elevated landings (stacked footprints deduplicated)
  for (const pier of getTrolleyInfillLandingPiers(def)) {
    pushPillar(
      pier.x,
      pierFloor,
      pier.yTop,
      -pier.north,
      TROLLEY_INFILL_STATION_SPEC.landingPierRadiusScale,
    );
  }

  // Compute guardrail openings for deck and each landing from abutting flights, same-height slabs, and ground entries
  const EDGE_EPS = 0.2;
  const HEIGHT_EPS = 0.35;
  for (let sIdx = 0; sIdx < allSlabs.length; sIdx++) {
    const slab = allSlabs[sIdx];
    const openings = { south: [], north: [], west: [], east: [] };
    const flightEdges = new Set();

    for (let oIdx = 0; oIdx < allSlabs.length; oIdx++) {
      if (oIdx === sIdx) continue;
      const other = allSlabs[oIdx];
      if (Math.abs(other.y - slab.y) > HEIGHT_EPS) continue;
      const ovX0 = Math.max(slab.minX, other.minX);
      const ovX1 = Math.min(slab.maxX, other.maxX);
      if (ovX1 - ovX0 > 0.1) {
        if (Math.abs(other.maxN - slab.minN) <= EDGE_EPS) openings.south.push([ovX0, ovX1]);
        if (Math.abs(other.minN - slab.maxN) <= EDGE_EPS) openings.north.push([ovX0, ovX1]);
      }
      const ovN0 = Math.max(slab.minN, other.minN);
      const ovN1 = Math.min(slab.maxN, other.maxN);
      if (ovN1 - ovN0 > 0.1) {
        if (Math.abs(other.maxX - slab.minX) <= EDGE_EPS) openings.west.push([ovN0, ovN1]);
        if (Math.abs(other.minX - slab.maxX) <= EDGE_EPS) openings.east.push([ovN0, ovN1]);
      }
    }

    for (const f of flights) {
      const fMinX = Math.min(f[0], f[1]);
      const fMaxX = Math.max(f[0], f[1]);
      const fMinN = Math.min(f[2], f[3]);
      const fMaxN = Math.max(f[2], f[3]);
      const hStart = f[4];
      const hEnd = f[5];
      const fAxis = f[6] === 'x' ? 'x' : 'y';

      if (fAxis === 'x') {
        const ovN0 = Math.max(slab.minN, fMinN);
        const ovN1 = Math.min(slab.maxN, fMaxN);
        if (ovN1 - ovN0 > 0.1) {
          if (Math.abs(fMinX - slab.maxX) <= EDGE_EPS && Math.abs(hStart - slab.y) <= HEIGHT_EPS) {
            openings.east.push([ovN0, ovN1]);
            flightEdges.add('east');
          }
          if (Math.abs(fMaxX - slab.minX) <= EDGE_EPS && Math.abs(hEnd - slab.y) <= HEIGHT_EPS) {
            openings.west.push([ovN0, ovN1]);
            flightEdges.add('west');
          }
        }
      } else {
        const ovX0 = Math.max(slab.minX, fMinX);
        const ovX1 = Math.min(slab.maxX, fMaxX);
        if (ovX1 - ovX0 > 0.1) {
          if (Math.abs(fMinN - slab.maxN) <= EDGE_EPS && Math.abs(hStart - slab.y) <= HEIGHT_EPS) {
            openings.north.push([ovX0, ovX1]);
            flightEdges.add('north');
          }
          if (Math.abs(fMaxN - slab.minN) <= EDGE_EPS && Math.abs(hEnd - slab.y) <= HEIGHT_EPS) {
            openings.south.push([ovX0, ovX1]);
            flightEdges.add('south');
          }
        }
      }
    }

    // Keep street/ground entry clear on ground-level landings opposite the flight connection
    if (!slab.isDeck && Math.abs(slab.y - groundFloor) <= HEIGHT_EPS) {
      if (flightEdges.has('west')) openings.east.push([slab.minN, slab.maxN]);
      if (flightEdges.has('east')) openings.west.push([slab.minN, slab.maxN]);
      if (flightEdges.has('south')) openings.north.push([slab.minX, slab.maxX]);
      if (flightEdges.has('north')) openings.south.push([slab.minX, slab.maxX]);
    }

    pushSlabGuardrails(collector, {
      minX: slab.minX,
      maxX: slab.maxX,
      minN: slab.minN,
      maxN: slab.maxN,
      floorY: slab.y,
      openings,
      postMat: stoneMat,
      trimMat,
      accent,
      postGeo,
      barXGeo,
      barZGeo,
      includeMidRail: false,
      postSpacing: 6.0,
      maxPosts: 3,
    });
  }

  for (const f of flights) {
    const fw = Math.max(0.5, f[1] - f[0]);
    const runN = Math.max(0.5, f[3] - f[2]);
    const hStart = f[4];
    const hEnd = f[5];
    const axis = f[6] === 'x' ? 'x' : 'y';
    const dh = hEnd - hStart;
    const fcx = (f[0] + f[1]) * 0.5;
    const fcy = (hStart + hEnd) * 0.5 - 0.16;
    const fcz = -((f[2] + f[3]) * 0.5);
    const run = axis === 'x' ? fw : runN;
    const width = axis === 'x' ? runN : fw;
    const stepsFromRun = Math.round(run / 0.42);
    const stepsFromRise = Math.ceil(Math.abs(dh) / 0.18);
    const steps = Math.max(4, Math.min(60, Math.max(stepsFromRun, stepsFromRise)));
    const treadRun = run / steps;
    const stepRise = Math.abs(dh) / steps;
    const treadThick = Math.max(0.08, Math.min(0.2, stepRise + 0.03));
    const treadWidth = Math.max(0.2, width - 0.06);
    const stanchionCount = Math.max(2, Math.ceil(run / 2.8) + 1);
    if (axis === 'x') {
      const slopeLen = Math.hypot(fw, dh);
      const pitch = Math.atan2(dh, fw);
      const rotation = [0, 0, pitch];
      farCollector.push(barXGeo, stoneMat, [fcx, fcy, fcz], {
        rotation,
        scale: [slopeLen, 0.24, treadWidth],
      });
      // Stepped stone treads and overlapping risers (ends sit inside the twin stringers)
      for (let i = 0; i < steps; i++) {
        const t = (i + 0.5) / steps;
        const sx = f[0] + t * (f[1] - f[0]);
        const stepY = hStart + t * dh - treadThick * 0.5;
        collector.push(barZGeo, stoneMat, [sx, stepY, fcz], {
          scale: [treadRun + 0.03, treadThick, treadWidth],
        });
      }
      // Twin sloped stringers, handrails, and vertical stanchions
      for (const rn of [f[2] + 0.08, f[3] - 0.08]) {
        collector.push(barXGeo, stoneMat, [fcx, fcy, -rn], {
          rotation,
          scale: [slopeLen, 0.26, 0.12],
        });
        collector.push(barXGeo, trimMat, [fcx, fcy + 0.92, -rn], {
          rotation,
          scale: [slopeLen, 0.09, 0.09],
          color: accent,
        });
        for (let i = 0; i < stanchionCount; i++) {
          const t = i / (stanchionCount - 1);
          const px = f[0] + t * (f[1] - f[0]);
          const ySurf = hStart + t * dh;
          // Spans [ySurf - 0.18, ySurf + 0.76], embedding into stringer below and handrail above
          const stanchionSpan = spanBetween(ySurf - 0.16, ySurf + 0.76, 0.02, 0);
          collector.push(postGeo, stoneMat, [px, stanchionSpan.centerY, -rn], {
            scale: [0.08, stanchionSpan.height, 0.08],
          });
        }
      }
    } else {
      const slopeLen = Math.hypot(runN, dh);
      const pitch = Math.atan2(dh, runN);
      const rotation = [pitch, 0, 0];
      farCollector.push(barZGeo, stoneMat, [fcx, fcy, fcz], {
        rotation,
        scale: [treadWidth, 0.24, slopeLen],
      });
      // Stepped stone treads and overlapping risers (ends sit inside the twin stringers)
      for (let i = 0; i < steps; i++) {
        const t = (i + 0.5) / steps;
        const sn = f[2] + t * (f[3] - f[2]);
        const stepY = hStart + t * dh - treadThick * 0.5;
        collector.push(barXGeo, stoneMat, [fcx, stepY, -sn], {
          scale: [treadWidth, treadThick, treadRun + 0.03],
        });
      }
      // Twin sloped stringers, handrails, and vertical stanchions
      for (const rx of [f[0] + 0.08, f[1] - 0.08]) {
        collector.push(barZGeo, stoneMat, [rx, fcy, fcz], {
          rotation,
          scale: [0.12, 0.26, slopeLen],
        });
        collector.push(barZGeo, trimMat, [rx, fcy + 0.92, fcz], {
          rotation,
          scale: [0.09, 0.09, slopeLen],
          color: accent,
        });
        for (let i = 0; i < stanchionCount; i++) {
          const t = i / (stanchionCount - 1);
          const pn = f[2] + t * (f[3] - f[2]);
          const ySurf = hStart + t * dh;
          const stanchionSpan = spanBetween(ySurf - 0.16, ySurf + 0.76, 0.02, 0);
          collector.push(postGeo, stoneMat, [rx, stanchionSpan.centerY, -pn], {
            scale: [0.08, stanchionSpan.height, 0.08],
          });
        }
      }
    }
  }

  if (def.towerBounds) {
    const [tx0, tx1, tn0, tn1] = def.towerBounds;
    const inset = TROLLEY_INFILL_STATION_SPEC.towerCornerInset;
    const pillarTopY = floor + TROLLEY_INFILL_STATION_SPEC.towerPillarTopOffset;
    const capW = TROLLEY_INFILL_STATION_SPEC.towerPillarCapWidth;
    const capH = TROLLEY_INFILL_STATION_SPEC.towerPillarCapHeight;
    for (const tx of [tx0 + inset, tx1 - inset]) {
      for (const tz of [-(tn0 + inset), -(tn1 - inset)]) {
        pushPillar(
          tx,
          pierFloor,
          pillarTopY,
          tz,
          TROLLEY_INFILL_STATION_SPEC.towerPillarRadiusScale,
        );
        collector.pushBox(
          [tx, anchorOnTop(pillarTopY, capH, 0.01), tz],
          [capW, capH, capW],
          stoneMat,
        );
      }
    }
  }

  return {
    id: def.id ?? 'trolley-infill-station',
    instances: collector.instances,
    farInstances: farCollector.instances,
    instanceCount: collector.instances.length,
  };
}

function buildCafeTerrace(def, { geometries, materials }) {
  const x = Number.isFinite(def.x) ? def.x : 0;
  const north = Number.isFinite(def.north) ? def.north : 0;
  const floor = Number.isFinite(def.floor) ? def.floor : 0;
  const yaw = Number.isFinite(def.yaw) ? def.yaw : 0;
  const width =
    Number.isFinite(def.width) && def.width > 0 ? def.width : CAFE_TERRACE_SPEC.defaultWidth;
  const depth =
    Number.isFinite(def.depth) && def.depth > 0 ? def.depth : CAFE_TERRACE_SPEC.defaultDepth;
  const accent = parseHexColor(def.accent, DEFAULT_ACCENT);
  const secondary = parseHexColor(def.secondary, DEFAULT_SECONDARY);

  const pillarGeo = getSharedGeometry(geometries, 'pillar');
  const plinthGeo = getSharedGeometry(geometries, 'plinth');
  const beamGeo = getSharedGeometry(geometries, 'beam');
  const lanternGeo = getSharedGeometry(geometries, 'lantern');
  const tableGeo = getSharedGeometry(geometries, 'cafe-table');
  const postGeo = getSharedGeometry(geometries, 'post-prism');

  const stoneMat = getSharedMaterial(materials, 'stone');
  const trimMat = getSharedMaterial(materials, 'trim');
  const lanternMat = getSharedMaterial(materials, 'lantern-glow');

  const toWorld = (lx, lz) => localToWorldXZ(x, north, yaw, lx, lz);

  const hw = width * 0.5;
  const hd = depth * 0.5;
  const corners = [
    [-hw, -hd],
    [hw, -hd],
    [hw, hd],
    [-hw, hd],
  ];

  const collector = createInstanceCollector();
  const farCollector = createInstanceCollector();
  const pillarHeight = OVERLAY_GEOMETRY_SPECS.pillar.height * CAFE_TERRACE_SPEC.pillarScale[1];
  const pillarCenterY = anchorOnTop(floor, pillarHeight);
  const plinthHeight = OVERLAY_GEOMETRY_SPECS.plinth.height * CAFE_TERRACE_SPEC.plinthScale[1];
  const plinthCenterY = anchorOnTop(floor, plinthHeight);
  const farPillarW =
    OVERLAY_GEOMETRY_SPECS.pillar.radiusBottom * 2 * CAFE_TERRACE_SPEC.pillarScale[0];
  const farPillarD =
    OVERLAY_GEOMETRY_SPECS.pillar.radiusBottom * 2 * CAFE_TERRACE_SPEC.pillarScale[2];

  for (let i = 0; i < corners.length; i++) {
    const [cx, cz] = toWorld(corners[i][0], corners[i][1]);

    collector.push(pillarGeo, stoneMat, [cx, pillarCenterY, cz], {
      rotation: [0, yaw, 0],
      scale: CAFE_TERRACE_SPEC.pillarScale,
    });
    farCollector.push(postGeo, stoneMat, [cx, pillarCenterY, cz], {
      rotation: [0, yaw, 0],
      scale: [farPillarW, pillarHeight, farPillarD],
    });

    collector.push(plinthGeo, stoneMat, [cx, plinthCenterY, cz], {
      rotation: [0, yaw, 0],
      scale: CAFE_TERRACE_SPEC.plinthScale,
    });

    const next = corners[(i + 1) % corners.length];
    const [nx, nz] = toWorld(next[0], next[1]);
    const span = Math.hypot(nx - cx, nz - cz);
    const beamLen = i % 2 === 1 ? Math.max(0.2, span - 0.18) : span;
    const beamPos = [(cx + nx) * 0.5, floor + 3.02, (cz + nz) * 0.5];
    const beamRot = [0, -Math.atan2(nz - cz, nx - cx), 0];
    collector.push(beamGeo, trimMat, beamPos, {
      rotation: beamRot,
      scale: [beamLen, 1, 1],
      color: i % 2 === 0 ? accent : secondary,
    });
    farCollector.push(beamGeo, stoneMat, beamPos, {
      rotation: beamRot,
      scale: [beamLen, 1, 1],
    });
  }

  // Hanging terrace lanterns along the perimeter beams
  const lanternCoords = [
    [-hw * 0.5, -hd],
    [hw * 0.5, -hd],
    [hw, 0],
    [hw * 0.5, hd],
    [-hw * 0.5, hd],
    [-hw, 0],
  ];
  for (let i = 0; i < lanternCoords.length; i++) {
    const [lx, lz] = toWorld(lanternCoords[i][0], lanternCoords[i][1]);
    collector.push(lanternGeo, lanternMat, [lx, floor + 2.68, lz], {
      scale: [0.85, 1.1, 0.85],
      color: i % 2 === 0 ? accent : secondary,
    });
  }

  // Two bistro cafe tables inside the pergola
  const pedestalScaleY = 1.8;
  const pedestalHeight = 0.4 * pedestalScaleY;
  const pedestalTop = floor + pedestalHeight;
  const tableCenterY = anchorOnTop(pedestalTop, 0.08, 0.005);
  for (let i = 0; i < 2; i++) {
    const offset = (i === 0 ? -1 : 1) * width * CAFE_TERRACE_SPEC.tableOffsetRatio;
    const [tx, tz] = toWorld(offset, 0);
    collector.push(plinthGeo, stoneMat, [tx, anchorOnTop(floor, pedestalHeight), tz], {
      rotation: [0, yaw, 0],
      scale: [0.32, pedestalScaleY, 0.32],
    });

    collector.push(tableGeo, trimMat, [tx, tableCenterY, tz], {
      rotation: [0, yaw, 0],
      scale: [1, 1, 1],
      color: i === 0 ? accent : secondary,
    });
  }

  return {
    id: def.id ?? 'cafe-terrace',
    instances: collector.instances,
    farInstances: farCollector.instances,
    instanceCount: collector.instances.length,
  };
}

function buildCasaHearth(def, { geometries, materials }) {
  const x = Number.isFinite(def.x) ? def.x : 0;
  const north = Number.isFinite(def.north) ? def.north : 0;
  const floor = Number.isFinite(def.floor) ? def.floor : 0;
  const z = -north;
  const yaw = Number.isFinite(def.yaw) ? def.yaw : 0;
  const rotY = -yaw;
  const accent = parseHexColor(def.accent, DEFAULT_ACCENT);
  const secondary = parseHexColor(def.secondary, DEFAULT_SECONDARY);

  const pillarGeo = getSharedGeometry(geometries, 'pillar');
  const plinthGeo = getSharedGeometry(geometries, 'plinth');
  const beamGeo = getSharedGeometry(geometries, 'beam');
  const lanternGeo = getSharedGeometry(geometries, 'lantern');
  const boxGeo = getSharedGeometry(geometries, 'unit-box');
  const postGeo = getSharedGeometry(geometries, 'post-prism');

  const stoneMat = getSharedMaterial(materials, 'stone');
  const trimMat = getSharedMaterial(materials, 'trim');
  const lanternMat = getSharedMaterial(materials, 'lantern-glow');

  const toWorld = (lx, lz) => localToWorldXZ(x, north, rotY, lx, lz);

  const collector = createInstanceCollector(boxGeo);
  const farCollector = createInstanceCollector(boxGeo);

  // Central stone hearth plinth base
  const plinthTop = floor + CASA_HEARTH_SPEC.plinthHeight;
  const plinthPos = [x, anchorOnTop(floor, CASA_HEARTH_SPEC.plinthHeight), z];
  collector.push(plinthGeo, stoneMat, plinthPos, {
    rotation: [0, rotY, 0],
    scale: CASA_HEARTH_SPEC.plinthScale,
  });
  farCollector.push(plinthGeo, stoneMat, plinthPos, {
    rotation: [0, rotY, 0],
    scale: CASA_HEARTH_SPEC.plinthScale,
  });

  // Two slender stone framing jambs flanking the hearth opening
  const farJambW = OVERLAY_GEOMETRY_SPECS.pillar.radiusBottom * 2 * CASA_HEARTH_SPEC.jambScale[0];
  const farJambD = OVERLAY_GEOMETRY_SPECS.pillar.radiusBottom * 2 * CASA_HEARTH_SPEC.jambScale[2];
  for (const sx of CASA_HEARTH_SPEC.jambOffsetsX) {
    const [px, pz] = toWorld(sx, 0);
    const jambY = anchorOnTop(floor, CASA_HEARTH_SPEC.jambHeight);
    collector.push(pillarGeo, stoneMat, [px, jambY, pz], {
      rotation: [0, rotY, 0],
      scale: CASA_HEARTH_SPEC.jambScale,
    });
    farCollector.push(postGeo, stoneMat, [px, jambY, pz], {
      rotation: [0, rotY, 0],
      scale: [farJambW, CASA_HEARTH_SPEC.jambHeight, farJambD],
    });
  }

  // Two stone chimney flue piers connecting mantel (floor + 1.532) to upper crown beam (floor + 1.978)
  const beamHeight = 0.16 * 0.9;
  const mantelCenterY = floor + 1.46;
  const mantelTop = mantelCenterY + beamHeight * 0.5;
  const crownCenterY = floor + 2.05;
  const crownBottom = crownCenterY - beamHeight * 0.5;
  const flueSpan = spanBetween(mantelTop, crownBottom, 0.027, 0.027);
  for (const sx of [-0.3, 0.3]) {
    const [px, pz] = toWorld(sx, 0.05);
    collector.push(postGeo, stoneMat, [px, flueSpan.centerY, pz], {
      rotation: [0, rotY, 0],
      scale: [0.22, flueSpan.height, 0.18],
    });
  }

  // Painted mantel shelf & decorative upper crown beam
  for (const [my, mw, color] of [
    [mantelCenterY, 1.6, accent],
    [crownCenterY, 1.25, secondary],
  ]) {
    collector.push(beamGeo, trimMat, [x, my, z], {
      rotation: [0, rotY, 0],
      scale: [mw, 0.9, 1.85],
      color,
    });
  }
  farCollector.push(beamGeo, stoneMat, [x, mantelCenterY, z], {
    rotation: [0, rotY, 0],
    scale: [1.6, 0.9, 1.85],
  });

  // Grounded stone ember grate seating the ember brazier onto the plinth (bridges 0.480 -> 0.492)
  const [ex, ez] = toWorld(0, -0.06);
  const grateHeight = 0.08;
  const grateCenterY = anchorOnTop(plinthTop, grateHeight, 0.03);
  collector.pushBox([ex, grateCenterY, ez], [0.56, grateHeight, 0.34], stoneMat, {
    rotation: [0, rotY, 0],
  });

  // Warm hearth ember brazier seated on grate & twin mantel candle lanterns
  const grateTop = grateCenterY + grateHeight * 0.5;
  collector.push(lanternGeo, lanternMat, [ex, anchorOnTop(grateTop, 0.24 * 2 * 0.95, 0.038), ez], {
    scale: [1.15, 0.95, 1.15],
    color: accent,
  });

  for (const lx of [-0.55, 0.55]) {
    const [cx, cz] = toWorld(lx, -0.05);
    collector.push(lanternGeo, lanternMat, [cx, floor + 1.72, cz], {
      scale: [0.62, 0.9, 0.62],
      color: secondary,
    });
  }

  return {
    id: def.id ?? 'casa-hearth',
    instances: collector.instances,
    farInstances: farCollector.instances,
    instanceCount: collector.instances.length,
  };
}

export function createExpansionOverlayRegistry() {
  const builders = new Map([
    ['lantern-pavilion', buildLanternPavilion],
    ['plaza-kiosk', buildPlazaKiosk],
    ['cafe-terrace', buildCafeTerrace],
    ['casa-hearth', buildCasaHearth],
    ['trolley-infill-station', buildTrolleyInfillStation],
    ['station-stair', buildStationStair],
    ['terrace-bridge', buildTerraceBridge],
  ]);

  return {
    register(kind, builder) {
      if (typeof kind !== 'string' || !kind || typeof builder !== 'function') {
        throw new TypeError('Overlay registration requires a non-empty kind and builder function');
      }
      builders.set(kind, builder);
    },
    get(kind) {
      return builders.get(kind) ?? null;
    },
  };
}

export function buildExpansionOverlays(
  scene,
  overlayDefs = [],
  registry = createExpansionOverlayRegistry(),
  options = {},
) {
  const cellSize =
    Number.isFinite(options?.cellSize) && options.cellSize > 0
      ? options.cellSize
      : OVERLAY_SPATIAL_CELL_SIZE;
  const maxChunks =
    Number.isFinite(options?.maxChunks) && options.maxChunks > 0
      ? Math.trunc(options.maxChunks)
      : OVERLAY_MAX_CHUNKS;
  const minCellInstances =
    Number.isFinite(options?.minCellInstances) && options.minCellInstances > 0
      ? Math.trunc(options.minCellInstances)
      : OVERLAY_MIN_CELL_INSTANCES;
  const lodHysteresis =
    Number.isFinite(options?.lodHysteresis) && options.lodHysteresis >= 0
      ? options.lodHysteresis
      : OVERLAY_LOD_HYSTERESIS;
  const halfHysteresis = lodHysteresis * 0.5;

  const geometries = createResourcePool((factory) => factory());
  const materials = createResourcePool((optionsArg, key) => {
    const material = new THREE.MeshStandardMaterial(optionsArg);
    if (BATCHED_EMISSIVE_MATERIALS.has(key)) {
      applyBatchedEmissiveColorShader(material);
    }
    return applyAtmosphericFogShader(material);
  });
  const group = new THREE.Group();
  group.name = 'ExpansionOverlays';
  group.matrixAutoUpdate = false;

  const builtIds = new Set();
  const entries = [];
  const terraceBridges = [];
  const rawCells = new Map();
  const builtBuckets = new Map();
  const spatialCells = [];
  const directMeshes = [];
  let drawCalls = 0;
  let totalInstances = 0;
  let totalChunks = 0;
  let nearChunks = 0;
  let farChunks = 0;
  let culledChunks = 0;

  const LOD_MOVE_THRESHOLD_SQ = 4; // 2 m movement threshold avoids redundant per-frame cell checks
  let lastLodCamX = Number.NaN;
  let lastLodCamZ = Number.NaN;
  let lastLodDist = Number.NaN;
  let lastCullDist = Number.NaN;

  const tempColor = new THREE.Color();
  const tempBox = new THREE.Box3();
  const tempSphere = new THREE.Sphere();

  function addInstanceToRawCells(inst, tier) {
    if (!inst?.geometry || !inst?.material || !inst?.matrix) return false;
    const attrSig = geometryAttributeSignature(inst.geometry);
    if (!attrSig) return false;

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
      rawCell = {
        gx,
        gz,
        totalInstances: 0,
        nearInstances: 0,
        buckets: new Map(),
      };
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
        bounds: new THREE.Box3().makeEmpty(),
        revision: 0,
      };
      rawCell.buckets.set(subKey, rawBucket);
    }

    rawBucket.geometries.push(inst.geometry);
    rawBucket.matrices.push(inst.matrix.clone());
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
    if (tier === 'near') rawCell.nearInstances += 1;
    return true;
  }

  function computeSpatialCellKeys() {
    const MAX_MERGED_SPHERE_RADIUS = 120;
    const cellKeyMap = new Map();
    const cellBounds = new Map();
    const populatedKeys = [];
    const sparseKeys = [];

    for (const [key, rawCell] of rawCells) {
      const bounds = new THREE.Box3().makeEmpty();
      for (const rb of rawCell.buckets.values()) {
        if (!rb.bounds.isEmpty()) bounds.union(rb.bounds);
      }
      cellBounds.set(key, bounds);
      const effectiveInstances =
        rawCell.nearInstances > 0 ? rawCell.nearInstances : rawCell.totalInstances;
      if (effectiveInstances < minCellInstances) {
        sparseKeys.push(key);
      } else {
        populatedKeys.push(key);
      }
    }

    const coords = new Map();
    const mergedBoundsByPopulated = new Map();
    for (const key of populatedKeys) {
      const rawCell = rawCells.get(key);
      coords.set(key, { kx: rawCell.gx, kz: rawCell.gz, level: 0 });
      mergedBoundsByPopulated.set(key, cellBounds.get(key).clone());
    }

    // Merge sparse outlier cells into the best 8-connected adjacent populated cell
    // even when rawBucketCount <= maxChunks, keeping merged spheres compact (< 120 m).
    for (const sparseKey of sparseKeys) {
      const sparseCell = rawCells.get(sparseKey);
      const sparseBounds = cellBounds.get(sparseKey);
      const sCx = sparseBounds.isEmpty()
        ? (sparseCell.gx + 0.5) * cellSize
        : (sparseBounds.min.x + sparseBounds.max.x) * 0.5;
      const sCz = sparseBounds.isEmpty()
        ? (sparseCell.gz + 0.5) * cellSize
        : (sparseBounds.min.z + sparseBounds.max.z) * 0.5;

      let bestPopKey = null;
      let bestRadius = Number.POSITIVE_INFINITY;
      let bestDistSq = Number.POSITIVE_INFINITY;

      for (const popKey of populatedKeys) {
        const popCell = rawCells.get(popKey);
        if (Math.abs(popCell.gx - sparseCell.gx) > 1 || Math.abs(popCell.gz - sparseCell.gz) > 1) {
          continue;
        }
        const popBounds = mergedBoundsByPopulated.get(popKey);
        tempBox.copy(popBounds);
        if (!sparseBounds.isEmpty()) tempBox.union(sparseBounds);
        const radius = tempBox.isEmpty() ? 0 : tempBox.getBoundingSphere(tempSphere).radius;
        if (radius >= MAX_MERGED_SPHERE_RADIUS) continue;

        const pCx = popBounds.isEmpty()
          ? (popCell.gx + 0.5) * cellSize
          : (popBounds.min.x + popBounds.max.x) * 0.5;
        const pCz = popBounds.isEmpty()
          ? (popCell.gz + 0.5) * cellSize
          : (popBounds.min.z + popBounds.max.z) * 0.5;
        const distSq = (pCx - sCx) * (pCx - sCx) + (pCz - sCz) * (pCz - sCz);

        if (
          radius < bestRadius - 1e-3 ||
          (Math.abs(radius - bestRadius) <= 1e-3 && distSq < bestDistSq)
        ) {
          bestRadius = radius;
          bestDistSq = distSq;
          bestPopKey = popKey;
        }
      }

      if (bestPopKey) {
        const targetCell = rawCells.get(bestPopKey);
        coords.set(sparseKey, { kx: targetCell.gx, kz: targetCell.gz, level: 0 });
        if (!sparseBounds.isEmpty()) {
          mergedBoundsByPopulated.get(bestPopKey).union(sparseBounds);
        }
      } else {
        coords.set(sparseKey, { kx: sparseCell.gx, kz: sparseCell.gz, level: 0 });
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
    if (mergedCount > maxChunks) {
      for (const sparseKey of sparseKeys) {
        const c = coords.get(sparseKey);
        if (c.level === 0) {
          c.kx = Math.floor(c.kx / 2);
          c.kz = Math.floor(c.kz / 2);
          c.level = 1;
        }
      }
      mergedCount = countMergedBuckets();
    }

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
    const combinedBounds = new THREE.Box3().makeEmpty();
    for (let i = 0; i < sourceBuckets.length; i++) {
      const rb = sourceBuckets[i];
      totalCount += rb.matrices.length;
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

    return buildStaticBatchedMesh({
      count: totalCount,
      material,
      name: `Overlay_${spatialKey}_${tier}`,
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
        };
        cellMap.set(built.spatialKey, cell);
      }
      if (built.mesh.boundingBox && !built.mesh.boundingBox.isEmpty()) {
        cell.bounds.union(built.mesh.boundingBox);
      }
      if (built.tier === 'far') {
        cell.farMeshes.push(built.mesh);
      } else {
        cell.nearMeshes.push(built.mesh);
      }
    }

    spatialCells.length = 0;
    totalChunks = 0;
    nearChunks = 0;
    farChunks = 0;
    culledChunks = 0;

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
      } else if (lodState === 'far') {
        farChunks += cell.farMeshes.length;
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
      });
    }

    drawCalls = nearChunks + farChunks + directMeshes.length;
    lastLodCamX = Number.NaN;
    lastLodCamZ = Number.NaN;
    lastLodDist = Number.NaN;
    lastCullDist = Number.NaN;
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
      const mesh = buildChunkMesh(
        target.spatialKey,
        target.tier,
        target.material,
        target.rawBuckets,
      );
      if (mesh) {
        group.add(mesh);
        builtBuckets.set(fullKey, {
          spatialKey: target.spatialKey,
          tier: target.tier,
          material: target.material,
          attrSig: target.attrSig,
          mesh,
          signature,
        });
      } else {
        builtBuckets.delete(fullKey);
      }
    }

    syncSpatialCells();
  }

  function updateLod(cameraPosition, graphicsSettings, { force = false } = {}) {
    if (!cameraPosition || spatialCells.length === 0) return false;
    const camX = cameraPosition.x;
    const camZ = cameraPosition.z;
    if (!Number.isFinite(camX) || !Number.isFinite(camZ)) return false;

    const lodPreset = resolveOverlayLodPreset(graphicsSettings);
    const cullDist = Number.isFinite(lodPreset.overlayCullDistance)
      ? lodPreset.overlayCullDistance
      : GRAPHICS_PRESETS.high.overlayCullDistance;
    const rawLodDist = Number.isFinite(lodPreset.overlayLodDistance)
      ? lodPreset.overlayLodDistance
      : GRAPHICS_PRESETS.high.overlayLodDistance;
    const lodDist = Math.min(rawLodDist, cullDist);

    if (!force && lodDist === lastLodDist && cullDist === lastCullDist) {
      const moveDx = camX - lastLodCamX;
      const moveDz = camZ - lastLodCamZ;
      if (moveDx * moveDx + moveDz * moveDz < LOD_MOVE_THRESHOLD_SQ) {
        return false;
      }
    }
    lastLodCamX = camX;
    lastLodCamZ = camZ;
    lastLodDist = lodDist;
    lastCullDist = cullDist;

    let nextNear = 0;
    let nextFar = 0;
    let nextCulled = 0;

    for (let i = 0; i < spatialCells.length; i++) {
      const cell = spatialCells[i];
      const dx = cell.cx - camX;
      const dz = cell.cz - camZ;
      const distSq = dx * dx + dz * dz;
      const r = cell.radiusXZ;
      const toCull = cullDist + halfHysteresis + r;
      const fromCull = cullDist - halfHysteresis + r;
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
      } else if (nextState === 'far') {
        nextFar += cell.farMeshes.length;
      } else {
        nextCulled += cell.nearMeshes.length + cell.farMeshes.length;
      }
    }

    nearChunks = nextNear;
    farChunks = nextFar;
    culledChunks = nextCulled;
    drawCalls = nextNear + nextFar + directMeshes.length;
    return true;
  }

  function mount(defs) {
    if (!Array.isArray(defs) || defs.length === 0) return entries.length;
    let addedAnyInstance = false;
    for (const def of defs) {
      if (def?.kind === 'terrace-bridge' && !terraceBridges.includes(def)) {
        terraceBridges.push(def);
      }
    }
    for (const def of defs) {
      if (!def || typeof def !== 'object') continue;
      const id = def.id ?? `${def.kind ?? 'overlay'}-${entries.length}`;
      if (builtIds.has(id)) continue;
      const builder = registry.get(def.kind);
      if (!builder) continue;
      const built = builder(def, { geometries, materials, terraceBridges });
      if (!built) continue;
      const hasInstances = Array.isArray(built.instances);
      const hasFarInstances = Array.isArray(built.farInstances);
      const hasMeshes = Array.isArray(built.meshes);
      if (!hasInstances && !hasFarInstances && !hasMeshes) continue;

      builtIds.add(id);
      let addedInstances = 0;

      if (hasInstances) {
        for (const inst of built.instances) {
          if (addInstanceToRawCells(inst, 'near')) {
            addedInstances += 1;
            addedAnyInstance = true;
          }
        }
      }

      if (hasFarInstances) {
        for (const inst of built.farInstances) {
          if (addInstanceToRawCells(inst, 'far')) {
            addedInstances += 1;
            addedAnyInstance = true;
          }
        }
      }

      if (hasMeshes) {
        for (const mesh of built.meshes) {
          group.add(mesh);
          directMeshes.push(mesh);
        }
        addedInstances += built.instanceCount ?? 0;
      }

      totalInstances += addedInstances;
      entries.push({ id, kind: def.kind });
    }

    if (addedAnyInstance) {
      rebuildDirtyChunks();
    } else {
      drawCalls = nearChunks + farChunks + directMeshes.length;
    }
    return entries.length;
  }

  mount(overlayDefs);
  scene.add(group);

  return {
    group,
    mount,
    updateLod,
    getStats() {
      return {
        overlays: entries.length,
        drawCalls,
        totalInstances,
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
      terraceBridges.length = 0;
      drawCalls = 0;
      totalInstances = 0;
      totalChunks = 0;
      nearChunks = 0;
      farChunks = 0;
      culledChunks = 0;
      lastLodCamX = Number.NaN;
      lastLodCamZ = Number.NaN;
      lastLodDist = Number.NaN;
      lastCullDist = Number.NaN;
    },
  };
}

function buildRuntimeBenchGeometry() {
  const partCount = RUNTIME_BENCH_PARTS.length;
  const vertsPerBox = 24;
  const indicesPerBox = 36;
  const positions = new Float32Array(partCount * vertsPerBox * 3);
  const normals = new Float32Array(partCount * vertsPerBox * 3);
  const uvs = new Float32Array(partCount * vertsPerBox * 2);
  const colors = new Float32Array(partCount * vertsPerBox * 3);
  const indices = new Uint16Array(partCount * indicesPerBox);
  const color = new THREE.Color();

  for (let p = 0; p < partCount; p++) {
    const [cx, cy, cz, sx, sy, sz, hex] = RUNTIME_BENCH_PARTS[p];
    const box = new THREE.BoxGeometry(sx, sy, sz);
    const posAttr = box.attributes.position;
    const normAttr = box.attributes.normal;
    const uvAttr = box.attributes.uv;
    const idxAttr = box.index;
    const vOff = p * vertsPerBox;
    color.setHex(hex);
    for (let v = 0; v < vertsPerBox; v++) {
      const dst = (vOff + v) * 3;
      positions[dst] = posAttr.getX(v) + cx;
      positions[dst + 1] = posAttr.getY(v) + cy;
      positions[dst + 2] = posAttr.getZ(v) + cz;
      normals[dst] = normAttr.getX(v);
      normals[dst + 1] = normAttr.getY(v);
      normals[dst + 2] = normAttr.getZ(v);
      const uvDst = (vOff + v) * 2;
      uvs[uvDst] = uvAttr.getX(v);
      uvs[uvDst + 1] = uvAttr.getY(v);
      colors[dst] = color.r;
      colors[dst + 1] = color.g;
      colors[dst + 2] = color.b;
    }
    const iOff = p * indicesPerBox;
    for (let i = 0; i < indicesPerBox; i++) {
      indices[iOff + i] = idxAttr.getX(i) + vOff;
    }
    box.dispose();
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.setIndex(new THREE.BufferAttribute(indices, 1));
  geo.computeBoundingSphere();
  return geo;
}

export function createRuntimeBenches(scene, defs = districtBenches) {
  const runtimeDefs = (defs ?? []).filter((b) => b?.runtime);
  if (runtimeDefs.length === 0) return null;
  const { wood: woodPbr } = getCharacterPbrTextures();
  const geo = buildRuntimeBenchGeometry();
  const mat = applyAtmosphericFogShader(
    new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.62,
      metalness: 0.14,
      roughnessMap: woodPbr.roughnessMap,
      bumpMap: woodPbr.bumpMap,
      bumpScale: 0.022,
    }),
  );
  const mesh = new THREE.InstancedMesh(geo, mat, runtimeDefs.length);
  mesh.name = 'runtime-hillside-benches';
  mesh.frustumCulled = true;
  const dummy = new THREE.Object3D();
  for (let i = 0; i < runtimeDefs.length; i++) {
    const b = runtimeDefs[i];
    dummy.position.set(b.x, b.floor, -b.north);
    dummy.rotation.set(0, -(b.yaw ?? 0), 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    mesh.setMatrixAt(i, dummy.matrix);
  }
  mesh.instanceMatrix.needsUpdate = true;
  mesh.computeBoundingSphere();
  mesh.matrixAutoUpdate = false;
  mesh.updateMatrix();
  scene.add(mesh);
  return {
    mesh,
    count: runtimeDefs.length,
    dispose() {
      scene.remove(mesh);
      geo.dispose();
      mat.dispose();
    },
  };
}
