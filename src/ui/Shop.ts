/**
 * Market stall panel: talk (Interact) to a town's merchant to buy with mon, or sell monster materials and spare weapons for mon.
 * Author: Claude.
 *
 * Stock and prices: src/data/shops.ts. Money is Inventory.mon (saved with the bag).
 * Only what is in the bag can be sold: the weapon in hand (Inventory.equip) never is, and neither are the legendary
 * Warden blades.
 */
import { ITEMS } from '../data/items.js';
import { heardAs } from './Settings.js';
import { weaponLine } from '../data/weapons.js';
import { PRICES, BUNDLE, stockOf, SELL_COMMON, SELL_RARE, SELL_PER_DMG } from '../data/shops.js';

export interface ShopHost {
  inv: any; // player/Inventory.js: mon, add(id, n), take(id, n), count(id), slots, save()
  player: any; // player/Player.js: uiOpen, keys
  loot(text: string, color: string): void;
  toast(text: string, color?: string): void;
  /** The name of the key Interact is bound to (V unless rebound), for the hint. */
  keyName?(): string;
}

type Item = { name: string; type: string; rarity: string; desc?: string; dmg?: number };
const item = (id: string) => (ITEMS as Record<string, Item>)[id];
const sellPrice = (id: string) => {
  const it = item(id);
  if (it?.type === 'weapon') return Math.round((it.dmg ?? 0) * SELL_PER_DMG);
  return id === 'golden_koi' ? 600 : it?.rarity === 'rare' ? SELL_RARE : SELL_COMMON; // (a golden koi fetches a fortune)
};
/** Can this bag item go on the sell list: monster materials (not Spirit Orbs) and weapons short of legendary. */
const sellable = (id: string) => {
  const it = item(id);
  return it?.type === 'material' ? id !== 'spirit_orb' : it?.type === 'weapon' && it.rarity !== 'legendary';
};

export class Shop {
  private el: HTMLElement;
  private host: ShopHost;
  private town = '';
  private title = '';
  private tab: 'buy' | 'sell' = 'buy';
  private openedAt = 0;

  constructor(host: ShopHost, parent: HTMLElement = document.body) {
    this.host = host;
    this.el = document.createElement('div'); this.el.id = 'shop';
    parent.append(this.el);
    this.el.addEventListener('click', e => {
      const b = (e.target as HTMLElement).closest('button'); if (!b) return;
      if (b.name === 'close') this.close();
      else if (b.name === 'tab') { this.tab = b.value as 'buy' | 'sell'; this.render(); }
      else if (b.dataset.buy) this.buy(b.dataset.buy);
      else if (b.dataset.sell) this.sell(b.dataset.sell, b.dataset.all === '1');
    });
    addEventListener('keydown', e => { // Esc / Interact close (ignoring the press that opened the stall)
      if (this.open && (e.code === 'Escape' || e.code === heardAs('interact')) && performance.now() - this.openedAt > 250) { e.stopImmediatePropagation(); this.close(); }
    }, true);
  }

  get open() { return this.el.classList.contains('show'); }

  /** Open a town's stall. */
  show(townId: string, merchant: string) {
    this.town = townId; this.title = merchant; this.tab = 'buy'; this.openedAt = performance.now();
    this.el.classList.add('show');
    const P = this.host.player; P.uiOpen = true; P.keys.clear();
    document.exitPointerLock?.();
    try { this.render(); } catch (e) { // never leave the player stuck behind a broken panel
      console.error('Shop: could not show the stall', e); this.close(); this.host.toast('The merchant is not trading right now', '#e0a060');
    }
  }

  close() {
    if (!this.open) return;
    this.el.classList.remove('show');
    const P = this.host.player; P.uiOpen = false; P.keys.clear();
    (document.getElementById('view') as any)?.requestPointerLock?.()?.catch?.(() => {}); // back to mouse look (refused without a user gesture: click to look)
  }

  private buy(id: string) {
    const inv = this.host.inv, price = PRICES[id];
    if (inv.mon < price) { this.host.toast('Not enough mon', '#e0a060'); return; }
    if (!inv.add(id, BUNDLE[id] ?? 1)) { this.host.toast('Your bag is full', '#e0a060'); return; }
    inv.mon -= price; inv.save();
    this.host.loot(`Bought ${BUNDLE[id] ? `${BUNDLE[id]} ` : ''}${item(id).name} (-${price} mon)`, '#e8c26a');
    this.render();
  }

  /** How many of an item are in the bag (Inventory.count also counts what is equipped, which is never sold). */
  private inBag(id: string) {
    return (this.host.inv.slots as ({ id: string; n: number } | null)[]).reduce((n, s) => n + (s?.id === id ? s.n : 0), 0);
  }

  private sell(id: string, all: boolean) {
    const inv = this.host.inv, n = all ? this.inBag(id) : 1;
    if (!n || !sellable(id) || !inv.take(id, n)) return;
    const got = n * sellPrice(id); inv.mon += got; inv.save();
    this.host.loot(`Sold ${item(id).name}${n > 1 ? ` x${n}` : ''} (+${got} mon)`, '#e8c26a');
    this.render();
  }

  private render() {
    const inv = this.host.inv;
    let rows: string;
    if (this.tab === 'buy') {
      rows = stockOf(this.town).map(id => {
        const it = item(id), price = PRICES[id], ok = inv.mon >= price, have = inv.count(id);
        return `<li class="${ok ? '' : 'locked'}"><div><b>${it.name}${BUNDLE[id] ? ` x${BUNDLE[id]}` : ''}</b> <small>${have ? `(have ${have})` : ''}</small><br>${it.type === 'weapon' ? `<small>${weaponLine(id)}</small><br>` : ''}<i>${it.desc ?? ''}</i></div>
          <button data-buy="${id}" ${ok ? '' : 'disabled'}>${price.toLocaleString()} mon</button></li>`;
      }).join('');
    } else {
      const ids = [...new Set((inv.slots as ({ id: string } | null)[]).filter(s => s && sellable(s.id)).map(s => s!.id))];
      ids.sort((a, b) => Number(item(b).type === 'weapon') - Number(item(a).type === 'weapon')); // weapons first
      rows = ids.length ? ids.map(id => {
        const n = this.inBag(id), p = sellPrice(id), it = item(id);
        return `<li><div><b>${it.name}</b> <small>x${n}</small><br><i>${it.type === 'weapon' ? `${it.dmg} damage · ` : ''}${p.toLocaleString()} mon each</i></div>
          <span><button data-sell="${id}">Sell 1</button> ${n > 1 ? `<button data-sell="${id}" data-all="1">All (${(n * p).toLocaleString()})</button>` : ''}</span></li>`;
      }).join('') : '<li><i>You have no monster materials or spare weapons to sell.</i></li>';
    }
    this.el.innerHTML = `<h3>${this.title}</h3>
      <p class="purse">Your purse: <b>${inv.mon.toLocaleString()} mon</b></p>
      <div class="tabs"><button name="tab" value="buy" class="${this.tab === 'buy' ? 'on' : ''}">Buy</button><button name="tab" value="sell" class="${this.tab === 'sell' ? 'on' : ''}">Sell</button></div>
      <ul>${rows}</ul><p class="hint">Monsters drop mon. ${this.tab === 'sell' ? 'The weapon in your hand is not for sale. ' : ''}${this.host.keyName?.() ?? 'V'} or Esc to close.</p><button name="close">Close</button>`;
  }
}
