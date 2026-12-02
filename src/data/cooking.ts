/**
 * Cooking at a pot (world/Discovery.ts, ui/Cooking.ts): put one to five ingredients in and get a dish.
 * Author: Claude.
 *
 * RECIPES is the recipe book. Each recipe names what it needs: a particular ingredient ('rice') or any of a kind
 * ('@meat': data/foods.ts tags). A pot makes a recipe when every need is covered by a different ingredient in it;
 * anything more in the pot is extra (it makes the helping bigger, never a different dish), except for the plain
 * preparations marked `only` (Seared Steak, Grilled Fish, ...), which want nothing but their own kind (and seasoning).
 *  - the most specific recipe wins: the one with the most needs, then the one naming more particular ingredients,
 *    then the earlier one in the table (so narrower recipes are listed first)
 *  - an ingredient carrying an effect (pepper, mint, honey, bamboo, radish, ginger, cactus pear, glowcap) makes its
 *    effect's plain dish (`plain`) only when nothing better fits: alone, or with one other thing at most. A recipe with
 *    more needs that the pot covers wins (two meats and a cactus pear are an Orchard-glazed Meat, not a Cactus Pear Ice),
 *    and two or more other ingredients that no recipe joins make a Hearty Stew. Two different effects in a plain dish
 *    (a pepper and a cactus pear) fight each other and make Dubious Food
 *  - the effect is not lost on the way: a dish with no buff of its own carries the pot's one effect (data/foods.ts
 *    ride(): a Mighty Meat & Vegetable Stir-fry, a Cooling Orchard-glazed Meat, a Warming Hearty Stew). A dish with a
 *    buff of its own keeps that one, and two different effects in the pot cancel out
 *  - the plain pairings (any meat with any vegetable, fish with herbs, soba with an egg...) are what two everyday
 *    ingredients make instead of a stew
 *  - nothing matches: a Simple Stew, or a Hearty Stew from three or more ingredients; only seasoning, or anything
 *    that is not an ingredient: Dubious Food
 *  - a rich pot (two or more rarity points above the bare recipe: two extra ingredients, or a much finer cut than
 *    it asks for; for a stew, finer cuts than common ones) makes the dish's Lavish helping (data/foods.ts lavish()):
 *    more healing, a longer buff
 */
import { ITEMS } from './items.js';
import { KIND, richId, rideId } from './foods.js';

type Item = { id: string; name: string; type: string; rarity: string; ingredient?: boolean; tags?: string[]; effect?: string };
const item = (id: string) => (ITEMS as Record<string, Item | undefined>)[id];

export interface Recipe {
  /** The dish (an item id). */
  id: string;
  /** One entry per ingredient: an item id, or '@kind'. */
  needs: string[];
  /** The page of the recipe book it is listed on. */
  page: Page;
  /** Wants nothing in the pot but its own kinds (seasoning aside). */
  only?: boolean;
  /** The plain dish of an effect ingredient (two different effects in the pot spoil it). */
  plain?: boolean;
  /** Everyone knows how to make it: in the book from the start. */
  known?: boolean;
  /** Shown as "???" until cooked. */
  secret?: boolean;
}
export type Page = 'rice' | 'meat' | 'fish' | 'greens' | 'sweets';
export const PAGES: [Page, string][] = [['rice', 'Rice & Noodles'], ['meat', 'Meat'], ['fish', 'Fish & Sea'], ['greens', 'Vegetables & Eggs'], ['sweets', 'Fruit, Sweets & Tea']];
/** The most a pot holds. */
export const POT_SIZE = 5;

const R = (page: Page, id: string, needs: string[], o: Partial<Recipe> = {}): Recipe => ({ id, needs, page, ...o });
const only = { only: true }, known = { only: true, known: true }, plain = { plain: true, known: true }, secret = { secret: true };

/** Every dish a pot can make, narrower recipes first within the same number of needs. */
export const RECIPES: Recipe[] = [
  // ---- rice and noodles
  R('rice', 'chirashi', ['@fish', 'rice', 'bird_egg', 'seaweed']),
  R('rice', 'curry_rice', ['@meat', 'rice', '@vegetable', '@spice']),
  R('rice', 'oyakodon', ['@bird', 'bird_egg', 'rice']),
  R('rice', 'fried_rice', ['rice', 'bird_egg', 'wild_onion']),
  R('rice', 'ochazuke', ['rice', 'tea_leaf', '@fish']),
  R('rice', 'kamo_soba', ['buckwheat', '@bird', 'wild_onion']),
  R('rice', 'unagi_don', ['river_eel', 'rice']),
  R('rice', 'sushi', ['@fish', 'rice']),
  R('rice', 'meat_rice_bowl', ['@meat', 'rice']),
  R('rice', 'chestnut_rice', ['chestnut', 'rice']),
  R('rice', 'ume_onigiri', ['ume', 'rice']),
  R('rice', 'maki_roll', ['seaweed', 'rice']),
  R('rice', 'egg_rice', ['bird_egg', 'rice']),
  R('rice', 'coconut_rice', ['coconut', 'rice']),
  R('rice', 'mushroom_rice', ['@mushroom', 'rice']),
  R('rice', 'herb_porridge', ['@herb', 'rice']),
  R('rice', 'tororo_soba', ['buckwheat', 'mountain_yam']),
  R('rice', 'mushroom_soba', ['buckwheat', '@mushroom']),
  R('rice', 'pine_porridge', ['pine_nut', 'rice']),
  R('rice', 'clam_rice', ['clam', 'rice']),
  R('rice', 'tsukimi_soba', ['buckwheat', 'bird_egg']),
  R('rice', 'niku_soba', ['buckwheat', '@meat']),
  R('rice', 'nishin_soba', ['buckwheat', '@fish']),
  R('rice', 'takikomi', ['rice', '@vegetable']),
  R('rice', 'sansai_soba', ['buckwheat', '@vegetable']),
  R('rice', 'swift_rice', ['swift_radish'], plain),
  R('rice', 'steamed_rice', ['rice'], known),
  R('rice', 'soba', ['buckwheat'], only),
  // ---- meat
  R('meat', 'sukiyaki', ['@meat', 'tofu', 'wild_onion', 'bird_egg']),
  R('meat', 'feast_roast', ['gourmet_meat', '@herb', 'rock_salt'], secret),
  R('meat', 'nikujaga', ['@meat', 'mountain_yam', 'wild_onion']),
  R('meat', 'blazing_tofu', ['tofu', 'spicy_pepper', '@meat']),
  R('meat', 'hot_pot', ['@meat', '@vegetable', 'spicy_pepper']),
  R('meat', 'karaage', ['@bird', 'ginger']),
  R('meat', 'yakitori', ['@bird', 'wild_onion']),
  R('meat', 'tail_kebab', ['scaly_tail', '@spice']),
  R('meat', 'ginger_pork', ['@meat', 'ginger']),
  R('meat', 'honey_ribs', ['@meat', 'mountain_honey']),
  R('meat', 'salt_roast', ['@meat', 'rock_salt']),
  R('meat', 'tataki', ['@meat', 'wasabi']),
  R('meat', 'meat_skewers', ['@meat', '@mushroom']),
  R('meat', 'niku_dofu', ['@meat', 'tofu']),
  R('meat', 'tsukune', ['@meat', 'bird_egg']),
  R('meat', 'meat_veg', ['@meat', '@vegetable']),
  R('meat', 'herb_meat', ['@meat', '@herb']),
  R('meat', 'fruit_meat', ['@meat', '@fruit']),
  R('meat', 'mighty_skewer', ['mighty_bamboo'], plain),
  R('meat', 'seared_steak', ['@meat'], known),
  // ---- fish and the sea
  R('fish', 'yosenabe', ['@fish', 'clam', '@vegetable', 'miso']),
  R('fish', 'glowfin_sashimi', ['glowfin', 'wasabi', 'shiso'], secret),
  R('fish', 'miso_soup', ['miso', 'tofu', 'seaweed']),
  R('fish', 'chawanmushi', ['bird_egg', '@mushroom', 'clam']),
  R('fish', 'coconut_curry', ['@fish', 'coconut', '@spice']),
  R('fish', 'salt_bream', ['sea_bream', 'rock_salt']),
  R('fish', 'clam_soup', ['clam', 'miso']),
  R('fish', 'sashimi', ['@fish', 'wasabi']),
  R('fish', 'char_chowder', ['ice_char', '@vegetable']),
  R('fish', 'steamed_clams', ['clam', '@herb']),
  R('fish', 'yuzu_fish', ['@fish', 'yuzu']),
  R('fish', 'fish_mushroom', ['@fish', '@mushroom']),
  R('fish', 'simmered_fish', ['@fish', '@vegetable']),
  R('fish', 'herb_fish', ['@fish', '@herb']),
  R('fish', 'fish_feast', ['@fish', '@fish'], only),
  R('fish', 'grilled_clams', ['clam'], only),
  R('fish', 'grilled_fish', ['@fish'], known),
  // ---- vegetables, tofu and eggs
  R('greens', 'oden', ['swift_radish', 'tofu', 'bird_egg', 'miso'], secret),
  R('greens', 'veg_stirfry', ['@vegetable', '@vegetable', '@mushroom']),
  R('greens', 'kabocha_soup', ['kabocha', 'miso']),
  R('greens', 'lotus_chips', ['lotus_root', 'rock_salt']),
  R('greens', 'hiyayakko', ['tofu', 'shiso']),
  R('greens', 'seaweed_salad', ['seaweed', 'yuzu']),
  R('greens', 'matsutake_soup', ['matsutake', 'yuzu']),
  R('greens', 'omelette', ['bird_egg', 'bird_egg']),
  R('greens', 'mushroom_omelette', ['bird_egg', '@mushroom']),
  R('greens', 'pickles', ['@vegetable', 'rock_salt']),
  R('greens', 'salad', ['@vegetable', '@herb']),
  R('greens', 'garden_omelette', ['bird_egg', '@vegetable']),
  R('greens', 'shira_ae', ['tofu', '@vegetable']),
  R('greens', 'mushroom_saute', ['@vegetable', '@mushroom']),
  R('greens', 'namasu', ['@vegetable', '@fruit']),
  R('greens', 'yudofu', ['tofu'], only),
  R('greens', 'glowcap_broth', ['glowcap'], plain),
  R('greens', 'boiled_egg', ['bird_egg'], known),
  R('greens', 'roasted_veg', ['@vegetable'], known),
  R('greens', 'grilled_mushrooms', ['@mushroom'], known),
  // ---- fruit, sweets and tea
  R('sweets', 'moon_feast', ['gourmet_meat', 'glowcap', 'dusk_berry'], secret),
  R('sweets', 'date_cake', ['date', '@nut', '@grain']),
  R('sweets', 'castella', ['bird_egg', 'mountain_honey', '@grain']),
  R('sweets', 'dusk_nectar', ['dusk_berry', 'mountain_honey'], secret),
  R('sweets', 'oasis_sherbet', ['cactus_fruit', 'frost_mint']),
  R('sweets', 'mulled_berries', ['winter_berry', 'ginger']),
  R('sweets', 'umeboshi', ['ume', 'rock_salt']),
  R('sweets', 'honey_apple', ['apple', 'mountain_honey']),
  R('sweets', 'autumn_plate', ['persimmon', 'chestnut']),
  R('sweets', 'yuzu_tea', ['yuzu', 'mountain_honey']),
  R('sweets', 'dango', ['mountain_honey', 'rice']),
  R('sweets', 'candied_fruit', ['@fruit', 'mountain_honey']),
  R('sweets', 'island_bowl', ['coconut', '@fruit']),
  R('sweets', 'herbal_tonic', ['healing_herb', '@herb']),
  R('sweets', 'trail_mix', ['@nut', '@fruit']),
  R('sweets', 'daifuku', ['rice', '@fruit']),
  R('sweets', 'cordial', ['@fruit', '@herb']),
  R('sweets', 'fruit_medley', ['@fruit', '@fruit'], only),
  R('sweets', 'spicy_stew', ['spicy_pepper'], plain),
  R('sweets', 'chilled_soup', ['frost_mint'], plain),
  R('sweets', 'honey_cake', ['mountain_honey'], plain),
  R('sweets', 'ginger_tea', ['ginger'], plain),
  R('sweets', 'cactus_sorbet', ['cactus_fruit'], plain),
  R('sweets', 'green_tea', ['tea_leaf'], only),
  R('sweets', 'baked_fruit', ['@fruit'], known),
  R('sweets', 'roasted_nuts', ['@nut'], known),
  R('sweets', 'herb_broth', ['@herb'], only),
];
/** Recipe by dish id. */
export const RECIPE: Record<string, Recipe> = Object.fromEntries(RECIPES.map(r => [r.id, r]));

/** Does an ingredient cover a need? */
export const fits = (id: string, need: string) => (need[0] === '@' ? !!item(id)?.tags?.includes(need.slice(1)) : id === need);
/** A need in words: the ingredient's name, or "any meat". */
export const needName = (need: string) => (need[0] === '@' ? `any ${KIND[need.slice(1)] ?? need.slice(1)}` : item(need)?.name ?? need);

/** A need as a hint gives it: its kind ('fish'); a named ingredient's own kind ('grain' for rice). */
const kindOf = (n: string) => KIND[n[0] === '@' ? n.slice(1) : item(n)?.tags?.[0] ?? ''] ?? 'something';
/**
 * The recipe book's hint for each recipe not cooked yet (by dish id): the kinds of ingredient it takes, "fish + grain".
 * Where hints would read alike, all of them but the plainest name their most telling ingredient (the one the fewest
 * recipes ask for): Unagi Don "Marsh Eel + grain", Nishin Soba "Buckwheat + fish", Nigiri Sushi still "fish + grain".
 * No two hints read the same, and most still give no ingredient away.
 */
export const HINT: Record<string, string> = (() => {
  const uses = new Map<string, number>();
  for (const r of RECIPES) for (const n of r.needs) if (n[0] !== '@') uses.set(n, (uses.get(n) ?? 0) + 1);
  const book = RECIPES.filter(r => !r.known && !r.secret), shown = new Map(book.map(r => [r.id, r.needs.map(kindOf)]));
  const telling = (r: Recipe) => { // the named need not given yet that the fewest recipes use (-1: none left)
    let best = -1;
    r.needs.forEach((n, i) => { if (n[0] !== '@' && shown.get(r.id)![i] !== item(n)?.name && (best < 0 || uses.get(n)! < uses.get(r.needs[best])!)) best = i; });
    return best;
  };
  for (let changed = true; changed;) {
    changed = false;
    const alike = new Map<string, Recipe[]>();
    for (const r of book) { const k = [...shown.get(r.id)!].sort().join('+'); alike.set(k, [...(alike.get(k) ?? []), r]); }
    for (const g of alike.values()) {
      if (g.length < 2) continue;
      const tell = g.filter(r => telling(r) >= 0).sort((a, b) => uses.get(a.needs[telling(a)])! - uses.get(b.needs[telling(b)])!);
      for (const r of tell.length === g.length ? tell.slice(0, -1) : tell) { const i = telling(r); shown.get(r.id)![i] = item(r.needs[i])!.name; changed = true; }
    }
  }
  return Object.fromEntries(book.map(r => [r.id, shown.get(r.id)!.join(' + ')]));
})();

/** Can every need be given its own ingredient of the pot? (needs are at most four: a small search) */
function covers(needs: string[], pot: string[], used: boolean[] = [], k = 0): boolean {
  if (k === needs.length) return true;
  for (let i = 0; i < pot.length; i++) {
    if (used[i] || !fits(pot[i], needs[k])) continue;
    used[i] = true; const ok = covers(needs, pot, used, k + 1); used[i] = false;
    if (ok) return true;
  }
  return false;
}
/** Named ingredients count three, kinds one; ten per need: more needs always beat fewer. */
const weight = (r: Recipe) => r.needs.reduce((s, n) => s + 10 + (n[0] === '@' ? 1 : 3), 0);
const ORDER = RECIPES.map((r, i) => [r, weight(r), i] as const).sort((a, b) => b[1] - a[1] || a[2] - b[2]).map(([r]) => r); // most specific first
/** The buff an item gives when eaten, if any. */
const buffOf = (id: string) => (item(id) as { buff?: { kind: string } } | undefined)?.buff?.kind;
const RARITY_PTS: Record<string, number> = { common: 1, fine: 2, rare: 3 };
const pts = (id: string) => RARITY_PTS[item(id)?.rarity ?? 'common'] ?? 1;
/** How rich a pot is for a recipe: its ingredients' rarity points above what the bare recipe takes. */
const richness = (r: Recipe, pot: string[]) => pot.reduce((s, id) => s + pts(id), 0) - r.needs.reduce((s, n) => s + (n[0] === '@' ? 1 : pts(n)), 0);

export interface Cooked {
  /** The item the pot gives (a dish, its Lavish helping, either one carrying an effect, a stew or Dubious Food). */
  dish: string;
  /** The recipe it made, or null for the stews and Dubious Food. */
  recipe: Recipe | null;
  /** A Lavish helping. */
  rich: boolean;
  /** The effect an ingredient puts into a dish that has none of its own (data/foods.ts ride()), or null. */
  carried: string | null;
  /** Effects of ingredients that the dish does not carry (the pepper in a Sukiyaki): worth telling the cook. */
  lost: string[];
}

/**
 * What a pot makes.
 * @param ids item ids in the pot (1 to POT_SIZE)
 */
export function cookPot(ids: string[]): Cooked {
  const dud: Cooked = { dish: 'dubious_food', recipe: null, rich: false, carried: null, lost: [] };
  const items = ids.map(item);
  if (!items.length || items.some(it => !it || it.type !== 'food')) return dud;
  const pot = ids.filter(id => item(id)!.ingredient), seasoning = (id: string) => !!item(id)!.tags?.includes('seasoning');
  if (!pot.some(id => !seasoning(id))) return dud; // leftovers and salt: not a meal
  const effects = [...new Set(pot.map(id => item(id)!.effect).filter(Boolean) as string[])];
  let recipe = ORDER.find(r => covers(r.needs, pot) && (!r.only || pot.every(id => seasoning(id) || r.needs.some(n => fits(id, n))))) ?? null;
  // a plain dish is its effect ingredient with one thing more at most: two or more others no recipe joins make a stew
  if (recipe?.plain && pot.filter(id => !seasoning(id) && !fits(id, recipe!.needs[0])).length >= 2) recipe = null;
  if (recipe?.plain && effects.length > 1) return dud;
  const base = recipe?.id ?? (ids.length >= 3 ? 'hearty_stew' : 'simple_stew'); // (a stew asks for nothing: any finer cut makes it richer)
  const rich = (recipe ? richness(recipe, pot) : pot.reduce((s, id) => s + pts(id) - 1, 0)) >= 2 && !!item(richId(base)), dish = rich ? richId(base) : base;
  // a dish without a buff of its own carries the pot's one effect (two different ones cancel out)
  const own = buffOf(dish), carried = !own && effects.length === 1 && item(rideId(dish, effects[0])) ? effects[0] : null;
  return { dish: carried ? rideId(dish, carried) : dish, recipe, rich, carried, lost: effects.filter(e => e !== own && e !== carried) };
}
/** The dish a set of ingredients (item ids) makes. */
export const cook = (ids: string[]): string => cookPot(ids).dish;

/**
 * Prices of ingredients (mon). The market stalls sell the staples everywhere and a little local produce
 * (data/shops.ts); chests hold a few of any of these (world/Discovery.ts).
 */
export const INGREDIENT_PRICES: Record<string, number> = {
  // staples
  rice: 8, buckwheat: 8, rock_salt: 6, miso: 12, tofu: 10, bird_egg: 9,
  // produce
  wild_mushroom: 6, river_fish: 12, wild_onion: 6, lotus_root: 9, mountain_yam: 10, kabocha: 10, watercress: 6, seaweed: 6,
  apple: 8, persimmon: 9, winter_berry: 9, date: 10, coconut: 12, yuzu: 9, ume: 8, chestnut: 8, pine_nut: 9, shiso: 6, tea_leaf: 8, clam: 12,
  // the ones with an effect, and the fine ones
  spicy_pepper: 18, frost_mint: 18, ginger: 20, cactus_fruit: 22, wasabi: 24, matsutake: 35, mountain_honey: 40, mighty_bamboo: 45, swift_radish: 45,
  glowcap: 50, dusk_berry: 30,
};

/** Every ingredient id (data/foods.ts and the older ones of data/items.js). */
export const allIngredients = (): string[] => Object.values(ITEMS as Record<string, Item>).filter(it => it.ingredient).map(it => it.id);
