// Отсечение и детализация: чего не видно камере — не рисуем, что далеко — рисуем упрощённо.
// Экземпляры (деревья, солдаты) в буфере лежат так: сначала видимые, за ними — те, что за кадром, но бросают в него тень.
// Основной проход рисует первую часть, карта теней — обе
import * as THREE from './three.module.min.js';

const _fr = new THREE.Frustum(), _pm = new THREE.Matrix4(), _wide = new THREE.Matrix4();
const TAN0 = Math.tan((37.5 * Math.PI) / 180);

export class View {
  constructor() {
    this.p = new Float32Array(24);
    this.x = 0; this.y = 0; this.z = 0;
    this.k = 1;       // приближение: в прицеле дальнее кажется ближе, детализация нужна выше
    this.shR = 0;     // полуразмер карты теней, 0 — теней нет
    this.pad = 0; this.slack = 0;
    this.sx = 0; this.sy = 1; this.sz = 0;
  }
  // Для неподвижного (деревьев) отбор делается с запасом в 3° и метр и повторяется, только когда камера из него вышла:
  // stamp меняется вместе с отбором
  stay(cam, sun, shR, every) {
    const S = this.still || (this.still = new View()), e = cam.matrixWorld.elements, P = cam.projectionMatrix.elements, L = S.last || (S.last = new Float64Array(12));
    const dx = e[12] - L[0], dy = e[13] - L[1], dz = e[14] - L[2];
    if (S.stamp && dx * dx + dy * dy + dz * dz < 1 && e[8] * L[3] + e[9] * L[4] + e[10] * L[5] > 0.99863 && e[0] * L[6] + e[1] * L[7] + e[2] * L[8] > 0.99863
      && Math.abs(P[0] - L[9]) < 1e-3 && Math.abs(P[5] - L[10]) < 1e-3 && shR === S.shR && L[11] === sun.x) return;
    L.set([e[12], e[13], e[14], e[8], e[9], e[10], e[0], e[1], e[2], P[0], P[5], sun.x]);
    _wide.copy(cam.projectionMatrix);
    const W = _wide.elements, a = 0.056;
    W[0] = 1 / Math.tan(Math.min(1.5, Math.atan(1 / P[0]) + a)); W[5] = 1 / Math.tan(Math.min(1.5, Math.atan(1 / P[5]) + a));
    S.slack = 1.1;
    S.set(_wide, cam, sun, shR, every);
    S.stamp = (S.stamp || 0) + 1;
  }
  // sun — направление на солнце, shR — радиус теней, every — раз в сколько кадров они обновляются
  update(cam, sun, shR, every) {
    this.set(cam.projectionMatrix, cam, sun, shR, every);
    this.stay(cam, sun, shR, every);
  }
  set(proj, cam, sun, shR, every) {
    _fr.setFromProjectionMatrix(_pm.multiplyMatrices(proj, cam.matrixWorldInverse));
    for (let i = 0; i < 6; i++) {
      const pl = _fr.planes[i], o = i * 4;
      this.p[o] = pl.normal.x; this.p[o + 1] = pl.normal.y; this.p[o + 2] = pl.normal.z; this.p[o + 3] = pl.constant;
    }
    const e = cam.matrixWorld.elements;
    this.x = e[12]; this.y = e[13]; this.z = e[14];
    this.k = Math.tan((cam.fov * Math.PI) / 360) / TAN0;
    this.shR = shR;
    // Если тени обновляются через кадр, при повороте камеры край кадра успевает открыть новое — берём с запасом
    this.pad = every > 1 ? 14 : 3;
    this.sx = sun.x; this.sy = Math.max(0.25, sun.y); this.sz = sun.z;
    this.hx = -this.sx / this.sy; this.hz = -this.sz / this.sy;
    this.hl = Math.hypot(this.hx, this.hz);
  }
  sees(x, y, z, r) {
    const p = this.p; r += this.slack;
    for (let o = 0; o < 24; o += 4) if (p[o] * x + p[o + 1] * y + p[o + 2] * z + p[o + 3] < -r) return false;
    return true;
  }
  // Попадает ли в кадр тень предмета высотой h (центр в середине высоты, радиус r)
  shades(x, y, z, r, h) {
    if (!this.shR) return false;
    const R = this.shR * 1.45 + h * this.hl + r + this.slack;
    const dx = x - this.x, dz = z - this.z;
    if (dx * dx + dz * dz > R * R) return false;
    const L = h * 0.5;
    return this.sees(x + this.hx * L, y - L * 0.5, z + this.hz * L, r + L * this.hl + this.pad);
  }
  // Расстояние с поправкой на приближение прицела
  dist2(x, z) { const dx = x - this.x, dz = z - this.z; return (dx * dx + dz * dz) * this.k * this.k; }
}

// Экземплярный меш, у которого число экземпляров своё для основного прохода и для карты теней
export function dualCount(mesh) {
  mesh.frustumCulled = false;
  mesh.nVis = 0; mesh.nAll = 0;
  mesh.onBeforeRender = function (r, scene, cam, geo, mat) {
    this.count = this.nVis;
    // G-буфер рисует всю листву одним материалом — подставляем ему текстуру этой породы
    const u = mat.uniforms;
    if (u && u.map && this.material.map && u.map.value !== this.material.map) { u.map.value = this.material.map; mat.uniformsNeedUpdate = true; }
  };
  mesh.onBeforeShadow = function () { this.count = this.nAll; };
  mesh.setCounts = function (vis, all) {
    this.nVis = vis; this.nAll = all; this.count = all;
    this.visible = all > 0;
  };
  return mesh;
}
export function markRange(attr, n) {
  attr.clearUpdateRanges();
  if (n > 0) { attr.addUpdateRange(0, n * attr.itemSize); attr.needsUpdate = true; }
}

const _nv = [], _ns = [], _fv = [], _fs = [];
// Поле неподвижных объектов одного вида (порода деревьев). Каждый: { x, y, z, h, r, m: матрица 16, col: [r, g, b] }.
// parts: [{ near, far, mat, tint }] — геометрия ближнего и дальнего вида (far может быть null), tint — свой цвет экземпляра
export class LodField {
  constructor(group, items, parts, name) {
    this.items = items;
    const n = items.length;
    const mats = () => { const a = new THREE.InstancedBufferAttribute(new Float32Array(n * 16), 16); a.setUsage(THREE.DynamicDrawUsage); return a; };
    this.nm = mats(); this.fm = mats();
    this.levels = [[], []];
    this.tints = [null, null];
    for (const p of parts) for (let lv = 0; lv < 2; lv++) {
      const geo = lv ? p.far : p.near;
      if (!geo) continue;
      const mesh = dualCount(new THREE.InstancedMesh(geo, p.mat, 0));
      mesh.instanceMatrix = lv ? this.fm : this.nm; // ствол и крона стоят на одних и тех же местах
      if (p.tint) {
        this.tints[lv] ||= new THREE.InstancedBufferAttribute(new Float32Array(n * 3), 3);
        mesh.instanceColor = this.tints[lv];
      }
      mesh.castShadow = true; mesh.receiveShadow = true;
      mesh.name = name + (lv ? ':far' : ':near');
      mesh.setCounts(0, 0);
      group.add(mesh);
      this.levels[lv].push(mesh);
    }
  }
  update(view, nearR) {
    const R2 = nearR * nearR;
    _nv.length = _ns.length = _fv.length = _fs.length = 0;
    for (const t of this.items) {
      const cy = t.y + t.h * 0.5;
      const seen = view.sees(t.x, cy, t.z, t.r);
      if (!seen && !view.shades(t.x, cy, t.z, t.r, t.h)) continue;
      // Небольшой запас, чтобы на границе дерево не переключалось туда-сюда
      const near = view.dist2(t.x, t.z) < (t.near ? R2 * 1.12 : R2);
      t.near = near;
      (near ? (seen ? _nv : _ns) : (seen ? _fv : _fs)).push(t);
    }
    this.fill(0, this.nm, _nv, _ns);
    this.fill(1, this.fm, _fv, _fs);
  }
  fill(lv, attr, vis, shade) {
    const M = attr.array, tint = this.tints[lv], C = tint && tint.array;
    let n = 0;
    for (const list of [vis, shade]) for (const t of list) {
      M.set(t.m, n * 16);
      if (C) { C[n * 3] = t.tint[0]; C[n * 3 + 1] = t.tint[1]; C[n * 3 + 2] = t.tint[2]; }
      n++;
    }
    markRange(attr, n);
    if (tint) markRange(tint, n);
    for (const m of this.levels[lv]) m.setCounts(vis.length, n);
  }
}

// Режет геометрию на квадраты cells × cells: у каждого свой список треугольников, а вершины общие.
// Видеокарте уходят только квадраты, попавшие в кадр (или в карту теней)
export function splitGeometry(geo, cells, half) {
  const pos = geo.attributes.position.array, idx = geo.index.array, step = (half * 2) / cells;
  const cell = (v) => Math.min(cells - 1, Math.max(0, Math.floor((v + half) / step)));
  const lists = Array.from({ length: cells * cells }, () => []);
  for (let k = 0; k < idx.length; k += 3) {
    const a = idx[k], b = idx[k + 1], c = idx[k + 2];
    const x = (pos[a * 3] + pos[b * 3] + pos[c * 3]) / 3, z = (pos[a * 3 + 2] + pos[b * 3 + 2] + pos[c * 3 + 2]) / 3;
    lists[cell(z) * cells + cell(x)].push(a, b, c);
  }
  const out = [];
  for (const list of lists) if (list.length) out.push(partGeometry(geo, list));
  return out;
}
// Часть геометрии: те же буферы вершин, свой индекс и своя описанная сфера (pad — запас на воронки)
export function partGeometry(geo, list, pad = 0) {
  const g = new THREE.BufferGeometry();
  for (const k in geo.attributes) g.setAttribute(k, geo.attributes[k]);
  const big = geo.attributes.position.count > 65535;
  g.setIndex(new THREE.BufferAttribute(big ? new Uint32Array(list) : new Uint16Array(list), 1));
  const pos = geo.attributes.position.array, box = new THREE.Box3(), v = new THREE.Vector3();
  for (let k = 0; k < list.length; k++) { const i = list[k] * 3; box.expandByPoint(v.set(pos[i], pos[i + 1], pos[i + 2])); }
  g.boundingSphere = box.getBoundingSphere(new THREE.Sphere());
  g.boundingSphere.radius += pad;
  return g;
}
