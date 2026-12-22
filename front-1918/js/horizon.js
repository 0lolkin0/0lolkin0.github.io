// Дали за краем карты: гряда у границы, холмы, горы или столовые скалы за ней, леса, деревни,
// столбы дыма и зарницы далёкой артиллерии. Дойти сюда нельзя — это фон, поэтому всё очень дешёвое:
// десяток вызовов отрисовки и ни одного расчёта на кадр, кроме вспышек
import * as THREE from './three.module.min.js';
import { GeoBuilder, Noise2D, clamp, lerp, smoothstep, rng, TAU } from './util.js';

const RIM = 138; // отсюда земля начинает подниматься
const edge = (x, z) => Math.max(Math.abs(x), Math.abs(z)) - RIM;

// Прибавка высоты за полосой боя; e — сколько метров за линией RIM
export function rimHeight(n, theme, x, z, e) {
  const q = clamp(n.fbm(x * 0.017 + 71, z * 0.017 - 19, 3) * 0.85 + 0.5, 0, 1), rise = 1 - Math.exp(-((e / 19) ** 2));
  if (theme === 'winter') {
    const m = 1 - Math.abs(n.fbm(x * 0.0042 - 5, z * 0.0042 + 8, 3)) * 1.35, w = smoothstep(40, 330, e);
    return rise * (4 + 14 * q) + Math.pow(clamp(m, 0, 1), 2.2) * 125 * w + n.get(x * 0.022, z * 0.022) * 5 * w;
  }
  if (theme === 'desert') {
    // Столовые скалы: крутые стены и плоский верх, местами уступом
    const m = n.fbm(x * 0.0068 + 3, z * 0.0068 - 4, 3) * 0.5 + 0.5 + n.get(x * 0.04, z * 0.04) * 0.02, w = smoothstep(40, 110, e);
    return rise * (3 + 9 * q) + (smoothstep(0.52, 0.575, m) * 27 + smoothstep(0.61, 0.65, m) * 17) * w + smoothstep(120, 420, e) * 14;
  }
  const amp = theme === 'forest' ? 58 : 46;
  return rise * (3.5 + 12 * q) + (n.fbm(x * 0.0056 + 9, z * 0.0056 + 2, 3) * 0.62 + 0.5) * amp * smoothstep(18, 230, e);
}

// ---------- Деревья дальнего плана: ель из трёх юбок и круглая крона. Высота — 1 ----------
function firGeo() {
  const pos = [], nor = [], col = [], idx = [], r = rng(77), S = 7;
  for (const [y0, y1, R] of [[0.1, 0.56, 0.24], [0.34, 0.8, 0.18], [0.58, 1, 0.115]]) {
    const b = pos.length / 3;
    for (let i = 0; i < S; i++) {
      const a = (i / S) * TAU + r() * 0.5, q = R * (0.8 + r() * 0.4);
      pos.push(Math.cos(a) * q, y0 + (r() - 0.5) * 0.05, Math.sin(a) * q); nor.push(Math.cos(a) * 0.86, 0.5, Math.sin(a) * 0.86); col.push(0.42, 0.42, 0.42);
    }
    pos.push(0, y1, 0); nor.push(0, 1, 0); col.push(1.1, 1.1, 1.1);
    for (let i = 0; i < S; i++) idx.push(b + i, b + S, b + (i + 1) % S);
  }
  return make(pos, nor, col, idx);
}
// Ствол и крона из пяти неровных комков: силуэт рваный, а не шаром
function crownGeo(seed) {
  const r = rng(seed), pos = [], nor = [], col = [], idx = [], g = new THREE.IcosahedronGeometry(1, 0), P = g.attributes.position;
  for (let q = 0; q < 5; q++) {
    const a = q * 2.4 + r(), d = q ? r.range(0.14, 0.24) : 0, cx = Math.cos(a) * d, cz = Math.sin(a) * d, cy = q ? r.range(0.42, 0.76) : 0.62, R = q ? r.range(0.17, 0.25) : 0.29, at = new Map();
    for (let i = 0; i < P.count; i++) {
      const x = P.getX(i), y = P.getY(i), z = P.getZ(i), key = Math.round(x * 1e3) + '_' + Math.round(y * 1e3) + '_' + Math.round(z * 1e3);
      if (!at.has(key)) {
        const s = R * r.range(0.72, 1.28), Y = clamp(cy + y * s, 0.22, 1), k = 0.34 + 0.72 * Y;
        at.set(key, pos.length / 3); pos.push(cx + x * s, Y, cz + z * s); nor.push(cx * 1.6 + x * 0.6, 0.35 + y * 0.6, cz * 1.6 + z * 0.6); col.push(k, k, k);
      }
      idx.push(at.get(key));
    }
  }
  const b = pos.length / 3;
  for (const [y, w] of [[0, 0.032], [0.45, 0.02]]) for (const [x, z] of [[1, 0], [0, 1], [-1, 0], [0, -1]]) { pos.push(x * w, y, z * w); nor.push(x, 0.2, z); col.push(0.3, 0.24, 0.22); }
  for (let i = 0; i < 4; i++) { const j = (i + 1) % 4; idx.push(b + i, b + i + 4, b + j, b + j, b + i + 4, b + j + 4); }
  return make(pos, nor, col, idx);
}
function make(pos, nor, col, idx) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx); g.normalizeNormals();
  return g;
}
// Двускатная крыша 1×1×1, конёк вдоль z
let GABLE = null;
function gable() {
  if (GABLE) return GABLE;
  const pos = [], nor = [], tri = (n, ...p) => { for (const v of p) { pos.push(...v); nor.push(...n); } };
  const A = [-0.5, 0, -0.5], B = [0.5, 0, -0.5], C = [0, 1, -0.5], a = [-0.5, 0, 0.5], b = [0.5, 0, 0.5], c = [0, 1, 0.5];
  tri([0, 0, -1], B, A, C); tri([0, 0, 1], a, b, c);
  tri([-0.9, 0.45, 0], A, a, c); tri([-0.9, 0.45, 0], A, c, C); tri([0.9, 0.45, 0], b, B, C); tri([0.9, 0.45, 0], b, C, c);
  GABLE = new THREE.BufferGeometry();
  GABLE.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); GABLE.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  return GABLE;
}

// ---------- Дым и зарницы ----------
const FLASHES = 6;
const SMOKE_VS = `
attribute vec4 aBase; // место и вид: 0 — дым, 1 + номер — зарница
attribute vec4 aForm; // ширина, высота, фаза, плотность
uniform vec2 uLean; uniform float uFlash[${FLASHES}];
varying vec2 vUv; varying vec4 vK;
#include <fog_pars_vertex>
void main() {
  vUv = uv;
  vec3 to = cameraPosition - aBase.xyz; to.y = 0.0; to = normalize(to);
  float glow = step(0.5, aBase.w), up = uv.y - 0.4 * glow;
  vec3 p = aBase.xyz + vec3(to.z, 0.0, -to.x) * (uv.x - 0.5) * aForm.x + vec3(0.0, up * aForm.y, 0.0);
  p.xz += uLean * uv.y * uv.y * aForm.y * (1.0 - glow);
  vK = vec4(aForm.zw, glow, 0.0);
  for (int i = 0; i < ${FLASHES}; i++) if (abs(aBase.w - 1.0 - float(i)) < 0.5) vK.w = uFlash[i];
  if (glow > 0.5 && vK.w < 0.004) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  vec4 mvPosition = viewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}`;
const SMOKE_FS = `
uniform sampler2D uNoise; uniform vec3 uDark, uLight; uniform float uTime;
varying vec2 vUv; varying vec4 vK;
#include <common>
#include <fog_pars_fragment>
void main() {
  if (vK.z > 0.5) {
    // Зарница: отсвет выстрелов над холмами
    vec2 q = (vUv - vec2(0.5, 0.4)) * vec2(2.0, 1.7);
    float g = pow(max(0.0, 1.0 - length(q)), 2.0) * vK.w * 0.75;
    gl_FragColor = vec4(vec3(1.0, 0.66, 0.36) * g, 0.0);
    return;
  }
  // На краю полигона при сглаживании MSAA uv чуть выходит за 0..1, а степень от отрицательного числа на видеокарте — не-число
  float v = clamp(vUv.y, 0.0, 1.0), w = 0.07 + 0.36 * pow(v, 0.7);
  vec2 np = vec2(vUv.x * 0.42 + vK.x, v * 0.62 - uTime * 0.008);
  vec4 a = texture2D(uNoise, np), b = texture2D(uNoise, np * 2.6 + vec2(0.31, -uTime * 0.012));
  float n = a.r * 0.62 + b.g * 0.38, x = (vUv.x - 0.5 + (a.b - 0.5) * 0.22 * v) / w;
  float body = smoothstep(1.0, 0.2, abs(x) + (n - 0.5) * 1.5);
  float al = body * smoothstep(0.0, 0.05, v) * pow(1.0 - v, 0.8) * vK.y;
  if (al < 0.004) discard;
  gl_FragColor = vec4(mix(uDark, uLight, clamp(v * 0.75 + (n - 0.5) * 1.1 - x * 0.12 + 0.12, 0.0, 1.0)), al);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  // Дым поднимается над дымкой низин, поэтому туман съедает его вдвое слабее
  #ifdef USE_FOG
    gl_FragColor.rgb = mix(gl_FragColor.rgb, fogColor, (0.3 + 0.3 * v) * smoothstep(fogNear, fogFar, vFogDepth) + 0.4 * smoothstep(fogFar, fogFar * 2.2, vFogDepth));
  #endif
  gl_FragColor.rgb *= gl_FragColor.a;
}`;

export class Horizon {
  // ground — материал земли карты: дальние холмы продолжают её без шва
  constructor(world, gfx, ground) {
    this.world = world; this.def = world.def; this.theme = world.def.theme; this.T = world.theme;
    this.group = new THREE.Group();
    this.group.name = 'horizon';
    this.mat = new THREE.MeshLambertMaterial({ vertexColors: true });
    this.q = world.quality ?? 2;
    this.sites = [];
    this.land(ground, !!gfx);
    this.towns();
    this.woods();
    if (gfx) this.air(gfx);
    this.t = 1; this.bursts = [];
  }
  height(x, z) { return this.world.baseHeight(x, z); }
  slope(x, z, d = 3) { return Math.hypot(this.height(x + d, z) - this.height(x - d, z), this.height(x, z + d) - this.height(x, z - d)) / (2 * d); }
  add(geo, mat) {
    const m = new THREE.Mesh(geo, mat);
    m.name = 'horizon'; m.matrixAutoUpdate = false;
    this.group.add(m);
    return m;
  }
  // ---------- Земля: четыре полотна, шаг растёт с расстоянием ----------
  land(ground, textured) {
    const R = [148.4, 150.6, 154, 158.5, 164, 171, 179, 188, 199, 212, 227, 244, 264, 287, 313, 343, 377, 415, 458, 507, 560, 620], M = this.q > 0 ? 64 : 48;
    const n = this.world.noise, theme = this.theme, winter = theme === 'winter', desert = theme === 'desert', farm = theme === 'autumn', T = this.T;
    const cG = new THREE.Color(T.grass), cM = new THREE.Color(T.mud2), cR = new THREE.Color(T.stone), c = new THREE.Color();
    for (let sd = 0; sd < 4; sd++) {
      const pos = [], nor = [], col = [], spl = [], uv = [], idx = [], ca = Math.round(Math.cos(sd * Math.PI / 2)), sa = Math.round(Math.sin(sd * Math.PI / 2));
      R.forEach((s, k) => {
        const d = Math.max(1.5, ((R[k + 1] || s * 1.2) - s) * 0.4);
        for (let i = 0; i <= M; i++) {
          const u = (i / M * 2 - 1) * s, x = u * ca + s * sa, z = -s * ca + u * sa, e = s - RIM;
          const y = this.height(x, z), gx = (this.height(x + d, z) - this.height(x - d, z)) / (2 * d), gz = (this.height(x, z + d) - this.height(x, z - d)) / (2 * d), l = Math.hypot(gx, 1, gz), sl = Math.hypot(gx, gz);
          pos.push(x, k ? y : y - 0.35, z); nor.push(-gx / l, 1 / l, -gz / l); uv.push(x * 0.33, z * 0.33);
          const n1 = n.get(x * 0.03 + 50, z * 0.03) * 0.5 + 0.5, w3 = sl > 0.5 ? clamp((sl - 0.5) * (winter ? 1.1 : 1.6), 0, 0.92) : 0;
          let w1 = clamp((n1 - 0.62) * 1.2, 0, 0.5), r = 1, g = 1, b = 1;
          if (desert) w1 = 0;
          if (farm && e > 24) {
            // Лоскуты полей: озимые, стерня и пашня
            const a = 0.42, p = (x * Math.cos(a) + z * Math.sin(a)) / 64 + n.get(x * 0.006, z * 0.006), q = (-x * Math.sin(a) + z * Math.cos(a)) / 40, h = n.hash(Math.floor(p) + 40, Math.floor(q) - 17), k2 = smoothstep(24, 40, e);
            if (h < 0.3) { r += 0.55 * k2; g += 0.24 * k2; b -= 0.2 * k2; } else if (h < 0.52) w1 = lerp(w1, 0.95, k2); else if (h < 0.7) { r -= 0.16 * k2; g += 0.1 * k2; b -= 0.12 * k2; }
          }
          const keep = 1 - w3, tv = (0.88 + 0.2 * n1) * (1 - clamp(sl * 0.12, 0, 0.2));
          spl.push((1 - w1) * keep, w1 * keep, 0, w3);
          if (textured) col.push(tv * r, tv * g, tv * b);
          else { c.copy(cG).lerp(cM, w1 * 0.8).lerp(cR, w3 * 0.7); col.push(c.r * tv * r, c.g * tv * g, c.b * tv * b); }
        }
      });
      const W = M + 1;
      for (let k = 0; k < R.length - 1; k++) for (let i = 0; i < M; i++) { const a = k * W + i, b = a + 1, d = a + W, e = d + 1; idx.push(a, b, e, a, e, d); }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
      g.setAttribute('splat', new THREE.Float32BufferAttribute(spl, 4)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      g.setIndex(idx);
      this.add(g, ground).renderOrder = 1;
    }
  }
  // ---------- Деревни и церкви; в пустыне — глинобитные посёлки с минаретом ----------
  towns() {
    const r = rng(this.world.noise.seed + 5), b = new GeoBuilder(), T = this.T, desert = this.theme === 'desert', winter = this.theme === 'winter', mat = GeoBuilder.mat;
    const box = (w, h, d, x, y, z, yaw, c) => b.add(BOX, mat(x, y + h / 2, z, 0, yaw, 0, w, h, d), c, 0.06);
    const want = this.theme === 'forest' ? 2 : 4;
    for (let i = 0, tries = 0; i < want && tries < 400; tries++) {
      const a = (i + r.range(0.15, 0.85)) / want * TAU, R = r.range(215, 330), cx = Math.cos(a) * R * 1.1, cz = Math.sin(a) * R * 1.1;
      if (edge(cx, cz) < 62 || edge(cx, cz) > 210 || this.slope(cx, cz, 14) > (tries < 200 ? 0.2 : 0.45)) continue;
      this.sites.push([cx, cz]); i++;
      const yaw0 = r() * TAU, houses = 8 + Math.floor(r() * 6);
      for (let k = 0; k < houses; k++) {
        const q = k ? r.range(9, 38) : 0, t = r() * TAU, x = cx + Math.cos(t) * q, z = cz + Math.sin(t) * q, y = this.height(x, z) - 1.2, yaw = yaw0 + (r() < 0.5 ? 0 : Math.PI / 2) + r.range(-0.15, 0.15);
        if (desert) {
          const w = r.range(6, 11), h = r.range(4, 7.5), c = r() < 0.4 ? 0xd9c8a6 : 0xc09a68;
          if (!k) { b.add(CYL, mat(x, y + 9, z, 0, 0, 0, 1.5, 18, 1.5), 0xd9c8a6, 0.05); b.add(CYL, mat(x, y + 16.4, z, 0, 0, 0, 2.2, 0.8, 2.2), 0xc7b48c, 0.05); b.add(CONE, mat(x, y + 20.5, z, 0, 0, 0, 1.6, 5, 1.6), 0x7f8f7c, 0.05); continue; }
          box(w, h, w * r.range(0.8, 1.3), x, y, z, yaw, c);
          if (r() < 0.25) b.add(DOME, mat(x, y + h, z, 0, 0, 0, w * 0.36, w * 0.36, w * 0.36), 0xe2d6bd, 0.04);
          continue;
        }
        const wall = r() < 0.4 ? T.brick : T.stone, roof = winter ? 0xdfe5ea : r() < 0.7 ? T.roof : 0x55504a;
        if (!k) {
          // Церковь: неф, башня, шпиль
          box(9, 9, 20, x, y, z, yaw0, T.stone); b.add(gable(), mat(x, y + 9, z, 0, yaw0, 0, 10, 6, 21), roof, 0.05);
          const tx = x - Math.sin(yaw0) * 12, tz = z - Math.cos(yaw0) * 12;
          box(6, 19, 6, tx, y, tz, yaw0, T.stone); b.add(CONE, mat(tx, y + 24.5, tz, 0, yaw0 + Math.PI / 4, 0, 4.4, 11, 4.4), winter ? 0xb9c3cc : 0x4d5052, 0.04);
          continue;
        }
        const w = r.range(6, 9), d = r.range(8, 14), h = r.range(4, 6.5);
        box(w, h, d, x, y, z, yaw, wall);
        if (r() < 0.82) b.add(gable(), mat(x, y + h, z, 0, yaw, 0, w * 1.08, w * 0.62, d * 1.04), roof, 0.06);
        if (r() < 0.5) box(0.9, 3, 0.9, x + w * 0.2, y + h + w * 0.2, z, yaw, T.brick);
      }
    }
    if (b.vertexCount) this.add(b.build(), this.mat);
  }
  // ---------- Леса ----------
  woods() {
    const r = rng(this.world.noise.seed + 9), n = this.world.noise, theme = this.theme, T = this.T, half = this.q > 0 ? 1 : 0.5;
    const plan = {
      autumn: { count: 620, thr: 0.1, fir: 0.12, h: [7, 13] }, forest: { count: 1150, thr: -0.3, fir: 0.5, h: [9, 16] },
      winter: { count: 950, thr: -0.12, fir: 1, h: [9, 17] }, desert: { count: 130, thr: 0.22, fir: 0, h: [1.6, 3.4] },
    }[theme] || { count: 500, thr: 0, fir: 0.3, h: [8, 13] };
    const geos = [firGeo(), crownGeo(11), crownGeo(23)], bins = {}, m = new THREE.Matrix4(), q = new THREE.Quaternion(), p = new THREE.Vector3(), s = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0), c = new THREE.Color();
    for (let i = 0, tries = 0; i < plan.count * half && tries < plan.count * 14; tries++) {
      const x = r.range(-420, 420), z = r.range(-420, 420), e = edge(x, z);
      if (e < 128 || r() < smoothstep(170, 320, e) * 0.6) continue; // ближе стоят настоящие деревья
      // Опушки: у края поля ещё и ряды деревьев вдоль меж
      if (n.fbm(x * 0.013 + 40, z * 0.013 - 11, 2) < plan.thr && r() > 0.05) continue;
      if (this.sites.some(([a, b]) => Math.hypot(a - x, b - z) < 34) || this.slope(x, z) > (theme === 'winter' ? 0.95 : 0.7)) continue;
      if (theme === 'winter' && this.height(x, z) > 48) continue; // выше границы леса — голые вершины
      const fir = r() < plan.fir, h = r.range(...plan.h), slim = !fir && theme === 'autumn' && r() < 0.3, w = fir ? h * r.range(0.85, 1.15) : h * (slim ? 0.34 : r.range(0.75, 1.05));
      q.setFromAxisAngle(up, r() * TAU);
      m.compose(p.set(x, this.height(x, z) - 0.4 - h * (fir ? 0.05 : 0.1), z), q, s.set(w, h * (slim ? 1.15 : 1), w));
      c.setHex(T.leaves[Math.floor(r() * T.leaves.length)]).multiplyScalar(r.range(0.7, 1.05));
      if (fir) { c.r *= 0.72; c.g *= 0.86; c.b *= 0.8; }
      if (theme === 'winter') c.lerp(WHITE, r.range(0.05, 0.3));
      const key = (fir ? 0 : 1 + (i & 1)) + '_' + (Math.abs(x) > Math.abs(z) ? (x > 0 ? 0 : 1) : z > 0 ? 2 : 3);
      (bins[key] ||= []).push([m.clone(), c.clone()]);
      i++;
    }
    for (const [key, list] of Object.entries(bins)) {
      const im = new THREE.InstancedMesh(geos[+key[0]], this.mat, list.length);
      list.forEach(([a, b], i) => { im.setMatrixAt(i, a); im.setColorAt(i, b); });
      im.computeBoundingSphere();
      im.name = 'horizon:woods'; im.matrixAutoUpdate = false;
      this.group.add(im);
    }
  }
  // ---------- Дым пожаров и зарницы ----------
  air(gfx) {
    const r = rng(this.world.noise.seed + 21), g = new THREE.InstancedBufferGeometry(), base = [], form = [], T = this.T, C = (h) => new THREE.Color(h);
    const plane = new THREE.PlaneGeometry(1, 1, 1, 6);
    g.index = plane.index; g.setAttribute('position', plane.attributes.position); g.setAttribute('uv', plane.attributes.uv);
    const smoke = { autumn: 6, winter: 4, forest: 3, desert: 4 }[this.theme] ?? 4;
    for (let i = 0; i < smoke; i++) {
      const s = this.sites[i];
      let x, z;
      if (s && i < 3) [x, z] = [s[0] + r.range(-20, 20), s[1] + r.range(-20, 20)];
      else { const a = (i + r()) / smoke * TAU, R = r.range(300, 430); x = Math.cos(a) * R; z = Math.sin(a) * R; }
      const h = r.range(95, 170);
      base.push(x, this.height(x, z) - 4, z, 0); form.push(h * r.range(0.62, 0.85), h, r() * 7, r.range(0.5, 0.82));
    }
    for (let i = 0; i < FLASHES; i++) {
      const a = (i + r.range(0.2, 0.8)) / FLASHES * TAU, R = r.range(360, 440), x = Math.cos(a) * R, z = Math.sin(a) * R;
      base.push(x, this.height(x, z) + 6, z, 1 + i); form.push(r.range(190, 280), r.range(80, 120), 0, 1);
    }
    g.setAttribute('aBase', new THREE.InstancedBufferAttribute(new Float32Array(base), 4)); g.setAttribute('aForm', new THREE.InstancedBufferAttribute(new Float32Array(form), 4));
    g.instanceCount = base.length / 4;
    const w = T.wind ?? 1, U = THREE.UniformsUtils.merge([THREE.UniformsLib.fog, {
      uTime: { value: 0 }, uLean: { value: new THREE.Vector2(0.34 * w, 0.2 * w) }, uFlash: { value: new Array(FLASHES).fill(0) }, uNoise: { value: null },
      uDark: { value: C(this.theme === 'desert' ? 0x4d4136 : 0x34332f).multiplyScalar(T.lum ?? 1).lerp(C(T.fog), 0.12) }, uLight: { value: C(T.fog).lerp(C(T.sun), 0.12).multiplyScalar(0.86) },
    }]);
    U.uNoise.value = gfx.noise;
    const mt = new THREE.ShaderMaterial({ uniforms: U, vertexShader: SMOKE_VS, fragmentShader: SMOKE_FS, fog: true, transparent: true, depthWrite: false, premultipliedAlpha: true, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor });
    this.U = U;
    const mesh = this.add(g, mt);
    mesh.frustumCulled = false; mesh.renderOrder = -1; // раньше частиц боя
  }
  // Залп где-то за холмами: одна-три вспышки подряд. k — точка на горизонте
  salvo(k = Math.floor(Math.random() * FLASHES)) {
    const n = 1 + Math.floor(Math.random() * 3);
    for (let i = 0, t = 0; i < n; i++) { this.bursts.push([k, t, 0.6 + Math.random() * 0.5]); t += 0.1 + Math.random() * 0.22; }
  }
  update(t, dt) {
    if (!this.U) return;
    this.U.uTime.value = t;
    if ((this.t -= dt) <= 0) { this.t = 1.4 + Math.random() * 4; this.salvo(); }
    const F = this.U.uFlash.value;
    F.fill(0);
    for (let i = this.bursts.length - 1; i >= 0; i--) {
      const b = this.bursts[i];
      b[1] -= dt;
      if (b[1] > 0) continue;
      const v = b[2] * Math.exp(b[1] * 8);
      if (v < 0.01) this.bursts.splice(i, 1); else F[b[0]] = Math.min(1.3, F[b[0]] + v);
    }
  }
}
const WHITE = new THREE.Color(0xffffff);
const BOX = new THREE.BoxGeometry(1, 1, 1), CYL = new THREE.CylinderGeometry(1, 1, 1, 8), CONE = new THREE.ConeGeometry(1, 1, 4), DOME = new THREE.SphereGeometry(1, 8, 4, 0, TAU, 0, Math.PI / 2);
