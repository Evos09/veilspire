/**
 * Food: the ingredients you gather, hunt, fish or buy, and the dishes a cooking pot makes of them.
 * Pure data (no three.js); data/items.js spreads FOODS into the item list, data/cooking.ts holds the recipes.
 * Author: Claude.
 *
 *  - ingredients carry `tags` (their kinds: meat, bird, fish, shellfish, grain, seasoning, soy, egg, herb, spice,
 *    vegetable, seaweed, fruit, nut, mushroom, sweet): recipes ask for a named ingredient or for any of a kind.
 *    Some carry an `effect` too: on its own that ingredient cooks into its effect's plain dish (pepper: Spicy Stew)
 *  - where they come from: world/Forage.ts (plants all over the map, data/forage.ts), monsters' meat
 *    (data/mobs.js `food`), world/Fishing.ts, and the market stalls (data/shops.ts: the staples, a little local produce)
 *  - `pic` is the picture: [shape, colours...] for ui/FoodProps.ts (bag icon and the model lying on the ground)
 *  - every dish of the recipe table (and the stews) also exists as a "Lavish" helping (lavish(), id + '_rich'): a richer
 *    pot (more or finer ingredients than the recipe asks for) makes that instead: more healing, a longer buff
 *  - a dish with no buff of its own (and the stews) also exists carrying each effect (ride(), id + '_' + effect): an
 *    effect ingredient in the pot puts its effect into the meal, a Mighty Meat & Vegetable Stir-fry
 */
import type { BuffKind } from '../player/Buffs.js';

export type Pic = [shape: string, ...colors: string[]];
export interface Food {
  id: string; name: string; type: 'food'; heal: number; rarity: 'common' | 'fine' | 'rare'; desc: string;
  /** Goes into a cooking pot (dishes do not). */
  ingredient?: boolean; fish?: boolean;
  tags?: string[];
  effect?: BuffKind;
  buff?: { kind: BuffKind; secs: number };
  pic?: Pic;
  /** A Lavish dish: the plain dish it is a bigger helping of (its model and its place in the recipe book). */
  base?: string;
}

/** What a kind is called in the cooking panel. */
export const KIND: Record<string, string> = {
  meat: 'meat', bird: 'poultry', fish: 'fish', shellfish: 'shellfish', grain: 'grain', seasoning: 'seasoning', soy: 'tofu', egg: 'egg',
  herb: 'herb', spice: 'spice', vegetable: 'vegetable', seaweed: 'seaweed', fruit: 'fruit', nut: 'nut', mushroom: 'mushroom', sweet: 'sweet',
};

const mins = (secs: number) => {
  const m = secs / 60;
  return secs < 60 ? `${secs} seconds` : Number.isInteger(m) ? `${m} minute${m > 1 ? 's' : ''}` : `${Math.floor(m)}½ minutes`;
};
/** The sentence a dish's buff adds to its description (player/Combat.js shows it when you eat). */
export const buffText = (b: { kind: BuffKind; secs: number }) => ({
  warm: `Warm for ${mins(b.secs)}: the cold of the peaks cannot touch you.`,
  cool: `Cool for ${mins(b.secs)}: desert and volcano heat cannot touch you.`,
  stamina: `Restores all stamina; it recovers much faster for ${mins(b.secs)}.`,
  atk: `Your blows hit 30% harder for ${mins(b.secs)}.`,
  speed: `You run 25% faster for ${mins(b.secs)}.`,
  regen: `Your wounds slowly mend for ${mins(b.secs)}.`,
}[b.kind]);

type Rarity = Food['rarity'];
const I = (id: string, name: string, heal: number, rarity: Rarity, tags: string[], pic: Pic, text: string, effect?: BuffKind): Food =>
  ({ id, name, type: 'food', heal, rarity, ingredient: true, tags, pic, ...(effect ? { effect } : {}), desc: `${text} (${tags.map(t => KIND[t] ?? t).join(', ')})` });
const D = (id: string, name: string, heal: number, rarity: Rarity, pic: Pic, text: string, kind?: BuffKind, secs = 0): Food => {
  const buff = kind ? { kind, secs } : undefined;
  return { id, name, type: 'food', heal, rarity, pic, ...(buff ? { buff } : {}), desc: `${text} Restores ${heal} HP.${buff ? ` ${buffText(buff)}` : ''}` };
};

export const INGREDIENTS: Food[] = [
  // ---- meat: what the beasts leave (data/mobs.js `food`); the bigger the beast, the better the cut
  I('raw_meat', 'Raw Meat', 12, 'common', ['meat'], ['steak', '#b8403a', '#f0dcd0'], 'A slab of red meat from a wild beast. Tough raw, far better over a fire.'),
  I('prime_meat', 'Prime Cut', 22, 'fine', ['meat'], ['haunch', '#b03a34', '#f4e6d4'], 'A thick, well-marbled cut from a big animal. Worth lighting a fire for.'),
  I('gourmet_meat', 'Marbled Haunch', 34, 'rare', ['meat'], ['haunch', '#d0606a', '#fff0e0'], 'A whole haunch laced with fat, from the greatest beasts. It cooks into a feast.'),
  I('bird_drumstick', 'Bird Drumstick', 12, 'common', ['meat', 'bird'], ['drumstick', '#d8a070', '#f4ecd8'], 'A plump leg from a wild bird. It grills quickly.'),
  I('scaly_tail', 'Scaly Tail', 14, 'common', ['meat'], ['tail', '#6a8a5a', '#d8c890'], 'A lizard\'s meaty tail. Chewy, a little smoky, oddly good with spice.'),
  // ---- staples: the market stalls sell these (data/shops.ts); some grow wild too. Raw grain and seasoning heal nothing,
  // so the eat key (player/Combat.js eatBest: dishes first, raw food only when none is left) never munches them
  I('rice', 'Rice', 0, 'common', ['grain'], ['sack', '#c8b088', '#f8f4ea'], 'A measure of polished short-grain rice. The heart of half the dishes in Somnia.'),
  I('buckwheat', 'Buckwheat', 0, 'common', ['grain'], ['sheaf', '#a87850', '#f0e8e0'], 'Steppe buckwheat, ground and cut into soba noodles.'),
  I('rock_salt', 'Rock Salt', 0, 'common', ['seasoning'], ['crystal', '#f4f0ec', '#e8c0b8'], 'Pink-white crystals. It makes everything taste more like itself.'),
  I('miso', 'Miso', 0, 'common', ['seasoning'], ['jar', '#7a5030', '#c8904a'], 'Fermented bean paste in a little crock. Soup starts here.'),
  I('tofu', 'Tofu', 10, 'common', ['soy'], ['block', '#f6f2e2', '#e8e0c8'], 'A soft white block of bean curd, kept in cold water.'),
  I('bird_egg', 'Wild Egg', 10, 'common', ['egg'], ['egg', '#f0e4d0', '#a89070'], 'A speckled egg from a ground nest, still warm.'),
  // ---- herbs and spices
  I('shiso', 'Shiso Leaf', 5, 'common', ['herb'], ['leaf', '#7a3a8a', '#4a8a4a'], 'Purple-green perilla with a bright, minty bite.'),
  I('tea_leaf', 'Tea Leaves', 3, 'common', ['herb'], ['leaf', '#3a7a3a', '#6aa84a'], 'Tender tips from a wild tea bush. Steep them; do not chew them.'),
  I('ginger', 'Wild Ginger', 5, 'fine', ['spice'], ['root', '#d8b070', '#6a9a4a'], 'A knobbly golden root. Cooked, its heat keeps out the cold.', 'warm'),
  I('wasabi', 'Mountain Wasabi', 4, 'fine', ['spice'], ['root', '#7aa85a', '#4a8a3a'], 'It grows only by cold running water. One sniff clears the head.'),
  // ---- vegetables
  I('wild_onion', 'Wild Onion', 6, 'common', ['vegetable'], ['bulb', '#f0ece0', '#5a9a4a'], 'Sharp green shoots on a small white bulb. It sweetens over a fire.'),
  I('lotus_root', 'Lotus Root', 8, 'common', ['vegetable'], ['lotus', '#e8d8c0', '#b89a7a'], 'Pulled from marsh mud. Crisp, with a wheel of holes inside.'),
  I('mountain_yam', 'Mountain Yam', 10, 'common', ['vegetable'], ['yam', '#a8845a', '#e8dcc0'], 'A long, earthy tuber. Filling, and sticky when grated.'),
  I('kabocha', 'Kabocha Squash', 10, 'common', ['vegetable'], ['gourd', '#3a6a3a', '#e89a3a'], 'A knobbly green squash, gold and sweet inside.'),
  I('watercress', 'Marsh Cress', 5, 'common', ['vegetable'], ['leaf', '#4a9a4a', '#8ac86a'], 'Peppery green leaves from the water\'s edge.'),
  I('seaweed', 'Kelp', 5, 'common', ['vegetable', 'seaweed'], ['kelp', '#2a5a3a', '#4a7a4a'], 'Glossy ribbons of kelp left by the tide. The sea\'s own seasoning.'),
  // ---- fruit
  I('apple', 'Wild Apple', 10, 'common', ['fruit'], ['round', '#d8402a', '#4a8a3a'], 'Small, red and sharp. The plains\' trees are heavy with them.'),
  I('persimmon', 'Persimmon', 10, 'common', ['fruit'], ['round', '#f08a2a', '#6a7a3a'], 'An orange kaki from the autumn woods, honey-sweet when ripe.'),
  I('winter_berry', 'Winterberries', 6, 'common', ['fruit'], ['berries', '#d82a3a', '#2a5a3a'], 'Bright red berries that ripen under snow. Tart enough to wake the dead.'),
  I('date', 'Dune Dates', 9, 'common', ['fruit'], ['berries', '#8a4a2a', '#c8a050'], 'Sticky brown dates from an oasis palm. Caravans run on them.'),
  I('cactus_fruit', 'Cactus Pear', 8, 'fine', ['fruit'], ['round', '#d83a7a', '#5a9a4a'], 'The magenta fruit of the paddle cactus, full of cold juice. Cooked, it keeps off the heat.', 'cool'),
  I('coconut', 'Coconut', 12, 'common', ['fruit'], ['round', '#6a4a2a', '#8a6a3a'], 'A hairy brown shell with sweet water and white flesh inside.'),
  I('yuzu', 'Yuzu', 6, 'common', ['fruit'], ['round', '#f0d030', '#4a8a3a'], 'A knobbly yellow citrus. More scent than juice, and what a scent.'),
  I('ume', 'Sour Plum', 5, 'common', ['fruit'], ['round', '#a8c05a', '#5a8a3a'], 'A hard green ume. Raw it puckers the mouth; salted, it keeps a year.'),
  I('dusk_berry', 'Nightberries', 8, 'fine', ['fruit'], ['berries', '#8a4ae8', '#3a2a5a'], 'They glow faintly violet and taste of nothing you can name.'),
  // ---- nuts and mushrooms
  I('chestnut', 'Chestnut', 8, 'common', ['nut'], ['nut', '#6a3a1a', '#c8a070'], 'Glossy brown, shaken out of a spiny burr.'),
  I('pine_nut', 'Pine Nuts', 6, 'common', ['nut'], ['cone', '#7a5a3a', '#e8d8b0'], 'Fat seeds from a stone-pine cone. Rich and resinous.'),
  I('matsutake', 'Matsutake', 12, 'fine', ['mushroom'], ['mushroom', '#c89a6a', '#f0e4d0'], 'The prized pine mushroom of autumn. It smells of the whole forest.'),
  I('glowcap', 'Glowcap', 8, 'fine', ['mushroom'], ['mushroom', '#6ae8d8', '#d8fff8'], 'It glows softly in the dusk. Cooked, it mends wounds for a while.', 'regen'),
  // ---- from the tide line
  I('clam', 'Beach Clam', 10, 'common', ['shellfish'], ['shell', '#e8dcc8', '#b89a8a'], 'Dug from wet sand at the tide line. Sweet and briny.'),
];

/** The new dishes (the older ones, Spicy Stew to Unagi Don, are listed in data/items.js). */
export const DISHES: Food[] = [
  // ---- rice
  D('chirashi', 'Chirashi Bowl', 170, 'rare', ['ricebowl', '#e8704a', '#f0d040', '#2a5a3a'], 'Rice scattered with fish, egg and kelp, as bright as a festival.'),
  D('curry_rice', 'Wanderer\'s Curry', 170, 'fine', ['ricebowl', '#a8641e', '#c8502a', '#5a9a4a'], 'Meat and roots simmered thick with spice, ladled over rice.', 'warm', 360),
  D('oyakodon', 'Oyakodon', 135, 'fine', ['ricebowl', '#f0d060', '#d8a070', '#5a9a4a'], 'Bird and egg simmered together over rice: the parent-and-child bowl.'),
  D('fried_rice', 'Fried Rice', 115, 'fine', ['ricebowl', '#e8c878', '#f0d040', '#5a9a4a'], 'Rice tossed with egg and wild onion until every grain shines.'),
  D('ochazuke', 'Ochazuke', 105, 'fine', ['bowl', '#a8c070', '#f4f0e8', '#e8704a'], 'Hot tea poured over rice and flaked fish.', 'stamina', 180),
  D('date_cake', 'Date & Nut Cakes', 110, 'fine', ['cake', '#8a4a2a', '#d8b070'], 'Caravan food: dense little cakes that keep for weeks.', 'stamina', 300),
  D('castella', 'Castella', 120, 'fine', ['cake', '#f0c860', '#a8642a'], 'A golden honey sponge, soft as a pillow.', 'stamina', 360),
  D('sushi', 'Nigiri Sushi', 85, 'fine', ['sushi', '#e8704a'], 'A slice of fresh fish pressed on a finger of rice.'),
  D('meat_rice_bowl', 'Gyudon', 95, 'fine', ['ricebowl', '#8a4a2a', '#c87848', '#e8e0d0'], 'Thin-cut meat simmered sweet and piled on rice.'),
  D('mushroom_rice', 'Mushroom Rice', 80, 'common', ['ricebowl', '#a8845a', '#6a4a2a', '#5a9a4a'], 'Rice steamed in the mushrooms\' own broth.'),
  D('chestnut_rice', 'Chestnut Rice', 85, 'common', ['ricebowl', '#e8c060', '#c89040', '#f4f0e8'], 'Kuri gohan: autumn in a bowl.'),
  D('ume_onigiri', 'Plum Onigiri', 75, 'common', ['riceball', '#c83a4a'], 'A rice ball with a sour plum hidden in the middle.'),
  D('maki_roll', 'Maki Roll', 70, 'common', ['roll', '#3a8a4a'], 'Rice rolled tight in kelp and cut into rounds.'),
  D('egg_rice', 'Egg on Rice', 75, 'common', ['ricebowl', '#f0c030', '#f8f0d0', '#2a2a2a'], 'A fresh egg stirred into steaming rice.'),
  D('herb_porridge', 'Seven-herb Porridge', 70, 'fine', ['bowl', '#f0ecd8', '#5a9a4a', '#7ab85a'], 'Soft rice gruel with wild herbs, for the tired and the wounded.', 'regen', 180),
  D('dango', 'Honey Dango', 75, 'fine', ['dango', '#f4ecd8', '#c8862a'], 'Three rice dumplings on a stick, glazed with wild honey.', 'stamina', 240),
  D('coconut_rice', 'Coconut Rice', 85, 'fine', ['ricebowl', '#f8f4ea', '#e8dcc8', '#8a5a34'], 'Rice cooked in coconut water, cool and faintly sweet.', 'cool', 240),
  D('steamed_rice', 'Steamed Rice', 40, 'common', ['ricebowl', '#f8f4ea', '#f8f4ea', '#f8f4ea'], 'A plain bowl of white rice.'),
  // ---- noodles
  D('kamo_soba', 'Kamo Nanban Soba', 135, 'fine', ['noodle', '#8a6a4a', '#b08868', '#d8a070'], 'Soba in a hot dark broth with bird and scorched onion.', 'warm', 300),
  D('tororo_soba', 'Tororo Soba', 95, 'fine', ['noodle', '#6a5a3a', '#b08868', '#f4f0e0'], 'Soba under a cloud of grated mountain yam.', 'stamina', 180),
  D('mushroom_soba', 'Mushroom Soba', 90, 'common', ['noodle', '#6a5038', '#b08868', '#a8845a'], 'Soba with forest mushrooms.'),
  D('soba', 'Zaru Soba', 45, 'common', ['noodle', '#c8a878', '#a08060', '#3a7a3a'], 'Cold buckwheat noodles on a bamboo tray.', 'cool', 150),
  // ---- everyday cooking: what two common ingredients make when no finer recipe claims them (data/cooking.ts plain pairings)
  D('clam_rice', 'Fukagawa Rice', 85, 'common', ['ricebowl', '#d8c8a0', '#e8dcc8', '#5a9a4a'], 'Clams and their broth poured over rice: a fisherman\'s lunch.'),
  D('takikomi', 'Takikomi Gohan', 75, 'common', ['ricebowl', '#c8a060', '#e89a3a', '#5a9a4a'], 'Rice cooked together with vegetables until it takes their colour.'),
  D('niku_soba', 'Niku Soba', 95, 'common', ['noodle', '#6a4a30', '#b08868', '#8a4a2a'], 'Soba in dark broth under a heap of simmered meat.'),
  D('nishin_soba', 'Nishin Soba', 95, 'common', ['noodle', '#6a4a30', '#b08868', '#d8a878'], 'Soba with a sweet-simmered fish laid across the bowl.'),
  D('tsukimi_soba', 'Tsukimi Soba', 80, 'common', ['noodle', '#7a5a3a', '#b08868', '#f0c030'], 'Moon-viewing soba: an egg floats in the broth like a full moon.'),
  D('sansai_soba', 'Sansai Soba', 75, 'common', ['noodle', '#7a5a3a', '#b08868', '#5a9a4a'], 'Soba with whatever greens the hillside gave.'),
  D('meat_veg', 'Meat & Vegetable Stir-fry', 85, 'common', ['plate', '#8a4a2a', '#5a9a4a'], 'Strips of meat and crisp vegetables off a fierce pan.'),
  D('herb_meat', 'Herb-grilled Meat', 85, 'common', ['roast', '#8a4428', '#4a8a3a', '#6aa84a'], 'Meat rubbed with wild herbs and grilled over the coals.'),
  D('fruit_meat', 'Orchard-glazed Meat', 85, 'common', ['roast', '#a8501e', '#e8702a', '#d8402a'], 'Meat roasted under a sticky glaze of cooked-down fruit.'),
  D('niku_dofu', 'Niku-dofu', 90, 'common', ['bowl', '#8a5a34', '#f4f0e0', '#8a4a2a'], 'Meat and tofu simmered together in a sweet dark broth.'),
  D('tsukune', 'Tsukune', 85, 'common', ['skewer', '#a86a3a', '#c8862a'], 'Minced meat bound with egg, shaped on skewers and grilled.'),
  D('simmered_fish', 'Nizakana', 90, 'common', ['fishplate', '#a8703a', '#5a9a4a'], 'A fish simmered whole with vegetables in a sweet broth.'),
  D('herb_fish', 'Herb-steamed Fish', 85, 'common', ['fishplate', '#d8c8b0', '#4a8a3a'], 'A fish steamed in a wrap of wild leaves.'),
  D('yuzu_fish', 'Yuzu-grilled Fish', 95, 'fine', ['fishplate', '#c88a4a', '#f0d030'], 'Fish steeped in yuzu and grilled until the skin crackles.'),
  D('fish_mushroom', 'Fish & Mushroom Parcel', 90, 'common', ['fishplate', '#d8c8b0', '#a8845a'], 'Fish and mushrooms baked in a leaf parcel in their own steam.'),
  D('mushroom_saute', 'Mushroom Sauté', 70, 'common', ['plate', '#a8845a', '#5a9a4a'], 'Mushrooms and a vegetable tossed in a hot pan.'),
  D('garden_omelette', 'Garden Omelette', 75, 'common', ['blocks', '#f0c840', '#5a9a4a'], 'Egg folded round chopped vegetables.'),
  D('shira_ae', 'Shira-ae', 70, 'common', ['bowl', '#f0ecdc', '#5a9a4a', '#e89a3a'], 'Vegetables dressed in mashed tofu.'),
  D('yudofu', 'Yudofu', 45, 'common', ['blocks', '#f6f2e2', '#e8e0c0'], 'Tofu warmed through in plain hot water. Monks live on it.'),
  D('namasu', 'Namasu', 55, 'common', ['slices', '#f0e8d8', '#f08a2a'], 'Vegetables and fruit cut fine and dressed sharp and sweet.'),
  D('daifuku', 'Fruit Daifuku', 70, 'common', ['eggs', '#f8f0f0', '#e8506a'], 'A soft rice cake wrapped round a piece of fruit.'),
  D('cordial', 'Wild Cordial', 50, 'common', ['cup', '#d8506a', '#6aa84a'], 'Fruit and herbs steeped together into a bright, sharp drink.'),
  D('grilled_clams', 'Grilled Clams', 40, 'common', ['plate', '#e8dcc8', '#b89a8a'], 'Clams set on the coals until they pop open.'),
  D('tataki', 'Meat Tataki', 85, 'fine', ['slices', '#a83a34', '#7aa85a'], 'Meat seared outside, red within, sliced thin with a dab of wasabi.', 'atk', 180),
  D('pine_porridge', 'Pine Nut Porridge', 85, 'fine', ['bowl', '#f0e8d0', '#e8d8b0', '#7a5a3a'], 'Rice and pine nuts ground smooth and simmered. Mountain folk swear by it.', 'warm', 300),
  // ---- meat
  D('feast_roast', 'Warden\'s Roast', 240, 'rare', ['roast', '#8a3a24', '#5a9a4a', '#f0ece8'], 'A whole haunch roasted in a crust of salt and herbs.', 'atk', 360),
  D('sukiyaki', 'Sukiyaki', 200, 'rare', ['pot', '#6a3a1e', '#b85a40', '#f4f0e0'], 'Meat, tofu and onion simmered sweet in an iron pan, dipped in egg.', 'regen', 240),
  D('hot_pot', 'Ember Hot Pot', 130, 'fine', ['pot', '#c83a1e', '#b85a40', '#5a9a4a'], 'A bubbling red pot of meat and vegetables.', 'warm', 480),
  D('nikujaga', 'Nikujaga', 145, 'fine', ['bowl', '#a8703a', '#b85a40', '#e8d8a0'], 'Meat, yam and onion stewed until they fall apart.'),
  D('blazing_tofu', 'Blazing Tofu', 120, 'fine', ['bowl', '#c8401e', '#f4f0e0', '#8a3a24'], 'Soft tofu and minced meat in a sauce that fights back.', 'atk', 240),
  D('karaage', 'Karaage', 90, 'fine', ['plate', '#c8862a', '#f0d030'], 'Ginger-marinated bird, fried crisp.', 'speed', 180),
  D('yakitori', 'Yakitori', 85, 'fine', ['skewer', '#b8703a', '#7ab85a'], 'Bird and wild onion grilled on a skewer.', 'atk', 150),
  D('tail_kebab', 'Charred Tail Kebab', 85, 'fine', ['skewer', '#5a6a3a', '#c83a1e'], 'Lizard tail rubbed with spice and blackened over the coals.', 'atk', 240),
  D('ginger_pork', 'Ginger-seared Meat', 90, 'fine', ['slices', '#a8643a', '#d8b070'], 'Shogayaki: thin meat seared with grated ginger.', 'warm', 300),
  D('honey_ribs', 'Honey-glazed Ribs', 85, 'fine', ['roast', '#a8501e', '#e8a030', '#f0ece8'], 'Ribs lacquered with wild honey.', 'stamina', 240),
  D('meat_skewers', 'Meat & Mushroom Skewers', 85, 'common', ['skewer', '#8a4a2a', '#c8a878'], 'Meat and mushrooms threaded on a stick and grilled.'),
  D('salt_roast', 'Salt-crusted Roast', 80, 'common', ['roast', '#9a5030', '#f0ece8', '#f0ece8'], 'Meat roasted under a crust of rock salt.'),
  D('seared_steak', 'Seared Steak', 55, 'common', ['plate', '#7a3a24', '#5a9a4a'], 'Meat, fire, nothing else.'),
  // ---- fish and the sea
  D('yosenabe', 'Fisherman\'s Nabe', 210, 'rare', ['pot', '#d8b070', '#e8704a', '#5a9a4a'], 'Everything the boat brought in, simmered in miso.', 'regen', 240),
  D('glowfin_sashimi', 'Moonlit Sashimi', 120, 'rare', ['slices', '#8af0e0', '#6a3a7a'], 'Glowfin sliced thin on shiso. It still shines.', 'atk', 420),
  D('miso_soup', 'Miso Soup', 95, 'fine', ['bowl', '#b8763a', '#f4f0e0', '#2a5a3a'], 'Tofu and kelp in a cloudy golden broth.', 'regen', 180),
  D('chawanmushi', 'Chawanmushi', 140, 'fine', ['cup', '#f0dc90', '#a8845a'], 'A silky egg custard steamed in a cup, with a clam at the bottom.'),
  D('coconut_curry', 'Tidewatch Coconut Curry', 140, 'fine', ['bowl', '#e8c060', '#e8704a', '#5a9a4a'], 'Fish in spiced coconut milk, the way the harbour cooks it.', 'speed', 300),
  D('sashimi', 'Sashimi', 75, 'fine', ['slices', '#e8704a', '#7aa85a'], 'Raw fish cut thin, with a dab of wasabi.', 'atk', 180),
  D('salt_bream', 'Salt-baked Bream', 100, 'fine', ['fishplate', '#d8503a', '#f0ece8'], 'A whole red bream baked in salt, for good luck.'),
  D('char_chowder', 'Ice Char Chowder', 90, 'fine', ['bowl', '#e8e0c8', '#d8a898', '#5a9a4a'], 'A thick white soup that warms you to the fingertips.', 'warm', 360),
  D('clam_soup', 'Clam Miso Soup', 85, 'common', ['bowl', '#b8763a', '#e8dcc8', '#5a9a4a'], 'Clams opened in hot miso broth.'),
  D('steamed_clams', 'Herb-steamed Clams', 75, 'common', ['plate', '#e8dcc8', '#5a9a4a'], 'Clams steamed open over a handful of herbs.'),
  // ---- vegetables, tofu and eggs
  D('oden', 'Oden', 190, 'rare', ['pot', '#a8843a', '#f4f0e0', '#f0d8a0'], 'Radish, tofu and egg left to simmer all day in miso broth.', 'speed', 360),
  D('veg_stirfry', 'Mountain Stir-fry', 105, 'fine', ['plate', '#5a9a4a', '#a8845a'], 'Vegetables and mushrooms tossed over a fierce fire.'),
  D('kabocha_soup', 'Kabocha Soup', 90, 'common', ['bowl', '#e89a3a', '#f4e8c8', '#3a6a3a'], 'Squash melted into miso broth, thick and sweet.'),
  D('lotus_chips', 'Lotus Root Chips', 60, 'fine', ['slices', '#e8d0a0', '#f0ece8'], 'Thin wheels of lotus root, fried and salted. Light as air.', 'speed', 150),
  D('hiyayakko', 'Hiyayakko', 65, 'fine', ['blocks', '#f4f0e0', '#6a3a7a'], 'Cold tofu under shredded shiso.', 'cool', 240),
  D('seaweed_salad', 'Kelp & Yuzu Salad', 60, 'fine', ['bowl', '#2a5a3a', '#3a7a4a', '#f0d030'], 'Kelp dressed with yuzu juice. It tastes like a sea breeze.', 'cool', 180),
  D('pickles', 'Tsukemono', 55, 'common', ['slices', '#d8c040', '#c85a8a'], 'Vegetables pressed in salt until they snap.'),
  D('salad', 'Wild Greens', 60, 'common', ['bowl', '#5a9a4a', '#7ab85a', '#c83a4a'], 'Whatever is green and tender, torn into a bowl.'),
  D('mushroom_omelette', 'Mushroom Omelette', 85, 'common', ['plate', '#f0c840', '#a8845a'], 'Eggs folded over fried mushrooms.'),
  D('omelette', 'Tamagoyaki', 75, 'common', ['blocks', '#f0c840', '#f0e090'], 'A rolled omelette, sliced into golden blocks.'),
  D('boiled_egg', 'Boiled Egg', 35, 'common', ['eggs', '#f8f4ea', '#f0c030'], 'An egg, boiled.'),
  D('roasted_veg', 'Roasted Vegetables', 40, 'common', ['plate', '#c8862a', '#5a9a4a'], 'Vegetables charred at the edges.'),
  D('matsutake_soup', 'Matsutake Dobin-mushi', 105, 'rare', ['cup', '#e8d8a0', '#c89a6a'], 'Matsutake steamed in a teapot with a squeeze of yuzu.', 'stamina', 240),
  D('grilled_mushrooms', 'Grilled Mushrooms', 40, 'common', ['skewer', '#a8845a', '#c8a878'], 'Mushrooms on a stick, a little smoky.'),
  // ---- fruit, sweets and drinks
  D('moon_feast', 'Duskbloom Banquet', 260, 'rare', ['roast', '#6a3a5a', '#8a4ae8', '#6ae8d8'], 'A haunch dressed with glowcaps and nightberries. It lights the table.', 'regen', 480),
  D('dusk_nectar', 'Nightberry Nectar', 90, 'rare', ['cup', '#8a4ae8', '#c8a0ff'], 'Nightberries steeped in honey until the cup glows.', 'regen', 360),
  D('oasis_sherbet', 'Oasis Sherbet', 60, 'fine', ['sorbet', '#e85a9a', '#a8e8e0'], 'Cactus pear and frost mint, crushed ice-cold.', 'cool', 600),
  D('mulled_berries', 'Mulled Winterberries', 65, 'fine', ['cup', '#b8203a', '#e8b070'], 'Winterberries stewed hot with ginger.', 'warm', 480),
  D('umeboshi', 'Umeboshi', 50, 'fine', ['fruit', '#c83a5a', '#6a3a7a'], 'Plums salted until they wrinkle. One is enough.', 'regen', 150),
  D('honey_apple', 'Honey-baked Apple', 85, 'fine', ['fruit', '#d8702a', '#e8a030'], 'An apple baked soft in its skin, running with honey.', 'stamina', 240),
  D('autumn_plate', 'Amberwood Autumn Plate', 80, 'common', ['fruit', '#f08a2a', '#6a3a1a'], 'Sliced persimmon and roasted chestnuts.'),
  D('yuzu_tea', 'Yuzu Honey Tea', 60, 'fine', ['cup', '#f0d030', '#e8a030'], 'Yuzu peel and honey in hot water.', 'stamina', 300),
  D('candied_fruit', 'Candied Fruit', 70, 'fine', ['skewer', '#d8402a', '#e8a030'], 'Fruit dipped in honey and left to set.', 'stamina', 180),
  D('island_bowl', 'Island Fruit Bowl', 80, 'fine', ['bowl', '#f8f4ea', '#f08a2a', '#d8402a'], 'Fruit served in half a coconut.', 'cool', 210),
  D('trail_mix', 'Wanderer\'s Trail Mix', 65, 'fine', ['plate', '#8a5a34', '#d8402a'], 'Nuts and dried fruit to eat on the move.', 'speed', 180),
  D('fruit_medley', 'Fruit Medley', 60, 'common', ['bowl', '#f8e8c8', '#d8402a', '#f0d030'], 'Fruit, cut up.'),
  D('baked_fruit', 'Baked Fruit', 30, 'common', ['fruit', '#c8502a', '#e8a030'], 'Fruit softened by the fire.'),
  D('roasted_nuts', 'Roasted Nuts', 35, 'common', ['plate', '#8a5a34', '#c8a070'], 'Nuts toasted in their shells.'),
  D('herbal_tonic', 'Herbal Tonic', 75, 'fine', ['cup', '#5a9a4a', '#a8d88a'], 'Healing herbs boiled down to a bitter green draught.', 'regen', 210),
  D('green_tea', 'Green Tea', 20, 'common', ['cup', '#8ab84a', '#c8e08a'], 'A cup of tea.', 'stamina', 150),
  D('herb_broth', 'Bitter Herb Broth', 35, 'common', ['bowl', '#6a8a4a', '#5a9a4a', '#7ab85a'], 'Herbs in hot water. It is good for you.'),
  // ---- an effect ingredient with nothing better to do (like the Spicy Stew a pepper makes)
  D('glowcap_broth', 'Glowcap Broth', 50, 'fine', ['bowl', '#4ac8b8', '#6ae8d8', '#d8fff8'], 'A faintly glowing soup.', 'regen', 240),
  D('cactus_sorbet', 'Cactus Pear Ice', 35, 'fine', ['sorbet', '#e85a9a', '#f8c8e0'], 'Crushed cactus pear, as cold as a well.', 'cool', 240),
  D('ginger_tea', 'Ginger Tea', 30, 'fine', ['cup', '#d8a040', '#f0d8a0'], 'Hot water and a great deal of ginger.', 'warm', 240),
];

/** Everything data/items.js adds to the item list. */
export const FOODS: Food[] = [...INGREDIENTS, ...DISHES];
/** The older dishes of data/items.js that are in the recipe table too. */
const OLD_DISHES = ['spicy_stew', 'chilled_soup', 'honey_cake', 'mighty_skewer', 'swift_rice', 'grilled_fish', 'fish_feast', 'unagi_don'];

/** Id of a dish's Lavish helping. */
export const richId = (id: string) => `${id}_rich`;
/**
 * The Lavish helping of a dish: 1.6x the healing, the buff half as long again, one step rarer.
 * @param d the plain dish (one of DISHES, or an older dish of data/items.js)
 */
export function lavish(d: Food): Food {
  const heal = Math.round(d.heal * 1.6 / 5) * 5, buff = d.buff ? { kind: d.buff.kind, secs: Math.round(d.buff.secs * 1.5 / 30) * 30 } : undefined;
  const cut = d.desc.indexOf(' Restores '), what = cut > 0 ? `${d.desc.slice(0, cut)} ` : ''; // the dish's own line, when its description opens with one
  return { id: richId(d.id), name: `Lavish ${d.name}`, type: 'food', heal, rarity: d.rarity === 'common' ? 'fine' : 'rare', base: d.id, ...(d.pic ? { pic: d.pic } : {}), ...(buff ? { buff } : {}),
    desc: `${what}A lavish helping from a rich pot. Restores ${heal} HP.${buff ? ` ${buffText(buff)}` : ''}` };
}
/** The pot's catch-alls (data/items.js), which have a Lavish helping and carry an effect too. */
const STEWS = ['simple_stew', 'hearty_stew'];
/** The Lavish helping of every dish in `list` that the pot makes (DISHES, the older ones of the recipe table, the stews). */
export const lavishAll = (list: Food[]): Food[] => list.filter(i => STEWS.includes(i.id) || OLD_DISHES.includes(i.id) || DISHES.some(d => d.id === i.id)).map(lavish);

/** What an effect ingredient puts into a dish that has no buff of its own: the word before its name, how long, why. */
export const RIDE: Record<BuffKind, { word: string; secs: number; why: string }> = {
  warm: { word: 'Warming', secs: 300, why: 'something warming' }, cool: { word: 'Cooling', secs: 300, why: 'something cooling' },
  stamina: { word: 'Energizing', secs: 180, why: 'something that restores stamina' }, atk: { word: 'Mighty', secs: 180, why: 'something that puts strength in the arm' },
  speed: { word: 'Swift', secs: 180, why: 'something that lightens the feet' }, regen: { word: 'Mending', secs: 240, why: 'something that mends wounds' },
};
/** Id of a dish carrying an effect it has none of its own (data/cooking.ts cookPot). */
export const rideId = (id: string, kind: string) => `${id}_${kind}`;
/**
 * A dish with no buff of its own, cooked with an effect ingredient: it carries that effect (as long as the effect's
 * plain dish gives it; half as long again on a Lavish helping) and says so in its name, "Mighty Gyudon".
 * @param d a buffless dish of the recipe table, its Lavish helping, or a stew
 */
export function ride(d: Food, kind: BuffKind): Food {
  const R = RIDE[kind], lav = d.name.startsWith('Lavish '), buff = { kind, secs: lav ? Math.round(R.secs * 1.5 / 30) * 30 : R.secs };
  const cut = d.desc.indexOf(' Restores '), what = cut > 0 ? `${d.desc.slice(0, cut)} ` : '';
  return { ...d, id: rideId(d.id, kind), name: lav ? `Lavish ${R.word} ${d.name.slice(7)}` : `${R.word} ${d.name}`, base: d.base ?? d.id, buff,
    desc: `${what}Cooked with ${R.why}. Restores ${d.heal} HP. ${buffText(buff)}` };
}
/** Every buffless dish in `list` the pot can make (recipe dishes, their Lavish helpings, the stews), with each effect. */
export const rideAll = (list: Food[]): Food[] => list.filter(i => i.type === 'food' && !i.buff && [STEWS, OLD_DISHES].some(l => l.includes(i.base ?? i.id)) || DISHES.some(d => d.id === (i.base ?? i.id)) && !i.buff)
  .flatMap(d => (Object.keys(RIDE) as BuffKind[]).map(k => ride(d, k)));
