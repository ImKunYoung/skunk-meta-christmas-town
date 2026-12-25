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
const workflowPath = path.join(rootDir, '.github', 'workflows', 'protection-drift-check.yml');
const cocoWorkflowPath = path.join(rootDir, '.github', 'workflows', 'coco.yml');
const runbookPath = path.join(rootDir, 'ops', 'github-protection-runbook.md');
const REPO = 'ImKunYoung/skunk-meta-christmas-town';

function extractVerificationScript(workflow) {
  const match = workflow.match(/^\s+run:\s*\|\n([\s\S]+)$/m);
  assert.ok(match, 'Expected a multiline run: | script in protection-drift-check.yml');
  const lines = match[1].split('\n');
  const nonEmpty = lines.filter((line) => line.trim().length > 0);
  const indent = Math.min(...nonEmpty.map((line) => line.match(/^\s*/)[0].length));
  return lines.map((line) => line.slice(indent)).join('\n');
}

function makeCompliantResponses() {
  return {
    [`repos/${REPO}/rulesets?per_page=100`]: {
      body: [{ id: 30276954, name: 'protect-main', target: 'branch', enforcement: 'active' }],
    },
    [`repos/${REPO}/rulesets/30276954`]: {
      body: {
        id: 30276954,
        name: 'protect-main',
        target: 'branch',
        enforcement: 'active',
        bypass_actors: [],
        conditions: { ref_name: { include: ['refs/heads/main'], exclude: [] } },
        rules: [
          { type: 'deletion' },
          { type: 'non_fast_forward' },
          { type: 'pull_request', parameters: { required_approving_review_count: 0 } },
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
        deployment_branch_policy: { protected_branches: false, custom_branch_policies: true },
      },
    },
    [`repos/${REPO}/environments/oci-production/deployment-branch-policies?per_page=100`]: {
      body: {
        total_count: 1,
        branch_policies: [{ id: 501, name: 'main', type: 'branch' }],
      },
    },
  };
}

async function runWorkflowStep({ responses = {}, ghToken = '' }) {
  const workflow = await readFile(workflowPath, 'utf8');
  const script = extractVerificationScript(workflow);
  const sandbox = await mkdtemp(path.join(tmpdir(), 'coco-drift-workflow-test-'));
  const binDir = path.join(sandbox, 'bin');
  const responsesFile = path.join(sandbox, 'responses.json');
  const summaryFile = path.join(sandbox, 'step-summary.md');

  await mkdir(binDir, { recursive: true });
  await writeFile(responsesFile, JSON.stringify(responses), 'utf8');
  await writeFile(summaryFile, '', 'utf8');

  const ghStub = `#!/usr/bin/env node
const fs = require('node:fs');
const args = process.argv.slice(2);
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

  try {
    const env = {
      ...process.env,
      PATH: `${binDir}:${process.env.PATH}`,
      GH_RESPONSES_FILE: responsesFile,
      GH_TOKEN: ghToken,
      REPO,
      GITHUB_STEP_SUMMARY: summaryFile,
    };
    let code = 0;
    let stdout = '';
    let stderr = '';
    try {
      const result = await execFileAsync('bash', ['-c', script], { cwd: rootDir, env });
      stdout = result.stdout;
      stderr = result.stderr;
    } catch (err) {
      code = err.code ?? 1;
      stdout = err.stdout ?? '';
      stderr = err.stderr ?? '';
    }
    const summary = await readFile(summaryFile, 'utf8');
    return { code, stdout, stderr, summary };
  } finally {
    await rm(sandbox, { recursive: true, force: true });
  }
}

test('protection-drift-check workflow defines required triggers, read-only permissions, and pinned actions', async () => {
  const [workflow, cocoWorkflow] = await Promise.all([
    readFile(workflowPath, 'utf8'),
    readFile(cocoWorkflowPath, 'utf8'),
  ]);

  assert.match(workflow, /^\s*schedule:\s*$/m);
  assert.match(workflow, /^\s*-\s+cron:\s+'[^']+'\s*$/m);
  assert.match(workflow, /^\s*workflow_dispatch:\s*$/m);
  assert.match(workflow, /^\s*push:\s*$/m);
  assert.match(workflow, /^\s*branches:\s*\[main\]\s*$/m);
  assert.match(workflow, /^\s*-\s+'\.github\/workflows\/\*\*'\s*$/m);
  assert.match(workflow, /^\s*-\s+'ops\/\*\*'\s*$/m);

  assert.match(workflow, /^permissions:\n\s+contents:\s*read\s*$/m);
  assert.match(workflow, /^\s+timeout-minutes:\s+\d+\s*$/m);
  assert.doesNotMatch(workflow, /:\s*write\b/);
  assert.doesNotMatch(workflow, /continue-on-error\s*:/);

  const usesMatches = [...workflow.matchAll(/^\s*-\s*uses:\s*([^\s#]+)/gm)];
  assert.ok(usesMatches.length > 0, 'Expected at least one action step');
  for (const [, actionRef] of usesMatches) {
    assert.match(
      actionRef,
      /^[^@]+@[0-9a-f]{40}$/,
      `Action must be pinned to a full 40-char commit SHA: ${actionRef}`,
    );
  }

  const cocoCheckout = cocoWorkflow.match(/actions\/checkout@[0-9a-f]{40}/);
  assert.ok(cocoCheckout, 'Expected pinned actions/checkout in coco.yml');
  assert.ok(
    workflow.includes(cocoCheckout[0]),
    `Expected workflow to pin ${cocoCheckout[0]} matching coco.yml`,
  );

  assert.match(workflow, /GH_TOKEN:\s*\$\{\{\s*secrets\.PROTECTION_AUDIT_TOKEN\s*\}\}/);
  assert.match(workflow, /GITHUB_STEP_SUMMARY/);
  assert.match(workflow, /ops\/github-protection-runbook\.md/);
  assert.match(workflow, /\.\/ops\/check-github-protection\.sh/);
});

test('workflow step exits 1 and writes missing-secret diagnostic summary when PROTECTION_AUDIT_TOKEN is empty', async () => {
  const res = await runWorkflowStep({ ghToken: '' });

  assert.equal(res.code, 1);
  assert.match(res.stderr, /Missing PROTECTION_AUDIT_TOKEN/);
  assert.match(res.summary, /## GitHub Protection Drift Check/);
  assert.match(res.summary, /missing `PROTECTION_AUDIT_TOKEN` secret/i);
  assert.match(res.summary, /Administration.*Read-only/);
  assert.match(res.summary, /Metadata.*Read-only/);
  assert.match(res.summary, /gh secret set PROTECTION_AUDIT_TOKEN/);
  assert.match(res.summary, /gh workflow run protection-drift-check\.yml/);
  assert.match(res.summary, /ops\/github-protection-runbook\.md/);
});

test('workflow step exits 0 and writes pass summary without leaking token when protections are compliant', async () => {
  const fakeToken = 'github_pat_SUPER_SECRET_AUDIT_TOKEN_12345';
  const res = await runWorkflowStep({
    responses: makeCompliantResponses(),
    ghToken: fakeToken,
  });

  assert.equal(res.code, 0, res.stderr);
  assert.match(res.stdout, /All GitHub protections verified/);
  assert.match(res.summary, /## GitHub Protection Drift Check/);
  assert.match(res.summary, /Passed/);
  assert.match(res.summary, /- \[OK\] Active branch ruleset\(s\) target main/);
  assert.match(res.summary, /- \[OK\] Required status check 'ci-gate' is enforced on main/);
  assert.match(
    res.summary,
    /- \[OK\] Active ruleset\(s\) targeting main require only 'ci-gate' with no legacy or extra status checks/,
  );
  assert.match(
    res.summary,
    /- \[OK\] Strict required status checks policy \(up-to-date branch required\) is enabled on main/,
  );
  assert.match(
    res.summary,
    /- \[OK\] Environment 'oci-production' deployment branch policy restricts deployments exclusively to 'main'/,
  );
  assert.doesNotMatch(res.summary, /### Remediation/);
  assert.ok(!res.stdout.includes(fakeToken), 'stdout must not leak GH_TOKEN');
  assert.ok(!res.stderr.includes(fakeToken), 'stderr must not leak GH_TOKEN');
  assert.ok(!res.summary.includes(fakeToken), 'step summary must not leak GH_TOKEN');
});

test('workflow step exits 1 and writes drift summary with remediation commands when protections drift', async () => {
  const fakeToken = 'github_pat_SUPER_SECRET_DRIFT_TOKEN_67890';
  const responses = makeCompliantResponses();
  responses[`repos/${REPO}/rulesets/30276954`].body.rules = [
    { type: 'deletion' },
    { type: 'non_fast_forward' },
    { type: 'pull_request', parameters: { required_approving_review_count: 0 } },
    {
      type: 'required_status_checks',
      parameters: { required_status_checks: [{ context: 'verify (22)' }] },
    },
  ];
  responses[`repos/${REPO}/environments/oci-production`].body.deployment_branch_policy = null;
  responses[`repos/${REPO}/environments/oci-production/deployment-branch-policies?per_page=100`] = {
    exitCode: 1,
    stderr: 'gh: Not Found (HTTP 404)',
  };

  const res = await runWorkflowStep({ responses, ghToken: fakeToken });

  assert.equal(res.code, 1);
  assert.match(res.stderr, /GitHub protection drift detected/);
  assert.match(res.summary, /## GitHub Protection Drift Check/);
  assert.match(res.summary, /Failed.*exit code `1`/);
  assert.match(res.summary, /- \[OK\] Branch deletion is blocked on main/);
  assert.match(
    res.summary,
    /- \[FAIL\] Missing required status check 'ci-gate' on active ruleset targeting main/,
  );
  assert.match(
    res.summary,
    /- \[FAIL\] Unexpected required status checks on active ruleset\(s\) targeting main: ruleset 30276954 \(verify \(22\)\)/,
  );
  assert.match(
    res.summary,
    /- \[FAIL\] Strict required status checks policy \(strict_required_status_checks_policy=true\) is not enabled/,
  );
  assert.match(res.summary, /- \[FAIL\] Environment 'oci-production' must set/);
  assert.match(res.summary, /### Remediation/);
  assert.match(res.summary, /\.\/ops\/apply-github-protection\.sh --dry-run/);
  assert.match(res.summary, /\.\/ops\/apply-github-protection\.sh/);
  assert.match(res.summary, /gh workflow run protection-drift-check\.yml/);
  assert.match(res.summary, /ops\/github-protection-runbook\.md/);
  assert.ok(!res.stdout.includes(fakeToken), 'stdout must not leak GH_TOKEN');
  assert.ok(!res.stderr.includes(fakeToken), 'stderr must not leak GH_TOKEN');
  assert.ok(!res.summary.includes(fakeToken), 'step summary must not leak GH_TOKEN');
});

test('github protection runbook documents token rotation and post-apply workflow_dispatch verification', async () => {
  const runbook = await readFile(runbookPath, 'utf8');

  assert.match(runbook, /strict_required_status_checks_policy.*true/);
  assert.match(runbook, /--no-strict-status-checks/);
  assert.match(runbook, /workflow_dispatch/);
  assert.match(runbook, /gh workflow run protection-drift-check\.yml/);
  assert.match(runbook, /Rotating `PROTECTION_AUDIT_TOKEN`/i);
  assert.match(runbook, /gh secret set PROTECTION_AUDIT_TOKEN/);
  assert.match(runbook, /Administration.*Read-only/);
  assert.match(runbook, /Metadata.*Read-only/);
  assert.match(runbook, /Revoke/i);
});
