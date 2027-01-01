import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { transit } from '../shared/navigation.js';
import {
  CABLE_CABIN_OFFSET_Y,
  CABLE_CYCLE,
  getTransitVehicle,
  getTrolleySpecs,
  parseColorHex,
  STATION_DWELL,
  TROLLEY_DECK_OFFSET_Y,
  TROLLEY_SPEED,
} from '../shared/transit.js';
import { applyAtmosphericFogShader } from './atmospheric-fog-shader.js';
import { getCharacterPbrTextures } from './character-pbr-textures.js';
import { applyFresnelRimShader, FRESNEL_RIM_PRESETS } from './fresnel-rim.js';
import {
  localizeCableCar,
  localizeStation,
  localizeTerminal,
  localizeTrolley,
  t,
} from './i18n-core.js';

export const CABLE_CAR_ACCENT_PALETTE = Object.freeze({
  aqua: 0x45fff4,
  cyan: 0x45fff4,
  fuchsia: 0xff36c8,
  magenta: 0xff36c8,
  gold: 0xffc845,
  marigold: 0xffa62b,
  amber: 0xffb347,
  violet: 0xa678ff,
  emerald: 0x45ff9e,
  coral: 0xff6b6b,
});

export function resolveCableCarAccentColor(color, fallback = CABLE_CAR_ACCENT_PALETTE.fuchsia) {
  if (typeof color === 'string') {
    const key = color.trim().toLowerCase();
    if (Object.hasOwn(CABLE_CAR_ACCENT_PALETTE, key)) return CABLE_CAR_ACCENT_PALETTE[key];
  }
  return parseColorHex(color, fallback);
}

const TROLLEY_DOCK_DISTANCE = 7.0;
export const CABLE_DOCK_THRESHOLD = 0.05;
// Smoothstep inverse of 0.05: 3u^2 - 2u^3 = 0.05 => u ≈ 0.13245, raw = 0.08 + u * 0.84 ≈ 0.19126
const CABLE_DOCK_RAW = 0.08 + 0.13245 * 0.84;

export function isTrolleyDocked(tr, station) {
  if (!tr || !station) return false;
  if (tr.stoppedAt?.id === station.id) return true;
  if (tr.pos && station.track) {
    const dist = Math.hypot(tr.pos.x - station.track[0], -tr.pos.z - station.track[1]);
    if (dist <= TROLLEY_DOCK_DISTANCE) return true;
  }
  return false;
}

export function isCableCarDocked(cc, endKey) {
  if (!cc) return false;
  return endKey === 'start' ? cc.u <= CABLE_DOCK_THRESHOLD : cc.u >= 1 - CABLE_DOCK_THRESHOLD;
}

export function computeTrolleyEta(trolleys, station, stations, routeLength) {
  let bestEta = Infinity;
  for (const tr of trolleys) {
    if (isTrolleyDocked(tr, station)) return 0;
    const deltaT = (((station.t - tr.t) % 1) + 1) % 1;
    let eta = (tr.dwell ?? 0) + (deltaT * routeLength) / TROLLEY_SPEED;
    for (const other of stations) {
      if (other.id === station.id || other.id === tr.stoppedAt?.id) continue;
      const dOther = (((other.t - tr.t) % 1) + 1) % 1;
      if (dOther > 1e-4 && dOther < deltaT - 1e-4) {
        eta += STATION_DWELL;
      }
    }
    if (eta < bestEta) bestEta = eta;
  }
  return Number.isFinite(bestEta) ? Math.max(0, bestEta) : null;
}

export function computeCableCarEta(lineCars, endKey) {
  let bestEta = Infinity;
  const targetCycle = endKey === 'start' ? 2 - CABLE_DOCK_RAW : 1 - CABLE_DOCK_RAW;
  for (const cc of lineCars) {
    if (isCableCarDocked(cc, endKey)) return 0;
    const cycle = (((cc.cycle ?? 0) % 2) + 2) % 2;
    const deltaCycle = (((targetCycle - cycle) % 2) + 2) % 2;
    const eta = deltaCycle * CABLE_CYCLE;
    if (eta < bestEta) bestEta = eta;
  }
  return Number.isFinite(bestEta) ? Math.max(0, bestEta) : null;
}

function makeMat(hex, emissive = 0, emIntensity = 0, roughness = 0.55, options = {}) {
  const { metalness = 0, map, roughnessMap, bumpMap, bumpScale } = options;
  return applyFresnelRimShader(
    applyAtmosphericFogShader(
      new THREE.MeshStandardMaterial({
        color: hex,
        roughness,
        metalness,
        ...(emissive ? { emissive, emissiveIntensity: emIntensity } : {}),
        ...(map ? { map } : {}),
        ...(roughnessMap ? { roughnessMap } : {}),
        ...(bumpMap ? { bumpMap } : {}),
        ...(bumpScale !== undefined ? { bumpScale } : {}),
      }),
    ),
    FRESNEL_RIM_PRESETS.architecture,
  );
}

function mergeBucket(geometries) {
  try {
    const merged = mergeGeometries(geometries, false);
    if (!merged) {
      throw new Error('Failed to merge transit vehicle geometries');
    }
    return merged;
  } finally {
    for (const geom of geometries) {
      geom.dispose();
    }
  }
}

function buildTemplateGeometriesFromParts(parts, bucketKeys) {
  const buckets = Object.fromEntries(bucketKeys.map((key) => [key, []]));
  for (const part of parts) {
    let g;
    if (part.kind === 'box') {
      g = new THREE.BoxGeometry(part.w, part.h, part.d);
      if (part.rotateX) g.rotateX(part.rotateX);
    } else if (part.kind === 'cylinder') {
      g = new THREE.CylinderGeometry(
        part.radiusTop,
        part.radiusBottom,
        part.height,
        part.radialSegments,
      );
      if (part.rotateZ) g.rotateZ(part.rotateZ);
    } else if (part.kind === 'sphere') {
      g = new THREE.SphereGeometry(part.radius, part.widthSegments, part.heightSegments);
    }
    g.translate(part.x, part.y, part.z);
    buckets[part.bucket].push(g);
  }
  return Object.fromEntries(bucketKeys.map((key) => [key, mergeBucket(buckets[key])]));
}

export function getTrolleyTemplateParts() {
  const parts = [];
  const addBox = (name, w, h, d, x, y, z, bucket, rotateX = 0) => {
    parts.push({ name, kind: 'box', w, h, d, x, y, z, bucket, rotateX });
  };
  const addCylinder = (
    name,
    radiusTop,
    radiusBottom,
    height,
    radialSegments,
    x,
    y,
    z,
    bucket,
    rotateZ = 0,
  ) => {
    parts.push({
      name,
      kind: 'cylinder',
      radiusTop,
      radiusBottom,
      height,
      radialSegments,
      x,
      y,
      z,
      bucket,
      rotateZ,
    });
  };
  const addSphere = (name, radius, widthSegments, heightSegments, x, y, z, bucket) => {
    parts.push({
      name,
      kind: 'sphere',
      radius,
      widthSegments,
      heightSegments,
      x,
      y,
      z,
      bucket,
    });
  };

  // Anchor coordinates (all derived from rail Y = 0 and deck top Y = TROLLEY_DECK_OFFSET_Y = 0.810)
  const wheelRadius = 0.32;
  const wheelWidth = 0.16;
  const wheelX = 0.88;
  const wheelInnerX = wheelX - wheelWidth / 2; // 0.80
  const deckTopY = TROLLEY_DECK_OFFSET_Y; // 0.810
  const deckHeight = 0.16;
  const deckBottomY = deckTopY - deckHeight; // 0.650 (clears wheel top 0.640)
  const chassisBottomY = 0.225;
  const chassisHeight = deckBottomY - chassisBottomY; // 0.425
  const chassisCenterY = (chassisBottomY + deckBottomY) / 2; // 0.4375

  // Undercarriage chassis with bogie cutouts around wz = ±2.4 (z ∈ [±2.04, ±2.76])
  addBox('chassis-rear', 2.25, chassisHeight, 1.04, 0, chassisCenterY, -3.28, 'iron');
  addBox('chassis-mid', 2.25, chassisHeight, 4.08, 0, chassisCenterY, 0, 'iron');
  addBox('chassis-front', 2.25, chassisHeight, 1.04, 0, chassisCenterY, 3.28, 'iron');
  for (const wz of [-2.4, 2.4]) {
    // Narrow central bogie beam & axle connecting both wheels without embedding them
    addBox(
      `bogie-beam-${wz < 0 ? 'rear' : 'front'}`,
      1.44,
      chassisHeight,
      0.72,
      0,
      chassisCenterY,
      wz,
      'iron',
    );
    addBox(
      `axle-${wz < 0 ? 'rear' : 'front'}`,
      wheelInnerX * 2,
      0.08,
      0.08,
      0,
      wheelRadius,
      wz,
      'iron',
    );
    for (const wx of [-wheelX, wheelX]) {
      addCylinder(
        `wheel-${wz < 0 ? 'rear' : 'front'}-${wx < 0 ? 'left' : 'right'}`,
        wheelRadius,
        wheelRadius,
        wheelWidth,
        12,
        wx,
        wheelRadius,
        wz,
        'trim',
        Math.PI / 2,
      );
    }
  }

  // Open observation floor deck (top flush with TROLLEY_DECK_OFFSET_Y = 0.810)
  addBox('wood-deck', 2.42, deckHeight, 8.2, 0, deckBottomY + deckHeight / 2, 0, 'wood');
  addBox('deck-stripe', 2.48, 0.1, 8.3, 0, deckBottomY + 0.06, 0, 'stripe');

  // Enclosed passenger cabin in middle (z ∈ [-2.3, +2.3])
  const cabinLowerY = 1.32;
  const cabinLowerHeight = 1.05;
  const cabinLowerTopY = cabinLowerY + cabinLowerHeight / 2; // 1.845
  const roofCenterY = 3.35;
  const roofHeight = 0.24;
  const roofBottomY = roofCenterY - roofHeight / 2; // 3.230
  const pillarHeight = roofBottomY - cabinLowerTopY; // 1.385
  const pillarCenterY = (cabinLowerTopY + roofBottomY) / 2; // 2.5375

  addBox('cabin-lower', 2.38, cabinLowerHeight, 4.6, 0, cabinLowerY, 0, 'body');
  addBox('cabin-belt-trim', 2.44, 0.14, 4.7, 0, 1.88, 0, 'trim');

  // Glowing cabin windows along both sides, side window header beams, & full-height side pillars
  const pillarZs = [-1.94, -0.94, 0.06, 1.06, 1.94];
  const sideHeaderBottomY = 2.86;
  const sideHeaderTopY = 3.24;
  const sideHeaderHeight = sideHeaderTopY - sideHeaderBottomY; // 0.380 (closes gap to roof at 3.230)
  for (const sx of [-1.18, 1.18]) {
    const sideLabel = sx < 0 ? 'left' : 'right';
    addBox(
      `side-header-${sideLabel}`,
      0.1,
      sideHeaderHeight,
      4.44,
      sx,
      (sideHeaderBottomY + sideHeaderTopY) / 2,
      0,
      'body',
    );
    for (const wz of [-1.5, -0.5, 0.5, 1.5]) {
      addBox(`side-window-${sideLabel}-${wz}`, 0.08, 0.96, 0.74, sx, 2.38, wz, 'winGlow');
    }
    for (const pz of pillarZs) {
      addBox(
        `side-pillar-${sideLabel}-${pz}`,
        0.11,
        pillarHeight,
        0.1,
        sx,
        pillarCenterY,
        pz,
        'body',
      );
    }
  }
  for (const ez of [-2.3, 2.3]) {
    const endLabel = ez < 0 ? 'rear' : 'front';
    addBox(`end-window-${endLabel}`, 1.9, 1.0, 0.12, 0, 2.38, ez, 'winGlow');
    addBox(`end-header-${endLabel}`, 2.38, 0.45, 0.16, 0, 3.05, ez, 'body');
  }

  // Upper clerestory arched roof + glowing fairy-light eaves
  const clerestoryCenterY = 3.62;
  const clerestoryHeight = 0.34;
  const clerestoryTopY = clerestoryCenterY + clerestoryHeight / 2; // 3.790

  addBox('main-roof', 2.58, roofHeight, 8.2, 0, roofCenterY, 0, 'roof');
  addBox('clerestory-roof', 1.85, clerestoryHeight, 6.4, 0, clerestoryCenterY, 0, 'body');
  addBox('clerestory-windows', 1.92, 0.1, 6.5, 0, 3.5, 0, 'winGlow');
  for (const sx of [-1.31, 1.31]) {
    addBox(`roof-eave-${sx < 0 ? 'left' : 'right'}`, 0.09, 0.11, 8.25, sx, 3.32, 0, 'stripe');
  }

  // Open Front & Rear Observation Balconies (z = ±3.2..±4.05, iron railings & corner posts)
  for (const sz of [-1, 1]) {
    const endLabel = sz < 0 ? 'rear' : 'front';
    const endZ = sz * 4.02;
    addBox(`balcony-end-rail-trim-${endLabel}`, 2.38, 0.1, 0.1, 0, 1.65, endZ, 'trim');
    addBox(`balcony-end-rail-iron-${endLabel}`, 2.38, 0.62, 0.08, 0, 1.15, endZ, 'iron');
    for (const sx of [-1.12, 1.12]) {
      const sideLabel = sx < 0 ? 'left' : 'right';
      addBox(`balcony-post-${endLabel}-${sideLabel}`, 0.09, 2.55, 0.09, sx, 2.02, endZ, 'iron');
      addBox(
        `balcony-side-rail-iron-${endLabel}-${sideLabel}`,
        0.09,
        0.85,
        1.65,
        sx,
        1.22,
        sz * 3.18,
        'iron',
      );
      addBox(
        `balcony-side-rail-trim-${endLabel}-${sideLabel}`,
        0.11,
        0.1,
        1.72,
        sx,
        1.66,
        sz * 3.18,
        'trim',
      );
    }
    // Glowing brass headlamp & destination sign
    addSphere(`headlamp-${endLabel}`, 0.24, 10, 8, 0, 1.45, sz * 4.16, 'lampGlow');
    addBox(`dest-sign-${endLabel}`, 1.4, 0.26, 0.12, 0, 3.45, sz * 4.1, 'lampGlow');
  }

  // Articulated scissor pantograph connecting base insulator (y = 3.790) to collector shoe (y = 4.650)
  const pantoBaseHeight = 0.08;
  const pantoBasePivotY = clerestoryTopY + 0.06; // 3.850
  const pantoKnuckleY = 4.25;
  const pantoKnuckleZ = 0.38;
  const pantoTopPivotY = 4.62;
  const lowerDy = pantoKnuckleY - pantoBasePivotY; // 0.400
  const lowerLen = Math.hypot(lowerDy, pantoKnuckleZ) + 0.04;
  const lowerAngle = Math.atan2(pantoKnuckleZ, lowerDy);
  const upperDy = pantoTopPivotY - pantoKnuckleY; // 0.370
  const upperLen = Math.hypot(upperDy, pantoKnuckleZ) + 0.04;
  const upperAngle = Math.atan2(pantoKnuckleZ, upperDy);

  addBox(
    'pantograph-base',
    0.56,
    pantoBaseHeight,
    0.44,
    0,
    clerestoryTopY + pantoBaseHeight / 2,
    0,
    'iron',
  );
  addBox(
    'pantograph-lower-rear',
    0.06,
    lowerLen,
    0.06,
    0,
    (pantoBasePivotY + pantoKnuckleY) / 2,
    -pantoKnuckleZ / 2,
    'iron',
    -lowerAngle,
  );
  addBox(
    'pantograph-lower-front',
    0.06,
    lowerLen,
    0.06,
    0,
    (pantoBasePivotY + pantoKnuckleY) / 2,
    pantoKnuckleZ / 2,
    'iron',
    lowerAngle,
  );
  addBox(
    'pantograph-upper-rear',
    0.06,
    upperLen,
    0.06,
    0,
    (pantoKnuckleY + pantoTopPivotY) / 2,
    -pantoKnuckleZ / 2,
    'iron',
    upperAngle,
  );
  addBox(
    'pantograph-upper-front',
    0.06,
    upperLen,
    0.06,
    0,
    (pantoKnuckleY + pantoTopPivotY) / 2,
    pantoKnuckleZ / 2,
    'iron',
    -upperAngle,
  );
  addBox('pantograph-shoe', 1.4, 0.08, 0.14, 0, 4.65, 0, 'trim');

  // Roof bell seated on clerestoryTopY (3.790) inside a mounting yoke at z = 2.6
  const bellHeight = 0.24;
  const bellZ = 2.6;
  const yokePostHeight = 0.3;
  addCylinder(
    'roof-bell',
    0.12,
    0.2,
    bellHeight,
    8,
    0,
    clerestoryTopY + bellHeight / 2,
    bellZ,
    'trim',
  );
  for (const dx of [-0.23, 0.23]) {
    addBox(
      `bell-yoke-${dx < 0 ? 'left' : 'right'}`,
      0.05,
      yokePostHeight,
      0.06,
      dx,
      clerestoryTopY + yokePostHeight / 2,
      bellZ,
      'iron',
    );
  }
  addBox('bell-yoke-top', 0.51, 0.05, 0.06, 0, clerestoryTopY + bellHeight + 0.025, bellZ, 'iron');

  // Skeleton Conductor on front deck anchored to deckTopY (0.810)
  const condX = -0.55;
  const condZ = 3.25;
  const bootHeight = 0.1;
  const bootTopY = deckTopY + bootHeight; // 0.910
  const torsoBottomY = 1.19;
  const legHeight = torsoBottomY - bootTopY; // 0.280
  const torsoHeight = 0.72;
  const torsoTopY = torsoBottomY + torsoHeight; // 1.910
  const headRadius = 0.19;
  const headCenterY = 2.15;
  const neckTopY = headCenterY - headRadius + 0.03; // 1.990 (embeds cleanly into sphere base)
  const neckHeight = neckTopY - torsoTopY; // 0.080

  for (const dx of [-0.09, 0.09]) {
    const legLabel = dx < 0 ? 'left' : 'right';
    addBox(
      `conductor-boot-${legLabel}`,
      0.11,
      bootHeight,
      0.2,
      condX + dx,
      deckTopY + bootHeight / 2,
      condZ + 0.02,
      'iron',
    );
    addBox(
      `conductor-leg-${legLabel}`,
      0.1,
      legHeight,
      0.12,
      condX + dx,
      bootTopY + legHeight / 2,
      condZ,
      'iron',
    );
  }
  addBox(
    'conductor-torso',
    0.36,
    torsoHeight,
    0.24,
    condX,
    torsoBottomY + torsoHeight / 2,
    condZ,
    'iron',
  );
  for (const dx of [-0.22, 0.22]) {
    addBox(
      `conductor-arm-${dx < 0 ? 'left' : 'right'}`,
      0.09,
      0.52,
      0.1,
      condX + dx,
      1.6,
      condZ,
      'iron',
    );
  }
  addBox('conductor-neck', 0.1, neckHeight, 0.1, condX, torsoTopY + neckHeight / 2, condZ, 'ivory');
  addSphere('conductor-head', headRadius, 8, 7, condX, headCenterY, condZ, 'ivory');
  addCylinder('conductor-hat', 0.2, 0.23, 0.14, 8, condX, 2.36, condZ, 'trim');

  return parts;
}

export function buildTrolleyTemplateGeometries() {
  return buildTemplateGeometriesFromParts(getTrolleyTemplateParts(), [
    'body',
    'trim',
    'stripe',
    'iron',
    'roof',
    'winGlow',
    'lampGlow',
    'ivory',
    'wood',
  ]);
}

function makeInstancedMesh(geometry, material, count) {
  const mesh = new THREE.InstancedMesh(geometry, material, count);
  mesh.frustumCulled = false;
  return mesh;
}

export function getGondolaTemplateParts() {
  const parts = [];
  const addBox = (name, w, h, d, x, y, z, bucket, carriage = false) => {
    parts.push({ name, kind: 'box', w, h, d, x, y, z, bucket, carriage });
  };
  const addCylinder = (
    name,
    radiusTop,
    radiusBottom,
    height,
    radialSegments,
    x,
    y,
    z,
    bucket,
    rotateZ = 0,
    carriage = false,
  ) => {
    parts.push({
      name,
      kind: 'cylinder',
      radiusTop,
      radiusBottom,
      height,
      radialSegments,
      x,
      y,
      z,
      bucket,
      rotateZ,
      carriage,
    });
  };
  const addSphere = (name, radius, widthSegments, heightSegments, x, y, z, bucket) => {
    parts.push({
      name,
      kind: 'sphere',
      radius,
      widthSegments,
      heightSegments,
      x,
      y,
      z,
      bucket,
    });
  };

  const roofCenterY = -1.72;
  const roofHeight = 0.24;
  const roofBottomY = roofCenterY - roofHeight / 2; // -1.840
  const floorHeight = 0.18;
  const floorTopY = CABLE_CABIN_OFFSET_Y; // -4.070
  const floorCenterY = floorTopY - floorHeight / 2; // -4.160
  const lanternRadius = 0.2;
  const lanternCenterY = -2.1;
  const rodTopY = roofBottomY + 0.02; // -1.820 (embeds cleanly into cabin roof)
  const rodBottomY = lanternCenterY + 0.1; // -2.000 (embeds cleanly into lantern sphere)
  const rodHeight = rodTopY - rodBottomY; // 0.180

  // Overhead cable clamp & cylindrical cable sheaves at z = ±0.38, y = 0.05 (pitched along 3D cable slope), & plumb suspension hanger arm
  addBox('cable-clamp', 0.45, 0.32, 1.15, 0, 0.05, 0, 'gold', true);
  for (const sz of [-0.38, 0.38]) {
    addCylinder(
      `cable-sheave-${sz < 0 ? 'rear' : 'front'}`,
      0.22,
      0.22,
      0.14,
      12,
      0,
      0.05,
      sz,
      'iron',
      Math.PI / 2,
      true,
    );
  }
  addBox('hanger-arm', 0.14, 1.65, 0.14, 0, -0.82, 0, 'iron');
  // Ornate cabin roof with glowing fairy lights
  addBox('cabin-roof', 2.55, roofHeight, 2.75, 0, roofCenterY, 0, 'cabin');
  addBox('roof-accent', 2.65, 0.11, 2.85, 0, -1.7, 0, 'accent');
  // Open panoramic window corner posts
  for (const sx of [-1.15, 1.15]) {
    for (const sz of [-1.25, 1.25]) {
      addBox(
        `corner-post-${sx < 0 ? 'left' : 'right'}-${sz < 0 ? 'rear' : 'front'}`,
        0.12,
        2.35,
        0.12,
        sx,
        -2.95,
        sz,
        'iron',
      );
    }
  }
  // Waist-high cabin walls & floor (floor top at y = CABLE_CABIN_OFFSET_Y = -4.070)
  addBox('wall-rear', 2.42, 0.92, 0.12, 0, -3.65, -1.26, 'cabin');
  addBox('wall-front', 2.42, 0.92, 0.12, 0, -3.65, 1.26, 'cabin');
  addBox('wall-left', 0.12, 0.92, 2.4, -1.18, -3.65, 0, 'cabin');
  addBox('wall-right', 0.12, 0.92, 2.4, 1.18, -3.65, 0, 'cabin');
  addBox('cabin-floor', 2.48, floorHeight, 2.66, 0, floorCenterY, 0, 'gold');
  // Warm interior hanging lantern & suspension rod bridging roofBottomY (-1.840) to lanternTopY (-1.900)
  addBox('lantern-rod', 0.05, rodHeight, 0.05, 0, (rodTopY + rodBottomY) / 2, 0, 'iron');
  addSphere('interior-lantern', lanternRadius, 8, 6, 0, lanternCenterY, 0, 'glow');

  return parts;
}

export function buildGondolaTemplateGeometries() {
  const parts = getGondolaTemplateParts();
  const cabinParts = parts.filter((p) => !p.carriage);
  const carriageParts = parts.filter((p) => p.carriage);
  const cabinGeos = buildTemplateGeometriesFromParts(cabinParts, [
    'iron',
    'gold',
    'accent',
    'cabin',
    'glow',
  ]);
  const carriageGeos = buildTemplateGeometriesFromParts(carriageParts, ['iron', 'gold']);
  return {
    ...cabinGeos,
    carriageIron: carriageGeos.iron,
    carriageGold: carriageGeos.gold,
  };
}

export const CABLE_TRACK_Y_OFFSET = 0.03;
const CABLE_TRACK_SEGMENTS = 200;
const CABLE_TRACK_RADIUS = 0.055;
const CABLE_TRACK_RADIAL_SEGMENTS = 6;

class RouteSamplerCurve extends THREE.Curve {
  constructor(sampler, yOffset = CABLE_TRACK_Y_OFFSET) {
    super();
    this.sampler = sampler;
    this.yOffset = yOffset;
    this._pt = [0, 0, 0];
  }

  getPoint(t, optionalTarget = new THREE.Vector3()) {
    const u = THREE.MathUtils.clamp(t, 0, 1);
    this.sampler.getPointAtInto(u, this._pt);
    return optionalTarget.set(this._pt[0], this._pt[2] + this.yOffset, -this._pt[1]);
  }

  getPointAt(u, optionalTarget = new THREE.Vector3()) {
    return this.getPoint(u, optionalTarget);
  }
}

function buildCableLineTrackGeometry(cars) {
  const tubeGeos = [];
  for (const { meta } of cars) {
    const curve = new RouteSamplerCurve(meta.sampler, CABLE_TRACK_Y_OFFSET);
    tubeGeos.push(
      new THREE.TubeGeometry(
        curve,
        CABLE_TRACK_SEGMENTS,
        CABLE_TRACK_RADIUS,
        CABLE_TRACK_RADIAL_SEGMENTS,
        false,
      ),
    );
  }
  return mergeBucket(tubeGeos);
}

export function buildSlopedRampBox(x0, north0, y0, x1, north1, y1, width, thickness) {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const dz = -(north1 - north0);
  const length = Math.hypot(dx, dy, dz);
  const horiz = Math.hypot(dx, dz) || 1;
  const geom = new THREE.BoxGeometry(width, thickness, length);
  const pitch = Math.atan2(dy, horiz);
  const yaw = Math.atan2(dx, dz);
  const quat = new THREE.Quaternion().setFromEuler(new THREE.Euler(-pitch, yaw, 0, 'YXZ'));
  const matrix = new THREE.Matrix4().compose(
    new THREE.Vector3((x0 + x1) * 0.5, (y0 + y1) * 0.5 - thickness * 0.5, -(north0 + north1) * 0.5),
    quat,
    new THREE.Vector3(1, 1, 1),
  );
  geom.applyMatrix4(matrix);
  return geom;
}

export function getTerminalRampLayout(lineId, endKey, px, pNorth, deckY, dockedFloorY) {
  if (lineId === 'teleferico-este' && endKey === 'start') {
    // Crown Hub East-line boarding landing south of (-20.5, 157.5) docked cabin, ramp centered on east edge running orthogonally east onto Crown Overlook clear of SE gantry leg
    return {
      landingX: px + 3.5,
      landingNorth: pNorth - 3.8,
      landingW: 2.6,
      landingD: 3.3,
      rampStart: [px + 4.8, pNorth - 3.8, dockedFloorY],
      rampEnd: [px + 10.6, pNorth - 3.8, deckY],
      rampWidth: 1.4,
      baseY: deckY,
      boardingSide: 'north',
      rampSide: 'east',
      pierOffsets: [
        [-0.9, 0.85],
        [0.9, 0.85],
      ],
    };
  }
  if (lineId === 'teleferico-norte' && endKey === 'start') {
    // Crown Hub North-line boarding landing west of (-20.5, 157.5) docked cabin, clear of Hillside Stair and East landing, ramp descending west onto Teleferico Corona
    return {
      landingX: px + 0.5,
      landingNorth: pNorth - 1.6,
      landingW: 1.8,
      landingD: 2.0,
      rampStart: [px - 0.4, pNorth - 1.6, dockedFloorY],
      rampEnd: [px - 5.2, pNorth - 1.6, deckY],
      rampWidth: 1.5,
      baseY: deckY,
      boardingSide: 'east',
      rampSide: 'west',
      pierOffsets: [
        [-0.58, 0],
        [0.58, 0],
      ],
    };
  }
  if (lineId === 'teleferico-norte' && endKey === 'end') {
    // Mirador de las Estrellas boarding landing north of cabin, ramp descending north onto summit plaza
    return {
      landingX: px,
      landingNorth: pNorth + 2.35,
      landingW: 3.6,
      landingD: 1.8,
      rampStart: [px, pNorth + 3.25, dockedFloorY],
      rampEnd: [px, pNorth + 8.0, deckY],
      rampWidth: 2.0,
      baseY: deckY,
      boardingSide: 'south',
      rampSide: 'north',
      pierOffsets: [
        [-1.32, 0],
        [1.32, 0],
      ],
    };
  }
  // Sala Mirador (and fallback for any future terminal): landing south of cabin, ramp descending south
  return {
    landingX: px,
    landingNorth: pNorth - 2.35,
    landingW: 3.6,
    landingD: 1.8,
    rampStart: [px, pNorth - 3.25, dockedFloorY],
    rampEnd: [px, pNorth - 8.2, deckY],
    rampWidth: 2.0,
    baseY: deckY,
    boardingSide: 'north',
    rampSide: 'south',
    pierOffsets: [
      [-1.32, 0],
      [1.32, 0],
    ],
  };
}

function pushTranslatedBox(bucket, w, h, d, x, y, north) {
  const geo = new THREE.BoxGeometry(w, h, d);
  geo.translate(x, y, -north);
  bucket.push(geo);
}

function pushGuardrailSegment(ironGeos, brassGeos, x0, n0, x1, n1, topY) {
  const dx = x1 - x0;
  const dn = n1 - n0;
  const len = Math.hypot(dx, dn);
  if (len < 0.22) return;
  const alongX = Math.abs(dx) >= Math.abs(dn);
  const cx = (x0 + x1) * 0.5;
  const cn = (n0 + n1) * 0.5;
  const railW = alongX ? len : 0.05;
  const railD = alongX ? 0.05 : len;

  // Top rail, mid rail, and toe rail
  pushTranslatedBox(ironGeos, railW, 0.05, railD, cx, topY + 0.96, cn);
  pushTranslatedBox(ironGeos, alongX ? len : 0.04, 0.04, alongX ? 0.04 : len, cx, topY + 0.5, cn);
  pushTranslatedBox(ironGeos, alongX ? len : 0.04, 0.04, alongX ? 0.04 : len, cx, topY + 0.1, cn);

  // Vertical stanchions + brass finials on end posts
  const postCount = Math.max(2, Math.ceil(len / 0.95) + 1);
  for (let i = 0; i < postCount; i++) {
    const frac = i / (postCount - 1);
    const px = x0 + dx * frac;
    const pn = n0 + dn * frac;
    pushTranslatedBox(ironGeos, 0.055, 0.98, 0.055, px, topY + 0.49, pn);
    if (i === 0 || i === postCount - 1) {
      pushTranslatedBox(brassGeos, 0.085, 0.06, 0.085, px, topY + 1.0, pn);
    }
  }
}

export function getLandingGuardrailSegments(layout) {
  const hw = layout.landingW * 0.5;
  const hd = layout.landingD * 0.5;
  const xMin = layout.landingX - hw;
  const xMax = layout.landingX + hw;
  const nMin = layout.landingNorth - hd;
  const nMax = layout.landingNorth + hd;
  const inset = 0.04;
  const rampHalf = layout.rampWidth * 0.5 + 0.04;
  const edges = [
    {
      side: 'north',
      x0: xMin + inset,
      n0: nMax - inset,
      x1: xMax - inset,
      n1: nMax - inset,
      axis: 'x',
      rampC: layout.rampStart[0],
    },
    {
      side: 'south',
      x0: xMin + inset,
      n0: nMin + inset,
      x1: xMax - inset,
      n1: nMin + inset,
      axis: 'x',
      rampC: layout.rampStart[0],
    },
    {
      side: 'east',
      x0: xMax - inset,
      n0: nMin + inset,
      x1: xMax - inset,
      n1: nMax - inset,
      axis: 'n',
      rampC: layout.rampStart[1],
    },
    {
      side: 'west',
      x0: xMin + inset,
      n0: nMin + inset,
      x1: xMin + inset,
      n1: nMax - inset,
      axis: 'n',
      rampC: layout.rampStart[1],
    },
  ];
  const segments = [];
  for (const edge of edges) {
    if (edge.side === layout.boardingSide) continue;
    if (edge.side === layout.rampSide) {
      if (edge.axis === 'x') {
        const leftEnd = THREE.MathUtils.clamp(edge.rampC - rampHalf, edge.x0, edge.x1);
        if (leftEnd > edge.x0) {
          segments.push({
            side: edge.side,
            axis: edge.axis,
            x0: edge.x0,
            n0: edge.n0,
            x1: leftEnd,
            n1: edge.n1,
          });
        }
        const rightStart = THREE.MathUtils.clamp(edge.rampC + rampHalf, edge.x0, edge.x1);
        if (edge.x1 > rightStart) {
          segments.push({
            side: edge.side,
            axis: edge.axis,
            x0: rightStart,
            n0: edge.n0,
            x1: edge.x1,
            n1: edge.n1,
          });
        }
      } else {
        const southEnd = THREE.MathUtils.clamp(edge.rampC - rampHalf, edge.n0, edge.n1);
        if (southEnd > edge.n0) {
          segments.push({
            side: edge.side,
            axis: edge.axis,
            x0: edge.x0,
            n0: edge.n0,
            x1: edge.x1,
            n1: southEnd,
          });
        }
        const northStart = THREE.MathUtils.clamp(edge.rampC + rampHalf, edge.n0, edge.n1);
        if (edge.n1 > northStart) {
          segments.push({
            side: edge.side,
            axis: edge.axis,
            x0: edge.x0,
            n0: northStart,
            x1: edge.x1,
            n1: edge.n1,
          });
        }
      }
    } else {
      segments.push({
        side: edge.side,
        axis: edge.axis,
        x0: edge.x0,
        n0: edge.n0,
        x1: edge.x1,
        n1: edge.n1,
      });
    }
  }
  return segments;
}

function addLandingGuardrailsAndTrim(ironGeos, brassGeos, layout, topY, slabThickness) {
  const hw = layout.landingW * 0.5;
  const hd = layout.landingD * 0.5;
  const xMin = layout.landingX - hw;
  const xMax = layout.landingX + hw;
  const nMin = layout.landingNorth - hd;
  const nMax = layout.landingNorth + hd;
  const fasciaY = topY - slabThickness * 0.38;

  // Perimeter brass fascia trim around all 4 landing edges
  pushTranslatedBox(
    brassGeos,
    layout.landingW + 0.06,
    0.07,
    0.04,
    layout.landingX,
    fasciaY,
    nMax + 0.01,
  );
  pushTranslatedBox(
    brassGeos,
    layout.landingW + 0.06,
    0.07,
    0.04,
    layout.landingX,
    fasciaY,
    nMin - 0.01,
  );
  pushTranslatedBox(
    brassGeos,
    0.04,
    0.07,
    layout.landingD + 0.06,
    xMax + 0.01,
    fasciaY,
    layout.landingNorth,
  );
  pushTranslatedBox(
    brassGeos,
    0.04,
    0.07,
    layout.landingD + 0.06,
    xMin - 0.01,
    fasciaY,
    layout.landingNorth,
  );

  // Boarding-edge warm brass safety nosing
  if (layout.boardingSide === 'north') {
    pushTranslatedBox(
      brassGeos,
      layout.landingW,
      0.045,
      0.12,
      layout.landingX,
      topY + 0.005,
      nMax - 0.06,
    );
  } else if (layout.boardingSide === 'south') {
    pushTranslatedBox(
      brassGeos,
      layout.landingW,
      0.045,
      0.12,
      layout.landingX,
      topY + 0.005,
      nMin + 0.06,
    );
  } else if (layout.boardingSide === 'east') {
    pushTranslatedBox(
      brassGeos,
      0.12,
      0.045,
      layout.landingD,
      xMax - 0.06,
      topY + 0.005,
      layout.landingNorth,
    );
  } else if (layout.boardingSide === 'west') {
    pushTranslatedBox(
      brassGeos,
      0.12,
      0.045,
      layout.landingD,
      xMin + 0.06,
      topY + 0.005,
      layout.landingNorth,
    );
  }

  // Non-boarding landing edges receive wrought-iron guardrails, leaving the ramp opening clear
  for (const seg of getLandingGuardrailSegments(layout)) {
    pushGuardrailSegment(ironGeos, brassGeos, seg.x0, seg.n0, seg.x1, seg.n1, topY);
  }
}

export function getRampTreadSpecs(layout, slabThickness = 0.24) {
  const [x0, n0, y0] = layout.rampStart;
  const [x1, n1, y1] = layout.rampEnd;
  const dx = x1 - x0;
  const dn = n1 - n0;
  const dy = y1 - y0;
  const horiz = Math.hypot(dx, dn) || 1;
  const ux = dx / horiz;
  const un = dn / horiz;
  const slope = Math.abs(dy) / horiz;
  const cosPitch = horiz / Math.hypot(horiz, dy);
  const slabTopOffset = slabThickness * 0.5 * (1 / cosPitch - 1);

  const treadCount = Math.max(4, Math.round(horiz / 0.52));
  const treadDepth = Math.min(0.42, (horiz / treadCount) * 0.88);
  const treadWidth = Math.max(0.4, layout.rampWidth - 0.16);
  const uphillProud = 0.015;
  const riserEmbed = 0.04;
  const treadHeight = treadDepth * slope + uphillProud + riserEmbed;
  const centerYOffset = slabTopOffset + (uphillProud - riserEmbed) * 0.5;
  const downhillDir = dy <= 0 ? 1 : -1;
  const halfDepth = treadDepth * 0.5;

  const treads = [];
  for (let i = 0; i < treadCount; i++) {
    const frac = (i + 0.5) / treadCount;
    const tx = x0 + dx * frac;
    const tn = n0 + dn * frac;
    const ty = y0 + dy * frac + centerYOffset;
    treads.push({
      x: tx,
      north: tn,
      y: ty,
      topY: ty + treadHeight * 0.5,
      bottomY: ty - treadHeight * 0.5,
      uphillX: tx - ux * downhillDir * halfDepth,
      uphillNorth: tn - un * downhillDir * halfDepth,
      downhillX: tx + ux * downhillDir * halfDepth,
      downhillNorth: tn + un * downhillDir * halfDepth,
    });
  }
  return { treadCount, treadDepth, treadWidth, treadHeight, treads };
}

function addRampDetails(deckGeos, ironGeos, brassGeos, layout, slabThickness = 0.24) {
  const [x0, n0, y0] = layout.rampStart;
  const [x1, n1, y1] = layout.rampEnd;
  const dx = x1 - x0;
  const dn = n1 - n0;
  const dy = y1 - y0;
  const horiz = Math.hypot(dx, dn) || 1;
  const yaw = Math.atan2(dx, -dn);
  const ux = dx / horiz;
  const un = dn / horiz;
  // Lateral unit vector perpendicular to ramp run in (x, north)
  const perpX = un;
  const perpN = -ux;

  // Level stepped treads with risers seated into the sloped ramp slab and uphill noses proud of deck
  const { treadDepth, treadWidth, treadHeight, treads } = getRampTreadSpecs(layout, slabThickness);
  const treadQuat = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, yaw, 0, 'YXZ'));
  const unitScale = new THREE.Vector3(1, 1, 1);
  for (const tread of treads) {
    const treadGeo = new THREE.BoxGeometry(treadWidth, treadHeight, treadDepth);
    const mat = new THREE.Matrix4().compose(
      new THREE.Vector3(tread.x, tread.y, -tread.north),
      treadQuat,
      unitScale,
    );
    treadGeo.applyMatrix4(mat);
    deckGeos.push(treadGeo);
  }

  // Dual wrought-iron side stringers, sloped handrails, mid rails, stanchions, and end brass finials
  const sideOffset = layout.rampWidth * 0.5 + 0.02;
  const postCount = Math.max(2, Math.round(horiz / 1.15) + 1);
  for (const side of [-1, 1]) {
    const ox = perpX * side * sideOffset;
    const on = perpN * side * sideOffset;
    const sx0 = x0 + ox;
    const sn0 = n0 + on;
    const sx1 = x1 + ox;
    const sn1 = n1 + on;

    // Side stringer framing slab and treads
    ironGeos.push(buildSlopedRampBox(sx0, sn0, y0 + 0.08, sx1, sn1, y1 + 0.08, 0.08, 0.34));
    // Sloped top handrail & mid rail
    ironGeos.push(buildSlopedRampBox(sx0, sn0, y0 + 0.96, sx1, sn1, y1 + 0.96, 0.05, 0.05));
    ironGeos.push(buildSlopedRampBox(sx0, sn0, y0 + 0.5, sx1, sn1, y1 + 0.5, 0.04, 0.04));

    for (let k = 0; k < postCount; k++) {
      const frac = k / (postCount - 1);
      const px = sx0 + dx * frac;
      const pn = sn0 + dn * frac;
      const py = y0 + dy * frac;
      pushTranslatedBox(ironGeos, 0.055, 0.98, 0.055, px, py + 0.49, pn);
      if (k === 0 || k === postCount - 1) {
        pushTranslatedBox(brassGeos, 0.085, 0.06, 0.085, px, py + 1.0, pn);
      }
    }
  }
}

function buildCableBoardingPlatformsGeometry(lineEntries) {
  const deckGeos = [];
  const ironGeos = [];
  const brassGeos = [];
  const terminals = [];
  const pt = [0, 0, 0];
  const slabThickness = 0.24;

  for (const { line, cars } of lineEntries) {
    const sampleCar = cars[0];
    if (!sampleCar) continue;
    for (const endKey of ['start', 'end']) {
      const term = line[endKey];
      if (!term?.platform) continue;
      const [px, pNorth, deckY] = term.platform;
      const u = endKey === 'start' ? 0 : 1;
      sampleCar.meta.sampler.getPointAtInto(u, pt);
      const dockedFloorY = pt[2] + CABLE_CABIN_OFFSET_Y;
      const layout = getTerminalRampLayout(line.id, endKey, px, pNorth, deckY, dockedFloorY);

      // 1. Boarding landing slab flush with docked cabin-floor height
      pushTranslatedBox(
        deckGeos,
        layout.landingW,
        slabThickness,
        layout.landingD,
        layout.landingX,
        dockedFloorY - slabThickness * 0.5,
        layout.landingNorth,
      );

      // 2. Sloped access ramp slab + stepped treads + dual stringers and handrails
      deckGeos.push(
        buildSlopedRampBox(
          layout.rampStart[0],
          layout.rampStart[1],
          layout.rampStart[2],
          layout.rampEnd[0],
          layout.rampEnd[1],
          layout.rampEnd[2],
          layout.rampWidth,
          slabThickness,
        ),
      );
      addRampDetails(deckGeos, ironGeos, brassGeos, layout, slabThickness);

      // 3. Landing perimeter guardrails, stanchions, brass fascia trim, and boarding nosing
      addLandingGuardrailsAndTrim(ironGeos, brassGeos, layout, dockedFloorY, slabThickness);

      // 4. Two grounded masonry support piers with flared plinths, capitals, and brass neck collars
      const pierHeight = Math.max(0.2, dockedFloorY - slabThickness - layout.baseY);
      const pierCenterY = layout.baseY + pierHeight * 0.5;
      const plinthH = Math.min(0.28, pierHeight * 0.35);
      const capH = Math.min(0.22, pierHeight * 0.3);
      const pierBoxes = [];
      for (const [dxOff, dnOff] of layout.pierOffsets) {
        const pierX = layout.landingX + dxOff;
        const pierN = layout.landingNorth + dnOff;
        pushTranslatedBox(deckGeos, 0.28, pierHeight, 0.28, pierX, pierCenterY, pierN);
        pushTranslatedBox(
          deckGeos,
          0.48,
          plinthH,
          0.48,
          pierX,
          layout.baseY + plinthH * 0.5,
          pierN,
        );
        pushTranslatedBox(
          deckGeos,
          0.44,
          capH,
          0.44,
          pierX,
          dockedFloorY - slabThickness - capH * 0.5,
          pierN,
        );
        pushTranslatedBox(
          brassGeos,
          0.36,
          0.06,
          0.36,
          pierX,
          dockedFloorY - slabThickness - capH - 0.03,
          pierN,
        );
        pierBoxes.push({
          xMin: pierX - 0.24,
          xMax: pierX + 0.24,
          nMin: pierN - 0.24,
          nMax: pierN + 0.24,
          yMin: layout.baseY,
          yMax: dockedFloorY - slabThickness,
        });
      }

      const rampHoriz = Math.hypot(
        layout.rampEnd[0] - layout.rampStart[0],
        layout.rampEnd[1] - layout.rampStart[1],
      );
      const rampDrop = Math.abs(layout.rampStart[2] - layout.rampEnd[2]);
      const rampPitchDeg = (Math.atan2(rampDrop, rampHoriz || 1) * 180) / Math.PI;

      terminals.push({
        id: `${line.id}:${endKey}`,
        lineId: line.id,
        endKey,
        platformY: deckY,
        topY: dockedFloorY,
        dockedFloorY,
        stepGap: 0,
        x: layout.landingX,
        north: layout.landingNorth,
        landingBounds: {
          xMin: layout.landingX - layout.landingW * 0.5,
          xMax: layout.landingX + layout.landingW * 0.5,
          nMin: layout.landingNorth - layout.landingD * 0.5,
          nMax: layout.landingNorth + layout.landingD * 0.5,
          yMin: dockedFloorY - slabThickness,
          yMax: dockedFloorY,
        },
        rampPitchDeg,
        pierBoxes,
      });
    }
  }

  const tempGeometryCount = deckGeos.length + ironGeos.length + brassGeos.length;
  return {
    deck: deckGeos.length > 0 ? mergeBucket(deckGeos) : null,
    iron: ironGeos.length > 0 ? mergeBucket(ironGeos) : null,
    brass: brassGeos.length > 0 ? mergeBucket(brassGeos) : null,
    terminals,
    tempGeometryCount,
  };
}

export function createTransitSystem(scene) {
  const { brushedMetal: metalPbr, wood: woodPbr, bone: stonePbr } = getCharacterPbrTextures();
  const trolleys = [];
  const cablecars = [];
  const trolleyInstancedMeshes = [];
  const gondolaSharedInstancedMeshes = [];
  const gondolaCarriageInstancedMeshes = [];
  const gondolaAccentInstancedMeshes = [];
  const runtimeStaticMeshes = [];
  const ownedGeometries = [];
  const ownedMaterials = [];
  const trolleyStations = transit.trolley?.stations ?? [];
  let disposed = false;

  if (transit.trolley?.points?.length >= 4) {
    const activeSpecs = [];
    for (const s of getTrolleySpecs(transit.trolley)) {
      const meta = getTransitVehicle(s.id);
      if (meta) activeSpecs.push({ spec: s, meta });
    }
    if (activeSpecs.length > 0) {
      const trolleyTemplates = buildTrolleyTemplateGeometries();
      ownedGeometries.push(...Object.values(trolleyTemplates));
      const trolleySharedMats = {
        iron: makeMat(0x1f2d3d, 0, 0, 0.48, {
          metalness: 0.78,
          roughnessMap: metalPbr.roughnessMap,
          bumpMap: metalPbr.bumpMap,
          bumpScale: 0.018,
        }),
        roof: makeMat(0x3a2648, 0, 0, 0.6),
        winGlow: makeMat(0xffe19c, 0xffc14d, 1.35, 0.2),
        lampGlow: makeMat(0xfff4c8, 0xffdb7a, 2.1, 0.2),
        ivory: makeMat(0xfff0cc, 0, 0, 0.7),
        wood: makeMat(0x5d3028, 0, 0, 0.65, {
          map: woodPbr.map,
          roughnessMap: woodPbr.roughnessMap,
          bumpMap: woodPbr.bumpMap,
          bumpScale: 0.022,
        }),
      };
      const count = activeSpecs.length;
      const bodyMat = makeMat(0xffffff, 0, 0, 0.52, {
        metalness: 0.18,
        roughnessMap: metalPbr.roughnessMap,
        bumpMap: metalPbr.bumpMap,
        bumpScale: 0.01,
      });
      const trimMat = makeMat(0xffffff, 0, 0, 0.45, {
        metalness: 0.62,
        roughnessMap: metalPbr.roughnessMap,
        bumpMap: metalPbr.bumpMap,
        bumpScale: 0.016,
      });
      const stripeMat = new THREE.MeshStandardMaterial({
        color: 0xffffff,
        roughness: 0.35,
        metalness: 0,
        emissive: 0xffffff,
        emissiveIntensity: 0.65,
      });
      stripeMat.onBeforeCompile = (shader) => {
        shader.fragmentShader = shader.fragmentShader.replace(
          '#include <emissivemap_fragment>',
          '#include <emissivemap_fragment>\n#ifdef USE_INSTANCING_COLOR\n  totalEmissiveRadiance *= vColor.rgb;\n#endif',
        );
      };
      stripeMat.customProgramCacheKey = () => 'transit-instanced-emissive-stripe';
      applyFresnelRimShader(applyAtmosphericFogShader(stripeMat), FRESNEL_RIM_PRESETS.architecture);
      ownedMaterials.push(bodyMat, trimMat, stripeMat, ...Object.values(trolleySharedMats));
      const bodyInstanced = makeInstancedMesh(trolleyTemplates.body, bodyMat, count);
      const trimInstanced = makeInstancedMesh(trolleyTemplates.trim, trimMat, count);
      const stripeInstanced = makeInstancedMesh(trolleyTemplates.stripe, stripeMat, count);
      trolleyInstancedMeshes.push(
        bodyInstanced,
        trimInstanced,
        stripeInstanced,
        makeInstancedMesh(trolleyTemplates.iron, trolleySharedMats.iron, count),
        makeInstancedMesh(trolleyTemplates.roof, trolleySharedMats.roof, count),
        makeInstancedMesh(trolleyTemplates.winGlow, trolleySharedMats.winGlow, count),
        makeInstancedMesh(trolleyTemplates.lampGlow, trolleySharedMats.lampGlow, count),
        makeInstancedMesh(trolleyTemplates.ivory, trolleySharedMats.ivory, count),
        makeInstancedMesh(trolleyTemplates.wood, trolleySharedMats.wood, count),
      );
      for (const im of trolleyInstancedMeshes) {
        scene.add(im);
      }

      const tmpColor = new THREE.Color();
      for (let i = 0; i < activeSpecs.length; i++) {
        const { spec: s, meta } = activeSpecs[i];
        bodyInstanced.setColorAt(i, tmpColor.setHex(s.body));
        trimInstanced.setColorAt(i, tmpColor.setHex(s.trim));
        stripeInstanced.setColorAt(i, tmpColor.setHex(s.stripe));

        const mesh = new THREE.Object3D();

        trolleys.push({
          ...s,
          sampler: meta.sampler,
          mesh,
          instanceIndex: i,
          t: s.offset,
          lastPoseT: Number.NaN,
          lastUploadedT: Number.NaN,
          dwell: 0,
          lastStationIdx: -1,
          pos: new THREE.Vector3(),
          stoppedAt: null,
        });
      }
      if (bodyInstanced.instanceColor) bodyInstanced.instanceColor.needsUpdate = true;
      if (trimInstanced.instanceColor) trimInstanced.instanceColor.needsUpdate = true;
      if (stripeInstanced.instanceColor) stripeInstanced.instanceColor.needsUpdate = true;
    }
  }

  const cableLines = (transit.cablecars ?? []).filter(
    (line) => line.points && line.points.length >= 2,
  );
  if (cableLines.length > 0) {
    const lineEntries = [];
    for (const line of cableLines) {
      const cars = [];
      for (let k = 0; k < 2; k++) {
        const id = `${line.id}-${k}`;
        const meta = getTransitVehicle(id);
        if (meta) cars.push({ id, k, meta });
      }
      if (cars.length > 0) lineEntries.push({ line, cars });
    }
    const totalCars = lineEntries.reduce((sum, entry) => sum + entry.cars.length, 0);
    if (totalCars > 0) {
      const gondolaTemplates = buildGondolaTemplateGeometries();
      ownedGeometries.push(...Object.values(gondolaTemplates));
      const gondolaSharedMats = {
        iron: makeMat(0x1f3042, 0, 0, 0.45, {
          metalness: 0.82,
          roughnessMap: metalPbr.roughnessMap,
          bumpMap: metalPbr.bumpMap,
          bumpScale: 0.018,
        }),
        gold: makeMat(0xf0ad58, 0xf0ad58, 0.35, 0.4, {
          metalness: 0.72,
          roughnessMap: metalPbr.roughnessMap,
          bumpMap: metalPbr.bumpMap,
          bumpScale: 0.015,
        }),
        cabin: makeMat(0x8e2a5c, 0, 0, 0.55, {
          metalness: 0.15,
          roughnessMap: metalPbr.roughnessMap,
          bumpMap: metalPbr.bumpMap,
          bumpScale: 0.01,
        }),
        glow: makeMat(0xffe7a8, 0xffbf48, 1.65, 0.2),
      };
      ownedMaterials.push(...Object.values(gondolaSharedMats));
      gondolaSharedInstancedMeshes.push(
        makeInstancedMesh(gondolaTemplates.iron, gondolaSharedMats.iron, totalCars),
        makeInstancedMesh(gondolaTemplates.gold, gondolaSharedMats.gold, totalCars),
        makeInstancedMesh(gondolaTemplates.cabin, gondolaSharedMats.cabin, totalCars),
        makeInstancedMesh(gondolaTemplates.glow, gondolaSharedMats.glow, totalCars),
      );
      gondolaCarriageInstancedMeshes.push(
        makeInstancedMesh(gondolaTemplates.carriageIron, gondolaSharedMats.iron, totalCars),
        makeInstancedMesh(gondolaTemplates.carriageGold, gondolaSharedMats.gold, totalCars),
      );
      for (const im of gondolaSharedInstancedMeshes) {
        scene.add(im);
      }
      for (const im of gondolaCarriageInstancedMeshes) {
        scene.add(im);
      }

      let sharedIndex = 0;
      const runtimeCableMat = makeMat(0x2a3a4a, 0, 0, 0.42, {
        metalness: 0.82,
        roughnessMap: metalPbr.roughnessMap,
        bumpMap: metalPbr.bumpMap,
        bumpScale: 0.015,
      });
      ownedMaterials.push(runtimeCableMat);

      for (let entryIndex = 0; entryIndex < lineEntries.length; entryIndex++) {
        const { line, cars } = lineEntries[entryIndex];
        const lineTrackGeo = buildCableLineTrackGeometry(cars);
        ownedGeometries.push(lineTrackGeo);
        const lineTrackMesh = new THREE.Mesh(lineTrackGeo, runtimeCableMat);
        lineTrackMesh.name = `cable-track-${line.id}`;
        lineTrackMesh.userData = { kind: 'cable-track', lineId: line.id };
        runtimeStaticMeshes.push(lineTrackMesh);
        scene.add(lineTrackMesh);

        const lineCycleOffset = entryIndex / lineEntries.length;
        const accentHex = resolveCableCarAccentColor(line.color);
        const accentMat = makeMat(accentHex, accentHex, 0.85, 0.3);
        ownedMaterials.push(accentMat);
        const accentMesh = makeInstancedMesh(gondolaTemplates.accent, accentMat, cars.length);
        const accentIndex = gondolaAccentInstancedMeshes.length;
        gondolaAccentInstancedMeshes.push(accentMesh);
        scene.add(accentMesh);

        for (let lineIndex = 0; lineIndex < cars.length; lineIndex++) {
          const { id, k, meta } = cars[lineIndex];
          const cycleOffset = (lineCycleOffset + k) % 2;
          const initialRaw = cycleOffset <= 1 ? cycleOffset : 2 - cycleOffset;
          const initialLinearU = THREE.MathUtils.clamp((initialRaw - 0.08) / 0.84, 0, 1);
          const initialU = initialLinearU * initialLinearU * (3 - 2 * initialLinearU);
          const mesh = new THREE.Object3D();
          const carriageMesh = new THREE.Object3D();
          carriageMesh.rotation.order = 'YXZ';
          cablecars.push({
            id,
            lineId: line.id,
            name: line.name,
            start: line.start,
            end: line.end,
            sampler: meta.sampler,
            mesh,
            carriageMesh,
            sharedIndex: sharedIndex++,
            accentMesh,
            accentIndex,
            lineIndex,
            cycleOffset,
            phase: cycleOffset * Math.PI,
            cycle: cycleOffset,
            u: initialU,
            yaw: 0,
            pitch: 0,
            lastPoseU: Number.NaN,
            lastPoseSwayTime: Number.NaN,
            lastUploadedU: Number.NaN,
            lastUploadedSwayTime: Number.NaN,
            lastUploadedCarriageU: Number.NaN,
            terminalHold: -1,
            pos: new THREE.Vector3(),
          });
        }
      }

      const boardingPlatforms = buildCableBoardingPlatformsGeometry(lineEntries);
      if (boardingPlatforms.deck) {
        const platformDeckMat = makeMat(0x7a687e, 0, 0, 0.76, {
          metalness: 0.08,
          map: stonePbr.map,
          roughnessMap: stonePbr.roughnessMap,
          bumpMap: stonePbr.bumpMap,
          bumpScale: 0.02,
        });
        ownedGeometries.push(boardingPlatforms.deck);
        ownedMaterials.push(platformDeckMat);
        const boardingMesh = new THREE.Mesh(boardingPlatforms.deck, platformDeckMat);
        boardingMesh.name = 'cable-boarding-platforms';
        boardingMesh.userData = {
          kind: 'cable-boarding-platforms',
          terminals: boardingPlatforms.terminals,
          tempGeometryCount: boardingPlatforms.tempGeometryCount,
        };
        runtimeStaticMeshes.push(boardingMesh);
        scene.add(boardingMesh);
      }
      if (boardingPlatforms.iron) {
        const platformIronMat = makeMat(0x1f3042, 0, 0, 0.45, {
          metalness: 0.82,
          roughnessMap: metalPbr.roughnessMap,
          bumpMap: metalPbr.bumpMap,
          bumpScale: 0.018,
        });
        ownedGeometries.push(boardingPlatforms.iron);
        ownedMaterials.push(platformIronMat);
        const ironMesh = new THREE.Mesh(boardingPlatforms.iron, platformIronMat);
        ironMesh.name = 'cable-boarding-platforms-iron';
        ironMesh.userData = {
          kind: 'cable-boarding-platforms-iron',
        };
        runtimeStaticMeshes.push(ironMesh);
        scene.add(ironMesh);
      }
      if (boardingPlatforms.brass) {
        const platformBrassMat = makeMat(0xf0ad58, 0xf0ad58, 0.18, 0.38, {
          metalness: 0.74,
          roughnessMap: metalPbr.roughnessMap,
          bumpMap: metalPbr.bumpMap,
          bumpScale: 0.015,
        });
        ownedGeometries.push(boardingPlatforms.brass);
        ownedMaterials.push(platformBrassMat);
        const brassMesh = new THREE.Mesh(boardingPlatforms.brass, platformBrassMat);
        brassMesh.name = 'cable-boarding-platforms-brass';
        brassMesh.userData = {
          kind: 'cable-boarding-platforms-brass',
        };
        runtimeStaticMeshes.push(brassMesh);
        scene.add(brassMesh);
      }
    }
  }

  const tmpPt = [0, 0, 0];
  const tmpTanArr = [0, 0, 0];
  const tmpPos = new THREE.Vector3();
  const tmpTan = new THREE.Vector3();
  const tmpLookTarget = new THREE.Vector3();
  const tmpRiderPos = new THREE.Vector3();
  const gondolaAccentDirty = new Uint8Array(gondolaAccentInstancedMeshes.length);

  function update(
    time,
    dt,
    onStationChime,
    swayTime = time,
    syncInstances = true,
    onCableCarArrival = null,
  ) {
    // Update all 3 circulating Vintage Trolleys
    let trolleysDirty = false;
    for (const tr of trolleys) {
      if (tr.dwell > 0) {
        tr.dwell = Math.max(0, tr.dwell - dt);
        if (tr.dwell === 0) tr.stoppedAt = null;
      } else {
        const prevT = tr.t;
        const stepT = (TROLLEY_SPEED * dt) / tr.sampler.length;
        tr.t = (tr.t + stepT) % 1;
        // Check station arrival crossing using modular forward-arc distance,
        // picking the earliest crossed station if a large dt spans multiple stops.
        let crossedIdx = -1;
        let crossedDelta = Infinity;
        for (let i = 0; i < trolleyStations.length; i++) {
          if (tr.lastStationIdx === i) continue;
          const st = trolleyStations[i];
          const deltaToStation = (((st.t - prevT) % 1) + 1) % 1;
          if (deltaToStation > 0 && deltaToStation <= stepT && deltaToStation < crossedDelta) {
            crossedDelta = deltaToStation;
            crossedIdx = i;
          }
        }
        if (crossedIdx >= 0) {
          const st = trolleyStations[crossedIdx];
          tr.t = st.t;
          tr.dwell = STATION_DWELL;
          tr.lastStationIdx = crossedIdx;
          tr.stoppedAt = st;
          onStationChime?.(tr, st);
        }
      }
      if (tr.t !== tr.lastPoseT) {
        tr.sampler.getPointAtInto(tr.t, tmpPt);
        tr.sampler.getTangentAtInto(tr.t, tmpTanArr);
        tmpPos.set(tmpPt[0], tmpPt[2], -tmpPt[1]);
        tmpTan.set(tmpTanArr[0], tmpTanArr[2], -tmpTanArr[1]);
        tr.pos.copy(tmpPos);
        tr.mesh.position.copy(tmpPos);
        // Orient trolley smoothly along 3D tangent (nose facing +Z)
        tmpLookTarget.copy(tmpPos).add(tmpTan);
        tr.mesh.lookAt(tmpLookTarget);
        tr.mesh.updateMatrix();
        tr.mesh.matrixWorld.copy(tr.mesh.matrix);
        tr.lastPoseT = tr.t;
      }
      if (syncInstances && tr.t !== tr.lastUploadedT) {
        for (let i = 0; i < trolleyInstancedMeshes.length; i++) {
          trolleyInstancedMeshes[i].setMatrixAt(tr.instanceIndex, tr.mesh.matrix);
        }
        tr.lastUploadedT = tr.t;
        trolleysDirty = true;
      }
    }
    if (trolleysDirty) {
      for (let i = 0; i < trolleyInstancedMeshes.length; i++) {
        trolleyInstancedMeshes[i].instanceMatrix.needsUpdate = true;
      }
    }

    // Update all 4 swaying Sky Cable Cars (Teleférico Gondolas)
    let gondolaSharedDirty = false;
    let gondolaCarriageDirty = false;
    for (const cc of cablecars) {
      const cycle = (((time / CABLE_CYCLE + cc.cycleOffset) % 2) + 2) % 2;
      cc.cycle = cycle;
      // Smooth sine-eased motion with brief terminal pause
      const raw = cycle <= 1 ? cycle : 2 - cycle;
      // Hold softly at both ends (first/last 8% of half-cycle)
      const u = THREE.MathUtils.clamp((raw - 0.08) / 0.84, 0, 1);
      cc.u = u * u * (3 - 2 * u);
      const holdState = u <= 0 ? 1 : u >= 1 ? 2 : 0;
      if (cc.terminalHold === -1) {
        cc.terminalHold = holdState;
      } else if (holdState !== cc.terminalHold) {
        cc.terminalHold = holdState;
        if (dt > 0 && holdState !== 0) {
          onCableCarArrival?.(cc, holdState === 1 ? cc.start : cc.end);
        }
      }
      const uChanged = cc.u !== cc.lastPoseU;
      if (uChanged) {
        cc.sampler.getPointAtInto(cc.u, tmpPt);
        cc.sampler.getTangentAtInto(cc.u, tmpTanArr);
        tmpPos.set(tmpPt[0], tmpPt[2], -tmpPt[1]);
        tmpTan.set(tmpTanArr[0], tmpTanArr[2], -tmpTanArr[1]);
        cc.pos.copy(tmpPos);
        cc.mesh.position.copy(tmpPos);
        cc.carriageMesh.position.copy(tmpPos);
        cc.yaw = Math.atan2(tmpTan.x, tmpTan.z);
        cc.pitch = Math.atan2(tmpTan.y, Math.hypot(tmpTan.x, tmpTan.z));
        cc.carriageMesh.rotation.set(-cc.pitch, cc.yaw, 0);
        cc.carriageMesh.updateMatrix();
        cc.carriageMesh.matrixWorld.copy(cc.carriageMesh.matrix);
      }
      if (uChanged || swayTime !== cc.lastPoseSwayTime) {
        cc.mesh.rotation.set(
          Math.sin(swayTime * 1.4 + cc.phase) * 0.025,
          cc.yaw,
          Math.cos(swayTime * 1.15 + cc.phase) * 0.032,
        );
        cc.mesh.updateMatrix();
        cc.mesh.matrixWorld.copy(cc.mesh.matrix);
        cc.lastPoseU = cc.u;
        cc.lastPoseSwayTime = swayTime;
      }
      if (syncInstances && cc.u !== cc.lastUploadedCarriageU) {
        for (let i = 0; i < gondolaCarriageInstancedMeshes.length; i++) {
          gondolaCarriageInstancedMeshes[i].setMatrixAt(cc.sharedIndex, cc.carriageMesh.matrix);
        }
        cc.lastUploadedCarriageU = cc.u;
        gondolaCarriageDirty = true;
      }
      if (syncInstances && (cc.u !== cc.lastUploadedU || swayTime !== cc.lastUploadedSwayTime)) {
        for (let i = 0; i < gondolaSharedInstancedMeshes.length; i++) {
          gondolaSharedInstancedMeshes[i].setMatrixAt(cc.sharedIndex, cc.mesh.matrix);
        }
        cc.accentMesh.setMatrixAt(cc.lineIndex, cc.mesh.matrix);
        cc.lastUploadedU = cc.u;
        cc.lastUploadedSwayTime = swayTime;
        gondolaSharedDirty = true;
        gondolaAccentDirty[cc.accentIndex] = 1;
      }
    }
    if (gondolaSharedDirty) {
      for (let i = 0; i < gondolaSharedInstancedMeshes.length; i++) {
        gondolaSharedInstancedMeshes[i].instanceMatrix.needsUpdate = true;
      }
    }
    if (gondolaCarriageDirty) {
      for (let i = 0; i < gondolaCarriageInstancedMeshes.length; i++) {
        gondolaCarriageInstancedMeshes[i].instanceMatrix.needsUpdate = true;
      }
    }
    for (let i = 0; i < gondolaAccentInstancedMeshes.length; i++) {
      if (gondolaAccentDirty[i]) {
        gondolaAccentInstancedMeshes[i].instanceMatrix.needsUpdate = true;
        gondolaAccentDirty[i] = 0;
      }
    }
  }

  function getNextTrolleyStation(currentStation) {
    if (!currentStation || trolleyStations.length === 0) return null;
    let nextStation = null;
    let bestDelta = Infinity;
    for (const candidate of trolleyStations) {
      if (candidate.id === currentStation.id) continue;
      const delta = (((candidate.t - currentStation.t) % 1) + 1) % 1;
      if (delta > 1e-4 && delta < bestDelta) {
        bestDelta = delta;
        nextStation = candidate;
      }
    }
    if (!nextStation) {
      nextStation =
        trolleyStations.find((candidate) => candidate.id !== currentStation.id) ??
        trolleyStations[0];
    }
    return nextStation;
  }

  function nearestBoardable(x, north, floor, { motionPaused = false } = {}) {
    const matches = [];

    // 1. Check Trolley Stations around the city loop
    for (const st of trolleyStations) {
      const d = Math.hypot(x - st.platform[0], north - st.platform[1]);
      if (d <= 12.0 && Math.abs(floor - st.platform[2]) <= 3.5) {
        let dockedTr = null;
        let bestDist = Infinity;
        for (const tr of trolleys) {
          if (!isTrolleyDocked(tr, st)) continue;
          const td = Math.hypot(tr.pos.x - st.track[0], -tr.pos.z - st.track[1]);
          if (td < bestDist) {
            bestDist = td;
            dockedTr = tr;
          }
        }
        if (dockedTr) {
          matches.push({
            id: `board:trolley:${st.id}:${dockedTr.id}`,
            kind: 'trolley',
            lineId: 'trolley',
            boardable: true,
            vehicle: dockedTr,
            station: st,
            etaSeconds: 0,
            x: dockedTr.pos.x,
            north: -dockedTr.pos.z,
            floor: st.platform[2],
            label: t('prompt.boardTrolley', {
              vehicle: localizeTrolley(dockedTr),
              station: localizeStation(st),
            }),
          });
        } else if (motionPaused) {
          const nextStation = getNextTrolleyStation(st);
          const warpTarget = toPlatformDestination(nextStation);
          matches.push({
            id: `warp:trolley:${st.id}`,
            kind: 'trolley',
            lineId: 'trolley',
            boardable: false,
            paused: true,
            vehicle: null,
            station: st,
            etaSeconds: null,
            warpTarget,
            warpLabel: warpTarget
              ? t('prompt.teleportToStation', { station: localizeStation(nextStation) })
              : null,
            x: st.track[0],
            north: st.track[1],
            floor: st.platform[2],
            label: t('transit.pausedPlatformNotice', {
              station: localizeStation(st),
            }),
          });
        } else {
          const routeLength = trolleys[0]?.sampler.length ?? 0;
          const etaSeconds = computeTrolleyEta(trolleys, st, trolleyStations, routeLength);
          matches.push({
            id: `wait:trolley:${st.id}`,
            kind: 'trolley',
            lineId: 'trolley',
            boardable: false,
            vehicle: null,
            station: st,
            etaSeconds,
            x: st.track[0],
            north: st.track[1],
            floor: st.platform[2],
            label: t('transit.nextTrolleyEta', {
              station: localizeStation(st),
              seconds: Math.max(1, Math.ceil(etaSeconds ?? 0)),
            }),
          });
        }
      }
    }

    // 2. Check ALL Sky Cable Car (Teleférico) Terminals (supports shared Crown Hub!)
    for (const line of transit.cablecars ?? []) {
      for (const endKey of ['start', 'end']) {
        const term = line[endKey];
        const d = Math.hypot(x - term.platform[0], north - term.platform[1]);
        if (d <= 10.5 && Math.abs(floor - term.platform[2]) <= 3.2) {
          const lineCars = cablecars.filter((c) => c.lineId === line.id);
          const targetU = endKey === 'start' ? 0 : 1;
          const dockedCars = lineCars.filter((c) => isCableCarDocked(c, endKey));
          const station = { id: `${line.id}:${endKey}`, name: term.name, platform: term.platform };
          if (dockedCars.length > 0) {
            const bestCar = dockedCars.reduce((a, b) =>
              Math.abs(a.u - targetU) < Math.abs(b.u - targetU) ? a : b,
            );
            matches.push({
              id: `board:cablecar:${line.id}:${endKey}:${bestCar.id}`,
              kind: 'cablecar',
              lineId: line.id,
              boardable: true,
              vehicle: bestCar,
              station,
              etaSeconds: 0,
              x: bestCar.pos.x,
              north: -bestCar.pos.z,
              floor: term.platform[2],
              label: t('prompt.rideCableCar', {
                line: localizeCableCar(line),
                terminal: localizeTerminal(line.id, endKey, term.name),
              }),
            });
          } else if (motionPaused) {
            const oppositeEndKey = endKey === 'start' ? 'end' : 'start';
            const oppositeTerm = line[oppositeEndKey];
            const oppositeStation = {
              id: `${line.id}:${oppositeEndKey}`,
              name: oppositeTerm.name,
              platform: oppositeTerm.platform,
            };
            const warpTarget = toPlatformDestination(oppositeStation);
            matches.push({
              id: `warp:cablecar:${line.id}:${endKey}`,
              kind: 'cablecar',
              lineId: line.id,
              boardable: false,
              paused: true,
              vehicle: null,
              station,
              etaSeconds: null,
              warpTarget,
              warpLabel: warpTarget
                ? t('prompt.teleportToStation', {
                    station: localizeTerminal(line.id, oppositeEndKey, oppositeTerm.name),
                  })
                : null,
              x: term.platform[0],
              north: term.platform[1],
              floor: term.platform[2],
              label: t('transit.pausedPlatformNotice', {
                station: localizeTerminal(line.id, endKey, term.name),
              }),
            });
          } else {
            const etaSeconds = computeCableCarEta(lineCars, endKey);
            matches.push({
              id: `wait:cablecar:${line.id}:${endKey}`,
              kind: 'cablecar',
              lineId: line.id,
              boardable: false,
              vehicle: null,
              station,
              etaSeconds,
              x: term.platform[0],
              north: term.platform[1],
              floor: term.platform[2],
              label: t('transit.cableCarEta', {
                line: localizeCableCar(line),
                seconds: Math.max(1, Math.ceil(etaSeconds ?? 0)),
              }),
            });
          }
        }
      }
    }

    return matches;
  }

  function getRiderPose(ride) {
    if (ride.kind === 'trolley') {
      const tr = ride.vehicle;
      // Stand right on the open observation balcony deck (3.15m rear of center, +0.81m above rail)
      tmpRiderPos.set(0, TROLLEY_DECK_OFFSET_Y, -3.15).applyMatrix4(tr.mesh.matrixWorld);
      let nearStation = tr.stoppedAt;
      if (!nearStation) {
        for (const st of trolleyStations) {
          if (isTrolleyDocked(tr, st)) {
            nearStation = st;
            break;
          }
        }
      }
      let nextStation = null;
      let bestDelta = Infinity;
      for (const st of trolleyStations) {
        if (nearStation && st.id === nearStation.id) continue;
        const delta = (((st.t - tr.t) % 1) + 1) % 1;
        if (delta > 1e-4 && delta < bestDelta) {
          bestDelta = delta;
          nextStation = st;
        }
      }
      if (!nextStation && trolleyStations.length > 0) {
        nextStation = trolleyStations.find((st) => st.id !== nearStation?.id) ?? trolleyStations[0];
      }
      return {
        x: tmpRiderPos.x,
        north: -tmpRiderPos.z,
        floor: tmpRiderPos.y,
        nearStation,
        nextStation,
      };
    }
    const cc = ride.vehicle;
    tmpRiderPos.set(0, CABLE_CABIN_OFFSET_Y, 0).applyMatrix4(cc.mesh.matrixWorld);
    const nearStation = isCableCarDocked(cc, 'start')
      ? { id: `${cc.lineId}:start`, name: cc.start.name, platform: cc.start.platform }
      : isCableCarDocked(cc, 'end')
        ? { id: `${cc.lineId}:end`, name: cc.end.name, platform: cc.end.platform }
        : null;
    const cycle = (((cc.cycle ?? 0) % 2) + 2) % 2;
    const nextStation = nearStation
      ? nearStation.id === `${cc.lineId}:start`
        ? { id: `${cc.lineId}:end`, name: cc.end.name, platform: cc.end.platform }
        : { id: `${cc.lineId}:start`, name: cc.start.name, platform: cc.start.platform }
      : cycle < 1
        ? { id: `${cc.lineId}:end`, name: cc.end.name, platform: cc.end.platform }
        : { id: `${cc.lineId}:start`, name: cc.start.name, platform: cc.start.platform };
    return {
      x: tmpRiderPos.x,
      north: -tmpRiderPos.z,
      floor: tmpRiderPos.y,
      nearStation,
      nextStation,
    };
  }

  function toPlatformDestination(station) {
    if (!station || !Array.isArray(station.platform) || station.platform.length < 3) return null;
    return {
      x: station.platform[0],
      north: station.platform[1],
      floor: station.platform[2],
      id: station.id,
      name: localizeStation(station),
    };
  }

  function getDisembarkPlatform(ride, { allowFallback = false } = {}) {
    const pose = getRiderPose(ride);
    if (pose.nearStation) {
      return toPlatformDestination(pose.nearStation);
    }
    if (allowFallback && pose.nextStation) {
      return toPlatformDestination(pose.nextStation);
    }
    return null;
  }

  function getNextStationPlatform(ride) {
    const pose = getRiderPose(ride);
    return toPlatformDestination(pose.nextStation);
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    const detach = (obj) => {
      if (obj.parent) obj.parent.remove(obj);
      else scene?.remove?.(obj);
    };
    for (const im of trolleyInstancedMeshes) {
      detach(im);
      im.dispose();
    }
    for (const im of gondolaSharedInstancedMeshes) {
      detach(im);
      im.dispose();
    }
    for (const im of gondolaCarriageInstancedMeshes) {
      detach(im);
      im.dispose();
    }
    for (const im of gondolaAccentInstancedMeshes) {
      detach(im);
      im.dispose();
    }
    for (const mesh of runtimeStaticMeshes) {
      detach(mesh);
    }
    for (const tr of trolleys) {
      detach(tr.mesh);
    }
    for (const geo of ownedGeometries) {
      geo.dispose();
    }
    for (const mat of ownedMaterials) {
      mat.dispose();
    }
    trolleyInstancedMeshes.length = 0;
    gondolaSharedInstancedMeshes.length = 0;
    gondolaCarriageInstancedMeshes.length = 0;
    gondolaAccentInstancedMeshes.length = 0;
    runtimeStaticMeshes.length = 0;
    trolleys.length = 0;
    cablecars.length = 0;
    ownedGeometries.length = 0;
    ownedMaterials.length = 0;
  }

  return {
    update,
    nearestBoardable,
    getRiderPose,
    getDisembarkPlatform,
    getNextStationPlatform,
    dispose,
  };
}
