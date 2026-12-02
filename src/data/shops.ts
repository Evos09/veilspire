/**
 * Town merchants: what each town's market stall sells, and prices in mon (the coin monsters drop).
 * Author: Claude.
 *
 * Every town sells the basics; stock grows with the town's tier (roughly how far it lies from Emberhearth), so the
 * better blades and armour are found out in the harder biomes. Legendary blades are never sold.
 * Cooking: every stall sells the staples nobody can gather in quantity (rice, buckwheat, salt, miso, tofu, eggs) and a
 * few things from its own region (LOCAL); the rest grows wild (world/Forage.ts), is hunted or is fished. The frost and
 * fire towns trade in what keeps the weather off: peppers and ginger at Rimeholt, frost mint at Sahl and Hinomura.
 * Materials (monster drops) can be sold back: SELL_COMMON / SELL_RARE mon each. So can spare weapons: SELL_PER_DMG mon
 * per point of damage, never a legendary Warden blade.
 * Even Emberhearth's stall has a two-handed sword, a nodachi, a spear, an axe, a club, a knife and a bow on it: every
 * family can be tried in the first hour.
 */
import { INGREDIENT_PRICES } from './cooking.js';

export const PRICES: Record<string, number> = {
  ...INGREDIENT_PRICES, // cooking ingredients (data/cooking.ts)
  // food
  healing_herb: 8, onigiri: 15, herbal_salve: 60, ember_onigiri: 120, dojo_elixir: 900,
  // armour and charms
  straw_kasa: 40, ronin_mask: 55, hachimaki: 60, ronin_hood: 90, travel_robe: 80, jingasa: 400, ashigaru_do: 900, kabuto: 2200, o_yoroi: 4200,
  travel_haori: 640, lacquer_cuffs: 380, striped_hakama: 460, patched_kimono: 120, road_wraps: 40, field_trousers: 70,
  ashigaru_kote: 420, ashigaru_suneate: 480, kozane_do: 2600, kozane_kote: 1400, kozane_haidate: 1600, oyoroi_kote: 2200, oyoroi_haidate: 2600,
  omamori_hearth: 1200, omamori_wind: 2500,
  // fishing (world/Fishing.ts)
  fishing_rod: 120,
  // weapons
  river_wakizashi: 1500, arming_sword: 2400, ronin_tachi: 2600, temple_nodachi: 3500, dune_scimitar: 4500, iron_greatsword: 6000,
  firewood: 10, rice_straw: 8, wood_bundle: 45,
  worn_tanto: 60, long_bokuto: 140, woodcutter_ono: 110, bamboo_yari: 90, oak_kanabo: 130, hunter_yumi: 180, arrows: 30,
  ashigaru_nodachi: 700, su_yari: 620, aikuchi: 520, field_naginata: 560, bearded_ono: 680, harrow_greatblade: 1100, studded_kanabo: 1300, han_yumi: 1200,
  masakari: 3200, war_yumi: 3600,
};

const BASIC = ['healing_herb', 'onigiri', 'straw_kasa', 'hachimaki', 'travel_robe', 'fishing_rod', 'arrows', 'firewood', 'rice_straw', 'wood_bundle'];
/** Cooking staples: sold at every stall. */
export const STAPLES = ['rice', 'buckwheat', 'rock_salt', 'miso', 'tofu', 'bird_egg'];
/** What each town's stall sells of its own region's produce (and what its weather calls for). */
export const LOCAL: Record<string, string[]> = {
  emberhearth: ['wild_onion', 'apple', 'wild_mushroom', 'river_fish'],
  reedwick: ['lotus_root', 'watercress', 'river_fish', 'ume'],
  yugure: ['shiso', 'tea_leaf', 'dusk_berry', 'mighty_bamboo'],
  momijidani: ['chestnut', 'persimmon', 'wild_mushroom', 'mountain_honey', 'mighty_bamboo'],
  kazehara: ['swift_radish', 'pine_nut', 'wasabi', 'mountain_honey'],
  tidewatch: ['seaweed', 'clam', 'coconut', 'yuzu'],
  sahl: ['date', 'cactus_fruit', 'frost_mint', 'spicy_pepper'],
  hinomura: ['spicy_pepper', 'ginger', 'frost_mint', 'mountain_yam'],
  rimeholt: ['spicy_pepper', 'ginger', 'winter_berry', 'pine_nut'],
  furuhashi: ['kabocha', 'ginger', 'tea_leaf', 'wild_onion'],
};
const TIER = [
  [...BASIC, 'patched_kimono', 'road_wraps', 'field_trousers', 'worn_tanto', 'long_bokuto', 'woodcutter_ono', 'bamboo_yari', 'oak_kanabo', 'hunter_yumi', 'ashigaru_nodachi'],
  [...BASIC, 'herbal_salve', 'ronin_hood', 'jingasa', 'travel_haori', 'lacquer_cuffs', 'striped_hakama', 'river_wakizashi', 'su_yari', 'field_naginata', 'aikuchi', 'hunter_yumi', 'ashigaru_nodachi', 'omamori_hearth'],
  [...BASIC, 'herbal_salve', 'ember_onigiri', 'jingasa', 'travel_haori', 'lacquer_cuffs', 'striped_hakama', 'ashigaru_do', 'ashigaru_kote', 'ashigaru_suneate', 'arming_sword', 'ronin_tachi', 'harrow_greatblade', 'bearded_ono', 'studded_kanabo', 'han_yumi', 'omamori_hearth'],
  [...BASIC, 'herbal_salve', 'ember_onigiri', 'dojo_elixir', 'ashigaru_do', 'kabuto', 'kozane_do', 'kozane_kote', 'kozane_haidate', 'temple_nodachi', 'dune_scimitar', 'masakari', 'han_yumi', 'omamori_wind'],
  [...BASIC, 'herbal_salve', 'ember_onigiri', 'dojo_elixir', 'kabuto', 'o_yoroi', 'oyoroi_kote', 'oyoroi_haidate', 'iron_greatsword', 'dune_scimitar', 'masakari', 'war_yumi', 'omamori_wind'],
];
/** Town id -> tier (index into TIER). */
const TOWN_TIER: Record<string, number> = {
  emberhearth: 0, reedwick: 1, yugure: 1, momijidani: 2, kazehara: 2, tidewatch: 3, sahl: 3, hinomura: 3, rimeholt: 4, furuhashi: 4,
};

/** Items (ids) the merchant in a town sells. */
export const stockOf = (townId: string): string[] => [...TIER[TOWN_TIER[townId] ?? 1], ...STAPLES, ...(LOCAL[townId] ?? [])];

/** What is sold by the bundle: one purchase gives this many (the price is the bundle's). */
export const BUNDLE: Record<string, number> = { arrows: 10 };
export const SELL_COMMON = 6, SELL_RARE = 45;
/** A weapon sells for this many mon per point of its damage (a merchant pays far less than it would ask). */
export const SELL_PER_DMG = 4;

/** A merchant's name per town (Heian-period clan names). */
export const MERCHANTS: Record<string, string> = {
  emberhearth: 'Merchant Tomoe', reedwick: 'Merchant Kiyohara', tidewatch: 'Merchant Ōe', rimeholt: 'Merchant Tachibana',
  sahl: 'Merchant Ono', momijidani: 'Merchant Ariwara', kazehara: 'Merchant Minamoto', hinomura: 'Merchant Taira',
  furuhashi: 'Merchant Sugawara', yugure: 'Merchant Izumi',
};

/** Where a town's market stall stands, relative to the town centre (the plaza's north-east, clear of streets and lanterns). */
export const STALL = { angle: Math.PI / 4, r: 21 };
