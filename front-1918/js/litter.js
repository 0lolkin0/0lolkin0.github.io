// Мелочи под ногами рядом с камерой: камни, галька, ветки и находки в духе карты — гильзы и банки в поле, грибы
// и шишки в лесу, черепки в пустыне. Как и трава, засеваются квадратами вокруг игрока и плавно вырастают издалека
import * as THREE from './three.module.min.js';
import { rng, clamp, smoothstep, TAU } from './util.js';
import { CLOUD_PARS, CLOUD_APPLY } from './gfx.js';

export const LITTER_LEVELS = [null, { r: 13, d: 0.7 }, { r: 21, d: 1 }, { r: 29, d: 1.15 }, { r: 38, d: 1.25 }];
const CS = 8, C = (h) => new THREE.Color(h);

// Сборка маленькой модели из кусков: вершины, цвет, затемнение снизу (касание земли)
class Bits {
  constructor() { this.p = []; this.n = []; this.c = []; this.i = []; }
  geo(g, m, color, dark = 0.55, h = 0.1) {
    g = g.clone().applyMatrix4(m);
    const b = this.p.length / 3, P = g.attributes.position, N = g.attributes.normal, c = C(color), ix = g.index ? g.index.array : [...Array(P.count).keys()];
    for (let i = 0; i < P.count; i++) {
      this.p.push(P.getX(i), P.getY(i), P.getZ(i)); this.n.push(N.getX(i), N.getY(i), N.getZ(i));
      const k = dark + (1 - dark) * smoothstep(-0.01, h, P.getY(i));
      this.c.push(c.r * k, c.g * k, c.b * k);
    }
    for (const q of ix) this.i.push(b + q);
    return this;
  }
  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
    g.setIndex(this.i);
    return g;
  }
}
const E = new THREE.Euler(0, 0, 0, 'YXZ'), Q = new THREE.Quaternion(), V = new THREE.Vector3(), S = new THREE.Vector3();
const at = (x, y, z, rx = 0, ry = 0, rz = 0, sx = 1, sy = sx, sz = sx) => new THREE.Matrix4().compose(V.set(x, y, z), Q.setFromEuler(E.set(rx, ry, rz)), S.set(sx, sy, sz));

// Камень: сплюснутый многогранник со сколами; нижняя часть в земле и не рисуется
function stone(r, detail, flat) {
  const g = new THREE.IcosahedronGeometry(1, detail), P = g.attributes.position, seen = new Map(), cut = [];
  for (let i = 0; i < 4; i++) cut.push([new THREE.Vector3(r() - 0.5, r() * 0.8 - 0.1, r() - 0.5).normalize(), r.range(0.62, 0.86)]);
  for (let i = 0; i < P.count; i++) {
    V.fromBufferAttribute(P, i);
    const k = V.toArray().map((v) => v.toFixed(3)).join();
    if (!seen.has(k)) seen.set(k, r.range(0.86, 1.1));
    V.multiplyScalar(seen.get(k));
    for (const [n, d] of cut) { const o = V.dot(n) - d; if (o > 0) V.addScaledVector(n, -o); } // плоские сколы
    P.setXYZ(i, V.x, V.y * flat, V.z);
  }
  const keep = [];
  for (let i = 0; i < P.count; i += 3) if (Math.max(P.getY(i), P.getY(i + 1), P.getY(i + 2)) > -0.22 * flat) for (let k = 0; k < 9; k++) keep.push(P.array[i * 3 + k]);
  const o = new THREE.BufferGeometry(); o.setAttribute('position', new THREE.Float32BufferAttribute(keep, 3)); o.computeVertexNormals();
  // Нормали — между гранью и округлой формой: сколы читаются, но камень не похож на огранку
  const N = o.attributes.normal, K = o.attributes.position, sum = new Map(), id = (i) => K.getX(i).toFixed(3) + K.getY(i).toFixed(3) + K.getZ(i).toFixed(3);
  for (let i = 0; i < N.count; i++) { const k = id(i), s = sum.get(k) || sum.set(k, new THREE.Vector3()).get(k); s.x += N.getX(i); s.y += N.getY(i); s.z += N.getZ(i); }
  for (let i = 0; i < N.count; i++) { V.copy(sum.get(id(i))).normalize().multiplyScalar(1.5); V.x += N.getX(i); V.y += N.getY(i) + 0.55; V.z += N.getZ(i); V.normalize(); N.setXYZ(i, V.x, V.y, V.z); }
  return o;
}
function twig(r, pts, R, seg = 4) {
  const cv = new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(...p))), g = new THREE.TubeGeometry(cv, pts.length + 1, R, seg, false), P = g.attributes.position;
  // К концу ветка тоньше
  for (let i = 0; i < P.count; i++) { const t = Math.floor(i / (seg + 1)) / (pts.length + 1); cv.getPoint(t, V); P.setXYZ(i, V.x + (P.getX(i) - V.x) * (1 - t * 0.75), V.y + (P.getY(i) - V.y) * (1 - t * 0.75), V.z + (P.getZ(i) - V.z) * (1 - t * 0.75)); }
  return g;
}
const MODELS = {
  stone: (T) => new Bits().geo(stone(rng(5), 1, 0.62), at(0, 0.02, 0), T.pebble, 0.62, 0.3).build(),
  pebbles: (T) => {
    const r = rng(9), b = new Bits();
    for (let i = 0; i < 6; i++) { const a = r() * TAU, d = r() * 0.8 + 0.15, s = r.range(0.1, 0.24); b.geo(stone(r, 0, 0.66), at(Math.cos(a) * d, 0.02, Math.sin(a) * d, 0, r() * TAU, 0, s, s, s * r.range(0.7, 1)), T.pebble, 0.62, s * 0.5); }
    return b.build();
  },
  twigs: () => {
    const r = rng(12), b = new Bits(), I = at(0, 0, 0);
    b.geo(twig(r, [[-0.5, 0.012, 0.02], [-0.18, 0.03, -0.03], [0.14, 0.022, 0.02], [0.52, 0.05, -0.05]], 0.017, 5), I, 0x6a5642, 0.5, 0.05);
    b.geo(twig(r, [[-0.05, 0.025, -0.01], [0.12, 0.05, 0.12], [0.3, 0.045, 0.2]], 0.01), I, 0x6a5642, 0.6, 0.05);
    b.geo(twig(r, [[0.2, 0.03, 0.0], [0.3, 0.07, -0.12], [0.44, 0.06, -0.2]], 0.008), I, 0x74604a, 0.6, 0.05);
    b.geo(twig(r, [[-0.32, 0.01, 0.34], [0, 0.02, 0.28], [0.3, 0.012, 0.36]], 0.01), I, 0x5e4c3a, 0.6, 0.04);
    return b.build();
  },
  // Поле и зима: россыпь гильз с обоймой, мятая банка и осколок снаряда
  brass: () => {
    const r = rng(31), b = new Bits(), cs = new THREE.CylinderGeometry(0.006, 0.0066, 0.056, 6), nk = new THREE.CylinderGeometry(0.0043, 0.0055, 0.012, 6);
    for (let i = 0; i < 11; i++) { const a = r() * TAU, d = Math.sqrt(r()) * 0.42, y = r() * TAU, x = Math.cos(a) * d, z = Math.sin(a) * d; b.geo(cs, at(x, 0.008, z, Math.PI / 2, y, 0, 1.25), i % 4 ? 0x8f7038 : 0x6b5a34, 0.75, 0.012).geo(nk, at(x + Math.sin(y) * 0.043, 0.008, z + Math.cos(y) * 0.043, Math.PI / 2, y, 0, 1.25), 0x7c6434, 0.75, 0.012); }
    b.geo(new THREE.BoxGeometry(0.075, 0.007, 0.014), at(0.2, 0.006, -0.16, 0, 0.7), 0x4a4a48, 0.7, 0.01);
    b.geo(new THREE.CylinderGeometry(0.04, 0.038, 0.1, 9), at(-0.24, 0.036, 0.2, Math.PI / 2, 0.9, 0, 1, 1, 0.86), 0x7c776c, 0.55, 0.06);
    const sh = stone(r, 0, 0.4); b.geo(sh, at(0.05, 0.012, 0.34, 0.2, 1, 0.1, 0.05, 0.05, 0.022), 0x3c3835, 0.7, 0.03);
    return b.build();
  },
  // Лес: семейка грибов, пара шишек и опавшие листья
  mushrooms: () => {
    const r = rng(44), b = new Bits(), leg = new THREE.CylinderGeometry(0.4, 0.62, 1, 6), cap = new THREE.SphereGeometry(1, 9, 4, 0, TAU, 0, 1.5);
    for (const [x, z, h, w, c] of [[0, 0, 0.1, 0.055, 0x8a4f26], [0.1, 0.05, 0.07, 0.04, 0x9c5f2e], [-0.05, 0.1, 0.05, 0.03, 0x8a4f26]]) { const t = (r() - 0.5) * 0.3; b.geo(leg, at(x, h * 0.5, z, t, 0, t, w * 0.62, h, w * 0.62), 0xcabfa6, 0.6, 0.06).geo(cap, at(x + t * h, h * 0.9, z, t, r() * 6, 0, w, w * 0.72, w), c, 0.7, h); }
    for (const [x, z, a] of [[0.3, -0.16, 0.4], [-0.28, -0.1, 2]]) b.geo(new THREE.IcosahedronGeometry(1, 0), at(x, 0.022, z, 0, a, 0, 0.045, 0.024, 0.024), 0x5a3f28, 0.55, 0.04);
    for (let i = 0; i < 9; i++) { const a = r() * TAU, d = 0.12 + r() * 0.42, g = new THREE.CircleGeometry(0.04, 5); b.geo(g, at(Math.cos(a) * d, 0.008 + r() * 0.012, Math.sin(a) * d, -Math.PI / 2 + (r() - 0.5) * 0.5, (r() - 0.5) * 0.5, r() * TAU, 1, 0.62, 1), [0xb8702a, 0x9a5a22, 0xc89a3a, 0x7a4a24][i % 4], 0.85, 0.02); }
    return b.build();
  },
  // Пустыня: черепки кувшина
  shards: () => {
    const r = rng(52), b = new Bits();
    for (let i = 0; i < 6; i++) { const a = r() * TAU, d = r() * 0.4, w = r.range(0.35, 0.9), g = new THREE.CylinderGeometry(0.13, 0.11, r.range(0.05, 0.12), 4, 1, true, 0, w); g.translate(0, 0, -0.12); b.geo(g, at(Math.cos(a) * d, 0.02, Math.sin(a) * d, -1.35 + (r() - 0.5) * 0.7, r() * TAU, 0), i % 3 ? 0xa3583a : 0xb8704a, 0.7, 0.03); }
    return b.build();
  },
};
const FIND = { autumn: 'brass', winter: 'brass', forest: 'mushrooms', desert: 'shards' };

export class Litter {
  constructor(scene, world, level, gfx, shadow = true) {
    const cfg = LITTER_LEVELS[level];
    this.on = !!cfg; this.world = world;
    if (!cfg) return;
    const theme = world.def.theme, T = { ...world.theme };
    T.pebble = C(T.stone).lerp(C(T.mud2 ?? T.stone), theme === 'desert' ? 0.25 : 0.55).multiplyScalar(theme === 'desert' ? 0.95 : 0.82).getHex();
    this.R = cfg.r; this.d = cfg.d; this.theme = theme;
    this.uCam = { value: new THREE.Vector3() };
    const uR = { value: cfg.r }, make = (snow, rough) => {
      const mat = new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide, roughness: rough });
      mat.envMapIntensity = 0.5; mat.defines = { CLOUDS: gfx.q >= 1 ? 1 : 0 };
      mat.onBeforeCompile = (sh) => {
        Object.assign(sh.uniforms, { uCam: this.uCam, uR, uCloud: gfx.cloud, uNoise: { value: gfx.noise }, uGrit: { value: gfx.grit }, uSnow: { value: snow } });
        sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nuniform vec3 uCam; uniform float uR; varying vec2 vSpot; varying float vUp; varying vec3 vP;')
          .replace('#include <begin_vertex>', `#include <begin_vertex>
            vec3 ip = instanceMatrix[3].xyz;
            transformed *= 1.0 - smoothstep(uR * 0.72, uR, distance(ip.xz, uCam.xz));
            vSpot = ip.xz; vUp = normalize(mat3(instanceMatrix) * normal).y; vP = mat3(instanceMatrix) * position + ip;`);
        sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec2 vSpot; varying float vUp; varying vec3 vP; uniform float uSnow; uniform sampler2D uGrit;' + CLOUD_PARS)
          // Зимой на верхних гранях лежит снег
          .replace('#include <color_fragment>', '#include <color_fragment>\n  vec2 gp = vP.xz * 1.9 + vP.y * vec2(1.3, -1.7); float gg = texture2D(uGrit, gp).r * 0.6 + texture2D(uNoise, gp * 0.6).r * 0.7; diffuseColor.rgb *= 0.45 + gg * 0.9;\n  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.62, 0.68, 0.76) * (0.75 + gg * 0.35), uSnow * 0.85 * smoothstep(0.62, 0.95, vUp + (gg - 0.65) * 0.7));')
          .replace('#include <lights_fragment_end>', CLOUD_APPLY('vSpot'));
      };
      mat.customProgramCacheKey = () => 'litter';
      return mat;
    };
    const bare = make(0, 0.62), cover = theme === 'winter' ? make(1, 0.9) : make(0, 0.9);
    this.group = new THREE.Group();
    this.kinds = ['stone', 'pebbles', 'twigs', FIND[theme] || 'brass'].map((name, i) => {
      const cap = Math.ceil(Math.PI * (cfg.r + CS) ** 2 * cfg.d * [0.22, 0.3, 0.2, 0.05][i]) + 40;
      const m = new THREE.InstancedMesh(MODELS[name](T), name === 'brass' ? bare : cover, cap);
      m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3), 3);
      m.count = 0; m.frustumCulled = false; m.receiveShadow = shadow; m.name = 'litter';
      this.group.add(m);
      return m;
    });
    scene.add(this.group);
    this.chunks = new Map(); this.cx = 1e9; this.cz = 1e9;
  }
  chunk(i, j) {
    const key = i * 1000 + j;
    let ch = this.chunks.get(key);
    if (ch) return ch;
    const w = this.world, r = rng((i * 83492791) ^ (j * 29986577) ^ 7), out = this.kinds.map(() => ({ m: [], c: [] })), M = new THREE.Matrix4(), theme = this.theme, desert = theme === 'desert', forest = theme === 'forest';
    const n = Math.round(CS * CS * 0.75 * this.d);
    for (let k = 0; k < n; k++) {
      const x = (i + r()) * CS, z = (j + r()) * CS, u = r(), v = r(), sp = r(), y = w.height(x, z), gr = w.grassAt(x, z), nz = w.noise.get(x * 0.13 + 7, z * 0.13) * 0.5 + 0.5;
      // Камни — россыпями на голой земле и склонах, ветки — где растут деревья и трава, находки — изредка
      let kind;
      if (u < 0.05) kind = 3;
      else if (u < 0.27) { if (v > (forest ? 0.9 : desert ? 0.12 : 0.18 + gr * 0.5)) continue; kind = 2; }
      else { if (v > smoothstep(0.42, 0.72, nz) * (1.1 - gr * 0.6)) continue; kind = u < 0.6 ? 0 : 1; }
      if (w.groundAt(x, z, y + 0.3) > y + 0.06 || w.puddles.some((p) => (p.x - x) ** 2 + (p.z - z) ** 2 < p.r * p.r)) continue;
      if ((kind || v > 0.35) && w.roofed(x, z, y)) continue; // в домах — только редкая крошка
      const s = kind === 0 ? 0.05 + sp * sp * sp * 0.26 : kind === 1 ? 0.14 + sp * 0.26 : kind === 2 ? 0.6 + sp * 0.9 : 0.85 + sp * 0.4;
      const gx = clamp((w.height(x + 0.3, z) - w.height(x - 0.3, z)) / 0.6, -1, 1), gz = clamp((w.height(x, z + 0.3) - w.height(x, z - 0.3)) / 0.6, -1, 1);
      M.compose(V.set(x, y - (kind === 0 ? s * 0.12 : 0.004), z), Q.setFromEuler(E.set(0, r() * TAU, 0)), S.set(s, s * (kind ? 1 : 0.8 + r() * 0.5), s));
      // Ложатся по склону
      const e = M.elements; for (const c of [0, 8]) e[c + 1] += gx * e[c] + gz * e[c + 2];
      const q = 0.72 + r() * 0.5, o = out[kind];
      o.m.push(...e); o.c.push(q, q * (0.97 + r() * 0.05), q * (0.94 + r() * 0.08));
    }
    ch = out.map((o) => [new Float32Array(o.m), new Float32Array(o.c)]);
    this.chunks.set(key, ch);
    return ch;
  }
  invalidate(x, z, r) {
    if (!this.on) return;
    for (let j = Math.floor((z - r) / CS); j <= Math.floor((z + r) / CS); j++) for (let i = Math.floor((x - r) / CS); i <= Math.floor((x + r) / CS); i++) this.chunks.delete(i * 1000 + j);
    this.cx = 1e9;
  }
  update(cam) {
    if (!this.on) return;
    this.uCam.value.copy(cam);
    const cx = Math.floor(cam.x / CS), cz = Math.floor(cam.z / CS), jump = Math.abs(cx - this.cx) + Math.abs(cz - this.cz) > 3;
    if (cx === this.cx && cz === this.cz && !this.pending) return;
    this.cx = cx; this.cz = cz; this.pending = false;
    const rr = Math.ceil(this.R / CS), cnt = this.kinds.map(() => 0);
    let left = jump ? 1e9 : 2;
    for (let dj = -rr; dj <= rr; dj++) for (let di = -rr; di <= rr; di++) {
      if (Math.hypot(di, dj) > rr + 0.8) continue;
      if (!this.chunks.has((cx + di) * 1000 + cz + dj) && Math.hypot(di, dj) > 1.5 && left-- <= 0) { this.pending = true; continue; }
      this.chunk(cx + di, cz + dj).forEach(([m, c], k) => {
        const K = this.kinds[k], take = Math.min(c.length / 3, K.instanceMatrix.count - cnt[k]);
        if (take <= 0) return;
        K.instanceMatrix.array.set(m.subarray(0, take * 16), cnt[k] * 16); K.instanceColor.array.set(c.subarray(0, take * 3), cnt[k] * 3); cnt[k] += take;
      });
    }
    this.kinds.forEach((K, k) => {
      K.count = cnt[k]; K.visible = cnt[k] > 0;
      for (const a of [K.instanceMatrix, K.instanceColor]) { a.clearUpdateRanges(); a.addUpdateRange(0, Math.max(1, cnt[k]) * a.itemSize); a.needsUpdate = true; }
    });
  }
}
