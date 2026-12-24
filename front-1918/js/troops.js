// Отрисовка солдат экземплярами: скелет, позы и руки с обратной кинематикой.
// Оружие — отдельная деталь: сначала находится его место (у плеча, наперевес, наклонено при перезарядке),
// а руки сами дотягиваются до рукояти и цевья. Ноги тоже ставятся по стопам, поэтому подошвы не скользят по земле
import * as THREE from './three.module.min.js';
import { clamp, lerp, angleDiff, lowDetail } from './util.js';
import { ELITES } from './config.js';
import { GUN, WEAPON_IDS } from './models.js';
import { RIG, FACE_N, torsoGeo, gearGeo, faceGeo, maskGeo, upperArmGeo, foreArmGeo, thighGeo, shinGeo, weaponGeo, gripAxis, armMatrix } from './figure.js';
import { dualCount, markRange } from './lod.js';

const V = () => new THREE.Vector3(), Q = () => new THREE.Quaternion(), M4 = () => new THREE.Matrix4();
const _P = V(), _S = V(), _H = V(), _E = V(), _n = V(), _m = V(), _bar = V(), _pole = V(), _t = V(), _u = V(), _ax = V(), _ay = V(), _az = V(), _gp = V(), _hR = V(), _hL = V(), _bR = V(), _bL = V(), _pR = V(), _pL = V();
const _q = Q(), _q2 = Q(), _e = new THREE.Euler(), _mat = M4(), _gun = M4(), _head = M4(), _one = new THREE.Vector3(1, 1, 1), _sc = V();
const UP = new THREE.Vector3(0, 1, 0);
const smooth = (t) => t * t * (3 - 2 * t);
const hash = (n) => { const x = Math.sin(n * 127.1 + 11.7) * 43758.5453; return x - Math.floor(x); };
// Место оружия относительно груди: сдвиг [вправо, вверх, назад], поворот [тангаж, рыскание, крен], доля наклона взгляда
const POSE = {
  ready: [[0.12, -0.02, -0.26], [-0.46, 0.4, 0], 0.3],
  jog: [[0.12, -0.12, -0.25], [0.3, 0.72, -0.1], 0],
  sprint: [[0.13, -0.24, -0.22], [0.78, 0.92, 0], 0],
  reload: [[0.1, -0.05, -0.27], [0.26, 0.3, 0.36], 0.3],
  lower: [[0.12, -0.34, -0.16], [-1.0, 0.2, 0], 0],
  carry: [[-0.1, -0.2, -0.24], [0.5, 0.55, 0], 0],
  charge: [[0.12, -0.12, -0.34], [0.1, 0.12, 0], 0.5],
  saddle: [[0.2, -0.24, -0.16], [0.62, -0.12, 0], 0],
};
const PISTOL = {
  ready: [[0.06, -0.16, -0.36], [-0.7, 0.1, 0], 0.2],
  jog: [[0.08, -0.12, -0.34], [-0.3, 0.12, 0], 0],
  sprint: [[0.2, -0.13, -0.18], [0.7, 0.15, 0], 0],
  reload: [[0.08, -0.03, -0.34], [0.35, 0.25, 0.3], 0.3],
  lower: [[0.16, -0.3, -0.16], [-0.9, 0, 0], 0],
  carry: [[0.12, -0.24, -0.2], [-0.4, 0.2, 0], 0],
  charge: [[0.12, -0.1, -0.34], [0.1, 0.1, 0], 0.5],
  saddle: [[0.16, -0.12, -0.32], [-0.3, 0, 0], 0.3],
};
const HIP_FIRE = new Set(['belt', 'flame']), MAG_SIDE = [0, -0.12, 0.03];
// Куда левая рука тянется за магазином или обоймой
const MAG = { smg: [-0.1, 0, -0.2], semi: [0, -0.1, -0.13], bolt: [0.01, 0.05, -0.1], carbine: [0.01, 0.05, -0.1], atr: [0.01, 0.06, -0.1], lmg: [0, 0.09, -0.12],
  shotgun: [0, -0.05, -0.12], auto: [0, -0.16, -0.2], hmg: [0.07, -0.05, -0.11], belt: [-0.12, -0.08, -0.1], flame: [0, 0.02, -0.05], gl: [0, -0.05, -0.18] };
// Нога: стопа вынесена вперёд на f и поднята на u, таз на высоте h → углы бедра и голени
const _leg = [0, 0];
function leg(f, u, h) {
  const A = RIG.thigh, B = RIG.shin, dy = h - u, d = Math.min(Math.hypot(f, dy), (A + B) * 0.998);
  _leg[0] = Math.atan2(f, dy) + Math.acos(clamp((A * A + d * d - B * B) / (2 * A * d), -1, 1));
  _leg[1] = -(Math.PI - Math.acos(clamp((A * A + B * B - d * d) / (2 * A * B), -1, 1)));
  return _leg;
}
const newRig = () => ({ t: -9, p: V(), q: Q(), hy: 0, lean: 0, blade: 0, look: 0, nod: 0, roll: 0, aim: 0, gp: V(), gq: Q(), hold: false, fell: 0, front: false });

export class SoldierRenderer {
  constructor(scene, perTeam, gfx) {
    const mat = gfx ? gfx.triplanar('fabric', { local: true, scale: 5, roughness: 0.88, strength: 0.7, env: 0.5 }) : new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8 });
    this.meshes = [];
    const mk = (geo, n, name) => {
      const m = dualCount(new THREE.InstancedMesh(geo, mat, n));
      m.castShadow = true;
      m.receiveShadow = true;
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(n * 3).fill(1), 3);
      m.instanceColor.setUsage(THREE.DynamicDrawUsage);
      m.name = 'soldier:' + name;
      m.n = 0; m.vis = 0; m.cap = n;
      m.setCounts(0, 0);
      scene.add(m);
      this.meshes.push(m);
      return m;
    };
    // У каждой части тела две модели: подробная вблизи и упрощённая вдали (там голова уже на туловище, а кисти одинаковы)
    const near = (make, n, name) => mk(make(), n, name), far = (make, n, name) => mk(lowDetail(make), n, name + ':far');
    const two = (make, n, name) => [near(make, n, name), far(make, n, name)];
    const N = perTeam, all = N * 2;
    this.teams = [0, 1].map((t) => {
      const elite = {};
      for (const id in ELITES) elite[id] = { torso: two(() => torsoGeo(t, id), 6, 'elite'), gear: near(() => gearGeo(t, id), 6, 'gear') };
      const foreR = near(() => foreArmGeo(t, 1), N, 'arm'), foreL = near(() => foreArmGeo(t, -1), N, 'arm'), fore = far(() => foreArmGeo(t, 1), all, 'arm');
      return { elite, torso: two(() => torsoGeo(t), N, 'torso'), gear: near(() => gearGeo(t), N, 'gear'), upper: two(() => upperArmGeo(t), all, 'arm'), fore: [[foreR, foreL], [fore, fore]],
        thigh: two(() => thighGeo(t), all, 'thigh'), shin: two(() => shinGeo(t), all, 'shin') };
    });
    this.faces = Array.from({ length: FACE_N }, (_, v) => near(() => faceGeo(v), all, 'face'));
    this.mask = two(maskGeo, all, 'mask');
    this.guns = {};
    for (const w of [...WEAPON_IDS, 'sabre']) this.guns[w] = two(() => weaponGeo(w), w === 'sabre' ? 12 : all, 'gun');
    // Шаблонный скелет
    const O = () => new THREE.Object3D();
    this.root = O(); this.hip = O(); this.torso = O();
    this.thL = O(); this.thR = O(); this.shL = O(); this.shR = O();
    this.root.rotation.order = this.torso.rotation.order = 'YXZ';
    this.root.add(this.hip);
    this.hip.add(this.thL, this.thR, this.torso);
    this.thL.position.x = -RIG.hipX; this.thR.position.x = RIG.hipX;
    this.thL.add(this.shL); this.thR.add(this.shR);
    this.shL.position.y = this.shR.position.y = -RIG.thigh;
    this.upper = [M4(), M4()]; this.fore = [M4(), M4()];
  }
  // Рост чуть разный, у особых бойцов — свой
  scale(s) { return s.elite && s.elite.scale ? s.elite.scale : 0.97 + hash(s.id + s.team * 31) * 0.06; }

  pose(s, time) {
    const g = s.rig || (s.rig = newRig()), dt = time - g.t, snap = dt < 0 || dt > 0.3;
    this.k = (rate) => (snap ? 1 : 1 - Math.exp(-dt * rate));
    g.t = time;
    this.size = this.scale(s);
    this.root.scale.setScalar(this.size);
    this.gunOn = true;
    if (s.state !== 'alive') this.fallen(s, g, time);
    else if (s.mount) this.rider(s, g, time);
    else this.onFoot(s, g, time);
  }

  // ---------- На ногах ----------
  onFoot(s, g, time) {
    const { root: r, hip, torso, thL, thR, shL, shR, k } = this;
    g.fell = 0; g.front = false;
    r.position.copy(s.pos);
    r.rotation.set(0, s.yaw, 0);
    const wid = s.weapon.id, G = GUN[wid], pist = !!G.pistol, crew = s.crew;
    const vx = s.vel.x, vz = s.vel.z, v = crew ? 0 : Math.hypot(vx, vz), mv = clamp(v / 1.3, 0, 1), c = smooth(s.crouchT), pr = smooth(s.proneT), sprint = s.sprinting && v > 1;
    const T = s.bot && s.bot.target, sinceShot = time - s.lastShot;
    const aim = !crew && !sprint && (pr > 0.4 || s.adsT > 0.05 || s.input.fire || sinceShot < 1.2 || (T && T.state === 'alive' && s.bot.reactT !== undefined && s.bot.reactT <= 0));
    g.aim += ((aim ? 1 : 0) - g.aim) * k(10);
    // Таз поворачивается туда, куда человек идёт; назад — пятится, вбок — приставляет ноги
    let go = 0, dir = 1;
    if (v > 0.4) {
      const sy = Math.sin(s.yaw), cy = Math.cos(s.yaw);
      go = -Math.atan2(vx * cy - vz * sy, -vx * sy - vz * cy);
      if (Math.abs(go) > 1.8) { go -= Math.sign(go) * Math.PI; dir = -1; }
    }
    const blade = pr > 0.4 ? 0 : crew ? 0 : pist ? -0.12 * g.aim : sprint ? 0 : -0.24 - 0.34 * g.aim;
    g.hy += ((mv > 0.3 ? clamp(go, -1.25, 1.25) * 0.85 : blade * 0.55) - g.hy) * k(9);
    const ph = s.walkPhase * dir, sn = Math.sin(ph), cs = Math.cos(ph), S = (sprint ? 0.5 : 0.4) * mv, lift = (sprint ? 0.36 : 0.19) * mv;
    // Высота таза: стоя, на бегу, с колена, вприсядку
    const h = lerp(0.918 - (sprint ? 0.07 : 0.045) * mv - 0.012 * g.aim + Math.abs(cs) * 0.035 * mv, lerp(0.505, 0.62, mv) + Math.abs(cs) * 0.02 * mv, c);
    const stand = 1 - mv, fL = S * sn + stand * (0.03 + 0.13 * g.aim), fR = -S * sn - stand * (0.02 + 0.13 * g.aim);
    let uL = lift * Math.max(0, Math.cos(ph + 0.55 * dir)), uR = lift * Math.max(0, -Math.cos(ph + 0.55 * dir));
    if (!s.onGround && pr < 0.3) { uL += 0.26; uR += 0.14; }
    let [a, b] = leg(lerp(fL, S * sn * 0.8 + stand * 0.4, c), uL, h);
    let tl = a, sl = b;
    [a, b] = leg(lerp(fR, -S * sn * 0.8 - stand * 0.2, c), uR, h);
    let tr = a, sr = b;
    // Стрельба с колена: правое колено на земле
    const kn = c * stand;
    tr = lerp(tr, -0.12, kn); sr = lerp(sr, -1.5, kn);
    hip.position.set(0, h, 0);
    hip.rotation.y = g.hy;
    let lean = sprint ? -0.3 : -0.07 * mv * dir - 0.05 * g.aim;
    lean = lerp(lean, crew ? -0.3 : -0.16 - 0.3 * mv, c) + s.pitch * 0.3 * g.aim;
    if (s.meleeT > 0) lean -= 0.22 * Math.sin(clamp(s.meleeT / 0.4, 0, 1) * Math.PI);
    if (s.throwT > 0) lean += 0.16 * Math.sin((1 - s.throwT / 0.65) * Math.PI * 2);
    g.lean += (lean - g.lean) * k(11);
    g.blade += (blade - g.blade) * k(9);
    const kick = sinceShot >= 0 && sinceShot < 0.3 ? Math.exp(-sinceShot * 17) * (pist ? 0.55 : 1) : 0;
    torso.rotation.set(g.lean + kick * 0.035, g.blade - g.hy + (sprint ? sn * 0.16 : sn * 0.05 * mv), sprint ? -cs * 0.03 : 0);
    thL.rotation.set(tl, 0, -0.05 - 0.06 * stand * (1 - kn)); thR.rotation.set(tr, 0, 0.05 + 0.06 * stand * (1 - kn));
    shL.rotation.set(sl, 0, 0); shR.rotation.set(sr, 0, 0);
    // Лёжа на животе: тело вытянуто назад от точки взгляда, грудь приподнята на локтях
    if (pr > 0) {
      const bx = Math.sin(s.yaw), bz = Math.cos(s.yaw), crawl = Math.sin(s.walkPhase) * Math.min(1, v) * 0.35;
      r.position.x += bx * 1.52 * pr; r.position.z += bz * 1.52 * pr; r.position.y += 0.16 * pr;
      r.rotation.x = -Math.PI / 2 * pr;
      hip.position.y = lerp(h, 0.918, pr); hip.rotation.y = lerp(g.hy, crawl * 0.3, pr);
      torso.rotation.set(lerp(torso.rotation.x, 0.36, pr), lerp(torso.rotation.y, -crawl * 0.3, pr), 0);
      thL.rotation.set(lerp(tl, 0.05 + Math.max(0, crawl) * 0.6, pr), 0, lerp(-0.1, -0.24 - Math.max(0, crawl) * 1.4, pr)); thR.rotation.set(lerp(tr, 0.05 + Math.max(0, -crawl) * 0.6, pr), 0, lerp(0.1, 0.24 + Math.max(0, -crawl) * 1.4, pr));
      shL.rotation.x = lerp(sl, -0.12 - Math.max(0, crawl) * 1.6, pr); shR.rotation.x = lerp(sr, -0.12 - Math.max(0, -crawl) * 1.6, pr);
    }
    r.updateMatrixWorld(true);
    const calm = (1 - g.aim) * (1 - mv) * (1 - pr);
    this.lookAt(s, g, time, g.aim > 0.5 && !pist && !HIP_FIRE.has(wid) ? -0.27 : 0, calm, pr);
    if (crew) { this.gunner(s, g); return; }

    // Где сейчас оружие
    const P = pist ? PISTOL : POSE;
    let o, e, w;
    if (s.switchT > 0.12) [o, e, w] = P.lower;
    else if (s.throwT > 0) [o, e, w] = P.carry;
    else if (s.reloadT > 0) [o, e, w] = P.reload;
    else if (s.chargeT > 0) [o, e, w] = P.charge;
    else if (sprint) [o, e, w] = P.sprint;
    else if (g.aim > 0.5 || s.meleeT > 0) { o = AIM; e = ZERO; w = 1; this.aimAt(G, wid, pist); } else if (mv > 0.5) [o, e, w] = P.jog; else [o, e, w] = P.ready;
    this.place(s, g, o, e, w, k(s.meleeT > 0 ? 30 : 13));
    const thrust = s.meleeT > 0 ? Math.sin(clamp(s.meleeT / 0.4, 0, 1) * Math.PI) * 0.34 : 0;
    this.gunMatrix(s, g, -thrust + kick * 0.045, kick * 0.055, sprint ? Math.sin(ph * 2) * 0.012 : 0);
    this.hands(s, g, G, wid, pist, time, sprint, sn, pr);
  }
  aimAt(G, wid, pist) {
    AIM[0] = pist ? 0.035 : 0.1; AIM[1] = (pist ? 0.212 : 0.198) - G.H; AIM[2] = pist ? -0.52 : -0.34;
    if (HIP_FIRE.has(wid)) { AIM[0] = 0.15; AIM[1] = -0.2; AIM[2] = -0.2; }
  }
  // Плавно подводит оружие к нужному месту (в осях «куда повёрнут боец»)
  place(s, g, o, e, w, kk) {
    const p = s.pitch * w;
    _q.setFromAxisAngle(_t.set(1, 0, 0), p);
    _H.set(o[0], o[1], o[2]).applyQuaternion(_q);
    _q2.setFromEuler(_e.set(e[0], e[1], e[2], 'YXZ')).premultiply(_q);
    if (!g.hold) { g.p.copy(_H); g.q.copy(_q2); g.hold = true; } else { g.p.lerp(_H, kk); g.q.slerp(_q2, kk); }
  }
  gunMatrix(s, g, back, up, bob) {
    _P.set(0, 0.52, 0).applyMatrix4(this.torso.matrixWorld);
    _q.setFromAxisAngle(UP, s.yaw);
    _gp.copy(g.p).multiplyScalar(this.size).applyQuaternion(_q).add(_P);
    g.gq.copy(_q).multiply(g.q);
    if (up) g.gq.multiply(_q2.setFromAxisAngle(_t.set(1, 0, 0), up));
    if (back) _gp.addScaledVector(_t.set(0, 0, 1).applyQuaternion(g.gq), back);
    _gp.y += bob;
    g.gp.copy(_gp);
    _gun.compose(_gp, g.gq, _one);
  }
  // Точка в осях туловища → мир
  chest(out, x, y, z) { return out.set(x, y, z).applyMatrix4(this.torso.matrixWorld); }
  dirChest(out, x, y, z) { return out.set(x, y, z).transformDirection(this.torso.matrixWorld); }
  hands(s, g, G, wid, pist, time, sprint, sn, pr) {
    const a = gripAxis(wid), gr = G.grip, fo = G.fore;
    _hR.set(gr[0], gr[1] + (pist ? 0.004 : 0.012), gr[2] + 0.012).applyMatrix4(_gun);
    _bR.set(a[0], a[1], a[2]).applyQuaternion(g.gq);
    if (pist) { _hL.set(-0.012, gr[1] - 0.006, gr[2] - 0.02).applyMatrix4(_gun); _bL.set(0, -0.95, 0.3).applyQuaternion(g.gq); } else { _hL.set(0, fo[1] + 0.016, fo[2]).applyMatrix4(_gun); _bL.set(0, G.foreV ? -1 : 0, G.foreV ? 0 : 1).applyQuaternion(g.gq); }
    if (pr > 0.4) { this.dirChest(_pR, 0.9, -0.45, -0.25); this.dirChest(_pL, -0.9, -0.45, -0.25); } else if (g.aim > 0.5) { this.dirChest(_pR, 0.85, pist ? -0.7 : -0.42, 0.3); this.dirChest(_pL, pist ? -0.7 : -0.32, -1, 0.05); } else { this.dirChest(_pR, 0.8, -0.7, 0.6); this.dirChest(_pL, -0.75, -0.8, 0.35); }
    let slide = !pist;
    // Передёргивание затвора после выстрела
    const since = time - s.lastShot;
    if (s.weapon.cycle && !pist && s.reloadT <= 0 && since > 0.14 && since < 0.72 && s.meleeT <= 0) {
      const t = (since - 0.14) / 0.58, u = Math.sin(t * Math.PI), pull = Math.sin(clamp((t - 0.25) / 0.5, 0, 1) * Math.PI) * 0.08;
      if (wid === 'shotgun') _hL.addScaledVector(_t.set(0, 0, 1).applyQuaternion(g.gq), pull * 1.4);
      else _hR.lerp(_t.set(0.055, 0.02, 0.0 + pull).applyMatrix4(_gun), smooth(clamp(u * 1.6, 0, 1)));
    }
    if (s.reloadT > 0 && s.weapon.reload > 0) {
      // Левая рука: к магазину, к подсумку на поясе и обратно
      const n = s.weapon.shellReload ? 1 : 2, t = ((clamp(1 - s.reloadT / s.weapon.reload, 0, 1) * n) % 1), at = MAG[wid] || MAG_SIDE;
      this.chest(_u, -0.13, 0.12, -0.2);
      const m = _t.set(at[0], at[1], at[2]).applyMatrix4(_gun), k = t < 0.5 ? smooth(t * 2) : smooth(2 - t * 2);
      _hL.copy(m).lerp(_u, k);
      _bL.set(-1, 0.1, 0.3).applyQuaternion(g.gq);
      slide = false;
    } else if (s.throwT > 0) {
      // Бросок: замах за голову и мах вперёд
      const t = clamp(1 - s.throwT / 0.65, 0, 1), W = t < 0.35 ? smooth(t / 0.35) : 1, F = smooth(clamp((t - 0.35) / 0.3, 0, 1)), D = smooth(clamp((t - 0.7) / 0.3, 0, 1));
      this.chest(_hR, lerp(lerp(0.2, 0.34, W), 0.16, F), lerp(lerp(0.1, 0.78, W), 0.72, F) - D * 0.5, lerp(lerp(-0.3, 0.3, W), -0.52, F) + D * 0.2);
      this.dirChest(_bR, 0.9, 0.2, 0.3);
      this.dirChest(_pR, 0.8, 0.1, 0.7);
      slide = false;
      if (pist) this.chest(_hL, -0.24, 0.12, -0.3);
    } else if (pist && sprint) {
      this.chest(_hL, -0.24, 0.1 + sn * 0.06, -0.2 - sn * 0.2);
      this.dirChest(_bL, 1, 0, 0.3);
    }
    this.arm(0, _hR, _bR, _pR, false);
    this.arm(1, _hL, _bL, _pL, slide);
  }
  // Рука: плечо и предплечье сгибаются в сторону pole так, чтобы кулак встал в точку hand. slide — кулак может сдвинуться вдоль ствола ближе к себе
  arm(i, hand, bar, pole, slide) {
    const a = RIG.upper * this.size, b = RIG.fore * this.size, S = this.chest(_S, i ? -RIG.sh[0] : RIG.sh[0], RIG.sh[1], RIG.sh[2]), H = _H.copy(hand), L = (a + b) * 0.985;
    _n.subVectors(H, S);
    let d = _n.length();
    if (slide && d > L) {
      const z = _n.dot(bar), q = z * z - (d * d - L * L);
      H.addScaledVector(bar, q > 0 ? -z - Math.sqrt(q) : -z);
      _n.subVectors(H, S); d = _n.length();
    }
    _n.divideScalar(d || 1);
    if (d > L) { H.copy(S).addScaledVector(_n, L); d = L; }
    d = Math.max(d, 0.12);
    const pr = (a * a + d * d - b * b) / (2 * d), h = Math.sqrt(Math.max(0, a * a - pr * pr));
    _m.copy(pole).addScaledVector(_n, -pole.dot(_n));
    if (_m.lengthSq() < 1e-4) _m.set(0, -1, 0).addScaledVector(_n, _n.y);
    _m.normalize();
    _E.copy(S).addScaledVector(_n, pr).addScaledVector(_m, h);
    // Плечо
    _ay.subVectors(S, _E).normalize(); _ax.crossVectors(_ay, _m).normalize(); _az.crossVectors(_ax, _ay);
    this.upper[i].makeBasis(_ax, _ay, _az).scale(_sc.setScalar(this.size)).setPosition(S);
    // Предплечье с кулаком: кулак стоит в точке H
    armMatrix(this.fore[i], H.x, H.y, H.z, _E.x, _E.y, _E.z, bar.x, bar.y, bar.z, b).scale(_sc);
  }
  // Голова на верхнем позвонке: смотрит туда же, куда боец; в покое оглядывается, при стрельбе ложится щекой на приклад
  lookAt(s, g, time, roll, calm, pr) {
    const n = s.id * 1.7 + s.team, k = this.k(8), look = calm * (Math.sin(time * 0.55 + n) * 0.5 + Math.sin(time * 0.23 + n * 2.1) * 0.35);
    g.look += (look - g.look) * k; g.roll += (roll - g.roll) * k; g.nod += ((s.sprinting ? -0.08 : s.pitch * 0.9 + calm * Math.sin(time * 0.31 + n) * 0.1) - g.nod) * k;
    _P.set(...RIG.neck).applyMatrix4(this.torso.matrixWorld);
    _q.setFromEuler(_e.set(clamp(g.nod, -0.8, 0.9), s.yaw + g.look, g.roll, 'YXZ'));
    _head.compose(_P, _q, _sc.setScalar(this.size));
  }
  // Расчёт стационарного орудия: руки на рукоятях
  gunner(s, g) {
    const v = s.crew;
    this.gunOn = false; g.hold = false;
    if (!v.gun) return;
    const m = v.gun.matrixWorld, nest = !v.cfg.shell;
    if (nest) { _hR.set(0.045, 0, 0.53).applyMatrix4(m); _hL.set(-0.045, 0, 0.53).applyMatrix4(m); } else { _hR.set(0.17, 0.08, 0.66).applyMatrix4(m); _hL.set(-0.22, -0.1, 0.62).applyMatrix4(m); }
    _bR.set(nest ? 0 : 1, nest ? -1 : 0, 0).transformDirection(m); _bL.copy(_bR);
    this.dirChest(_pR, 0.8, -0.7, 0.2); this.dirChest(_pL, -0.8, -0.7, 0.2);
    this.arm(0, _hR, _bR, _pR, false); this.arm(1, _hL, _bL, _pL, false);
  }

  // ---------- Верхом ----------
  // Таз в седле, колени в стороны; ноги смотрят туда же, куда конь, а корпус поворачивается за прицелом
  rider(s, g, time) {
    const { root: r, hip, torso, k } = this, hs = s.mount;
    g.fell = 0; g.front = false;
    r.position.copy(s.pos);
    r.rotation.set(hs.pitch, hs.yaw, hs.roll);
    hip.position.set(0, 0.92, 0); hip.rotation.y = 0;
    const run = Math.min(1, Math.abs(hs.speed) / 11), bob = Math.sin(hs.phase * 2) * 0.05 * run;
    this.thL.rotation.set(1.05 + bob, 0, -0.5); this.thR.rotation.set(1.05 + bob, 0, 0.5);
    this.shL.rotation.set(-1.15, 0, 0.3); this.shR.rotation.set(-1.15, 0, -0.3);
    const wid = s.weapon.id, G = GUN[wid], pist = !!G.pistol, T = s.bot && s.bot.target, since = time - s.lastShot;
    const aim = s.sabreT <= 0 && (s.adsT > 0.05 || s.input.fire || since < 1.2 || (T && T.state === 'alive' && since < 4));
    g.aim += ((aim ? 1 : 0) - g.aim) * k(9);
    const turn = clamp(angleDiff(hs.yaw, s.yaw), -2.3, 2.3) * lerp(0.35, 1, g.aim), blade = pist ? 0 : -0.4 * g.aim;
    // Конь клюёт носом или встаёт на дыбы — корпус остаётся почти прямым
    const lean = -0.06 - run * 0.16 - hs.pitch * 0.75;
    torso.rotation.set(lean + bob, clamp(turn + blade, -2.3, 2.3), -hs.roll * 0.5);
    r.updateMatrixWorld(true);
    this.lookAt(s, g, time, g.aim > 0.5 && !pist ? -0.25 : 0, 0, 0);
    // Повод в левой руке
    this.chest(_hL, -0.05, 0.15, -0.34); this.dirChest(_bL, 1, 0.1, 0.2); this.dirChest(_pL, -0.9, -0.5, 0.3);
    if (s.sabreT > 0) {
      // Сабля: замах из-за плеча и мах вниз; между ударами клинок у плеча
      const t = s.meleeT > 0 ? smooth(clamp(1 - s.meleeT / 0.45, 0, 1)) : -1;
      if (t >= 0) this.chest(_hR, lerp(0.44, 0.02, t), lerp(0.92, 0.12, t), lerp(0.1, -0.42, t) - Math.sin(t * Math.PI) * 0.3); else this.chest(_hR, 0.32, 0.26, -0.3);
      _q.setFromRotationMatrix(_mat.extractRotation(torso.matrixWorld));
      _q2.setFromEuler(_e.set(t >= 0 ? lerp(1.9, -0.7, t) : 1.25, t >= 0 ? lerp(-0.5, 0.7, t) : 0.1, 0, 'YXZ'));
      g.gq.copy(_q).multiply(_q2);
      g.gp.copy(_hR); g.hold = false;
      _gun.compose(_hR, g.gq, _one);
      _bR.set(0, 0, 1).applyQuaternion(g.gq);
      this.dirChest(_pR, 0.9, -0.3, 0.4);
      this.arm(0, _hR, _bR, _pR, false); this.arm(1, _hL, _bL, _pL, false);
      return;
    }
    const P = pist ? PISTOL : POSE;
    let o, e, w;
    if (s.switchT > 0.12) [o, e, w] = P.lower; else if (s.reloadT > 0) [o, e, w] = P.reload;
    else if (g.aim > 0.5) { o = AIM; e = ZERO; w = 1; this.aimAt(G, wid, pist); } else [o, e, w] = P.saddle;
    this.place(s, g, o, e, w, k(12));
    const kick = since >= 0 && since < 0.3 ? Math.exp(-since * 17) : 0;
    this.gunMatrix(s, g, kick * 0.045, kick * 0.055, 0);
    if (g.aim > 0.5 || s.reloadT > 0) { this.hands(s, g, G, wid, pist, time, false, 0, 0); return; }
    const a = gripAxis(wid);
    _hR.set(G.grip[0], G.grip[1] + 0.012, G.grip[2] + 0.012).applyMatrix4(_gun); _bR.set(...a).applyQuaternion(g.gq);
    this.dirChest(_pR, 0.9, -0.6, 0.5);
    this.arm(0, _hR, _bR, _pR, false); this.arm(1, _hL, _bL, _pL, false);
  }

  // ---------- Раненые и убитые ----------
  // Падает туда, куда толкнул удар: на спину или, если убит наповал, лицом вниз. Тело ложится по склону, оружие — рядом
  fallen(s, g, time) {
    const { root: r, hip, torso, thL, thR, shL, shR } = this, w = s.game && s.game.world, t = s.lieT, e = smooth(t), id = s.id * 3 + s.team * 7 + (s.stats ? s.stats.deaths : 0);
    const R1 = hash(id), R2 = hash(id + 0.37), R3 = hash(id + 0.71), down = s.state === 'downed';
    if (g.fell === 0) { g.fell = 1; g.front = !down && R1 < 0.45; g.gp0 = g.gp.clone(); g.gq0 = g.gq.clone(); g.had = g.hold; g.hold = false; }
    const front = g.front, side = front ? -1 : 1;
    let yaw = s.fallYaw !== undefined ? s.yaw + angleDiff(s.yaw, s.fallYaw + (front ? Math.PI : 0)) * e : s.yaw;
    r.position.copy(s.pos);
    // Уклон земли под телом
    const bx = Math.sin(yaw) * side, bz = Math.cos(yaw) * side;
    let tilt = 0;
    if (w && s.onGround) { const y1 = w.groundAt(s.pos.x + bx * 1.45, s.pos.z + bz * 1.45, s.pos.y + 0.3); tilt = clamp(Math.atan2(y1 - s.pos.y, 1.45), -0.55, 0.55); }
    r.rotation.set((1.5 - tilt) * side * e, yaw, (s.fallRoll || 0) * e * 0.6);
    r.position.y += e * (front ? 0.13 : 0.16);
    // Колени подламываются в падении, потом тело вытягивается
    const buckle = Math.sin(clamp(t, 0, 1) * Math.PI) * 0.7;
    hip.position.set(0, lerp(0.9, 0.92, e) - buckle * 0.28, 0); hip.rotation.y = 0;
    const kl = front ? 0.1 : R2 > 0.5 ? 0.9 : 0.15, kr = front ? 0.1 : R2 > 0.5 ? 0.1 : 0.7;
    thL.rotation.set(lerp(0.4, front ? -0.05 : kl * 0.8, e) + buckle, 0, -0.1 - R3 * 0.35 * e); thR.rotation.set(lerp(0.2, front ? 0.02 : kr * 0.8, e) + buckle * 0.8, 0, 0.1 + R1 * 0.3 * e);
    shL.rotation.set(lerp(-0.5, front ? -0.12 : -kl * 1.45, e) - buckle * 1.5, 0, 0); shR.rotation.set(lerp(-0.4, front ? -0.3 * R3 : -kr * 1.45, e) - buckle * 1.4, 0, 0);
    const sit = down ? -0.32 - Math.sin(time * 1.3 + id) * 0.05 : 0;
    torso.rotation.set(sit * e - buckle * 0.25, (R2 - 0.5) * 0.4 * e, 0);
    r.updateMatrixWorld(true);
    // Голова в осях туловища: завалилась набок, раненый поднимает её
    _P.set(...RIG.neck).applyMatrix4(torso.matrixWorld);
    _q.setFromRotationMatrix(_mat.extractRotation(torso.matrixWorld)).multiply(_q2.setFromEuler(_e.set((down ? -0.35 : front ? 0.25 : 0.05) * e, (down ? Math.sin(time * 0.9 + id) * 0.4 : front ? (R3 > 0.5 ? 1 : -1) : (R3 - 0.5) * 1.6) * e, 0, 'YXZ')));
    _head.compose(_P, _q, _sc.setScalar(this.size));
    // Руки: раненый зовёт на помощь и зажимает рану, убитый раскинул их по земле
    const z = front ? -0.1 : 0.1;
    if (down) {
      const wv = Math.sin(time * 3.2 + id);
      this.chest(_hR, lerp(0.2, 0.26 + wv * 0.12, e), lerp(0.3, 0.86, e), lerp(-0.4, -0.42 + Math.abs(wv) * 0.05, e)); this.chest(_hL, lerp(-0.2, -0.02, e), lerp(0.2, 0.18, e), lerp(-0.35, -0.19, e));
    } else {
      this.chest(_hR, lerp(0.2, 0.46 - R2 * 0.12, e), lerp(0.25, front ? 0.86 - R1 * 0.5 : 0.1 + R3 * 0.75, e), lerp(-0.36, z, e)); this.chest(_hL, lerp(-0.15, -0.5 + R1 * 0.2, e), lerp(0.25, front ? 0.35 + R3 * 0.5 : 0.2 + R2 * 0.7, e), lerp(-0.36, z, e));
    }
    this.dirChest(_bR, 0, 0.3, front ? 1 : -1); this.dirChest(_bL, 0, 0.3, front ? 1 : -1);
    this.dirChest(_pR, 1, -0.2, z * 3); this.dirChest(_pL, -1, -0.2, z * 3);
    this.arm(0, _hR, _bR, _pR, false); this.arm(1, _hL, _bL, _pL, false);
    // Винтовка падает рядом и лежит на боку
    const rx = Math.cos(yaw), rz = -Math.sin(yaw), sd = 0.5 + R3 * 0.3, gx = s.pos.x + rx * sd + bx * 0.7, gz = s.pos.z + rz * sd + bz * 0.7;
    _gp.set(gx, (w ? w.groundAt(gx, gz, s.pos.y + 0.4) : s.pos.y) + 0.035, gz);
    _q.setFromEuler(_e.set(-tilt * side, yaw + (R1 - 0.5) * 2.2, Math.PI / 2 * (R2 > 0.5 ? 1 : -1), 'YXZ'));
    if (g.had && e < 1) { const f = smooth(clamp(t * 1.25, 0, 1)); _gp.lerp(g.gp0, 1 - f); _q.slerp(g.gq0, 1 - f); }
    _gun.compose(_gp, _q, _one);
  }

  // ---------- В буферы ----------
  // view — что видит камера (lod.js), nearR — до какого расстояния рисуется подробная модель
  update(soldiers, time, hide, view, nearR = 30) {
    const seen = this._seen || (this._seen = []), shade = this._shade || (this._shade = []);
    seen.length = shade.length = 0;
    for (const s of soldiers) {
      if (s === hide || s.inside) continue;
      if (s.state === 'dead' && s.lieT >= 1 && s.game.time - s.deadAt > 9) continue;
      const p = s.pos, y = p.y + 0.9;
      const vis = view.sees(p.x, y, p.z, 1.6);
      if (!vis && !view.shades(p.x, y, p.z, 1.4, 1.8)) continue;
      s.lod = view.dist2(p.x, p.z) < nearR * nearR * (s.lod === 0 ? 1.15 : 1) ? 0 : 1;
      (vis ? seen : shade).push(s);
    }
    this.tick = (this.tick || 0) + 1;
    for (const m of this.meshes) m.n = 0;
    // Дальним позу считаем через кадр: на таком расстоянии этого не видно
    for (const s of seen) this.put(s, time, s.lod, s.lod && view.dist2(s.pos.x, s.pos.z) > 900 ? 2 : 1);
    for (const m of this.meshes) m.vis = m.n;
    // Кто за кадром, но бросает в него тень, — всегда упрощённый
    for (const s of shade) this.put(s, time, 1, 3);
    for (const m of this.meshes) {
      if (m.n) { markRange(m.instanceMatrix, m.n); markRange(m.instanceColor, m.n); }
      m.setCounts(m.vis, m.n);
    }
  }
  // every — раз в сколько кадров считать позу; между ними берём прошлую и сдвигаем вслед за бойцом
  put(s, time, lv, every = 1) {
    let c = s.poseC;
    if (!c) {
      // Форма у всех немного разная: выгоревшая, поновее, в пыли
      const n = s.id * 2.3 + s.team * 17, t = 0.88 + hash(n) * 0.22, w = (hash(n + 0.5) - 0.5) * 0.07;
      c = s.poseC = { by: null, lv: -1, state: '', n: 0, m: [], tint: [], a: new Float32Array(16 * 20), x: 0, y: 0, z: 0, r: t * (1 + w), g: t, b: t * (1 - w), face: Math.floor(hash(n + 0.9) * FACE_N) };
    }
    if (s.state === 'dead' && s.lieT >= 1) every = 12; // убитый уже не шевелится
    if (every > 1 && (this.tick + s.id) % every && c.by === this && c.lv === lv && c.state === s.state) { this.replay(c, s.pos); return; }
    const T = this.teams[s.team], E = s.elite && T.elite[s.elite.id];
    this.pose(s, time);
    c.by = this; c.lv = lv; c.state = s.state; c.n = 0; c.x = s.pos.x; c.y = s.pos.y; c.z = s.pos.z;
    const add = (m, M, tint) => { M.toArray(c.a, c.n * 16); c.m[c.n] = m; c.tint[c.n] = tint; c.n++; };
    const torso = this.torso.matrixWorld;
    add((E ? E.torso : T.torso)[lv], torso, true);
    const masked = s.maskT > 0.5 && !(s.elite && s.elite.gas);
    if (lv === 0) {
      if (!(s.elite && s.elite.id === 'flamer')) add(this.faces[c.face], _head, false);
      add(E ? E.gear : T.gear, _head, true);
      if (masked) add(this.mask[0], _head, false);
    } else if (masked) add(this.mask[1], _mat.copy(torso).multiply(NECK), false);
    for (let i = 0; i < 2; i++) { add(T.upper[lv], this.upper[i], true); add(T.fore[lv][i], this.fore[i], true); }
    if (this.gunOn) add(this.guns[s.sabreT > 0 && s.state === 'alive' ? 'sabre' : s.weapon.id][lv], _gun, false);
    add(T.thigh[lv], this.thL.matrixWorld, true); add(T.shin[lv], this.shL.matrixWorld, true);
    add(T.thigh[lv], this.thR.matrixWorld, true); add(T.shin[lv], this.shR.matrixWorld, true);
    this.replay(c, s.pos);
  }
  replay(c, pos) {
    const dx = pos.x - c.x, dy = pos.y - c.y, dz = pos.z - c.z, a = c.a;
    for (let k = 0; k < c.n; k++) {
      const m = c.m[k], i = m.n;
      if (i >= m.cap) continue;
      m.n++;
      const M = m.instanceMatrix.array, C = m.instanceColor.array, o = i * 16, q = k * 16, t = i * 3;
      for (let e = 0; e < 16; e++) M[o + e] = a[q + e];
      M[o + 12] += dx; M[o + 13] += dy; M[o + 14] += dz;
      if (c.tint[k]) { C[t] = c.r; C[t + 1] = c.g; C[t + 2] = c.b; } else C[t] = C[t + 1] = C[t + 2] = 1;
    }
  }
}
const AIM = [0, 0, 0], ZERO = [0, 0, 0], NECK = new THREE.Matrix4().makeTranslation(...RIG.neck);
