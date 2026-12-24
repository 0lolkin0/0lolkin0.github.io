// Главный модуль: меню, подготовка матча, игровой цикл, режимы «Захват» и «Схватка», камера и экраны
import * as THREE from './three.module.min.js';
import { World, PLAY, HALF } from './world.js';
import { MAPS, MAP_LIST, themeAt, timeName, isTime } from './maps.js';
import { Effects } from './effects.js';
import { GameAudio } from './audio.js';
import { Soldier } from './soldier.js';
import { SoldierRenderer } from './troops.js';
import { BotBrain } from './ai.js';
import { Tank, Biplane, arcPitch, shellGrav } from './vehicles.js';
import { Airship, AirshipModel } from './airship.js';
import { Plane, Chutes } from './aircraft.js';
import { Combat } from './combat.js';
import { ViewModel } from './viewmodel.js';
import { loadArsenal, gunMeta } from './arsenal.js';
import { loadHands } from './hands.js';
import { fillGuns } from './models.js';
import { Input } from './input.js';
import { Hud } from './hud.js';
import { Gfx, makeSky, Grass } from './gfx.js';
import { Litter } from './litter.js';
import { Post, GFX_PRESETS, GFX_KEYS, SHADOW_LEVELS, GRASS_LEVELS, TONE, needsPost, LAYER_NO_GBUFFER, LAYER_FOLIAGE } from './post.js';
import { View } from './lod.js';
import { Assault } from './modes.js';
import { Kits } from './elites.js';
import { Horse, HorseRenderer } from './cavalry.js';
import { ICONS } from './icons.js';
import { TEAMS, dressTeams, CLASSES, CLASS_BY_ID, DIFFICULTY, NAMES, SQUAD_NAMES, SCORE, DEFAULT_SETTINGS, MATCH_LENGTH, rankFor, WEAPONS, GADGETS, SIGHTS, GRENADE_TYPES, MODE_NAMES, MODE_DESC, TIPS } from './config.js';
import { clamp, lerp, angleDiff, yawTo, DEG, TAU, rand, pick, dirFromYawPitch, fmtTime, smoothstep } from './util.js';

const $ = (id) => document.getElementById(id);
const nextFrame = () => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok)));
const SAVE_KEY = 'front1918-save';
const params = new URLSearchParams(location.search);
const AUTOPLAY = params.has('autoplay');
const FIX_HINT = { kind: 'fix', key: 'R', label: 'Починить машину (держать)' };
// Запуск как приложение для ПК (Electron): своё окно, без установки PWA и сервис-воркера
const DESKTOP = params.has('desktop') || /Electron/.test(navigator.userAgent);
const SPEED = clamp(parseFloat(params.get('speed')) || 1, 0.1, 20);

// Поле зрения при заданной кратности
const zoomFov = (fov, zoom) => (2 * Math.atan(Math.tan((fov * Math.PI) / 360) / zoom) * 180) / Math.PI;

function loadSave() {
  try { return JSON.parse(localStorage.getItem(SAVE_KEY)) || {}; } catch (_) { return {}; }
}
const _v = new THREE.Vector3(), _v2 = new THREE.Vector3(), _d = new THREE.Vector3();
const _wc = new THREE.Color();
// До какого расстояния (м) деревья и солдаты рисуются подробными моделями — по настройке «Детализация вдали»
const TREE_NEAR = [30, 45, 65, 110], SOLDIER_NEAR = [12, 20, 32, 60];

class Game {
  constructor() {
    this.save = loadSave();
    this.save.xp ||= 0;
    this.save.totals ||= { matches: 0, wins: 0, kills: 0, deaths: 0, revives: 0, caps: 0 };
    this.settings = { ...DEFAULT_SETTINGS, ...(this.save.settings || {}) };
    if (params.get('map')) this.settings.map = params.get('map');
    if (!MAPS[this.settings.map]) this.settings.map = 'field';
    this.save.sights ||= {};
    this.save.loadout ||= {};
    if (!GRENADE_TYPES.some((t) => t.id === this.save.nade)) this.save.nade = 'frag';
    this.touch = matchMedia('(pointer: coarse)').matches;
    const canvas = $('game');
    // Просим у системы мощную (дискретную) видеокарту; в приложении для ПК это ещё и закреплено флагами запуска
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance', stencil: false });
    this.gpuName = this.detectGpu();
    this.initGfxSettings();
    this.quality = this.g().base;
    this.renderer.autoClear = false;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.gfx = new Gfx(this.renderer, this.quality, this.g().tex);
    this.camera = new THREE.PerspectiveCamera(75, innerWidth / innerHeight, 0.1, 700);
    this.camera.rotation.order = 'YXZ';
    this.audio = new GameAudio();
    this.audio.setVolume(this.settings.volume);
    this.viewmodel = new ViewModel(this.gfx);
    this.viewmodel.mainCam = this.camera;
    this.input = new Input(this);
    this.hud = new Hud(this);
    this.state = 'menu';
    this.running = false;
    this.time = 0;
    this.shakeK = 0;
    this.viewYaw = 0;
    this.view = new View();
    this.fpsAcc = 0; this.fpsN = 0; this.fpsT = 0;
    this.applyQuality();
    this.setupIcons();
    $('fps').hidden = !this.settings.showFps;
    this.bindUI();
    window.addEventListener('resize', () => this.resize());
    document.addEventListener('pointerlockchange', () => {
      if (!document.pointerLockElement && this.state === 'play' && !this.input.touchMode && this.player && this.player.state === 'alive' && !AUTOPLAY && !this.unlocking) this.pause(true);
      this.unlocking = false;
      this.updatePcHint();
    });
    document.addEventListener('visibilitychange', () => { if (document.hidden && this.state === 'play') this.pause(true); });
    this.resize();
    this.prepareWorld(MAPS[this.settings.map]);
    this.warmUp();
    this.renderMenu();
    this.last = performance.now();
    requestAnimationFrame((t) => this.loop(t));
    if (AUTOPLAY) setTimeout(() => this.startMatch(), 300);
  }

  // ---------- Качество графики ----------
  // Название видеокарты, на которой реально идёт отрисовка (видно в настройках)
  detectGpu() {
    try {
      const gl = this.renderer.getContext();
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      const s = ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
      return String(s || '').replace(/^ANGLE \(/, '').replace(/\)$/, '').replace(/ Direct3D.*$/, '').replace(/, D3D1\d.*$/, '');
    } catch (_) { return ''; }
  }
  get discreteGpu() { return /nvidia|geforce|rtx|gtx|quadro|radeon rx|radeon pro|arc a\d/i.test(this.gpuName); }
  // Встроенная в процессор видеокарта (или программная отрисовка): тяжёлые эффекты ей не по силам
  get weakGpu() { return !this.discreteGpu && /intel|iris|\buhd\b|radeon(\(tm\))? (vega \d+ )?graphics|swiftshader|llvmpipe|basic render/i.test(this.gpuName); }
  g() { return this.settings.gfx; }
  // Настройки графики: пресет (низкий … эпик) и отдельные параметры; старые сохранения переводим на новую схему
  initGfxSettings() {
    const st = this.settings;
    let g = st.gfx && typeof st.gfx === 'object' ? { ...st.gfx } : null;
    const q = params.get('quality') || (!g && st.quality && st.quality !== 'auto' ? st.quality : null);
    if (q && GFX_PRESETS[q]) g = { preset: q, ...GFX_PRESETS[q] };
    if (!g || (!GFX_PRESETS[g.preset] && g.preset !== 'custom')) {
      const p = this.touch || this.weakGpu ? 'medium' : this.discreteGpu ? 'ultra' : 'high';
      g = { preset: p, ...GFX_PRESETS[p] };
    }
    // Готовый уровень мог измениться с прошлой версии — берём его свежие значения; «Свой» не трогаем
    if (GFX_PRESETS[g.preset]) g = { preset: g.preset, ...GFX_PRESETS[g.preset] };
    for (const k of GFX_KEYS) if (g[k] === undefined) g[k] = (GFX_PRESETS[g.preset] || GFX_PRESETS.high)[k];
    st.gfx = g;
  }
  // Масштаб разрешения: 100% — родное разрешение экрана, больше — суперсэмплинг, «Авто» — подстраивается под FPS
  resScale() {
    const r = this.g().res;
    if (r === 'auto') return this.drs || 1;
    const v = parseFloat(r) / 100;
    return v >= 0.4 && v <= 2 ? v : 1;
  }
  // Свет и погода карты для пост-обработки
  postEnv() {
    const T = this.world.theme;
    return {
      sunDir: this.sunDir.clone(), sunCol: new THREE.Color(T.sun).multiplyScalar(T.air ?? 1), fogCol: new THREE.Color(T.fog),
      skyTop: new THREE.Color(T.skyTop), skyHor: new THREE.Color(T.skyHorizon),
      wet: T.weather === 'rain' ? 1 : 0, rain: T.weather === 'rain', grade: T.grade, fogDensity: T.fogDensity ?? (T.weather === 'snow' ? 0.006 : 0.0045),
    };
  }
  // ---------- Погода ----------
  // Погода меняется по ходу боя: приходит фронт — туман густеет, дождь переходит в ливень (снег — в метель),
  // темнеет, усиливается ветер, а бойцы видят хуже. Потом снова проясняется
  initWeather() {
    const T = this.world.theme;
    this.wx = {
      k: 0.15, to: 0.15, t: rand(50, 85), kind: T.weather === 'rain' ? 0 : T.weather === 'snow' ? 1 : T.weather === 'sand' ? 3 : 2,
      skyTop: new THREE.Color(T.skyTop), skyHor: new THREE.Color(T.skyHorizon), fog: new THREE.Color(T.fog), sun: new THREE.Color(T.sun),
      cover: T.cloudCover ?? 0.45, wind: T.wind ?? (T.weather === 'rain' ? 1.25 : 1),
    };
    this.applyWeather();
  }
  updateWeather(dt) {
    const x = this.wx;
    if (!x) return;
    x.t -= dt;
    if (x.t <= 0) {
      const front = x.to < 0.4;
      x.to = front ? rand(0.7, 1) : rand(0, 0.18);
      x.t = front ? rand(75, 120) : rand(70, 110);
      this.hud.announce([['Надвигается ливень', 'Дождь стихает'], ['Начинается метель', 'Метель стихает'], ['Опускается густой туман', 'Туман рассеивается'], ['Надвигается песчаная буря', 'Буря стихает']][x.kind][front ? 0 : 1], !front);
    }
    if (x.k !== x.to) {
      x.k += clamp(x.to - x.k, -dt / 28, dt / 28);
      this.applyWeather();
    }
  }
  applyWeather() {
    const x = this.wx, T = this.world && this.world.theme;
    if (!x || !T || !this.scene) return;
    const k = x.k, s = smoothstep(0.15, 1, k), sand = x.kind === 3;
    const fogMul = 0.8 + (x.kind === 2 ? 1.5 : sand ? 4.6 : 2.3) * Math.pow(k, 1.2);
    this.scene.fog.near = T.fogNear * lerp(1.1, sand ? 0.06 : 0.35, k);
    this.scene.fog.far = T.fogFar * lerp(1.08, sand ? 0.24 : 0.42, k);
    this.sun.intensity = T.sunIntensity * 1.35 * (1 - 0.5 * s);
    this.hemi.intensity = T.hemiIntensity * 0.55 * (1 - 0.12 * s);
    // В пыли небо перестаёт быть голубым — и рассеянный свет становится песочным
    if (sand) { this.hemi.color.setHex(T.hemiSky).lerp(x.fog, s * 0.9); this.scene.environmentIntensity = 1 - 0.45 * s; }
    // Небо затягивает: облаков больше, солнце тускнеет, горизонт сливается с туманом
    const u = this.sky.material.uniforms;
    u.uTop.value.copy(x.skyTop).lerp(_wc.copy(x.fog).multiplyScalar(0.8), s * (sand ? 0.95 : 0.7));
    u.uHorizon.value.copy(x.skyHor).lerp(x.fog, s * (sand ? 1 : 0.85));
    u.uSun.value.copy(x.sun).multiplyScalar(1 - 0.85 * s);
    u.uCover.value = x.cover + (sand ? 0.3 : -0.25) * s;
    this.gfx.wind.value = x.wind * (0.85 + 0.9 * s);
    if (this.effects && this.effects.weather) this.effects.weather.setIntensity(x.kind === 2 ? 0.55 + 0.45 * s : sand ? 0.06 + 0.94 * s : lerp(0.32, 1, k), 1 + 1.4 * s);
    if (this.effects) {
      this.effects.veil = sand ? s : 0;
      this.effects.fx.sunlight(1 - 0.8 * s);
      this.effects.fx.wind.set(0.75, 0.3).multiplyScalar(this.gfx.wind.value);
    }
    if (this.post) this.post.setWeather(fogMul, 1 - 0.7 * s, 1);
    // В тумане и ливне боты замечают врага с меньшего расстояния
    this.viewW = this.viewK = (1 - (sand ? 0.55 : 0.42) * s) * (T.view ?? 1);
  }
  // Объекты без нормалей в G-буфере (небо, частицы, трава, листва с прозрачными краями) — на отдельный слой
  markLayers() {
    if (!this.scene) return;
    this.scene.traverse((o) => {
      if (o.isLight) return;
      const m = o.material;
      if (m && m.foliage) o.layers.set(LAYER_FOLIAGE);
      else if (o.isPoints || o.isLine || o === this.sky || o.name === 'litter' || (m && !Array.isArray(m) && (m.alphaTest > 0 || m.transparent || m.isShaderMaterial))) o.layers.set(LAYER_NO_GBUFFER);
    });
    for (const l of [LAYER_NO_GBUFFER, LAYER_FOLIAGE]) {
      this.camera.layers.enable(l);
      if (this.sun) this.sun.shadow.camera.layers.enable(l);
    }
  }
  applyQuality() {
    const o = this.g();
    this.quality = o.base;
    this.gfx.setQuality(o.base, o.aa.startsWith('msaa') || !needsPost(o));
    this.drs = this.drs || 1;
    const S = SHADOW_LEVELS[o.shadows] || null;
    this.shadowCfg = S;
    const tone = TONE[o.tone] || TONE.aces;
    this.renderer.toneMapping = this.effects && this.effects.night && !needsPost(o) ? THREE.CustomToneMapping : tone.map;
    this.renderer.toneMappingExposure = tone.exp * (this.world?.theme.grade?.exp ?? 1);
    this.applyPixelRatio();
    this.renderer.shadowMap.enabled = !!S;
    this.renderer.shadowMap.type = S && S.soft ? THREE.PCFSoftShadowMap : THREE.PCFShadowMap;
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.shadowMap.needsUpdate = true;
    if (this.sun) {
      this.sun.castShadow = !!S;
      if (S && this.sun.shadow.mapSize.x !== S.size) {
        this.sun.shadow.mapSize.set(S.size, S.size);
        if (this.sun.shadow.map) { this.sun.shadow.map.dispose(); this.sun.shadow.map = null; }
      }
      const R = S ? S.r : 40, sc = this.sun.shadow.camera;
      sc.left = -R; sc.right = R; sc.top = R; sc.bottom = -R; sc.updateProjectionMatrix();
      this.scene.traverse((ob) => { if (ob.material) [].concat(ob.material).forEach((m) => (m.needsUpdate = true)); });
    }
    if (this.post) { this.post.dispose(); this.post = null; }
    if (this.scene && this.world && needsPost(o)) this.post = new Post(this.renderer, this.scene, this.camera, this.viewmodel.scene, this.viewmodel.camera, o, this.postEnv(), this.gfx);
    if (this.effects) this.effects.attach(this.post, this.camera);
    this.applyWeather();
    if (this.scene && this.world) {
      if (this.grass && this.grass.mesh) this.scene.remove(this.grass.mesh);
      this.grass = new Grass(this.scene, this.world, GRASS_LEVELS[o.grass] || null, this.gfx, (o.shadows || 0) >= 2);
      if (this.litter && this.litter.group) this.scene.remove(this.litter.group);
      this.litter = new Litter(this.scene, this.world, o.grass | 0, this.gfx, (o.shadows || 0) >= 2);
      if (this.effects) this.effects.setLights(o.lights || 3);
      this.markLayers();
    }
    $('mood').hidden = !!this.post;
    this.resize();
  }
  applyPixelRatio() {
    const dpr = window.devicePixelRatio || 1;
    const pr = Math.min(dpr, [1, 1.25, 2, 2][this.quality] ?? 2) * this.resScale();
    if (Math.abs(this.renderer.getPixelRatio() - pr) < 0.01) return;
    this.renderer.setPixelRatio(pr);
    if (this.post) this.post.setSize(this.renderer);
  }
  // Раз в секунду: средний кадр → FPS на экран; при разрешении «Авто» — подстраиваем его (но не ниже 70%)
  perfTick(dt) {
    this.fpsAcc += dt; this.fpsN++;
    if (this.fpsAcc < 1) return;
    const fps = this.fpsN / this.fpsAcc;
    this.fpsAcc = 0; this.fpsN = 0;
    this.fps = fps;
    if (this.settings.showFps) $('fps').textContent = Math.round(fps) + ' FPS · ' + Math.round(this.renderer.getPixelRatio() * 100) + '%';
    if (this.state !== 'play') return;
    // Кадров мало уже десять секунд подряд — один раз подсказываем, что сделать. Сами картинку не портим
    this.slowT = fps < (this.touch ? 24 : 32) ? (this.slowT || 0) + 1 : 0;
    if (this.slowT >= 10 && !this.slowTold && !AUTOPLAY && this.g().preset !== 'low') {
      this.slowTold = true;
      this.hud.announce(`Мало кадров: ${Math.round(fps)} в секунду`, undefined, !this.touch && this.weakGpu
        ? 'Игра идёт на встроенной видеокарте. Включите мощную: Параметры Windows → Дисплей → Графика'
        : 'Плавнее станет, если выбрать уровень ниже: Пауза → Настройки → Графика');
    }
    if (this.g().res !== 'auto') return;
    const old = this.drs;
    if (fps < 45) this.drs = Math.max(0.7, this.drs - 0.05);
    else if (fps > 57 && this.drs < 1) this.drs = Math.min(1, this.drs + 0.05);
    if (this.drs !== old) this.applyPixelRatio();
  }
  resize() {
    const w = innerWidth, h = innerHeight;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.hud.resize();
    if (this.post) this.post.setSize(this.renderer);
    $('rotate').hidden = !(this.touch && h > w && this.state !== 'menu');
    if (this.state === 'deploy') this.drawDeployMap();
  }

  // ---------- Мир ----------
  // Время суток для карты: выбранное в меню или случайное. Случайное держится, пока карта не сыграна
  timeFor(def) {
    const want = params.get('time') || (AUTOPLAY ? 'day' : this.settings.time), r = Math.random();
    if (isTime(want)) return want;
    if (!this.roll || this.roll.def !== def) this.roll = { def, time: r < 0.45 ? 'day' : r < 0.75 ? 'dusk' : 'night' };
    return this.roll.time;
  }
  prepareWorld(def) {
    const time = this.timeFor(def);
    // Карту, побывавшую в бою (воронки, руины, поваленные деревья), строим заново
    if (this.world && this.world.def === def && this.world.time === time && !this.worldUsed) return;
    this.worldUsed = false;
    this.freeWorld();
    this.wx = null;
    const scene = (this.scene = new THREE.Scene());
    const T = themeAt(def.theme, time);
    dressTeams(def.theme);
    this.gfx.setTheme(def.theme, T);
    this.world = new World(def, this.quality, this.gfx, time);
    scene.add(this.world.group);
    scene.fog = new THREE.Fog(T.fog, T.fogNear, T.fogFar);
    scene.background = new THREE.Color(T.fog);
    this.hemi = new THREE.HemisphereLight(T.hemiSky, T.hemiGround, T.hemiIntensity * 0.55);
    this.sun = new THREE.DirectionalLight(T.sun, T.sunIntensity * 1.35);
    this.sunDir = new THREE.Vector3(...T.sunDir).normalize();
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.05;
    this.sun.shadow.camera.near = 1; this.sun.shadow.camera.far = 400;
    scene.add(this.hemi, this.sun, this.sun.target);
    this.sky = makeSky(T, this.quality);
    scene.add(this.sky);
    // Отражения и рассеянный свет от неба
    const pm = new THREE.PMREMGenerator(this.renderer);
    const envScene = new THREE.Scene();
    const envSky = makeSky(T, 1);
    envSky.material.uniforms.uGround.value.setHex(T.hemiGround); // снизу отражается земля, а не туман
    envScene.add(envSky);
    if (this.envRT) this.envRT.dispose();
    this.envRT = pm.fromScene(envScene, 0.02, 1, 600);
    pm.dispose();
    scene.environment = this.envRT.texture;
    this.viewmodel.setEnv(this.world, this.envRT.texture);
    this.effects = new Effects(scene, this.quality, def.theme, T);
    this.effects.world = this.world; this.effects.fires = this.world.fires;
    this.effects.onStar = (x, y, z) => { if (this.state === 'play') this.audio.pop(x, y + 20, z); };
    if (this.effects.weather) this.effects.weather.setWorld(this.world, this.gfx);
    this.gfx.wind.value = T.wind ?? (T.weather === 'rain' ? 1.25 : 1);
    // Разрушения: обломки, пыль и звук; штабель снарядов детонирует с задержкой
    this.booms = [];
    this.world.onDestroy = (pc, fx, fz) => {
      if (this.effects.weather) this.effects.weather.touch(pc.x, pc.z, pc.rad + 1);
      this.effects.shatter(pc, fx, fz);
      this.audio.crash(pc.x, pc.y0, pc.z, pc.strength >= 3 || !!pc.roofPiece);
      if (pc.explosive) this.booms.push({ x: pc.x, y: pc.y0 + 0.4, z: pc.z, t: 0.25 + Math.random() * 0.3 });
    };
    // Обрушения: пыль и гул, под завалом гибнут, дождь и снег узнают, что крыши больше нет
    this.world.fx = this.effects; this.world.sfx = this.audio;
    this.world.onRoof = (x, z, r) => { if (this.effects.weather) this.effects.weather.touch(x, z, r); };
    this.world.onCrush = (x, y, z, r, dmg, by) => {
      const c = this.camera.position, d = Math.hypot(c.x - x, c.y - y, c.z - z);
      if (d < 45 && dmg > 50) this.shake(Math.min(0.55, (1 - d / 45) * dmg / 160));
      if (!this.running) return;
      for (const s of this.soldiers) if (s.state !== 'dead' && !s.inside && (s.pos.x - x) ** 2 + (s.pos.z - z) ** 2 < r * r && s.pos.y < y + 2.2 && s.pos.y > y - 1.5) this.combat.damage(s, dmg, by && by.team !== s.team ? by : null, 'rubble', false, s.pos.x - x, s.pos.z - z, true);
      for (const v of this.tanks) if (v.alive && dmg > 90 && (v.pos.x - x) ** 2 + (v.pos.z - z) ** 2 < (r + 1) ** 2) v.damage(dmg * 0.35, by && by.team !== v.team ? by : null);
    };
    this.world.onTreeFall = (t, landed) => {
      this.audio.treeFall(t.x, t.y, t.z, landed);
      if (!landed) return;
      const hx = t.x + t.fall.dx * 4.5 * t.s, hz = t.z + t.fall.dz * 4.5 * t.s, hy = this.world.height(hx, hz) + 0.3;
      for (let i = 0; i < 7; i++) this.effects.dust(hx + rand(-1.6, 1.6), hy, hz + rand(-1.6, 1.6), 1.5);
    };
    this.world.onCrater = (x, z, R, deform) => {
      if (this.grass) this.grass.invalidate(x, z, R);
      if (this.litter) this.litter.invalidate(x, z, R);
      if (this.effects.weather) this.effects.weather.touch(x, z, R + 1);
      if (!deform) return;
      // Тела и ящики не висят над новой воронкой
      for (const s of this.soldiers) if (s.state !== 'alive' && (s.pos.x - x) ** 2 + (s.pos.z - z) ** 2 < R * R) s.onGround = false;
      if (this.combat) for (const d of this.combat.deployables) {
        if ((d.x - x) ** 2 + (d.z - z) ** 2 < R * R) { d.y = this.world.groundAt(d.x, d.z, d.y + 1); d.mesh.position.y = d.y; }
      }
    };
    this.effects.brass.onBounce = (x, y, z) => { const c = this.camera.position; if ((c.x - x) ** 2 + (c.z - z) ** 2 < 25) this.audio.casing(); };
    for (const sm of this.world.smokers) this.effects.emitters.push({ size: 1, ...sm });
    this.soldierR = new SoldierRenderer(scene, 20, this.gfx);
    this.horseR = new HorseRenderer(scene, 6, this.gfx);
    this.flagObjs = this.world.def.flags.map((f, i) => this.makeFlag(f, this.world.flagPoles[i]));
    this.hqCloth = this.world.hqBanners.map((b) => this.makeCloth(b.x, b.y, b.z, 2.6, 1.6));
    this.planes = [new Biplane(this, 0, 0), new Biplane(this, 1, Math.PI)];
    this.ships = [0, 1].map((t) => new AirshipModel(scene, this.gfx, t, T.time === 'night'));
    this.chutes = new Chutes(scene, this.gfx);
    this.combat = new Combat(this);
    this.soldiers = [];
    this.vehicles = [];
    this.tanks = []; this.horses = []; this.aircraft = [];
    this.flags = []; this.activeFlags = []; this.assault = null;
    this.applyQuality();
  }
  // Память видеокарты от прошлой карты освобождаем сразу, не дожидаясь сборщика мусора (важно на телефонах)
  freeWorld() {
    if (!this.scene) return;
    this.scene.traverse((o) => {
      if (o.geometry) o.geometry.dispose();
      if (o.isInstancedMesh) o.dispose();
    });
    if (this.sun && this.sun.shadow.map) { this.sun.shadow.map.dispose(); this.sun.shadow.map = null; }
    if (this.gfx.roof.value) { this.gfx.roof.value.dispose(); this.gfx.roof.value = null; }
  }
  // Шейдеры собираем заранее и все сразу: видеодрайвер делает это в несколько потоков, а меню и экран загрузки не замирают.
  // Пока не готово, сцену не рисуем — иначе первый кадр ждал бы каждый шейдер по очереди
  warmUp() {
    const run = (this.warmRun = (this.warmRun || 0) + 1);
    const r = this.renderer, jobs = [];
    this.warm = false;
    try {
      r.setRenderTarget(this.post ? this.post.ms : null);
      jobs.push(r.compileAsync(this.scene, this.camera), r.compileAsync(this.viewmodel.scene, this.viewmodel.camera));
      if (this.post) jobs.push(...this.post.compile());
    } catch (e) { console.warn('compile', e); }
    r.setRenderTarget(null);
    const limit = new Promise((ok) => setTimeout(ok, 15000));
    return (this.ready = Promise.race([Promise.all(jobs), limit]).catch(() => {}).then(() => { if (run === this.warmRun) this.warm = true; }));
  }
  makeCloth(x, y, z, w = 1.9, h = 1.15, label = '') {
    const geo = new THREE.PlaneGeometry(w, h, 14, 5);
    geo.translate(w / 2, 0, 0);
    const mesh = new THREE.Mesh(geo, this.gfx.banner(label));
    mesh.position.set(x + 0.06, y, z);
    mesh.castShadow = true;
    this.scene.add(mesh);
    mesh.userData.base = Float32Array.from(geo.attributes.position.array);
    mesh.userData.w = w;
    return mesh;
  }
  makeFlag(f, pole) {
    const cloth = this.makeCloth(pole.x, pole.y + 7.8, pole.z, 2.2, 1.4, f.id);
    const pts = [];
    for (let i = 0; i < 110; i++) {
      const a = (i / 110) * TAU, x = f.x + Math.cos(a) * f.r, z = f.z + Math.sin(a) * f.r;
      pts.push(new THREE.Vector3(x, this.world.groundAt(x, z, this.world.height(x, z) + 0.6) + 0.12, z));
    }
    const ring = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: 0xe8e2d0, transparent: true, opacity: 0.4, depthWrite: false }));
    this.scene.add(ring);
    return { cloth, ring };
  }
  waveCloth(m, t, k = 1) {
    const pa = m.geometry.attributes.position, na = m.geometry.attributes.normal, b = m.userData.base, w = m.userData.w;
    for (let i = 0; i < pa.count; i++) {
      const x = b[i * 3], y = b[i * 3 + 1];
      const f = x / w;
      // Две волны бегут к свободному краю, полотнище провисает; нормали — из производной, чтобы складки ловили свет
      const a = x * 2.6 - t * 5 + y * 0.9, b2 = x * 6.1 - t * 8.3 - y * 1.7, A = 0.17 * f * k, B = 0.045 * f * k;
      pa.array[i * 3 + 2] = Math.sin(a) * A + Math.sin(b2) * B;
      pa.array[i * 3 + 1] = y - f * f * 0.14;
      const dx = Math.cos(a) * A * 2.6 + Math.sin(a) * 0.17 * k / w + Math.cos(b2) * B * 6.1, dy = Math.cos(a) * A * 0.9 - Math.cos(b2) * B * 1.7, l = 1 / Math.sqrt(dx * dx + dy * dy + 1);
      na.array[i * 3] = -dx * l; na.array[i * 3 + 1] = -dy * l; na.array[i * 3 + 2] = l;
    }
    pa.needsUpdate = na.needsUpdate = true;
  }
  relColor(team) {
    if (team < 0) return 0xe8e2d0;
    return team === this.player.team ? 0x3f6fb5 : 0xa33b31;
  }

  // ---------- Матч ----------
  async startMatch() {
    if (this.starting) return;
    this.starting = true;
    const st = this.settings;
    document.body.classList.remove('ended', 'downed');
    this.audio.init();
    this.goFullscreen();
    const def = MAPS[st.map];
    const t0 = performance.now();
    this.showLoading(def, st.mode);
    await nextFrame();
    const fresh = this.world.def !== def || this.worldUsed;
    this.prepareWorld(def);
    if (fresh) this.warmUp();
    await this.ready;
    // Экран загрузки не должен мелькнуть — даём прочитать совет
    if (!AUTOPLAY) await new Promise((ok) => setTimeout(ok, Math.max(0, 1200 - (performance.now() - t0))));
    this.starting = false;
    this.beginMatch(def);
    $('loadScr').hidden = true;
  }
  showLoading(def, mode) {
    const el = $('loadScr');
    $('loadName').textContent = def.name;
    const time = this.timeFor(def);
    $('loadMode').textContent = [MODE_NAMES[mode], def.place, timeName(def.theme, time)].filter(Boolean).join(' · ');
    $('loadDesc').textContent = def.desc;
    $('loadTip').textContent = pick(this.touch ? TIPS.filter((t) => !t.pc) : TIPS).text;
    el.dataset.theme = def.theme; el.dataset.time = time;
    el.hidden = false;
  }
  beginMatch(def) {
    const st = this.settings;
    this.worldUsed = true;
    this.roll = null; // к следующему бою время суток выпадет заново
    this.clearMatch();
    this.diff = DIFFICULTY[st.difficulty] || DIFFICULTY[1];
    this.playerAggro = [1.25, 1.12, 1.0][st.difficulty] || 1;
    this.mode = st.mode;
    const len = MATCH_LENGTH[st.length] || MATCH_LENGTH[1];
    const perTeam = clamp(st.bots | 0, 4, 20);
    this.maxTickets = this.mode === 'tdm' ? Math.round(len.tdm * perTeam / 12) : Math.round(len.tickets * perTeam / 12 / 10) * 10;
    this.teams = [0, 1].map(() => ({ tickets: this.maxTickets, airship: false }));
    this.timeLeft = len.time;
    this.time = 0;
    this.endT = 0;
    this.winner = -1;
    this.flags = this.mode === 'tdm' ? [] : this.world.def.flags.map((f, i) => ({
      ...f, active: true, owner: -1, control: 0, cnt: [0, 0], contested: false, pole: this.world.flagPoles[i], obj: this.flagObjs[i],
    }));
    this.activeFlags = this.flags;
    this.assault = null;
    for (const fo of this.flagObjs) { fo.cloth.visible = this.mode !== 'tdm'; fo.ring.visible = this.mode !== 'tdm'; }
    // Солдаты
    const pteam = st.team === 1 ? 1 : 0;
    this.soldiers = [];
    let id = 0;
    const names = [NAMES[0].slice().sort(() => Math.random() - 0.5), NAMES[1].slice().sort(() => Math.random() - 0.5)];
    const classPool = ['assault', 'assault', 'medic', 'medic', 'support', 'scout', 'assault', 'support', 'medic', 'scout'];
    for (let t = 0; t < 2; t++) {
      for (let i = 0; i < perTeam; i++) {
        const isPlayer = t === pteam && i === 0;
        const nm = isPlayer ? 'Вы' : names[t][i % names[t].length] + (i >= names[t].length ? ' ' + (i + 1) : '');
        const s = new Soldier(this, t, id++, nm, isPlayer);
        if (!isPlayer || AUTOPLAY) s.bot = new BotBrain(s, this);
        const cid = isPlayer ? (this.save.lastClass || 'assault') : classPool[(i + t * 3) % classPool.length];
        s.setClass(cid, isPlayer ? this.save.loadout[cid] : undefined);
        if (t === pteam && i >= 1 && i <= 3) s.squad = true;
        this.soldiers.push(s);
        if (isPlayer) { this.player = s; s.sights = this.save.sights; }
      }
    }
    if (this.mode === 'assault') {
      this.timeLeft = len.time * 0.5;
      this.maxTickets = Math.round(len.tickets * 0.62 * perTeam / 12 / 5) * 5;
      this.assault = new Assault(this, st.role === 'def' ? 1 - pteam : pteam, this.timeLeft);
      this.teams[this.assault.att].tickets = this.maxTickets;
    }
    this.squadName = pick(SQUAD_NAMES);
    // Техника: лёгкий танк у каждой стороны; в больших боях ещё броневик, а позже подходит тяжёлый танк
    this.tanks = [];
    for (let t = 0; t < 2; t++) {
      this.tanks.push(new Tank(this, t, this.world.def.tankSpawn[t], 'light'));
      if (perTeam >= 10) this.tanks.push(new Tank(this, t, this.vehSpawn(t, 'car'), 'car'));
    }
    // Стационарные орудия у флагов: пулемётные гнёзда и полевые пушки — ничьи, пока к ним не встал расчёт
    this.flags.forEach((f, i) => {
      const sp = this.emplacementSpot(f, i);
      if (sp) this.tanks.push(new Tank(this, -1, sp, i % 2 ? 'gun' : 'nest'));
    });
    // Самолёт у каждой стороны, а против чужого — зенитка у ближнего к штабу флага
    this.aircraft = perTeam >= 6 ? [new Plane(this, 0), new Plane(this, 1)] : [];
    if (this.aircraft.length) for (let t = 0; t < 2; t++) {
      const hq = this.world.def.hq[t], f = this.flags.slice().sort((a, b) => Math.abs(a.z - hq.z) - Math.abs(b.z - hq.z))[0];
      const sp = f && this.emplacementSpot(f, t + 2.6, 6, this.tanks.filter((k) => k.cfg.static).map((k) => k.pos), true);
      if (sp) this.tanks.push(new Tank(this, -1, sp, 'flak'));
    }
    for (const pl of this.planes) pl.mesh.visible = !this.aircraft.length;
    this.kits = new Kits(this);
    // Кони у штабов: по два на сторону, в малом бою — по одному
    this.horses = [];
    for (let t = 0; t < 2; t++) for (let i = 0; i < (perTeam >= 10 ? 2 : 1); i++) this.horses.push(new Horse(this, t, this.horseSpot(t, i), i * 2 + t + ((Math.random() * 6) | 0)));
    this.vehicles = [...this.tanks, ...this.horses, ...this.aircraft];
    this.heavyAt = perTeam >= 12 && !this.assault ? 200 : Infinity;
    // Боты появляются в штабе
    for (const s of this.soldiers) if (!s.isPlayer || AUTOPLAY) this.spawnSoldier(s, this.botSpawnChoice(s, true));
    for (const fo of this.hqCloth) fo.material.color.setHex(0xe8e2d0);
    this.world.hqBanners.forEach((b, i) => this.hqCloth[i].material.color.setHex(this.relColor(b.team)));
    this.flagLook();
    this.hud.setup();
    this.running = true;
    this.paused = false;
    this.assignT = 0; this.artyT = 3; this.objT = 0; this.airT = 5;
    this.playerObjective = null;
    this.playerFlag = null;
    this.firstDeploy = true;
    this.deathT = 0;
    $('menu').hidden = true;
    $('end').hidden = true;
    this.audio.setRain(this.world.theme.weather === 'rain');
    this.initWeather();
    if (AUTOPLAY) { this.enterPlay(); this.audio.whistle(); }
    else this.showDeploy();
  }
  clearMatch() {
    if (this.combat) this.combat.clear();
    if (this.kits) { this.kits.clear(); this.kits = null; }
    for (const v of this.vehicles || []) {
      if (v.root) this.scene.remove(v.root);
      if (v.mesh) this.scene.remove(v.mesh);
      if (v.setEmitter) v.setEmitter(0);
    }
    this.vehicles = []; this.tanks = []; this.horses = []; this.aircraft = [];
    for (const pl of this.planes) pl.mesh.visible = true;
    for (const [t, m] of this.ships.entries()) { m.hide(); this.audio.drone(t, 0); }
    this.effects.emitters = this.world.smokers.map((sm) => ({ size: 1, ...sm }));
    this.effects.fires = this.world.fires; this.effects.spot = null;
    this.audio.engine(0);
  }
  goFullscreen() {
    if (!this.touch || AUTOPLAY) return;
    const el = document.documentElement;
    try {
      const r = el.requestFullscreen ? el.requestFullscreen({ navigationUI: 'hide' }) : null;
      if (r && r.then) r.then(() => screen.orientation && screen.orientation.lock && screen.orientation.lock('landscape').catch(() => {})).catch(() => {});
    } catch (_) {}
  }
  get airshipList() { return this.vehicles.filter((v) => v.kind === 'airship'); }

  // ---------- Появление ----------
  // forPlayer — для экрана высадки игрока: танк доступен, даже если в нём бот (бот уступит место)
  spawnOptions(team, forPlayer = false) {
    const hq = this.world.def.hq[team];
    const opts = [{ kind: 'hq', label: 'Штаб', x: hq.x, z: hq.z }];
    for (const f of this.flags) {
      if (this.assault ? this.assault.canSpawn(f, team) : f.owner === team && f.cnt[1 - team] === 0) opts.push({ kind: 'flag', label: `Флаг ${f.id}`, x: f.x, z: f.z, flag: f });
    }
    for (const s of this.soldiers) {
      if (!s.squad || s.team !== team || s.state !== 'alive' || s.vehicle) continue;
      if (this.time - s.lastDamage < 5 || this.time - s.lastShot < 3) continue;
      if (Math.hypot(s.pos.x - hq.x, s.pos.z - hq.z) < 35) continue;
      opts.push({ kind: 'squad', label: s.name, x: s.pos.x, z: s.pos.z, mate: s });
    }
    for (const tk of [...this.tanks, ...this.aircraft]) {
      if (tk.team !== team || !tk.alive || tk.cfg.static) continue;
      if (!tk.driver || (forPlayer && tk.driver.bot && !tk.driver.isPlayer)) opts.push({ kind: 'tank', label: tk.cfg.name, x: tk.pos.x, z: tk.pos.z, tank: tk });
    }
    const h = this.freeHorse(team, forPlayer);
    if (h) opts.push({ kind: 'tank', label: 'Конь', x: h.pos.x, z: h.pos.z, tank: h });
    // Со своего дирижабля прыгают с парашютом. Пока новая полоса штурма закрыта — рано
    const ship = this.vehicles.find((v) => v.kind === 'airship' && v.team === team && v.alive && !v.crashing && Math.max(Math.abs(v.pos.x), Math.abs(v.pos.z)) < PLAY - 8);
    if (ship && !(this.assault && this.assault.lock > 0)) opts.push({ kind: 'air', label: 'Дирижабль', x: ship.pos.x, z: ship.pos.z, ship });
    return opts;
  }
  // Свободный конь у своего штаба. На стороне игрока последнего коня боты не берут — он ждёт игрока
  freeHorse(team, forPlayer = false) {
    const list = this.horses.filter((h) => h.alive && !h.driver && h.team === team && h.spookT <= 0 && Math.hypot(h.pos.x - h.spawnPt.x, h.pos.z - h.spawnPt.z) < 30);
    return list.length > (!forPlayer && !AUTOPLAY && team === this.player.team ? 1 : 0) ? list[0] : null;
  }
  // Коновязь: сбоку от штаба, мордами к фронту
  horseSpot(team, i) {
    const hq = this.world.def.hq[team], side = this.world.def.tankSpawn[team].x > hq.x ? -1 : 1;
    const [x, z] = this.world.randomFreePoint(hq.x + side * (9 + i * 3.2), hq.z - Math.sign(-hq.z) * 2, 1.2, true);
    return { x, z, yaw: hq.yaw };
  }
  // Место для орудия у флага: ровная свободная площадка в 6–17 м от древка (чем ближе, тем лучше), стволом наружу
  // gap — не ближе стольких метров к уже занятым местам
  // sky — для зенитки: из годных мест берём то, откуда лучше всего видно небо
  emplacementSpot(f, i, gap = 0, taken = [], sky = false) {
    const w = this.world;
    let best = null, bs = -1;
    for (let k = 0; k < 160; k++) {
      const a = i * 2.4 + k * 0.83, d = (sky ? 9 : 6.5) + Math.floor(k / 8) * 0.55;
      const x = f.x + Math.sin(a) * d, z = f.z + Math.cos(a) * d, h = w.height(x, z);
      if (Math.abs(x) > PLAY - 6 || Math.abs(z) > PLAY - 6 || w.nearFootprint(x, z, 2.2) || w.blockedAt(x, z, h, 2.2)) continue;
      if (gap && taken.some((p) => (p.x - x) ** 2 + (p.z - z) ** 2 < gap * gap)) continue;
      let lo = h, hi = h;
      for (let q = 0; q < 8; q++) { const hh = w.height(x + Math.sin(q * 0.785) * 1.8, z + Math.cos(q * 0.785) * 1.8); lo = Math.min(lo, hh); hi = Math.max(hi, hh); }
      if (hi - lo > 0.5 || w.puddles.some((pd) => Math.hypot(x - pd.x, z - pd.z) < pd.r + 2)) continue;
      const spot = { x, z, yaw: yawTo(x - f.x, z - f.z) };
      if (!sky) return spot;
      let open = 0;
      for (let q = 0; q < 16; q++) if (!(w.raycast(x, h + 1.6, z, Math.sin(q * 0.393) * 0.92, 0.39, Math.cos(q * 0.393) * 0.92, 50, null) < 50)) open++;
      if (open > bs) { bs = open; best = spot; }
      if (open === 16) break;
    }
    return best;
  }
  // Где у штаба стоит дополнительная техника: броневик — по другую сторону от танка, тяжёлый танк — дальше в ту же
  vehSpawn(team, type) {
    const sp = this.world.def.tankSpawn[team];
    const x = type === 'car' ? -sp.x : sp.x * 1.9, z = sp.z;
    const [fx, fz] = this.world.randomFreePoint(x, z, 4, true);
    return { x: fx, z: fz, yaw: sp.yaw };
  }
  botSpawnChoice(s, initial = false) {
    const team = s.team;
    const opts = this.spawnOptions(team).filter((o) => o.kind !== 'squad' || s.squad);
    // В штурме оборона с самого начала стоит на своей полосе
    if (initial) return this.assault && team === this.assault.def ? pick(opts.filter((o) => o.flag && o.flag.active)) || opts[0] : opts[0];
    const tks = opts.filter((o) => o.kind === 'tank' && this.time - o.tank.lastDriverExit > 8);
    if (tks.length && Math.random() < 0.4 && !s.squad) return pick(tks);
    // Дирижабль завис над чужим флагом — оттуда идёт десант. Отряд прыгает следом за игроком
    const air = opts.find((o) => o.kind === 'air');
    if (air && ((s.squad && this.player && this.player.chute > 0) || (Math.random() < 0.5 && this.activeFlags.some((f) => f.owner !== team && Math.hypot(f.x - air.x, f.z - air.z) < 55)))) return air;
    if (s.squad) {
      const pl = this.player;
      if (pl && pl.state === 'alive' && !pl.vehicle && this.time - pl.lastDamage > 4 && Math.random() < 0.6) return { kind: 'squad', x: pl.pos.x, z: pl.pos.z, mate: pl };
    }
    const flagOpts = opts.filter((o) => o.kind === 'flag');
    if (flagOpts.length && Math.random() < 0.75) {
      // Ближе к врагу — чаще
      const ez = this.world.def.hq[1 - team].z;
      flagOpts.sort((a, b) => Math.abs(a.z - ez) - Math.abs(b.z - ez));
      return Math.random() < 0.6 ? flagOpts[0] : pick(flagOpts);
    }
    return opts[0];
  }
  spawnSoldier(s, opt) {
    const w = this.world;
    const hq = w.def.hq[s.team];
    let x, z;
    if (opt.kind === 'tank' && opt.tank.alive && (!opt.tank.driver || s.isPlayer)) {
      s.spawn(opt.tank.pos.x, opt.tank.pos.z, opt.tank.yaw);
      if (s.isPlayer ? opt.tank.takeOver(s) : opt.tank.enter(s)) return;
    }
    if (opt.kind === 'air' && opt.ship.alive && !opt.ship.crashing) { opt.ship.drop(s); return; }
    if (opt.kind === 'hq') [x, z] = w.randomFreePoint(hq.x + rand(-16, 16), hq.z + rand(-6, 6), 5);
    else if (opt.kind === 'flag') [x, z] = w.randomFreePoint(opt.flag.x, opt.flag.z, opt.flag.r * 0.85);
    else if (opt.kind === 'squad' && opt.mate.state === 'alive') {
      const m = opt.mate;
      [x, z] = w.randomFreePoint(m.pos.x + Math.sin(m.yaw) * 1.5, m.pos.z + Math.cos(m.yaw) * 1.5, 2);
    } else [x, z] = w.randomFreePoint(hq.x, hq.z, 12);
    s.spawn(x, z, hq.yaw + rand(-0.3, 0.3));
  }

  // ---------- Экран развёртывания ----------
  showDeploy() {
    this.state = 'deploy';
    this.input.enabled = false;
    this.input.reset();
    this.unlockPointer();
    $('hud').hidden = true;
    $('deploy').hidden = false;
    $('clickPlay').hidden = true;
    $('bigmap').hidden = true;
    $('pause').hidden = true;
    $('rotate').hidden = !(this.touch && innerHeight > innerWidth);
    this.audio.engine(0);
    this.deploySel = this.deploySel && this.spawnOptions(this.player.team, true).find((o) => o.kind === this.deploySel.kind && o.label === this.deploySel.label) || null;
    this.renderClassList();
    this.updateDeploy();
    this.drawDeployMap();
  }
  renderClassList() {
    const box = $('classList');
    box.innerHTML = '';
    const p = this.player;
    for (const c of CLASSES) {
      const w = WEAPONS[c.weapons.includes(this.save.loadout[c.id]) ? this.save.loadout[c.id] : c.weapon], gd = GADGETS[c.gadget];
      const b = document.createElement('button');
      b.className = 'classBtn' + (p.cls.id === c.id ? ' sel' : '');
      const side = WEAPONS[p.pickSide()];
      b.innerHTML = `<b>${c.name}</b><span>${w.short} + ${side.short.toLowerCase()} · ${gd.short} ×${c.gadgetCount} · гранат ×${c.grenades}</span><small>${c.desc}</small>`;
      b.onclick = () => { this.audio.ui(); p.setClass(c.id, this.save.loadout[c.id]); this.save.lastClass = c.id; this.persist(); this.renderClassList(); };
      box.appendChild(b);
    }
    const seg = (id, title, items, cur, pickFn) => {
      const el = $(id);
      el.innerHTML = `<span>${title}</span>`;
      for (const [val, label, hint] of items) {
        const bt = document.createElement('button');
        bt.textContent = label;
        if (hint) bt.title = hint;
        bt.className = val === cur ? 'on' : '';
        bt.onclick = () => { this.audio.ui(); pickFn(val); this.persist(); this.renderClassList(); };
        el.appendChild(bt);
      }
    };
    // Основное оружие выбранного класса
    const cls = p.cls, w = WEAPONS[p.slots[0]];
    seg('weaponList', 'Оружие:', cls.weapons.map((id) => [id, WEAPONS[id].short, WEAPONS[id].name]), w.id, (id) => { this.save.loadout[cls.id] = id; p.setClass(cls.id, id); });
    // Прицел для него
    const cur = this.save.sights[w.id] && w.sights.includes(this.save.sights[w.id]) ? this.save.sights[w.id] : w.sights[0];
    seg('sightList', 'Прицел:', w.sights.map((id) => { const sg = SIGHTS[id]; return [id, sg.optic ? sg.name : `Открытый ×${w.ironZoom}`]; }), cur, (id) => { this.save.sights[w.id] = id; });
    // Тип гранаты
    seg('nadeList', 'Граната:', GRENADE_TYPES.map((t) => [t.id, t.name]), this.save.nade, (id) => { this.save.nade = id; });
  }
  updateDeploy() {
    const p = this.player;
    const wait = Math.max(0, (p.deadAt || -99) + 5 - this.time);
    const btn = $('btnDeploy');
    const opts = this.spawnOptions(p.team, true);
    if (!this.deploySel || !opts.some((o) => o.kind === this.deploySel.kind && o.label === this.deploySel.label)) {
      // По умолчанию — флаг ближе к фронту, иначе штаб
      const fl = opts.filter((o) => o.kind === 'flag');
      const ez = this.world.def.hq[1 - p.team].z;
      fl.sort((a, b) => Math.abs(a.z - ez) - Math.abs(b.z - ez));
      this.deploySel = fl[0] || opts[0];
    }
    this.deployOpts = opts;
    btn.disabled = wait > 0 && !this.firstDeploy;
    btn.textContent = btn.disabled ? `Подкрепление через ${Math.ceil(wait)}…` : `В бой: ${this.deploySel.label}`;
    this.renderSpawnList(opts);
    const my = p.team;
    $('dTk0').textContent = this.ticketText(my);
    $('dTk1').textContent = this.ticketText(1 - my);
    $('dTeam0').textContent = TEAMS[my].name;
    $('dTeam1').textContent = TEAMS[1 - my].name;
    $('dMode').textContent = MODE_NAMES[this.mode] + ' · ' + this.world.def.name + ' · ' + fmtTime(this.timeLeft);
  }
  ticketText(t) { return this.assault && t === this.assault.def ? '∞' : String(Math.max(0, Math.ceil(this.teams[t].tickets))); }
  deployXform() {
    const cv = $('deployMap');
    const r = cv.getBoundingClientRect();
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const S = Math.min(r.width, r.height);
    const flip = this.player.team === 1;
    return { cv, r, dpr, S, flip, k: S / (PLAY * 2 + 8), ox: (r.width - S) / 2, oy: (r.height - S) / 2 };
  }
  drawDeployMap() {
    if (this.state !== 'deploy' || !this.world) return;
    const X = this.deployXform();
    const { cv, r, dpr, S, k } = X;
    cv.width = Math.round(r.width * dpr); cv.height = Math.round(r.height * dpr);
    const c = cv.getContext('2d');
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.clearRect(0, 0, r.width, r.height);
    c.save();
    c.translate(X.ox + S / 2, X.oy + S / 2);
    if (X.flip) c.rotate(Math.PI);
    c.scale(k, k);
    c.drawImage(this.world.minimap, -HALF, -HALF);
    c.restore();
    const toS = (x, z) => {
      let px = x * k, pz = z * k;
      if (X.flip) { px = -px; pz = -pz; }
      return [X.ox + S / 2 + px, X.oy + S / 2 + pz];
    };
    this.deployToS = toS;
    c.textAlign = 'center'; c.textBaseline = 'middle';
    const p = this.player;
    // Флаги
    for (const f of this.flags) {
      const [x, y] = toS(f.x, f.z);
      c.globalAlpha = f.active ? 1 : 0.4;
      c.fillStyle = 'rgba(15,12,10,0.65)';
      c.beginPath(); c.arc(x, y, 15, 0, TAU); c.fill();
      c.strokeStyle = f.owner < 0 ? '#e8e2d0' : f.owner === p.team ? '#5fb4ff' : '#ff4a3d';
      c.lineWidth = 3;
      c.beginPath(); c.arc(x, y, 13, 0, TAU); c.stroke();
      c.fillStyle = c.strokeStyle;
      c.font = '700 15px Oswald, sans-serif';
      c.fillText(f.id, x, y + 1);
      c.globalAlpha = 1;
    }
    // Свои
    for (const s of this.soldiers) {
      if (s.team !== p.team || s.state !== 'alive' || s.isPlayer) continue;
      const [x, y] = toS(s.pos.x, s.pos.z);
      c.fillStyle = s.squad ? '#7dff8a' : 'rgba(95,180,255,0.85)';
      c.beginPath(); c.arc(x, y, s.squad ? 4 : 3, 0, TAU); c.fill();
    }
    for (const v of this.vehicles) if (v.kind === 'airship' && v.alive && !v.crashing) { const [x, y] = toS(v.pos.x, v.pos.z); this.hud.shipIcon(c, x, y, 17, (X.flip ? Math.PI : 0) - v.yaw, v.team === p.team ? '#5fb4ff' : '#ff4a3d'); }
    // Точки высадки. Техника у штаба стоит рядом: кружки раздвигаем, чтобы подписи не налезали друг на друга
    const opts = this.deployOpts || [], near = [];
    // Подпись должна поместиться целиком, даже если точка у самого края карты
    for (const o of opts) {
      [o.sx, o.sy] = toS(o.x, o.z);
      if (o.kind === 'flag') continue;
      o.sx = clamp(o.sx, 28, r.width - 28); o.sy = clamp(o.sy, 32, r.height - (o.kind === 'tank' || o.kind === 'air' ? 32 : 16));
      near.push(o);
    }
    for (let n = 0; n < 12; n++) for (const a of near) for (const b of near) {
      const dx = b.sx - a.sx, dy = b.sy - a.sy;
      if (a === b || dx < 0 || (dx === 0 && opts.indexOf(b) < opts.indexOf(a)) || dx > 57 || Math.abs(dy) > 34) continue;
      const push = (57 - dx) / 2, fix = (o) => o.kind === 'hq' || o.kind === 'air', ka = fix(a) ? 0 : fix(b) ? 2 : 1; // штаб и дирижабль на месте: под кружком дирижабля его значок
      a.sx = clamp(a.sx - push * ka, 28, r.width - 28); b.sx = clamp(b.sx + push * (2 - ka), 28, r.width - 28);
    }
    for (const o of opts) {
      const x = o.sx, y = o.sy;
      const sel = this.deploySel && o.kind === this.deploySel.kind && o.label === this.deploySel.label;
      c.strokeStyle = sel ? '#ffd45c' : 'rgba(255,255,255,0.75)';
      c.lineWidth = sel ? 4 : 2;
      const rr = o.kind === 'flag' ? 20 : o.kind === 'air' ? 17 : 12;
      c.beginPath(); c.arc(x, y, rr, 0, TAU); c.stroke();
      if (o.kind !== 'flag') {
        c.fillStyle = sel ? '#ffd45c' : '#fff';
        c.font = '700 11px Oswald, sans-serif';
        const name = o.kind === 'hq' ? 'ШТАБ' : o.kind === 'air' ? 'ДИРИЖАБЛЬ' : o.kind === 'tank' ? o.tank.cfg.short : o.label, ty = o.kind === 'tank' || o.kind === 'air' ? y + rr + 9 : y - rr - 9;
        // Тёмная обводка: на светлом песке и снегу подпись иначе теряется
        c.lineWidth = 3; c.lineJoin = 'round'; c.strokeStyle = 'rgba(20,16,12,0.8)';
        c.strokeText(name, x, ty); c.fillText(name, x, ty);
      }
    }
  }
  deployClick(e) {
    if (!this.deployToS || !this.deployOpts) return;
    const X = this.deployXform();
    const mx = e.clientX - X.r.left, my = e.clientY - X.r.top;
    let best = null, bd = 40;
    for (const o of this.deployOpts) {
      const d = Math.hypot(mx - (o.sx ?? 1e9), my - (o.sy ?? 1e9));
      if (d < bd) { bd = d; best = o; }
    }
    if (best) { this.deploySel = best; this.audio.ui(); this.updateDeploy(); this.drawDeployMap(); }
  }
  deploy() {
    const p = this.player;
    if ($('btnDeploy').disabled) return;
    this.audio.init();
    const opts = this.spawnOptions(p.team, true);
    const sel = opts.find((o) => o.kind === this.deploySel.kind && o.label === this.deploySel.label) || opts[0];
    this.spawnSoldier(p, sel);
    if (this.firstDeploy) { this.audio.whistle(); this.hud.announce(this.mode === 'tdm' ? 'Уничтожьте врага!' : this.assault ? this.assault.goal(p.team) : 'Захватите флаги!', true); }
    this.firstDeploy = false;
    this.enterPlay();
  }
  enterPlay() {
    const p = this.player;
    this.state = 'play';
    $('deploy').hidden = true;
    $('hud').hidden = false;
    this.input.enabled = true;
    this.input.reset();
    this.input.setAds(false);
    this.input.setCrouch(false);
    this.input.setProne(false);
    this.maskOn = false;
    this.tankZoom = false;
    this.viewmodel.set(p.team, p.weapon.id, p.sight.optic);
    this.camYaw = p.vehicle ? p.vehicle.turretYaw : p.yaw;
    this.camPitch = p.vehicle ? 0.1 : 0;
    this.updateControls();
    $('rotate').hidden = !(this.touch && innerHeight > innerWidth);
    if (p.vehicle) this.hud.announce(p.vehicle.cfg.inside, true);
    else if (p.chute > 0) this.hud.announce('Прыжок! Правьте куполом к флагу', true);
  }
  // Кнопки точек высадки под картой: то же, что выбор на карте, но нагляднее
  renderSpawnList(opts) {
    const box = $('spawnList');
    if (!box) return;
    const dead = [...this.tanks, ...this.aircraft].filter((tk) => tk.team === this.player.team && !tk.alive);
    const left = (tk) => Math.max(0, Math.ceil(tk.falling ? tk.cfg.respawn : tk.respawnT)), tankWait = dead.map((tk) => tk.type + left(tk)).join(',');
    const sig = opts.map((o) => o.kind + o.label + (o.tank && o.tank.driver ? '*' : '')).join('|') + '#' + (this.deploySel ? this.deploySel.kind + this.deploySel.label : '') + '#' + tankWait;
    if (box.dataset.sig === sig) return;
    box.dataset.sig = sig;
    box.innerHTML = '';
    const add = (label, o, cls) => {
      const b = document.createElement('button');
      b.textContent = label;
      b.className = cls || '';
      if (o) b.onclick = () => { this.deploySel = o; this.audio.ui(); this.updateDeploy(); this.drawDeployMap(); };
      else b.disabled = true;
      box.appendChild(b);
    };
    for (const o of opts) {
      const sel = this.deploySel && o.kind === this.deploySel.kind && o.label === this.deploySel.label;
      const label = o.kind === 'hq' ? 'Штаб' : o.kind === 'air' ? 'Дирижабль · с парашютом' : o.kind === 'tank' ? o.label + (o.tank.driver ? ' · бот уступит' : '') : o.label;
      add(label, o, (sel ? 'on ' : '') + (o.kind === 'tank' || o.kind === 'air' ? 'tank' : ''));
    }
    for (const tk of dead) add(`${tk.cfg.name} — через ${left(tk)} с`, null, 'tank');
  }
  updateControls() {
    const p = this.player;
    document.body.classList.toggle('in-tank', !!p.crew);
    document.body.classList.toggle('mounted', !!p.mount);
    const air = !!p.crew && !!p.crew.cfg.air;
    document.body.classList.toggle('in-plane', air);
    document.body.classList.toggle('touch', this.input.touchMode);
    document.body.classList.toggle('left-fire', !!this.settings.leftFire);
    const gb = document.querySelector('[data-btn="gadget"] span');
    if (gb && gb.dataset.k !== p.cls.gadget) { gb.innerHTML = ICONS[p.cls.gadget]; gb.dataset.k = p.cls.gadget; }
    const ge = document.querySelector('[data-btn="gadget"] em');
    if (ge) ge.textContent = GADGETS[p.cls.gadget].short.toLowerCase();
    const ae = document.querySelector('[data-btn="ads"] em');
    if (ae) ae.textContent = p.crew && !air ? 'оптика' : 'прицел';
    const label = (k, icon, text) => { const b = document.querySelector(`[data-btn="${k}"]`); if (!b || b.dataset.k === icon) return; b.dataset.k = icon; b.querySelector('span').innerHTML = ICONS[icon]; b.querySelector('em').textContent = text; };
    label('mg', air ? 'bomb' : 'mg', air ? 'бомба' : 'пулемёт');
    label('exit', air ? 'chute' : 'exit', air ? 'прыгнуть' : 'выйти');
    const me = document.querySelector('[data-btn="melee"] em');
    if (me) me.textContent = p.mount ? 'сабля' : 'штык';
    this.updatePcHint();
  }
  setupIcons() {
    document.querySelectorAll('.cbtn[data-btn]').forEach((b) => {
      const k = b.dataset.btn === 'fire2' ? 'fire' : b.dataset.icon || b.dataset.btn;
      const sp = b.querySelector('span');
      if (sp && ICONS[k]) sp.innerHTML = ICONS[k];
    });
  }
  onInputMode(touch) {
    if (this.state === 'play' || this.state === 'pause') this.updateControls();
    document.body.classList.toggle('touch', touch);
  }
  // На ПК мышь захватывается щелчком; Esc отпускает её и ставит паузу
  lockPointer() {
    if (this.input.touchMode || AUTOPLAY || this.state !== 'play' || !this.player || this.player.state !== 'alive') return;
    const c = this.renderer.domElement;
    if (document.pointerLockElement === c || !c.requestPointerLock) return;
    // Не дублируем запрос, пока предыдущий не отработал: повторный может сбросить захват и поставить паузу
    const now = performance.now();
    if (this.lockReqT && now - this.lockReqT < 600) return;
    this.lockReqT = now;
    try { const r = c.requestPointerLock({ unadjustedMovement: true }); if (r && r.catch) r.catch(() => { try { c.requestPointerLock(); } catch (_) {} }); } catch (_) {}
  }
  // Отпустить мышь (ранен, смерть, экран высадки) — без паузы
  unlockPointer() {
    if (!document.pointerLockElement) return;
    this.unlocking = true;
    document.exitPointerLock();
  }
  updatePcHint() {
    const pc = !this.input.touchMode && this.state === 'play';
    $('clickPlay').hidden = !(pc && !document.pointerLockElement && this.player && this.player.state === 'alive' && $('bigmap').hidden);
    $('pcKeys').hidden = !pc || !!this.player.vehicle;
    const crew = this.player.crew;
    $('pcKeysTank').hidden = !pc || !crew || !!crew.cfg.air;
    $('pcKeysPlane').hidden = !pc || !crew || !crew.cfg.air;
    $('pcKeysHorse').hidden = !pc || !this.player.mount;
  }
  toggleMap(on = $('bigmap').hidden) {
    if (this.state !== 'play') on = false;
    $('bigmap').hidden = !on;
    if (on) { this.hud.drawFullMap($('bigmapCv')); this.mapT = 0.3; }
  }

  // ---------- Пауза и меню ----------
  pause(on) {
    if (this.state !== 'play' && this.state !== 'pause') return;
    this.paused = on;
    this.state = on ? 'pause' : 'play';
    $('pause').hidden = !on;
    this.input.enabled = !on;
    this.input.reset();
    if (on && document.pointerLockElement) document.exitPointerLock();
    this.audio.suspend(on);
    if (on) { this.hud.showScores(false); this.toggleMap(false); }
    else this.lockPointer();
    this.updatePcHint();
  }
  toMenu() {
    this.running = false;
    this.state = 'menu';
    this.paused = false;
    this.audio.suspend(false);
    this.audio.engine(0);
    this.audio.setRain(false);
    this.input.enabled = false;
    if (document.pointerLockElement) document.exitPointerLock();
    for (const id of ['hud', 'deploy', 'pause', 'end', 'settings', 'help']) $(id).hidden = true;
    $('menu').hidden = false;
    $('rotate').hidden = true;
    this.clearMatch();
    this.soldiers = [];
    this.flags = []; this.activeFlags = []; this.assault = null;
    this.soldierR.update([], 0, null, this.view);
    this.horseR.update([], 0, this.view);
    this.chutes.update([], 0);
    for (const fo of this.flagObjs) { fo.cloth.visible = true; fo.ring.visible = true; fo.cloth.material.color.setHex(0xe8e2d0); fo.ring.material.color.setHex(0xe8e2d0); }
    document.body.classList.remove('ended', 'downed', 'in-tank', 'in-plane', 'mounted');
    this.renderMenu();
  }
  persist() {
    this.save.settings = this.settings;
    try { localStorage.setItem(SAVE_KEY, JSON.stringify(this.save)); } catch (_) {}
  }

  // ---------- Игровые события ----------
  addScore(s, pts, reason) {
    if (!s || !pts) return;
    s.stats.score += pts;
    if (s.isPlayer) this.hud.scorePop(pts, reason);
  }
  flagAt(x, z) {
    for (const f of this.flags) if ((x - f.x) ** 2 + (z - f.z) ** 2 < f.r * f.r) return f;
    return null;
  }
  hearShot(src) {
    for (const s of this.soldiers) {
      if (s.bot && s.team !== src.team && s.state === 'alive' && !s.crew) {
        const dx = s.pos.x - src.pos.x, dz = s.pos.z - src.pos.z;
        if (dx * dx + dz * dz < 3600) s.bot.hear(src);
      }
    }
  }
  onPlayerHurt(amount, attacker, dx, dz) {
    const p = this.player;
    if (attacker && attacker !== p) {
      const ap = attacker.vehicle ? attacker.vehicle.pos : attacker.pos;
      this.hud.damageFrom(yawTo(ap.x - p.pos.x, ap.z - p.pos.z));
    } else if (dx || dz) this.hud.damageFrom(yawTo(-dx, -dz));
    if (amount > 0) {
      const el = $('dmgFlash');
      el.style.opacity = Math.min(0.7, 0.2 + amount / 80);
      clearTimeout(this._df);
      this._df = setTimeout(() => (el.style.opacity = 0), 120);
      if (amount > 12) this.audio.hurt();
      this.vibrate(amount > 40 ? 60 : 25);
    }
  }
  vibrate(ms) {
    if (!this.settings.vibration || !navigator.vibrate) return;
    try { navigator.vibrate(ms); } catch (_) {}
  }
  shake(k) { this.shakeK = Math.min(1.2, Math.max(this.shakeK, k)); }
  onDowned(t, attacker) {
    if (t.vehicle) t.vehicle.exit();
    if (t.isPlayer) {
      this.input.setAds(false);
      this.hud.killer = attacker;
      $('downed').hidden = false;
      $('killerName').textContent = attacker && attacker !== t ? `Вас ранил: ${attacker.name}` : 'Вы тяжело ранены';
      this.vibrate(120);
      // На ПК отпускаем мышь, чтобы можно было нажать «Сдаться»
      this.unlockPointer();
      this.updatePcHint();
    }
  }
  onDeath(t) {
    if (!this.assault || t.team === this.assault.att) this.teams[t.team].tickets -= 1;
    if (t.vehicle) t.vehicle.exit();
    if (t.isPlayer) {
      $('downed').hidden = true;
      this.deathT = 2.2;
      this.input.enabled = false;
      this.input.reset();
      this.updatePcHint();
    }
  }
  onRevived(t, medic) {
    if (t.isPlayer) {
      $('downed').hidden = true;
      this.hud.announce(`Вас поднял ${medic.name}`, true);
      this.input.enabled = true;
      this.camPitch = 0;
      this.updatePcHint();
    }
    if (medic.isPlayer) this.hud.announce(`Вы подняли: ${t.name}`, true);
  }
  assigned(team, flag) {
    if (this._asgT !== this.time) {
      this._asgT = this.time;
      this._asg = [new Map(), new Map()];
      for (const s of this.soldiers) if (s.bot && s.bot.flag) this._asg[s.team].set(s.bot.flag, (this._asg[s.team].get(s.bot.flag) || 0) + 1);
    }
    return this._asg[team].get(flag) || 0;
  }
  hotspot(team) {
    const en = this.soldiers.filter((s) => s.team !== team && s.state === 'alive');
    if (!en.length) return [rand(-40, 40), rand(-40, 40)];
    const s = pick(en);
    return [clamp(s.pos.x + rand(-20, 20), -PLAY + 5, PLAY - 5), clamp(s.pos.z + rand(-20, 20), -PLAY + 5, PLAY - 5)];
  }

  // ---------- Управление игроком ----------
  playerControl(dt, inp) {
    const p = this.player, st = this.settings;
    if (AUTOPLAY) { if (p.state === 'alive' && p.bot) p.bot.update(dt); return; }
    const touch = this.input.touchMode;
    let k = touch ? 0.0052 * st.sens : 0.0024 * (st.mouseSens || 1);
    const inv = st.invertY ? -1 : 1;
    this.lookDX = inp.dx; this.lookDY = inp.dy;
    if (inp.ev.has('map')) this.toggleMap();
    if (inp.ev.has('help') && !touch) { this.pcHelp = !this.pcHelp; $('pcKeys').classList.toggle('big', this.pcHelp); }
    if (p.state === 'downed') {
      if (inp.ev.has('giveup') || inp.ev.has('jump')) this.combat.finishOff(p, null);
      return;
    }
    if (p.state !== 'alive') return;
    if (inp.ev.has('pause')) { this.pause(true); return; }
    if (inp.ev.has('spot')) this.spot(p);
    if (p.crew) { if (p.crew.cfg.air) this.planeControl(dt, inp, k); else this.tankControl(dt, inp, k); return; }
    // Чем сильнее приближение, тем медленнее обзор
    k *= lerp(1, 1 / p.zoom, p.adsT);
    // Помощь в прицеливании на сенсоре
    let aaSlow = 1;
    const aa = touch ? st.aimAssist : 0;
    if (aa > 0) {
      const t = this.aimTarget(p);
      if (t) {
        aaSlow = 1 - 0.45 * aa;
        if (inp.fire || p.adsT > 0.3 || inp.mx || inp.my) {
          const pull = Math.min(1, dt * 3.5 * aa * (p.adsT > 0.3 ? 1.6 : 1));
          p.yaw += angleDiff(p.yaw, t.yaw) * pull;
          p.pitch += (t.pitch - p.pitch) * pull * 0.7;
        }
      }
    }
    p.yaw -= inp.dx * k * aaSlow;
    p.pitch = clamp(p.pitch - inp.dy * k * aaSlow * inv, -1.45, 1.45);
    // Отдача: часть возвращается сама
    if (p.recoilP || p.recoilY) {
      p.pitch += p.recoilP; p.yaw += p.recoilY;
      this.recoilDebt = (this.recoilDebt || 0) + p.recoilP * 0.65;
      p.recoilP = 0; p.recoilY = 0;
    }
    if (this.recoilDebt > 0 && !inp.fire) {
      const r = Math.min(this.recoilDebt, (this.recoilDebt * 7 + 0.3 * DEG) * dt);
      p.pitch -= r; this.recoilDebt -= r;
    }
    p.pitch = clamp(p.pitch, -1.45, 1.45);
    // Движение
    const fx = -Math.sin(p.yaw), fz = -Math.cos(p.yaw), rx = Math.cos(p.yaw), rz = -Math.sin(p.yaw);
    p.input.mx = fx * -inp.my + rx * inp.mx;
    p.input.mz = fz * -inp.my + rz * inp.mx;
    // Бег поднимает с колена и с земли, но только если его начали заново: с разбега можно лечь, не отпуская Shift
    const run = inp.sprint && !inp.ads && Math.hypot(inp.mx, inp.my) > 0.5;
    if (run && !this.wasRun && (this.input.crouch || this.input.prone)) { this.input.setCrouch(false); this.input.setProne(false); }
    this.wasRun = run;
    p.input.sprint = inp.sprint;
    p.input.fire = inp.fire;
    p.input.ads = inp.ads;
    p.input.hold = inp.hold;
    p.input.crouch = this.input.crouch;
    p.input.prone = this.input.prone;
    const ev = inp.ev;
    if (p.mount) this.rideControl(p, inp);
    else if (ev.has('jump')) {
      if (this.input.crouch || this.input.prone) { this.input.setCrouch(false); this.input.setProne(false); }
      else p.input.jump = true;
    }
    if (ev.has('swap') || (ev.has('slot1') && p.slot !== 0) || (ev.has('slot2') && p.slot !== 1)) p.input.swap = true;
    if (ev.has('reload')) p.input.reload = true;
    if (ev.has('grenade')) p.input.grenade = true;
    if (ev.has('gadget')) p.input.gadget = true;
    if (ev.has('melee')) p.input.melee = true;
    if (ev.has('mask')) { this.maskOn = !this.maskOn; if (this.maskOn) this.input.setAds(false); }
    p.input.mask = !!this.maskOn;
    // Взаимодействие
    const ctx = this.interactTarget();
    this.ctxAction = ctx;
    if (p.mount && (ev.has('interact') || ev.has('exit'))) {
      p.mount.exit();
      this.input.setCrouch(false); this.input.setProne(false);
      this.updateControls();
    } else if (ev.has('interact') && ctx) {
      if (ctx.kind === 'tank' && ctx.tank.takeOver(p)) { this.updateControls(); this.camYaw = ctx.tank.turretYaw; this.camPitch = ctx.tank.cfg.static ? 0 : 0.1; this.input.setAds(false); this.maskOn = false; this.hud.announce(ctx.tank.cfg.inside, true); }
      else if (ctx.kind === 'revive') { this.reviveT = 0; this.reviving = ctx.target; }
      else if (ctx.kind === 'kit' && this.kits.take(p, ctx.kit)) { this.input.setAds(false); this.input.setProne(false); this.maskOn = false; }
    }
    if (this.reviving) {
      const t = this.reviving;
      if (t.state !== 'downed' || t.pos.distanceTo(p.pos) > 2.4 || p.state !== 'alive') this.reviving = null;
      else {
        this.reviveT += dt;
        p.input.mx = 0; p.input.mz = 0; p.input.fire = false;
        if (this.reviveT >= 1.1) { this.combat.revive(t, p); this.reviving = null; }
      }
    }
    // Подбор патронов с павших
    const pw = WEAPONS[p.slots[0]], pa = p.ammo[pw.id];
    if (pa && pa.reserve < pw.reserve && !p.elite) {
      for (const s of this.soldiers) {
        if (s.state !== 'dead' || s.looted || s === p) continue;
        if ((s.pos.x - p.pos.x) ** 2 + (s.pos.z - p.pos.z) ** 2 < 2.5) {
          s.looted = true;
          pa.reserve = Math.min(pw.reserve, pa.reserve + pw.mag);
          this.hud.announce('+патроны', true);
        }
      }
    }
  }
  // Верхом: конь идёт туда, куда смотрит всадник. Пока целимся или стреляем, он держит курс, а A и D его поворачивают
  rideControl(p, inp) {
    const I = p.mount.input, yaw = inp.ads || inp.fire ? p.mount.yaw : p.yaw;
    const fx = -Math.sin(yaw), fz = -Math.cos(yaw), rx = Math.cos(yaw), rz = -Math.sin(yaw);
    I.mx = fx * -inp.my + rx * inp.mx;
    I.mz = fz * -inp.my + rz * inp.mx;
    I.mag = Math.min(1, Math.hypot(I.mx, I.mz));
    I.back = inp.my > 0.5 && Math.abs(inp.mx) < 0.6;
    I.sprint = inp.sprint && inp.my < -0.2;
    if (inp.ev.has('jump')) I.jump = true;
    p.input.mx = 0; p.input.mz = 0; p.input.crouch = false; p.input.prone = false;
  }
  aimTarget(p) {
    if (this._aaT > this.time - 0.1) return this._aa;
    this._aaT = this.time;
    this._aa = null;
    const ex = p.pos.x, ey = p.eyeY, ez = p.pos.z;
    let best = 7 * DEG;
    for (const s of this.soldiers) {
      if (s.team === p.team || s.state !== 'alive' || s.crew) continue;
      const dx = s.pos.x - ex, dz = s.pos.z - ez, dy = s.aimY - ey;
      const d = Math.hypot(dx, dz);
      if (d > 90 || d < 1) continue;
      const yw = yawTo(dx, dz), pt = Math.atan2(dy, d);
      const ang = Math.hypot(angleDiff(p.yaw, yw), pt - p.pitch);
      const lim = Math.max(2.5 * DEG, Math.atan2(1.4, d));
      if (ang < Math.min(best, lim) && this.world.los(ex, ey, ez, s.pos.x, s.aimY, s.pos.z)) { best = ang; this._aa = { yaw: yw, pitch: pt, s }; }
    }
    return this._aa;
  }
  interactTarget() {
    const p = this.player;
    if (p.state !== 'alive') return null;
    if (p.mount) return { kind: 'dismount', label: 'Спешиться' };
    if (p.cls.revive) {
      let best = null, bd = 2.3;
      for (const s of this.soldiers) {
        if (s.team !== p.team || s.state !== 'downed') continue;
        const d = s.pos.distanceTo(p.pos);
        if (d < bd) { bd = d; best = s; }
      }
      if (best) return { kind: 'revive', target: best, label: 'Поднять' };
    }
    const kit = this.kits && !p.elite && this.kits.nearest(p.pos, 2.4);
    if (kit) return { kind: 'kit', kit, label: 'Взять: ' + kit.kit.name.toLowerCase() };
    if (!p.elite) for (const h of this.horses) {
      if (h.alive && !h.driver && Math.hypot(h.pos.x - p.pos.x, h.pos.z - p.pos.z) < 2.3 && Math.abs(h.pos.y - p.pos.y) < 1.8) return { kind: 'tank', tank: h, label: h.cfg.use };
    }
    for (const a of this.aircraft) if (a.alive && !a.flying && a.team === p.team && !p.elite && Math.hypot(a.pos.x - p.pos.x, a.pos.z - p.pos.z) < 5) return { kind: 'tank', tank: a, label: 'Взлететь' };
    for (const t of this.tanks) {
      if (!t || !t.alive) continue;
      // Свою машину можно забрать у бота; орудие у флага — ничьё, пока свободно
      if (t.driver ? t.driver.team !== p.team || !t.driver.bot || t.driver.isPlayer : !t.cfg.static && t.team !== p.team) continue;
      if (Math.hypot(t.pos.x - p.pos.x, t.pos.z - p.pos.z) < t.cfg.radius + 2.7) return { kind: 'tank', tank: t, label: (t.cfg.use || 'Сесть') + ': ' + t.cfg.name.toLowerCase() };
    }
    return null;
  }
  // Пометка (Q): враг или танк в перекрестии на 7 с виден всей вашей стороне — маркер над ним и точка на карте
  spot(p) {
    if (this.time < (this.spotCd || 0)) return;
    this.spotCd = this.time + 0.3;
    const cam = this.camera.position;
    this.camera.getWorldDirection(_d);
    let best = null, bestK = 1;
    const consider = (obj, kind, x, y, z, rad) => {
      const dx = x - cam.x, dy = y - cam.y, dz = z - cam.z, d = Math.hypot(dx, dy, dz);
      if (d < 1.5 || d > 320) return;
      const ang = Math.acos(clamp((dx * _d.x + dy * _d.y + dz * _d.z) / d, -1, 1));
      const lim = clamp(Math.atan2(rad * 2.2, d), 3.5 * DEG, 14 * DEG);
      const k = ang / lim;
      if (k >= bestK) return;
      if (!this.world.los(cam.x, cam.y, cam.z, x, y, z)) return;
      bestK = k; best = { obj, kind };
    };
    for (const s of this.soldiers) {
      if (s.team === p.team || s.state !== 'alive' || s.crew) continue;
      consider(s, 'soldier', s.pos.x, s.aimY, s.pos.z, 0.6);
    }
    for (const t of this.tanks) {
      if (!t || t.team === p.team || t.team < 0 || !t.alive) continue;
      consider(t, 'tank', t.pos.x, t.pos.y + 1.4, t.pos.z, 2.6);
    }
    for (const a of this.aircraft) if (a.team !== p.team && a.alive && a.flying) consider(a, 'tank', a.pos.x, a.pos.y, a.pos.z, 4);
    if (!best) return;
    const o = best.obj, until = this.time + 7;
    const fresh = (o.spottedUntil || 0) < this.time;
    o.spottedUntil = Math.max(o.spottedUntil || 0, until);
    o.spottedBy = p;
    o.spotAt = this.time;
    if (best.kind === 'tank' && o.driver) { o.driver.spottedUntil = Math.max(o.driver.spottedUntil, until); o.driver.spottedBy = p; }
    this.audio.spot();
    if (fresh) this.addScore(p, SCORE.spot, best.kind === 'tank' ? o.cfg.name + ' помечен' : 'Враг помечен');
  }
  tankControl(dt, inp, k) {
    const p = this.player, t = p.vehicle, st = this.settings;
    const inv = st.invertY ? -1 : 1;
    this.tankZoom = !!inp.ads;
    if (this.tankZoom) k *= 0.3;
    this.camYaw -= inp.dx * k * 0.9;
    this.camPitch = clamp(this.camPitch - inp.dy * k * 0.9 * inv, -0.35, Math.max(0.6, t.cfg.pmax || 0));
    t.input.throttle = -inp.my;
    t.input.steer = inp.mx;
    t.input.fire = inp.fire;
    t.input.mg = inp.mg;
    t.input.fix = !!inp.fix;
    if (inp.ev.has('interact') || inp.ev.has('exit')) {
      t.exit();
      this.audio.engine(0);
      this.tankZoom = false;
      this.input.setAds(false);
      this.updateControls();
      p.pitch = 0;
      return;
    }
    // Точка под перекрестием — земля, стена, враг или его машина. Луч начинаем у самой башни: дерево между камерой
    // и танком прицелу не мешает
    const c = this.camera.position, sh = t.cfg.shell, v = sh ? sh.speed || 150 : 0;
    this.camera.getWorldDirection(_d);
    t.gunPivot.getWorldPosition(_v2);
    const near = Math.max(0, (_v2.x - c.x) * _d.x + (_v2.y - c.y) * _d.y + (_v2.z - c.z) * _d.z + (t.cfg.static ? 0.4 : 1));
    const r = this.combat.trace(p, p.team, c.x + _d.x * near, c.y + _d.y * near, c.z + _d.z * near, _d.x, _d.y, _d.z, 400), far = Math.min(r.t, 400);
    const at = (t.aimAt ||= new THREE.Vector3()).copy(c).addScaledVector(_d, near + far);
    const dx = at.x - _v2.x, dz = at.z - _v2.z, dh = Math.hypot(dx, dz), up = Math.max(0.1, dh + t.cfg.muzzleZ);
    t.input.aimYaw = dh > 0.3 ? yawTo(dx, dz) : this.camYaw;
    // Снаряд летит по дуге от дула, ствол поднимаем ровно настолько, чтобы он пришёл в эту точку
    t.input.aimPitch = v ? Math.atan2(at.y - _v2.y + (up * Math.tan(arcPitch(up, 0, v, shellGrav(sh)))), dh) : Math.atan2(at.y - _v2.y, dh);
    // Метка ствола: куда попадёт выстрел прямо сейчас, пока башня доворачивается
    const m = t.muzzle(_v2), A = (this.tankAim ||= new THREE.Vector3());
    t.aimedDir(_d, m, v);
    if (v) this.combat.shellPath(m, _d, v, shellGrav(sh), p, A);
    else A.copy(m).addScaledVector(_d, Math.min(400, this.combat.trace(p, p.team, m.x, m.y, m.z, _d.x, _d.y, _d.z, 400).t));
    this.tankAimDist = far < 400 ? near + far : 0;
    this.tankLock = t.aimLag < 0.03;
    p.yaw = t.turretYaw;
  }

  // Самолёт: взгляд показывает, куда лететь; W и S — газ, A и D — вираж, пробел или F — бомба, E — прыжок с парашютом
  planeControl(dt, inp, k) {
    const p = this.player, a = p.vehicle, st = this.settings, inv = st.invertY ? -1 : 1, I = a.input;
    this.tankZoom = !!inp.ads;
    if (this.tankZoom) k *= 0.55;
    this.camYaw -= inp.dx * k * 0.9 + inp.mx * 1.15 * dt;
    this.camPitch = clamp(this.camPitch - inp.dy * k * 0.9 * inv, -1.15, 1.0);
    if (a.back || a.takeoffT > 0) {
      const q = Math.min(1, dt * 2);
      this.camYaw += angleDiff(this.camYaw, a.yaw) * q; this.camPitch += ((a.back ? 0 : 0.12) - this.camPitch) * q;
    }
    I.throttle = -inp.my; I.steer = inp.mx; I.fire = inp.fire; I.bomb = inp.mg || inp.ev.has('grenade'); I.fix = !!inp.fix;
    if (inp.ev.has('interact') || inp.ev.has('exit')) {
      a.exit();
      this.audio.engine(0);
      this.tankZoom = false;
      this.input.setAds(false);
      this.updateControls();
      p.yaw = this.camYaw; p.pitch = 0;
      return;
    }
    // Точка под перекрестием: земля, вражеский самолёт рядом с ним или просто небо
    const cam = this.camera.position;
    dirFromYawPitch(this.camYaw, this.camPitch, _d);
    let dist = clamp(this.world.raycast(cam.x, cam.y, cam.z, _d.x, _d.y, _d.z, 360, null), 50, 360);
    const touch = this.input.touchMode, aa = touch ? st.aimAssist : 0;
    for (const e of this.vehicles) {
      if (e.team === p.team || !e.alive || !(e.kind === 'airship' || (e.kind === 'plane' && e.flying))) continue;
      const dx = e.pos.x - cam.x, dy = e.pos.y - cam.y, dz = e.pos.z - cam.z, D = Math.hypot(dx, dy, dz);
      const ang = Math.acos(clamp((dx * _d.x + dy * _d.y + dz * _d.z) / D, -1, 1));
      if (D > 330 || ang > 9 * DEG) continue;
      if (ang < 5 * DEG) dist = D;
      if (aa) { const q = Math.min(1, dt * 1.8 * aa); this.camYaw += angleDiff(this.camYaw, yawTo(dx, dz)) * q; this.camPitch += (Math.atan2(dy, Math.hypot(dx, dz)) - this.camPitch) * q; }
    }
    _v.copy(cam).addScaledVector(_d, dist);
    const dx = _v.x - a.pos.x, dy = _v.y - a.pos.y, dz = _v.z - a.pos.z;
    I.aimYaw = yawTo(dx, dz); I.aimPitch = Math.atan2(dy, Math.hypot(dx, dz));
    dirFromYawPitch(a.yaw, a.pitch, _d);
    this.tankAim = (this.tankAim || new THREE.Vector3()).copy(a.pos).addScaledVector(_d, dist);
    this.tankAimDist = dist < 355 ? dist : 0;
    p.yaw = a.yaw;
  }

  // ---------- Обновление ----------
  update(dt) {
    const p = this.player;
    this.time += dt;
    if (this.state !== 'end') this.timeLeft -= dt;
    const inp = this.input.read();
    if (this.state === 'play' || this.state === 'deploy') this.playerControl(dt, this.state === 'play' ? inp : { ...inp, ev: new Set(), dx: 0, dy: 0 });
    for (const s of this.soldiers) if (s.bot && !s.isPlayer) s.bot.update(dt);
    for (const s of this.soldiers) s.update(dt);
    // Расталкиваем солдат. Список держим по порядку вдоль X (от кадра к кадру он почти не меняется): сравниваем только соседей
    const S = this.soldiers;
    if (this.byXof !== S || this.byX.length !== S.length) { this.byXof = S; this.byX = S.slice(); }
    const O = this.byX, N = O.length;
    for (let i = 1; i < N; i++) {
      const s = O[i], x = s.pos.x;
      let j = i - 1;
      while (j >= 0 && O[j].pos.x > x) { O[j + 1] = O[j]; j--; }
      O[j + 1] = s;
    }
    for (let i = 0; i < N; i++) {
      const a = O[i];
      if (a.state !== 'alive' || a.vehicle) continue;
      for (let j = i + 1; j < N; j++) {
        const b = O[j], dx = b.pos.x - a.pos.x;
        if (dx > 0.75) break;
        if (b.state !== 'alive' || b.vehicle) continue;
        const dz = b.pos.z - a.pos.z, d2 = dx * dx + dz * dz;
        if (d2 < 0.56 && Math.abs(a.pos.y - b.pos.y) < 1.5 && d2 > 1e-6) {
          const d = Math.sqrt(d2), k = (0.75 - d) / d * 0.5;
          a.pos.x -= dx * k; a.pos.z -= dz * k; b.pos.x += dx * k; b.pos.z += dz * k;
        }
      }
    }
    const from = (x) => { let lo = 0, hi = N; while (lo < hi) { const m = (lo + hi) >> 1; if (O[m].pos.x < x) lo = m + 1; else hi = m; } return lo; };
    for (const v of this.tanks) {
      if (!v) continue;
      const vr = v.cfg.radius + 0.2, end = v.pos.x + vr;
      for (let i = from(v.pos.x - vr); i < N && O[i].pos.x <= end; i++) {
        const a = O[i];
        if (a.state !== 'alive' || a.vehicle) continue;
        const dx = a.pos.x - v.pos.x, dz = a.pos.z - v.pos.z, d2 = dx * dx + dz * dz;
        if (d2 < vr * vr && d2 > 1e-6 && Math.abs(a.pos.y - v.pos.y) < 2.5) {
          const d = Math.sqrt(d2);
          a.pos.x = v.pos.x + (dx / d) * vr; a.pos.z = v.pos.z + (dz / d) * vr;
        }
      }
    }
    for (const h of this.horses) {
      if (!h.alive) continue;
      const end = h.pos.x + 1.7;
      for (let i = from(h.pos.x - 1.7); i < N && O[i].pos.x <= end; i++) if (O[i].state === 'alive' && !O[i].vehicle) h.pushOut(O[i].pos);
    }
    for (const v of this.vehicles) v.update(dt);
    // Машины не проезжают друг сквозь друга (и сквозь подбитые остовы)
    const TK = this.tanks;
    for (let i = 0; i < TK.length; i++) for (let j = i + 1; j < TK.length; j++) {
      const a = TK[i], b = TK[j];
      const dx = b.pos.x - a.pos.x, dz = b.pos.z - a.pos.z, rr = a.cfg.radius + b.cfg.radius - 0.4, d2 = dx * dx + dz * dz;
      if (d2 >= rr * rr || d2 < 1e-6) continue;
      const d = Math.sqrt(d2), k = (rr - d) / d;
      // Остовы и стационарные орудия с места не сдвинуть
      const fa = a.alive && !a.cfg.static, fb = b.alive && !b.cfg.static;
      const wa = fa ? (fb ? b.cfg.mass / (a.cfg.mass + b.cfg.mass) : 1) : 0, wb = fb ? (fa ? 1 - wa : 1) : 0;
      a.pos.x -= dx * k * wa; a.pos.z -= dz * k * wa; b.pos.x += dx * k * wb; b.pos.z += dz * k * wb;
      a.speed *= 0.9; b.speed *= 0.9;
    }
    for (const s of S) if (s.vehicle) { if (s.vehicle.seat && !s.inside) s.vehicle.seat(s); else { s.pos.copy(s.vehicle.pos); s.pos.y += 1.5; } }
    for (let i = this.vehicles.length - 1; i >= 0; i--) if (!this.vehicles[i].alive && this.vehicles[i].kind === 'airship') this.vehicles.splice(i, 1);
    for (const pl of this.planes) pl.update(dt);
    this.combat.updateProjectiles(dt);
    this.combat.updateClouds(dt);
    this.combat.updateFires(dt);
    if (this.kits) this.kits.update(dt);
    for (let i = this.booms.length - 1; i >= 0; i--) {
      const b = this.booms[i];
      b.t -= dt;
      if (b.t <= 0) { this.booms.splice(i, 1); this.combat.explode(b.x, b.y, b.z, 6.5, 120, null, 'blast', 140, 1.4, -1); }
    }
    this.combat.updateDeployables(dt);
    if (this.state !== 'end') {
      this.updateFlags(dt);
      this.respawnBots(dt);
      this.director(dt);
      this.updateWeather(dt);
      if (this.effects.night) this.viewK = (this.viewW || 1) * (1 + 0.3 * this.effects.starK); // под осветительной ракетой видно дальше
    }
    this.world.update(dt);
    // Смерть игрока → экран развёртывания
    if (p.state === 'dead' && this.state === 'play') {
      this.deathT -= dt;
      if (this.deathT <= 0) {
        if (AUTOPLAY) { p.respawnT -= dt; if (p.respawnT <= 0) this.spawnSoldier(p, this.botSpawnChoice(p)); }
        else this.showDeploy();
      }
    }
    if (this.state === 'deploy') {
      this.deployRefresh = (this.deployRefresh || 0) - dt;
      if (this.deployRefresh <= 0) { this.deployRefresh = 0.5; this.updateDeploy(); this.drawDeployMap(); }
    }
    this.checkEnd(dt);
  }
  respawnBots(dt) {
    for (const s of this.soldiers) {
      if (s.state !== 'dead' || (s.isPlayer && !AUTOPLAY)) continue;
      if (s.isPlayer) continue;
      s.respawnT -= dt;
      // В штурме атакующие поднимаются волной, а не по одному
      if (s.respawnT > 0 || (this.assault && s.team === this.assault.att && !this.assault.wave)) continue;
      if (Math.random() < 0.2) s.setClass(pick(['assault', 'assault', 'medic', 'medic', 'support', 'scout']));
      this.spawnSoldier(s, this.botSpawnChoice(s));
    }
  }
  updateFlags(dt) {
    const T = this.teams;
    if (this.mode === 'tdm') return;
    const p = this.player;
    this.playerFlag = null;
    const held = [0, 0];
    for (const f of this.flags) {
      f.cnt[0] = 0; f.cnt[1] = 0;
      if (!f.active) { f.contested = false; continue; }
      for (const s of this.soldiers) {
        if (s.state !== 'alive' || (s.vehicle && s.vehicle.cfg.air)) continue;
        const dx = s.pos.x - f.x, dz = s.pos.z - f.z;
        if (dx * dx + dz * dz < f.r * f.r && Math.abs(s.pos.y - f.pole.y) < 10) {
          f.cnt[s.team]++;
          if (s === p) this.playerFlag = f;
        }
      }
      const diff = f.cnt[0] - f.cnt[1];
      const prevOwner = f.owner;
      if (this.assault && this.assault.lock > 0) { /* полоса ещё закрыта: оборона занимает позиции */ }
      else if (diff !== 0) {
        const rate = (this.assault ? 0.056 : 0.07) * (1 + 0.35 * (Math.min(Math.abs(diff), 4) - 1));
        f.control = clamp(f.control + Math.sign(diff) * rate * dt, -1, 1);
      } else if (!f.cnt[0] && !f.cnt[1]) {
        const tgt = f.owner === 0 ? 1 : f.owner === 1 ? -1 : 0;
        f.control += clamp(tgt - f.control, -0.03 * dt, 0.03 * dt);
      }
      if (f.control >= 1 && f.owner !== 0) f.owner = 0;
      else if (f.control <= -1 && f.owner !== 1) f.owner = 1;
      else if (f.owner === 0 && f.control <= 0) f.owner = -1;
      else if (f.owner === 1 && f.control >= 0) f.owner = -1;
      f.contested = f.owner >= 0 && f.cnt[1 - f.owner] > 0;
      if (f.owner !== prevOwner) this.onFlagChange(f, prevOwner);
      if (f.owner >= 0) held[f.owner]++;
    }
    this.flagLook();
    // Утечка очков подкрепления
    if (this.assault) this.assault.update(dt);
    else for (let t = 0; t < 2; t++) {
      const o = 1 - t;
      if (held[o] > held[t] && held[o] >= 3) T[t].tickets -= (0.08 + 0.08 * (held[o] - held[t])) * dt;
    }
    // Цель отряда: флаг, где игрок, или ближайший не наш
    this.objT -= dt;
    if (this.objT <= 0) {
      this.objT = 2;
      if (this.playerFlag && (this.playerFlag.owner !== p.team || this.playerFlag.contested)) this.playerObjective = this.playerFlag;
      else {
        let best = null, bd = Infinity;
        const holding = this.assault && p.team === this.assault.def;
        for (const f of this.activeFlags) {
          if (f.owner === p.team && !f.contested && !holding) continue;
          const d = Math.hypot(f.x - p.pos.x, f.z - p.pos.z);
          if (d < bd) { bd = d; best = f; }
        }
        this.playerObjective = best;
      }
    }
  }
  // Полотнище ползёт по флагштоку, круг окрашен в цвет владельца
  flagLook() {
    for (const f of this.flags) {
      const fo = f.obj, side = f.control > 0.001 ? 0 : f.control < -0.001 ? 1 : -1;
      fo.cloth.position.y = f.pole.y + 1.6 + Math.abs(f.control) * 6.6;
      fo.cloth.material.color.setHex(this.relColor(Math.abs(f.control) < 0.02 ? -1 : side));
      fo.ring.material.color.setHex(this.relColor(f.owner));
      fo.ring.visible = f.active;
    }
  }
  // Штурм продвинулся: атакующим подходит тяжёлый танк
  onSector(n) {
    if (n !== 1 || this.soldiers.length < 20) return;
    const t = this.assault.att, hv = new Tank(this, t, this.vehSpawn(t, 'heavy'), 'heavy');
    this.tanks.push(hv); this.vehicles.push(hv);
  }
  onFlagChange(f, prev) {
    const p = this.player;
    const capTeam = f.owner >= 0 ? f.owner : prev >= 0 ? 1 - prev : -1;
    for (const s of this.soldiers) {
      if (s.state !== 'alive' || s.team !== capTeam) continue;
      if ((s.pos.x - f.x) ** 2 + (s.pos.z - f.z) ** 2 > f.r * f.r) continue;
      if (f.owner >= 0) { s.stats.caps++; this.addScore(s, SCORE.capture, `Флаг ${f.id} захвачен`); }
      else this.addScore(s, SCORE.neutralize, `Флаг ${f.id} нейтрализован`);
    }
    if (f.owner >= 0) {
      const good = f.owner === p.team;
      this.hud.announce(good ? `Мы захватили флаг ${f.id} «${f.name}»` : `Враг захватил флаг ${f.id} «${f.name}»`, good);
      this.audio.capture(good);
    } else if (prev === p.team) {
      this.hud.announce(`Мы теряем флаг ${f.id}!`, false);
      this.audio.announce(false);
    }
  }
  // К свободному орудию встаёт ближайший боец, если рядом нет врага вплотную, а дальше есть в кого стрелять
  assignCrew(gun) {
    if (this.time - gun.lastDriverExit < 14) return;
    const pl = this.player;
    if (pl.state === 'alive' && !pl.vehicle && Math.hypot(pl.pos.x - gun.pos.x, pl.pos.z - gun.pos.z) < 12) return;
    let best = null, bd = 30, near = [Infinity, Infinity];
    for (const s of this.soldiers) {
      if (s.state !== 'alive' || s.inside) continue;
      const d = Math.hypot(s.pos.x - gun.pos.x, s.pos.z - gun.pos.z);
      near[s.team] = Math.min(near[s.team], d);
      if (s.bot && s.bot.wantTank === gun) return;
      if (!s.bot || s.isPlayer || s.squad || s.vehicle || s.bot.wantTank || d >= bd) continue;
      bd = d; best = s;
    }
    if (!best) return;
    const foe = near[1 - best.team];
    if (gun.cfg.aa ? foe < 16 || !this.vehicles.some((v) => v.alive && v.team !== best.team && (v.kind === 'airship' || v.flying)) : foe < 16 || foe > 130) return;
    best.bot.wantTank = gun;
  }
  director(dt) {
    const T = this.teams;
    // Танкисты
    this.assignT -= dt;
    if (this.assignT <= 0) {
      this.assignT = 4;
      for (const tk of [...this.tanks, ...this.aircraft]) {
        if (!tk.alive || tk.driver) continue;
        if (tk.cfg.static) { this.assignCrew(tk); continue; }
        const t = tk.team;
        const has = this.soldiers.some((s) => s.bot && s.bot.wantTank === tk && s.state === 'alive' && !s.isPlayer);
        if (has || this.time - tk.lastDriverExit < 10) continue;
        const pl = this.player;
        if (pl.team === t && pl.state === 'alive' && Math.hypot(pl.pos.x - tk.pos.x, pl.pos.z - tk.pos.z) < 25) continue;
        const cands = this.soldiers.filter((s) => s.team === t && s.bot && !s.bot.wantTank && !s.squad && !s.isPlayer && !s.vehicle && s.state === 'alive' && s.pos.distanceTo(tk.pos) < 60);
        if (cands.length) pick(cands).bot.wantTank = tk;
      }
      // Всадники: пехотинец рядом со свободным конём
      for (const h of this.horses) {
        if (!h.alive || h.driver || h.spookT > 0 || this.time - h.lastDriverExit < 10 || this.soldiers.some((s) => s.bot && s.bot.wantTank === h && s.state === 'alive')) continue;
        const near = h.team >= 0, pl = this.player;
        if (near && h !== this.freeHorse(h.team)) continue;
        if (!AUTOPLAY && !pl.vehicle && pl.state === 'alive' && (h.team < 0 || pl.team === h.team) && pl.pos.distanceTo(h.pos) < 14) continue;
        const cands = this.soldiers.filter((s) => (h.team < 0 || s.team === h.team) && s.bot && !s.bot.wantTank && !s.squad && !s.isPlayer && !s.vehicle && !s.elite && s.state === 'alive' && s.pos.distanceTo(h.pos) < (near ? 45 : 18));
        if (cands.length && Math.random() < (near ? 0.6 : 0.25)) pick(cands).bot.wantTank = h;
      }
    }
    // Подкрепление: к середине боя обеим сторонам подходит тяжёлый танк
    if (this.time > this.heavyAt && this.state === 'play') {
      this.heavyAt = Infinity;
      for (let t = 0; t < 2; t++) {
        const hv = new Tank(this, t, this.vehSpawn(t, 'heavy'), 'heavy');
        this.tanks.push(hv); this.vehicles.push(hv);
      }
      this.hud.announce('Подошли тяжёлые танки!', true);
      this.audio.announce(true);
    }
    // Цеппелин для отстающих
    this.airT -= dt;
    if (this.airT <= 0 && this.mode === 'conquest') {
      this.airT = 5;
      for (let t = 0; t < 2; t++) {
        const o = 1 - t;
        if (T[t].airship) continue;
        if (T[t].tickets < T[o].tickets * 0.62 && T[o].tickets - T[t].tickets > this.maxTickets * 0.18 && this.time > 90) {
          T[t].airship = true;
          const a = new Airship(this, t);
          this.vehicles.push(a);
          const good = t === this.player.team;
          this.hud.announce(good ? 'На подмогу летит наш дирижабль!' : 'Враг вызвал дирижабль!', good);
          this.audio.announce(good);
        }
      }
    }
    // Далёкая артиллерия для атмосферы
    if (this.farT > 0 && (this.farT -= dt) <= 0) this.audio.distantArtillery();
    this.artyT -= dt;
    if (this.artyT <= 0) {
      this.artyT = rand(2.5, 7);
      if (Math.random() < 0.55) { this.world.horizon.salvo(); this.farT = rand(1.1, 2.1); } // сперва зарница, гул доходит позже
      else {
        for (let k = 0; k < 6; k++) {
          const x = rand(-PLAY + 10, PLAY - 10), z = rand(-80, 80);
          if (this.soldiers.some((s) => s.state !== 'dead' && (s.pos.x - x) ** 2 + (s.pos.z - z) ** 2 < 45 * 45)) continue;
          if (this.flags.some((f) => (f.x - x) ** 2 + (f.z - z) ** 2 < 30 * 30)) continue;
          const y = this.world.height(x, z);
          this.effects.explosion(x, y, z, 1.3);
          this.audio.explosion(x, y, z, 1.2);
          break;
        }
      }
    }
  }
  checkEnd(dt) {
    if (this.state === 'end') {
      this.endT -= dt;
      if (this.endT <= 0 && $('end').hidden) this.showEnd();
      return;
    }
    if (this.state !== 'play' && this.state !== 'deploy' && this.state !== 'pause') return;
    const T = this.teams;
    let w = -1;
    if (this.assault) w = this.assault.result();
    else if (T[0].tickets <= 0) w = 1;
    else if (T[1].tickets <= 0) w = 0;
    else if (this.timeLeft <= 0) w = T[0].tickets >= T[1].tickets ? 0 : 1;
    if (w < 0) return;
    this.winner = w;
    this.state = 'end';
    this.endT = 1.0;
    document.body.classList.add('ended');
    this.input.enabled = false;
    this.input.reset();
    $('deploy').hidden = true;
    $('downed').hidden = true;
    const good = w === this.player.team;
    this.hud.announce(good ? 'ПОБЕДА!' : 'ПОРАЖЕНИЕ', good);
    this.audio.capture(good);
    this.audio.whistle();
  }
  showEnd() {
    const p = this.player, good = this.winner === p.team;
    if (document.pointerLockElement) document.exitPointerLock();
    $('hud').hidden = true;
    $('end').hidden = false;
    const xpGain = p.stats.score + (good ? 500 : 150);
    const before = rankFor(this.save.xp);
    this.save.xp += xpGain;
    const after = rankFor(this.save.xp);
    const tt = this.save.totals;
    tt.matches++; if (good) tt.wins++;
    tt.kills += p.stats.kills; tt.deaths += p.stats.deaths; tt.revives += p.stats.revives; tt.caps += p.stats.caps;
    this.persist();
    $('endTitle').textContent = good ? 'Победа' : 'Поражение';
    $('endTitle').className = good ? 'good' : 'bad';
    const as = this.assault;
    $('endSub').textContent = `${as ? (this.winner === as.att ? 'Оборона прорвана' : `Приступ отбит, взято полос: ${as.cur} из ${as.list.length}`) : TEAMS[this.winner].name + (this.winner ? ' побеждают' : ' побеждает')} · ${this.world.def.name}`;
    const all = this.soldiers.slice().sort((a, b) => b.stats.score - a.stats.score);
    const place = all.indexOf(p) + 1;
    $('endStats').innerHTML = [
      ['Очки', p.stats.score], ['Место', `${place} из ${all.length}`], ['Убийства', p.stats.kills], ['Смерти', p.stats.deaths],
      ['В голову', p.stats.heads], ['Захваты', p.stats.caps], ['Оживления', p.stats.revives], ['Помощь', p.stats.assists],
    ].map(([a, b]) => `<div><span>${a}</span><b>${b}</b></div>`).join('');
    const rk = after;
    const prog = rk.to > rk.from ? (this.save.xp - rk.from) / (rk.to - rk.from) : 1;
    $('endRank').innerHTML = `<div class="rk">${rk.name}${after.index > before.index ? ' <em>— новое звание!</em>' : ''}</div>
      <div class="xpbar"><i style="width:${clamp(prog, 0, 1) * 100}%"></i></div><small>+${xpGain} опыта${rk.next ? ` · до звания «${rk.next}»: ${rk.to - this.save.xp}` : ''}</small>`;
    // Герои боя: лучший в каждом деле с обеих сторон (при равенстве — у кого больше очков)
    $('endHeroes').innerHTML = [
      ['Лучший боец', 'score', 'очки'], ['Без единой смерти', 'best', 'убийств подряд'], ['Меткий глаз', 'heads', 'попаданий в голову'],
      ['Гроза машин', 'veh', 'уничтожено техники'], ['Первый у флага', 'caps', 'захваты'], ['Спаситель', 'revives', 'поднято раненых'],
    ].map(([t, k, what]) => {
      const s = all.reduce((a, b) => (b.stats[k] > a.stats[k] ? b : a));
      return s.stats[k] > 0 ? `<div class="${s === p ? 'me' : s.team === p.team ? 'ally' : 'foe'}"><span>${t}</span><b>${s === p ? 'Вы' : s.name}</b><small>${what}: ${s.stats[k]}</small></div>` : '';
    }).join('');
    this.hud.fillScores();
    $('endScores').innerHTML = $('scoresBody').innerHTML;
    if (AUTOPLAY) window.__ended = { winner: this.winner, tickets: this.teams.map((t) => t.tickets), time: this.time };
  }

  // ---------- Камера ----------
  updateCamera(dt) {
    const cam = this.camera, p = this.player, st = this.settings;
    let fov = st.fov;
    this.shakeK = Math.max(0, this.shakeK - dt * 2.2);
    const sk = this.shakeK * this.shakeK;
    const sx = (Math.random() - 0.5) * sk * 0.06, sy = (Math.random() - 0.5) * sk * 0.06;
    if (this.state === 'deploy' || (this.state === 'end' && p.state !== 'alive') || this.state === 'menu') {
      const t = performance.now() / 1000 * 0.04;
      const r = 150;
      cam.position.set(Math.sin(t) * r, 85, Math.cos(t) * r);
      cam.lookAt(0, 0, 0);
      this.viewYaw = cam.rotation.y;
    } else if (p.crew && p.vehicle.cfg.static) {
      // У орудия — вид глазами стрелка поверх щита; «прицел» приближает
      const v = p.vehicle;
      v.turret.updateWorldMatrix(true, false);
      cam.position.set(...v.cfg.eye).applyMatrix4(v.turret.matrixWorld);
      cam.rotation.set(this.camPitch + sy * 0.4, this.camYaw + sx * 0.4, 0);
      this.viewYaw = this.camYaw;
      fov = this.tankZoom ? zoomFov(st.fov, 2.2) : st.fov;
    } else if (p.crew && p.vehicle.cfg.air) {
      // За самолётом: камера смотрит туда, куда лётчик хочет лететь, а машина доворачивает следом
      const v = p.vehicle, z = (this.planeZoom = lerp(this.planeZoom || 0, this.tankZoom ? 1 : 0, Math.min(1, dt * 8)));
      const back = lerp(v.cfg.cam[0], 5.6, z), up = lerp(v.cfg.cam[1], 1.9, z);
      dirFromYawPitch(this.camYaw, this.camPitch, _d); dirFromYawPitch(this.camYaw, this.camPitch + Math.PI / 2, _v2);
      cam.position.copy(v.pos).addScaledVector(_d, -back).addScaledVector(_v2, up);
      cam.position.y = Math.max(cam.position.y, v.ground(cam.position.x, cam.position.z) + 0.9);
      cam.rotation.set(this.camPitch + sy, this.camYaw + sx, v.roll * 0.13);
      this.viewYaw = this.camYaw;
      fov = lerp(st.fov + clamp((v.speed - v.cfg.cruise) / 14, 0, 1) * 8, zoomFov(st.fov, 1.8), z);
    } else if (p.crew && this.tankZoom) {
      // Прицел наводчика: камера на башне, приближение ×3.5
      const v = p.vehicle;
      v.turret.updateWorldMatrix(true, false);
      _v.set(0, 0.85, -0.2).applyMatrix4(v.turret.matrixWorld);
      cam.position.copy(_v);
      cam.rotation.set(this.camPitch + sy * 0.3, this.camYaw + sx * 0.3, 0);
      this.viewYaw = this.camYaw;
      fov = zoomFov(st.fov, 3.5);
    } else if (p.crew) {
      const v = p.vehicle;
      dirFromYawPitch(this.camYaw, this.camPitch, _d);
      const [back, up] = v.cfg.cam;
      const target = _v.set(v.pos.x, v.pos.y + 2.6, v.pos.z);
      cam.position.set(target.x - _d.x * back, target.y + up - _d.y * back, target.z - _d.z * back);
      const gy = this.world.height(cam.position.x, cam.position.z) + 0.8;
      if (cam.position.y < gy) cam.position.y = gy;
      cam.rotation.set(this.camPitch - 0.18 + sy, this.camYaw + sx, 0);
      this.viewYaw = this.camYaw;
      fov = st.fov;
    } else if (p.state === 'dead' && this.deathT > 0) {
      const k = p.killer;
      cam.position.set(p.pos.x, p.pos.y + 1.2, p.pos.z);
      if (k && k !== p) {
        const kp = k.vehicle ? k.vehicle.pos : k.pos;
        _v.set(kp.x, kp.y + 1.3, kp.z);
        const q0 = cam.quaternion.clone();
        cam.lookAt(_v);
        cam.quaternion.slerpQuaternions(q0, cam.quaternion, Math.min(1, dt * 4));
        fov = 45;
      }
      this.viewYaw = cam.rotation.y;
    } else if (p.state === 'downed') {
      cam.position.set(p.pos.x + Math.sin(p.yaw) * 1.2, p.pos.y + 0.45, p.pos.z + Math.cos(p.yaw) * 1.2);
      cam.rotation.set(0.5 + Math.sin(this.time) * 0.03, p.yaw, Math.sin(this.time * 0.7) * 0.1);
      this.viewYaw = p.yaw;
    } else {
      // В седле камера плывёт вместе с конём, но мягче, чем он сам
      const h = p.mount;
      const bob = h ? -h.bob * 0.45 : p.onGround ? Math.sin(p.walkPhase * 2) * 0.035 * Math.min(1, Math.hypot(p.vel.x, p.vel.z) / 5) * (1 - p.adsT) * (1 - p.proneT * 0.6) : 0;
      cam.position.set(p.pos.x, p.eyeY + bob, p.pos.z);
      // Покачивание оптики: меньше присев и лёжа, почти нет при задержке дыхания (Shift)
      let sway = 0, swayY = 0;
      if (p.sight.optic && p.adsT > 0.8) {
        this.breath = clamp((this.breath ?? 1) + (p.input.hold && this.breath > 0.05 ? -dt / 4 : dt / 3), 0, 1);
        const calm = p.input.hold && this.breath > 0.05 ? 0.12 : 1;
        const k = (0.0022 + p.zoom * 0.00022) * (1 - p.crouchT * 0.45 - p.proneT * 0.7) * calm;
        sway = Math.sin(this.time * 0.9) * k; swayY = Math.sin(this.time * 1.3) * k * 0.8;
      }
      cam.rotation.set(p.pitch + sy + swayY, p.yaw + sx + sway, p.chargeT > 0 ? Math.sin(this.time * 14) * 0.03 : 0);
      fov = lerp(st.fov, zoomFov(st.fov, p.zoom), p.adsT);
      if (p.sprinting) fov += 5;
      if (h) fov += clamp((h.speed - 7) / 5.5, 0, 1) * 7 * (1 - p.adsT);
      if (p.chargeT > 0) fov += 9;
      this.viewYaw = p.yaw;
    }
    if (Math.abs(cam.fov - fov) > 0.05) {
      cam.fov = lerp(cam.fov, fov, Math.min(1, dt * 14));
      cam.updateProjectionMatrix();
    }
    cam.updateMatrixWorld();
    this.audio.setListener(cam.position.x, cam.position.y, cam.position.z, this.viewYaw);
    // Тень следует за камерой
    if (this.sun) {
      const c = cam.position;
      const sx2 = Math.round(c.x / 4) * 4, sz2 = Math.round(c.z / 4) * 4;
      this.sun.target.position.set(sx2, 0, sz2);
      this.sun.position.set(sx2 + this.sunDir.x * 150, this.sunDir.y * 150, sz2 + this.sunDir.z * 150);
      this.sun.target.updateMatrixWorld();
    }
    this.sky.position.copy(cam.position);
  }

  // ---------- Цикл ----------
  loop(now) {
    requestAnimationFrame((t) => this.loop(t));
    const rawDt = Math.min(1, (now - this.last) / 1000);
    let dt = Math.min(0.05, rawDt);
    this.last = now;
    if (!this.warm && (this.state === 'menu' || this.state === 'pause')) return;
    if (this.state === 'menu') {
      this.updateCamera(dt);
      this.effects.update(dt, this.camera.position);
      this.world.update(dt);
      for (const pl of this.planes) pl.update(dt);
      this.ships[0].cruise(this.camera.position, (this.menuT = (this.menuT || 0) + dt), dt);
      for (const fo of this.flagObjs) this.waveCloth(fo.cloth, now / 1000);
      this.render(false);
      return;
    }
    if (this.state === 'pause') { this.render(true); return; }
    let sdt = dt * SPEED * (this.state === 'end' ? 0.35 : 1);
    const steps = Math.ceil(sdt / 0.034);
    for (let i = 0; i < steps; i++) this.update(sdt / steps);
    this.effects.update(dt * (this.state === 'end' ? 0.35 : 1), this.camera.position);
    const t = this.time;
    for (const fo of this.flagObjs) this.waveCloth(fo.cloth, t);
    for (const c of this.hqCloth) this.waveCloth(c, t + 1);
    this.updateCamera(dt);
    const p = this.player;
    const hideSelf = p.state !== 'dead' ? p : null;
    this.updateView();
    this.soldierR.update(this.soldiers, t, (this.state === 'play' || this.state === 'pause' || this.state === 'end') && p.state === 'alive' ? hideSelf : null, this.view, SOLDIER_NEAR[this.g().detail]);
    this.horseR.update(this.horses, t, this.view, SOLDIER_NEAR[this.g().detail] * 1.2);
    this.chutes.update(this.soldiers, t);
    const fp = (this.state === 'play' || this.state === 'end') && p.state === 'alive' && !p.crew;
    if (fp) {
      const vc = this.viewmodel.cur, sabre = p.mount && p.sabreT > 0, wid = sabre ? 'sabre' : p.weapon.id, optic = !sabre && p.sight.optic;
      if (!vc || vc.wid !== wid || vc.optic !== optic) this.viewmodel.set(p.team, wid, optic);
      this.viewmodel.update(dt, p, (this.lookDX || 0) * 0.004, (this.lookDY || 0) * 0.004, this.camera.aspect);
    }
    const scopeKind = fp && p.scoped ? p.sight.reticle : this.state === 'play' && p.crew && this.tankZoom && !p.vehicle.cfg.static && !p.vehicle.cfg.air ? 'tank' : null;
    this.hud.setScope(scopeKind);
    if (!$('bigmap').hidden) { this.mapT -= dt; if (this.mapT <= 0) { this.mapT = 0.3; this.hud.drawFullMap($('bigmapCv')); } }
    this.render(fp && this.viewmodel.visible);
    if (this.state === 'play' || this.state === 'end') this.hud.update(dt);
    this.updateContextUI();
    this.perfTick(rawDt);
  }
  // Что видит камера в этом кадре: по этому отсекаются деревья и солдаты
  updateView() {
    const S = this.shadowCfg;
    this.view.update(this.camera, this.sunDir, S ? S.r : 0, S ? S.every : 1);
  }
  render(fp) {
    const r = this.renderer;
    if (this.state === 'menu' || this.state === 'pause') this.updateView();
    if (fp) this.viewmodel.light(this.camera, this.sunDir, this.world, 1 / 60, this.sun.intensity / (this.world.theme.sunIntensity || 1) + this.effects.starK * 1.5);
    this.world.cull(this.view, TREE_NEAR[this.g().detail]);
    this.gfx.tick(performance.now() / 1000, this.wx ? smoothstep(0.15, 1, this.wx.k) : 0);
    const now = performance.now() / 1000;
    this.sky.material.uniforms.uTime.value = now;
    this.world.horizon.update(now, Math.min(0.1, now - (this.skyT || now)));
    this.skyT = now;
    if (this.grass) this.grass.update(this.camera.position);
    if (this.litter) this.litter.update(this.camera.position);
    // Тени обновляем не каждый кадр (на средних и высоких настройках)
    this.frameN = (this.frameN || 0) + 1;
    if (this.renderer.shadowMap.enabled) this.renderer.shadowMap.needsUpdate = this.frameN % ((this.shadowCfg && this.shadowCfg.every) || 1) === 0;
    if (this.post) {
      const p = this.player;
      const live = this.state === 'play' && p && p.state === 'alive';
      const dmg = live ? clamp((0.45 - p.hp / p.maxHp) / 0.45, 0, 1) * 0.6 : 0;
      const ads = fp && live && !p.scoped ? p.adsT : 0;
      this.post.render({ showVm: fp, time: this.time, damage: dmg, ads });
      return;
    }
    r.clear();
    r.render(this.scene, this.camera);
    if (fp) this.viewmodel.render(r);
  }
  updateContextUI() {
    if (this.state !== 'play') return;
    const p = this.player;
    // Побитую машину можно починить: на телефоне появляется кнопка, на компьютере — подсказка
    const v = p.state === 'alive' && p.crew && !p.crew.cfg.static ? p.crew : null, k = v ? v.hp / v.maxHp : 1;
    document.body.classList.toggle('can-fix', k < 0.995);
    const ctx = v && !this.input.touchMode ? (k < 0.7 && !v.fixing && this.time - v.hitAt > 1.5 ? FIX_HINT : null) : p.state === 'alive' && !p.vehicle ? this.ctxAction : null;
    const b = $('btnInteract');
    const want = ctx ? ctx.label : '';
    if (b.dataset.label !== want) { b.dataset.label = want; b.dataset.key = (ctx && ctx.key) || 'E'; b.textContent = want; b.hidden = !want; }
    const rv = $('reviveBar');
    rv.hidden = !this.reviving;
    if (this.reviving) rv.firstChild.style.width = clamp(this.reviveT / 1.1, 0, 1) * 100 + '%';
    if (p.state === 'downed') {
      $('downTimer').style.width = clamp(p.downT / 15, 0, 1) * 100 + '%';
      let near = null, nd = 60;
      for (const s of this.soldiers) {
        if (s.team !== p.team || !s.cls.revive || s.state !== 'alive' || s === p) continue;
        const d = s.pos.distanceTo(p.pos);
        if (d < nd) { nd = d; near = s; }
      }
      const txt = near ? `Медик ${near.name} рядом: ${Math.round(nd)} м` : 'Медиков поблизости нет';
      if ($('medicNear').textContent !== txt) $('medicNear').textContent = txt;
    }
    const cl = document.body.classList;
    if (cl.contains('in-tank') !== !!p.crew || cl.contains('mounted') !== !!p.mount) this.updateControls();
    // Противогаз и газ
    const live = p.state === 'alive' && !p.crew;
    const mk = live ? p.maskT : 0;
    if (this._mk !== mk) { this._mk = mk; $('maskOv').style.opacity = mk; const mb = document.querySelector('[data-btn="mask"]'); if (mb) mb.classList.toggle('on', mk > 0.5); }
    const c = this.camera.position;
    const gas = live && this.combat.clouds.length > 0 && this.combat.gasAt(c.x, c.y, c.z);
    const gk = gas ? (mk > 0.6 ? 0.3 : 0.7) : 0;
    if (this._gk !== gk) { this._gk = gk; $('gasOv').style.opacity = gk; }
    const warn = gas && mk < 0.6;
    if ($('gasWarn').hidden === warn) $('gasWarn').hidden = !warn;
    document.body.classList.toggle('downed', p.state === 'downed');
  }

  // ---------- Интерфейс меню ----------
  renderMenu() {
    const st = this.settings;
    const rk = rankFor(this.save.xp);
    $('rankName').textContent = rk.name;
    $('rankXp').style.width = (rk.to > rk.from ? clamp((this.save.xp - rk.from) / (rk.to - rk.from), 0, 1) : 1) * 100 + '%';
    const tt = this.save.totals;
    $('rankInfo').textContent = `Опыт: ${this.save.xp}${rk.next ? ` · следующее: ${rk.next}` : ''} · боёв: ${tt.matches}, побед: ${tt.wins}`;
    const seg = (id, items, key) => {
      const box = $(id);
      box.innerHTML = '';
      for (const [val, label] of items) {
        const b = document.createElement('button');
        b.textContent = label;
        b.className = String(st[key]) === String(val) ? 'on' : '';
        b.onclick = () => {
          this.audio.init(); this.audio.ui();
          st[key] = val;
          this.persist();
          if (key === 'map' || key === 'time') { clearTimeout(this.mapT0); this.mapT0 = setTimeout(() => { if (this.state === 'menu' && !this.starting) { this.prepareWorld(MAPS[this.settings.map]); this.warmUp(); } }, 60); }
          this.renderMenu();
        };
        box.appendChild(b);
      }
    };
    seg('optMap', MAP_LIST.map((m) => [m.id, m.name]), 'map');
    const dayName = timeName(MAPS[st.map].theme, 'day');
    seg('optTime', [['random', 'Случайно'], ['day', dayName[0].toUpperCase() + dayName.slice(1)], ['dusk', 'Закат'], ['night', 'Ночь']], 'time');
    seg('optMode', Object.entries(MODE_NAMES), 'mode');
    seg('optRole', [['att', 'Атака'], ['def', 'Оборона']], 'role');
    $('optRole').parentElement.hidden = st.mode !== 'assault';
    seg('optTeam', [[0, TEAMS[0].name], [1, TEAMS[1].name]], 'team');
    seg('optBots', [[6, '6×6'], [10, '10×10'], [12, '12×12'], [16, '16×16']], 'bots');
    seg('optDiff', DIFFICULTY.map((d) => [d.id, d.name]), 'difficulty');
    seg('optLen', MATCH_LENGTH.map((l, i) => [i, l.name]), 'length');
    $('mapDesc').textContent = MAPS[st.map].desc + ' ' + MODE_DESC[st.mode];
  }
  renderSettings() {
    const st = this.settings, g = this.g();
    const box = $('settingsBody');
    const row = (label, html, hint) => `<label class="srow"><span>${label}${hint ? `<small>${hint}</small>` : ''}</span>${html}</label>`;
    const range = (key, min, max, step) => `<input type="range" data-k="${key}" min="${min}" max="${max}" step="${step}" value="${st[key]}"><output>${st[key]}</output>`;
    const check = (key) => `<input type="checkbox" data-k="${key}" ${st[key] ? 'checked' : ''}>`;
    const sel = (key, items) => `<select data-k="${key}">${items.map(([v, l]) => `<option value="${v}" ${String(st[key]) === String(v) ? 'selected' : ''}>${l}</option>`).join('')}</select>`;
    const gsel = (key, items) => `<select data-g="${key}">${items.map(([v, l]) => `<option value="${v}" ${String(g[key]) === String(v) ? 'selected' : ''}>${l}</option>`).join('')}</select>`;
    const gchk = (key, on = g[key]) => `<input type="checkbox" data-g="${key}" ${on ? 'checked' : ''}>`;
    const rtxOn = g.ao && g.ssr && g.godrays;
    box.innerHTML = [
      '<h3>Управление</h3>',
      row('Чувствительность обзора (экран)', range('sens', 0.3, 2.5, 0.05)),
      row('Чувствительность мыши', range('mouseSens', 0.2, 3, 0.05)),
      row('Помощь в прицеливании', range('aimAssist', 0, 1, 0.05)),
      row('Поле зрения', range('fov', 60, 95, 1)),
      row('Громкость', range('volume', 0, 1, 0.05)),
      row('Вибрация', check('vibration')),
      row('Кнопка огня слева', check('leftFire')),
      row('Инверсия по вертикали', check('invertY')),
      '<h3>Графика</h3>',
      row('Видеокарта', `<span class="gpu${this.discreteGpu ? ' ok' : ''}">${this.gpuName || 'неизвестно'}</span>`, this.weakGpu && !this.touch ? 'встроенная. Есть GeForce или Radeon? Параметры Windows → Дисплей → Графика → «Высокая производительность»' : ''),
      row('Пресет', gsel('preset', [['low', 'Низкий'], ['medium', 'Средний'], ['high', 'Высокий'], ['ultra', 'Ультра'], ['epic', 'Эпик — максимум'], ['custom', 'Свой']])),
      row('Эффекты уровня RTX', gchk('rtx', rtxOn), 'отражения SSR + затенение GTAO + лучи солнца'),
      row('Разрешение рендера', gsel('res', [['50', '50%'], ['67', '67%'], ['75', '75%'], ['85', '85%'], ['100', '100% — родное'], ['125', '125% — суперсэмплинг'], ['150', '150%'], ['200', '200% — очень тяжело'], ['auto', 'Авто по FPS']])),
      row('Сглаживание', gsel('aa', [['off', 'Выкл'], ['fxaa', 'FXAA — быстрое'], ['smaa', 'SMAA — чёткое'], ['msaa4', 'MSAA ×4'], ['msaa8', 'MSAA ×8']])),
      row('Тени', gsel('shadows', [[0, 'Выкл'], [1, 'Низкие'], [2, 'Средние'], [3, 'Высокие (4K)'], [4, 'Эпические (8K)']])),
      row('Затенение GTAO', gchk('ao'), 'контактные тени в окопах и у стен'),
      row('Отражения SSR', gchk('ssr'), 'лужи и мокрая земля в дождь'),
      row('Объёмный туман', gchk('atmo'), 'дымка в низинах и свет от солнца'),
      row('Лучи солнца', gchk('godrays')),
      row('Размытие в движении', gchk('mblur'), 'короткий смаз при резком повороте'),
      row('Глубина резкости в прицеле', gchk('dof'), 'размыто только то, что у самых глаз'),
      row('Свечение', gchk('bloom')),
      row('Эффект плёнки', gchk('film'), 'лёгкое зерно и виньетка'),
      row('Резкость', `<input type="range" data-g="sharpen" min="0" max="1" step="0.05" value="${g.sharpen}"><output>${g.sharpen}</output>`),
      row('Трава', gsel('grass', [[0, 'Нет'], [1, 'Мало'], [2, 'Средне'], [3, 'Много'], [4, 'Максимум']])),
      row('Детализация вдали', gsel('detail', [[0, 'Низкая'], [1, 'Средняя'], [2, 'Высокая'], [3, 'Максимум']]), 'как далеко деревья и солдаты рисуются подробно'),
      row('Динамический свет', gsel('lights', [[2, '2 источника'], [4, '4 источника'], [6, '6 источников'], [8, '8 источников']]), 'вспышки выстрелов и взрывов'),
      row('Текстуры', gsel('tex', [[0, 'Низкие'], [1, 'Высокие'], [2, 'Ультра']]), 'применятся после перезапуска игры'),
      row('Цветопередача', gsel('tone', [['aces', 'Кино (ACES)'], ['agx', 'Мягкая (AgX)'], ['neutral', 'Нейтральная']])),
      row('Показывать FPS', check('showFps')),
    ].join('');
    box.querySelectorAll('[data-k]').forEach((el) => {
      el.oninput = el.onchange = () => {
        const k = el.dataset.k;
        let v = el.type === 'checkbox' ? el.checked : el.type === 'range' ? parseFloat(el.value) : el.value;
        st[k] = v;
        if (el.nextElementSibling && el.nextElementSibling.tagName === 'OUTPUT') el.nextElementSibling.textContent = v;
        if (k === 'volume') this.audio.setVolume(v);
        if (k === 'showFps') $('fps').hidden = !v;
        if (k === 'leftFire') this.updateControls();
        this.persist();
      };
    });
    box.querySelectorAll('[data-g]').forEach((el) => {
      const apply = (live) => {
        const k = el.dataset.g;
        let v = el.type === 'checkbox' ? el.checked : el.type === 'range' ? parseFloat(el.value) : el.value;
        if (['shadows', 'grass', 'lights', 'tex', 'detail'].includes(k)) v = parseInt(v, 10);
        if (k === 'sharpen') {
          g.sharpen = v; g.preset = 'custom';
          if (el.nextElementSibling) el.nextElementSibling.textContent = v;
          if (this.post) this.post.grade.uniforms.uSharp.value = v;
          if (!live) { this.persist(); if (!this.post && v > 0) { this.applyQuality(); this.warmUp(); } }
          return;
        }
        if (k === 'preset') { if (v !== 'custom') Object.assign(g, GFX_PRESETS[v]); g.preset = v; }
        else if (k === 'rtx') { g.ao = g.ssr = g.godrays = v; g.preset = 'custom'; }
        else { g[k] = v; g.preset = 'custom'; }
        this.persist();
        this.drs = 1;
        this.applyQuality();
        this.warmUp();
        this.renderSettings();
      };
      if (el.type === 'range') { el.oninput = () => apply(true); el.onchange = () => apply(false); } else el.onchange = () => apply(false);
    });
  }
  bindUI() {
    const on = (id, fn) => { const el = $(id); if (el) el.addEventListener('click', (e) => { e.preventDefault(); this.audio.init(); fn(e); }); };
    on('btnPlay', () => this.startMatch());
    on('btnSettings', () => { this.renderSettings(); $('settings').hidden = false; });
    on('btnSettings2', () => { this.renderSettings(); $('settings').hidden = false; });
    on('btnSettingsClose', () => { $('settings').hidden = true; });
    on('btnHelp', () => { $('help').hidden = false; });
    on('btnHelpClose', () => { $('help').hidden = true; });
    on('btnDeploy', () => this.deploy());
    on('btnDeployMenu', () => this.toMenu());
    on('btnPause', () => this.pause(true));
    on('btnResume', () => this.pause(false));
    on('btnScores', () => { const el = $('scores'); this.hud.showScores(el.hidden); });
    on('btnScoresClose', () => this.hud.showScores(false));
    on('btnRedeploy', () => {
      this.pause(false);
      const p = this.player;
      if (p.vehicle) p.vehicle.exit();
      if (p.state !== 'dead') { this.combat.finishOff(p, null); this.teams[p.team].tickets += 1; p.stats.deaths = Math.max(0, p.stats.deaths); p.deadAt = this.time - 5; }
      this.deathT = 0;
      this.showDeploy();
    });
    on('btnQuit', () => this.toMenu());
    on('btnAgain', () => this.startMatch());
    on('btnEndMenu', () => this.toMenu());
    on('btnGiveUp', () => { if (this.player.state === 'downed') this.combat.finishOff(this.player, null); });
    $('deployMap').addEventListener('click', (e) => this.deployClick(e));
    $('minimap').addEventListener('click', (e) => { e.preventDefault(); this.toggleMap(true); });
    $('bigmap').addEventListener('click', (e) => { e.preventDefault(); this.toggleMap(false); });
    $('clickPlay').addEventListener('click', (e) => { e.preventDefault(); this.audio.init(); this.lockPointer(); });
    // Установка на телефон
    window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); this.installEv = e; $('btnInstall').hidden = false; });
    on('btnInstall', async () => {
      if (this.installEv) { this.installEv.prompt(); try { await this.installEv.userChoice; } catch (_) {} this.installEv = null; $('btnInstall').hidden = true; }
    });
    const standalone = matchMedia('(display-mode: standalone)').matches || matchMedia('(display-mode: fullscreen)').matches || navigator.standalone;
    const ios = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    if (!standalone && ios) $('iosHint').hidden = false;
    if (!standalone && !ios && this.touch) $('androidHint').hidden = false;
    if (!standalone && !this.touch && !DESKTOP) $('pcHint').hidden = false;
    if (DESKTOP) {
      document.body.classList.add('desktop');
      $('btnQuit').hidden = false;
      on('btnQuit', () => window.close());
    }
  }
}

if ('serviceWorker' in navigator && location.protocol.startsWith('http') && !AUTOPLAY && !DESKTOP) {
  window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
}

// Сначала — модели оружия и рук (один раз, дальше берутся из кэша), потом сама игра
try {
  const [guns, hands] = await Promise.all([loadArsenal(), loadHands()]);
  if (!guns || !hands) throw new Error('Не загрузились модели оружия (папка models). Проверьте соединение и обновите страницу.');
  fillGuns(Object.keys(WEAPONS), gunMeta);
  window.__game = new Game();
  document.body.classList.add('ready');
} catch (e) {
  console.error(e);
  const el = document.getElementById('fatal');
  if (el) { el.hidden = false; el.querySelector('pre').textContent = String(e && e.stack || e); }
}
