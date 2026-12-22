# Agent & Contributor Verification Guide

This repository uses Node.js 22.12+ (or 24+; CI runs Node 24) and Vite.

## Local commands matching CI

Run the full build and unit test sequence from the repository root:

```sh
npm ci
npm run build
npm test
```

- `npm run build` compiles the client bundle into `dist/` and generates precompressed `.br`/`.gz` sidecars.
- `npm test` runs `node --test 'test/*.test.js'`. Any new unit test added as `test/<name>.test.js` is discovered automatically without editing `package.json`.
- `test/preload.test.js` validates `dist/index.html` when present and fails if `CI` is set while `dist/index.html` is missing. Always run `npm run build` before `npm test` to match CI.

## Browser verification suites

Browser and voice suites live under `test/browser/` so they stay separate from fast unit test discovery:

```sh
npm run test:browser
npm run test:voice
```

- `npm run test:browser` builds `dist/` and runs `node test/browser/browser.js` (first-person navigation, multiplayer chat, mobile touch controls, responsive HUD, and server restart).
- `npm run test:voice` builds `dist/` and runs `node --test test/browser/voice.browser.test.js` (proximity voice audio, distance attenuation, and audio mixer controls).
- Additional browser reconnect tests can be run after building with `node --test test/browser/reconnect.browser.test.js`.

### Browser selection & screenshots

- Locally, browser tests launch Chrome by default (`channel: 'chrome'`). Override with `BROWSER_CHANNEL=msedge` (for Edge) or `BROWSER_CHANNEL=` (empty string) to use Playwright's bundled Chromium (installed via `npx playwright-core install --with-deps chromium`). In CI (`CI=true`), Playwright's bundled Chromium is used automatically unless `BROWSER_CHANNEL` is set.
- By default, `test/browser/browser.js` writes screenshots to a temporary directory and cleans it up on exit so tracked `evidence/*.jpg` files stay untouched.
- To intentionally regenerate tracked screenshots under `evidence/`, pass `--save-evidence` (`node test/browser/browser.js --save-evidence`), or set `EVIDENCE_DIR=/path/to/dir` to save screenshots to a custom directory. Do not commit unintentional modifications to `evidence/*.jpg`.
