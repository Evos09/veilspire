/**
 * Quest journal (J): the current objective, the story's chapters (with the Soul Embers you carry), townsfolk requests,
 * the choices made in conversation, Hayame's letters, the completed objectives and a map with quest pins.
 * Author: Claude (roadmap step 10).
 *
 * The objective comes from Story.objective(). Completed objectives come from story.history, which Story.set()
 * appends to on every step (saved with the rest of the story). Earlier saves have no history, so the chapters
 * before the current step are listed from CHAPTERS instead. The map reuses main.ts's own minimap drawing
 * (drawMarkers), which also draws this journal's pins(). That way quest pins appear on the minimap and the M map too.
 */
import { TREES } from '../story/DialogueTree.js';

/** A map pin: world [x, z], colour and optional label; `done` pins are drawn as ticks. */
export interface Pin { p: [number, number]; color: string; label?: string; done?: boolean }
/** One completed objective, as saved in story.history. */
export interface HistoryEntry { step: number; title: string; text: string; p?: [number, number] | null; t?: number }

export interface JournalHost {
  story: any; // story/Story.js: st (saved story), objective()
  player: any; // player/Player.js: pos, uiOpen, keys
  /** Townsfolk requests (story/SideQuests.ts): how many are done and the active ones. */
  side?: () => { done: number; list: { q: { title: string; text: string; npcName: string }; ok: boolean; prog: string }[] } | null;
  /** The chapters (story/Chapters.ts): running and closed ones, Hayame's letters, Soul Embers. */
  chapters?: () => { list(): { n: number; title: string; done: boolean; text: string }[]; letters(): { n: number; lines: string[] }[]; embers(): number; embersKnown: boolean; forged?: boolean } | null;
  /** Draw the world map with all markers (and this journal's pins) onto `canvas`. */
  drawMap(canvas: HTMLCanvasElement): void;
}

/** Chapter names for steps completed before the journal existed (saves without story.history). */
const CHAPTERS = ['Spoke with Master Hayame', 'The Ember Trial: five creatures slain', 'Reported the trial to Hayame',
  'Freed the nine Wardens', 'Heard Hayame\'s confession', 'Freed the Shogun', 'Told Hayame the Shogun is free'];

export class Journal {
  private el: HTMLElement;
  private map: HTMLCanvasElement;
  private host: JournalHost;
  private choiceText = new Map<string, string>();

  constructor(host: JournalHost, parent: HTMLElement = document.body) {
    this.host = host;
    for (const t of Object.values(TREES)) for (const n of Object.values(t.nodes)) for (const c of n.choices ?? []) {
      if ((c.goto || c.set || c.effect) && !this.choiceText.has(c.id)) this.choiceText.set(c.id, c.text); // skip plain exits ("Farewell.")
    }
    this.el = document.createElement('div'); this.el.id = 'journal';
    this.el.innerHTML = `<div class="jCol"><h2>JOURNAL</h2><section class="jNow"></section><h3>Chapters</h3><ul class="jCh"></ul><h3>Requests</h3><ul class="jSide"></ul><h3>Choices</h3><ul class="jChoices"></ul><h3>Letters from Hayame</h3><div class="jLetters"></div>
      <h3>Completed</h3><ol class="jDone"></ol><p class="hint">J or Esc to close</p></div>
      <div class="jMap"><canvas width="560" height="560"></canvas><p class="hint">&#9670; discovered objective &middot; &#10003; completed &middot; explore to reveal the world</p></div>`;
    parent.append(this.el);
    this.map = this.el.querySelector('canvas')!;
  }

  get open() { return this.el.classList.contains('show'); }

  /** Show / hide the journal (releases the pointer lock and freezes the player while open). */
  toggle(show = !this.open) {
    this.el.classList.toggle('show', show);
    const P = this.host.player; P.uiOpen = show; P.keys.clear();
    if (show) { document.exitPointerLock?.(); this.refresh(); }
  }

  /** Completed objectives, oldest first (reconstructed chapter names for saves from before the journal). */
  history(): HistoryEntry[] {
    const S = this.host.story.st, h: HistoryEntry[] = S.history ?? [];
    const known = new Set(h.map(e => e.step));
    const old = CHAPTERS.slice(0, S.step).map((title, step) => ({ step, title, text: '' })).filter(e => !known.has(e.step));
    return [...old, ...h];
  }

  /** Pins for the maps: completed objectives that had a place (ticks). The current objective is drawn by main.ts. */
  pins(): Pin[] {
    const seen = new Set<string>(), out: Pin[] = [];
    for (const e of this.history()) {
      if (!e.p || seen.has(String(e.p))) continue;
      seen.add(String(e.p)); out.push({ p: e.p, color: '#9ad8a8', label: e.title, done: true });
    }
    return out;
  }

  /** Redraw the panel's text and map. */
  refresh() {
    const S = this.host.story, q = S.objective(), P = this.host.player;
    const dist = q.p ? ` <span class="jDist">${Math.round(Math.hypot(q.p[0] - P.pos.x, q.p[1] - P.pos.z))} m</span>` : '';
    this.el.querySelector('.jNow')!.innerHTML = `<b>${esc(q.title)}</b><p>${esc(q.text)}${dist}</p>`;
    const ch = this.host.chapters?.(), chl = ch?.list() ?? [];
    this.el.querySelector('.jCh')!.innerHTML = (chl.length ? chl.map(c => `<li${c.done ? ' class="dim"' : ''}><b>${c.n}. ${esc(c.title)}</b>${c.done ? ' &#10003;' : `<br><small>${esc(c.text)}</small>`}</li>`).join('') : '<li class="dim">The first chapter begins after Hayame&rsquo;s trial.</li>')
      + (ch?.forged ? '<li class="jEmber">Soul Embers: <b>forged into Oathbreaker</b></li>' : ch?.embersKnown ? `<li class="jEmber">Soul Embers carried: <b>${ch.embers()} / 9</b></li>` : '');
    const letters = ch?.letters() ?? [];
    this.el.querySelector('.jLetters')!.innerHTML = letters.length ? letters.slice().reverse().map(l => `<blockquote><small>After chapter ${l.n}</small>${l.lines.map(x => `<p>${esc(x)}</p>`).join('')}</blockquote>`).join('') : '<p class="dim">None yet.</p>';
    const sq = this.host.side?.();
    this.el.querySelector('.jSide')!.innerHTML = sq?.list.length ? sq.list.map(l => `<li><b>${esc(l.q.title)}</b> <span class="jDist">${esc(l.prog)}</span><br><small>${esc(l.q.text)}</small></li>`).join('')
      + (sq.done ? `<li class="dim">${sq.done} done</li>` : '') : `<li class="dim">None. Townsfolk with a gold ! over their heads need help.${sq?.done ? ` (${sq.done} done)` : ''}</li>`;
    const flags = S.st.flags ?? {};
    const choices = Object.keys(flags).filter(k => k.startsWith('choice:') && flags[k]).map(k => this.choiceText.get(k.slice(7))).filter(Boolean) as string[];
    this.el.querySelector('.jChoices')!.innerHTML = choices.length ? choices.map(c => `<li>&ldquo;${esc(c)}&rdquo;</li>`).join('') : '<li class="dim">None yet.</li>';
    const done = this.history().slice().reverse();
    this.el.querySelector('.jDone')!.innerHTML = done.length ? done.map(e => `<li><b>${esc(e.title)}</b>${e.text ? `<br><small>${esc(e.text)}</small>` : ''}</li>`).join('') : '<li class="dim">Nothing yet.</li>';
    this.host.drawMap(this.map);
  }
}

const esc = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
