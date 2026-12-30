import * as THREE from 'three';
import { surfaceNormalAt } from '../shared/navigation.js';
import { alignGroundGroupToNormal } from './ground-layer.js';
import {
  VOICE_HALO_FLOOR_OFFSET,
  VOICE_HALO_INNER_RADIUS,
  VOICE_HALO_OUTER_RADIUS,
} from './voice-halo-config.js';

const INNER_RING_HALF_WIDTH = 0.085;
const OUTER_RING_HALF_WIDTH = 0.08;
const OUTER_DASH_COUNT = 48;
const OUTER_DASH_FILL_RATIO = 0.58;
const GRID_SEGMENTS = 24;
const DISC_HALF_EXTENT = VOICE_HALO_OUTER_RADIUS + 0.25;
const MAX_CONFORM_DROP = 2.5;
const CONFORM_MOVE_THRESHOLD_SQ = 0.25 * 0.25;

const VOICE_HALO_VERTEX_SHADER = /* glsl */ `
attribute float aSurfaceMask;

varying vec2 vLocal;
varying float vSurfaceMask;

void main() {
  vLocal = position.xz;
  vSurfaceMask = aSurfaceMask;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const VOICE_HALO_FRAGMENT_SHADER = /* glsl */ `
uniform float uInnerRadius;
uniform float uOuterRadius;
uniform float uInnerScale;
uniform float uShowOuter;
uniform vec3 uInnerColor;
uniform vec3 uOuterColor;
uniform float uInnerFillOpacity;
uniform float uInnerRingOpacity;
uniform float uFadeZoneOpacity;
uniform float uOuterRingOpacity;

varying vec2 vLocal;
varying float vSurfaceMask;

const float INNER_HALF_W = ${INNER_RING_HALF_WIDTH.toFixed(4)};
const float OUTER_HALF_W = ${OUTER_RING_HALF_WIDTH.toFixed(4)};
const float DASH_COUNT = ${OUTER_DASH_COUNT.toFixed(1)};
const float DASH_FILL = ${OUTER_DASH_FILL_RATIO.toFixed(4)};
const float TWO_PI = 6.28318530718;
const float AA = 0.035;

vec4 compositeOver(vec4 src, vec4 dst) {
  float outA = src.a + dst.a * (1.0 - src.a);
  vec3 outRgb = outA > 0.0001
    ? (src.rgb * src.a + dst.rgb * dst.a * (1.0 - src.a)) / outA
    : vec3(0.0);
  return vec4(outRgb, outA);
}

void main() {
  if (vSurfaceMask < 0.45) discard;
  float edgeClip = smoothstep(0.45, 0.72, vSurfaceMask);

  float r = length(vLocal);
  float scaledInnerR = uInnerRadius * uInnerScale;
  float scaledInnerHalfW = INNER_HALF_W * uInnerScale;

  vec4 outCol = vec4(0.0);

  if (uShowOuter > 0.5) {
    // Fade zone between inner ring outer edge and outer dashed ring inner edge.
    float fadeInner = scaledInnerR + scaledInnerHalfW;
    float fadeOuter = uOuterRadius - OUTER_HALF_W;
    float fadeMask =
      smoothstep(fadeInner - AA, fadeInner + AA, r) *
      (1.0 - smoothstep(fadeOuter - AA, fadeOuter + AA, r));
    if (fadeMask > 0.001) {
      outCol = compositeOver(vec4(0.2706, 0.8745, 0.6431, fadeMask * uFadeZoneOpacity), outCol);
    }
  }

  // Inner full-volume fill.
  float innerFillMask = 1.0 - smoothstep(scaledInnerR - AA, scaledInnerR + AA, r);
  if (innerFillMask > 0.001) {
    outCol = compositeOver(vec4(uInnerColor, innerFillMask * uInnerFillOpacity), outCol);
  }

  // Inner solid ring.
  float innerRingMask =
    smoothstep(scaledInnerR - scaledInnerHalfW - AA, scaledInnerR - scaledInnerHalfW + AA, r) *
    (1.0 - smoothstep(scaledInnerR + scaledInnerHalfW - AA, scaledInnerR + scaledInnerHalfW + AA, r));
  if (innerRingMask > 0.001) {
    outCol = compositeOver(vec4(uInnerColor, innerRingMask * uInnerRingOpacity), outCol);
  }

  if (uShowOuter > 0.5) {
    // Outer dashed falloff ring.
    float outerBand =
      smoothstep(uOuterRadius - OUTER_HALF_W - AA, uOuterRadius - OUTER_HALF_W + AA, r) *
      (1.0 - smoothstep(uOuterRadius + OUTER_HALF_W - AA, uOuterRadius + OUTER_HALF_W + AA, r));
    if (outerBand > 0.001) {
      float angle = atan(vLocal.y, vLocal.x);
      float normAngle = fract((angle + TWO_PI) / TWO_PI);
      float dashPhase = fract(normAngle * DASH_COUNT);
      float dashMask =
        smoothstep(0.0, 0.04, dashPhase) * (1.0 - smoothstep(DASH_FILL - 0.04, DASH_FILL, dashPhase));
      outCol = compositeOver(
        vec4(uOuterColor, outerBand * dashMask * uOuterRingOpacity),
        outCol
      );
    }
  }

  outCol.a *= edgeClip;
  if (outCol.a < 0.002) discard;
  gl_FragColor = outCol;
}
`;

function buildTerrainConformingDiscGeometry(halfExtent = DISC_HALF_EXTENT, segs = GRID_SEGMENTS) {
  const vertsPerSide = segs + 1;
  const vertexCount = vertsPerSide * vertsPerSide;
  const positions = new Float32Array(vertexCount * 3);
  const surfaceMask = new Float32Array(vertexCount);
  const indices = [];

  for (let iz = 0; iz <= segs; iz++) {
    const fz = iz / segs;
    const lz = (fz * 2 - 1) * halfExtent;
    for (let ix = 0; ix <= segs; ix++) {
      const fx = ix / segs;
      const lx = (fx * 2 - 1) * halfExtent;
      const vi = iz * vertsPerSide + ix;
      positions[vi * 3] = lx;
      positions[vi * 3 + 1] = 0;
      positions[vi * 3 + 2] = lz;
      surfaceMask[vi] = 1;
    }
  }

  for (let iz = 0; iz < segs; iz++) {
    for (let ix = 0; ix < segs; ix++) {
      const a = iz * vertsPerSide + ix;
      const b = a + 1;
      const c = a + vertsPerSide;
      const d = c + 1;
      indices.push(a, c, b, b, c, d);
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('aSurfaceMask', new THREE.BufferAttribute(surfaceMask, 1));
  geometry.setIndex(indices);
  geometry.computeBoundingSphere();
  return geometry;
}

function isValidPrivateZone(zone) {
  return Boolean(
    zone &&
      Number.isFinite(zone.x) &&
      Number.isFinite(zone.north) &&
      Number.isFinite(zone.radius) &&
      zone.radius > 0,
  );
}

export function createVoiceRangeHalo({
  sampleFloor = null,
  getSurfaceNormal = surfaceNormalAt,
} = {}) {
  const group = new THREE.Group();
  group.name = 'voice-range-halo';
  group.visible = false;
  const normalVec = new THREE.Vector3();

  const geometry = buildTerrainConformingDiscGeometry();
  const material = new THREE.ShaderMaterial({
    vertexShader: VOICE_HALO_VERTEX_SHADER,
    fragmentShader: VOICE_HALO_FRAGMENT_SHADER,
    uniforms: {
      uInnerRadius: { value: VOICE_HALO_INNER_RADIUS },
      uOuterRadius: { value: VOICE_HALO_OUTER_RADIUS },
      uInnerScale: { value: 1 },
      uShowOuter: { value: 1 },
      uInnerColor: { value: new THREE.Color(0x45dfa4) },
      uOuterColor: { value: new THREE.Color(0xffc58a) },
      uInnerFillOpacity: { value: 0.08 },
      uInnerRingOpacity: { value: 0.78 },
      uFadeZoneOpacity: { value: 0.03 },
      uOuterRingOpacity: { value: 0.68 },
    },
    transparent: true,
    side: THREE.DoubleSide,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
    toneMapped: false,
    fog: false,
  });

  const haloMesh = new THREE.Mesh(geometry, material);
  haloMesh.name = 'voice-range-halo-disc';
  haloMesh.renderOrder = 3;

  group.add(haloMesh);

  let lastConformedX = Number.NaN;
  let lastConformedNorth = Number.NaN;
  let lastConformedFloor = Number.NaN;

  function conformTerrain(centerX, centerNorth, baseFloor) {
    if (typeof sampleFloor !== 'function') return;
    const dx = centerX - lastConformedX;
    const dn = centerNorth - lastConformedNorth;
    const df = Math.abs(baseFloor - lastConformedFloor);
    if (
      Number.isFinite(lastConformedX) &&
      dx * dx + dn * dn < CONFORM_MOVE_THRESHOLD_SQ &&
      df < 0.05
    ) {
      return;
    }

    lastConformedX = centerX;
    lastConformedNorth = centerNorth;
    lastConformedFloor = baseFloor;

    const posAttr = geometry.attributes.position;
    const maskAttr = geometry.attributes.aSurfaceMask;
    const count = posAttr.count;
    for (let i = 0; i < count; i++) {
      const lx = posAttr.getX(i);
      const lz = posAttr.getZ(i);
      const wx = centerX + lx;
      const wn = centerNorth - lz;
      const sampled = sampleFloor(wx, wn, baseFloor);
      if (Number.isFinite(sampled) && Math.abs(sampled - baseFloor) <= MAX_CONFORM_DROP) {
        posAttr.setY(i, sampled - baseFloor);
        maskAttr.setX(i, 1);
      } else {
        posAttr.setY(i, 0);
        maskAttr.setX(i, 0);
      }
    }
    posAttr.needsUpdate = true;
    maskAttr.needsUpdate = true;
  }

  let lastState = {
    visible: false,
    standby: false,
    reducedMotion: false,
    mode: 'open',
    privateZoneId: null,
    innerRadius: VOICE_HALO_INNER_RADIUS,
    outerRadius: VOICE_HALO_OUTER_RADIUS,
    effectiveRadius: VOICE_HALO_OUTER_RADIUS,
    outerVisible: false,
    x: 0,
    y: 0,
    z: 0,
    innerScale: 1,
  };

  function update({
    player = null,
    visible = false,
    standby = false,
    ambientTime = 0,
    reducedMotion = false,
    privateZone = null,
  } = {}) {
    const isPrivateZone = isValidPrivateZone(privateZone);
    const show = Boolean(visible && player);
    group.visible = show;
    if (!show) {
      material.uniforms.uShowOuter.value = isPrivateZone ? 0 : 1;
      lastState = {
        ...lastState,
        visible: false,
        standby: Boolean(standby),
        reducedMotion: Boolean(reducedMotion),
        mode: isPrivateZone ? 'private-zone' : 'open',
        privateZoneId: isPrivateZone ? (privateZone.id ?? null) : null,
        innerRadius: isPrivateZone ? privateZone.radius : VOICE_HALO_INNER_RADIUS,
        outerRadius: isPrivateZone ? null : VOICE_HALO_OUTER_RADIUS,
        effectiveRadius: isPrivateZone ? privateZone.radius : VOICE_HALO_OUTER_RADIUS,
        outerVisible: false,
      };
      return lastState;
    }

    const x = isPrivateZone ? privateZone.x : player.x;
    const north = isPrivateZone ? privateZone.north : player.north;
    const baseFloor = isPrivateZone
      ? Number.isFinite(privateZone.floor)
        ? privateZone.floor
        : (player.floor ?? 0)
      : (player.floor ?? 0);
    const y = baseFloor + VOICE_HALO_FLOOR_OFFSET;
    const z = -north;
    group.position.set(x, y, z);
    if (typeof sampleFloor === 'function') {
      group.quaternion.identity();
      conformTerrain(x, north, baseFloor);
    } else {
      const surfaceNormal =
        (isPrivateZone ? privateZone.normal : player.normal) ??
        getSurfaceNormal?.(x, north, baseFloor);
      alignGroundGroupToNormal(group, surfaceNormal, normalVec);
    }

    const toneScale = standby ? 0.68 : 1;
    let pulseScale = 1;
    let pulseOpacity = 0;
    if (!reducedMotion) {
      const wave = 0.5 + 0.5 * Math.sin(ambientTime * 2.1);
      pulseScale = 1 + wave * 0.018;
      pulseOpacity = (wave - 0.5) * 0.14;
    }

    const radiusScale = isPrivateZone ? privateZone.radius / VOICE_HALO_INNER_RADIUS : 1;
    const combinedScale = radiusScale * pulseScale;

    material.uniforms.uInnerScale.value = combinedScale;
    material.uniforms.uShowOuter.value = isPrivateZone ? 0 : 1;

    const isLockedPrivateZone = Boolean(isPrivateZone && privateZone.locked);
    const ringHex = isLockedPrivateZone ? 0xffb95f : 0x45dfa4;
    material.uniforms.uInnerColor.value.setHex(ringHex);

    material.uniforms.uInnerRingOpacity.value = Math.min(
      0.92,
      Math.max(0.35, (0.76 + pulseOpacity) * toneScale),
    );
    material.uniforms.uInnerFillOpacity.value = Math.min(
      0.14,
      Math.max(0.03, (0.08 + pulseOpacity * 0.25) * toneScale),
    );
    material.uniforms.uFadeZoneOpacity.value = 0.03 * toneScale;
    material.uniforms.uOuterRingOpacity.value = Math.min(0.82, Math.max(0.32, 0.66 * toneScale));

    lastState = {
      visible: true,
      standby: Boolean(standby),
      reducedMotion: Boolean(reducedMotion),
      mode: isPrivateZone ? 'private-zone' : 'open',
      privateZoneId: isPrivateZone ? (privateZone.id ?? null) : null,
      innerRadius: isPrivateZone ? privateZone.radius : VOICE_HALO_INNER_RADIUS,
      outerRadius: isPrivateZone ? null : VOICE_HALO_OUTER_RADIUS,
      effectiveRadius: isPrivateZone ? privateZone.radius : VOICE_HALO_OUTER_RADIUS,
      outerVisible: !isPrivateZone,
      x,
      y,
      z,
      innerScale: combinedScale,
    };
    return lastState;
  }

  function getState() {
    return { ...lastState };
  }

  function dispose() {
    geometry.dispose();
    material.dispose();
  }

  return {
    group,
    haloMesh,
    update,
    getState,
    dispose,
  };
}
