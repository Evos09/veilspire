// Builds the game's recorded sound effects (public/assets/audio/*.webm + sounds.json) from the downloaded source files
// listed in assets_src/LICENSES_AUDIO.md: each bank's takes are cut out of their recordings (by time, or the Nth hit
// found in a recording of several), trimmed, pitched, filtered, layered, loudness-matched and peak-limited, then all the
// takes of a group are laid end to end in one mono file (a sprite: one request and one decode per group) and encoded
// to Opus with ffmpeg. sounds.json says where every take of every bank starts and how long it is.
//
// Usage:
//   node tools/build_audio.mjs <downloads>                 build everything into public/assets/audio
//   node tools/build_audio.mjs <downloads> --inspect key…   print each source's length, peak and the hits found in it
// <downloads> holds kenney_impact/ and kenney_rpg/ (the unzipped Kenney packs, any depth), mixkit/<id>.wav and
// bsb/<id>.ogg (BigSoundBank). Source keys: ki:<file> (Kenney Impact Sounds), kr:<file> (Kenney RPG Audio), mx:<id>
// (Mixkit), bsb:<id> (BigSoundBank). Needs ffmpeg with libopus on the PATH.
// Author: Claude.
import { spawnSync } from 'node:child_process';
import { readdirSync, statSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, basename } from 'node:path';
import { RECIPE } from './audio_recipe.mjs';

const SR = 48000, GAP = 0.06; // Hz; s of silence between takes in a sprite (Opus frames and decoder delay never bleed one take into the next)
const [root, flag, ...keys] = process.argv.slice(2);
if (!root) { console.error('usage: node tools/build_audio.mjs <downloads> [--inspect key...]'); process.exit(1); }

// ---------------------------------------------------------------- sources
const files = new Map(); // 'ki:footstep_grass_000' -> path
function index(dir, prefix) {
  let list; try { list = readdirSync(dir); } catch { return; }
  for (const f of list) {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) index(p, prefix);
    else if (/\.(ogg|wav|mp3|flac)$/i.test(f)) files.set(prefix + basename(f).replace(/\.[^.]+$/, ''), p);
  }
}
index(join(root, 'kenney_impact'), 'ki:'); index(join(root, 'kenney_rpg'), 'kr:'); index(join(root, 'mixkit'), 'mx:'); index(join(root, 'bsb'), 'bsb:');
const pcm = new Map();
/** The whole recording, mono at 48 kHz, as floats (decoded once by ffmpeg). */
function load(key) {
  if (pcm.has(key)) return pcm.get(key);
  const p = files.get(key); if (!p) throw new Error(`no source file for ${key}`);
  const r = spawnSync('ffmpeg', ['-v', 'error', '-i', p, '-ac', '1', '-ar', String(SR), '-f', 'f32le', '-'], { maxBuffer: 1 << 30 });
  if (r.status !== 0) throw new Error(`ffmpeg could not decode ${p}: ${r.stderr}`);
  const b = r.stdout, a = new Float32Array(b.buffer, b.byteOffset, b.length / 4).slice();
  pcm.set(key, a); return a;
}

// ---------------------------------------------------------------- analysis
const db = v => (20 * Math.log10(Math.max(1e-9, v))).toFixed(1);
/** 5 ms peak envelope. */
function envelope(a) {
  const w = Math.round(SR * 0.005), n = Math.ceil(a.length / w), e = new Float32Array(n);
  for (let i = 0; i < n; i++) { let m = 0; for (let j = i * w, k = Math.min(a.length, j + w); j < k; j++) m = Math.max(m, Math.abs(a[j])); e[i] = m; }
  return e;
}
/**
 * Where the separate hits of a recording start (footsteps, hooves, punches): the envelope jumps to over `rel` of the
 * loudest hit and to over 4x its quietest in the 60 ms before, at least `gap` s after the last one. Seconds, with each hit's peak.
 */
function onsets(a, rel = 0.2, gap = 0.12) {
  const e = envelope(a), top = Math.max(...e), out = [];
  let last = -1e9;
  for (let i = 12; i < e.length; i++) {
    if (e[i] < top * rel) continue;
    let lo = Infinity; for (let k = i - 12; k < i; k++) lo = Math.min(lo, e[k]);
    if (e[i] < lo * 4 || (i - last) * 0.005 < gap) continue;
    let pk = 0; for (let k = i; k < Math.min(e.length, i + 40); k++) pk = Math.max(pk, e[k]);
    // (back up to where it started rising)
    let s = i; while (s > 0 && e[s - 1] > lo * 1.5 && e[s - 1] < e[s] * 1.05) s--;
    out.push({ t: s * 0.005, peak: pk }); last = i;
  }
  return out;
}
if (flag === '--inspect') {
  for (const k of keys) {
    const a = load(k), e = envelope(a), top = Math.max(...e);
    const on = onsets(a);
    console.log(`${k}: ${(a.length / SR).toFixed(2)} s, peak ${db(top)} dB, ${on.length} hits: ${on.slice(0, 40).map(o => `${o.t.toFixed(2)}(${db(o.peak)})`).join(' ')}`);
  }
  process.exit(0);
}

// ---------------------------------------------------------------- shaping one take
/** Resample by `rate` (>1 higher and shorter, like playing a tape faster); cubic. */
function resample(a, rate) {
  if (rate === 1) return a;
  const n = Math.floor(a.length / rate), o = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = i * rate, j = Math.floor(x), f = x - j, p0 = a[j - 1] ?? 0, p1 = a[j] ?? 0, p2 = a[j + 1] ?? 0, p3 = a[j + 2] ?? 0;
    o[i] = p1 + 0.5 * f * (p2 - p0 + f * (2 * p0 - 5 * p1 + 4 * p2 - p3 + f * (3 * (p1 - p2) + p3 - p0)));
  }
  return o;
}
/** RBJ biquad, in place. */
function biquad(a, type, f0, q = 0.707) {
  const w = 2 * Math.PI * f0 / SR, c = Math.cos(w), s = Math.sin(w), al = s / (2 * q);
  let b0, b1, b2; const a0 = 1 + al, a1 = -2 * c, a2 = 1 - al;
  if (type === 'lp') { b0 = (1 - c) / 2; b1 = 1 - c; b2 = (1 - c) / 2; } else { b0 = (1 + c) / 2; b1 = -(1 + c); b2 = (1 + c) / 2; }
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < a.length; i++) { const x = a[i], y = (b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2) / a0; x2 = x1; x1 = x; y2 = y1; y1 = y; a[i] = y; }
  return a;
}
/** Cut [t, t + len) out of a recording (len null: to the end). */
const cut = (a, t, len) => a.slice(Math.max(0, Math.round(t * SR)), len == null ? a.length : Math.min(a.length, Math.round((t + len) * SR)));
/** Drop the quiet lead-in (under -40 dB of the peak, less 4 ms) and the tail once it stays under `tail` dB of it. */
function trim(a, tail = -46) {
  let pk = 0; for (const v of a) pk = Math.max(pk, Math.abs(v));
  const on = pk * 0.01, off = pk * Math.pow(10, tail / 20);
  let s = 0; while (s < a.length && Math.abs(a[s]) < on) s++;
  s = Math.max(0, s - Math.round(SR * 0.004));
  let e = a.length - 1; while (e > s && Math.abs(a[e]) < off) e--;
  return a.slice(s, Math.min(a.length, e + Math.round(SR * 0.01)));
}
/** Fade in over `fi` s and out over `fo` s (raised cosine). */
function fade(a, fi, fo) {
  const ni = Math.min(a.length, Math.round(fi * SR)), no = Math.min(a.length, Math.round(fo * SR));
  for (let i = 0; i < ni; i++) a[i] *= 0.5 - 0.5 * Math.cos(Math.PI * i / ni);
  for (let i = 0; i < no; i++) a[a.length - 1 - i] *= 0.5 - 0.5 * Math.cos(Math.PI * i / no);
  return a;
}
/** Loudness of the loud part: RMS over the 50 ms windows within 12 dB of the loudest one. */
function loudness(a) {
  const w = Math.round(SR * 0.05), r = [];
  for (let i = 0; i + w <= a.length || (i === 0 && a.length); i += w) { let s = 0, k = Math.min(a.length, i + w); for (let j = i; j < k; j++) s += a[j] * a[j]; r.push(Math.sqrt(s / Math.max(1, k - i))); if (k >= a.length) break; }
  const top = Math.max(...r), loud = r.filter(v => v > top / 4);
  return Math.sqrt(loud.reduce((s, v) => s + v * v, 0) / loud.length);
}
/**
 * One take from its spec: { src, at?, len?, hit? (the Nth hit found: at = its start), rate?, hp?, lp?, gain?, rev? (reversed),
 * mix?: [more specs, each with its own delay `d` s and gain] }.
 */
function take(spec) {
  let a = load(spec.src);
  if (spec.hit != null) {
    const on = onsets(a, spec.rel ?? 0.2, spec.gap ?? 0.12), h = on[spec.hit];
    if (!h) throw new Error(`${spec.src}: no hit #${spec.hit} (found ${on.length})`);
    const next = on[spec.hit + 1]?.t ?? a.length / SR;
    a = cut(a, Math.max(0, h.t - 0.005), Math.min(spec.len ?? 9, next - h.t - 0.01));
  } else a = cut(a, spec.at ?? 0, spec.len ?? null);
  if (spec.rev) a.reverse();
  a = trim(a, spec.tail ?? -46);
  a = resample(a, spec.rate ?? 1);
  if (spec.hp) biquad(a, 'hp', spec.hp); if (spec.lp) biquad(a, 'lp', spec.lp);
  if (spec.gain) for (let i = 0; i < a.length; i++) a[i] *= spec.gain;
  for (const m of spec.mix ?? []) { // layers: summed in at their delay
    const b = take({ ...m, mix: undefined }), off = Math.round((m.d ?? 0) * SR), len = Math.max(a.length, off + b.length), o = new Float32Array(len);
    o.set(a); for (let i = 0; i < b.length; i++) o[off + i] += b[i]; a = o;
  }
  if (spec.max) a = a.slice(0, Math.round(spec.max * SR));
  return fade(a, 0.002, Math.min(0.03, a.length / SR * 0.2));
}

// ---------------------------------------------------------------- build
const out = 'public/assets/audio'; mkdirSync(out, { recursive: true });
const manifest = { v: 1, groups: {}, banks: {} };
let bytes = 0, seconds = 0;
for (const [group, banks] of Object.entries(RECIPE)) {
  const parts = [], clips = {}; let t = 0;
  for (const [bank, def] of Object.entries(banks)) {
    // every take of a bank to the same loudness (def.lufs-ish: RMS dBFS of the loud part), no peak over -1 dBFS
    const target = Math.pow(10, (def.level ?? -18) / 20), list = [];
    for (const spec of def.takes) {
      const a = take(spec), l = loudness(a);
      let k = target / Math.max(1e-6, l), pk = 0; for (const v of a) pk = Math.max(pk, Math.abs(v));
      k = Math.min(k, 0.89 / Math.max(1e-6, pk)) * (spec.vol ?? 1);
      for (let i = 0; i < a.length; i++) a[i] *= k;
      parts.push(a, new Float32Array(Math.round(GAP * SR)));
      list.push([+t.toFixed(4), +(a.length / SR).toFixed(4)]); t += a.length / SR + GAP;
    }
    clips[bank] = list;
  }
  const n = parts.reduce((s, p) => s + p.length, 0), all = new Float32Array(n); let o = 0;
  for (const p of parts) { all.set(p, o); o += p.length; }
  const file = `${group}.webm`;
  const r = spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'f32le', '-ar', String(SR), '-ac', '1', '-i', '-', '-c:a', 'libopus', '-b:a', '56k', '-vbr', 'on', '-application', 'audio', '-frame_duration', '10', join(out, file)], { input: Buffer.from(all.buffer) });
  if (r.status !== 0) throw new Error(`ffmpeg could not encode ${file}: ${r.stderr}`);
  const size = statSync(join(out, file)).size; bytes += size; seconds += n / SR;
  manifest.groups[group] = file;
  for (const [bank, list] of Object.entries(clips)) manifest.banks[bank] = { g: group, c: list };
  console.log(`${file}: ${Object.keys(clips).length} banks, ${Object.values(clips).reduce((s, l) => s + l.length, 0)} takes, ${(n / SR).toFixed(1)} s, ${(size / 1024).toFixed(0)} KB`);
}
writeFileSync(join(out, 'sounds.json'), JSON.stringify(manifest));
console.log(`total ${seconds.toFixed(1)} s of sound in ${(bytes / 1024).toFixed(0)} KB`);
