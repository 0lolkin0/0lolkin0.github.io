// Мир: рельеф (сетка высот 1 м), окопы, воронки, постройки, коллайдеры, лучи, навигационная сетка и миникарта
import * as THREE from './three.module.min.js';
import { GeoBuilder, Noise2D, rng, clamp, smoothstep, lerp, segDist, TAU } from './util.js';
import { themeAt } from './maps.js';
import { limb, lathe } from './models.js';
import { LodField, splitGeometry, partGeometry } from './lod.js';
import { rimHeight, Horizon } from './horizon.js';
import { CLAY, EXTRA, EXTRA_FP, EXTRA_TREES, railLine, buildRails } from './desert.js';
import { Ruin, TOUGH } from './ruin.js';

const _dry = new THREE.Color(0x9a9263), _fq = new THREE.Quaternion(), _fa = new THREE.Vector3(), _fm = new THREE.Matrix4(), _fp = new THREE.Vector3();
export const HALF = 150, SIZE = 300, PLAY = 141;
const N = 300, V = N + 1;
const G = 10, GN = SIZE / G; // сетка коллайдеров
export const NAVC = 1, NAVN = SIZE / NAVC;
export const STEP = 0.5; // на сколько можно шагнуть вверх без прыжка
const BLOCK = 255;

// Раскладывает статику по материалам (камень, кирпич, дерево...) по цвету примитива
class MultiBuilder {
  constructor(kindOf) { this.kindOf = kindOf; this.b = {}; }
  get(color) { const k = this.kindOf(color); return this.b[k] || (this.b[k] = new GeoBuilder()); }
  add(g, m, color, j) { this.get(color).add(g, m, color, j); return this; }
  box(w, h, d, x, y, z, color, ...r) { this.get(color).box(w, h, d, x, y, z, color, ...r); return this; }
  cyl(a, b, h, seg, x, y, z, color, ...r) { this.get(color).cyl(a, b, h, seg, x, y, z, color, ...r); return this; }
  sphere(rad, x, y, z, color, ...r) { this.get(color).sphere(rad, x, y, z, color, ...r); return this; }
  dome(rad, x, y, z, color, ...r) { this.get(color).dome(rad, x, y, z, color, ...r); return this; }
  rock(rad, x, y, z, color, ...r) { this.get(color).rock(rad, x, y, z, color, ...r); return this; }
  get vertexCount() { let n = 0; for (const k in this.b) n += this.b[k].vertexCount; return n; }
}
// Оттенок листвы по породам (умножается на цвета листвы темы)
const LEAF_TINT = { palm: [1.0, 1.06, 0.8], birch: [1.3, 1.18, 0.55], willow: [0.92, 1.08, 0.72], bush: [0.9, 1.0, 0.8], spruce: [0.72, 0.9, 0.8], sapling: [1.08, 1.12, 0.78] };
// Высота и радиус кроны по породам — для отсечения невидимых
const TREE_SIZE = { palm: [9.2, 3.6], cactus: [2.4, 1.4], dead: [6.6, 2.6], poplar: [9.6, 2], oak: [8.2, 4], pine: [11.2, 2.8], spruce: [10.4, 2.6], birch: [8.6, 2.6], willow: [7.6, 4.4], bush: [2.2, 1.8], sapling: [3.8, 1.3], deadpine: [7.6, 1.3] };
const HAY = 0x9d9070, IRON_K = 0x4a4640, BOULDER = 0x84827d, TENT = {};
let CARD = null; // карточка листвы
// Еловая лапа длиной 1: выгнута и свисает к концу, края опущены. Вдоль развёртки сверху вниз — от ствола к кончику
const BOUGH = [];
function boughGeo(low) {
  if (BOUGH[+low]) return BOUGH[+low];
  const n = low ? 1 : 2, pos = [], nor = [], uv = [], idx = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n, y = 0.1 * t - 0.36 * t * t;
    for (const s of low ? [-1, 1] : [-1, 0, 1]) { pos.push(s * 0.5, y - Math.abs(s) * 0.13 * (0.4 + t), t); nor.push(0, 1, 0); uv.push(s * 0.5 + 0.5, 1 - t); }
  }
  const c = low ? 2 : 3;
  for (let i = 0; i < n; i++) for (let k = 0; k < c - 1; k++) { const a = i * c + k, b = a + 1, d = a + c, e = d + 1; idx.push(a, d, b, b, d, e); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx); g.userData.uv = true;
  return (BOUGH[+low] = g);
}
const MAT_OPTS = {
  stone: { scale: 0.33, roughness: 0.92 }, brick: { scale: 0.5, roughness: 0.9 }, wood: { scale: 0.55, roughness: 0.85 },
  hay: { scale: 0.7, roughness: 1 }, roof: { scale: 0.5, roughness: 0.78 }, cloth: { scale: 1.3, roughness: 0.97 }, concrete: { scale: 0.4, roughness: 0.95 },
  boulder: { scale: 0.36, roughness: 0.95, bump: 1.2 }, metal: { scale: 0.9, roughness: 0.55, metalness: 0.35 }, adobe: { scale: 0.3, roughness: 0.96 }, sandstone: { scale: 0.42, roughness: 0.93, bump: 0.5 }, bark: { scale: 0.9, roughness: 0.95 },
  leaves: { scale: 0.7, roughness: 0.9, env: 0.35, instColor: true }, plain: { tex: 'concrete', strength: 0.35, key: 'plain' },
};

// Мешок с песком: подушка с плоскими боками и стянутыми концами
let BAG = null;
export function bagGeo() {
  const rings = [[-1, 0.42], [-0.72, 0.96], [0.72, 0.96], [1, 0.42]], n = 8, pos = [], nor = [], idx = [];
  const sq = (v, e) => Math.sign(v) * Math.pow(Math.abs(v), e);
  for (const [x, k] of rings) for (let i = 0; i < n; i++) {
    const a = ((i + 0.5) / n) * TAU, y = sq(Math.sin(a), 0.72) * k, z = sq(Math.cos(a), 0.72) * k;
    pos.push(x, y, z);
    const nx = Math.abs(x) === 1 ? x * 0.9 : x * 0.35, l = Math.hypot(nx, y, z);
    nor.push(nx / l, y / l, z / l);
  }
  for (let r = 0; r < rings.length - 1; r++) for (let i = 0; i < n; i++) {
    const a = r * n + i, b = r * n + ((i + 1) % n), c = a + n, d = b + n;
    idx.push(a, c, b, b, c, d);
  }
  for (let i = 1; i < n - 1; i++) { idx.push(0, i, i + 1); const t = (rings.length - 1) * n; idx.push(t, t + i + 1, t + i); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setIndex(idx);
  return g;
}

function hashStr(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return h >>> 0; }
const lin2srgb = (v) => (v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055);

export class World {
  constructor(def, quality = 1, gfx = null, time = 'day') {
    this.def = def; this.time = time;
    this.gfx = gfx;
    this.theme = themeAt(def.theme, time);
    this.quality = quality;
    const seed = hashStr(def.id);
    this.rand = rng(seed);
    this.noise = new Noise2D(seed);
    this.colliders = [];
    this.cells = Array.from({ length: GN * GN }, () => []);
    this.stamp = 1;
    this.sb = null;
    this.footprints = [];
    this.craters = [];
    this.wireSegs = [];
    this.smokers = [];
    this.fires = [];
    this.windmills = [];
    this.trees = [];
    this.puddles = [];
    this.pieces = [];
    this.pieceCells = Array.from({ length: GN * GN }, () => []);
    this.kindMesh = {};
    this.falling = [];
    this.group = new THREE.Group();
    this.C = {};
    for (const k of ['stone', 'brick', 'roof', 'wood', 'woodDark', 'canvas']) this.C[k] = this.theme[k];
    this.desert = def.theme === 'desert';
    this.bagCol = def.theme === 'winter' ? 0xa79f8a : this.desert ? 0xb0a07c : 0x8d8369;
    this.rails = [];
    this.sb = new MultiBuilder(this.kindMap());
    this.ruin = new Ruin(this);

    this.genTerrain();
    this.buildStructures();
    buildRails(this);
    this.buildTrenchProps();
    this.buildWires();
    this.buildHQs();
    this.buildFlagPoles();
    this.buildTrees();
    this.buildRocks();
    this.buildForestProps();
    this.buildCampfires();
    this.buildMeshes();
    this.ruin.link();
    this.buildNav();
    this.buildMinimap();
  }

  // ---------- Рельеф ----------
  baseHeight(x, z) {
    const d = this.def, n = this.noise;
    let h = n.fbm(x * 0.009 + 13.1, z * 0.009 - 7.3, 4) * d.noiseAmp;
    h += n.fbm(x * 0.045 + 101, z * 0.045 + 33, 2) * 0.45;
    for (const hl of d.hills) {
      const dx = x - hl.x, dz = z - hl.z;
      h += hl.h * Math.exp(-(dx * dx + dz * dz) / (hl.r * hl.r));
    }
    // Дюны: пологий наветренный склон и крутой подветренный, гребни слегка извиваются
    if (d.dunes) {
      const u = (x * 0.82 + z * 0.57 + n.get(x * 0.016 + 5, z * 0.016 - 9) * 16) / 27, f = u - Math.floor(u);
      const s = f < 0.72 ? smoothstep(0, 0.72, f) : 1 - smoothstep(0.72, 1, f);
      h += s * d.dunes * smoothstep(0.05, 0.6, n.get(x * 0.011 - 31, z * 0.011 + 17) * 0.5 + 0.35 + smoothstep(70, 130, Math.abs(x)) * 0.5);
    }
    const e = Math.max(Math.abs(x), Math.abs(z)) - (PLAY - 3);
    if (e > 0) h += rimHeight(n, d.theme, x, z, e);
    return h;
  }
  footprintOf(st) {
    switch (st.t) {
      case 'house': case 'barn': case 'cabin': case 'shed': return [st.w / 2 + 1.2, st.d / 2 + 1.2, 4];
      case 'church': return [7.5, 14, 6];
      case 'chapel': return [5, 8, 5];
      case 'windmill': return [4.5, 4.5, 5];
      case 'bunker': return [st.w / 2 + 1.5, st.d / 2 + 1.5, 3];
      case 'blockhouse': return [6.5, 6.5, 5];
      case 'fort': return [19, 19, 9];
      case 'gun': case 'cart': case 'tankwreck': case 'logs': return [3, 3, 2];
      case 'tent': return [3, 3, 2];
      case 'tower': return [2.4, 2.4, 2];
      default: return EXTRA_FP[st.t] ? EXTRA_FP[st.t](st) : null;
    }
  }
  genTerrain() {
    const def = this.def;
    const H = (this.H = new Float32Array(V * V));
    for (let j = 0; j < V; j++) for (let i = 0; i < V; i++) H[j * V + i] = this.baseHeight(i - HALF, j - HALF);

    // Выравниваем площадки под постройками и штабами
    const flats = [];
    const pads = (def.pads || []).map((p) => ({ ...p, target: this.baseHeight(p.x, p.z) }));
    for (const p of pads) flats.push({ x: p.x, z: p.z, hw: p.w / 2, hd: p.d / 2, m: p.m || 9, c: 1, s: 0, target: p.target });
    for (const st of def.structures) {
      const fp = this.footprintOf(st);
      if (!fp) continue;
      const yaw = st.yaw || 0;
      let target = this.baseHeight(st.x, st.z);
      if (st.t === 'fort') target += 0.3;
      const pad = pads.find((p) => Math.abs(st.x - p.x) < p.w / 2 && Math.abs(st.z - p.z) < p.d / 2);
      if (pad) target = pad.target;
      flats.push({ x: st.x, z: st.z, hw: fp[0], hd: fp[1], m: fp[2], c: Math.cos(yaw), s: Math.sin(yaw), target });
      this.footprints.push({ x: st.x, z: st.z, r: Math.hypot(fp[0], fp[1]) });
    }
    for (const hq of def.hq) {
      flats.push({ x: hq.x, z: hq.z, hw: 22, hd: 12, m: 10, c: 1, s: 0, target: this.baseHeight(hq.x, hq.z) });
      this.footprints.push({ x: hq.x, z: hq.z, r: 24 });
    }
    for (const f of flats) {
      const R = Math.hypot(f.hw, f.hd) + f.m;
      this.forEachVertex(f.x - R, f.z - R, f.x + R, f.z + R, (k, x, z) => {
        const dx = x - f.x, dz = z - f.z;
        const lx = dx * f.c - dz * f.s, lz = dx * f.s + dz * f.c;
        const ox = Math.max(Math.abs(lx) - f.hw, 0), oz = Math.max(Math.abs(lz) - f.hd, 0);
        const w = 1 - smoothstep(0, f.m, Math.hypot(ox, oz));
        if (w > 0) H[k] = lerp(H[k], f.target, w);
      });
    }
    // Сухое русло: широкая промоина с пологими берегами
    this.wadiDist = null;
    if (def.wadi) {
      const W = (this.wadiDist = new Float32Array(V * V).fill(99)), { pts, w, d } = def.wadi;
      this.forLine(pts, w + 2, (k, x, z, q) => { const e = q + this.noise.get(x * 0.09 + 3, z * 0.09) * 2.4; if (e < W[k]) W[k] = Math.max(0, e); });
      for (let k = 0; k < V * V; k++) if (W[k] < w) H[k] -= d * (1 - smoothstep(w * 0.42, w, W[k]));
    }
    // Железнодорожная насыпь: ровная сверху, с откосами
    for (const rl of def.rails || []) {
      const line = railLine(rl.pts, (x, z) => this.height(x, z)), D = new Float32Array(V * V).fill(99), Y = new Float32Array(V * V);
      for (let i = 0; i + 1 < line.length; i++) {
        const a = line[i], b = line[i + 1];
        this.forLine([[a.x, a.z], [b.x, b.z]], 5, (k, x, z, q) => {
          if (q >= D[k]) return;
          const dx = b.x - a.x, dz = b.z - a.z, t = clamp(((x - a.x) * dx + (z - a.z) * dz) / (dx * dx + dz * dz || 1), 0, 1);
          D[k] = q; Y[k] = lerp(a.y, b.y, t);
        });
      }
      for (let k = 0; k < V * V; k++) if (D[k] < 5) H[k] = lerp(H[k], Y[k] - 0.06, 1 - smoothstep(1.7, 4.8, D[k]));
      this.rails.push({ ...rl, line });
    }
    const B = (this.B = new Float32Array(H));

    // Воронки
    const r = this.rand;
    const cr = def.craters;
    let tries = 0;
    while (this.craters.length < cr.count && tries++ < cr.count * 20) {
      const x = r.range(-PLAY + 6, PLAY - 6), z = r.range(cr.zMin, cr.zMax);
      const rad = r.range(2.2, 6.2);
      if (this.nearFootprint(x, z, rad + 1.5) || this.nearRail(x, z, rad + 4)) continue;
      this.craters.push({ x, z, r: rad, d: rad * r.range(0.28, 0.42) });
    }
    for (const c of this.craters) {
      const R = c.r * 1.7;
      this.forEachVertex(c.x - R, c.z - R, c.x + R, c.z + R, (k, x, z) => {
        const d = Math.hypot(x - c.x, z - c.z);
        let v = 0;
        if (d < c.r) v -= c.d * (1 - (d / c.r) * (d / c.r));
        const q = (d - c.r) / (0.32 * c.r);
        v += c.d * 0.28 * Math.exp(-q * q);
        H[k] += v;
      });
    }

    // Окопы: держим минимальное расстояние до осевых линий
    const T = new Float32Array(V * V).fill(99);
    this.trenchSegs = [];
    for (const tr of def.trenches) {
      for (let s = 0; s + 1 < tr.pts.length; s++) {
        const [ax, az] = tr.pts[s], [bx, bz] = tr.pts[s + 1];
        this.trenchSegs.push({ ax, az, bx, bz, side: tr.side });
        const m = 4;
        this.forEachVertex(Math.min(ax, bx) - m, Math.min(az, bz) - m, Math.max(ax, bx) + m, Math.max(az, bz) + m, (k, x, z) => {
          const d = segDist(x, z, ax, az, bx, bz);
          if (d < T[k]) T[k] = d;
        });
      }
    }
    const tw = 0.95, slope = 1.15, depth = 1.9;
    for (let k = 0; k < V * V; k++) {
      const d = T[k];
      if (d > 4) continue;
      const prof = d < tw ? 1 : 1 - smoothstep(tw, tw + slope, d);
      let bump = 0;
      if (d > tw + 0.9 && d < tw + 2.9) bump = 0.38 * Math.sin((Math.PI * (d - tw - 0.9)) / 2.0);
      H[k] = H[k] - depth * prof + (prof < 0.02 ? bump : 0);
    }
    this.trenchDist = T;

    let maxH = -1e9;
    for (let k = 0; k < V * V; k++) if (H[k] > maxH) maxH = H[k];
    this.maxH = maxH + 1;
  }
  forEachVertex(x0, z0, x1, z1, fn) {
    const i0 = clamp(Math.floor(x0 + HALF), 0, N), i1 = clamp(Math.ceil(x1 + HALF), 0, N);
    const j0 = clamp(Math.floor(z0 + HALF), 0, N), j1 = clamp(Math.ceil(z1 + HALF), 0, N);
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) fn(j * V + i, i - HALF, j - HALF);
  }
  // Вершины не дальше R от ломаной: fn(индекс, x, z, расстояние)
  forLine(pts, R, fn) {
    for (let s = 0; s + 1 < pts.length; s++) {
      const [ax, az] = pts[s], [bx, bz] = pts[s + 1];
      this.forEachVertex(Math.min(ax, bx) - R, Math.min(az, bz) - R, Math.max(ax, bx) + R, Math.max(az, bz) + R, (k, x, z) => {
        const q = segDist(x, z, ax, az, bx, bz);
        if (q < R) fn(k, x, z, q);
      });
    }
  }
  nearRail(x, z, pad) {
    for (const r of this.rails) for (const p of r.line) if ((p.x - x) ** 2 + (p.z - z) ** 2 < pad * pad) return true;
    return false;
  }
  nearFootprint(x, z, pad) {
    for (const f of this.footprints) if (Math.hypot(x - f.x, z - f.z) < f.r + pad) return true;
    return false;
  }
  height(x, z) {
    let fx = x + HALF, fz = z + HALF;
    fx = fx < 0 ? 0 : fx > N - 1e-4 ? N - 1e-4 : fx;
    fz = fz < 0 ? 0 : fz > N - 1e-4 ? N - 1e-4 : fz;
    const i = fx | 0, j = fz | 0, u = fx - i, v = fz - j;
    const H = this.H, k = j * V + i;
    if (u + v <= 1) {
      const h00 = H[k];
      return h00 + (H[k + 1] - h00) * u + (H[k + V] - h00) * v;
    }
    const h11 = H[k + V + 1];
    return h11 + (H[k + V] - h11) * (1 - u) + (H[k + 1] - h11) * (1 - v);
  }
  normalAt(x, z, out) {
    const hx = this.height(x + 0.5, z) - this.height(x - 0.5, z);
    const hz = this.height(x, z + 0.5) - this.height(x, z - 0.5);
    out.set(-hx, 1, -hz).normalize();
    return out;
  }
  inTrench(x, z) {
    const i = clamp(Math.round(x + HALF), 0, N), j = clamp(Math.round(z + HALF), 0, N);
    return this.trenchDist[j * V + i] < 1.4;
  }

  // ---------- Коллайдеры ----------
  addBox(x, z, y0, y1, hx, hz, yaw = 0, mat = 'stone') {
    const c = Math.cos(yaw), s = Math.sin(yaw);
    const col = { kind: 0, x, z, y: y0, top: y1, hx, hz, c, s, mat, st: 0 };
    col.ex = Math.abs(c) * hx + Math.abs(s) * hz;
    col.ez = Math.abs(s) * hx + Math.abs(c) * hz;
    this.insert(col);
    return col;
  }
  addCyl(x, z, y0, y1, r, mat = 'wood') {
    const col = { kind: 1, x, z, y: y0, top: y1, r, ex: r, ez: r, mat, st: 0 };
    this.insert(col);
    return col;
  }
  insert(col) {
    this.colliders.push(col);
    const i0 = clamp(Math.floor((col.x - col.ex + HALF) / G), 0, GN - 1), i1 = clamp(Math.floor((col.x + col.ex + HALF) / G), 0, GN - 1);
    const j0 = clamp(Math.floor((col.z - col.ez + HALF) / G), 0, GN - 1), j1 = clamp(Math.floor((col.z + col.ez + HALF) / G), 0, GN - 1);
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) this.cells[j * GN + i].push(col);
  }
  // Видимый и твёрдый блок: w — по локальной X, d — по локальной Z, y — низ
  solid(w, h, d, x, y, z, yaw, color, mat = 'stone', jitter = 0.07) {
    this.sb.box(w, h, d, x, y + h / 2, z, color, yaw, 0, 0, jitter);
    return this.addBox(x, z, y, y + h, w / 2, d / 2, yaw, mat);
  }
  forNear(x, z, r, fn) {
    const st = ++this.stamp;
    const i0 = clamp(Math.floor((x - r + HALF) / G), 0, GN - 1), i1 = clamp(Math.floor((x + r + HALF) / G), 0, GN - 1);
    const j0 = clamp(Math.floor((z - r + HALF) / G), 0, GN - 1), j1 = clamp(Math.floor((z + r + HALF) / G), 0, GN - 1);
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const cell = this.cells[j * GN + i];
      for (let k = 0; k < cell.length; k++) {
        const c = cell[k];
        if (c.st === st || c.dead) continue;
        c.st = st;
        if (Math.abs(c.x - x) > c.ex + r || Math.abs(c.z - z) > c.ez + r) continue;
        if (fn(c) === false) return;
      }
    }
  }
  // Выталкивание круга (солдат, танк). Возвращает самый высокий упёршийся коллайдер в out.block
  pushCircle(pos, r, footY, headY, out) {
    out.block = null;
    out.hits = 0;
    this.forNear(pos.x, pos.z, r + 0.5, (c) => {
      if (c.top <= footY + STEP || c.y >= headY) return;
      if (c.kind === 0) {
        const dx = pos.x - c.x, dz = pos.z - c.z;
        let lx = dx * c.c - dz * c.s, lz = dx * c.s + dz * c.c;
        const qx = clamp(lx, -c.hx, c.hx), qz = clamp(lz, -c.hz, c.hz);
        const ex = lx - qx, ez = lz - qz;
        const d2 = ex * ex + ez * ez;
        if (d2 >= r * r) return;
        if (d2 > 1e-8) {
          const d = Math.sqrt(d2), k = (r - d) / d;
          lx += ex * k; lz += ez * k;
        } else {
          const px = c.hx - Math.abs(lx), pz = c.hz - Math.abs(lz);
          if (px < pz) lx = (lx < 0 ? -1 : 1) * (c.hx + r);
          else lz = (lz < 0 ? -1 : 1) * (c.hz + r);
        }
        pos.x = c.x + lx * c.c + lz * c.s;
        pos.z = c.z - lx * c.s + lz * c.c;
      } else {
        const dx = pos.x - c.x, dz = pos.z - c.z;
        const rr = r + c.r, d2 = dx * dx + dz * dz;
        if (d2 >= rr * rr) return;
        const d = Math.sqrt(d2) || 1e-3;
        pos.x = c.x + (dx / d) * rr;
        pos.z = c.z + (dz / d) * rr;
      }
      out.hits++;
      if (!out.block || c.top > out.block.top) out.block = c;
    });
    return out;
  }
  // Пол под ногами: рельеф или верх ящика/стены (если не выше шага). min — не замечать предметы уже этого (стволы, столбы)
  groundAt(x, z, y, min = 0) {
    let g = this.height(x, z);
    const i = clamp(Math.floor((x + HALF) / G), 0, GN - 1), j = clamp(Math.floor((z + HALF) / G), 0, GN - 1);
    const cell = this.cells[j * GN + i];
    for (let k = 0; k < cell.length; k++) {
      const c = cell[k];
      if (c.dead || c.top <= g || c.top > y + STEP || (min && (c.kind === 0 ? Math.max(c.hx, c.hz) : c.r) < min)) continue;
      if (c.kind === 0) {
        const dx = x - c.x, dz = z - c.z;
        const lx = dx * c.c - dz * c.s, lz = dx * c.s + dz * c.c;
        if (Math.abs(lx) <= c.hx + 0.05 && Math.abs(lz) <= c.hz + 0.05) g = c.top;
      } else if ((x - c.x) ** 2 + (z - c.z) ** 2 <= c.r * c.r) g = c.top;
    }
    return g;
  }
  // Есть ли над точкой крыша или перекрытие
  roofed(x, z, y) { return this.groundAt(x, z, 60) - y > 1.55; }
  // Есть ли что-то твёрдое в точке (для проверки точек появления)
  blockedAt(x, z, y, r = 0.5) {
    let hit = false;
    this.forNear(x, z, r, (c) => {
      if (c.top <= y + STEP || c.y >= y + 1.8) return;
      if (c.kind === 0) {
        const dx = x - c.x, dz = z - c.z;
        const lx = dx * c.c - dz * c.s, lz = dx * c.s + dz * c.c;
        if (Math.abs(lx) < c.hx + r && Math.abs(lz) < c.hz + r) { hit = true; return false; }
      } else if (Math.hypot(x - c.x, z - c.z) < c.r + r) { hit = true; return false; }
    });
    return hit;
  }

  // ---------- Лучи ----------
  rayCollider(c, ox, oy, oz, dx, dy, dz, maxT, out) {
    if (c.kind === 0) {
      const rx = ox - c.x, rz = oz - c.z;
      const lox = rx * c.c - rz * c.s, loz = rx * c.s + rz * c.c;
      const ldx = dx * c.c - dz * c.s, ldz = dx * c.s + dz * c.c;
      const hy = (c.top - c.y) / 2, cy = c.y + hy, loy = oy - cy;
      let tmin = 0, tmax = maxT, ax = 0;
      // X
      if (Math.abs(ldx) < 1e-9) { if (lox < -c.hx || lox > c.hx) return -1; }
      else {
        let t1 = (-c.hx - lox) / ldx, t2 = (c.hx - lox) / ldx, sg = -1;
        if (t1 > t2) { const t = t1; t1 = t2; t2 = t; sg = 1; }
        if (t1 > tmin) { tmin = t1; ax = 1 * sg; }
        if (t2 < tmax) tmax = t2;
        if (tmin > tmax) return -1;
      }
      if (Math.abs(dy) < 1e-9) { if (loy < -hy || loy > hy) return -1; }
      else {
        let t1 = (-hy - loy) / dy, t2 = (hy - loy) / dy, sg = -1;
        if (t1 > t2) { const t = t1; t1 = t2; t2 = t; sg = 1; }
        if (t1 > tmin) { tmin = t1; ax = 2 * sg; }
        if (t2 < tmax) tmax = t2;
        if (tmin > tmax) return -1;
      }
      if (Math.abs(ldz) < 1e-9) { if (loz < -c.hz || loz > c.hz) return -1; }
      else {
        let t1 = (-c.hz - loz) / ldz, t2 = (c.hz - loz) / ldz, sg = -1;
        if (t1 > t2) { const t = t1; t1 = t2; t2 = t; sg = 1; }
        if (t1 > tmin) { tmin = t1; ax = 3 * sg; }
        if (t2 < tmax) tmax = t2;
        if (tmin > tmax) return -1;
      }
      if (tmin <= 0 && ax === 0) return -1; // начало внутри — пропускаем
      if (out) {
        let nx = 0, ny = 0, nz = 0;
        const a = Math.abs(ax), sg = ax > 0 ? 1 : -1;
        if (a === 1) nx = sg; else if (a === 2) ny = sg; else nz = sg;
        // ось a выбрана по входу: нормаль смотрит против луча
        if (a === 1) nx = -Math.sign(ldx); else if (a === 2) ny = -Math.sign(dy); else nz = -Math.sign(ldz);
        out.nx = nx * c.c + nz * c.s; out.ny = ny; out.nz = -nx * c.s + nz * c.c;
      }
      return tmin;
    }
    // Цилиндр
    const rx = ox - c.x, rz = oz - c.z;
    const a = dx * dx + dz * dz;
    if (a < 1e-9) return -1;
    const b = rx * dx + rz * dz, cc = rx * rx + rz * rz - c.r * c.r;
    const disc = b * b - a * cc;
    if (disc < 0) return -1;
    const t = (-b - Math.sqrt(disc)) / a;
    if (t < 0 || t > maxT) return -1;
    const y = oy + dy * t;
    if (y < c.y || y > c.top) return -1;
    if (out) {
      const nx = rx + dx * t, nz = rz + dz * t, l = Math.hypot(nx, nz) || 1;
      out.nx = nx / l; out.ny = 0; out.nz = nz / l;
    }
    return t;
  }
  // Луч по миру: возвращает расстояние (Infinity — мимо). out: nx, ny, nz, mat, terrain
  raycast(ox, oy, oz, dx, dy, dz, maxD, out) {
    let best = maxD, hit = false;
    const tmp = this._rtmp || (this._rtmp = {});
    const st = ++this.stamp;
    let gx = Math.floor((ox + HALF) / G), gz = Math.floor((oz + HALF) / G);
    const sx = dx > 0 ? 1 : -1, sz = dz > 0 ? 1 : -1;
    const tdx = Math.abs(dx) > 1e-9 ? G / Math.abs(dx) : Infinity;
    const tdz = Math.abs(dz) > 1e-9 ? G / Math.abs(dz) : Infinity;
    let tmx = Math.abs(dx) > 1e-9 ? ((gx + (dx > 0 ? 1 : 0)) * G - HALF - ox) / dx : Infinity;
    let tmz = Math.abs(dz) > 1e-9 ? ((gz + (dz > 0 ? 1 : 0)) * G - HALF - oz) / dz : Infinity;
    let tcell = 0;
    for (let guard = 0; guard < 200; guard++) {
      if (gx >= 0 && gz >= 0 && gx < GN && gz < GN) {
        const cell = this.cells[gz * GN + gx];
        for (let k = 0; k < cell.length; k++) {
          const c = cell[k];
          if (c.st === st || c.dead) continue;
          c.st = st;
          const t = this.rayCollider(c, ox, oy, oz, dx, dy, dz, best, tmp);
          if (t >= 0 && t < best) {
            best = t; hit = true;
            if (out) { out.nx = tmp.nx; out.ny = tmp.ny; out.nz = tmp.nz; out.mat = c.mat; out.terrain = false; out.col = c; }
          }
        }
      } else if ((gx < 0 && sx < 0) || (gz < 0 && sz < 0) || (gx >= GN && sx > 0) || (gz >= GN && sz > 0)) break;
      tcell = Math.min(tmx, tmz);
      if (tcell > best) break;
      if (tmx < tmz) { gx += sx; tmx += tdx; } else { gz += sz; tmz += tdz; }
    }
    const tt = this.rayTerrain(ox, oy, oz, dx, dy, dz, best);
    if (tt >= 0 && tt < best) {
      best = tt; hit = true;
      if (out) {
        const n = this._n || (this._n = new THREE.Vector3());
        this.normalAt(ox + dx * tt, oz + dz * tt, n);
        out.nx = n.x; out.ny = n.y; out.nz = n.z; out.mat = 'dirt'; out.terrain = true; out.col = null;
      }
    }
    return hit ? best : Infinity;
  }
  rayTerrain(ox, oy, oz, dx, dy, dz, maxD) {
    const step = 0.8;
    let prevT = 0, prevD = oy - this.height(ox, oz);
    if (prevD < 0) return 0;
    for (let t = step; t <= maxD + step; t += step) {
      const tt = Math.min(t, maxD);
      const y = oy + dy * tt;
      if (dy > 0 && y > this.maxH) return -1;
      const d = y - this.height(ox + dx * tt, oz + dz * tt);
      if (d < 0) {
        let a = prevT, b = tt;
        for (let i = 0; i < 6; i++) {
          const m = (a + b) / 2;
          if (oy + dy * m - this.height(ox + dx * m, oz + dz * m) < 0) b = m; else a = m;
        }
        return a;
      }
      prevT = tt; prevD = d;
      if (tt >= maxD) break;
    }
    return -1;
  }
  los(ax, ay, az, bx, by, bz) {
    const dx = bx - ax, dy = by - ay, dz = bz - az;
    const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (d < 0.01) return true;
    return this.raycast(ax, ay, az, dx / d, dy / d, dz / d, d - 0.25, null) === Infinity;
  }
  inWire(x, z) {
    for (const w of this.wireSegs) {
      if (x < w.minx || x > w.maxx || z < w.minz || z > w.maxz) continue;
      if (segDist(x, z, w.ax, w.az, w.bx, w.bz) < 1.1) return true;
    }
    return false;
  }

  // ---------- Разрушения ----------
  // Разрушаемый кусок: вся геометрия и коллайдеры, построенные между beginPiece и endPiece
  beginPiece() {
    const snap = {};
    for (const k in this.sb.b) snap[k] = [this.sb.b[k].pos.length, this.sb.b[k].idx.length];
    this._pc = { snap, col0: this.colliders.length };
  }
  // o: strength (1 — дерево, 2 — мешки и низкие стены, 3 — стены домов), x, z, rad, y0, y1, color, house, soft, explosive
  endPiece(o) {
    const pc = this._pc;
    this._pc = null;
    const ranges = [];
    for (const k in this.sb.b) {
      const [a, i0] = pc.snap[k] || [0, 0], e = this.sb.b[k].pos.length;
      if (e > a) ranges.push({ kind: k, a, e, i0, i1: this.sb.b[k].idx.length });
    }
    const cols = this.colliders.slice(pc.col0);
    if (!ranges.length || (!cols.length && !o.soft && !o.block)) return null;
    const piece = { ranges, cols, dead: false, ...o };
    for (const c of cols) c.piece = piece;
    this.pieces.push(piece);
    const i = clamp(Math.floor((o.x + HALF) / G), 0, GN - 1), j = clamp(Math.floor((o.z + HALF) / G), 0, GN - 1);
    this.pieceCells[j * GN + i].push(piece);
    if (o.house) o.house.pieces.push(piece);
    return piece;
  }
  // Блок постройки: draw рисует геометрию и ставит столкновения. o: x, z, y0, y1, hw, hd (полуразмеры), yaw, color, tough — из чего.
  // void — рама или дверь: сама ничего не держит; need — на скольких блоках должна лежать; k — запас прочности
  blk(B, o, draw) {
    this.beginPiece();
    draw();
    const hp = TOUGH[o.tough] * (o.k || 1);
    return this.endPiece({ block: true, house: B, strength: o.tough === 'wood' ? 2 : 3, yaw: 0, rad: Math.hypot(o.hw, o.hd), hp, max: hp, ...o });
  }
  // Столб кладки, поделённый на блоки метра по полтора. Столкновение одно на весь столб, пока он цел. cap рисует верх последнего блока
  stack(B, x, z, yaw, w, d, y0, y1, color, tough, mat, o = {}) {
    const n = o.rows || Math.max(1, Math.round((y1 - y0) / 1.55)), h = (y1 - y0) / n, rows = [];
    for (let i = 0; i < n; i++) rows.push(this.blk(B, { x, z, y0: y0 + h * i, y1: y0 + h * (i + 1), hw: w / 2, hd: d / 2, yaw, color, tough, k: o.k, base: o.base && i === 0 }, () => {
      this.sb.box(w, h, d, x, y0 + h * (i + 0.5), z, color, yaw, 0, 0, 0.03);
      if (o.cap && i === n - 1) o.cap();
    }));
    this.joinCol(this.addBox(x, z, y0, y1, w / 2, d / 2, yaw, mat), rows);
    return rows;
  }
  joinCol(col, rows) { col.rows = rows; for (const p of rows) p.stack = col; return col; }
  // Башня из четвертей: в каждом поясе четыре блока. Выбили две — всё, что выше, валится в ту сторону
  quads(B, x, z, yaw, size, y0, y1, color, tough, n, top = null) {
    const c = Math.cos(yaw), si = Math.sin(yaw), q = size / 4, rows = Array.from({ length: n }, () => []);
    for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) this.stack(B, x + c * a * q + si * b * q, z - si * a * q + c * b * q, yaw, size / 2, size / 2, y0, y1, color, tough, 'stone', { rows: n, base: true }).forEach((p, i) => rows[i].push(p));
    const cap = top && this.blk(B, { x, z, y0: y1, y1: y1 + (top.h || 2), hw: size / 2, hd: size / 2, yaw, color: top.color || color, tough: top.tough || tough, need: 2 }, top.draw);
    (B.tower ||= []).push({ x, z, r: size / 2, rows, top: cap ? [cap] : [] });
    return cap;
  }
  forPieces(x, z, r, fn) {
    const R = r + 5;
    const i0 = clamp(Math.floor((x - R + HALF) / G), 0, GN - 1), i1 = clamp(Math.floor((x + R + HALF) / G), 0, GN - 1);
    const j0 = clamp(Math.floor((z - R + HALF) / G), 0, GN - 1), j1 = clamp(Math.floor((z + R + HALF) / G), 0, GN - 1);
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const cell = this.pieceCells[j * GN + i];
      for (let k = 0; k < cell.length; k++) if (!cell[k].dead) fn(cell[k]);
    }
  }
  // Кусок исчезает: его вершины стягиваются в точку под землёй, коллайдеры выключаются, проход открывается
  destroyPiece(pc, fx, fz) {
    if (pc.dead) return;
    if (pc.block) { this.ruin.knock(pc, fx ?? pc.x, (pc.y0 + pc.y1) / 2, fz ?? pc.z); if (pc.house) this.ruin.check(pc.house); return; }
    this.hidePiece(pc);
    if (pc.cols.length) this.navUpdate(pc.x - pc.rad - 3, pc.z - pc.rad - 3, pc.x + pc.rad + 3, pc.z + pc.rad + 3);
    if (this.onDestroy) this.onDestroy(pc, fx, fz);
  }
  // Вершины куска стягиваются в точку под землёй, столкновения выключаются
  hidePiece(pc) {
    pc.dead = true;
    for (const rg of pc.ranges) {
      const m = this.kindMesh[rg.kind];
      if (!m) continue;
      const attr = m.geometry.attributes.position, arr = attr.array;
      for (let i = rg.a; i < rg.e; i += 3) { arr[i] = pc.x; arr[i + 1] = -60; arr[i + 2] = pc.z; }
      attr.addUpdateRange(rg.a, rg.e - rg.a);
      attr.needsUpdate = true;
    }
    for (const c of pc.cols) c.dead = true;
  }
  // Взрыв: ломает укрытия и стены (по силе), валит деревья, оставляет воронку.
  // power: 1 — граната (дерево), 2 — средний (мешки, низкие стены), 3 — снаряд или бомба (стены домов)
  // keep — шанс, что прочный кусок или дерево устоит (взрывы ботов крушат не всё подряд, иначе к концу боя не остаётся укрытий)
  // dmg — урон взрыва: им же измеряется, что станет со стенами домов (их блоки — в ruin.js)
  blast(x, y, z, radius, power, crater = true, keep = 0, dmg = 0, by = null) {
    const list = [];
    if (dmg) this.ruin.blast(x, y, z, Math.max(1.2, radius * (power >= 3 ? 0.72 : 0.5)), dmg * (power >= 3 ? 2.3 : power === 2 ? 1.5 : 0.62) * (keep ? 0.22 : 1), by);
    this.forPieces(x, z, radius, (pc) => {
      if (pc.block || pc.strength > power) return;
      if (keep && pc.strength >= 2 && Math.random() < keep) return;
      const reach = radius * (pc.strength >= 3 ? 0.42 : pc.strength === 2 ? 0.55 : 0.7);
      if (Math.hypot(pc.x - x, pc.z - z) - pc.rad > reach) return;
      if (y < pc.y0 - reach || y > pc.y1 + reach) return;
      list.push(pc);
    });
    for (const pc of list) this.destroyPiece(pc, x, z);
    if (power >= 2) {
      const tr = [];
      this.forNear(x, z, radius * 0.5, (c) => { if (c.tree && !c.tree.fallen && Math.hypot(c.x - x, c.z - z) < radius * 0.5) tr.push(c.tree); });
      for (const t of tr) if (!keep || Math.random() >= keep) this.fellTree(t, t.x - x, t.z - z);
    }
    if (crater && y - this.height(x, z) < 1.5) {
      const cr = power <= 1 ? 1.3 : clamp(radius * 0.4, 1.4, 6);
      this.crater(x, z, cr, cr * 0.28);
    }
  }
  // Техника наехала на препятствие: валит дерево или ломает укрытие, если хватает массы
  crush(col, dx, dz, mass) {
    if (col.tree) {
      const tp = col.tree.type, need = tp === 'oak' || tp === 'willow' ? 3 : tp === 'sapling' || tp === 'cactus' ? 1 : 2;
      if (mass >= need) this.fellTree(col.tree, dx, dz);
    }
    else if (col.rows) { for (const p of col.rows.slice(0, 2)) if (p.strength <= mass) this.ramBlock(p, dx, dz); }
    else if (col.piece && col.piece.block) { if (col.piece.strength <= mass) this.ramBlock(col.piece, dx, dz); }
    else if (col.piece && col.piece.strength <= mass) this.destroyPiece(col.piece, col.x - dx, col.z - dz);
  }
  // Танк таранит стену: выбивает нижние блоки, верх рушится следом
  ramBlock(p, dx, dz) {
    if (p.dead) return;
    this.ruin.knock(p, p.x - dx * 2, p.y0 + 0.6, p.z - dz * 2);
    if (p.house) this.ruin.check(p.house);
  }
  // Пуля крупного калибра или осколок выбивает крошку: точка попадания, урон блоку
  chip(col, y, dmg, by) {
    const p = col && (col.rows ? col.rows.find((q) => !q.dead && y >= q.y0 - 0.05 && y <= q.y1 + 0.05) : col.piece);
    if (!p || !p.block || p.dead) return;
    if (this.ruin.hurt(p, dmg, p.x, y, p.z, by) && p.house) this.ruin.check(p.house, by);
  }
  // Заборы и прочее без коллайдеров ломаются, когда по ним проезжают
  crushAround(x, z, r) {
    let hit = null;
    this.forPieces(x, z, r, (pc) => { if (pc.soft && !pc.block && Math.hypot(pc.x - x, pc.z - z) < r + pc.rad) (hit ||= []).push(pc); });
    if (hit) for (const pc of hit) this.destroyPiece(pc, x, z);
  }
  // Воронка: продавливает рельеф, выворачивает землю, выжигает траву. Рядом с постройками остаётся только копоть
  crater(x, z, rad, depth) {
    if (this.onCrater) this.onCrater(x, z, rad);
    if (Math.abs(x) > PLAY - 3 || Math.abs(z) > PLAY - 3 || !this.terrainMesh) return false;
    let deform = !this.nearFootprint(x, z, rad + 1) && !this.nearRail(x, z, rad * 1.7 + 2.6) && !this.def.flags.some((f) => Math.hypot(x - f.x, z - f.z) < rad + 3.5);
    if (deform) this.forNear(x, z, rad + 1.2, (c) => { if (!c.tree) { deform = false; return false; } });
    // Залитую водой воронку не углубляем — вода осталась бы висеть над дном
    if (deform && this.puddles.some((pd) => Math.hypot(x - pd.x, z - pd.z) < pd.r + rad * 1.2)) deform = false;
    const R = rad * 1.7;
    const H = this.H, B = this.B, T = this.trenchDist;
    const at = this.terrainMesh.geometry.attributes;
    const pos = at.position.array, col = at.color.array, spl = at.splat.array, nor = at.normal.array;
    let k0 = Infinity, k1 = -1;
    this.forEachVertex(x - R, z - R, x + R, z + R, (k, vx, vz) => {
      const d = Math.hypot(vx - x, vz - z);
      if (d > R) return;
      if (deform && T[k] > 2.4) {
        let v = 0;
        if (d < rad) v -= depth * (1 - (d / rad) * (d / rad));
        const q = (d - rad) / (0.32 * rad);
        v += depth * 0.25 * Math.exp(-q * q);
        const nh = Math.max(H[k] + v, B[k] - 3.2);
        H[k] = nh; pos[k * 3 + 1] = nh;
      }
      const sc = 1 - smoothstep(rad * 0.45, R, d);
      if (sc > 0) {
        const dk = 1 - 0.5 * sc;
        for (let c = 0; c < 3; c++) col[k * 3 + c] = Math.max(0.3, col[k * 3 + c] * dk);
        const take = spl[k * 4] * sc;
        spl[k * 4] -= take; spl[k * 4 + 1] += take;
        this.grassW[k] *= 1 - sc;
      }
      if (k < k0) k0 = k;
      if (k > k1) k1 = k;
    });
    if (k1 < 0) return false;
    // Нормали в изменённой области (с запасом в один ряд)
    k0 = Math.max(0, k0 - V - 1); k1 = Math.min(V * V - 1, k1 + V + 1);
    if (deform) {
      this.forEachVertex(x - R - 1, z - R - 1, x + R + 1, z + R + 1, (k) => {
        const i = k % V, j = (k / V) | 0;
        const nx = H[i > 0 ? k - 1 : k] - H[i < N ? k + 1 : k], nz = H[j > 0 ? k - V : k] - H[j < N ? k + V : k];
        const l = Math.hypot(nx, 2, nz);
        nor[k * 3] = nx / l; nor[k * 3 + 1] = 2 / l; nor[k * 3 + 2] = nz / l;
      });
    }
    for (const [a, n] of [[at.position, 3], [at.normal, 3], [at.color, 3], [at.splat, 4]]) {
      a.addUpdateRange(k0 * n, (k1 - k0 + 1) * n);
      a.needsUpdate = true;
    }
    if (this.onCrater) this.onCrater(x, z, R, deform);
    return deform;
  }
  // Дерево падает в сторону (dx, dz): коллайдер выключается сразу, само падение анимируется в update
  fellTree(t, dx, dz) {
    if (t.fallen || !t.m || !t.col) return;
    t.fallen = true;
    t.col.dead = true;
    const l = Math.hypot(dx, dz) || 1;
    t.fall = { dx: dx / l, dz: dz / l, a: 0, v: 0.3 + Math.random() * 0.3 };
    this.falling.push(t);
    this.navUpdate(t.x - 2, t.z - 2, t.x + 2, t.z + 2);
    if (this.onTreeFall) this.onTreeFall(t, false);
  }

  // ---------- Постройки ----------
  L(st, lx, lz) {
    const c = Math.cos(st.yaw || 0), s = Math.sin(st.yaw || 0);
    return [st.x + lx * c + lz * s, st.z - lx * s + lz * c];
  }
  // Стена между локальными точками a и b: столбы блоков шириной метра полтора-два, с проёмами. Каждый блок можно выбить
  wallLine(st, ax, az, bx, bz, y0, h, t, color, opt = {}) {
    const r = this.rand, wood = opt.mat === 'wood';
    const B = opt.house || (st.B ||= this.ruin.building({ yaw: st.yaw || 0, arch: wood ? 1 : 2 }));
    const tough = opt.tough || (wood ? 'wood' : opt.mat === 'sand' ? 'sand' : color === this.C.brick ? 'brick' : t > 0.6 ? 'thick' : 'stone');
    const len = Math.hypot(bx - ax, bz - az);
    const n = Math.max(1, Math.round(len / 1.7));
    const seg = len / n;
    const ux = (bx - ax) / len, uz = (bz - az) / len;
    const wyaw = (st.yaw || 0) + Math.atan2(-uz, ux);
    const ruin = opt.ruin || 0;
    for (let k = 0; k < n; k++) {
      const mx = ax + ux * seg * (k + 0.5), mz = az + uz * seg * (k + 0.5);
      const [wx, wz] = this.L(st, mx, mz);
      const col = (lo, hi, cap) => this.stack(B, wx, wz, wyaw, seg, t, lo, hi, color, tough, opt.mat || 'stone', { cap });
      const isDoor = opt.door !== undefined && k === Math.floor(opt.door * n);
      if (isDoor) {
        if (ruin < 0.5 && h > 2.6) col(y0 + 2.3, y0 + h);
        continue;
      }
      if (ruin && r() < ruin * 0.3) {
        if (r() < 0.5) this.rubble(wx, wz, y0, color);
        continue;
      }
      let sh = h * (ruin ? 1 - r() * ruin * 0.75 : 1);
      sh = Math.max(0.6, sh);
      const win = opt.windows !== false && sh > 2.7 && k % 2 === 1 && k !== 0 && k !== n - 1 && r() < 0.75;
      // Рваный верх разрушенной стены и зубцы — часть верхнего блока
      const teeth = [];
      if (ruin && sh < h * 0.97) for (let q = 0; q < 2; q++) teeth.push([(r() - 0.5) * seg * 0.6, seg * (0.25 + r() * 0.3), 0.2 + r() * 0.6, (r() - 0.5) * 0.3]);
      const cap = () => {
        const c = Math.cos(wyaw), si = Math.sin(wyaw);
        for (const [off, bw, bh, tilt] of teeth) this.sb.box(bw, bh, t * 0.96, wx + c * off, y0 + sh + bh / 2 - 0.05, wz - si * off, color, wyaw, 0, tilt, 0.1);
        if (opt.top && sh === h) opt.top(wx, wz, y0 + h, wyaw);
      };
      if (win) {
        col(y0, y0 + 1.05);
        col(y0 + 2.0, y0 + sh, cap);
        const open = r() < 0.5;
        this.blk(B, { x: wx, z: wz, y0: y0 + 1.05, y1: y0 + 2.0, hw: seg * 0.45, hd: t / 2, yaw: wyaw, color: this.C.woodDark, tough: 'wood', k: 0.5, void: true }, () => this.frame(wx, wz, wyaw, y0 + 1.05, y0 + 2.0, seg * 0.8, t, open));
      } else col(y0, y0 + sh, cap);
    }
    // Дверная коробка
    if (opt.door !== undefined && (opt.ruin || 0) < 0.6) {
      const k = Math.floor(opt.door * n);
      const [dx, dz] = this.L(st, ax + ux * seg * (k + 0.5), az + uz * seg * (k + 0.5));
      this.blk(B, { x: dx, z: dz, y0, y1: y0 + 2.25, hw: seg * 0.45, hd: t / 2, yaw: wyaw, color: this.C.woodDark, tough: 'wood', k: 0.7, void: true }, () => this.frame(dx, dz, wyaw, y0, y0 + 2.25, seg * 0.86, t, false, true));
    }
  }
  // Деревянная рама проёма: перекладины, стойки и иногда створка ставни
  frame(x, z, yaw, y0, y1, w, t, shutter, door = false) {
    const C = this.C, h = y1 - y0, c = Math.cos(yaw), s = Math.sin(yaw), W = this.paint || C.woodDark;
    const nx = -s, nz = -c;
    for (const side of [-1, 1]) this.sb.box(0.1, h, t + 0.06, x + c * side * w / 2, y0 + h / 2, z - s * side * w / 2, W, yaw, 0, 0, 0.08);
    this.sb.box(w + 0.2, 0.12, t + 0.08, x, y1 + 0.06, z, W, yaw, 0, 0, 0.08);
    if (!door) this.sb.box(w + 0.16, 0.08, t + 0.14, x, y0 + 0.04, z, C.stone, yaw, 0, 0, 0.06);
    if (shutter) {
      const open = 0.6 + this.rand() * 0.8, side = this.rand() < 0.5 ? -1 : 1;
      const hx = x + c * side * (w / 2 + 0.05) + nx * (t / 2 + 0.02), hz = z - s * side * (w / 2 + 0.05) + nz * (t / 2 + 0.02);
      const px = hx + (c * side * Math.cos(open) + nx * Math.sin(open)) * w * 0.25, pz = hz + (-s * side * Math.cos(open) + nz * Math.sin(open)) * w * 0.25;
      this.sb.box(w * 0.48, h * 0.95, 0.05, px, y0 + h / 2, pz, this.paint || C.wood, yaw - side * open, 0, (this.rand() - 0.5) * 0.15, 0.12);
    }
  }
  rubble(x, z, y0, color) {
    const r = this.rand;
    for (let i = 0; i < 4; i++) {
      const s = r.range(0.25, 0.6);
      this.sb.box(s, s * 0.7, s * 1.1, x + r.range(-0.9, 0.9), y0 + s * 0.3, z + r.range(-0.9, 0.9), color, r() * 3, r() * 0.5, r() * 0.5, 0.12);
    }
  }
  roof(st, w, d, yh, hr, color) {
    // Двускатная крыша — треугольная призма вдоль локальной Z
    const sx = (w + 0.9) / 1.732, sz = hr / 1.5;
    const m = GeoBuilder.mat(st.x, yh + 0.5 * sz, st.z, -Math.PI / 2, st.yaw || 0, 0, sx, d + 0.7, sz);
    this.sb.add(this.prism(), m, color, 0.05);
    this.addBox(st.x, st.z, yh, yh + hr * 0.55, w / 2, d / 2, st.yaw || 0, 'wood');
  }
  prism() {
    if (!this._prism) this._prism = new THREE.CylinderGeometry(1, 1, 1, 3, 1);
    return this._prism;
  }
  // Крыша, балки, перекрытие — один кусок: держится, пока цела половина верхнего ряда стен
  topPiece(B, st, w, d, y0, h, color, draw, k = 4.5) {
    B.roof = this.blk(B, { x: st.x, z: st.z, y0, y1: y0 + h, hw: w / 2, hd: d / 2, yaw: st.yaw || 0, color, tough: 'wood', k, roofPiece: true }, draw);
    return B.roof;
  }
  house(st, color, mat = 'stone') {
    const { w, d, h } = st;
    const y0 = this.height(st.x, st.z) - 0.05;
    const t = 0.4, ruin = st.ruin || 0;
    const B = this.ruin.building({ yaw: st.yaw || 0, arch: mat === 'wood' ? 1 : 2 });
    const o = { ruin, mat, house: B };
    this.wallLine(st, -w / 2, d / 2, w / 2, d / 2, y0, h, t, color, { ...o, door: 0.5 });
    this.wallLine(st, -w / 2, -d / 2, w / 2, -d / 2, y0, h, t, color, o);
    this.wallLine(st, -w / 2, -d / 2 + t / 2, -w / 2, d / 2 - t / 2, y0, h, t, color, { ...o, door: ruin > 0.5 ? undefined : 0.3 });
    this.wallLine(st, w / 2, -d / 2 + t / 2, w / 2, d / 2 - t / 2, y0, h, t, color, o);
    this.sb.box(w - 0.2, 0.12, d - 0.2, st.x, y0 + 0.04, st.z, this.C.woodDark, st.yaw || 0);
    // Угловые камни: свои блоки, иначе после обвала стен углы висели бы в воздухе
    if (mat === 'stone') {
      for (const [cx, cz] of [[-w / 2, -d / 2], [w / 2, -d / 2], [w / 2, d / 2], [-w / 2, d / 2]]) {
        const [qx, qz] = this.L(st, cx, cz);
        const top = h * (ruin ? 0.4 + this.rand() * 0.5 : 1), n = Math.max(1, Math.round(top / 1.6));
        for (let i = 0; i < n; i++) this.blk(B, { x: qx, z: qz, y0: y0 + (top * i) / n, y1: y0 + (top * (i + 1)) / n, hw: 0.31, hd: 0.31, yaw: st.yaw || 0, color: 0xb3ab9a, tough: 'stone', k: 0.8 }, () => {
          for (let yy = 0, k = 0; yy < top - 0.3; yy += 0.42, k++) {
            if (Math.min(n - 1, Math.floor((yy + 0.2) / top * n)) !== i) continue;
            this.sb.box(k % 2 ? 0.62 : 0.48, 0.38, k % 2 ? 0.48 : 0.62, qx, y0 + yy + 0.2, qz, 0xb3ab9a, st.yaw || 0, 0, 0, 0.08);
          }
        });
      }
    }
    if (st.roof && ruin < 0.5) this.topPiece(B, st, w, d, y0 + h, 2.7, this.C.roof, () => {
      this.roof(st, w, d, y0 + h, 2.6, this.C.roof);
      this.sb.box(0.16, 0.14, d + 0.8, st.x, y0 + h + 2.62, st.z, this.C.woodDark, st.yaw || 0);
      const [cx, cz] = this.L(st, w * 0.22, -d * 0.22);
      this.solid(0.6, 3.6, 0.6, cx, y0 + h - 0.2, cz, st.yaw, mat === 'wood' ? this.C.stone : color, 'stone', 0.06);
      this.sb.box(0.72, 0.12, 0.72, cx, y0 + h + 3.42, cz, 0x4a4540, st.yaw || 0);
    });
    else if (ruin < 0.8) this.topPiece(B, st, w, d, y0 + h * 0.8, 0.3, this.C.woodDark, () => {
      for (let i = 0; i < 3; i++) {
        if (this.rand() < 0.4) continue;
        const [bx, bz] = this.L(st, (i - 1) * w * 0.3, 0);
        this.sb.box(0.18, 0.2, d, bx, y0 + h * 0.85, bz, this.C.woodDark, st.yaw || 0, 0, this.rand.range(-0.2, 0.2));
      }
    }, 1.2);
    for (let i = 0; i < 3; i++) {
      const [rx, rz] = this.L(st, this.rand.range(-w / 2, w / 2), this.rand.range(-d / 2, d / 2));
      if (ruin > 0.3) this.rubble(rx, rz, y0, color);
    }
    return B;
  }
  // Мешок с песком — сплюснутая «подушка»
  bag(x, y, z, half, yaw, col) {
    if (!BAG) BAG = bagGeo();
    this.sb.add(BAG, GeoBuilder.mat(x, y, z, (Math.random() - 0.5) * 0.12, yaw, (Math.random() - 0.5) * 0.08, half, 0.15, 0.23), col, 0.12);
  }
  // Длинная стенка из мешков делится на секции по три метра — каждую можно разбить отдельно
  sandbags(x, z, yaw, len, rows = 3) {
    if (len > 3.7) {
      const n = Math.ceil(len / 3.1), part = len / n, c = Math.cos(yaw), s = Math.sin(yaw);
      let col = null;
      for (let i = 0; i < n; i++) { const lx = -len / 2 + part * (i + 0.5); col = this.sandbags(x + c * lx, z - s * lx, yaw, part + 0.08, rows); }
      return col;
    }
    this.beginPiece();
    const col = this.sandbagRow(x, z, yaw, len, rows);
    this.endPiece({ strength: 2, x, z, rad: len / 2, y0: col.y, y1: col.top, color: this.bagCol });
    return col;
  }
  sandbagRow(x, z, yaw, len, rows) {
    const c = Math.cos(yaw), s = Math.sin(yaw);
    let y0 = Infinity;
    for (const k of [-0.5, 0, 0.5]) y0 = Math.min(y0, this.height(x + c * len * k, z - s * len * k));
    y0 -= 0.08;
    const n = Math.max(2, Math.round(len / 0.6));
    const bw = len / n;
    const col = this.bagCol;
    for (let row = 0; row < rows; row++) {
      for (let i = 0; i < n - (row % 2); i++) {
        const lx = -len / 2 + bw * (i + 0.5 + (row % 2) * 0.5);
        this.bag(x + c * lx, y0 + 0.14 + row * 0.24, z - s * lx, bw * 0.53, yaw + (Math.random() - 0.5) * 0.14, col);
      }
    }
    return this.addBox(x, z, y0, y0 + rows * 0.25 + 0.05, len / 2, 0.24, yaw, 'sand');
  }
  buildStructures() {
    const C = this.C, r = this.rand;
    for (const st of this.def.structures) {
      const y = this.height(st.x, st.z);
      const yaw = st.yaw || 0;
      switch (st.t) {
        case 'house': this.house(st, st.mat === 'brick' ? C.brick : C.stone); break;
        case 'cabin': this.house({ ...st, ruin: 0, roof: true }, C.wood, 'wood'); break;
        case 'barn': {
          const s2 = { ...st, ruin: 0.15, roof: true };
          this.house(s2, C.wood, 'wood');
          break;
        }
        case 'shed': {
          const { w, d, h } = st;
          const B = this.ruin.building({ yaw, arch: 1 }), wo = { mat: 'wood', windows: false, house: B };
          this.wallLine(st, -w / 2, -d / 2, w / 2, -d / 2, y, h, 0.3, C.wood, wo);
          this.wallLine(st, -w / 2, -d / 2, -w / 2, d / 2, y, h, 0.3, C.wood, wo);
          this.wallLine(st, w / 2, -d / 2, w / 2, d / 2, y, h, 0.3, C.wood, wo);
          for (const px of [-w / 2, w / 2]) { const [x, z] = this.L(st, px, d / 2 - 0.2); this.stack(B, x, z, yaw, 0.3, 0.3, y, y + h, C.woodDark, 'wood', 'wood'); }
          this.topPiece(B, st, w, d, y + h, 1.7, C.roof, () => this.roof(st, w, d, y + h, 1.6, C.roof));
          break;
        }
        case 'church': this.church(st, y); break;
        case 'chapel': this.chapel(st, y); break;
        case 'windmill': this.windmill(st, y); break;
        case 'bunker': this.bunker(st, y); break;
        case 'blockhouse': this.blockhouse(st, y); break;
        case 'fort': this.fort(st, y); break;
        case 'sandbags': this.sandbags(st.x, st.z, yaw, st.len); break;
        case 'ring': {
          const n = 7;
          for (let i = 0; i < n; i++) {
            if (i === 0) continue; // проход
            const a = (i / n) * TAU + Math.PI / 2;
            this.sandbags(st.x + Math.cos(a) * st.r, st.z + Math.sin(a) * st.r, -a + Math.PI / 2, 2.9, 3);
          }
          break;
        }
        case 'wall': {
          const n = Math.max(2, Math.round(st.len / 2.5));
          const seg = st.len / n;
          for (let i = 0; i < n; i++) {
            const lx = -st.len / 2 + seg * (i + 0.5);
            const [x, z] = this.L(st, lx, 0);
            const h = st.h * (r() < 0.25 ? r.range(0.5, 0.85) : 1), gy = this.height(x, z) - 0.1;
            this.beginPiece();
            this.solid(seg, h, 0.55, x, gy, z, yaw, C.stone, 'stone');
            this.endPiece({ strength: 2, x, z, rad: seg / 2, y0: gy, y1: gy + h, color: C.stone });
          }
          break;
        }
        case 'fence': {
          for (let s = 0; s + 1 < st.pts.length; s++) {
            const [ax, az] = st.pts[s], [bx, bz] = st.pts[s + 1];
            const len = Math.hypot(bx - ax, bz - az), n = Math.round(len / 2.2);
            const fy = Math.atan2(-(bz - az), bx - ax);
            for (let i = 0; i <= n; i++) {
              const x = ax + ((bx - ax) * i) / n, z = az + ((bz - az) * i) / n;
              if (r() < 0.15) continue;
              const fgy = this.height(x, z);
              this.beginPiece();
              fence: {
              this.sb.box(0.12, 1.1, 0.12, x, fgy + 0.5, z, C.woodDark, fy, r.range(-0.15, 0.15), 0, 0.1);
              if (i < n && r() < 0.8) {
                const mx = x + (bx - ax) / n / 2, mz = z + (bz - az) / n / 2;
                const hy = this.height(mx, mz);
                this.sb.box(len / n, 0.08, 0.05, mx, hy + 0.85, mz, C.wood, fy, 0, r.range(-0.08, 0.08), 0.1);
                if (r() < 0.6) this.sb.box(len / n, 0.08, 0.05, mx, hy + 0.45, mz, C.wood, fy, 0, r.range(-0.08, 0.08), 0.1);
              }
              }
              this.endPiece({ strength: 1, x: x + (bx - ax) / n / 2, z: z + (bz - az) / n / 2, rad: len / n / 2 + 0.2, y0: fgy, y1: fgy + 1.1, color: C.wood, soft: true });
            }
          }
          break;
        }
        case 'crates': {
          const n = r.int(3, 5);
          for (let i = 0; i < n; i++) {
            const s = r.range(0.85, 1.1);
            const x = st.x + r.range(-1.6, 1.6), z = st.z + r.range(-1.6, 1.6);
            const stack = i > 2 && r() < 0.6;
            const gy = stack ? this.groundAt(x, z, y + 2) : this.height(x, z) - 0.05;
            const ry = r() * 3;
            this.beginPiece();
            this.solid(s, s, s, x, gy, z, ry, i % 2 ? C.wood : C.woodDark, 'wood', 0.12);
            for (const k of [-0.42, 0.42]) this.sb.box(s * 1.02, 0.08, s * 1.02, x, gy + s / 2 + k * s, z, C.woodDark, ry, 0, 0, 0.1);
            this.endPiece({ strength: 1, x, z, rad: s * 0.6, y0: gy, y1: gy + s, color: C.wood });
          }
          break;
        }
        case 'shells': {
          // Штабель снарядов: от взрыва рядом детонирует
          this.beginPiece();
          this.solid(1.6, 0.15, 1.2, st.x, y, st.z, yaw, C.woodDark, 'wood');
          for (let i = 0; i < 12; i++) {
            const x = st.x + ((i % 4) - 1.5) * 0.35, z = st.z + (Math.floor(i / 4) - 1) * 0.35;
            this.sb.cyl(0.11, 0.13, 0.7, 6, x, y + 0.5, z, 0x9a7b3f);
          }
          this.endPiece({ strength: 1, x: st.x, z: st.z, rad: 0.9, y0: y, y1: y + 0.9, color: 0x9a7b3f, explosive: true });
          break;
        }
        case 'hay': {
          this.beginPiece();
          this.sb.add(lathe([[0.98, -0.2], [1.12, 0.3], [1.2, 0.75], [1.12, 1.2], [0.86, 1.65], [0.48, 2.0], [0.12, 2.2], [0, 2.22]], 16), GeoBuilder.mat(st.x, y, st.z, 0, r() * 3, 0, 1, 1, 0.94), HAY, 0.05);
          this.sb.cyl(0.03, 0.04, 0.7, 5, st.x, y + 2.4, st.z, C.woodDark);
          for (let k = 0; k < 6; k++) { const a = r() * TAU, d = 1.15 + r() * 0.5; this.sb.sphere(0.2, st.x + Math.cos(a) * d, y + 0.02, st.z + Math.sin(a) * d, HAY, 1.5, 0.35, 1.1); }
          this.addCyl(st.x, st.z, y, y + 2.0, 1.1, 'sand');
          this.endPiece({ strength: 1, x: st.x, z: st.z, rad: 1.2, y0: y, y1: y + 2.1, color: HAY, hay: true });
          break;
        }
        case 'well': {
          this.beginPiece();
          this.sb.cyl(0.85, 0.9, 0.9, 8, st.x, y + 0.45, st.z, C.stone);
          this.sb.box(0.1, 1.8, 0.1, st.x - 0.7, y + 0.9, st.z, C.woodDark);
          this.sb.box(0.1, 1.8, 0.1, st.x + 0.7, y + 0.9, st.z, C.woodDark);
          this.sb.box(1.8, 0.1, 1.2, st.x, y + 1.85, st.z, C.roof, 0, 0, 0);
          this.addCyl(st.x, st.z, y, y + 0.9, 0.9, 'stone');
          this.endPiece({ strength: 2, x: st.x, z: st.z, rad: 0.95, y0: y, y1: y + 1.9, color: C.stone });
          break;
        }
        case 'cart': {
          const [x, z] = [st.x, st.z];
          this.beginPiece();
          this.sb.box(1.4, 0.45, 2.6, x, y + 0.85, z, C.wood, yaw);
          for (const s of [-1, 1]) {
            const [wx, wz] = this.L(st, s * 0.8, 0.2);
            this.sb.cyl(0.6, 0.6, 0.12, 10, wx, y + 0.6, wz, C.woodDark, 0, yaw, Math.PI / 2);
          }
          const [sx, sz] = this.L(st, 0, -2.2);
          this.sb.box(0.9, 0.08, 1.8, sx, y + 0.55, sz, C.woodDark, yaw, -0.3);
          this.addBox(x, z, y, y + 1.1, 0.75, 1.3, yaw, 'wood');
          this.endPiece({ strength: 1, x, z, rad: 1.4, y0: y, y1: y + 1.2, color: C.wood });
          break;
        }
        case 'gun': this.fieldGun(st, y); break;
        case 'logs': {
          const rows = [4, 3, 2];
          let lvl = 0;
          this.beginPiece();
          for (const n of rows) {
            for (let i = 0; i < n; i++) {
              const [x, z] = this.L(st, 0, (i - (n - 1) / 2) * 0.72);
              this.sb.cyl(0.35, 0.36, 5, 7, x, y + 0.35 + lvl * 0.6, z, i % 2 ? C.wood : 0x7a5c3c, 0, yaw, Math.PI / 2, 0.1);
            }
            lvl++;
          }
          this.addBox(st.x, st.z, y, y + 1.6, 2.5, 1.4, yaw, 'wood');
          this.endPiece({ strength: 2, x: st.x, z: st.z, rad: 1.9, y0: y, y1: y + 1.7, color: C.wood, planks: true });
          break;
        }
        case 'tankwreck': this.tankWreck(st, y); break;
        case 'tent': {
          // Палатка: брезентовая двускатная, с растяжками и колышками; рвётся от любого взрыва
          const w = 3.0, d = 4.0, h = 2.0;
          this.beginPiece();
          this.roof(st, w - 0.9, d - 0.7, y - 0.05, h, C.canvas);
          for (const sz of [-1, 1]) {
            const [px, pz] = this.L(st, 0, sz * (d / 2 + 0.05));
            this.sb.box(0.07, h + 0.25, 0.07, px, y + h / 2 + 0.1, pz, C.woodDark, yaw);
            for (const sx of [-1, 1]) {
              const [kx, kz] = this.L(st, sx * (w / 2 + 0.5), sz * (d / 2 - 0.3));
              this.sb.box(0.05, 0.3, 0.05, kx, this.height(kx, kz) + 0.1, kz, C.woodDark, yaw, 0.3 * sz, 0);
            }
          }
          this.endPiece({ strength: 1, x: st.x, z: st.z, rad: 2.2, y0: y, y1: y + h, color: C.canvas });
          break;
        }
        case 'tower': {
          // Наблюдательная вышка: четыре столба, раскосы, площадка с перилами и крыша
          // Подбили две опоры — вышка валится
          const h = 6.2, half = 1.25, B = this.ruin.building({ yaw, arch: 1 }), rows = [[], [], []];
          for (const [lx, lz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
            const [x, z] = this.L(st, lx * half, lz * half);
            this.stack(B, x, z, yaw, 0.24, 0.24, this.height(x, z) - 0.1, y + h + 2.2, C.woodDark, 'wood', 'wood', { rows: 3, base: true }).forEach((p, i) => { p.alone = true; rows[i].push(p); });
          }
          const top = this.blk(B, { x: st.x, z: st.z, y0: y + h + 2.2, y1: y + h + 3.5, hw: half + 0.5, hd: half + 0.5, yaw, color: C.wood, tough: 'wood', k: 4, need: 3 }, () => {
            this.solid(half * 2 + 0.9, 0.14, half * 2 + 0.9, st.x, y + h - 0.07, st.z, yaw, C.wood, 'wood');
            for (const [lx, lz, len, ry] of [[0, -1, 1, 0], [0, 1, 1, 0], [-1, 0, 1, Math.PI / 2], [1, 0, 1, Math.PI / 2]]) {
              const [x, z] = this.L(st, lx * (half + 0.4), lz * (half + 0.4));
              this.sb.box(half * 2 + 0.9, 0.1, 0.08, x, y + h + 1.0, z, C.wood, yaw + ry);
              this.sb.box(half * 2 + 0.9, 0.5, 0.05, x, y + h + 0.35, z, C.woodDark, yaw + ry, 0, 0, 0.1);
              // Раскосы между столбами
              const [bx, bz] = this.L(st, lx * half, lz * half);
              for (const [yy, tilt] of [[1.7, 0.72], [4.4, -0.72]]) this.sb.box(0.1, 0.1, half * 2.9, bx, y + yy, bz, C.wood, yaw + ry + Math.PI / 2, tilt, 0, 0.1);
            }
            this.roof(st, half * 2 + 0.4, half * 2 + 0.4, y + h + 2.2, 1.3, C.roof);
            // Лестница
            const [ax, az] = this.L(st, 0, half + 0.55);
            for (const sx of [-0.28, 0.28]) { const [rx, rz] = this.L(st, sx, half + 0.55); this.sb.box(0.07, h + 0.4, 0.07, rx, y + h / 2, rz, C.woodDark, yaw, 0.08, 0); }
            for (let k = 0; k < 13; k++) this.sb.box(0.6, 0.05, 0.05, ax, y + 0.4 + k * 0.45, az, C.wood, yaw);
          });
          B.tower = [{ x: st.x, z: st.z, r: half, rows, top: [top] }];
          break;
        }
        default: if (EXTRA[st.t]) EXTRA[st.t](this, st, y);
      }
    }
  }
  church(st, y) {
    const C = this.C, w = 11, d = 20, h = 7.5, yaw = st.yaw || 0;
    const s = { ...st, w, d }, B = this.ruin.building({ yaw });
    const o = { ruin: 0.45, mat: 'stone', house: B };
    this.wallLine(s, -w / 2, d / 2, w / 2, d / 2, y, h, 0.7, C.stone, { ...o, door: 0.5 });
    this.wallLine(s, -w / 2, -d / 2, w / 2, -d / 2, y, h, 0.7, C.stone, { ...o, door: 0.5 });
    this.wallLine(s, -w / 2, -d / 2 + 0.35, -w / 2, d / 2 - 0.35, y, h, 0.7, C.stone, { ...o, door: 0.5 });
    this.wallLine(s, w / 2, -d / 2 + 0.35, w / 2, d / 2 - 0.35, y, h, 0.7, C.stone, { ...o, door: 0.4 });
    // Колокольня у задней стены — отдельная постройка: семь поясов кладки, звонница и шатёр
    const [tx, tz] = this.L(s, w / 2 - 0.5, -d / 2 - 2.3);
    this.quads(this.ruin.building({ yaw }), tx, tz, yaw, 4.4, y, y + 14, C.stone, 'thick', 7, { h: 6, color: C.roof, tough: 'stone', draw: () => {
      this.sb.box(4.6, 0.4, 4.6, tx, y + 14.2, tz, C.stone, yaw);
      for (const [px, pz] of [[-1.8, -1.8], [1.8, -1.8], [-1.8, 1.8], [1.8, 1.8]]) { const [x, z] = this.L({ yaw, x: tx, z: tz }, px, pz); this.sb.box(0.7, 2.6, 0.7, x, y + 15.3, z, C.stone, yaw); }
      this.sb.add(this.pyramid(), GeoBuilder.mat(tx, y + 18.2, tz, 0, yaw + Math.PI / 4, 0, 3.4, 3.2, 3.4), C.roof, 0.05);
    } });
    // Балки держатся на стенах; скамьи и завалы внутри
    const beams = [];
    for (let i = 0; i < 4; i++) {
      const [bx, bz] = this.L(s, 0, -d / 2 + 3 + i * 4.5);
      if (this.rand() < 0.6) beams.push([bx, bz, this.rand.range(-0.15, 0.15)]);
      const [px, pz] = this.L(s, this.rand.range(-3, 3), -d / 2 + 4 + i * 4);
      this.solid(2.4, 0.5, 0.5, px, y, pz, yaw + this.rand.range(-0.4, 0.4), C.woodDark, 'wood');
      this.rubble(px + 1, pz - 1, y, C.stone);
    }
    if (beams.length) this.topPiece(B, s, w, d, y + h - 0.6, 0.6, C.woodDark, () => { for (const [bx, bz, a] of beams) this.sb.box(w, 0.25, 0.25, bx, y + h - 0.3, bz, C.woodDark, yaw, 0, a); }, 2);
  }
  chapel(st, y) {
    const C = this.C, w = 7, d = 11, h = 5, yaw = st.yaw || 0;
    this.house({ ...st, w, d, h, ruin: 0.15, roof: true }, C.stone, 'stone');
    const [tx, tz] = this.L(st, 0, -d / 2 - 1.6);
    this.quads(this.ruin.building({ yaw }), tx, tz, yaw, 3, y, y + 9, C.stone, 'stone', 5, { h: 3.2, color: C.roof, draw: () => this.sb.add(this.pyramid(), GeoBuilder.mat(tx, y + 10.6, tz, 0, yaw + Math.PI / 4, 0, 2.3, 3.2, 2.3), C.roof, 0.05) });
  }
  pyramid() {
    if (!this._pyr) this._pyr = new THREE.ConeGeometry(1, 1, 4, 1);
    return this._pyr;
  }
  // Круглая башня: пояса по n клиньев стены толщиной t. Возвращает пояса блоков; столкновение общее, пока башня цела
  ringTower(B, x, z, y0, y1, r0, r1, t, n, rowsN, color, tough) {
    const rows = [], all = [], quad = (P, N, I, a, b, c, d) => { const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [d[0] - a[0], d[1] - a[1], d[2] - a[2]], q = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]], l = Math.hypot(...q) || 1, k = P.length / 3; for (const p of [a, b, c, d]) { P.push(...p); N.push(q[0] / l, q[1] / l, q[2] / l); } I.push(k, k + 1, k + 2, k, k + 2, k + 3); };
    for (let i = 0; i < rowsN; i++) {
      const ya = lerp(y0, y1, i / rowsN), yb = lerp(y0, y1, (i + 1) / rowsN), ra = lerp(r0, r1, i / rowsN), rb = lerp(r0, r1, (i + 1) / rowsN), row = [];
      for (let k = 0; k < n; k++) {
        const a = (k / n) * TAU, b = ((k + 1) / n) * TAU, m = (a + b) / 2, at = (q, r, yy) => [x + Math.sin(q) * r, yy, z + Math.cos(q) * r], R = ((ra + rb) / 2) * Math.cos(Math.PI / n);
        row.push(this.blk(B, { x: x + Math.sin(m) * (R - t / 2), z: z + Math.cos(m) * (R - t / 2), y0: ya, y1: yb, hw: R * Math.tan(Math.PI / n), hd: t / 2, yaw: m, color, tough, base: i === 0 }, () => {
          const P = [], N = [], I = [], [A, D, E, F] = [at(a, ra, ya), at(b, ra, ya), at(b, rb, yb), at(a, rb, yb)], [a2, d2, e2, f2] = [at(a, ra - t, ya), at(b, ra - t, ya), at(b, rb - t, yb), at(a, rb - t, yb)];
          quad(P, N, I, A, D, E, F); quad(P, N, I, d2, a2, f2, e2); quad(P, N, I, F, E, e2, f2); quad(P, N, I, A, a2, d2, D); quad(P, N, I, D, d2, e2, E); quad(P, N, I, a2, A, F, f2);
          const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3)); g.setIndex(I);
          this.sb.add(g, GeoBuilder.mat(0, 0, 0), color, 0.03);
        }));
      }
      rows.push(row); all.push(...row);
    }
    this.joinCol(this.addCyl(x, z, y0 - 0.5, y1, (r0 + r1) / 2 + 0.2, 'stone'), all);
    return rows;
  }
  windmill(st, y) {
    const C = this.C, B = this.ruin.building({ yaw: 0 });
    const rows = this.ringTower(B, st.x, st.z, y - 0.1, y + 9, 3.2, 2.4, 0.62, 8, 5, C.stone, 'stone');
    const cap = this.blk(B, { x: st.x, z: st.z, y0: y + 9, y1: y + 11.8, hw: 2.4, hd: 2.4, color: C.roof, tough: 'wood', k: 5, need: 4 }, () => { this.sb.cyl(0.3, 2.8, 2.8, 8, st.x, y + 10.4, st.z, C.roof, 0, 0.2); this.addCyl(st.x, st.z, y + 9, y + 11, 2.4, 'wood'); });
    B.tower = [{ x: st.x, z: st.z, r: 2.9, rows, top: [cap] }];
    const blades = new GeoBuilder();
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * TAU;
      blades.box(0.25, 8.5, 0.12, Math.sin(a) * 4.3, Math.cos(a) * 4.3, 0, C.woodDark, 0, 0, -a, 0.05);
      blades.box(1.4, 6.5, 0.05, Math.sin(a) * 4.9 + Math.cos(a) * 0.7, Math.cos(a) * 4.9 - Math.sin(a) * 0.7, 0.05, 0xb8ae94, 0, 0, -a, 0.05);
    }
    blades.cyl(0.5, 0.5, 0.8, 8, 0, 0, 0, C.woodDark, Math.PI / 2);
    const mesh = new THREE.Mesh(blades.build(), this.mat('wood'));
    mesh.position.set(st.x + 0, y + 8.6, st.z + 3.3);
    mesh.castShadow = true;
    this.group.add(mesh);
    this.windmills.push(mesh);
    // Крылья падают вместе с башней; если сбили только шатёр — рассыпаются
    const off = () => { const i = this.windmills.indexOf(mesh); if (i < 0) return false; this.windmills.splice(i, 1); return true; };
    B.onFall = (g) => { if (off()) g.add(mesh); };
    B.onLoss = (pc) => { if (pc !== cap || !off()) return; this.group.remove(mesh); for (let i = 0; i < 22; i++) this.ruin.heaps.wood.add(mesh.position.x + (Math.random() - 0.5) * 7, mesh.position.y + (Math.random() - 0.5) * 7, mesh.position.z, 0.2, 0.06, 1.4, C.woodDark, [(Math.random() - 0.5) * 3, 0, Math.random() * 2]); };
  }
  bunker(st, y) {
    const w = st.w, d = st.d, h = 2.4, t = 0.55, yaw = st.yaw || 0;
    const y0 = y - 0.35, conc = 0x8a8a82, B = this.ruin.building({ yaw, arch: 1 });
    // Бетон: разбить можно, но несколькими попаданиями в одно место
    const part = (lx, lz, bw, bh, bd, ya, color = conc, base = false) => { const [x, z] = this.L(st, lx, lz); this.blk(B, { x, z, y0: ya, y1: ya + bh, hw: bw / 2, hd: bd / 2, yaw, color, tough: 'concrete', base }, () => this.solid(bw, bh, bd, x, ya, z, yaw, color, 'stone', 0.03)); };
    // Плита под полом: блиндаж может стоять над окопом — снизу это крытый проход, а не висящие стены
    this.solid(w + 0.5, 0.36, d + 0.5, st.x, y - 0.32, st.z, yaw, 0x7d7d76, 'stone');
    for (const s of [-1, 1]) {
      // Передняя стена с амбразурой (локальная −Z смотрит на врага при yaw=0), бока, задняя стена с проходом
      part(s * w / 4, -d / 2, w / 2, 1.2, t, y0, conc, true);
      part(s * w / 4, -d / 2, w / 2, h - 1.55, t, y0 + 1.55);
      for (const q of [-1, 1]) part((s * w) / 2, (q * (d - t)) / 4, t, h, (d - t) / 2, y0, conc, true);
      part(s * (w / 4 + 0.3), d / 2, w / 2 - 0.6, h, t, y0, conc, true);
      for (const q of [-1, 1]) part((s * (w + 0.6)) / 4, (q * (d + 0.6)) / 4, (w + 0.6) / 2, 0.45, (d + 0.6) / 2, y0 + h, 0x7d7d76);
    }
    this.sandbags(...this.L(st, 0, -d / 2 - 0.9), yaw, w * 0.9, 2);
  }
  blockhouse(st, y) {
    const C = this.C, w = 10, d = 10, h = 3.3;
    const s = { ...st, w, d }, B = this.ruin.building({ yaw: st.yaw || 0, arch: 1 });
    for (const [ax, az, bx, bz, door] of [
      [-w / 2, d / 2, w / 2, d / 2, 0.5], [-w / 2, -d / 2, w / 2, -d / 2, undefined],
      [-w / 2, -d / 2 + 0.2, -w / 2, d / 2 - 0.2, undefined], [w / 2, -d / 2 + 0.2, w / 2, d / 2 - 0.2, undefined],
    ]) this.wallLine(s, ax, az, bx, bz, y, h, 0.45, C.wood, { mat: 'wood', door, windows: true, house: B });
    this.topPiece(B, s, w, d, y + h, 2.5, C.roof, () => this.roof(s, w, d, y + h, 2.4, C.roof));
  }
  fort(st, y) {
    const C = this.C, R = 15, h = 4.2, t = 1.6, yaw = st.yaw || 0;
    const sides = [[-R, -R, R, -R], [R, -R, R, R], [R, R, -R, R], [-R, R, -R, -R]];
    for (const [ax, az, bx, bz] of sides) {
      const len = Math.hypot(bx - ax, bz - az), ux = (bx - ax) / len, uz = (bz - az) / len;
      // Ворота посередине
      const g = 2.4, o = () => ({ ruin: 0.25, mat: 'stone', windows: false, house: this.ruin.building({ yaw }) });
      this.wallLine(st, ax + ux * 2.5, az + uz * 2.5, ax + ux * (len / 2 - g), az + uz * (len / 2 - g), y, h, t, C.stone, o());
      this.wallLine(st, ax + ux * (len / 2 + g), az + uz * (len / 2 + g), bx - ux * 2.5, bz - uz * 2.5, y, h, t, C.stone, o());
    }
    for (const [cx, cz] of [[-R, -R], [R, -R], [R, R], [-R, R]]) {
      const [x, z] = this.L(st, cx, cz);
      this.quads(this.ruin.building({ yaw }), x, z, yaw, 5, y - 0.2, y + 6.3, C.stone, 'thick', 4, { h: 0.5, color: 0x7d7a74, draw: () => this.solid(5.6, 0.5, 5.6, x, y + 6.15, z, yaw, 0x7d7a74, 'stone', 0.03) });
    }
    this.house({ ...st, w: 8, d: 7, h: 4.5, ruin: 0.5, roof: false }, C.stone, 'stone');
    for (const [px, pz] of [[-8, 6], [7, -7], [8, 8], [-7, -8]]) {
      const [x, z] = this.L(st, px, pz);
      this.sandbags(x, z, (st.yaw || 0) + Math.atan2(pz, px), 4);
    }
  }
  fieldGun(st, y) {
    const metal = st.wreck ? 0x4a4640 : 0x5a5c4c;
    const tilt = st.wreck ? 0.25 : 0;
    const P = (lx, lz) => this.L(st, lx, lz);
    for (const s of [-1, 1]) {
      const [x, z] = P(s * 0.9, 0);
      this.sb.cyl(0.65, 0.65, 0.12, 12, x, y + 0.65 - (st.wreck && s > 0 ? 0.3 : 0), z, this.C.woodDark, 0, st.yaw, Math.PI / 2 + (st.wreck ? s * 0.3 : 0));
    }
    const [bx, bz] = P(0, -0.8);
    this.sb.cyl(0.09, 0.12, 2.8, 8, bx, y + 1.0, bz, metal, Math.PI / 2 - 0.12 - tilt, st.yaw);
    const [sx, sz] = P(0, -0.15);
    this.sb.box(1.9, 1.15, 0.06, sx, y + 1.0, sz, metal, st.yaw, tilt);
    const [tx, tz] = P(0, 1.3);
    this.sb.box(0.25, 0.2, 2.4, tx, y + 0.45, tz, metal, st.yaw, -0.2);
    this.addBox(st.x, st.z, y, y + 1.55, 1.0, 1.0, st.yaw || 0, 'metal');
  }
  tankWreck(st, y) {
    const rust = 0x4f4235, dark = 0x2e2924;
    const tilt = 0.12;
    this.sb.box(3.2, 1.9, 6.4, st.x, y + 0.9, st.z, rust, st.yaw, tilt, 0.08);
    for (const s of [-1, 1]) {
      const [x, z] = this.L(st, s * 1.75, 0);
      this.sb.box(0.5, 1.6, 6.8, x, y + 0.75, z, dark, st.yaw, tilt, 0);
    }
    const [tx, tz] = this.L(st, 0, 0.6);
    this.sb.box(1.6, 0.9, 1.8, tx, y + 2.2, tz, rust, (st.yaw || 0) + 0.4, 0, 0.3);
    this.addBox(st.x, st.z, y, y + 2.4, 2.0, 3.3, st.yaw || 0, 'metal');
    this.smokers.push({ x: st.x, y: y + 2.4, z: st.z, rate: 1.8, tall: true });
  }

  // Доски в окопах и мешки на брустверах
  buildTrenchProps() {
    const wood = this.C.wood, dark = this.C.woodDark;
    const bag = this.bagCol;
    for (const sg of this.trenchSegs) {
      const len = Math.hypot(sg.bx - sg.ax, sg.bz - sg.az);
      const ux = (sg.bx - sg.ax) / len, uz = (sg.bz - sg.az) / len;
      const yaw = Math.atan2(-uz, ux);
      let nx = -uz, nz = ux;
      if (sg.side && Math.sign(nz) !== Math.sign(sg.side)) { nx = -nx; nz = -nz; }
      const n = Math.floor(len / 1.25);
      for (let i = 0; i <= n; i++) {
        const t = i / Math.max(1, n);
        const cx = sg.ax + (sg.bx - sg.ax) * t, cz = sg.az + (sg.bz - sg.az) * t;
        // настил
        if (i < n) {
          const mx = cx + ux * 0.62, mz = cz + uz * 0.62;
          this.sb.box(1.15, 0.06, 0.75, mx, this.height(mx, mz) + 0.04, mz, dark, yaw, 0, 0, 0.15);
        }
        // обшивка стенок
        for (const s of [-1, 1]) {
          if (this.rand() < 0.25) continue;
          const px = cx + -uz * s * 1.2, pz = cz + ux * s * 1.2;
          const top = this.height(cx + -uz * s * 2.0, cz + ux * s * 2.0);
          const bot = this.height(cx, cz);
          const hh = Math.max(0.6, top - bot);
          this.sb.box(1.15, hh, 0.08, px, bot + hh / 2, pz, i % 3 ? wood : dark, yaw, s * 0.12, 0, 0.12);
        }
        // мешки на бруствере со стороны врага
        if (sg.side && i % 1 === 0 && this.rand() < 0.85) {
          const bx = cx + nx * 2.3, bz = cz + nz * 2.3;
          const by = this.height(bx, bz);
          this.bag(bx, by + 0.1, bz, 0.5, yaw + this.rand.range(-0.1, 0.1), bag);
          if (this.rand() < 0.6) this.bag(bx + ux * 0.3, by + 0.34, bz + uz * 0.3, 0.45, yaw, bag);
        }
      }
    }
  }
  buildWires() {
    const posts = this.sb;
    const lines = [];
    const dark = 0x3b3128;
    for (const w of this.def.wires) {
      for (let s = 0; s + 1 < w.pts.length; s++) {
        const [ax, az] = w.pts[s], [bx, bz] = w.pts[s + 1];
        this.wireSegs.push({ ax, az, bx, bz, minx: Math.min(ax, bx) - 1.2, maxx: Math.max(ax, bx) + 1.2, minz: Math.min(az, bz) - 1.2, maxz: Math.max(az, bz) + 1.2 });
        const len = Math.hypot(bx - ax, bz - az), n = Math.max(1, Math.round(len / 3));
        const yaw = Math.atan2(-(bz - az), bx - ax);
        let prev = null;
        for (let i = 0; i <= n; i++) {
          const x = ax + ((bx - ax) * i) / n, z = az + ((bz - az) * i) / n;
          const y = this.height(x, z);
          // Х-образная рогатка
          posts.box(0.07, 1.5, 0.07, x, y + 0.6, z, dark, yaw, 0, 0.5, 0.1);
          posts.box(0.07, 1.5, 0.07, x, y + 0.6, z, dark, yaw, 0, -0.5, 0.1);
          if (prev) {
            for (const hgt of [0.35, 0.75, 1.05]) {
              const steps = 4;
              for (let k = 0; k < steps; k++) {
                const t0 = k / steps, t1 = (k + 1) / steps;
                const j0 = (k % 2 ? 0.12 : -0.12), j1 = -j0;
                lines.push(lerp(prev[0], x, t0), lerp(prev[1], y, t0) + hgt + j0 * 0.5, lerp(prev[2], z, t0) + j0,
                  lerp(prev[0], x, t1), lerp(prev[1], y, t1) + hgt + j1 * 0.5, lerp(prev[2], z, t1) + j1);
              }
            }
          }
          prev = [x, y, z];
        }
      }
    }
    if (lines.length) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(lines, 3));
      const m = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: 0x2d2924, transparent: true, opacity: 0.85 }));
      this.group.add(m);
    }
  }
  // Шатёр: невысокие стенки, конёк на шестах, откинутый полог, растяжки; внутри нары и ящик
  wallTent(x, z, yaw, w = 3.3, d = 4.6, wall = 0.95, ridge = 2.45) {
    const C = this.C, y = this.height(x, z) - 0.06, st = { x, z, yaw }, T = 0.035, col = C.canvas;
    const shell = (depth, inner, cut) => {
      const s = new THREE.Shape();
      const hw = w / 2;
      s.moveTo(-hw, 0); s.lineTo(-hw, wall); s.lineTo(0, ridge); s.lineTo(hw, wall); s.lineTo(hw, 0);
      if (inner) { s.lineTo(hw - T, 0); s.lineTo(hw - T, wall - T * 0.5); s.lineTo(0, ridge - T * 1.5); s.lineTo(-hw + T, wall - T * 0.5); s.lineTo(-hw + T, 0); }
      else if (cut) { s.lineTo(cut, 0); s.lineTo(0.02, ridge - 0.35); s.lineTo(-cut, 0); }
      return new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: false }).translate(0, 0, -depth / 2);
    };
    this.beginPiece();
    const put = (g, lx, ly, lz, ry = 0, c = col) => { const [px, pz] = this.L(st, lx, lz); this.sb.add(g, GeoBuilder.mat(px, y + ly, pz, 0, yaw + ry, 0), c, 0.04); };
    put(TENT.shell ||= shell(d, true), 0, 0, 0);
    put(TENT.back ||= shell(0.03, false), 0, 0, d / 2 - 0.03);
    put(TENT.front ||= shell(0.03, false, 0.85), 0, 0, -d / 2 + 0.02);
    // Скаты свисают за стенку — тёмная кромка
    for (const s of [-1, 1]) {
      const a = Math.atan2(ridge - wall, w / 2), [ex, ez] = this.L(st, s * (w / 2 + 0.07), 0);
      this.sb.box(0.32, 0.025, d + 0.16, ex, y + wall - 0.04, ez, col, yaw, 0, -s * a, 0.03);
      const [fx, fz] = this.L(st, s * 0.98, -d / 2 - 0.28);
      this.sb.box(0.05, 1.35, 0.62, fx, y + 0.72, fz, col, yaw - s * 0.35, 0, s * 0.3, 0.05); // откинутый полог
      for (const q of [-1, 0, 1]) {
        const [ax, az] = this.L(st, s * (w / 2 + 0.2), q * d * 0.45), [bx, bz] = this.L(st, s * (w / 2 + 1.35), q * d * 0.52), by = this.height(bx, bz);
        limb(this.sb.get(0xb8ae94), ax, y + wall - 0.08, az, bx, by + 0.12, bz, 0.008, 0.008, 0xb8ae94, 4);
        this.sb.box(0.045, 0.32, 0.045, bx, by + 0.08, bz, C.woodDark, yaw, 0, s * 0.35);
      }
    }
    for (const s of [-1, 1]) { const [px, pz] = this.L(st, 0, s * (d / 2 + 0.02)); this.sb.cyl(0.035, 0.04, ridge + 0.25, 6, px, y + ridge / 2 + 0.1, pz, C.woodDark); }
    const [nx, nz] = this.L(st, -1.05, 0.5); this.sb.box(0.75, 0.08, 1.9, nx, y + 0.42, nz, col, yaw); this.sb.box(0.7, 0.34, 1.8, nx, y + 0.2, nz, C.woodDark, yaw);
    const [cx, cz] = this.L(st, 1.05, 1.3); this.sb.box(0.7, 0.5, 0.9, cx, y + 0.3, cz, C.wood, yaw + 0.1);
    this.addBox(x, z, y, y + 2.1, w / 2 - 0.05, d / 2 - 0.1, yaw, 'sand');
    this.endPiece({ strength: 1, x, z, rad: 2, y0: y, y1: y + ridge, color: col });
  }
  buildHQs() {
    const C = this.C;
    this.hqBanners = [];
    this.def.hq.forEach((hq, team) => {
      const y = this.height(hq.x, hq.z);
      const st = { x: hq.x, z: hq.z, yaw: hq.yaw };
      for (const [lx, lz] of [[-14, 6], [-8, 7], [9, 6], [15, 7]]) {
        const [x, z] = this.L(st, lx, lz);
        this.wallTent(x, z, hq.yaw + (lx < 0 ? 0.12 : -0.1));
      }
      // Полевая кухня дымит, рядом стол с картой, козлы с винтовками
      const [kx, kz] = this.L(st, -4.5, 9.5), ky = this.height(kx, kz), ks = { x: kx, z: kz, yaw: hq.yaw + 0.4 };
      const K = (lx, ly, lz) => { const [a, b] = this.L(ks, lx, lz); return [a, ky + ly, b]; };
      this.sb.cyl(0.42, 0.38, 0.7, 12, ...K(0, 0.95, 0), IRON_K); this.sb.cyl(0.44, 0.44, 0.05, 12, ...K(0, 1.32, 0), IRON_K);
      this.sb.box(0.95, 0.4, 1.5, ...K(0, 0.55, 0.15), IRON_K, ks.yaw);
      this.sb.cyl(0.08, 0.09, 1.7, 8, ...K(0.25, 1.75, 0.6), IRON_K);
      for (const s of [-1, 1]) {
        this.sb.cyl(0.45, 0.45, 0.07, 14, ...K(s * 0.6, 0.45, 0.1), C.woodDark, 0, ks.yaw, Math.PI / 2);
        this.sb.cyl(0.1, 0.1, 0.12, 8, ...K(s * 0.6, 0.45, 0.1), IRON_K, 0, ks.yaw, Math.PI / 2);
      }
      this.addBox(kx, kz, ky, ky + 1.4, 0.7, 0.9, ks.yaw, 'metal');
      const [sx, sy, sz] = K(0.25, 2.7, 0.6);
      this.smokers.push({ x: sx, y: sy, z: sz, rate: 4, thin: true });
      const [tx, tz] = this.L(st, 5.5, 3.5), ty = this.height(tx, tz), ts = { x: tx, z: tz, yaw: hq.yaw - 0.3 }, Q = (lx, lz) => this.L(ts, lx, lz);
      this.sb.box(1.7, 0.06, 0.95, tx, ty + 0.8, tz, C.wood, ts.yaw);
      for (const [a, b] of [[-0.75, -0.4], [0.75, -0.4], [-0.75, 0.4], [0.75, 0.4]]) { const [u, w] = Q(a, b); this.sb.box(0.07, 0.85, 0.07, u, ty + 0.4, w, C.woodDark, ts.yaw); }
      this.sb.box(1.1, 0.012, 0.7, tx, ty + 0.84, tz, 0xb8ae94, ts.yaw + 0.08);
      { const [u, w] = Q(0.62, -0.28); this.sb.cyl(0.05, 0.06, 0.2, 8, u, ty + 0.93, w, IRON_K); }
      this.addBox(tx, tz, ty, ty + 0.85, 0.85, 0.48, ts.yaw, 'wood');
      const [px0, pz0] = this.L(st, 11.5, 0.5), py0 = this.height(px0, pz0);
      for (let k = 0; k < 5; k++) {
        const a = (k / 5) * TAU, bx = px0 + Math.cos(a) * 0.42, bz = pz0 + Math.sin(a) * 0.42;
        limb(this.sb.get(C.wood), bx, py0 + 0.02, bz, px0 + Math.cos(a) * 0.17, py0 + 0.72, pz0 + Math.sin(a) * 0.17, 0.035, 0.024, C.wood, 6);
        limb(this.sb.get(IRON_K), px0 + Math.cos(a) * 0.17, py0 + 0.72, pz0 + Math.sin(a) * 0.17, px0 - Math.cos(a) * 0.03, py0 + 1.26, pz0 - Math.sin(a) * 0.03, 0.014, 0.01, IRON_K, 5);
      }
      for (const [lx, lz] of [[-18, -4], [18, -3], [4, 9]]) {
        const [x, z] = this.L(st, lx, lz);
        this.solid(1, 1, 1, x, this.height(x, z), z, hq.yaw + 0.3, C.wood, 'wood');
        this.solid(1, 1, 1, x + 1.1, this.height(x + 1.1, z), z + 0.2, hq.yaw, C.woodDark, 'wood');
      }
      for (const lx of [-10, 10]) {
        const [x, z] = this.L(st, lx, -10);
        this.sandbags(x, z, hq.yaw, 6);
      }
      // Высокий флагшток штаба
      const [px, pz] = this.L(st, 0, 2);
      this.sb.cyl(0.08, 0.1, 11, 6, px, y + 5.5, pz, 0x8a8172);
      this.hqBanners.push({ x: px, y: y + 9.6, z: pz, team });
    });
  }
  // Костёр у каждой точки: кольцо камней и сложенные шалашом поленья. Днём дымит, ночью горит
  buildCampfires() {
    const r = rng(this.noise.seed + 31), char = 0x2a2420;
    for (const f of this.def.flags) for (let k = 0; k < 40; k++) {
      const a = r() * Math.PI * 2, R = r.range(4.5, f.r * 0.8), x = f.x + Math.cos(a) * R, z = f.z + Math.sin(a) * R, y = this.height(x, z);
      if (this.blockedAt(x, z, y, k < 28 ? 2.8 : 1.8) || this.groundAt(x, z, 60) > y + 0.1 || [[1.2, 0], [-1.2, 0], [0, 1.2], [0, -1.2]].some(([u, v]) => Math.abs(this.height(x + u, z + v) - y) > 0.22)) continue;
      for (let i = 0; i < 9; i++) {
        const b = (i / 9) * Math.PI * 2 + r() * 0.3, s = r.range(0.13, 0.2), u = x + Math.cos(b) * 0.55, v = z + Math.sin(b) * 0.55;
        this.sb.box(s * 1.5, s, s * 1.2, u, this.height(u, v) + s * 0.35, v, this.C.stone, b + r(), r() * 0.4, r() * 0.4);
      }
      for (let i = 0; i < 5; i++) {
        const b = (i / 5) * Math.PI * 2 + r() * 0.4, t = 0.62;
        this.sb.cyl(0.04, 0.055, 0.72, 6, x + Math.sin(b) * 0.17, y + 0.26, z + Math.cos(b) * 0.17, i % 2 ? char : this.C.woodDark, -t, b, 0);
      }
      this.fires.push({ x, y, z });
      break;
    }
  }
  buildFlagPoles() {
    this.flagPoles = this.def.flags.map((f) => {
      const y = this.groundAt(f.x, f.z, this.height(f.x, f.z) + 3);
      this.sb.cyl(0.07, 0.09, 9, 6, f.x, y + 4.5, f.z, 0x8a8172);
      this.sb.cyl(0.55, 0.7, 0.4, 7, f.x, y + 0.15, f.z, this.C.stone);
      this.addCyl(f.x, f.z, y, y + 9, 0.12, 'metal');
      return { x: f.x, y, z: f.z };
    });
  }
  buildTrees() {
    const r = this.rand;
    const T = this.theme;
    const types = {};
    for (const spec of this.def.trees) {
      let placed = 0, tries = 0;
      while (placed < spec.count && tries++ < spec.count * 30) {
        const x = r.range(spec.xMin ?? -PLAY, spec.xMax ?? PLAY), z = r.range(spec.zMin ?? -PLAY, spec.zMax ?? PLAY);
        if (this.nearFootprint(x, z, 2.5)) continue;
        if (this.def.flags.some((f) => Math.hypot(x - f.x, z - f.z) < 7)) continue;
        if (this.trenchDist[clamp(Math.round(z + HALF), 0, N) * V + clamp(Math.round(x + HALF), 0, N)] < 3) continue;
        if (this.roadDist(x, z) < 3 || this.nearRail(x, z, 4.2)) continue;
        const gap = spec.type === 'bush' || spec.type === 'sapling' ? 1.3 : 2.2;
        if (this.trees.some((t) => Math.abs(t.x - x) < gap && Math.abs(t.z - z) < gap)) continue;
        const s = r.range(0.8, 1.3);
        const y = this.height(x, z) - 0.2;
        const tree = { x, z, y, s, type: spec.type, fallen: false };
        this.trees.push(tree);
        (types[spec.type] ||= []).push(tree);
        // Кусты проходимы; молодое деревце — тонкий ствол, который свалит даже броневик
        if (spec.type !== 'bush') {
          const thin = spec.type === 'sapling', low = spec.type === 'cactus';
          tree.col = this.addCyl(x, z, y, y + (thin ? 3 : low ? 1.9 : 7) * s, (thin ? 0.1 : low ? 0.8 : spec.type === 'palm' ? 0.24 : 0.32) * s, 'wood');
          tree.col.tree = tree;
        }
        placed++;
      }
    }
    this.treeFields = [];
    const bark = this.mat('bark');
    const leafMat = this.gfx ? this.gfx.foliage('leaves') : this.mat('leaves');
    const leafCols = T.leaves.map((h) => new THREE.Color(h)), white = new THREE.Color(0xffffff);
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), p = new THREE.Vector3(), sc = new THREE.Vector3();
    // Опушка на гряде за границей: без столкновений и не на миникарте
    const belt = this.rimTrees(types);
    for (const [type, own] of Object.entries(types)) {
      const near = this.treeModel(type, false), far = this.treeModel(type, true);
      const [hgt, rad] = TREE_SIZE[type] || [10, 4], lt = LEAF_TINT[type], list = own.concat(belt[type] || []);
      list.forEach((t, i) => {
        const r = i < own.length ? this.rand : belt.r;
        e.set(r.range(-0.05, 0.05), r() * TAU, r.range(-0.05, 0.05));
        q.setFromEuler(e);
        m4.compose(p.set(t.x, t.y, t.z), q, sc.set(t.s, t.s * r.range(0.9, 1.15), t.s));
        t.q = q.clone(); t.sc = sc.clone();
        t.m = Float32Array.from(m4.elements);
        t.h = hgt * t.sc.y; t.r = Math.hypot(t.h * 0.5, rad * t.s);
        const lc = leafCols[i % leafCols.length].clone();
        if (lt) { lc.r *= lt[0]; lc.g *= lt[1]; lc.b *= lt[2]; }
        if (this.def.theme === 'winter') lc.lerp(white, 0.12);
        // Кусты в пустыне выгоревшие, оливково-серые
        if (this.desert && type === 'bush') { const g = this.greenAt(t.x, t.z); lc.lerp(_dry, 0.75 - g * 0.6); }
        t.tint = [lc.r, lc.g, lc.b];
      });
      const parts = [{ near: near.trunk.build(), far: far.trunk.vertexCount ? far.trunk.build() : null, mat: bark }];
      if (near.crown.vertexCount) parts.push({ near: near.crown.build(), far: far.crown.build(), mat: near.leaf !== 'leaves' && this.gfx ? this.gfx.foliage(near.leaf) : leafMat, tint: true });
      this.treeFields.push(new LodField(this.group, list, parts, 'tree:' + type));
    }
  }
  rimTrees(types) {
    const r = rng(this.noise.seed + 3), out = Object.defineProperty({}, 'r', { value: r }), n = this.noise, theme = this.def.theme, k = this.quality > 0 ? 1 : 0.5;
    const mix = { autumn: [['poplar', 3], ['birch', 3], ['oak', 4], ['bush', 7]], forest: [['pine', 4], ['spruce', 4], ['birch', 4], ['oak', 3], ['bush', 6]], winter: [['spruce', 6], ['pine', 4]], desert: [['palm', 2], ['bush', 6], ['cactus', 2]] }[theme] || [];
    const bag = mix.filter(([t]) => types[t]).flatMap(([t, w]) => Array(w).fill(t)), want = ({ desert: 170, forest: 760, winter: 620 }[theme] || 560) * k;
    for (let i = 0, tries = 0; bag.length && i < want && tries < want * 14; tries++) {
      const x = r.range(-268, 268), z = r.range(-268, 268), e = Math.max(Math.abs(x), Math.abs(z)) - PLAY;
      if (e < 2.5 || r() < e / 270 || (n.fbm(x * 0.03 + 12, z * 0.03 - 40, 2) < (theme === 'forest' ? -0.35 : -0.05) && r() > 0.12)) continue;
      const type = bag[Math.floor(r() * bag.length)];
      const y = this.baseHeight(x, z) - 0.25;
      if (type === 'bush' && e > 45) continue;
      if (type !== 'bush' && Math.hypot(this.baseHeight(x + 1, z) - this.baseHeight(x - 1, z), this.baseHeight(x, z + 1) - this.baseHeight(x, z - 1)) > 1.7) continue;
      (out[type] ||= []).push({ x, z, y, s: r.range(0.8, 1.35), type, fallen: false });
      i++;
    }
    return out;
  }
  // Модель дерева: ствол с ветками и крона из карточек листвы. low — дальний вид: без тонких веток,
  // карточек втрое меньше, зато каждая крупнее
  treeModel(type, low) {
    const trunkCol = this.def.theme === 'winter' ? 0x4d3d30 : 0x4b4036, deadCol = 0x3f3a33;
    const plane = CARD || (CARD = Object.assign(new THREE.PlaneGeometry(1, 1), { userData: { uv: true } }));
    const rr = rng(4242 + hashStr(type) % 1000);
    const trunk = new GeoBuilder(), crown = new GeoBuilder();
    let needles = false;
    if (EXTRA_TREES[type]) return { trunk, crown, leaf: EXTRA_TREES[type](trunk, crown, low, rr) || 'leaves' };
    const branch = (...a) => { if (!low || a[6] >= 0.1) limb(trunk, ...a.slice(0, 9), low ? 5 : a[9]); };
    const card = (m, j) => crown.add(plane, m, 0xffffff, j);
    const flare = { oak: 0.4, willow: 0.5, birch: 0.2, poplar: 0.26, pine: 0.27, spruce: 0.23, dead: 0.3, deadpine: 0.26 }[type] || 0;
    // Хвойная лапа: от точки наружу под углом a, длиной L, наклон tilt (вверх — плюс)
    const bough = (x, y, z, a, L, w, tilt, j) => crown.add(boughGeo(low), GeoBuilder.mat(x, y, z, -tilt, a, 0, L * w, L, L), 0xffffff, j);
    // Нормали карточек — наружу от оси кроны и вверх: листва освещается объёмно с обеих сторон
    const outNormals = (b, start, cx, cy, cz, up) => {
      for (let k = start; k < b.pos.length; k += 3) {
        const nx = b.pos[k] - cx, nz = b.pos[k + 2] - cz, l = Math.hypot(nx, up, nz) || 1;
        b.norm[k] = nx / l; b.norm[k + 1] = up / l; b.norm[k + 2] = nz / l;
      }
    };
    // Пучок карточек листвы; нормали смотрят от центра кроны, чтобы листва освещалась объёмно
    const clump = (cx, cy, cz, rad, n, size) => {
      const b = crown, start = b.pos.length;
      if (low) { n = Math.max(2, Math.round(n * 0.3)); size *= 1.7; } else { n = Math.round(n * 1.35); size *= 0.92; }
      for (let i = 0; i < n; i++) {
        const a = rr() * TAU, el = (rr() - 0.5) * 1.2, d = rad * Math.cbrt(rr()) * (low ? 0.6 : 0.8);
        const px = cx + Math.cos(a) * Math.cos(el) * d, py = cy + Math.sin(el) * d * 0.7, pz = cz + Math.sin(a) * Math.cos(el) * d;
        card(GeoBuilder.mat(px, py, pz, (rr() - 0.5) * 1.6, rr() * TAU, (rr() - 0.5) * 1.2, size, size, 1), 0.14);
      }
      for (let k = start; k < b.pos.length; k += 3) {
        const nx = b.pos[k] - cx, ny = b.pos[k + 1] - cy + rad * 0.4, nz = b.pos[k + 2] - cz, l = Math.hypot(nx, ny, nz) || 1;
        b.norm[k] = nx / l; b.norm[k + 1] = ny / l; b.norm[k + 2] = nz / l;
      }
    };
    if (type === 'dead') {
      branch(0, 0, 0, 0.15, 5.8, 0.05, 0.32, 0.08, deadCol, 8);
      for (let k = 0; k < 5; k++) {
        const a = (k / 5) * TAU + rr(), h = 2.2 + k * 0.7, L = 1.0 + rr() * 1.2;
        const ex = Math.cos(a) * L, ez = Math.sin(a) * L, ey = h + 0.6 + rr() * 0.8;
        limb(trunk, 0.04, h, 0.02, ex, ey, ez, 0.09, 0.03, deadCol, 5);
        branch(ex, ey, ez, ex * 1.3 + (rr() - 0.5) * 0.5, ey + 0.5, ez * 1.3, 0.03, 0.012, deadCol, 4);
      }
    } else if (type === 'poplar') {
      branch(0, 0, 0, 0, 8.6, 0, 0.26, 0.07, trunkCol, 10);
      for (let k = 0; k < 4; k++) {
        const a = rr() * TAU, h = 2.8 + k * 1.3;
        branch(0, h, 0, Math.cos(a) * 0.7, h + 1.2, Math.sin(a) * 0.7, 0.06, 0.02, trunkCol, 5);
      }
      for (let k = 0; k < 9; k++) clump((rr() - 0.5) * 0.4, 3.2 + k * 0.68, (rr() - 0.5) * 0.4, 1.3 * (1 - k / 13), 9, 1.45);
    } else if (type === 'oak') {
      branch(0, 0, 0, 0.1, 3.0, 0.05, 0.4, 0.26, trunkCol, 12);
      const ends = [];
      for (let k = 0; k < 5; k++) {
        const a = (k / 5) * TAU + rr() * 0.5, h = 2.4 + rr() * 0.8, L = 1.6 + rr() * 0.8;
        const ex = Math.cos(a) * L, ez = Math.sin(a) * L, ey = h + 1.6 + rr() * 0.8;
        branch(0.05, h, 0.02, ex, ey, ez, 0.17, 0.07, trunkCol, 7);
        branch(ex, ey, ez, ex * 1.35, ey + 0.7, ez * 1.35, 0.07, 0.03, trunkCol, 5);
        ends.push([ex * 1.2, ey + 0.5, ez * 1.2]);
      }
      for (const [x, y, z] of ends) clump(x, y, z, 1.5, 12, 1.7);
      clump(0, 5.6, 0, 1.9, 18, 1.9);
      clump(0, 6.7, 0, 1.4, 11, 1.6);
    } else if (type === 'pine') {
      // Сосна: высокий голый ствол с сухими сучками, крона — плоские «подушки» хвои на изогнутых ветвях
      needles = true;
      limb(trunk, 0, 0, 0, 0.12, 6.2, 0.05, 0.27, 0.17, trunkCol, low ? 6 : 11);
      limb(trunk, 0.12, 6.1, 0.05, 0.02, 10.7, -0.05, 0.172, 0.05, 0x7a5236, low ? 5 : 9);
      if (!low) for (let k = 0; k < 7; k++) { const a = rr() * TAU, y = 2 + k * 0.6, L = 0.35 + rr() * 0.5; branch(0.03, y, 0.02, Math.cos(a) * L, y + 0.1 + rr() * 0.2, Math.sin(a) * L, 0.035, 0.012, deadCol, 4); }
      const T = low ? 8 : 12;
      for (let i = 0; i < T; i++) {
        const t = i / (T - 1), y = 5.2 + t * 5.0, L = (2.5 - t * 1.75) * (0.8 + rr() * 0.4), a = i * 2.4 + rr() * 0.6, ca = Math.cos(a), sa = Math.sin(a), up = 0.35 + t * 0.35;
        branch(0.05, y, 0.02, ca * L * 0.75, y + up, sa * L * 0.75, 0.08 - t * 0.04, 0.025, 0x6b4a34, 5);
        const n = low ? 4 : 9;
        for (let k = 0; k < n; k++) {
          const b1 = a + (k / n) * TAU + rr() * 0.4, R = (1.1 - t * 0.35) * (0.8 + rr() * 0.4) * (low ? 1.3 : 1);
          bough(ca * L * 0.72, y + up + rr() * 0.12, sa * L * 0.72, b1, R, low ? 1.5 : 1, 0.28 + rr() * 0.3, 0.12);
        }
      }
      for (let k = 0; k < (low ? 3 : 6); k++) bough(0, 10.4, -0.03, (k / (low ? 3 : 6)) * TAU, 0.85, 1, 0.75 + rr() * 0.3, 0.1);
      outNormals(crown, 0, 0, 0, 0, 1.1);
    } else if (type === 'spruce') {
      // Ель: частые ярусы опущенных лап конусом почти до земли, верхушка острая
      needles = true;
      branch(0, 0, 0, 0, 10.2, 0, 0.23, 0.02, trunkCol, 9);
      const T = low ? 11 : 17;
      for (let i = 0; i < T; i++) {
        const t = i / (T - 1), y = 0.75 + Math.pow(t, 0.95) * 9.1, R = 2.55 * Math.pow(1 - t * 0.96, 0.9) + 0.16, n = low ? (i > 7 ? 4 : 6) : Math.max(4, Math.round(4 + R * 2.7)), w = low ? 1.35 : 0.82;
        for (let k = 0; k < n; k++) {
          const a = (k / n) * TAU + i * 1.1 + rr() * 0.4;
          bough(0, y + (rr() - 0.5) * 0.25, 0, a, R * (0.82 + rr() * 0.3), w * (1 + t * 0.4), -0.12 + t * 0.75 - rr() * 0.14, 0.14);
        }
      }
      for (let k = 0; k < 3; k++) bough(0, 9.75, 0, (k / 3) * TAU + 0.4, 0.72, 0.7, 1.25, 0.08);
      outNormals(crown, 0, 0, 0, 0, 0.75);
    } else if (type === 'birch') {
      // Берёза: белый ствол с тёмными отметинами, лёгкая свисающая крона
      branch(0, 0, 0, 0.12, 7.6, 0.06, 0.2, 0.06, 0xd9d5c8, 9);
      for (let k = 0; k < 9; k++) {
        const h = 0.5 + k * 0.75 + rr() * 0.3, a = rr() * TAU, rad = 0.2 - h * 0.017, w = 0.05 + rr() * 0.05;
        if (!low) trunk.box(0.09, w, 0.03, Math.cos(a) * rad + 0.12 * h / 7.6, h, Math.sin(a) * rad + 0.06 * h / 7.6, 0x2a2622, Math.PI / 2 - a, 0, 0, 0.1);
      }
      const ends = [];
      for (let k = 0; k < 6; k++) {
        const a = (k / 6) * TAU + rr() * 0.6, h = 3.2 + k * 0.62, L = 1.1 + rr() * 0.7;
        const ex = Math.cos(a) * L, ez = Math.sin(a) * L, ey = h + 0.9 + rr() * 0.5;
        branch(0.06, h, 0.03, ex, ey, ez, 0.06, 0.02, 0xcfcabb, 5);
        ends.push([ex, ey, ez]);
      }
      for (const [x, y, z] of ends) { clump(x, y, z, 1.15, 10, 1.15); clump(x * 1.3, y - 0.75, z * 1.3, 0.8, 7, 1.0); clump(x * 0.45, y + 0.35, z * 0.45, 0.9, 6, 1.1); }
      clump(0.1, 7.4, 0.05, 1.15, 12, 1.15);
      clump(0.1, 8.3, 0.05, 0.6, 5, 0.95);
    } else if (type === 'willow') {
      // Ива: толстый наклонный ствол, раскидистая крона и свисающие пряди
      branch(0, 0, 0, 0.3, 2.6, 0.1, 0.5, 0.34, trunkCol, 12);
      const ends = [];
      for (let k = 0; k < 6; k++) {
        const a = (k / 6) * TAU + rr() * 0.4, L = 2.0 + rr() * 0.9;
        const ex = 0.3 + Math.cos(a) * L, ez = 0.1 + Math.sin(a) * L, ey = 4.6 + rr() * 0.8;
        branch(0.3, 2.5, 0.1, ex * 0.6, ey, ez * 0.6, 0.2, 0.09, trunkCol, 7);
        branch(ex * 0.6, ey, ez * 0.6, ex, ey - 0.3, ez, 0.09, 0.03, trunkCol, 5);
        ends.push([ex, ey, ez]);
      }
      clump(0.3, 5.4, 0.1, 2.0, 16, 1.7);
      for (const [x, y, z] of ends) {
        clump(x, y, z, 1.1, 8, 1.4);
        const st0 = crown.pos.length;
        for (let q2 = 0; q2 < (low ? 2 : 5); q2++) {
          const len = 2.2 + rr() * 1.6;
          card(GeoBuilder.mat(x + (rr() - 0.5) * 1.6, y - len / 2 + 0.2, z + (rr() - 0.5) * 1.6, 0, rr() * TAU, 0, low ? 1.8 : 0.9, len, 1), 0.14);
        }
        outNormals(crown, st0, 0.3, 0, 0.1, 0.7);
      }
    } else if (type === 'bush') {
      // Куст: несколько прутьев и плотная листва у самой земли
      for (let k = 0; k < 5; k++) { const a = rr() * TAU, L = 0.5 + rr() * 0.5; branch(0, 0, 0, Math.cos(a) * L, 0.9 + rr() * 0.6, Math.sin(a) * L, 0.035, 0.012, trunkCol, 4); }
      clump(0, 0.85, 0, 1.15, 16, 1.25);
      clump(0.5, 0.6, 0.3, 0.8, 8, 1.0);
      clump(-0.45, 0.65, -0.3, 0.8, 8, 1.0);
    } else if (type === 'sapling') {
      limb(trunk, 0, 0, 0, 0.08, 3.4, 0.03, 0.07, 0.02, trunkCol, low ? 4 : 5);
      for (let k = 0; k < 3; k++) { const a = rr() * TAU, h = 1.6 + k * 0.5; branch(0.04, h, 0, Math.cos(a) * 0.5, h + 0.5, Math.sin(a) * 0.5, 0.025, 0.01, trunkCol, 4); }
      clump(0.06, 2.9, 0.02, 0.85, 10, 0.95);
      clump(0, 2.2, 0, 0.6, 5, 0.8);
    } else if (type === 'deadpine') {
      branch(0, 0, 0, 0, 7.5, 0, 0.26, 0.05, 0x3d342c, 8);
      for (let i = 0; i < 9; i++) {
        const a = rr() * TAU, y = 2.2 + i * 0.55, L = 0.6 + rr() * 0.6;
        branch(0, y, 0, Math.cos(a) * L, y - 0.15, Math.sin(a) * L, 0.035, 0.01, 0x3d342c, 4);
      }
    }
    // Комель шире ствола и уходит в землю корнями
    if (!low && flare) for (let k = 0; k < 5; k++) { const a = (k / 5) * TAU + rr() * 0.5; limb(trunk, 0, 0.62, 0, Math.cos(a) * flare * 1.9, -0.05, Math.sin(a) * flare * 1.9, flare * 0.62, flare * 0.3, type === 'birch' ? 0x6d675c : trunkCol, 5); }
    // В глубине кроны и снизу темнее: без этого листва выглядит плоской
    if (crown.pos.length) {
      const P = crown.pos, C = crown.col; let x0 = 0, z0 = 0, y0 = 1e9, y1 = -1e9;
      for (let k = 0; k < P.length; k += 3) { x0 += P[k]; z0 += P[k + 2]; y0 = Math.min(y0, P[k + 1]); y1 = Math.max(y1, P[k + 1]); }
      x0 /= P.length / 3; z0 /= P.length / 3;
      let rm = 0;
      for (let k = 0; k < P.length; k += 3) rm = Math.max(rm, Math.hypot(P[k] - x0, P[k + 2] - z0));
      for (let k = 0; k < P.length; k += 3) {
        const h = (P[k + 1] - y0) / (y1 - y0), wide = needles ? Math.max(0.3, (1 - h) * rm + 0.25) : rm, q = Math.hypot(P[k] - x0, P[k + 2] - z0) / wide;
        const sh = needles ? 0.42 + 0.68 * smoothstep(0.1, 0.95, q) : (0.55 + 0.5 * smoothstep(0.2, 0.95, Math.hypot(q, Math.max(0, h * 2 - 1)))) * (0.8 + 0.25 * h);
        C[k] *= sh; C[k + 1] *= sh; C[k + 2] *= sh;
      }
      // Зимой на лапах лежит снег: у каждой своя доля, гуще к середине. Цвет вершины делим на оттенок хвои
      if (needles && this.def.theme === 'winter') {
        const per = low ? 4 : 9, W = [9.5, 6.6, 8.2];
        for (let v = 0; v < P.length / 3; v += per) {
          const s = Math.max(0, rr() * 1.35 - 0.3);
          for (let i = 0; i < per; i++) { const mid = low ? 0.55 : i % 3 === 1 ? 1 : 0.3, along = low ? (i > 1 ? 0.8 : 0.4) : [0.35, 1, 0.7][(i / 3) | 0], a = clamp(s * mid * along, 0, 0.9), k = (v + i) * 3; for (let q = 0; q < 3; q++) C[k + q] = lerp(C[k + q], W[q] * 0.8, a); }
        }
      }
    }
    return { trunk, crown, leaf: needles ? 'needles' : 'leaves' };
  }
  buildRocks() {
    const n = this.def.rocks || 0;
    const r = this.rand;
    let placed = 0, tries = 0;
    while (placed < n && tries++ < n * 30) {
      const x = r.range(-PLAY + 5, PLAY - 5), z = r.range(-PLAY + 5, PLAY - 5);
      if (this.nearFootprint(x, z, 3) || this.roadDist(x, z) < 3 || this.nearRail(x, z, 5)) continue;
      if (this.def.flags.some((f) => Math.hypot(x - f.x, z - f.z) < 6)) continue;
      const s = r.range(0.8, 2.2), y = this.height(x, z);
      this.sb.rock(s, x, y + s * 0.3, z, this.desert ? CLAY.rock : BOULDER, 1.2, 0.8, 1, r() * 3);
      if (this.desert) for (let k = 0; k < 3; k++) { const a = r() * TAU, q = s * r.range(0.9, 1.6), b = s * r.range(0.2, 0.5), bx = x + Math.cos(a) * q, bz = z + Math.sin(a) * q; this.sb.rock(b, bx, this.height(bx, bz) + b * 0.3, bz, CLAY.rock, 1.2, 0.7, 1, r() * 3); }
      if (this.def.theme === 'winter') r(); // снег сверху ложится материалом
      this.addCyl(x, z, y - 1, y + s * 0.9, s * 0.95, 'stone');
      placed++;
    }
  }
  // Пни и поваленные стволы
  buildForestProps() {
    const r = this.rand, d = this.def;
    const place = (n, pad, fn) => {
      let placed = 0, tries = 0;
      while (placed < n && tries++ < n * 30) {
        const x = r.range(-PLAY + 5, PLAY - 5), z = r.range(-PLAY + 5, PLAY - 5);
        if (this.nearFootprint(x, z, pad) || this.roadDist(x, z) < pad || this.nearRail(x, z, pad + 4)) continue;
        if (this.def.flags.some((f) => Math.hypot(x - f.x, z - f.z) < 6)) continue;
        if (this.trenchDist[clamp(Math.round(z + HALF), 0, N) * V + clamp(Math.round(x + HALF), 0, N)] < 3.5) continue;
        if (this.blockedAt(x, z, this.height(x, z), pad * 0.6)) continue;
        fn(x, z, this.height(x, z));
        placed++;
      }
    };
    place(d.stumps || 0, 2, (x, z, y) => {
      const rad = r.range(0.28, 0.5), h = r.range(0.35, 0.8);
      this.sb.cyl(rad * 0.9, rad * 1.15, h, 9, x, y + h / 2 - 0.05, z, 0x4b4036, 0, r() * 3, 0, 0.08);
      this.sb.cyl(rad * 0.84, rad * 0.84, 0.03, 9, x, y + h - 0.03, z, 0x7a5c3c, 0, 0, 0, 0.08);
      this.addCyl(x, z, y - 0.2, y + h, rad, 'wood');
    });
    place(d.fallen || 0, 4, (x, z, y) => {
      const L = r.range(3.5, 6.5), rad = r.range(0.2, 0.34), yaw = r() * TAU;
      this.beginPiece();
      this.sb.cyl(rad * 0.8, rad, L, 8, x, y + rad * 0.85, z, 0x4b4036, 0, yaw, Math.PI / 2, 0.08);
      for (let k = 0; k < 3; k++) {
        const t = r.range(-0.4, 0.4) * L, bx = x + Math.cos(yaw) * t, bz = z - Math.sin(yaw) * t;
        this.sb.cyl(0.03, 0.05, 0.9, 5, bx, y + rad * 1.5 + 0.3, bz, 0x4b4036, r.range(-0.6, 0.6), 0, r.range(-0.6, 0.6), 0.08);
      }
      this.addBox(x, z, y - 0.2, y + rad * 1.8, L / 2, rad, yaw, 'wood');
      this.endPiece({ strength: 2, x, z, rad: L / 2, y0: y, y1: y + rad * 2, color: 0x5b4a36 });
    });
  }
  roadDist(x, z) {
    let best = 99;
    for (const road of this.def.roads) for (let i = 0; i + 1 < road.length; i++) {
      const d = segDist(x, z, road[i][0], road[i][1], road[i + 1][0], road[i + 1][1]);
      if (d < best) best = d;
    }
    return best;
  }
  kindMap() {
    const C = this.C, m = new Map();
    const set = (k, ...hs) => hs.forEach((h) => m.set(h, k));
    set('concrete', 0x8a8a82, 0x7d7d76, 0x7d7a74, 0x8c8a86, 0xe8eef2);
    set('cloth', 0x9a8a62, 0x8d8369, 0xa79f8a, this.bagCol, C.canvas, 0xb8ae94);
    set('hay', HAY);
    set('metal', 0x5a5c4c, 0x4a4640, 0x4f4235, 0x2e2924, 0x9a7b3f, 0x8a8172);
    set('wood', C.wood, C.woodDark, 0x7a5c3c, 0x3b3128, 0x6b4a2c);
    set('roof', C.roof);
    set('brick', C.brick);
    set('stone', C.stone);
    set('boulder', BOULDER);
    if (this.desert) {
      set('adobe', CLAY.adobe, CLAY.adobe2, CLAY.white, CLAY.dark);
      set('sandstone', CLAY.sandstone, CLAY.sandstone2);
      set('boulder', CLAY.rock);
      set('metal', CLAY.iron, CLAY.iron2, CLAY.red, CLAY.brass, CLAY.rust, CLAY.rail);
      set('wood', CLAY.sleeper, 0x5b4632, CLAY.paint, CLAY.paint2);
      set('cloth', CLAY.tent, 0x40352d, 0x4a3a2e, ...CLAY.cloth);
    }
    return (c) => m.get(c) || 'plain';
  }
  mat(kind = 'plain') {
    if (!this.gfx) {
      if (!this._mat) this._mat = new THREE.MeshLambertMaterial({ vertexColors: true });
      return this._mat;
    }
    const o = MAT_OPTS[kind] || MAT_OPTS.plain;
    return this.gfx.triplanar(o.tex || kind, o);
  }
  // Материал падающего куска: рисунок держится за кусок, а не за место в мире
  bodyMat(kind) {
    if (!this.gfx) return this.mat(kind);
    const o = MAT_OPTS[kind] || MAT_OPTS.plain;
    return this.gfx.triplanar(o.tex || kind, { ...o, local: true, instColor: false, key: (o.key || '') + 'body' });
  }
  // Плотность травы и её оттенок в точке
  grassAt(x, z) {
    const i = clamp(Math.round(x + HALF), 0, N), j = clamp(Math.round(z + HALF), 0, N);
    return this.grassW[j * V + i];
  }
  // Что растёт в точке: 0 — трава, 1 — высокая трава куртинами, 2 — цветы полянами (маки), 3 — папоротник и бурьян
  coverAt(x, z, rv) {
    const n = this.noise, th = this.def.theme;
    if (th === 'winter') return rv < 0.25 ? 1 : rv < 0.33 ? 2 : rv < 0.4 ? 3 : 0;
    if (th === 'desert') return rv < 0.16 ? 1 : rv < 0.22 ? 2 : rv < 0.42 ? 3 : 0;
    const patch = n.get(x * 0.045 + 77, z * 0.045 - 31), tall = n.get(x * 0.06 - 13, z * 0.06 + 55);
    if (patch > 0.36 && rv < 0.3) return 2;
    if (rv < 0.012) return 2;
    // Папоротник — куртинами в тени, на лугу изредка
    if (rv > (th === 'forest' ? 0.985 - 0.33 * smoothstep(0.02, 0.4, n.get(x * 0.07 + 21, z * 0.07 + 8)) : 0.988)) return 3;
    if (tall > 0.22 && rv > 0.55) return 1;
    return 0;
  }
  // Близость к воде: у колодца трава зелёная и густая, дальше — сухие кустики
  greenAt(x, z) {
    const o = this.def.oasis;
    return o ? 1 - smoothstep(o.r * 0.45, o.r, Math.hypot(x - o.x, z - o.z)) : 0;
  }
  tintAt(x, z) {
    if (this.def.theme === 'winter') return [1.0, 0.92, 0.76];
    if (this.desert) { const g = this.greenAt(x, z); return [lerp(0.86, 0.42, g), lerp(0.7, 0.55, g), lerp(0.42, 0.2, g)]; }
    const n = this.noise.get(x * 0.05 + 9, z * 0.05) * 0.5 + 0.5, m = this.noise.get(x * 0.2, z * 0.2 + 4) * 0.5 + 0.5;
    if (this.def.theme === 'forest') return [lerp(0.17, 0.3, n) + m * 0.05, lerp(0.26, 0.36, n), lerp(0.075, 0.12, n)];
    return [lerp(0.2, 0.36, n) + m * 0.06, lerp(0.24, 0.32, n), lerp(0.09, 0.15, n)];
  }

  // ---------- Меши ----------
  buildMeshes() {
    const T = this.theme, H = this.H, B = this.B;
    const pos = new Float32Array(V * V * 3), col = new Float32Array(V * V * 3);
    this.srgb = new Uint8ClampedArray(V * V * 3);
    const cG = new THREE.Color(T.grass), cG2 = new THREE.Color(T.grass2), cM = new THREE.Color(T.mud), cM2 = new THREE.Color(T.mud2);
    const cD = new THREE.Color(T.dark), cR = new THREE.Color(T.road), c = new THREE.Color(), c2 = new THREE.Color();
    const nz = this.noise;
    // Предрасчёт расстояния до дорог
    const RD = new Float32Array(V * V).fill(99);
    for (const road of this.def.roads) for (let s = 0; s + 1 < road.length; s++) {
      const [ax, az] = road[s], [bx, bz] = road[s + 1];
      this.forEachVertex(Math.min(ax, bx) - 4, Math.min(az, bz) - 4, Math.max(ax, bx) + 4, Math.max(az, bz) + 4, (k, x, z) => {
        const d = segDist(x, z, ax, az, bx, bz);
        if (d < RD[k]) RD[k] = d;
      });
    }
    for (const rl of this.rails) this.forLine(rl.line.map((p) => [p.x, p.z]), 4, (k, x, z, q) => { if (q < RD[k]) RD[k] = q; });
    const winter = this.def.theme === 'winter', desert = this.desert, WD = this.wadiDist;
    const SPL = new Float32Array(V * V * 4), TNT = new Float32Array(V * V * 3), UV = new Float32Array(V * V * 2);
    this.grassW = new Float32Array(V * V);
    for (let j = 0; j < V; j++) for (let i = 0; i < V; i++) {
      const k = j * V + i, x = i - HALF, z = j - HALF;
      pos[k * 3] = x; pos[k * 3 + 1] = H[k]; pos[k * 3 + 2] = z;
      UV[k * 2] = x * 0.33; UV[k * 2 + 1] = z * 0.33;
      const n1 = nz.get(x * 0.08, z * 0.08) * 0.5 + 0.5, n2 = nz.get(x * 0.03 + 50, z * 0.03) * 0.5 + 0.5;
      c.copy(cG).lerp(cG2, n1);
      let m = 1 - smoothstep(86, 112, Math.abs(z));
      m = clamp(m * (0.6 + 0.6 * n2) * (this.def.mud ?? 1) + (winter ? -0.25 : 0), 0, 1);
      if (desert) m = WD ? 1 - smoothstep(this.def.wadi.w * 0.5, this.def.wadi.w * 0.92, WD[k]) : 0;
      c2.copy(cM).lerp(cM2, n1);
      c.lerp(c2, m * (winter ? 0.55 : 0.88));
      const dep = B[k] - H[k];
      if (dep > 0.25) c.lerp(winter ? cM2 : cD, clamp(dep / 2.4, 0, winter ? 0.7 : 0.85));
      const gx = (i < N ? H[k + 1] : H[k]) - (i > 0 ? H[k - 1] : H[k]);
      const gz = (j < N ? H[k + V] : H[k]) - (j > 0 ? H[k - V] : H[k]);
      const sl = Math.hypot(gx, gz) * 0.5;
      if (winter && sl > 0.5) c.lerp(cM2, clamp((sl - 0.5) * 0.8, 0, 0.6));
      const rd = RD[k];
      if (rd < 2.6) c.lerp(cR, 0.85 * (1 - smoothstep(1.3, 2.6, rd)));
      const jt = 0.93 + 0.14 * this.noise.hash(i, j + 7);
      c.multiplyScalar(jt * (1 - clamp(sl * 0.12, 0, 0.25)));
      col[k * 3] = c.r; col[k * 3 + 1] = c.g; col[k * 3 + 2] = c.b;
      // Веса слоёв: трава/снег, грязь/слякоть, дорога, камень на крутых склонах
      let w1 = clamp(m * (winter ? 0.75 : 1.05) + (n2 - 0.5) * 0.3, 0, 1);
      if (desert) w1 = clamp(m * 1.1 + (n2 - 0.5) * 0.5 * m, 0, 1);
      else if (dep > 0.2) w1 = Math.max(w1, clamp((dep - 0.2) / 0.9, 0, 1) * (winter ? 0.8 : 1));
      let w2 = rd < 2.8 ? 1 - smoothstep(1.2, 2.8, rd) : 0;
      // В песке копают до плотной земли с галькой; такая же земля пятнами проступает из-под песка
      if (desert) w2 = Math.max(w2 * 0.9, clamp((dep - 0.15) / 0.8, 0, 0.85), smoothstep(0.62, 0.8, n2) * 0.6);
      // Камень — на природных склонах; стенки окопов и воронок земляные
      const w3 = sl > 0.5 && dep < 0.3 ? clamp((sl - 0.5) * 1.6, 0, 0.9) : 0;
      const keep = (1 - w2) * (1 - w3);
      SPL[k * 4] = (1 - w1) * keep; SPL[k * 4 + 1] = w1 * keep; SPL[k * 4 + 2] = w2 * (1 - w3); SPL[k * 4 + 3] = w3;
      const ao = 1 - clamp(dep / 2.2, 0, 1) * 0.45;
      const tv = (0.9 + 0.18 * n1) * ao * jt * (1 - clamp(sl * 0.1, 0, 0.2));
      TNT[k * 3] = tv * 1.02; TNT[k * 3 + 1] = tv; TNT[k * 3 + 2] = tv * 0.97;
      if (desert) { const q = n2 * 0.65 + nz.get(x * 0.014 - 7, z * 0.014 + 3) * 0.35, hb = smoothstep(-0.5, 2.5, H[k]) * 0.1; TNT[k * 3] *= 1.05 + hb - q * 0.04; TNT[k * 3 + 1] *= 1.05 + hb - q * 0.13; TNT[k * 3 + 2] *= 1.08 + hb - q * 0.27; }
      this.grassW[k] = dep > 0.3 || w2 > 0.2 ? 0 : SPL[k * 4] * (1 - w3);
      if (desert && this.grassW[k] > 0) {
        // Растительность — кустиками: по краю русла, пятнами в песке и сплошь у воды
        const g = this.greenAt(x, z), edge = WD ? clamp(1 - Math.abs(WD[k] - this.def.wadi.w * 0.95) / 5, 0, 1) * 0.55 : 0;
        this.grassW[k] *= clamp(Math.max(g * 1.1, edge, smoothstep(0.58, 0.85, nz.get(x * 0.11 - 40, z * 0.11 + 8) * 0.5 + 0.5) * 0.8), 0, 1);
      }
      const shade = clamp(1 + (-gx + gz) * 0.25, 0.6, 1.3);
      this.srgb[k * 3] = lin2srgb(c.r) * 255 * shade;
      this.srgb[k * 3 + 1] = lin2srgb(c.g) * 255 * shade;
      this.srgb[k * 3 + 2] = lin2srgb(c.b) * 255 * shade;
    }
    const idx = new Uint32Array(N * N * 6);
    let p = 0;
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const a = j * V + i, b = a + 1, cc = a + V, d = cc + 1;
      idx[p++] = a; idx[p++] = cc; idx[p++] = b;
      idx[p++] = b; idx[p++] = cc; idx[p++] = d;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const textured = !!this.gfx;
    g.setAttribute('color', new THREE.BufferAttribute(textured ? TNT : col, 3));
    g.setAttribute('splat', new THREE.BufferAttribute(SPL, 4));
    g.setAttribute('uv', new THREE.BufferAttribute(UV, 2));
    g.setIndex(new THREE.BufferAttribute(idx, 1));
    g.computeVertexNormals();
    g.computeBoundingSphere();
    const tmat = textured ? this.gfx.terrain(winter ? ['snow', 'slush', 'dirt', 'rock'] : desert ? ['sand', 'clay', 'gravel', 'ochre'] : ['grass', 'mud', 'dirt', 'rock'], { rough: winter ? [0.8, 0.75, 0.9, 0.85] : desert ? [0.94, 0.92, 0.95, 0.9] : [0.95, 0.62, 0.9, 0.85], micro: winter ? [0.1, 0.75, 1, 0.8] : desert ? [0.5, 0.5, 0.9, 0.7] : [0.35, 0.9, 1, 0.8], under: desert ? [0.2, 0.8, 0, 0] : [0, 0, 1, 0] }) : this.mat();
    // Рельеф режем на квадраты по 75 м: рисуются только те, что в кадре. Рисуем его после построек —
    // закрытые ими пиксели земли (самый дорогой материал) видеокарта пропустит
    this.terrainMesh = { geometry: g };
    const CH = 75;
    for (let cj = 0; cj < N; cj += CH) for (let ci = 0; ci < N; ci += CH) {
      const list = new Uint32Array(CH * CH * 6);
      let w = 0;
      for (let j = cj; j < cj + CH; j++) { const from = (j * N + ci) * 6; list.set(idx.subarray(from, from + CH * 6), w); w += CH * 6; }
      const m = new THREE.Mesh(partGeometry(g, list, 4), tmat);
      m.receiveShadow = true;
      m.renderOrder = 1;
      m.name = 'terrain';
      this.group.add(m);
    }

    // Холмы, леса и дымы за краем карты
    this.horizon = new Horizon(this, this.gfx, tmat);
    this.group.add(this.horizon.group);

    // Лужи в воронках
    if (this.def.puddles) {
      const pb = new GeoBuilder();
      for (const cr of this.craters) {
        if (cr.d < 1.2 || this.rand() > this.def.puddles) continue;
        const y = this.height(cr.x, cr.z) + Math.min(0.45, cr.d * 0.3), S = 22, P = [cr.x, y, cr.z], I = [];
        let mean = 0;
        // Берег — там, где дно поднимается над водой: идём от середины в каждую сторону
        for (let i = 0; i < S; i++) {
          const a = (i / S) * TAU, ca = Math.cos(a), sa = Math.sin(a);
          let q = 0.3;
          while (q < cr.r * 0.85 && this.height(cr.x + ca * q, cr.z + sa * q) < y + 0.03) q += 0.12;
          mean += q / S; P.push(cr.x + ca * q, y, cr.z + sa * q); I.push(0, 1 + (i + 1) % S, 1 + i);
        }
        const disc = new THREE.BufferGeometry();
        disc.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); disc.setAttribute('normal', new THREE.Float32BufferAttribute(P.map((_, i) => (i % 3 === 1 ? 1 : 0)), 3)); disc.setIndex(I);
        pb.add(disc, GeoBuilder.mat(0, 0, 0), T.water, 0.05);
        this.puddles.push({ x: cr.x, z: cr.z, r: mean });
      }
      if (pb.vertexCount) {
        const wm = this.gfx ? this.gfx.water(T.water) : new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.05, metalness: 0.1 });
        const pm = new THREE.Mesh(pb.build(), wm);
        pm.receiveShadow = true;
        this.group.add(pm);
      }
    }

    for (const [kind, b] of Object.entries(this.sb.b)) {
      if (!b.vertexCount) continue;
      const geo = b.build(), mat = this.mat(kind);
      this.kindMesh[kind] = { geometry: geo };
      for (const part of geo.index.count > 24000 ? splitGeometry(geo, 3, HALF) : [geo]) {
        const sm = new THREE.Mesh(part, mat);
        sm.castShadow = true;
        sm.receiveShadow = true;
        sm.name = 'static:' + kind;
        this.group.add(sm);
      }
    }
    this.sb = null;
  }

  // ---------- Навигация ----------
  buildNav() {
    const nav = (this.nav = new Uint8Array(NAVN * NAVN));
    const navT = (this.navTank = new Uint8Array(NAVN * NAVN));
    for (let j = 0; j < NAVN; j++) for (let i = 0; i < NAVN; i++) this.navCompute(i, j);
  }
  navCompute(i, j) {
    const nav = this.nav, navT = this.navTank;
    const x = -HALF + (i + 0.5) * NAVC, z = -HALF + (j + 0.5) * NAVC;
    const k = j * NAVN + i;
    if (Math.abs(x) > PLAY - 1 || Math.abs(z) > PLAY - 1) { nav[k] = BLOCK; navT[k] = BLOCK; return; }
    const gy = this.height(x, z);
    let cost = 0, tank = 0;
    this.forNear(x, z, 2.6, (c) => {
      const tall = c.top - gy;
      if (c.floor || tall < 0.35 || c.y > gy + 1.9) return;
      const d = this.distToCollider(c, x, z);
      if (d < 0.45) cost = Math.max(cost, tall > 1.3 ? BLOCK : 6);
      // Деревья танк валит, поэтому для него они не преграда
      if (d < 2.3 && tall > 1.3 && !(c.tree && c.tree.type !== 'oak' && c.tree.type !== 'willow')) tank = BLOCK;
    });
    if (cost < BLOCK && this.inWire(x, z)) cost = Math.max(cost, 8);
    nav[k] = cost;
    navT[k] = tank || (this.inWire(x, z) ? 2 : 0);
  }
  // Пересчёт проходимости в прямоугольнике — после разрушений
  navUpdate(x0, z0, x1, z1) {
    if (!this.nav) return;
    const i0 = clamp(Math.floor((x0 + HALF) / NAVC), 0, NAVN - 1), i1 = clamp(Math.floor((x1 + HALF) / NAVC), 0, NAVN - 1);
    const j0 = clamp(Math.floor((z0 + HALF) / NAVC), 0, NAVN - 1), j1 = clamp(Math.floor((z1 + HALF) / NAVC), 0, NAVN - 1);
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) this.navCompute(i, j);
  }
  distToCollider(c, x, z) {
    if (c.kind === 1) return Math.max(0, Math.hypot(x - c.x, z - c.z) - c.r);
    const dx = x - c.x, dz = z - c.z;
    const lx = dx * c.c - dz * c.s, lz = dx * c.s + dz * c.c;
    const ox = Math.max(Math.abs(lx) - c.hx, 0), oz = Math.max(Math.abs(lz) - c.hz, 0);
    return Math.hypot(ox, oz);
  }
  navCell(x, z) {
    return [clamp(Math.floor((x + HALF) / NAVC), 0, NAVN - 1), clamp(Math.floor((z + HALF) / NAVC), 0, NAVN - 1)];
  }
  navFree(x, z, tank = false) {
    const [i, j] = this.navCell(x, z);
    return (tank ? this.navTank : this.nav)[j * NAVN + i] < BLOCK;
  }
  nearestFree(i, j, grid) {
    if (grid[j * NAVN + i] < BLOCK) return [i, j];
    for (let r = 1; r < 12; r++) {
      for (let dj = -r; dj <= r; dj++) for (let di = -r; di <= r; di++) {
        if (Math.abs(di) !== r && Math.abs(dj) !== r) continue;
        const a = i + di, b = j + dj;
        if (a < 0 || b < 0 || a >= NAVN || b >= NAVN) continue;
        if (grid[b * NAVN + a] < BLOCK) return [a, b];
      }
    }
    return null;
  }
  // A* по сетке 2 м. Возвращает массив точек [x, z] (сглаженный) или null
  findPath(sx, sz, gx, gz, tank = false) {
    const grid = tank ? this.navTank : this.nav;
    let [si, sj] = this.navCell(sx, sz);
    let [gi, gj] = this.navCell(gx, gz);
    const s = this.nearestFree(si, sj, grid), g = this.nearestFree(gi, gj, grid);
    if (!s || !g) return null;
    [si, sj] = s; [gi, gj] = g;
    const NN = NAVN * NAVN;
    if (!this._g) {
      this._g = new Float32Array(NN); this._par = new Int32Array(NN); this._seen = new Uint32Array(NN); this._closed = new Uint32Array(NN);
      this._heap = new Int32Array(NN * 3); this._hf = new Float32Array(NN * 3); this._run = 0;
    }
    const gs = this._g, par = this._par, seen = this._seen, closed = this._closed, heap = this._heap, hf = this._hf;
    const run = ++this._run;
    let hn = 0;
    const push = (n, f) => {
      if (hn >= heap.length) return;
      let i = hn++;
      heap[i] = n; hf[i] = f;
      while (i > 0) {
        const p = (i - 1) >> 1;
        if (hf[p] <= hf[i]) break;
        const tn = heap[p], tf = hf[p]; heap[p] = heap[i]; hf[p] = hf[i]; heap[i] = tn; hf[i] = tf; i = p;
      }
    };
    const pop = () => {
      const top = heap[0];
      hn--;
      if (hn > 0) {
        heap[0] = heap[hn]; hf[0] = hf[hn];
        let i = 0;
        for (;;) {
          const l = i * 2 + 1, r = l + 1;
          let m = i;
          if (l < hn && hf[l] < hf[m]) m = l;
          if (r < hn && hf[r] < hf[m]) m = r;
          if (m === i) break;
          const tn = heap[m], tf = hf[m]; heap[m] = heap[i]; hf[m] = hf[i]; heap[i] = tn; hf[i] = tf; i = m;
        }
      }
      return top;
    };
    const hfun = (i, j) => {
      const dx = Math.abs(i - gi), dz = Math.abs(j - gj);
      return dx + dz + (1.4142 - 2) * Math.min(dx, dz);
    };
    const start = sj * NAVN + si, goal = gj * NAVN + gi;
    gs[start] = 0; par[start] = -1; seen[start] = run;
    push(start, hfun(si, sj));
    let found = false, expanded = 0;
    while (hn > 0 && expanded < 30000) {
      const cur = pop();
      if (closed[cur] === run) continue;
      closed[cur] = run;
      expanded++;
      if (cur === goal) { found = true; break; }
      const ci = cur % NAVN, cj = (cur / NAVN) | 0;
      for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
        if (!di && !dj) continue;
        const ni = ci + di, nj = cj + dj;
        if (ni < 0 || nj < 0 || ni >= NAVN || nj >= NAVN) continue;
        const nk = nj * NAVN + ni;
        const cost = grid[nk];
        if (cost >= BLOCK || closed[nk] === run) continue;
        if (di && dj && (grid[cj * NAVN + ni] >= BLOCK || grid[nj * NAVN + ci] >= BLOCK)) continue;
        const ng = gs[cur] + (di && dj ? 1.4142 : 1) * (1 + cost * 0.5);
        if (seen[nk] !== run || ng < gs[nk]) {
          seen[nk] = run; gs[nk] = ng; par[nk] = cur;
          push(nk, ng + hfun(ni, nj));
        }
      }
    }
    if (!found) return null;
    const cells = [];
    for (let n = goal; n !== -1; n = par[n]) cells.push(n);
    cells.reverse();
    const pts = cells.map((n) => [-HALF + ((n % NAVN) + 0.5) * NAVC, -HALF + (((n / NAVN) | 0) + 0.5) * NAVC]);
    pts[pts.length - 1] = [gx, gz];
    // Сглаживание: пропускаем точки, если прямая проходима
    const out = [pts[0]];
    let i = 0;
    while (i < pts.length - 1) {
      let j = Math.min(pts.length - 1, i + 24);
      while (j > i + 1 && !this.lineFree(pts[i][0], pts[i][1], pts[j][0], pts[j][1], grid)) j--;
      out.push(pts[j]);
      i = j;
    }
    return out;
  }
  lineFree(ax, az, bx, bz, grid) {
    const d = Math.hypot(bx - ax, bz - az), n = Math.ceil(d / 0.45);
    for (let k = 1; k < n; k++) {
      const x = ax + ((bx - ax) * k) / n, z = az + ((bz - az) * k) / n;
      const [i, j] = this.navCell(x, z);
      if (grid[j * NAVN + i] > 0) return false;
    }
    return true;
  }
  randomFreePoint(cx, cz, r, tank = false) {
    for (let t = 0; t < 25; t++) {
      const a = Math.random() * TAU, d = Math.sqrt(Math.random()) * r;
      const x = clamp(cx + Math.cos(a) * d, -PLAY + 2, PLAY - 2), z = clamp(cz + Math.sin(a) * d, -PLAY + 2, PLAY - 2);
      const [i, j] = this.navCell(x, z);
      if ((tank ? this.navTank : this.nav)[j * NAVN + i] === 0) {
        const y = this.groundAt(x, z, this.height(x, z) + 0.8);
        if (!this.blockedAt(x, z, y, tank ? 2.2 : 0.5)) return [x, z];
      }
    }
    return [cx, cz];
  }

  // ---------- Миникарта ----------
  buildMinimap() {
    const S = 300;
    const cv = document.createElement('canvas');
    cv.width = S; cv.height = S;
    const ctx = cv.getContext('2d');
    const img = ctx.createImageData(S, S);
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      const k = y * V + x, o = (y * S + x) * 4;
      img.data[o] = this.srgb[k * 3]; img.data[o + 1] = this.srgb[k * 3 + 1]; img.data[o + 2] = this.srgb[k * 3 + 2]; img.data[o + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
    // Окопы темнее
    ctx.strokeStyle = 'rgba(30,22,16,0.55)';
    ctx.lineWidth = 2;
    for (const sg of this.trenchSegs) {
      ctx.beginPath(); ctx.moveTo(sg.ax + HALF, sg.az + HALF); ctx.lineTo(sg.bx + HALF, sg.bz + HALF); ctx.stroke();
    }
    for (const c of this.colliders) {
      if (c.top - c.y < 0.9 && !c.floor) continue;
      ctx.fillStyle = c.floor ? 'rgba(228,205,160,0.5)' : 'rgba(40,36,32,0.78)';
      if (c.kind === 0) {
        ctx.save();
        ctx.translate(c.x + HALF, c.z + HALF);
        ctx.rotate(-Math.atan2(c.s, c.c));
        ctx.fillRect(-c.hx, -c.hz, c.hx * 2, c.hz * 2);
        ctx.restore();
      } else if (c.r > 0.5) {
        ctx.beginPath(); ctx.arc(c.x + HALF, c.z + HALF, c.r, 0, TAU); ctx.fill();
      }
    }
    ctx.fillStyle = this.def.theme === 'winter' ? 'rgba(30,60,40,0.75)' : 'rgba(40,52,28,0.7)';
    for (const t of this.trees) { ctx.beginPath(); ctx.arc(t.x + HALF, t.z + HALF, 1.6 * t.s, 0, TAU); ctx.fill(); }
    ctx.strokeStyle = 'rgba(20,16,12,0.6)';
    ctx.lineWidth = 1;
    ctx.setLineDash([2, 2]);
    for (const w of this.wireSegs) { ctx.beginPath(); ctx.moveTo(w.ax + HALF, w.az + HALF); ctx.lineTo(w.bx + HALF, w.bz + HALF); ctx.stroke(); }
    ctx.setLineDash([]);
    this.minimap = cv;
  }

  // Перед отрисовкой: какие деревья видны, какие вблизи, а какие только бросают тень
  cull(view, nearR) {
    const v = view.still;
    if (this.cullAt === v.stamp && this.cullR === nearR && !this.treesMoved) return;
    this.cullAt = v.stamp; this.cullR = nearR; this.treesMoved = false;
    for (const f of this.treeFields) f.update(v, nearR);
  }
  update(dt) {
    this.ruin.update(dt);
    for (const m of this.windmills) m.rotation.z += dt * 0.35;
    // Падающие деревья: наклон ускоряется, как у настоящего ствола; у земли — удар и пыль
    if (this.falling.length) this.treesMoved = true;
    for (let i = this.falling.length - 1; i >= 0; i--) {
      const t = this.falling[i], f = t.fall;
      f.v += dt * (0.9 + Math.sin(Math.min(f.a, 1.5)) * 4.2);
      f.a += f.v * dt;
      const maxA = Math.PI / 2 - 0.05;
      const done = f.a >= maxA;
      if (done) f.a = maxA;
      _fq.setFromAxisAngle(_fa.set(f.dz, 0, -f.dx), f.a).multiply(t.q);
      _fm.compose(_fp.set(t.x, t.y, t.z), _fq, t.sc);
      t.m.set(_fm.elements);
      t.r = Math.max(t.r, t.h * 1.1); // лежащее дерево вытянуто в сторону
      if (done) { this.falling.splice(i, 1); if (this.onTreeFall) this.onTreeFall(t, true); }
    }
  }
}
