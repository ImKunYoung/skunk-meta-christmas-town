import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const rootDir = fileURLToPath(new URL('..', import.meta.url));
const lefthookConfigPath = path.join(rootDir, 'lefthook.yml');
const biomeConfigPath = path.join(rootDir, 'biome.json');

function extractBiomeCommandBlock(lefthookYaml) {
  const startMarker = '\n    biome:\n';
  const start = lefthookYaml.indexOf(startMarker);
  assert.notEqual(start, -1, 'Expected biome command in lefthook.yml');
  const afterStart = start + startMarker.length;
  const nextCommandMatch = lefthookYaml.slice(afterStart).match(/\n {4}[a-z0-9-]+:\n/);
  const end = nextCommandMatch ? afterStart + nextCommandMatch.index : lefthookYaml.length;
  return lefthookYaml.slice(afterStart, end);
}

function unquoteYamlScalar(rawValue) {
  const trimmed = rawValue.trim();
  if (
    (trimmed.startsWith("'") && trimmed.endsWith("'")) ||
    (trimmed.startsWith('"') && trimmed.endsWith('"'))
  ) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

function parseExcludeList(biomeBlock) {
  const inlineMatch = biomeBlock.match(/^ {6}exclude:\s*\[([^\n\]]*)\]\s*$/m);
  if (inlineMatch) {
    return inlineMatch[1]
      .split(',')
      .map((item) => unquoteYamlScalar(item))
      .filter(Boolean);
  }

  const blockMatch = biomeBlock.match(/^ {6}exclude:\s*\n((?: {8}-\s+[^\n]+\n?)+)/m);
  if (blockMatch) {
    return blockMatch[1]
      .trim()
      .split('\n')
      .map((line) => unquoteYamlScalar(line.replace(/^ {8}-\s+/, '')))
      .filter(Boolean);
  }

  assert.fail('Expected biome.exclude in lefthook.yml to be a YAML list of Lefthook v2 globs');
}

test('lefthook.yml defines biome exclude as a Lefthook v2 glob list without v1 regex syntax', async () => {
  const lefthookYaml = await readFile(lefthookConfigPath, 'utf8');
  const biomeBlock = extractBiomeCommandBlock(lefthookYaml);

  assert.doesNotMatch(
    biomeBlock,
    /\^\(|\\\./,
    'Expected biome command in lefthook.yml to avoid Lefthook v1 regex syntax',
  );

  const excludes = parseExcludeList(biomeBlock);
  assert.deepEqual(excludes, [
    'dist/**',
    'node_modules/**',
    'package-lock.json',
    'shared/district.json',
  ]);
});

test('lefthook.yml biome exclude covers every negated path in biome.json', async () => {
  const [lefthookYaml, biomeRaw] = await Promise.all([
    readFile(lefthookConfigPath, 'utf8'),
    readFile(biomeConfigPath, 'utf8'),
  ]);

  const biomeBlock = extractBiomeCommandBlock(lefthookYaml);
  const excludes = new Set(parseExcludeList(biomeBlock));
  const biomeConfig = JSON.parse(biomeRaw);
  const negatedPaths = (biomeConfig.files?.includes ?? [])
    .filter((entry) => typeof entry === 'string' && entry.startsWith('!'))
    .map((entry) => entry.slice(1));

  assert.ok(negatedPaths.length > 0, 'Expected negated paths in biome.json files.includes');

  for (const negatedPath of negatedPaths) {
    const cleanPath = negatedPath.replace(/\/+$/, '');
    const isCovered = excludes.has(cleanPath) || excludes.has(`${cleanPath}/**`);
    assert.ok(
      isCovered,
      `Expected biome.json exclusion "!${negatedPath}" to be covered in lefthook.yml exclude (${[...excludes].join(', ')})`,
    );
  }
});
