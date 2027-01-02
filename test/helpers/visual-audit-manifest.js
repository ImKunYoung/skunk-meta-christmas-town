/**
 * Structured multi-angle visual audit coordinate manifest.
 *
 * Covers all 6 required scene categories with at least 2 distinct standable
 * camera angles per viewpoint so headless Chromium audits catch regressions
 * across landmarks, stairs, bridges/skywalks, hillside terraces, enterable
 * interiors, and NPCs.
 */

export const VISUAL_AUDIT_CATEGORIES = Object.freeze([
  'landmarks',
  'stairs',
  'bridges',
  'terraces',
  'interiors',
  'npcs',
]);

export const VISUAL_AUDIT_EXPANSION_DISTRICTS = Object.freeze([
  Object.freeze({
    id: 'gothic-castle',
    label: 'Gothic Castle',
    minX: -23,
    maxX: 23,
    minNorth: 489,
    maxNorth: 632.4,
  }),
  Object.freeze({
    id: 'wizarding-village',
    label: 'Wizarding Village',
    minX: -314.6,
    maxX: -216.9,
    minNorth: 215.7,
    maxNorth: 247.3,
  }),
]);

export const VISUAL_AUDIT_REQUIRED_CABLE_RAMPS = Object.freeze([
  'crown-hub-east-ramp',
  'mirador-estrellas-ramp',
  'sala-mirador-ramp',
]);

export const VISUAL_AUDIT_UPPER_TIER_MIN_FLOOR = 5;

const MIN_ANGLES_PER_VIEWPOINT = 2;
const MIN_POSITION_SEPARATION_M = 0.5;
const MIN_YAW_SEPARATION_RAD = 0.25;
const MAX_FLOOR_DELTA_M = 0.25;

function freezeViewpoint(viewpoint) {
  return Object.freeze({
    ...viewpoint,
    angles: Object.freeze(viewpoint.angles.map((angle) => Object.freeze({ ...angle }))),
  });
}

export const VISUAL_AUDIT_MANIFEST = Object.freeze(
  [
    {
      id: 'plaza-ofrenda-landmark',
      category: 'landmarks',
      label: 'Plaza Ofrenda & Palacio de Recuerdos',
      angles: [
        {
          id: 'west-oblique',
          label: 'West plaza oblique view toward the ofrenda and belfry',
          x: -7.5,
          north: 82,
          floor: 0.9,
          yaw: -0.62,
        },
        {
          id: 'north-plaza-front',
          label: 'North plaza approach facing Palacio de Recuerdos',
          x: 0,
          north: 92,
          floor: 0.9,
          yaw: 0,
        },
      ],
    },
    {
      id: 'estacion-central-stair',
      category: 'stairs',
      label: 'Estacion Central West Lower Stairway',
      angles: [
        {
          id: 'uphill',
          label: 'Base of stairway looking uphill along risers',
          x: 105.9,
          north: 102,
          floor: 3.25,
          yaw: 0,
        },
        {
          id: 'downhill',
          label: 'Upper landing looking downhill along stairway',
          x: 105.9,
          north: 108,
          floor: 6.55,
          yaw: Math.PI,
        },
      ],
    },
    {
      id: 'west-terrace-skywalk',
      category: 'bridges',
      label: 'West Terrace Skywalk Bridge (bridge-west-y45-t3)',
      angles: [
        {
          id: 'west-approach',
          label: 'West abutment looking east across the skywalk deck',
          x: -62.5,
          north: 42.05,
          floor: 7.2,
          yaw: 1.5708,
        },
        {
          id: 'east-approach',
          label: 'East abutment looking west across the skywalk deck',
          x: -37.5,
          north: 42.05,
          floor: 7.2,
          yaw: -1.5708,
        },
      ],
    },
    {
      id: 'hillside-lantern-terrace',
      category: 'terraces',
      label: 'Lantern Quarter Hillside Terrace',
      angles: [
        {
          id: 'west-overlook',
          label: 'West Lantern Quarter terrace looking across the hillside',
          x: -12,
          north: 132,
          floor: 5.4,
          yaw: 2.3562,
        },
        {
          id: 'east-overlook',
          label: 'East Lantern Quarter terrace looking across the hillside',
          x: 12,
          north: 132,
          floor: 5.4,
          yaw: -2.3562,
        },
      ],
    },
    {
      id: 'casa-e4-hearth-interior',
      category: 'interiors',
      label: 'Casa E4 Enterable Hearth Interior',
      angles: [
        {
          id: 'hearth-front',
          label: 'Direct interior framing of the stone hearth and mantle',
          x: 47.11,
          north: 201.95,
          floor: 12.6,
          yaw: 0,
        },
        {
          id: 'hearth-oblique',
          label: 'Oblique interior framing of the hearth jambs and room walls',
          x: 48.61,
          north: 202.35,
          floor: 12.6,
          yaw: -0.5984,
        },
      ],
    },
    {
      id: 'plaza-mariachi-npcs',
      category: 'npcs',
      label: 'Plaza Mariachi Ensemble NPCs',
      angles: [
        {
          id: 'south-center',
          label: 'South plaza center framing stationary mariachi NPCs and labels',
          x: 0,
          north: 64.5,
          floor: 0.9,
          yaw: 0,
        },
        {
          id: 'east-flank',
          label: 'East plaza flank framing mariachi NPCs from an oblique angle',
          x: 6.5,
          north: 67.5,
          floor: 0.9,
          yaw: 0.95,
        },
      ],
    },
    {
      id: 'gothic-castle-courtyard',
      category: 'landmarks',
      district: 'gothic-castle',
      label: 'Gothic Castle Courtyard & Candlelit Hall',
      angles: [
        {
          id: 'courtyard-approach',
          label: 'South courtyard looking north toward the Candlelit Hall portal and clock tower',
          x: 0,
          north: 556,
          floor: 18.9,
          yaw: 0,
        },
        {
          id: 'gallery-west-overlook',
          label: 'West ribbed gallery overlooking the castle interior and north ramparts',
          x: -13.5,
          north: 599,
          floor: 23.7,
          yaw: 1.15,
        },
      ],
    },
    {
      id: 'gothic-castle-clock-belfry',
      category: 'landmarks',
      district: 'gothic-castle',
      label: 'Gothic Castle Clock Tower Belfry (45.0 m)',
      angles: [
        {
          id: 'belfry-south-overlook',
          label:
            'Clock Tower Belfry south deck overlooking the Candlelit Hall roof, corner turrets, and courtyard',
          x: 0,
          north: 622,
          floor: 45,
          yaw: Math.PI,
        },
        {
          id: 'belfry-ne-corner',
          label:
            'Clock Tower Belfry northeast corner framing the belfry parapets, stairwell, and west turrets',
          x: 2.5,
          north: 627.5,
          floor: 45,
          yaw: -2.3562,
        },
      ],
    },
    {
      id: 'gothic-castle-turrets-ramparts',
      category: 'terraces',
      district: 'gothic-castle',
      label: 'Gothic Castle Corner Turret Decks, Turret Stairs & North Ramparts',
      angles: [
        {
          id: 'sw-turret-deck',
          label:
            'Southwest conical turret deck (32.9 m) overlooking the SW turret stairs, courtyard, and east flank',
          x: -18.8,
          north: 547,
          floor: 32.9,
          yaw: 0.5,
        },
        {
          id: 'nw-turret-deck',
          label:
            'Northwest conical turret deck (35.4 m) framing the NW turret stairs, north ramparts, and Clock Tower',
          x: -18.8,
          north: 613.38,
          floor: 35.4,
          yaw: 1.5708,
        },
      ],
    },
    {
      id: 'gothic-castle-far-lod-skyline',
      category: 'landmarks',
      district: 'gothic-castle',
      label: 'Gothic Castle Far-LOD Skyline Silhouette',
      angles: [
        {
          id: 'acantilado-noroeste-overlook',
          label:
            'Acantilado Noroeste station platform looking NNE at the far-LOD Gothic Castle spires and turrets',
          x: -120.5,
          north: 350,
          floor: 25.16,
          yaw: 0.47,
        },
        {
          id: 'mirador-velas-overlook',
          label:
            'Estacion Mirador Velas platform looking north across the central valley at the far-LOD Gothic Castle skyline',
          x: 0,
          north: 391.5,
          floor: 23.8,
          yaw: 0,
        },
      ],
    },
    {
      id: 'wizarding-village-street',
      category: 'landmarks',
      district: 'wizarding-village',
      label: 'Wizarding Village High Street & Starry Cauldron Square',
      angles: [
        {
          id: 'high-street-west',
          label: 'East high street looking west along crooked cobblestone storefronts',
          x: -230,
          north: 221.5,
          floor: 8.1,
          yaw: -1.42,
        },
        {
          id: 'village-square-east',
          label: 'East entrance to Starry Cauldron Square framing surrounding storefronts',
          x: -290,
          north: 232,
          floor: 8.1,
          yaw: -1.5708,
        },
      ],
    },
    {
      id: 'crown-hub-cable-terminals',
      category: 'landmarks',
      label: 'Crown Hub Cable Car Terminals & Shared Diagonal Gantry',
      angles: [
        {
          id: 'west-deck-approach',
          label:
            'South Teleferico Corona entrance looking NE at the diagonal gantry, TELEFERICO sign, and boarding ramps',
          x: -24,
          north: 154.5,
          floor: 8.1,
          yaw: 0.85,
        },
        {
          id: 'crown-overlook-oblique',
          label:
            'Crown Overlook approach looking WNW across departing cables, gantry legs, and Hillside Stair clearance',
          x: -13,
          north: 155,
          floor: 8.1,
          yaw: -1.249,
        },
      ],
    },
    {
      id: 'east-canyon-tower',
      category: 'landmarks',
      label: 'East Canyon Tower & Teleferico Este Crossbeam',
      angles: [
        {
          id: 'rest-lounge-oblique',
          label:
            'East Rest Lounge looking NE up at the perpendicular East Canyon Tower crossbeam and dual cables',
          x: 86,
          north: 162,
          floor: 5.4,
          yaw: 0.709,
        },
        {
          id: 'lower-city-north',
          label:
            'Lower City north walkway looking SSE at East Canyon Tower shaft clearance and crossbeam',
          x: 90.5,
          north: 190,
          floor: -3.6,
          yaw: 2.65,
        },
      ],
    },
    {
      id: 'canyon-aqueducts-south',
      category: 'bridges',
      coverage: 'canyon-aqueduct',
      label: 'Marigold Crossing & Flanking Canyon Aqueduct Piers',
      angles: [
        {
          id: 'marigold-west-piers',
          label:
            'Lower City west walkway looking SSE at Marigold Crossing aqueduct piers and flanking canyon arches',
          x: -20,
          north: 34,
          floor: -3.6,
          yaw: 2.45,
        },
        {
          id: 'marigold-east-piers',
          label: 'Lower City east walkway looking SSW at Marigold Crossing aqueduct piers',
          x: 20,
          north: 34,
          floor: -3.6,
          yaw: -2.45,
        },
      ],
    },
    {
      id: 'canyon-aqueducts-central',
      category: 'bridges',
      coverage: 'canyon-aqueduct',
      label: 'Belfry Walk, Lantern Quarter & Crown Overlook Canyon Aqueducts',
      angles: [
        {
          id: 'belfry-east-arches',
          label:
            'Lower City east corridor looking west at Belfry Walk and Lookout canyon aqueduct piers',
          x: 59,
          north: 98,
          floor: -3.6,
          yaw: -1.5708,
        },
        {
          id: 'crown-north-arches',
          label:
            'Lower City north corridor looking south at Crown Overlook and Lantern Quarter canyon aqueduct arches',
          x: 0,
          north: 190,
          floor: -3.6,
          yaw: Math.PI,
        },
      ],
    },
    {
      id: 'crown-hub-east-ramp',
      category: 'stairs',
      coverage: 'cable-car-ramp',
      label: 'Crown Hub East-Line Cable Car Boarding Ramp',
      angles: [
        {
          id: 'ramp-toe-west',
          label: 'Crown Overlook deck looking west up the Crown Hub East-line boarding ramp',
          x: -5.5,
          north: 155,
          floor: 8.1,
          yaw: -1.8539,
        },
        {
          id: 'ramp-oblique-sw',
          label:
            'Crown Overlook oblique view across the East-line ramp treads, guardrails, and landing',
          x: -8.5,
          north: 157.5,
          floor: 8.1,
          yaw: -2.594,
        },
      ],
    },
    {
      id: 'mirador-estrellas-ramp',
      category: 'stairs',
      coverage: 'cable-car-ramp',
      label: 'Mirador de las Estrellas Cable Car Boarding Ramp',
      angles: [
        {
          id: 'ramp-toe-west',
          label:
            'Mirador de las Estrellas summit plaza looking west up the cable-car boarding ramp',
          x: 10.5,
          north: 466.55,
          floor: 18.9,
          yaw: -1.5708,
        },
        {
          id: 'ramp-oblique-sw',
          label:
            'Mirador de las Estrellas oblique framing of the summit boarding ramp, guardrails, and landing',
          x: 6.5,
          north: 472,
          floor: 18.9,
          yaw: -2.4514,
        },
      ],
    },
    {
      id: 'sala-mirador-ramp',
      category: 'stairs',
      coverage: 'cable-car-ramp',
      label: 'Sala Mirador Cable Car Boarding Ramp',
      angles: [
        {
          id: 'ramp-toe-west',
          label: 'Mirador del Consejo deck looking west up the Sala Mirador boarding ramp',
          x: 176.5,
          north: 182,
          floor: 8.1,
          yaw: -1.5708,
        },
        {
          id: 'ramp-oblique-sw',
          label:
            'Mirador del Consejo oblique framing of the Sala Mirador boarding ramp and portal gantry',
          x: 173,
          north: 188,
          floor: 8.1,
          yaw: -2.7468,
        },
      ],
    },
    {
      id: 'upper-tier-crown-npcs',
      category: 'npcs',
      label: 'Upper-Tier Crown Overlook Musician NPC (floor >= 5)',
      angles: [
        {
          id: 'crown-south',
          label: 'Crown Overlook south approach framing stationary musician Don Alejandro',
          x: 4.5,
          north: 153,
          floor: 8.1,
          yaw: 0,
        },
        {
          id: 'crown-west',
          label: 'Crown Overlook west flank framing Don Alejandro from an oblique angle',
          x: -1.5,
          north: 158,
          floor: 8.1,
          yaw: 1.5708,
        },
      ],
    },
    {
      id: 'gothic-castle-npcs',
      category: 'npcs',
      district: 'gothic-castle',
      label: 'Gothic Castle Candlelit Hall Keeper NPC',
      angles: [
        {
          id: 'hall-keeper-south',
          label: 'Candlelit Hall nave framing stationary Veladora Beatriz and nameplate',
          x: 0,
          north: 588,
          floor: 18.9,
          yaw: 0,
        },
        {
          id: 'hall-keeper-oblique',
          label: 'Candlelit Hall west aisle framing Veladora Beatriz obliquely',
          x: -3.5,
          north: 590,
          floor: 18.9,
          yaw: 0.7188,
        },
      ],
    },
    {
      id: 'wizarding-village-npcs',
      category: 'npcs',
      district: 'wizarding-village',
      label: 'Wizarding Village Starry Cauldron Square NPCs',
      angles: [
        {
          id: 'square-troubadour-east',
          label: 'Starry Cauldron Square east approach framing stationary Trovador Aurelio',
          x: -286,
          north: 228,
          floor: 8.1,
          yaw: -1.5708,
        },
        {
          id: 'square-troubadour-north',
          label: 'Starry Cauldron Square north flank framing Trovador Aurelio and plaza NPCs',
          x: -292,
          north: 234,
          floor: 8.1,
          yaw: Math.PI,
        },
      ],
    },
  ].map(freezeViewpoint),
);

export function buildAngleQuery(angle) {
  return `?x=${angle.x}&z=${angle.north}&floor=${angle.floor}&yaw=${angle.yaw}`;
}

export function flattenManifestAngles(manifest = VISUAL_AUDIT_MANIFEST) {
  const flat = [];
  for (const vp of manifest) {
    for (const angle of vp.angles) {
      flat.push({
        name: `${vp.category}-${vp.id}-${angle.id}`,
        viewpointId: vp.id,
        viewpointLabel: vp.label,
        category: vp.category,
        angleId: angle.id,
        angleLabel: angle.label,
        x: angle.x,
        north: angle.north,
        floor: angle.floor,
        yaw: angle.yaw,
        query: buildAngleQuery(angle),
      });
    }
  }
  return flat;
}

function angularDistanceRad(a, b) {
  const diff = Math.abs(((((a - b) % (Math.PI * 2)) + Math.PI * 3) % (Math.PI * 2)) - Math.PI);
  return diff;
}

function isAngleInDistrict(angle, district) {
  return (
    angle.x >= district.minX &&
    angle.x <= district.maxX &&
    angle.north >= district.minNorth &&
    angle.north <= district.maxNorth
  );
}

export function validateVisualAuditManifest(
  manifest = VISUAL_AUDIT_MANIFEST,
  {
    floorAt,
    canStand,
    requiredCategories = VISUAL_AUDIT_CATEGORIES,
    requiredExpansionDistricts = VISUAL_AUDIT_EXPANSION_DISTRICTS,
    requiredCableRamps = VISUAL_AUDIT_REQUIRED_CABLE_RAMPS,
    upperTierMinFloor = VISUAL_AUDIT_UPPER_TIER_MIN_FLOOR,
  } = {},
) {
  const errors = [];
  const categoryCounts = Object.fromEntries(requiredCategories.map((cat) => [cat, 0]));
  const expansionDistrictCounts = Object.fromEntries(
    requiredExpansionDistricts.map((district) => [district.id, 0]),
  );
  const expansionDistrictNpcCounts = Object.fromEntries(
    requiredExpansionDistricts.map((district) => [district.id, 0]),
  );
  const cableRampIdsCovered = new Set();
  let aqueductViewpointCount = 0;
  let upperTierNpcViewpointCount = 0;
  const seenViewpoints = new Set();
  const seenAngleKeys = new Set();
  let angleCount = 0;

  if (!Array.isArray(manifest) || manifest.length === 0) {
    errors.push('Manifest must be a non-empty array of viewpoints');
    return {
      valid: false,
      errors,
      categoryCounts,
      expansionDistrictCounts,
      expansionDistrictNpcCounts,
      aqueductViewpointCount,
      cableRampCount: 0,
      upperTierNpcViewpointCount,
      viewpointCount: 0,
      angleCount: 0,
    };
  }

  for (const vp of manifest) {
    if (!vp || typeof vp !== 'object') {
      errors.push('Manifest contains a non-object viewpoint entry');
      continue;
    }
    if (typeof vp.id !== 'string' || vp.id.trim() === '') {
      errors.push('Viewpoint is missing a non-empty string id');
      continue;
    }
    if (seenViewpoints.has(vp.id)) {
      errors.push(`Duplicate viewpoint id "${vp.id}"`);
    }
    seenViewpoints.add(vp.id);

    if (!requiredCategories.includes(vp.category)) {
      errors.push(`Viewpoint "${vp.id}" has unknown category "${vp.category}"`);
    } else {
      categoryCounts[vp.category] += 1;
    }

    if (!Array.isArray(vp.angles) || vp.angles.length < MIN_ANGLES_PER_VIEWPOINT) {
      errors.push(
        `Viewpoint "${vp.id}" must define at least ${MIN_ANGLES_PER_VIEWPOINT} camera angles`,
      );
      continue;
    }

    const validAngles = [];
    for (const angle of vp.angles) {
      angleCount += 1;
      const key = `${vp.id}/${angle?.id}`;
      if (!angle || typeof angle.id !== 'string' || angle.id.trim() === '') {
        errors.push(`Viewpoint "${vp.id}" has an angle without a valid id`);
        continue;
      }
      if (seenAngleKeys.has(key)) {
        errors.push(`Duplicate angle id "${key}"`);
      }
      seenAngleKeys.add(key);

      if (
        !Number.isFinite(angle.x) ||
        !Number.isFinite(angle.north) ||
        !Number.isFinite(angle.floor) ||
        !Number.isFinite(angle.yaw)
      ) {
        errors.push(`Angle "${key}" has non-finite coordinates or yaw`);
        continue;
      }

      if (typeof floorAt === 'function' && typeof canStand === 'function') {
        const resolvedFloor = floorAt(angle.x, angle.north, angle.floor);
        if (resolvedFloor === undefined) {
          errors.push(
            `Angle "${key}" at (${angle.x}, ${angle.north}, floor=${angle.floor}) has no walkable floor`,
          );
        } else {
          if (Math.abs(resolvedFloor - angle.floor) > MAX_FLOOR_DELTA_M) {
            errors.push(
              `Angle "${key}" floor=${angle.floor} drifts from walkable floor=${resolvedFloor.toFixed(3)}`,
            );
          }
          if (!canStand(angle.x, angle.north, resolvedFloor)) {
            errors.push(
              `Angle "${key}" at (${angle.x}, ${angle.north}, floor=${resolvedFloor.toFixed(3)}) is blocked/unstandable`,
            );
          }
        }
      }

      validAngles.push(angle);
    }

    for (let i = 0; i < validAngles.length; i += 1) {
      for (let j = i + 1; j < validAngles.length; j += 1) {
        const a = validAngles[i];
        const b = validAngles[j];
        const posDist = Math.hypot(a.x - b.x, a.north - b.north, a.floor - b.floor);
        const yawDist = angularDistanceRad(a.yaw, b.yaw);
        if (posDist < MIN_POSITION_SEPARATION_M && yawDist < MIN_YAW_SEPARATION_RAD) {
          errors.push(
            `Viewpoint "${vp.id}" angles "${a.id}" and "${b.id}" are not distinct (posDist=${posDist.toFixed(3)}m, yawDist=${yawDist.toFixed(3)}rad)`,
          );
        }
      }
    }

    if (vp.coverage === 'canyon-aqueduct' && validAngles.length >= MIN_ANGLES_PER_VIEWPOINT) {
      aqueductViewpointCount += 1;
    }

    if (
      vp.coverage === 'cable-car-ramp' &&
      validAngles.length >= MIN_ANGLES_PER_VIEWPOINT &&
      requiredCableRamps.includes(vp.id)
    ) {
      cableRampIdsCovered.add(vp.id);
    }

    if (
      vp.category === 'npcs' &&
      validAngles.filter((angle) => angle.floor >= upperTierMinFloor).length >=
        MIN_ANGLES_PER_VIEWPOINT
    ) {
      upperTierNpcViewpointCount += 1;
    }

    for (const district of requiredExpansionDistricts) {
      const inDistrictCount = validAngles.filter((angle) =>
        isAngleInDistrict(angle, district),
      ).length;
      if (inDistrictCount >= MIN_ANGLES_PER_VIEWPOINT) {
        expansionDistrictCounts[district.id] += 1;
        if (vp.category === 'npcs') {
          expansionDistrictNpcCounts[district.id] += 1;
        }
      }
    }
  }

  for (const cat of requiredCategories) {
    if ((categoryCounts[cat] ?? 0) === 0) {
      errors.push(`Missing required visual audit category "${cat}"`);
    }
  }

  for (const district of requiredExpansionDistricts) {
    if ((expansionDistrictCounts[district.id] ?? 0) === 0) {
      errors.push(`Missing required expansion district "${district.id}"`);
    }
    if ((expansionDistrictNpcCounts[district.id] ?? 0) === 0) {
      errors.push(`Missing required expansion district NPC viewpoint "${district.id}"`);
    }
  }

  if (aqueductViewpointCount === 0) {
    errors.push('Missing required canyon aqueduct viewpoint coverage');
  }

  for (const rampId of requiredCableRamps) {
    if (!cableRampIdsCovered.has(rampId)) {
      errors.push(`Missing required cable-car boarding ramp viewpoint "${rampId}"`);
    }
  }

  if (upperTierNpcViewpointCount === 0) {
    errors.push(`Missing required upper-tier NPC viewpoint (floor >= ${upperTierMinFloor})`);
  }

  return {
    valid: errors.length === 0,
    errors,
    categoryCounts,
    expansionDistrictCounts,
    expansionDistrictNpcCounts,
    aqueductViewpointCount,
    cableRampCount: cableRampIdsCovered.size,
    upperTierNpcViewpointCount,
    viewpointCount: manifest.length,
    angleCount,
  };
}
