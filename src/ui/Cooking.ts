/**
 * Cooking panel: at a cooking pot (world/Discovery.ts) put up to five ingredients from the bag in and cook them into
 * a dish (data/cooking.ts decides which). Dishes heal more than raw food and many give a buff (player/Buffs.ts).
 *  - left: the pot (click an ingredient to take it out), what it would make, and the ingredients in your bag
 *  - right: the recipe book. Every recipe of data/cooking.ts by page, with what it needs, how much of that you
 *    carry, and what it gives. A recipe you have not cooked yet shows its name greyed with a hint (the kinds of
 *    ingredient it takes, and its telling ingredient where two would read alike: data/cooking.ts HINT), a secret one
 *    only "???"; cooking a dish writes it into the book (Inventory.story.recipes,
 *    saved with the bag). Click a recipe you know and have the ingredients for: the pot is filled for you.
 * Cooking freely still works: any ingredients make something (a stew at worst, Dubious Food if you insist).
 * Author: Claude.
 */
import { ITEMS } from '../data/items.js';
import { heardAs } from './Settings.js';
import { cookPot, fits, needName, HINT, RECIPES, PAGES, POT_SIZE, type Recipe } from '../data/cooking.js';
import { KIND } from '../data/foods.js';
import { BUFF_INFO, type BuffKind } from '../player/Buffs.js';

export interface CookingHost {
  inv: any; // player/Inventory.js: slots, story, count(id), take(id, n), add(id, n), save()
  player: any; // player/Player.js: uiOpen, keys
  loot(text: string, color: string): void;
  toast(text: string, color?: string): void;
  /** A picture of an item as an image URL (ui/InventoryUI.js icon()). Without it the panel is text only. */
  icon?(id: string): string;
  /** The name of the key Interact is bound to (V unless rebound), for the hint. */
  keyName?(): string;
}
type Item = { id: string; name: string; type: string; rarity: string; heal?: number; desc?: string; effect?: BuffKind; tags?: string[]; ingredient?: boolean; buff?: { kind: BuffKind; secs: number }; base?: string };
const item = (id: string) => (ITEMS as Record<string, Item>)[id];
const clock = (secs: number) => `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`;
const KIND_ORDER = ['meat', 'fish', 'shellfish', 'egg', 'soy', 'grain', 'vegetable', 'mushroom', 'herb', 'spice', 'fruit', 'nut', 'sweet', 'seasoning'];
const kindRank = (it: Item) => { const k = KIND_ORDER.findIndex(t => it.tags?.includes(t)); return k < 0 ? 99 : k; };

export class Cooking {
  private el: HTMLElement;
  private host: CookingHost;
  private pot: string[] = [];
  private openedAt = 0;
  private onlyCan = false;
  private icons = new Map<string, string>();
  private iconT = 0;
  private bag: string[] = []; // ingredient ids in the bag, refreshed at each render

  constructor(host: CookingHost, parent: HTMLElement = document.body) {
    this.host = host;
    this.el = document.createElement('div'); this.el.id = 'cooking';
    parent.append(this.el);
    this.el.addEventListener('click', e => {
      const b = (e.target as HTMLElement).closest<HTMLElement>('button, li[data-fill]'); if (!b) return;
      const name = (b as HTMLButtonElement).name;
      if (name === 'close') this.close();
      else if (name === 'cook') this.cookNow();
      else if (name === 'clear') { this.pot = []; this.render(); }
      else if (name === 'can') { this.onlyCan = !this.onlyCan; this.render(); }
      else if (b.dataset.add) { if (this.pot.length < POT_SIZE && this.left(b.dataset.add) > 0) this.pot.push(b.dataset.add); this.render(); }
      else if (b.dataset.out != null) { this.pot.splice(+b.dataset.out, 1); this.render(); }
      else if (b.dataset.fill) this.fill(b.dataset.fill);
    });
    addEventListener('keydown', e => { // Interact / Esc close (not the press that opened it)
      if (this.open && (e.code === 'Escape' || e.code === heardAs('interact')) && performance.now() - this.openedAt > 250) { e.stopImmediatePropagation(); this.close(); }
    }, true);
  }

  get open() { return this.el.classList.contains('show'); }

  show() {
    this.pot = []; this.openedAt = performance.now();
    this.el.classList.add('show');
    const P = this.host.player; P.uiOpen = true; P.keys.clear(); document.exitPointerLock?.();
    try { this.render(); } catch (e) { // never leave the player stuck behind a broken panel
      console.error('Cooking: could not show the pot', e); this.close(); this.host.toast('The pot has gone cold', '#e0a060');
    }
  }
  close() {
    if (!this.open) return;
    this.el.classList.remove('show');
    const P = this.host.player; P.uiOpen = false; P.keys.clear();
    (document.getElementById('view') as any)?.requestPointerLock?.()?.catch?.(() => {});
  }

  // ---------------------------------------------------------------- the bag, the book
  /** How many of an item are in the bag (what is worn does not count: food is never worn). */
  private have(id: string) { return (this.host.inv.slots as ({ id: string; n: number } | null)[]).reduce((n, s) => n + (s?.id === id ? s.n : 0), 0); }
  /** How many are still in the bag, not counting those already in the pot. */
  private left(id: string) { return this.have(id) - this.pot.filter(p => p === id).length; }
  /** Ingredients in the bag, grouped by kind. */
  private ingredients() {
    const ids = [...new Set((this.host.inv.slots as ({ id: string } | null)[]).filter(s => s && item(s.id)?.ingredient).map(s => s!.id))];
    return ids.sort((a, b) => kindRank(item(a)) - kindRank(item(b)) || item(a).name.localeCompare(item(b).name));
  }
  /** Dishes cooked so far (their recipe ids). */
  private get cooked(): string[] { return (this.host.inv.story.recipes ??= []); }
  private knows(r: Recipe) { return !!r.known || this.cooked.includes(r.id); }

  /**
   * Ingredients from the bag that make a recipe, or null. Named ingredients first, then for each kind the plainest
   * thing that fits (commonest, no effect of its own, of one kind only: raw meat before a drumstick, which other
   * recipes ask for by name; then most in stock); checked against the pot's own rules, because a choice can turn the
   * dish into a more specific one (an eel in a sushi makes Unagi Don).
   */
  private choose(r: Recipe): string[] | null {
    const bag = this.bag, stock = new Map(bag.map(id => [id, this.have(id)]));
    const pts = (id: string) => ({ common: 0, fine: 1, rare: 2 }[item(id).rarity] ?? 0) * 400 + (item(id).effect ? 200 : 0) + ((item(id).tags?.length ?? 1) - 1) * 50 - Math.min(40, stock.get(id)!);
    const needs = [...r.needs].sort((a, b) => Number(a[0] === '@') - Number(b[0] === '@'));
    let tries = 0;
    const go = (k: number, pot: string[]): string[] | null => {
      if (k === needs.length) return cookPot(pot).recipe?.id === r.id ? pot : null;
      for (const id of bag.filter(i => fits(i, needs[k]) && stock.get(i)! > pot.filter(p => p === i).length).sort((a, b) => pts(a) - pts(b))) {
        if (++tries > 400) return null;
        const got = go(k + 1, [...pot, id]); if (got) return got;
      }
      return null;
    };
    return go(0, []);
  }
  private fill(id: string) {
    const r = RECIPES.find(q => q.id === id); if (!r || !this.knows(r)) return;
    this.bag = this.ingredients();
    const pot = this.choose(r);
    if (!pot) { this.host.toast(`You lack: ${r.needs.filter(n => !this.bag.some(i => fits(i, n))).map(needName).join(', ') || 'enough of the ingredients'}`, '#e0a060'); return; }
    this.pot = pot; this.render();
    this.el.querySelector('.potside')?.scrollIntoView?.({ block: 'nearest' });
  }

  private cookNow() {
    if (!this.pot.length) return;
    const inv = this.host.inv, made = cookPot(this.pot), dish = made.dish, used: Record<string, number> = {};
    for (const id of this.pot) used[id] = (used[id] ?? 0) + 1;
    if (!Object.entries(used).every(([id, n]) => this.have(id) >= n)) { this.host.toast('Missing ingredients', '#e0a060'); this.pot = []; this.render(); return; }
    for (const [id, n] of Object.entries(used)) inv.take(id, n);
    if (!inv.add(dish)) { for (const [id, n] of Object.entries(used)) inv.add(id, n); this.host.toast('Your bag is full', '#e0a060'); return; }
    this.host.loot(`Cooked: ${item(dish).name}`, dish === 'dubious_food' ? '#b0a080' : made.rich ? '#ffb840' : '#e8c26a');
    if (made.recipe && !this.knows(made.recipe)) { // into the book
      this.cooked.push(made.recipe.id);
      this.host.loot(`New recipe: ${item(made.recipe.id).name}`, '#9ad8ff');
    }
    inv.save();
    if (!Object.entries(used).every(([id, n]) => this.have(id) >= n)) this.pot = []; // (else the pot stays filled: Cook again makes another)
    this.render();
  }

  // ---------------------------------------------------------------- drawing
  private img(id: string, cls = '') { return this.host.icon ? `<img data-ic="${id}" class="${cls}" alt=""${this.icons.has(id) ? ` src="${this.icons.get(id)}"` : ''}>` : ''; }
  /** Icons are 3D renders (10-15 ms each on an Iris Xe, the read-back included): made three at a time so opening the
   *  book does not stall (eight at once held the first frame ~120 ms). */
  private pump() {
    clearTimeout(this.iconT);
    const todo = [...this.el.querySelectorAll<HTMLImageElement>('img[data-ic]:not([src])')]; if (!todo.length || !this.host.icon) return;
    for (const im of todo.slice(0, 3)) {
      const id = im.dataset.ic!;
      if (!this.icons.has(id)) { try { this.icons.set(id, this.host.icon(id)); } catch { this.icons.set(id, 'data:,'); } }
      for (const o of this.el.querySelectorAll<HTMLImageElement>(`img[data-ic="${id}"]`)) o.src = this.icons.get(id)!;
    }
    if (todo.length > 3) this.iconT = window.setTimeout(() => this.pump(), 30);
  }
  private gives(it: Item) {
    return `<span class="gives">+${it.heal} HP${it.buff ? ` · <b style="color:${BUFF_INFO[it.buff.kind].color}">${BUFF_INFO[it.buff.kind].name} ${clock(it.buff.secs)}</b>` : ''}</span>`;
  }
  private recipeRow(r: Recipe) {
    const it = item(r.id), bag = this.bag;
    if (!this.knows(r)) {
      return `<li class="unknown"><span class="q">?</span><div><b>${r.secret ? '???' : it.name}</b><br><i>${r.secret ? `A secret of the old cooks: ${r.needs.length} ingredients.` : `Hint: ${HINT[r.id]}`}</i></div></li>`;
    }
    const can = !!this.choose(r);
    const needs = r.needs.map(n => { const n1 = bag.filter(i => fits(i, n)).reduce((s, i) => s + this.have(i), 0); return `<span class="need ${n1 ? 'ok' : 'no'}">${needName(n)} <small>${n1}</small></span>`; }).join('');
    return `<li class="${can ? 'can' : 'cant'}" data-fill="${r.id}" title="${can ? 'Click to put the ingredients in the pot' : 'You do not have everything it takes'}">${this.img(r.id)}<div><b>${it.name}</b> ${this.gives(it)}<br>${needs}${r.only ? '<small class="note">nothing else</small>' : ''}</div></li>`;
  }

  private render() {
    const book = this.el.querySelector('.pages'), top = book?.scrollTop ?? 0;
    const bag = (this.bag = this.ingredients()), full = this.pot.length >= POT_SIZE;
    const tiles = bag.length ? bag.map(id => {
      const it = item(id), n = this.left(id);
      return `<button class="ing" data-add="${id}" ${n > 0 && !full ? '' : 'disabled'} title="${(it.desc ?? '').replace(/"/g, '&quot;')}">${this.img(id)}<b>${n}</b><span>${it.name}</span>
        <small>${(it.tags ?? []).map(t => KIND[t] ?? t).join(', ')}${it.effect ? ` · <em style="color:${BUFF_INFO[it.effect].color}">${BUFF_INFO[it.effect].name}</em>` : ''}</small></button>`;
    }).join('') : '<p class="none">No ingredients in your bag. Plants to gather grow all over the wilds, beasts leave meat, the water holds fish, and market stalls sell rice, salt, miso and tofu.</p>';
    const pot = Array.from({ length: POT_SIZE }, (_, i) => this.pot[i]
      ? `<button class="ing" data-out="${i}" title="Take out">${this.img(this.pot[i])}<span>${item(this.pot[i]).name}</span><small>take out</small></button>` : '<span class="ing empty"></span>').join('');
    const made = this.pot.length ? cookPot(this.pot) : null, res = made ? item(made.dish) : null;
    const notes: string[] = [];
    if (made?.recipe && !this.knows(made.recipe)) notes.push('<b class="new">A new recipe!</b>');
    if (made?.rich) notes.push('A rich pot: a Lavish helping.');
    if (made && made.dish === 'dubious_food') notes.push(this.pot.some(id => item(id).effect) ? 'Two different effects fight each other in a plain dish.' : 'That is not a meal.');
    else if (made?.lost.length) notes.push(made.lost.length > 1 && !res?.buff ? `${made.lost.map(e => BUFF_INFO[e as BuffKind].name).join(' and ')} cancel each other out.`
      : `${made.lost.map(e => BUFF_INFO[e as BuffKind].name).join(' and ')} does not carry into this dish.`);
    if (made?.carried) notes.push(`${BUFF_INFO[made.carried as BuffKind].name} carries into the dish.`);
    const raw = this.pot.reduce((s, id) => s + (item(id).heal ?? 0), 0); // (a few rich pots fall to a small dish: say so before the meat is spent)
    if (res && made!.dish !== 'dubious_food' && (res.heal ?? 0) < raw) notes.push(`Eaten raw these would restore ${raw} HP.`);
    const known = RECIPES.filter(r => this.knows(r)).length;
    const pages = PAGES.map(([page, title]) => {
      const rank = (h: string) => (h.startsWith('<li class="can"') ? 0 : h.startsWith('<li class="cant"') ? 1 : 2); // what you can cook first, the unknown last
      const rows = RECIPES.filter(r => r.page === page).map(r => this.recipeRow(r)).filter(h => !this.onlyCan || rank(h) === 0).sort((a, b) => rank(a) - rank(b));
      return rows.length ? `<h4>${title}</h4><ul>${rows.join('')}</ul>` : '';
    }).join('');
    this.el.innerHTML = `<div class="cols"><section class="potside">
        <h3>Cooking Pot</h3>
        <div class="pot">${pot}</div>
        <div class="makes">${res ? `${this.img(made!.dish, 'big')}<div>Makes <b>${res.name}</b> ${this.gives(res)}<br><i>${res.desc ?? ''}</i>${notes.length ? `<br><span class="notes">${notes.join(' ')}</span>` : ''}</div>`
    : '<div>Add up to five ingredients: follow a recipe from the book, or try your own. Extra or finer ingredients make a bigger helping.</div>'}</div>
        <p class="acts"><button name="cook" ${this.pot.length ? '' : 'disabled'}>Cook</button> <button name="clear" ${this.pot.length ? '' : 'disabled'}>Empty the pot</button></p>
        <div class="bag">${tiles}</div>
      </section><section class="book">
        <h3>Recipe Book <small>${known} / ${RECIPES.length}</small> <button name="can" class="${this.onlyCan ? 'on' : ''}">${this.onlyCan ? 'Showing: what I can cook' : 'Show only what I can cook'}</button></h3>
        <div class="pages">${pages || '<p class="none">Nothing you know can be cooked from this bag. Try the pot anyway.</p>'}</div>
      </section></div>
      <p class="hint">${this.host.keyName?.() ?? 'V'} or Esc to close. <button name="close">Close</button></p>`;
    const now = this.el.querySelector('.pages'); if (now) now.scrollTop = top;
    this.pump();
  }
}
