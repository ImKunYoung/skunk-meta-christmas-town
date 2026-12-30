import * as THREE from 'three';
import { projectVisitorAvailability } from '../shared/presence.js';
import { setElementHidden } from './focus.js';
import { mountTemplateRoot } from './hud-template-mount.js';
import { getLocale, t } from './i18n-core.js';
import { formatMinimapWaypointLabel, lerpAngle } from './navigation-helpers.js';
import { expSmoothingFactor } from './smoothing.js';

export const WAYFINDING_PILL_HTML = `<div id="wayfinding-pill" class="wayfinding-pill plaque reflow-row" role="region" aria-label="Active waypoint status" data-i18n-aria-label="wayfinding.regionAria" hidden>
  <span class="wayfinding-dot" aria-hidden="true"></span>
  <span id="wayfinding-text" class="wayfinding-text"></span>
  <button id="wayfinding-jump" type="button" class="wayfinding-btn wayfinding-jump reflow-btn target-min" data-i18n="teleport.jumpTo" hidden>Jump to</button>
  <button id="wayfinding-action" type="button" class="wayfinding-btn wayfinding-action reflow-btn target-min" data-i18n="wayfinding.clear">Clear</button>
</div>`;

export const WAYPOINT_EDGE_ARROW_HTML = `<div id="waypoint-edge-arrow" class="waypoint-edge-arrow" aria-hidden="true" hidden>
  <span class="waypoint-edge-chevron" aria-hidden="true">
    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h12m0 0-5-5m5 5-5 5" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>
  </span>
  <span id="waypoint-edge-distance" class="waypoint-edge-distance"></span>
</div>`;

export function mountWayfindingHud(hudStack = null, hudRoot = null, doc = document) {
  const pill = mountTemplateRoot({
    container: hudStack,
    containerId: 'hud-stack',
    existingId: 'wayfinding-pill',
    html: WAYFINDING_PILL_HTML,
    anchorId: 'solo-welcome-banner',
    fallbackAnchorIds: ['onboarding-checklist', 'mic-status'],
    doc,
  });
  const edgeArrow = mountTemplateRoot({
    container: hudRoot,
    containerId: 'hud',
    existingId: 'waypoint-edge-arrow',
    html: WAYPOINT_EDGE_ARROW_HTML,
    doc,
  });
  return { pill, edgeArrow };
}

export const WAYFINDING_MESSAGES = {
  en: {
    'follow.stop': 'Stop',
    'follow.stopAria': 'Stop following {name}',
    'follow.hudFollowing': 'Following {name} · {distance} m · {elevation}',
    'follow.hudPaused': 'Following {name} (paused) · {distance} m · {elevation}',
    'follow.startedTitle': 'Following {name}',
    'follow.startedDetail': 'Press any movement key or Escape to take control.',
    'follow.startedAnnounce': 'Now following {name}.',
    'follow.stoppedAnnounce': 'Stopped following {name}.',
    'follow.disconnectedTitle': 'Follow ended',
    'follow.disconnectedDetail': '{name} is no longer in the district.',
    'follow.quietTitle': 'Follow ended',
    'follow.quietDetail': '{name} enabled Quiet mode.',
    'follow.busyTitle': 'Follow ended',
    'follow.busyDetail': '{name} switched to Busy.',
    'follow.ridingTitle': 'Follow unavailable',
    'follow.ridingDetail': 'Follow mode is unavailable while riding transit.',
    'follow.blockedTitle': 'Path blocked',
    'follow.blockedDetail':
      'Take nearby stairs or click Jump to reach {name}. Beacon stays active.',
    'follow.transitTitle': '{name} boarded transit',
    'follow.transitDetail':
      'Auto-walk paused. Use nearby transit or click Jump to. Beacon stays active.',
    'wayfinding.hudWaypoint': '{title} · {distance} m · {elevation}',
    'wayfinding.skyOverhead': 'overhead · {meters}m sky',
    'wayfinding.clearAria': 'Clear waypoint',
  },
  ko: {
    'follow.stop': '중지',
    'follow.stopAria': '중지, {name} 따라가기 중지',
    'follow.hudFollowing': '{name} 따라가는 중 · {distance} m · {elevation}',
    'follow.hudPaused': '{name} 따라가기 일시정지 · {distance} m · {elevation}',
    'follow.startedTitle': '{name} 따라가기 시작',
    'follow.startedDetail': '이동 키 또는 Esc 키를 누르면 즉시 직접 조작으로 전환됩니다.',
    'follow.startedAnnounce': '{name} 따라가기를 시작했습니다.',
    'follow.stoppedAnnounce': '{name} 따라가기를 중지했습니다.',
    'follow.disconnectedTitle': '따라가기 종료',
    'follow.disconnectedDetail': '{name} 님이 도시를 떠났습니다.',
    'follow.quietTitle': '따라가기 종료',
    'follow.quietDetail': '{name} 님이 조용한 모드를 켰습니다.',
    'follow.busyTitle': '따라가기 종료',
    'follow.busyDetail': '{name} 님이 바쁨 상태로 전환했습니다.',
    'follow.ridingTitle': '따라가기 불가',
    'follow.ridingDetail': '교통 탑승 중에는 따라가기 모드를 사용할 수 없습니다.',
    'follow.blockedTitle': '경로가 막혀 일시정지됨',
    'follow.blockedDetail':
      '가까운 계단을 이용하거나 이동 버튼으로 {name} 님에게 갈 수 있습니다. 목적지 신호는 유지됩니다.',
    'follow.transitTitle': '{name} 님이 교통에 탑승했습니다',
    'follow.transitDetail':
      '자동 이동이 일시정지되었습니다. 교통을 이용하거나 이동 버튼을 누르세요. 목적지 신호는 유지됩니다.',
    'wayfinding.hudWaypoint': '{title}까지 {distance} m · {elevation}',
    'wayfinding.skyOverhead': '하늘 상공 {meters}m',
    'wayfinding.clearAria': '해제, 목적지 해제',
  },
};

function wt(key, params) {
  const table = WAYFINDING_MESSAGES[getLocale()] ?? WAYFINDING_MESSAGES.en;
  const raw = table[key] ?? WAYFINDING_MESSAGES.en[key];
  if (raw === undefined) return t(key, params);
  if (!params) return raw;
  return raw.replace(/\{(\w+)\}/g, (match, name) =>
    params[name] === undefined ? match : String(params[name]),
  );
}

export const FOLLOW_STOP_DIST = 2.5;
export const FOLLOW_RUN_THRESHOLD = 8.0;
export const FOLLOW_BLOCKED_PAUSE_MS = 1200;
const ELEVATION_SAME_LEVEL_EPS = 0.8;

const OFFSCREEN_FRUSTUM_LIMIT = 0.96;
const FOLLOW_RESUME_DIST = 2.85;
const FOLLOW_TRAIL_BLEND_DIST = 3.6;

function isAerialTarget(target) {
  return Boolean(target && (target.kind === 'alebrije' || Number.isFinite(target.orbitFloor)));
}

const BEACON_BASE_HEIGHT = 28;

function resolveBeaconFloor(target) {
  if (!target) return 0;
  if (Number.isFinite(target.groundFloor)) return target.groundFloor;
  return Number.isFinite(target.floor) ? target.floor : 0;
}

function resolveProjectionY(target) {
  if (isAerialTarget(target) && Number.isFinite(target.orbitFloor)) {
    return target.orbitFloor;
  }
  const floor = resolveBeaconFloor(target);
  return floor + (target?.kind === 'visitor' ? 2.65 : 2.35);
}

function resolveBeamHeight(target, floor) {
  if (isAerialTarget(target) && Number.isFinite(target.orbitFloor)) {
    return Math.max(BEACON_BASE_HEIGHT, target.orbitFloor - floor);
  }
  return BEACON_BASE_HEIGHT;
}

export function computeWaypointMetrics(self, target) {
  if (!self || !target) return null;
  const dx = (target.x ?? 0) - (self.x ?? 0);
  const dn = (target.north ?? 0) - (self.north ?? 0);
  const exactDistance = Math.hypot(dx, dn);
  const distanceMeters = Math.round(exactDistance);
  if (isAerialTarget(target)) {
    const rawAltitude = Number.isFinite(target.orbitFloor)
      ? target.orbitFloor
      : (target.floor ?? 0);
    const skyAltitude = Math.abs(rawAltitude).toFixed(1);
    return {
      dx,
      dn,
      distanceMeters,
      elevationMeters: skyAltitude,
      skyAltitudeMeters: skyAltitude,
      elevationKind: 'sky',
    };
  }
  const deltaFloor = (target.floor ?? 0) - (self.floor ?? 0);
  const absDeltaFloor = Math.abs(deltaFloor);
  let elevationKind = 'same';
  if (absDeltaFloor >= ELEVATION_SAME_LEVEL_EPS) {
    elevationKind = deltaFloor > 0 ? 'above' : 'below';
  }
  return {
    dx,
    dn,
    distanceMeters,
    elevationMeters: absDeltaFloor.toFixed(1),
    elevationKind,
  };
}

/**
 * Projects a camera-space + NDC target position to a viewport-edge directional indicator.
 * Camera-space uses standard Three.js convention: -Z is in front of the camera, +X is right, +Y is up.
 */
export function computeOffscreenIndicator(
  projection,
  { marginX = 54, marginY = null, marginTop = 88, marginBottom = 78 } = {},
) {
  if (!projection) return { visible: false };
  const { viewX, viewY, viewZ, ndcX, ndcY, width, height } = projection;
  if (
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width <= 0 ||
    height <= 0 ||
    !Number.isFinite(viewX) ||
    !Number.isFinite(viewY) ||
    !Number.isFinite(viewZ)
  ) {
    return { visible: false };
  }

  const inFront = viewZ < -0.05;
  if (
    inFront &&
    Number.isFinite(ndcX) &&
    Number.isFinite(ndcY) &&
    Math.abs(ndcX) <= OFFSCREEN_FRUSTUM_LIMIT &&
    Math.abs(ndcY) <= OFFSCREEN_FRUSTUM_LIMIT
  ) {
    return { visible: false };
  }

  let dirX = inFront && Number.isFinite(ndcX) ? ndcX : viewX;
  let dirY = inFront && Number.isFinite(ndcY) ? -ndcY : -viewY;

  if (!inFront && Math.hypot(dirX, dirY) < 0.08) {
    dirX = 0;
    dirY = 1;
  }

  const len = Math.hypot(dirX, dirY);
  if (len < 1e-6) {
    dirX = 0;
    dirY = 1;
  } else {
    dirX /= len;
    dirY /= len;
  }

  const topPad = marginY ?? marginTop;
  const bottomPad = marginY ?? marginBottom;
  const minX = Math.min(marginX, width / 2);
  const maxX = Math.max(width - marginX, width / 2);
  const minY = Math.min(topPad, height / 2);
  const maxY = Math.max(height - bottomPad, height / 2);

  const cx = width / 2;
  const cy = height / 2;
  const tx =
    Math.abs(dirX) > 1e-6
      ? (dirX > 0 ? maxX - cx : cx - minX) / Math.abs(dirX)
      : Number.POSITIVE_INFINITY;
  const ty =
    Math.abs(dirY) > 1e-6
      ? (dirY > 0 ? maxY - cy : cy - minY) / Math.abs(dirY)
      : Number.POSITIVE_INFINITY;
  const scale = Math.max(0, Math.min(tx, ty));

  const x = cx + dirX * scale;
  const y = cy + dirY * scale;
  const angleDeg = (Math.atan2(dirY, dirX) * 180) / Math.PI;

  return {
    visible: true,
    x,
    y,
    angleDeg,
  };
}

/**
 * Computes one frame of client-side auto-follow steering toward a trailing point behind the target.
 */
export function computeFollowStep({ self, target, dt, walkSpeed, runSpeed, wasMoving = false }) {
  if (!self || !target || !Number.isFinite(dt) || dt <= 0) {
    return { shouldMove: false };
  }

  const dx = target.x - self.x;
  const dn = target.north - self.north;
  const distToTarget = Math.hypot(dx, dn);

  const stopThreshold = wasMoving ? FOLLOW_STOP_DIST : FOLLOW_RESUME_DIST;
  if (distToTarget <= stopThreshold) {
    return {
      shouldMove: false,
      angle: distToTarget > 1e-4 ? Math.atan2(dx, dn) : (self.angle ?? 0),
    };
  }

  let goalX;
  let goalNorth;
  if (distToTarget > FOLLOW_TRAIL_BLEND_DIST && Number.isFinite(target.angle)) {
    const trailX = target.x - Math.sin(target.angle) * FOLLOW_STOP_DIST;
    const trailNorth = target.north - Math.cos(target.angle) * FOLLOW_STOP_DIST;
    const distToTrail = Math.hypot(trailX - self.x, trailNorth - self.north);
    if (distToTrail > 0.45 && distToTrail < distToTarget + FOLLOW_STOP_DIST * 0.75) {
      goalX = trailX;
      goalNorth = trailNorth;
    } else {
      const ratio = (distToTarget - FOLLOW_STOP_DIST) / distToTarget;
      goalX = self.x + dx * ratio;
      goalNorth = self.north + dn * ratio;
    }
  } else {
    const ratio = (distToTarget - FOLLOW_STOP_DIST) / distToTarget;
    goalX = self.x + dx * ratio;
    goalNorth = self.north + dn * ratio;
  }

  const gx = goalX - self.x;
  const gn = goalNorth - self.north;
  const distToGoal = Math.hypot(gx, gn);
  if (distToGoal <= 0.05) {
    return {
      shouldMove: false,
      angle: Math.atan2(dx, dn),
    };
  }

  const running = distToTarget > FOLLOW_RUN_THRESHOLD;
  const speed = running ? runSpeed : walkSpeed;
  const distance = Math.min(dt * speed, distToGoal);
  const angle = Math.atan2(gx, gn);

  return {
    shouldMove: true,
    angle,
    speed,
    distance,
    running,
  };
}

function createAdditiveBeaconMaterial(color, opacity) {
  return new THREE.MeshBasicMaterial({
    color,
    transparent: true,
    opacity,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    depthWrite: false,
    fog: false,
    toneMapped: false,
  });
}

export function createWayfindingController({
  doc = document,
  getSelf,
  getOthers,
  blockedPeers,
  getWorld,
  getDistrictMap,
  ensureDistrictMap,
  isPhotoMode,
  isRiding,
  isSitting,
  clearSitting,
  areaFor,
  showToast,
  announcer,
  requestTeleport,
  onFollowUIUpdate,
  onAngleChanged,
  onPlaceUpdate,
  focusWorld = () => {},
}) {
  const get = (id) => doc.getElementById(id);
  const wayfindingPill = get('wayfinding-pill');
  const wayfindingText = get('wayfinding-text');
  const wayfindingJump = get('wayfinding-jump');
  const wayfindingAction = get('wayfinding-action');
  const waypointEdgeArrow = get('waypoint-edge-arrow');
  const waypointEdgeChevron = waypointEdgeArrow?.querySelector?.('.waypoint-edge-chevron') ?? null;
  const waypointEdgeDistance = get('waypoint-edge-distance');
  const routeWaypointEl = get('route-waypoint');

  let activeWaypoint = null;
  let trackedNpcAgent = null;
  let followState = null;
  let lastWayfindingHudKey = '';
  let lastEdgeArrowKey = '';
  let beacon = null;

  let metricsCacheValid = false;
  let metricsSelfX = Number.NaN;
  let metricsSelfNorth = Number.NaN;
  let metricsSelfFloor = Number.NaN;
  let metricsTargetX = Number.NaN;
  let metricsTargetNorth = Number.NaN;
  let metricsTargetFloor = Number.NaN;
  let metricsTargetKind = '';
  let metricsTargetOrbitFloor = Number.NaN;
  let cachedMetrics = null;

  let pillDirtyValid = false;
  let pillWasActive = false;
  let pillSelfX = Number.NaN;
  let pillSelfNorth = Number.NaN;
  let pillSelfFloor = Number.NaN;
  let pillWpKind = '';
  let pillWpId = '';
  let pillWpTitle = '';
  let pillWpX = Number.NaN;
  let pillWpNorth = Number.NaN;
  let pillWpFloor = Number.NaN;
  let pillWpOrbitFloor = Number.NaN;
  let pillFollowId = null;
  let pillPausedReason = null;
  let pillHasTargetPeer = false;
  let pillTargetPeerId = null;
  let pillTargetPeerQuiet = false;
  let pillTargetPeerBlocked = false;
  let pillLocale = '';
  let pillHasDistrictMap = false;

  const arrowInvMatrix = new Float64Array(16);
  const arrowProjMatrix = new Float64Array(16);
  let arrowDirtyValid = false;
  let arrowWasActive = false;
  let arrowHasCamera = false;
  let arrowWpKind = '';
  let arrowWpId = '';
  let arrowWpX = Number.NaN;
  let arrowWpNorth = Number.NaN;
  let arrowWpFloor = Number.NaN;
  let arrowWpProjectionY = Number.NaN;
  let arrowFollowId = null;
  let arrowPhotoMode = false;
  let arrowMapOpen = false;
  let arrowWidth = Number.NaN;
  let arrowHeight = Number.NaN;
  let arrowDistanceMeters = Number.NaN;

  function invalidateMetricsCache() {
    metricsCacheValid = false;
    cachedMetrics = null;
  }

  function invalidatePillCache() {
    pillDirtyValid = false;
  }

  function invalidateArrowCache() {
    arrowDirtyValid = false;
  }

  function invalidateAllSyncCaches() {
    invalidateMetricsCache();
    invalidatePillCache();
    invalidateArrowCache();
  }

  function resolveLiveNpc(id) {
    const npcsController = getWorld?.()?.npcs;
    if (!npcsController) return null;
    if (typeof npcsController.getAgentById === 'function') {
      return npcsController.getAgentById(id) ?? null;
    }
    if (trackedNpcAgent && trackedNpcAgent.id === id) {
      return trackedNpcAgent;
    }
    const agents = npcsController.getAgents?.();
    if (!agents) return null;
    for (let i = 0; i < agents.length; i += 1) {
      const agent = agents[i];
      if (agent && agent.id === id) {
        trackedNpcAgent = agent;
        return agent;
      }
    }
    return null;
  }

  function syncTrackedNpcWaypoint() {
    if (activeWaypoint?.kind !== 'npc') return;
    const live = resolveLiveNpc(activeWaypoint.id);
    if (!live || !Number.isFinite(live.x) || !Number.isFinite(live.north)) return;
    const nextFloor = Number.isFinite(live.floor) ? live.floor : activeWaypoint.floor;
    if (
      activeWaypoint.x === live.x &&
      activeWaypoint.north === live.north &&
      activeWaypoint.floor === nextFloor
    ) {
      return;
    }
    activeWaypoint.x = live.x;
    activeWaypoint.north = live.north;
    activeWaypoint.floor = nextFloor;
  }

  function getCachedWaypointMetrics(self, target) {
    if (!self || !target) return null;
    const sx = self.x ?? 0;
    const sn = self.north ?? 0;
    const sf = self.floor ?? 0;
    const tx = target.x ?? 0;
    const tn = target.north ?? 0;
    const tf = target.floor ?? 0;
    const tk = target.kind ?? '';
    const tof = Number.isFinite(target.orbitFloor) ? target.orbitFloor : Number.NaN;
    if (
      metricsCacheValid &&
      cachedMetrics &&
      metricsSelfX === sx &&
      metricsSelfNorth === sn &&
      metricsSelfFloor === sf &&
      metricsTargetX === tx &&
      metricsTargetNorth === tn &&
      metricsTargetFloor === tf &&
      metricsTargetKind === tk &&
      Object.is(metricsTargetOrbitFloor, tof)
    ) {
      return cachedMetrics;
    }
    metricsSelfX = sx;
    metricsSelfNorth = sn;
    metricsSelfFloor = sf;
    metricsTargetX = tx;
    metricsTargetNorth = tn;
    metricsTargetFloor = tf;
    metricsTargetKind = tk;
    metricsTargetOrbitFloor = tof;
    cachedMetrics = computeWaypointMetrics(self, target);
    metricsCacheValid = Boolean(cachedMetrics);
    return cachedMetrics;
  }

  function matrixMatches(cached, elements) {
    if (!elements || elements.length < 16) return false;
    for (let i = 0; i < 16; i += 1) {
      if (cached[i] !== elements[i]) return false;
    }
    return true;
  }

  function copyMatrix(cached, elements) {
    for (let i = 0; i < 16; i += 1) {
      cached[i] = elements[i];
    }
  }

  let disposed = false;

  function ensureBeacon() {
    if (disposed) return null;
    if (beacon) return beacon;
    const host = getWorld()?.getBeaconHost?.();
    const targetScene = host?.uiScene ?? host?.scene;
    if (!targetScene || !host?.camera) return null;

    const group = new THREE.Group();
    group.name = 'waypoint-beacon';
    group.visible = false;

    const beam = new THREE.Mesh(
      new THREE.CylinderGeometry(0.16, 0.34, BEACON_BASE_HEIGHT, 12, 1, true),
      createAdditiveBeaconMaterial('#f5a623', 0.26),
    );
    beam.position.y = BEACON_BASE_HEIGHT / 2;
    beam.renderOrder = 2;

    const core = new THREE.Mesh(
      new THREE.CylinderGeometry(0.05, 0.11, BEACON_BASE_HEIGHT, 8, 1, true),
      createAdditiveBeaconMaterial('#ffdf8e', 0.38),
    );
    core.position.y = BEACON_BASE_HEIGHT / 2;
    core.renderOrder = 2;

    const ring = new THREE.Mesh(
      new THREE.RingGeometry(0.45, 0.72, 24),
      createAdditiveBeaconMaterial('#ffba3a', 0.58),
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.06;
    ring.renderOrder = 2;

    const diamond = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.42, 0),
      new THREE.MeshBasicMaterial({
        color: '#ffc96f',
        transparent: true,
        opacity: 0.94,
        fog: false,
        toneMapped: false,
      }),
    );
    diamond.scale.set(0.75, 1.25, 0.75);
    diamond.position.y = 2.45;
    diamond.renderOrder = 3;

    group.add(beam, core, ring, diamond);
    targetScene.add(group);

    const worldPos = new THREE.Vector3();
    const viewPos = new THREE.Vector3();
    const ndcPos = new THREE.Vector3();

    let lastVisible = false;
    let lastX = Number.NaN;
    let lastFloor = Number.NaN;
    let lastNorth = Number.NaN;
    let lastBaseY = Number.NaN;
    let lastBeamHeight = BEACON_BASE_HEIGHT;
    let lastAmbientTime = Number.NaN;

    function syncBeamHeight(target, floor) {
      const nextHeight = resolveBeamHeight(target, floor);
      if (nextHeight === lastBeamHeight) return;
      const scaleY = nextHeight / BEACON_BASE_HEIGHT;
      const centerY = nextHeight / 2;
      beam.scale.y = scaleY;
      beam.position.y = centerY;
      core.scale.y = scaleY;
      core.position.y = centerY;
      lastBeamHeight = nextHeight;
    }

    beacon = {
      camera: host.camera,
      getViewport: () => host.getViewport(),
      setTarget(target) {
        if (target && Number.isFinite(target.x) && Number.isFinite(target.north)) {
          const floor = resolveBeaconFloor(target);
          group.position.set(target.x, floor, -target.north);
          syncBeamHeight(target, floor);
          const visible = !isPhotoMode() && Boolean(getSelf());
          group.visible = visible;
          lastVisible = visible;
          lastX = target.x;
          lastFloor = floor;
          lastNorth = target.north;
        } else {
          group.visible = false;
          lastVisible = false;
        }
      },
      setPhotoMode(active) {
        if (active) {
          group.visible = false;
          lastVisible = false;
        } else if (activeWaypoint && getSelf()) {
          group.visible = true;
          lastVisible = true;
        }
      },
      update(ambientTime) {
        if (!activeWaypoint || isPhotoMode() || !getSelf()) {
          if (lastVisible || group.visible) {
            group.visible = false;
            lastVisible = false;
          }
          return;
        }
        const x = activeWaypoint.x;
        const north = activeWaypoint.north;
        const floor = resolveBeaconFloor(activeWaypoint);
        const baseY = activeWaypoint.kind === 'visitor' ? 2.65 : 2.35;
        const beamHeight = resolveBeamHeight(activeWaypoint, floor);
        if (
          lastVisible &&
          group.visible &&
          lastX === x &&
          lastFloor === floor &&
          lastNorth === north &&
          lastBaseY === baseY &&
          lastBeamHeight === beamHeight &&
          lastAmbientTime === ambientTime
        ) {
          return;
        }
        if (!lastVisible || !group.visible) {
          group.visible = true;
          lastVisible = true;
        }
        if (lastX !== x || lastFloor !== floor || lastNorth !== north) {
          group.position.set(x, floor, -north);
          lastX = x;
          lastFloor = floor;
          lastNorth = north;
        }
        if (lastBeamHeight !== beamHeight) {
          syncBeamHeight(activeWaypoint, floor);
        }
        if (lastAmbientTime !== ambientTime || lastBaseY !== baseY) {
          const pulse = Math.sin(ambientTime * 2.4);
          diamond.position.y = baseY + pulse * 0.22;
          diamond.rotation.y = ambientTime * 1.4;
          const ringScale = 1 + pulse * 0.12;
          ring.scale.set(ringScale, ringScale, 1);
          lastAmbientTime = ambientTime;
          lastBaseY = baseY;
        }
      },
      project(viewport = null) {
        if (!activeWaypoint || isPhotoMode()) return null;
        const markerY = resolveProjectionY(activeWaypoint);
        worldPos.set(activeWaypoint.x, markerY, -activeWaypoint.north);
        viewPos.copy(worldPos).applyMatrix4(host.camera.matrixWorldInverse);
        ndcPos.copy(worldPos).project(host.camera);
        const { width, height } = viewport ?? host.getViewport();
        return {
          viewX: viewPos.x,
          viewY: viewPos.y,
          viewZ: viewPos.z,
          ndcX: ndcPos.x,
          ndcY: ndcPos.y,
          width,
          height,
        };
      },
      clear() {
        if (lastVisible || group.visible) {
          group.visible = false;
          lastVisible = false;
        }
      },
      dispose() {
        if (group.parent) {
          group.parent.remove(group);
        } else {
          targetScene?.remove?.(group);
        }
        for (const mesh of [beam, core, ring, diamond]) {
          mesh.geometry.dispose();
          mesh.material.dispose();
        }
      },
    };
    return beacon;
  }

  function formatElevationLabel(metrics) {
    if (!metrics || metrics.elevationKind === 'same') return t('locate.sameLevel');
    if (metrics.elevationKind === 'sky') {
      return wt('wayfinding.skyOverhead', { meters: metrics.elevationMeters });
    }
    return metrics.elevationKind === 'above'
      ? t('locate.above', { meters: metrics.elevationMeters })
      : t('locate.below', { meters: metrics.elevationMeters });
  }

  function isDisplayedFollowWaypoint() {
    return Boolean(
      followState && activeWaypoint?.kind === 'visitor' && followState.id === activeWaypoint.id,
    );
  }

  function syncWayfindingPill(sharedMetrics = null) {
    if (!wayfindingPill || !wayfindingText) return;
    const self = getSelf();
    const hasDistrictMap = Boolean(getDistrictMap());
    if (!self || !activeWaypoint) {
      if (
        pillDirtyValid &&
        !pillWasActive &&
        wayfindingPill.hidden &&
        (hasDistrictMap || !routeWaypointEl || routeWaypointEl.hidden)
      ) {
        return;
      }
      setElementHidden(wayfindingPill, true, {
        doc,
        fallback: focusWorld,
      });
      delete wayfindingPill.dataset.mode;
      delete wayfindingPill.dataset.paused;
      lastWayfindingHudKey = '';
      if (!hasDistrictMap && routeWaypointEl) {
        routeWaypointEl.textContent = '';
        routeWaypointEl.hidden = true;
      }
      pillDirtyValid = true;
      pillWasActive = false;
      pillHasDistrictMap = hasDistrictMap;
      return;
    }

    const selfX = self.x ?? 0;
    const selfNorth = self.north ?? 0;
    const selfFloor = self.floor ?? 0;
    const wpKind = activeWaypoint.kind ?? '';
    const wpId = activeWaypoint.id ?? '';
    const wpTitle = activeWaypoint.title ?? '';
    const wpX = activeWaypoint.x ?? 0;
    const wpNorth = activeWaypoint.north ?? 0;
    const wpFloor = activeWaypoint.floor ?? 0;
    const wpOrbitFloor = Number.isFinite(activeWaypoint.orbitFloor)
      ? activeWaypoint.orbitFloor
      : Number.NaN;
    const followId = followState?.id ?? null;
    const isFollowing = Boolean(followState && wpKind === 'visitor' && followId === wpId);
    const pausedReason = isFollowing ? (followState.pausedReason ?? null) : null;
    const paused = Boolean(pausedReason);
    const targetPeer = paused ? (getOthers().get(followId) ?? null) : null;
    const hasTargetPeer = Boolean(targetPeer);
    const targetPeerId = targetPeer?.id ?? null;
    const targetPeerQuiet = Boolean(targetPeer?.quietMode || targetPeer?.status === 'busy');
    const targetPeerBlocked = Boolean(targetPeerId !== null && blockedPeers?.has?.(targetPeerId));
    const locale = getLocale();

    if (
      pillDirtyValid &&
      pillWasActive &&
      !wayfindingPill.hidden &&
      pillSelfX === selfX &&
      pillSelfNorth === selfNorth &&
      pillSelfFloor === selfFloor &&
      pillWpKind === wpKind &&
      pillWpId === wpId &&
      pillWpTitle === wpTitle &&
      pillWpX === wpX &&
      pillWpNorth === wpNorth &&
      pillWpFloor === wpFloor &&
      Object.is(pillWpOrbitFloor, wpOrbitFloor) &&
      pillFollowId === followId &&
      pillPausedReason === pausedReason &&
      pillHasTargetPeer === hasTargetPeer &&
      pillTargetPeerId === targetPeerId &&
      pillTargetPeerQuiet === targetPeerQuiet &&
      pillTargetPeerBlocked === targetPeerBlocked &&
      pillLocale === locale &&
      pillHasDistrictMap === hasDistrictMap
    ) {
      return;
    }

    pillDirtyValid = true;
    pillWasActive = true;
    pillSelfX = selfX;
    pillSelfNorth = selfNorth;
    pillSelfFloor = selfFloor;
    pillWpKind = wpKind;
    pillWpId = wpId;
    pillWpTitle = wpTitle;
    pillWpX = wpX;
    pillWpNorth = wpNorth;
    pillWpFloor = wpFloor;
    pillWpOrbitFloor = wpOrbitFloor;
    pillFollowId = followId;
    pillPausedReason = pausedReason;
    pillHasTargetPeer = hasTargetPeer;
    pillTargetPeerId = targetPeerId;
    pillTargetPeerQuiet = targetPeerQuiet;
    pillTargetPeerBlocked = targetPeerBlocked;
    pillLocale = locale;
    pillHasDistrictMap = hasDistrictMap;

    const metrics = sharedMetrics ?? getCachedWaypointMetrics(self, activeWaypoint);
    const elevation = formatElevationLabel(metrics);
    const canJumpPaused = Boolean(
      paused && targetPeer && projectVisitorAvailability(targetPeer, { blockedPeers }).canJump,
    );
    const text = isFollowing
      ? paused
        ? wt('follow.hudPaused', {
            name: activeWaypoint.title,
            distance: metrics.distanceMeters,
            elevation,
          })
        : wt('follow.hudFollowing', {
            name: activeWaypoint.title,
            distance: metrics.distanceMeters,
            elevation,
          })
      : wt('wayfinding.hudWaypoint', {
          title: activeWaypoint.title,
          distance: metrics.distanceMeters,
          elevation,
        });

    const actionText = isFollowing ? wt('follow.stop') : t('wayfinding.clear');
    const actionAria = isFollowing
      ? wt('follow.stopAria', { name: activeWaypoint.title })
      : wt('wayfinding.clearAria');
    const jumpAria = canJumpPaused ? t('teleport.jumpToAria', { name: activeWaypoint.title }) : '';
    const hudKey = `${isFollowing ? 'follow' : 'waypoint'}|${paused ? '1' : '0'}|${canJumpPaused ? '1' : '0'}|${text}|${actionText}|${actionAria}|${jumpAria}`;

    if (hudKey !== lastWayfindingHudKey) {
      lastWayfindingHudKey = hudKey;
      wayfindingPill.hidden = false;
      wayfindingPill.dataset.mode = isFollowing ? 'follow' : 'waypoint';
      wayfindingPill.dataset.paused = String(paused);
      wayfindingText.textContent = text;
      if (wayfindingAction) {
        wayfindingAction.textContent = actionText;
        wayfindingAction.setAttribute('aria-label', actionAria);
      }
      if (wayfindingJump) {
        setElementHidden(wayfindingJump, !canJumpPaused, {
          doc,
          candidates: [wayfindingAction],
          fallback: focusWorld,
        });
        if (canJumpPaused) {
          wayfindingJump.textContent = t('teleport.jumpTo');
          wayfindingJump.setAttribute('aria-label', jumpAria);
        }
      }
      if (!hasDistrictMap && routeWaypointEl) {
        routeWaypointEl.textContent = formatMinimapWaypointLabel(
          activeWaypoint.title,
          metrics.distanceMeters,
        );
        routeWaypointEl.hidden = false;
      }
    }
  }

  function syncOffscreenArrow(sharedMetrics = null) {
    if (!waypointEdgeArrow) return;
    const self = getSelf();
    const dm = getDistrictMap();
    const photoMode = Boolean(isPhotoMode());
    const mapOpen = Boolean(dm?.isOpen());
    if (!self || !activeWaypoint || photoMode || mapOpen) {
      if (!waypointEdgeArrow.hidden) waypointEdgeArrow.hidden = true;
      lastEdgeArrowKey = '';
      arrowDirtyValid = true;
      arrowWasActive = false;
      arrowPhotoMode = photoMode;
      arrowMapOpen = mapOpen;
      return;
    }

    const activeBeacon = ensureBeacon();
    const metrics = sharedMetrics ?? getCachedWaypointMetrics(self, activeWaypoint);
    const distanceMeters = metrics ? metrics.distanceMeters : Number.NaN;
    const wpKind = activeWaypoint.kind ?? '';
    const wpId = activeWaypoint.id ?? '';
    const wpX = activeWaypoint.x ?? 0;
    const wpNorth = activeWaypoint.north ?? 0;
    const wpFloor = resolveBeaconFloor(activeWaypoint);
    const wpProjectionY = resolveProjectionY(activeWaypoint);
    const followId = followState?.id ?? null;

    const camera = activeBeacon?.camera ?? null;
    const invElements = camera?.matrixWorldInverse?.elements ?? null;
    const projElements = camera?.projectionMatrix?.elements ?? null;
    const viewport = activeBeacon?.getViewport?.() ?? null;
    const width = viewport?.width ?? Number.NaN;
    const height = viewport?.height ?? Number.NaN;
    const hasCamera = Boolean(invElements && projElements);

    if (
      arrowDirtyValid &&
      arrowWasActive &&
      arrowHasCamera === hasCamera &&
      arrowPhotoMode === photoMode &&
      arrowMapOpen === mapOpen &&
      arrowWpKind === wpKind &&
      arrowWpId === wpId &&
      arrowWpX === wpX &&
      arrowWpNorth === wpNorth &&
      arrowWpFloor === wpFloor &&
      arrowWpProjectionY === wpProjectionY &&
      arrowFollowId === followId &&
      arrowDistanceMeters === distanceMeters &&
      (!hasCamera ||
        (arrowWidth === width &&
          arrowHeight === height &&
          matrixMatches(arrowInvMatrix, invElements) &&
          matrixMatches(arrowProjMatrix, projElements)))
    ) {
      return;
    }

    arrowDirtyValid = true;
    arrowWasActive = true;
    arrowHasCamera = hasCamera;
    arrowPhotoMode = photoMode;
    arrowMapOpen = mapOpen;
    arrowWpKind = wpKind;
    arrowWpId = wpId;
    arrowWpX = wpX;
    arrowWpNorth = wpNorth;
    arrowWpFloor = wpFloor;
    arrowWpProjectionY = wpProjectionY;
    arrowFollowId = followId;
    arrowDistanceMeters = distanceMeters;
    arrowWidth = width;
    arrowHeight = height;
    if (hasCamera) {
      copyMatrix(arrowInvMatrix, invElements);
      copyMatrix(arrowProjMatrix, projElements);
    }

    const projection = activeBeacon?.project?.(viewport);
    const indicator = computeOffscreenIndicator(projection);
    if (!indicator.visible) {
      if (!waypointEdgeArrow.hidden) waypointEdgeArrow.hidden = true;
      lastEdgeArrowKey = '';
      return;
    }
    const mode = isDisplayedFollowWaypoint() ? 'follow' : 'waypoint';
    const rx = Math.round(indicator.x);
    const ry = Math.round(indicator.y);
    const rDeg = Math.round(indicator.angleDeg);
    const distText = `${metrics.distanceMeters} m`;
    const key = `${mode}|${rx}|${ry}|${rDeg}|${distText}`;
    if (key === lastEdgeArrowKey && !waypointEdgeArrow.hidden) return;
    lastEdgeArrowKey = key;
    waypointEdgeArrow.hidden = false;
    waypointEdgeArrow.dataset.mode = mode;
    waypointEdgeArrow.style.transform = `translate3d(${rx}px, ${ry}px, 0) translate(-50%, -50%)`;
    if (waypointEdgeChevron) {
      waypointEdgeChevron.style.transform = `rotate(${rDeg}deg)`;
    }
    if (waypointEdgeDistance && waypointEdgeDistance.textContent !== distText) {
      waypointEdgeDistance.textContent = distText;
    }
  }

  function setActiveWaypoint(target, { syncMap = true } = {}) {
    activeWaypoint = target ? { ...target } : null;
    invalidateAllSyncCaches();
    if (activeWaypoint) ensureBeacon()?.setTarget(activeWaypoint);
    else beacon?.clear();
    if (syncMap) {
      const dm = getDistrictMap();
      if (dm) {
        if (activeWaypoint) dm.setWaypoint(activeWaypoint);
        else dm.clearWaypoint();
      } else if (activeWaypoint) {
        const pendingTarget = { ...activeWaypoint };
        void ensureDistrictMap().then((loaded) => {
          if (!loaded || !activeWaypoint) return;
          if (
            activeWaypoint.kind === pendingTarget.kind &&
            activeWaypoint.id === pendingTarget.id
          ) {
            loaded.setWaypoint(activeWaypoint);
          }
        });
      }
    }
    const self = getSelf();
    const metrics = self && activeWaypoint ? getCachedWaypointMetrics(self, activeWaypoint) : null;
    syncWayfindingPill(metrics);
    syncOffscreenArrow(metrics);
  }

  function refreshFollowUI() {
    invalidatePillCache();
    invalidateArrowCache();
    onFollowUIUpdate?.();
    getDistrictMap()?.refreshFollowState?.();
    const self = getSelf();
    const metrics = self && activeWaypoint ? getCachedWaypointMetrics(self, activeWaypoint) : null;
    syncWayfindingPill(metrics);
    syncOffscreenArrow(metrics);
  }

  function stopFollowing({ reason = 'user', clearWaypoint = false, silent = false } = {}) {
    if (!followState) return false;
    const prev = followState;
    followState = null;
    if (clearWaypoint && activeWaypoint?.kind === 'visitor' && activeWaypoint.id === prev.id) {
      setActiveWaypoint(null);
    }
    refreshFollowUI();
    if (!silent) {
      if (reason === 'disconnected') {
        showToast(
          wt('follow.disconnectedTitle'),
          wt('follow.disconnectedDetail', { name: prev.name }),
        );
        announcer.announcePolite(wt('follow.disconnectedDetail', { name: prev.name }));
      } else if (reason === 'quiet') {
        const detail = wt('follow.quietDetail', { name: prev.name });
        showToast(wt('follow.quietTitle'), detail);
        announcer.announcePolite(detail);
      } else if (reason === 'busy') {
        const detail = wt('follow.busyDetail', { name: prev.name });
        showToast(wt('follow.busyTitle'), detail);
        announcer.announcePolite(detail);
      } else {
        announcer.announcePolite(wt('follow.stoppedAnnounce', { name: prev.name }));
      }
    }
    return true;
  }

  function focusVisitorTarget(self, target) {
    const nextYaw = getWorld().faceToward(self.x, self.north, target.x, target.north);
    onAngleChanged?.(nextYaw);
    setActiveWaypoint({
      kind: 'visitor',
      id: target.id,
      title: target.name,
      x: target.x,
      north: target.north,
      floor: target.floor,
    });
  }

  function startFollowing(id) {
    const self = getSelf();
    if (!self) return false;
    const target = getOthers().get(id);
    if (!target || !projectVisitorAvailability(target, { blockedPeers }).canFollow) return false;
    if (isRiding()) {
      stopFollowing({ reason: 'transit', silent: true });
      const detail = wt('follow.ridingDetail');
      showToast(wt('follow.ridingTitle'), detail);
      announcer.announcePolite(detail);
      return false;
    }
    if (isSitting()) clearSitting();
    followState = {
      id: target.id,
      name: target.name,
      pausedReason: null,
      blockedMs: 0,
      wasMoving: false,
      lastProbeAt: 0,
    };
    focusVisitorTarget(self, target);
    refreshFollowUI();
    showToast(wt('follow.startedTitle', { name: target.name }), wt('follow.startedDetail'));
    announcer.announcePolite(wt('follow.startedAnnounce', { name: target.name }));
    return true;
  }

  function toggleFollow(id) {
    if (followState?.id === id) {
      stopFollowing({ reason: 'user', clearWaypoint: true });
      return false;
    }
    return startFollowing(id);
  }

  function locateVisitor(id) {
    const self = getSelf();
    if (!self) return;
    const target = getOthers().get(id);
    if (!target || blockedPeers.has(id)) return;
    if (followState && followState.id !== id) {
      stopFollowing({ reason: 'locate', silent: true });
    }
    const metrics = computeWaypointMetrics(self, target);
    const distance = metrics.distanceMeters;
    const elevation = formatElevationLabel(metrics);
    const area = areaFor(target, false);
    focusVisitorTarget(self, target);
    onPlaceUpdate?.();
    showToast(
      t('toast.locatingTitle', { name: target.name }),
      t('toast.locatingDetail', { area, distance, elevation }),
    );
  }

  function stepFollow({
    dt,
    time,
    moveFloor,
    resolveSlidingStep,
    canStand,
    walkSpeed,
    runSpeed,
    onStepMoved,
  }) {
    if (!dt || !followState || isSitting()) return;
    const self = getSelf();
    if (!self) return;
    const target = getOthers().get(followState.id);
    if (!target || blockedPeers.has(followState.id)) {
      stopFollowing({ reason: 'disconnected', clearWaypoint: true });
      return;
    }
    const availability = projectVisitorAvailability(target, { blockedPeers });
    if (!availability.canFollow) {
      stopFollowing({
        reason: availability.unavailableReason === 'busy' ? 'busy' : 'quiet',
        clearWaypoint: true,
      });
      return;
    }
    if (!canStand(target.x, target.north, target.floor)) {
      if (followState.pausedReason !== 'transit') {
        followState.pausedReason = 'transit';
        followState.wasMoving = false;
        followState.blockedMs = 0;
        showToast(wt('follow.transitTitle', { name: target.name }), wt('follow.transitDetail'));
        announcer.announcePolite(wt('follow.transitDetail'));
        syncWayfindingPill();
      }
      return;
    }
    if (followState.pausedReason === 'transit') {
      followState.pausedReason = null;
      syncWayfindingPill();
    }
    const step = computeFollowStep({
      self,
      target,
      dt,
      walkSpeed,
      runSpeed,
      wasMoving: followState.wasMoving,
    });
    if (!step.shouldMove) {
      followState.wasMoving = false;
      followState.blockedMs = 0;
      if (followState.pausedReason === 'blocked') {
        followState.pausedReason = null;
        syncWayfindingPill();
      }
      return;
    }
    if (followState.pausedReason === 'blocked') {
      if (time - followState.lastProbeAt >= 450) {
        followState.lastProbeAt = time;
        const probeDist = Math.min(0.45, step.distance);
        const px = self.x + Math.sin(step.angle) * probeDist;
        const pn = self.north + Math.cos(step.angle) * probeDist;
        if (moveFloor(self.x, self.north, px, pn, self.floor) !== undefined) {
          followState.pausedReason = null;
          followState.blockedMs = 0;
          syncWayfindingPill();
        }
      }
      return;
    }
    const { x, north, floor } = self;
    const resolved = resolveSlidingStep(x, north, floor, step.angle, step.distance, moveFloor);
    if (resolved) {
      const nextYaw = lerpAngle(getWorld().yaw, step.angle, expSmoothingFactor(dt, 6));
      onStepMoved({
        x: resolved.x,
        north: resolved.north,
        floor: resolved.floor,
        yaw: nextYaw,
        moved: resolved.moved,
        running: step.running,
      });
      followState.wasMoving = true;
      followState.blockedMs = 0;
    } else {
      followState.wasMoving = false;
      followState.blockedMs += dt * 1000;
      if (followState.blockedMs >= FOLLOW_BLOCKED_PAUSE_MS) {
        followState.pausedReason = 'blocked';
        followState.lastProbeAt = time;
        const detail = wt('follow.blockedDetail', { name: target.name });
        showToast(wt('follow.blockedTitle'), detail);
        announcer.announcePolite(detail);
        syncWayfindingPill();
      }
    }
  }

  wayfindingAction?.addEventListener('click', () => {
    if (isDisplayedFollowWaypoint()) {
      stopFollowing({ reason: 'user', clearWaypoint: true });
    } else {
      if (followState) stopFollowing({ reason: 'user', silent: true });
      setActiveWaypoint(null);
    }
  });

  wayfindingJump?.addEventListener('click', () => {
    if (!followState) return;
    const live = getOthers().get(followState.id);
    if (!live || !projectVisitorAvailability(live, { blockedPeers }).canJump) return;
    requestTeleport({ targetType: 'player', playerId: followState.id });
  });

  return {
    locateVisitor,
    startFollowing,
    stopFollowing,
    toggleFollow,
    stepFollow,
    isFollowing: (id) => Boolean(followState && followState.id === id),
    isFollowingAny: () => Boolean(followState),
    hasActiveWaypoint: () => Boolean(activeWaypoint),
    handleWaypointChange(next) {
      trackedNpcAgent = null;
      activeWaypoint = next ? { ...next } : null;
      syncTrackedNpcWaypoint();
      invalidateAllSyncCaches();
      if (activeWaypoint) ensureBeacon()?.setTarget(activeWaypoint);
      else beacon?.clear();
      if (followState && !isDisplayedFollowWaypoint()) {
        stopFollowing({
          reason: activeWaypoint ? 'waypoint-replaced' : 'waypoint-cleared',
          silent: true,
        });
      } else {
        const self = getSelf();
        const metrics =
          self && activeWaypoint ? getCachedWaypointMetrics(self, activeWaypoint) : null;
        syncWayfindingPill(metrics);
        syncOffscreenArrow(metrics);
      }
    },
    handleRemoteMove(remote) {
      if (activeWaypoint?.kind === 'visitor' && activeWaypoint.id === remote.id) {
        activeWaypoint.x = remote.x;
        activeWaypoint.north = remote.north;
        activeWaypoint.floor = remote.floor;
        activeWaypoint.title = remote.name;
        invalidateAllSyncCaches();
        beacon?.setTarget(activeWaypoint);
      }
    },
    handlePeerLeft(id) {
      if (followState?.id === id) {
        stopFollowing({ reason: 'disconnected', clearWaypoint: true });
      } else if (activeWaypoint?.kind === 'visitor' && activeWaypoint.id === id) {
        setActiveWaypoint(null);
      }
    },
    handlePeerBlocked(id) {
      if (followState?.id === id) {
        stopFollowing({ reason: 'blocked', clearWaypoint: true, silent: true });
      } else if (activeWaypoint?.kind === 'visitor' && activeWaypoint.id === id) {
        setActiveWaypoint(null);
      }
    },
    handlePeerQuiet(id, enabled) {
      if (enabled && followState?.id === id) {
        stopFollowing({ reason: 'quiet', clearWaypoint: true });
      }
    },
    handlePeerBusy(id, enabled) {
      if (enabled && followState?.id === id) {
        const target = getOthers().get(id);
        const reason = target?.quietMode ? 'quiet' : 'busy';
        stopFollowing({ reason, clearWaypoint: true });
      }
    },
    setPhotoMode(active) {
      invalidateArrowCache();
      beacon?.setPhotoMode(active);
      syncOffscreenArrow();
    },
    syncFrame(ambientTime = 0) {
      const self = getSelf();
      if (self && activeWaypoint) {
        syncTrackedNpcWaypoint();
        ensureBeacon()?.update(ambientTime);
        const metrics = getCachedWaypointMetrics(self, activeWaypoint);
        syncWayfindingPill(metrics);
        syncOffscreenArrow(metrics);
      } else {
        beacon?.clear();
      }
    },
    syncOffscreenArrow: () => syncOffscreenArrow(),
    refreshLocale() {
      lastWayfindingHudKey = '';
      invalidatePillCache();
      syncWayfindingPill();
    },
    reset() {
      followState = null;
      activeWaypoint = null;
      trackedNpcAgent = null;
      lastWayfindingHudKey = '';
      lastEdgeArrowKey = '';
      invalidateAllSyncCaches();
      beacon?.clear();
      getDistrictMap()?.clearWaypoint?.();
      syncWayfindingPill();
      syncOffscreenArrow();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      followState = null;
      activeWaypoint = null;
      trackedNpcAgent = null;
      lastWayfindingHudKey = '';
      lastEdgeArrowKey = '';
      invalidateAllSyncCaches();
      beacon?.dispose();
      beacon = null;
      getDistrictMap()?.clearWaypoint?.();
      syncWayfindingPill();
      syncOffscreenArrow();
    },
  };
}
