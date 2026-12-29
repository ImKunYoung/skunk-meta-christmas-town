import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmod,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  readlink,
  rm,
  symlink,
  utimes,
  writeFile,
} from 'node:fs/promises';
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

const DEFAULT_PACKAGE_LOCK = '{"name":"coco-stub","lockfileVersion":3}\n';

async function createReleaseArchive(homeDir, sha, { packageLock = DEFAULT_PACKAGE_LOCK } = {}) {
  const stageDir = await mkdtemp(path.join(tmpdir(), 'coco-stage-'));
  try {
    await writeFile(path.join(stageDir, 'package.json'), '{"name":"coco-stub"}\n', 'utf8');
    await writeFile(path.join(stageDir, 'package-lock.json'), packageLock, 'utf8');
    const archivePath = path.join(homeDir, `.coco-${sha}.tgz`);
    await execFileAsync('tar', [
      '-czf',
      archivePath,
      '-C',
      stageDir,
      'package.json',
      'package-lock.json',
    ]);
    const sha256 = createHash('sha256')
      .update(await readFile(archivePath))
      .digest('hex');
    const lockSha256 = createHash('sha256').update(packageLock).digest('hex');
    return { archivePath, sha256, lockSha256 };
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
  const depsCacheDir = path.join(homeDir, 'coco', 'deps-cache');

  await mkdir(homeDir, { recursive: true });
  await mkdir(binDir, { recursive: true });

  await writeStub(binDir, 'npm', 'mkdir -p node_modules\nexit 0');
  await writeStub(binDir, 'systemctl', 'exit 0');
  await writeStub(binDir, 'journalctl', 'exit 0');
  await writeStub(binDir, 'curl', curlScript);

  for (const [name, script] of Object.entries(extraStubs)) {
    await writeStub(binDir, name, script);
  }

  return {
    sandbox,
    homeDir,
    binDir,
    releasesDir,
    depsCacheDir,
    currentLink: path.join(homeDir, 'coco', 'current'),
    orderFile: path.join(homeDir, 'coco', 'current-release-order'),
    async run(sha, expectedSha256, envOverrides = {}, releaseOrder = undefined) {
      const env = {
        ...process.env,
        HOME: homeDir,
        PATH: `${binDir}:${process.env.PATH}`,
        ...envOverrides,
      };
      const args = [deployScript, sha];
      if (expectedSha256 !== undefined) {
        args.push(expectedSha256);
      }
      if (releaseOrder !== undefined) {
        args.push(String(releaseOrder));
      }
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
    assert.deepEqual(entries1, [oldReleases[2], oldReleases[3], oldReleases[4], active1].sort());

    // Custom KEEP_RELEASES=2: keeps new active release + 2 newest previous releases (active1, 5)
    const nextSha = makeSha('b');
    const { sha256: nextDigest } = await createReleaseArchive(harness.homeDir, nextSha);
    const res2 = await harness.run(nextSha, nextDigest, { KEEP_RELEASES: '2' });
    assert.equal(res2.code, 0, res2.stderr);
    assert.match(res2.stdout, new RegExp(`Deployed ${nextSha}`));

    const active2 = path.basename(await readlink(harness.currentLink));
    const entries2 = (await readdir(harness.releasesDir)).sort();
    assert.deepEqual(entries2, [oldReleases[4], active1, active2].sort());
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

    for (const invalid of ['0', '-1', 'abc', '1.5', '03', ' 2']) {
      const { sha256: digest } = await createReleaseArchive(harness.homeDir, sha);
      const res = await harness.run(sha, digest, { KEEP_RELEASES: invalid });
      assert.equal(res.code, 2, `expected exit 2 for KEEP_RELEASES=${JSON.stringify(invalid)}`);

      // Host state under $HOME/coco must not have been created and uploaded archive must be removed
      const homeEntries = await readdir(harness.homeDir);
      assert.equal(homeEntries.includes('coco'), false);
      assert.equal(homeEntries.includes(`.coco-${sha}.tgz`), false);
    }
  } finally {
    await harness.cleanup();
  }
});

test('leaves unrelated files and directories in releases/ untouched', async () => {
  const harness = await createHarness();
  try {
    await mkdir(harness.releasesDir, { recursive: true });
    const baseTime = 1_700_000_000;
    const oldReleases = [`${makeSha('1')}.dddd01`, `${makeSha('2')}.dddd02`];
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
    const oldReleases = [failingOld, `${makeSha('2')}.eeee02`, `${makeSha('3')}.eeee03`];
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

    for (const missing of [undefined, '']) {
      await createReleaseArchive(harness.homeDir, sha);
      const missingRes = await harness.run(sha, missing);
      assert.notEqual(
        missingRes.code,
        0,
        `expected non-zero exit for digest=${JSON.stringify(missing)}`,
      );
      const homeEntries = await readdir(harness.homeDir);
      assert.equal(homeEntries.includes('coco'), false);
      assert.equal(homeEntries.includes(`.coco-${sha}.tgz`), false);
    }

    for (const invalid of ['deadbeef', 'A'.repeat(64), 'z'.repeat(64), `${'a'.repeat(63)} `]) {
      await createReleaseArchive(harness.homeDir, sha);
      const res = await harness.run(sha, invalid);
      assert.equal(res.code, 2, `expected exit 2 for digest=${JSON.stringify(invalid)}`);
      const homeEntries = await readdir(harness.homeDir);
      assert.equal(homeEntries.includes('coco'), false);
      assert.equal(homeEntries.includes(`.coco-${sha}.tgz`), false);
    }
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

test('enforces monotonic release order progression and equal-order idempotency', async () => {
  const harness = await createHarness();
  try {
    const sha1 = makeSha('1');
    const { sha256: digest1 } = await createReleaseArchive(harness.homeDir, sha1);
    const res1 = await harness.run(sha1, digest1, {}, '100');
    assert.equal(res1.code, 0, res1.stderr);
    assert.equal((await readFile(harness.orderFile, 'utf8')).trim(), '100');

    // Equal order re-deploy is idempotent and succeeds
    const { sha256: digest1Retry } = await createReleaseArchive(harness.homeDir, sha1);
    const resRetry = await harness.run(sha1, digest1Retry, {}, '100');
    assert.equal(resRetry.code, 0, resRetry.stderr);
    assert.equal((await readFile(harness.orderFile, 'utf8')).trim(), '100');

    // Higher order advances active release and persists the new order
    const sha2 = makeSha('2');
    const { sha256: digest2 } = await createReleaseArchive(harness.homeDir, sha2);
    const res2 = await harness.run(sha2, digest2, {}, '105');
    assert.equal(res2.code, 0, res2.stderr);
    assert.match(
      path.basename(await readlink(harness.currentLink)),
      new RegExp(`^${sha2}\\..{6}$`),
    );
    assert.equal((await readFile(harness.orderFile, 'utf8')).trim(), '105');
  } finally {
    await harness.cleanup();
  }
});

test('rejects stale release with lower order without changing current symlink or restarting service', async () => {
  const systemctlLog = 'systemctl.log';
  const harness = await createHarness({
    extraStubs: {
      systemctl: `echo "$@" >> "$HOME/${systemctlLog}"\nexit 0`,
    },
  });
  try {
    const shaNew = makeSha('b');
    const { sha256: digestNew } = await createReleaseArchive(harness.homeDir, shaNew);
    const initial = await harness.run(shaNew, digestNew, {}, '200');
    assert.equal(initial.code, 0, initial.stderr);

    const activeTarget = await readlink(harness.currentLink);
    const releasesBefore = (await readdir(harness.releasesDir)).sort();
    const logBefore = await readFile(path.join(harness.homeDir, systemctlLog), 'utf8');

    // Reject via 3rd positional argument
    const shaOld = makeSha('a');
    const { sha256: digestOld } = await createReleaseArchive(harness.homeDir, shaOld);
    const stalePositional = await harness.run(shaOld, digestOld, {}, '199');
    assert.equal(stalePositional.code, 3);
    assert.match(stalePositional.stderr, /Refusing stale release/);
    assert.equal((await readdir(harness.homeDir)).includes(`.coco-${shaOld}.tgz`), false);

    // Reject via RELEASE_ORDER environment variable
    const { sha256: digestOldEnv } = await createReleaseArchive(harness.homeDir, shaOld);
    const staleEnv = await harness.run(shaOld, digestOldEnv, { RELEASE_ORDER: '150' });
    assert.equal(staleEnv.code, 3);
    assert.match(staleEnv.stderr, /Refusing stale release/);
    assert.equal((await readdir(harness.homeDir)).includes(`.coco-${shaOld}.tgz`), false);

    // Host state, active symlink, persisted order, and systemctl invocation count must be unchanged
    assert.equal(await readlink(harness.currentLink), activeTarget);
    assert.equal((await readFile(harness.orderFile, 'utf8')).trim(), '200');
    assert.deepEqual((await readdir(harness.releasesDir)).sort(), releasesBefore);
    assert.equal(await readFile(path.join(harness.homeDir, systemctlLog), 'utf8'), logBefore);
  } finally {
    await harness.cleanup();
  }
});

test('allows lower release order when ALLOW_ROLLBACK=1 is set and updates persisted order', async () => {
  const harness = await createHarness();
  try {
    const shaNew = makeSha('d');
    const { sha256: digestNew } = await createReleaseArchive(harness.homeDir, shaNew);
    const initial = await harness.run(shaNew, digestNew, {}, '300');
    assert.equal(initial.code, 0, initial.stderr);

    const shaRollback = makeSha('c');
    const { sha256: digestRollback } = await createReleaseArchive(harness.homeDir, shaRollback);
    const rollback = await harness.run(shaRollback, digestRollback, { ALLOW_ROLLBACK: '1' }, '250');
    assert.equal(rollback.code, 0, rollback.stderr);
    assert.match(rollback.stderr, /ALLOW_ROLLBACK=1/);
    assert.match(
      path.basename(await readlink(harness.currentLink)),
      new RegExp(`^${shaRollback}\\..{6}$`),
    );
    assert.equal((await readFile(harness.orderFile, 'utf8')).trim(), '250');

    // Subsequent forward release above the rolled-back order succeeds without ALLOW_ROLLBACK
    const shaForward = makeSha('e');
    const { sha256: digestForward } = await createReleaseArchive(harness.homeDir, shaForward);
    const forward = await harness.run(shaForward, digestForward, {}, '251');
    assert.equal(forward.code, 0, forward.stderr);
    assert.equal((await readFile(harness.orderFile, 'utf8')).trim(), '251');
  } finally {
    await harness.cleanup();
  }
});

test('does not advance persisted release order when health check fails and rolls back', async () => {
  const harness = await createHarness({
    curlScript: `if [[ "$(readlink -f "$HOME/coco/current")" == */${makeSha('2')}.* ]]; then exit 22; fi\nexit 0`,
  });
  try {
    const sha1 = makeSha('1');
    const { sha256: digest1 } = await createReleaseArchive(harness.homeDir, sha1);
    const res1 = await harness.run(sha1, digest1, {}, '400');
    assert.equal(res1.code, 0, res1.stderr);
    const active1 = await readlink(harness.currentLink);

    const sha2 = makeSha('2');
    const { sha256: digest2 } = await createReleaseArchive(harness.homeDir, sha2);
    const res2 = await harness.run(sha2, digest2, {}, '401');
    assert.notEqual(res2.code, 0);

    assert.equal(await readlink(harness.currentLink), active1);
    assert.equal((await readFile(harness.orderFile, 'utf8')).trim(), '400');
  } finally {
    await harness.cleanup();
  }
});

test('fails fast with exit status 2 on invalid release order or ALLOW_ROLLBACK without modifying host', async () => {
  const harness = await createHarness();
  try {
    const sha = makeSha('9');

    for (const invalidOrder of ['0', '-1', 'abc', '01', '1.2']) {
      const { sha256: digest } = await createReleaseArchive(harness.homeDir, sha);
      const res = await harness.run(sha, digest, {}, invalidOrder);
      assert.equal(
        res.code,
        2,
        `expected exit 2 for release_order=${JSON.stringify(invalidOrder)}`,
      );
      const homeEntries = await readdir(harness.homeDir);
      assert.equal(homeEntries.includes('coco'), false);
      assert.equal(homeEntries.includes(`.coco-${sha}.tgz`), false);
    }

    for (const invalidRollback of ['true', 'yes', '2', '-1']) {
      const { sha256: digest } = await createReleaseArchive(harness.homeDir, sha);
      const res = await harness.run(sha, digest, { ALLOW_ROLLBACK: invalidRollback }, '10');
      assert.equal(
        res.code,
        2,
        `expected exit 2 for ALLOW_ROLLBACK=${JSON.stringify(invalidRollback)}`,
      );
      const homeEntries = await readdir(harness.homeDir);
      assert.equal(homeEntries.includes('coco'), false);
      assert.equal(homeEntries.includes(`.coco-${sha}.tgz`), false);
    }
  } finally {
    await harness.cleanup();
  }
});

test('passes default and custom readiness probe settings to curl', async () => {
  const curlLog = 'curl.log';
  const harness = await createHarness({
    curlScript: `printf '%s\\n' "$*" >> "$HOME/${curlLog}"\nexit 0`,
  });
  try {
    const sha1 = makeSha('1');
    const { sha256: digest1 } = await createReleaseArchive(harness.homeDir, sha1);
    const res1 = await harness.run(sha1, digest1);
    assert.equal(res1.code, 0, res1.stderr);

    const sha2 = makeSha('2');
    const { sha256: digest2 } = await createReleaseArchive(harness.homeDir, sha2);
    const res2 = await harness.run(sha2, digest2, {
      HEALTH_RETRY_COUNT: '12',
      HEALTH_RETRY_DELAY: '2',
      HEALTH_MAX_TIME: '5',
    });
    assert.equal(res2.code, 0, res2.stderr);

    const invocations = (await readFile(path.join(harness.homeDir, curlLog), 'utf8'))
      .trim()
      .split('\n');
    assert.equal(invocations.length, 2);
    assert.match(
      invocations[0],
      /--retry 30 --retry-delay 1 --retry-connrefused --max-time 3 -o \/dev\/null http:\/\/127\.0\.0\.1:4173\//,
    );
    assert.match(
      invocations[1],
      /--retry 12 --retry-delay 2 --retry-connrefused --max-time 5 -o \/dev\/null http:\/\/127\.0\.0\.1:4173\//,
    );
  } finally {
    await harness.cleanup();
  }
});

test('captures bounded service diagnostics before rollback and verifies post-rollback readiness', async () => {
  const eventsLog = 'events.log';
  const newSha = makeSha('a');
  const harness = await createHarness({
    curlScript: `target=$(readlink -f "$HOME/coco/current")
printf 'curl:%s:%s\\n' "$(basename "$target")" "$*" >> "$HOME/${eventsLog}"
if [[ "$target" == */${newSha}.* ]]; then
  exit 7
fi
exit 0`,
    extraStubs: {
      systemctl: `printf 'systemctl:%s\\n' "$*" >> "$HOME/${eventsLog}"
if [[ "$*" == "--user status coco.service --no-pager" ]]; then
  echo "coco.service - Active: failed (Result: exit-code)"
fi
exit 0`,
      journalctl: `printf 'journalctl:%s\\n' "$*" >> "$HOME/${eventsLog}"
echo "Dec 28 12:49:16 coco[1234]: startup failure marker"
exit 0`,
    },
  });
  try {
    await mkdir(harness.releasesDir, { recursive: true });
    const previousName = `${makeSha('1')}.abcd01`;
    const previousTarget = await seedRelease(harness.releasesDir, previousName, 1_700_000_000);
    await symlink(previousTarget, harness.currentLink);

    const { sha256: digest } = await createReleaseArchive(harness.homeDir, newSha);
    const res = await harness.run(newSha, digest);
    assert.equal(res.code, 7, 'expected original curl exit code 7 to be preserved');
    assert.match(res.stderr, /coco\.service - Active: failed \(Result: exit-code\)/);
    assert.match(res.stderr, /startup failure marker/);
    assert.match(res.stderr, /Rollback verified/);

    assert.equal(await readlink(harness.currentLink), previousTarget);
    assert.deepEqual(await readdir(harness.releasesDir), [previousName]);

    const events = (await readFile(path.join(harness.homeDir, eventsLog), 'utf8'))
      .trim()
      .split('\n');
    const restart1Idx = events.indexOf('systemctl:--user restart coco.service');
    const statusIdx = events.indexOf('systemctl:--user status coco.service --no-pager');
    const journalIdx = events.indexOf('journalctl:--user -u coco.service -n 50 --no-pager');
    const restart2Idx = events.lastIndexOf('systemctl:--user restart coco.service');
    const rollbackCurlIdx = events.findIndex((line) => line.startsWith(`curl:${previousName}:`));

    assert.ok(restart1Idx >= 0, 'expected initial restart');
    assert.ok(statusIdx > restart1Idx, 'expected systemctl status after initial restart');
    assert.ok(journalIdx > statusIdx, 'expected journalctl after systemctl status');
    assert.ok(restart2Idx > journalIdx, 'expected rollback restart after diagnostics');
    assert.ok(
      rollbackCurlIdx > restart2Idx,
      'expected post-rollback readiness probe after rollback restart',
    );
  } finally {
    await harness.cleanup();
  }
});

test('preserves deployment exit code when diagnostics fail and reports rollback health check failure', async () => {
  const harness = await createHarness({
    curlScript: 'exit 22',
    extraStubs: {
      systemctl: `if [[ "$*" == *" status "* ]]; then
  echo "systemctl status unavailable" >&2
  exit 3
fi
exit 0`,
      journalctl: 'echo "journalctl unavailable" >&2\nexit 1',
    },
  });
  try {
    await mkdir(harness.releasesDir, { recursive: true });
    const previousName = `${makeSha('1')}.efgh01`;
    const previousTarget = await seedRelease(harness.releasesDir, previousName, 1_700_000_000);
    await symlink(previousTarget, harness.currentLink);

    const newSha = makeSha('b');
    const { sha256: digest } = await createReleaseArchive(harness.homeDir, newSha);
    const res = await harness.run(newSha, digest);

    assert.equal(res.code, 22, 'expected original curl exit code 22 to be preserved');
    assert.match(res.stderr, /Rollback health check failed/);
    assert.equal(await readlink(harness.currentLink), previousTarget);
    assert.deepEqual(await readdir(harness.releasesDir), [previousName]);
  } finally {
    await harness.cleanup();
  }
});

test('fails fast with exit status 2 on invalid health probe env vars without modifying host', async () => {
  const harness = await createHarness();
  try {
    const sha = makeSha('8');

    for (const envVar of ['HEALTH_RETRY_COUNT', 'HEALTH_RETRY_DELAY', 'HEALTH_MAX_TIME']) {
      for (const invalid of ['0', '-1', 'abc', '1.5', '03', ' 2']) {
        const { sha256: digest } = await createReleaseArchive(harness.homeDir, sha);
        const res = await harness.run(sha, digest, { [envVar]: invalid });
        assert.equal(res.code, 2, `expected exit 2 for ${envVar}=${JSON.stringify(invalid)}`);
        assert.match(res.stderr, new RegExp(`Invalid ${envVar}:`));

        const homeEntries = await readdir(harness.homeDir);
        assert.equal(homeEntries.includes('coco'), false);
        assert.equal(homeEntries.includes(`.coco-${sha}.tgz`), false);
      }
    }
  } finally {
    await harness.cleanup();
  }
});

test('coco.yml deploy-oci enforces commit freshness before artifact download and preserves minimal permissions', async () => {
  const workflow = await readFile(path.join(rootDir, '.github', 'workflows', 'coco.yml'), 'utf8');
  const deployStart = workflow.indexOf('\n  deploy-oci:\n');
  assert.notEqual(deployStart, -1, 'Expected deploy-oci job in coco.yml');
  const deployJob = workflow.slice(deployStart);

  assert.match(deployJob, /permissions:\n\s+contents:\s*read\s*\n/);
  assert.doesNotMatch(deployJob, /:\s*write\b/);
  assert.match(
    deployJob,
    /concurrency:\n\s+group:\s*coco-oci-production\n\s+cancel-in-progress:\s*false/,
  );
  assert.doesNotMatch(deployJob, /fetch-depth:\s*0/);
  assert.match(deployJob, /fetch-depth:\s*1\n\s+fetch-tags:\s*false/);
  assert.match(deployJob, /git rev-parse --is-shallow-repository/);
  assert.match(deployJob, /git fetch --no-tags --unshallow origin main/);
  const unshallowIdx = deployJob.indexOf('git fetch --no-tags --unshallow origin main');
  const revListIdx = deployJob.indexOf('git rev-list --count "$GITHUB_SHA"');
  assert.ok(
    unshallowIdx > 0 && revListIdx > unshallowIdx,
    'Expected main-only unshallow before git rev-list --count',
  );
  assert.match(deployJob, /git merge-base --is-ancestor "\$GITHUB_SHA" "\$active_sha"/);
  assert.match(deployJob, /GITHUB_STEP_SUMMARY/);

  const freshnessIdx = deployJob.indexOf('id: freshness');
  const downloadIdx = deployJob.indexOf('actions/download-artifact@');
  const installIdx = deployJob.indexOf('name: Install verified release on OCI');
  assert.ok(freshnessIdx > 0 && downloadIdx > freshnessIdx && installIdx > downloadIdx);

  assert.match(
    deployJob,
    /actions\/download-artifact@[0-9a-f]{40}[^\n]*\n\s+if:\s*steps\.freshness\.outputs\.should_deploy == 'true'/,
  );
  assert.match(
    deployJob,
    /name: Install verified release on OCI\n\s+if:\s*steps\.freshness\.outputs\.should_deploy == 'true'/,
  );
  assert.match(deployJob, /bash -s -- \$\{GITHUB_SHA\} \$\{expected_sha256\} \$\{RELEASE_ORDER\}/);
});

test('reuses lockfile-keyed node_modules cache across deploys with zero npm invocations on cache hit', async () => {
  const npmLog = 'npm.log';
  const nodeMajor = process.versions.node.split('.')[0];
  const harness = await createHarness({
    extraStubs: {
      npm: `printf '%s\\n' "$*" >> "$HOME/${npmLog}"
mkdir -p node_modules/demo-pkg
printf '%s\\n' "installed" > node_modules/demo-pkg/marker.txt
exit 0`,
    },
  });
  try {
    const sha1 = makeSha('1');
    const { sha256: digest1, lockSha256 } = await createReleaseArchive(harness.homeDir, sha1);
    const res1 = await harness.run(sha1, digest1);
    assert.equal(res1.code, 0, res1.stderr);

    const expectedCacheKey = `node${nodeMajor}-${lockSha256}`;
    const expectedCacheNodeModules = path.join(
      harness.depsCacheDir,
      expectedCacheKey,
      'node_modules',
    );
    const active1 = await readlink(harness.currentLink);
    assert.equal(await readlink(path.join(active1, 'node_modules')), expectedCacheNodeModules);
    assert.equal(
      (await readFile(path.join(active1, 'node_modules', 'demo-pkg', 'marker.txt'), 'utf8')).trim(),
      'installed',
    );

    const npmCallsAfterFirst = (await readFile(path.join(harness.homeDir, npmLog), 'utf8'))
      .trim()
      .split('\n');
    assert.deepEqual(npmCallsAfterFirst, ['ci --omit=dev --no-audit --no-fund']);

    // Second deploy with identical package-lock.json must hit cache and skip npm completely
    const sha2 = makeSha('2');
    const { sha256: digest2 } = await createReleaseArchive(harness.homeDir, sha2);
    const res2 = await harness.run(sha2, digest2);
    assert.equal(res2.code, 0, res2.stderr);

    const active2 = await readlink(harness.currentLink);
    assert.notEqual(active2, active1);
    assert.equal(await readlink(path.join(active2, 'node_modules')), expectedCacheNodeModules);
    assert.equal(
      (await readFile(path.join(active2, 'node_modules', 'demo-pkg', 'marker.txt'), 'utf8')).trim(),
      'installed',
    );

    const npmCallsAfterSecond = (await readFile(path.join(harness.homeDir, npmLog), 'utf8'))
      .trim()
      .split('\n');
    assert.equal(npmCallsAfterSecond.length, 1, 'expected zero npm invocations on cache hit');
    assert.deepEqual(await readdir(harness.depsCacheDir), [expectedCacheKey]);
  } finally {
    await harness.cleanup();
  }
});

test('populates a new cache entry on lockfile or Node major version change while retaining previous entries', async () => {
  const npmLog = 'npm.log';
  const harness = await createHarness({
    extraStubs: {
      node: `printf '%s\\n' "\${FAKE_NODE_MAJOR:-24}"`,
      npm: `printf '%s\\n' "$*" >> "$HOME/${npmLog}"
mkdir -p node_modules
cp package-lock.json node_modules/lock-copy.json
exit 0`,
    },
  });
  try {
    const lockV1 = '{"name":"coco-stub","lockfileVersion":3,"version":"1.0.0"}\n';
    const lockV2 = '{"name":"coco-stub","lockfileVersion":3,"version":"2.0.0"}\n';

    const sha1 = makeSha('1');
    const { sha256: digest1, lockSha256: lockSha1 } = await createReleaseArchive(
      harness.homeDir,
      sha1,
      { packageLock: lockV1 },
    );
    const res1 = await harness.run(sha1, digest1, { FAKE_NODE_MAJOR: '22', KEEP_RELEASES: '3' });
    assert.equal(res1.code, 0, res1.stderr);
    const active1 = await readlink(harness.currentLink);

    // Modified package-lock.json creates a second cache entry
    const sha2 = makeSha('2');
    const { sha256: digest2, lockSha256: lockSha2 } = await createReleaseArchive(
      harness.homeDir,
      sha2,
      { packageLock: lockV2 },
    );
    const res2 = await harness.run(sha2, digest2, { FAKE_NODE_MAJOR: '22', KEEP_RELEASES: '3' });
    assert.equal(res2.code, 0, res2.stderr);
    const active2 = await readlink(harness.currentLink);

    // Same lockfile on a new Node major version creates a third cache entry
    const sha3 = makeSha('3');
    const { sha256: digest3 } = await createReleaseArchive(harness.homeDir, sha3, {
      packageLock: lockV2,
    });
    const res3 = await harness.run(sha3, digest3, { FAKE_NODE_MAJOR: '24', KEEP_RELEASES: '3' });
    assert.equal(res3.code, 0, res3.stderr);
    const active3 = await readlink(harness.currentLink);

    const key1 = `node22-${lockSha1}`;
    const key2 = `node22-${lockSha2}`;
    const key3 = `node24-${lockSha2}`;

    assert.equal(
      await readlink(path.join(active1, 'node_modules')),
      path.join(harness.depsCacheDir, key1, 'node_modules'),
    );
    assert.equal(
      await readlink(path.join(active2, 'node_modules')),
      path.join(harness.depsCacheDir, key2, 'node_modules'),
    );
    assert.equal(
      await readlink(path.join(active3, 'node_modules')),
      path.join(harness.depsCacheDir, key3, 'node_modules'),
    );

    const cacheEntries = (await readdir(harness.depsCacheDir)).sort();
    assert.deepEqual(cacheEntries, [key1, key2, key3].sort());

    const npmCalls = (await readFile(path.join(harness.homeDir, npmLog), 'utf8'))
      .trim()
      .split('\n');
    assert.equal(npmCalls.length, 3);
  } finally {
    await harness.cleanup();
  }
});

test('removes temporary cache staging directory and leaves cache clean when npm ci fails', async () => {
  const harness = await createHarness({
    extraStubs: {
      npm: `mkdir -p node_modules/partial-pkg
echo "simulated npm ci failure" >&2
exit 1`,
    },
  });
  try {
    const sha = makeSha('a');
    const { sha256: digest } = await createReleaseArchive(harness.homeDir, sha);
    const res = await harness.run(sha, digest);
    assert.notEqual(res.code, 0);
    assert.match(res.stderr, /simulated npm ci failure/);

    assert.deepEqual(await readdir(harness.releasesDir), []);
    assert.deepEqual(await readdir(harness.depsCacheDir), []);
    const homeEntries = await readdir(harness.homeDir);
    assert.equal(homeEntries.includes(`.coco-${sha}.tgz`), false);
  } finally {
    await harness.cleanup();
  }
});

test('preserves previous release node_modules cache on rollback after readiness probe failure', async () => {
  const sha1 = makeSha('1');
  const sha2 = makeSha('2');
  const harness = await createHarness({
    curlScript: `target=$(readlink -f "$HOME/coco/current")
if [[ "$target" == */${sha2}.* ]]; then
  exit 22
fi
test -f "$target/node_modules/pkg/ok.txt"
exit 0`,
    extraStubs: {
      npm: `mkdir -p node_modules/pkg
printf 'ok\\n' > node_modules/pkg/ok.txt
exit 0`,
    },
  });
  try {
    const lockV1 = '{"name":"coco-stub","lockfileVersion":3,"rev":1}\n';
    const lockV2 = '{"name":"coco-stub","lockfileVersion":3,"rev":2}\n';

    const { sha256: digest1, lockSha256: lockSha1 } = await createReleaseArchive(
      harness.homeDir,
      sha1,
      { packageLock: lockV1 },
    );
    const res1 = await harness.run(sha1, digest1, { KEEP_RELEASES: '1' });
    assert.equal(res1.code, 0, res1.stderr);
    const active1 = await readlink(harness.currentLink);

    const { sha256: digest2, lockSha256: lockSha2 } = await createReleaseArchive(
      harness.homeDir,
      sha2,
      { packageLock: lockV2 },
    );
    const res2 = await harness.run(sha2, digest2, { KEEP_RELEASES: '1' });
    assert.equal(res2.code, 22);
    assert.match(res2.stderr, /Rollback verified/);

    // Current symlink rolled back and its cached node_modules still resolves cleanly
    assert.equal(await readlink(harness.currentLink), active1);
    assert.equal(
      (await readFile(path.join(active1, 'node_modules', 'pkg', 'ok.txt'), 'utf8')).trim(),
      'ok',
    );

    // No cache pruning runs on failed deploy; both cache entries remain until a healthy deploy
    const nodeMajor = process.versions.node.split('.')[0];
    const cacheEntries = (await readdir(harness.depsCacheDir)).sort();
    assert.deepEqual(
      cacheEntries,
      [`node${nodeMajor}-${lockSha1}`, `node${nodeMajor}-${lockSha2}`].sort(),
    );
  } finally {
    await harness.cleanup();
  }
});

test('prunes only unreferenced cache entries after health check and warns without failing on delete error', async () => {
  const nodeMajor = process.versions.node.split('.')[0];
  const staleUnremovable = `node${nodeMajor}-${'f'.repeat(64)}`;
  const harness = await createHarness({
    extraStubs: {
      rm: `for arg in "$@"; do
  if [[ "$arg" == */"${staleUnremovable}" ]]; then
    echo "rm: cannot remove '$arg': Permission denied" >&2
    exit 1
  fi
done
exec /bin/rm "$@"`,
    },
  });
  try {
    const lockV1 = '{"name":"coco-stub","lockfileVersion":3,"rev":1}\n';
    const lockV2 = '{"name":"coco-stub","lockfileVersion":3,"rev":2}\n';
    const lockV3 = '{"name":"coco-stub","lockfileVersion":3,"rev":3}\n';

    const sha1 = makeSha('1');
    const { sha256: digest1, lockSha256: lockSha1 } = await createReleaseArchive(
      harness.homeDir,
      sha1,
      { packageLock: lockV1 },
    );
    assert.equal((await harness.run(sha1, digest1, { KEEP_RELEASES: '1' })).code, 0);
    const rel1 = await readlink(harness.currentLink);
    await utimes(rel1, 1_700_000_100, 1_700_000_100);

    const sha2 = makeSha('2');
    const { sha256: digest2, lockSha256: lockSha2 } = await createReleaseArchive(
      harness.homeDir,
      sha2,
      { packageLock: lockV2 },
    );
    assert.equal((await harness.run(sha2, digest2, { KEEP_RELEASES: '1' })).code, 0);
    const rel2 = await readlink(harness.currentLink);
    await utimes(rel2, 1_700_000_200, 1_700_000_200);

    // Seed an unreferenced removable cache entry, an unremovable one, and an unrelated directory
    const staleRemovable = `node${nodeMajor}-${'e'.repeat(64)}`;
    await mkdir(path.join(harness.depsCacheDir, staleRemovable, 'node_modules'), {
      recursive: true,
    });
    await mkdir(path.join(harness.depsCacheDir, staleUnremovable, 'node_modules'), {
      recursive: true,
    });
    await mkdir(path.join(harness.depsCacheDir, 'manual-keep'), { recursive: true });

    // Third deploy with KEEP_RELEASES=1 prunes rel1 -> lockSha1 becomes unreferenced and is pruned,
    // while lockSha2 (retained rel2), lockSha3 (current rel3), and manual-keep are preserved.
    const sha3 = makeSha('3');
    const { sha256: digest3, lockSha256: lockSha3 } = await createReleaseArchive(
      harness.homeDir,
      sha3,
      { packageLock: lockV3 },
    );
    const res3 = await harness.run(sha3, digest3, { KEEP_RELEASES: '1' });
    assert.equal(res3.code, 0, res3.stderr);
    assert.match(res3.stdout, new RegExp(`Deployed ${sha3}`));
    assert.match(res3.stderr, /Warning: failed to remove unused deps cache/);

    const active3 = await readlink(harness.currentLink);
    assert.match(path.basename(active3), new RegExp(`^${sha3}\\..{6}$`));

    const key1 = `node${nodeMajor}-${lockSha1}`;
    const key2 = `node${nodeMajor}-${lockSha2}`;
    const key3 = `node${nodeMajor}-${lockSha3}`;
    const remainingCache = (await readdir(harness.depsCacheDir)).sort();
    assert.equal(remainingCache.includes(key1), false, 'pruned release cache should be removed');
    assert.equal(
      remainingCache.includes(staleRemovable),
      false,
      'stale unreferenced cache should be removed',
    );
    assert.deepEqual(remainingCache, ['manual-keep', key2, key3, staleUnremovable].sort());
  } finally {
    await harness.cleanup();
  }
});
