// Общие помощники: математика, случайные числа, шум и сборщик геометрии с цветами вершин
import * as THREE from './three.module.min.js';

export const TAU = Math.PI * 2;
export const DEG = Math.PI / 180;
export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const lerp = (a, b, t) => a + (b - a) * t;
export const smoothstep = (a, b, x) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
// Кратчайшая разница углов: на сколько повернуть от a, чтобы попасть в b
// Ремонт машины изнутри: пока держат кнопку, прибывает доля прочности в секунду. После попадания — две секунды паузы
export function mend(v, dt, rate) {
  const g = v.game;
  v.fixing = !!v.input.fix && !!v.driver && v.hp < v.maxHp;
  if (!v.fixing) { if (!v.driver) v.input.fix = false; return false; }
  if (g.time - v.hitAt < 2) return true;
  v.hp = Math.min(v.maxHp, v.hp + v.maxHp * rate * dt);
  v.smoke();
  v.fixT = (v.fixT || 0) - dt;
  if (v.fixT <= 0) {
    v.fixT = rand(0.55, 1);
    const a = Math.random() * 6.28, r = 1.1, x = v.pos.x + Math.sin(a) * r, y = v.pos.y + (v.cfg.hitY || 0.4) + 0.5, z = v.pos.z + Math.cos(a) * r;
    g.effects.impact(x, y, z, Math.sin(a), 0.5, Math.cos(a), 'metal');
    g.audio.wrench(x, y, z, v.driver.isPlayer);
  }
  return true;
}
export function angleDiff(a, b) {
  let d = (b - a) % TAU;
  if (d > Math.PI) d -= TAU;
  if (d < -Math.PI) d += TAU;
  return d;
}
// Рыскание, при котором «вперёд» (-Z) смотрит вдоль (dx, dz)
export const yawTo = (dx, dz) => Math.atan2(-dx, -dz);
export function dirFromYawPitch(yaw, pitch, out) {
  const cp = Math.cos(pitch);
  out.x = -Math.sin(yaw) * cp;
  out.y = Math.sin(pitch);
  out.z = -Math.cos(yaw) * cp;
  return out;
}
export function segDist(px, pz, ax, az, bx, bz) {
  const vx = bx - ax, vz = bz - az;
  const l2 = vx * vx + vz * vz;
  let t = l2 > 0 ? ((px - ax) * vx + (pz - az) * vz) / l2 : 0;
  t = clamp(t, 0, 1);
  const dx = px - (ax + vx * t), dz = pz - (az + vz * t);
  return Math.sqrt(dx * dx + dz * dz);
}

// Детерминированный генератор (mulberry32)
export function rng(seed) {
  let a = seed >>> 0;
  const f = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  f.range = (lo, hi) => lo + (hi - lo) * f();
  f.int = (lo, hi) => Math.floor(lo + (hi - lo + 1) * f());
  f.pick = (arr) => arr[Math.floor(f() * arr.length)];
  return f;
}
export const rand = (lo, hi) => lo + (hi - lo) * Math.random();
export const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];

// Значимый (value) шум с интерполяцией и fbm
export class Noise2D {
  constructor(seed) { this.seed = seed | 0; }
  hash(i, j) {
    let h = Math.imul(i, 374761393) + Math.imul(j, 668265263) + Math.imul(this.seed, 982451653);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    h ^= h >>> 16;
    return (h >>> 0) / 4294967295;
  }
  get(x, y) {
    const i = Math.floor(x), j = Math.floor(y);
    const fx = x - i, fy = y - j;
    const u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
    const a = this.hash(i, j), b = this.hash(i + 1, j), c = this.hash(i, j + 1), d = this.hash(i + 1, j + 1);
    return (a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v) * 2 - 1;
  }
  fbm(x, y, oct = 4) {
    let s = 0, amp = 0.5, f = 1, norm = 0;
    for (let o = 0; o < oct; o++) {
      s += this.get(x * f, y * f) * amp;
      norm += amp; amp *= 0.5; f *= 2.03;
    }
    return s / norm;
  }
}

// Сборщик: складывает много примитивов в одну BufferGeometry с цветами вершин
const _m = new THREE.Matrix4();
const _nm = new THREE.Matrix3();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _s = new THREE.Vector3();
const _p = new THREE.Vector3();
const _c = new THREE.Color();
const PRIMS = {};
function prim(key, make) { return PRIMS[key] || (PRIMS[key] = make()); }
// Заготовка примитива: одинаковые вершины (место и нормаль) слиты, треугольники — по индексам, вырожденные выброшены.
// Видеокарта считает каждую вершину один раз, а не заново для каждого треугольника.
// Развёртка нужна только листве (у её карточек userData.uv), остальное текстурируется по координатам
const RAW = new WeakMap();
function rawOf(geo) {
  let r = RAW.get(geo);
  if (r) return r;
  const P = geo.attributes.position, N = geo.attributes.normal, T = geo.userData.uv ? geo.attributes.uv : null, src = geo.index;
  const n = src ? src.count : P.count, seen = new Map(), pos = [], norm = [], uv = [], at = [], idx = [];
  const q = (v) => Math.round(v * 1e5);
  const vert = (i) => {
    const x = P.getX(i), y = P.getY(i), z = P.getZ(i), place = q(x) + ',' + q(y) + ',' + q(z);
    const key = place + '|' + Math.round(N.getX(i) * 500) + ',' + Math.round(N.getY(i) * 500) + ',' + Math.round(N.getZ(i) * 500) + (T ? '|' + q(T.getX(i)) + ',' + q(T.getY(i)) : '');
    let k = seen.get(key);
    if (k === undefined) {
      k = at.length; seen.set(key, k); at.push(place);
      pos.push(x, y, z); norm.push(N.getX(i), N.getY(i), N.getZ(i));
      if (T) uv.push(T.getX(i), T.getY(i));
    }
    return k;
  };
  for (let k = 0; k < n; k += 3) {
    const a = vert(src ? src.getX(k) : k), b = vert(src ? src.getX(k + 1) : k + 1), c = vert(src ? src.getX(k + 2) : k + 2);
    if (at[a] !== at[b] && at[b] !== at[c] && at[a] !== at[c]) idx.push(a, b, c);
  }
  r = { pos, norm, uv: T ? uv : null, idx };
  RAW.set(geo, r);
  return r;
}
function rockGeo(k, detail) {
  const r = rng(913 + k * 77), nz = new Noise2D(31 + k), cuts = [], g = new THREE.IcosahedronGeometry(1, detail), P = g.attributes.position, N = new Map();
  for (let i = 0; i < 9; i++) { const y = r.range(-0.5, 1), a = r() * TAU, q = Math.sqrt(1 - y * y); cuts.push([Math.cos(a) * q, y, Math.sin(a) * q, r.range(0.62, 0.88)]); }
  for (let i = 0; i < P.count; i++) {
    let x = P.getX(i), y = P.getY(i), z = P.getZ(i);
    const s = 1 + nz.fbm(x * 1.4 + z * 0.9 + 5, y * 1.4 - z * 1.1, 3) * 0.16;
    x *= s; y *= s; z *= s;
    for (const [a, b, c, d] of cuts) { const e = x * a + y * b + z * c - d; if (e > 0) { x -= a * e * 0.94; y -= b * e * 0.94; z -= c * e * 0.94; } }
    P.setXYZ(i, x, y, z);
  }
  // Нормали: грани сглажены, но на рёбрах излом остаётся
  const key = (i) => Math.round(P.getX(i) * 1e4) + '_' + Math.round(P.getY(i) * 1e4) + '_' + Math.round(P.getZ(i) * 1e4);
  g.computeVertexNormals();
  const F = g.attributes.normal;
  for (let i = 0; i < P.count; i++) { const q = key(i); if (!N.has(q)) N.set(q, []); N.get(q).push([F.getX(i), F.getY(i), F.getZ(i)]); }
  const out = new Float32Array(P.count * 3);
  for (let i = 0; i < P.count; i++) {
    const fx = F.getX(i), fy = F.getY(i), fz = F.getZ(i);
    let x = 0, y = 0, z = 0;
    for (const n of N.get(key(i))) if (n[0] * fx + n[1] * fy + n[2] * fz > 0.72) { x += n[0]; y += n[1]; z += n[2]; }
    const l = Math.hypot(x, y, z) || 1;
    out[i * 3] = x / l; out[i * 3 + 1] = y / l; out[i * 3 + 2] = z / l;
  }
  g.setAttribute('normal', new THREE.BufferAttribute(out, 3));
  return g;
}
// Из чего сделана деталь — по её цвету: металличность, шероховатость, узор (1 — сталь, 2 — дерево, 3 — гладкое, 4 — кожа)
// и цвет под светом. У стали он светлее краски в списке: металл сам почти не рассеивает, его видно по отражениям
const PBR = new Map();
export function pbr(color, metal, rough, pattern = 0, tint = color) { PBR.set(color, [tint, Math.round(metal * 255), Math.round(rough * 255), Math.round(pattern * 63.75)]); }

export class GeoBuilder {
  constructor() { this.pos = []; this.norm = []; this.col = []; this.uv = []; this.idx = []; this.pb = []; }
  get vertexCount() { return this.pos.length / 3; }
  add(geo, matrix, color, jitter = 0) {
    const g = rawOf(geo), P = g.pos, Q = g.norm, e = matrix.elements, m = _nm.getNormalMatrix(matrix).elements;
    const mp = PBR.get(color);
    _c.set(mp ? mp[0] : color);
    if (jitter) {
      const k = 1 + (Math.random() * 2 - 1) * jitter;
      _c.r *= k; _c.g *= k; _c.b *= k;
    }
    const pos = this.pos, norm = this.norm, col = this.col, idx = this.idx, base = pos.length / 3, cr = _c.r, cg = _c.g, cb = _c.b;
    for (let i = 0; i < P.length; i += 3) {
      const x = P[i], y = P[i + 1], z = P[i + 2], a = Q[i], b = Q[i + 1], c = Q[i + 2];
      pos.push(e[0] * x + e[4] * y + e[8] * z + e[12], e[1] * x + e[5] * y + e[9] * z + e[13], e[2] * x + e[6] * y + e[10] * z + e[14]);
      const nx = m[0] * a + m[3] * b + m[6] * c, ny = m[1] * a + m[4] * b + m[7] * c, nz = m[2] * a + m[5] * b + m[8] * c;
      const l = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
      norm.push(nx / l, ny / l, nz / l);
      col.push(cr, cg, cb);
    }
    if (mp) {
      while (this.pb.length < base * 4) this.pb.push(0);
      for (let i = 0; i < P.length; i += 3) this.pb.push(mp[1], mp[2], mp[3], 0);
    }
    if (g.uv) {
      while (this.uv.length < base * 2) this.uv.push(0);
      for (let i = 0; i < g.uv.length; i++) this.uv.push(g.uv[i]);
    }
    for (let k = 0; k < g.idx.length; k++) idx.push(base + g.idx[k]);
    return this;
  }
  // Матрица из позиции, поворота (ry — рыскание, rx, rz) и масштаба
  static mat(x, y, z, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1, order = 'YXZ') {
    _e.set(rx, ry, rz, order);
    _q.setFromEuler(_e);
    return _m.compose(_p.set(x, y, z), _q, _s.set(sx, sy, sz));
  }
  box(w, h, d, x, y, z, color, ry = 0, rx = 0, rz = 0, jitter = 0.06) {
    if (GeoBuilder.low && Math.max(w, h, d) < 0.035) return this;
    const g = prim('box', () => new THREE.BoxGeometry(1, 1, 1));
    return this.add(g, GeoBuilder.mat(x, y, z, rx, ry, rz, w, h, d), color, jitter);
  }
  cyl(rTop, rBot, h, seg, x, y, z, color, rx = 0, ry = 0, rz = 0, jitter = 0.05) {
    if (GeoBuilder.low) {
      if (Math.max(rTop, rBot) < 0.013 && h < 0.06) return this;
      seg = lowSeg(seg);
    }
    const key = 'cyl' + seg + '_' + (rTop / rBot).toFixed(3);
    const g = prim(key, () => new THREE.CylinderGeometry(rTop / rBot, 1, 1, seg, 1));
    return this.add(g, GeoBuilder.mat(x, y, z, rx, ry, rz, rBot, h, rBot), color, jitter);
  }
  sphere(r, x, y, z, color, sx = 1, sy = 1, sz = 1, detail = 1, jitter = 0.05) {
    if (GeoBuilder.low) {
      if (r * Math.max(sx, sy, sz) < 0.02) return this;
      detail = Math.max(0, detail - 1);
    }
    const g = prim('ico' + detail, () => {
      const q = new THREE.IcosahedronGeometry(1, detail);
      q.setAttribute('normal', q.attributes.position.clone()); // у единичного шара нормаль равна точке — грани не видны
      return q;
    });
    return this.add(g, GeoBuilder.mat(x, y, z, 0, 0, 0, r * sx, r * sy, r * sz), color, jitter);
  }
  // Полусфера (купол) — для касок
  dome(r, x, y, z, color, sx = 1, sy = 1, sz = 1, seg = 8) {
    if (GeoBuilder.low) seg = Math.max(6, lowSeg(seg));
    const g = prim('dome' + seg, () => new THREE.SphereGeometry(1, seg, Math.max(3, seg / 2 | 0), 0, TAU, 0, Math.PI / 2));
    return this.add(g, GeoBuilder.mat(x, y, z, 0, 0, 0, r * sx, r * sy, r * sz), color, 0.03);
  }
  rock(r, x, y, z, color, sx = 1, sy = 1, sz = 1, ry = 0) {
    // Валун: у шара срезаны бока случайными плоскостями и добавлены неровности; пять разных форм
    const k = Math.abs(Math.round(x * 7.3 + z * 3.1)) % 5, d = GeoBuilder.low || r < 0.3 ? 1 : r < 0.75 ? 2 : 3;
    return this.add(prim('rock' + k + d, () => rockGeo(k, d)), GeoBuilder.mat(x, y, z, 0.12, ry, 0.08, r * sx * 1.12, r * sy * 1.12, r * sz * 1.12), color, 0.1);
  }
  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.norm, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    if (this.uv.length) g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    if (this.pb.length) { while (this.pb.length < this.vertexCount * 4) this.pb.push(0); g.setAttribute('aPbr', new THREE.Uint8BufferAttribute(this.pb, 4, true)); }
    g.setIndex(this.vertexCount > 65535 ? new THREE.Uint32BufferAttribute(this.idx, 1) : new THREE.Uint16BufferAttribute(this.idx, 1));
    g.computeBoundingSphere();
    return g;
  }
}
// Упрощённые модели для дальних объектов: внутри lowDetail(...) у цилиндров, шаров и тел вращения меньше граней,
// а мелочь вроде пуговиц и винтов пропускается
GeoBuilder.low = false;
export const lowSeg = (seg) => (GeoBuilder.low ? Math.max(5, Math.round(seg * 0.42)) : seg);
export function lowDetail(fn) {
  GeoBuilder.low = true;
  try { return fn(); } finally { GeoBuilder.low = false; }
}

// Пересечения луча
export function raySphere(ox, oy, oz, dx, dy, dz, cx, cy, cz, r) {
  const lx = cx - ox, ly = cy - oy, lz = cz - oz;
  const tc = lx * dx + ly * dy + lz * dz;
  if (tc < 0) return -1;
  const d2 = lx * lx + ly * ly + lz * lz - tc * tc;
  const r2 = r * r;
  if (d2 > r2) return -1;
  const t = tc - Math.sqrt(r2 - d2);
  return t < 0 ? 0 : t;
}
// Луч против капсулы (отрезок a-b с радиусом r). Возвращает приблизительное t или -1
export function rayCapsule(ox, oy, oz, dx, dy, dz, ax, ay, az, bx, by, bz, r) {
  const vx = bx - ax, vy = by - ay, vz = bz - az;
  const wx = ox - ax, wy = oy - ay, wz = oz - az;
  const B = dx * vx + dy * vy + dz * vz;
  const C = vx * vx + vy * vy + vz * vz;
  const D = dx * wx + dy * wy + dz * wz;
  const E = vx * wx + vy * wy + vz * wz;
  const den = C - B * B;
  let s;
  if (den < 1e-6) s = 0;
  else s = clamp((E - B * D) / den, 0, 1);
  let t = B * s - D;
  if (t < 0) t = 0;
  s = C > 0 ? clamp((wx + dx * t) * vx / C + (wy + dy * t) * vy / C + (wz + dz * t) * vz / C, 0, 1) : 0;
  t = Math.max(0, (ax + vx * s - ox) * dx + (ay + vy * s - oy) * dy + (az + vz * s - oz) * dz);
  const px = ox + dx * t - (ax + vx * s), py = oy + dy * t - (ay + vy * s), pz = oz + dz * t - (az + vz * s);
  const d2 = px * px + py * py + pz * pz;
  if (d2 > r * r) return -1;
  return Math.max(0, t - Math.sqrt(r * r - d2));
}
// Расстояние от точки до луча-отрезка (для свиста пуль)
export function pointSegDist3(px, py, pz, ox, oy, oz, dx, dy, dz, len) {
  let t = (px - ox) * dx + (py - oy) * dy + (pz - oz) * dz;
  t = clamp(t, 0, len);
  const x = ox + dx * t - px, y = oy + dy * t - py, z = oz + dz * t - pz;
  return Math.sqrt(x * x + y * y + z * z);
}

export function fmtTime(s) {
  s = Math.max(0, Math.floor(s));
  return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
}
