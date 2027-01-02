import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const rootDir = fileURLToPath(new URL('..', import.meta.url));
const cocoWorkflowPath = path.join(rootDir, '.github', 'workflows', 'coco.yml');
const dependabotPath = path.join(rootDir, '.github', 'dependabot.yml');
const packageJsonPath = path.join(rootDir, 'package.json');
const srcDir = path.join(rootDir, 'src');
const agentsPath = path.join(rootDir, 'AGENTS.md');
const readmePath = path.join(rootDir, 'README.md');

function extractJobBlock(workflow, jobName) {
  const startMarker = `\n  ${jobName}:\n`;
  const start = workflow.indexOf(startMarker);
  assert.notEqual(start, -1, `Expected ${jobName} job in coco.yml`);
  const afterStart = start + startMarker.length;
  const nextJobMatch = workflow.slice(afterStart).match(/\n {2}[a-z0-9-]+:\n/);
  const end = nextJobMatch ? afterStart + nextJobMatch.index : workflow.length;
  return workflow.slice(start, end);
}

test('coco.yml coalesces main pushes, cancels superseded PRs, isolates workflow_dispatch, and preserves deploy-oci serialization', async () => {
  const workflow = await readFile(cocoWorkflowPath, 'utf8');
  const jobsIndex = workflow.indexOf('\njobs:\n');
  assert.notEqual(jobsIndex, -1, 'Expected jobs section in coco.yml');

  const topLevel = workflow.slice(0, jobsIndex);
  assert.match(
    topLevel,
    /^concurrency:\n {2}group: \$\{\{ github\.event_name == 'pull_request' && format\('\{0\}-pr-\{1\}', github\.workflow, github\.event\.pull_request\.number\) \|\| \(github\.event_name == 'push' && github\.ref == 'refs\/heads\/main' && format\('\{0\}-main', github\.workflow\)\) \|\| format\('\{0\}-dispatch-\{1\}', github\.workflow, github\.run_id\) \}\}\n {2}cancel-in-progress: \$\{\{ github\.event_name == 'pull_request' \}\}$/m,
  );

  const verifyJob = extractJobBlock(workflow, 'verify');
  const browserTestsJob = extractJobBlock(workflow, 'browser-tests');
  const ciGateJob = extractJobBlock(workflow, 'ci-gate');
  const deployOciJob = extractJobBlock(workflow, 'deploy-oci');

  assert.match(
    verifyJob,
    /shellcheck ops\/deploy-oci\.sh ops\/check-github-protection\.sh ops\/apply-github-protection\.sh ops\/lib\/github-protection-common\.sh ops\/lib\/ci-release-common\.sh/,
  );

  assert.doesNotMatch(verifyJob, /^\s+concurrency:/m);
  assert.doesNotMatch(browserTestsJob, /^\s+concurrency:/m);

  assert.match(ciGateJob, /needs:\n\s+- verify\n\s+- browser-tests/);
  assert.match(ciGateJob, /if: always\(\)/);

  assert.match(deployOciJob, /^\s+environment: oci-production$/m);
  assert.match(
    deployOciJob,
    /^\s+concurrency:\n\s+group: coco-oci-production\n\s+cancel-in-progress: false$/m,
  );
  assert.match(
    deployOciJob,
    /origin_main_sha=\$\(git rev-parse --verify --quiet FETCH_HEAD \|\| git rev-parse --verify --quiet refs\/remotes\/origin\/main \|\| true\)/,
  );
  assert.match(
    deployOciJob,
    /echo "- \*\*origin\/main HEAD\*\*: \\`\$\{origin_main_sha:-unknown\}\\`"/,
  );
  assert.equal(
    (deployOciJob.match(/>> "\$GITHUB_STEP_SUMMARY"/g) || []).length,
    2,
    'Expected deploy-oci freshness check to write step summary for both skipped and proceeding deploys',
  );
});

function extractStepBlocks(jobBlock) {
  const stepsMarker = '\n    steps:\n';
  const stepsIndex = jobBlock.indexOf(stepsMarker);
  assert.notEqual(stepsIndex, -1, 'Expected steps section in job');
  const stepsBody = jobBlock.slice(stepsIndex + stepsMarker.length);
  return stepsBody.split(/\n(?= {6}- )/);
}

function extractIndentedYamlBlock(yaml, key) {
  const lines = yaml.split(/\r?\n/);
  const keyPattern = new RegExp(`^(\\s*)${key}:\\s*$`);
  const startIndex = lines.findIndex((line) => keyPattern.test(line));
  assert.notEqual(startIndex, -1, `Expected ${key} block in YAML`);
  const baseIndent = lines[startIndex].match(/^(\s*)/)[1].length;
  const blockLines = [];
  for (let i = startIndex + 1; i < lines.length; i += 1) {
    const line = lines[i];
    if (line.trim() === '' || line.trimStart().startsWith('#')) {
      blockLines.push(line);
      continue;
    }
    const indent = line.match(/^(\s*)/)[1].length;
    if (indent <= baseIndent) break;
    blockLines.push(line);
  }
  return blockLines.join('\n');
}

function extractYamlStringList(yamlBlock, key) {
  const listBlock = extractIndentedYamlBlock(yamlBlock, key);
  const items = [];
  for (const line of listBlock.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const match = trimmed.match(/^-\s+(.+)$/);
    assert.ok(match, `Expected YAML list item under ${key}, got: ${trimmed}`);
    const rawValue = match[1].trim();
    const isDoubleQuoted =
      rawValue.startsWith('"') && rawValue.endsWith('"') && rawValue.length >= 2;
    const isSingleQuoted =
      rawValue.startsWith("'") && rawValue.endsWith("'") && rawValue.length >= 2;
    const value = isDoubleQuoted || isSingleQuoted ? rawValue.slice(1, -1) : rawValue;
    if (value.startsWith('@')) {
      assert.ok(
        isDoubleQuoted || isSingleQuoted,
        `Expected scoped YAML pattern ${value} under ${key} to be quoted`,
      );
    }
    items.push(value);
  }
  return items;
}

function matchesDependabotPattern(pattern, pkgName) {
  const escaped = pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*');
  return new RegExp(`^${escaped}$`).test(pkgName);
}

function normalizeBarePackageName(specifier) {
  if (
    specifier.startsWith('.') ||
    specifier.startsWith('/') ||
    specifier.startsWith('node:') ||
    specifier.startsWith('virtual:') ||
    specifier.startsWith('http://') ||
    specifier.startsWith('https://') ||
    specifier.startsWith('data:')
  ) {
    return null;
  }
  const parts = specifier.split('/');
  if (specifier.startsWith('@')) {
    return parts.length >= 2 ? `${parts[0]}/${parts[1]}` : null;
  }
  return parts[0] || null;
}

async function collectSrcImportedPackages(dir) {
  const packages = new Set();
  const entries = await readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      for (const pkg of await collectSrcImportedPackages(fullPath)) {
        packages.add(pkg);
      }
      continue;
    }
    if (!entry.isFile() || !/\.(?:m?js|cjs)$/.test(entry.name)) continue;
    const source = await readFile(fullPath, 'utf8');
    const specifierPatterns = [
      /(?:^|[\s;}])from\s+['"]([^'"]+)['"]/gm,
      /^\s*import\s+['"]([^'"]+)['"]/gm,
      /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
    ];
    for (const pattern of specifierPatterns) {
      for (const match of source.matchAll(pattern)) {
        const pkg = normalizeBarePackageName(match[1]);
        if (pkg) packages.add(pkg);
      }
    }
  }
  return packages;
}

test('dependabot.yml monitors github-actions and npm while isolating browser-bundled devDependencies, and coco.yml runs a full npm audit', async () => {
  const [dependabot, workflow, packageJsonRaw, srcImportedPackages] = await Promise.all([
    readFile(dependabotPath, 'utf8'),
    readFile(cocoWorkflowPath, 'utf8'),
    readFile(packageJsonPath, 'utf8'),
    collectSrcImportedPackages(srcDir),
  ]);
  const packageJson = JSON.parse(packageJsonRaw);
  const devDependencies = Object.keys(packageJson.devDependencies ?? {});

  assert.match(dependabot, /package-ecosystem:\s*"github-actions"/);
  assert.match(dependabot, /package-ecosystem:\s*"npm"/);
  assert.match(dependabot, /open-pull-requests-limit:\s*5/);

  const devGroupBlock = extractIndentedYamlBlock(dependabot, 'development-dependencies');
  assert.match(devGroupBlock, /^\s+dependency-type:\s*"development"$/m);
  const excludePatterns = extractYamlStringList(devGroupBlock, 'exclude-patterns');

  for (const requiredExclusion of ['pdfjs-dist', '@mediapipe/tasks-vision']) {
    assert.ok(
      excludePatterns.includes(requiredExclusion),
      `Expected development-dependencies exclude-patterns to include ${requiredExclusion}`,
    );
  }

  const browserDevDependencies = devDependencies.filter((pkg) => srcImportedPackages.has(pkg));
  assert.ok(
    browserDevDependencies.includes('pdfjs-dist') &&
      browserDevDependencies.includes('@mediapipe/tasks-vision'),
    `Expected src/ import scan to detect pdfjs-dist and @mediapipe/tasks-vision, found: ${browserDevDependencies.join(', ')}`,
  );
  for (const pkg of browserDevDependencies) {
    assert.ok(
      excludePatterns.some((pattern) => matchesDependabotPattern(pattern, pkg)),
      `Expected browser-bundled devDependency "${pkg}" imported in src/ to be excluded from Dependabot development-dependencies`,
    );
  }

  assert.match(dependabot, /production-minor-and-patch:/);

  const verifyJob = extractJobBlock(workflow, 'verify');
  assert.match(
    verifyJob,
    /- name: Audit npm dependencies\n\s+if: matrix\.node-version == '24'\n\s+run: npm audit --audit-level=high/,
  );
});

test('coco.yml gates static checks to Node 24, caches actionlint, and keeps build and test ungated', async () => {
  const workflow = await readFile(cocoWorkflowPath, 'utf8');
  const verifyJob = extractJobBlock(workflow, 'verify');
  const steps = extractStepBlocks(verifyJob);
  const node24Guard = /^\s+if: matrix\.node-version == '24'$/m;

  const checkStep = steps.find((step) => /\brun: npm run check\b/.test(step));
  assert.ok(checkStep, 'Expected npm run check step in verify job');
  assert.match(checkStep, /- name: /);
  assert.match(checkStep, node24Guard);

  const shellcheckStep = steps.find((step) =>
    /run: shellcheck ops\/deploy-oci\.sh ops\/check-github-protection\.sh ops\/apply-github-protection\.sh ops\/lib\/github-protection-common\.sh ops\/lib\/ci-release-common\.sh/.test(
      step,
    ),
  );
  assert.ok(shellcheckStep, 'Expected shellcheck step in verify job');
  assert.match(shellcheckStep, /- name: /);
  assert.match(shellcheckStep, node24Guard);

  const cacheActionlintIndex = steps.findIndex((step) =>
    /uses: actions\/cache@55cc8345863c7cc4c66a329aec7e433d2d1c52a9 # v6\.1\.0/.test(step),
  );
  assert.notEqual(cacheActionlintIndex, -1, 'Expected actionlint cache step in verify job');
  const cacheActionlintStep = steps[cacheActionlintIndex];
  assert.match(cacheActionlintStep, /- name: /);
  assert.match(cacheActionlintStep, node24Guard);
  assert.match(cacheActionlintStep, /^\s+path: ~\/\.cache\/actionlint$/m);
  assert.match(cacheActionlintStep, /^\s+key: actionlint-\$\{\{ runner\.os \}\}-1\.7\.12$/m);

  const runActionlintIndex = steps.findIndex((step) => /- name: Run actionlint\b/.test(step));
  assert.notEqual(runActionlintIndex, -1, 'Expected Run actionlint step in verify job');
  assert.ok(
    cacheActionlintIndex < runActionlintIndex,
    'Expected actionlint cache step to run before Run actionlint',
  );
  const runActionlintStep = steps[runActionlintIndex];
  assert.match(runActionlintStep, node24Guard);
  assert.match(runActionlintStep, /cache_dir="\$\{HOME\}\/\.cache\/actionlint"/);
  assert.match(runActionlintStep, /ACTIONLINT_SHA256=/);
  assert.match(runActionlintStep, /sha256sum -c --strict -/);
  assert.match(runActionlintStep, /tar -xzf "\$archive" -C "\$cache_dir" actionlint/);

  const buildStep = steps.find((step) => /\brun: npm run build\b/.test(step));
  assert.ok(buildStep, 'Expected npm run build step in verify job');
  assert.doesNotMatch(buildStep, /^\s+if:/m);

  const testStepIndex = steps.findIndex((step) => /\brun: npm test\b/.test(step));
  assert.notEqual(testStepIndex, -1, 'Expected npm test step in verify job');
  const testStep = steps[testStepIndex];
  assert.doesNotMatch(testStep, /^\s+if:/m);

  const benchStepIndex = steps.findIndex((step) => /\brun: npm run test:bench\b/.test(step));
  assert.notEqual(benchStepIndex, -1, 'Expected npm run test:bench step in verify job');
  assert.ok(testStepIndex < benchStepIndex, 'Expected npm run test:bench to run after npm test');
  const benchStep = steps[benchStepIndex];
  assert.match(benchStep, /- name: /);
  assert.match(benchStep, node24Guard);
});

test('coco.yml restricts package and attest jobs to refs/heads/main for push and workflow_dispatch', async () => {
  const workflow = await readFile(cocoWorkflowPath, 'utf8');
  const packageJob = extractJobBlock(workflow, 'package');
  const attestJob = extractJobBlock(workflow, 'attest');
  const deployOciJob = extractJobBlock(workflow, 'deploy-oci');
  const mainOnlyCondition =
    /^\s+if: github\.ref == 'refs\/heads\/main' && \(github\.event_name == 'push' \|\| github\.event_name == 'workflow_dispatch'\)$/m;

  assert.match(packageJob, mainOnlyCondition);
  assert.match(attestJob, mainOnlyCondition);

  const attestSteps = extractStepBlocks(attestJob);
  const attestCheckoutIndex = attestSteps.findIndex((step) =>
    /uses: actions\/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7\.0\.1/.test(step),
  );
  const attestDownloadIndex = attestSteps.findIndex((step) =>
    /uses: actions\/download-artifact@/.test(step),
  );
  assert.notEqual(attestCheckoutIndex, -1, 'Expected checkout step in attest job');
  assert.ok(
    attestCheckoutIndex < attestDownloadIndex,
    'Expected attest job to check out ops/lib before downloading release artifact',
  );
  assert.match(attestJob, /source ops\/lib\/ci-release-common\.sh/);
  assert.match(attestJob, /\bverify_release_checksum\b/);
  assert.match(deployOciJob, /source ops\/lib\/ci-release-common\.sh/);
  assert.match(deployOciJob, /\bsetup_oci_ssh\b/);
  assert.match(deployOciJob, /expected_sha256=\$\(verify_release_checksum\b/);
});

test('package.json test script uses double quotes for Windows cmd.exe compatibility', async () => {
  const packageJson = JSON.parse(await readFile(packageJsonPath, 'utf8'));
  const testScript = packageJson.scripts?.test;

  assert.equal(testScript, 'node --test "test/*.test.js"');
  assert.ok(!testScript.includes("'"), 'Expected scripts.test to avoid single quotes');
});

test('AGENTS.md and README.md stay in parity with coco.yml verify commands and browser-tests matrix', async () => {
  const [workflow, agentsDoc, readmeDoc] = await Promise.all([
    readFile(cocoWorkflowPath, 'utf8'),
    readFile(agentsPath, 'utf8'),
    readFile(readmePath, 'utf8'),
  ]);

  const verifyJob = extractJobBlock(workflow, 'verify');
  const verifySteps = extractStepBlocks(verifyJob);
  const verifyCommands = [];

  for (const step of verifySteps) {
    const runMatch = step.match(/^\s*(?:- )?run:\s+(.+)$/m);
    if (runMatch && runMatch[1].trim() !== '|') {
      verifyCommands.push(runMatch[1].trim());
    } else if (/- name: Run actionlint\b/.test(step)) {
      verifyCommands.push('actionlint');
    }
  }

  assert.ok(verifyCommands.length > 0, 'Expected verify job to define run commands');
  for (const command of verifyCommands) {
    assert.ok(
      agentsDoc.includes(command),
      `Expected AGENTS.md to document verify command: ${command}`,
    );
  }

  const browserTestsJob = extractJobBlock(workflow, 'browser-tests');
  const stepsIndex = browserTestsJob.indexOf('\n    steps:\n');
  assert.notEqual(stepsIndex, -1, 'Expected steps section in browser-tests job');
  const matrixSection = browserTestsJob.slice(0, stepsIndex);
  const matrixLegs = Array.from(
    matrixSection.matchAll(/^\s+- name:\s+([a-z0-9-]+)$/gm),
    (match) => match[1],
  );

  assert.equal(matrixLegs.length, 9, 'Expected 9 browser-tests matrix legs in coco.yml');
  assert.ok(
    matrixLegs.includes('browser-visual-audit'),
    'Expected browser-visual-audit matrix leg in coco.yml',
  );
  assert.ok(
    matrixLegs.includes('browser-lighting-capture'),
    'Expected browser-lighting-capture matrix leg in coco.yml',
  );
  assert.ok(
    matrixLegs.includes('browser-closeups'),
    'Expected browser-closeups matrix leg in coco.yml',
  );
  assert.match(
    browserTestsJob,
    /- name: Upload visual audit artifacts\n\s+if: always\(\) && matrix\.name == 'browser-visual-audit'/,
    'Expected browser-visual-audit artifact upload on every run or failure',
  );
  assert.match(
    browserTestsJob,
    /- name: Upload closeup artifacts\n\s+if: always\(\) && matrix\.name == 'browser-closeups'/,
    'Expected browser-closeups artifact upload on every run or failure',
  );
  assert.match(
    browserTestsJob,
    /- name: Upload lighting capture artifacts\n\s+if: always\(\) && matrix\.name == 'browser-lighting-capture'/,
    'Expected browser-lighting-capture artifact upload on every run or failure',
  );
  assert.match(
    browserTestsJob,
    /permissions:\n\s+contents: read/,
    'Expected browser-tests job to retain read-only contents permission',
  );
  assert.match(
    browserTestsJob,
    /- name: Restore visual baseline cache[\s\S]*?uses: actions\/cache\/restore@55cc8345863c7cc4c66a329aec7e433d2d1c52a9 # v6\.1\.0[\s\S]*?visual-baseline-\$\{\{ runner\.os \}\}-\$\{\{ matrix\.name \}\}-pw-\$\{\{ steps\.playwright-version\.outputs\.version \}\}-/,
    'Expected PR visual baseline restore cache keyed by Playwright version',
  );
  assert.match(
    browserTestsJob,
    /- name: Save visual baseline cache[\s\S]*?github\.event_name == 'push' &&[\s\S]*?github\.ref == 'refs\/heads\/main'[\s\S]*?uses: actions\/cache\/save@55cc8345863c7cc4c66a329aec7e433d2d1c52a9 # v6\.1\.0[\s\S]*?visual-baseline-\$\{\{ runner\.os \}\}-\$\{\{ matrix\.name \}\}-pw-\$\{\{ steps\.playwright-version\.outputs\.version \}\}-/,
    'Expected main-branch visual baseline save cache keyed by Playwright version',
  );
  assert.match(
    browserTestsJob,
    /node test\/browser\/visual-audit\.js --out "\$\{EVIDENCE_DIR\}" --baseline "\$\{BASELINE_DIR\}" --max-diff-ratio 0\.03 --channel-tolerance 4/,
    'Expected PR visual-audit to run with --baseline, --max-diff-ratio, and --channel-tolerance',
  );
  assert.match(
    browserTestsJob,
    /node test\/browser\/geometry-closeups\.js --out "\$\{EVIDENCE_DIR\}" --baseline "\$\{BASELINE_DIR\}" --max-diff-ratio 0\.03 --channel-tolerance 4/,
    'Expected PR geometry-closeups to run with --baseline, --max-diff-ratio, and --channel-tolerance',
  );
  assert.match(
    browserTestsJob,
    /node test\/browser\/lighting-capture\.js --out "\$\{EVIDENCE_DIR\}" --baseline "\$\{BASELINE_DIR\}"/,
    'Expected PR lighting-capture to run with --baseline',
  );
  assert.match(
    browserTestsJob,
    />> "\$GITHUB_STEP_SUMMARY"/,
    'Expected browser-tests to warn in $GITHUB_STEP_SUMMARY when no main baseline cache exists',
  );
  for (const leg of matrixLegs) {
    assert.match(
      agentsDoc,
      new RegExp(`(?<![\\w-])${leg}(?![\\w-])`),
      `Expected AGENTS.md to document browser-tests matrix leg: ${leg}`,
    );
  }

  const formatLine = agentsDoc.split('\n').find((line) => line.includes('`npm run format`'));
  assert.ok(formatLine, 'Expected AGENTS.md to document npm run format');
  assert.doesNotMatch(
    formatLine,
    /\bin `src\/`/i,
    'Expected AGENTS.md not to restrict npm run format to src/',
  );

  for (const requiredEntry of [
    'npm run test:reconnect',
    'npm run check',
    'shellcheck',
    'actionlint',
    'npm audit --audit-level=high',
    'AGENTS.md',
  ]) {
    assert.ok(readmeDoc.includes(requiredEntry), `Expected README.md to document ${requiredEntry}`);
  }
});
