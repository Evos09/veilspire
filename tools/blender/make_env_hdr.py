"""
Bakes Veilspire's image-based-lighting environment: public/assets/env.hdr, an equirectangular Radiance HDR (RGBE)
of a golden-afternoon sky over a soft grassland ground. Author: Claude

The game (src/render/Environment.ts) prefilters it into a PMREM: scene.environment until the first capture of the
live procedural sky, the fallback when that capture fails, and the light for interiors.
How it is made (Cycles, no downloads):
  * world = Sky Texture (Multiple / Single Scattering, i.e. Nishita; Hosek-Wilkie on older Blenders), sun 12 deg up
    where the game's late-afternoon sun stands (north-west). Camera rays see the sky WITHOUT the sun disc — the game
    has its own sun light, and a ~1e5 disc would overflow the half-float texture three.js loads it into — while
    the ground is lit by the full sky + sun (Light Path "Is Camera Ray" switch).
  * ground = a 20 km diffuse plane (warm olive grass albedo) under an equirectangular panoramic camera 1.6 m up,
    denoised; the rows just below the horizon then fade into the horizon haze (aerial perspective => soft ground).
  * scaled so that a white surface facing up reflects 1.0 (E_up / pi = 1), so the game's environmentIntensity is
    a plain "how bright is the sky" factor; clamped to 64 for half-float safety.
Axes follow three.js' equirect convention (image centre = +X, three +Z = Blender -Y), like any Blender-made HDRI.
Also writes a tone-mapped preview: assets_src/previews/env_hdr.png.
Run:  blender -b -P tools/blender/make_env_hdr.py -- [out.hdr (default public/assets/env.hdr)] [width (default 2048)]
"""
import sys, os, math, struct, zlib
import bpy
import numpy as np

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
ARGS = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
OUT = os.path.abspath(ARGS[0]) if ARGS else os.path.join(ROOT, 'public', 'assets', 'env.hdr')
W = int(ARGS[1]) if len(ARGS) > 1 else 2048
H = W // 2
PREVIEW = os.path.join(ROOT, 'assets_src', 'previews', 'env_hdr.png')

SUN_ELEVATION = 12.0      # degrees: golden afternoon (a low sun through aerosol haze)
SUN_ROTATION = -43.5      # degrees about +Z (0 = +Y, positive toward +X): north-west (three.js -X/-Z), where main.ts has it at ~17:00
GROUND_ALBEDO = (0.11, 0.12, 0.055)  # linear: sun-dried grass / earth
CAM_HEIGHT = 1.6
HAZE_DEG = 4.0            # the ground fades into the horizon haze over this many degrees below the horizon
MAX_VALUE = 64.0          # clamp (after normalisation): half-float safe, no fireflies in the PMREM

# ------------------------------------------------------------------ scene
def reset():
    """Start from an empty factory scene."""
    bpy.ops.wm.read_factory_settings(use_empty=True)

def sky_node(nodes, disc):
    """A Sky Texture node set to the golden-afternoon sky; `disc` toggles the sun disc."""
    n = nodes.new('ShaderNodeTexSky')
    types = [i.identifier for i in n.bl_rna.properties['sky_type'].enum_items]
    n.sky_type = next(t for t in ('MULTIPLE_SCATTERING', 'SINGLE_SCATTERING', 'NISHITA', 'HOSEK_WILKIE') if t in types)
    for k, v in dict(sun_disc=disc, sun_elevation=math.radians(SUN_ELEVATION), sun_rotation=math.radians(SUN_ROTATION),
                     altitude=150.0, air_density=1.0, aerosol_density=4.0, dust_density=4.0, ozone_density=1.0,
                     sun_intensity=1.0, turbidity=3.5, ground_albedo=0.25).items():
        if hasattr(n, k): setattr(n, k, v)
    if n.sky_type == 'HOSEK_WILKIE':  # analytic models take a sun direction vector instead of elevation / rotation
        e, r = math.radians(SUN_ELEVATION), math.radians(SUN_ROTATION)
        n.sun_direction = (math.cos(e) * math.sin(r), math.cos(e) * math.cos(r), math.sin(e))
    return n

def build_world():
    """World shader: the sky with its sun for the ground (and every non-camera ray), the disc-less sky for camera rays."""
    w = bpy.data.worlds.new('GoldenAfternoon'); bpy.context.scene.world = w
    w.use_nodes = True
    nt = w.node_tree; nodes, links = nt.nodes, nt.links
    for n in list(nodes):
        if n.type != 'OUTPUT_WORLD': nodes.remove(n)
    out = next(n for n in nodes if n.type == 'OUTPUT_WORLD')
    lit, cam = sky_node(nodes, True), sky_node(nodes, False)
    path = nodes.new('ShaderNodeLightPath')
    mix = nodes.new('ShaderNodeMix'); mix.data_type = 'RGBA'
    bg = nodes.new('ShaderNodeBackground'); bg.inputs['Strength'].default_value = 1.0
    links.new(path.outputs['Is Camera Ray'], mix.inputs['Factor'])
    links.new(lit.outputs['Color'], mix.inputs[6])  # A: what the ground sees (with the sun)
    links.new(cam.outputs['Color'], mix.inputs[7])  # B: what the camera sees (no disc)
    links.new(mix.outputs[2], bg.inputs['Color'])
    links.new(bg.outputs['Background'], out.inputs['Surface'])
    for k, v in dict(sampling_method='MANUAL', sample_map_resolution=4096).items():  # the sun disc is tiny: fine importance map
        try: setattr(w.cycles, k, v)
        except (AttributeError, TypeError): pass
    print('ENV sky type:', lit.sky_type)

def build_ground():
    """The soft ground: a 20 km matte plane in a sun-dried grass colour, no specular."""
    bpy.ops.mesh.primitive_plane_add(size=20000, location=(0, 0, 0))
    g = bpy.context.active_object; g.name = 'Ground'
    m = bpy.data.materials.new('Ground')
    if not m.node_tree: m.use_nodes = True
    b = m.node_tree.nodes['Principled BSDF']
    b.inputs['Base Color'].default_value = (*GROUND_ALBEDO, 1)
    b.inputs['Roughness'].default_value = 1.0
    for name in ('Specular IOR Level', 'Specular'):
        if name in b.inputs: b.inputs[name].default_value = 0.0; break
    g.data.materials.append(m)

def build_camera():
    """Equirectangular 360 x 180 panoramic camera CAM_HEIGHT above the ground, image centre looking along +X."""
    c = bpy.data.cameras.new('Pano'); c.type = 'PANO'
    c.panorama_type = 'EQUIRECTANGULAR'
    c.latitude_min, c.latitude_max = -math.pi / 2, math.pi / 2
    c.longitude_min, c.longitude_max = -math.pi, math.pi
    o = bpy.data.objects.new('Pano', c); bpy.context.scene.collection.objects.link(o)
    o.location = (0, 0, CAM_HEIGHT)
    o.rotation_euler = (math.radians(90), 0, math.radians(-90))  # look along +X, Z up: the standard HDRI layout
    bpy.context.scene.camera = o

def render(tmp):
    """Render the panorama with Cycles (CPU, denoised, linear Standard view) to a 32-bit EXR at `tmp`."""
    s = bpy.context.scene
    s.render.engine = 'CYCLES'
    s.cycles.device = 'CPU'
    s.cycles.samples = 128
    s.cycles.use_adaptive_sampling = True; s.cycles.adaptive_threshold = 0.005
    s.cycles.max_bounces = 2; s.cycles.sample_clamp_direct = 0; s.cycles.sample_clamp_indirect = 0
    s.cycles.use_denoising = True
    try: s.cycles.denoiser = 'OPENIMAGEDENOISE'
    except TypeError: pass
    s.render.resolution_x, s.render.resolution_y, s.render.resolution_percentage = W, H, 100
    s.render.film_transparent = False
    s.view_settings.view_transform = 'Standard'; s.view_settings.look = 'None'
    s.view_settings.exposure = 0.0; s.view_settings.gamma = 1.0
    st = s.render.image_settings
    st.file_format = 'OPEN_EXR'; st.color_depth = '32'; st.color_mode = 'RGB'
    s.render.filepath = tmp
    bpy.ops.render.render(write_still=True)

# ------------------------------------------------------------------ post: haze, normalise, clamp
def load_pixels(path):
    """Linear float RGB pixels of an image file as an (H, W, 3) array, rows bottom -> top."""
    img = bpy.data.images.load(path)
    a = np.empty(img.size[0] * img.size[1] * 4, np.float32); img.pixels.foreach_get(a)
    a = a.reshape(img.size[1], img.size[0], 4)[:, :, :3].copy()  # rows bottom -> top
    bpy.data.images.remove(img)
    return a

def post(a):
    """Fade the ground into the horizon haze, normalise (white surface facing up reflects 1.0) and clamp to MAX_VALUE."""
    el = ((np.arange(H) + 0.5) / H - 0.5) * math.pi  # elevation of each row (bottom row = nadir)
    # horizon haze colour per column: the sky just above the horizon, lightly blurred across columns
    band = (el > math.radians(0.3)) & (el < math.radians(2.0))
    haze = a[band].mean(axis=0)
    k = 15; haze = np.stack([np.convolve(np.pad(haze[:, c], k, mode='wrap'), np.ones(2 * k + 1) / (2 * k + 1), 'valid') for c in range(3)], axis=1)
    below = (el < 0) & (el > -math.radians(HAZE_DEG))
    t = np.clip(1 + el[below] / math.radians(HAZE_DEG), 0, 1)  # 1 at the horizon -> 0 at -HAZE_DEG
    wgt = (t * t * (3 - 2 * t))[:, None, None] * 0.9
    a[below] = a[below] * (1 - wgt) + haze[None, :, :] * wgt
    # normalise: cosine-weighted upper hemisphere => a white surface facing up reflects 1.0
    up = el > 0
    wrow = (np.sin(el) * np.cos(el))[up]  # cos(zenith) * solid-angle weight of the row
    lum = a[up] @ np.array([0.2126, 0.7152, 0.0722], np.float32)
    e_up = (lum.mean(axis=1) * wrow).sum() * 2 * math.pi / H  # (1/pi) * integral of L cos dw, dw = cos(el) del dphi
    scale = 1.0 / e_up
    a *= scale
    print(f'ENV scale {scale:.4g}; raw max {a.max() / scale:.4g}')
    return np.clip(a, 0, MAX_VALUE)

def stats(a):
    """Print where the brightest texel is (as a three.js direction) and the zenith / horizon / ground / nadir levels."""
    lum = a @ np.array([0.2126, 0.7152, 0.0722], np.float32)
    r, c = np.unravel_index(np.argmax(lum), lum.shape)
    el = ((r + 0.5) / H - 0.5) * math.pi
    u = (c + 0.5) / W  # three.js: u = atan2(z, x) / 2pi + 0.5
    phi = (u - 0.5) * 2 * math.pi
    d = (math.cos(el) * math.cos(phi), math.sin(el), math.cos(el) * math.sin(phi))
    print(f'ENV brightest {lum.max():.3g} at three.js direction ({d[0]:.2f}, {d[1]:.2f}, {d[2]:.2f}); '
          f'zenith {lum[-1].mean():.3g}, horizon {lum[H // 2].mean():.3g}, ground {lum[H // 4].mean():.3g}, nadir {lum[0].mean():.3g}')

# ------------------------------------------------------------------ write (own RGBE encoder: Image.save() applies the view transform)
def rgbe(a):
    """Float RGB (rows bottom -> top) to RGBE bytes (rows top -> bottom), as Radiance's float2rgbe()."""
    a = a[::-1]
    v = a.max(axis=2)
    m, e = np.frexp(v)
    scale = np.where(v > 1e-32, m * 256.0 / np.maximum(v, 1e-32), 0)
    out = np.zeros(a.shape[:2] + (4,), np.uint8)
    out[..., :3] = np.clip(a * scale[..., None], 0, 255).astype(np.uint8)
    out[..., 3] = np.where(v > 1e-32, e + 128, 0).astype(np.uint8)
    return out

def rle(row):
    """Run-length encode one channel of one scanline (new-style Radiance RLE: runs of >= 3 as 128+n, else literals)."""
    starts = np.concatenate(([0], np.flatnonzero(row[1:] != row[:-1]) + 1))
    lens = np.diff(np.concatenate((starts, [len(row)])))
    out, lit = bytearray(), bytearray()
    def flush():
        for k in range(0, len(lit), 128): out.append(len(lit[k:k + 128])); out.extend(lit[k:k + 128])
        lit.clear()
    for s0, n in zip(starts.tolist(), lens.tolist()):
        v = int(row[s0])
        if n >= 3:
            flush()
            while n > 0: r = min(n, 127); out.extend((128 + r, v)); n -= r
        else: lit.extend(bytes((v,)) * n)
    flush()
    return out

def save_hdr(a, path):
    """Write `a` (float RGB, rows bottom -> top) as an RLE Radiance HDR and verify it by reading it back."""
    px = rgbe(a)
    with open(path, 'wb') as f:
        f.write(b'#?RADIANCE\n# Veilspire golden-afternoon sky (tools/blender/make_env_hdr.py)\nFORMAT=32-bit_rle_rgbe\n\n')
        f.write(f'-Y {H} +X {W}\n'.encode())
        head = bytes((2, 2, W >> 8, W & 255))
        for y in range(H):
            f.write(head)
            for c in range(4): f.write(rle(px[y, :, c]))
    back = load_pixels(path)  # verify with Blender's own reader (RGBE keeps ~1 % precision)
    err = np.abs(back - a).max() / max(a.max(), 1e-6)
    rel = np.median(np.abs(back - a) / np.maximum(a, 1e-3))
    print(f'ENV wrote {path}: {os.path.getsize(path) / 1e6:.2f} MB, {W}x{H}, round-trip error {err:.2%} of max, median {rel:.2%}')

def save_preview(a, path):
    """Half-size, Reinhard-tone-mapped sRGB PNG of the HDR (own writer, for the same colour-management reason)."""
    os.makedirs(os.path.dirname(path), exist_ok=True)
    p = a.reshape(H // 2, 2, W // 2, 2, 3).mean(axis=(1, 3)) * 0.6
    p = p / (1 + p @ np.array([0.2126, 0.7152, 0.0722], np.float32))[..., None]  # luminance Reinhard: keeps the glow golden
    p = np.where(p <= 0.0031308, p * 12.92, 1.055 * np.power(p, 1 / 2.4) - 0.055)
    px = (np.clip(p[::-1], 0, 1) * 255 + 0.5).astype(np.uint8)  # rows top -> bottom
    raw = b''.join(b'\x00' + px[y].tobytes() for y in range(px.shape[0]))
    def chunk(t, d): return struct.pack('>I', len(d)) + t + d + struct.pack('>I', zlib.crc32(t + d) & 0xffffffff)
    with open(path, 'wb') as f:
        f.write(b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', W // 2, H // 2, 8, 2, 0, 0, 0))
                + chunk(b'IDAT', zlib.compress(raw, 9)) + chunk(b'IEND', b''))
    print('ENV preview', path)

def main():
    """Build the scene, render, post-process, then write the HDR and its preview."""
    reset(); build_world(); build_ground(); build_camera()
    tmp = os.path.join(os.path.dirname(OUT), '_env_render.exr')
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    try:
        render(tmp)
        a = post(load_pixels(tmp))
    finally:
        if os.path.exists(tmp): os.remove(tmp)
    stats(a)
    save_hdr(a, OUT)
    save_preview(a, PREVIEW)

main()
