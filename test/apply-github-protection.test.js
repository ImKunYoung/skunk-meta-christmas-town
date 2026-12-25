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
const applyScript = path.join(rootDir, 'ops', 'apply-github-protection.sh');

const REPO = 'ImKunYoung/skunk-meta-christmas-town';

function makeDriftedState() {
  return {
    rulesets: [
      {
        id: 30276954,
        name: 'protect-main',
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
            parameters: {
              required_approving_review_count: 0,
              dismiss_stale_reviews_on_push: false,
              require_code_owner_review: false,
              require_last_push_approval: false,
              required_review_thread_resolution: false,
            },
          },
          {
            type: 'required_status_checks',
            parameters: {
              strict_required_status_checks_policy: false,
              do_not_enforce_on_create: false,
              required_status_checks: [{ context: 'verify (22)' }, { context: 'browser-tour' }],
            },
          },
        ],
      },
    ],
    environment: {
      name: 'oci-production',
      protection_rules: [],
      deployment_branch_policy: null,
    },
    branchPolicies: [],
  };
}

function makeCompliantState() {
  return {
    rulesets: [
      {
        id: 30276954,
        name: 'protect-main',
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
            parameters: {
              required_approving_review_count: 0,
              dismiss_stale_reviews_on_push: false,
              require_code_owner_review: false,
              require_last_push_approval: false,
              required_review_thread_resolution: false,
            },
          },
          {
            type: 'required_status_checks',
            parameters: {
              strict_required_status_checks_policy: true,
              do_not_enforce_on_create: false,
              required_status_checks: [{ context: 'ci-gate', integration_id: 15368 }],
            },
          },
        ],
      },
    ],
    environment: {
      name: 'oci-production',
      protection_rules: [{ type: 'branch_policy' }],
      deployment_branch_policy: {
        protected_branches: false,
        custom_branch_policies: true,
      },
    },
    branchPolicies: [{ id: 501, name: 'main', type: 'branch' }],
  };
}

async function createHarness(initialState) {
  const sandbox = await mkdtemp(path.join(tmpdir(), 'coco-apply-protection-test-'));
  const binDir = path.join(sandbox, 'bin');
  const stateFile = path.join(sandbox, 'state.json');
  const logFile = path.join(sandbox, 'gh-calls.log');

  await mkdir(binDir, { recursive: true });
  await writeFile(stateFile, JSON.stringify(initialState), 'utf8');

  const ghStub = `#!/usr/bin/env node
const fs = require('node:fs');
const args = process.argv.slice(2);
if (args[0] !== 'api') {
  console.error('Unexpected gh subcommand:', args[0]);
  process.exit(1);
}
const methodIdx = args.indexOf('--method');
const method = methodIdx !== -1 ? args[methodIdx + 1] : 'GET';
const hasInput = args.includes('--input');
let endpoint = '';
for (let i = 1; i < args.length; i++) {
  if (args[i] === '--method' || args[i] === '-H' || args[i] === '--input') {
    i++;
    continue;
  }
  endpoint = args[i];
}
let body = null;
if (hasInput) {
  const raw = fs.readFileSync(0, 'utf8').trim();
  body = raw ? JSON.parse(raw) : null;
}
fs.appendFileSync(process.env.GH_LOG_FILE, JSON.stringify({ method, endpoint, body }) + '\\n');

const state = JSON.parse(fs.readFileSync(process.env.GH_STATE_FILE, 'utf8'));
const cleanEndpoint = endpoint.split('?')[0];

function save() {
  fs.writeFileSync(process.env.GH_STATE_FILE, JSON.stringify(state), 'utf8');
}

const rulesetsListRe = /^repos\\/[^/]+\\/[^/]+\\/rulesets$/;
const rulesetItemRe = /^repos\\/[^/]+\\/[^/]+\\/rulesets\\/(\\d+)$/;
const envRe = /^repos\\/[^/]+\\/[^/]+\\/environments\\/([^/]+)$/;
const policiesListRe = /^repos\\/[^/]+\\/[^/]+\\/environments\\/([^/]+)\\/deployment-branch-policies$/;
const policyItemRe = /^repos\\/[^/]+\\/[^/]+\\/environments\\/([^/]+)\\/deployment-branch-policies\\/(\\d+)$/;

if (rulesetsListRe.test(cleanEndpoint)) {
  if (method === 'GET') {
    const summary = state.rulesets.map(({ id, name, target, enforcement }) => ({
      id,
      name,
      target,
      enforcement,
    }));
    process.stdout.write(JSON.stringify(summary));
    process.exit(0);
  }
  if (method === 'POST') {
    const nextId = state.rulesets.reduce((max, r) => Math.max(max, r.id), 100) + 1;
    const created = { id: nextId, ...body };
    state.rulesets.push(created);
    save();
    process.stdout.write(JSON.stringify(created));
    process.exit(0);
  }
}

const rulesetMatch = cleanEndpoint.match(rulesetItemRe);
if (rulesetMatch) {
  const id = Number(rulesetMatch[1]);
  const idx = state.rulesets.findIndex((r) => r.id === id);
  if (method === 'GET') {
    if (idx === -1) {
      console.error('gh: Not Found (HTTP 404)');
      process.exit(1);
    }
    process.stdout.write(JSON.stringify(state.rulesets[idx]));
    process.exit(0);
  }
  if (method === 'PUT') {
    if (idx === -1) {
      console.error('gh: Not Found (HTTP 404)');
      process.exit(1);
    }
    state.rulesets[idx] = { id, ...body };
    save();
    process.stdout.write(JSON.stringify(state.rulesets[idx]));
    process.exit(0);
  }
}

const envMatch = cleanEndpoint.match(envRe);
if (envMatch) {
  if (method === 'GET') {
    if (!state.environment) {
      console.error('gh: Not Found (HTTP 404)');
      process.exit(1);
    }
    process.stdout.write(JSON.stringify(state.environment));
    process.exit(0);
  }
  if (method === 'PUT') {
    state.environment = {
      name: envMatch[1],
      protection_rules: [{ type: 'branch_policy' }],
      ...body,
    };
    save();
    process.stdout.write(JSON.stringify(state.environment));
    process.exit(0);
  }
}

const policiesListMatch = cleanEndpoint.match(policiesListRe);
if (policiesListMatch) {
  if (method === 'GET') {
    if (!state.environment?.deployment_branch_policy?.custom_branch_policies) {
      console.error('gh: Not Found (HTTP 404)');
      process.exit(1);
    }
    process.stdout.write(
      JSON.stringify({
        total_count: state.branchPolicies.length,
        branch_policies: state.branchPolicies,
      }),
    );
    process.exit(0);
  }
  if (method === 'POST') {
    const nextId = state.branchPolicies.reduce((max, p) => Math.max(max, p.id), 500) + 1;
    const created = { id: nextId, ...body };
    state.branchPolicies.push(created);
    save();
    process.stdout.write(JSON.stringify(created));
    process.exit(0);
  }
}

const policyItemMatch = cleanEndpoint.match(policyItemRe);
if (policyItemMatch && method === 'DELETE') {
  const id = Number(policyItemMatch[2]);
  const idx = state.branchPolicies.findIndex((p) => p.id === id);
  if (idx === -1) {
    console.error('gh: Not Found (HTTP 404)');
    process.exit(1);
  }
  state.branchPolicies.splice(idx, 1);
  save();
  process.exit(0);
}

console.error('Unhandled mock request:', method, endpoint);
process.exit(1);
`;

  const ghPath = path.join(binDir, 'gh');
  await writeFile(ghPath, ghStub, 'utf8');
  await chmod(ghPath, 0o755);

  return {
    sandbox,
    async run(cliArgs = [], envOverrides = {}) {
      const env = {
        ...process.env,
        PATH: `${binDir}:${process.env.PATH}`,
        GH_STATE_FILE: stateFile,
        GH_LOG_FILE: logFile,
        ...envOverrides,
      };
      try {
        const { stdout, stderr } = await execFileAsync('bash', [applyScript, ...cliArgs], { env });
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
    async getState() {
      return JSON.parse(await readFile(stateFile, 'utf8'));
    },
    async cleanup() {
      await rm(sandbox, { recursive: true, force: true });
    },
  };
}

test('dry-run previews updates for drifted ruleset 30276954 and null oci-production policy without mutating', async () => {
  const harness = await createHarness(makeDriftedState());
  try {
    const res = await harness.run(['--dry-run']);
    assert.equal(res.code, 0, res.stderr);
    assert.match(
      res.stdout,
      /\[DRY-RUN\] PUT repos\/ImKunYoung\/skunk-meta-christmas-town\/rulesets\/30276954/,
    );
    assert.match(res.stdout, /"context": "ci-gate"/);
    assert.match(res.stdout, /"strict_required_status_checks_policy": true/);
    assert.match(
      res.stdout,
      /\[DRY-RUN\] PUT repos\/ImKunYoung\/skunk-meta-christmas-town\/environments\/oci-production/,
    );
    assert.match(
      res.stdout,
      /\[DRY-RUN\] POST repos\/ImKunYoung\/skunk-meta-christmas-town\/environments\/oci-production\/deployment-branch-policies/,
    );
    assert.match(res.stdout, /Dry run complete.*no changes were applied/);

    const calls = await harness.getCalls();
    for (const call of calls) {
      assert.equal(
        call.method,
        'GET',
        `Expected only GET calls in dry-run, saw ${call.method} ${call.endpoint}`,
      );
    }
  } finally {
    await harness.cleanup();
  }
});

test('updates ruleset 30276954 in place, locks oci-production to main, and passes verification', async () => {
  const harness = await createHarness(makeDriftedState());
  try {
    const res = await harness.run();
    assert.equal(res.code, 0, res.stderr);
    assert.match(res.stdout, /All GitHub protections verified/);
    assert.match(res.stdout, /GitHub protections applied/);

    const calls = await harness.getCalls();
    const writes = calls.filter((c) => c.method !== 'GET');
    assert.equal(writes.length, 3);
    assert.equal(writes[0].method, 'PUT');
    assert.equal(writes[0].endpoint, `repos/${REPO}/rulesets/30276954`);
    assert.deepEqual(writes[0].body.bypass_actors, []);
    assert.equal(writes[0].body.rules[2].parameters.required_approving_review_count, 0);
    assert.equal(writes[0].body.rules[3].parameters.strict_required_status_checks_policy, true);
    assert.deepEqual(writes[0].body.rules[3].parameters.required_status_checks, [
      { context: 'ci-gate', integration_id: 15368 },
    ]);

    assert.equal(writes[1].method, 'PUT');
    assert.equal(writes[1].endpoint, `repos/${REPO}/environments/oci-production`);
    assert.deepEqual(writes[1].body, {
      deployment_branch_policy: {
        protected_branches: false,
        custom_branch_policies: true,
      },
    });

    assert.equal(writes[2].method, 'POST');
    assert.equal(
      writes[2].endpoint,
      `repos/${REPO}/environments/oci-production/deployment-branch-policies`,
    );
    assert.deepEqual(writes[2].body, { name: 'main', type: 'branch' });

    const finalState = await harness.getState();
    assert.equal(finalState.rulesets.length, 1);
    assert.equal(finalState.branchPolicies.length, 1);
    assert.equal(finalState.branchPolicies[0].name, 'main');
  } finally {
    await harness.cleanup();
  }
});

test('is idempotent when ruleset and oci-production protections are already compliant', async () => {
  const harness = await createHarness(makeCompliantState());
  try {
    const res = await harness.run();
    assert.equal(res.code, 0, res.stderr);
    assert.match(res.stdout, /already matches desired configuration; no update needed/);
    assert.match(
      res.stdout,
      /already enforces custom deployment branch policies; no update needed/,
    );
    assert.match(res.stdout, /already restrict deployments exclusively to 'main'/);
    assert.match(res.stdout, /All GitHub protections verified/);

    const calls = await harness.getCalls();
    const writes = calls.filter((c) => c.method !== 'GET');
    assert.deepEqual(writes, []);
  } finally {
    await harness.cleanup();
  }
});

test('reconciles branch policies by adding main and removing unexpected branch and tag policies', async () => {
  const state = makeCompliantState();
  state.branchPolicies = [
    { id: 601, name: 'release/*', type: 'branch' },
    { id: 602, name: 'v*', type: 'tag' },
  ];

  const harness = await createHarness(state);
  try {
    const res = await harness.run();
    assert.equal(res.code, 0, res.stderr);
    assert.match(res.stdout, /All GitHub protections verified/);

    const calls = await harness.getCalls();
    const writes = calls.filter((c) => c.method !== 'GET');
    assert.deepEqual(
      writes.map((w) => `${w.method} ${w.endpoint}`),
      [
        `POST repos/${REPO}/environments/oci-production/deployment-branch-policies`,
        `DELETE repos/${REPO}/environments/oci-production/deployment-branch-policies/601`,
        `DELETE repos/${REPO}/environments/oci-production/deployment-branch-policies/602`,
      ],
    );

    const finalState = await harness.getState();
    assert.equal(finalState.branchPolicies.length, 1);
    assert.equal(finalState.branchPolicies[0].name, 'main');
    assert.equal(finalState.branchPolicies[0].type, 'branch');
  } finally {
    await harness.cleanup();
  }
});

test('creates a new ruleset via POST when no matching branch ruleset exists', async () => {
  const state = makeCompliantState();
  state.rulesets = [];

  const harness = await createHarness(state);
  try {
    const res = await harness.run();
    assert.equal(res.code, 0, res.stderr);
    assert.match(res.stdout, /All GitHub protections verified/);

    const calls = await harness.getCalls();
    const postRuleset = calls.find(
      (c) => c.method === 'POST' && c.endpoint === `repos/${REPO}/rulesets`,
    );
    assert.ok(postRuleset, 'Expected POST to create new ruleset');
    assert.equal(postRuleset.body.name, 'protect-main');
    assert.equal(postRuleset.body.rules[3].parameters.strict_required_status_checks_policy, true);
    assert.deepEqual(postRuleset.body.rules[3].parameters.required_status_checks, [
      { context: 'ci-gate', integration_id: 15368 },
    ]);
  } finally {
    await harness.cleanup();
  }
});

test('supports opt-in admin bypass, required approvals, strict checks, and environment reviewer flags', async () => {
  const harness = await createHarness(makeDriftedState());
  try {
    const res = await harness.run([
      '--dry-run',
      '--required-approvals',
      '1',
      '--strict-status-checks',
      '--admin-bypass',
      'pull_request',
      '--env-reviewer-user-id',
      '12345',
      '--no-env-admin-bypass',
      '--prevent-self-review',
    ]);
    assert.equal(res.code, 0, res.stderr);
    assert.match(res.stdout, /"actor_id": 5/);
    assert.match(res.stdout, /"bypass_mode": "pull_request"/);
    assert.match(res.stdout, /"required_approving_review_count": 1/);
    assert.match(res.stdout, /"strict_required_status_checks_policy": true/);
    assert.match(res.stdout, /"type": "User"/);
    assert.match(res.stdout, /"id": 12345/);
    assert.match(res.stdout, /"can_admins_bypass": false/);
    assert.match(res.stdout, /"prevent_self_review": true/);
  } finally {
    await harness.cleanup();
  }
});

test('supports --no-strict-status-checks opt-out and forwards REQUIRE_STRICT_STATUS_CHECKS=false to verification', async () => {
  const harness = await createHarness(makeDriftedState());
  try {
    const dryRun = await harness.run(['--dry-run', '--no-strict-status-checks']);
    assert.equal(dryRun.code, 0, dryRun.stderr);
    assert.match(dryRun.stdout, /"strict_required_status_checks_policy": false/);

    const live = await harness.run(['--no-strict-status-checks']);
    assert.equal(live.code, 0, live.stderr);
    assert.match(live.stdout, /All GitHub protections verified/);

    const finalState = await harness.getState();
    assert.equal(
      finalState.rulesets[0].rules[3].parameters.strict_required_status_checks_policy,
      false,
    );
  } finally {
    await harness.cleanup();
  }
});

test('reconciles non-strict ruleset drift back to strict_required_status_checks_policy=true by default', async () => {
  const state = makeCompliantState();
  state.rulesets[0].rules[3].parameters.strict_required_status_checks_policy = false;

  const harness = await createHarness(state);
  try {
    const res = await harness.run();
    assert.equal(res.code, 0, res.stderr);
    assert.match(res.stdout, /Strict required status checks policy/);
    assert.match(res.stdout, /All GitHub protections verified/);

    const calls = await harness.getCalls();
    const putRuleset = calls.find(
      (c) => c.method === 'PUT' && c.endpoint === `repos/${REPO}/rulesets/30276954`,
    );
    assert.ok(putRuleset, 'Expected PUT to enable strict_required_status_checks_policy');
    assert.equal(putRuleset.body.rules[3].parameters.strict_required_status_checks_policy, true);
  } finally {
    await harness.cleanup();
  }
});

test('fails fast with exit 2 on invalid arguments without calling gh or leaking tokens', async () => {
  const harness = await createHarness(makeDriftedState());
  const fakeToken = 'github_pat_TEST_SECRET_DO_NOT_PRINT';
  try {
    const invalidRepo = await harness.run(['--repo', 'invalid-repo'], { GH_TOKEN: fakeToken });
    assert.equal(invalidRepo.code, 2);
    assert.match(invalidRepo.stderr, /Invalid REPO/);
    assert.doesNotMatch(invalidRepo.stdout + invalidRepo.stderr, new RegExp(fakeToken));
    assert.deepEqual(await harness.getCalls(), []);

    const invalidBypass = await harness.run(['--admin-bypass', 'invalid'], { GH_TOKEN: fakeToken });
    assert.equal(invalidBypass.code, 2);
    assert.match(invalidBypass.stderr, /Invalid --admin-bypass mode/);
    assert.doesNotMatch(invalidBypass.stdout + invalidBypass.stderr, new RegExp(fakeToken));

    const invalidIntegrationId = await harness.run(['--required-check-integration-id', '0'], {
      GH_TOKEN: fakeToken,
    });
    assert.equal(invalidIntegrationId.code, 2);
    assert.match(invalidIntegrationId.stderr, /Invalid REQUIRED_CHECK_INTEGRATION_ID/);
    assert.doesNotMatch(
      invalidIntegrationId.stdout + invalidIntegrationId.stderr,
      new RegExp(fakeToken),
    );
    assert.deepEqual(await harness.getCalls(), []);
  } finally {
    await harness.cleanup();
  }
});

test('works when invoked from a different working directory and matches renamed ruleset by branch target', async () => {
  const state = makeDriftedState();
  state.rulesets[0].name = 'legacy-main-protection';
  state.rulesets[0].conditions = {
    ref_name: {
      include: ['~DEFAULT_BRANCH'],
      exclude: [],
    },
  };

  const harness = await createHarness(state);
  try {
    const env = {
      ...process.env,
      PATH: `${path.join(harness.sandbox, 'bin')}:${process.env.PATH}`,
      GH_STATE_FILE: path.join(harness.sandbox, 'state.json'),
      GH_LOG_FILE: path.join(harness.sandbox, 'gh-calls.log'),
    };
    const { stdout, stderr } = await execFileAsync('bash', [applyScript], {
      cwd: harness.sandbox,
      env,
    });
    assert.equal(stderr, '');
    assert.match(stdout, /All GitHub protections verified/);
    assert.match(stdout, /GitHub protections applied/);

    const calls = await harness.getCalls();
    const putRuleset = calls.find(
      (c) => c.method === 'PUT' && c.endpoint === `repos/${REPO}/rulesets/30276954`,
    );
    assert.ok(putRuleset, 'Expected PUT to update existing ruleset matched by target branch');
  } finally {
    await harness.cleanup();
  }
});

test('reconciles ruleset drift when ci-gate has null or mismatched integration_id and honors --required-check-integration-id', async () => {
  const state = makeCompliantState();
  state.rulesets[0].rules[3].parameters.required_status_checks = [
    { context: 'ci-gate', integration_id: null },
  ];

  const harness = await createHarness(state);
  try {
    const res = await harness.run();
    assert.equal(res.code, 0, res.stderr);
    assert.match(res.stdout, /All GitHub protections verified/);

    const calls = await harness.getCalls();
    const putRuleset = calls.find(
      (c) => c.method === 'PUT' && c.endpoint === `repos/${REPO}/rulesets/30276954`,
    );
    assert.ok(putRuleset, 'Expected PUT to pin null integration_id to 15368');
    assert.deepEqual(putRuleset.body.rules[3].parameters.required_status_checks, [
      { context: 'ci-gate', integration_id: 15368 },
    ]);

    const customRes = await harness.run(['--required-check-integration-id', '42424']);
    assert.equal(customRes.code, 0, customRes.stderr);
    assert.match(customRes.stdout, /integration_id=42424/);

    const finalState = await harness.getState();
    assert.deepEqual(finalState.rulesets[0].rules[3].parameters.required_status_checks, [
      { context: 'ci-gate', integration_id: 42424 },
    ]);
  } finally {
    await harness.cleanup();
  }
});

test('preserves existing environment reviewers, can_admins_bypass, and prevent_self_review during partial updates', async () => {
  const state = makeCompliantState();
  state.environment = {
    name: 'oci-production',
    can_admins_bypass: true,
    protection_rules: [
      { type: 'branch_policy' },
      {
        type: 'required_reviewers',
        prevent_self_review: true,
        reviewers: [
          { type: 'User', reviewer: { id: 12345, login: 'maintainer' } },
          { type: 'Team', reviewer: { id: 67890, slug: 'release-ops' } },
        ],
      },
    ],
    deployment_branch_policy: {
      protected_branches: false,
      custom_branch_policies: true,
    },
  };

  const harness = await createHarness(state);
  try {
    const dryRunRes = await harness.run(['--dry-run', '--no-env-admin-bypass']);
    assert.equal(dryRunRes.code, 0, dryRunRes.stderr);
    assert.match(dryRunRes.stdout, /"can_admins_bypass": false/);
    assert.match(dryRunRes.stdout, /"prevent_self_review": true/);
    assert.match(dryRunRes.stdout, /"id": 12345/);
    assert.match(dryRunRes.stdout, /"id": 67890/);

    const liveNoBypass = await harness.run(['--no-env-admin-bypass']);
    assert.equal(liveNoBypass.code, 0, liveNoBypass.stderr);
    assert.match(liveNoBypass.stdout, /disables admin bypass/);

    const calls = await harness.getCalls();
    const envPuts = calls.filter(
      (c) => c.method === 'PUT' && c.endpoint === `repos/${REPO}/environments/oci-production`,
    );
    assert.equal(envPuts.length, 1);
    assert.deepEqual(envPuts[0].body, {
      deployment_branch_policy: {
        protected_branches: false,
        custom_branch_policies: true,
      },
      reviewers: [
        { type: 'Team', id: 67890 },
        { type: 'User', id: 12345 },
      ],
      can_admins_bypass: false,
      prevent_self_review: true,
    });

    const livePreventSelf = await harness.run(['--prevent-self-review']);
    assert.equal(livePreventSelf.code, 0, livePreventSelf.stderr);
    assert.match(livePreventSelf.stdout, /prevents self-review/);

    const callsAfter = await harness.getCalls();
    const allEnvPuts = callsAfter.filter(
      (c) => c.method === 'PUT' && c.endpoint === `repos/${REPO}/environments/oci-production`,
    );
    assert.equal(allEnvPuts.length, 2);
    assert.deepEqual(allEnvPuts[1].body, {
      deployment_branch_policy: {
        protected_branches: false,
        custom_branch_policies: true,
      },
      reviewers: [
        { type: 'Team', id: 67890 },
        { type: 'User', id: 12345 },
      ],
      can_admins_bypass: false,
      prevent_self_review: true,
    });
  } finally {
    await harness.cleanup();
  }
});

test('creates missing environment cleanly when GET returns 404 and forwards admin bypass mode to verification', async () => {
  const state = makeDriftedState();
  state.environment = null;

  const harness = await createHarness(state);
  try {
    const res = await harness.run(['--admin-bypass', 'pull_request']);
    assert.equal(res.code, 0, res.stderr);
    assert.match(res.stdout, /allowed: RepositoryRole:5:pull_request/);
    assert.match(res.stdout, /All GitHub protections verified/);

    const calls = await harness.getCalls();
    const envPut = calls.find(
      (c) => c.method === 'PUT' && c.endpoint === `repos/${REPO}/environments/oci-production`,
    );
    assert.ok(envPut, 'Expected PUT to create missing environment');
    assert.deepEqual(envPut.body, {
      deployment_branch_policy: {
        protected_branches: false,
        custom_branch_policies: true,
      },
    });
  } finally {
    await harness.cleanup();
  }
});
