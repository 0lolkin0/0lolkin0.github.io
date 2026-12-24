// Оружие из подвижных частей: рычажный затвор P08, кожух M1911, барабан нагана, поворотный затвор, помпа, диск.
// Один и тот же узел стоит в руках от первого лица и крутится на экране выбора
import * as THREE from './three.module.min.js';
import { gunPart, gunParts, partPivot, gunMeta } from './arsenal.js';

const RAD = Math.PI / 180, MM = 0.001;
// На что ложится верхняя часть кронштейна оптики: высота коробки (мм)
const MOUNT = { bolt: 17, carbine: 17, semi: 15, auto: 16, smg: 18, lmg: 60, hmg: 46, atr: 25 };
export class GunRig extends THREE.Group {
  constructor(id, mat, optic = false) {
    super();
    this.gid = id; this.M = gunMeta(id); this.optic = optic;
    this.p = {}; this.home = {};
    for (const n of gunParts(id)) {
      const m = new THREE.Mesh(gunPart(id, n), mat);
      m.name = n; m.frustumCulled = false;
      m.position.set(...partPivot(id, n));
      this.p[n] = m;
    }
    // Что с чем ездит: рычаги и затвор — вместе с коробкой, затвор C96 — внутри ствольной коробки
    const host = this.M.toggle ? 'slide' : this.p.barrel && this.p.bolt ? 'barrel' : null;
    for (const n in this.p) {
      const m = this.p[n], up = host && n !== host && ['bolt', 'link1', 'link2'].includes(n) ? this.p[host] : this;
      if (up !== this) m.position.sub(up.position);
      up.add(m); this.home[n] = m.position.clone();
    }
    for (const n of this.M.hide || []) if (this.p[n]) this.p[n].visible = false;
    if (optic && this.M.optic) this.scope(mat, this.M.optic);
    this.state = { bolt: 0, turn: 0, trigger: 0, hammer: 0, cyl: 0, pump: 0, pan: 0 };
    this.pose(this.state);
  }
  scope(mat, o) {
    const kind = o.kind === 'sc' ? 'scope6' : 'scope3', S = gunMeta(kind), m = new THREE.Mesh(gunPart(kind, 'body'), mat);
    m.frustumCulled = false; m.position.set(0, o.v * MM, -o.u * MM); this.add(m); this.sight = m;
    const g = gunPart('mount', 'body'), low = MOUNT[this.gid] ?? 16;
    for (const u of S.posts) { const q = new THREE.Mesh(g, mat); q.frustumCulled = false; q.scale.y = (o.v - low - 14) / 86 * 1.02; q.position.set(0, (o.v - 14 + 14 * q.scale.y) * MM, -(o.u + u) * MM); this.add(q); }
  }
  // Где мушка и целик (метры): высота линии и расстояния вперёд
  get line() { const o = this.optic && this.M.optic; if (o) { const S = gunMeta(o.kind === 'sc' ? 'scope6' : 'scope3'); return [o.v * MM, (o.u + S.eye) * MM, (o.u + S.front) * MM]; } const s = this.M.sight; return [s[0] * MM, s[1] * MM, s[2] * MM]; }
  pose(s) {
    const { p, home, M } = this, k = Math.max(0, Math.min(1, s.bolt));
    if (M.toggle) {
      // Рычаги складываются вверх: из хода затвора находим углы треугольника «задняя ось — колено — ось затвора»
      const T = M.toggle, r = Math.hypot(T.J[0] - T.R[0], T.J[1] - T.R[1]), f = Math.hypot(T.B[0] - T.J[0], T.B[1] - T.J[1]), bx = T.B[0] - T.R[0], by = T.B[1] - T.R[1], d0 = Math.hypot(bx, by);
      const back = T.travel * k, dx = bx - back, d = Math.hypot(dx, by), base = Math.atan2(by, dx), a = Math.acos(Math.min(1, (r * r + d * d - f * f) / (2 * r * d))), b = Math.acos(Math.min(1, (f * f + d * d - r * r) / (2 * f * d)));
      const a0 = Math.atan2(T.J[1] - T.R[1], T.J[0] - T.R[0]), b0 = Math.atan2(T.J[1] - T.B[1], T.B[0] - T.J[0]);
      const free = Math.min(1, Math.max(0, d0 - d) / 0.6);
      p.slide.position.z = home.slide.z + T.kick * MM * Math.min(1, s.kick ?? k * 6);
      p.bolt.position.z = home.bolt.z + back * MM; p.link1.position.z = home.link1.z + back * MM;
      p.link2.rotation.x = (base + a - a0) * free; p.link1.rotation.x = -(b - base - b0) * free;
    } else if (M.slide && p.slide) {
      p.slide.position.z = home.slide.z + M.slide * MM * k;
      const u = Math.min(1, k * 7); p.barrel.position.z = home.barrel.z + 0.005 * u; p.barrel.rotation.x = 0.03 * u;
    } else if (M.slide) { p.barrel.position.z = home.barrel.z + M.kick * MM * Math.min(1, k * 6); p.bolt.position.z = home.bolt.z + M.slide * MM * k; } else if (M.bolt && p.bolt && M.bolt.kind !== 'pump') {
      p.bolt.position.z = home.bolt.z + (M.bolt.travel || 0) * MM * k; p.bolt.rotation.z = (M.bolt.angle || 0) * RAD * s.turn;
    }
    if (p.pump) { p.pump.position.z = home.pump.z + M.bolt.travel * MM * s.pump; p.bolt.position.z = home.bolt.z + 0.074 * s.pump; }
    if (p.crank) p.crank.rotation.x = -1.15 * k;
    if (p.hammer) p.hammer.rotation.x = (M.hammer || 38) * RAD * s.hammer;
    if (p.trigger) p.trigger.rotation.x = -0.24 * s.trigger;
    if (p.cylinder) { p.cylinder.rotation.z = s.cyl * Math.PI * 2 / M.cyl.n; p.cylinder.position.z = home.cylinder.z - (M.cyl.fwd || 0) * MM * s.hammer; }
    if (p.gate) p.gate.rotation.z = -1.9 * (s.gate || 0);
    if (M.magspin && p.mag) p.mag.rotation.y = s.pan;
  }
}
