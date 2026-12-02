/**
 * JSON dialogue trees: data types, loading and evaluation.
 * Author: Claude (roadmap step 9).
 *
 * Trees live in src/data/dialogues/<id>.json and are bundled at build time. A tree has:
 *  - speaker / portrait: defaults for its nodes. Both are templates ({speaker}, {model} ... from the context).
 *  - entry: the first rule whose `if` holds picks the start node.
 *  - nodes: { lines, insert?, choices?, set?, effect?, goto? }.
 *    A line is a string or { if, text }. `insert` names a dynamic line source (Story supplies it).
 *    With choices the node waits for one; each choice can have if / set / effect / goto.
 *    Without choices, `set` and `effect` apply when the node ends and `goto` continues the conversation.
 * Conditions (all keys must hold): step (number or list), flag / notFlag (quest flag name), has (item id),
 * at (the step id of the tree's chapter, or a list: "early" before its turn, "done" after; story/Chapters.ts),
 * all (list of conditions). Every text and flag name may use {placeholders} from the context.
 */

export type Cond = { step?: number | number[]; flag?: string; notFlag?: string; has?: string; at?: string | string[]; all?: Cond[] };
export type Line = string | { if: Cond; text: string };
export interface Choice { id: string; text: string; if?: Cond; set?: Record<string, unknown>; effect?: string; goto?: string }
export interface DNode { speaker?: string; lines: Line[]; insert?: string; choices?: Choice[]; set?: Record<string, unknown>; effect?: string; goto?: string }
export interface Tree { id: string; speaker: string; portrait?: string | null; entry: { if?: Cond; goto: string }[]; nodes: Record<string, DNode> }

/** What conditions and templates are evaluated against. */
export interface DialogueContext {
  step: number;
  /** Step id of the chapter this tree belongs to (story/Chapters.ts at()); undefined for trees without one. */
  at?: string;
  flags: Record<string, unknown>;
  has(item: string): boolean;
  /** Template values ({name}, {kills}, {npc}, ...). */
  vars: Record<string, string | number>;
}

const files = import.meta.glob('../data/dialogues/*.json', { eager: true, import: 'default' }) as Record<string, Tree>;
/** All bundled trees by id. */
export const TREES: Record<string, Tree> = Object.fromEntries(Object.values(files).map(t => [t.id, t]));

/** Replace {key} placeholders from ctx.vars (unknown keys are left as they are). */
export function fill(text: string, ctx: DialogueContext): string {
  return text.replace(/\{(\w+)\}/g, (m, k) => (k in ctx.vars ? String(ctx.vars[k]) : m));
}

/** Whether a condition holds (a missing condition always does). */
export function test(c: Cond | undefined, ctx: DialogueContext): boolean {
  if (!c) return true;
  if (c.step != null && !(Array.isArray(c.step) ? c.step.includes(ctx.step) : c.step === ctx.step)) return false;
  if (c.flag && !ctx.flags[fill(c.flag, ctx)]) return false;
  if (c.notFlag && ctx.flags[fill(c.notFlag, ctx)]) return false;
  if (c.has && !ctx.has(c.has)) return false;
  if (c.at != null && !(Array.isArray(c.at) ? c.at : [c.at]).includes(ctx.at ?? '')) return false;
  if (c.all && !c.all.every(x => test(x, ctx))) return false;
  return true;
}

/** Start node id of a tree for this context (its first matching entry rule), or null. */
export function entryNode(tree: Tree, ctx: DialogueContext): string | null {
  return tree.entry.find(e => test(e.if, ctx))?.goto ?? null;
}

/** A node's visible lines (conditions applied, templates filled). `insert` lines are added by the caller. */
export function linesOf(node: DNode, ctx: DialogueContext): string[] {
  return node.lines.filter(l => typeof l === 'string' || test(l.if, ctx)).map(l => fill(typeof l === 'string' ? l : l.text, ctx));
}

/** A node's available choices, with their text filled in. */
export function choicesOf(node: DNode, ctx: DialogueContext): Choice[] {
  return (node.choices ?? []).filter(c => test(c.if, ctx)).map(c => ({ ...c, text: fill(c.text, ctx) }));
}

/** Apply a `set` map to the flags (flag names are templates, e.g. "fed:{npc}"). */
export function applySet(set: Record<string, unknown> | undefined, ctx: DialogueContext) {
  if (set) for (const [k, v] of Object.entries(set)) ctx.flags[fill(k, ctx)] = v;
}
