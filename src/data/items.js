// Every item in the game. Pure data (no three.js).
//   weapon : data/weapons.js. cls picks the swing set, dmg = base damage per hit; ammo: the arrows a bow shoots
//   head / body / charm : armour pieces (def = damage reduction points, look = mesh variant)
//   food : restores HP when used (the foraged ingredients, meats and most cooked dishes are listed in data/foods.ts)
//   material : monster drops (generated from MOBS[*].drops below)
//   tool : the fishing rod (world/Fishing.ts)
import { MOBS } from './mobs.js';
import { FOODS, lavishAll, rideAll } from './foods.js';
import { WEAPON_CLASSES, WEAPON_LIST, ARROWS } from './weapons.js';

export const RARITY = {
  common: { name: 'Common', color: '#d8d4cc' },
  fine: { name: 'Fine', color: '#6ad08a' },
  rare: { name: 'Rare', color: '#5aa8ff' },
  legendary: { name: 'Legendary', color: '#ffb840' },
};

// The weapons (swords, spears, axes, clubs, daggers, bows): their classes, stats and shapes are in data/weapons.js
export { WEAPON_CLASSES };

const A = (id, name, type, def, rarity, desc, look, extra = {}) => ({ id, name, type, def, rarity, desc, look, ...extra });

const LIST = [
  ...WEAPON_LIST,
  ARROWS,

  // ---- armour
  A('straw_kasa', 'Straw Kasa', 'head', 1, 'common', 'A wide straw hat. Keeps off sun, rain and curious eyes.', 'kasa'),
  A('ronin_mask', 'Kasa and Road Mask', 'head', 2, 'common', 'The straw kasa with a charcoal cloth drawn up over nose and mouth: road dust, cold wind, and nobody need know your face.', 'kasa_mask'),
  A('hachimaki', 'Hachimaki', 'head', 2, 'common', 'A white headband tied tight before a duel.', 'hachimaki'),
  A('ronin_hood', 'Road Hood', 'head', 3, 'common', 'Dark hemp drawn over the head and down to the collar, the face left open. Dust, sleet and the evening chill stay outside it.', 'hood'),
  A('jingasa', 'Lacquered Jingasa', 'head', 5, 'fine', 'A flat iron war hat, black lacquer over steel.', 'jingasa'),
  A('kabuto', 'Crested Kabuto', 'head', 10, 'rare', 'A samurai helmet with a gilded crescent crest.', 'kabuto'),
  A('travel_robe', 'Travelling Robe', 'body', 2, 'common', 'Hemp robe and hakama. Light, quiet, patched many times.', 'robe'),
  A('ashigaru_do', 'Ashigaru Dō', 'body', 8, 'fine', 'A foot-soldier\'s lacquered chest plate.', 'do'),
  A('o_yoroi', 'Ō-yoroi of the Ember Dojo', 'body', 18, 'rare', 'Full laced armour with great shoulder plates. Heavy, but it turns a boar\'s tusk.', 'oyoroi'),
  // the wayfarer's other clothes (player/Outfits.ts, tools/blender/build_outfits.py): sets of a body piece, arm guards and
  // what goes on the legs and feet; arms / legs: slots of their own (Inventory.equip), empty = his own bracers and hakama
  A('travel_haori', 'Travelling Haori', 'body', 4, 'fine', 'A black haori with a white crest at each breast, worn open over an indigo kimono and a wine-red obi. Respectable enough for any gate in Somnia.', 'haori'),
  A('lacquer_cuffs', 'Lacquered Wrist Guards', 'arms', 2, 'fine', 'Black-lacquered cuffs laced over the wrists: a cut that slides off them is a cut that missed.', 'haori'),
  A('striped_hakama', 'Striped Hakama and Zori', 'legs', 3, 'fine', 'Grey hakama pleated in fine stripes, with white tabi and straw zori. They go with the haori.', 'haori'),
  // the modelled sets (tools/blender/outfit_body.py): the foot soldier's hide (with the Ashigaru Do), the indigo-laced
  // lamellar, the Ember Dojo's great armour (with the O-yoroi) and the ronin's patched kimono
  A('ashigaru_kote', 'Ashigaru Kote', 'arms', 3, 'fine', 'Indigo sleeves with splints of hardened hide down the forearm and a plate over the back of the hand. They go with the Ashigaru Dō.', 'do'),
  A('ashigaru_suneate', 'Ashigaru Suneate', 'legs', 3, 'fine', 'Dark field trousers bound into grey leggings, hide splints strapped over the shins, straw sandals. They go with the Ashigaru Dō.', 'do'),
  A('kozane_do', 'Indigo-laced Kozane Dō', 'body', 13, 'rare', 'Row on row of small black-lacquered scales laced close in deep indigo, with seven tassets and shoulder guards of five lames. It gives with the body as plate cannot.', 'kozane'),
  A('kozane_kote', 'Mail Kote', 'arms', 5, 'rare', 'Sleeves of iron rings sewn onto indigo cloth, three iron splints down the forearm and a guard over the back of the hand.', 'kozane'),
  A('kozane_haidate', 'Laced Haidate', 'legs', 6, 'rare', 'An apron of small indigo-laced scales over the thighs and iron splints over the shins. They go with the Kozane Dō.', 'kozane'),
  A('oyoroi_kote', 'Kote of the Ember Dojo', 'arms', 6, 'rare', 'Scarlet mail sleeves with black-lacquered splints, the hand guard bearing the spire in gold.', 'oyoroi'),
  A('oyoroi_haidate', 'Haidate of the Ember Dojo', 'legs', 8, 'rare', 'A scarlet-laced apron over the thighs, white at its foot, and iron shin guards riveted in gold. They go with the Ō-yoroi.', 'oyoroi'),
  A('patched_kimono', "Ronin's Patched Kimono", 'body', 3, 'common', 'Rust-brown hemp gone soft with years of road, patched with whatever cloth was to hand, quilted in white running stitches and tied with straw rope.', 'patched'),
  A('road_wraps', 'Road Wraps', 'arms', 1, 'common', 'Strips of linen wound from the wrist to the elbow.', 'patched'),
  A('field_trousers', 'Field Trousers and Waraji', 'legs', 2, 'common', 'Loose dark trousers bound into grey leggings below the knee, and straw sandals.', 'patched'),
  A('omamori_hearth', 'Hearth Omamori', 'charm', 0, 'fine', 'A shrine charm. Slowly restores health out of combat.', 'charm', { regen: 2 }),
  A('omamori_wind', 'Wind Omamori', 'charm', 0, 'rare', 'A charm stitched with a feather. Stamina recovers faster.', 'charm', { stamRegen: 8 }),
  // chapter rewards (data/chapters.ts): what the people who loved the generals give you when you bring them the news
  A('soen_bell', 'Sōen\'s Plough-bell', 'charm', 3, 'rare', 'A small iron bell from General Sōen\'s plough harness. Old Genta kept it for twenty years. Turns a little of every blow and slowly restores health.', 'charm', { regen: 3 }),
  A('river_pearl', 'River Pearl', 'charm', 2, 'rare', 'Ferryman Isao\'s grandfather found it the night the river fleets went down. Cool in the hand. Stamina recovers faster.', 'charm', { stamRegen: 10 }),
  A('kite_silk', 'Kite-silk Cord', 'charm', 1, 'rare', 'A braid of signal-kite silk from Nori\'s workshop, light as the wind it was made for. Stamina recovers much faster.', 'charm', { stamRegen: 14, regen: 1 }),
  A('frost_thread', 'Frost-thread Cord', 'charm', 3, 'rare', 'White silk the high spiders spin, woven for General Shiraga\'s wedding coat. Sumi\'s mother never finished the coat. Turns a little of every blow; health and stamina recover a little faster.', 'charm', { regen: 2, stamRegen: 5 }),
  A('rashan_seal', 'Governor Rashan\'s Seal', 'charm', 4, 'rare', 'A square of red stone with a crescent cut into it. The Choir stamped it on their forgetting tea; Mao says it belongs on the road. Turns blows, and the breath comes back steadily.', 'charm', { stamRegen: 8 }),
  A('tide_glass', 'Tide-glass', 'charm', 2, 'rare', 'Sea glass worn smooth as an egg. Aki\'s mother said it holds the light of the drowned. Health recovers faster, and stamina a little.', 'charm', { regen: 4, stamRegen: 4 }),
  A('mainspring', 'Tokiwa\'s Mainspring', 'charm', 2, 'rare', 'From the first clock Engineer Tokiwa ever made, wound tight for forty years. Stamina recovers much faster.', 'charm', { stamRegen: 15, regen: 2 }),
  // carried for the story (data/chapters.ts chapter 6): not for sale, taken when it is hung at the lookout
  { id: 'shiraga_lantern', name: 'Shiraga\'s Lantern', type: 'tool', rarity: 'rare', desc: 'A paper lantern gone yellow with age, never lit in twenty years. General Shiraga lit it at the Frostveil lookout so the woman he was to marry could see it from Rimeholt.' },

  // ---- food
  { id: 'onigiri', name: 'Onigiri', type: 'food', heal: 35, rarity: 'common', desc: 'A rice ball wrapped in nori. Restores 35 HP.' },
  { id: 'healing_herb', name: 'Healing Herb', type: 'food', heal: 20, rarity: 'common', ingredient: true, tags: ['herb'], desc: 'Bitter, but it closes cuts. Restores 20 HP.' },
  { id: 'dojo_elixir', name: 'Dojo Elixir', type: 'food', heal: 9999, rarity: 'rare', desc: 'Master Hayame\'s recipe. Fully restores HP.' },
  // crafted (src/data/recipes.ts, roadmap step 13)
  { id: 'herbal_salve', name: 'Herbal Salve', type: 'food', heal: 60, rarity: 'fine', desc: 'Healing herbs bound in slime gel. Restores 60 HP.' },
  { id: 'ember_onigiri', name: 'Ember Onigiri', type: 'food', heal: 90, rarity: 'fine', desc: 'Rice grilled over a salamander tail. Restores 90 HP.' },
  // ingredients: edible raw, better cooked at a pot (src/data/cooking.ts); `tags` are their kinds, some carry an effect into the dish
  { id: 'wild_mushroom', name: 'Wild Mushroom', type: 'food', heal: 8, rarity: 'common', ingredient: true, tags: ['mushroom'], desc: 'An earthy forest mushroom. Better in a stew.' },
  { id: 'river_fish', name: 'River Fish', type: 'food', heal: 15, rarity: 'common', ingredient: true, tags: ['fish'], fish: true, desc: 'A fat ayu from the river. Cook it.' },
  { id: 'spicy_pepper', name: 'Spicy Pepper', type: 'food', heal: 4, rarity: 'common', ingredient: true, tags: ['spice'], effect: 'warm', desc: 'Burns the tongue. Cooked, it keeps out the mountain cold.' },
  { id: 'frost_mint', name: 'Frost Mint', type: 'food', heal: 4, rarity: 'common', ingredient: true, tags: ['herb'], effect: 'cool', desc: 'Cold to the touch. Cooked, it keeps off the heat of sand and fire.' },
  { id: 'mountain_honey', name: 'Mountain Honey', type: 'food', heal: 12, rarity: 'fine', ingredient: true, tags: ['sweet'], effect: 'stamina', desc: 'Wild honey. Cooked, it restores and strengthens stamina.' },
  { id: 'mighty_bamboo', name: 'Mighty Bamboo Shoot', type: 'food', heal: 5, rarity: 'fine', ingredient: true, tags: ['vegetable'], effect: 'atk', desc: 'A tough young shoot. Cooked, it puts strength in your arm.' },
  { id: 'swift_radish', name: 'Swift Radish', type: 'food', heal: 6, rarity: 'fine', ingredient: true, tags: ['vegetable'], effect: 'speed', desc: 'A crisp daikon. Cooked, it lightens your feet.' },
  // cooked dishes (a cooking pot): heal more, and most give a buff for a while (player/Buffs.ts)
  { id: 'simple_stew', name: 'Simple Stew', type: 'food', heal: 45, rarity: 'common', desc: 'Whatever was in the bag, boiled. Restores 45 HP.' },
  { id: 'hearty_stew', name: 'Hearty Stew', type: 'food', heal: 110, rarity: 'fine', desc: 'Three good things in one pot. Restores 110 HP.' },
  { id: 'spicy_stew', name: 'Spicy Stew', type: 'food', heal: 40, rarity: 'fine', buff: { kind: 'warm', secs: 300 }, desc: 'Restores 40 HP. Warm for 5 minutes: the cold of the peaks cannot touch you.' },
  { id: 'chilled_soup', name: 'Chilled Mint Soup', type: 'food', heal: 40, rarity: 'fine', buff: { kind: 'cool', secs: 300 }, desc: 'Restores 40 HP. Cool for 5 minutes: desert and volcano heat cannot touch you.' },
  { id: 'honey_cake', name: 'Honey Rice Cake', type: 'food', heal: 30, rarity: 'fine', buff: { kind: 'stamina', secs: 180 }, desc: 'Restores 30 HP and all stamina; stamina recovers much faster for 3 minutes.' },
  { id: 'mighty_skewer', name: 'Mighty Skewer', type: 'food', heal: 35, rarity: 'fine', buff: { kind: 'atk', secs: 180 }, desc: 'Restores 35 HP. Your blows hit 30% harder for 3 minutes.' },
  { id: 'swift_rice', name: 'Swift Rice Bowl', type: 'food', heal: 35, rarity: 'fine', buff: { kind: 'speed', secs: 180 }, desc: 'Restores 35 HP. You run 25% faster for 3 minutes.' },
  { id: 'dubious_food', name: 'Dubious Food', type: 'food', heal: 5, rarity: 'common', desc: 'It was food once. Restores 5 HP.' },
  // fish (Fishing: world/Fishing.ts): caught with a rod at the water's edge; region and time of day decide the catch
  { id: 'sea_bream', name: 'Sea Bream', type: 'food', heal: 20, rarity: 'common', ingredient: true, tags: ['fish'], fish: true, desc: 'A red tai from the coast. Lucky, and delicious grilled.' },
  { id: 'river_eel', name: 'Marsh Eel', type: 'food', heal: 18, rarity: 'fine', ingredient: true, tags: ['fish'], fish: true, effect: 'stamina', desc: 'Slippery and strong. Cooked, it restores stamina.' },
  { id: 'ice_char', name: 'Ice Char', type: 'food', heal: 22, rarity: 'fine', ingredient: true, tags: ['fish'], fish: true, effect: 'warm', desc: 'A char from under the mountain ice. Cooked, it warms you through.' },
  { id: 'glowfin', name: 'Glowfin', type: 'food', heal: 25, rarity: 'rare', ingredient: true, tags: ['fish'], fish: true, effect: 'atk', desc: 'It glows in the night tide. Cooked, it puts fire in your arm.' },
  { id: 'golden_koi', name: 'Golden Koi', type: 'material', rarity: 'rare', desc: 'Far too beautiful to eat. Merchants pay a fortune for one.' },
  { id: 'grilled_fish', name: 'Salt-grilled Fish', type: 'food', heal: 60, rarity: 'common', desc: 'Shioyaki: fish, salt, fire. Restores 60 HP.' },
  { id: 'fish_feast', name: "Fisherman's Feast", type: 'food', heal: 140, rarity: 'fine', desc: 'Every fish in the bag, grilled on skewers. Restores 140 HP.' },
  { id: 'unagi_don', name: 'Unagi Don', type: 'food', heal: 50, rarity: 'fine', buff: { kind: 'stamina', secs: 240 }, desc: 'Restores 50 HP and all stamina. Glazed eel on rice; stamina recovers much faster for 4 minutes.' },
  // fishing (world/Fishing.ts): stand at the water's edge with a rod in the bag and press Interact
  { id: 'fishing_rod', name: 'Bamboo Fishing Rod', type: 'tool', rarity: 'common', desc: "Stand at the water's edge facing the water and press Interact to cast. Wait for the bite, then reel it in." },
  // found in shrines: four of them buy more health or stamina at any shrine altar
  { id: 'spirit_orb', name: 'Shrine Light', type: 'material', rarity: 'rare', desc: 'The light of a woken shrine. Offer four at any shrine altar for more health or stamina.' },
  // Section 1.3.3: yielded when cutting tall grass clusters
  { id: 'rice_straw', name: 'Rice Straw', type: 'material', rarity: 'common', color: '#d8c47a', desc: 'Stalks of meadow grass cut by a blade. Good for tinder, rope, and horse fodder.' },
  // wood and fire (world/Woodcutting.ts, world/Campfires.ts): use: what "Use" in the bag does (ui/InventoryUI.js)
  { id: 'firewood', name: 'Firewood', type: 'material', rarity: 'common', color: '#6a4c30', desc: 'Fallen branches and split lengths. A felled tree leaves an armful; the woods and plains drop it for nothing. Two keep a campfire going two more hours; four, tied with straw, make a bundle.' },
  { id: 'wood_bundle', name: 'Bundle of Wood', type: 'material', rarity: 'common', color: '#6a4c30', use: 'campfire', desc: 'Dry logs tied with straw rope, enough for one night of fire. Set one down and light it: a fire cooks, warms, dries you out and lets you rest.' },
  { id: 'log', name: 'Log', type: 'material', rarity: 'common', color: '#5a3e26', use: 'campfire', desc: 'A length of trunk, bark and all, from a tree you felled. Light one where you stand for a night\'s fire, lay one on a fire for six more hours, or split it at the crafting table: four firewood, or two planks.' },
  { id: 'plank', name: 'Plank', type: 'material', rarity: 'common', color: '#b08a58', desc: 'A board split from a log and planed flat. Spear shafts, a naginata\'s pole and straight arrow shafts are cut from it at the crafting table.' },
  // meat, foraged herbs / vegetables / fruit / nuts, the market staples and the dishes of the recipe book (data/foods.ts)
  ...FOODS,
];
LIST.push(...lavishAll(LIST)); // a rich pot makes a dish's "Lavish" helping (data/cooking.ts)
LIST.push(...rideAll(LIST)); // an effect ingredient puts its effect into a dish that has none (data/foods.ts ride())

// monster drops become materials automatically
export const slug = s => s.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
for (const m of Object.values(MOBS)) for (const d of m.drops || []) {
  const id = slug(d);
  if (LIST.some(i => i.id === id)) continue;
  LIST.push({ id, name: d, type: 'material', rarity: /shard|core|heart/i.test(d) ? 'rare' : 'common', color: m.colors[1], desc: `Dropped by the ${m.name.replace(/^The /, '')}. ${m.lore}` });
}
// Drops of the creatures the beasts replaced (slimes, wisps, insects, golems, clockwork): nothing drops them any more,
// but saves still hold them (Inventory.load drops unknown ids) and recipes / merchants still take them.
const LEGACY = [
  ['Dew Gel', '#d8fff4', 'common', 'Dropped by the Dewdrop Slime. Condensed morning dew with a stubborn will. Several of them hum in chords.'],
  ['Wisp Dust', '#ffe066', 'common', 'Dropped by the Meadow Wisp. Pollen that learned to glow. It leads travellers off paths just for fun.'],
  ['Mire Stinger', '#d8b33a', 'common', 'Dropped by the Mire Wasp. Nests in hollow reeds. Its buzz drops an octave before it strikes.'],
  ['Peat Core', '#8fb35a', 'rare', 'Dropped by the Moss Golem. Peat and stone held together by stubborn roots.'],
  ['Root Silk', '#a8733a', 'common', 'Dropped by the Rootcrawler. A spider woven from living roots that ambushes from underneath leaf litter.'],
  ['Captured Breeze', '#8fd0ff', 'common', 'Dropped by the Gale Wisp. A knot of wind that sometimes carries stray voices.'],
  ['Wraith Frost', '#ffffff', 'common', 'Dropped by the Ice Wraith. The shape of someone who got lost in the snow, and forgot who.'],
  ['Venom Sac', '#3a2a1a', 'common', 'Dropped by the Dune Scorpion. It burrows under the sand and surfaces directly beneath its prey.'],
  ['Scarab Glass', '#ffd86a', 'common', 'Dropped by the Glass Scarab. Its shell is sand fused by lightning, and it is highly prized by jewellers.'],
  ['Spring Coil', '#ffb03a', 'common', 'Dropped by the Gearhound. A mechanical hunting dog with a ticking heart.'],
  ['Petal Scythe', '#ff7ad8', 'common', 'Dropped by the Nightbloom Mantis. It sits perfectly still among the flowers, disguised as one.'],
];
for (const [name, color, rarity, desc] of LEGACY) {
  const id = slug(name);
  if (!LIST.some(i => i.id === id)) LIST.push({ id, name, type: 'material', rarity, color, desc });
}

export const ITEMS = Object.fromEntries(LIST.map(i => [i.id, i]));

// the legendary blade each Warden gives up when defeated
export const WARDEN_BLADE = {
  grovekeeper_aurox: 'midori_no_tsuno', drowned_matriarch: 'minazoko', elder_thornwyrm: 'ibara_giri', stormglass_roc: 'raiun',
  pyrelord_vulkara: 'enjin', hoarfrost_colossus: 'shimobashira', sultan_scarabex: 'suna_tsuki', leviathan_moray: 'uminari',
  unwound_automaton: 'zenmai', faceless_gardener: 'mumei',
};
// gear by level band: Wardens drop two pieces (player/Combat.js), chests and requests sometimes give one. Ordinary
// monsters drop no gear at all, only their materials
export const RANDOM_GEAR = [
  [1, ['river_wakizashi', 'worn_tanto', 'bamboo_yari', 'woodcutter_ono', 'long_bokuto', 'hachimaki', 'ronin_hood', 'patched_kimono', 'road_wraps', 'field_trousers', 'healing_herb', 'onigiri']],
  [5, ['ashigaru_nodachi', 'su_yari', 'field_naginata', 'oak_kanabo', 'hunter_yumi', 'aikuchi', 'jingasa', 'lacquer_cuffs', 'herbal_salve']],
  [10, ['ronin_tachi', 'harrow_greatblade', 'bearded_ono', 'han_yumi', 'heron_naginata', 'jingasa', 'ashigaru_do', 'ashigaru_kote', 'ashigaru_suneate', 'travel_haori', 'striped_hakama', 'omamori_hearth']],
  [20, ['studded_kanabo', 'moon_kaiken', 'jumonji_yari', 'masakari', 'ashigaru_do', 'ashigaru_kote', 'ashigaru_suneate', 'kozane_kote', 'omamori_hearth']],
  [30, ['arming_sword', 'dune_scimitar', 'war_yumi', 'kabuto', 'kozane_do', 'kozane_kote', 'kozane_haidate', 'omamori_wind']],
  [50, ['iron_greatsword', 'warden_glaive', 'o_yoroi', 'oyoroi_kote', 'oyoroi_haidate', 'dojo_elixir']],
];
