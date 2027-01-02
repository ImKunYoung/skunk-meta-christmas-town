import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readdir, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import district from '../shared/district.json' with { type: 'json' };
import { createNavigation, expandDistrictNav } from '../shared/navigation-core.js';
import { expandDistrictArrival, expandDistrictNpcs } from '../shared/navigation-shared.js';

const rootDir = fileURLToPath(new URL('..', import.meta.url));
const DEAD_CLIENT_KEYS = ['entrances', 'interiors', 'spawns'];
const EXPECTED_ARRIVAL_KEYS = [
  'strings',
  'spots',
  'fountains',
  'meetingScreens',
  'transit',
  'doorwayCount',
  'benchCount',
  'eventCount',
  'npcCount',
];
const EXPECTED_NPCS_KEYS = ['strings', 'npcs'];
const EXPECTED_NAV_KEYS = [
  'benches',
  'benchLabels',
  'events',
  'speakers',
  'regions',
  'alebrijes',
  'overlays',
  'gothicModules',
  'wizardingModules',
];

test('production build emits a pruned district JSON asset and excludes district.json and dead keys from index bundle', async () => {
  const outDir = await mkdtemp(path.join(tmpdir(), 'coco-dist-'));
  const buildWarnings = [];
  try {
    const buildOutput = await build({
      root: rootDir,
      configFile: path.join(rootDir, 'vite.config.js'),
      logLevel: 'silent',
      build: {
        outDir,
        emptyOutDir: true,
        rolldownOptions: {
          onwarn(warning) {
            buildWarnings.push(warning);
          },
        },
      },
    });
    const outputItems = (Array.isArray(buildOutput) ? buildOutput : [buildOutput]).flatMap(
      (result) => result?.output ?? [],
    );

    const ineffectiveWarnings = buildWarnings.filter(
      (warning) =>
        warning?.code === 'INEFFECTIVE_DYNAMIC_IMPORT' ||
        String(warning?.message ?? warning).includes('INEFFECTIVE_DYNAMIC_IMPORT'),
    );
    assert.deepEqual(
      ineffectiveWarnings.map((warning) => warning?.message ?? String(warning)),
      [],
      'production build must not emit INEFFECTIVE_DYNAMIC_IMPORT warnings',
    );

    const assetsDir = path.join(outDir, 'assets');
    const assetFiles = await readdir(assetsDir);
    assert.equal(
      assetFiles.includes('twilight-env.hdr'),
      false,
      'production build must not emit static assets/twilight-env.hdr',
    );
    assert.equal(
      assetFiles.includes('textures'),
      false,
      'production build must not emit static assets/textures/ directory',
    );

    const indexBundleName = assetFiles.find((name) => /^index-.*\.js$/.test(name));
    assert.ok(indexBundleName, `expected index-*.js in ${assetsDir}`);

    const threeBundleName = assetFiles.find((name) => /^three-.*\.js$/.test(name));
    assert.ok(threeBundleName, `expected separate three-*.js vendor chunk in ${assetsDir}`);
    assert.notEqual(threeBundleName, indexBundleName);

    for (const chunkPrefix of [
      'audio',
      'character',
      'voice',
      'district-map',
      'i18n-en-hud',
      'i18n-en-meeting',
      'i18n-en-map',
      'i18n-en-help',
      'i18n-en-invite',
      'i18n-en-photo',
      'i18n-en-quick-jump',
      'i18n-en-onboarding',
      'i18n-en-captions',
      'i18n-en-webcam',
      'i18n-en-wayfinding',
      'i18n-en-moderation',
      'i18n-en-toast',
      'i18n-en-room',
      'i18n-en-roster',
      'i18n-ko-startup',
      'i18n-ko-hud',
      'i18n-ko-meeting',
      'i18n-ko-map',
      'i18n-ko-help',
      'i18n-ko-invite',
      'i18n-ko-photo',
      'i18n-ko-quick-jump',
      'i18n-ko-onboarding',
      'i18n-ko-captions',
      'i18n-ko-webcam',
      'i18n-ko-wayfinding',
      'i18n-ko-moderation',
      'i18n-ko-toast',
      'i18n-ko-room',
      'i18n-ko-roster',
      'locale-data-shared',
      'locale-data-en',
      'locale-data-ko',
      'npc-dialogue-en',
      'npc-dialogue-ko',
      'room-switcher',
      'hud-session',
      'hud-deferred-ui',
      'hud-shell',
      'hud-room-switcher',
      'visitor-card',
      'offline-chat-outbox',
      'background-alerts',
      'navigation-core',
      'expansion-overlays',
      'npcs',
      'transit',
      'particles',
      'arrival-media-check',
      'presentation-screens',
      'city-batching',
      'meeting-whiteboard-tool',
      'meeting-screen-tool',
    ]) {
      const dynamicChunk = assetFiles.find((name) =>
        new RegExp(`^${chunkPrefix}-.*\\.js$`).test(name),
      );
      assert.ok(dynamicChunk, `expected dynamic ${chunkPrefix}-*.js chunk in ${assetsDir}`);
      assert.notEqual(
        dynamicChunk,
        indexBundleName,
        `${chunkPrefix} must emit as a separate chunk from ${indexBundleName}`,
      );
    }

    // Regression guard: deferred HUD panel modules and hidden CSS must not re-enter hud-session, hud-shell JS, or hud-shell CSS.
    for (const cssPrefix of [
      'visitor-card',
      'offline-chat-outbox',
      'wayfinding',
      'hud-room-switcher',
      'hud-settings-popover',
      'live-captions-hud',
      'chat-emoji-popover',
      'hud-solo-welcome',
      'hud-mic-recovery',
      'hud-connection-banner',
      'chat-mention-popover',
      'webcam-bubbles',
      'camera-preview',
      'meeting-whiteboard-tool',
      'meeting-screen-tool',
    ]) {
      const cssChunk = assetFiles.find((name) => new RegExp(`^${cssPrefix}-.*\\.css$`).test(name));
      assert.ok(cssChunk, `expected separate lazy CSS chunk ${cssPrefix}-*.css in ${assetsDir}`);
    }

    const hudSessionBundleName = assetFiles.find((name) => /^hud-session-.*\.js$/.test(name));
    const hudShellBundleName = assetFiles.find((name) => /^hud-shell-.*\.js$/.test(name));
    const hudShellCssName = assetFiles.find((name) => /^hud-shell-.*\.css$/.test(name));
    assert.ok(hudSessionBundleName, `expected hud-session-*.js in ${assetsDir}`);
    assert.ok(hudShellBundleName, `expected hud-shell-*.js in ${assetsDir}`);
    assert.ok(hudShellCssName, `expected hud-shell-*.css in ${assetsDir}`);

    const hudSessionChunk = outputItems.find(
      (item) => item.type === 'chunk' && item.fileName === `assets/${hudSessionBundleName}`,
    );
    assert.ok(hudSessionChunk, `expected chunk metadata for assets/${hudSessionBundleName}`);
    const hudSessionModuleIds = new Set(
      (hudSessionChunk.moduleIds ?? []).map((id) =>
        path.relative(rootDir, id.split('?', 1)[0]).replaceAll('\\', '/'),
      ),
    );
    for (const deferredHudModule of [
      'src/visitor-card.js',
      'src/offline-chat-outbox.js',
      'src/background-alerts.js',
      'src/hud-roster-ui.js',
      'src/roster-perf.js',
      'src/webcam-runtime.js',
      'src/hud-settings-popover.js',
      'src/hud-room-switcher.js',
      'src/hud-photo-shell.js',
      'src/hud-meeting-reader.js',
      'src/hud-meeting-runtime.js',
      'src/meeting-whiteboard-tool.js',
      'src/meeting-screen-tool.js',
      'src/meeting-screen-share.js',
      'src/meeting-screen-annotation.js',
      'src/chat-pinned-bar.js',
      'src/chat-composer-popovers.js',
      'src/spot-feedback.js',
      'src/active-speaker-hud.js',
      'src/hud-toasts.js',
      'src/connection-banner.js',
    ]) {
      assert.equal(
        hudSessionModuleIds.has(deferredHudModule),
        false,
        `hud-session chunk ${hudSessionBundleName} must exclude deferred module ${deferredHudModule}`,
      );
    }

    const meetingReaderBundleName = assetFiles.find((name) =>
      /^hud-meeting-reader-.*\.js$/.test(name),
    );
    const meetingReaderCssName = assetFiles.find((name) =>
      /^hud-meeting-reader-.*\.css$/.test(name),
    );
    assert.ok(meetingReaderBundleName, `expected hud-meeting-reader-*.js in ${assetsDir}`);
    assert.ok(meetingReaderCssName, `expected hud-meeting-reader-*.css in ${assetsDir}`);
    const meetingReaderChunk = outputItems.find(
      (item) => item.type === 'chunk' && item.fileName === `assets/${meetingReaderBundleName}`,
    );
    assert.ok(meetingReaderChunk, `expected chunk metadata for assets/${meetingReaderBundleName}`);
    const meetingReaderModuleIds = new Set(
      (meetingReaderChunk.moduleIds ?? []).map((id) =>
        path.relative(rootDir, id.split('?', 1)[0]).replaceAll('\\', '/'),
      ),
    );
    for (const lazyMeetingModule of [
      'src/meeting-whiteboard-tool.js',
      'src/meeting-screen-tool.js',
      'src/meeting-screen-share.js',
      'src/meeting-screen-annotation.js',
    ]) {
      assert.equal(
        meetingReaderModuleIds.has(lazyMeetingModule),
        false,
        `hud-meeting-reader chunk ${meetingReaderBundleName} must exclude lazy meeting tool ${lazyMeetingModule}`,
      );
    }
    const [meetingReaderJs, meetingReaderCss] = await Promise.all([
      readFile(path.join(assetsDir, meetingReaderBundleName), 'utf8'),
      readFile(path.join(assetsDir, meetingReaderCssName), 'utf8'),
    ]);
    for (const excludedMarker of [
      'meeting-board-minimap-canvas',
      'meeting-screen-annotation-canvas',
      'meeting-screen-fs-toolbar',
    ]) {
      assert.equal(
        meetingReaderJs.includes(excludedMarker),
        false,
        `hud-meeting-reader chunk ${meetingReaderBundleName} must not inline lazy tool marker "${excludedMarker}"`,
      );
    }
    const meetingReaderTotalBytes =
      Buffer.byteLength(meetingReaderJs, 'utf8') + Buffer.byteLength(meetingReaderCss, 'utf8');
    assert.ok(
      meetingReaderTotalBytes < 245_000,
      `hud-meeting-reader JS+CSS (${meetingReaderTotalBytes} B) exceeds 245,000 B post-split budget`,
    );

    const [hudSessionJs, hudShellJs, hudShellCss] = await Promise.all([
      readFile(path.join(assetsDir, hudSessionBundleName), 'utf8'),
      readFile(path.join(assetsDir, hudShellBundleName), 'utf8'),
      readFile(path.join(assetsDir, hudShellCssName), 'utf8'),
    ]);
    // Budget includes features merged into hud-session after the lazy split (#612, #623, #664, #673, #674, #675, #678, #681, #683, #687, #671, #655, #662, #667, #679, #682, #684, #689, #690, #692, #644, #669, #691, alebrije emote audio, #722, #726, chat inline Markdown, status auto-clear timer, meeting polls, per-zone privacy lock controls, proximity webcam lazy bridge/moderation, host megaphone/speaker spotlight controls, persisted visitor profile role/bio/links sync, chat link preview cards, and locked-arrival knock recovery + host knock queue).
    const hudSessionBytes = Buffer.byteLength(hudSessionJs, 'utf8');
    assert.ok(
      hudSessionBytes < 290_000,
      `hud-session bundle (${hudSessionBytes} B) exceeds 290,000 B post-split budget`,
    );
    assert.ok(
      hudSessionBytes <= Math.floor(290_000 * 0.9),
      `hud-session bundle (${hudSessionBytes} B) must keep at least 10% free headroom below 290,000 B`,
    );
    const hudShellJsBytes = Buffer.byteLength(hudShellJs, 'utf8');
    assert.ok(
      hudShellJsBytes < 36_400,
      `hud-shell JS (${hudShellJsBytes} B) exceeds 36,400 B post-split budget`,
    );
    assert.ok(
      hudShellJsBytes <= Math.floor(36_400 * 0.9),
      `hud-shell JS (${hudShellJsBytes} B) must keep at least 10% free headroom below 36,400 B`,
    );
    const hudShellCssBytes = Buffer.byteLength(hudShellCss, 'utf8');
    assert.ok(
      hudShellCssBytes < 60_000,
      `hud-shell CSS (${hudShellCssBytes} B) exceeds 60,000 B post-split budget`,
    );
    assert.ok(
      hudShellCssBytes <= Math.floor(60_000 * 0.9),
      `hud-shell CSS (${hudShellCssBytes} B) must keep at least 10% free headroom below 60,000 B`,
    );
    for (const deferredId of [
      'room-presence-panel-visitors',
      'room-presence-panel-rooms',
      'hud-room-host-controls',
      'voice-captions-tray',
      'chat-emoji-popover',
      'solo-welcome-banner',
      'mic-recovery',
      'connection-banner',
      'chat-mention-popover',
      'wayfinding-pill',
      'waypoint-edge-arrow',
      'webcam-blur-gate',
      'camera-recovery',
      'hud-toast-slot',
      'active-speaker-pill',
      'map-skyway-hatch',
      'map-pin-trolley',
      'map-pin-cable',
      'map-pin-landmark-undiscovered',
      'map-pin-landmark-discovered',
      'map-pin-visitor',
      'map-pin-npc',
      'map-pin-alebrije',
    ]) {
      assert.equal(
        hudShellJs.includes(`id="${deferredId}"`),
        false,
        `hud-shell JS must exclude lazy panel id "${deferredId}"`,
      );
    }
    for (const hiddenSelector of [
      '.visitor-action-card',
      '.wayfinding-pill',
      '.chat-outbox',
      '.settings-tab',
      '#roster ',
      '.voice-captions-tray',
      '.chat-emoji-popover',
      '.solo-welcome-banner',
      '.mic-recovery',
      '.connection-banner',
      '.chat-mention-popover',
      '.event-toast',
      '.hud-toast-slot',
      '.active-speaker',
      '.chat-react-bar',
      '.chat-reaction-pill',
      '.chat-edit-form',
      '.chat-delete-confirm',
      '.chat-code-block',
      '.chat-link-preview',
    ]) {
      assert.equal(
        hudShellCss.includes(hiddenSelector),
        false,
        `hud-shell CSS must exclude hidden panel selector "${hiddenSelector}"`,
      );
    }

    const entryChunk = outputItems.find(
      (item) => item.type === 'chunk' && item.fileName === `assets/${indexBundleName}`,
    );
    assert.ok(entryChunk, `expected entry chunk metadata for assets/${indexBundleName}`);
    const entryModuleIds = new Set(
      (entryChunk.moduleIds ?? []).map((id) =>
        path.relative(rootDir, id.split('?', 1)[0]).replaceAll('\\', '/'),
      ),
    );
    for (const deferredModule of [
      'src/npcs.js',
      'src/transit.js',
      'src/pathfinding.js',
      'shared/transit.js',
      'src/calavera.js',
      'src/presentation-screens.js',
      'src/city-batching.js',
      'src/batched-mesh-utils.js',
      'src/spatial-batched-runtime.js',
      'src/webcam.js',
      'shared/webcam.js',
      'src/webcam-runtime.js',
      'src/arrival-camera-preview.js',
      'src/arrival-media-check.js',
      'src/particles.js',
      'src/audio-check-ui.js',
      'src/audio-output.js',
    ]) {
      assert.equal(
        entryModuleIds.has(deferredModule),
        false,
        `entry chunk ${indexBundleName} must exclude deferred module ${deferredModule}`,
      );
    }

    const hudDeferredUiBundleName = assetFiles.find((name) =>
      /^hud-deferred-ui-.*\.js$/.test(name),
    );
    assert.ok(hudDeferredUiBundleName, `expected hud-deferred-ui-*.js in ${assetsDir}`);
    assert.equal(
      (entryChunk.imports ?? []).some(
        (imp) => path.posix.basename(imp) === hudDeferredUiBundleName,
      ),
      false,
      `entry chunk ${indexBundleName} must not statically import ${hudDeferredUiBundleName}`,
    );
    const hudDeferredUiChunk = outputItems.find(
      (item) => item.type === 'chunk' && item.fileName === `assets/${hudDeferredUiBundleName}`,
    );
    assert.ok(hudDeferredUiChunk, `expected chunk metadata for assets/${hudDeferredUiBundleName}`);
    const hudDeferredUiModuleIds = new Set(
      (hudDeferredUiChunk.moduleIds ?? []).map((id) =>
        path.relative(rootDir, id.split('?', 1)[0]).replaceAll('\\', '/'),
      ),
    );
    for (const entrySharedModule of ['src/i18n-core.js', 'src/deferred-loader.js']) {
      assert.equal(
        hudDeferredUiModuleIds.has(entrySharedModule),
        false,
        `hud-deferred-ui chunk ${hudDeferredUiBundleName} must exclude entry-shared module ${entrySharedModule}`,
      );
    }

    const districtArrivalAssetName = assetFiles.find((name) =>
      /^district-arrival-[0-9a-f]+\.json$/.test(name),
    );
    assert.ok(
      districtArrivalAssetName,
      `expected hashed district-arrival-*.json asset in ${assetsDir}`,
    );

    const districtArrivalBinAssetName = assetFiles.find((name) =>
      /^district-arrival-[0-9a-f]+\.bin$/.test(name),
    );
    assert.ok(
      districtArrivalBinAssetName,
      `expected hashed district-arrival-*.bin binary sidecar in ${assetsDir}`,
    );

    const districtNavAssetName = assetFiles.find((name) =>
      /^district-nav-[0-9a-f]+\.json$/.test(name),
    );
    assert.ok(districtNavAssetName, `expected hashed district-nav-*.json asset in ${assetsDir}`);

    const districtNavBinAssetName = assetFiles.find((name) =>
      /^district-nav-[0-9a-f]+\.bin$/.test(name),
    );
    assert.ok(
      districtNavBinAssetName,
      `expected hashed district-nav-*.bin binary sidecar in ${assetsDir}`,
    );

    const districtNpcsAssetName = assetFiles.find((name) =>
      /^district-npcs-[0-9a-f]+\.json$/.test(name),
    );
    assert.ok(districtNpcsAssetName, `expected hashed district-npcs-*.json asset in ${assetsDir}`);

    const districtNpcsBinAssetName = assetFiles.find((name) =>
      /^district-npcs-[0-9a-f]+\.bin$/.test(name),
    );
    assert.ok(
      districtNpcsBinAssetName,
      `expected hashed district-npcs-*.bin binary sidecar in ${assetsDir}`,
    );

    const districtKoAssetName = assetFiles.find((name) =>
      /^district-ko-[0-9a-f]+\.json$/.test(name),
    );
    assert.ok(districtKoAssetName, `expected hashed district-ko-*.json asset in ${assetsDir}`);

    const indexHtml = await readFile(path.join(outDir, 'index.html'), 'utf8');
    const indexJs = await readFile(path.join(assetsDir, indexBundleName), 'utf8');
    const indexCssName = assetFiles.find((name) => /^index-.*\.css$/.test(name));
    assert.ok(indexCssName, `expected index-*.css in ${assetsDir}`);
    const indexCss = await readFile(path.join(assetsDir, indexCssName), 'utf8');
    const threeJs = await readFile(path.join(assetsDir, threeBundleName), 'utf8');
    const districtArrivalJsonText = await readFile(
      path.join(assetsDir, districtArrivalAssetName),
      'utf8',
    );
    const districtArrivalBinBytes = await readFile(
      path.join(assetsDir, districtArrivalBinAssetName),
    );
    const districtNavJsonText = await readFile(path.join(assetsDir, districtNavAssetName), 'utf8');
    const districtNavBinBytes = await readFile(path.join(assetsDir, districtNavBinAssetName));
    const districtNpcsJsonText = await readFile(
      path.join(assetsDir, districtNpcsAssetName),
      'utf8',
    );
    const districtNpcsBinBytes = await readFile(path.join(assetsDir, districtNpcsBinAssetName));
    const districtKoJsonText = await readFile(path.join(assetsDir, districtKoAssetName), 'utf8');

    // Arrival district JSON + binary polyline sidecar must stay under the 26 KiB raw budget with >= 25% free headroom, and both must be preloaded in index.html.
    // (Raised from 25 KiB when the hillside expansion overlays and the two runtime infill
    // trolley stops both landed on main: 6 trolley stations + 64 spots total.)
    const arrivalJsonBytes = Buffer.byteLength(districtArrivalJsonText, 'utf8');
    const arrivalBytes = arrivalJsonBytes + districtArrivalBinBytes.byteLength;
    assert.ok(
      arrivalBytes < 26 * 1024,
      `district-arrival JSON + binary (${arrivalBytes} bytes) exceeds 26 KiB (26,624 B) raw budget`,
    );
    assert.ok(
      arrivalBytes <= Math.floor(26 * 1024 * 0.75),
      `district-arrival JSON + binary (${arrivalBytes} bytes) must keep at least 25% free headroom below 26,624 B`,
    );
    assert.ok(
      indexHtml.includes(districtArrivalAssetName),
      `index.html must preload ${districtArrivalAssetName}`,
    );
    assert.ok(
      indexHtml.includes(districtArrivalBinAssetName),
      `index.html must preload ${districtArrivalBinAssetName}`,
    );

    // Deferred nav district JSON + binary table sidecar must stay under 85% of the 300 KB raw budget (255,000 B) with >= 25% free headroom, and never be preloaded in index.html.
    const navJsonBytes = Buffer.byteLength(districtNavJsonText, 'utf8');
    const navBytes = navJsonBytes + districtNavBinBytes.byteLength;
    assert.ok(
      navBytes < 255_000,
      `district-nav JSON + binary (${navBytes} bytes) exceeds 85% of 300,000 B budget (255,000 B)`,
    );
    assert.ok(
      navBytes <= Math.floor(255_000 * 0.75),
      `district-nav JSON + binary (${navBytes} bytes) must keep at least 25% free headroom below 255,000 B`,
    );
    assert.equal(
      indexHtml.includes(districtNavAssetName),
      false,
      `index.html must not preload deferred ${districtNavAssetName}`,
    );
    assert.equal(
      indexHtml.includes(districtNavBinAssetName),
      false,
      `index.html must not preload deferred ${districtNavBinAssetName}`,
    );

    // Deferred district-npcs JSON + binary patrol sidecar must stay under the 16 KiB raw budget with >= 25% free headroom, and never be preloaded in index.html.
    const npcsJsonBytes = Buffer.byteLength(districtNpcsJsonText, 'utf8');
    const npcsBytes = npcsJsonBytes + districtNpcsBinBytes.byteLength;
    assert.ok(
      npcsBytes < 16 * 1024,
      `district-npcs JSON + binary (${npcsBytes} bytes) exceeds 16 KiB (16,384 B) raw budget`,
    );
    assert.ok(
      npcsBytes <= Math.floor(16 * 1024 * 0.75),
      `district-npcs JSON + binary (${npcsBytes} bytes) must keep at least 25% free headroom below 16,384 B`,
    );
    assert.equal(
      indexHtml.includes(districtNpcsAssetName),
      false,
      `index.html must not preload deferred ${districtNpcsAssetName}`,
    );
    assert.equal(
      indexHtml.includes(districtNpcsBinAssetName),
      false,
      `index.html must not preload deferred ${districtNpcsBinAssetName}`,
    );

    // district-ko-*.json must be referenced by index bundle for lazy loading, never preloaded in index.html.
    assert.ok(
      indexJs.includes(districtKoAssetName),
      `expected index bundle to reference emitted ${districtKoAssetName}`,
    );
    assert.equal(
      indexHtml.includes(districtKoAssetName),
      false,
      `index.html must not preload deferred ${districtKoAssetName}`,
    );

    // Dynamic locale, HUD shell, and character chunks must never be preloaded in index.html or merged into index-*.js.
    for (const prefix of [
      'character-',
      'presence-',
      'voice-badge-',
      'i18n-en-hud-',
      'i18n-en-meeting-',
      'i18n-en-map-',
      'i18n-en-help-',
      'i18n-en-invite-',
      'i18n-en-photo-',
      'i18n-en-quick-jump-',
      'i18n-en-onboarding-',
      'i18n-en-captions-',
      'i18n-en-webcam-',
      'i18n-en-wayfinding-',
      'i18n-en-moderation-',
      'i18n-en-toast-',
      'i18n-en-room-',
      'i18n-en-roster-',
      'i18n-ko-startup-',
      'i18n-ko-hud-',
      'i18n-ko-meeting-',
      'i18n-ko-map-',
      'i18n-ko-help-',
      'i18n-ko-invite-',
      'i18n-ko-photo-',
      'i18n-ko-quick-jump-',
      'i18n-ko-onboarding-',
      'i18n-ko-captions-',
      'i18n-ko-webcam-',
      'i18n-ko-wayfinding-',
      'i18n-ko-moderation-',
      'i18n-ko-toast-',
      'i18n-ko-room-',
      'i18n-ko-roster-',
      'locale-data-shared-',
      'locale-data-en-',
      'locale-data-ko-',
      'npc-dialogue-en-',
      'npc-dialogue-ko-',
      'hud-deferred-ui-',
      'hud-shell-',
      'expansion-overlays-',
      'gothic-castle-modules-',
      'wizarding-village-modules-',
      'npcs-',
      'transit-',
      'particles-',
      'arrival-media-check-',
      'calavera-',
      'pathfinding-',
      'presentation-screens-',
      'city-batching-',
      'batched-mesh-utils-',
      'spatial-batched-runtime-',
    ]) {
      assert.equal(
        indexHtml.includes(prefix),
        false,
        `index.html must not preload dynamic chunk ${prefix}*.js`,
      );
    }
    for (const characterInternal of [
      'visitorCard.openNameplateAria',
      'visitor-name-quiet',
      'visitor-hand-raised',
      'status-busy',
      'status-dnd',
    ]) {
      assert.equal(
        indexJs.includes(characterInternal),
        false,
        `index bundle must exclude character/presence/voice-badge code (${characterInternal})`,
      );
    }
    assert.equal(
      indexJs.includes('마리골드 꽃잎을 따라오세요.'),
      false,
      'index bundle must not embed Korean UI catalog strings from i18n-ko-startup.js',
    );
    assert.equal(
      indexJs.includes('CIUDAD DE LOS MUERTOS · 도시 안내'),
      false,
      'index bundle must not embed Korean meeting slide strings from presentation-screens.js',
    );
    assert.equal(
      indexJs.includes('Guide Guitarist'),
      false,
      'index bundle must not embed English entity overlays from locale-data-en.js',
    );
    // Regression guard: post-entry English strings (map.*, help.*, photo.*) must stay in i18n-en-hud-*.js.
    for (const postEntryCopy of [
      'Every item in this filter has been discovered!',
      'Controls & shortcuts',
      'Capture postcard',
    ]) {
      assert.equal(
        indexJs.includes(postEntryCopy),
        false,
        `index bundle must exclude post-entry translation "${postEntryCopy}"`,
      );
    }

    const enHudChunkName = assetFiles.find((name) => /^i18n-en-hud-.*\.js$/.test(name));
    const koStartupChunkName = assetFiles.find((name) => /^i18n-ko-startup-.*\.js$/.test(name));
    const koHudChunkName = assetFiles.find((name) => /^i18n-ko-hud-.*\.js$/.test(name));
    const enHudJs = await readFile(path.join(assetsDir, enHudChunkName), 'utf8');
    const koStartupJs = await readFile(path.join(assetsDir, koStartupChunkName), 'utf8');
    const koHudJs = await readFile(path.join(assetsDir, koHudChunkName), 'utf8');
    const enHudBytes = Buffer.byteLength(enHudJs, 'utf8');
    assert.ok(
      enHudBytes < 60_000,
      `i18n-en-hud (${enHudBytes} B) exceeds 60,000 B post-split budget`,
    );
    assert.ok(
      enHudBytes <= Math.floor(60_000 * 0.9),
      `i18n-en-hud (${enHudBytes} B) must keep at least 10% free headroom below 60,000 B`,
    );
    const koHudBytes = Buffer.byteLength(koHudJs, 'utf8');
    assert.ok(
      koHudBytes < 72_000,
      `i18n-ko-hud (${koHudBytes} B) exceeds 72,000 B post-split budget`,
    );
    assert.ok(
      koHudBytes <= Math.floor(72_000 * 0.9),
      `i18n-ko-hud (${koHudBytes} B) must keep at least 10% free headroom below 72,000 B`,
    );
    assert.ok(
      Buffer.byteLength(koStartupJs, 'utf8') < Buffer.byteLength(koHudJs, 'utf8') / 3,
      `i18n-ko-startup (${Buffer.byteLength(koStartupJs, 'utf8')} B) should be much smaller than i18n-ko-hud (${Buffer.byteLength(koHudJs, 'utf8')} B)`,
    );
    assert.equal(
      koStartupJs.includes('이 필터의 모든 항목을 발견했습니다!'),
      false,
      'i18n-ko-startup chunk must exclude post-entry map.* Korean strings',
    );

    // Regression guard: locale-data-{en,ko} must ship only compact NPC roles and exclude NPC dialogue lines/context.
    const localeDataEnChunkName = assetFiles.find((name) => /^locale-data-en-.*\.js$/.test(name));
    const localeDataKoChunkName = assetFiles.find((name) => /^locale-data-ko-.*\.js$/.test(name));
    const npcDialogueEnChunkName = assetFiles.find((name) => /^npc-dialogue-en-.*\.js$/.test(name));
    const npcDialogueKoChunkName = assetFiles.find((name) => /^npc-dialogue-ko-.*\.js$/.test(name));
    const localeDataEnJs = await readFile(path.join(assetsDir, localeDataEnChunkName), 'utf8');
    const localeDataKoJs = await readFile(path.join(assetsDir, localeDataKoChunkName), 'utf8');
    const npcDialogueEnJs = await readFile(path.join(assetsDir, npcDialogueEnChunkName), 'utf8');
    const npcDialogueKoJs = await readFile(path.join(assetsDir, npcDialogueKoChunkName), 'utf8');
    assert.equal(
      localeDataEnJs.includes('Welcome across the Marigold Bridge'),
      false,
      'locale-data-en chunk must exclude lazy-loaded English NPC dialogue lines',
    );
    assert.equal(
      localeDataKoJs.includes('마리골드 다리를 건너 환상의 도시에 온 걸 환영해!'),
      false,
      'locale-data-ko chunk must exclude lazy-loaded Korean NPC dialogue lines',
    );
    assert.ok(
      npcDialogueEnJs.includes('Welcome across the Marigold Bridge'),
      'npc-dialogue-en chunk must contain English NPC dialogue lines',
    );
    assert.ok(
      npcDialogueKoJs.includes('마리골드 다리를 건너 환상의 도시에 온 걸 환영해!'),
      'npc-dialogue-ko chunk must contain Korean NPC dialogue lines',
    );

    // Main JS entry must stay under the post-split byte budget with >= 10% free headroom (excludes Three.js, district.json, post-entry i18n chunks, post-entry HUD session, hud-deferred-ui, room switcher, npcs/transit/pathfinding/calavera, ambient particles, pre-join media check, webcam capture/preview, gothic-colliders, and deferred features; includes i18n-core.js, entry helpers, and shared chunk preload manifest entries).
    const indexBytes = Buffer.byteLength(indexJs, 'utf8');
    assert.ok(
      indexBytes < 175_000,
      `index bundle (${indexBytes} bytes) exceeds 175,000 B post-split budget; i18n-en-hud, Three.js, hud-session, hud-deferred-ui, room-switcher, npcs, transit, particles, arrival-media-check, webcam, or deferred modules may have merged back in`,
    );
    assert.ok(
      indexBytes <= Math.floor(175_000 * 0.9),
      `index bundle (${indexBytes} bytes) must keep at least 10% free headroom below 175,000 B`,
    );
    // Cold-start non-Three.js JS closure (index-*.js plus all transitive static imports except three-*.js) must stay under 180,000 B with >= 10% free headroom so future chunks cannot hide cold-start bytes outside index-*.js.
    const jsChunksByFileName = new Map(
      outputItems.filter((item) => item.type === 'chunk').map((item) => [item.fileName, item]),
    );
    const coldStartVisited = new Set([entryChunk.fileName]);
    const coldStartQueue = [entryChunk];
    let coldStartNonThreeBytes = 0;
    const coldStartNonThreeNames = [];
    while (coldStartQueue.length > 0) {
      const chunk = coldStartQueue.shift();
      const baseName = path.posix.basename(chunk.fileName);
      if (baseName === threeBundleName) continue;
      coldStartNonThreeBytes += Buffer.byteLength(chunk.code, 'utf8');
      coldStartNonThreeNames.push(baseName);
      for (const imp of chunk.imports ?? []) {
        if (coldStartVisited.has(imp)) continue;
        coldStartVisited.add(imp);
        const importedChunk = jsChunksByFileName.get(imp);
        if (importedChunk) coldStartQueue.push(importedChunk);
      }
    }
    assert.ok(
      coldStartNonThreeBytes < 180_000,
      `cold-start non-Three.js JS closure (${coldStartNonThreeBytes} bytes across ${coldStartNonThreeNames.join(', ')}) exceeds 180,000 B budget`,
    );
    assert.ok(
      coldStartNonThreeBytes <= Math.floor(180_000 * 0.9),
      `cold-start non-Three.js JS closure (${coldStartNonThreeBytes} bytes across ${coldStartNonThreeNames.join(', ')}) must keep at least 10% free headroom below 180,000 B`,
    );
    // Main render-blocking CSS must exclude lazy webcam bubble/preview styles and stay under 34,000 B.
    for (const deferredCssSelector of [
      '.webcam-bubble',
      '#camera-toggle',
      '.camera-preview-frame',
    ]) {
      assert.equal(
        indexCss.includes(deferredCssSelector),
        false,
        `index CSS ${indexCssName} must exclude deferred selector "${deferredCssSelector}"`,
      );
    }
    assert.ok(
      Buffer.byteLength(indexCss, 'utf8') < 34_000,
      `index CSS (${Buffer.byteLength(indexCss, 'utf8')} bytes) exceeds 34,000 B budget; lazy webcam or HUD styles may have merged back in`,
    );
    assert.ok(
      Buffer.byteLength(threeJs, 'utf8') > 400_000,
      `three vendor chunk (${Buffer.byteLength(threeJs, 'utf8')} bytes) is unexpectedly small`,
    );
    assert.ok(
      indexJs.includes(threeBundleName),
      `expected index bundle to import ${threeBundleName}`,
    );
    assert.ok(
      indexJs.includes(districtArrivalAssetName),
      `expected index bundle to reference emitted ${districtArrivalAssetName}`,
    );
    assert.ok(
      indexJs.includes(districtArrivalBinAssetName),
      `expected index bundle to reference emitted ${districtArrivalBinAssetName}`,
    );
    assert.ok(
      indexJs.includes(districtNavAssetName),
      `expected index bundle to reference emitted ${districtNavAssetName}`,
    );
    assert.ok(
      indexJs.includes(districtNavBinAssetName),
      `expected index bundle to reference emitted ${districtNavBinAssetName}`,
    );

    // Neither the main JS bundle nor the emitted client JSONs may contain client-dead keys
    for (const key of DEAD_CLIENT_KEYS) {
      assert.equal(
        indexJs.includes(key),
        false,
        `index bundle must not contain dead client key "${key}"`,
      );
      assert.equal(
        districtArrivalJsonText.includes(`"${key}"`),
        false,
        `arrival JSON must not contain dead key "${key}"`,
      );
      assert.equal(
        districtNavJsonText.includes(`"${key}"`),
        false,
        `nav JSON must not contain dead key "${key}"`,
      );
    }

    const parsedArrival = JSON.parse(districtArrivalJsonText);
    const parsedNav = JSON.parse(districtNavJsonText);
    const parsedNpcs = JSON.parse(districtNpcsJsonText);
    const parsedKo = JSON.parse(districtKoJsonText);
    for (const key of DEAD_CLIENT_KEYS) {
      assert.equal(
        Object.hasOwn(parsedArrival, key),
        false,
        `parsed arrival JSON must not have "${key}"`,
      );
      assert.equal(Object.hasOwn(parsedNav, key), false, `parsed nav JSON must not have "${key}"`);
      assert.equal(
        Object.hasOwn(parsedNpcs, key),
        false,
        `parsed npcs JSON must not have "${key}"`,
      );
    }
    assert.deepEqual(
      Object.keys(parsedArrival).sort(),
      [...EXPECTED_ARRIVAL_KEYS].sort(),
      'parsed arrival JSON must contain exact arrival keys',
    );
    assert.deepEqual(
      Object.keys(parsedNav).sort(),
      [...EXPECTED_NAV_KEYS].sort(),
      'parsed nav JSON must contain exact navigation keys',
    );
    assert.deepEqual(
      Object.keys(parsedNpcs).sort(),
      [...EXPECTED_NPCS_KEYS].sort(),
      'parsed npcs JSON must contain exact npcs keys',
    );
    assert.equal(parsedArrival.doorwayCount, district.entrances.length);
    assert.equal(parsedArrival.benchCount, district.benches.length);
    assert.equal(parsedArrival.eventCount, district.events.length);
    assert.equal(parsedArrival.npcCount, district.npcs.length);
    assert.ok(
      Array.isArray(parsedArrival.strings) && parsedArrival.strings.length > 0,
      'expected interned strings table in compacted arrival JSON',
    );
    assert.equal(parsedArrival.spots.length, district.spots.length);
    assert.equal(parsedArrival.fountains.length, district.fountains.length);
    assert.equal(parsedArrival.meetingScreens.length, district.meetingScreens.length);
    assert.ok(
      parsedArrival.spots.every((s) => Array.isArray(s)),
      'expected compacted positional tuple spots in arrival JSON',
    );
    assert.ok(
      parsedArrival.fountains.every((f) => Array.isArray(f)),
      'expected compacted positional tuple fountains in arrival JSON',
    );
    assert.ok(
      parsedArrival.meetingScreens.every((m) => Array.isArray(m)),
      'expected compacted positional tuple meetingScreens in arrival JSON',
    );
    assert.ok(
      Array.isArray(parsedArrival.transit),
      'expected compacted positional tuple transit in arrival JSON',
    );
    assert.ok(
      Array.isArray(parsedNpcs.strings) && parsedNpcs.strings.length > 0,
      'expected interned strings table in compacted npcs JSON',
    );
    assert.equal(parsedNpcs.npcs.length, district.npcs.length);
    assert.ok(
      parsedNpcs.npcs.every((n) => Array.isArray(n)),
      'expected compacted positional tuple npcs in npcs JSON',
    );
    assert.equal(parsedNav.benches.length, district.benches.length);
    assert.equal(parsedNav.events.length, district.events.length);
    assert.equal(parsedNav.speakers.length, district.speakers.length);
    assert.equal(parsedNav.alebrijes.length, district.alebrijes.length);
    assert.equal(parsedNav.overlays.length, district.overlays.length);

    // Interned region table is emitted in nav JSON; geometry tables are packed in the binary sidecar.
    assert.ok(
      Array.isArray(parsedNav.regions) && parsedNav.regions.length > 0,
      'expected top-level regions string table in compacted nav JSON',
    );

    const expandedArrivalData = expandDistrictArrival(
      structuredClone(parsedArrival),
      districtArrivalBinBytes,
    );
    assert.equal(Object.hasOwn(expandedArrivalData, 'strings'), false);
    assert.equal(Object.hasOwn(expandedArrivalData, 'npcs'), false);
    assert.equal(expandedArrivalData.spots.length, district.spots.length);
    assert.equal(expandedArrivalData.npcCount, district.npcs.length);

    const expandedNpcsData = expandDistrictNpcs(structuredClone(parsedNpcs), districtNpcsBinBytes);
    assert.equal(Object.hasOwn(expandedNpcsData, 'strings'), false);
    assert.equal(expandedNpcsData.npcs.length, district.npcs.length);

    const round2 = (v) => {
      const r = Math.round(v * 100) / 100;
      return Object.is(r, -0) ? 0 : r;
    };

    for (let i = 0; i < expandedArrivalData.spots.length; i++) {
      const orig = district.spots[i];
      const spot = expandedArrivalData.spots[i];
      assert.equal(spot.id, orig.id);
      assert.equal(spot.x, round2(orig.x));
      assert.equal(spot.north, round2(orig.north));
      assert.equal(spot.floor, round2(orig.floor));
      assert.equal(spot.radius, round2(orig.radius));
      assert.equal(spot.kind, orig.kind);
      assert.equal(spot.event, orig.event);
      assert.equal(Boolean(spot.sit), Boolean(orig.sit));
      assert.equal(Object.hasOwn(spot, 'name'), false, `spot ${spot.id} must omit inline name`);
      assert.equal(
        Object.hasOwn(spot, 'subtitle'),
        false,
        `spot ${spot.id} must omit inline subtitle`,
      );
      assert.equal(Object.hasOwn(spot, 'action'), false, `spot ${spot.id} must omit inline action`);
    }

    for (let i = 0; i < expandedNpcsData.npcs.length; i++) {
      const orig = district.npcs[i];
      const npc = expandedNpcsData.npcs[i];
      assert.equal(npc.id, orig.id);
      assert.equal(npc.name, orig.name);
      assert.equal(npc.color, orig.color);
      assert.equal(npc.hat, orig.hat);
      assert.equal(npc.prop, orig.prop);
      assert.equal(npc.floor, round2(orig.floor));
      assert.equal(npc.speed, round2(orig.speed));
      assert.deepEqual(
        npc.path,
        orig.path.map((pt) => pt.map((v) => round2(v))),
      );
      assert.equal(npc.seatBenchId, orig.seatBenchId);
      assert.equal(npc.seatSlotIndex, orig.seatSlotIndex);
      assert.equal(Object.hasOwn(npc, 'role'), false, `npc ${npc.id} must omit inline role`);
      assert.equal(Object.hasOwn(npc, 'lines'), false, `npc ${npc.id} must omit inline lines`);
    }

    assert.equal(expandedArrivalData.fountains.length, district.fountains.length);
    for (let i = 0; i < expandedArrivalData.fountains.length; i++) {
      const orig = district.fountains[i];
      const f = expandedArrivalData.fountains[i];
      assert.deepEqual(f, {
        x: round2(orig.x),
        north: round2(orig.north),
        floor: round2(orig.floor),
        radius: round2(orig.radius),
        color: orig.color,
      });
    }

    assert.equal(expandedArrivalData.meetingScreens.length, district.meetingScreens.length);
    for (let i = 0; i < expandedArrivalData.meetingScreens.length; i++) {
      const orig = district.meetingScreens[i];
      const m = expandedArrivalData.meetingScreens[i];
      assert.deepEqual(m, {
        spotId: orig.spotId,
        x: round2(orig.x),
        y: round2(orig.y),
        north: round2(orig.north),
      });
    }

    assert.deepEqual(
      expandedArrivalData.transit.trolley.points,
      district.transit.trolley.points.map((pt) => pt.map((v) => round2(v))),
    );
    assert.deepEqual(
      expandedArrivalData.transit.trolley.stations,
      district.transit.trolley.stations.map((st) => ({
        id: st.id,
        name: st.name,
        t: round2(st.t),
        track: st.track.map((v) => round2(v)),
        platform: st.platform.map((v) => round2(v)),
      })),
    );
    assert.deepEqual(
      expandedArrivalData.transit.trolley.vehicles,
      district.transit.trolley.vehicles.map((v) => ({
        id: v.id,
        name: v.name,
        body: v.body,
        trim: v.trim,
        stripe: v.stripe,
        offset: round2(v.offset),
      })),
    );
    assert.equal(expandedArrivalData.transit.cablecars.length, district.transit.cablecars.length);
    for (let i = 0; i < expandedArrivalData.transit.cablecars.length; i++) {
      const orig = district.transit.cablecars[i];
      const cc = expandedArrivalData.transit.cablecars[i];
      assert.deepEqual(cc, {
        id: orig.id,
        name: orig.name,
        start: {
          name: orig.start.name,
          pos: orig.start.pos.map((v) => round2(v)),
          platform: orig.start.platform.map((v) => round2(v)),
        },
        end: {
          name: orig.end.name,
          pos: orig.end.pos.map((v) => round2(v)),
          platform: orig.end.platform.map((v) => round2(v)),
        },
        points: orig.points.map((pt) => pt.map((v) => round2(v))),
        color: orig.color,
      });
    }
    assert.equal(
      Object.hasOwn(parsedKo, 'npcs'),
      false,
      'district-ko must omit duplicate npcs (served by locale-data-ko)',
    );
    assert.deepEqual(
      Object.keys(parsedKo).sort(),
      ['alebrijes', 'events'],
      'district-ko must only contain events and alebrijes',
    );

    const expandedNavData = expandDistrictNav(structuredClone(parsedNav), districtNavBinBytes);
    assert.equal(expandedNavData.walks.length, district.walks.length);
    assert.equal(expandedNavData.quads.length, district.quads.length);
    assert.equal(expandedNavData.boxes.length, district.boxes.length);
    assert.equal(expandedNavData.obbs.length, district.obbs.length);
    assert.equal(expandedNavData.circles.length, district.circles.length);
    for (let w = 0; w < expandedNavData.walks.length; w++) {
      const orig = district.walks[w];
      const comp = expandedNavData.walks[w];
      assert.equal(comp.length, orig.length);
      assert.equal(comp[0], orig[0]);
      for (let c = 1; c < orig.length; c++) {
        assert.equal(comp[c], typeof orig[c] === 'number' ? round2(orig[c]) : orig[c]);
      }
    }
    for (let q = 0; q < expandedNavData.quads.length; q++) {
      assert.equal(expandedNavData.quads[q][0], district.quads[q][0]);
      for (let c = 1; c < district.quads[q].length; c++) {
        assert.equal(expandedNavData.quads[q][c], round2(district.quads[q][c]));
      }
    }
    for (let b = 0; b < expandedNavData.benches.length; b++) {
      const expectedRuntime = Boolean(district.benches[b].runtime);
      assert.equal(expandedNavData.benches[b].id, district.benches[b].id);
      assert.equal(expandedNavData.benches[b].label, district.benches[b].label);
      assert.equal(Boolean(expandedNavData.benches[b].runtime), expectedRuntime);
      if (expectedRuntime) {
        assert.equal(parsedNav.benches[b].length, 8);
        assert.equal(parsedNav.benches[b][7], 1);
        assert.equal(expandedNavData.benches[b].runtime, true);
      } else {
        assert.equal(parsedNav.benches[b].length, 7);
        assert.equal(Object.hasOwn(expandedNavData.benches[b], 'runtime'), false);
      }
    }

    for (const ev of parsedNav.events) {
      assert.equal(Object.hasOwn(ev, 'title'), false, `event ${ev.id} must omit inline title`);
      assert.equal(Object.hasOwn(ev, 'detail'), false, `event ${ev.id} must omit inline detail`);
      assert.ok(parsedKo.events[ev.id], `district-ko must include event ${ev.id}`);
    }
    assert.equal(Object.keys(parsedKo.events).length, district.events.length);
    for (const al of parsedNav.alebrijes) {
      assert.equal(Object.hasOwn(al, 'name'), false, `alebrije ${al.id} must omit inline name`);
      assert.equal(Object.hasOwn(al, 'lore'), false, `alebrije ${al.id} must omit inline lore`);
      assert.ok(parsedKo.alebrijes[al.id], `district-ko must include alebrije ${al.id}`);
    }
    assert.equal(Object.keys(parsedKo.alebrijes).length, district.alebrijes.length);

    // OBB rotation cos/sin (indices 4 and 5) keep 4-decimal precision while coordinates round to 2 decimals.
    let sawFourDecimalObb = false;
    for (let i = 0; i < expandedNavData.obbs.length; i++) {
      const orig = district.obbs[i];
      const comp = expandedNavData.obbs[i];
      assert.equal(comp[4], Math.round(orig[4] * 10_000) / 10_000);
      assert.equal(comp[5], Math.round(orig[5] * 10_000) / 10_000);
      if (
        Math.round(comp[4] * 100) / 100 !== comp[4] ||
        Math.round(comp[5] * 100) / 100 !== comp[5]
      ) {
        sawFourDecimalObb = true;
      }
      for (const idx of [0, 1, 2, 3, 6, 7]) {
        assert.equal(comp[idx], Math.round(orig[idx] * 100) / 100);
      }
    }
    assert.equal(sawFourDecimalObb, true, 'expected 4-decimal OBB cos/sin values to be preserved');

    // Expanding compacted nav data and merging arrival transit restores full navigation behavior.
    const expanded = {
      ...expandedArrivalData,
      ...expandedNavData,
    };
    const expandedNav = createNavigation(expanded);
    assert.equal(expandedNav.regionAt(0, 74, 0.9)?.[0], 'Plaza of Memories');
    assert.equal(expandedNav.floorAt(0, 74, 0.9), 0.9);
    assert.equal(expandedNav.canStand(0, 74, 0.9), true);
    assert.ok(expandedNav.allTransitPlatforms().length >= 8);

    // Only the two glTF Draco decoder assets should be emitted (no standalone non-glTF decoders)
    const dracoWasmFiles = assetFiles.filter((name) => /^draco_decoder-.*\.wasm$/.test(name));
    const dracoWrapperFiles = assetFiles.filter((name) => /^draco_wasm_wrapper-.*\.js$/.test(name));
    const dracoJsFiles = assetFiles.filter((name) => /^draco_decoder-.*\.js$/.test(name));

    assert.equal(
      dracoWasmFiles.length,
      1,
      `expected 1 draco_decoder-*.wasm, found ${dracoWasmFiles.join(', ')}`,
    );
    assert.equal(
      dracoWrapperFiles.length,
      1,
      `expected 1 draco_wasm_wrapper-*.js, found ${dracoWrapperFiles.join(', ')}`,
    );
    assert.equal(
      dracoJsFiles.length,
      0,
      `expected 0 draco_decoder-*.js, found ${dracoJsFiles.join(', ')}`,
    );

    const sha256 = async (filePath) =>
      createHash('sha256')
        .update(await readFile(filePath))
        .digest('hex');
    const gltfDracoDir = path.join(rootDir, 'node_modules/three/examples/jsm/libs/draco/gltf');

    assert.equal(
      await sha256(path.join(assetsDir, dracoWasmFiles[0])),
      await sha256(path.join(gltfDracoDir, 'draco_decoder.wasm')),
      'emitted draco_decoder-*.wasm must match Three.js glTF Draco WASM binary',
    );
    assert.equal(
      await sha256(path.join(assetsDir, dracoWrapperFiles[0])),
      await sha256(path.join(gltfDracoDir, 'draco_wasm_wrapper.js')),
      'emitted draco_wasm_wrapper-*.js must match Three.js glTF Draco WASM wrapper',
    );
    const emittedJsChunks = await Promise.all(
      assetFiles
        .filter((name) => name.endsWith('.js') && !/^draco_wasm_wrapper-/.test(name))
        .map((name) => readFile(path.join(assetsDir, name), 'utf8')),
    );
    assert.ok(
      emittedJsChunks.some((chunk) => chunk.includes(dracoWasmFiles[0])),
      `expected an emitted JS chunk to reference ${dracoWasmFiles[0]}`,
    );
    assert.ok(
      emittedJsChunks.some((chunk) => chunk.includes(dracoWrapperFiles[0])),
      `expected an emitted JS chunk to reference ${dracoWrapperFiles[0]}`,
    );

    // KTX2Loader and its Basis/ZSTD decoders must stay out of the production bundle
    // while ciudad.glb and procedural PBR materials use zero .ktx2 textures.
    const basisTranscoderFiles = assetFiles.filter((name) => /^basis_transcoder-/.test(name));
    assert.deepEqual(
      basisTranscoderFiles,
      [],
      `expected 0 basis_transcoder-* assets, found ${basisTranscoderFiles.join(', ')}`,
    );
    const threeChunk = outputItems.find(
      (item) => item.type === 'chunk' && item.fileName === `assets/${threeBundleName}`,
    );
    assert.ok(threeChunk, `expected chunk metadata for assets/${threeBundleName}`);
    const threeModuleIds = (threeChunk.moduleIds ?? []).map((id) =>
      path.relative(rootDir, id.split('?', 1)[0]).replaceAll('\\', '/'),
    );
    const unexpectedKtx2Modules = threeModuleIds.filter((id) => /(?:KTX2Loader|zstddec)/i.test(id));
    assert.deepEqual(
      unexpectedKtx2Modules,
      [],
      `expected ${threeBundleName} to exclude KTX2Loader and zstddec modules, found ${unexpectedKtx2Modules.join(', ')}`,
    );
    const threeBundleJs = await readFile(path.join(assetsDir, threeBundleName), 'utf8');
    assert.equal(
      threeBundleJs.includes('THREE.KTX2Loader'),
      false,
      `${threeBundleName} must not bundle KTX2Loader`,
    );
    assert.equal(
      /zstddec|ZSTDDecoder/i.test(threeBundleJs),
      false,
      `${threeBundleName} must not bundle zstddec`,
    );
    assert.equal(
      threeBundleJs.includes('basis_transcoder'),
      false,
      `${threeBundleName} must not reference basis_transcoder`,
    );

    // MediaPipe tasks-vision assets must be emitted in a deterministic hashed directory
    // and that exact base path must be injected into the built webcam-blur chunk.
    assert.equal(
      assetFiles.includes('tasks-vision'),
      false,
      'production build must not emit unhashed assets/tasks-vision/ directory',
    );
    const tasksVisionDirs = assetFiles.filter((name) => /^tasks-vision-[0-9a-f]{8}$/.test(name));
    assert.equal(
      tasksVisionDirs.length,
      1,
      `expected 1 hashed tasks-vision-<hash> directory, found ${tasksVisionDirs.join(', ')}`,
    );
    const tasksVisionDir = tasksVisionDirs[0];
    const expectedTasksVisionFiles = [
      'selfie_segmenter_landscape.tflite',
      'vision_wasm_internal.js',
      'vision_wasm_internal.wasm',
    ];
    const emittedTasksVisionFiles = (await readdir(path.join(assetsDir, tasksVisionDir))).sort();
    assert.deepEqual(
      emittedTasksVisionFiles,
      expectedTasksVisionFiles,
      `expected all 3 tasks-vision files in assets/${tasksVisionDir}/`,
    );
    const tasksVisionSrcDirs = {
      'selfie_segmenter_landscape.tflite': path.join(rootDir, 'src/assets/tasks-vision'),
      'vision_wasm_internal.js': path.join(rootDir, 'node_modules/@mediapipe/tasks-vision/wasm'),
      'vision_wasm_internal.wasm': path.join(rootDir, 'node_modules/@mediapipe/tasks-vision/wasm'),
    };
    const tasksVisionHash = createHash('sha256');
    for (const fileName of expectedTasksVisionFiles) {
      tasksVisionHash.update(fileName);
      tasksVisionHash.update('\0');
      tasksVisionHash.update(await readFile(path.join(tasksVisionSrcDirs[fileName], fileName)));
      tasksVisionHash.update('\0');
    }
    assert.equal(
      tasksVisionDir,
      `tasks-vision-${tasksVisionHash.digest('hex').slice(0, 8)}`,
      'tasks-vision directory hash must match deterministic SHA-256 over sorted filenames and contents',
    );
    const expectedTasksVisionBase = `/assets/${tasksVisionDir}/`;
    const webcamBlurBundleName = assetFiles.find((name) => /^webcam-blur-.*\.js$/.test(name));
    assert.ok(webcamBlurBundleName, `expected webcam-blur-*.js chunk in ${assetsDir}`);
    const webcamBlurJs = await readFile(path.join(assetsDir, webcamBlurBundleName), 'utf8');
    assert.ok(
      webcamBlurJs.includes(expectedTasksVisionBase),
      `expected ${webcamBlurBundleName} to embed hashed base path ${expectedTasksVisionBase}`,
    );
    assert.equal(
      webcamBlurJs.includes('/assets/tasks-vision/'),
      false,
      `${webcamBlurBundleName} must not embed unhashed /assets/tasks-vision/ fallback in production build`,
    );
    assert.equal(
      webcamBlurJs.includes('odml.pa.googleapis.com'),
      false,
      `${webcamBlurBundleName} must not embed external odml.pa.googleapis.com telemetry endpoint`,
    );
  } finally {
    await rm(outDir, { recursive: true, force: true });
  }
});

test('navigation-core builds the spatial index lazily on first spatial query', () => {
  const nav = createNavigation(district);
  assert.equal(
    nav.isIndexed(),
    false,
    'spatial index must not be built before first spatial query',
  );

  // allTransitPlatforms reads transit metadata without building the spatial grid
  const platforms = nav.allTransitPlatforms();
  assert.ok(platforms.length >= 8, `expected 8+ transit platforms, got ${platforms.length}`);
  assert.equal(nav.isIndexed(), false, 'allTransitPlatforms must not trigger spatial indexing');

  // First spatial query builds the index and returns exact geometry
  const region = nav.regionAt(0, 74, 0.9);
  assert.equal(nav.isIndexed(), true, 'first spatial query must build the spatial index');
  assert.equal(region?.[0], 'Plaza of Memories');
  assert.equal(nav.floorAt(0, 74, 0.9), 0.9);
});

test('runtime src/ modules import i18n-core.js instead of the full i18n.js compatibility wrapper', async () => {
  const srcDir = path.join(rootDir, 'src');
  const entries = await readdir(srcDir);
  const offenders = [];
  for (const name of entries) {
    if (!name.endsWith('.js') || name === 'i18n.js') continue;
    const source = await readFile(path.join(srcDir, name), 'utf8');
    if (/from\s+['"]\.\/i18n\.js['"]/.test(source)) {
      offenders.push(`src/${name}`);
    }
  }
  assert.deepEqual(
    offenders,
    [],
    `runtime modules must import ./i18n-core.js to keep locale-data lazy-loaded: ${offenders.join(', ')}`,
  );
});

const PUBLIC_ASSETS_ALLOWLIST = ['ciudad.glb'];
const PUBLIC_ASSETS_BYTE_CEILING = 1_480_000;

async function collectFilesRecursive(dir, baseDir = dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await collectFilesRecursive(fullPath, baseDir)));
    } else if (entry.isFile()) {
      const relPath = path.relative(baseDir, fullPath).replaceAll('\\', '/');
      const { size } = await stat(fullPath);
      files.push({ relPath, size });
    }
  }
  return files;
}

test('public/assets/ stays within strict static asset allowlist and byte ceiling', async () => {
  const publicAssetsDir = path.join(rootDir, 'public', 'assets');
  const files = await collectFilesRecursive(publicAssetsDir);
  const relPaths = files.map((f) => f.relPath).sort();
  assert.deepEqual(
    relPaths,
    [...PUBLIC_ASSETS_ALLOWLIST].sort(),
    `public/assets/ contains unapproved static files (found: ${relPaths.join(', ')}; allowlist: ${PUBLIC_ASSETS_ALLOWLIST.join(', ')})`,
  );

  const totalBytes = files.reduce((sum, f) => sum + f.size, 0);
  assert.ok(
    totalBytes <= PUBLIC_ASSETS_BYTE_CEILING,
    `public/assets/ total size (${totalBytes} B) exceeds strict static asset ceiling (${PUBLIC_ASSETS_BYTE_CEILING} B)`,
  );
});
