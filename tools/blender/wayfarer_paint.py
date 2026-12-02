"""
Repaint the wayfarer's baked colour after assets_src/concepts/player_ref.png (Author: Claude). Called by
build_wayfarer.py's paint stage; system Python with numpy + PIL.

The scan baked onto the game mesh is almost black all over (its cloth averages 19/255). The reference is charcoal
with brown wear, and its landmarks are the colours that break up the dark: a grey-white sash, a brown rope belt and
tassel, crossed leather straps on the chest, brown bracers, a banded hem, brown cord crossed over the shins and a
darker brown kasa. Every texel knows where it lies on the body (bake_position.npy: the low mesh's own position per
texel; bake_facing.npy: its normal), so each region is a mask in body space: no seams between UV islands, and the
patterns (straps, bands, cords, wear) are laid out in metres on the body. The scan's own light and dark within a
region are kept as detail; only its colour and level change.

Usage: python wayfarer_paint.py <work dir> [--debug]   (--debug: flat colours per region, for checking the masks)
Reads <work>/bake_albedo.png, bake_position.npy, bake_facing.npy, layout.json; writes <work>/albedo.jpg.
"""
import json
import sys

import numpy as np
from PIL import Image

WORK = sys.argv[1]
DEBUG = '--debug' in sys.argv
LAYOUT = json.load(open(f'{WORK}/layout.json'))
TEX = LAYOUT['tex']

A = np.asarray(Image.open(f'{WORK}/bake_albedo.png').convert('RGB'), np.float32) / 255
P = np.load(f'{WORK}/bake_position.npy') * 3 - 1    # (baked as (p + 1) / 3)
F = np.load(f'{WORK}/bake_facing.npy') * 2 - 1      # (baked as (n + 1) / 2)
valid = P[..., 2] > -0.5                              # (texels no face covers stay at -1)
ix = np.flatnonzero(valid.ravel())
c = A.reshape(-1, 3)[ix].copy(); p = P.reshape(-1, 3)[ix]; nf = F.reshape(-1, 3)[ix]
x, y, z = p[:, 0], p[:, 1], p[:, 2]                   # Blender: +x the body's left, -y its front, z up (feet at 0)
lum = c @ np.array([0.299, 0.587, 0.114], np.float32)


# ------------------------------------------------------------------ helpers
def smooth(a, b, v): t = np.clip((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t)


def seg(a, b):
    """Distance from every texel to the segment a-b, and how far along it (0 at a, 1 at b)."""
    a, b = np.array(a, np.float32), np.array(b, np.float32); ab = b - a
    t = np.clip((p - a) @ ab / (ab @ ab), 0, 1)
    return np.linalg.norm(a + t[:, None] * ab - p, axis=1), t


def noise(q, seed=0):
    """3D value noise, 0..1 (trilinear between hashed lattice values)."""
    i = np.floor(q).astype(np.int64); f = q - i; f = f * f * (3 - 2 * f)
    def h(dx, dy, dz):
        v = (i[:, 0] + dx) * 73856093 ^ (i[:, 1] + dy) * 19349663 ^ (i[:, 2] + dz) * 83492791 ^ seed * 2654435761
        v = (v ^ (v >> 13)) * 1274126177
        return ((v ^ (v >> 16)) & 0xffff).astype(np.float32) / 65535
    fx, fy, fz = f[:, 0], f[:, 1], f[:, 2]
    l = lambda a, b, t: a + (b - a) * t
    return l(l(l(h(0, 0, 0), h(1, 0, 0), fx), l(h(0, 1, 0), h(1, 1, 0), fx), fy),
             l(l(h(0, 0, 1), h(1, 0, 1), fx), l(h(0, 1, 1), h(1, 1, 1), fx), fy), fz)


def fbm(q, octaves=4, seed=0):
    s, amp, tot = 0, 1.0, 0
    for k in range(octaves): s = s + noise(q * 2 ** k, seed + k) * amp; tot += amp; amp *= 0.5
    return s / tot


def tone(mask, col, lo=0.6, hi=1.4, ref=None):
    """Recolour a region to `col` (sRGB 0..1), keeping the scan's own light and dark there as detail: a texel as
    bright as the region's median gets col, darker / brighter ones down to lo x / up to hi x."""
    if not mask.any(): return
    m = np.median(lum[mask]) if ref is None else ref
    k = np.clip(lum[mask] / max(m, 1e-3), lo, hi)
    c[mask] = np.clip(np.array(col, np.float32) * k[:, None], 0, 1)


# ------------------------------------------------------------------ regions (rig_ronin.BONES: the scan's joints)
r_axis = np.hypot(x, y + 0.03)                                  # from the body's axis
r_hat = np.hypot(x, y + 0.1)
d_head, _ = seg((0, -0.09, 1.55), (0, -0.1, 1.8))
orange = (c[:, 0] > 0.2) & (c[:, 0] > c[:, 1] * 1.18) & (c[:, 1] > c[:, 2] * 1.02)
hair = (d_head < 0.14) & (z > 1.62) & (z < 1.87) & (r_hat < 0.15) & ~orange   # (under the kasa)
hat = ((z > 1.78) | ((z > 1.64) & (r_hat > 0.16))) & ~hair
knob = hat & (z > 1.935) & (r_hat < 0.06)
hand = {s: seg(((0.275 if s == 'L' else -0.305), -0.12, 0.93), ((0.29 if s == 'L' else -0.32), -0.13, 0.78)) for s in 'LR'}
fore = {s: seg(((0.27 if s == 'L' else -0.3), -0.1, 1.19), ((0.275 if s == 'L' else -0.305), -0.12, 0.93)) for s in 'LR'}
shin = {s: seg(((0.22 if s == 'L' else -0.22), -0.07, 0.47), ((0.29 if s == 'L' else -0.29), -0.03, 0.1)) for s in 'LR'}
thigh = {s: seg(((0.1 if s == 'L' else -0.1), -0.03, 0.95), ((0.22 if s == 'L' else -0.22), -0.07, 0.47)) for s in 'LR'}
near_hand = ((hand['L'][0] < 0.07) | (hand['R'][0] < 0.07)) & (z < 0.955)
skin = ~hat & orange & (((d_head < 0.13) & (z > 1.6)) | near_hand)
sword = (x > -0.12) & (x < 0.24) & (y < -0.26) & (z > 1.1) & (z < 1.45)
glove = ~skin & near_hand & ~sword
bracer = np.zeros_like(glove); along = np.zeros_like(z)
for s in 'LR':
    d, t = fore[s]; m = (d < 0.068) & (t > 0.3); bracer |= m; along[m] = t[m]
bracer &= ~glove & ~skin & ~sword
scarf = ~hat & ~hair & ~skin & (z > 1.42) & (z < 1.8) & (np.hypot(x, y + 0.06) < 0.24)
out_facing = (nf[:, 0] * x + nf[:, 1] * (y + 0.03)) / np.maximum(r_axis, 1e-3)   # (a surface facing away from the body's axis)
sash = (z > 1.07) & (z < 1.215) & (r_axis < 0.228) & (y < 0.06) & (out_facing > 0.1) & ~sword & ~bracer & ~glove   # (round the back it is under the poncho)
feet = (z < 0.1)
wraps = np.zeros_like(feet)
for s in 'LR':
    d, t = shin[s]; wraps |= (d < 0.1) & (z > 0.09) & (z < 0.4)
wraps &= ~feet
chest = ~scarf & ~sash & ~sword & (z > 1.2) & (z < 1.47) & (np.abs(x) < 0.2) & (y < -0.04) & (nf[:, 1] < -0.15)
tassel = (np.abs(x - 0.02) < 0.045) & (y < -0.16) & (z > 0.8) & (z < 1.12) & ~sword & (lum > 0.085)   # (the scan's: light cord under the ring)
knot = (np.abs(x - 0.0) < 0.075) & (y < -0.2) & (z > 1.09) & (z < 1.22) & ~sword
brass = knot & (c[:, 0] > 0.16) & (c[:, 0] > c[:, 2] * 1.5)   # (the ring the katana goes through)
legs = np.zeros_like(feet)
for s in 'LR': legs |= (thigh[s][0] < 0.2) | (shin[s][0] < 0.17)
legs &= (z < 0.75) & ~wraps & ~feet
cloth = ~(hat | hair | skin | glove | bracer | scarf | sash | feet | wraps | sword | tassel | legs)

def axis_frame(a, b):
    """Along the segment a-b (m from a) and the angle round it (0 at the front), for patterns wound round a limb."""
    a, b = np.array(a, np.float32), np.array(b, np.float32); ax = (b - a) / np.linalg.norm(b - a)
    fw = np.array([0, -1, 0], np.float32); fw = fw - ax * (fw @ ax); fw /= np.linalg.norm(fw); rt = np.cross(ax, fw)
    v = p - a; s = v @ ax; v = v - s[:, None] * ax
    return s, np.arctan2(v @ rt, v @ fw)


def paint():
    q = p.astype(np.float32)
    grain = 0.82 + 0.36 * fbm(q * 40, 3, 7)                     # (fine mottling: the reference's painted grime)
    wear = smooth(0.5, 0.74, fbm(q * 5.5, 4, 1))               # (broad brown wear patches)
    dust = smooth(0.62, 0.15, z) * smooth(0.4, 0.7, fbm(q * 9, 3, 3))  # (dust toward the hems)
    # cloth: charcoal (the scan's 19/255 lifted to ~38: lighter read as pale grey under the open sky) with brown wear,
    # the hakama a shade darker
    for m, gain, lift, worn in ((cloth, 1.6, 0.022, 0.75), (legs, 1.45, 0.02, 0.45), (scarf, 1.6, 0.03, 0.5)):
        k = c[m] * gain + lift
        k *= grain[m, None]
        w = wear[m] * worn
        k = k * (1 - w[:, None]) + k * np.array([1.55, 1.12, 0.72], np.float32) * w[:, None] + np.array([0.035, 0.022, 0.01]) * w[:, None]
        k *= np.array([1.06, 1.0, 0.9], np.float32)                 # (warm charcoal: the sky's blue light cools it)
        d = dust[m] * 0.2; k = k * (1 - d[:, None]) + np.array([0.24, 0.215, 0.185], np.float32) * (k.mean(1, keepdims=True) / 0.15) * d[:, None]
        c[m] = np.clip(k, 0, 1)
    # the banded hem of the robe and poncho (knee height): two light rules round a row of lozenges
    band = cloth & (z > 0.53) & (z < 0.625)
    s = (z[band] - 0.53) / 0.095; th = np.arctan2(x[band], -(y[band] + 0.03)) * 0.3 / 0.035   # (one lozenge every 3.5 cm round)
    rule = ((s > 0.06) & (s < 0.16)) | ((s > 0.84) & (s < 0.94))
    loz = np.abs((th % 1) - 0.5) * 1.2 + np.abs(s - 0.5) * 1.6 < 0.42
    inner = np.abs((th % 1) - 0.5) * 1.2 + np.abs(s - 0.5) * 1.6 < 0.2
    sub = np.flatnonzero(band)
    worn = fbm(q[sub] * 14, 3, 11) > 0.38                       # (worn through in places, like the painting)
    lit = (rule | (loz & ~inner)) & (s > 0) & (s < 1) & worn
    c[sub[lit]] = np.clip(np.array([0.36, 0.3, 0.23], np.float32) * np.clip(lum[sub[lit]] / 0.06, 0.6, 1.4)[:, None] * grain[sub[lit], None], 0, 1)
    c[sub[(s > 0.16) & (s < 0.84) & ~lit]] *= np.array([1.12, 1.0, 0.86], np.float32)  # (the band's ground, a little warmer)
    # kasa: weathered brown straw, the crown knob dark; the hair under it dark
    c[hat] = np.clip(c[hat] * np.array([0.88, 0.71, 0.52], np.float32) * (0.8 + 0.35 * fbm(q[hat] * 12, 2, 5))[:, None], 0, 1)
    tone(knob, (0.085, 0.065, 0.05), 0.6, 1.5)
    tone(hair, (0.05, 0.045, 0.045), 0.6, 1.6)
    # gloves: dark leather (fingers stay bare); bracers: brown leather bound with darker straps
    c[glove] = np.clip(c[glove] * 1.25 + np.array([0.02, 0.015, 0.012]), 0, 1)
    tone(bracer, (0.3, 0.19, 0.11), 0.55, 1.5)
    bi = np.flatnonzero(bracer); t = along[bi] * 0.26                   # (m along the forearm from the elbow)
    for t0 in (0.12, 0.165, 0.21, 0.245):
        e = np.abs(t - t0)
        c[bi[e < 0.009]] = np.clip(np.array([0.11, 0.07, 0.045], np.float32) * np.clip(lum[bi[e < 0.009]] / 0.07, 0.7, 1.3)[:, None], 0, 1)
        c[bi[(e >= 0.009) & (e < 0.0115)]] = np.array([0.42, 0.3, 0.18], np.float32)   # (the strap's lit edge)
    # the sash: grey-white wraps
    tone(sash, (0.54, 0.54, 0.52), 0.55, 1.35)
    c[sash] *= grain[sash, None] * 0.25 + 0.78
    # the brown rope belt along the sash's lower edge, its strands twisted
    rope = sash & (z < 1.106)
    ri = np.flatnonzero(rope); arc = np.arctan2(x[ri], -(y[ri] + 0.03)) * 0.2
    tw = np.sin((arc / 0.011 + (z[ri] - 1.07) / 0.009) * 2 * np.pi) * 0.5 + 0.5
    c[ri] = np.clip(np.array([0.34, 0.22, 0.13], np.float32)[None] * (0.55 + 0.6 * tw)[:, None] * grain[ri, None], 0, 1)
    c[sash & (np.abs(z - 1.107) < 0.0025)] *= 0.45                # (its shadow on the sash)
    # the knot (brown rope), the brass ring through it, the tassel hanging below
    tone(knot & ~brass, (0.34, 0.22, 0.13), 0.55, 1.5)
    tone(brass, (0.66, 0.5, 0.25), 0.7, 1.4)
    tone(tassel, (0.36, 0.23, 0.13), 0.6, 1.5)
    # crossed leather straps on the chest, a brass ring where they cross
    ci = np.flatnonzero(chest); cx, cz = x[ci], z[ci]
    on = np.zeros(len(ci), bool); edge = np.zeros(len(ci), bool)
    for (x0, z0), (x1, z1) in (((0.17, 1.47), (-0.12, 1.2)), ((-0.17, 1.47), (0.12, 1.2))):
        dx, dz = x1 - x0, z1 - z0; L = np.hypot(dx, dz); d = np.abs((cx - x0) * dz - (cz - z0) * dx) / L
        on |= d < 0.016; edge |= (d >= 0.016) & (d < 0.02)
    c[ci[on]] = np.clip(np.array([0.3, 0.19, 0.11], np.float32) * grain[ci[on], None] * np.clip(lum[ci[on]] / 0.08, 0.7, 1.3)[:, None], 0, 1)
    c[ci[edge]] = np.array([0.08, 0.05, 0.035], np.float32)
    rr = np.hypot(cx - 0.0, cz - 1.335)
    c[ci[(rr > 0.012) & (rr < 0.021)]] = np.array([0.62, 0.48, 0.24], np.float32)
    # shins: dark wraps under brown cord crossed round them, tied off at the top
    for sd in 'LR':
        a = ((0.22 if sd == 'L' else -0.22), -0.07, 0.47); b = ((0.29 if sd == 'L' else -0.29), -0.03, 0.1)
        m = wraps & (shin[sd][0] < 0.1)
        sa, ang = axis_frame(a, b); sa, ang = sa[m], ang[m]
        c[m] = np.clip(c[m] * 1.5 + 0.02, 0, 1)
        u1 = sa / 0.075 + ang / (2 * np.pi); u2 = sa / 0.075 - ang / (2 * np.pi)
        cord = (np.abs(u1 % 1 - 0.5) < 0.1) | (np.abs(u2 % 1 - 0.5) < 0.1) | (np.abs(z[m] - 0.375) < 0.012)
        groove = ~cord & ((np.abs(u1 % 1 - 0.5) < 0.13) | (np.abs(u2 % 1 - 0.5) < 0.13))
        mi = np.flatnonzero(m)
        c[mi[cord]] = np.clip(np.array([0.4, 0.28, 0.17], np.float32) * grain[mi[cord], None] * np.clip(lum[mi[cord]] / 0.06, 0.75, 1.3)[:, None], 0, 1)
        c[mi[groove]] *= 0.55
    # sandals and tabi: a little lift so they read
    c[feet] = np.clip(c[feet] * 1.3 + 0.01, 0, 1)
    c[sword] = np.clip(c[sword] * 1.15, 0, 1)
    paint_swatches()


def paint_swatches():
    """The added parts' swatches (build_wayfarer.SWATCH), written straight into the atlas."""
    rng = np.random.default_rng(3)
    for name, (u0, v0, u1, v1) in LAYOUT['swatch'].items():
        X0, X1 = int(u0 * TEX), int(u1 * TEX); Y0, Y1 = int((1 - v1) * TEX), int((1 - v0) * TEX)   # (image rows run top-down)
        h, w = Y1 - Y0, X1 - X0; yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
        n = rng.random((h, w)).astype(np.float32)
        if name == 'cord':      # dark cord: a twist every few texels
            col = np.array([0.1, 0.075, 0.06]) * (0.75 + 0.5 * (np.sin((xx * 0.9 + yy * 0.6)) * 0.5 + 0.5))[..., None]
        elif name == 'tassel':  # tassel threads: fine vertical lines, brown-black
            col = np.array([0.16, 0.11, 0.075]) * (0.6 + 0.8 * (np.sin(xx * 2.1) * 0.5 + 0.5) * (0.7 + 0.3 * n))[..., None]
        elif name in ('pouch', 'flap'):  # olive-brown canvas, worn; the flap's edge stitched
            base = np.array([0.27, 0.25, 0.15]) if name == 'pouch' else np.array([0.24, 0.22, 0.13])
            col = base * (0.75 + 0.35 * n)[..., None] * (0.9 + 0.1 * np.sin(yy * 1.7))[..., None]
            if name == 'flap': col[(np.abs(yy - h * 0.15) < 1.5) & ((xx // 4) % 2 == 0)] = (0.5, 0.45, 0.32)
        elif name == 'rope':    # brown rope: diagonal strands
            col = np.array([0.33, 0.21, 0.12]) * (0.55 + 0.6 * (np.sin((xx * 1.1 + yy * 0.8)) * 0.5 + 0.5) * (0.8 + 0.2 * n))[..., None]
        elif name == 'brass':
            col = np.array([0.66, 0.5, 0.25]) * (0.8 + 0.3 * n)[..., None]
        elif name == 'mask':    # the face mask: the scarf's own charcoal (its median as painted above), woven, a little brown wear
            weave = 0.8 + 0.2 * (np.sin(xx * 1.6) * np.sin(yy * 1.6) * 0.5 + 0.5)
            wear = np.clip((np.sin(xx * 0.05 + 1.3) + np.sin(yy * 0.07 + xx * 0.02)) * 0.5 - 0.2, 0, 1)
            base = np.median(c[scarf], 0) if scarf.any() else np.array([0.09, 0.085, 0.08])
            col = (base * (weave * (0.85 + 0.3 * n))[..., None]) * (1 - wear[..., None] * 0.35) + base * np.array([1.5, 1.15, 0.8]) * wear[..., None] * 0.35
        out2d[Y0:Y1, X0:X1] = np.clip(col, 0, 1)


def lay_head(img, path):
    """The head's own bake (build_wayfarer.py head stage) into its box of the atlas: what the bake covered (alpha)."""
    import os
    if 'head_box' not in LAYOUT or not os.path.exists(path): return img
    u0, v0, u1, v1 = LAYOUT['head_box']
    X0, X1 = int(u0 * TEX), int(np.ceil(u1 * TEX)); Y0, Y1 = int((1 - v1) * TEX), int(np.ceil((1 - v0) * TEX))
    h = np.asarray(Image.open(path).convert('RGBA'), np.float32) / 255
    a = np.zeros((TEX, TEX), bool); a[Y0:Y1, X0:X1] = h[Y0:Y1, X0:X1, 3] > 0.5
    img = img.copy(); img[a] = h[..., :3][a]; HEAD_COVER[a] = True
    print('HEAD laid in from', path, int(a.sum()), 'texels')
    return img


def bleed(img, cover, passes=24):
    """The colour at the edge of every island carried out over the empty texels round it (each pass one texel, the
    mean of its covered neighbours): the atlas's black between islands had crept in at the seams as dark dashes along
    them (the kasa's panels, across the cheek), from the smaller mip levels and filtering."""
    img, cov = img.copy(), cover.copy()
    for _ in range(passes):
        acc = np.zeros_like(img); n = np.zeros(cov.shape, np.float32)
        for dy, dx in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            c = np.roll(cov, (dy, dx), (0, 1)); acc += np.roll(img, (dy, dx), (0, 1)) * c[..., None]; n += c
        new = ~cov & (n > 0)
        img[new] = acc[new] / n[new, None]; cov |= new
    return img


out2d = None
if not DEBUG:
    out2d = A.copy()
    paint()
if DEBUG:
    for m, col in ((cloth, (0.25, 0.25, 0.3)), (legs, (0.2, 0.4, 0.25)), (hat, (0.8, 0.6, 0.3)), (knob, (1, 0, 0)), (skin, (1, 0.7, 0.6)),
                   (glove, (0.1, 0.1, 0.6)), (bracer, (0.9, 0.4, 0.1)), (scarf, (0.5, 0.2, 0.6)), (sash, (0.95, 0.95, 0.95)),
                   (feet, (0.9, 0.9, 0.2)), (wraps, (0.2, 0.8, 0.8)), (sword, (0.9, 0.1, 0.9)), (chest, (0.1, 0.9, 0.1)), (tassel, (1, 0.2, 0.2))):
        c[m] = np.array(col, np.float32) * (0.5 + 0.5 * np.clip(lum[m] / max(np.median(lum[m]) if m.any() else 1, 1e-3), 0, 2)[:, None] * 0.5)

out = (A if out2d is None else out2d).reshape(-1, 3).copy(); out[ix] = c
HEAD_COVER = np.zeros((TEX, TEX), bool)
out = lay_head(out.reshape(TEX, TEX, 3), f'{WORK}/head_albedo.png')
# what the bakes and the swatches cover (the rest is bled over)
COVER = (np.asarray(Image.open(f'{WORK}/bake_albedo.png').convert('RGBA'))[..., 3] > 0) | HEAD_COVER
for u0, v0, u1, v1 in LAYOUT['swatch'].values(): COVER[int((1 - v1) * TEX):int((1 - v0) * TEX), int(u0 * TEX):int(u1 * TEX)] = True
if not DEBUG: out = bleed(out, COVER)
img = Image.fromarray((np.clip(out, 0, 1) * 255 + 0.5).astype(np.uint8))
if DEBUG: img.save(f'{WORK}/albedo_debug.png')
else:
    img.save(f'{WORK}/albedo.png'); img.save(f'{WORK}/albedo.jpg', quality=92)
    nrm = bleed(lay_head(np.asarray(Image.open(f'{WORK}/bake_normal.png').convert('RGB'), np.float32) / 255, f'{WORK}/head_normal.png'), COVER)
    if 'mask' in LAYOUT['swatch']:  # the mask's weave and a few soft folds across it, as a normal map (its swatch was flat)
        u0, v0, u1, v1 = LAYOUT['swatch']['mask']; X0, X1 = int(u0 * TEX), int(u1 * TEX); Y0, Y1 = int((1 - v1) * TEX), int((1 - v0) * TEX)
        yy, xx = np.mgrid[0:Y1 - Y0, 0:X1 - X0].astype(np.float32)
        h = 0.35 * np.sin(xx * 1.6) * np.sin(yy * 1.6) + 2.2 * np.sin(yy * 0.11 + 0.8 * np.sin(xx * 0.03))
        gy, gx = np.gradient(h); nv = np.stack([-gx * 0.6, gy * 0.6, np.ones_like(h)], -1); nv /= np.linalg.norm(nv, axis=-1, keepdims=True)
        nrm[Y0:Y1, X0:X1] = nv * 0.5 + 0.5
    Image.fromarray((nrm * 255 + 0.5).astype(np.uint8)).save(f'{WORK}/normal.jpg', quality=94)  # (the GLB keeps JPEGs: a few MB less)
print('PAINTED', WORK, {k: int(v.sum()) for k, v in dict(hat=hat, skin=skin, glove=glove, bracer=bracer, scarf=scarf, sash=sash, wraps=wraps, chest=chest, tassel=tassel, cloth=cloth).items()})
