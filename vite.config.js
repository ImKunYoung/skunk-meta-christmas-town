import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const rootDir = fileURLToPath(new URL('.', import.meta.url));
const districtJsonPath = path.resolve(rootDir, 'shared/district.json');
const cityGlbPath = path.resolve(rootDir, 'public/assets/ciudad.glb');
const cityGlbMetaPath = path.resolve(rootDir, 'src/city-glb-meta.js');
const navigationNodePath = path.resolve(rootDir, 'shared/navigation.js');
const navigationClientPath = path.resolve(rootDir, 'shared/navigation-client.js');

const JSON_CONTENT_TYPE = 'application/json; charset=utf-8';
const DISTRICT_ASSETS = [
  {
    key: 'arrival',
    virtualId: 'virtual:district-arrival-url',
    devPath: '/assets/district-arrival.json',
    filePrefix: 'district-arrival',
    ext: 'json',
    contentType: JSON_CONTENT_TYPE,
  },
  {
    key: 'arrivalBin',
    virtualId: 'virtual:district-arrival-bin-url',
    devPath: '/assets/district-arrival.bin',
    filePrefix: 'district-arrival',
    ext: 'bin',
    contentType: 'application/octet-stream',
  },
  {
    key: 'nav',
    virtualId: 'virtual:district-nav-url',
    devPath: '/assets/district-nav.json',
    filePrefix: 'district-nav',
    ext: 'json',
    contentType: JSON_CONTENT_TYPE,
  },
  {
    key: 'navBin',
    virtualId: 'virtual:district-nav-bin-url',
    devPath: '/assets/district-nav.bin',
    filePrefix: 'district-nav',
    ext: 'bin',
    contentType: 'application/octet-stream',
  },
  {
    key: 'npcs',
    virtualId: 'virtual:district-npcs-url',
    devPath: '/assets/district-npcs.json',
    filePrefix: 'district-npcs',
    ext: 'json',
    contentType: JSON_CONTENT_TYPE,
  },
  {
    key: 'npcsBin',
    virtualId: 'virtual:district-npcs-bin-url',
    devPath: '/assets/district-npcs.bin',
    filePrefix: 'district-npcs',
    ext: 'bin',
    contentType: 'application/octet-stream',
  },
  {
    key: 'ko',
    virtualId: 'virtual:district-ko-url',
    devPath: '/assets/district-ko.json',
    filePrefix: 'district-ko',
    ext: 'json',
    contentType: JSON_CONTENT_TYPE,
  },
].map((asset) => ({ ...asset, resolvedId: `\0${asset.virtualId}` }));

const DISTRICT_ASSET_BY_KEY = new Map(DISTRICT_ASSETS.map((asset) => [asset.key, asset]));
const DISTRICT_ASSET_BY_VIRTUAL_ID = new Map(
  DISTRICT_ASSETS.map((asset) => [asset.virtualId, asset]),
);
const DISTRICT_ASSET_BY_RESOLVED_ID = new Map(
  DISTRICT_ASSETS.map((asset) => [asset.resolvedId, asset]),
);
const VIRTUAL_CITY_GLB_META_ID = 'virtual:city-glb-meta';
const RESOLVED_VIRTUAL_CITY_GLB_META_ID = '\0virtual:city-glb-meta';
const NPC_PROP_SOUNDS = new Set(['guitar', 'violin', 'trumpet', 'accordion', 'maracas', 'coffee']);
const GLTF_DRACO_SUFFIXES = [
  'libs/draco/gltf/draco_decoder.wasm',
  'libs/draco/gltf/draco_wasm_wrapper.js',
];

function roundNumber(value, decimals = 2) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return value;
  const factor = 10 ** decimals;
  const rounded = Math.round(value * factor) / factor;
  return Object.is(rounded, -0) ? 0 : rounded;
}

function roundNumbersDeep(value, decimals = 2) {
  if (typeof value === 'number') return roundNumber(value, decimals);
  if (Array.isArray(value)) {
    return value.map((item) => roundNumbersDeep(item, decimals));
  }
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = roundNumbersDeep(v, decimals);
    }
    return out;
  }
  return value;
}

function inferNpcRoleSound(role) {
  if (typeof role !== 'string') return null;
  if (role.includes('가수')) return 'singer';
  if (role.includes('기관사') || role.includes('역무원') || role.includes('안내원')) {
    return 'conductor';
  }
  if (role.includes('마트') || role.includes('슈퍼')) return 'market';
  if (role.includes('코치')) return 'coach';
  if (role.includes('동굴') || role.includes('천문학자')) return 'crystal';
  return null;
}

function findGltfDracoAssetFileNames(bundle) {
  const found = new Map();
  for (const item of Object.values(bundle)) {
    if (item.type !== 'asset') continue;
    const originalNames = Array.isArray(item.originalFileNames) ? item.originalFileNames : [];
    for (const originalName of originalNames) {
      const normalized = originalName.replace(/\\/g, '/');
      for (const suffix of GLTF_DRACO_SUFFIXES) {
        if (normalized.endsWith(`/${suffix}`) || normalized === suffix) {
          found.set(suffix, item.fileName);
        }
      }
    }
  }
  return GLTF_DRACO_SUFFIXES.map((suffix) => found.get(suffix)).filter(Boolean);
}

function readCityGlbMetadata(base = '/') {
  const glbBuffer = readFileSync(cityGlbPath);
  const bytes = glbBuffer.byteLength;
  const hash = createHash('sha256').update(glbBuffer).digest('hex').slice(0, 8);
  const normalizedBase = base.endsWith('/') ? base : `${base}/`;
  return {
    bytes,
    hash,
    url: `${normalizedBase}assets/ciudad.glb?v=${hash}`,
    megabytesText: `${(bytes / (1024 * 1024)).toFixed(1)} MB`,
  };
}

const ARRIVAL_BINARY_MAGIC = 0x31524143; // 'CAR1' little-endian
const ARRIVAL_BINARY_HEADER_BYTES = 12;
const NPCS_BINARY_MAGIC = 0x31504e43; // 'CNP1' little-endian
const NPCS_BINARY_HEADER_BYTES = 8;
const NAV_BINARY_MAGIC = 0x31564e43; // 'CNV1' little-endian
const NAV_BINARY_HEADER_BYTES = 24;
const WALK_AXIS_FLAGS = new Map([
  ['y', 1],
  ['x', 2],
]);

function pushZigzagVarint(out, n) {
  let u = ((n << 1) ^ (n >> 31)) >>> 0;
  while (u >= 0x80) {
    out.push((u & 0x7f) | 0x80);
    u >>>= 7;
  }
  out.push(u);
}

function writeDeltaPoints(out, points) {
  const list = Array.isArray(points) ? points : [];
  pushZigzagVarint(out, list.length | 0);
  let prevX = 0;
  let prevN = 0;
  let prevF = 0;
  for (let i = 0; i < list.length; i++) {
    const pt = list[i];
    const x = Math.round((pt[0] ?? 0) * 100) | 0;
    const n = Math.round((pt[1] ?? 0) * 100) | 0;
    const f = Math.round((pt[2] ?? 0) * 100) | 0;
    pushZigzagVarint(out, x - prevX);
    pushZigzagVarint(out, n - prevN);
    pushZigzagVarint(out, f - prevF);
    prevX = x;
    prevN = n;
    prevF = f;
  }
}

function packArrivalBinaryPolylines({ transit }) {
  const body = [];
  const hasTrolley = transit?.trolley ? 1 : 0;
  const cablecars = Array.isArray(transit?.cablecars) ? transit.cablecars : [];

  if (hasTrolley) {
    writeDeltaPoints(body, transit.trolley.points);
  }
  for (let i = 0; i < cablecars.length; i++) {
    writeDeltaPoints(body, cablecars[i].points);
  }

  const buffer = Buffer.allocUnsafe(ARRIVAL_BINARY_HEADER_BYTES + body.length);
  buffer.writeUInt32LE(ARRIVAL_BINARY_MAGIC, 0);
  buffer.writeUInt32LE(hasTrolley, 4);
  buffer.writeUInt32LE(cablecars.length, 8);
  for (let i = 0; i < body.length; i++) {
    buffer[ARRIVAL_BINARY_HEADER_BYTES + i] = body[i];
  }
  return buffer;
}

function packNpcBinaryPolylines(npcs) {
  const body = [];
  const npcList = Array.isArray(npcs) ? npcs : [];

  for (let i = 0; i < npcList.length; i++) {
    writeDeltaPoints(body, npcList[i].path);
  }

  const buffer = Buffer.allocUnsafe(NPCS_BINARY_HEADER_BYTES + body.length);
  buffer.writeUInt32LE(NPCS_BINARY_MAGIC, 0);
  buffer.writeUInt32LE(npcList.length, 4);
  for (let i = 0; i < body.length; i++) {
    buffer[NPCS_BINARY_HEADER_BYTES + i] = body[i];
  }
  return buffer;
}

function packNavBinaryTables({ walks, quads, boxes, obbs, circles }) {
  const body = [];
  for (let r = 0; r < walks.length; r++) {
    const row = walks[r];
    pushZigzagVarint(body, Math.round(row[0] ?? 0) | 0);
    pushZigzagVarint(body, Math.round((row[1] ?? 0) * 100) | 0);
    pushZigzagVarint(body, Math.round((row[2] ?? 0) * 100) | 0);
    pushZigzagVarint(body, Math.round((row[3] ?? 0) * 100) | 0);
    pushZigzagVarint(body, Math.round((row[4] ?? 0) * 100) | 0);
    pushZigzagVarint(body, Math.round((row[5] ?? 0) * 100) | 0);
    if (row.length >= 8 && row[7] !== undefined && row[7] !== null) {
      const axisFlag = WALK_AXIS_FLAGS.get(row[7]);
      if (!axisFlag) {
        throw new Error(`Unsupported walk slope axis "${row[7]}" at walk index ${r}`);
      }
      pushZigzagVarint(body, axisFlag);
      pushZigzagVarint(body, Math.round((row[6] ?? 0) * 100) | 0);
    } else {
      pushZigzagVarint(body, 0);
    }
  }

  const writeTable = (rows, scales) => {
    const stride = scales.length;
    for (let r = 0; r < rows.length; r++) {
      const row = rows[r];
      for (let c = 0; c < stride; c++) {
        pushZigzagVarint(body, Math.round((row[c] ?? 0) * scales[c]) | 0);
      }
    }
  };

  writeTable(quads, QUAD_SCALES);
  writeTable(boxes, BOX_SCALES);
  writeTable(obbs, OBB_SCALES);
  writeTable(circles, CIRCLE_SCALES);

  const buffer = Buffer.allocUnsafe(NAV_BINARY_HEADER_BYTES + body.length);
  buffer.writeUInt32LE(NAV_BINARY_MAGIC, 0);
  buffer.writeUInt32LE(walks.length, 4);
  buffer.writeUInt32LE(quads.length, 8);
  buffer.writeUInt32LE(boxes.length, 12);
  buffer.writeUInt32LE(obbs.length, 16);
  buffer.writeUInt32LE(circles.length, 20);
  for (let i = 0; i < body.length; i++) {
    buffer[NAV_BINARY_HEADER_BYTES + i] = body[i];
  }
  return buffer;
}

const QUAD_SCALES = [1, 100, 100, 100, 100, 100, 100, 100, 100, 100, 100];
const BOX_SCALES = [100, 100, 100, 100, 100, 100];
const OBB_SCALES = [100, 100, 100, 100, 10_000, 10_000, 100, 100];
const CIRCLE_SCALES = [100, 100, 100, 100, 100];

function createStringInterner() {
  const table = [];
  const index = new Map();
  const intern = (value) => {
    if (typeof value !== 'string') return value;
    let idx = index.get(value);
    if (idx === undefined) {
      idx = table.length;
      table.push(value);
      index.set(value, idx);
    }
    return idx;
  };
  return { table, intern };
}

function createDistrictAsset(key, source) {
  const { filePrefix, ext } = DISTRICT_ASSET_BY_KEY.get(key);
  const hash = createHash('sha256').update(source).digest('hex').slice(0, 8);
  return {
    source,
    hash,
    fileName: `assets/${filePrefix}-${hash}.${ext}`,
  };
}

function buildPrunedDistrictAsset() {
  const data = JSON.parse(readFileSync(districtJsonPath, 'utf8'));
  const doorwayCount = Array.isArray(data.entrances) ? data.entrances.length : 0;
  delete data.entrances;
  delete data.interiors;
  delete data.spawns;
  data.doorwayCount = doorwayCount;

  const { table: regions, intern: internRegion } = createStringInterner();

  if (Array.isArray(data.walks)) {
    data.walks = data.walks.map((w) => [
      internRegion(w[0]),
      ...w.slice(1).map((v) => roundNumber(v, 2)),
    ]);
  }
  if (Array.isArray(data.quads)) {
    data.quads = data.quads.map((q) => [
      internRegion(q[0]),
      ...q.slice(1).map((v) => roundNumber(v, 2)),
    ]);
  }
  data.regions = regions;

  if (Array.isArray(data.boxes)) {
    data.boxes = data.boxes.map((box) => box.map((v) => roundNumber(v, 2)));
  }
  if (Array.isArray(data.obbs)) {
    data.obbs = data.obbs.map((obb) =>
      obb.map((v, idx) => roundNumber(v, idx === 4 || idx === 5 ? 4 : 2)),
    );
  }
  if (Array.isArray(data.circles)) {
    data.circles = data.circles.map((circle) => circle.map((v) => roundNumber(v, 2)));
  }
  if (Array.isArray(data.benches)) {
    data.benches = roundNumbersDeep(data.benches, 2);
  }
  if (Array.isArray(data.spots)) {
    data.spots = data.spots.map((spot) => {
      const { name: _name, subtitle: _subtitle, action: _action, ...rest } = spot;
      if (rest.sit === false) delete rest.sit;
      return roundNumbersDeep(rest, 2);
    });
  }

  const koEvents = {};
  if (Array.isArray(data.events)) {
    data.events = data.events.map((ev) => {
      const { title, detail, ...rest } = ev;
      if (ev.id !== undefined) {
        koEvents[ev.id] = { title, detail };
      }
      return roundNumbersDeep(rest, 2);
    });
  }

  if (Array.isArray(data.npcs)) {
    data.npcs = data.npcs.map((npc) => {
      const { role, lines: _lines, ...rest } = npc;
      if (rest.sound && rest.sound === rest.prop && NPC_PROP_SOUNDS.has(rest.prop)) {
        delete rest.sound;
      } else if (!rest.sound && !NPC_PROP_SOUNDS.has(rest.prop)) {
        const inferred = inferNpcRoleSound(role);
        if (inferred) rest.sound = inferred;
      }
      return roundNumbersDeep(rest, 2);
    });
  }

  const koAlebrijes = {};
  if (Array.isArray(data.alebrijes)) {
    data.alebrijes = data.alebrijes.map((al) => {
      const { name, lore, ...rest } = al;
      if (al.id !== undefined) {
        koAlebrijes[al.id] = { name, lore };
      }
      return roundNumbersDeep(rest, 2);
    });
  }

  if (Array.isArray(data.speakers)) {
    data.speakers = roundNumbersDeep(data.speakers, 2);
  }
  if (Array.isArray(data.fountains)) {
    data.fountains = roundNumbersDeep(data.fountains, 2);
  }
  if (Array.isArray(data.meetingScreens)) {
    data.meetingScreens = roundNumbersDeep(data.meetingScreens, 2);
  }
  if (Array.isArray(data.overlays)) {
    data.overlays = roundNumbersDeep(data.overlays, 2);
  }
  if (Array.isArray(data.gothicModules)) {
    data.gothicModules = roundNumbersDeep(data.gothicModules, 2);
  }
  if (Array.isArray(data.wizardingModules)) {
    data.wizardingModules = roundNumbersDeep(data.wizardingModules, 2);
  }
  if (data.transit) {
    data.transit = roundNumbersDeep(data.transit, 2);
  }

  const { table: benchLabels, intern: internBenchLabel } = createStringInterner();
  const compactBenches = Array.isArray(data.benches)
    ? data.benches.map((b) => {
        const tuple = [b.id, b.name, b.x, b.north, b.floor, b.yaw, internBenchLabel(b.label)];
        if (b.runtime) tuple.push(1);
        return tuple;
      })
    : [];

  const { table: arrivalStrings, intern: internArrivalString } = createStringInterner();

  const compactSpots = Array.isArray(data.spots)
    ? data.spots.map((spot) => {
        const tuple = [
          spot.id,
          spot.x,
          spot.north,
          spot.floor,
          spot.radius,
          internArrivalString(spot.kind),
          internArrivalString(spot.event),
        ];
        if (spot.sit) tuple.push(1);
        return tuple;
      })
    : [];

  const { table: npcStrings, intern: internNpcString } = createStringInterner();
  const compactNpcs = Array.isArray(data.npcs)
    ? data.npcs.map((npc) => {
        const tuple = [
          npc.id,
          npc.name,
          internNpcString(npc.color),
          internNpcString(npc.hat),
          internNpcString(npc.prop),
          npc.floor,
          npc.speed,
        ];
        const hasSeat = npc.seatBenchId !== undefined;
        const hasFacingYaw = Number.isFinite(npc.facingYaw);
        if (npc.sound !== undefined || hasSeat || hasFacingYaw) {
          tuple.push(npc.sound !== undefined ? internNpcString(npc.sound) : null);
        }
        if (hasSeat || hasFacingYaw) {
          tuple.push(hasSeat ? npc.seatBenchId : null);
        }
        if ((hasSeat && npc.seatSlotIndex !== undefined) || hasFacingYaw) {
          tuple.push(hasSeat && npc.seatSlotIndex !== undefined ? npc.seatSlotIndex : null);
        }
        if (hasFacingYaw) {
          tuple.push(npc.facingYaw);
        }
        return tuple;
      })
    : [];

  const compactFountains = Array.isArray(data.fountains)
    ? data.fountains.map((f) => [f.x, f.north, f.floor, f.radius, internArrivalString(f.color)])
    : [];

  const compactMeetingScreens = Array.isArray(data.meetingScreens)
    ? data.meetingScreens.map((m) => [m.spotId, m.x, m.y, m.north])
    : [];

  const packCablecarEndpoint = (ep) => {
    const pos = ep.pos ?? [0, 0, 0];
    const tuple = [internArrivalString(ep.name), pos[0], pos[1], pos[2]];
    const platform = ep.platform;
    if (
      Array.isArray(platform) &&
      (platform[0] !== pos[0] || platform[1] !== pos[1] || platform[2] !== pos[2])
    ) {
      tuple.push(platform[0], platform[1], platform[2]);
    }
    return tuple;
  };

  const rawTransit = data.transit ?? { trolley: null, cablecars: [] };
  const compactTrolley = rawTransit.trolley
    ? [
        (rawTransit.trolley.stations ?? []).map((st) => [
          st.id,
          st.name,
          st.t,
          st.track[0],
          st.track[1],
          st.track[2],
          st.platform[0],
          st.platform[1],
          st.platform[2],
        ]),
        (rawTransit.trolley.vehicles ?? []).map((v) => [
          v.id,
          v.name,
          v.body,
          v.trim,
          v.stripe,
          v.offset,
        ]),
      ]
    : null;
  const compactCablecars = Array.isArray(rawTransit.cablecars)
    ? rawTransit.cablecars.map((c) => [
        c.id,
        c.name,
        packCablecarEndpoint(c.start),
        packCablecarEndpoint(c.end),
        internArrivalString(c.color),
      ])
    : [];

  const arrivalBinSource = packArrivalBinaryPolylines({
    transit: rawTransit,
  });

  const arrivalData = {
    strings: arrivalStrings,
    spots: compactSpots,
    fountains: compactFountains,
    meetingScreens: compactMeetingScreens,
    transit: [compactTrolley, compactCablecars],
    doorwayCount,
    benchCount: Array.isArray(data.benches) ? data.benches.length : 0,
    eventCount: Array.isArray(data.events) ? data.events.length : 0,
    npcCount: Array.isArray(data.npcs) ? data.npcs.length : 0,
  };
  const npcsBinSource = packNpcBinaryPolylines(data.npcs ?? []);
  const npcsData = {
    strings: npcStrings,
    npcs: compactNpcs,
  };
  const navBinSource = packNavBinaryTables({
    walks: data.walks ?? [],
    quads: data.quads ?? [],
    boxes: data.boxes ?? [],
    obbs: data.obbs ?? [],
    circles: data.circles ?? [],
  });

  const navData = {
    benches: compactBenches,
    benchLabels,
    events: data.events ?? [],
    speakers: data.speakers ?? [],
    regions: data.regions ?? [],
    alebrijes: data.alebrijes ?? [],
    overlays: data.overlays ?? [],
    ...(Array.isArray(data.gothicModules) && data.gothicModules.length > 0
      ? { gothicModules: data.gothicModules }
      : {}),
    ...(Array.isArray(data.wizardingModules) && data.wizardingModules.length > 0
      ? { wizardingModules: data.wizardingModules }
      : {}),
  };

  return {
    arrival: createDistrictAsset('arrival', JSON.stringify(arrivalData)),
    arrivalBin: createDistrictAsset('arrivalBin', arrivalBinSource),
    nav: createDistrictAsset('nav', JSON.stringify(navData)),
    navBin: createDistrictAsset('navBin', navBinSource),
    npcs: createDistrictAsset('npcs', JSON.stringify(npcsData)),
    npcsBin: createDistrictAsset('npcsBin', npcsBinSource),
    ko: createDistrictAsset('ko', JSON.stringify({ events: koEvents, alebrijes: koAlebrijes })),
  };
}

const INLINE_PHRASING_TAGS = new Set([
  'a',
  'abbr',
  'b',
  'bdi',
  'bdo',
  'cite',
  'code',
  'data',
  'del',
  'dfn',
  'em',
  'i',
  'ins',
  'kbd',
  'label',
  'mark',
  'q',
  's',
  'samp',
  'small',
  'span',
  'strong',
  'sub',
  'sup',
  'time',
  'u',
  'var',
]);

function minifyHtml(html) {
  return html
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/(<\/([a-zA-Z0-9-]+)>)\s*\r?\n\s*(?=<([a-zA-Z0-9-]+)\b)/g, (match, close, t1, t2) =>
      INLINE_PHRASING_TAGS.has(t1.toLowerCase()) && INLINE_PHRASING_TAGS.has(t2.toLowerCase())
        ? `${close} `
        : match,
    )
    .replace(/>\s*\r?\n\s*</g, '><')
    .replace(/<[^>]+>/g, (tag) => tag.replace(/\s*\r?\n\s*/g, ' ').replace(/\s+(\/?>)/g, '$1'))
    .replace(/\s*\r?\n\s*/g, ' ')
    .trim();
}

function districtClientPlugin() {
  let command = 'serve';
  let base = '/';
  let emittedAsset = null;
  let glbMeta = null;

  const getGlbMeta = () => glbMeta ?? readCityGlbMetadata(base);

  return {
    name: 'district-client-asset',
    enforce: 'pre',
    configResolved(config) {
      command = config.command;
      base = config.base.endsWith('/') ? config.base : `${config.base}/`;
      glbMeta = readCityGlbMetadata(base);
    },
    buildStart() {
      glbMeta = readCityGlbMetadata(base);
      if (command === 'build') {
        emittedAsset = buildPrunedDistrictAsset();
        for (const { key } of DISTRICT_ASSETS) {
          this.emitFile({
            type: 'asset',
            fileName: emittedAsset[key].fileName,
            source: emittedAsset[key].source,
          });
        }
      }
    },
    resolveId(source, importer) {
      const districtAsset = DISTRICT_ASSET_BY_VIRTUAL_ID.get(source);
      if (districtAsset) {
        return districtAsset.resolvedId;
      }
      if (source === VIRTUAL_CITY_GLB_META_ID) {
        return RESOLVED_VIRTUAL_CITY_GLB_META_ID;
      }
      if (importer && !importer.startsWith('\0')) {
        if (source.includes('navigation.js')) {
          const resolved = path.resolve(path.dirname(importer), source);
          if (resolved === navigationNodePath) {
            return navigationClientPath;
          }
        }
        if (source.includes('city-glb-meta.js')) {
          const resolved = path.resolve(path.dirname(importer), source);
          if (resolved === cityGlbMetaPath) {
            return RESOLVED_VIRTUAL_CITY_GLB_META_ID;
          }
        }
      }
      return null;
    },
    load(id) {
      if (id === RESOLVED_VIRTUAL_CITY_GLB_META_ID) {
        const meta = command === 'build' ? getGlbMeta() : readCityGlbMetadata(base);
        return [
          `export const GLB_URL = ${JSON.stringify(meta.url)};`,
          `export const GLB_BYTES = ${meta.bytes};`,
          `export const GLB_MB_TEXT = ${JSON.stringify(meta.megabytesText)};`,
          `export default ${JSON.stringify(meta)};`,
        ].join('\n');
      }
      const districtAsset = DISTRICT_ASSET_BY_RESOLVED_ID.get(id);
      if (districtAsset) {
        const url =
          command === 'build' && emittedAsset
            ? `${base}${emittedAsset[districtAsset.key].fileName}`
            : districtAsset.devPath;
        return `export default ${JSON.stringify(url)};`;
      }
      return null;
    },
    configureServer(server) {
      for (const { key, devPath, contentType } of DISTRICT_ASSETS) {
        server.middlewares.use(devPath, (_req, res) => {
          const asset = buildPrunedDistrictAsset()[key];
          res.statusCode = 200;
          res.setHeader('Content-Type', contentType);
          res.setHeader('Cache-Control', 'no-store');
          res.end(asset.source);
        });
      }
    },
    transformIndexHtml: {
      order: 'post',
      handler(html, ctx) {
        const meta = command === 'build' ? getGlbMeta() : readCityGlbMetadata(base);
        let transformed = html
          .replace(
            /(<link\b[^>]*\brel=["']preload["'][^>]*\bhref=["'])[^"']*ciudad\.glb[^"']*(["'][^>]*>)/i,
            `$1${meta.url}$2`,
          )
          .replace(
            /(id=["']entry-progress-meta["'][^>]*>)0%\s*·\s*0\.0\s*\/\s*[\d.]+\s*MB(<\/span>)/i,
            `$10% · 0.0 / ${meta.megabytesText}$2`,
          );
        if (command !== 'build' || !ctx?.bundle) {
          return transformed;
        }
        const preloadFileNames = [
          emittedAsset?.arrival?.fileName,
          emittedAsset?.arrivalBin?.fileName,
          ...findGltfDracoAssetFileNames(ctx.bundle),
        ].filter(Boolean);
        const headLinks = preloadFileNames.map(
          (fileName) =>
            `<link rel="preload" href="${base}${fileName}" as="fetch" crossorigin="anonymous">`,
        );
        transformed = transformed.replace('</head>', `${headLinks.join('')}</head>`);
        return minifyHtml(transformed);
      },
    },
  };
}

const DRACO_LOADER_SUFFIX = '/three/examples/jsm/loaders/DRACOLoader.js';
const NON_GLTF_DRACO_URL_PATTERNS = [
  /new URL\(\s*['"]\.\.\/libs\/draco\/draco_decoder\.wasm['"]\s*,\s*import\.meta\.url\s*\)\.toString\(\)/g,
  /new URL\(\s*['"]\.\.\/libs\/draco\/draco_wasm_wrapper\.js['"]\s*,\s*import\.meta\.url\s*\)\.toString\(\)/g,
  /new URL\(\s*['"]\.\.\/libs\/draco\/draco_decoder\.js['"]\s*,\s*import\.meta\.url\s*\)\.toString\(\)/g,
];

function stripUnusedDracoDecodersPlugin() {
  return {
    name: 'strip-unused-draco-decoders',
    enforce: 'pre',
    apply: 'build',
    transform(code, id) {
      const cleanId = id.split('?', 1)[0].replaceAll('\\', '/');
      if (!cleanId.endsWith(DRACO_LOADER_SUFFIX)) {
        return null;
      }

      let transformed = code;
      let replacedCount = 0;
      for (const pattern of NON_GLTF_DRACO_URL_PATTERNS) {
        let patternMatches = 0;
        transformed = transformed.replace(pattern, () => {
          patternMatches += 1;
          return 'null';
        });
        if (patternMatches !== 1) {
          throw new Error(
            `strip-unused-draco-decoders: expected 1 match for ${pattern} in ${cleanId}, found ${patternMatches}`,
          );
        }
        replacedCount += patternMatches;
      }

      if (replacedCount !== NON_GLTF_DRACO_URL_PATTERNS.length) {
        throw new Error(
          `strip-unused-draco-decoders: expected ${NON_GLTF_DRACO_URL_PATTERNS.length} replacements in ${cleanId}, got ${replacedCount}`,
        );
      }

      return { code: transformed, map: null };
    },
  };
}

const TASKS_VISION_WASM_DIR = path.resolve(rootDir, 'node_modules/@mediapipe/tasks-vision/wasm');
const TASKS_VISION_MODEL_DIR = path.resolve(rootDir, 'src/assets/tasks-vision');
const TASKS_VISION_ASSETS = [
  { fileName: 'vision_wasm_internal.js', dir: TASKS_VISION_WASM_DIR },
  { fileName: 'vision_wasm_internal.wasm', dir: TASKS_VISION_WASM_DIR },
  { fileName: 'selfie_segmenter_landscape.tflite', dir: TASKS_VISION_MODEL_DIR },
];
const TASKS_VISION_CONTENT_TYPES = {
  '.js': 'application/javascript; charset=utf-8',
  '.wasm': 'application/wasm',
  '.tflite': 'application/octet-stream',
};

function computeTasksVisionAssetHash() {
  const hash = createHash('sha256');
  const sorted = [...TASKS_VISION_ASSETS].sort((a, b) => a.fileName.localeCompare(b.fileName));
  for (const { fileName, dir } of sorted) {
    hash.update(fileName);
    hash.update('\0');
    hash.update(readFileSync(path.join(dir, fileName)));
    hash.update('\0');
  }
  return hash.digest('hex').slice(0, 8);
}

const TASKS_VISION_TELEMETRY_RE =
  /this\.[A-Za-z0-9_$]+\.send\(\{url:"https:\/\/odml\.pa\.googleapis\.com\/v1\/log"[\s\S]*?"net-send-failed",[A-Za-z0-9_$]+\)\}\)/g;

function tasksVisionAssetsPlugin() {
  let command = 'serve';
  let assetHash = null;
  return {
    name: 'tasks-vision-assets',
    config(_userConfig, env) {
      if (env.command !== 'build') return;
      assetHash = computeTasksVisionAssetHash();
      return {
        define: {
          __TASKS_VISION_ASSET_BASE__: JSON.stringify(`/assets/tasks-vision-${assetHash}/`),
        },
      };
    },
    configResolved(config) {
      command = config.command;
    },
    transform(code, id) {
      const cleanId = id.split('?')[0].replace(/\\/g, '/');
      if (!cleanId.endsWith('/@mediapipe/tasks-vision/vision_bundle.mjs')) return null;
      let matchCount = 0;
      const transformed = code.replace(TASKS_VISION_TELEMETRY_RE, () => {
        matchCount += 1;
        return 't?.()';
      });
      if (matchCount !== 1) {
        throw new Error(
          `tasks-vision-assets: expected 1 telemetry send match in ${cleanId}, found ${matchCount}`,
        );
      }
      return { code: transformed, map: null };
    },
    buildStart() {
      if (command !== 'build') return;
      assetHash ??= computeTasksVisionAssetHash();
      for (const { fileName, dir } of TASKS_VISION_ASSETS) {
        this.emitFile({
          type: 'asset',
          fileName: `assets/tasks-vision-${assetHash}/${fileName}`,
          source: readFileSync(path.join(dir, fileName)),
        });
      }
    },
    configureServer(server) {
      for (const { fileName, dir } of TASKS_VISION_ASSETS) {
        const ext = path.extname(fileName).toLowerCase();
        const contentType = TASKS_VISION_CONTENT_TYPES[ext] || 'application/octet-stream';
        server.middlewares.use(`/assets/tasks-vision/${fileName}`, (_req, res) => {
          res.statusCode = 200;
          res.setHeader('Content-Type', contentType);
          res.setHeader('Cache-Control', 'no-store');
          res.end(readFileSync(path.join(dir, fileName)));
        });
      }
    },
  };
}

export default defineConfig({
  plugins: [districtClientPlugin(), stripUnusedDracoDecodersPlugin(), tasksVisionAssetsPlugin()],
  build: {
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            {
              name: 'three',
              // Intentionally matches core `three` plus `three/examples/jsm` (e.g. DRACOLoader),
              // while trailing path separators exclude sibling packages such as `three-stdlib`.
              test: /node_modules[\\/]three[\\/]/,
            },
            {
              name: 'navigation-shared',
              // Keep shared navigation helpers and movement constants together so lazy
              // navigation-core and hud-session chunks do not pull entry index-* into a cycle
              // that splits navigation-client out of the entry bundle.
              test: /shared[\\/](?:navigation-shared|movement-constants)\.js$/,
            },
            {
              name: 'hud-deferred-ui',
              // Keep popover status/retry placeholders, chat channel store, and offline outbox
              // fallback helpers in a lightweight sibling chunk loaded alongside hud-session.
              test: /(?:src[\\/](?:hud-deferred-ui|chat-channels|chat-format)|shared[\\/]chat-dm)\.js$/,
              includeDependenciesRecursively: false,
            },
          ],
        },
      },
    },
  },
});
