// Pure Gothic castle collider & walkable surface derivation.
// Shared by client and server navigation (shared/navigation-core.js)
// with zero Three.js dependency.

import {
  finiteOr,
  positiveOr,
  pushLocalBox,
  pushLocalWalkSurface,
  pushRotatedBox,
  pushSplitPerimeterWall,
  regionNameFor,
  toWorldXN,
} from './district-collider-primitives.js';
import { PLAYER_RADIUS, STEP_HEIGHT } from './movement-constants.js';

const UNDER_STAIR_MIN_TOP_MARGIN = 0.12;
const UNDER_STAIR_CLIMB_CLEARANCE = 0.05;
const UNDER_STAIR_MIN_HEIGHT = 0.05;

export const GOTHIC_CLEARANCE = Object.freeze({
  MIN_ARCH_WIDTH: 2.2,
  MIN_ARCH_HEIGHT: 3.0,
  MIN_CORRIDOR_WIDTH: 2.4,
  MIN_CORRIDOR_HEIGHT: 3.4,
  MIN_STAIR_WIDTH: 1.8,
  MAX_STAIR_SLOPE: 0.75,
  MIN_BALCONY_DEPTH: 1.8,
  MIN_BALCONY_WIDTH: 2.0,
  PARAPET_HEIGHT: 1.1,
  PARAPET_THICKNESS: 0.36,
});

function pushTowerDeckAndParapets(
  out,
  region,
  x,
  north,
  cosY,
  sinY,
  entrySide,
  outerHalf,
  innerHalf,
  wallOffset,
  parapetHalfSpan,
  wallT,
  deckFloor,
  parapetH,
) {
  const walkLx0 = entrySide === 'west' ? -outerHalf : -innerHalf;
  const walkLx1 = entrySide === 'east' ? outerHalf : innerHalf;
  const walkLn0 = entrySide === 'south' ? -outerHalf : -innerHalf;
  const walkLn1 = entrySide === 'north' ? outerHalf : innerHalf;

  pushLocalWalkSurface(
    out.walks,
    out.quads,
    region,
    x,
    north,
    cosY,
    sinY,
    walkLx0,
    walkLx1,
    walkLn0,
    walkLn1,
    deckFloor,
  );

  const halfWallT = wallT * 0.5;
  const parapetTop = deckFloor + parapetH;
  if (entrySide !== 'north') {
    pushLocalBox(
      out.boxes,
      out.obbs,
      x,
      north,
      cosY,
      sinY,
      0,
      wallOffset,
      parapetHalfSpan,
      halfWallT,
      deckFloor,
      parapetTop,
    );
  }
  if (entrySide !== 'south') {
    pushLocalBox(
      out.boxes,
      out.obbs,
      x,
      north,
      cosY,
      sinY,
      0,
      -wallOffset,
      parapetHalfSpan,
      halfWallT,
      deckFloor,
      parapetTop,
    );
  }
  if (entrySide !== 'east') {
    pushLocalBox(
      out.boxes,
      out.obbs,
      x,
      north,
      cosY,
      sinY,
      wallOffset,
      0,
      halfWallT,
      parapetHalfSpan,
      deckFloor,
      parapetTop,
    );
  }
  if (entrySide !== 'west') {
    pushLocalBox(
      out.boxes,
      out.obbs,
      x,
      north,
      cosY,
      sinY,
      -wallOffset,
      0,
      halfWallT,
      parapetHalfSpan,
      deckFloor,
      parapetTop,
    );
  }
}

const OCT_SEGMENTS = 8;
const OCT_HALF_ANGLE = Math.PI / OCT_SEGMENTS;
const OCT_COS_HALF = Math.cos(OCT_HALF_ANGLE);
const OCT_SIN_HALF = Math.sin(OCT_HALF_ANGLE);
const OCT_TAN_HALF = Math.tan(OCT_HALF_ANGLE);
const OCT_PLAYER_RADIUS = 0.32;

function getOctagonalEntryIndex(entrySide) {
  if (entrySide === 'south') return 0;
  if (entrySide === 'east') return 2;
  if (entrySide === 'north') return 4;
  if (entrySide === 'west') return 6;
  return null;
}

function collectOctagonalEntryFlanks(entryIdx, axis, ringR, entryWidth, entryOffset, wallT) {
  const edgeLen = 2 * ringR * OCT_SIN_HALF;
  const openStart = entryOffset - entryWidth * 0.5;
  const openEnd = entryOffset + entryWidth * 0.5;
  const merlonExt = 0.09 / edgeLen;
  const jambInset = (wallT * 0.5 * OCT_TAN_HALF) / edgeLen;
  const prevEdge = (entryIdx + OCT_SEGMENTS - 1) % OCT_SEGMENTS;
  const flanks = [];

  for (const edgeIdx of [prevEdge, entryIdx]) {
    const aAngle = (edgeIdx * Math.PI * 2) / OCT_SEGMENTS;
    const bAngle = (((edgeIdx + 1) % OCT_SEGMENTS) * Math.PI * 2) / OCT_SEGMENTS;
    const ax = Math.sin(aAngle) * ringR;
    const an = -Math.cos(aAngle) * ringR;
    const bx = Math.sin(bAngle) * ringR;
    const bn = -Math.cos(bAngle) * ringR;
    const uA = axis === 'x' ? ax : an;
    const uB = axis === 'x' ? bx : bn;
    const tA = (openStart - uA) / (uB - uA);
    const tB = (openEnd - uA) / (uB - uA);
    const tOpen0 = Math.min(tA, tB);
    const tOpen1 = Math.max(tA, tB);

    const parts = [
      [0, Math.min(1, tOpen0), false, tOpen0 > 0 && tOpen0 < 1],
      [Math.max(0, tOpen1), 1, tOpen1 > 0 && tOpen1 < 1, false],
    ];
    const localSegA = ((edgeIdx + 0.5) * Math.PI * 2) / OCT_SEGMENTS;

    for (const [rawS0, rawS1, clipStart, clipEnd] of parts) {
      if (rawS1 <= rawS0) continue;
      let s0 = rawS0;
      let s1 = rawS1;
      if (edgeIdx === prevEdge && s0 === 0) s0 -= merlonExt;
      if (edgeIdx === entryIdx && s1 === 1) s1 += merlonExt;
      if (clipStart) s0 += jambInset;
      if (clipEnd) s1 -= jambInset;
      const segLen = (s1 - s0) * edgeLen;
      if (segLen <= 0.1) continue;
      const sMid = (s0 + s1) * 0.5;
      flanks.push({
        midLx: ax + sMid * (bx - ax),
        midLn: an + sMid * (bn - an),
        segLen,
        localSegA,
      });
    }
  }

  return flanks;
}

function pushOctagonalTurretDeckAndParapets(
  out,
  region,
  x,
  north,
  yaw,
  cosY,
  sinY,
  radius,
  entrySide,
  entryWidth,
  entryOffset,
  wallT,
  deckFloor,
  parapetH,
) {
  const ringR = radius * 0.96;
  const segR = ringR * OCT_COS_HALF;
  const segLen = 2 * ringR * OCT_SIN_HALF + 0.18;
  const innerApothem = Math.max(1.0, segR - wallT * 0.5);
  const corbelApothem = radius * 1.12 * OCT_COS_HALF;
  const parapetTop = deckFloor + parapetH;
  const entryIdx = getOctagonalEntryIndex(entrySide);

  // Decompose the regular inner octagon exactly into 4 inscribed rectangles.
  const rectHalfW = innerApothem * OCT_TAN_HALF;
  for (let k = 0; k < 4; k++) {
    const angle = yaw + ((k + 0.5) * Math.PI * 2) / OCT_SEGMENTS;
    pushLocalWalkSurface(
      out.walks,
      out.quads,
      region,
      x,
      north,
      Math.cos(angle),
      Math.sin(angle),
      -rectHalfW,
      rectHalfW,
      -innerApothem,
      innerApothem,
      deckFloor,
    );
  }

  // Doorway threshold walk surface bridging the octagonal deck to the stair landing.
  if (entryIdx !== null) {
    const octHalfEdge = ringR * Math.SQRT1_2;
    const maxCorbelSpan = (corbelApothem - ringR * OCT_COS_HALF) / OCT_SIN_HALF + OCT_PLAYER_RADIUS;
    let threshStart;
    let threshEnd;
    if (entryWidth > 0) {
      const openStart = Math.max(-octHalfEdge, entryOffset - entryWidth * 0.5);
      const openEnd = Math.min(octHalfEdge, entryOffset + entryWidth * 0.5);
      threshStart = Math.max(openStart, -maxCorbelSpan);
      threshEnd = Math.min(openEnd, maxCorbelSpan);
    } else {
      const threshHalf = Math.min(octHalfEdge, maxCorbelSpan);
      threshStart = -threshHalf;
      threshEnd = threshHalf;
    }

    const innerStart = innerApothem * 0.5;
    if (threshEnd > threshStart) {
      if (entrySide === 'east') {
        pushLocalWalkSurface(
          out.walks,
          out.quads,
          region,
          x,
          north,
          cosY,
          sinY,
          innerStart,
          radius,
          threshStart,
          threshEnd,
          deckFloor,
        );
      } else if (entrySide === 'west') {
        pushLocalWalkSurface(
          out.walks,
          out.quads,
          region,
          x,
          north,
          cosY,
          sinY,
          -radius,
          -innerStart,
          threshStart,
          threshEnd,
          deckFloor,
        );
      } else if (entrySide === 'north') {
        pushLocalWalkSurface(
          out.walks,
          out.quads,
          region,
          x,
          north,
          cosY,
          sinY,
          threshStart,
          threshEnd,
          innerStart,
          radius,
          deckFloor,
        );
      } else if (entrySide === 'south') {
        pushLocalWalkSurface(
          out.walks,
          out.quads,
          region,
          x,
          north,
          cosY,
          sinY,
          threshStart,
          threshEnd,
          -radius,
          -innerStart,
          deckFloor,
        );
      }
    }
  }

  // Oriented perimeter wall colliders along the non-entry octagonal breastwork faces at segR.
  const prevEntryEdge = entryIdx !== null ? (entryIdx + OCT_SEGMENTS - 1) % OCT_SEGMENTS : -1;
  for (let i = 0; i < OCT_SEGMENTS; i++) {
    if (entryIdx !== null && (i === entryIdx || i === prevEntryEdge)) continue;
    const segA = yaw + ((i + 0.5) * Math.PI * 2) / OCT_SEGMENTS;
    const bx = x + Math.sin(segA) * segR;
    const bn = north - Math.cos(segA) * segR;
    pushRotatedBox(
      out.boxes,
      out.obbs,
      bx,
      bn,
      segLen * 0.5,
      wallT * 0.5,
      Math.cos(segA),
      Math.sin(segA),
      deckFloor,
      parapetTop,
    );
  }

  // Clipped entry-flank wall colliders along the two entry-adjacent octagonal edges.
  if (entryIdx !== null && entryWidth > 0) {
    const axis = entrySide === 'north' || entrySide === 'south' ? 'x' : 'n';
    const flanks = collectOctagonalEntryFlanks(
      entryIdx,
      axis,
      ringR,
      entryWidth,
      entryOffset,
      wallT,
    );
    for (const flank of flanks) {
      const [wx, wn] = toWorldXN(x, north, cosY, sinY, flank.midLx, flank.midLn);
      const segA = yaw + flank.localSegA;
      pushRotatedBox(
        out.boxes,
        out.obbs,
        wx,
        wn,
        flank.segLen * 0.5,
        wallT * 0.5,
        Math.cos(segA),
        Math.sin(segA),
        deckFloor,
        parapetTop,
      );
    }
  }
}

function deriveConicalTurret(def, out) {
  const x = finiteOr(def.x, 0);
  const north = finiteOr(def.north, 0);
  const floor = finiteOr(def.floor, 0);
  const yaw = finiteOr(def.yaw, 0);
  const radius = positiveOr(def.radius, 2.8);
  const shaftHeight = positiveOr(def.shaftHeight, 8.0);
  const spireHeight = positiveOr(def.spireHeight, 5.4);
  const deckFloor = floor + shaftHeight;
  const parapetH = positiveOr(def.parapetHeight, GOTHIC_CLEARANCE.PARAPET_HEIGHT);
  const region = regionNameFor(def, 'gothic-turret');

  // Solid cylindrical turret shaft up to the deck floor (top === deckFloor so
  // players standing on deckFloor are not blocked by the shaft beneath them).
  out.circles.push([x, north, radius * 1.04, floor, deckFloor]);

  // Optional elevated walkable tower observation deck + octagonal perimeter battlements.
  if (def.walkableDeck !== false && radius >= 1.8) {
    const cosY = Math.cos(yaw);
    const sinY = Math.sin(yaw);
    const wallT = GOTHIC_CLEARANCE.PARAPET_THICKNESS;
    const entrySide = def.entrySide ?? 'south';
    const entryWidth = Math.max(0, finiteOr(def.entryWidth, 0));
    const entryOffset = finiteOr(def.entryOffset, 0);

    pushOctagonalTurretDeckAndParapets(
      out,
      region,
      x,
      north,
      yaw,
      cosY,
      sinY,
      radius,
      entrySide,
      entryWidth,
      entryOffset,
      wallT,
      deckFloor,
      parapetH,
    );

    // Four iron canopy corner posts matching buildConicalTurret visual posts.
    const postCoord = radius * 0.86 * 0.7;
    for (const sx of [-1, 1]) {
      for (const sn of [-1, 1]) {
        pushLocalBox(
          out.boxes,
          out.obbs,
          x,
          north,
          cosY,
          sinY,
          sx * postCoord,
          sn * postCoord,
          0.09,
          0.09,
          deckFloor,
          deckFloor + 3.0,
        );
      }
    }

    // Stepped conical spire roof colliders from deckFloor + 3.0 to deckFloor + 3.0 + spireHeight
    // so clipCameraSegment clips upward camera rays before entering the hollow slate cone.
    const spireBaseY = deckFloor + 3.0;
    const spireTiers = Math.max(4, Math.min(8, Math.ceil(spireHeight / 1.6)));
    const tierH = spireHeight / spireTiers;
    for (let i = 0; i < spireTiers; i++) {
      const midFrac = (i + 0.5) / spireTiers;
      const tierR = radius * 1.18 * (1 - midFrac);
      if (tierR <= 0.1) continue;
      out.circles.push([x, north, tierR, spireBaseY + i * tierH, spireBaseY + (i + 1) * tierH]);
    }
  }
}

function derivePointedArchway(def, out) {
  const x = finiteOr(def.x, 0);
  const north = finiteOr(def.north, 0);
  const floor = finiteOr(def.floor, 0);
  const yaw = finiteOr(def.yaw, 0);
  const openingWidth = Math.max(GOTHIC_CLEARANCE.MIN_ARCH_WIDTH, positiveOr(def.openingWidth, 3.2));
  const height = Math.max(GOTHIC_CLEARANCE.MIN_ARCH_HEIGHT, positiveOr(def.height, 4.8));
  const depth = positiveOr(def.depth, 1.4);
  const pierWidth = positiveOr(def.pierWidth, 0.72);
  const region = regionNameFor(def, 'gothic-archway');

  const cosY = Math.cos(yaw);
  const sinY = Math.sin(yaw);
  const pierCenterOffset = openingWidth * 0.5 + pierWidth * 0.5;

  // Flanking stone piers leaving clear openingWidth between them.
  for (const side of [-1, 1]) {
    pushLocalBox(
      out.boxes,
      out.obbs,
      x,
      north,
      cosY,
      sinY,
      side * pierCenterOffset,
      0,
      pierWidth * 0.5,
      depth * 0.5,
      floor,
      floor + height,
    );
  }

  // Optional walkable threshold strip through the archway.
  if (def.walkable !== false) {
    const halfWalkW = openingWidth * 0.5;
    const halfWalkD = Math.max(depth * 0.5, 1.2);
    pushLocalWalkSurface(
      out.walks,
      out.quads,
      region,
      x,
      north,
      cosY,
      sinY,
      -halfWalkW,
      halfWalkW,
      -halfWalkD,
      halfWalkD,
      floor,
    );
  }
}

function deriveRibbedCorridor(def, out) {
  const x = finiteOr(def.x, 0);
  const north = finiteOr(def.north, 0);
  const floor = finiteOr(def.floor, 0);
  const yaw = finiteOr(def.yaw, 0);
  const width = Math.max(GOTHIC_CLEARANCE.MIN_CORRIDOR_WIDTH, positiveOr(def.width, 4.4));
  const length = positiveOr(def.length, 12.0);
  const height = Math.max(GOTHIC_CLEARANCE.MIN_CORRIDOR_HEIGHT, positiveOr(def.height, 4.8));
  const wallThickness = positiveOr(def.wallThickness, 0.48);
  const region = regionNameFor(def, 'gothic-corridor');

  const cosY = Math.cos(yaw);
  const sinY = Math.sin(yaw);
  const halfW = width * 0.5;
  const halfL = length * 0.5;

  // Walkable vaulted corridor floor (clear interior width).
  pushLocalWalkSurface(
    out.walks,
    out.quads,
    region,
    x,
    north,
    cosY,
    sinY,
    -halfW,
    halfW,
    -halfL,
    halfL,
    floor,
  );

  // Solid flanking arcade/buttress walls along left and right edges.
  const wallOffset = halfW + wallThickness * 0.5;
  const wallTop = def.openArcade ? floor + GOTHIC_CLEARANCE.PARAPET_HEIGHT : floor + height;
  for (const side of [-1, 1]) {
    pushLocalBox(
      out.boxes,
      out.obbs,
      x,
      north,
      cosY,
      sinY,
      side * wallOffset,
      0,
      wallThickness * 0.5,
      halfL,
      floor,
      wallTop,
    );
  }
}

function deriveCrenellatedParapet(def, out) {
  const x = finiteOr(def.x, 0);
  const north = finiteOr(def.north, 0);
  const floor = finiteOr(def.floor, 0);
  const yaw = finiteOr(def.yaw, 0);
  const length = positiveOr(def.length, 10.0);
  const height = positiveOr(def.height, 1.45);
  const thickness = positiveOr(def.thickness, 0.56);
  const walkwayWidth = finiteOr(def.walkwayWidth, 0);
  const region = regionNameFor(def, 'gothic-parapet');

  const cosY = Math.cos(yaw);
  const sinY = Math.sin(yaw);

  // Solid crenellated battlement wall centered at (x, north), optionally split by northOpening.
  const halfL = length * 0.5;
  const northOpening = Math.max(0, finiteOr(def.northOpening, 0));
  const northOpeningOffset = finiteOr(def.northOpeningOffset, 0);
  const northOpenMin =
    northOpening > 0 ? Math.max(-halfL, northOpeningOffset - northOpening * 0.5) : 0;
  const northOpenMax =
    northOpening > 0 ? Math.min(halfL, northOpeningOffset + northOpening * 0.5) : 0;
  const northSegments =
    northOpening > 0 && northOpenMax > northOpenMin
      ? [
          [-halfL, northOpenMin],
          [northOpenMax, halfL],
        ]
      : [[-halfL, halfL]];
  for (const [a, b] of northSegments) {
    const segHalf = (b - a) * 0.5;
    if (segHalf <= 0.05) continue;
    pushLocalBox(
      out.boxes,
      out.obbs,
      x,
      north,
      cosY,
      sinY,
      (a + b) * 0.5,
      0,
      segHalf,
      thickness * 0.5,
      floor,
      floor + height,
    );
  }

  // Optional walkable rampart ledge on the interior (-ln) side of the parapet.
  if (walkwayWidth >= GOTHIC_CLEARANCE.MIN_STAIR_WIDTH) {
    const ln1 = -thickness * 0.5;
    const ln0 = ln1 - walkwayWidth;
    pushLocalWalkSurface(
      out.walks,
      out.quads,
      region,
      x,
      north,
      cosY,
      sinY,
      -halfL,
      halfL,
      ln0,
      ln1,
      floor,
    );

    if (northOpening > 0 && northOpenMax > northOpenMin) {
      pushLocalWalkSurface(
        out.walks,
        out.quads,
        region,
        x,
        north,
        cosY,
        sinY,
        northOpenMin,
        northOpenMax,
        -thickness * 0.5,
        thickness * 0.5,
        floor,
      );
    }

    if (def.southParapet === true) {
      const southH = positiveOr(def.southParapetHeight, GOTHIC_CLEARANCE.PARAPET_HEIGHT);
      const southT = positiveOr(def.southParapetThickness, GOTHIC_CLEARANCE.PARAPET_THICKNESS);
      const southOpening = Math.max(0, finiteOr(def.southOpening, 0));
      const southOpeningOffset = finiteOr(def.southOpeningOffset, 0);
      const openMin =
        southOpening > 0 ? Math.max(-halfL, southOpeningOffset - southOpening * 0.5) : 0;
      const openMax =
        southOpening > 0 ? Math.min(halfL, southOpeningOffset + southOpening * 0.5) : 0;
      const segments =
        southOpening > 0 && openMax > openMin
          ? [
              [-halfL, openMin],
              [openMax, halfL],
            ]
          : [[-halfL, halfL]];
      const railLn = ln0 + southT * 0.5;
      for (const [a, b] of segments) {
        const segHalf = (b - a) * 0.5;
        if (segHalf <= 0.05) continue;
        pushLocalBox(
          out.boxes,
          out.obbs,
          x,
          north,
          cosY,
          sinY,
          (a + b) * 0.5,
          railLn,
          segHalf,
          southT * 0.5,
          floor,
          floor + southH,
        );
      }
    }
  }
}

function deriveStainedGlassWindow(def, out) {
  const x = finiteOr(def.x, 0);
  const north = finiteOr(def.north, 0);
  const floor = finiteOr(def.floor, 0);
  const yaw = finiteOr(def.yaw, 0);
  const width = positiveOr(def.width, 2.4);
  const height = positiveOr(def.height, 4.2);
  const thickness = positiveOr(def.thickness, 0.44);

  const cosY = Math.cos(yaw);
  const sinY = Math.sin(yaw);

  // Solid stone window surround/sill wall and flanking masonry piers blocking pass-through.
  const surroundHalfW = width * 0.5 + 0.38;
  const surroundHalfT = (thickness + 0.14) * 0.5;
  pushLocalBox(
    out.boxes,
    out.obbs,
    x,
    north,
    cosY,
    sinY,
    0,
    0,
    surroundHalfW,
    surroundHalfT,
    floor,
    floor + height,
  );
}

function deriveClockAstronomyTower(def, out) {
  const x = finiteOr(def.x, 0);
  const north = finiteOr(def.north, 0);
  const floor = finiteOr(def.floor, 0);
  const yaw = finiteOr(def.yaw, 0);
  const width = Math.max(4.4, positiveOr(def.width, 6.4));
  const shaftHeight = positiveOr(def.shaftHeight, 12.0);
  const deckFloor = floor + shaftHeight;
  const parapetH = positiveOr(def.parapetHeight, GOTHIC_CLEARANCE.PARAPET_HEIGHT);
  const wallT = positiveOr(def.wallThickness, 0.52);
  const region = regionNameFor(def, 'gothic-clock-tower');

  const cosY = Math.cos(yaw);
  const sinY = Math.sin(yaw);
  const halfW = width * 0.5;
  const innerHalf = Math.max(1.4, halfW - wallT);
  const upperDeckHeight = positiveOr(def.upperDeckHeight, 0);

  // Solid lower tower body from ground floor up to deckFloor.
  pushLocalBox(out.boxes, out.obbs, x, north, cosY, sinY, 0, 0, halfW, halfW, floor, deckFloor);

  // Elevated walkable astronomy observatory deck + perimeter parapet railings
  // (extending flush to the outer face on entrySide while leaving entrySide open
  // or split around an explicit entryWidth opening).
  const entrySide = def.entrySide ?? 'south';
  const entryWidth = positiveOr(def.entryWidth, 0);
  const railOffset = innerHalf + wallT * 0.5;

  if (upperDeckHeight <= 0) {
    pushTowerDeckAndParapets(
      out,
      region,
      x,
      north,
      cosY,
      sinY,
      entrySide,
      halfW,
      innerHalf,
      railOffset,
      halfW,
      wallT,
      deckFloor,
      parapetH,
    );
    if (entryWidth > 0) {
      const parapetTop = deckFloor + parapetH;
      if (entrySide === 'north' || entrySide === 'south') {
        pushSplitPerimeterWall(
          out,
          x,
          north,
          cosY,
          sinY,
          'x',
          entrySide === 'north' ? railOffset : -railOffset,
          halfW,
          entryWidth,
          wallT,
          deckFloor,
          parapetTop,
          0.4,
        );
      } else if (entrySide === 'east' || entrySide === 'west') {
        pushSplitPerimeterWall(
          out,
          x,
          north,
          cosY,
          sinY,
          'n',
          entrySide === 'east' ? railOffset : -railOffset,
          halfW,
          entryWidth,
          wallT,
          deckFloor,
          parapetTop,
          0.4,
        );
      }
    }
    return;
  }

  // Multi-tier clock & astronomy belfry: lower observatory deck at deckFloor,
  // perimeter helical staircase climbing through an open belfry shaft, and a
  // second walkable panoramic belfry deck at upperDeckFloor = deckFloor + upperDeckHeight.
  const upperDeckFloor = deckFloor + upperDeckHeight;
  const upperParapetTop = upperDeckFloor + parapetH;
  const doorHeadroom = 3.4;
  const stairW = Math.max(GOTHIC_CLEARANCE.MIN_STAIR_WIDTH, Math.min(2.0, innerHalf * 0.45));
  const atriumHalf = Math.max(0.5, innerHalf - stairW);
  const flightRun = atriumHalf * 2;
  const flightCount = Math.max(4, Math.ceil(upperDeckHeight / (flightRun * 0.65)));
  const risePerFlight = upperDeckHeight / flightCount;
  const startWall = entrySide === 'west' ? 2 : 0;
  const innerRailT = 0.24;
  const halfWallT = wallT * 0.5;

  // Lower deck walkable surface (extended flush on entrySide, excluding the strip
  // directly beneath Flight 0 so navigation transitions cleanly onto the rising stair).
  const walkLx0 = entrySide === 'west' ? -halfW : -innerHalf;
  const walkLx1 = entrySide === 'east' ? halfW : innerHalf;
  const walkLn0 = entrySide === 'south' ? -halfW : -innerHalf;
  const walkLn1 = entrySide === 'north' ? halfW : innerHalf;
  if (startWall === 0) {
    // Flight 0 climbs north along the west wall from the SW corner.
    pushLocalWalkSurface(
      out.walks,
      out.quads,
      region,
      x,
      north,
      cosY,
      sinY,
      -atriumHalf,
      walkLx1,
      walkLn0,
      walkLn1,
      deckFloor,
    );
    pushLocalWalkSurface(
      out.walks,
      out.quads,
      region,
      x,
      north,
      cosY,
      sinY,
      walkLx0,
      -atriumHalf,
      walkLn0,
      -atriumHalf,
      deckFloor,
    );
  } else {
    // Flight 0 climbs south along the east wall from the NE corner.
    pushLocalWalkSurface(
      out.walks,
      out.quads,
      region,
      x,
      north,
      cosY,
      sinY,
      walkLx0,
      atriumHalf,
      walkLn0,
      walkLn1,
      deckFloor,
    );
    pushLocalWalkSurface(
      out.walks,
      out.quads,
      region,
      x,
      north,
      cosY,
      sinY,
      atriumHalf,
      walkLx1,
      atriumHalf,
      walkLn1,
      deckFloor,
    );
  }

  // Full-height belfry perimeter walls from deckFloor to upperDeckFloor + parapetH,
  // with an open doorway of height doorHeadroom (>= 2.4 m) on entrySide.
  const belfrySides = [
    ['north', 0, railOffset, halfW, halfWallT],
    ['south', 0, -railOffset, halfW, halfWallT],
    ['east', railOffset, 0, halfWallT, halfW],
    ['west', -railOffset, 0, halfWallT, halfW],
  ];
  for (const [sideName, lx, ln, hw, hd] of belfrySides) {
    if (sideName !== entrySide) {
      pushLocalBox(
        out.boxes,
        out.obbs,
        x,
        north,
        cosY,
        sinY,
        lx,
        ln,
        hw,
        hd,
        deckFloor,
        upperParapetTop,
      );
    } else {
      const doorTop = Math.min(upperDeckFloor, deckFloor + doorHeadroom);
      if (entryWidth > 0) {
        const axis = sideName === 'north' || sideName === 'south' ? 'x' : 'n';
        const fixedCoord = sideName === 'north' || sideName === 'east' ? railOffset : -railOffset;
        pushSplitPerimeterWall(
          out,
          x,
          north,
          cosY,
          sinY,
          axis,
          fixedCoord,
          halfW,
          entryWidth,
          wallT,
          deckFloor,
          doorTop,
          0.4,
        );
      }
      if (upperParapetTop > doorTop) {
        pushLocalBox(
          out.boxes,
          out.obbs,
          x,
          north,
          cosY,
          sinY,
          lx,
          ln,
          hw,
          hd,
          doorTop,
          upperParapetTop,
        );
      }
    }
  }

  // Helper to push a sloped flight quad in local tower coordinates.
  const pushFlightQuad = (axL, anL, bxL, bnL, cxL, cnL, dxL, dnL, y0, y1) => {
    const [ax, ay] = toWorldXN(x, north, cosY, sinY, axL, anL);
    const [bx, by] = toWorldXN(x, north, cosY, sinY, bxL, bnL);
    const [cx, cy] = toWorldXN(x, north, cosY, sinY, cxL, cnL);
    const [dx, dy] = toWorldXN(x, north, cosY, sinY, dxL, dnL);
    out.quads.push([region, ax, ay, bx, by, cx, cy, dx, dy, y0, y1]);
  };

  // Perimeter helical flights and intermediate corner landings from deckFloor to upperDeckFloor.
  const cornerBounds = [
    [-innerHalf, -atriumHalf, atriumHalf, innerHalf], // 0: NW (end of West wall)
    [atriumHalf, innerHalf, atriumHalf, innerHalf], // 1: NE (end of North wall)
    [atriumHalf, innerHalf, -innerHalf, -atriumHalf], // 2: SE (end of East wall)
    [-innerHalf, -atriumHalf, -innerHalf, -atriumHalf], // 3: SW (end of South wall)
  ];
  const innerRailOffset = atriumHalf - innerRailT * 0.5;
  for (let i = 0; i < flightCount; i++) {
    const wallIdx = (startWall + i) % 4;
    const y0 = deckFloor + i * risePerFlight;
    const y1 = i === flightCount - 1 ? upperDeckFloor : deckFloor + (i + 1) * risePerFlight;
    const railBottom = i === 0 ? deckFloor : y0;
    const railTop = y1 + parapetH;

    if (wallIdx === 0) {
      // West wall, ascending north (-atriumHalf -> +atriumHalf).
      pushFlightQuad(
        -innerHalf,
        -atriumHalf,
        -atriumHalf,
        -atriumHalf,
        -atriumHalf,
        atriumHalf,
        -innerHalf,
        atriumHalf,
        y0,
        y1,
      );
      pushLocalBox(
        out.boxes,
        out.obbs,
        x,
        north,
        cosY,
        sinY,
        -innerRailOffset,
        0,
        innerRailT * 0.5,
        atriumHalf,
        railBottom,
        railTop,
      );
    } else if (wallIdx === 1) {
      // North wall, ascending east (-atriumHalf -> +atriumHalf).
      pushFlightQuad(
        -atriumHalf,
        innerHalf,
        -atriumHalf,
        atriumHalf,
        atriumHalf,
        atriumHalf,
        atriumHalf,
        innerHalf,
        y0,
        y1,
      );
      pushLocalBox(
        out.boxes,
        out.obbs,
        x,
        north,
        cosY,
        sinY,
        0,
        innerRailOffset,
        atriumHalf,
        innerRailT * 0.5,
        railBottom,
        railTop,
      );
    } else if (wallIdx === 2) {
      // East wall, ascending south (+atriumHalf -> -atriumHalf).
      pushFlightQuad(
        innerHalf,
        atriumHalf,
        atriumHalf,
        atriumHalf,
        atriumHalf,
        -atriumHalf,
        innerHalf,
        -atriumHalf,
        y0,
        y1,
      );
      pushLocalBox(
        out.boxes,
        out.obbs,
        x,
        north,
        cosY,
        sinY,
        innerRailOffset,
        0,
        innerRailT * 0.5,
        atriumHalf,
        railBottom,
        railTop,
      );
    } else {
      // South wall, ascending west (+atriumHalf -> -atriumHalf).
      pushFlightQuad(
        atriumHalf,
        -innerHalf,
        atriumHalf,
        -atriumHalf,
        -atriumHalf,
        -atriumHalf,
        -atriumHalf,
        -innerHalf,
        y0,
        y1,
      );
      pushLocalBox(
        out.boxes,
        out.obbs,
        x,
        north,
        cosY,
        sinY,
        0,
        -innerRailOffset,
        atriumHalf,
        innerRailT * 0.5,
        railBottom,
        railTop,
      );
    }

    // Intermediate corner landing connecting flight i to flight i + 1.
    if (i < flightCount - 1) {
      const [lx0, lx1, ln0, ln1] = cornerBounds[wallIdx];
      pushLocalWalkSurface(
        out.walks,
        out.quads,
        region,
        x,
        north,
        cosY,
        sinY,
        lx0,
        lx1,
        ln0,
        ln1,
        y1,
      );
    }
  }

  // Upper belfry walkable deck at upperDeckFloor with a rectangular stairwell opening
  // above the final flight, solid 32 cm slab camera colliders, and an inner stairwell guardrail.
  const lastWall = (startWall + flightCount - 1) % 4;
  const deckThick = 0.32;
  const slabBottom = upperDeckFloor - deckThick;
  // Slightly lower Slab B's top bound so the final flight's top step transition
  // clears PLAYER_RADIUS against Slab B's stairwell-facing edge while still
  // clipping camera rays across the full 32 cm stone slab.
  const slabBClearance = Math.min(
    deckThick - 0.05,
    Math.max(0.05, PLAYER_RADIUS * (risePerFlight / flightRun) - STEP_HEIGHT + 0.02),
  );
  const slabBTop = upperDeckFloor - slabBClearance;
  const pushUpperDeckSlabCollider = (lx0, lx1, ln0, ln1, topY = upperDeckFloor) => {
    pushLocalBox(
      out.boxes,
      out.obbs,
      x,
      north,
      cosY,
      sinY,
      (lx0 + lx1) * 0.5,
      (ln0 + ln1) * 0.5,
      (lx1 - lx0) * 0.5,
      (ln1 - ln0) * 0.5,
      slabBottom,
      topY,
    );
  };
  if (lastWall === 0) {
    // Arrived at NW corner along West wall -> open strip [-innerHalf, -atriumHalf] x [-innerHalf, +atriumHalf].
    pushLocalWalkSurface(
      out.walks,
      out.quads,
      region,
      x,
      north,
      cosY,
      sinY,
      -atriumHalf,
      innerHalf,
      -innerHalf,
      innerHalf,
      upperDeckFloor,
    );
    pushLocalWalkSurface(
      out.walks,
      out.quads,
      region,
      x,
      north,
      cosY,
      sinY,
      -innerHalf,
      -atriumHalf,
      atriumHalf,
      innerHalf,
      upperDeckFloor,
    );
    pushUpperDeckSlabCollider(-atriumHalf, innerHalf, -innerHalf, innerHalf);
    pushUpperDeckSlabCollider(-innerHalf, -atriumHalf, atriumHalf, innerHalf, slabBTop);
    pushLocalBox(
      out.boxes,
      out.obbs,
      x,
      north,
      cosY,
      sinY,
      -innerRailOffset,
      (-innerHalf + atriumHalf) * 0.5,
      innerRailT * 0.5,
      (innerHalf + atriumHalf) * 0.5,
      upperDeckFloor,
      upperParapetTop,
    );
  } else if (lastWall === 1) {
    // Arrived at NE corner along North wall -> open strip [-innerHalf, +atriumHalf] x [+atriumHalf, +innerHalf].
    pushLocalWalkSurface(
      out.walks,
      out.quads,
      region,
      x,
      north,
      cosY,
      sinY,
      -innerHalf,
      innerHalf,
      -innerHalf,
      atriumHalf,
      upperDeckFloor,
    );
    pushLocalWalkSurface(
      out.walks,
      out.quads,
      region,
      x,
      north,
      cosY,
      sinY,
      atriumHalf,
      innerHalf,
      atriumHalf,
      innerHalf,
      upperDeckFloor,
    );
    pushUpperDeckSlabCollider(-innerHalf, innerHalf, -innerHalf, atriumHalf);
    pushUpperDeckSlabCollider(atriumHalf, innerHalf, atriumHalf, innerHalf, slabBTop);
    pushLocalBox(
      out.boxes,
      out.obbs,
      x,
      north,
      cosY,
      sinY,
      (-innerHalf + atriumHalf) * 0.5,
      innerRailOffset,
      (innerHalf + atriumHalf) * 0.5,
      innerRailT * 0.5,
      upperDeckFloor,
      upperParapetTop,
    );
  } else if (lastWall === 2) {
    // Arrived at SE corner along East wall -> open strip [+atriumHalf, +innerHalf] x [-atriumHalf, +innerHalf].
    pushLocalWalkSurface(
      out.walks,
      out.quads,
      region,
      x,
      north,
      cosY,
      sinY,
      -innerHalf,
      atriumHalf,
      -innerHalf,
      innerHalf,
      upperDeckFloor,
    );
    pushLocalWalkSurface(
      out.walks,
      out.quads,
      region,
      x,
      north,
      cosY,
      sinY,
      atriumHalf,
      innerHalf,
      -innerHalf,
      -atriumHalf,
      upperDeckFloor,
    );
    pushUpperDeckSlabCollider(-innerHalf, atriumHalf, -innerHalf, innerHalf);
    pushUpperDeckSlabCollider(atriumHalf, innerHalf, -innerHalf, -atriumHalf, slabBTop);
    pushLocalBox(
      out.boxes,
      out.obbs,
      x,
      north,
      cosY,
      sinY,
      innerRailOffset,
      (innerHalf - atriumHalf) * 0.5,
      innerRailT * 0.5,
      (innerHalf + atriumHalf) * 0.5,
      upperDeckFloor,
      upperParapetTop,
    );
  } else {
    // Arrived at SW corner along South wall -> open strip [-atriumHalf, +innerHalf] x [-innerHalf, -atriumHalf].
    pushLocalWalkSurface(
      out.walks,
      out.quads,
      region,
      x,
      north,
      cosY,
      sinY,
      -innerHalf,
      innerHalf,
      -atriumHalf,
      innerHalf,
      upperDeckFloor,
    );
    pushLocalWalkSurface(
      out.walks,
      out.quads,
      region,
      x,
      north,
      cosY,
      sinY,
      -innerHalf,
      -atriumHalf,
      -innerHalf,
      -atriumHalf,
      upperDeckFloor,
    );
    pushUpperDeckSlabCollider(-innerHalf, innerHalf, -atriumHalf, innerHalf);
    pushUpperDeckSlabCollider(-innerHalf, -atriumHalf, -innerHalf, -atriumHalf, slabBTop);
    pushLocalBox(
      out.boxes,
      out.obbs,
      x,
      north,
      cosY,
      sinY,
      (innerHalf - atriumHalf) * 0.5,
      -innerRailOffset,
      (innerHalf + atriumHalf) * 0.5,
      innerRailT * 0.5,
      upperDeckFloor,
      upperParapetTop,
    );
  }
}

function deriveGothicStaircase(def, out) {
  const x = finiteOr(def.x, 0);
  const north = finiteOr(def.north, 0);
  const floor = finiteOr(def.floor, 0);
  const yaw = finiteOr(def.yaw, 0);
  const width = Math.max(GOTHIC_CLEARANCE.MIN_STAIR_WIDTH, positiveOr(def.width, 2.6));
  const run = positiveOr(def.run, 7.2);
  const rise = finiteOr(def.rise, 3.6);
  const topFloor = floor + rise;
  const landingDepth = Math.max(0, finiteOr(def.landingDepth, 1.6));
  const bottomLandingDepth = Math.max(0, finiteOr(def.bottomLandingDepth, landingDepth));
  const topLandingDepth = Math.max(0, finiteOr(def.topLandingDepth, landingDepth));
  const railThickness = positiveOr(def.railThickness, 0.28);
  const railHeight = positiveOr(def.railHeight, GOTHIC_CLEARANCE.PARAPET_HEIGHT);
  const region = regionNameFor(def, 'gothic-staircase');

  const cosY = Math.cos(yaw);
  const sinY = Math.sin(yaw);
  const halfW = width * 0.5;
  const halfRun = run * 0.5;

  // Walkable sloped staircase quad from ln = -halfRun (floor) to ln = +halfRun (topFloor).
  const [ax, ay] = toWorldXN(x, north, cosY, sinY, -halfW, -halfRun);
  const [bx, by] = toWorldXN(x, north, cosY, sinY, halfW, -halfRun);
  const [qcx, qcy] = toWorldXN(x, north, cosY, sinY, halfW, halfRun);
  const [dx, dy] = toWorldXN(x, north, cosY, sinY, -halfW, halfRun);
  out.quads.push([region, ax, ay, bx, by, qcx, qcy, dx, dy, floor, topFloor]);

  const bottomRailSides = new Set(
    Array.isArray(def.bottomLandingRailSides) ? def.bottomLandingRailSides : [],
  );
  const hasBottomLeftRail = bottomRailSides.has('left');
  const hasBottomRightRail = bottomRailSides.has('right');
  const hasBottomBackRail = bottomRailSides.has('back');

  // Optional bottom and top flat landings aligned to the staircase ends.
  // Unrailed bottom-landing edges span the full slab width (halfW + railThickness)
  // so adjacent rampart walkways meet them without a seam; railed edges are trimmed
  // inward by railThickness to match their perimeter balustrades.
  const bottomHalfW = halfW + railThickness;
  if (bottomLandingDepth > 0) {
    const walkLx0 = hasBottomLeftRail ? -halfW : -bottomHalfW;
    const walkLx1 = hasBottomRightRail ? halfW : bottomHalfW;
    const walkLn0 = hasBottomBackRail
      ? Math.min(-halfRun, -halfRun - bottomLandingDepth + railThickness)
      : -halfRun - bottomLandingDepth;
    pushLocalWalkSurface(
      out.walks,
      out.quads,
      region,
      x,
      north,
      cosY,
      sinY,
      walkLx0,
      walkLx1,
      walkLn0,
      -halfRun,
      floor,
    );
  }
  if (topLandingDepth > 0) {
    pushLocalWalkSurface(
      out.walks,
      out.quads,
      region,
      x,
      north,
      cosY,
      sinY,
      -halfW,
      halfW,
      halfRun,
      halfRun + topLandingDepth,
      topFloor,
    );
  }

  // Stepped under-flight obstacle boxes matching the rendered treads and sloped stringers.
  // Each segment top sits strictly below floor + STEP_HEIGHT for a player climbing the stair,
  // while segment bottoms follow the rendered underside so high-clearance sections (>= 2.0 m)
  // remain open beneath floor + PLAYER_HEIGHT.
  const steps = Math.max(6, Math.min(24, Math.round(run / 0.42)));
  const segLen = run / steps;
  const segHalfD = segLen * 0.5;
  const absRise = Math.abs(rise);
  const treadThick = Math.max(0.14, absRise / steps + 0.08);
  const cosPitch = run / Math.hypot(run, rise);
  const underThick = Math.max(treadThick, treadThick * 0.5 + 0.14 + 0.17 / cosPitch);
  const slope = absRise / run;
  const topMargin = Math.max(
    UNDER_STAIR_MIN_TOP_MARGIN,
    PLAYER_RADIUS * slope - STEP_HEIGHT + UNDER_STAIR_CLIMB_CLEARANCE,
  );
  const minH = Math.min(floor, topFloor);
  for (let i = 0; i < steps; i++) {
    const t0 = i / steps;
    const t1 = (i + 1) / steps;
    const yA = floor + t0 * rise;
    const yB = floor + t1 * rise;
    const segSurfaceLow = Math.min(yA, yB);
    const segTop = segSurfaceLow - topMargin;
    const segBottom = Math.max(minH, segSurfaceLow - underThick);
    if (segTop <= segBottom || segTop <= minH + UNDER_STAIR_MIN_HEIGHT) continue;
    const lnMid = -halfRun + (i + 0.5) * segLen;
    pushLocalBox(
      out.boxes,
      out.obbs,
      x,
      north,
      cosY,
      sinY,
      0,
      lnMid,
      halfW,
      segHalfD,
      segBottom,
      segTop,
    );
  }

  // Solid stone balustrades along both left and right sides of the stair flight, top landing,
  // and any opt-in railed outer edges of the bottom landing.
  const railOffset = halfW + railThickness * 0.5;
  const maxH = Math.max(floor, topFloor) + railHeight;
  for (const side of [-1, 1]) {
    pushLocalBox(
      out.boxes,
      out.obbs,
      x,
      north,
      cosY,
      sinY,
      side * railOffset,
      0,
      railThickness * 0.5,
      halfRun,
      minH,
      maxH,
    );
    if (
      bottomLandingDepth > 0 &&
      ((side === -1 && hasBottomLeftRail) || (side === 1 && hasBottomRightRail))
    ) {
      pushLocalBox(
        out.boxes,
        out.obbs,
        x,
        north,
        cosY,
        sinY,
        side * railOffset,
        -halfRun - bottomLandingDepth * 0.5,
        railThickness * 0.5,
        bottomLandingDepth * 0.5,
        floor,
        floor + railHeight,
      );
    }
    if (topLandingDepth > 0) {
      pushLocalBox(
        out.boxes,
        out.obbs,
        x,
        north,
        cosY,
        sinY,
        side * railOffset,
        halfRun + topLandingDepth * 0.5,
        railThickness * 0.5,
        topLandingDepth * 0.5,
        topFloor,
        topFloor + railHeight,
      );
    }
  }
  if (bottomLandingDepth > 0 && hasBottomBackRail) {
    pushLocalBox(
      out.boxes,
      out.obbs,
      x,
      north,
      cosY,
      sinY,
      0,
      -halfRun - bottomLandingDepth + railThickness * 0.5,
      bottomHalfW,
      railThickness * 0.5,
      floor,
      floor + railHeight,
    );
  }
}

function deriveGothicBalcony(def, out) {
  const x = finiteOr(def.x, 0);
  const north = finiteOr(def.north, 0);
  const floor = finiteOr(def.floor, 0);
  const yaw = finiteOr(def.yaw, 0);
  const width = Math.max(GOTHIC_CLEARANCE.MIN_BALCONY_WIDTH, positiveOr(def.width, 5.2));
  const depth = Math.max(GOTHIC_CLEARANCE.MIN_BALCONY_DEPTH, positiveOr(def.depth, 2.8));
  const railThickness = positiveOr(def.railThickness, 0.28);
  const railHeight = positiveOr(def.railHeight, GOTHIC_CLEARANCE.PARAPET_HEIGHT);
  const region = regionNameFor(def, 'gothic-balcony');

  const cosY = Math.cos(yaw);
  const sinY = Math.sin(yaw);
  const halfW = width * 0.5;
  const halfD = depth * 0.5;

  // Walkable elevated balcony deck.
  pushLocalWalkSurface(
    out.walks,
    out.quads,
    region,
    x,
    north,
    cosY,
    sinY,
    -halfW,
    halfW,
    -halfD,
    halfD,
    floor,
  );

  // Solid front (+ln) and side (-lx, +lx) parapet railings; back (-ln) remains open for entry.
  pushLocalBox(
    out.boxes,
    out.obbs,
    x,
    north,
    cosY,
    sinY,
    0,
    halfD + railThickness * 0.5,
    halfW + railThickness,
    railThickness * 0.5,
    floor,
    floor + railHeight,
  );
  for (const side of [-1, 1]) {
    pushLocalBox(
      out.boxes,
      out.obbs,
      x,
      north,
      cosY,
      sinY,
      side * (halfW + railThickness * 0.5),
      0,
      railThickness * 0.5,
      halfD,
      floor,
      floor + railHeight,
    );
  }
}

function deriveArchedViaduct(def, out) {
  const x = finiteOr(def.x, 0);
  const north = finiteOr(def.north, 0);
  const floor = finiteOr(def.floor, 0);
  const yaw = finiteOr(def.yaw, 0);
  const width = Math.max(GOTHIC_CLEARANCE.MIN_CORRIDOR_WIDTH, positiveOr(def.width, 6.8));
  const length = positiveOr(def.length, 56.0);
  const railThickness = positiveOr(def.railThickness, 0.48);
  const parapetH = positiveOr(def.parapetHeight, GOTHIC_CLEARANCE.PARAPET_HEIGHT);
  const region = regionNameFor(def, 'gothic-viaduct');

  const cosY = Math.cos(yaw);
  const sinY = Math.sin(yaw);
  const halfW = width * 0.5;
  const halfL = length * 0.5;

  // Flush walkable stone viaduct deck spanning the abyss.
  pushLocalWalkSurface(
    out.walks,
    out.quads,
    region,
    x,
    north,
    cosY,
    sinY,
    -halfW,
    halfW,
    -halfL,
    halfL,
    floor,
  );

  // Flanking stone viaduct parapets along left and right edges.
  const railOffset = halfW + railThickness * 0.5;
  for (const side of [-1, 1]) {
    pushLocalBox(
      out.boxes,
      out.obbs,
      x,
      north,
      cosY,
      sinY,
      side * railOffset,
      0,
      railThickness * 0.5,
      halfL,
      floor,
      floor + parapetH,
    );
  }
}

function deriveCastleCourtyard(def, out) {
  const x = finiteOr(def.x, 0);
  const north = finiteOr(def.north, 0);
  const floor = finiteOr(def.floor, 0);
  const yaw = finiteOr(def.yaw, 0);
  const width = Math.max(8.0, positiveOr(def.width, 36.0));
  const depth = Math.max(8.0, positiveOr(def.depth, 40.0));
  const wallT = positiveOr(def.wallThickness, 0.56);
  const parapetH = positiveOr(def.parapetHeight, 1.35);
  const southOpening = Math.max(0, finiteOr(def.southOpening, 6.8));
  const northOpening = Math.max(0, finiteOr(def.northOpening, 9.6));
  const westOpening = Math.max(0, finiteOr(def.westOpening, 0));
  const eastOpening = Math.max(0, finiteOr(def.eastOpening, 0));
  const region = regionNameFor(def, 'gothic-courtyard');

  const cosY = Math.cos(yaw);
  const sinY = Math.sin(yaw);
  const halfW = width * 0.5;
  const halfD = depth * 0.5;

  pushLocalWalkSurface(
    out.walks,
    out.quads,
    region,
    x,
    north,
    cosY,
    sinY,
    -halfW,
    halfW,
    -halfD,
    halfD,
    floor,
  );

  const wallTop = floor + parapetH;
  pushSplitPerimeterWall(
    out,
    x,
    north,
    cosY,
    sinY,
    'x',
    -halfD - wallT * 0.5,
    halfW + wallT,
    southOpening,
    wallT,
    floor,
    wallTop,
    0.4,
  );
  pushSplitPerimeterWall(
    out,
    x,
    north,
    cosY,
    sinY,
    'x',
    halfD + wallT * 0.5,
    halfW + wallT,
    northOpening,
    wallT,
    floor,
    wallTop,
    0.4,
  );
  pushSplitPerimeterWall(
    out,
    x,
    north,
    cosY,
    sinY,
    'n',
    -halfW - wallT * 0.5,
    halfD,
    westOpening,
    wallT,
    floor,
    wallTop,
    0.4,
  );
  pushSplitPerimeterWall(
    out,
    x,
    north,
    cosY,
    sinY,
    'n',
    halfW + wallT * 0.5,
    halfD,
    eastOpening,
    wallT,
    floor,
    wallTop,
    0.4,
  );

  // Six 0.7 m x 0.7 m stone lantern plinth colliders matching buildCastleCourtyard.
  for (const side of [-1, 1]) {
    for (const ln of [-halfD * 0.55, 0, halfD * 0.55]) {
      pushLocalBox(
        out.boxes,
        out.obbs,
        x,
        north,
        cosY,
        sinY,
        side * 5.2,
        ln,
        0.35,
        0.35,
        floor,
        floor + 0.7,
      );
    }
  }
}

function deriveCandlelitHall(def, out) {
  const x = finiteOr(def.x, 0);
  const north = finiteOr(def.north, 0);
  const floor = finiteOr(def.floor, 0);
  const yaw = finiteOr(def.yaw, 0);
  const width = Math.max(GOTHIC_CLEARANCE.MIN_CORRIDOR_WIDTH, positiveOr(def.width, 10.0));
  const length = positiveOr(def.length, 24.0);
  const height = Math.max(GOTHIC_CLEARANCE.MIN_CORRIDOR_HEIGHT, positiveOr(def.height, 8.0));
  const wallT = positiveOr(def.wallThickness, 0.56);
  const closeNorth = def.closeNorth !== false;
  const region = regionNameFor(def, 'gothic-candlelit-hall');

  const cosY = Math.cos(yaw);
  const sinY = Math.sin(yaw);
  const halfW = width * 0.5;
  const halfL = length * 0.5;

  pushLocalWalkSurface(
    out.walks,
    out.quads,
    region,
    x,
    north,
    cosY,
    sinY,
    -halfW,
    halfW,
    -halfL,
    halfL,
    floor,
  );

  // Flanking stone nave walls.
  const wallOffset = halfW + wallT * 0.5;
  for (const side of [-1, 1]) {
    pushLocalBox(
      out.boxes,
      out.obbs,
      x,
      north,
      cosY,
      sinY,
      side * wallOffset,
      0,
      wallT * 0.5,
      halfL,
      floor,
      floor + height,
    );
  }

  // Solid north apse wall closing the far end of the candlelit hall.
  if (closeNorth) {
    pushLocalBox(
      out.boxes,
      out.obbs,
      x,
      north,
      cosY,
      sinY,
      0,
      halfL + wallT * 0.5,
      halfW + wallT,
      wallT * 0.5,
      floor,
      floor + height,
    );
  }

  // Optional split south facade spandrel walls flanking a central south opening.
  const southOpening = positiveOr(def.southOpening, 0);
  if (southOpening > 0) {
    pushSplitPerimeterWall(
      out,
      x,
      north,
      cosY,
      sinY,
      'x',
      -halfL - wallT * 0.5,
      halfW + wallT,
      southOpening,
      wallT,
      floor,
      floor + height,
      0.4,
    );
  }

  // Overhead roof and gable collider capping the hall from floor + height up to
  // the pitched roof ridge so clipCameraSegment clips upward ceiling and gable
  // rays without blocking player walking or portal entry.
  const pitchAngle = 0.52;
  const roofTopY =
    floor + height + 1.25 + halfW * 0.52 * Math.tan(pitchAngle) + 0.17 / Math.cos(pitchAngle);
  pushLocalBox(
    out.boxes,
    out.obbs,
    x,
    north,
    cosY,
    sinY,
    0,
    0,
    halfW + wallT,
    halfL + wallT,
    floor + height,
    roofTopY,
  );
}

const GOTHIC_COLLIDER_BUILDERS = new Map([
  ['conical-turret', deriveConicalTurret],
  ['pointed-archway', derivePointedArchway],
  ['ribbed-corridor', deriveRibbedCorridor],
  ['crenellated-parapet', deriveCrenellatedParapet],
  ['stained-glass-window', deriveStainedGlassWindow],
  ['clock-astronomy-tower', deriveClockAstronomyTower],
  ['gothic-staircase', deriveGothicStaircase],
  ['gothic-balcony', deriveGothicBalcony],
  ['arched-viaduct', deriveArchedViaduct],
  ['castle-courtyard', deriveCastleCourtyard],
  ['candlelit-hall', deriveCandlelitHall],
]);

export const GOTHIC_MODULE_KINDS = Object.freeze(Array.from(GOTHIC_COLLIDER_BUILDERS.keys()));

export function deriveGothicColliders(modules = []) {
  const out = { boxes: [], obbs: [], circles: [], walks: [], quads: [] };
  if (!Array.isArray(modules) || modules.length === 0) return out;
  for (let i = 0; i < modules.length; i++) {
    const def = modules[i];
    if (!def || typeof def !== 'object') continue;
    const builder = GOTHIC_COLLIDER_BUILDERS.get(def.kind);
    if (builder) builder(def, out);
  }
  return out;
}
