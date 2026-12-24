// Keyed-by-id locale overlays for entities in shared/district.json so Blender
// exports never erase translated copy. Intentional Spanish proper nouns and
// cultural terms (Puente de Flores, Plaza de los Recuerdos, Café de Olla,
// Pan de Muerto, Alebrije, Papel Picado, etc.) are preserved in both locales.

export const TROLLEY_LABELS = {
  'trolley-red': { en: 'Tranvía Rojo', ko: '빨간 전망 트램' },
  'trolley-pink': { en: 'Tranvía Rosa', ko: '분홍 축제 트램' },
  'trolley-gold': { en: 'Tranvía Dorado', ko: '황금 마리골드 트램' },
};

export const STATION_LABELS = {
  central: { en: 'Estación Central', ko: '중앙역' },
  east: { en: 'Estación Mirador Este', ko: '동쪽 전망역' },
  north: { en: 'Estación Panteón Norte', ko: '북쪽 성소역' },
  west: { en: 'Estación Mercado Oeste', ko: '서쪽 시장역' },
};

export const CABLECAR_LABELS = {
  'teleferico-norte': {
    en: 'Teleférico de las Estrellas',
    ko: '별빛 정상 케이블카',
    start: { en: 'Crown Hub', ko: '크라운 승강장' },
    end: { en: 'Mirador de las Estrellas', ko: '별빛 정상' },
  },
  'teleferico-este': {
    en: 'Teleférico de la Estación',
    ko: '중앙역 횡단 케이블카',
    start: { en: 'Crown Hub', ko: '크라운 승강장' },
    end: { en: 'Sala Mirador', ko: '스카이 회의실 승강장' },
  },
};

// Region location & minimap caption lookups for both locales.
// Note: Default `en` location strings preserve the exact names asserted by test/browser.js
// (e.g. "Arrival Gate", "Lantern Street", "Plaza of Memories", "East Lookout",
// "Belfry Walk", "Terrace Stair", "Lantern Quarter", "Sky Stair", "Crown Overlook").

export const REGION_LABELS = {
  'Marigold Bridge': {
    en: ['Marigold Bridge', 'Puente de Flores'],
    ko: ['마리골드 다리', 'Puente de Flores'],
  },
  'Arrival Gate': { en: ['Arrival Gate', 'Puerta de Llegada'], ko: ['입국 관문', '입국 관문'] },
  'Arrival Checkpoint': {
    en: ['Arrival Checkpoint', 'Aduana (Interior)'],
    ko: ['입국 검문소', '입국 검문소 (실내)'],
  },
  'Lantern Street': {
    en: ['Lantern Street', 'Calle de las Luces'],
    ko: ['등불 거리', '등불 거리'],
  },
  'Plaza of Memories': {
    en: ['Plaza of Memories', 'Plaza de los Recuerdos'],
    ko: ['추억 광장', 'Plaza de los Recuerdos'],
  },
  'Palacio de los Recuerdos': {
    en: ['Palacio de los Recuerdos', 'Palacio (Interior)'],
    ko: ['추억의 궁전', '추억의 궁전 (실내)'],
  },
  'Belfry Walk': { en: ['Belfry Walk', 'Paseo del Campanario'], ko: ['종탑 길', '종탑 길'] },
  'Belfry Court': { en: ['Belfry Court', 'Patio del Campanario'], ko: ['종탑 안뜰', '종탑 안뜰'] },
  'Terrace Stair': { en: ['Terrace Stair', 'Escalinata'], ko: ['테라스 계단', '테라스 계단'] },
  'Lantern Quarter': {
    en: ['Lantern Quarter', 'Barrio de las Luces'],
    ko: ['랜턴 지구', '랜턴 지구'],
  },
  'West Gallery': { en: ['West Gallery', 'Galería Poniente'], ko: ['서쪽 회랑', '서쪽 회랑'] },
  'East Gallery': { en: ['East Gallery', 'Galería Oriente'], ko: ['동쪽 회랑', '동쪽 회랑'] },
  'Sky Stair': { en: ['Sky Stair', 'Escalera del Cielo'], ko: ['하늘 계단', '하늘 계단'] },
  'Crown Overlook': {
    en: ['Crown Overlook', 'Mirador de la Corona'],
    ko: ['왕관 전망대', '왕관 전망대'],
  },
  'Lower City': { en: ['Lower City', 'Ciudad Baja'], ko: ['아래 도시', '아래 도시'] },
  'Hillside Stair': {
    en: ['Hillside Stair', 'Escalinata de la Ladera'],
    ko: ['언덕 계단', '언덕 계단'],
  },
  'Lantern Balcony': {
    en: ['Lantern Balcony', 'Balcón de las Luces'],
    ko: ['등불 발코니', '등불 발코니'],
  },
  'Crown Stair': { en: ['Crown Stair', 'Escalinata de la Corona'], ko: ['왕관 계단', '왕관 계단'] },
  'West Passage': { en: ['West Passage', 'Pasaje Poniente'], ko: ['서쪽 통로', '서쪽 통로'] },
  'East Passage': { en: ['East Passage', 'Pasaje Oriente'], ko: ['동쪽 통로', '동쪽 통로'] },
  'West Stair': { en: ['West Stair', 'Escalera Poniente'], ko: ['서쪽 계단', '서쪽 계단'] },
  'East Stair': { en: ['East Stair', 'Escalera Oriente'], ko: ['동쪽 계단', '동쪽 계단'] },
  'West Lookout': { en: ['West Lookout', 'Mirador Poniente'], ko: ['서쪽 전망대', '서쪽 전망대'] },
  'East Lookout': { en: ['East Lookout', 'Mirador Oriente'], ko: ['동쪽 전망대', '동쪽 전망대'] },
  'Gate Stair': { en: ['Gate Stair', 'Bajada de la Puerta'], ko: ['관문 계단', '관문 계단'] },
  'Estación Central': {
    en: ['Estación Central', 'Grand Central Station'],
    ko: ['중앙 기차역', '중앙 기차역'],
  },
  'Estación Mercado Oeste': {
    en: ['Estación Mercado Oeste', 'West Trolley Station'],
    ko: ['서쪽 트램역', '서쪽 트램역'],
  },
  'Estación Panteón Norte': {
    en: ['Estación Panteón Norte', 'North Sanctuary Station'],
    ko: ['북쪽 성소역', '북쪽 성소역'],
  },
  'Teleférico Corona': {
    en: ['Teleférico Corona', 'Sky Cable Car Hub'],
    ko: ['스카이 케이블카 승강장', '스카이 케이블카 승강장'],
  },
  'Supermercado Cempasúchil · 코코 슈퍼마켓': {
    en: ['Supermercado Cempasúchil', 'Supermercado (Interior)'],
    ko: ['코코 슈퍼마켓', '코코 슈퍼마켓 (실내)'],
  },
  'Mercado Express · 서쪽 슈퍼마켓': {
    en: ['Mercado Express', 'Mercado Express (Interior)'],
    ko: ['서쪽 슈퍼마켓', '서쪽 마트 (실내)'],
  },
  'Casa del Consejo · 대회의실 센터': {
    en: ['Casa del Consejo', 'Conference Hall (Interior)'],
    ko: ['대회의실 센터', '대회의실 (실내)'],
  },
  'Sala Mirador · 스카이 전망 회의실': {
    en: ['Sala Mirador', 'Sky Conference Room (Interior)'],
    ko: ['스카이 전망 회의실', '전망 회의실 (실내)'],
  },
  'Café Marigold': {
    en: ['Café Marigold', 'Café Marigold'],
    ko: ['카페 마리골드', '카페 마리골드'],
  },
  'Café de la Estación': {
    en: ['Café de la Estación', 'Station Café'],
    ko: ['중앙역 카페', '중앙역 카페'],
  },
  'Café de la Estación · 중앙역 카페': {
    en: ['Café de la Estación', 'Station Café (Interior)'],
    ko: ['중앙역 카페', '중앙역 카페 (실내)'],
  },
  'Panadería & Café Abuelita': {
    en: ['Panadería & Café Abuelita', 'Abuelita Bakery & Café'],
    ko: ['할머니 빵집 카페', '할머니 빵집 카페'],
  },
  'Café del Mirador · 서쪽 전망 카페': {
    en: ['Café del Mirador', 'West Cliff Café'],
    ko: ['서쪽 전망 카페', '절벽 전망 카페'],
  },
  'Café Estrella Norte · 별빛 카페': {
    en: ['Café Estrella Norte', 'Starlight Café'],
    ko: ['별빛 카페', '별빛 카페'],
  },
  'Café de las Velas · 촛불 성소 카페': {
    en: ['Café de las Velas', 'Candle Sanctuary Café'],
    ko: ['촛불 성소 카페', '촛불 성소 카페'],
  },
  'Chocolatería del Acantilado': {
    en: ['Chocolatería del Acantilado', 'Cliffside Chocolate Café'],
    ko: ['절벽 초콜릿 카페', '절벽 초콜릿 카페'],
  },
  'Chocolatería del Acantilado · 절벽 초콜릿 카페': {
    en: ['Chocolatería del Acantilado', 'Cliffside Chocolate Café (Interior)'],
    ko: ['절벽 초콜릿 카페', '절벽 초콜릿 카페 (실내)'],
  },
  'Café Mirador de las Estrellas · 별빛 정상 카페': {
    en: ['Café Mirador de las Estrellas', 'Starlight Summit Café'],
    ko: ['별빛 정상 카페', '별빛 정상 카페'],
  },
  'Gran Panteón de las Velas': {
    en: ['Gran Panteón de las Velas', 'Candlelit Sanctuary'],
    ko: ['촛불 묘지 성소', '촛불 묘지 성소'],
  },
  'Mausoleo de las Velas': {
    en: ['Mausoleo de las Velas', 'Mausoleum (Interior)'],
    ko: ['촛불 마우솔레움', '촛불 마우솔레움 (실내)'],
  },
  'Plaza de la Música': {
    en: ['Plaza de la Música', 'Fiesta Music Plaza'],
    ko: ['피에스타 음악당', '피에스타 음악당'],
  },
  'Mirador de las Estrellas': {
    en: ['Mirador de las Estrellas', 'Starlight Summit'],
    ko: ['별빛 정상', '별빛 정상'],
  },
  'Cenote Crystal Cave': {
    en: ['Cenote Crystal Cave', 'Gruta del Cenote'],
    ko: ['발광 수정 동굴', '발광 수정 동굴'],
  },
  'Marigold Vault Tunnel': {
    en: ['Marigold Vault Tunnel', 'Túnel de Cempasúchil'],
    ko: ['마리골드 터널', '마리골드 터널'],
  },
  'Plaza Fit Gym': {
    en: ['Plaza Fit Gym', 'Outdoor Fitness Park'],
    ko: ['야외 피트니스 파크', '야외 피트니스 파크'],
  },
  'East Rest Lounge': {
    en: ['East Rest Lounge', 'East Rest Lounge'],
    ko: ['동쪽 휴식 라운지', '동쪽 휴식 라운지'],
  },
};
