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
  'evt-arrival-checkpoint': {
    title: 'Puesto de Llegada',
    detail:
      'Golden lanterns glow above the customs counter inside the Arrival Checkpoint hall to welcome you!',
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
  'evt-belfry-court': {
    title: 'Patio del Campanario',
    detail:
      'Swirling marigold petals welcome you across Belfry Court before the grand portal of Palacio de los Recuerdos!',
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

export const SPOT_EN = {
  'arrival-checkpoint': {
    name: 'Arrival Customs Hall',
    subtitle: 'Arrival Checkpoint · Entry Stamp Desk & Lantern Counter',
    action: 'Stamp Your Land of the Dead Pass',
  },
  'cafe-plaza-terrace': {
    name: 'Café Plaza de los Recuerdos',
    subtitle: 'Open-Air Plaza Bistro & Churros',
    action: 'Sit & Enjoy Plaza Café de Olla',
  },
  'palacio-recuerdos': {
    name: 'Palacio de los Recuerdos',
    subtitle: 'Grand Hall · Ancestor Altar & Portrait Gallery',
    action: 'Light a Remembrance Candle at the Altar',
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

export const ALEBRIJE_EN = {
  'alebrije-plaza-jaguar': {
    name: 'Turquoise Jaguar Guardian',
    lore: 'A winged jaguar alebrije circling above the Plaza of Memories, scattering trails of marigold stardust.',
  },
  'alebrije-station-owl': {
    name: 'Lime-Winged Station Owl',
    lore: 'An owl alebrije gliding above the clock tower of Estación Central, lighting the night for trolley travelers.',
  },
  'alebrije-terrace-hummingbird': {
    name: 'Rose-Gold Hummingbird Spirit',
    lore: 'A swift hummingbird alebrije darting above the western terraces, stirring up swirling marigold breezes.',
  },
  'alebrije-panteon-serpent': {
    name: 'Amethyst Feathered Serpent',
    lore: 'A feathered serpent alebrije undulating gently across the sky above Gran Panteón de las Velas.',
  },
  'alebrije-artistas-dragonfly': {
    name: 'Sunset Dragonfly Muse',
    lore: 'A dragonfly alebrije shimmering over Barrio de los Artistas, dusting the cafés and fountain with glowing inspiration.',
  },
  'alebrije-linternas-moth': {
    name: 'Jade Luna Moth Spirit',
    lore: 'A luna moth alebrije dancing alongside the drifting amber lanterns along Camino de las Linternas.',
  },
  'alebrije-summit-eagle': {
    name: 'Gilded Starlight Eagle',
    lore: 'A golden eagle alebrije soaring over Mirador de las Estrellas, watching over the entire illuminated city.',
  },
  'alebrije-lower-quetzal': {
    name: 'Magenta Quetzal Herald',
    lore: 'A quetzal alebrije swooping between Lower City and the arrival bridge to welcome newly arrived visitors.',
  },
};
