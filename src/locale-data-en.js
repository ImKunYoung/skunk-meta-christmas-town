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
      'Follow the glowing cempasúchil petals north and every plaza will open up with music.',
    ],
    context: {
      repeat: 'Back for another chord, amigo? Keep wandering—every staircase hides a new melody!',
      district:
        'Puente de Flores glows brightest when visitors pause to hear the first guitar notes.',
      discovered:
        'You’ve already found some landmarks! Wait until you hear the mariachi up at Fiesta Plaza.',
      alebrije:
        'Look up! An Alebrije is gliding right over Puente de Flores—watch its neon wings shimmer!',
    },
  },
  'npc-customs': {
    role: 'Arrival Officer',
    lines: [
      'Welcome! Feel free to step inside both Arrival Checkpoint buildings on either side.',
      'Rest at the cafés and benches across the city and enjoy the music!',
      'Your entry stamp never expires here, so take your time exploring every terrace.',
    ],
    context: {
      repeat:
        'Passing through Arrival Checkpoint again? Everything is stamped and cleared for your stroll!',
      district:
        'Here at the gateway beyond Puente de Flores, every bridge and balcony leads deeper into town.',
      discovered:
        'Quite the explorer already! Your travel ledger is filling up with city landmarks.',
      alebrije: 'Even the soaring Alebrije passes inspection above our lantern arches tonight!',
    },
  },
  'npc-bridge-dancer': {
    role: 'Maracas Petal Dancer',
    lines: [
      'The marigold petals are dancing right along with the rhythm!',
      'Shake along with the maracas—every footstep across the bridge keeps the beat alive.',
      'When the evening breeze sweeps in, golden petals spiral all the way into the plaza.',
    ],
    context: {
      repeat: 'You came back for an encore! Tap your feet to the maracas with me!',
      district:
        'Right at the edge of Puente de Flores, the lantern light makes every petal sparkle.',
      discovered:
        'You’ve been dancing all over the district! Every spot you visit adds to the celebration.',
      alebrije: 'Look overhead—an Alebrije is swirling in time with my maracas!',
    },
  },
  'npc-mariachi-1': {
    role: 'Mariachi Guitarist',
    lines: [
      '♪ Remember Me~ Listen to the guitar melody echoing across the plaza!',
      'I’m playing together with the mariachi trumpeter and singer right beside me!',
      'Stand near the central ofrenda and you’ll hear all three parts blend into one warm chord.',
    ],
    context: {
      repeat: 'Back for another verse, friend? Our strings never tire on a night like this!',
      district:
        'Plaza de los Recuerdos was built for acoustics—every archway carries our guitar refrain.',
      discovered:
        'A seasoned traveler! Have you compared our plaza sound with the Fiesta concert stage yet?',
      alebrije: 'Even an Alebrije swoops lower whenever our mariachi trio strikes up a chorus!',
    },
  },
  'npc-mariachi-2': {
    role: 'Mariachi Singer',
    lines: [
      '♪ La la la~ Singing to the radiant night in Plaza de los Recuerdos!',
      'Every lantern around the square glows a little brighter when visitors sing along.',
      'Wait for the trumpet cue—our harmony lifts straight toward the Palacio balconies!',
    ],
    context: {
      repeat: 'Welcome back to the front row! Shall we sing another serenade together?',
      district: 'Nothing matches the golden warmth of Plaza de los Recuerdos at the heart of town.',
      discovered:
        'You’ve visited so many corners of the city—carry our plaza song with you wherever you go!',
      alebrije: 'Did you see that Alebrije glide past? Its wings always shimmer on the high notes!',
    },
  },
  'npc-mariachi-trumpet': {
    role: 'Mariachi Trumpeter',
    lines: [
      '♪ Ta-da-da-daa! Hear the festive trumpet fanfare of our celebration!',
      'Brass carries all the way up to Belfry Walk when the air is crisp and clear.',
      'Stick around for the next chorus—we’re saving our brightest flourish for the plaza crowd!',
    ],
    context: {
      repeat: 'Still craving more brass? Here comes another triumphant fanfare just for you!',
      district: 'Plaza de los Recuerdos rings like an amphitheater whenever I lift this trumpet.',
      discovered:
        'Look at you touring the whole town! A proper trumpet salute to your discoveries!',
      alebrije: 'Whoa—an Alebrije just banked overhead! I’ll play a fanfare to match its flight!',
    },
  },
  'npc-plaza-cafe-barista': {
    role: 'Plaza Café Barista',
    lines: [
      'Welcome to the open-air plaza café! Grab a warm Café de Olla and relax on a bench.',
      'We steep cinnamon and piloncillo slowly so the aroma drifts right across the square.',
      'Pair your cup with a warm churro while the mariachi trio plays nearby.',
    ],
    context: {
      repeat: 'Ready for a refill of Café de Olla? I always keep a fresh clay pot brewing!',
      district:
        'From this Plaza de los Recuerdos terrace, you get front-row views of the music and lanterns.',
      discovered: 'All that landmark exploring works up an appetite—rest your feet right here!',
      alebrije: 'Careful not to spill your coffee while watching that Alebrije soar overhead!',
    },
  },
  'npc-plaza-walker-1': {
    role: 'Plaza Stroller',
    lines: [
      'Sitting on a plaza bench watching the alebrijes glide across the night sky feels like a dream.',
      'I love listening to the fountain murmur between mariachi songs.',
      'Every time I walk a loop around the square, I notice a new Papel Picado banner overhead.',
    ],
    context: {
      repeat: 'Fancy meeting you on another lap around the square! The night air never gets old.',
      district:
        'Plaza de los Recuerdos is my favorite crossroads—every stairway leads somewhere lively.',
      discovered:
        'You’ve been exploring way farther than my usual stroll! Which spot was your favorite?',
      alebrije: 'There goes an Alebrije right above us—see its stardust trail?',
    },
  },
  'npc-plaza-walker-2': {
    role: 'Lantern Street Florist',
    lines: [
      'Freshly picked marigold bouquets! Every shop along this street is open to walk inside.',
      'Cempasúchil petals guide every traveler safely from the bridge to the upper terraces.',
      'Step beneath the hanging lanterns and breathe in the scent of marigolds and cinnamon.',
    ],
    context: {
      repeat: 'Back for another marigold sprig? Tuck one in your lapel for good luck tonight!',
      district:
        'Lantern Street stays golden all evening thanks to the shopfronts and flower stalls.',
      discovered:
        'You’ve already uncovered hidden corners of the city—my petals must be guiding you well!',
      alebrije:
        'An Alebrije just drifted over the lantern roofs—its colors rival my brightest bouquets!',
    },
  },
  'npc-alebrije-guide': {
    role: 'Alebrije Researcher',
    lines: [
      'Have you seen the neon alebrijes soaring overhead? Be sure to visit the Cenote Crystal Cave too!',
      'Each Alebrije follows its own high-altitude loop between the plazas and cliffside overlooks.',
      'I sketch their wing patterns every night—no two spirit guides glow quite the same way.',
    ],
    context: {
      repeat: 'Back to compare field notes? Keep your eyes on the rooftops for sudden swoops!',
      district:
        'Plaza de los Recuerdos is one of the best vantage points for tracking Alebrije flight paths.',
      discovered:
        'Your landmark discoveries match my survey map! Every glowing site seems to attract them.',
      alebrije:
        'Look right now—an Alebrije is passing nearby! Notice how its wingbeats scatter stardust!',
    },
  },
  'npc-palacio-host': {
    role: 'Palace Accordionist',
    lines: [
      'Welcome inside Palacio de los Recuerdos! Rest a while and listen to an accordion waltz.',
      'Candlelight flickers softly across the portrait gallery and grand ofrenda hall.',
      'Climb the side staircases if you’d like a sweeping balcony view over the square.',
    ],
    context: {
      repeat: 'Returning to the hall? Let me play a gentler waltz while you catch your breath.',
      district:
        'Inside Palacio de los Recuerdos, every portrait tells a story remembered with music.',
      discovered:
        'You’ve traveled across the town’s landmarks—this palace honors every memory you gather.',
      alebrije:
        'Even beyond the palace arches, you can spot an Alebrije circling in the night sky!',
    },
  },
  'npc-belfry-stroll': {
    role: 'Belfry Violinist',
    lines: [
      'Nothing beats playing the violin along Belfry Walk while taking in the city lights!',
      'Up here the evening breeze carries the sound of bells and distant mariachi.',
      'Pause by the stone railing—you can trace the whole marigold path back to the bridge.',
    ],
    context: {
      repeat: 'Back along Belfry Walk? My bow still has plenty of moonlight melodies left!',
      district: 'Belfry Walk links the upper palace terraces with panoramic lantern views.',
      discovered:
        'From up here you can probably point out the very landmarks you’ve already discovered!',
      alebrije: 'An Alebrije is gliding at eye level past the belfry—what a sight for a violinist!',
    },
  },
  'npc-lq-merchant': {
    role: 'Lantern Artisan',
    lines: [
      'The fairy lights on every roof and the fountain cafés in both galleries are truly magical!',
      'I hand-fold every Papel Picado and paper lantern in this quarter to match the warm marigold glow.',
      'Wander both the west and east galleries—each fountain has its own cozy café corner.',
    ],
    context: {
      repeat:
        'Stopped by my lantern workshop again? Let me know which roofline glow caught your eye!',
      district: 'Lantern Quarter is the glowing heart between the palace and Crown Overlook.',
      discovered:
        'Exploring so many spots already! You must have seen my lanterns hanging all over town.',
      alebrije:
        'When an Alebrije glides over Lantern Quarter, its neon glow outshines even my best lamps!',
    },
  },
  'npc-gallery-cafe-w': {
    role: 'West Gallery Chocolatier',
    lines: [
      'Fresh churros and rich Mexican hot chocolate are ready! Pull up a chair by the fountain.',
      'We dust every churro with cinnamon sugar the moment it leaves the kettle.',
      'The sound of the west fountain pairs wonderfully with a steaming mug of cocoa.',
    ],
    context: {
      repeat:
        'Craving another round of hot chocolate and churros? Your fountain-side seat is waiting!',
      district:
        'West Gallery stays cozy and aromatic all night long—just follow the cinnamon breeze.',
      discovered:
        'You’ve earned a sweet treat after discovering so many sights across the district!',
      alebrije:
        'Look past the west arches—an Alebrije is soaring right above our fountain courtyard!',
    },
  },
  'npc-gallery-cafe-e': {
    role: 'East Gallery Café Host',
    lines: [
      'Welcome to Café de las Luces on East Gallery! Unwind beside the glowing pink fountain.',
      'Our cinnamon espresso keeps night owls energized for the climb to Crown Overlook.',
      'Sit under the string lights and watch the reflection of Papel Picado shimmer in the water.',
    ],
    context: {
      repeat: 'Welcome back to Café de las Luces! Same cinnamon espresso by the pink fountain?',
      district:
        'East Gallery offers the calmest starlit terrace before heading toward Estación Central.',
      discovered: 'Sounds like you’ve been charting the whole town—take a breather at our terrace!',
      alebrije:
        'See that shimmer above the fountain? An Alebrije is gliding right over East Gallery!',
    },
  },
  'npc-crown-musician': {
    role: 'Crown Overlook Guitarist',
    lines: [
      'A starlit serenade for you from Crown Overlook, where lanterns meet the night sky!',
      'Up on this terrace, guitar harmonics drift all the way out toward the cliffside.',
      'Stay a moment by the railing and watch the cable cars glide past the glowing towers.',
    ],
    context: {
      repeat: 'Back at Crown Overlook for another song? The view looks even finer the second time!',
      district:
        'Crown Overlook sits right where the skybridges, cable cars, and upper plazas converge.',
      discovered:
        'You’ve seen so much of the city already—now enjoy the skyline from Crown Overlook!',
      alebrije: 'Look up! An Alebrije is sweeping right past Crown Overlook in a shower of sparks!',
    },
  },
  'npc-crown-guide': {
    role: 'Cable Car Attendant',
    lines: [
      'You can board the sky cable car (Teleférico) right here at the west platform!',
      'Cross the south skybridge to head straight to the Cenote Crystal Cave!',
      'The Teleférico climbs all the way to Mirador de las Estrellas for the highest view in town.',
    ],
    context: {
      repeat: 'Ready for another sky ride? The Teleférico cabins run on a steady, scenic loop!',
      district:
        'Crown Overlook is our central sky-transit hub—every major vista connects from here.',
      discovered:
        'Impressive travel log! Hop aboard the Teleférico to reach the summit landmarks next.',
      alebrije: 'Watch out the platform—an Alebrije is flying alongside the Teleférico cables!',
    },
  },
  'npc-conductor': {
    role: 'Central Station Conductor',
    lines: [
      '¡Todos a bordo! Press E on the platform to board the red trolley!',
      'Head up the north skywalk to reach East Rest Lounge directly!',
      'Our loop links Estación Central, Estación Oeste, and Estación Norte without a single detour.',
    ],
    context: {
      repeat: 'All aboard again! You’re practically a regular on the red trolley line now.',
      district:
        'Estación Central hums day and night—listen for the brass bell before each departure!',
      discovered:
        'You’ve been covering serious ground! Let the trolley carry you to the farthest stations.',
      alebrije: 'Even an Alebrije swoops past the Estación Central clock tower to greet the train!',
    },
  },
  'npc-station-commuter-1': {
    role: 'Central Station Passenger',
    lines: [
      'The checkered marble concourse and violet glass dome feel straight out of a film!',
      'I always arrive a few minutes early just to listen to the station musicians under the clock.',
      'Even if you miss one trolley, another glides around the bend in no time.',
    ],
    context: {
      repeat: 'Waiting for the next trolley too? This concourse is too gorgeous to rush through.',
      district: 'Estación Central is the grandest crossroads in the eastern quarter.',
      discovered: 'You’ve visited more stops than I have! Any hidden cafés I should ride to next?',
      alebrije: 'Look through the violet dome—an Alebrije is circling right above the station!',
    },
  },
  'npc-station-commuter-2': {
    role: 'Trolley Traveler',
    lines: [
      'I love sitting at the east platform espresso tables watching the trolleys glide in.',
      'Riding the full loop once gives you the best mental map of every neighborhood.',
      'The rhythmic clatter of the wheels feels like another instrument in the city’s orchestra.',
    ],
    context: {
      repeat: 'Back on the platform? Save me a window seat on the next red trolley!',
      district:
        'From Estación Central, you can reach the northern sanctuary or western market effortlessly.',
      discovered: 'Sounds like you’ve been collecting landmarks at every stop along the route!',
      alebrije:
        'An Alebrije just darted above the trolley tracks—beats any commuter view I’ve ever seen!',
    },
  },
  'npc-station-violinist': {
    role: 'Station Violinist',
    lines: [
      '♪ A violin echoing beneath the Central Station clock bridge is pure enchantment!',
      'The vaulted glass dome gives every sustained note a warm, concert-hall shimmer.',
      'Travelers slow their footsteps whenever my bow catches the golden lamplight.',
    ],
    context: {
      repeat:
        'Back to hear another phrase under the clock bridge? Let me play my favorite nocturne.',
      district: 'Estación Central has the finest natural reverb in the entire eastern district.',
      discovered: 'A true wanderer returns! May this melody accompany you to the next landmark.',
      alebrije: 'Look above the glass arches—an Alebrije is gliding right in time with my vibrato!',
    },
  },
  'npc-station-accordion': {
    role: 'Concourse Accordionist',
    lines: [
      '♪ Playing a lively accordion march to welcome every arriving train!',
      'Nothing lifts a traveler’s spirits faster than a brisk polka echoing across marble tiles.',
      'Step onto the platform with a spring in your step—adventure is one trolley bell away!',
    ],
    context: {
      repeat: 'Returning for another cheerful march? My bellows are warmed up and ready!',
      district:
        'Estación Central feels like a grand festival hall whenever the trains roll through.',
      discovered: 'You’ve been exploring far and wide—here’s a celebratory march for your journey!',
      alebrije:
        'Haha, look up! An Alebrije is banking over the station dome to the beat of my accordion!',
    },
  },
  'npc-super-cashier': {
    role: 'Supermarket Manager',
    lines: [
      'Welcome to Supermercado Cempasúchil! We’re stocked with warm Pan de Muerto and fresh fruit!',
      'Every aisle is stacked with marigolds, candles, and spices straight from the neighborhood ovens.',
      'Feel free to sample a slice of Pan de Muerto at the counter before heading back out!',
    ],
    context: {
      repeat: 'Welcome back to Supermercado Cempasúchil! Need another basket of Pan de Muerto?',
      district:
        'Our central market keeps the lower plazas supplied with candles, flowers, and fresh bread.',
      discovered:
        'You’ve been sightseeing all across town—fuel up with some sweet fruit and bread!',
      alebrije:
        'Did you see that Alebrije flying outside? Even spirit guides love the scent of our bakery!',
    },
  },
  'npc-super-shopper-1': {
    role: 'Local Shopper',
    lines: [
      'Picking out marigolds and candles for the ofrenda! The wide aisles make shopping a breeze.',
      'The Pan de Muerto here still smells warm from the oven—impossible to walk past without grabbing one.',
      'After checkout, I’m taking the east walkway straight toward Estación Central.',
    ],
    context: {
      repeat: 'Running into you in the aisles again! Don’t forget to grab extra marigolds.',
      district:
        'Supermercado Cempasúchil is right in the lively lower hub beneath the main plazas.',
      discovered:
        'You’ve been all over the map! Let me know if you spotted any rare candle stalls.',
      alebrije: 'Just outside the market entrance, an Alebrije glided right over the fruit crates!',
    },
  },
  'npc-west-super-clerk': {
    role: 'West Market Clerk',
    lines: [
      'Welcome to Mercado Express in the west district! The east ramp now connects straight to the west trolley station!',
      'We keep fresh Pan de Muerto, citrus, and marigold bundles stocked for cliffside travelers.',
      'Stop by Panadería Abuelita right nearby if you want cocoa to go with your snacks!',
    ],
    context: {
      repeat: 'Back at Mercado Express? Always happy to see a familiar face in the west quarter!',
      district:
        'Our west market sits right between Panadería Abuelita and the Estación Oeste ramp.',
      discovered:
        'You’ve explored plenty of landmarks already—grab a quick provision before the cliff climb!',
      alebrije: 'Peek outside the awning—an Alebrije is cruising over the west district rooftops!',
    },
  },
  'npc-meeting-host': {
    role: 'City Planning Facilitator',
    lines: [
      'Welcome to the Casa del Consejo conference hall! Take a seat around the meeting table.',
      'Press E to flip slides on the big presentation screen and hold a voice-chat meeting!',
      'We mapped every bridge, ramp, and skywalk right here on these very slides.',
    ],
    context: {
      repeat: 'Back at Casa del Consejo? Pull up a chair and flip through the next slide deck!',
      district: 'Casa del Consejo anchors the lower east plaza right beside the central market.',
      discovered: 'You’ve already field-tested the landmarks we designed on these blueprints!',
      alebrije:
        'Even an Alebrije occasionally glides past the hall’s skylights during our sessions!',
    },
  },
  'npc-meeting-member': {
    role: 'Festival Director',
    lines: [
      'Today’s agenda was linking every walkway and filling the whole city with music and cafés!',
      'We wanted visitors to wander from Puente de Flores to Mirador de las Estrellas without a dead end.',
      'Every firework, lantern arch, and mariachi corner was planned right at this table.',
    ],
    context: {
      repeat:
        'Checking back in on festival planning? Tonight’s celebration is running right on schedule!',
      district:
        'Here in Casa del Consejo, we coordinate every street event across all four quarters.',
      discovered:
        'Hearing that you’ve discovered our city spots is the best review a festival director could ask for!',
      alebrije:
        'We didn’t even have to schedule the Alebrije flyover—they just love our lantern routes!',
    },
  },
  'npc-sky-meeting-host': {
    role: 'Sky Conference Host',
    lines: [
      'Welcome to the scenic Sala Mirador sky conference room! You can hop on the cable car right outside.',
      'Our glass-framed terrace turns every slide presentation into a panoramic night-sky gathering.',
      'Step out to the east cliff overlook afterward—the entire city sparkles below.',
    ],
    context: {
      repeat: 'Welcome back to Sala Mirador! Ready for another sky-high briefing?',
      district: 'Sala Mirador perches above the eastern cliffs right beside East Overlook Station.',
      discovered:
        'From this altitude you can spot almost every landmark you’ve already discovered!',
      alebrije:
        'Look right past the terrace railing—an Alebrije is soaring at our exact elevation!',
    },
  },
  'npc-cafe-marigold': {
    role: 'Café Marigold Barista',
    lines: [
      'Welcome to Café Marigold! Would you like a cinnamon-spiced cup of Café de Olla?',
      'We bake fresh Pan de Muerto every hour so the terrace always smells like a celebration.',
      'Grab a patio table and let the gentle bolero guitar unwind your evening.',
    ],
    context: {
      repeat: 'Back at Café Marigold so soon? Your usual spiced Café de Olla is coming right up!',
      district:
        'Café Marigold is the coziest stop on the western promenade overlooking the lower streets.',
      discovered:
        'After discovering so many city spots, you deserve a quiet cup on our marigold terrace.',
      alebrije: 'Look up past the pergola—an Alebrije is drifting right over Café Marigold!',
    },
  },
  'npc-cafe-marigold-gtr': {
    role: 'Café Marigold Guitarist',
    lines: [
      '♪ Sip a warm coffee and enjoy a gentle bolero guitar melody.',
      'Soft nylon strings sound best beside clinking ceramic mugs and flickering candle jars.',
      'Take a seat on the terrace—I’ll play a slow sunset chord progression for you.',
    ],
    context: {
      repeat: 'Returning for another bolero? Sit back and let the strings carry the evening.',
      district: 'Here on the Café Marigold terrace, the lantern light softens every note I play.',
      discovered:
        'You’ve wandered far tonight—let this gentle melody be a rest stop between discoveries.',
      alebrije: 'An Alebrije just floated overhead—its neon wings match the rhythm of my bolero!',
    },
  },
  'npc-cafe-estacion': {
    role: 'Station Café Barista',
    lines: [
      'How about a hot espresso before your train? The pergola terrace view is unbeatable!',
      'We pour Café de Olla and espresso fast enough that you’ll never miss the trolley bell.',
      'Watch the glowing tracks curve past the eastern skyline while you sip.',
    ],
    context: {
      repeat: 'Back for another quick espresso before boarding? I’ve got the kettle steaming!',
      district: 'Our Estación Central terrace overlooks the busiest tracks and eastern skyline.',
      discovered: 'A busy traveler! Recharge with a warm cup before your next landmark stop.',
      alebrije: 'Look over the pergola—an Alebrije is racing the trolley along the skyline!',
    },
  },
  'npc-cafe-abuelita': {
    role: 'Bakery Grandmother',
    lines: [
      'Welcome, dear! Have some warm Pan de Muerto and cocoa, then rest on the flower gazebo bench.',
      'No one leaves Panadería Abuelita hungry—take a sweet roll for the road too!',
      'Listen to the fountain in our courtyard while the cinnamon bread cools on the sill.',
    ],
    context: {
      repeat:
        'Back to see your Abuelita already? Come sit—I saved the warmest Pan de Muerto for you!',
      district:
        'Plaza Abuelita is the heart of the west quarter, full of ovens, guitars, and kind neighbors.',
      discovered:
        'My, look how many places you’ve discovered! Still, always come back for warm cocoa.',
      alebrije: 'Oh, look up, dear! A bright Alebrije is circling right above our flower gazebo!',
    },
  },
  'npc-cafe-mirador': {
    role: 'Cliffside Café Host',
    lines: [
      'Welcome to Café del Mirador on the west cliff! The north ridge path now connects straight to the Artist Quarter!',
      'Sip a steaming Café de Olla while watching the lantern lights ripple down the canyon.',
      'The sunset breeze along this western rim carries music all the way from the plaza.',
    ],
    context: {
      repeat:
        'Back for another cliffside view? The night sky over the west canyon never disappoints.',
      district:
        'Café del Mirador crowns the western cliff path linking the market to the Artist Quarter.',
      discovered:
        'You’ve charted quite a route already—pause here and admire how far you’ve climbed!',
      alebrije: 'An Alebrije just soared right up from the canyon beneath Café del Mirador!',
    },
  },
  'npc-cafe-acantilado': {
    role: 'Cliff Chocolatier',
    lines: [
      'Welcome to Chocolatería del Acantilado! Warm up with a rich cup of Mexican hot chocolate.',
      'We whisk dark cocoa with a hint of chili and cinnamon until it foams like clouds.',
      'Step out to the cliff gazebo with your mug—the starlight feels close enough to touch.',
    ],
    context: {
      repeat:
        'Back for a second mug of spiced hot chocolate? That cliff breeze makes it irresistible!',
      district:
        'Chocolatería del Acantilado perches high on the northwest ridge on the way to the artists’ square.',
      discovered:
        'Look at all the spots you’ve discovered—treat yourself to our richest cocoa blend!',
      alebrije:
        'Look out over the cliff edge—an Alebrije is gliding right through the canyon breeze!',
    },
  },
  'npc-cafe-estrella': {
    role: 'Starlight Café Barista',
    lines: [
      'Welcome to Café Estrella in the northern Artist Quarter! Rest by the fountain gazebo before climbing to the summit.',
      'Painters and violinists gather here every night over cups of spiced Café de Olla.',
      'Take the upper stairways north whenever you’re ready to ascend to Mirador de las Estrellas.',
    ],
    context: {
      repeat: 'Back under the stars at Café Estrella? Pull up a chair beside the fountain!',
      district: 'The northern Artist Quarter glows with studio lanterns, music, and warm coffee.',
      discovered:
        'You’ve already discovered so many landmarks—the summit observatory is just ahead!',
      alebrije:
        'Look above the fountain gazebo—an Alebrije is painting streaks of light across the sky!',
    },
  },
  'npc-cafe-velas': {
    role: 'Candle Sanctuary Café Host',
    lines: [
      'Welcome to Café de las Velas, aglow with hundreds of candles. Warm your spirit with herbal tea.',
      'Our quiet terrace looks out over the golden candlelight of Gran Panteón.',
      'Breathe deeply—chamomile, marigolds, and warm beeswax fill the evening air here.',
    ],
    context: {
      repeat:
        'Returning to our quiet candlelit terrace? I’ll steep another warm pot of herbal tea.',
      district:
        'Café de las Velas sits peacefully right beside the glowing avenues of Gran Panteón.',
      discovered:
        'After touring the lively plazas, this sanctuary café is the gentlest place to reflect.',
      alebrije:
        'Even an Alebrije glides softly when it passes over the candlelight of Café de las Velas.',
    },
  },
  'npc-cafe-summit': {
    role: 'Summit Café Host',
    lines: [
      'You made it to the highest café in the city! Care for coffee beneath the Milky Way?',
      'From up here, every lantern street below looks like a river of liquid gold.',
      'Warm your hands on a Café de Olla before setting off the summit fireworks!',
    ],
    context: {
      repeat: 'Back at the top of the world! Nothing beats a second cup beneath the Milky Way.',
      district:
        'Mirador de las Estrellas is the crowning peak above every plaza, bridge, and cliff.',
      discovered:
        'What a journey—you’ve discovered landmarks all the way from the bridge to the stars!',
      alebrije:
        'Look how close that Alebrije is flying—up at the summit, you practically share the sky!',
    },
  },
  'npc-panteon-keeper': {
    role: 'Candle Sanctuary Keeper',
    lines: [
      'This is Gran Panteón, lit by hundreds of candles. Step inside the mausoleum to light one in remembrance.',
      'Every flame here represents a story, a song, and someone cherished across generations.',
      'Walk the garden benches slowly—the golden glow brings calm to even the busiest night.',
    ],
    context: {
      repeat: 'Welcome back to Gran Panteón. The candles burn steadily whenever you wish to pause.',
      district:
        'Gran Panteón crowns the northern ridge with quiet candlelight and tender violin music.',
      discovered:
        'You’ve walked far across the city—lighting a candle here honors every memory along your path.',
      alebrije:
        'Look upward—an Alebrije is keeping quiet watch over the golden domes of Gran Panteón.',
    },
  },
  'npc-panteon-violin': {
    role: 'Sanctuary Violinist',
    lines: [
      '♪ Playing a tender violin serenade in memory of everyone we love.',
      'Between the candle flames, even the softest violin note carries across the sanctuary garden.',
      'Pause on a bench nearby and let the melody wrap around you like candlelight.',
    ],
    context: {
      repeat: 'Thank you for returning to listen. I’ll play another gentle phrase for you.',
      district: 'Here in Gran Panteón, music softens into a luminous tribute under the stars.',
      discovered:
        'You’ve seen the city’s joyful squares—now rest a moment in this peaceful sanctuary.',
      alebrije:
        'See that glowing Alebrije above the mausoleum? Its stardust drifts down like candle sparks.',
    },
  },
  'npc-panteon-visitor': {
    role: 'Sanctuary Visitor',
    lines: [
      'The warm golden candlelight inside the mausoleum brings such peace.',
      'I brought a fresh marigold blossom to place beside the altar.',
      'Listening to the sanctuary violin while the candles flicker makes time stand still.',
    ],
    context: {
      repeat: 'We meet again in this quiet garden. Isn’t the candlelight even warmer up close?',
      district:
        'Gran Panteón feels worlds away from the bustling plazas, yet just a short walk north.',
      discovered:
        'You’ve been exploring so many landmarks! I’m glad you found your way to this peaceful spot too.',
      alebrije: 'Look up between the cypress lanterns—an Alebrije is gliding silently overhead!',
    },
  },
  'npc-fiesta-star': {
    role: 'Fiesta Lead Vocal & Guitar',
    lines: [
      '¡Viva la Música! Welcome to the live mariachi stage at the northeast Fiesta Plaza!',
      'Step up to the stage spotlight to launch an encore and burst fireworks across the sky!',
      'Our whole band plays at full volume so every café table around Plaza de la Música can dance!',
    ],
    context: {
      repeat: 'Back for an encore?! Let’s turn the volume up and light up Plaza de la Música!',
      district:
        'Plaza de la Música is the loudest, brightest stage in the entire northeast quarter!',
      discovered:
        'A true VIP traveler! You’ve toured the city—now celebrate with our grand mariachi finale!',
      alebrije: 'Look above the stage lights—an Alebrije is swooping right into our spotlight!',
    },
  },
  'npc-fiesta-trumpet': {
    role: 'Fiesta Trumpeter',
    lines: [
      '♪ A dazzling mariachi trumpet solo! You can hear us clearly from the cantina patio out front!',
      'Wait for the fireworks—my high notes always race the golden sparks into the night!',
      'Grab a bench in front of the stage and clap along with the brass section!',
    ],
    context: {
      repeat: 'Ready for another blazing solo? Hold onto your hat—this one’s even higher!',
      district: 'Plaza de la Música echoes with trumpet fanfares all the way to Estación Norte!',
      discovered:
        'You’ve explored half the city—let our brass section give your journey a grand salute!',
      alebrije:
        'Check the sky above the stage—an Alebrije is diving straight through our trumpet echoes!',
    },
  },
  'npc-fiesta-accordion': {
    role: 'Fiesta Accordionist',
    lines: [
      '♪ Let yourself move to the festive Mexican rhythm!',
      'Between the trumpet and guitar, the accordion keeps every foot in Fiesta Plaza tapping.',
      'Don’t be shy—dance right in front of the lanterns whenever the chorus drops!',
    ],
    context: {
      repeat: 'Back on the dance floor already? I knew this rhythm would pull you right back!',
      district: 'Here in Plaza de la Música, the festival never slows down for a single second.',
      discovered:
        'All that exploring proves you’ve got stamina—now save some energy for our finale!',
      alebrije: 'Even an Alebrije is bobbing its wings to our Fiesta accordion groove!',
    },
  },
  'npc-fiesta-dancer': {
    role: 'Festival Maracas Dancer',
    lines: [
      'Lively music and fireworks! Every moment in this city is a celebration!',
      'Follow the maracas beat and spin beneath the Papel Picado banners!',
      'Grab a drink at the cantina terrace if you need a breather between songs!',
    ],
    context: {
      repeat: 'Round two on the dance floor! Let’s shake those maracas even faster!',
      district:
        'Plaza de la Música shines brightest when visitors gather around the stage together.',
      discovered:
        'You’ve been everywhere tonight—this fiesta is the perfect way to celebrate your discoveries!',
      alebrije: 'Look up! An Alebrije is dancing across the sky right above the fireworks!',
    },
  },
  'npc-cenote-explorer': {
    role: 'Crystal Cave Explorer',
    lines: [
      'Can you hear the turquoise crystals in the Cenote cave resonating like a mystical harp?',
      'Step right up to the glowing formations to chime the crystal cavern!',
      'The cool turquoise shimmer down here is a breathtaking contrast to the golden plazas above.',
    ],
    context: {
      repeat:
        'Drawn back to the Cenote crystals? Their turquoise hum has a way of calling explorers back.',
      district:
        'The Cenote Crystal Cave hides right beneath the western skybridge from Crown Overlook.',
      discovered:
        'A dedicated explorer! Finding the Cenote is one of the town’s most magical discoveries.',
      alebrije:
        'Even above the cave entrance, an Alebrije loves hovering near the crystal resonance!',
    },
  },
  'npc-gym-coach': {
    role: 'Outdoor Fitness Coach',
    lines: [
      'Strong bones keep you dancing all night! Take the north ramp up to reach the Marigold Vault Tunnel!',
      'Knock out a quick set here at Plaza Fit before climbing all those cliffside staircases!',
      'Good posture, deep breath, and keep those calavera joints moving to the mariachi beat!',
    ],
    context: {
      repeat:
        'Back for another set?! That’s the spirit—one more rep and you’ll sprint up to the summit!',
      district:
        'Plaza Fit sits right along the east terrace between Estación Central and the Marigold Tunnel.',
      discovered:
        'Look at all the ground you’ve covered—your landmark tour counts as serious cardio!',
      alebrije:
        'Check out that Alebrije overhead—now THAT is what I call upper-body wing strength!',
    },
  },
  'npc-summit-stargazer': {
    role: 'Summit Astronomer',
    lines: [
      'You reached Mirador de las Estrellas! Take in the Milky Way from the summit café!',
      'You can also ride the cable car back down to Crown Overlook!',
      'Trigger the summit finale whenever you’re ready to paint the constellations with fireworks.',
    ],
    context: {
      repeat:
        'Back at the observatory dome? The constellations look even clearer once your eyes adjust.',
      district:
        'Mirador de las Estrellas is the highest overlook in town—every glowing district spreads out below.',
      discovered:
        'You’ve mapped landmarks across the whole city; now let’s map the stars above it!',
      alebrije:
        'Look right beside the observatory—an Alebrije is gliding right across the Milky Way!',
    },
  },
  'npc-north-station': {
    role: 'North Station Attendant',
    lines: [
      'Welcome to Estación Norte! A trolley is arriving soon—press E to hop aboard!',
      'From here it’s just a short stroll east to Fiesta Plaza or west to Gran Panteón.',
      'Check the platform signs anytime you want a fast loop back toward Estación Central.',
    ],
    context: {
      repeat:
        'Back at Estación Norte? The next red trolley is rounding the bend right on schedule!',
      district:
        'Estación Norte connects the peaceful northern sanctuary with the lively Fiesta music stage.',
      discovered:
        'Quite the itinerary you’ve built! Our north platform puts the summit and fiesta within reach.',
      alebrije:
        'Look above the station canopy—an Alebrije is gliding straight toward Fiesta Plaza!',
    },
  },
  'npc-west-station': {
    role: 'West Station Attendant',
    lines: [
      'Welcome to Estación Oeste! The north ramp links directly to the west market!',
      'Wait on the platform to catch the red trolley east toward Estación Central.',
      'You can smell Panadería Abuelita’s cinnamon ovens right from this boarding platform!',
    ],
    context: {
      repeat: 'Catching another ride from Estación Oeste? Step right up when the bell rings!',
      district:
        'Estación Oeste links the cozy west bakeries and markets to the citywide trolley loop.',
      discovered:
        'You’ve been uncovering spots all over town—take the west ramp for cliffside vistas next!',
      alebrije: 'Look past the platform lanterns—an Alebrije is banking over the western cliffs!',
    },
  },
  'npc-east-station': {
    role: 'East Station Attendant',
    lines: [
      'Welcome to the East Overlook Station! The sky conference room and cliffside alley are right next door.',
      'Step out to the railing for a sweeping panorama of Estación Central’s glass dome below.',
      'The eastern walkways connect smoothly to both the sky lounge and the Teleférico.',
    ],
    context: {
      repeat:
        'Returning to East Overlook Station? The cliffside breeze is extra refreshing tonight.',
      district:
        'East Overlook Station bridges the upper sky lounge, Sala Mirador, and eastern cliff paths.',
      discovered:
        'You’ve discovered so many corners of the city—this eastern perch gives you a view of them all!',
      alebrije: 'Look out over the eastern ridge—an Alebrije is soaring right past our station!',
    },
  },
  'npc-alley-w1': {
    role: 'Guitar Alley Musician',
    lines: [
      'Improvising a tune along the cobblestone twists of Guitar Alley!',
      'Every wooden doorway in Mercado de Guitarras echoes back a different warm chord.',
      'Follow the glowing marigold garlands west and you’ll reach Panadería Abuelita.',
    ],
    context: {
      repeat: 'Back in Guitar Alley? Let me improvise a brand-new riff just for your return!',
      district:
        'Guitar Alley winds between the lantern plazas and the artisan workshops of the west.',
      discovered:
        'You’ve got an explorer’s ear! Have you played the golden guitar at Mercado de Guitarras yet?',
      alebrije: 'Look between the crooked rooftops—an Alebrije just flashed past Guitar Alley!',
    },
  },
  'npc-alley-e1': {
    role: 'Strolling Painter',
    lines: [
      'Aren’t the colors of this city as vivid as a dream?',
      'Magenta bougainvillea, marigold gold, and violet moonlight—my palette can barely keep up!',
      'Every alley corner looks like a postcard waiting to be framed.',
    ],
    context: {
      repeat: 'Crossing paths again! I’ve already added two new lantern rooftops to my sketchbook.',
      district:
        'These eastern alleys glow with warm ochre walls and violet shadows from the station dome.',
      discovered:
        'You’ve visited so many picturesque spots—no wonder you’re glowing with inspiration!',
      alebrije:
        'Quick, look up! An Alebrije’s neon stripes are the brightest pigment in the whole night sky!',
    },
  },
  'npc-lower-stroll-1': {
    role: 'Lower Gallery Trumpeter',
    lines: [
      'Follow the west corridor to reach Panadería Abuelita and the west market!',
      'My trumpet echoes right through these stone arches—makes every shortcut feel like a parade!',
      'Keep an eye out for hidden benches tucked beneath the lower lantern balconies.',
    ],
    context: {
      repeat:
        'Passing through the west corridor again? Here’s a quick trumpet riff to speed your steps!',
      district:
        'The lower west corridor is the quickest lantern-lit passage toward the bakeries and market.',
      discovered:
        'You know these lower routes like a local now—keep discovering what’s around the next arch!',
      alebrije:
        'Look up through the open courtyard—an Alebrije is swooping above the lower galleries!',
    },
  },
  'npc-lower-stroll-2': {
    role: 'Lower Gallery Merchant',
    lines: [
      'From the east corridor you can walk right up the Central Station ramp or toward the northern sanctuary!',
      'Travelers pass through here all night carrying fresh Pan de Muerto and marigold bundles.',
      'If you hear train bells echoing ahead, you’re only steps from Estación Central.',
    ],
    context: {
      repeat: 'Back along the east corridor? Every road down here leads to music or a warm café!',
      district: 'Our lower east gallery connects the central market directly to the transit ramps.',
      discovered:
        'You’ve explored so many districts already—this corridor is the best hub between them!',
      alebrije:
        'Catch a glimpse above the eastern arches—an Alebrije is streaking past the skyline!',
    },
  },
  'npc-panteon-bridge': {
    role: 'Candle Hill Guitarist',
    lines: [
      'Just over this candlelit hill lie the golden mausoleum sanctuary and Café de las Velas!',
      'I strum softer chords here to welcome travelers stepping from the plazas into the quiet ridge.',
      'Pause on the crest and look back—the entire lower city twinkles like a sea of marigolds.',
    ],
    context: {
      repeat: 'Climbing Candle Hill again? Let my guitar light your steps toward the sanctuary.',
      district:
        'Candle Hill is the glowing threshold between Crown Overlook and peaceful Gran Panteón.',
      discovered:
        'You’ve discovered so much down in the plazas—wait until you see the candles ahead!',
      alebrije:
        'Look up over the hill crest—an Alebrije is gliding silently above the candle path!',
    },
  },
  'npc-artist-stroll': {
    role: 'Artist Quarter Violinist',
    lines: [
      'In the northwest Artist Quarter, every winding alley hides music and a festive surprise!',
      'Follow the painted murals and hanging Papel Picado straight toward Café Estrella.',
      'My violin loves the stone courtyards here—every turn sends back a bright harmony.',
    ],
    context: {
      repeat:
        'Wandering the Artist Quarter again? Let’s see what new melody waits around the next bend!',
      district:
        'The northwest Artist Quarter blends cliffside views, starlight cafés, and lively street art.',
      discovered:
        'A true patron of the arts—you’ve already discovered so many landmarks across town!',
      alebrije:
        'Look above the studio roofs—an Alebrije is posing like a living masterpiece in the sky!',
    },
  },
  'npc-balcony-musician': {
    role: 'Skybridge Serenader',
    lines: [
      'Serenading the night from the Lantern Skybridge overlooking Marigold Bridge!',
      'From up here you can watch every new visitor cross Puente de Flores in a trail of petals.',
      'Lean by the lantern rail and listen—the bridge music and plaza mariachi blend right beneath us.',
    ],
    context: {
      repeat:
        'Back up on the Lantern Skybridge? Pull up beside the rail for another twilight serenade!',
      district:
        'Lantern Skybridge frames the finest elevated view of Puente de Flores and the arrival plaza.',
      discovered:
        'After exploring so far across the city, doesn’t Puente de Flores look magical from up here?',
      alebrije: 'Look right above the skybridge—an Alebrije is gliding across the moonlit bridge!',
    },
  },
  'npc-plaza-abuelita-musician': {
    role: 'Plaza Abuelita Guitarist',
    lines: [
      'Welcome to Plaza Abuelita, where fountain ripples and guitar chords drift together!',
      'Take a slow stroll and breathe in the warm Pan de Muerto aroma from the bakery.',
      'Sit by the flower gazebo whenever you want an acoustic serenade in the courtyard.',
    ],
    context: {
      repeat: 'Back by the fountain? Stay for another warm bolero chord in Plaza Abuelita!',
      district: 'Plaza Abuelita is the coziest outdoor courtyard in the western Lower City.',
      discovered:
        'You have uncovered so many corners of town—glad you paused here by the fountain!',
      alebrije: 'Look up above the bakery dome—an Alebrije is shimmering in the twilight!',
    },
  },
  'npc-plaza-mercado-vendor': {
    role: 'West Market Plaza Florist',
    lines: [
      'Come see our fresh marigold bouquets right out on the Plaza Mercado Oeste deck!',
      'Mercado Express is right behind me, and the east ramp leads straight up to West Station.',
      'Golden cempasúchil petals keep this night market glowing from dusk until dawn.',
    ],
    context: {
      repeat: 'Back for another marigold bundle? I saved the brightest blooms just for you!',
      district:
        'Plaza Mercado Oeste links the bustling Lower City market avenues to the western cliffs.',
      discovered: 'Look at your exploration ledger—you have wandered far beyond the main square!',
      alebrije: 'Even the neon Alebrije circles low over our marigold stalls tonight!',
    },
  },
  'npc-plaza-super-musician': {
    role: 'Supermarket Plaza Accordionist',
    lines: [
      '♪ Pause after shopping and enjoy a lively accordion waltz in Plaza Supermercado!',
      'Rest on the courtyard benches and watch the lantern lights stretch toward Casa del Consejo.',
      'Every grocery basket feels lighter when an accordion melody bounces across the plaza.',
    ],
    context: {
      repeat: 'Ready for a second dance? My accordion never runs out of festive tunes!',
      district:
        'Plaza Supermercado opens right off the East Lower City spine with plenty of room to stroll.',
      discovered:
        'What a seasoned traveler! Have you climbed the east hillside stairs behind the plaza yet?',
      alebrije: 'An Alebrije just swept across the supermarket arches in time with my waltz!',
    },
  },
  'npc-plaza-consejo-guide': {
    role: 'Council Plaza Trumpeter',
    lines: [
      '♪ Ta-da! Welcome to the fountain garden outside Casa del Consejo with a trumpet fanfare!',
      'Relax in the flower gazebos out here before heading north toward Estación Central.',
      'My brass notes echo off the council façade and invite everyone into the courtyard.',
    ],
    context: {
      repeat: 'Back for another brass salute? The council fountain garden is always open!',
      district:
        'Plaza del Consejo frames the grand conference hall with glowing aqua fountains and gazebos.',
      discovered:
        'You have charted so many landmarks—the city council would be proud of your journey!',
      alebrije: 'Look overhead—an Alebrije is answering my trumpet call above the council roof!',
    },
  },
  'npc-hill-w-south-t2': {
    role: 'South West Hills Violinist',
    lines: [
      '♪ You climbed the West Hills switchback stairs! Look how the Lower City sparkles below.',
      'Take a seat on the overlook bench beside me and let the violin serenade carry you.',
      'Every single terrace house up here has an open door waiting for curious visitors.',
    ],
    context: {
      repeat:
        'Climbed back up for another violin piece? The breeze on Terrace 2 is lovely tonight!',
      district:
        'West Hills Terrace 2 offers a peaceful perch right above the southern lantern causeways.',
      discovered:
        'An explorer who actually climbs the hills! Your journal must be full of hidden gems.',
      alebrije: 'Watch the valley—an Alebrije is gliding right past our hillside terrace!',
    },
  },
  'npc-hill-w-mid-t3': {
    role: 'West Mid-Hill Lantern Keeper',
    lines: [
      'I tend the terrace lanterns on the outer West Hills so they shine all night long.',
      'From this overlook bench you can spot Plaza Abuelita and the winding western alleys below.',
      'Climbing halfway up the hill rewards you with cool night air and quiet lantern light.',
    ],
    context: {
      repeat: 'Checking on the hillside lanterns with me again? Every wick is burning bright!',
      district:
        'Outer West Hills Terrace 3 overlooks the winding alleys leading to the western cafés.',
      discovered: 'Few travelers venture this far west and high—you have a true explorer’s spirit!',
      alebrije: 'An Alebrije just drifted by our lantern rail, glowing brighter than any lamp!',
    },
  },
  'npc-hill-w-central-t4': {
    role: 'Central West Hills Resident',
    lines: [
      '♪ Wonderful job climbing all the way up here! Every casa on this terrace welcomes guests.',
      'Sit on the terrace bench, feel the evening breeze, and take in the marigold scent.',
      'From four tiers above the Lower City, the whole western skyline feels close enough to touch.',
    ],
    context: {
      repeat: 'Returning to our fourth-tier terrace? Make yourself right at home on the bench!',
      district:
        'Central West Hills Terrace 4 looks straight out toward the Lantern Quarter and Cenote.',
      discovered:
        'You have discovered so many city spots—thank you for visiting our quiet hillside block!',
      alebrije: 'Look out over the railing—an Alebrije is soaring level with our terrace!',
    },
  },
  'npc-hill-w-upper-t6': {
    role: 'West Upper Terrace Guitarist',
    lines: [
      '♪ Welcome to the sixth-tier crown of West Hills! This is one of the town’s best-kept vistas.',
      'Rest on the summit overlook bench and enjoy my guitar beneath the gliding Alebrijes.',
      'Every switchback step was worth it for this sweeping panorama of Coco Town.',
    ],
    context: {
      repeat: 'Climbed all six tiers again for an encore? You truly love the high skyline!',
      district:
        'West Hills Terrace 6 crowns the western hillside with a breathtaking 360-degree glow.',
      discovered: 'Only the most dedicated explorers reach the top hillside terraces—bravo, amigo!',
      alebrije: 'An Alebrije just soared right past our summit guitar stage!',
    },
  },
  'npc-hill-e-south-t3': {
    role: 'South East Hills Maracas Player',
    lines: [
      'You followed the maracas rhythm all the way up the East Hills switchback stairs!',
      'Look down from here—Plaza Supermercado and Estación Central shimmer like jewels.',
      'Shake along for a moment, then rest on the overlook bench to catch your breath.',
    ],
    context: {
      repeat: 'Back for another hillside rhythm session? The maracas sound crisp up here!',
      district:
        'South East Hills Terrace 3 overlooks the eastern market plaza and grand trolley viaduct.',
      discovered:
        'You have been everywhere in town—and now the East Hills are part of your story too!',
      alebrije: 'Look toward the east viaduct—an Alebrije is dancing in rhythm with my maracas!',
    },
  },
  'npc-hill-e-central-t4': {
    role: 'Central East Hills Accordionist',
    lines: [
      '♪ Enjoy an accordion serenade drifting from the fourth tier of Central East Hills!',
      'Great climb up the switchbacks—take a breather on the overlook bench beside the railing.',
      'When the night is clear, you can hear the trolley bells ringing from Estación Central below.',
    ],
    context: {
      repeat: 'Returned to Terrace 4 for another waltz? Let the skyline be our dance floor!',
      district:
        'Central East Hills Terrace 4 rises right between the Lantern Quarter and East Station.',
      discovered:
        'Your exploration journal is glowing with landmarks—even the high eastern terraces!',
      alebrije: 'An Alebrije is circling just above our accordion terrace in neon splendor!',
    },
  },
  'npc-hill-e-north-t5': {
    role: 'North East Hills Lantern Stroller',
    lines: [
      'Very few visitors climb all the way to the outer fifth tier of East Hills!',
      'From this terrace bench, Fiesta Plaza and Sala Mirador sparkle across the northern horizon.',
      'Carry a quiet moment of lantern light with you before heading back down the stairs.',
    ],
    context: {
      repeat: 'Back on the quiet fifth tier? The northern skyline looks even brighter tonight!',
      district:
        'Outer East Hills Terrace 5 is a tranquil overlook facing the northern cliffs and fiesta stage.',
      discovered:
        'You have uncovered nearly every secret path—finding this outer terrace proves it!',
      alebrije: 'Watch the northern sky—an Alebrije is gliding right past our lantern perch!',
    },
  },
  'npc-hill-e-upper-t6': {
    role: 'East Upper Terrace Trumpeter',
    lines: [
      '♪ A triumphant trumpet fanfare for reaching the sixth-tier summit of East Hills!',
      'Sit on the summit bench and gaze out across every glowing rooftop and the Milky Way.',
      'From this lofty terrace, you can hear the whole Land of the Dead celebrating below.',
    ],
    context: {
      repeat: 'Back at the East Hills peak? Allow me another fanfare for a tireless climber!',
      district:
        'East Hills Terrace 6 stands high above the northern avenues with a full city panorama.',
      discovered: 'You have conquered the plazas and the highest hillside terraces—what a legend!',
      alebrije: 'Look right beside the peak—an Alebrije is saluting our summit fanfare!',
    },
  },
  'npc-acantilado-host': {
    role: 'Cliff Terrace Host',
    lines: [
      'Welcome to the open-air cliff terrace! The aroma of warm hot chocolate drifts on the night breeze.',
      'Before stepping inside the café, take in the western canyon view beneath our lantern pergola.',
      'Rest on a terrace bench and watch the city lanterns sparkle like constellations below.',
    ],
    context: {
      repeat: 'Back for another cup on the cliffside? The cocoa pot is always steaming out here!',
      district:
        'Chocolatería del Acantilado sits right on the western rim where warm drinks meet canyon breezes.',
      discovered:
        'You have explored so many corners of town—this outer cliff terrace is a favorite reward!',
      alebrije:
        'Look out over the cliff—an Alebrije is banking right past our glowing terrace pergola!',
    },
  },
  'npc-estacion-host': {
    role: 'Station Plaza Barista',
    lines: [
      'Care for a bold espresso from our open-air kiosk while waiting for the next trolley?',
      'Café de la Estación Plaza is where the eastern hillside trails meet the grand station concourse.',
      'Take your cup to the plaza bench and listen for the red trolley bell rolling past.',
    ],
    context: {
      repeat: 'Ready for a second espresso shot? Nothing pairs better with a breezy trolley ride!',
      district:
        'Right here on Café de la Estación Plaza, travelers gather between station departures and hillside strolls.',
      discovered: 'With all those landmarks logged, you deserve a quick espresso pause right here!',
      alebrije:
        'Watch above the kiosk roof—an Alebrije just glided across the station clock tower!',
    },
  },
  'npc-mirador-w-host': {
    role: 'West Overlook Terrace Guide',
    lines: [
      'From Mirador del Café Oeste Terrace, the sunset canyon and Marigold Bridge stretch out together.',
      'Pull up a seat beneath the glowing pergola and sip a slow-brewed Café de Olla.',
      'Travelers crossing Puente del Ocaso always love stopping at this open-air overlook.',
    ],
    context: {
      repeat:
        'Returning to the west overlook? The canyon lanterns shine even brighter on a second visit!',
      district:
        'Mirador del Café Oeste anchors the western cliff promenade with open views and warm hospitality.',
      discovered: 'You have mapped out half the city—few vistas rival this breezy western terrace!',
      alebrije:
        'Look up across the western sky—an Alebrije is tracing neon ribbons over the overlook!',
    },
  },
  'npc-lower-musician': {
    role: 'Lower City Pavilion Guitarist',
    lines: [
      '♪ Listen to these acoustic guitar chords echoing beneath the Lower City lantern pavilion!',
      'Festival melodies from the upper plazas drift gently down under these grand arches.',
      'Take a seat on the pavilion bench to catch your breath before climbing the next stairs.',
    ],
    context: {
      repeat:
        'Back for another Lower City tune? My guitar rings extra warm beneath these lanterns!',
      district:
        'Lower City links every outer avenue together, and this lantern pavilion gives walkers a bright hub.',
      discovered:
        'You have roamed from the highest peaks to Lower City—let this melody celebrate your journey!',
      alebrije:
        'Look between the tall arches—an Alebrije just swooped low past our lantern pavilion!',
    },
  },
  'npc-arco-w': {
    role: 'West Starlight Arch Patroller',
    lines: [
      'I patrol the curving walkway of Arco de las Estrellas Oeste, checking every lantern up to the summit.',
      'Along this high curved corridor, every neon rooftop in the city unfolds in a grand panorama.',
      'Slow your pace for a moment and feel the starlight breeze sweeping across the arch.',
    ],
    context: {
      repeat:
        'Meeting again along the western arch? Every lantern on this curve is shining bright!',
      district:
        'Arco de las Estrellas Oeste sweeps high above the western cliffs straight toward the summit.',
      discovered:
        'A true explorer of the high corridors! You have seen landmarks few visitors reach.',
      alebrije:
        'Look just past the railing—an Alebrije is soaring wing-to-wing with the western arch!',
    },
  },
  'npc-arco-e': {
    role: 'East Starlight Arch Lantern Keeper',
    lines: [
      'I walk back and forth along Arco de las Estrellas Este to keep every high-altitude lantern glowing.',
      'Follow this curving path westward and you will arrive right at Mirador de las Estrellas!',
      'On clear nights, the distant cable car lights look like shooting stars gliding across the sky.',
    ],
    context: {
      repeat:
        'Crossing paths again on the eastern arch? The summit breeze is crisp and clear tonight!',
      district:
        'Arco de las Estrellas Este curves gracefully above the eastern ridge toward the starlight peak.',
      discovered:
        'You have toured the whole district—walking this lofty eastern curve caps it off nicely!',
      alebrije:
        'See that shimmer overhead? An Alebrije loves riding the updrafts along the eastern arch!',
    },
  },
  'npc-linternas': {
    role: 'Lantern Way Guide',
    lines: [
      'Camino de las Linternas ripples with warm amber lantern light all night long.',
      'Follow this winding corridor and you will flow seamlessly from the eastern overlook to the Starlight Arch.',
      'Every hanging lantern carries a family memory, so take your time strolling the curve.',
    ],
    context: {
      repeat:
        'Back on Camino de las Linternas? The amber glow feels warmer every time you walk it!',
      district:
        'Camino de las Linternas is the most luminous winding promenade on the eastern side of town.',
      discovered:
        'You have discovered so many glowing avenues—this lantern curve belongs at the top of your list!',
      alebrije:
        'Look above the lantern string—an Alebrije is dancing right alongside the floating lights!',
    },
  },
  'npc-reloj': {
    role: 'Clock Alley Timekeeper',
    lines: [
      'I walk Callejón del Reloj calibrating the clocktower chimes and streetlamp timers along the curve.',
      'It is the most atmospheric winding route from Estación Central up to the eastern sky terrace.',
      'On the hour, a clear bell chime echoes all the way down this curved alley.',
    ],
    context: {
      repeat:
        'Right on schedule again! Every lantern and chime along Clock Alley is keeping perfect time.',
      district:
        'Callejón del Reloj winds steadily uphill between the station plaza and the eastern overlook.',
      discovered:
        'You certainly make great time across the city—so many landmarks checked off already!',
      alebrije:
        'Even that Alebrije above Clock Alley seems to beat its wings in steady clockwork rhythm!',
    },
  },
  'npc-alebrijes': {
    role: 'Alebrije Trail Watcher',
    lines: [
      'Sendero de los Alebrijes is the winding trail where neon-winged spirit guides glide closest.',
      'Carry a marigold petal as you stroll and an Alebrije may scatter stardust overhead in greeting.',
      'Follow the curving hillside north and this trail meets the grand approach to the Starlight Arch.',
    ],
    context: {
      repeat:
        'Back on the Alebrije trail? Keep your eyes on the sky—tonight is full of glowing wings!',
      district:
        'Sendero de los Alebrijes snakes up the western hillside beneath the brightest spirit flight paths.',
      discovered:
        'An observant traveler! Walking these curved trails reveals wonders hidden from the main squares.',
      alebrije: 'There it goes! An Alebrije just banked right over Sendero de los Alebrijes!',
    },
  },
  'npc-panteon': {
    role: 'Panteón Promenade Violinist',
    lines: [
      '♪ I fill the winding path from Crown Overlook to Gran Panteón de las Velas with gentle violin notes.',
      'Walking Camino del Panteón makes every footstep feel like a quiet evening waltz.',
      'Stroll slowly with me until the golden sea of sanctuary candles comes into view.',
    ],
    context: {
      repeat:
        'Returning for another violin reprise? This hillside path was made for slow melodies.',
      district:
        'Camino del Panteón gently curves north from the central terraces straight to the candlelit sanctuary.',
      discovered:
        'You have heard music across every plaza—thank you for pausing along our quiet promenade too.',
      alebrije:
        'Listen—an Alebrije is gliding softly above the violin strings along Camino del Panteón!',
    },
  },
  'npc-flores': {
    role: 'Flower Slope Marigold Gardener',
    lines: [
      'I scatter fresh cempasúchil petals along every bend of Cuesta de las Flores.',
      'This fragrant curving climb connects the lower western market straight up to the cliffside café.',
      'Follow the marigold scent bend by bend and the wide sunset overlook will open right before you!',
    ],
    context: {
      repeat: 'Climbing Cuesta de las Flores again? The fresh petals make every step feel lighter!',
      district:
        'Cuesta de las Flores winds gracefully up the western slope from Lower City to Mirador del Café Oeste.',
      discovered:
        'You have explored high and low—few routes smell as sweet as this marigold-lined slope!',
      alebrije:
        'Watch the petals swirl—an Alebrije just stirred up a golden breeze above the slope!',
    },
  },
  'npc-ocaso': {
    role: 'Sunset Bridge Stroller',
    lines: [
      'From Puente del Ocaso, you can admire the western horizon and canyon lanterns shining together.',
      'Whenever I strum my guitar across this curved bridge, the breeze carries every chord.',
      'The far end opens straight onto Mirador del Café Oeste Terrace—be sure to stop for a drink!',
    ],
    context: {
      repeat: 'Crossing Puente del Ocaso again? The sunset glow never gets old from this span!',
      district:
        'Puente del Ocaso arches gracefully across the western ravine toward the cliffside café plaza.',
      discovered:
        'You have walked so many bridges and plazas—this western crossing is a true hidden gem!',
      alebrije: 'Look out over the bridge arch—an Alebrije is gliding through the twilight sky!',
    },
  },
  'npc-casa-plaza': {
    role: 'Plaza Casa Hostess',
    lines: [
      'Welcome inside our Plaza Casa! Would you like to light a candle at our family ofrenda?',
      'Through the doorway, the mariachi melodies of Plaza de los Recuerdos drift softly indoors.',
      'Rest on our hearth bench and admire the ancestor portraits and marigold garlands.',
    ],
    context: {
      repeat:
        'Welcome back to our cozy Plaza Casa! The candles on our ofrenda are glowing warmly for you.',
      district:
        'Our Plaza Casa sits right beside Plaza de los Recuerdos, offering a quiet indoor sanctuary.',
      discovered:
        'What a grand tour you are on—step inside anytime you need a peaceful indoor pause.',
      alebrije:
        'Even indoors we can glimpse the neon glow of an Alebrije passing outside the Plaza Casa door!',
    },
  },
  'npc-casa-belfry': {
    role: 'Belfry Court Casa Artisan',
    lines: [
      'Welcome to our Belfry Court Casa workshop! Here we hand-cut festive Papel Picado banners.',
      'Whenever the belfry chimes ring outside, the colored tissue banners flutter gently above the table.',
      'Take a closer look at our craft table and rest on the workshop bench whenever you like.',
    ],
    context: {
      repeat: 'Stopped by the workshop again? I just finished cutting a fresh marigold pattern!',
      district:
        'Belfry Court Casa is tucked right under the bell tower where artisans craft festive decorations.',
      discovered:
        'You have seen our banners fluttering in every plaza—this little Casa is where they begin!',
      alebrije: 'I sketched that soaring Alebrije outside for our next Papel Picado design!',
    },
  },
  'npc-casa-balcony': {
    role: 'Lantern Balcony Casa Poet',
    lines: [
      'Welcome to this quiet reading salon high up in Lantern Balcony Casa! I collect verses and festival songbooks.',
      'Reading a stanza while the cool night breeze drifts across the upper balcony feels magical.',
      'Have a seat on the reading bench and browse our city’s oldest serenades.',
    ],
    context: {
      repeat: 'Back for another poem? I saved a new stanza inspired by the lantern-lit skyline!',
      district:
        'Lantern Balcony Casa perches high above Lantern Street with peaceful views and warm indoor light.',
      discovered:
        'With all the places you have visited, you could write a whole verse book of your own!',
      alebrije:
        'Just outside our balcony door, an Alebrije’s wings lit up every page in the salon!',
    },
  },
  'npc-casa-arco-w': {
    role: 'Starlight Arch Casa Stargazer',
    lines: [
      'You climbed all the way to our Arco de las Estrellas Casa shrine! Rest a moment in the warm glow.',
      'Travelers crossing the Starlight Arch leave glowing marigold wishes on this little altar.',
      'Catch your breath on the bench, then follow the curved arch onward to the summit overlook.',
    ],
    context: {
      repeat:
        'Visiting our high-altitude Casa again? The starlight shrine shines brighter with every guest!',
      district:
        'Arco de las Estrellas Oeste Casa shelters travelers along the high western ridge beneath the stars.',
      discovered: 'Only the most dedicated explorers discover this lofty Casa shrine—well done!',
      alebrije:
        'Step to the doorway and look up—an Alebrije is circling right above the Starlight Arch!',
    },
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
  'evt-plaza-mercado-oeste': {
    title: 'Plaza Mercado Oeste Fiesta',
    detail: 'Warm golden lanterns and marigold petals rise across the West Market Plaza!',
  },
  'evt-plaza-supermercado': {
    title: 'Plaza Supermercado Serenade',
    detail: 'Lively accordion chords and festive confetti swirl across the supermarket courtyard!',
  },
  'evt-plaza-consejo': {
    title: 'Plaza del Consejo Fountain Glow',
    detail: 'Aqua and golden lanterns ascend side by side above the council garden fountain!',
  },
  'evt-hill-west-mid': {
    title: 'West Hills Lantern Terrace',
    detail: 'Golden sky lanterns drift upward from the mid-tier West Hills overlook!',
  },
  'evt-hill-west-central': {
    title: 'Central West Hills Terrace',
    detail: 'A swirling breeze of marigold petals sweeps across the fourth-tier West Hills deck!',
  },
  'evt-hill-west-upper': {
    title: 'West Hills Summit Overlook',
    detail: 'Neon Alebrije light cascades over the sixth-tier crown of West Hills!',
  },
  'evt-hill-east-south': {
    title: 'South East Hills Terrace',
    detail: 'Warm festive sparks illuminate the Lower City below from East Hills Terrace 3!',
  },
  'evt-hill-east-central': {
    title: 'Central East Hills Terrace',
    detail: 'Accordion and guitar harmonies echo across the fourth-tier East Hills overlook!',
  },
  'evt-hill-east-upper': {
    title: 'East Hills Summit Overlook',
    detail: 'Starlight finale fireworks burst above the highest East Hills terrace!',
  },
  'evt-lantern-shop-west': {
    title: 'Paper Lantern Workshop',
    detail: 'Rows of handmade paper lanterns sway with warm marigold light as you step inside!',
  },
  'evt-lantern-shop-east': {
    title: 'Fiesta Mask & Ribbon Shop',
    detail: 'Colorful carnival masks and ribbons flutter in a swirl of festive confetti!',
  },
  'evt-crown-tower-east': {
    title: 'Crown Tower Chime Chamber',
    detail: 'Silvery chimes and shimmering stardust echo beneath the eastern Crown Tower vault!',
  },
  'evt-west-casa-hearth': {
    title: 'West Terrace Marigold Hearth',
    detail: 'A hillside breeze carries glowing marigold petals through this cozy western casa!',
  },
  'evt-east-casa-balcony': {
    title: 'East Terrace Candle Parlor',
    detail: 'Tabletop remembrance candles greet visitors with a warm burst of golden sparks!',
  },
  'evt-lantern-quarter-casa': {
    title: 'Lantern Quarter Weaver’s Room',
    detail: 'Warm lantern light drifts across woven papel picado banners inside this artisan home!',
  },
  'evt-station-clock-footbridge': {
    title: 'Estación Central Clock Footbridge',
    detail:
      'From the golden clock footbridge above the tracks, both wrought-iron station balconies open beneath the vaulted skylight!',
  },
  'evt-hill-west-lower-t1': {
    title: 'West Hills First Terrace',
    detail:
      'Warm amber lanterns glow along the first stone terrace rising above the western streets of Lower City!',
  },
  'evt-hill-west-skybridge-t5': {
    title: 'West Hills Fifth-Tier Skybridge',
    detail:
      'Golden marigold petals drift across the lit skybridge linking the high western terrace rows!',
  },
  'evt-hill-east-lower-t1': {
    title: 'East Hills First Terrace',
    detail:
      'Soft warm sparks shimmer above the first eastern terrace walkway overlooking the lower avenues!',
  },
  'evt-hill-east-step-t2': {
    title: 'East Hills Second Terrace',
    detail: 'A gentle acoustic guitar melody echoes along the lantern-lit second eastern terrace!',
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
  'spot-plaza-abuelita-fountain': {
    name: 'Plaza Abuelita Fountain',
    subtitle: 'Outdoor Courtyard Fountain · Bakery & Flower Gazebos',
    action: 'Make a Wish at Plaza Abuelita Fountain',
  },
  'spot-plaza-mercado-oeste': {
    name: 'Plaza Mercado Oeste Courtyard',
    subtitle: 'West Market Night Courtyard · Marigold Stalls',
    action: 'Join the West Market Courtyard Rhythm',
  },
  'spot-plaza-supermercado': {
    name: 'Plaza Supermercado Courtyard',
    subtitle: 'Cempasúchil Plaza Courtyard · Accordion Stroll',
    action: 'Pause in the Supermarket Courtyard',
  },
  'spot-plaza-consejo-fountain': {
    name: 'Plaza del Consejo Fountain',
    subtitle: 'Council Garden Fountain · Aqua Lantern Courtyard',
    action: 'Release Lanterns Over Council Fountain',
  },
  'spot-west-hills-south-overlook': {
    name: 'West Hills South Overlook',
    subtitle: 'Lower West Terrace Overlook · Violin Perch',
    action: 'Admire the Lower City from West Hills',
  },
  'spot-west-hills-summit-terrace': {
    name: 'West Hills Summit Terrace',
    subtitle: 'High West Skyline Shrine · 6th-Tier Overlook',
    action: 'Light a Summit Lantern on West Hills',
  },
  'spot-east-hills-central-overlook': {
    name: 'East Hills Central Overlook',
    subtitle: 'Mid-Tier East Terrace Stage · Accordion Overlook',
    action: 'Enjoy the East Hills Terrace Serenade',
  },
  'spot-east-hills-summit-terrace': {
    name: 'East Hills Summit Terrace',
    subtitle: 'High East Skyline Shrine · 6th-Tier Panorama',
    action: 'Celebrate at the East Hills Summit',
  },
  'plaza-ofrenda': {
    name: 'Plaza of Memories Ofrenda',
    subtitle: 'Central Remembrance Altar · Marigold Candle Shrine',
    action: 'Light a Remembrance Candle',
  },
  'lantern-street-atelier': {
    name: 'Papel Picado Atelier',
    subtitle: 'Lantern Street Craft Shop · Cut-Paper Banners & Lanterns',
    action: 'Craft a Papel Picado Banner',
  },
  'lantern-street-florist': {
    name: 'Florería Cempasúchil',
    subtitle: 'Lantern Street Florist · Fresh Marigold Petals',
    action: 'Gather Fresh Marigold Petals',
  },
  'crown-tower-gallery': {
    name: 'Crown Tower Lantern Gallery',
    subtitle: 'West Crown Tower Interior · Elevated Beacon Shrine',
    action: 'Light the Crown Tower Beacon',
  },
  'west-terrace-casa-altar': {
    name: 'West Terrace Family Ofrenda',
    subtitle: 'Hillside Casa Interior · Intimate Remembrance Altar',
    action: 'Light a Family Remembrance Candle',
  },
  'east-terrace-casa-parlor': {
    name: 'East Terrace Guitar Parlor',
    subtitle: 'Hillside Casa Music Room · Acoustic Serenade Corner',
    action: 'Strum the Parlor Guitar',
  },
  'station-mirador-este': {
    name: 'Estación Mirador Este',
    subtitle: 'East Lookout Trolley Station · Cliffside Platform',
    action: 'Ring Departure Bell & Board Trolley',
  },
  'station-panteon-norte': {
    name: 'Estación Panteón Norte',
    subtitle: 'North Sanctuary Trolley Station · Upper Terrace Platform',
    action: 'Ring Departure Bell & Board Trolley',
  },
  'station-mercado-oeste': {
    name: 'Estación Mercado Oeste',
    subtitle: 'West Market Trolley Station · Mercado Platform',
    action: 'Ring Departure Bell & Board Trolley',
  },
  'station-crown-hub': {
    name: 'Crown Hub',
    subtitle: 'Teleférico Twin Cable-Car Terminal · Crown Overlook',
    action: 'Check Cable Car Departures',
  },
  'station-mirador-estrellas': {
    name: 'Estación Mirador de las Estrellas',
    subtitle: 'Starlight Summit Cable-Car Terminal · North Peak',
    action: 'Check Summit Cable Car Departures',
  },
  'station-sala-mirador': {
    name: 'Estación Sala Mirador',
    subtitle: 'East Cable-Car Terminal · Sky Terrace Platform',
    action: 'Check East Cable Car Departures',
  },
  'plaza-acantilado': {
    name: 'Chocolatería del Acantilado Terrace',
    subtitle: 'Cliffside Open-Air Cocoa Terrace & Lantern Pergola',
    action: 'Sip Hot Chocolate on the Cliff Terrace',
  },
  'plaza-estacion': {
    name: 'Café de la Estación Plaza Kiosk',
    subtitle: 'Open-Air Station Espresso Kiosk & Trolley Plaza',
    action: 'Order Espresso at the Station Kiosk',
  },
  'plaza-mirador-w': {
    name: 'Mirador del Café Oeste Terrace',
    subtitle: 'Western Sunset Overlook Café Pergola & Bistro',
    action: 'Relax at the West Overlook Café Terrace',
  },
  'lower-city-rest': {
    name: 'Lower City Lantern Pavilion',
    subtitle: 'Lower City Illuminated Promenade Pavilion & Rest',
    action: 'Rest Beneath the Lower City Lanterns',
  },
  'casa-plaza': {
    name: 'Plaza Casa Ofrenda',
    subtitle: 'Candlelit Plaza Casa Family Shrine & Portraits',
    action: 'Light a Candle at the Plaza Casa Shrine',
  },
  'casa-belfry': {
    name: 'Belfry Court Casa Workshop',
    subtitle: 'Belfry Court Casa Papel Picado & Lantern Craft Table',
    action: 'Admire the Papel Picado Craft Table',
  },
  'casa-balcony': {
    name: 'Lantern Balcony Casa Salon',
    subtitle: 'Lantern Balcony Casa Quiet Reading Nook & Songbooks',
    action: 'Browse the Lantern Balcony Songbooks',
  },
  'casa-arco-w': {
    name: 'Arco de las Estrellas Casa Shrine',
    subtitle: 'Starlight Arch Casa Candle Altar & Keepsakes',
    action: 'Offer a Marigold at the Starlight Casa Shrine',
  },
  'spot-station-clock-footbridge': {
    name: 'Estación Central Clock Footbridge',
    subtitle: 'Golden Clock Overpass · Upper Station Galleries',
    action: 'Ring the Golden Clock Chime',
  },
  'spot-west-hills-lower-terrace': {
    name: 'West Hills Lower Terrace',
    subtitle: 'First-Tier Stone Courtyard · West Switchbacks',
    action: 'Release a Marigold Courtyard Lantern',
  },
  'spot-west-hills-skybridge-terrace': {
    name: 'West Hills Skybridge Overlook',
    subtitle: 'Fifth-Tier Skybridge Crossing · West Skyline',
    action: 'Watch Petals Drift Across the Skybridge',
  },
  'spot-east-hills-lower-terrace': {
    name: 'East Hills Lower Terrace',
    subtitle: 'First-Tier Lantern Walkway · East Switchbacks',
    action: 'Light the Lower Terrace Sparklers',
  },
  'spot-east-hills-lantern-step': {
    name: 'East Hills Lantern Step',
    subtitle: 'Second-Tier Music Porch · East Hillsides',
    action: 'Listen to the Hillside Guitar Echo',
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
  'acantilado-terrace-bench': 'Chocolatería Cliff Terrace Bench',
  'estacion-plaza-bench': 'Café de la Estación Plaza Bench',
  'mirador-west-terrace-bench': 'Mirador West Terrace Bench',
  'lower-city-pavilion-bench': 'Lower City Pavilion Bench',
  'casa-plaza-bench': 'Plaza Casa Hearth Bench',
  'casa-belfry-bench': 'Belfry Court Casa Bench',
  'casa-balcony-bench': 'Lantern Balcony Casa Reading Bench',
  'casa-arco-oeste-bench': 'Arco de las Estrellas Casa Bench',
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
  'alebrije-mirador-falcon': {
    name: 'Cobalt Canyon Falcon',
    lore: 'A swift falcon alebrije banking above Mirador del Café Oeste and the western cliffs, trailing sunset stardust.',
  },
  'alebrije-consejo-xolo': {
    name: 'Coral Winged Xolo Guide',
    lore: 'A winged xoloitzcuintli alebrije gliding between Mirador del Consejo and the east lookout station to guide travelers.',
  },
};
