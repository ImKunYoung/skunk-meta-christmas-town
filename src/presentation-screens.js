import * as THREE from 'three';
import {
  benchCount,
  doorwayCount,
  eventCount,
  meetingScreens as meetingScreenDefs,
  npcs as npcDefs,
  spots as spotDefs,
} from '../shared/navigation.js';
import { getLocale } from './i18n-core.js';
import { createSlideImageLoader, sharedSlideImageLoader } from './slide-image-loader.js';
import { applySurfaceTextureFiltering } from './texture-filtering.js';

const SCREEN_WIDTH_M = 5.1;
const SCREEN_HEIGHT_M = 2.35;
const CANVAS_WIDTH = 1536;
const CANVAS_HEIGHT = Math.round(CANVAS_WIDTH * (SCREEN_HEIGHT_M / SCREEN_WIDTH_M));

/**
 * Interactive 3D Presentation Screens mounted inside BOTH Meeting Rooms!
 * Pressing [E] cycles live canvas-rendered slides right on the 3D conference room wall!
 */
function buildPresentationSlides(locale = getLocale()) {
  const npcCount = npcDefs.length;
  const cafeCount = spotDefs.filter((s) => s.kind === 'cafe').length;
  const entranceCount = doorwayCount;

  if (locale === 'ko') {
    return [
      {
        title: 'CIUDAD DE LOS MUERTOS · 도시 안내',
        subtitle: 'Casa del Consejo · 죽은 자들의 땅 마스터플랜',
        bullets: [
          `• 500m × 500m 야경 도시 · ${entranceCount}개 건물 입구 자유 입장`,
          `• 구불구불한 골목길 & ${benchCount}개 휴식 벤치 · ${cafeCount}개 테마 카페`,
          '• Estación Central 중앙역 · 순환 트램 3대 · 케이블카 2노선',
          '• 슈퍼마켓 2곳 · 컨퍼런스 회의실 2곳 · 촛불 성소 · 수정 동굴',
        ],
        accent: '#ff66d9',
        footer: (i, n) => `슬라이드 ${i + 1} / ${n}`,
      },
      {
        title: '트램 & 스카이 케이블카 노선',
        subtitle: '실시간 순환 트램 & Teleférico 운행 안내',
        bullets: [
          '• 트램 순환: 중앙역 → 동쪽 전망역 → 북쪽 성소역 → 서쪽 시장역',
          '• 마리골드 다리 위 이중 철교를 가로지르는 파노라마 야경',
          '• 케이블카 1호선: 왕관 전망대 ↔ 별빛 정상 (Mirador Estrellas)',
          '• 케이블카 2호선: 왕관 전망대 ↔ 스카이 회의실 (Sala Mirador)',
        ],
        accent: '#45fff4',
        footer: (i, n) => `슬라이드 ${i + 1} / ${n}`,
      },
      {
        title: 'DÍA DE MUERTOS 축제 & 주민',
        subtitle: '거리마다 펼쳐지는 인터랙티브 이벤트와 NPC',
        bullets: [
          `• ${npcCount}명의 개성 넘치는 해골 NPC (마리아치·바리스타·기관사·점장)`,
          `• ${eventCount}개 거리 이벤트: 꽃잎 회오리·풍등·불꽃놀이·기타 세레나데`,
          '• 슈퍼마켓 Pan de Muerto 시식 & Café de Olla 휴식 모드',
          '• 회의실 테이블에 둘러앉아 근접 음성 채팅으로 실시간 회의!',
        ],
        accent: '#ffc845',
        footer: (i, n) => `슬라이드 ${i + 1} / ${n}`,
      },
      {
        title: '팀 브레인스토밍 · 회의 보드',
        subtitle: '마이크를 켜고 동료들과 함께 대화해 보세요',
        bullets: [
          '• 안건 1: 오늘의 도시 탐험 코스 정하기 (트램 투어 추천!)',
          '• 안건 2: 최고의 야경 카페 & 벤치 스팟 투표하기',
          '• 안건 3: Mirador de las Estrellas에서 단체 불꽃놀이 보기',
          '• E 키를 다시 누르면 다음 슬라이드로 전환됩니다 ✦',
        ],
        accent: '#a682ff',
        footer: (i, n) => `슬라이드 ${i + 1} / ${n}`,
      },
    ];
  }

  return [
    {
      title: 'CIUDAD DE LOS MUERTOS · CITY OVERVIEW',
      subtitle: 'Casa del Consejo · Land of the Dead Masterplan',
      bullets: [
        `• 500m × 500m illuminated city · ${entranceCount} enterable doorways`,
        `• Winding alleys & ${benchCount} benches · ${cafeCount} themed cafés`,
        '• Estación Central · 3 circulating trolleys · 2 cable car lines',
        '• 2 markets · 2 conference rooms · Candle Sanctuary · Cenote Cave',
      ],
      accent: '#ff66d9',
      footer: (i, n) => `SLIDE ${i + 1} / ${n}`,
    },
    {
      title: 'TRANVÍA & TELEFÉRICO OPERATIONS',
      subtitle: 'Live Circulating Trolley & Sky Cable Car Routes',
      bullets: [
        '• Trolley Loop: Central → East Overlook → North → West Market',
        '• Panoramic double-viaduct crossing above Puente de Flores',
        '• Cable Car 1: Crown Hub ↔ Mirador de las Estrellas Summit',
        '• Cable Car 2: Crown Hub ↔ Sala Mirador Sky Conference',
      ],
      accent: '#45fff4',
      footer: (i, n) => `SLIDE ${i + 1} / ${n}`,
    },
    {
      title: 'DÍA DE MUERTOS FESTIVAL & RESIDENTS',
      subtitle: 'Interactive Street Events & Skeleton NPCs City-Wide',
      bullets: [
        `• ${npcCount} animated skeleton NPCs (mariachis, baristas & conductors)`,
        `• ${eventCount} street events: petal swirls, lanterns, fireworks & serenades`,
        '• Pan de Muerto market checkout & Café de Olla lounge seating',
        '• Pull up a conference chair and talk live with proximity voice!',
      ],
      accent: '#ffc845',
      footer: (i, n) => `SLIDE ${i + 1} / ${n}`,
    },
    {
      title: 'TEAM BRAINSTORMING · MEETING BOARD',
      subtitle: 'Toggle Mic On to chat live with fellow visitors',
      bullets: [
        '• Agenda 1: Pick today’s walking & scenic trolley tour route',
        '• Agenda 2: Vote on the best night-view café & bench spot',
        '• Agenda 3: Watch the fireworks finale at Mirador de las Estrellas',
        '• Press E again to advance to the next presentation slide ✦',
      ],
      accent: '#a682ff',
      footer: (i, n) => `SLIDE ${i + 1} / ${n}`,
    },
  ];
}

function drawFittedText(ctx, text, x, y, maxWidth, fontSize, weight = '') {
  let size = fontSize;
  const prefix = weight ? `${weight} ` : '';
  ctx.font = `${prefix}${size}px "Segoe UI", sans-serif`;
  while (size > 24 && ctx.measureText(text).width > maxWidth) {
    size -= 1;
    ctx.font = `${prefix}${size}px "Segoe UI", sans-serif`;
  }
  ctx.fillText(text, x, y, maxWidth);
}

const DEFAULT_MEETING_SCREEN_MOUNTS = [
  // Mount right in front of the back-wall screen frames inside BOTH Meeting Rooms!
  // Casa del Consejo: (154, 64, -3.6), d=13.5 -> back wall screen at north = 64 + 6.75 - 0.58 = 70.17, y = -3.6 + 2.55 = -1.05
  { spotId: 'meeting-consejo', x: 154, y: -1.05, north: 70.14 },
  // Sala Mirador: (184, 182, 8.1), d=10.5 -> back wall screen at north = 182 + 5.25 - 0.58 = 186.67, y = 8.1 + 2.55 = 10.65
  { spotId: 'meeting-mirador', x: 184, y: 10.65, north: 186.64 },
];

export function createPresentationScreens(scene, mounts = meetingScreenDefs, opts = {}) {
  const planeGeo = new THREE.PlaneGeometry(SCREEN_WIDTH_M, SCREEN_HEIGHT_M);
  const screens = new Map();
  const hasCustomAuthOpts =
    typeof opts.getSessionToken === 'function' ||
    typeof opts.fetchFn === 'function' ||
    typeof opts.createObjectURL === 'function' ||
    typeof opts.revokeObjectURL === 'function';
  const ownsImageLoader = !opts.imageLoader && hasCustomAuthOpts;
  const imageLoader =
    opts.imageLoader ??
    (hasCustomAuthOpts
      ? createSlideImageLoader({
          getSessionToken: opts.getSessionToken ?? null,
          fetchFn: opts.fetchFn ?? null,
          createObjectURL: opts.createObjectURL ?? null,
          revokeObjectURL: opts.revokeObjectURL ?? null,
        })
      : sharedSlideImageLoader);
  if (opts.imageLoader && typeof opts.getSessionToken === 'function') {
    imageLoader.setSessionTokenProvider?.(opts.getSessionToken);
  }
  let viewer = null;
  let trackViewer = Boolean(opts.deferOffscreen);
  let activeSpotId = null;
  let disposed = false;
  const getAnisotropyOption = typeof opts.getAnisotropy === 'function' ? opts.getAnisotropy : null;
  let explicitAnisotropy = Number.isFinite(opts.anisotropy) ? opts.anisotropy : undefined;

  function resolveAnisotropy() {
    if (explicitAnisotropy !== undefined) return explicitAnisotropy;
    if (getAnisotropyOption) {
      const value = getAnisotropyOption();
      if (Number.isFinite(value)) return value;
    }
    return 1;
  }

  function shouldRender(screen) {
    if (!trackViewer || activeSpotId === screen.spotId) return true;
    const m = screen.mount;
    if (!viewer) return false;
    if (!m) return true;
    const dx = viewer.x - m.x;
    const dn = viewer.north - m.north;
    return Math.abs(viewer.floor - (m.y - 2.55)) <= 2.4 && dx * dx + dn * dn <= 1600;
  }

  function clearScreenImageSubscription(screen) {
    screen.unsubscribeImage?.();
    screen.unsubscribeImage = null;
    screen.activeImageUrl = null;
  }

  function currentSlides() {
    return buildPresentationSlides(getLocale());
  }

  function normalizeSlideIndex(index, length) {
    const n = Number.isFinite(index) ? Math.trunc(index) : 0;
    return ((n % length) + length) % length;
  }

  function stripBulletPrefix(line) {
    return String(line ?? '').replace(/^\s*•\s*/, '');
  }

  function getScreenSlides(screen) {
    return screen?.customDeck?.slides?.length ? screen.customDeck.slides : currentSlides();
  }

  function formatSlideFooter(slide, idx, total) {
    if (typeof slide.footer === 'function') return slide.footer(idx, total);
    return getLocale() === 'ko' ? `슬라이드 ${idx + 1} / ${total}` : `SLIDE ${idx + 1} / ${total}`;
  }

  function formatSlidePayload(screen, slides, idx) {
    const s = slides[idx];
    const isImage = s.kind === 'image';
    return {
      spotId: screen.spotId,
      index: idx,
      total: slides.length,
      kind: isImage ? 'image' : 'text',
      title: s.title || '',
      subtitle: isImage ? '' : s.subtitle || '',
      bullets: isImage || !Array.isArray(s.bullets) ? [] : s.bullets.map(stripBulletPrefix),
      url: isImage ? s.url || null : null,
      alt: isImage ? s.alt || '' : '',
      footer: formatSlideFooter(s, idx, slides.length),
      deckId: screen.customDeck?.id ?? null,
      deckTitle: screen.customDeck?.title ?? '',
      deckUpdatedByName: screen.customDeck?.updatedByName ?? '',
      isCustomDeck: Boolean(screen.customDeck),
    };
  }

  function renderScreen(screen) {
    if (disposed) return null;
    const slides = getScreenSlides(screen);
    const idx = normalizeSlideIndex(screen.slideIdx, slides.length);
    screen.slideIdx = idx;
    if (!shouldRender(screen)) {
      screen.dirty = true;
      return formatSlidePayload(screen, slides, idx);
    }
    screen.dirty = false;
    const s = slides[idx];
    const { ctx, tex } = screen;
    const accent = s.accent || '#45fff4';
    const grad = ctx.createLinearGradient(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT);
    grad.addColorStop(0, '#160d32');
    grad.addColorStop(1, '#2b1854');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT);
    ctx.strokeStyle = accent;
    ctx.lineWidth = 16;
    ctx.strokeRect(24, 24, CANVAS_WIDTH - 48, CANVAS_HEIGHT - 48);
    const footerText = formatSlideFooter(s, idx, slides.length);
    if (s.kind === 'image' && s.url) {
      const boxX = 44;
      const boxY = 44;
      const boxW = 1448;
      const boxH = 572;
      ctx.fillStyle = '#0d0720';
      ctx.fillRect(boxX, boxY, boxW, boxH);
      const deckId = screen.customDeck?.id ?? null;
      if (screen.activeImageUrl !== s.url || !screen.unsubscribeImage) {
        clearScreenImageSubscription(screen);
        screen.activeImageUrl = s.url;
        screen.unsubscribeImage = imageLoader.subscribe(s.url, () => {
          if (
            (screen.customDeck?.id ?? null) === deckId &&
            screen.slideIdx === idx &&
            screen.activeImageUrl === s.url
          ) {
            renderScreen(screen);
          }
        });
      }
      const imageState = imageLoader.load(s.url);
      if (
        imageState.status === 'loaded' &&
        imageState.image &&
        imageState.image.naturalWidth > 0 &&
        imageState.image.naturalHeight > 0
      ) {
        const iw = imageState.image.naturalWidth;
        const ih = imageState.image.naturalHeight;
        const scale = Math.min(boxW / iw, boxH / ih);
        const dw = Math.max(1, Math.round(iw * scale));
        const dh = Math.max(1, Math.round(ih * scale));
        const dx = boxX + Math.round((boxW - dw) / 2);
        const dy = boxY + Math.round((boxH - dh) / 2);
        ctx.drawImage?.(imageState.image, dx, dy, dw, dh);
      } else if (imageState.status === 'error') {
        const isKo = getLocale() === 'ko';
        ctx.strokeStyle = '#ff7b9c';
        ctx.lineWidth = 4;
        ctx.strokeRect(boxX + 8, boxY + 8, boxW - 16, boxH - 16);
        ctx.fillStyle = '#ff9ab8';
        drawFittedText(
          ctx,
          isKo ? '슬라이드 이미지를 불러오지 못했습니다' : 'Slide image failed to load',
          96,
          304,
          1344,
          44,
          'bold',
        );
        ctx.fillStyle = '#e6d8f5';
        drawFittedText(
          ctx,
          isKo
            ? '슬라이드 리더에서 다시 시도를 선택해 주세요'
            : 'Select Retry in the slide reader to reload',
          96,
          376,
          1344,
          32,
        );
      } else {
        const isKo = getLocale() === 'ko';
        ctx.fillStyle = '#8bf7e8';
        drawFittedText(
          ctx,
          isKo ? '슬라이드 이미지 불러오는 중…' : 'Loading slide image…',
          96,
          304,
          1344,
          40,
          'bold',
        );
        const caption = s.alt || s.title || '';
        if (caption) {
          ctx.fillStyle = '#d6c4ec';
          drawFittedText(ctx, caption, 96, 376, 1344, 32);
        }
      }
      ctx.fillStyle = accent;
      drawFittedText(ctx, s.title || '', 64, 656, 1120, 36, 'bold');
      ctx.fillStyle = '#c8b2e8';
      ctx.font = 'bold 32px "Segoe UI", sans-serif';
      ctx.fillText(footerText, 1216, 656, 256);
    } else {
      clearScreenImageSubscription(screen);
      ctx.fillStyle = accent;
      drawFittedText(ctx, s.title || '', 84, 126, 1368, 52, 'bold');
      ctx.fillStyle = '#ffe5b0';
      if (s.subtitle) {
        drawFittedText(ctx, s.subtitle, 84, 194, 1368, 40);
      }
      ctx.fillStyle = '#f5e8ff';
      const bullets = Array.isArray(s.bullets) ? s.bullets : [];
      const bulletStep = bullets.length > 4 ? 62 : 82;
      const bulletStartY = s.subtitle ? 280 : 226;
      bullets.forEach((line, i) => {
        const text = /^\s*•/.test(line) ? line : `• ${line}`;
        drawFittedText(
          ctx,
          text,
          88,
          bulletStartY + i * bulletStep,
          1360,
          bullets.length > 4 ? 34 : 38,
        );
      });
      ctx.fillStyle = '#c8b2e8';
      ctx.font = 'bold 32px "Segoe UI", sans-serif';
      ctx.fillText(footerText, 1216, 652, 256);
    }
    tex.needsUpdate = true;
    return formatSlidePayload(screen, slides, idx);
  }

  function syncMounts(nextMounts) {
    if (disposed) return;
    const list = nextMounts?.length ? nextMounts : DEFAULT_MEETING_SCREEN_MOUNTS;
    const anisotropy = resolveAnisotropy();
    for (const mount of list) {
      if (!mount?.spotId || screens.has(mount.spotId)) continue;
      const canvas = document.createElement('canvas');
      canvas.width = CANVAS_WIDTH;
      canvas.height = CANVAS_HEIGHT;
      const ctx = canvas.getContext('2d');
      const tex = new THREE.CanvasTexture(canvas);
      tex.colorSpace = THREE.SRGBColorSpace;
      applySurfaceTextureFiltering(tex, anisotropy);
      const mat = new THREE.MeshBasicMaterial({ map: tex, toneMapped: false, fog: false });
      const mesh = new THREE.Mesh(planeGeo, mat);
      mesh.position.set(mount.x, mount.y, -mount.north);
      const screen = {
        spotId: mount.spotId,
        mount,
        canvas,
        ctx,
        tex,
        mat,
        mesh,
        slideIdx: 0,
        customDeck: null,
        activeImageUrl: null,
        unsubscribeImage: null,
        dirty: false,
      };
      mesh.visible = shouldRender(screen);
      scene.add(mesh);
      renderScreen(screen);
      screens.set(mount.spotId, screen);
    }
  }

  function flushVisible() {
    for (const screen of screens.values()) {
      const visible = shouldRender(screen);
      screen.mesh.visible = visible;
      if (visible && screen.dirty) renderScreen(screen);
    }
  }

  function collectDeckImageUrls(deck) {
    if (!deck?.slides?.length) return [];
    const urls = [];
    for (const slide of deck.slides) {
      if (slide?.kind === 'image' && typeof slide.url === 'string' && slide.url) {
        urls.push(slide.url);
      }
    }
    return urls;
  }

  function screenScopeKey(screen) {
    return `screen:${screen.spotId}`;
  }

  function updateScreenDeckState(screen, deck, slideIndex) {
    const nextDeck = deck?.slides?.length ? deck : null;
    const prevDeck = screen.customDeck;
    const deckChanged = !nextDeck || prevDeck?.id !== nextDeck.id;
    if (deckChanged) {
      clearScreenImageSubscription(screen);
    }
    screen.customDeck = nextDeck;
    const nextUrls = collectDeckImageUrls(nextDeck);
    if (typeof imageLoader.setScopeUrls === 'function') {
      imageLoader.setScopeUrls(screenScopeKey(screen), nextUrls);
    } else if (deckChanged && typeof imageLoader.invalidate === 'function') {
      const prevUrls = collectDeckImageUrls(prevDeck);
      if (prevUrls.length > 0) {
        const retained = new Set();
        for (const other of screens.values()) {
          for (const url of collectDeckImageUrls(other.customDeck)) {
            retained.add(url);
          }
        }
        for (const url of prevUrls) {
          if (!retained.has(url)) {
            imageLoader.invalidate(url);
          }
        }
      }
    } else if (deckChanged && typeof imageLoader.clear === 'function') {
      let anyImages = false;
      for (const other of screens.values()) {
        if (collectDeckImageUrls(other.customDeck).length > 0) {
          anyImages = true;
          break;
        }
      }
      if (!anyImages) {
        imageLoader.clear();
      }
    }
    const slides = getScreenSlides(screen);
    screen.slideIdx = normalizeSlideIndex(slideIndex, slides.length);
  }

  function applyDeck(screen, deck, slideIndex) {
    updateScreenDeckState(screen, deck, slideIndex);
    return renderScreen(screen);
  }

  syncMounts(mounts);

  function resolveScreen(spotId) {
    if (spotId === undefined || spotId === null) {
      return screens.values().next().value ?? null;
    }
    return typeof spotId === 'string' ? (screens.get(spotId) ?? null) : null;
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    for (const screen of screens.values()) {
      clearScreenImageSubscription(screen);
      if (typeof imageLoader.releaseScope === 'function') {
        imageLoader.releaseScope(screenScopeKey(screen));
      } else if (typeof imageLoader.setScopeUrls === 'function') {
        imageLoader.setScopeUrls(screenScopeKey(screen), []);
      } else if (typeof imageLoader.invalidate === 'function') {
        for (const url of collectDeckImageUrls(screen.customDeck)) {
          imageLoader.invalidate(url);
        }
      }
      screen.customDeck = null;
      if (screen.mesh.parent) {
        screen.mesh.parent.remove(screen.mesh);
      } else {
        scene?.remove?.(screen.mesh);
      }
      screen.tex.dispose();
      screen.mat.dispose();
    }
    screens.clear();
    if (ownsImageLoader) {
      imageLoader.clear?.();
    }
    planeGeo.dispose();
  }

  return {
    getSlide(spotId) {
      const screen = resolveScreen(spotId);
      if (!screen) return null;
      const slides = getScreenSlides(screen);
      const idx = normalizeSlideIndex(screen.slideIdx, slides.length);
      return formatSlidePayload(screen, slides, idx);
    },
    getSlides() {
      const result = {};
      for (const [spotId, screen] of screens) {
        result[spotId] = screen.slideIdx;
      }
      return result;
    },
    setSlide(spotId, index) {
      const screen = resolveScreen(spotId);
      if (!screen) return null;
      const slides = getScreenSlides(screen);
      screen.slideIdx = normalizeSlideIndex(index, slides.length);
      return renderScreen(screen);
    },
    setSlides(slideMap) {
      for (const [spotId, screen] of screens) {
        const slides = getScreenSlides(screen);
        const raw = slideMap && typeof slideMap === 'object' ? slideMap[spotId] : 0;
        screen.slideIdx = normalizeSlideIndex(Number.isInteger(raw) ? raw : 0, slides.length);
        renderScreen(screen);
      }
    },
    setDeck(spotId, deck, slideIndex = 0) {
      const screen = resolveScreen(spotId);
      return screen ? applyDeck(screen, deck, slideIndex) : null;
    },
    setDecks(deckMap, slideMap = null) {
      const updates = [];
      for (const [spotId, screen] of screens) {
        const nextDeck = deckMap && typeof deckMap === 'object' ? deckMap[spotId] : null;
        const raw = slideMap && typeof slideMap === 'object' ? slideMap[spotId] : screen.slideIdx;
        updates.push({ screen, nextDeck, slideIndex: Number.isInteger(raw) ? raw : 0 });
      }
      // Register non-empty decks before clearing null/empty screens so shared or moved URLs stay retained.
      for (const { screen, nextDeck, slideIndex } of updates) {
        if (nextDeck?.slides?.length) {
          updateScreenDeckState(screen, nextDeck, slideIndex);
        }
      }
      for (const { screen, nextDeck, slideIndex } of updates) {
        if (!nextDeck?.slides?.length) {
          updateScreenDeckState(screen, nextDeck, slideIndex);
        }
      }
      for (const { screen } of updates) {
        renderScreen(screen);
      }
    },
    setSessionTokenProvider(provider) {
      imageLoader.setSessionTokenProvider?.(provider);
    },
    stepSlide(spotId, delta = 1) {
      const screen = resolveScreen(spotId);
      if (!screen) return null;
      const slides = getScreenSlides(screen);
      const step = delta < 0 ? -1 : 1;
      screen.slideIdx = normalizeSlideIndex(screen.slideIdx + step, slides.length);
      return renderScreen(screen);
    },
    setViewer(player) {
      trackViewer = true;
      viewer = player && Number.isFinite(player.x + player.north + player.floor) ? player : null;
      flushVisible();
    },
    setActiveSpot(spotId) {
      activeSpotId = typeof spotId === 'string' && spotId ? spotId : null;
      flushVisible();
    },
    setAnisotropy(nextAnisotropy) {
      explicitAnisotropy = Number.isFinite(nextAnisotropy) ? nextAnisotropy : undefined;
      const anisotropy = resolveAnisotropy();
      let updated = 0;
      for (const screen of screens.values()) {
        if (applySurfaceTextureFiltering(screen.tex, anisotropy)) {
          updated += 1;
        }
      }
      return updated;
    },
    refreshLocale() {
      for (const screen of screens.values()) {
        renderScreen(screen);
      }
    },
    syncMounts,
    dispose,
  };
}
