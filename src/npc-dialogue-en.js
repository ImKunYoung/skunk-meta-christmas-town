// Lazy-loaded NPC dialogue lines and contextual responses, split out of
// locale-data-en.js so arrival and room-join only ship compact NPC roles.

export const NPC_DIALOGUE_EN = {
  'npc-hector': {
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
    lines: [
      'Welcome to Café del Mirador on the west cliff! Pass west through Portal del Callejón Mágico to explore West Wizarding Village, or head north to the Artist Quarter!',
      'Sip a steaming Café de Olla while watching the lantern lights ripple down the canyon toward the crooked storefronts of Callejón del Encanto.',
      'The sunset breeze along this western rim carries music all the way from Plaza del Caldero Estelar and the main plaza.',
    ],
    context: {
      repeat:
        'Back for another cliffside view? The night sky over the west canyon and West Wizarding Village never disappoints.',
      district:
        'Café del Mirador crowns the western cliff path linking West Wizarding Village, the market, and the Artist Quarter.',
      discovered:
        'You’ve charted quite a route already—pause here before wandering west into Callejón del Encanto!',
      alebrije: 'An Alebrije just soared right up from the canyon beneath Café del Mirador!',
    },
  },
  'npc-cafe-acantilado': {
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
    lines: [
      'You made it to the highest café in the city! Care for coffee beneath the Milky Way before crossing Viaducto Gótico north to Gothic Castle?',
      'From up here, every lantern street below looks like a river of liquid gold leading up to Patio del Castillo.',
      'Warm your hands on a Café de Olla before visiting Salón de las Velas or setting off the summit fireworks!',
    ],
    context: {
      repeat:
        'Back at the top of the world! Nothing beats a second cup beneath the Milky Way after touring Gothic Castle.',
      district:
        'Mirador de las Estrellas is the crowning peak linking every plaza below to Gothic Castle across Viaducto Gótico.',
      discovered:
        'What a journey—you’ve discovered landmarks all the way from the bridge to the stars and the castle gates!',
      alebrije:
        'Look how close that Alebrije is flying—up at the summit, you practically share the sky!',
    },
  },
  'npc-panteon-keeper': {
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
    lines: [
      'You reached Mirador de las Estrellas! Walk north across Viaducto Gótico to explore Gothic Castle and its Clock & Astronomy Tower!',
      'You can also ride the cable car back down to Crown Overlook whenever you finish touring Patio del Castillo!',
      'Trigger the summit finale whenever you’re ready to paint the constellations above Torre del Reloj y Astronomía with fireworks.',
    ],
    context: {
      repeat:
        'Back at the observatory dome? The constellations above Gothic Castle look even clearer once your eyes adjust.',
      district:
        'Mirador de las Estrellas is the highest overlook in town—and the southern gateway to Gothic Castle across Viaducto Gótico.',
      discovered:
        'You’ve mapped landmarks across the whole city; now cross north to Gothic Castle and map the stars above it!',
      alebrije:
        'Look right beside the observatory—an Alebrije is gliding right across the Milky Way!',
    },
  },
  'npc-north-station': {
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
    lines: [
      'From Mirador del Café Oeste Terrace, you can step west through Portal del Callejón Mágico straight into West Wizarding Village!',
      'Pull up a seat beneath the glowing pergola for a slow-brewed Café de Olla before exploring the crooked storefronts of Callejón del Encanto.',
      'Travelers crossing Puente del Ocaso love pausing here before strolling west to Plaza del Caldero Estelar.',
    ],
    context: {
      repeat:
        'Returning to the west overlook? The lanterns of West Wizarding Village shine even brighter on a second visit!',
      district:
        'Mirador del Café Oeste anchors the western cliff promenade right beside the archway into West Wizarding Village.',
      discovered:
        'You have mapped out half the city—head west into Plaza del Caldero Estelar for one of its most enchanting squares!',
      alebrije:
        'Look up across the western sky—an Alebrije is tracing neon ribbons over the overlook!',
    },
  },
  'npc-lower-musician': {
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
  'npc-casa-w5-parlor': {
    lines: [
      'Welcome across the fifth-tier skybridge into our West Terrace Marigold Parlor!',
      'I scatter fresh cempasúchil petals beside the hearth so travelers can smell them from the walkway.',
      'Step onto the landing whenever you like—the western skyline glows like spun gold from this height.',
    ],
    context: {
      repeat:
        'Back in our skybridge parlor already? The hearth is warm and the lanterns are freshly trimmed!',
      district:
        'West Terrace 5 Parlor sits right beside the high hillside bridges overlooking the western cliffs.',
      discovered:
        'You have explored so many corners of the city—climbing all the way to tier five proves your spirit!',
      alebrije:
        'Listen near the doorway! An Alebrije is gliding right past the West Hills skybridge outside!',
    },
  },
  'npc-casa-e5-study': {
    lines: [
      'Welcome to our East Terrace Starlight Study—mind the candle stacks and lantern charts!',
      'From this fifth-tier alcove I sketch the constellations and trace every hillside bridge below.',
      'Light a study candle by the hearth before heading back out to the upper eastern overlook.',
    ],
    context: {
      repeat:
        'Returning to the study for another look at the star charts? Pull up a spot beside the candles!',
      district:
        'East Terrace 5 Study crowns the bridged eastern terraces with quiet candlelight and sweeping views.',
      discovered:
        'Your discovery ledger reads like a master cartographer’s journal—even this hidden study is on it!',
      alebrije:
        'Did you hear those wings sweep past the eaves? An Alebrije just circled over East Hills!',
    },
  },
  'npc-casa-e4-hearth': {
    lines: [
      'Come in from the hillside breeze and warm your hands by our fourth-tier hearth!',
      'Every evening I strum a few soft bolero chords so bridge-crossers know the door is open.',
      'Follow the timber bridges east or north from here and every terrace connects like a melody.',
    ],
    context: {
      repeat:
        'Back by the hearth for another guitar tune? The embers and strings are always ready for you!',
      district:
        'East Terrace 4 Hearth Casa links the mid-hillside bridges with a cozy glow above the lower avenues.',
      discovered:
        'You have wandered far across the district—take a breather here before your next climb!',
      alebrije:
        'Hear that shimmering wingbeat above the roof? An Alebrije is soaring across the East Hills!',
    },
  },
  'npc-station-upper-balcony': {
    lines: [
      'Welcome to the Estación Central Upper Gallery—the finest iron overlook in the whole station!',
      'From up here you can watch the trolleys glide beneath the vaulted glass roof and golden clock.',
      'Take the twin stairs down to the clock footbridge whenever you want to cross to the east concourse.',
    ],
    context: {
      repeat:
        'Back up on the upper gallery for another panoramic view? The vaulted arches never lose their magic!',
      district:
        'Estación Central’s upper balcony crowns the grand hall with lantern light and crisp station acoustics.',
      discovered:
        'You have visited landmarks all across town—from this balcony you can nearly spot every route!',
      alebrije:
        'Look through the high glass arches—an Alebrije is banking right above the station roof!',
    },
  },
  'npc-station-clock-bridge': {
    lines: [
      '♪ Welcome to the Golden Clock Footbridge! My violin keeps time with the station chime above.',
      'Standing right at center span, you can hear the trolleys hum below and the concourse music echo.',
      'Pause by the railing or rest on the bridge bench to watch the glowing clock face turn.',
    ],
    context: {
      repeat: 'Crossing the clock footbridge again? Let me play a bright waltz to match the chime!',
      district:
        'This elevated footbridge links both sides of Estación Central directly beneath the golden clock.',
      discovered:
        'What a grand tour you are making—every chime on this bridge celebrates another landmark found!',
      alebrije:
        'Hear that rush of wings overhead? An Alebrije just swept past the station clock tower!',
    },
  },
  'npc-station-puerta-sur': {
    lines: [
      'All aboard at Estación Puerta Sur! Our elevated platform looks straight down over the Marigold Bridge.',
      'Ring the departure bell to catch the next trolley looping out toward Lower City and the hillside districts.',
      'You can also take the stair tower down to the Arrival Gate whenever you prefer to stroll on foot.',
    ],
    context: {
      repeat:
        'Catching another ride from Puerta Sur? The next trolley is rounding the southern curve right now!',
      district:
        'Estación Puerta Sur is the southern gateway in the sky, framing the glowing marigold crossing below.',
      discovered:
        'You have already uncovered so many city spots—the trolley loop will carry you to the rest in style!',
      alebrije:
        'Look out over the southern canopy—an Alebrije is gliding right past the Puerta Sur platform!',
    },
  },
  'npc-station-acantilado-nw': {
    lines: [
      'Welcome to Estación Acantilado Noroeste, the highest trolley deck on the northwest cliff!',
      'From this tower platform you can take in Barrio de los Artistas and the glowing northern arches.',
      'Board the next trolley here for a breezy ride around the skyline, or descend the switchback stairs below.',
    ],
    context: {
      repeat:
        'Returning to the northwest cliff platform? Keep your ticket handy—the next trolley is on approach!',
      district:
        'Estación Acantilado Noroeste perches high above the northwestern terraces with sweeping cliffside views.',
      discovered:
        'Reaching this lofty cliff station shows you have truly mastered the city’s elevated transit network!',
      alebrije:
        'Watch the night sky off the cliff edge—an Alebrije is wheeling right alongside our tower platform!',
    },
  },
  'npc-casa-w6-hearth': {
    lines: [
      'Welcome to the sixth-tier West Summit Hearth! Step out of the high skywalk breeze and warm your hands.',
      'I scatter fresh marigold petals beside these embers so every climber feels the festival glow indoors.',
      'Rest on the hearth bench whenever you like—from this summit room you are higher than almost every lantern in town.',
    ],
    context: {
      repeat:
        'Climbed back to our West Summit Hearth? The embers are crackling bright and the petals are freshly laid!',
      district:
        'West Terrace 6 Summit Hearth Casa crowns the western skywalks with quiet warmth above the skyline.',
      discovered:
        'Your ledger is brimming with landmarks—reaching a Terrace 6 hearth room proves you leave no terrace unexplored!',
      alebrije:
        'Did you see that neon flash past the doorway? An Alebrije glides level with our sixth-tier roof tonight!',
    },
  },
  'npc-casa-e6-hearth': {
    lines: [
      'Welcome to the East Terrace 6 Summit Hearth Shrine—our highest lantern sanctuary on the eastern ridge!',
      'Light a candle by the hearth and listen to the distant fiesta melodies rising gently from the plazas below.',
      'When you step back onto the sixth-tier terrace, the entire northern skyline and Starlight Arch unfold before you.',
    ],
    context: {
      repeat:
        'Returning to the East Summit Shrine? Every candle you lit here still burns steady against the night wind!',
      district:
        'East Terrace 6 Summit Hearth Shrine watches over the upper eastern hillside like a beacon in the stars.',
      discovered:
        'Only the most thorough explorers climb all the way to the sixth-tier eastern shrine—well done!',
      alebrije:
        'Listen near the eaves—an Alebrije just banked around our summit lantern sanctuary!',
    },
  },
  'npc-casa-linternas-hearth': {
    lines: [
      'Step inside the Camino de las Linternas Hearth Casa! I keep the hearth embers glowing to match the lantern walk outside.',
      'Strollers along the eastern curve often duck in here to warm up and admire the amber glow on the walls.',
      'Whenever you are ready to continue, the lantern promenade outside leads straight toward the Starlight Arch.',
    ],
    context: {
      repeat:
        'Back in our Lantern Walk parlor? Pull up a seat by the hearth and let the amber light soothe your feet!',
      district:
        'Camino de las Linternas Hearth Casa sits right off the luminous eastern corridor connecting the overlook and arch.',
      discovered:
        'You have wandered across so many glowing avenues—I am glad our cozy lantern parlor made your journal!',
      alebrije:
        'Peek out the doorway—an Alebrije is drifting right above the lantern strings outside our hearth room!',
    },
  },
  'npc-casa-acantilado-n-hearth': {
    lines: [
      'Come in from the north cliff wind and warm up by our ember hearth—a steaming cup of Café de Olla is always close by.',
      'This hillside sanctuary faces the rugged western ridge, where cool canyon air meets the warmth of cedar smoke.',
      'Take a quiet rest on the hearth bench before heading back out toward the artist quarter and northern cliffs.',
    ],
    context: {
      repeat:
        'Seeking shelter from the cliffside breeze again? The embers are glowing red and the coffee pot is warm!',
      district:
        'North Cliff Overlook Hearth Casa tucks neatly into the northern cliffside trails high above the western avenues.',
      discovered:
        'You have charted routes all across Coco Town—few visitors find this tucked-away cliffside hearth!',
      alebrije:
        'Even from inside you can spot the neon shimmer—an Alebrije just swept across the north cliff ridge!',
    },
  },
  'npc-casa-arco-e-hearth': {
    lines: [
      'Welcome to the East Star Arch Hearth Shrine, a quiet candlelit refuge beside the eastern starlight curve.',
      'Travelers walking toward the northern summit pause here to light a hearth candle and share a wish for loved ones.',
      'Step outside whenever you are ready and follow the glowing arch westward toward Mirador de las Estrellas.',
    ],
    context: {
      repeat:
        'Back beneath the East Star Arch? The shrine candles remember every traveler who pauses by our hearth.',
      district:
        'East Star Arch Hearth Shrine anchors the lofty eastern arc where starlight meets hillside lantern warmth.',
      discovered:
        'What an extraordinary journey you have logged—this high starlight shrine is a fitting highlight!',
      alebrije:
        'Look through the open doorway—an Alebrije is tracing bright wings right along the East Star Arch!',
    },
  },
  'npc-casa-reloj-hearth': {
    lines: [
      '♪ Welcome to the Clock Alley Hearth Parlor! My guitar chords keep warm company with the clocktower chimes outside.',
      'Between the station plaza and the eastern overlook, this little hearth nook is the best spot to catch a quiet serenade.',
      'Sit by the fire for a verse or two before climbing further up Callejón del Reloj.',
    ],
    context: {
      repeat:
        'Back in Clock Alley for another hearthside song? My strings are tuned right to the top-of-the-hour chime!',
      district:
        'Clock Alley Hearth Parlor nestles right along Callejón del Reloj between Estación Central and the east hillside.',
      discovered:
        'You keep splendid time across the whole city—let a gentle guitar chorus celebrate every landmark you found!',
      alebrije:
        'Hear that rush of glowing wings down Clock Alley? An Alebrije always pauses when my guitar echoes out the door!',
    },
  },
  'npc-station-mirador-oeste': {
    lines: [
      'All aboard at Estación Mirador Oeste! Our elevated cliffside platform overlooks the western terraces and canyon lanterns.',
      'Ring the station bell or wait right here on the deck—the trolley glides around the western curve every few moments.',
      'If you feel like walking instead, the stair tower beside the platform winds straight down to the west overlook.',
    ],
    context: {
      repeat:
        'Catching another trolley from Mirador Oeste? Step clear of the track edge—our next car is rounding the bend!',
      district:
        'Estación Mirador Oeste links the breezy western cliffside terraces directly into the citywide trolley loop.',
      discovered:
        'With all those districts already in your journal, a scenic ride from Mirador Oeste is the finest way to see the rest!',
      alebrije:
        'Look out over the western railing—an Alebrije is soaring right alongside our incoming trolley!',
    },
  },
  'npc-station-ciudad-baja': {
    lines: [
      'Welcome to Estación Ciudad Baja! This elevated stop connects the bustling Lower City avenues to the outer trolley ring.',
      'Keep your ticket ready on the platform—the trolley climbs straight from here toward Estación Central and the eastern hills.',
      'You can also descend either stair flight from the deck to stroll through Plaza Supermercado and Casa del Consejo below.',
    ],
    context: {
      repeat:
        'Boarding again at Ciudad Baja? Right on cue—listen for the trolley bell chiming across the Lower City!',
      district:
        'Estación Ciudad Baja rises above the eastern Lower City spine, bridging ground-level plazas with the sky-high trolley loop.',
      discovered:
        'You have explored both the lower streets and the highest peaks—no transit rider knows Coco Town better!',
      alebrije:
        'Watch the glow above the eastern viaduct—an Alebrije just swooped right past the Ciudad Baja platform!',
    },
  },
  'npc-station-mirador-velas': {
    lines: [
      'All aboard at Estación Mirador Velas! Our northern ridge platform gazes out over the golden candles of Gran Panteón.',
      'Wait right here on the deck and the next trolley will carry you westward toward the northwest cliff or east to the sanctuary.',
      'Take a moment by the railing—the summit lanterns and candlelit terraces shimmer together from this height.',
    ],
    context: {
      repeat:
        'Back on the Mirador Velas platform? Step clear of the track—the next trolley bell is echoing across the northern ridge!',
      district:
        'Estación Mirador Velas crowns the high northern trolley span directly above the candle sanctuary and starlight arches.',
      discovered:
        'You have already uncovered so many high-altitude landmarks—riding the northern crest from Velas completes the vista!',
      alebrije:
        'Look above the northern canopy—an Alebrije is drifting right past the Mirador Velas lanterns!',
    },
  },
  'npc-station-terrazas-oeste': {
    lines: [
      'Welcome to Estación Terrazas Oeste! This hillside platform links the western terraces directly to the elevated trolley ring.',
      'Have your ticket ready on the boarding deck—our trolley glides smoothly from here toward Puerta Sur and the western market.',
      'If you feel like exploring on foot, the nearby staircases wind straight down toward the Lower City and West Hills.',
    ],
    context: {
      repeat:
        'Catching another ride from Terrazas Oeste? Right on schedule—our next car is rounding the southwest curve!',
      district:
        'Estación Terrazas Oeste perches above the southwestern hillside, connecting the terraced neighborhoods to the sky loop.',
      discovered:
        'Your exploration journal spans the entire town—hopping aboard at Terrazas Oeste is the smoothest way to revisit your favorites!',
      alebrije:
        'Watch the twilight over the western slope—an Alebrije just banked right alongside our Terrazas Oeste platform!',
    },
  },
  'npc-casa-w2-hearth': {
    lines: [
      'Welcome into our West Terrace 2 Hearth Casa! Step out of the evening breeze and warm your hands beside the amber fire.',
      'From this lower hillside terrace, the lantern light from the western avenues drifts right up to our doorway.',
      'Take a quiet pause on the hearth bench before climbing onward to the higher western skywalks.',
    ],
    context: {
      repeat:
        'Back in our West Terrace 2 parlor? The hearth embers are glowing steady and the doorway lanterns are freshly lit!',
      district:
        'West Terrace 2 Hearth Casa offers a cozy lower-tier refuge just above the western plaza stairways.',
      discovered:
        'You have wandered far across Coco Town—I am delighted our lower western hearth made it into your journal!',
      alebrije:
        'Glance out past the doorway—an Alebrije just trailed glowing sparks across the West Hills outside!',
    },
  },
  'npc-casa-e2-hearth': {
    lines: [
      'Come inside East Terrace 2 Hearth Casa! A warm fire and fresh cinnamon Café de Olla are waiting by the hearth.',
      'Neighbors strolling between Estación Central and the eastern hillside stairs often stop here to trade festival stories.',
      'Rest a moment on our wooden bench before exploring the upper eastern terraces and clock alley.',
    ],
    context: {
      repeat:
        'Stopped by our East Terrace 2 hearth again? Pull up a seat—the embers are crackling bright for you!',
      district:
        'East Terrace 2 Hearth Casa nestles on the lower eastern hillside, greeting climbers with warm hearthlight.',
      discovered:
        'With so many landmarks already discovered, you have earned a peaceful cup by our eastern hearth!',
      alebrije:
        'Listen near the threshold—an Alebrije just swept its luminous wings above the lower East Hills!',
    },
  },
  'npc-casa-alebrijes-hearth': {
    lines: [
      'Welcome to the Alebrije Trail Hearth Parlor! Travelers following Sendero de los Alebrijes gather here to share sightings.',
      'I lay fresh marigold petals near the hearth so the warm scent drifts out onto the winding hillside trail.',
      'Rest on the hearth bench for a spell, then step outside to watch neon wings glide overhead.',
    ],
    context: {
      repeat:
        'Back from Sendero de los Alebrijes? Warm up by our hearth and tell me which glowing wings you spotted!',
      district:
        'Alebrije Trail Hearth Parlor sits tucked beside the curving western trail where spirit guides soar closest.',
      discovered:
        'An explorer with keen eyes! Finding this tucked-away trail parlor proves you follow every winding path.',
      alebrije:
        'Look through the open door—an Alebrije is hovering right above Sendero de los Alebrijes outside!',
    },
  },
  'npc-casa-panteon-hearth': {
    lines: [
      'Welcome to the Panteón Road Hearth Shrine—a quiet candlelit shelter along Camino del Panteón.',
      'Pilgrims walking up toward Gran Panteón de las Velas pause by this hearth to light a remembrance candle.',
      'Sit gently on the shrine bench and listen to the distant violin notes drifting down the candle road.',
    ],
    context: {
      repeat:
        'Returning to our Panteón Road shrine? Every candle you kindled beside the hearth still burns bright.',
      district:
        'Panteón Road Hearth Shrine watches quietly over the winding northern promenade leading to the candle sanctuary.',
      discovered:
        'You have walked nearly every avenue in Coco Town—may this peaceful candlelit hearth bless the rest of your journey.',
      alebrije:
        'Step to the doorway and gaze upward—an Alebrije is gliding softly over Camino del Panteón!',
    },
  },
  'npc-corridor-acantilado-n': {
    lines: [
      'Nothing beats an evening stroll along Mirador del Acantilado Norte with a warm cup of Café de Olla.',
      'From this northern cliff promenade you can see both Chocolatería Acantilado and Barrio de los Artistas glowing ahead.',
      'Pause by the stone parapet whenever you want—the night breeze carries bolero notes right up the ridge!',
    ],
    context: {
      repeat:
        'Enjoying another lap along the north cliff overlook? The skyline lights seem even brighter tonight!',
      district:
        'Mirador del Acantilado Norte links the cliffside chocolatería with the northern artists quarter.',
      discovered:
        'You have explored so much of Coco Town—this northern cliff walk is one of its finest panoramic routes.',
      alebrije: 'Look out past the cliff edge—an Alebrije is soaring across the northern canyon!',
    },
  },
  'npc-corridor-acantilado-s': {
    lines: [
      'I keep the lanterns trimmed along Mirador del Acantilado Sur so every curve from West Mirador stays golden—and just west of the terrace sits Portal del Callejón Mágico.',
      'Follow this scenic cliff path north to Chocolatería del Acantilado, or turn west at Mirador del Café Oeste into West Wizarding Village.',
      'On clear nights you can hear acoustic guitars drifting up from Plaza del Caldero Estelar and the lower terrace.',
    ],
    context: {
      repeat:
        'Crossing the south cliff overlook again? Every lantern from the balustrade to West Wizarding Village is burning bright for you!',
      district:
        'Mirador del Acantilado Sur winds high above the western valley between the cliff cafés and the gateway to West Wizarding Village.',
      discovered:
        'A seasoned cliffside traveler! Few vistas rival this quiet stretch along the western ridge.',
      alebrije:
        'Watch the twilight sky to the west—an Alebrije just banked over the south cliff overlook!',
    },
  },
  'npc-corridor-puente-cristal': {
    lines: [
      'Welcome to Puente de Cristal! Notice how the crystal-lit arches mirror the lanterns of East Rest Lounge below.',
      'This skybridge carries you effortlessly between the eastern lounge and the Sala Mirador cable-car terrace.',
      'Take a slow breath at the crest of the arch—you can watch both the trolley and the teleférico from here!',
    ],
    context: {
      repeat:
        'Back on Puente de Cristal? The crystal reflections along the bridge deck are shimmering tonight!',
      district:
        'Puente de Cristal spans the eastern canyon between East Rest Lounge and Sala Mirador.',
      discovered:
        'With so many landmarks visited, you already know Puente de Cristal offers one of the grandest crossings in town.',
      alebrije:
        'Look just above the bridge crest—an Alebrije is trailing neon sparks over Puente de Cristal!',
    },
  },
  'npc-corridor-east-lounge': {
    lines: [
      'Welcome to East Rest Lounge! Pull up a bistro chair or stroll beneath the flower gazebo whenever you need a breather.',
      'From this terrace you have a front-row view of Estación Central and the arches of Puente de Cristal.',
      'Travelers heading to Sala Mirador love pausing here for a quiet cup before crossing the crystal bridge.',
    ],
    context: {
      repeat:
        'Stopping by East Rest Lounge again? The skyline breeze and warm lamps are always ready for you.',
      district:
        'East Rest Lounge is a peaceful mid-tier terrace perched between the Marigold Vault Tunnel and Puente de Cristal.',
      discovered:
        'After discovering so many corners of Coco Town, you have more than earned a quiet rest in this lounge!',
      alebrije: 'Glance above the flower gazebo—an Alebrije just glided across East Rest Lounge!',
    },
  },
  'npc-corridor-av-mercado': {
    lines: [
      'Fresh cempasúchil petals along Avenida del Mercado! Every basket is gathered for the evening market crowds.',
      'This lively lower avenue connects Ciudad Baja Oeste straight to Mercado Express and Plaza Mercado Oeste.',
      'Follow the carnival rhythm west and you will smell fresh pan de muerto from the market plaza!',
    ],
    context: {
      repeat:
        'Strolling down Avenida del Mercado again? Take a marigold petal for luck on the rest of your walk!',
      district:
        'Avenida del Mercado is the bustling lower-city boulevard linking the central valley to the west market.',
      discovered:
        'You know every shortcut in town now—Avenida del Mercado keeps the whole lower west district humming.',
      alebrije:
        'Look up between the colorful awnings—an Alebrije is swooping above Avenida del Mercado!',
    },
  },
  'npc-corridor-rampa-baja': {
    lines: [
      'Step lightly along Rampa de la Ciudad Baja! This gentle climb links the lower east promenade straight to Estación Central.',
      'Whenever the red trolley chimes up above, commuters hurry up this ramp to catch the next departure.',
      'If you head back down the slope, Supermercado Cempasúchil and the lower hillside terraces are just ahead.',
    ],
    context: {
      repeat:
        'Climbing Rampa de la Ciudad Baja again? The station clock tower is right around the bend!',
      district:
        'Rampa de la Ciudad Baja bridges the lower east corridor and the main concourse of Estación Central.',
      discovered:
        'A true navigator of every tier! This ramp is the fastest scenic link between the lower city and the central station.',
      alebrije:
        'Look up toward the station roof—an Alebrije just streaked past Rampa de la Ciudad Baja!',
    },
  },
  'npc-corridor-cenote-teleferico': {
    lines: [
      'I patrol the crystal trail from Sendero del Cenote all the way up Puente del Teleférico!',
      'Down below, Cenote Crystal Cave shimmers with turquoise water; up ahead, Crown Hub launches the sky cable cars.',
      'Listen closely as you cross—mystic cave chimes echo softly across both bridges.',
    ],
    context: {
      repeat:
        'Walking the cenote and skybridge loop again? The turquoise glow under the bridge never gets old!',
      district:
        'Sendero del Cenote and Puente del Teleférico link the crystal cave directly to Crown Hub.',
      discovered:
        'You have charted nearly the whole city! This glowing link between the cenote and the cable cars is pure magic.',
      alebrije: 'Watch the cavern sky—an Alebrije is banking right over Puente del Teleférico!',
    },
  },
  'npc-corridor-rampas-oeste': {
    lines: [
      'All clear on both west station ramps! I loop from Rampa Estación Oeste across the platform and down Rampa Mercado Oeste.',
      'Whether you are climbing from Plaza Abuelita or heading down to Mercado Express, Estación Mercado Oeste connects them both.',
      'Pause on the platform anytime—the trolley bell rings whenever a car rounds the western curve!',
    ],
    context: {
      repeat:
        'Taking the western station ramps again? Every lantern from Plaza Abuelita to Mercado Express is shining bright!',
      district:
        'Rampa Estación Oeste and Rampa Mercado Oeste tie the lower western plazas into Estación Mercado Oeste.',
      discovered:
        'An explorer who knows every transit shortcut! These twin ramps make crossing the west district effortless.',
      alebrije: 'Look above the west station canopy—an Alebrije just swept past the ramps!',
    },
  },
  'npc-corridor-comercio-consejo': {
    lines: [
      'Dispatches for Casa del Consejo and Estación Central! I walk Paseo del Comercio and climb Cuesta del Consejo every hour.',
      'Paseo del Comercio carries the festive hum of Supermercado Cempasúchil straight to the council plaza.',
      'Keep climbing Cuesta del Consejo and you will emerge right beside Café de la Estación!',
    ],
    context: {
      repeat:
        'Crossing Paseo del Comercio and Cuesta del Consejo again? The council fountains sound lovely tonight!',
      district:
        'Paseo del Comercio and Cuesta del Consejo form the scenic southeast route from the grand market to the central station.',
      discovered:
        'With your journal nearly full, you walk these southeast avenues like a lifelong resident!',
      alebrije: 'Glance up over Casa del Consejo—an Alebrije is gliding along Cuesta del Consejo!',
    },
  },
  'npc-corridor-subida-artistas': {
    lines: [
      'I sketch the stacked lantern towers all the way up Subida de los Artistas and through Callejón de los Artistas!',
      'Every turn on this ascent reveals a new splash of marigold orange and cobalt blue across the northern hillside.',
      'Follow the alley east from the artists plaza and you will arrive right at Gran Panteón de las Velas.',
    ],
    context: {
      repeat:
        'Climbing Subida de los Artistas again? The view from the upper bend deserves a fresh canvas every night!',
      district:
        'Subida de los Artistas and Callejón de los Artistas connect the lower valley to Barrio de los Artistas and the Panteón.',
      discovered:
        'What an eye for beauty! You have wandered from the lowest alleys to the highest artist lanes.',
      alebrije:
        'Look up past the studio balconies—an Alebrije is painting neon trails above Subida de los Artistas!',
    },
  },
  'npc-corridor-subida-panteon': {
    lines: [
      'Lanterns lit from the valley floor to the candle sanctuary! I walk Subida del Panteón Este and Paseo de la Música.',
      'This eastern ascent rises smoothly toward Estación Panteón Norte before curving west along Paseo de la Música.',
      'Listen as you near the top—the warm serenade of Gran Panteón de las Velas welcomes every climber.',
    ],
    context: {
      repeat:
        'Ascending Subida del Panteón Este again? Let my lantern light guide you toward Paseo de la Música!',
      district:
        'Subida del Panteón Este and Paseo de la Música link the eastern lower valley to North Station and the Panteón.',
      discovered:
        'You have walked nearly every hillside route in Coco Town—few climbs feel as rewarding as this eastern ascent.',
      alebrije: 'Gaze above the eastern ridge—an Alebrije is soaring over Subida del Panteón Este!',
    },
  },
  'npc-corridor-suenos-panaderia': {
    lines: [
      'Warm cinnamon rolls fresh from Plaza Abuelita! I deliver along Callejón de los Sueños and Callejón de la Panadería.',
      'Callejón de los Sueños winds quietly from the lower valley, while Callejón de la Panadería leads north to the market.',
      'Follow the sweet scent of pan de muerto whenever you want to find your way back to Abuelita Coco!',
    ],
    context: {
      repeat:
        'Strolling through Dream Lane and Bakery Lane again? The evening batch just came out of the oven!',
      district:
        'Callejón de los Sueños and Callejón de la Panadería weave past Plaza Abuelita in the cozy lower west quarter.',
      discovered:
        'A true connoisseur of Coco Town backstreets! These two lantern-lit alleys hold the warmest aromas in the city.',
      alebrije:
        'Look above the bakery roofs—an Alebrije just drifted over Callejón de la Panadería!',
    },
  },
  'npc-gothic-viaduct-guard': {
    lines: [
      'Welcome to Viaducto Gótico! Keep your lantern steady as you cross these four stone arches toward Gothic Castle.',
      'Step through Portal del Castillo straight ahead and the grand stained-glass courtyard opens before you.',
      'From this high bridge you can watch both the summit observatory behind you and the clock spire ahead.',
    ],
    context: {
      repeat:
        'Crossing Viaducto Gótico once more? Every arch lantern is freshly lit for your return to the castle.',
      district:
        'Viaducto Gótico links Mirador de las Estrellas directly to the northern stronghold of Gothic Castle.',
      discovered:
        'You have wandered far across the city—now step across the arches into its loftiest northern wing!',
      alebrije:
        'Glance up above the viaduct arches—a sapphire owl Alebrije is gliding straight toward the courtyard!',
    },
  },
  'npc-gothic-courtyard-violin': {
    lines: [
      '♪ Listen to how my violin echoes off the stained glass of Patio del Castillo!',
      'North of this courtyard lies Salón de las Velas, and twin stone staircases climb up to the galleries.',
      'Pause in the center of the flagstones to hear the resonance bounce between all four corner turrets.',
    ],
    context: {
      repeat:
        'Back in Patio del Castillo for an encore? The midnight stone acoustics never lose their warmth.',
      district:
        'Patio del Castillo is the open heart of Gothic Castle, framed by rose windows and vaulted arches.',
      discovered:
        'After exploring so many lively plazas, let this moonlit courtyard serenade slow down the night.',
      alebrije:
        'Look above the battlements—a winged owl Alebrije is circling right over Patio del Castillo!',
    },
  },
  'npc-gothic-hall-keeper': {
    lines: [
      'Step softly into Salón de las Velas, where hundreds of golden candles warm the vaulted stone.',
      'Rose and cobalt glass catch every flicker along the nave, turning the hall into a lantern of memory.',
      'When you are ready to climb higher, the west and east castle stairs rise right outside our portal.',
    ],
    context: {
      repeat:
        'Returning to the stillness of Salón de las Velas? Fresh tapers are glowing along every stone alcove.',
      district:
        'Salón de las Velas is the candlelit ceremonial hall at the center of Gothic Castle.',
      discovered:
        'You have uncovered landmarks across every tier—take a quiet moment beneath these vaulted ribs.',
      alebrije:
        'Even from inside the hall you can see an Alebrije casting sapphire sparks past the tall windows!',
    },
  },
  'npc-gothic-clock-astronomer': {
    lines: [
      'Welcome to Torre del Reloj y Astronomía! Up here the great clock chimes in rhythm with the turning stars.',
      'Every gear beneath our feet keeps time for the northern galleries, ramparts, and balconies below.',
      'Look south past the stained-glass gables and you can trace the entire glowing skyline back to Marigold Bridge.',
    ],
    context: {
      repeat:
        'Climbed back up to Torre del Reloj y Astronomía? The star charts align differently every hour.',
      district:
        'Torre del Reloj y Astronomía crowns the northernmost peak of Gothic Castle above Almena Norte.',
      discovered:
        'You have reached the highest spire in the realm—few explorers chart every landmark all the way here!',
      alebrije:
        'Right beside the clock face—an owl Alebrije is banking through the starlight around our spire!',
    },
  },
  'npc-wizarding-portal-guide': {
    lines: [
      'Step right through Portal del Callejón Mágico and enter the crooked lantern lane of West Wizarding Village!',
      'Follow the cobbles of Callejón del Encanto past eleven whimsical storefronts all the way to the cauldron square.',
      'Keep an eye on the leaning gables—every window glows with warm amber, teal, and violet light.',
    ],
    context: {
      repeat:
        'Passing through Portal del Callejón Mágico again? The crooked rooftops always have a new shimmer to spot.',
      district:
        'Portal del Callejón Mágico is the enchanted stone archway linking Mirador del Café Oeste to West Wizarding Village.',
      discovered:
        'You have seen so much of Coco Town already—now let this western lane surprise you!',
      alebrije:
        'Look west past the archway—a dragonfly Alebrije is darting above the crooked chimneys!',
    },
  },
  'npc-wizarding-alley-merchant': {
    lines: [
      'Welcome to Callejón del Encanto! Our crooked storefronts stock marigold tinctures, starlight candles, and brass lanterns.',
      'Stroll past the timbered shopfronts and you will hear acoustic chords drifting out from Plaza del Caldero Estelar.',
      'Each leaning facade along this cobbled lane was crafted to catch the golden glow of the hanging lamps.',
    ],
    context: {
      repeat:
        'Browsing Callejón del Encanto once more? I just arranged fresh marigold bundles by the window!',
      district:
        'Callejón del Encanto is the winding cobbled high street running through the heart of West Wizarding Village.',
      discovered:
        'An explorer with a keen eye for curiosities! Every storefront along this lane hides a story.',
      alebrije:
        'Watch the eaves overhead—a shimmering dragonfly Alebrije just zipped down Callejón del Encanto!',
    },
  },
  'npc-wizarding-plaza-guitar': {
    lines: [
      '♪ Gather round Plaza del Caldero Estelar and let these warm acoustic chords carry through the twilight!',
      'Our crystal cauldron monument glows brightest right when the evening breeze rolls in from the western cliffs.',
      'Whether you came for curiosities or starlight tea, this square is always tuned for a midnight song.',
    ],
    context: {
      repeat:
        'Back in Plaza del Caldero Estelar for another tune? I have a fresh melody inspired by the cauldron crystals!',
      district:
        'Plaza del Caldero Estelar is the lively western square anchoring West Wizarding Village.',
      discovered:
        'You have traveled all the way to the western edge of town—let my guitar celebrate your journey!',
      alebrije:
        'Look above the crystal cauldron—a dragonfly Alebrije is dancing in time with my strumming!',
    },
  },
  'npc-wizarding-plaza-brewer': {
    lines: [
      'Care for a steaming cup of starlight marigold tea here in Plaza del Caldero Estelar?',
      'I steep cinnamon bark, citrus peel, and glowing cliffside herbs right beside the western storefronts.',
      'After walking down Callejón del Encanto, a fragrant brew beneath the floating candles restores every step.',
    ],
    context: {
      repeat:
        'Returning to Plaza del Caldero Estelar for a second infusion? This kettle is freshly spiced with star anise!',
      district:
        'Plaza del Caldero Estelar gathers travelers, musicians, and tea brewers at the west end of Callejón del Encanto.',
      discovered:
        'You have explored far and wide across the city—sit a spell and savor our signature village blend.',
      alebrije:
        'Look up past the lantern posts—a dragonfly Alebrije is scattering amber sparks over the square!',
    },
  },
  'npc-wizarding-plaza-violin': {
    lines: [
      '♪ Aurelio sets the guitar pulse beside the cauldron, and my violin weaves starlight harmonies right on top!',
      'Stand near the crystal cauldron monument and hear how our duet echoes off the crooked square storefronts.',
      'Whenever twilight deepens over the western cliffs, we tune up for a fresh waltz around the glowing embers.',
    ],
    context: {
      repeat:
        'Back for an encore at Plaza del Caldero Estelar? Our cauldron duet has a lively new refrain ready!',
      district:
        'Plaza del Caldero Estelar rings with acoustic guitar and violin melodies beneath the floating candles.',
      discovered:
        'You have heard music across the entire city—now savor our intimate twilight ensemble at the western edge!',
      alebrije:
        'Watch the crystal glow above us—a dragonfly Alebrije is swooping in rhythm with my bow!',
    },
  },
  'npc-wizarding-alley-chandler': {
    lines: [
      'Welcome to my candle workshop on Callejón del Encanto! Every taper here is dipped with beeswax and marigold oil.',
      'Those warm amber windows up and down the crooked street? Half of them burn my slow-melting starlight candles.',
      'Pause by the doorway when Botánica Marisol passes—we love trading lantern wicks for fresh spice bundles.',
    ],
    context: {
      repeat:
        'Drawn back by the beeswax glow on Callejón del Encanto? I just lit a fresh row of amber lanterns!',
      district:
        'Callejón del Encanto glows all night thanks to the crooked candle shops and brass street lamps.',
      discovered:
        'A seasoned explorer deserves a bright lantern—carry this warm candle glow down to the cauldron square!',
      alebrije:
        'Look above the crooked gables—a dragonfly Alebrije is chasing the candlelight down the lane!',
    },
  },
  'npc-wizarding-alley-herbalist': {
    lines: [
      'Step close to the awning—dried marigold petals, star anise, and cliffside sage scent this whole stretch of the alley!',
      'I keep small glass vials of moonlight tea leaves ready for travelers strolling between the gateway and the square.',
      'Follow the crooked cobbles west from here and the cauldron plaza musicians will greet you in just a few steps.',
    ],
    context: {
      repeat:
        'Returning to my herb stall along Callejón del Encanto? A fresh bundle of cinnamon bark just arrived!',
      district:
        'Our mid-alley storefronts anchor Callejón del Encanto between Portal del Callejón Mágico and the square.',
      discovered:
        'You have wandered far across Coco Town—let these fragrant village herbs refresh your journey!',
      alebrije:
        'Glance up past the timbered eaves—a glowing dragonfly Alebrije just drifted over my marigold baskets!',
    },
  },
  'npc-wizarding-square-west-keeper': {
    lines: [
      'Welcome to the western bookshop of Plaza del Caldero Estelar! Our shelves hold star charts, songbooks, and village lore.',
      'From this western threshold you get the clearest view straight across the crystal cauldron toward Callejón del Encanto.',
      'Browse the glowing front display anytime—travelers love reading here while the plaza duet plays across the cobbles.',
    ],
    context: {
      repeat:
        'Back at the western bookshop? I set aside a newly bound constellation atlas right by the lantern!',
      district:
        'This tall western storefront frames Plaza del Caldero Estelar right at the edge of the village square.',
      discovered:
        'With all the landmarks you have charted, you could author a whole travelogue for our front shelf!',
      alebrije:
        'Look across the cauldron monument—a dragonfly Alebrije is gliding straight past our upper gable!',
    },
  },
  'npc-wizarding-square-north-keeper': {
    lines: [
      'Good evening from the northern curio shop! Brass astrolabes, painted lanterns, and whistling teapots fill our windows.',
      'Look south from this storefront and you can watch the cauldron crystals shimmer beside the evening musicians.',
      'Camila the square courier stops by every lap to deliver fresh parcels from the alley shops.',
    ],
    context: {
      repeat:
        'Checking the north curio window again? I just polished a vintage brass compass from the clock tower!',
      district:
        'The northern crooked storefront watches over Plaza del Caldero Estelar and its glowing cauldron plaza.',
      discovered:
        'A true collector of memories! Few travelers explore every corner all the way to our northern square shop.',
      alebrije:
        'Look right above the north roofline—a dragonfly Alebrije is banking over the glowing square!',
    },
  },
  'npc-wizarding-square-courier': {
    lines: [
      'Making my evening rounds around Plaza del Caldero Estelar—west bookshop, north curios, south apothecary, and back!',
      'I carry fresh parchment scrolls and spiced tea parcels between the three square storefronts and the alley entrance.',
      'Wave to the musicians as we pass the east arch—their guitar and violin duet keeps my footsteps brisk!',
    ],
    context: {
      repeat:
        'Crossing paths again on the square loop? Every storefront around the cauldron has a fresh parcel tonight!',
      district:
        'My perimeter route links all three crooked storefronts of Plaza del Caldero Estelar with Callejón del Encanto.',
      discovered:
        'You travel almost as fast as a village courier—have you visited every storefront around the cauldron yet?',
      alebrije:
        'Look overhead along my route—a dragonfly Alebrije is racing me from the south shop to the west gable!',
    },
  },
};
