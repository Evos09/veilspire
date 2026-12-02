"""
Veilspire: procedural texture generator (reproducible, no network). Author: Claude

Writes public/assets/placeholder.png - the 'missing texture' stand-in that src/world/Assets.js uses when a
texture fails to load. It is a 256x256, seamlessly tiling, low-contrast warm-grey checker (8x8 cells of
32 px) with soft grout lines and a little fixed-seed grain, so a missing texture reads as plain stone tiles
in-game instead of the usual magenta error pattern. The same seed always produces the same file.

Also writes public/assets/particles/dot.png (roadmap step 5), the 256x256 soft round sprite used by the ambient particles in
src/main.ts. It is white RGB with the shape entirely in alpha (a bright core plus a smooth falloff to exactly 0 at
the edge), so mipmapping never pulls in dark fringes and the material colour tints it freely.

  python tools/make_textures.py            # writes public/assets/placeholder.png and public/assets/particles/dot.png
  python tools/make_textures.py --show     # also opens the result in the default image viewer
"""
import argparse
from pathlib import Path

import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / 'public' / 'assets' / 'placeholder.png'
DOT_OUT = ROOT / 'public' / 'assets' / 'particles' / 'dot.png'
DOT_SIZE = 256

SIZE, CELL, SEED = 256, 32, 1234
LIGHT, DARK, GROUT = (150, 146, 140), (132, 128, 122), (104, 100, 96)  # sRGB, neutral warm grey


def placeholder(size=SIZE, cell=CELL, seed=SEED):
    """Return the placeholder tile as an RGB uint8 array (size x size x 3); tiles seamlessly when size % cell == 0."""
    y, x = np.mgrid[0:size, 0:size]
    checker = ((x // cell + y // cell) % 2).astype(bool)
    img = np.where(checker[..., None], np.array(DARK, np.float32), np.array(LIGHT, np.float32))
    # soft 2 px grout on the top / left edge of every cell (the pattern wraps, so the tile stays seamless)
    gx, gy = x % cell, y % cell
    grout = np.maximum((gx < 2) * (1.0 - 0.4 * gx), (gy < 2) * (1.0 - 0.4 * gy))[..., None]
    img = img * (1 - grout) + np.array(GROUT, np.float32) * grout
    # fixed-seed grain, slightly stronger per cell than per pixel, so the tiles don't look flat
    rng = np.random.default_rng(seed)
    cells = size // cell
    per_cell = rng.normal(0, 3.0, (cells, cells))[y // cell, x // cell]
    per_px = rng.normal(0, 2.5, (size, size))
    img = img + (per_cell + per_px)[..., None]
    return np.clip(np.round(img), 0, 255).astype(np.uint8)


def dot(size=DOT_SIZE):
    """Return the particle sprite as an RGBA uint8 array: white, with a radial alpha of a sharp core over a soft halo."""
    c = (size - 1) / 2
    y, x = np.mgrid[0:size, 0:size]
    r = np.hypot(x - c, y - c) / (size / 2)  # 0 at the centre, 1 at the edge midpoints
    core = np.exp(-(r / 0.16) ** 2)  # bright centre
    halo = np.clip(1 - r, 0, 1) ** 2.2  # soft glow reaching exactly 0 at r = 1
    a = np.clip(0.55 * core + 0.75 * halo, 0, 1)
    rgba = np.empty((size, size, 4), np.uint8)
    rgba[..., :3] = 255
    rgba[..., 3] = np.round(a * 255).astype(np.uint8)
    return rgba


def main():
    """Command-line entry: generate and save the placeholder texture."""
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--show', action='store_true', help='open the result after writing it')
    a = ap.parse_args()
    OUT.parent.mkdir(parents=True, exist_ok=True)
    im = Image.fromarray(placeholder(), 'RGB')
    im.save(OUT, optimize=True)
    print(f'wrote {OUT.relative_to(ROOT)} ({im.width}x{im.height}, {OUT.stat().st_size} bytes)')
    DOT_OUT.parent.mkdir(parents=True, exist_ok=True)
    d = Image.fromarray(dot(), 'RGBA')
    d.save(DOT_OUT, optimize=True)
    print(f'wrote {DOT_OUT.relative_to(ROOT)} ({d.width}x{d.height}, {DOT_OUT.stat().st_size} bytes)')
    if a.show:
        im.show()


if __name__ == '__main__':
    main()
