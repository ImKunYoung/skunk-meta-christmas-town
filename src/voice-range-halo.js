import * as THREE from 'three';
import {
  VOICE_HALO_FLOOR_OFFSET,
  VOICE_HALO_INNER_RADIUS,
  VOICE_HALO_OUTER_RADIUS,
} from './voice-range.js';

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

export function createVoiceRangeHalo() {
  const group = new THREE.Group();
  group.name = 'voice-range-halo';
  group.visible = false;

  const innerFillGeometry = new THREE.CircleGeometry(VOICE_HALO_INNER_RADIUS, 72);
  const innerFillMaterial = new THREE.MeshBasicMaterial({
    color: 0x45dfa4,
    transparent: true,
    opacity: 0.08,
    side: THREE.DoubleSide,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  const innerFill = new THREE.Mesh(innerFillGeometry, innerFillMaterial);
  innerFill.name = 'voice-range-inner-fill';
  innerFill.rotation.x = -Math.PI / 2;
  innerFill.renderOrder = 2;

  const innerRingGeometry = new THREE.RingGeometry(
    VOICE_HALO_INNER_RADIUS - INNER_RING_HALF_WIDTH,
    VOICE_HALO_INNER_RADIUS + INNER_RING_HALF_WIDTH,
    72,
  );
  const innerRingMaterial = new THREE.MeshBasicMaterial({
    color: 0x45dfa4,
    transparent: true,
    opacity: 0.78,
    side: THREE.DoubleSide,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  const innerRing = new THREE.Mesh(innerRingGeometry, innerRingMaterial);
  innerRing.name = 'voice-range-inner-ring';
  innerRing.rotation.x = -Math.PI / 2;
  innerRing.renderOrder = 3;

  const fadeZoneGeometry = new THREE.RingGeometry(
    VOICE_HALO_INNER_RADIUS + INNER_RING_HALF_WIDTH,
    VOICE_HALO_OUTER_RADIUS - OUTER_RING_HALF_WIDTH,
    72,
  );
  const fadeZoneMaterial = new THREE.MeshBasicMaterial({
    color: 0x45dfa4,
    transparent: true,
    opacity: 0.03,
    side: THREE.DoubleSide,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  const fadeZone = new THREE.Mesh(fadeZoneGeometry, fadeZoneMaterial);
  fadeZone.name = 'voice-range-fade-zone';
  fadeZone.rotation.x = -Math.PI / 2;
  fadeZone.renderOrder = 1;

  const outerRingGeometry = buildDashedRingGeometry(VOICE_HALO_OUTER_RADIUS, OUTER_RING_HALF_WIDTH);
  const outerRingMaterial = new THREE.MeshBasicMaterial({
    color: 0xffc58a,
    transparent: true,
    opacity: 0.68,
    side: THREE.DoubleSide,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  const outerRing = new THREE.Mesh(outerRingGeometry, outerRingMaterial);
  outerRing.name = 'voice-range-outer-ring';
  outerRing.rotation.x = -Math.PI / 2;
  outerRing.renderOrder = 3;

  group.add(fadeZone, innerFill, innerRing, outerRing);

  let lastState = {
    visible: false,
    standby: false,
    reducedMotion: false,
    innerRadius: VOICE_HALO_INNER_RADIUS,
    outerRadius: VOICE_HALO_OUTER_RADIUS,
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
  } = {}) {
    const show = Boolean(visible && player);
    group.visible = show;
    if (!show) {
      lastState = {
        ...lastState,
        visible: false,
        standby: Boolean(standby),
        reducedMotion: Boolean(reducedMotion),
      };
      return lastState;
    }

    const x = player.x;
    const y = (player.floor ?? 0) + VOICE_HALO_FLOOR_OFFSET;
    const z = -player.north;
    group.position.set(x, y, z);

    const toneScale = standby ? 0.68 : 1;
    let pulseScale = 1;
    let pulseOpacity = 0;
    if (!reducedMotion) {
      const wave = 0.5 + 0.5 * Math.sin(ambientTime * 2.1);
      pulseScale = 1 + wave * 0.018;
      pulseOpacity = (wave - 0.5) * 0.14;
    }

    innerRing.scale.set(pulseScale, pulseScale, 1);
    innerFill.scale.set(pulseScale, pulseScale, 1);
    innerRingMaterial.opacity = Math.min(0.92, Math.max(0.35, (0.76 + pulseOpacity) * toneScale));
    innerFillMaterial.opacity = Math.min(
      0.14,
      Math.max(0.03, (0.08 + pulseOpacity * 0.25) * toneScale),
    );
    fadeZoneMaterial.opacity = 0.03 * toneScale;
    outerRingMaterial.opacity = Math.min(0.82, Math.max(0.32, 0.66 * toneScale));

    lastState = {
      visible: true,
      standby: Boolean(standby),
      reducedMotion: Boolean(reducedMotion),
      innerRadius: VOICE_HALO_INNER_RADIUS,
      outerRadius: VOICE_HALO_OUTER_RADIUS,
      x,
      y,
      z,
      innerScale: pulseScale,
    };
    return lastState;
  }

  function getState() {
    return { ...lastState };
  }

  function dispose() {
    innerFillGeometry.dispose();
    innerFillMaterial.dispose();
    innerRingGeometry.dispose();
    innerRingMaterial.dispose();
    fadeZoneGeometry.dispose();
    fadeZoneMaterial.dispose();
    outerRingGeometry.dispose();
    outerRingMaterial.dispose();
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
