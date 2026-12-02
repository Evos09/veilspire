"""
Veilspire: rig a Triverse AI character on the shared human skeleton (Author: Claude).

The NPCs (Hayame, farmer, merchant, monk, fisher) were painted in Google Flow as full-body A-pose references
(assets_src/triverse/npcs/<id>_ref.jpg) and turned into textured meshes by Triverse (<id>.glb, 500k triangles, 4K
textures). This script makes each one a game character that the shared clips drive, like rig_ronin.py does for the scan:

  1. load the mesh: joined, turned to face -Y, scaled to its height, feet on z=0, seams merged and decimated to --tris,
     textures to --tex px
  2. --probe: write front and side orthographic renders with a 5 cm grid (scratch PNGs) to measure the joints from
  3. build the shared skeleton (build_humans.BONES names and axes) on the joints in assets_src/triverse/npcs/joints.json
  4. voxel-geodesic skin weights (ronin_weights.py), rigid pins for hats, baskets and swords
  5. lower the arms from the A-pose to the skeleton's rest (arms hanging) by posing them and applying the pose to the mesh,
     then rebuild the skeleton there: the shared clips are authored relative to that rest, so the arms swing right
  6. the shared clips (build_humans.add_clips), previews, export public/assets/characters/<id>.glb (PBR materials:
     Player.js SCANNED; the printed 'LOCO' ground speeds go in Player.js LOCO)

  blender -b -P tools/blender/rig_triverse_npc.py -- <id> [--probe <dir>] [--out <dir>] [--tris 30000] [--tex 2048]
"""
import json
import math
import os
import subprocess
import sys

sys.path.insert(0, os.path.dirname(__file__))
import bpy
from mathutils import Matrix, Vector

import lib
import build_humans as H

argv = sys.argv[sys.argv.index('--') + 1:]
NPC = argv[0]
opt = lambda k, d: type(d)(argv[argv.index(k) + 1]) if k in argv else d
TRIS, TEX, PROBE = opt('--tris', 30000), opt('--tex', 2048), opt('--probe', '')
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
SRC = os.path.join(ROOT, 'assets_src', 'triverse', 'npcs')
OUT = opt('--out', os.path.join(ROOT, 'public', 'assets', 'characters'))
PREV = os.path.join(ROOT, 'assets_src', 'previews')
JPATH = os.path.join(SRC, 'joints.json')
J = json.load(open(JPATH, encoding='utf-8')).get(NPC, {}) if os.path.exists(JPATH) else {}
UP, DOWN, FWD = H.UP, H.DOWN, H.FWD


def load():
    """The Triverse mesh as one object 'Body': front -Y, feet on z=0, J['height'] tall, centred on the pelvis."""
    lib.reset()
    bpy.ops.import_scene.gltf(filepath=os.path.join(SRC, f'{NPC}.glb'))
    meshes = [o for o in bpy.data.objects if o.type == 'MESH']
    bpy.ops.object.select_all(action='DESELECT')
    for o in meshes: o.select_set(True)
    bpy.context.view_layer.objects.active = meshes[0]
    if len(meshes) > 1: bpy.ops.object.join()
    body = bpy.context.active_object
    bpy.ops.object.parent_clear(type='CLEAR_KEEP_TRANSFORM')
    for o in [o for o in bpy.data.objects if o is not body]: bpy.data.objects.remove(o)
    body.rotation_euler.z += math.radians(J.get('turn', 0))
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    body.name = body.data.name = 'Body'
    vs = [v.co for v in body.data.vertices]
    z0, z1 = min(v.z for v in vs), max(v.z for v in vs)
    s = J.get('height', 1.7) / (z1 - z0)
    band = [v for v in vs if 0.5 < (v.z - z0) / (z1 - z0) < 0.6]  # the pelvis band: its median is the body's centre line
    mx = sorted(v.x for v in band)[len(band) // 2]; my = sorted(v.y for v in band)[len(band) // 2]
    body.data.transform(Matrix.Scale(s, 4) @ Matrix.Translation((-mx, -my, -z0)))
    for mat in bpy.data.materials:  # Triverse leaves metallic at the glTF default (1): cloth would reflect the sky
        bsdf = next((n for n in (mat.node_tree.nodes if mat.node_tree else []) if n.type == 'BSDF_PRINCIPLED'), None)
        if bsdf:
            for link in list(bsdf.inputs['Metallic'].links): mat.node_tree.links.remove(link)
            bsdf.inputs['Metallic'].default_value = 0.0
    tris = sum(len(p.vertices) - 2 for p in body.data.polygons)
    if PROBE:  # measuring only: the full mesh is fine
        print('LOADED', NPC, 'tris', tris, 'scale %.4f' % s); return body
    # Triverse splits its mesh into separate pieces along every UV seam; decimating that pulls the pieces apart and the
    # gaps show as black cracks across the face. Merged first (the UVs stay per face corner), the seams hold together.
    bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.mesh.remove_doubles(threshold=0.0002)
    bpy.ops.object.mode_set(mode='OBJECT')
    m = body.modifiers.new('Decimate', 'DECIMATE'); m.ratio = TRIS / tris
    bpy.ops.object.modifier_apply(modifier=m.name)
    bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.mesh.delete_loose(use_verts=True, use_edges=True, use_faces=False)
    bpy.ops.object.mode_set(mode='OBJECT')
    bpy.ops.object.shade_smooth()
    for img in bpy.data.images:  # 4K Triverse maps -> TEX px
        if img.size[0] > TEX: img.scale(TEX, TEX * img.size[1] // img.size[0])
    print('LOADED', NPC, 'tris', tris, '->', sum(len(p.vertices) - 2 for p in body.data.polygons), 'scale %.4f' % s)
    return body


def probe(out):
    """Front (camera at -Y) and side (camera at +X: the front is on the left) orthographic renders with a 5 cm grid."""
    os.makedirs(out, exist_ok=True)
    sc = bpy.context.scene; h = J.get('height', 1.7); size = round(h * 1.1, 3); res = 1100
    sc.render.engine = 'BLENDER_WORKBENCH'; sh = sc.display.shading
    sh.light = 'FLAT'; sh.color_type = 'TEXTURE'; sc.render.resolution_x = sc.render.resolution_y = res
    if not sc.world: sc.world = bpy.data.worlds.new('W')
    for name, loc, rot in (('front', (0, -10, h / 2), (math.pi / 2, 0, 0)), ('side', (10, 0, h / 2), (math.pi / 2, 0, math.pi / 2))):
        cam = bpy.data.objects.new(name, bpy.data.cameras.new(name)); sc.collection.objects.link(cam)
        cam.data.type = 'ORTHO'; cam.data.ortho_scale = size; cam.location = loc; cam.rotation_euler = rot; sc.camera = cam
        sc.render.filepath = os.path.join(out, f'{NPC}_{name}.png'); bpy.ops.render.render(write_still=True)
        bpy.data.objects.remove(cam)
    # grid: a line every 5 cm (bright every 10 cm, labelled in metres); horizontal = height z, vertical = x (front) or y (side)
    grid = f"""
from PIL import Image, ImageDraw
res, size, cz = {res}, {size}, {h / 2}
px = res / size
for name in ('front', 'side'):
    p = r'{out}' + '/{NPC}_' + name + '.png'; im = Image.open(p).convert('RGB'); d = ImageDraw.Draw(im)
    for i in range(-60, 61):
        c = (255, 0, 0) if i % 2 == 0 else (255, 170, 170)
        x = res / 2 + i * 0.05 * px; y = res / 2 - (i * 0.05 - cz) * px
        d.line([(x, 0), (x, res)], fill=c, width=1); d.line([(0, y), (res, y)], fill=c, width=1)
        if i % 2 == 0: d.text((x + 2, 2), '%.1f' % (i * 0.05), fill=(255, 255, 0)); d.text((2, y - 11), '%.1f' % (i * 0.05), fill=(255, 255, 0))
    d.text((res - 260, res - 14), name + (': right = +X' if name == 'front' else ': left = front (-Y), right = +Y'), fill=(255, 255, 0))
    im.save(p)
"""
    subprocess.run(['python', '-c', grid], check=True)
    print('PROBE', out)


def mirror(p): return (-p[0], p[1], p[2])


def centre(body):
    """Move the body so its measured centre line (joints.json 'cx', read off the probe: the pelvis-band centring can be
    pulled sideways by a big sleeve or a basket) is x=0; bones() shifts the measured joints the same way."""
    body.data.transform(Matrix.Translation((-J.get('cx', 0.0), 0, 0)))


def bones():
    """The shared skeleton (build_humans.BONES: same names, parents and axes) on this character's measured joints
    (probe coordinates, shifted by -cx like centre())."""
    cx = J.get('cx', 0.0)
    pt = lambda k: (J[k][0] - cx, J[k][1], J[k][2])
    pel_y, pel_z = J['pelvis']; neck_y, neck_z = J['neck']; top_y, top_z = J['head_top']
    torso = neck_z - pel_z
    zh, zs = pel_z + 0.24 * torso, pel_z + 0.63 * torso  # build_humans: hips 0.93-1.05, spine -1.25, chest -1.44 (neck)
    lerp = lambda a, b, t: a + (b - a) * t
    hn = neck_z + 0.2 * (top_z - neck_z)  # neck bone ends about a fifth of the way up to the crown
    B = [('hips', (0, pel_y, pel_z), (0, lerp(pel_y, neck_y, 0.24), zh), None, UP),
         ('spine', (0, lerp(pel_y, neck_y, 0.24), zh), (0, lerp(pel_y, neck_y, 0.63), zs), 'hips', UP),
         ('chest', (0, lerp(pel_y, neck_y, 0.63), zs), (0, neck_y, neck_z), 'spine', UP),
         ('neck', (0, neck_y, neck_z), (0, lerp(neck_y, top_y, 0.2), hn), 'chest', UP),
         ('head', (0, lerp(neck_y, top_y, 0.2), hn), (0, top_y, top_z), 'neck', UP),
         ('back', (0.04, pel_y + 0.18, neck_z - 0.02), (-0.2, pel_y + 0.22, neck_z - 0.32), 'chest', UP)]
    for s, sg in (('L', 1), ('R', -1)):
        g = (lambda k: pt(k)) if s == 'L' else (lambda k: pt(k + '_R') if k + '_R' in J else mirror(pt(k)))
        sh, el, wr, tip, hp, kn, an, toe = (g(k) for k in ('shoulder', 'elbow', 'wrist', 'hand_tip', 'hip', 'knee', 'ankle', 'toe'))
        B += [(f'shoulder_{s}', (0.05 * sg, sh[1], sh[2]), (sh[0] - 0.02 * sg, sh[1], sh[2]), 'chest', UP),
              (f'upper_arm_{s}', sh, el, f'shoulder_{s}', DOWN), (f'forearm_{s}', el, wr, f'upper_arm_{s}', DOWN),
              (f'hand_{s}', wr, tip, f'forearm_{s}', DOWN),
              (f'thigh_{s}', hp, kn, 'hips', DOWN), (f'shin_{s}', kn, an, f'thigh_{s}', DOWN), (f'foot_{s}', an, toe, f'shin_{s}', FWD)]
    wr, tip = (pt('wrist_R') if 'wrist_R' in J else mirror(pt('wrist'))), (pt('hand_tip_R') if 'hand_tip_R' in J else mirror(pt('hand_tip')))
    grip = tuple(wr[i] + (tip[i] - wr[i]) * 0.45 for i in range(3))  # the grip: inside the closed fist
    B.append(('weapon_R', grip, (grip[0], grip[1] - 0.24, grip[2]), 'hand_R', FWD))
    assert sorted(b[0] for b in B) == sorted(b[0] for b in H.BONES)
    return B


def skin(body, rig):
    """Voxel-geodesic weights (ronin_weights.py, system Python with scipy), written as vertex groups."""
    import numpy as np, tempfile
    me = body.data; me.calc_loop_triangles()
    V = np.empty(len(me.vertices) * 3, np.float32); me.vertices.foreach_get('co', V)
    T = np.empty(len(me.loop_triangles) * 3, np.int32); me.loop_triangles.foreach_get('vertices', T)
    bs = [b for b in rig.data.bones if b.name not in ('back', 'weapon_R')]
    tmp = tempfile.mkdtemp(); dump, out = os.path.join(tmp, 'dump.npz'), os.path.join(tmp, 'w.npz')
    np.savez(dump, verts=V.reshape(-1, 3), tris=T.reshape(-1, 3), bone_names=np.array([b.name for b in bs]),
             heads=np.array([b.head_local[:] for b in bs]), tails=np.array([b.tail_local[:] for b in bs]), dense=np.array(1))
    subprocess.run(['python', os.path.join(os.path.dirname(__file__), 'ronin_weights.py'), dump, out], check=True)
    R = np.load(out); Jn, W = R['joints'], np.round(R['weights'] * 200).astype(np.int32)
    groups = [body.vertex_groups.new(name=b.name) for b in bs]
    for bi, grp in enumerate(groups):  # batch by (bone, quantized weight): a few thousand calls instead of millions
        rows, slot = np.nonzero(Jn == bi); q = W[rows, slot]; keep = q > 0; rows, q = rows[keep], q[keep]
        order = np.argsort(q); rows, q = rows[order], q[order]
        cuts = np.flatnonzero(np.diff(q)) + 1
        for r, qq in zip(np.split(rows, cuts), q[np.r_[0, cuts]] if len(q) else []):
            grp.add(r.tolist(), qq / 200, 'REPLACE')
    for n in ('back', 'weapon_R'): rig.data.bones[n].use_deform = False


def pin(body, rig):
    """Rigid parts from joints.json 'pins' (hats, baskets, sheathed swords): all their weight on one bone."""
    for p in J.get('pins', []):
        (x0, y0, z0), (x1, y1, z1) = p['box']; x0 -= J.get('cx', 0.0); x1 -= J.get('cx', 0.0)  # (probe coordinates)
        ids = [v.index for v in body.data.vertices if x0 <= v.co.x <= x1 and y0 <= v.co.y <= y1 and z0 <= v.co.z <= z1]
        for g in body.vertex_groups: g.remove(ids)
        body.vertex_groups[p['bone']].add(ids, 1.0, 'REPLACE')
        print('PINNED', p['bone'], len(ids))
    bpy.context.view_layer.objects.active = body
    bpy.ops.object.vertex_group_limit_total(group_select_mode='ALL', limit=4)
    bpy.ops.object.vertex_group_normalize_all(group_select_mode='ALL', lock_active=False)
    rest = {b.name: (b.head_local, b.tail_local) for b in rig.data.bones if b.use_deform}
    def seg(p, a, b):
        ab = b - a; t = max(0, min(1, (p - a).dot(ab) / ab.length_squared)); return (a + ab * t - p).length
    missing = [v for v in body.data.vertices if not v.groups]
    for v in missing:  # anything the voxel proxy missed follows its nearest bone
        body.vertex_groups[min(rest, key=lambda n: seg(v.co, *rest[n]))].add([v.index], 1.0, 'REPLACE')
    print('UNWEIGHTED (fixed)', len(missing))


def lower_arms(body, rig, B):
    """Pose the arms down to the shared rest (build_humans: upper arm ~3 deg out, forearm straight), bake that into the
    mesh and return the skeleton rebuilt on the posed joints."""
    rest_dirs = {n: (Vector(t) - Vector(h)).normalized() for n, h, t, *_ in H.BONES}
    bpy.context.view_layer.objects.active = rig; bpy.ops.object.mode_set(mode='POSE')
    for s in ('L', 'R'):
        for n in (f'upper_arm_{s}', f'forearm_{s}', f'hand_{s}'):
            pb = rig.pose.bones[n]; bpy.context.view_layer.update()
            cur = (pb.tail - pb.head).normalized(); want = rest_dirs[n].copy()
            want.y = cur.y; want.normalize()  # keep the arm's own forward lean: only swing it in toward the body
            q = cur.rotation_difference(want)
            M = pb.matrix.copy()
            pb.matrix = Matrix.Translation(M.translation) @ (q.to_matrix() @ M.to_3x3()).to_4x4()
    bpy.context.view_layer.update()
    posed = {pb.name: (tuple(pb.head), tuple(pb.tail)) for pb in rig.pose.bones}
    bpy.ops.object.mode_set(mode='OBJECT')
    bpy.context.view_layer.objects.active = body
    bpy.ops.object.modifier_apply(modifier='Armature')  # the mesh now hangs its arms; its vertex groups stay
    bpy.data.objects.remove(rig)
    return [(n, posed[n][0], posed[n][1], parent, roll) for n, h, t, parent, roll in B]


def clips(rig):
    """Every shared clip on this rig (build_humans.add_clips: keyed clips, dodges, mocap Walk / Run / Sprint, SayMotion);
    returns the ground speed (m/s) each loop was made for - Player.js LOCO[<id>] plays them at the character's speed."""
    adduct = J.get('adduct', max(0.0, H.thigh_splay(rig) - 3))  # feet in under the body, keeping ~3 deg of the stance
    print('SPLAY %.1f deg, adduct %.1f' % (H.thigh_splay(rig), adduct))
    speeds = H.add_clips(rig, adduct=adduct)
    print('LOCO', NPC, json.dumps({k.lower(): round(v, 2) for k, v in speeds.items()}))
    return speeds


def snap(path, azim=25):
    """lib.preview, but showing the baked texture (Workbench 'TEXTURE' colour) instead of flat material colours."""
    real = lib.preview.__globals__['bpy'].context.scene.display.shading
    lib.preview(path, res=(480, 480), elev=8, azim=azim)  # (sets colour type MATERIAL and renders; render again textured)
    real.color_type = 'TEXTURE'
    cam = bpy.data.objects.new('SnapCam', bpy.data.cameras.new('SnapCam')); bpy.context.scene.collection.objects.link(cam)
    h = J.get('height', 1.7); a = math.radians(azim); d = h * 2.1
    cam.location = (math.sin(a) * d, -math.cos(a) * d, h * 0.62); cam.data.lens = 50
    cam.rotation_euler = (Vector((0, 0, h * 0.5)) - cam.location).to_track_quat('-Z', 'Y').to_euler()
    bpy.context.scene.camera = cam; bpy.context.scene.render.filepath = path
    bpy.ops.render.render(write_still=True); bpy.data.objects.remove(cam)


def main():
    body = load()
    if PROBE:
        probe(PROBE); return
    centre(body)
    B = bones()
    rig = lib.armature(B, 'Rig')
    skin(body, rig)
    pin(body, rig)
    body.parent = rig; body.modifiers.new('Armature', 'ARMATURE').object = rig
    B = lower_arms(body, rig, B)
    rig = lib.armature(B, 'Rig')
    for n in ('back', 'weapon_R'): rig.data.bones[n].use_deform = False
    body.parent = rig; body.modifiers.new('Armature', 'ARMATURE').object = rig
    clips(rig)
    for clip, f in (('Idle', 0), ('Walk', 8), ('Talk', 12)):
        if clip in bpy.data.actions:
            rig.animation_data.action = bpy.data.actions[clip]; bpy.context.scene.frame_set(f)
            snap(os.path.join(PREV, f'tnpc_{NPC}_{clip}.png'))
    rig.animation_data.action = bpy.data.actions['Idle'] if 'Idle' in bpy.data.actions else None
    bpy.context.scene.frame_set(0); lib.rest(rig)
    lib.export(os.path.join(OUT, f'{NPC}.glb'))
    print('DONE', NPC)


if __name__ == '__main__':
    main()
