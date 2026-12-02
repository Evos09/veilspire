"""
Veilspire: horse textures (Author: Claude).

Turns the ChatGPT-generated source images into seamless, game-sized textures for tools/blender/build_horse.py:
  assets_src/textures/horse/source/<name>.png   the originals as generated (1254 x 1254)
  assets_src/textures/horse/<name>.jpg          seamless, resized: coat 1024, mane / leather / blanket 512
The blanket (crimson seigaiha waves with gold thread) is drawn here procedurally.
Sources are taken from assets_src/textures/horse/source/, or copied there from ~/Downloads/veilspire_<name>.png.
A missing source is skipped, and build_horse.py keeps that material's flat colour.

  python tools/make_horse_textures.py
"""
import math
import shutil
from pathlib import Path

import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / 'assets_src' / 'textures' / 'horse'
SRC = OUT / 'source'
DOWNLOADS = Path.home() / 'Downloads'
SOURCES = {'coat_chestnut': 1024, 'mane_tail': 512, 'saddle_leather': 512}


def seamless(img: np.ndarray, border=0.22) -> np.ndarray:
    """Make an image tile: cross-fade it with a copy shifted by half its size, near the edges only."""
    h, w = img.shape[:2]
    shifted = np.roll(np.roll(img, h // 2, 0), w // 2, 1)

    def ramp(n):
        x = np.arange(n) / (n - 1)
        return np.clip(np.minimum(x, 1 - x) / border, 0, 1)  # 0 at the edges, 1 at `border` from them
    wgt = (ramp(h)[:, None] * ramp(w)[None, :])[..., None]
    wgt = wgt * wgt * (3 - 2 * wgt)  # smoothstep
    return (img * wgt + shifted * (1 - wgt)).astype(np.uint8)


def blanket(size=512) -> Image.Image:
    """Crimson seigaiha (overlapping wave arcs) with gold thread lines and a fine weave."""
    y, x = np.mgrid[0:size, 0:size].astype(np.float32)
    base = np.array([138, 34, 36], np.float32)
    dark = np.array([104, 22, 26], np.float32)
    gold = np.array([214, 168, 72], np.float32)
    img = np.broadcast_to(base, (size, size, 3)).copy()
    r = size / 8  # wave radius; rows every r/2, repeats every 2r across (size divides evenly, so it tiles)
    pat = np.zeros((size, size), np.float32)
    rim = np.zeros((size, size), np.float32)
    for j in range(-2, int(size / (r / 2)) + 3):  # rows top to bottom: each lower row of fans covers the one above
        cy = j * r / 2
        off = (j % 2) * r
        for i in range(-2, int(size / (2 * r)) + 3):
            dx, dy = x - (i * 2 * r + off), y - cy
            d = np.sqrt(dx * dx + dy * dy)
            inside = d < r
            bands = (np.sin(d / r * math.pi * 3.5) > 0.2).astype(np.float32)  # concentric arcs
            pat = np.where(inside, bands, pat)
            rim = np.where(inside, ((d > 0.9 * r) & (d < 0.97 * r)).astype(np.float32), rim)  # gold edge of each fan
    img = img * (1 - pat[..., None] * 0.5) + dark * (pat[..., None] * 0.5)
    img = img * (1 - rim[..., None] * 0.8) + gold * (rim[..., None] * 0.8)
    weave = np.sin(x * math.pi / 2) * np.sin(y * math.pi / 2) * 6  # fine cloth weave
    return Image.fromarray(np.clip(img + weave[..., None], 0, 255).astype(np.uint8))


def main():
    OUT.mkdir(parents=True, exist_ok=True); SRC.mkdir(parents=True, exist_ok=True)
    for name, size in SOURCES.items():
        src = SRC / f'{name}.png'
        dl = DOWNLOADS / f'veilspire_{name}.png'
        if not src.exists() and dl.exists():
            shutil.copy2(dl, src)
        if not src.exists():
            print(f'skip {name}: no source yet (save the ChatGPT image as {dl})')
            continue
        img = np.asarray(Image.open(src).convert('RGB'))
        Image.fromarray(seamless(img)).resize((size, size), Image.LANCZOS).save(OUT / f'{name}.jpg', quality=90)
        print(f'wrote {name}.jpg ({size}px) from {src.name}')
    blanket().save(OUT / 'blanket.jpg', quality=92)
    print('wrote blanket.jpg (512px, procedural)')


if __name__ == '__main__':
    main()
