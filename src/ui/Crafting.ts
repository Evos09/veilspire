/**
 * Crafting panel (K): lists the recipes of src/data/recipes.ts with what you have / need and crafts through
 * Inventory.craft(recipe).
 * Author: Claude (roadmap step 13, optional).
 */
import { RECIPES, type Recipe } from '../data/recipes.js';
import { ITEMS } from '../data/items.js';
import { weaponLine } from '../data/weapons.js';

export interface CraftingHost {
  inv: any; // player/Inventory.js: slots, equip, craft(recipe)
  player: any; // player/Player.js: uiOpen, keys
  loot(text: string, color: string): void;
  toast(text: string, color?: string): void;
}

const name = (id: string) => (ITEMS as Record<string, { name: string }>)[id]?.name ?? id;
/** How many of an item are in the bag (what is worn or wielded does not count: it is never used up). */
const bag = (inv: any, id: string): number => (inv.slots as ({ id: string; n: number } | null)[]).reduce((n, s) => n + (s?.id === id ? s.n : 0), 0);
const TABS: [Recipe['kind'], string][] = [['weapon', 'Weapons'], ['supply', 'Supplies, food & charms']];

export class Crafting {
  private el: HTMLElement;
  private host: CraftingHost;
  private tab: Recipe['kind'] = 'weapon';

  constructor(host: CraftingHost, parent: HTMLElement = document.body) {
    this.host = host;
    this.el = document.createElement('div'); this.el.id = 'crafting';
    parent.append(this.el);
    this.el.addEventListener('click', e => {
      const b = (e.target as HTMLElement).closest('button'); if (!b) return;
      if (b.name === 'close') this.toggle(false);
      else if (b.name === 'tab') { this.tab = b.value as Recipe['kind']; this.render(); }
      else if (b.dataset.recipe) this.craft(RECIPES.find(r => r.id === b.dataset.recipe)!);
    });
  }

  get open() { return this.el.classList.contains('show'); }

  /** Show / hide the panel (frees the mouse and freezes the player while open). */
  toggle(show = !this.open) {
    this.el.classList.toggle('show', show);
    const P = this.host.player; P.uiOpen = show; P.keys.clear();
    if (show) { document.exitPointerLock?.(); this.render(); }
  }

  /** Whether the bag holds everything a recipe needs. */
  can(r: Recipe) { return r.in.every(i => bag(this.host.inv, i.id) >= i.n); }

  private craft(r: Recipe) {
    if (this.host.inv.craft(r)) this.host.loot(`Crafted: ${name(r.out.id)}${r.out.n > 1 ? ` x${r.out.n}` : ''}`, '#e8c26a');
    else this.host.toast(this.can(r) ? 'Your bag is full' : 'Missing ingredients', '#e0a060');
    this.render();
  }

  private render() {
    const inv = this.host.inv, wielded = (ITEMS as Record<string, { dmg?: number }>)[inv.equip?.weapon]?.dmg ?? 0;
    const rows = RECIPES.filter(r => r.kind === this.tab).map(r => {
      const ok = this.can(r), out = (ITEMS as Record<string, { dmg?: number }>)[r.out.id];
      // equipped items are not ingredients (Inventory.craft), so the count shown is the bag's
      const need = r.in.map(i => { const have = bag(inv, i.id); return `<span class="${have >= i.n ? 'ok' : 'miss'}">${name(i.id)} ${have}/${i.n}</span>`; }).join(' · ');
      const stat = out?.dmg ? ` <small class="${out.dmg >= wielded ? 'ok' : ''}">${weaponLine(r.out.id)}</small>` : '';
      return `<li class="${ok ? '' : 'locked'}"><div><b>${name(r.out.id)}</b>${r.out.n > 1 ? ` x${r.out.n}` : ''}${stat}<br><small>${need}</small><br><i>${r.note}</i></div>
        <button data-recipe="${r.id}" ${ok ? '' : 'disabled'}>${r.kind === 'weapon' ? 'Forge' : 'Craft'}</button></li>`;
    }).join('');
    const tabs = TABS.map(([k, n]) => `<button name="tab" value="${k}" class="${k === this.tab ? 'on' : ''}">${n}</button>`).join('');
    const hint = this.tab === 'weapon' ? 'Monster materials are forged into weapons. The stronger ones also take a trophy only a Warden drops.'
      : 'Monster drops and food combine into better food and charms.';
    this.el.innerHTML = `<h3>Crafting</h3><div class="tabs">${tabs}</div><ul>${rows}</ul><p class="hint">${hint} K or Esc to close.</p><button name="close">Close</button>`;
  }
}
