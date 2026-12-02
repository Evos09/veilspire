// Writes assets_src/weapons.json for the Blender build (tools/blender/build_weapons.py) from src/data/weapons.js: every
// weapon's merged shape, so what the game fights with and what Blender models are one set of numbers.
// Usage: node tools/export_weapons.mjs
// Author: Claude.
import { writeFileSync } from 'node:fs';
import { WEAPON_LIST, WEAPON_STATS } from '../src/data/weapons.js';

const out = WEAPON_LIST.map(w => {
  const s = WEAPON_STATS[w.id];
  return { id: w.id, name: w.name, cls: w.cls, family: s.family, hands: s.hands, rarity: w.rarity, chop: !!s.chop, shape: s.shape };
});
writeFileSync('assets_src/weapons.json', JSON.stringify(out, null, 1));
console.log(`weapons.json: ${out.length} weapons`);
