/**
 * Graphics settings for Veilspire: quality presets, integrated-GPU auto-detect, dynamic resolution and a small
 * settings panel (O in game, or the "Graphics" selector on the title screen). Settings persist in localStorage under
 * `veil.gfx`.
 * Author: Claude (roadmap step 4).
 */
import type * as THREE from 'three';

export type PresetName = 'low' | 'medium' | 'high' | 'ultra';

/** Everything a preset controls. `pixelRatio` is the ceiling that dynamic resolution scales down from. */
export interface GraphicsOptions {
  preset: PresetName | 'custom';
  pixelRatio: number;
  /** Anti-aliasing: 0 off, 1 FXAA (a few taps in the tone-map pass), 2 / 4 MSAA samples. On an Iris Xe at 1080p MSAA
   *  2x cost 6-10 ms a frame (half of it ANGLE resolving the multisampled depth the fog pass reads), FXAA ~1 ms. */
  msaa: 0 | 1 | 2 | 4;
  bloom: boolean;
  ssao: boolean;
  /** Ocean shading: 'full' = physical material with clearcoat, 'simple' = plain standard material. */
  water: 'full' | 'simple';
  /** Scanned characters: 'full' = full scan up close, 'reduced' = the decimated body everywhere (render/CharacterLOD.ts). */
  characters: 'full' | 'reduced';
  /** Sun shadow-map size, 0 = no shadows. */
  shadows: 0 | 1024 | 2048 | 4096;
  /** Grass amount (0.5 Low, 1 High, 1.6 Ultra); the title screen's grass choice is the most it can be. */
  grass: number;
  /** World detail: foam and depth on the water, relief on the ground up close, trees in the wind, rim light on people.
   *  0 = off (the Low preset's plain look), 1 = Medium, 2 = High (a little more of each). */
  detail: 0 | 1 | 2;
  /** UnrealBloom strength (0-1) and SSAO sample radius in metres: player fine-tuning, kept across presets. */
  bloomStrength: number;
  ssaoRadius: number;
  /** Lower the render resolution when frames run over the budget, raise it again when there is headroom. */
  dynamicRes: boolean;
  targetFps: number;
}

type PresetValues = Pick<GraphicsOptions, 'pixelRatio' | 'msaa' | 'bloom' | 'ssao' | 'shadows' | 'water' | 'characters' | 'grass' | 'detail'>;

const dpr = () => (typeof devicePixelRatio === 'number' ? devicePixelRatio : 1);

/** Built-in presets. Low targets 45 FPS on an HD 620 class iGPU (i5-7200U), so it drops sun shadows (~4 ms on an Iris Xe);
 *  Ultra assumes a discrete GPU. */
export const PRESETS: Record<PresetName, () => PresetValues> = {
  low: () => ({ pixelRatio: Math.min(dpr(), 0.75), msaa: 0, bloom: false, ssao: false, shadows: 0, water: 'simple', characters: 'reduced', grass: 0.4, detail: 0 }),
  medium: () => ({ pixelRatio: Math.min(dpr(), 1), msaa: 1, bloom: true, ssao: true, shadows: 2048, water: 'simple', characters: 'full', grass: 0.75, detail: 1 }),
  high: () => ({ pixelRatio: Math.min(dpr(), 1.5), msaa: 4, bloom: true, ssao: true, shadows: 2048, water: 'full', characters: 'full', grass: 1, detail: 2 }),
  ultra: () => ({ pixelRatio: Math.min(dpr(), 2), msaa: 4, bloom: true, ssao: true, shadows: 4096, water: 'full', characters: 'full', grass: 1.6, detail: 2 }),
};

export const STORAGE_KEY = 'veil.gfx';
/** When dynamic resolution is already at its floor and frames still run slow, these are turned down one at a time,
 *  most expensive for the least visible difference first. */
const AUTO_LOWER: [string, (o: GraphicsOptions) => Partial<GraphicsOptions> | null][] = [
  ['less grass', o => (o.grass > 0.45 ? { grass: 0.4 } : null)],
  ['ambient occlusion off', o => (o.ssao ? { ssao: false } : null)],
  ['lighter anti-aliasing', o => (o.msaa > 1 ? { msaa: 1 } : null)],
  ['softer shadows', o => (o.shadows > 1024 ? { shadows: 1024 } : null)],
  ['less world detail', o => (o.detail > 1 ? { detail: 1 } : null)],
  ['glow off', o => (o.bloom ? { bloom: false } : null)],
  ['simpler water', o => (o.water === 'full' ? { water: 'simple' } : null)],
  ['lower resolution', o => (o.pixelRatio > 0.75 ? { pixelRatio: 0.75 } : null)],
  ['shadows off', o => (o.shadows > 0 ? { shadows: 0 } : null)],
  ['simpler characters', o => (o.characters === 'full' ? { characters: 'reduced' } : null)],
  ['world detail off', o => (o.detail > 0 ? { detail: 0 } : null)],
  ['even less grass', o => (o.grass > 0.25 ? { grass: 0.2 } : null)],
];
/** Defaults for the fine-tuning sliders (the post chain's original values). */
const TUNING = { bloomStrength: 0.22, ssaoRadius: 0.95 };
/** Options that fine-tune rather than define a preset: changing them keeps the preset name. */
const TUNE_KEYS = new Set(['dynamicRes', 'targetFps', 'bloomStrength', 'ssaoRadius']);

/** GPU name from WEBGL_debug_renderer_info (when the browser exposes it) and whether it looks integrated / weak. */
export function detectGPU(renderer: THREE.WebGLRenderer): { name: string; integrated: boolean; weak: boolean } {
  let name = '';
  try {
    const gl = renderer.getContext(), ext = gl.getExtension('WEBGL_debug_renderer_info');
    name = String(ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));
  } catch { /* context lost or blocked: treat as unknown */ }
  const integrated = /intel|iris|uhd|hd graphics|mali|adreno|powervr|apple gpu|swiftshader|llvmpipe|microsoft basic/i.test(name);
  const weak = /hd graphics|uhd graphics|mali|adreno|powervr|swiftshader|llvmpipe|microsoft basic/i.test(name); // older / mobile / software
  return { name, integrated, weak };
}

/** Preset to start from when the player has never picked one. */
export function recommendedPreset(gpu: { integrated: boolean; weak: boolean }): PresetName {
  return gpu.weak ? 'low' : gpu.integrated ? 'medium' : 'high';
}

/**
 * Owns the graphics options and applies them through a callback (main.ts wires the renderer, post chain and sun).
 * Call {@link GraphicsSettings.frame} once per real frame to drive dynamic resolution.
 */
export class GraphicsSettings {
  opts: GraphicsOptions;
  /** Dynamic-resolution factor applied on top of opts.pixelRatio, in [MIN_SCALE, 1]. */
  scale = 1;
  readonly gpu: ReturnType<typeof detectGPU>;
  private apply: (o: GraphicsOptions, pixelRatio: number) => void;
  private ema = 0; private settle = 0; private good = 0; private slow = 0;
  /** Called with a short description when a setting is turned down automatically (main.ts shows a toast). */
  onAutoLower: ((what: string) => void) | null = null;
  private panel: HTMLElement | null = null;
  static readonly MIN_SCALE = 0.5;

  /**
   * @param renderer used for GPU detection
   * @param apply called with the options and effective pixel ratio whenever either changes
   */
  constructor(renderer: THREE.WebGLRenderer, apply: (o: GraphicsOptions, pixelRatio: number) => void) {
    this.apply = apply;
    this.gpu = detectGPU(renderer);
    const rec = recommendedPreset(this.gpu);
    this.opts = { ...TUNING, ...(this.load() ?? { preset: rec, ...PRESETS[rec](), dynamicRes: true, targetFps: 45 }) };
  }

  /** The renderer's pixel ratio: the preset's. Dynamic resolution changes only how much of the scene target is drawn ({@link onScale}). */
  get pixelRatio() { return this.opts.pixelRatio; }
  /** Called with the new dynamic-resolution factor (main.ts: Post.setScale). */
  onScale: ((scale: number) => void) | null = null;

  /** Saved options, or null when there are none (or they can't be read). */
  private load(): GraphicsOptions | null {
    try {
      const raw = localStorage.getItem(STORAGE_KEY); if (!raw) return null;
      const o = JSON.parse(raw) as Partial<GraphicsOptions>;
      if (o.preset === 'custom') return { ...PRESETS.medium(), dynamicRes: true, targetFps: 45, ...o } as GraphicsOptions;
      if (o.preset && PRESETS[o.preset]) return { ...TUNING, preset: o.preset, ...PRESETS[o.preset](), dynamicRes: o.dynamicRes ?? true, targetFps: 45,
        bloomStrength: o.bloomStrength ?? TUNING.bloomStrength, ssaoRadius: o.ssaoRadius ?? TUNING.ssaoRadius };
    } catch { /* storage blocked or corrupt: fall back to the recommendation */ }
    return null;
  }
  private save() { try { localStorage.setItem(STORAGE_KEY, JSON.stringify(this.opts)); } catch { /* storage blocked */ } }

  /** Re-apply the current options (also after a window resize). */
  applyNow() { this.apply(this.opts, this.pixelRatio); }

  /** Switch to a built-in preset (resets dynamic resolution to full scale). */
  setPreset(name: PresetName) {
    this.opts = { ...this.opts, preset: name, ...PRESETS[name]() };
    this.scale = 1; this.onScale?.(1); this.save(); this.applyNow(); this.syncPanel();
  }

  /** Change individual options; the preset becomes 'custom' unless only fine-tuning options (TUNE_KEYS) changed. */
  set(patch: Partial<Omit<GraphicsOptions, 'preset'>>) {
    const custom = Object.keys(patch).some(k => !TUNE_KEYS.has(k));
    this.opts = { ...this.opts, ...patch, preset: custom ? 'custom' : this.opts.preset };
    if (patch.dynamicRes === false) { this.scale = 1; this.onScale?.(1); }
    this.save(); this.applyNow(); this.syncPanel();
  }

  /**
   * Feed one real frame's duration (ms). Keeps a smoothed average, steps the resolution scale down while frames run
   * over the budget (1000 / targetFps) and back up after ~3 s of headroom.
   */
  frame(ms: number) {
    if (!(ms > 0) || ms > 250) return; // ignore tab switches / hitches
    this.ema = this.ema ? this.ema * 0.92 + ms * 0.08 : ms;
    if (!this.opts.dynamicRes || (this.settle -= ms) > 0) return; // let a change take effect before judging it
    const budget = 1000 / this.opts.targetFps;
    let next = this.scale;
    if (this.ema > budget * 1.08) {
      next = Math.max(GraphicsSettings.MIN_SCALE, this.scale - 0.1); this.good = 0;
      // already at the lowest resolution and still slow for 2 s: turn down the next most expensive feature
      if (this.scale <= GraphicsSettings.MIN_SCALE && (this.slow += ms) > 2000) { this.slow = 0; if (this.lowerOne()) return; }
    }
    else if (this.ema < budget * 0.8 && this.scale < 1) { if ((this.good += ms) > 3000) { next = Math.min(1, this.scale + 0.05); this.good = 0; } }
    else { this.good = 0; this.slow = 0; }
    if (next !== this.scale) { this.scale = next; this.settle = 700; this.onScale?.(next); this.syncPanel(); }
  }

  /** Turn down the first AUTO_LOWER feature still on (saved); false when everything is already down. */
  private lowerOne() {
    for (const [what, f] of AUTO_LOWER) {
      const patch = f(this.opts); if (!patch) continue;
      this.set(patch); this.scale = Math.min(1, this.scale + 0.25); this.settle = 1500; this.onScale?.(this.scale); this.syncPanel();
      this.onAutoLower?.(what);
      return true;
    }
    return false;
  }

  /** Smoothed frame time (ms), the FPS it implies and the current resolution, for the panel and play-tests. */
  stats() { return { frameMs: this.ema, fps: this.ema ? 1000 / this.ema : 0, scale: this.scale, pixelRatio: this.pixelRatio * this.scale }; }

  // ---------------------------------------------------------------- panel
  /** Build the settings panel inside `parent` (hidden until {@link toggle}). */
  mountPanel(parent: HTMLElement) {
    const p = document.createElement('div'); p.id = 'gfxPanel';
    p.innerHTML = `<h3>Graphics</h3>
      <label>Preset <select data-k="preset"><option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option><option value="ultra">Ultra</option><option value="custom" disabled>Custom</option></select></label>
      <label>Render scale <select data-k="pixelRatio"><option value="0.5">50%</option><option value="0.75">75%</option><option value="1">100%</option><option value="1.5">150%</option><option value="2">200%</option></select></label>
      <label>Anti-aliasing <select data-k="msaa"><option value="0">Off</option><option value="1">FXAA</option><option value="2">MSAA 2x</option><option value="4">MSAA 4x</option></select></label>
      <label>Shadows <select data-k="shadows"><option value="0">Off</option><option value="1024">Low</option><option value="2048">High</option><option value="4096">Ultra</option></select></label>
      <label>Water <select data-k="water"><option value="simple">Simple</option><option value="full">Reflective</option></select></label>
      <label>World detail <select data-k="detail"><option value="0">Low</option><option value="1">Medium</option><option value="2">High</option></select></label>
      <label>Character detail <select data-k="characters"><option value="reduced">Reduced</option><option value="full">Full scan</option></select></label>
      <label><input type="checkbox" data-k="bloom"/> Bloom</label>
      <label>Bloom intensity <input type="range" data-k="bloomStrength" min="0" max="1" step="0.02"/></label>
      <label><input type="checkbox" data-k="ssao"/> Ambient occlusion (SSAO)</label>
      <label>SSAO radius <input type="range" data-k="ssaoRadius" min="0.3" max="2" step="0.05"/></label>
      <label><input type="checkbox" data-k="dynamicRes"/> Dynamic resolution (target ${this.opts.targetFps} FPS)</label>
      <p class="gfxInfo"></p><p class="hint">O or Esc to close</p>`;
    p.addEventListener('change', e => {
      const el = e.target as HTMLInputElement | HTMLSelectElement, k = el.dataset.k as keyof GraphicsOptions;
      if (k === 'preset') this.setPreset(el.value as PresetName);
      else if (el instanceof HTMLInputElement && el.type === 'checkbox') this.set({ [k]: el.checked });
      else this.set({ [k]: k === 'water' || k === 'characters' ? el.value : +el.value });
    });
    parent.append(p); this.panel = p; this.syncPanel();
  }

  get open() { return !!this.panel?.classList.contains('show'); }
  toggle(show = !this.open) { this.panel?.classList.toggle('show', show); this.syncPanel(); }

  private syncPanel() {
    const p = this.panel; if (!p) return;
    p.querySelectorAll<HTMLInputElement | HTMLSelectElement>('[data-k]').forEach(el => {
      const v = this.opts[el.dataset.k as keyof GraphicsOptions];
      if (el instanceof HTMLInputElement && el.type === 'checkbox') el.checked = !!v; else el.value = String(v);
    });
    const s = this.stats();
    p.querySelector('.gfxInfo')!.textContent = `${this.gpu.name || 'GPU unknown'}${this.gpu.integrated ? ' (integrated)' : ''} · scale ${Math.round(s.scale * 100)}% · ${s.fps ? Math.round(s.fps) : '-'} fps`;
  }
}
