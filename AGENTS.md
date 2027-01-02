# Repository Guide for Contributors and Coding Agents

## Setup

Install dependencies and configure `lefthook` pre-commit hooks:

```sh
npm ci
```

## Required Verification Commands

Run every command enforced by the `verify` job in `.github/workflows/coco.yml` before opening a pull request or finishing a task:

```sh
npm audit --audit-level=high
npm run check
shellcheck ops/deploy-oci.sh ops/check-github-protection.sh ops/apply-github-protection.sh ops/lib/github-protection-common.sh ops/lib/ci-release-common.sh
actionlint
npm run build
npm test
npm run test:bench
```

- `npm audit --audit-level=high`: Audits all locked npm dependencies for high or critical vulnerabilities.
- `npm run check`: Runs Biome linting, formatting, and assist checks in strict mode (`biome check --error-on-warnings`) across JavaScript, JSON, and CSS files in `src/`, `server/`, `shared/`, `scripts/`, `test/`, `vite.config.js`, `package.json`, and `biome.json`. Use `npm run check:fix` to apply safe fixes.
- `shellcheck ops/deploy-oci.sh ops/check-github-protection.sh ops/apply-github-protection.sh ops/lib/github-protection-common.sh ops/lib/ci-release-common.sh`: Runs ShellCheck static analysis on the OCI deployment and GitHub protection scripts.
- `actionlint`: Validates GitHub Actions workflows and embedded shell scripts.
- `npm run build`: Builds the production client bundle and pre-compressed static assets in `dist/`.
- `npm test`: Runs the unit and integration suite via `node --test "test/*.test.js"`. Any new unit test added as `test/<name>.test.js` is discovered automatically without editing `package.json`.
- `test/preload.test.js` validates `dist/index.html` when present and fails if `CI` is set while `dist/index.html` is missing. Always run `npm run build` before `npm test` to match CI.
- `npm run test:bench`: Runs the serial wall-clock performance benchmarks (`node --test --test-concurrency=1 "test/bench/*.bench.test.js"`) covering navigation fast-path parity, CSR spatial index cold build time, city batching frame timings, NPC pathfinding frame budgets and `skipDirectCheck` coverage, district map steady-state flush timing, voice relay throughput, and room passcode burst latency. Runs on Node 24 in the `verify` job.

## Browser Verification Suites

Browser, voice, and reconnect suites live under `test/browser/` so they stay separate from fast unit test discovery:

```sh
npm run test:browser
npm run test:voice
npm run test:reconnect
npm run test:visual-audit
npm run capture:lighting
npm run capture:closeups
```

- `npm run test:browser` builds `dist/` and runs `node test/browser/browser.js` (first-person navigation, multiplayer chat, mobile touch controls, responsive HUD, locale contrast, and server restart).
- `npm run test:voice` builds `dist/` and runs `node --test test/browser/voice.browser.test.js` (proximity voice audio, distance attenuation, and audio mixer controls).
- `npm run test:reconnect` builds `dist/` and runs `node --test test/browser/reconnect.browser.test.js` (desktop and mobile auto-reconnect, offline retry, Leave/Return teardown, and transit ETA restoration).
- `npm run test:visual-audit` builds `dist/` and runs `node test/browser/visual-audit.js` (manifest-driven multi-angle screenshots across landmarks, stairs, bridges, terraces, interiors, and NPCs, plus optional before/after pixel diffing).
- `npm run capture:lighting` builds `dist/` and runs `node test/browser/lighting-capture.js` (1280x800 lossless lighting captures and photometric budget verification across landmarks, alleys, and interiors).
- `npm run capture:closeups` builds `dist/` and runs `node test/browser/geometry-closeups.js` (high-preset close-up captures across geometry targets and surface materials including paving, walls, trim, and foliage, with optional `--categories` / `--views` filtering and baseline diffing).

In CI, the `verify` job uploads `dist` as `coco-dist-<sha>` (Node 24 leg), the `browser-tests` job runs 9 matrix legs in parallel against that artifact (`browser-tour`, `browser-touch`, `browser-responsive`, `browser-contrast`, `voice`, `reconnect`, `browser-visual-audit`, `browser-lighting-capture`, and `browser-closeups`, caching `main` visual baselines keyed by Playwright version, diffing PRs against those `main` baselines when present, uploading visual audit, lighting capture, and close-up artifacts on every run or failure, and uploading failure screenshots/metrics for other suites), and `package` reuses `coco-dist-<sha>` to build the release archive only after both `verify` and `browser-tests` pass. The non-matrix `ci-gate` job (`if: always()`, `needs: [verify, browser-tests]`) aggregates both jobs into the single required branch-protection status check for `main`, succeeding only when both `verify` and `browser-tests` pass. Running the required verification commands above together with `npm run test:browser`, `npm run test:voice`, `npm run test:reconnect`, `npm run test:visual-audit`, `npm run capture:lighting`, and `npm run capture:closeups` locally covers everything gated by `ci-gate`.

### Browser Selection & Screenshots

- `test/helpers/browser.js` launches Chrome locally (`channel: 'chrome'`) and Playwright's bundled Chromium in CI. Override with `BROWSER_CHANNEL=msedge` (Edge) or `BROWSER_CHANNEL=` (bundled Chromium, installed via `npx playwright-core install --with-deps chromium`).
- By default, `test/browser/browser.js` writes screenshots to a temporary directory and cleans it up on exit so tracked `evidence/*.jpg` files stay untouched.
- To intentionally regenerate tracked screenshots under `evidence/`, pass `--save-evidence` (`node test/browser/browser.js --save-evidence`), or set `EVIDENCE_DIR=/path/to/dir` to save screenshots to a custom directory. Do not commit unintentional modifications to `evidence/*.jpg`.
- `npm run test:reconnect` writes PNG failure screenshots to `EVIDENCE_DIR` when that environment variable is set (and writes no files when unset).

## Additional Local Checks

- `npm run check:fix`: Applies safe Biome linting, formatting, and assist fixes (`biome check --write`).
- `npm run format`: Auto-formats JavaScript, JSON, and CSS files across all paths configured in `biome.json` (`src/`, `server/`, `shared/`, `scripts/`, `test/`, `vite.config.js`, `package.json`, and `biome.json`) with Biome (`biome format --write`).

## Pre-commit Hooks

`lefthook` (`lefthook.yml`) is installed automatically via `npm ci` (`prepare` script via `scripts/install-hooks.js`) and runs Biome, `shellcheck`, and `actionlint` in parallel on staged files. The `prepare` script skips installation in CI environments (`CI` set to a value other than `false` or `0`) and when Git has a custom `core.hooksPath` configured; if you need to install hooks manually in that setup, run `npx lefthook install`. Do not bypass hooks (`--no-verify`) or add lint ignore directives to mask real errors.

## Out of Scope for JavaScript Linting

- `dist/` and `node_modules/` are generated build/dependency outputs and are excluded from Biome.
- `shared/district.json` is generated by Blender (`art/build_city.py`) and is excluded from Biome formatting/linting.
- Python asset scripts under `art/` run inside Blender and are outside the JavaScript/CI lint toolchain.
