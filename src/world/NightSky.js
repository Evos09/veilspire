import * as THREE from 'three';

// Night sky dome drawn over the daytime Sky shader: deep-blue gradient, twinkling stars,
// a milky-way band and a large moon with a halo. `uNight` fades it in after sunset.
export function makeNightSky() {
  const mat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.BackSide,
    uniforms: { uNight: { value: 0 }, uTime: { value: 0 }, uMoonDir: { value: new THREE.Vector3(0, 1, 0) } },
    vertexShader: `varying vec3 vDir; void main(){ vDir = normalize(position); vec4 p = modelViewMatrix * vec4(position,1.); gl_Position = projectionMatrix * p; gl_Position.z = gl_Position.w * 0.99999; }`,
    fragmentShader: /* glsl */`
      uniform float uNight, uTime; uniform vec3 uMoonDir; varying vec3 vDir;
      float h3(vec3 p){ p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
      float n3(vec3 x){ vec3 i = floor(x), f = fract(x); f = f*f*(3.-2.*f);
        return mix(mix(mix(h3(i),h3(i+vec3(1,0,0)),f.x),mix(h3(i+vec3(0,1,0)),h3(i+vec3(1,1,0)),f.x),f.y),
                   mix(mix(h3(i+vec3(0,0,1)),h3(i+vec3(1,0,1)),f.x),mix(h3(i+vec3(0,1,1)),h3(i+vec3(1,1,1)),f.x),f.y),f.z); }
      float fbm(vec3 p){ float s = 0., a = .5; for (int i = 0; i < 5; i++){ s += a * n3(p); p *= 2.07; a *= .5; } return s; }
      void main(){
        vec3 d = normalize(vDir);
        float up = max(d.y, 0.0);
        vec3 col = mix(vec3(0.06, 0.09, 0.22), vec3(0.014, 0.024, 0.085), pow(up, 0.5)); // horizon glow -> zenith: a deep blue, not grey
        // stars: one candidate per grid cell of direction space
        vec3 g = d * 260.0, cell = floor(g), f = fract(g) - 0.5;
        float r = h3(cell), star = smoothstep(0.08, 0.0, length(f - (vec3(h3(cell + 7.1), h3(cell + 3.3), h3(cell + 5.7)) - 0.5) * 0.7));
        star *= step(0.93, r) * (0.6 + 0.4 * sin(uTime * (1.0 + r * 3.0) + r * 40.0));
        // milky way: a tilted band of dusty light
        vec3 axis = normalize(vec3(0.35, 0.25, 0.9));
        float band = exp(-pow(dot(d, axis) / 0.22, 2.0)), dust = fbm(d * 6.0);
        col += vec3(0.20, 0.22, 0.34) * band * smoothstep(0.35, 0.8, dust) * 0.55;
        col += vec3(1.0, 0.97, 0.9) * star * (2.0 + band * 1.5) * smoothstep(0.0, 0.15, d.y);
        // moon: disc with craters + wide halo
        float md = dot(d, normalize(uMoonDir));
        float disc = smoothstep(0.99955, 0.99965, md), halo = pow(max(md, 0.0), 180.0) * 0.5 + pow(max(md, 0.0), 12.0) * 0.08;
        float crater = fbm(d * 900.0);
        col += vec3(0.95, 0.96, 1.0) * disc * (0.75 + 0.35 * crater) * 3.0 + vec3(0.55, 0.65, 0.9) * halo;
        gl_FragColor = vec4(col, uNight * smoothstep(-0.25, 0.02, d.y + 0.05));
      }`,
  });
  const m = new THREE.Mesh(new THREE.SphereGeometry(9500, 48, 24), mat);
  m.frustumCulled = false; m.renderOrder = -2; m.name = 'nightSky';
  return m;
}
