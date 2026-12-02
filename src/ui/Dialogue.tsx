/**
 * Dialogue box UI: speaker name, typewriter text and choice buttons. No picture: the person is there in the world, and a
 * portrait beside the words (a render of the speaker's head, a Warden's painting) read as an avatar in a chat window.
 * Author: Claude (roadmap step 9).
 *
 * Plain DOM (the project has no React, and this .tsx file contains no JSX); it drives the #dialog element in
 * index.html. Story shows one page at a time: the lines of a dialogue node, then that node's choices, if any. Lines
 * advance with F / Space / Enter / E or a click. Choices are picked with 1-9, the arrow keys + Enter, or the mouse,
 * and the pointer lock is released while they are shown so the buttons can be clicked.
 */

/** One dialogue node as shown on screen. */
export interface DialoguePage {
  speaker: string;
  /** Not shown (see the header): kept so a page can still say whose it is. */
  portrait: string | null;
  lines: string[];
  choices: { id: string; text: string }[];
}

const ADVANCE_KEYS = ['KeyF', 'Space', 'Enter', 'KeyE'];
const CPS = 55; // typewriter speed, characters per second

export class DialogueUI {
  private root: HTMLElement; private name: HTMLElement; private text: HTMLElement; private more: HTMLElement;
  private list: HTMLElement;
  private page: DialoguePage | null = null;
  private i = 0; private chars = 0; private sel = 0; private choosing = false;
  private done: ((choice: string | null) => void) | null = null;

  constructor(root: HTMLElement = document.getElementById('dialog')!) {
    this.root = root;
    this.name = root.querySelector('#dlgName')!; this.text = root.querySelector('#dlgText')!; this.more = root.querySelector('#dlgMore')!;
    this.list = root.querySelector('#dlgChoices') ?? Object.assign(document.createElement('div'), { id: 'dlgChoices' });
    if (!this.list.parentElement) root.append(this.list);
    root.addEventListener('click', e => { if (!(e.target as HTMLElement).closest('#dlgChoices')) this.advance(); });
  }

  /** Whether a page is on screen. */
  get open() { return this.page != null; }
  /** Whether the choice buttons are shown (the mouse is needed). */
  get awaitingChoice() { return this.choosing; }

  /**
   * Show a page. `done` gets the chosen choice id, or null when a page without choices was read to the end.
   * @param page what to show
   * @param done called once when the page is finished
   */
  show(page: DialoguePage, done: (choice: string | null) => void) {
    this.page = page; this.done = done; this.i = 0; this.choosing = false;
    this.name.textContent = page.speaker;
    this.list.replaceChildren(); this.list.style.display = 'none';
    this.root.classList.add('show');
    if (!page.lines.length) this.showChoicesOrFinish(); else this.startLine();
  }

  /** Hide the box without calling back. */
  close() { this.page = null; this.done = null; this.choosing = false; this.root.classList.remove('show'); }

  /** Finish the current line, go to the next, or (after the last) show the choices / end the page. */
  advance() {
    const p = this.page; if (!p || this.choosing) return;
    const full = p.lines[this.i] ?? '';
    if (this.chars < full.length) { this.chars = full.length; this.text.textContent = full; return; } // finish the typewriter first
    if (this.i < p.lines.length - 1) { this.i++; this.startLine(); return; }
    this.showChoicesOrFinish();
  }

  /** Pick choice `n` (0-based) of the current page. */
  choose(n: number) {
    const c = this.page?.choices[n]; if (!c || !this.choosing) return;
    this.finish(c.id);
  }

  /**
   * Keyboard handling while the box is open; returns true when the key was used.
   * @param e the keydown event (Story's capture-phase listener passes it on)
   */
  handleKey(e: KeyboardEvent): boolean {
    if (!this.page) return false;
    if (this.choosing) {
      const n = this.page.choices.length, d = /^Digit([1-9])$/.exec(e.code);
      if (d && +d[1] <= n) { this.choose(+d[1] - 1); return true; }
      if (e.code === 'ArrowDown' || e.code === 'KeyS') { this.select((this.sel + 1) % n); return true; }
      if (e.code === 'ArrowUp' || e.code === 'KeyW') { this.select((this.sel + n - 1) % n); return true; }
      if (e.code === 'Enter' || e.code === 'Space' || e.code === 'KeyF') { this.choose(this.sel); return true; }
      return false;
    }
    if (ADVANCE_KEYS.includes(e.code)) { this.advance(); return true; }
    return false;
  }

  /** Typewriter: reveal the current line over time. Call every frame. */
  update(dt: number) {
    const full = this.page?.lines[this.i]; if (full == null || this.choosing || this.chars >= full.length) return;
    this.chars = Math.min(full.length, this.chars + dt * CPS);
    this.text.textContent = full.slice(0, Math.floor(this.chars));
  }

  private startLine() {
    const p = this.page!; this.chars = 0; this.text.textContent = '';
    this.more.textContent = this.i < p.lines.length - 1 || p.choices.length ? '▼' : '■';
  }

  private showChoicesOrFinish() {
    const p = this.page!;
    if (!p.choices.length) { this.finish(null); return; }
    this.choosing = true; this.more.textContent = '';
    document.exitPointerLock?.();
    this.list.replaceChildren(...p.choices.map((c, i) => {
      const b = document.createElement('button'); b.type = 'button'; b.className = 'dlgChoice';
      b.textContent = `${i + 1}. ${c.text}`;
      b.addEventListener('click', ev => { ev.stopPropagation(); this.choose(i); });
      b.addEventListener('mouseenter', () => this.select(i));
      return b;
    }));
    this.list.style.display = 'flex'; this.select(0);
  }

  private select(i: number) {
    this.sel = i;
    this.list.querySelectorAll('.dlgChoice').forEach((b, k) => b.classList.toggle('sel', k === i));
  }

  private finish(choice: string | null) {
    const done = this.done; this.page = null; this.done = null; this.choosing = false;
    this.list.replaceChildren(); this.list.style.display = 'none';
    this.root.classList.remove('show');
    done?.(choice);
  }
}
