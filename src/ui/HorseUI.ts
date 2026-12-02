/**
 * Your horses: naming and the stable register.
 * Author: Claude.
 *  - name(): a small panel asks for a name the first time a horse becomes yours (tamed, or ridden from a stable),
 *    with a few suggestions; Enter or OK confirms. Names can be changed at any stable.
 *  - stable(): talking to a stablehand lists every horse you own with its bond hearts; "Bring out" makes it the horse
 *    you call (H) and stands it, rested, beside that stable; "Rename" renames it.
 * The horses and their names / bond are saved by main.ts (localStorage `veil.horses`).
 */
import type { Horse } from '../world/Horse.js';

const SUGGEST = ['Kaze', 'Hayate', 'Kuri', 'Tsuki', 'Yuki', 'Hoshi', 'Sora', 'Akane', 'Kage', 'Ume', 'Raiden', 'Momo'];
const esc = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

export interface HorseUIHost {
  player: any; // uiOpen, keys
  horses: () => Horse[];
  current: () => Horse | null;
  /** Make `h` the horse you call and stand it at the stable `id`. */
  bringOut(h: Horse, stableId: string): void;
  save(): void;
  toast(text: string, color?: string): void;
}

export class HorseUI {
  private el: HTMLElement;
  private spurHud: HTMLElement;
  private host: HorseUIHost;

  constructor(host: HorseUIHost) {
    this.host = host;
    this.el = document.createElement('div'); this.el.id = 'horsePanel'; document.body.append(this.el);
    this.el.addEventListener('keydown', e => { e.stopPropagation(); if (e.key === 'Enter') (this.el.querySelector('button[name=ok]') as HTMLButtonElement | null)?.click(); if (e.key === 'Escape') this.close(); });

    // Section 3.3.2: 5 HUD spur icons displayed when mounted
    this.spurHud = document.createElement('div');
    this.spurHud.id = 'horseSpurHud';
    Object.assign(this.spurHud.style, {
      position: 'fixed',
      bottom: '68px',
      left: '50%',
      transform: 'translateX(-50%)',
      display: 'none',
      alignItems: 'center',
      gap: '8px',
      padding: '6px 14px',
      borderRadius: '18px',
      background: 'rgba(16, 14, 24, 0.72)',
      border: '1px solid rgba(216, 192, 136, 0.45)',
      color: '#f2e8d0',
      fontFamily: 'serif',
      fontSize: '14px',
      pointerEvents: 'none',
      zIndex: '20',
    });
    document.body.append(this.spurHud);
  }

  /**
   * Update the 5 HUD spur icons while riding (Section 3.3.2).
   */
  updateHUD(mountedHorse: Horse | null) {
    if (!mountedHorse) {
      if (this.spurHud.style.display !== 'none') this.spurHud.style.display = 'none';
      return;
    }
    this.spurHud.style.display = 'flex';
    const maxSpurs = 5;
    const activeSpurs = Math.min(maxSpurs, Math.max(0, mountedHorse.spurs));
    const icons: string[] = [];
    for (let i = 0; i < maxSpurs; i++) {
      const lit = i < activeSpurs;
      icons.push(
        `<span style="display:inline-block;width:16px;height:16px;line-height:16px;text-align:center;border-radius:50%;background:${lit ? '#f6c84c' : 'rgba(255,255,255,0.14)'};color:${lit ? '#1c1610' : '#777'};font-weight:bold;box-shadow:${lit ? '0 0 8px #f6c84c' : 'none'}">✦</span>`
      );
    }
    const gaitNames = ['Stand', 'Walk', 'Trot', 'Canter', 'Gallop'];
    const gLabel = mountedHorse.gait < 0 ? 'Back' : (gaitNames[mountedHorse.gait] || 'Gallop');
    this.spurHud.innerHTML = `<span style="opacity:0.85;margin-right:4px">${esc(mountedHorse.name ?? 'Steed')} (${gLabel})</span>${icons.join('')}<span style="opacity:0.75;margin-left:6px;font-size:12px">Bond ${mountedHorse.bondScore}%</span>`;
  }

  get open() { return this.el.classList.contains('show'); }
  private show(html: string) {
    this.el.innerHTML = html; this.el.classList.add('show');
    const P = this.host.player; P.uiOpen = true; P.keys.clear(); document.exitPointerLock?.();
  }
  close() {
    this.el.classList.remove('show'); this.host.player.uiOpen = false;
    (document.getElementById('view') as any)?.requestPointerLock?.()?.catch?.(() => {});
  }

  /** Ask for a name for `h`. */
  name(h: Horse) {
    const pick = SUGGEST.filter(n => !this.host.horses().some(o => o.name === n)).sort(() => Math.random() - 0.5).slice(0, 4);
    this.show(`<h3>Name your horse</h3><p>${h.name ? `Currently <b>${esc(h.name)}</b>.` : 'This horse is yours now. What will you call it?'}</p>
      <input maxlength="16" value="${esc(h.name ?? pick[0])}" spellcheck="false"/>
      <div class="sug">${pick.map(n => `<button name="sug" value="${n}">${n}</button>`).join('')}</div>
      <div class="row"><button name="ok">OK</button></div>`);
    const input = this.el.querySelector('input')!; input.focus(); input.select();
    this.el.onclick = e => {
      const b = (e.target as HTMLElement).closest('button'); if (!b) return;
      if (b.name === 'sug') { input.value = b.value; input.focus(); return; }
      if (b.name === 'ok') {
        const n = input.value.trim().slice(0, 16) || pick[0];
        h.name = n; h.owned = true; this.host.save(); this.close();
        this.host.toast(`${n} ${h.hearts}: ride it and pat it (F while riding) to grow your bond`, '#ff9ab0');
      }
    };
  }

  /** The stable register for stable `id`. */
  stable(id: string, name: string) {
    const mine = this.host.horses().filter(h => h.owned), cur = this.host.current();
    const rows = mine.map((h, i) => `<li${h === cur ? ' class="cur"' : ''}><b>${esc(h.name ?? 'Unnamed')}</b> <span class="hearts">${h.hearts}</span>${h === cur ? ' <em>(comes when you whistle)</em>' : ''}
      <span class="btns"><button name="out" value="${i}">Bring out</button> <button name="rename" value="${i}">Rename</button></span></li>`).join('');
    this.show(`<h3>${esc(name)}</h3><p>"Which horse will you take today?"</p><ul>${rows || '<li class="dim">You have no horses yet. Tame a wild one, or ride one of ours.</li>'}</ul>
      <div class="row"><button name="close">Close</button></div>`);
    this.el.onclick = e => {
      const b = (e.target as HTMLElement).closest('button'); if (!b) return;
      if (b.name === 'close') this.close();
      else if (b.name === 'out') { const h = mine[+b.value]; this.close(); this.host.bringOut(h, id); }
      else if (b.name === 'rename') this.name(mine[+b.value]);
    };
  }
}
