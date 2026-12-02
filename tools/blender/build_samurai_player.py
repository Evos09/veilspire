"""
Veilspire: High-detail playable Samurai character ('samurai') built from assets_src/samurai_warrior.glb.

Key quality features:
  - Decimated cleanly to 44k tris ('Body') with welded seams and Smart UV Project.
  - Full Cycles tangent-space NORMAL map + Cycles AMBIENT OCCLUSION (AO) map baked from the 1.5M-tri sculpt
    so every fabric fold, obi knot, hair lock, and facial plane has rich sculptural depth.
  - Voxel-geodesic skinning (ronin_weights.py) computed FIRST, then baked into UV space as clean anatomical
    part masks (head/neck, hands, forearms, shins, feet) so clothing & skin NEVER bleed across gaps
    (e.g. zero skin blotches on hakama, zero tan rectangles on shoulders, crisp sleeve cuffs).
  - Rich woven PBR albedo & roughness textures with lifted indigo kimono, deep crimson obi sash & tails,
    ivory V-collar, beige under-sleeves, charcoal bracers, pleated charcoal-brown hakama, corded shin wraps,
    waraji sandals, and clean geometry-separated hair & detailed sculpted face.
  - Shared Wanderer skeleton, all retargeted mocap clips (Idle/Walk/Run/Sprint/etc.), _CLOTH wind weights,
    and automatic LOD1 export.
"""
import json
import math
import os
import subprocess
import sys
import tempfile

sys.path.insert(0, os.path.dirname(__file__))
import bpy
import bmesh
import numpy as np
from mathutils import Matrix, Vector

import lib
import build_humans as H
import rig_ronin

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
SRC = os.path.join(ROOT, 'assets_src', 'samurai_warrior.glb')
OUT = os.path.join(ROOT, 'public', 'assets', 'characters')
PREV = os.path.join(ROOT, 'assets_src', 'previews')
WORK = os.path.join(tempfile.gettempdir(), 'veilspire_samurai_v2')
os.makedirs(WORK, exist_ok=True)
os.makedirs(PREV, exist_ok=True)

TARGET_HEIGHT = 1.88
TARGET_TRIS = 44000
TEX = 2048
LOD_RATIO = 0.25


def active(o):
    bpy.ops.object.select_all(action='DESELECT')
    o.select_set(True)
    bpy.context.view_layer.objects.active = o


def make_bake_image(name, size, colorspace='Non-Color', is_float=False):
    img = bpy.data.images.new(name, width=size, height=size, alpha=False, float_buffer=is_float)
    img.colorspace_settings.name = colorspace
    return img


def samurai_bones():
    """Exact rig_ronin bone names & axes fitted to samurai_warrior.glb (1.88 m tall, feet z=0, front -Y)."""
    UP, DOWN, FWD = H.UP, H.DOWN, H.FWD
    bones = [
        ('hips',  (0, 0.00, 0.94), (0, 0.00, 1.07), None, UP),
        ('spine', (0, 0.00, 1.07), (0, 0.00, 1.27), 'hips', UP),
        ('chest', (0, 0.00, 1.27), (0, -0.01, 1.48), 'spine', UP),
        ('neck',  (0, -0.01, 1.48), (0, -0.02, 1.60), 'chest', UP),
        ('head',  (0, -0.02, 1.60), (0, -0.02, 1.85), 'neck', UP),
        ('back',  (0.04, 0.14, 1.44), (-0.20, 0.18, 1.14), 'chest', UP),
    ]
    for s, x in (('L', 1), ('R', -1)):
        bones += [
            (f'shoulder_{s}',  (0.05 * x, -0.01, 1.46), (0.18 * x, -0.01, 1.45), 'chest', UP),
            (f'upper_arm_{s}', (0.19 * x, -0.01, 1.45), (0.27 * x, -0.01, 1.18), f'shoulder_{s}', DOWN),
            (f'forearm_{s}',   (0.27 * x, -0.01, 1.18), (0.29 * x, -0.03, 0.93), f'upper_arm_{s}', DOWN),
            (f'hand_{s}',      (0.29 * x, -0.03, 0.93), (0.30 * x, -0.04, 0.78), f'forearm_{s}', DOWN),
            (f'thigh_{s}',     (0.11 * x, 0.00, 0.94),  (0.16 * x, -0.01, 0.49), 'hips', DOWN),
            (f'shin_{s}',      (0.16 * x, -0.01, 0.49), (0.18 * x, 0.02, 0.10),  f'thigh_{s}', DOWN),
            (f'foot_{s}',      (0.18 * x, 0.02, 0.10),  (0.20 * x, -0.14, 0.03), f'shin_{s}', FWD),
        ]
    bones.append(('weapon_R', (-0.30, -0.04, 0.84), (-0.30, -0.28, 0.84), 'hand_R', FWD))
    assert sorted(b[0] for b in bones) == sorted(b[0] for b in H.BONES)
    return bones


def store_part_masks_as_vcol(body):
    """
    Encode exact geodesic bone-group membership into two float vertex color attributes so Cycles can bake
    them cleanly into UV space (zero bleed between arms/hands and torso/hakama!):
      MaskA (RGB): R = head+neck, G = hand_L+hand_R, B = forearm_L+forearm_R
      MaskB (RGB): R = upper_arm_L+upper_arm_R, G = shin_L+shin_R, B = foot_L+foot_R
    """
    me = body.data
    n = len(me.vertices)
    vg_idx = {g.name: g.index for g in body.vertex_groups}

    def group_w(names):
        ids = {vg_idx[nm] for nm in names if nm in vg_idx}
        arr = np.zeros(n, np.float32)
        for i, v in enumerate(me.vertices):
            s = 0.0
            for g in v.groups:
                if g.group in ids:
                    s += g.weight
            arr[i] = min(1.0, s)
        return arr

    a_r = group_w(['head', 'neck'])
    a_g = group_w(['hand_L', 'hand_R'])
    a_b = group_w(['forearm_L', 'forearm_R'])
    b_r = group_w(['upper_arm_L', 'upper_arm_R'])
    b_g = group_w(['shin_L', 'shin_R'])
    b_b = group_w(['foot_L', 'foot_R'])

    for attr_name, (r, g, b) in (('MaskA', (a_r, a_g, a_b)), ('MaskB', (b_r, b_g, b_b))):
        if attr_name in me.color_attributes:
            me.color_attributes.remove(me.color_attributes[attr_name])
        ca = me.color_attributes.new(attr_name, 'FLOAT_COLOR', 'POINT')
        rgba = np.ones((n, 4), np.float32)
        rgba[:, 0] = r
        rgba[:, 1] = g
        rgba[:, 2] = b
        ca.data.foreach_set('color', rgba.reshape(-1))


def bake_all_maps(hi, lo):
    sc = bpy.context.scene
    sc.render.engine = 'CYCLES'
    sc.cycles.device = 'CPU'
    sc.cycles.use_adaptive_sampling = False
    sc.cycles.use_denoising = False
    sc.render.bake.margin = 14
    sc.render.bake.margin_type = 'EXTEND'
    sc.render.bake.cage_extrusion = 0.035
    sc.render.bake.max_ray_distance = 0.08

    mat = bpy.data.materials.new('BakeTarget')
    nt = mat.node_tree
    nt.nodes.clear()
    out_n = nt.nodes.new('ShaderNodeOutputMaterial')
    bsdf = nt.nodes.new('ShaderNodeBsdfPrincipled')
    nt.links.new(bsdf.outputs[0], out_n.inputs[0])
    tex_node = nt.nodes.new('ShaderNodeTexImage')
    lo.data.materials.clear()
    lo.data.materials.append(mat)

    # 1. Tangent-space Normal map from 1.5M-tri sculpt
    sc.cycles.samples = 1
    sc.render.bake.use_selected_to_active = True
    nrm_img = make_bake_image('samurai_nrm', TEX, 'Non-Color', False)
    tex_node.image = nrm_img
    nt.nodes.active = tex_node
    bpy.ops.object.select_all(action='DESELECT')
    hi.select_set(True)
    lo.select_set(True)
    bpy.context.view_layer.objects.active = lo
    bpy.ops.object.bake(type='NORMAL', normal_space='TANGENT')
    nrm_path = os.path.join(WORK, 'normal.png')
    nrm_img.filepath_raw = nrm_path
    nrm_img.file_format = 'PNG'
    nrm_img.save()
    print('BAKED normal:', nrm_path)

    # 2. Cycles Ambient Occlusion map from 1.5M-tri sculpt (sculptural fold depth!)
    sc.cycles.samples = 12
    ao_img = make_bake_image('samurai_ao', TEX, 'Non-Color', False)
    tex_node.image = ao_img
    nt.nodes.active = tex_node
    bpy.ops.object.bake(type='AO')
    ao_arr = np.empty(TEX * TEX * 4, np.float32)
    ao_img.pixels.foreach_get(ao_arr)
    ao_arr = ao_arr.reshape(TEX, TEX, 4)[:, :, 0].copy()
    print('BAKED AO')

    # 3. Bake low-poly Position, World Normal, MaskA, MaskB via EMIT (1 sample, super fast)
    sc.cycles.samples = 1
    sc.render.bake.use_selected_to_active = False
    geo = nt.nodes.new('ShaderNodeNewGeometry')
    emit = nt.nodes.new('ShaderNodeEmission')
    nt.links.new(emit.outputs[0], out_n.inputs[0])

    def bake_emit(name, link_src):
        nt.links.new(link_src, emit.inputs['Color'])
        img = make_bake_image(name, TEX, 'Non-Color', True)
        tex_node.image = img
        nt.nodes.active = tex_node
        active(lo)
        bpy.ops.object.bake(type='EMIT')
        arr = np.empty(TEX * TEX * 4, np.float32)
        img.pixels.foreach_get(arr)
        return arr.reshape(TEX, TEX, 4)[:, :, :3].copy()

    comb_pos = nt.nodes.new('ShaderNodeVectorMath')
    comb_pos.operation = 'MULTIPLY_ADD'
    comb_pos.inputs[1].default_value = (0.5, 0.5, 0.5)
    comb_pos.inputs[2].default_value = (0.5, 0.5, 0.0)
    nt.links.new(geo.outputs['Position'], comb_pos.inputs[0])
    pos_arr = bake_emit('pos', comb_pos.outputs[0])

    comb_n = nt.nodes.new('ShaderNodeVectorMath')
    comb_n.operation = 'MULTIPLY_ADD'
    comb_n.inputs[1].default_value = (0.5, 0.5, 0.5)
    comb_n.inputs[2].default_value = (0.5, 0.5, 0.5)
    nt.links.new(geo.outputs['Normal'], comb_n.inputs[0])
    wn_arr = bake_emit('wn', comb_n.outputs[0])

    attr_a = nt.nodes.new('ShaderNodeAttribute')
    attr_a.attribute_name = 'MaskA'
    mask_a = bake_emit('maskA', attr_a.outputs['Color'])

    attr_b = nt.nodes.new('ShaderNodeAttribute')
    attr_b.attribute_name = 'MaskB'
    mask_b = bake_emit('maskB', attr_b.outputs['Color'])

    np.savez_compressed(
        os.path.join(WORK, 'bake_data.npz'),
        pos=pos_arr, wn=wn_arr, ao=ao_arr, mask_a=mask_a, mask_b=mask_b,
    )
    print('BAKED pos, wn, ao, maskA, maskB')
    return nrm_path


def paint_textures_external():
    """Paint AAA PBR albedo + roughness in system Python using geodesic bone masks + Cycles AO."""
    script = os.path.join(WORK, 'paint_samurai_v2.py')
    code = r'''
import sys, numpy as np
from PIL import Image
from scipy.ndimage import gaussian_filter

work = sys.argv[1]
d = np.load(work + '/bake_data.npz')
pos, wn, ao, mA, mB = d['pos'], d['wn'], d['ao'], d['mask_a'], d['mask_b']
H, W, _ = pos.shape

X = (pos[:, :, 0] - 0.5) * 2.0
Y = (pos[:, :, 1] - 0.5) * 2.0
Z = pos[:, :, 2] * 2.0
NX = (wn[:, :, 0] - 0.5) * 2.0
NY = (wn[:, :, 1] - 0.5) * 2.0
NZ = (wn[:, :, 2] - 0.5) * 2.0

w_head = mA[:, :, 0]
w_hand = mA[:, :, 1]
w_fore = mA[:, :, 2]
w_uarm = mB[:, :, 0]
w_shin = mB[:, :, 1]
w_foot = mB[:, :, 2]

# Smooth step helper (supports both ascending a < b, descending a > b, and array bounds!)
def ss(a, b, x):
    d = b - a
    safe_d = np.where(np.abs(d) < 1e-5, 1e-5, d)
    t = np.clip((x - a) / safe_d, 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)

def blend(dst, col, mask):
    m = np.clip(mask, 0.0, 1.0)[:, :, None]
    return dst * (1.0 - m) + np.array(col, dtype=np.float32) * m

# Fine woven linen / silk micro-texture (pure organic fabric grain, zero grid!)
rng = np.random.default_rng(77)
fine = gaussian_filter(rng.standard_normal((H, W)).astype(np.float32), sigma=0.75) * 0.022
med = gaussian_filter(rng.standard_normal((H // 4, W // 4)).astype(np.float32), sigma=1.6)
med = np.repeat(np.repeat(med, 4, axis=0), 4, axis=1) * 0.032

# Smooth AO (keeps crevices rich without noisy grain) & subtle crease highlight
ao_s = np.clip(gaussian_filter(ao, sigma=1.2), 0.18, 1.0)
# Lift AO gently so dark clothes retain rich detail in real-time lighting
ao_shade = 0.52 + 0.58 * np.power(ao_s, 0.72)

# 1. Base fabric: Deep Indigo-Charcoal Kimono (lifted so folds read clearly in-game!)
albedo = np.full((H, W, 3), [0.165, 0.195, 0.255], dtype=np.float32)
rough = np.full((H, W), 0.85, dtype=np.float32)

# Subtle indigo-heather fabric variation on kimono
albedo += np.stack([med * 0.5, med * 0.6, med * 0.9], axis=2)

# 2. Pleated Dark Charcoal-Brown Hakama Trousers (below waist z < 0.96, excluding hands/forearms!)
not_arm = 1.0 - ss(0.25, 0.55, w_hand + w_fore)
hakama_m = ss(0.97, 0.92, Z) * ss(0.24, 0.30, Z) * not_arm
albedo = blend(albedo, [0.20, 0.185, 0.172], hakama_m)
rough = rough * (1 - hakama_m) + 0.88 * hakama_m

# 3. Shin Wraps (Kyahan) — strictly isolated by geodesic shin weight!
shin_m = ss(0.30, 0.65, w_shin) * ss(0.32, 0.25, Z) * ss(0.05, 0.08, Z)
albedo = blend(albedo, [0.21, 0.175, 0.145], shin_m)
# Criss-cross leather wrap bands on shins
cord_pat = ss(0.62, 0.85, np.abs(np.sin(Z * 44.0 + X * 22.0) * np.sin(Z * 44.0 - X * 22.0)))
albedo = blend(albedo, [0.36, 0.26, 0.18], shin_m * cord_pat)

# 4. Tabi Socks & Straw/Wood Waraji Sandals — strictly isolated by geodesic foot weight!
foot_m = ss(0.30, 0.65, w_foot) * ss(0.11, 0.06, Z)
albedo = blend(albedo, [0.17, 0.16, 0.155], foot_m)
sole_m = foot_m * ss(0.042, 0.022, Z)
albedo = blend(albedo, [0.46, 0.36, 0.24], sole_m)
strap_m = foot_m * ss(0.02, 0.06, Z) * ss(-0.02, -0.08, Y) * ss(0.4, 0.7, np.abs(np.sin(X * 40.0 + Y * 35.0)))
albedo = blend(albedo, [0.42, 0.32, 0.21], strap_m * 0.7)

# 5. Pale Beige Under-Sleeves & Charcoal Forearm Bracers — strictly isolated by geodesic forearm weight!
# Notice: kimono wide sleeve overhangs upper forearm; actual tight forearm wraps sit on forearm bone below z=1.18
fore_m = ss(0.38, 0.72, w_fore)
undersleeve_m = fore_m * ss(1.02, 1.07, Z) * ss(1.22, 1.16, Z)
albedo = blend(albedo, [0.56, 0.50, 0.43], undersleeve_m)
bracer_m = fore_m * ss(1.06, 1.01, Z) * ss(0.84, 0.89, Z)
albedo = blend(albedo, [0.16, 0.15, 0.155], bracer_m)
# Subtle horizontal wrap ridges on forearm bracers
wrap_ridge = bracer_m * ss(0.55, 0.85, np.sin(Z * 95.0) * 0.5 + 0.5)
albedo = blend(albedo, [0.23, 0.21, 0.20], wrap_ridge * 0.55)

# 6. Hands & Fingerless Glove Wraps — strictly isolated by geodesic hand weight (ZERO hip/hakama bleed!)
hand_m = ss(0.38, 0.72, w_hand)
albedo = blend(albedo, [0.64, 0.46, 0.37], hand_m)
rough = rough * (1 - hand_m) + 0.58 * hand_m
# Fingerless dark wrap across the back of the hand/wrist (z = 0.84..0.91)
glove_m = hand_m * ss(0.83, 0.87, Z)
albedo = blend(albedo, [0.16, 0.15, 0.155], glove_m)
rough = rough * (1 - glove_m) + 0.82 * glove_m

# 7. Deep Crimson Wrapped Obi Sash + Knotted Hanging Front Tails (torso core, excluding arms & upper hakama!)
torso_core = 1.0 - ss(0.20, 0.50, w_uarm + w_fore + w_hand)
obi_band = torso_core * ss(0.99, 1.025, Z) * ss(1.15, 1.11, Z)
# Hanging obi sash tails down the front center (strictly on the sculpted hanging strips in front -Y)
sash_tails = torso_core * ss(0.56, 0.61, Z) * ss(1.01, 0.96, Z) * ss(-0.095, -0.072, X) * ss(0.052, 0.032, X) * ss(-0.078, -0.105, Y)
obi_m = np.maximum(obi_band, sash_tails)
albedo = blend(albedo, [0.48, 0.145, 0.13], obi_m)
# Subtle woven crimson fold highlights
obi_hi = obi_m * ss(0.68, 0.92, ao_s)
albedo = blend(albedo, [0.58, 0.19, 0.165], obi_hi * 0.45)
rough = rough * (1 - obi_m) + 0.82 * obi_m

# 8. Clean Anatomical V-Neck Ivory Under-Collar (Juban) — tapers naturally to a V, NEVER a rectangle!
v_half_w = np.clip((Z - 1.32) * 0.30, 0.0, 0.068)
in_v = ss(v_half_w + 0.014, v_half_w - 0.004, np.abs(X))
inner_skin_w = np.clip((Z - 1.43) * 0.34, 0.0, 0.044)
in_neck_skin = ss(inner_skin_w + 0.010, inner_skin_w - 0.004, np.abs(X))
front_chest = torso_core * ss(-0.01, -0.045, Y) * ss(-0.1, -0.45, NY)
collar_m = front_chest * ss(1.31, 1.34, Z) * ss(1.56, 1.52, Z) * in_v * (1.0 - in_neck_skin)
albedo = blend(albedo, [0.76, 0.71, 0.62], collar_m)
# Chest V skin inside the collar (strictly inside the narrow V, NEVER spilling onto shoulders!)
chest_skin_m = front_chest * ss(1.42, 1.45, Z) * ss(1.56, 1.52, Z) * in_neck_skin
albedo = blend(albedo, [0.64, 0.46, 0.37], chest_skin_m)

# 9. Neck & Sculpted Samurai Head (strictly isolated to neck & head above kimono collar!)
head_m = ss(0.50, 0.82, w_head) * ss(1.505, 1.535, Z)
# Warm natural skin base on head & neck
skin_col = np.array([0.66, 0.48, 0.39], dtype=np.float32)
albedo = blend(albedo, skin_col, head_m)
rough = rough * (1 - head_m) + 0.56 * head_m

# Clean geometric separation of Hair vs Face Skin (aligned precisely to the 3D sculpted head!):
# Sculpted eyes are at Z = 1.696, brows at Z = 1.715, hairline at Z = 1.745, lips at Z = 1.636.
face_oval = (
    ss(1.55, 1.58, Z) * ss(1.742, 1.722, Z)
    * ss(0.076, 0.056, np.abs(X))
    * ss(-0.015, -0.048, Y)
    * ss(-0.15, -0.48, NY)
)
neck_cyl = ss(1.50, 1.53, Z) * ss(1.62, 1.59, Z) * ss(0.062, 0.046, np.abs(X)) * ss(0.02, -0.015, Y)
is_hair = head_m * (1.0 - np.maximum(face_oval, neck_cyl))
# Catch topknot, upper hair crown, and protruding forehead bangs cleanly!
crown_hair = head_m * ss(1.735, 1.752, Z)
forehead_bangs = head_m * ss(1.708, 1.724, Z) * ss(-0.076, -0.092, Y)
is_hair = np.maximum(is_hair, np.maximum(crown_hair, forehead_bangs))

# Rich dark espresso-brown tousled hair with subtle warm sheen
hair_col = np.array([0.145, 0.105, 0.088], dtype=np.float32)
albedo = blend(albedo, hair_col, is_hair)
rough = rough * (1 - is_hair) + 0.65 * is_hair

# Crisp, natural facial features aligned to the exact 3D sculpted sockets (eyes Z=1.696, brows Z=1.715, lips Z=1.636)
face_m = head_m * face_oval * (1.0 - is_hair)

# Soft natural eye-socket shading
socket_l = np.exp(-((X - 0.028) / 0.019) ** 2 - ((Z - 1.696) / 0.011) ** 2)
socket_r = np.exp(-((X + 0.028) / 0.019) ** 2 - ((Z - 1.696) / 0.011) ** 2)
albedo = blend(albedo, [0.49, 0.34, 0.27], face_m * (socket_l + socket_r) * 0.40)

# Focused samurai eyebrows right along the sculpted brow ridge (Z = 1.714)
brow_z_l = 1.714 - np.clip(0.030 - X, -0.018, 0.018) * 0.12
brow_z_r = 1.714 - np.clip(0.030 + X, -0.018, 0.018) * 0.12
brow_l = np.exp(-((X - 0.029) / 0.017) ** 2 - ((Z - brow_z_l) / 0.0038) ** 2)
brow_r = np.exp(-((X + 0.029) / 0.017) ** 2 - ((Z - brow_z_r) / 0.0038) ** 2)
albedo = blend(albedo, [0.12, 0.085, 0.07], face_m * np.clip(brow_l + brow_r, 0, 1) * 0.88)

# Subtle realistic eyes nestled cleanly inside the sculpted sockets (Z = 1.696)
for ex in (-0.028, 0.028):
    sclera = np.exp(-((X - ex) / 0.0105) ** 2 - ((Z - 1.696) / 0.0040) ** 2)
    albedo = blend(albedo, [0.86, 0.83, 0.80], face_m * ss(0.40, 0.72, sclera) * 0.78)
    iris = np.exp(-((X - ex) / 0.0048) ** 2 - ((Z - 1.696) / 0.0046) ** 2)
    albedo = blend(albedo, [0.13, 0.09, 0.068], face_m * ss(0.35, 0.70, iris) * 0.95)
    lash = np.exp(-((X - ex) / 0.0115) ** 2 - ((Z - 1.700) / 0.0020) ** 2)
    albedo = blend(albedo, [0.09, 0.065, 0.055], face_m * ss(0.35, 0.70, lash) * 0.85)

# Natural lips (Z = 1.636) & subtle jaw stubble
lips = np.exp(-((X) / 0.018) ** 2 - ((Z - 1.636) / 0.0052) ** 2)
albedo = blend(albedo, [0.48, 0.30, 0.25], face_m * lips * 0.65)
lip_line = np.exp(-((X) / 0.017) ** 2 - ((Z - 1.636) / 0.0016) ** 2)
albedo = blend(albedo, [0.26, 0.16, 0.13], face_m * lip_line * 0.55)
stubble = face_m * ss(1.642, 1.610, Z) * ss(0.052, 0.032, np.abs(X))
albedo = blend(albedo, [0.42, 0.31, 0.25], stubble * 0.28)

# Apply sculptural Cycles AO + fine fabric weave (gentler AO on face so face stays clear & luminous!)
ao_final = ao_shade * (1.0 - face_m * 0.45) + (0.78 + 0.22 * ao_s) * (face_m * 0.45)
albedo = albedo * ao_final[:, :, None] + fine[:, :, None] * (1.0 - face_m[:, :, None] * 0.7)
albedo = np.clip(albedo, 0.03, 0.96)

# Save flipped for PNG (Blender bottom-to-top -> PNG top-to-bottom)
Image.fromarray(np.clip(albedo[::-1] * 255.0, 0, 255).astype(np.uint8), 'RGB').save(work + '/albedo.png')
Image.fromarray(np.clip(rough[::-1] * 255.0, 0, 255).astype(np.uint8), 'L').save(work + '/rough.png')
print('PAINTED v2 albedo & roughness OK')
'''
    with open(script, 'w', encoding='utf-8') as f:
        f.write(code)
    subprocess.run(['python', script, WORK], check=True)
    return os.path.join(WORK, 'albedo.png'), os.path.join(WORK, 'rough.png')


def make_material(albedo_path, nrm_path, rough_path):
    mat = bpy.data.materials.new('SamuraiMat')
    nt = mat.node_tree
    nt.nodes.clear()
    out_n = nt.nodes.new('ShaderNodeOutputMaterial')
    bsdf = nt.nodes.new('ShaderNodeBsdfPrincipled')
    bsdf.inputs['Metallic'].default_value = 0.0
    nt.links.new(bsdf.outputs[0], out_n.inputs[0])

    t_col = nt.nodes.new('ShaderNodeTexImage')
    t_col.image = bpy.data.images.load(albedo_path)
    t_col.image.colorspace_settings.name = 'sRGB'
    t_col.image.pack()
    nt.links.new(t_col.outputs['Color'], bsdf.inputs['Base Color'])

    t_rgh = nt.nodes.new('ShaderNodeTexImage')
    t_rgh.image = bpy.data.images.load(rough_path)
    t_rgh.image.colorspace_settings.name = 'Non-Color'
    t_rgh.image.pack()
    nt.links.new(t_rgh.outputs['Color'], bsdf.inputs['Roughness'])

    t_nrm = nt.nodes.new('ShaderNodeTexImage')
    t_nrm.image = bpy.data.images.load(nrm_path)
    t_nrm.image.colorspace_settings.name = 'Non-Color'
    t_nrm.image.pack()
    nmap = nt.nodes.new('ShaderNodeNormalMap')
    nmap.inputs['Strength'].default_value = 0.90
    nt.links.new(t_nrm.outputs['Color'], nmap.inputs['Color'])
    nt.links.new(nmap.outputs['Normal'], bsdf.inputs['Normal'])
    return mat


def add_cloth_attrs(body):
    me = body.data
    n = len(me.vertices)
    V = np.empty(n * 3, np.float32)
    me.vertices.foreach_get('co', V)
    V = V.reshape(-1, 3)
    x, y, z = V[:, 0], V[:, 1], V[:, 2]

    cloth = np.zeros(n, np.float32)
    sash = (z >= 0.58) & (z < 0.95) & (np.abs(x) < 0.12) & (y < -0.07)
    cloth[sash] = np.clip((0.95 - z[sash]) / 0.37, 0.0, 1.0) * 0.72
    sleeves = (np.abs(x) > 0.24) & (z >= 0.98) & (z < 1.24)
    cloth[sleeves] = np.maximum(cloth[sleeves], np.clip((1.24 - z[sleeves]) / 0.26, 0.0, 1.0) * 0.42)
    hakama = (z >= 0.32) & (z < 0.82) & ((np.abs(x) > 0.18) | (np.abs(y) > 0.11))
    cloth[hakama] = np.maximum(cloth[hakama], 0.28 * np.sin(np.clip((z[hakama] - 0.32) / 0.50, 0.0, 1.0) * math.pi))

    dirs = np.zeros((n, 3), np.float32)
    r = np.hypot(x, y) + 1e-5
    dirs[:, 0] = x / r
    dirs[:, 1] = y / r

    for nm, kind, arr in (
        ('_CLOTH', 'FLOAT', cloth),
        ('_CLOTHDIR', 'FLOAT_VECTOR', dirs.reshape(-1)),
        ('_FACE', 'FLOAT_VECTOR', np.zeros(n * 3, np.float32)),
    ):
        a = me.attributes.get(nm) or me.attributes.new(nm, kind, 'POINT')
        a.data.foreach_set('vector' if kind == 'FLOAT_VECTOR' else 'value', arr)


def render_shot(out_path, cam_pos, target_pos, res=(900, 680)):
    sc = bpy.context.scene
    sc.render.engine = 'BLENDER_EEVEE'
    sc.render.resolution_x, sc.render.resolution_y = res
    if not sc.world:
        sc.world = bpy.data.worlds.new('PreviewWorld')
    bg = sc.world.node_tree.nodes.get('Background')
    if bg:
        bg.inputs[0].default_value = (0.34, 0.36, 0.40, 1.0)
        bg.inputs[1].default_value = 1.05

    cam_d = bpy.data.cameras.new('Cam')
    cam = bpy.data.objects.new('Cam', cam_d)
    sc.collection.objects.link(cam)
    sc.camera = cam
    cam.location = cam_pos
    cam.rotation_euler = (Vector(target_pos) - cam.location).to_track_quat('-Z', 'Y').to_euler()

    l_d = bpy.data.lights.new('Sun', 'SUN')
    l_d.energy = 3.6
    sun = bpy.data.objects.new('Sun', l_d)
    sc.collection.objects.link(sun)
    sun.rotation_euler = (math.radians(48), 0, math.radians(-24))

    sc.render.filepath = out_path
    bpy.ops.render.render(write_still=True)
    bpy.data.objects.remove(cam, do_unlink=True)
    bpy.data.objects.remove(sun, do_unlink=True)


def main():
    lib.reset()
    bpy.ops.import_scene.gltf(filepath=SRC)
    hi = next(o for o in bpy.data.objects if o.type == 'MESH')
    active(hi)
    bpy.ops.object.parent_clear(type='CLEAR_KEEP_TRANSFORM')
    for o in [o for o in bpy.data.objects if o.type == 'EMPTY']:
        bpy.data.objects.remove(o)
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)

    V = np.empty(len(hi.data.vertices) * 3, np.float32)
    hi.data.vertices.foreach_get('co', V)
    V = V.reshape(-1, 3)
    mn, mx = V.min(0), V.max(0)
    scale = TARGET_HEIGHT / max(mx[2] - mn[2], 1e-4)
    cx, cy = (mn[0] + mx[0]) * 0.5, (mn[1] + mx[1]) * 0.5
    hi.data.transform(Matrix.Translation((-cx, -cy, -mn[2])))
    hi.data.transform(Matrix.Scale(scale, 4))
    hi.name = 'SamuraiHigh'
    print(f'HIGH loaded: {len(hi.data.polygons)} tris, scaled to {TARGET_HEIGHT} m')

    # Decimate cleanly to 44k tris
    lo = hi.copy()
    lo.data = hi.data.copy()
    bpy.context.scene.collection.objects.link(lo)
    lo.name = lo.data.name = 'Body'
    active(lo)
    bm = bmesh.new()
    bm.from_mesh(lo.data)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=0.0004)
    bm.to_mesh(lo.data)
    bm.free()

    cur_tris = len(lo.data.polygons)
    if cur_tris > TARGET_TRIS:
        mod = lo.modifiers.new('Decimate', 'DECIMATE')
        mod.decimate_type = 'COLLAPSE'
        mod.ratio = TARGET_TRIS / cur_tris
        bpy.ops.object.modifier_apply(modifier=mod.name)
    bpy.ops.object.shade_smooth()
    print(f'LOW decimated: {len(lo.data.vertices)} verts, {len(lo.data.polygons)} tris')

    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.uv.smart_project(angle_limit=math.radians(58), island_margin=0.005, correct_aspect=True)
    bpy.ops.object.mode_set(mode='OBJECT')

    # Rig & compute voxel-geodesic bone weights FIRST so we can bake exact anatomical masks!
    bpy.context.scene.render.fps = 30
    arm = lib.armature(samurai_bones(), 'Wanderer')
    rig_ronin.skin(lo, arm, dense=True)
    active(lo)
    bpy.ops.object.vertex_group_limit_total(group_select_mode='ALL', limit=4)
    bpy.ops.object.vertex_group_normalize_all(group_select_mode='ALL', lock_active=False)
    store_part_masks_as_vcol(lo)

    # Bake Normal + Cycles AO + Pos + WorldNormal + Geodesic Bone Masks
    nrm_path = bake_all_maps(hi, lo)
    bpy.data.objects.remove(hi, do_unlink=True)

    # Remove temporary mask vertex color attributes before export
    for nm in ('MaskA', 'MaskB'):
        if nm in lo.data.color_attributes:
            lo.data.color_attributes.remove(lo.data.color_attributes[nm])

    albedo_path, rough_path = paint_textures_external()
    mat = make_material(albedo_path, nrm_path, rough_path)
    lo.data.materials.clear()
    lo.data.materials.append(mat)
    add_cloth_attrs(lo)

    lo.parent = arm
    lo.modifiers.new('Armature', 'ARMATURE').object = arm

    speeds = H.add_clips(arm, adduct=6)
    print('LOCO samurai', json.dumps({k.lower(): round(v, 2) for k, v in speeds.items()}))

    arm.animation_data.action = bpy.data.actions['Idle']
    bpy.context.scene.frame_set(0)
    render_shot(os.path.join(PREV, 'samurai_preview.png'), (0.30, -3.25, 1.02), (0, 0, 0.96), (900, 680))
    render_shot(os.path.join(PREV, 'samurai_face_preview.png'), (0.12, -1.05, 1.66), (0, 0, 1.62), (640, 640))

    lib.rest(arm)
    out_glb = os.path.join(OUT, 'samurai.glb')
    lib.export(out_glb, export_attributes=True)
    print('EXPORTED:', out_glb)

    subprocess.run([
        bpy.app.binary_path, '-b', '-P', os.path.join(os.path.dirname(__file__), 'make_lod.py'), '--',
        out_glb, os.path.join(OUT, 'samurai_lod1.glb'), '--ratio', str(LOD_RATIO), '--only', 'Body',
    ], check=True)
    print('DONE samurai v2 + samurai_lod1')


if __name__ == '__main__':
    main()
