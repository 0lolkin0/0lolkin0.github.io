// Дирижабль поддержки: приходит к отстающей стороне, бомбит точки и отстреливается, ночью шарит прожектором.
// Оболочка — ткань на каркасе: от попаданий в ней остаются прогары, а сбитая машина прогорает от места удара к концам,
// проседает и ложится на поле остовом, который дымит до конца боя
import * as THREE from './three.module.min.js';
import { GeoBuilder, clamp, lerp, smoothstep, angleDiff, raySphere, pbr, DEG, TAU, rand } from './util.js';
import { TEAMS } from './config.js';
import { latheZ } from './models.js';
import { PLAY, HALF } from './world.js';
import { hull, bar, mark, LIVERY, DISC, DISC_MAT } from './aircraft.js';
import { LAYER_NO_GBUFFER } from './post.js';

const _v = new THREE.Vector3(), _d = new THREE.Vector3(), _w = new THREE.Vector3(), _B = new THREE.Matrix4(), I4 = new THREE.Matrix4();
const DOWN = new THREE.Vector3(0, -1, 0);

// ---------- Модель ----------
const R0 = 7.4, SIDES = 20, BAY = 5.2, LEN = 34;
// Радиус оболочки на расстоянии z от середины: тупой нос (−Z), ровная середина, длинный хвост
function radiusAt(z) {
  if (z < -14) { const t = (z + 14) / 20; return R0 * Math.sqrt(Math.max(0, 1 - t * t)); }
  if (z > 4) return R0 * Math.max(0, 1 - ((z - 4) / 30) ** 2.1) ** 0.72;
  return R0;
}
const FABRIC = [0xc2b694, 0x9c9e98], RUDDER = [0xa89c7c, 0x84867f];
const ALU = 0x8e9294, STEEL = 0x2e2f31, WOOD = 0x7a5531, GLASS = 0xa9b8bd, SOOT = 0x4b4743, CAR = 0x6d716c, BOMBS = 0x44463d;
for (const c of [...FABRIC, ...RUDDER]) pbr(c, 0, 0.58, 0);
pbr(GLASS, 0, 0.1, 0); pbr(SOOT, 0.55, 0.62, 0); pbr(CAR, 0.45, 0.5, 1);

// Гранёная оболочка: у каждой грани своя нормаль, вдоль корпуса — плавно
function envelope() {
  const zs = [-34, -33.7, -32.8, -31.2, -29, -26, -22.4, -18.4, -14, -8.8, -3.6, 1.6, 4, 9.2, 14.4, 19.6, 23.6, 27, 29.6, 31.6, 33.1, 34];
  const pos = [], nor = [], idx = [], K = 1 / Math.cos(Math.PI / SIDES);
  for (let i = 0; i < SIDES; i++) {
    const a0 = (i / SIDES) * TAU, a1 = ((i + 1) / SIDES) * TAU, am = (a0 + a1) / 2, base = pos.length / 3;
    for (const z of zs) {
      const r = radiusAt(z) * K, s = clamp((radiusAt(Math.min(LEN, z + 0.15)) - radiusAt(Math.max(-LEN, z - 0.15))) / 0.3, -6, 6), n = Math.hypot(1, s);
      for (const a of [a0, a1]) { pos.push(Math.cos(a) * r, Math.sin(a) * r, z); nor.push(Math.cos(am) / n, Math.sin(am) / n, -s / n); }
    }
    for (let k = 0; k < zs.length - 1; k++) { const q = base + k * 2; idx.push(q, q + 1, q + 2, q + 1, q + 3, q + 2); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)); g.setIndex(idx);
  return g;
}
// Плоскость оперения по контуру [z, радиус], phi — куда торчит
function fin(b, pts, phi, thick, color) {
  const s = new THREE.Shape(); pts.forEach(([z, r], i) => (i ? s.lineTo(z, r) : s.moveTo(z, r)));
  const g = new THREE.ExtrudeGeometry(s, { depth: thick, bevelEnabled: true, bevelThickness: 0.14, bevelSize: 0.16, bevelSegments: 2, curveSegments: 3 });
  g.translate(0, 0, -thick / 2);
  b.add(g, _B.makeBasis(_v.set(0, 0, 1), _d.set(Math.cos(phi), Math.sin(phi), 0), _w.set(-Math.sin(phi), Math.cos(phi), 0)), color, 0.02);
}
const CARS = [[-6.9, -6.3, -5.2], [6.9, -6.3, -5.2], [-5.9, -6.5, 10.4], [5.9, -6.5, 10.4]]; // моторные гондолы
const GEO = {};
function shipGeo(team) {
  if (GEO[team]) return GEO[team];
  const L = LIVERY[team], skin = new GeoBuilder(), b = new GeoBuilder(), f = new GeoBuilder(), p = new GeoBuilder();
  // Ткань: оболочка, оперение и рули со знаками
  skin.add(envelope(), I4, FABRIC[team], 0);
  for (let k = 0; k < 4; k++) {
    const phi = (k * Math.PI) / 2;
    fin(skin, [[17.5, radiusAt(17.5) - 0.4], [23.4, 7.5], [25.2, 8.5], [30.3, 8.8], [30.3, 1.4]], phi, 0.22, FABRIC[team]);
    fin(skin, [[30.7, 3.0], [30.7, 8.7], [32.7, 8.3], [33.5, 7.2], [33.5, 4.2]], phi, 0.1, RUDDER[team]);
  }
  for (const s of [-1, 1]) for (const y of [6.5, -6.5]) mark(skin, L, team, s * 0.32, y, 27.5, 1.3, s > 0 ? 'right' : 'left');
  // Гондола управления: остеклённая рубка под носом
  hull(b, [[-21.2, 0.1, -9.5, -9.1], [-20.9, 0.75, -10.1, -8.5, 2.6], [-20, 1.15, -10.5, -8.2, 3.4], [-17.5, 1.3, -10.6, -8.1, 4.5], [-13, 1.3, -10.6, -8.1, 4.5], [-11.2, 0.95, -10.3, -8.2, 3], [-10.4, 0.2, -9.6, -8.7]], CAR, 20, 0.02);
  for (const s of [-1, 1]) {
    for (let i = 0; i < 7; i++) b.box(0.05, 0.78, 0.74, s * (i ? 1.31 : 1.24), -9.1, -18.6 + i * 0.92, GLASS, i ? 0 : s * 0.12, 0, 0, 0);
    b.box(0.09, 0.09, 7.2, s * 1.31, -9.56, -15.8, ALU); b.box(0.09, 0.09, 7.2, s * 1.31, -8.66, -15.8, ALU);
    b.box(0.06, 0.06, 7.6, s * 1.45, -10.0, -15.6, STEEL);
    for (const z of [-19, -16, -13]) bar(b, s * 1.05, -8.3, z, s * 1.7, -radiusAt(z) + 0.35, z + 0.5, 0.13, 0.2, ALU);
  }
  for (let i = -2; i <= 2; i++) b.box(0.42, 0.72, 0.05, i * 0.42, -9.1, -20.55 + Math.abs(i) * 0.2, GLASS, -i * 0.42, 0.12, 0, 0);
  b.box(0.7, 1.4, 0.9, 0, -7.6, -14.5, CAR); // лаз в корпус
  // Киль — коридор вдоль брюха, под ним бомбовые балки
  hull(b, [-9.5, -6, 0, 6, 12, 17.5].map((z, i) => [z, i && i < 5 ? 0.85 : 0.3, -radiusAt(z) - (i && i < 5 ? 0.95 : 0.2), -radiusAt(z) + 0.5, 2.2]), CAR, 12, 0.02);
  for (const s of [-1, 1]) for (let i = 0; i < 9; i++) {
    const z = -5.5 + i * 1.5;
    b.add(latheZ([[0.01, 0.62], [0.13, 0.5], [0.19, 0.2], [0.19, -0.2], [0.09, -0.52], [0.05, -0.6]], 10), GeoBuilder.mat(s * 0.62, -radiusAt(z) - 1.2, z), BOMBS, 0.03);
    bar(b, s * 0.62, -radiusAt(z) - 1.05, z, s * 0.5, -radiusAt(z) - 0.6, z, 0.06, 0.06, STEEL);
  }
  // Моторные гондолы на раскосах, за каждой — толкающий винт
  for (const [x, y, z] of CARS) {
    const s = Math.sign(x), ey = -radiusAt(z);
    b.add(latheZ([[0.02, 2.1], [0.4, 1.9], [0.72, 1.1], [0.8, 0], [0.7, -1.1], [0.4, -1.8], [0.2, -2.05]], 16), GeoBuilder.mat(x, y, z), CAR, 0.02);
    b.box(1.0, 0.5, 0.16, x, y + 0.1, z - 1.75, STEEL); // радиатор
    for (let i = 0; i < 4; i++) b.cyl(0.05, 0.05, 0.4, 7, x + s * 0.78, y + 0.25, z - 0.7 + i * 0.4, STEEL, 0, 0, s * 1.1);
    for (const [u, w] of [[-1, -0.8], [-1, 0.8], [1, -0.8], [1, 0.8]]) { const a = -Math.PI / 2 + s * (0.72 + u * 0.16), r = radiusAt(z) - 0.1; bar(b, x + u * s * 0.3, y + 0.6, z + w, Math.cos(a) * r, Math.sin(a) * r, z + w * 1.6, 0.1, 0.18, ALU); }
    bar(b, x - s * 0.5, y + 0.3, z, x - s * 2.6, Math.max(y + 1.1, ey - 0.3), z, 0.05, 0.05, STEEL);
  }
  // Пулемётная площадка на макушке
  const ty = radiusAt(-21) + 0.05;
  b.cyl(1.05, 1.15, 0.24, 14, 0, ty, -21, WOOD);
  for (let i = 0; i < 8; i++) { const a = (i / 8) * TAU, c = ((i + 1) / 8) * TAU; bar(b, Math.cos(a), ty + 0.1, -21 + Math.sin(a), Math.cos(a), ty + 0.95, -21 + Math.sin(a), 0.05, 0.05, STEEL); bar(b, Math.cos(a), ty + 0.95, -21 + Math.sin(a), Math.cos(c), ty + 0.95, -21 + Math.sin(c), 0.05, 0.05, STEEL); }
  bar(b, 0, ty + 0.1, -21, 0, ty + 0.9, -21, 0.09, 0.09, STEEL); b.cyl(0.06, 0.06, 1.3, 9, 0, ty + 1.05, -21.5, STEEL, Math.PI / 2);
  // Каркас: шпангоуты из граней, через один — усиленные фермой, продольные балки и рёбра оперения
  const at = (z, i, dr = 0.16, n = SIDES) => { const a = (i / n) * TAU, r = Math.max(0.05, radiusAt(z) - dr); return [Math.cos(a) * r, Math.sin(a) * r, z]; };
  const frames = []; for (let z = -31.2; z <= 31.3; z += BAY) frames.push(z);
  frames.forEach((z, k) => {
    for (let i = 0; i < SIDES; i++) bar(f, ...at(z, i), ...at(z, i + 1), 0.24, 0.24, SOOT);
    if (k % 2 === 0 && radiusAt(z) > 3) for (let i = 0; i < SIDES; i += 2) {
      bar(f, ...at(z, i, 1.25), ...at(z, i + 2, 1.25), 0.15, 0.15, SOOT);
      bar(f, ...at(z, i, 1.25), ...at(z, i + 1), 0.11, 0.11, SOOT); bar(f, ...at(z, i + 2, 1.25), ...at(z, i + 1), 0.11, 0.11, SOOT);
    }
    if (k) for (let i = 0; i < SIDES; i += 2) bar(f, ...at(frames[k - 1], i), ...at(z, i), 0.17, 0.17, SOOT);
  });
  for (let i = 0; i < SIDES; i += 2) { bar(f, ...at(-31.2, i), 0, 0, -33.9, 0.15, 0.15, SOOT); bar(f, ...at(31.2, i), 0, 0, 33.8, 0.15, 0.15, SOOT); }
  for (let k = 0; k < 4; k++) {
    const c = Math.cos((k * Math.PI) / 2), s = Math.sin((k * Math.PI) / 2), P = (z, r) => [c * r, s * r, z];
    bar(f, ...P(17.5, radiusAt(17.5)), ...P(25.2, 8.4), 0.2, 0.2, SOOT); bar(f, ...P(25.2, 8.4), ...P(32.7, 8.3), 0.2, 0.2, SOOT); bar(f, ...P(32.7, 8.3), ...P(33.4, 4.2), 0.18, 0.18, SOOT);
    for (const z of [22, 26, 30.4]) bar(f, ...P(z, radiusAt(z)), ...P(z, z < 24 ? 6.9 : 8.4), 0.17, 0.17, SOOT);
  }
  // Винт: две лопасти и кок
  p.add(latheZ([[0.16, 0], [0.16, 0.12], [0.1, 0.3], [0.01, 0.36]], 12), I4, ALU, 0);
  for (const s of [-1, 1]) for (let i = 0; i < 6; i++) p.box(0.34 - Math.abs(i - 2) * 0.035, 0.38, 0.06, 0, s * (0.22 + i * 0.36), 0, WOOD, s * (0.85 - i * 0.12), 0, 0, 0.02);
  return (GEO[team] = { skin: skin.build(), body: b.build(), frame: f.build(), prop: p.build() });
}

// ---------- Материал оболочки ----------
// uBurn: x — сколько метров прошёл огонь, y — откуда, z — повреждения 0..1, w — время
const SKIN_PARS = `#include <common>
  uniform vec4 uBurn; uniform vec3 uBand; uniform vec3 uMarkA; uniform vec3 uMarkB; uniform vec3 uBelly; uniform float uSide;`;
const SKIN_FS = `#include <alphatest_fragment>
  {
    vec3 pw = fwidth(vTpPos); float px = max(pw.x, max(pw.y, pw.z)) + 1e-4, z = vTpPos.z, ar = length(vTpPos.xy) + 1e-3, a01 = atan(vTpPos.y, vTpPos.x + 1e-5) / 6.2831853 + 0.5;
    float onHull = step(0.7, dot(normalize(vTpN.xy + 1e-4), vTpPos.xy / ar));
    vec4 sn = texture2D(uNoise, vec2(z * 0.043, vTpPos.y * 0.012));
    // Сквозь ткань проступают шпангоуты и продольные балки, между ними она чуть провисает
    float fz = (0.5 - abs(fract(z / 5.2) - 0.5)) * 5.2, fa = (0.5 - abs(fract(a01 * 20.0) - 0.5)) * 0.31415927 * ar;
    float ln = max(1.0 - smoothstep(0.06, 0.06 + px, fz), 0.55 * (1.0 - smoothstep(0.035, 0.035 + px, fa))) * clamp(0.2 / px, 0.0, 1.0);
    float cell = fract(sin(dot(vec2(floor(z / 5.2), floor(a01 * 20.0)), vec2(12.9, 78.2))) * 43758.5);
    vec3 c = diffuseColor.rgb;
    c *= mix(uBelly, vec3(1.0), smoothstep(-4.0, 1.5, vTpPos.y + (sn.r - 0.5) * 3.0)) * (0.93 + 0.13 * cell) * (0.88 + 0.12 * smoothstep(0.0, 1.4, fz) * smoothstep(0.0, 0.8, fa));
    c = mix(c, uBand * (0.75 + 0.4 * sn.g), 1.0 - smoothstep(1.2 - px, 1.2 + px, abs(z - 12.2)));
    // Знак на бортах: ромб в круге или два шеврона
    vec2 e = vec2(z + 4.0, vTpPos.y - 0.4) / 3.7; float ep = px / 3.7 + 0.004;
    float A = mix(1.0 - smoothstep(1.0 - ep, 1.0 + ep, length(e)), 1.0 - smoothstep(1.0 - ep, 1.0 + ep, max(abs(e.x), abs(e.y))), uSide);
    float ch = e.y - 0.68 * (1.0 - abs(e.x) / 0.8), B0 = 1.0 - smoothstep(1.0 - ep * 1.6, 1.0 + ep * 1.6, abs(e.x) / 0.56 + abs(e.y) / 0.78);
    float B1 = (1.0 - smoothstep(-ep, ep, min(abs(ch + 0.63), abs(ch - 0.11)) - 0.17)) * (1.0 - smoothstep(0.8 - ep, 0.8 + ep, abs(e.x)));
    c = mix(c, mix(uMarkA, uMarkB, mix(B0, B1, uSide)) * (0.8 + 0.3 * sn.g), A);
    c *= 1.0 - 0.42 * ln;
    diffuseColor.rgb = mix(diffuseColor.rgb, c, onHull) * (0.84 + 0.32 * sn.g);
    // Прогары и фронт огня: край тлеет, ткань рядом обуглена, дальше — дыра, в которую виден каркас
    vec2 q = mix(vec2(z, vTpPos.x + vTpPos.y) * 0.05, vec2(z * 0.04, a01 * 2.0), onHull);
    float n = texture2D(uNoise, q).r * 0.62 + texture2D(uNoise, q * 5.0).g * 0.38;
    float k1 = (n - mix(1.05, 0.64, uBurn.z)) * 13.0, k2 = uBurn.x - abs(z - uBurn.y) + (n - 0.5) * 17.0, k = max(k1, k2);
    if (k > 0.0) discard;
    float fl = 0.7 + 0.3 * sin(uBurn.w * 13.0 + n * 60.0 + z);
    diffuseColor.rgb *= mix(vec3(1.0), vec3(0.09, 0.07, 0.06), smoothstep(-3.4, -0.5, k));
    totalEmissiveRadiance += vec3(4.6, 1.2, 0.14) * fl * pow(smoothstep(-2.2, 0.0, k2), 2.0) + vec3(1.1, 0.2, 0.02) * fl * smoothstep(0.6, 1.0, uBurn.z) * smoothstep(0.5, 0.72, sn.b) * pow(smoothstep(-1.1, 0.0, k1), 2.0);
  }`;
function skinMat(gfx, team, burn) {
  const m = gfx.triplanar('fabric', { local: true, scale: 1.3, roughness: 0.6, strength: 0.3, env: 1.5, bump: 0.3, unique: true }), base = m.onBeforeCompile, key = m.customProgramCacheKey;
  const L = LIVERY[team], c = (h) => ({ value: new THREE.Color(h) });
  const U = { uBurn: { value: burn }, uBand: c(TEAMS[team].banner), uMarkA: c(L.mark[0]), uMarkB: c(L.mark[1]), uBelly: c(team ? 0x8a8d92 : 0xb0a48c), uSide: { value: team } };
  m.side = THREE.DoubleSide; m.shadowSide = THREE.BackSide; // в тени — тот же шейдер, что у остальных моделей
  m.onBeforeCompile = (sh, r) => {
    base(sh, r); Object.assign(sh.uniforms, U);
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', SKIN_PARS).replace('#include <alphatest_fragment>', SKIN_FS);
  };
  m.customProgramCacheKey = () => 'ship' + key();
  return m;
}

// ---------- Прожектор ----------
const BEAM = new THREE.CylinderGeometry(0.03, 1, 1, 28, 1, true); BEAM.translate(0, -0.5, 0);
const beamMat = () => new THREE.ShaderMaterial({
  uniforms: { uK: { value: 1 } }, transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
  vertexShader: 'varying float vK; varying vec3 vN; varying vec3 vV; void main() { vK = -position.y; vec4 p = modelViewMatrix * vec4(position, 1.0); vN = normalMatrix * normal; vV = -p.xyz; gl_Position = projectionMatrix * p; }',
  fragmentShader: `uniform float uK; varying float vK; varying vec3 vN; varying vec3 vV;
    void main() { float e = abs(dot(normalize(vN), normalize(vV))); gl_FragColor = vec4(vec3(0.8, 0.88, 1.0) * uK * pow(e, 1.7) * (1.0 - 0.8 * vK) * 0.075, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    }`,
});
// Пятно на земле: умножает то, что под ним, — видны сама трава и камни, а не белый круг
const SPOT_R = 7.5, SPOT_N = 24, SPOT_K = 5;
function spotGeo() {
  const pos = [], idx = [];
  for (let k = 0; k <= SPOT_K; k++) for (let i = 0; i < SPOT_N; i++) { const a = (i / SPOT_N) * TAU, r = (k / SPOT_K) * 1.25; pos.push(Math.cos(a) * r, 0, Math.sin(a) * r); }
  for (let k = 0; k < SPOT_K; k++) for (let i = 0; i < SPOT_N; i++) { const a = k * SPOT_N + i, b = k * SPOT_N + (i + 1) % SPOT_N; idx.push(a, b, a + SPOT_N, b, b + SPOT_N, a + SPOT_N); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx);
  return g;
}
const spotMat = () => new THREE.ShaderMaterial({
  uniforms: { uK: { value: 1 } }, transparent: true, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8,
  blending: THREE.CustomBlending, blendSrc: THREE.DstColorFactor, blendDst: THREE.OneFactor,
  vertexShader: 'varying float vR; void main() { vR = length(position.xz); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
  fragmentShader: 'uniform float uK; varying float vR; void main() { gl_FragColor = vec4(vec3(0.92, 0.97, 1.0) * uK * 3.2 * (1.0 - smoothstep(0.72, 1.12, vR)), 1.0); }',
});

// Модели обеих сторон собираются вместе с картой и ждут за кадром: в бою ни шейдеры, ни геометрия не строятся
export class AirshipModel {
  constructor(scene, gfx, team, night) {
    const G = shipGeo(team), metal = gfx.triplanar('fabric', { local: true, scale: 3.2, roughness: 0.6, strength: 0.4, env: 0.8, bump: 0.4, key: 'plane' });
    this.burn = new THREE.Vector4(-99, 0, 0, 0);
    this.root = new THREE.Group(); this.root.rotation.order = 'YXZ';
    const add = (geo, mat, shadow = true) => { const m = new THREE.Mesh(geo, mat); m.castShadow = shadow; m.receiveShadow = true; this.root.add(m); return m; };
    this.skin = add(G.skin, skinMat(gfx, team, this.burn)); this.body = add(G.body, metal); this.frame = add(G.frame, metal);
    this.props = CARS.map(([x, y, z]) => {
      const m = add(G.prop, metal, false), d = new THREE.Mesh(DISC, DISC_MAT);
      m.position.set(x, y, z + 2.15); d.position.set(x, y, z + 2.2); d.scale.setScalar(1.65); d.layers.set(LAYER_NO_GBUFFER); this.root.add(d);
      return m;
    });
    scene.add(this.root);
    if (night) {
      this.beam = new THREE.Mesh(BEAM, beamMat()); this.spot = new THREE.Mesh(spotGeo(), spotMat());
      for (const m of [this.beam, this.spot]) { m.layers.set(LAYER_NO_GBUFFER); m.frustumCulled = false; m.renderOrder = 3; m.visible = false; scene.add(m); }
    }
    this.hide();
  }
  hide() { this.root.visible = false; if (this.beam) this.beam.visible = this.spot.visible = false; }
  show() {
    this.burn.set(-99, 0, 0, 0);
    this.root.visible = this.skin.visible = this.body.visible = true; this.frame.visible = false; this.frame.scale.set(1, 1, 1);
    for (const o of this.root.children) if (o !== this.frame) o.visible = true;
  }
  // На заставке медленно плывёт над полем в правой части кадра, где его не закрывает меню
  cruise(cam, t, dt) {
    if (!this.root.visible) this.show();
    const l = Math.hypot(cam.x, cam.z) || 1, fx = -cam.x / l, fz = -cam.z / l, k = 90 + 12 * Math.sin(t * 0.06), d = 128, r = this.root;
    r.position.set(cam.x + fx * d - fz * k, 84 + Math.sin(t * 0.4) * 1.2, cam.z + fz * d + fx * k); r.rotation.set(Math.sin(t * 0.3) * 0.015, Math.atan2(-fx, -fz) + 1.05 + 0.15 * Math.sin(t * 0.05), 0.03);
    for (const p of this.props) p.rotation.z += dt * 21;
  }
}

// ---------- Машина ----------
const HP = 5200, SPEED = 8.5, MG = { dmg: 13, range: 160, cd: 0.14 };
const GUNS = [[0, -10.4, -19], [7.9, -6.4, -5.2], [-7.9, -6.4, -5.2]], TOP = [0, 9.2, -21.6]; // рубка, борта; верхний пулемёт бьёт по самолётам

export class Airship {
  constructor(game, team) {
    this.game = game; this.team = team;
    this.kind = 'airship';
    this.maxHp = this.hp = HP;
    this.alive = true; this.crashing = false;
    const hq = game.world.def.hq[team];
    this.pos = new THREE.Vector3(hq.x + rand(-40, 40), 95, hq.z + (team === 0 ? 40 : -40));
    this.yaw = hq.yaw; this.pitch = 0; this.roll = 0; this.turnV = 0;
    this.t = rand(0, 9); this.hitZ = 0;
    this.bombCd = 0; this.gunCd = [0, 0, 0]; this.topCd = 0; this.puffT = 0; this.humT = 0;
    this.M = game.ships[team]; this.M.show();
    this.sync(0);
  }
  // Точка корпуса в мире
  at(x, y, z, out) { return out.set(x, y, z).applyMatrix4(this.M.root.matrixWorld); }
  ground(x, z) { const w = this.game.world; return Math.abs(x) < HALF && Math.abs(z) < HALF ? w.height(x, z) : w.baseHeight(x, z); }
  sync(dt) {
    const M = this.M, r = M.root;
    r.position.copy(this.pos); r.rotation.set(this.pitch, this.yaw, this.roll); r.updateMatrixWorld(true);
    M.burn.w = this.t; M.burn.z = this.crashing ? 1 : smoothstep(0.12, 1, 1 - this.hp / this.maxHp);
    M.frame.visible = this.crashing || M.burn.z > 0.08;
    if (!this.crashing) for (const p of M.props) p.rotation.z += dt * 21;
  }
  update(dt) {
    this.t += dt;
    if (this.crashing) { this.fall(dt); return; }
    const g = this.game, T = this.fly(dt);
    this.bombs(dt, T); this.guns(dt);
    if (this.M.beam) this.search(dt);
    // Из прогаров тянется дым, у сильно побитой машины внутри уже горит
    const hurt = 1 - this.hp / this.maxHp;
    if (hurt > 0.3 && (this.puffT += dt * (hurt > 0.65 ? 11 : 5)) > 1) {
      this.puffT = 0;
      const z = rand(-20, 20), a = rand(0.3, 2.8), r = radiusAt(z); this.at(Math.cos(a) * r, Math.sin(a) * r, z, _v);
      g.effects.smokePuff(_v.x, _v.y, _v.z, 2.4, true); if (hurt > 0.65) g.effects.fire(_v.x, _v.y, _v.z, 1.8);
    }
    if ((this.humT -= dt) <= 0) { this.humT = 0.12; g.audio.drone(this.team, g.state === 'end' ? 0 : 1, this.pos.x, this.pos.y - 7, this.pos.z); }
    this.sync(dt);
  }
  fly(dt) {
    const g = this.game, w = g.world, p = this.pos;
    // Цель — чужой флаг (или центр)
    let best = null, bd = Infinity;
    for (const f of g.activeFlags) {
      if (f.owner === this.team) continue;
      const d = Math.hypot(f.x - p.x, f.z - p.z) + (f.owner === -1 ? 60 : 0);
      if (d < bd) { bd = d; best = f; }
    }
    const dx = (best ? best.x : 0) - p.x, dz = (best ? best.z : 0) - p.z, dist = Math.hypot(dx, dz), turn = dist < 35 ? 0.05 : 0.16;
    const v = clamp(angleDiff(this.yaw, Math.atan2(-dx, -dz)), -turn, turn);
    this.turnV += (v - this.turnV) * Math.min(1, dt * 0.8);
    this.yaw += this.turnV * dt;
    p.x = clamp(p.x - Math.sin(this.yaw) * SPEED * dt, -PLAY - 20, PLAY + 20); p.z = clamp(p.z - Math.cos(this.yaw) * SPEED * dt, -PLAY - 20, PLAY + 20);
    p.y = lerp(p.y, Math.max(85, w.height(p.x, p.z) + 75), dt * 0.3) + Math.sin(this.t * 0.5) * 0.35 * dt;
    this.pitch = Math.sin(this.t * 0.31) * 0.018; this.roll = this.turnV * 0.5 + Math.sin(this.t * 0.43) * 0.012;
    return best && dist < 26;
  }
  bombs(dt, over) {
    this.bombCd -= dt;
    if (!over || this.bombCd > 0) return;
    this.bombCd = 0.55;
    this.at(rand(-1, 1), -R0 - 2, rand(-5, 6), _v);
    this.game.combat.spawnBomb(this, _v.x, _v.y, _v.z);
  }
  shoot(from, tx, ty, tz, spread) {
    const g = this.game, sp = spread * DEG;
    _d.set(tx - from.x, ty - from.y, tz - from.z).normalize();
    _d.x += rand(-sp, sp); _d.y += rand(-sp, sp); _d.z += rand(-sp, sp); _d.normalize();
    g.combat.mgShot(null, this, from, _d, MG.dmg, MG.range);
    g.effects.muzzle(from.x, from.y, from.z, _d.x, _d.y, _d.z, false);
    g.audio.shot('aa', from.x, from.y, from.z, false);
  }
  guns(dt) {
    const g = this.game, w = g.world;
    for (let i = 0; i < 3; i++) {
      if ((this.gunCd[i] -= dt) > 0) continue;
      this.gunCd[i] = MG.cd;
      const o = this.at(...GUNS[i], _v);
      let tgt = null, td = 115;
      for (const s of g.soldiers) {
        if (s.team === this.team || s.state !== 'alive' || s.crew) continue;
        const d = Math.hypot(s.pos.x - o.x, s.pos.y - o.y, s.pos.z - o.z);
        if (d < td) { td = d; tgt = s; }
      }
      if (!tgt) this.gunCd[i] = 0.6;
      else if (!w.los(o.x, o.y, o.z, tgt.pos.x, tgt.pos.y + 1.2, tgt.pos.z)) this.gunCd[i] = 0.5;
      else this.shoot(o, tgt.pos.x, tgt.pos.y + 1.1, tgt.pos.z, 3.2);
    }
    if ((this.topCd -= dt) > 0) return;
    this.topCd = 0.7;
    const o = this.at(...TOP, _v), foe = g.aircraft.find((v) => v.team !== this.team && v.alive && v.flying && v.pos.y > this.pos.y - 14 && v.pos.distanceTo(o) < 130);
    if (foe) { this.topCd = MG.cd; this.shoot(o, foe.pos.x + foe.vel.x * 0.2, foe.pos.y, foe.pos.z + foe.vel.z * 0.2, 2.6); }
  }
  // Ночью луч бродит по земле под машиной и цепляется за врага; кого осветил — того видит вся сторона
  search(dt) {
    const g = this.game, M = this.M, S = this.lamp || (this.lamp = { x: this.pos.x, z: this.pos.z, a: rand(0, TAU), foe: null, t: 0, n: 0 });
    const o = this.at(0, -10.6, -13.5, _v);
    if ((S.t -= dt) <= 0) {
      S.t = 0.8; S.foe = null;
      let bd = 62;
      for (const s of g.soldiers) {
        if (s.team === this.team || s.state !== 'alive' || s.inside) continue;
        const d = Math.hypot(s.pos.x - o.x, s.pos.z - o.z) + Math.hypot(s.pos.x - S.x, s.pos.z - S.z) * 0.6;
        if (d < bd && g.world.los(o.x, o.y, o.z, s.pos.x, s.pos.y + 1.4, s.pos.z)) { bd = d; S.foe = s; }
      }
    }
    S.a += dt * 0.5;
    const F = S.foe, tx = F ? F.pos.x : o.x - Math.sin(this.yaw) * 22 + Math.cos(S.a) * 30, tz = F ? F.pos.z : o.z - Math.cos(this.yaw) * 22 + Math.sin(S.a * 1.3) * 30;
    const dx = tx - S.x, dz = tz - S.z, dd = Math.hypot(dx, dz), st = Math.min(dd, dt * 13 * Math.min(1, dd / 5 + 0.1));
    if (dd > 0.01) { S.x += (dx / dd) * st; S.z += (dz / dd) * st; }
    const gy = this.ground(S.x, S.z), len = Math.hypot(S.x - o.x, gy - o.y, S.z - o.z);
    _d.set(S.x - o.x, gy - o.y, S.z - o.z).divideScalar(len);
    M.beam.visible = M.spot.visible = true;
    // Без постобработки кадр уже сжат по яркости: тот же луч там светил бы вдвое сильнее
    M.beam.material.uniforms.uK.value = g.post ? 1 : 0.5; M.spot.material.uniforms.uK.value = g.post ? 1 : 0.22;
    M.beam.position.copy(o); M.beam.quaternion.setFromUnitVectors(DOWN, _d); M.beam.scale.set(SPOT_R, len, SPOT_R);
    // Пятно ложится по рельефу
    M.spot.position.set(S.x, 0, S.z); M.spot.scale.set(SPOT_R, 1, SPOT_R);
    if (S.n++ % 2 === 0) { const P = M.spot.geometry.attributes.position; for (let i = 0; i < P.count; i++) P.setY(i, this.ground(S.x + P.getX(i) * SPOT_R, S.z + P.getZ(i) * SPOT_R) + 0.1); P.needsUpdate = true; }
    g.effects.spot = { x: S.x - _d.x * 5, y: gy + 5, z: S.z - _d.z * 5 };
    for (const s of g.soldiers) if (s.team !== this.team && s.state === 'alive' && (s.pos.x - S.x) ** 2 + (s.pos.z - S.z) ** 2 < 44 && !s.inside) {
      if (s.isPlayer && s.spottedUntil < g.time && g.time - (this.warnT || -99) > 20 && g.world.los(o.x, o.y, o.z, s.pos.x, s.pos.y + 1.4, s.pos.z)) { this.warnT = g.time; g.hud.announce('Вас осветил прожектор!', false); }
      s.spottedUntil = Math.max(s.spottedUntil, g.time + 1.2);
    }
  }
  // Десант: прыжок из-под киля то с левого, то с правого борта, купол раскрывается сразу
  drop(s) {
    this.side = -(this.side || 1); this.at(this.side * 2, -R0 - 4.5, rand(-3, 12), _v);
    const x = _v.x, y = _v.y, z = _v.z;
    s.spawn(x, z, this.yaw);
    s.pos.y = y; s.vel.set(-Math.sin(this.yaw) * SPEED, -4, -Math.cos(this.yaw) * SPEED); s.pitch = s.isPlayer && !s.bot ? -0.5 : 0;
    s.onGround = false; s.chute = 0.01;
  }
  rayHit(ox, oy, oz, dx, dy, dz, maxT) {
    // Эллипсоид вдоль курса
    const c = Math.cos(this.yaw), s = Math.sin(this.yaw), A = 7.8, B = 7.8, C = LEN + 1;
    const rx = ox - this.pos.x, ry = oy - this.pos.y, rz = oz - this.pos.z;
    const lx = (rx * c - rz * s) / A, ly = ry / B, lz = (rx * s + rz * c) / C;
    let ldx = (dx * c - dz * s) / A, ldy = dy / B, ldz = (dx * s + dz * c) / C;
    const L = Math.hypot(ldx, ldy, ldz);
    ldx /= L; ldy /= L; ldz /= L;
    const t = raySphere(lx, ly, lz, ldx, ldy, ldz, 0, 0, 0, 1);
    if (t < 0 || t / L > maxT) return -1;
    this.hitZ = (lz + ldz * t) * C;
    return t / L;
  }
  damage(amount, attacker) {
    if (this.crashing) return;
    const g = this.game;
    amount = Math.min(amount, this.hp);
    this.hp -= amount;
    if (attacker && attacker.isPlayer) g.hud.hitMarker(false, false, true);
    if (attacker && attacker.team !== this.team) g.addScore(attacker, Math.max(1, Math.round(amount / 25)), null);
    if (this.hp > 0) return;
    this.crashing = true; this.killer = attacker;
    this.fallT = 0; this.vy = 0; this.speed = SPEED; this.boomT = 0.9; this.flameT = 0; this.setT = -1;
    this.M.burn.x = -3; this.M.burn.y = clamp(this.hitZ, -20, 22);
    if (this.M.beam) this.M.beam.visible = this.M.spot.visible = false;
    g.effects.spot = null; g.audio.drone(this.team, 0);
    if (attacker && attacker.team !== this.team) { g.addScore(attacker, 800, 'Дирижабль сбит'); attacker.stats.veh++; g.hud.killfeed(attacker, 'at', { name: 'Дирижабль ' + TEAMS[this.team].adj, team: this.team }, false); }
    g.hud.announce(this.team === g.player.team ? 'Наш дирижабль сбит!' : 'Вражеский дирижабль сбит!', this.team !== g.player.team);
    this.at(0, 2, this.M.burn.y, _v);
    g.audio.explosion(_v.x, _v.y, _v.z, 2); g.effects.airburst(_v.x, _v.y, _v.z); g.effects.explosion(_v.x, _v.y, _v.z, 2.6);
  }
  // Огонь бежит по оболочке от места попадания, прогоревший конец теряет подъёмную силу и тянет машину вниз
  fall(dt) {
    const g = this.game, F = g.effects, M = this.M, p = this.pos, B = M.burn;
    if (this.setT >= 0) { this.settle(dt); return; }
    const t = (this.fallT += dt);
    B.x += dt * (2.7 + t * 0.95);
    this.vy = Math.min(15, this.vy + dt * (t < 1.2 ? 0.9 : 2.7));
    this.speed = Math.max(2.5, this.speed - dt * 0.9);
    p.y -= this.vy * dt; p.x -= Math.sin(this.yaw) * this.speed * dt; p.z -= Math.cos(this.yaw) * this.speed * dt;
    const end = clamp(B.y / 16 || 0.4, -1, 1);
    this.pitch += (end * 0.36 - this.pitch) * Math.min(1, dt * 0.32); this.roll += (0.14 - this.roll) * dt * 0.25; this.yaw += dt * 0.03;
    for (const q of M.props) q.rotation.z += dt * 21 * Math.max(0, 1 - t / 5);
    this.flames(dt, 1);
    if ((this.boomT -= dt) <= 0) {
      this.boomT = rand(0.7, 1.5); this.at(rand(-4, 4), rand(-3, 6), clamp(B.y + rand(-1, 1) * B.x, -26, 26), _v);
      F.airburst(_v.x, _v.y, _v.z); g.audio.explosion(_v.x, _v.y, _v.z, 0.9);
    }
    this.sync(dt);
    // Коснулась земли любым концом
    for (const z of [-27, -14, 0, 14, 27]) { this.at(0, 0, z, _v); if (_v.y - radiusAt(z) * 0.7 < this.ground(_v.x, _v.z)) { this.land(); break; } }
  }
  // Языки пламени идут по кромке огня, над ними — столб чёрного дыма, вниз сыплются горящие лоскуты
  flames(dt, k) {
    const g = this.game, F = g.effects, B = this.M.burn, R = Math.max(1.5, B.x + 3);
    this.flameT += dt * 120 * k * F.k;
    while (this.flameT > 1) {
      this.flameT -= 1;
      const s = Math.random() < 0.5 ? -1 : 1, back = Math.random() ** 2 * Math.min(R, 16), z = clamp(B.y + s * (R - back), -LEN + 2, LEN - 3), a = rand(-0.5, Math.PI + 0.5), r = radiusAt(z);
      this.at(Math.cos(a) * r, Math.sin(a) * r, z, _v);
      F.fire(_v.x, _v.y, _v.z, rand(3.4, 7), false);
      if (Math.random() < 0.2) F.smokePuff(_v.x, _v.y + 4, _v.z, rand(4, 7), true);
      if (Math.random() < 0.1) F.ember(_v.x, _v.y, _v.z);
    }
    this.at(0, 0, clamp(B.y, -14, 14), _v);
    F.flash(_v.x, _v.y, _v.z, 900 * k, 150, 0.3, 0xff8436, 0);
  }
  land() {
    const w = this.game.world, p = this.pos;
    this.setT = 0; this.boomN = 0;
    const a = this.at(0, 0, -22, _v), ha = this.ground(a.x, a.z), b = this.at(0, 0, 22, _w), hb = this.ground(b.x, b.z);
    this.from = { y: p.y, pitch: this.pitch, roll: this.roll };
    this.to = { y: Math.min((ha + hb) / 2, this.ground(p.x, p.z) + 1) + R0 * 0.4, pitch: Math.atan2(ha - hb, 44), roll: 0.09 };
    this.M.body.visible = false; for (const o of this.M.props) o.visible = false;
    for (const o of this.M.root.children) if (o.material === DISC_MAT) o.visible = false;
    // Деревья под корпусом ломаются в обе стороны
    const c = Math.cos(this.yaw), s = Math.sin(this.yaw), hit = [];
    for (let z = -28; z <= 28; z += 7) {
      const q = this.at(0, 0, z, _v), r = radiusAt(z) * 0.95, qx = q.x, qz = q.z;
      w.forNear(qx, qz, r + 2, (o) => { const k = (o.x - qx) * c - (o.z - qz) * s; if (o.tree && !o.tree.fallen && Math.abs(k) < r) hit.push([o.tree, k < 0 ? -1 : 1]); });
    }
    for (const [t, k] of hit) w.fellTree(t, c * k, -s * k);
    const d = this.game.camera.position.distanceTo(p); if (d < 160) this.game.shake(1 - d / 160);
  }
  // Удар: остов проседает и сминается, вдоль корпуса рвётся всё, что ещё могло рваться
  settle(dt) {
    const g = this.game, M = this.M, p = this.pos, t = (this.setT += dt), k = 1 - (1 - Math.min(1, t / 1.5)) ** 2;
    p.y = lerp(this.from.y, this.to.y, k); this.pitch = lerp(this.from.pitch, this.to.pitch, k); this.roll = lerp(this.from.roll, this.to.roll, k);
    M.frame.scale.y = lerp(1, 0.7, k); M.burn.x += dt * 34;
    while (this.boomN < 6 && t > this.boomN * 0.24) {
      const z = [18, -4, 8, -16, 24, -24][this.boomN++];
      this.at(rand(-2, 2), 0, z, _v);
      const x = clamp(_v.x, -PLAY, PLAY), zz = clamp(_v.z, -PLAY, PLAY);
      g.combat.explode(x, this.ground(x, zz) + 0.8, zz, 9, 170, this.killer, 'airship', 420, 2.1, -1);
    }
    this.flames(dt, 1);
    this.sync(dt);
    if (t < 2.2) return;
    // Остов остаётся лежать и дымить
    this.alive = false; M.skin.visible = false; M.frame.visible = true;
    const E = g.effects;
    for (const [z, rate, size] of [[-13, 2.4, 1.5], [6, 3, 2]]) { this.at(0, 0, z, _v); E.emitters.push({ x: _v.x, y: this.ground(_v.x, _v.z) + 1, z: _v.z, rate, size, tall: true }); }
    E.fires = [...E.fires, ...[[-13, 1.2], [-4, 0.9], [6, 1.5], [15, 1]].map(([z, s]) => { this.at(rand(-2, 2), 0, z, _v); return { x: _v.x, y: this.ground(_v.x, _v.z), z: _v.z, s, t: rand(60, 100) }; })];
  }
}
