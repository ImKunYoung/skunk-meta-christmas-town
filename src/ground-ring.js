import * as THREE from 'three';
import { surfaceNormalAt } from '../shared/navigation.js';
import { alignGroundGroupToNormal } from './ground-layer.js';

export const BLOCKED_RING_DURATION_MS = 600;

const RING_FLOOR_OFFSET = 0.045;
const CHEVRON_BASE_HEIGHT = 0.42;

const GROUND_DISC_VERTEX_SHADER = /* glsl */ `
attribute float aSlot;

uniform vec4 uHoverPos;
uniform vec4 uTargetPos;
uniform vec4 uBlockedPos;
uniform vec3 uHoverNormal;
uniform vec3 uTargetNormal;
uniform vec3 uBlockedNormal;

varying vec2 vLocal;
varying float vSlot;
varying float vActive;

vec3 alignXZToNormal(vec2 localXZ, vec3 n) {
  float k = 1.0 / (1.0 + n.y);
  vec3 colX = vec3(1.0 - n.x * n.x * k, -n.x, -n.x * n.z * k);
  vec3 colZ = vec3(-n.x * n.z * k, -n.z, 1.0 - n.z * n.z * k);
  return colX * localXZ.x + colZ * localXZ.y;
}

void main() {
  vec4 slotPos = uBlockedPos;
  vec3 slotNormal = uBlockedNormal;
  float halfExtent = 0.78;
  if (aSlot < 0.5) {
    slotPos = uHoverPos;
    slotNormal = uHoverNormal;
    halfExtent = 0.42;
  } else if (aSlot < 1.5) {
    slotPos = uTargetPos;
    slotNormal = uTargetNormal;
    halfExtent = 1.28;
  }

  vSlot = aSlot;
  vActive = slotPos.w;
  vLocal = position.xz * halfExtent;

  vec3 localOffset = alignXZToNormal(vLocal, slotNormal);
  vec3 worldPos = slotPos.xyz + localOffset * step(0.5, slotPos.w);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(worldPos, 1.0);
}
`;

const GROUND_DISC_FRAGMENT_SHADER = /* glsl */ `
uniform vec4 uTargetParams;
uniform vec4 uTargetInnerGlow;
uniform vec4 uBlockedParams;
uniform float uBlockedCrossOpacity;

varying vec2 vLocal;
varying float vSlot;
varying float vActive;

const float AA = 0.012;

vec4 compositeOver(vec4 src, vec4 dst) {
  float outA = src.a + dst.a * (1.0 - src.a);
  vec3 outRgb = outA > 0.0001
    ? (src.rgb * src.a + dst.rgb * dst.a * (1.0 - src.a)) / outA
    : vec3(0.0);
  return vec4(outRgb, outA);
}

float discMask(float r, float radius) {
  return 1.0 - smoothstep(radius - AA, radius + AA, r);
}

float ringMask(float r, float innerR, float outerR) {
  return smoothstep(innerR - AA, innerR + AA, r) * (1.0 - smoothstep(outerR - AA, outerR + AA, r));
}

float sdBox(vec2 p, vec2 b) {
  vec2 d = abs(p) - b;
  return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0);
}

void main() {
  if (vActive < 0.5) discard;

  float r = length(vLocal);
  vec4 outCol = vec4(0.0);

  if (vSlot < 0.5) {
    // Hover reticle: subtle marigold fill + crisp ring.
    float fillA = discMask(r, 0.34) * 0.09;
    outCol = compositeOver(vec4(0.9608, 0.6196, 0.0431, fillA), outCol);

    float ringA = ringMask(r, 0.31, 0.365) * 0.48;
    outCol = compositeOver(vec4(1.0, 0.7765, 0.2510, ringA), outCol);
  } else if (vSlot < 1.5) {
    // Active destination ring: backing + glow + inner ring + outer ring + expanding ripple.
    float rippleScale = uTargetParams.x;
    float rippleOpacity = uTargetParams.y;
    float outerScale = uTargetParams.z;
    float outerOpacity = uTargetParams.w;

    float innerOpacity = uTargetInnerGlow.x;
    float glowOpacity = uTargetInnerGlow.y;
    float backingOpacity = uTargetInnerGlow.z;

    float backingA = discMask(r, 0.64) * backingOpacity;
    outCol = compositeOver(vec4(0.1020, 0.0627, 0.1569, backingA), outCol);

    float glowA = discMask(r, 0.58) * glowOpacity;
    outCol = compositeOver(vec4(0.9608, 0.6196, 0.0431, glowA), outCol);

    float innerA = ringMask(r, 0.24, 0.31) * innerOpacity;
    outCol = compositeOver(vec4(1.0, 0.9412, 0.7216, innerA), outCol);

    float outerA = ringMask(r, 0.49 * outerScale, 0.59 * outerScale) * outerOpacity;
    outCol = compositeOver(vec4(1.0, 0.8196, 0.3608, outerA), outCol);

    float rippleA = ringMask(r, 0.52 * rippleScale, 0.60 * rippleScale) * rippleOpacity;
    outCol = compositeOver(vec4(1.0, 0.8784, 0.5098, rippleA), outCol);
  } else {
    // Blocked ring: backing + fill + outer ring + single-pass SDF X cross (zero z-fighting).
    float blockedScale = uBlockedParams.x;
    float backingOpacity = uBlockedParams.y;
    float fillOpacity = uBlockedParams.z;
    float ringOpacity = uBlockedParams.w;

    float backingA = discMask(r, 0.56) * backingOpacity;
    outCol = compositeOver(vec4(0.1490, 0.0471, 0.0706, backingA), outCol);

    float fillA = discMask(r, 0.50 * blockedScale) * fillOpacity;
    outCol = compositeOver(vec4(1.0, 0.3529, 0.3725, fillA), outCol);

    float ringA = ringMask(r, 0.39 * blockedScale, 0.50 * blockedScale) * ringOpacity;
    outCol = compositeOver(vec4(1.0, 0.4196, 0.4196, ringA), outCol);

    const float INV_SQRT2 = 0.70710678;
    vec2 rotP = vec2(
      (vLocal.x + vLocal.y) * INV_SQRT2,
      (vLocal.y - vLocal.x) * INV_SQRT2
    );
    float dCross = min(
      sdBox(rotP, vec2(0.19, 0.0375)),
      sdBox(rotP, vec2(0.0375, 0.19))
    );
    float crossA = (1.0 - smoothstep(-AA, AA, dCross)) * uBlockedCrossOpacity;
    outCol = compositeOver(vec4(1.0, 0.7059, 0.7059, crossA), outCol);
  }

  if (outCol.a < 0.002) discard;
  gl_FragColor = outCol;
}
`;

function buildGroundDiscGeometry() {
  // Three unit quads in XZ, tagged with aSlot (0 = hover, 1 = target, 2 = blocked).
  const positions = new Float32Array(3 * 4 * 3);
  const slots = new Float32Array(3 * 4);
  const indices = new Uint16Array(3 * 6);

  const corners = [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ];

  for (let slot = 0; slot < 3; slot++) {
    const vBase = slot * 4;
    for (let c = 0; c < 4; c++) {
      const vi = vBase + c;
      positions[vi * 3] = corners[c][0];
      positions[vi * 3 + 1] = 0;
      positions[vi * 3 + 2] = corners[c][1];
      slots[vi] = slot;
    }
    const iBase = slot * 6;
    indices[iBase] = vBase;
    indices[iBase + 1] = vBase + 1;
    indices[iBase + 2] = vBase + 2;
    indices[iBase + 3] = vBase;
    indices[iBase + 4] = vBase + 2;
    indices[iBase + 5] = vBase + 3;
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('aSlot', new THREE.BufferAttribute(slots, 1));
  geometry.setIndex(new THREE.BufferAttribute(indices, 1));
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);
  return geometry;
}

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

function setNormalUniform(targetVec, normal) {
  if (
    !normal ||
    !Number.isFinite(normal.x) ||
    !Number.isFinite(normal.y) ||
    !Number.isFinite(normal.z)
  ) {
    targetVec.set(0, 1, 0);
    return;
  }
  const len = Math.hypot(normal.x, normal.y, normal.z);
  if (len <= 1e-6) {
    targetVec.set(0, 1, 0);
    return;
  }
  const sign = normal.y < 0 ? -1 : 1;
  targetVec.set((normal.x / len) * sign, (normal.y / len) * sign, (normal.z / len) * sign);
}

export function createGroundRing({ getSurfaceNormal = surfaceNormalAt } = {}) {
  const group = new THREE.Group();
  group.name = 'click-to-move-ground-ring';
  const normalVec = new THREE.Vector3();

  // Consolidated single shader-driven ground mesh covering hover, destination, ripple, and blocked.
  const discGeo = buildGroundDiscGeometry();
  const discMat = new THREE.ShaderMaterial({
    vertexShader: GROUND_DISC_VERTEX_SHADER,
    fragmentShader: GROUND_DISC_FRAGMENT_SHADER,
    uniforms: {
      uHoverPos: { value: new THREE.Vector4(0, 0, 0, 0) },
      uTargetPos: { value: new THREE.Vector4(0, 0, 0, 0) },
      uBlockedPos: { value: new THREE.Vector4(0, 0, 0, 0) },
      uHoverNormal: { value: new THREE.Vector3(0, 1, 0) },
      uTargetNormal: { value: new THREE.Vector3(0, 1, 0) },
      uBlockedNormal: { value: new THREE.Vector3(0, 1, 0) },
      uTargetParams: { value: new THREE.Vector4(1, 0.72, 1, 0.96) },
      uTargetInnerGlow: { value: new THREE.Vector4(0.94, 0.18, 0.34, 0) },
      uBlockedParams: { value: new THREE.Vector4(1, 0.36, 0.18, 0.94) },
      uBlockedCrossOpacity: { value: 0.94 },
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
  const groundDiscMesh = new THREE.Mesh(discGeo, discMat);
  groundDiscMesh.name = 'ground-ring-disc';
  groundDiscMesh.renderOrder = 6;
  groundDiscMesh.frustumCulled = false;
  groundDiscMesh.visible = false;

  // Floating destination chevron (2nd mesh).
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
  chevronMesh.renderOrder = 7;
  chevronMesh.visible = false;

  // Lightweight visibility-only marker group (0 meshes) preserved for external/test state checks.
  const blockedGroup = new THREE.Group();
  blockedGroup.name = 'ground-blocked-ring';
  blockedGroup.visible = false;

  group.add(groundDiscMesh, chevronMesh, blockedGroup);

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
    if (showHover) {
      discMat.uniforms.uHoverPos.value.set(
        hover.x,
        hover.floor + RING_FLOOR_OFFSET,
        -hover.north,
        1,
      );
      const hoverNormal = hover.normal ?? getSurfaceNormal?.(hover.x, hover.north, hover.floor);
      setNormalUniform(discMat.uniforms.uHoverNormal.value, hoverNormal);
    } else {
      discMat.uniforms.uHoverPos.value.w = 0;
    }

    const showTarget = Boolean(target);
    chevronMesh.visible = showTarget;
    let rippleScale = 1;
    let chevronY = CHEVRON_BASE_HEIGHT;

    if (showTarget) {
      const running = Boolean(target.running);
      const tx = target.x;
      const ty = target.floor + RING_FLOOR_OFFSET;
      const tz = -target.north;
      discMat.uniforms.uTargetPos.value.set(tx, ty, tz, 1);
      const targetNormal =
        target.normal ?? getSurfaceNormal?.(target.x, target.north, target.floor);
      setNormalUniform(discMat.uniforms.uTargetNormal.value, targetNormal);

      let rippleOpacity;
      let outerScale;
      let outerOpacity;
      let innerOpacity;
      let glowOpacity;

      if (reducedMotion) {
        rippleScale = 1.28;
        chevronY = CHEVRON_BASE_HEIGHT;
        rippleOpacity = 0.42;
        outerScale = 1;
        outerOpacity = running ? 0.96 : 0.9;
        innerOpacity = 0.88;
        glowOpacity = running ? 0.2 : 0.15;
        chevronMat.opacity = 0.9;
      } else {
        const cycleSpeed = running ? 1.35 : 0.92;
        const phase = (ambientTime * cycleSpeed) % 1;
        rippleScale = 1 + phase * 0.92;
        const pulse = 0.5 + 0.5 * Math.sin(ambientTime * (running ? 5.2 : 3.2));
        chevronY = CHEVRON_BASE_HEIGHT + Math.sin(ambientTime * (running ? 4.8 : 3.0)) * 0.06;

        rippleOpacity = Math.max(0, (1 - phase) * (running ? 0.78 : 0.65));
        outerScale = 1 + pulse * 0.04;
        outerOpacity = (running ? 0.88 : 0.82) + pulse * 0.12;
        innerOpacity = 0.8 + pulse * 0.14;
        glowOpacity = (running ? 0.16 : 0.12) + pulse * 0.06;
        chevronMat.opacity = 0.78 + pulse * 0.18;
      }

      discMat.uniforms.uTargetParams.value.set(
        rippleScale,
        rippleOpacity,
        outerScale,
        outerOpacity,
      );
      discMat.uniforms.uTargetInnerGlow.value.set(innerOpacity, glowOpacity, 0.34, 0);

      chevronMesh.position.set(tx, ty + chevronY, tz);
      if (cameraPosition) {
        const dx = cameraPosition.x - tx;
        const dz = cameraPosition.z - tz;
        chevronMesh.rotation.y = Math.atan2(dx, dz);
      }
    } else {
      discMat.uniforms.uTargetPos.value.w = 0;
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
      const bx = activeBlocked.x;
      const by = activeBlocked.floor + RING_FLOOR_OFFSET;
      const bz = -activeBlocked.north;
      blockedGroup.position.set(bx, by, bz);
      discMat.uniforms.uBlockedPos.value.set(bx, by, bz, 1);
      const blockedNormal =
        activeBlocked.normal ??
        getSurfaceNormal?.(activeBlocked.x, activeBlocked.north, activeBlocked.floor);
      setNormalUniform(discMat.uniforms.uBlockedNormal.value, blockedNormal);
      alignGroundGroupToNormal(blockedGroup, blockedNormal, normalVec);
      const fade = hasProgress ? Math.max(0, 1 - Math.max(0, (progress - 0.55) / 0.45)) : 1;

      if (reducedMotion) {
        blockedScale = 1;
        discMat.uniforms.uBlockedParams.value.set(1, 0.34, 0.18, 0.92);
        discMat.uniforms.uBlockedCrossOpacity.value = 0.92;
      } else {
        const pulse = 0.5 + 0.5 * Math.sin(ambientTime * 14);
        blockedScale = 1 + pulse * 0.1 + progress * 0.12;
        discMat.uniforms.uBlockedParams.value.set(
          blockedScale,
          0.36 * fade,
          (0.14 + pulse * 0.1) * fade,
          (0.86 + pulse * 0.12) * fade,
        );
        discMat.uniforms.uBlockedCrossOpacity.value = 0.94 * fade;
      }
    } else {
      discMat.uniforms.uBlockedPos.value.w = 0;
    }

    groundDiscMesh.visible = showHover || showTarget || showBlocked;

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
    discGeo.dispose();
    discMat.dispose();
    chevronGeo.dispose();
    chevronMat.dispose();
  }

  return {
    group,
    groundDiscMesh,
    chevronMesh,
    blockedGroup,
    update,
    getState,
    dispose,
  };
}
