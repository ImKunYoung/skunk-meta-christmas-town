import * as THREE from 'three';
import { surfaceNormalAt } from '../shared/navigation.js';
import { alignGroundGroupToNormal, createGroundLayer } from './ground-layer.js';

export const BLOCKED_RING_DURATION_MS = 600;

const RING_FLOOR_OFFSET = 0.045;
const CHEVRON_BASE_HEIGHT = 0.42;

function buildChevronGeometry() {
  const shape = new THREE.Shape();
  shape.moveTo(0, -0.11);
  shape.lineTo(0.18, 0.07);
  shape.lineTo(0.125, 0.125);
  shape.lineTo(0, 0.0);
  shape.lineTo(-0.125, 0.125);
  shape.lineTo(-0.18, 0.07);
  shape.closePath();
  return new THREE.ShapeGeometry(shape);
}

export function createGroundRing({ getSurfaceNormal = surfaceNormalAt } = {}) {
  const group = new THREE.Group();
  group.name = 'click-to-move-ground-ring';
  const normalVec = new THREE.Vector3();

  // Hover reticle: subtle marigold ring on valid walkable ground.
  const hoverGroup = new THREE.Group();
  hoverGroup.name = 'ground-hover-reticle';
  hoverGroup.visible = false;

  const hoverFill = createGroundLayer({
    geometry: new THREE.CircleGeometry(0.34, 48),
    name: 'ground-hover-fill',
    color: 0xf59e0b,
    opacity: 0.09,
    polygonOffset: -1,
    renderOrder: 5,
  });
  const hoverRing = createGroundLayer({
    geometry: new THREE.RingGeometry(0.31, 0.365, 48),
    name: 'ground-hover-ring',
    color: 0xffc640,
    opacity: 0.48,
    polygonOffset: -2,
    renderOrder: 6,
  });
  hoverGroup.add(hoverFill.mesh, hoverRing.mesh);

  // Active destination ring: luminous marigold concentric rings + ripple + floating chevron.
  const targetGroup = new THREE.Group();
  targetGroup.name = 'ground-destination-ring';
  targetGroup.visible = false;

  const targetBacking = createGroundLayer({
    geometry: new THREE.CircleGeometry(0.64, 64),
    name: 'ground-destination-backing',
    color: 0x1a1028,
    opacity: 0.34,
    polygonOffset: -1,
    renderOrder: 7,
  });
  const targetGlow = createGroundLayer({
    geometry: new THREE.CircleGeometry(0.58, 64),
    name: 'ground-destination-glow',
    color: 0xf59e0b,
    opacity: 0.18,
    polygonOffset: -1,
    renderOrder: 8,
  });
  const targetInnerRing = createGroundLayer({
    geometry: new THREE.RingGeometry(0.24, 0.31, 64),
    name: 'ground-destination-inner-ring',
    color: 0xfff0b8,
    opacity: 0.94,
    polygonOffset: -2,
    renderOrder: 9,
  });
  const targetOuterRing = createGroundLayer({
    geometry: new THREE.RingGeometry(0.49, 0.59, 64),
    name: 'ground-destination-outer-ring',
    color: 0xffd15c,
    opacity: 0.96,
    polygonOffset: -2,
    renderOrder: 10,
  });
  const targetRipple = createGroundLayer({
    geometry: new THREE.RingGeometry(0.52, 0.6, 64),
    name: 'ground-destination-ripple',
    color: 0xffe082,
    opacity: 0.72,
    polygonOffset: -3,
    renderOrder: 11,
  });

  const chevronGeo = buildChevronGeometry();
  const chevronMat = new THREE.MeshBasicMaterial({
    color: 0xffebb8,
    transparent: true,
    opacity: 0.95,
    side: THREE.DoubleSide,
    depthWrite: false,
    toneMapped: false,
    fog: false,
  });
  const chevronMesh = new THREE.Mesh(chevronGeo, chevronMat);
  chevronMesh.name = 'ground-destination-chevron';
  chevronMesh.position.set(0, CHEVRON_BASE_HEIGHT, 0);
  chevronMesh.renderOrder = 12;

  targetGroup.add(
    targetBacking.mesh,
    targetGlow.mesh,
    targetInnerRing.mesh,
    targetOuterRing.mesh,
    targetRipple.mesh,
    chevronMesh,
  );

  // Blocked destination ring: distinct coral-red ring + crossed X mark for unreachable clicks.
  const blockedGroup = new THREE.Group();
  blockedGroup.name = 'ground-blocked-ring';
  blockedGroup.visible = false;

  const blockedBacking = createGroundLayer({
    geometry: new THREE.CircleGeometry(0.56, 48),
    name: 'ground-blocked-backing',
    color: 0x260c12,
    opacity: 0.36,
    polygonOffset: -1,
    renderOrder: 13,
  });
  const blockedFill = createGroundLayer({
    geometry: new THREE.CircleGeometry(0.5, 48),
    name: 'ground-blocked-fill',
    color: 0xff5a5f,
    opacity: 0.18,
    polygonOffset: -1,
    renderOrder: 14,
  });
  const blockedRing = createGroundLayer({
    geometry: new THREE.RingGeometry(0.39, 0.5, 48),
    name: 'ground-blocked-outer-ring',
    color: 0xff6b6b,
    opacity: 0.94,
    polygonOffset: -2,
    renderOrder: 15,
  });
  const blockedCrossA = createGroundLayer({
    geometry: new THREE.PlaneGeometry(0.38, 0.075),
    name: 'ground-blocked-cross-a',
    color: 0xffb4b4,
    opacity: 0.94,
    polygonOffset: -3,
    renderOrder: 16,
  });
  blockedCrossA.mesh.rotation.z = Math.PI / 4;
  const blockedCrossB = createGroundLayer({
    geometry: new THREE.PlaneGeometry(0.38, 0.075),
    name: 'ground-blocked-cross-b',
    color: 0xffb4b4,
    opacity: 0.94,
    polygonOffset: -3,
    renderOrder: 17,
  });
  blockedCrossB.mesh.rotation.z = -Math.PI / 4;
  blockedGroup.add(
    blockedBacking.mesh,
    blockedFill.mesh,
    blockedRing.mesh,
    blockedCrossA.mesh,
    blockedCrossB.mesh,
  );

  group.add(hoverGroup, targetGroup, blockedGroup);

  const layers = [
    hoverFill,
    hoverRing,
    targetBacking,
    targetGlow,
    targetInnerRing,
    targetOuterRing,
    targetRipple,
    { geometry: chevronGeo, material: chevronMat, mesh: chevronMesh },
    blockedBacking,
    blockedFill,
    blockedRing,
    blockedCrossA,
    blockedCrossB,
  ];

  let activeBlockedRef = null;
  let activeBlockedStartedAt = 0;

  let lastState = {
    hoverVisible: false,
    targetVisible: false,
    blockedVisible: false,
    running: false,
    reducedMotion: false,
    rippleScale: 1,
    blockedScale: 1,
    chevronY: CHEVRON_BASE_HEIGHT,
    target: null,
    hover: null,
    blocked: null,
  };

  function update({
    hover = null,
    target = null,
    blocked = null,
    cameraPosition = null,
    ambientTime = 0,
    reducedMotion = false,
  } = {}) {
    const showHover = Boolean(hover);
    hoverGroup.visible = showHover;
    if (showHover) {
      hoverGroup.position.set(hover.x, hover.floor + RING_FLOOR_OFFSET, -hover.north);
      const hoverNormal = hover.normal ?? getSurfaceNormal?.(hover.x, hover.north, hover.floor);
      alignGroundGroupToNormal(hoverGroup, hoverNormal, normalVec);
    }

    const showTarget = Boolean(target);
    targetGroup.visible = showTarget;
    let rippleScale = 1;
    let chevronY = CHEVRON_BASE_HEIGHT;

    if (showTarget) {
      const running = Boolean(target.running);
      targetGroup.position.set(target.x, target.floor + RING_FLOOR_OFFSET, -target.north);
      const targetNormal =
        target.normal ?? getSurfaceNormal?.(target.x, target.north, target.floor);
      alignGroundGroupToNormal(targetGroup, targetNormal, normalVec);

      if (reducedMotion) {
        rippleScale = 1.28;
        chevronY = CHEVRON_BASE_HEIGHT;
        targetRipple.mesh.scale.set(rippleScale, rippleScale, 1);
        targetRipple.material.opacity = 0.42;
        targetOuterRing.mesh.scale.set(1, 1, 1);
        targetOuterRing.material.opacity = running ? 0.96 : 0.9;
        targetInnerRing.material.opacity = 0.88;
        targetGlow.material.opacity = running ? 0.2 : 0.15;
        chevronMat.opacity = 0.9;
      } else {
        const cycleSpeed = running ? 1.35 : 0.92;
        const phase = (ambientTime * cycleSpeed) % 1;
        rippleScale = 1 + phase * 0.92;
        const pulse = 0.5 + 0.5 * Math.sin(ambientTime * (running ? 5.2 : 3.2));
        chevronY = CHEVRON_BASE_HEIGHT + Math.sin(ambientTime * (running ? 4.8 : 3.0)) * 0.06;

        targetRipple.mesh.scale.set(rippleScale, rippleScale, 1);
        targetRipple.material.opacity = Math.max(0, (1 - phase) * (running ? 0.78 : 0.65));
        const outerScale = 1 + pulse * 0.04;
        targetOuterRing.mesh.scale.set(outerScale, outerScale, 1);
        targetOuterRing.material.opacity = (running ? 0.88 : 0.82) + pulse * 0.12;
        targetInnerRing.material.opacity = 0.8 + pulse * 0.14;
        targetGlow.material.opacity = (running ? 0.16 : 0.12) + pulse * 0.06;
        chevronMat.opacity = 0.78 + pulse * 0.18;
      }

      chevronMesh.position.y = chevronY;
      if (cameraPosition) {
        const dx = cameraPosition.x - targetGroup.position.x;
        const dz = cameraPosition.z - targetGroup.position.z;
        chevronMesh.rotation.y = Math.atan2(dx, dz);
      }
    }

    let activeBlocked = blocked;
    let progress = 0;
    let hasProgress = false;
    if (activeBlocked) {
      if (Number.isFinite(activeBlocked.progress)) {
        hasProgress = true;
        progress = Math.max(0, Math.min(1, activeBlocked.progress));
      } else {
        const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
        if (activeBlocked !== activeBlockedRef) {
          activeBlockedRef = activeBlocked;
          activeBlockedStartedAt = Number.isFinite(activeBlocked.startedAt)
            ? activeBlocked.startedAt
            : now;
        }
        const duration =
          Number.isFinite(activeBlocked.durationMs) && activeBlocked.durationMs > 0
            ? activeBlocked.durationMs
            : BLOCKED_RING_DURATION_MS;
        const elapsed = now - activeBlockedStartedAt;
        if (elapsed >= duration) {
          activeBlocked = null;
        } else {
          hasProgress = true;
          progress = Math.max(0, Math.min(1, elapsed / duration));
        }
      }
    } else {
      activeBlockedRef = null;
      activeBlockedStartedAt = 0;
    }

    const showBlocked = Boolean(activeBlocked);
    blockedGroup.visible = showBlocked;
    let blockedScale = 1;

    if (showBlocked) {
      blockedGroup.position.set(
        activeBlocked.x,
        activeBlocked.floor + RING_FLOOR_OFFSET,
        -activeBlocked.north,
      );
      const blockedNormal =
        activeBlocked.normal ??
        getSurfaceNormal?.(activeBlocked.x, activeBlocked.north, activeBlocked.floor);
      alignGroundGroupToNormal(blockedGroup, blockedNormal, normalVec);
      const fade = hasProgress ? Math.max(0, 1 - Math.max(0, (progress - 0.55) / 0.45)) : 1;

      if (reducedMotion) {
        blockedScale = 1;
        blockedRing.mesh.scale.set(1, 1, 1);
        blockedFill.mesh.scale.set(1, 1, 1);
        blockedBacking.material.opacity = 0.34;
        blockedFill.material.opacity = 0.18;
        blockedRing.material.opacity = 0.92;
        blockedCrossA.material.opacity = 0.92;
        blockedCrossB.material.opacity = 0.92;
      } else {
        const pulse = 0.5 + 0.5 * Math.sin(ambientTime * 14);
        blockedScale = 1 + pulse * 0.1 + progress * 0.12;
        blockedRing.mesh.scale.set(blockedScale, blockedScale, 1);
        blockedFill.mesh.scale.set(blockedScale, blockedScale, 1);
        blockedBacking.material.opacity = 0.36 * fade;
        blockedFill.material.opacity = (0.14 + pulse * 0.1) * fade;
        blockedRing.material.opacity = (0.86 + pulse * 0.12) * fade;
        blockedCrossA.material.opacity = 0.94 * fade;
        blockedCrossB.material.opacity = 0.94 * fade;
      }
    }

    lastState = {
      hoverVisible: showHover,
      targetVisible: showTarget,
      blockedVisible: showBlocked,
      running: Boolean(target?.running),
      reducedMotion: Boolean(reducedMotion),
      rippleScale,
      blockedScale,
      chevronY,
      target: target ? { ...target } : null,
      hover: hover ? { ...hover } : null,
      blocked: activeBlocked ? { ...activeBlocked } : null,
    };
    return lastState;
  }

  function getState() {
    return {
      ...lastState,
      target: lastState.target ? { ...lastState.target } : null,
      hover: lastState.hover ? { ...lastState.hover } : null,
      blocked: lastState.blocked ? { ...lastState.blocked } : null,
    };
  }

  function dispose() {
    for (const layer of layers) {
      layer.geometry.dispose();
      layer.material.dispose();
    }
  }

  return {
    group,
    blockedGroup,
    update,
    getState,
    dispose,
  };
}
