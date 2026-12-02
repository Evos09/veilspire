/**
 * Accessibility and control settings (P): UI scale, colour-blind safe palette and key rebinding.
 * Author: Claude (roadmap step 12).
 *
 * UI scale: every length in index.html's CSS is in rem, so the whole HUD scales with the root font size.
 *   rootPx = 16 x uiScale x clamp(sqrt(devicePixelRatio) x min(innerWidth / 1600, innerHeight / 900), 0.75, 1.5)
 *   High-DPI laptops (DPR 1.25-2) get slightly larger text, small windows get smaller HUD chrome, and uiScale
 *   (0.8-1.4) is the player's own multiplier. It is re-applied on resize and when the DPR changes (window moved).
 * Colour-blind palette: adds class "cb" to <html>. The CSS variables switch to #ff6b6b (danger / health),
 *   #4ecdc4 (good / stamina / completed) and #ffe66d (objective / gold), and palette() gives the same colours
 *   to canvas code (the map markers used red vs green).
 * Key rebinding: the game's handlers test fixed KeyboardEvent.code values, so rebinding is a remapping layer. A
 *   capture-phase listener, installed before any other, re-dispatches a rebound key as the action's default code
 *   and swallows an action's default key once it has been moved to another key. Text inputs are never remapped.
 *   An action can be heard as one code and sit on another key by default (Interact: heard as KeyF by every use, door,
 *   chest and person, but on V), and keep its old key as a second one while nothing else is bound there (F).
 * Everything is saved in localStorage under `veil.settings`.
 */

import { mixer } from '../audio/Mixer.js';

/** code: what the game's handlers hear; key: its default key when that is another (else code); alias: a second key that does it too while no other action is bound there. */
export interface Action { id: string; label: string; code: string; key?: string; alias?: string }

/** Rebindable actions and their default keys (the codes the game's handlers listen for). */
export const ACTIONS: Action[] = [
  { id: 'forward', label: 'Move forward', code: 'KeyW' }, { id: 'back', label: 'Move back', code: 'KeyS' },
  { id: 'left', label: 'Move left', code: 'KeyA' }, { id: 'right', label: 'Move right', code: 'KeyD' },
  { id: 'jump', label: 'Jump', code: 'Space' }, { id: 'sprint', label: 'Sprint', code: 'ShiftLeft' },
  { id: 'roll', label: 'Dodge (with a direction: sidestep, backflip)', code: 'KeyQ' }, { id: 'parry', label: 'Parry', code: 'KeyC' },
  { id: 'draw', label: 'Draw / sheathe', code: 'KeyX' }, { id: 'eat', label: 'Eat', code: 'KeyR' },
  { id: 'interact', label: 'Interact: pick up, talk, open, use (nothing in reach: the rune; in the saddle a vault). F too', code: 'KeyF', key: 'KeyV', alias: 'KeyF' },
  { id: 'inventory', label: 'Inventory', code: 'KeyE' },
  { id: 'map', label: 'Map', code: 'KeyM' }, { id: 'journal', label: 'Journal', code: 'KeyJ' }, { id: 'craft', label: 'Crafting', code: 'KeyK' }, { id: 'camp', label: 'Build a campfire', code: 'KeyB' },
  { id: 'mount', label: 'Mount / dismount', code: 'KeyG' }, { id: 'whistle', label: 'Call horse', code: 'KeyH' },
  { id: 'rune', label: 'Use rune (even with something in reach)', code: 'KeyT' }, { id: 'runeNext', label: 'Next rune', code: 'KeyZ' },
  { id: 'graphics', label: 'Graphics', code: 'KeyO' }, { id: 'settings', label: 'Settings', code: 'KeyP' },
];

export const STORAGE_KEY = 'veil.settings';
export const CB_COLORS = { danger: '#ff6b6b', good: '#4ecdc4', objective: '#ffe66d' } as const;
const NORMAL_COLORS = { danger: '#ff4a5a', good: '#8ad8a0', objective: '#ffd24a' } as const;

interface Saved { uiScale: number; colorblind: boolean; binds: Record<string, string> }

/**
 * The code the game's key handlers receive for an action: its default key, whatever it is bound to (the remap layer
 * re-dispatches a rebound key as the action's default code). A handler that tested codeOf(id) never heard a rebound key:
 * a door, a chest or the water's edge said "V" with Talk on V, and V did nothing there.
 */
export function heardAs(id: string): string { return ACTIONS.find(a => a.id === id)!.code; }
/** An action's default key. */
const homeKey = (a: Action) => a.key ?? a.code;

/** Human-readable key name for a KeyboardEvent.code. */
export function keyName(code: string): string {
  return code.replace(/^Key/, '').replace(/^Digit/, '').replace(/^Arrow/, '').replace(/(Left|Right)$/, ' $1');
}

export class Settings {
  uiScale = 1;
  colorblind = false;
  /** action id -> bound code (only actions moved off their default key) */
  binds: Record<string, string> = {};
  /** Called with the new state whenever the panel opens / closes (main.ts freezes the player). */
  onToggle: (open: boolean) => void = () => {};
  private el: HTMLElement | null = null;
  private listening: string | null = null;
  private map = new Map<string, string>(); // pressed code -> code to deliver ('' = swallow)
  private listeners: (() => void)[] = [];

  constructor() {
    this.load();
    this.installRemap();
    this.applyScale(); this.applyPalette(); this.rebuildMap();
    addEventListener('resize', () => this.applyScale());
    this.watchDpr();
  }

  /** Colours for canvas drawing that follow the palette setting. */
  palette() { return this.colorblind ? CB_COLORS : NORMAL_COLORS; }

  /** The code currently bound to an action. */
  codeOf(id: string) { const a = ACTIONS.find(x => x.id === id)!; return this.binds[id] ?? homeKey(a); }

  /** Call `fn` now and whenever a setting changes (e.g. to redraw the controls hint). */
  subscribe(fn: () => void) { this.listeners.push(fn); fn(); }

  private load() {
    try {
      const s = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}') as Partial<Saved>;
      this.uiScale = Math.min(1.4, Math.max(0.8, Number(s.uiScale) || 1));
      this.colorblind = !!s.colorblind;
      this.binds = typeof s.binds === 'object' && s.binds ? s.binds : {};
    } catch { /* blocked or corrupt: defaults */ }
    this.sanitize();
  }
  /**
   * Binds saved before Interact (a Talk key, the rune on V) and binds of actions that no longer exist: Talk's key becomes
   * Interact's, the rest is dropped silently, and no two actions are left on one key (the later one goes back home).
   */
  private sanitize() {
    const b = this.binds;
    if (typeof b.talk === 'string') { b.interact ??= b.talk; delete b.talk; }
    for (const id of Object.keys(b)) if (typeof b[id] !== 'string' || !ACTIONS.some(a => a.id === id)) delete b[id];
    if (b.rune === 'KeyV' && !b.interact) delete b.rune; // (the rune's old home is Interact's now)
    const used = new Set<string>();
    for (const a of ACTIONS) { const c = this.codeOf(a.id); if (used.has(c)) delete b[a.id]; used.add(this.codeOf(a.id)); }
    for (const a of ACTIONS) if (b[a.id] === homeKey(a)) delete b[a.id];
  }
  private save() {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify({ uiScale: this.uiScale, colorblind: this.colorblind, binds: this.binds })); } catch { /* storage blocked */ }
    this.listeners.forEach(f => f());
  }

  // ---------------------------------------------------------------- UI scale
  /** Root font size in px for the current window, DPR and uiScale (see the header comment). */
  rootPx() {
    const dpr = typeof devicePixelRatio === 'number' ? devicePixelRatio : 1;
    const w = innerWidth || 1600, h = innerHeight || 900; // a hidden / not yet laid-out window reports 0 x 0
    const fit = Math.sqrt(dpr) * Math.min(w / 1600, h / 900);
    return 16 * this.uiScale * Math.min(1.5, Math.max(0.75, fit));
  }
  applyScale() { document.documentElement.style.fontSize = `${this.rootPx().toFixed(2)}px`; }
  private watchDpr() { // matchMedia fires once when the DPR changes (e.g. the window moves to another monitor)
    try {
      const mq = matchMedia(`(resolution: ${devicePixelRatio}dppx)`);
      mq.addEventListener('change', () => { this.applyScale(); this.watchDpr(); }, { once: true });
    } catch { /* old browser: resize still re-applies */ }
  }

  // ---------------------------------------------------------------- palette
  applyPalette() { document.documentElement.classList.toggle('cb', this.colorblind); }

  // ---------------------------------------------------------------- key rebinding
  private rebuildMap() {
    this.map.clear();
    for (const a of ACTIONS) {
      const code = this.codeOf(a.id);
      if (code !== a.code) { this.map.set(code, a.code); if (!this.map.has(a.code) && a.alias !== a.code) this.map.set(a.code, ''); }
    }
    for (const a of ACTIONS) if (this.codeOf(a.id) === a.code) this.map.delete(a.code); // still used by its own action
    for (const a of ACTIONS) if (a.alias && a.alias !== a.code && !this.map.has(a.alias) && !ACTIONS.some(o => this.codeOf(o.id) === a.alias)) this.map.set(a.alias, a.code); // a second key, while free
  }
  private installRemap() {
    const handler = (e: KeyboardEvent) => {
      if (!e.isTrusted) return; // our own re-dispatched event
      if (this.listening && e.type === 'keydown') { e.preventDefault(); e.stopImmediatePropagation(); this.finishListen(e.code); return; }
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
      const to = this.map.get(e.code); if (to === undefined) return;
      e.preventDefault(); e.stopImmediatePropagation();
      if (to) dispatchEvent(new KeyboardEvent(e.type, { code: to, key: e.key, repeat: e.repeat, shiftKey: e.shiftKey, ctrlKey: e.ctrlKey, altKey: e.altKey, bubbles: true, cancelable: true }));
    };
    addEventListener('keydown', handler, true); addEventListener('keyup', handler, true);
  }
  /**
   * Bind an action to a key. A key already used by another action is swapped with it.
   * @param id action id (see ACTIONS)
   * @param code KeyboardEvent.code
   */
  bind(id: string, code: string) {
    const other = ACTIONS.find(a => a.id !== id && this.codeOf(a.id) === code);
    if (other) this.binds[other.id] = this.codeOf(id);
    this.binds[id] = code;
    for (const a of ACTIONS) if (this.binds[a.id] === homeKey(a)) delete this.binds[a.id];
    this.rebuildMap(); this.save(); this.render();
  }
  resetBinds() { this.binds = {}; this.rebuildMap(); this.save(); this.render(); }
  private finishListen(code: string) {
    const id = this.listening!; this.listening = null;
    if (code !== 'Escape') this.bind(id, code); else this.render();
  }

  // ---------------------------------------------------------------- panel
  /** Build the settings panel (hidden until toggle()). */
  mount(parent: HTMLElement = document.body) {
    const el = document.createElement('div'); el.id = 'settingsPanel'; parent.append(el); this.el = el;
    el.addEventListener('input', e => {
      const t = e.target as HTMLInputElement;
      if (t.name === 'uiScale') { this.uiScale = +t.value; this.applyScale(); this.save(); el.querySelector('.scaleVal')!.textContent = `${Math.round(this.uiScale * 100)}%`; }
      if (t.name === 'colorblind') { this.colorblind = t.checked; this.applyPalette(); this.save(); }
      if (t.name.startsWith('vol_')) { const k = t.name.slice(4) as 'master'; mixer()?.set(k, +t.value); (t.nextElementSibling as HTMLElement).textContent = `${Math.round(+t.value * 100)}%`; }
    });
    el.addEventListener('click', e => {
      const b = (e.target as HTMLElement).closest('button'); if (!b) return;
      if (b.dataset.bind) { this.listening = b.dataset.bind; this.render(); }
      else if (b.name === 'reset') this.resetBinds();
      else if (b.name === 'close') this.toggle(false);
    });
    this.render();
  }
  get open() { return !!this.el?.classList.contains('show'); }
  toggle(show = !this.open) { this.listening = null; this.el?.classList.toggle('show', show); this.render(); this.onToggle(show); }

  /** How to fight, with the keys as bound now: what the key list cannot say (moves made of two keys, the mouse, the bow). */
  moves() {
    const k = (id: string) => `<kbd>${keyName(this.codeOf(id))}</kbd>`, row = (a: string, b: string) => `<tr><td>${a}</td><td>${b}</td></tr>`;
    return row('Attack', '<kbd>Left click</kbd>; click in rhythm for a combo')
      + row('Heavy, finisher', '<kbd>Right click</kbd>; mid-combo it finishes the chain')
      + row('Dash attack', 'hold <kbd>Left click</kbd>, let go: the one attack that costs stamina (a heavier weapon more)')
      + row('Dodge roll', `${k('roll')}, alone or with ${k('forward')}`)
      + row('Sidestep', `${k('left')} or ${k('right')} + ${k('roll')}`)
      + row('Backflip', `${k('back')} + ${k('roll')} (with a weapon out, ${k('back')} + ${k('jump')} too): away from the foe; attack as you land to leap back in with a strike (a bow shoots instead)`)
      + row('Counter', 'attack just after a dodge; dodge a blow at the last moment and the world slows: attack for Ghost Cuts')
      + row('Parry', `${k('parry')} just before a blow lands: it staggers the foe`)
      + row('Bow', 'hold either button to draw, let go to shoot. A Hunter’s Yumi (180 mon) and arrows are sold at Emberhearth’s market stall; equip it from the bag');
  }

  private render() {
    const el = this.el; if (!el) return;
    const rows = ACTIONS.map(a => {
      const code = this.codeOf(a.id), wait = this.listening === a.id;
      return `<tr><td>${a.label}</td><td><button data-bind="${a.id}" class="${wait ? 'wait' : ''}${code !== homeKey(a) ? ' moved' : ''}">${wait ? 'Press a key… (Esc cancels)' : keyName(code)}</button></td></tr>`;
    }).join('');
    el.innerHTML = `<h3>Settings</h3>
      <section><h4>Accessibility</h4>
        <label>UI scale <input type="range" name="uiScale" min="0.8" max="1.4" step="0.05" value="${this.uiScale}"/> <span class="scaleVal">${Math.round(this.uiScale * 100)}%</span></label>
        <label><input type="checkbox" name="colorblind" ${this.colorblind ? 'checked' : ''}/> Colour-blind safe palette
          <span class="swatch" style="background:${CB_COLORS.danger}"></span><span class="swatch" style="background:${CB_COLORS.good}"></span><span class="swatch" style="background:${CB_COLORS.objective}"></span></label>
        <p class="hint">Text size also follows your screen's pixel density (${(typeof devicePixelRatio === 'number' ? devicePixelRatio : 1).toFixed(2)}x) and window size.</p>
      </section>
      <section><h4>Sound</h4>${(['master', 'music', 'ambience', 'sfx', 'voice'] as const).map(k => { const v = mixer()?.vol[k] ?? 0;
        return `<label>${{ master: 'Master', music: 'Music', ambience: 'Ambience', sfx: 'Effects', voice: 'Voices and creatures' }[k]} <input type="range" name="vol_${k}" min="0" max="1" step="0.05" value="${v}"/> <span>${Math.round(v * 100)}%</span></label>`; }).join('')}
      </section>
      <section><h4>Controls</h4><table>${rows}</table>
        <p class="hint">Click a key, then press the new one. Keys already in use are swapped.</p>
        <button name="reset">Reset to defaults</button> <button name="close">Close</button></section>
      <section><h4>Fighting</h4><table class="moves">${this.moves()}</table></section>`;
  }
}
