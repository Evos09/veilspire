/**
 * The chapters of "The Last Oath" (docs/STORY.md): before every Warden, a person in the nearest town who loved the
 * general inside it, something to do that is not killing, the Warden itself, and the way back to tell them.
 * Pure data; story/Chapters.ts runs it, world/StorySpots.ts builds the things you use, world/Duelist.js the Choir.
 * Author: Claude.
 *
 * How to add a chapter (6 to 12):
 *  1. Append a Chapter to CHAPTERS. They run in this order, one at a time, while the main story (story/Story.js step) is at
 *     one of the chapter's `when` steps: [3] by default (the nine Warden chapters); chapters 10-12 set their own (4 ...).
 *  2. Its person: id, name, a model from player/Player.js HUMANS ('farmer' | 'merchant' | 'monk' | 'fisher'), the town
 *     and where in it (angle `a` rad from the town centre, x = cos, z = sin, and distance `d` m: the plaza ring is 24 m,
 *     its props stand at 20-24 m: well 0.75pi, bell pavilion 1.25pi, roadside shrine 1.75pi, market stall 0.25pi), and
 *     the dialogue tree id (src/data/dialogues/<tree>.json).
 *  3. Its steps, in order. Each has an `id` (the tree's entry rules test it with {"at": "<step id>"}), a `kind` and
 *     the objective `text` ({person}, {town}, {warden}, {level} are filled in). Kinds:
 *       talk    talk to the person; their tree fires the effect "advance" to move on
 *       use     F at every spot in `spots` (find / place / light / wind: the spot's own kind decides what it looks like);
 *               `calm` keeps the chapter's Warden from charging while you are in its circle on this step
 *       camp    clear a camp of the Hollow Choir (`camp`, from `camps`)
 *       duel    a duel with Ren (`duel`, from `duels`); it ends when he yields (`calm`: the Warden keeps out of it)
 *       scene   a scene that plays when you come near (`scene`, from `scenes`)
 *       warden  free the chapter's Warden (its soul speaks its memory, from data/story.js GENERALS)
 *       return  back to the person; their tree's closing node fires "close" (reward, then Hayame's letter)
 *     Freeing the Warden early skips every step before `warden` (flag "skip:<chapter id>" is set for the dialogue).
 *  4. Spots, camps, duels and scenes it uses (ids must be unique across chapters). Places are `Where` (below).
 *  5. reward (items, mon, xp) and Hayame's `letter` (shown as a dialogue page `delay` s after the chapter closes).
 *  6. The tree: entry rules by {"at": ...}, "early" (before its turn) and "done" (after) included; see genta.json.
 *  7. Chapters 10-12 follow the main story rather than a Warden: `when` (the story steps they run at), `until` (the step
 *     that closes them), steps that finish themselves (`until`), a step with someone else (`who`: Taku forges in chapter
 *     10), and Hayame as the person (`npc: 'hayame'`). Props (Prop) are what the story leaves behind: a lantern in a window,
 *     the Spire gate, Ren's mask.
 *  8. A step that only happens at certain hours (a duel's, scene's or spot's `hours`: dusk at the Tidewatch shore and the
 *     Spire gate) tells you how long until then, and offline you can wait there for it (F; main.ts waitUntil: online the
 *     clock is the server's, shared by everyone). Once a duel has begun its place stays open (flag "duel:<id>"), so losing
 *     it after the hours does not shut it until the next evening.
 * Dialogue effects a chapter tree can fire: advance, close, give:<item id>:<n>, take:<item id>:<n>, duel_begin, ren_leave,
 * ren_fall (the last duel: Ren dies), ren_unmask (he takes his mask off).
 */

/** A place in the world, resolved once at load from the terrain (story/Chapters.ts resolve()). */
export interface Where {
  /** A town id, a Warden id (its arena centre) or '@summit' (the Frostveil lookout, found by the trail builder). */
  from: string;
  /** Head toward this town / Warden ... */
  toward?: string;
  /** ... or along this angle (rad; 0 = east, pi/2 = south). */
  a?: number;
  /** Metres from `from` along that heading. */
  d: number;
  /** Then move to the highest ground within this many metres (clear of towns and arenas). */
  high?: number;
  /** Or to flat, dry ground within this many metres, clear of towns, arenas and the monster camps (story camps). */
  flat?: number;
  /** Or onto the nearest road or trail. */
  trail?: boolean;
  /**
   * Or onto the front wall of the building whose door is nearest that point (props only): [metres along the wall from the
   * doorway, + to its right as you face it; height above the doorstep; metres out from the door marker, - toward the wall].
   */
  wall?: [number, number, number];
  /** Or to the water's edge nearest `from` (searched outward along rays, out to `d` m). */
  shore?: boolean;
  /** Measured from another place (a spot, camp, duel or scene id) instead of `from`: `d` m along `a`, else toward `from`. */
  near?: string;
  // (a float_lantern spot ignores the rest: it goes to the water's edge nearest the town `from` with open water ahead, within `d` m)
}

/** How a spot looks before / after it is used (world/StorySpots.ts). */
export type SpotKind = 'banner_down' | 'banner_post' | 'offering' | 'signal' | 'lantern' | 'lantern_hang' | 'lantern_wall' | 'float_lantern' | 'clock' | 'box' | 'gate' | 'mask' | 'mask_down' | 'glow';
export interface Spot {
  id: string; kind: SpotKind; at: Where;
  /** F prompt while it can be used. */
  label: string;
  /** Needs one of these items in the bag (an id ending in * matches any id that starts with it); taken when used. */
  need?: string;
  /** What to say when `need` is missing. */
  needText?: string;
  /** Only between these game hours [from, to) (wraps past midnight when from > to). */
  hours?: [number, number];
  /** Shown when it is used: [banner title, line]. */
  done?: [string, string];
  /** Gone from the world once its chapter closes (Shiraga's lantern goes back to Sumi). */
  taken?: boolean;
}

/**
 * Something the story leaves in the world (not used with F): shown once chapter `after` is closed, flag `flag` is set and
 * the main story is at `step` or later (all that are given). Shown in its used state (a lantern lit), or with `open`:
 * used only between those hours, or for good from main story step `open.step` or once flag `open.flag` is set (the
 * Spire gate's lanterns: at dusk, and lit while Ren's duel there is unfinished). Where it stands can also be fixed in
 * play (story.placed: where Ren's mask fell).
 */
export interface Prop { id: string; kind: SpotKind; at: Where; after?: string; flag?: string; step?: number; open?: { hours: [number, number]; step: number; flag?: string } }

/** A camp of the Hollow Choir: masked ronin round a fire (world/Duelist.js). */
export interface StoryCamp { id: string; at: Where; mob: string; n: number; done?: [string, string] }
/**
 * A duel with Ren: he waits at `at`, speaks when you come within `trigger` m, and the fight ends when he drops to `yieldAt` of
 * his health. `name`: what his label and the duel bar say (the mob's own name when left out). `atk`: his attack (the mob's
 * when left out). `hours`: he is only there between these game hours (the Spire gate at dusk); `shut`: what you are told
 * when you come outside them. `settled`: the flags the answer after he yields sets: one of them saved means the duel is
 * over, even when the game was reloaded before the scene that follows had run its course (he would duel you again).
 */
export interface Duel { id: string; at: Where; mob: string; name?: string; hp: number; level: number; atk?: number; yieldAt: number; trigger: number; intro: string; again: string; yielded: string; hours?: [number, number]; shut?: string; settled?: string[] }
/**
 * A scene that plays by itself when you come within `r` m of the town (or within 14 m of him at `at`): Ren steps out and
 * talks. `hours`: only then (the Tidewatch shore at dusk), `shut` said when you come at another time. `unmasked`: his mask
 * in his hand, not on his face.
 */
export interface Scene { id: string; town?: string; at?: Where; r: number; who: 'ren'; tree: string; node: string; hours?: [number, number]; shut?: string; unmasked?: boolean }

export type StepKind = 'talk' | 'use' | 'camp' | 'duel' | 'scene' | 'warden' | 'return';
export interface Step {
  id: string; kind: StepKind; text: string;
  spots?: string[]; calm?: boolean; camp?: string; duel?: string; scene?: string;
  /** Whom a talk / return step is with, when not the chapter's person: another chapter's person id (Taku in chapter 10). */
  who?: string;
  /** Done by itself once the main story (story/Story.js step) reaches this (Hayame's confession moves it to 5). */
  until?: number;
}
/**
 * A chapter's person, made at load and placed in their town by the plaza (see the guide above). `npc`: someone who
 * already stands in the world (Story's 'hayame'): no new figure is made, and `model`, `a`, `d` are not used.
 */
export interface Person { id: string; name: string; model: string; town: string; a: number; d: number; tree: string; npc?: string }
export interface Chapter {
  id: string; n: number; title: string; warden: string | null; person: Person; steps: Step[];
  /** The main story steps (story/Story.js) at which it runs; [3] (between the trial and the confession) when left out. */
  when?: number[];
  /** Closes by itself (no banner, no letter) once the main story reaches this step, whatever is left of it (chapters 10-12). */
  until?: number;
  spots?: Spot[]; camps?: StoryCamp[]; duels?: Duel[]; scenes?: Scene[]; props?: Prop[];
  /** Ren Asagiri without his mask, someone to talk to (Interact), once the main story is at `step` with `flag` set (the epilogue). */
  ren?: { at: Where; flag: string; step: number };
  /** Thorns round the Warden's arena that draw back when the step's spot is used (chapter 3). */
  thorns?: { spot: string };
  reward?: { items?: [string, number][]; mon?: number; xp?: number };
  letter?: { lines: string[]; delay: number };
}

const W = 0.75 * Math.PI, BELL = 1.25 * Math.PI, HOKORA = 1.75 * Math.PI; // the plaza props people stand by
const SUMI_WINDOW: [number, number, number] = [1.35, 2.6, -0.6]; // Sumi's lantern on the front of her inn, by the window right of its door (Where.wall; from the door marker, which stands in the doorway since the markers moved to the door bay)

export const CHAPTERS: Chapter[] = [
  {
    id: 'c1', n: 1, title: 'The Ox of the Plains', warden: 'grovekeeper_aurox',
    person: { id: 'genta', name: 'Old Genta', model: 'farmer', town: 'emberhearth', a: W - 0.14, d: 23.5, tree: 'genta' },
    steps: [
      { id: 'meet', kind: 'talk', text: 'Speak with Old Genta by the well in Emberhearth' },
      { id: 'find', kind: 'use', spots: ['c1_banner'], text: 'Find General Sōen\'s torn banner by the stone circle west of Emberhearth' },
      { id: 'plant', kind: 'use', spots: ['c1_heart'], calm: true, text: 'Plant the banner at the heart of the stone circle' },
      { id: 'warden', kind: 'warden', text: 'Free General Sōen: defeat the {warden} (Lv {level})' },
      { id: 'return', kind: 'return', text: 'Tell Old Genta in Emberhearth what the soul said' },
    ],
    spots: [
      { id: 'c1_banner', kind: 'banner_down', at: { from: 'grovekeeper_aurox', toward: 'emberhearth', d: 60 }, label: 'Take the torn banner',
        done: ['Sōen\'s banner', 'An ox on green, torn and faded. Plant it at the heart of the circle.'] },
      { id: 'c1_heart', kind: 'banner_post', at: { from: 'grovekeeper_aurox', toward: 'emberhearth', d: 17 }, label: 'Plant Sōen\'s banner',
        done: ['The banner stands', 'The Aurox lifts its head and listens.'] },
    ],
    reward: { items: [['soen_bell', 1]], mon: 150, xp: 1500 },
    letter: { delay: 25, lines: [
      '(A courier from the dojo hands you a folded letter.)',
      '"The plains have their colour back. I saw it from the dojo roof this morning, and I will admit I watched for some time.',
      'One Warden, {name}. Nine more, and a great deal of footwork to fix. Eat something hot. - Hayame"',
    ] },
  },
  {
    id: 'c2', n: 2, title: 'Mother of the River Fleets', warden: 'drowned_matriarch',
    person: { id: 'isao', name: 'Ferryman Isao', model: 'fisher', town: 'reedwick', a: BELL + 0.14, d: 24, tree: 'isao' },
    steps: [
      { id: 'meet', kind: 'talk', text: 'Speak with Ferryman Isao in Reedwick' },
      { id: 'camp', kind: 'camp', camp: 'c2_camp', text: 'Drive the Hollow Choir from their camp in the Sunken Marches' },
      { id: 'warden', kind: 'warden', text: 'Free Admiral Ohtori: defeat {warden} (Lv {level})' },
      { id: 'gate', kind: 'scene', scene: 'c2_gate', text: 'Return to Ferryman Isao in Reedwick' },
      { id: 'return', kind: 'return', text: 'Tell Ferryman Isao in Reedwick what the soul said' },
      { id: 'lantern', kind: 'use', spots: ['c2_lantern'], text: 'Push off Admiral Ohtori\'s lantern at the water\'s edge near Reedwick' },
    ],
    spots: [
      { id: 'c2_lantern', kind: 'float_lantern', at: { from: 'reedwick', d: 380 }, label: 'Push the lantern off',
        done: ['A lantern for the Admiral', 'It drifts out toward the river mouth, and the sea past it.'] },
    ],
    camps: [{ id: 'c2_camp', at: { from: 'reedwick', toward: 'drowned_matriarch', d: 210, flat: 90 }, mob: 'choir_acolyte', n: 4,
      done: ['The camp is broken', 'No more lanterns will be cut loose here.'] }],
    scenes: [{ id: 'c2_gate', town: 'reedwick', r: 34, who: 'ren', tree: 'ren', node: 'gate' }],
    reward: { items: [['river_pearl', 1]], mon: 300, xp: 3000 },
    letter: { delay: 30, lines: [
      '(A courier finds you with a letter from Emberhearth.)',
      '"The ferrymen say the river runs to the sea again. Good.',
      'If the masked ronin of the Choir speak to you on the road, keep walking. Nothing they say is worth your breath. - Hayame"',
    ] },
  },
  {
    id: 'c3', n: 3, title: 'Warden of the Amber Wood', warden: 'elder_thornwyrm',
    person: { id: 'eko', name: 'Monk Ekō', model: 'monk', town: 'momijidani', a: HOKORA - 0.14, d: 24, tree: 'eko' },
    steps: [
      { id: 'meet', kind: 'talk', text: 'Speak with Monk Ekō at the Amber Temple in Momijidani' },
      { id: 'offer', kind: 'use', spots: ['c3_shrine'], text: 'Cook Chestnut Rice (chestnut and rice, at any cooking pot) and leave it at the Amberwood shrine' },
      { id: 'warden', kind: 'warden', text: 'Free General Kanemori: defeat the {warden} (Lv {level})' },
      { id: 'return', kind: 'return', text: 'Tell Monk Ekō in Momijidani what the soul said' },
    ],
    spots: [
      { id: 'c3_shrine', kind: 'offering', at: { from: 'elder_thornwyrm', toward: 'momijidani', d: 62 }, label: 'Leave the Chestnut Rice at the shrine',
        need: 'chestnut_rice*', needText: 'An empty offering dish. (Chestnut Rice: chestnut and rice, at any cooking pot)',
        done: ['An offering for the general', 'The thorns round the circle draw back a little.'] },
    ],
    thorns: { spot: 'c3_shrine' },
    reward: { mon: 450, xp: 4500 },
    letter: { delay: 140, lines: [
      '(The courier is late. The letter is short, and the brush strokes are hurried.)',
      '"The Amber Wood is free. I heard.',
      'Whatever the souls say, remember that they have been dreaming for twenty years. Dreams are not testimony.',
      'Come home safe. - H."',
    ] },
  },
  {
    id: 'c4', n: 4, title: 'The Hawk of Glasswind', warden: 'stormglass_roc',
    person: { id: 'nori', name: 'Kite-maker Nori', model: 'merchant', town: 'kazehara', a: BELL - 0.14, d: 24, tree: 'nori' },
    steps: [
      { id: 'meet', kind: 'talk', text: 'Speak with Kite-maker Nori in Kazehara' },
      { id: 'signal', kind: 'use', spots: ['c4_signal'], text: 'Climb to the old signal point on the high ground above Kazehara and light the fire' },
      { id: 'warden', kind: 'warden', text: 'Free General Hisame: defeat the {warden} (Lv {level})' },
      { id: 'return', kind: 'return', text: 'Tell Kite-maker Nori in Kazehara what the soul said' },
    ],
    spots: [
      { id: 'c4_signal', kind: 'signal', at: { from: 'kazehara', toward: 'stormglass_roc', d: 150, high: 260 }, label: 'Light the signal fire',
        done: ['The signal fire burns', 'From up here you can see the Spire. Far off, the Roc wheels toward the light.'] },
    ],
    reward: { items: [['kite_silk', 1]], mon: 600, xp: 6000 },
    letter: { delay: 30, lines: [
      '(A courier, out of breath from the steppe road, hands you a letter.)',
      '"Nori\'s fire was seen from the dojo roof. So was the Spire, I suppose, from where you stood.',
      'Do not go near it. Not yet. - Hayame"',
    ] },
  },
  {
    id: 'c5', n: 5, title: 'Forgemaster of the Caldera', warden: 'pyrelord_vulkara',
    person: { id: 'taku', name: 'Blacksmith Taku', model: 'farmer', town: 'hinomura', a: W - 0.14, d: 23.5, tree: 'taku' },
    steps: [
      { id: 'meet', kind: 'talk', text: 'Speak with Blacksmith Taku in Hinomura' },
      { id: 'duel', kind: 'duel', duel: 'c5_ren', text: 'The Choir has closed the forge road: get past the masked swordsman on the trail to the Caldera' },
      { id: 'warden', kind: 'warden', text: 'Free Smith-General Enshō: defeat {warden} (Lv {level})' },
      { id: 'return', kind: 'return', text: 'Tell Blacksmith Taku in Hinomura what the soul said' },
    ],
    duels: [{ id: 'c5_ren', at: { from: 'hinomura', toward: 'pyrelord_vulkara', d: 230, trail: true }, mob: 'ren_asagiri', name: 'The Cantor', hp: 9000, level: 48, yieldAt: 1 / 3,
      trigger: 22, intro: 'duel_intro', again: 'duel_again', yielded: 'duel_yield' }],
    reward: { mon: 750, xp: 7500 },
    letter: { delay: 35, lines: [
      '(The letter from Emberhearth is sealed twice.)',
      '"They say the Cantor of the Choir stood against you on the forge road and let you pass.',
      'His name is Ren. He was my student before you. I should have told you that before you met his blade. I am sorry. - Hayame"',
    ] },
  },
  {
    id: 'c6', n: 6, title: 'The Frost Wall', warden: 'hoarfrost_colossus',
    person: { id: 'sumi', name: 'Innkeeper Sumi', model: 'merchant', town: 'rimeholt', a: BELL - 0.14, d: 24, tree: 'sumi' },
    steps: [
      { id: 'meet', kind: 'talk', text: 'Speak with Innkeeper Sumi in Rimeholt' },
      { id: 'climb', kind: 'use', spots: ['c6_lantern'], text: 'Carry General Shiraga\'s lantern up the Frostveil trail to the lookout and light it' },
      { id: 'warden', kind: 'warden', text: 'Free General Shiraga: defeat {warden} (Lv {level})' },
      { id: 'return', kind: 'return', text: 'Bring Shiraga\'s lantern back to Innkeeper Sumi in Rimeholt' },
    ],
    spots: [
      { id: 'c6_lantern', kind: 'lantern_hang', at: { from: '@summit', toward: 'hoarfrost_colossus', d: 5 }, label: 'Hang Shiraga\'s lantern and light it',
        need: 'shiraga_lantern', needText: 'An empty lantern post. (Shiraga\'s lantern is with Innkeeper Sumi in Rimeholt)', taken: true,
        done: ['A light at the lookout', 'For the first time in twenty years, Shiraga\'s lantern burns where the Frost Wall can see it.'] },
    ],
    props: [{ id: 'c6_window', kind: 'lantern_wall', at: { from: 'rimeholt', a: BELL - 0.14, d: 24, wall: SUMI_WINDOW }, after: 'c6' }], // (her inn: the house behind her)
    reward: { items: [['frost_thread', 1]], mon: 900, xp: 9000 },
    letter: { delay: 40, lines: [
      '(The courier who brings it will not meet your eyes. There are two lines on the page, and a great deal of white paper.)',
      '"You are close to the end.',
      'Whatever you learn, finish it. - H."',
    ] },
  },
  {
    id: 'c7', n: 7, title: 'Keeper of the Southern Road', warden: 'sultan_scarabex',
    person: { id: 'mao', name: 'Tea-seller Mao', model: 'farmer', town: 'sahl', a: HOKORA + 0.14, d: 24, tree: 'mao' },
    steps: [
      { id: 'meet', kind: 'talk', text: 'Speak with Tea-seller Mao in the market of Sahl' },
      { id: 'camp', kind: 'camp', camp: 'c7_camp', text: 'Break the Hollow Choir\'s camp in the Mirage Dunes, where the forgetting tea is brewed' },
      { id: 'seal', kind: 'use', spots: ['c7_seal'], text: 'Recover Governor Rashan\'s seal from the Choir\'s camp' },
      { id: 'warden', kind: 'warden', text: 'Free Governor Rashan: defeat {warden} (Lv {level})' },
      { id: 'return', kind: 'return', text: 'Tell Tea-seller Mao in Sahl what the soul said' },
    ],
    camps: [{ id: 'c7_camp', at: { from: 'sahl', toward: 'sultan_scarabex', d: 210, flat: 90 }, mob: 'choir_acolyte', n: 5,
      done: ['The camp is broken', 'The brewing pots are cold. No more forgetting tea will go to Sahl from here.'] }],
    spots: [
      { id: 'c7_seal', kind: 'box', at: { from: 'sahl', near: 'c7_camp', d: 3.6 }, label: 'Open the lacquered box',
        done: ['Governor Rashan\'s seal', 'A square of red stone with a crescent cut into it, wrapped in a tea-stained cloth.'] },
    ],
    reward: { items: [['rashan_seal', 1]], mon: 1050, xp: 10500 },
  },
  {
    id: 'c8', n: 8, title: 'Lantern of the Coast', warden: 'leviathan_moray',
    person: { id: 'aki', name: 'Fisherwoman Aki', model: 'fisher', town: 'tidewatch', a: W + 0.14, d: 23.5, tree: 'aki' },
    steps: [
      { id: 'meet', kind: 'talk', text: 'Speak with Fisherwoman Aki in Tidewatch' },
      { id: 'dusk', kind: 'scene', scene: 'c8_shore', text: 'At dusk (16:00 to 22:00), go down to the lantern on the shore below Tidewatch' },
      { id: 'light', kind: 'use', spots: ['c8_lantern'], text: 'Light the lantern on the shore in Hayame\'s place, at dusk (16:00 to 22:00)' },
      { id: 'warden', kind: 'warden', text: 'Free Admiral Kaname: defeat the {warden} (Lv {level})' },
      { id: 'return', kind: 'return', text: 'Tell Fisherwoman Aki in Tidewatch what the soul said' },
    ],
    spots: [
      { id: 'c8_lantern', kind: 'lantern', at: { from: 'tidewatch', shore: true, d: 420 }, label: 'Light the lantern', hours: [16, 22],
        done: ['A lantern on the shore', 'It burns where Hayame lit hers every year. Out past the reef, something goes still.'] },
    ],
    scenes: [{ id: 'c8_shore', at: { from: 'tidewatch', near: 'c8_lantern', d: 3.2 }, r: 14, who: 'ren', tree: 'ren', node: 'shore', hours: [16, 22], unmasked: true,
      shut: 'The lantern post stands cold. Hayame came at dusk.' }],
    reward: { items: [['tide_glass', 1]], mon: 1200, xp: 12000 },
  },
  {
    id: 'c9', n: 9, title: 'Clockmaker of the Ruins', warden: 'unwound_automaton',
    person: { id: 'hina', name: 'Clock-keeper Hina', model: 'monk', town: 'furuhashi', a: BELL + 0.14, d: 24, tree: 'hina' },
    steps: [
      { id: 'meet', kind: 'talk', text: 'Speak with Clock-keeper Hina in Furuhashi' },
      { id: 'wind', kind: 'use', spots: ['c9_clock_streets', 'c9_clock_aqueduct', 'c9_clock_beast'], text: 'Wind Engineer Tokiwa\'s three ruin clocks in the Clockwork Ruins' },
      { id: 'warden', kind: 'warden', text: 'Free Engineer Tokiwa: defeat {warden} (Lv {level})' },
      { id: 'return', kind: 'return', text: 'Tell Clock-keeper Hina in Furuhashi what the soul said' },
    ],
    spots: [
      { id: 'c9_clock_streets', kind: 'clock', at: { from: 'furuhashi', a: 1.5 * Math.PI, d: 170, flat: 40 }, label: 'Wind the clock',
        done: ['The clock in the old streets', 'Its hand jumps, and then it ticks. One of three.'] },
      { id: 'c9_clock_aqueduct', kind: 'clock', at: { from: 'furuhashi', a: Math.PI, d: 200, flat: 40 }, label: 'Wind the clock',
        done: ['The clock by the aqueduct', 'It ticks, slow and loud, as if it were catching its breath.'] },
      { id: 'c9_clock_beast', kind: 'clock', at: { from: 'unwound_automaton', a: 1.05, d: 190, flat: 40 }, label: 'Wind the clock',
        done: ['The clock by the Beast\'s ground', 'It ticks. Somewhere in the ruins, something huge stops circling and listens.'] },
    ],
    reward: { items: [['mainspring', 1]], mon: 1350, xp: 13500 },
  },
  { // nine souls free: the confession (story step 4), then Taku forges the blade of all ten (step 5)
    id: 'c10', n: 10, title: 'The Woman in Grey', warden: null, when: [4, 5], until: 6,
    person: { id: 'hayame', npc: 'hayame', name: 'Master Hayame', model: 'hayame', town: 'emberhearth', a: 0, d: 0, tree: 'hayame' },
    steps: [
      { id: 'confess', kind: 'talk', until: 5, text: 'Return to Master Hayame in Emberhearth. She owes you the truth' },
      { id: 'forge', kind: 'return', who: 'taku', text: 'Bring the nine Soul Embers to Blacksmith Taku in Hinomura' },
    ],
  },
  { // the Spire opens for an hour at dusk; Ren waits at its gate; then the Gardener, and the story moves to step 6
    id: 'c11', n: 11, title: 'The Waking Spire', warden: 'faceless_gardener', when: [5], until: 6,
    person: { id: 'hayame', npc: 'hayame', name: 'Master Hayame', model: 'hayame', town: 'emberhearth', a: 0, d: 0, tree: 'hayame' },
    steps: [
      { id: 'gate', kind: 'duel', duel: 'c11_ren', calm: true, text: 'The Spire opens at dusk: be at its gate in the Duskbloom Vale between 16:00 and 21:00' }, // (calm: the gate is 71 m from the arena's heart, the Shogun would join Ren's fight at 51)
      { id: 'warden', kind: 'warden', text: 'Go up. Free the Shogun: defeat {warden} (Lv {level})' },
    ],
    duels: [{ id: 'c11_ren', at: { from: 'faceless_gardener', toward: 'yugure', d: 85, trail: true }, mob: 'ren_asagiri', name: 'Ren Asagiri', hp: 32000, level: 96, atk: 270,
      yieldAt: 0.12, trigger: 24, intro: 'gate_intro', again: 'gate_again', yielded: 'gate_fall', hours: [16, 21], settled: ['ren_spared', 'ren_ended'],
      shut: 'The gate is shut and its lanterns are dark. The Spire opens at dusk.' }],
    props: [
      { id: 'c11_gate', kind: 'gate', at: { from: 'faceless_gardener', near: 'c11_ren', d: 0 }, step: 5, open: { hours: [16, 21], step: 6, flag: 'duel:c11_ren' } },
      { id: 'c11_mask', kind: 'mask_down', at: { from: 'faceless_gardener', near: 'c11_ren', d: 1.4 }, flag: 'ren_mask_down', step: 5 }, // (spared: where it fell, story.placed)
    ],
  },
  { // the epilogue: back to Hayame, and what became of Ren
    id: 'c12', n: 12, title: 'The Last Oath', warden: null, when: [6, 7], until: 7,
    person: { id: 'hayame', npc: 'hayame', name: 'Master Hayame', model: 'hayame', town: 'emberhearth', a: 0, d: 0, tree: 'hayame' },
    steps: [{ id: 'tell', kind: 'return', text: 'Return to Master Hayame in Emberhearth' }],
    ren: { at: { from: 'emberhearth', a: 1.52 * Math.PI, d: 13 }, flag: 'ren_spared', step: 6 }, // (sweeping the dojo yard)
    props: [ // (ended: his mask on a peg at the Ember shrine, a lantern for the ones she bound and a second one for him)
      { id: 'c12_mask', kind: 'mask', at: { from: 'emberhearth', a: HOKORA + 0.13, d: 18.6 }, flag: 'ren_ended', step: 6 },
      { id: 'c12_lamp1', kind: 'lantern', at: { from: 'emberhearth', a: HOKORA + 0.21, d: 18.8 }, flag: 'ren_ended', step: 6 },
      { id: 'c12_lamp2', kind: 'lantern', at: { from: 'emberhearth', a: HOKORA + 0.05, d: 18.8 }, flag: 'ren_ended', step: 6 },
    ],
  },
];

/** Chapter by id. */
export const CHAPTER_BY_ID: Record<string, Chapter> = Object.fromEntries(CHAPTERS.map(c => [c.id, c]));
