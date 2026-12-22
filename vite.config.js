import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const rootDir = fileURLToPath(new URL('.', import.meta.url));
const districtJsonPath = path.resolve(rootDir, 'shared/district.json');
const navigationNodePath = path.resolve(rootDir, 'shared/navigation.js');
const navigationClientPath = path.resolve(rootDir, 'shared/navigation-client.js');

const VIRTUAL_DISTRICT_URL_ID = 'virtual:district-client-url';
const RESOLVED_VIRTUAL_DISTRICT_URL_ID = '\0virtual:district-client-url';
const DEV_DISTRICT_PATH = '/assets/district-client.json';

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
  };
}

export default defineConfig({
  plugins: [districtClientPlugin()],
});
