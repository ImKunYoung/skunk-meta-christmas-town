const STORAGE_KEY = 'coco-locale';
const SUPPORTED_LOCALES = new Set(['en', 'ko']);

export const DICTIONARIES = {
  en: {
    'meta.title': 'Coco · Land of the Dead',
    'canvas.aria': 'The three-dimensional Land of the Dead',

    'lang.toggleAria': 'Switch language to Korean',

    'arrival.eyebrow': 'DÍA DE MUERTOS',
    'arrival.titleLine1': 'Land of',
    'arrival.titleLine2': 'the ',
    'arrival.titleAccent': 'Dead',
    'arrival.tagline': 'Follow the marigolds.',
    'arrival.copy': 'Cross the golden bridge into a city of lights. There’s a place for you on the other side.',
    'arrival.nameLabel': 'YOUR VISITOR NAME',
    'arrival.namePlaceholder': 'e.g. Marisol',
    'arrival.joinButton': 'Cross the bridge',
    'arrival.statusLoading': 'Lighting the city…',
    'arrival.statusReady': '4x Coco Wonderland · Up to 24 visitors',
    'arrival.statusJoining': 'Opening the arrival gate…',
    'arrival.statusConnectionLost': 'Connection lost. Cross again to rejoin.',
    'arrival.statusUnreachable': 'The local district could not be reached. Try again.',
    'arrival.statusLeft': 'You left the district. Cross again any time.',
    'arrival.statusWebglError': 'The city could not be rendered. Use a WebGL 2 browser and reload this page.',
    'arrival.footerLeft': '01 / PUENTE DE FLORES',
    'arrival.footerRightLeft': 'COCO',
    'arrival.footerRightRight': 'A FAN-MADE WORLD',

    'hud.aria': 'Visitor controls',
    'hud.brandTitle': 'Land of the Dead',
    'hud.worldLabel': 'TIERRA DE LOS MUERTOS',
    'hud.visitorSingular': 'visitor',
    'hud.visitorPlural': 'visitors',
    'hud.rosterAria': 'Visitors in the district',
    'hud.youSuffix': ' (you)',
    'hud.audioAria': 'Music and sound',
    'hud.audioOn': 'Music on',
    'hud.audioOff': 'Music off',
    'hud.micAria': 'Microphone',
    'hud.micOn': 'Mic on',
    'hud.micOff': 'Mic off',
    'hud.micPending': 'Mic…',
    'hud.leave': 'Leave',

    'chat.title': 'Plaza chat',
    'chat.hide': 'Hide chat',
    'chat.show': 'Show chat',
    'chat.empty': 'Say hello to the other side.',
    'chat.logAria': 'Chat messages',
    'chat.inputLabel': 'Message',
    'chat.inputPlaceholder': 'Write a message…',
    'chat.sendLabel': 'Send message',

    'map.aria': 'District map',
    'map.caption': 'DISTRICT MAP',

    'controls.aria': 'Movement controls',
    'controls.walk': 'walk',
    'controls.run': 'run',
    'controls.interact': 'interact',
    'controls.lookInitial': 'Click to look',
    'controls.lookLocked': 'Mouse look · Esc releases cursor',
    'controls.lookUnlocked': 'Click or drag to look',
    'controls.chat': 'chat',

    'touch.aria': 'Movement joystick',
    'touch.runHint': 'Push farther to run',
    'touch.lookHint': 'Drag the scene to look',

    'transit.trolleyName': 'Trolley',
    'transit.cableCarName': 'Cable Car',
    'transit.ridingTrolley': 'Tranvía · Riding Coco Trolley',
    'transit.ridingCableCar': 'Teleférico · Riding Sky Cable Car',

    'prompt.disembarkAt': 'Disembark at {station}',
    'prompt.exitVehicle': 'Exit {vehicle} (Nearest Station)',
    'prompt.standUp': 'Stand up',
    'prompt.boardTrolley': 'Board {vehicle} · {station}',
    'prompt.rideCableCar': 'Ride {vehicle} · {station}',
    'prompt.talkNpc': 'Talk to {name} ({role})',
    'prompt.fitnessReps': '{action} ({count} reps)',
    'prompt.shrineCandles': '{action} ({count} lit)',
    'prompt.marketSamples': '{action} ({count})',

    'toast.standTitle': 'Stood up',
    'toast.standDetail': 'Continue exploring the illuminated city!',
    'toast.boardTrolleyTitle': 'Boarded · {vehicle}',
    'toast.boardCableCarTitle': 'Boarded Cable Car · {vehicle}',
    'toast.boardDetail': 'Look around in 360° with your mouse! Press E to disembark.',
    'toast.disembarkTitle': 'Disembarked · {station}',
    'toast.disembarkDetail': 'You stepped safely onto the platform.',
    'toast.benchDetail': 'Take a moment to relax and enjoy the glittering night skyline.',
    'toast.cafeSitDetail': 'Relaxing with warm Café de Olla and fresh pan de muerto.',
    'toast.spotSitDetail': 'Taking in the candlelit night view at a leisurely pace.',
    'toast.spotStandDetail': 'You stood up from your seat.',
    'toast.meetingSlideTitle': 'Meeting Room Slide Changed',
    'toast.meetingSlideDetail': 'Current slide: {title} (Press E near a table chair to sit!)',
    'toast.supermarketDetail': 'Ding! Checked out freshly baked pan de muerto & marigold basket #{count}!',
    'toast.fitnessTitle': 'Plaza Fit · {count} reps complete!',
    'toast.fitnessMilestone': 'Awesome! Celebratory fireworks light up the night sky!',
    'toast.fitnessRegular': 'Energized — fireworks launch every 3 reps!',
    'toast.concertDetail': 'Vibrant mariachi guitar fills the air as fireworks bloom overhead!',
    'toast.shrineDetail': 'Lit remembrance candle #{count}. Golden sky lanterns drift upward.',
    'toast.caveDetail': 'Luminous crystals resonate with glowing teal and violet light!',
    'toast.stationDetail': 'Departure bell! Step near the platform and press E to board a trolley.',
    'toast.stationArrivalTitle': 'Arrived at {station}!',
    'toast.stationArrivalDetail': 'Press E to disembark (departing in 6 seconds).',

    'slides.counter': 'SLIDE {current} / {total}',
  },
  ko: {
    'meta.title': '코코 · 죽은 자들의 세상',
    'canvas.aria': '3차원 죽은 자들의 세상',

    'lang.toggleAria': '언어를 영어로 전환',

    'arrival.eyebrow': '죽은 자들의 날',
    'arrival.titleLine1': '죽은 자들의',
    'arrival.titleLine2': '',
    'arrival.titleAccent': '세상',
    'arrival.tagline': '마리골드 꽃길을 따라가세요.',
    'arrival.copy': '황금빛 다리를 건너 불빛 가득한 도시로 들어가세요. 저편에 당신을 위한 자리가 기다리고 있습니다.',
    'arrival.nameLabel': '방문자 이름',
    'arrival.namePlaceholder': '예: 마리솔',
    'arrival.joinButton': '다리 건너기',
    'arrival.statusLoading': '도시의 불빛을 밝히는 중…',
    'arrival.statusReady': '4배 확장 코코 원더랜드 · 최대 24명 동시 접속',
    'arrival.statusJoining': '입국 관문을 여는 중…',
    'arrival.statusConnectionLost': '연결이 끊어졌습니다. 다시 다리를 건너 입장해 주세요.',
    'arrival.statusUnreachable': '로컬 구역에 연결할 수 없습니다. 다시 시도해 주세요.',
    'arrival.statusLeft': '도시를 떠났습니다. 언제든 다시 입장할 수 있습니다.',
    'arrival.statusWebglError': '도시를 렌더링할 수 없습니다. WebGL 2 지원 브라우저에서 새로고침해 주세요.',
    'arrival.footerLeft': '01 / 마리골드 다리',
    'arrival.footerRightLeft': 'COCO',
    'arrival.footerRightRight': '팬 메이드 월드',

    'hud.aria': '방문자 조작 패널',
    'hud.brandTitle': '죽은 자들의 세상',
    'hud.worldLabel': 'TIERRA DE LOS MUERTOS',
    'hud.visitorSingular': '명 접속 중',
    'hud.visitorPlural': '명 접속 중',
    'hud.rosterAria': '현재 구역의 방문자 목록',
    'hud.youSuffix': ' (나)',
    'hud.audioAria': '음악 및 효과음',
    'hud.audioOn': '음악 켜짐',
    'hud.audioOff': '음악 꺼짐',
    'hud.micAria': '마이크',
    'hud.micOn': '마이크 켜짐',
    'hud.micOff': '마이크 꺼짐',
    'hud.micPending': '마이크…',
    'hud.leave': '나가기',

    'chat.title': '광장 채팅',
    'chat.hide': '채팅 접기',
    'chat.show': '채팅 펼치기',
    'chat.empty': '저편의 방문자들에게 인사를 건네 보세요.',
    'chat.logAria': '채팅 메시지',
    'chat.inputLabel': '메시지',
    'chat.inputPlaceholder': '메시지를 입력하세요…',
    'chat.sendLabel': '메시지 보내기',

    'map.aria': '구역 지도',
    'map.caption': '구역 지도',

    'controls.aria': '이동 조작 안내',
    'controls.walk': '걷기',
    'controls.run': '달리기',
    'controls.interact': '상호작용',
    'controls.lookInitial': '클릭하여 둘러보기',
    'controls.lookLocked': '마우스 시점 · Esc로 커서 해제',
    'controls.lookUnlocked': '클릭 또는 드래그로 둘러보기',
    'controls.chat': '채팅',

    'touch.aria': '이동 조이스틱',
    'touch.runHint': '더 멀리 밀면 달리기',
    'touch.lookHint': '화면을 드래그해 둘러보기',

    'transit.trolleyName': '트램',
    'transit.cableCarName': '케이블카',
    'transit.ridingTrolley': 'Tranvía · 코코 트램 탑승 중',
    'transit.ridingCableCar': 'Teleférico · 케이블카 탑승 중',

    'prompt.disembarkAt': '{station}에서 하차',
    'prompt.exitVehicle': '{vehicle} 하차 (가까운 역)',
    'prompt.standUp': '자리에서 일어나기',
    'prompt.boardTrolley': '{vehicle} 탑승 · {station}',
    'prompt.rideCableCar': '{vehicle} 탑승 · {station}',
    'prompt.talkNpc': '{name}({role})와 대화하기',
    'prompt.fitnessReps': '{action} ({count}회)',
    'prompt.shrineCandles': '{action} ({count}개 점등)',
    'prompt.marketSamples': '{action} ({count})',

    'toast.standTitle': '자리에서 일어났습니다',
    'toast.standDetail': '환상의 도시 탐험을 계속해 보세요!',
    'toast.boardTrolleyTitle': '탑승 완료 · {vehicle}',
    'toast.boardCableCarTitle': '케이블카 탑승 · {vehicle}',
    'toast.boardDetail': '마우스로 360° 야경을 둘러보세요! 내리려면 E 키를 누르세요.',
    'toast.disembarkTitle': '하차 완료 · {station}',
    'toast.disembarkDetail': '안전하게 승강장에 내렸습니다.',
    'toast.benchDetail': '잠시 앉아 반짝이는 코코 야경과 밤하늘을 감상하며 쉬고 있습니다.',
    'toast.cafeSitDetail': '따뜻한 Café de Olla와 판 데 무에르토를 즐기며 쉬고 있습니다.',
    'toast.spotSitDetail': '촛불 야경을 보며 여유롭게 휴식 중입니다.',
    'toast.spotStandDetail': '자리에서 일어났습니다.',
    'toast.meetingSlideTitle': '회의실 프레젠테이션 전환',
    'toast.meetingSlideDetail': '현재 슬라이드: {title} (테이블 의자에서 E 키로 착석 가능!)',
    'toast.supermarketDetail': '띠링! 갓 구운 판 데 무에르토와 마리골드 장바구니 #{count} 결제 완료!',
    'toast.fitnessTitle': 'Plaza Fit · {count}회 완료!',
    'toast.fitnessMilestone': '대단해요! 밤하늘에 축하 불꽃놀이가 터집니다!',
    'toast.fitnessRegular': '활력 충전 중 — 3회마다 축하 불꽃놀이!',
    'toast.concertDetail': '화려한 마리아치 기타 선율과 함께 밤하늘에 불꽃이 피어납니다!',
    'toast.shrineDetail': '추억의 촛불 #{count}을 밝혔습니다. 황금 풍등이 밤하늘로 떠오릅니다.',
    'toast.caveDetail': '발광 수정들이 청록빛과 보랏빛으로 신비롭게 공명합니다!',
    'toast.stationDetail': '출발 종소리! 플랫폼 가까이 다가가 E 키로 트램에 탑승해 보세요.',
    'toast.stationArrivalTitle': '{station} 도착!',
    'toast.stationArrivalDetail': '내리시려면 E 키를 누르세요 (6초 후 출발합니다).',

    'slides.counter': '슬라이드 {current} / {total}',
  },
};

export const REGION_CAPTIONS = {
  en: {
    'Marigold Bridge': 'Puente de Flores · Marigold Bridge',
    'Arrival Gate': 'Puerta de Llegada · Arrival Gate',
    'Arrival Checkpoint': 'Aduana · Arrival Checkpoint (Interior)',
    'Lantern Street': 'Calle de las Luces · Lantern Street',
    'Plaza of Memories': 'Plaza de los Recuerdos · Plaza of Memories',
    'Palacio de los Recuerdos': 'Palacio · Palace of Memories (Interior)',
    'Belfry Walk': 'Paseo del Campanario · Belfry Walk',
    'Belfry Court': 'Patio del Campanario · Belfry Court',
    'Terrace Stair': 'Escalinata · Terrace Stair',
    'Lantern Quarter': 'Barrio de las Luces · Lantern Quarter',
    'West Gallery': 'Galería Poniente · West Gallery',
    'East Gallery': 'Galería Oriente · East Gallery',
    'Sky Stair': 'Escalera del Cielo · Sky Stair',
    'Crown Overlook': 'Mirador de la Corona · Crown Overlook',
    'Lower City': 'Ciudad Baja · Lower City',
    'Hillside Stair': 'Escalinata de la Ladera · Hillside Stair',
    'Lantern Balcony': 'Balcón de las Luces · Lantern Balcony',
    'Crown Stair': 'Escalinata de la Corona · Crown Stair',
    'Estación Central': 'Estación Central · Central Train Station',
    'Estación Mercado Oeste': 'Estación Oeste · West Tram Station',
    'Estación Panteón Norte': 'Estación Norte · North Shrine Station',
    'Teleférico Corona': 'Teleférico · Sky Cable Car Terminal',
    'Supermercado Cempasúchil · 코코 슈퍼마켓': 'Supermercado · Coco Supermarket (Interior)',
    'Mercado Express · 서쪽 슈퍼마켓': 'Mercado Express · West Market (Interior)',
    'Casa del Consejo · 대회의실 센터': 'Casa del Consejo · Grand Meeting Hall (Interior)',
    'Sala Mirador · 스카이 전망 회의실': 'Sala Mirador · Sky Overlook Meeting Room (Interior)',
    'Café Marigold': 'Café Marigold · Marigold Café',
    'Café de la Estación · 중앙역 카페': 'Café Estación · Central Station Café',
    'Panadería & Café Abuelita': 'Panadería Abuelita · Abuelita Bakery & Café',
    'Café del Mirador · 서쪽 전망 카페': 'Café del Mirador · Cliff Overlook Café',
    'Café Estrella Norte · 별빛 카페': 'Café Estrella · Starlight Café',
    'Café de las Velas · 촛불 성소 카페': 'Café de las Velas · Candle Shrine Café',
    'Chocolatería del Acantilado': 'Chocolatería · Cliffside Chocolate Café',
    'Chocolatería del Acantilado · 절벽 초콜릿 카페': 'Chocolatería · Cliffside Chocolate Café (Interior)',
    'Café Mirador de las Estrellas · 별빛 정상 카페': 'Café Estrellas · Starlight Summit Café',
    'Gran Panteón de las Velas': 'Gran Panteón · Grand Candle Sanctuary',
    'Mausoleo de las Velas': 'Mausoleo · Candle Mausoleum (Interior)',
    'Plaza de la Música': 'Plaza de la Música · Fiesta Music Pavilion',
    'Mirador de las Estrellas': 'Mirador Estrellas · Starlight Summit',
    'Cenote Crystal Cave': 'Gruta del Cenote · Luminous Crystal Cave',
    'Marigold Vault Tunnel': 'Túnel de Cempasúchil · Marigold Vault Tunnel',
    'Plaza Fit Gym': 'Plaza Fit · Outdoor Fitness Park',
  },
  ko: {
    'Marigold Bridge': 'Puente de Flores · 마리골드 다리',
    'Arrival Gate': 'Puerta de Llegada · 입국 관문',
    'Arrival Checkpoint': 'Aduana · 입국 검문소 (실내)',
    'Lantern Street': 'Calle de las Luces · 등불 거리',
    'Plaza of Memories': 'Plaza de los Recuerdos · 추억 광장',
    'Palacio de los Recuerdos': 'Palacio · 추억의 궁전 (실내)',
    'Belfry Walk': 'Paseo del Campanario · 종탑 길',
    'Belfry Court': 'Patio del Campanario · 종탑 안뜰',
    'Terrace Stair': 'Escalinata · 테라스 계단',
    'Lantern Quarter': 'Barrio de las Luces · 랜턴 지구',
    'West Gallery': 'Galería Poniente · 서쪽 회랑',
    'East Gallery': 'Galería Oriente · 동쪽 회랑',
    'Sky Stair': 'Escalera del Cielo · 하늘 계단',
    'Crown Overlook': 'Mirador de la Corona · 왕관 전망대',
    'Lower City': 'Ciudad Baja · 아래 도시',
    'Hillside Stair': 'Escalinata de la Ladera · 언덕 계단',
    'Lantern Balcony': 'Balcón de las Luces · 발코니',
    'Crown Stair': 'Escalinata de la Corona · 왕관 계단',
    'Estación Central': 'Estación Central · 중앙 기차역',
    'Estación Mercado Oeste': 'Estación Oeste · 서쪽 트램역',
    'Estación Panteón Norte': 'Estación Norte · 북쪽 성소역',
    'Teleférico Corona': 'Teleférico · 스카이 케이블카 승강장',
    'Supermercado Cempasúchil · 코코 슈퍼마켓': 'Supermercado · 코코 슈퍼마켓 (실내)',
    'Mercado Express · 서쪽 슈퍼마켓': 'Mercado Express · 서쪽 마트 (실내)',
    'Casa del Consejo · 대회의실 센터': 'Casa del Consejo · 대회의실 (실내)',
    'Sala Mirador · 스카이 전망 회의실': 'Sala Mirador · 전망 회의실 (실내)',
    'Café Marigold': 'Café Marigold · 카페 마리골드',
    'Café de la Estación · 중앙역 카페': 'Café Estación · 중앙역 카페',
    'Panadería & Café Abuelita': 'Panadería Abuelita · 할머니 빵집 카페',
    'Café del Mirador · 서쪽 전망 카페': 'Café del Mirador · 절벽 전망 카페',
    'Café Estrella Norte · 별빛 카페': 'Café Estrella · 별빛 카페',
    'Café de las Velas · 촛불 성소 카페': 'Café de las Velas · 촛불 성소 카페',
    'Chocolatería del Acantilado': 'Chocolatería · 절벽 초콜릿 카페',
    'Chocolatería del Acantilado · 절벽 초콜릿 카페': 'Chocolatería · 절벽 초콜릿 카페 (실내)',
    'Café Mirador de las Estrellas · 별빛 정상 카페': 'Café Estrellas · 별빛 정상 카페',
    'Gran Panteón de las Velas': 'Gran Panteón · 촛불 묘지 성소',
    'Mausoleo de las Velas': 'Mausoleo · 촛불 마우솔레움 (실내)',
    'Plaza de la Música': 'Plaza de la Música · 피에스타 음악당',
    'Mirador de las Estrellas': 'Mirador Estrellas · 별빛 정상',
    'Cenote Crystal Cave': 'Gruta del Cenote · 발광 수정 동굴',
    'Marigold Vault Tunnel': 'Túnel de Cempasúchil · 메리골드 터널',
    'Plaza Fit Gym': 'Plaza Fit · 야외 피트니스 파크',
  },
};

export const MEETING_SLIDES = {
  en: [
    {
      title: 'CIUDAD DE LOS MUERTOS · 4x EXPANSION',
      subtitle: 'Casa del Consejo · City Expansion Masterplan',
      bullets: [
        '• 4x city scale (500m × 500m · 519+ enterable buildings)',
        '• Winding cobblestone alleys, 108 benches & 5 themed cafés',
        '• Central Station · 3 circulating trolleys · 2 cable car lines',
        '• 2 supermarkets · 2 meeting rooms · candle shrine · crystal cave',
      ],
      accent: '#ff66d9',
    },
    {
      title: 'TRANVÍA & TELEFÉRICO OPERATIONS',
      subtitle: 'Live Circular Trolley & Sky Cable Car Routes',
      bullets: [
        '• Trolley loop: Central → East Overlook → North Shrine → West Market',
        '• Panoramic dual-arch iron viaduct crossing above Marigold Bridge',
        '• Cable Car Line 1: Crown Overlook ↔ Starlight Summit (Mirador)',
        '• Cable Car Line 2: Crown Overlook ↔ Sky Meeting Room (Sala Mirador)',
      ],
      accent: '#45fff4',
    },
    {
      title: 'DÍA DE MUERTOS FESTIVAL EVENTS',
      subtitle: 'Interactive Street Events & Skeleton NPCs',
      bullets: [
        '• 43 lively skeleton NPCs (mariachis, baristas, conductors, clerks)',
        '• 30 alley events: petal whirls, sky lanterns, fireworks & serenades',
        '• Supermarket pan de muerto sampling & Café de Olla rest mode',
        '• Sit around the conference table for live proximity voice meetings!',
      ],
      accent: '#ffc845',
    },
    {
      title: 'TEAM BRAINSTORMING · MEETING BOARD',
      subtitle: 'Turn on Mic On to talk with teammates nearby',
      bullets: [
        '• Agenda 1: Plan today’s city exploration route (trolley tour!)',
        '• Agenda 2: Vote on the best night-view café & bench spot',
        '• Agenda 3: Watch group fireworks at Starlight Summit (Mirador)',
        '• Press E again to advance to the next slide ✦',
      ],
      accent: '#a682ff',
    },
  ],
  ko: [
    {
      title: 'CIUDAD DE LOS MUERTOS · 4배 도시 확장',
      subtitle: 'Casa del Consejo · 도시 확장 마스터플랜',
      bullets: [
        '• 4배 규모 도시 확장 (500m × 500m · 519+ 모든 건물 입장 가능)',
        '• 울퉁불퉁 불규칙 골목길 & 108개 휴식 벤치 · 5개 테마 카페',
        '• 중앙 기차역(Estación Central) · 탑승 트램 3대 · 케이블카 2노선',
        '• 슈퍼마켓 2곳 · 컨퍼런스 회의실 2곳 · 촛불 성소 · 수정 동굴',
      ],
      accent: '#ff66d9',
    },
    {
      title: 'TRANVÍA & TELEFÉRICO 운행 안내',
      subtitle: '실시간 순환 트램 & 스카이 케이블카 노선도',
      bullets: [
        '• 트램 순환: 중앙역 → 동쪽 전망역 → 북쪽 성소역 → 서쪽 시장역',
        '• 마리골드 다리 위 거대한 이중 철교 횡단 파노라마 뷰',
        '• 케이블카 1호선: 크라운 전망대 ↔ 별빛 정상 (Mirador Estrellas)',
        '• 케이블카 2호선: 크라운 전망대 ↔ 스카이 회의실 (Sala Mirador)',
      ],
      accent: '#45fff4',
    },
    {
      title: 'DÍA DE MUERTOS 축제 이벤트',
      subtitle: '모든 길 위의 인터랙티브 이벤트 & NPC',
      bullets: [
        '• 43명의 개성 넘치는 해골 NPC (마리아치·바리스타·기관사·점장)',
        '• 30개 골목 이벤트: 꽃잎 회오리·풍등·불꽃놀이·기타 세레나데',
        '• 슈퍼마켓 판 데 무에르토 시식 & 카페 드 오야 휴식 모드',
        '• 회의실 테이블에 둘러앉아 근접 음성 채팅으로 실시간 회의!',
      ],
      accent: '#ffc845',
    },
    {
      title: '팀 브레인스토밍 · 회의 보드',
      subtitle: '마이크 켜기 버튼으로 동료들과 함께 대화해 보세요',
      bullets: [
        '• Agenda 1: 오늘의 도시 탐험 코스 정하기 (트램 투어 추천!)',
        '• Agenda 2: 최고의 야경 카페 & 벤치 스팟 투표하기',
        '• Agenda 3: 별빛 정상(Mirador)에서 단체 불꽃놀이 보기',
        '• E 키를 다시 누르면 다음 슬라이드로 전환됩니다 ✦',
      ],
      accent: '#a682ff',
    },
  ],
};

function normalizeLocale(value) {
  if (typeof value !== 'string') return null;
  const tag = value.trim().toLowerCase();
  if (!tag) return null;
  if (tag === 'ko' || tag.startsWith('ko-')) return 'ko';
  if (tag === 'en' || tag.startsWith('en-')) return 'en';
  return null;
}

function readStoredLocale(storage) {
  if (!storage) return null;
  try {
    const raw = storage.getItem(STORAGE_KEY);
    return SUPPORTED_LOCALES.has(raw) ? raw : null;
  } catch {
    return null;
  }
}

export function detectLocale({ storage, navigator: nav } = {}) {
  const stored = readStoredLocale(storage);
  if (stored) return stored;
  const browserLang = nav?.language ?? nav?.languages?.[0];
  return normalizeLocale(browserLang) === 'ko' ? 'ko' : 'en';
}

function interpolate(template, params) {
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (match, name) => (
    Object.prototype.hasOwnProperty.call(params, name) && params[name] !== undefined
      ? String(params[name])
      : match
  ));
}

export function createI18n({
  storage = typeof globalThis.localStorage !== 'undefined' ? globalThis.localStorage : null,
  navigator: nav = typeof globalThis.navigator !== 'undefined' ? globalThis.navigator : null,
  document: doc = typeof globalThis.document !== 'undefined' ? globalThis.document : null,
  dictionaries = DICTIONARIES,
  regionCaptions = REGION_CAPTIONS,
  meetingSlides = MEETING_SLIDES,
} = {}) {
  let memoryLocale = null;
  let activeLocale = detectLocale({ storage, navigator: nav });
  const listeners = new Set();

  function syncDocumentLang() {
    if (doc?.documentElement) {
      doc.documentElement.lang = activeLocale;
    }
  }
  syncDocumentLang();

  function getLocale() {
    return activeLocale;
  }

  function setLocale(next) {
    const normalized = SUPPORTED_LOCALES.has(next) ? next : normalizeLocale(next);
    if (!normalized) return activeLocale;
    memoryLocale = normalized;
    if (storage) {
      try {
        storage.setItem(STORAGE_KEY, normalized);
      } catch {
        // Fallback to in-memory locale when browser storage is blocked.
      }
    }
    const changed = activeLocale !== normalized;
    activeLocale = normalized;
    syncDocumentLang();
    if (changed) {
      for (const listener of listeners) {
        listener(activeLocale);
      }
    }
    return activeLocale;
  }

  function t(key, params) {
    const table = dictionaries[activeLocale] ?? dictionaries.en;
    const template = table?.[key] ?? dictionaries.en?.[key] ?? key;
    return interpolate(template, params);
  }

  function onLocaleChange(listener) {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }

  function getRegionCaption(area) {
    const table = regionCaptions[activeLocale] ?? regionCaptions.en;
    return table?.[area] ?? regionCaptions.en?.[area] ?? area;
  }

  function getMeetingSlides() {
    return meetingSlides[activeLocale] ?? meetingSlides.en;
  }

  return {
    getLocale,
    setLocale,
    t,
    onLocaleChange,
    getRegionCaption,
    getMeetingSlides,
    get memoryLocale() { return memoryLocale; },
  };
}

const defaultI18n = createI18n();

export const getLocale = defaultI18n.getLocale;
export const setLocale = defaultI18n.setLocale;
export const t = defaultI18n.t;
export const onLocaleChange = defaultI18n.onLocaleChange;
export const getRegionCaption = defaultI18n.getRegionCaption;
export const getMeetingSlides = defaultI18n.getMeetingSlides;
