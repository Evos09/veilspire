import * as THREE from 'three';
import { makeWanderer, animateWanderer } from '../player/Player.js';
import { TOWNS, SPAWN } from '../data/world.js';
import { MERCHANTS, STALL } from '../data/shops.js';
import { MOBS } from '../data/mobs.js';
import { ITEMS } from '../data/items.js';
import { PROLOGUE, GENERALS, HAYAME, WARDEN_ORDER } from '../data/story.js';
import { asset } from '../world/Assets.js';
import { attach } from '../world/MobLOD.js';
import { updateCharacterLOD } from '../render/CharacterLOD.js';
import { Routines } from './Routines.js';

const NPC_RANGE = 70, OUTLINE_RANGE = 14, TALK_R = 3.6; // m: townsfolk drawn within NPC_RANGE, with cel outlines within OUTLINE_RANGE; talked to within TALK_R
import { DialogueUI } from '../ui/Dialogue.tsx';
import { TREES, entryNode, linesOf, choicesOf, applySet, fill } from './DialogueTree.ts';

// Runs "The Last Oath": prologue, Master Hayame and the townsfolk (Interact to talk: world/Interact.ts), the quest chain,
// the objective tracker and the memories released when each Warden falls.
// Conversations are JSON dialogue trees (src/data/dialogues, story/DialogueTree.ts) shown by ui/Dialogue.tsx;
// choices set quest flags through onChoice() (saved with the story as story.flags). Roadmap step 9.
//   step 0 talk to Hayame · 1 slay 5 creatures · 2 report back · 3 free the Wardens (9), chapter by chapter (story/Chapters.ts)
//   4 hear the confession · 5 free the Shogun · 6 report back · 7 epilogue (free roam); 4-7 are chapters 10-12 too, which
//   follow these steps (Oathbreaker at Taku's forge, Ren at the Spire gate at dusk, the epilogue)
const $ = id => document.getElementById(id);

const RUMOURS = [
  'They say the Grovekeeper was a general once. My grandfather served under him. He never talked about it.',
  'Colour went out of my cousin\'s rice field last spring. Just grey, like ash. Nothing grows there now.',
  'Masked ronin were seen on the south road. The Hollow Choir, they call themselves. Keep your hand near your sword.',
  'The Spire rings like a bell at dusk sometimes. My mother says it is the Shogun, still counting the hours.',
  'Old Hayame used to teach the Shogun himself. Now she teaches the likes of you. Times change.',
  'If you go to the Marches, don\'t trust anything that looks like a log.',
  'A good onigiri is worth more than a good sword. Well. Almost.',
  'The Lantern Coast glows at night. Pretty, until something glowing bites you.',
  'Up in the ruins there are machines that still keep time for a lord who is gone.',
  'My brother went to the Caldera to find the forge of the smith-general. He came back with no eyebrows and a very good knife.',
  'Snow never melts around the Frost Wall. Some say it is the general\'s grief, frozen.',
  'In the Dunes they pay in gold and lie in silver. Count your coins twice in Sahl.',
];
// townsfolk names. The story's cast (data/chapters.ts people, docs/STORY.md) have names of their own, so none of these is one
const NAMES = ['Farmer Jirō', 'Weaver Kiku', 'Porter Daisuke', 'Old Fumi', 'Woodcutter Tetsu', 'Peddler Ume', 'Washerwoman Chiyo', 'Carpenter Masa', 'Herbalist Rin', 'Charcoal-burner Gorō'];
const OLD_NAMES = ['Old Genta', 'Fisherwoman Aki', 'Tea-seller Mao', 'Farmer Jirō', 'Innkeeper Sumi', 'Monk Ekō', 'Blacksmith Taku', 'Courier Nori', 'Potter Hina', 'Ferryman Isao']; // (before the chapters: saved requests still say them)

function tag(text, color) {
  const c = document.createElement('canvas'); c.width = 512; c.height = 96;
  const g = c.getContext('2d'); g.font = 'bold 40px Georgia, serif'; g.textAlign = 'center';
  g.lineWidth = 7; g.strokeStyle = 'rgba(0,0,0,.7)'; g.strokeText(text, 256, 62); g.fillStyle = color; g.fillText(text, 256, 62);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, depthWrite: false, transparent: true }));
  s.scale.set(2.6, 0.5, 1); s.position.y = 2.35; return s;
}

export class Story {
  /** @param {object} o scene, land, player, inv, hud, getName, and keyName: the Interact key's label (it follows the bindings, ui/Settings.ts) */
  constructor({ scene, land, player, inv, hud, getName, keyName = () => 'V' }) {
    Object.assign(this, { scene, land, player, inv, hud, getName, keyName });
    this.st = inv.story; this.npcs = []; this.near = null;
    this.tgt = { d: 0, x: 0, z: 0, label: '', act: () => { if (this.near) this.talk(this.near); } }; // (what world/Interact.ts is offered: filled in)
    this.st.flags ??= {}; // quest flags set by dialogue choices (older saves have none)
    this.ui = new DialogueUI();
    // Master Hayame stands in Emberhearth's plaza, beside the pagoda
    const [sx, sz] = SPAWN.p;
    this.addNpc('hayame', HAYAME.name, sx + 9, sz - 13, makeWanderer('#7a7a82', { weapon: null, head: null, body: 'travel_robe' }, { model: 'hayame', hair: '#d8d8d8', hakama: '#3a3a44', skin: '#c8a080' }), '#ffd88a', null, 'hayame');
    // townsfolk with rumours
    let k = 0;
    const cloaks = ['#5a3a2a', '#2a4a5a', '#6a5a3a', '#3a5a3a', '#6a2a2a', '#4a3a5a'];
    for (const t of TOWNS) for (let i = 0; i < 4; i++, k++) {
      let a = (i / 4) * Math.PI * 2 + 0.6 + t.p[0], d = 16 + (k % 3) * 5, x = t.p[0] + Math.cos(a) * d, z = t.p[1] + Math.sin(a) * d;
      if (Math.hypot(x - sx - 9, z - sz + 13) < 9) { a += 1.2; x = t.p[0] + Math.cos(a) * d; z = t.p[1] + Math.sin(a) * d; } // keep clear of Hayame
      const kind = ['farmer', 'merchant', 'monk', 'fisher'][k % 4];
      const model = makeWanderer(cloaks[k % cloaks.length], { weapon: null, head: null, body: 'travel_robe' }, { model: kind });
      this.addNpc(`folk${k}`, NAMES[k % NAMES.length], x, z, model, '#e8f0ff', RUMOURS[k % RUMOURS.length], kind);
    }
    if (!this.st.namesV) { // requests saved before the townsfolk were renamed: say the new names
      const re = (id, t) => { const k = +String(id).slice(4); return String(id).startsWith('folk') && t ? t.replaceAll(OLD_NAMES[k % 10], NAMES[k % 10]) : t; };
      for (const q of this.st.sq?.active ?? []) {
        for (const id of [q.npc, q.kind === 'deliver' ? q.target : null]) { if (!id) continue; q.title = re(id, q.title); q.text = re(id, q.text); }
        q.npcName = re(q.npc, q.npcName); if (q.toName) q.toName = re(q.target, q.toName);
      }
      this.st.namesV = 1;
    }
    // a merchant at every town's market stall (data/shops.ts STALL); talking opens the shop (ui/Shop.ts via onShop)
    for (const [i, t] of TOWNS.entries()) {
      const a = STALL.angle, d = STALL.r - 2.6, x = t.p[0] + Math.cos(a) * d, z = t.p[1] + Math.sin(a) * d;
      const model = makeWanderer('#2a3a6a', { weapon: null, head: 'straw_kasa', body: 'travel_robe' }, { model: 'merchant' });
      model.rotation.y = Math.atan2(t.p[0] - x, t.p[1] - z) - Math.PI / 2; // facing the plaza
      this.addNpc(`shop:${t.id ?? i}`, MERCHANTS[t.id] ?? 'Merchant', x, z, model, '#ffd24a', null, 'merchant');
    }
    this.onShop = () => {}; this.onStable = () => {};
    addEventListener('keydown', e => {
      if (this.player.typing || e.repeat) return;
      if (this.dialog) { if (this.ui.handleKey(e) || this.ui.awaitingChoice) { e.preventDefault(); e.stopImmediatePropagation(); } } // choosing: keys are for the menu
    }, true); // (talking begins with Interact: offer())
    addEventListener('mousedown', () => { if (this.dialog && !this.ui.awaitingChoice && this.player.locked) this.advance(); });
  }
  /**
   * Daily routines (story/Routines.ts): townsfolk walk to work, stroll, eat on the plaza and go home at night;
   * merchants close their stalls. Call once the town doors exist.
   * @param {{ doors: object[], colliders: object, hour: () => number }} w
   */
  startRoutines({ doors, colliders, hour }) { this.routines = new Routines(this.npcs, TOWNS, doors, this.land, colliders); this.hour = hour; }
  /** True while a conversation is on screen. */
  get dialog() { return this.ui.open; }
  /**
   * The person in reach as something for Interact to choose (world/Interact.ts), "Talk to Weaver Kiku"; null if nobody.
   * Filled in, not made: the label is rebuilt only when the person or their mark changes.
   */
  offer() {
    const n = this.near; if (!n || this.dialog) return null;
    const T = this.tgt, m = n.model.position, P = this.player.pos;
    T.d = Math.hypot(m.x - P.x, m.z - P.z); T.x = m.x; T.z = m.z;
    if (this.tgtFor !== n || this.tgtMark !== n.quest) { this.tgtFor = n; this.tgtMark = n.quest; T.label = `${n.id.startsWith('shop:') ? 'Trade with' : 'Talk to'} ${n.name}${n.quest ?? ''}`; }
    return T;
  }
  addNpc(id, name, x, z, model, color, line, portrait = null) {
    model.position.set(x, this.land.heightAt(x, z), z); model.userData.feetIK = true; // (feet on the ground: player/Player.js feetIK, near the camera)
    model.add(tag(name, color)); this.scene.add(model);
    this.npcs.push({ id, name, model, line, portrait, phase: Math.random() * 10 });
  }

  // ---------------------------------------------------------------- dialogue
  // A linear conversation (kept for existing callers, e.g. the Warden souls): one page, no choices.
  say(speaker, lines, done, portrait = null) {
    const name = this.getName();
    this.begin();
    this.ui.show({ speaker, portrait, lines: lines.map(l => l.replaceAll('{name}', name)), choices: [] }, () => this.end(done));
  }
  advance() { this.ui.advance(); }
  begin() { this.player.uiOpen = true; this.player.keys.clear(); }
  end(done) {
    this.player.uiOpen = false;
    if (this.talking) { this.talking.model.userData.talking = false; this.talking = null; }
    done?.();
  }
  /**
   * Evaluation context for dialogue trees; step / kills / at are read live because effects change them mid-conversation.
   * `at` is the step of the tree's chapter (story/Chapters.ts), for the chapter people's entry rules.
   */
  context(vars = {}, tree = null) {
    const S = this.st, inv = this.inv, getName = this.getName, self = this;
    return { get step() { return S.step; }, get at() { return self.chapters?.at(tree); }, flags: S.flags, has: id => inv.has(id), vars: { name: getName(), get kills() { return S.kills; }, ...vars } };
  }
  /** Start tree `id` at `node` (or its entry node); false if the tree or a matching entry is missing. */
  runTree(id, vars = {}, node = null) {
    const tree = TREES[id], ctx = this.context(vars, id), start = tree && (node && tree.nodes[node] ? node : entryNode(tree, ctx));
    if (!start) { console.error(`dialogue "${id}": ${tree ? 'no entry matches' : 'tree not found'} (falling back to a plain line)`); return false; }
    this.begin(); this.runNode(tree, start, ctx);
    return true;
  }
  runNode(tree, id, ctx) {
    const n = tree.nodes[id];
    if (!n) { console.error(`dialogue "${tree.id}": missing node "${id}"`); return this.end(); }
    const lines = [...linesOf(n, ctx), ...(n.insert ? this.insertLines(n.insert) : [])], choices = choicesOf(n, ctx);
    const key = fill(tree.portrait ?? '', ctx), portrait = key && !key.includes('{') ? `assets/portraits/${key}.png` : null;
    this.ui.show({ speaker: fill(n.speaker ?? tree.speaker, ctx), portrait, lines, choices }, picked => {
      const c = picked == null ? null : choices.find(x => x.id === picked);
      if (c) this.onChoice(c.id, c, ctx);
      else { applySet(n.set, ctx); this.inv.save(); }
      this.effect((c ?? n).effect, tree.id);
      const next = c ? c.goto : n.goto;
      if (next) this.runNode(tree, next, ctx); else this.end();
    });
  }
  /**
   * A dialogue choice was made: record it as quest flag `choice:<id>` and apply the choice's own `set` flags.
   * Other systems (quest journal, later dialogue) read these from story.flags.
   * @param {string} id choice id from the dialogue JSON
   */
  onChoice(id, choice = null, ctx = this.context()) {
    this.st.flags[`choice:${id}`] = true;
    if (choice) applySet(choice.set, ctx);
    this.inv.save();
    this.hud.quest(this.objective());
  }
  /** Dynamic lines a node can ask for with `insert`. */
  insertLines(kind) {
    if (kind !== 'freed_memories') return [];
    const heard = this.st.freed.map(id => `${GENERALS[id].name}: "${GENERALS[id].memory}"`);
    return heard.length ? ['(You tell her what the freed souls said.)', ...heard.slice(-2), '... I see. Go on.'] : [];
  }
  /** Named story effects the dialogue JSON can trigger (the chapters' own first: story/Chapters.ts effect()). */
  effect(name, tree = null) {
    const S = this.st, inv = this.inv;
    if (!name || this.chapters?.effect(name, tree)) return;
    if (name === 'give_starter_kit') {
      for (const id of ['hinoko', 'temple_nodachi']) if (!inv.has(id)) { inv.add(id); this.hud.loot(`Received: ${ITEMS[id].name}`, '#6ad08a'); }
      inv.add('onigiri', 3); this.hud.loot('Received: 3 Onigiri', '#d8d4cc');
      S.kills = 0; this.set(1);
      this.hud.banner('Hinoko & the Temple Nodachi', 'Press E to open your inventory and equip them.');
    } else if (name === 'trial_reward') { inv.add('healing_herb', 3); this.hud.loot('Received: 3 Healing Herb', '#d8d4cc'); this.set(3); }
    else if (name === 'confession_heard') this.set(5);
    else if (name === 'ending_reward') { inv.add('dojo_elixir', 3); this.set(7); this.hud.banner('The Last Oath', 'Story complete. Somnia is yours to wander.'); }
    else if (name === 'share_onigiri') {
      const i = inv.slots.findIndex(x => x?.id === 'onigiri'); if (i >= 0) inv.removeAt(i);
      inv.add('healing_herb', 2); this.hud.loot('Received: 2 Healing Herb', '#d8d4cc');
    } else console.error(`dialogue effect "${name}" is not defined (ignored)`);
  }
  talk(npc) {
    if (npc.id.startsWith('shop:')) { this.onShop(npc.id.slice(5), npc.name); return; } // market stall
    if (npc.id.startsWith('stable:')) { this.onStable(npc.id.slice(7)); return; } // stablehand
    this.talking = npc; npc.model.userData.talking = true;
    if (npc.id.startsWith('ch:') && this.chapters?.talk(npc)) return; // the chapter people (story/Chapters.ts)
    if (this.side && this.sideTalk(npc)) return; // townsfolk requests (story/SideQuests.ts)
    const ok = npc.id === 'hayame' ? this.runTree('hayame')
      : this.runTree('townsfolk', { speaker: npc.name, rumour: npc.line, npc: npc.id, model: npc.portrait ?? '' });
    if (!ok) this.say(npc.name, [npc.line ?? '...']); // no tree: the old one-line behaviour
  }
  /**
   * A townsperson's request: hand one in, offer theirs, or ask how it's going. False when there is nothing to say
   * about requests (the usual conversation follows).
   */
  sideTalk(npc) {
    const S = this.side, done = S.handIn(npc.id), offer = S.offer(npc), mine = S.pending(npc.id);
    const page = (lines, choices, cb) => { this.begin(); this.ui.show({ speaker: npc.name, portrait: null, lines, choices }, c => { this.end(); cb?.(c); }); };
    if (done) {
      const letter = done.kind === 'deliver';
      page(letter ? [`A letter? From ${done.npcName}! Thank you, traveller. Here, for your trouble.`] : ['You did it! Thank you.', `(${done.title})`],
        [{ id: 'give', text: letter ? 'Hand over the letter' : 'Hand it over' }, { id: 'later', text: 'Not yet' }],
        c => { if (c === 'give' && !S.finish(done)) this.hud.toast('You no longer have everything they asked for', '#e0a060'); });
      return true;
    }
    if (offer) {
      page([offer.text.replace(/ "(.+)"$/, ''), offer.text.match(/"(.+)"$/)?.[1] ?? '', `(Reward: ${offer.reward.mon} mon${offer.reward.item ? ' and something useful' : ''})`].filter(Boolean),
        [{ id: 'accept', text: 'I will do it.' }, { id: 'no', text: 'Not now.' }],
        c => { if (c !== 'accept') return; const why = S.accept(offer); this.hud.toast(why ?? `Request taken: ${offer.title} (J: journal)`, why ? '#e0a060' : '#ffd24a'); });
      return true;
    }
    if (mine && Math.random() < 0.6) {
      page([mine.kind === 'deliver' ? `Has my letter reached ${mine.toName} yet?` : mine.kind === 'camp' ? 'Is that camp still there?' : mine.kind === 'hunt' ? `${mine.have} of ${mine.n} so far? Keep at it.` : `Any luck? I still need ${mine.n - S.progress(mine)} more.`], []);
      return true;
    }
    return false;
  }
  set(step) {
    const S = this.st;
    if (step > S.step) { // the objective just completed goes into the journal's history (ui/Journal.ts)
      const o = this.objective();
      (S.history ??= []).push({ step: S.step, title: o.title, text: o.text, p: o.p ?? null, t: Date.now() });
    }
    S.step = step; this.inv.save(); this.hud.quest(this.objective());
  }

  // ---------------------------------------------------------------- quest hooks
  onKill(mob) {
    this.side?.onKill(mob); this.chapters?.onKill(mob); // (requests; camps of the Choir)
    const S = this.st, id = mob.def.id;
    if (S.step === 1 && !mob.boss) {
      S.kills++; this.hud.quest(this.objective());
      if (S.kills >= 5) { this.set(2); this.hud.banner('Trial complete', 'Return to Master Hayame in Emberhearth.'); }
    }
    const again = id === 'faceless_gardener' && S.step === 5 && S.freed.includes(id); // (struck down before its time: the Shogun's soul still has to rise for the story)
    if (!mob.boss || (S.freed.includes(id) && !again)) return;
    if (!again) S.freed.push(id);
    if (['grovekeeper_aurox', 'drowned_matriarch', 'elder_thornwyrm'].includes(id)) S.flags.heard_grey = true; // their memories name the woman in grey
    this.inv.save();
    const g = GENERALS[id];
    if (id !== 'faceless_gardener') this.hud.loot(`Soul Ember (${S.freed.filter(w => w !== 'faceless_gardener').length} / 9)`, '#ffb840'); // each freed general leaves one (Blacksmith Taku forges with them)
    setTimeout(() => this.say(`${g.name}, ${g.title}`, ['(The Warden\'s body dissolves into light. A soul rises and speaks.)', `"${g.memory}"`, id === 'faceless_gardener' ? '(Soul freed.)' : '(Soul freed. A Soul Ember glows where it stood.)'], () => {
      if (S.step === 5 && id === 'faceless_gardener') { this.set(6); this.hud.banner('The Shogun is free', 'Return to Master Hayame.'); }
      else if (this.chapters) { this.chapters.onFreed(id); this.hud.quest(this.objective()); } // its chapter moves on (nine free, every chapter closed: step 4)
      else if (S.step === 3 && WARDEN_ORDER.slice(0, 9).every(w => S.freed.includes(w))) { this.set(4); this.hud.banner('Nine souls freed', 'Return to Master Hayame. She owes you the truth.'); }
      else this.hud.quest(this.objective());
    }, asset('art', id)), mob.soulAt ?? 2200); // (as its body goes into light after the fall: world/Mobs.js die)
  }
  objective() {
    const S = this.st, hay = this.npcs[0].model.position, home = [hay.x, hay.z];
    const next = WARDEN_ORDER.find(w => w !== 'faceless_gardener' && !S.freed.includes(w));
    { const c = this.chapters?.objective(); if (c) return { title: c.title, text: c.text, p: c.p }; } // the current chapter, at any step (story/Chapters.ts)
    switch (S.step) {
      case 0: return { title: 'The Last Oath', text: `Speak with Master Hayame in Emberhearth (${this.keyName()})`, p: home };
      case 1: return { title: 'The Ember Trial', text: `Slay creatures outside the walls (${S.kills}/5)`, p: null };
      case 2: return { title: 'The Ember Trial', text: 'Return to Master Hayame', p: home };
      case 3: return next
        ? { title: `Free the Wardens (${S.freed.filter(w => w !== 'faceless_gardener').length}/9)`, text: `Seek and defeat ${MOBS[next].name} (Lv ${MOBS[next].level})`, p: null }
        : { title: 'Free the Wardens', text: 'Return to Master Hayame', p: home };
      case 4: return { title: 'The Woman in Grey', text: 'Return to Master Hayame', p: home };
      case 5: return { title: 'The Last Warden', text: 'Seek and free the Shogun: defeat the Gardener Without a Face', p: null };
      case 6: return { title: 'The Last Warden', text: 'Return to Master Hayame', p: home };
      default: return { title: 'Free roam', text: 'Hunt, explore, and discover the wilds and Outer Lands', p: null };
    }
  }

  /**
   * In a conversation his own body is not in the way: while it stands between the camera and the face of the one he talks
   * to (anywhere on the line from the lens to their head inside his figure, a 0.45 m cylinder 1.9 m tall), he is not
   * drawn; afterwards, or as soon as the camera has them in clear view, he is back. Nothing is allocated.
   */
  unblock() {
    const P = this.player, M = P.model, T = this.dialog ? this.talking : null;
    let block = false;
    if (T && !P.mount) {
      const c = P.camera.position, h = T.model.position, hx = h.x, hy = h.y + 1.55, hz = h.z, p = P.pos;
      for (let i = 1; i < 20 && !block; i++) {
        const u = i / 20, x = c.x + (hx - c.x) * u, y = c.y + (hy - c.y) * u, z = c.z + (hz - c.z) * u;
        block = y > p.y && y < p.y + 1.9 && (x - p.x) ** 2 + (z - p.z) ** 2 < 0.45 * 0.45;
      }
    }
    if (block && M.visible) { M.visible = false; this.hidSelf = true; }
    else if (!block && this.hidSelf) { M.visible = true; this.hidSelf = false; }
  }

  // ---------------------------------------------------------------- prologue (first play only)
  prologue(done) {
    if (this.st.prologueSeen) return done();
    const el = $('prologue'); let i = 0;
    const show = () => {
      if (i >= PROLOGUE.length) { el.classList.remove('show'); this.st.prologueSeen = true; this.inv.save(); removeEventListener('keydown', key, true); el.onclick = null; return done(); }
      const art = asset('art', `prologue${i + 1}`); el.style.background = art ? `linear-gradient(rgba(7,6,5,.35), rgba(7,6,5,.85)), center / cover no-repeat url(${art})` : '';
      el.querySelector('h2').textContent = PROLOGUE[i].h; el.querySelector('p').textContent = PROLOGUE[i].t;
      el.querySelector('.pg').textContent = `${i + 1} / ${PROLOGUE.length}   ·   click or Space to continue   ·   Esc to skip`;
      el.classList.remove('fadein'); void el.offsetWidth; el.classList.add('fadein');
    };
    const key = e => {
      if (e.code === 'Escape') { i = PROLOGUE.length; show(); }
      else if (e.code === 'Space' || e.code === 'Enter') { e.preventDefault(); e.stopImmediatePropagation(); i++; show(); }
    };
    el.onclick = () => { i++; show(); };
    addEventListener('keydown', key, true);
    el.classList.add('show'); show();
  }

  // ---------------------------------------------------------------- per frame
  update(t, dt) {
    const P = this.player.pos; this.near = null; let best = TALK_R;
    this.routines?.update(dt, this.hour(), this.player.wet ? 1 : 0);
    let closed = null; // a closed market stall the player is standing at
    for (const n of this.npcs) {
      const m = n.model, d = Math.hypot(m.position.x - P.x, m.position.z - P.z);
      if (n.merchant && n.work && !this.routines.open(n) && Math.hypot(n.work[0] - P.x, n.work[1] - P.z) < 3.6) closed = n;
      m.visible = d < NPC_RANGE && !n.inside; attach(m, m.visible); if (!m.visible) continue; // far NPCs leave the scene graph (world/MobLOD.ts attach)
      updateCharacterLOD(m, P); // (scanned people: the decimated body past 30 m; it was the full scan out to NPC_RANGE)
      if (d < best && !(n.merchant && !this.routines.open(n))) { best = d; this.near = n; } // (someone walking by stops to talk: story/Routines.ts)
      if (d < 8 && !n.speed) { let a = Math.atan2(P.x - m.position.x, P.z - m.position.z) - Math.PI / 2 - m.rotation.y; a = Math.atan2(Math.sin(a), Math.cos(a)); m.rotation.y += a * Math.min(1, dt * 3); }
      const ol = d < OUTLINE_RANGE; // cel outlines only up close (each is one more draw per body part)
      if (m.userData.olOn !== ol) { m.userData.olOn = ol; for (const o of m.userData.outlines ?? []) o.visible = ol; }
      n.skip = ((n.skip ?? 0) + 1) % (d < 25 ? 1 : 3); // farther NPCs animate every third frame
      const workMotion = !n.speed && n.activity === 'work' ? 0.32 * (0.5 + 0.5 * Math.sin(t * 2.4 + n.phase)) : 0;
      if (n.skip === 0 || n.speed) animateWanderer(m, t + n.phase, (n.speed ?? 0) || workMotion, false, null);
    }
    this.unblock();
    const prompt = $('talkPrompt'), shut = !this.near && closed && !this.dialog && !this.player.uiOpen; // (a closed stall: no one to talk to, a note; the talk prompt itself is world/Interact.ts's)
    if (shut !== this.shutShown) { this.shutShown = shut; prompt.style.display = shut ? 'block' : 'none'; }
    if (shut && this.shutFor !== closed) { this.shutFor = closed; prompt.textContent = `${closed.name}'s stall is closed (opens at 6:00)`; }
    this.ui.update(dt); // typewriter
  }
}
