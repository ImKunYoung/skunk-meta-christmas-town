import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import {
  buildMinimapData,
  buildPromptRenderKey,
  computeMapTransform,
  createRemotePinCoalescer,
  MAP_STYLES,
  renderMinimapCanvas,
} from '../src/minimap.js';

const district = JSON.parse(
  fs.readFileSync(new URL('../shared/district.json', import.meta.url), 'utf8'),
);

test('buildPromptRenderKey dirty-checks visibility, label, segments, and locale', () => {
  const baseOpts = { isTouch: false, shortcutsEnabled: true, locale: 'en' };
  const actionA = { id: 'npc:hector', label: 'Talk to Héctor · Guide' };
  const actionB = { id: 'npc:hector', label: 'Talk to Héctor · Guide' };

  assert.equal(buildPromptRenderKey(null, -1, 0, baseOpts), '');
  assert.equal(
    buildPromptRenderKey(actionA, 0, 1, baseOpts),
    buildPromptRenderKey(actionB, 0, 1, baseOpts),
    'identical prompt fields must produce identical render keys across fresh action objects',
  );

  assert.notEqual(
    buildPromptRenderKey(actionA, 0, 1, baseOpts),
    buildPromptRenderKey({ ...actionA, label: 'Talk to Héctor · Musician' }, 0, 1, baseOpts),
    'label change must invalidate render key',
  );

  assert.notEqual(
    buildPromptRenderKey(actionA, 0, 1, baseOpts),
    buildPromptRenderKey(
      { ...actionA, segments: [{ text: 'Héctor', lang: 'es' }] },
      0,
      1,
      baseOpts,
    ),
    'segments change must invalidate render key',
  );

  assert.notEqual(
    buildPromptRenderKey(actionA, 0, 1, baseOpts),
    buildPromptRenderKey(actionA, 0, 1, { ...baseOpts, locale: 'ko' }),
    'locale change must invalidate render key',
  );

  assert.notEqual(
    buildPromptRenderKey(actionA, 0, 1, baseOpts),
    buildPromptRenderKey(actionA, 0, 1, { ...baseOpts, isTouch: true }),
    'touch mode change must invalidate render key',
  );

  assert.notEqual(
    buildPromptRenderKey(actionA, 0, 1, baseOpts),
    buildPromptRenderKey(actionA, 0, 1, { ...baseOpts, shortcutsEnabled: false }),
    'shortcut toggle must invalidate render key',
  );
});

test('remote pin coalescer batches move bursts into at most one transform write per frame and caches metadata', () => {
  const players = new Map([
    ['p1', { id: 'p1', name: 'Luna', x: 1.0, north: 2.0, floor: 0 }],
    ['p2', { id: 'p2', name: 'Sol', x: 5.0, north: 6.0, floor: 0 }],
  ]);
  const pins = new Map([
    ['p1', { lastTransform: '', lastAriaLabel: '', lastTitle: '' }],
    ['p2', { lastTransform: '', lastAriaLabel: '', lastTitle: '' }],
  ]);
  const transformWrites = [];
  const metadataWrites = [];

  const coalescer = createRemotePinCoalescer({
    getPlayer: (id) => players.get(id),
    getPin: (id) => pins.get(id),
    applyTransform: (entry, value) => transformWrites.push({ entry, value }),
    applyMetadata: (entry, kind, value) => metadataWrites.push({ entry, kind, value }),
  });

  // Burst 5 move packets for p1 within a single animation frame
  for (let i = 1; i <= 5; i++) {
    const p1 = players.get('p1');
    p1.x = 1.0 + i * 0.5;
    p1.north = 2.0 + i * 1.25;
    coalescer.markDirty('p1');
  }
  assert.equal(transformWrites.length, 0, 'move packets must not mutate SVG synchronously');

  // Flush once on next animation frame
  const flushed = coalescer.flush();
  assert.equal(flushed, 1, 'burst of 5 moves must coalesce into 1 transform write');
  assert.equal(transformWrites.length, 1);
  assert.equal(transformWrites[0].value, 'translate(3.50 8.25)');

  // Marking dirty again with unchanged formatted coordinates writes 0 times
  coalescer.markDirty('p1');
  assert.equal(coalescer.flush(), 0, 'unchanged formatted coordinates must skip DOM write');
  assert.equal(transformWrites.length, 1);

  // Leave removes dirty entry before flush
  coalescer.markDirty('p2');
  players.delete('p2');
  coalescer.remove('p2');
  assert.equal(coalescer.flush(), 0, 'removed visitor must not flush');

  // Metadata dirty-checking skips unchanged area labels
  assert.equal(coalescer.updateMetadata(players.get('p1'), 'Marigold Bridge'), true);
  assert.equal(metadataWrites.length, 2);
  assert.equal(coalescer.updateMetadata(players.get('p1'), 'Marigold Bridge'), false);
  assert.equal(metadataWrites.length, 2, 'unchanged area must skip aria-label and title writes');
  assert.equal(coalescer.updateMetadata(players.get('p1'), 'Arrival Gate'), true);
  assert.equal(metadataWrites.length, 4);
});

test('buildMinimapData deduplicates district polygons and matches SVG viewBox and alignment math', () => {
  const data = buildMinimapData(district.walks, district.quads, district.transit);
  assert.equal(
    data.street.length + data.raised.length,
    1649,
    'expected 1,649 deduplicated polygons',
  );
  assert.equal(data.street.length, 371);
  assert.equal(data.raised.length, 1278);
  assert.ok(data.trolley.length > 0, 'expected trolley loop points');
  assert.ok(data.cablecars.length > 0, 'expected cable car lines');
  assert.equal(
    data.viewBoxAttr,
    `${data.west - 10} ${-data.north - 10} ${data.east - data.west + 20} ${data.north - data.south + 20}`,
  );

  // Verify preserveAspectRatio="xMidYMid meet" + scale(1 -1) projection at compact, expanded, and mobile sizes
  for (const [cssW, cssH] of [
    [139, 144],
    [688, 540],
    [81, 126],
  ]) {
    const xf = computeMapTransform(data.viewBox, cssW, cssH);
    const minPx = xf.projectX(data.viewBox.x);
    const maxPx = xf.projectX(data.viewBox.x + data.viewBox.width);
    const topPy = xf.projectY(data.north + 10);
    const botPy = xf.projectY(data.south - 10);

    assert.ok(Math.abs(minPx - xf.offsetX) < 1e-9);
    assert.ok(Math.abs(maxPx - (cssW - xf.offsetX)) < 1e-9);
    assert.ok(Math.abs(topPy - xf.offsetY) < 1e-9);
    assert.ok(Math.abs(botPy - (cssH - xf.offsetY)) < 1e-9);
  }
});

test('renderMinimapCanvas scales backing store by DPR and draws exact street, raised, trolley, and cable styles', () => {
  const data = buildMinimapData(district.walks, district.quads, district.transit);
  const calls = [];
  const fakeCtx = {
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 0,
    setTransform: (...args) => calls.push(['setTransform', ...args]),
    clearRect: (...args) => calls.push(['clearRect', ...args]),
    beginPath: () => calls.push(['beginPath']),
    moveTo: () => {},
    lineTo: () => {},
    closePath: () => {},
    setLineDash: (dash) => calls.push(['setLineDash', [...dash]]),
    fill: function () {
      calls.push(['fill', this.fillStyle]);
    },
    stroke: function () {
      calls.push(['stroke', this.strokeStyle, this.lineWidth]);
    },
  };
  const fakeCanvas = {
    width: 0,
    height: 0,
    getContext: () => fakeCtx,
  };

  assert.equal(renderMinimapCanvas(fakeCanvas, data, 139, 144, 2), true);
  assert.equal(fakeCanvas.width, 278);
  assert.equal(fakeCanvas.height, 288);

  const fills = calls.filter((c) => c[0] === 'fill').map((c) => c[1]);
  const strokes = calls.filter((c) => c[0] === 'stroke').map((c) => [c[1], c[2]]);
  const dashes = calls.filter((c) => c[0] === 'setLineDash').map((c) => c[1]);

  assert.deepEqual(fills, [MAP_STYLES.streetFill, MAP_STYLES.raisedFill]);
  assert.deepEqual(strokes.slice(0, 3), [
    [MAP_STYLES.streetStroke, MAP_STYLES.streetLineWidth],
    [MAP_STYLES.raisedStroke, MAP_STYLES.raisedLineWidth],
    [MAP_STYLES.trolleyStroke, MAP_STYLES.trolleyLineWidth],
  ]);
  for (const cableStroke of strokes.slice(3)) {
    assert.deepEqual(cableStroke, [MAP_STYLES.cableStroke, MAP_STYLES.cableLineWidth]);
  }
  assert.ok(
    dashes.some((d) => d[0] === 4 && d[1] === 3),
    'expected trolley dash [4, 3]',
  );
  assert.ok(
    dashes.some((d) => d[0] === 2 && d[1] === 2),
    'expected cable dash [2, 2]',
  );
});
