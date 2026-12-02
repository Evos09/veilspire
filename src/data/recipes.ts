/**
 * Crafting recipes (roadmap step 13, optional). Author: Claude.
 * Each recipe turns bag items (mostly monster drops) into weapons, food or charms through Inventory.craft(recipe).
 * Item ids are those of src/data/items.js (monster drops are the slug of their name, e.g. 'boar_hide').
 *
 * Weapons: the blades of the beast-folk are forged, never dropped, and so is every heavy weapon past the shops'. Each takes the materials of its own region's
 * monsters and, past the first, a trophy only a Warden drops (the one before that region's own). Field monsters follow
 * the player's level, so their materials are easy to gather anywhere; the Warden trophy is what keeps a strong blade
 * out of a new player's hands.
 */

export interface Recipe {
  id: string;
  /** Which tab of the crafting panel lists it. */
  kind: 'weapon' | 'supply';
  /** What is made. */
  out: { id: string; n: number };
  /** What is used up. */
  in: { id: string; n: number }[];
  /** One line of flavour for the crafting panel. */
  note: string;
}

const sword = (id: string, note: string, ...needs: [string, number][]): Recipe =>
  ({ id, kind: 'weapon', out: { id, n: 1 }, in: needs.map(([i, n]) => ({ id: i, n })), note });

export const RECIPES: Recipe[] = [
  // ---- weapons (weakest first)
  sword('bamboo_yari', 'Cut it on the slant and hold it over the fire.', ['thorn_bristle', 2], ['boar_hide', 1]),
  sword('oak_kanabo', 'A root-end of oak, bound with hide.', ['log', 1], ['boar_hide', 3], ['thorn_bristle', 3]),
  sword('bandit_wakizashi', 'A short blade ground from scrap, the way the tanuki make theirs.', ['tanuki_leaf', 3], ['thorn_bristle', 4], ['boar_hide', 2]),
  sword('river_wakizashi', 'A companion blade, its grip wrapped in soft hide.', ['tanuki_leaf', 4], ['puffcap_fluff', 4], ['boar_hide', 4]),
  sword('ronin_tachi', 'A long cavalry blade, braced with marsh shell.', ['bat_wing_membrane', 5], ['kappa_shell_shard', 3], ['thorn_bristle', 6]),
  sword('moon_kaiken', 'Ground thin against a bat-wing strop.', ['bat_wing_membrane', 6], ['kappa_shell_shard', 2]),
  sword('heron_naginata', 'A pale blade lashed to a long pole with river cord.', ['plank', 1], ['kappa_shell_shard', 4], ['lurker_slime_gland', 3], ['bat_wing_membrane', 3]),
  sword('boarsplitter', 'A butcher\'s dream, tempered on the Aurox\'s antler.', ['boar_hide', 8], ['thorn_bristle', 8], ['aurox_antler', 1]),
  sword('kappa_wakizashi', 'Shell and river slime, quenched on the Aurox\'s antler. It never dries.', ['kappa_shell_shard', 5], ['lurker_slime_gland', 4], ['aurox_antler', 1]),
  sword('akaguma_nodachi', 'A bear\'s field sword. The Matriarch\'s scale gives the edge its bite.', ['red_bear_pelt', 5], ['amber_antler', 4], ['matriarch_scale', 1]),
  sword('jumonji_yari', 'The cross-moons are cut from one piece of iron and set on the Matriarch\'s scale.', ['plank', 1], ['red_bear_pelt', 4], ['amber_antler', 5], ['matriarch_scale', 1]),
  sword('whisper_tanto', 'Ground on the Matriarch\'s scale until only the edge is left.', ['tengu_feather', 3], ['bat_wing_membrane', 6], ['matriarch_scale', 1]),
  sword('stillwater_yari', 'A narrow head on a shaft lacquered with marsh slime, balanced with a tengu feather.', ['plank', 1], ['tengu_feather', 4], ['lurker_slime_gland', 6], ['thornwyrm_heartwood', 1]),
  sword('moonreaver_odachi', 'The Wyrm\'s heartwood is the only thing that will stay straight long enough to fit it.', ['prism_feather', 6], ['amber_antler', 5], ['thornwyrm_heartwood', 1]),
  sword('oni_tetsubo', 'Hammered out of a single ash-iron bar and spiked for spite.', ['red_bear_pelt', 6], ['ash_core', 3], ['thornwyrm_heartwood', 1]),
  sword('ember_crescent', 'Left in the forge a little too long, on purpose.', ['molten_gel', 4], ['ember_tail', 4], ['thornwyrm_heartwood', 1]),
  sword('ash_ono', 'Ash-iron quenched in the Wyrm\'s sap.', ['ash_core', 4], ['molten_gel', 3], ['thornwyrm_heartwood', 1]),
  sword('tengu_tachi', 'Feather-light, with a heartwood grip. The wind follows the cut.', ['tengu_feather', 5], ['prism_feather', 4], ['thornwyrm_heartwood', 1]),
  sword('oni_cleaver', 'A slab of ash-iron, cooled with a plume of storm glass.', ['ash_core', 5], ['molten_gel', 5], ['stormglass_plume', 1]),
  sword('storm_yumi', 'One thread of the Roc\'s tail for a string, and the patience to wind it.', ['tengu_feather', 8], ['prism_feather', 6], ['stormglass_plume', 1]),
  sword('gravestone_blade', 'An anvil of the dead forge, ground to an edge with storm-glass.', ['ash_core', 8], ['molten_gel', 6], ['stormglass_plume', 1]),
  sword('warden_glaive', 'A castle-stair blade, chilled in the Colossus\'s heart.', ['glass_horn', 5], ['jackal_fang', 6], ['colossus_ice_heart', 1]),
  sword('jackal_scimitar', 'A raider\'s crescent, tempered in the cold of the Colossus\'s heart.', ['jackal_fang', 6], ['glass_horn', 3], ['colossus_ice_heart', 1]),
  sword('reefblade', 'Living coral set on a guard cut from the Sultan\'s carapace.', ['coral_core', 5], ['reef_shell', 6], ['sultan_carapace', 1]),
  sword('yoroi_doshi', 'Three edges and no curve, ground from the Sultan\'s carapace.', ['reef_shell', 5], ['coral_core', 3], ['sultan_carapace', 1]),
  sword('thunderhead', 'Storm-glass set in black oak; the Sultan\'s carapace holds it in.', ['coral_core', 5], ['reef_shell', 5], ['sultan_carapace', 1]),
  sword('skypiercer', 'The head is drawn out along a Leviathan fang.', ['sentinel_gear', 4], ['reef_shell', 6], ['leviathan_fang', 1]),
  sword('widowmaker_ono', 'Two halves of a moon, hung on a Leviathan fang until they agree.', ['sentinel_gear', 5], ['rusted_collar', 5], ['leviathan_fang', 1]),
  sword('ruin_katana', 'Old brass fittings on a blade drawn out along a Leviathan fang.', ['sentinel_gear', 6], ['rusted_collar', 4], ['leviathan_fang', 1]),
  sword('thorn_katana', 'Rose thorns grow along its back; the mainspring makes them bloom.', ['rose_gauntlet', 6], ['moonpowder', 4], ['mainspring_of_orrery', 1]),
  // ---- supplies
  { id: 'wood_bundle', kind: 'supply', out: { id: 'wood_bundle', n: 1 }, in: [{ id: 'firewood', n: 4 }, { id: 'rice_straw', n: 2 }], note: 'Twist the straw into rope and tie it tight. Enough for one night of fire.' },
  { id: 'arrows', kind: 'supply', out: { id: 'arrows', n: 8 }, in: [{ id: 'rice_straw', n: 2 }, { id: 'thorn_bristle', n: 2 }], note: 'Straw for the shafts, a bristle for each head. Rough, but they fly.' },
  // ---- wood from felled trees (world/Woodcutting.ts)
  { id: 'split_log', kind: 'supply', out: { id: 'firewood', n: 4 }, in: [{ id: 'log', n: 1 }], note: 'Stand it on end and split it along the grain: four lengths, a bundle\'s worth.' },
  { id: 'plank', kind: 'supply', out: { id: 'plank', n: 2 }, in: [{ id: 'log', n: 1 }], note: 'Split down the middle and planed flat on both halves.' },
  { id: 'cedar_arrows', kind: 'supply', out: { id: 'arrows', n: 16 }, in: [{ id: 'plank', n: 1 }, { id: 'thorn_bristle', n: 2 }, { id: 'rice_straw', n: 1 }], note: 'Shafts split straight from a plank, bound with straw: twice as many, and truer than straw alone.' },
  // ---- food and charms
  { id: 'herbal_salve', kind: 'supply', out: { id: 'herbal_salve', n: 1 }, in: [{ id: 'healing_herb', n: 2 }, { id: 'lurker_slime_gland', n: 1 }], note: 'Herbs pounded into bog-lurker slime. Heals far better than either.' },
  { id: 'ember_onigiri', kind: 'supply', out: { id: 'ember_onigiri', n: 1 }, in: [{ id: 'onigiri', n: 2 }, { id: 'ember_tail', n: 1 }], note: 'Rice grilled over a salamander tail. Warm for hours.' },
  { id: 'dojo_elixir', kind: 'supply', out: { id: 'dojo_elixir', n: 1 }, in: [{ id: 'healing_herb', n: 3 }, { id: 'puffcap_fluff', n: 2 }], note: 'Master Hayame\'s recipe: puffcap spores steeped with herbs.' },
  { id: 'omamori_hearth', kind: 'supply', out: { id: 'omamori_hearth', n: 1 }, in: [{ id: 'boar_hide', n: 3 }, { id: 'thorn_bristle', n: 2 }], note: 'A shrine charm stitched from hide and bristle.' },
  { id: 'omamori_wind', kind: 'supply', out: { id: 'omamori_wind', n: 1 }, in: [{ id: 'tengu_feather', n: 1 }, { id: 'prism_feather', n: 2 }], note: 'A feather charm that holds a breath of wind.' },
];
