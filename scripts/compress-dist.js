import { readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { brotliCompress, gzip, constants as zlibConstants } from 'node:zlib';

const brotliCompressAsync = promisify(brotliCompress);
const gzipAsync = promisify(gzip);

const COMPRESSIBLE_EXTENSIONS = new Set([
  '.html',
  '.js',
  '.mjs',
  '.css',
  '.svg',
  '.json',
  '.wasm',
  '.glb',
  '.bin',
  '.hdr',
  '.tflite',
  '.binarypb',
]);
const TEXT_EXTENSIONS = new Set(['.html', '.js', '.mjs', '.css', '.svg', '.json']);

async function collectFiles(dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const fullPath = join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await collectFiles(fullPath)));
    } else if (entry.isFile() && COMPRESSIBLE_EXTENSIONS.has(extname(entry.name).toLowerCase())) {
      files.push(fullPath);
    }
  }
  return files;
}

async function writeSidecarIfSmaller(sidecarPath, rawLength, compressed) {
  if (compressed.length < rawLength) {
    await writeFile(sidecarPath, compressed);
    return compressed.length;
  }
  await rm(sidecarPath, { force: true });
  return null;
}

export async function compressDist(distDir = fileURLToPath(new URL('../dist', import.meta.url))) {
  const files = await collectFiles(distDir);
  const results = await Promise.all(
    files.map(async (filePath) => {
      const raw = await readFile(filePath);
      const ext = extname(filePath).toLowerCase();
      const brotliMode = TEXT_EXTENSIONS.has(ext)
        ? zlibConstants.BROTLI_MODE_TEXT
        : zlibConstants.BROTLI_MODE_GENERIC;

      const [brBuffer, gzBuffer] = await Promise.all([
        brotliCompressAsync(raw, {
          params: {
            [zlibConstants.BROTLI_PARAM_QUALITY]: zlibConstants.BROTLI_MAX_QUALITY,
            [zlibConstants.BROTLI_PARAM_MODE]: brotliMode,
            [zlibConstants.BROTLI_PARAM_SIZE_HINT]: raw.length,
          },
        }),
        gzipAsync(raw, { level: 9 }),
      ]);

      const [brSize, gzSize] = await Promise.all([
        writeSidecarIfSmaller(`${filePath}.br`, raw.length, brBuffer),
        writeSidecarIfSmaller(`${filePath}.gz`, raw.length, gzBuffer),
      ]);

      return { filePath, rawSize: raw.length, brSize, gzSize };
    }),
  );
  return results;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const results = await compressDist();
  const brCount = results.filter((r) => r.brSize !== null).length;
  const gzCount = results.filter((r) => r.gzSize !== null).length;
  console.log(`Pre-compressed ${results.length} assets (${brCount} .br, ${gzCount} .gz)`);
}
