/**
 * Pictures of food: a small procedural 3D model per ingredient and dish, built from the item's `pic`
 * ([shape, colours...], data/foods.ts). ui/InventoryUI.js itemProp() uses it for the bag icons, the cooking panel
 * and the loot lying on the ground (world/GroundItems.ts) whenever an item has no Blender model of its own.
 * Each shape is about one unit across; ingredients read by silhouette (a haunch, a drumstick, a leaf, a root, a
 * round fruit, berries, a shell...), dishes by their vessel (bowl, plate, pot, cup, skewer) and what is in it.
 * Author: Claude.
 */
import * as THREE from 'three';

type Pic = [shape: string, ...colors: string[]];
const std = (c: string, o: THREE.MeshStandardMaterialParameters = {}) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.6, ...o });
const WARE = '#e8e0d0', WOOD = '#8a6238', IRON = '#34343a', RICE = '#f8f4ea', BONE = '#f0e8d8';

/** A little scene-builder: add(geometry, colour or material, position, rotation, scale). */
function kit() {
  const g = new THREE.Group();
  const add = (geo: THREE.BufferGeometry, m: string | THREE.Material, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = sx, sz = sx) => {
    const o = new THREE.Mesh(geo, typeof m === 'string' ? std(m) : m); o.position.set(x, y, z); o.rotation.set(rx, ry, rz); o.scale.set(sx, sy, sz); g.add(o); return o;
  };
  const ball = (c: string | THREE.Material, r: number, x = 0, y = 0, z = 0, sx = 1, sy = sx, sz = sx) => add(new THREE.SphereGeometry(r, 14, 10), c, x, y, z, 0, 0, 0, sx, sy, sz);
  const cyl = (c: string | THREE.Material, r0: number, r1: number, h: number, x = 0, y = 0, z = 0, rx = 0, rz = 0) => add(new THREE.CylinderGeometry(r1, r0, h, 14), c, x, y, z, rx, 0, rz);
  /** A bowl (open, thick-walled) with its rim at y = 0.18. */
  const bowl = (c: string, r = 0.5) => add(new THREE.LatheGeometry([[0.0, -0.2], [r * 0.5, -0.2], [r * 0.9, 0.02], [r, 0.18], [r * 0.92, 0.18], [r * 0.82, 0.02], [r * 0.4, -0.12], [0, -0.12]].map(([px, py]) => new THREE.Vector2(px, py)), 18), std(c, { side: THREE.DoubleSide }));
  const plate = (c: string, r = 0.52) => { cyl(c, r * 0.6, r, 0.07, 0, -0.14, 0); cyl(c, r, r * 1.02, 0.02, 0, -0.1, 0); };
  return { g, add, ball, cyl, bowl, plate };
}

const SHAPES: Record<string, (K: ReturnType<typeof kit>, c: string[]) => void> = {
  // ---------------------------------------------------------------- ingredients
  steak: ({ ball, add, cyl }, c) => { // a slab of meat with a rim of fat and a round bone
    ball(c[0], 0.45, 0, 0, 0, 1.1, 0.26, 0.8).rotation.z = 0.15;
    add(new THREE.TorusGeometry(0.4, 0.05, 6, 20, Math.PI), c[1], 0, 0.02, 0.02, Math.PI / 2, 0, 0.15, 1.1, 0.8, 1);
    cyl(BONE, 0.08, 0.08, 0.14, -0.12, 0.06, 0.05);
  },
  haunch: ({ ball, cyl }, c) => { // a big joint on the bone
    ball(c[0], 0.36, 0.1, 0.02, 0, 1.25, 0.95, 0.95).rotation.z = 0.5;
    ball(c[1], 0.22, 0.36, 0.2, 0, 1, 0.7, 0.9).rotation.z = 0.5;
    cyl(BONE, 0.055, 0.055, 0.5, -0.36, -0.26, 0, 0, -1.0); ball(BONE, 0.09, -0.56, -0.38, 0.03); ball(BONE, 0.09, -0.54, -0.4, -0.06);
  },
  drumstick: ({ ball, cyl }, c) => {
    ball(c[0], 0.3, 0.14, 0.1, 0, 1, 1.2, 0.95).rotation.z = -0.7;
    cyl(c[1], 0.05, 0.045, 0.42, -0.2, -0.2, 0, 0, -0.85); ball(c[1], 0.075, -0.38, -0.35, 0.03); ball(c[1], 0.075, -0.36, -0.37, -0.05);
  },
  tail: ({ ball }, c) => { // a tapering tail curling at the tip, paler underneath
    for (let i = 0; i < 7; i++) { const a = i * 0.42; ball(c[i % 3 === 1 ? 1 : 0], 0.19 - i * 0.022, -0.42 + i * 0.13 + Math.sin(a) * 0.04, Math.sin(a * 1.2) * 0.14 - 0.05, 0, 1.15, 1, 1); }
  },
  sack: ({ ball, cyl, add }, c) => { // a small cloth sack, open, full of grain
    ball(c[0], 0.42, 0, -0.08, 0, 1, 0.9, 1); cyl(c[0], 0.3, 0.34, 0.16, 0, 0.3, 0);
    ball(c[1], 0.29, 0, 0.36, 0, 1, 0.35, 1); add(new THREE.TorusGeometry(0.31, 0.03, 6, 18), '#6a4a2a', 0, 0.26, 0, Math.PI / 2);
  },
  sheaf: ({ cyl, ball, add }, c) => { // a tied bundle of stalks with seed heads
    for (let i = 0; i < 7; i++) { const a = i * 0.9, x = Math.cos(a) * 0.08, z = Math.sin(a) * 0.08; cyl(c[0], 0.02, 0.016, 0.8, x, 0, z, z * 0.9, -x * 0.9); ball(c[1], 0.06, x * 2.6, 0.42, z * 2.6, 1, 1.5, 1); }
    add(new THREE.TorusGeometry(0.1, 0.025, 6, 14), '#c8a050', 0, -0.05, 0, Math.PI / 2);
  },
  crystal: ({ add }, c) => { // a cluster of salt crystals
    for (const [x, y, z, s, rz, k] of [[0, 0, 0, 0.3, 0.1, 0], [0.24, -0.1, 0.08, 0.2, -0.5, 1], [-0.22, -0.08, -0.05, 0.22, 0.55, 0], [0.04, -0.14, 0.24, 0.16, 0.2, 1]])
      add(new THREE.OctahedronGeometry(s, 0), std(c[k], { roughness: 0.25, flatShading: true }), x, y, z, 0, x * 5, rz, 1, 1.5, 1);
  },
  jar: ({ add, cyl }, c) => { // a lidded crock
    add(new THREE.LatheGeometry([[0, -0.4], [0.28, -0.4], [0.4, -0.1], [0.36, 0.2], [0.26, 0.28], [0, 0.28]].map(([x, y]) => new THREE.Vector2(x, y)), 16), std(c[0], { roughness: 0.4 }));
    cyl(c[1], 0.28, 0.24, 0.07, 0, 0.32, 0); cyl(c[0], 0.07, 0.06, 0.08, 0, 0.39, 0);
  },
  block: ({ add }, c) => { // tofu: a soft white block, a second one cut beside it
    add(new THREE.BoxGeometry(0.62, 0.36, 0.5), std(c[0], { roughness: 0.35 }), -0.05, 0, 0, 0, 0.3, 0);
    add(new THREE.BoxGeometry(0.3, 0.3, 0.3), std(c[1], { roughness: 0.35 }), 0.34, -0.03, 0.26, 0, -0.2, 0);
  },
  egg: ({ ball }, c) => {
    ball(c[0], 0.36, 0, 0, 0, 1, 1.3, 1);
    for (let i = 0; i < 9; i++) { const a = i * 2.4, y = -0.3 + (i % 5) * 0.14, r = 0.35 * Math.sqrt(Math.max(0.05, 1 - (y / 0.47) ** 2)); ball(c[1], 0.025, Math.cos(a) * r, y, Math.sin(a) * r); }
  },
  leaf: ({ ball, cyl }, c) => { // a small bunch of leaves on a stem
    for (let i = 0; i < 5; i++) { const o = ball(c[i % 2 ? 1 : 0], 0.3, (i - 2) * 0.14, 0.12 - Math.abs(i - 2) * 0.04, 0, 0.42, 1, 0.1); o.rotation.z = -(i - 2) * 0.42; }
    cyl('#5a6a2a', 0.03, 0.025, 0.4, 0, -0.32, 0);
  },
  root: ({ ball, cyl }, c) => { // a knobbly root with a few green shoots
    ball(c[0], 0.24, -0.1, -0.1, 0, 1.3, 0.8, 0.9).rotation.z = 0.3; ball(c[0], 0.17, 0.2, -0.02, 0.04, 1.2, 0.8, 0.9); ball(c[0], 0.12, -0.34, -0.24, 0, 1.2, 0.8, 0.9); ball(c[0], 0.11, 0.06, -0.28, 0.06);
    for (let i = 0; i < 3; i++) cyl(c[1], 0.03, 0.015, 0.34, 0.2 + i * 0.07, 0.2, 0, 0, -0.2 - i * 0.25);
  },
  bulb: ({ ball, cyl }, c) => { // a white bulb with long green shoots
    ball(c[0], 0.2, 0, -0.3, 0, 1, 1.15, 1);
    for (let i = 0; i < 4; i++) cyl(c[1], 0.04, 0.018, 0.7, (i - 1.5) * 0.09, 0.15, 0, 0, -(i - 1.5) * 0.16);
    for (let i = 0; i < 5; i++) cyl('#c8b890', 0.008, 0.005, 0.12, Math.cos(i * 1.3) * 0.06, -0.52, Math.sin(i * 1.3) * 0.06, Math.sin(i * 1.3) * 0.5, -Math.cos(i * 1.3) * 0.5);
  },
  lotus: ({ ball, cyl }, c) => { // a lotus root: two fat links, the cut end showing its ring of holes
    ball(c[0], 0.24, -0.22, 0, 0, 1.5, 1, 1).rotation.z = 0.25; ball(c[0], 0.2, 0.26, 0.1, 0, 1.4, 1, 1).rotation.z = 0.25; ball(c[1], 0.09, 0.02, 0.05, 0);
    const o = cyl(c[0], 0.2, 0.2, 0.05, -0.56, -0.09, 0, 0, Math.PI / 2 + 0.25); void o;
    for (let i = 0; i < 6; i++) ball('#6a5a48', 0.035, -0.59, -0.09 + Math.cos(i * 1.05) * 0.1, Math.sin(i * 1.05) * 0.1);
  },
  yam: ({ ball, cyl }, c) => { // a long tuber, one end broken white
    const o = cyl(c[0], 0.11, 0.17, 0.95, 0, 0, 0, 0, 1.15); void o;
    ball(c[0], 0.11, -0.43, -0.2, 0); ball(c[1], 0.165, 0.42, 0.19, 0, 0.5, 1, 1).rotation.z = 1.15 - Math.PI / 2;
    for (let i = 0; i < 4; i++) cyl('#6a5038', 0.006, 0.004, 0.14, -0.3 + i * 0.18, -0.2 + i * 0.07, 0.06, 1.2, 0);
  },
  gourd: ({ ball, cyl }, c) => { // a ribbed squash with a slice cut out
    for (let i = 0; i < 8; i++) { const a = (i / 8) * Math.PI * 2; ball(c[0], 0.22, Math.cos(a) * 0.22, 0, Math.sin(a) * 0.22, 1, 1.25, 1); }
    ball(c[0], 0.3, 0, 0, 0, 1, 0.9, 1); cyl('#8a7a4a', 0.06, 0.04, 0.16, 0, 0.3, 0);
    ball(c[1], 0.17, 0.4, -0.1, 0.34, 1.3, 0.5, 0.7).rotation.y = -0.7;
  },
  kelp: ({ add }, c) => { // wavy ribbons
    for (let i = 0; i < 4; i++) {
      const pts = Array.from({ length: 8 }, (_, k) => new THREE.Vector3((i - 1.5) * 0.2 + Math.sin(k * 1.1 + i) * 0.09, -0.45 + k * 0.13, Math.cos(k * 0.9 + i * 2) * 0.06));
      add(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 16, 0.06, 5), std(c[i % 2], { roughness: 0.3 }), 0, 0, 0, 0, 0, 0, 1, 1, 0.35);
    }
  },
  round: ({ ball, cyl }, c) => { // a round fruit with a stem and a leaf
    ball(c[0], 0.4, 0, -0.04, 0, 1, 0.94, 1); cyl('#5a4028', 0.025, 0.02, 0.16, 0, 0.38, 0);
    ball(c[1], 0.16, 0.14, 0.42, 0, 1, 0.14, 0.5).rotation.z = 0.5;
  },
  berries: ({ ball, cyl }, c) => { // a hanging cluster
    for (const [x, y, z] of [[0, 0.1, 0], [0.18, 0, 0.08], [-0.17, 0.02, 0.06], [0.02, -0.02, -0.18], [0.08, -0.2, 0.05], [-0.1, -0.2, -0.04], [0, -0.38, 0], [0.16, -0.3, -0.12], [-0.2, -0.14, 0.16]]) ball(c[0], 0.13, x, y, z);
    cyl('#5a4028', 0.02, 0.02, 0.24, 0, 0.3, 0); ball(c[1], 0.17, 0.14, 0.34, 0, 1, 0.14, 0.5).rotation.z = 0.4;
  },
  nut: ({ ball, add }, c) => { // chestnuts: glossy, pointed, pale at the base
    for (const [x, z, s] of [[-0.16, 0.05, 1], [0.22, -0.08, 0.85]]) {
      ball(std(c[0], { roughness: 0.25 }), 0.28 * s, x, -0.05, z, 1, 0.9, 0.8); add(new THREE.ConeGeometry(0.1 * s, 0.2 * s, 10), std(c[0], { roughness: 0.25 }), x, 0.2 * s, z);
      ball(c[1], 0.2 * s, x, -0.22 * s, z, 1, 0.4, 0.7);
    }
  },
  cone: ({ add, ball }, c) => { // a pine cone and the nuts shaken out of it
    for (let i = 0; i < 6; i++) add(new THREE.ConeGeometry(0.36 - i * 0.05, 0.17, 9), std(c[0], { flatShading: true }), -0.1, -0.32 + i * 0.12, 0, 0, i * 0.5, 0); // rings of scales, narrowing upward
    for (const [x, z] of [[0.34, 0.1], [0.42, -0.12], [0.28, -0.26]]) ball(c[1], 0.07, x, -0.36, z, 1, 0.7, 1.5);
  },
  mushroom: ({ ball, cyl }, c) => {
    cyl(c[1], 0.12, 0.1, 0.5, 0, -0.2, 0); ball(c[0], 0.36, 0, 0.08, 0, 1, 0.62, 1);
    cyl(c[1], 0.07, 0.06, 0.3, 0.34, -0.3, 0.1); ball(c[0], 0.2, 0.34, -0.12, 0.1, 1, 0.62, 1);
  },
  shell: ({ ball }, c) => { // a clam, slightly open
    ball(std(c[0], { roughness: 0.35 }), 0.42, 0, -0.04, 0, 1, 0.4, 0.85).rotation.z = 0.12; ball(std(c[0], { roughness: 0.35 }), 0.42, 0, 0.06, 0, 1, 0.4, 0.85).rotation.z = -0.14;
    ball(c[1], 0.12, -0.36, 0.01, 0, 0.6, 0.5, 1.6);
  },
  // ---------------------------------------------------------------- dishes
  bowl: ({ bowl, cyl, ball }, c) => { // a bowl of soup or stew: the broth, what floats in it, a garnish
    bowl(WARE); cyl(std(c[0], { roughness: 0.25 }), 0.44, 0.44, 0.03, 0, 0.1, 0);
    for (const [x, z, s] of [[0.14, 0.1, 1], [-0.18, 0.02, 0.9], [0.02, -0.2, 0.8]]) ball(c[1], 0.1 * s, x, 0.13, z, 1, 0.55, 1);
    for (const [x, z] of [[-0.05, 0.22], [0.24, -0.1], [-0.24, -0.18]]) ball(c[2] ?? c[1], 0.05, x, 0.14, z, 1, 0.5, 1);
  },
  ricebowl: ({ bowl, ball }, c) => { // rice heaped in a bowl, a topping across it, a garnish on top
    bowl('#2a2420'); ball(std(RICE, { roughness: 0.9 }), 0.42, 0, 0.1, 0, 1, 0.5, 1);
    ball(c[0], 0.3, 0.04, 0.24, 0.02, 1.1, 0.32, 0.85); ball(c[1], 0.14, -0.2, 0.27, 0.12, 1, 0.5, 1); ball(c[2] ?? c[1], 0.08, 0.16, 0.34, -0.1, 1, 0.6, 1);
  },
  noodle: ({ bowl, cyl, add, ball }, c) => { // noodles coiled in broth, a topping, chopsticks across the rim
    bowl(WARE); cyl(std(c[0], { roughness: 0.25 }), 0.44, 0.44, 0.03, 0, 0.08, 0);
    for (let i = 0; i < 4; i++) add(new THREE.TorusGeometry(0.1 + i * 0.07, 0.028, 6, 18), c[1], (i % 2) * 0.05 - 0.02, 0.12 + i * 0.012, 0, Math.PI / 2 + (i % 2) * 0.12);
    ball(c[2], 0.11, 0.12, 0.2, 0.1, 1, 0.5, 1); ball(c[2], 0.08, -0.14, 0.2, -0.1, 1, 0.5, 1);
    for (const z of [-0.05, 0.05]) cyl(WOOD, 0.014, 0.014, 1.1, 0, 0.22, z + 0.3, 0, Math.PI / 2);
  },
  plate: ({ plate, ball }, c) => { // three pieces on a plate with a garnish
    plate(WARE);
    for (const [x, z, s, r] of [[-0.2, 0.08, 1, 0.3], [0.14, 0.14, 0.9, -0.5], [0.04, -0.18, 0.95, 1.2]]) ball(c[0], 0.2 * s, x, 0.0, z, 1.15, 0.55, 0.8).rotation.y = r;
    ball(c[1], 0.09, 0.3, -0.03, -0.14, 1, 0.6, 1); ball(c[1], 0.07, -0.3, -0.03, -0.18, 1, 0.6, 1);
  },
  slices: ({ plate, ball }, c) => { // thin slices fanned across a plate, a dab of garnish
    plate(WARE);
    for (let i = 0; i < 5; i++) ball(std(c[0], { roughness: 0.35 }), 0.17, -0.3 + i * 0.14, 0.0 + i * 0.012, 0.04 - i * 0.02, 0.9, 0.22, 1.25).rotation.z = 0.45;
    ball(c[1], 0.1, 0.3, -0.03, -0.22, 1, 0.7, 1);
  },
  blocks: ({ plate, add, ball }, c) => { // neat blocks in a row, something on top
    plate(WARE);
    for (let i = 0; i < 3; i++) add(new THREE.BoxGeometry(0.22, 0.22, 0.34), std(c[0], { roughness: 0.4 }), -0.25 + i * 0.25, 0.02, 0, 0, 0.25, 0);
    for (let i = 0; i < 3; i++) ball(c[1], 0.06, -0.25 + i * 0.25, 0.15, 0.02, 1.3, 0.5, 1.3);
  },
  eggs: ({ plate, ball }, c) => { // eggs cut in half, yolk up
    plate(WARE);
    for (const [x, z, r] of [[-0.2, 0.06, 0.3], [0.2, -0.04, -0.4], [0.02, 0.22, 1.2]]) { ball(std(c[0], { roughness: 0.4 }), 0.17, x, -0.02, z, 1, 0.45, 1.3).rotation.y = r; ball(c[1], 0.085, x, 0.04, z, 1, 0.6, 1); }
  },
  fruit: ({ plate, ball, cyl }, c) => { // whole fruit on a plate, glazed
    plate(WARE);
    for (const [x, z, k] of [[-0.18, 0.04, 1], [0.2, -0.02, 0.85]]) { ball(std(c[0], { roughness: 0.35 }), 0.22 * k, x, 0.06 * k, z); ball(std(c[1], { roughness: 0.2 }), 0.15 * k, x, 0.2 * k, z, 1, 0.45, 1); cyl('#5a4028', 0.015, 0.012, 0.1, x, 0.3 * k, z); }
  },
  fishplate: ({ plate, ball, add }, c) => { // a whole fish on a plate under a crust
    plate(WARE, 0.56); ball(c[0], 0.42, -0.03, 0.02, 0, 1, 0.4, 0.42);
    add(new THREE.ConeGeometry(0.16, 0.24, 4), c[0], 0.46, 0.02, 0, 0, 0, Math.PI / 2, 1, 1, 0.3); ball('#1a1a1a', 0.03, -0.3, 0.08, 0.1);
    for (let i = 0; i < 5; i++) ball(c[1], 0.07, -0.16 + i * 0.1, 0.17, (i % 2) * 0.06 - 0.03, 1, 0.5, 1);
  },
  roast: ({ plate, ball, cyl }, c) => { // a joint of meat on a plate, glazed, with greens
    plate(WARE, 0.56); ball(std(c[0], { roughness: 0.35 }), 0.36, 0, 0.12, 0, 1.25, 0.8, 0.9);
    cyl(BONE, 0.05, 0.05, 0.34, 0.5, 0.14, 0, 0, -Math.PI / 2 + 0.2); ball(BONE, 0.08, 0.66, 0.18, 0);
    ball(c[1], 0.1, -0.2, 0.36, 0.08, 1.4, 0.4, 1); ball(c[1], 0.09, 0.1, 0.38, -0.08, 1.4, 0.4, 1);
    for (const [x, z] of [[-0.42, 0.2], [-0.36, -0.24], [0.3, 0.3]]) ball(c[2] ?? c[1], 0.07, x, -0.04, z, 1, 0.7, 1);
  },
  pot: ({ add, cyl, ball }, c) => { // an iron pot of stew: broth, and what simmers in it
    add(new THREE.LatheGeometry([[0, -0.3], [0.36, -0.3], [0.52, -0.05], [0.5, 0.14], [0.44, 0.14], [0.44, -0.02], [0, -0.14]].map(([x, y]) => new THREE.Vector2(x, y)), 18), std(IRON, { metalness: 0.6, roughness: 0.5, side: THREE.DoubleSide }));
    for (const s of [-1, 1]) add(new THREE.TorusGeometry(0.1, 0.03, 6, 12, Math.PI), std(IRON, { metalness: 0.6, roughness: 0.5 }), s * 0.52, 0.12, 0, 0, Math.PI / 2, 0);
    cyl(std(c[0], { roughness: 0.25 }), 0.46, 0.46, 0.03, 0, 0.08, 0);
    for (const [x, z, k] of [[0.18, 0.12, 1], [-0.2, 0.1, 2], [0, -0.22, 1], [-0.06, 0.02, 2], [0.26, -0.14, 2]]) ball(c[k], 0.1, x, 0.11, z, 1, 0.6, 1);
  },
  skewer: ({ cyl, ball }, c) => { // two skewers of alternating pieces
    for (const [z, rz] of [[-0.14, 0.12], [0.14, -0.1]]) {
      cyl(WOOD, 0.016, 0.016, 1.1, 0, 0, z, 0, Math.PI / 2 + rz);
      for (let i = 0; i < 4; i++) ball(c[i % 2], 0.12, -0.3 + i * 0.2, (-0.3 + i * 0.2) * -rz, z, 1, 0.9, 0.9);
    }
  },
  sushi: ({ add, ball }, c) => { // two pieces of nigiri on a board
    add(new THREE.BoxGeometry(1, 0.06, 0.6), WOOD, 0, -0.2, 0);
    for (const x of [-0.24, 0.24]) { ball(std(RICE, { roughness: 0.9 }), 0.17, x, -0.06, 0, 1, 0.75, 1.5); ball(std(c[0], { roughness: 0.3 }), 0.17, x, 0.06, 0, 1.05, 0.3, 1.9); }
  },
  roll: ({ cyl, add }, c) => { // maki: dark outside, rice within, a bright centre
    add(new THREE.BoxGeometry(1, 0.06, 0.6), WOOD, 0, -0.26, 0);
    for (const [x, z] of [[-0.3, 0], [0.04, 0.08], [0.36, -0.04]]) { cyl('#1e2a22', 0.16, 0.16, 0.2, x, -0.12, z); cyl(RICE, 0.135, 0.135, 0.21, x, -0.12, z); cyl(c[0], 0.05, 0.05, 0.22, x, -0.12, z); }
  },
  riceball: ({ add }, c) => { // an onigiri with its filling showing
    const tri = new THREE.Shape(); tri.moveTo(-0.42, -0.34); tri.lineTo(0.42, -0.34); tri.lineTo(0, 0.4); tri.closePath();
    add(new THREE.ExtrudeGeometry(tri, { depth: 0.22, bevelEnabled: true, bevelSize: 0.07, bevelThickness: 0.06, bevelSegments: 3 }), std(RICE, { roughness: 0.9 }), 0, 0, -0.11);
    add(new THREE.BoxGeometry(0.44, 0.3, 0.38), '#141a14', 0, -0.3, 0); add(new THREE.SphereGeometry(0.1, 12, 8), c[0], 0, 0.02, 0.17);
  },
  cup: ({ add, cyl }, c) => { // a tea bowl: the drink to the brim, something floating in it, a glaze band in its colour
    add(new THREE.LatheGeometry([[0, -0.26], [0.24, -0.26], [0.44, 0.2], [0.39, 0.2], [0.22, -0.18], [0, -0.18]].map(([x, y]) => new THREE.Vector2(x, y)), 18), std(WARE, { side: THREE.DoubleSide }));
    cyl(std(c[0], { roughness: 0.2 }), 0.385, 0.385, 0.02, 0, 0.15, 0); cyl(c[1], 0.11, 0.11, 0.025, 0.1, 0.165, -0.08);
    add(new THREE.CylinderGeometry(0.385, 0.32, 0.14, 18, 1, true), std(c[0], { roughness: 0.4, side: THREE.DoubleSide }), 0, -0.02, 0); cyl(WARE, 0.2, 0.25, 0.04, 0, -0.29, 0);
  },
  dango: ({ cyl, ball }, c) => { // three dumplings on a stick, glazed
    cyl(WOOD, 0.018, 0.018, 1.1, 0, 0, 0, 0, Math.PI / 2 - 0.5);
    for (let i = 0; i < 3; i++) { const x = -0.26 + i * 0.26, y = x * 0.55; ball(c[0], 0.17, x, y, 0); ball(std(c[1], { roughness: 0.2 }), 0.13, x, y + 0.08, 0.02, 1, 0.6, 1); }
  },
  cake: ({ add, plate }, c) => { // a loaf of cake with a darker crust, one slice cut
    plate(WARE);
    add(new THREE.BoxGeometry(0.56, 0.3, 0.34), c[0], -0.08, 0.06, 0, 0, 0.2, 0); add(new THREE.BoxGeometry(0.58, 0.05, 0.36), c[1], -0.08, 0.23, 0, 0, 0.2, 0);
    add(new THREE.BoxGeometry(0.1, 0.3, 0.34), c[0], 0.34, 0.0, 0.1, 0, 0.2, 0.5); add(new THREE.BoxGeometry(0.105, 0.05, 0.36), c[1], 0.42, 0.14, 0.1, 0, 0.2, 0.5);
  },
  sorbet: ({ add, ball, cyl }, c) => { // a scoop of ice in a small glass dish
    add(new THREE.LatheGeometry([[0, -0.36], [0.2, -0.36], [0.05, -0.3], [0.05, -0.12], [0.36, 0.08], [0.32, 0.08], [0, -0.1]].map(([x, y]) => new THREE.Vector2(x, y)), 16), std('#d8e8f0', { roughness: 0.15, side: THREE.DoubleSide }));
    ball(std(c[0], { roughness: 0.5 }), 0.27, 0, 0.16, 0); ball(c[1], 0.12, 0.12, 0.36, 0.05); cyl('#5a9a4a', 0.02, 0.02, 0.16, -0.1, 0.42, 0, 0, 0.5);
  },
};

/**
 * The picture of a food item, or null if it has none (`pic` unset or an unknown shape).
 * @param it the item (data/items.js): `pic` = [shape, colours...]
 */
export function foodProp(it: { pic?: Pic }): THREE.Group | null {
  const build = it.pic && SHAPES[it.pic[0]]; if (!build) return null;
  const K = kit(); build(K, it.pic!.slice(1) as string[]);
  return K.g;
}
