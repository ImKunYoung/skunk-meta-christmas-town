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

const VIRTUAL_DISTRICT_ARRIVAL_URL_ID = 'virtual:district-arrival-url';
const RESOLVED_VIRTUAL_DISTRICT_ARRIVAL_URL_ID = '\0virtual:district-arrival-url';
const DEV_DISTRICT_ARRIVAL_PATH = '/assets/district-arrival.json';
const VIRTUAL_DISTRICT_NAV_URL_ID = 'virtual:district-nav-url';
const RESOLVED_VIRTUAL_DISTRICT_NAV_URL_ID = '\0virtual:district-nav-url';
const DEV_DISTRICT_NAV_PATH = '/assets/district-nav.json';
const VIRTUAL_DISTRICT_NAV_BIN_URL_ID = 'virtual:district-nav-bin-url';
const RESOLVED_VIRTUAL_DISTRICT_NAV_BIN_URL_ID = '\0virtual:district-nav-bin-url';
const DEV_DISTRICT_NAV_BIN_PATH = '/assets/district-nav.bin';
const VIRTUAL_DISTRICT_KO_URL_ID = 'virtual:district-ko-url';
const RESOLVED_VIRTUAL_DISTRICT_KO_URL_ID = '\0virtual:district-ko-url';
const DEV_DISTRICT_KO_PATH = '/assets/district-ko.json';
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

function buildPrunedDistrictAsset() {
  const data = JSON.parse(readFileSync(districtJsonPath, 'utf8'));
  const doorwayCount = Array.isArray(data.entrances) ? data.entrances.length : 0;
  delete data.entrances;
  delete data.interiors;
  delete data.spawns;
  data.doorwayCount = doorwayCount;

  const regions = [];
  const regionIndex = new Map();
  const internRegion = (name) => {
    if (typeof name !== 'string') return name;
    let idx = regionIndex.get(name);
    if (idx === undefined) {
      idx = regions.length;
      regions.push(name);
      regionIndex.set(name, idx);
    }
    return idx;
  };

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

  const koNpcs = {};
  if (Array.isArray(data.npcs)) {
    data.npcs = data.npcs.map((npc) => {
      const { role, lines, ...rest } = npc;
      if (rest.sound && rest.sound === rest.prop && NPC_PROP_SOUNDS.has(rest.prop)) {
        delete rest.sound;
      } else if (!rest.sound && !NPC_PROP_SOUNDS.has(rest.prop)) {
        const inferred = inferNpcRoleSound(role);
        if (inferred) rest.sound = inferred;
      }
      if (npc.id !== undefined) {
        koNpcs[npc.id] = { role, lines };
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
  if (data.transit) {
    data.transit = roundNumbersDeep(data.transit, 2);
  }

  const benchLabels = [];
  const benchLabelIndex = new Map();
  const internBenchLabel = (label) => {
    if (typeof label !== 'string') return label;
    let idx = benchLabelIndex.get(label);
    if (idx === undefined) {
      idx = benchLabels.length;
      benchLabels.push(label);
      benchLabelIndex.set(label, idx);
    }
    return idx;
  };
  const compactBenches = Array.isArray(data.benches)
    ? data.benches.map((b) => {
        const tuple = [b.id, b.name, b.x, b.north, b.floor, b.yaw, internBenchLabel(b.label)];
        if (b.runtime) tuple.push(1);
        return tuple;
      })
    : [];

  const arrivalStrings = [];
  const arrivalStringIndex = new Map();
  const internArrivalString = (value) => {
    if (typeof value !== 'string') return value;
    let idx = arrivalStringIndex.get(value);
    if (idx === undefined) {
      idx = arrivalStrings.length;
      arrivalStrings.push(value);
      arrivalStringIndex.set(value, idx);
    }
    return idx;
  };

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

  const compactNpcs = Array.isArray(data.npcs)
    ? data.npcs.map((npc) => {
        const tuple = [
          npc.id,
          npc.name,
          internArrivalString(npc.color),
          internArrivalString(npc.hat),
          internArrivalString(npc.prop),
          Array.isArray(npc.path) ? npc.path : [],
          npc.floor,
          npc.speed,
        ];
        if (npc.sound !== undefined) tuple.push(internArrivalString(npc.sound));
        return tuple;
      })
    : [];

  const arrivalData = {
    strings: arrivalStrings,
    spots: compactSpots,
    npcs: compactNpcs,
    fountains: data.fountains ?? [],
    meetingScreens: data.meetingScreens ?? [],
    transit: data.transit ?? { trolley: null, cablecars: [] },
    doorwayCount,
    benchCount: Array.isArray(data.benches) ? data.benches.length : 0,
    eventCount: Array.isArray(data.events) ? data.events.length : 0,
  };
  const arrivalSource = JSON.stringify(arrivalData);
  const arrivalHash = createHash('sha256').update(arrivalSource).digest('hex').slice(0, 8);
  const arrivalFileName = `assets/district-arrival-${arrivalHash}.json`;

  const navBinSource = packNavBinaryTables({
    walks: data.walks ?? [],
    quads: data.quads ?? [],
    boxes: data.boxes ?? [],
    obbs: data.obbs ?? [],
    circles: data.circles ?? [],
  });
  const navBinHash = createHash('sha256').update(navBinSource).digest('hex').slice(0, 8);
  const navBinFileName = `assets/district-nav-${navBinHash}.bin`;

  const navData = {
    benches: compactBenches,
    benchLabels,
    events: data.events ?? [],
    speakers: data.speakers ?? [],
    regions: data.regions ?? [],
    alebrijes: data.alebrijes ?? [],
    overlays: data.overlays ?? [],
  };
  const navSource = JSON.stringify(navData);
  const navHash = createHash('sha256').update(navSource).digest('hex').slice(0, 8);
  const navFileName = `assets/district-nav-${navHash}.json`;

  const koSource = JSON.stringify({ npcs: koNpcs, events: koEvents, alebrijes: koAlebrijes });
  const koHash = createHash('sha256').update(koSource).digest('hex').slice(0, 8);
  const koFileName = `assets/district-ko-${koHash}.json`;

  return {
    arrival: { source: arrivalSource, hash: arrivalHash, fileName: arrivalFileName },
    nav: { source: navSource, hash: navHash, fileName: navFileName },
    navBin: { source: navBinSource, hash: navBinHash, fileName: navBinFileName },
    ko: { source: koSource, hash: koHash, fileName: koFileName },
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
        this.emitFile({
          type: 'asset',
          fileName: emittedAsset.arrival.fileName,
          source: emittedAsset.arrival.source,
        });
        this.emitFile({
          type: 'asset',
          fileName: emittedAsset.nav.fileName,
          source: emittedAsset.nav.source,
        });
        this.emitFile({
          type: 'asset',
          fileName: emittedAsset.navBin.fileName,
          source: emittedAsset.navBin.source,
        });
        this.emitFile({
          type: 'asset',
          fileName: emittedAsset.ko.fileName,
          source: emittedAsset.ko.source,
        });
      }
    },
    resolveId(source, importer) {
      if (source === VIRTUAL_DISTRICT_ARRIVAL_URL_ID) {
        return RESOLVED_VIRTUAL_DISTRICT_ARRIVAL_URL_ID;
      }
      if (source === VIRTUAL_DISTRICT_NAV_URL_ID) {
        return RESOLVED_VIRTUAL_DISTRICT_NAV_URL_ID;
      }
      if (source === VIRTUAL_DISTRICT_NAV_BIN_URL_ID) {
        return RESOLVED_VIRTUAL_DISTRICT_NAV_BIN_URL_ID;
      }
      if (source === VIRTUAL_DISTRICT_KO_URL_ID) {
        return RESOLVED_VIRTUAL_DISTRICT_KO_URL_ID;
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
      if (id === RESOLVED_VIRTUAL_DISTRICT_ARRIVAL_URL_ID) {
        const url =
          command === 'build' && emittedAsset
            ? `${base}${emittedAsset.arrival.fileName}`
            : DEV_DISTRICT_ARRIVAL_PATH;
        return `export default ${JSON.stringify(url)};`;
      }
      if (id === RESOLVED_VIRTUAL_DISTRICT_NAV_URL_ID) {
        const url =
          command === 'build' && emittedAsset
            ? `${base}${emittedAsset.nav.fileName}`
            : DEV_DISTRICT_NAV_PATH;
        return `export default ${JSON.stringify(url)};`;
      }
      if (id === RESOLVED_VIRTUAL_DISTRICT_NAV_BIN_URL_ID) {
        const url =
          command === 'build' && emittedAsset
            ? `${base}${emittedAsset.navBin.fileName}`
            : DEV_DISTRICT_NAV_BIN_PATH;
        return `export default ${JSON.stringify(url)};`;
      }
      if (id === RESOLVED_VIRTUAL_DISTRICT_KO_URL_ID) {
        const url =
          command === 'build' && emittedAsset
            ? `${base}${emittedAsset.ko.fileName}`
            : DEV_DISTRICT_KO_PATH;
        return `export default ${JSON.stringify(url)};`;
      }
      return null;
    },
    configureServer(server) {
      server.middlewares.use(DEV_DISTRICT_ARRIVAL_PATH, (_req, res) => {
        const { arrival } = buildPrunedDistrictAsset();
        res.statusCode = 200;
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
        res.end(arrival.source);
      });
      server.middlewares.use(DEV_DISTRICT_NAV_PATH, (_req, res) => {
        const { nav } = buildPrunedDistrictAsset();
        res.statusCode = 200;
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
        res.end(nav.source);
      });
      server.middlewares.use(DEV_DISTRICT_NAV_BIN_PATH, (_req, res) => {
        const { navBin } = buildPrunedDistrictAsset();
        res.statusCode = 200;
        res.setHeader('Content-Type', 'application/octet-stream');
        res.setHeader('Cache-Control', 'no-store');
        res.end(navBin.source);
      });
      server.middlewares.use(DEV_DISTRICT_KO_PATH, (_req, res) => {
        const { ko } = buildPrunedDistrictAsset();
        res.statusCode = 200;
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
        res.end(ko.source);
      });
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

export default defineConfig({
  plugins: [districtClientPlugin(), stripUnusedDracoDecodersPlugin()],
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
          ],
        },
      },
    },
  },
});
