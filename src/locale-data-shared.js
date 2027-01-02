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
  velas: { en: 'Estación Mirador Velas', ko: '촛불 전망역' },
  northwest: { en: 'Estación Acantilado Noroeste', ko: '북서쪽 절벽역' },
  'west-mirador': { en: 'Estación Mirador Oeste', ko: '서쪽 전망역' },
  west: { en: 'Estación Mercado Oeste', ko: '서쪽 시장역' },
  'west-hills': { en: 'Estación Terrazas Oeste', ko: '서쪽 테라스역' },
  south: { en: 'Estación Puerta Sur', ko: '남쪽 관문역' },
  'lower-city': { en: 'Estación Ciudad Baja', ko: '아래 도시역' },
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
  'Estación Mirador Velas': {
    en: ['Estación Mirador Velas', 'Candle Sanctuary Station'],
    ko: ['촛불 전망역', '촛불 전망역'],
  },
  'Estación Acantilado Noroeste': {
    en: ['Estación Acantilado Noroeste', 'Northwest Cliff Station'],
    ko: ['북서쪽 절벽역', '북서쪽 절벽역'],
  },
  'Estación Mirador Oeste': {
    en: ['Estación Mirador Oeste', 'West Mirador Station'],
    ko: ['서쪽 전망역', '서쪽 전망역'],
  },
  'Estación Terrazas Oeste': {
    en: ['Estación Terrazas Oeste', 'West Hills Terrace Station'],
    ko: ['서쪽 테라스역', '서쪽 테라스역'],
  },
  'Estación Puerta Sur': {
    en: ['Estación Puerta Sur', 'South Gate Station'],
    ko: ['남쪽 관문역', '남쪽 관문역'],
  },
  'Estación Ciudad Baja': {
    en: ['Estación Ciudad Baja', 'Lower City Station'],
    ko: ['아래 도시역', '아래 도시역'],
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
  'Acceso Túnel': {
    en: ['Acceso Túnel', 'Tunnel Access'],
    ko: ['터널 진입로', '터널 진입로'],
  },
  'Arco de las Estrellas Este': {
    en: ['Arco de las Estrellas Este', 'East Starlight Arch'],
    ko: ['동쪽 별빛 아치', '동쪽 별빛 아치'],
  },
  'Arco de las Estrellas Oeste': {
    en: ['Arco de las Estrellas Oeste', 'West Starlight Arch'],
    ko: ['서쪽 별빛 아치', '서쪽 별빛 아치'],
  },
  'Avenida de la Estación': {
    en: ['Avenida de la Estación', 'Station Avenue'],
    ko: ['중앙역 대로', '중앙역 대로'],
  },
  'Avenida del Mercado': {
    en: ['Avenida del Mercado', 'Market Avenue'],
    ko: ['시장 대로', '시장 대로'],
  },
  'Barrio de los Artistas': {
    en: ['Barrio de los Artistas', 'Artists Quarter'],
    ko: ['예술가 지구', '예술가 지구'],
  },
  'Callejón de la Panadería': {
    en: ['Callejón de la Panadería', 'Bakery Alley'],
    ko: ['빵집 골목', '빵집 골목'],
  },
  'Callejón de los Artistas': {
    en: ['Callejón de los Artistas', 'Artists Alley'],
    ko: ['예술가 골목', '예술가 골목'],
  },
  'Callejón de los Sueños': {
    en: ['Callejón de los Sueños', 'Alley of Dreams'],
    ko: ['꿈의 골목', '꿈의 골목'],
  },
  'Callejón del Farol Oeste': {
    en: ['Callejón del Farol Oeste', 'West Lantern Alley'],
    ko: ['서쪽 등불 골목', '서쪽 등불 골목'],
  },
  'Callejón del Reloj': {
    en: ['Callejón del Reloj', 'Clocktower Alley'],
    ko: ['시계탑 골목', '시계탑 골목'],
  },
  'Camino de las Linternas': {
    en: ['Camino de las Linternas', 'Lantern Path'],
    ko: ['등불 산책로', '등불 산책로'],
  },
  'Camino del Panteón': {
    en: ['Camino del Panteón', 'Sanctuary Path'],
    ko: ['촛불 성소 길', '촛불 성소 길'],
  },
  'Crown Tower': {
    en: ['Crown Tower', 'Torre de la Corona'],
    ko: ['왕관 탑', '왕관 탑'],
  },
  'Cuesta de las Flores': {
    en: ['Cuesta de las Flores', 'Flower Slope'],
    ko: ['꽃길 오르막', '꽃길 오르막'],
  },
  'Cuesta del Consejo': {
    en: ['Cuesta del Consejo', 'Council Slope'],
    ko: ['회의실 언덕길', '회의실 언덕길'],
  },
  'Gallery Balcony Casa': {
    en: ['Gallery Balcony Casa', 'Gallery Balcony Casa'],
    ko: ['회랑 발코니 카사', '회랑 발코니 카사'],
  },
  'Gallery Casa': {
    en: ['Gallery Casa', 'Gallery Casa'],
    ko: ['회랑 카사', '회랑 카사'],
  },
  'Lantern Street Shop': {
    en: ['Lantern Street Shop', 'Tienda de las Luces'],
    ko: ['등불 거리 상점', '등불 거리 상점'],
  },
  'Mercado de Guitarras': {
    en: ['Mercado de Guitarras', 'Guitar Market'],
    ko: ['기타 시장', '기타 시장'],
  },
  'Mirador del Acantilado Norte': {
    en: ['Mirador del Acantilado Norte', 'North Cliff Overlook'],
    ko: ['북쪽 절벽 전망대', '북쪽 절벽 전망대'],
  },
  'Mirador del Acantilado Sur': {
    en: ['Mirador del Acantilado Sur', 'South Cliff Overlook'],
    ko: ['남쪽 절벽 전망대', '남쪽 절벽 전망대'],
  },
  'Mirador del Café Oeste': {
    en: ['Mirador del Café Oeste', 'West Café Overlook'],
    ko: ['서쪽 카페 전망대', '서쪽 카페 전망대'],
  },
  'Mirador del Consejo': {
    en: ['Mirador del Consejo', 'Council Overlook'],
    ko: ['대회의실 전망대', '대회의실 전망대'],
  },
  'Pasarela Norte Estación': {
    en: ['Pasarela Norte Estación', 'North Station Walkway'],
    ko: ['중앙역 북쪽 보행교', '중앙역 북쪽 보행교'],
  },
  'Paseo de la Música': {
    en: ['Paseo de la Música', 'Music Promenade'],
    ko: ['음악 산책로', '음악 산책로'],
  },
  'Paseo de las Velas': {
    en: ['Paseo de las Velas', 'Candle Promenade'],
    ko: ['촛불 산책로', '촛불 산책로'],
  },
  'Paseo del Comercio': {
    en: ['Paseo del Comercio', 'Commerce Promenade'],
    ko: ['상업 거리', '상업 거리'],
  },
  'Paseo del Gimnasio': {
    en: ['Paseo del Gimnasio', 'Fitness Promenade'],
    ko: ['피트니스 산책로', '피트니스 산책로'],
  },
  'Plaza Abuelita': {
    en: ['Plaza Abuelita', 'Abuelita Plaza'],
    ko: ['할머니 광장', '할머니 광장'],
  },
  'Plaza Casa': {
    en: ['Plaza Casa', 'Plaza Casa'],
    ko: ['광장 카사', '광장 카사'],
  },
  'Plaza Mercado Oeste': {
    en: ['Plaza Mercado Oeste', 'West Market Plaza'],
    ko: ['서쪽 시장 광장', '서쪽 시장 광장'],
  },
  'Plaza Supermercado': {
    en: ['Plaza Supermercado', 'Supermarket Plaza'],
    ko: ['슈퍼마켓 광장', '슈퍼마켓 광장'],
  },
  'Plaza del Consejo': {
    en: ['Plaza del Consejo', 'Council Plaza'],
    ko: ['대회의실 광장', '대회의실 광장'],
  },
  'Puente de Cristal': {
    en: ['Puente de Cristal', 'Crystal Bridge'],
    ko: ['수정 전망교', '수정 전망교'],
  },
  'Puente del Ocaso': {
    en: ['Puente del Ocaso', 'Sunset Bridge'],
    ko: ['노을빛 다리', '노을빛 다리'],
  },
  'Puente del Teleférico': {
    en: ['Puente del Teleférico', 'Cable Car Bridge'],
    ko: ['케이블카 하늘다리', '케이블카 하늘다리'],
  },
  'Rampa Estación Oeste': {
    en: ['Rampa Estación Oeste', 'West Station Ramp'],
    ko: ['서쪽 역 경사로', '서쪽 역 경사로'],
  },
  'Rampa Mercado Oeste': {
    en: ['Rampa Mercado Oeste', 'West Market Ramp'],
    ko: ['서쪽 시장 경사로', '서쪽 시장 경사로'],
  },
  'Rampa de la Ciudad Baja': {
    en: ['Rampa de la Ciudad Baja', 'Lower City Ramp'],
    ko: ['아래 도시 경사로', '아래 도시 경사로'],
  },
  'Rampa del Túnel Sur': {
    en: ['Rampa del Túnel Sur', 'South Tunnel Ramp'],
    ko: ['남쪽 터널 경사로', '남쪽 터널 경사로'],
  },
  'Sendero de los Alebrijes': {
    en: ['Sendero de los Alebrijes', 'Alebrije Trail'],
    ko: ['알레브리헤 산책로', '알레브리헤 산책로'],
  },
  'Sendero de los Arcos': {
    en: ['Sendero de los Arcos', 'Arch Trail'],
    ko: ['아치 산책로', '아치 산책로'],
  },
  'Sendero del Cenote': {
    en: ['Sendero del Cenote', 'Cenote Trail'],
    ko: ['세노테 산책로', '세노테 산책로'],
  },
  'Subida de los Artistas': {
    en: ['Subida de los Artistas', 'Artists Ascent'],
    ko: ['예술가 언덕길', '예술가 언덕길'],
  },
  'Subida del Panteón Este': {
    en: ['Subida del Panteón Este', 'East Sanctuary Ascent'],
    ko: ['동쪽 성소 오르막길', '동쪽 성소 오르막길'],
  },
  'Viaducto Gótico': {
    en: ['Viaducto Gótico', 'Gothic Viaduct'],
    ko: ['고딕 아치교', '고딕 아치교'],
  },
  'Portal del Castillo': {
    en: ['Portal del Castillo', 'Castle Gate'],
    ko: ['고딕 성 관문', '고딕 성 관문'],
  },
  'Patio del Castillo': {
    en: ['Patio del Castillo', 'Castle Courtyard'],
    ko: ['고딕 성 안뜰', '고딕 성 안뜰'],
  },
  'Salón de las Velas': {
    en: ['Salón de las Velas', 'Candlelit Hall'],
    ko: ['촛불의 전당', '촛불의 전당'],
  },
  'Escalera Oeste': {
    en: ['Escalera Oeste', 'West Castle Stair'],
    ko: ['성 서쪽 계단', '성 서쪽 계단'],
  },
  'Escalera Este': {
    en: ['Escalera Este', 'East Castle Stair'],
    ko: ['성 동쪽 계단', '성 동쪽 계단'],
  },
  'Galería Oeste': {
    en: ['Galería Oeste', 'West Castle Gallery'],
    ko: ['성 서쪽 회랑', '성 서쪽 회랑'],
  },
  'Galería Este': {
    en: ['Galería Este', 'East Castle Gallery'],
    ko: ['성 동쪽 회랑', '성 동쪽 회랑'],
  },
  'Almena Norte': {
    en: ['Almena Norte', 'North Rampart'],
    ko: ['북쪽 성벽 회랑', '북쪽 성벽 회랑'],
  },
  'Balcón Oeste': {
    en: ['Balcón Oeste', 'West Castle Balcony'],
    ko: ['성 서쪽 발코니', '성 서쪽 발코니'],
  },
  'Balcón Este': {
    en: ['Balcón Este', 'East Castle Balcony'],
    ko: ['성 동쪽 발코니', '성 동쪽 발코니'],
  },
  'Escalera de la Torre': {
    en: ['Escalera de la Torre', 'Tower Staircase'],
    ko: ['천문탑 계단', '천문탑 계단'],
  },
  'Torre del Reloj y Astronomía': {
    en: ['Torre del Reloj y Astronomía', 'Clock & Astronomy Tower'],
    ko: ['시계 천문탑', '시계 천문탑'],
  },
  'Torreón Suroeste': {
    en: ['Torreón Suroeste', 'Southwest Turret'],
    ko: ['남서쪽 첨탑', '남서쪽 첨탑'],
  },
  'Torreón Sureste': {
    en: ['Torreón Sureste', 'Southeast Turret'],
    ko: ['남동쪽 첨탑', '남동쪽 첨탑'],
  },
  'Torreón Noroeste': {
    en: ['Torreón Noroeste', 'Northwest Turret'],
    ko: ['북서쪽 첨탑', '북서쪽 첨탑'],
  },
  'Torreón Noreste': {
    en: ['Torreón Noreste', 'Northeast Turret'],
    ko: ['북동쪽 첨탑', '북동쪽 첨탑'],
  },
  'Portal del Callejón Mágico': {
    en: ['Portal del Callejón Mágico', 'Wizarding Alley Portal'],
    ko: ['마법 골목 관문', '마법 골목 관문'],
  },
  'Callejón del Encanto': {
    en: ['Callejón del Encanto', 'Enchanted Alley'],
    ko: ['마법 상점 골목', '마법 상점 골목'],
  },
  'Plaza del Caldero Estelar': {
    en: ['Plaza del Caldero Estelar', 'Starlight Cauldron Plaza'],
    ko: ['별빛 가마솥 광장', '별빛 가마솥 광장'],
  },
  'Gothic Castle': {
    en: ['Gothic Castle', 'Gothic Castle'],
    ko: ['고딕 성', '고딕 성'],
  },
  'West Wizarding Village': {
    en: ['West Wizarding Village', 'West Wizarding Village'],
    ko: ['서쪽 마법 마을', '서쪽 마법 마을'],
  },
  'Casa del Consejo': {
    en: ['Casa del Consejo', 'Casa del Consejo'],
    ko: ['대회의실 센터', '대회의실 센터'],
  },
  'West Cliffs': {
    en: ['West Cliffs', 'West Cliffs'],
    ko: ['서쪽 절벽', '서쪽 절벽'],
  },
  'Arco de las Estrellas Este Casa': {
    en: ['Arco de las Estrellas Este Casa', 'Arco de las Estrellas Este Casa'],
    ko: ['동쪽 별빛 아치 카사', '동쪽 별빛 아치 카사'],
  },
  'Arco de las Estrellas Oeste Casa': {
    en: ['Arco de las Estrellas Oeste Casa', 'Arco de las Estrellas Oeste Casa'],
    ko: ['서쪽 별빛 아치 카사', '서쪽 별빛 아치 카사'],
  },
  'Belfry Court Casa': {
    en: ['Belfry Court Casa', 'Belfry Court Casa'],
    ko: ['종탑 안뜰 카사', '종탑 안뜰 카사'],
  },
  'Callejón del Reloj Casa': {
    en: ['Callejón del Reloj Casa', 'Callejón del Reloj Casa'],
    ko: ['시계탑 골목 카사', '시계탑 골목 카사'],
  },
  'Camino de las Linternas Casa': {
    en: ['Camino de las Linternas Casa', 'Camino de las Linternas Casa'],
    ko: ['등불 산책로 카사', '등불 산책로 카사'],
  },
  'Camino del Panteón Casa': {
    en: ['Camino del Panteón Casa', 'Camino del Panteón Casa'],
    ko: ['촛불 성소 길 카사', '촛불 성소 길 카사'],
  },
  'East Hills': {
    en: ['East Hills', 'East Hills'],
    ko: ['동쪽 언덕', '동쪽 언덕'],
  },
  'East Hills · Terrace 3': {
    en: ['East Hills · Terrace 3', 'East Hills · Terrace 3'],
    ko: ['동쪽 언덕 · 테라스 3', '동쪽 언덕 · 테라스 3'],
  },
  'East Hills · Terrace 4': {
    en: ['East Hills · Terrace 4', 'East Hills · Terrace 4'],
    ko: ['동쪽 언덕 · 테라스 4', '동쪽 언덕 · 테라스 4'],
  },
  'East Hills · Terrace 5': {
    en: ['East Hills · Terrace 5', 'East Hills · Terrace 5'],
    ko: ['동쪽 언덕 · 테라스 5', '동쪽 언덕 · 테라스 5'],
  },
  'East Hills · Terrace 6': {
    en: ['East Hills · Terrace 6', 'East Hills · Terrace 6'],
    ko: ['동쪽 언덕 · 테라스 6', '동쪽 언덕 · 테라스 6'],
  },
  'East Terrace 2 Casa': {
    en: ['East Terrace 2 Casa', 'East Terrace 2 Casa'],
    ko: ['동쪽 테라스 2 카사', '동쪽 테라스 2 카사'],
  },
  'East Terrace 4 Casa': {
    en: ['East Terrace 4 Casa', 'East Terrace 4 Casa'],
    ko: ['동쪽 테라스 4 카사', '동쪽 테라스 4 카사'],
  },
  'East Terrace 5 Casa': {
    en: ['East Terrace 5 Casa', 'East Terrace 5 Casa'],
    ko: ['동쪽 테라스 5 카사', '동쪽 테라스 5 카사'],
  },
  'East Terrace 6 Casa': {
    en: ['East Terrace 6 Casa', 'East Terrace 6 Casa'],
    ko: ['동쪽 테라스 6 카사', '동쪽 테라스 6 카사'],
  },
  'Lantern Balcony Casa': {
    en: ['Lantern Balcony Casa', 'Lantern Balcony Casa'],
    ko: ['등불 발코니 카사', '등불 발코니 카사'],
  },
  'Mirador del Acantilado Norte Casa': {
    en: ['Mirador del Acantilado Norte Casa', 'Mirador del Acantilado Norte Casa'],
    ko: ['북쪽 절벽 전망대 카사', '북쪽 절벽 전망대 카사'],
  },
  'Sendero de los Alebrijes Casa': {
    en: ['Sendero de los Alebrijes Casa', 'Sendero de los Alebrijes Casa'],
    ko: ['알레브리헤 산책로 카사', '알레브리헤 산책로 카사'],
  },
  'West Hills': {
    en: ['West Hills', 'West Hills'],
    ko: ['서쪽 언덕', '서쪽 언덕'],
  },
  'West Hills · Terrace 2': {
    en: ['West Hills · Terrace 2', 'West Hills · Terrace 2'],
    ko: ['서쪽 언덕 · 테라스 2', '서쪽 언덕 · 테라스 2'],
  },
  'West Hills · Terrace 3': {
    en: ['West Hills · Terrace 3', 'West Hills · Terrace 3'],
    ko: ['서쪽 언덕 · 테라스 3', '서쪽 언덕 · 테라스 3'],
  },
  'West Hills · Terrace 4': {
    en: ['West Hills · Terrace 4', 'West Hills · Terrace 4'],
    ko: ['서쪽 언덕 · 테라스 4', '서쪽 언덕 · 테라스 4'],
  },
  'West Hills · Terrace 6': {
    en: ['West Hills · Terrace 6', 'West Hills · Terrace 6'],
    ko: ['서쪽 언덕 · 테라스 6', '서쪽 언덕 · 테라스 6'],
  },
  'West Terrace 1 Casa': {
    en: ['West Terrace 1 Casa', 'West Terrace 1 Casa'],
    ko: ['서쪽 테라스 1 카사', '서쪽 테라스 1 카사'],
  },
  'West Terrace 2 Casa': {
    en: ['West Terrace 2 Casa', 'West Terrace 2 Casa'],
    ko: ['서쪽 테라스 2 카사', '서쪽 테라스 2 카사'],
  },
  'West Terrace 5 Casa': {
    en: ['West Terrace 5 Casa', 'West Terrace 5 Casa'],
    ko: ['서쪽 테라스 5 카사', '서쪽 테라스 5 카사'],
  },
  'West Terrace 6 Casa': {
    en: ['West Terrace 6 Casa', 'West Terrace 6 Casa'],
    ko: ['서쪽 테라스 6 카사', '서쪽 테라스 6 카사'],
  },
  'Land of the Dead': {
    en: ['Land of the Dead', 'Land of the Dead'],
    ko: ['죽은 자들의 땅', '죽은 자들의 땅'],
  },
};

export const REGION_PATTERN_LABELS = {
  directions: {
    West: { en: 'West', ko: '서쪽' },
    East: { en: 'East', ko: '동쪽' },
  },
  hills: { en: 'Hills', ko: '언덕' },
  terrace: { en: 'Terrace', ko: '테라스' },
  casa: { en: 'Casa', ko: '카사' },
};
