/**
 * Coastal sailing & rowing skiffs: moored at harbours and coastal towns (data/lands.js HARBOURS, data/world.js).
 * Interact at one to board; W rows/sails forward (the battened sail unfurls to catch the breeze), S backs water,
 * A / D steer the tiller and pull the oars; Interact steps out onto shore or a pier, or slips into the water.
 *
 * Crafted as a multi-part wooden wasen skiff with procedural clinker-plank wood & normal maps, curved stempost,
 * interior ribs, slatted floorboards, thwarts with timber knees, coiled hemp rope, brass cleats, pivoting rudder &
 * tiller, animated port/starboard oars in bronze oarlocks, stepped mast with rigging & dynamically billowing cloth
 * sail, and a warm hanging bow lantern.
 */
import * as THREE from 'three';
import { HARBOURS, SEA_EDGE } from '../data/lands.js';
import { TOWNS } from '../data/world.js';
import { waterAt } from './Land.js';
import { leaveSaddle } from '../player/Player.js';

const FWD = 5.8, BACK = 1.6, ACC = 2.1, DRAG = 1.15; // m/s sailing/rowing forward & backing; acceleration & water drag
const TURN = 0.85; // rad/s turning rate
const KEEL = -0.75; // sea floor must be deeper than this to float (m)
const SEAT_Y = 0.56; // aft thwart seat height above waterline (m)
const REACH = 3.5; // m from the boat to board

export interface BoatWorld {
  land: { heightAt(x: number, z: number): number };
  colliders: { inside(x: number, y: number, z: number, pad?: number): boolean; floorAt(x: number, z: number, y: number, reach?: number, pad?: number): number };
  toast(t: string, c?: string): void;
}

const _v = new THREE.Vector3(), _hips = new THREE.Vector3();

export type BoatStyle = 'skiff' | 'sampan' | 'longboat' | 'dhow';

const BOAT_NAMES: Record<BoatStyle, string> = {
  skiff: 'Coastal Skiff',
  sampan: 'Harbour Sampan',
  longboat: 'Northern Longboat',
  dhow: 'Merchant Lateen',
};

// ---------------------------------------------------------------- procedural PBR textures (cached per style)
interface BoatMaterials {
  hull: THREE.MeshStandardMaterial;
  deck: THREE.MeshStandardMaterial;
  trim: THREE.MeshStandardMaterial;
  oar: THREE.MeshStandardMaterial;
  rope: THREE.MeshStandardMaterial;
  brass: THREE.MeshStandardMaterial;
  iron: THREE.MeshStandardMaterial;
  sail: THREE.MeshStandardMaterial;
  lantern: THREE.MeshStandardMaterial;
  bamboo: THREE.MeshStandardMaterial;
  accent: THREE.MeshStandardMaterial;
}

const cachedMats: Partial<Record<BoatStyle, BoatMaterials>> = {};

function makeWoodTexture(baseHex: string, darkHex: string, plankCount: number, withNails: boolean): { map: THREE.CanvasTexture; bump: THREE.CanvasTexture } {
  const S = 512;
  const c = document.createElement('canvas'); c.width = c.height = S;
  const g = c.getContext('2d')!;
  const bc = document.createElement('canvas'); bc.width = bc.height = S;
  const bg = bc.getContext('2d')!;

  g.fillStyle = baseHex; g.fillRect(0, 0, S, S);
  bg.fillStyle = '#808080'; bg.fillRect(0, 0, S, S);

  const ph = S / plankCount;
  // Deterministic hash for wood grain
  let seed = 1337;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };

  for (let p = 0; p < plankCount; p++) {
    const y0 = p * ph;
    // Slight per-plank tone variation
    const shade = (rnd() - 0.5) * 26;
    g.fillStyle = shade > 0 ? `rgba(255,235,205,${shade / 255})` : `rgba(30,18,8,${-shade / 255})`;
    g.fillRect(0, y0, S, ph);

    // Fine wood grain fibers
    for (let i = 0; i < 42; i++) {
      const gy = y0 + rnd() * ph;
      const alpha = 0.04 + rnd() * 0.09;
      g.strokeStyle = rnd() > 0.45 ? `rgba(42,24,10,${alpha})` : `rgba(245,215,175,${alpha * 0.6})`;
      g.lineWidth = 0.8 + rnd() * 2.2;
      g.beginPath();
      g.moveTo(0, gy);
      const amp = 1.5 + rnd() * 3.5;
      for (let x = 32; x <= S; x += 32) g.lineTo(x, gy + Math.sin(x * 0.02 + i) * amp);
      g.stroke();

      bg.strokeStyle = `rgba(110,110,110,${alpha * 1.4})`;
      bg.lineWidth = g.lineWidth;
      bg.beginPath(); bg.moveTo(0, gy); bg.lineTo(S, gy); bg.stroke();
    }

    // Clinker overlap / caulked seam line
    g.fillStyle = darkHex;
    g.fillRect(0, y0, S, 3);
    g.fillStyle = 'rgba(255,240,215,0.12)';
    g.fillRect(0, y0 + 3, S, 2);

    bg.fillStyle = '#181818';
    bg.fillRect(0, y0, S, 3);
    bg.fillStyle = '#c8c8c8';
    bg.fillRect(0, y0 + 3, S, 2);

    // Subtle rib nail rows
    if (withNails) {
      for (let rx = 32; rx < S; rx += 64) {
        g.fillStyle = 'rgba(28,22,18,0.65)';
        g.beginPath(); g.arc(rx, y0 + ph * 0.25, 2.1, 0, Math.PI * 2); g.fill();
        g.beginPath(); g.arc(rx, y0 + ph * 0.75, 2.1, 0, Math.PI * 2); g.fill();
        bg.fillStyle = '#303030';
        bg.beginPath(); bg.arc(rx, y0 + ph * 0.25, 2.2, 0, Math.PI * 2); bg.fill();
        bg.beginPath(); bg.arc(rx, y0 + ph * 0.75, 2.2, 0, Math.PI * 2); bg.fill();
      }
    }
  }

  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace; map.wrapS = map.wrapT = THREE.RepeatWrapping; map.anisotropy = 8;
  const bump = new THREE.CanvasTexture(bc);
  bump.wrapS = bump.wrapT = THREE.RepeatWrapping; bump.anisotropy = 4;
  return { map, bump };
}

function makeSailTexture(style: BoatStyle): THREE.CanvasTexture {
  const S = 512;
  const c = document.createElement('canvas'); c.width = c.height = S;
  const g = c.getContext('2d')!;
  // Base linen tone varies per boat style
  const grad = g.createLinearGradient(0, 0, 0, S);
  if (style === 'sampan') {
    grad.addColorStop(0, '#e2d7be'); grad.addColorStop(1, '#c2b08d');
  } else if (style === 'longboat') {
    grad.addColorStop(0, '#efe7d6'); grad.addColorStop(1, '#d8cab0');
  } else if (style === 'dhow') {
    grad.addColorStop(0, '#f4e6c8'); grad.addColorStop(1, '#dcc292');
  } else {
    grad.addColorStop(0, '#f0e6d2'); grad.addColorStop(0.65, '#e5d6b8'); grad.addColorStop(1, '#d2bf9c');
  }
  g.fillStyle = grad; g.fillRect(0, 0, S, S);

  // Fine cloth weave crosshatch
  g.strokeStyle = 'rgba(120,98,70,0.08)'; g.lineWidth = 1;
  for (let i = 0; i < S; i += 6) {
    g.beginPath(); g.moveTo(i, 0); g.lineTo(i, S); g.stroke();
    g.beginPath(); g.moveTo(0, i); g.lineTo(S, i); g.stroke();
  }

  if (style === 'longboat') {
    // Bold vertical crimson stripes for northern longboat sail
    g.fillStyle = 'rgba(148,38,30,0.82)';
    for (let x = 32; x < S; x += 112) g.fillRect(x, 0, 56, S);
  } else if (style === 'sampan') {
    // Deep indigo weathered horizontal bands & dark bamboo battens
    g.fillStyle = 'rgba(34,54,78,0.82)';
    g.fillRect(0, S * 0.22, S, 36);
    g.fillRect(0, S * 0.62, S, 36);
  } else if (style === 'dhow') {
    // Warm ochre & crimson geometric merchant border
    g.fillStyle = 'rgba(166,62,34,0.80)';
    g.fillRect(0, S * 0.80, S, 32);
    g.fillStyle = 'rgba(196,142,48,0.82)';
    g.fillRect(0, S * 0.74, S, 16);
  } else {
    // Traditional indigo & vermilion accent band + wave crest emblem
    g.fillStyle = 'rgba(42,66,94,0.78)';
    g.fillRect(0, S * 0.14, S, 18);
    g.fillStyle = 'rgba(168,54,40,0.82)';
    g.fillRect(0, S * 0.76, S, 24);
    g.strokeStyle = 'rgba(168,54,40,0.75)'; g.lineWidth = 8;
    g.beginPath(); g.arc(S * 0.5, S * 0.46, 72, 0, Math.PI * 2); g.stroke();
    g.strokeStyle = 'rgba(42,66,94,0.75)'; g.lineWidth = 6;
    for (let w = -1; w <= 1; w++) {
      g.beginPath();
      g.arc(S * 0.5 + w * 26, S * 0.48 + Math.abs(w) * 6, 30, Math.PI * 1.1, Math.PI * 1.9);
      g.stroke();
    }
  }

  // Horizontal stitched batten seams
  for (let i = 1; i < 5; i++) {
    const y = (i / 5) * S;
    g.fillStyle = 'rgba(70,52,32,0.45)'; g.fillRect(0, y - 2, S, 4);
    g.strokeStyle = 'rgba(255,248,235,0.4)'; g.setLineDash([6, 4]);
    g.beginPath(); g.moveTo(0, y + 4); g.lineTo(S, y + 4); g.stroke();
    g.setLineDash([]);
  }
  // Reinforced stitched border hem
  g.strokeStyle = 'rgba(92,68,42,0.55)'; g.lineWidth = 10;
  g.strokeRect(5, 5, S - 10, S - 10);

  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  return t;
}

function getBoatMaterials(style: BoatStyle): BoatMaterials {
  if (cachedMats[style]) return cachedMats[style]!;
  const hullCols: Record<BoatStyle, [string, string, string, string, string]> = {
    skiff: ['#8f623c', '#3d2412', '#b88e5e', '#462818', '#9c3224'],
    sampan: ['#6e4d32', '#2c1c10', '#9f7c52', '#3a2214', '#2e4866'],
    longboat: ['#4d3a2c', '#1e150e', '#7c6248', '#291c14', '#8e2820'],
    dhow: ['#a87e4c', '#4e3418', '#caa26c', '#6e261e', '#c89b44'],
  };
  const [hullBase, hullDark, deckBase, trimCol, accentCol] = hullCols[style];
  const hullTex = makeWoodTexture(hullBase, hullDark, 10, true);
  hullTex.map.repeat.set(2, 1); hullTex.bump.repeat.set(2, 1);
  const deckTex = makeWoodTexture(deckBase, hullDark, 8, false);
  deckTex.map.repeat.set(1.5, 1.5); deckTex.bump.repeat.set(1.5, 1.5);
  const sailTex = makeSailTexture(style);
  const mats: BoatMaterials = {
    hull: new THREE.MeshStandardMaterial({ map: hullTex.map, bumpMap: hullTex.bump, bumpScale: 0.035, roughness: 0.78, metalness: 0.04 }),
    deck: new THREE.MeshStandardMaterial({ map: deckTex.map, bumpMap: deckTex.bump, bumpScale: 0.025, roughness: 0.82, metalness: 0.02 }),
    trim: new THREE.MeshStandardMaterial({ color: trimCol, roughness: 0.62, metalness: 0.08 }),
    oar: new THREE.MeshStandardMaterial({ color: '#cfa97a', roughness: 0.74, metalness: 0.02 }),
    rope: new THREE.MeshStandardMaterial({ color: '#c4ab7e', roughness: 0.95, metalness: 0.0 }),
    brass: new THREE.MeshStandardMaterial({ color: '#c89b44', roughness: 0.34, metalness: 0.84 }),
    iron: new THREE.MeshStandardMaterial({ color: '#3b4048', roughness: 0.48, metalness: 0.78 }),
    sail: new THREE.MeshStandardMaterial({ map: sailTex, roughness: 0.88, metalness: 0.0, side: THREE.DoubleSide }),
    lantern: new THREE.MeshStandardMaterial({ color: '#fff2cc', emissive: '#ffaa44', emissiveIntensity: 2.2, roughness: 0.3 }),
    bamboo: new THREE.MeshStandardMaterial({ color: '#b89f68', roughness: 0.88, metalness: 0.0, side: THREE.DoubleSide }),
    accent: new THREE.MeshStandardMaterial({ color: accentCol, roughness: 0.56, metalness: 0.1 }),
  };
  cachedMats[style] = mats;
  return mats;
}

// ---------------------------------------------------------------- sculpted boat geometry (bow along +Z)
/** Half-beam width of the skiff at normalized longitudinal coordinate u in [-1 (stern), +1 (bow)]. */
function beamAt(u: number): number {
  const bow = u > 0 ? Math.pow(1 - u, 0.58) : Math.pow(1 + u, 0.42);
  return 0.82 * Math.max(0.03, bow);
}
/** Sheer height above local origin at u in [-1, +1] (graceful upward sweep at prow and stern). */
function sheerAt(u: number): number {
  return 0.66 + 0.24 * Math.pow(Math.max(0, u), 2.1) + 0.14 * Math.pow(Math.max(0, -u), 2.0);
}
/** Keel bottom height at u in [-1, +1] (curved rocker). */
function keelAt(u: number): number {
  return -0.02 + 0.16 * u * u;
}

/** Build a true open, hollow-interior clinker-planked shell with both outer and inner walls & gunwale cap. */
function buildHollowHull(L = 5.0): THREE.BufferGeometry {
  const segsZ = 24, segsR = 10; // lengthwise & cross-section
  const thick = 0.065;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  // Cross-section curve from port gunwale (-1) down to keel (0) and up to starboard gunwale (+1)
  const addSurface = (inset: number, flip: boolean) => {
    const base = positions.length / 3;
    for (let iz = 0; iz <= segsZ; iz++) {
      const tz = iz / segsZ;
      const u = tz * 2 - 1; // -1 stern .. +1 bow
      const z = u * (L * 0.5);
      const halfW = Math.max(0.02, beamAt(u) - inset);
      const yTop = sheerAt(u);
      const yBot = keelAt(u) + inset * 0.7;
      for (let ir = 0; ir <= segsR; ir++) {
        const tr = ir / segsR;
        const s = tr * 2 - 1; // -1 port .. +1 starboard
        const a = Math.abs(s);
        // Flare slightly outward near the gunwale, rounded bilge below
        const x = Math.sign(s) * halfW * Math.pow(a, 0.68);
        const y = yBot + (yTop - yBot) * Math.pow(a, 1.55);
        positions.push(x, y, z);
        uvs.push(tz * 2.2, tr * 1.4);
      }
    }
    const stride = segsR + 1;
    for (let iz = 0; iz < segsZ; iz++) {
      for (let ir = 0; ir < segsR; ir++) {
        const a = base + iz * stride + ir;
        const b = a + 1;
        const c = a + stride;
        const d = c + 1;
        if (flip) indices.push(a, c, b, b, c, d);
        else indices.push(a, b, c, b, d, c);
      }
    }
  };

  addSurface(0, false);      // Outer hull planking
  addSurface(thick, true);   // Inner hull planking

  // Cap the gunwale rim between outer and inner edges (port & starboard)
  const outerBase = 0;
  const innerBase = (segsZ + 1) * (segsR + 1);
  const stride = segsR + 1;
  for (let iz = 0; iz < segsZ; iz++) {
    // Port rim (ir = 0)
    const op0 = outerBase + iz * stride, op1 = op0 + stride;
    const ip0 = innerBase + iz * stride, ip1 = ip0 + stride;
    indices.push(op0, op1, ip0, ip0, op1, ip1);
    // Starboard rim (ir = segsR)
    const os0 = outerBase + iz * stride + segsR, os1 = os0 + stride;
    const is0 = innerBase + iz * stride + segsR, is1 = is0 + stride;
    indices.push(os0, is0, os1, is0, is1, os1);
  }

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.setIndex(indices);
  g.computeVertexNormals();
  return g;
}

/** Build a curved billowing cloth sail mesh whose belly expands with wind. */
function buildSailGeo(w = 1.65, h = 2.05, lateen = false): THREE.BufferGeometry {
  const g = new THREE.PlaneGeometry(w, h, 10, 12);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i);
    const nx = x / (w * 0.5), ny = y / (h * 0.5); // [-1..1]
    // Natural wind-filled belly forward (+Z), slight taper at top (or triangular taper for lateen)
    const belly = (1 - nx * nx * 0.72) * (1 - ny * ny * 0.55) * 0.34;
    const taper = lateen ? Math.max(0.04, 1 - ((ny + 1) * 0.5) * 0.92) : (1 - Math.max(0, ny) * 0.14);
    const shiftX = lateen ? ((ny + 1) * 0.5) * 0.42 : 0;
    p.setXYZ(i, x * taper + shiftX, y, belly);
  }
  g.computeVertexNormals();
  return g;
}

/** Build a single contoured wooden oar (pivot at oarlock origin; handle toward center, blade outward). */
function buildOar(mats: BoatMaterials, side: 1 | -1): THREE.Group {
  const g = new THREE.Group();
  // Shaft extending outward along side * +X (inboard handle -0.65m, outboard loom +1.75m)
  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.032, 2.35, 8), mats.oar);
  shaft.rotation.z = Math.PI / 2;
  shaft.position.x = side * 0.55;
  shaft.castShadow = true;
  g.add(shaft);

  // Leather collar sleeve at the oarlock
  const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.038, 0.038, 0.22, 8), mats.trim);
  collar.rotation.z = Math.PI / 2;
  g.add(collar);

  // Contoured wooden paddle blade at the outboard tip
  const blade = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.024, 0.145), mats.oar);
  blade.position.x = side * 1.82;
  blade.rotation.x = 0.12;
  blade.castShadow = true;
  g.add(blade);

  // Painted lacquer accent band on the blade
  const band = new THREE.Mesh(new THREE.BoxGeometry(0.10, 0.028, 0.148), mats.trim);
  band.position.x = side * 1.62;
  band.rotation.x = 0.12;
  g.add(band);

  return g;
}

interface BoatRig {
  root: THREE.Group;
  oarL: THREE.Group;
  oarR: THREE.Group;
  rudder: THREE.Group;
  sailPivot: THREE.Group;
  sailMesh: THREE.Mesh;
  lantern: THREE.Group;
}

function buildBoatRig(style: BoatStyle): BoatRig {
  const mats = getBoatMaterials(style);
  const root = new THREE.Group();
  const L = style === 'longboat' ? 5.45 : style === 'sampan' ? 4.85 : style === 'dhow' ? 5.20 : 5.0;
  const beamScale = style === 'sampan' ? 1.12 : style === 'longboat' ? 0.94 : 1.0;

  // 1. Hollow clinker-planked hull
  const hullMesh = new THREE.Mesh(buildHollowHull(L), mats.hull);
  hullMesh.scale.x = beamScale;
  hullMesh.castShadow = true; hullMesh.receiveShadow = true;
  root.add(hullMesh);

  // 2. Exterior keel, sweeping curved stempost (prow), sternpost, and dark lacquer rub-rails
  const keel = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.12, L * 0.86), mats.trim);
  keel.position.set(0, -0.02, 0);
  root.add(keel);

  // Sweeping prow stempost curving up into a style-specific finial
  const prowTopY = style === 'longboat' ? 1.56 : style === 'dhow' ? 1.32 : 1.18;
  const stemCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0.04, L * 0.38),
    new THREE.Vector3(0, 0.48, L * 0.49),
    new THREE.Vector3(0, prowTopY * 0.82, L * 0.53),
    new THREE.Vector3(0, prowTopY, L * (style === 'longboat' ? 0.52 : 0.56)),
  ]);
  const stem = new THREE.Mesh(new THREE.TubeGeometry(stemCurve, 12, 0.055, 7, false), mats.trim);
  stem.castShadow = true;
  root.add(stem);

  // Prow ornament: dragon curl for longboat, brass spire for dhow, brass cap for skiff/sampan
  if (style === 'longboat') {
    const dragonCrest = new THREE.Mesh(new THREE.TorusGeometry(0.14, 0.042, 6, 12, Math.PI * 1.45), mats.accent);
    dragonCrest.position.set(0, prowTopY + 0.06, L * 0.51);
    dragonCrest.rotation.y = Math.PI / 2;
    root.add(dragonCrest);
  } else {
    const prowCap = new THREE.Mesh(new THREE.ConeGeometry(0.068, style === 'dhow' ? 0.24 : 0.16, 6), mats.brass);
    prowCap.position.set(0, prowTopY + 0.06, L * 0.568);
    prowCap.rotation.x = 0.28;
    root.add(prowCap);
  }

  // Sternpost
  const sternPost = new THREE.Mesh(new THREE.BoxGeometry(0.11, style === 'longboat' ? 1.12 : 0.86, 0.10), mats.trim);
  sternPost.position.set(0, style === 'longboat' ? 0.56 : 0.44, -L * 0.49);
  sternPost.rotation.x = -0.14;
  root.add(sternPost);

  // Port & starboard gunwale rub-rails following the sheer line
  for (const side of [-1, 1]) {
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i <= 16; i++) {
      const u = (i / 16) * 2 - 1;
      pts.push(new THREE.Vector3(side * (beamAt(u) * beamScale + 0.015), sheerAt(u) + 0.01, u * L * 0.5));
    }
    const rail = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 20, 0.042, 6, false), mats.trim);
    rail.castShadow = true;
    root.add(rail);
  }

  // 3. Interior curved ribs (8 structural frames)
  for (let i = -3; i <= 3; i++) {
    const u = i * 0.22;
    const z = u * L * 0.5;
    const w = beamAt(u) - 0.06;
    const yTop = sheerAt(u) - 0.03;
    const yBot = keelAt(u) + 0.06;
    const ribPts: THREE.Vector3[] = [];
    for (let k = -4; k <= 4; k++) {
      const s = k / 4, a = Math.abs(s);
      ribPts.push(new THREE.Vector3(Math.sign(s) * w * Math.pow(a, 0.68), yBot + (yTop - yBot) * Math.pow(a, 1.55), z));
    }
    const rib = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(ribPts), 10, 0.026, 5, false), mats.trim);
    root.add(rib);
  }

  // 4. Individual slatted cedar floorboards over the bilge
  for (let i = -2; i <= 2; i++) {
    const len = 3.15 - Math.abs(i) * 0.34;
    const slat = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.032, len), mats.deck);
    slat.position.set(i * 0.19, 0.22, -0.05);
    slat.receiveShadow = true;
    root.add(slat);
  }

  // 5. Foredeck bow locker + brass hatch ring + coiled hemp rope
  const foreDeck = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.64, 0.06, 4), mats.deck);
  foreDeck.rotation.y = Math.PI / 4;
  foreDeck.scale.set(1.05, 1, 1.45);
  foreDeck.position.set(0, 0.62, 1.65);
  foreDeck.receiveShadow = true;
  root.add(foreDeck);

  const hatchRing = new THREE.Mesh(new THREE.TorusGeometry(0.055, 0.012, 6, 12), mats.brass);
  hatchRing.rotation.x = Math.PI / 2;
  hatchRing.position.set(0, 0.66, 1.52);
  root.add(hatchRing);

  // Coiled hemp mooring rope on the foredeck
  for (let r = 0; r < 3; r++) {
    const coil = new THREE.Mesh(new THREE.TorusGeometry(0.14 - r * 0.028, 0.024, 6, 14), mats.rope);
    coil.rotation.x = Math.PI / 2;
    coil.position.set(0.18, 0.67 + r * 0.026, 1.86);
    root.add(coil);
  }

  // Brass mooring cleat at bow
  const cleat = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.04, 0.22), mats.brass);
  cleat.position.set(-0.14, 0.69, 1.98);
  root.add(cleat);

  // 6. Three contoured thwarts (benches) with timber support knees
  const thwartSpecs: [number, number][] = [
    [-1.45, 0.56], // stern helmsman seat
    [-0.18, 0.54], // midship rowing bench
    [0.88, 0.58],  // forward mast thwart
  ];
  for (const [tz, ty] of thwartSpecs) {
    const u = tz / (L * 0.5);
    const tw = beamAt(u) * 1.72;
    const bench = new THREE.Mesh(new THREE.BoxGeometry(tw, 0.055, 0.30), mats.deck);
    bench.position.set(0, ty, tz);
    bench.castShadow = true; bench.receiveShadow = true;
    root.add(bench);
    // Support knees on port & starboard
    for (const s of [-1, 1]) {
      const knee = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.16, 0.07), mats.trim);
      knee.position.set(s * (tw * 0.45), ty - 0.09, tz);
      root.add(knee);
    }
  }

  // 7. Bronze oarlocks & animated port/starboard oars
  const oarZ = -0.05;
  const oarX = beamAt(oarZ / (L * 0.5)) - 0.02;
  const oarY = sheerAt(oarZ / (L * 0.5)) + 0.06;
  for (const s of [-1, 1]) {
    const lock = new THREE.Mesh(new THREE.TorusGeometry(0.045, 0.012, 6, 10, Math.PI * 1.3), mats.brass);
    lock.position.set(s * oarX, oarY, oarZ);
    lock.rotation.z = Math.PI * 0.85;
    root.add(lock);
  }
  const oarL = buildOar(mats, -1);
  oarL.position.set(-oarX, oarY, oarZ);
  root.add(oarL);
  const oarR = buildOar(mats, 1);
  oarR.position.set(oarX, oarY, oarZ);
  root.add(oarR);

  // 8. Pivoting wooden stern rudder & curved tiller
  const rudder = new THREE.Group();
  rudder.position.set(0, 0.34, -L * 0.51);
  const rudderBlade = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.85, 0.34), mats.trim);
  rudderBlade.position.set(0, -0.22, -0.14);
  rudderBlade.castShadow = true;
  rudder.add(rudderBlade);
  const tiller = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.030, 0.92, 7), mats.oar);
  tiller.rotation.x = Math.PI / 2 - 0.14;
  tiller.position.set(0, 0.46, 0.40);
  rudder.add(tiller);
  root.add(rudder);

  // 9. Stepped cedar mast, rigging shrouds, style-specific yardarm & billowing sail
  const mastZ = style === 'sampan' ? 1.05 : 0.88;
  const mastH = style === 'dhow' ? 3.55 : style === 'sampan' ? 2.65 : 3.15;
  const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.058, mastH, 10), mats.trim);
  mast.position.set(0, 0.20 + mastH * 0.5, mastZ);
  mast.castShadow = true;
  root.add(mast);

  // Mast step collar & brass cap
  const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.095, 0.11, 0.14, 10), style === 'longboat' ? mats.iron : mats.brass);
  collar.position.set(0, 0.65, mastZ);
  root.add(collar);

  // Taut hemp stays (forestay to bow + port/starboard shrouds)
  const addStay = (a: THREE.Vector3, b: THREE.Vector3) => {
    const dir = b.clone().sub(a), len = dir.length();
    const rope = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.011, len, 5), mats.rope);
    rope.position.copy(a).add(b).multiplyScalar(0.5);
    rope.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
    root.add(rope);
  };
  const mastTop = new THREE.Vector3(0, 0.20 + mastH - 0.15, mastZ);
  addStay(mastTop, new THREE.Vector3(0, 0.98, L * 0.52));
  addStay(mastTop, new THREE.Vector3(-0.76 * beamScale, 0.68, mastZ - 0.35));
  addStay(mastTop, new THREE.Vector3(0.76 * beamScale, 0.68, mastZ - 0.35));

  // Sail assembly pivoting cleanly around the mast
  const sailPivot = new THREE.Group();
  const sailY = style === 'sampan' ? 1.78 : style === 'dhow' ? 2.18 : 2.02;
  sailPivot.position.set(0, sailY, mastZ + 0.06);
  const sailW = style === 'sampan' ? 1.42 : style === 'dhow' ? 1.95 : 1.65;
  const sailH = style === 'sampan' ? 1.65 : style === 'dhow' ? 2.35 : 2.05;
  if (style === 'dhow') {
    // Sweeping angled lateen spar yard
    const spar = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.028, 2.85, 8), mats.oar);
    spar.rotation.z = -0.62;
    spar.position.set(0.14, 0.15, 0);
    sailPivot.add(spar);
  } else {
    const yard = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.026, sailW + 0.18, 8), mats.oar);
    yard.rotation.z = Math.PI / 2;
    yard.position.y = sailH * 0.5 + 0.02;
    sailPivot.add(yard);
    const boom = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.026, sailW + 0.12, 8), mats.oar);
    boom.rotation.z = Math.PI / 2;
    boom.position.y = -sailH * 0.5 - 0.02;
    sailPivot.add(boom);
  }

  const sailMesh = new THREE.Mesh(buildSailGeo(sailW, sailH, style === 'dhow'), mats.sail);
  sailMesh.castShadow = true; sailMesh.receiveShadow = true;
  sailPivot.add(sailMesh);
  root.add(sailPivot);

  // 10. Style-specific deck & hull craftsmanship
  if (style === 'sampan') {
    // Arched woven bamboo stern canopy awning + ribs + fishing creel basket
    const canopy = new THREE.Mesh(new THREE.CylinderGeometry(0.84, 0.88, 1.55, 12, 1, true, -Math.PI * 0.48, Math.PI * 0.96), mats.bamboo);
    canopy.rotation.x = Math.PI / 2;
    canopy.position.set(0, 0.86, -1.25);
    canopy.castShadow = true; canopy.receiveShadow = true;
    root.add(canopy);
    for (const rz of [-1.98, -1.25, -0.52]) {
      const hoop = new THREE.Mesh(new THREE.TorusGeometry(0.86, 0.026, 5, 14, Math.PI), mats.trim);
      hoop.position.set(0, 0.86, rz);
      root.add(hoop);
    }
    const basket = new THREE.Mesh(new THREE.CylinderGeometry(0.19, 0.24, 0.34, 9), mats.bamboo);
    basket.position.set(-0.42, 0.42, 1.25);
    root.add(basket);
  } else if (style === 'longboat') {
    // Round painted wooden shields mounted along both gunwales
    for (const side of [-1, 1]) {
      for (const sz of [-0.95, -0.35, 0.25, 0.85]) {
        const u = sz / (L * 0.5);
        const sx = side * (beamAt(u) * beamScale + 0.055);
        const sy = sheerAt(u) - 0.04;
        const shield = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.24, 0.035, 12), Math.abs(sz) > 0.5 ? mats.accent : mats.deck);
        shield.rotation.z = Math.PI / 2;
        shield.position.set(sx, sy, sz);
        shield.castShadow = true;
        root.add(shield);
        const boss = new THREE.Mesh(new THREE.SphereGeometry(0.065, 8, 6), mats.iron);
        boss.position.set(sx + side * 0.02, sy, sz);
        root.add(boss);
      }
    }
  } else if (style === 'dhow') {
    // Merchant cargo barrels & strapped crate stowed aft
    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.20, 0.20, 0.52, 10), mats.trim);
    barrel.position.set(0.36, 0.46, -1.55);
    root.add(barrel);
    const crate = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.38, 0.44), mats.deck);
    crate.position.set(-0.34, 0.40, -1.60);
    crate.rotation.y = 0.22;
    root.add(crate);
  }

  // 11. Hanging bow lantern on forged iron davit
  const davitCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0.96, L * 0.51),
    new THREE.Vector3(0, 1.38, L * 0.59),
    new THREE.Vector3(0, 1.34, L * 0.72),
  ]);
  root.add(new THREE.Mesh(new THREE.TubeGeometry(davitCurve, 8, 0.016, 6, false), mats.iron));
  const lantern = new THREE.Group();
  lantern.position.set(0, 1.18, L * 0.72);
  const lanternCore = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.065, 0.19, 6), mats.lantern);
  lantern.add(lanternCore);
  const lanternCap = new THREE.Mesh(new THREE.ConeGeometry(0.11, 0.08, 6), mats.iron);
  lanternCap.position.y = 0.13;
  lantern.add(lanternCap);
  const lanternBase = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.06, 0.04, 6), mats.iron);
  lanternBase.position.y = -0.11;
  lantern.add(lanternBase);
  root.add(lantern);

  return { root, oarL, oarR, rudder, sailPivot, sailMesh, lantern };
}

/** One coastal sailing & rowing boat. Compatible with Player.mount (speed, yaw, seated, dismount). */
export class Boat {
  readonly boat = true;
  readonly wild = false; readonly seated = true; readonly fx = null; readonly netCode = 0;
  name = 'Coastal Skiff'; hearts = ''; stamina = 1; maxStamina = 1; spurs = 0; maxSpurs = 0;
  pos = new THREE.Vector3(); yaw = 0; speed = 0;
  rider: any = null;
  mesh: THREE.Group;
  private rig: BoatRig;
  private groundT = 0;
  private oarPhase = 0;
  private steerSm = 0;
  private sailFill = 0.22;

  constructor(private world: BoatWorld, x: number, z: number, yaw: number, style: BoatStyle = 'skiff') {
    this.name = BOAT_NAMES[style];
    this.rig = buildBoatRig(style);
    this.mesh = this.rig.root;
    this.pos.set(x, -0.05, z); this.yaw = yaw;
    this.place(0, 0.016);
  }

  /** Can the player board from shore, pier, or water? */
  near(P: any) { return !this.rider && !P.mount && !P.climb && !P.dead && Math.hypot(P.pos.x - this.pos.x, P.pos.z - this.pos.z) < REACH && Math.abs(P.pos.y - this.pos.y) < 2.6; }

  /** Board the skiff and sit at the rowing/helm thwart facing the bow. */
  mount(P: any) {
    if (this.rider || P.dead || P.act) return;
    this.rider = P; P.mount = this; P.keys.clear(); P.charge = null; P.climb = null;
    P.camDistWalk = P.camDist; P.camDist = 7.4; P.model.userData.riding = true;
    P.camYaw = this.yaw + Math.PI; this.speed = 0;
    this.world.toast('W sails & rows forward, S backs water, A / D steer. Interact near shore or a pier to step out', '#e8d8b0');
  }

  /** Step out onto dry ground/pier in reach, or slip into the water. */
  dismount(now = false) {
    const P = this.rider; if (!P) return;
    const L = this.world.land, C = this.world.colliders, c = Math.cos(this.yaw), s = Math.sin(this.yaw);
    let bx = this.pos.x + c * 2.1, bz = this.pos.z - s * 2.1, by = -0.9, best = -Infinity;
    if (!now) for (const [ax, az] of [[0, 2.3], [0, -2.3], [3.4, 0], [-3.2, 0], [4.6, 0], [4.1, 1.6], [4.1, -1.6], [5.8, 0], [0, 3.4], [0, -3.4], [2.2, 2.2], [2.2, -2.2]]) {
      const x = this.pos.x + ax * s + az * c, z = this.pos.z + ax * c - az * s;
      const g = L.heightAt(x, z), f = C.floorAt(x, z, 1.0, 1.4), top = Math.max(g, f);
      if (top < -0.75 || C.inside(x, top + 0.9, z, 0.3)) continue;
      const score = top > 0.3 ? 2 : top > -0.3 ? 1 : 0.5;
      if (score > best) { best = score; bx = x; bz = z; by = top; }
    }
    if (P.model.userData.rig) P.model.userData.rig.ride = null;
    this.rider = null; P.mount = null; P.model.userData.riding = false; leaveSaddle(P.model);
    P.camDist = P.camDistWalk ?? 5.5; P.keys.clear(); P.speed = 0; P.vel.set(0, 0, 0);
    P.pos.set(bx, by, bz); P.onGround = by > -0.75; P.facing = P.yaw = Math.atan2(bx - this.pos.x, bz - this.pos.z);
    P.model.position.copy(P.pos); P.model.rotation.set(0, P.yaw - Math.PI / 2, 0);
    this.speed = 0;
  }

  /** Idle bobbing on the swell when no one is aboard. */
  bob(t: number, dt: number) {
    this.steerSm += (0 - this.steerSm) * Math.min(1, dt * 4);
    this.sailFill += (0.24 - this.sailFill) * Math.min(1, dt * 2.5);
    this.place(t, dt);
  }

  /** Active sailing/rowing frame driven by Player.update. */
  ride(P: any, dt: number, t: number) {
    if (P.dead) { this.dismount(true); return; }
    const k: Set<string> = P.keys, steer = (k.has('KeyD') ? 1 : 0) - (k.has('KeyA') ? 1 : 0);
    const want = k.has('KeyW') ? FWD : k.has('KeyS') ? -BACK : 0;
    this.speed += THREE.MathUtils.clamp(want - this.speed, -(want ? ACC : DRAG) * dt, (want ? ACC : DRAG) * dt);
    this.steerSm += (steer - this.steerSm) * Math.min(1, dt * 6);
    this.yaw -= steer * TURN * (0.48 + 0.52 * Math.min(1, Math.abs(this.speed) / 2.5)) * dt * (this.speed < -0.1 ? -1 : 1);

    const rowRate = Math.abs(this.speed) > 0.25 ? (this.speed > 0 ? 3.2 : -2.4) : Math.abs(steer) * 2.2;
    this.oarPhase += rowRate * dt;
    const targetFill = this.speed > 0.8 ? THREE.MathUtils.clamp(0.45 + (this.speed / FWD) * 0.65, 0.45, 1.1) : 0.24;
    this.sailFill += (targetFill - this.sailFill) * Math.min(1, dt * 3.0);

    if (Math.abs(this.speed) > 0.02) {
      const fx = Math.sin(this.yaw), fz = Math.cos(this.yaw), dir = Math.sign(this.speed);
      const nx = this.pos.x + fx * this.speed * dt, nz = this.pos.z + fz * this.speed * dt;
      const ax = nx + fx * 2.5 * dir, az = nz + fz * 2.5 * dir;
      const shoal = this.world.land.heightAt(ax, az) > KEEL, hit = this.world.colliders.inside(ax, 0.4, az, 0.55);
      if (shoal || hit || Math.abs(nx) > SEA_EDGE - 30 || Math.abs(nz) > SEA_EDGE - 30) {
        if (this.groundT <= 0 && Math.abs(this.speed) > 0.6) this.world.toast(shoal ? 'The keel scrapes the shallows: step out here, or back off' : 'The boat bumps to a stop', '#e0c890');
        this.groundT = 3; this.speed = 0;
      } else this.pos.set(nx, this.pos.y, nz);
    }
    this.groundT -= dt;
    this.place(t, dt);
    if (Math.abs(this.speed) > 0.6) { let d = this.yaw + Math.PI - P.camYaw; d = Math.atan2(Math.sin(d), Math.cos(d)); P.camYaw += d * Math.min(1, 1.5 * dt); }
    this.seat(P, t);
    P.stamina = Math.min(P.maxStamina ?? 100, P.stamina + 8 * dt);
    P.speed = 0; P.onGround = true; P.vel.set(0, 0, 0); P.updateCamera(dt);
  }

  /** Ride the real ocean Gerstner swell + animate oars, rudder, sail belly, and hanging bow lantern. */
  private place(t: number, dt: number) {
    const fx = Math.sin(this.yaw), fz = Math.cos(this.yaw);
    const rx = fz, rz = -fx;
    waterAt(this.pos.x, this.pos.z, _v);
    const yC = _v.x, dFwd = _v.y * fx + _v.z * fz, dRight = _v.y * rx + _v.z * rz;
    const pitch = THREE.MathUtils.clamp(-dFwd * 0.65 - Math.max(0, this.speed) * 0.012 + Math.sin(t * 1.1) * 0.015, -0.18, 0.18);
    const roll = THREE.MathUtils.clamp(dRight * 0.75 - this.steerSm * 0.08 + Math.sin(t * 1.3 + 1) * 0.015, -0.22, 0.22);

    this.pos.y = yC - 0.14;
    this.mesh.position.copy(this.pos);
    this.mesh.rotation.set(pitch, this.yaw, roll, 'YXZ');

    // Animate oars (stroke & dip when rowing, neatly shipped/resting when idle)
    const activeRow = Math.min(1, Math.abs(this.speed) * 0.45 + Math.abs(this.steerSm) * 0.7);
    const swingL = Math.sin(this.oarPhase) * 0.42 * activeRow * (this.steerSm < -0.1 ? 0.35 : 1);
    const dipL = Math.cos(this.oarPhase) * 0.22 * activeRow;
    const swingR = Math.sin(this.oarPhase) * 0.42 * activeRow * (this.steerSm > 0.1 ? 0.35 : 1);
    const dipR = Math.cos(this.oarPhase) * 0.22 * activeRow;

    this.rig.oarL.rotation.set(0, -0.28 + swingL, -0.24 - dipL);
    this.rig.oarR.rotation.set(0, 0.28 - swingR, 0.24 + dipR);

    // Rudder & tiller respond to steering
    this.rig.rudder.rotation.y = this.steerSm * 0.52;

    // Sail billows with wind & gently sheets when turning
    const luff = Math.sin(t * 2.8 + this.pos.x * 0.05) * 0.04;
    this.rig.sailMesh.scale.set(1, 0.45 + 0.55 * Math.min(1, this.sailFill), 0.35 + 0.95 * this.sailFill + luff);
    this.rig.sailPivot.rotation.y = -this.steerSm * 0.24 + luff * 0.6;

    // Hanging bow lantern gently swings with wave pitch/roll
    this.rig.lantern.rotation.z = -roll * 1.4 + Math.sin(t * 2.1) * 0.04;
    this.rig.lantern.rotation.x = -pitch * 1.2 + Math.cos(t * 1.9) * 0.03;
    void dt;
  }

  /** Seat the player on the midship rowing bench with a natural rowing torso & hand pose. */
  private seat(P: any, t: number) {
    const c = Math.cos(this.yaw), s = Math.sin(this.yaw);
    const stroke = Math.sin(this.oarPhase) * Math.min(1, Math.abs(this.speed) * 0.45 + Math.abs(this.steerSm) * 0.7);
    if (P.model.userData.rig) {
      P.model.userData.rig.ride = {
        w: 1,
        lean: 0.16 + stroke * 0.22,
        twist: -this.steerSm * 0.18,
        knee: [0.35, 0.35],
        feet: [[0.18, -0.52, 0.36], [-0.18, -0.52, 0.36]],
        hand: [[0.34, 0.10, 0.30 - stroke * 0.14], [-0.34, 0.10, 0.30 - stroke * 0.14]],
        handK: 1,
        handW: 1,
      };
    }
    _hips.set(this.pos.x - s * 0.22, this.pos.y + SEAT_Y + 0.24, this.pos.z - c * 0.22);
    P.pos.set(_hips.x, this.pos.y + SEAT_Y, _hips.z); P.facing = P.yaw = this.yaw;
    P.animateSelf(t);
    const hp = P.model.userData.rig?.bones?.hips?.position ?? _v.set(0, 0.95, 0);
    P.model.position.set(_hips.x - (hp.x * c + hp.z * s), _hips.y - hp.y, _hips.z - (-hp.x * s + hp.z * c));
    P.model.rotation.set(0, this.yaw - Math.PI / 2, 0);
  }
}

/**
 * Spawn coastal sailing skiffs at harbours and major coastal towns where the water is deep and clear.
 */
export function makeBoats(scene: THREE.Object3D, world: BoatWorld): Boat[] {
  const boats: Boat[] = [];
  const anchors: { p: number[]; face: number }[] = [...HARBOURS];
  // Also moor a skiff off Lantern Coast (Tidewatch) and Sunken Marches shore so players can sail right from the main island
  const tidewatch = TOWNS.find(t => t.id === 'tidewatch');
  if (tidewatch) anchors.push({ p: [tidewatch.p[0] + 180, tidewatch.p[1] + 220], face: Math.atan2(1, 1) });
  // (and on the Sunken Marches' south shore below Reedwick, where the strait begins: the fourth style, the dhow, moors here.
  // It had been 420 m north of Rimeholt, up in the Frostveil Peaks, where no water was found and no boat was made)
  const reedwick = TOWNS.find(t => t.id === 'reedwick');
  if (reedwick) anchors.push({ p: [reedwick.p[0] + Math.cos(1.83) * 480, reedwick.p[1] + Math.sin(1.83) * 480], face: 1.83 });

  const styles: BoatStyle[] = ['skiff', 'sampan', 'longboat', 'dhow'];
  for (let i = 0; i < anchors.length; i++) {
    const H = anchors[i];
    const sx = Math.cos(H.face), sz = Math.sin(H.face), lx = -sz, lz = sx;
    let spot: [number, number] | null = null;
    for (let d = 14; d < 220 && !spot; d += 4) for (const o of [0, -30, 30, -48, 48]) {
      const x = H.p[0] + sx * d + lx * o, z = H.p[1] + sz * d + lz * o;
      if (world.land.heightAt(x, z) < KEEL - 0.5 && !world.colliders.inside(x, 0.5, z, 3.2) && world.colliders.floorAt(x, z, 1, 2, 2) === -Infinity) { spot = [x, z]; break; }
    }
    if (!spot) continue;
    const b = new Boat(world, spot[0], spot[1], Math.atan2(lx, lz), styles[i % styles.length]);
    scene.add(b.mesh); boats.push(b);
  }
  return boats;
}
