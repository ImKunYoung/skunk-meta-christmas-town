import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { access, mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const rootDir = fileURLToPath(new URL('..', import.meta.url));
const helperPath = path.join(rootDir, 'ops', 'lib', 'ci-release-common.sh');

async function runBash(script, { cwd = rootDir, env = {} } = {}) {
  const childEnv = { ...process.env, ...env };
  delete childEnv.BASH_ENV;
  try {
    const { stdout, stderr } = await execFileAsync(
      'bash',
      ['--norc', '--noprofile', '-c', `set -euo pipefail\n${script}`],
      {
        cwd,
        env: childEnv,
      },
    );
    return { code: 0, stdout, stderr };
  } catch (err) {
    return {
      code: typeof err.code === 'number' ? err.code : 1,
      stdout: err.stdout ?? '',
      stderr: err.stderr ?? '',
    };
  }
}

test('verify_release_checksum validates a valid checksum file and prints only the verified digest', async () => {
  const workDir = await mkdtemp(path.join(tmpdir(), 'coco-checksum-ok-'));
  try {
    const payload = Buffer.from('coco-release-archive-payload\n');
    const digest = createHash('sha256').update(payload).digest('hex');
    await writeFile(path.join(workDir, 'coco-release.tgz'), payload);
    await writeFile(path.join(workDir, 'coco-release.tgz.sha256'), `${digest}  coco-release.tgz\n`);

    const res = await runBash(`source "${helperPath}"\nverify_release_checksum`, { cwd: workDir });
    assert.equal(res.code, 0, res.stderr);
    assert.equal(res.stdout, `${digest}\n`);
    assert.equal(res.stderr, '');

    const explicit = await runBash(
      `source "${helperPath}"\nverify_release_checksum coco-release.tgz.sha256 coco-release.tgz`,
      { cwd: workDir },
    );
    assert.equal(explicit.code, 0, explicit.stderr);
    assert.equal(explicit.stdout, `${digest}\n`);
    assert.equal(explicit.stderr, '');
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
});

test('verify_release_checksum rejects mismatched, multi-line, wrong-filename, and malformed checksum files', async () => {
  const workDir = await mkdtemp(path.join(tmpdir(), 'coco-checksum-bad-'));
  try {
    const payload = Buffer.from('coco-release-archive-payload\n');
    const digest = createHash('sha256').update(payload).digest('hex');
    await writeFile(path.join(workDir, 'coco-release.tgz'), payload);
    await writeFile(path.join(workDir, 'other.tgz'), payload);

    const cases = [
      {
        name: 'checksum mismatch',
        content: `${'0'.repeat(64)}  coco-release.tgz\n`,
      },
      {
        name: 'multi-line checksum file',
        content: `${digest}  coco-release.tgz\n${digest}  other.tgz\n`,
      },
      {
        name: 'wrong filename',
        content: `${digest}  other.tgz\n`,
      },
      {
        name: 'uppercase hex digest',
        content: `${digest.toUpperCase()}  coco-release.tgz\n`,
      },
      {
        name: 'missing trailing newline (zero line count)',
        content: `${digest}  coco-release.tgz`,
      },
      {
        name: 'empty checksum file',
        content: '',
      },
    ];

    for (const { name, content } of cases) {
      await writeFile(path.join(workDir, 'coco-release.tgz.sha256'), content);
      const res = await runBash(`source "${helperPath}"\nverify_release_checksum`, {
        cwd: workDir,
      });
      assert.notEqual(res.code, 0, `expected failure for ${name}`);
    }
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
});

test('setup_oci_ssh creates private key material, populates target and ssh_opts, and cleans up on exit', async () => {
  const res = await runBash(
    [
      `source "${helperPath}"`,
      'setup_oci_ssh',
      'printf "ssh_dir=%s\\n" "$ssh_dir"',
      'printf "target=%s\\n" "$target"',
      'printf "dir_mode=%s\\n" "$(stat -c %a "$ssh_dir")"',
      'printf "key_mode=%s\\n" "$(stat -c %a "$ssh_dir/key")"',
      'printf "hosts_mode=%s\\n" "$(stat -c %a "$ssh_dir/known_hosts")"',
      'printf "key_content=%s\\n" "$(cat "$ssh_dir/key")"',
      'printf "hosts_content=%s\\n" "$(cat "$ssh_dir/known_hosts")"',
      `printf "opts=%s\\n" "\${ssh_opts[*]}"`,
    ].join('\n'),
    {
      env: {
        OCI_HOST: 'deploy-1.example.com',
        OCI_USER: 'ubuntu_deploy-1',
        OCI_SSH_KEY: 'FAKE-PRIVATE-KEY-DATA',
        OCI_KNOWN_HOSTS: 'deploy-1.example.com ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAtest',
      },
    },
  );

  assert.equal(res.code, 0, res.stderr);
  const lines = Object.fromEntries(
    res.stdout
      .trim()
      .split('\n')
      .map((line) => {
        const idx = line.indexOf('=');
        return [line.slice(0, idx), line.slice(idx + 1)];
      }),
  );

  assert.ok(lines.ssh_dir, 'Expected ssh_dir to be created');
  assert.equal(lines.target, 'ubuntu_deploy-1@deploy-1.example.com');
  assert.equal(lines.dir_mode, '700');
  assert.equal(lines.key_mode, '600');
  assert.equal(lines.hosts_mode, '600');
  assert.equal(lines.key_content, 'FAKE-PRIVATE-KEY-DATA');
  assert.equal(
    lines.hosts_content,
    'deploy-1.example.com ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAtest',
  );
  assert.equal(
    lines.opts,
    `-i ${lines.ssh_dir}/key -o IdentitiesOnly=yes -o BatchMode=yes -o StrictHostKeyChecking=yes -o UserKnownHostsFile=${lines.ssh_dir}/known_hosts -o GlobalKnownHostsFile=/dev/null -o ConnectTimeout=15`,
  );

  await assert.rejects(
    () => access(lines.ssh_dir),
    { code: 'ENOENT' },
    'Expected EXIT trap to remove temporary SSH directory',
  );
  await assert.rejects(() => stat(lines.ssh_dir), { code: 'ENOENT' });
});

test('setup_oci_ssh rejects invalid OCI_HOST, invalid OCI_USER, and missing secrets', async () => {
  const validEnv = {
    OCI_HOST: 'oci.example.com',
    OCI_USER: 'ubuntu',
    OCI_SSH_KEY: 'FAKE-KEY',
    OCI_KNOWN_HOSTS: 'oci.example.com ssh-ed25519 AAAA',
  };

  for (const invalidHost of ['', '-bad.example.com', '.bad.example.com', 'bad host', 'a@b.com']) {
    const res = await runBash(`source "${helperPath}"\nsetup_oci_ssh`, {
      env: { ...validEnv, OCI_HOST: invalidHost },
    });
    assert.notEqual(res.code, 0, `expected failure for OCI_HOST=${JSON.stringify(invalidHost)}`);
    assert.match(res.stderr, /Invalid OCI_HOST/);
  }

  for (const invalidUser of ['', 'Root', '1ubuntu', '-ubuntu', 'bad user', 'user;id']) {
    const res = await runBash(`source "${helperPath}"\nsetup_oci_ssh`, {
      env: { ...validEnv, OCI_USER: invalidUser },
    });
    assert.notEqual(res.code, 0, `expected failure for OCI_USER=${JSON.stringify(invalidUser)}`);
    assert.match(res.stderr, /Invalid OCI_USER/);
  }

  const missingKey = await runBash(`source "${helperPath}"\nsetup_oci_ssh`, {
    env: { ...validEnv, OCI_SSH_KEY: '' },
  });
  assert.notEqual(missingKey.code, 0);
  assert.match(missingKey.stderr, /missing deployment key/);

  const missingKnownHosts = await runBash(`source "${helperPath}"\nsetup_oci_ssh`, {
    env: { ...validEnv, OCI_KNOWN_HOSTS: '' },
  });
  assert.notEqual(missingKnownHosts.code, 0);
  assert.match(missingKnownHosts.stderr, /missing pinned host key/);
});
