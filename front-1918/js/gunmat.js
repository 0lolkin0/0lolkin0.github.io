// Материал оружия в руках. Узор считает шейдер по координатам детали, поэтому он чёткий на любом разрешении:
// воронёная сталь с вытертыми до блеска кромками и царапинами, орех с волокнами и порами, насечка рукояти, латунь, кожа
import * as THREE from './three.module.min.js';
import { rng } from './util.js';

// Шум для деталей: R — мелкий, G — царапины, B — пятна (захватанность), A — ячейки (кожа, поры)
let TEX = null;
export function gunNoise(size = 512) {
  if (TEX) return TEX;
  const S = size, r = rng(1918), D = new Uint8Array(S * S * 4), fb = (oct0, octs, gain) => {
    const out = new Float32Array(S * S); let amp = 1, norm = 0;
    for (let o = 0; o < octs; o++) {
      const n = oct0 << o, g = new Float32Array(n * n); for (let i = 0; i < g.length; i++) g[i] = r();
      for (let y = 0; y < S; y++) { const fy = (y / S) * n, j = fy | 0, v = fy - j, sv = v * v * (3 - 2 * v), j1 = ((j + 1) % n) * n, j0 = j * n; for (let x = 0; x < S; x++) { const fx = (x / S) * n, i = fx | 0, u = fx - i, su = u * u * (3 - 2 * u), i1 = (i + 1) % n, a = g[j0 + i], b = g[j0 + i1], c = g[j1 + i], d = g[j1 + i1]; out[y * S + x] += amp * (a + (b - a) * su + (c - a) * sv + (a - b - c + d) * su * sv); } }
      norm += amp; amp *= gain;
    }
    for (let i = 0; i < out.length; i++) out[i] /= norm;
    return out;
  };
  const fine = fb(16, 5, 0.62), blot = fb(4, 4, 0.55), scr = new Float32Array(S * S);
  for (let k = 0; k < 330; k++) {
    let x = r() * S, y = r() * S; const a = r() < 0.6 ? (r() - 0.5) * 0.5 : r() * 6.28, L = 12 + r() * r() * 190, dx = Math.cos(a), dy = Math.sin(a), q = 0.15 + r() * r() * 0.85, bend = (r() - 0.5) * 0.004;
    for (let t = 0, c = dx, s = dy; t < L; t++) { const f = q * Math.min(1, t / 6, (L - t) / 10), i = ((y | 0) + S) % S * S + ((x | 0) + S) % S; scr[i] = Math.max(scr[i], f); x += c; y += s; const c2 = c - s * bend; s += c * bend; c = c2; }
  }
  const N = 34, pts = Array.from({ length: N * N }, () => [r(), r()]);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const u = (x / S) * N, v = (y / S) * N, i = u | 0, j = v | 0; let a = 9, b = 9;
    for (let q = -1; q < 2; q++) for (let p = -1; p < 2; p++) { const P = pts[((j + q + N) % N) * N + ((i + p + N) % N)], d = (i + p + P[0] - u) ** 2 + (j + q + P[1] - v) ** 2; if (d < a) { b = a; a = d; } else if (d < b) b = d; }
    const k = y * S + x, o = k * 4;
    D[o] = Math.min(255, Math.max(0, ((fine[k] - 0.5) * 1.9 + 0.5) * 255)); D[o + 1] = scr[k] * 255; D[o + 2] = Math.min(255, Math.max(0, ((blot[k] - 0.5) * 2.2 + 0.5) * 255)); D[o + 3] = Math.min(255, (Math.sqrt(b) - Math.sqrt(a)) * 330);
  }
  TEX = new THREE.DataTexture(D, S, S, THREE.RGBAFormat);
  TEX.wrapS = TEX.wrapT = THREE.RepeatWrapping; TEX.magFilter = THREE.LinearFilter; TEX.minFilter = THREE.LinearMipmapLinearFilter; TEX.generateMipmaps = true; TEX.anisotropy = 8; TEX.needsUpdate = true;
  return TEX;
}

const PARS = `
uniform sampler2D uGun; uniform float uWear; uniform vec3 uTint; uniform float uGlove; uniform vec3 uGloveC; uniform float uAOk;
varying vec3 vGP; varying vec3 vGN; varying vec4 vGM; varying vec3 vGX; varying vec3 vGY; varying vec3 vGZ;
vec4 gTri(vec3 p, vec3 w) { return texture2D(uGun, p.zy) * w.x + texture2D(uGun, p.zx) * w.y + texture2D(uGun, p.xy) * w.z; }
// Волокна дерева: a — вдоль, b — поперёк (мм)
vec3 gWood(vec3 p, float g) {
  float a = g > 0.5 ? p.y * 0.82 + p.z * 0.57 : p.z, b = g > 0.5 ? p.z * 0.82 - p.y * 0.57 + p.x * 0.7 : p.y + p.x * 0.75;
  float bend = texture2D(uGun, vec2(a, b) * 0.0021).b * 9.0;
  float ring = texture2D(uGun, vec2(a * 0.0011, (b + bend) * 0.036)).r;
  float fib = texture2D(uGun, vec2(a * 0.0052, (b + bend * 0.5) * 0.17)).r;
  float por = smoothstep(0.7, 0.92, texture2D(uGun, vec2(a * 0.017, (b + bend * 0.5) * 0.33)).r);
  return vec3(ring, fib, por);
}
float gLine(float x) { return abs(fract(x) - 0.5) * 2.0; }
// Высота рельефа в миллиметрах
float gHeight(vec3 p, vec3 w, float k) {
  if (k == 2.0 || k == 14.0) { vec3 q = gWood(p, k == 14.0 ? 1.0 : 0.0); return q.y * 0.035 - q.z * 0.045; }
  if (k == 6.0 || k == 10.0) { float s = k == 6.0 ? 0.8 : 1.05; vec2 q = vec2(p.y * 0.82 + p.z * 0.57, p.z * 0.82 - p.y * 0.57); return min(gLine(dot(q, vec2(0.5, 0.866)) * s), gLine(dot(q, vec2(0.5, -0.866)) * s)) * 0.3; }
  if (k == 9.0) { return gTri(p * 0.05, w).r * 0.05; }
  if (k == 4.0) { vec4 t = gTri(p * 0.016, w); return t.a * 0.1 + t.r * 0.04; }
  if (k == 5.0) { return (sin(p.z * 5.2) * sin((p.y + p.x) * 5.2)) * 0.05 + gTri(p * 0.012, w).r * 0.22; }
  if (k == 3.0) { vec4 t = gTri(p * 0.031, w); return t.a * 0.014 + gTri(p * 0.009, w).r * 0.08 - gTri(p * vec3(0.05, 0.05, 0.014), w).g * 0.05; }
  if (k == 12.5) { return abs(sin(p.x * 1.9) ) * abs(sin(p.z * 1.35 + step(0.0, sin(p.x * 1.9)) * 1.57)) * 0.55 + gTri(p * 0.03, w).r * 0.2; }
  if (k == 13.0) { float a = atan(p.y, p.x) * 6.0; return min(gLine(a + p.z * 0.6), gLine(a - p.z * 0.6)) * 0.25; }
  return -gTri(p * 0.021, w).g * 0.012 + gTri(p * 0.03, w).r * 0.004;
}`;

// opts.tint — множитель цвета (форма для рукавов), opts.wear — насколько вытерто
// opts.skin — кожа рук: перчатки (glove — докуда по пальцам, gloveC — цвет) и плавный переход к позе без опоры (aok)
export function gunMaterial(gfx, opts = {}) {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 1 });
  m.envMapIntensity = opts.env ?? 1.05;
  const U = (m.userData.U = { uGun: { value: gunNoise() }, uWear: { value: opts.wear ?? 1 }, uTint: { value: new THREE.Color(opts.tint ?? 0xffffff) }, uGlove: { value: opts.glove ?? 0 }, uGloveC: { value: new THREE.Color(opts.gloveC ?? 0x5a5248) }, uAOk: { value: 1 }, uCut: { value: -1e9 } });
  m.defines = { GUN_HQ: 1 };
  if (opts.skin) m.defines.SKIN = 1;
  if (opts.cut) m.defines.CUT = 1; // патроны, ушедшие вниз в окно, сплющиваются на уровне uCut и не вылезают снизу
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, U);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 aPbr; uniform float uGlove; uniform float uCut; varying vec3 vGP; varying vec3 vGN; varying vec4 vGM; varying vec3 vGX; varying vec3 vGY; varying vec3 vGZ;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvGP = position * 1000.0; vGN = normal; vGM = aPbr;\n#ifdef SKIN\n transformed += normal * 0.0017 * (1.0 - smoothstep(uGlove - 0.012, uGlove + 0.004, aPbr.w)) * step(0.01, uGlove);\n#endif\n#ifdef CUT\n transformed.y = max(transformed.y, uCut * 0.001);\n#endif\n vGX = normalize(normalMatrix * vec3(1.0, 0.0, 0.0)); vGY = normalize(normalMatrix * vec3(0.0, 1.0, 0.0)); vGZ = normalize(normalMatrix * vec3(0.0, 0.0, 1.0));');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\n' + PARS)
      .replace('#include <color_fragment>', `
        vec3 gW = pow(abs(normalize(vGN)), vec3(5.0)); gW /= dot(gW, vec3(1.0));
        float gK = floor(vGM.z * 15.0 + 0.5), gAO = vColor.a, gMet = vGM.x, gRgh = vGM.y, gE = vGM.w;
        #ifdef SKIN
        gAO = mix(0.86, gAO, uAOk);
        #endif
        vec3 gC = vColor.rgb * uTint;
        vec4 gA = gTri(vGP * 0.021, gW), gB = gTri(vGP * 0.0067 + 0.37, gW);
        float gDirt = 1.0 - smoothstep(0.35, 0.95, gAO);
        if (gK == 1.0 || gK == 9.0) {
          // Воронение: на кромках и выступах стёрто до белого металла, гладкие места захватаны
          float wear = smoothstep(0.5, 0.95, gE * 0.5 + (gA.r * 0.55 + (gB.b - 0.5) * 0.6) * (0.35 + 0.65 * gE) - gDirt * 0.5) * uWear;
          float scr = gA.g * smoothstep(0.35, 0.8, gB.r) * uWear;
          gC = mix(gC * (0.86 + 0.3 * gB.b), vec3(0.40, 0.385, 0.36), clamp(wear * 0.9 + scr * 0.32, 0.0, 1.0));
          gRgh = mix(gRgh * (0.78 + 0.5 * gB.b), 0.36, wear) + scr * 0.12;
          gC = mix(gC, vec3(0.06, 0.042, 0.03), gDirt * 0.5); gRgh = mix(gRgh, 0.75, gDirt * 0.6);
        } else if (gK == 7.0) {
          float br = texture2D(uGun, vec2(vGP.z * 0.004, (vGP.y + vGP.x) * 0.21)).r;
          gC *= 0.84 + 0.22 * br; gC = mix(gC, vec3(0.5), gA.g * 0.3); gRgh = gRgh * (0.8 + 0.5 * br) + gB.b * 0.06;
          gC = mix(gC, vec3(0.10, 0.075, 0.055), gDirt * 0.75); gRgh = mix(gRgh, 0.7, gDirt * 0.7);
        } else if (gK == 8.0 || gK == 11.0) {
          float t = smoothstep(0.3, 0.8, gB.b + gDirt * 0.5);
          gC = mix(gC, gC * vec3(0.42, 0.36, 0.3), t * 0.6 * (1.0 - gE)); gRgh = mix(gRgh, 0.5, t * 0.6);
        } else if (gK == 2.0 || gK == 14.0) {
          vec3 q = gWood(vGP, gK == 14.0 ? 1.0 : 0.0);
          gC *= mix(vec3(0.52, 0.47, 0.43), vec3(1.42, 1.34, 1.2), smoothstep(0.18, 0.85, q.x)) * (0.8 + 0.4 * q.y);
          gC *= 1.0 - 0.45 * q.z;
          // Лак стёрт там, где держат и где кромки; в углублениях — въевшаяся грязь
          float rub = smoothstep(0.35, 0.9, gE * 0.7 + gA.r * 0.35 + gB.b * 0.25);
          gC = mix(gC, gC * 1.35 + 0.012, rub * 0.55); gC *= mix(1.0, 0.42, gDirt); gC = mix(gC, gC * 0.55, gA.g * 0.4);
          gRgh = mix(gRgh * (0.82 + 0.45 * gB.b), 0.66, rub * 0.5) + q.z * 0.15;
        } else if (gK == 6.0 || gK == 10.0) {
          float h = gHeight(vGP, gW, gK) / 0.3, f = 1.0 - smoothstep(0.25, 0.9, max(fwidth(vGP.y), fwidth(vGP.z)));
          if (gK == 6.0) { vec3 q = gWood(vGP, 1.0); gC *= 0.75 + 0.5 * q.x; }
          gC *= mix(0.72, 0.35 + 0.85 * smoothstep(0.0, 0.7, h), f); gC *= mix(1.0, 0.5, gDirt); gRgh = mix(0.62, gRgh * 0.9, h * f);
        } else if (gK == 4.0) { gC *= 0.7 + 0.45 * gA.r; gC *= mix(1.0, 0.45, gDirt); gC = mix(gC, gC * 1.5, gE * 0.5); gRgh = gRgh * (0.8 + 0.4 * gB.b); }
        else if (gK == 3.0) {
          if (vGM.w < uGlove) {
            // Вязаная перчатка
            float kn = gHeight(vGP, gW, 12.5) / 0.75; gC = uGloveC * (0.55 + 0.65 * kn) * (0.88 + 0.24 * gB.b); gRgh = 0.95; gK = 12.5; gC *= mix(1.0, 0.5, gDirt * 0.8);
          } else {
            // Кожа: пятнистый румянец, загар и въевшаяся окопная грязь в складках
            vec4 gD = gTri(vGP * 0.0125 + 0.7, gW); gC *= vec3(1.0 + 0.10 * (gB.b - 0.5), 0.95 + 0.16 * (gB.b - 0.5), 0.93 + 0.2 * (gB.b - 0.5));
            gC = mix(gC, gC * vec3(1.12, 0.86, 0.8), smoothstep(0.5, 0.9, gD.r) * 0.35);
            float dirt = smoothstep(0.52, 0.86, gD.b * 0.62 + gA.r * 0.3 + gDirt * 0.28); gC = mix(gC, vec3(0.085, 0.058, 0.038), dirt * 0.42 + gDirt * 0.22);
            gC *= mix(vec3(1.0), vec3(0.86, 0.62, 0.55), gDirt * 0.6); gRgh = gRgh * (0.86 + 0.34 * gA.r) + dirt * 0.2;
          }
        }
        else if (gK == 5.0) { gC *= 0.82 + 0.3 * gA.r; gC *= mix(1.0, 0.5, gDirt * 0.7); gC *= 0.92 + 0.16 * gB.b; }
        diffuseColor.rgb *= gC;`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = clamp(gRgh, 0.06, 1.0);')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = gMet;')
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        {
          // Наклон рельефа: высоту берём в соседних точках самой детали, вдали мелочь гаснет
          float px = max(length(dFdx(vGP)), length(dFdy(vGP))), fade = 1.0 - smoothstep(0.2, 0.9, px), e = max(0.08, px);
          if (fade > 0.01) {
            float h0 = gHeight(vGP, gW, gK);
            vec3 g = vec3(gHeight(vGP + vec3(e, 0.0, 0.0), gW, gK), gHeight(vGP + vec3(0.0, e, 0.0), gW, gK), gHeight(vGP + vec3(0.0, 0.0, e), gW, gK)) - h0;
            vec3 s = (vGX * g.x + vGY * g.y + vGZ * g.z) * (fade / e);
            normal = normalize(normal - (s - normal * dot(normal, s)));
          }
        }`)
      .replace('#include <aomap_fragment>', `
        {
          float a = gAO;
          reflectedLight.indirectDiffuse *= a;
          float dNV = saturate(dot(geometryNormal, geometryViewDir));
          reflectedLight.indirectSpecular *= saturate(pow(dNV + a, exp2(-16.0 * material.roughness - 1.0)) - 1.0 + a);
          float d = mix(0.45, 1.0, smoothstep(0.1, 0.75, a)); reflectedLight.directDiffuse *= d; reflectedLight.directSpecular *= d;
        }`);
  };
  m.customProgramCacheKey = () => 'gun';
  if (gfx && gfx.track) gfx.track(m, () => {});
  return m;
}
