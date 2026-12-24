// Мозг бота: выбор цели (флаг, враг, раненый товарищ, танк), путь по сетке, прицеливание с ошибкой и реакцией
import { clamp, lerp, angleDiff, yawTo, rand, pick, DEG, TAU } from './util.js';
import { GRENADE } from './config.js';
import { flyBot } from './aircraft.js';

const PREF_RANGE = { smg: 28, semi: 60, lmg: 55, bolt: 110, p08: 18, m1911: 16, c96: 24, c93: 26, nagant: 18, shotgun: 13, auto: 45, hmg: 62, carbine: 80, atr: 110, flame: 9, belt: 50, gl: 38 };

export class BotBrain {
  constructor(soldier, game) {
    this.s = soldier;
    this.g = game;
    this.path = null; this.pi = 0;
    this.goal = null;
    this.target = null;
    this.thinkT = Math.random() * 0.3;
    this.objT = 0;
    this.errYaw = 0; this.errPitch = 0;
    this.reactT = 0;
    this.burst = 0; this.burstPause = 0;
    this.strafe = 0; this.strafeT = 0;
    this.stuckT = 0; this.lastX = 0; this.lastZ = 0;
    this.nadeCd = rand(4, 10);
    this.gadgetCd = rand(5, 15);
    this.lookYaw = 0; this.lookT = 0;
    this.mode = 'move';
    this.reviveT = 0;
    this.heard = null;
    this.crouchHold = 0;
    this.personality = Math.random();
    this.dashT = rand(2, 4.5);
    this.wanderT = 0; this.wy = 0; this.wp = 0;
    this.wantTank = null; this.wantKit = null;
  }
  onSpawn() {
    this.wantKit = null; this.wantTank = null; this.rideOn = null;
    this.path = null; this.goal = null; this.target = null; this.mode = 'move';
    this.objT = 0; this.reactT = 0; this.reviveT = 0; this.heard = null;
    this.lastX = this.s.pos.x; this.lastZ = this.s.pos.z; this.stuckT = 0;
    this.maskHold = 0; this.maskReact = rand(0.25, 0.9) * (1.6 - this.g.diff.id * 0.3);
  }
  onFired() { this.errYaw += rand(-0.3, 0.3) * DEG * this.s.weapon.recoil; this.errPitch += this.s.weapon.recoil * 0.25 * DEG; }
  onDamaged(att) {
    if (!att || att.team === this.s.team) return;
    this.errYaw += rand(-1.5, 1.5) * DEG;
    if (!this.target || this.target.state !== 'alive') {
      this.heard = { x: att.pos.x, y: att.pos.y + 1.2, z: att.pos.z, t: this.g.time, who: att };
    }
  }
  onKill() { this.target = null; this.burst = 0; }
  hear(src) {
    if (this.target) return;
    const d = Math.hypot(src.pos.x - this.s.pos.x, src.pos.z - this.s.pos.z);
    if (d < 55) this.heard = { x: src.pos.x, y: src.pos.y + 1.2, z: src.pos.z, t: this.g.time, who: src };
  }

  update(dt) {
    const s = this.s, g = this.g;
    const inp = s.input;
    if (s.state !== 'alive') return;
    if (s.vehicle) { if (s.mount) this.rideHorse(dt); else if (s.vehicle.cfg.static) this.manGun(dt); else if (s.vehicle.cfg.air) flyBot(this, dt); else this.driveTank(dt); return; }
    this.thinkT -= dt;
    if (this.thinkT <= 0) { this.thinkT = 0.2 + Math.random() * 0.12; this.think(); }
    this.objT -= dt;
    this.nadeCd -= dt; this.gadgetCd -= dt;
    // Газ: надеть противогаз (с задержкой на реакцию) и не снимать, пока облако рядом
    if (g.combat.clouds.length && g.combat.gasAt(s.pos.x, s.pos.y + 1, s.pos.z)) { s.gasT += dt; this.maskHold = 2.5; }
    else { this.maskHold -= dt; if (this.maskHold <= 0) s.gasT = 0; }
    inp.mask = this.maskHold > 0 && s.gasT > this.maskReact;

    // Застревание
    const moved = Math.hypot(s.pos.x - this.lastX, s.pos.z - this.lastZ);
    this.lastX = s.pos.x; this.lastZ = s.pos.z;
    const wantMove = Math.hypot(inp.mx, inp.mz) > 0.3;
    if (wantMove && moved < 0.5 * dt) this.stuckT += dt; else this.stuckT = Math.max(0, this.stuckT - dt * 2);
    if (this.stuckT > 0.8) inp.jump = true;
    if (this.stuckT > 2.2) { this.path = null; this.stuckT = 0; this.goal = this.goal && this.objT > 0 ? this.jitterGoal(this.goal) : null; }

    const t = this.target;
    let moveX = 0, moveZ = 0, faceYaw = s.yaw, facePitch = 0, sprint = false;
    inp.fire = false; inp.ads = false;

    // Движение по пути
    const next = this.followPath();
    if (next) {
      moveX = next[0]; moveZ = next[1];
      faceYaw = yawTo(moveX, moveZ);
      sprint = !t && this.mode !== 'revive-near';
    }

    if (t && t.state === 'alive') {
      const ey = s.eyeY;
      // Из гранатомёта целятся под ноги и с поправкой на дугу
      const pj = s.weapon.proj, gl = pj && !t.kind;
      let ax = t.pos.x, ay = gl ? t.pos.y + 0.25 : t.aimY, az = t.pos.z;
      // Граната летит медленно — упреждение на бегущего
      if (gl && t.vel) { const lead = Math.hypot(ax - s.pos.x, az - s.pos.z) / pj.speed; ax += t.vel.x * lead; az += t.vel.z * lead; }
      const dx = ax - s.pos.x, dy = ay - ey, dz = az - s.pos.z;
      const dh = Math.hypot(dx, dz), dist = Math.hypot(dh, dy);
      const wantYaw = yawTo(dx, dz) + this.errYaw;
      const wantPitch = Math.atan2(dy, dh) + this.errPitch + (s.weapon.proj ? 0.5 * Math.asin(clamp((13 * dh) / s.weapon.proj.speed ** 2, 0, 1)) : 0);
      faceYaw = wantYaw; facePitch = wantPitch;
      // Ошибка прицела сходится к небольшому «дрожанию», которое никогда не исчезает совсем
      const conv = Math.exp(-dt / g.diff.converge);
      const fl = g.diff.floor * DEG * (t.moving ? 1.4 : 1) * (s.moving ? 1.6 : 1) * (1 + dist / 150);
      this.wanderT -= dt;
      if (!(this.wanderT > 0)) { this.wanderT = rand(0.25, 0.6); this.wy = rand(-1, 1) * fl; this.wp = rand(-1, 1) * fl * 0.7; }
      this.errYaw = this.wy + (this.errYaw - this.wy) * conv;
      this.errPitch = this.wp + (this.errPitch - this.wp) * conv;
      this.reactT -= dt;
      const wid = s.weapon.id, pref = PREF_RANGE[wid] || 50;
      const flameW = wid === 'flame', closeW = wid === 'smg' || wid === 'shotgun' || flameW, sniperW = !!s.weapon.sniper;
      // Решения в бою: держать дистанцию, стрейф, присесть
      this.strafeT -= dt;
      if (this.strafeT <= 0) { this.strafeT = rand(0.5, 1.5); this.strafe = Math.random() < 0.35 ? 0 : (Math.random() < 0.5 ? -1 : 1); this.crouchHold = Math.random() < 0.4 ? rand(0.8, 2) : 0; }
      this.crouchHold -= dt;
      const rx = Math.cos(s.yaw), rz = -Math.sin(s.yaw);
      const far = dist > 26;
      this.advancing = false;
      if (this.mode === 'revive' && next) {
        // к раненому товарищу, отстреливаясь на ходу
        this.advancing = true;
      } else if (flameW && dist > 13) {
        // Огнемёту нечего делать вдали — вперёд, к цели
        this.advancing = true;
        this.chaseT = (this.chaseT || 0) - dt;
        if (this.chaseT <= 0) { this.chaseT = 1.2; this.setGoal(t.pos.x, t.pos.z, null); }
      } else if (far) {
        // далеко: остановиться и стрелять, потом перебежка
        this.holdT = (this.holdT ?? rand(2, 5) * (1.3 - this.personality * 0.5)) - dt;
        if (this.holdT > 0 || !next) { moveX = rx * this.strafe * 0.25; moveZ = rz * this.strafe * 0.25; }
        else {
          this.advancing = true;
          if (this.holdT < -this.dashT) { this.holdT = undefined; this.dashT = rand(2, 4.5); }
        }
      } else if (dist < pref * 0.4 && !closeW) {
        moveX = -dx / dh * 0.8 + rx * this.strafe * 0.6; moveZ = -dz / dh * 0.8 + rz * this.strafe * 0.6;
      } else if (closeW && dist > (wid === 'shotgun' ? 5 : flameW ? 6 : 8) && (this.personality > 0.4 || wid !== 'smg')) {
        moveX = dx / dh * 0.8 + rx * this.strafe * 0.5; moveZ = dz / dh * 0.8 + rz * this.strafe * 0.5;
      } else {
        moveX = rx * this.strafe * 0.7; moveZ = rz * this.strafe * 0.7;
      }
      sprint = false;
      inp.crouch = !this.advancing && ((this.crouchHold > 0 && Math.hypot(moveX, moveZ) < 0.3) || (sniperW && dist > 40));
      // Снайперы и часть пулемётчиков ложатся, когда стреляют издалека
      inp.prone = !this.advancing && this.mode !== 'revive' && dist > 45 && (sniperW || (s.weapon.heavy && this.personality < 0.45));
      if (inp.prone) inp.crouch = false;
      if (inp.crouch || inp.prone) { moveX *= 0.3; moveZ *= 0.3; }
      // Пусто в основном стволе — к пистолету
      if (s.weapon.proj && dist < 7 && !t.kind && s.switchT <= 0) inp.swap = true;
      else if (s.elite && s.slot === 1 && dist > 11 && s.switchT <= 0 && s.ammo[s.slots[0]].mag + s.ammo[s.slots[0]].reserve > 0) inp.swap = true;
      else if (s.slot === 0 && s.mag === 0 && (s.reserve === 0 || (dist < 12 && s.reloadT > 0.6)) && s.switchT <= 0) inp.swap = true;
      inp.ads = (dist > 18 || sniperW) && wid !== 'shotgun';
      // Огонь
      const aimErr = Math.abs(angleDiff(s.yaw, wantYaw - this.errYaw)) + Math.abs(s.pitch - (wantPitch - this.errPitch));
      const errMag = Math.hypot(this.errYaw, this.errPitch);
      const tol = Math.max(0.4 * DEG, Math.atan2(0.45, dist) * (s.weapon.auto ? 2.6 : 1.5));
      const steady = errMag < tol;
      const allowed = dist < (flameW ? s.weapon.range - 1.5 : pref * 2.4) && !(this.advancing && dist > 40);
      if (this.reactT <= 0 && steady && allowed && aimErr < tol + errMag + 1.5 * DEG) {
        if (dist < 2.3 && !t.kind) { inp.melee = true; }
        else if (s.weapon.auto) {
          if (this.burstPause > 0) this.burstPause -= dt;
          else {
            inp.fire = true;
            if (s.fireCd <= 0 && s.mag > 0) {
              this.burst++;
              const [b0, b1] = g.diff.burst;
              const maxB = (dist > 45 ? b0 : b1) * (flameW ? 4 : wid === 'belt' ? 2 : 1);
              if (this.burst >= maxB) { this.burst = 0; this.burstPause = rand(0.2, 0.55) * (dist > 45 ? 1.6 : 1); }
            }
          }
        } else {
          if (this.burstPause > 0) this.burstPause -= dt;
          else if (s.fireCd <= 0) {
            inp.fire = true;
            this.burstPause = s.weapon.proj ? rand(0.9, 1.8) : sniperW ? rand(0.5, 1.4) : wid === 'carbine' ? rand(0.3, 0.8) : wid === 'shotgun' ? rand(0.15, 0.5) : rand(0.18, 0.5);
          }
        }
      }
      // Граната
      if (this.nadeCd <= 0 && s.grenades > 0 && dist > 9 && dist < 26 && !t.kind && Math.random() < 0.02) this.throwAt(t.pos, s.nadeType || 'frag');
    } else {
      if (this.heard && g.time - this.heard.t < 3) {
        faceYaw = yawTo(this.heard.x - s.pos.x, this.heard.z - s.pos.z);
        facePitch = 0;
        sprint = false;
      } else if (!next) {
        this.lookT -= dt;
        if (this.lookT <= 0) { this.lookT = rand(1.2, 3); this.lookYaw = s.yaw + rand(-1.2, 1.2); }
        faceYaw = this.lookYaw;
      }
      inp.crouch = !next && this.mode === 'hold' && this.personality > 0.3;
      inp.prone = false;
      if (this.mode === 'revive-near') inp.crouch = true;
      // Бой окончен — обратно к основному оружию
      if (s.slot === 1 && s.switchT <= 0 && s.ammo[s.slots[0]] && (s.ammo[s.slots[0]].mag + s.ammo[s.slots[0]].reserve) > 0 && !this.heard) inp.swap = true;
    }

    // Ракета/ящик/аптечка
    this.useGadgets();

    // Поворот с ограниченной скоростью
    const turn = g.diff.turn * (t ? 1 : 0.7);
    s.yaw += clamp(angleDiff(s.yaw, faceYaw), -turn * dt, turn * dt);
    s.pitch += clamp(facePitch - s.pitch, -turn * 0.6 * dt, turn * 0.6 * dt);
    // На пути вражеский танк — отскочить в сторону
    if (this.dodge) { moveX = this.dodge[0]; moveZ = this.dodge[1]; sprint = !inp.fire; inp.crouch = inp.prone = false; }
    const ml = Math.hypot(moveX, moveZ);
    if (ml > 1) { moveX /= ml; moveZ /= ml; }
    inp.mx = moveX; inp.mz = moveZ;
    inp.sprint = sprint && ml > 0.5;
    if (s.reloadT > 0 && t && Math.random() < 0.01) inp.crouch = true;
  }

  // Куда уходить от машины, которая сейчас переедет; каждый четвёртый её прозевает
  dodgeTank() {
    const s = this.s;
    for (const v of this.g.tanks) {
      if (!v.alive || v.cfg.static || v.team === s.team || Math.abs(v.speed) < 1.5) continue;
      const k = Math.sign(v.speed), dx = s.pos.x - v.pos.x, dz = s.pos.z - v.pos.z;
      const f = (dx * v.forwardX + dz * v.forwardZ) * k, l = dx * v.forwardZ - dz * v.forwardX;
      if (f < -1 || f > v.cfg.radius + 3 + Math.abs(v.speed) * 1.5 || Math.abs(l) > v.cfg.radius + 1.1) continue;
      if (this.dodgeOf !== v) { this.dodgeOf = v; this.dodgeOk = Math.random() < 0.75; this.dodgeS = Math.abs(l) > 0.4 ? Math.sign(l) : Math.random() < 0.5 ? -1 : 1; }
      return this.dodgeOk ? [v.forwardZ * this.dodgeS, -v.forwardX * this.dodgeS] : null;
    }
    this.dodgeOf = null;
    return null;
  }

  think() {
    const s = this.s, g = this.g, w = g.world;
    this.dodge = this.dodgeTank();
    // Цель-враг
    const diff = g.diff;
    let best = null, bestScore = Infinity;
    const ex = s.pos.x, ey = s.eyeY, ez = s.pos.z;
    const fx = -Math.sin(s.yaw), fz = -Math.cos(s.yaw);
    const view = (s.weapon.sniper ? diff.view * 1.5 : s.weapon.id === 'carbine' ? diff.view * 1.2 : diff.view) * (g.viewK ?? 1);
    const cosFov = Math.cos((diff.fov / 2) * DEG);
    let checks = 0;
    const cands = [];
    for (const o of g.soldiers) {
      if (o.team === s.team || o.state !== 'alive' || o.inside) continue;
      const dx = o.pos.x - ex, dz = o.pos.z - ez;
      const d = Math.hypot(dx, dz);
      if (d > view) continue;
      const inFov = (dx * fx + dz * fz) / (d || 1) > cosFov;
      const spotted = o.spottedUntil > g.time && d < view * 0.8;
      const heard = this.heard && this.heard.who === o && g.time - this.heard.t < 2;
      if (!inFov && d > 12 && !spotted && !heard) continue;
      let sc = d;
      if (o === this.target) sc *= 0.6;
      if (o.lastShot > g.time - 1.5) sc *= 0.8;
      if (o.isPlayer) sc *= g.playerAggro;
      // Укрывшихся видно хуже
      if (o.crouchT > 0.5 && d > 40) sc *= 1.4;
      // По парашютисту, пока он высоко, стреляет каждый третий: остальным хватает дел на земле
      if (o.chute > 0 && o.pos.y - s.pos.y > 8) { if (s.id % 3) continue; sc = sc * 1.4 + 15; }
      cands.push([sc, o]);
    }
    // С противотанковым ружьём — в первую очередь по вражеской технике
    if (s.weapon.vehicleDmg && s.slot === 0) {
      for (const v of g.tanks) {
        if (!v.alive || v.team === s.team || !v.driver) continue;
        const d = Math.hypot(v.pos.x - ex, v.pos.z - ez);
        if (d < view * 1.2 && d > 6) cands.push([d * 0.35, v]);
      }
    }
    // По самолёту стреляет каждый третий, и только если на земле нет врага ближе
    if (s.id % 3 === 1 && s.slot === 0 && !s.weapon.proj && !s.weapon.flame && s.weapon.id !== 'shotgun') for (const v of g.aircraft) {
      if (v.team === s.team || !v.alive || !v.flying) continue;
      const d = v.pos.distanceTo(s.pos);
      if (d < Math.min(125, view * 1.2)) cands.push([d * 0.7 + 30, v]);
    }
    cands.sort((a, b) => a[0] - b[0]);
    const smoke = g.combat.clouds.length > 0;
    for (const [sc, o] of cands) {
      if (checks++ > 3) break;
      const ty = o.aimY + 0.1;
      if (w.los(ex, ey, ez, o.pos.x, ty, o.pos.z) && !(smoke && g.combat.smokeBlocks(ex, ey, ez, o.pos.x, ty, o.pos.z))) { best = o; bestScore = sc; break; }
    }
    if (best && best !== this.target) {
      const d = Math.hypot(best.pos.x - ex, best.pos.z - ez);
      const r = diff.reaction;
      this.reactT = rand(r[0], r[1]) * (this.target ? 0.5 : 1);
      const err = diff.aimErr * DEG * rand(0.6, 1.4) * (1 + d / 120);
      const a = Math.random() * TAU;
      this.errYaw = Math.cos(a) * err; this.errPitch = Math.sin(a) * err * 0.6;
      this.burst = 0;
    }
    if (best !== this.target) this.holdT = undefined;
    this.target = best;
    // Боты тоже помечают замеченных врагов для своей стороны
    if (best && best.spottedUntil < g.time && Math.random() < 0.04) { best.spottedUntil = g.time + 5; best.spottedBy = s; }

    // Медик: ищет раненых
    if (s.cls.revive) {
      let rv = null, rd = 32;
      for (const o of g.soldiers) {
        if (o.team !== s.team || o.state !== 'downed' || o.downT < 1.2) continue;
        const d = Math.hypot(o.pos.x - ex, o.pos.z - ez) * (o.isPlayer ? 0.5 : 1);
        if (d < rd) { rd = d; rv = o; }
      }
      const busy = best && Math.hypot(best.pos.x - ex, best.pos.z - ez) < 22 && rd > 9;
      if (rv && !busy) {
        const d = Math.hypot(rv.pos.x - ex, rv.pos.z - ez);
        if (d < 1.8) {
          this.mode = 'revive-near';
          this.path = null;
          this.reviveT += 0.25;
          if (this.reviveT > 1.2) { g.combat.revive(rv, s); this.reviveT = 0; this.mode = 'move'; this.objT = 0; }
          return;
        }
        this.mode = 'revive';
        this.reviveT = 0;
        if (!this.goal || this.goalRef !== rv || !this.path) this.setGoal(rv.pos.x, rv.pos.z, rv);
        return;
      }
    }
    if (this.mode === 'revive' || this.mode === 'revive-near') { this.mode = 'move'; this.objT = 0; this.reviveT = 0; }

    // Назначенная машина: дойти и сесть
    const tank = this.wantTank;
    if (tank && (!tank.alive || tank.driver || (s.elite && tank.cfg.mount))) this.wantTank = null;
    else if (tank && !best) {
      const d = Math.hypot(tank.pos.x - ex, tank.pos.z - ez);
      if (d < tank.cfg.radius + 2.2) { tank.enter(s); this.path = null; return; }
      if (this.goalRef !== tank || !this.goal || Math.hypot(this.goal[0] - tank.pos.x, this.goal[1] - tank.pos.z) > 4) this.setGoal(tank.pos.x, tank.pos.z, tank);
      return;
    }

    // Особый набор неподалёку: забрать, если его давно никто не берёт
    if (this.wantKit) {
      const k = this.wantKit, d = Math.hypot(k.x - ex, k.z - ez);
      if (!k.ready || s.elite || d > 45) { this.wantKit = null; this.objT = 0; }
      else if (d < 1.9) { g.kits.take(s, k); this.wantKit = null; this.objT = 0; }
      else if (!best) { if (this.goalRef !== k) this.setGoal(k.x, k.z, k); return; }
    } else if (!best && g.kits && !s.elite && !s.squad && Math.random() < 0.3) {
      const k = g.kits.forBot(s);
      if (k) { this.wantKit = k; this.setGoal(k.x, k.z, k); return; }
    }

    // Цель-флаг
    if (this.objT <= 0 || !this.goal) {
      this.objT = rand(6, 14);
      this.pickObjective();
    }
  }
  pickObjective() {
    const s = this.s, g = this.g;
    const flags = g.activeFlags;
    if (!flags.length) {
      // Схватка: идём к центру событий
      const p = g.hotspot(s.team);
      this.setGoal(p[0] + rand(-25, 25), p[1] + rand(-25, 25), null);
      this.mode = 'move';
      return;
    }
    let target = g.assault ? g.assault.rally(s) : null;
    if (!target && s.squad && g.player && g.player.state === 'alive' && g.playerObjective) target = g.playerObjective;
    if (!target) {
      let best = -Infinity;
      for (const f of flags) {
        const d = Math.hypot(f.x - s.pos.x, f.z - s.pos.z);
        let v = 0;
        if (f.owner !== s.team) v = 1.3 - d / 220 + (f.owner === -1 ? 0.25 : 0);
        else if (f.contested) v = 1.5 - d / 260;
        else v = 0.15 - d / 400;
        v -= (g.assigned(s.team, f) || 0) * 0.07;
        v += Math.random() * 0.35;
        if (v > best) { best = v; target = f; }
      }
    }
    if (!target) return;
    this.flag = target;
    this.mode = target.owner === s.team && !target.contested ? 'hold' : 'move';
    const r = target.r * 0.75;
    const [x, z] = g.world.randomFreePoint(target.x, target.z, r);
    this.setGoal(x, z, target);
  }
  setGoal(x, z, ref) {
    const s = this.s;
    this.goal = [x, z];
    this.goalRef = ref;
    this.path = this.g.world.findPath(s.pos.x, s.pos.z, x, z, false);
    this.pi = 1;
    if (!this.path) this.path = [[s.pos.x, s.pos.z], [x, z]];
  }
  jitterGoal(gl) { return [gl[0] + rand(-6, 6), gl[1] + rand(-6, 6)]; }
  followPath() {
    const s = this.s, p = this.path;
    if (!p) {
      if (this.goal) this.setGoal(this.goal[0], this.goal[1], this.goalRef);
      return null;
    }
    if (this.goalRef && this.goalRef.pos && this.mode === 'revive') {
      const gx = this.goalRef.pos.x, gz = this.goalRef.pos.z;
      const end = p[p.length - 1];
      if (Math.hypot(end[0] - gx, end[1] - gz) > 4) { this.setGoal(gx, gz, this.goalRef); return null; }
    }
    while (this.pi < p.length) {
      const [x, z] = p[this.pi];
      const dx = x - s.pos.x, dz = z - s.pos.z;
      const d = Math.hypot(dx, dz);
      const last = this.pi === p.length - 1;
      if (d < (last ? 1.0 : 1.4)) { this.pi++; continue; }
      return [dx / d, dz / d];
    }
    return null;
  }
  throwAt(tp, type) {
    const s = this.s;
    const dx = tp.x - s.pos.x, dz = tp.z - s.pos.z, dy = tp.y - s.pos.y;
    const d = Math.hypot(dx, dz);
    const v = GRENADE[type].speed, gr = 13;
    // Угол броска для дистанции d (с поправкой на высоту)
    const k = (gr * (d + rand(-2, 2))) / (v * v);
    let ang = 0.5 * Math.asin(clamp(k, -1, 1)) + Math.atan2(dy, d) * 0.5;
    s.yaw = yawTo(dx, dz) + rand(-0.06, 0.06);
    s.pitch = ang - 10 * DEG;
    if (type === 'at') s.input.gadget = true;
    else { s.input.grenade = true; this.nadeCd = rand(10, 20); }
  }
  useGadgets() {
    const s = this.s, g = this.g;
    if (this.gadgetCd > 0 || s.gadgets <= 0) return;
    const id = s.cls.gadget;
    if (id === 'at') {
      // ПТ-граната по вражескому танку
      for (const v of g.tanks) {
        if (!v || !v.alive || v.team === s.team || v.team < 0) continue;
        const d = Math.hypot(v.pos.x - s.pos.x, v.pos.z - s.pos.z);
        if (d < 22 && d > 5 && g.world.los(s.pos.x, s.eyeY, s.pos.z, v.pos.x, v.pos.y + 1.4, v.pos.z)) {
          this.throwAt({ x: v.pos.x, y: v.pos.y + 1, z: v.pos.z }, 'at');
          this.gadgetCd = rand(3, 5);
          return;
        }
      }
    } else if (id === 'medkit') {
      if (s.hp < 55 || (this.target && Math.random() < 0.05)) { s.input.gadget = true; this.gadgetCd = rand(25, 40); }
    } else if (id === 'ammo') {
      if (this.target || s.reserve < s.weapon.mag * 2) { s.input.gadget = true; this.gadgetCd = rand(25, 45); }
    } else if (id === 'flare') {
      if (this.flag && this.flag.owner !== s.team) {
        const d = Math.hypot(this.flag.x - s.pos.x, this.flag.z - s.pos.z);
        if (d < 80 && d > 25) {
          s.yaw = yawTo(this.flag.x - s.pos.x, this.flag.z - s.pos.z);
          s.pitch = 0.45;
          s.input.gadget = true;
          this.gadgetCd = rand(25, 40);
        }
      }
    }
  }

  // ---------- Танкист ----------
  driveTank(dt) {
    const s = this.s, g = this.g, tank = s.vehicle, w = g.world;
    const ti = tank.input;
    this.thinkT -= dt;
    if (this.thinkT <= 0) {
      this.thinkT = 0.35;
      // Ищем цели
      let best = null, bd = 110 * (g.viewK ?? 1);
      for (const o of g.soldiers) {
        if (o.team === s.team || o.state !== 'alive') continue;
        // Броневик с одним пулемётом не лезет на бронетехнику; до самолёта танку не достать
        if ((o.inside && !tank.cfg.shell) || (o.vehicle && o.vehicle.cfg.air)) continue;
        const tp = o.crew ? o.vehicle.pos : o.pos;
        const d = Math.hypot(tp.x - tank.pos.x, tp.z - tank.pos.z);
        if (d > bd) continue;
        if (!w.los(tank.pos.x, tank.pos.y + 2.4, tank.pos.z, tp.x, tp.y + 1.2, tp.z)) continue;
        bd = d; best = o;
      }
      this.target = best;
      if (this.objT <= 0 || !this.goal) {
        this.objT = rand(15, 25);
        let tf = null, bv = -Infinity;
        for (const f of g.activeFlags) {
          const d = Math.hypot(f.x - tank.pos.x, f.z - tank.pos.z);
          const v = (f.owner !== s.team ? 1 : f.contested ? 0.8 : -1) - d / 300 + Math.random() * 0.3;
          if (v > bv) { bv = v; tf = f; }
        }
        const gp = tf ? w.randomFreePoint(tf.x, tf.z, tf.r + 8, true) : g.hotspot(s.team);
        this.goal = gp;
        this.path = w.findPath(tank.pos.x, tank.pos.z, gp[0], gp[1], true) || [[tank.pos.x, tank.pos.z], gp];
        this.pi = 1;
      }
    }
    this.objT -= dt;
    // Рядом никого, а броня побита — экипаж останавливается и чинит машину
    if (tank.hp < tank.maxHp * (ti.fix ? 0.85 : 0.5) && !this.target && g.time - tank.hitAt > 4) { ti.fix = true; ti.throttle = 0; ti.steer = 0; ti.fire = false; ti.mg = false; return; }
    ti.fix = false;
    // Движение
    let thr = 0, steer = 0;
    if (this.path && this.pi < this.path.length) {
      const [x, z] = this.path[this.pi];
      const dx = x - tank.pos.x, dz = z - tank.pos.z, d = Math.hypot(dx, dz);
      if (d < 3.5) this.pi++;
      else {
        const want = yawTo(dx, dz);
        const da = angleDiff(tank.yaw, want);
        steer = clamp(-da * 2, -1, 1);
        thr = Math.abs(da) > 1 ? 0.15 : this.target && Math.hypot(this.target.pos.x - tank.pos.x, this.target.pos.z - tank.pos.z) < 45 ? 0.35 : 1;
      }
    }
    // Застревание: сдать назад
    const moved = Math.hypot(tank.pos.x - this.lastX, tank.pos.z - this.lastZ);
    this.lastX = tank.pos.x; this.lastZ = tank.pos.z;
    if (thr > 0.3 && moved < 0.4 * dt) this.stuckT += dt; else this.stuckT = Math.max(0, this.stuckT - dt);
    if (this.stuckT > 1.5) { this.reverseT = 1.6; this.stuckT = 0; }
    if (this.reverseT > 0) { this.reverseT -= dt; thr = -1; steer = 0.8; if (this.reverseT <= 0) this.objT = 0; }
    // Игрок своей стороны подошёл пешком — танк ждёт, чтобы он мог сесть (E)
    const pl = g.player;
    if (pl && pl.team === s.team && pl.state === 'alive' && !pl.vehicle && Math.hypot(pl.pos.x - tank.pos.x, pl.pos.z - tank.pos.z) < 10) { thr = 0; steer = 0; }
    ti.throttle = thr; ti.steer = steer;
    // Наводка и огонь
    ti.fire = false; ti.mg = false;
    const t = this.target;
    // Новая цель — экипажу нужно время навестись; из пулемёта бьют очередями, а не сплошным потоком
    if (t && t !== this.gunOn) { this.gunOn = t; this.errYaw = clamp(this.errYaw + rand(-0.09, 0.09), -0.12, 0.12); }
    this.mgT = (this.mgT || 0) - dt;
    if (this.mgT <= 0) { this.mgOn = !this.mgOn; this.mgT = this.mgOn ? rand(0.7, 1.6) : rand(0.6, 1.4); }
    if (t && t.state === 'alive') {
      const tp = t.crew ? t.vehicle.pos : t.pos;
      const m = tank.muzzle(this._mz || (this._mz = tank.pos.clone()));
      const dx = tp.x - m.x, dz = tp.z - m.z, dy = tp.y + 1 - m.y;
      const dh = Math.hypot(dx, dz);
      // Поправка на падение снаряда
      const drop = 0.5 * 9.8 * (dh / 150) ** 2;
      ti.aimYaw = yawTo(dx, dz) + this.errYaw;
      ti.aimPitch = Math.atan2(dy + drop, dh);
      this.errYaw *= Math.exp(-dt / 1.2);
      const err = Math.abs(angleDiff(tank.turretYaw, ti.aimYaw));
      if (err < 0.06) {
        // По пехоте экипаж бережёт снаряды и чаще бьёт из пулемёта
        ti.fire = !!tank.cfg.shell && tank.reload <= 0 && (t.crew || (dh > 12 && g.time > (this.shellAt || 0)));
        if (ti.fire && !t.crew) this.shellAt = g.time + rand(5, 11);
        ti.mg = this.mgOn && dh < (tank.cfg.shell ? 65 : 85) && !t.inside;
      }
    } else {
      ti.aimYaw = tank.yaw;
      ti.aimPitch = 0;
      this.errYaw = rand(-0.08, 0.08);
    }
    // Вылезти, если танк едва жив
    if (tank.hp < 150 && Math.random() < dt * 0.3) { tank.exit(); this.wantTank = null; this.path = null; this.goal = null; }
  }

  // ---------- Всадник ----------
  // Скачет к флагу, по дороге рубит и топчет тех, до кого можно доскакать напрямую; у цели спешивается
  rideHorse(dt) {
    const s = this.s, g = this.g, h = s.mount, inp = s.input, hi = h.input;
    if (this.rideOn !== h) { this.rideOn = h; this.rideT = 0; this.passT = 0; this.backT = 0; this.stuckT = 0; this.goal = null; this.target = null; this.runOk = false; this.wantTank = null; }
    inp.fire = false; inp.ads = false;
    if (g.combat.clouds.length && g.combat.gasAt(s.pos.x, s.pos.y + 1, s.pos.z)) { s.gasT += dt; this.maskHold = 2.5; }
    else { this.maskHold -= dt; if (this.maskHold <= 0) s.gasT = 0; }
    inp.mask = this.maskHold > 0 && s.gasT > this.maskReact;
    this.rideT += dt; this.objT -= dt; this.thinkT -= dt; this.passT -= dt; this.backT -= dt;
    if (this.thinkT <= 0) {
      this.thinkT = 0.25 + Math.random() * 0.1;
      if (this.rideThink(h)) return;
    }
    const t = this.target && this.target.state === 'alive' ? this.target : null;
    const dx = t ? t.pos.x - h.pos.x : 0, dz = t ? t.pos.z - h.pos.z : 0, d = t ? Math.hypot(dx, dz) || 1 : 999;
    let mx = 0, mz = 0, gallop = false;
    if (this.passT > 0) { mx = h.forwardX; mz = h.forwardZ; gallop = true; } // проскочил мимо — разбежаться и развернуться
    else if (t && this.runOk) {
      // Держим врага чуть правее коня, под саблей
      mx = dx + (dz / d) * 0.6; mz = dz - (dx / d) * 0.6; gallop = d > 4;
      if (d < 2.4) this.passT = rand(0.9, 1.6);
    } else if (this.path && this.goal) {
      while (this.pi < this.path.length && Math.hypot(this.path[this.pi][0] - h.pos.x, this.path[this.pi][1] - h.pos.z) < 3.2) this.pi++;
      if (this.pi < this.path.length) {
        mx = this.path[this.pi][0] - h.pos.x; mz = this.path[this.pi][1] - h.pos.z;
        gallop = Math.hypot(this.goal[0] - h.pos.x, this.goal[1] - h.pos.z) > 14;
      } else this.objT = Math.min(this.objT, 1);
    }
    const ml = Math.hypot(mx, mz);
    hi.mag = ml > 0 ? 1 : 0; hi.mx = ml > 0 ? mx / ml : 0; hi.mz = ml > 0 ? mz / ml : 0;
    hi.sprint = gallop; hi.back = this.backT > 0;
    const moved = Math.hypot(h.pos.x - this.lastX, h.pos.z - this.lastZ);
    this.lastX = h.pos.x; this.lastZ = h.pos.z;
    if (hi.mag && moved < 0.7 * dt) this.stuckT += dt; else this.stuckT = Math.max(0, this.stuckT - dt * 0.7);
    if (this.stuckT > 1.1 && this.backT < -1.5) { this.backT = 0.8; this.runOk = false; }
    // Прицел: на скаку рука гуляет сильнее
    let faceYaw = h.yaw, facePitch = 0;
    if (t) {
      const conv = Math.exp(-dt / g.diff.converge), fl = g.diff.floor * DEG * (1.8 + Math.abs(h.speed) * 0.2);
      this.wanderT -= dt;
      if (!(this.wanderT > 0)) { this.wanderT = rand(0.25, 0.6); this.wy = rand(-1, 1) * fl; this.wp = rand(-1, 1) * fl * 0.7; }
      this.errYaw = this.wy + (this.errYaw - this.wy) * conv;
      this.errPitch = this.wp + (this.errPitch - this.wp) * conv;
      faceYaw = yawTo(dx, dz) + this.errYaw; facePitch = Math.atan2(t.aimY - s.eyeY, d) + this.errPitch;
      this.reactT -= dt; this.burstPause -= dt;
      const off = Math.abs(angleDiff(s.yaw, faceYaw));
      if (d < 3.2) { if (off < 1.3 && s.meleeCd <= 0) inp.melee = true; }
      else if (this.reactT <= 0 && this.burstPause <= 0 && d < Math.min(60, (PREF_RANGE[s.weapon.id] || 40) * 1.6) && off < 0.05 && Math.hypot(this.errYaw, this.errPitch) < Math.atan2(1.1, d) && s.fireCd <= 0 && s.mag > 0) {
        inp.fire = true;
        if (!s.weapon.auto) this.burstPause = rand(0.5, 1.3);
        else if (++this.burst > 6) { this.burst = 0; this.burstPause = rand(0.4, 0.9); }
      }
      if (s.slot === 0 && s.mag === 0 && s.reserve === 0 && s.switchT <= 0) inp.swap = true;
    }
    const turn = g.diff.turn * 0.9;
    s.yaw += clamp(angleDiff(s.yaw, faceYaw), -turn * dt, turn * dt);
    s.pitch += clamp(facePitch - s.pitch, -turn * 0.6 * dt, turn * 0.6 * dt);
  }
  rideThink(h) {
    const s = this.s, g = this.g, w = g.world, view = 80 * (g.viewK ?? 1), cands = [];
    for (const o of g.soldiers) {
      if (o.team === s.team || o.state !== 'alive' || o.inside) continue;
      const d = Math.hypot(o.pos.x - h.pos.x, o.pos.z - h.pos.z);
      if (d < view) cands.push([d * (o === this.target ? 0.65 : 1) * (o.prone ? 1.5 : 1), o]);
    }
    cands.sort((a, b) => a[0] - b[0]);
    let best = null;
    for (let i = 0; i < Math.min(4, cands.length) && !best; i++) {
      const o = cands[i][1];
      if (w.los(s.pos.x, s.eyeY, s.pos.z, o.pos.x, o.aimY + 0.1, o.pos.z)) best = o;
    }
    if (best !== this.target) {
      const e = g.diff.aimErr * DEG * 1.5;
      this.target = best; this.reactT = rand(0.3, 0.7); this.burst = 0;
      this.errYaw = rand(-e, e); this.errPitch = rand(-e, e) * 0.6;
    }
    // Можно ли доскакать до врага напрямую: ни стен, ни домов на пути
    let td = 99;
    this.runOk = false;
    if (best) {
      const dx = best.pos.x - h.pos.x, dz = best.pos.z - h.pos.z;
      td = Math.hypot(dx, dz);
      this.runOk = td < 36 && h.hp > 40 && Math.abs(best.pos.y - h.pos.y) < 2.8;
      for (let k = 2; k < td && this.runOk; k += 2) if (!w.navFree(h.pos.x + (dx / td) * k, h.pos.z + (dz / td) * k, true)) this.runOk = false;
    }
    if (!this.goal || this.objT <= 0) {
      this.objT = rand(18, 28);
      let tf = g.assault ? g.assault.rally(s) : null, bv = -Infinity;
      if (!tf) for (const f of g.activeFlags) {
        const v = (f.owner !== s.team ? 1 : f.contested ? 0.9 : -0.6) - Math.hypot(f.x - h.pos.x, f.z - h.pos.z) / 350 - (g.assigned(s.team, f) || 0) * 0.05 + Math.random() * 0.5;
        if (v > bv) { bv = v; tf = f; }
      }
      this.flag = tf;
      const hs = tf ? null : g.hotspot(s.team);
      this.goal = tf ? w.randomFreePoint(tf.x, tf.z, tf.r * 0.8, true) : w.randomFreePoint(hs[0], hs[1], 10, true);
      this.path = w.findPath(h.pos.x, h.pos.z, this.goal[0], this.goal[1], true) || [[h.pos.x, h.pos.z], this.goal];
      this.pi = 1;
    }
    const f = this.flag, there = f && f.active && Math.hypot(f.x - h.pos.x, f.z - h.pos.z) < f.r * 0.85 && (f.owner !== s.team || f.contested);
    if (!((there && (td > 22 || this.rideT > 50)) || (h.hp < 45 && td > 8) || this.stuckT > 3)) return false;
    h.exit();
    this.wantTank = null; this.path = null; this.goal = null; this.objT = 0; this.stuckT = 0; this.rideOn = null;
    return true;
  }

  // ---------- Расчёт стационарного орудия ----------
  manGun(dt) {
    const s = this.s, g = this.g, gun = s.vehicle, w = g.world, ti = gun.input, cfg = gun.cfg;
    this.thinkT -= dt;
    if (this.thinkT <= 0) {
      this.thinkT = 0.3;
      const range = (cfg.shell ? 150 : 115) * (g.viewK ?? 1);
      const ox = gun.pos.x, oy = gun.pos.y + 1.3, oz = gun.pos.z;
      let best = null, bs = Infinity, close = false;
      for (const o of g.soldiers) {
        if (o.team === s.team || o.state !== 'alive') continue;
        const armor = o.inside;
        if ((armor && !cfg.shell) || (o.vehicle && o.vehicle.cfg.air) || cfg.aa) { if (cfg.aa && Math.hypot(o.pos.x - ox, o.pos.z - oz) < 7 && !o.crew) close = true; continue; }
        const tp = o.crew ? o.vehicle.pos : o.pos;
        const d = Math.hypot(tp.x - ox, tp.z - oz);
        if (!o.crew && d < 7) close = true;
        if (d > range) continue;
        // Пушка — прежде всего по технике
        const sc = d * (armor ? 0.4 : 1) * (o === this.target ? 0.7 : 1);
        if (sc >= bs || !w.los(ox, oy, oz, tp.x, tp.y + (o.crew ? 1.4 : 1), tp.z)) continue;
        bs = sc; best = o;
      }
      // Зенитка и пулемёт — по самолётам и дирижаблю. Пулемётчик отвлекается на них, только когда рядом нет пехоты
      if (cfg.aa || (!cfg.shell && !best)) {
        const R = (cfg.aa ? 230 : 135) * (g.viewK ?? 1);
        for (const v of g.vehicles) {
          if (!v.alive || v.crashing || v.team === s.team || !(v.kind === 'airship' || (v.kind === 'plane' && v.flying))) continue;
          const d = v.pos.distanceTo(gun.pos);
          if (d > R + (v.kind === 'airship' ? 40 : 0) || d * 0.8 >= bs || !w.los(ox, oy + 0.4, oz, v.pos.x, v.pos.y, v.pos.z)) continue;
          bs = d * 0.8; best = v;
        }
      }
      if (best !== this.target) { this.errYaw = rand(-0.09, 0.09); this.reactT = rand(0.35, 0.8); }
      this.target = best;
      this.idleT = best ? 0 : (this.idleT || 0) + 0.3;
      // Враг вплотную, ранен или стрелять давно не в кого — бросаем орудие и воюем пешком
      if (close || s.hp < 35 || this.idleT > 18) {
        gun.exit();
        this.wantTank = null; this.path = null; this.goal = null; this.idleT = 0; this.objT = 0; this.target = null;
        return;
      }
    }
    ti.throttle = 0; ti.steer = 0; ti.fire = false; ti.mg = false;
    this.reactT -= dt;
    const t = this.target;
    if (t && (t.kind === 'plane' || t.kind === 'airship')) {
      if (!t.alive || t.crashing || (t.kind === 'plane' && !t.flying)) return;
      // Упреждение: пока снаряд летит, самолёт уходит вперёд
      const m = gun.muzzle(this._mz || (this._mz = gun.pos.clone())), D = t.pos.distanceTo(m), lead = cfg.aa ? D / cfg.shell.speed : 0, v = t.vel;
      const dx = t.pos.x + (v ? v.x * lead : 0) - m.x, dy = t.pos.y + (v ? v.y * lead : 0) - m.y, dz = t.pos.z + (v ? v.z * lead : 0) - m.z, dh = Math.hypot(dx, dz);
      this.wanderT -= dt;
      if (!(this.wanderT > 0)) { this.wanderT = rand(0.3, 0.8); this.wy = rand(-1, 1) * g.diff.aimErr * DEG * 0.75; this.wp = rand(-1, 1) * g.diff.aimErr * DEG * 0.6; }
      ti.aimYaw = yawTo(dx, dz) + this.wy; ti.aimPitch = Math.atan2(dy, dh) + this.wp;
      const pt = clamp(ti.aimPitch - gun.pitch, cfg.pmin ?? -0.15, cfg.pmax ?? 0.4);
      if (this.reactT > 0 || Math.abs(angleDiff(gun.turretYaw, ti.aimYaw)) > 0.07 || Math.abs(gun.gunPitch - pt) > 0.07 || ti.aimPitch - gun.pitch > (cfg.pmax ?? 0.4) + 0.03) return;
      this.burstT = (this.burstT ?? rand(0.6, 1.4)) - dt;
      if (this.burstT > 0) ti.fire = true; else if (this.burstT < -rand(0.5, 1)) this.burstT = rand(0.8, 1.8);
      return;
    }
    if (!t || t.state !== 'alive') return;
    // По технике и по чужому орудию пушка бьёт в корпус, по пехоте и расчёту пулемёт — в бойца
    const hull = t.inside || (t.crew && cfg.shell);
    const tp = hull ? t.vehicle.pos : t.pos;
    const m = gun.muzzle(this._mz || (this._mz = gun.pos.clone()));
    const dx = tp.x - m.x, dz = tp.z - m.z, dh = Math.hypot(dx, dz);
    const drop = cfg.shell ? 0.5 * 9.8 * (dh / 150) ** 2 : 0;
    ti.aimYaw = yawTo(dx, dz) + this.errYaw;
    // Снаряд по пехоте кладём под ноги — достанет осколками
    ti.aimPitch = Math.atan2((hull ? tp.y + 1.1 : cfg.shell ? t.pos.y + 0.2 : t.aimY) - m.y + drop, dh);
    this.errYaw *= Math.exp(-dt / 1.2);
    if (this.reactT > 0 || Math.abs(angleDiff(gun.turretYaw, ti.aimYaw)) > 0.06) return;
    if (cfg.shell) {
      ti.fire = gun.reload <= 0 && (hull || (dh > 14 && g.time > (this.shellAt || 0)));
      if (ti.fire && !hull) this.shellAt = g.time + rand(4, 9);
    }
    else {
      // Пулемёт бьёт очередями
      this.burstT = (this.burstT ?? rand(0.6, 1.4)) - dt;
      if (this.burstT > 0) ti.fire = true;
      else if (this.burstT < -rand(0.35, 0.8)) this.burstT = rand(0.6, 1.5);
    }
  }
}
