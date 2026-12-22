import { BoxGeometry, CylinderGeometry, Group, Mesh, MeshStandardMaterial, SphereGeometry } from 'three';

export const headGeo = new SphereGeometry(1, 12, 9);
export const boxGeo = new BoxGeometry(1, 1, 1);
export const torsoGeo = new CylinderGeometry(0.235, 0.168, 0.53, 8);

export const boneMat = new MeshStandardMaterial({ color: 0xffe8c8, roughness: 0.84 });
export const cheekMat = new MeshStandardMaterial({ color: 0xcb8d58, roughness: 0.76 });
export const pantsMat = new MeshStandardMaterial({ color: 0x29223d, roughness: 0.81 });
export const eyeMat = new MeshStandardMaterial({ color: 0x24162c, roughness: 0.9 });
export const shoeMat = new MeshStandardMaterial({ color: 0x1b1828, roughness: 0.77 });

export function addPiece(parent, geo, mat, x, y, z, sx = 1, sy = 1, sz = 1) {
  const m = new Mesh(geo, mat);
  m.position.set(x, y, z);
  m.scale.set(sx, sy, sz);
  parent.add(m);
  return m;
}

export function buildCalaveraRig(coatMaterial, options = {}) {
  const {
    bone = boneMat,
    pants = pantsMat,
    eye = eyeMat,
    shoe = shoeMat,
    cheek = cheekMat,
  } = options;

  const root = new Group();
  const body = new Group();
  root.add(body);

  addPiece(body, torsoGeo, coatMaterial, 0, 1.022, 0, 1, 1, 0.72);
  addPiece(body, boxGeo, pants, 0, 0.785, 0, 0.34, 0.17, 0.24);
  addPiece(body, boxGeo, bone, 0, 1.319, 0, 0.091, 0.15, 0.083);
  addPiece(body, headGeo, bone, 0, 1.541, 0, 0.204, 0.223, 0.158);
  addPiece(body, headGeo, bone, 0, 1.408, -0.026, 0.133, 0.108, 0.122);
  for (const side of [-1, 1]) {
    addPiece(body, headGeo, eye, side * 0.091, 1.554, -0.142, 0.065, 0.074, 0.034);
    addPiece(body, headGeo, cheek, side * 0.132, 1.464, -0.125, 0.039, 0.035, 0.019);
  }
  addPiece(body, headGeo, eye, 0, 1.493, -0.157, 0.028, 0.033, 0.019);

  const limbs = [];
  for (const side of [-1, 1]) {
    const leg = new Group();
    leg.position.set(side * 0.106, 0.741, 0);
    addPiece(leg, boxGeo, pants, 0, -0.312, 0, 0.15, 0.627, 0.16);
    addPiece(leg, boxGeo, shoe, 0, -0.682, -0.057, 0.181, 0.102, 0.27);
    body.add(leg);

    const arm = new Group();
    arm.position.set(side * 0.229, 1.227, 0);
    arm.rotation.z = side * 0.12;
    addPiece(arm, boxGeo, coatMaterial, side * 0.022, -0.222, 0, 0.124, 0.49, 0.141);
    addPiece(arm, headGeo, bone, side * 0.025, -0.505, 0, 0.071, 0.101, 0.063);
    body.add(arm);
    limbs.push([leg, arm, side]);
  }

  return { root, body, limbs };
}

export function projectNameplate(label, x, y, z, camera, frameW, frameH, maxDistSq, scratchVec) {
  scratchVec.set(x, y, z);
  if (scratchVec.distanceToSquared(camera.position) >= maxDistSq) {
    label.hidden = true;
    return;
  }
  scratchVec.project(camera);
  const onScreen = scratchVec.z >= -1 && scratchVec.z <= 1 && Math.abs(scratchVec.x) <= 1 && Math.abs(scratchVec.y) <= 1;
  label.hidden = !onScreen;
  if (onScreen) {
    label.style.transform = `translate3d(${(scratchVec.x * 0.5 + 0.5) * frameW}px,${(0.5 - scratchVec.y * 0.5) * frameH}px,0) translate(-50%,-100%)`;
  }
}
