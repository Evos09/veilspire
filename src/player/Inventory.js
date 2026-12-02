import { ITEMS } from '../data/items.js';

// Bag + equipment + level. Saved per browser in localStorage (it's the player's own progress).
export const SLOTS = 36;
const KEY = 'veil.save.v1';
const STAMINA_PER_LEVEL = 4; // max stamina gained per level: level 10 = 136, level 20 = 176

export class Inventory {
  constructor() {
    this.slots = Array(SLOTS).fill(null); // { id, n }
    this.equip = { weapon: 'bokken', head: 'straw_kasa', body: 'travel_robe', arms: null, legs: null, charm: null }; // (arms, legs: empty = his own bracers, hakama)
    this.level = 1; this.xp = 0; this.mon = 0;
    this.story = { step: 0, kills: 0, freed: [] };
    this.onChange = () => {};
    this.load();
  }
  load() {
    try {
      const d = JSON.parse(localStorage.getItem(KEY) || 'null');
      if (!d) { this.story.mask = true; this.story.starterBow = true; this.add('onigiri', 3); this.add('ronin_mask'); this.add('hunter_yumi'); this.add('arrows', 20); return; }
      const n = SLOTS + (d.story?.bagBonus || 0); // Kodama make the bag bigger (world/Discovery.ts)
      this.slots = d.slots.map(s => (s && ITEMS[s.id] ? s : null)).concat(Array(n).fill(null)).slice(0, n);
      for (const k in this.equip) if (d.equip?.[k] === null || ITEMS[d.equip?.[k]]) this.equip[k] = d.equip[k];
      Object.assign(this, { level: d.level || 1, xp: d.xp || 0, mon: d.mon || 0 });
      this.story = { ...this.story, ...d.story };
      // his road mask, a head item since his face can be seen: once, into the bag of a game saved before it was one
      if (!this.story.mask) { this.story.mask = true; if (!this.has('ronin_mask') && !this.add('ronin_mask')) this.story.mask = false; } // (a full bag: next time)
      // starter Hunter's Yumi & 20 arrows so every wanderer can practice archery right away (added once to older saves too)
      if (!this.story.starterBow) { this.story.starterBow = true; if (!this.has('hunter_yumi')) this.add('hunter_yumi'); if (this.count('arrows') < 20) this.add('arrows', 20 - this.count('arrows')); }
    } catch { this.add('onigiri', 3); }
  }
  save() {
    try { localStorage.setItem(KEY, JSON.stringify({ slots: this.slots, equip: this.equip, level: this.level, xp: this.xp, mon: this.mon, story: this.story })); } catch { /* storage blocked */ }
  }
  count(id) { return this.slots.reduce((n, s) => n + (s?.id === id ? s.n : 0), 0) + (Object.values(this.equip).includes(id) ? 1 : 0); }
  has(id) { return this.count(id) > 0; }
  add(id, n = 1) {
    const it = ITEMS[id]; if (!it) return false;
    const stack = it.type === 'material' || it.type === 'food' || it.type === 'ammo';
    if (stack) { const s = this.slots.find(s => s?.id === id); if (s) { s.n += n; this.changed(); return true; } }
    for (let k = 0; k < (stack ? 1 : n); k++) {
      const i = this.slots.indexOf(null); if (i < 0) return false;
      this.slots[i] = { id, n: stack ? n : 1 };
    }
    this.changed(); return true;
  }
  /** Remove n of an item from the bag (not what is equipped); false (and no change) if there are fewer. */
  take(id, n = 1) {
    if (this.slots.reduce((c, s) => c + (s?.id === id ? s.n : 0), 0) < n) return false;
    for (let k = 0; k < this.slots.length && n > 0; k++) {
      const s = this.slots[k]; if (s?.id !== id) continue;
      const t = Math.min(n, s.n); s.n -= t; n -= t; if (s.n <= 0) this.slots[k] = null;
    }
    this.changed(); return true;
  }
  /**
   * Craft a recipe (src/data/recipes.ts): use up its ingredients from the bag and add its output.
   * Nothing changes if an ingredient is missing or the output does not fit.
   * @param {{ out: { id: string, n: number }, in: { id: string, n: number }[] }} recipe
   * @returns {boolean} whether the item was crafted
   */
  craft(recipe) {
    const bag = id => this.slots.reduce((n, s) => n + (s?.id === id ? s.n : 0), 0); // equipped items are not ingredients
    if (!recipe.in.every(i => bag(i.id) >= i.n)) return false;
    const before = this.slots.map(s => s && { ...s });
    for (const i of recipe.in) {
      let left = i.n;
      for (let k = 0; k < this.slots.length && left > 0; k++) {
        const s = this.slots[k]; if (s?.id !== i.id) continue;
        const take = Math.min(left, s.n); s.n -= take; left -= take; if (s.n <= 0) this.slots[k] = null;
      }
    }
    if (!this.add(recipe.out.id, recipe.out.n)) { this.slots = before; this.changed(); return false; } // bag full: undo
    return true;
  }
  /** Make the bag n slots bigger (Kodama rewards). */
  expand(n) { this.story.bagBonus = (this.story.bagBonus || 0) + n; this.slots.push(...Array(n).fill(null)); this.changed(); }
  removeAt(i, n = 1) { const s = this.slots[i]; if (!s) return; s.n -= n; if (s.n <= 0) this.slots[i] = null; this.changed(); }
  // equip the item in bag slot i; whatever was worn goes back into that slot (any weapon at any level)
  equipAt(i) {
    const s = this.slots[i], it = s && ITEMS[s.id]; if (!it) return false;
    const slot = it.type === 'weapon' ? 'weapon' : it.type;
    if (!(slot in this.equip)) return false;
    const old = this.equip[slot];
    this.equip[slot] = s.id; this.slots[i] = old ? { id: old, n: 1 } : null;
    this.changed(); return true;
  }
  unequip(slot) {
    const id = this.equip[slot]; if (!id || slot === 'weapon') return; // always keep a weapon in hand
    const i = this.slots.indexOf(null); if (i < 0) return;
    this.slots[i] = { id, n: 1 }; this.equip[slot] = null; this.changed();
  }
  get xpNext() { return Math.round(80 * Math.pow(this.level, 1.55)); }
  // returns number of levels gained
  gainXp(x) {
    this.xp += x; let up = 0;
    while (this.xp >= this.xpNext) { this.xp -= this.xpNext; this.level++; up++; }
    this.changed(); return up;
  }
  get stats() {
    const w = ITEMS[this.equip.weapon], def = ['head', 'body', 'arms', 'legs', 'charm'].reduce((d, k) => d + (ITEMS[this.equip[k]]?.def || 0), 0);
    const charm = ITEMS[this.equip.charm] || {};
    return {
      maxHp: 100 + (this.level - 1) * 15 + (this.story.upHp || 0) * 20, // + shrine upgrades (four Spirit Orbs each)
      maxStamina: 100 + (this.level - 1) * STAMINA_PER_LEVEL + (this.story.upStam || 0) * 20, // a little more stamina every level
      atk: Math.round((w?.dmg || 5) * (1 + (this.level - 1) * 0.06)),
      def, regen: charm.regen || 0, stamRegen: charm.stamRegen || 0,
    };
  }
  changed() { this.save(); this.onChange(); }
}
