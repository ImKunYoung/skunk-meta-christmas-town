import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const rootDir = fileURLToPath(new URL('..', import.meta.url));
const workflowPath = path.join(rootDir, '.github', 'workflows', 'protection-drift-check.yml');
const cocoWorkflowPath = path.join(rootDir, '.github', 'workflows', 'coco.yml');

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
  assert.match(workflow, /ops\/github-protection-runbook\.md/);
  assert.match(workflow, /\.\/ops\/check-github-protection\.sh/);
});
