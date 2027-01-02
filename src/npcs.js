import * as THREE from 'three';
import { getNpcEmojiReactionProfile, NAMED_EMOTE_EMOJIS } from '../shared/chat-reactions.js';
import {
  benches as defaultBenches,
  canStand as defaultCanStand,
  findStandableOffset as defaultFindStandableOffset,
  floorAt as defaultFloorAt,
  getFloorBounds as defaultGetFloorBounds,
  isIndexed as defaultIsIndexed,
  moveFloor as defaultMoveFloor,
  regionAt as defaultRegionAt,
  spots as defaultSpots,
  npcs as npcDefs,
} from '../shared/navigation.js';
import { enclosuresMatch, isEnclosedLocation } from '../shared/navigation-shared.js';
import { computeBenchSlotPose, getBenchSeatMetadata } from '../shared/seating.js';
import { applyAtmosphericFogShader } from './atmospheric-fog-shader.js';
import {
  boneMat,
  boxGeo,
  CALAVERA_KNEE_PIVOT,
  createInstancedBatcher,
  eyeMat,
  headGeo,
  makePieceMatrix,
  pantsMat,
  projectNameplate,
  shoeMat,
  torsoGeo,
} from './calavera.js';
import { computeSeatedLegAngles, SIT_ARM_PITCH } from './character.js';
import { getCharacterPbrTextures, getContactShadowResources } from './character-pbr-textures.js';
import { applyFresnelRimShader, FRESNEL_RIM_PRESETS } from './fresnel-rim.js';
import { scaleParticleCount } from './graphics.js';
import { getLocale, localizeNpc } from './i18n-core.js';
import {
  beginNameplateFrame,
  flushNameplateFrame,
  hideNameplate,
  invalidateNameplateSize,
  positionReaction,
} from './nameplate.js';
import { isMusicalPerformer } from './npc-performers.js';
import { buildParticleVertexShader, createParticleShaderMaterial } from './particles.js';
import { createLocalPathfinder } from './pathfinding.js';

// Shared low-poly NPC accessory geometries & materials per system so 55+ animated skeleton NPCs stay ultra-fast and cleanly disposable!
const { PI, abs, atan2, cos, hypot, max, min, sin, sqrt } = Math;

const stdMat = (opts) =>
  applyFresnelRimShader(
    applyAtmosphericFogShader(new THREE.MeshStandardMaterial(opts)),
    FRESNEL_RIM_PRESETS.character,
  );
const emMat = (color, emissive, emissiveIntensity, roughness, metalness = 0, extra = {}) =>
  stdMat({ color, emissive, emissiveIntensity, roughness, metalness, ...extra });

function createNpcAssets() {
  const {
    brushedMetal: metalPbr,
    fabric: fabricPbr,
    straw: strawPbr,
    wood: woodPbr,
  } = getCharacterPbrTextures();
  const coneGeo = new THREE.ConeGeometry(0.11, 0.24, 8);
  const brimGeo = new THREE.CylinderGeometry(0.46, 0.48, 0.055, 12);
  const crownGeo = new THREE.TorusGeometry(0.165, 0.045, 6, 12);
  const goldMat = emMat(0xf4b252, 0xd98e38, 0.45, 0.38, 0, {
    map: strawPbr.map,
    roughnessMap: strawPbr.roughnessMap,
    bumpMap: strawPbr.bumpMap,
    bumpScale: 0.02,
  });
  const brassMat = emMat(0xffd268, 0xffa724, 0.65, 0.28, 0.65, {
    roughnessMap: metalPbr.roughnessMap,
    bumpMap: metalPbr.bumpMap,
    bumpScale: 0.014,
  });
  const petalMat = emMat(0xff9d24, 0xff7b14, 0.95, 0.4);
  const fuchsiaMat = emMat(0xff40c8, 0xff2eb8, 0.9, 0.35);
  const aquaMat = emMat(0x45fff4, 0x22e8e0, 0.9, 0.35);
  const lanternGlow = emMat(0xffe094, 0xffba42, 1.55, 0.25);
  const woodMat = stdMat({
    color: 0x8c4b2b,
    roughness: 0.65,
    map: woodPbr.map,
    roughnessMap: woodPbr.roughnessMap,
    bumpMap: woodPbr.bumpMap,
    bumpScale: 0.02,
  });
  const paperMat = stdMat({
    color: 0xf5eadc,
    roughness: 0.7,
    roughnessMap: fabricPbr.roughnessMap,
    bumpMap: fabricPbr.bumpMap,
    bumpScale: 0.012,
  });
  // Single shared white coat material tinted per instance via InstancedMesh.setColorAt()
  const coatMat = stdMat({
    color: 0xffffff,
    roughness: 0.72,
    map: fabricPbr.map,
    roughnessMap: fabricPbr.roughnessMap,
    bumpMap: fabricPbr.bumpMap,
    bumpScale: 0.018,
  });

  const hatPieces = {
    sombrero: [
      [brimGeo, goldMat, 0, 0.34, 0, 1.05, 1, 1.05],
      [torsoGeo, coatMat, 0, 0.46, 0, 0.85, 0.42, 0.85],
    ],
    crown: [[crownGeo, petalMat, 0, 0.3, 0, 1, 0.82, 1, null, PI / 2]],
    tophat: [
      [brimGeo, pantsMat, 0, 0.34, 0, 0.65, 1, 0.65],
      [torsoGeo, pantsMat, 0, 0.52, 0, 0.72, 0.65, 0.72],
      [torsoGeo, goldMat, 0, 0.4, 0, 0.75, 0.12, 0.75],
    ],
    cap: [
      [torsoGeo, coatMat, 0, 0.36, 0, 0.82, 0.25, 0.82],
      [boxGeo, goldMat, 0, 0.32, -0.18, 0.26, 0.04, 0.18],
    ],
    fedora: [
      [brimGeo, coatMat, 0, 0.34, 0, 0.74, 1, 0.74],
      [torsoGeo, coatMat, 0, 0.44, 0, 0.72, 0.35, 0.72],
    ],
  };

  const armRProps = {
    lantern: [
      [boxGeo, lanternGlow, 0.04, -0.66, -0.06, 0.14, 0.22, 0.14],
      [boxGeo, shoeMat, 0.04, -0.54, -0.06, 0.18, 0.03, 0.18],
      [boxGeo, shoeMat, 0.04, -0.78, -0.06, 0.18, 0.03, 0.18],
      [boxGeo, shoeMat, -0.035, -0.66, -0.135, 0.02, 0.24, 0.02],
      [boxGeo, shoeMat, 0.115, -0.66, -0.135, 0.02, 0.24, 0.02],
      [boxGeo, shoeMat, -0.035, -0.66, 0.015, 0.02, 0.24, 0.02],
      [boxGeo, shoeMat, 0.115, -0.66, 0.015, 0.02, 0.24, 0.02],
      [boxGeo, goldMat, 0.04, -0.49, -0.06, 0.12, 0.02, 0.02],
      [boxGeo, goldMat, -0.015, -0.515, -0.06, 0.02, 0.06, 0.02],
      [boxGeo, goldMat, 0.095, -0.515, -0.06, 0.02, 0.06, 0.02],
    ],
    marigold: [
      [headGeo, petalMat, 0.03, -0.56, -0.1, 0.12, 0.11, 0.12],
      [headGeo, goldMat, 0.03, -0.56, -0.16, 0.065, 0.065, 0.065],
      [boxGeo, woodMat, 0.03, -0.52, -0.02, 0.024, 0.24, 0.024, null, 0.55],
      [boxGeo, aquaMat, 0.06, -0.54, -0.06, 0.06, 0.02, 0.04, null, 0, 0.4, 0.35],
    ],
    coffee: [
      [torsoGeo, paperMat, 0.03, -0.54, -0.08, 0.32, 0.28, 0.32],
      [torsoGeo, pantsMat, 0.03, -0.466, -0.08, 0.34, 0.04, 0.34],
      [torsoGeo, goldMat, 0.03, -0.54, -0.08, 0.34, 0.11, 0.34],
      [boxGeo, paperMat, 0.03, -0.5, -0.005, 0.022, 0.02, 0.065],
      [boxGeo, paperMat, 0.03, -0.57, -0.005, 0.022, 0.02, 0.065],
      [boxGeo, paperMat, 0.03, -0.535, 0.022, 0.022, 0.09, 0.02],
    ],
    briefcase: [
      [boxGeo, woodMat, 0.06, -0.64, 0, 0.1, 0.28, 0.38],
      [boxGeo, shoeMat, 0.06, -0.475, 0, 0.026, 0.024, 0.14],
      [boxGeo, shoeMat, 0.06, -0.495, -0.06, 0.026, 0.05, 0.022],
      [boxGeo, shoeMat, 0.06, -0.495, 0.06, 0.026, 0.05, 0.022],
      [boxGeo, goldMat, 0.112, -0.54, -0.09, 0.012, 0.036, 0.036],
      [boxGeo, goldMat, 0.112, -0.54, 0.09, 0.012, 0.036, 0.036],
    ],
    clipboard: [
      [boxGeo, woodMat, 0.04, -0.52, -0.05, 0.22, 0.28, 0.024],
      [boxGeo, paperMat, 0.04, -0.53, -0.065, 0.18, 0.23, 0.012],
      [boxGeo, goldMat, 0.04, -0.395, -0.068, 0.09, 0.032, 0.024],
    ],
  };

  const hatNameplateY = {};
  const tmpBox = new THREE.Box3();
  for (const [hatName, pieces] of Object.entries(hatPieces)) {
    let maxTopY = -Infinity;
    for (const [
      geo,
      _mat,
      x,
      y,
      z,
      sx = 1,
      sy = 1,
      sz = 1,
      _parent = null,
      rx = 0,
      ry = 0,
      rz = 0,
    ] of pieces) {
      if (!geo.boundingBox) geo.computeBoundingBox();
      tmpBox.copy(geo.boundingBox).applyMatrix4(makePieceMatrix(x, y, z, sx, sy, sz, rx, ry, rz));
      if (tmpBox.max.y > maxTopY) maxTopY = tmpBox.max.y;
    }
    hatNameplateY[hatName] = max(
      BASE_NAMEPLATE_Y,
      HEAD_PIVOT_Y + maxTopY + NAMEPLATE_HAT_CLEARANCE,
    );
  }

  const basePieces = [
    [SLOT_BODY, torsoGeo, coatMat, 0, 1.02, 0, 1, 1, 0.74],
    [SLOT_BODY, boxGeo, pantsMat, 0, 0.78, 0, 0.34, 0.17, 0.24],
    [SLOT_BODY, boxGeo, boneMat, 0, 1.32, 0, 0.09, 0.15, 0.08],
    [SLOT_HEAD, headGeo, boneMat, 0, 0.16, 0, 0.2, 0.22, 0.16],
    [SLOT_HEAD, headGeo, boneMat, 0, 0.03, -0.025, 0.13, 0.1, 0.12],
    [SLOT_HEAD, headGeo, eyeMat, 0, 0.11, -0.156, 0.026, 0.032, 0.018],
  ];

  const geometries = [coneGeo, brimGeo, crownGeo];
  const materials = [
    goldMat,
    brassMat,
    petalMat,
    fuchsiaMat,
    aquaMat,
    lanternGlow,
    woodMat,
    paperMat,
    coatMat,
  ];

  return {
    coneGeo,
    goldMat,
    brassMat,
    fuchsiaMat,
    aquaMat,
    woodMat,
    paperMat,
    coatMat,
    hatPieces,
    hatNameplateY,
    armRProps,
    basePieces,
    dispose() {
      for (const geo of geometries) geo.dispose();
      for (const mat of materials) mat.dispose();
    },
  };
}

const INSTRUMENT_PROPS = new Set(['guitar', 'violin', 'trumpet', 'accordion', 'maracas']);

const LABEL_DIST_SQ = 15 * 15;
const DEFAULT_PLAN_BUDGET_PER_FRAME = 2;
const DEFAULT_PLAN_TIME_BUDGET_MS = 2.5;
const FLOOR_MATCH_TOLERANCE = 0.35;
const BLEND_THRESHOLD = 0.02;
const MIN_BLEND_DURATION = 0.15;
const MAX_BLEND_DURATION = 0.5;
const HEAD_PIVOT_Y = 1.38;
const BASE_NAMEPLATE_Y = 1.98;
const NAMEPLATE_HAT_CLEARANCE = 0.13;
const TALK_PAUSE_DURATION = 5.0;
const ENSEMBLE_DIST_SQ = 12 * 12;
const ENSEMBLE_FLOOR_TOL = 1.5;
export const ENSEMBLE_BEAT_INTERVAL_SEC = 0.45;
export const ENSEMBLE_TEMPO = (Math.PI * 2) / ENSEMBLE_BEAT_INTERVAL_SEC;
const PHASE_LOCK_GAIN = 0.35;
const SPARK_PULSE_GROUP_COUNT = 48;
const GREET_DIST_SQ = 3.2 * 3.2;
const GREET_FLOOR_TOL = 0.8;
const GREET_DURATION = 1.5;
const GREET_COOLDOWN = 16.0;
const LISTEN_DIST_SQ = 7.0 * 7.0;
const LISTEN_FLOOR_TOL = 1.5;
const LISTEN_MIN_DURATION = 3.5;
const LISTEN_DURATION_STEP = 0.5;
const LISTEN_MIN_COOLDOWN = 20.0;
const LISTEN_COOLDOWN_STEP = 1.5;
const LISTEN_BADGE_DURATION = 2.4;
const YIELD_CONE_DIST_SQ = 2.2 * 2.2;
const YIELD_NEAR_DIST_SQ = 1.1 * 1.1;
const YIELD_EXIT_DIST_SQ = 2.6 * 2.6;
const YIELD_CONE_HALF_ANGLE = 1.15;
const YIELD_FLOOR_TOL = 1.6;
const YIELD_DURATION = 3.5;
const YIELD_COOLDOWN = 5.0;
const EMOTE_REACT_DIST_SQ = 10 * 10;
const CELEBRATION_REACT_DIST_SQ = 18 * 18;
const TRANSIT_REACT_DIST_SQ = 20 * 20;
const REACT_FLOOR_TOL = 1.8;
const AERIAL_REACT_FLOOR_TOL = 15;
const TRANSIT_REACT_FLOOR_TOL = 10;
export const EVENT_REACTION_BADGES = Object.freeze({
  firework_festive: '🎆',
  firework_warm: '🎇',
  lanterns: '🏮',
  shrine_lanterns: '🏮',
  alebrije_swoop: '🦋',
  concert_finale: '🎵',
  guitar_serenade: '🎸',
  station_bell: '🔔',
  crystal_shimmer: '✨',
  tunnel_glow: '✨',
  petal_whirl: '🌼',
  confetti_swirl: '🎉',
  supermarket_chime: '🔔',
  meeting_slide: '👏',
  trolley: '🚋',
  cablecar: '🚡',
});
const REACT_COOLDOWN_PAD = 0.8;
const REACTION_FLOAT_PX = 18;
const REACTION_FADE_DURATION = 0.45;
const ALEBRIJE_COOLDOWN_TALKS = 2;
const SEAT_BENCH_MAX_HORIZONTAL = 6.0;
const SEAT_BENCH_MAX_VERTICAL = 1.4;
const SEAT_OCCUPANCY_RADIUS_SQ = 0.45 * 0.45;
const SEAT_OCCUPANCY_FLOOR_TOL = 0.8;
const SIT_BLEND_SPEED = 6.0;
const SEAT_MOVE_SPEED = 3.5;
const SEAT_ARRIVE_EPS_SQ = 0.02 * 0.02;
const DEFAULT_PATHFINDER_OPTIONS = {
  maxExpansions: 4000,
  padding: 10,
};

function canMoveDef(def) {
  return def.path.length >= 2 && def.speed > 0.05;
}

function computePathCentroid(def) {
  const path = def.path;
  if (!path || path.length === 0) return [0, 0, def.floor];
  let sx = 0;
  let sn = 0;
  let sf = 0;
  for (let i = 0; i < path.length; i++) {
    sx += path[i][0];
    sn += path[i][1];
    sf += path[i][2];
  }
  const inv = 1 / path.length;
  return [sx * inv, sn * inv, sf * inv];
}

function decTimer(v, dt) {
  return v > dt ? v - dt : 0;
}

function isBusy(agent) {
  return (
    agent.talkTimer > 0 ||
    agent.greetTimer > 0 ||
    agent.greetCooldown > 0 ||
    agent.reactTimer > 0 ||
    agent.yieldTimer > 0 ||
    agent.listenTimer > 0
  );
}

function shortestAngleDiff(target, current) {
  const d = target - current;
  return atan2(sin(d), cos(d));
}

function clamp(v, lo, hi) {
  return max(lo, min(hi, v));
}

function buildPolyline(points) {
  const count = points.length;
  const c = new Float64Array(count);
  let total = 0;
  for (let i = 1; i < count; i++) {
    const prev = points[i - 1];
    const curr = points[i];
    total += hypot(curr[0] - prev[0], curr[1] - prev[1]);
    c[i] = total;
  }
  return {
    points,
    c,
    d: max(0.01, total),
  };
}

function samplePolyline(poly, t, out) {
  const { points, c, d } = poly;
  const lastEdge = points.length - 2;
  const distAlong = t * d;
  let edge = 0;
  while (edge < lastEdge && c[edge + 1] < distAlong) {
    edge += 1;
  }
  const e0 = points[edge];
  const e1 = points[edge + 1];
  const edgeStart = c[edge];
  const edgeLen = c[edge + 1] - edgeStart;
  const u = edgeLen > 1e-6 ? min(1, max(0, (distAlong - edgeStart) / edgeLen)) : 0;
  const dx = e1[0] - e0[0];
  const dn = e1[1] - e0[1];
  out.x = e0[0] + dx * u;
  out.n = e0[1] + dn * u;
  out.f = e0[2] + (e1[2] - e0[2]) * u;
  out.dx = dx;
  out.dn = dn;
}

// Transform slot indices per NPC
const SLOT_BODY = 0;
const SLOT_LEG_L = 1;
const SLOT_LEG_R = 2;
const SLOT_ARM_L = 3;
const SLOT_ARM_R = 4;
const SLOT_PROP = 5;
const SLOT_HEAD = 6;
const SLOT_ROOT = 7;
const SLOT_SHIN_L = 8;
const SLOT_SHIN_R = 9;
const SLOT_COUNT = 10;

function buildNpcDescriptors(def, getBucketIndex, assets) {
  const {
    coneGeo,
    goldMat,
    brassMat,
    fuchsiaMat,
    aquaMat,
    woodMat,
    paperMat,
    coatMat,
    hatPieces,
    armRProps,
    basePieces,
  } = assets;
  const pieces = [];
  let hasArticulatedProp = false;
  let hasArmLProp = false;
  let hasArmRProp = false;

  function addPiece(
    slot,
    geo,
    mat,
    x,
    y,
    z,
    sx = 1,
    sy = 1,
    sz = 1,
    parentMat = null,
    rx = 0,
    ry = 0,
    rz = 0,
  ) {
    const localMatrix = makePieceMatrix(x, y, z, sx, sy, sz, rx, ry, rz);
    if (parentMat) localMatrix.premultiply(parentMat);
    const bucketIndex = getBucketIndex(geo, mat);
    pieces.push({ bucketIndex, slot, localMatrix });
  }
  // Calavera torso, waist, neck & festive skull head (head pieces pivot on SLOT_HEAD at HEAD_PIVOT_Y)
  for (const p of basePieces) addPiece(...p);
  // Grounded contact shadow disc on SLOT_ROOT (no walk bob)
  const { geo: contactShadowGeo, mat: contactShadowMat } = getContactShadowResources();
  addPiece(SLOT_ROOT, contactShadowGeo, contactShadowMat, 0, 0.016, 0, 1, 1, 1, null, -PI / 2);
  for (const s of [-1, 1]) {
    addPiece(SLOT_HEAD, headGeo, eyeMat, s * 0.088, 0.17, -0.142, 0.062, 0.072, 0.032);
    addPiece(SLOT_HEAD, headGeo, goldMat, s * 0.125, 0.09, -0.126, 0.036, 0.032, 0.018);
  }

  // Distinctive Coco Hat / Headpiece
  const { hat, prop } = def;
  if (hatPieces[hat]) {
    for (const p of hatPieces[hat]) addPiece(SLOT_HEAD, ...p);
  }

  // Animated legs (thigh on SLOT_LEG_L/R, shin + shoe on SLOT_SHIN_L/R) & arms
  for (const s of [-1, 1]) {
    const legSlot = s < 0 ? SLOT_LEG_L : SLOT_LEG_R;
    const shinSlot = s < 0 ? SLOT_SHIN_L : SLOT_SHIN_R;
    addPiece(legSlot, boxGeo, pantsMat, 0, -0.175, 0, 0.15, 0.37, 0.16);
    addPiece(shinSlot, boxGeo, pantsMat, 0, -0.15, 0, 0.142, 0.36, 0.152);
    addPiece(shinSlot, boxGeo, shoeMat, 0, -0.359, -0.057, 0.181, 0.102, 0.27);

    const armSlot = s < 0 ? SLOT_ARM_L : SLOT_ARM_R;
    addPiece(armSlot, boxGeo, coatMat, s * 0.02, -0.22, 0, 0.12, 0.48, 0.135);
    addPiece(armSlot, headGeo, boneMat, s * 0.02, -0.5, 0, 0.068, 0.095, 0.06);
  }

  // Distinctive Coco Musical Instruments & Props!
  if (prop === 'guitar') {
    hasArticulatedProp = true;
    addPiece(SLOT_PROP, headGeo, woodMat, 0, 0, 0, 0.2, 0.25, 0.07);
    addPiece(SLOT_PROP, headGeo, eyeMat, 0, 0.02, -0.066, 0.065, 0.065, 0.012);
    addPiece(SLOT_PROP, boxGeo, shoeMat, 0, -0.1, -0.068, 0.11, 0.025, 0.018);
    addPiece(SLOT_PROP, boxGeo, goldMat, 0, 0.35, 0, 0.06, 0.42, 0.04);
    addPiece(SLOT_PROP, boxGeo, woodMat, 0, 0.59, 0, 0.095, 0.1, 0.045);
    addPiece(
      SLOT_BODY,
      boxGeo,
      shoeMat,
      -0.06,
      1.12,
      -0.18,
      0.045,
      0.46,
      0.025,
      null,
      0.12,
      0,
      -0.58,
    );
  } else if (prop === 'violin') {
    hasArticulatedProp = true;
    hasArmRProp = true;
    addPiece(SLOT_PROP, headGeo, woodMat, 0, 0, 0, 0.11, 0.18, 0.045);
    addPiece(SLOT_PROP, boxGeo, goldMat, 0, 0.24, 0, 0.035, 0.24, 0.025);
    // Violin bow in right hand!
    addPiece(SLOT_ARM_R, boxGeo, paperMat, -0.14, -0.46, -0.05, 0.48, 0.018, 0.018);
  } else if (prop === 'trumpet') {
    hasArticulatedProp = true;
    addPiece(SLOT_PROP, torsoGeo, brassMat, 0, 0, 0, 0.14, 0.72, 0.14);
    addPiece(SLOT_PROP, coneGeo, brassMat, 0, -0.26, 0, 1, 1, 1);
  } else if (prop === 'accordion') {
    hasArticulatedProp = true;
    addPiece(SLOT_PROP, boxGeo, paperMat, 0, 0, 0, 0.34, 0.3, 0.16);
    addPiece(SLOT_PROP, boxGeo, fuchsiaMat, -0.19, 0, 0, 0.08, 0.34, 0.19);
    addPiece(SLOT_PROP, boxGeo, aquaMat, 0.19, 0, 0, 0.08, 0.34, 0.19);
    // Shoulder straps reusing boxGeo + shoeMat (0 new buckets)
    addPiece(
      SLOT_BODY,
      boxGeo,
      shoeMat,
      -0.14,
      1.12,
      -0.16,
      0.036,
      0.36,
      0.022,
      null,
      0.16,
      0,
      -0.06,
    );
    addPiece(
      SLOT_BODY,
      boxGeo,
      shoeMat,
      0.14,
      1.12,
      -0.16,
      0.036,
      0.36,
      0.022,
      null,
      0.16,
      0,
      0.06,
    );
  } else if (prop === 'maracas') {
    hasArmLProp = true;
    hasArmRProp = true;
    addPiece(SLOT_ARM_L, headGeo, fuchsiaMat, -0.02, -0.58, -0.1, 0.09, 0.11, 0.09);
    addPiece(SLOT_ARM_L, boxGeo, woodMat, -0.02, -0.53, -0.04, 0.028, 0.14, 0.028, null, 0.65);
    addPiece(SLOT_ARM_R, headGeo, aquaMat, 0.02, -0.58, -0.1, 0.09, 0.11, 0.09);
    addPiece(SLOT_ARM_R, boxGeo, woodMat, 0.02, -0.53, -0.04, 0.028, 0.14, 0.028, null, 0.65);
  } else if (armRProps[prop]) {
    hasArmRProp = true;
    for (const p of armRProps[prop]) addPiece(SLOT_ARM_R, ...p);
  }

  return { pieces, hasArticulatedProp, hasArmLProp, hasArmRProp };
}

export function createNpcSystem(scene, namesContainer, options = {}) {
  const {
    isIndexed = defaultIsIndexed,
    canStand = defaultCanStand,
    floorAt = defaultFloorAt,
    getFloorBounds = defaultGetFloorBounds,
    moveFloor = defaultMoveFloor,
    regionAt = defaultRegionAt,
    findStandableOffset = defaultFindStandableOffset,
    npcs = npcDefs,
    benches: providedBenches = null,
    spots: providedSpots = null,
    pathfinder: providedPathfinder = null,
    pathfinderOptions = DEFAULT_PATHFINDER_OPTIONS,
    planBudgetPerFrame = DEFAULT_PLAN_BUDGET_PER_FRAME,
    planTimeBudgetMs = DEFAULT_PLAN_TIME_BUDGET_MS,
  } = options;

  const agents = [];
  const agentsById = new Map();
  const musicalAgents = [];
  const seatedAgents = [];
  const benchList = providedBenches ?? defaultBenches;
  const benchById = new Map();
  if (Array.isArray(benchList)) {
    for (let i = 0; i < benchList.length; i++) {
      const b = benchList[i];
      if (b && typeof b.id === 'string' && b.id.length > 0) {
        benchById.set(b.id, b);
      }
    }
  }
  const regionLookupScratch = { regionName: '' };
  let alebrijeCooldown = 0;

  function syncAgentRegion(agent) {
    const region = regionAt(agent.x, agent.north, agent.floor);
    const regionName = region?.[0] ?? '';
    if (regionName !== agent.regionName) {
      agent.regionName = regionName;
      regionLookupScratch.regionName = regionName;
      agent.enclosed = isEnclosedLocation(regionLookupScratch);
    }
  }
  let disposed = false;
  const assets = createNpcAssets();
  const batcher = createInstancedBatcher(scene, { colorMaterial: assets.coatMat });
  const getBucketIndex = (geo, mat) => batcher.registerBucket(geo, mat);

  function findNearestSpotYaw(x, north, floor) {
    let bestYaw = null;
    let bestDistSq = 400;
    for (const s of providedSpots ?? defaultSpots) {
      if (abs((s.floor ?? 0) - floor) > 1.6) continue;
      const dx = s.x - x;
      const dn = s.north - north;
      const dSq = dx * dx + dn * dn;
      if (dSq >= 0.1225 && dSq <= bestDistSq) {
        bestDistSq = dSq;
        bestYaw = -atan2(dx, dn);
      }
    }
    return bestYaw;
  }

  for (let i = 0; i < npcs.length; i++) {
    const def = npcs[i];
    const { pieces, hasArticulatedProp, hasArmLProp, hasArmRProp } = buildNpcDescriptors(
      def,
      getBucketIndex,
      assets,
    );
    const start = def.path[0] ?? [0, 0, def.floor];
    const isMoving = canMoveDef(def);
    const explicitFacingYaw = Number.isFinite(def.facingYaw)
      ? shortestAngleDiff(def.facingYaw, 0)
      : null;
    const initialBaseYaw = isMoving
      ? 0
      : (explicitFacingYaw ?? findNearestSpotYaw(start[0], start[1], start[2]) ?? 0);

    let seatBench = null;
    let seatSlotPoses = null;
    let seatSlotIndex = -1;
    let seatPose = null;
    let seatedLegPitch = 0;
    let seatedKneePitch = 0;
    if (!isMoving && typeof def.seatBenchId === 'string' && def.seatBenchId.length > 0) {
      const candidateBench = benchById.get(def.seatBenchId);
      if (
        candidateBench &&
        abs((candidateBench.floor ?? 0) - start[2]) <= SEAT_BENCH_MAX_VERTICAL &&
        hypot((candidateBench.x ?? 0) - start[0], (candidateBench.north ?? 0) - start[1]) <=
          SEAT_BENCH_MAX_HORIZONTAL
      ) {
        const meta = getBenchSeatMetadata(candidateBench);
        seatSlotPoses = meta.slotOffsets.map((_, idx) => computeBenchSlotPose(candidateBench, idx));
        seatSlotIndex =
          Number.isInteger(def.seatSlotIndex) &&
          def.seatSlotIndex >= 0 &&
          def.seatSlotIndex < seatSlotPoses.length
            ? def.seatSlotIndex
            : 0;
        seatBench = candidateBench;
        seatPose = seatSlotPoses[seatSlotIndex];
        const angles = computeSeatedLegAngles(seatPose.sitDrop);
        seatedLegPitch = angles.legPitch;
        seatedKneePitch = angles.kneePitch;
      }
    }

    const standingNameplateY = assets.hatNameplateY[def.hat] ?? BASE_NAMEPLATE_Y;

    const label = document.createElement('span');
    label.className = 'npc-tag';
    label.setAttribute?.('aria-hidden', 'true');
    label.setAttribute?.('data-met', 'false');
    const isMusical = isMusicalPerformer(def);
    const loc = localizeNpc(def);
    const initialLabelText = `${isMusical ? '♪ ' : ''}${loc.name} · ${loc.role}`;
    let labelText = null;
    if (typeof label.append === 'function') {
      labelText = document.createElement('span');
      labelText.className = 'npc-tag-text';
      labelText.textContent = initialLabelText;
      label.append(labelText);
    } else {
      label.textContent = initialLabelText;
    }
    label.style.setProperty('--avatar-color', def.color);
    label.hidden = true;
    namesContainer.append(label);

    const agent = {
      id: def.id,
      def,
      pieces,
      hasAccordion: def.prop === 'accordion',
      hasArticulatedProp,
      hasArmLProp,
      hasArmRProp,
      waveSide: !hasArmRProp ? 1 : !hasArmLProp && !hasArticulatedProp ? -1 : 0,
      hasInstrument: INSTRUMENT_PROPS.has(def.prop),
      standingNameplateY,
      nameplateY: seatPose ? standingNameplateY - seatPose.sitDrop : standingNameplateY,
      coatColor: new THREE.Color(def.color),
      label,
      labelText,
      met: false,
      restoredMet: false,
      _talked: false,
      isMusical,
      isMoving,
      seg: 0,
      segT: 0,
      stride: i * 1.37,
      rhythmPhase: i * 1.37,
      rhythmTempo: 0,
      ensembleId: null,
      ensembleCentroid: null,
      regionName: '',
      enclosed: false,
      sparkGroup: -1,
      waveTimer: 0,
      talkTimer: 0,
      tY: 0,
      dwellTimer: 0,
      yieldTimer: 0,
      yieldCooldown: 0,
      yieldYaw: 0,
      greetTimer: 0,
      greetCooldown: 0,
      greetYaw: 0,
      listenTimer: 0,
      listenCooldown: 0,
      listenTargetYaw: 0,
      listenGesture: 0,
      reactTimer: 0,
      reactCooldown: 0,
      reactYaw: 0,
      reactPitch: 0,
      reactionBadge: '',
      reactionBadgeTimer: 0,
      reactionBadgeDuration: 0,
      reactionEl: null,
      reactionHidden: true,
      phrasePulse: 0,
      headYaw: 0,
      headPitch: 0,
      lineCursor: 0,
      homeX: start[0],
      homeNorth: start[1],
      homeFloor: start[2],
      homeBaseYaw: initialBaseYaw,
      seatBench,
      seatBenchId: seatBench ? seatBench.id : null,
      seatSlotIndex,
      activeSeatSlotIndex: seatSlotIndex,
      targetSeatSlotIndex: seatSlotIndex,
      seatSlotPoses,
      seatPose,
      seatState: seatPose ? 'seated' : 'none',
      sitting: Boolean(seatPose),
      sitBlend: seatPose ? 1 : 0,
      sitDrop: seatPose ? seatPose.sitDrop : 0,
      seatedLegPitch,
      seatedKneePitch,
      x: seatPose ? seatPose.x : start[0],
      north: seatPose ? seatPose.north : start[1],
      floor: seatPose ? seatPose.floor : start[2],
      baseYaw: seatPose ? seatPose.angle : initialBaseYaw,
      yaw: seatPose ? seatPose.angle : initialBaseYaw,
      snappedPath: null,
      segPolylines: null,
      blendT: 1,
      bDur: 0.3,
      bX: 0,
      bN: 0,
      bF: 0,
    };
    agents.push(agent);
    agentsById.set(agent.id, agent);
    if (seatPose) {
      seatedAgents.push(agent);
    }
    syncAgentRegion(agent);
    if (isMusical) {
      musicalAgents.push(agent);
    }
  }

  // Cluster co-located musical NPCs within 12m by path centroid on the same floor and matching
  // enclosure state (requiring identical region names when enclosed) so each ensemble shares a
  // synchronized rhythmPhase and rhythmTempo without bleeding across indoor boundaries.
  const musicalCentroids = musicalAgents.map((a) => computePathCentroid(a.def));
  const musicalCentroidRegions = musicalCentroids.map((c) => {
    const regionName = regionAt(c[0], c[1], c[2])?.[0] ?? '';
    regionLookupScratch.regionName = regionName;
    return { regionName, enclosed: isEnclosedLocation(regionLookupScratch) };
  });
  const visitedMusical = new Uint8Array(musicalAgents.length);
  for (let i = 0; i < musicalAgents.length; i++) {
    if (visitedMusical[i]) continue;
    visitedMusical[i] = 1;
    const cluster = [i];
    for (let head = 0; head < cluster.length; head++) {
      const currIdx = cluster[head];
      const currC = musicalCentroids[currIdx];
      const currSpace = musicalCentroidRegions[currIdx];
      for (let j = 0; j < musicalAgents.length; j++) {
        if (visitedMusical[j]) continue;
        const candSpace = musicalCentroidRegions[j];
        if (
          !enclosuresMatch(
            currSpace.enclosed,
            currSpace.regionName,
            candSpace.enclosed,
            candSpace.regionName,
          )
        ) {
          continue;
        }
        const candC = musicalCentroids[j];
        const dx = currC[0] - candC[0];
        const dn = currC[1] - candC[1];
        if (
          abs(currC[2] - candC[2]) <= ENSEMBLE_FLOOR_TOL &&
          dx * dx + dn * dn <= ENSEMBLE_DIST_SQ
        ) {
          visitedMusical[j] = 1;
          cluster.push(j);
        }
      }
    }
    if (cluster.length >= 2) {
      const basePhase = musicalAgents[cluster[0]].rhythmPhase;
      const ensembleId = `ensemble-${musicalAgents[cluster[0]].id}`;
      let cx = 0;
      let cn = 0;
      let cf = 0;
      for (const idx of cluster) {
        const c = musicalCentroids[idx];
        cx += c[0];
        cn += c[1];
        cf += c[2];
      }
      const inv = 1 / cluster.length;
      const ensembleCentroid = Object.freeze({
        x: cx * inv,
        north: cn * inv,
        floor: cf * inv,
      });
      for (const idx of cluster) {
        const member = musicalAgents[idx];
        member.rhythmPhase = basePhase;
        member.rhythmTempo = ENSEMBLE_TEMPO;
        member.ensembleId = ensembleId;
        member.ensembleCentroid = ensembleCentroid;
      }
    }
  }

  // Partition musical NPCs so stationary musicians occupy indices 0..43 (static, never re-uploaded)
  // and moving musicians occupy indices 44..99 (uploaded via a single 672-byte subrange).
  const stationaryMusical = [];
  const movingMusical = [];
  for (const a of musicalAgents) {
    if (canMoveDef(a.def)) movingMusical.push(a);
    else stationaryMusical.push(a);
  }
  const orderedMusical = [...stationaryMusical, ...movingMusical];

  // Assign each musical NPC a static sparkle pulse group index:
  // ensemble members share a group index; solo musicians each receive their own index.
  const ensembleSparkGroups = new Map();
  let sparkGroupCount = 0;
  for (let m = 0; m < orderedMusical.length; m++) {
    const a = orderedMusical[m];
    if (a.ensembleId) {
      let groupIdx = ensembleSparkGroups.get(a.ensembleId);
      if (groupIdx === undefined) {
        groupIdx =
          sparkGroupCount < SPARK_PULSE_GROUP_COUNT
            ? sparkGroupCount++
            : SPARK_PULSE_GROUP_COUNT - 1;
        ensembleSparkGroups.set(a.ensembleId, groupIdx);
      }
      a.sparkGroup = groupIdx;
    } else {
      a.sparkGroup =
        sparkGroupCount < SPARK_PULSE_GROUP_COUNT ? sparkGroupCount++ : SPARK_PULSE_GROUP_COUNT - 1;
    }
  }

  // Allocate one InstancedMesh per (geometry, material) bucket
  batcher.allocate(1);

  // Floating glowing musical-sparkle particles rising softly above active musician NPCs!
  const sparksPerMusician = 4;
  const sparkCount = max(1, orderedMusical.length * sparksPerMusician);
  const sparkPos = new Float32Array(sparkCount * 3);
  const sparkCol = new Float32Array(sparkCount * 3);
  // aSpark: x = phaseOffset, y = angleOffset, z = static pulse group index
  const sparkParams = new Float32Array(sparkCount * 3);
  const sparkPalette = [0xffd452, 0xff5ae8, 0x45fff4, 0xff9d42].map((c) => new THREE.Color(c));
  if (!orderedMusical.length) sparkPos[1] = -9999;
  syncSparkAnchors(orderedMusical, 0);
  for (let m = 0; m < orderedMusical.length; m++) {
    const groupIdx = orderedMusical[m].sparkGroup;
    for (let k = 0; k < sparksPerMusician; k++) {
      const idx = m * sparksPerMusician + k;
      const c = sparkPalette[idx & 3];
      const o = idx * 3;
      sparkCol[o] = c.r * 1.7;
      sparkCol[o + 1] = c.g * 1.7;
      sparkCol[o + 2] = c.b * 1.7;
      sparkParams[o] = m * 0.43 + k / sparksPerMusician;
      sparkParams[o + 1] = k * 1.7;
      sparkParams[o + 2] = groupIdx;
    }
  }
  const sparkGeo = new THREE.BufferGeometry();
  const sparkPosAttr = new THREE.BufferAttribute(sparkPos, 3);
  sparkGeo.setAttribute('position', sparkPosAttr);
  sparkGeo.setAttribute('color', new THREE.BufferAttribute(sparkCol, 3));
  sparkGeo.setAttribute('aSpark', new THREE.BufferAttribute(sparkParams, 3));
  if (orderedMusical.length > 0) {
    const sparkIndices = new Uint16Array(sparkCount);
    for (let k = 0; k < sparksPerMusician; k++) {
      for (let m = 0; m < orderedMusical.length; m++) {
        sparkIndices[k * orderedMusical.length + m] = m * sparksPerMusician + k;
      }
    }
    sparkGeo.setIndex(new THREE.BufferAttribute(sparkIndices, 1));
  }
  const BASE_SPARK_SIZE = 0.24;
  const sparkMat = createParticleShaderMaterial({
    size: BASE_SPARK_SIZE,
    opacity: 0.88,
    extraUniforms: {
      uGroupPulse: { value: new Float32Array(SPARK_PULSE_GROUP_COUNT) },
    },
    vertexShader: buildParticleVertexShader({
      attributes: 'attribute vec3 aSpark;',
      uniforms: `uniform float uGroupPulse[${SPARK_PULSE_GROUP_COUNT}];`,
      sizeExpression: '(uSize * sparkSizeScale)',
      body: /* glsl */ `float phase=fract(uTime*0.65+aSpark.x);float angle=phase*10.995574287564276+aSpark.y;float rad=0.25+phase*0.42;vec3 p=position+vec3(cos(angle)*rad,1.45+phase*1.35,sin(angle)*rad);int groupIdx=int(clamp(floor(aSpark.z+0.5),0.0,${SPARK_PULSE_GROUP_COUNT - 1}.0));float sparkSizeScale=1.0+uGroupPulse[groupIdx]*0.55;`,
    }),
  });
  const sparkGroupPulse = sparkMat.uniforms.uGroupPulse.value;
  const musicSparks = new THREE.Points(sparkGeo, sparkMat);
  musicSparks.frustumCulled = false;
  musicSparks.visible = orderedMusical.length > 0;
  scene.add(musicSparks);

  const movingStartVertex = stationaryMusical.length * sparksPerMusician;
  const movingStartFloat = movingStartVertex * 3;
  const movingFloatCount = movingMusical.length * sparksPerMusician * 3;
  let sparkPosUploaded = false;
  let stationaryMusicalDirty = false;
  let lastEmoteReaction = null;

  function resolveNpcEmoteBadge(emote, emojiProfile) {
    if (typeof emote !== 'string') return '';
    if (Object.hasOwn(NAMED_EMOTE_EMOJIS, emote)) return NAMED_EMOTE_EMOJIS[emote];
    if (emojiProfile) return emote;
    return '';
  }

  function setReactionBadge(agent, badge, duration) {
    const clean = typeof badge === 'string' ? badge.trim() : '';
    if (!clean || !(duration > 0)) return;
    agent.reactionBadge = clean;
    const nextDuration = max(agent.reactionBadgeTimer, duration);
    agent.reactionBadgeTimer = nextDuration;
    agent.reactionBadgeDuration = nextDuration;
  }

  function clearReactionBadge(agent) {
    agent.reactionBadge = '';
    agent.reactionBadgeTimer = 0;
    agent.reactionBadgeDuration = 0;
    if (agent.reactionEl && !agent.reactionHidden) {
      agent.reactionHidden = true;
      hideNameplate(agent.reactionEl);
    }
  }

  function ensureReactionEl(agent) {
    if (agent.reactionEl) return agent.reactionEl;
    const el = document.createElement('div');
    el.className = 'avatar-reaction';
    el.setAttribute?.('aria-hidden', 'true');
    el.hidden = true;
    namesContainer.append(el);
    agent.reactionEl = el;
    agent.reactionHidden = true;
    return el;
  }

  // Lazy navigation state (stays dormant while isIndexed() === false)
  let navInitialized = false;
  let navInitCursor = 0;
  let pathfinder = providedPathfinder;
  const deferredSegments = [];
  const planQueue = [];
  let planQueueCursor = 0;
  let activeSearch = null;
  const planBudget = max(1, Math.floor(planBudgetPerFrame));
  const planTimeBudget =
    Number.isFinite(planTimeBudgetMs) && planTimeBudgetMs > 0
      ? planTimeBudgetMs
      : DEFAULT_PLAN_TIME_BUDGET_MS;

  // Reusable scratch objects (zero per-frame heap allocations inside update)
  const projected = new THREE.Vector3();
  const tmpLocalMat = new THREE.Matrix4();
  const tmpEuler = new THREE.Euler(0, 0, 0, 'XYZ');
  const polySample = { x: 0, n: 0, f: 0, dx: 0, dn: 0 };
  const slotMats = Array.from({ length: SLOT_COUNT }, () => new THREE.Matrix4());
  let visitorCoords = new Float32Array(32 * 3);
  let visitorEnclosed = new Uint8Array(32);
  const visitorRegions = new Array(32).fill('');
  let visitorCount = 0;
  let seatedVisitorCoords = new Float32Array(16 * 3);
  let seatedVisitorCount = 0;

  function packSeatedVisitor(x, north, floor) {
    const cap = seatedVisitorCoords.length / 3;
    if (seatedVisitorCount >= cap) {
      const nextCoords = new Float32Array(cap * 2 * 3);
      nextCoords.set(seatedVisitorCoords);
      seatedVisitorCoords = nextCoords;
    }
    const off = seatedVisitorCount * 3;
    seatedVisitorCoords[off] = x;
    seatedVisitorCoords[off + 1] = north;
    seatedVisitorCoords[off + 2] = floor;
    seatedVisitorCount += 1;
  }

  function isSlotOccupiedByVisitor(pose) {
    for (let v = 0; v < seatedVisitorCount; v++) {
      const off = v * 3;
      if (abs(seatedVisitorCoords[off + 2] - pose.floor) > SEAT_OCCUPANCY_FLOOR_TOL) continue;
      const dx = seatedVisitorCoords[off] - pose.x;
      const dn = seatedVisitorCoords[off + 1] - pose.north;
      if (dx * dx + dn * dn <= SEAT_OCCUPANCY_RADIUS_SQ) return true;
    }
    return false;
  }

  function isSlotOccupiedByOtherNpc(benchId, slotIdx, selfAgent) {
    for (let i = 0; i < seatedAgents.length; i++) {
      const other = seatedAgents[i];
      if (other === selfAgent || other.seatBenchId !== benchId) continue;
      if (other.activeSeatSlotIndex === slotIdx || other.targetSeatSlotIndex === slotIdx) {
        return true;
      }
    }
    return false;
  }

  function findOpenSeatSlot(agent, excludeSlotIdx = -1) {
    const poses = agent.seatSlotPoses;
    if (!poses || poses.length === 0) return -1;
    const count = poses.length;
    const preferred = agent.seatSlotIndex;
    if (
      preferred >= 0 &&
      preferred < count &&
      preferred !== excludeSlotIdx &&
      !isSlotOccupiedByVisitor(poses[preferred]) &&
      !isSlotOccupiedByOtherNpc(agent.seatBenchId, preferred, agent)
    ) {
      return preferred;
    }
    // Prefer outer slots (1..count-1) before center slot 0 so players get center slot by default
    for (let idx = count - 1; idx >= 0; idx--) {
      if (idx === excludeSlotIdx || idx === preferred) continue;
      if (
        !isSlotOccupiedByVisitor(poses[idx]) &&
        !isSlotOccupiedByOtherNpc(agent.seatBenchId, idx, agent)
      ) {
        return idx;
      }
    }
    return -1;
  }

  function stepAgentToward(agent, tx, tn, tf, stepDist) {
    const dx = tx - agent.x;
    const dn = tn - agent.north;
    const df = tf - agent.floor;
    const distSq = dx * dx + dn * dn;
    if (distSq <= SEAT_ARRIVE_EPS_SQ || distSq <= stepDist * stepDist) {
      const changed = agent.x !== tx || agent.north !== tn || agent.floor !== tf;
      agent.x = tx;
      agent.north = tn;
      agent.floor = tf;
      return changed ? 2 : 1; // arrived (2 = moved & arrived, 1 = already there)
    }
    const dist = sqrt(distSq);
    const ratio = stepDist / dist;
    agent.x += dx * ratio;
    agent.north += dn * ratio;
    agent.floor += df * ratio;
    return 0; // still moving
  }

  function packVisitor(x, north, floor) {
    const cap = visitorEnclosed.length;
    if (visitorCount >= cap) {
      let nextCap = cap;
      while (nextCap <= visitorCount) nextCap *= 2;
      const nextCoords = new Float32Array(nextCap * 3);
      nextCoords.set(visitorCoords);
      visitorCoords = nextCoords;
      const nextEnclosed = new Uint8Array(nextCap);
      nextEnclosed.set(visitorEnclosed);
      visitorEnclosed = nextEnclosed;
      visitorRegions.length = nextCap;
      for (let i = cap; i < nextCap; i++) visitorRegions[i] = '';
    }
    const off = visitorCount * 3;
    visitorCoords[off] = x;
    visitorCoords[off + 1] = north;
    visitorCoords[off + 2] = floor;
    const regionName = regionAt(x, north, floor)?.[0] ?? '';
    regionLookupScratch.regionName = regionName;
    visitorRegions[visitorCount] = regionName;
    visitorEnclosed[visitorCount] = isEnclosedLocation(regionLookupScratch) ? 1 : 0;
    visitorCount += 1;
  }

  function packRemoteActor(actor) {
    if (!actor) return;
    const x = actor.x;
    const y = actor.y;
    const z = actor.z;
    if (Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z)) {
      packVisitor(x, -z, y);
      if (actor.sitting) {
        packSeatedVisitor(x, -z, y);
      }
    }
  }

  function dirClearance(x, north, floor, yaw, maxDist = 5) {
    const ux = -sin(yaw);
    const un = cos(yaw);
    let clear = 0;
    let prevX = x;
    let prevNorth = north;
    let prevFloor = floor;
    for (let d = 1.5; d <= maxDist; d += 1.75) {
      const tx = x + ux * d;
      const tn = north + un * d;
      const mf = moveFloor(prevX, prevNorth, tx, tn, prevFloor);
      if (mf === undefined || abs(mf - floor) > 1.2 || !canStand(tx, tn, mf)) break;
      clear = d;
      prevX = tx;
      prevNorth = tn;
      prevFloor = mf;
    }
    return clear;
  }

  function stepNavigationInit() {
    const deadline = performance.now() + planTimeBudget;
    let didWork = false;
    while (navInitCursor < agents.length && (!didWork || performance.now() < deadline)) {
      didWork = true;
      const a = agents[navInitCursor++];
      const rawPath = a.def.path.length > 0 ? a.def.path : [[0, 0, a.def.floor]];
      const snapped = rawPath.map((wp) => {
        const [x, n, f] = wp;
        if (canStand(x, n, f)) return [x, n, f];
        const o = findStandableOffset(x, n, f);
        return o ? [o.x, o.north, o.floor] : [x, n, f];
      });
      a.snappedPath = snapped;

      const raw0 = rawPath[0];
      const sp0 = snapped[0];
      if (a.seatBench !== null) {
        [a.homeX, a.homeNorth, a.homeFloor] = sp0;
        const { homeX: hx, homeNorth: hn, homeFloor: hf } = a;
        if (Number.isFinite(a.def.facingYaw)) {
          a.homeBaseYaw = shortestAngleDiff(a.def.facingYaw, 0);
        } else {
          const spotYaw = findNearestSpotYaw(hx, hn, hf);
          let bestYaw = spotYaw ?? 0;
          if (spotYaw === null || dirClearance(hx, hn, hf, spotYaw, 1.5) < 1.5) {
            let bestScore = -Infinity;
            for (let k = 0; k < 16; k++) {
              const yaw = (k * PI) / 8;
              const bonus = spotYaw !== null ? cos(shortestAngleDiff(yaw, spotYaw)) * 0.5 : 0;
              if (5 + bonus <= bestScore) continue;
              const clr = dirClearance(hx, hn, hf, yaw);
              if (clr < 1.5) continue;
              const score = clr + bonus;
              if (score > bestScore) {
                bestScore = score;
                bestYaw = yaw;
              }
            }
          }
          a.homeBaseYaw = shortestAngleDiff(bestYaw, 0);
        }
        if (a.seatState === 'standing-home') {
          a.baseYaw = a.homeBaseYaw;
          if (a.talkTimer <= 0 && a.greetTimer <= 0) a.yaw = a.baseYaw;
        }
        syncAgentRegion(a);
        continue;
      }

      if (
        (!a.isMoving || !(a.seg || a.segT)) &&
        a.x === raw0[0] &&
        a.north === raw0[1] &&
        a.floor === raw0[2] &&
        (sp0[0] !== a.x || sp0[1] !== a.north || sp0[2] !== a.floor)
      ) {
        [a.x, a.north, a.floor] = sp0;
        if (!a.isMoving && a.isMusical) stationaryMusicalDirty = true;
      }
      syncAgentRegion(a);
      if (!a.isMoving) {
        if (Number.isFinite(a.def.facingYaw)) {
          a.baseYaw = shortestAngleDiff(a.def.facingYaw, 0);
        } else {
          const { x, north, floor } = a;
          const spotYaw = findNearestSpotYaw(x, north, floor);
          let bestYaw = spotYaw ?? 0;
          if (spotYaw === null || dirClearance(x, north, floor, spotYaw, 1.5) < 1.5) {
            let bestScore = -Infinity;
            for (let k = 0; k < 16; k++) {
              const yaw = (k * PI) / 8;
              const bonus = spotYaw !== null ? cos(shortestAngleDiff(yaw, spotYaw)) * 0.5 : 0;
              if (5 + bonus <= bestScore) continue;
              const clr = dirClearance(x, north, floor, yaw);
              if (clr < 1.5) continue;
              const score = clr + bonus;
              if (score > bestScore) {
                bestScore = score;
                bestYaw = yaw;
              }
            }
          }
          a.baseYaw = shortestAngleDiff(bestYaw, 0);
        }
        if (a.talkTimer <= 0 && a.greetTimer <= 0) a.yaw = a.baseYaw;
        continue;
      }

      a.segPolylines = new Array(snapped.length).fill(null);

      // Prioritize each moving agent's active segment first, then queue remaining segments.
      // For 2-waypoint back-and-forth NPCs, defer segment 1 until segment 0 resolves so it can
      // reuse the verified reversed polyline without running a duplicate A* search.
      const activeSeg = a.seg % snapped.length;
      planQueue.push([a, activeSeg]);
      if (snapped.length > 2) {
        for (let s = 0; s < snapped.length; s++) {
          if (s !== activeSeg) deferredSegments.push([a, s]);
        }
      }
    }

    if (navInitCursor >= agents.length && deferredSegments.length > 0) {
      for (let i = 0; i < deferredSegments.length; i++) {
        planQueue.push(deferredSegments[i]);
      }
      deferredSegments.length = 0;
    }
  }

  function toPolyline(p0, p1, found) {
    return buildPolyline(
      found?.length ? [p0, ...found.map((pt) => [pt.x, pt.north, pt.floor])] : [p0, p1],
    );
  }

  function reverseVerifiedPolyline(poly) {
    const src = poly.points;
    const len = src.length;
    const rev = [src[len - 1]];
    for (let k = 1; k < len; k++) {
      const prev = rev[k - 1];
      const target = src[len - 1 - k];
      const nextFloor = moveFloor(prev[0], prev[1], target[0], target[1], prev[2]);
      if (nextFloor === undefined || abs(nextFloor - target[2]) > FLOOR_MATCH_TOLERANCE) {
        return null;
      }
      rev.push(k === len - 1 ? target : [target[0], target[1], nextFloor]);
    }
    return buildPolyline(rev);
  }

  function applyPoly(a, seg, poly) {
    a.segPolylines[seg] = poly;
    if (a.seg % a.snappedPath.length !== seg) return;
    samplePolyline(poly, a.segT, polySample);
    const dist = hypot(polySample.x - a.x, polySample.n - a.north);
    if (dist > BLEND_THRESHOLD || abs(polySample.f - a.floor) > BLEND_THRESHOLD) {
      a.bX = a.x;
      a.bN = a.north;
      a.bF = a.floor;
      a.blendT = 0;
      a.bDur = clamp(dist / max(0.5, a.def.speed), MIN_BLEND_DURATION, MAX_BLEND_DURATION);
    }
  }

  function finalizeSeg(a, seg, poly) {
    applyPoly(a, seg, poly);
    if (a.snappedPath.length === 2) {
      const other = 1 - seg;
      if (a.segPolylines[other] === null) {
        const rev = reverseVerifiedPolyline(poly);
        if (rev) applyPoly(a, other, rev);
        else planQueue.push([a, other]);
      }
    }
  }

  function processPlanQueue() {
    const deadline = performance.now() + planTimeBudget;
    let blockedPlanned = 0;
    let didWork = false;

    if (activeSearch !== null) {
      didWork = true;
      const res = activeSearch[4].step(deadline);
      if (!res.done) return;
      const [a, seg, p0, p1] = activeSearch;
      activeSearch = null;
      blockedPlanned += 1;
      finalizeSeg(a, seg, toPolyline(p0, p1, res.path));
    }

    while (
      planQueueCursor < planQueue.length &&
      blockedPlanned < planBudget &&
      (!didWork || performance.now() < deadline)
    ) {
      const [a, seg] = planQueue[planQueueCursor++];
      if (a.segPolylines[seg] !== null) continue;
      didWork = true;

      const snapped = a.snappedPath;
      const p0 = snapped[seg];
      const p1 = snapped[(seg + 1) % snapped.length];
      const directFloor = moveFloor(p0[0], p0[1], p1[0], p1[1], p0[2]);
      if (directFloor !== undefined && abs(directFloor - p1[2]) <= FLOOR_MATCH_TOLERANCE) {
        finalizeSeg(a, seg, buildPolyline([p0, p1]));
        continue;
      }

      const startPt = { x: p0[0], north: p0[1], floor: p0[2] };
      const goalPt = { x: p1[0], north: p1[1], floor: p1[2] };
      const opts = { skipDirectCheck: true };
      let found;
      if (typeof pathfinder.createPathSearch === 'function') {
        const search = pathfinder.createPathSearch(startPt, goalPt, opts);
        const res = search.step(deadline);
        if (!res.done) {
          activeSearch = [a, seg, p0, p1, search];
          return;
        }
        found = res.path;
      } else {
        found = pathfinder.findPath(startPt, goalPt, opts);
      }
      blockedPlanned += 1;
      finalizeSeg(a, seg, toPolyline(p0, p1, found));
    }

    if (activeSearch === null && planQueueCursor >= planQueue.length && planQueue.length > 0) {
      planQueue.length = 0;
      planQueueCursor = 0;
    }
  }

  function syncSparkAnchors(list, startFloat) {
    for (let m = 0; m < list.length; m++) {
      const a = list[m];
      const base = startFloat + m * sparksPerMusician * 3;
      for (let k = 0; k < sparksPerMusician; k++) {
        const off = base + k * 3;
        sparkPos[off] = a.x;
        sparkPos[off + 1] = a.floor;
        sparkPos[off + 2] = -a.north;
      }
    }
  }

  function update(
    time,
    dt,
    camera,
    frameW,
    frameH,
    player = null,
    interactionDt = dt,
    remoteActors = null,
    localPlayerSitting = Boolean(player?.sitting),
  ) {
    if (disposed) return;
    batcher.beginFrame(camera);
    beginNameplateFrame();
    let movingMusicalMoved = false;
    const interactDt = Number.isFinite(interactionDt) && interactionDt > 0 ? interactionDt : 0;

    visitorCount = 0;
    seatedVisitorCount = 0;
    if (dt > 0) {
      if (
        player !== null &&
        player !== undefined &&
        Number.isFinite(player.x) &&
        Number.isFinite(player.north) &&
        Number.isFinite(player.floor)
      ) {
        packVisitor(player.x, player.north, player.floor);
        if (localPlayerSitting) {
          packSeatedVisitor(player.x, player.north, player.floor);
        }
      }
      if (
        remoteActors &&
        typeof remoteActors.forEach === 'function' &&
        (remoteActors.size === undefined || remoteActors.size > 0)
      ) {
        remoteActors.forEach(packRemoteActor);
      }
    }

    if (!navInitialized && isIndexed()) {
      navInitialized = true;
      if (!pathfinder) {
        pathfinder = createLocalPathfinder({
          floorAt,
          canStand,
          moveFloor,
          getFloorBounds,
          ...pathfinderOptions,
        });
      }
      if (navInitCursor < agents.length) {
        stepNavigationInit();
      }
    } else if (navInitialized && navInitCursor < agents.length) {
      stepNavigationInit();
    } else if (navInitialized && (activeSearch !== null || planQueueCursor < planQueue.length)) {
      processPlanQueue();
    }

    try {
      // Phase 1: Advance timers, movement, waypoint dwells, and synchronized stride phases
      if (interactDt > 0) {
        for (let g = 0; g < sparkGroupCount; g++) {
          if (sparkGroupPulse[g] > 0) {
            sparkGroupPulse[g] = decTimer(sparkGroupPulse[g], interactDt * 2.2);
          }
        }
      }
      for (let i = 0; i < agents.length; i++) {
        const a = agents[i];
        let moving = 0;

        if (a.listenTimer > 0 && (a.talkTimer > 0 || a.reactTimer > 0 || a.yieldTimer > 0)) {
          a.listenTimer = 0;
        }
        if (interactDt > 0) {
          a.talkTimer = decTimer(a.talkTimer, interactDt);
          a.waveTimer = decTimer(a.waveTimer, interactDt);
          a.greetTimer = decTimer(a.greetTimer, interactDt);
          a.greetCooldown = decTimer(a.greetCooldown, interactDt);
          a.reactTimer = decTimer(a.reactTimer, interactDt);
          a.reactCooldown = decTimer(a.reactCooldown, interactDt);
          if (a.reactionBadgeTimer > 0) {
            a.reactionBadgeTimer = decTimer(a.reactionBadgeTimer, interactDt);
            if (a.reactionBadgeTimer <= 0) {
              a.reactionBadge = '';
              a.reactionBadgeDuration = 0;
            }
          }
          a.phrasePulse = decTimer(a.phrasePulse, interactDt * 2.2);
        }
        if (dt > 0) {
          a.yieldCooldown = decTimer(a.yieldCooldown, dt);
          a.listenCooldown = decTimer(a.listenCooldown, dt);
        }
        if (a.isMusical && a.sparkGroup >= 0 && a.phrasePulse > sparkGroupPulse[a.sparkGroup]) {
          sparkGroupPulse[a.sparkGroup] = a.phrasePulse;
        }

        // Always advance unpaused moving NPCs so nearbyNpcs() and cocoAudio.update() read accurate positions
        if (canMoveDef(a.def) && a.talkTimer <= 0 && a.greetTimer <= 0 && a.reactTimer <= 0) {
          if (a.dwellTimer > 0) {
            if (dt > 0) a.dwellTimer = decTimer(a.dwellTimer, dt);
          } else if (dt > 0) {
            let yielding = false;
            if (a.yieldTimer > 0) {
              let bestSq = Infinity;
              let bestDx = 0;
              let bestDn = 0;
              for (let v = 0; v < visitorCount; v++) {
                const off = v * 3;
                if (abs(visitorCoords[off + 2] - a.floor) > YIELD_FLOOR_TOL) continue;
                if (
                  !enclosuresMatch(a.enclosed, a.regionName, visitorEnclosed[v], visitorRegions[v])
                ) {
                  continue;
                }
                const pdx = visitorCoords[off] - a.x;
                const pdn = visitorCoords[off + 1] - a.north;
                const pdSq = pdx * pdx + pdn * pdn;
                if (pdSq <= YIELD_EXIT_DIST_SQ && pdSq < bestSq) {
                  bestSq = pdSq;
                  bestDx = pdx;
                  bestDn = pdn;
                }
              }
              if (bestSq === Infinity) {
                a.yieldTimer = 0;
              } else {
                a.yieldTimer = decTimer(a.yieldTimer, dt);
                if (a.yieldTimer <= 0) {
                  a.yieldCooldown = YIELD_COOLDOWN;
                } else {
                  if (bestSq > 1e-6) a.yieldYaw = -atan2(bestDx, bestDn);
                  yielding = true;
                }
              }
            } else if (visitorCount > 0 && a.yieldCooldown <= 0) {
              let bestSq = Infinity;
              let bestYaw = a.yaw;
              for (let v = 0; v < visitorCount; v++) {
                const off = v * 3;
                if (abs(visitorCoords[off + 2] - a.floor) > YIELD_FLOOR_TOL) continue;
                if (
                  !enclosuresMatch(a.enclosed, a.regionName, visitorEnclosed[v], visitorRegions[v])
                ) {
                  continue;
                }
                const pdx = visitorCoords[off] - a.x;
                const pdn = visitorCoords[off + 1] - a.north;
                const pdSq = pdx * pdx + pdn * pdn;
                if (pdSq <= YIELD_CONE_DIST_SQ && pdSq < bestSq) {
                  const toVisitorYaw = pdSq > 1e-6 ? -atan2(pdx, pdn) : a.yaw;
                  const relYaw = shortestAngleDiff(toVisitorYaw, a.yaw);
                  if (pdSq <= YIELD_NEAR_DIST_SQ || abs(relYaw) <= YIELD_CONE_HALF_ANGLE) {
                    bestSq = pdSq;
                    bestYaw = toVisitorYaw;
                  }
                }
              }
              if (bestSq < Infinity) {
                a.yieldTimer = YIELD_DURATION;
                a.yieldYaw = bestYaw;
                yielding = true;
              }
            }

            if (yielding) {
              if (a.listenTimer > 0) {
                a.listenTimer = 0;
                if (a.reactionBadge === '🎵' || a.reactionBadge === '👏') {
                  clearReactionBadge(a);
                }
              }
            } else if (a.listenTimer > 0) {
              a.listenTimer = decTimer(a.listenTimer, dt);
            } else {
              const prevX = a.x;
              const prevNorth = a.north;
              const prevFloor = a.floor;
              const activePath = a.snappedPath ?? a.def.path;
              const segCount = activePath.length;
              const polylines = a.segPolylines;

              let curPoly = polylines ? polylines[a.seg % segCount] : null;
              let segDist;
              if (curPoly) {
                segDist = curPoly.d;
              } else {
                const p0 = activePath[a.seg % segCount];
                const p1 = activePath[(a.seg + 1) % segCount];
                segDist = max(0.01, hypot(p1[0] - p0[0], p1[1] - p0[1]));
              }

              a.segT += (a.def.speed * dt) / segDist;
              let wrappedWaypoint = false;
              if (a.segT >= 1) {
                a.seg = (a.seg + 1) % segCount;
                a.segT = 0;
                curPoly = polylines ? polylines[a.seg % segCount] : null;
                a.dwellTimer = 1.0 + ((i * 7 + a.seg * 13) % 5) * 0.35;
                wrappedWaypoint = true;
              }

              let targetX;
              let targetNorth;
              let targetFloor;
              let dirX;
              let dirNorth;

              if (curPoly) {
                samplePolyline(curPoly, a.segT, polySample);
                ({
                  x: targetX,
                  n: targetNorth,
                  f: targetFloor,
                  dx: dirX,
                  dn: dirNorth,
                } = polySample);
              } else {
                const q0 = activePath[a.seg % segCount];
                const q1 = activePath[(a.seg + 1) % segCount];
                dirX = q1[0] - q0[0];
                dirNorth = q1[1] - q0[1];
                targetX = q0[0] + dirX * a.segT;
                targetNorth = q0[1] + dirNorth * a.segT;
                targetFloor = q0[2] + (q1[2] - q0[2]) * a.segT;
              }

              if (a.blendT < 1) {
                a.blendT = min(1, a.blendT + dt / a.bDur);
                const s = a.blendT * a.blendT * (3 - 2 * a.blendT);
                a.x = a.bX + (targetX - a.bX) * s;
                a.north = a.bN + (targetNorth - a.bN) * s;
                a.floor = a.bF + (targetFloor - a.bF) * s;
              } else {
                a.x = targetX;
                a.north = targetNorth;
                a.floor = targetFloor;
              }

              if (navInitialized && a.blendT >= 1) {
                const groundedFloor = floorAt(a.x, a.north, a.floor);
                if (groundedFloor !== undefined) {
                  a.floor = groundedFloor;
                }
              }

              if (a.x !== prevX || a.north !== prevNorth || a.floor !== prevFloor) {
                syncAgentRegion(a);
                if (a.isMusical) movingMusicalMoved = true;
              }

              const moveDx = a.x - prevX;
              const moveDn = a.north - prevNorth;
              const goalYaw =
                moveDx * moveDx + moveDn * moveDn > 1e-8
                  ? -atan2(moveDx, moveDn)
                  : -atan2(dirX, dirNorth);
              a.yaw += shortestAngleDiff(goalYaw, a.yaw) * min(1, dt * 8);
              if (!wrappedWaypoint) moving = 1;
            }
          } else if (a.yieldTimer <= 0 && a.listenTimer <= 0) {
            moving = 1;
          }
        }

        if (dt > 0) {
          const strideRate = moving ? 7.5 : a.isMusical ? 4.8 : 3.2;
          a.stride += dt * strideRate;
          if (a.isMusical) {
            a.rhythmPhase += dt * (a.rhythmTempo > 0 ? a.rhythmTempo : ENSEMBLE_TEMPO);
          } else if (a.listenTimer > 0) {
            a.rhythmPhase += dt * ENSEMBLE_TEMPO;
          }
        }
      }

      // Phase 1.25: Seated NPC slot priority yield & return
      if (dt > 0 && seatedAgents.length > 0) {
        const moveStep = dt * SEAT_MOVE_SPEED;
        const sitStep = dt * SIT_BLEND_SPEED;
        for (let i = 0; i < seatedAgents.length; i++) {
          const a = seatedAgents[i];
          const prevX = a.x;
          const prevNorth = a.north;
          const prevFloor = a.floor;

          if (a.seatState === 'seated') {
            if (seatedVisitorCount > 0 && a.seatPose && isSlotOccupiedByVisitor(a.seatPose)) {
              const altSlot = findOpenSeatSlot(a, a.activeSeatSlotIndex);
              if (altSlot >= 0) {
                a.targetSeatSlotIndex = altSlot;
                a.seatState = 'yielding-to-slot';
              } else {
                a.targetSeatSlotIndex = -1;
                a.seatState = 'yielding-to-home';
              }
              a.sitting = false;
              a.sitBlend = max(0, a.sitBlend - sitStep);
            } else if (a.sitBlend < 1) {
              a.sitBlend = min(1, a.sitBlend + sitStep);
            }
          } else if (a.seatState === 'yielding-to-slot') {
            a.sitBlend = max(0, a.sitBlend - sitStep);
            const targetPose = a.seatSlotPoses[a.targetSeatSlotIndex];
            if (!targetPose || isSlotOccupiedByVisitor(targetPose)) {
              a.targetSeatSlotIndex = -1;
              a.seatState = 'yielding-to-home';
            } else if (a.sitBlend <= 0.35) {
              const status = stepAgentToward(
                a,
                targetPose.x,
                targetPose.north,
                targetPose.floor,
                moveStep,
              );
              if (status > 0) {
                a.activeSeatSlotIndex = a.targetSeatSlotIndex;
                a.seatPose = targetPose;
                a.baseYaw = targetPose.angle;
                a.sitting = true;
                a.seatState = 'seated';
              }
            }
          } else if (a.seatState === 'yielding-to-home') {
            a.sitBlend = max(0, a.sitBlend - sitStep);
            a.baseYaw = a.homeBaseYaw;
            const status = stepAgentToward(a, a.homeX, a.homeNorth, a.homeFloor, moveStep);
            if (status > 0 && a.sitBlend <= 0) {
              a.activeSeatSlotIndex = -1;
              a.seatState = 'standing-home';
            }
          } else if (a.seatState === 'standing-home') {
            a.sitBlend = 0;
            a.sitting = false;
            const openSlot = findOpenSeatSlot(a, -1);
            if (openSlot >= 0) {
              a.targetSeatSlotIndex = openSlot;
              a.seatState = 'returning-to-seat';
            }
          } else if (a.seatState === 'returning-to-seat') {
            a.sitBlend = 0;
            const targetPose = a.seatSlotPoses[a.targetSeatSlotIndex];
            if (
              !targetPose ||
              isSlotOccupiedByVisitor(targetPose) ||
              isSlotOccupiedByOtherNpc(a.seatBenchId, a.targetSeatSlotIndex, a)
            ) {
              a.targetSeatSlotIndex = -1;
              a.seatState = 'yielding-to-home';
            } else {
              const status = stepAgentToward(
                a,
                targetPose.x,
                targetPose.north,
                targetPose.floor,
                moveStep,
              );
              if (status > 0) {
                a.activeSeatSlotIndex = a.targetSeatSlotIndex;
                a.seatPose = targetPose;
                a.baseYaw = targetPose.angle;
                a.sitting = true;
                a.seatState = 'seated';
              }
            }
          }

          a.nameplateY = a.standingNameplateY - a.sitDrop * a.sitBlend;
          if (a.x !== prevX || a.north !== prevNorth || a.floor !== prevFloor) {
            syncAgentRegion(a);
            if (a.isMusical) stationaryMusicalDirty = true;
          }
        }
      }

      // Phase 1.5: Lightweight peer-greeting scan on active simulation ticks
      if (dt > 0) {
        for (let i = 0; i < agents.length; i++) {
          const a = agents[i];
          if (a.isMusical || isBusy(a)) continue;
          for (let j = i + 1; j < agents.length; j++) {
            const b = agents[j];
            if (b.isMusical || isBusy(b) || (!a.isMoving && !b.isMoving)) continue;
            if (abs(a.floor - b.floor) > GREET_FLOOR_TOL) continue;
            if (!enclosuresMatch(a.enclosed, a.regionName, b.enclosed, b.regionName)) continue;
            const dx = b.x - a.x;
            const dn = b.north - a.north;
            if (dx * dx + dn * dn > GREET_DIST_SQ) continue;

            a.greetTimer = b.greetTimer = GREET_DURATION;
            a.greetCooldown = b.greetCooldown = GREET_DURATION + GREET_COOLDOWN;
            a.greetYaw = -atan2(dx, dn);
            b.greetYaw = -atan2(-dx, -dn);
            a.waveTimer = max(a.waveTimer, 1.4);
            b.waveTimer = max(b.waveTimer, 1.4);
            setReactionBadge(a, '👋', GREET_DURATION);
            setReactionBadge(b, '👋', GREET_DURATION);
            a.dwellTimer = b.dwellTimer = 0;
            break;
          }
        }

        // Performer-audience listening scan for patrolling non-musical NPCs
        if (musicalAgents.length > 0) {
          for (let i = 0; i < agents.length; i++) {
            const a = agents[i];
            if (
              a.isMusical ||
              !a.isMoving ||
              a.listenTimer > 0 ||
              a.listenCooldown > 0 ||
              a.talkTimer > 0 ||
              a.greetTimer > 0 ||
              a.reactTimer > 0 ||
              a.yieldTimer > 0
            ) {
              continue;
            }
            let bestPerformer = null;
            let bestDistSq = LISTEN_DIST_SQ;
            for (let k = 0; k < musicalAgents.length; k++) {
              const m = musicalAgents[k];
              if (abs(a.floor - m.floor) > LISTEN_FLOOR_TOL) continue;
              const dx = m.x - a.x;
              const dn = m.north - a.north;
              const dSq = dx * dx + dn * dn;
              if (dSq > bestDistSq) continue;
              if (!enclosuresMatch(a.enclosed, a.regionName, m.enclosed, m.regionName)) continue;
              bestDistSq = dSq;
              bestPerformer = m;
            }
            if (bestPerformer !== null) {
              const targetX = bestPerformer.ensembleCentroid
                ? bestPerformer.ensembleCentroid.x
                : bestPerformer.x;
              const targetNorth = bestPerformer.ensembleCentroid
                ? bestPerformer.ensembleCentroid.north
                : bestPerformer.north;
              const tdx = targetX - a.x;
              const tdn = targetNorth - a.north;
              a.listenTargetYaw = tdx * tdx + tdn * tdn > 1e-6 ? -atan2(tdx, tdn) : a.yaw;
              a.listenTimer =
                LISTEN_MIN_DURATION + ((i * 7 + a.seg * 13) % 5) * LISTEN_DURATION_STEP;
              a.listenCooldown =
                LISTEN_MIN_COOLDOWN + ((i * 11 + a.seg * 5) % 5) * LISTEN_COOLDOWN_STEP;
              a.rhythmPhase = bestPerformer.rhythmPhase;
              a.dwellTimer = 0;
              a.listenGesture = (i + a.seg) & 1;
              setReactionBadge(a, a.listenGesture === 0 ? '🎵' : '👏', LISTEN_BADGE_DURATION);
            }
          }
        }
      }

      // Phase 2: Facing, head pose, culling, rig slot matrices, and nameplates
      const poseDt = dt > 0 ? dt : interactDt;
      const headLerp = poseDt > 0 ? min(1, poseDt * 10) : 0;
      const talkYawLerp = poseDt > 0 ? min(1, poseDt * 8) : 0;
      const idleYawLerp = poseDt > 0 ? min(1, poseDt * 6) : 0;

      for (let i = 0; i < agents.length; i++) {
        const a = agents[i];
        const talkT = a.talkTimer;
        const reactT = a.reactTimer;
        const greetT = a.greetTimer;
        const dwellT = a.dwellTimer;
        const yieldT = a.yieldTimer;
        const listenT = a.listenTimer;
        const canMove = canMoveDef(a.def);
        const moving =
          canMove &&
          talkT <= 0 &&
          greetT <= 0 &&
          reactT <= 0 &&
          dwellT <= 0 &&
          yieldT <= 0 &&
          listenT <= 0
            ? 1
            : 0;
        const holdingInstrument = talkT <= 0 && a.hasInstrument;
        const lockedSeated = a.sitting && a.seatPose !== null;

        if (poseDt > 0) {
          let targetHeadYaw = 0;
          let targetHeadPitch = 0;
          const waveNod =
            (holdingInstrument || a.waveSide === 0) && a.waveTimer > 0
              ? dt > 0
                ? holdingInstrument
                  ? sin(a.rhythmPhase) * 0.14
                  : sin(time * 7.0 + a.stride) * 0.12 + 0.08
                : 0.14
              : 0;
          if (talkT > 0) {
            if (lockedSeated) {
              a.yaw += shortestAngleDiff(a.baseYaw, a.yaw) * talkYawLerp;
              targetHeadYaw =
                clamp(shortestAngleDiff(a.tY, a.yaw), -0.85, 0.85) +
                (dt > 0 ? cos(time * 2.1 + a.stride) * 0.07 : 0);
            } else {
              a.yaw += shortestAngleDiff(a.tY, a.yaw) * talkYawLerp;
              targetHeadYaw =
                clamp(shortestAngleDiff(a.tY, a.yaw), -0.5, 0.5) +
                (dt > 0 ? cos(time * 2.1 + a.stride) * 0.07 : 0);
            }
            targetHeadPitch = clamp(
              (dt > 0 ? sin(time * 5.2 + a.stride + 0.4) * 0.11 + 0.06 : 0.06) + waveNod,
              -0.35,
              0.55,
            );
          } else if (reactT > 0) {
            if (lockedSeated) {
              a.yaw += shortestAngleDiff(a.baseYaw, a.yaw) * idleYawLerp;
              targetHeadYaw = clamp(shortestAngleDiff(a.reactYaw, a.yaw), -0.85, 0.85);
            } else {
              if (!moving) {
                a.yaw += shortestAngleDiff(a.reactYaw, a.yaw) * idleYawLerp;
              }
              targetHeadYaw = clamp(shortestAngleDiff(a.reactYaw, a.yaw), -0.65, 0.65);
            }
            targetHeadPitch = clamp(
              a.reactPitch + (dt > 0 ? sin(time * 4.6 + a.stride) * 0.04 : 0) + waveNod,
              -0.35,
              0.55,
            );
          } else if (greetT > 0) {
            if (lockedSeated) {
              a.yaw += shortestAngleDiff(a.baseYaw, a.yaw) * idleYawLerp;
              targetHeadYaw = clamp(shortestAngleDiff(a.greetYaw, a.yaw), -0.85, 0.85);
            } else {
              a.yaw += shortestAngleDiff(a.greetYaw, a.yaw) * idleYawLerp;
              targetHeadYaw = clamp(shortestAngleDiff(a.greetYaw, a.yaw), -0.55, 0.55);
            }
            targetHeadPitch = (dt > 0 ? sin(time * 6.0 + a.stride) * 0.12 : 0) + 0.04 + waveNod;
          } else if (listenT > 0 && dt > 0) {
            if (lockedSeated) {
              a.yaw += shortestAngleDiff(a.baseYaw, a.yaw) * idleYawLerp;
              targetHeadYaw =
                clamp(shortestAngleDiff(a.listenTargetYaw, a.yaw), -0.85, 0.85) +
                sin(a.rhythmPhase * 0.5) * 0.1;
            } else {
              a.yaw += shortestAngleDiff(a.listenTargetYaw, a.yaw) * idleYawLerp;
              targetHeadYaw =
                clamp(shortestAngleDiff(a.listenTargetYaw, a.yaw), -0.55, 0.55) +
                sin(a.rhythmPhase * 0.5) * 0.1;
            }
            targetHeadPitch = sin(a.rhythmPhase) * 0.14 + 0.04 + waveNod;
          } else if (dt > 0) {
            if (lockedSeated) {
              a.yaw += shortestAngleDiff(a.baseYaw, a.yaw) * idleYawLerp;
            } else if (yieldT > 0) {
              a.yaw += shortestAngleDiff(a.yieldYaw, a.yaw) * idleYawLerp;
            } else if (!canMove) {
              // Stationary lively musician / barista / host sways warmly around derived baseYaw!
              const swayAngle = a.isMusical
                ? sin(a.rhythmPhase * 0.25) * 0.24
                : sin(time * 0.9 + a.stride) * 0.24;
              a.yaw += shortestAngleDiff(a.baseYaw + swayAngle, a.yaw) * idleYawLerp;
            }
            let trackedVisitor = false;
            if (visitorCount > 0) {
              let bestSq = Infinity;
              let bestRelYaw = 0;
              let bestFloorDiff = 0;
              for (let v = 0; v < visitorCount; v++) {
                const off = v * 3;
                const floorDiff = visitorCoords[off + 2] - a.floor;
                if (abs(floorDiff) > 1.6) continue;
                if (
                  !enclosuresMatch(a.enclosed, a.regionName, visitorEnclosed[v], visitorRegions[v])
                ) {
                  continue;
                }
                const pdx = visitorCoords[off] - a.x;
                const pdn = visitorCoords[off + 1] - a.north;
                const pdSq = pdx * pdx + pdn * pdn;
                if (pdSq >= 0.04 && pdSq <= 42.25 && pdSq < bestSq) {
                  const relYaw = shortestAngleDiff(-atan2(pdx, pdn), a.yaw);
                  if (abs(relYaw) <= 1.57) {
                    bestSq = pdSq;
                    bestRelYaw = relYaw;
                    bestFloorDiff = floorDiff;
                  }
                }
              }
              if (bestSq < Infinity) {
                targetHeadYaw = clamp(bestRelYaw, -0.65, 0.65);
                targetHeadPitch = clamp(
                  atan2(bestFloorDiff + 0.26, sqrt(bestSq)) + waveNod,
                  -0.25,
                  0.32,
                );
                trackedVisitor = true;
              }
            }
            if (!trackedVisitor) {
              if (dwellT > 0) {
                targetHeadYaw = sin(dwellT * 2.2 + a.stride) * 0.38;
                targetHeadPitch = sin(dwellT * 1.4 + a.stride) * 0.06 + waveNod;
              } else if (a.isMusical) {
                targetHeadYaw = sin(a.rhythmPhase * 0.5) * 0.08;
                targetHeadPitch = sin(a.rhythmPhase) * 0.12 + waveNod;
              } else {
                targetHeadYaw = sin(time * 0.8 + a.stride) * 0.06;
                targetHeadPitch = waveNod;
              }
            }
          }

          a.headYaw += (targetHeadYaw - a.headYaw) * headLerp;
          a.headPitch += (targetHeadPitch - a.headPitch) * headLerp;
        }

        // Squared-distance (180m) + frustum culling
        if (!batcher.isVisible(a.x, a.floor, -a.north)) {
          hideNameplate(a.label);
          if (a.reactionEl && !a.reactionHidden) {
            a.reactionHidden = true;
            hideNameplate(a.reactionEl);
          }
          continue;
        }

        const isListening = listenT > 0;
        const rPhase = a.isMusical || isListening ? a.rhythmPhase : a.stride;
        const sitBlend = a.sitBlend;
        const walkWeight = 1 - sitBlend;
        const bodyY =
          abs(sin(moving ? a.stride : rPhase)) *
            (moving ? 0.032 : a.isMusical ? 0.02 : isListening ? 0.018 : 0.012) *
            walkWeight -
          a.sitDrop * sitBlend +
          a.phrasePulse * 0.024 * (1 - 0.5 * sitBlend);

        // Grounded root world matrix (no walk bob) for contact shadows
        const rootMat = slotMats[SLOT_ROOT];
        rootMat.makeRotationY(a.yaw);
        rootMat.setPosition(a.x, a.floor, -a.north);

        // Compose body world matrix = root(pos, yaw) * translate(0, bodyY, 0)
        const bodyMat = slotMats[SLOT_BODY];
        bodyMat.makeRotationY(a.yaw);
        bodyMat.setPosition(a.x, a.floor + bodyY, -a.north);

        // Compose independent head world matrix around neck pivot
        tmpEuler.set(a.headPitch, a.headYaw, 0, 'YXZ');
        tmpLocalMat.makeRotationFromEuler(tmpEuler);
        tmpLocalMat.setPosition(0, HEAD_PIVOT_Y, 0);
        slotMats[SLOT_HEAD].multiplyMatrices(bodyMat, tmpLocalMat);

        // Optional articulated instrument transform (playing vs grounded dialogue rest pose)
        const prop = a.def.prop;
        const sound = a.def.sound;
        if (a.hasArticulatedProp) {
          if (prop === 'accordion') {
            if (talkT > 0) {
              tmpLocalMat.makeScale(1, 1, 1);
              tmpLocalMat.setPosition(-0.03, 0.84, -0.25);
            } else {
              const accScaleX = 1.0 + sin(rPhase * 0.5) * 0.24;
              tmpLocalMat.makeScale(accScaleX, 1, 1);
              tmpLocalMat.setPosition(0, 1.04, -0.26);
            }
          } else if (prop === 'guitar') {
            if (talkT > 0) {
              tmpEuler.set(-0.06, -0.12, 0.56, 'XYZ');
              tmpLocalMat.makeRotationFromEuler(tmpEuler);
              tmpLocalMat.setPosition(0.04, 0.88, -0.25);
            } else {
              tmpEuler.set(-0.22, -0.48, 0.7, 'XYZ');
              tmpLocalMat.makeRotationFromEuler(tmpEuler);
              tmpLocalMat.setPosition(0.04, 0.9, -0.29);
            }
          } else if (prop === 'violin') {
            if (talkT > 0) {
              tmpEuler.set(0.18, 0.2, 0.12, 'XYZ');
              tmpLocalMat.makeRotationFromEuler(tmpEuler);
              tmpLocalMat.setPosition(-0.26, 0.8, -0.08);
            } else {
              tmpEuler.set(-1.42, 0.12, 0.1, 'XYZ');
              tmpLocalMat.makeRotationFromEuler(tmpEuler);
              tmpLocalMat.setPosition(-0.15, 1.28, -0.24);
            }
          } else if (prop === 'trumpet') {
            if (talkT > 0) {
              tmpEuler.set(0.35, 0, 0.15, 'XYZ');
              tmpLocalMat.makeRotationFromEuler(tmpEuler);
              tmpLocalMat.setPosition(-0.26, 0.78, -0.1);
            } else {
              const trumpetSway = sin(rPhase * 0.5) * 0.05;
              tmpEuler.set(PI / 2 - 0.3 - trumpetSway, 0, 0, 'XYZ');
              tmpLocalMat.makeRotationFromEuler(tmpEuler);
              tmpLocalMat.setPosition(0, 1.35 + trumpetSway * 0.22, -0.34);
            }
          }
          slotMats[SLOT_PROP].multiplyMatrices(bodyMat, tmpLocalMat);
        }

        // Compose 6 limb world matrices (thigh, shin, arm per side = -1 left, +1 right)
        for (let li = 0; li < 2; li++) {
          const side = li === 0 ? -1 : 1;
          const sw = moving ? sin(a.stride) * side : 0;
          const legRx = sw * 0.55 * walkWeight + a.seatedLegPitch * sitBlend;
          const kneeRx = sitBlend > 0 ? a.seatedKneePitch * sitBlend : 0;
          let armRx = 0;
          let armRz = side * 0.12;

          if (talkT <= 0 && prop === 'guitar') {
            if (side > 0) {
              armRx = 0.8 + sin(rPhase) * 0.14;
              armRz = -0.34;
            } else {
              armRx = 1.44;
              armRz = 0.12;
            }
          } else if (talkT <= 0 && prop === 'violin') {
            if (side > 0) {
              armRx = 1.62 + sin(rPhase) * 0.08;
              armRz = -0.34 + sin(rPhase) * 0.16;
            } else {
              armRx = 1.72;
              armRz = 0.08;
            }
          } else if (talkT <= 0 && prop === 'trumpet') {
            armRx = 1.72 + sin(rPhase * 0.5) * 0.05;
            armRz = -side * 0.44;
          } else if (talkT <= 0 && prop === 'accordion') {
            armRx = 0.82;
            armRz = side * (-0.04 + sin(rPhase * 0.5) * 0.11);
          } else if (talkT <= 0 && (prop === 'maracas' || sound === 'maracas')) {
            armRx = 1.15 + sin(rPhase * 2 + side * 1.4) * 0.42;
          } else if (talkT <= 0 && sound === 'singer') {
            armRx = 0.95 + sin(rPhase + side * 0.5) * 0.24 + a.phrasePulse * 0.28;
            armRz = side * (0.28 + sin(rPhase * 0.5) * 0.1 + a.phrasePulse * 0.14);
          } else if (talkT > 0 && prop === 'accordion' && side < 0) {
            armRx = 0.58;
            armRz = 0.06;
          } else if (side > 0 && prop === 'lantern') {
            armRx = moving ? 0.82 - sw * 0.08 : 0.82 + sin(time * 2.2 + a.stride) * 0.04;
            armRz = 0.14;
          } else if (side > 0 && prop === 'coffee') {
            armRx = moving ? 0.88 - sw * 0.06 : 0.88 + sin(time * 2.2 + a.stride) * 0.03;
            armRz = -0.18;
          } else if (side > 0 && prop === 'clipboard') {
            armRx = moving ? 1.05 - sw * 0.07 : 1.05 + sin(time * 2.2 + a.stride) * 0.03;
            armRz = -0.22;
          } else if (moving) {
            armRx = -sw * 0.42;
          } else if (isListening && (side < 0 ? !a.hasArmLProp : !a.hasArmRProp)) {
            if (a.listenGesture === 1 && !a.hasArmLProp && !a.hasArmRProp) {
              armRx = 1.05 + sin(rPhase) * 0.14;
              armRz = -side * (0.34 + abs(sin(rPhase)) * 0.22);
            } else {
              armRx = 0.55 + sin(rPhase * 0.5 + side * 0.4) * 0.22;
              armRz = side * (0.2 + sin(rPhase * 0.5) * 0.1);
            }
          } else {
            const armHasProp = side < 0 ? a.hasArmLProp : a.hasArmRProp;
            if (sitBlend > 0 && !armHasProp && !holdingInstrument) {
              armRx = sin(time * 2.2 + a.stride) * 0.08 * walkWeight + SIT_ARM_PITCH * sitBlend;
            } else {
              armRx = sin(time * 2.2 + a.stride) * 0.08;
            }
          }
          if (a.waveTimer > 0 && !holdingInstrument && side === a.waveSide) {
            armRx = dt > 0 ? 2.35 + sin(time * 14) * 0.35 : 2.35;
            armRz = side * 0.12;
          }

          // Leg (thigh) world matrix
          tmpLocalMat.makeRotationX(legRx);
          tmpLocalMat.setPosition(side * 0.105, 0.74, 0);
          const legMat = slotMats[li === 0 ? SLOT_LEG_L : SLOT_LEG_R];
          legMat.multiplyMatrices(bodyMat, tmpLocalMat);

          // Shin (knee -> calf + shoe) world matrix
          tmpLocalMat.makeRotationX(kneeRx);
          tmpLocalMat.setPosition(
            CALAVERA_KNEE_PIVOT.x,
            CALAVERA_KNEE_PIVOT.y,
            CALAVERA_KNEE_PIVOT.z,
          );
          slotMats[li === 0 ? SLOT_SHIN_L : SLOT_SHIN_R].multiplyMatrices(legMat, tmpLocalMat);

          // Arm world matrix
          tmpEuler.set(armRx, 0, armRz, 'XYZ');
          tmpLocalMat.makeRotationFromEuler(tmpEuler);
          tmpLocalMat.setPosition(side * 0.23, 1.22, 0);
          slotMats[li === 0 ? SLOT_ARM_L : SLOT_ARM_R].multiplyMatrices(bodyMat, tmpLocalMat);
        }

        // Pack active pieces contiguously into each bucket
        batcher.packPieces(a.pieces, slotMats, a.coatColor);

        // Project floating NPC nameplate when player is within 15 metres (dirty-checked)
        const labelVisible = projectNameplate(
          a.label,
          a.x,
          a.floor + a.nameplateY,
          -a.north,
          camera,
          frameW,
          frameH,
          LABEL_DIST_SQ,
          projected,
        );

        if (labelVisible && a.reactionBadgeTimer > 0 && a.reactionBadge) {
          const reactionEl = ensureReactionEl(a);
          if (reactionEl.textContent !== a.reactionBadge) {
            reactionEl.textContent = a.reactionBadge;
            invalidateNameplateSize(reactionEl);
          }
          a.reactionHidden = false;
          let floatOffset = 0;
          if (dt > 0 && a.reactionBadgeDuration > 0) {
            const progress = clamp(1 - a.reactionBadgeTimer / a.reactionBadgeDuration, 0, 1);
            const eased = 1 - (1 - progress) * (1 - progress);
            floatOffset = Math.round(eased * REACTION_FLOAT_PX);
          }
          const opacityRatio = clamp(a.reactionBadgeTimer / REACTION_FADE_DURATION, 0, 1);
          const nextOpacity = String(Math.round(opacityRatio * 100) / 100);
          positionReaction(reactionEl, projected, nextOpacity, frameW, frameH, {
            anchorLabel: a.label,
            floatOffset,
          });
        } else if (a.reactionEl && !a.reactionHidden) {
          a.reactionHidden = true;
          hideNameplate(a.reactionEl);
        }
      }
    } finally {
      flushNameplateFrame();
    }

    // Finalize bucket counts and GPU dirty flags
    batcher.endFrame();

    // Animate rising glowing musical sparkle motes on GPU; copy only moving musician anchors
    // (plus stationary musician anchors once if nav snapping shifts a stationary musician).
    sparkMat.uniforms.uTime.value = time;
    const uploadMoving = movingFloatCount > 0 && (!sparkPosUploaded || movingMusicalMoved);
    if (stationaryMusicalDirty || uploadMoving) {
      if (stationaryMusicalDirty) syncSparkAnchors(stationaryMusical, 0);
      if (uploadMoving) syncSparkAnchors(movingMusical, movingStartFloat);
      sparkPosAttr.clearUpdateRanges();
      sparkPosAttr.addUpdateRange(
        stationaryMusicalDirty ? 0 : movingStartFloat,
        (stationaryMusicalDirty ? movingStartFloat : 0) + (uploadMoving ? movingFloatCount : 0),
      );
      sparkPosAttr.needsUpdate = true;
      stationaryMusicalDirty = false;
      if (uploadMoving) sparkPosUploaded = true;
    }
  }

  function nearbyNpcs(x, north, floor, maxDist = 4.2) {
    if (!Number.isFinite(x + north + floor)) return [];
    const originRegionName = regionAt(x, north, floor)?.[0] ?? '';
    regionLookupScratch.regionName = originRegionName;
    const originEnclosed = isEnclosedLocation(regionLookupScratch);
    const found = [];
    for (const a of agents) {
      if (abs(floor - a.floor) > 2.2) continue;
      if (!enclosuresMatch(originEnclosed, originRegionName, a.enclosed, a.regionName)) continue;
      const d = hypot(x - a.x, north - a.north);
      if (d <= maxDist) {
        found.push(a);
      }
    }
    return found;
  }

  function talk(agent, playerX, playerNorth, context) {
    const targetYaw = -atan2(playerX - agent.x, playerNorth - agent.north);
    agent.waveTimer = 2.6;
    agent.talkTimer = TALK_PAUSE_DURATION;
    agent.tY = targetYaw;
    if (!(agent.sitting && agent.seatPose !== null)) {
      agent.yaw = targetYaw;
    }
    agent.greetTimer = 0;
    agent.listenTimer = 0;
    agent.reactTimer = 0;
    agent.dwellTimer = 0;
    agent.yieldTimer = 0;
    agent.yieldCooldown = 0;
    clearReactionBadge(agent);
    const loc = localizeNpc(agent.def);
    const lines = loc.lines;
    const coreDone = agent.lineCursor >= lines.length;
    const isRestoredRepeat =
      Boolean(agent.restoredMet) &&
      agent.lineCursor === 0 &&
      Boolean(context) &&
      Boolean(loc.context?.repeat) &&
      (context.repeat ?? true);
    const canServeContext =
      agent.lineCursor > 0 &&
      context &&
      loc.context &&
      (coreDone || (!agent._lastWasCtx && (agent._coreCtxCount ?? 0) < 1));
    let text;
    let servedAlebrije = false;
    if (isRestoredRepeat) {
      if (!agent._sc) agent._sc = new Set();
      const tag = `${getLocale()}:repeat`;
      if (!agent._sc.has(tag)) {
        agent._sc.add(tag);
        text = loc.context.repeat;
        agent._lastWasCtx = true;
      }
      agent.restoredMet = false;
    } else if (canServeContext) {
      if (!agent._sc) agent._sc = new Set();
      const locKey = getLocale();
      const hits = {
        district: context.district || context.area,
        discovered:
          context.discovered ||
          context.discoveredCount > 0 ||
          (context.discoveredSpots?.size ?? context.discoveredSpots?.length ?? 0) > 0,
        alebrije: Boolean(context.alebrije) && alebrijeCooldown === 0,
        repeat: coreDone && (context.repeat ?? true),
      };
      for (const k in hits) {
        const tag = `${locKey}:${k}`;
        if (hits[k] && loc.context[k] && !agent._sc.has(tag)) {
          agent._sc.add(tag);
          text = loc.context[k];
          agent._lastWasCtx = true;
          if (k === 'alebrije') servedAlebrije = true;
          if (!coreDone) agent._coreCtxCount = (agent._coreCtxCount ?? 0) + 1;
          break;
        }
      }
    }
    if (!text) {
      if (lines.length > 0) {
        text = lines[agent.lineCursor % lines.length];
        agent.lineCursor += 1;
      } else {
        text = '';
      }
      agent._lastWasCtx = false;
    }
    if (text) {
      agent._talked = true;
      agent.restoredMet = false;
      if (servedAlebrije) {
        alebrijeCooldown = ALEBRIJE_COOLDOWN_TALKS;
      } else if (alebrijeCooldown > 0) {
        alebrijeCooldown -= 1;
      }
    }
    return { name: loc.name, role: loc.role, text, prop: agent.def.prop, sound: agent.def.sound };
  }

  function syncMetNpcs(metIds) {
    const metSet =
      metIds instanceof Set
        ? metIds
        : Array.isArray(metIds) || metIds?.[Symbol.iterator]
          ? new Set(metIds)
          : null;
    for (const a of agents) {
      const isMet = Boolean(metSet?.has(a.id));
      if (a.met !== isMet) {
        a.met = isMet;
        a.label.setAttribute?.('data-met', isMet ? 'true' : 'false');
        invalidateNameplateSize(a.label);
      }
      a.restoredMet = isMet && a.lineCursor === 0 && !a._talked;
    }
  }

  function refreshLocale() {
    for (const a of agents) {
      const loc = localizeNpc(a.def);
      const nextText = `${a.isMusical ? '♪ ' : ''}${loc.name} · ${loc.role}`;
      if (a.labelText) {
        a.labelText.textContent = nextText;
      } else {
        a.label.textContent = nextText;
      }
      invalidateNameplateSize(a.label);
    }
  }

  function getAgents() {
    return agents;
  }

  function getAgentById(id) {
    return agentsById.get(id) ?? null;
  }

  function applySocialReaction(
    x,
    north,
    floor,
    maxDistSq,
    duration,
    wave,
    pulse,
    sparkPulse,
    fixedPitch,
    pitchBonus = 0,
    badge = '',
    emoteKey = null,
    floorTol = REACT_FLOOR_TOL,
    forceOutdoorOrigin = false,
  ) {
    if (!Number.isFinite(x + north + floor)) {
      if (emoteKey !== null) lastEmoteReaction = null;
      return 0;
    }
    const originRegionName = forceOutdoorOrigin ? '' : (regionAt(x, north, floor)?.[0] ?? '');
    regionLookupScratch.regionName = originRegionName;
    const originEnclosed = forceOutdoorOrigin ? false : isEnclosedLocation(regionLookupScratch);
    let count = 0;
    let nearest = null;
    let nearestDistSq = Infinity;
    for (let i = 0; i < agents.length; i++) {
      const a = agents[i];
      if (a.talkTimer > 0 || a.reactCooldown > 0) continue;
      if (abs(floor - a.floor) > floorTol) continue;
      if (!enclosuresMatch(originEnclosed, originRegionName, a.enclosed, a.regionName)) continue;
      const dx = x - a.x;
      const dn = north - a.north;
      const dSq = dx * dx + dn * dn;
      if (dSq > maxDistSq) continue;

      a.reactYaw = dSq > 1e-6 ? -atan2(dx, dn) : a.yaw;
      if (fixedPitch === null) {
        const dist = sqrt(dSq);
        a.reactPitch =
          (dist > 0.2 ? clamp(atan2(floor - a.floor + 0.26, dist), -0.25, 0.28) : 0.06) +
          pitchBonus;
      } else {
        a.reactPitch = fixedPitch;
      }
      a.reactTimer = max(a.reactTimer, duration);
      a.listenTimer = 0;
      a.reactCooldown = duration + REACT_COOLDOWN_PAD;
      a.waveTimer = max(a.waveTimer, wave);
      a.phrasePulse = max(a.phrasePulse, pulse);
      if (badge) setReactionBadge(a, badge, duration);
      if (a.isMusical && a.sparkGroup >= 0) {
        sparkGroupPulse[a.sparkGroup] = max(sparkGroupPulse[a.sparkGroup], sparkPulse);
      }
      if (dSq < nearestDistSq) {
        nearestDistSq = dSq;
        nearest = a;
      }
      count += 1;
    }
    if (emoteKey !== null) {
      lastEmoteReaction =
        count > 0 && nearest
          ? {
              id: nearest.id,
              soundKind: nearest.def.sound ?? nearest.def.prop ?? 'voice',
              x: nearest.x,
              north: nearest.north,
              floor: nearest.floor,
              count,
              emote: emoteKey,
            }
          : null;
    }
    return count;
  }

  function reactToEmote(emote, x, north, floor) {
    const emojiProfile = getNpcEmojiReactionProfile(emote);
    const badge = resolveNpcEmoteBadge(emote, emojiProfile);
    let duration = 1.8;
    let wave = 1.6;
    let pulse = 0.6;
    let sparkPulse = 0.6;
    let pitchBonus = 0;
    if (emojiProfile) {
      duration = emojiProfile.duration;
      wave = emojiProfile.wave;
      pulse = emojiProfile.pulse;
      sparkPulse = emojiProfile.sparkPulse;
      pitchBonus = emojiProfile.pitchBonus;
    } else if (emote === 'wave') {
      duration = 2.0;
      wave = 1.8;
      pulse = 0.65;
      sparkPulse = 0.65;
    } else if (emote === 'cheer') {
      duration = 2.4;
      wave = 2.2;
      pulse = 0.85;
      sparkPulse = 0.85;
      pitchBonus = 0.08;
    } else if (emote === 'clap') {
      duration = 2.0;
      wave = 1.6;
      pulse = 0.75;
      sparkPulse = 0.75;
    } else if (emote === 'heart') {
      duration = 2.2;
      wave = 1.7;
      pulse = 0.8;
      sparkPulse = 0.8;
    }
    return applySocialReaction(
      x,
      north,
      floor,
      EMOTE_REACT_DIST_SQ,
      duration,
      wave,
      pulse,
      sparkPulse,
      null,
      pitchBonus,
      badge,
      emote,
    );
  }

  function reactToCelebration(kind, x, north, floor) {
    const isLocalBurst =
      kind === 'crystal_shimmer' ||
      kind === 'tunnel_glow' ||
      kind === 'petal_whirl' ||
      kind === 'confetti_swirl' ||
      kind === 'supermarket_chime' ||
      kind === 'meeting_slide';
    const duration = isLocalBurst ? 2.0 : 2.6;
    const wave = isLocalBurst ? 1.6 : 2.0;
    const pulse = isLocalBurst ? 0.75 : 0.9;
    const pitch = isLocalBurst ? 0.28 : 0.42;
    const floorTol = isLocalBurst ? REACT_FLOOR_TOL : AERIAL_REACT_FLOOR_TOL;
    const badge =
      typeof kind === 'string' && Object.hasOwn(EVENT_REACTION_BADGES, kind)
        ? EVENT_REACTION_BADGES[kind]
        : '✨';
    return applySocialReaction(
      x,
      north,
      floor,
      CELEBRATION_REACT_DIST_SQ,
      duration,
      wave,
      pulse,
      pulse,
      pitch,
      0,
      badge,
      null,
      floorTol,
      kind === 'alebrije_swoop',
    );
  }

  function reactToTransitArrival(vehicleKind, x, north, floor) {
    const duration = 2.2;
    const wave = 2.0;
    const pulse = 0.65;
    const pitch = vehicleKind === 'cablecar' ? 0.16 : 0.06;
    const badge =
      typeof vehicleKind === 'string' && Object.hasOwn(EVENT_REACTION_BADGES, vehicleKind)
        ? EVENT_REACTION_BADGES[vehicleKind]
        : '👋';
    return applySocialReaction(
      x,
      north,
      floor,
      TRANSIT_REACT_DIST_SQ,
      duration,
      wave,
      pulse,
      pulse * 0.8,
      pitch,
      0,
      badge,
      null,
      TRANSIT_REACT_FLOOR_TOL,
    );
  }

  function pulsePhrase(agent, _soundKind, gainAmt) {
    if (!agent) return;
    const strength = clamp(Number.isFinite(gainAmt) ? gainAmt : 0.6, 0.15, 1);
    agent.phrasePulse = max(agent.phrasePulse ?? 0, strength);
    if (agent.isMusical) {
      if (agent.sparkGroup >= 0) {
        sparkGroupPulse[agent.sparkGroup] = max(sparkGroupPulse[agent.sparkGroup], strength);
      }
      if (Number.isFinite(agent.rhythmPhase)) {
        agent.rhythmPhase += shortestAngleDiff(0, agent.rhythmPhase) * PHASE_LOCK_GAIN;
      }
    }
  }

  function setScale(scale) {
    sparkMat.uniforms.uScale.value = scale;
  }

  function setDensity(density) {
    const activeCount = orderedMusical.length ? scaleParticleCount(sparkCount, density) : 0;
    sparkGeo.setDrawRange(0, activeCount);
    musicSparks.visible = activeCount > 0;
    return activeCount;
  }

  function isPlanningComplete() {
    return (
      navInitialized &&
      navInitCursor >= agents.length &&
      activeSearch === null &&
      planQueueCursor >= planQueue.length
    );
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    batcher.dispose();
    if (musicSparks.parent) {
      musicSparks.parent.remove(musicSparks);
    } else {
      scene?.remove?.(musicSparks);
    }
    sparkGeo.dispose();
    sparkMat.dispose();
    assets.dispose();
    for (let i = 0; i < agents.length; i++) {
      agents[i].label?.remove?.();
      agents[i].reactionEl?.remove?.();
      agents[i].reactionEl = null;
    }
  }

  return {
    update,
    nearbyNpcs,
    talk,
    syncMetNpcs,
    pulsePhrase,
    reactToEmote,
    getLastEmoteReaction: () => lastEmoteReaction,
    reactToCelebration,
    reactToTransitArrival,
    refreshLocale,
    getAgents,
    getAgentById,
    isPlanningComplete,
    count: agents.length,
    setScale,
    setDensity,
    musicSparks,
    beginNameplateFrame,
    flushNameplateFrame,
    dispose,
  };
}
