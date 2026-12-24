// Постройки пустынной карты: глинобитные дома с лестницей на плоскую крышу, караван-сарай, колоннада, рынок,
// железная дорога с паровозом и вагонами. Каждая функция получает мир (w), описание постройки (st) и высоту земли (y)
import * as THREE from './three.module.min.js';
import { GeoBuilder, TAU, clamp } from './util.js';
import { lathe, limb } from './models.js';

export const CLAY = {
  rock: 0xa98b62, paint: 0x3f7480, paint2: 0x5d7a55, adobe: 0xb8946a, adobe2: 0xa98459, white: 0xd9cbb0, dark: 0x8f6f4a, sandstone: 0xc7ab80, sandstone2: 0xb3956a,
  pot: 0xa5633c, pot2: 0x8c5232, coal: 0x1c1b1a, iron: 0x24282a, iron2: 0x33383a, red: 0x6e2a1e, brass: 0x9c7b3c, rust: 0x5e3b28, rail: 0x6d6a66, sleeper: 0x4d3a2a,
  cloth: [0xb4553a, 0xd8c9a2, 0x4d7a78, 0xc79a45], tent: 0x352c26,
};
const { min, max, PI, cos, sin, hypot, ceil, round } = Math;

// Парусина с провисом: видна с обеих сторон
const CLOTHS = {};
function sagCloth(w, d, sag, hem = 0.16) {
  const key = w.toFixed(2) + '_' + d.toFixed(2) + '_' + sag;
  if (CLOTHS[key]) return CLOTHS[key];
  const g = new THREE.PlaneGeometry(w, d, 8, 6).rotateX(-PI / 2), p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const u = (p.getX(i) / w) * 2, v = (p.getZ(i) / d) * 2;
    p.setY(i, -sag * (1 - u * u) * (1 - v * v) - (Math.abs(v) > 0.99 ? hem * (0.6 + 0.4 * cos(u * 9)) : 0));
  }
  g.computeVertexNormals();
  // Изнанка — те же вершины с обратным обходом
  const n = p.count, pos = new Float32Array(n * 6), nor = new Float32Array(n * 6), idx = [];
  for (let i = 0; i < n * 3; i++) { pos[i] = pos[n * 3 + i] = p.array[i]; nor[i] = g.attributes.normal.array[i]; nor[n * 3 + i] = -nor[i]; }
  for (let i = 0; i < n; i++) pos[(n + i) * 3 + 1] -= 0.015;
  const src = g.index.array;
  for (let i = 0; i < src.length; i += 3) { idx.push(src[i], src[i + 1], src[i + 2]); idx.push(n + src[i], n + src[i + 2], n + src[i + 1]); }
  const r = new THREE.BufferGeometry();
  r.setAttribute('position', new THREE.BufferAttribute(pos, 3)); r.setAttribute('normal', new THREE.BufferAttribute(nor, 3)); r.setIndex(idx);
  return (CLOTHS[key] = r);
}
// Панель с полукруглой аркой: ширина, высота, толщина, радиус свода, высота пят
const ARCHES = {};
function archGeo(w, h, t, r, spring) {
  const key = [w, h, t, r, spring].join();
  if (ARCHES[key]) return ARCHES[key];
  const s = new THREE.Shape();
  s.moveTo(-w / 2, 0); s.lineTo(-r, 0); s.lineTo(-r, spring); s.absarc(0, spring, r, PI, 0, true); s.lineTo(r, 0); s.lineTo(w / 2, 0); s.lineTo(w / 2, h); s.lineTo(-w / 2, h); s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth: t, bevelEnabled: false, curveSegments: 8 });
  g.translate(0, 0, -t / 2);
  return (ARCHES[key] = g);
}
const JAR = [[0, 0], [0.13, 0.0], [0.2, 0.12], [0.24, 0.28], [0.21, 0.44], [0.12, 0.56], [0.09, 0.62], [0.12, 0.68], [0.1, 0.68], [0.07, 0.62], [0, 0.6]];
const BOWL = [[0, 0], [0.12, 0], [0.24, 0.1], [0.27, 0.16], [0.24, 0.16], [0.1, 0.05], [0, 0.05]];

// Лестница вдоль стены: из точки (lx, lz) по локальной оси Z вниз, n ступеней; возвращает локальную z верхней ступени
function stairs(w, st, y0, top, lx, lz, dir, width, color) {
  const n = ceil(top / 0.42), rise = top / n, run = 0.5;
  for (let i = 0; i < n; i++) {
    const [x, z] = w.L(st, lx, lz + dir * i * run);
    w.solid(width, (i + 1) * rise + 0.5, run + 0.02, x, y0 - 0.5, z, st.yaw || 0, color, 'sand', 0.05);
  }
  return lz + dir * (n - 1) * run;
}
function jar(w, x, y, z, s, color) { w.sb.add(lathe(JAR, 12), GeoBuilder.mat(x, y, z, 0, w.rand() * TAU, 0, s, s, s), color, 0.08); }
function palmMat(w, st, lx, lz, y, W, D, color) { const [x, z] = w.L(st, lx, lz); w.sb.box(W, 0.05, D, x, y, z, color, st.yaw || 0, 0, 0, 0.1); }

export const EXTRA_FP = {
  adobe: (st) => [st.w / 2 + 1.9, st.d / 2 + 1.2, 4], caravan: () => [15, 15, 7], temple: () => [9, 13, 5], watch: () => [3.6, 3.6, 4],
  awning: () => [2.4, 2, 2], blacktent: () => [4, 3, 3], waterTower: () => [2.4, 2.4, 3], platform: (st) => [st.w / 2 + 0.5, st.d / 2 + 0.5, 3],
};

export const EXTRA = {
  // Дом из сырцового кирпича: плоская крыша с бортиком, балки наружу и лестница сбоку (высота — для стрелков)
  pad() {},
  adobe(w, st, y) {
    const W = st.w, D = st.d, h = st.h || 3.2, yaw = st.yaw || 0, y0 = y - 0.05, r = w.rand, ruin = st.ruin || 0;
    const col = st.white ? CLAY.white : r() < 0.5 ? CLAY.adobe : CLAY.adobe2;
    const B = w.ruin.building({ yaw }), o = { ruin, mat: 'sand', house: B };
    w.paint = st.white ? CLAY.paint : r() < 0.4 ? CLAY.paint2 : 0;
    w.wallLine(st, -W / 2, D / 2, W / 2, D / 2, y0, h, 0.5, col, { ...o, door: 0.5 });
    w.wallLine(st, -W / 2, -D / 2, W / 2, -D / 2, y0, h, 0.5, col, o);
    w.wallLine(st, -W / 2, -D / 2 + 0.25, -W / 2, D / 2 - 0.25, y0, h, 0.5, col, { ...o, door: ruin > 0.5 ? undefined : 0.6 });
    w.wallLine(st, W / 2, -D / 2 + 0.25, W / 2, D / 2 - 0.25, y0, h, 0.5, col, { ...o, windows: !st.stairs });
    w.paint = 0;
    palmMat(w, st, 0, 0, y0 + 0.05, W - 0.3, D - 0.3, CLAY.dark);
    palmMat(w, st, W * 0.08, -D * 0.1, y0 + 0.09, W * 0.42, D * 0.4, CLAY.cloth[(r() * 4) | 0]);
    { const [jx, jz] = w.L(st, W / 2 - 0.75, -D / 2 + 0.75); jar(w, jx, y0 + 0.07, jz, 1.35, CLAY.pot); const [kx, kz] = w.L(st, W / 2 - 1.35, -D / 2 + 0.65); jar(w, kx, y0 + 0.07, kz, 0.95, CLAY.pot2);
      const [qx, qz] = w.L(st, -W / 2 + 1.0, -D / 2 + 0.7); w.sb.box(1.1, 0.5, 0.55, qx, y0 + 0.32, qz, w.C.wood, yaw, 0, 0, 0.1); w.sb.box(1.16, 0.07, 0.6, qx, y0 + 0.6, qz, w.C.woodDark, yaw); }
    for (const [cx, cz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      const [x, z] = w.L(st, cx * W / 2, cz * D / 2), top = ruin ? h * (0.4 + r() * 0.5) : h, n = max(1, round(top / 1.6));
      for (let i = 0; i < n; i++) w.blk(B, { x, z, y0: y0 + (top * i) / n, y1: y0 + (top * (i + 1)) / n, hw: 0.33, hd: 0.33, yaw, color: col, tough: 'sand' }, () => w.sb.box(0.66, top / n, 0.66, x, y0 + (top * (i + 0.5)) / n, z, col, yaw, 0, 0, 0.03));
    }
    w.topPiece(B, st, W, D, ruin < 0.45 ? y0 + h : y0 + h * 0.8, 1, CLAY.adobe, () => {
    if (ruin < 0.45) {
      const top = y0 + h, slab = 0.28;
      w.solid(W + 0.3, slab, D + 0.3, st.x, top, st.z, yaw, col, 'sand', 0.02);
      w.sb.box(W - 0.32, 0.05, D - 0.32, st.x, top + slab, st.z, CLAY.dark, yaw, 0, 0, 0.03);
      // Бортик по краю; над лестницей — проход
      const zs = st.stairs ? -D / 2 + 1.2 : 0;
      const edge = (lx, lz, lw, ld) => { if (max(lw, ld) < 0.3) return; const [x, z] = w.L(st, lx, lz); w.solid(lw, 0.6, ld, x, top + slab, z, yaw, col, 'sand', 0.04); };
      edge(0, D / 2, W + 0.3, 0.3); edge(0, -D / 2, W + 0.3, 0.3); edge(-W / 2, 0, 0.3, D - 0.3);
      if (st.stairs) { edge(W / 2, (zs + 0.75 + D / 2) / 2, 0.3, D / 2 - zs - 0.75); edge(W / 2, (-D / 2 + zs - 0.75) / 2, 0.3, zs - 0.75 + D / 2); }
      else edge(W / 2, 0, 0.3, D - 0.3);
      if (st.dome) {
        const R = min(W, D) * 0.4;
        w.sb.cyl(R * 1.02, R * 1.06, 0.5, 18, st.x, top + slab + 0.2, st.z, col, 0, 0, 0, 0.02);
        w.sb.dome(R, st.x, top + slab + 0.4, st.z, CLAY.white, 1, 0.92, 1, 20);
        w.sb.sphere(0.12, st.x, top + slab + 0.45 + R * 0.92, st.z, CLAY.brass, 1, 1.5, 1, 1);
        w.addCyl(st.x, st.z, top + slab, top + slab + R * 1.05, R * 0.9, 'sand');
      }
      // Концы балок торчат из передней и задней стен
      for (let k = 0; k < Math.floor(W / 0.9); k++) for (const s of [-1, 1]) {
        const [x, z] = w.L(st, -W / 2 + 0.7 + k * 0.9, s * (D / 2 + 0.38));
        w.sb.cyl(0.06, 0.07, 0.42, 7, x, top - 0.16, z, w.C.woodDark, PI / 2, yaw, 0, 0.1);
      }
      // Ковры сушатся на бортике
      for (let k = 0; k < 2; k++) if (r() < 0.6) { const [x, z] = w.L(st, r.range(-0.32, 0.32) * W, D / 2 + 0.17), c = CLAY.cloth[(r() * 4) | 0]; w.sb.box(1.2, 0.95, 0.035, x, top + slab + 0.14, z, c, yaw, 0, 0, 0.05); for (const q of [-0.36, 0.36]) w.sb.box(1.21, 0.07, 0.04, x, top + slab + 0.14 + q, z, CLAY.cloth[1], yaw); }
      // Мелочь на крыше: циновка, кувшин, ящик
      if (!st.dome) {
        const [jx, jz] = w.L(st, -W / 2 + 0.7, -D / 2 + 0.7);
        jar(w, jx, top + slab, jz, 1, CLAY.pot); jar(w, jx + 0.45, top + slab, jz + 0.12, 0.75, CLAY.pot2);
        palmMat(w, st, -W * 0.15, D * 0.15, top + slab + 0.03, 1.5, 2.1, CLAY.cloth[(r() * 4) | 0]);
      }
    } else for (let i = 0; i < 3; i++) {
      if (r() < 0.35) continue;
      const [bx, bz] = w.L(st, (i - 1) * W * 0.3, 0);
      w.sb.cyl(0.08, 0.09, D, 7, bx, y0 + h * 0.85, bz, w.C.woodDark, PI / 2 + r.range(-0.15, 0.15), yaw, 0, 0.1);
    }
    }, ruin < 0.45 ? 6 : 1.2);
    B.roof.tough = ruin < 0.45 ? 'sand' : 'wood';
    if (st.stairs && ruin < 0.45) stairs(w, st, y0, h + 0.28, W / 2 + 0.85, -D / 2 + 1.2 + (ceil((h + 0.28) / 0.42) - 1) * 0.5, -1, 1.1, col);
    if (ruin > 0.3) for (let i = 0; i < 4; i++) { const [rx, rz] = w.L(st, r.range(-W / 2, W / 2), r.range(-D / 2, D / 2)); w.rubble(rx, rz, y0, col); }
  },

  // Караван-сарай: толстые стены с зубцами, двое ворот, угловые башни и галереи, по крыше которых можно ходить
  caravan(w, st, y) {
    const S = 27, h = 3.9, t = 0.8, yaw = st.yaw || 0, y0 = y - 0.08, r = w.rand, col = w.C.stone, H = S / 2;
    const B = w.ruin.building({ yaw });
    const merlon = (wx, wz, top, wyaw) => { for (const k of [-0.42, 0.42]) w.sb.box(0.5, 0.55, t * 0.8, wx + cos(wyaw) * k, top + 0.26, wz - sin(wyaw) * k, col, wyaw, 0, 0, 0.05); };
    const o = { mat: 'sand', house: B, windows: false, ruin: 0.12, top: merlon };
    for (const s of [-1, 1]) {
      w.wallLine(st, -H, s * H, -2.6, s * H, y0, h, t, col, o);
      w.wallLine(st, 2.6, s * H, H, s * H, y0, h, t, col, o);
      w.wallLine(st, s * H, -H + 0.4, s * H, H - 0.4, y0, h, t, col, { ...o, door: 0.42 });
      // Ворота: два столба и арка
      for (const k of [-1, 1]) { const [x, z] = w.L(st, k * 2.45, s * H); w.stack(B, x, z, yaw, 1.1, 1.5, y0, y0 + h + 1.2, CLAY.sandstone2, 'thick', 'stone', { cap: () => w.sb.box(1.3, 0.25, 1.7, x, y0 + h + 1.3, z, col, yaw) }); }
      const [ax, az] = w.L(st, 0, s * H);
      w.blk(B, { x: ax, z: az, y0: y0 + 3.3, y1: y0 + h + 0.8, hw: 1.95, hd: 0.5, yaw, color: col, tough: 'thick' }, () => { w.sb.add(archGeo(3.9, h + 0.8, 1.0, 1.75, 2.1), GeoBuilder.mat(ax, y0, az, 0, yaw, 0), col, 0.03); w.addBox(ax, az, y0 + 3.75, y0 + h + 0.8, 1.9, 0.5, yaw, 'stone'); });
    }
    for (const [cx, cz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      const [x, z] = w.L(st, cx * H, cz * H);
      const T = w.ruin.building({ yaw }), rows = w.ringTower(T, x, z, y0, y0 + h + 1.3, 2.15, 1.8, 0.75, 8, 3, CLAY.sandstone2, 'thick');
      const cap = w.blk(T, { x, z, y0: y0 + h + 1.3, y1: y0 + h + 2.2, hw: 1.7, hd: 1.7, yaw, color: col, tough: 'stone', need: 3 }, () => {
        w.sb.cyl(1.95, 1.95, 0.3, 14, x, y0 + h + 1.45, z, col, 0, 0, 0, 0.03);
        for (let k = 0; k < 8; k++) { const a = (k / 8) * TAU; w.sb.box(0.6, 0.55, 0.4, x + sin(a) * 1.68, y0 + h + 1.85, z + cos(a) * 1.68, col, a, 0, 0, 0.05); }
        w.addCyl(x, z, y0 + h + 1.3, y0 + h + 1.6, 1.9, 'stone');
      });
      T.tower = [{ x, z, r: 2, rows, top: [cap] }];
    }
    // Галереи вдоль боковых стен
    const gh = 2.85, depth = 3.6, L = S - 5.5;
    for (const s of [-1, 1]) {
      const lx = s * (H - t / 2 - depth / 2), [gx, gz] = w.L(st, lx, 0);
      const n = 6, step = L / n, px = s * (H - t / 2 - depth + 0.25);
      for (let i = 0; i < n; i++) { const [x, z] = w.L(st, lx, -L / 2 + (i + 0.5) * step); w.blk(B, { x, z, y0: y0 + gh, y1: y0 + gh + 0.3, hw: depth / 2, hd: step / 2, yaw, color: CLAY.dark, tough: 'sand', k: 1.4 }, () => w.solid(depth, 0.3, step, x, y0 + gh, z, yaw, CLAY.dark, 'sand', 0.03)); }
      for (let i = 0; i <= n; i++) { const [x, z] = w.L(st, px, -L / 2 + i * step); w.stack(B, x, z, yaw, 0.5, 0.5, y0, y0 + gh, col, 'stone', 'stone'); }
      for (let i = 0; i < n; i++) {
        const [x, z] = w.L(st, px, -L / 2 + (i + 0.5) * step);
        w.blk(B, { x, z, y0: y0 + gh - 1.2, y1: y0 + gh, hw: step / 2, hd: 0.21, yaw: yaw + PI / 2, color: col, tough: 'stone', void: true }, () => w.sb.add(archGeo(step - 0.4, gh, 0.42, step / 2 - 0.42, gh - step / 2 - 0.02), GeoBuilder.mat(x, y0, z, 0, yaw + PI / 2, 0), i % 2 ? col : CLAY.sandstone2, 0.03));
      }
      for (const k of [-1, 0, 1]) { const [x, z] = w.L(st, lx + s * 0.2, k * step * 2); w.stack(B, x, z, yaw, depth - 0.7, 0.35, y0, y0 + gh, CLAY.adobe, 'sand', 'sand'); }
      // Лестница на галерею у ворот
      stairs(w, st, y0, gh + 0.3, s * (H - t / 2 - 1.0), s * (L / 2 + (ceil((gh + 0.3) / 0.42)) * 0.5 - 0.25), -s, 1.2, CLAY.sandstone2);
    }
    // Водоём, навесы, тюки и кувшины во дворе
    const [bx, bz] = w.L(st, 0, -5.2);
    w.sb.cyl(1.9, 2.0, 0.55, 8, bx, y0 + 0.27, bz, CLAY.sandstone2, 0, yaw);
    w.sb.cyl(1.6, 1.6, 0.06, 8, bx, y0 + 0.54, bz, 0x5f8a8c, 0, yaw, 0, 0);
    w.sb.cyl(0.25, 0.34, 1.0, 8, bx, y0 + 0.7, bz, col);
    w.addCyl(bx, bz, y0, y0 + 0.6, 1.9, 'stone');
    for (const [lx, lz, a] of [[-5.8, 4.6, 0], [5.6, -7.2, PI / 2]]) { const [x, z] = w.L(st, lx, lz); EXTRA.awning(w, { x, z, yaw: yaw + a, w: 3.6, d: 2.6 }, y); }
    for (const [lx, lz] of [[6.4, 5.4], [-6.6, -6.4], [7.4, 1.0]]) {
      const [x, z] = w.L(st, lx, lz);
      for (let k = 0; k < 4; k++) jar(w, x + r.range(-0.8, 0.8), y0 + 0.05, z + r.range(-0.8, 0.8), r.range(0.8, 1.4), k % 2 ? CLAY.pot : CLAY.pot2);
    }
    for (const [lx, lz] of [[-3.8, -8.6], [4.4, 7.6]]) { const [x, z] = w.L(st, lx, lz); w.sandbags(x, z, yaw + r.range(-0.3, 0.3), 3.0); }
  },

  // Развалины храма: ступенчатое основание, колонны (часть обломана, часть лежит), куски антаблемента
  temple(w, st, y) {
    const W = 13, D = 21, yaw = st.yaw || 0, r = w.rand, col = CLAY.sandstone, y0 = y - 0.4;
    w.solid(W + 2.2, 0.72, D + 2.2, st.x, y0, st.z, yaw, CLAY.sandstone2, 'stone', 0.02).floor = true;
    w.solid(W + 0.9, 1.05, D + 0.9, st.x, y0, st.z, yaw, col, 'stone', 0.02).floor = true;
    const top = y0 + 1.05, H = 5.4, full = new Map(), B = w.ruin.building({ yaw });
    const nx = 4, nz = 6, sx = (W - 1.2) / (nx - 1), sz = (D - 1.2) / (nz - 1);
    const column = (i, j) => {
      const lx = -W / 2 + 0.6 + i * sx, lz = -D / 2 + 0.6 + j * sz, [x, z] = w.L(st, lx, lz), q = r();
      const h = q < 0.4 ? H : q < 0.82 ? r.range(1.0, 3.9) : 0.35;
      w.sb.box(1.15, 0.28, 1.15, x, top + 0.14, z, col, yaw, 0, 0, 0.05);
      let yy = top + 0.28;
      const drums = [];
      // Барабаны чуть сдвинуты друг относительно друга
      for (let k = 0; yy < top + h - 0.05; k++) {
        const dh = min(1.05, top + h - yy), k0 = (yy - top) / H, rad = 0.5 - k0 * 0.08, last = h === H && yy + dh >= top + h - 0.05, lo = yy;
        drums.push(w.blk(B, { x, z, y0: lo, y1: lo + dh, hw: 0.45, hd: 0.45, yaw, color: k % 2 ? col : CLAY.sandstone2, tough: 'thick', base: k === 0, alone: true }, () => {
          w.sb.cyl(rad - 0.015, rad, dh - 0.02, 14, x + r.range(-0.015, 0.015), lo + dh / 2, z + r.range(-0.015, 0.015), k % 2 ? col : CLAY.sandstone2, 0, r() * 3, 0, 0.04);
          if (last) { w.sb.cyl(0.74, 0.44, 0.45, 14, x, top + H + 0.2, z, col); w.sb.box(1.25, 0.22, 1.25, x, top + H + 0.53, z, CLAY.sandstone2, yaw); }
        }));
        yy += dh;
      }
      if (h === H) { full.set(i + '_' + j, [x, z]); drums[drums.length - 1].y1 = top + H + 0.64; }
      if (drums.length) w.joinCol(w.addCyl(x, z, top, top + h, 0.5, 'stone'), drums);
    };
    for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) if (i === 0 || i === nx - 1 || j === 0 || j === nz - 1) column(i, j);
    for (const [k, a] of full) {
      const [i, j] = k.split('_').map(Number);
      for (const [di, dj] of [[1, 0], [0, 1]]) {
        const b = full.get((i + di) + '_' + (j + dj));
        if (!b || (di && j > 0 && j < nz - 1)) continue;
        const L = hypot(b[0] - a[0], b[1] - a[1]);
        const bx = (a[0] + b[0]) / 2, bz = (a[1] + b[1]) / 2, bw = di ? L + 0.9 : 0.95, bd = di ? 0.95 : L + 0.9;
        w.blk(B, { x: bx, z: bz, y0: top + H + 0.64, y1: top + H + 1.39, hw: bw / 2, hd: bd / 2, yaw, color: col, tough: 'thick', need: 2, alone: true }, () => w.solid(bw, 0.75, bd, bx, top + H + 0.64, bz, yaw, col, 'stone', 0.04));
      }
    }
    // Стены святилища внутри
    const s2 = { ...st }, o = { ruin: 0.62, mat: 'stone', windows: false };
    w.wallLine(s2, -2.9, -6.4, 2.9, -6.4, top, 3, 0.7, col, o);
    w.wallLine(s2, -2.9, -6.1, -2.9, 1.5, top, 3, 0.7, col, o);
    w.wallLine(s2, 2.9, -6.1, 2.9, 1.5, top, 3, 0.7, col, o);
    // Упавшие колонны вокруг
    for (const [lx, lz, a, L] of [[-9.6, -4, 0.35, 4.6], [9.4, 5.5, -0.5, 3.8], [3.2, 13.6, 1.35, 4.2], [-4, -13.4, 1.8, 3.4]]) {
      const [x, z] = w.L(st, lx, lz), gy = w.height(x, z), ry = yaw + a, n = 4;
      for (let k = 0; k < n; k++) { const q = -L / 2 + (k + 0.5) * (L / n); w.sb.cyl(0.44, 0.45, L / n - 0.05, 14, x + sin(ry) * q, gy + 0.32, z + cos(ry) * q, k % 2 ? col : CLAY.sandstone2, PI / 2, ry + r.range(-0.05, 0.05), 0, 0.05); }
      w.addBox(x, z, gy - 0.3, gy + 0.76, 0.44, L / 2, ry, 'stone');
    }
    for (let k = 0; k < 9; k++) {
      const a = r() * TAU, d = r.range(8, 14), [x, z] = w.L(st, cos(a) * d * 0.75, sin(a) * d), s = r.range(0.4, 0.9);
      w.sb.box(s * 1.3, s, s, x, w.height(x, z) + s * 0.3, z, k % 2 ? col : CLAY.sandstone2, r() * 3, r.range(-0.3, 0.3), r.range(-0.3, 0.3), 0.06);
      if (s > 0.6) w.addBox(x, z, w.height(x, z) - 0.2, w.height(x, z) + s * 0.8, s * 0.6, s * 0.5, 0, 'stone');
    }
  },

  // Сторожевая башня с наружной лестницей на площадку
  watch(w, st, y) {
    const yaw = st.yaw || 0, y0 = y - 0.1, h = 6.4, a = 1.9, col = CLAY.adobe;
    const B = w.ruin.building({ yaw });
    const crown = () => {
    for (let k = 0; k < 4; k++) { const e = (k * PI) / 2, [x, z] = w.L(st, sin(e) * (a + 0.02), cos(e) * (a + 0.02)); w.sb.box(0.5, 0.9, 0.08, x, y0 + 4.2, z, 0x2e2924, yaw + e); w.sb.box(3.4, 0.16, 0.12, x, y0 + 3.2, z, w.C.woodDark, yaw + e); }
    parapet();
    };
    // Два марша лестницы вокруг угла
    const n = 15, rise = h / n;
    for (let i = 0; i < n; i++) {
      const first = i < 8, lx = first ? a + 0.6 : a + 0.6 - (i - 7) * 0.62, lz = first ? a + 0.4 - i * 0.62 : -a - 0.6 + 0.05;
      const [x, z] = w.L(st, lx, lz), top = (i + 1) * rise;
      w.blk(B, { x, z, y0: y0 - 0.5, y1: y0 + top, hw: first ? 0.6 : 0.32, hd: first ? 0.32 : 0.6, yaw, color: col, tough: 'sand', base: true, void: true }, () => w.solid(first ? 1.2 : 0.64, top + 0.5, first ? 0.64 : 1.2, x, y0 - 0.5, z, yaw, i % 2 ? CLAY.adobe2 : col, 'sand', 0.03));
    }
    function parapet() {
    const top = y0 + h;
    for (const [lx, lz, lw, ld] of [[0, a - 0.15, a * 2, 0.3], [-a + 0.15, 0, 0.3, a * 2 - 0.6], [a - 0.15, 0, 0.3, a * 2 - 0.6], [1.15, -a + 0.15, 1.5, 0.3]]) { const [x, z] = w.L(st, lx, lz); w.solid(lw, 0.95, ld, x, top, z, yaw, col, 'sand', 0.04); }
    for (const [lx, lz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) { const [x, z] = w.L(st, lx * (a - 0.15), lz * (a - 0.15)); w.sb.box(0.16, 2.3, 0.16, x, top + 1.15, z, w.C.woodDark, yaw); }
    w.sb.add(sagCloth(a * 2 + 1, a * 2 + 1, 0.3), GeoBuilder.mat(st.x, top + 2.35, st.z, 0, yaw, 0), CLAY.cloth[1], 0.03);
    }
    w.quads(B, st.x, st.z, yaw, a * 2, y0, y0 + h, col, 'sand', 4, { h: 2.4, draw: crown });
  },

  // Навес торговца: четыре жерди, полосатая ткань и прилавок с кувшинами
  awning(w, st, y) {
    const W = st.w || 3.4, D = st.d || 2.4, yaw = st.yaw || 0, r = w.rand, h = 2.35;
    w.beginPiece();
    for (const [lx, lz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      const [x, z] = w.L(st, lx * W / 2, lz * D / 2), gy = w.height(x, z), hh = lz > 0 ? h - 0.35 : h;
      w.sb.cyl(0.04, 0.05, hh + 0.2, 6, x, gy + hh / 2, z, w.C.woodDark, r.range(-0.03, 0.03), 0, r.range(-0.03, 0.03));
    }
    const n = 5, c1 = CLAY.cloth[st.color ?? ((r() * 4) | 0)], c2 = CLAY.cloth[1] === c1 ? CLAY.cloth[0] : CLAY.cloth[1], sw = (W + 0.5) / n;
    for (let i = 0; i < n; i++) {
      const [x, z] = w.L(st, -W / 2 - 0.25 + (i + 0.5) * sw, 0);
      w.sb.add(sagCloth(sw + 0.01, D + 0.7, 0.14), GeoBuilder.mat(x, y + h - 0.12, z, 0.15, yaw, 0), i % 2 ? c2 : c1, 0.03);
    }
    const [tx, tz] = w.L(st, 0, -D * 0.2);
    w.solid(W * 0.8, 0.85, 0.8, tx, y - 0.02, tz, yaw, w.C.wood, 'wood', 0.1);
    palmMat(w, st, 0, -D * 0.2, y + 0.86, W * 0.86, 0.95, CLAY.cloth[(r() * 4) | 0]);
    for (let k = 0; k < 5; k++) {
      const [x, z] = w.L(st, (k / 4 - 0.5) * W * 0.68, -D * 0.2 + r.range(-0.2, 0.2));
      if (k % 2) jar(w, x, y + 0.88, z, 0.5, CLAY.pot); else { w.sb.add(lathe(BOWL, 12), GeoBuilder.mat(x, y + 0.88, z), CLAY.pot2, 0.05); w.sb.sphere(0.17, x, y + 0.98, z, [0xc76a28, 0x9a8a62, 0x8c3a22][k % 3], 1, 0.5, 1, 1); }
    }
    w.endPiece({ strength: 1, x: st.x, z: st.z, rad: W / 2, y0: y, y1: y + h, color: c1 });
    const [jx, jz] = w.L(st, W / 2 - 0.2, D / 2 - 0.4);
    jar(w, jx, w.height(jx, jz), jz, 1.3, CLAY.pot); jar(w, jx - 0.6, w.height(jx - 0.6, jz + 0.2), jz + 0.2, 1, CLAY.pot2);
  },

  // Шатёр кочевников: низкий, широкий, из тёмной шерсти
  blacktent(w, st, y) {
    const W = 6.4, D = 4.2, yaw = st.yaw || 0, h = 2.15;
    w.beginPiece();
    for (const s of [-1, 0, 1]) {
      const [x, z] = w.L(st, s * W * 0.36, 0); w.sb.cyl(0.05, 0.06, h + 0.3, 6, x, y + h / 2, z, w.C.woodDark);
      for (const k of [-1, 1]) { const [px, pz] = w.L(st, s * W * 0.4, k * D / 2); w.sb.cyl(0.04, 0.05, 1.3, 6, px, y + 0.6, pz, w.C.woodDark, k * 0.12, yaw); }
    }
    const L = hypot(D / 2 + 0.3, h - 1.15), pitch = Math.atan2(h - 1.15, D / 2 + 0.3);
    for (const k of [-1, 1]) {
      const [x, z] = w.L(st, 0, k * (D / 4 + 0.12));
      w.sb.add(sagCloth(W + 0.6, L, 0.16, 0.05), GeoBuilder.mat(x, y + (h + 1.2) / 2 + 0.06, z, k * pitch, yaw, 0), k > 0 ? CLAY.tent : 0x40352d, 0.04);
    }
    const [bx, bz] = w.L(st, 0, -D / 2 - 0.05);
    w.sb.box(W + 0.4, 1.2, 0.05, bx, y + 0.6, bz, CLAY.tent, yaw, 0.06, 0, 0.04);
    for (const s of [-1, 1]) { const [x, z] = w.L(st, s * (W / 2 + 0.1), -0.2); w.sb.box(0.05, 1.35, D - 0.4, x, y + 0.66, z, 0x4a3a2e, yaw, 0, 0, 0.04); }
    w.addBox(bx, bz, y, y + 1.3, W / 2, 0.12, yaw, 'sand');
    palmMat(w, st, 0, 0.1, y + 0.05, W - 0.8, D - 1, CLAY.cloth[0]); palmMat(w, st, 0.4, 0.2, y + 0.08, W * 0.4, D * 0.5, CLAY.cloth[3]);
    w.endPiece({ strength: 1, x: st.x, z: st.z, rad: W / 2, y0: y, y1: y + h, color: CLAY.tent });
    const [jx, jz] = w.L(st, W / 2 - 0.8, 0.9); jar(w, jx, y, jz, 1.1, CLAY.pot);
  },

  // Груда кувшинов и корзин
  pots(w, st, y) {
    const r = w.rand;
    for (let k = 0; k < 7; k++) { const x = st.x + r.range(-1.2, 1.2), z = st.z + r.range(-1.2, 1.2); jar(w, x, w.height(x, z) - 0.03, z, r.range(0.8, 1.6), k % 2 ? CLAY.pot : CLAY.pot2); }
  },

  // Водокачка у путей: бак на деревянных ногах с поворотным рукавом
  waterTower(w, st, y) {
    const yaw = st.yaw || 0, C = w.C;
    const B = w.ruin.building({ yaw, arch: 1 }), rows = [[], []];
    for (const [lx, lz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) { const [x, z] = w.L(st, lx * 1.25, lz * 1.25); w.stack(B, x, z, yaw, 0.3, 0.3, y - 0.1, y + 4.3, C.woodDark, 'wood', 'wood', { rows: 2, base: true }).forEach((p, i) => { p.alone = true; rows[i].push(p); }); }
    const tank = w.blk(B, { x: st.x, z: st.z, y0: y + 4.3, y1: y + 7.4, hw: 1.8, hd: 1.8, yaw, color: C.wood, tough: 'wood', k: 4, need: 3 }, () => {
    for (const k of [0, 1, 2, 3]) { const e = (k * PI) / 2, [x, z] = w.L(st, sin(e) * 1.25, cos(e) * 1.25); for (const q of [-1, 1]) w.sb.box(3.6, 0.12, 0.1, x, y + 2.2, z, C.wood, yaw + e, 0, q * 0.9, 0.08); }
    w.sb.box(3.6, 0.2, 3.6, st.x, y + 4.4, st.z, C.wood, yaw);
    w.sb.cyl(1.75, 1.7, 2.3, 18, st.x, y + 5.65, st.z, C.wood, 0, 0, 0, 0.03);
    for (const k of [4.75, 5.6, 6.5]) w.sb.cyl(1.78, 1.76, 0.09, 18, st.x, y + k, st.z, CLAY.iron, 0, 0, 0, 0.02);
    w.sb.cyl(0.1, 2.0, 0.9, 18, st.x, y + 7.2, st.z, CLAY.rust, 0, 0, 0, 0.04);
    w.addCyl(st.x, st.z, y + 4.4, y + 7.4, 1.75, 'wood');
    const [px, pz] = w.L(st, 0, 2.6); w.sb.cyl(0.1, 0.1, 2.0, 8, px, y + 4.3, pz, CLAY.iron, PI / 2 - 0.25, yaw);
    const [qx, qz] = w.L(st, 0, 3.6); w.sb.cyl(0.13, 0.1, 0.8, 8, qx, y + 3.75, qz, CLAY.iron2);
    });
    B.tower = [{ x: st.x, z: st.z, r: 1.4, rows, top: [tank] }];
  },
  platform(w, st, y) {
    const yaw = st.yaw || 0;
    w.solid(st.w, 0.75, st.d, st.x, y - 0.3, st.z, yaw, CLAY.sandstone2, 'stone', 0.03).floor = true;
    w.sb.box(st.w + 0.1, 0.1, st.d + 0.1, st.x, y + 0.46, st.z, CLAY.sandstone, yaw, 0, 0, 0.03);
  },
};

// ---------- Железная дорога ----------
// Линия пути: сглаженная высота насыпи вдоль ломаной с шагом 2 м
export function railLine(pts, heightAt) {
  const S = [];
  for (let i = 0; i + 1 < pts.length; i++) {
    const [ax, az] = pts[i], [bx, bz] = pts[i + 1], L = hypot(bx - ax, bz - az), n = max(1, round(L / 2));
    for (let k = i ? 1 : 0; k <= n; k++) S.push({ x: ax + ((bx - ax) * k) / n, z: az + ((bz - az) * k) / n, y: 0 });
  }
  // Повороты скругляем, высоту усредняем: насыпь идёт плавно, а не повторяет каждую кочку
  for (let q = 0; q < 6; q++) for (let i = 1; i < S.length - 1; i++) { S[i].x = (S[i - 1].x + S[i].x * 2 + S[i + 1].x) / 4; S[i].z = (S[i - 1].z + S[i].z * 2 + S[i + 1].z) / 4; }
  const raw = S.map((p) => heightAt(p.x, p.z)), R = 9;
  S.forEach((p, i) => { let s = 0, n = 0; for (let k = -R; k <= R; k++) { const v = raw[clamp(i + k, 0, S.length - 1)]; s += v; n++; } p.y = s / n + 0.5; });
  let d = 0;
  S.forEach((p, i) => { if (i) d += hypot(p.x - S[i - 1].x, p.z - S[i - 1].z); p.d = d; });
  return S;
}
function railAt(S, d) {
  let i = 1;
  while (i < S.length - 1 && S[i].d < d) i++;
  const a = S[i - 1], b = S[i], k = clamp((d - a.d) / (b.d - a.d || 1), 0, 1);
  return { x: a.x + (b.x - a.x) * k, z: a.z + (b.z - a.z) * k, y: a.y + (b.y - a.y) * k, yaw: Math.atan2(-(b.z - a.z), b.x - a.x), pitch: Math.atan2(b.y - a.y, b.d - a.d) };
}
const nearest = (S, x, z) => { let b = S[0], bd = 1e9; for (const p of S) { const d = (p.x - x) ** 2 + (p.z - z) ** 2; if (d < bd) { bd = d; b = p; } } return b.d; };

export function buildRails(w) {
  for (const def of w.rails) {
    const S = def.line, len = S[S.length - 1].d, r = w.rand;
    for (let d = 0.4; d < len; d += 0.72) {
      const p = railAt(S, d);
      w.sb.box(0.24, 0.13, 2.3, p.x, p.y + 0.03, p.z, CLAY.sleeper, p.yaw + r.range(-0.03, 0.03), 0, p.pitch, 0.14);
    }
    for (let d = 0; d < len - 0.1; d += 4) {
      const a = railAt(S, d), b = railAt(S, min(len, d + 4)), mx = (a.x + b.x) / 2, mz = (a.z + b.z) / 2, L = hypot(b.x - a.x, b.z - a.z), yaw = Math.atan2(-(b.z - a.z), b.x - a.x), pitch = Math.atan2(b.y - a.y, L);
      for (const s of [-1, 1]) {
        const x = mx + sin(yaw) * s * 0.72, z = mz + cos(yaw) * s * 0.72, y = (a.y + b.y) / 2;
        w.sb.box(L + 0.03, 0.05, 0.13, x, y + 0.11, z, CLAY.rail, yaw, 0, pitch, 0.02);
        w.sb.box(L + 0.03, 0.12, 0.05, x, y + 0.18, z, CLAY.rail, yaw, 0, pitch, 0.02);
      }
    }
    // Телеграф: столбы с перекладиной и изоляторами, провисшие провода
    const lines = [], pole = [];
    for (let d = 10; d < len - 6; d += 26) {
      const p = railAt(S, d), x = p.x + sin(p.yaw) * 5.2 * def.poles, z = p.z + cos(p.yaw) * 5.2 * def.poles;
      if (Math.abs(x) > 146 || Math.abs(z) > 146) continue;
      const y = w.height(x, z), broken = r() < 0.16;
      if (!broken) {
        w.sb.cyl(0.08, 0.12, 6.4, 7, x, y + 3.1, z, 0x5b4632, r.range(-0.03, 0.03), 0, r.range(-0.03, 0.03));
        w.sb.box(0.1, 0.1, 1.5, x, y + 5.85, z, 0x5b4632, p.yaw);
        for (const s of [-1, 0, 1]) w.sb.cyl(0.035, 0.045, 0.13, 6, x + sin(p.yaw) * s * 0.62, y + 5.98, z + cos(p.yaw) * s * 0.62, 0xd8d8cc);
        w.addCyl(x, z, y, y + 6, 0.13, 'wood');
        pole.push([x, y + 6.05, z, p.yaw]);
      } else { w.sb.cyl(0.09, 0.12, 1.6, 7, x, y + 0.6, z, 0x5b4632, 0.25, 0, 0.1); w.sb.cyl(0.08, 0.09, 4.6, 7, x + 1.6, y + 0.14, z + 1.7, 0x5b4632, PI / 2, 0.8); pole.push(null); }
    }
    for (let i = 0; i + 1 < pole.length; i++) {
      const a = pole[i], b = pole[i + 1];
      if (!a || !b) continue;
      for (const s of [-1, 0, 1]) for (let k = 0; k < 8; k++) for (const t of [k / 8, (k + 1) / 8]) {
        lines.push(a[0] + (b[0] - a[0]) * t + sin(a[3]) * s * 0.62, a[1] + (b[1] - a[1]) * t - 0.8 * 4 * t * (1 - t), a[2] + (b[2] - a[2]) * t + cos(a[3]) * s * 0.62);
      }
    }
    if (lines.length) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(lines, 3));
      w.group.add(new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: 0x3a3530, transparent: true, opacity: 0.6 })));
    }
    // Состав: d — от точки (x, z), off — смещение от пути, turn — разворот сошедшего с рельсов вагона
    for (const c of def.cars || []) {
      const p = railAt(S, nearest(S, c.x, c.z) + (c.d || 0)), off = c.off || 0;
      const st = { x: p.x + sin(p.yaw) * off, z: p.z + cos(p.yaw) * off, yaw: p.yaw + (c.turn || 0) };
      const y = off ? w.height(st.x, st.z) + 0.05 : p.y + 0.2;
      CARS[c.t](w, st, y, c);
      w.footprints.push({ x: st.x, z: st.z, r: 5 });
    }
  }
}
const wheel = (w, st, lx, lz, y, R, color) => {
  const [x, z] = w.L(st, lx, lz), yaw = st.yaw;
  w.sb.cyl(R, R, 0.12, 18, x, y + R, z, color, PI / 2, yaw, 0, 0.03);
  w.sb.cyl(R * 1.06, R * 1.06, 0.035, 18, x - sin(yaw) * Math.sign(lz) * 0.07, y + R, z - cos(yaw) * Math.sign(lz) * 0.07, CLAY.iron2, PI / 2, yaw, 0, 0.02);
  w.sb.cyl(R * 0.22, R * 0.22, 0.17, 10, x, y + R, z, CLAY.iron, PI / 2, yaw, 0, 0.02);
};
const CARS = {
  // Паровоз с тендером: котёл, труба, колпаки, будка, ведущие колёса со спарником
  loco(w, st, y) {
    const { sb } = w, yaw = st.yaw, I = CLAY.iron, I2 = CLAY.iron2, at = (lx, lz) => w.L(st, lx, lz);
    const B = (W, H, D, lx, ly, lz, c, rx = 0, rz = 0) => { const [x, z] = at(lx, lz); sb.box(W, H, D, x, y + ly, z, c, yaw, rx, rz, 0.03); };
    const X = (r1, r2, L, seg, lx, ly, lz, c) => { const [x, z] = at(lx, lz); sb.cyl(r1, r2, L, seg, x, y + ly, z, c, 0, yaw, PI / 2, 0.02); };
    const Y = (r1, r2, H, seg, lx, ly, lz, c) => { const [x, z] = at(lx, lz); sb.cyl(r1, r2, H, seg, x, y + ly, z, c, 0, 0, 0, 0.02); };
    B(8.6, 0.32, 1.5, 0.2, 1.05, 0, CLAY.red); B(0.22, 0.42, 2.4, 4.55, 1.0, 0, CLAY.red); B(8.2, 0.08, 2.4, 0.1, 1.52, 0, I2);
    X(0.8, 0.8, 4.8, 22, 0.9, 2.42, 0, I); X(0.88, 0.88, 1.15, 22, 3.75, 2.42, 0, I2); X(0.7, 0.84, 0.16, 22, 4.4, 2.42, 0, I); X(0.07, 0.07, 0.12, 8, 4.52, 2.42, 0, CLAY.brass);
    for (const k of [-1.3, 0.2, 1.7]) X(0.82, 0.82, 0.07, 22, k, 2.42, 0, CLAY.brass);
    Y(0.3, 0.22, 0.95, 14, 3.8, 3.72, 0, I); Y(0.38, 0.32, 0.14, 14, 3.8, 4.2, 0, I2); Y(0.32, 0.36, 0.5, 14, 1.9, 3.38, 0, I2); Y(0.28, 0.32, 0.55, 14, -0.1, 3.4, 0, CLAY.brass);
    { const [x, z] = at(1.9, 0); sb.dome(0.32, x, y + 3.62, z, I2, 1, 0.7, 1, 12); const [q, e] = at(-0.1, 0); sb.dome(0.28, q, y + 3.67, e, CLAY.brass, 1, 0.9, 1, 12); }
    { const [x, z] = at(4.62, 0); sb.cyl(0.2, 0.2, 0.22, 12, x, y + 3.5, z, CLAY.brass, 0, yaw, PI / 2); B(0.06, 0.4, 0.06, 4.55, 3.3, 0, I); }
    // Будка с окнами и покатой крышей
    B(0.1, 2.0, 2.5, -1.55, 2.6, 0, I); for (const s of [-1, 1]) { B(2.1, 0.95, 0.09, -2.6, 2.05, s * 1.22, I); B(0.35, 0.95, 0.09, -1.75, 3.0, s * 1.22, I); B(0.35, 0.95, 0.09, -3.45, 3.0, s * 1.22, I); B(2.1, 0.16, 0.1, -2.6, 3.5, s * 1.22, I); B(2.5, 0.07, 1.4, -2.55, 3.72, s * 0.66, I2, s * 0.16); }
    B(2.2, 0.1, 2.4, -2.6, 1.55, 0, I2); X(0.5, 0.5, 0.2, 14, -1.75, 2.35, 0, CLAY.rust);
    for (const s of [-1, 1]) {
      for (const k of [-1.7, 0, 1.7]) wheel(w, st, k, s * 0.78, y - 0.2 - 0.0, 0.66, CLAY.red);
      wheel(w, st, 3.6, s * 0.78, y - 0.2, 0.42, CLAY.red);
      B(3.7, 0.1, 0.07, 0, 0.42, s * 0.93, CLAY.rail); X(0.24, 0.24, 1.0, 12, 3.3, 0.85, s * 1.08, I2); B(1.7, 0.07, 0.06, 2.1, 0.7, s * 1.04, CLAY.rail);
      X(0.14, 0.14, 0.35, 10, 4.8, 1.05, s * 0.78, I2); X(0.05, 0.05, 5.6, 6, 0.9, 2.75, s * 0.86, CLAY.brass);
    }
    const [bx, bz] = at(1.5, 0), [cx, cz] = at(-2.6, 0);
    w.addBox(bx, bz, y - 0.4, y + 3.25, 3.15, 1.05, yaw, 'metal'); w.addBox(cx, cz, y - 0.4, y + 3.7, 1.1, 1.25, yaw, 'metal');
    // Тендер с углём
    B(3.6, 0.3, 2.2, -5.9, 1.05, 0, CLAY.red); B(3.4, 1.25, 2.35, -5.9, 1.8, 0, I); B(3.5, 0.08, 2.45, -5.9, 2.45, 0, I2);
    const r = w.rand;
    for (let k = 0; k < 16; k++) { const [x, z] = at(-5.9 + r.range(-1.2, 1.2), r.range(-0.8, 0.8)); sb.rock(r.range(0.2, 0.42), x, y + 2.5, z, CLAY.coal, 1, 0.8, 1, r() * 3); }
    for (const s of [-1, 1]) for (const k of [-7.0, -4.8]) wheel(w, st, k, s * 0.78, y - 0.2, 0.46, CLAY.red);
    const [tx, tz] = at(-5.9, 0); w.addBox(tx, tz, y - 0.4, y + 2.6, 1.8, 1.2, yaw, 'metal');
  },
  // Крытый вагон: дверь посередине открыта насквозь; burnt — выгоревший остов
  box(w, st, y, c) {
    const { sb } = w, yaw = st.yaw, C = w.C, at = (lx, lz) => w.L(st, lx, lz), r = w.rand, L = 7.2, D = 2.5, f = 0.95, h = 2.25, burnt = c.burnt;
    const col = burnt ? 0x3b3128 : c.red ? CLAY.rust : C.wood, dark = burnt ? 0x2e2924 : C.woodDark, rz = c.tilt || 0;
    const B = (W, H, Dd, lx, ly, lz, k) => { const [x, z] = at(lx, lz); sb.box(W, H, Dd, x, y + ly + lz * -rz, z, k, yaw, rz, 0, 0.08); };
    B(L, 0.26, D - 0.3, 0, f - 0.2, 0, CLAY.iron2); B(L, 0.08, D, 0, f, 0, dark);
    for (const s of [-1, 1]) {
      for (const k of [-1, 1]) {
        if (burnt) { for (let i = 0; i < 3; i++) if (r() < 0.75) B(0.12, h * r.range(0.4, 1), 0.12, k * (1.2 + i * 1.1), f + h * 0.45, s * D / 2, col); }
        else for (let i = 0; i < 6; i++) B((L / 2 - 1.1), h / 6 - 0.02, 0.09, k * (L / 4 + 0.55), f + 0.1 + (i + 0.5) * (h / 6), s * D / 2, i % 2 ? col : dark);
        B(0.14, h + 0.1, 0.14, k * 1.1, f + h / 2, s * (D / 2 + 0.02), dark);
        const [x, z] = at(k * (L / 4 + 0.55), s * D / 2); w.addBox(x, z, y - 0.5, y + (burnt ? 1.7 : f + h), L / 4 - 0.55, 0.12, yaw, 'wood');
      }
      if (!burnt) { B(L, 0.12, 0.12, 0, f + h + 0.1, s * D / 2, dark); B(1.9, h - 0.15, 0.07, 2.1, f + h / 2, s * (D / 2 + 0.12), c.red ? C.woodDark : CLAY.rust); }
      const [ex, ez] = at(s * L / 2, 0);
      if (!burnt) B(0.09, h, D, s * L / 2, f + h / 2 + 0.1, 0, col); else B(0.09, h * 0.5, D, s * L / 2, f + h * 0.25, 0, col);
      w.addBox(ex, ez, y - 0.5, y + (burnt ? 2 : f + h), 0.12, D / 2, yaw, 'wood');
      for (const k of [-1, 1]) wheel(w, st, k * 2.3, s * 0.78, y - 0.2 - s * rz, 0.44, CLAY.iron2);
    }
    const [mx, mz] = at(0, 0); w.addBox(mx, mz, y - 0.5, y + f + 0.04, L / 2, D / 2, yaw, 'wood');
    if (!burnt) { for (const s of [-1, 1]) B(L + 0.3, 0.07, D / 2 + 0.3, 0, f + h + 0.24, s * D / 4, C.roof); w.addBox(mx, mz, y + f + h + 0.1, y + f + h + 0.35, L / 2, D / 2, yaw, 'wood'); }
  },
  // Платформа с мешками: готовое укрытие
  flat(w, st, y, c) {
    const { sb } = w, yaw = st.yaw, at = (lx, lz) => w.L(st, lx, lz), L = 7.4, D = 2.6, f = 0.95;
    const B = (W, H, Dd, lx, ly, lz, k) => { const [x, z] = at(lx, lz); sb.box(W, H, Dd, x, y + ly, z, k, yaw, 0, 0, 0.08); };
    B(L, 0.26, D - 0.4, 0, f - 0.2, 0, CLAY.iron2); for (let i = 0; i < 8; i++) B(L / 8 - 0.02, 0.08, D, -L / 2 + (i + 0.5) * (L / 8), f, 0, i % 2 ? w.C.wood : w.C.woodDark);
    for (const s of [-1, 1]) for (const k of [-1, 1]) wheel(w, st, k * 2.4, s * 0.78, y - 0.2, 0.44, CLAY.iron2);
    const [mx, mz] = at(0, 0); w.addBox(mx, mz, y - 0.5, y + f + 0.04, L / 2, D / 2, yaw, 'wood');
    // Ступень и бруствер из мешков
    const [sx, sz] = at(-1.2, D / 2 + 0.45); w.solid(1.3, 0.5, 0.6, sx, w.height(sx, sz) - 0.05, sz, yaw, w.C.wood, 'wood');
    for (let row = 0; row < 3; row++) for (let i = 0; i < 9; i++) { const [x, z] = at(-L / 2 + 0.6 + i * 0.75 + (row % 2) * 0.35, -D / 2 + 0.3); w.bag(x, y + f + 0.18 + row * 0.24, z, 0.4, yaw, 0x9a8a62); }
    const [qx, qz] = at(0, -D / 2 + 0.3); w.addBox(qx, qz, y + f, y + f + 0.82, L / 2 - 0.2, 0.24, yaw, 'sand');
  },
};

// Пальма: изогнутый ствол из колец и веер перистых листьев. frond — заготовка листа с развёрткой
const FRONDS = {};
export function frondGeo(low) {
  if (FRONDS[low]) return FRONDS[low];
  const n = low ? 2 : 5, W = low ? 1.0 : 0.72, L = 3.1, pos = [], uv = [], nor = [], idx = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n, a = 0.62 - t * 1.75; // сначала вверх, к концу вниз
    const z = L * (t - 0.13 * t * t), y = L * (0.52 * t - 0.92 * t * t);
    for (const [s, u] of low ? [[-1, 0], [1, 1]] : [[-1, 0], [0, 0.5], [1, 1]]) {
      const droop = s ? 0.2 * W * (0.4 + t) : 0;
      pos.push(s * W * 0.5 * (low ? 1 : 0.95), y - droop, z); uv.push(u, t); nor.push(s * 0.35, cos(a), -sin(a) * 0.4);
    }
  }
  const c = low ? 2 : 3;
  for (let i = 0; i < n; i++) for (let k = 0; k < c - 1; k++) { const a = i * c + k, b = a + 1, d = a + c, e = d + 1; idx.push(a, d, b, b, d, e); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.userData.uv = true;
  return (FRONDS[low] = g);
}
// Ствол: кольца — следы опавших листьев, каждое кверху расширяется и нависает над следующим
function palmTrunk(b, H, px, n, seg) {
  const dark = new THREE.Color(0x4a3826), mid = new THREE.Color(0x7d6549), rim = new THREE.Color(0xa58c68);
  for (let i = 0; i < n; i++) {
    const base = b.pos.length / 3, tw = i * 0.9;
    [[i / n, 0.86, mid, -0.25], [(i + 0.9) / n, 1.1, rim, -0.2], [(i + 1) / n, 0.84, dark, 0.8]].forEach(([t, k, c, ny]) => {
      const R = (0.23 - t * 0.075 + Math.pow(1 - t, 9) * 0.14) * k;
      for (let s = 0; s < seg; s++) {
        const a = ((s + (tw % 1)) / seg) * TAU, rr = R * (1 + 0.05 * sin(s * 2.4 + i));
        b.pos.push(px(t) + cos(a) * rr, t * H, sin(a) * rr); b.norm.push(cos(a), ny, sin(a)); b.col.push(c.r, c.g, c.b);
      }
    });
    for (let q = 0; q < 2; q++) for (let s = 0; s < seg; s++) { const a = base + q * seg + s, d = base + q * seg + ((s + 1) % seg); b.idx.push(a, a + seg, d, d, a + seg, d + seg); }
  }
}
export const EXTRA_TREES = {
  palm(trunk, crown, low, rr) {
    const H = 7.4, bend = 0.9, n = low ? 5 : 19, px = (t) => bend * t * t;
    palmTrunk(trunk, H, px, n, low ? 6 : 10);
    const tx = px(1), ty = H;
    if (!low) for (let k = 0; k < 9; k++) { const a = (k / 9) * TAU; limb(trunk, tx, ty - 0.35, 0, tx + cos(a) * 0.3, ty + 0.12, sin(a) * 0.3, 0.07, 0.03, 0x8a6f48, 4); }
    const F = frondGeo(low), N = low ? 8 : 19;
    for (let k = 0; k < N; k++) {
      const a = (k / N) * TAU * 2.4 + rr() * 0.3, tier = k / N; // верхние листья торчат, нижние висят
      crown.add(F, GeoBuilder.mat(tx, ty + 0.05, 0, 0.55 - (1 - tier) * 1.15 + rr() * 0.16, a, (rr() - 0.5) * 0.3, low ? 1.25 : 1, 1, 0.86 + rr() * 0.25), 0xffffff, 0.14);
    }
    // Сухие нижние листья и гроздья фиников
    for (let k = 0; k < (low ? 2 : 6); k++) crown.add(F, GeoBuilder.mat(tx, ty - 0.1, 0, 1.25 + rr() * 0.2, rr() * TAU, 0, 0.8, 1, 0.62), 0xc79a5a, 0.1);
    if (!low) for (let k = 0; k < 4; k++) { const a = rr() * TAU; for (let q = 0; q < 5; q++) trunk.sphere(0.075, tx + cos(a) * 0.42 + (rr() - 0.5) * 0.16, ty - 0.25 - q * 0.1, sin(a) * 0.42 + (rr() - 0.5) * 0.16, 0x8a4a22, 1, 1.3, 1, 0); }
    return 'palm';
  },
  // Опунция: живая изгородь из плоских лопастей с плодами
  cactus(trunk, crown, low, rr) {
    const pad = (x, y, z, s, a, tilt, d) => {
      const h = 0.27 * s;
      const cx = x + sin(tilt) * cos(a) * h, cy = y + cos(tilt) * h, cz = z - sin(tilt) * sin(a) * h;
      _pm.makeRotationFromEuler(_pe.set(0, a, -tilt, 'YXZ')).scale(_pv.set(0.19 * s, h * 1.06, 0.045 * s)).setPosition(cx, cy, cz);
      trunk.add(low ? PAD0 : PAD, _pm, rr() < 0.3 ? 0x7d8f55 : 0x5f7a45, 0.12);
      const tx = x + sin(tilt) * cos(a) * h * 2, ty = y + cos(tilt) * h * 2, tz = z - sin(tilt) * sin(a) * h * 2;
      if (d > 0) { const n = 1 + (rr() < 0.75 ? 1 : 0) + (rr() < 0.25 ? 1 : 0); for (let k = 0; k < n; k++) pad(tx, ty - 0.05, tz, s * (0.82 + rr() * 0.12), a + (rr() - 0.5) * 1.7, tilt + (k - (n - 1) / 2) * 0.95 + (rr() - 0.5) * 0.3, d - 1); }
      else if (!low) for (let k = 0; k < 2; k++) trunk.sphere(0.035, tx + (rr() - 0.5) * 0.14, ty, tz + (rr() - 0.5) * 0.14, 0xa8422e, 1, 1.4, 1, 0);
    };
    for (let k = 0; k < 5; k++) { const a = (k / 5) * TAU + rr(); pad(cos(a) * 0.4, -0.05, sin(a) * 0.4, 1.35, rr() * TAU, (rr() - 0.5) * 0.5, low ? 1 : 3); }
  },
};
const PAD = new THREE.SphereGeometry(1, 10, 7), PAD0 = new THREE.SphereGeometry(1, 6, 4);
const _pm = new THREE.Matrix4(), _pe = new THREE.Euler(), _pv = new THREE.Vector3();
