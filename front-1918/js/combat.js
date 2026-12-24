// Бой: выстрелы-лучи, урон, ранения и оживление, гранаты, снаряды, взрывы, штык, ящики снабжения и ракеты
import * as THREE from './three.module.min.js';
import { GeoBuilder, clamp, lerp, smoothstep, rand, DEG, TAU, raySphere, rayCapsule, pointSegDist3, dirFromYawPitch } from './util.js';
import { WEAPONS, GRENADE, SCORE, TEAMS } from './config.js';
const _c1 = new THREE.Vector3(), _c2 = new THREE.Vector3(), _c3 = new THREE.Vector3();

const _d = new THREE.Vector3(), _o = new THREE.Vector3(), _m = new THREE.Vector3(), _r = new THREE.Vector3(), _u = new THREE.Vector3();
const _hit = {}, _shape = {};
const _pd = new THREE.Vector3(), _sv = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);

function projGeo(type, team) {
  const b = new GeoBuilder();
  if (type === 'frag') {
    if (team === 1) { b.cyl(0.035, 0.035, 0.3, 6, 0, 0, 0, 0x6b4a2c); b.cyl(0.06, 0.06, 0.12, 8, 0, 0.18, 0, 0x4d4f48); }
    else b.sphere(0.07, 0, 0, 0, 0x4f553e, 0.8, 1.15, 0.8, 1);
  } else if (type === 'at') {
    b.cyl(0.035, 0.035, 0.3, 6, 0, 0, 0, 0x6b4a2c);
    for (let i = 0; i < 5; i++) b.cyl(0.05, 0.05, 0.16, 6, Math.cos(i * 1.26) * 0.08, 0.2, Math.sin(i * 1.26) * 0.08, 0x4d4f48);
  } else if (type === 'flare') b.cyl(0.03, 0.03, 0.12, 6, 0, 0, 0, 0xc04030);
  else if (type === 'gas' || type === 'smoke') {
    // Жестяной баллон с цветной полосой: жёлтая — газ, белая — дым
    b.cyl(0.045, 0.045, 0.16, 8, 0, 0, 0, type === 'gas' ? 0x6a6f3a : 0x8a8d86);
    b.cyl(0.047, 0.047, 0.03, 8, 0, 0.03, 0, type === 'gas' ? 0xc9b23a : 0xd8d8d2);
    b.cyl(0.02, 0.02, 0.05, 6, 0, 0.1, 0, 0x3a3a34);
  }
  else if (type === 'gl') { b.cyl(0.03, 0.034, 0.12, 8, 0, 0, 0, 0x4d4f48, Math.PI / 2); b.cyl(0.012, 0.03, 0.05, 8, 0, 0, 0.08, 0x9a7b3f, Math.PI / 2); }
  else if (type === 'flak') b.cyl(0.02, 0.035, 0.3, 6, 0, 0, 0, 0x9a7b3f, Math.PI / 2);
  else if (type === 'shell') b.cyl(0.05, 0.08, 0.5, 6, 0, 0, 0, 0x9a7b3f, Math.PI / 2);
  else if (type === 'bomb') { b.cyl(0.12, 0.18, 0.9, 8, 0, 0, 0, 0x3f403b); b.box(0.4, 0.3, 0.02, 0, 0.5, 0, 0x3f403b); }
  return b.build();
}
function crateGeo(type) {
  const b = new GeoBuilder();
  if (type === 'medkit') {
    b.box(0.55, 0.35, 0.38, 0, 0.175, 0, 0xd8d2c0);
    b.box(0.3, 0.08, 0.39, 0, 0.2, 0, 0xb02a24);
    b.box(0.08, 0.28, 0.39, 0, 0.2, 0, 0xb02a24);
    b.box(0.56, 0.03, 0.39, 0, 0.36, 0, 0x6d5a3f);
  } else {
    b.box(0.7, 0.42, 0.42, 0, 0.21, 0, 0x5a5a3e);
    b.box(0.72, 0.05, 0.44, 0, 0.42, 0, 0x3d3d2a);
    b.box(0.2, 0.12, 0.43, -0.15, 0.25, 0, 0xc9a640);
    b.box(0.2, 0.12, 0.43, 0.15, 0.25, 0, 0xc9a640);
  }
  return b.build();
}

export class Combat {
  constructor(game) {
    this.g = game;
    this.projectiles = [];
    this.deployables = [];
    this.flares = [];
    this.clouds = [];
    this.fires = [];
    this.geos = {};
    this.mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7, metalness: 0.1 });
    // Образец за кадром: шейдер гранат и снарядов собирается вместе с картой, а не при первом броске
    const probe = new THREE.Mesh(new THREE.BoxGeometry(), this.mat); probe.visible = false; game.scene.add(probe);
    this.lastWhiz = 0;
  }
  geo(key, fn) { return this.geos[key] || (this.geos[key] = fn()); }

  // ---------- Пули ----------
  spreadDir(base, spread, out) {
    if (spread <= 0) return out.copy(base);
    const r = spread * Math.sqrt(Math.random()), a = Math.random() * TAU;
    _r.crossVectors(base, UP);
    if (_r.lengthSq() < 1e-6) _r.set(1, 0, 0);
    _r.normalize();
    _u.crossVectors(_r, base).normalize();
    out.copy(base).addScaledVector(_r, Math.tan(r) * Math.cos(a)).addScaledVector(_u, Math.tan(r) * Math.sin(a)).normalize();
    return out;
  }
  // Ближайшая цель луча: солдат / техника / мир
  trace(shooter, team, ox, oy, oz, dx, dy, dz, range) {
    const g = this.g;
    let best = g.world.raycast(ox, oy, oz, dx, dy, dz, range, _hit);
    const res = { t: best, target: null, head: false, world: best < Infinity, nx: _hit.nx, ny: _hit.ny, nz: _hit.nz, mat: _hit.mat, col: best < Infinity ? _hit.col : null };
    for (const s of g.soldiers) {
      if (s.team === team || s.state === 'dead' || s.inside || s === shooter) continue;
      const cx = s.pos.x - ox, cy = s.pos.y + 0.9 - oy, cz = s.pos.z - oz;
      const tc = cx * dx + cy * dy + cz * dz;
      if (tc < -2 || tc > best + 2) continue;
      const px = cx - dx * tc, py = cy - dy * tc, pz = cz - dz * tc;
      if (px * px + py * py + pz * pz > 4.5) continue;
      s.hitShape(_shape);
      const th = raySphere(ox, oy, oz, dx, dy, dz, _shape.hx, _shape.hy, _shape.hz, _shape.hr);
      const tb = rayCapsule(ox, oy, oz, dx, dy, dz, _shape.ax, _shape.ay, _shape.az, _shape.bx, _shape.by, _shape.bz, _shape.r);
      let t = -1, head = false;
      if (th >= 0 && (tb < 0 || th <= tb + 0.2)) { t = th; head = true; } else if (tb >= 0) t = tb;
      if (t >= 0 && t < best) { best = t; res.t = t; res.target = s; res.head = head; }
    }
    for (const v of g.vehicles) {
      if (!v.alive || v.team === team) continue;
      const t = v.rayHit(ox, oy, oz, dx, dy, dz, best);
      if (t >= 0 && t < best) { best = t; res.t = t; res.target = v; res.head = false; }
    }
    return res;
  }
  fireWeapon(s) {
    const g = this.g, w = s.weapon;
    _o.set(s.pos.x, s.eyeY, s.pos.z);
    if (s.isPlayer && !s.bot) g.camera.getWorldDirection(_d);
    else s.aimDir(_d);
    this.spreadDir(_d, s.spread(), _d);
    if (s.isPlayer) g.viewmodel.muzzleWorld(_m);
    else s.muzzle(_m);
    s.shotN = (s.shotN || 0) + 1;
    if (w.flame) { this.flameShot(s, w); return; }
    if (w.proj) {
      // Граната из гранатомёта летит по дуге и рвётся от удара
      const pj = w.proj, vel = _d.clone().multiplyScalar(pj.speed);
      this.addProjectile({ type: pj.type, spec: pj, owner: s, team: s.team, vehicle: s.vehicle, pos: new THREE.Vector3(_o.x + _d.x * 0.7, _o.y - 0.06 + _d.y * 0.7, _o.z + _d.z * 0.7), vel, fuse: 7, age: 0 });
    }
    // Дробь — несколько лучей вокруг линии прицеливания; у остального оружия один луч
    const n = w.proj ? 0 : w.pellets || 1;
    let far = 0;
    for (let i = 0; i < n; i++) {
      const d = n > 1 ? this.spreadDir(_d, w.pelletSpread * DEG, _pd) : _d;
      const res = this.trace(s, s.team, _o.x, _o.y, _o.z, d.x, d.y, d.z, w.range);
      const t = Math.min(res.t, w.range);
      if (t > far) far = t;
      const hx = _o.x + d.x * t, hy = _o.y + d.y * t, hz = _o.z + d.z * t;
      if (res.target) {
        if (res.target.kind) res.target.damage(res.target.kind === 'airship' ? (w.dmg[0] * 0.4) : res.target.bulletDmg(w), s);
        else {
          let dmg = lerp(w.dmg[0], w.dmg[1], smoothstep(w.fall[0], w.fall[1], t));
          if (w.sweet && t >= w.sweet[0] && t <= w.sweet[1]) dmg = 100;
          if (res.head) dmg *= w.head;
          if (s.bot && res.target.isPlayer) dmg *= g.diff.dmgMul;
          this.damage(res.target, dmg, s, w.id, res.head, d.x, d.z, false);
          g.effects.blood(hx, hy, hz, -d.x, -d.y, -d.z);
        }
        if (res.target.kind === 'tank') g.effects.impact(hx, hy, hz, -d.x, -d.y, -d.z, 'metal');
        else if (res.target.kind === 'horse') g.effects.blood(hx, hy, hz, -d.x, -d.y, -d.z);
      } else if (res.world) {
        g.effects.impact(hx, hy, hz, res.nx, res.ny, res.nz, res.mat);
        // Тяжёлая пуля противотанкового ружья выбивает куски из стен и заборов
        if (w.vehicleDmg) { g.world.blast(hx, hy, hz, 0.9, 1, false); g.world.chip(res.col, hy, 60, s); }
        else if (w.pellets ? i === 0 : w.heavy || w.dmg[0] > 60) g.world.chip(res.col, hy, w.pellets ? 9 : 5, s);
      }
      if (n > 1 ? i % 3 === 0 : s.shotN % w.tracerEvery === 0) g.effects.tracers.add(_m.x, _m.y, _m.z, hx, hy, hz, w.sniper ? 600 : 430);
    }
    // Дуло, гильза, звук
    if (!s.isPlayer) {
      // Вспышка у дула освещает окоп вокруг стрелка, если он недалеко от камеры
      const cp = g.camera.position, near = (cp.x - _m.x) ** 2 + (cp.z - _m.z) ** 2 < 40 * 40;
      g.effects.muzzle(_m.x, _m.y, _m.z, _d.x, _d.y, _d.z, !!w.bigFlash, near);
    } else {
      g.effects.flash(_m.x, _m.y, _m.z, w.bigFlash ? 6 : 3.5, 12, 0.06, 0xffc070);
      // Гильза из затвора (у револьвера гильзы остаются в барабане); у ружья — красная картонная
      if (w.id !== 'revolver' && !w.proj) {
        const c = g.camera, cq = c.quaternion;
        _c1.set(1, 0, 0).applyQuaternion(cq); _c2.set(0, 1, 0).applyQuaternion(cq); _c3.set(0, 0, -1).applyQuaternion(cq);
        const ex = c.position.x + _c3.x * 0.35 + _c1.x * 0.1 - _c2.x * 0.1, ey = c.position.y + _c3.y * 0.35 + _c1.y * 0.1 - _c2.y * 0.1, ez = c.position.z + _c3.z * 0.35 + _c1.z * 0.1 - _c2.z * 0.1;
        const sp = rand(1.8, 2.8);
        g.effects.casing(ex, ey, ez, _c1.x * sp + _c2.x * 1.4 + s.vel.x, _c1.y * sp + _c2.y * 1.4 + rand(0.5, 1.2), _c1.z * sp + _c2.z * 1.4 + s.vel.z,
          w.pellets ? 0xa33a2a : 0xc9a24a, w.pellets || w.vehicleDmg ? 1.35 : 1);
      }
    }
    g.audio.shot(w.snd, _m.x, _m.y, _m.z, s.isPlayer);
    if (s.isPlayer) {
      const k = s.recoilMul;
      s.recoilP += w.recoil * rand(0.85, 1.15) * DEG * k;
      s.recoilY += rand(-1, 1) * w.recoilYaw * DEG * k;
      g.viewmodel.kick(w);
      if (w.shake) g.shake(w.shake);
    }
    if (s.bot) s.bot.onFired();
    this.whizCheck(s, _o, _d, far);
    g.hearShot(s);
  }
  // Струя огнемёта: конус пламени достаёт всех, кого не закрывает стена, поджигает людей и землю там, куда упёрлась
  flameShot(s, w) {
    const g = this.g, W = g.world;
    const len = Math.min(w.range, W.raycast(_o.x, _o.y, _o.z, _d.x, _d.y, _d.z, w.range, _hit));
    const hx = _o.x + _d.x * len, hy = _o.y + _d.y * len, hz = _o.z + _d.z * len;
    g.effects.jet(_m.x, _m.y, _m.z, _d.x, _d.y, _d.z, len);
    if (s.shotN % 3 === 0) {
      g.effects.flash(_m.x + _d.x * len * 0.5, _m.y + _d.y * len * 0.5 + 0.4, _m.z + _d.z * len * 0.5, 9, 14, 0.16, 0xff8a3a);
      g.audio.flame(_m.x, _m.y, _m.z, s.isPlayer);
      g.hearShot(s);
    }
    for (const o of g.soldiers) {
      if (o.team === s.team || o.state === 'dead' || o.inside) continue;
      const dx = o.pos.x - _o.x, dy = o.pos.y + (o.state === 'downed' ? 0.3 : 0.95) - _o.y, dz = o.pos.z - _o.z;
      const t = dx * _d.x + dy * _d.y + dz * _d.z;
      if (t < 0 || t > len + 0.8) continue;
      const px = dx - _d.x * t, py = dy - _d.y * t, pz = dz - _d.z * t, r = 0.55 + t * 0.11;
      if (px * px + py * py * 0.5 + pz * pz > r * r || !W.los(_o.x, _o.y, _o.z, o.pos.x, o.pos.y + 1, o.pos.z)) continue;
      let dmg = lerp(w.dmg[0], w.dmg[1], smoothstep(w.fall[0], w.fall[1], t));
      if (s.bot && o.isPlayer) dmg *= g.diff.dmgMul;
      this.damage(o, dmg, s, 'flame', false, _d.x, _d.z, false);
      if (o.state === 'alive') { o.burnT = 2.6; o.burnBy = s; }
    }
    for (const v of g.vehicles) {
      if (!v.alive || v.team === s.team || v.kind === 'airship') continue;
      const t = v.rayHit(_o.x, _o.y, _o.z, _d.x, _d.y, _d.z, len + 1);
      if (t >= 0) v.damage(v.kind === 'horse' ? 9 : 3.2, s);
    }
    // Огонь остаётся гореть на земле и стенах; дерево и солома прогорают
    if (len < w.range - 0.2 && s.shotN % 4 === 0) {
      if (!this.fires.some((f) => (f.x - hx) ** 2 + (f.z - hz) ** 2 < 1.4 && Math.abs(f.y - hy) < 1.5 && (f.t = Math.max(f.t, 3)))) {
        this.fires.push({ x: hx, y: hy + 0.1, z: hz, t: 4, tick: 0, owner: s, team: s.team });
        if (this.fires.length > 26) this.fires.shift();
      }
      if (s.shotN % 12 === 0) { W.blast(hx, hy, hz, 0.9, 1, false); if (_hit.mat === 'wood') W.chip(_hit.col, hy, 14, s); }
    }
    if (s.isPlayer) { s.recoilP += w.recoil * DEG * rand(-1, 1); g.shake(0.03); }
    if (s.bot) s.bot.onFired();
  }
  updateFires(dt) {
    const g = this.g;
    for (let i = this.fires.length - 1; i >= 0; i--) {
      const f = this.fires[i];
      f.t -= dt;
      if (f.t <= 0) { this.fires.splice(i, 1); continue; }
      if (Math.random() < dt * 11 * Math.min(1, f.t)) g.effects.fire(f.x, f.y, f.z, 0.8);
      f.tick -= dt;
      if (f.tick > 0) continue;
      f.tick = 0.4;
      for (const s of g.soldiers) {
        if (s.state !== 'alive' || s.inside || (s.team === f.team && s !== f.owner)) continue;
        if ((s.pos.x - f.x) ** 2 + (s.pos.z - f.z) ** 2 < 1.7 && Math.abs(s.pos.y - f.y) < 1.4) this.damage(s, s === f.owner ? 2 : 6, f.owner, 'flame', false, 0, 0, false);
      }
    }
  }
  whizCheck(shooter, o, d, len) {
    const g = this.g, p = g.player;
    if (!p || shooter.team === p.team || p.state !== 'alive' || p.inside) return;
    const ey = p.eyeY;
    const dist = pointSegDist3(p.pos.x, ey, p.pos.z, o.x, o.y, o.z, d.x, d.y, d.z, len);
    if (dist < 2.6 && dist > 0.3 && g.time - this.lastWhiz > 0.07) {
      this.lastWhiz = g.time;
      const pan = g.audio.spatial(o.x + d.x * len * 0.5, ey, o.z + d.z * len * 0.5).pan;
      g.audio.whiz(pan);
      g.hud.suppress(1 - dist / 2.6);
    }
  }
  mgShot(shooter, vehicle, o, d, dmg, range) {
    const g = this.g;
    const team = vehicle ? vehicle.team : shooter.team;
    const res = this.trace(shooter, team, o.x, o.y, o.z, d.x, d.y, d.z, range);
    const t = Math.min(res.t, range);
    const hx = o.x + d.x * t, hy = o.y + d.y * t, hz = o.z + d.z * t;
    if (res.target) {
      if (res.target.kind) res.target.damage(res.target.kind === 'airship' ? dmg * 0.4 : res.target.bulletDmg(null), shooter);
      else {
        let k = 1;
        if (vehicle && vehicle.kind === 'airship' && res.target.isPlayer) k = g.diff.dmgMul;
        else if (shooter && shooter.bot && res.target.isPlayer) k = g.diff.dmgMul;
        this.damage(res.target, dmg * (res.head ? 1.5 : 1) * k, shooter, vehicle ? (vehicle.wname === 'tank' ? 'tmg' : vehicle.wname || vehicle.kind) : 'mg', res.head, d.x, d.z, false);
        g.effects.blood(hx, hy, hz, -d.x, -d.y, -d.z);
      }
    } else if (res.world) { g.effects.impact(hx, hy, hz, res.nx, res.ny, res.nz, res.mat); g.world.chip(res.col, hy, 3.2, shooter); }
    vehicle.mgN = (vehicle.mgN || 0) + 1;
    if (vehicle.mgN % 2 === 0) g.effects.tracers.add(o.x, o.y, o.z, hx, hy, hz, 400, 0.04, 8, 1, 0.75, 0.4);
    g.effects.muzzle(o.x, o.y, o.z, d.x, d.y, d.z, false);
    const fake = shooter || { team, isPlayer: false };
    this.whizCheck(fake, o, d, t);
    if (shooter) g.hearShot(shooter);
  }

  // ---------- Урон ----------
  damage(target, amount, attacker, wid, head, dx, dz, explosive) {
    const g = this.g;
    if (target.state === 'dead' || amount <= 0) return;
    if (target.state === 'downed') {
      if (amount >= 8) this.finishOff(target, attacker);
      return;
    }
    if (target.invuln > 0) return;
    // Панцирь и толстая одежда особых бойцов держат часть урона
    const E = target.elite;
    if (E) {
      if (E.gas && wid === 'gas') return;
      amount *= explosive ? E.blast : head ? E.head : wid === 'melee' || wid === 'sabre' ? 0.6 : E.bullet;
    }
    target.hp -= amount;
    target.lastDamage = g.time;
    if (attacker && attacker !== target) {
      target.lastAttacker = attacker;
      target.damageLog.set(attacker, (target.damageLog.get(attacker) || 0) + amount);
    }
    const killed = target.hp <= 0;
    if (target.isPlayer) g.onPlayerHurt(amount, attacker, dx, dz);
    if (attacker && attacker.isPlayer && attacker !== target) g.hud.hitMarker(head, killed);
    if (target.bot) target.bot.onDamaged(attacker);
    if (killed) {
      // Удар пули или взрывной волны: тело падает от стрелка, взрыв отбрасывает и подкидывает
      const L = Math.hypot(dx, dz);
      if (L > 1e-4) {
        const ux = dx / L, uz = dz / L;
        target.fallYaw = Math.atan2(ux, uz);
        target.fallRoll = explosive ? rand(-0.6, 0.6) : rand(-0.25, 0.25);
        const push = explosive ? clamp(amount / 18, 2.5, 7) : head ? 2.4 : 1.5;
        target.vel.x += ux * push; target.vel.z += uz * push;
        if (explosive) { target.vel.y = Math.max(target.vel.y, clamp(amount / 28, 2.5, 6.5)); target.onGround = false; }
        target.knock = true;
      }
      this.down(target, attacker, wid, head, (explosive && target.hp < -70) || !!E);
    }
  }
  down(t, attacker, wid, head, gib) {
    const g = this.g;
    t.state = 'downed';
    t.hp = 0;
    t.downT = t.isPlayer ? 15 : 11;
    t.lieT = 0;
    t.reloadT = 0; t.adsT = 0; t.chargeT = 0; t.throwT = 0;
    if (!t.knock) { t.vel.x *= 0.3; t.vel.z *= 0.3; }
    t.downAt = g.time;
    t.stats.deaths++; t.stats.streak = 0;
    t.killer = attacker;
    t.killWeapon = wid;
    if (attacker && attacker !== t && attacker.team !== t.team) {
      const as = attacker.stats;
      as.kills++; as.best = Math.max(as.best, ++as.streak);
      if (head) as.heads++;
      g.addScore(attacker, SCORE.kill + (head ? SCORE.head : 0), head ? 'Убийство в голову' : 'Убийство');
      for (const [a, d] of t.damageLog) {
        if (a !== attacker && a.team !== t.team && d >= 25) { a.stats.assists++; g.addScore(a, SCORE.assist, 'Помощь'); }
      }
      // Помощь пометкой: врага убили, пока он был помечен
      const sb = t.spottedBy;
      if (sb && sb !== attacker && sb.team === attacker.team && t.spottedUntil > g.time - 0.5) g.addScore(sb, SCORE.spotAssist, 'Помощь: пометка');
      const f = g.flagAt(t.pos.x, t.pos.z);
      if (f && f.owner === attacker.team) g.addScore(attacker, SCORE.defend, 'Защита флага');
      if (t.elite) g.addScore(attacker, SCORE.elite, t.elite.name + ' уничтожен');
      if (attacker.bot) attacker.bot.onKill(t);
    }
    g.hud.killfeed(attacker, wid, t, head);
    g.onDowned(t, attacker);
    if (gib) this.finishOff(t, attacker);
  }
  finishOff(t, by) {
    const g = this.g;
    if (t.state === 'dead') return;
    t.state = 'dead';
    t.deadAt = g.time;
    t.respawnT = (9 + Math.random() * 3) * (g.assault ? g.assault.respawnK(t) : 1);
    g.onDeath(t);
  }
  revive(t, medic) {
    const g = this.g;
    if (t.state !== 'downed') return;
    t.state = 'alive';
    t.hp = 80;
    t.lieT = 0;
    t.fallYaw = undefined; t.knock = false;
    t.invuln = 1.5;
    t.lastDamage = g.time;
    t.stats.deaths = Math.max(0, t.stats.deaths - 1);
    t.damageLog.clear();
    medic.stats.revives++;
    g.addScore(medic, SCORE.revive, 'Оживление');
    g.onRevived(t, medic);
  }

  // ---------- Штык ----------
  melee(s, charge) {
    const g = this.g;
    if (!charge) g.audio.melee(s.pos.x, s.pos.y + 1.2, s.pos.z, s.isPlayer);
    const fx = -Math.sin(s.yaw), fz = -Math.cos(s.yaw);
    let best = null, bd = charge ? 1.9 : 2.5;
    for (const o of g.soldiers) {
      if (o.team === s.team || o.state === 'dead' || o.inside) continue;
      const dx = o.pos.x - s.pos.x, dz = o.pos.z - s.pos.z;
      const d = Math.hypot(dx, dz);
      if (d > bd || Math.abs(o.pos.y - s.pos.y) > 1.6) continue;
      if ((dx * fx + dz * fz) / (d || 1) < 0.5) continue;
      best = o; bd = d;
    }
    if (!best) return false;
    this.damage(best, 200, s, 'melee', false, fx, fz, false);
    g.audio.stab(best.pos.x, best.pos.y + 1, best.pos.z, s.isPlayer);
    g.effects.blood(best.pos.x, best.pos.y + 1.1, best.pos.z, fx, 0.2, fz);
    return true;
  }
  // Сабля всадника: достаёт дальше штыка и бьёт в обе стороны от коня
  sabre(s) {
    const g = this.g, fx = -Math.sin(s.yaw), fz = -Math.cos(s.yaw);
    g.audio.melee(s.pos.x, s.pos.y + 1.4, s.pos.z, s.isPlayer);
    let n = 0;
    for (const o of g.soldiers) {
      if (o.team === s.team || o.state !== 'alive' || o.inside) continue;
      const dx = o.pos.x - s.pos.x, dz = o.pos.z - s.pos.z, d = Math.hypot(dx, dz);
      if (d > 3.3 || Math.abs(o.pos.y - s.pos.y + 0.6) > 2.2 || (dx * fx + dz * fz) / (d || 1) < 0.1) continue;
      this.damage(o, 125, s, 'sabre', false, dx, dz, false);
      g.effects.blood(o.pos.x, o.pos.y + 1.3, o.pos.z, fx, 0.3, fz);
      if (++n >= 2) break;
    }
    return n > 0;
  }
  chargeCheck(s) {
    if (this.melee(s, true)) s.chargeT = 0;
  }

  // ---------- Снаряды ----------
  addProjectile(p) {
    p.mesh = new THREE.Mesh(this.geo(p.type + (p.team === 1 ? '1' : '0'), () => projGeo(p.type, p.team)), this.mat);
    p.mesh.position.copy(p.pos);
    this.g.scene.add(p.mesh);
    p.spin = rand(-12, 12);
    this.projectiles.push(p);
    return p;
  }
  throwProjectile(s, type) {
    const g = this.g;
    const spec = GRENADE[type];
    s.aimDir(_d);
    if (s.isPlayer && !s.bot) g.camera.getWorldDirection(_d);
    const rx = Math.cos(s.yaw), rz = -Math.sin(s.yaw);
    const o = new THREE.Vector3(s.pos.x + _d.x * 0.5 + rx * 0.2, s.eyeY - 0.1, s.pos.z + _d.z * 0.5 + rz * 0.2);
    let pitch = Math.asin(clamp(_d.y, -1, 1));
    if (type !== 'flare') pitch = clamp(pitch + 10 * DEG, -0.6, 1.2);
    else pitch = Math.max(pitch, 25 * DEG);
    const yaw = Math.atan2(-_d.x, -_d.z);
    dirFromYawPitch(yaw, pitch, _d);
    const vel = _d.clone().multiplyScalar(spec.speed);
    vel.x += s.vel.x * 0.5; vel.z += s.vel.z * 0.5;
    this.addProjectile({ type, owner: s, team: s.team, pos: o, vel, fuse: spec.fuse ?? 6, age: 0, rest: false });
    g.audio.throwSnd(o.x, o.y, o.z, s.isPlayer);
  }
  spawnShell(tank, pos, dir) {
    const sh = tank.cfg.shell;
    this.addProjectile({ type: sh.flak ? 'flak' : 'shell', owner: tank.driver, team: tank.team, vehicle: tank, pos: pos.clone(), vel: dir.clone().multiplyScalar(sh.speed || 150), fuse: sh.flak ? 1.25 : 4, age: 0 });
  }
  spawnBomb(ship, x, y, z) {
    this.addProjectile({ type: 'bomb', owner: null, team: ship.team, vehicle: ship, pos: new THREE.Vector3(x, y, z), vel: new THREE.Vector3(-Math.sin(ship.yaw) * 6, -2, -Math.cos(ship.yaw) * 6), fuse: 20, age: 0 });
  }
  updateProjectiles(dt) {
    const g = this.g, w = g.world;
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const p = this.projectiles[i];
      p.age += dt;
      if (p.type === 'flare' && p.burning) {
        p.burn -= dt;
        g.effects.flareGlow(p.pos.x, p.pos.y + 0.3, p.pos.z);
        p.spotT = (p.spotT || 0) - dt;
        if (p.spotT <= 0) { p.spotT = 0.5; this.flareSpot(p); }
        if (p.burn <= 0) this.removeProj(i);
        continue;
      }
      if (!p.rest) {
        const grav = p.type === 'gl' ? 13 : p.type === 'shell' ? 9.8 : p.type === 'bomb' ? 12 : p.type === 'flak' ? 3 : 13;
        if (p.type === 'flak' && this.flakNear(p, dt)) { this.removeProj(i); continue; }
        // Шаг — по средней за кадр скорости: дуга получается одной и той же при любом числе кадров в секунду
        const vy = p.vel.y - grav * dt;
        p.vel.y -= grav * dt * 0.5;
        _sv.copy(p.vel); p.vel.y = vy;
        const sp = _sv.length();
        const step = sp * dt;
        if (step > 1e-4) {
          _d.copy(_sv).divideScalar(sp);
          // Прямое попадание снаряда/ПТ-гранаты в технику или солдата
          let tHit = w.raycast(p.pos.x, p.pos.y, p.pos.z, _d.x, _d.y, _d.z, step, _hit);
          let directV = null;
          if (p.type === 'shell' || p.type === 'at' || p.type === 'bomb' || p.type === 'gl' || p.type === 'flak') {
            for (const v of g.vehicles) {
              if (!v.alive || v === p.vehicle || v.team === p.team) continue;
              const t = v.rayHit(p.pos.x, p.pos.y, p.pos.z, _d.x, _d.y, _d.z, Math.min(step, tHit));
              if (t >= 0) { tHit = t; directV = v; }
            }
            if (p.type !== 'bomb') {
              const r = this.trace(p.owner, p.team, p.pos.x, p.pos.y, p.pos.z, _d.x, _d.y, _d.z, Math.min(step, tHit));
              if (r.target && !r.target.kind && r.t < tHit) { tHit = r.t; directV = null; p.directS = r.target; }
            }
          }
          if (tHit <= step) {
            const hx = p.pos.x + _d.x * tHit, hy = p.pos.y + _d.y * tHit, hz = p.pos.z + _d.z * tHit;
            if (p.type === 'frag' || p.type === 'gas' || p.type === 'smoke') {
              const vn = p.vel.x * _hit.nx + p.vel.y * _hit.ny + p.vel.z * _hit.nz;
              p.vel.x = (p.vel.x - 2 * vn * _hit.nx) * 0.4;
              p.vel.y = (p.vel.y - 2 * vn * _hit.ny) * 0.32;
              p.vel.z = (p.vel.z - 2 * vn * _hit.nz) * 0.4;
              p.pos.set(hx + _hit.nx * 0.06, hy + _hit.ny * 0.06, hz + _hit.nz * 0.06);
              if (p.vel.lengthSq() < 0.6) { p.rest = true; p.vel.set(0, 0, 0); }
              else g.audio.bounce(hx, hy, hz);
            } else if (p.type === 'flare') {
              p.pos.set(hx, hy + 0.05, hz);
              p.burning = true; p.burn = GRENADE.flare.time;
              if (p.mesh) p.mesh.position.copy(p.pos);
              continue;
            } else {
              p.pos.set(hx - _d.x * 0.2, hy - _d.y * 0.2, hz - _d.z * 0.2);
              this.detonate(p, directV);
              this.removeProj(i);
              continue;
            }
          } else p.pos.addScaledVector(_sv, dt);
        }
        if (p.type === 'flare' && p.age > 1.6 && !p.burning) { p.burning = true; p.burn = GRENADE.flare.time; p.vel.set(0, 0, 0); p.rest = true; }
        if (p.type === 'flare') g.effects.flareGlow(p.pos.x, p.pos.y, p.pos.z);
        if ((p.type === 'shell' || p.type === 'gl' || p.type === 'flak') && Math.random() < 0.5) g.effects.smokePuff(p.pos.x, p.pos.y, p.pos.z, 0.3);
      }
      if (p.pos.y < -20 || Math.abs(p.pos.x) > 400 || Math.abs(p.pos.z) > 400) { this.removeProj(i); continue; }
      p.fuse -= dt;
      if (p.fuse <= 0) {
        if (p.type === 'frag' || p.type === 'at' || p.type === 'gl' || p.type === 'flak') this.detonate(p, null);
        else if (p.type === 'gas' || p.type === 'smoke') this.startCloud(p);
        this.removeProj(i);
        continue;
      }
      if (p.mesh) {
        p.mesh.position.copy(p.pos);
        if (!p.rest) { p.mesh.rotation.x += p.spin * dt; p.mesh.rotation.z += p.spin * 0.6 * dt; }
        if (p.type === 'shell' || p.type === 'bomb' || p.type === 'gl' || p.type === 'flak') p.mesh.lookAt(_m.copy(p.pos).add(p.vel));
      }
    }
  }
  // Где разорвётся снаряд, выпущенный из точки m по направлению d: летим по дуге отрезками до первого препятствия
  shellPath(m, d, v, grav, by, out) {
    let x = m.x, y = m.y, z = m.z, vy = d.y * v;
    const vx = d.x * v, vz = d.z * v, h = 0.07;
    for (let i = 0; i < 40; i++) {
      const sy = vy - grav * h * 0.5, L = Math.hypot(vx, sy, vz), step = L * h, t = this.trace(by, by.team, x, y, z, vx / L, sy / L, vz / L, step).t;
      if (t <= step) return out.set(x + (vx / L) * t, y + (sy / L) * t, z + (vz / L) * t);
      x += vx * h; y += sy * h; z += vz * h; vy -= grav * h;
      if (Math.abs(x) > 260 || Math.abs(z) > 260) break;
    }
    return out.set(x, y, z);
  }
  // Зенитный снаряд рвётся, когда проходит рядом с самолётом или дирижаблем
  flakNear(p, dt) {
    for (const v of this.g.vehicles) {
      if (!v.alive || v.team === p.team || (v.kind !== 'plane' && v.kind !== 'airship')) continue;
      if (v.kind === 'plane' && !v.flying) continue;
      const rx = v.pos.x - p.pos.x, ry = v.pos.y - p.pos.y, rz = v.pos.z - p.pos.z, sp = p.vel.length() || 1;
      const t = clamp((rx * p.vel.x + ry * p.vel.y + rz * p.vel.z) / sp, 0, sp * dt), k = t / sp;
      const d = Math.hypot(rx - p.vel.x * k, ry - p.vel.y * k, rz - p.vel.z * k);
      if (d > (v.kind === 'plane' ? 5.5 : 9)) continue;
      p.pos.addScaledVector(p.vel, k);
      this.detonate(p, null);
      return true;
    }
    return false;
  }
  removeProj(i) {
    const p = this.projectiles[i];
    if (p.mesh) this.g.scene.remove(p.mesh);
    this.projectiles.splice(i, 1);
  }
  detonate(p, directV) {
    const x = p.pos.x, y = p.pos.y, z = p.pos.z;
    if (p.type === 'frag') this.explode(x, y, z, GRENADE.frag.radius, GRENADE.frag.dmg, p.owner, 'frag', 120);
    else if (p.type === 'at') {
      if (directV) directV.damage(GRENADE.at.vehicle, p.owner);
      this.explode(x, y, z, GRENADE.at.radius, GRENADE.at.dmg, p.owner, 'at', directV ? 0 : 180, 0.7);
    } else if (p.type === 'shell') {
      // Снаряд: мощность зависит от орудия, из которого он выпущен
      const sh = (p.vehicle && p.vehicle.cfg && p.vehicle.cfg.shell) || { dmg: 115, radius: 5.5, direct: 260 };
      if (directV) directV.damage(sh.direct, p.owner);
      if (p.directS) this.damage(p.directS, 150, p.owner, 'tank', false, 0, 0, true);
      this.explode(x, y, z, sh.radius, sh.dmg, p.owner, 'tank', directV ? 0 : 90, sh.radius / 5);
    } else if (p.type === 'flak') {
      const g = this.g, sh = p.vehicle.cfg.shell;
      if (y > g.world.height(x, z) + 5) { g.effects.flak(x, y, z); g.audio.explosion(x, y, z, 0.45); }
      else this.explode(x, y, z, sh.radius, sh.dmg, p.owner, 'flak', directV ? 0 : 30, 0.45);
      if (directV) directV.damage(sh.direct, p.owner);
      else for (const v of g.vehicles) {
        if (!v.alive || v.team === p.team || (v.kind !== 'plane' && v.kind !== 'airship')) continue;
        const d = Math.hypot(v.pos.x - x, v.pos.y - y, v.pos.z - z), R = v.kind === 'plane' ? 9 : 14;
        if (d < R) v.damage(v.kind === 'plane' ? 28 + 46 * (1 - d / R) : 85, p.owner);
      }
    } else if (p.type === 'gl') {
      if (directV) directV.damage(p.spec.vehicle, p.owner);
      this.explode(x, y, z, p.spec.radius, p.spec.dmg, p.owner, 'gl', directV ? 0 : 70, 0.72);
    } else if (p.type === 'bomb' && p.spec) {
      if (directV) directV.damage(p.spec.direct, p.owner);
      this.explode(x, y, z, p.spec.radius, p.spec.dmg, p.owner, 'bomb', directV ? 0 : p.spec.vehicle, 1.3, p.team);
    } else if (p.type === 'bomb') {
      if (directV) directV.damage(200, p.owner);
      this.explode(x, y, z, 9, 160, null, 'airship', 150, 1.6, p.team);
    }
  }
  // Взрыв: урон по радиусу с учётом укрытия
  explode(x, y, z, radius, dmg, owner, wid, vehicleDmg = 0, fxScale, team = owner ? owner.team : -1) {
    const g = this.g, w = g.world;
    g.effects.explosion(x, y, z, fxScale ?? radius / 6);
    g.audio.explosion(x, y, z, Math.min(2, radius / 6));
    for (const s of g.soldiers) {
      if (s.state === 'dead' || s.inside) continue;
      if (team >= 0 && s.team === team && s !== owner) continue;
      const cy = s.pos.y + (s.state === 'downed' ? 0.3 : 0.9);
      const dx = s.pos.x - x, dy = cy - y, dz = s.pos.z - z;
      const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (d > radius) continue;
      let k = 1 - d / radius;
      k = k * 0.85 + 0.15;
      if (!w.los(x, y + 0.4, z, s.pos.x, cy, s.pos.z)) k *= 0.25;
      this.damage(s, dmg * k, owner || null, wid, false, dx, dz, true);
    }
    if (vehicleDmg) {
      for (const v of g.vehicles) {
        if (!v.alive || (team >= 0 && v.team === team) || v.kind === 'airship') continue;
        const d = Math.hypot(v.pos.x - x, v.pos.y + 1.2 - y, v.pos.z - z);
        if (d < radius + 2) v.damage(vehicleDmg * (1 - d / (radius + 2)), owner);
      }
    }
    // Разрушения: укрытия и стены, деревья, воронка (после урона — укрытие успевает защитить)
    g.world.blast(x, y, z, radius, wid === 'frag' ? 1 : wid === 'at' || dmg >= 100 ? 3 : 2, true, owner && owner.isPlayer ? 0 : 0.5, dmg, owner);
    const p = g.player, cam = g.camera.position;
    const dc = Math.hypot(cam.x - x, cam.y - y, cam.z - z);
    if (dc < 40) g.shake(Math.min(1, (1 - dc / 40) * radius / 5));
    if (p && dc < radius * 1.6) g.hud.flashWhite(1 - dc / (radius * 1.6));
  }

  // ---------- Газ и дым ----------
  startCloud(p) {
    const spec = GRENADE[p.type];
    this.clouds.push({ type: p.type, x: p.pos.x, y: p.pos.y, z: p.pos.z, r: 1.5, R: spec.radius, t: spec.time, owner: p.owner, team: p.team, tick: 0, acc: 3 });
    this.g.audio.pop(p.pos.x, p.pos.y, p.pos.z);
  }
  updateClouds(dt) {
    const g = this.g, fx = g.effects;
    for (let i = this.clouds.length - 1; i >= 0; i--) {
      const c = this.clouds[i];
      c.t -= dt;
      if (c.t <= 0) { this.clouds.splice(i, 1); continue; }
      c.r = Math.min(c.R, c.r + dt * 3.2);
      const fade = Math.min(1, c.t / 4);
      c.acc += dt * (c.type === 'gas' ? 9 : 13) * fade;
      while (c.acc > 1) { c.acc -= 1; fx.cloudPuff(c.type, c.x, c.y, c.z, c.r); }
      if (c.type !== 'gas') continue;
      c.tick -= dt;
      if (c.tick > 0) continue;
      c.tick = 0.5;
      // Газ травит врагов и самого бросившего; противогаз спасает
      for (const s of g.soldiers) {
        if (s.state !== 'alive' || s.inside) continue;
        if (s.team === c.team && s !== c.owner) continue;
        const dx = s.pos.x - c.x, dz = s.pos.z - c.z;
        if (dx * dx + dz * dz > c.r * c.r || Math.abs(s.pos.y + 1 - c.y) > 3.5) continue;
        if (s.maskT > 0.6) continue;
        this.damage(s, GRENADE.gas.dps * 0.5 * (0.5 + 0.5 * fade), c.owner === s ? null : c.owner, 'gas', false, 0, 0, false);
      }
    }
  }
  // Есть ли в точке газ (боты надевают противогаз, игроку показывается предупреждение)
  gasAt(x, y, z) {
    for (const c of this.clouds) {
      if (c.type === 'gas' && (x - c.x) ** 2 + (z - c.z) ** 2 < (c.r + 1) ** 2 && Math.abs(y - c.y) < 4) return true;
    }
    return false;
  }
  // Закрывает ли дым (и отчасти газ) линию взгляда: расстояние от центра облака до отрезка
  smokeBlocks(ax, ay, az, bx, by, bz) {
    for (const c of this.clouds) {
      if (c.r < 2.5) continue;
      const k = c.type === 'smoke' ? 0.72 : 0.3;
      const cy = c.y + 1.2;
      const dx = bx - ax, dy = by - ay, dz = bz - az, l2 = dx * dx + dy * dy + dz * dz;
      const t = l2 > 0 ? clamp(((c.x - ax) * dx + (cy - ay) * dy + (c.z - az) * dz) / l2, 0, 1) : 0;
      const px = ax + dx * t - c.x, py = ay + dy * t - cy, pz = az + dz * t - c.z;
      if (px * px + py * py * 2 + pz * pz < c.r * c.r * k) return true;
    }
    return false;
  }

  // ---------- Снабжение ----------
  placeDeployable(s, type) {
    const g = this.g, w = g.world;
    for (let i = this.deployables.length - 1; i >= 0; i--) {
      const d = this.deployables[i];
      if (d.owner === s && d.type === type) { g.scene.remove(d.mesh); this.deployables.splice(i, 1); }
    }
    const fx = -Math.sin(s.yaw), fz = -Math.cos(s.yaw);
    let x = s.pos.x + fx * 1.7, z = s.pos.z + fz * 1.7;
    if (w.blockedAt(x, z, s.pos.y, 0.3) || !w.los(s.pos.x, s.eyeY - 0.3, s.pos.z, x, s.pos.y + 0.5, z)) { x = s.pos.x + fx * 0.5; z = s.pos.z + fz * 0.5; if (w.blockedAt(x, z, s.pos.y, 0.3)) { x = s.pos.x; z = s.pos.z; } }
    const y = w.groundAt(x, z, s.pos.y + 0.3);
    const mesh = new THREE.Mesh(this.geo('crate_' + type, () => crateGeo(type)), this.mat);
    mesh.position.set(x, y, z);
    mesh.rotation.y = s.yaw;
    mesh.castShadow = true;
    g.scene.add(mesh);
    // Полёт из рук: полсекунды по дуге, потом сумка лежит и работает
    const d = { type, owner: s, team: s.team, x, y, z, t: 30, tick: 0.5, n: 0, mesh, fly: 0.45, from: [s.pos.x + fx * 0.4, s.eyeY - 0.35, s.pos.z + fz * 0.4], yaw: s.yaw };
    this.deployables.push(d);
    this.flyDrop(d, 0);
    g.audio.throwSnd(x, y, z, s.isPlayer);
  }
  flyDrop(d, dt) {
    d.fly = Math.max(0, d.fly - dt);
    const k = 1 - d.fly / 0.45, m = d.mesh, f = d.from;
    m.position.set(lerp(f[0], d.x, k), lerp(f[1], d.y, k * k) + Math.sin(k * Math.PI) * 0.18, lerp(f[2], d.z, k));
    m.rotation.set((1 - k) * 1.4, d.yaw + (1 - k) * 0.8, (1 - k) * 0.5);
    if (d.fly <= 0) { m.position.set(d.x, d.y, d.z); m.rotation.set(0, d.yaw, 0); this.g.audio.dive(d.x, d.y, d.z, d.owner.isPlayer, 0.5); this.g.effects.dust(d.x, d.y + 0.1, d.z, 0.35); }
  }
  updateDeployables(dt) {
    const g = this.g;
    for (let i = this.deployables.length - 1; i >= 0; i--) {
      const d = this.deployables[i];
      if (d.fly > 0) this.flyDrop(d, dt);
      d.t -= dt;
      if (d.t <= 0 || d.owner.state === 'dead' && d.t < 20) { g.scene.remove(d.mesh); this.deployables.splice(i, 1); continue; }
      d.tick -= dt;
      if (d.tick > 0) continue;
      d.tick = 1;
      d.n++;
      for (const s of g.soldiers) {
        if (s.team !== d.team || s.state !== 'alive' || s.crew) continue;
        if ((s.pos.x - d.x) ** 2 + (s.pos.z - d.z) ** 2 > 16 || Math.abs(s.pos.y - d.y) > 2.5) continue;
        if (d.type === 'medkit') {
          if (s.hp < s.maxHp) {
            s.hp = Math.min(s.maxHp, s.hp + 18);
            g.effects.heal(s.pos.x, s.pos.y + 1, s.pos.z);
            if (s !== d.owner) g.addScore(d.owner, SCORE.heal, null);
          }
        } else {
          let gave = false;
          for (const [i, wid] of s.slots.entries()) {
            const wpn = WEAPONS[wid], a = s.ammo[wid];
            if (!a) continue;
            const cap = wpn.reserve * (s.bot && i === 0 ? 2 : 1);
            if (a.reserve < cap) { a.reserve = Math.min(cap, a.reserve + Math.ceil(wpn.mag / 2)); gave = true; }
          }
          if (d.n % 5 === 0 && s.grenades < s.cls.grenades) { s.grenades++; gave = true; }
          if (d.n % 8 === 0 && s.gadgets < s.cls.gadgetCount) { s.gadgets++; gave = true; }
          if (gave && s !== d.owner) g.addScore(d.owner, SCORE.resupply, null);
        }
      }
    }
  }
  flareSpot(p) {
    const g = this.g, R = GRENADE.flare.radius;
    for (const s of g.soldiers) {
      if (s.team === p.team || s.state !== 'alive') continue;
      if ((s.pos.x - p.pos.x) ** 2 + (s.pos.z - p.pos.z) ** 2 > R * R) continue;
      if (s.spottedUntil < g.time && p.owner) g.addScore(p.owner, 5, null);
      s.spottedUntil = Math.max(s.spottedUntil, g.time + 1.2);
      if (p.owner) s.spottedBy = p.owner;
    }
  }
  clear() {
    for (const p of this.projectiles) if (p.mesh) this.g.scene.remove(p.mesh);
    for (const d of this.deployables) this.g.scene.remove(d.mesh);
    this.projectiles = []; this.deployables = []; this.clouds = []; this.fires = [];
  }
}
