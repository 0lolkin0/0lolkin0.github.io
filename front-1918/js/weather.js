// Осадки: снег, дождь, песок и листья. Всё движение считает видеокарта: у каждой частицы своё место в кубе вокруг
// камеры, куб бесконечно повторяется, а ветер лишь сдвигает его. Каждая четвёртая частица живёт у самой земли:
// позёмка в метель, песок в бурю, брызги в дождь. Под крышей осадков нет — для этого есть карта высот сверху
import * as THREE from './three.module.min.js';
import { clamp } from './util.js';
import { SCENE_DEPTH } from './particles.js';

const SIZE = 300, N = 600;          // карта крыш: поле 300 м, ячейка полметра
// n — частиц в самую непогоду, box — куб вокруг камеры, w — ширина, exp — «выдержка»: насколько частицу вытягивает
// скорость, sway — колыхание, fall и push — падение и снос ветром (м/с)
const KINDS = {
  snow: { id: 0, n: 13000, box: [30, 16], w: [0.016, 0.04], exp: 0.022, sway: 0.35, a: 0.9, fall: () => 1.3, push: (w) => 0.4 + (w - 1) * 5.2 },
  rain: { id: 1, n: 7000, box: [26, 14], w: [0.005, 0.009], exp: 0.032, sway: 0, a: 0.34, fall: () => 15, push: (w) => 1.5 * w * w },
  sand: { id: 2, n: 8000, box: [30, 14], w: [0.008, 0.02], exp: 0.03, sway: 0.4, a: 0.6, fall: () => 0.12, push: (w) => 2.4 * w * w },
  leaves: { id: 3, n: 420, box: [34, 18], w: [0.045, 0.075], exp: 0, sway: 0.9, a: 1, fall: (w) => 0.75 + w * 0.1, push: (w) => 0.6 * w },
};
const WX = 0.93, WZ = 0.37;         // куда дует ветер — туда же, куда сносит дым

const VS = `
attribute vec4 aSeed;
uniform vec3 uBox, uOff, uVel; uniform vec4 uShape; uniform float uTime, uResY, uAlpha, uLow; uniform sampler2D tRoof;
varying vec3 vQ; varying float vA; varying float vT;
void main() {
  float ph = fract(aSeed.w * 61.7), k = 0.75 + 0.5 * aSeed.w, al = uAlpha, wd = mix(uShape.x, uShape.y, ph), len = 0.0, lift = 0.0;
  bool low = mod(float(gl_InstanceID), 4.0) < 0.5 && KIND != 3;
  vec3 w = aSeed.xyz * uBox + uOff * k, vel = uVel * k;
  w.xz += vec2(sin(uTime * 0.9 + ph * 97.0), cos(uTime * 0.7 + ph * 131.0)) * uShape.w;
  #if KIND == 1
    float t = uTime * (2.4 + ph) + ph * 10.0, cyc = floor(t); t -= cyc;
    if (low) { w.xz = fract(aSeed.xy + cyc * vec2(0.618, 0.414)) * uBox.xz; wd = 0.007 + 0.026 * t; lift = wd * 0.7; al *= (1.0 - t) * 1.9 * uLow; vel = vec3(0.0); }
  #else
    if (low) { lift = 0.03 + 0.4 * ph * ph; wd *= 2.6; len = 0.7 + 1.2 * aSeed.w; al *= 0.3 * uLow; vel.y = 0.0; }
  #endif
  vec3 r = mod(w - cameraPosition, uBox) - 0.5 * uBox, wp = cameraPosition + r;
  float top = texture2D(tRoof, wp.xz / ${SIZE}.0 + 0.5).r;
  if (low) wp.y = top + lift;
  al *= smoothstep(0.5, 0.36, length(r.xz) / uBox.x);
  if (!low) al *= smoothstep(0.5, 0.4, abs(r.y) / uBox.y) * step(top - 0.1, wp.y);
  vec4 mv = viewMatrix * vec4(wp, 1.0);
  al *= low ? mix(0.12, 1.0, smoothstep(1.2, 9.0, -mv.z)) : smoothstep(0.3, 1.1, -mv.z); // у самых ног позёмка едва заметна
  vec3 v = mat3(viewMatrix) * vel; float l = length(v.xy);
  vec2 d = l > 1e-3 ? v.xy / l : vec2(0.0, 1.0);
  // Тоньше пикселя не рисуем — вместо этого частица бледнее, и вдали ничего не мерцает
  float px = -mv.z * 2.0 / (projectionMatrix[1][1] * uResY), ww = max(wd, px * 0.75), l0 = max(wd, max(l * uShape.z, len * l / max(length(vel), 1e-3)) * 0.5);
  len = max(ww, l0);
  al *= wd / ww * min(1.0, l0 / len);
  #if KIND == 3
    float an = uTime * (0.7 + ph) + ph * 40.0; d = vec2(cos(an), sin(an)); len = ww * 1.7; ww *= max(0.18, abs(cos(uTime * (1.6 + 2.0 * ph) + ph * 60.0)));
  #endif
  vec2 q = position.xy * 2.0;
  mv.xy += vec2(-d.y, d.x) * q.x * ww + d * q.y * len;
  vQ = vec3(q, len / ww); vA = al; vT = ph;
  gl_Position = al < 0.003 ? vec4(2.0, 2.0, 2.0, 1.0) : projectionMatrix * mv;
}`;
const FS = `
uniform vec3 uColor; uniform float uLum; varying vec3 vQ; varying float vA; varying float vT;
#ifdef OVER
uniform sampler2D tDepth;
#endif
#include <common>
void main() {
  #ifdef OVER
    if (gl_FragCoord.z > texture2D(tDepth, gl_FragCoord.xy / vec2(textureSize(tDepth, 0))).x) discard;
  #endif
  vec3 c = uColor; float a = vA;
  #if KIND == 3
    float s = 1.0 - vQ.y * vQ.y;
    if (abs(vQ.x) > s) discard;
    c = mix(vec3(0.36, 0.1, 0.02), vec3(0.62, 0.34, 0.05), vT) * (0.6 + 0.4 * abs(vQ.x)) * (vQ.x > 0.0 ? 1.0 : 0.8) * uLum;
  #else
    float y = max(abs(vQ.y) * vQ.z - (vQ.z - 1.0), 0.0);
    // Вытянутая частица тает к концам, иначе вместо росчерка виден брусок
    a *= smoothstep(1.0, 0.0, length(vec2(vQ.x, y))) * mix(1.0, 1.0 - vQ.y * vQ.y, min(1.0, (vQ.z - 1.0) * 0.6));
  #endif
  if (a < 0.004) discard;
  gl_FragColor = vec4(c, a);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

export class Weather {
  constructor(type, quality, theme) {
    const K = (this.K = KINDS[type]);
    this.n = Math.round(K.n * (type === 'leaves' ? 1 : [0.35, 0.55, 1, 1][clamp(quality, 0, 3)]));
    const g = new THREE.InstancedBufferGeometry(), seed = new Float32Array(this.n * 4);
    for (let i = 0; i < seed.length; i++) seed[i] = Math.random();
    g.setAttribute('position', new THREE.Float32BufferAttribute([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0], 3)); g.setIndex([0, 1, 2, 0, 2, 3]);
    g.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seed, 4));
    // Хлопья не светятся: их цвет — это свет пасмурного неба
    const col = new THREE.Color(type === 'sand' ? 0xe0bd86 : theme.fog);
    if (type === 'snow') col.lerp(new THREE.Color(0xffffff), 0.55); else if (type === 'rain') col.lerp(new THREE.Color(0xffffff), 0.25);
    col.multiplyScalar(theme.lum ?? 1);
    const U = (this.U = {
      uBox: { value: new THREE.Vector3(K.box[0], K.box[1], K.box[0]) }, uOff: { value: new THREE.Vector3() }, uVel: { value: new THREE.Vector3() },
      uShape: { value: new THREE.Vector4(K.w[0], K.w[1], K.exp, K.sway) }, uTime: { value: 0 }, uResY: { value: 720 }, uAlpha: { value: K.a }, uLow: { value: 0 },
      uColor: { value: col }, uLum: { value: (theme.lum ?? 1) ** 1.5 }, tRoof: { value: null }, tDepth: SCENE_DEPTH,
    });
    this.mat = new THREE.ShaderMaterial({ uniforms: U, vertexShader: VS, fragmentShader: FS, defines: { KIND: K.id }, transparent: true, depthWrite: false, side: THREE.DoubleSide });
    this.obj = new THREE.Mesh(g, this.mat);
    this.obj.frustumCulled = false; this.obj.renderOrder = 3; this.obj.name = 'weather'; this.obj.visible = false;
    const v = new THREE.Vector2();
    this.obj.onBeforeRender = (r) => { const t = r.getRenderTarget(); U.uResY.value = t ? t.height : r.getDrawingBufferSize(v).y; };
    this.setIntensity(0.5);
  }
  // Карта крыш и земли сверху; строится, когда карта боя готова
  setWorld(world, gfx) {
    this.world = world;
    this.data = new Uint16Array(N * N);
    const t = (this.roof = new THREE.DataTexture(this.data, N, N, THREE.RedFormat, THREE.HalfFloatType));
    t.minFilter = t.magFilter = THREE.LinearFilter;
    this.scan(0, 0, N - 1, N - 1);
    this.U.tRoof.value = gfx.roof.value = t; this.obj.visible = true;
    this.dirty = null; this.dirtyT = 0;
  }
  scan(i0, j0, i1, j1) {
    const w = this.world, st = SIZE / N, half = SIZE / 2, D = this.data, hf = THREE.DataUtils.toHalfFloat;
    for (let j = Math.max(0, j0); j <= Math.min(N - 1, j1); j++) for (let i = Math.max(0, i0); i <= Math.min(N - 1, i1); i++) D[j * N + i] = hf(w.groundAt((i + 0.5) * st - half, (j + 0.5) * st - half, 60, 0.75));
    this.roof.needsUpdate = true;
  }
  // Здесь что-то разрушили или вырыли воронку: через миг пересчитаем этот кусок
  touch(x, z, r) {
    if (!this.roof) return;
    const k = N / SIZE, h = SIZE / 2, a = Math.floor((x - r + h) * k), b = Math.floor((z - r + h) * k), c = Math.ceil((x + r + h) * k), d = Math.ceil((z + r + h) * k), q = this.dirty;
    if (q) { q[0] = Math.min(q[0], a); q[1] = Math.min(q[1], b); q[2] = Math.max(q[2], c); q[3] = Math.max(q[3], d); } else { this.dirty = [a, b, c, d]; this.dirtyT = 0.6; }
  }
  // k — сила осадков 0..1: сколько частиц в воздухе; wind — порывы
  setIntensity(k, wind = 1) {
    const K = this.K;
    this.obj.geometry.instanceCount = Math.max(1, Math.round(this.n * clamp(k, 0.05, 1)));
    this.U.uAlpha.value = K.a * (K.id === 1 ? 0.75 + k * 0.6 : 1);
    this.U.uLow.value = K.id === 1 ? 1 : clamp((wind - 1.12) / 0.9, 0, 1);
    const h = K.push(wind);
    this.U.uVel.value.set(WX * h, -K.fall(wind), WZ * h);
  }
  update(dt) {
    this.U.uTime.value += dt;
    this.U.uOff.value.addScaledVector(this.U.uVel.value, dt);
    if (this.dirty && (this.dirtyT -= dt) <= 0) { const q = this.dirty; this.dirty = null; this.scan(...q); }
  }
  // over — слой поверх пост-обработки: своей глубины у него нет, сверяемся с глубиной сцены
  layer(over) {
    if (over === 'OVER' in this.mat.defines) return;
    if (over) this.mat.defines.OVER = 1; else delete this.mat.defines.OVER;
    this.mat.needsUpdate = true;
  }
}
