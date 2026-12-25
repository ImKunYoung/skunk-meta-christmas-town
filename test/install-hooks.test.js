import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { installHooks } from '../scripts/install-hooks.js';

const rootDir = fileURLToPath(new URL('..', import.meta.url));
const packageJsonPath = path.join(rootDir, 'package.json');

function createGitUnsetError() {
  const error = new Error('Command failed: git config --get core.hooksPath');
  error.status = 1;
  return error;
}

describe('installHooks', () => {
  test('skips without touching filesystem or commands in CI environments', () => {
    for (const ciValue of ['true', '1', 'yes', 'TRUE']) {
      let existsCalled = false;
      let execCalled = false;
      const logs = [];

      const installed = installHooks({
        env: { CI: ciValue },
        existsSync: () => {
          existsCalled = true;
          return true;
        },
        execFileSync: () => {
          execCalled = true;
          return '';
        },
        log: (message) => logs.push(message),
      });

      assert.equal(installed, false, `Expected CI=${ciValue} to skip`);
      assert.equal(existsCalled, false);
      assert.equal(execCalled, false);
      assert.deepEqual(logs, []);
    }
  });

  test('does not treat unset, empty, false, or 0 CI values as CI', () => {
    for (const env of [{}, { CI: '' }, { CI: 'false' }, { CI: 'FALSE' }, { CI: '0' }]) {
      const commands = [];

      const installed = installHooks({
        env,
        existsSync: () => true,
        execFileSync: (command, args) => {
          commands.push([command, args]);
          if (command === 'git') {
            throw createGitUnsetError();
          }
          return '';
        },
        log: () => {},
        platform: 'linux',
      });

      assert.equal(installed, true, `Expected env ${JSON.stringify(env)} to install hooks`);
      assert.deepEqual(commands, [
        ['git', ['config', '--get', 'core.hooksPath']],
        ['lefthook', ['install']],
      ]);
    }
  });

  test('skips when .git or node_modules/lefthook is missing', () => {
    for (const missingPath of ['.git', 'node_modules/lefthook']) {
      let execCalled = false;

      const installed = installHooks({
        env: {},
        existsSync: (target) => target !== missingPath,
        execFileSync: () => {
          execCalled = true;
          return '';
        },
        log: () => {},
      });

      assert.equal(installed, false, `Expected missing ${missingPath} to skip`);
      assert.equal(execCalled, false);
    }
  });

  test('skips and logs a non-fatal notice when custom core.hooksPath is configured', () => {
    const commands = [];
    const logs = [];

    const installed = installHooks({
      env: {},
      existsSync: () => true,
      execFileSync: (command, args) => {
        commands.push([command, args]);
        if (command === 'git') {
          return '/dev/null\n';
        }
        throw new Error('lefthook should not be invoked');
      },
      log: (message) => logs.push(message),
    });

    assert.equal(installed, false);
    assert.deepEqual(commands, [['git', ['config', '--get', 'core.hooksPath']]]);
    assert.equal(logs.length, 1);
    assert.match(logs[0], /core\.hooksPath/);
    assert.match(logs[0], /\/dev\/null/);
    assert.match(logs[0], /npx lefthook install/);
  });

  test('runs lefthook install with inherit stdio and platform-aware shell when core.hooksPath is unset', () => {
    for (const [platform, expectedShell] of [
      ['linux', false],
      ['darwin', false],
      ['win32', true],
    ]) {
      const calls = [];
      const logs = [];

      const installed = installHooks({
        env: {},
        existsSync: () => true,
        execFileSync: (command, args, options) => {
          calls.push({ command, args, options });
          if (command === 'git') {
            throw createGitUnsetError();
          }
          return '';
        },
        log: (message) => logs.push(message),
        platform,
      });

      assert.equal(installed, true);
      assert.deepEqual(logs, []);
      assert.equal(calls.length, 2);
      assert.deepEqual(calls[0].command, 'git');
      assert.deepEqual(calls[0].args, ['config', '--get', 'core.hooksPath']);
      assert.deepEqual(calls[1], {
        command: 'lefthook',
        args: ['install'],
        options: {
          stdio: 'inherit',
          shell: expectedShell,
        },
      });
    }
  });

  test('runs lefthook install when git config returns empty whitespace', () => {
    const commands = [];

    const installed = installHooks({
      env: {},
      existsSync: () => true,
      execFileSync: (command, args) => {
        commands.push([command, args]);
        if (command === 'git') {
          return '   \n';
        }
        return '';
      },
      log: () => {},
      platform: 'linux',
    });

    assert.equal(installed, true);
    assert.deepEqual(commands, [
      ['git', ['config', '--get', 'core.hooksPath']],
      ['lefthook', ['install']],
    ]);
  });

  test('logs a warning and skips without throwing when git is unavailable or fails unexpectedly', () => {
    for (const error of [
      Object.assign(new Error('spawnSync git ENOENT'), { code: 'ENOENT' }),
      Object.assign(new Error('fatal: bad config line 1'), { status: 128 }),
    ]) {
      const commands = [];
      const logs = [];

      const installed = installHooks({
        env: {},
        existsSync: () => true,
        execFileSync: (command, args) => {
          commands.push([command, args]);
          if (command === 'git') {
            throw error;
          }
          throw new Error('lefthook should not be invoked');
        },
        log: (message) => logs.push(message),
      });

      assert.equal(installed, false);
      assert.deepEqual(commands, [['git', ['config', '--get', 'core.hooksPath']]]);
      assert.equal(logs.length, 1);
      assert.match(logs[0], /Skipping lefthook install/);
    }
  });
});

describe('package.json prepare script', () => {
  test('exits cleanly when scripts/install-hooks.js is absent (release tarball layout)', () => {
    const pkg = JSON.parse(readFileSync(packageJsonPath, 'utf8'));
    const tempDir = mkdtempSync(path.join(tmpdir(), 'coco-prepare-test-'));

    try {
      const output = execSync(pkg.scripts.prepare, {
        cwd: tempDir,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      assert.equal(output, '');
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });
});
