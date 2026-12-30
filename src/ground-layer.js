import * as THREE from 'three';

const UP_VECTOR = new THREE.Vector3(0, 1, 0);

export function alignGroundGroupToNormal(targetGroup, normal, scratchVec = new THREE.Vector3()) {
  if (
    !normal ||
    !Number.isFinite(normal.x) ||
    !Number.isFinite(normal.y) ||
    !Number.isFinite(normal.z)
  ) {
    targetGroup.quaternion.identity();
    return;
  }
  const len = Math.hypot(normal.x, normal.y, normal.z);
  if (len <= 1e-6) {
    targetGroup.quaternion.identity();
    return;
  }
  scratchVec.set(normal.x / len, normal.y / len, normal.z / len);
  if (scratchVec.y < 0) scratchVec.negate();
  targetGroup.quaternion.setFromUnitVectors(UP_VECTOR, scratchVec);
}

export function createGroundLayer({ geometry, name, color, opacity, polygonOffset, renderOrder }) {
  const material = new THREE.MeshBasicMaterial({
    color,
    transparent: true,
    opacity,
    side: THREE.DoubleSide,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: polygonOffset,
    polygonOffsetUnits: polygonOffset,
    toneMapped: false,
    fog: false,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = name;
  mesh.rotation.x = -Math.PI / 2;
  mesh.renderOrder = renderOrder;
  return { geometry, material, mesh };
}
