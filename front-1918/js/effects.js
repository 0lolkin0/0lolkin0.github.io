// Эффекты: частицы (дым, грязь, огонь, искры), трассеры, вспышки света, дождь и снег
import * as THREE from './three.module.min.js';
import { rand, clamp, TAU } from './util.js';
import { Particles, PUFF, WISP, FLAME, SPRAY, STREAK, DOT, SCENE_DEPTH, occlude } from './particles.js';
import { Weather } from './weather.js';

const TRACER_CAP = 96;
const smooth = (t) => t * t * (3 - 2 * t);
class Tracers {
  constructor() {
    this.list = [];
    const g = new THREE.BufferGeometry();
    this.pos = new Float32Array(TRACER_CAP * 4 * 3);
    this.col = new Float32Array(TRACER_CAP * 4 * 3);
    const idx = new Uint16Array(TRACER_CAP * 6);
    for (let i = 0; i < TRACER_CAP; i++) {
      const v = i * 4, o = i * 6;
      idx[o] = v; idx[o + 1] = v + 1; idx[o + 2] = v + 2; idx[o + 3] = v + 2; idx[o + 4] = v + 1; idx[o + 5] = v + 3;
    }
    this.aPos = new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage);
    this.aCol = new THREE.BufferAttribute(this.col, 3).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('position', this.aPos);
    g.setAttribute('color', this.aCol);
    g.setIndex(new THREE.BufferAttribute(idx, 1));
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e5);
    this.mesh = new THREE.Mesh(g, occlude(new THREE.MeshBasicMaterial({
      vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false,
    })));
    this.mesh.material.color.setScalar(2.2);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 4;
  }
  add(ax, ay, az, bx, by, bz, speed = 420, width = 0.035, len = 7, r = 1, gg = 0.8, b = 0.45) {
    const dx = bx - ax, dy = by - ay, dz = bz - az;
    const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (d < 2) return;
    if (this.list.length >= TRACER_CAP) this.list.shift();
    this.list.push({ ax, ay, az, dx: dx / d, dy: dy / d, dz: dz / d, total: d, head: 0, speed, width, len, r, g: gg, b });
  }
  update(dt, cam) {
    const P = this.pos, C = this.col;
    P.fill(0);
    let n = 0;
    for (let i = this.list.length - 1; i >= 0; i--) {
      const t = this.list[i];
      t.head += t.speed * dt;
      const tail = Math.max(0, t.head - t.len);
      if (tail >= t.total) { this.list.splice(i, 1); continue; }
    }
    for (const t of this.list) {
      if (n >= TRACER_CAP) break;
      const head = Math.min(t.head, t.total), tail = Math.max(0, t.head - t.len);
      const x0 = t.ax + t.dx * tail, y0 = t.ay + t.dy * tail, z0 = t.az + t.dz * tail;
      const x1 = t.ax + t.dx * head, y1 = t.ay + t.dy * head, z1 = t.az + t.dz * head;
      const cx = cam.x - x0, cy = cam.y - y0, cz = cam.z - z0;
      let sx = t.dy * cz - t.dz * cy, sy = t.dz * cx - t.dx * cz, sz = t.dx * cy - t.dy * cx;
      const sl = Math.sqrt(sx * sx + sy * sy + sz * sz) || 1;
      const w = t.width * (1 + Math.sqrt(cx * cx + cy * cy + cz * cz) * 0.01);
      sx = (sx / sl) * w; sy = (sy / sl) * w; sz = (sz / sl) * w;
      const o = n * 12;
      P[o] = x0 - sx; P[o + 1] = y0 - sy; P[o + 2] = z0 - sz;
      P[o + 3] = x0 + sx; P[o + 4] = y0 + sy; P[o + 5] = z0 + sz;
      P[o + 6] = x1 - sx; P[o + 7] = y1 - sy; P[o + 8] = z1 - sz;
      P[o + 9] = x1 + sx; P[o + 10] = y1 + sy; P[o + 11] = z1 + sz;
      for (let k = 0; k < 4; k++) {
        const f = k < 2 ? 0.08 : 1;
        C[o + k * 3] = t.r * f; C[o + k * 3 + 1] = t.g * f; C[o + k * 3 + 2] = t.b * f;
      }
      n++;
    }
    this.aPos.needsUpdate = true;
    this.aCol.needsUpdate = true;
  }
}

const COL = (h) => new THREE.Color(h);
const SPOT = {}; // вместо костра свет держит луч прожектора
const C = {
  soot: COL(0x35302b), smoke: COL(0x5a544d), smokeL: COL(0x9a958c), dirt: COL(0x4a3a2a), dirtL: COL(0x7a6650),
  snow: COL(0xdfe6ee), snowD: COL(0x8f8a85), dirtP: COL(0x6e5d4a), stone: COL(0x9a958c), wood: COL(0x8a6a48), spark: COL(0xffd890), blood: COL(0x7a1010), flash: COL(0xffe0a0),
  sand: COL(0xb09a6a), sandD: COL(0xa8814f), sandL: COL(0xd3b07c), sandV: COL(0xe2c79a), heal: COL(0x70ff90), flare: COL(0xff5040), flareCore: COL(0xffffff), star: COL(0xffeccc), dust: COL(0xa49a88),
  gas: COL(0xa6a75a), gas2: COL(0x8f9650), smokeW: COL(0xc9cac6), smokeW2: COL(0xaeb0ac),
};

// Обломки с физикой: комья земли, камни и щепки от взрывов, гильзы. Летят, вращаются, отскакивают от земли
// и укрытий, скользят и останавливаются; через несколько секунд уходят в землю
const _dm = new THREE.Matrix4(), _dq = new THREE.Quaternion(), _de = new THREE.Euler(), _dp = new THREE.Vector3(), _ds = new THREE.Vector3(), _dc = new THREE.Color();
class Debris {
  constructor(scene, geo, mat, cap) {
    this.cap = cap;
    this.mesh = new THREE.InstancedMesh(geo, mat, cap);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3), 3);
    this.mesh.castShadow = true;
    this.mesh.receiveShadow = true;
    this.mesh.frustumCulled = false;
    this.mesh.count = 0;
    scene.add(this.mesh);
    this.d = [];
    this.ptr = 0;
    this.onBounce = null;
  }
  spawn(x, y, z, vx, vy, vz, sx, sy, sz, color, life) {
    let o;
    if (this.d.length < this.cap) { o = { i: this.d.length }; this.d.push(o); } else { o = this.d[this.ptr]; this.ptr = (this.ptr + 1) % this.cap; }
    o.x = x; o.y = y; o.z = z; o.vx = vx; o.vy = vy; o.vz = vz;
    o.rx = Math.random() * 6; o.ry = Math.random() * 6; o.rz = Math.random() * 6;
    o.wx = rand(-14, 14); o.wy = rand(-10, 10); o.wz = rand(-14, 14);
    o.sx = sx; o.sy = sy; o.sz = sz; o.life = life; o.max = life; o.rest = false; o.bounced = false;
    _dc.set(color);
    this.mesh.instanceColor.setXYZ(o.i, _dc.r, _dc.g, _dc.b);
    this.mesh.instanceColor.needsUpdate = true;
  }
  update(dt, world) {
    const M = this.mesh;
    let n = 0;
    for (let i = 0; i < this.d.length; i++) {
      const o = this.d[i];
      if (o.life <= 0) { _dm.makeScale(0, 0, 0); M.setMatrixAt(i, _dm); continue; }
      o.life -= dt;
      n = i + 1;
      if (!o.rest && world) {
        o.vy -= 18 * dt;
        o.x += o.vx * dt; o.y += o.vy * dt; o.z += o.vz * dt;
        o.rx += o.wx * dt; o.ry += o.wy * dt; o.rz += o.wz * dt;
        const r = Math.max(o.sx, o.sy, o.sz) * 0.5;
        const gy = world.groundAt(o.x, o.z, o.y + 0.4) + r * 0.6;
        if (o.y < gy) {
          o.y = gy;
          if (o.vy < -1.6) {
            // Отскок: теряет скорость и закручивается иначе
            o.vy = -o.vy * 0.32; o.vx *= 0.62; o.vz *= 0.62;
            o.wx *= -0.6; o.wz *= 0.6;
            if (!o.bounced && this.onBounce) this.onBounce(o.x, o.y, o.z);
            o.bounced = true;
          } else {
            o.vy = 0;
            const f = Math.exp(-dt * 7);
            o.vx *= f; o.vz *= f; o.wx *= f; o.wy *= f; o.wz *= f;
            if (Math.abs(o.vx) + Math.abs(o.vz) < 0.05) o.rest = true;
          }
        }
      }
      // В конце жизни медленно уходит в землю
      const sink = o.life < 1.2 ? (1.2 - o.life) * 0.12 : 0;
      _dq.setFromEuler(_de.set(o.rx, o.ry, o.rz));
      _dm.compose(_dp.set(o.x, o.y - sink, o.z), _dq, _ds.set(o.sx, o.sy, o.sz));
      M.setMatrixAt(i, _dm);
    }
    M.count = n;
    M.instanceMatrix.needsUpdate = true;
  }
}

export class Effects {
  // T — свет карты в это время суток
  constructor(scene, quality, theme, T) {
    this.scene = scene;
    this.q = quality;
    const winter = theme === 'winter', sandy = theme === 'desert';
    // Земля, пыль и комья — в цвет карты: снег, песок или грунт
    this.G = winter ? { dirt: C.snowD, light: C.snow, dust: C.snow, puff: C.snow, clod: 0x4a4038, soft: 1 } : sandy ? { dirt: C.sandD, light: C.sandL, dust: C.sandL, puff: C.sandL, clod: 0x9a784c } : { dirt: C.dirt, light: C.dirtL, dust: C.dust, puff: C.dirtP, clod: 0x4b3a2a };
    this.veil = 0; this.veilT = 0;
    this.k = quality >= 2 ? 1 : 0.6; // на слабых устройствах частиц меньше
    this.night = T.time === 'night'; this.starMax = 520 * (T.star ?? 1);
    this.fx = new Particles(quality >= 2 ? 3200 : 1700, T, quality >= 2);
    scene.add(this.fx.mesh);
    this.tracers = new Tracers();
    scene.add(this.tracers.mesh);
    this.lights = [];
    this.setLights(3);
    // Обломки и гильзы
    const chunkGeo = new THREE.DodecahedronGeometry(0.5, 0);
    this.debris = new Debris(scene, chunkGeo, new THREE.MeshStandardMaterial({ roughness: 0.95, metalness: 0 }), quality >= 2 ? 520 : 240);
    const caseGeo = new THREE.CylinderGeometry(0.5, 0.5, 1, 7);
    this.brass = new Debris(scene, caseGeo, new THREE.MeshStandardMaterial({ roughness: 0.35, metalness: 0.85 }), 60);
    this.world = null;
    this.weather = T.weather ? new Weather(T.weather, quality, T) : null;
    if (this.weather) scene.add(this.weather.obj);
    this.emitters = []; this.fires = []; this.spot = null; // spot — где сейчас луч прожектора
    // Ночной свет: ближний костёр и осветительная ракета. Источники постоянные — иначе шейдеры пересобирались бы в бою
    this.star = null; this.starT = rand(4, 9); this.starK = 0; this.onStar = null;
    if (this.night) {
      this.starL = new THREE.PointLight(0xfff0d2, 0, 190, 1.5); scene.add(this.starL);
      if (quality >= 1) { this.fireL = new THREE.PointLight(0xff8a3c, 0, 34, 1.6); scene.add(this.fireL); this.fireAt = null; this.fireK = 0; }
    }
  }
  // Костры у точек: ночью горят и освещают всё вокруг, днём чуть дымят
  burn(dt, cam) {
    let best = null, bd = 80 * 80, out = false;
    for (const f of this.fires) {
      if (f.s && (f.t -= dt) <= 0) { out = true; continue; } // догорело
      const dx = f.x - cam.x, dz = f.z - cam.z, d2 = dx * dx + dz * dz;
      if (d2 > 160 * 160) continue;
      if (d2 < bd) { bd = d2; best = f; }
      f.acc = (f.acc || 0) + dt * (f.s ? 13 : this.night ? (d2 < 3600 ? 15 : 7) : d2 < 6400 ? 5 : 0);
      while (f.acc > 1) { f.acc -= 1; if (f.s) this.fire(f.x + rand(-1, 1) * f.s, f.y + 0.3, f.z + rand(-1, 1) * f.s, f.s * Math.min(1, 0.4 + f.t / 30)); else if (this.night) this.fire(f.x, f.y + 0.3, f.z, 0.5, false); else this.thread(f.x, f.y + 0.45, f.z); }
    }
    if (out) this.fires = this.fires.filter((f) => !f.s || f.t > 0);
    const L = this.fireL, S = this.spot;
    if (!L) return;
    if (S && (S.x - cam.x) ** 2 + (S.z - cam.z) ** 2 < Math.min(bd, 2500)) best = SPOT;
    // К другому костру свет переходит через темноту, а не прыжком
    if (best !== this.fireAt) { this.fireK = Math.max(0, this.fireK - dt * 3); if (this.fireK === 0) this.fireAt = best; } else this.fireK = Math.min(1, this.fireK + dt * 3);
    const f = this.fireAt;
    if (!f || (f === SPOT && !S)) { L.intensity = 0; return; }
    if (f === SPOT) { L.color.setHex(0xdfeaff); L.distance = 17; L.position.set(S.x, S.y, S.z); L.intensity = 60 * this.fireK; return; }
    L.color.setHex(0xff8a3c); L.distance = 34;
    const t = (this.burnT = (this.burnT || 0) + dt);
    L.position.set(f.x + Math.sin(t * 9) * 0.06, f.y + 1.05 + Math.sin(t * 13) * 0.05, f.z);
    L.intensity = 17 * this.fireK * (0.86 + 0.09 * Math.sin(t * 11.3) + 0.07 * Math.sin(t * 23.7 + 1.3));
  }
  // Столб чёрного дыма над остовом: поднимается высоко, ширится и клонится по ветру
  column(x, y, z, s) { this.fx.spawn(PUFF, x + rand(-0.3, 0.3) * s, y, z + rand(-0.3, 0.3) * s, rand(-0.25, 0.25), rand(2, 3.1), rand(-0.25, 0.25), rand(0.9, 1.4) * s, 2.4, rand(7, 11), C.soot, 0.4, -0.1, 0.1); }
  // Горящий лоскут: падает, кувыркаясь, и гаснет
  ember(x, y, z) { this.fx.spawn(DOT, x, y, z, rand(-2.5, 2.5), rand(-3, 1), rand(-2.5, 2.5), rand(0.25, 0.6), -0.15, rand(2, 4.5), C.spark, 1, 2.2, 0.5, -1); }
  // Тонкая струйка дыма: угли костра, труба полевой кухни
  thread(x, y, z) { this.fx.spawn(WISP, x + rand(-0.06, 0.06), y, z + rand(-0.06, 0.06), rand(-0.08, 0.08), rand(0.8, 1.15), rand(-0.08, 0.08), rand(0.26, 0.4), 3.2, rand(2.6, 4.2), C.smokeL, 0.2, -0.03, 0.15); }
  // Осветительная ракета: взлетает над полем, раскрывает парашют и долго опускается, заливая землю белым светом
  starShell(dt, cam) {
    const L = this.starL, F = this.fx, S = this.star;
    if (!S) {
      L.intensity = 0; this.starK = 0;
      if ((this.starT -= dt) > 0 || !this.world) return;
      const a = Math.random() * TAU, r = rand(18, 75), x = Math.max(-115, Math.min(115, cam.x * 0.8 + Math.cos(a) * r)), z = Math.max(-115, Math.min(115, cam.z * 0.8 + Math.sin(a) * r)), y = this.world.height(x, z);
      this.star = { x: x - 14, y: y + 1, z: z - 6, top: y + rand(46, 58), t: 0, life: rand(20, 27), open: false };
      if (this.onStar) this.onStar(x, y, z);
      return;
    }
    S.t += dt;
    if (!S.open) {
      S.y += dt * 44; S.x += dt * 11; S.z += dt * 4.7;
      F.spawn(DOT, S.x, S.y, S.z, 0, -4, 0, 0.7, 0, 0.35, C.star, 0.9, 0, 0, -1, 1, 0.5);
      if (S.y >= S.top) { S.open = true; S.t = 0; F.spawn(DOT, S.x, S.y, S.z, 0, 0, 0, 9, 0.6, 0.18, C.star, 1, 0, 0, -1); }
      return;
    }
    const k = smooth(Math.min(1, S.t / 0.5)) * smooth(Math.min(1, (S.life - S.t) / 3)) * (0.93 + 0.07 * Math.sin(S.t * 31) * Math.sin(S.t * 17));
    S.y -= dt * 1.5; S.x += F.wind.x * dt; S.z += F.wind.y * dt;
    L.position.set(S.x, S.y, S.z); L.intensity = this.starMax * k; this.starK = k;
    F.spawn(DOT, S.x, S.y, S.z, 0, 0, 0, 3.4, 0, 0.06, C.star, 0.5 * k, 0, 0, -1);
    F.spawn(DOT, S.x, S.y, S.z, 0, 0, 0, 0.9, 0, 0.06, C.flareCore, k, 0, 0, -1);
    S.puff = (S.puff || 0) + dt * 5;
    if (S.puff > 1) { S.puff = 0; F.spawn(PUFF, S.x, S.y + 0.6, S.z, rand(-0.2, 0.2), 0.8, rand(-0.2, 0.2), 0.7, 2.4, 3.4, C.star, 0.5, 0, 0.2); }
    if (S.t >= S.life || S.y < S.top - 42) { this.star = null; this.starT = rand(8, 20); }
  }
  // Куда рисовать частицы, трассеры и осадки: с пост-обработкой — отдельным слоем поверх тумана, иначе прямо в сцену
  attach(post, cam) {
    const host = (post && post.fx) || this.scene, on = host !== this.scene;
    SCENE_DEPTH.value = on ? post.gDepth : null;
    this.fx.soft(on, cam);
    if (on && post.atmo) { const a = post.atmo.uniforms, u = this.fx.mat.uniforms; u.uAirCol.value = a.uFogCol.value; u.uAirSun.value = a.uSunCol.value; this.air = a; } else { this.air = null; this.fx.mat.uniforms.uAir.value.x = 0; }
    if (this.weather) this.weather.layer(on);
    for (const o of [this.fx.mesh, this.tracers.mesh, this.weather && this.weather.obj]) if (o && o.parent !== host) { host.add(o); o.material.needsUpdate = true; }
  }
  // Пул точечных источников для вспышек: их число постоянно (иначе шейдеры пересобираются), лишние гаснут
  setLights(n) {
    n = Math.max(1, Math.min(8, n | 0));
    while (this.lights.length < n) {
      const l = new THREE.PointLight(0xffb060, 0, 30, 1.6);
      this.scene.add(l);
      this.lights.push({ l, t: 0, dur: 1, peak: 0 });
    }
    while (this.lights.length > n) this.scene.remove(this.lights.pop().l);
  }
  // Берём источник, который сейчас светит слабее всех: взрыв не «перебьёт» вспышка выстрела рядом
  flash(x, y, z, peak, dist, dur, color = 0xffb060, slot = -1) {
    let L = slot >= 0 ? this.lights[slot] : null;
    if (!L) {
      let best = Infinity;
      for (const c of this.lights) {
        const k = c.t > 0 ? c.peak * (c.t / c.dur) : 0;
        if (k < best) { best = k; L = c; }
      }
      if (L.t > 0 && L.peak * (L.t / L.dur) > peak) return;
    }
    L.l.position.set(x, y, z);
    L.l.color.setHex(color);
    L.l.distance = dist;
    L.peak = peak; L.t = dur; L.dur = dur;
  }
  // Взрыв по стадиям: вспышка → огненный шар, остывающий в сажу → фонтан земли и комья со шлейфами → кольцо пыли →
  // дым, который ещё несколько секунд сносит ветром. Высоко над землёй — без земли и пыли
  explosion(x, y, z, s = 1) {
    const F = this.fx, G = this.G, k = this.k, q = Math.sqrt(s), N = (n) => Math.max(2, Math.round(n * k * Math.min(1.5, 0.6 + s * 0.4)));
    const low = !this.world || y - this.world.height(x, z) < 1.6;
    this.flash(x, y + 1.5, z, 70 * s, 30 * s, 0.32);
    F.spawn(DOT, x, y + 0.8 * s, z, 0, 0, 0, 7.5 * s, 0.4, 0.09, C.flash, 1, 0, 0, -1);
    // Огненный шар
    for (let i = N(11); i--;) {
      const a = Math.random() * TAU, u = Math.random(), v = rand(3, 9) * s * (1 - u * 0.4);
      F.spawn(i % 3 ? PUFF : FLAME, x + Math.cos(a) * 0.3 * s, y + rand(0.3, 1.1) * s, z + Math.sin(a) * 0.3 * s, Math.cos(a) * v, rand(1.5, 7) * s * (0.4 + u), Math.sin(a) * v,
        rand(1.3, 2.3) * s, 1.1, rand(0.45, 0.95), C.soot, 0.95, -1.5, 4.2, rand(1.1, 1.5), rand(1.5, 2.1));
    }
    // Искры
    for (let i = N(12); i--;) {
      const a = Math.random() * TAU, v = rand(5, 17) * q;
      F.spawn(DOT, x, y + 0.5, z, Math.cos(a) * v, rand(3, 15) * q, Math.sin(a) * v, rand(0.35, 0.7), 0, rand(0.35, 0.9), C.spark, 1, 10, 0.8, -1, 1, 0.09);
    }
    // Тёмный столб дыма
    for (let i = N(8); i--;) {
      const a = Math.random() * TAU, v = rand(0.3, 2) * s, h = Math.random();
      F.spawn(PUFF, x + Math.cos(a) * 0.6 * s, y + (0.6 + h * 2.4) * s, z + Math.sin(a) * 0.6 * s, Math.cos(a) * v, (0.7 + h * 4) * rand(0.8, 1.2) * q, Math.sin(a) * v,
        rand(1.9, 3.1) * s, 1.5, rand(3.2, 6.2), i % 2 ? C.soot : C.smoke, 0.62, -0.12, 1.1, i % 3 ? 0 : 0.7, 7);
    }
    if (!low) return;
    // Комья земли и камни с настоящей физикой: разлетаются, катятся и остаются лежать
    for (let i = Math.round((this.q >= 2 ? 16 : 8) * Math.min(2, s)); i--;) {
      const a = Math.random() * TAU, sp = rand(2.5, 8) * s, sz = rand(0.07, 0.2) * q, stone = Math.random() < 0.25;
      this.debris.spawn(x + Math.cos(a) * 0.4, y + 0.4, z + Math.sin(a) * 0.4, Math.cos(a) * sp, rand(5, 12) * s, Math.sin(a) * sp,
        sz, sz * rand(0.6, 1), sz * rand(0.7, 1.1), stone ? 0x6d6a62 : G.clod, rand(7, 11));
    }
    // Фонтан: в середине выше, по краям ниже — получается характерный «куст»
    for (let i = N(11); i--;) {
      const a = Math.random() * TAU, u = Math.random(), v = (0.6 + u * 4.2) * q;
      F.spawn(SPRAY, x + Math.cos(a) * u * 0.8 * s, y + rand(0.3, 1) * s, z + Math.sin(a) * u * 0.8 * s, Math.cos(a) * v, (13.5 - u * 7) * q * rand(0.8, 1.1), Math.sin(a) * v,
        rand(1.5, 2.4) * s, 1.3, rand(1.1, 1.7), i % 3 ? G.dirt : G.light, 1, 12, 0.45);
    }
    for (let i = N(12); i--;) {
      const a = Math.random() * TAU, u = Math.random(), v = (2 + u * 7) * q;
      F.spawn(STREAK, x + Math.cos(a) * 0.4, y + 0.5, z + Math.sin(a) * 0.4, Math.cos(a) * v, (15 - u * 7) * q * rand(0.8, 1.15), Math.sin(a) * v,
        rand(1.1, 2.1) * q, 0.7, rand(0.8, 1.4), i % 2 ? G.dirt : G.light, 0.95, 14, 0.4, 0, 1, rand(0.2, 0.34));
    }
    // Земляная пыль: столбом вверх и кольцом по земле
    for (let i = N(7); i--;) {
      const a = Math.random() * TAU, v = rand(0.4, 2.2) * s;
      // Снежная пыль легче и прозрачнее земляной: плотный белый клуб на фоне дыма смотрелся бы мячом
      F.spawn(G.soft ? WISP : PUFF, x + Math.cos(a) * 0.5 * s, y + 0.5 * s, z + Math.sin(a) * 0.5 * s, Math.cos(a) * v, rand(3, 8.5) * q * (G.soft ? 0.7 : 1), Math.sin(a) * v,
        rand(1.3, 2.3) * s, 1.7, rand(1.7, 3), G.puff, G.soft ? 0.42 : 0.8, 1.4, 1.5);
    }
    for (let i = 0, n = N(13); i < n; i++) {
      const a = (i + Math.random() * 0.7) / n * TAU, v = rand(6.5, 10.5) * s;
      F.spawn(i % 3 ? PUFF : WISP, x + Math.cos(a) * 0.8 * s, y + 0.35, z + Math.sin(a) * 0.8 * s, Math.cos(a) * v, rand(0.3, 1.1), Math.sin(a) * v,
        rand(1.1, 1.8) * s, 1.9, rand(1.5, 2.9), G.dust, 0.5, -0.05, 2.7);
    }
  }
  airburst(x, y, z) {
    const F = this.fx;
    this.flash(x, y, z, 30, 30, 0.25);
    F.spawn(DOT, x, y, z, 0, 0, 0, 6, 0.4, 0.08, C.flash, 1, 0, 0, -1);
    for (let i = 0; i < 6; i++) F.spawn(PUFF, x, y, z, rand(-4, 4), rand(-3, 4), rand(-4, 4), rand(1.3, 2.4), 1, rand(0.4, 0.8), C.soot, 0.95, 0, 3, 1.3, 1.8);
    for (let i = 0; i < 8; i++) F.spawn(PUFF, x, y, z, rand(-2.4, 2.4), rand(-1.4, 2), rand(-2.4, 2.4), rand(1.8, 3.4), 1.2, rand(3.5, 6), C.soot, 0.7, -0.05, 0.9);
    for (let i = 0; i < 8; i++) F.spawn(DOT, x, y, z, rand(-13, 13), rand(-9, 13), rand(-13, 13), 0.55, 0, rand(0.3, 0.6), C.spark, 1, 9, 0.6, -1, 1, 0.1);
  }
  impact(x, y, z, nx, ny, nz, mat) {
    const F = this.fx;
    let col = C.dirt, light = C.dirtL, sparks = 0, soft = false;
    if (mat === 'dirt') { col = this.G.dirt; light = this.G.dust; soft = true; }
    else if (mat === 'stone') { col = C.stone; light = C.dust; sparks = 1; }
    else if (mat === 'wood') { col = C.wood; light = C.dust; }
    else if (mat === 'metal') { col = C.smokeL; light = C.stone; sparks = 5; }
    else if (mat === 'sand') { col = C.sand; light = C.dust; soft = true; }
    // Земля выбрасывается столбиком вверх, камень и дерево — крошкой от поверхности
    if (soft) {
      for (let i = 0; i < 2; i++) F.spawn(SPRAY, x, y + 0.12, z, nx * 1.2 + rand(-0.5, 0.5), rand(2.6, 4.6), nz * 1.2 + rand(-0.5, 0.5), rand(0.32, 0.5), 1.4, rand(0.45, 0.7), i ? light : col, 1, 9, 0.5);
      F.spawn(STREAK, x, y + 0.1, z, nx + rand(-0.6, 0.6), rand(4, 6.5), nz + rand(-0.6, 0.6), rand(0.5, 0.85), 0.4, rand(0.3, 0.45), col, 0.95, 10, 0.5, 0, 1, 0.3);
    } else if (mat !== 'metal') for (let i = 0; i < 2; i++) F.spawn(SPRAY, x + nx * 0.08, y + ny * 0.08, z + nz * 0.08, nx * rand(1.5, 3.5) + rand(-0.7, 0.7), ny * 2 + rand(0.4, 1.8), nz * rand(1.5, 3.5) + rand(-0.7, 0.7), rand(0.22, 0.36), 1.5, rand(0.35, 0.6), i ? light : col, 1, 10, 0.6);
    F.spawn(PUFF, x + nx * 0.2, y + ny * 0.2, z + nz * 0.2, nx * 0.9, 0.6, nz * 0.9, rand(0.32, 0.5), 2, rand(0.8, 1.3), light, mat === 'metal' ? 0.25 : 0.55, -0.1, 1.6);
    // Сколы камня и щепки
    if ((mat === 'stone' || mat === 'wood') && Math.random() < 0.6) {
      const sz = rand(0.025, 0.05);
      this.debris.spawn(x + nx * 0.05, y + ny * 0.05, z + nz * 0.05, nx * rand(1, 3) + rand(-1, 1), ny * 2 + rand(1, 3), nz * rand(1, 3) + rand(-1, 1),
        mat === 'wood' ? sz * 0.5 : sz, sz, mat === 'wood' ? sz * 2.5 : sz, mat === 'wood' ? 0x7a5a3a : 0x8a857a, rand(4, 6));
    }
    if (sparks > 1) F.spawn(DOT, x + nx * 0.05, y + ny * 0.05, z + nz * 0.05, 0, 0, 0, 0.6, 0.2, 0.06, C.flash, 1, 0, 0, -1);
    for (let i = 0; i < sparks; i++) F.spawn(DOT, x, y, z, nx * 6 + rand(-4, 4), ny * 6 + rand(-1, 4), nz * 6 + rand(-4, 4), rand(0.2, 0.42), 0, rand(0.14, 0.3), C.spark, 1, 10, 1, -1, 1, 0.09);
  }
  blood(x, y, z, dx, dy, dz) {
    const F = this.fx;
    for (let i = 0; i < 2; i++) F.spawn(SPRAY, x, y, z, dx * rand(1, 3) + rand(-0.6, 0.6), dy * 2 + rand(0, 1.3), dz * rand(1, 3) + rand(-0.6, 0.6), rand(0.2, 0.34), 1.1, rand(0.3, 0.5), C.blood, 0.95, 9, 0.5);
    F.spawn(WISP, x, y, z, dx * 0.6, 0.2, dz * 0.6, 0.36, 1.6, 0.4, C.blood, 0.6, 0, 2);
  }
  muzzle(x, y, z, dx, dy, dz, big = false, light = false) {
    const F = this.fx, b = big ? 1.7 : 1;
    if (light) this.flash(x + dx * 0.4, y + dy * 0.4, z + dz * 0.4, big ? 9 : 5, big ? 12 : 8, 0.06, 0xffc070);
    // Язык пламени вдоль ствола и круглый отблеск у среза
    F.spawn(DOT, x + dx * 0.24 * b, y + dy * 0.24 * b, z + dz * 0.24 * b, dx * 2, dy * 2, dz * 2, rand(0.75, 1.05) * b, 0.3, 0.05, C.flash, 1, 0, 0, -1, 1, 0.42);
    F.spawn(DOT, x, y, z, 0, 0, 0, 0.42 * b, 0.3, 0.05, C.flash, 1, 0, 0, -1);
    if (Math.random() < 0.6) F.spawn(PUFF, x + dx * 0.3, y + dy * 0.3, z + dz * 0.3, dx * 1.4, 0.3, dz * 1.4, 0.22 * b, 2.6, rand(0.6, 1), C.smokeL, 0.26, -0.2, 1.4);
  }
  // Разрыв зенитного снаряда: вспышка и плотный тёмный клубок
  flak(x, y, z) {
    const F = this.fx;
    this.flash(x, y, z, 14, 18, 0.12);
    F.spawn(DOT, x, y, z, 0, 0, 0, 2.6, 0.4, 0.07, C.flash, 1, 0, 0, -1);
    for (let i = 0; i < 3; i++) F.spawn(PUFF, x, y, z, rand(-3, 3), rand(-3, 3), rand(-3, 3), rand(0.7, 1.2), 1, rand(0.2, 0.4), C.soot, 0.95, 0, 3, 1.2, 2);
    for (let i = 0; i < 6; i++) F.spawn(PUFF, x, y, z, rand(-2.4, 2.4), rand(-2, 2.2), rand(-2.4, 2.4), rand(1.1, 1.9), 0.8, rand(2.5, 4.5), C.soot, 0.72, -0.03, 1.8);
    for (let i = 0; i < 4; i++) F.spawn(DOT, x, y, z, rand(-16, 16), rand(-12, 14), rand(-16, 16), 0.3, 0, rand(0.15, 0.35), C.spark, 1, 9, 0.6, -1, 1, 0.1);
  }
  smokePuff(x, y, z, s = 1, dark = false) {
    this.fx.spawn(PUFF, x + rand(-0.4, 0.4) * s, y, z + rand(-0.4, 0.4) * s, rand(-0.3, 0.3), rand(1, 2), rand(-0.3, 0.3), rand(0.9, 1.6) * s, 2, rand(3, 5.5), dark ? C.soot : C.smokeL, dark ? 0.6 : 0.42, -0.15, 0.3);
  }
  fire(x, y, z, s = 1, smoke = true) {
    const F = this.fx, hot = Math.random();
    F.spawn(FLAME, x + rand(-0.45, 0.45) * s, y, z + rand(-0.45, 0.45) * s, rand(-0.3, 0.3), rand(1.3, 2.8), rand(-0.3, 0.3), rand(0.7, 1.35) * s, 0.5, rand(0.4, 0.75), C.soot, 0.95, -1, 0.5, 0.95 + hot * 0.4, 0.75);
    if (hot < 0.25 && smoke) F.spawn(PUFF, x, y + 0.7 * s, z, rand(-0.3, 0.3), rand(1.4, 2.4), rand(-0.3, 0.3), rand(0.6, 1) * s, 2.2, rand(1.6, 2.8), C.soot, 0.5, -0.2, 0.4, 0.5, 5);
    else if (hot > 0.8) F.spawn(DOT, x + rand(-0.4, 0.4) * s, y + 0.4, z + rand(-0.4, 0.4) * s, rand(-0.8, 0.8), rand(1.8, 3.6), rand(-0.8, 0.8), 0.07, 0, rand(0.6, 1.3), C.spark, 1, -0.6, 0.4, -1);
  }
  // Струя огнемёта: языки пламени летят вдоль линии огня, раздуваются и поднимаются, на излёте — чёрный дым
  jet(x, y, z, dx, dy, dz, len) {
    const F = this.fx, V = 24, life = Math.max(0.12, len / V);
    for (let i = 0; i < 5; i++) {
      const o = i / 5 * 2 * Math.min(1, len / 4), k = 0.05 * V;
      F.spawn(i % 2 ? FLAME : PUFF, x + dx * o, y + dy * o, z + dz * o, dx * V + rand(-k, k), dy * V + rand(-k, k) * 0.6, dz * V + rand(-k, k),
        rand(0.24, 0.36), rand(4, 6.5), life * rand(0.9, 1.25), C.soot, 0.9, -1.5, 0.25, rand(0.85, 1.1), 0.4);
    }
    // Сплошное тело струи: чем дальше от сопла, тем шире
    for (let i = 0; i < 8; i++) {
      const o = Math.pow(Math.random(), 2.1) * len * 0.85, r = 0.02 + o * 0.035, sz = 0.22 + o * 0.14;
      F.spawn(i % 2 ? FLAME : PUFF, x + dx * o + rand(-r, r), y + dy * o + rand(-r, r), z + dz * o + rand(-r, r), dx * (3 + o), dy * (3 + o) + 0.5, dz * (3 + o),
        sz * rand(0.85, 1.3), 0.8, rand(0.14, 0.26), C.soot, 0.85, -1.5, 0.5, rand(0.7, 1) + 0.35 * Math.max(0, 1 - o / 3), 0.4);
    }
    if (Math.random() < 0.6) F.spawn(PUFF, x + dx * len * 0.85, y + dy * len * 0.85 + 0.5, z + dz * len * 0.85, dx * 2 + rand(-0.6, 0.6), rand(1.4, 2.6), dz * 2 + rand(-0.6, 0.6), rand(0.8, 1.4), 2, rand(1.6, 2.8), C.soot, 0.6, -0.25, 0.6, 0.7, 5);
    if (len < 13) this.fire(x + dx * len, y + dy * len, z + dz * len, 1.1);
  }
  flareGlow(x, y, z) {
    const F = this.fx;
    F.spawn(DOT, x, y, z, 0, 0, 0, 1.6, 0.2, 0.08, C.flare, 0.9, 0, 0, -1);
    F.spawn(DOT, x, y, z, 0, 0, 0, 0.5, 0, 0.08, C.flareCore, 1, 0, 0, -1);
    if (Math.random() < 0.4) F.spawn(PUFF, x, y, z, rand(-0.2, 0.2), rand(-0.2, 0.3), rand(-0.2, 0.2), 0.45, 2.6, 2, C.smokeL, 0.32, 0, 0.2);
  }
  // Гильза: вылетает вправо-вверх от затвора, звенит о землю
  casing(x, y, z, vx, vy, vz, color = 0xc9a24a, k = 1) {
    this.brass.spawn(x, y, z, vx, vy, vz, 0.011 * k, 0.032 * k, 0.011 * k, color, 4);
  }
  // Обломки разрушенного укрытия, стены или крыши: куски летят от взрыва и остаются лежать; облако пыли
  shatter(pc, fx, fz) {
    const n = pc.roofPiece ? 24 : pc.strength >= 3 ? 12 : pc.strength === 2 ? 8 : 6;
    const dx = pc.x - (fx ?? pc.x), dz = pc.z - (fz ?? pc.z), l = Math.hypot(dx, dz) || 1;
    const ux = dx / l, uz = dz / l, wood = pc.strength === 1 || pc.roofPiece;
    for (let i = 0; i < n; i++) {
      const sz = pc.strength >= 3 || pc.roofPiece ? rand(0.12, 0.34) : rand(0.08, 0.22), sp = rand(1.5, 6);
      this.debris.spawn(pc.x + rand(-1, 1) * pc.rad * 0.8, rand(pc.y0 + 0.2, Math.max(pc.y0 + 0.4, pc.y1)), pc.z + rand(-1, 1) * pc.rad * 0.8,
        ux * sp + rand(-2, 2), rand(1.5, 6), uz * sp + rand(-2, 2), wood ? sz * 0.5 : sz, sz * rand(0.6, 1), wood ? sz * rand(1.8, 3) : sz * rand(0.8, 1.2), pc.color, rand(10, 18));
    }
    const F = this.fx, dust = pc.hay ? C.sand : C.dust;
    for (let i = 0; i < (pc.roofPiece ? 12 : 6); i++) {
      F.spawn(i % 4 ? PUFF : WISP, pc.x + rand(-1, 1) * pc.rad, rand(pc.y0 + 0.3, pc.y1 + 0.3), pc.z + rand(-1, 1) * pc.rad, ux * rand(0, 2.4) + rand(-1, 1), rand(0.4, 1.6), uz * rand(0, 2.4) + rand(-1, 1),
        rand(1.4, 2.4), 1.7, rand(2, 4), dust, 0.62, -0.05, 0.9);
    }
    for (let i = 0; i < 4; i++) F.spawn(SPRAY, pc.x + rand(-0.6, 0.6) * pc.rad, rand(pc.y0 + 0.4, pc.y1), pc.z + rand(-0.6, 0.6) * pc.rad, ux * rand(1, 5) + rand(-1.5, 1.5), rand(1.5, 5), uz * rand(1, 5) + rand(-1.5, 1.5), rand(1, 1.7), 1.2, rand(0.7, 1.2), wood ? C.wood : C.stone, 1, 11, 0.4);
  }
  // Пыль от рухнувшего блока: плотный клуб у места удара и облако, которое медленно расползается
  rubbleDust(x, y, z, k, wood) {
    const F = this.fx, col = wood ? C.dust : C.stone, now = performance.now();
    // При обвале целого дома клубов не больше семидесяти в секунду
    if (now - (this.rdT || 0) > 1000) { this.rdT = now; this.rdN = 0; }
    if (this.rdN++ > 70) return;
    for (let i = 0; i < 2; i++) F.spawn(i ? WISP : PUFF, x + rand(-0.6, 0.6) * k, y + rand(-0.2, 0.5), z + rand(-0.6, 0.6) * k, rand(-1.3, 1.3), rand(0.2, 1.4), rand(-1.3, 1.3), rand(1.3, 2.3) * k, 1.9, rand(1.4, 2.6), C.dust, 0.6, -0.04, 1.5);
    if (this.rdN % 3 === 0) F.spawn(PUFF, x + rand(-0.8, 0.8), y + 0.3, z + rand(-0.8, 0.8), rand(-0.5, 0.5), rand(0.35, 0.9), rand(-0.5, 0.5), rand(2.4, 3.8) * k, 1.1, rand(3.5, 6), C.dust, 0.34, -0.03, 0.5);
    F.spawn(SPRAY, x, y, z, rand(-1.5, 1.5), rand(1, 3.5), rand(-1.5, 1.5), rand(0.9, 1.6) * k, 1.2, rand(0.5, 0.9), col, 0.8, 7, 0.6);
  }
  // Пыль из-под гусениц и колёс
  dust(x, y, z, s = 1) {
    this.fx.spawn(Math.random() < 0.5 ? PUFF : WISP, x, y, z, rand(-0.5, 0.5), rand(0.4, 1.1), rand(-0.5, 0.5), rand(0.8, 1.4) * s, 2, rand(1.1, 2.1), this.G.dust, 0.3, -0.1, 0.8);
  }
  // Клуб газа или дыма внутри облака радиуса r
  cloudPuff(type, x, y, z, r) {
    const a = Math.random() * TAU, d = Math.sqrt(Math.random()) * r * 0.85, gas = type === 'gas', h = Math.random();
    this.fx.spawn(gas && h < 0.45 ? WISP : PUFF, x + Math.cos(a) * d, y + rand(0.3, gas ? 1.7 : 2.8), z + Math.sin(a) * d, rand(-0.35, 0.35), rand(0.02, 0.3), rand(-0.35, 0.35),
      rand(3, 4.8), 0.6, rand(3.6, 5.6), gas ? (h < 0.5 ? C.gas : C.gas2) : (h < 0.5 ? C.smokeW : C.smokeW2), gas ? 0.36 : 0.72, -0.02, 0.25);
  }
  heal(x, y, z) {
    this.fx.spawn(DOT, x + rand(-0.4, 0.4), y, z + rand(-0.4, 0.4), 0, 1.2, 0, 0.2, 0, 0.7, C.heal, 0.8, 0, 0, -1);
  }
  update(dt, cam) {
    this.fx.update(dt, cam);
    if (this.air) this.fx.mat.uniforms.uAir.value.set(this.air.uDensity.value, this.air.uFalloff.value, this.air.uBaseH.value);
    this.tracers.update(dt, cam);
    this.debris.update(dt, this.world);
    this.brass.update(dt, this.world);
    for (const L of this.lights) {
      if (L.t > 0) {
        L.t -= dt;
        const k = Math.max(0, L.t / L.dur);
        L.l.intensity = L.peak * k * k;
      } else L.l.intensity = 0;
    }
    if (this.weather) this.weather.update(dt);
    if (this.fires.length || this.spot || this.fireAt) this.burn(dt, cam);
    if (this.starL) this.starShell(dt, cam);
    // Песчаная буря: по ветру несутся полупрозрачные полотнища пыли
    if (this.veil > 0.02 && this.world) {
      this.veilT -= dt * (0.35 + this.veil);
      while (this.veilT <= 0) {
        this.veilT += 0.11;
        const x = cam.x + rand(-26, 12), z = cam.z + rand(-22, 22), v = 7 + this.veil * 9;
        this.fx.spawn(WISP, x, this.world.height(x, z) + rand(0.3, 3.6), z, v * rand(0.7, 1.2), rand(-0.1, 0.4), rand(-1, 1), rand(4, 8), 0.7, rand(1.4, 2.4), Math.random() < 0.5 ? C.sandL : C.sandV, 0.05 + 0.16 * this.veil, 0, 0);
      }
    }
    for (const e of this.emitters) {
      e.acc = (e.acc || 0) + dt * e.rate * (e.tall ? 1.7 * this.k : 1);
      while (e.acc > 1) { e.acc -= 1; if (e.thin) this.thread(e.x, e.y, e.z); else if (e.tall) this.column(e.x, e.y, e.z, e.size || 1); else this.smokePuff(e.x, e.y, e.z, e.size || 1, true); }
    }
  }
}
