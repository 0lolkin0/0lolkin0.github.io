// Самолёты: биплан Антанты и триплан Центральных держав. За штурвалом игрок или бот-лётчик: пулемёты, бомбы,
// выход с парашютом. Управление «нос идёт за взглядом»: пилот показывает, куда лететь, машина сама кренится и доворачивает
import * as THREE from './three.module.min.js';
import { GeoBuilder, clamp, lerp, smoothstep, angleDiff, yawTo, dirFromYawPitch, pbr, lowSeg, DEG, TAU, rand, mend } from './util.js';
import { TEAMS } from './config.js';
import { latheZ, capsule, profile } from './models.js';
import { PLAY, HALF } from './world.js';
import { LAYER_NO_GBUFFER } from './post.js';

const _d = new THREE.Vector3(), _a = new THREE.Vector3(), _m = new THREE.Vector3(), _o = new THREE.Vector3(), _q = new THREE.Quaternion();
const _X = new THREE.Vector3(), _Y = new THREE.Vector3(), _Z = new THREE.Vector3(), _S = new THREE.Vector3(), _B = new THREE.Matrix4(), I4 = new THREE.Matrix4();
const _hit = {}, _t = new THREE.Vector3();

// ---------- Материалы ----------
const ALU = 0x8e9294, STEEL = 0x2e2f31, RUST = 0x5b4334, WOOD = 0x7a5531, TYRE = 0x25231f, LEATHER = 0x4a3021, GLASS = 0xa9b8bd, BRASS = 0xa98343, DARK = 0x15130f, WIRE = 0x3b3a37;
pbr(ALU, 0.75, 0.42, 1); pbr(STEEL, 0.7, 0.45, 1); pbr(RUST, 0.45, 0.7, 1); pbr(WOOD, 0, 0.38, 2); pbr(LEATHER, 0, 0.55, 4); pbr(GLASS, 0, 0.08, 1); pbr(BRASS, 0.8, 0.35, 1); pbr(WIRE, 0.6, 0.5, 1);
// Полотно под лаком: верх, низ, хвост и полоса
export const LIVERY = [
  { top: 0x6e6b45, top2: 0x6a6641, under: 0xb9ad86, cowl: ALU, tail: 0xd9d0b4, band: 0x3e639a, mark: [0xe3dcc4, 0x35598f] },
  { top: 0x7e2d26, top2: 0x782a24, under: 0x9fb0b2, cowl: 0x702723, tail: 0xd8d3c6, band: 0x23211f, mark: [0xe0dccf, 0x23211f] },
];
for (const L of LIVERY) { pbr(L.top, 0, 0.66, 0); pbr(L.top2, 0, 0.66, 0); pbr(L.under, 0, 0.7, 0); }
pbr(0x702723, 0.35, 0.4, 1);

// Корпус по сечениям [z, полуширина, низ, верх, степень]: 2 — овал, 4 — почти короб со скруглениями
export function hull(b, rings, color, seg = 18, jitter = 0) {
  const n = lowSeg(seg), pos = [], idx = [];
  for (const [z, w, lo, hi, p = 2.4] of rings) for (let i = 0; i < n; i++) {
    const a = (i / n) * TAU, c = Math.cos(a), s = Math.sin(a);
    pos.push(w * Math.sign(c) * Math.abs(c) ** (2 / p), (lo + hi) / 2 + (hi - lo) / 2 * Math.sign(s) * Math.abs(s) ** (2 / p), z);
  }
  for (let r = 0; r < rings.length - 1; r++) for (let i = 0; i < n; i++) {
    const a = r * n + i, q = r * n + (i + 1) % n;
    idx.push(a, q, a + n, q, q + n, a + n);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals();
  b.add(g, I4, color, jitter);
}
// Крыло из полос между нервюрами: выпуклый профиль, скруглённые законцовки, лёгкое поперечное V
const FOIL = [[0, 0], [0.025, 0.4], [0.1, 0.78], [0.28, 1], [0.55, 0.82], [0.8, 0.4], [1, 0]], BELLY = [[0, 0], [0.05, -0.2], [0.3, -0.12], [0.7, 0.02], [1, 0]];
const SPAN = [0, 0.13, 0.26, 0.39, 0.52, 0.65, 0.78, 0.87, 0.93, 0.975, 1];
function wing(b, o, L) {
  const half = o.span / 2, st = [];
  for (let i = -SPAN.length + 1; i < SPAN.length; i++) {
    const u = SPAN[Math.abs(i)], x = u * half * Math.sign(i), k = Math.max(0, (u - 0.87) / 0.13), r = 1 - Math.sqrt(Math.max(0, 1 - k * k));
    const cut = o.cut && Math.abs(x) < o.cut[0] ? o.cut[1] * (1 - (Math.abs(x) / o.cut[0]) ** 2) : 0;
    st.push({ x, y: o.y + Math.abs(x) * (o.dih || 0), z: o.z + o.chord * 0.3 * r, c: o.chord * (1 - 0.7 * r) - cut, t: o.thick * (1 - r * 0.7), n: -Math.sign(i) * (o.dih || 0) });
  }
  for (const [P, up] of [[FOIL, 1], [BELLY, -1]]) for (let i = 0; i < st.length - 1; i++) {
    const pos = [], nor = [], idx = [], m = P.length;
    for (const s of [st[i], st[i + 1]]) for (let j = 0; j < m; j++) {
      const a = P[Math.max(0, j - 1)], e = P[Math.min(m - 1, j + 1)], dz = (e[0] - a[0]) * s.c, dy = (e[1] - a[1]) * s.t, l = Math.hypot(dz, dy) || 1;
      pos.push(s.x, s.y + P[j][1] * s.t, s.z + P[j][0] * s.c); nor.push(s.n * up, dz / l * up, -dy / l * up);
    }
    for (let j = 0; j < m - 1; j++) { if (up > 0) idx.push(j, j + 1, j + m, j + m, j + 1, j + m + 1); else idx.push(j, j + m, j + 1, j + m, j + m + 1, j + 1); }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)); g.setIndex(idx); g.normalizeNormals();
    b.add(g, I4, up > 0 ? (o.top || (i % 2 ? L.top : L.top2)) : o.top || L.under, 0.05);
  }
}
// Стойка или расчалка между точками; w — толщина, d — ширина вдоль полёта
const ROD = new THREE.CylinderGeometry(0.5, 0.5, 1, 7, 1);
export function bar(b, ax, ay, az, bx, by, bz, w, d, color) {
  _Y.set(bx - ax, by - ay, bz - az);
  const len = _Y.length(); _Y.divideScalar(len);
  _Z.set(0, 0, 1); if (Math.abs(_Y.z) > 0.97) _Z.set(0, 1, 0);
  _Z.addScaledVector(_Y, -_Y.dot(_Z)).normalize(); _X.crossVectors(_Y, _Z);
  _B.makeBasis(_X, _Y, _Z).scale(_S.set(w, len, d)).setPosition((ax + bx) / 2, (ay + by) / 2, (az + bz) / 2);
  b.add(ROD, _B, color, 0.03);
}
// Опознавательный знак: у Антанты ромб в круге, у Центральных держав два шеврона. n — куда смотрит
export function mark(b, L, team, x, y, z, r, face) {
  const M = GeoBuilder.mat(x, y, z, face === 'up' ? -Math.PI / 2 : face === 'down' ? Math.PI / 2 : 0, face === 'left' ? -Math.PI / 2 : face === 'right' ? Math.PI / 2 : 0, 0).clone();
  const put = (pts, color, dz) => {
    const s = new THREE.Shape(); pts.forEach(([a, c], i) => (i ? s.lineTo(a * r, c * r) : s.moveTo(a * r, c * r)));
    const g = new THREE.ShapeGeometry(s); g.translate(0, 0, dz); b.add(g, M, color, 0);
  };
  const ring = (k) => Array.from({ length: 22 }, (_, i) => [Math.cos(i / 22 * TAU) * k, Math.sin(i / 22 * TAU) * k]);
  if (team === 0) { put(ring(1), L.mark[0], 0); put([[0, 0.78], [-0.56, 0], [0, -0.78], [0.56, 0]], L.mark[1], 0.004); return; }
  put([[-1, -1], [1, -1], [1, 1], [-1, 1]], L.mark[0], 0);
  for (const q of [-0.62, 0.12]) put([[-0.8, q - 0.18], [0, q + 0.5], [0.8, q - 0.18], [0.8, q + 0.16], [0, q + 0.84], [-0.8, q + 0.16]].reverse(), L.mark[1], 0.004);
}
function wheels(b, L, y, z) {
  for (const s of [-1, 1]) {
    bar(b, s * 0.38, -0.46, z - 0.4, s * 0.7, y, z, 0.045, 0.09, WOOD); bar(b, s * 0.38, -0.46, z + 0.55, s * 0.7, y, z, 0.045, 0.09, WOOD);
    b.add(new THREE.TorusGeometry(0.3, 0.055, 7, lowSeg(20)), GeoBuilder.mat(s * 0.86, y, z, 0, Math.PI / 2, 0).clone(), TYRE, 0);
    b.cyl(0.275, 0.275, 0.07, 18, s * 0.86, y, z, L.top, 0, 0, Math.PI / 2, 0.02);
    b.cyl(0.05, 0.05, 0.12, 8, s * 0.88, y, z, STEEL, 0, 0, Math.PI / 2, 0.02);
  }
  bar(b, -0.95, y, z, 0.95, y, z, 0.05, 0.05, STEEL);
}
function guns(b, y, z) {
  for (const s of [-1, 1]) {
    b.add(latheZ([[0.045, 0], [0.045, 0.62], [0.03, 0.66], [0.018, 0.68], [0.018, 0.8], [0.026, 0.82], [0.026, 0.88], [0.008, 0.885]], 10), GeoBuilder.mat(s * 0.15, y, z).clone(), STEEL, 0.02);
    b.box(0.075, 0.11, 0.34, s * 0.15, y - 0.01, z + 0.16, STEEL, 0, 0, 0, 0.03);
    b.box(0.1, 0.1, 0.16, s * 0.25, y - 0.06, z + 0.14, BRASS, 0, 0, 0, 0.03);
  }
}
function cockpit(b, y, z, L) {
  b.sphere(1, 0, y - 0.03, z, DARK, 0.27, 0.07, 0.36, 2, 0);
  b.add(new THREE.TorusGeometry(0.3, 0.038, 7, lowSeg(20)), GeoBuilder.mat(0, y, z, Math.PI / 2, 0, 0, 0.92, 1.22, 1).clone(), LEATHER, 0);
  b.box(0.36, 0.17, 0.012, 0, y + 0.13, z - 0.42, GLASS, 0, -0.5, 0, 0);
  for (const s of [-1, 1]) b.box(0.014, 0.18, 0.02, s * 0.18, y + 0.13, z - 0.42, STEEL, 0, -0.5, 0, 0);
  hull(b, [[z + 0.36, 0.17, y - 0.14, y + 0.16, 2], [z + 0.46, 0.17, y - 0.16, y + 0.17, 2], [z + 0.95, 0.08, y - 0.2, y + 0.03, 2], [z + 1.3, 0.02, y - 0.2, y - 0.09, 2]], L.top, 10);
}

function biplane(b, L) {
  // Капот с радиатором и выхлопными трубами, дальше фюзеляж в полотне
  hull(b, [[-2.6, 0.02, -0.02, 0.02, 2], [-2.6, 0.31, -0.36, 0.3, 2], [-2.62, 0.4, -0.45, 0.39, 2], [-2.52, 0.47, -0.52, 0.46, 2.1], [-2.1, 0.5, -0.56, 0.51, 2.3], [-1.3, 0.49, -0.57, 0.57, 2.6]], L.cowl, 22);
  b.cyl(0.32, 0.32, 0.02, 20, 0, -0.03, -2.61, DARK, Math.PI / 2, 0, 0, 0);
  for (let i = -3; i <= 3; i++) b.box(0.025, 0.56 * Math.cos(i * 0.42), 0.03, i * 0.085, -0.03, -2.62, ALU, 0, 0, 0, 0.02);
  for (const s of [-1, 1]) {
    capsule(b, s * 0.47, 0.2, -2.15, s * 0.55, 0.12, -1.7, 0.055, RUST, 8); capsule(b, s * 0.55, 0.12, -1.7, s * 0.53, 0.02, 0.35, 0.055, RUST, 8);
    for (let i = 0; i < 6; i++) b.box(0.012, 0.13, 0.05, s * 0.497, -0.2, -2.1 + i * 0.12, DARK, 0, 0, 0, 0);
  }
  hull(b, [[-1.3, 0.49, -0.57, 0.57, 2.6], [-0.6, 0.47, -0.56, 0.61, 2.8], [0.2, 0.44, -0.51, 0.62, 2.8], [1.0, 0.36, -0.4, 0.58, 2.7], [2.2, 0.2, -0.13, 0.47, 2.5], [3.3, 0.05, 0.1, 0.36, 2.2], [3.42, 0.01, 0.2, 0.3, 2]], L.top, 20);
  hull(b, [[1.55, 0.293, -0.294, 0.536, 2.6], [1.85, 0.253, -0.227, 0.508, 2.6]], L.mark[0], 20); hull(b, [[1.62, 0.29, -0.285, 0.535, 2.6], [1.78, 0.268, -0.247, 0.52, 2.6]], L.band, 20);
  cockpit(b, 0.6, 0.35, L);
  guns(b, 0.68, -0.55);
  // Крылья, стойки и расчалки
  wing(b, { span: 7.4, chord: 1.25, y: -0.44, z: -1.2, dih: 0.045, thick: 0.1 }, L);
  wing(b, { span: 8.4, chord: 1.36, y: 1.24, z: -1.72, dih: 0.02, thick: 0.1, cut: [0.62, 0.3] }, L);
  for (const s of [-1, 1]) {
    for (const [z0, z1] of [[-0.98, -1.48], [-0.25, -0.72]]) { bar(b, s * 2.65, -0.26, z0, s * 2.75, 1.31, z1, 0.05, 0.12, WOOD); bar(b, s * 0.38, 0.5, z0 - 0.2, s * 0.62, 1.27, z1, 0.04, 0.09, WOOD); }
    bar(b, s * 0.46, -0.42, -0.95, s * 2.74, 1.28, -1.46, 0.011, 0.011, WIRE); bar(b, s * 0.62, 1.26, -1.46, s * 2.65, -0.28, -0.96, 0.011, 0.011, WIRE);
    bar(b, s * 0.46, -0.42, -0.25, s * 2.74, 1.28, -0.74, 0.011, 0.011, WIRE); bar(b, s * 2.65, -0.26, -0.98, s * 2.75, 1.3, -0.72, 0.011, 0.011, WIRE);
    bar(b, s * 0.42, 0.42, 0.2, s * 0.35, 0.4, 2.7, 0.009, 0.009, WIRE);
    mark(b, L, 0, s * 3.2, 1.414, -1.1, 0.46, 'up'); mark(b, L, 0, s * 2.95, -0.33, -0.62, 0.44, 'down');
  }
  // Хвост
  wing(b, { span: 2.7, chord: 1.0, y: 0.36, z: 2.42, thick: 0.05 }, L);
  b.add(profile([[-2.5, 0.38], [-2.95, 0.86], [-3.22, 1.12], [-3.24, 0.2]], 0.05, 0.01), I4, L.top, 0.03);
  b.add(profile([[-3.25, 1.14], [-3.5, 1.16], [-3.72, 1.0], [-3.78, 0.6], [-3.62, 0.16], [-3.25, 0.08]], 0.05, 0.01), I4, L.tail, 0.02);
  b.add(profile([[-3.25, 1.145], [-3.42, 1.16], [-3.42, 0.115], [-3.25, 0.075]], 0.056, 0.01), I4, L.band, 0.02);
  wheels(b, L, -1.12, -1.2);
  bar(b, 0, 0.1, 3.0, 0, -0.22, 3.34, 0.04, 0.06, WOOD);
}

function triplane(b, L) {
  // Круглый капот ротативного мотора: в проёме видны цилиндры
  b.add(latheZ([[0.24, 2.18], [0.41, 2.22], [0.49, 2.12], [0.53, 1.95], [0.535, 1.45]], 26), GeoBuilder.mat(0, -0.02, 0).clone(), L.cowl, 0.02);
  b.cyl(0.46, 0.46, 0.02, 20, 0, -0.02, -1.9, DARK, Math.PI / 2, 0, 0, 0);
  for (let i = 0; i < 9; i++) { const a = i / 9 * TAU; bar(b, Math.cos(a) * 0.1, Math.sin(a) * 0.1 - 0.02, -2.02, Math.cos(a) * 0.4, Math.sin(a) * 0.4 - 0.02, -2.02, 0.12, 0.13, ALU); }
  b.cyl(0.13, 0.13, 0.2, 12, 0, -0.02, -2.08, STEEL, Math.PI / 2, 0, 0, 0.02);
  hull(b, [[-1.5, 0.5, -0.54, 0.49, 2.1], [-0.8, 0.46, -0.55, 0.52, 2.9], [0.1, 0.42, -0.52, 0.52, 3.2], [1.0, 0.33, -0.4, 0.45, 3.2], [2.0, 0.18, -0.17, 0.33, 2.8], [2.9, 0.045, 0.02, 0.24, 2.2], [3.0, 0.01, 0.1, 0.18, 2]], L.top, 20);
  hull(b, [[1.45, 0.272, -0.3, 0.407, 3], [1.7, 0.236, -0.243, 0.38, 3]], L.mark[0], 20);
  cockpit(b, 0.5, 0.42, L);
  guns(b, 0.62, -0.45);
  wing(b, { span: 7.2, chord: 1.02, y: 1.34, z: -1.5, thick: 0.13 }, L);
  wing(b, { span: 6.3, chord: 1.0, y: 0.38, z: -1.22, thick: 0.12 }, L);
  wing(b, { span: 5.7, chord: 1.0, y: -0.56, z: -0.98, thick: 0.12 }, L);
  for (const s of [-1, 1]) {
    bar(b, s * 2.3, -0.5, -0.55, s * 2.32, 0.42, -0.78, 0.045, 0.2, WOOD); bar(b, s * 2.32, 0.46, -0.78, s * 2.35, 1.36, -1.05, 0.045, 0.2, WOOD);
    for (const z of [-1.3, -0.72]) bar(b, s * 0.36, 0.46, z + 0.1, s * 0.52, 1.36, z, 0.04, 0.08, WOOD);
    bar(b, s * 0.52, 1.35, -1.25, s * 0.34, 0.48, -0.7, 0.01, 0.01, WIRE);
    mark(b, L, 1, s * 2.85, 1.476, -1.02, 0.4, 'up'); mark(b, L, 1, s * 2.3, -0.578, -0.5, 0.36, 'down');
    b.box(0.05, 0.03, 0.3, s * 2.7, -0.64, -0.6, WOOD, 0, 0, 0, 0.03);
    bar(b, s * 0.4, 0.3, 0.3, s * 0.3, 0.3, 2.2, 0.009, 0.009, WIRE);
  }
  wing(b, { span: 2.5, chord: 0.95, y: 0.24, z: 2.0, thick: 0.05 }, L);
  // Руль-запятая
  b.add(profile([[-2.72, 0.2], [-2.7, 0.6], [-2.85, 0.92], [-3.1, 1.06], [-3.38, 0.98], [-3.54, 0.7], [-3.5, 0.38], [-3.3, 0.14], [-3.0, 0.08]], 0.05, 0.01), I4, L.tail, 0.02);
  for (const s of [-1, 1]) mark(b, L, 1, s * 0.031, 0.56, 3.12, 0.24, s > 0 ? 'right' : 'left');
  wheels(b, L, -1.14, -1.02);
  bar(b, 0, 0.05, 2.6, 0, -0.26, 2.96, 0.04, 0.06, WOOD);
}
const GEO = {};
// Планёр, винт, лётчик и бомба — отдельные модели; строятся один раз на всю игру
export function planeGeo(team) {
  if (GEO[team]) return GEO[team];
  const L = LIVERY[team], b = new GeoBuilder(), p = new GeoBuilder(), h = new GeoBuilder(), k = new GeoBuilder();
  (team ? triplane : biplane)(b, L);
  p.add(latheZ([[0.13, 0], [0.13, 0.06], [0.1, 0.14], [0.05, 0.2], [0.005, 0.22]], 14), I4, team ? L.band : ALU, 0);
  for (const s of [-1, 1]) for (let i = 0; i < 5; i++) { const y = 0.16 + i * 0.24; p.add(ROD, GeoBuilder.mat(0, s * (y + 0.06), -0.05, 0, s * (0.9 - i * 0.16), 0, 0.19 - Math.abs(i - 2) * 0.022, 0.26, 0.04).clone(), WOOD, 0.02); }
  // Лётчик: кожаный шлем, очки, шарф
  h.sphere(0.13, 0, 0.29, 0.02, LEATHER, 0.95, 1.05, 1.08, 2, 0); h.sphere(0.112, 0, 0.27, -0.035, 0xb98a6c, 0.88, 1.02, 0.9, 2, 0);
  for (const s of [-1, 1]) { h.cyl(0.036, 0.036, 0.03, 12, s * 0.045, 0.3, -0.13, BRASS, Math.PI / 2); h.cyl(0.028, 0.028, 0.034, 12, s * 0.045, 0.3, -0.131, GLASS, Math.PI / 2, 0, 0, 0); h.sphere(0.05, s * 0.12, 0.27, 0.02, LEATHER, 0.5, 1.1, 1, 1, 0); }
  h.box(0.24, 0.02, 0.02, 0, 0.3, -0.1, STEEL, 0, 0, 0, 0);
  capsule(h, -0.13, 0.06, 0.04, 0.13, 0.06, 0.04, 0.12, LEATHER, 10); h.cyl(0.085, 0.1, 0.09, 12, 0, 0.16, 0.01, 0xd8d2c0);
  h.box(0.09, 0.02, 0.5, 0.05, 0.17, 0.36, 0xd8d2c0, 0.12, 0.1, 0.2, 0.02);
  k.add(latheZ([[0.005, 0.32], [0.06, 0.28], [0.1, 0.16], [0.1, -0.08], [0.05, -0.26], [0.03, -0.3]], 10), I4, 0x44463d, 0.02);
  for (const a of [0, Math.PI / 2]) k.box(0.24, 0.012, 0.14, 0, 0, 0.27, 0x44463d, 0, 0, a, 0.02);
  return (GEO[team] = { body: b.build(), prop: p.build(), pilot: h.build(), bomb: k.build() });
}
const NOSE = [[0, -0.03, -2.62], [0, -0.02, -2.2]], SEAT = [[0, 0.62, 0.38], [0, 0.52, 0.46]];

export const PLANES = [
  { name: 'Биплан', cruise: 30, min: 21, max: 41, turn: 1.12, pitchR: 1.0, hp: 520, boxes: [[0, 0, 0.3, 0.55, 0.65, 3.0], [0, 0.4, -0.9, 4.0, 0.95, 0.72]] },
  { name: 'Триплан', cruise: 28, min: 19, max: 37, turn: 1.34, pitchR: 1.18, hp: 460, boxes: [[0, 0, 0.3, 0.52, 0.6, 2.7], [0, 0.4, -0.75, 3.4, 1.05, 0.75]] },
].map((c) => ({ air: true, short: 'САМОЛЁТ', inside: 'Вы в самолёте: взгляд задаёт курс', gone: 'Самолёт сбит', radius: 4, hitY: 0, cam: [9.4, 2.5], respawn: 40, score: 400, mg: { dmg: 17, cd: 0.075, range: 330 }, belt: 100, beltT: 3.2, bombs: 3, bombT: 9, ...c }));
export const BOMB = { radius: 6.8, dmg: 135, direct: 330, vehicle: 150 };
const REST = 1.11, REST_PITCH = 0.26, TAKEOFF = 3.4, CEIL = 128, EDGE = 190;

// Полоса для разбега у своего штаба: ровная, свободная и смотрит на фронт
function runway(game, team) {
  const w = game.world, hq = w.def.hq[team], side = Math.sign(hq.z), ts = w.def.tankSpawn[team];
  let best = null, bs = Infinity;
  for (let x = -112; x <= 112; x += 4) for (const z0 of [137, 132, 127, 122]) {
    let bad = Math.abs(x) * 0.02 + (Math.hypot(x - ts.x, z0 - Math.abs(ts.z)) < 12 ? 9 : 0) + (Math.hypot(x - hq.x, z0 - Math.abs(hq.z)) < 11 ? 9 : 0);
    const h0 = w.height(x, z0 * side);
    for (let d = -3; d <= 40 && bad < bs; d += 3.6) for (const q of [-3.6, 0, 3.6]) {
      const z = (z0 - d) * side, h = w.height(x + q, z);
      if (w.blockedAt(x + q, z, h, 1.6)) bad += d < 6 ? 8 : d < 26 ? 2.4 : 0.8;
      bad += Math.min(3, Math.abs(h - h0) * (d < 6 ? 1.6 : 0.16));
    }
    if (bad < bs) { bs = bad; best = { x, z: z0 * side, yaw: hq.yaw }; }
  }
  return best;
}

export class Plane {
  constructor(game, team) {
    this.game = game; this.team = team;
    this.kind = 'plane'; this.type = 'plane'; this.wname = 'plane';
    const cfg = (this.cfg = PLANES[team]), G = planeGeo(team);
    this.maxHp = cfg.hp;
    this.mat = game.gfx.triplanar('fabric', { local: true, scale: 3.2, roughness: 0.6, strength: 0.4, env: 0.8, bump: 0.4, unique: true });
    this.root = new THREE.Group(); this.root.rotation.order = 'YXZ';
    const add = (geo, at, parent = this.root) => { const m = new THREE.Mesh(geo, this.mat); m.position.set(...at); m.castShadow = true; m.receiveShadow = true; parent.add(m); return m; };
    add(G.body, [0, 0, 0]);
    this.prop = add(G.prop, NOSE[team]); this.pilot = add(G.pilot, SEAT[team]);
    // Размытый круг винта на оборотах
    this.disc = new THREE.Mesh(DISC, DISC_MAT);
    this.disc.position.set(NOSE[team][0], NOSE[team][1], NOSE[team][2] - 0.05); this.disc.layers.set(LAYER_NO_GBUFFER);
    this.root.add(this.disc);
    this.racks = [-0.55, 0.55, 0].map((x) => add(G.bomb, [x * 1.5, team ? -0.74 : -0.62, -0.55]));
    game.scene.add(this.root);
    this.pos = new THREE.Vector3(); this.vel = new THREE.Vector3();
    this.input = { throttle: 0, steer: 0, aimYaw: 0, aimPitch: 0, fire: false, bomb: false, fix: false };
    this.strip = runway(game, team);
    this.emitter = null;
    this.respawn();
  }
  respawn() {
    const w = this.game.world, s = this.strip;
    this.pos.set(s.x, w.height(s.x, s.z) + REST, s.z);
    this.yaw = s.yaw; this.pitch = REST_PITCH; this.roll = 0; this.speed = 0; this.yawV = 0; this.pitchV = 0;
    this.vel.set(0, 0, 0);
    this.hp = this.maxHp; this.alive = true; this.flying = false; this.falling = false; this.back = false;
    this.driver = null; this.takeoffT = 0; this.respawnT = 0; this.rpm = 0;
    this.belt = this.cfg.belt; this.beltT = 0; this.mgCd = 0; this.bombs = this.cfg.bombs; this.bombT = 0; this.bombCd = 0; this.bombHeld = false;
    this.lastHit = -99; this.hitAt = -99; this.fixing = false; this.lastFoe = null; this.spottedUntil = 0; this.lastDriverExit = -99; this.side = 1;
    this.mat.color.setHex(0xffffff);
    this.root.visible = true; this.pilot.visible = false;
    this.setEmitter(0);
    this.sync(0);
  }
  smoke() { const k = this.hp / this.maxHp, l = k < 0.3 ? 15 : k < 0.6 ? 6 : 0; if (l !== this.smokeL) this.setEmitter(l); }
  setEmitter(level) {
    const E = this.game.effects.emitters;
    this.smokeL = level;
    if (this.emitter && !level) { E.splice(E.indexOf(this.emitter), 1); this.emitter = null; }
    if (level) { if (!this.emitter) E.push((this.emitter = { x: this.pos.x, y: this.pos.y, z: this.pos.z, rate: level, size: 0.8 })); this.emitter.rate = level; }
  }
  // Интерфейс цели и машины — тот же, что у танков
  get state() { return this.alive && this.flying ? 'alive' : 'dead'; }
  get aimY() { return this.pos.y; }
  get moving() { return true; }
  get turretYaw() { return this.yaw; }
  bulletDmg(w) { return w ? (w.vehicleDmg ? Math.min(130, w.vehicleDmg) : 8) : 10; }
  // Высота земли, в том числе за краем карты
  ground(x, z) { const w = this.game.world; return Math.abs(x) < HALF && Math.abs(z) < HALF ? w.height(x, z) : w.baseHeight(x, z); }
  get agl() { return this.pos.y - this.ground(this.pos.x, this.pos.z); }

  takeOver(s) {
    if (!this.alive) return false;
    const d = this.driver;
    if (d === s) return true;
    if (d) {
      if (!d.bot || d.isPlayer) return false;
      this.handover = true; this.exit(); this.handover = false;
      d.bot.path = null; d.bot.goal = null; d.bot.fly = null;
    }
    return this.enter(s);
  }
  enter(s) {
    if (!this.alive || this.driver) return false;
    this.driver = s; s.vehicle = this;
    s.reloadT = 0; s.adsT = 0; s.chute = 0;
    this.input.aimYaw = this.yaw; this.input.aimPitch = this.flying ? this.pitch : 0.2;
    if (!this.flying) { this.flying = true; this.takeoffT = TAKEOFF; this.speed = 0; }
    this.pilot.visible = true;
    if (s.bot) s.bot.fly = null;
    return true;
  }
  // На земле лётчик просто выходит, в воздухе — прыгает с парашютом, а брошенная машина падает
  exit() {
    const s = this.driver;
    if (!s) return;
    const g = this.game, w = g.world, I = this.input;
    this.driver = null; s.vehicle = null; this.pilot.visible = false;
    this.lastDriverExit = g.time;
    I.throttle = 0; I.steer = 0; I.fire = false; I.bomb = false;
    const rx = Math.cos(this.yaw), rz = -Math.sin(this.yaw);
    s.yaw = this.yaw; s.pitch = 0;
    if (this.agl < 4) {
      const x = clamp(this.pos.x + rx * 2.2, -PLAY, PLAY), z = clamp(this.pos.z + rz * 2.2, -PLAY, PLAY);
      s.pos.set(x, w.groundAt(x, z, w.height(x, z) + 1), z); s.vel.set(0, 0, 0);
      if (this.alive && !this.handover) { const hp = this.hp; this.respawn(); this.hp = hp; this.lastDriverExit = g.time; }
      return;
    }
    s.pos.set(this.pos.x + rx * 1.4, this.pos.y + 1.4, this.pos.z + rz * 1.4);
    s.vel.set(this.vel.x * 0.4 + rx * 4, 4.5, this.vel.z * 0.4 + rz * 4);
    s.onGround = false; s.chute = 0.01;
    if (this.alive && !this.handover) { this.alive = false; this.foe = null; this.wreck(); }
  }
  update(dt) {
    const g = this.game;
    if (!this.alive) {
      if (this.falling) { this.fall(dt); return; }
      this.respawnT -= dt;
      if (this.respawnT <= 0) this.respawn();
      return;
    }
    const cfg = this.cfg, I = this.input;
    if (mend(this, dt, 0.035)) { I.fire = false; I.bomb = false; } // лётчик латает машину на лету, но стрелять в это время не может
    this.mgCd -= dt; this.bombCd -= dt;
    if (this.beltT > 0 && (this.beltT -= dt) <= 0) this.belt = cfg.belt;
    if (this.bombs < cfg.bombs && (this.bombT -= dt) <= 0) { this.bombs++; this.bombT = cfg.bombT; }
    if (!this.flying) { this.sync(dt); return; }
    if (this.takeoffT > 0) this.takeoff(dt); else this.fly(dt);
    if (!this.alive) return;
    this.sync(dt);
    if (this.takeoffT <= 0 && this.driver) {
      if (I.fire && this.beltT <= 0 && this.mgCd <= 0) this.shoot();
      if (I.bomb && !this.bombHeld && this.bombs > 0 && this.bombCd <= 0) this.drop();
      this.bombHeld = I.bomb;
    }
    if (this.emitter) { this.emitter.x = this.pos.x; this.emitter.y = this.pos.y; this.emitter.z = this.pos.z; }
    if (this.hp < this.maxHp * 0.3 && Math.random() < dt * 14) g.effects.fire(this.pos.x, this.pos.y, this.pos.z, 0.6);
    if (this.driver && this.driver.isPlayer) g.audio.engine(0.35 + clamp((this.speed - cfg.min) / (cfg.max - cfg.min), 0, 1) * 0.65, true);
  }
  // Разбег: хвост поднимается, на скорости 20 м/с машина отрывается и круто уходит вверх
  takeoff(dt) {
    this.takeoffT -= dt;
    this.speed = Math.min(this.cfg.cruise, this.speed + 11.5 * dt);
    const v = this.speed, lift = smoothstep(14, 22, v), p = this.pos;
    this.pitch = lerp(lerp(REST_PITCH, 0.04, smoothstep(3, 12, v)), 0.4, lift);
    p.x += -Math.sin(this.yaw) * v * dt; p.z += -Math.cos(this.yaw) * v * dt;
    p.y = Math.max(this.ground(p.x, p.z) + lerp(1.42, REST, smoothstep(0.05, 0.26, this.pitch) * (1 - lift)), p.y + lift * v * 0.4 * dt);
    this.vel.set(-Math.sin(this.yaw) * v, lift * v * 0.4, -Math.cos(this.yaw) * v);
    if (lift < 0.2 && v > 2 && Math.random() < dt * 24) this.game.effects.dust(p.x + rand(-1, 1), p.y - 1.1, p.z + rand(-1, 1), 0.8);
  }
  fly(dt) {
    const g = this.game, w = g.world, cfg = this.cfg, I = this.input, p = this.pos;
    let ay = I.aimYaw, ap = clamp(I.aimPitch, -1.25, 1.1);
    // За краем района машина сама разворачивается к бою
    const far = Math.max(Math.abs(p.x), Math.abs(p.z));
    if (far > EDGE) this.back = true; else if (far < EDGE - 45) this.back = false;
    if (this.back) { ay = yawTo(-p.x, -p.z); ap = clamp((45 - this.agl) * 0.02, -0.3, 0.5); }
    if (p.y > CEIL - 14) ap = Math.min(ap, (CEIL - p.y) * 0.035);
    // Автомат вывода: не даёт врезаться в землю или дом по невнимательности
    const d = dirFromYawPitch(this.yaw, this.pitch, _d), T = 1.15;
    let clr = Infinity;
    for (const t of [0.45, 0.8, T]) clr = Math.min(clr, p.y + d.y * this.speed * t - this.ground(p.x + d.x * this.speed * t, p.z + d.z * this.speed * t) - 4.6);
    if (w.raycast(p.x, p.y, p.z, d.x, d.y, d.z, this.speed * 1.0, _hit) < this.speed * 1.0) clr = Math.min(clr, -4);
    if (clr < 0) ap = Math.max(ap, clamp(0.12 - clr * 0.13, 0, 1));
    // Мотор и земное притяжение: в наборе скорость падает, в пикировании растёт
    const thr = lerp(cfg.min, cfg.max, clamp(0.5 + I.throttle * 0.5, 0, 1));
    this.speed = clamp(this.speed + (clamp((thr - this.speed) * 1.1, -7, 6.5) - Math.sin(this.pitch) * 7) * dt, 14, 52);
    const auth = clamp(this.speed / cfg.cruise, 0.6, 1.12), k = Math.min(1, dt * 4.5);
    this.yawV += (clamp(angleDiff(this.yaw, ay) * 2.8, -cfg.turn, cfg.turn) * auth - this.yawV) * k;
    this.pitchV += (clamp((ap - this.pitch) * 3.2, -cfg.pitchR, cfg.pitchR) * auth - this.pitchV) * k;
    this.yaw += this.yawV * dt; this.pitch = clamp(this.pitch + this.pitchV * dt, -1.3, 1.2);
    this.roll += (clamp(this.yawV * 1.08, -1.25, 1.25) - this.roll) * Math.min(1, dt * 3.6);
    dirFromYawPitch(this.yaw, this.pitch, d);
    const step = this.speed * dt, ox = p.x, oy = p.y, oz = p.z;
    p.addScaledVector(d, step); this.vel.copy(d).multiplyScalar(this.speed);
    // Столкновения: дома и деревья — по лучу перед носом, земля — по высоте, дирижабль и чужой самолёт
    let bump = w.raycast(ox, oy, oz, d.x, d.y, d.z, step + 1.8, _hit) < step + 1.8 || p.y < this.ground(p.x, p.z) + 0.9;
    for (const v of g.vehicles) {
      if (v === this || !v.alive || bump) continue;
      if (v.kind === 'airship' && !v.crashing && v.rayHit(ox, oy, oz, d.x, d.y, d.z, step + 2) >= 0) { v.damage(400, this.driver); bump = true; }
      else if (v.kind === 'plane' && v.flying && v.pos.distanceToSquared(p) < 14) { v.damage(9999, this.driver); bump = true; }
    }
    if (bump) this.destroy(g.time - this.lastHit < 8 ? this.lastFoe : null);
  }
  sync(dt) {
    const r = this.root;
    r.position.copy(this.pos); r.rotation.set(this.pitch, this.yaw, this.roll); r.updateMatrixWorld(true);
    this.rpm += ((this.flying ? 1 : 0) - this.rpm) * Math.min(1, dt * 1.6);
    this.prop.rotation.z += this.rpm * 38 * dt; this.disc.visible = this.rpm > 0.35;
    this.racks.forEach((m, i) => (m.visible = i < this.bombs));
  }
  // Пока нос смотрит почти туда же, куда лётчик, пули идут точно в перекрестие
  shoot() {
    const g = this.game, cfg = this.cfg, I = this.input;
    this.mgCd = cfg.mg.cd; this.side = -this.side;
    dirFromYawPitch(this.yaw, this.pitch, _d); dirFromYawPitch(I.aimYaw, I.aimPitch, _a);
    if (_a.dot(_d) > Math.cos(8 * DEG)) _d.copy(_a);
    const m = _m.set(this.side * 0.15, this.team ? 0.62 : 0.68, -1.5).applyMatrix4(this.root.matrixWorld), sp = 0.75 * DEG;
    _d.x += rand(-sp, sp); _d.y += rand(-sp, sp); _d.z += rand(-sp, sp); _d.normalize();
    g.combat.mgShot(this.driver, this, m, _d, cfg.mg.dmg, cfg.mg.range);
    g.audio.shot('mg', m.x, m.y, m.z, this.driver.isPlayer);
    if (--this.belt <= 0) this.beltT = cfg.beltT;
    if (this.driver) this.driver.spottedUntil = Math.max(this.driver.spottedUntil, g.time + 3);
  }
  drop() {
    const g = this.game;
    if (this.bombs === this.cfg.bombs) this.bombT = this.cfg.bombT;
    this.bombs--; this.bombCd = 0.35;
    const pos = new THREE.Vector3(0, -1.1, -0.4).applyMatrix4(this.root.matrixWorld);
    g.combat.addProjectile({ type: 'bomb', spec: BOMB, owner: this.driver, team: this.team, vehicle: this, pos, vel: this.vel.clone().multiplyScalar(0.96), fuse: 20, age: 0 });
    if (this.driver.isPlayer) g.audio.throwSnd();
  }
  // Куда упадёт бомба, если сбросить её сейчас
  impact(out) {
    const v = this.vel;
    let x = this.pos.x, y = this.pos.y - 1.1, z = this.pos.z, vy = v.y * 0.96;
    for (let i = 0; i < 90; i++) {
      x += v.x * 0.0768; z += v.z * 0.0768; vy -= 12 * 0.08; y += vy * 0.08;
      const h = this.ground(x, z);
      if (y <= h) return out.set(x, h, z);
    }
    return null;
  }
  rayHit(ox, oy, oz, dx, dy, dz, maxT) {
    const p = this.pos, tc = (p.x - ox) * dx + (p.y - oy) * dy + (p.z - oz) * dz;
    if (tc < -5 || tc > maxT + 5) return -1;
    const qx = p.x - ox - dx * tc, qy = p.y - oy - dy * tc, qz = p.z - oz - dz * tc;
    if (qx * qx + qy * qy + qz * qz > 22) return -1;
    _q.copy(this.root.quaternion).invert();
    const O = _o.set(ox - p.x, oy - p.y, oz - p.z).applyQuaternion(_q), D = _X.set(dx, dy, dz).applyQuaternion(_q);
    let best = -1;
    for (const [cx, cy, cz, hx, hy, hz] of this.cfg.boxes) {
      let t0 = 0, t1 = maxT;
      for (const [o, v, h] of [[O.x - cx, D.x, hx], [O.y - cy, D.y, hy], [O.z - cz, D.z, hz]]) {
        if (Math.abs(v) < 1e-9) { if (Math.abs(o) > h) t1 = -1; continue; }
        const a = (-h - o) / v, b = (h - o) / v;
        t0 = Math.max(t0, Math.min(a, b)); t1 = Math.min(t1, Math.max(a, b));
      }
      if (t0 <= t1 && (best < 0 || t0 < best)) best = t0;
    }
    return best;
  }
  damage(amount, attacker) {
    if (!this.alive) return;
    const g = this.game;
    if (this.takeoffT > 0 || !this.flying) amount *= 0.35;
    amount = Math.min(amount, this.hp);
    this.hp -= amount; this.hitAt = g.time;
    if (attacker && attacker.team !== this.team) {
      this.lastHit = g.time; this.lastFoe = attacker;
      g.addScore(attacker, Math.round(amount / 10) * 2, null);
      if (attacker.isPlayer) g.hud.hitMarker(false, false, true);
    }
    const d = this.driver;
    if (d && d.isPlayer) { g.onPlayerHurt(0, attacker, 0, 0); g.shake(clamp(amount / 60, 0.12, 0.6)); }
    this.smoke();
    if (this.hp <= 0) this.destroy(attacker);
  }
  destroy(attacker) {
    const g = this.game, cfg = this.cfg, d = this.driver;
    this.alive = false; this.hp = 0; this.foe = attacker;
    g.effects.airburst(this.pos.x, this.pos.y, this.pos.z);
    g.audio.explosion(this.pos.x, this.pos.y, this.pos.z, 1);
    if (d) {
      this.exit(); d.chute = 0;
      g.combat.damage(d, 9999, attacker, attacker ? 'plane' : 'crash', false, 0, 0, true);
      g.combat.finishOff(d, attacker);
    }
    if (attacker && attacker.team !== this.team) {
      g.addScore(attacker, cfg.score, cfg.gone); attacker.stats.veh++;
      g.hud.killfeed(attacker, 'at', { name: cfg.name + ' ' + TEAMS[this.team].adj, team: this.team }, false);
    }
    if (g.player && g.player.team === this.team && g.player !== d) g.hud.announce('Наш самолёт сбит', false);
    this.wreck();
  }
  // Подбитая или брошенная машина валится штопором, оставляя дымный след, и горит на месте падения
  wreck() {
    this.falling = true; this.fallT = 0; this.spin = (Math.random() < 0.5 ? -1 : 1) * rand(1.6, 3);
    this.setEmitter(20);
  }
  fall(dt) {
    const g = this.game, p = this.pos;
    this.fallT += dt;
    this.pitch += (-1.05 - this.pitch) * Math.min(1, dt * 0.9); this.roll += this.spin * dt; this.yaw += this.spin * 0.35 * dt;
    this.speed = Math.min(44, this.speed + 7 * dt);
    const d = dirFromYawPitch(this.yaw, this.pitch, _d), step = this.speed * dt;
    const hit = g.world.raycast(p.x, p.y, p.z, d.x, d.y, d.z, step + 1.5, _hit) < step + 1.5;
    p.addScaledVector(d, step);
    if (Math.random() < dt * 26) g.effects.fire(p.x, p.y, p.z, 1);
    const gy = this.ground(p.x, p.z);
    if (hit || p.y < gy + 1 || this.fallT > 9) {
      p.y = Math.max(p.y, gy + 0.7);
      this.falling = false; this.respawnT = this.cfg.respawn;
      this.mat.color.setHex(0x37332f);
      const own = this.foe && this.foe.team !== this.team ? this.foe : null;
      g.combat.explode(p.x, p.y, p.z, 5, 75, own, 'crash', 70, 1.35, own ? own.team : this.team);
      this.setEmitter(2.5); this.emitter.y = p.y + 1; this.emitter.tall = true; this.rpm = 0;
    }
    if (this.falling && this.emitter) { this.emitter.x = p.x; this.emitter.y = p.y; this.emitter.z = p.z; }
    this.sync(dt);
  }
}

// ---------- Бот-лётчик ----------
// Набрать высоту в стороне → зайти на цель, стрелять и бомбить → отвалить. Вражеский самолёт — цель номер один
export function flyBot(bot, dt) {
  const s = bot.s, g = bot.g, a = s.vehicle, I = a.input;
  const F = bot.fly || (bot.fly = { mode: 'climb', t: 0, think: 0, ey: 0, ep: 0, wx: rand(-60, 60), wz: a.pos.z * 0.35, wh: rand(45, 70), err: 0 });
  F.t += dt; F.think -= dt;
  I.fire = false; I.bomb = false; I.throttle = 0.35;
  if (a.takeoffT > 0) { I.aimYaw = a.yaw; I.aimPitch = 0.35; return; }
  const p = a.pos, agl = a.agl;
  // Машина горит — половина лётчиков прыгает
  if (a.hp < a.maxHp * 0.17 && agl > 14 && !F.brave) { if (Math.random() < 0.5) { a.exit(); bot.path = null; bot.goal = null; return; } F.brave = true; }
  const climb = () => {
    const A = Math.random() * TAU, R = rand(95, 150);
    F.mode = 'climb'; F.t = 0; F.tgt = null; F.wx = Math.sin(A) * R; F.wz = Math.cos(A) * R; F.wh = rand(38, 72);
  };
  if (F.think <= 0) {
    F.think = 0.35;
    F.ey = rand(-1, 1) * g.diff.aimErr * DEG * 0.2; F.ep = rand(-1, 1) * g.diff.aimErr * DEG * 0.13;
    const foe = g.aircraft.find((v) => v.alive && v.flying && v.takeoffT <= 0 && v.team !== a.team);
    if (F.mode !== 'chase' && foe && foe.pos.distanceTo(p) < 230 && agl > 20 && F.t > (F.rest || 0) && (Math.random() < 0.35 || a.lastFoe === foe.driver)) { F.mode = 'chase'; F.t = 0; F.foe = foe; }
    if (F.mode === 'run' && F.tgt && !live(F.tgt)) climb();
  }
  let tx = F.wx, ty = 0, tz = F.wz, attack = false;
  if (F.mode === 'chase') {
    const e = F.foe, D = e.pos.distanceTo(p);
    if (!e.alive || !e.flying || F.t > 16 || D < 16 || agl < 13) { F.rest = rand(3, 7); climb(); return; }
    tx = e.pos.x + e.vel.x * D * 0.0012; ty = e.pos.y + e.vel.y * D * 0.0012; tz = e.pos.z + e.vel.z * D * 0.0012;
    attack = D < 210; I.throttle = D > 90 ? 1 : 0.1;
  } else if (F.mode === 'run' && F.tgt) {
    const o = F.tgt.crew ? F.tgt.vehicle : F.tgt, v = o.vel, D0 = Math.hypot(o.pos.x - p.x, o.pos.z - p.z);
    // Упреждение: пока летят пули или бомба, цель успевает отойти
    const lead = !v ? 0 : F.bomb ? Math.min(2.6, Math.sqrt(Math.max(0, p.y - o.pos.y) / 6)) * clamp(1.6 - D0 / 90, 0, 1) : D0 * 0.0012, t = _t.set(o.pos.x + (v ? v.x : 0) * lead, o.pos.y, o.pos.z + (v ? v.z : 0) * lead), D = Math.hypot(t.x - p.x, t.z - p.z);
    if (D < (F.bomb ? 13 : 34) || agl < 12 || F.t > 12) { climb(); return; }
    tx = t.x; tz = t.z; attack = D < 165;
    // Бомбят с горизонтального полёта над целью, из пулемётов бьют с пологого пикирования
    if (F.bomb) { ty = D < 40 ? p.y : a.ground(t.x, t.z) + 27; I.throttle = 0; } else { ty = D > 175 ? p.y : t.y + 1; I.throttle = D < 120 ? -0.5 : 0.2; }
    const q = a.bombs && a.bombCd <= 0 && a.impact(_o);
    if (q && Math.hypot(q.x - t.x, q.z - t.z) < 6 && !g.soldiers.some((o) => o.team === a.team && o.state === 'alive' && !o.inside && (o.pos.x - q.x) ** 2 + (o.pos.z - q.z) ** 2 < 70)) I.bomb = true;
  } else {
    ty = a.ground(F.wx, F.wz) + F.wh;
    if (Math.hypot(F.wx - p.x, F.wz - p.z) < 32 || F.t > 8) {
      F.tgt = pickTarget(g, a); F.mode = F.tgt ? 'run' : 'climb'; F.t = 0; F.bomb = a.bombs > 1 && Math.random() < 0.6;
      if (!F.tgt) climb();
    }
  }
  const dx = tx - p.x, dy = ty - p.y, dz = tz - p.z, dh = Math.hypot(dx, dz);
  I.aimYaw = yawTo(dx, dz) + (attack ? F.ey : 0); I.aimPitch = clamp(Math.atan2(dy, dh), -0.75, 0.6) + (attack ? F.ep : 0);
  if (attack && a.beltT <= 0 && !(F.mode === 'run' && F.bomb)) {
    dirFromYawPitch(a.yaw, a.pitch, _d);
    const c = (dx * _d.x + dy * _d.y + dz * _d.z) / Math.hypot(dh, dy);
    I.fire = c > Math.cos(5 * DEG) && (F.burst = (F.burst ?? 1.2) - dt) > 0;
    if (F.burst < -0.35) F.burst = rand(0.7, 1.6);
  }
}
const live = (t) => t.state === 'alive';
// Лучшая цель на земле: вражеская техника с экипажем или скопление бойцов, без укрытия над головой и не вплотную к своим
function pickTarget(g, a) {
  let best = null, bs = -Infinity;
  for (const o of g.soldiers) {
    if (o.team === a.team || o.state !== 'alive' || (o.vehicle && o.vehicle.cfg.air) || o.chute > 0) continue;
    const t = o.crew ? o.vehicle.pos : o.pos, D = Math.hypot(t.x - a.pos.x, t.z - a.pos.z);
    if (D < 70 || !g.world.los(t.x, t.y + 2.2, t.z, t.x + (a.pos.x - t.x) * 0.3, t.y + 26, t.z + (a.pos.z - t.z) * 0.3)) continue;
    let n = 0;
    for (const q of g.soldiers) if (q !== o && q.state === 'alive' && !q.crew && (q.pos.x - t.x) ** 2 + (q.pos.z - t.z) ** 2 < 90) n += q.team === a.team ? -1.4 : 1;
    const sc = n + (o.crew ? (o.vehicle.cfg.aa ? 3 : o.inside ? 2.6 : 1.2) : 0) - Math.abs(D - 130) * 0.012 + Math.random() * 1.6;
    if (sc > bs) { bs = sc; best = o; }
  }
  return best;
}

// ---------- Парашюты ----------
function chuteGeo() {
  const b = new GeoBuilder(), G = 14, R = 2.7, H = 1.9, rows = 6;
  for (const inner of [0, 1]) for (let i = 0; i < G; i++) {
    const pos = [], nor = [], idx = [], W = 4;
    for (let r = 0; r <= rows; r++) for (let j = 0; j <= W; j++) {
      const u = j / W, a = (i + u) / G * TAU, e = 0.06 + (r / rows) * (Math.PI / 2 - 0.06), belly = 1 + 0.045 * Math.sin(u * Math.PI) * Math.sin(e), sag = r === rows ? 0.16 * Math.sin(u * Math.PI) : 0;
      const x = Math.sin(e) * Math.cos(a) * R * belly, z = Math.sin(e) * Math.sin(a) * R * belly, y = Math.cos(e) * H + sag, l = Math.hypot(x / R, y / H * 1.3, z / R) || 1, q = inner ? -1 : 1;
      pos.push(x, y, z); nor.push(x / R / l * q, y / H * 1.3 / l * q, z / R / l * q);
    }
    for (let r = 0; r < rows; r++) for (let j = 0; j < W; j++) { const k = r * (W + 1) + j, n = k + W + 1; if (inner) idx.push(k, n, k + 1, k + 1, n, n + 1); else idx.push(k, k + 1, n, k + 1, n + 1, n); }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)); g.setIndex(idx);
    b.add(g, I4, inner ? (i % 2 ? 0xd2cab0 : 0xbfb696) : i % 2 ? 0xd9d2ba : 0xc6bd9d, 0.03);
    if (!inner) bar(b, Math.cos((i + 0.5) / G * TAU) * R * 1.02, 0.02, Math.sin((i + 0.5) / G * TAU) * R * 1.02, 0, -3.02, 0, 0.007, 0.007, 0xb8ae90);
  }
  return b.build();
}
const _E = new THREE.Euler(), _V = new THREE.Vector3(), CAP = 16;
// Круг винта виден только на оборотах — без образца в сцене его шейдер собирался бы посреди боя, на первом взлёте
export const DISC = new THREE.RingGeometry(0.14, 1.36, 36, 1);
export const DISC_MAT = new THREE.MeshBasicMaterial({ color: 0x2c2620, transparent: true, opacity: 0.13, side: THREE.DoubleSide, depthWrite: false });
export class Chutes {
  constructor(scene, gfx) {
    const probe = new THREE.Mesh(DISC, DISC_MAT); probe.visible = false; scene.add(probe);
    this.mesh = new THREE.InstancedMesh(chuteGeo(), gfx.silk(), CAP);
    this.mesh.castShadow = true; this.mesh.frustumCulled = false; this.mesh.count = 0; this.mesh.visible = false; this.mesh.name = 'chutes';
    scene.add(this.mesh);
  }
  update(soldiers, time) {
    let n = 0;
    for (const s of soldiers) {
      if (!(s.chute > 0) || s.onGround || s.state === 'dead' || n >= CAP) continue;
      const k = smoothstep(0.1, 1, s.chute), sway = time * 1.3 + s.id * 2.1, w = lerp(0.18, 1, k) * (1 + Math.sin(sway * 1.7) * 0.02);
      _E.set(Math.sin(sway) * 0.07 - s.vel.z * 0.012, s.yaw, Math.cos(sway * 0.8) * 0.07 + s.vel.x * 0.012);
      // Качается вокруг плеч. У своего купола стропы сходятся над головой, чтобы не лезли в глаза, у чужих — за спиной
      const ky = lerp(1.35, 1, k) * (s.isPlayer ? 1 : 1.2);
      _q.setFromEuler(_E); _V.set(0, 3.66, 0).applyQuaternion(_q); _V.x += s.pos.x; _V.y += s.pos.y + 1.42; _V.z += s.pos.z;
      _B.compose(_V, _q, _S.set(w, ky, w));
      this.mesh.setMatrixAt(n++, _B);
    }
    this.mesh.count = n; this.mesh.visible = n > 0;
    if (n) this.mesh.instanceMatrix.needsUpdate = true;
  }
}
