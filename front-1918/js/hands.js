// Руки от первого лица: кисть с предплечьем (сетка — базовая модель MakeHuman, CC0) на скелете из 21 кости,
// позы хвата подобраны под каждое оружие (models/front-1918/grasp.py). Рукав — отдельная деталь на кости предплечья
import * as THREE from './three.module.min.js';
import { inflate, gunPart } from './arsenal.js';
import { gunMaterial } from './gunmat.js';

let H = null, GEO = [null, null];
export async function loadHands(url = 'models/hands.bin') {
  try {
    const r = await fetch(url);
    if (!r.ok) throw new Error('hands: ' + r.status);
    const B = new Uint8Array(await inflate(await r.arrayBuffer())), n = new DataView(B.buffer, B.byteOffset).getUint32(0, true);
    H = JSON.parse(new TextDecoder().decode(B.subarray(4, 4 + n)));
    H.B = B; H.at = 4 + n;
  } catch (e) { console.error('Руки не загрузились', e); }
  return H;
}
export const hasHands = () => !!H;
export const handPoses = (id) => (H && H.poses[id]) || null;

// Геометрия правой или левой руки; левая — зеркало правой
function geo(left) {
  if (GEO[left ? 1 : 0]) return GEO[left ? 1 : 0];
  const { B, n, s, o, i: ni, nn } = H, sg = left ? -1 : 1;
  let a = H.at;
  const dv = new DataView(B.buffer, B.byteOffset), pos = new Float32Array(n * 3), nor = new Int8Array(n * 4), col = new Uint16Array(n * 4), pb = new Uint8Array(n * 4);
  for (let i = 0; i < n * 3; i++) pos[i] = (dv.getUint16(a + i * 2, true) * s + o[i % 3]) * 0.001 * (i % 3 ? 1 : sg);
  a += n * 6;
  const S = new Int8Array(B.buffer, B.byteOffset + a, n * 3);
  for (let i = 0; i < n; i++) { nor[i * 4] = S[i * 3] * sg; nor[i * 4 + 1] = S[i * 3 + 1]; nor[i * 4 + 2] = S[i * 3 + 2]; }
  a += n * 3;
  for (let i = 0; i < n; i++) { for (let k = 0; k < 3; k++) col[i * 4 + k] = (B[a + i * 3 + k] / 255) ** 2.2 * 65535; col[i * 4 + 3] = 56000; }
  a += n * 3;
  const T = a, N = a + n, SI = N + n, SW = SI + n * 4;
  for (let i = 0; i < n; i++) { pb[i * 4] = 0; pb[i * 4 + 1] = B[N + i] ? 100 : 160; pb[i * 4 + 2] = 3 * 17; pb[i * 4 + 3] = B[T + i]; }
  a = SW + n * 4;
  if ((a - H.at) % 2) a++;
  const idx = new Uint16Array(ni);
  for (let i = 0; i < ni; i += 3) { idx[i] = dv.getUint16(a + i * 2, true); const u = dv.getUint16(a + i * 2 + 2, true), v = dv.getUint16(a + i * 2 + 4, true); idx[i + 1] = left ? v : u; idx[i + 2] = left ? u : v; }
  H.aoAt = a + ni * 2;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.BufferAttribute(nor, 4, true));
  g.setAttribute('color', new THREE.BufferAttribute(col, 4, true)); g.setAttribute('aPbr', new THREE.BufferAttribute(pb, 4, true));
  g.setAttribute('skinIndex', new THREE.BufferAttribute(B.slice(SI, SI + n * 4), 4)); g.setAttribute('skinWeight', new THREE.BufferAttribute(B.slice(SW, SW + n * 4), 4, true));
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1);
  return (GEO[left ? 1 : 0] = g);
}

const _v = new THREE.Vector3(), _w = new THREE.Vector3(), _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _I = new THREE.Quaternion(), _c = new THREE.Color();
const FORE = 1, FIRST = 2;
export class HandRig extends THREE.Group {
  constructor(left, gfx) {
    super();
    this.left = left;
    this.mat = gunMaterial(gfx, { skin: true, env: 0.75 });
    this.cloth = gunMaterial(gfx, { env: 0.6 });
    const bones = H.bones.map((b) => { const o = new THREE.Bone(); o.name = b.n; return o; }), hd = H.bones.map((b) => [(left ? -1 : 1) * b.h[0] * 0.001, b.h[1] * 0.001, b.h[2] * 0.001]);
    H.bones.forEach((b, i) => { const p = b.p; if (p >= 0) { bones[p].add(bones[i]); bones[i].position.set(hd[i][0] - hd[p][0], hd[i][1] - hd[p][1], hd[i][2] - hd[p][2]); } else bones[i].position.set(...hd[i]); });
    this.bones = bones;
    this.mesh = new THREE.SkinnedMesh(geo(left), this.mat);
    this.mesh.frustumCulled = false;
    this.add(this.mesh, bones[0]);
    this.updateMatrixWorld(true);
    this.mesh.bind(new THREE.Skeleton(bones), new THREE.Matrix4());
    this.elbow = new THREE.Vector3((left ? -1 : 1) * H.elbow[0], H.elbow[1], H.elbow[2]).normalize();
    this.sleeve = null;
  }
  // Одежда: цвет формы, закатанные рукава в пустыне, вязаные перчатки на морозе
  dress(T) {
    const kind = T.hot ? 'sleeve_hot' : 'sleeve';
    if (!this.sleeve || this.sleeve.kind !== kind) {
      if (this.sleeve) this.sleeve.removeFromParent();
      const g = gunPart(kind, 'body');
      if (g) { this.sleeve = new THREE.Mesh(g, this.cloth); this.sleeve.kind = kind; this.sleeve.frustumCulled = false; if (this.left) this.sleeve.scale.x = -1; this.bones[FORE].add(this.sleeve); }
      this.mesh.geometry.setDrawRange(0, T.hot ? Infinity : H.near);
    }
    // Рукава на свету ярче, чем форма издали: берём цвет формы чуть темнее
    const u = this.cloth.userData.U.uTint.value.setHex(T.uniform), l = u.r * 0.3 + u.g * 0.59 + u.b * 0.11; u.lerp(_c.setRGB(l * 1.08, l, l * 0.86), 0.3).multiplyScalar(1.5);
    this.mat.userData.U.uGlove.value = T.cold ? 1.2 : 0;
    this.mat.userData.U.uGloveC.value.setHex(T.id ? 0x4d5552 : 0x6b5a41);
  }
  // Затенение от прижатых пальцев: своё у каждого оружия
  shade(id) {
    const k = H.ao.indexOf(id), c = this.mesh.geometry.attributes.color, a = H.aoAt + k * 2 * H.nn + (this.left ? H.nn : 0);
    for (let i = 0; i < H.nn; i++) c.array[i * 4 + 3] = k < 0 ? 56000 : H.B[a + i] * 257;
    c.needsUpdate = true;
  }
  // Поза: p — откуда, r — куда (или null), k — доля. Место и поворот кисти — в осях оружия, метры
  blend(p, r, k) {
    this.position.set(p.p[0], p.p[1], p.p[2]).multiplyScalar(0.001); this.quaternion.fromArray(p.q);
    if (r && k > 0) { this.position.lerp(_v.set(r.p[0], r.p[1], r.p[2]).multiplyScalar(0.001), k); this.quaternion.slerp(_q.fromArray(r.q), k); }
    for (let i = FIRST; i < this.bones.length; i++) { const b = this.bones[i].quaternion.fromArray(p.j[i - FIRST]); if (r && k > 0) b.slerp(_q.fromArray(r.j[i - FIRST]), k); }
  }
  // Указательный палец жмёт на спуск
  pull(pl, k) { if (!pl || k <= 0) return; for (const n in pl) { const b = this.bones[BONE(n)]; b.quaternion.slerp(_q.fromArray(pl[n]), k); } }
  // Предплечье смотрит на локоть (точка — в осях родителя кисти); кисть в запястье сгибается не сильнее, чем может рука
  reach(ex, ey, ez, max = 1.15) {
    _v.set(ex, ey, ez).sub(this.position).applyQuaternion(_q.copy(this.quaternion).invert()).normalize();
    _q2.setFromUnitVectors(this.elbow, _v);
    const a = 2 * Math.acos(Math.min(1, Math.abs(_q2.w)));
    if (a > max) _q2.slerp(_I, 1 - max / a);
    this.bones[FORE].quaternion.copy(_q2);
  }
  set grip(k) { this.mat.userData.U.uAOk.value = k; }
}
const IDX = {};
const BONE = (n) => (IDX[n] ??= H.bones.findIndex((b) => b.n === n));
