const HANGUL_RE = /[\uAC00-\uD7A3\u1100-\u11FF\u3130-\u318F]/;
const SPANISH_DIACRITIC_RE = /[áéíóúüñ¡¿ÁÉÍÓÚÜÑ]/;
const SPANISH_MARKER_RE =
  /\b(?:de\s+(?:la|las|los)|del|Pan\s+de\s+Muerto|Abuelita|Alebrije|Arco|Avenida|Bajada|Barrio|Calle|Camino|Ciudad|Corredor|Cuesta|Escalera|Escalinata|Gruta|Mausoleo|Mercado|Mirador|Oriente|Palacio|Pasaje|Paseo|Poniente|Puente|Puerta|Rampa|Sala|Santuario|Sendero|Subida|Supermercado|Terrazas)\b/i;
const ENGLISH_ACTION_PREFIX_RE =
  /^(?:Sit|Drink|Sip|Sample|Strum|Echo|Enjoy|Do|Switch|Ring|Launch|Light|Resonate|Encore|Stand|Exit|Talk)\b/;
const ENGLISH_TRANSIT_PREFIX_RE = /^(Board|Ride|Disembark at)(\s+)(.+)$/;
const PAREN_SUFFIX_RE = /^(.+?)(\s*\()([^()]+)(\))$/;

/**
 * Detect whether a text segment is Korean ('ko'), Spanish ('es'), or document default (null / 'en').
 * Full Korean sentences stay a single 'ko' segment so live regions do not stutter mid-sentence.
 */
export function detectSegmentLang(text) {
  if (!text) return null;
  if (HANGUL_RE.test(text)) return 'ko';
  if (ENGLISH_ACTION_PREFIX_RE.test(text)) return null;
  if (SPANISH_DIACRITIC_RE.test(text) || SPANISH_MARKER_RE.test(text)) return 'es';
  return null;
}

function segmentPart(part) {
  if (!part) return [];

  const transitMatch = ENGLISH_TRANSIT_PREFIX_RE.exec(part);
  if (transitMatch) {
    const [, prefix, space, rest] = transitMatch;
    return [prefix + space, ...segmentPart(rest)];
  }

  const parenMatch = PAREN_SUFFIX_RE.exec(part);
  if (parenMatch) {
    const [, head, open, inner, close] = parenMatch;
    const headLang = detectSegmentLang(head);
    const innerLang = detectSegmentLang(inner);
    if (
      headLang !== innerLang &&
      (headLang === 'ko' || innerLang === 'ko' || (headLang === 'es' && innerLang === null))
    ) {
      const headSeg = headLang ? { text: head, lang: headLang } : head;
      const innerSeg = innerLang ? { text: inner, lang: innerLang } : inner;
      return [headSeg, open, innerSeg, close];
    }
  }

  const lang = detectSegmentLang(part);
  return [lang ? { text: part, lang } : part];
}

/**
 * Split a dynamic string into an array of plain strings and `{ text, lang }` segments
 * while preserving exact concatenated `textContent`.
 */
export function segmentText(text) {
  if (!text) return [];
  const rawParts = String(text).split(' · ');
  if (rawParts.length === 1) return segmentPart(rawParts[0]);

  const segments = [];
  for (let i = 0; i < rawParts.length; i++) {
    const partSegments = segmentPart(rawParts[i]);
    const prev = segments[segments.length - 1];
    if (
      i > 0 &&
      partSegments.length === 1 &&
      typeof partSegments[0] === 'object' &&
      partSegments[0].lang === 'ko' &&
      prev &&
      typeof prev === 'object' &&
      prev.lang === 'ko'
    ) {
      prev.text += ` · ${partSegments[0].text}`;
    } else {
      if (i > 0) segments.push(' · ');
      segments.push(...partSegments);
    }
  }
  return segments;
}

/**
 * Build structured segments for a bilingual `{ es, ko }` route caption.
 */
export function captionSegments(entry) {
  return [{ text: entry.es, lang: 'es' }, ' · ', { text: entry.ko, lang: 'ko' }];
}

/**
 * Convert an array of strings and `{ text, lang }` segments into DOM nodes.
 */
export function buildLangNodes(segments, doc = document) {
  const nodes = [];
  for (const seg of segments) {
    if (seg === null || seg === undefined || seg === '') continue;
    if (typeof seg === 'string') {
      nodes.push(doc.createTextNode(seg));
      continue;
    }
    if (!seg.text) continue;
    if (!seg.lang || seg.lang === 'en') {
      nodes.push(doc.createTextNode(seg.text));
      continue;
    }
    const span = doc.createElement('span');
    span.lang = seg.lang;
    span.textContent = seg.text;
    nodes.push(span);
  }
  return nodes;
}

/**
 * Render structured `{ text, lang }` segments into `target`, clearing any stale `lang` attribute.
 */
export function renderLangSegments(target, segments, doc = target.ownerDocument ?? document) {
  target.removeAttribute('lang');
  target.replaceChildren(...buildLangNodes(segments, doc));
}

/**
 * Render a dynamic string into `target`, either with an explicit `lang` or automatic segmentation.
 */
export function renderTextWithLang(target, text, lang, doc = target.ownerDocument ?? document) {
  const segments = lang ? [{ text, lang }] : segmentText(text);
  renderLangSegments(target, segments, doc);
}
