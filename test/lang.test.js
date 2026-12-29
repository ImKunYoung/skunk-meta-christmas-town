import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { benches, events, npcs, quads, spots, transit, walks } from '../shared/navigation.js';
import { buildLangNodes, detectSegmentLang, renderTextWithLang, segmentText } from '../src/lang.js';
import { NPC_DIALOGUE_KO } from '../src/npc-dialogue-ko.js';

function createFakeDocument() {
  function makeElement(tagName) {
    const attrs = new Map();
    const el = {
      tagName: tagName.toUpperCase(),
      children: [],
      get lang() {
        return attrs.get('lang') ?? '';
      },
      set lang(value) {
        if (value) attrs.set('lang', String(value));
        else attrs.delete('lang');
      },
      setAttribute(name, value) {
        attrs.set(name, String(value));
      },
      getAttribute(name) {
        return attrs.has(name) ? attrs.get(name) : null;
      },
      removeAttribute(name) {
        attrs.delete(name);
      },
      get textContent() {
        return el.children.map((c) => c.textContent).join('');
      },
      set textContent(value) {
        el.children = [{ nodeType: 3, textContent: String(value) }];
      },
      replaceChildren(...nodes) {
        el.children = nodes.map((n) =>
          typeof n === 'string' ? { nodeType: 3, textContent: n } : n,
        );
      },
    };
    return el;
  }
  return {
    createElement: makeElement,
    createTextNode(text) {
      return { nodeType: 3, textContent: String(text) };
    },
  };
}

function concatSegments(segments) {
  return segments.map((seg) => (typeof seg === 'string' ? seg : seg.text)).join('');
}

test('detectSegmentLang identifies Korean, Spanish, and English default segments', () => {
  assert.equal(detectSegmentLang('마리골드 다리'), 'ko');
  assert.equal(
    detectSegmentLang('따뜻한 Café de Olla와 판 데 무에르토를 즐기며 쉬고 있습니다.'),
    'ko',
  );
  assert.equal(detectSegmentLang('Puente de Flores'), 'es');
  assert.equal(detectSegmentLang('Palacio de los Recuerdos'), 'es');
  assert.equal(detectSegmentLang('Estación Central'), 'es');
  assert.equal(detectSegmentLang('Café Marigold'), 'es');
  assert.equal(detectSegmentLang('Mercado Express'), 'es');
  assert.equal(detectSegmentLang('Marigold Bridge'), null);
  assert.equal(detectSegmentLang('Plaza of Memories'), null);
  assert.equal(detectSegmentLang('East Lookout'), null);
  assert.equal(detectSegmentLang('Sit & Drink Café de Olla'), null);
  assert.equal(detectSegmentLang('Sample Pan de Muerto & Ring Checkout'), null);
});

test('segmentText splits bilingual strings while preserving exact textContent', () => {
  assert.deepEqual(segmentText('Supermercado Cempasúchil · 코코 슈퍼마켓'), [
    { text: 'Supermercado Cempasúchil', lang: 'es' },
    ' · ',
    { text: '코코 슈퍼마켓', lang: 'ko' },
  ]);

  assert.deepEqual(segmentText('Tranvía Rojo (빨간 전망 트램)'), [
    { text: 'Tranvía Rojo', lang: 'es' },
    ' (',
    { text: '빨간 전망 트램', lang: 'ko' },
    ')',
  ]);

  assert.deepEqual(segmentText('Board Tranvía Rojo (빨간 전망 트램) · Estación Central (중앙역)'), [
    'Board ',
    { text: 'Tranvía Rojo', lang: 'es' },
    ' (',
    { text: '빨간 전망 트램', lang: 'ko' },
    ')',
    ' · ',
    { text: 'Estación Central', lang: 'es' },
    ' (',
    { text: '중앙역', lang: 'ko' },
    ')',
  ]);

  // Adjacent Korean segments stay merged into one lang="ko" span
  assert.deepEqual(segmentText('코코 마켓 · 빵·과일·메리골드 슈퍼마켓'), [
    { text: '코코 마켓 · 빵·과일·메리골드 슈퍼마켓', lang: 'ko' },
  ]);

  assert.deepEqual(segmentText('Marigold Bridge'), ['Marigold Bridge']);
});

test('segmentText preserves exact textContent and tags every Hangul string in shared/district.json', () => {
  const hangulRe = /[\uAC00-\uD7A3]/;
  const allStrings = [
    ...walks.map((w) => w[0]),
    ...quads.map((q) => q[0]),
    ...events.flatMap((e) => [e.title, e.detail]),
    ...spots.flatMap((s) => [s.name, s.subtitle, s.action]),
    ...benches.flatMap((b) => [b.label, b.name]),
    ...npcs.flatMap((n) => [n.role, ...(n.lines ?? [])]),
    ...Object.values(NPC_DIALOGUE_KO).flatMap((entry) => [
      ...(entry.lines ?? []),
      ...Object.values(entry.context ?? {}),
    ]),
    ...(transit.trolley?.stations ?? []).map((s) => s.name),
    ...(transit.cablecars ?? []).flatMap((c) => [c.name, c.start?.name, c.end?.name]),
  ].filter(Boolean);

  for (const text of allStrings) {
    const segments = segmentText(text);
    assert.equal(concatSegments(segments), text, `textContent mismatch for "${text}"`);
    for (const seg of segments) {
      if (typeof seg === 'string') {
        assert.ok(!hangulRe.test(seg), `untagged Hangul in "${text}": "${seg}"`);
      } else if (hangulRe.test(seg.text)) {
        assert.equal(seg.lang, 'ko', `Hangul segment must have lang="ko" in "${text}"`);
      }
    }
  }
});

test('renderTextWithLang renders inline spans and clears stale lang', () => {
  const doc = createFakeDocument();
  const routeName = doc.createElement('span');
  routeName.setAttribute('lang', 'es');

  renderTextWithLang(routeName, 'Puente de Flores · 마리골드 다리', doc);

  assert.equal(routeName.getAttribute('lang'), null);
  assert.equal(routeName.textContent, 'Puente de Flores · 마리골드 다리');
  assert.equal(routeName.children.length, 3);
  assert.equal(routeName.children[0].tagName, 'SPAN');
  assert.equal(routeName.children[0].lang, 'es');
  assert.equal(routeName.children[0].textContent, 'Puente de Flores');
  assert.equal(routeName.children[1].nodeType, 3);
  assert.equal(routeName.children[1].textContent, ' · ');
  assert.equal(routeName.children[2].tagName, 'SPAN');
  assert.equal(routeName.children[2].lang, 'ko');
  assert.equal(routeName.children[2].textContent, '마리골드 다리');
});

test('renderTextWithLang and buildLangNodes keep English text as plain text nodes', () => {
  const doc = createFakeDocument();
  const loc = doc.createElement('span');
  renderTextWithLang(loc, 'Plaza of Memories', doc);
  assert.equal(loc.textContent, 'Plaza of Memories');
  assert.equal(loc.children.length, 1);
  assert.equal(loc.children[0].nodeType, 3);

  const nodes = buildLangNodes(
    ['Talk to Héctor (', { text: '길잡이 기타리스트', lang: 'ko' }, ')'],
    doc,
  );
  assert.equal(nodes.length, 3);
  assert.equal(nodes[1].tagName, 'SPAN');
  assert.equal(nodes[1].lang, 'ko');
  assert.equal(nodes[1].textContent, '길잡이 기타리스트');
});

test('index.html marks all static Spanish labels with lang="es" without breaking .entry-eyebrow', () => {
  const html =
    fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8') +
    fs.readFileSync(new URL('../src/hud-shell.js', import.meta.url), 'utf8');
  assert.match(
    html,
    /<p class="eyebrow entry-eyebrow" lang="es"><span><\/span> DÍA DE MUERTOS <span><\/span><\/p>/,
  );
  assert.match(html, /<span lang="es">01 \/ PUENTE DE FLORES<\/span>/);
  assert.match(html, /<div class="eyebrow world-label" lang="es">TIERRA DE LOS MUERTOS<\/div>/);
  assert.match(html, /<span id="route-name" lang="es">Puente de Flores<\/span>/);
});
