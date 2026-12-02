// Baked HDR image-based lighting (roadmap step 3): loads public/assets/env.hdr - a golden-afternoon sky over a soft
// grassland ground, baked by tools/blender/make_env_hdr.py - prefilters it into a PMREM and keeps it in `hdrEnv`.
// main.ts lights the world with it until the first capture of the live sky and whenever that capture fails;
// interiors can use it as their environment too.
// Author: Claude
import * as THREE from 'three';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';
import { assetFailed, simulatedFailure } from '../world/Assets.js';

// ------------------------------------------------------------------ baked HDR environment
/** The baked environment map, relative to the page. */
export const ENV_HDR = 'assets/env.hdr';
/**
 * PMREM face size. 256 matches main.ts' live-sky captures (PMREMGenerator.fromScene's default), so swapping
 * scene.environment between the two recompiles no shaders (the cube-UV size is part of every lit material's program)
 * and the shared generator keeps its internal targets; it also keeps the map at ~6 MB of GPU memory (the 2k file
 * would otherwise make a 512 map, ~25 MB) on integrated GPUs.
 */
const PMREM_SIZE = 256;

/** The loaded baked environment (see loadHDREnvironment()). */
export interface HDREnv {
  /** PMREM texture for scene.environment; null until loaded, or for good if loading failed. */
  texture: THREE.Texture | null;
  /** The render target that owns `texture`. */
  target: THREE.WebGLRenderTarget | null;
  /**
   * scene.environmentIntensity at which it lights like main.ts' live-sky capture at ~17:00 (about the hour baked into it).
   * env.hdr is normalised so that a white surface facing up reflects 1.0 at intensity 1.
   */
  intensity: number;
  /** URL it was loaded from. */
  path: string;
}
/** The baked environment, shared by everything that wants a static sky light (main.ts fallback, interiors). */
export const hdrEnv: HDREnv = { texture: null, target: null, intensity: 0.78, path: ENV_HDR }; // rich sky IBL reflections on steel, armor, water & ice

/**
 * Load `path` (Radiance .hdr, equirectangular) and prefilter it into a PMREM for scene.environment. Never rejects:
 * a failed load or PMREM pass is logged via assetFailed() (so it also shows in the loading screen's asset notice)
 * and resolves null, leaving the live sky as the only environment. On success the result is kept in `hdrEnv`.
 * @param renderer the game's renderer
 * @param pmrem the PMREM generator to use (share main.ts' one: same size, so its internal targets are reused)
 * @param path URL relative to the page; honours ?failAssets=<regex> in dev builds like every other asset
 * @returns the PMREM texture, or null if it failed
 */
export async function loadHDREnvironment(renderer: THREE.WebGLRenderer, pmrem: THREE.PMREMGenerator, path = ENV_HDR): Promise<THREE.Texture | null> {
  let equirect: THREE.DataTexture | null = null, cube: THREE.WebGLCubeRenderTarget | null = null;
  try {
    const sim = simulatedFailure(path); if (sim) throw sim;
    equirect = await new HDRLoader().loadAsync(path);
    if (!equirect.image?.width) throw new Error('not a Radiance HDR image');
    equirect.mapping = THREE.EquirectangularReflectionMapping;
    // equirect -> 256 cube -> PMREM (fromEquirectangular would size the PMREM from the image: 2048 / 4 = 512)
    cube = new THREE.WebGLCubeRenderTarget(PMREM_SIZE, { type: THREE.HalfFloatType }).fromEquirectangularTexture(renderer, equirect);
    const rt = pmrem.fromCubemap(cube.texture);
    hdrEnv.target?.dispose();
    Object.assign(hdrEnv, { texture: rt.texture, target: rt, path });
    return rt.texture;
  } catch (e) {
    assetFailed('environment map', path, e, 'lighting with the live sky only');
    return null;
  } finally { equirect?.dispose(); cube?.dispose(); }
}
