/**
 * One key for whatever is in reach (Interact: V, and F, the old talk and pick-up key, as well; ui/Settings.ts).
 * Author: Claude.
 *
 * Every system with something to use near the player is a Source: it names the nearest thing of its own that can be used
 * now (loot on the ground, a plant, a person, a door, a chest or a pot or a fire, the water to fish in, a horse). Each
 * frame the arbiter picks one: what he faces and is nearest (a thing behind him counts as half as near again as one in
 * front; the one already chosen keeps the prompt unless another is clearly better, so it does not flicker between two),
 * and shows the one prompt for it, the key as it is bound now. The key uses that one. With nothing in reach the key does
 * what main.ts gives it to do then: in the saddle a vault off the horse or a pat, on foot the rune (player/Runes.ts).
 * Before, each system had its own prompt and its own handler for F, the rune sat on V by itself, and a V pressed at a
 * dropped sword or a villager only said "Lodestone: aim at something iron".
 * Nothing is allocated per frame: a source fills in one Target of its own each time it is asked.
 */

/** Something to use, as a source fills it in: where it is, how far (m, level), what the prompt says, and the deed. */
export interface Target {
  d: number; x: number; z: number;
  /** The prompt after the key (HTML: a name may be coloured). */
  label: string;
  act(): void;
  /** The key let go (the loot gathers while it is held). */
  release?(): void;
}
/** A system with things to use. */
export interface Source {
  /** The nearest thing it offers now, or null (asked once a frame while the player can act). */
  target(): Target | null;
  /** m added to its distance when choosing (a horse waits behind loot and people at the same distance). */
  bias?: number;
}
export interface InteractHost {
  player: { pos: { x: number; z: number }; facing: number; uiOpen: boolean; typing: boolean; dead: boolean };
  /** False while nothing may be used (the title, a conversation, the line out fishing). */
  canAct(): boolean;
  /** The key as bound now, for the prompt ("V"). */
  keyName(): string;
  /** With nothing in reach: true if the key did something (the rune, a vault). */
  fallback(): boolean;
}

const KEEP = 0.85; // the chosen one's score is taken as this much of itself: another must be clearly better to take the prompt

export class Interact {
  /** What the key uses now, or null. */
  current: Target | null = null;
  private sources: Source[] = [];
  private held: Target | null = null;
  private el: HTMLElement;
  private html = '';

  constructor(private host: InteractHost) {
    this.el = document.getElementById('actPrompt') ?? document.body.appendChild(Object.assign(document.createElement('div'), { id: 'actPrompt' }));
  }
  /** Add a system with things to use. */
  add(s: Source) { this.sources.push(s); }

  /** Once a frame, after the sources have moved: choose, and show its prompt. */
  update() {
    const H = this.host, P = H.player, fx = Math.sin(P.facing), fz = Math.cos(P.facing);
    let best: Target | null = null, bs = Infinity;
    if (!P.uiOpen && !P.typing && !P.dead && H.canAct()) for (const s of this.sources) {
      const t = s.target(); if (!t) continue;
      const dx = t.x - P.pos.x, dz = t.z - P.pos.z, l = Math.hypot(dx, dz);
      const front = l > 0.05 ? (dx * fx + dz * fz) / l : 1; // 1 ahead, -1 behind
      let sc = (t.d + (s.bias ?? 0)) * (1.25 - 0.25 * front);
      if (t === this.current) sc *= KEEP;
      if (sc < bs) { bs = sc; best = t; }
    }
    this.current = best;
    const html = best ? `<kbd>${H.keyName()}</kbd>${best.label}` : '';
    if (html !== this.html) { this.html = html; this.el.innerHTML = html; this.el.style.display = html ? 'block' : 'none'; }
  }

  /** The key went down: use what is chosen, else the fallback. True if it did something. */
  press(): boolean {
    this.update(); // (what is in reach this instant: a frame may not have run since the last move)
    const t = this.current;
    if (t) { t.act(); this.held = t; return true; }
    return this.host.fallback();
  }
  /** The key came up (or the window lost focus). */
  release() { this.held?.release?.(); this.held = null; }
}
