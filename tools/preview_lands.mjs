// Draws the whole 10 km world (the far bake's first pass) to a PNG for checking the lie of the Outer Lands without the
// game: node tools/preview_lands.mjs out.png [texels]. Author: Claude.
import { writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import { bakeRows } from '../src/world/bake.worker.js';
import { OUTER } from '../src/data/lands.js';

const out = process.argv[2] || 'lands.png', N = +(process.argv[3] || 512), ext = { ...OUTER, half: OUTER.size / 2, full: true };
const t0 = Date.now(), r = bakeRows(0, N, null, N, ext);
console.log(`first pass ${N}x${N} in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
const px = Buffer.alloc(N * (N * 3 + 1));
for (let j = 0; j < N; j++) {
  px[j * (N * 3 + 1)] = 0;
  for (let i = 0; i < N; i++) {
    const k = j * N + i, h = r.height[k], o = j * (N * 3 + 1) + 1 + i * 3;
    let c;
    if (h < 0) c = [20, 60 + Math.max(-40, h) * 0.8, 110 + Math.max(-40, h) * 1.2];
    else { const g = [r.ground[k * 4], r.ground[k * 4 + 1], r.ground[k * 4 + 2]], l = Math.min(1.6, 0.75 + h / 500); c = g.map(v => Math.min(255, v * l)); if (h > 330) c = [235, 238, 245]; }
    const dx = i ? r.height[k] - r.height[k - 1] : 0; c = c.map(v => Math.max(0, Math.min(255, v + dx * 1.5)));
    const wx = (i + 0.5) / N * ext.size - ext.half, wz = (j + 0.5) / N * ext.size - ext.half, step = ext.size / N; // a line every km (every 500 m fainter)
    if (process.env.GRID && (Math.abs(((wx % 500) + 500) % 500) < step || Math.abs(((wz % 500) + 500) % 500) < step)) c = c.map(v => v * (Math.abs(((wx % 1000) + 1000) % 1000) < step || Math.abs(((wz % 1000) + 1000) % 1000) < step ? 0.45 : 0.75));
    px[o] = c[0]; px[o + 1] = c[1]; px[o + 2] = c[2];
  }
}
const crc = b => { let c, t = []; for (let n = 0; n < 256; n++) { c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } c = 0xffffffff; for (const x of b) c = t[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (type, data) => { const l = Buffer.alloc(4); l.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };
const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(N, 0); ihdr.writeUInt32BE(N, 4); ihdr[8] = 8; ihdr[9] = 2;
writeFileSync(out, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(px)), chunk('IEND', Buffer.alloc(0))]));
console.log('wrote', out);
