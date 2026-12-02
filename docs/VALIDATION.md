# Veilspire roadmap: validation report

Author: Claude. Date: 2026-09-28. Branch `master`, baseline `a8ac442` to `74742c0`.
One commit per roadmap step. A text diff per step is in `docs/patches/step-NN.diff` (binary assets excluded).

## Build and static checks

| Check | Result |
|---|---|
| `npm run build` (Vite 8) | passes |
| `npm run typecheck` (TypeScript 6, strict for `.ts`) | 0 errors |
| `npm run lint` (ESLint 10 + typescript-eslint) | 0 errors, 2 warnings (both pre-existing: unused `roughness` / `metalness` in `src/world/Mobs.js:12`) |

## Runtime checks

Environment: Chrome (the in-app browser pane), Intel Iris Xe (ANGLE / D3D11), Vite dev server, multiplayer server running.
Method: a fresh tab with this browser's game storage cleared (first-run path including the prologue). A scripted play-through then exercised every step.

| Check | Result |
|---|---|
| Console errors, full play-through | **0** (also 0 warnings) |
| Asset load failures | 0 (each fallback was tested separately with the dev-only `?failAssets=<regex>`) |
| Anti-aliasing | on (`antialias: true`; the scene target also has up to 4x MSAA per preset) |
| HDR lighting | `env.hdr` loaded into a PMREM; the live sky capture stays the outdoor environment |
| Bloom / SSAO / tone map | active on Medium and above; tone-map pass matches three's ACES + sRGB output (compared screenshots) |

Features exercised in the play-through: dialogue tree with choices and flags (step 9), journal with history and pins (10), perfect parry with no damage, stagger and flash (11), entering and leaving a building interior (8), fast travel and crafting (13), the settings and graphics panels, and all four presets (4, 12).

## Performance

The i5-7200U (HD 620) from the roadmap was **not available**, so every number below comes from the Iris Xe in this machine. GPU time was measured with `EXT_disjoint_timer_query_webgl2` (median of 7-9 frames) at 1366x768, a typical i5-7200U laptop resolution.

| Scene / preset | GPU per frame | Notes |
|---|---|---|
| Title vista, Low, before the roadmap (steps 1-3) | ~27 ms | baseline measured at the start of step 6 |
| Title vista, Low, after step 6 | 21.5 ms | LOD (player 22 ms to 0.2 ms, flora 12 ms to 2.5 ms, ocean 5.7 ms to 0.5 ms) |
| In town, Low (final) | 18-20 ms | sun shadows off on Low, grass density Low |
| In town, Low at the dynamic-resolution floor | 14.7 ms | vertex-bound at this point, so lower resolution helps less |
| In town, Medium / High / Ultra | 34 / 30 / 36 ms | Iris Xe, shadows on |
| Game logic (CPU) | ~2 ms (online, mobs nearby) | was ~7 ms before mob culling |

**45 FPS on an i5-7200U is not verified.** On the Iris Xe, Low renders at about 50-55 FPS in town. The HD 620 has roughly half the throughput of this Iris Xe, so it is likely to land around 30-40 FPS on Low even with dynamic resolution. The remaining cost is geometry in the town you stand in: buildings about 1.9M triangles, grass about 2M, flora about 0.5M. Next steps, if the target must be met there:
- a building LOD for towns you are not in (about 3 ms);
- a shorter grass draw distance on Low;
- a merged, instanced version of the town walls.

## Follow-up (same day): 45 FPS pass, bug fixes, horse

| Change | Commit | Result |
|---|---|---|
| Phantom "other player" after a reload / second tab | `01e35fc` | Each browser has one session (`veil.sid`). A new connection replaces the old one instead of leaving a frozen ghost (often caught mid-jump). The online count only includes players who are playing. |
| Stamina per level | `2541775` | Max stamina = 100 + 4 per level. The HUD bar scales with it. |
| Slain Wardens stay dead 10 game days | `2541775` | 10 days x 24 min = 4 h real time. Saved in `story.slain`; survives a reload and a server restart; no second reward. |
| Performance: town LOD + lighter Low grass | `77f85f2` | Low, in town, 1366x768, Iris Xe: **18-20 ms to 12-14 ms** GPU (10.2 ms at the dynamic-resolution floor); triangles 4.8M to 2.7M |
| Rideable horse | `a80f6a2` | H call, G mount, canter 7 m/s, gallop 13 m/s, jump; seated rider; other players see it |

With about half the Iris Xe's throughput, an HD 620 (i5-7200U) should now run Low in town at roughly 25-28 ms at 75% render scale. Dynamic resolution lowers the scale toward 50% (about 20 ms), which is **about 45-50 FPS** (estimated; the i5-7200U itself was still not available for measurement).

## Steps: what was done and where it deviates from the brief

| Step | Commit | Result / deviation |
|---|---|---|
| 1 Hygiene | `a5d9fc0` | `tsconfig.json`, ESLint flat config, `src/main.js` becomes `src/main.ts` (typed). The diff head is below. |
| 2 Error-safe loading | `742f6b1` | Every load path falls back (placeholder texture, procedural models); the failure notice is shown and logged. |
| 3 AA + HDR | `fd1b0c3` | `antialias: true`; `public/assets/env.hdr` goes through PMREM into `scene.environment` at startup, as the fallback and for interiors. The live sky capture is kept outdoors so lighting follows the time of day. |
| 4 Post suite | `0d0c9df`, `d76b9fb` | Scene render (it plays the role of the RenderPass, because the chain needs the depth texture), then SSAO, atmosphere, UnrealBloom and a tone-map ShaderPass. SSAO is a depth-only half-resolution pass: three's `SSAOPass` re-renders the whole scene for normals, which integrated GPUs cannot afford. `GraphicsSettings.ts` (O) has presets, iGPU auto-detect, dynamic resolution, and bloom-intensity and SSAO-radius sliders. |
| 5 Particle sprite | `72c7ed3`, `d76b9fb` | 256x256 `public/assets/particles/dot.png`, generated by `tools/make_textures.py`, loaded through the failure-safe loader. The old canvas dot is the fallback. |
| 6 LOD + culling | `cb7b960` | `MobLOD.ts`: three levels (full model with shadow; full model without shadow and a third of the animation rate; a cached low-poly proxy). It works like `THREE.LOD` but also switches shadows and animation. Mobs are frustum-culled. The 1.5M-triangle scanned Ronin gets a 60k-triangle LOD and shadow caster; the full scan is kept up close. Palm LOD for far flora. |
| 7 Modular buildings | `5fa944b` | `tools/building_parts/*.glb` (walls, window and door walls, kura walls, roof, veranda...). `tools/generate_buildings.py` assembles `recipes.json` in Blender Python, because three-gltf-exporter is a JavaScript library. Places loads the generated buildings (manifest `buildings_gen`); the static ones remain the fallback. |
| 8 Interiors | `a50a9ba` | A `Box3` trigger at each of 140 entrances; walking in renders `interior_<kind>.glb` with the same renderer. The room is placed with the building's own transform, so the player keeps a real world position (mobs, map and multiplayer stay correct). Procedural room as the fallback. |
| 9 Dialogue | `d23908d` | JSON trees in `src/data/dialogues/`, placed under `src/` so they are bundled. `src/ui/Dialogue.tsx` is plain DOM with no JSX, because the project has no React. `Story.say` keeps its signature; `Story.onChoice(id)` sets quest flags. Portraits rendered in Blender. |
| 10 Journal | `1858e72` | `src/ui/Journal.ts` (J): the objective, the choices made, the completed history, and a map with pins drawn by the existing minimap routine (the pins also show on the minimap and the M map). |
| 11 Combat feedback | `29e32f4` | A parry did not exist, so it was added (C, 0.22 s perfect window). Hit-direction arcs, "Parry!" and "Blocked" damage numbers, and a bloom and white flash on a perfect parry. |
| 12 Accessibility | `040945a` | All CSS lengths are in rem. The root font size comes from DPR, the viewport and a UI-scale setting. `src/ui/Settings.ts` (P) has the colour-blind palette `#ff6b6b` / `#4ecdc4` / `#ffe66d` (CSS and map markers) and a key-rebinding screen, done as a remapping layer so no key handler changed. |
| 13 Fast travel + crafting | `56eb738` | Waypoints at every town and the Spire, saved in `localStorage` and used by clicking the M map; refused in fights or indoors. `Inventory.craft(recipe)` and a crafting panel (K) with 5 recipes. |
| Tuning | `74742c0` | The Low preset turns sun shadows off (about 4 ms). |

Rollbacks: none were needed. When a check failed during a step (a GLSL name clash in the tone-map pass, a mob-culling deadlock, a door-trigger test harness issue), it was fixed inside that step before the commit.

## Save data

Existing keys are untouched: `veil.save.v1`, `veil.name`, `veil.color`, `veil.grass`. The story save only gains fields: `story.flags` for dialogue choices and `story.history` for the journal. Older saves load, and their earlier chapters are reconstructed.
New keys: `veil.gfx` (graphics), `veil.settings` (UI scale, palette, key bindings), `veil.travel` (discovered waypoints).

## `src/main.ts` diff (first 20 lines, step 1)

```diff
--- a/src/main.js
+++ b/src/main.ts
@@ -18,16 +18,21 @@ import { Story } from './story/Story.js';
 import { Net } from './net/Net.js';
 import { Post } from './render/Post.js';
 
-const $ = id => document.getElementById(id);
-const store = { get: (k, d) => { try { return localStorage.getItem(k) ?? d; } catch { return d; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* blocked */ } } };
+declare global { interface Window { __veil: any } } // debug / play-test handle, see the end of this file
+const START = SPAWN!; // data/world.js marks exactly one town as the start
+const mobInfo = (id: string) => (MOBS as Record<string, { name: string; level: number }>)[id];
+
+/** DOM lookup for the fixed HUD elements declared in index.html (they always exist, so the result is non-null). */
+const $ = (id: string): any => document.getElementById(id);
+const store = { get: (k: string, d: string) => { try { return localStorage.getItem(k) ?? d; } catch { return d; } }, set: (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* blocked */ } } };
 let loadT0 = performance.now(), loadStep = '';
-const setLoad = (msg, k) => { ... };
+const setLoad = (msg: string, k?: number) => { ... };
```

## Reproducing

```
npm install
npm run check        # typecheck + lint + build
npm run server       # multiplayer (optional; offline it falls back to solo)
npm run dev          # http://localhost:5173
```
In the browser console, `__veil.gfx.stats()` gives the smoothed frame time; `__veil.mobLOD.stats` gives the mobs at each LOD level.
