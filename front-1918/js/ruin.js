// Разрушение построек. Стены, башни и своды сложены из блоков с собственной прочностью. Взрыв выбивает ближние блоки и
// расшатывает дальние; всё, что осталось без опоры, отрывается и падает целыми кусками; крыша держится, пока цела половина
// верхнего ряда; башня без основания заваливается набок. На земле остаются груды камня, за которыми можно укрыться
import * as THREE from './three.module.min.js';
import { clamp, rand, TAU } from './util.js';

// Прочность блока и чем он осыпается: wood — доски, остальное — камни
export const TOUGH = { wood: 48, cloth: 20, sand: 80, brick: 90, stone: 115, thick: 175, concrete: 430, metal: 260 };
// Сколько камней вылетает из блока и сколько их всего помнит карта — по качеству графики
const BITS = [4, 7, 11, 14], CAP = [420, 1100, 2400, 3600];
const G = 12.5;

const _v = new THREE.Vector3(), _w = new THREE.Vector3(), _q = new THREE.Quaternion(), _m = new THREE.Matrix4(), _t = new THREE.Matrix4(), _e = new THREE.Euler(), _s = new THREE.Vector3(), _c = new THREE.Color();
const UP = new THREE.Vector3(0, 1, 0);

// Неровный камень и доска: коробка со сбитыми углами
function lumpGeo(k, plank) {
  const g = new THREE.BoxGeometry(1, 1, 1).toNonIndexed(), P = g.attributes.position, at = new Map();
  for (let i = 0; i < P.count; i++) {
    const key = [P.getX(i), P.getY(i), P.getZ(i)].join();
    if (!at.has(key)) { const n = at.size + k * 8, f = (a) => { const v = Math.sin(n * 91.7 + a * 47.3) * 43758.5; return (v - Math.floor(v) - 0.5) * (plank ? 0.12 : 0.42); }; at.set(key, [P.getX(i) + f(1), P.getY(i) + f(2), P.getZ(i) + f(3) * (plank ? 2 : 1)]); }
    P.setXYZ(i, ...at.get(key));
  }
  g.deleteAttribute('uv');
  g.computeVertexNormals();
  g.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(P.count * 3).fill(1), 3));
  return g;
}

// Обломки: летят, отскакивают, ложатся и остаются лежать. Когда места не хватает, исчезают самые старые
class Heap {
  constructor(group, mat, plank, cap) {
    this.cap = cap; this.list = []; this.next = 0; this.live = new Set(); this.dirty = false;
    const m = (this.mesh = new THREE.InstancedMesh(lumpGeo(plank ? 5 : 1, plank), mat, cap));
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3).fill(1), 3);
    m.castShadow = m.receiveShadow = true; m.frustumCulled = false; m.count = 0; m.name = 'rubble';
    group.add(m);
  }
  add(x, y, z, sx, sy, sz, color, v = null, hold = null) {
    let o;
    if (this.list.length < this.cap) { o = { i: this.list.length }; this.list.push(o); this.mesh.count = this.list.length; } else { o = this.list[this.next]; this.next = (this.next + 1) % this.cap; if (o.hold) o.hold.bits.delete(o); }
    o.x = x; o.y = y; o.z = z; o.sx = sx; o.sy = sy; o.sz = sz; o.heap = this; o.hold = hold;
    if (hold) (hold.bits ||= new Set()).add(o);
    o.rx = rand(0, TAU); o.ry = rand(0, TAU); o.rz = rand(0, TAU);
    if (hold) { o.rx = rand(-0.15, 0.15); o.ry = hold.yaw + rand(-0.12, 0.12); o.rz = rand(-0.15, 0.15); }
    _c.set(color); const k = rand(0.82, 1.08);
    this.mesh.instanceColor.setXYZ(o.i, _c.r * k, _c.g * k, _c.b * k); this.mesh.instanceColor.needsUpdate = true;
    if (v) this.throw(o, v[0], v[1], v[2]); else { this.live.delete(o); this.put(o); }
    return o;
  }
  throw(o, vx, vy, vz) { o.vx = vx; o.vy = vy; o.vz = vz; o.wx = rand(-9, 9); o.wy = rand(-6, 6); o.wz = rand(-9, 9); o.age = 0; this.live.add(o); this.put(o); }
  wake(world) {
    for (const o of this.list) if (!o.hold && !this.live.has(o) && o.y - world.groundAt(o.x, o.z, o.y + 0.25) > 0.45 + Math.min(o.sx, o.sy, o.sz) * 0.42) this.throw(o, rand(-0.4, 0.4), 0, rand(-0.4, 0.4));
  }
  put(o) { this.mesh.setMatrixAt(o.i, _m.compose(_v.set(o.x, o.y, o.z), _q.setFromEuler(_e.set(o.rx, o.ry, o.rz)), _s.set(o.sx, o.sy, o.sz))); this.dirty = true; }
  update(dt, world) {
    for (const o of this.live) {
      o.age += dt;
      o.vy -= 16 * dt;
      o.x += o.vx * dt; o.y += o.vy * dt; o.z += o.vz * dt;
      o.rx += o.wx * dt; o.ry += o.wy * dt; o.rz += o.wz * dt;
      const r = Math.min(o.sx, o.sy, o.sz) * 0.42, gy = world.groundAt(o.x, o.z, o.y + 0.25) + r;
      if (o.y < gy) {
        o.y = gy;
        if (o.vy < -2.2) { o.vy *= -0.26; o.vx *= 0.55; o.vz *= 0.55; o.wx *= -0.5; o.wz *= 0.5; } else {
          const f = Math.exp(-dt * 8); o.vy = 0; o.vx *= f; o.vz *= f; o.wx *= f; o.wy *= f; o.wz *= f;
          if (Math.abs(o.vx) + Math.abs(o.vz) < 0.12) this.live.delete(o);
        }
      }
      if (o.age > 7) this.live.delete(o);
      this.put(o);
    }
    if (this.dirty) { this.mesh.instanceMatrix.needsUpdate = true; this.dirty = false; }
  }
}

// Сколько места занимает блок в осях постройки
function extents(pc, yaw) {
  const a = (pc.yaw || 0) - yaw, c = Math.abs(Math.cos(a)), s = Math.abs(Math.sin(a));
  return [c * pc.hw + s * pc.hd, s * pc.hw + c * pc.hd];
}

export class Ruin {
  constructor(world) {
    this.w = world;
    this.buildings = [];
    this.bodies = [];
    this.later = [];   // отложенные события: [когда, что сделать]
    this.t = 0;
    this.heaps = null;
    this.quiet = 0;
  }
  // Новая постройка. o: yaw, arch — сколько соседей удержат блок без опоры снизу (кладке нужны оба, брёвнам хватит одного)
  building(o = {}) {
    const B = { blocks: [], pieces: [], roof: null, walls: 0, gone: 0, yaw: 0, arch: 2, ...o };
    this.buildings.push(B);
    return B;
  }
  // Когда карта собрана: кто на чём стоит и кто с кем соседствует
  link() {
    for (const B of this.buildings) {
      B.blocks = B.pieces.filter((p) => p && p.block);
      const c = Math.cos(B.yaw), s = Math.sin(B.yaw), L = B.blocks;
      if (!L.length) continue;
      let x = 0, z = 0;
      for (const p of L) {
        p.lx = p.x * c - p.z * s; p.lz = p.x * s + p.z * c; [p.ex, p.ez] = extents(p, B.yaw); p.under = []; p.side = [];
        p.ground = p.y0 < this.w.height(p.x, p.z) + 0.35 || !!p.base || this.onFloor(p); x += p.x; z += p.z;
      }
      B.x = x / L.length; B.z = z / L.length; B.y0 = Math.min(...L.map((p) => p.y0)); B.y1 = Math.max(...L.map((p) => p.y1));
      for (let i = 0; i < L.length; i++) for (let j = 0; j < L.length; j++) {
        if (i === j) continue;
        const a = L[i], b = L[j], ox = Math.min(a.lx + a.ex, b.lx + b.ex) - Math.max(a.lx - a.ex, b.lx - b.ex), oz = Math.min(a.lz + a.ez, b.lz + b.ez) - Math.max(a.lz - a.ez, b.lz - b.ez);
        if (ox > 0.08 && oz > 0.08 && Math.abs(a.y0 - b.y1) < 0.3 && (!b.void || !a.void)) a.under.push(b); // деревянная рама окна или двери держит кладку над собой
        else if (j > i && ox > -0.2 && oz > -0.2 && Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0) > 0.35 * Math.min(a.y1 - a.y0, b.y1 - b.y0)) { if (!b.void) a.side.push(b); if (!a.void) b.side.push(a); }
      }
      if (B.roof) { const y = Math.max(...L.filter((p) => !p.void && p !== B.roof).map((p) => p.y1)); B.bear = L.filter((p) => p.y1 > y - 0.6 && !p.void); if (B.bear.length < 3) B.bear = L.filter((p) => !p.void); }
      B.total = L.length;
      // У развалин бывают блоки, которым и в целом доме не на что опереться по правилам: этим хватит любого соседа
      for (let k = 0; k < 3; k++) { const ok = this.held(B); for (const p of L) if (p !== B.roof && !ok.has(p)) { if (p.side.length || p.under.length) { p.hang = true; p.need = 1; } else p.ground = true; } }
    }
    const w = this.w, q = clamp(w.quality ?? 1, 0, 3), mat = (k) => (w.gfx ? w.gfx.triplanar(k, { local: true, scale: 0.8, roughness: 0.93, key: 'lump' }) : new THREE.MeshLambertMaterial());
    this.bits = BITS[q];
    this.heaps = { stone: new Heap(w.group, mat('stone'), false, CAP[q]), wood: new Heap(w.group, mat('wood'), true, Math.round(CAP[q] * 0.5)) };
  }
  // Стоит ли блок на каменном помосте
  onFloor(p) {
    let on = false;
    this.w.forNear(p.x, p.z, 0.2, (c) => { if (c.floor && Math.abs(c.top - p.y0) < 0.4) { on = true; return false; } });
    return on;
  }
  mat(kind) { return (this.mats ||= {})[kind] || (this.mats[kind] = this.w.bodyMat(kind)); }

  // ---------- Урон ----------
  // Взрыв силой E в точке: полный урон у самой точки, на расстоянии R — ноль
  blast(x, y, z, R, E, by = null) {
    const touched = new Set(), hit = [];
    this.w.forPieces(x, z, R + 1, (pc) => {
      if (!pc.block || pc.hp <= 0) return;
      const c = Math.cos(pc.yaw || 0), s = Math.sin(pc.yaw || 0), rx = x - pc.x, rz = z - pc.z, lx = rx * c - rz * s, lz = rx * s + rz * c;
      const dx = Math.max(0, Math.abs(lx) - pc.hw), dz = Math.max(0, Math.abs(lz) - pc.hd), dy = Math.max(0, pc.y0 - y, y - pc.y1), d = Math.hypot(dx, dy, dz);
      if (d < R) hit.push([pc, E * (1 - d / R)]);
    });
    for (const [pc, dmg] of hit) { this.hurt(pc, dmg, x, y, z, by); if (pc.house) touched.add(pc.house); }
    for (const B of touched) this.check(B, by);
    return hit.length;
  }
  hurt(pc, dmg, x, y, z, by) {
    pc.hp -= dmg;
    if (pc.hp > 0) { if (dmg > pc.max * 0.2) this.scorch(pc, dmg / pc.max); return false; }
    this.knock(pc, x, y, z, by);
    return true;
  }
  // Копоть и выбоины: блок темнеет
  scorch(pc, k) {
    const m = 1 - Math.min(0.3, k * 0.35);
    for (const rg of pc.ranges) {
      const K = this.w.kindMesh[rg.kind], a = K && K.geometry.attributes.color;
      if (!a) continue;
      for (let i = rg.a; i < rg.e; i++) a.array[i] *= m;
      a.addUpdateRange(rg.a, rg.e - rg.a); a.needsUpdate = true;
    }
  }
  // Блок выбит взрывом: разлетается на камни в сторону от взрыва
  knock(pc, x, y, z, by) {
    const cy = (pc.y0 + pc.y1) / 2, dx = pc.x - x, dy = cy - y, dz = pc.z - z, l = Math.hypot(dx, dy, dz) || 1, v = 5.5;
    this.take(pc);
    this.shatter(pc, pc.x, cy, pc.z, null, (dx / l) * v, (dy / l) * v + 1.6, (dz / l) * v, 1);
    if (by) pc.house && (pc.house.by = by);
  }
  // Убирает блок из мира: вершины прячет, столкновения выключает, рваный край соседей обкладывает камнями
  take(pc, edge = true) {
    if (pc.dead) return;
    const w = this.w, H = pc.house;
    this.split(pc);
    w.hidePiece(pc);
    pc.hp = 0;
    if (pc.y0 < w.height(pc.x, pc.z) + 1.7) w.navUpdate(pc.x - pc.rad - 1.5, pc.z - pc.rad - 1.5, pc.x + pc.rad + 1.5, pc.z + pc.rad + 1.5);
    if (w.onRoof) w.onRoof(pc.x, pc.z, pc.rad + 1);
    if (pc.bits) { for (const o of pc.bits) { o.hold = null; o.heap.throw(o, rand(-0.6, 0.6), rand(-0.5, 0.6), rand(-0.6, 0.6)); } pc.bits = null; }
    this.wakeAt = this.t + 0.12;
    if (H) { H.gone++; if (H.onLoss) H.onLoss(pc); }
    if (edge && !pc.void && pc.tough !== 'wood') for (const b of [...(pc.side || []), ...(pc.under || [])]) if (!b.dead && !b.void && (b.bits ? b.bits.size : 0) < 9) this.jag(b, pc);
  }
  // Пока стена цела, её столкновения — одна коробка на весь столб; при первой пробоине столб делится на блоки
  split(pc) {
    const c = pc.stack;
    if (!c || c.dead) return;
    c.dead = true;
    for (const p of c.rows) {
      p.stack = null;
      if (p === pc || p.dead) continue;
      const n = this.w.addBox(p.x, p.z, p.y0, p.y1, p.hw, p.hd, p.yaw || 0, c.mat);
      n.piece = p; p.cols = [n];
    }
  }
  // Рваный край: торчащие камни вдоль границы с выбитым блоком
  jag(b, lost) {
    const n = this.bits > 6 ? 3 : 2, H = this.heaps.stone, dx = lost.x - b.x, dz = lost.z - b.z, dy = (lost.y0 + lost.y1 - b.y0 - b.y1) / 2, l = Math.hypot(dx, dz);
    const c = Math.cos(b.yaw || 0), s = Math.sin(b.yaw || 0);
    for (let i = 0; i < n; i++) {
      const top = l < 0.3 || Math.abs(dy) > l, k = rand(0.16, 0.34), q = rand(-0.85, 0.85) * b.hw, t = rand(-0.5, 0.5) * b.hd;
      let x, y, z;
      if (top) { x = b.x + c * q + s * t; z = b.z - s * q + c * t; y = (dy > 0 ? b.y1 : b.y0) + rand(-0.05, 0.1) * Math.sign(dy); } else { const e = Math.sign(dx * c - dz * s) || 1; x = b.x + c * e * b.hw + s * t; z = b.z - s * e * b.hw + c * t; y = rand(b.y0 + 0.1, b.y1 - 0.1); }
      H.add(x, y, z, k * 1.3, k * 0.8, Math.min(k * 1.4, b.hd * 1.9), b.color, null, b);
    }
  }
  // Камни, доски и пыль на месте блока. m — матрица падающего куска, если блок уже в полёте
  shatter(pc, x, y, z, m, vx, vy, vz, k = 1) {
    const w = this.w, wood = pc.tough === 'wood' || pc.tough === 'cloth', H = wood ? this.heaps.wood : this.heaps.stone, hh = (pc.y1 - pc.y0) / 2, vol = Math.cbrt(pc.hw * pc.hd * hh * 8);
    const n = Math.max(2, Math.round(this.bits * clamp(vol / 1.1, 0.5, 1.9) * k * (pc.void ? 0.4 : 1))), c = Math.cos(pc.yaw || 0), s = Math.sin(pc.yaw || 0);
    for (let i = 0; i < n; i++) {
      const a = rand(-0.9, 0.9) * pc.hw, b = rand(-0.9, 0.9) * pc.hd, e = rand(-0.9, 0.9) * hh;
      _v.set(x + c * a + s * b, y + e, z - s * a + c * b);
      const q = rand(0.13, 0.34) * clamp(vol, 0.7, 1.3);
      if (wood) H.add(_v.x, _v.y, _v.z, rand(0.1, 0.2), rand(0.04, 0.08), rand(0.5, 1.5), pc.color, [vx * rand(0.3, 1) + rand(-1.6, 1.6), vy * rand(0.3, 1) + rand(0, 2.4), vz * rand(0.3, 1) + rand(-1.6, 1.6)]);
      else H.add(_v.x, _v.y, _v.z, q * rand(1, 1.7), q * rand(0.7, 1.1), q * rand(0.9, 1.4), pc.color, [vx * rand(0.3, 1) + rand(-1.5, 1.5), vy * rand(0.3, 1) + rand(-0.4, 2.2), vz * rand(0.3, 1) + rand(-1.5, 1.5)]);
    }
    if (w.fx) w.fx.rubbleDust(x, y, z, vol, wood);
    // Гул рушащейся кладки: не чаще нескольких раз в секунду
    if (w.sfx && this.t > this.quiet) { this.quiet = this.t + 0.09; w.sfx.crash(x, y, z, !wood); }
  }
  // Груда у подножия: невысокая — по ней можно пройти, за ней можно лечь
  pile(x, z, r, h, yaw, mat = 'stone') {
    const w = this.w, g = w.height(x, z);
    for (const p of (this.piles ||= [])) if (Math.hypot(p.x - x, p.z - z) < 1.1) { p.col.top = Math.min(g + 0.62, p.col.top + h * 0.4); return; }
    if (w.blockedAt(x, z, g, 0.1)) return;
    const col = w.addBox(x, z, g - 0.3, g + Math.min(0.42, h), r, 0.55, yaw, mat);
    this.piles.push({ x, z, col });
  }

  // ---------- Опоры ----------
  // Что ещё держится: от земли вверх по кладке, а без опоры снизу — за соседей по обе стороны, но не дальше двух блоков
  check(B, by) {
    if (by) B.by = by;
    if (B.busy) return;
    B.busy = true;
    this.after(0.07, () => { B.busy = false; this.settle(B); });
  }
  held(B) {
    const L = B.blocks, lvl = new Map();
    let more = true;
    for (const p of L) if (!p.dead && p.ground) lvl.set(p, 0);
    while (more) {
      more = false;
      for (const p of L) {
        if (p.dead || lvl.has(p) || p === B.roof) continue;
        let n = 0;
        for (const u of p.under) if (lvl.has(u)) n++;
        if (n >= (p.need || 1)) { lvl.set(p, 0); more = true; continue; }
        if (p.alone) continue;
        let k = 0, d = 9;
        for (const u of p.side) if (lvl.has(u)) { k++; d = Math.min(d, lvl.get(u)); }
        if (k >= (p.void || p.hang ? 1 : B.arch) && d < (p.hang ? 9 : 2)) { lvl.set(p, d + 1); more = true; }
      }
    }
    return lvl;
  }
  settle(B) {
    const L = B.blocks, lvl = this.held(B);
    // Башня: если в каком-то поясе выбита половина, всё, что выше, валится в эту сторону
    if (B.tower) for (const T of B.tower) this.lean(B, T, lvl);
    const loose = L.filter((p) => !p.dead && !lvl.has(p) && p !== B.roof);
    // Оторвавшиеся блоки, которые касаются друг друга, падают одним куском
    const seen = new Set();
    for (const p of loose) {
      if (seen.has(p) || p.dead) continue;
      const grp = [], st = [p];
      seen.add(p);
      while (st.length && grp.length < 14) { const a = st.pop(); grp.push(a); for (const b of [...a.side, ...a.under]) if (!seen.has(b) && !b.dead && loose.includes(b)) { seen.add(b); st.push(b); } }
      for (const b of st) seen.delete(b);
      this.drop(B, grp);
    }
    const R = B.roof;
    if (R && !R.dead) {
      const n = B.bear.filter((p) => !p.dead).length;
      if (n < B.bear.length * 0.56 || R.hp <= 0) { B.roof = null; this.after(0.12, () => { this.drop(B, [R], true); this.check(B); }); B.bare = true; }
    }
    // Осталось меньше половины — остатки осыпаются, местами стоят обломки стен
    const alive = L.filter((p) => !p.dead && !p.void && p !== B.roof).length;
    if (!B.done && alive < B.total * (B.bare ? 0.5 : 0.38)) {
      B.done = true;
      const top = L.filter((p) => !p.dead && p !== B.roof && (!p.ground || Math.random() < 0.3)).sort((a, b) => b.y0 - a.y0);
      top.forEach((p, i) => this.after(0.15 + (i / top.length) * 1.3 + Math.random() * 0.2, () => { if (!p.dead) { this.drop(B, [p]); this.check(B); } }));
      if (B.roof) { const r = B.roof; B.roof = null; this.after(0.3, () => this.drop(B, [r], true)); }
      if (this.w.sfx) this.w.sfx.rumble(B.x, B.y0 + 2, B.z);
    }
  }
  lean(B, T, lvl) {
    if (T.down) return;
    for (let r = 0; r < T.rows.length; r++) {
      const row = T.rows[r], up = row.filter((p) => !p.dead);
      if (up.length > row.length / 2) continue;
      T.down = true;
      // Куда падать: в сторону выбитых блоков
      let dx = 0, dz = 0;
      for (const p of row) { const q = p.dead ? 1 : -1; dx += (p.x - T.x) * q; dz += (p.z - T.z) * q; }
      if (Math.hypot(dx, dz) < 0.2) { const a = rand(0, TAU); dx = Math.cos(a); dz = Math.sin(a); }
      const l = Math.hypot(dx, dz); dx /= l; dz /= l;
      const part = [...up, ...T.rows.slice(r + 1).flat(), ...(T.top || [])].filter((p) => p && !p.dead);
      for (const p of part) lvl.set(p, 0);
      this.topple(B, part, T.x + dx * T.r * 0.8, row[0].y0, T.z + dz * T.r * 0.8, dx, dz);
      return;
    }
  }

  // ---------- Падение ----------
  after(t, fn) { this.later.push([this.t + t, fn]); }
  // Меш из блоков: та же геометрия, но отдельно от карты
  cut(list) {
    const by = {}, group = new THREE.Group();
    for (const pc of list) for (const rg of pc.ranges) {
      const K = this.w.kindMesh[rg.kind];
      if (!K) continue;
      const A = K.geometry.attributes, I = K.geometry.index.array, o = (by[rg.kind] ||= { p: [], n: [], c: [], i: [], own: [] }), base = o.p.length / 3, v0 = rg.a / 3;
      for (let k = rg.a; k < rg.e; k++) { o.p.push(A.position.array[k]); o.n.push(A.normal.array[k]); o.c.push(A.color.array[k]); }
      for (let k = rg.i0; k < rg.i1; k++) o.i.push(I[k] - v0 + base);
      o.own.push([pc, base * 3, o.p.length]);
    }
    const meshes = [];
    for (const kind in by) {
      const o = by[kind], g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(o.p, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(o.n, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(o.c, 3));
      g.setIndex(o.i);
      const m = new THREE.Mesh(g, this.mat(kind));
      m.castShadow = m.receiveShadow = true; m.frustumCulled = false; m.own = o.own; m.name = 'falling';
      group.add(m); meshes.push(m);
    }
    group.matrixAutoUpdate = false;
    return { group, meshes };
  }
  drop(B, list, roof = false) {
    list = list.filter((p) => !p.dead);
    if (!list.length) return;
    // Одиночных кусков в воздухе не больше трёх десятков: остальное осыпается сразу
    if (this.bodies.length > 30) { for (const p of list) { this.take(p); this.shatter(p, p.x, (p.y0 + p.y1) / 2, p.z, null, 0, -1, 0, 0.6); } return; }
    let x = 0, y = 0, z = 0;
    for (const p of list) { x += p.x; y += (p.y0 + p.y1) / 2; z += p.z; }
    x /= list.length; y /= list.length; z /= list.length;
    const C = this.cut(list);
    for (const p of list) this.take(p, !roof);
    // Стена чаще заваливается наружу, от середины дома
    const ox = x - (B.x ?? x), oz = z - (B.z ?? z), l = Math.hypot(ox, oz) || 1, out = roof ? 0 : rand(-0.2, 1) * 0.9;
    this.launch(C, list, { x, y, z, vx: (ox / l) * out + rand(-0.3, 0.3), vy: roof ? -0.6 : -0.2, vz: (oz / l) * out + rand(-0.3, 0.3), ax: new THREE.Vector3(oz / l, 0, -ox / l).addScaledVector(UP, rand(-0.2, 0.2)).normalize(), w: roof ? rand(-0.35, 0.35) : out * rand(0.5, 1.5), by: B.by, roof });
  }
  topple(B, list, px, py, pz, dx, dz) {
    const C = this.cut(list), h = Math.max(...list.map((p) => p.y1)) - py;
    for (const p of list) this.take(p, false);
    if (B.onFall) B.onFall(C.group);
    this.launch(C, list, { x: px, y: py, z: pz, hinge: true, ax: new THREE.Vector3(dz, 0, -dx).normalize(), a: 0.015, w: 0.05, H: Math.max(3, h), by: B.by });
    if (this.w.sfx) this.w.sfx.rumble(px, py, pz);
  }
  launch(C, list, o) {
    this.w.group.add(C.group);
    this.bodies.push({ ...C, ...o, list: new Set(list), q: new THREE.Quaternion(), dx: 0, dy: 0, dz: 0, age: 0 });
  }
  update(dt) {
    this.t += dt;
    for (let i = 0; i < this.later.length; i++) if (this.later[i][0] <= this.t) { const f = this.later[i][1]; this.later.splice(i--, 1); f(); }
    for (let i = this.bodies.length - 1; i >= 0; i--) {
      const b = this.bodies[i];
      b.age += dt;
      if (b.hinge) {
        b.w += ((1.5 * G) / b.H) * Math.sin(b.a + 0.02) * dt; b.a += b.w * dt;
        b.q.setFromAxisAngle(b.ax, b.a);
      } else {
        b.vy -= G * dt; b.dx += b.vx * dt; b.dy += b.vy * dt; b.dz += b.vz * dt;
        b.w *= 1 + dt * 0.8; b.q.premultiply(_q.setFromAxisAngle(b.ax, b.w * dt));
      }
      // Кусок вращается вокруг своей середины (или вокруг ребра, на котором стояла башня)
      const M = b.group.matrix.compose(_v.set(b.x + b.dx, b.y + b.dy, b.z + b.dz), b.q, _s.set(1, 1, 1)).multiply(_t.makeTranslation(-b.x, -b.y, -b.z)), e = M.elements;
      b.group.matrixWorldNeedsUpdate = true;
      for (const p of b.list) {
        const cy = (p.y0 + p.y1) / 2, hh = (p.y1 - p.y0) / 2;
        _w.set(p.x, cy, p.z).applyMatrix4(M);
        // Нижняя точка блока с учётом поворота
        const c = Math.cos(p.yaw || 0), s = Math.sin(p.yaw || 0), low = _w.y - Math.abs(e[1] * c - e[9] * s) * p.hw - Math.abs(e[5]) * hh - Math.abs(e[1] * s + e[9] * c) * p.hd;
        const g = this.w.groundAt(_w.x, _w.z, low + 0.3);
        if (low > g + 0.04 && _w.y > g + 0.2) continue;
        if (b.age < 0.12 && b.hinge) continue;
        this.land(b, p, _w.x, Math.max(_w.y, g + 0.3), _w.z, g);
      }
      if (!b.list.size || b.age > 9) { this.w.group.remove(b.group); for (const m of b.meshes) m.geometry.dispose(); this.bodies.splice(i, 1); }
    }
    if (this.heaps) {
      // То, на чём лежали камни, рухнуло — они падают следом
      if (this.wakeAt && this.t > this.wakeAt) { this.wakeAt = 0; this.heaps.stone.wake(this.w); this.heaps.wood.wake(this.w); }
      this.heaps.stone.update(dt, this.w); this.heaps.wood.update(dt, this.w);
    }
  }
  // Блок достиг земли: рассыпается, поднимает пыль, давит тех, кто под ним
  land(b, p, x, y, z, g) {
    b.list.delete(p);
    for (const m of b.meshes) for (const [q, a, e] of m.own) if (q === p) { const P = m.geometry.attributes.position; for (let i = a; i < e; i += 3) { P.array[i] = b.x; P.array[i + 1] = b.y - 200; P.array[i + 2] = b.z; } P.needsUpdate = true; }
    const v = b.hinge ? b.w * Math.hypot(x - b.x, y - b.y, z - b.z) : -b.vy, k = clamp(v / 9, 0.3, 1.3);
    this.shatter(p, x, y, z, null, b.hinge ? b.ax.z * -v * 0.35 : b.vx, k * 1.5, b.hinge ? b.ax.x * v * 0.35 : b.vz, b.roof ? 1.6 : 0.85);
    if (!p.void) this.pile(x, z, Math.min(1.4, p.hw), p.tough === 'wood' ? 0.24 : 0.4, p.yaw || 0, p.tough === 'wood' ? 'wood' : 'stone');
    // Тяжёлый кусок проламывает то, на что упал
    if (v > 4 && !p.void && p.tough !== 'cloth') this.blast(x, g + 0.4, z, Math.max(p.hw, p.hd) + 0.5, v * (p.tough === 'wood' ? 3 : b.hinge ? 13 : 5), b.by);
    if (this.w.onCrush) this.w.onCrush(x, g, z, Math.max(p.hw, p.hd) * (b.roof ? 0.9 : 0.8) + 0.5, clamp(v * (p.tough === 'wood' ? 9 : 16), 15, 220), b.by);
  }
}
