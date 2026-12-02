"""
Veilspire: building textures (Author: Claude). Reproducible (fixed seeds), no network.

Writes seamless 512 x 512 textures for the town buildings to public/assets/textures/buildings/:
  <name>.jpg      colour (sRGB)
  <name>_n.jpg    tangent-space normal map (OpenGL convention, +Y up), for the materials that have relief

  plaster    lime plaster: soft mottling, trowel marks, fine grit            one tile = 2 m
  wood       aged dark cedar, grain along v                                   1 m
  woodl      floor / veranda boards (0.25 m planks, butt joints)              2 m
  wooddark   koshiita: charred cedar wall boards, vertical                    1 m
  stone      granite ashlar blocks with mortar                                2 m
  roof       kawara: round-backed tiles in columns down the slope             2.24 m (8 x 0.28 m, the roof mesh's ripple)
  namako     black tiles with raised white plaster joints on the diagonal     1.2 m
  shoji      washi paper with fibres                                          1 m
  hiwada     cypress-bark roofing: thin courses of fibrous bark, laid in steps    1 m (Heian houses)

The tile sizes are the metres-per-tile the UVs are made with (tools/blender/lib.py world_uvs); src/world/Places.js
puts these on the building materials by name.

  python tools/make_building_textures.py
"""
from pathlib import Path

import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / 'public' / 'assets' / 'textures' / 'buildings'
S = 512


def noise(seed, beta=2.0, aniso=(1.0, 1.0), size=S):
    """Seamless fractal noise (unit std): white noise shaped by a 1/f^beta spectrum. aniso (y, x) < 1 on an axis stretches the features along it."""
    rng = np.random.default_rng(seed)
    f = np.fft.fft2(rng.standard_normal((size, size)))
    ky, kx = np.meshgrid(np.fft.fftfreq(size) / aniso[0], np.fft.fftfreq(size) / aniso[1], indexing='ij')
    k = np.sqrt(kx * kx + ky * ky); k[0, 0] = 1
    n = np.real(np.fft.ifft2(f / k ** (beta / 2)))
    return (n - n.mean()) / n.std()


def grain(seed, n=2500, size=S):
    """Sparse single-pixel grit, unit-ish amplitude."""
    rng = np.random.default_rng(seed)
    g = np.zeros((size, size)); g[rng.integers(0, size, n), rng.integers(0, size, n)] = rng.standard_normal(n)
    return g


def colour(base, *layers):
    """base RGB (0..255) times (1 + sum of layers), per pixel; returns float HxWx3."""
    return np.array(base, np.float32)[None, None, :] * (1 + sum(layers))[..., None]


def normal_from(h, strength):
    """Height (any scale) -> tangent-space normal map RGB uint8, wrapping at the edges."""
    dx = (np.roll(h, 1, 1) - np.roll(h, -1, 1)) * strength
    dy = (np.roll(h, -1, 0) - np.roll(h, 1, 0)) * strength  # image rows run down; +Y (v) runs up
    k = 1 / np.sqrt(dx * dx + dy * dy + 1)
    return np.clip(np.stack([dx * k, dy * k, k], -1) * 127.5 + 127.5, 0, 255).astype(np.uint8)


def save(name, rgb, height=None, strength=0.0):
    OUT.mkdir(parents=True, exist_ok=True)
    Image.fromarray(np.clip(rgb, 0, 255).astype(np.uint8)).save(OUT / f'{name}.jpg', quality=88)
    if height is not None:
        Image.fromarray(normal_from(height, strength)).save(OUT / f'{name}_n.jpg', quality=92)
    print('wrote', name, '(+ normal)' if height is not None else '')


def cells(n, seed):
    """Per-cell random values for an n x n grid, expanded to pixels (per-tile / per-plank variation)."""
    v = np.random.default_rng(seed).standard_normal((n, n))
    return np.kron(v, np.ones((S // n, S // n)))


# ---------------------------------------------------------------- materials
def plaster():
    low, mid, fine = noise(1, 3.2), noise(2, 2.2), noise(3, 1.2)
    trowel = noise(4, 2.6, aniso=(1.0, 0.25))  # long horizontal-ish strokes
    rgb = colour((232, 225, 210), 0.02 * low, 0.015 * mid, 0.012 * fine, 0.02 * trowel, -0.05 * np.clip(grain(5), 0, None))
    save('plaster', rgb, 0.6 * mid + 0.4 * fine + 0.8 * trowel, 0.35)


def cedar(seed, base, boards=0, seam=0.0):
    """Wood with fibres along v (image columns). boards > 0 splits the tile into that many vertical boards."""
    y, x = np.mgrid[0:S, 0:S].astype(np.float32)
    warp = noise(seed, 3.0, aniso=(0.3, 1.0)) * 6
    rings = np.sin((x + warp * 3) * (2 * np.pi / 9)) * 0.5 + 0.5  # growth rings seen edge-on: fine stripes
    fibre = noise(seed + 1, 1.6, aniso=(0.05, 1.0))                 # long thin fibres
    tone = noise(seed + 2, 3.0)
    layers = [-0.22 * rings, 0.06 * fibre, 0.06 * tone]
    h = 0.6 * rings + 0.5 * fibre
    if boards:
        bw = S // boards
        board = np.kron(np.random.default_rng(seed + 3).standard_normal(boards), np.ones(bw))[None, :].repeat(S, 0)
        edge = np.minimum(x % bw, bw - 1 - x % bw)
        gap = np.clip(1 - edge / 2.5, 0, 1)
        layers += [0.07 * board, -seam * gap]
        h = h - 3 * gap
    return colour(base, *layers), h


def wood():
    rgb, h = cedar(10, (96, 66, 44))
    save('wood', rgb, h, 0.6)


def woodl():
    rgb, h = cedar(20, (146, 112, 78), boards=8, seam=0.55)
    joints, rng, rows = np.zeros((S, S)), np.random.default_rng(21), np.arange(S)
    for i in range(8):  # one butt joint per plank, at a random height
        j = rng.integers(0, S)
        near = np.abs(((rows - j + S // 2) % S) - S // 2) < 1.5
        joints[np.ix_(near, np.arange(i * 64, (i + 1) * 64))] = 1
    save('woodl', rgb * (1 - 0.45 * joints)[..., None], h - 3 * joints, 0.5)


def wooddark():
    rgb, h = cedar(30, (58, 44, 36), boards=4, seam=0.5)
    char = noise(31, 1.8)  # charred-cedar crackle
    save('wooddark', rgb * (1 - 0.12 * np.clip(char, 0, None))[..., None], h + 0.8 * char, 0.6)


def stone():
    y, x = np.mgrid[0:S, 0:S]
    rows, rng = 4, np.random.default_rng(40)
    rh = S // rows
    block, edge = np.zeros((S, S)), np.full((S, S), 99.0)
    for r in range(rows):
        cuts, p = [], int(rng.integers(0, 60))
        while p < S + 60:
            cuts.append(p); p += int(rng.integers(150, 280))  # 0.6 .. 1.1 m blocks
        cuts[-1] = cuts[0] + S  # the last block closes the row so it wraps seamlessly
        ys = slice(r * rh, (r + 1) * rh)
        yy, xx = (y[ys] - r * rh).astype(float), x[ys]
        for a, b in zip(cuts, cuts[1:]):
            rel = (xx - a) % S
            inside = rel < (b - a)
            d = np.minimum.reduce([rel.astype(float), (b - a - 1 - rel).astype(float), yy, rh - 1 - yy])
            blk, e = block[ys], edge[ys]
            blk[inside] = rng.standard_normal(); e[inside] = d[inside]
    chip = noise(41, 1.4) * 1.5
    mortar = np.clip(1 - (edge + chip) / 3.5, 0, 1)
    speck, low = noise(42, 0.6), noise(43, 2.8)
    rgb = colour((150, 145, 136), 0.07 * block, 0.05 * speck, 0.05 * low, -0.08 * np.clip(grain(44, 6000), 0, None))
    rgb = rgb * (1 - mortar[..., None]) + np.array([92, 88, 82], np.float32) * mortar[..., None]
    save('stone', rgb, 2.5 * np.clip(edge / 6, 0, 1) + 0.25 * speck + 0.4 * low, 0.8)


def roof():
    y, x = np.mgrid[0:S, 0:S].astype(np.float32)
    cw = rh = S / 8
    u = (x % cw) / cw                       # across one tile column
    v = (y % rh) / rh                       # 0 at the top of a course, 1 at its lower lip (image rows run down the slope)
    back = np.sin(u * np.pi)                # round back of the tile
    lap = np.clip((v - 0.82) / 0.18, 0, 1)  # the lower lip overlapping the course below
    shade = 0.62 + 0.38 * back - 0.25 * (1 - np.clip(v / 0.12, 0, 1)) - 0.1 * lap  # darker under the course above
    rgb = colour((88, 92, 102), 0.07 * cells(8, 50), 0.05 * noise(51, 2.6), 0.03 * noise(52, 1.0)) * shade[..., None]
    save('roof', rgb, back * 1.2 + v * 0.8 - (v > 0.97) * 1.5, 1.6)


def namako():
    y, x = np.mgrid[0:S, 0:S].astype(np.float32)
    p = S / 4  # 0.3 m diamonds
    a, b = (x + y) % p, (x - y) % p
    dist = np.minimum(np.minimum(a, p - a), np.minimum(b, p - b))
    joint = np.clip(1 - dist / 7, 0, 1)
    bead = np.sqrt(np.clip(1 - (dist / 7) ** 2, 0, 1))  # half-round raised plaster joint
    tile = colour((44, 44, 50), 0.12 * noise(60, 2.6), 0.04 * noise(61, 1.0))
    grout = colour((226, 222, 212), 0.03 * noise(62, 1.2))
    save('namako', tile * (1 - joint[..., None]) + grout * joint[..., None], 3 * bead + 0.2 * noise(63, 1.2), 1.0)


def hiwada():
    y, x = np.mgrid[0:S, 0:S].astype(np.float32)
    rh = S / 32                                   # 32 courses per metre (~3 cm steps of bark)
    v = (y % rh) / rh                             # 0 at a course's top, 1 at its exposed lower edge
    fibre = noise(80, 1.4, aniso=(0.08, 1.0))     # long fibres running down the slope
    streak = noise(81, 2.2, aniso=(0.2, 1.0))
    step = np.clip((v - 0.8) / 0.2, 0, 1)         # the lower edge of each course casts a thin dark line
    shade = 0.8 + 0.2 * v - 0.35 * step
    rgb = colour((104, 66, 46), 0.10 * fibre, 0.07 * streak, 0.04 * noise(82, 1.0)) * shade[..., None]
    save('hiwada', rgb, v * 1.4 - step * 1.8 + 0.3 * fibre, 1.2)


def shoji():
    fibre = noise(70, 1.2, aniso=(1.0, 0.15)) + noise(71, 1.2, aniso=(0.15, 1.0))
    save('shoji', colour((246, 238, 220), 0.018 * fibre, 0.015 * noise(72, 3.0)))


if __name__ == '__main__':
    for fn in (plaster, wood, woodl, wooddark, stone, roof, namako, shoji, hiwada):
        fn()
