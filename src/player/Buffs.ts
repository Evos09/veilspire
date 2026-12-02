/**
 * Food buffs and the cold / heat of the wilds.
 * Author: Claude.
 *
 * Dishes (data/items.js `buff`, data/foods.ts) give timed buffs: warm (no cold damage), cool (no heat damage), stamina
 * (much faster stamina recovery), atk (+30% damage, player/Combat.js), speed (+25% run speed, player/Player.js), regen
 * (health mends slowly, also in a fight; not while the weather is hurting you).
 * Temperature (world/Climate.ts heat / cold): the Frostveil Peaks and anywhere above the snow line are freezing; the
 * Emberdeep Caldera, and the Mirage Dunes by day, are scorching. Out there without the right buff it gets to you over
 * BUILD s (sweating or shivering: a chip on the HUD, the screen's edges reddening or frosting, render/Post.ts); then you
 * lose a little health every couple of seconds (never below 10%), with a warning. It eases off EASE times as fast as it
 * came. Towns, stable hamlets and rooms are safe; a campfire keeps out the cold; in the heat, shade (a tree over you), a
 * wade or a swim (cool for SOAK_S s after), the night (the dunes cool down) or a cooling dish all help.
 */
export type BuffKind = 'warm' | 'cool' | 'stamina' | 'atk' | 'speed' | 'regen';
export const BUFF_INFO: Record<BuffKind, { name: string; color: string }> = {
  warm: { name: 'Warm', color: '#ff9a5a' }, cool: { name: 'Cool', color: '#7ad0ff' }, stamina: { name: 'Vigour', color: '#9ae07a' },
  atk: { name: 'Mighty', color: '#ff6a6a' }, speed: { name: 'Swift', color: '#e8e070' }, regen: { name: 'Mending', color: '#ff9ac0' },
};
const COLD_ALT = 330, TICK = 2, LOSS = 0.04; // m snow line; s between chills; share of max HP lost per tick
const REGEN = 0.01; // share of max HP a Mending dish restores per second
const BUILD = 25, EASE = 3, SOAK_S = 45; // s out in it before it hurts; how much faster it eases off; s a soaking keeps you cool

/** Where the player is (main.ts, every frame). */
export interface ExposureCtx {
  region: string; alt: number; day: number;
  /** a town, a stable hamlet, a room */ safe: boolean;
  /** by a campfire (world/Campfires.ts) */ warm?: boolean;
  /** how hot / cold the land is, 0..1 (world/Climate.ts); without them the region and height decide */ heat?: number; cold?: number;
  /** under a tree, out of the sun */ shade?: boolean;
  /** wading or swimming */ water?: boolean;
}

export class Buffs {
  /** Seconds left per buff. */
  left: Partial<Record<BuffKind, number>> = {};
  /** 'cold' / 'hot' / null: the weather is hurting you now. */
  exposure: 'cold' | 'hot' | null = null;
  /** What is getting to you ('cold' / 'hot'), and how far (0..1; at 1 it hurts: exposure). */
  feel: 'cold' | 'hot' | null = null; strain = 0;
  /** In the heat but kept cool by shade or water now. */
  relief: 'shade' | 'water' | null = null;
  /** Sitting by a campfire (world/Campfires.ts): the cold cannot reach you. */
  byFire = false;
  private tick = 0;
  private warnT = 0;
  private soak = 0;
  private warned = false;

  add(kind: BuffKind, secs: number) { this.left[kind] = Math.max(this.left[kind] ?? 0, secs); }
  has(kind: BuffKind) { return (this.left[kind] ?? 0) > 0; }
  /** Damage multiplier / run-speed multiplier / extra stamina regeneration per second. */
  get atkMul() { return this.has('atk') ? 1.3 : 1; }
  get speedMul() { return this.has('speed') ? 1.25 : 1; }
  get stamBonus() { return this.has('stamina') ? 20 : 0; }

  /**
   * Per frame: count buffs down and apply the cold / heat.
   * @returns a warning to show, or null
   */
  update(dt: number, P: any, ctx: ExposureCtx): string | null {
    this.byFire = !!ctx.warm;
    for (const k of Object.keys(this.left) as BuffKind[]) { const v = (this.left[k] ?? 0) - dt; if (v <= 0) delete this.left[k]; else this.left[k] = v; }
    const cold = (ctx.cold ?? (ctx.region === 'frost' || ctx.alt > COLD_ALT ? 1 : 0)) > 0.5;
    const hot = (ctx.heat ?? (ctx.region === 'caldera' || (ctx.region === 'dunes' && ctx.day > 0.5) ? 1 : 0)) > 0.5;
    this.soak = ctx.water ? SOAK_S : Math.max(0, this.soak - dt);
    this.relief = hot && !cold ? (ctx.water || this.soak > 0 ? 'water' : ctx.shade ? 'shade' : null) : null;
    const want = ctx.safe || P.dead ? null : cold && !this.has('warm') && !ctx.warm ? 'cold' : hot && !this.has('cool') && !this.relief ? 'hot' : null;
    if (want) { if (want !== this.feel) { this.feel = want; this.strain = 0; this.warned = false; } this.strain = Math.min(1, this.strain + dt / BUILD); }
    else { this.strain = Math.max(0, this.strain - dt * EASE / BUILD); if (!this.strain) this.feel = null; }
    this.exposure = want && this.strain >= 1 ? want : null;
    this.warnT = Math.max(0, this.warnT - dt);
    if (this.has('regen') && !this.exposure && !P.dead && P.hp < P.maxHp) P.hp = Math.min(P.maxHp, P.hp + P.maxHp * REGEN * dt);
    if (want && this.strain > 0.4 && !this.warned) { // (once as it starts to tell)
      this.warned = true; this.warnT = 20;
      return want === 'cold' ? 'You are shivering. Get to a fire or shelter, or eat something warming (a spicy pepper, ginger).'
        : 'The heat is getting to you. Find shade or water, wait for nightfall, or eat something cooling (frost mint, a cactus pear).';
    }
    if (!this.exposure) { this.tick = 0; return null; }
    if ((this.tick += dt) >= TICK) { this.tick = 0; P.hp = Math.max(Math.min(P.hp, P.maxHp * 0.1), P.hp - P.maxHp * LOSS); }
    if (this.warnT > 0) return null;
    this.warnT = 20;
    return this.exposure === 'cold' ? 'Freezing! Eat something warming (cook a spicy pepper or ginger) or get to shelter.' : 'Scorching heat! Eat something cooling (cook frost mint or a cactus pear) or get to shade.';
  }

  /** HUD chips: active buffs with minutes:seconds left, and how the heat or cold is treating you. */
  html() {
    const chips = (Object.entries(this.left) as [BuffKind, number][]).map(([k, s]) =>
      `<span style="border-color:${BUFF_INFO[k].color};color:${BUFF_INFO[k].color}">${BUFF_INFO[k].name} ${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}</span>`);
    if (this.byFire) chips.push('<span style="border-color:#ff9a5a;color:#ff9a5a">By the fire</span>');
    if (this.relief) chips.push(`<span style="border-color:#7ad0ff;color:#7ad0ff">${this.relief === 'shade' ? 'In the shade' : 'Cooled by the water'}</span>`);
    if (this.exposure) chips.push(`<span class="bad">${this.exposure === 'cold' ? 'Freezing' : 'Scorching'}</span>`);
    else if (this.feel && this.strain > 0.12) chips.push(`<span style="border-color:${this.feel === 'cold' ? '#9fd0ff' : '#ffb070'};color:${this.feel === 'cold' ? '#9fd0ff' : '#ffb070'}">${this.feel === 'cold' ? 'Shivering' : 'Sweating'}</span>`);
    return chips.join('');
  }
}
