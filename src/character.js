import { Mesh, MeshStandardMaterial, RingGeometry, Vector3 } from 'three';
import { addPiece, boneMat, boxGeo, buildCalaveraRig, cheekMat, headGeo, projectNameplate } from './calavera.js';

const ring = new RingGeometry(0.31, 0.343, 32);
const ringTone = new MeshStandardMaterial({ color: 0xffc378, emissive: 0xe19e6e, emissiveIntensity: 0.5 });

export function createCharacter(scene, names, player) {
  const coat = new MeshStandardMaterial({ color: player.color, roughness: 0.81 });
  const { root, body, limbs } = buildCalaveraRig(coat);
  root.position.set(player.x, player.floor, -player.north);
  scene.add(root);

  addPiece(body, boxGeo, cheekMat, 0, 1.205, -0.13, 0.113, 0.105, 0.087);
  for (const side of [-1, 1]) {
    addPiece(body, boxGeo, boneMat, side * 0.07, 1.427, -0.136, 0.065, 0.041, 0.028);
  }
  addPiece(body, headGeo, coat, 0, 1.677, -0.112, 0.039, 0.043, 0.024);

  const marker = new Mesh(ring, ringTone);
  marker.rotation.x = -Math.PI / 2;
  marker.position.y = 0.027;
  root.add(marker);

  const label = document.createElement('span');
  label.className = 'avatar-name';
  label.textContent = player.name;
  label.style.setProperty('--avatar-color', player.color);
  label.hidden = true;
  names.append(label);
  root.rotation.y = -player.angle;
  const target = root.position.clone();
  const projected = new Vector3();
  let angle = player.angle;
  let stride = 0;
  let pace = 0;

  return {
    update({ x, north, floor, angle: heading }) {
      target.set(x, floor, -north);
      angle = heading;
    },
    animate(camera, frameWidth, frameHeight, dt) {
      const dx = target.x - root.position.x;
      const dz = target.z - root.position.z;
      const follow = 1 - Math.exp(-dt * 17);
      const da = -angle - root.rotation.y;
      root.rotation.y += Math.atan2(Math.sin(da), Math.cos(da)) * (1 - Math.exp(-dt * 16));
      root.position.lerp(target, follow);
      const speed = dt ? Math.hypot(dx, dz) * follow / dt : 0;
      const moving = Math.min(1, speed / 2.8);
      pace += (moving - pace) * (1 - Math.exp(-dt * 13));
      stride += dt * (8 + moving * 2.5);
      body.position.y = Math.abs(Math.sin(stride)) * pace * 0.029;
      for (const [leg, arm, side] of limbs) {
        const swing = Math.sin(stride) * pace * side;
        leg.rotation.x = swing * 0.58;
        arm.rotation.x = -swing * 0.43;
      }
      projectNameplate(
        label,
        root.position.x,
        root.position.y + 1.91,
        root.position.z,
        camera,
        frameWidth,
        frameHeight,
        30 ** 2,
        projected,
      );
    },
    dispose() {
      scene.remove(root);
      label.remove();
      coat.dispose();
    },
  };
}
