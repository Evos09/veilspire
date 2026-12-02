// Dumps every generatable object in the game to JSON for tools/generate_assets.py.
// Each asset: { cat, id, name, prompt, model, ratio, prio, ... } — model=true means
// Qwen image -> TRELLIS.2 3D GLB; otherwise the Qwen image itself is the asset (icons, textures, art).
// Usage: node tools/export_catalog.mjs
import { writeFileSync, mkdirSync } from 'node:fs';
import { REGIONS } from '../src/data/world.js';
import { MOBS } from '../src/data/mobs.js';
import { ITEMS, WEAPON_CLASSES } from '../src/data/items.js';
import { PROLOGUE, GENERALS } from '../src/data/story.js';

// "object on white" style so TRELLIS.2 gets a clean silhouette
const OBJ = 'single object, centered, full view, isolated on a pure white background, soft studio lighting, photorealistic PBR materials, AAA video game asset, Unreal Engine 5 render, ultra detailed, 8k';
const ICON = 'single object, centered, isolated on a pure white background, soft studio lighting, photorealistic, AAA game inventory icon render, ultra detailed';
const ART = 'cinematic key art, feudal Japan inspired fantasy, photorealistic, volumetric light, atmospheric haze, AAA open-world game, Unreal Engine 5, ultra detailed, 8k';
const TILE = 'seamless tileable texture, flat top-down orthographic photo, even diffuse lighting, no shadows, no perspective, photogrammetry scan, 8k';
const assets = [];
const add = (cat, id, name, prompt, model, extra = {}) => assets.push({ cat, id, name, prompt, model, ratio: '1:1', prio: 5, ...extra });

// priority 1: textures + key art (cheap images, biggest visual change)
for (const [id, p] of Object.entries({
  ground: 'dry golden meadow soil with small pebbles and dry grass stems', rock: 'weathered grey granite cliff rock with cracks and lichen',
  sand: 'fine desert sand with soft wind ripples', frost: 'wind-packed snow surface', plaster: 'old white Japanese lime plaster wall, subtle stains and hairline cracks',
  wood: 'dark aged cedar wood planks, vertical grain', stone: 'Japanese castle stone wall of fitted granite blocks', roof: 'rows of dark grey Japanese kawara clay roof tiles',
})) add('textures', id, id, `${p}, ${TILE}`, false, { tile: true, prio: 1 });
add('art', 'title', 'Title key art', `a lone ronin in a straw hat standing in a vast golden grass field at golden hour, a colossal Japanese castle keep rising into the clouds in the distance, ${ART}`, false, { ratio: '16:9', prio: 1 });
PROLOGUE.forEach((p, i) => add('art', `prologue${i + 1}`, p.h, `${p.t} ${ART}`, false, { ratio: '16:9', prio: 1 }));
add('art', 'hayame', 'Master Hayame', `portrait of an elderly Japanese swordmistress with white hair tied up, grey kimono, stern kind eyes, katana at her side, ${ART}`, false, { prio: 1 });

// priority 2: swords (generated standing vertical, hilt up, so the game can fit them into the hand) + the ten Wardens
for (const it of Object.values(ITEMS).filter(i => i.type === 'weapon')) {
  const c = WEAPON_CLASSES[it.cls], l = it.look || {};
  add('weapons', it.id, it.name, `${it.name}, a ${c.name.toLowerCase()}. ${it.desc} ${l.glow ? `Faintly glowing ${l.glow} blade.` : ''} Standing perfectly vertical, hilt at the top, blade pointing straight down, front view, ${OBJ}`, true, { ratio: '9:16', decimate: 30000, tex: 1024, prio: 2 });
}
// priority 2-3: creatures
for (const m of Object.values(MOBS)) add('mobs', m.id, m.name, `${m.prompt}, full body, three-quarter side view, fantasy creature, ${OBJ}`, true, { decimate: m.behavior === 'warden' ? 120000 : 60000, tex: 2048, prio: m.behavior === 'warden' ? 2 : 3 });
// priority 4: buildings
for (const [id, p] of Object.entries({
  house: 'Edo-period Japanese machiya townhouse, timber frame, white plaster walls, curved dark kawara tile hip roof, paper shoji windows, wooden veranda',
  two: 'two-storey Edo-period Japanese townhouse, timber frame, white plaster, two tiers of curved kawara tile roofs, shoji windows',
  kura: 'Japanese kura storehouse, thick white plaster walls with black lower band, heavy tiled roof, iron door',
  pagoda: 'three-tier Japanese pagoda, vermilion wood, dark tile roofs with upturned eaves, bronze finial spire, stone base',
  torii: 'vermilion Japanese torii shrine gate on black stone bases',
  lantern: 'Japanese stone tōrō lantern, weathered granite with moss',
  sakura: 'cherry blossom tree in full pink bloom, gnarled dark trunk',
})) add('buildings', id, id, `${p}, ${OBJ}`, true, { decimate: 80000, tex: 2048, prio: 4 });
// priority 5: nature
for (const [id, p] of Object.entries({ umbrella: 'flat-topped acacia umbrella tree', autumn: 'Japanese maple tree with orange autumn leaves', pine: 'tall green pine tree', snowpine: 'snow-covered pine tree',
  willow: 'weeping willow tree', deadtree: 'dead leafless twisted tree', glowtree: 'fantasy tree with glowing violet leaves', palm: 'coconut palm tree', boulder: 'large mossy granite boulder',
  reeds: 'clump of marsh reeds and cattails', crystal: 'cluster of tall pale blue crystals', obsidian: 'cluster of black obsidian shards', cactus: 'saguaro cactus', coral: 'branching pink coral',
  gear: 'giant rusted bronze clockwork gear half buried', pillar: 'broken ancient stone column' })) add('flora', id, id, `${p}, ${OBJ}`, true, { decimate: 40000, tex: 1024, prio: 5 });
// priority 6: inventory icons for everything you can carry; 7: portraits of the ten freed generals
for (const it of Object.values(ITEMS)) add('icons', it.id, it.name, `${it.name}: ${it.type === 'material' ? `${it.name.toLowerCase()}, a crafting material harvested from a fantasy creature` : it.desc} ${ICON}`, false, { cutout: true, prio: 6 });
for (const [id, g] of Object.entries(GENERALS)) add('art', id, g.name, `ghostly portrait of ${g.name}, ${g.title}, a feudal Japanese general in ornate armour, a spirit made of soft light, ${ART}`, false, { prio: 7 });

const regions = REGIONS.map(r => ({ id: r.id, name: r.name, mobs: r.mobs.map(([id]) => id) }));
mkdirSync('assets_src', { recursive: true });
writeFileSync('assets_src/catalog.json', JSON.stringify({ assets, regions }, null, 2));
console.log(`catalog: ${assets.length} images, ${assets.filter(a => a.model).length} of them turned into 3D models -> assets_src/catalog.json`);
