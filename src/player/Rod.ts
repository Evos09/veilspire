/**
 * The bamboo fishing rod: its model (world/Fishing.ts holds it out over the water) and its inventory icon.
 * The rod runs along +Z from the grip. Author: Claude.
 */
import * as THREE from 'three';

const std = (c: string, o: THREE.MeshStandardMaterialParameters = {}) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.6, ...o });

/** A jointed bamboo fishing rod along +Z (grip at the origin, tip at ~2.6 m); userData.tip marks the line's end. */
export function buildRod(): THREE.Group {
  const g = new THREE.Group(), cane = std('#c8b070', { roughness: 0.55 }), node = std('#8a7040');
  const len = 2.6;
  const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.02, len, 6).rotateX(Math.PI / 2).translate(0, 0, len / 2), cane); rod.castShadow = true; g.add(rod);
  for (let i = 1; i < 6; i++) { const n = new THREE.Mesh(new THREE.TorusGeometry(0.018 - i * 0.002, 0.004, 4, 8), node); n.position.z = i * len / 6; g.add(n); }
  const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.024, 0.3, 8).rotateX(Math.PI / 2).translate(0, 0, 0.1), std('#3a2a1a', { roughness: 0.9 })); g.add(grip);
  const reel = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.03, 12).rotateZ(Math.PI / 2), std('#6a4a2a')); reel.position.set(0, -0.04, 0.3); g.add(reel);
  g.userData.tip = new THREE.Vector3(0, 0, len);
  return g;
}

/** Icon / preview model for the rod item (null for anything else). */
export function toolModel(id: string): THREE.Object3D | null {
  if (id === 'fishing_rod') { const r = buildRod(); r.scale.setScalar(0.38); r.position.set(-0.2, -0.3, -0.5); r.rotation.set(-0.9, 0.6, 0); return r; }
  return null;
}
