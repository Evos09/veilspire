"""
Skin weights for the Ronin scan by voxel-geodesic distance (called by rig_ronin.py; needs numpy + scipy).

The scan is a single dense surface with thin, tattered cloth, so Blender's bone-heat solver fails on it and
plain nearest-bone weights would let the fists grab the hakama beside them. Instead the body is voxelized
(surface + filled interior) and each bone's distance is measured *through the body* with Dijkstra on the
26-connected voxel graph: a sleeve is close to its forearm, while the hakama is far from the hand next to it
because the path has to go up the arm and down the torso. Weights fall off exponentially from the nearest bone,
are smoothed over the mesh surface, and the strongest four per vertex are kept.

Usage: python ronin_weights.py <dump.npz> <out.npz>
  dump.npz: verts (N,3) float32, tris (M,3) int32, bone_names (B,), heads (B,3), tails (B,3) [, dense: sample triangle surfaces]
  out.npz:  joints (N,4) int16 index into bone_names, weights (N,4) float32
"""
import sys, time
import numpy as np
from scipy import ndimage, sparse
from scipy.sparse.csgraph import dijkstra
from scipy.spatial import cKDTree

H = 0.009      # voxel size (m) — gaps wider than ~2 voxels stay separate
SIGMA = 0.05   # weight falloff (m) beyond the nearest bone
t0 = time.time()
D = np.load(sys.argv[1], allow_pickle=True)
V, T, names, heads, tails = D['verts'], D['tris'], list(D['bone_names']), D['heads'], D['tails']
B = len(names)

# ---- voxelize: vertices + triangle centroids mark the surface; interior filled per closed region
lo = V.min(0) - 3 * H
shape = tuple(((V.max(0) + 3 * H - lo) / H).astype(int) + 1)
def vox(p): return np.clip(((p - lo) / H).astype(int), 0, np.array(shape) - 1)
surf = np.zeros(shape, bool)
for p in (V, V[T].mean(1)):
    i = vox(p); surf[i[:, 0], i[:, 1], i[:, 2]] = True
if 'dense' in D.files:  # a light mesh (rig_triverse_npc.py, ~26k triangles): its triangles span many voxels, so sample
    P = V[T]              # points across each one or the surface stays full of holes and the interior never fills
    edge = np.max(np.linalg.norm(P - np.roll(P, 1, 1), axis=2), 1)
    steps = np.ceil(edge / (0.6 * H)).astype(int)
    for n in np.unique(steps[steps > 1]):
        g = np.linspace(0, 1, n + 1); a, b = np.meshgrid(g, g); keep = a + b <= 1; a, b = a[keep], b[keep]
        tri = P[steps == n]
        pts = tri[:, None, 0] * (1 - a - b)[None, :, None] + tri[:, None, 1] * a[None, :, None] + tri[:, None, 2] * b[None, :, None]
        i = vox(pts.reshape(-1, 3)); surf[i[:, 0], i[:, 1], i[:, 2]] = True
solid = surf | ndimage.binary_fill_holes(ndimage.binary_closing(surf, iterations=1))
print('voxels', shape, 'solid', int(solid.sum()), f'{time.time() - t0:.1f}s')

# ---- 26-connected graph over solid voxels
ids = -np.ones(shape, np.int64); coords = np.argwhere(solid); ids[tuple(coords.T)] = np.arange(len(coords))
rows, cols, wts = [], [], []
for d in [(a, b, c) for a in (-1, 0, 1) for b in (-1, 0, 1) for c in (-1, 0, 1) if (a, b, c) > (0, 0, 0)]:
    q = coords + d
    ok = np.all((q >= 0) & (q < shape), 1); src, q = coords[ok], q[ok]
    dst = ids[tuple(q.T)]; m = dst >= 0
    rows.append(ids[tuple(src[m].T)]); cols.append(dst[m]); wts.append(np.full(m.sum(), H * np.linalg.norm(d)))
n = len(coords)
G = sparse.coo_matrix((np.concatenate(wts), (np.concatenate(rows), np.concatenate(cols))), shape=(n, n)).tocsr()
tree = cKDTree((coords + 0.5) * H + lo)
print('graph edges', G.nnz, f'{time.time() - t0:.1f}s')

# ---- geodesic distance from every bone to every vertex's voxel
vi = vox(V); vnode = ids[vi[:, 0], vi[:, 1], vi[:, 2]]
miss = vnode < 0
if miss.any(): vnode[miss] = tree.query(V[miss])[1]
dist = np.empty((len(V), B), np.float32)
for b in range(B):
    samples = heads[b] + np.linspace(0, 1, 24)[:, None] * (tails[b] - heads[b])
    near = tree.query_ball_point(samples, r=max(2 * H, 0.03))
    seeds = np.unique(np.concatenate([np.array(s, int) for s in near] + [tree.query(samples)[1]]))
    dist[:, b] = dijkstra(G, directed=False, indices=seeds, min_only=True)[vnode]
# unreachable pieces (floating bits): straight-line distance to the bone segment instead
bad = ~np.isfinite(dist).any(1)
if bad.any():
    p = V[bad][:, None, :]; a, ab = heads[None], (tails - heads)[None]
    t = np.clip(((p - a) * ab).sum(-1) / (ab ** 2).sum(-1), 0, 1)[..., None]
    dist[bad] = np.linalg.norm(a + ab * t - p, axis=-1)
dist[~np.isfinite(dist)] = 1e3
print('dijkstra done, unreachable verts', int(bad.sum()), f'{time.time() - t0:.1f}s')

# ---- weights: exponential falloff, smoothed across the surface, top 4
W = np.exp(-(dist - dist.min(1, keepdims=True)) / SIGMA).astype(np.float32)
W /= W.sum(1, keepdims=True)
e = np.concatenate([T[:, [0, 1]], T[:, [1, 2]], T[:, [2, 0]]])
A = sparse.coo_matrix((np.ones(len(e) * 2, np.float32), (np.r_[e[:, 0], e[:, 1]], np.r_[e[:, 1], e[:, 0]])), shape=(len(V),) * 2).tocsr()
A = sparse.diags(1 / np.maximum(A.sum(1).A1, 1)) @ A
for _ in range(40): W = 0.5 * W + 0.5 * (A @ W)  # ~several cm of blending across the surface
# loose cloth (hanging sleeves, hakama folds) only partly follows the limb inside it: weight far from a limb's
# core drifts to the torso, so a raised arm drapes its sleeve instead of swinging it like a rigid wing
CORE = {'upper_arm': (0.08, 'chest', 0.65), 'forearm': (0.08, 'chest', 0.55), 'hand': (0.07, 'chest', 0.3),
        'thigh': (0.13, 'hips', 0.7), 'shin': (0.1, 'hips', 0.5)}
for b, name in enumerate(names):
    key = name.rsplit('_', 1)[0]
    if key not in CORE or CORE[key][1] not in names: continue  # (only rigs with that anchor bone: the human skeleton)
    r, anchor, most = CORE[key]
    ab = tails[b] - heads[b]; t = np.clip(((V - heads[b]) @ ab) / (ab @ ab), 0, 1)
    e = np.linalg.norm(heads[b] + t[:, None] * ab - V, axis=1)
    s = np.clip((e - r) / 0.25, 0, 1); f = (most * s * s * (3 - 2 * s)).astype(np.float32)
    moved = W[:, b] * f; W[:, b] -= moved; W[:, names.index(anchor)] += moved
J = np.argsort(-W, 1)[:, :4]
Wt = np.take_along_axis(W, J, 1); Wt[Wt < 0.01] = 0; Wt /= Wt.sum(1, keepdims=True)
np.savez(sys.argv[2], joints=J.astype(np.int16), weights=Wt.astype(np.float32))
print('WEIGHTS saved', sys.argv[2], f'{time.time() - t0:.1f}s')
