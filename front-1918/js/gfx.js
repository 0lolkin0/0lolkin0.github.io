// Графика: материалы (рельеф со смешиванием слоёв по высоте, трипланарные детали с картами уклонов), небо с облаками,
// тени облаков, наносы снега, песка и мха, трава вокруг камеры. Текстуры — в textures.js, пост-обработка — в post.js
import * as THREE from './three.module.min.js';
import { rng, clamp } from './util.js';
import { dataTex, terrainLayer, slopePair, gritData, noiseData, detailData, foliageTexture, grassAtlas, bannerTex } from './textures.js';

// Туман карты: вдали предметы бледнеют, но не исчезают разом — за полем боя видны слои холмов.
// До fogFar набирается три четверти тумана, остальное — на двойном расстоянии
THREE.ShaderChunk.fog_fragment = `#ifdef USE_FOG
  float fogFactor = 0.76 * smoothstep(fogNear, fogFar, vFogDepth) + 0.19 * smoothstep(fogFar * 0.9, fogFar * 2.4, vFogDepth);
  gl_FragColor.rgb = mix(gl_FragColor.rgb, fogColor, fogFactor);
#endif`;

// Пресеты качества: предел плотности пикселей (pr — во сколько раз больше CSS-пикселя), тени (размер карты, радиус,
// как часто обновлять), трава, пост-обработка и сглаживание (msaa). На ПК картинка всегда в родном разрешении экрана.
export const QUALITY = [
  { name: 'low', pr: 1.0, shadow: 0, grass: null, post: false, hq: false, clouds: 3 },
  { name: 'medium', pr: 1.25, shadow: 1024, soft: false, shadowR: 45, shadowEvery: 3, grass: { r: 20, d: 0.45, cap: 5000 }, post: false, hq: false, clouds: 4 },
  { name: 'high', pr: 2, shadow: 2048, soft: true, shadowR: 60, shadowEvery: 2, grass: { r: 30, d: 0.8, cap: 14000 }, post: true, msaa: 4, bloom: 0.5, hq: true, clouds: 5 },
  { name: 'ultra', pr: 2, shadow: 4096, soft: true, shadowR: 75, shadowEvery: 1, grass: { r: 42, d: 1.1, cap: 30000 }, post: true, msaa: 4, bloom: 0.75, hq: true, clouds: 6 },
];

// Второй цвет материала по маске текстуры: раствор, ржавчина, мох. Четвёртое число: 1 — сам цвет, 0 — множитель к основному
const TP_ALT = {
  boulder: [0x7d8060, 1],   stone: [0.8, 0.76, 0.7, 0], brick: [0x978f80, 1], wood: [0x8b8478, 1], roof: [0x565c38, 1], cloth: [0.78, 0.74, 0.66, 0], concrete: [0x6f6250, 1],
  metal: [0x6b3f24, 1], bark: [0x5d6838, 1], adobe: [0x9c7049, 1], sandstone: [1.16, 1.1, 0.98, 0], fabric: [1, 1, 1, 0], leaves: [1, 1, 1, 0],
};
const ALT_WINTER = { boulder: [0x6e6a62, 1], roof: [0xaab1b8, 1], bark: [0xb4bcc4, 1], concrete: [0x7c7a76, 1] };
// Сколько наносов (снег, песок, мох) ложится на верхние грани и сколько грязи собирают стены
const TP_DUST = { boulder: 1, stone: 1, brick: 1, concrete: 0.9, sandstone: 0.8, adobe: 0.5, bark: 0.8, roof: 0.55, wood: 0.4, metal: 0.45, cloth: 0.35 };
const DUST_WINTER = { boulder: 1.35, roof: 0.75, stone: 1.1, brick: 1.1, sandstone: 1.1 };
const TP_GRIME = { boulder: 0.7, stone: 0.85, brick: 0.85, concrete: 1, sandstone: 0.6, adobe: 0.55, wood: 0.6, roof: 0.6, metal: 0.6, cloth: 0.45, bark: 0.4 };
// Размер текстур деталей (на обычной детализации)
const TP_SIZE = { fabric: 128, leaves: 256, cloth: 256 };

// Качание листвы: крона ходит целиком (сильнее к верхушке), листья мелко трепещут. fip — место дерева
export const FOLIAGE_WIND = `
  float fph = fip.x * 0.37 + fip.z * 0.29;
  float fsw = sin(uTime * 1.1 + fph) * 0.6 + sin(uTime * 2.3 + fph * 1.7) * 0.3;
  float ffl = sin(uTime * 4.6 + position.x * 3.1 + position.y * 2.3 + position.z * 3.7 + fph);
  float fk = max(position.y, 0.0);
  transformed.x += (fsw * 0.013 * fk + ffl * 0.02) * uWind;
  transformed.z += (fsw * 0.009 * fk + ffl * 0.014) * uWind;
  transformed.y += ffl * 0.008 * uWind;`;

// Тени облаков плывут по земле: общий шум, сдвиг задаёт ветер
export const CLOUD_PARS = `
uniform sampler2D uNoise; uniform vec3 uCloud;
float cloudShade(vec2 p) { return 1.0 - uCloud.z * smoothstep(0.44, 0.68, texture2D(uNoise, p * 0.0043 + uCloud.xy).b); }`;
export const CLOUD_APPLY = (p) => `#include <lights_fragment_end>
  #if CLOUDS == 1
  { float cs = cloudShade(${p}); reflectedLight.directDiffuse *= cs; reflectedLight.directSpecular *= cs; }
  #endif`;
// Листья и трава просвечивают: свет огибает их (мягкий переход к тени), а против солнца они загораются жёлто-зелёным
const THIN_LIGHT = (wrap, back) => THREE.ShaderChunk.lights_lambert_pars_fragment.replace('float dotNL = saturate( dot( geometryNormal, directLight.direction ) );', `
  float dotNL = saturate( ( dot( geometryNormal, directLight.direction ) + ${wrap.toFixed(2)} ) / ${(1 + wrap).toFixed(2)} ); dotNL *= mix( dotNL, 1.0, 0.45 );
  float thru = pow( saturate( - dot( geometryViewDir, directLight.direction ) ), 3.0 );
  reflectedLight.directDiffuse += directLight.color * BRDF_Lambert( material.diffuseColor ) * vec3( 1.05, 1.0, 0.5 ) * ( ${(back * 0.25).toFixed(3)} + thru * ${back.toFixed(2)} );`);

// Средний цвет текстуры (в линейном пространстве): им земля становится вдали
function meanColor(d) {
  let r = 0, g = 0, b = 0, n = 0;
  for (let i = 0; i < d.length; i += 4 * 13) { r += (d[i] / 255) ** 2.2; g += (d[i + 1] / 255) ** 2.2; b += (d[i + 2] / 255) ** 2.2; n++; }
  return new THREE.Vector3(r / n, g / n, b / n);
}
// Разброс высот слоя земли (без крайних долей процента): по нему шейдер знает, что слой точно перекрыт соседом
function heightSpan(d) {
  const H = new Uint32Array(256), cut = d.length / 4 * 0.004;
  for (let i = 3; i < d.length; i += 4) H[d[i]]++;
  let lo = 0, hi = 255;
  for (let s = H[0]; s < cut; s += H[++lo]);
  for (let s = H[255]; s < cut; s += H[--hi]);
  return [lo / 255, hi / 255];
}
// Карта крыш 300×300 м (её строит погода): накрыта ли точка сверху. Полтора метра запаса — на скаты самих крыш
const ROOF_PARS = `uniform sampler2D uRoof;
float roofTop(vec2 p) { return max(abs(p.x), abs(p.y)) > 149.0 ? -1e3 : texture2D(uRoof, p / 300.0 + 0.5).r; }
float roofed(vec3 p) { return smoothstep(1.55, 2.1, roofTop(p.xz) - p.y); }`;
// В доме неба не видно: рассеянный свет слабее и без синевы. Точка — на метр перед поверхностью, чтобы наружная стена не темнела
const SHELTER = (p, n, top) => `#include <lights_fragment_maps>
  {
    float inK = smoothstep(0.3, 1.0, ${top || `roofTop(${p}.xz + ${n})`} - ${p}.y);
    const vec3 inL = vec3(0.3, 0.45, 0.25), inC = vec3(0.86, 0.8, 0.71);
    irradiance = mix(irradiance, dot(irradiance, inL) * inC, inK); iblIrradiance = mix(iblIrradiance, dot(iblIrradiance, inL) * inC, inK); radiance *= 1.0 - 0.5 * inK;
  }`;
// ---------- Менеджер ----------
export class Gfx {
  // tex — детализация текстур: 0 — низкая, 1 — высокая, 2 — ультра (вдвое больше)
  constructor(renderer, quality, tex = 1) {
    this.renderer = renderer;
    this.q = quality;
    this.texK = tex >= 2 ? 2 : tex <= 0 ? 0.5 : 1;
    this.sharp = []; // [текстура, доля] — чёткость под острым углом зависит от уровня графики
    this.cache = {};
    this.time = { value: 0 };
    this.wind = { value: 1 };
    this.cloud = { value: new THREE.Vector3(0, 0, 0.3) };
    this.roof = { value: null }; // карта высот сверху: что накрыто крышей, то не мокнет и не засыпано снегом
    this.dust = { value: new THREE.Vector4(0.2, 0.16, 0.1, 0.5) };
    this.wet = { value: 0 };
    this.alts = {};
    this.mats = {};
    this.live = new Set(); // все материалы с шейдерными уровнями качества
    this.msaa = true;
  }
  // Анизотропная фильтрация: на телефоне дорога, на мощной карте почти бесплатна. k — доля: уклонам хватает половины
  aniso(k = 1) { return Math.min(this.renderer.capabilities.getMaxAnisotropy(), Math.max(2, [2, 4, 8, 16][clamp(this.q, 0, 3)] * k)); }
  tex(data, size, srgb, k = 1) { const t = dataTex(data, size, srgb, this.aniso(k)); this.sharp.push([t, k]); return t; }
  get noise() { return this.cache.noise || (this.cache.noise = dataTex(noiseData(256), 256, false, 4)); }
  get grit() { return this.cache.grit || (this.cache.grit = this.tex(gritData(this.texK < 1 ? 256 : 512), this.texK < 1 ? 256 : 512, false, 0.5)); }
  alt(kind) { return this.alts[kind] || (this.alts[kind] = { value: this.altOf(kind) }); }
  altOf(kind) {
    const a = (this.theme === 'winter' && ALT_WINTER[kind]) || TP_ALT[kind] || [1, 1, 1, 0];
    if (a.length === 4) return new THREE.Vector4(...a);
    const c = new THREE.Color(a[0]);
    return new THREE.Vector4(c.r, c.g, c.b, 1);
  }
  // Оформление карты: чем присыпаны верхние грани, мокрая ли земля, насколько заметны тени облаков
  setTheme(theme, T) {
    this.theme = theme;
    const d = new THREE.Color(T.dust ?? 0x6b5a44);
    this.dust.value.set(d.r, d.g, d.b, T.dustK ?? 0.5);
    this.wet.value = T.weather === 'rain' ? 1 : 0;
    this.cloudK = T.cloudShade ?? 0.35;
    this.cloud.value.z = this.cloudK;
    for (const k in this.alts) this.alts[k].value.copy(this.altOf(k));
  }
  // Каждый кадр: время для ветра и сдвиг теней облаков; over — насколько небо затянуто (тогда теней нет)
  tick(t, over = 0) {
    const w = this.wind.value;
    this.time.value = t;
    this.cloud.value.set((t * 0.0042 * w) % 1, (t * 0.0019 * w) % 1, this.cloudK * (1 - over));
  }
  // Смена настроек на ходу: уровень шейдеров и мягкие края листвы (нужно MSAA)
  setQuality(q, msaa) {
    this.q = q; this.msaa = msaa;
    for (const [t, k] of this.sharp) { const a = this.aniso(k); if (t.anisotropy !== a) { t.anisotropy = a; t.needsUpdate = true; } }
    for (const m of this.live) { m.tune(); m.needsUpdate = true; }
  }
  track(m, tune) {
    m.tune = tune; tune();
    this.live.add(m);
    m.addEventListener('dispose', () => this.live.delete(m));
    return m;
  }
  detail(kind) {
    const key = 'd_' + kind;
    if (!this.cache[key]) { const s = Math.round((TP_SIZE[kind] || 512) * this.texK); this.cache[key] = this.tex(detailData(kind, s, 500 + kind.charCodeAt(0) * 7), s, false); }
    return this.cache[key];
  }
  // Слои земли: четыре цветные текстуры (в альфе высота) и две с уклонами
  ground(layers) {
    const key = 'g_' + layers.join();
    if (this.cache[key]) return this.cache[key];
    const s = Math.round(512 * this.texK), L = layers.map((k) => terrainLayer(k, s, 1000 + k.length * 37)), tile = 1 / 0.21, H = L.map((l) => heightSpan(l.data));
    return (this.cache[key] = {
      col: L.map((l) => this.tex(l.data, s, true)),
      slope: [0, 2].map((i) => this.tex(slopePair(s, L[i], L[i + 1], tile), s, false, 0.5)),
      avg: L.map((l) => meanColor(l.data)), lo: new THREE.Vector4(...H.map((h) => h[0])), hi: new THREE.Vector4(...H.map((h) => h[1])),
    });
  }
  foliage(kind) {
    const key = 'f_' + kind;
    if (this.mats[key]) return this.mats[key];
    const m = new THREE.MeshLambertMaterial({ map: foliageTexture(kind, this.texK < 1 ? 256 : 512), alphaTest: 0.5, side: THREE.DoubleSide, vertexColors: true });
    m.defines = {};
    // Нормали листвы смотрят наружу от центра кроны — обе стороны карточки освещаются одинаково
    m.onBeforeCompile = (sh) => {
      sh.uniforms.uTime = this.time; sh.uniforms.uWind = this.wind; sh.uniforms.uCloud = this.cloud; sh.uniforms.uNoise = { value: this.noise };
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nuniform float uTime; uniform float uWind; varying vec2 vSpot;')
        .replace('#include <begin_vertex>', `#include <begin_vertex>
          #ifdef USE_INSTANCING
            vec3 fip = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]);
          #else
            vec3 fip = vec3(0.0);
          #endif
          vSpot = fip.xz;
          ${FOLIAGE_WIND}`);
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying vec2 vSpot;' + CLOUD_PARS)
        .replace('#include <lights_lambert_pars_fragment>', THIN_LIGHT(0.4, 0.42))
        .replace('#include <normal_fragment_begin>', THREE.ShaderChunk.normal_fragment_begin.replaceAll('normal *= faceDirection;', ''))
        .replace('#include <lights_fragment_end>', CLOUD_APPLY('vSpot'));
    };
    m.customProgramCacheKey = () => 'foliage';
    m.foliage = true;
    this.mats[key] = m;
    return this.track(m, () => { m.defines.CLOUDS = this.q >= 1 ? 1 : 0; m.alphaToCoverage = this.msaa; });
  }

  // Шёлк парашюта: с изнанки светится почти так же ярко, как сверху
  silk() {
    const m = new THREE.MeshLambertMaterial({ vertexColors: true });
    m.onBeforeCompile = (sh) => {
      sh.fragmentShader = sh.fragmentShader.replace('#include <lights_lambert_pars_fragment>', THREE.ShaderChunk.lights_lambert_pars_fragment
        .replace('float dotNL = saturate( dot( geometryNormal, directLight.direction ) );', 'float dotNL = dot( geometryNormal, directLight.direction ); dotNL = dotNL > 0.0 ? dotNL : dotNL * -0.7;'));
    };
    m.customProgramCacheKey = () => 'silk';
    return m;
  }

  // Полотнище флага: цвет команды, светлый рисунок, на просвет ткань светится
  banner(label = '') {
    const key = 'ban_' + label, map = this.cache[key] || (this.cache[key] = bannerTex(label));
    const m = new THREE.MeshLambertMaterial({ map, side: THREE.DoubleSide, alphaTest: 0.5 });
    m.onBeforeCompile = (sh) => {
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <map_fragment>', 'vec4 bt = texture2D(map, vMapUv); diffuseColor.a = bt.a; diffuseColor.rgb = mix(diffuseColor.rgb, mix(vec3(0.74, 0.7, 0.6), vec3(0.16, 0.13, 0.1), step(0.6, dot(diffuseColor.rgb, vec3(0.33)))), bt.g * 0.9) * bt.r;')
        .replace('#include <lights_lambert_pars_fragment>', THIN_LIGHT(0.3, 0.7));
    };
    m.customProgramCacheKey = () => 'banner';
    return m;
  }

  // Трипланарный материал: вершинный цвет × серая деталь (в мировых или локальных координатах). Уклоны из той же
  // текстуры дают объём; на мировых постройках сверху лежат наносы, стены в потёках, вблизи видна мелкая крошка.
  // У моделей (local) в атрибуте aPbr — свой металл и гладкость: сталь, лакированное дерево, кожа
  triplanar(kind, opts = {}) {
    const key = kind + (opts.local ? '_L' : '_W') + (opts.instColor ? '_i' : '') + (opts.key || '');
    if (this.mats[key] && !opts.unique) return this.mats[key];
    const m = new THREE.MeshStandardMaterial({
      vertexColors: true, roughness: opts.roughness ?? 0.9, metalness: opts.metalness ?? 0,
      flatShading: !!opts.flat, side: opts.side ?? THREE.FrontSide,
    });
    m.envMapIntensity = opts.env ?? 0.6;
    const U = {
      tpMap: { value: this.detail(kind) }, tpScale: { value: opts.scale ?? 0.5 }, tpStrength: { value: opts.strength ?? 1 }, tpBump: { value: opts.bump ?? 1 },
      tpAlt: this.alt(kind), tpMix: { value: new THREE.Vector2((this.theme === 'winter' && DUST_WINTER[kind]) || (TP_DUST[kind] ?? 0), TP_GRIME[kind] ?? 0).multiplyScalar(opts.strength ?? 1) },
      uDust: this.dust, uCloud: this.cloud, uNoise: { value: this.noise }, uGrit: { value: this.grit }, uRoof: this.roof,
    };
    const inside = opts.key !== 'vm'; // у рук в кадре своя сцена и свой расчёт света
    m.defines = { TP_LOCAL: opts.local ? 1 : 0 };
    m.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, U);
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', `#include <common>
          varying vec3 vTpPos; varying vec3 vTpN;
          #if TP_LOCAL == 1
            attribute vec3 aPbr; varying vec3 vPbr; varying vec3 vTpX; varying vec3 vTpY; varying vec3 vTpZ; varying vec3 vTpW;
          #endif`)
        .replace('#include <begin_vertex>', `#include <begin_vertex>
          vec4 tpW = vec4(transformed, 1.0);
          #if TP_LOCAL == 1
            vTpPos = transformed; vTpN = objectNormal; vPbr = aPbr;
            mat3 tpM = mat3(modelViewMatrix);
            #ifdef USE_INSTANCING
              tpM = tpM * mat3(instanceMatrix); tpW = instanceMatrix * tpW;
            #endif
            vTpX = normalize(tpM[0]); vTpY = normalize(tpM[1]); vTpZ = normalize(tpM[2]);
            vTpW = (modelMatrix * tpW).xyz;
          #else
            vec3 tpN = objectNormal;
            #ifdef USE_INSTANCING
              tpW = instanceMatrix * tpW; tpN = mat3(instanceMatrix) * tpN;
            #endif
            vTpPos = (modelMatrix * tpW).xyz; vTpN = normalize(mat3(modelMatrix) * tpN);
          #endif`);
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', `#include <common>
          ${ROOF_PARS}
          uniform sampler2D tpMap; uniform sampler2D uGrit; uniform float tpScale; uniform float tpStrength; uniform float tpBump; uniform vec4 tpAlt; uniform vec2 tpMix; uniform vec4 uDust;
          varying vec3 vTpPos; varying vec3 vTpN;
          #if TP_LOCAL == 1
            varying vec3 vPbr; varying vec3 vTpX; varying vec3 vTpY; varying vec3 vTpZ; varying vec3 vTpW;
          #endif
          ${CLOUD_PARS}
          vec3 tpFlat(vec3 s) { return s / sqrt(max(0.12, 1.0 - dot(s, s))); }`)
        .replace('#include <map_fragment>', `
          vec3 tpN0 = normalize(vTpN);
          vec3 tpw = pow(abs(tpN0), vec3(6.0)); tpw /= (tpw.x + tpw.y + tpw.z + 1e-4);
          vec3 tpP = vTpPos * tpScale, tpDx = dFdx(tpP), tpDy = dFdy(tpP), tpG = vec3(0.0);
          vec4 tpT = vec4(0.0);
          if (tpw.x > 0.02) { vec4 t = textureGrad(tpMap, tpP.zy, tpDx.zy, tpDy.zy); tpT += t * tpw.x; tpG += vec3(0.0, t.b * 2.0 - 1.0, t.g * 2.0 - 1.0) * tpw.x; }
          if (tpw.y > 0.02) { vec4 t = textureGrad(tpMap, tpP.xz, tpDx.xz, tpDy.xz); tpT += t * tpw.y; tpG += vec3(t.g * 2.0 - 1.0, 0.0, t.b * 2.0 - 1.0) * tpw.y; }
          if (tpw.z > 0.02) { vec4 t = textureGrad(tpMap, tpP.xy, tpDx.xy, tpDy.xy); tpT += t * tpw.z; tpG += vec3(t.g * 2.0 - 1.0, t.b * 2.0 - 1.0, 0.0) * tpw.z; }
          tpG = tpFlat(tpG) * tpBump * tpStrength;
          #if TP_LOCAL == 1
            float pk = floor(vPbr.z * 4.0 + 0.5);
            if (pk > 0.5) {
              // Сталь — тонкие царапины вдоль ствола, дерево — волокна под лаком, кожа — мелкое зерно, лицо — почти ровное
              float isW = pk > 1.5 && pk < 2.5 ? 1.0 : 0.0;
              vec4 pn = texture2D(uNoise, mix(vec2(vTpPos.z * 1.3, (vTpPos.x + vTpPos.y) * 17.0), vec2(vTpPos.z * 0.9, vTpPos.y * 9.0 + vTpPos.x * 7.0), isW));
              tpT.r = mix(0.47 + (pn.a - 0.5) * 0.14, 0.42 + (pn.a - 0.5) * 0.42 + (pn.g - 0.5) * 0.2, isW);
              if (pk > 2.5) { vec4 q = texture2D(uNoise, (vTpPos.xy + vTpPos.z) * 6.0); tpT.r = pk > 3.5 ? 0.5 + (q.a - 0.5) * 0.4 : 0.5 + (q.r - 0.5) * 0.12; }
              tpT.a = 0.0; tpG *= 0.0;
            }
          #endif
          float tpv = tpT.r;
          vec3 tpA = mix(diffuseColor.rgb * tpAlt.rgb, tpAlt.rgb, tpAlt.a);
          diffuseColor.rgb = mix(diffuseColor.rgb, tpA, tpT.a * tpStrength);
          diffuseColor.rgb *= mix(1.0, tpv * 2.0, tpStrength);
          float tpUp = 0.0;
          #if TP_HQ == 1 && TP_LOCAL == 0
            vec2 tpWall = vec2(vTpPos.x + vTpPos.z, vTpPos.y);
            vec2 tpQ = abs(tpN0.y) > 0.7 ? vTpPos.xz : tpWall;
            vec4 tpNz = textureGrad(uNoise, tpQ * 0.083, dFdx(vTpPos.xz) * 0.083, dFdy(vTpPos.xz) * 0.083);
            float tpRun = texture2D(uNoise, tpWall * vec2(0.47, 0.045)).g;
            diffuseColor.rgb *= mix(1.0, 0.58 + tpNz.r * 0.5 + tpRun * 0.42, tpMix.y);
            // Вблизи — крошка и поры
            float tpD = length(vViewPosition), tpNear = 1.0 - smoothstep(3.0, 13.0, tpD);
            vec3 mP = vTpPos * 1.6, mDx = dFdx(mP), mDy = dFdy(mP);
            if (tpNear > 0.01) {
              vec4 g; vec3 mg;
              if (tpw.y > max(tpw.x, tpw.z)) { g = textureGrad(uGrit, mP.xz, mDx.xz, mDy.xz); mg = vec3(g.g * 2.0 - 1.0, 0.0, g.b * 2.0 - 1.0); }
              else if (tpw.x > tpw.z) { g = textureGrad(uGrit, mP.zy, mDx.zy, mDy.zy); mg = vec3(0.0, g.b * 2.0 - 1.0, g.g * 2.0 - 1.0); }
              else { g = textureGrad(uGrit, mP.xy, mDx.xy, mDy.xy); mg = vec3(g.g * 2.0 - 1.0, g.b * 2.0 - 1.0, 0.0); }
              diffuseColor.rgb *= mix(1.0, g.r * 2.0, 0.34 * tpNear * tpStrength);
              tpG += mg * 0.3 * tpNear * tpStrength;
            }
            // tpMix.x больше единицы — наносы лежат сплошной шапкой, а не пятнами
            tpUp = smoothstep(0.4, 0.8, tpN0.y) * smoothstep(0.36, 0.6, tpNz.r * 0.75 + tpNz.g * 0.35 - (tpv - 0.5) * 0.35 + max(0.0, tpMix.x - 1.0)) * min(tpMix.x, 1.0) * uDust.a;
            if (tpUp > 0.0) tpUp *= 1.0 - roofed(vTpPos);
            tpG *= 1.0 - tpUp * 0.75;
          #endif`)
        // У снега и песка свой цвет: ложатся поверх краски постройки
        .replace('#include <color_fragment>', `#include <color_fragment>
          #if TP_HQ == 1 && TP_LOCAL == 0
            diffuseColor.rgb = mix(diffuseColor.rgb, uDust.rgb * (0.82 + tpNz.g * 0.36), tpUp);
          #endif`)
        .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
          #if TP_BUMP == 1
          {
            #if TP_LOCAL == 1
              vec3 tpS = vTpX * tpG.x + vTpY * tpG.y + vTpZ * tpG.z;
            #else
              vec3 tpS = mat3(viewMatrix) * tpG;
            #endif
            normal = normalize(normal - (tpS - normal * dot(normal, tpS)));
          }
          #endif`)
        .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
          #if TP_LOCAL == 1
            if (vPbr.y > 0.0) roughnessFactor = vPbr.y;
          #endif
          roughnessFactor = clamp(mix(roughnessFactor * mix(1.14, 0.8, tpv), 0.92, max(tpUp, tpT.a * 0.5 * tpStrength)), 0.04, 1.0);`)
        .replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>
          metalnessFactor *= 1.0 - max(tpUp, tpT.a * tpStrength);
          #if TP_LOCAL == 1
            metalnessFactor = max(metalnessFactor, vPbr.x);
          #endif`)
        .replace('#include <lights_fragment_end>', CLOUD_APPLY(opts.local ? 'vTpW.xz' : 'vTpPos.xz'));
      if (inside && this.q >= 1) sh.fragmentShader = sh.fragmentShader.replace('#include <lights_fragment_maps>', opts.local ? SHELTER('vTpW', 'vec2(0.0)') : SHELTER('vTpPos', 'normalize(vTpN).xz * 0.9'));
    };
    m.customProgramCacheKey = () => 'tp' + (opts.local ? 'L' : 'W') + (inside && this.q >= 1 ? 'i' : '');
    if (!opts.unique) this.mats[key] = m;
    return this.track(m, () => { m.defines.TP_BUMP = this.q >= 1 && opts.bump !== 0 && kind !== 'leaves' ? 1 : 0; m.defines.TP_HQ = this.q >= 2 ? 1 : 0; m.defines.CLOUDS = this.q >= 1 ? 1 : 0; });
  }

  // Рельеф: четыре слоя по весам вершин, на стыках верх берёт тот, что в этом месте выше (трава торчит из грязи, галька
  // из песка). Крутые стенки воронок и окопов текстурируются сбоку. Цвет вершин — общий оттенок и затенение
  // Вода в воронках: тёмная, с рябью; небо отражает карта окружения
  water(color) {
    const m = new THREE.MeshStandardMaterial({ color: new THREE.Color(color).multiplyScalar(0.34), roughness: 0.08, metalness: 0 });
    m.envMapIntensity = 1.15;
    m.onBeforeCompile = (sh) => {
      sh.uniforms.uNoise = { value: this.noise }; sh.uniforms.uTime = this.time; sh.uniforms.uWind = this.wind;
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vW;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvW = position.xz;');
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform sampler2D uNoise; uniform float uTime; uniform float uWind; varying vec2 vW;')
        .replace('#include <normal_fragment_maps>', `
          vec2 rp = texture2D(uNoise, vW * 0.31 + vec2(uTime * 0.021, uTime * 0.013)).rg + texture2D(uNoise, vW * 0.83 - vec2(uTime * 0.034, uTime * -0.027)).gb - 1.0;
          normal = normalize(normal + mat3(viewMatrix) * vec3(rp.x, 0.0, rp.y) * 0.16 * (0.5 + 0.5 * uWind));`);
    };
    m.customProgramCacheKey = () => 'water';
    return m;
  }
  terrain(layers, opts = {}) {
    const G = this.ground(layers);
    const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, metalness: 0 });
    m.envMapIntensity = 0.5;
    const U = {
      tL0: { value: G.col[0] }, tL1: { value: G.col[1] }, tL2: { value: G.col[2] }, tL3: { value: G.col[3] }, tN01: { value: G.slope[0] }, tN23: { value: G.slope[1] },
      uRough: { value: new THREE.Vector4(...(opts.rough || [0.95, 0.7, 0.9, 0.85])) }, uMicro: { value: new THREE.Vector4(...(opts.micro || [0.5, 0.9, 1, 0.8])) },
      uWet: this.wet, uCloud: this.cloud, uNoise: { value: this.noise }, uGrit: { value: this.grit }, uAvg: { value: G.avg },
      uRoof: this.roof, uUnder: { value: new THREE.Vector4(...(opts.under || [0, 0, 1, 0])) }, uLo: { value: G.lo }, uHi: { value: G.hi },
    };
    m.defines = {};
    m.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, U);
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nattribute vec4 splat;\nvarying vec4 vSplat;\nvarying vec3 vGround;\nvarying vec3 vGN;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvSplat = splat;\nvGround = position;\nvGN = objectNormal;');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', `#include <common>
          uniform sampler2D tL0; uniform sampler2D tL1; uniform sampler2D tL2; uniform sampler2D tL3; uniform sampler2D tN01; uniform sampler2D tN23; uniform sampler2D uGrit;
          uniform vec4 uRough; uniform vec4 uMicro; uniform float uWet; uniform vec3 uAvg[4]; uniform vec4 uUnder; uniform vec4 uLo; uniform vec4 uHi;
          ${ROOF_PARS}
          varying vec4 vSplat; varying vec3 vGround; varying vec3 vGN;
          ${CLOUD_PARS}`)
        .replace('#include <map_fragment>', `
          vec3 gp = vGround * 0.21, gX = dFdx(gp), gY = dFdy(gp);
          vec4 sw = vSplat / max(1e-3, dot(vSplat, vec4(1.0)));
          #if TERRAIN_N == 1
            // Под крышей ни снега, ни травы: утоптанная земля
            float gTop = roofTop(vGround.xz), gCov = smoothstep(1.55, 2.1, gTop - vGround.y);
            sw = mix(sw, uUnder, gCov);
          #endif
          vec4 gOn = step(vec4(0.004), sw);
          #if TERRAIN_N == 1
            // Слой, который соседи перекроют при любой высоте, не читаем вовсе
            vec4 gUp = (sw + uLo * 0.6) * gOn;
            gOn *= step(vec4(max(max(gUp.x, gUp.y), max(gUp.z, gUp.w)) - 0.24), sw + uHi * 0.6);
          #endif
          float gDist = length(vViewPosition), gPeb = 0.0;
          vec4 c0 = vec4(0.0), c1 = vec4(0.0), c2 = vec4(0.0), c3 = vec4(0.0);
          if (gOn.x > 0.5) c0 = textureGrad(tL0, gp.xz, gX.xz, gY.xz);
          if (gOn.y > 0.5) c1 = textureGrad(tL1, gp.xz, gX.xz, gY.xz);
          if (gOn.z > 0.5) c2 = textureGrad(tL2, gp.xz, gX.xz, gY.xz);
          if (gOn.w > 0.5) c3 = textureGrad(tL3, gp.xz, gX.xz, gY.xz);
          vec4 bw = sw; vec3 gG = vec3(0.0); float gH = 0.5;
          #if TERRAIN_N == 1
            bw = (sw + vec4(c0.a, c1.a, c2.a, c3.a) * 0.6) * gOn;
            bw = max(bw - (max(max(bw.x, bw.y), max(bw.z, bw.w)) - 0.24), 0.0) * gOn; bw /= max(1e-3, dot(bw, vec4(1.0)));
            gH = dot(bw, vec4(c0.a, c1.a, c2.a, c3.a));
            vec2 gs = vec2(0.0);
            #if TERRAIN_HQ == 1
              float gRel = 1.0 - smoothstep(110.0, 150.0, gDist);
            #else
              float gRel = 1.0 - smoothstep(32.0, 48.0, gDist); // дальше неровности мельче пикселя — не читаем
            #endif
            if (gRel > 0.01) {
            if (bw.x + bw.y > 0.01) { vec4 n = textureGrad(tN01, gp.xz, gX.xz, gY.xz) * 2.0 - 1.0; gs += n.xy * bw.x + n.zw * bw.y; }
            if (bw.z + bw.w > 0.01) { vec4 n = textureGrad(tN23, gp.xz, gX.xz, gY.xz) * 2.0 - 1.0; gs += n.xy * bw.z + n.zw * bw.w; }
            gs /= sqrt(max(0.15, 1.0 - dot(gs, gs)));
            gG = vec3(gs.x, 0.0, gs.y) * gRel;
            }
          #endif
          #if TERRAIN_HQ == 1
            // Вдали мелкий узор сменяется крупным — повторение текстуры не бросается в глаза
            float gFar = 0.6 * smoothstep(5.0, 50.0, gDist) * (1.0 - smoothstep(180.0, 260.0, gDist));
            vec2 gB = vGround.xz * 0.047 + vec2(0.37, 0.11), gBx = gX.xz * 0.2238, gBy = gY.xz * 0.2238;
            if (bw.x > 0.01 && gFar > 0.02) c0.rgb = mix(c0.rgb, textureGrad(tL0, gB, gBx, gBy).rgb, gFar);
            if (bw.y > 0.01 && gFar > 0.02) c1.rgb = mix(c1.rgb, textureGrad(tL1, gB, gBx, gBy).rgb, gFar);
          #endif
          // Совсем далеко рисунок не различить — остаётся средний цвет слоя, без сетки повторов
          float gAvg = 0.9 * smoothstep(80.0, 280.0, gDist);
          c0.rgb = mix(c0.rgb, uAvg[0], gAvg); c1.rgb = mix(c1.rgb, uAvg[1], gAvg); c2.rgb = mix(c2.rgb, uAvg[2], gAvg); c3.rgb = mix(c3.rgb, uAvg[3], gAvg);
          gG *= 1.0 - gAvg; gH = mix(gH, 0.5, gAvg);
          vec3 tcol = c0.rgb * bw.x + c1.rgb * bw.y + c2.rgb * bw.z + c3.rgb * bw.w;
          #if TERRAIN_HQ == 1
            float gSteep = (1.0 - smoothstep(0.62, 0.8, normalize(vGN).y)) * (1.0 - gAvg);
            if (gSteep > 0.01) {
              vec2 k = pow(abs(vGN.xz), vec2(3.0)); k /= (k.x + k.y + 1e-4);
              // Откосы окопов — из земли, природные склоны — из камня
              float gR = smoothstep(0.1, 0.4, sw.w);
              vec4 a = vec4(0.0), b = vec4(0.0); vec2 na = vec2(0.0), nb = vec2(0.0);
              if (gR < 0.99) {
                a = textureGrad(tL1, gp.zy, gX.zy, gY.zy); b = textureGrad(tL1, gp.xy, gX.xy, gY.xy);
                na = textureGrad(tN01, gp.zy, gX.zy, gY.zy).zw; nb = textureGrad(tN01, gp.xy, gX.xy, gY.xy).zw;
              }
              if (gR > 0.01) {
                a = mix(a, textureGrad(tL3, gp.zy, gX.zy, gY.zy), gR); b = mix(b, textureGrad(tL3, gp.xy, gX.xy, gY.xy), gR);
                na = mix(na, textureGrad(tN23, gp.zy, gX.zy, gY.zy).zw, gR); nb = mix(nb, textureGrad(tN23, gp.xy, gX.xy, gY.xy).zw, gR);
              }
              na = na * 2.0 - 1.0; nb = nb * 2.0 - 1.0;
              tcol = mix(tcol, a.rgb * k.x + b.rgb * k.y, gSteep); gH = mix(gH, a.a * k.x + b.a * k.y, gSteep);
              gG = mix(gG, vec3(0.0, na.y, na.x) * k.x + vec3(nb.x, nb.y, 0.0) * k.y, gSteep);
              if (gFar > 0.15 && gR < 0.5) {
                vec3 af = textureGrad(tL1, gp.zy * 0.2238 + 0.31, gX.zy * 0.2238, gY.zy * 0.2238).rgb, bf = textureGrad(tL1, gp.xy * 0.2238 + 0.17, gX.xy * 0.2238, gY.xy * 0.2238).rgb;
                tcol = mix(tcol, af * k.x + bf * k.y, gSteep * (1.0 - gR) * min(1.0, gFar * 1.5));
              }
            }
            // Под ногами — песчинки и крошка
            float gNear = (1.0 - smoothstep(3.5, 14.0, gDist)) * dot(bw, uMicro);
            vec2 gM = vGround.xz * 1.13;
            if (gNear > 0.01) {
              vec4 g = textureGrad(uGrit, gM, gX.xz * 5.38, gY.xz * 5.38);
              tcol *= mix(1.0, g.r * 2.0, 0.55 * gNear);
              gG += vec3(g.g * 2.0 - 1.0, 0.0, g.b * 2.0 - 1.0) * 0.75 * gNear * (1.0 - gSteep);
              gPeb = gNear * smoothstep(0.5, 0.75, g.a); // камешки матовые: на мокрой земле они не горят белыми точками
            }
            tcol *= mix(0.72, 1.06, smoothstep(0.05, 0.55, gH));
          #endif
          // Крупные пятна разной яркости и оттенка
          vec4 gN = texture2D(uNoise, vGround.xz * 0.0117);
          tcol *= mix(0.82, 1.16, gN.r) * mix(vec3(1.05, 1.0, 0.93), vec3(0.95, 1.0, 1.05), gN.g);
          float tLum = dot(tcol, vec3(0.3, 0.59, 0.11)), gWet = 0.0;
          #if TERRAIN_N == 1
            // После дождя в ямках стоит вода: темнее и блестит
            gWet = uWet * (1.0 - gCov) * smoothstep(0.5, 0.26, gH + (gN.a - 0.5) * 0.3) * (1.0 - bw.x * 0.75) * smoothstep(0.86, 0.97, normalize(vGN).y);
            tcol *= 1.0 - gWet * 0.35; gG *= 1.0 - gWet * 0.7;
          #endif
          diffuseColor.rgb *= tcol;`)
        .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
          #if TERRAIN_N == 1
          { vec3 gS = mat3(viewMatrix) * gG; normal = normalize(normal - (gS - normal * dot(normal, gS))); }
          #endif`)
        .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = clamp(mix(dot(bw, uRough) * mix(1.08, 0.86, tLum), 0.16, gWet) + gPeb * 0.3, 0.05, 1.0);')
        .replace('#include <lights_fragment_end>', CLOUD_APPLY('vGround.xz'));
      if (this.q >= 1) sh.fragmentShader = sh.fragmentShader.replace('#include <lights_fragment_maps>', SHELTER('vGround', '', 'gTop'));
    };
    m.customProgramCacheKey = () => 'ground' + (this.q >= 1 ? 'i' : '');
    return this.track(m, () => { m.defines.TERRAIN_N = this.q >= 1 ? 1 : 0; m.defines.TERRAIN_HQ = this.q >= 2 ? 1 : 0; m.defines.CLOUDS = this.q >= 1 ? 1 : 0; });
  }
}

// ---------- Небо ----------
const SKY_VS = `
varying vec3 vDir;
void main() {
  vDir = normalize(position);
  vec4 p = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * p;
  gl_Position.z = gl_Position.w * 0.99999;
}`;
const SKY_FS = `
uniform vec3 uTop; uniform vec3 uHorizon; uniform vec3 uGround; uniform vec3 uSunDir; uniform vec3 uSun;
uniform vec3 uCloudLight; uniform vec3 uCloudDark; uniform float uTime; uniform float uCover; uniform float uGlow;
varying vec3 vDir;
float h21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p); vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(h21(i), h21(i + vec2(1, 0)), u.x), mix(h21(i + vec2(0, 1)), h21(i + vec2(1, 1)), u.x), u.y);
}
float fbm(vec2 p) {
  float s = 0.0, a = 0.5;
  for (int i = 0; i < CLOUD_OCT; i++) { s += vnoise(p) * a; p = p * 2.03 + vec2(1.7, 9.2); a *= 0.5; }
  return s;
}
void main() {
  vec3 d = normalize(vDir);
  float h = d.y;
  vec3 col = mix(uHorizon, uTop, pow(smoothstep(-0.02, 0.65, h), 0.75));
  col = mix(col, uGround, smoothstep(0.0, -0.2, h));
  float s = max(dot(d, normalize(uSunDir)), 0.0);
  #ifdef NIGHT
    // Звёзды мерцают и тонут в дымке у горизонта; у луны — тёмные моря и ореол
    vec3 a = abs(d); vec2 sp = a.y > max(a.x, a.z) ? d.xz / a.y : a.x > a.z ? d.yz / a.x + 7.0 : d.xy / a.z + 19.0;
    vec2 sc = floor(sp * 64.0), so = fract(sp * 64.0) - 0.5 - (vec2(h21(sc + 3.1), h21(sc + 8.7)) - 0.5) * 0.6; float sr = (h21(sc) - 0.93) / 0.07;
    if (sr > 0.0) col += mix(vec3(0.75, 0.86, 1.0), vec3(1.0, 0.88, 0.72), h21(sc + 5.3)) * smoothstep(0.15, 0.03, length(so)) * (0.1 + 0.9 * pow(sr, 5.0)) * (0.8 + 0.2 * sin(uTime * (2.0 + sr * 4.0) + sr * 900.0)) * smoothstep(0.03, 0.35, h);
    vec3 mn = normalize(uSunDir), mx = normalize(vec3(mn.z, 0.0, -mn.x)); vec2 mq = vec2(dot(d, mx), dot(d, cross(mn, mx))) / 0.023;
    col += uSun * (pow(s, 1400.0) * 0.4 + pow(s, 90.0) * 0.14 + pow(s, 9.0) * 0.05);
    if (s > 0.5) col = mix(col, vec3(1.1, 1.08, 0.98) * (1.0 - 0.42 * smoothstep(0.42, 0.72, vnoise(mq * 1.9 + 4.0) * 0.7 + vnoise(mq * 4.6) * 0.3)), smoothstep(1.0, 0.94, length(mq)));
  #else
    col += uSun * (pow(s, 900.0) * 6.0 + (pow(s, 40.0) * 0.18 + pow(s, 6.0) * 0.08) * uGlow);
  #endif
  if (h > -0.01) {
    vec2 p = d.xz / (h + 0.18) * 0.9 + vec2(uTime * 0.006, uTime * 0.0025);
    float n = fbm(p * 1.4);
    float c = smoothstep(uCover, uCover + 0.32, n) * smoothstep(-0.01, 0.12, h);
    float lit = smoothstep(0.25, 0.9, fbm(p * 2.2 + 3.1)) * 0.6 + pow(s, 3.0) * 0.5;
    vec3 cc = mix(uCloudDark, uCloudLight, clamp(lit, 0.0, 1.0));
    col = mix(col, cc, c * 0.92);
  }
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;
export function makeSky(T, quality) {
  const c = (h) => new THREE.Color(h);
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uTop: { value: c(T.skyTop) }, uHorizon: { value: c(T.skyHorizon) }, uGround: { value: c(T.fog).multiplyScalar(0.8) },
      uSunDir: { value: new THREE.Vector3(...T.sunDir).normalize() }, uSun: { value: c(T.sun) },
      uCloudLight: { value: c(T.cloudLight || 0xe8e4dc) }, uCloudDark: { value: c(T.cloudDark || 0x8a8a88) },
      uTime: { value: 0 }, uCover: { value: T.cloudCover ?? 0.45 }, uGlow: { value: T.glow ?? 1 },
    },
    defines: T.time === 'night' ? { CLOUD_OCT: QUALITY[quality].clouds, NIGHT: 1 } : { CLOUD_OCT: QUALITY[quality].clouds },
    vertexShader: SKY_VS, fragmentShader: SKY_FS, side: THREE.BackSide, depthWrite: false, fog: false,
  });
  const m = new THREE.Mesh(new THREE.SphereGeometry(500, 32, 16), mat);
  m.renderOrder = 2; // после всей сцены: пиксели неба за землёй и домами не считаются
  m.frustumCulled = false;
  return m;
}

// ---------- Трава ----------
function fernGeo(fine) {
  const pos = [], uv = [], nor = [], idx = [], N = fine ? 11 : 9, S = fine ? 4 : 3, r = rng(5);
  for (let k = 0; k < N; k++) {
    const a = (k / N) * Math.PI * 2 + r() * 0.5, ca = Math.cos(a), sa = Math.sin(a), L = 0.62 + r() * 0.2, up = 0.55 + r() * 0.5, W = 0.13 + r() * 0.035, b = pos.length / 3;
    for (let i = 0; i <= S; i++) {
      const t = i / S, d = L * (t * 0.55 + t * t * 0.4), y = L * (up * 1.5 * t - up * 1.05 * t * t) + 0.02;
      for (const s of [-1, 0, 1]) { pos.push(ca * d - sa * s * W, y - Math.abs(s) * 0.05 * t, sa * d + ca * s * W); uv.push(s * 0.5 + 0.5, t); nor.push(ca * 0.3, 1, sa * 0.3); }
    }
    for (let i = 0; i < S; i++) for (let q = 0; q < 2; q++) { const p = b + i * 3 + q; idx.push(p, p + 3, p + 1, p + 1, p + 3, p + 4); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setIndex(idx);
  return g;
}
export class Grass {
  // cfg — уровень травы из GRASS_LEVELS (post.js): радиус, плотность, предел
  constructor(scene, world, cfg, gfx, receiveShadow = true) {
    this.world = world;
    this.dry = world.def.theme === 'winter' || !!world.desert;
    this.enabled = !!cfg;
    if (!cfg) return;
    this.R = cfg.r; this.density = cfg.d * (world.desert ? 0.7 : this.dry ? 0.35 : 1); this.cap = cfg.cap;
    // Пучок: три пересекающиеся карточки, верх каждой слегка отогнут наружу
    const g = new THREE.BufferGeometry();
    const pos = [], uv = [], nor = [], idx = [];
    const hw = this.dry ? 0.36 : 0.52, off = this.dry ? 0 : 0.17;
    for (let k = 0; k < 3; k++) {
      const a = (k / 3) * Math.PI * (off ? 2 : 1) + 0.2, cx = Math.cos(a) * hw, cz = Math.sin(a) * hw, sd = off ? 1 : k - 1 || 0.6, ox = -Math.sin(a) * sd * 0.1, oz = Math.cos(a) * sd * 0.1, bx = -Math.sin(a) * off, bz = Math.cos(a) * off;
      const b = pos.length / 3;
      for (let j = 0; j < 3; j++) {
        const t = j / 2, q = t * t;
        for (const s of [-1, 1]) { pos.push(cx * s + ox * q + bx, t * (off ? 0.5 : 0.6) - q * 0.02, cz * s + oz * q + bz); uv.push(s * 0.5 + 0.5, t); nor.push(0, 1, 0); }
      }
      for (let j = 0; j < 2; j++) { const p = b + j * 2; idx.push(p, p + 1, p + 3, p, p + 3, p + 2); }
    }
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    g.setIndex(idx);
    // Ламберт дешевле PBR, а для травы разницы не видно
    this.aType = new THREE.InstancedBufferAttribute(new Float32Array(this.cap), 1);
    g.setAttribute('aType', this.aType);
    const akey = 'atlas' + (this.dry ? 1 : 0);
    const mat = new THREE.MeshLambertMaterial({ map: gfx.cache[akey] || (gfx.cache[akey] = grassAtlas(this.dry, gfx.texK < 1 ? 256 : 512)), alphaTest: 0.45, side: THREE.DoubleSide });
    mat.alphaToCoverage = gfx.msaa; mat.defines = { CLOUDS: gfx.q >= 1 ? 1 : 0 };
    this.uCam = { value: new THREE.Vector3() };
    this.uR = { value: this.R };
    const time = gfx.time;
    mat.onBeforeCompile = (sh) => {
      sh.uniforms.uTime = time; sh.uniforms.uCam = this.uCam; sh.uniforms.uR = this.uR; sh.uniforms.uWind = gfx.wind; sh.uniforms.uCloud = gfx.cloud; sh.uniforms.uNoise = { value: gfx.noise };
      // Нормаль травинки всегда «вверх» с обеих сторон: иначе изнанка у Ламберта получается чёрной
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying vec2 vSpot;' + CLOUD_PARS)
        .replace('#include <lights_lambert_pars_fragment>', THIN_LIGHT(0.2, 0.38))
        .replace('#include <normal_fragment_begin>', THREE.ShaderChunk.normal_fragment_begin.replaceAll('normal *= faceDirection;', ''))
        .replace('#include <lights_fragment_end>', CLOUD_APPLY('vSpot'));
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nuniform float uTime; uniform float uWind; uniform vec3 uCam; uniform float uR; attribute float aType; varying vec2 vSpot;')
        .replace('#include <uv_vertex>', '#include <uv_vertex>\nvMapUv = vMapUv * 0.5 + vec2(mod(aType, 2.0), floor(aType * 0.5)) * 0.5;')
        .replace('#include <begin_vertex>', `#include <begin_vertex>
          vec3 ip = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]);
          float gd = distance(ip.xz, uCam.xz);
          float fade = 1.0 - smoothstep(uR * 0.65, uR, gd);
          transformed.y *= fade;
          float hh = max(transformed.y, 0.0);
          // Порывы бегут по полю волнами; рядом с бойцом стебли раздвигаются
          float gust = 0.5 + 0.5 * sin(uTime * 0.9 - ip.x * 0.085 - ip.z * 0.05);
          float wv = (sin(uTime * 1.7 + ip.x * 0.31 + ip.z * 0.23) + 0.5 * sin(uTime * 3.7 + ip.x * 0.9 + ip.z * 1.3)) * (0.5 + 0.7 * gust) + gust * 0.9;
          float bend = hh * hh * 1.7 * uWind;
          vec2 away = ip.xz - uCam.xz; float near = 1.0 - smoothstep(0.35, 1.1, length(away));
          transformed.x += wv * 0.075 * bend; transformed.z += wv * 0.042 * bend; transformed.y -= near * hh * 0.45;
          vSpot = ip.xz;`);
    };
    mat.customProgramCacheKey = () => 'grass';
    const field = (geo, cap, type) => {
      const m = new THREE.InstancedMesh(geo, mat, cap);
      m.count = 0; m.frustumCulled = false; m.receiveShadow = receiveShadow;
      m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3), 3);
      m.aType = type;
      return m;
    };
    this.mesh = new THREE.Group();
    this.tufts = field(g, this.cap, this.aType);
    this.mesh.add(this.tufts);
    if (!this.dry) {
      // Папоротник — розетка из выгнутых вай
      const fg = fernGeo(cfg.r >= 40), cap = Math.round(this.cap * 0.25), t = new THREE.InstancedBufferAttribute(new Float32Array(cap).fill(3), 1);
      fg.setAttribute('aType', t);
      this.ferns = field(fg, cap, null);
      this.mesh.add(this.ferns);
    }
    scene.add(this.mesh);
    this.chunks = new Map();
    this.cx = 1e9; this.cz = 1e9;
    this.CS = 10;
  }
  chunk(i, j) {
    const key = i * 1000 + j;
    let ch = this.chunks.get(key);
    if (ch) return ch;
    const w = this.world, CS = this.CS, r = rng((i * 73856093) ^ (j * 19349663));
    const n = Math.round(CS * CS * this.density);
    const mats = [], cols = [], types = [], fm = [], fc = [];
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), p = new THREE.Vector3(), s = new THREE.Vector3();
    for (let k = 0; k < n; k++) {
      const x = i * CS + r() * CS, z = j * CS + r() * CS;
      const gw = w.grassAt(x, z);
      if (gw < 0.35 || r() > gw) continue;
      const y = w.height(x, z);
      if (w.groundAt(x, z, y + 0.3) > y + 0.1 || w.roofed(x, z, y)) continue;
      // Вид травы: высокая растёт куртинами, цветы — полянами, папоротник — в лесу
      const type = w.coverAt(x, z, r());
      const fern = type === 3 && !this.dry, sc = (0.55 + r() * 0.65) * (fern ? 1.25 : type === 3 ? 1.2 : 1);
      const sh = type === 1 ? 1.7 : type === 2 ? 1.15 : 1;
      e.set((r() - 0.5) * 0.2, r() * Math.PI * 2, (r() - 0.5) * 0.2);
      q.setFromEuler(e);
      m4.compose(p.set(x, y - 0.04, z), q, s.set(sc, sc * (0.8 + r() * 0.6) * sh, sc));
      // Основание пучка ложится по склону, стебли остаются вертикальными
      const E = m4.elements, gx = clamp((w.height(x + 0.4, z) - w.height(x - 0.4, z)) / 0.8, -1.2, 1.2), gz = clamp((w.height(x, z + 0.4) - w.height(x, z - 0.4)) / 0.8, -1.2, 1.2);
      for (let c = 0; c < 9; c += 4) if (c !== 4) E[c + 1] += gx * E[c] + gz * E[c + 2];
      if (fern) { const t = w.tintAt(x, z), v = 0.9 + r() * 0.4; fm.push(...m4.elements); fc.push(t[0] * v * 0.9, t[1] * v, t[2] * v * 0.9); continue; }
      mats.push(...m4.elements);
      types.push(type);
      const v = 0.75 + r() * 0.35;
      if (type === 2 && !this.dry) cols.push(0.68 * v, 0.68 * v, 0.68 * v); // у цветов свои краски
      else { const t = w.tintAt(x, z); cols.push(t[0] * v, t[1] * v, t[2] * v); }
    }
    ch = { mats: new Float32Array(mats), cols: new Float32Array(cols), types: new Float32Array(types), fm: new Float32Array(fm), fc: new Float32Array(fc) };
    this.chunks.set(key, ch);
    return ch;
  }
  // Трава в области пересчитывается (после взрыва её там меньше или нет вовсе)
  invalidate(x, z, r) {
    if (!this.enabled) return;
    const CS = this.CS;
    for (let j = Math.floor((z - r) / CS); j <= Math.floor((z + r) / CS); j++) {
      for (let i = Math.floor((x - r) / CS); i <= Math.floor((x + r) / CS); i++) this.chunks.delete(i * 1000 + j);
    }
    this.cx = 1e9;
  }
  update(cam) {
    if (!this.enabled) return;
    this.uCam.value.copy(cam);
    const cx = Math.floor(cam.x / this.CS), cz = Math.floor(cam.z / this.CS);
    const first = Math.abs(cx - this.cx) + Math.abs(cz - this.cz) > 3; // высадка, скачок камеры
    if (cx === this.cx && cz === this.cz && !this.pending) return;
    this.cx = cx; this.cz = cz;
    const rr = Math.ceil(this.R / this.CS);
    const T = this.tufts, F = this.ferns, M = T.instanceMatrix.array, C = T.instanceColor.array;
    // Новые квадраты засеваем по три за кадр, чтобы бег по полю не дёргался; они ещё за границей видимости травы
    let n = 0, f = 0, left = first ? 1e9 : 3;
    this.pending = false;
    for (let dj = -rr; dj <= rr; dj++) for (let di = -rr; di <= rr; di++) {
      if (Math.hypot(di, dj) > rr + 0.8) continue;
      if (!this.chunks.has((cx + di) * 1000 + cz + dj) && Math.hypot(di, dj) > 1.5 && left-- <= 0) { this.pending = true; continue; }
      const ch = this.chunk(cx + di, cz + dj);
      if (F) { const k = Math.min(ch.fc.length / 3, F.instanceMatrix.count - f); if (k > 0) { F.instanceMatrix.array.set(ch.fm.subarray(0, k * 16), f * 16); F.instanceColor.array.set(ch.fc.subarray(0, k * 3), f * 3); f += k; } }
      const cnt = ch.cols.length / 3;
      const take = Math.min(cnt, this.cap - n);
      if (take <= 0) continue;
      M.set(ch.mats.subarray(0, take * 16), n * 16);
      C.set(ch.cols.subarray(0, take * 3), n * 3);
      this.aType.array.set(ch.types.subarray(0, take), n);
      n += take;
    }
    const send = (a, k) => { a.clearUpdateRanges(); a.addUpdateRange(0, Math.max(1, k) * a.itemSize); a.needsUpdate = true; };
    T.count = n; T.visible = n > 0;
    send(T.instanceMatrix, n); send(T.instanceColor, n); send(this.aType, n);
    if (F) { F.count = f; F.visible = f > 0; send(F.instanceMatrix, f); send(F.instanceColor, f); }
  }
}
