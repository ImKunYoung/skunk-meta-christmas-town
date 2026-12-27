import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const rootDir = fileURLToPath(new URL('.', import.meta.url));
const districtJsonPath = path.resolve(rootDir, 'shared/district.json');
const navigationNodePath = path.resolve(rootDir, 'shared/navigation.js');
const navigationClientPath = path.resolve(rootDir, 'shared/navigation-client.js');

const VIRTUAL_DISTRICT_ARRIVAL_URL_ID = 'virtual:district-arrival-url';
const RESOLVED_VIRTUAL_DISTRICT_ARRIVAL_URL_ID = '\0virtual:district-arrival-url';
const DEV_DISTRICT_ARRIVAL_PATH = '/assets/district-arrival.json';
const VIRTUAL_DISTRICT_NAV_URL_ID = 'virtual:district-nav-url';
const RESOLVED_VIRTUAL_DISTRICT_NAV_URL_ID = '\0virtual:district-nav-url';
const DEV_DISTRICT_NAV_PATH = '/assets/district-nav.json';
const VIRTUAL_DISTRICT_KO_URL_ID = 'virtual:district-ko-url';
const RESOLVED_VIRTUAL_DISTRICT_KO_URL_ID = '\0virtual:district-ko-url';
const DEV_DISTRICT_KO_PATH = '/assets/district-ko.json';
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
      if (!rest.sound && !NPC_PROP_SOUNDS.has(rest.prop)) {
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
  if (data.transit) {
    data.transit = roundNumbersDeep(data.transit, 2);
  }

  const arrivalData = {
    spots: data.spots ?? [],
    npcs: data.npcs ?? [],
    fountains: data.fountains ?? [],
    transit: data.transit ?? { trolley: null, cablecars: [] },
    doorwayCount,
    benchCount: Array.isArray(data.benches) ? data.benches.length : 0,
    eventCount: Array.isArray(data.events) ? data.events.length : 0,
  };
  const arrivalSource = JSON.stringify(arrivalData);
  const arrivalHash = createHash('sha256').update(arrivalSource).digest('hex').slice(0, 8);
  const arrivalFileName = `assets/district-arrival-${arrivalHash}.json`;

  const navData = {
    walks: data.walks ?? [],
    quads: data.quads ?? [],
    boxes: data.boxes ?? [],
    obbs: data.obbs ?? [],
    circles: data.circles ?? [],
    benches: data.benches ?? [],
    events: data.events ?? [],
    speakers: data.speakers ?? [],
    regions: data.regions ?? [],
    alebrijes: data.alebrijes ?? [],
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

  return {
    name: 'district-client-asset',
    enforce: 'pre',
    configResolved(config) {
      command = config.command;
      base = config.base.endsWith('/') ? config.base : `${config.base}/`;
    },
    buildStart() {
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
      if (source === VIRTUAL_DISTRICT_KO_URL_ID) {
        return RESOLVED_VIRTUAL_DISTRICT_KO_URL_ID;
      }
      if (importer && !importer.startsWith('\0') && source.includes('navigation.js')) {
        const resolved = path.resolve(path.dirname(importer), source);
        if (resolved === navigationNodePath) {
          return navigationClientPath;
        }
      }
      return null;
    },
    load(id) {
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
        if (command !== 'build' || !ctx?.bundle) {
          return html;
        }
        const preloadFileNames = [
          emittedAsset?.arrival?.fileName,
          ...findGltfDracoAssetFileNames(ctx.bundle),
        ].filter(Boolean);
        const headLinks = preloadFileNames.map(
          (fileName) =>
            `<link rel="preload" href="${base}${fileName}" as="fetch" crossorigin="anonymous">`,
        );
        const withPreloads = html.replace('</head>', `${headLinks.join('')}</head>`);
        return minifyHtml(withPreloads);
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
