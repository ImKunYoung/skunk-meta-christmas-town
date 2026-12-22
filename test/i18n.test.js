import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  createI18n,
  detectLocale,
  DICTIONARIES,
  MEETING_SLIDES,
  REGION_CAPTIONS,
} from '../src/i18n.js';

function memoryStorage(initial = {}) {
  const data = new Map(Object.entries(initial));
  return {
    getItem(key) { return data.has(key) ? data.get(key) : null; },
    setItem(key, value) { data.set(key, String(value)); },
    get size() { return data.size; },
  };
}

function blockedStorage() {
  return {
    getItem() { throw new Error('SecurityError: storage blocked'); },
    setItem() { throw new Error('SecurityError: storage blocked'); },
  };
}

test('detectLocale defaults to en for non-Korean or missing browser locales', () => {
  assert.equal(detectLocale({ storage: memoryStorage(), navigator: { language: 'en-US' } }), 'en');
  assert.equal(detectLocale({ storage: memoryStorage(), navigator: { language: 'es-MX' } }), 'en');
  assert.equal(detectLocale({ storage: memoryStorage(), navigator: { language: 'fr' } }), 'en');
  assert.equal(detectLocale({ storage: memoryStorage(), navigator: {} }), 'en');
  assert.equal(detectLocale(), 'en');
});

test('detectLocale detects Korean browser locales', () => {
  assert.equal(detectLocale({ storage: memoryStorage(), navigator: { language: 'ko' } }), 'ko');
  assert.equal(detectLocale({ storage: memoryStorage(), navigator: { language: 'ko-KR' } }), 'ko');
  assert.equal(detectLocale({ storage: memoryStorage(), navigator: { language: 'KO-kr' } }), 'ko');
  assert.equal(detectLocale({ storage: memoryStorage(), navigator: { languages: ['ko-KR', 'en-US'] } }), 'ko');
});

test('localStorage preference overrides browser language and persists on setLocale without writing on init', () => {
  const storage = memoryStorage();
  const doc = { documentElement: { lang: 'en' } };
  const i18n = createI18n({ storage, navigator: { language: 'en-US' }, document: doc });

  assert.equal(i18n.getLocale(), 'en');
  assert.equal(storage.size, 0, 'initializing i18n must not write to localStorage');
  assert.equal(doc.documentElement.lang, 'en');

  i18n.setLocale('ko');
  assert.equal(i18n.getLocale(), 'ko');
  assert.equal(storage.getItem('coco-locale'), 'ko');
  assert.equal(doc.documentElement.lang, 'ko');

  const reloaded = createI18n({ storage, navigator: { language: 'en-US' }, document: doc });
  assert.equal(reloaded.getLocale(), 'ko');
  assert.equal(doc.documentElement.lang, 'ko');
});

test('blocked localStorage falls back cleanly to in-memory locale', () => {
  const doc = { documentElement: { lang: 'en' } };
  const i18n = createI18n({
    storage: blockedStorage(),
    navigator: { language: 'en-US' },
    document: doc,
  });

  assert.equal(i18n.getLocale(), 'en');
  assert.doesNotThrow(() => i18n.setLocale('ko'));
  assert.equal(i18n.getLocale(), 'ko');
  assert.equal(i18n.memoryLocale, 'ko');
  assert.equal(doc.documentElement.lang, 'ko');
});

test('t interpolates dynamic values and falls back to en when a ko key is missing', () => {
  const customDictionaries = {
    en: {
      greeting: 'Hello, {name}! ({count} items)',
      onlyInEn: 'English fallback {value}',
    },
    ko: {
      greeting: '안녕하세요, {name}님! ({count}개)',
    },
  };
  const i18n = createI18n({
    storage: memoryStorage({ 'coco-locale': 'ko' }),
    navigator: { language: 'en-US' },
    document: null,
    dictionaries: customDictionaries,
  });

  assert.equal(i18n.t('greeting', { name: 'Marisol', count: 3 }), '안녕하세요, Marisol님! (3개)');
  assert.equal(i18n.t('onlyInEn', { value: 42 }), 'English fallback 42');
  assert.equal(i18n.t('missing.key'), 'missing.key');
  assert.equal(i18n.t('greeting', { name: 'Sol' }), '안녕하세요, Sol님! ({count}개)');
});

test('onLocaleChange notifies listeners on locale change and supports unsubscribe', () => {
  const events = [];
  const i18n = createI18n({
    storage: memoryStorage(),
    navigator: { language: 'en-US' },
    document: { documentElement: { lang: 'en' } },
  });

  const unsub = i18n.onLocaleChange(locale => events.push(locale));
  i18n.setLocale('en'); // no-op
  assert.deepEqual(events, []);

  i18n.setLocale('ko');
  assert.deepEqual(events, ['ko']);

  unsub();
  i18n.setLocale('en');
  assert.deepEqual(events, ['ko']);
});

test('en and ko dictionaries, region captions, and meeting slides have full key parity', () => {
  const enKeys = Object.keys(DICTIONARIES.en).sort();
  const koKeys = Object.keys(DICTIONARIES.ko).sort();
  assert.deepEqual(koKeys, enKeys, 'DICTIONARIES.ko must have the exact same keys as DICTIONARIES.en');

  for (const key of enKeys) {
    assert.equal(typeof DICTIONARIES.en[key], 'string', `en.${key} must be a string`);
    assert.equal(typeof DICTIONARIES.ko[key], 'string', `ko.${key} must be a string`);
    // Verify placeholders match between en and ko templates
    const enPlaceholders = [...DICTIONARIES.en[key].matchAll(/\{(\w+)\}/g)].map(m => m[1]).sort();
    const koPlaceholders = [...DICTIONARIES.ko[key].matchAll(/\{(\w+)\}/g)].map(m => m[1]).sort();
    assert.deepEqual(koPlaceholders, enPlaceholders, `Placeholder mismatch for key "${key}"`);
  }

  const enCaptionKeys = Object.keys(REGION_CAPTIONS.en).sort();
  const koCaptionKeys = Object.keys(REGION_CAPTIONS.ko).sort();
  assert.deepEqual(koCaptionKeys, enCaptionKeys, 'REGION_CAPTIONS.ko must match REGION_CAPTIONS.en keys');

  assert.equal(MEETING_SLIDES.ko.length, MEETING_SLIDES.en.length, 'MEETING_SLIDES must have equal slide counts');
  for (let i = 0; i < MEETING_SLIDES.en.length; i++) {
    const enSlide = MEETING_SLIDES.en[i];
    const koSlide = MEETING_SLIDES.ko[i];
    assert.ok(enSlide.title && koSlide.title, `Slide ${i} must have title in both locales`);
    assert.ok(enSlide.subtitle && koSlide.subtitle, `Slide ${i} must have subtitle in both locales`);
    assert.equal(koSlide.bullets.length, enSlide.bullets.length, `Slide ${i} must have matching bullet counts`);
    assert.equal(koSlide.accent, enSlide.accent, `Slide ${i} must share accent color`);
  }
});
