import { RUN_SPEED, WALK_SPEED } from './movement-constants.js';

export { RUN_SPEED, WALK_SPEED };

export function quantizeMoveCoord(value) {
  const rounded = Math.round(value * 1000) / 1000;
  return rounded === 0 ? 0 : rounded;
}

export const EMPTY_TRANSIT = { trolley: null, cablecars: [] };

export function collectTransitPlatforms(transit) {
  const { trolley, cablecars = [] } = transit ?? EMPTY_TRANSIT;
  const list = [];
  const add = (id, { name, platform: [x, north, floor] }) =>
    list.push({ id, name, x, north, floor });
  for (const st of trolley?.stations ?? []) add(`trolley:${st.id}`, st);
  for (const line of cablecars) {
    add(`${line.id}:start`, line.start);
    add(`${line.id}:end`, line.end);
  }
  return list;
}

const ARRIVAL_BINARY_MAGIC = 0x31524143; // 'CAR1' little-endian
const ARRIVAL_BINARY_HEADER_BYTES = 12;
const NPCS_BINARY_MAGIC = 0x31504e43; // 'CNP1' little-endian
const NPCS_BINARY_HEADER_BYTES = 8;

function toUint8Array(binary, label) {
  const bytes =
    binary instanceof ArrayBuffer
      ? new Uint8Array(binary)
      : ArrayBuffer.isView(binary)
        ? new Uint8Array(binary.buffer, binary.byteOffset, binary.byteLength)
        : null;
  if (!bytes) {
    throw new Error(`Invalid binary ${label} buffer`);
  }
  return bytes;
}

function createDeltaPointReader(bytes, startOffset, label) {
  let offset = startOffset;
  const readInt = () => {
    let shift = 0;
    let value = 0;
    while (offset < bytes.length) {
      const byte = bytes[offset++];
      value |= (byte & 0x7f) << shift;
      if ((byte & 0x80) === 0) {
        return (value >>> 1) ^ -(value & 1);
      }
      shift += 7;
    }
    throw new Error(`Unexpected end of binary ${label} buffer`);
  };

  return () => {
    const count = readInt();
    const out = new Array(count);
    let px = 0;
    let pn = 0;
    let pf = 0;
    for (let i = 0; i < count; i++) {
      px += readInt();
      pn += readInt();
      pf += readInt();
      out[i] = [px / 100, pn / 100, pf / 100];
    }
    return out;
  };
}

function decodeDistrictArrivalBinary(arrivalBinary) {
  const bytes = toUint8Array(arrivalBinary, 'arrival');
  if (bytes.byteLength < ARRIVAL_BINARY_HEADER_BYTES) {
    throw new Error('Invalid binary arrival buffer');
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const magic = view.getUint32(0, true);
  if (magic !== ARRIVAL_BINARY_MAGIC) {
    throw new Error(`Unexpected binary arrival header magic: 0x${magic.toString(16)}`);
  }
  const hasTrolley = view.getUint32(4, true);
  if (hasTrolley !== 0 && hasTrolley !== 1) {
    throw new Error(`Invalid binary arrival trolley flag: ${hasTrolley}`);
  }
  const cablecarCount = view.getUint32(8, true);

  const readDeltaPoints = createDeltaPointReader(bytes, ARRIVAL_BINARY_HEADER_BYTES, 'arrival');
  const trolleyPoints = hasTrolley ? readDeltaPoints() : null;
  const cablecarPoints = new Array(cablecarCount);
  for (let i = 0; i < cablecarCount; i++) {
    cablecarPoints[i] = readDeltaPoints();
  }

  return { trolleyPoints, cablecarPoints };
}

export function decodeDistrictNpcsBinary(npcsBinary) {
  const bytes = toUint8Array(npcsBinary, 'npcs');
  if (bytes.byteLength < NPCS_BINARY_HEADER_BYTES) {
    throw new Error('Invalid binary npcs buffer');
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const magic = view.getUint32(0, true);
  if (magic !== NPCS_BINARY_MAGIC) {
    throw new Error(`Unexpected binary npcs header magic: 0x${magic.toString(16)}`);
  }
  const npcCount = view.getUint32(4, true);

  const readDeltaPoints = createDeltaPointReader(bytes, NPCS_BINARY_HEADER_BYTES, 'npcs');
  const npcPaths = new Array(npcCount);
  for (let i = 0; i < npcCount; i++) {
    npcPaths[i] = readDeltaPoints();
  }

  return { npcPaths };
}

export function expandDistrictNpcs(npcsData, npcsBinary = null) {
  if (!npcsData || typeof npcsData !== 'object') return npcsData;
  const binary = npcsBinary ? decodeDistrictNpcsBinary(npcsBinary) : null;
  const s = npcsData.strings;
  const str = (v) => (typeof v === 'number' ? s?.[v] : v);

  if (npcsData.npcs) {
    npcsData.npcs = npcsData.npcs.map((e, i) => {
      if (!Array.isArray(e)) return e;
      const o = {
        id: e[0],
        name: e[1],
        color: str(e[2]),
        hat: str(e[3]),
        prop: str(e[4]),
        path: binary?.npcPaths[i] ?? [],
        floor: e[5],
        speed: e[6],
      };
      if (e[7] != null) o.sound = str(e[7]);
      if (e[8] != null) o.seatBenchId = e[8];
      if (e[9] != null) o.seatSlotIndex = e[9];
      if (typeof e[10] === 'number' && Number.isFinite(e[10])) o.facingYaw = e[10];
      return o;
    });
  }

  delete npcsData.strings;
  return npcsData;
}

export function expandDistrictArrival(arrival, arrivalBinary = null) {
  if (!arrival || typeof arrival !== 'object') return arrival;
  const binary = arrivalBinary ? decodeDistrictArrivalBinary(arrivalBinary) : null;
  const s = arrival.strings;
  const str = (v) => (typeof v === 'number' ? s?.[v] : v);
  const expand = (list, fn) => list?.map((e, i) => (Array.isArray(e) ? fn(e, i) : e));

  if (arrival.spots) {
    arrival.spots = expand(arrival.spots, (e) => {
      const o = { id: e[0], x: e[1], north: e[2], floor: e[3], radius: e[4] };
      if (e[5] != null) o.kind = str(e[5]);
      if (e[6] != null) o.event = str(e[6]);
      if (e[7]) o.sit = true;
      return o;
    });
  }

  if (arrival.fountains) {
    arrival.fountains = expand(arrival.fountains, (e) => ({
      x: e[0],
      north: e[1],
      floor: e[2],
      radius: e[3],
      color: str(e[4]),
    }));
  }

  if (arrival.meetingScreens) {
    arrival.meetingScreens = expand(arrival.meetingScreens, (e) => ({
      spotId: e[0],
      x: e[1],
      y: e[2],
      north: e[3],
    }));
  }

  if (Array.isArray(arrival.transit)) {
    const [rawTrolley, rawCablecars = []] = arrival.transit;
    const expandEndpoint = (ep) => {
      const pos = [ep[1], ep[2], ep[3]];
      const platform = ep.length >= 7 ? [ep[4], ep[5], ep[6]] : [ep[1], ep[2], ep[3]];
      return { name: str(ep[0]), pos, platform };
    };
    const trolley = Array.isArray(rawTrolley)
      ? {
          points: binary?.trolleyPoints ?? [],
          stations: (rawTrolley[0] ?? []).map((st) => ({
            id: st[0],
            name: st[1],
            t: st[2],
            track: [st[3], st[4], st[5]],
            platform: [st[6], st[7], st[8]],
          })),
          vehicles: (rawTrolley[1] ?? []).map((v) => ({
            id: v[0],
            name: v[1],
            body: v[2],
            trim: v[3],
            stripe: v[4],
            offset: v[5],
          })),
        }
      : null;
    const cablecars = rawCablecars.map((c, i) => ({
      id: c[0],
      name: c[1],
      start: expandEndpoint(c[2]),
      end: expandEndpoint(c[3]),
      points: binary?.cablecarPoints[i] ?? [],
      color: str(c[4]),
    }));
    arrival.transit = { trolley, cablecars };
  }

  delete arrival.strings;
  return arrival;
}

const ENCLOSED_SPOT_KINDS = new Set(['cave', 'tunnel', 'fitness', 'meeting', 'supermarket']);
const GOTHIC_HALL_SPOT_KIND_RE = /^((gothic|great|castle)[_-]hall|(gothic[_-])?cathedral)$/i;
const GOTHIC_HALL_REGION_RE =
  /(gothic|(great|castle|banquet|candlelit)[\s_-]+hall|ribbed[\s_-]+corridor|cath?edral|gran[\s_-]+sal[oó]n|sal[oó]n[\s_-]+g[oó]tico|sal[oó]n[\s_-]+de[\s_-]+las[\s_-]+velas|chapel|capilla|cloister|sanctuary|\bnave\b)/i;
const OUTDOOR_EXACT_REGIONS = new Set([
  'café de la estación',
  'cafe de la estacion',
  'chocolatería del acantilado',
  'chocolateria del acantilado',
]);
const ALWAYS_ENCLOSED_REGION_RE = /\b(?:casa|shop|gym|cave|tunnel)\b/i;
const OUTDOOR_PREFIX_REGION_RE =
  /^(?:plaza|callej[oó]n|mirador|paseo|avenida|camino|sendero|cuesta|puente|rampa|subida|acceso|estaci[oó]n)\s+/i;
const ENCLOSED_BUILDING_REGION_RE =
  /(?:^|[\s·&])(?:caf[eé]|chocolater[ií]a|panader[ií]a|supermercado|mercado express|mausoleo|palacio|sala|checkpoint|tower)(?=$|[\s·&])/i;

export function isGothicHallSpotKind(spotKind = '') {
  return typeof spotKind === 'string' && GOTHIC_HALL_SPOT_KIND_RE.test(spotKind.trim());
}

export function isGothicHallRegion(regionName = '') {
  return typeof regionName === 'string' && GOTHIC_HALL_REGION_RE.test(regionName);
}

/**
 * Classifies whether a runtime location is enclosed (cave, tunnel, Gothic hall, gym, or interior building)
 * using existing region labels, mood state, and spot kinds without extra spatial assets.
 */
export function isEnclosedLocation({ regionName = '', mood = 'outdoor', spotKind = '' } = {}) {
  if (mood === 'cave' || mood === 'tunnel' || mood === 'gothic_hall' || mood === 'interior')
    return true;
  if (spotKind && (ENCLOSED_SPOT_KINDS.has(spotKind) || isGothicHallSpotKind(spotKind)))
    return true;
  const name = typeof regionName === 'string' ? regionName.trim().toLowerCase() : '';
  if (!name) return false;
  if (GOTHIC_HALL_REGION_RE.test(name)) return true;
  if (ALWAYS_ENCLOSED_REGION_RE.test(name)) return true;
  if (OUTDOOR_EXACT_REGIONS.has(name)) return false;
  if (OUTDOOR_PREFIX_REGION_RE.test(name)) return false;
  return ENCLOSED_BUILDING_REGION_RE.test(name);
}

/**
 * Zero-allocation enclosure parity check shared across NPC audio, reactions, and interactions.
 * Two actors share an enclosure only when their `enclosed` flags match and, when enclosed,
 * their `regionName` values match.
 */
export function enclosuresMatch(enclosedA, regionNameA, enclosedB, regionNameB) {
  const aEnclosed = Boolean(enclosedA);
  const bEnclosed = Boolean(enclosedB);
  if (aEnclosed !== bEnclosed) return false;
  return !aEnclosed || (regionNameA || '') === (regionNameB || '');
}
