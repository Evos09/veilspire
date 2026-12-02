// Bestiary. Author: Claude (the beasts follow assets_src/bestiary_spec.json).
// `archetype` picks the procedural body (world/Mobs.js BODIES) until a GLB exists at public/assets/mobs/<id>.glb,
// which then replaces it automatically.
// `behavior`: grazer (wanders, flees later), roamer (wanders wide), territorial (patrols
// its zone, will aggro the player later), flyer (circles overhead), floater (bobs/drifts),
// warden (floor boss, idles in its arena).
// `prompt` feeds tools/generate_assets.py (concept art -> image-to-3D).
// The beasts are all made-up animals and beast-folk (no insects, no machines). Their Blender models
// (tools/blender/beasts/) are authored in metres, so they carry `native: true` with the body `plan` / `shape`
// and standing `height` (m at scale 1): the game uses the model at its own size instead of fitting it to the
// procedural body. `weapon`: the sword item (data/items.js) a beast-folk carries in its right hand and always drops.
// `colors` = [main, accent]: coat / skin and glow / markings (the procedural bodies read both).

const STYLE = 'fantasy MMORPG creature, full body, centered, plain white background, game asset concept art, highly detailed';

export const MOBS = {
  // ---- Stratum 1: Verdant Cradle
  thornback_boar: { name: 'Thornback Boar', archetype: 'quadruped', level: 1, hp: 60, atk: 6, behavior: 'grazer',
    colors: ['#6b4a30', '#4f8a34'], scale: 1.0, drops: ['Boar Hide', 'Thorn Bristle'],
    lore: 'Brambles grow straight out of its spine. It only charges when cornered.',
    prompt: 'a stocky wild boar with curved ivory tusks and thorny green bramble vines growing along its spine',
    native: true, plan: 'quadruped', shape: 'hoofed', height: 1.1 },
  puffcap_hare: { name: 'Puffcap Hare', archetype: 'quadruped', level: 2, hp: 40, atk: 4, behavior: 'grazer',
    colors: ['#e8dcc0', '#d8704a'], scale: 0.8, drops: ['Puffcap Fluff'],
    lore: 'A hare the size of a calf. The toadstools on its ears are harmless. Probably.',
    prompt: 'a plump oversized cream hare with long drooping ears tipped with red spotted toadstool caps',
    native: true, plan: 'quadruped', shape: 'hopper', height: 0.9 },
  tanuki_bandit: { name: 'Tanuki Bandit', archetype: 'humanoid', level: 3, hp: 45, atk: 8, behavior: 'territorial',
    colors: ['#7a5a3a', '#2a2420'], scale: 1.0, drops: ['Tanuki Leaf'],
    lore: 'Raccoon-dogs who learned that travellers carry more than acorns.',
    prompt: 'a pot-bellied raccoon-dog bandit standing upright, black eye mask, ringed bushy tail, battered straw hat, holding a short sword',
    native: true, plan: 'biped', shape: 'upright', height: 1.35, weapon: 'bandit_wakizashi' },
  grovekeeper_aurox: { name: 'Grovekeeper Aurox', archetype: 'quadruped', level: 10, hp: 4200, atk: 45, behavior: 'warden',
    colors: ['#4a3b2a', '#6dbb4a'], scale: 4.2, drops: ['Aurox Antler', 'Beacon Shard I'],
    lore: 'The first Warden: a colossal antlered bull whose horns are a living grove.',
    prompt: 'a colossal ancient bull with a whole tree grove growing from its antlers, moss-covered, boss monster' },

  // ---- Stratum 2: Sunken Marches
  bog_lurker: { name: 'Bog Lurker', archetype: 'quadruped', level: 11, hp: 180, atk: 18, behavior: 'territorial',
    colors: ['#3d4a2b', '#e8d84a'], scale: 1.1, drops: ['Lurker Slime Gland'],
    lore: 'A frog-like ambusher that sits half-sunk, pretending to be a log.',
    prompt: 'a low wide frog-crocodile swamp ambusher with a huge gaping mouth, bulging glowing yellow eyes and a warty mossy back',
    native: true, plan: 'quadruped', shape: 'sprawl', height: 0.7 },
  mire_bat: { name: 'Mire Bat', archetype: 'bird', level: 12, hp: 90, atk: 22, behavior: 'flyer',
    colors: ['#3a3228', '#d8b33a'], scale: 0.9, drops: ['Bat Wing Membrane'],
    lore: 'It hangs under the reed roofs by day. At dusk the whole marsh squeaks.',
    prompt: 'a large fox-faced bat with huge upright ears, glowing yellow eyes and leathery brown membrane wings',
    native: true, plan: 'winged', shape: 'bat', height: 0.8 },
  kappa_reaver: { name: 'Kappa Reaver', archetype: 'humanoid', level: 14, hp: 420, atk: 26, behavior: 'roamer',
    colors: ['#4a7a4a', '#9fd8c8'], scale: 1.2, drops: ['Kappa Shell Shard'],
    lore: 'River imps grown mean and tall. Never bow to one: the water in its head dish is its strength.',
    prompt: 'a tall green turtle-like kappa river warrior with a domed shell, a hooked beak and a water dish on its head, holding a short sword',
    native: true, plan: 'biped', shape: 'upright', height: 1.5, weapon: 'kappa_wakizashi' },
  drowned_matriarch: { name: 'The Drowned Matriarch', archetype: 'serpent', level: 20, hp: 9800, atk: 70, behavior: 'warden',
    colors: ['#24403f', '#6fd6c2'], scale: 3.5, drops: ['Matriarch Scale', 'Beacon Shard II'],
    lore: 'A vast eel-serpent crowned with lily pads, mother of every lurker in the marsh.',
    prompt: 'a gigantic swamp sea serpent with a crown of lily pads and glowing teal markings, boss monster' },

  // ---- Stratum 3: Amberwood
  barkhide_stag: { name: 'Barkhide Stag', archetype: 'quadruped', level: 21, hp: 380, atk: 30, behavior: 'grazer',
    colors: ['#6b4a2a', '#ffa53a'], scale: 1.3, drops: ['Amber Antler'],
    lore: 'Its hide is literal bark; its antlers drip amber sap.',
    prompt: 'a tall elegant stag with bark-textured hide and huge branching antlers dripping glowing amber sap, maple leaves',
    native: true, plan: 'quadruped', shape: 'hoofed', height: 1.7 },
  cinder_fox: { name: 'Cinder Fox', archetype: 'quadruped', level: 23, hp: 260, atk: 38, behavior: 'territorial',
    colors: ['#c2451e', '#ffd08a'], scale: 0.8, drops: ['Ember Tail'],
    lore: 'Its tails smoulder like a leaf pile. It leaves scorched pawprints behind.',
    prompt: 'a slender red kitsune fox with huge ears, black socks and three bushy tails with glowing ember tips',
    native: true, plan: 'quadruped', shape: 'paw', height: 0.8 },
  akaguma_ronin: { name: 'Akaguma Ronin', archetype: 'humanoid', level: 24, hp: 300, atk: 34, behavior: 'territorial',
    colors: ['#8a3a1e', '#e8c040'], scale: 1.3, drops: ['Red Bear Pelt'],
    lore: 'A red bear that walked out of the war with a dead lord\'s sword and never put it down.',
    prompt: 'a huge hunched red bear standing upright in a torn dark samurai haori with one lacquered shoulder plate, holding a long nodachi',
    native: true, plan: 'biped', shape: 'brute', height: 2.0, weapon: 'akaguma_nodachi' },
  elder_thornwyrm: { name: 'Elder Thornwyrm', archetype: 'serpent', level: 30, hp: 16500, atk: 95, behavior: 'warden',
    colors: ['#4a2e1a', '#ff9a3a'], scale: 4.0, drops: ['Thornwyrm Heartwood', 'Beacon Shard III'],
    lore: 'An ancient wyrm of bramble and heartwood coiled around the oldest tree.',
    prompt: 'an ancient wyrm dragon made of brambles and heartwood with autumn leaves, boss monster' },

  // ---- Stratum 4: Glasswind Steppes
  prism_hawk: { name: 'Prism Hawk', archetype: 'bird', level: 31, hp: 340, atk: 44, behavior: 'flyer',
    colors: ['#6a8aaa', '#b5f0ff'], scale: 0.9, drops: ['Prism Feather'],
    lore: 'Its crystal feathers split sunlight into blinding rainbows.',
    prompt: 'a large slate-blue hawk whose long flight feathers end in glowing translucent crystal tips',
    native: true, plan: 'winged', shape: 'bird', height: 0.9 },
  shardback_lizard: { name: 'Shardback Lizard', archetype: 'quadruped', level: 33, hp: 520, atk: 40, behavior: 'grazer',
    colors: ['#5a6a7a', '#b5f0ff'], scale: 1.0, drops: ['Shard Scale'],
    lore: 'It basks until its crystal spines ring like chimes.',
    prompt: 'a long monitor lizard with banded slate-grey scales and a double row of glowing pale-blue quartz crystal spines',
    native: true, plan: 'quadruped', shape: 'sprawl', height: 0.8 },
  gale_tengu: { name: 'Gale Tengu', archetype: 'humanoid', level: 34, hp: 380, atk: 50, behavior: 'territorial',
    colors: ['#1a1e2a', '#8fd0ff'], scale: 1.1, drops: ['Tengu Feather'],
    lore: 'Crow-headed swordsmen of the high steppe. They teach no one, and duel everyone.',
    prompt: 'a crow-headed tengu swordsman with glossy black feathers, folded crow wings, a dark robe and red lacquered armour, holding a tachi',
    native: true, plan: 'biped', shape: 'upright', height: 1.8, weapon: 'tengu_tachi' },
  stormglass_roc: { name: 'Stormglass Roc', archetype: 'bird', level: 40, hp: 24000, atk: 120, behavior: 'warden',
    colors: ['#4a6a8a', '#cfefff'], scale: 4.5, drops: ['Stormglass Plume', 'Beacon Shard IV'],
    lore: 'A giant bird of storm and glass that nests on the tallest crystal spire.',
    prompt: 'a giant roc bird made of stormy glass with lightning inside its wings, boss monster' },

  // ---- Stratum 5: Emberdeep Caldera
  magma_salamander: { name: 'Magma Salamander', archetype: 'quadruped', level: 41, hp: 600, atk: 58, behavior: 'roamer',
    colors: ['#2a2224', '#ff6a1a'], scale: 1.2, drops: ['Molten Gel'],
    lore: 'Its skin cools to stone between eruptions and cracks open when it is angry.',
    prompt: 'a big basalt-grey newt salamander with glowing orange lava cracks, ember-glowing feathery gills and a flat paddle tail',
    native: true, plan: 'quadruped', shape: 'sprawl', height: 0.8 },
  ash_oni: { name: 'Ash Oni', archetype: 'humanoid', level: 43, hp: 1100, atk: 64, behavior: 'territorial',
    colors: ['#8a3a2a', '#ff7a2a'], scale: 1.6, drops: ['Ash Core'],
    lore: 'Ogres of the caldera, soot-red and smouldering, who laugh when the ground shakes.',
    prompt: 'a hulking brick-red oni ogre with curved horns, a white mane and beard, jutting tusks and a tiger-striped loincloth, holding a huge cleaver sword',
    native: true, plan: 'biped', shape: 'brute', height: 2.4, weapon: 'oni_cleaver' },
  cinder_drake: { name: 'Cinder Drake', archetype: 'bird', level: 45, hp: 800, atk: 70, behavior: 'flyer',
    colors: ['#3a1a14', '#ff9a3a'], scale: 1.2, drops: ['Drake Ember Scale'],
    lore: 'A small dragon that nests in the vents and hunts in the smoke.',
    prompt: 'a charcoal-scaled wyvern drake with swept-back horns, a glowing orange underbelly and ember-edged membrane wings',
    native: true, plan: 'winged', shape: 'drake', height: 1.2 },
  pyrelord_vulkara: { name: 'Pyrelord Vulkara', archetype: 'golem', level: 50, hp: 36000, atk: 150, behavior: 'warden',
    colors: ['#1a1414', '#ff4a1a'], scale: 4.8, drops: ['Vulkara Heartstone', 'Beacon Shard V'],
    lore: 'A titan of obsidian armor with a volcano for a crown.',
    prompt: 'a titanic obsidian armored fire titan with a volcano crown, lava flowing, boss monster' },

  // ---- Stratum 6: Frostveil Tundra
  frostfang_wolf: { name: 'Frostfang Wolf', archetype: 'quadruped', level: 51, hp: 900, atk: 80, behavior: 'territorial',
    colors: ['#d8e4ee', '#6fb4ff'], scale: 1.1, drops: ['Frostfang Pelt'],
    lore: 'The pack hunts in blizzards; you hear the howl a moment after the bite.',
    prompt: 'a big white wolf with a shaggy ruff, ice-blue eyes, icy fangs and frost crystals clinging to its shoulders',
    native: true, plan: 'quadruped', shape: 'paw', height: 1.1 },
  rime_ape: { name: 'Rime Ape', archetype: 'humanoid', level: 53, hp: 1000, atk: 92, behavior: 'roamer',
    colors: ['#e8eef4', '#8ad8ff'], scale: 1.4, drops: ['Rime Fur'],
    lore: 'A snow ape that hurls itself down slopes to bury whatever it cannot catch.',
    prompt: 'a hunched yeti snow ape with very long arms, shaggy white fur clumped with icicles and a bare blue-grey face',
    native: true, plan: 'biped', shape: 'knuckle', height: 2.0 },
  tundra_behemoth: { name: 'Tundra Behemoth', archetype: 'quadruped', level: 55, hp: 2400, atk: 88, behavior: 'grazer',
    colors: ['#6a5040', '#bfe8ff'], scale: 2.3, drops: ['Behemoth Tusk'],
    lore: 'A walking hill of wool. Harmless, until something threatens its calf.',
    prompt: 'a woolly mammoth-like giant with four curving ivory tusks, a long trunk and shaggy brown fur dusted with snow',
    native: true, plan: 'quadruped', shape: 'hoofed', height: 2.6 },
  hoarfrost_colossus: { name: 'The Hoarfrost Colossus', archetype: 'golem', level: 60, hp: 52000, atk: 180, behavior: 'warden',
    colors: ['#e8eef4', '#8fe0ff'], scale: 5.2, drops: ['Colossus Ice Heart', 'Beacon Shard VI'],
    lore: 'A colossal frost ape old as the glacier. Ice has grown over it like armour.',
    prompt: 'a colossal hunched frost ape with a glacier-blue face, an icicle beard and plates of clear blue glacier ice armouring its shoulders and back, boss monster',
    native: true, plan: 'biped', shape: 'knuckle', height: 2.3 },

  // ---- Stratum 7: Mirage Dunes
  jackal_raider: { name: 'Jackal Raider', archetype: 'humanoid', level: 61, hp: 1300, atk: 100, behavior: 'territorial',
    colors: ['#c89a5a', '#3aa8a0'], scale: 1.2, drops: ['Jackal Fang'],
    lore: 'Desert raiders with jackal faces who strike caravans at noon, when the heat blinds.',
    prompt: 'a tall jackal-headed desert raider with huge gold-ringed ears, a plum head scarf and a sand tunic with a teal sash, holding a scimitar',
    native: true, plan: 'biped', shape: 'upright', height: 1.9, weapon: 'jackal_scimitar' },
  sand_serpent: { name: 'Sand Serpent', archetype: 'serpent', level: 63, hp: 1600, atk: 108, behavior: 'roamer',
    colors: ['#c89a5a', '#6a3a1a'], scale: 1.4, drops: ['Serpent Scale'],
    lore: 'It swims through the dunes like water and surfaces under your feet.',
    prompt: 'a great horned sand wyrm with brown diamond-banded scales, pale belly plates and a flaring frilled hood',
    native: true, plan: 'serpent', shape: 'wyrm', height: 1.0 },
  glasshorn_oryx: { name: 'Glasshorn Oryx', archetype: 'quadruped', level: 64, hp: 1000, atk: 96, behavior: 'grazer',
    colors: ['#f0e8d8', '#9ff0e8'], scale: 1.1, drops: ['Glass Horn'],
    lore: 'Its horns are fused desert glass. Traders in Sahl pay well for an unbroken pair.',
    prompt: 'a white desert oryx antelope with a black face mask and two very long straight horns of translucent sea-glass green',
    native: true, plan: 'quadruped', shape: 'hoofed', height: 1.5 },
  sultan_scarabex: { name: 'The Sand Sultan', archetype: 'quadruped', level: 70, hp: 72000, atk: 210, behavior: 'warden',
    colors: ['#c8904a', '#ffcf3a'], scale: 4.6, drops: ['Sultan Carapace', 'Beacon Shard VII'],
    lore: 'A lion as large as a palace, armoured in gold plates shaped like a scarab\'s shell. Governor Rashan\'s lion.',
    prompt: 'a colossal tawny desert lion with a braided dark-gold mane, a jewelled gold collar and golden scarab-shell armour plates on its back, boss monster',
    native: true, plan: 'quadruped', shape: 'paw', height: 1.7 },

  // ---- Stratum 8: Lantern Archipelago
  shellback_otter: { name: 'Shellback Otter', archetype: 'quadruped', level: 71, hp: 1800, atk: 118, behavior: 'grazer',
    colors: ['#5a3a2a', '#ff8a7a'], scale: 1.1, drops: ['Reef Shell'],
    lore: 'It wears the shells of what it eats, and it has eaten a great many clams.',
    prompt: 'a large sleek sea otter armoured with coral-pink shell plates and barnacles on its back, strands of kelp',
    native: true, plan: 'quadruped', shape: 'otter', height: 0.9 },
  lantern_ray: { name: 'Lantern Ray', archetype: 'wisp', level: 73, hp: 1200, atk: 130, behavior: 'floater',
    colors: ['#1a3a4a', '#6affe0'], scale: 1.2, drops: ['Glow Membrane'],
    lore: 'It swims through the night air as if it were the sea. Follow the lantern and it swims closer.',
    prompt: 'a floating manta ray with a dark teal back covered in glowing aqua spots, a white belly, a whip tail and a glowing violet lantern lure',
    native: true, plan: 'ray', shape: 'manta', height: 0.6 },
  reef_sharkkin: { name: 'Reefblade Shark-kin', archetype: 'humanoid', level: 75, hp: 3200, atk: 124, behavior: 'territorial',
    colors: ['#5a7a8a', '#ff8a7a'], scale: 1.4, drops: ['Coral Core'],
    lore: 'Hammerhead warriors who walk out of the surf at low tide to take what the tide did not.',
    prompt: 'a hammerhead shark-folk warrior with grey-blue skin, a tall dorsal fin, pink coral shoulder armour and a seaweed loincloth, holding a longsword',
    native: true, plan: 'biped', shape: 'upright', height: 2.1, weapon: 'reefblade' },
  leviathan_moray: { name: 'Leviathan Moray', archetype: 'serpent', level: 80, hp: 95000, atk: 240, behavior: 'warden',
    colors: ['#1a2a4a', '#4affd8'], scale: 5.5, drops: ['Leviathan Fang', 'Beacon Shard VIII'],
    lore: 'A moray eel the size of an island, lined with lantern-lights.',
    prompt: 'a gigantic moray eel sea monster with rows of bioluminescent lanterns along its body, boss monster' },

  // ---- Stratum 9: Clockwork Ruins
  brassmane_baboon: { name: 'Brassmane Baboon', archetype: 'humanoid', level: 81, hp: 2600, atk: 140, behavior: 'territorial',
    colors: ['#7a6a4a', '#e84a3a'], scale: 1.4, drops: ['Sentinel Gear'],
    lore: 'Troops of baboons live in the ruins and wear the dead machines\' brass like trophies.',
    prompt: 'a hunched baboon warrior with a red nose, a huge shaggy olive-grey mane and a scavenged brass collar, pauldron and bracers, holding a katana',
    native: true, plan: 'biped', shape: 'knuckle', height: 1.9, weapon: 'ruin_katana' },
  rust_hound: { name: 'Rust Hound', archetype: 'quadruped', level: 83, hp: 2000, atk: 150, behavior: 'roamer',
    colors: ['#7a4a30', '#ffb03a'], scale: 1.0, drops: ['Rusted Collar'],
    lore: 'Hounds of the old clockmakers, gone feral. They still wear their masters\' collars.',
    prompt: 'a lean long-legged rust-coloured sighthound with glowing amber eyes and a spiked brass collar',
    native: true, plan: 'quadruped', shape: 'paw', height: 1.1 },
  spark_lemur: { name: 'Spark Lemur', archetype: 'wisp', level: 84, hp: 1500, atk: 160, behavior: 'floater',
    colors: ['#4a5a6a', '#3a8aff'], scale: 0.8, drops: ['Static Mote'],
    lore: 'It stores lightning in its tail and glides from ruin to ruin on the static.',
    prompt: 'a big-eyed grey lemur glider with gliding membranes between its limbs and a very long ringed tail crackling with electric blue light',
    native: true, plan: 'glider', shape: 'glider', height: 0.8 },
  unwound_automaton: { name: 'The Unwound Beast', archetype: 'quadruped', level: 90, hp: 130000, atk: 270, behavior: 'warden',
    colors: ['#4a3a2e', '#ffcf6a'], scale: 5.0, drops: ['Mainspring of ORRERY', 'Beacon Shard IX'],
    lore: 'The clockmakers\' great ox, still harnessed to the machine that was meant to keep time forever.',
    prompt: 'a colossal ancient ox-beast with enormous brass-capped horns, glowing amber eyes and a broken bronze clockwork harness with a great gear and spring on its back, boss monster',
    native: true, plan: 'quadruped', shape: 'hoofed', height: 2.0 },

  // ---- Stratum 10: Duskbloom Garden
  nightbloom_panther: { name: 'Nightbloom Panther', archetype: 'quadruped', level: 91, hp: 3000, atk: 175, behavior: 'territorial',
    colors: ['#1e1a2a', '#ff7ad8'], scale: 1.3, drops: ['Nightbloom Pelt'],
    lore: 'Flowers bloom in its coat at dusk and close when it has fed.',
    prompt: 'a sleek black panther with glowing violet eyes whose rosettes are glowing pink night-blooming flowers',
    native: true, plan: 'quadruped', shape: 'paw', height: 1.1 },
  dusk_owl: { name: 'Dusk Owl', archetype: 'bird', level: 92, hp: 2200, atk: 168, behavior: 'flyer',
    colors: ['#6a5a8a', '#fff0c0'], scale: 1.0, drops: ['Moonpowder'],
    lore: 'A great owl whose wing-dust glows like moonlight. It hunts what it hears in your dreams.',
    prompt: 'a great horned owl with lavender-grey plumage, huge glowing pale-gold eyes and softly glowing moon-pale wing bands',
    native: true, plan: 'winged', shape: 'bird', height: 1.0 },
  thorn_knight: { name: 'Thorn Knight', archetype: 'humanoid', level: 94, hp: 4200, atk: 190, behavior: 'territorial',
    colors: ['#4a3a2a', '#e04a7a'], scale: 1.4, drops: ['Rose Gauntlet'],
    lore: 'Stag-headed knights of the vale, sworn to a garden no one else can see. It bows before it fights.',
    prompt: 'a stag-headed knight with antlers wrapped in thorny rose vines, dark bronze-green lamellar armour overgrown with roses and a tattered cape, holding a katana',
    native: true, plan: 'biped', shape: 'upright', height: 2.1, weapon: 'thorn_katana' },
  faceless_gardener: { name: 'The Gardener Without a Face', archetype: 'humanoid', level: 100, hp: 180000, atk: 320, behavior: 'warden',
    colors: ['#1a1a2a', '#ffb0e0'], scale: 4.4, drops: ['Gardener’s Shears', 'Beacon Shard X'],
    lore: 'A tall, gentle figure in a sunhat with a blank porcelain face. It speaks in borrowed voices.',
    prompt: 'a tall eerie gardener figure with a blank porcelain mask face and wide sunhat, holding giant shears, flowers, boss monster' },

  // ---- the Hollow Choir (story/Chapters.ts places them; world/Duelist.js gives them human bodies and white masks).
  // behavior 'duelist': they never wander or come on their own; the story puts them where they stand
  ren_asagiri: { name: 'Ren Asagiri, the Cantor', archetype: 'humanoid', level: 48, hp: 9000, atk: 120, behavior: 'duelist',
    colors: ['#17151d', '#f1ede4'], scale: 1.0, drops: [],
    lore: 'Hayame\'s student before you. He leads the Hollow Choir and wears a white lacquered mask with no mouth.',
    prompt: 'a lean samurai in near-black robes and hakama wearing a plain white lacquered mask with no mouth, holding a tachi' },
  choir_acolyte: { name: 'Hollow Choir Ronin', archetype: 'humanoid', level: 15, hp: 520, atk: 30, behavior: 'duelist',
    colors: ['#8e8c94', '#f1ede4'], scale: 1.0, drops: ['Choir Mask'],
    lore: 'Masked ronin who believe that forgetting is mercy. They keep the Wardens bound and feed the Pale.',
    prompt: 'a ronin in ash-grey robes and a straw hat over a white lacquered mask, holding a short sword' },
};

// `food`: the meat a beast leaves besides its `drops` (player/Combat.js onKill puts it on the ground):
// [item id (data/foods.ts), chance 0..1, count]. Bigger beasts give better cuts; the Wardens' are a feast.
// The upright beast-folk who carry swords (tanuki, kappa, akaguma, tengu, oni, jackal, shark-kin, baboon, thorn
// knight), the apes, and the creatures nobody would eat (bat, lemur, ray) leave none.
const FOOD = {
  thornback_boar: [['raw_meat', 0.7]], puffcap_hare: [['raw_meat', 0.55], ['wild_mushroom', 0.3]],
  grovekeeper_aurox: [['gourmet_meat', 1, 3], ['prime_meat', 1, 4]],
  bog_lurker: [['scaly_tail', 0.5]], drowned_matriarch: [['river_eel', 1, 3], ['scaly_tail', 1, 3]],
  barkhide_stag: [['prime_meat', 0.6], ['raw_meat', 0.4]], cinder_fox: [['raw_meat', 0.4]],
  elder_thornwyrm: [['matsutake', 1, 3], ['chestnut', 1, 4]],
  prism_hawk: [['bird_drumstick', 0.7]], shardback_lizard: [['scaly_tail', 0.6]], stormglass_roc: [['bird_drumstick', 1, 5], ['gourmet_meat', 1, 2]],
  magma_salamander: [['scaly_tail', 0.6]], cinder_drake: [['prime_meat', 0.4], ['scaly_tail', 0.4]],
  frostfang_wolf: [['raw_meat', 0.6]], tundra_behemoth: [['prime_meat', 0.9, 2], ['gourmet_meat', 0.45]],
  sand_serpent: [['scaly_tail', 0.7, 2]], glasshorn_oryx: [['prime_meat', 0.7]], sultan_scarabex: [['gourmet_meat', 1, 3], ['prime_meat', 1, 3]],
  shellback_otter: [['raw_meat', 0.4], ['clam', 0.5, 2]], leviathan_moray: [['river_eel', 1, 4], ['glowfin', 1, 2]],
  rust_hound: [['raw_meat', 0.5]], unwound_automaton: [['gourmet_meat', 1, 4], ['prime_meat', 1, 4]],
  nightbloom_panther: [['prime_meat', 0.5]], dusk_owl: [['bird_drumstick', 0.7]], faceless_gardener: [['dusk_berry', 1, 4], ['glowcap', 1, 3]],
};

for (const [id, m] of Object.entries(MOBS)) {
  m.id = id;
  m.fullPrompt = `${m.prompt}, ${STYLE}`;
  if (FOOD[id]) m.food = FOOD[id];
}

// Archetype pools used by procedurally templated strata (11+): beasts only, no insects, slimes or golems
// (the golem body stays in world/Mobs.js as the Wardens' fallback).
export const ARCHETYPES = ['quadruped', 'wisp', 'bird', 'serpent', 'humanoid'];
