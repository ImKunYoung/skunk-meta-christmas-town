import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  insertBeforeAnchor,
  mountTemplateNodes,
  mountTemplateRoot,
} from '../src/hud-template-mount.js';

const root = new URL('../', import.meta.url);

function createMockDoc({ withBody = true, templateChildren = true } = {}) {
  const byId = new Map();
  let templateCount = 0;

  const makeNode = (id = '', className = '') => {
    const node = {
      id,
      className,
      parentNode: null,
      children: [],
      append(...nodes) {
        for (const child of nodes) {
          if (!child) continue;
          child.parentNode = node;
          node.children.push(child);
          if (child.id) byId.set(child.id, child);
        }
      },
      insertBefore(newNode, refNode) {
        if (!newNode) return newNode;
        const idx = node.children.indexOf(refNode);
        newNode.parentNode = node;
        if (idx === -1) {
          node.children.push(newNode);
        } else {
          node.children.splice(idx, 0, newNode);
        }
        if (newNode.id) byId.set(newNode.id, newNode);
        return newNode;
      },
      querySelector(sel) {
        if (sel.startsWith('.')) {
          const cls = sel.slice(1);
          return (
            node.children.find((child) =>
              String(child.className || '')
                .split(/\s+/)
                .includes(cls),
            ) ?? null
          );
        }
        return null;
      },
    };
    if (id) byId.set(id, node);
    return node;
  };

  const doc = {
    body: withBody ? makeNode('body') : null,
    getElementById: (id) => byId.get(id) ?? null,
    createElement: (tag) => {
      assert.equal(tag, 'template');
      templateCount += 1;
      return {
        set innerHTML(html) {
          const matches = [...html.matchAll(/<([a-zA-Z][\w-]*)([^>]*)>/g)].filter(
            (m) => !m[0].startsWith('</'),
          );
          const topNodes = matches.map((m) => {
            const attrs = m[2] ?? '';
            const id = attrs.match(/\bid="([^"]+)"/)?.[1] ?? '';
            const className = attrs.match(/\bclass="([^"]+)"/)?.[1] ?? '';
            return makeNode(id, className);
          });
          this.content = templateChildren
            ? { firstElementChild: topNodes[0] ?? null, children: topNodes }
            : { firstElementChild: topNodes[0] ?? null };
        },
      };
    },
  };

  return { doc, makeNode, getTemplateCount: () => templateCount };
}

test('src/hud-template-mount.js stays dependency-free and all 10 HUD and modal modules delegate to it', () => {
  const helperSrc = readFileSync(new URL('src/hud-template-mount.js', root), 'utf8');
  assert.equal(
    /^\s*import\s/m.test(helperSrc),
    false,
    'src/hud-template-mount.js must have zero static import statements',
  );
  assert.equal(
    /\bimport\s*\(/.test(helperSrc),
    false,
    'src/hud-template-mount.js must have zero dynamic import() calls',
  );

  const hudModules = [
    'src/hud-shell.js',
    'src/hud-photo-shell.js',
    'src/hud-meeting-reader.js',
    'src/hud-nav-pad.js',
    'src/hud-onboarding.js',
    'src/hud-settings-popover.js',
    'src/hud-touch-controls.js',
    'src/invite-share-modal.js',
    'src/controls-help-modal.js',
    'src/district-map-modal.js',
  ];

  for (const relPath of hudModules) {
    const src = readFileSync(new URL(relPath, root), 'utf8');
    assert.match(
      src,
      /from '\.\/hud-template-mount\.js'/,
      `${relPath} must import from ./hud-template-mount.js`,
    );
    assert.equal(
      src.includes("createElement('template')"),
      false,
      `${relPath} must not duplicate createElement('template')`,
    );
    assert.equal(
      src.includes('insertBeforeNotice'),
      false,
      `${relPath} must not duplicate insertBeforeNotice`,
    );
  }
});

test('insertBeforeAnchor inserts before matching anchor and falls back to append', () => {
  const { doc, makeNode } = createMockDoc();
  const container = makeNode('container');
  const otherContainer = makeNode('other');
  const first = makeNode('first');
  const anchor = makeNode('anchor');
  const foreignAnchor = makeNode('foreign-anchor');
  container.append(first, anchor);
  otherContainer.append(foreignAnchor);

  const inserted = makeNode('inserted');
  insertBeforeAnchor(container, inserted, 'anchor', doc);
  assert.deepEqual(
    container.children.map((c) => c.id),
    ['first', 'inserted', 'anchor'],
  );

  // Anchor belonging to a different container falls back to append
  const appendedForeign = makeNode('appended-foreign');
  insertBeforeAnchor(container, appendedForeign, 'foreign-anchor', doc);
  assert.deepEqual(
    container.children.map((c) => c.id),
    ['first', 'inserted', 'anchor', 'appended-foreign'],
  );

  // Missing anchor or omitted anchorId falls back to append
  const appendedMissing = makeNode('appended-missing');
  insertBeforeAnchor(container, appendedMissing, 'does-not-exist', doc);
  const appendedNoAnchor = makeNode('appended-none');
  insertBeforeAnchor(container, appendedNoAnchor, null, doc);
  assert.deepEqual(
    container.children.map((c) => c.id),
    ['first', 'inserted', 'anchor', 'appended-foreign', 'appended-missing', 'appended-none'],
  );

  // Container without insertBefore falls back to append
  const appendOnly = {
    children: [],
    append(node) {
      node.parentNode = appendOnly;
      appendOnly.children.push(node);
    },
  };
  const fallbackAnchor = makeNode('append-only-anchor');
  appendOnly.append(fallbackAnchor);
  const appendOnlyNode = makeNode('append-only-node');
  insertBeforeAnchor(appendOnly, appendOnlyNode, 'append-only-anchor', doc);
  assert.deepEqual(
    appendOnly.children.map((c) => c.id),
    ['append-only-anchor', 'append-only-node'],
  );

  // Null container/node safely no-op
  insertBeforeAnchor(null, makeNode('noop'), 'anchor', doc);
  insertBeforeAnchor(container, null, 'anchor', doc);
});

test('mountTemplateRoot handles container fallbacks, idempotency by ID/selector, and anchor order', () => {
  const { doc, makeNode, getTemplateCount } = createMockDoc();
  const stack = makeNode('hud-stack');
  const pill = makeNode('wayfinding-pill');
  stack.append(pill);

  // Missing container returns null without parsing template
  const missing = mountTemplateRoot({
    containerId: 'nonexistent',
    existingId: 'panel',
    html: '<div id="panel"></div>',
    doc,
  });
  assert.equal(missing, null);
  assert.equal(getTemplateCount(), 0);

  // Resolves containerId fallback and inserts before anchorId
  const panelA = mountTemplateRoot({
    containerId: 'hud-stack',
    existingId: 'panel',
    html: '<div id="panel"></div>',
    anchorId: 'wayfinding-pill',
    doc,
  });
  const panelB = mountTemplateRoot({
    containerId: 'hud-stack',
    existingId: 'panel',
    html: '<div id="panel"></div>',
    anchorId: 'wayfinding-pill',
    doc,
  });
  assert.equal(panelA, panelB);
  assert.equal(getTemplateCount(), 1);
  assert.deepEqual(
    stack.children.map((c) => c.id),
    ['panel', 'wayfinding-pill'],
  );

  // Existing lookup by CSS selector on container
  const settings = makeNode('audio-settings');
  const popA = mountTemplateRoot({
    container: settings,
    existingSelector: '.settings-popover',
    html: '<div class="audio-popover settings-popover"></div>',
    doc,
  });
  const popB = mountTemplateRoot({
    container: settings,
    existingSelector: '.settings-popover',
    html: '<div class="audio-popover settings-popover"></div>',
    doc,
  });
  assert.equal(popA, popB);
  assert.equal(settings.children.length, 1);
  assert.equal(getTemplateCount(), 2);

  // fallbackToBody resolves doc.body when container and containerId are absent
  const bodyRoot = mountTemplateRoot({
    containerId: 'app',
    fallbackToBody: true,
    existingId: 'hud',
    html: '<div id="hud"></div>',
    doc,
  });
  assert.equal(bodyRoot.id, 'hud');
  assert.equal(bodyRoot.parentNode, doc.body);
});

test('mountTemplateNodes mounts all top-level nodes before anchor, stays idempotent, and supports fallbacks', () => {
  const { doc, makeNode, getTemplateCount } = createMockDoc();
  const app = makeNode('app');
  const notice = makeNode('webgl-notice');
  app.append(notice);

  const html =
    '<div id="photo-bar"></div><div id="photo-countdown"></div><div id="photo-flash"></div>';
  const rootA = mountTemplateNodes({
    existingId: 'photo-bar',
    html,
    doc,
  });
  const rootB = mountTemplateNodes({
    existingId: 'photo-bar',
    html,
    doc,
  });

  assert.equal(rootA, rootB);
  assert.equal(rootA.id, 'photo-bar');
  assert.equal(getTemplateCount(), 1);
  assert.deepEqual(
    app.children.map((c) => c.id),
    ['photo-bar', 'photo-countdown', 'photo-flash', 'webgl-notice'],
  );

  // Falls back to doc.body when #app is absent and supports firstElementChild-only template mocks
  const { doc: bodyOnlyDoc } = createMockDoc({ withBody: true, templateChildren: false });
  const bodyFirst = mountTemplateNodes({
    existingId: 'single-root',
    html: '<div id="single-root"></div>',
    doc: bodyOnlyDoc,
  });
  assert.equal(bodyFirst.id, 'single-root');
  assert.equal(bodyFirst.parentNode, bodyOnlyDoc.body);

  // Returns null when no container or body exists
  const { doc: noBodyDoc } = createMockDoc({ withBody: false });
  const none = mountTemplateNodes({
    existingId: 'photo-bar',
    html,
    doc: noBodyDoc,
  });
  assert.equal(none, null);
});
