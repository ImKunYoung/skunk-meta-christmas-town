import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const rootDir = fileURLToPath(new URL('..', import.meta.url));
const checkScript = path.join(rootDir, 'ops', 'check-github-protection.sh');

const REPO = 'ImKunYoung/skunk-meta-christmas-town';

function makeCompliantResponses() {
  return {
    [`repos/${REPO}/rulesets?per_page=100`]: {
      body: [
        {
          id: 101,
          name: 'Protect main',
          target: 'branch',
          enforcement: 'active',
        },
      ],
    },
    [`repos/${REPO}/rulesets/101`]: {
      body: {
        id: 101,
        name: 'Protect main',
        target: 'branch',
        enforcement: 'active',
        bypass_actors: [],
        conditions: {
          ref_name: {
            include: ['refs/heads/main'],
            exclude: [],
          },
        },
        rules: [
          { type: 'deletion' },
          { type: 'non_fast_forward' },
          {
            type: 'pull_request',
            parameters: { required_approving_review_count: 0 },
          },
          {
            type: 'required_status_checks',
            parameters: {
              strict_required_status_checks_policy: true,
              required_status_checks: [{ context: 'ci-gate', integration_id: 15368 }],
            },
          },
        ],
      },
    },
    [`repos/${REPO}/environments/oci-production`]: {
      body: {
        name: 'oci-production',
        protection_rules: [{ type: 'branch_policy' }],
        deployment_branch_policy: {
          protected_branches: false,
          custom_branch_policies: true,
        },
      },
    },
    [`repos/${REPO}/environments/oci-production/deployment-branch-policies?per_page=100`]: {
      body: {
        total_count: 1,
        branch_policies: [
          {
            id: 501,
            name: 'main',
            type: 'branch',
          },
        ],
      },
    },
  };
}

async function createHarness(responses) {
  const sandbox = await mkdtemp(path.join(tmpdir(), 'coco-protection-test-'));
  const binDir = path.join(sandbox, 'bin');
  const responsesFile = path.join(sandbox, 'responses.json');
  const logFile = path.join(sandbox, 'gh-calls.log');

  await mkdir(binDir, { recursive: true });
  await writeFile(responsesFile, JSON.stringify(responses), 'utf8');

  const ghStub = `#!/usr/bin/env node
const fs = require('node:fs');
const args = process.argv.slice(2);
fs.appendFileSync(process.env.GH_LOG_FILE, JSON.stringify(args) + '\\n');
if (args[0] !== 'api') {
  console.error('Unexpected gh subcommand:', args[0]);
  process.exit(1);
}
const methodIdx = args.indexOf('--method');
const method = methodIdx !== -1 ? args[methodIdx + 1] : 'GET';
if (method !== 'GET') {
  console.error('Non-GET method not allowed:', method);
  process.exit(1);
}
const endpoint = args[args.length - 1];
const map = JSON.parse(fs.readFileSync(process.env.GH_RESPONSES_FILE, 'utf8'));
const entry = map[endpoint];
if (!entry) {
  console.error('gh: Not Found (HTTP 404): ' + endpoint);
  process.exit(1);
}
if (entry.exitCode && entry.exitCode !== 0) {
  console.error(entry.stderr || 'API error');
  process.exit(entry.exitCode);
}
process.stdout.write(JSON.stringify(entry.body));
`;

  const ghPath = path.join(binDir, 'gh');
  await writeFile(ghPath, ghStub, 'utf8');
  await chmod(ghPath, 0o755);

  return {
    sandbox,
    logFile,
    async run(envOverrides = {}) {
      const env = {
        ...process.env,
        PATH: `${binDir}:${process.env.PATH}`,
        GH_RESPONSES_FILE: responsesFile,
        GH_LOG_FILE: logFile,
        ...envOverrides,
      };
      try {
        const { stdout, stderr } = await execFileAsync('bash', [checkScript], { env });
        return { code: 0, stdout, stderr };
      } catch (err) {
        return {
          code: err.code ?? 1,
          stdout: err.stdout ?? '',
          stderr: err.stderr ?? '',
        };
      }
    },
    async getCalls() {
      try {
        const raw = await readFile(logFile, 'utf8');
        return raw
          .trim()
          .split('\n')
          .filter(Boolean)
          .map((line) => JSON.parse(line));
      } catch {
        return [];
      }
    },
    async cleanup() {
      await rm(sandbox, { recursive: true, force: true });
    },
  };
}

test('exits 0 when main ruleset and oci-production branch lock are fully configured', async () => {
  const harness = await createHarness(makeCompliantResponses());
  try {
    const res = await harness.run();
    assert.equal(res.code, 0, res.stderr);
    assert.match(res.stdout, /All GitHub protections verified/);

    const calls = await harness.getCalls();
    assert.equal(calls.length, 4);
    for (const args of calls) {
      assert.equal(args[0], 'api');
      const methodIdx = args.indexOf('--method');
      assert.equal(args[methodIdx + 1], 'GET');
    }
  } finally {
    await harness.cleanup();
  }
});

test('supports rules split across multiple active rulesets including ~DEFAULT_BRANCH', async () => {
  const responses = makeCompliantResponses();
  responses[`repos/${REPO}/rulesets?per_page=100`] = {
    body: [
      { id: 1, name: 'History lock', target: 'branch', enforcement: 'active' },
      { id: 2, name: 'CI gate', target: 'branch', enforcement: 'active' },
      { id: 3, name: 'Disabled draft', target: 'branch', enforcement: 'disabled' },
    ],
  };
  responses[`repos/${REPO}/rulesets/1`] = {
    body: {
      id: 1,
      target: 'branch',
      enforcement: 'active',
      conditions: { ref_name: { include: ['~DEFAULT_BRANCH'], exclude: [] } },
      rules: [{ type: 'deletion' }, { type: 'non_fast_forward' }],
    },
  };
  responses[`repos/${REPO}/rulesets/2`] = {
    body: {
      id: 2,
      target: 'branch',
      enforcement: 'active',
      conditions: { ref_name: { include: ['refs/heads/main'], exclude: [] } },
      rules: [
        { type: 'pull_request', parameters: { required_approving_review_count: 1 } },
        {
          type: 'required_status_checks',
          parameters: {
            strict_required_status_checks_policy: true,
            required_status_checks: [{ context: 'ci-gate', integration_id: 15368 }],
          },
        },
      ],
    },
  };

  const harness = await createHarness(responses);
  try {
    const res = await harness.run();
    assert.equal(res.code, 0, res.stderr);
    assert.match(res.stdout, /2 matching/);
  } finally {
    await harness.cleanup();
  }
});

test('fails with clear messages when repository has zero rulesets and unprotected oci-production', async () => {
  const harness = await createHarness({
    [`repos/${REPO}/rulesets?per_page=100`]: { body: [] },
    [`repos/${REPO}/environments/oci-production`]: {
      body: {
        name: 'oci-production',
        protection_rules: [],
        deployment_branch_policy: null,
      },
    },
    [`repos/${REPO}/environments/oci-production/deployment-branch-policies?per_page=100`]: {
      exitCode: 1,
      stderr: 'gh: Not Found (HTTP 404)',
    },
  });
  try {
    const res = await harness.run();
    assert.equal(res.code, 1);
    assert.match(res.stderr, /No active branch rulesets found/);
    assert.match(res.stderr, /must set custom_branch_policies=true/);
    assert.match(res.stderr, /Unable to query deployment branch policies/);
  } finally {
    await harness.cleanup();
  }
});

test('fails when required ci-gate check or pull_request rule is missing from main ruleset', async () => {
  const responses = makeCompliantResponses();
  responses[`repos/${REPO}/rulesets/101`].body.rules = [
    { type: 'deletion' },
    { type: 'non_fast_forward' },
    {
      type: 'required_status_checks',
      parameters: { required_status_checks: [{ context: 'other-check' }] },
    },
  ];

  const harness = await createHarness(responses);
  try {
    const res = await harness.run();
    assert.equal(res.code, 1);
    assert.match(res.stderr, /Missing 'pull_request' rule/);
    assert.match(res.stderr, /Missing required status check 'ci-gate'/);
  } finally {
    await harness.cleanup();
  }
});

test('honors REQUIRED_CHECK environment override', async () => {
  const responses = makeCompliantResponses();
  responses[`repos/${REPO}/rulesets/101`].body.rules = [
    { type: 'deletion' },
    { type: 'non_fast_forward' },
    { type: 'pull_request', parameters: { required_approving_review_count: 0 } },
    {
      type: 'required_status_checks',
      parameters: {
        strict_required_status_checks_policy: true,
        required_status_checks: [{ context: 'custom-gate', integration_id: 15368 }],
      },
    },
  ];

  const harness = await createHarness(responses);
  try {
    const res = await harness.run({ REQUIRED_CHECK: 'custom-gate' });
    assert.equal(res.code, 0, res.stderr);
    assert.match(res.stdout, /Required status check 'custom-gate' is enforced on main/);
  } finally {
    await harness.cleanup();
  }
});

test('fails when active ruleset excludes main', async () => {
  const responses = makeCompliantResponses();
  responses[`repos/${REPO}/rulesets/101`].body.conditions = {
    ref_name: {
      include: ['~ALL'],
      exclude: ['refs/heads/main'],
    },
  };

  const harness = await createHarness(responses);
  try {
    const res = await harness.run();
    assert.equal(res.code, 1);
    assert.match(res.stderr, /No active branch ruleset targets main/);
  } finally {
    await harness.cleanup();
  }
});

test('fails when oci-production allows extra deployment branch policies beyond main', async () => {
  const responses = makeCompliantResponses();
  responses[`repos/${REPO}/environments/oci-production/deployment-branch-policies?per_page=100`] = {
    body: {
      total_count: 2,
      branch_policies: [
        { id: 501, name: 'main', type: 'branch' },
        { id: 502, name: 'release/*', type: 'branch' },
      ],
    },
  };

  const harness = await createHarness(responses);
  try {
    const res = await harness.run();
    assert.equal(res.code, 1);
    assert.match(res.stderr, /unexpected deployment branch policies.*branch:release\/\*/);
  } finally {
    await harness.cleanup();
  }
});

test('fails fast with exit 2 on invalid REPO without calling gh', async () => {
  const harness = await createHarness(makeCompliantResponses());
  try {
    const res = await harness.run({ REPO: 'not-a-valid-repo' });
    assert.equal(res.code, 2);
    assert.match(res.stderr, /Invalid REPO/);
    assert.deepEqual(await harness.getCalls(), []);
  } finally {
    await harness.cleanup();
  }
});

test('works when invoked from a different working directory', async () => {
  const harness = await createHarness(makeCompliantResponses());
  try {
    const env = {
      ...process.env,
      PATH: `${path.join(harness.sandbox, 'bin')}:${process.env.PATH}`,
      GH_RESPONSES_FILE: path.join(harness.sandbox, 'responses.json'),
      GH_LOG_FILE: harness.logFile,
    };
    const { stdout, stderr } = await execFileAsync('bash', [checkScript], {
      cwd: harness.sandbox,
      env,
    });
    assert.equal(stderr, '');
    assert.match(stdout, /All GitHub protections verified/);
  } finally {
    await harness.cleanup();
  }
});

test('shared helper library contains only read-only helpers and no mutating API calls', async () => {
  const commonLib = await readFile(
    path.join(rootDir, 'ops', 'lib', 'github-protection-common.sh'),
    'utf8',
  );
  assert.doesNotMatch(commonLib, /\bgh_write_json\b/);
  assert.doesNotMatch(commonLib, /\bgh_delete\b/);
  assert.doesNotMatch(commonLib, /--method\s+(PUT|POST|PATCH|DELETE)\b/);
});

test('fails when required status check has wrong or null integration_id and honors REQUIRED_CHECK_INTEGRATION_ID', async () => {
  const responses = makeCompliantResponses();
  responses[`repos/${REPO}/rulesets/101`].body.rules[3].parameters.required_status_checks = [
    { context: 'ci-gate', integration_id: 99999 },
  ];

  const harness = await createHarness(responses);
  try {
    const failed = await harness.run();
    assert.equal(failed.code, 1);
    assert.match(
      failed.stderr,
      /Missing required status check 'ci-gate' on active ruleset targeting main \(expected integration_id=15368\)/,
    );

    const allowed = await harness.run({ REQUIRED_CHECK_INTEGRATION_ID: '99999' });
    assert.equal(allowed.code, 0, allowed.stderr);
    assert.match(allowed.stdout, /integration_id=99999/);
  } finally {
    await harness.cleanup();
  }
});

test('fails when an active ruleset targeting main has unexpected bypass_actors', async () => {
  const responses = makeCompliantResponses();
  responses[`repos/${REPO}/rulesets/101`].body.bypass_actors = [
    { actor_id: 5, actor_type: 'RepositoryRole', bypass_mode: 'always' },
  ];

  const harness = await createHarness(responses);
  try {
    const res = await harness.run();
    assert.equal(res.code, 1);
    assert.match(res.stderr, /Unexpected bypass actors.*ruleset 101 \(RepositoryRole:5:always\)/);
  } finally {
    await harness.cleanup();
  }
});

test('allows matching admin bypass actor via ALLOW_ADMIN_BYPASS_MODE and rejects mismatches or extra actors', async () => {
  const responses = makeCompliantResponses();
  responses[`repos/${REPO}/rulesets/101`].body.bypass_actors = [
    { actor_id: 5, actor_type: 'RepositoryRole', bypass_mode: 'pull_request' },
  ];

  const harness = await createHarness(responses);
  try {
    const allowed = await harness.run({ ALLOW_ADMIN_BYPASS_MODE: 'pull_request' });
    assert.equal(allowed.code, 0, allowed.stderr);
    assert.match(allowed.stdout, /allowed: RepositoryRole:5:pull_request/);

    const wrongMode = await harness.run({ ALLOW_ADMIN_BYPASS_MODE: 'always' });
    assert.equal(wrongMode.code, 1);
    assert.match(wrongMode.stderr, /Unexpected bypass actors.*RepositoryRole:5:pull_request/);
  } finally {
    await harness.cleanup();
  }

  const extraActorResponses = makeCompliantResponses();
  extraActorResponses[`repos/${REPO}/rulesets/101`].body.bypass_actors = [
    { actor_id: 5, actor_type: 'RepositoryRole', bypass_mode: 'always' },
    { actor_id: 77, actor_type: 'Integration', bypass_mode: 'always' },
  ];

  const extraHarness = await createHarness(extraActorResponses);
  try {
    const failed = await extraHarness.run({ ALLOW_ADMIN_BYPASS_MODE: 'always' });
    assert.equal(failed.code, 1);
    assert.match(failed.stderr, /Unexpected bypass actors.*Integration:77:always/);
  } finally {
    await extraHarness.cleanup();
  }
});

test('audits environment can_admins_bypass, prevent_self_review, and required_reviewers when opt-in flags are enabled', async () => {
  const weakResponses = makeCompliantResponses();
  weakResponses[`repos/${REPO}/environments/oci-production`].body.can_admins_bypass = true;

  const weakHarness = await createHarness(weakResponses);
  try {
    const defaultRun = await weakHarness.run();
    assert.equal(defaultRun.code, 0, defaultRun.stderr);

    const strictRun = await weakHarness.run({
      REQUIRE_ENV_NO_ADMIN_BYPASS: 'true',
      REQUIRE_ENV_PREVENT_SELF_REVIEW: 'true',
      REQUIRE_ENV_REVIEWERS: 'true',
    });
    assert.equal(strictRun.code, 1);
    assert.match(strictRun.stderr, /must set can_admins_bypass=false/);
    assert.match(strictRun.stderr, /must set prevent_self_review=true/);
    assert.match(strictRun.stderr, /must configure at least one required reviewer/);
  } finally {
    await weakHarness.cleanup();
  }

  const hardenedResponses = makeCompliantResponses();
  hardenedResponses[`repos/${REPO}/environments/oci-production`].body = {
    name: 'oci-production',
    can_admins_bypass: false,
    protection_rules: [
      { type: 'branch_policy' },
      {
        type: 'required_reviewers',
        prevent_self_review: true,
        reviewers: [{ type: 'User', reviewer: { id: 12345, login: 'maintainer' } }],
      },
    ],
    deployment_branch_policy: {
      protected_branches: false,
      custom_branch_policies: true,
    },
  };

  const hardenedHarness = await createHarness(hardenedResponses);
  try {
    const strictPass = await hardenedHarness.run({
      REQUIRE_ENV_NO_ADMIN_BYPASS: 'true',
      REQUIRE_ENV_PREVENT_SELF_REVIEW: 'true',
      REQUIRE_ENV_REVIEWERS: 'true',
    });
    assert.equal(strictPass.code, 0, strictPass.stderr);
    assert.match(strictPass.stdout, /disables admin bypass/);
    assert.match(strictPass.stdout, /prevents self-review/);
    assert.match(strictPass.stdout, /requires deployment reviewers \(1 configured\)/);
  } finally {
    await hardenedHarness.cleanup();
  }
});

test('fails when strict_required_status_checks_policy is disabled or omitted and honors REQUIRE_STRICT_STATUS_CHECKS=false', async () => {
  const responses = makeCompliantResponses();
  responses[
    `repos/${REPO}/rulesets/101`
  ].body.rules[3].parameters.strict_required_status_checks_policy = false;

  const harness = await createHarness(responses);
  try {
    const failed = await harness.run();
    assert.equal(failed.code, 1);
    assert.match(
      failed.stderr,
      /Strict required status checks policy \(strict_required_status_checks_policy=true\) is not enabled/,
    );

    const optOut = await harness.run({ REQUIRE_STRICT_STATUS_CHECKS: 'false' });
    assert.equal(optOut.code, 0, optOut.stderr);
    assert.match(optOut.stdout, /All GitHub protections verified/);
  } finally {
    await harness.cleanup();
  }
});

test('fails when legacy or extra required status checks remain alongside ci-gate', async () => {
  const responses = makeCompliantResponses();
  responses[`repos/${REPO}/rulesets/101`].body.rules[3].parameters.required_status_checks = [
    { context: 'ci-gate', integration_id: 15368 },
    { context: 'verify (22)' },
    { context: 'browser-tour', integration_id: 15368 },
  ];

  const harness = await createHarness(responses);
  try {
    const res = await harness.run();
    assert.equal(res.code, 1);
    assert.match(
      res.stderr,
      /Unexpected required status checks on active ruleset\(s\) targeting main: ruleset 101 \(verify \(22\), browser-tour \(integration_id=15368\)\)/,
    );
  } finally {
    await harness.cleanup();
  }
});

test('fails fast with exit 2 on invalid REQUIRED_CHECK_INTEGRATION_ID, REQUIRE_STRICT_STATUS_CHECKS, ALLOW_ADMIN_BYPASS_MODE, or env audit flags', async () => {
  const harness = await createHarness(makeCompliantResponses());
  try {
    const badId = await harness.run({ REQUIRED_CHECK_INTEGRATION_ID: 'not-a-number' });
    assert.equal(badId.code, 2);
    assert.match(badId.stderr, /Invalid REQUIRED_CHECK_INTEGRATION_ID/);

    const badStrict = await harness.run({ REQUIRE_STRICT_STATUS_CHECKS: 'maybe' });
    assert.equal(badStrict.code, 2);
    assert.match(badStrict.stderr, /Invalid REQUIRE_STRICT_STATUS_CHECKS/);

    const badBypass = await harness.run({ ALLOW_ADMIN_BYPASS_MODE: 'sometimes' });
    assert.equal(badBypass.code, 2);
    assert.match(badBypass.stderr, /Invalid ALLOW_ADMIN_BYPASS_MODE/);

    const badEnvFlag = await harness.run({ REQUIRE_ENV_REVIEWERS: 'yes' });
    assert.equal(badEnvFlag.code, 2);
    assert.match(badEnvFlag.stderr, /Invalid REQUIRE_ENV_REVIEWERS/);

    assert.deepEqual(await harness.getCalls(), []);
  } finally {
    await harness.cleanup();
  }
});
