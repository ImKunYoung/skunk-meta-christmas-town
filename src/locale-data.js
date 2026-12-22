// Keyed-by-id locale overlays for entities in shared/district.json so Blender
// exports never erase translated copy. Intentional Spanish proper nouns and
// cultural terms (Puente de Flores, Plaza de los Recuerdos, Café de Olla,
// Pan de Muerto, Alebrije, Papel Picado, etc.) are preserved in both locales.

export const NPC_EN = {
  'npc-hector': {
    role: 'Guide Guitarist',
    lines: [
      '¡Hola amigo! Welcome across the Marigold Bridge to the Land of the Dead!',
      'Hear my guitar when you get close? You can ride that red trolley up above from Estación Central too!',
    ],
  },
  'npc-customs': {
    role: 'Arrival Officer',
    lines: [
      'Welcome! Feel free to step inside both Arrival Checkpoint buildings on either side.',
      'Rest at the cafés and benches across the city and enjoy the music!',
    ],
  },
  'npc-bridge-dancer': {
    role: 'Maracas Petal Dancer',
    lines: ['The marigold petals are dancing right along with the rhythm!'],
  },
  'npc-mariachi-1': {
    role: 'Mariachi Guitarist',
    lines: [
      '♪ Remember Me~ Listen to the guitar melody echoing across the plaza!',
      'I’m playing together with the mariachi trumpeter and singer right beside me!',
    ],
  },
  'npc-mariachi-2': {
    role: 'Mariachi Singer',
    lines: ['♪ La la la~ Singing to the radiant night in Plaza de los Recuerdos!'],
  },
  'npc-mariachi-trumpet': {
    role: 'Mariachi Trumpeter',
    lines: ['♪ Ta-da-da-daa! Hear the festive trumpet fanfare of our celebration!'],
  },
  'npc-plaza-cafe-barista': {
    role: 'Plaza Café Barista',
    lines: ['Welcome to the open-air plaza café! Grab a warm Café de Olla and relax on a bench.'],
  },
  'npc-plaza-walker-1': {
    role: 'Plaza Stroller',
    lines: [
      'Sitting on a plaza bench watching the alebrijes glide across the night sky feels like a dream.',
    ],
  },
  'npc-plaza-walker-2': {
    role: 'Lantern Street Florist',
    lines: [
      'Freshly picked marigold bouquets! Every shop along this street is open to walk inside.',
    ],
  },
  'npc-alebrije-guide': {
    role: 'Alebrije Researcher',
    lines: [
      'Have you seen the neon alebrijes soaring overhead? Be sure to visit the Cenote Crystal Cave too!',
    ],
  },
  'npc-palacio-host': {
    role: 'Palace Accordionist',
    lines: [
      'Welcome inside Palacio de los Recuerdos! Rest a while and listen to an accordion waltz.',
    ],
  },
  'npc-belfry-stroll': {
    role: 'Belfry Violinist',
    lines: ['Nothing beats playing the violin along Belfry Walk while taking in the city lights!'],
  },
  'npc-lq-merchant': {
    role: 'Lantern Artisan',
    lines: [
      'The fairy lights on every roof and the fountain cafés in both galleries are truly magical!',
    ],
  },
  'npc-gallery-cafe-w': {
    role: 'West Gallery Chocolatier',
    lines: [
      'Fresh churros and rich Mexican hot chocolate are ready! Pull up a chair by the fountain.',
    ],
  },
  'npc-gallery-cafe-e': {
    role: 'East Gallery Café Host',
    lines: [
      'Welcome to Café de las Luces on East Gallery! Unwind beside the glowing pink fountain.',
    ],
  },
  'npc-crown-musician': {
    role: 'Crown Overlook Guitarist',
    lines: ['A starlit serenade for you from Crown Overlook, where lanterns meet the night sky!'],
  },
  'npc-crown-guide': {
    role: 'Cable Car Attendant',
    lines: [
      'You can board the sky cable car (Teleférico) right here at the west platform!',
      'Cross the south skybridge to head straight to the Cenote Crystal Cave!',
    ],
  },
  'npc-conductor': {
    role: 'Central Station Conductor',
    lines: [
      '¡Todos a bordo! Press E on the platform to board the red trolley!',
      'Head up the north skywalk to reach East Rest Lounge directly!',
    ],
  },
  'npc-station-commuter-1': {
    role: 'Central Station Passenger',
    lines: ['The checkered marble concourse and violet glass dome feel straight out of a film!'],
  },
  'npc-station-commuter-2': {
    role: 'Trolley Traveler',
    lines: ['I love sitting at the east platform espresso tables watching the trolleys glide in.'],
  },
  'npc-station-violinist': {
    role: 'Station Violinist',
    lines: ['♪ A violin echoing beneath the Central Station clock bridge is pure enchantment!'],
  },
  'npc-station-accordion': {
    role: 'Concourse Accordionist',
    lines: ['♪ Playing a lively accordion march to welcome every arriving train!'],
  },
  'npc-super-cashier': {
    role: 'Supermarket Manager',
    lines: [
      'Welcome to Supermercado Cempasúchil! We’re stocked with warm Pan de Muerto and fresh fruit!',
    ],
  },
  'npc-super-shopper-1': {
    role: 'Local Shopper',
    lines: [
      'Picking out marigolds and candles for the ofrenda! The wide aisles make shopping a breeze.',
    ],
  },
  'npc-west-super-clerk': {
    role: 'West Market Clerk',
    lines: [
      'Welcome to Mercado Express in the west district! The east ramp now connects straight to the west trolley station!',
    ],
  },
  'npc-meeting-host': {
    role: 'City Planning Facilitator',
    lines: [
      'Welcome to the Casa del Consejo conference hall! Take a seat around the meeting table.',
      'Press E to flip slides on the big presentation screen and hold a voice-chat meeting!',
    ],
  },
  'npc-meeting-member': {
    role: 'Festival Director',
    lines: [
      'Today’s agenda was linking every walkway and filling the whole city with music and cafés!',
    ],
  },
  'npc-sky-meeting-host': {
    role: 'Sky Conference Host',
    lines: [
      'Welcome to the scenic Sala Mirador sky conference room! You can hop on the cable car right outside.',
    ],
  },
  'npc-cafe-marigold': {
    role: 'Café Marigold Barista',
    lines: ['Welcome to Café Marigold! Would you like a cinnamon-spiced cup of Café de Olla?'],
  },
  'npc-cafe-marigold-gtr': {
    role: 'Café Marigold Guitarist',
    lines: ['♪ Sip a warm coffee and enjoy a gentle bolero guitar melody.'],
  },
  'npc-cafe-estacion': {
    role: 'Station Café Barista',
    lines: ['How about a hot espresso before your train? The pergola terrace view is unbeatable!'],
  },
  'npc-cafe-abuelita': {
    role: 'Bakery Grandmother',
    lines: [
      'Welcome, dear! Have some warm Pan de Muerto and cocoa, then rest on the flower gazebo bench.',
    ],
  },
  'npc-cafe-mirador': {
    role: 'Cliffside Café Host',
    lines: [
      'Welcome to Café del Mirador on the west cliff! The north ridge path now connects straight to the Artist Quarter!',
    ],
  },
  'npc-cafe-acantilado': {
    role: 'Cliff Chocolatier',
    lines: [
      'Welcome to Chocolatería del Acantilado! Warm up with a rich cup of Mexican hot chocolate.',
    ],
  },
  'npc-cafe-estrella': {
    role: 'Starlight Café Barista',
    lines: [
      'Welcome to Café Estrella in the northern Artist Quarter! Rest by the fountain gazebo before climbing to the summit.',
    ],
  },
  'npc-cafe-velas': {
    role: 'Candle Sanctuary Café Host',
    lines: [
      'Welcome to Café de las Velas, aglow with hundreds of candles. Warm your spirit with herbal tea.',
    ],
  },
  'npc-cafe-summit': {
    role: 'Summit Café Host',
    lines: ['You made it to the highest café in the city! Care for coffee beneath the Milky Way?'],
  },
  'npc-panteon-keeper': {
    role: 'Candle Sanctuary Keeper',
    lines: [
      'This is Gran Panteón, lit by hundreds of candles. Step inside the mausoleum to light one in remembrance.',
    ],
  },
  'npc-panteon-violin': {
    role: 'Sanctuary Violinist',
    lines: ['♪ Playing a tender violin serenade in memory of everyone we love.'],
  },
  'npc-panteon-visitor': {
    role: 'Sanctuary Visitor',
    lines: ['The warm golden candlelight inside the mausoleum brings such peace.'],
  },
  'npc-fiesta-star': {
    role: 'Fiesta Lead Vocal & Guitar',
    lines: ['¡Viva la Música! Welcome to the live mariachi stage at the northeast Fiesta Plaza!'],
  },
  'npc-fiesta-trumpet': {
    role: 'Fiesta Trumpeter',
    lines: [
      '♪ A dazzling mariachi trumpet solo! You can hear us clearly from the cantina patio out front!',
    ],
  },
  'npc-fiesta-accordion': {
    role: 'Fiesta Accordionist',
    lines: ['♪ Let yourself move to the festive Mexican rhythm!'],
  },
  'npc-fiesta-dancer': {
    role: 'Festival Maracas Dancer',
    lines: ['Lively music and fireworks! Every moment in this city is a celebration!'],
  },
  'npc-cenote-explorer': {
    role: 'Crystal Cave Explorer',
    lines: [
      'Can you hear the turquoise crystals in the Cenote cave resonating like a mystical harp?',
    ],
  },
  'npc-gym-coach': {
    role: 'Outdoor Fitness Coach',
    lines: [
      'Strong bones keep you dancing all night! Take the north ramp up to reach the Marigold Vault Tunnel!',
    ],
  },
  'npc-summit-stargazer': {
    role: 'Summit Astronomer',
    lines: [
      'You reached Mirador de las Estrellas! Take in the Milky Way from the summit café!',
      'You can also ride the cable car back down to Crown Overlook!',
    ],
  },
  'npc-north-station': {
    role: 'North Station Attendant',
    lines: ['Welcome to Estación Norte! A trolley is arriving soon—press E to hop aboard!'],
  },
  'npc-west-station': {
    role: 'West Station Attendant',
    lines: ['Welcome to Estación Oeste! The north ramp links directly to the west market!'],
  },
  'npc-east-station': {
    role: 'East Station Attendant',
    lines: [
      'Welcome to the East Overlook Station! The sky conference room and cliffside alley are right next door.',
    ],
  },
  'npc-alley-w1': {
    role: 'Guitar Alley Musician',
    lines: ['Improvising a tune along the cobblestone twists of Guitar Alley!'],
  },
  'npc-alley-e1': {
    role: 'Strolling Painter',
    lines: ['Aren’t the colors of this city as vivid as a dream?'],
  },
  'npc-lower-stroll-1': {
    role: 'Lower Gallery Trumpeter',
    lines: ['Follow the west corridor to reach Panadería Abuelita and the west market!'],
  },
  'npc-lower-stroll-2': {
    role: 'Lower Gallery Merchant',
    lines: [
      'From the east corridor you can walk right up the Central Station ramp or toward the northern sanctuary!',
    ],
  },
  'npc-panteon-bridge': {
    role: 'Candle Hill Guitarist',
    lines: [
      'Just over this candlelit hill lie the golden mausoleum sanctuary and Café de las Velas!',
    ],
  },
  'npc-artist-stroll': {
    role: 'Artist Quarter Violinist',
    lines: [
      'In the northwest Artist Quarter, every winding alley hides music and a festive surprise!',
    ],
  },
  'npc-balcony-musician': {
    role: 'Skybridge Serenader',
    lines: ['Serenading the night from the Lantern Skybridge overlooking Marigold Bridge!'],
  },
};

export const EVENT_EN = {
  'evt-paseo-velas': {
    title: 'Paseo de las Velas',
    detail: 'Golden candles light the café promenade as warm cinnamon aroma drifts by!',
  },
  'evt-guitar-row': {
    title: 'Mercado de Guitarras Serenade',
    detail: 'Golden guitar chords and marigold petals swirl down the cobblestone guitar alley!',
  },
  'evt-farol-oeste': {
    title: 'Callejón del Farol',
    detail: 'Sky lanterns rise above the lantern shortcut linking Lower City and Plaza Abuelita!',
  },
  'evt-suenos-alley': {
    title: 'Callejón de los Sueños',
    detail: 'Vibrant papel picado banners and violet fireflies adorn the winding alley of dreams!',
  },
  'evt-west-market': {
    title: 'Avenida del Mercado',
    detail: 'Golden lanterns drift skyward amid the warm scent of freshly baked Pan de Muerto!',
  },
  'evt-bakery-lane': {
    title: 'Panadería Aroma Burst',
    detail: 'A warm breeze of cinnamon and marigold petals wraps around the bakery lane!',
  },
  'evt-rampa-oeste': {
    title: 'Rampa Estación Oeste',
    detail: 'Golden lights and the distant trolley bell guide you onto the west station platform!',
  },
  'evt-rampa-mercado-w': {
    title: 'Rampa del Mercado',
    detail:
      'A festive petal-lined stairway connects the west trolley station straight to the market!',
  },
  'evt-acantilado-sur': {
    title: 'Mirador del Acantilado',
    detail: 'Sweet hot chocolate aroma and glowing petals dance on the cliffside breeze!',
  },
  'evt-acantilado-norte': {
    title: 'Sendero de los Colores',
    detail: 'Fireworks bloom above the colorful ridge path leading to the Artist Quarter!',
  },
  'evt-cuesta-flores': {
    title: 'Cuesta de las Flores',
    detail: 'Alebrije wings and sparks shimmer over the winding west cliff flower slope!',
  },
  'evt-cenote-approach': {
    title: 'Cenote Crystal Mist',
    detail: 'A mystical harmonic hum resonates from the turquoise crystal cave!',
  },
  'evt-sunset-bridge': {
    title: 'Puente del Ocaso',
    detail: 'Gold and rose fireworks burst above the western canyon bridge!',
  },
  'evt-comercio': {
    title: 'Paseo del Comercio',
    detail: 'Bright guitar rhythms and golden lights dance along the bustling artisan row!',
  },
  'evt-paseo-gimnasio': {
    title: 'Paseo del Gimnasio',
    detail: 'An upbeat rhythm carries you from East Lookout toward Plaza Fit and Estación Central!',
  },
  'evt-station-ave': {
    title: 'Estación Central Approach',
    detail: 'The grand station clock bell chimes as trolleys prepare to depart!',
  },
  'evt-ciudad-baja-ramp': {
    title: 'Rampa de la Estación',
    detail: 'A lantern-lit ramp leads straight up from Lower City into Estación Central!',
  },
  'evt-cuesta-consejo': {
    title: 'Cuesta del Consejo',
    detail: 'Golden petals flutter along the climb from the council plaza to the station café!',
  },
  'evt-tunel-sur': {
    title: 'Rampa del Túnel',
    detail: 'Warm golden mist curls around the steps rising to the Marigold Vault Tunnel!',
  },
  'evt-acceso-tunel': {
    title: 'Acceso del Túnel',
    detail: 'Sky lanterns lift above the bridge linking East Gallery to the Marigold Tunnel!',
  },
  'evt-pasarela-estacion': {
    title: 'Pasarela de la Estación',
    detail:
      'A scenic skywalk overlooks the violet glass dome of Estación Central toward East Rest Lounge!',
  },
  'evt-arcos-east': {
    title: 'Sendero de los Arcos',
    detail: 'Wish lanterns drift into the night sky beneath the glowing arches!',
  },
  'evt-reloj-cliff': {
    title: 'Callejón del Reloj',
    detail: 'Festive fireworks sparkle over the winding east cliffside clock alley!',
  },
  'evt-crystal-bridge': {
    title: 'Puente de Cristal',
    detail: 'Luminous waves shimmer across the violet glass roof of Estación Central!',
  },
  'evt-panteon-walk': {
    title: 'Camino del Panteón',
    detail: 'Hundreds of golden candles flicker to life as a tender melody echoes across the hill!',
  },
  'evt-subida-artistas': {
    title: 'Subida de los Artistas',
    detail: 'A petal-strewn climb rises from Lower City into the starlit Artist Quarter!',
  },
  'evt-subida-panteon-e': {
    title: 'Subida del Panteón',
    detail:
      'A starlit bridge climbs straight from Lower City to the north trolley station and fiesta stage!',
  },
  'evt-artists-alley': {
    title: 'Callejón de los Artistas',
    detail: 'Glowing alebrije sculptures and colorful confetti shower down the artists’ lane!',
  },
  'evt-alebrije-trail': {
    title: 'Sendero de los Alebrijes',
    detail: 'A neon-winged alebrije circles overhead, scattering trails of glowing stardust!',
  },
  'evt-musica-lane': {
    title: 'Paseo de la Música',
    detail: 'Trumpets and guitars harmonize as fireworks blossom across the night sky!',
  },
  'evt-linternas-ne': {
    title: 'Camino de las Linternas',
    detail: 'Dozens of amber sky lanterns drift in a glowing wave beyond the northeast cliff!',
  },
  'evt-north-west-ridge': {
    title: 'Arco de las Estrellas · West Ridge',
    detail: 'Aurora ribbons and cascading petals illuminate the ridge path to the summit!',
  },
  'evt-north-east-ridge': {
    title: 'Arco de las Estrellas · East Ridge',
    detail: 'Grand festival fireworks burst high above the city panorama!',
  },
  'evt-puente-teleferico': {
    title: 'Puente del Teleférico',
    detail:
      'This skybridge spans directly from the Crown Overlook cable car hub to the Cenote Crystal Cave!',
  },
  'evt-marigold-bridge': {
    title: 'Puente de Flores',
    detail: 'Golden marigold petals swirl magically with every step across the bridge!',
  },
  'evt-arrival-gate': {
    title: 'Puerta de Llegada',
    detail: 'Welcome to the Land of the Dead! Step inside the Arrival Checkpoint buildings too.',
  },
  'evt-lantern-street': {
    title: 'Calle de las Luces',
    detail: 'Every colorful shop and home along both sides of the street is open to explore!',
  },
  'evt-plaza-ofrenda': {
    title: 'Plaza de los Recuerdos',
    detail: 'Golden lanterns rise into the sky to the sound of a mariachi serenade!',
  },
  'evt-alebrije-plaza': {
    title: 'Pepita Alebrije',
    detail: 'The radiant spirit guardian paints the plaza sky with dazzling sparks!',
  },
  'evt-west-passage': {
    title: 'Pasaje Poniente',
    detail: 'A swirl of marigold petals dances along the west café terrace and hillside steps!',
  },
  'evt-east-passage': {
    title: 'Pasaje Oriente',
    detail: 'Turquoise stardust shimmers along the passage climbing to the east stairs!',
  },
  'evt-west-lookout': {
    title: 'Mirador Poniente',
    detail: 'From the west lookout, Café Marigold and Guitar Alley unfold right below!',
  },
  'evt-east-lookout': {
    title: 'Mirador Oriente',
    detail: 'Estación Central and the glowing red trolleys shimmer across the eastern skyline!',
  },
  'evt-belfry-walk': {
    title: 'Paseo del Campanario',
    detail:
      'Step inside Palacio de los Recuerdos to admire the murals or unwind on a lookout bench!',
  },
  'evt-balcony-skybridge': {
    title: 'Puente de los Faroles',
    detail: 'Golden fireworks sparkle above the skybridge arching over Lantern Street!',
  },
  'evt-terrace-stair-w': {
    title: 'Escalinata Poniente',
    detail: 'Golden lanterns lift skyward with each step up toward Lantern Quarter!',
  },
  'evt-terrace-stair-e': {
    title: 'Escalinata Oriente',
    detail: 'Colorful papel picado flutters in the breeze to a festive harmony!',
  },
  'evt-lantern-quarter': {
    title: 'Barrio de las Luces',
    detail: 'Confetti and lantern light dance beneath the papel picado banners!',
  },
  'evt-west-gallery': {
    title: 'Galería Poniente',
    detail: 'Turquoise fountain spray and rich hot chocolate scent fill the west gallery!',
  },
  'evt-east-gallery': {
    title: 'Galería Oriente',
    detail: 'Pause for a warm drink beside the glowing pink fountain on the east gallery!',
  },
  'evt-sky-stair': {
    title: 'Escalera del Cielo',
    detail: 'Luminous petals spiral beside the steps climbing toward Crown Overlook!',
  },
  'evt-crown-overlook': {
    title: 'Mirador de la Corona',
    detail: 'Board the Teleférico at the west end to soar toward the summit or Estación Central!',
  },
  'evt-teleferico-hub': {
    title: 'Teleférico Corona',
    detail:
      'Glowing gondolas depart here! Press E to ride, or cross the skybridge to the Cenote cave!',
  },
  'evt-crown-stair': {
    title: 'Escalinata de la Corona',
    detail: 'Violet fireflies twinkle along the descent into the Lower City canyon!',
  },
  'evt-gate-stair-w': {
    title: 'Bajada Poniente',
    detail: 'A hidden stairway descends beneath Marigold Bridge into the Lower City!',
  },
  'evt-gate-stair-e': {
    title: 'Bajada Oriente',
    detail: 'Steps lead down toward the supermarket, council hall, and hillside terraces!',
  },
  'evt-lower-west': {
    title: 'Ciudad Baja Oeste',
    detail: 'Follow winding Callejón de los Sueños to the western cafés and market!',
  },
  'evt-lower-west-north': {
    title: 'Corredor Norte Oeste',
    detail: 'An enchanted stone lane winds between towering hillside homes!',
  },
  'evt-lower-east': {
    title: 'Ciudad Baja Este',
    detail: 'Supermercado Cempasúchil, Casa del Consejo, and Estación Central lie just ahead!',
  },
  'evt-lower-east-north': {
    title: 'Corredor Norte Este',
    detail: 'The climb to the northern sanctuary and trolley station opens right ahead!',
  },
  'evt-lower-cross-north': {
    title: 'Avenida de las Colinas',
    detail: 'Tiers of colorful stacked homes glow against the twilight sky!',
  },
  'evt-hillside-climb': {
    title: 'Escalinata de la Ladera',
    detail: 'Every terraced home on the hillside is open—climb higher for sweeping skyline views!',
  },
  'evt-hillside-west': {
    title: 'Terrazas del Oeste',
    detail: 'Fairy lights and music grow brighter with every flight of hillside stairs!',
  },
  'evt-hillside-high': {
    title: 'Mirador de la Colina',
    detail: 'From the high hillside terrace, the entire illuminated city stretches below!',
  },
  'evt-station-central-hall': {
    title: 'Estación Central',
    detail: 'A red trolley glides beneath the golden clock tower—press E on the platform to board!',
  },
  'evt-plaza-abuelita': {
    title: 'Plaza Abuelita',
    detail: 'Fresh Pan de Muerto and warm fountain lights welcome you to the plaza!',
  },
  'evt-mirador-west-plaza': {
    title: 'Mirador del Café Oeste',
    detail: 'Enjoy a sweeping twilight panorama from the west cliffside café plaza!',
  },
  'evt-barrio-artistas': {
    title: 'Barrio de los Artistas',
    detail: 'Alebrije stardust drifts around the fountain and starlight café!',
  },
  'evt-panteon-square': {
    title: 'Gran Panteón de las Velas',
    detail: 'Hundreds of golden candles shimmer as a heartfelt melody fills the square!',
  },
  'evt-fiesta-plaza': {
    title: 'Plaza de la Música',
    detail: 'Grand fireworks light the night sky alongside a lively mariachi ensemble!',
  },
  'evt-starlight-summit': {
    title: 'Mirador de las Estrellas',
    detail: 'You have reached the highest summit in the city—celebrate beneath the Milky Way!',
  },
};

// Korean event title overrides for the 4 events that had English-only titles in district.json
export const EVENT_KO_TITLE = {
  'evt-guitar-row': '기타 골목 세레나데',
  'evt-bakery-lane': '빵집 골목 시나몬 향기',
  'evt-cenote-approach': '세노테 수정 동굴의 안개',
  'evt-station-ave': '중앙역 진입로',
};

export const SPOT_EN = {
  'cafe-plaza-terrace': {
    name: 'Café Plaza de los Recuerdos',
    subtitle: 'Open-Air Plaza Bistro & Churros',
    action: 'Sit & Enjoy Plaza Café de Olla',
  },
  'cafe-gallery-west': {
    name: 'Chocolatería de la Galería',
    subtitle: 'West Gallery Hot Chocolate & Churros Terrace',
    action: 'Sip Mexican Hot Chocolate & Churros',
  },
  'cafe-gallery-east': {
    name: 'Café de las Luces',
    subtitle: 'East Gallery Starlight Terrace Café',
    action: 'Sit & Drink Cinnamon Espresso',
  },
  'cafe-marigold': {
    name: 'Café Marigold',
    subtitle: 'Artisan Café · Café de Olla & Pan de Muerto',
    action: 'Sit & Drink Café de Olla',
  },
  'rest-garden-west': {
    name: 'Candlelit Rest Garden',
    subtitle: 'Jardín del Descanso · Candlelit Sanctuary',
    action: 'Sit & Rest by the Candle Brazier',
  },
  'guitar-bazaar': {
    name: 'Mercado de Guitarras',
    subtitle: 'Guitar Workshop & Bakery Artisan Row',
    action: 'Strum Golden Guitar & Browse Artisan Row',
  },
  'cafe-abuelita': {
    name: 'Panadería & Café Abuelita',
    subtitle: 'Artisan Bakery & Café · Café de Olla & Pan de Muerto',
    action: 'Sit & Drink Café de Olla',
  },
  'supermarket-west': {
    name: 'Mercado Express',
    subtitle: 'West District Market · Fresh Bread, Fruit & Marigolds',
    action: 'Sample Pan de Muerto & Ring Checkout',
  },
  'cafe-mirador-west': {
    name: 'Café del Mirador',
    subtitle: 'West Cliffside Café · Café de Olla & Pan de Muerto',
    action: 'Sit & Drink Café de Olla',
  },
  'cafe-acantilado': {
    name: 'Chocolatería del Acantilado',
    subtitle: 'Cliffside Chocolate Café · Café de Olla & Pan de Muerto',
    action: 'Sit & Drink Café de Olla',
  },
  'cenote-cave': {
    name: 'Cenote Crystal Cave',
    subtitle: 'Gruta del Cenote · Glowing Crystal Cavern',
    action: 'Resonate the Cenote Crystals',
  },
  'supermarket-grand': {
    name: 'Supermercado Cempasúchil',
    subtitle: 'Grand Marigold Market · Bakery, Fruit & Flowers',
    action: 'Sample Pan de Muerto & Ring Checkout',
  },
  'meeting-consejo': {
    name: 'Casa del Consejo',
    subtitle: 'Conference Hall · Meeting Table & Live Slides',
    action: 'Switch Presentation Slide & Ring Bell',
  },
  'grand-central-station': {
    name: 'Estación Central de los Muertos',
    subtitle: 'Grand Central Trolley Hall & Clock Tower',
    action: 'Ring Departure Bell & Board Trolley',
  },
  'plaza-fit-gym': {
    name: 'Plaza Fit Gym',
    subtitle: 'Outdoor Fitness & Calisthenics Park',
    action: 'Do a Workout Set (+1 Rep)',
  },
  'cafe-estacion': {
    name: 'Café de la Estación',
    subtitle: 'Central Station Café · Café de Olla & Pan de Muerto',
    action: 'Sit & Drink Café de Olla',
  },
  'marigold-tunnel': {
    name: 'Marigold Vault Tunnel',
    subtitle: 'Túnel de Cempasúchil · Glowing Lantern Archway',
    action: 'Echo Through the Lantern Vault',
  },
  'rest-lounge-east': {
    name: 'East Rest Lounge',
    subtitle: 'Mirador del Descanso · Grand Station Vista Lounge',
    action: 'Sit & Enjoy Grand Station Vista',
  },
  'meeting-mirador': {
    name: 'Sala Mirador',
    subtitle: 'Sky Conference Room · Meeting Table & Live Slides',
    action: 'Switch Presentation Slide & Ring Bell',
  },
  'sky-rest-east': {
    name: 'Sendero de los Arcos · Sky Terrace',
    subtitle: 'East Sky Overlook & Cable Car Platform',
    action: 'Enjoy Sky Panorama & Cable Car',
  },
  'cafe-velas': {
    name: 'Café de las Velas',
    subtitle: 'Candle Sanctuary Café · Café de Olla & Pan de Muerto',
    action: 'Sit & Drink Café de Olla',
  },
  'candlelit-shrine': {
    name: 'Santuario de las Velas',
    subtitle: 'Candlelit Mausoleum · Remember Me Sanctuary',
    action: 'Light a Remembrance Candle',
  },
  'cafe-estrella': {
    name: 'Café Estrella Norte',
    subtitle: 'Starlight Café · Café de Olla & Pan de Muerto',
    action: 'Sit & Drink Café de Olla',
  },
  'cafe-cantina-musica': {
    name: 'Cantina & Café de la Música',
    subtitle: 'Fiesta Amphitheater Patio · Live Music Café',
    action: 'Sit & Toast to the Mariachi Band',
  },
  'fiesta-concert': {
    name: 'Plaza de la Música',
    subtitle: 'Open-Air Fiesta Amphitheater · Live Mariachi Stage',
    action: 'Encore Mariachi Finale & Fireworks',
  },
  'cafe-estrellas-summit': {
    name: 'Café Mirador de las Estrellas',
    subtitle: 'Starlight Summit Café · Café de Olla & Pan de Muerto',
    action: 'Sit & Drink Café de Olla',
  },
  'starlight-summit': {
    name: 'Mirador de las Estrellas',
    subtitle: 'Starlight Summit Overlook · City Panorama & Cable Car Terminal',
    action: 'Launch Grand Starlight Fireworks Finale',
  },
};

export const SPOT_KO = {
  'cafe-plaza-terrace': {
    name: '추억 광장 노천 카페',
    subtitle: '추억 광장 노천 비스트로 & 츄러스',
    action: '앉아서 Café de Olla 즐기기',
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

export const BENCH_NAME_EN = {
  'supermarket-west-bench': 'Mercado Express Bench',
  'cafe-mirador-west-in': 'Café del Mirador Indoor Seat',
  'cafe-mirador-west-in2': 'Café del Mirador Window Bistro',
  'cafe-mirador-west-patio1': 'Café del Mirador Patio Bistro West',
  'cafe-mirador-west-patio2': 'Café del Mirador Patio Bistro East',
  'cafe-acantilado-in': 'Chocolatería del Acantilado Indoor Seat',
  'cafe-acantilado-in2': 'Chocolatería del Acantilado Window Bistro',
  'cafe-acantilado-patio1': 'Chocolatería del Acantilado Patio Bistro West',
  'cafe-acantilado-patio2': 'Chocolatería del Acantilado Patio Bistro East',
  'supermarket-grand-bench': 'Supermercado Cempasúchil Bench',
  'meeting-consejo-seat-0-0': 'Casa del Consejo Conference Seat',
  'meeting-consejo-seat-0-1': 'Casa del Consejo Conference Seat',
  'meeting-consejo-seat-1-0': 'Casa del Consejo Conference Seat',
  'meeting-consejo-seat-1-1': 'Casa del Consejo Conference Seat',
  'meeting-consejo-seat-2-0': 'Casa del Consejo Conference Seat',
  'meeting-consejo-seat-2-1': 'Casa del Consejo Conference Seat',
  'cafe-estacion-in': 'Café de la Estación Indoor Seat',
  'cafe-estacion-in2': 'Café de la Estación Window Bistro',
  'cafe-estacion-patio1': 'Café de la Estación Patio Bistro West',
  'cafe-estacion-patio2': 'Café de la Estación Patio Bistro East',
  'meeting-mirador-seat-0-0': 'Sala Mirador Conference Seat',
  'meeting-mirador-seat-0-1': 'Sala Mirador Conference Seat',
  'meeting-mirador-seat-1-0': 'Sala Mirador Conference Seat',
  'meeting-mirador-seat-1-1': 'Sala Mirador Conference Seat',
  'cafe-velas-in': 'Café de las Velas Indoor Seat',
  'cafe-velas-in2': 'Café de las Velas Window Bistro',
  'cafe-velas-patio1': 'Café de las Velas Patio Bistro West',
  'cafe-velas-patio2': 'Café de las Velas Patio Bistro East',
  'cafe-estrella-in': 'Café Estrella Norte Indoor Seat',
  'cafe-estrella-in2': 'Café Estrella Norte Window Bistro',
  'cafe-estrella-patio1': 'Café Estrella Norte Patio Bistro West',
  'cafe-estrella-patio2': 'Café Estrella Norte Patio Bistro East',
  'cafe-estrellas-summit-in': 'Café Mirador de las Estrellas Indoor Seat',
  'cafe-estrellas-summit-in2': 'Café Mirador de las Estrellas Window Bistro',
  'cafe-estrellas-summit-patio1': 'Café Mirador de las Estrellas Patio Bistro West',
  'cafe-estrellas-summit-patio2': 'Café Mirador de las Estrellas Patio Bistro East',
};

export const BENCH_LABEL_EN = {
  'Sit & Gaze Over the 4x City': 'Sit & Gaze Over the City',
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
