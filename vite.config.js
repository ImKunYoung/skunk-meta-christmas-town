import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const rootDir = fileURLToPath(new URL('.', import.meta.url));
const districtJsonPath = path.resolve(rootDir, 'shared/district.json');
const navigationNodePath = path.resolve(rootDir, 'shared/navigation.js');
const navigationClientPath = path.resolve(rootDir, 'shared/navigation-client.js');
const localeDataModulePath = path.resolve(rootDir, 'src/locale-data.js').replace(/\\/g, '/');

const VIRTUAL_DISTRICT_URL_ID = 'virtual:district-client-url';
const RESOLVED_VIRTUAL_DISTRICT_URL_ID = '\0virtual:district-client-url';
const DEV_DISTRICT_PATH = '/assets/district-client.json';
const GLTF_DRACO_SUFFIXES = [
  'libs/draco/gltf/draco_decoder.wasm',
  'libs/draco/gltf/draco_wasm_wrapper.js',
];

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

function findLocaleDataChunkFileName(bundle) {
  for (const item of Object.values(bundle)) {
    if (item.type !== 'chunk') continue;
    const facadeId = item.facadeModuleId?.replace(/\\/g, '/');
    if (facadeId === localeDataModulePath || item.name === 'locale-data') {
      return item.fileName;
    }
  }
  return null;
}

function buildPrunedDistrictAsset() {
  const data = JSON.parse(readFileSync(districtJsonPath, 'utf8'));
  const doorwayCount = Array.isArray(data.entrances) ? data.entrances.length : 0;
  delete data.entrances;
  delete data.interiors;
  delete data.spawns;
  data.doorwayCount = doorwayCount;
  const source = JSON.stringify(data);
  const hash = createHash('sha256').update(source).digest('hex').slice(0, 8);
  const fileName = `assets/district-client-${hash}.json`;
  return { source, hash, fileName };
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
          fileName: emittedAsset.fileName,
          source: emittedAsset.source,
        });
      }
    },
    resolveId(source, importer) {
      if (source === VIRTUAL_DISTRICT_URL_ID) {
        return RESOLVED_VIRTUAL_DISTRICT_URL_ID;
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
      if (id === RESOLVED_VIRTUAL_DISTRICT_URL_ID) {
        const url =
          command === 'build' && emittedAsset
            ? `${base}${emittedAsset.fileName}`
            : DEV_DISTRICT_PATH;
        return `export default ${JSON.stringify(url)};`;
      }
      return null;
    },
    configureServer(server) {
      server.middlewares.use(DEV_DISTRICT_PATH, (_req, res) => {
        const { source } = buildPrunedDistrictAsset();
        res.statusCode = 200;
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
        res.end(source);
      });
    },
    transformIndexHtml: {
      order: 'post',
      handler(html, ctx) {
        if (command !== 'build' || !ctx?.bundle) {
          return html;
        }
        const preloadFileNames = [
          emittedAsset?.fileName,
          ...findGltfDracoAssetFileNames(ctx.bundle),
        ].filter(Boolean);
        const tags = preloadFileNames.map((fileName) => ({
          tag: 'link',
          attrs: {
            rel: 'preload',
            href: `${base}${fileName}`,
            as: 'fetch',
            crossorigin: 'anonymous',
          },
          injectTo: 'head',
        }));
        const localeDataFileName = findLocaleDataChunkFileName(ctx.bundle);
        if (localeDataFileName) {
          tags.push({
            tag: 'link',
            attrs: {
              rel: 'modulepreload',
              crossorigin: true,
              href: `${base}${localeDataFileName}`,
            },
            injectTo: 'head',
          });
        }
        return tags;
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
