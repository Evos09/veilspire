/**
 * The M map: fog of war, your own pins, zoom and pan, found shrines and camps, fast travel.
 * Author: Claude.
 *
 *  - Fog: the world (10 km, the Outer Lands included: data/lands.js EXTENT) is split into 320 x 320 cells (32 m each).
 *    Cells within a radius of the player are revealed as you go, farther from high ground (180 m on the plains, up to
 *    450 m from a peak), and stay revealed (saved in localStorage `veil.explored2`, a bit a cell; a save from before
 *    the world grew has its 128 x 128 cells of the old continent in `veil.explored`, read into the middle once).
 *    Unexplored land is drawn as dark parchment, with soft edges, on the M map and the minimap. Waypoints you already
 *    knew start revealed.
 *  - Pins: right-click the M map to drop a pin (five colours, in turn), right-click a pin to lift it. Pins show on
 *    the minimap and on the compass with their distance (saved in `veil.pins`, at most 30).
 *  - Zoom 1-14x with the mouse wheel (about the cursor), drag to pan. Left click (without dragging) on a discovered
 *    waypoint travels there (world/FastTravel.ts).
 *  - Found places: shrines (gold when solved) and enemy camps (red, grey once their chest is open) are drawn once you
 *    have been within 90 m (saved with the story as `story.seen`).
 * main.ts keeps drawing the base map and its markers (drawMarkers); this module does the rest.
 */
import { WORLD } from '../data/world.js';
import { EXTENT } from '../data/lands.js';

/** m across the map (the whole world): the M map, the minimap and their fog. */
export const MAP_WORLD = EXTENT * 2;
const CELL = 32, N = MAP_WORLD / CELL, SAVE_KEY = 'veil.explored2', OLD_KEY = 'veil.explored', OLD_N = WORLD.size / CELL, PIN_KEY = 'veil.pins', MAX_PINS = 30;
const MAX_ZOOM = 14;
const PIN_COLORS = ['#ff5a5a', '#ffd24a', '#5ad0ff', '#8ae07a', '#e08aff'];
export interface Pin { x: number; z: number; c: string }
export interface Site { id: string; x: number; z: number; kind: 'shrine' | 'camp'; done: () => boolean }

export interface WorldMapHost {
  canvas: HTMLCanvasElement; // the M map
  story: any; // inv.story (seen list)
  /** Draw the terrain map and its roads into g at a world-fit size, shown at `zoom` (main.ts mapImg, drawRoads). */
  drawBase(g: CanvasRenderingContext2D, size: number, zoom: number): void;
  /** Draw the markers (towns, Wardens, quests, the player...) over the fog (main.ts drawMarkers). */
  drawMarks(g: CanvasRenderingContext2D, size: number, markerScale: number): void;
  /** Left click at a world point: fast travel if a waypoint is there. */
  pick(x: number, z: number, radius: number): void;
  sites: Site[];
  save(): void;
}

export class WorldMap {
  explored = new Uint8Array(N * N);
  pins: Pin[] = [];
  private fog: HTMLCanvasElement;
  private fogDirty = true;
  private saveT = 0; private changed = false;
  private zoom = 1; private cx = 0; private cz = 0; // view centre (world)
  private drag: { x: number; y: number; cx: number; cz: number; moved: boolean } | null = null;
  private host: WorldMapHost;
  private nextPin = 0;
  // the terrain and its roads as last drawn (the map redraws ten times a second while open; they change only when the
  // view does, and every road and trail stroked again cost ~10 ms)
  private base: HTMLCanvasElement | null = null; private baseView = [0, 0, 0, 0]; // (its width, zoom, offset x, y)

  constructor(host: WorldMapHost) {
    this.host = host;
    try {
      const b = atob(localStorage.getItem(SAVE_KEY) || '');
      if (b.length) for (let i = 0; i < Math.min(b.length * 8, N * N); i++) this.explored[i] = (b.charCodeAt(i >> 3) >> (i & 7)) & 1;
      else { // the old continent's cells (before the world grew), into the middle of the new grid
        const o = atob(localStorage.getItem(OLD_KEY) || ''), off = (N - OLD_N) / 2;
        for (let i = 0; i < Math.min(o.length, OLD_N * OLD_N); i++) if (o.charCodeAt(i)) this.explored[(Math.floor(i / OLD_N) + off) * N + (i % OLD_N) + off] = 1;
        if (o.length) this.changed = true;
      }
    } catch { /* none */ }
    try { this.pins = (JSON.parse(localStorage.getItem(PIN_KEY) || '[]') as Pin[]).filter(p => Number.isFinite(p.x) && Number.isFinite(p.z)).slice(0, MAX_PINS); } catch { /* none */ }
    this.nextPin = this.pins.length;
    this.host.story.seen ??= [];
    this.fog = document.createElement('canvas'); this.fog.width = this.fog.height = N;
    const c = host.canvas;
    c.addEventListener('contextmenu', e => { e.preventDefault(); const [x, z] = this.toWorld(e); this.togglePin(x, z); this.draw(); });
    c.addEventListener('wheel', e => {
      e.preventDefault();
      const [x, z] = this.toWorld(e), z0 = this.zoom;
      this.zoom = Math.min(MAX_ZOOM, Math.max(1, this.zoom * (e.deltaY > 0 ? 0.8 : 1.25)));
      this.cx = x - (x - this.cx) * z0 / this.zoom; this.cz = z - (z - this.cz) * z0 / this.zoom; this.clampView(); this.draw(); // (the point under the cursor stays put)
    }, { passive: false });
    c.addEventListener('pointerdown', e => { if (e.button === 0) { this.drag = { x: e.clientX, y: e.clientY, cx: this.cx, cz: this.cz, moved: false }; c.setPointerCapture(e.pointerId); } });
    c.addEventListener('pointermove', e => {
      const d = this.drag; if (!d) return;
      const r = c.getBoundingClientRect(), k = MAP_WORLD / this.zoom / r.width, dx = e.clientX - d.x, dy = e.clientY - d.y;
      if (Math.hypot(dx, dy) > 4) d.moved = true;
      if (d.moved) { this.cx = d.cx - dx * k; this.cz = d.cz - dy * k; this.clampView(); this.draw(); }
    });
    c.addEventListener('pointerup', e => {
      const d = this.drag; this.drag = null; if (!d || d.moved || e.button !== 0) return;
      const [x, z] = this.toWorld(e); this.host.pick(x, z, MAP_WORLD * 0.03 / this.zoom);
    });
  }

  /** Centre the view on a point (the player, when the map opens). */
  open(x: number, z: number) { this.cx = x; this.cz = z; this.clampView(); }

  private clampView() {
    const lim = MAP_WORLD / 2 - MAP_WORLD / 2 / this.zoom;
    this.cx = Math.max(-lim, Math.min(lim, this.cx)); this.cz = Math.max(-lim, Math.min(lim, this.cz));
  }
  private toWorld(e: MouseEvent): [number, number] {
    const r = this.host.canvas.getBoundingClientRect(), u = (e.clientX - r.left) / r.width - 0.5, v = (e.clientY - r.top) / r.height - 0.5;
    return [this.cx + u * MAP_WORLD / this.zoom, this.cz + v * MAP_WORLD / this.zoom];
  }

  // ---------------------------------------------------------------- fog of war
  /** Reveal around the player (call every frame; cheap). */
  update(dt: number, x: number, z: number, y: number) {
    const r = Math.min(450, 180 + Math.max(0, y - 40) * 0.9), cr = Math.ceil(r / CELL);
    const ci = Math.floor(x / CELL + N / 2), cj = Math.floor(z / CELL + N / 2);
    for (let j = cj - cr; j <= cj + cr; j++) for (let i = ci - cr; i <= ci + cr; i++) {
      if (i < 0 || j < 0 || i >= N || j >= N || this.explored[j * N + i]) continue;
      if (Math.hypot((i + 0.5 - N / 2) * CELL - x, (j + 0.5 - N / 2) * CELL - z) < r) { this.explored[j * N + i] = 1; this.fogDirty = this.changed = true; }
    }
    const seen = this.host.story.seen as string[];
    for (const s of this.host.sites) if (!seen.includes(s.id) && Math.hypot(s.x - x, s.z - z) < 90) { seen.push(s.id); this.host.save(); }
    if ((this.saveT += dt) > 5 && this.changed) {
      this.saveT = 0; this.changed = false;
      try { // a bit a cell (12.8 kB)
        const bytes = new Uint8Array(Math.ceil((N * N) / 8)); for (let i = 0; i < N * N; i++) if (this.explored[i]) bytes[i >> 3] |= 1 << (i & 7);
        let str = ''; for (let i = 0; i < bytes.length; i += 4096) str += String.fromCharCode(...bytes.subarray(i, i + 4096));
        localStorage.setItem(SAVE_KEY, btoa(str));
      } catch { /* blocked */ }
    }
  }
  /** Reveal a disc (e.g. around waypoints known from before the fog existed). */
  reveal(x: number, z: number, r: number) {
    const cr = Math.ceil(r / CELL) + 1, ci = Math.floor(x / CELL + N / 2), cj = Math.floor(z / CELL + N / 2);
    for (let j = Math.max(0, cj - cr); j < Math.min(N, cj + cr); j++) for (let i = Math.max(0, ci - cr); i < Math.min(N, ci + cr); i++) {
      if (!this.explored[j * N + i] && Math.hypot((i + 0.5 - N / 2) * CELL - x, (j + 0.5 - N / 2) * CELL - z) < r) { this.explored[j * N + i] = 1; this.fogDirty = this.changed = true; }
    }
  }
  /** Has the fog been lifted at (x, z)? */
  seen(x: number, z: number) { const i = Math.floor(x / CELL + N / 2), j = Math.floor(z / CELL + N / 2); return i >= 0 && j >= 0 && i < N && j < N && !!this.explored[j * N + i]; }
  /** Share of the world explored (0..1). */
  get progress() { let n = 0; for (const e of this.explored) n += e; return n / (N * N); }

  /** The fog as a small canvas (draw it scaled over the whole world, with smoothing for soft edges). */
  fogCanvas() {
    if (this.fogDirty) {
      this.fogDirty = false;
      const g = this.fog.getContext('2d')!, img = g.createImageData(N, N);
      for (let i = 0; i < N * N; i++) {
        // Subtle parchment grain on fully opaque unexplored fog so nothing beneath leaks through
        const n = (((i * 2654435761) >>> 24) & 15) - 7;
        img.data[i * 4] = 26 + (n >> 1);
        img.data[i * 4 + 1] = 22 + (n >> 1);
        img.data[i * 4 + 2] = 17 + (n >> 2);
        img.data[i * 4 + 3] = this.explored[i] ? 0 : 255;
      }
      g.putImageData(img, 0, 0);
    }
    return this.fog;
  }

  // ---------------------------------------------------------------- pins
  togglePin(x: number, z: number) {
    const near = this.pins.findIndex(p => Math.hypot(p.x - x, p.z - z) < MAP_WORLD * 0.018 / this.zoom);
    if (near >= 0) this.pins.splice(near, 1);
    else { if (this.pins.length >= MAX_PINS) this.pins.shift(); this.pins.push({ x, z, c: PIN_COLORS[this.nextPin++ % PIN_COLORS.length] }); }
    try { localStorage.setItem(PIN_KEY, JSON.stringify(this.pins)); } catch { /* blocked */ }
  }

  /** Draw found sites and pins into a world-fit coordinate space of `size` px (s = marker scale). */
  drawOverlay(g: CanvasRenderingContext2D, size: number, s = 1) {
    const to = (v: number) => (v / MAP_WORLD + 0.5) * size, seen = this.host.story.seen as string[];
    for (const site of this.host.sites) {
      if (!seen.includes(site.id)) continue;
      const x = to(site.x), y = to(site.z), done = site.done();
      if (site.kind === 'shrine') { // a little torii
        g.strokeStyle = done ? '#ffd24a' : '#e08a3a'; g.lineWidth = 1.8 * s; g.beginPath();
        g.moveTo(x - 5 * s, y - 4 * s); g.lineTo(x + 5 * s, y - 4 * s); g.moveTo(x - 4 * s, y - 2 * s); g.lineTo(x + 4 * s, y - 2 * s);
        g.moveTo(x - 3 * s, y - 4 * s); g.lineTo(x - 3 * s, y + 4 * s); g.moveTo(x + 3 * s, y - 4 * s); g.lineTo(x + 3 * s, y + 4 * s); g.stroke();
      } else { // camp: a tent
        g.fillStyle = done ? '#8a8480' : '#e04a3a'; g.beginPath(); g.moveTo(x, y - 5 * s); g.lineTo(x + 5 * s, y + 4 * s); g.lineTo(x - 5 * s, y + 4 * s); g.closePath(); g.fill();
      }
    }
    for (const p of this.pins) {
      const x = to(p.x), y = to(p.z);
      g.fillStyle = p.c; g.strokeStyle = '#000'; g.lineWidth = 1.2 * s;
      g.beginPath(); g.arc(x, y - 7 * s, 4.5 * s, Math.PI, 0); g.lineTo(x, y); g.closePath(); g.fill(); g.stroke();
    }
  }

  /** Redraw the M map at the current zoom / pan. */
  draw() {
    const c = this.host.canvas, g = c.getContext('2d')!, W = c.width, z = this.zoom;
    const ox = (this.cx / MAP_WORLD + 0.5) * W * z - W / 2, oy = (this.cz / MAP_WORLD + 0.5) * W * z - W / 2, v = this.baseView;
    if (!this.base || v[0] !== W || v[1] !== z || v[2] !== ox || v[3] !== oy) {
      const b = (this.base ??= document.createElement('canvas')); if (b.width !== W) b.width = b.height = W;
      const bg = b.getContext('2d')!; bg.setTransform(1, 0, 0, 1, 0, 0); bg.fillStyle = '#1b1712'; bg.fillRect(0, 0, W, W);
      bg.setTransform(z, 0, 0, z, -ox, -oy); this.host.drawBase(bg, W, z); v[0] = W; v[1] = z; v[2] = ox; v[3] = oy;
    }
    g.setTransform(1, 0, 0, 1, 0, 0); g.drawImage(this.base, 0, 0);
    g.setTransform(z, 0, 0, z, -ox, -oy);
    g.imageSmoothingEnabled = true; g.drawImage(this.fogCanvas(), 0, 0, W, W);
    this.drawOverlay(g, W, 1.6 / z);
    this.host.drawMarks(g, W, 1.6 / z);
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.fillStyle = 'rgba(0,0,0,.5)'; g.fillRect(0, W - 28, W, 28);
    g.fillStyle = '#e8dcc0'; g.font = '14px Segoe UI'; g.textAlign = 'left';
    g.fillText(`Explored ${Math.round(this.progress * 100)}%   ·   wheel: zoom (${z.toFixed(1)}x)   ·   drag: pan   ·   right-click: add / remove a pin   ·   click a ringed waypoint: travel`, 10, W - 10);
  }
}
