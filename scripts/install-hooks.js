import { execFileSync as defaultExecFileSync } from 'node:child_process';
import { existsSync as defaultExistsSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

function isCiEnvironment(env) {
  const raw = env?.CI;
  if (!raw) {
    return false;
  }
  const normalized = String(raw).trim().toLowerCase();
  return normalized !== '' && normalized !== 'false' && normalized !== '0';
}

export function installHooks({
  env = process.env,
  existsSync = defaultExistsSync,
  execFileSync = defaultExecFileSync,
  log = console.log,
  platform = process.platform,
} = {}) {
  if (isCiEnvironment(env)) {
    return false;
  }

  if (!existsSync('.git') || !existsSync('node_modules/lefthook')) {
    return false;
  }

  let hooksPath = '';
  try {
    const output = execFileSync('git', ['config', '--get', 'core.hooksPath'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    hooksPath = String(output ?? '').trim();
  } catch (error) {
    if (error?.status !== 1) {
      const detail = error?.message || String(error);
      log(`Skipping lefthook install: unable to query Git core.hooksPath (${detail}).`);
      return false;
    }
  }

  if (hooksPath) {
    log(
      `Skipping lefthook install: custom Git core.hooksPath is configured (${hooksPath}). Run "npx lefthook install" manually if needed.`,
    );
    return false;
  }

  const localLefthook = path.join(
    'node_modules',
    '.bin',
    platform === 'win32' ? 'lefthook.cmd' : 'lefthook',
  );
  const lefthookCommand = existsSync(localLefthook) ? localLefthook : 'lefthook';

  execFileSync(lefthookCommand, ['install'], {
    stdio: 'inherit',
    shell: platform === 'win32',
  });
  return true;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  installHooks();
}
