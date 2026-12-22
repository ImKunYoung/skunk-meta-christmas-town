import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmod, mkdir, mkdtemp, readdir, readFile, readlink, rm, symlink, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const rootDir = fileURLToPath(new URL('..', import.meta.url));
const deployScript = path.join(rootDir, 'ops', 'deploy-oci.sh');

function makeSha(ch) {
  return ch.repeat(40);
}

async function writeStub(binDir, name, script) {
  const filePath = path.join(binDir, name);
  await writeFile(filePath, `#!/usr/bin/env bash\n${script}\n`, 'utf8');
  await chmod(filePath, 0o755);
}

async function createReleaseArchive(homeDir, sha) {
  const stageDir = await mkdtemp(path.join(tmpdir(), 'coco-stage-'));
  try {
    await writeFile(path.join(stageDir, 'package.json'), '{"name":"coco-stub"}\n', 'utf8');
    const archivePath = path.join(homeDir, `.coco-${sha}.tgz`);
    await execFileAsync('tar', ['-czf', archivePath, '-C', stageDir, 'package.json']);
    const sha256 = createHash('sha256').update(await readFile(archivePath)).digest('hex');
    return { archivePath, sha256 };
  } finally {
    await rm(stageDir, { recursive: true, force: true });
  }
}

async function seedRelease(releasesDir, name, epochSeconds) {
  const dirPath = path.join(releasesDir, name);
  await mkdir(dirPath, { recursive: true });
  await writeFile(path.join(dirPath, 'marker.txt'), `${name}\n`, 'utf8');
  await utimes(dirPath, epochSeconds, epochSeconds);
  return dirPath;
}

async function createHarness({ curlScript = 'exit 0', extraStubs = {} } = {}) {
  const sandbox = await mkdtemp(path.join(tmpdir(), 'coco-deploy-test-'));
  const homeDir = path.join(sandbox, 'home');
  const binDir = path.join(sandbox, 'bin');
  const releasesDir = path.join(homeDir, 'coco', 'releases');

  await mkdir(homeDir, { recursive: true });
  await mkdir(binDir, { recursive: true });

  await writeStub(binDir, 'npm', 'exit 0');
  await writeStub(binDir, 'systemctl', 'exit 0');
  await writeStub(binDir, 'curl', curlScript);

  for (const [name, script] of Object.entries(extraStubs)) {
    await writeStub(binDir, name, script);
  }

  return {
    sandbox,
    homeDir,
    binDir,
    releasesDir,
    currentLink: path.join(homeDir, 'coco', 'current'),
    async run(sha, expectedSha256, envOverrides = {}) {
      const env = {
        ...process.env,
        HOME: homeDir,
        PATH: `${binDir}:${process.env.PATH}`,
        ...envOverrides,
      };
      const args = expectedSha256 === undefined ? [deployScript, sha] : [deployScript, sha, expectedSha256];
      try {
        const { stdout, stderr } = await execFileAsync('bash', args, { env });
        return { code: 0, stdout, stderr };
      } catch (err) {
        return {
          code: err.code ?? 1,
          stdout: err.stdout ?? '',
          stderr: err.stderr ?? '',
        };
      }
    },
    async cleanup() {
      await rm(sandbox, { recursive: true, force: true });
    },
  };
}

test('prunes old releases after health check, retaining current plus KEEP_RELEASES previous releases', async () => {
  const harness = await createHarness();
  try {
    await mkdir(harness.releasesDir, { recursive: true });
    const baseTime = 1_700_000_000;
    const oldReleases = [
      `${makeSha('1')}.aaaa01`,
      `${makeSha('2')}.aaaa02`,
      `${makeSha('3')}.aaaa03`,
      `${makeSha('4')}.aaaa04`,
      `${makeSha('5')}.aaaa05`,
    ];
    for (let i = 0; i < oldReleases.length; i++) {
      await seedRelease(harness.releasesDir, oldReleases[i], baseTime + i * 100);
    }
    await symlink(path.join(harness.releasesDir, oldReleases[4]), harness.currentLink);

    const newSha = makeSha('a');
    const { sha256: newDigest } = await createReleaseArchive(harness.homeDir, newSha);

    // Default KEEP_RELEASES=3: keeps new active release + 3 newest previous releases (3, 4, 5)
    const res1 = await harness.run(newSha, newDigest);
    assert.equal(res1.code, 0, res1.stderr);
    assert.match(res1.stdout, new RegExp(`Deployed ${newSha}`));

    const active1 = path.basename(await readlink(harness.currentLink));
    assert.match(active1, new RegExp(`^${newSha}\\..{6}$`));

    const entries1 = (await readdir(harness.releasesDir)).sort();
    assert.deepEqual(
      entries1,
      [oldReleases[2], oldReleases[3], oldReleases[4], active1].sort(),
    );

    // Custom KEEP_RELEASES=2: keeps new active release + 2 newest previous releases (active1, 5)
    const nextSha = makeSha('b');
    const { sha256: nextDigest } = await createReleaseArchive(harness.homeDir, nextSha);
    const res2 = await harness.run(nextSha, nextDigest, { KEEP_RELEASES: '2' });
    assert.equal(res2.code, 0, res2.stderr);
    assert.match(res2.stdout, new RegExp(`Deployed ${nextSha}`));

    const active2 = path.basename(await readlink(harness.currentLink));
    const entries2 = (await readdir(harness.releasesDir)).sort();
    assert.deepEqual(
      entries2,
      [oldReleases[4], active1, active2].sort(),
    );
  } finally {
    await harness.cleanup();
  }
});

test('preserves active current release even when its modification time is older than other releases', async () => {
  // Backdate the newly activated release during the health check to simulate clock skew
  const harness = await createHarness({
    curlScript: 'touch -d "2000-01-01T00:00:00Z" "$(readlink -f "$HOME/coco/current")"\nexit 0',
  });
  try {
    await mkdir(harness.releasesDir, { recursive: true });
    const baseTime = 1_750_000_000;
    const oldReleases = [
      `${makeSha('1')}.bbbb01`,
      `${makeSha('2')}.bbbb02`,
      `${makeSha('3')}.bbbb03`,
    ];
    for (let i = 0; i < oldReleases.length; i++) {
      await seedRelease(harness.releasesDir, oldReleases[i], baseTime + i * 100);
    }

    const newSha = makeSha('c');
    const { sha256: newDigest } = await createReleaseArchive(harness.homeDir, newSha);

    const res = await harness.run(newSha, newDigest, { KEEP_RELEASES: '1' });
    assert.equal(res.code, 0, res.stderr);

    const active = path.basename(await readlink(harness.currentLink));
    assert.match(active, new RegExp(`^${newSha}\\..{6}$`));

    // Active release must survive despite having year-2000 mtime, alongside only the newest previous release
    const entries = (await readdir(harness.releasesDir)).sort();
    assert.deepEqual(entries, [oldReleases[2], active].sort());
  } finally {
    await harness.cleanup();
  }
});

test('skips pruning and rolls back when the health check fails', async () => {
  const harness = await createHarness({ curlScript: 'exit 22' });
  try {
    await mkdir(harness.releasesDir, { recursive: true });
    const baseTime = 1_700_000_000;
    const oldReleases = [
      `${makeSha('1')}.cccc01`,
      `${makeSha('2')}.cccc02`,
      `${makeSha('3')}.cccc03`,
      `${makeSha('4')}.cccc04`,
    ];
    for (let i = 0; i < oldReleases.length; i++) {
      await seedRelease(harness.releasesDir, oldReleases[i], baseTime + i * 100);
    }
    const previousTarget = path.join(harness.releasesDir, oldReleases[3]);
    await symlink(previousTarget, harness.currentLink);

    const newSha = makeSha('d');
    const { sha256: newDigest } = await createReleaseArchive(harness.homeDir, newSha);

    const res = await harness.run(newSha, newDigest, { KEEP_RELEASES: '1' });
    assert.notEqual(res.code, 0);

    // Current symlink must be rolled back and all pre-existing releases preserved
    assert.equal(await readlink(harness.currentLink), previousTarget);
    const entries = (await readdir(harness.releasesDir)).sort();
    assert.deepEqual(entries, [...oldReleases].sort());
  } finally {
    await harness.cleanup();
  }
});

test('fails fast with exit status 2 on invalid KEEP_RELEASES without modifying host', async () => {
  const harness = await createHarness();
  try {
    const sha = makeSha('e');
    const { sha256: digest } = await createReleaseArchive(harness.homeDir, sha);

    for (const invalid of ['0', '-1', 'abc', '1.5', '03', ' 2']) {
      const res = await harness.run(sha, digest, { KEEP_RELEASES: invalid });
      assert.equal(res.code, 2, `expected exit 2 for KEEP_RELEASES=${JSON.stringify(invalid)}`);
    }

    // Host state under $HOME/coco must not have been created
    const homeEntries = await readdir(harness.homeDir);
    assert.equal(homeEntries.includes('coco'), false);
    assert.equal(homeEntries.includes(`.coco-${sha}.tgz`), true);
  } finally {
    await harness.cleanup();
  }
});

test('leaves unrelated files and directories in releases/ untouched', async () => {
  const harness = await createHarness();
  try {
    await mkdir(harness.releasesDir, { recursive: true });
    const baseTime = 1_700_000_000;
    const oldReleases = [
      `${makeSha('1')}.dddd01`,
      `${makeSha('2')}.dddd02`,
    ];
    for (let i = 0; i < oldReleases.length; i++) {
      await seedRelease(harness.releasesDir, oldReleases[i], baseTime + i * 100);
    }

    // Unrelated directories and a regular file with a release-like name
    await seedRelease(harness.releasesDir, 'manual-backup', baseTime - 500);
    await seedRelease(harness.releasesDir, 'not-a-sha.123456', baseTime - 400);
    await seedRelease(harness.releasesDir, `${makeSha('9')}.short`, baseTime - 300);
    const releaseLikeFile = `${makeSha('8')}.ffff01`;
    await writeFile(path.join(harness.releasesDir, releaseLikeFile), 'keep me\n', 'utf8');
    await utimes(path.join(harness.releasesDir, releaseLikeFile), baseTime - 600, baseTime - 600);

    const newSha = makeSha('f');
    const { sha256: newDigest } = await createReleaseArchive(harness.homeDir, newSha);

    const res = await harness.run(newSha, newDigest, { KEEP_RELEASES: '1' });
    assert.equal(res.code, 0, res.stderr);

    const active = path.basename(await readlink(harness.currentLink));
    const entries = (await readdir(harness.releasesDir)).sort();
    assert.deepEqual(
      entries,
      [
        'manual-backup',
        'not-a-sha.123456',
        `${makeSha('9')}.short`,
        releaseLikeFile,
        oldReleases[1],
        active,
      ].sort(),
    );
  } finally {
    await harness.cleanup();
  }
});

test('logs a warning and does not roll back when deleting an old release fails', async () => {
  const failingOld = `${makeSha('1')}.eeee01`;
  const harness = await createHarness({
    extraStubs: {
      rm: `for arg in "$@"; do
  if [[ "$arg" == */"${failingOld}" ]]; then
    echo "rm: cannot remove '$arg': Permission denied" >&2
    exit 1
  fi
done
exec /bin/rm "$@"`,
    },
  });
  try {
    await mkdir(harness.releasesDir, { recursive: true });
    const baseTime = 1_700_000_000;
    const oldReleases = [
      failingOld,
      `${makeSha('2')}.eeee02`,
      `${makeSha('3')}.eeee03`,
    ];
    for (let i = 0; i < oldReleases.length; i++) {
      await seedRelease(harness.releasesDir, oldReleases[i], baseTime + i * 100);
    }
    await symlink(path.join(harness.releasesDir, oldReleases[2]), harness.currentLink);

    const newSha = makeSha('7');
    const { sha256: newDigest } = await createReleaseArchive(harness.homeDir, newSha);

    const res = await harness.run(newSha, newDigest, { KEEP_RELEASES: '1' });
    assert.equal(res.code, 0, `expected non-fatal pruning failure, got stderr: ${res.stderr}`);
    assert.match(res.stdout, new RegExp(`Deployed ${newSha}`));
    assert.match(res.stderr, /Warning: failed to remove old release/);

    // Active release must remain deployed (no rollback), and the other removable old release was still pruned
    const active = path.basename(await readlink(harness.currentLink));
    assert.match(active, new RegExp(`^${newSha}\\..{6}$`));
    const entries = (await readdir(harness.releasesDir)).sort();
    assert.deepEqual(entries, [failingOld, oldReleases[2], active].sort());
  } finally {
    await harness.cleanup();
  }
});

test('fails fast on missing or invalid SHA-256 digest without modifying host', async () => {
  const harness = await createHarness();
  try {
    const sha = makeSha('6');
    await createReleaseArchive(harness.homeDir, sha);

    for (const missing of [undefined, '']) {
      const missingRes = await harness.run(sha, missing);
      assert.notEqual(missingRes.code, 0, `expected non-zero exit for digest=${JSON.stringify(missing)}`);
    }

    for (const invalid of ['deadbeef', 'A'.repeat(64), 'z'.repeat(64), `${'a'.repeat(63)} `]) {
      const res = await harness.run(sha, invalid);
      assert.equal(res.code, 2, `expected exit 2 for digest=${JSON.stringify(invalid)}`);
    }

    const homeEntries = await readdir(harness.homeDir);
    assert.equal(homeEntries.includes('coco'), false);
    assert.equal(homeEntries.includes(`.coco-${sha}.tgz`), true);
  } finally {
    await harness.cleanup();
  }
});

test('aborts before extraction and cleans up when archive SHA-256 does not match', async () => {
  const harness = await createHarness();
  try {
    await mkdir(harness.releasesDir, { recursive: true });
    const previousRelease = `${makeSha('1')}.ffff01`;
    const previousTarget = await seedRelease(harness.releasesDir, previousRelease, 1_700_000_000);
    await symlink(previousTarget, harness.currentLink);

    const newSha = makeSha('5');
    const { sha256 } = await createReleaseArchive(harness.homeDir, newSha);
    const wrongDigest = `${sha256.startsWith('0') ? '1' : '0'}${sha256.slice(1)}`;

    const res = await harness.run(newSha, wrongDigest);
    assert.notEqual(res.code, 0);

    // Current symlink must remain untouched, temp release dir and archive must be cleaned up
    assert.equal(await readlink(harness.currentLink), previousTarget);
    assert.deepEqual(await readdir(harness.releasesDir), [previousRelease]);
    const homeEntries = await readdir(harness.homeDir);
    assert.equal(homeEntries.includes(`.coco-${newSha}.tgz`), false);
  } finally {
    await harness.cleanup();
  }
});
