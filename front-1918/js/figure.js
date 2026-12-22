// Фигура солдата: тело по сечениям, лицо, кисти с пальцами, каски, снаряжение и одежда под театр военных действий.
// Каждая часть строится от своего сустава: плечо, предплечье и бедро смотрят вниз (−Y), голова стоит на верхнем позвонке, лицо к −Z
import * as THREE from './three.module.min.js';
import { GeoBuilder, lowSeg, pbr, clamp, lerp, TAU } from './util.js';
import { TEAMS } from './config.js';
import { GUN, mat, cached, lathe, profile, addWeaponGeo, addSabre, addBolt } from './models.js';

// Скелет: где стоят суставы (в осях туловища, ноль — таз) и какой длины кости. fore — от локтя до середины кулака
export const RIG = { sh: [0.176, 0.495, 0.004], neck: [0, 0.602, 0.006], upper: 0.3, fore: 0.34, thigh: 0.45, shin: 0.47, hipX: 0.1 };

const LEATHER = 0x3d2e20, LEATHER2 = 0x2e2318, BOOT = 0x241c16, SOLE = 0x15110d, BRASS = 0x9a7d43, RUBBER = 0x2b2620;
const WEB = 0x81775a, WEB2 = 0x6b6248, HIDE = 0x5a4836, STEEL = 0x63645c, STEEL2 = 0x46483f, TIN = 0x5a6052, WOOL = 0x3b372f;
const EYE = 0xb9afa0;
pbr(LEATHER2, 0, 0.5, 4); pbr(STEEL, 0.55, 0.48, 3, 0x7a7b73); pbr(STEEL2, 0.5, 0.55, 3, 0x585a52); pbr(EYE, 0, 0.18, 3); pbr(0x0c0c0b, 0, 0.7, 3);
// Лица: кожа, волосы, усы. Одни и те же у обеих сторон
const FACES = [
  { skin: 0xc99a78, shade: 0xb88767, lip: 0xa66a5a, hair: 0x4b3625, iris: 0x4d6070, beard: 0.86 },
  { skin: 0xb88864, shade: 0xa57654, lip: 0x955c4d, hair: 0x2b2119, iris: 0x46341f, beard: 0.8, walrus: true },
  { skin: 0xd2a685, shade: 0xc19070, lip: 0xb07264, hair: 0x7b5835, iris: 0x5a727c, beard: 0.95, thin: true },
];
export const FACE_N = FACES.length;
for (const f of FACES) { pbr(f.skin, 0, 0.55, 3); pbr(f.shade, 0, 0.58, 3); pbr(f.lip, 0, 0.45, 3); pbr(f.hair, 0, 0.6, 3); pbr(f.iris, 0, 0.12, 3); }
const HAND = FACES[0].skin, HAND2 = FACES[0].shade;

// ---------- Сборка ----------
const _B = new THREE.Matrix4(), _U = new THREE.Vector3(0, 1, 0), _D = new THREE.Vector3(), _P = new THREE.Vector3(), _O = new THREE.Vector3(1, 1, 1), _Q = new THREE.Quaternion(), _M = new THREE.Matrix4();
// Сборщик с опорной матрицей: всё, что добавлено, пока base задана, ставится относительно неё
class Fig extends GeoBuilder {
  constructor() { super(); this.base = null; }
  add(geo, m, color, jitter) { return super.add(geo, this.base ? _B.multiplyMatrices(this.base, m) : m, color, jitter); }
  // Тени и грязь прямо в вершинах, начиная с from: fn(x, y, z, nx, ny, nz) → множитель яркости или [r, g, b]
  paint(from, fn) {
    const P = this.pos, N = this.norm, C = this.col;
    for (let i = from * 3; i < P.length; i += 3) {
      const k = fn(P[i], P[i + 1], P[i + 2], N[i], N[i + 1], N[i + 2]);
      if (typeof k === 'number') { C[i] *= k; C[i + 1] *= k; C[i + 2] *= k; } else { C[i] *= k[0]; C[i + 1] *= k[1]; C[i + 2] *= k[2]; }
    }
  }
}
const step = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const bump = (d, s) => Math.exp(-(d * d) / (2 * s * s));
// Сечение: [y, радиус] или [y, полуширина, перёд z, зад z, степень (2 — овал, 4 — скруглённый квадрат), сдвиг x]
const full = (r) => (r.length === 2 ? [r[0], r[1], -r[1], r[1], 2, 0] : [r[0], r[1], r[2] || 0, r[3] || 0, r[4] || 2, r[5] || 0]);
function dense(R, n) {
  if (n < 2) return R;
  const out = [], pole = (r) => r[1] < 1e-4;
  for (let i = 0; i < R.length - 1; i++) {
    const b = R[i], c = R[i + 1], a = i && !pole(R[i - 1]) ? R[i - 1] : b, d = i + 2 < R.length && !pole(R[i + 2]) ? R[i + 2] : c;
    out.push(b);
    if (pole(b) || pole(c)) continue;
    for (let k = 1; k < n; k++) {
      const t = k / n;
      out.push(b.map((v, q) => 0.5 * (2 * v + (c[q] - a[q]) * t + (2 * a[q] - 5 * v + 4 * c[q] - d[q]) * t * t + (3 * v - a[q] - 3 * c[q] + d[q]) * t * t * t)));
    }
  }
  out.push(R[R.length - 1]);
  return out;
}
// Тело по сечениям снизу вверх. fold(a, y, x, z) — добавка к радиусу (складки ткани, черты лица), ang — свои углы вершин
function loft(key, rows, seg, { fold = null, ang = null, sub = 1 } = {}) {
  const low = GeoBuilder.low;
  seg = low ? lowSeg(seg) : ang ? ang.length : seg;
  return cached('f' + key + seg + low + JSON.stringify(rows), () => {
    let R = rows.map(full);
    R = low ? (R.length > 7 ? R.filter((r, i) => i < 2 || i > R.length - 3 || i % 2 === 0) : R) : dense(R, sub);
    const A = ang && !low ? ang : Array.from({ length: seg }, (_, j) => (j / seg) * TAU), pos = [], idx = [], at = [];
    for (const [y, rx, zf, zb, p, cx] of R) {
      at.push(pos.length / 3);
      const cz = (zf + zb) / 2, rz = (zb - zf) / 2;
      if (rx < 1e-4) { pos.push(cx, y, cz); continue; }
      for (const a of A) {
        const c = Math.cos(a), s = Math.sin(a);
        let x = Math.sign(c) * Math.abs(c) ** (2 / p) * rx, z = Math.sign(s) * Math.abs(s) ** (2 / p) * rz;
        if (fold && !low) { const f = fold(a, y, cx + x, cz + z) / (Math.hypot(x, z) || 1); x += x * f; z += z * f; }
        pos.push(cx + x, y, cz + z);
      }
    }
    for (let i = 0; i < R.length - 1; i++) {
      const a = at[i], b = at[i + 1], pa = R[i][1] < 1e-4, pb = R[i + 1][1] < 1e-4;
      if (pa && pb) continue;
      for (let j = 0; j < seg; j++) {
        const k = (j + 1) % seg;
        if (pa) idx.push(a, b + j, b + k);
        else if (pb) idx.push(a + j, b, a + k);
        else idx.push(a + j, b + j, a + k, b + j, b + k, a + k);
      }
    }
    return mesh(pos, idx);
  });
}
function mesh(pos, idx, nor) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  if (nor) g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)); else g.computeVertexNormals();
  return g;
}
// Оболочка произвольной формы: n поясов, точка пояса i под углом a — fn(i, a)
function shell(key, n, seg, fn) {
  seg = lowSeg(seg);
  return cached('s' + key + seg, () => {
    const pos = [], idx = [];
    for (let i = 0; i < n; i++) for (let j = 0; j < seg; j++) pos.push(...fn(i, (j / seg) * TAU));
    for (let i = 0; i < n - 1; i++) for (let j = 0; j < seg; j++) { const k = (j + 1) % seg, a = i * seg, b = a + seg; idx.push(a + j, b + j, a + k, b + j, b + k, a + k); }
    return mesh(pos, idx);
  });
}
// Точка и нормаль на поверхности тела по x и y: спереди или сзади, с отступом out наружу
function surface(rows) {
  const R = rows.map(full);
  const z = (x, y, back) => {
    let i = 0;
    while (i < R.length - 2 && R[i + 1][0] < y) i++;
    const A = R[i], B = R[i + 1], t = clamp((y - A[0]) / (B[0] - A[0]), 0, 1), v = A.map((q, k) => q + (B[k] - q) * t);
    const c = (v[2] + v[3]) / 2, h = (v[3] - v[2]) / 2, q = (1 - Math.min(1, Math.abs(x) / v[1]) ** v[4]) ** (1 / v[4]);
    return back ? c + h * q : c - h * q;
  };
  return (x, y, back = false, out = 0) => {
    const e = 0.006, s = back ? 1 : -1, z0 = z(x, y, back);
    const fx = (z(x + e, y, back) - z(x - e, y, back)) / (2 * e), fy = (z(x, y + e, back) - z(x, y - e, back)) / (2 * e), l = Math.hypot(fx, fy, 1);
    const n = [(-fx * s) / l, (-fy * s) / l, s / l];
    return [x + n[0] * out, y + n[1] * out, z0 + n[2] * out, ...n];
  };
}
// Лента шириной w и толщиной t по точкам [x, y, z, nx, ny, nz]: ремни, планки, клапаны карманов
function ribbon(b, pts, w, t, color, jitter = 0.03) {
  const pos = [], nor = [], idx = [], T = new THREE.Vector3(), N = new THREE.Vector3(), S = new THREE.Vector3(), n = pts.length;
  pts.forEach((p, i) => {
    const a = pts[Math.max(0, i - 1)], c = pts[Math.min(n - 1, i + 1)];
    T.set(c[0] - a[0], c[1] - a[1], c[2] - a[2]).normalize(); N.set(p[3], p[4], p[5]).normalize(); S.crossVectors(T, N).normalize();
    const hw = w / 2, at = (s, h, k) => { pos.push(p[0] + S.x * s * hw + N.x * h, p[1] + S.y * s * hw + N.y * h, p[2] + S.z * s * hw + N.z * h); nor.push(...k); };
    const up = [N.x, N.y, N.z], r = [S.x, S.y, S.z], l = [-S.x, -S.y, -S.z];
    at(-1, t, up); at(1, t, up); at(1, t, r); at(1, -0.004, r); at(-1, -0.004, l); at(-1, t, l);
    if (i < n - 1) { const o = i * 6; for (let k = 0; k < 6; k += 2) idx.push(o + k, o + k + 1, o + k + 6, o + k + 1, o + k + 7, o + k + 6); }
  });
  // Торцы ленты
  for (const [i, d] of [[0, -1], [n - 1, 1]]) {
    const o = i * 6 * 3, v = [0, 1, 3, 4].map((k) => pos.slice(o + k * 3, o + k * 3 + 3)), a = pts[Math.max(0, i - 1)], c = pts[Math.min(n - 1, i + 1)], q = pos.length / 3;
    T.set(c[0] - a[0], c[1] - a[1], c[2] - a[2]).normalize().multiplyScalar(d);
    for (const p of v) { pos.push(...p); nor.push(T.x, T.y, T.z); }
    if (d < 0) idx.push(q, q + 2, q + 1, q, q + 3, q + 2); else idx.push(q, q + 1, q + 2, q, q + 2, q + 3);
  }
  b.add(mesh(pos, idx, nor), _M.identity(), color, jitter);
}
// Кость: сужающаяся трубка со скруглёнными концами между двумя точками
function bone(b, a, c, rA, rB, color, seg = 6, jitter = 0.015) {
  _D.set(c[0] - a[0], c[1] - a[1], c[2] - a[2]);
  const len = _D.length(), g = (v) => +v.toFixed(4);
  _Q.setFromUnitVectors(_U, _D.divideScalar(len || 1));
  const rows = GeoBuilder.low ? [[g(-rA * 0.7), 0], [0, g(rA)], [g(len), g(rB)], [g(len + rB * 0.7), 0]]
    : [[g(-rA), 0], [g(-rA * 0.65), g(rA * 0.76)], [0, g(rA)], [g(len), g(rB)], [g(len + rB * 0.65), g(rB * 0.76)], [g(len + rB), 0]];
  b.add(loft('b', rows, seg), _M.compose(_P.set(a[0], a[1], a[2]), _Q, _O), color, jitter);
}

// ---------- Кисть и рукава ----------
// Кулак вокруг оси хвата: ось — Z через начало координат, запястье сверху (+Y), тыл ладони на стороне side, большой палец у −Z
const WAIST = [[-0.29, 0], [-0.86, 0.04], [-1.3, 0.04], [-2.45, 0.04], [-3.2, 0.0395]];
function fist(b, side, skin, dark, fine) {
  const low = GeoBuilder.low;
  b.add(loft('palm' + side, [[-0.02, 0, 0, 0, 2, 0.035 * side], [-0.014, 0.0125, -0.036, 0.036, 2.6, 0.035 * side], [0, 0.0155, -0.041, 0.04, 2.6, 0.033 * side], [0.02, 0.0165, -0.041, 0.04, 2.5, 0.027 * side],
    [0.042, 0.0175, -0.036, 0.037, 2.4, 0.017 * side], [0.062, 0.019, -0.03, 0.031, 2.2, 0.008 * side], [0.08, 0.0205, -0.026, 0.027, 2, 0.002 * side], [0.104, 0.022, -0.026, 0.027, 2, 0], [0.106, 0, 0, 0, 2, 0]], fine ? 16 : 10), mat(0, 0, 0), skin, 0.01);
  if (low) {
    bone(b, [0.004 * side, -0.036, -0.03], [0.004 * side, -0.036, 0.03], 0.013, 0.012, dark, 5);
    bone(b, [-0.034 * side, -0.01, -0.03], [-0.034 * side, -0.01, 0.028], 0.0115, 0.0105, skin, 5);
    return;
  }
  const at = (deg, r, z) => [Math.cos((deg * Math.PI) / 180) * r * side, Math.sin((deg * Math.PI) / 180) * r, z];
  const len = [0.95, 1.04, 1, 0.84];
  for (let i = 0; i < 4; i++) {
    const z = -0.0285 + i * 0.019, q = len[i], r = 0.0109 - (i === 3 ? 0.0012 : 0), R = 0.0395 + (i === 1 ? 0.001 : 0);
    const K = at(-18, R + 0.001, z), M = at(-18 - 58 * q, R + 0.002, z * 0.98), T = at(-18 - 122 * q, R, z * 0.95), E = at(-18 - 168 * q, R - 0.002, z * 0.93), sg = fine ? 9 : 6;
    bone(b, K, M, r * 1.05, r, skin, sg);
    if (fine) { bone(b, M, T, r, r * 0.92, skin, sg); bone(b, T, E, r * 0.92, r * 0.8, dark, sg); b.sphere(r * 1.14, ...M, dark, 1, 1, 0.9, 1, 0.01); } else bone(b, M, E, r, r * 0.86, i % 2 ? dark : skin, sg);
  }
  const t0 = [0.012 * side, 0.047, -0.03], t1 = [-0.021 * side, 0.022, -0.039], t2 = [-0.037 * side, -0.004, -0.031], t3 = [-0.034 * side, -0.026, -0.022];
  bone(b, t0, t1, 0.0145, 0.0118, skin, fine ? 9 : 6);
  bone(b, t1, t2, 0.0115, 0.0102, skin, fine ? 9 : 6);
  if (fine) { bone(b, t2, t3, 0.0102, 0.0085, dark, 9); }
}
const clothFold = (amp, f, ph) => (a, y) => amp * (Math.sin(y * f + Math.sin(a + ph) * 2.1 + ph) * 0.6 + Math.sin(y * f * 1.7 - Math.cos(a * 2 + ph) * 1.6) * 0.4);
// Предплечье от локтя (начало координат) до кулака на −fore; side: 1 — правая рука, −1 — левая. fine — вид от первого лица
function forearm(b, T, side, fine = false) {
  const base = b.base ? b.base.clone() : new THREE.Matrix4(), seg = fine ? 26 : 13, from = b.vertexCount;
  const skin = T.cold ? WOOL : HAND, dark = T.cold ? 0x35312a : HAND2;
  if (T.hot) {
    b.add(loft('fsk', [[0.045, 0], [0.036, 0.03], [0.01, 0.044], [-0.03, 0.0465], [-0.09, 0.043], [-0.16, 0.034], [-0.22, 0.0275], [-0.262, 0.0262], [-0.28, 0.026], [-0.282, 0]].reverse(), seg, { sub: fine ? 2 : 1 }), mat(0, 0, 0), HAND, 0.01);
    b.add(loft('frl', [[-0.044, 0.044], [-0.054, 0.05], [-0.053, 0.0565], [-0.036, 0.0595], [-0.012, 0.0565], [0.016, 0.053], [0.042, 0.032], [0.05, 0]], seg, { fold: clothFold(0.0022, 90, side), sub: 2 }), mat(0, 0, 0), T.uniform, 0.02);
  } else {
    b.add(loft('fsl' + side, [[-0.226, 0.036], [-0.226, 0.0405], [-0.19, 0.0425], [-0.13, 0.0475], [-0.07, 0.0525], [-0.02, 0.053], [0.018, 0.048], [0.042, 0.03], [0.05, 0]], seg, { fold: clothFold(fine ? 0.003 : 0.0036, 62, side), sub: fine ? 4 : 2 }), mat(0, 0, 0), T.uniform, 0.02);
    b.add(loft('fcf', [[-0.24, 0.03], [-0.262, 0.036], [-0.2635, 0.0415], [-0.26, 0.0432], [-0.226, 0.0434], [-0.222, 0.042], [-0.222, 0.036]], seg), mat(0, 0, 0), T.uniformDark, 0.02);
    if (fine) for (const k of [0, 1]) b.sphere(0.0062, side * 0.0432, -0.235 - k * 0.016, 0.004, BRASS, 0.5, 1, 1, 1, 0);
  }
  // Складки у локтя и край рукава темнее, рукав у запястья в пыли
  if (!b.base) b.paint(from, (x, y) => 1 - 0.12 * bump(y + 0.225, 0.012) - 0.1 * step(-0.02, 0.05, y));
  b.base = base.multiply(mat(0, -RIG.fore, 0));
  fist(b, side, skin, dark, fine);
  b.base = null;
}
export function foreArmGeo(team, side) {
  const b = new Fig();
  forearm(b, TEAMS[team], side);
  return b.build();
}
export function upperArmGeo(team) {
  const b = new Fig(), T = TEAMS[team], fat = T.cold ? 0.005 : 0;
  b.add(loft('ua' + fat, [[-0.346, 0], [-0.338, 0.03], [-0.315, 0.046], [-0.28, 0.0515], [-0.23, 0.0535], [-0.17, 0.0565], [-0.11, 0.061], [-0.05, 0.0655], [0, 0.0665], [0.036, 0.057], [0.058, 0.035], [0.066, 0]].map(([y, r]) => [y, r ? r + fat : 0]), 14,
    { fold: clothFold(0.0036, 48, 0.7), sub: 2 }), mat(0, 0, 0), T.uniform, 0.02);
  // Под мышкой темнее, на сгибе локтя складки
  b.paint(0, (x, y) => 1 - 0.14 * bump(y + 0.3, 0.05) - 0.08 * step(-0.12, -0.02, y) * step(0.05, 0.0, y));
  return b.build();
}

// ---------- Голова ----------
const SKULL = [
  [-0.055, 0.047, -0.03, 0.052], [-0.02, 0.048, -0.034, 0.053], [0.004, 0.051, -0.042, 0.054], [0.012, 0.046, -0.073, 0.055], [0.0215, 0.0465, -0.0855, 0.057], [0.032, 0.052, -0.0905, 0.06],
  [0.043, 0.0575, -0.0925, 0.064], [0.0545, 0.0615, -0.094, 0.07], [0.068, 0.065, -0.0945, 0.076], [0.082, 0.068, -0.0945, 0.082], [0.096, 0.0705, -0.094, 0.087], [0.11, 0.0725, -0.093, 0.0915],
  [0.122, 0.0735, -0.092, 0.094], [0.133, 0.0745, -0.0915, 0.096], [0.144, 0.0755, -0.0935, 0.098], [0.155, 0.0765, -0.0965, 0.099], [0.175, 0.077, -0.0955, 0.1], [0.195, 0.076, -0.091, 0.099],
  [0.215, 0.071, -0.079, 0.093], [0.232, 0.059, -0.059, 0.078], [0.246, 0.038, -0.034, 0.052], [0.253, 0, 0.0, 0.018],
].map((r) => [...r, 2.2]);
// Вершины сгущены к лицу, затылок грубее
const FACE_ANG = (() => { const d = [0, 7, 13.5, 20, 26, 33, 41, 50, 61, 74, 90, 111, 135, 158], q = [...d.map((v) => -90 + v), 90, ...d.slice(1).reverse().map((v) => -90 - v + 360)]; return q.map((v) => (v * Math.PI) / 180); })();
const features = (a, y, x, z) => {
  if (z > 0) return 0;
  const m = Math.abs(x);
  return -0.0078 * bump(m - 0.0315, 0.0125) * bump(y - 0.1335, 0.0105) + 0.0032 * bump(m - 0.03, 0.02) * bump(y - 0.1545, 0.0065) + 0.0036 * bump(m - 0.047, 0.013) * bump(y - 0.104, 0.013)
    - 0.0036 * bump(m - 0.052, 0.012) * bump(y - 0.068, 0.014) + 0.0036 * bump(x, 0.02) * bump(y - 0.055, 0.013) + 0.005 * bump(x, 0.013) * bump(y - 0.0215, 0.009) - 0.003 * bump(x, 0.013) * bump(y - 0.0385, 0.0045);
};
function face(b, f, T) {
  const low = GeoBuilder.low, from = b.vertexCount;
  b.add(loft('head', SKULL, 20, { fold: features, ang: FACE_ANG }), mat(0, 0, 0), f.skin, 0);
  if (!b.base) b.paint(from, (x, y, z) => {
    const fr = step(0.02, -0.05, z), m = Math.abs(x);
    let k = 1 - 0.3 * step(0.15, 0.172, y) - 0.2 * bump(m - 0.031, 0.013) * bump(y - 0.14, 0.012) * fr - 0.28 * step(0.012, -0.01, y) - 0.1 * step(0.03, 0.09, z);
    const chin = fr * step(0.078, 0.05, y) * step(0.0, 0.02, y), red = fr * bump(m - 0.045, 0.016) * bump(y - 0.093, 0.014);
    k *= lerp(1, f.beard, chin);
    return [k * (1 + 0.04 * red), k * (1 - 0.1 * red - 0.02 * chin), k * (1 - 0.1 * red + 0.02 * chin)];
  });
  // Нос
  b.add(loft('nose', [[0.0725, 0, -0.1, -0.09], [0.076, 0.0135, -0.1115, -0.082], [0.083, 0.0155, -0.119, -0.082], [0.091, 0.0128, -0.1205, -0.082], [0.105, 0.009, -0.1135, -0.082], [0.12, 0.0076, -0.1065, -0.08], [0.134, 0.0078, -0.1, -0.08], [0.147, 0.0095, -0.0965, -0.08], [0.153, 0, -0.09, -0.084]], 10), mat(0, 0, 0), f.skin, 0);
  if (low) { b.box(0.07, 0.012, 0.012, 0, 0.137, -0.089, f.hair, 0, 0, 0, 0); return; }
  for (const s of [-1, 1]) {
    // Глаз: белок, радужка со зрачком, веки
    b.sphere(0.0118, s * 0.0315, 0.1335, -0.0752, EYE, 1, 1, 1, 1, 0);
    b.sphere(0.0056, s * 0.0315, 0.1335, -0.0845, f.iris, 1, 1, 0.5, 1, 0);
    b.sphere(0.0028, s * 0.0315, 0.1335, -0.0867, 0x0c0c0b, 1, 1, 0.5, 0, 0);
    b.sphere(0.0131, s * 0.0315, 0.1427, -0.075, f.shade, 1.05, 0.6, 1.03, 1, 0);
    b.sphere(0.0128, s * 0.0315, 0.1235, -0.0752, f.shade, 1.05, 0.42, 1.02, 1, 0);
    bone(b, [s * 0.012, 0.1500, -0.1], [s * 0.034, 0.1552, -0.0945], 0.0038, 0.0034, f.hair, 5, 0);
    bone(b, [s * 0.034, 0.1565, -0.0945], [s * 0.05, 0.1515, -0.0815], 0.0032, 0.0018, f.hair, 5, 0);
    // Губы
    bone(b, [0, 0.0563, -0.1], [s * 0.0195, 0.0535, -0.0935], 0.0033, 0.0014, f.lip, 5, 0);
    bone(b, [0, 0.0495, -0.099], [s * 0.017, 0.0518, -0.0935], 0.0039, 0.0015, f.lip, 5, 0);
    if (f.walrus) { bone(b, [s * 0.002, 0.0655, -0.1065], [s * 0.018, 0.0605, -0.102], 0.0058, 0.005, f.hair, 6, 0); bone(b, [s * 0.018, 0.0605, -0.102], [s * 0.029, 0.0475, -0.09], 0.005, 0.002, f.hair, 6, 0); }
    if (f.thin) { bone(b, [s * 0.002, 0.0655, -0.1045], [s * 0.017, 0.0625, -0.1], 0.0032, 0.0028, f.hair, 5, 0); bone(b, [s * 0.017, 0.0625, -0.1], [s * 0.03, 0.0665, -0.089], 0.0028, 0.001, f.hair, 5, 0); }
    // Ухо
    b.sphere(0.021, s * 0.0755, 0.117, 0.012, f.shade, 0.34, 1.32, 0.86, 1, 0);
    b.sphere(0.012, s * 0.0815, 0.117, 0.01, f.skin, 0.3, 1.35, 0.8, 0, 0);
  }
  b.box(0.034, 0.0013, 0.004, 0, 0.0533, -0.0985, 0x4a2a24, 0, 0, 0, 0);
  // Стрижка: виски и затылок. На морозе вместо неё вязаный подшлемник
  const wool = T && T.cold, W = wool ? 0.009 : 0.0045;
  b.add(loft('hair' + wool, SKULL.filter((r, i) => (wool ? i > 0 : i > 4) && (i % 2 || i > 14)), 18, { fold: (a, y) => { const s = Math.sin(a), e = wool ? step(-0.62, -0.42, s) : step(lerp(0.05, -0.5, step(0.1, 0.16, y)), 0.42, s) * step(0.03, 0.06, y + step(0.3, 1, s) * 0.03); return lerp(-0.014, W, e); } }), mat(0, 0, 0), wool ? 0x575048 : f.hair, 0.02);
}
export function faceGeo(v) {
  const b = new Fig();
  face(b, FACES[v], TEAMS[0]);
  return b.build();
}
// Глубокая каска с козырьком: край спереди выше, к вискам и затылку опускается
const DEEP = (i, a) => {
  const c = Math.cos(a), s = Math.sin(a), wf = Math.max(0, -s) ** 1.6, wb = Math.max(0, s) ** 1.4, z0 = 0.004;
  const ry = 0.098 + wf * 0.055 - wb * 0.026, jy = 0.142 + wf * 0.029 - wb * 0.004, Rx = 0.124, Rz = 0.15, dx = 0.108, dz = s < 0 ? 0.117 : 0.127;
  const mix = (k, y) => [lerp(Rx, dx, k) * c, y, lerp(Rz, dz, k) * s + z0];
  if (i === 0) return [dx * 0.86 * c, jy + 0.024, dz * 0.86 * s + z0];
  if (i === 1) return [Rx * 0.975 * c, ry + 0.003, Rz * 0.975 * s + z0];
  if (i === 2) return [Rx * c, ry, Rz * s + z0];
  if (i === 3) return mix(0.08, ry + 0.005);
  if (i === 4) return mix(0.6, lerp(ry, jy, 0.5));
  if (i === 5) return mix(1, jy);
  const th = ((i - 5) / 6) * (Math.PI / 2), r = Math.cos(th) ** 0.66;
  return [dx * r * c, jy + (0.276 - jy) * Math.sin(th), dz * r * s + z0];
};
function helmet(b, T) {
  const low = GeoBuilder.low, C = T.helmetColor, from = b.vertexCount;
  if (T.helmet === 'brodie') {
    b.add(lathe([[0.086, 0.014], [0.116, 0.005], [0.15, -0.007], [0.1545, -0.004], [0.152, 0.001], [0.124, 0.011], [0.1035, 0.02], [0.0985, 0.032], [0.095, 0.055], [0.0855, 0.078], [0.0655, 0.097], [0.035, 0.1085], [0, 0.112]], 28), mat(0, 0.172, 0.004, -0.05, 0, 0, 1, 1, 1.07), C, 0.01);
  } else {
    b.add(shell('deep', 12, 28, DEEP), mat(0, 0, 0), C, 0.01);
    if (!low) for (const s of [-1, 1]) b.cyl(0.0105, 0.0125, 0.016, 8, s * 0.1085, 0.19, -0.022, C, 0, 0, s * -Math.PI / 2, 0.02);
  }
  // Нутро каски тёмное, к верху краска выгорела
  if (!b.base) b.paint(from, (x, y, z, nx, ny, nz) => (nx * x + nz * z < 0 || ny < -0.6 ? 0.4 : 0.9 + 0.14 * step(0.17, 0.27, y)));
  if (low) return;
  const strap = [[0.09, 0.168, -0.004], [0.074, 0.1, -0.022], [0.06, 0.045, -0.04], [0.036, 0.0085, -0.056], [0, 0.0005, -0.062]];
  const p = [...strap.map(([x, y, z]) => [x, y, z]), ...strap.slice(0, 4).reverse().map(([x, y, z]) => [-x, y, z])];
  ribbon(b, p.map(([x, y, z]) => { const k = step(0.05, 0.0, y); return [x, y, z, x * 9 * (1 - k * 0.6), -k, -0.35]; }), 0.013, 0.003, LEATHER2, 0);
  // Назатыльник от солнца
  if (T.hot) {
    const q = [], n = 9;
    for (let i = 0; i <= n; i++) { const a = 0.12 + (i / n) * (Math.PI - 0.24), c = Math.cos(a), s = Math.sin(a), w = 1 + 0.03 * Math.sin(i * 2.4); q.push([c * 0.118 * w, 0.086, 0.004 + s * 0.13 * w, c, 0.18, s]); }
    ribbon(b, q, 0.165, 0.002, T.uniform, 0.02);
    ribbon(b, q.map((p) => [p[0], p[1], p[2], -p[3], -p[4], -p[5]]), 0.165, 0.001, T.uniformDark, 0.02);
  }
}
function gasMask(b, C1 = 0x5d6150, C2 = 0x3d4034) {
  const S = Math.sin;
  b.add(loft('mask', SKULL.slice(3, 17).concat([[0.185, 0.03, -0.07, 0.02, 2.2], [0.186, 0, -0.06, 0.02, 2.2]]), 22, { fold: (a, y) => lerp(-0.02, 0.0075, step(0.35, 0.0, S(a))) + 0.004 * bump(y - 0.075, 0.03) * step(-0.3, -0.9, S(a)) }), mat(0, 0, 0), C1, 0.02);
  for (const s of [-1, 1]) {
    b.cyl(0.029, 0.031, 0.018, 12, s * 0.037, 0.133, -0.098, 0x8a7a48, Math.PI / 2, 0, 0, 0.02);
    b.cyl(0.0235, 0.0235, 0.022, 12, s * 0.037, 0.133, -0.0995, 0x14181a, Math.PI / 2, 0, 0, 0);
  }
  b.cyl(0.037, 0.043, 0.07, 14, 0, 0.056, -0.128, C2, Math.PI / 2 - 0.5, 0, 0, 0.03);
  b.cyl(0.044, 0.044, 0.012, 14, 0, 0.04, -0.158, RUBBER, Math.PI / 2 - 0.5, 0, 0, 0.02);
}
export function maskGeo() {
  const b = new Fig();
  gasMask(b);
  return b.build();
}
// Что надето на голову: каска, у особых бойцов — капюшон с маской, забрало, очки на каске
function gear(b, T, elite) {
  if (elite === 'flamer') {
    b.add(loft('hood', SKULL.slice(1).map((r) => [r[0] * 1.06, r[1], r[2], r[3], 2.3]), 24, { fold: (a, y) => { const s = Math.sin(a), o = step(-0.86, -0.5, s); return lerp(y > 0.17 ? 0.02 : -0.01, 0.027, y > 0.17 ? 1 : o) + 0.003 * Math.sin(y * 70 + a * 3); } }), mat(0, 0, 0.002), 0x39352b, 0.02);
    b.add(lathe([[0.075, 0.03], [0.1, 0.01], [0.15, -0.045], [0.172, -0.085], [0.16, -0.09]], 18), mat(0, 0, 0.004, 0, 0, 0, 1, 1, 0.86), 0x39352b, 0.03);
    gasMask(b);
    return;
  }
  helmet(b, T);
  if (elite === 'guard') {
    b.add(loft('visor', [[-0.012, 0.055, -0.125, -0.05, 2.6], [-0.008, 0.07, -0.132, -0.04, 2.6], [0.05, 0.088, -0.138, 0.0, 2.6], [0.112, 0.094, -0.136, 0.01, 2.6], [0.155, 0.093, -0.13, 0.01, 2.6], [0.157, 0.08, -0.12, 0.0, 2.6]], 22), mat(0, 0, 0), STEEL, 0.02);
    for (const s of [-1, 1]) { b.box(0.046, 0.009, 0.012, s * 0.034, 0.132, -0.129, 0x0c0c0b, s * -0.18, 0, 0, 0); for (const y of [0.03, 0.09]) b.sphere(0.0065, s * 0.07, y, -0.108, STEEL2, 1, 1, 0.6, 1, 0); }
    b.box(0.014, 0.14, 0.012, 0, 0.066, -0.138, STEEL2, 0, 0, 0, 0.02);
  } else if (elite === 'grenadier') {
    for (const s of [-1, 1]) { b.cyl(0.027, 0.029, 0.02, 12, s * 0.036, 0.205, T.helmet === 'brodie' ? -0.103 : -0.118, LEATHER, Math.PI / 2 - 0.25, s * -0.25, 0, 0.02); b.cyl(0.021, 0.021, 0.024, 12, s * 0.036, 0.205, T.helmet === 'brodie' ? -0.104 : -0.119, 0x14181a, Math.PI / 2 - 0.25, s * -0.25, 0, 0); }
  }
}
export function gearGeo(team, elite = null) {
  const b = new Fig();
  gear(b, TEAMS[team], elite);
  return b.build();
}

// ---------- Туловище ----------
const BODY = [
  [-0.18, 0.165, -0.122, 0.132, 2.3], [-0.236, 0.18, -0.134, 0.144, 2.3], [-0.24, 0.186, -0.14, 0.15, 2.3], [-0.232, 0.187, -0.141, 0.151, 2.3], [-0.17, 0.192, -0.143, 0.155, 2.3], [-0.1, 0.191, -0.14, 0.155, 2.3], [-0.03, 0.179, -0.13, 0.145, 2.3], [0.04, 0.166, -0.12, 0.129, 2.3],
  [0.085, 0.161, -0.117, 0.122, 2.3], [0.13, 0.166, -0.122, 0.123, 2.4], [0.22, 0.179, -0.133, 0.13, 2.5], [0.32, 0.188, -0.143, 0.138, 2.6], [0.41, 0.194, -0.144, 0.143, 2.6], [0.48, 0.19, -0.131, 0.14, 2.5],
  [0.53, 0.168, -0.106, 0.128, 2.4], [0.565, 0.125, -0.082, 0.107, 2.2], [0.592, 0.08, -0.062, 0.084, 2], [0.606, 0.055, -0.05, 0.06, 2], [0.61, 0, 0, 0.01],
];
const bodyFold = (a, y) => 0.0058 * bump(y - 0.17, 0.075) * Math.sin(y * 58 + Math.sin(a * 2 + 0.6) * 1.8 + a) + 0.006 * step(0.02, -0.18, y) * Math.sin(a * 6 + 1) + 0.004 * bump(y - 0.42, 0.09) * Math.abs(Math.cos(a)) ** 3 * Math.sin(y * 50 + a * 3);
const beltRow = (rows, y0, y1, out) => { const at = (y) => { let i = 0; while (rows[i + 1][0] < y) i++; const t = (y - rows[i][0]) / (rows[i + 1][0] - rows[i][0]); return rows[i].map((v, k) => v + (rows[i + 1][k] - v) * t); }, g = (y, o) => { const r = at(y); return [y, r[1] + o, r[2] - o, r[3] + o, r[4]]; }; return [g(y0, 0), g(y0 + 0.003, out), g(y1 - 0.003, out), g(y1, 0)]; };

function eliteParts(b, T, kind) {
  if (kind === 'flamer') {
    // Два баллона с огнесмесью, баллон со сжатым газом, вентили и шланг; кожаный фартук
    for (const s of [-1, 1]) {
      b.add(lathe([[0, 0], [0.05, 0.004], [0.082, 0.04], [0.082, 0.42], [0.05, 0.456], [0, 0.46]], 16), mat(s * 0.092, 0.1, 0.225), 0x6b3a2a, 0.03);
      for (const y of [0.2, 0.44]) b.cyl(0.086, 0.086, 0.022, 16, s * 0.092, y, 0.225, STEEL2, 0, 0, 0, 0.02);
      b.cyl(0.014, 0.014, 0.05, 8, s * 0.092, 0.58, 0.225, BRASS);
    }
    b.add(lathe([[0, 0], [0.03, 0.004], [0.045, 0.03], [0.045, 0.28], [0.03, 0.305], [0, 0.31]], 12), mat(0, 0.18, 0.32), STEEL, 0.03);
    bone(b, [-0.092, 0.605, 0.225], [0.092, 0.605, 0.225], 0.012, 0.012, BRASS, 7);
    bone(b, [0.092, 0.11, 0.225], [0.2, 0.03, 0.1], 0.016, 0.016, RUBBER, 7);
    b.add(loft('apron', [[-0.26, 0.17, -0.166, 0.02, 2.4], [-0.25, 0.2, -0.17, 0.03, 2.4], [-0.1, 0.194, -0.158, 0.02, 2.4], [0.09, 0.17, -0.138, 0.0, 2.4], [0.3, 0.176, -0.158, -0.02, 2.4], [0.4, 0.15, -0.156, -0.04, 2.4], [0.405, 0.14, -0.14, -0.04, 2.4]], 20), mat(0, 0, 0), 0x4a3524, 0.03);
  } else if (kind === 'guard') {
    // Нагрудник из стальных пластин, наплечники и набедренные щитки
    b.add(loft('plate', beltRow(BODY, 0.03, 0.55, 0.024).flatMap((r, i) => (i === 1 ? [r, [0.2, 0.196, -0.172, 0.15, 2.5], [0.36, 0.206, -0.178, 0.16, 2.6], [0.47, 0.2, -0.164, 0.16, 2.5]] : [r])), 26), mat(0, 0, 0), STEEL, 0.02);
    b.add(loft('chest', [[0.2, 0.08, -0.17, -0.1, 3], [0.205, 0.125, -0.188, -0.1, 3], [0.33, 0.138, -0.198, -0.1, 3], [0.46, 0.13, -0.18, -0.1, 3], [0.465, 0.09, -0.165, -0.1, 3]], 20), mat(0, 0, 0), STEEL, 0.02);
    for (let i = 0; i < 3; i++) { const y = -0.02 - i * 0.078; b.add(loft('tas' + i, [[y - 0.05, 0.16, -0.165 - i * 0.008, -0.02, 3], [y - 0.046, 0.172, -0.172 - i * 0.008, -0.01, 3], [y + 0.044, 0.166, -0.16 - i * 0.008, -0.01, 3], [y + 0.048, 0.15, -0.15, -0.02, 3]], 18), mat(0, 0, 0), i % 2 ? STEEL2 : STEEL, 0.02); }
    for (const s of [-1, 1]) {
      b.sphere(0.092, s * 0.19, 0.525, 0.002, STEEL, 1.02, 0.74, 1.12, 2, 0.02);
      b.sphere(0.086, s * 0.21, 0.472, 0.002, STEEL2, 0.9, 0.8, 1.1, 2, 0.02);
      for (const y of [0.3, 0.45]) b.sphere(0.011, s * 0.108, y, y > 0.4 ? -0.176 : -0.186, STEEL2, 1, 1, 0.6, 1, 0);
      b.box(0.034, 0.34, 0.02, s * 0.12, 0.38, 0.166, LEATHER);
    }
    b.cyl(0.05, 0.05, 0.3, 12, 0, 0.28, 0.2, TIN, 0, 0, Math.PI / 2);
  } else if (kind === 'grenadier') {
    // Гранаты на перевязи, мешки с выстрелами по бокам и на спине
    const S = surface(BODY);
    for (let i = 0; i < 6; i++) {
      const t = i / 5, [x, y, z] = S(0.11 - 0.24 * t, 0.5 - 0.36 * t, false, 0.024);
      b.cyl(0.02, 0.02, 0.07, 10, x, y, z, BRASS, 0.12, 0, 0.62, 0.03);
      b.sphere(0.02, x + 0.02, y + 0.028, z, STEEL2, 1, 1, 1, 1, 0.02);
    }
    for (const s of [-1, 1]) {
      b.box(0.09, 0.2, 0.17, s * 0.215, 0.0, 0.03, 0x6b5f42, 0, 0, s * 0.1, 0.05);
      b.box(0.096, 0.07, 0.176, s * 0.222, 0.08, 0.03, 0x564b33, 0, 0, s * 0.1, 0.04);
    }
    b.add(profile([[-0.13, 0.17], [-0.27, 0.18], [-0.285, 0.3], [-0.28, 0.48], [-0.135, 0.5]], 0.32, 0.016), mat(0, 0, 0), 0x6b5f42, 0.03);
    ribbon(b, [[0, 0.508, 0.13, 0, 1, 0], [0, 0.508, 0.24, 0, 1, 0.3], [0, 0.48, 0.288, 0, 0.4, 1], [0, 0.38, 0.294, 0, 0, 1], [0, 0.34, 0.294, 0, 0, 1]], 0.325, 0.006, 0x564b33);
    for (const s of [-1, 1]) ribbon(b, [[s * 0.09, 0.516, 0.14, 0, 1, 0], [s * 0.09, 0.516, 0.24, 0, 1, 0.3], [s * 0.09, 0.485, 0.296, 0, 0.4, 1], [s * 0.09, 0.26, 0.298, 0, 0, 1]], 0.026, 0.005, LEATHER);
  }
}
export function torsoGeo(team, elite = null) {
  const T = TEAMS[team], b = new Fig(), low = GeoBuilder.low, U = T.uniform, UD = T.uniformDark, ent = T.helmet === 'brodie';
  const fat = T.cold ? 0.008 : 0, rows = BODY.map((r) => (r[1] ? [r[0], r[1] + fat, r[2] - fat, r[3] + fat, r[4]] : r));
  b.add(loft('body' + fat, rows, 24, { fold: bodyFold, sub: 2 }), mat(0, 0, 0), U, 0.01);
  // Таз в брюках: виден из-под полы, когда боец лежит или бежит
  b.add(loft('pelvis', [[-0.2, 0, -0.02, 0.03], [-0.192, 0.08, -0.06, 0.075, 2.4], [-0.15, 0.138, -0.096, 0.112, 2.4], [-0.08, 0.15, -0.105, 0.12, 2.4]], 14), mat(0, 0, 0), T.cold ? UD : U, 0.01);
  // Мягкие тени: пах, подмышки, под ремнём, под воротником; сзади под ранцем
  b.paint(0, (x, y, z) => 1 - 0.12 * step(-0.12, -0.24, y) - 0.16 * bump(y - 0.045, 0.022) - 0.2 * step(0.15, 0.19, Math.abs(x)) * bump(y - 0.4, 0.09) - 0.25 * step(0.572, 0.6, y) - 0.14 * step(0.08, 0.13, z) * bump(y - 0.15, 0.06));
  const S = surface(rows), F = (x, y, o = 0.001) => S(x, y, false, o), K = (x, y, o = 0.001) => S(x, y, true, o);
  const plate = (x0, x1, y, h, t, c, n = 4) => ribbon(b, Array.from({ length: n }, (_, i) => F(lerp(x0, x1, i / (n - 1)), y)), h, t, c);
  // Воротник
  b.add(loft('col', [[0.585, 0.07, -0.066, 0.076], [0.6, 0.0685, -0.068, 0.075], [0.632, 0.064, -0.064, 0.0685], [0.6345, 0.0605, -0.06, 0.065], [0.6, 0.056, -0.054, 0.06]], 18), mat(0, 0, 0), UD, 0.02);
  const strapC = ent ? WEB : LEATHER, metal = ent ? BRASS : 0x8d8f8c;
  b.add(loft('belt' + fat, beltRow(rows, 0.058, 0.112, 0.008), 24), mat(0, 0, 0), strapC, 0.02);
  if (elite) eliteParts(b, T, elite);
  if (!low) {
    // Планка с пуговицами, клапаны карманов
    const cols = T.cold ? [-0.05, 0.05] : [0.004];
    if (T.cold) { ribbon(b, [0.13, 0.22, 0.32, 0.42, 0.5, 0.55].map((y) => F(0.076, y)), 0.012, 0.005, UD); ribbon(b, [-0.23, -0.12, 0.0, 0.05].map((y) => F(0.076, y)), 0.012, 0.005, UD); } else { ribbon(b, [0.125, 0.22, 0.32, 0.42, 0.5, 0.56].map((y) => F(0.004, y)), 0.034, 0.0035, U); ribbon(b, [-0.235, -0.12, 0.0, 0.05].map((y) => F(0.004, y)), 0.034, 0.0035, U); }
    for (const x of cols) for (const y of [0.17, 0.27, 0.37, 0.47, -0.05]) { const p = F(x, y, 0.005); b.sphere(0.0085, p[0], p[1], p[2], BRASS, 1, 1, 0.55, 0, 0); }
    if (elite !== 'guard' && elite !== 'flamer') for (const s of [-1, 1]) {
      if (!T.cold) { plate(s * 0.043, s * 0.138, 0.385, 0.105, 0.006, U); plate(s * 0.04, s * 0.141, 0.43, 0.034, 0.012, UD); }
      plate(s * 0.05, s * 0.155, -0.12, 0.12, 0.005, U); plate(s * 0.047, s * 0.158, -0.064, 0.036, 0.011, UD);
      const q = F(s * 0.09, 0.42, 0.013); if (!T.cold) b.sphere(0.006, q[0], q[1], q[2], BRASS, 1, 1, 0.5, 0, 0);
      // Погоны
      ribbon(b, [[s * 0.07, 0.601, 0.006, s * 0.4, 1, 0], [s * 0.115, 0.578, 0.008, s * 0.6, 1, 0], [s * 0.165, 0.543, 0.008, s * 0.8, 1, 0]], 0.046, 0.004, UD);
    }
    const bk = F(0, 0.085, 0.009); b.box(0.05, 0.044, 0.008, bk[0], bk[1], bk[2], metal, 0, 0, 0, 0);
    // Плечевые ремни сходятся на спине
    if (elite !== 'guard') for (const s of [-1, 1]) {
      const p = [0.11, 0.2, 0.3, 0.4, 0.48, 0.53].map((y) => F(s * lerp(0.1, 0.108, (y - 0.11) / 0.42), y, 0.003));
      p.push([s * 0.108, 0.584, -0.02, s * 0.4, 0.92, -0.15], [s * 0.106, 0.584, 0.03, s * 0.4, 0.9, 0.25]);
      for (const y of [0.53, 0.46, 0.36, 0.26, 0.11]) p.push(K(s * lerp(0.1, -0.06, (0.53 - y) / 0.42), y, 0.003));
      ribbon(b, p, ent ? 0.038 : 0.026, 0.005, strapC);
    }
    // Подсумки
    const pouch = (x, y, w, h, d, c, c2) => { const p = F(x, y, 0.006), ry = Math.atan2(-p[3], -p[5]); b.box(w, h, d, p[0] + p[3] * d * 0.5, y, p[2] + p[5] * d * 0.5, c, ry, 0, 0, 0.03); b.box(w * 1.06, h * 0.42, d * 1.1, p[0] + p[3] * d * 0.52, y + h * 0.33, p[2] + p[5] * d * 0.52, c2, ry, 0, 0, 0.03); b.sphere(0.0055, p[0] + p[3] * d * 1.08, y + h * 0.16, p[2] + p[5] * d * 1.08, metal, 1, 1, 0.6, 0, 0); };
    for (const s of [-1, 1]) {
      if (ent) { for (const x of [0.056, 0.104, 0.146]) pouch(s * x, 0.095, 0.045, 0.056, 0.03, WEB, WEB2); for (const x of [0.08, 0.126]) pouch(s * x, 0.156, 0.045, 0.056, 0.03, WEB, WEB2); } else for (const x of [0.062, 0.118, 0.156]) pouch(s * x, 0.092, 0.054, 0.078, 0.036, LEATHER, LEATHER2);
    }
  }
  if (!elite) pack(b, T, ent, low, K, S);
  if (T.cold) {
    // Шарф: два свободных витка и конец на груди
    const c = team ? 0x6d6f70 : 0x7d6146;
    b.add(loft('scarf', [[0.545, 0.07, -0.07, 0.08], [0.55, 0.1, -0.1, 0.108], [0.572, 0.108, -0.107, 0.112], [0.594, 0.096, -0.095, 0.1], [0.602, 0.09, -0.089, 0.094], [0.615, 0.097, -0.095, 0.099], [0.634, 0.09, -0.087, 0.092], [0.645, 0.066, -0.062, 0.07]], 20, { fold: (a, y) => 0.004 * Math.sin(a * 5 + y * 60) }), mat(0, 0, 0), c, 0.03);
    if (!low) ribbon(b, [0.54, 0.48, 0.4, 0.33].map((y) => F(-0.045 - (0.54 - y) * 0.06, y, 0.006)), 0.07, 0.012, c);
  }
  if (low) {
    // Издали голова и каска — часть туловища
    b.base = new THREE.Matrix4().makeTranslation(...RIG.neck);
    if (elite !== 'flamer') face(b, FACES[0], T);
    gear(b, T, elite);
    b.base = null;
  }
  return b.build();
}
// Ранец и всё, что висит на бойце: у Антанты брезентовый ранец со скаткой, у Центральных держав — меховой, с шинелью вокруг
function pack(b, T, ent, low, K, S) {
  if (ent) {
    b.add(profile([[-0.12, 0.16], [-0.235, 0.17], [-0.252, 0.28], [-0.246, 0.46], [-0.13, 0.485]], 0.27, 0.016), mat(0, 0, 0), WEB2, 0.02);
    b.cyl(0.052, 0.052, 0.31, 16, 0, 0.535, 0.198, 0x6c6648, 0, 0, Math.PI / 2, 0.03);
    if (!low) {
      ribbon(b, [[0, 0.486, 0.13, 0, 1, 0], [0, 0.484, 0.21, 0, 1, 0.3], [0, 0.45, 0.252, 0, 0.4, 1], [0, 0.36, 0.258, 0, 0, 1], [0, 0.33, 0.258, 0, 0, 1]], 0.278, 0.005, WEB);
      for (const s of [-1, 1]) {
        ribbon(b, [[s * 0.075, 0.45, 0.259, 0, 0.4, 1], [s * 0.075, 0.34, 0.264, 0, 0, 1], [s * 0.075, 0.18, 0.245, 0, -0.2, 1]], 0.024, 0.004, LEATHER);
        b.cyl(0.0545, 0.0545, 0.018, 16, s * 0.09, 0.535, 0.198, LEATHER, 0, 0, Math.PI / 2, 0);
        b.cyl(0.034, 0.034, 0.004, 14, s * 0.156, 0.535, 0.198, 0x57523a, 0, 0, Math.PI / 2, 0);
      }
      // Черенок и чехол сапёрной лопатки
      b.box(0.15, 0.13, 0.026, 0.0, 0.05, 0.17, WEB, 0, 0.06, 0, 0.03);
      bone(b, [-0.13, 0.015, 0.182], [0.14, 0.015, 0.182], 0.013, 0.011, 0x6d4a2c, 7);
    }
    // Фляга и сухарная сумка
    b.sphere(0.066, 0.182, -0.035, 0.085, 0x5d5a45, 0.55, 1.15, 0.95, 2, 0.02);
    b.add(profile([[-0.01, -0.12], [-0.14, -0.12], [-0.145, 0.03], [-0.005, 0.03]], 0.06, 0.012), mat(-0.2, -0.02, 0, 0, 0, -0.06), WEB, 0.02);
  } else {
    b.add(profile([[-0.12, 0.15], [-0.225, 0.15], [-0.235, 0.3], [-0.23, 0.45], [-0.13, 0.46]], 0.29, 0.012), mat(0, 0, 0), HIDE, 0.03);
    // Шинель скатана подковой вокруг ранца
    const c = 0x5d6159, p = [[-0.172, 0.17, 0.175], [-0.176, 0.4, 0.18], [-0.13, 0.485, 0.186], [0.13, 0.485, 0.186], [0.176, 0.4, 0.18], [0.172, 0.17, 0.175]];
    for (let i = 0; i < p.length - 1; i++) bone(b, p[i], p[i + 1], 0.043, 0.043, c, 11, 0.03);
    if (!low) {
      for (const s of [-1, 1]) ribbon(b, [[s * 0.08, 0.53, 0.17, 0, 1, 0], [s * 0.08, 0.525, 0.21, 0, 0.8, 0.6], [s * 0.08, 0.47, 0.238, 0, 0.2, 1], [s * 0.08, 0.3, 0.24, 0, 0, 1], [s * 0.08, 0.16, 0.23, 0, 0, 1]], 0.022, 0.004, LEATHER);
      b.add(profile([[-0.235, 0.23], [-0.285, 0.24], [-0.285, 0.33], [-0.235, 0.335]], 0.15, 0.014), mat(0, 0, 0), 0x3b3d38, 0.02);
      b.box(0.035, 0.22, 0.012, -0.186, -0.06, 0.05, LEATHER2, 0, 0, 0.05, 0.02);
      b.box(0.03, 0.1, 0.022, -0.182, 0.09, 0.05, 0x553a22, 0, 0, 0.05, 0.02);
    }
    // Жестянка с противогазом и сухарная сумка
    b.cyl(0.05, 0.05, 0.19, 16, 0.185, -0.03, 0.115, TIN, 0.12, 0, 0.05, 0.02);
    if (!low) for (const y of [-0.07, -0.02, 0.03]) b.cyl(0.0525, 0.0525, 0.008, 16, 0.185 - y * 0.05, y - 0.012, 0.116 + y * 0.12, TIN, 0.12, 0, 0.05, 0);
    b.add(profile([[-0.15, -0.14], [-0.185, -0.13], [-0.19, 0.02], [-0.15, 0.04]], 0.19, 0.012), mat(-0.03, 0, 0), 0x77704f, 0.02);
  }
}

// ---------- Ноги ----------
export function thighGeo(team) {
  const b = new Fig(), T = TEAMS[team], shorts = T.hot && T.helmet === 'brodie', fold = clothFold(0.005, 44, 1.4), low = GeoBuilder.low;
  if (shorts) {
    b.add(loft('kn', [[-0.52, 0], [-0.5, 0.038], [-0.46, 0.055], [-0.4, 0.058], [-0.33, 0.066], [-0.32, 0]], 13), mat(0, 0, 0), HAND, 0.01);
    b.add(loft('shr', [[-0.325, 0.074], [-0.348, 0.088], [-0.346, 0.0935], [-0.25, 0.098], [-0.15, 0.1015], [-0.05, 0.103], [0.02, 0.096], [0.05, 0.058], [0.06, 0]], 16, { fold, sub: 2 }), mat(0, 0, 0), T.uniform, 0.02);
  } else b.add(loft('th', [[-0.515, 0], [-0.5, 0.038], [-0.46, 0.059], [-0.42, 0.064], [-0.35, 0.073], [-0.25, 0.0865], [-0.15, 0.0985], [-0.05, 0.1035], [0.02, 0.096], [0.05, 0.058], [0.06, 0]], 16, { fold, sub: 2 }), mat(0, 0, 0), T.cold ? T.uniformDark : T.uniform, 0.02);
  // Полы шинели идут за бедром. Сечение почти прямоугольное, чтобы левая и правая полы смыкались в одну юбку с разрезом
  if (T.cold) b.add(loft('coat', [[-0.37, 0.1, -0.104, 0.112, 3.6], [-0.446, 0.112, -0.128, 0.142, 3.8], [-0.444, 0.117, -0.133, 0.147, 3.8], [-0.34, 0.1155, -0.125, 0.137, 3.7], [-0.22, 0.1135, -0.118, 0.126, 3.4], [-0.11, 0.1105, -0.111, 0.115, 3], [-0.01, 0.106, -0.108, 0.108, 2.4], [0.045, 0.07, -0.07, 0.07], [0.06, 0]], 24, { fold: (a, y) => 0.006 * step(-0.08, -0.4, y) * Math.sin(a * 5 + 0.8), sub: 2 }), mat(0, 0, 0), T.uniform, 0.02);
  b.paint(0, (x, y) => 1 - 0.18 * step(-0.05, 0.04, y) - 0.1 * step(-0.4, -0.5, y));
  if (!low && !T.cold && !shorts) ribbon(b, [[0.097, -0.03, 0.01, 1, 0, 0], [0.101, -0.13, 0.01, 1, 0, 0], [0.09, -0.25, 0.008, 1, 0.1, 0]], 0.02, 0.0012, T.uniformDark);
  return b.build();
}
export function shinGeo(team) {
  const T = TEAMS[team], b = new Fig(), ent = T.helmet === 'brodie', low = GeoBuilder.low, L = -RIG.shin;
  if (ent) {
    b.add(loft('sh', [[-0.42, 0], [-0.41, 0.043], [-0.36, 0.0455], [-0.28, 0.05, -0.047, 0.055], [-0.19, 0.0575, -0.052, 0.068], [-0.11, 0.0605, -0.054, 0.074], [-0.04, 0.058, -0.057, 0.064], [0.012, 0.057], [0.04, 0.036], [0.05, 0]], 14), mat(0, 0, 0), T.puttee, 0.02);
    // Обмотки: витки внахлёст
    if (!low) for (let i = 0; i < 8; i++) {
      const y = -0.375 + i * 0.043, k = Math.min(1, i / 5), r = lerp(0.047, 0.0625, k);
      b.add(lathe([[r + 0.0008, 0.026], [r + 0.0032, -0.017], [r + 0.0004, -0.0205]], 12), mat(0, y, lerp(0.002, 0.0085, k), 0.16, 0, 0, 1, 1, lerp(1.03, 1.1, k)), T.puttee, 0.09);
    }
    b.add(lathe([[0, -0.045], [0.052, -0.044], [0.0535, 0.02], [0.05, 0.032], [0.044, 0.034]], 14), mat(0, L + 0.09, 0.004), BOOT, 0.02);
  } else {
    b.add(loft('bt', [[-0.43, 0], [-0.42, 0.05], [-0.37, 0.0475], [-0.3, 0.052, -0.05, 0.056], [-0.2, 0.0605, -0.056, 0.07], [-0.12, 0.0655, -0.06, 0.077], [-0.055, 0.0675, -0.064, 0.074], [-0.05, 0.063, -0.06, 0.07], [-0.052, 0.05]], 14, { fold: clothFold(0.0022, 60, 0.4) }), mat(0, 0, 0), BOOT, 0.02);
    b.add(loft('kne', [[-0.07, 0.054], [-0.03, 0.059], [0.012, 0.058], [0.04, 0.036], [0.05, 0]], 13), mat(0, 0, 0), T.cold ? T.uniformDark : T.uniform, 0.02);
  }
  // Ботинок: от пятки к носку; каблук и подошва
  b.add(loft('foot', [[-0.078, 0], [-0.074, 0.026, 0.02, 0.085, 2.4], [-0.055, 0.0385, 0.012, 0.1, 2.4], [-0.02, 0.041, 0.01, 0.106, 2.4], [0.03, 0.0395, 0.01, 0.106, 2.4], [0.08, 0.0425, 0.01, 0.088, 2.4], [0.13, 0.0475, 0.01, 0.069, 2.4], [0.172, 0.0455, 0.012, 0.061, 2.4], [0.203, 0.033, 0.014, 0.05, 2.4], [0.214, 0, 0.02, 0.04]], 14), mat(0, L, 0, -Math.PI / 2), BOOT, 0.02);
  if (!low) {
    b.box(0.084, 0.012, 0.24, 0, L + 0.008, -0.075, SOLE, 0, 0, 0, 0); b.box(0.074, 0.02, 0.066, 0, L + 0.012, 0.04, SOLE, 0, 0, 0, 0);
    if (ent) for (let i = 0; i < 4; i++) b.box(0.034, 0.005, 0.006, 0, L + 0.112 - i * 0.012, -0.035 - i * 0.022, 0x6d5a40, 0, 0.6, 0, 0);
  }
  // Грязь на ботинках и голенях
  b.paint(0, (x, y) => { const k = step(-0.2, -0.43, y) * 0.65; return [1 + k * 0.5, 1 + k * 0.32, 1 + k * 0.1]; });
  return b.build();
}

// ---------- Оружие ----------
export function weaponGeo(wid) {
  const b = new Fig();
  if (wid === 'sabre') addSabre(b, 0, 0, 0); else addWeaponGeo(b, wid, 0, 0, 0, { hose: false });
  return b.build();
}
// Как лежит в кулаке рукоять: куда смотрит ось от большого пальца к мизинцу (в осях оружия). У винтовок шейка ложи наклонена, у остальных рукоять почти отвесна
const STOCKED = new Set(['smg', 'semi', 'bolt', 'carbine', 'auto', 'shotgun', 'gl']);
export const gripAxis = (wid) => (STOCKED.has(wid) ? [0, -0.64, 0.77] : [0, -0.95, 0.3]);
// Матрица предплечья: кулак в точке h, рукоять по оси bar, локоть в стороне e
const _x = new THREE.Vector3(), _y = new THREE.Vector3(), _z = new THREE.Vector3();
export function armMatrix(out, hx, hy, hz, ex, ey, ez, bx, by, bz, len = RIG.fore) {
  _y.set(ex - hx, ey - hy, ez - hz).normalize();
  _z.set(bx, by, bz); _z.addScaledVector(_y, -_z.dot(_y));
  if (_z.lengthSq() < 1e-4) _z.set(_y.y, -_y.x, 0.01);
  _z.normalize(); _x.crossVectors(_y, _z);
  return out.makeBasis(_x, _y, _z).setPosition(hx + _y.x * len, hy + _y.y * len, hz + _y.z * len);
}
// Вид от первого лица: оружие, затвор и руки отдельно — левая при перезарядке ходит за патронами, правая передёргивает затвор
export function viewWeaponGeo(wid, optic) {
  const b = new Fig();
  if (wid === 'sabre') addSabre(b, 0, 0, 0, 0.1); else addWeaponGeo(b, wid, 0, 0, 0, { optic, noBolt: true });
  return b.build();
}
export function viewBoltGeo(optic) {
  const b = new Fig();
  addBolt(b, optic);
  return b.build();
}
// Что в левой руке при перезарядке: магазин, обойма, диск, короб с лентой. Координаты — как у магазина на месте
export function viewMagGeo(wid) {
  const b = new Fig(), S = 0x3b3b37, D = 0x2c2c2a;
  if (wid === 'semi') b.box(0.032, 0.066, 0.075, 0, -0.074, -0.13, S);
  else if (wid === 'smg') { b.box(0.11, 0.032, 0.034, -0.085, -0.002, -0.2, S); b.box(0.006, 0.036, 0.038, -0.14, -0.002, -0.2, D); } else if (wid === 'auto') { b.box(0.029, 0.09, 0.07, 0, -0.085, -0.148, S, 0, 0.2); b.box(0.029, 0.05, 0.07, 0, -0.14, -0.182, S, 0, 0.42); } else if (wid === 'lmg') b.cyl(0.112, 0.112, 0.044, 22, 0, 0.06, -0.12, S);
  else if (wid === 'hmg') b.cyl(0.075, 0.075, 0.05, 18, 0.068, -0.035, -0.11, 0x3e4036, 0, 0, Math.PI / 2);
  else if (wid === 'belt') b.box(0.13, 0.17, 0.2, -0.12, -0.1, -0.1, 0x44483a);
  else if (wid === 'pistol') b.box(0.02, 0.09, 0.034, 0, -0.08, 0.03, S, 0, 0.3);
  else if (wid === 'shotgun') { b.cyl(0.0095, 0.0095, 0.05, 10, 0, -0.045, -0.12, 0x8a3a2a, Math.PI / 2); b.cyl(0.0102, 0.0102, 0.012, 10, 0, -0.045, -0.095, BRASS, Math.PI / 2); } else if (wid === 'gl') { b.cyl(0.0165, 0.0165, 0.07, 12, 0, -0.02, -0.18, BRASS, Math.PI / 2); b.sphere(0.0165, 0, -0.02, -0.215, 0x46483f, 1, 1, 1.3); } else if (wid === 'atr') { b.cyl(0.0085, 0.0085, 0.07, 10, 0, 0.05, -0.08, BRASS, Math.PI / 2); b.cyl(0.002, 0.0062, 0.04, 10, 0, 0.05, -0.135, 0x9a5a38, -Math.PI / 2); } else if (wid === 'bolt' || wid === 'carbine') {
    for (let i = 0; i < 5; i++) { const y = 0.05 + i * 0.0115; b.cyl(0.0052, 0.0056, 0.055, 8, 0, y, -0.09, BRASS, -Math.PI / 2); b.cyl(0.0012, 0.0036, 0.028, 8, 0, y, -0.132, 0x9a5a38, -Math.PI / 2); }
    b.box(0.013, 0.062, 0.006, 0, 0.073, -0.064, D);
  }
  return b.build();
}
export function viewArmGeo(team, wid, side) {
  const b = new Fig(), T = TEAMS[team], g = GUN[wid], m = new THREE.Matrix4();
  if (wid === 'sabre') armMatrix(m, 0, 0.0, 0.005, 0.2, -0.42, 0.5, 0, 0.1, 1);
  else if (side > 0) { const [x, y, z] = g.grip, a = gripAxis(wid); armMatrix(m, x, y + (g.pistol ? 0.004 : 0.012), z + 0.012, 0.3, -0.42, 0.42, ...a); } else {
    const [x, y, z] = g.fore;
    if (g.pistol) armMatrix(m, x - 0.004, y + 0.004, z - 0.012, -0.3, -0.42, 0.34, 0, -0.95, 0.3); else armMatrix(m, x, y + 0.016, z, -0.34, -0.4, z + 0.4, 0, 0, 1);
  }
  b.base = m;
  forearm(b, T, side, true);
  return b.build();
}
