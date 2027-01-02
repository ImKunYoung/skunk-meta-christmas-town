// Pure cable car boarding platform layout & collider derivation.
// Leaf module with zero Three.js dependency and zero imports from navigation/transit
// to avoid circular dependencies (shared/transit.js imports shared/navigation.js).

import { pushLocalBox, pushLocalWalkSurface } from './district-collider-primitives.js';
import { PLAYER_RADIUS, STEP_HEIGHT } from './movement-constants.js';

export const CABLE_CABIN_OFFSET_Y = -4.07;
export const CABLE_PLATFORM_SLAB_THICKNESS = 0.24;
export const CABLE_PLATFORM_PIER_HALF_SIZE = 0.24;
export const CABLE_PLATFORM_UNDER_RAMP_SEGMENTS = 8;
export const CABLE_PLATFORM_RAMP_GUARDRAIL_OFFSET = 0.02;
export const CABLE_PLATFORM_RAMP_GUARDRAIL_HALF_THICKNESS = 0.04;
export const CABLE_PLATFORM_RAMP_GUARDRAIL_HEIGHT = 1.0;

const MIN_UNDER_RAMP_BOX_HEIGHT = 0.05;
const UNDER_RAMP_TOE_CLEARANCE = PLAYER_RADIUS + 0.05;
const UNDER_RAMP_CLIMB_MARGIN = 0.015;

export function getTerminalRampLayout(lineId, endKey, px, pNorth, deckY, dockedFloorY) {
  if (lineId === 'teleferico-este' && endKey === 'start') {
    // Crown Hub East-line boarding landing seated on solid Crown Overlook deck (x >= -19.0),
    // clearing the x = -19.0 parapet, SE gantry leg (district.boxes[1768..1769]), and south bench (1531),
    // with ramp centered on east edge running orthogonally east onto Crown Overlook.
    return {
      landingX: px + 6.6,
      landingNorth: pNorth - 4.1,
      landingW: 2.6,
      landingD: 1.8,
      rampStart: [px + 7.9, pNorth - 4.1, dockedFloorY],
      rampEnd: [px + 13.7, pNorth - 4.1, deckY],
      rampWidth: 1.4,
      baseY: deckY,
      boardingSide: 'north',
      rampSide: 'east',
      pierOffsets: [
        [-0.9, 0],
        [0.9, 0],
      ],
    };
  }
  if (lineId === 'teleferico-norte' && endKey === 'start') {
    // Crown Hub North-line boarding landing west of (-20.5, 157.5) docked cabin within the clear
    // Teleferico Corona envelope (x > -28.595, n < 157.14, n >= 154.0), clearing hillside wall (674)
    // by > PLAYER_RADIUS, cable-hub-b bench (1765), Hillside Stair (n >= 157.9), East landing,
    // the npc-crown-guide patrol line (n = 156.5), and the west-deck-approach viewpoint (-24, 154.5).
    return {
      landingX: px + 0.8,
      landingNorth: pNorth - 2.5,
      landingW: 1.8,
      landingD: 1.8,
      rampStart: [px - 0.1, pNorth - 2.5, dockedFloorY],
      rampEnd: [px - 4.2, pNorth - 2.5, deckY],
      rampWidth: 1.2,
      baseY: deckY,
      boardingSide: 'east',
      rampSide: 'west',
      pierOffsets: [
        [-0.58, 0],
        [0.58, 0],
      ],
    };
  }
  if (lineId === 'teleferico-norte' && endKey === 'end') {
    // Mirador de las Estrellas boarding landing north of cabin, ramp descending east onto summit
    // plaza so the npc-summit-stargazer patrol line across n ~ 471 stays unobstructed while
    // clearing the docked gondola cabin and 0.04 m perimeter brass fascia overhang.
    return {
      landingX: px,
      landingNorth: pNorth + 2.55,
      landingW: 3.6,
      landingD: 1.8,
      rampStart: [px + 1.8, pNorth + 2.55, dockedFloorY],
      rampEnd: [px + 6.55, pNorth + 2.55, deckY],
      rampWidth: 1.5,
      baseY: deckY,
      boardingSide: 'south',
      rampSide: 'east',
      pierOffsets: [
        [-1.32, 0],
        [1.32, 0],
      ],
    };
  }
  // Sala Mirador (teleferico-este:end) and fallback: landing on open east side of cabin on
  // Mirador del Consejo, clearing south portal gantry leg (1774), plinth (1775), Sala Mirador
  // (x >= 177.5), and the docked gondola cabin + 0.04 m brass fascia overhang.
  return {
    landingX: px + 2.55,
    landingNorth: pNorth,
    landingW: 1.8,
    landingD: 3.6,
    rampStart: [px + 3.45, pNorth, dockedFloorY],
    rampEnd: [px + 8.4, pNorth, deckY],
    rampWidth: 2.0,
    baseY: deckY,
    boardingSide: 'west',
    rampSide: 'east',
    pierOffsets: [
      [0, -1.32],
      [0, 1.32],
    ],
  };
}

export function buildCablePlatformSpec(
  lineId,
  endKey,
  px,
  pNorth,
  deckY,
  dockedFloorY,
  options = {},
) {
  const slabThickness = options.slabThickness ?? CABLE_PLATFORM_SLAB_THICKNESS;
  const pierHalf = options.pierHalfSize ?? CABLE_PLATFORM_PIER_HALF_SIZE;
  const region =
    typeof options.region === 'string' && options.region ? options.region : `${lineId}:${endKey}`;
  const layout = getTerminalRampLayout(lineId, endKey, px, pNorth, deckY, dockedFloorY);

  const landingBounds = {
    xMin: layout.landingX - layout.landingW * 0.5,
    xMax: layout.landingX + layout.landingW * 0.5,
    nMin: layout.landingNorth - layout.landingD * 0.5,
    nMax: layout.landingNorth + layout.landingD * 0.5,
    yMin: dockedFloorY - slabThickness,
    yMax: dockedFloorY,
  };

  const [rx0, rn0, ry0] = layout.rampStart;
  const [rx1, rn1, ry1] = layout.rampEnd;
  const dx = rx1 - rx0;
  const dn = rn1 - rn0;
  const rampHoriz = Math.hypot(dx, dn);
  const rampDrop = Math.abs(ry0 - ry1);
  const rampPitchDeg = (Math.atan2(rampDrop, rampHoriz || 1) * 180) / Math.PI;
  const ux = rampHoriz > 1e-6 ? dx / rampHoriz : 1;
  const un = rampHoriz > 1e-6 ? dn / rampHoriz : 0;
  const halfRampW = layout.rampWidth * 0.5;
  const perpHalfX = Math.abs(un) * halfRampW;
  const perpHalfN = Math.abs(ux) * halfRampW;

  const rampBounds = {
    xMin: Math.min(rx0, rx1) - perpHalfX,
    xMax: Math.max(rx0, rx1) + perpHalfX,
    nMin: Math.min(rn0, rn1) - perpHalfN,
    nMax: Math.max(rn0, rn1) + perpHalfN,
    yMin: Math.min(ry0, ry1) - slabThickness,
    yMax: Math.max(ry0, ry1),
  };

  const pierBoxes = [];
  for (const [dxOff, dnOff] of layout.pierOffsets) {
    const pierX = layout.landingX + dxOff;
    const pierN = layout.landingNorth + dnOff;
    pierBoxes.push({
      x: pierX,
      north: pierN,
      xMin: pierX - pierHalf,
      xMax: pierX + pierHalf,
      nMin: pierN - pierHalf,
      nMax: pierN + pierHalf,
      yMin: layout.baseY,
      yMax: dockedFloorY - slabThickness,
    });
  }

  return {
    id: `${lineId}:${endKey}`,
    lineId,
    endKey,
    region,
    platformY: deckY,
    topY: dockedFloorY,
    dockedFloorY,
    stepGap: 0,
    slabThickness,
    x: layout.landingX,
    north: layout.landingNorth,
    layout,
    landingBounds,
    rampBounds,
    rampPitchDeg,
    pierBoxes,
  };
}

export function getCableBoardingPlatformSpecs(cablecars, options = {}) {
  const specs = [];
  if (!Array.isArray(cablecars) || cablecars.length === 0) return specs;

  for (const line of cablecars) {
    if (!line?.id || !Array.isArray(line.points) || line.points.length < 2) continue;
    for (const endKey of ['start', 'end']) {
      const term = line[endKey];
      if (!Array.isArray(term?.platform) || term.platform.length < 3) continue;
      const [px, pNorth, deckY] = term.platform;
      const anchor = endKey === 'start' ? line.points[0] : line.points[line.points.length - 1];
      if (!Array.isArray(anchor) || anchor.length < 3) continue;
      const dockedFloorY = anchor[2] + CABLE_CABIN_OFFSET_Y;
      specs.push(
        buildCablePlatformSpec(line.id, endKey, px, pNorth, deckY, dockedFloorY, {
          ...options,
          region: typeof term.name === 'string' && term.name ? term.name : `${line.id}:${endKey}`,
        }),
      );
    }
  }
  return specs;
}

export function deriveCablePlatformColliders(cablecars, options = {}) {
  const walks = [];
  const quads = [];
  const boxes = [];
  const obbs = [];

  const specs = getCableBoardingPlatformSpecs(cablecars, options);
  if (specs.length === 0) return { walks, quads, boxes, obbs };

  const underRampSegments = options.underRampSegments ?? CABLE_PLATFORM_UNDER_RAMP_SEGMENTS;

  for (const spec of specs) {
    const { layout, dockedFloorY, slabThickness, region } = spec;

    // 1. Walkable flat landing surface at dockedFloorY
    pushLocalWalkSurface(
      walks,
      quads,
      region,
      layout.landingX,
      layout.landingNorth,
      1,
      0,
      -layout.landingW * 0.5,
      layout.landingW * 0.5,
      -layout.landingD * 0.5,
      layout.landingD * 0.5,
      dockedFloorY,
      dockedFloorY,
    );

    // 2. Walkable sloped ramp surface from rampStart (dockedFloorY) to rampEnd (deckY)
    const [rx0, rn0, ry0] = layout.rampStart;
    const [rx1, rn1, ry1] = layout.rampEnd;
    const dx = rx1 - rx0;
    const dn = rn1 - rn0;
    const horiz = Math.hypot(dx, dn);
    if (horiz > 1e-4) {
      const ux = dx / horiz;
      const un = dn / horiz;
      // Local +ln points along (ux, un) = (-sinY, cosY) => cosY = un, sinY = -ux.
      const cosY = un;
      const sinY = -ux;
      const rampCx = (rx0 + rx1) * 0.5;
      const rampCn = (rn0 + rn1) * 0.5;
      const halfRampW = layout.rampWidth * 0.5;
      const halfRampL = horiz * 0.5;

      pushLocalWalkSurface(
        walks,
        quads,
        region,
        rampCx,
        rampCn,
        cosY,
        sinY,
        -halfRampW,
        halfRampW,
        -halfRampL,
        halfRampL,
        ry0,
        ry1,
      );

      // 3. Stepped solid under-ramp obstacle boxes underneath the sloped slab.
      // Extend risers down to UNDER_RAMP_TOE_CLEARANCE behind the ramp foot while keeping each
      // segment top strictly below floor + STEP_HEIGHT for a player climbing straight up the ramp.
      const lowAtEnd = ry1 <= ry0;
      const highY = Math.max(ry0, ry1);
      const lowY = Math.min(ry0, ry1);
      const slope = (highY - lowY) / horiz;
      const riserSpan = horiz - UNDER_RAMP_TOE_CLEARANCE;
      if (riserSpan > 1e-4 && underRampSegments > 0) {
        const segLen = riserSpan / underRampSegments;
        for (let i = 0; i < underRampSegments; i++) {
          const dLow = lowAtEnd
            ? UNDER_RAMP_TOE_CLEARANCE + (underRampSegments - 1 - i) * segLen
            : UNDER_RAMP_TOE_CLEARANCE + i * segLen;
          const climbSafeTop =
            layout.baseY +
            Math.max(0, dLow - PLAYER_RADIUS) * slope +
            STEP_HEIGHT -
            UNDER_RAMP_CLIMB_MARGIN;
          const segTop = Math.min(highY - slabThickness, climbSafeTop);
          if (segTop <= layout.baseY + MIN_UNDER_RAMP_BOX_HEIGHT) continue;
          const lnMid = lowAtEnd
            ? -halfRampL + (i + 0.5) * segLen
            : -halfRampL + UNDER_RAMP_TOE_CLEARANCE + (i + 0.5) * segLen;
          pushLocalBox(
            boxes,
            obbs,
            rampCx,
            rampCn,
            cosY,
            sinY,
            0,
            lnMid,
            halfRampW,
            segLen * 0.5,
            layout.baseY,
            segTop,
          );
        }
      }

      // 4. Solid side-guardrail obstacle boxes along both lateral ramp edges matching the visual
      // wrought-iron stringers and handrails in src/transit.js. Stop PLAYER_RADIUS shy of the
      // ramp foot so lateral approach into narrow toe corridors (e.g. Crown Hub West) stays clear
      // while ground-level capsules approaching from the sides at d > 0 are blocked and slide.
      const railSpan = horiz - PLAYER_RADIUS;
      if (railSpan > 1e-4) {
        const railLnMid = lowAtEnd ? -halfRampL + railSpan * 0.5 : halfRampL - railSpan * 0.5;
        const railTop = highY + CABLE_PLATFORM_RAMP_GUARDRAIL_HEIGHT;
        const railOffset = halfRampW + CABLE_PLATFORM_RAMP_GUARDRAIL_OFFSET;
        for (const side of [-1, 1]) {
          pushLocalBox(
            boxes,
            obbs,
            rampCx,
            rampCn,
            cosY,
            sinY,
            side * railOffset,
            railLnMid,
            CABLE_PLATFORM_RAMP_GUARDRAIL_HALF_THICKNESS,
            railSpan * 0.5,
            layout.baseY,
            railTop,
          );
        }
      }
    }

    // 5. Solid masonry support pier obstacle boxes
    for (const pier of spec.pierBoxes) {
      pushLocalBox(
        boxes,
        obbs,
        pier.x,
        pier.north,
        1,
        0,
        0,
        0,
        (pier.xMax - pier.xMin) * 0.5,
        (pier.nMax - pier.nMin) * 0.5,
        pier.yMin,
        pier.yMax,
      );
    }
  }

  return { walks, quads, boxes, obbs };
}
