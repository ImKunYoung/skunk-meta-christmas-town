import * as THREE from 'three';
import { transit } from '../shared/navigation.js';

const TROLLEY_SPEED = 12.0; // metres/sec along the scenic viaduct loop
const STATION_DWELL = 6.0;  // seconds paused at each station
const CABLE_CYCLE = 52.0;   // seconds one-way + dwell

function makeMat(hex, emissive = 0, emIntensity = 0, roughness = 0.55) {
  return new THREE.MeshStandardMaterial({
    color: hex,
    roughness,
    ...(emissive ? { emissive, emissiveIntensity: emIntensity } : {}),
  });
}

function buildVintageTrolley(bodyHex, trimHex, stripeHex) {
  /**
   * Vintage Coco elevated streetcar with open front & rear observation decks,
   * glowing stained interior windows, brass headlamp, roof pantograph & conductor!
   * Local forward is +Z (we align to track tangent).
   */
  const group = new THREE.Group();
  const bodyMat = makeMat(bodyHex, 0, 0, 0.52);
  const trimMat = makeMat(trimHex, 0, 0, 0.45);
  const stripeMat = makeMat(stripeHex, stripeHex, 0.65, 0.35);
  const ironMat = makeMat(0x1f2d3d, 0, 0, 0.48);
  const roofMat = makeMat(0x3a2648, 0, 0, 0.6);
  const winGlow = makeMat(0xffe19c, 0xffc14d, 2.3, 0.2);
  const lampGlow = makeMat(0xfff4c8, 0xffdb7a, 3.2, 0.2);
  const ivoryMat = makeMat(0xfff0cc, 0, 0, 0.7);
  const woodMat = makeMat(0x5d3028, 0, 0, 0.65);

  const addBox = (w, h, d, x, y, z, mat) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    m.position.set(x, y, z);
    group.add(m);
    return m;
  };

  // Undercarriage chassis & bogies
  addBox(2.25, 0.45, 7.6, 0, 0.45, 0, ironMat);
  for (const wz of [-2.4, 2.4]) {
    for (const wx of [-0.88, 0.88]) {
      const wheel = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.32, 0.16, 12), trimMat);
      wheel.rotation.z = Math.PI / 2;
      wheel.position.set(wx, 0.32, wz);
      group.add(wheel);
    }
  }
  // Open observation floor deck (front & rear balconies like Miguel & Héctor's trolley in Image 4!)
  addBox(2.42, 0.18, 8.2, 0, 0.72, 0, woodMat);
  addBox(2.48, 0.10, 8.3, 0, 0.68, 0, stripeMat);

  // Enclosed passenger cabin in middle (z ∈ [-2.3, +2.3])
  addBox(2.38, 1.05, 4.6, 0, 1.32, 0, bodyMat);
  addBox(2.44, 0.14, 4.7, 0, 1.88, 0, trimMat);
  // Glowing cabin windows along both sides & ends
  for (const sx of [-1.18, 1.18]) {
    for (const wz of [-1.5, -0.5, 0.5, 1.5]) {
      addBox(0.08, 0.96, 0.74, sx, 2.38, wz, winGlow);
      addBox(0.11, 1.04, 0.10, sx, 2.38, wz - 0.44, bodyMat);
    }
  }
  for (const ez of [-2.3, 2.3]) {
    addBox(1.9, 1.0, 0.12, 0, 2.38, ez, winGlow);
    addBox(2.38, 0.45, 0.16, 0, 3.05, ez, bodyMat);
  }
  // Upper clerestory arched roof + glowing fairy-light eaves
  addBox(2.58, 0.24, 8.2, 0, 3.35, 0, roofMat);
  addBox(1.85, 0.34, 6.4, 0, 3.62, 0, bodyMat);
  addBox(1.92, 0.10, 6.5, 0, 3.50, 0, winGlow);
  for (const sx of [-1.31, 1.31]) {
    addBox(0.09, 0.11, 8.25, sx, 3.32, 0, stripeMat);
  }

  // Open Front & Rear Observation Balconies (z = ±3.2..±4.05, iron railings & corner posts!)
  for (const sz of [-1, 1]) {
    const endZ = sz * 4.02;
    addBox(2.38, 0.10, 0.10, 0, 1.65, endZ, trimMat);
    addBox(2.38, 0.62, 0.08, 0, 1.15, endZ, ironMat);
    for (const sx of [-1.12, 1.12]) {
      addBox(0.09, 2.55, 0.09, sx, 2.02, endZ, ironMat);
      addBox(0.09, 0.85, 1.65, sx, 1.22, sz * 3.18, ironMat);
      addBox(0.11, 0.10, 1.72, sx, 1.66, sz * 3.18, trimMat);
    }
    // Glowing brass headlamp & destination sign
    const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.24, 10, 8), lampGlow);
    lamp.position.set(0, 1.45, sz * 4.16);
    group.add(lamp);
    addBox(1.4, 0.26, 0.12, 0, 3.45, sz * 4.10, lampGlow);
  }

  // Overhead trolley pantograph & glowing roof bell
  addBox(0.12, 0.95, 0.12, 0, 4.15, 0, ironMat);
  addBox(1.4, 0.10, 0.12, 0, 4.65, 0, trimMat);
  const bell = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.20, 0.24, 8), trimMat);
  bell.position.set(0, 3.92, 2.6);
  group.add(bell);

  // Charming Skeleton Conductor on front deck!
  const condHead = new THREE.Mesh(new THREE.SphereGeometry(0.19, 8, 7), ivoryMat);
  condHead.position.set(-0.55, 2.15, 3.25);
  const condBody = addBox(0.36, 0.72, 0.24, -0.55, 1.55, 3.25, ironMat);
  const condHat = new THREE.Mesh(new THREE.CylinderGeometry(0.20, 0.23, 0.14, 8), trimMat);
  condHat.position.set(-0.55, 2.36, 3.25);
  group.add(condHead, condBody, condHat);

  return group;
}

function buildGondolaCabin(accentHex) {
  /**
   * Vintage Coco suspended Sky Cable Car (Teleférico) cabin hanging cleanly beneath the cable!
   * Local y = 0 is the cable attachment point; cabin floor hangs at y = -4.2m.
   */
  const group = new THREE.Group();
  const ironMat = makeMat(0x1f3042, 0, 0, 0.45);
  const goldMat = makeMat(0xf0ad58, 0xf0ad58, 0.35, 0.4);
  const accentMat = makeMat(accentHex, accentHex, 0.85, 0.3);
  const cabinMat = makeMat(0x8e2a5c, 0, 0, 0.55);
  const glowMat = makeMat(0xffe7a8, 0xffbf48, 2.4, 0.2);

  const addBox = (w, h, d, x, y, z, mat) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    m.position.set(x, y, z);
    group.add(m);
  };

  // Overhead cable clamp wheel & suspension hanger arm
  addBox(0.45, 0.32, 1.15, 0, 0.05, 0, goldMat);
  addBox(0.14, 1.65, 0.14, 0, -0.82, 0, ironMat);
  // Ornate cabin roof with glowing fairy lights
  addBox(2.55, 0.24, 2.75, 0, -1.72, 0, cabinMat);
  addBox(2.65, 0.11, 2.85, 0, -1.70, 0, accentMat);
  // Open panoramic window corner posts
  for (const sx of [-1.15, 1.15]) {
    for (const sz of [-1.25, 1.25]) {
      addBox(0.12, 2.35, 0.12, sx, -2.95, sz, ironMat);
    }
  }
  // Waist-high cabin walls & floor (floor at y = -4.12!)
  addBox(2.42, 0.92, 0.12, 0, -3.65, -1.26, cabinMat);
  addBox(2.42, 0.92, 0.12, 0, -3.65, 1.26, cabinMat);
  addBox(0.12, 0.92, 2.52, -1.18, -3.65, 0, cabinMat);
  addBox(0.12, 0.92, 2.52, 1.18, -3.65, 0, cabinMat);
  addBox(2.48, 0.18, 2.66, 0, -4.16, 0, goldMat);
  // Warm interior hanging lantern
  const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.20, 8, 6), glowMat);
  lamp.position.set(0, -2.10, 0);
  group.add(lamp);

  return group;
}

function buildSplineSampler(rawPoints, closed) {
  const pts = rawPoints.map(([x, north, z]) => new THREE.Vector3(x, z, -north));
  const curve = new THREE.CatmullRomCurve3(pts, closed, 'centripetal', 0.45);
  const length = curve.getLength();
  return { curve, length };
}

export function createTransitSystem(scene) {
  const trolleys = [];
  const cablecars = [];
  const trolleyStations = transit.trolley?.stations ?? [];

  if (transit.trolley?.points?.length >= 4) {
    const sampler = buildSplineSampler(transit.trolley.points, true);
    const styles = [
      { id: 'trolley-red', name: 'Tranvía Rojo (빨간 전망 트램)', body: 0xb8293d, trim: 0xf0ad55, stripe: 0xffc645, offset: 0.0 },
      { id: 'trolley-pink', name: 'Tranvía Rosa (분홍 축제 트램)', body: 0xd93ca6, trim: 0xffd166, stripe: 0x55fff4, offset: 0.333 },
      { id: 'trolley-gold', name: 'Tranvía Dorado (황금 마리골드 트램)', body: 0xe68a2e, trim: 0x9b2d5e, stripe: 0xff62ec, offset: 0.667 },
    ];
    for (const s of styles) {
      const mesh = buildVintageTrolley(s.body, s.trim, s.stripe);
      scene.add(mesh);
      trolleys.push({
        ...s,
        sampler,
        mesh,
        t: s.offset,
        dwell: 0,
        lastStationIdx: -1,
        pos: new THREE.Vector3(),
        tangent: new THREE.Vector3(0, 0, -1),
        heading: 0,
        stoppedAt: null,
      });
    }
  }

  for (const line of transit.cablecars ?? []) {
    if (!line.points || line.points.length < 2) continue;
    const sampler = buildSplineSampler(line.points, false);
    const accent = line.color === 'aqua' ? 0x45fff4 : 0xff36c8;
    for (let k = 0; k < 2; k++) {
      const mesh = buildGondolaCabin(accent);
      scene.add(mesh);
      cablecars.push({
        id: `${line.id}-${k}`,
        lineId: line.id,
        name: line.name,
        start: line.start,
        end: line.end,
        sampler,
        mesh,
        phase: k * Math.PI,
        u: k,
        pos: new THREE.Vector3(),
        heading: 0,
      });
    }
  }

  const tmpPos = new THREE.Vector3();
  const tmpTan = new THREE.Vector3();

  function update(time, dt, onStationChime) {
    // Update all 3 circulating Vintage Trolleys
    for (const tr of trolleys) {
      if (tr.dwell > 0) {
        tr.dwell = Math.max(0, tr.dwell - dt);
        if (tr.dwell === 0) tr.stoppedAt = null;
      } else {
        const prevT = tr.t;
        const stepT = (TROLLEY_SPEED * dt) / tr.sampler.length;
        tr.t = (tr.t + stepT) % 1;
        // Check station arrival crossing
        for (let i = 0; i < trolleyStations.length; i++) {
          const st = trolleyStations[i];
          const crossed = (prevT < st.t && tr.t >= st.t) || (prevT > 0.95 && tr.t < 0.05 && st.t < 0.05);
          if (crossed && tr.lastStationIdx !== i) {
            tr.t = st.t;
            tr.dwell = STATION_DWELL;
            tr.lastStationIdx = i;
            tr.stoppedAt = st;
            onStationChime?.(tr, st);
            break;
          }
        }
      }
      tr.sampler.curve.getPointAt(tr.t, tmpPos);
      tr.sampler.curve.getTangentAt(tr.t, tmpTan);
      tr.pos.copy(tmpPos);
      tr.tangent.copy(tmpTan);
      tr.mesh.position.copy(tmpPos);
      // Orient trolley smoothly along 3D tangent (nose facing +Z)
      const lookTarget = tmpPos.clone().add(tmpTan);
      tr.mesh.lookAt(lookTarget);
      tr.heading = Math.atan2(tmpTan.x, -tmpTan.z);
    }

    // Update all 4 swaying Sky Cable Cars (Teleférico Gondolas)
    for (const cc of cablecars) {
      const cycle = ((time / CABLE_CYCLE) + cc.phase / (Math.PI * 2)) % 2;
      // Smooth sine-eased motion with brief terminal pause
      let raw = cycle <= 1 ? cycle : 2 - cycle;
      // Hold softly at both ends (first/last 8% of half-cycle)
      const u = THREE.MathUtils.clamp((raw - 0.08) / 0.84, 0, 1);
      cc.u = u * u * (3 - 2 * u);
      cc.sampler.curve.getPointAt(cc.u, tmpPos);
      cc.sampler.curve.getTangentAt(cc.u, tmpTan);
      cc.pos.copy(tmpPos);
      cc.mesh.position.copy(tmpPos);
      const yaw = Math.atan2(tmpTan.x, tmpTan.z);
      cc.mesh.rotation.set(
        Math.sin(time * 1.4 + cc.phase) * 0.025,
        yaw,
        Math.cos(time * 1.15 + cc.phase) * 0.032,
      );
      cc.heading = Math.atan2(tmpTan.x, -tmpTan.z);
    }
  }

  function nearestBoardable(x, north, floor) {
    // 1. Check Trolley Stations (4 stations around the 4x city!)
    for (const st of trolleyStations) {
      const d = Math.hypot(x - st.platform[0], north - st.platform[1]);
      if (d <= 12.0 && Math.abs(floor - st.platform[2]) <= 3.5) {
        // Pick the trolley closest to this station!
        let bestTr = trolleys[0];
        let bestDist = Infinity;
        for (const tr of trolleys) {
          const td = Math.hypot(tr.pos.x - st.track[0], -tr.pos.z - st.track[1]);
          if (td < bestDist) {
            bestDist = td;
            bestTr = tr;
          }
        }
        return {
          kind: 'trolley',
          vehicle: bestTr,
          station: st,
          label: `Board ${bestTr.name} · ${st.name}`,
        };
      }
    }
    // 2. Check Sky Cable Car (Teleférico) Terminals!
    for (const line of transit.cablecars ?? []) {
      for (const endKey of ['start', 'end']) {
        const term = line[endKey];
        const d = Math.hypot(x - term.platform[0], north - term.platform[1]);
        if (d <= 10.5 && Math.abs(floor - term.platform[2]) <= 3.2) {
          const lineCars = cablecars.filter(c => c.lineId === line.id);
          const targetU = endKey === 'start' ? 0 : 1;
          const bestCar = lineCars.reduce((a, b) => Math.abs(a.u - targetU) < Math.abs(b.u - targetU) ? a : b);
          return {
            kind: 'cablecar',
            vehicle: bestCar,
            station: { id: `${line.id}:${endKey}`, name: term.name, platform: term.platform },
            label: `Ride ${line.name} · ${term.name}`,
          };
        }
      }
    }
    return null;
  }

  function getRiderPose(ride) {
    if (ride.kind === 'trolley') {
      const tr = ride.vehicle;
      // Stand right on the open observation balcony deck (3.1m rear of center, +0.85m above rail)!
      const deckWorld = new THREE.Vector3(0, 0.85, -3.15).applyMatrix4(tr.mesh.matrixWorld);
      let nearStation = tr.stoppedAt;
      if (!nearStation) {
        for (const st of trolleyStations) {
          if (Math.hypot(deckWorld.x - st.track[0], -deckWorld.z - st.track[1]) < 22) {
            nearStation = st;
            break;
          }
        }
      }
      return {
        x: deckWorld.x,
        north: -deckWorld.z,
        floor: deckWorld.y,
        heading: tr.heading,
        nearStation,
      };
    }
    const cc = ride.vehicle;
    const cabinFloor = new THREE.Vector3(0, -4.05, 0).applyMatrix4(cc.mesh.matrixWorld);
    const nearStation = cc.u < 0.14
      ? { name: cc.start.name, platform: cc.start.platform }
      : cc.u > 0.86
        ? { name: cc.end.name, platform: cc.end.platform }
        : null;
    return {
      x: cabinFloor.x,
      north: -cabinFloor.z,
      floor: cabinFloor.y,
      heading: cc.heading,
      nearStation,
    };
  }

  function getDisembarkPlatform(ride) {
    const pose = getRiderPose(ride);
    if (pose.nearStation) {
      return {
        x: pose.nearStation.platform[0],
        north: pose.nearStation.platform[1],
        floor: pose.nearStation.platform[2],
        name: pose.nearStation.name,
      };
    }
    if (ride.kind === 'trolley') {
      // Find nearest trolley station cleanly
      let best = trolleyStations[0];
      let bestD = Infinity;
      for (const st of trolleyStations) {
        const d = Math.hypot(pose.x - st.platform[0], pose.north - st.platform[1]);
        if (d < bestD) { bestD = d; best = st; }
      }
      return { x: best.platform[0], north: best.platform[1], floor: best.platform[2], name: best.name };
    }
    const cc = ride.vehicle;
    const term = cc.u < 0.5 ? cc.start : cc.end;
    return { x: term.platform[0], north: term.platform[1], floor: term.platform[2], name: term.name };
  }

  function getLightTargets() {
    return trolleys.map(t => ({ x: t.pos.x, y: t.pos.y + 2.0, z: t.pos.z, color: 0xffc857 }));
  }

  return {
    update,
    nearestBoardable,
    getRiderPose,
    getDisembarkPlatform,
    getLightTargets,
  };
}
