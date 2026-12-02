"""
Veilspire asset pipeline: free Hugging Face Spaces (ZeroGPU) -> game assets, for every object in the game.

  1. images : Qwen-Image 2.1 (hugging-apps/qwen-image-2-1)   -> assets_src/images/<cat>/<id>.png
  2. models : TRELLIS.2 (microsoft/TRELLIS.2), image -> GLB    -> public/assets/<cat>/<id>.glb
              (falls back to Hunyuan3D-2.1 if TRELLIS.2 errors)
     Images that are assets themselves are post-processed straight into the game:
       textures -> seamless tiles   public/assets/textures/<id>.jpg
       icons    -> background cut   public/assets/icons/<id>.png
       art      -> key art          public/assets/art/<id>.jpg

The catalog (every sword, creature, building, tree, item, texture and piece of story art) comes from
tools/export_catalog.mjs. public/assets/manifest.json is updated after every asset, and the game swaps
in whatever exists on its next load. Everything is resumable: finished files are skipped.

ZeroGPU quota is per Hugging Face account per day. Anonymous use is blocked almost immediately, so log
in once in your own terminal first (the script never sees or asks for your token):
    hf auth login

  python tools/generate_assets.py                         # everything, in priority order
  python tools/generate_assets.py --cat weapons           # one category
  python tools/generate_assets.py --only hinoko           # one asset
  python tools/generate_assets.py --stage images --prio 2 # only images, priorities 1-2
"""
import argparse, json, shutil, subprocess, sys, time, zlib
from pathlib import Path

from gradio_client import Client, handle_file

ROOT = Path(__file__).resolve().parents[1]
SRC = ROOT / 'assets_src'
PUB = ROOT / 'public' / 'assets'
MANIFEST = PUB / 'manifest.json'
QWEN = 'hugging-apps/qwen-image-2-1'
TRELLIS = 'microsoft/TRELLIS.2'
HUNYUAN = 'tencent/Hunyuan3D-2.1'
NEGATIVE = 'text, watermark, logo, signature, cropped, cut off, multiple objects, blurry, low quality, cartoon, deformed'


class QuotaExhausted(Exception):
    pass


def log(*a):
    print(time.strftime('%H:%M:%S'), *a, flush=True)


def load_catalog():
    subprocess.run(['node', str(ROOT / 'tools' / 'export_catalog.mjs')], cwd=ROOT, check=True)
    return json.loads((SRC / 'catalog.json').read_text(encoding='utf-8'))


def manifest_set(cat, key, rel):
    m = json.loads(MANIFEST.read_text()) if MANIFEST.exists() else {}
    m.setdefault(cat, {})[str(key)] = rel
    MANIFEST.write_text(json.dumps(m, indent=2))


_clients = {}
def client(space):
    if space not in _clients:
        _clients[space] = Client(space, verbose=False)
    return _clients[space]


def call(space, *args, **kw):
    try:
        return client(space).predict(*args, **kw)
    except Exception as e:
        msg = str(e).lower()
        if 'quota' in msg or 'runs limit' in msg or 'exceeded your' in msg:
            raise QuotaExhausted(str(e))
        raise


def seed_of(s):
    return zlib.crc32(s.encode()) % 100000  # stable across runs


# ------------------------------------------------------------------ post-processing
def make_tileable(im):
    """Cross-fade the image with a half-offset copy of itself so its edges wrap seamlessly."""
    from PIL import Image, ImageChops
    w, h = im.size
    shifted = ImageChops.offset(im, w // 2, h // 2)
    mask = Image.new('L', (w, h))
    px = mask.load()
    for y in range(h):
        for x in range(w):
            dx, dy = abs(x - w / 2) / (w / 2), abs(y - h / 2) / (h / 2)
            px[x, y] = int(255 * min(1, max(dx, dy) ** 2 * 1.4))
    return Image.composite(shifted, im, mask)


def cutout(im, size=256):
    """Remove the white studio background by flood-filling from the borders (keeps white inside the object)."""
    from PIL import Image, ImageDraw, ImageFilter
    im = im.convert('RGB')
    w, h = im.size
    probe = im.copy()
    for pt in [(0, 0), (w - 1, 0), (0, h - 1), (w - 1, h - 1), (w // 2, 0), (w // 2, h - 1), (0, h // 2), (w - 1, h // 2)]:
        if min(probe.getpixel(pt)) > 225:
            ImageDraw.floodfill(probe, pt, (255, 0, 255), thresh=28)
    alpha = Image.new('L', (w, h), 255)
    ap, pp = alpha.load(), probe.load()
    for y in range(h):
        for x in range(w):
            if pp[x, y] == (255, 0, 255):
                ap[x, y] = 0
    alpha = alpha.filter(ImageFilter.GaussianBlur(1.2))
    out = im.convert('RGBA')
    out.putalpha(alpha)
    bbox = alpha.point(lambda v: 255 if v > 20 else 0).getbbox() or (0, 0, w, h)
    out = out.crop(bbox)
    s = max(out.size)
    sq = Image.new('RGBA', (s, s), (0, 0, 0, 0))
    sq.paste(out, ((s - out.size[0]) // 2, (s - out.size[1]) // 2))
    return sq.resize((size, size), Image.LANCZOS)


# ------------------------------------------------------------------ stage 1: images (Qwen-Image 2.1)
def gen_image(a):
    out = SRC / 'images' / a['cat'] / f"{a['id']}.png"
    if not out.exists():
        out.parent.mkdir(parents=True, exist_ok=True)
        log('image  ', a['cat'], a['id'])
        res = 1536 if a['cat'] == 'art' else 1024
        img = call(QWEN, prompt=a['prompt'], input_images=[], negative_prompt=NEGATIVE, true_cfg_scale=4.0,
                   num_inference_steps=40, seed=seed_of(a['cat'] + a['id']), resolution=res, aspect_ratio=a['ratio'], api_name='/generate')
        from PIL import Image
        Image.open(img).convert('RGB').save(out)
    publish_image(a, out)
    return out


def publish_image(a, png):
    from PIL import Image
    cat, i = a['cat'], a['id']
    if cat == 'textures':
        dst = PUB / 'textures' / f'{i}.jpg'
        if not dst.exists():
            dst.parent.mkdir(parents=True, exist_ok=True)
            make_tileable(Image.open(png).convert('RGB')).save(dst, quality=90)
        manifest_set('textures', i, f'assets/textures/{i}.jpg')
    elif cat == 'icons':
        dst = PUB / 'icons' / f'{i}.png'
        if not dst.exists():
            dst.parent.mkdir(parents=True, exist_ok=True)
            cutout(Image.open(png)).save(dst)
        manifest_set('icons', i, f'assets/icons/{i}.png')
    elif cat == 'art':
        dst = PUB / 'art' / f'{i}.jpg'
        if not dst.exists():
            dst.parent.mkdir(parents=True, exist_ok=True)
            im = Image.open(png).convert('RGB')
            im.thumbnail((1920, 1920))
            im.save(dst, quality=88)
        manifest_set('art', i, f'assets/art/{i}.jpg')


# ------------------------------------------------------------------ stage 2: 3D (TRELLIS.2)
def _trellis2(png, a):
    call(TRELLIS, api_name='/start_session')
    pre = call(TRELLIS, input=handle_file(str(png)), api_name='/preprocess_image')
    call(TRELLIS, image=handle_file(pre), seed=seed_of(a['id']), resolution='1024', api_name='/image_to_3d')
    glb = call(TRELLIS, decimation_target=a.get('decimate', 60000), texture_size=a.get('tex', 2048), api_name='/extract_glb')
    return glb[0] if isinstance(glb, (list, tuple)) else glb


def _hunyuan21(png, a):
    res = call(HUNYUAN, image=handle_file(str(png)), steps=30, guidance_scale=5.0, seed=seed_of(a['id']),
               octree_resolution=256, check_box_rembg=True, num_chunks=8000, api_name='/generation_all')
    textured = res[1] if isinstance(res, (list, tuple)) else res
    return textured['value'] if isinstance(textured, dict) else textured


def gen_model(a):
    out = PUB / a['cat'] / f"{a['id']}.glb"
    rel = f"assets/{a['cat']}/{a['id']}.glb"
    if out.exists():
        manifest_set(a['cat'], a['id'], rel)
        return out
    png = gen_image(a)
    out.parent.mkdir(parents=True, exist_ok=True)
    for name, fn in [('TRELLIS.2', _trellis2), ('Hunyuan3D-2.1', _hunyuan21)]:
        try:
            log('3D     ', a['cat'], a['id'], 'via', name)
            shutil.copy(fn(png, a), out)
            manifest_set(a['cat'], a['id'], rel)
            log('   ->', out.relative_to(ROOT), f'{out.stat().st_size // 1024} KB')
            return out
        except QuotaExhausted:
            raise
        except Exception as e:
            log('  ', name, 'failed:', str(e)[:200])
    return None


# ------------------------------------------------------------------ main
def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--stage', default='all', choices=['images', 'models', 'all'])
    ap.add_argument('--cat', help='comma list: textures,art,weapons,mobs,buildings,flora,icons')
    ap.add_argument('--only', help='single asset id')
    ap.add_argument('--prio', type=int, default=99, help='only assets with priority <= this (1 = most important)')
    ap.add_argument('--limit', type=int, default=9999)
    a = ap.parse_args()

    cat = load_catalog()
    cats = set(a.cat.split(',')) if a.cat else None
    todo = [x for x in cat['assets'] if (not cats or x['cat'] in cats) and (not a.only or x['id'] == a.only) and x['prio'] <= a.prio]
    todo.sort(key=lambda x: (x['prio'], x['model']))
    log(f"{len(todo)} assets queued ({sum(x['model'] for x in todo)} with 3D models)")
    done = 0
    try:
        for x in todo[:a.limit]:
            try:
                if x['model'] and a.stage in ('models', 'all'):
                    gen_model(x)
                else:
                    gen_image(x)
                done += 1
            except QuotaExhausted:
                raise
            except Exception as e:
                log('FAILED', x['cat'], x['id'], str(e)[:200])
    except QuotaExhausted as e:
        log('ZeroGPU quota used up for now:', str(e)[:200])
        log(f'{done} assets done this run. Finished files are kept; run the same command again when the quota resets.')
        sys.exit(2)
    log(f'done: {done} assets. Reload the game to see them.')


if __name__ == '__main__':
    main()
