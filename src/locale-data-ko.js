// Keyed-by-id locale overlays for entities in shared/district.json so Blender
// exports never erase translated copy. Intentional Spanish proper nouns and
// cultural terms (Puente de Flores, Plaza de los Recuerdos, Café de Olla,
// Pan de Muerto, Alebrije, Papel Picado, etc.) are preserved in both locales.

export const NPC_KO = {
  'npc-hector': {
    role: '길잡이 기타리스트',
    lines: [
      '¡Hola amigo! 마리골드 다리를 건너 환상의 도시에 온 걸 환영해!',
      '가까이 오면 내 기타 소리가 들리지? 저 위 빨간 트램도 중앙역에서 탈 수 있어!',
      '황금빛 마리골드 꽃잎을 따라 북쪽으로 올라가면 광장마다 음악이 펼쳐질 거야.',
    ],
    context: {
      repeat: '한 곡 더 들으러 돌아왔구나, 아미고! 계속 걸어봐—계단마다 새로운 선율이 숨어 있어!',
      district: 'Puente de Flores는 여행객이 첫 기타 소리에 발걸음을 멈출 때 가장 환하게 빛나지.',
      discovered: '벌써 여러 명소를 발견했네! 피에스타 광장의 마리아치 공연도 꼭 들어봐.',
      alebrije: '고개를 들어봐! Alebrije가 Puente de Flores 위를 날며 네온 날개를 반짝이고 있어!',
    },
  },
  'npc-customs': {
    role: '입국 안내원',
    lines: [
      '어서 오세요! 양쪽 입국 검문소 건물 안에도 자유롭게 들어가실 수 있습니다.',
      '도시 곳곳의 카페와 벤치에서 쉬어가며 환상의 음악을 들어보세요!',
      '입국 도장은 기한이 없으니 모든 테라스를 여유롭게 둘러보셔도 됩니다.',
    ],
    context: {
      repeat: '입국 검문소에 다시 들르셨군요! 이미 통과되셨으니 마음껏 산책하세요!',
      district: 'Puente de Flores 너머 이 관문에서 모든 다리와 발코니가 도시 안쪽으로 이어집니다.',
      discovered: '벌써 훌륭한 탐험가가 되셨네요! 여행 기록에 멋진 명소들이 채워지고 있어요.',
      alebrije: '하늘 위를 나는 Alebrije도 오늘 밤 우리 등불 아치 위를 유유히 통과하네요!',
    },
  },
  'npc-bridge-dancer': {
    role: '마라카스 꽃잎 무용수',
    lines: [
      '마리골드 꽃잎이 리듬에 맞춰 춤추고 있어요!',
      '마라카스 박자에 맞춰 걸어보세요—다리 위 모든 발걸음이 흥겨운 리듬이 됩니다.',
      '밤바람이 불어오면 황금빛 꽃잎들이 광장까지 소용돌이치며 날아가요.',
    ],
    context: {
      repeat: '앙코르 무대를 보러 돌아오셨군요! 저와 함께 마라카스 리듬에 발을 맞춰보세요!',
      district: 'Puente de Flores 끝자락에서는 등불 빛 덕분에 꽃잎 하나하나가 반짝여요.',
      discovered: '도시 곳곳을 춤추듯 누비셨군요! 방문하는 명소마다 축제가 더 신나집니다.',
      alebrije: '머리 위를 보세요—Alebrije가 제 마라카스 박자에 맞춰 선회하고 있어요!',
    },
  },
  'npc-mariachi-1': {
    role: '마리아치 기타리스트',
    lines: [
      '♪ Remember Me~ 광장에서 울려 퍼지는 기타 선율을 들어보세요!',
      '옆에 있는 마리아치 트럼펫 연주자와 가수와 함께 합주 중이랍니다!',
      '중앙 오프렌다 근처에 서면 세 파트가 하나의 따뜻한 화음으로 어우러져 들려요.',
    ],
    context: {
      repeat: '한 절 더 들으러 오셨군요! 이런 밤에는 제 기타 줄도 지칠 줄 모른답니다!',
      district: 'Plaza de los Recuerdos는 음향이 훌륭해서 아치마다 기타 선율이 울려 퍼져요.',
      discovered:
        '꽤 멀리까지 여행하셨네요! 피에스타 음악당 무대와 우리 광장 합주를 비교해 보셨나요?',
      alebrije: '우리 마리아치 트리오가 후렴을 연주할 때마다 Alebrije도 낮게 날아 내려온답니다!',
    },
  },
  'npc-mariachi-2': {
    role: '마리아치 가수',
    lines: [
      '♪ 라라라~ 추억 광장의 아름다운 밤을 노래하고 있어요!',
      '방문객들이 함께 흥얼거리면 광장 주변 등불들이 한층 더 환하게 빛난답니다.',
      '트럼펫 신호를 기다려 보세요—우리 화음이 궁전 발코니까지 뻗어 올라가요!',
    ],
    context: {
      repeat: '맨 앞자리에 다시 오신 걸 환영해요! 함께 세레나데 한 곡 더 부를까요?',
      district:
        '도시 한가운데 자리한 Plaza de los Recuerdos의 황금빛 온기는 어디에도 비할 데 없어요.',
      discovered: '도시 구석구석을 많이 둘러보셨네요—어디를 가든 우리 광장의 노래를 간직해 주세요!',
      alebrije: '방금 스쳐 간 Alebrije 보셨나요? 높은 음을 부를 때마다 날개가 반짝이곤 해요!',
    },
  },
  'npc-mariachi-trumpet': {
    role: '마리아치 트럼펫 연주자',
    lines: [
      '♪ 빠빠빠밤! 코코 축제의 신나는 트럼펫 팡파르를 들어보세요!',
      '밤공기가 맑을 때는 금관 소리가 저 위 종탑 산책로까지 선명하게 울려 퍼집니다.',
      '다음 후렴까지 꼭 기다려 주세요—가장 화려한 팡파르를 아껴 두었거든요!',
    ],
    context: {
      repeat: '아직도 금관 소리가 그리우신가요? 당신만을 위한 힘찬 팡파르를 다시 불어드릴게요!',
      district: 'Plaza de los Recuerdos는 트럼펫을 들 때마다 거대한 원형 극장처럼 울려요.',
      discovered: '온 도시를 누비고 계시네요! 멋진 탐험을 축하하는 트럼펫 축포를 받으세요!',
      alebrije: '우와—머리 위로 Alebrije가 선회했어요! 저 비행에 맞춰 팡파르를 불어볼게요!',
    },
  },
  'npc-plaza-cafe-barista': {
    role: '광장 노천 카페 바리스타',
    lines: [
      '추억 광장 노천 카페에 오신 걸 환영해요! 따뜻한 Café de Olla 한 잔 드시고 벤치에서 쉬세요.',
      '시나몬과 흑설탕을 은근하게 우려내서 광장 너머까지 달콤한 향기가 퍼진답니다.',
      '가까이서 마리아치 연주를 들으며 갓 튀긴 츄러스와 함께 즐겨보세요.',
    ],
    context: {
      repeat: 'Café de Olla 한 잔 더 드실래요? 늘 따뜻한 토기 주전자에 새로 우려 두고 있어요!',
      district:
        'Plaza de los Recuerdos 테라스에 앉으면 음악과 등불을 맨 앞줄에서 감상할 수 있어요.',
      discovered: '명소를 그렇게 많이 둘러보셨으니 출출하실 거예요—여기서 잠시 발을 쉬어가세요!',
      alebrije: '머리 위로 나는 Alebrije를 구경하다 커피 쏟지 않도록 조심하세요!',
    },
  },
  'npc-plaza-walker-1': {
    role: '광장 산책객',
    lines: [
      '광장 벤치와 카페 테이블에 앉아 알레브리헤와 밤하늘을 바라보면 정말 환상의 나라 같아요.',
      '마리아치 연주 사이사이에 들리는 분수 물소리도 참 좋아요.',
      '광장을 한 바퀴 돌 때마다 머리 위 Papel Picado 장식이 새롭게 보이곤 해요.',
    ],
    context: {
      repeat: '광장을 산책하다 또 마주쳤네요! 여기 밤공기는 몇 번을 걸어도 질리지 않아요.',
      district:
        'Plaza de los Recuerdos는 제가 가장 좋아하는 교차로예요—어느 계단으로 가도 활기가 넘치죠.',
      discovered:
        '제 산책 코스보다 훨씬 멀리까지 탐험하셨네요! 어느 명소가 가장 기억에 남으셨나요?',
      alebrije: '바로 우리 위를 Alebrije가 지나가고 있어요—별빛 가루 꼬리가 보이시나요?',
    },
  },
  'npc-plaza-walker-2': {
    role: '등불 거리 꽃장수',
    lines: [
      '갓 꺾은 메리골드 꽃다발이에요! 이 거리의 상점들도 다 들어가 보실 수 있어요.',
      '마리골드 꽃잎은 다리에서 위쪽 테라스까지 모든 여행객의 길을 환하게 비춰 줍니다.',
      '매달린 등불 아래를 걸으며 꽃향기와 시나몬 향기를 천천히 느껴보세요.',
    ],
    context: {
      repeat: '마리골드 한 송이 더 챙기러 오셨나요? 오늘 밤 행운을 빌며 옷깃에 꽂아보세요!',
      district: '등불 거리는 상점 불빛과 꽃가게 덕분에 밤새도록 황금빛으로 물들어 있어요.',
      discovered: '도시의 숨은 명소들을 벌써 찾으셨군요—제 꽃잎들이 길을 잘 안내해 준 모양이에요!',
      alebrije: '등불 지붕 위로 Alebrije가 날아가네요—제 가장 화사한 꽃다발보다도 선명한 색이에요!',
    },
  },
  'npc-alebrije-guide': {
    role: '알레브리헤 연구가',
    lines: [
      '하늘 위를 나는 네온 알레브리헤들을 보셨나요? 수정 동굴(Cenote)에도 꼭 가보세요!',
      'Alebrije들은 저마다 광장과 절벽 전망대를 잇는 고유한 고도 경로를 따라 비행한답니다.',
      '매일 밤 날개 무늬를 스케치하는데, 똑같은 빛을 내는 정령은 단 하나도 없어요.',
    ],
    context: {
      repeat: '관찰 기록을 비교하러 돌아오셨나요? 지붕 위를 유심히 보면 갑자기 급강하하기도 해요!',
      district:
        'Plaza de los Recuerdos는 Alebrije의 비행 경로를 관측하기 가장 좋은 명당 중 하나예요.',
      discovered:
        '발견하신 명소들이 제 조사 지도와 딱 맞네요! 빛나는 장소마다 정령들이 모여드나 봐요.',
      alebrije:
        '지금 위를 보세요—Alebrije가 가까이 지나가고 있어요! 날갯짓마다 별빛 가루가 흩날려요!',
    },
  },
  'npc-palacio-host': {
    role: '궁전 아코디언 악사',
    lines: [
      'Palacio de los Recuerdos 내부에 오신 것을 환영합니다! 아코디언 왈츠를 들으며 쉬어가세요.',
      '초상화 갤러리와 대제단 홀 곳곳에서 촛불이 부드럽게 일렁이고 있답니다.',
      '양옆 계단을 올라가면 광장이 한눈에 내려다보이는 멋진 발코니가 나와요.',
    ],
    context: {
      repeat: '다시 궁전 홀을 찾아주셨군요? 숨을 고르시는 동안 잔잔한 왈츠를 들려드릴게요.',
      district:
        'Palacio de los Recuerdos 안에서는 모든 초상화가 음악과 함께 기억의 이야기를 들려줍니다.',
      discovered:
        '도시 곳곳의 명소를 다녀오셨군요—이 궁전은 당신이 모은 모든 추억을 기리는 곳이에요.',
      alebrije: '궁전 아치 너머 밤하늘에서도 Alebrije가 유유히 선회하는 모습이 보이네요!',
    },
  },
  'npc-belfry-stroll': {
    role: '종탑 바이올리니스트',
    lines: [
      '종탑 산책로에서 바이올린을 켜며 보는 코코 야경이 최고예요!',
      '이 높이에서는 밤바람을 타고 종소리와 먼 마리아치 선율이 함께 들려옵니다.',
      '돌 난간에 잠시 멈춰 서면 마리골드 다리까지 이어진 황금빛 길이 한눈에 들어와요.',
    ],
    context: {
      repeat: '종탑 산책로에 다시 오셨군요? 제 활에는 아직 달빛 선율이 가득 남아 있답니다!',
      district: '종탑 산책로는 궁전 상층 테라스와 탁 트인 등불 야경을 이어 주는 길이에요.',
      discovered:
        '여기서 내려다보면 방금 발견하신 명소들이 어디쯤인지 단번에 찾으실 수 있을 거예요!',
      alebrije:
        '종탑 옆 눈높이로 Alebrije가 스쳐 지나가고 있어요—바이올리니스트에게 최고의 풍경이죠!',
    },
  },
  'npc-lq-merchant': {
    role: '랜턴 장인',
    lines: [
      '지붕마다 반짝이는 요정 불빛과 양쪽 회랑 분수 카페가 정말 환상적이죠!',
      '이 구역의 Papel Picado와 종이 등불은 따뜻한 마리골드 빛에 맞춰 제가 직접 접었답니다.',
      '서쪽과 동쪽 회랑을 모두 둘러보세요—분수마다 아늑한 카페 코너가 기다리고 있어요.',
    ],
    context: {
      repeat: '랜턴 공방에 또 들르셨군요! 어느 지붕 불빛이 가장 마음에 드셨는지 알려주세요!',
      district: '랜턴 지구는 추억의 궁전과 왕관 전망대 사이를 밝히는 빛의 심장부예요.',
      discovered: '벌써 많은 명소를 둘러보셨네요! 도시 곳곳에 걸린 제 등불들도 보셨을 거예요.',
      alebrije: '랜턴 지구 위로 Alebrije가 날아오르면 제 최고의 등불보다도 눈부시게 빛난답니다!',
    },
  },
  'npc-gallery-cafe-w': {
    role: '서쪽 회랑 초콜릿 카페지기',
    lines: [
      '갓 튀긴 츄러스와 진한 멕시칸 핫초코 준비됐어요! 분수 옆 테이블에 앉아 보세요.',
      '솥에서 건지자마자 시나몬 설탕을 듬뿍 묻혀 드린답니다.',
      '서쪽 분수의 잔잔한 물소리는 김이 모락모락 나는 핫초코와 찰떡궁합이에요.',
    ],
    context: {
      repeat: '핫초코와 츄러스가 또 생각나셨나요? 분수 옆 자리는 언제든 비워 두었어요!',
      district: '서쪽 회랑은 밤새 포근하고 달콤해요—시나몬 향기만 따라오시면 된답니다.',
      discovered: '도시 명소를 그렇게 많이 발견하셨으니 달콤한 간식으로 보상받으셔야죠!',
      alebrije: '서쪽 아치 너머를 보세요—Alebrije가 우리 분수 안뜰 바로 위를 날고 있어요!',
    },
  },
  'npc-gallery-cafe-e': {
    role: '동쪽 회랑 별빛 카페지기',
    lines: [
      '동쪽 회랑 카페 드 라스 루세스입니다! 분홍빛 분수를 보며 여유롭게 쉬어가세요.',
      '향긋한 시나몬 에스프레소 한 잔이면 왕관 전망대까지 올라갈 힘이 솟아날 거예요.',
      '줄전구 아래 앉아 물결에 비친 Papel Picado 불빛을 바라보는 것도 별미랍니다.',
    ],
    context: {
      repeat:
        'Café de las Luces에 다시 오셨군요! 분홍 분수 옆에서 시나몬 에스프레소 한 잔 더 드릴까요?',
      district:
        '동쪽 회랑은 Estación Central로 향하기 전 가장 차분하게 별빛을 즐길 수 있는 테라스예요.',
      discovered: '도시 지도를 꽤 넓히신 모양이네요—우리 테라스에서 잠시 숨을 돌리고 가세요!',
      alebrije: '분수 위 반짝이는 그림자 보이세요? Alebrije가 동쪽 회랑 위를 스쳐 지나가고 있어요!',
    },
  },
  'npc-crown-musician': {
    role: '왕관 전망대 기타리스트',
    lines: [
      '별빛과 등불이 어우러진 왕관 전망대에서 들려드리는 세레나데입니다!',
      '이 높은 테라스에서 튕기는 기타 하모닉스는 저 먼 절벽 너머까지 울려 퍼져요.',
      '난간에 기대어 반짝이는 탑 사이로 미끄러지는 케이블카를 감상해 보세요.',
    ],
    context: {
      repeat: '왕관 전망대에서 한 곡 더 들으러 오셨군요? 두 번째로 보는 야경이 더 근사하죠!',
      district: '왕관 전망대는 하늘다리와 케이블카, 상층 광장이 한데 모이는 전망의 중심지예요.',
      discovered:
        '도시 곳곳을 많이 둘러보셨네요—이제 왕관 전망대에서 스카이라인을 한눈에 담아보세요!',
      alebrije: '위를 보세요! Alebrije가 별빛 불꽃을 흩뿌리며 왕관 전망대 옆을 스쳐 날아가요!',
    },
  },
  'npc-crown-guide': {
    role: '케이블카 안내원',
    lines: [
      '바로 여기 서쪽 승강장에서 스카이 케이블카(Teleférico)를 탈 수 있어요!',
      '남쪽 하늘다리를 건너면 세노테 수정 동굴로 바로 갈 수 있답니다!',
      'Teleférico를 타면 도시에서 가장 높은 Mirador de las Estrellas까지 한 번에 올라가요.',
    ],
    context: {
      repeat: '하늘 여행을 한 번 더 즐기실 건가요? Teleférico는 일정한 간격으로 계속 순환해요!',
      district: '왕관 전망대는 하늘 교통의 중심지라서 주요 전망 명소들이 모두 이곳으로 이어집니다.',
      discovered:
        '멋진 탐험 기록이네요! 다음은 Teleférico를 타고 별빛 정상 명소까지 정복해 보세요.',
      alebrije: '승강장 바깥을 보세요—Alebrije가 Teleférico 케이블 옆을 나란히 날고 있어요!',
    },
  },
  'npc-conductor': {
    role: '중앙역 기관사',
    lines: [
      '¡Todos a bordo! 플랫폼에서 E 키를 누르면 빨간 코코 트램에 탑승할 수 있습니다!',
      '북쪽 구름다리로 올라가면 동쪽 전망 라운지로도 바로 연결됩니다!',
      '순환 노선이 Estación Central과 Estación Oeste, Estación Norte를 막힘없이 이어 줍니다.',
    ],
    context: {
      repeat: '다시 탑승하시는군요! 이제 빨간 트램 노선의 단골 손님이 되셨습니다.',
      district: 'Estación Central은 밤낮없이 활기가 넘쳐요—출발 전 황동 종소리에 귀 기울여 보세요!',
      discovered: '정말 부지런히 다니셨네요! 멀리 있는 역까지는 트램을 타고 편하게 이동해 보세요.',
      alebrije: 'Estación Central 시계탑 위로 Alebrije까지 날아와 열차를 반겨 주네요!',
    },
  },
  'npc-station-commuter-1': {
    role: '중앙역 승객',
    lines: [
      '체크무늬 대리석 로비와 보랏빛 유리 돔 천장이 정말 영화 속 같아요!',
      '저는 늘 몇 분 일찍 도착해서 시계 아래 역전 악사들의 연주를 감상한답니다.',
      '트램을 한 대 놓쳐도 금방 다음 열차가 커브를 돌아 들어오니 서두를 필요 없어요.',
    ],
    context: {
      repeat: '다음 트램을 기다리시는군요? 이 대합실은 그냥 스쳐 지나가기엔 너무 아깝죠.',
      district: 'Estación Central은 동쪽 지구에서 가장 웅장한 만남의 광장이에요.',
      discovered: '저보다 훨씬 많은 정거장을 둘러보셨네요! 다음에 가볼 만한 숨은 카페가 있나요?',
      alebrije: '보랏빛 유리 돔 너머를 보세요—Alebrije가 중앙역 위를 빙글빙글 돌고 있어요!',
    },
  },
  'npc-station-commuter-2': {
    role: '트램 여행객',
    lines: [
      '동쪽 플랫폼 에스프레소 테이블에 앉아 트램이 들어오는 풍경을 구경하는 걸 좋아해요.',
      '순환선을 한 바퀴 쭉 돌아보면 모든 동네 지리가 머릿속에 쏙 들어온답니다.',
      '바퀴가 선로를 구르는 리듬도 이 도시 오케스트라의 또 다른 악기처럼 들려요.',
    ],
    context: {
      repeat: '플랫폼에 다시 오셨군요? 다음 빨간 트램 창가 자리 하나 맡아 둘게요!',
      district: 'Estación Central에서는 북쪽 성소나 서쪽 시장 어디로든 수월하게 이동할 수 있어요.',
      discovered: '정거장마다 명소를 하나씩 수집하고 계신가 봐요! 정말 멋진 여행이네요.',
      alebrije:
        '트램 선로 위로 Alebrije가 휙 지나갔어요—세상 어디에도 이런 출근길 풍경은 없을 거예요!',
    },
  },
  'npc-station-violinist': {
    role: '역전 바이올리니스트',
    lines: [
      '♪ 중앙역 시계다리 아래서 울리는 바이올린 선율은 언제 들어도 황홀해요!',
      '높은 유리 돔 천장이 긴 음표마다 콘서트홀처럼 따뜻한 울림을 더해 줍니다.',
      '제 활에 황금빛 가로등이 비칠 때면 지나가던 여행객들도 발걸음을 늦추곤 해요.',
    ],
    context: {
      repeat: '시계다리 아래 선율을 다시 들으러 오셨군요? 제가 가장 아끼는 야상곡을 켜 드릴게요.',
      district: 'Estación Central은 동쪽 지구 전체에서 가장 아름다운 자연 울림을 가진 공간이에요.',
      discovered: '진정한 방랑자가 돌아오셨네요! 다음 명소까지 이 선율이 함께하길 바랍니다.',
      alebrije: '유리 아치 위를 보세요—Alebrije가 제 비브라토 박자에 맞춰 미끄러지듯 날고 있어요!',
    },
  },
  'npc-station-accordion': {
    role: '대합실 아코디언 연주자',
    lines: [
      '♪ 놀이동산 기차역처럼 신나는 아코디언 행진곡을 연주하고 있어요!',
      '대리석 바닥을 울리는 경쾌한 폴카만큼 여행객의 기분을 띄워 주는 음악도 없죠.',
      '발걸음을 가볍게 떼어 보세요—트램 종소리 한 번이면 새로운 모험이 시작됩니다!',
    ],
    context: {
      repeat:
        '경쾌한 행진곡을 한 번 더 들으러 오셨군요? 아코디언 바람통이 이미 충분히 달아올랐어요!',
      district: '열차가 들어올 때마다 Estación Central은 거대한 축제장처럼 들썩인답니다.',
      discovered:
        '여기저기 참 많이도 탐험하셨네요—당신의 여정을 축하하는 행진곡을 연주해 드릴게요!',
      alebrije: '하하, 위를 보세요! Alebrije도 제 아코디언 박자에 맞춰 역 돔 위를 선회하네요!',
    },
  },
  'npc-super-cashier': {
    role: '슈퍼마켓 점장',
    lines: [
      'Supermercado Cempasúchil에 어서 오세요! 갓 구운 판 데 무에르토와 신선한 과일이 가득해요!',
      '통로마다 동네 화덕에서 막 구워 온 빵과 마리골드, 향초가 넉넉하게 채워져 있답니다.',
      '나가시기 전에 카운터에서 따뜻한 Pan de Muerto도 한 조각 맛보고 가세요!',
    ],
    context: {
      repeat: 'Supermercado Cempasúchil에 또 오셨군요! Pan de Muerto 한 바구니 더 챙겨 드릴까요?',
      district: '우리 중앙 마트는 하층 광장 곳곳에 촛불과 꽃, 갓 구운 빵을 공급하는 보물창고예요.',
      discovered: '온 도시를 구경하느라 에너지를 많이 쓰셨겠어요—달콤한 과일과 빵으로 충전하세요!',
      alebrije:
        '바깥 하늘에 날아가는 Alebrije 보셨나요? 정령들도 우리 빵 굽는 냄새를 좋아하나 봐요!',
    },
  },
  'npc-super-shopper-1': {
    role: '장보는 시민',
    lines: [
      '오프렌다에 올릴 마리골드 꽃과 촛불을 고르고 있어요! 통로가 넓어서 쇼핑하기 좋네요.',
      '여기 Pan de Muerto는 화덕에서 막 나온 향기가 나서 그냥 지나칠 수가 없어요.',
      '계산을 마치면 동쪽 통로를 따라 Estación Central 쪽으로 걸어갈 예정이에요.',
    ],
    context: {
      repeat: '마트 통로에서 또 마주쳤네요! 마리골드도 넉넉히 챙기는 걸 잊지 마세요.',
      district:
        'Supermercado Cempasúchil은 중앙 광장 바로 아래 활기찬 하층 중심가에 자리해 있어요.',
      discovered: '지도 곳곳을 누비셨네요! 혹시 예쁜 촛불 가게를 보셨다면 저한테도 알려주세요.',
      alebrije: '방금 마트 입구 바로 밖에서 Alebrije가 과일 상자 위로 낮게 지나갔어요!',
    },
  },
  'npc-west-super-clerk': {
    role: '서쪽 마트 점원',
    lines: [
      '서쪽 지구 Mercado Express입니다! 이제 동쪽 램프로 서쪽 트램역까지 바로 이어졌어요!',
      '절벽길을 오르는 여행객들을 위해 신선한 Pan de Muerto와 과일, 마리골드를 준비해 두었어요.',
      '따뜻한 코코아가 당기시면 바로 옆 Panadería Abuelita에도 꼭 들러 보세요!',
    ],
    context: {
      repeat: 'Mercado Express에 다시 오셨군요? 서쪽 지구에서 반가운 얼굴을 또 뵙네요!',
      district: '우리 서쪽 마트는 Panadería Abuelita와 Estación Oeste 램프 사이를 딱 잇고 있어요.',
      discovered: '벌써 여러 명소를 정복하셨군요—절벽길 오르기 전에 간단한 간식 챙겨 가세요!',
      alebrije: '차양 밖을 살짝 내다보세요—Alebrije가 서쪽 지구 지붕 위를 유유히 날고 있어요!',
    },
  },
  'npc-meeting-host': {
    role: '도시계획 회의 진행자',
    lines: [
      'Casa del Consejo 대회의실에 오신 걸 환영합니다! 회의 테이블 의자에 앉아 보세요.',
      'E 키로 대형 프레젠테이션 스크린 슬라이드를 넘기며 음성 채팅 회의도 가능해요!',
      '도시의 모든 다리와 램프, 하늘다리를 바로 이 슬라이드 위에서 함께 설계했답니다.',
    ],
    context: {
      repeat: 'Casa del Consejo에 다시 오셨군요? 자리에 앉아 다음 슬라이드도 넘겨 보세요!',
      district: 'Casa del Consejo는 중앙 마트 바로 옆 하층 동쪽 광장의 든든한 중심지예요.',
      discovered: '저희가 설계도에 그렸던 명소들을 직접 발로 확인하고 오셨군요!',
      alebrije: '회의 도중에도 가끔 Alebrije가 천창 너머로 날아가며 응원해 주곤 한답니다!',
    },
  },
  'npc-meeting-member': {
    role: '축제 총감독',
    lines: [
      '오늘 안건은 끊어져 있던 길들을 모두 잇고 도시 전역에 음악과 카페를 채우는 것이었답니다!',
      'Puente de Flores부터 Mirador de las Estrellas까지 막힘없이 이어지도록 공들였어요.',
      '불꽃놀이와 등불 아치, 마리아치 무대까지 모두 이 테이블에서 기획되었죠.',
    ],
    context: {
      repeat: '축제 준비 상황을 다시 보러 오셨군요? 오늘 밤 행사는 완벽하게 진행 중이에요!',
      district: '이곳 Casa del Consejo에서 도시 네 구역의 모든 거리 이벤트를 총괄하고 있답니다.',
      discovered:
        '저희가 마련한 명소들을 직접 발견해 주셨다니 축제 총감독으로서 최고의 칭찬이에요!',
      alebrije: 'Alebrije 비행은 일정표에 넣지도 않았는데 등불 길을 따라 알아서 날아와 주네요!',
    },
  },
  'npc-sky-meeting-host': {
    role: '스카이 회의실 호스트',
    lines: [
      '전망 좋은 Sala Mirador 스카이 회의실입니다! 바로 밖에서 케이블카도 탈 수 있어요.',
      '통유리 테라스 덕분에 슬라이드 발표를 하는 내내 밤하늘 파노라마가 펼쳐집니다.',
      '회의가 끝나면 동쪽 절벽 전망대로 나가 보세요—발아래 도시 전체가 보석처럼 반짝여요.',
    ],
    context: {
      repeat: 'Sala Mirador에 다시 오셨군요! 하늘 위 브리핑을 한 번 더 시작해 볼까요?',
      district: 'Sala Mirador는 동쪽 전망역 바로 옆 높은 절벽 위에 자리 잡고 있어요.',
      discovered: '이 높이에서는 그동안 발견하신 명소들이 거의 다 한눈에 들어올 거예요!',
      alebrije: '테라스 난간 너머를 보세요—Alebrije가 우리와 똑같은 높이로 날고 있어요!',
    },
  },
  'npc-cafe-marigold': {
    role: '카페 마리골드 바리스타',
    lines: [
      'Café Marigold에 오신 걸 환영해요! 시나몬 향 가득한 Café de Olla 한 잔 드실래요?',
      '매시간 갓 구운 Pan de Muerto를 내어 테라스에 축제 향기가 끊이지 않아요.',
      '야외 테이블에 앉아 감미로운 볼레로 기타 소리와 함께 쉬어가세요.',
    ],
    context: {
      repeat: 'Café Marigold에 금방 또 들르셨네요! 향긋한 Café de Olla 바로 내어드릴게요!',
      district: 'Café Marigold는 아래 거리가 내려다보이는 서쪽 산책로에서 가장 아늑한 쉼터예요.',
      discovered: '명소를 많이 둘러보셨으니 마리골드 테라스에서 따뜻한 커피로 잠시 쉬어가세요.',
      alebrije: '퍼걸러 위를 올려다보세요—Alebrije가 Café Marigold 지붕 위를 스쳐 지나가요!',
    },
  },
  'npc-cafe-marigold-gtr': {
    role: '카페 마리골드 기타리스트',
    lines: [
      '♪ 따뜻한 커피 한 잔과 함께 감미로운 볼레로 기타 선율을 즐겨보세요.',
      '도자기 잔 부딪히는 소리와 작은 촛불 옆에서는 부드러운 나일론 현 소리가 가장 잘 어울려요.',
      '테라스에 편히 앉으세요—노을빛 같은 잔잔한 코드 진행을 들려드릴게요.',
    ],
    context: {
      repeat: '볼레로 한 곡 더 들으러 오셨군요? 편히 기대어 밤의 선율에 몸을 맡겨 보세요.',
      district: 'Café Marigold 테라스의 등불 빛은 제가 튕기는 음표마다 온기를 더해 줍니다.',
      discovered: '오늘 밤 참 멀리까지 걸으셨네요—다음 발견을 위한 작은 쉼표가 되어 드릴게요.',
      alebrije: '방금 머리 위로 Alebrije가 지나갔어요—네온 날개가 제 볼레로 리듬과 딱 맞네요!',
    },
  },
  'npc-cafe-estacion': {
    role: '중앙역 카페 바리스타',
    lines: [
      '기차 타기 전에 따뜻한 에스프레소 한 잔 어떠세요? 테라스 퍼걸러 전망이 끝내줍니다!',
      '트램 종소리를 놓치지 않으시도록 Café de Olla와 에스프레소를 재빠르게 내려드려요.',
      '동쪽 스카이라인을 따라 굽이치는 빛나는 선로를 바라보며 한 모금 즐겨보세요.',
    ],
    context: {
      repeat: '탑승 전에 에스프레소 한 잔 더 하러 오셨나요? 주전자가 딱 알맞게 끓고 있어요!',
      district: '중앙역 카페 테라스에서는 가장 분주한 선로와 동쪽 야경이 한눈에 펼쳐집니다.',
      discovered: '바쁜 여행가시군요! 다음 명소로 떠나기 전에 따뜻한 커피로 충전하고 가세요.',
      alebrije: '퍼걸러 너머를 보세요—Alebrije가 스카이라인을 따라 트램과 경주를 벌이고 있어요!',
    },
  },
  'npc-cafe-abuelita': {
    role: '빵집 할머니',
    lines: [
      '손주야, 잘 왔구나! 따뜻한 판 데 무에르토와 코코아 먹고 꽃 정자 벤치에서 푹 쉬다 가렴.',
      'Panadería Abuelita에서 빈손으로 가는 법은 없단다—길 가며 먹을 달콤한 빵도 챙겨 가렴!',
      '창가에서 시나몬 빵이 식어 가는 동안 안뜰 분수 물소리를 들으며 쉬어 보렴.',
    ],
    context: {
      repeat: '벌써 할머니 보러 또 왔구나! 이리 앉으렴—가장 따뜻한 Pan de Muerto를 남겨 두었단다!',
      district: '할머니 광장은 화덕 냄새와 기타 소리, 정겨운 이웃이 가득한 서쪽 지구의 마음이란다.',
      discovered: '어머나, 그렇게 많은 명소를 찾았니! 그래도 언제든 따뜻한 코코아 마시러 돌아오렴.',
      alebrije: '얘야, 하늘을 보렴! 환한 Alebrije가 우리 꽃 정자 바로 위를 맴돌고 있구나!',
    },
  },
  'npc-cafe-mirador': {
    role: '절벽 전망 카페지기',
    lines: [
      '서쪽 절벽 끝 Café del Mirador입니다! 이제 북쪽 절벽길로 예술가 마을까지 이어졌어요!',
      '협곡 아래로 물결치는 등불 야경을 바라보며 따뜻한 Café de Olla를 즐겨보세요.',
      '서쪽 능선을 스치는 노을 바람에 저 멀리 광장의 음악 소리까지 실려 온답니다.',
    ],
    context: {
      repeat: '절벽 야경을 다시 보러 오셨군요? 서쪽 협곡의 밤하늘은 언제 봐도 감탄이 나오죠.',
      district: 'Café del Mirador는 서쪽 시장과 예술가 마을을 잇는 절벽길의 멋진 전망대예요.',
      discovered: '꽤 긴 여정을 걸어오셨네요—잠시 멈춰 서서 얼마나 높이 올라오셨는지 돌아보세요!',
      alebrije: '방금 Café del Mirador 아래 협곡에서 Alebrije가 힘차게 솟아올랐어요!',
    },
  },
  'npc-cafe-acantilado': {
    role: '절벽 초콜릿 카페지기',
    lines: [
      'Chocolatería del Acantilado에 오신 걸 환영해요! 진한 멕시칸 핫초코 드시고 가세요.',
      '다크 코코아에 시나몬과 살짝 매콤한 향신료를 더해 구름처럼 부드럽게 거품을 냈어요.',
      '머그잔을 들고 절벽 정자로 나가 보세요—별빛이 손에 닿을 듯 가깝게 느껴진답니다.',
    ],
    context: {
      repeat: '진한 핫초코 한 잔 더 생각나셨나요? 절벽 바람을 맞으면 도저히 참을 수 없죠!',
      district:
        'Chocolatería del Acantilado는 예술가 마을로 향하는 북서쪽 능선 위에 자리해 있어요.',
      discovered: '정말 많은 명소를 발견하셨군요—저희 가장 진한 코코아로 달콤하게 쉬어가세요!',
      alebrije: '절벽 끝 너머를 보세요—Alebrije가 협곡 바람을 타고 우아하게 미끄러지고 있어요!',
    },
  },
  'npc-cafe-estrella': {
    role: '별빛 카페 바리스타',
    lines: [
      '북쪽 예술가 마을의 Café Estrella예요! 분수 옆 정자에서 쉬었다 정상으로 올라가세요.',
      '화가와 바이올리니스트들이 매일 밤 향긋한 Café de Olla를 마시며 모여드는 곳이랍니다.',
      '준비되시면 북쪽 계단을 따라 Mirador de las Estrellas 정상으로 올라가 보세요.',
    ],
    context: {
      repeat: '별빛 아래 Café Estrella에 다시 오셨군요? 분수 옆 편한 자리에 앉으세요!',
      district: '북쪽 예술가 마을은 아틀리에 등불과 음악, 따뜻한 커피 향기로 가득해요.',
      discovered: '벌써 수많은 명소를 발견하셨네요—별빛 정상 전망대도 이제 코앞이에요!',
      alebrije: '분수 정자 위를 보세요—Alebrije가 밤하늘에 빛의 붓질을 남기며 날아가고 있어요!',
    },
  },
  'npc-cafe-velas': {
    role: '촛불 성소 카페지기',
    lines: [
      '수백 개의 촛불이 반짝이는 Café de las Velas입니다. 따뜻한 허브차로 마음을 녹이세요.',
      '우리 고요한 테라스에서는 Gran Panteón의 황금빛 촛불 풍경이 한눈에 들어와요.',
      '깊게 숨을 들이마셔 보세요—카모마일과 마리골드, 밀랍 향기가 마음을 차분하게 감싸 줍니다.',
    ],
    context: {
      repeat: '고요한 촛불 테라스에 다시 찾아오셨군요? 따뜻한 허브차를 새로 우려 드릴게요.',
      district: 'Café de las Velas는 빛나는 Gran Panteón 산책로 바로 곁에 평온히 자리해 있어요.',
      discovered: '활기찬 광장들을 둘러보신 뒤에는 이 성소 카페에서 잔잔히 여운을 느껴보세요.',
      alebrije: 'Alebrije조차 Café de las Velas의 촛불 위를 지날 때는 부드럽게 날갯짓을 하네요.',
    },
  },
  'npc-cafe-summit': {
    role: '별빛 정상 카페지기',
    lines: [
      '도시 가장 높은 곳, 별빛 정상 카페에 오르셨군요! 은하수를 보며 커피 한 잔 어떠세요?',
      '이 높이에서 내려다보면 아래 등불 거리들이 황금빛 강물처럼 반짝인답니다.',
      '정상 불꽃놀이를 터뜨리기 전에 따뜻한 Café de Olla로 손을 녹여 보세요!',
    ],
    context: {
      repeat: '도시 꼭대기에 다시 오르셨군요! 은하수 아래서 마시는 두 번째 잔은 더욱 특별하죠.',
      district: 'Mirador de las Estrellas는 모든 광장과 다리, 절벽 위에 우뚝 선 최고의 봉우리예요.',
      discovered:
        '정말 멋진 여정이었어요—다리에서 시작해 별빛 정상까지 수많은 명소를 발견하셨군요!',
      alebrije:
        '저 Alebrije가 얼마나 가까이 나는지 보세요—정상에서는 하늘을 함께 나누는 기분이에요!',
    },
  },
  'npc-panteon-keeper': {
    role: '촛불 성소 지킴이',
    lines: [
      '수백 개의 촛불이 밤을 밝히는 Gran Panteón입니다. 마우솔레움 안으로 들어가 촛불을 밝혀보세요.',
      '이곳의 불꽃 하나하나에는 세대를 넘어 사랑받는 이야기와 노래가 담겨 있답니다.',
      '정원 벤치를 따라 천천히 걸어보세요—황금빛 온기가 분주한 마음까지 다독여 줄 거예요.',
    ],
    context: {
      repeat: 'Gran Panteón에 다시 오셨군요. 언제든 쉬고 싶으실 때 촛불은 변함없이 타오릅니다.',
      district: 'Gran Panteón은 고요한 촛불과 다정한 바이올린 선율로 북쪽 언덕을 밝히는 성소예요.',
      discovered:
        '도시 곳곳을 멀리 걸어오셨군요—여기서 촛불을 밝히면 여정의 추억도 함께 빛날 거예요.',
      alebrije:
        '고개를 들어보세요—Alebrije가 Gran Panteón의 황금빛 돔 위를 조용히 지켜보고 있어요.',
    },
  },
  'npc-panteon-violin': {
    role: '성소 바이올리니스트',
    lines: [
      '♪ 사랑하는 이들을 기억하며 감미로운 바이올린 세레나데를 연주하고 있어요.',
      '촛불 사이로 흐르는 작은 바이올린 음표 하나도 성소 정원 끝까지 부드럽게 전해집니다.',
      '가까운 벤치에 잠시 앉아 촛불처럼 포근한 선율에 마음을 기대어 보세요.',
    ],
    context: {
      repeat: '다시 들으러 와 주셔서 고마워요. 당신을 위해 잔잔한 선율을 한 곡 더 켜 드릴게요.',
      district: '이곳 Gran Panteón에서는 음악도 별빛 아래 고요한 추모의 노래가 된답니다.',
      discovered: '즐거운 광장들을 많이 보고 오셨군요—이제 이 평온한 성소에서 잠시 쉬어가세요.',
      alebrije: '마우솔레움 위 빛나는 Alebrije가 보이시나요? 별빛 가루가 촛불 불티처럼 내려앉네요.',
    },
  },
  'npc-panteon-visitor': {
    role: '성소 참배객',
    lines: [
      '마우솔레움 안의 따뜻한 금빛 촛불을 보면 마음이 편안해져요.',
      '제단 곁에 올려두려고 갓 피어난 마리골드 꽃 한 송이를 가져왔답니다.',
      '촛불이 일렁이는 가운데 성소 바이올린 소리를 듣고 있으면 시간이 멈춘 것 같아요.',
    ],
    context: {
      repeat: '이 고요한 정원에서 또 뵙네요. 가까이서 보니 촛불 빛이 한결 더 따뜻하지 않나요?',
      district: 'Gran Panteón은 북적이는 광장에서 조금만 북쪽으로 걸으면 닿는 평화로운 공간이에요.',
      discovered: '도시 명소를 정말 많이 둘러보셨군요! 이 아늑한 성소까지 찾아오셔서 반가워요.',
      alebrije: '등불 사이로 하늘을 올려다보세요—Alebrije가 소리 없이 머리 위를 지나가고 있어요!',
    },
  },
  'npc-fiesta-star': {
    role: '피에스타 리드보컬 & 기타',
    lines: [
      '¡Viva la Música! 북동쪽 피에스타 광장의 라이브 마리아치 무대에 오신 걸 환영합니다!',
      '무대 조명으로 올라오시면 앙코르 연주와 함께 밤하늘에 화려한 불꽃놀이가 터집니다!',
      'Plaza de la Música 주변 모든 카페 테이블에서 춤출 수 있도록 온 밴드가 힘껏 연주해요!',
    ],
    context: {
      repeat:
        '앙코르를 외치러 돌아오셨나요?! 볼륨을 높이고 Plaza de la Música를 더 뜨겁게 달궈 봅시다!',
      district: 'Plaza de la Música는 북동쪽 지구에서 가장 신나고 눈부신 라이브 무대예요!',
      discovered:
        '진정한 VIP 여행객이시네요! 온 도시를 누빈 기념으로 우리 마리아치 피날레를 즐겨보세요!',
      alebrije:
        '무대 조명 위를 보세요—Alebrije가 우리 스포트라이트 속으로 멋지게 급강하하고 있어요!',
    },
  },
  'npc-fiesta-trumpet': {
    role: '피에스타 트럼펫 연주자',
    lines: [
      '♪ 화려한 마리아치 트럼펫 솔로! 무대 앞 칸티나 카페에서도 잘 들린답니다!',
      '불꽃놀이가 터질 때를 기다려 보세요—제 고음이 황금빛 불꽃과 하늘까지 경주하거든요!',
      '무대 앞 벤치에 앉아 금관 리듬에 맞춰 신나게 박수 쳐 주세요!',
    ],
    context: {
      repeat:
        '화끈한 솔로 한 번 더 들을 준비 되셨나요? 모자 꽉 잡으세요—이번엔 더 높게 올라갑니다!',
      district: 'Plaza de la Música의 트럼펫 팡파르는 저 멀리 Estación Norte까지 울려 퍼져요!',
      discovered:
        '도시 절반을 넘게 탐험하셨군요—금관 파트가 당신의 여정에 힘찬 축포를 쏴 드릴게요!',
      alebrije: '무대 위 하늘을 보세요—Alebrije가 우리 트럼펫 메아리 사이를 가르며 날고 있어요!',
    },
  },
  'npc-fiesta-accordion': {
    role: '피에스타 아코디언 연주자',
    lines: [
      '♪ 흥겨운 멕시코 축제 리듬에 몸을 맡겨 보세요!',
      '트럼펫과 기타 사이에서 아코디언이 피에스타 광장의 모든 발걸음을 들썩이게 만든답니다.',
      '부끄러워하지 마세요—후렴이 터질 때 등불 아래서 마음껏 춤춰 보세요!',
    ],
    context: {
      repeat: '벌써 댄스 플로어로 돌아오셨군요? 이 리듬이 당신을 다시 부를 줄 알았어요!',
      district: '이곳 Plaza de la Música에서는 축제가 단 1초도 쉬지 않고 이어진답니다.',
      discovered:
        '그렇게 많은 명소를 돌아다니시다니 체력이 대단하시네요—피날레 춤출 힘도 남겨 두세요!',
      alebrije: '저 위 Alebrije까지 우리 피에스타 아코디언 박자에 맞춰 날개를 흔들고 있네요!',
    },
  },
  'npc-fiesta-dancer': {
    role: '축제 마라카스 댄서',
    lines: [
      '신나는 음악과 불꽃놀이! 이 도시는 매 순간이 환상의 축제예요!',
      '마라카스 박자를 따라 Papel Picado 깃발 아래서 한 바퀴 빙그르르 돌아보세요!',
      '노래 사이에 숨을 돌리고 싶을 땐 바로 앞 칸티나 테라스에서 시원하게 쉬어가세요!',
    ],
    context: {
      repeat: '댄스 플로어 2라운드 시작이에요! 마라카스를 아까보다 더 신나게 흔들어 봐요!',
      district: 'Plaza de la Música는 여행객들이 무대 앞에 모여 함께 즐길 때 가장 빛나요.',
      discovered: '오늘 밤 곳곳을 누비셨네요—이 피에스타야말로 멋진 발견을 축하할 최고의 무대죠!',
      alebrije: '위를 보세요! Alebrije가 불꽃놀이 바로 위 밤하늘에서 신나게 춤추고 있어요!',
    },
  },
  'npc-cenote-explorer': {
    role: '수정 동굴 탐험가',
    lines: [
      '세노테 수정 동굴의 청록빛 크리스탈이 신비로운 하프처럼 공명하는 소리가 들리시나요?',
      '빛나는 수정 기둥 가까이 다가가면 동굴 전체에 신비로운 화음이 울려 퍼진답니다!',
      '위쪽 황금빛 광장과는 전혀 다른 청록빛 정적이 이곳만의 숨겨진 매력이에요.',
    ],
    context: {
      repeat: '세노테 수정의 울림에 이끌려 다시 오셨군요? 청록빛 화음은 탐험가를 다시 부르곤 해요.',
      district: '세노테 수정 동굴은 왕관 전망대 남쪽 하늘다리 아래에 숨어 있는 비밀 공간이에요.',
      discovered:
        '열정적인 탐험가시네요! 세노테를 찾아낸 건 이 도시에서 가장 신비로운 발견 중 하나예요.',
      alebrije: '동굴 입구 위쪽 하늘에서도 Alebrije가 수정 공명 소리를 좋아해 자주 맴돌곤 해요!',
    },
  },
  'npc-gym-coach': {
    role: '야외 피트니스 코치',
    lines: [
      '뼈가 튼튼해야 오래 춤추죠! 북쪽 램프로 올라가면 메리골드 터널과 바로 연결됩니다!',
      '가파른 절벽 계단을 오르기 전에 여기 Plaza Fit에서 가볍게 1세트 몸을 풀어보세요!',
      '허리 펴고 심호흡 크게! 마리아치 박자에 맞춰 관절을 경쾌하게 움직여 봅시다!',
    ],
    context: {
      repeat:
        '1세트 더 하러 오셨나요?! 바로 그 기세예요—한 번만 더 하면 정상까지 단숨에 오르겠어요!',
      district: 'Plaza Fit은 Estación Central과 마리골드 터널을 잇는 동쪽 테라스에 자리해 있어요.',
      discovered: '도시 명소를 그렇게 많이 걸어 다니셨다니 훌륭한 유산소 운동을 이미 하셨네요!',
      alebrije: '머리 위 Alebrije 좀 보세요—저거야말로 제대로 단련된 상체 날개 근력이죠!',
    },
  },
  'npc-summit-stargazer': {
    role: '별빛 천문학자',
    lines: [
      '별빛 정상(Mirador de las Estrellas)까지 올라오셨군요! 정상 카페에서 은하수를 감상해 보세요!',
      '케이블카를 타고 크라운 전망대로 내려가실 수도 있어요!',
      '별자리 사이를 불꽃놀이로 수놓고 싶으실 때 정상 피날레를 시작해 보세요.',
    ],
    context: {
      repeat: '천문대 돔에 다시 오셨군요? 밤하늘에 눈이 익으면 별자리가 훨씬 또렷하게 보인답니다.',
      district:
        'Mirador de las Estrellas는 도시의 모든 빛나는 구역이 발아래 펼쳐지는 최고 전망대예요.',
      discovered: '도시 곳곳의 명소 지도를 완성하셨으니 이제 머리 위 별자리 지도도 그려 볼까요!',
      alebrije: '천문대 바로 옆을 보세요—Alebrije가 은하수를 가로지르며 날고 있어요!',
    },
  },
  'npc-north-station': {
    role: '북쪽역 역무원',
    lines: [
      'Estación Norte입니다! 트램이 곧 도착하니 E 키로 탑승해 보세요!',
      '여기서 동쪽으로 조금만 걸으면 피에스타 광장, 서쪽으로 가면 Gran Panteón이에요.',
      'Estación Central로 빠르게 돌아가고 싶을 땐 언제든 플랫폼 안내판을 확인해 주세요.',
    ],
    context: {
      repeat: 'Estación Norte에 다시 오셨군요? 다음 빨간 트램이 정시에 커브를 돌아오고 있어요!',
      district: 'Estación Norte는 고요한 북쪽 성소와 신나는 피에스타 음악당을 이어 주는 역이에요.',
      discovered: '알찬 여행 일정을 소화하고 계시네요! 여기서 별빛 정상과 피에스타 모두 가까워요.',
      alebrije: '역 지붕 위를 보세요—Alebrije가 피에스타 광장 쪽으로 힘차게 날아가고 있어요!',
    },
  },
  'npc-west-station': {
    role: '서쪽역 역무원',
    lines: [
      '서쪽 시장역(Estación Oeste)입니다! 북쪽 램프로 서쪽 마트와도 바로 연결되었답니다!',
      '플랫폼에서 기다리시면 Estación Central로 향하는 빨간 트램을 바로 타실 수 있어요.',
      '여기 승강장까지 Panadería Abuelita의 달콤한 시나몬 빵 냄새가 솔솔 풍겨 온답니다!',
    ],
    context: {
      repeat: 'Estación Oeste에서 또 탑승하시나요? 종소리가 울리면 바로 올라타세요!',
      district: 'Estación Oeste는 아늑한 서쪽 빵집·시장과 도시 순환 트램 노선을 이어 줍니다.',
      discovered:
        '도시 곳곳을 부지런히 발견하셨네요—서쪽 램프를 따라 절벽 전망도 꼭 감상해 보세요!',
      alebrije: '승강장 등불 너머를 보세요—Alebrije가 서쪽 절벽 위를 멋지게 선회하고 있어요!',
    },
  },
  'npc-east-station': {
    role: '동쪽역 역무원',
    lines: [
      '동쪽 절벽 전망역입니다! 스카이 회의실과 절벽 골목이 바로 옆에 있어요.',
      '난간으로 나가 보시면 아래 Estación Central의 보랏빛 유리 돔이 한눈에 내려다보입니다.',
      '동쪽 산책로를 따라 스카이 라운지와 Teleférico 승강장까지 매끄럽게 이어져요.',
    ],
    context: {
      repeat: '동쪽 전망역에 다시 오셨군요? 오늘 밤 절벽 바람이 유난히 상쾌하네요.',
      district: '동쪽 전망역은 스카이 라운지와 Sala Mirador, 동쪽 절벽길을 잇는 하늘 관문이에요.',
      discovered:
        '도시 구석구석을 많이 발견하셨네요—이 동쪽 전망대에서는 그 풍경이 다 내려다보여요!',
      alebrije: '동쪽 능선 너머를 보세요—Alebrije가 우리 역 바로 앞을 스쳐 날아가고 있어요!',
    },
  },
  'npc-alley-w1': {
    role: '기타 골목 연주자',
    lines: [
      '울퉁불퉁한 기타 골목에서 즉흥 연주를 들려드리고 있어요!',
      'Mercado de Guitarras의 나무 문들 사이로 기타 울림이 제각각 따뜻하게 메아리친답니다.',
      '빛나는 마리골드 꽃줄을 따라 서쪽으로 걸어가면 Panadería Abuelita가 나와요.',
    ],
    context: {
      repeat: '기타 골목에 다시 들르셨군요? 돌아오신 기념으로 새 즉흥 리프를 들려드릴게요!',
      district: '기타 골목은 등불 광장과 서쪽 장인 공방 사이를 구불구불 이어 주는 음악의 길이에요.',
      discovered: '탐험가의 귀를 가지셨네요! Mercado de Guitarras의 황금 기타도 직접 쳐 보셨나요?',
      alebrije: '정겨운 지붕들 사이를 보세요—방금 기타 골목 위로 Alebrije가 번쩍 스쳐 갔어요!',
    },
  },
  'npc-alley-e1': {
    role: '산책하는 화가',
    lines: [
      '색감이 정말 꿈속처럼 아름답지 않나요?',
      '자홍빛 꽃과 마리골드 황금빛, 보랏빛 달빛까지—제 팔레트로는 다 담아내기 벅찰 정도예요!',
      '어느 골목 모퉁이를 돌아도 그대로 엽서가 될 것 같은 풍경이 펼쳐집니다.',
    ],
    context: {
      repeat: '산책길에 또 마주쳤네요! 아까 사이에 등불 지붕 두 곳을 스케치북에 더 담았답니다.',
      district: '이 동쪽 골목들은 따뜻한 황토빛 벽과 중앙역 유리 돔의 보랏빛 그림자가 어우러져요.',
      discovered: '그림 같은 명소들을 많이 다녀오셨군요—표정에 영감이 가득해 보여요!',
      alebrije: '어서 위를 보세요! Alebrije의 네온 줄무늬야말로 밤하늘에서 가장 선명한 물감이에요!',
    },
  },
  'npc-lower-stroll-1': {
    role: '하층 회랑 트럼펫 악사',
    lines: [
      '서쪽 회랑을 따라 가면 아부엘리타 카페와 서쪽 슈퍼마켓이 나와요!',
      '돌 아치 아래서 트럼펫을 불면 지름길 하나도 신나는 퍼레이드처럼 울려 퍼진답니다!',
      '하층 등불 발코니 아래 아늑하게 숨어 있는 벤치들도 찾아보세요.',
    ],
    context: {
      repeat:
        '서쪽 회랑을 다시 지나가시는군요? 발걸음이 가벼워지도록 짧은 트럼펫 리프를 불어드릴게요!',
      district: '하층 서쪽 회랑은 빵집과 서쪽 시장으로 가장 빠르게 이어지는 등불 통로예요.',
      discovered:
        '이제 하층 지름길도 현지인처럼 훤히 아시네요—다음 아치 너머 명소도 기대해 보세요!',
      alebrije: '트인 안뜰 위를 올려다보세요—Alebrije가 하층 회랑 위를 멋지게 활공하고 있어요!',
    },
  },
  'npc-lower-stroll-2': {
    role: '하층 회랑 상인',
    lines: [
      '동쪽 회랑에서 중앙역 램프와 북쪽 성소 오르막길까지 모두 이어졌어요!',
      '밤새 여행객들이 따뜻한 Pan de Muerto와 마리골드 다발을 들고 이곳을 오간답니다.',
      '앞쪽에서 기차 종소리가 들린다면 Estación Central이 바로 눈앞이라는 뜻이에요.',
    ],
    context: {
      repeat: '동쪽 회랑으로 다시 오셨군요? 이 아래 길은 어디로 가든 음악이나 카페로 이어져요!',
      district: '우리 하층 동쪽 회랑은 중앙 마트와 교통 램프를 곧장 연결해 주는 요충지예요.',
      discovered: '벌써 여러 구역을 탐험하셨군요—이 회랑이 구역 사이를 오가기 가장 편하답니다!',
      alebrije: '동쪽 아치 너머 하늘을 보세요—Alebrije가 스카이라인을 가르며 지나가고 있어요!',
    },
  },
  'npc-panteon-bridge': {
    role: '촛불 언덕 기타리스트',
    lines: [
      '이 촛불 언덕길을 넘어가면 영화 속 황금빛 묘지 성소와 촛불 카페가 펼쳐집니다!',
      '광장에서 고요한 언덕으로 들어서는 여행객들을 위해 여기선 한결 부드럽게 기타를 쳐요.',
      '언덕 마루에서 잠시 뒤돌아보세요—아래 도시 전체가 마리골드 바다처럼 반짝인답니다.',
    ],
    context: {
      repeat:
        '촛불 언덕을 다시 오르시는군요? 성소로 향하는 길에 제 기타 선율이 등불이 되어 드릴게요.',
      district: '촛불 언덕은 왕관 전망대와 평온한 Gran Panteón 사이를 잇는 황금빛 문턱이에요.',
      discovered: '아래 광장에서 많은 명소를 보고 오셨군요—이제 언덕 너머 촛불 바다도 만나 보세요!',
      alebrije: '언덕 마루 위를 보세요—Alebrije가 촛불 길 위를 조용히 미끄러지듯 날고 있어요!',
    },
  },
  'npc-artist-stroll': {
    role: '예술가 마을 바이올리니스트',
    lines: [
      '북서쪽 예술가 마을에서는 골목마다 음악과 신나는 이벤트가 숨어 있어요!',
      '알록달록한 벽화와 Papel Picado 깃발을 따라가면 Café Estrella가 바로 나옵니다.',
      '돌로 둘러싸인 안뜰에서는 바이올린 소리가 모퉁이마다 맑은 화음으로 되돌아와요.',
    ],
    context: {
      repeat: '예술가 마을을 다시 산책하시는군요? 다음 모퉁이엔 또 어떤 선율이 기다리고 있을까요!',
      district:
        '북서쪽 예술가 마을은 절벽 전망과 별빛 카페, 거리 예술이 어우러진 낭만적인 곳이에요.',
      discovered: '진정한 예술 애호가시네요—도시 곳곳의 명소들을 벌써 이렇게 많이 발견하시다니!',
      alebrije:
        '아틀리에 지붕 위를 보세요—Alebrije가 살아 움직이는 명화처럼 밤하늘을 수놓고 있어요!',
    },
  },
  'npc-balcony-musician': {
    role: '하늘다리 세레나데 악사',
    lines: [
      '등불 거리 위 새로 이어진 하늘다리에서 마리골드 다리를 바라보며 연주하고 있어요!',
      '이 위에서는 새로운 여행객들이 꽃잎 길을 따라 Puente de Flores를 건너오는 모습이 다 보여요.',
      '등불 난간에 기대어 귀 기울여 보세요—다리 위 음악과 광장 마리아치가 절묘하게 어우러집니다.',
    ],
    context: {
      repeat: '등불 하늘다리에 다시 올라오셨군요? 난간 옆에서 황혼빛 세레나데 한 곡 더 들어보세요!',
      district: '등불 하늘다리는 Puente de Flores와 입국 광장을 한눈에 담는 최고의 전망대예요.',
      discovered:
        '도시 멀리까지 탐험하고 돌아와 보니 Puente de Flores가 한층 더 황홀해 보이지 않나요?',
      alebrije:
        '하늘다리 바로 위를 보세요—Alebrije가 달빛 어린 다리 위를 유유히 가로지르고 있어요!',
    },
  },
};

export const EVENT_KO_TITLE = {
  'evt-guitar-row': '기타 골목 세레나데',
  'evt-bakery-lane': '빵집 골목 시나몬 향기',
  'evt-cenote-approach': '세노테 수정 동굴의 안개',
  'evt-station-ave': '중앙역 진입로',
};

export const SPOT_KO = {
  'arrival-checkpoint': {
    name: '입국 검문소',
    subtitle: '세관 데스크와 황금 등불이 반겨주는 입국 대합실',
    action: '환상의 도시 입국 도장 받기',
  },
  'cafe-plaza-terrace': {
    name: '추억 광장 노천 카페',
    subtitle: '추억 광장 노천 비스트로 & 츄러스',
    action: '앉아서 Café de Olla 즐기기',
  },
  'palacio-recuerdos': {
    name: '추억의 궁전',
    subtitle: '조상 제단과 초상화 갤러리가 있는 대강당',
    action: '제단에 추억의 촛불 밝히기',
  },
  'cafe-gallery-west': {
    name: '서쪽 회랑 초콜릿 카페',
    subtitle: '서쪽 회랑 핫초코 & 츄러스 노천 카페',
    action: '멕시칸 핫초코와 츄러스 맛보기',
  },
  'cafe-gallery-east': {
    name: '동쪽 회랑 별빛 카페',
    subtitle: '동쪽 회랑 별빛 테라스 카페',
    action: '앉아서 시나몬 에스프레소 마시기',
  },
  'cafe-marigold': {
    name: 'Café Marigold',
    subtitle: '감성 카페 · Café de Olla와 Pan de Muerto',
    action: '앉아서 Café de Olla 마시기',
  },
  'rest-garden-west': {
    name: '촛불 휴식 정원',
    subtitle: '따뜻한 촛불 화로가 있는 휴식 정원',
    action: '촛불 화로 옆에서 쉬어가기',
  },
  'guitar-bazaar': {
    name: 'Mercado de Guitarras',
    subtitle: '기타 공방과 빵집이 어우러진 장인 거리',
    action: '황금 기타 연주하고 거리 둘러보기',
  },
  'cafe-abuelita': {
    name: 'Panadería & Café Abuelita',
    subtitle: '할머니 빵집 카페 · Café de Olla와 Pan de Muerto',
    action: '앉아서 Café de Olla 마시기',
  },
  'supermarket-west': {
    name: '서쪽 슈퍼마켓',
    subtitle: '빵·과일·마리골드가 가득한 서쪽 마켓',
    action: 'Pan de Muerto 시식하고 계산하기',
  },
  'cafe-mirador-west': {
    name: '서쪽 전망 카페',
    subtitle: '서쪽 절벽 전망 카페 · Café de Olla와 Pan de Muerto',
    action: '앉아서 Café de Olla 마시기',
  },
  'cafe-acantilado': {
    name: '절벽 초콜릿 카페',
    subtitle: '절벽 위 초콜릿 카페 · Café de Olla와 Pan de Muerto',
    action: '앉아서 Café de Olla 마시기',
  },
  'cenote-cave': {
    name: '세노테 수정 동굴',
    subtitle: '청록빛으로 빛나는 발광 수정 동굴',
    action: '세노테 수정 공명시키기',
  },
  'supermarket-grand': {
    name: '코코 슈퍼마켓',
    subtitle: '빵·과일·마리골드 중앙 슈퍼마켓',
    action: 'Pan de Muerto 시식하고 계산하기',
  },
  'meeting-consejo': {
    name: 'Casa del Consejo 대회의실',
    subtitle: '대형 회의 테이블과 라이브 슬라이드',
    action: '프레젠테이션 슬라이드 넘기기',
  },
  'grand-central-station': {
    name: 'Estación Central 중앙역',
    subtitle: '시계탑과 순환 트램이 모이는 중앙역',
    action: '출발 종 울리고 트램 탑승 준비',
  },
  'plaza-fit-gym': {
    name: 'Plaza Fit 피트니스 파크',
    subtitle: '야외 피트니스 & 칼리스데닉스 파크',
    action: '운동 1세트 하기 (+1회)',
  },
  'cafe-estacion': {
    name: '중앙역 카페',
    subtitle: '중앙역 전망 카페 · Café de Olla와 Pan de Muerto',
    action: '앉아서 Café de Olla 마시기',
  },
  'marigold-tunnel': {
    name: '마리골드 아치 터널',
    subtitle: '황금빛 등불이 이어지는 아치 터널',
    action: '등불 아치에 메아리 울리기',
  },
  'rest-lounge-east': {
    name: '동쪽 전망 휴식 라운지',
    subtitle: '중앙역 파노라마가 보이는 휴식 라운지',
    action: '앉아서 중앙역 야경 감상하기',
  },
  'meeting-mirador': {
    name: 'Sala Mirador 스카이 회의실',
    subtitle: '하늘 전망 회의 테이블과 라이브 슬라이드',
    action: '프레젠테이션 슬라이드 넘기기',
  },
  'sky-rest-east': {
    name: '동쪽 스카이 전망대',
    subtitle: '동쪽 하늘 전망대와 케이블카 승강장',
    action: '스카이 파노라마와 케이블카 감상하기',
  },
  'cafe-velas': {
    name: '촛불 성소 카페',
    subtitle: '촛불 성소 앞 감성 카페 · Café de Olla',
    action: '앉아서 Café de Olla 마시기',
  },
  'candlelit-shrine': {
    name: '촛불 성소',
    subtitle: '사랑하는 이들을 기억하는 촛불 마우솔레움',
    action: '추억의 촛불 밝히기',
  },
  'cafe-estrella': {
    name: '별빛 카페',
    subtitle: '예술가 마을 별빛 카페 · Café de Olla',
    action: '앉아서 Café de Olla 마시기',
  },
  'cafe-cantina-musica': {
    name: '피에스타 음악당 카페',
    subtitle: '라이브 마리아치가 들리는 노천 카페',
    action: '앉아서 마리아치 악단에 건배하기',
  },
  'fiesta-concert': {
    name: 'Plaza de la Música',
    subtitle: '피에스타 야외 음악당 · 라이브 마리아치 무대',
    action: '마리아치 앙코르와 불꽃놀이 시작',
  },
  'cafe-estrellas-summit': {
    name: '별빛 정상 카페',
    subtitle: '별빛 정상 전망 카페 · Café de Olla',
    action: '앉아서 Café de Olla 마시기',
  },
  'starlight-summit': {
    name: 'Mirador de las Estrellas',
    subtitle: '별빛 정상 전망대와 케이블카 종점',
    action: '별빛 정상 대불꽃놀이 피날레',
  },
};

export const BENCH_LABEL_KO = {
  'Sit & Rest': '앉아서 쉬기',
  'Sit & Overlook Plaza': '앉아서 광장 내려다보기',
  'Sit & View Marigold Bridge': '앉아서 마리골드 다리 바라보기',
  'Sit & Sip Café de Olla': '앉아서 Café de Olla 마시기',
  'Sit in Marigold Gazebo': '마리골드 정자에 앉기',
  'Sit & Drink Hot Chocolate': '앉아서 핫초코 마시기',
  'Sit & Enjoy Lantern Glow': '앉아서 등불 야경 감상하기',
  'Sit in Flower Gazebo': '꽃 정자에 앉기',
  'Sit & Drink Café de Olla': '앉아서 Café de Olla 마시기',
  'Sit at Café Terrace': '카페 테라스에 앉기',
  'Sit & Enjoy Alley View': '앉아서 골목 풍경 감상하기',
  'Sit & Wait for Trolley': '앉아서 트램 기다리기',
  'Sit at Conference Table': '회의 테이블에 착석하기',
  'Sip Espresso Before Boarding': '탑승 전 에스프레소 즐기기',
  'Sit & View Grand Station': '앉아서 중앙역 바라보기',
  'Sit & Watch Concert': '앉아서 공연 감상하기',
  'Sit & Enjoy Fiesta Music': '앉아서 피에스타 음악 즐기기',
  'Sit & Listen to Mariachi': '앉아서 마리아치 듣기',
  'Sit & Gaze Over the 4x City': '앉아서 도시 야경 바라보기',
  'Sit Under the Starlight Dome': '별빛 돔 아래 앉기',
  'Sit & Watch Cable Cars': '앉아서 케이블카 구경하기',
};

export const KO_SEAT_SUFFIXES = [
  ['Patio Bistro West', '서쪽 테라스'],
  ['Patio Bistro East', '동쪽 테라스'],
  ['Window Bistro', '창가 비스트로'],
  ['Indoor Seat', '실내 좌석'],
  ['Bench', '벤치'],
  ['Seat', '좌석'],
];

export const BENCH_BISTRO_KO = {
  'Café Plaza': '추억 광장 카페 비스트로',
  'Chocolatería Galería': '서쪽 회랑 초콜릿 카페 비스트로',
  'Café de las Luces': '동쪽 회랑 별빛 카페 비스트로',
  'Concourse Café': '중앙역 대합실 카페 비스트로',
  'East Skyline': '동쪽 스카이라인 비스트로',
  'Cantina de la Música': '피에스타 음악당 카페 비스트로',
};

const BISTRO_SEAT_RE = /^(.+) Bistro (\d+)$/;

function cleanKoBenchName(name) {
  if (!/[가-힣]/.test(name)) return name;
  const parts = name.split(' · ');
  let koPart = parts.length > 1 ? parts[parts.length - 1].trim() : name;
  for (const [enSuffix, koSuffix] of KO_SEAT_SUFFIXES) {
    if (koPart.endsWith(` ${enSuffix}`)) {
      koPart = `${koPart.slice(0, -enSuffix.length - 1)} ${koSuffix}`;
      break;
    }
  }
  return koPart;
}

export function localizeKoBenchName(name, regionLabels) {
  if (!name) return '';
  const bistro = BISTRO_SEAT_RE.exec(name);
  if (bistro) {
    const koBistro = BENCH_BISTRO_KO[bistro[1]];
    if (koBistro) return `${koBistro} ${bistro[2]}`;
  }
  for (const [enSuffix, koSuffix] of KO_SEAT_SUFFIXES) {
    if (name.endsWith(` ${enSuffix}`)) {
      const koRegion = regionLabels?.[name.slice(0, -enSuffix.length - 1)]?.ko?.[0];
      if (koRegion) return `${koRegion} ${koSuffix}`;
      break;
    }
  }
  return cleanKoBenchName(name);
}

export const BENCH_NAME_KO = {
  'arrival-west': '입국 관문 서쪽 벤치',
  'arrival-east': '입국 관문 동쪽 벤치',
  'balcony-n-w': '등불 발코니 전망 벤치',
  'balcony-n-e': '등불 발코니 전망 벤치',
  'balcony-bridge-w': '등불 하늘다리 서쪽 벤치',
  'balcony-bridge-e': '등불 하늘다리 동쪽 벤치',
  'plaza-n-gazebo': '오프렌다 꽃 정자 벤치',
  'plaza-nw-bench': '추억 광장 북서쪽 벤치',
  'plaza-ne-bench': '추억 광장 북동쪽 벤치',
  'belfry-w': '종탑 서쪽 벤치',
  'belfry-c-w': '종탑 중앙 서쪽 벤치',
  'belfry-c-e': '종탑 중앙 동쪽 벤치',
  'belfry-e': '종탑 동쪽 벤치',
  'lookout-w-b': '서쪽 전망대 풍경 벤치',
  'lookout-e-b': '동쪽 전망대 풍경 벤치',
  'palacio-in-w': '추억의 궁전 회랑 서쪽 벤치',
  'palacio-in-e': '추억의 궁전 회랑 동쪽 벤치',
  'lq-west': '랜턴 지구 서쪽 정자',
  'lq-east': '랜턴 지구 동쪽 정자',
  'lq-s-w': '랜턴 지구 남쪽 서편 벤치',
  'lq-s-e': '랜턴 지구 남쪽 동편 벤치',
  'wg-north-b': '서쪽 회랑 분수 벤치',
  'eg-north-b': '동쪽 회랑 분수 벤치',
  'crown-w': '왕관 전망대 서쪽 정자',
  'crown-w2': '왕관 전망대 서쪽 라운지',
  'crown-e': '왕관 전망대 동쪽 벤치',
  'crown-e2': '왕관 전망대 동쪽 라운지',
  'abuelita-b1': '할머니 광장 동쪽 정자',
  'abuelita-b2': '할머니 광장 서쪽 정자',
  'abuelita-b3': '할머니 광장 분수 벤치',
  'west-st-b1': '서쪽 트램역 남쪽 벤치',
  'west-st-b2': '서쪽 트램역 북쪽 벤치',
  'west-cliff-b1': '노을 절벽 정자 1',
  'west-cliff-b2': '노을 절벽 정자 2',
  'west-cliff-b3': '노을 절벽 남쪽 벤치',
  'acantilado-b1': '절벽 초콜릿 정자',
  'consejo-b1': '대회의실 정원 서쪽 정자',
  'consejo-b2': '대회의실 정원 동쪽 정자',
  'super-plaza-b1': '슈퍼마켓 안뜰 벤치',
  'super-plaza-b2': '슈퍼마켓 동쪽 벤치',
  'station-w1': '중앙역 서쪽 승강장 벤치 1',
  'station-w2': '중앙역 서쪽 승강장 벤치 2',
  'station-e1': '중앙역 동쪽 승강장 벤치 1',
  'station-e2': '중앙역 동쪽 승강장 벤치 2',
  'gym-bench': '피트니스 파크 서쪽 휴식 벤치',
  'gym-bench-e': '피트니스 파크 동쪽 휴식 벤치',
  'estacion-cafe-gz': '중앙역 카페 정자',
  'east-lounge-gz': '동쪽 스카이라인 꽃 정자',
  'east-sky-b1': '동쪽 스카이 승강장 벤치',
  'east-sky-b2': '스카이 회의실 테라스 벤치',
  'panteon-w': '촛불 성소 서쪽 정자',
  'panteon-e': '촛불 성소 동쪽 정자',
  'panteon-garden-1': '촛불 성소 사색 벤치 1',
  'panteon-garden-2': '촛불 성소 사색 벤치 2',
  'panteon-garden-3': '촛불 성소 사색 벤치 3',
  'artist-b1': '예술가 광장 서쪽 정자',
  'artist-b2': '예술가 광장 동쪽 정자',
  'artist-b3': '예술가 광장 분수 벤치',
  'north-st-b1': '북쪽 성소역 벤치',
  'fiesta-b-9': '피에스타 음악당 공연 벤치',
  'fiesta-b-16': '피에스타 음악당 공연 벤치',
  'fiesta-b-23': '피에스타 음악당 공연 벤치',
  'fiesta-b-31': '피에스타 음악당 공연 벤치',
  'fiesta-gazebo-e': '피에스타 음악당 동쪽 정자',
  'summit-b-8': '별빛 정상 벤치',
  'summit-b-20': '별빛 정상 벤치',
  'summit-b-40': '별빛 정상 벤치',
  'summit-b-52': '별빛 정상 벤치',
  'summit-gazebo-e': '별빛 분수 정자',
  'cable-hub-b': '케이블카 대기 벤치',
};
