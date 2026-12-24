// Оружие в руках (вид от первого лица): отдельная сцена поверх мира. Модели — из arsenal.js, руки на скелете — из hands.js.
// При прицеливании линия «целик — мушка» проходит точно через центр экрана, туда же летит пуля; с оптикой модель прячется
import * as THREE from './three.module.min.js';
import { GeoBuilder, clamp, lerp } from './util.js';
import { TEAMS } from './config.js';
import { hasGun, gunMeta, gunPart } from './arsenal.js';
import { gunMaterial } from './gunmat.js';
import { GunRig } from './gunrig.js';
import { HandRig, handPoses } from './hands.js';
import { viewWeaponGeo, viewArmGeo } from './figure.js';

const RAD = Math.PI / 180, MM = 0.001;
// От бедра: где в кадре спусковой крючок (вправо, вверх, назад). При прицеливании: ads — от глаза до целика, fov — поле зрения
// (чем уже, тем крупнее прицел), up — насколько мушка поднята над целиком (мм), чтобы её вершина была видна целиком,
// drop — куда уходит правая кисть, если вплотную к глазу она закрывала бы угол кадра, sink — насколько ниже ложатся пальцы левой
const LONG = { hip: [0.115, -0.182, -0.36], fov: 30, up: 1.3 }, HEAVY = { hip: [0.125, -0.2, -0.36], fov: 32, up: 1.6 }, PISTOL = { hip: [0.08, -0.124, -0.375], ads: 0.32, fov: 28, up: 4.4 };
const STYLE = {
  bolt: { ...LONG, ads: 0.33 }, carbine: { ...LONG, ads: 0.32 }, semi: { ...LONG, ads: 0.33 }, auto: { ...LONG, ads: 0.28 }, smg: { ...LONG, ads: 0.29 }, atr: { ...HEAVY, ads: 0.46 },
  nagant: { ...PISTOL, up: 4 }, c96: { ...PISTOL, up: 6.6 }, shotgun: { ...LONG, ads: 0.118, up: 1.1, drop: [0.03, -0.034, 0.03], sink: 0.014 }, gl: { ...LONG, ads: 0.24, up: 3 }, lmg: { ...HEAVY, ads: 0.13 }, hmg: { ...HEAVY, ads: 0.15 }, belt: { ...HEAVY, ads: 0.15 }, flame: { ...HEAVY, ads: 0.2, up: 2 },
};
const styleOf = (id) => STYLE[id] || PISTOL;
const NO_BAYONET = new Set(['lmg', 'hmg', 'atr', 'flame', 'belt', 'gl', 'sabre']);
// Перезарядка: вид, куда выходит магазин, куда уносится, как поворачивается оружие (сдвиг вправо и вверх; тангаж, рыскание, крен)
const GRIP_T = [-0.075, 0.125, 0.3, 0.46, -0.34], BOX_T = [-0.045, 0.115, 0.24, 0.36, -0.42], CLIP_T = [-0.045, 0.03, 0.16, 0.3, 0.22];
const LOAD = {
  p08: { kind: 'mag', out: [0, -0.82, 0.57], len: 0.1, away: [-0.14, -0.4, 0.2], tilt: GRIP_T }, m1911: { kind: 'mag', out: [0, -0.98, 0.2], len: 0.11, away: [-0.14, -0.4, 0.16], tilt: GRIP_T }, c93: { kind: 'mag', out: [0, -1, 0.06], len: 0.11, away: [-0.14, -0.4, 0.14], tilt: GRIP_T },
  c96: { kind: 'clip', steps: 2, drop: 0.092, cut: 4, away: [-0.24, -0.34, 0.14], tilt: [0.01, 0.015, 0.2, 0.3, 0.12] }, nagant: { kind: 'rounds', n: 7, at: [0.0124, -0.0154, 0], tilt: [-0.05, 0.06, 0.24, 0.55, -0.75], away: [-0.1, -0.3, 0.12] },
  bolt: { kind: 'clip', steps: 2, drop: 0.058, cut: -4, away: [-0.26, -0.36, 0.16], tilt: CLIP_T }, carbine: { kind: 'clip', steps: 1, drop: 0.062, cut: -4, away: [-0.26, -0.36, 0.16], tilt: CLIP_T },
  semi: { kind: 'mag', out: [0, -1, 0.05], len: 0.11, away: [-0.16, -0.42, 0.16], tilt: BOX_T }, auto: { kind: 'mag', out: [0, -1, -0.12], len: 0.15, away: [-0.16, -0.44, 0.16], tilt: BOX_T },
  smg: { kind: 'mag', out: [-1, 0, 0.04], len: 0.13, away: [-0.4, -0.34, 0.16], tilt: [0.04, 0.045, 0.14, 0.16, 0.28] }, lmg: { kind: 'mag', out: [-0.25, 1, 0], len: 0.09, away: [-0.46, -0.4, 0.2], tilt: [-0.02, -0.02, 0.08, 0.2, 0.12] },
  hmg: { kind: 'mag', out: [0.9, -0.4, 0], len: 0.1, away: [0.02, -0.5, 0.14], tilt: [-0.09, 0.07, 0.16, 0.4, -0.3] }, belt: { kind: 'mag', out: [0.35, -1, 0], len: 0.12, away: [-0.1, -0.5, 0.14], tilt: [-0.07, 0.07, 0.14, 0.34, -0.26] },
  shotgun: { kind: 'shell', from: [-0.06, -0.24, 0.12], at: [0, -0.052, 0.012], push: [0, 0.012, -0.075], tilt: [-0.04, 0.085, 0.3, 0.3, -0.62] }, gl: { kind: 'shell', from: [-0.1, -0.26, 0.2], at: [0.04, -0.045, 0.1], push: [0, 0, -0.1], tilt: [-0.07, 0.07, 0.24, 0.42, -0.5] },
  // С оптикой обоймой не зарядить: прицел закрывает окно. Патроны идут по одному, слева под трубой
  feed: { kind: 'feed', n: 5, away: [-0.2, -0.3, 0.14], tilt: [-0.03, 0.05, 0.14, 0.42, 0.3] },
  atr: { kind: 'single', away: [-0.26, -0.34, 0.16], tilt: [-0.05, 0.02, 0.12, 0.26, 0.14] }, flame: { kind: 'none', tilt: [-0.04, 0.05, 0.2, 0.2, 0.1] },
};
// У этих после последнего выстрела затвор остаётся открытым
const LOCKS = new Set(['p08', 'c93', 'c96', 'm1911', 'semi', 'auto']);
const ease = (t) => t * t * (3 - 2 * t), seg = (k, a, b) => clamp((k - a) / (b - a), 0, 1), es = (k, a, b) => ease(seg(k, a, b));

const _q = new THREE.Quaternion(), _e = new THREE.Euler(), _v = new THREE.Vector3(), _m = new THREE.Matrix4(), _m2 = new THREE.Matrix4(), _m3 = new THREE.Matrix4(), _one = new THREE.Vector3(1, 1, 1), _p = new THREE.Vector3();
export class ViewModel {
  constructor(gfx) {
    this.gfx = gfx;
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(52, 1, 0.01, 10);
    this.hemi = new THREE.HemisphereLight(0xffffff, 0x554433, 1.2);
    this.dir = new THREE.DirectionalLight(0xffffff, 1.8);
    this.dir.position.set(-0.5, 1, 0.3);
    this.scene.add(this.hemi, this.dir);
    this.models = {};
    this.cur = null;
    this.steel = gunMaterial(gfx);
    this.magMat = gunMaterial(gfx, { cut: true });
    this.root = new THREE.Group(); // стоит в точке спускового крючка: вокруг неё оружие качается и отдаёт
    this.body = new THREE.Group(); // оси оружия
    this.root.add(this.body);
    this.scene.add(this.root);
    this.R = new HandRig(false, gfx); this.L = new HandRig(true, gfx);
    this.body.add(this.R, this.L);
    const fl = new GeoBuilder();
    for (let i = 0; i < 3; i++) fl.add(new THREE.PlaneGeometry(0.22, 0.06), GeoBuilder.mat(0, 0, -0.08, 0, Math.PI / 2, (i * Math.PI) / 3), 0xffd090, 0);
    fl.add(new THREE.PlaneGeometry(0.12, 0.12), GeoBuilder.mat(0, 0, 0, 0, 0, Math.PI / 4), 0xffe6b0, 0);
    this.flashMat = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide, toneMapped: false,
      // Свет вспышки прибавляется к кадру, а покрытие (альфа) не меняет — иначе за ней пропадал бы фон
      blending: THREE.CustomBlending, blendSrc: THREE.SrcAlphaFactor, blendDst: THREE.OneFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor });
    this.flashMat.color.setScalar(3);
    this.flash = new THREE.Mesh(fl.build(), this.flashMat);
    this.flash.visible = false;
    this.body.add(this.flash);
    // Невидимая деталь: шейдер патронов в обойме собирается заранее вместе с остальными, а не при первой перезарядке
    const pre = new THREE.Mesh(gunPart('p08', 'mag'), this.magMat); pre.visible = false; this.scene.add(pre);
    const bay = gunPart('bayonet', 'body');
    if (bay) { this.bayonet = new THREE.Mesh(bay, this.steel); this.bayonet.visible = false; this.bayonet.frustumCulled = false; this.body.add(this.bayonet); }
    this.sunI = 1.8; this.hemiI = 1.2; this.toSun = 1; this.toSky = 1; this.sunK = 1; this.skyK = 1; this.probe = 0;
    this.bobT = 0; this.kickZ = 0; this.kickR = 0; this.flashT = 0; this.shotT = 9; this.shots = 0; this.cylN = 0; this.trig = 0; this.tilt = 0; this.sprintT = 0;
    this.swayX = 0; this.swayY = 0;
    this.visible = true;
  }
  setEnv(world, envMap) {
    const T = world.theme;
    this.hemi.color.setHex(T.hemiSky); this.hemi.groundColor.setHex(T.hemiGround);
    this.dir.color.setHex(T.sun);
    this.sunI = T.sunIntensity; this.hemiI = T.hemiIntensity;
    this.scene.environment = envMap || null;
    this.dressed = null; // на другой карте другая форма: рукава перекрасим при следующей смене оружия
  }
  // Свет на оружии — тот же, что в мире: солнце и отражения неба поворачиваются вместе с головой, в тени и под крышей темнее
  light(cam, sunDir, world, dt, k) {
    _q.copy(cam.quaternion).invert();
    this.dir.position.copy(sunDir).applyQuaternion(_q);
    this.hemi.position.set(0, 1, 0).applyQuaternion(_q);
    _e.setFromRotationMatrix(cam.matrixWorld);
    this.scene.environmentRotation.set(-_e.x, -_e.y, -_e.z);
    if (--this.probe <= 0) {
      this.probe = 6;
      const p = cam.position;
      this.toSun = world.raycast(p.x, p.y, p.z, sunDir.x, sunDir.y, sunDir.z, 70) === Infinity ? 1 : 0;
      this.toSky = world.raycast(p.x, p.y, p.z, 0, 1, 0, 9) === Infinity ? 1 : 0;
    }
    const s = Math.min(1, dt * 8);
    this.sunK += (this.toSun * k - this.sunK) * s; this.skyK += (this.toSky - this.skyK) * s;
    this.dir.intensity = this.sunI * this.sunK;
    this.hemi.intensity = this.hemiI * (0.45 + 0.55 * this.skyK);
    this.scene.environmentIntensity = 0.4 + 0.6 * this.skyK;
  }
  set(team, wid, optic = false) {
    const key = wid + (optic ? 'o' : '');
    if (this.dressed !== team) { this.dressed = team; this.R.dress(TEAMS[team]); this.L.dress(TEAMS[team]); }
    if (wid === 'sabre') { this.setSabre(team); return; }
    if (!this.models[key]) {
      const rig = new GunRig(wid, this.steel, optic);
      const L = LOAD[wid] || LOAD.flame, feed = optic && L.kind === 'clip', pose = feed ? { ...handPoses(wid), LM: handPoses('atr').LM } : handPoses(wid);
      if (rig.p.mag) rig.p.mag.material = this.magMat;
      if (feed) { rig.p.mag.geometry = gunPart('atr', 'mag'); rig.p.mag.scale.setScalar(0.61); }
      this.models[key] = { wid, optic, rig, M: gunMeta(wid), pose, style: styleOf(wid), load: feed ? LOAD.feed : L };
      this.body.add(rig);
    }
    for (const k in this.models) if (this.models[k].rig) this.models[k].rig.visible = k === key;
    if (this.sabre) this.sabre.visible = false;
    const c = (this.cur = this.models[key]), t = c.M.trigger;
    this.root.visible = this.body.visible = true;
    this.anchor = [0, t[1] * MM, -t[0] * MM];
    this.body.position.set(0, -this.anchor[1], -this.anchor[2]);
    this.R.shade(wid); this.L.shade(wid);
    this.flash.position.set(0, c.M.muzzle[1] * MM, -c.M.muzzle[0] * MM - 0.01);
    this.shotT = 9; this.cylN = Math.round(this.cylN);
    if (this.bayonet) { this.bayonet.position.set(0, -0.012, -c.M.muzzle[0] * MM + 0.02); this.bayonet.visible = false; }
  }
  setSabre(team) {
    const key = 'sabre' + team;
    if (!this.sabreMat) this.sabreMat = this.gfx ? this.gfx.triplanar('fabric', { local: true, scale: 9, roughness: 0.75, strength: 0.5, env: 0.8, key: 'vm' }) : new THREE.MeshLambertMaterial({ vertexColors: true });
    if (!this.models[key]) { const g = new THREE.Group(); g.add(new THREE.Mesh(viewWeaponGeo('sabre'), this.sabreMat), new THREE.Mesh(viewArmGeo(team, 'sabre', 1), this.sabreMat)); this.scene.add(g); this.models[key] = { wid: 'sabre', optic: false, g }; }
    if (this.sabre) this.sabre.visible = false;
    this.cur = this.models[key]; this.sabre = this.cur.g; this.sabre.visible = true; this.root.visible = false;
  }
  kick(w) {
    this.kickZ = Math.min(0.14, this.kickZ + (w.kick ?? (w.side ? 0.03 : 0.022)));
    this.kickR = Math.min(0.32, this.kickR + w.recoil * (w.side ? 0.055 : 0.035));
    this.flashT = 0.045; this.shotT = 0; this.shots++; this.trig = 1;
    const c = this.cur;
    if (!c || !c.rig) return;
    const s = (0.8 + Math.random() * 0.6) * (w.side ? 0.55 : 1);
    this.flash.rotation.z = Math.random() * Math.PI; this.flash.scale.set(s, s, s);
  }
  update(dt, p, dyaw, dpitch, aspect) {
    this.camera.aspect = aspect;
    const c = this.cur;
    if (!c) { this.camera.updateProjectionMatrix(); return; }
    if (c.wid === 'sabre') { this.camera.fov = 52; this.camera.updateProjectionMatrix(); this.swing(c.g, p); return; }
    const S = c.style, w = p.weapon, LD = c.load, ads = p.adsT, e = ease(ads), speed = Math.hypot(p.vel.x, p.vel.z);
    this.camera.fov = lerp(52, S.fov, e);
    this.camera.updateProjectionMatrix();
    this.shotT += dt;
    this.bobT += dt * (p.sprinting ? 13 : p.proneT > 0.5 ? 6 : 9) * Math.min(1, speed / 4);
    const bob = Math.min(1, speed / 4) * (p.onGround ? 1 : 0.2) * (1 - ads * 0.93);
    this.swayX = lerp(this.swayX, clamp(-dyaw * 0.9, -0.05, 0.05), Math.min(1, dt * 10));
    this.swayY = lerp(this.swayY, clamp(dpitch * 0.9, -0.05, 0.05), Math.min(1, dt * 10));
    this.kickZ = Math.max(0, this.kickZ - dt * 0.6);
    this.kickR = Math.max(0, this.kickR - dt * (0.6 + this.kickR * 9));
    // Место спускового крючка в кадре: от бедра — постоянное, при прицеливании — такое, чтобы прицел встал перед глазом
    // (вершина мушки — ровно в центре экрана: туда и летит пуля)
    const [H, rear, front] = c.rig.line, a = this.anchor, h = S.hip, nose = c.optic ? 0 : Math.asin(S.up * MM / (front - rear)), sy = H - a[1], cn = Math.cos(nose), sn = Math.sin(nose), zf = -front - a[2], zr = -rear - a[2];
    let x = lerp(h[0], 0, e), y = lerp(h[1], -(sy * cn - zf * sn), e), z = lerp(h[2], -S.ads - (sy * sn + zr * cn), e);
    x += Math.cos(this.bobT) * 0.011 * bob + this.swayX * (1 - ads * 0.88);
    y += Math.abs(Math.sin(this.bobT)) * 0.011 * bob + this.swayY * (1 - ads * 0.88) + Math.sin(this.bobT * 0.08 + performance.now() * 0.0011) * 0.0012 * (1 - e);
    z += this.kickZ * (1 - ads * 0.55);
    let rx = this.kickR * (1 - ads * 0.62) + nose * e, ry = 0.02 * (1 - e), rz = -0.02 * (1 - e);
    // Бег: оружие поперёк груди
    this.sprintT = lerp(this.sprintT, p.sprinting ? 1 : 0, Math.min(1, dt * 8));
    const sp = this.sprintT * (1 - e), side = !!w.side; // вскинул оружие — поза бега сразу уходит, мушка встаёт в центр
    if (side) { y += sp * 0.02; z += sp * 0.05; rx += sp * 0.55; ry += sp * 0.12; } else { x += sp * 0.03; y -= sp * 0.035; ry += sp * 0.72; rx -= sp * 0.22; rz += sp * 0.12; }
    const A = this.animate(c, p, dt);
    // Перезарядка: ствол вверх и набок, чтобы было видно, что делают руки
    const want = p.reloadT > 0 ? (w.shellReload ? 1 : ease(clamp(Math.min(A.k / 0.13, (1 - A.k) / 0.13), 0, 1))) : 0;
    this.tilt = lerp(this.tilt, want, Math.min(1, dt * (want > this.tilt ? 11 : 9)));
    if (this.tilt > 0.002) { const s = this.tilt, t = LD.tilt; x += s * t[0]; y += s * t[1]; z += s * 0.015; rx += s * t[2]; ry += s * t[3]; rz += s * t[4]; }
    x += A.dx; y += A.dy; rx += A.rx; rz += A.rz;
    if (p.switchT > 0) { const s = Math.sin(clamp(p.switchT / 0.55, 0, 1) * Math.PI * 0.5); y -= s * 0.36; rx -= s * 0.8; }
    if (p.throwT > 0) { const s = Math.sin((p.throwT / 0.65) * Math.PI); y -= s * 0.36; rx -= s * 0.6; }
    const melee = p.meleeT > 0 || p.chargeT > 0;
    if (this.bayonet) this.bayonet.visible = melee && !side && !NO_BAYONET.has(c.wid);
    if (p.meleeT > 0) { const s = Math.sin((p.meleeT / 0.35) * Math.PI); z -= s * 0.28; ry -= s * 0.15; if (side) { rz += s * 0.7; y += s * 0.05; } }
    if (p.chargeT > 0) { z -= 0.12; x -= 0.05; ry -= 0.25; rx += 0.05; }
    if (p.proneT > 0) y -= p.proneT * 0.014 * (1 - ads);
    this.root.position.set(x, y, z);
    this.root.rotation.set(rx, ry, rz);
    this.root.updateMatrixWorld(true);
    // Локти: правый — сбоку и ниже, левый — под цевьём; вскидывая оружие, стрелок поднимает правый локоть
    _m.copy(this.body.matrixWorld).invert();
    _v.set(lerp(0.36, side ? 0.24 : 0.4, e), lerp(-0.5, side ? -0.42 : -0.34, e), lerp(0.02, 0.06, e)).applyMatrix4(_m); this.R.reach(_v.x, _v.y, _v.z);
    // Когда левая рука держит обойму над коробкой, локоть отведён влево: рукав не закрывает оружие
    const far = LD.kind === 'clip' ? A.lm || 0 : 0;
    _v.set(lerp(side ? -0.2 : -0.22, -0.52, far), lerp(-0.52, -0.36, far), lerp(side ? -0.04 : lerp(-0.12, -0.2, e), -0.24, far)).applyMatrix4(_m); this.L.reach(_v.x, _v.y, _v.z);
    this.flashT -= dt;
    this.flash.visible = this.flashT > 0 && !(c.optic && ads > 0.85);
    this.visible = !(c.optic && ads > 0.85);
    this.root.visible = this.visible;
  }
  // Подвижные части и руки. Возвращает долю перезарядки и небольшие покачивания оружия от работы рук
  animate(c, p, dt) {
    const A = this._A || (this._A = {}), w = p.weapon, id = c.wid, P = c.pose, L = c.load, s = c.rig.state, M = c.M, t = this.shotT, mag = c.rig.p.mag, B = M.bolt || {};
    A.k = 0; A.dx = A.dy = A.rx = A.rz = 0;
    let lm = 0, rb = 0, bolt = 0, turn = 0, pump = 0, hammer = 1, off = null, vis = !(M.hide || []).includes('mag'), cut = -1e9;
    s.kick = undefined;
    const fire = p.input.fire && p.reloadT <= 0 && p.mag > 0 && p.switchT <= 0;
    this.trig = lerp(this.trig, fire || t < 0.07 ? 1 : 0, Math.min(1, dt * 26));
    // ---- Выстрел: затвор ходит сам ----
    const empty = p.mag === 0 && LOCKS.has(id);
    if (B.kind !== 'turn' && B.kind !== 'pull' && B.kind !== 'pump') {
      const T = M.toggle ? 0.16 : Math.min(0.12, 54 / w.rpm), u = t / T;
      if (u < 1) bolt = u < 0.24 ? 1 - (1 - u / 0.24) ** 2 : M.toggle && u < 0.42 ? 1 : 1 - ease(seg(u, M.toggle ? 0.42 : 0.3, 1));
      if (M.toggle && u < 1) s.kick = u < 0.12 ? u / 0.12 : 1 - ease(seg(u, 0.55, 1));
      if (empty && u > 0.24) { bolt = 1; if (M.toggle) s.kick = 1 - ease(seg(u, 0.55, 1)); }
      if (t < 0.03) hammer = 0;
    }
    if (id === 'nagant') { hammer = t < 0.09 ? 0 : es(t, 0.1, 0.27); this.cylN = lerp(this.cylN, this.shots, t < 0.1 ? 0 : Math.min(1, dt * 22)); } else if (id === 'gl') { hammer = t < 0.1 ? 0 : es(t, 0.16, 0.4); this.cylN = lerp(this.cylN, this.shots, t < 0.14 ? 0 : Math.min(1, dt * 12)); }
    s.pan = lerp(s.pan, -this.shots * 0.2618, Math.min(1, dt * 24));
    // ---- Перезаряжание вручную после выстрела ----
    if (w.cycle && p.reloadT <= 0 && p.mag > 0) {
      const T = id === 'bolt' ? [0.2, 0.98] : id === 'carbine' ? [0.14, 0.64] : [0.15, 0.6], u = seg(t, T[0], T[1]);
      if (u > 0 && u < 1) {
        if (B.kind === 'pump') { pump = es(u, 0.08, 0.42) - es(u, 0.52, 0.9); hammer = u > 0.3 ? 1 : 0; A.rx = pump * 0.05; A.dy = -pump * 0.012; A.rz = -pump * 0.05; } else {
          rb = es(u, 0, 0.16) - es(u, 0.84, 1); turn = es(u, 0.14, 0.28) - es(u, 0.72, 0.84); bolt = es(u, 0.26, 0.47) - es(u, 0.53, 0.74);
          A.rz = -(turn * 0.09 + bolt * 0.03); A.rx = bolt * 0.05; A.dy = -turn * 0.008; A.dx = -turn * 0.006;
        }
      } else if (t < T[0] && B.kind === 'pump') hammer = 0;
    }
    // ---- Перезарядка ----
    if (p.reloadT > 0) {
      const k = (A.k = clamp(1 - p.reloadT / (w.reload * (w.shellReload ? (this.shellFirst ? 1.3 : 1) : p.mag === 0 ? 1.15 : 1)), 0, 1)); off = _p.set(0, 0, 0);
      const o = L.out, n = L.len, aw = L.away;
      if (L.kind === 'mag') {
        // Вынул — унёс вниз — принёс новый — вставил до щелчка
        const out1 = es(k, 0.17, 0.29), go1 = es(k, 0.27, 0.42), go2 = 1 - es(k, 0.46, 0.63), in2 = 1 - Math.pow(seg(k, 0.6, 0.72), 2.2), old = k < 0.44;
        lm = es(k, 0.02, 0.13) - es(k, 0.78, 0.92); const ou = old ? out1 : in2, go = old ? go1 : go2;
        off.set(o[0] * n * ou + aw[0] * go, o[1] * n * ou + aw[1] * go, o[2] * n * ou + aw[2] * go);
        if (k > 0.72 && k < 0.8) { const b = Math.sin(seg(k, 0.72, 0.8) * Math.PI); A.dy += b * 0.008; A.rx += b * 0.03; }
        if (empty || (LOCKS.has(id) && p.mag === 0)) { bolt = 1 - Math.pow(seg(k, 0.83, 0.87), 1.6); if (k > 0.86 && k < 0.93) A.rx -= Math.sin(seg(k, 0.86, 0.93) * Math.PI) * 0.035; }
      } else if (L.kind === 'clip') {
        const manual = B.kind === 'turn' || B.kind === 'pull';
        if (manual) { rb = es(k, 0, 0.07) - es(k, 0.93, 1); turn = es(k, 0.06, 0.12) - es(k, 0.86, 0.92); bolt = es(k, 0.11, 0.2) - es(k, 0.76, 0.87); } else bolt = es(k, 0.02, 0.12) - Math.pow(seg(k, 0.8, 0.84), 1.6);
        lm = es(k, 0.02, 0.2) - es(k, 0.74, 0.9);
        const come = 1 - es(k, 0.16, 0.38), up = 1 - es(k, 0.34, 0.45); let d = 0;
        for (let i = 0; i < L.steps; i++) d += es(k, 0.47 + (i * 0.17) / L.steps, 0.47 + ((i + 0.8) * 0.17) / L.steps) / L.steps;
        off.set(aw[0] * come, aw[1] * come + 0.07 * up - L.drop * d, aw[2] * come);
        vis = k > 0.14 && k < 0.655; cut = L.cut; A.dy -= d * (1 - es(k, 0.64, 0.72)) * 0.014;
        if (k > 0.655) off.set(aw[0] * es(k, 0.66, 0.8) * 0.5, -L.drop * 0.6 + 0.05 * es(k, 0.66, 0.74), 0);
      } else if (L.kind === 'single') {
        rb = es(k, 0, 0.08) - es(k, 0.92, 1); turn = es(k, 0.07, 0.15) - es(k, 0.84, 0.91); bolt = es(k, 0.14, 0.27) - es(k, 0.7, 0.85);
        lm = es(k, 0.06, 0.24) - es(k, 0.66, 0.84); const come = 1 - es(k, 0.22, 0.5), inn = es(k, 0.5, 0.62);
        off.set(aw[0] * come, aw[1] * come + 0.03 * (1 - inn) - 0.012 * inn, aw[2] * come - 0.05 * inn); vis = k > 0.18 && k < 0.7;
      } else if (L.kind === 'feed') {
        rb = es(k, 0, 0.07) - es(k, 0.93, 1); turn = es(k, 0.06, 0.12) - es(k, 0.86, 0.92); bolt = es(k, 0.11, 0.2) - es(k, 0.78, 0.88);
        lm = es(k, 0.04, 0.2) - es(k, 0.76, 0.92); const u = seg(k, 0.2, 0.77) * L.n, i = Math.min(L.n - 1, Math.floor(u)), f = u - i, come = Math.max(1 - es(f, 0, 0.4), i < L.n - 1 ? es(f, 0.74, 1) : es(f, 0.74, 1)), push = es(f, 0.42, 0.7), near = i ? 0.42 : 1;
        // Рука держит патрон сверху слева от трубы, большим пальцем досылает вниз; координаты — от места патрона в ружье atr
        off.set(aw[0] * come * near - 0.012, aw[1] * come * near + 0.016 - 0.02 * push, 0.066 + aw[2] * come * near); vis = k > 0.12 && k < 0.77 && f < 0.72; A.dy -= push * (1 - es(f, 0.72, 0.9)) * 0.006;
      } else if (L.kind === 'shell') {
        // По одному патрону: снизу к окну и вперёд
        const u = k, come = 1 - es(u, 0.12, 0.5), push = es(u, 0.5, 0.74); lm = 1; vis = u > 0.05 && u < 0.76; const f = L.from, q = L.at, h = L.push, back = es(u, 0.78, 1);
        off.set(q[0] + f[0] * Math.max(come, back) + h[0] * push, q[1] + f[1] * Math.max(come, back) + h[1] * push, q[2] + f[2] * Math.max(come, back) + h[2] * push * (1 - back));
        A.dy += push * (1 - back) * 0.006; if (id === 'gl') this.cylN = lerp(this.cylN, this.shots + (w.mag - p.mag), Math.min(1, dt * 9));
      } else if (L.kind === 'rounds') {
        const a0 = es(k, 0.02, 0.12), a1 = es(k, 0.88, 0.98), u = seg(k, 0.12, 0.88) * L.n, i = Math.min(L.n - 1, Math.floor(u)), f = u - i, come = 1 - es(f, 0.05, 0.45), push = es(f, 0.45, 0.72), back = es(f, 0.76, 1);
        lm = a0 - a1; hammer = 0; vis = k > 0.1 && k < 0.88 && f > 0.02 && f < 0.76; const g = Math.max(come, back);
        off.set(L.at[0] + 0.03 * g + aw[0] * g * 0.5, L.at[1] + aw[1] * g * 0.55, 0.128 - 0.0394 * push + aw[2] * g * 0.6); s.gate = es(k, 0.03, 0.11) - es(k, 0.9, 0.98); this.cylN = lerp(this.cylN, Math.round(this.shots) + i, Math.min(1, dt * 16)); if (k > 0.9) this.shots = Math.round(this.cylN);
      } else lm = 0;
      this.trig = 0;
    } else this.shellFirst = true;
    if (p.reloadT > 0 && w.shellReload && A.k > 0.97) this.shellFirst = false;
    // ---- Подвижные части ----
    s.bolt = bolt; s.turn = turn; s.pump = pump; s.hammer = hammer; s.trigger = this.trig; s.cyl = -this.cylN;
    c.rig.pose(s);
    // ---- Руки ----
    this.R.grip = 1 - rb; this.L.grip = 1 - lm; A.lm = lm;
    this.R.blend(P.R, P.RB, rb);
    this.R.pull(P.pull, this.trig * (1 - rb));
    if (rb > 0 && P.RB) {
      // Рука на рукояти затвора: ходит вместе с ним, при повороте описывает дугу вокруг оси затвора
      const an = (B.angle || 0) * RAD * turn, pz = B.travel * MM * bolt;
      const kx = B.knob[2] * MM, ky = B.knob[1] * MM, nx = kx * Math.cos(an) - ky * Math.sin(an), ny = kx * Math.sin(an) + ky * Math.cos(an), kz = -B.knob[0] * MM, ph = an * 0.45 * rb;
      // Пальцы остаются на шарике: поворачиваем кисть вокруг него, а не вокруг запястья
      _q.setFromAxisAngle(_v.set(0, 0, 1), ph); _v.set(this.R.position.x - kx, this.R.position.y - ky, this.R.position.z - kz).applyQuaternion(_q);
      this.R.position.set(_v.x + kx + (nx - kx) * rb, _v.y + ky + (ny - ky) * rb, _v.z + kz + pz * rb); this.R.quaternion.premultiply(_q);
    }
    const dr = c.style.drop; if (dr && p.adsT > 0) { const q = ease(p.adsT) * (1 - rb); this.R.position.x += dr[0] * q; this.R.position.y += dr[1] * q; this.R.position.z += dr[2] * q; }
    if (mag) {
      mag.visible = vis;
      this.magMat.userData.U.uCut.value = cut <= -1e8 ? -1e9 : cut - (off ? off.y * 1000 : 0) - c.rig.home.mag.y * 1000;
      const hm = c.rig.home.mag; mag.position.copy(hm); if (off) { mag.position.x += off.x; mag.position.y += off.y; mag.position.z += off.z; }
    }
    this.L.blend(P.L, P.LM, P.LM ? lm : 0);
    if (off && P.LM) this.L.position.addScaledVector(_v.copy(off), lm);
    if (L.kind === 'clip' && lm > 0) {
      // Обойму держат слева: кисть повёрнута вокруг неё, и предплечье уходит влево, не закрывая коробку
      const cz = mag.position.z; _q.setFromAxisAngle(_v.set(0, 1, 0), -1.05 * Math.min(1, lm * 1.8));
      _v.set(this.L.position.x, this.L.position.y, this.L.position.z - cz).applyQuaternion(_q); this.L.position.set(_v.x, _v.y, _v.z + cz); this.L.quaternion.premultiply(_q);
    }
    if (pump) this.L.position.z += B.travel * MM * pump;
    if (c.style.sink) this.L.position.y -= c.style.sink * ease(p.adsT) * (1 - lm);
    return A;
  }
  // Удар саблей: замах из-за правого плеча и рубящий мах вниз налево, затем рука уходит из кадра
  swing(g, p) {
    const k = p.meleeT > 0 ? clamp(1 - p.meleeT / 0.45, 0, 1) : 1, e = k * k * (3 - 2 * k);
    const out = p.meleeT > 0 ? 0 : clamp(1 - p.sabreT / 0.25, 0, 1);
    g.position.set(lerp(0.34, -0.2, e), lerp(0.06, -0.24, e) - Math.max(0, 1 - k / 0.12) * 0.3 - out * 0.4, -0.5 - Math.sin(e * Math.PI) * 0.16);
    g.rotation.set(lerp(1.0, -0.42, e), lerp(-0.5, 0.95, e), lerp(-0.35, 0.75, e));
    g.visible = this.visible = true;
  }
  // Точка оружия (в осях оружия, мм) → мир. Поле зрения у рук своё, поэтому точка сдвигается так, чтобы на экране совпасть с нарисованной
  toWorld(out, u, v, x = 0) {
    const cam = this.mainCam;
    if (!cam) return out.set(0, 0, 0);
    this.body.updateWorldMatrix(true, false);
    out.set(x * MM, v * MM, -u * MM).applyMatrix4(this.body.matrixWorld);
    const k = Math.tan(cam.fov * RAD / 2) / Math.tan(this.camera.fov * RAD / 2);
    out.x *= k; out.y *= k;
    return out.applyMatrix4(cam.matrixWorld);
  }
  muzzleWorld(out) { const c = this.cur; return c && c.M ? this.toWorld(out, c.M.muzzle[0], c.M.muzzle[1]) : out.copy(this.mainCam.position); }
  // Откуда вылетает гильза
  ejectWorld(out) { const c = this.cur, e = c && c.M && c.M.eject; return e ? this.toWorld(out, e[0], e[1], e[2] ?? 10) : null; }
  render(renderer) {
    if (!this.cur || !this.visible) return;
    renderer.clearDepth();
    renderer.render(this.scene, this.camera);
  }
}
