// Частицы: клубы дыма и пыли, объёмно освещённые солнцем, огонь, остывающий в дым, брызги земли, искры.
// Всё рисуется одним вызовом: карточки упорядочены от дальних к ближним, огонь и дым смешиваются в одном слое
import * as THREE from './three.module.min.js';
import { clamp, lerp, smoothstep, rng, Noise2D, TAU } from './util.js';

// Виды спрайтов в атласе 4×2: три клуба, пыль, пламя, брызги комьев, след летящего кома, светящаяся точка
export const PUFF = 0, WISP = 3, FLAME = 4, SPRAY = 5, STREAK = 6, DOT = 7;
// Проявление и угасание по видам: чем больше первое число, тем резче появление; второе — степень спада
const FADE_IN = [9, 9, 9, 6, 14, 40, 60, 60], FADE_POW = [1.7, 1.7, 1.7, 1, 1.3, 2.2, 1.8, 1.5];

let ATLAS = null;
// Каналы: нормаль (x, y), яркость узора, плотность
function atlas(S) {
  if (ATLAS && ATLAS.S === S) return ATLAS.tex;
  const W = S * 4, H = S * 2, D = new Uint8Array(W * H * 4), hgt = new Float32Array(S * S), lum = new Float32Array(S * S), den = new Float32Array(S * S);
  const each = (f) => { for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) f((x + 0.5) / S * 2 - 1, (y + 0.5) / S * 2 - 1, y * S + x); };
  const put = (cell, bump) => {
    const cx = (cell % 4) * S, cy = Math.floor(cell / 4) * S;
    bump *= S / 128;
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      const k = y * S + x, l = hgt[k - (x > 0 ? 1 : 0)], r = hgt[k + (x < S - 1 ? 1 : 0)], u = hgt[y > 0 ? k - S : k], d = hgt[y < S - 1 ? k + S : k];
      const nx = (l - r) * bump, ny = (u - d) * bump, q = Math.hypot(nx, ny, 1);
      // Край спрайта прозрачен всегда: соседние ячейки не просвечивают
      const edge = Math.min(x, y, S - 1 - x, S - 1 - y), o = ((cy + y) * W + cx + x) * 4;
      D[o] = 127.5 + nx / q * 127; D[o + 1] = 127.5 + ny / q * 127; D[o + 2] = clamp(lum[k], 0, 1) * 255; D[o + 3] = clamp(den[k], 0, 1) * 255 * clamp(edge / 5, 0, 1);
    }
  };
  const blur = (m) => {
    for (const st of [1, S]) {
      den.set(hgt);
      for (let i = m * S; i < S * S - m * S; i++) { let a = 0; for (let j = -m; j <= m; j++) a += den[i + j * st]; hgt[i] = a / (2 * m + 1); }
    }
  };
  // Набор выпуклостей: каждая — кусочек шара. rough — насколько рваный у неё край
  const balls = (list, n, rough) => {
    hgt.fill(0);
    for (const [bx, by, R, z, v] of list) {
      const m = R * (1 + rough), x0 = Math.max(0, Math.floor((bx - m + 1) / 2 * S)), x1 = Math.min(S - 1, Math.ceil((bx + m + 1) / 2 * S)), y0 = Math.max(0, Math.floor((by - m + 1) / 2 * S)), y1 = Math.min(S - 1, Math.ceil((by + m + 1) / 2 * S));
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
        const px = (x + 0.5) / S * 2 - 1, py = (y + 0.5) / S * 2 - 1, k = y * S + x, w = 1 + n.get(px * 0.62 / R + bx * 31, py * 0.62 / R) * rough;
        const q = 1 - ((px - bx) ** 2 + (py - by) ** 2) / (R * R * w * w);
        if (q <= 0) continue;
        const h = Math.sqrt(q) * R + z * Math.min(1, q * 2.5);
        if (h > hgt[k]) { hgt[k] = h; if (v !== undefined) { lum[k] = v; den[k] = Math.max(den[k], smoothstep(0, 0.5, q)); } }
      }
    }
  };
  // Клубы дыма: выпуклости разного размера, искажённые шумом; к краю плотность падает плавно и рвано
  for (let v = 0; v < 3; v++) {
    const r = rng(301 + v * 17), n = new Noise2D(40 + v), list = [];
    for (let i = 0; i < 120; i++) { const a = r() * TAU, d = Math.sqrt(r()) * 0.7; list.push([Math.cos(a) * d, Math.sin(a) * d * 0.94, r.range(0.07, 0.24) * (1.1 - d * 0.6), (1 - d) * 0.3 * r.range(0.5, 1.2)]); }
    balls(list, n, 0.75);
    // Выпуклости чуть размываем: между клубами не должно быть чётких контуров
    blur(3);
    each((px, py, k) => {
      const w = n.fbm(px * 2.6 + 9, py * 2.6, 5), h = hgt[k], rad = Math.hypot(px, py) + w * 0.24;
      hgt[k] = h * 0.75 + w * 0.13;
      den[k] = clamp((smoothstep(-0.02, 0.22, h) * 0.35 + 0.62 + w * 0.5) * smoothstep(0.98, 0.26, rad), 0, 1);
      lum[k] = 0.4 + h * 0.5 + w * 0.6;
    });
    put(PUFF + v, 4.2);
  }
  // Пыль: рыхлая дымка с рваным краем
  {
    const n = new Noise2D(77);
    each((px, py, k) => { const w = n.fbm(px * 2.6, py * 2.6, 4) * 0.5 + 0.5, f = Math.max(0, 1 - Math.hypot(px, py)); hgt[k] = f * 0.4 + w * 0.3; den[k] = f * f * (0.35 + w * 1.5) * 1.25; lum[k] = 0.3 + w * 0.6; });
    put(WISP, 4);
  }
  // Пламя: языки с прорехами, вытянутые вверх
  {
    const n = new Noise2D(131);
    each((px, py, k) => {
      const wx = n.fbm(px * 1.6 + 3, py * 1.1 + 8, 3) * 0.35, w = 1 - Math.abs(n.fbm((px + wx) * 2.7 + 5, py * 1.5, 4)) * 2.3, f = Math.max(0, 1 - Math.hypot(px + wx * 0.5, py * 0.92));
      hgt[k] = f * 0.5 + w * 0.2; den[k] = smoothstep(0.1, 0.55, f * (0.4 + w * 1.05)); lum[k] = clamp(f * 0.7 + w * 0.5 - 0.2, 0, 1);
    });
    put(FLAME, 5);
  }
  // Брызги: комки земли неправильной формы, чем дальше от середины — тем мельче
  {
    const r = rng(911), n = new Noise2D(19), list = [];
    for (let i = 0; i < 190; i++) { const a = r() * TAU, d = Math.pow(r(), 0.8) * 0.9, big = r() < 0.16 ? r.range(0.012, 0.04) * (1.2 - d) : 0; list.push([Math.cos(a) * d, Math.sin(a) * d, r.range(0.007, 0.019) + big, 0, r.range(0.2, 0.85)]); }
    den.fill(0); lum.fill(0.4); balls(list, n, 0.9);
    each((px, py, k) => { const f = Math.max(0, 1 - Math.hypot(px, py) * 1.25), w = n.fbm(px * 3, py * 3, 3) * 0.5 + 0.5; if (den[k] < 0.5) { const h = f * f * w * 0.75; if (h > den[k]) { den[k] = h; lum[k] = 0.4; } } }); // мелочь сливается в пыль
    put(SPRAY, 12);
  }
  // След: вытянут вдоль x, впереди плотный ком, сзади тает
  {
    const n = new Noise2D(57);
    each((px, py, k) => {
      const u = px * 0.5 + 0.5, w = n.fbm(u * 7, py * 5, 3) * 0.5 + 0.5, wd = 0.12 + 0.5 * Math.pow(u, 1.4) * (1 - smoothstep(0.9, 1, u));
      hgt[k] = Math.max(0, wd - Math.abs(py)); den[k] = smoothstep(1, 0.2, Math.abs(py) / wd + (w - 0.5) * 1.3) * Math.pow(u, 0.8) * smoothstep(1, 0.94, u); lum[k] = 0.3 + w * 0.6;
    });
    put(STREAK, 3);
  }
  // Точка: искры, вспышки, ракеты
  each((px, py, k) => { const d = Math.max(0, 1 - Math.hypot(px, py)); hgt[k] = d; den[k] = d * d * (0.5 + 0.5 * d) + smoothstep(0.7, 0.95, d) * 0.4; lum[k] = 1; });
  put(DOT, 0);
  if (ATLAS) ATLAS.tex.dispose();
  const tex = new THREE.DataTexture(D, W, H, THREE.RGBAFormat);
  tex.minFilter = THREE.LinearMipmapLinearFilter; tex.magFilter = THREE.LinearFilter; tex.generateMipmaps = true; tex.anisotropy = 1; tex.needsUpdate = true;
  ATLAS = { S, tex };
  return tex;
}
// Слой эффектов рисуется после тумана, и буфера глубины там нет: заслонённое отбрасываем по глубине сцены
export const SCENE_DEPTH = { value: null };
export function occlude(mat) {
  mat.onBeforeCompile = (sh) => {
    if (!SCENE_DEPTH.value) return;
    sh.uniforms.tDepth = SCENE_DEPTH;
    sh.fragmentShader = 'uniform sampler2D tDepth;\n' + sh.fragmentShader.replace('void main() {', 'void main() {\n  if (gl_FragCoord.z > texture2D(tDepth, gl_FragCoord.xy / vec2(textureSize(tDepth, 0))).x) discard;');
  };
  mat.customProgramCacheKey = () => (SCENE_DEPTH.value ? 'over' : 'in');
  return mat;
}

const VS = `
attribute vec4 iPos; attribute vec4 iCol; attribute vec4 iMisc; attribute vec4 iVel;
uniform vec3 uSun;
varying vec4 vColor; varying vec4 vMap; varying vec4 vRot; varying vec3 vSunV; varying float vZ; varying float vAge;
#ifdef SOFT
uniform vec3 uAir; uniform vec3 uAirCol; uniform vec3 uAirSun; varying vec4 vAir;
#endif
#include <fog_pars_vertex>
void main() {
  vColor = iCol;
  vec2 q = position.xy, h = vec2(1.0);
  float a = iMisc.x;
  vec4 mvPosition = viewMatrix * vec4(iPos.xyz, 1.0);
  if (iMisc.w > 0.0) {
    // Летящий ком: спрайт вытянут вдоль скорости
    vec3 v = mat3(viewMatrix) * iVel.xyz; float l = length(v.xy);
    a = l > 1e-5 ? atan(v.y, v.x) : 0.0; h = vec2(max(0.25, l / max(length(v), 1e-3)), iMisc.w);
  }
  float cs = cos(a), sn = sin(a);
  vec2 p = q * h * iPos.w;
  mvPosition.xy += vec2(p.x * cs - p.y * sn, p.x * sn + p.y * cs);
  vRot = vec4(cs, sn, iMisc.z, iPos.w);
  vMap = vec4((vec2(mod(iMisc.y, 4.0), floor(iMisc.y * 0.25)) + q + 0.5) * vec2(0.25, 0.5), q * 2.0);
  vSunV = mat3(viewMatrix) * uSun;
  vZ = mvPosition.z; vAge = iVel.w;
  #ifdef SOFT
    // Та же дымка, что и у всей сцены, но по дальности самого клуба
    vec3 rd = iPos.xyz - cameraPosition; float dist = max(length(rd), 1e-3); rd /= dist;
    float e = dist * rd.y * uAir.y, term = abs(e) < 1e-4 ? dist * uAir.y : (1.0 - exp(-e)) / rd.y, sd = max(dot(rd, uSun), 0.0);
    vAir = vec4(uAirCol + uAirSun * (pow(sd, 10.0) * 0.5 + sd * sd * 0.1), min(0.9, 1.0 - exp(-max(uAir.x / uAir.y * exp(-(cameraPosition.y - uAir.z) * uAir.y) * term, 0.0))));
  #endif
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}`;
const FS = `
varying vec4 vColor; varying vec4 vMap; varying vec4 vRot; varying vec3 vSunV; varying float vZ; varying float vAge;
uniform sampler2D map; uniform vec3 uLit; uniform vec3 uShade; uniform float uFire;
#ifdef SOFT
uniform sampler2D tDepth; uniform vec2 uClip; varying vec4 vAir;
#endif
#include <common>
#include <fog_pars_fragment>
void main() {
  vec4 t = texture2D(map, vMap.xy);
  // Старея, клуб не бледнеет ровным кругом, а рвётся и рассеивается с краёв
  float a = vColor.a * (vAge > 0.0 ? smoothstep(vAge * 0.5, vAge * 0.5 + 0.55, t.a) : t.a), heat = vRot.z;
  if (a < 0.004) discard;
  #ifdef SOFT
    // Там, где клуб касается земли и стен, он тает, а не режется ровной линией
    float d = texture2D(tDepth, gl_FragCoord.xy / vec2(textureSize(tDepth, 0))).x;
    float sz = uClip.x * uClip.y / ((uClip.y - uClip.x) * d - uClip.y);
    a *= clamp((vZ - sz) / (0.06 + vRot.w * 0.28), 0.0, 1.0) * smoothstep(0.15, 0.15 + min(1.2, vRot.w * 0.5), -vZ);
  #else
    a *= smoothstep(0.15, 0.15 + min(1.2, vRot.w * 0.5), -vZ);
  #endif
  if (heat < -0.5) {
    // Светящаяся точка своего цвета
    gl_FragColor = vec4(vColor.rgb * uFire, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    gl_FragColor = vec4(gl_FragColor.rgb * a, 0.0);
    return;
  }
  vec2 m = t.rg * 2.0 - 1.0; m = vec2(m.x * vRot.x - m.y * vRot.y, m.x * vRot.y + m.y * vRot.x);
  vec3 n = vec3(m, sqrt(max(0.04, 1.0 - dot(m, m))));
  float l = dot(n, vSunV) * 0.5 + 0.5;
  // Просвет: против солнца тонкие края светлее
  float back = pow(max(-vSunV.z, 0.0), 2.0) * smoothstep(0.35, 0.95, length(vMap.zw)) * 0.5;
  vec3 c = vColor.rgb * mix(uShade, uLit, clamp(l * l * 1.1 + back, 0.0, 1.0)) * mix(0.78, 1.18, t.b);
  float al = a;
  if (heat > 0.01) {
    float k = heat * (0.3 + 1.1 * t.b);
    vec3 f = mix(vec3(0.62, 0.1, 0.01), vec3(1.0, 0.36, 0.05), smoothstep(0.2, 0.55, k));
    f = mix(f, vec3(1.0, 0.8, 0.42), smoothstep(0.55, 1.15, k));
    float em = smoothstep(0.12, 0.5, k);
    c = mix(c, f * uFire * (0.2 + k), em); al = a * (1.0 - smoothstep(0.55, 1.0, k) * 0.65);
  }
  gl_FragColor = vec4(c, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #include <fog_fragment>
  #ifdef SOFT
    gl_FragColor.rgb = mix(gl_FragColor.rgb, vAir.rgb, vAir.a);
  #endif
  gl_FragColor = vec4(gl_FragColor.rgb * a, al);
}`;

const STRIDE = 16, NB = 96;
export class Particles {
  constructor(cap, theme, fine) {
    this.cap = cap;
    const f = () => new Float32Array(cap);
    this.pos = new Float32Array(cap * 3); this.vel = new Float32Array(cap * 3); this.rgb = new Float32Array(cap * 3);
    this.life = f(); this.max = f(); this.s0 = f(); this.grow = f(); this.a0 = f(); this.grav = f(); this.drag = f();
    this.kind = new Uint8Array(cap); this.heat = f(); this.cool = f(); this.rot = f(); this.spin = f(); this.stretch = f(); this.drift = f();
    this.ptr = 0; this.top = 0; this.active = 0;
    this.wind = new THREE.Vector2(0.5, 0.3);
    this.out = new Float32Array(cap * STRIDE);
    this.bin = new Uint8Array(cap); this.count = new Uint16Array(NB + 1);
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0], 3)); g.setIndex([0, 1, 2, 0, 2, 3]);
    const b = (this.buf = new THREE.InstancedInterleavedBuffer(this.out, STRIDE, 1).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('iPos', new THREE.InterleavedBufferAttribute(b, 4, 0)); g.setAttribute('iCol', new THREE.InterleavedBufferAttribute(b, 4, 4));
    g.setAttribute('iMisc', new THREE.InterleavedBufferAttribute(b, 4, 8)); g.setAttribute('iVel', new THREE.InterleavedBufferAttribute(b, 4, 12));
    g.instanceCount = 0;
    const U = THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { map: { value: null }, uSun: { value: new THREE.Vector3(0, 1, 0) }, uLit: { value: new THREE.Vector3() }, uShade: { value: new THREE.Vector3() }, uFire: { value: 2.3 }, uClip: { value: new THREE.Vector2(0.1, 700) }, uAir: { value: new THREE.Vector3(0, 0.09, 0) }, uAirCol: { value: new THREE.Color() }, uAirSun: { value: new THREE.Color() } }]);
    U.map.value = atlas(fine ? 256 : 128); U.tDepth = SCENE_DEPTH;
    this.mat = new THREE.ShaderMaterial({ uniforms: U, vertexShader: VS, fragmentShader: FS, fog: true, transparent: true, depthWrite: false, premultipliedAlpha: true, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor });
    this.mesh = new THREE.Mesh(g, this.mat);
    this.mesh.frustumCulled = false; this.mesh.renderOrder = 2; this.mesh.name = 'particles';
    // Свет карты: сторона к солнцу тёплая, тень — цвета неба
    const sun = new THREE.Color(theme.sun), sky = new THREE.Color(theme.hemiSky), W = new THREE.Color(0xffffff);
    U.uSun.value.set(...theme.sunDir).normalize();
    this.lum = theme.lum ?? 1; U.uFire.value *= theme.fire ?? 1; // ночью выдержка длиннее, и пламя выгорало бы в белое
    this.lit = W.clone().lerp(sun, 0.7).multiplyScalar(1.5); this.shade = W.clone().lerp(sky, 0.8).multiplyScalar(0.56);
    this.sunlight(1);
  }
  // k — сила солнца: в бурю клубы плоские и серые
  sunlight(k) {
    const U = this.mat.uniforms, L = this.lit, S = this.shade;
    U.uLit.value.set(lerp(0.95, L.r, k), lerp(0.95, L.g, k), lerp(0.95, L.b, k)); U.uShade.value.set(lerp(0.72, S.r, k), lerp(0.72, S.g, k), lerp(0.74, S.b, k));
    U.uLit.value.multiplyScalar(this.lum); U.uShade.value.multiplyScalar(this.lum);
  }
  // Мягкие края у земли и стен: нужна глубина сцены, она есть только в режимах с пост-обработкой
  soft(on, cam) {
    this.mat.uniforms.uClip.value.set(cam.near, cam.far);
    if (on !== !!this.mat.defines.SOFT) { if (on) this.mat.defines.SOFT = 1; else delete this.mat.defines.SOFT; this.mat.needsUpdate = true; }
  }
  // heat: 0 — нет, больше нуля — жар (остывает со скоростью cool), −1 — светится своим цветом. stretch — толщина следа
  spawn(kind, x, y, z, vx, vy, vz, size, grow, life, color, alpha, grav = 0, drag = 0, heat = 0, cool = 1, stretch = 0) {
    const i = this.ptr, j = i * 3;
    this.ptr = (this.ptr + 1) % this.cap;
    if (i >= this.top) this.top = i + 1;
    this.pos[j] = x; this.pos[j + 1] = y; this.pos[j + 2] = z; this.vel[j] = vx; this.vel[j + 1] = vy; this.vel[j + 2] = vz;
    this.rgb[j] = color.r; this.rgb[j + 1] = color.g; this.rgb[j + 2] = color.b;
    this.life[i] = this.max[i] = life; this.s0[i] = size; this.grow[i] = grow; this.a0[i] = alpha; this.grav[i] = grav; this.drag[i] = drag;
    this.kind[i] = kind === PUFF ? Math.floor(Math.random() * 3) : kind; this.heat[i] = heat; this.cool[i] = cool; this.stretch[i] = stretch;
    this.rot[i] = kind === FLAME ? (Math.random() - 0.5) * 0.9 : Math.random() * TAU; this.spin[i] = kind <= WISP ? (Math.random() - 0.5) * 0.7 : kind === SPRAY ? (Math.random() - 0.5) * 1.6 : 0;
    this.drift[i] = kind <= WISP && grav <= 0 ? 0.35 : 0;
    return i;
  }
  update(dt, cam) {
    const P = this.pos, V = this.vel, L = this.life, bin = this.bin, cnt = this.count, cx = cam.x, cy = cam.y, cz = cam.z, wx = this.wind.x, wz = this.wind.y;
    cnt.fill(0);
    let n = 0, last = 0;
    for (let i = 0; i < this.top; i++) {
      if (L[i] <= 0) continue;
      if ((L[i] -= dt) <= 0) continue;
      const j = i * 3, dr = Math.max(0, 1 - this.drag[i] * dt), w = this.drift[i] * dt;
      V[j] = V[j] * dr + (wx - V[j]) * w; V[j + 2] = V[j + 2] * dr + (wz - V[j + 2]) * w; V[j + 1] = V[j + 1] * dr - this.grav[i] * dt;
      P[j] += V[j] * dt; P[j + 1] += V[j + 1] * dt; P[j + 2] += V[j + 2] * dt;
      // Корзина по расстоянию: дальние рисуются первыми. Точного порядка внутри метра не нужно
      const dx = P[j] - cx, dy = P[j + 1] - cy, dz = P[j + 2] - cz, d = Math.sqrt(dx * dx + dy * dy + dz * dz), b = NB - 1 - Math.min(NB - 1, d < 40 ? d * 1.5 : 60 + (d - 40) * 0.4) | 0;
      bin[i] = b; cnt[b + 1]++; n++; last = i + 1;
    }
    this.top = last; this.active = n;
    if (!last) this.ptr = 0;
    for (let b = 0; b < NB; b++) cnt[b + 1] += cnt[b];
    const O = this.out;
    for (let i = 0; i < last; i++) {
      if (L[i] <= 0) continue;
      const o = cnt[bin[i]]++ * STRIDE, j = i * 3, t = 1 - L[i] / this.max[i], k = this.kind[i], h = this.heat[i];
      O[o] = P[j]; O[o + 1] = P[j + 1]; O[o + 2] = P[j + 2]; O[o + 3] = this.s0[i] * (1 + this.grow[i] * t * (2 - t));
      O[o + 4] = this.rgb[j]; O[o + 5] = this.rgb[j + 1]; O[o + 6] = this.rgb[j + 2]; O[o + 7] = this.a0[i] * Math.min(1, t * FADE_IN[k]) * (1 - Math.pow(t, FADE_POW[k]));
      O[o + 8] = this.rot[i] + this.spin[i] * t * this.max[i]; O[o + 9] = k; O[o + 10] = h > 0 ? h * Math.max(0, 1 - t * this.cool[i]) : h; O[o + 11] = this.stretch[i];
      O[o + 12] = V[j]; O[o + 13] = V[j + 1]; O[o + 14] = V[j + 2]; O[o + 15] = k < WISP ? t : 0;
    }
    this.mesh.geometry.instanceCount = n;
    this.mesh.visible = n > 0;
    if (n) { this.buf.clearUpdateRanges(); this.buf.addUpdateRange(0, n * STRIDE); this.buf.needsUpdate = true; }
  }
}
