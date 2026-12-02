"""
Veilspire: the colour and normal maps of the wayfarer's armour and clothes (Author: Claude).

build_outfits.py models each piece out of panels (a lame of a cuirass, a hat's crown, a cord) and gives each panel its
own rectangle of a texture atlas; this paints those rectangles, every one at the same scale in pixels per metre (so a
lacing braid is as wide on a sleeve as on a helmet), as height and colour together: the normal map is the height's
slope, the crevices of the height are darkened in the colour (cavities), so the two always agree.

System Python (numpy and OpenCV, as build_outfits.material): Blender's own has no OpenCV.

  python outfit_paint.py <spec.json>
spec: {"size": S, "ppm": pixels per metre, "albedo": png, "normal": png, "rects": [{"x","y","w","h" (pixels, from the top
left), "kind", ...its parameters}]}. Kinds: lacquer, iron, gold, leather, cloth, braid, lames, chain, plain.
Panels lie with u (x) along their length and v (y) down them: a lame's top edge is its rectangle's top.
"""
import json
import math
import sys

import cv2
import numpy as np


def hexrgb(h):
    """'#rrggbb' -> float RGB 0..1 (sRGB, as painted)."""
    return np.array([int(h[i:i + 2], 16) / 255 for i in (1, 3, 5)], np.float32)


def noise(h, w, ppm, cell, seed, octaves=4, gain=0.5):
    """Smooth value noise, 0..1 about 0.5: cell = metres per cell of the first octave (each next one half as big)."""
    r = np.random.default_rng(seed); out = np.zeros((h, w), np.float32); amp = 1.0; tot = 0.0
    for o in range(octaves):
        c = cell / (2 ** o); gx = max(2, int(math.ceil(w / (ppm * c))) + 2); gy = max(2, int(math.ceil(h / (ppm * c))) + 2)
        g = r.random((gy, gx)).astype(np.float32)
        big = cv2.resize(g, (int((gx - 1) * ppm * c), int((gy - 1) * ppm * c)), interpolation=cv2.INTER_CUBIC)
        oy, ox = r.integers(0, max(1, big.shape[0] - h)), r.integers(0, max(1, big.shape[1] - w))
        out += big[oy:oy + h, ox:ox + w] * amp; tot += amp; amp *= gain
    return np.clip(out / tot, 0, 1)


def edge_dist(h, w, edges):
    """Pixels to the nearest of the rectangle's edges named in edges ('t', 'b', 'l', 'r')."""
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32); d = np.full((h, w), 1e9, np.float32)
    if 't' in edges: d = np.minimum(d, yy)
    if 'b' in edges: d = np.minimum(d, h - 1 - yy)
    if 'l' in edges: d = np.minimum(d, xx)
    if 'r' in edges: d = np.minimum(d, w - 1 - xx)
    return d


def wear(col, h, w, ppm, edges, amount, under, seed, width=0.006):
    """Worn edges: within `width` m of the named edges, broken up by noise, the colour goes to `under`."""
    if not edges or amount <= 0: return col
    d = edge_dist(h, w, edges) / ppm; n = noise(h, w, ppm, 0.02, seed, 4)
    m = np.clip((width * (0.4 + n * 1.4) - d) / (width * 0.5), 0, 1) * amount
    speck = (noise(h, w, ppm, 0.004, seed + 7, 2) > 0.78 - amount * 0.1).astype(np.float32) * amount * 0.6
    m = np.maximum(m, speck * (d < width * 4))
    return col * (1 - m[..., None]) + hexrgb(under) * m[..., None]


def braid(h, w, ppm, along_x, width_m, pitch_m):
    """A flat braid's look across a band: (height, light) of a chevron weave, the strands crossing every pitch."""
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    s, t = (xx, yy) if along_x else (yy, xx)            # s along the braid, t across it
    across = t / max(1.0, (h if along_x else w))
    k = (s / (pitch_m * ppm) + np.abs(across - 0.5) * 2.0) % 1.0
    strand = np.sin(k * math.pi) ** 0.6
    crown = np.sin(np.clip(across, 0, 1) * math.pi) ** 0.5
    return strand * 0.35 + crown * 0.65, 0.78 + 0.22 * strand


# ------------------------------------------------------------------ the kinds of panel
def p_plain(h, w, ppm, P):
    col = np.ones((h, w, 3), np.float32) * hexrgb(P.get('color', '#808080'))
    return col, np.zeros((h, w), np.float32)


def p_lacquer(h, w, ppm, P):
    """Urushi over iron or hide: a deep, faintly mottled colour; the edges named rubbed through to the undercoat."""
    s = P.get('seed', 1); n = noise(h, w, ppm, 0.08, s, 4)
    col = hexrgb(P['color']) * (0.9 + 0.2 * n)[..., None]
    col = wear(col, h, w, ppm, P.get('wear_edges', ''), P.get('wear', 0.4), P.get('under', '#5a2a18'), s + 3)
    hgt = noise(h, w, ppm, 0.004, s + 11, 2) * 0.05      # (orange peel)
    bev = P.get('bevel', '')
    if bev: hgt += np.clip(edge_dist(h, w, bev) / (0.004 * ppm), 0, 1) * 0.5
    return col, hgt


def crest_mask(n):
    """The spire crest in an n x n square, 0..1: a ring round a three-tiered spire over two strokes of mist (Somnia's
    veiled spire, an emblem of this world's own)."""
    m = np.zeros((n, n), np.uint8); c = n / 2; r = n * 0.46
    cv2.circle(m, (int(c), int(c)), int(r), 255, max(1, int(r * 0.12)), cv2.LINE_AA)
    for wid, top in ((0.5, 0.15), (0.34, -0.2), (0.18, -0.55)):
        pts = np.array([[c - r * wid, c + r * (top + 0.32)], [c + r * wid, c + r * (top + 0.32)], [c, c + r * (top - 0.08)]], np.int32)
        cv2.fillConvexPoly(m, pts, 255, cv2.LINE_AA)
    for k in (0.42, 0.6):
        cv2.ellipse(m, (int(c - r * 0.1), int(c + r * k)), (int(r * 0.62), int(r * 0.08)), 0, 200, 340, 255, max(1, int(r * 0.07)), cv2.LINE_AA)
    return m.astype(np.float32) / 255


def crests(col, hgt, ppm, P):
    """The crests painted on a panel: crest = [[u, v, size m]] flat; crest_polar = [u, v, size m, R m] on a panel laid
    out round a centre (u the angle, v the distance from it out to R: a hat's crown), drawn undistorted on the hat."""
    h, w = hgt.shape; a = np.zeros((h, w), np.float32)
    for u, v, size in P.get('crest', []):
        n = max(8, int(size * ppm)); m = crest_mask(n); x0, y0 = int(u * w - n / 2), int(v * h - n / 2)
        xs, ys = slice(max(0, x0), min(w, x0 + n)), slice(max(0, y0), min(h, y0 + n))
        a[ys, xs] = np.maximum(a[ys, xs], m[ys.start - y0:ys.stop - y0, xs.start - x0:xs.stop - x0])
    if P.get('crest_polar'):
        u, v, size, R = P['crest_polar']; n = max(8, int(size * ppm)); m = crest_mask(n)
        yy, xx = np.mgrid[0:h, 0:w].astype(np.float32); th = (xx / w - u) * 2 * math.pi; r = yy / h * R
        X, Y = r * np.sin(th), r * np.cos(th) - v * R
        a = np.maximum(a, cv2.remap(m, (X * ppm + n / 2).astype(np.float32), (Y * ppm + n / 2).astype(np.float32), cv2.INTER_LINEAR, borderValue=0))
    if not a.any(): return col, hgt
    g = hexrgb(P.get('crest_color', '#c89a3a')) * (0.85 + 0.3 * noise(h, w, ppm, 0.01, 77, 2))[..., None]
    return col * (1 - a[..., None]) + g * a[..., None], hgt + a * 0.25


def p_iron(h, w, ppm, P):
    """Dark hammered iron, lacquered thin: dents, a little rust in the hollows, rivet heads in rows."""
    s = P.get('seed', 2); n = noise(h, w, ppm, 0.05, s, 4); d = noise(h, w, ppm, 0.012, s + 1, 3)
    col = hexrgb(P.get('color', '#2b2a2a')) * (0.85 + 0.3 * n)[..., None]
    rust = np.clip((noise(h, w, ppm, 0.01, s + 2, 3) - 0.62) * 4, 0, 1) * P.get('rust', 0.3)
    col = col * (1 - rust[..., None]) + hexrgb('#5a3420') * rust[..., None]
    hgt = (d - 0.5) * 0.25
    col, hgt = rivets(col, hgt, ppm, P)
    col = wear(col, h, w, ppm, P.get('wear_edges', ''), P.get('wear', 0.3), '#6a6560', s + 5, 0.004)
    return col, hgt


def rivets(col, hgt, ppm, P):
    """Rows of domed rivet heads: rivets = [[v (0..1 down the panel), spacing m, radius m, colour or null]]."""
    h, w = hgt.shape
    for v, sp, r, c in P.get('rivets', []):
        n = max(1, int(w / (sp * ppm))); rp = max(1.5, r * ppm)
        for i in range(n):
            cx, cy = (i + 0.5) * w / n, v * h
            x0, x1, y0, y1 = int(max(0, cx - rp - 2)), int(min(w, cx + rp + 2)), int(max(0, cy - rp - 2)), int(min(h, cy + rp + 2))
            if x1 <= x0 or y1 <= y0: continue
            yy, xx = np.mgrid[y0:y1, x0:x1].astype(np.float32); q = 1 - ((xx - cx) ** 2 + (yy - cy) ** 2) / rp ** 2
            dome = np.sqrt(np.clip(q, 0, 1)); hgt[y0:y1, x0:x1] = np.maximum(hgt[y0:y1, x0:x1], dome * 0.9)
            if c: a = (q > 0).astype(np.float32)[..., None] * 0.9; col[y0:y1, x0:x1] = col[y0:y1, x0:x1] * (1 - a) + hexrgb(c) * (0.7 + 0.5 * dome[..., None]) * a
    return col, hgt


def p_gold(h, w, ppm, P):
    """Gilt copper: warm, brushed, chased with a running scroll; darker in the cut lines."""
    s = P.get('seed', 3); n = noise(h, w, ppm, 0.03, s, 3)
    col = hexrgb(P.get('color', '#c99a3c')) * (0.85 + 0.3 * n)[..., None]
    hgt = np.zeros((h, w), np.float32)
    if P.get('engrave', True):
        yy, xx = np.mgrid[0:h, 0:w].astype(np.float32); per = 0.018 * ppm
        wave = np.sin(xx / per * 2 * math.pi) * h * 0.22 + h * 0.5
        line = np.exp(-((yy - wave) / max(1.0, 0.0012 * ppm)) ** 2)
        curl = np.exp(-((np.hypot((xx % per) - per * 0.5, yy - h * 0.5 + np.sign(np.sin(xx / per * 2 * math.pi)) * h * 0.12) - per * 0.22) / max(1.0, 0.001 * ppm)) ** 2)
        cut = np.clip(line + curl, 0, 1) * (h > 0.006 * ppm)
        col *= (1 - 0.45 * cut)[..., None]; hgt -= cut * 0.15
    col, hgt = rivets(col, hgt, ppm, P)
    return col, hgt


def p_leather(h, w, ppm, P):
    """Tanned hide, oiled: a pebbled grain, darker and smoother at the handled edges, saddle stitching inside them."""
    s = P.get('seed', 4); n = noise(h, w, ppm, 0.06, s, 4); g = noise(h, w, ppm, 0.0025, s + 1, 2)
    col = hexrgb(P['color']) * (0.8 + 0.35 * n)[..., None] * (0.94 + 0.12 * g)[..., None]
    ed = edge_dist(h, w, P.get('edges', 'tblr')) / ppm
    col *= (0.72 + 0.28 * np.clip(ed / 0.012, 0, 1))[..., None]
    hgt = (g - 0.5) * 0.12 + np.clip(ed / 0.003, 0, 1) * 0.3
    if P.get('stitch', True):
        st = (np.abs(ed - 0.006) < 0.0009) & ((np.mgrid[0:h, 0:w][1 if h < w else 0] / (0.004 * ppm)) % 1 < 0.62)
        col[st] = hexrgb(P.get('thread', '#c8b48a')) * 0.9; hgt[st] += 0.2
    col, hgt = rivets(col, hgt, ppm, P)
    return col, hgt


def p_cloth(h, w, ppm, P):
    """Woven hemp or cotton: a fine weave, uneven dye, the dirt of the road toward the hem; optional patches darned on
    with sashiko running stitches, and stripes."""
    s = P.get('seed', 5); n = noise(h, w, ppm, 0.12, s, 5)
    col = hexrgb(P['color']) * (0.86 + 0.26 * n)[..., None]
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    wv = P.get('weave', 0.0016) * ppm
    weave = (np.sin(xx / wv * math.pi) * np.sin(yy / wv * math.pi)) * 0.5 + 0.5
    hgt = weave * 0.08 + (noise(h, w, ppm, 0.03, s + 2, 3) - 0.5) * 0.2
    for a, b, c in P.get('stripes', []):                 # [start, end (0..1 across u), colour]: pleat stripes run down
        m = (xx / w >= a) & (xx / w < b); col[m] = hexrgb(c) * (0.86 + 0.26 * n[m])[..., None]
    if P.get('dirt'):                                    # (toward the edge named first: the hem)
        e = P.get('dirt_edge', 'b'); d = edge_dist(h, w, e) / ppm
        k = np.clip(1 - d / P['dirt'], 0, 1) ** 1.5 * (0.5 + noise(h, w, ppm, 0.03, s + 3, 3))
        col = col * (1 - 0.55 * k[..., None]) + hexrgb('#4a3e2e') * 0.55 * k[..., None]
    rr = np.random.default_rng(s + 9)
    for _ in range(P.get('patches', 0)):                 # darned patches of another cloth
        pw, ph = rr.uniform(0.06, 0.13) * ppm, rr.uniform(0.05, 0.11) * ppm
        px, py = rr.uniform(0, max(1, w - pw)), rr.uniform(0, max(1, h - ph))
        m = (xx >= px) & (xx < px + pw) & (yy >= py) & (yy < py + ph)
        pc = hexrgb(rr.choice(P.get('patch_colors', ['#4a5060', '#6a5a44', '#3a3a38'])))
        col[m] = pc * (0.85 + 0.3 * n[m])[..., None]; hgt[m] += 0.12
        bd = np.minimum(np.minimum(xx - px, px + pw - xx), np.minimum(yy - py, py + ph - yy))
        seam = m & (bd < 0.0035 * ppm) & (((xx + yy) / (0.005 * ppm)) % 1 < 0.55)
        col[seam] = hexrgb('#d8d0c0'); hgt[seam] += 0.18
    if P.get('creases'):                                 # soft creases round a sleeve (u along it), broken up, a few slanting
        n2 = noise(h, w, ppm, 0.05, s + 11, 3)
        f = np.sin(2 * math.pi * (xx / (0.032 * ppm) + yy / max(1, h) * 0.6 + n2 * 1.5)) * np.clip(n2 * 2 - 0.4, 0, 1)
        hgt += f * 0.35; col *= (1 + 0.07 * f)[..., None]
    if P.get('spiral'):                                  # a wrapping: a strip wound round, `spiral` turns along u
        k = (xx / w * P['spiral'] + yy / h) % 1.0; edge = np.minimum(k, 1 - k)
        col *= (0.72 + 0.28 * np.clip(edge / 0.08, 0, 1))[..., None]; hgt += np.clip(edge / 0.08, 0, 1) * 0.3
    if P.get('sashiko'):                                 # rows of white running stitches across the whole cloth
        rowp = P['sashiko'] * ppm
        st = ((yy % rowp) < max(1.0, 0.0012 * ppm)) & ((xx / (0.006 * ppm) + (yy // rowp) * 0.5) % 1 < 0.55)
        col[st] = hexrgb('#d8d2c4') * 0.95; hgt[st] += 0.15
    col = wear(col, h, w, ppm, P.get('fray', ''), 0.7, P.get('fray_color', '#2a2622'), s + 4, 0.004)
    return col, hgt


def p_braid(h, w, ppm, P):
    """A flat silk or cotton braid running along u (a cord, a headband's knot): colour with its chevron strands."""
    hgt, lit = braid(h, w, ppm, True, h / ppm, P.get('pitch', 0.006))
    col = hexrgb(P['color']) * lit[..., None] * (0.9 + 0.2 * noise(h, w, ppm, 0.05, P.get('seed', 6), 3))[..., None]
    return col, hgt * 0.6


def p_lames(h, w, ppm, P):
    """One lame of lamellar armour seen from outside: the lacquered heads of its scales along the top, and below them
    the lacing (odoshi) that hangs it from the lame above: kebiki (close, a braid beside every scale) or sugake (pairs of
    cords far apart, the lacquer between). hem: the lowest lame, a row of red cross-knots (hishinui) along its foot."""
    s = P.get('seed', 7); lac = hexrgb(P['lacquer']); n = noise(h, w, ppm, 0.05, s, 3)
    col = lac * (0.9 + 0.2 * n)[..., None]
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    cw = P.get('scale', 0.022) * ppm                     # a scale's width
    top = P.get('head', 0.32) * h                        # the scale heads' band
    k = (xx % cw) / cw
    plate = P.get('style') == 'plate'                    # (a plate of hide or iron, not scales: no faces, cords as sugake)
    ridge = np.ones_like(k) * 0.8 if plate else np.sin(k * math.pi) ** 0.7   # each scale's rounded face
    notch = np.clip((top - yy) / top, 0, 1)
    hgt = ridge * 0.35 * (yy < top) + np.clip(yy / (0.003 * ppm), 0, 1) * 0.3
    col *= (0.82 + 0.18 * ridge)[..., None] * np.where(yy < top, 1.0, 0.9)[..., None]
    col = wear(col, h, w, ppm, 't', P.get('wear', 0.35), P.get('under', '#6a3a22'), s + 1, 0.003)
    lace = [hexrgb(c) for c in P['lace']]
    if P.get('style', 'kebiki') == 'kebiki':
        bw = cw * 0.86                                   # a braid beside every scale, nearly touching
        x0 = (xx % cw) - (cw - bw) / 2; inb = (x0 >= 0) & (x0 < bw) & (yy >= top)
        bh, lit = braid(h, w, ppm, False, bw / ppm, P.get('pitch', 0.0065))
        across = np.clip(x0 / bw, 0, 1); bh = (np.sin(across * math.pi) ** 0.5) * 0.4
        strand = (((yy / (P.get('pitch', 0.0065) * ppm)) + np.abs(across - 0.5) * 2) % 1.0)
        strand = np.sin(strand * math.pi) ** 0.6
        which = (xx // cw).astype(int) % len(lace)
        lc = np.stack(lace)[which] if len(lace) > 1 else np.broadcast_to(lace[0], col.shape)
        lc = lc * (0.8 + 0.2 * strand)[..., None] * (0.9 + 0.15 * noise(h, w, ppm, 0.04, s + 2, 3))[..., None]
        col = np.where(inb[..., None], lc, col * 0.7)
        hgt = np.where(inb, 0.55 + bh * 0.35 + strand * 0.12, hgt * 0.5)
    else:                                                # sugake / plate: a pair of cords every `gap` metres
        gap = P.get('gap', 0.045) * ppm; cwid = 0.007 * ppm
        for c0 in np.arange(gap * 0.5, w, gap):
            for off in (-cwid * 0.75, cwid * 0.75):
                x0 = xx - (c0 + off - cwid / 2); inb = (x0 >= 0) & (x0 < cwid) & (yy >= (0 if plate else top * 0.6)) & (yy < (h * 0.82 if plate else h))
                across = np.clip(x0 / cwid, 0, 1); strand = np.sin((((yy / (0.005 * ppm)) + np.abs(across - 0.5) * 2) % 1.0) * math.pi) ** 0.6
                col = np.where(inb[..., None], lace[0] * (0.72 + 0.28 * strand)[..., None], col)
                hgt = np.where(inb, 0.6 + np.sin(across * math.pi) * 0.3, hgt)
    if P.get('hem'):                                     # hishinui: red cross-knots in a row near the foot
        hy = h * 0.86; step = cw * 2
        m = np.zeros((h, w), np.uint8); t = max(1, int(0.0016 * ppm)); a = 0.0045 * ppm
        for cx in np.arange(step * 0.5, w, step):
            cv2.line(m, (int(cx - a), int(hy - a)), (int(cx + a), int(hy + a)), 255, t, cv2.LINE_AA)
            cv2.line(m, (int(cx - a), int(hy + a)), (int(cx + a), int(hy - a)), 255, t, cv2.LINE_AA)
        a_ = (m / 255.0).astype(np.float32)
        col = col * (1 - a_[..., None]) + hexrgb(P.get('hem_color', '#b8302a')) * a_[..., None]; hgt = hgt + a_ * 0.3
    return col, hgt


def p_chain(h, w, ppm, P):
    """Kusari: rings of iron sewn onto cloth in a square (four-in-one) pattern, the cloth showing in the gaps."""
    s = P.get('seed', 8); cloth, ch = p_cloth(h, w, ppm, {'color': P.get('cloth', '#2a2a3a'), 'seed': s})
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32); p = P.get('pitch', 0.012) * ppm
    r_out, r_in = p * 0.42, p * 0.24
    best = np.zeros((h, w), np.float32)
    for oy, ox, horiz in ((0, 0, True), (0.5, 0.5, True), (0.5, 0, False), (0, 0.5, False)):
        cx = ((xx / p - ox) % 1 - 0.5) * p; cy = ((yy / p - oy) % 1 - 0.5) * p
        ex, ey = (cx, cy * 1.5) if horiz else (cx * 1.5, cy)
        d = np.hypot(ex, ey); ring = np.clip(1 - np.abs(d - (r_out + r_in) / 2) / ((r_out - r_in) / 2), 0, 1)
        best = np.maximum(best, ring)
    iron = hexrgb(P.get('iron', '#3a3836')) * (0.7 + 0.5 * best)[..., None] * (0.85 + 0.3 * noise(h, w, ppm, 0.03, s + 1, 2))[..., None]
    a = np.clip(best * 3, 0, 1)[..., None]
    return cloth * (1 - a) + iron * a, ch * 0.4 + np.sqrt(best) * 0.6


KINDS = {'plain': p_plain, 'lacquer': p_lacquer, 'iron': p_iron, 'gold': p_gold, 'leather': p_leather, 'cloth': p_cloth,
         'braid': p_braid, 'lames': p_lames, 'chain': p_chain}


def main(spec_path):
    S = json.load(open(spec_path)); size, ppm = S['size'], S['ppm']
    col = np.zeros((size, size, 3), np.float32); hgt = np.zeros((size, size), np.float32)
    for R in S['rects']:
        x, y, w, h = int(R['x']), int(R['y']), max(1, int(R['w'])), max(1, int(R['h']))
        c, g = KINDS[R['kind']](h, w, ppm, R)
        c, g = crests(c, g, ppm, R)
        col[y:y + h, x:x + w] = c; hgt[y:y + h, x:x + w] = g * R.get('relief', 1.0)
        pad = int(S.get('pad', 4))                       # (bled outward over the gutter: mipmaps and seams take no black)
        y0, y1, x0, x1 = max(0, y - pad), min(size, y + h + pad), max(0, x - pad), min(size, x + w + pad)
        col[y0:y, x:x + w] = c[:1]; col[y + h:y1, x:x + w] = c[-1:]; col[y0:y1, x0:x] = col[y0:y1, x:x + 1]; col[y0:y1, x + w:x1] = col[y0:y1, x + w - 1:x + w]
    # crevices darker (the height's own small-scale cavities): the colour and the relief agree
    cav = np.clip((cv2.GaussianBlur(hgt, (0, 0), max(1.0, 0.003 * ppm)) - hgt) * 1.6, 0, 0.45)
    col *= (1 - cav)[..., None]
    k = S.get('strength', 1.0) * ppm / 1000.0           # (height 1 = a millimetre's rise)
    gx = cv2.Sobel(hgt, cv2.CV_32F, 1, 0, ksize=3) / 8 * k; gy = cv2.Sobel(hgt, cv2.CV_32F, 0, 1, ksize=3) / 8 * k
    nrm = np.dstack([np.ones_like(hgt), gy, -gx])       # (BGR: z, y up the image = +dh/drow (glTF), x)
    nrm /= np.linalg.norm(nrm, axis=2, keepdims=True)
    cv2.imwrite(S['normal'], np.clip((nrm * 0.5 + 0.5) * 255, 0, 255).astype(np.uint8))
    cv2.imwrite(S['albedo'], np.clip(col[..., ::-1] * 255, 0, 255).astype(np.uint8))
    print('PAINTED', len(S['rects']), 'panels', size, 'px at', ppm, 'px/m ->', S['albedo'])


if __name__ == '__main__':
    main(sys.argv[1])
