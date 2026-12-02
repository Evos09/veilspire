/**
 * Side quests: small requests from the townsfolk.
 * Author: Claude.
 *
 * Every townsperson (story/Story.js `folk*`) has a request to offer; a gold "!" floats over their head while it is
 * open, and a green "?" once you can hand it in. Talk to them (Interact) to hear it and accept or turn it down. Kinds:
 *   fetch    bring N of something from their region: monster drops or cooking ingredients
 *   fish     catch them a particular fish (world/Fishing.ts)
 *   hunt     slay N of a monster that has been troubling the roads (kills counted from Story.onKill)
 *   camp     clear an enemy camp: every guard down (world/Discovery.ts camps), then report back
 *   deliver  take a letter to someone in another town; they pay you when it arrives
 * Rewards: mon scaled by your level and how far out the town is, experience, and often something useful (rice balls,
 * food, gear from your level band). At most five requests at once. When one is done, that person has a new request
 * the next in-game day. Saved with the bag (Inventory.story.sq): the active list, how many are done, and a
 * generation per person so each new request is different.
 * The journal (J) lists them, the HUD shows the first three under the main objective, and requests with a place
 * (hunting grounds, camps, the letter's recipient) get markers on the maps.
 */
import { REGIONS, TOWNS } from '../data/world.js';
import { MOBS } from '../data/mobs.js';
import { ITEMS, RANDOM_GEAR, slug } from '../data/items.js';

type Kind = 'fetch' | 'fish' | 'hunt' | 'camp' | 'deliver';
export interface SideQuest {
  id: string; npc: string; npcName: string; town: string; kind: Kind;
  target: string; n: number; have: number; // item / mob / camp / npc id; how many; progress (hunt)
  title: string; text: string; p: [number, number] | null; toName?: string;
  reward: { mon: number; xp: number; item?: string; count?: number };
  ready?: boolean;
}
interface Npc { id: string; name: string; model: { position: { x: number; z: number }; add(o: any): unknown } }
export interface SideHost {
  inv: any; // story, level, mon, count / take / add / gainXp / save
  npcs: () => Npc[];
  camps: { id: string; x: number; z: number; region: string }[];
  campCleared(id: string): boolean;
  worldDay(): number; // in-game day number
  loot(text: string, color: string): void;
  banner(title: string, sub: string): void;
  levelUp(levels: number): void;
}

const MAX_ACTIVE = 5;
const hash = (s: string) => { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return (h >>> 0) / 4294967296; };
const pick = <T>(arr: T[], r: number) => arr[Math.floor(r * arr.length) % arr.length];
const TOWN_TIER: Record<string, number> = { emberhearth: 0, reedwick: 1, yugure: 1, momijidani: 2, kazehara: 2, tidewatch: 3, sahl: 3, hinomura: 3, rimeholt: 4, furuhashi: 4 };
const FISH_BY_TOWN: Record<string, string> = { tidewatch: 'sea_bream', reedwick: 'river_eel', rimeholt: 'ice_char' };
const INGREDIENTS = ['wild_mushroom', 'spicy_pepper', 'frost_mint', 'mountain_honey', 'mighty_bamboo', 'swift_radish'];
const WHY: Record<Kind, string[]> = {
  fetch: ['My mother swears by it for her remedies.', 'I promised the temple an offering.', 'The workshop has run out, and orders are waiting.', 'My brother bet me I could not get any. I cannot. You can.'],
  hunt: ['They trample the fields at dusk.', 'The carts will not go out while they roam.', 'One of them took my neighbour\'s goat. The goat is fine. The neighbour is not.', 'Too many of them this season. Something has stirred them up.'],
  camp: ['They rob every traveller on that road.', 'My cousin lost a whole cart to them.', 'The magistrate will not send men. Perhaps a ronin will go.'],
  deliver: ['I cannot leave the shop myself.', 'Please don\'t read it. It is... personal.', 'It is only a letter, but it matters to me.'],
  fish: ['Nothing tastes of home like it.', 'For my father\'s memorial meal.', 'The innkeeper will pay double for a fresh one, I am told.'],
};
const itemName = (id: string) => (ITEMS as Record<string, { name: string }>)[id]?.name ?? id;
const townAt = (x: number, z: number) => TOWNS.find(t => Math.hypot(x - t.p[0], z - t.p[1]) < t.r + 5);

export class SideQuests {
  private host: SideHost;
  private marks = new Map<string, { sprite: any; kind: string }>();
  private makeSprite: ((text: string, color: string) => any) | null = null;

  constructor(host: SideHost) {
    this.host = host;
    const S = this.st;
    S.active ??= []; S.done ??= 0; S.gen ??= {}; S.next ??= {};
    this.prune();
  }
  private get st() { return (this.host.inv.story.sq ??= {}); }

  /**
   * On load: drop saved requests the world can no longer satisfy since the bestiary was redrawn: a hunt for a monster
   * that is gone, or a fetch of something nothing drops any more (unless the bag already holds enough to hand in).
   * The giver then offers a fresh request, made from today's monsters and their drops.
   */
  private prune() {
    const S = this.st, mobs = MOBS as Record<string, { drops?: string[] }>, inv = this.host.inv;
    const dropped = new Set(Object.values(mobs).flatMap(m => (m.drops ?? []).map(d => slug(d))));
    const possible = (q: SideQuest) => q.kind === 'hunt' ? !!mobs[q.target]
      : q.kind === 'fetch' ? !!(ITEMS as Record<string, unknown>)[q.target] && (INGREDIENTS.includes(q.target) || dropped.has(q.target) || inv.count(q.target) >= q.n)
        : true;
    const keep = (S.active as SideQuest[]).filter(possible);
    if (keep.length !== S.active.length) { S.active = keep; inv.save(); }
  }
  get active(): SideQuest[] { return this.st.active; }
  get done(): number { return this.st.done; }

  /** The request this person offers now (null: none today, or you already have theirs). */
  offer(npc: Npc): SideQuest | null {
    const S = this.st;
    if (!npc.id.startsWith('folk') || this.active.some(q => q.npc === npc.id)) return null;
    if ((S.next[npc.id] ?? -1) > this.host.worldDay()) return null; // their next request comes tomorrow
    return this.make(npc, S.gen[npc.id] ?? 0);
  }

  /** Request number `gen` of this person (deterministic: the same every time you ask). */
  private make(npc: Npc, gen: number): SideQuest | null {
    const at = npc.model.position, town = townAt(at.x, at.z); if (!town) return null;
    const r = (k: number) => hash(`${npc.id}:${gen}:${k}`), tier = TOWN_TIER[town.id] ?? 1, lvl = this.host.inv.level;
    const region = REGIONS.find(g => g.id === town.region)!;
    const mobs = (region.mobs as [string, number][]).map(([id]) => id);
    let kind = pick<Kind>(['fetch', 'hunt', 'fetch', 'deliver', 'camp', 'fish', 'hunt'], r(1));
    if (kind === 'camp' && !this.host.camps.some(c => c.region === region.id)) kind = 'hunt';
    if (kind === 'fish' && !FISH_BY_TOWN[town.id] && r(9) < 0.5) kind = 'fetch';
    const reward: SideQuest['reward'] = { mon: Math.round((60 + 40 * tier + lvl * 8) * (0.8 + r(2) * 0.5)), xp: Math.round((30 + lvl * 10) * (1 + tier * 0.3)) };
    const roll = r(3);
    if (roll < 0.3) { reward.item = 'onigiri'; reward.count = 3; }
    else if (roll < 0.55) { reward.item = pick(['hearty_stew', 'herbal_salve', 'honey_cake', 'grilled_fish'], r(4)); reward.count = 2; }
    else if (roll < 0.7) { const band = [...RANDOM_GEAR].reverse().find(([m]) => lvl >= (m as number)) ?? RANDOM_GEAR[0]; reward.item = pick(band[1] as string[], r(5)); reward.count = 1; }
    const why = pick(WHY[kind], r(6)), base = { id: `${npc.id}:${gen}`, npc: npc.id, npcName: npc.name, town: town.id, kind, reward, have: 0 };
    if (kind === 'fetch') {
      const drops = mobs.flatMap(m => ((MOBS as Record<string, { drops?: string[] }>)[m]?.drops ?? []).map(d => slug(d)));
      const item = r(7) < 0.6 && drops.length ? pick(drops, r(8)) : pick(INGREDIENTS, r(8)), n = 3 + Math.floor(r(10) * 4);
      return { ...base, target: item, n, title: `${npc.name}'s request`, text: `Bring ${n} ${itemName(item)} to ${npc.name} in ${town.name}. "${why}"`, p: null };
    }
    if (kind === 'fish') {
      const fish = FISH_BY_TOWN[town.id] ?? 'river_fish', n = fish === 'river_fish' ? 3 : 1;
      return { ...base, target: fish, n, title: `A fish for ${npc.name}`, text: `Catch ${n > 1 ? `${n} ${itemName(fish)}` : `a ${itemName(fish)}`} for ${npc.name} in ${town.name}. "${why}"`, p: null };
    }
    if (kind === 'hunt') {
      const mob = pick(mobs, r(7)), n = 3 + Math.floor(r(8) * 4), M = (MOBS as Record<string, { name: string }>)[mob];
      return { ...base, target: mob, n, title: 'Trouble on the roads', text: `Slay ${n} ${M.name} around ${region.name} for ${npc.name} of ${town.name}. "${why}"`, p: region.c as [number, number] };
    }
    if (kind === 'camp') {
      const c = pick(this.host.camps.filter(q => q.region === region.id), r(7));
      return { ...base, target: c.id, n: 1, title: `The camp in ${region.name}`, text: `Clear the monster camp in ${region.name}, then tell ${npc.name} in ${town.name}. "${why}"`, p: [c.x, c.z] };
    }
    const others = this.host.npcs().filter(o => o.id.startsWith('folk') && townAt(o.model.position.x, o.model.position.z)?.id !== town.id);
    const to = pick(others, r(7)), toTown = townAt(to.model.position.x, to.model.position.z)!;
    reward.mon = Math.round(reward.mon * 1.4);
    return { ...base, target: to.id, n: 1, toName: to.name, title: `A letter for ${to.name}`, text: `Take ${npc.name}'s letter to ${to.name} in ${toTown.name}. "${why}"`, p: [to.model.position.x, to.model.position.z] };
  }

  /** Take on a request; returns why not, or null. */
  accept(q: SideQuest): string | null {
    if (this.active.length >= MAX_ACTIVE) return `You already carry ${MAX_ACTIVE} requests. Finish one first.`;
    this.active.push(q); this.host.inv.save(); this.refresh();
    return null;
  }

  /** How far along a request is (fetch / fish: what is in the bag). */
  progress(q: SideQuest) { return q.kind === 'fetch' || q.kind === 'fish' ? Math.min(q.n, this.host.inv.count(q.target)) : q.have; }
  /** Ready to hand in (to the giver; a letter to its recipient). */
  canFinish(q: SideQuest) { return q.kind === 'deliver' ? true : q.kind === 'camp' ? !!q.ready : this.progress(q) >= q.n; }
  /** A request you can hand in to this person now. */
  handIn(npcId: string) { return this.active.find(q => (q.kind === 'deliver' ? q.target === npcId : q.npc === npcId && this.canFinish(q))) ?? null; }
  /** This person's request you have taken (not yet done). */
  pending(npcId: string) { return this.active.find(q => q.npc === npcId) ?? null; }

  /** Hand in: take the items, pay, schedule their next request. */
  finish(q: SideQuest) {
    const inv = this.host.inv, S = this.st;
    if ((q.kind === 'fetch' || q.kind === 'fish') && !inv.take(q.target, q.n)) return false;
    S.active = this.active.filter(x => x.id !== q.id); S.done++;
    S.gen[q.npc] = (S.gen[q.npc] ?? 0) + 1; S.next[q.npc] = this.host.worldDay() + 1;
    inv.mon += q.reward.mon; this.host.loot(`+${q.reward.mon} mon`, '#e8c26a');
    const lv = inv.gainXp(q.reward.xp); this.host.loot(`+${q.reward.xp} XP`, '#9ad86a');
    if (q.reward.item && inv.add(q.reward.item, q.reward.count ?? 1)) this.host.loot(`Received: ${(q.reward.count ?? 1) > 1 ? `${q.reward.count} ` : ''}${itemName(q.reward.item)}`, '#6ad08a');
    inv.save();
    this.host.banner('Request complete', `${q.title} · ${S.done} request${S.done === 1 ? '' : 's'} done`);
    if (lv) this.host.levelUp(lv);
    this.refresh();
    return true;
  }
  /** Give up a request (journal). */
  abandon(q: SideQuest) { this.st.active = this.active.filter(x => x.id !== q.id); this.host.inv.save(); this.refresh(); }

  /** A monster died: count it for hunts, check camps. */
  onKill(mob: { def: { id: string } }) {
    let changed = false;
    for (const q of this.active) {
      if (q.kind === 'hunt' && q.target === mob.def.id && q.have < q.n) { q.have++; changed = true; if (q.have >= q.n) this.host.loot(`${q.title}: done! Return to ${q.npcName}`, '#ffd24a'); }
      if (q.kind === 'camp' && !q.ready && this.host.campCleared(q.target)) { q.ready = true; changed = true; this.host.loot(`Camp cleared! Tell ${q.npcName}`, '#ffd24a'); }
    }
    if (changed) { this.host.inv.save(); this.refresh(); }
  }

  /** One line per request, for the HUD (first three) and the journal (all). */
  lines(max = 3) {
    return this.active.slice(0, max).map(q => {
      const ok = q.kind !== 'deliver' && this.canFinish(q);
      const prog = q.kind === 'deliver' ? `deliver to ${q.toName}` : q.kind === 'camp' ? (q.ready ? 'cleared' : 'clear the camp') : `${this.progress(q)}/${q.n}`;
      return { q, ok, prog: ok ? `${prog} · return to ${q.npcName}` : prog };
    });
  }

  /** "!" / "?" markers over the townsfolk; call after changes (and every few seconds, for bag changes). */
  refresh(makeSprite?: (text: string, color: string) => any) {
    if (makeSprite) this.makeSprite = makeSprite;
    if (!this.makeSprite) return;
    for (const n of this.host.npcs()) {
      if (!n.id.startsWith('folk')) continue;
      const kind = this.handIn(n.id) ? '?' : this.offer(n) ? '!' : '';
      let m = this.marks.get(n.id);
      if (!m) { m = { sprite: null, kind: '' }; this.marks.set(n.id, m); }
      if (m.kind === kind) continue;
      m.sprite?.removeFromParent(); m.sprite = null; m.kind = kind;
      if (kind) { m.sprite = this.makeSprite(kind, kind === '?' ? '#8ae07a' : '#ffd24a'); n.model.add(m.sprite); }
    }
  }
}
