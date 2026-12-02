# Veilspire: The Last Oath

A multiplayer samurai open-world action RPG on one seamless continent, **Somnia**, about 4 × 4 km, in the spirit of Breath of the Wild. It has ten regions, five towns, ten Warden (boss) arenas scattered across the map, and the Waking Spire, a landmark visible from everywhere. You play a ronin freeing the souls of ten bound generals. The story is original; see [docs/WORLD_BIBLE.md](docs/WORLD_BIBLE.md).

> **About this repository:** this is the game's source, server, build tools and the optimised runtime assets in `public/assets`. Large source art (`assets_src/`: Blender files, reference images, raw scans) is kept out of the repo, so the asset-generation scripts in `tools/` need those files to re-run. Third-party asset credits are in [docs/CREDITS.md](docs/CREDITS.md).

**Gallery:** http://localhost:5173/gallery.html shows a 3D render of every object in the game (characters, 40 creatures, 18 swords, armour, items, buildings, nature) and the sky at five times of day.

## Run it
```bash
npm install
npm run server
npm run dev
```
Run the first two commands, then the last one in a second terminal. Open http://localhost:5173, pick a name and cloak colour, and press **Enter**. Other people on your network can join through `http://<your-ip>:5173`. Without the server running, the game falls back to single-player.

**Controls:**

| Key | Action |
|---|---|
| WASD | Move |
| Shift | Sprint |
| Space | Jump |
| Mouse | Look (click to capture the mouse) |
| Left click | Light slash combo |
| Right click | Heavy / special (iai dash, spin, slam) |
| Q | Dodge roll (brief invulnerability) |
| X | Draw / sheathe |
| R | Eat the best food |
| E | Inventory (bag on the left, 3D character on the right) |
| F | Talk |
| M | Map |
| K | Crafting (four firewood and two straw tie a bundle of wood) |
| B | Build a campfire from a bundle of wood; F at a lit fire to cook, rest, add wood |
| Enter | Chat |
| Wheel | Camera zoom |

Progress (level, bag, story) is saved in your browser.

The first load bakes the world, which takes about 20 seconds. After that the bake is cached in the browser.

## Models (Blender)
Every human, creature, building, tree/rock and sword is built by Python scripts run in Blender
(`tools/blender/`, shared helpers in `lib.py`). Rebuild any set, or single items by name:
```bash
blender -b -P tools/blender/build_humans.py -- public/assets/characters
blender -b -P tools/blender/build_swings.py -- public/assets/characters   # stances and swings of every weapon family, shared by everyone
blender -b -P tools/blender/build_monsters.py -- public/assets/mobs
blender -b -P tools/blender/build_props.py -- public/assets
blender -b -P tools/blender/build_arenas.py -- public/assets     # each Warden arena's landmark and rim pieces (src/world/Arenas.js)
node tools/export_weapons.mjs && blender -b -P tools/blender/build_weapons.py -- public/assets  # every weapon, from the shapes in src/data/weapons.js
blender -b -P tools/blender/rig_ronin.py -- public/assets/characters   # rigs assets_src/ronin.glb (the scan); needs python with numpy + scipy
blender -b -P tools/blender/build_wayfarer.py                          # the player: the scan decimated, repainted after assets_src/concepts/player_ref.png, cloth weights, rigged (+ LOD)
# his face: assets_src/triverse/npcs/wayfarer_head.glb, a bust made with Triverse (image to 3D) from wayfarer_head_ref.jpg, a
# portrait in his style made with Google Flow; the kasa and a cloth mask are meshes of their own (the head slot)
blender -b -P tools/blender/wayfarer_regions.py                        # marks which of his clothes each vertex is (_REGION; build_wayfarer.py runs it)
VEIL_PY=<python with numpy + opencv> blender -b -P tools/blender/build_outfits.py -- [--preview <dir>]  # his other clothes: public/assets/characters/outfits.glb
#   (the modelled pieces: outfit_kit.py parts, outfit_heads.py hats, outfit_body.py armour and kimono sets over the farmer's
#    trousers; outfit_paint.py paints their maps)
# SayMotion clips: export GLB from saymotion.deepmotion.com, save as assets_src/saymotion/<Clip>.glb (Idle, Walk, Run,
# Jump, Roll, Hurt, Death, Guard, Talk, Bow, SlashR, SlashL, Overhead, Thrust, Spin + 2H versions), then re-run rig_ronin.py.
# Prompts: assets_src/animation_prompts.md
blender -b -P tools/blender/showcase.py
```
- Humans: the Wanderer (swappable hats/armour), Master Hayame, farmer, merchant, monk, fisherwoman — one shared skeleton, 21 animations.
- Creatures: all 40, eight body plans with their own skeletons and Idle / Walk / Attack / Hit / Death clips.
- Buildings and flora: static models instanced across the world; swords are lofted blades with fittings, plus inventory icons.
- `showcase.py` saves `assets_src/veilspire_showcase.blend` with everything laid out for browsing in Blender.
Characters and creatures are cel-shaded with outlines in the game. Preview renders land in `assets_src/previews/`.

## Sounds
Swings, hits, parries, footsteps, hooves and creatures' cries are real recordings (Kenney and BigSoundBank, CC0; Mixkit,
its free sound-effects licence), every one listed with its source in `assets_src/LICENSES_AUDIO.md`. They are cut, layered
and loudness-matched into five Opus sprites in `public/assets/audio/` (about 1.5 MB) by
```bash
node tools/build_audio.mjs <downloads>   # <downloads>: kenney_impact/, kenney_rpg/, mixkit/<id>.wav, bsb/<id>.ogg; needs ffmpeg with libopus
```
(the takes of each sound: `tools/audio_recipe.mjs`). Music, wind, birds and the small UI cues are still synthesised.

## How the look is achieved
| Piece | File |
|---|---|
| Continent bake (height / colour / grass density per region) in a Web Worker | `src/world/bake.worker.js` |
| Streamed terrain chunks with LOD, detail textures, ocean, cloud dome | `src/world/Land.js` |
| ~500k GPU grass blades with rolling wind, backlit translucency, player push | `src/world/Grass.js` |
| Instanced trees, rocks, crystals and more, with wind sway | `src/world/Flora.js` |
| Japanese towns (houses, pagodas, torii, lanterns, walls), arenas, the castle-keep Spire | `src/world/Places.js` |
| HDR pipeline: height fog, sun in-scatter, colour grade, bloom, ACES | `src/render/Post.js` |
| Mobs (deterministic, clock-driven movement, so every client sees the same world) | `src/world/Mobs.js` |
| Player model, gear, animation, controller, camera | `src/player/Player.js` |
| Clothes in the wind: poncho, sleeves, hem and tassels sway with the wind and trail the body's motion (vertex shader after skinning) | `src/render/Cloth.ts` |
| Weapons (swords, two-handed swords, spears, naginata, axes, clubs, daggers, bows: 14 classes, 61 weapons) and swing moves | `src/data/weapons.js`, `src/player/Weapons.js` |
| Combat: combos, hit detection, trails, loot, XP, death | `src/player/Combat.js` |
| Inventory + 3D character screen | `src/player/Inventory.js`, `src/ui/InventoryUI.js` |
| Story, NPCs, quests, prologue | `src/data/story.js`, `src/story/Story.js` |
| Night sky (moon, stars, milky way) | `src/world/NightSky.js` |
| Gallery of every object | `gallery.html`, `src/gallery.js` |
| Multiplayer relay (WebSocket) and client | `server/server.js`, `src/net/Net.js` |

## AI assets (Hugging Face)
`tools/generate_assets.py` produces textures (FLUX), mob concept art (FLUX), 3D mobs (TRELLIS.2 → Hunyuan3D-2.1 → Stable Fast 3D), trailers (LTX-Video) and music (Stable Audio 3). Everything it makes is registered in `public/assets/manifest.json` and replaces the procedural placeholders automatically. Run `hf auth login` once first, because the anonymous GPU quota runs out almost immediately. See [docs/AI_MODELS.md](docs/AI_MODELS.md).
