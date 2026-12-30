import * as THREE from 'three';
import { surfaceNormalAt } from '../shared/navigation.js';
import { alignGroundGroupToNormal, createGroundLayer } from './ground-layer.js';
import {
  VOICE_HALO_FLOOR_OFFSET,
  VOICE_HALO_INNER_RADIUS,
  VOICE_HALO_OUTER_RADIUS,
} from './voice-halo-config.js';

const INNER_RING_HALF_WIDTH = 0.085;
const OUTER_RING_HALF_WIDTH = 0.08;
const OUTER_DASH_COUNT = 48;
const OUTER_DASH_FILL_RATIO = 0.58;

function buildDashedRingGeometry(
  radius,
  halfWidth,
  dashCount = OUTER_DASH_COUNT,
  fillRatio = OUTER_DASH_FILL_RATIO,
) {
  const innerR = Math.max(0.05, radius - halfWidth);
  const outerR = radius + halfWidth;
  const step = (Math.PI * 2) / dashCount;
  const arcSpan = step * fillRatio;
  const subSegments = 2;
  const positions = [];
  const indices = [];
  let vertexOffset = 0;

  for (let i = 0; i < dashCount; i++) {
    const startAngle = i * step;
    for (let s = 0; s <= subSegments; s++) {
      const angle = startAngle + (arcSpan * s) / subSegments;
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      positions.push(cos * innerR, sin * innerR, 0);
      positions.push(cos * outerR, sin * outerR, 0);
    }
    for (let s = 0; s < subSegments; s++) {
      const a = vertexOffset + s * 2;
      const b = a + 1;
      const c = a + 2;
      const d = a + 3;
      indices.push(a, b, c, b, d, c);
    }
    vertexOffset += (subSegments + 1) * 2;
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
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

export function createVoiceRangeHalo({ getSurfaceNormal = surfaceNormalAt } = {}) {
  const group = new THREE.Group();
  group.name = 'voice-range-halo';
  group.visible = false;
  const normalVec = new THREE.Vector3();

  const innerFillLayer = createGroundLayer({
    geometry: new THREE.CircleGeometry(VOICE_HALO_INNER_RADIUS, 72),
    name: 'voice-range-inner-fill',
    color: 0x45dfa4,
    opacity: 0.08,
    polygonOffset: -1,
    renderOrder: 2,
  });

  const innerRingLayer = createGroundLayer({
    geometry: new THREE.RingGeometry(
      VOICE_HALO_INNER_RADIUS - INNER_RING_HALF_WIDTH,
      VOICE_HALO_INNER_RADIUS + INNER_RING_HALF_WIDTH,
      72,
    ),
    name: 'voice-range-inner-ring',
    color: 0x45dfa4,
    opacity: 0.78,
    polygonOffset: -2,
    renderOrder: 3,
  });

  const fadeZoneLayer = createGroundLayer({
    geometry: new THREE.RingGeometry(
      VOICE_HALO_INNER_RADIUS + INNER_RING_HALF_WIDTH,
      VOICE_HALO_OUTER_RADIUS - OUTER_RING_HALF_WIDTH,
      72,
    ),
    name: 'voice-range-fade-zone',
    color: 0x45dfa4,
    opacity: 0.03,
    polygonOffset: -1,
    renderOrder: 1,
  });

  const outerRingLayer = createGroundLayer({
    geometry: buildDashedRingGeometry(VOICE_HALO_OUTER_RADIUS, OUTER_RING_HALF_WIDTH),
    name: 'voice-range-outer-ring',
    color: 0xffc58a,
    opacity: 0.68,
    polygonOffset: -2,
    renderOrder: 4,
  });

  const layers = [innerFillLayer, innerRingLayer, fadeZoneLayer, outerRingLayer];
  const innerFill = innerFillLayer.mesh;
  const innerRing = innerRingLayer.mesh;
  const fadeZone = fadeZoneLayer.mesh;
  const outerRing = outerRingLayer.mesh;

  group.add(fadeZone, innerFill, innerRing, outerRing);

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
      fadeZone.visible = !isPrivateZone;
      outerRing.visible = !isPrivateZone;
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
    const surfaceNormal =
      (isPrivateZone ? privateZone.normal : player.normal) ??
      getSurfaceNormal?.(x, north, baseFloor);
    alignGroundGroupToNormal(group, surfaceNormal, normalVec);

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

    innerRing.scale.set(combinedScale, combinedScale, 1);
    innerFill.scale.set(combinedScale, combinedScale, 1);
    fadeZone.visible = !isPrivateZone;
    outerRing.visible = !isPrivateZone;

    const isLockedPrivateZone = Boolean(isPrivateZone && privateZone.locked);
    const ringHex = isLockedPrivateZone ? 0xffb95f : 0x45dfa4;
    innerRingLayer.material.color.setHex(ringHex);
    innerFillLayer.material.color.setHex(ringHex);

    innerRingLayer.material.opacity = Math.min(
      0.92,
      Math.max(0.35, (0.76 + pulseOpacity) * toneScale),
    );
    innerFillLayer.material.opacity = Math.min(
      0.14,
      Math.max(0.03, (0.08 + pulseOpacity * 0.25) * toneScale),
    );
    fadeZoneLayer.material.opacity = 0.03 * toneScale;
    outerRingLayer.material.opacity = Math.min(0.82, Math.max(0.32, 0.66 * toneScale));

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
    for (const layer of layers) {
      layer.geometry.dispose();
      layer.material.dispose();
    }
  }

  return {
    group,
    innerRing,
    innerFill,
    fadeZone,
    outerRing,
    update,
    getState,
    dispose,
  };
}
