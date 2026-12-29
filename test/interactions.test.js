import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import * as THREE from 'three';
import { benches, spots, transit } from '../shared/navigation.js';
import { CABLE_CYCLE, STATION_DWELL, TROLLEY_SPEED } from '../shared/transit.js';
import { rankCandidates, resolveSelectedAction, scoreCandidate } from '../src/interactions.js';
import {
  CABLE_DOCK_THRESHOLD,
  computeCableCarEta,
  computeTrolleyEta,
  createTransitSystem,
  isCableCarDocked,
  isTrolleyDocked,
} from '../src/transit.js';

const district = JSON.parse(
  fs.readFileSync(new URL('../shared/district.json', import.meta.url), 'utf8'),
);

test('scored selector favors looked-at meeting screen or host over adjacent chairs', () => {
  const player = { x: 152.6, north: 63.6, floor: -3.6 };
  const screen = {
    id: 'spot:meeting-consejo',
    type: 'spot',
    x: 154,
    north: 61.2,
    label: 'Switch Slide',
  };
  const chair = {
    id: 'bench:c1',
    type: 'bench',
    bench: { name: 'Seat' },
    x: 151.8,
    north: 63.0,
    label: 'Sit',
  };
  const chair2 = {
    id: 'bench:c2',
    type: 'bench',
    bench: { name: 'Seat' },
    x: 151.8,
    north: 65.2,
    label: 'Sit',
  };
  const host = {
    id: 'npc:luis',
    type: 'npc',
    x: 154.0,
    north: 65.0,
    label: 'Talk to Arquitecto Luis',
  };

  // Look straight at the presentation screen (southeast) while chairs sit to the west/northwest
  const yawToScreen = Math.atan2(screen.x - player.x, screen.north - player.north);
  const rankedLookingAtScreen = rankCandidates([chair, chair2, host, screen], player, yawToScreen);
  assert.equal(rankedLookingAtScreen[0].id, screen.id);
  // Identical chair group should be deduplicated to a single bench entry
  assert.equal(rankedLookingAtScreen.filter((c) => c.type === 'bench').length, 1);

  // Turn to look straight at Arquitecto Luis
  const yawToHost = Math.atan2(host.x - player.x, host.north - player.north);
  const rankedLookingAtHost = rankCandidates([chair, chair2, host, screen], player, yawToHost);
  assert.equal(rankedLookingAtHost[0].id, host.id);

  // Turn to look straight at chair2
  const yawToChair2 = Math.atan2(chair2.x - player.x, chair2.north - player.north);
  const rankedLookingAtChair = rankCandidates([chair, chair2, host, screen], player, yawToChair2);
  assert.equal(rankedLookingAtChair[0].id, chair2.id);
});

test('scored selector applies stability hysteresis and keeps stand as default while sitting', () => {
  const player = { x: 0, north: 0, floor: 0 };
  const left = { id: 'npc:left', type: 'npc', x: -2, north: 2, label: 'Left' };
  const right = { id: 'npc:right', type: 'npc', x: 2, north: 2, label: 'Right' };

  // Slight 4-degree jitter toward right should not steal focus from active left
  const slightRightYaw = (4 * Math.PI) / 180;
  const ranked = rankCandidates([left, right], player, slightRightYaw, left.id);
  assert.equal(ranked[0].id, left.id);

  // While sitting, stand always ranks first by default
  const stand = { id: 'stand', type: 'stand', x: 0, north: 0, label: 'Stand up' };
  const seatedRanked = rankCandidates([left, right, stand], player, slightRightYaw, left.id);
  assert.equal(seatedRanked[0].id, 'stand');
  assert.ok(scoreCandidate(stand, player, 0) < scoreCandidate(left, player, 0));

  // Manual cycling pins selection while candidate remains available
  const pinned = resolveSelectedAction(seatedRanked, right.id);
  assert.equal(pinned.active.id, right.id);
  assert.equal(
    pinned.index,
    seatedRanked.findIndex((c) => c.id === right.id),
  );

  // If pinned candidate leaves range, falls back to index 0
  const fallback = resolveSelectedAction(seatedRanked, 'npc:gone');
  assert.equal(fallback.active.id, 'stand');
  assert.equal(fallback.index, 0);
});

test('arrival-gated transit blocks boarding when empty, computes live ETAs, and exposes both Crown Hub lines', () => {
  const scene = new THREE.Scene();
  const sys = createTransitSystem(scene);

  // Advance to a mid-route moment where no trolley is docked at Estación Central
  sys.update(20, 0.016);
  const central = transit.trolley.stations[0];
  const emptyCentral = sys.nearestBoardable(
    central.platform[0],
    central.platform[1],
    central.platform[2],
  );
  assert.equal(emptyCentral.length, 1);
  assert.equal(emptyCentral[0].kind, 'trolley');
  assert.equal(emptyCentral[0].boardable, false);
  assert.equal(emptyCentral[0].vehicle, null);
  assert.ok(emptyCentral[0].etaSeconds > 0 && Number.isFinite(emptyCentral[0].etaSeconds));

  // At Crown Hub [-24, 158, 8.1] at t = 0: teleferico-norte cabin 0 is docked while teleferico-este is mid-route
  sys.update(0, 0.016);
  const crownAtZero = sys.nearestBoardable(-24, 158, 8.1);
  assert.deepEqual(crownAtZero.map((m) => m.lineId).sort(), [
    'teleferico-este',
    'teleferico-norte',
  ]);
  const norteAtZero = crownAtZero.find((m) => m.lineId === 'teleferico-norte');
  const esteAtZero = crownAtZero.find((m) => m.lineId === 'teleferico-este');
  assert.equal(norteAtZero?.boardable, true);
  assert.equal(norteAtZero?.etaSeconds, 0);
  assert.ok(norteAtZero?.vehicle && isCableCarDocked(norteAtZero.vehicle, 'start'));
  assert.equal(esteAtZero?.boardable, false);
  assert.equal(esteAtZero?.vehicle, null);
  assert.ok(esteAtZero?.etaSeconds > 0 && esteAtZero.etaSeconds <= 32.2);

  // At t = 26s (half-cycle): teleferico-este docks at Crown Hub while teleferico-norte is mid-route
  sys.update(CABLE_CYCLE * 0.5, 0.016);
  const crownAtHalf = sys.nearestBoardable(-24, 158, 8.1);
  assert.equal(crownAtHalf.length, 2);
  const norteAtHalf = crownAtHalf.find((m) => m.lineId === 'teleferico-norte');
  const esteAtHalf = crownAtHalf.find((m) => m.lineId === 'teleferico-este');
  assert.equal(esteAtHalf?.boardable, true);
  assert.equal(esteAtHalf?.etaSeconds, 0);
  assert.ok(esteAtHalf?.vehicle && isCableCarDocked(esteAtHalf.vehicle, 'start'));
  assert.equal(norteAtHalf?.boardable, false);
  assert.equal(norteAtHalf?.vehicle, null);
  assert.ok(norteAtHalf?.etaSeconds > 0 && norteAtHalf.etaSeconds <= 32.2);

  // At t = 13s (quarter-cycle): neither line is docked at Crown Hub and both report live ETAs <= 32.2s
  sys.update(CABLE_CYCLE * 0.25, 0.016);
  const crownWaiting = sys.nearestBoardable(-24, 158, 8.1);
  assert.equal(crownWaiting.length, 2);
  for (const m of crownWaiting) {
    assert.equal(m.boardable, false);
    assert.equal(m.vehicle, null);
    assert.ok(m.etaSeconds > 0 && m.etaSeconds <= 32.2);
  }
});

test('getDisembarkPlatform returns null mid-route and returns exact platform when docked', () => {
  const scene = new THREE.Scene();
  const sys = createTransitSystem(scene);

  // Board teleferico-norte at t = 0 (docked at Crown Hub start)
  sys.update(0, 0.016);
  const dockedCrown = sys
    .nearestBoardable(-24, 158, 8.1)
    .find((m) => m.lineId === 'teleferico-norte');
  assert.ok(dockedCrown?.boardable);
  const ride = { kind: 'cablecar', vehicle: dockedCrown.vehicle };

  // While docked at start, disembark returns start platform
  const startPlat = sys.getDisembarkPlatform(ride);
  assert.ok(startPlat);
  assert.deepEqual([startPlat.x, startPlat.north, startPlat.floor], [-24, 158, 8.1]);

  // Mid-route (t = 26s, u = 0.5), disembark must return null (no warping!)
  sys.update(CABLE_CYCLE * 0.5, 0.016);
  assert.equal(sys.getDisembarkPlatform(ride), null);
  const midPose = sys.getRiderPose(ride);
  assert.equal(midPose.nearStation, null);
  assert.equal(midPose.nextStation.name, ride.vehicle.end.name);

  // Upon docking at end terminal (t = 52s, u = 1.0), disembark returns end platform
  sys.update(CABLE_CYCLE, 0.016);
  const endPlat = sys.getDisembarkPlatform(ride);
  assert.ok(endPlat);
  assert.deepEqual([endPlat.x, endPlat.north, endPlat.floor], ride.vehicle.end.platform);
});

test('computeTrolleyEta and computeCableCarEta match physical speed, dwell, and cycle constants', () => {
  const stations = [
    { id: 's0', t: 0.0, track: [0, 0, 0] },
    { id: 's1', t: 0.25, track: [250, 0, 0] },
    { id: 's2', t: 0.5, track: [500, 0, 0] },
  ];
  const routeLength = 1200;
  // Trolley at t = 0.1 moving toward s2 (t = 0.5) passes s1 (adds 1 STATION_DWELL)
  const tr = { t: 0.1, dwell: 0, stoppedAt: null, pos: { x: 100, z: 0 } };
  const eta = computeTrolleyEta([tr], stations[2], stations, routeLength);
  const expected = (0.4 * routeLength) / TROLLEY_SPEED + STATION_DWELL;
  assert.ok(Math.abs(eta - expected) < 1e-6);

  // Docked trolley has ETA 0
  const dockedTr = { t: 0.5, dwell: 3.0, stoppedAt: stations[2], pos: { x: 500, z: 0 } };
  assert.equal(isTrolleyDocked(dockedTr, stations[2]), true);
  assert.equal(computeTrolleyEta([dockedTr], stations[2], stations, routeLength), 0);

  // Cable car ETA is 0 when docked and positive when mid-route
  assert.equal(computeCableCarEta([{ u: CABLE_DOCK_THRESHOLD, cycle: 0.1 }], 'start'), 0);
  const midEta = computeCableCarEta([{ u: 0.5, cycle: 0.5 }], 'end');
  assert.ok(midEta > 0 && midEta < CABLE_CYCLE);
});

test('spatial audit: zero previously shadowed station NPCs, benches, spots, or meeting targets remain shadowed', () => {
  const keyNpcNames = [
    'Estrella',
    'Marisol',
    'Conductor Pablo',
    'Conductora Inés',
    'Arquitecto Luis',
    'Maestro Víctor',
    'Doña Valeria',
    'Don Ramiro',
    'Luciana',
    'Trovador Mateo',
    'Abuela Beatriz',
    'Artesano Lorenzo',
    'Poeta Clara',
    'Astrónoma Elena',
  ];
  const keySpotIds = [
    'grand-central-station',
    'sky-rest-east',
    'meeting-consejo',
    'meeting-mirador',
    'plaza-acantilado',
    'plaza-estacion',
    'plaza-mirador-w',
    'lower-city-rest',
    'casa-plaza',
    'casa-belfry',
    'casa-balcony',
    'casa-arco-w',
  ];

  const allNpcs = district.npcs.map((def) => ({
    def,
    x: def.path[0][0],
    north: def.path[0][1],
    floor: def.floor,
  }));

  function collectAt(player) {
    const candidates = [];
    for (const b of benches) {
      if (
        Math.hypot(player.x - b.x, player.north - b.north) <= 2.45 &&
        Math.abs(player.floor - b.floor) <= 1.4
      ) {
        candidates.push({
          id: `bench:${b.id}`,
          type: 'bench',
          bench: b,
          label: `${b.label} · ${b.name}`,
          x: b.x,
          north: b.north,
        });
      }
    }
    for (const npc of allNpcs) {
      if (
        Math.hypot(player.x - npc.x, player.north - npc.north) <= 3.6 &&
        Math.abs(player.floor - npc.floor) <= 2.2
      ) {
        candidates.push({
          id: `npc:${npc.def.id}`,
          type: 'npc',
          npc,
          label: `Talk to ${npc.def.name}`,
          x: npc.x,
          north: npc.north,
        });
      }
    }
    for (const s of spots) {
      if (
        Math.hypot(player.x - s.x, player.north - s.north) <= s.radius &&
        Math.abs(player.floor - s.floor) <= 2.4
      ) {
        candidates.push({
          id: `spot:${s.id}`,
          type: 'spot',
          spot: s,
          label: s.action,
          x: s.x,
          north: s.north,
        });
      }
    }
    return candidates;
  }

  // Every key NPC can be focused as #1 when standing 1m away and looking at them
  for (const name of keyNpcNames) {
    const npc = allNpcs.find((n) => n.def.name === name);
    assert.ok(npc, `NPC ${name} should exist in district.json`);
    const player = { x: npc.x, north: npc.north - 1.0, floor: npc.floor };
    const ranked = rankCandidates(collectAt(player), player, 0);
    assert.equal(
      ranked[0]?.id,
      `npc:${npc.def.id}`,
      `${name} must be selectable as #1 when looked at`,
    );
  }

  // Every key spot can be focused as #1 from an unobstructed 1m approach angle
  const approaches = [
    [0, -1, 0],
    [0, 1, Math.PI],
    [-1, 0, Math.PI / 2],
    [1, 0, -Math.PI / 2],
  ];
  for (const id of keySpotIds) {
    const spot = spots.find((s) => s.id === id);
    assert.ok(spot, `Spot ${id} should exist`);
    const focused = approaches.some(([dx, dn, yaw]) => {
      const player = { x: spot.x + dx, north: spot.north + dn, floor: spot.floor };
      const ranked = rankCandidates(collectAt(player), player, yaw);
      return ranked[0]?.id === `spot:${spot.id}`;
    });
    assert.equal(focused, true, `Spot ${id} must be selectable as #1 when looked at`);
  }

  // Station benches (within 12m of any trolley station or 10.5m of any cable car terminal) are all selectable
  const stationBenches = benches.filter(
    (b) =>
      transit.trolley.stations.some(
        (st) =>
          Math.hypot(b.x - st.platform[0], b.north - st.platform[1]) <= 12.0 &&
          Math.abs(b.floor - st.platform[2]) <= 3.5,
      ) ||
      transit.cablecars.some((line) =>
        ['start', 'end'].some(
          (k) =>
            Math.hypot(b.x - line[k].platform[0], b.north - line[k].platform[1]) <= 10.5 &&
            Math.abs(b.floor - line[k].platform[2]) <= 3.2,
        ),
      ),
  );
  assert.ok(stationBenches.length >= 5, 'Expected at least 5 station benches');
  for (const b of stationBenches) {
    const player = { x: b.x, north: b.north - 0.8, floor: b.floor };
    const ranked = rankCandidates(collectAt(player), player, 0);
    assert.equal(ranked[0]?.id, `bench:${b.id}`, `Station bench ${b.id} must be selectable`);
  }
});

test('paused-motion platform warp candidates cycle cleanly at Crown Hub and main.js wires platform-warp and localized riding fallback', () => {
  const scene = new THREE.Scene();
  const sys = createTransitSystem(scene);

  // Move cable cars away from Crown Hub start (t = 13s) so both lines expose paused platform-warp candidates
  sys.update(CABLE_CYCLE * 0.25, 0.016, null, 0);
  const player = { x: -24, north: 158, floor: 8.1 };
  const matches = sys.nearestBoardable(player.x, player.north, player.floor, {
    motionPaused: true,
  });
  assert.equal(matches.length, 2);

  const candidates = matches.map((m) => ({
    id: m.id,
    type: 'platform-warp',
    lineId: m.lineId,
    destination: m.warpTarget,
    label: m.warpLabel,
    x: m.x,
    north: m.north,
  }));

  const ranked = rankCandidates(candidates, player, 0);
  assert.equal(ranked.length, 2);
  const first = resolveSelectedAction(ranked, null);
  assert.equal(first.index, 0);
  assert.equal(first.active.type, 'platform-warp');

  // Cycling to the second cable-car line pins selection via resolveSelectedAction
  const secondId = ranked[1].id;
  const cycled = resolveSelectedAction(ranked, secondId);
  assert.equal(cycled.index, 1);
  assert.equal(cycled.active.id, secondId);
  assert.notEqual(cycled.active.destination.id, first.active.destination.id);

  // Verify src/hud-session.js removes hardcoded 'Next Station' and wires platform-warp execution
  const hudSrc = fs.readFileSync(new URL('../src/hud-session.js', import.meta.url), 'utf8');
  assert.ok(
    !hudSrc.includes("station: 'Next Station'"),
    'paused riding fallback must not hardcode English Next Station',
  );
  assert.ok(
    hudSrc.includes("t('transit.nextStationFallback')"),
    'paused riding fallback must use t(transit.nextStationFallback)',
  );
  assert.ok(
    hudSrc.includes("type: 'platform-warp'"),
    'checkInteractions must push platform-warp candidates',
  );
  assert.ok(
    hudSrc.includes("act.type === 'platform-warp'"),
    'triggerInteraction must handle platform-warp actions',
  );
});
