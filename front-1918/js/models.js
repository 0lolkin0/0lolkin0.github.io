// Модели: оружие из выдавленных боковых профилей (ложа, рамки, рукояти), стволы — тела вращения. Солдаты — в figure.js
import * as THREE from './three.module.min.js';
import { GeoBuilder, lowSeg, pbr } from './util.js';

const WOOD = 0x6d4a2c, WOOD2 = 0x553a22, METAL = 0x2c2c2a, METAL2 = 0x3b3b37, BLUED = 0x23262a, SIGHT = 0x181816, DOT = 0xe8e0c8;
const BRASS = 0x9a7d43;

// Материалы деталей: воронёная сталь блестит по-разному, ложа под лаком, кожа и лицо без узора ткани
pbr(METAL, 0.85, 0.42, 1, 0x52524d); pbr(METAL2, 0.85, 0.5, 1, 0x64645e); pbr(BLUED, 0.9, 0.3, 1, 0x4a525e); pbr(SIGHT, 0.5, 0.6, 1, 0x3a3a38);
pbr(0x0d0d0c, 0.2, 0.7, 3); pbr(0x1b1b19, 0.8, 0.45, 1, 0x4c4c48); pbr(0x1e1e1c, 0.8, 0.45, 1, 0x4c4c48); pbr(0x252522, 0.8, 0.45, 1, 0x55554f); pbr(0x111110, 0.6, 0.5, 1, 0x3c3c3a);
pbr(WOOD, 0, 0.46, 2); pbr(WOOD2, 0, 0.5, 2); pbr(0x3a2716, 0, 0.5, 2);
pbr(BRASS, 1, 0.3, 1, 0xd0a656); pbr(0x9a9a98, 1, 0.24, 1, 0xc2c2be); pbr(0xb9bab6, 1, 0.22, 1, 0xd2d3cf); pbr(0x8d8f8c, 1, 0.34, 1, 0x9a9c98);
pbr(0x3d2e20, 0, 0.5, 4); pbr(0x241c16, 0, 0.42, 4); pbr(0x2b2620, 0, 0.45, 4); pbr(0x2a1c14, 0, 0.45, 4); pbr(0x15110d, 0, 0.6, 4); pbr(0x1a140f, 0, 0.5, 4);
pbr(0x5a6052, 0.35, 0.5, 1); pbr(0x44483a, 0.3, 0.5, 1); pbr(0x14181a, 0.1, 0.12, 3); pbr(0x1c1c1a, 0.7, 0.42, 1, 0x34342f); pbr(0x3d5266, 0.1, 0.08, 3); pbr(0x22190f, 0, 0.2, 3); pbr(0x8a7a48, 0.9, 0.35, 1);

// Где у оружия рукоять, цевьё, дуло и линия прицела — для солдат в поле (в осях оружия, ствол смотрит в −Z, метры).
// Таблица заполняется из пакета моделей (fillGuns), руки от первого лица берут точные позы из hands.bin
export const GUN = {};
export const WEAPON_IDS = [];
const FORE = { bolt: [330, -40], carbine: [330, -38], semi: [350, -47], auto: [235, -100, 1], smg: [160, -51], shotgun: [352, -55], gl: [308, -68], atr: [430, -57], lmg: [400, -69], hmg: [390, -55], belt: [404, -104, 1], flame: [406, -92, 1] };
const WRIST = new Set(['bolt', 'carbine', 'semi', 'auto', 'smg', 'shotgun', 'gl']);
export function fillGuns(ids, meta) {
  for (const id of ids) {
    const M = meta(id);
    if (!M) continue;
    const [gu, gv, A] = M.grip, a = (A * Math.PI) / 180, f = FORE[id], pistol = !f;
    // Пистолеты сдвигаем вдоль ствола так, чтобы рукоять у всех была в одном месте: солдат держит их одинаково
    const du = pistol ? -22 - gu : 0, lift = WRIST.has(id) ? 0 : 10, k = 0.001;
    GUN[id] = { H: M.sight[0] * k, opticH: (M.optic ? M.optic.v : M.sight[0]) * k, muzzle: [0, M.muzzle[1] * k, -(M.muzzle[0] + du) * k], rearZ: -(M.sight[1] + du) * k, du: du * k, pistol,
      grip: [0, (gv + lift * Math.cos(a)) * k, -(gu + du + lift * Math.sin(a)) * k], axis: WRIST.has(id) ? [0, -0.64, 0.77] : [0, -Math.cos(a), Math.sin(a)],
      fore: pistol ? [-0.004, (gv - 8) * k, -(gu + du - 10) * k] : [0, f[1] * k, -f[0] * k], foreV: !!(f && f[2]) };
    if (!WEAPON_IDS.includes(id)) WEAPON_IDS.push(id);
  }
}

// ---------- Помощники ----------
const _M = new THREE.Matrix4(), _Q = new THREE.Quaternion(), _E = new THREE.Euler(), _V = new THREE.Vector3(), _S = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0), _dir = new THREE.Vector3();
export const mat = (x, y, z, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) => {
  _E.set(rx, ry, rz, 'YXZ');
  _Q.setFromEuler(_E);
  return _M.compose(_V.set(x, y, z), _Q, _S.set(sx, sy, sz));
};
const CACHE = new Map();
export const cached = (key, make) => {
  let g = CACHE.get(key);
  if (!g) { g = make(); CACHE.set(key, g); }
  return g;
};
// Боковой профиль детали: точки [u, v] (u — вперёд по стволу, v — вверх), ['q', cu, cv, u, v] — плавная кривая.
// Выдавливается на толщину depth по X, со скруглёнными краями
export function profile(pts, depth, bevel = 0.004) {
  const low = GeoBuilder.low;
  if (low) bevel = 0;
  return cached('p' + JSON.stringify(pts) + depth + bevel, () => {
    const sh = new THREE.Shape();
    let first = true;
    for (const p of pts) {
      if (p[0] === 'q') sh.quadraticCurveTo(p[1], p[2], p[3], p[4]);
      else if (first) { sh.moveTo(p[0], p[1]); first = false; } else sh.lineTo(p[0], p[1]);
    }
    const d = Math.max(0.001, depth - bevel * 2);
    const g = new THREE.ExtrudeGeometry(sh, { depth: d, bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel * 0.8, bevelSegments: 2, curveSegments: low ? 2 : 4 });
    g.translate(0, 0, -d / 2);
    g.rotateY(Math.PI / 2);
    return g;
  });
}
// Тело вращения вдоль ствола: точки [r, u]
export function latheZ(pts, seg = 14) {
  seg = lowSeg(seg);
  return cached('l' + JSON.stringify(pts) + seg, () => {
    const g = new THREE.LatheGeometry(pts.map(([r, u]) => new THREE.Vector2(r, u)), seg);
    g.rotateX(-Math.PI / 2);
    return g;
  });
}
export function lathe(pts, seg = 16) {
  seg = lowSeg(seg);
  return cached('L' + JSON.stringify(pts) + seg, () => new THREE.LatheGeometry(pts.map(([r, y]) => new THREE.Vector2(r, y)), seg));
}
function capsuleGeo(r, len, seg = 8) {
  const cap = GeoBuilder.low ? 1 : 3;
  seg = lowSeg(seg);
  return cached('c' + r + '_' + len + '_' + seg + '_' + cap, () => new THREE.CapsuleGeometry(r, len, cap, seg));
}
// Капсула между двумя точками
export function capsule(b, ax, ay, az, bx, by, bz, r, color, seg = 8, jitter = 0.03) {
  const dx = bx - ax, dy = by - ay, dz = bz - az, len = Math.hypot(dx, dy, dz);
  _Q.setFromUnitVectors(_up, _dir.set(dx / len, dy / len, dz / len));
  _M.compose(_V.set((ax + bx) / 2, (ay + by) / 2, (az + bz) / 2), _Q, _S.set(1, 1, 1));
  b.add(capsuleGeo(r, Math.max(0.001, len), seg), _M, color, jitter);
}
// Сужающийся цилиндр между двумя точками (руки, ноги): радиус rA у точки a, rB у точки b
const LIMB = {};
export function limb(b, ax, ay, az, bx, by, bz, rA, rB, color, seg = 8) {
  const dx = bx - ax, dy = by - ay, dz = bz - az, len = Math.hypot(dx, dy, dz);
  _Q.setFromUnitVectors(_up, _dir.set(dx / len, dy / len, dz / len));
  seg = lowSeg(seg);
  // Тонкие ветки — просто конус без торцов: на лесной карте их десятки тысяч, а заглушек всё равно не видно
  const thin = seg <= 5, key = seg + '_' + (rB / rA).toFixed(2);
  if (!LIMB[key]) LIMB[key] = new THREE.CylinderGeometry(rB / rA, 1, 1, seg, 1, thin);
  _M.compose(_V.set((ax + bx) / 2, (ay + by) / 2, (az + bz) / 2), _Q, _S.set(rA, len, rA));
  b.add(LIMB[key], _M, color, 0.03);
  if (!thin) b.sphere(rB * 0.98, bx, by, bz, color, 1, 1, 1, 1, 0.03);
}

// ---------- Сабля ----------
const _T = new THREE.Matrix4();
export function addSabre(b, ox, oy, oz, rx = 0, ry = 0) {
  _T.copy(mat(ox, oy, oz, rx, ry, 0));
  const A = (geo, color, ...m) => b.add(geo, _P.multiplyMatrices(_T, mat(...m)), color, 0.02);
  A(profile([[0.075, -0.017], ['q', 0.5, -0.062, 0.88, 0.028], [0.93, 0.055], ['q', 0.5, -0.022, 0.075, 0.015]], 0.007, 0.0025), 0xb9bab6, 0, 0, 0);
  A(profile([[0.12, 0.0], ['q', 0.46, -0.034, 0.74, 0.012], ['q', 0.46, -0.025, 0.12, 0.007]], 0.0085, 0.001), 0x8d8f8c, 0, 0, 0);
  A(profile([[-0.075, -0.018], [0.07, -0.016], [0.07, 0.016], [-0.07, 0.014], ['q', -0.095, 0.004, -0.075, -0.018]], 0.03, 0.006), 0x2a1c14, 0, 0, 0);
  // Чашка и дужка гарды
  A(lathe([[0, 0], [0.05, 0.004], [0.054, 0.012], [0.05, 0.016], [0, 0.012]], 14), BRASS, 0, -0.012, -0.078, -Math.PI / 2, 0, 0, 0.75, 1, 1.15);
  A(profile([[0.075, -0.055], ['q', 0.0, -0.085, -0.085, -0.02], [-0.08, -0.008], ['q', 0.0, -0.066, 0.07, -0.042]], 0.012, 0.003), BRASS, 0, 0, 0);
  A(new THREE.IcosahedronGeometry(0.018, 1), BRASS, 0, 0.0, 0.088);
}
const _P = new THREE.Matrix4();
