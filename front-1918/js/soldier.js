// Солдат (общий для игрока и ботов): движение, стойки (стоя/присев/лёжа), основное и личное оружие, урон.
// Внешний вид — в figure.js, позы и отрисовка — в troops.js
import * as THREE from './three.module.min.js';
import { clamp, lerp, DEG, TAU, dirFromYawPitch } from './util.js';
import { TEAMS, WEAPONS, CLASS_BY_ID, SIGHTS, ELITES, GADGETS, STANCE, BIPOD, sightZoom, SIDEARMS } from './config.js';
import { PLAY } from './world.js';
import { GUN } from './models.js';

const GRAV = 15;
const _push = {};
const _tmp = new THREE.Vector3();

export class Soldier {
  constructor(game, team, id, name, isPlayer = false) {
    this.game = game;
    this.team = team;
    this.id = id;
    this.name = name;
    this.isPlayer = isPlayer;
    this.bot = null;
    this.squad = false;
    this.pos = new THREE.Vector3();
    this.vel = new THREE.Vector3();
    this.yaw = 0; this.pitch = 0;
    this.state = 'dead';
    this.hp = 100;
    this.onGround = true;
    this.crouchT = 0; this.proneT = 0; this.adsT = 0; this.sprinting = false;
    this.walkPhase = Math.random() * TAU;
    this.lieT = 0;
    this.respawnT = 0; this.downT = 0;
    this.stats = { kills: 0, deaths: 0, score: 0, revives: 0, caps: 0, assists: 0, heads: 0, veh: 0, streak: 0, best: 0 };
    this.input = { mx: 0, mz: 0, sprint: false, crouch: false, prone: false, jump: false, fire: false, ads: false, reload: false, grenade: false, gadget: false, melee: false, swap: false, hold: false, mask: false };
    this.ammo = {};
    this.sights = {};
    this.slot = 0;
    this.setClass('assault');
    this.vehicle = null;
    this.spottedUntil = 0;
    this.damageLog = new Map();
    this.lastDamage = -99; this.lastShot = -99; this.lastAttacker = null;
    this.stepAcc = 0;
    this.recoilP = 0; this.recoilY = 0;
    this.switchT = 0;
    this.burnT = 0; this.sabreT = 0; this.chute = 0;
    this.diveT = 0; this.slideT = 0; this.runK = 0; this.gadT = 0;
  }
  // wid — выбранное основное оружие класса (если не задано — первое из списка)
  setClass(id, wid) {
    this.cls = CLASS_BY_ID[id];
    this.elite = null;
    this.slots = [this.cls.weapons.includes(wid) ? wid : this.cls.weapon, this.pickSide()];
    this.slot = 0;
  }
  // Личное оружие: у игрока — выбранное на экране высадки, у бота — из того, что выдают его стороне
  pickSide() {
    const T = TEAMS[this.team], my = this.game.save.side;
    if (this.isPlayer) return SIDEARMS.includes(my) ? my : T.sidearm;
    return T.sidearms[Math.floor(Math.random() * T.sidearms.length)];
  }
  // Особый набор с площадки: своё оружие, запас здоровья и броня — до гибели
  becomeElite(kit) {
    this.baseWeapon = this.slots[0];
    this.elite = kit;
    this.hp = kit.hp;
    this.slots[0] = kit.weapon;
    const w = WEAPONS[kit.weapon];
    this.ammo[w.id] = { mag: w.mag, reserve: w.reserve };
    this.grenades = kit.grenades; this.nadeType = 'frag';
    this.slot = 0; this.switchT = 0.6; this.reloadT = 0; this.adsT = 0; this.bloom = 0; this.burnT = 0;
  }
  get maxHp() { return this.elite ? this.elite.hp : 100; }
  // Спрятан в броне (танк, броневик): не виден и недосягаем. Расчёт орудия и всадник — снаружи
  get inside() { return !!this.vehicle && !this.vehicle.cfg.static && !this.vehicle.cfg.mount; }
  // Управляет машиной или орудием (на коне боец остаётся обычным бойцом: стреляет из своего оружия)
  get crew() { return this.vehicle && !this.vehicle.cfg.mount ? this.vehicle : null; }
  get mount() { return this.vehicle && this.vehicle.cfg.mount ? this.vehicle : null; }
  get weapon() { return WEAPONS[this.slots[this.slot]]; }
  get other() { return WEAPONS[this.slots[1 - this.slot]]; }
  get mag() { return this.ammo[this.weapon.id]?.mag ?? 0; }
  set mag(v) { (this.ammo[this.weapon.id] ||= { mag: 0, reserve: 0 }).mag = v; }
  get reserve() { return this.ammo[this.weapon.id]?.reserve ?? 0; }
  set reserve(v) { (this.ammo[this.weapon.id] ||= { mag: 0, reserve: 0 }).reserve = v; }
  get sight() { const w = this.weapon; return SIGHTS[this.sights[w.id]] && w.sights.includes(this.sights[w.id]) ? SIGHTS[this.sights[w.id]] : SIGHTS[w.sights[0]]; }
  get zoom() { return sightZoom(this.weapon, this.sight.id); }
  get scoped() { return this.sight.optic && this.adsT > 0.85; }
  get alive() { return this.state === 'alive'; }
  get prone() { return this.proneT > 0.5; }
  get eyeY() {
    if (this.state === 'downed') return this.pos.y + 0.35;
    if (this.mount) return this.pos.y + 1.7;
    return this.pos.y + lerp(lerp(1.6, 1.12, this.crouchT), 0.42, this.proneT);
  }
  get moving() { return this.vel.x * this.vel.x + this.vel.z * this.vel.z > 0.5; }

  spawn(x, z, yaw) {
    const w = this.game.world;
    this.pos.set(x, w.groundAt(x, z, w.height(x, z) + 1), z);
    this.vel.set(0, 0, 0);
    this.yaw = yaw; this.pitch = 0;
    this.fallYaw = undefined; this.knock = false;
    this.state = 'alive';
    if (this.elite) { this.slots[0] = this.baseWeapon; this.elite = null; }
    this.hp = 100;
    this.burnT = 0; this.sabreT = 0; this.chute = 0;
    this.lieT = 0; this.crouchT = 0; this.proneT = 0; this.adsT = 0;
    this.slot = 0;
    // Боты берут разное оружие своего класса и разные гранаты
    if (this.bot) {
      const ws = this.cls.weapons;
      this.slots[1] = this.pickSide();
      this.slots[0] = Math.random() < 0.55 ? ws[0] : ws[Math.floor(Math.random() * ws.length)];
      const r = Math.random();
      this.nadeType = r < 0.72 ? 'frag' : r < 0.9 ? 'gas' : 'smoke';
    } else this.nadeType = this.game.save.nade || 'frag';
    this.maskT = 0; this.gasT = 0;
    for (const [i, wid] of this.slots.entries()) {
      const wp = WEAPONS[wid];
      this.ammo[wid] = { mag: wp.mag, reserve: wp.reserve * (this.bot && i === 0 ? 2 : 1) };
    }
    this.grenades = this.cls.grenades;
    this.gadgets = this.cls.gadgetCount;
    this.fireCd = 0; this.reloadT = 0; this.bloom = 0; this.switchT = 0;
    this.throwT = 0; this.meleeT = 0; this.meleeCd = 0; this.chargeT = 0; this.gadgetCd = 0;
    this.diveT = 0; this.slideT = 0; this.runK = 0; this.gadT = 0;
    this.invuln = 2.0;
    this.damageLog.clear();
    this.lastDamage = -99;
    this.lastAttacker = null;
    this.spawnTime = this.game.time;
    this.looted = false;
    this.recoilP = 0; this.recoilY = 0;
    for (const k in this.input) this.input[k] = typeof this.input[k] === 'boolean' ? false : 0;
    if (this.bot) this.bot.onSpawn();
  }

  // Капсула тела и голова для попаданий
  hitShape(out) {
    const p = this.pos;
    const bx = Math.sin(this.yaw), bz = Math.cos(this.yaw);
    if (this.state === 'downed' || this.state === 'dead') {
      out.ax = p.x + bx * 0.25; out.ay = p.y + 0.2; out.az = p.z + bz * 0.25;
      out.bx = p.x + bx * 1.3; out.by = p.y + 0.25; out.bz = p.z + bz * 1.3;
      out.r = 0.26;
      out.hx = p.x + bx * 1.62; out.hy = p.y + 0.22; out.hz = p.z + bz * 1.62; out.hr = 0.17;
      return out;
    }
    if (this.proneT > 0.5) {
      // Лёжа: голова у точки взгляда, тело тянется назад
      out.ax = p.x + bx * 0.3; out.ay = p.y + 0.22; out.az = p.z + bz * 0.3;
      out.bx = p.x + bx * 1.45; out.by = p.y + 0.2; out.bz = p.z + bz * 1.45;
      out.r = 0.24;
      out.hx = p.x - bx * 0.02; out.hy = p.y + 0.3; out.hz = p.z - bz * 0.02; out.hr = 0.16;
      return out;
    }
    const h = this.mount;
    if (h) {
      // В седле: корпус над конём, на скаку подан вперёд
      const l = 0.06 + Math.min(0.2, Math.abs(h.speed) * 0.016), fx = h.forwardX * l, fz = h.forwardZ * l;
      out.ax = p.x; out.ay = p.y + 0.9; out.az = p.z;
      out.bx = p.x + fx * 0.6; out.by = p.y + 1.42; out.bz = p.z + fz * 0.6;
      out.r = 0.27;
      out.hx = p.x + fx; out.hy = p.y + 1.7; out.hz = p.z + fz; out.hr = 0.17;
      return out;
    }
    const c = this.crouchT;
    out.ax = p.x; out.ay = p.y + 0.28; out.az = p.z;
    out.bx = p.x; out.by = p.y + lerp(1.3, 0.88, c); out.bz = p.z;
    out.r = 0.27;
    out.hx = p.x; out.hy = p.y + lerp(1.64, 1.17, c); out.hz = p.z; out.hr = 0.17;
    return out;
  }
  // Высота точки, в которую целятся по этому солдату
  get aimY() { return this.pos.y + (this.proneT > 0.5 ? 0.28 : this.crouchT > 0.5 ? 0.95 : 1.3); }

  update(dt) {
    const g = this.game;
    if (this.state === 'dead') { this.lieT = Math.min(1, this.lieT + dt * 2.2); this.bodyPhysics(dt); return; }
    if (this.vehicle) { if (this.vehicle.cfg.mount) this.ride(dt); return; }
    if (this.state === 'downed') {
      this.lieT = Math.min(1, this.lieT + dt * 2.2);
      this.proneT = Math.max(0, this.proneT - dt * 3);
      this.downT -= dt;
      this.bodyPhysics(dt);
      if (this.downT <= 0) g.combat.finishOff(this, null);
      return;
    }
    const w = g.world, inp = this.input;
    this.timers(dt);
    if (this.state !== 'alive') return;
    const wpn = this.weapon;

    // Стойка и прицеливание. Прицел прерывает бег, бег поднимает с земли
    const reloading = this.reloadT > 0;
    let mag = Math.min(1, Math.hypot(inp.mx, inp.mz));
    const charging = this.chargeT > 0;
    const wantProne = inp.prone && !charging && this.onGround && !(this.elite && this.elite.noProne);
    let sprint = (inp.sprint || charging) && mag > 0.4 && !inp.fire && !inp.ads && !(inp.crouch && !charging) && this.throwT <= 0 && this.proneT < 0.2 && !wantProne;
    const crouch = inp.crouch && !sprint && !wantProne;
    // С разбега на землю: бросок вперёд лёжа или короткий подкат на корточках — скорость гаснет не сразу
    if (this.sprinting && !charging && this.onGround && this.diveT <= 0 && this.slideT <= 0) {
      if (wantProne) { this.diveT = 0.55; this.dive(true); } else if (crouch) { this.slideT = 0.5; this.dive(false); }
    }
    if (this.diveT > 0) this.diveT -= dt;
    if (this.slideT > 0) this.slideT -= dt;
    this.crouchT = clamp(this.crouchT + (crouch ? 6 : -6) * dt, 0, 1);
    this.proneT = clamp(this.proneT + (wantProne ? (this.diveT > 0 ? 3.6 : 1.8) : -2.4) * dt, 0, 1);
    this.aim(dt, charging);
    this.sprinting = sprint;
    // Сбитое бегом дыхание: ещё полсекунды после остановки ствол гуляет
    this.runK = sprint ? Math.min(1, this.runK + dt * 5) : Math.max(0, this.runK - dt * 2.2);

    // Скорость
    let speed = 4.3 * this.cls.speed * wpn.speedMul;
    if (sprint) speed = 6.7 * this.cls.speed;
    if (charging) { speed = 7.8; this.chargeT -= dt; }
    if (this.elite) speed *= this.elite.speed;
    speed *= lerp(1, 0.5, this.crouchT);
    speed *= lerp(1, 0.27, this.proneT);
    speed *= lerp(1, 0.55, this.adsT);
    if (this.chute <= 0 && w.inWire(this.pos.x, this.pos.z)) speed *= this.proneT > 0.5 ? 0.8 : 0.42;
    let mx = inp.mx, mz = inp.mz;
    if (charging) { mx = -Math.sin(this.yaw); mz = -Math.cos(this.yaw); mag = 1; }
    const tvx = mx * speed, tvz = mz * speed;
    const acc = this.onGround ? (this.diveT > 0 ? 2.6 : this.slideT > 0 ? 3 : 12) : 2.5;
    const k = Math.min(1, acc * dt);
    this.vel.x += (tvx - this.vel.x) * k;
    this.vel.z += (tvz - this.vel.z) * k;

    if (inp.jump && this.onGround && this.crouchT < 0.5 && this.proneT < 0.3) {
      this.vel.y = 5.3;
      this.onGround = false;
    }
    inp.jump = false;

    // Перемещение и столкновения
    const p = this.pos;
    const ox = p.x, oz = p.z;
    p.x += this.vel.x * dt;
    p.z += this.vel.z * dt;
    const head = p.y + lerp(lerp(1.75, 1.25, this.crouchT), 0.55, this.proneT);
    w.pushCircle(p, 0.38, p.y, head, _push);
    if (_push.hits) w.pushCircle(p, 0.38, p.y, head, _push);
    // Автоперелаз через низкие стенки
    if (_push.block && this.onGround && mag > 0.5 && this.proneT < 0.3) {
      const dh = _push.block.top - p.y;
      if (dh > 0 && dh < 1.35) {
        this.vel.y = Math.sqrt(2 * GRAV * (dh + 0.3));
        this.onGround = false;
      }
    }
    if (this.chute > 0) {
      // Под куполом сносит к полю боя, если прыгнули за его краем
      if (Math.abs(p.x) > PLAY - 4) p.x -= Math.sign(p.x) * 11 * dt;
      if (Math.abs(p.z) > PLAY - 4) p.z -= Math.sign(p.z) * 11 * dt;
    } else { p.x = clamp(p.x, -PLAY, PLAY); p.z = clamp(p.z, -PLAY, PLAY); }
    this.applyGravity(dt);
    if (this.onGround && this.diveT <= 0 && this.slideT <= 0) {
      const moved = Math.hypot(p.x - ox, p.z - oz);
      this.walkPhase += moved * (sprint ? 1.9 : this.proneT > 0.5 ? 4.5 : 2.4);
      if (moved > 0.001) {
        this.stepAcc += moved;
        if (this.stepAcc > (sprint ? 1.7 : 1.3)) {
          this.stepAcc = 0;
          const soft = this.crouchT > 0.5 || this.proneT > 0.5 ? 0.5 : 1;
          if (this.isPlayer && !this.bot) g.audio.step(0, 0, 0, true, soft);
          else g.audio.step(p.x, p.y, p.z, false);
        }
      }
    }

    this.handleWeapon(dt, sprint, charging);
    if (charging) g.combat.chargeCheck(this);
  }
  // Верхом: конём управляет cavalry.js, а боец в седле целится, стреляет, перезаряжается и рубит саблей
  ride(dt) {
    this.crouchT = 0; this.proneT = 0; this.sprinting = false; this.chargeT = 0; this.onGround = true;
    this.timers(dt);
    if (this.state !== 'alive') return;
    this.aim(dt, false);
    this.handleWeapon(dt, false, false);
  }
  timers(dt) {
    const inp = this.input;
    this.invuln -= dt;
    this.fireCd -= dt; this.meleeCd -= dt; this.gadgetCd -= dt;
    if (this.throwT > 0) this.throwT -= dt;
    if (this.meleeT > 0) this.meleeT -= dt;
    if (this.switchT > 0) this.switchT -= dt;
    if (this.sabreT > 0) this.sabreT -= dt;
    // Аптечки и ящики с патронами пополняются сами
    const refill = GADGETS[this.cls.gadget].refill;
    if (refill && this.gadgets < this.cls.gadgetCount) { this.gadT += dt; if (this.gadT >= refill) { this.gadT = 0; this.gadgets++; } } else this.gadT = 0;
    if (inp.swap) { inp.swap = false; this.switchWeapon(); }
    this.bloom = Math.max(0, this.bloom - this.weapon.recover * dt);
    // Горит одежда: урон, пока пламя не погаснет
    if (this.burnT > 0) {
      this.burnT -= dt;
      this.burnTick = (this.burnTick || 0) - dt;
      if (Math.random() < dt * 14) this.game.effects.fire(this.pos.x, this.pos.y + 0.8 + Math.random() * 0.6, this.pos.z, 0.5);
      if (this.burnTick <= 0) { this.burnTick = 0.5; this.game.combat.damage(this, 5, this.burnBy, 'flame', false, 0, 0, false); }
    }
  }
  aim(dt, charging) {
    const inp = this.input, wpn = this.weapon;
    const adsTime = wpn.adsTime + (this.sight.optic ? 0.08 + this.zoom * 0.008 : 0);
    // Противогаз: надевается и снимается за полсекунды; в нём нельзя целиться через прицел
    this.maskT = clamp(this.maskT + (inp.mask ? 1 : -1) * dt / 0.55, 0, 1);
    const adsWant = inp.ads && this.reloadT <= 0 && this.throwT <= 0 && this.meleeT <= 0 && this.switchT <= 0 && !charging && this.maskT < 0.5;
    this.adsT = clamp(this.adsT + (adsWant ? 1 : -1.6) * dt / adsTime, 0, 1);
  }
  handleWeapon(dt, sprint, charging) {
    const g = this.game, inp = this.input, wpn = this.weapon, reloading = this.reloadT > 0;
    // Восстановление здоровья
    if (g.time - this.lastDamage > 6 && this.hp < this.maxHp) this.hp = Math.min(this.maxHp, this.hp + (this.elite ? 5 : 7) * dt);

    // Оружие
    if (reloading) {
      // Ружьё заряжается по одному патрону; выстрел прерывает зарядку
      if (wpn.shellReload && inp.fire && this.mag > 0) this.reloadT = 0;
      else {
        this.reloadT -= dt;
        if (this.reloadT <= 0) {
          if (wpn.shellReload) {
            this.mag++; this.reserve--;
            if (this.mag < wpn.mag && this.reserve > 0) { this.reloadT = wpn.reload; if (this.isPlayer) g.audio.reload(0.3); }
            else this.reloadT = 0;
          } else {
            const need = wpn.mag - this.mag, take = Math.min(need, this.reserve);
            this.mag += take; this.reserve -= take;
            this.reloadT = 0;
          }
        }
      }
    }
    if (inp.reload) { inp.reload = false; this.startReload(); }
    if (this.mag === 0 && this.reserve > 0 && this.reloadT <= 0 && this.fireCd <= 0 && this.switchT <= 0) this.startReload();
    if (inp.fire && this.reloadT <= 0 && this.fireCd <= 0 && this.throwT <= 0 && this.meleeT <= 0 && this.switchT <= 0 && this.diveT < 0.2 && !charging) {
      if (this.mag > 0) {
        g.combat.fireWeapon(this);
        this.mag--;
        this.fireCd = 60 / wpn.rpm;
        this.bloom = Math.min(wpn.bloomMax, this.bloom + wpn.bloom * (0.35 + 0.65 * this.recoilMul));
        this.lastShot = g.time;
        this.spottedUntil = Math.max(this.spottedUntil, g.time + 2.2);
        if (wpn.cycle && this.isPlayer) g.audio.bolt();
      } else if (this.isPlayer && this.fireCd <= 0) {
        g.audio.empty();
        this.fireCd = 0.3;
        // Пусто и нечем перезарядить — сразу к другому стволу
        if (this.reserve <= 0 && this.other && (this.ammo[this.other.id]?.mag || this.ammo[this.other.id]?.reserve)) this.switchWeapon();
      }
    }
    if (inp.grenade) {
      inp.grenade = false;
      if (this.grenades > 0 && this.throwT <= 0 && !charging) {
        this.grenades--;
        this.throwT = 0.65;
        this.reloadT = 0;
        g.combat.throwProjectile(this, this.nadeType || 'frag');
      }
    }
    if (inp.gadget) {
      inp.gadget = false;
      this.useGadget();
    }
    if (inp.melee) {
      inp.melee = false;
      if (this.vehicle) {
        if (this.meleeCd <= 0) { this.meleeT = 0.45; this.meleeCd = 0.75; this.sabreT = 0.7; g.combat.sabre(this); }
      } else if (this.meleeCd <= 0 && this.proneT < 0.3) {
        if (sprint && !charging) { this.chargeT = 1.5; this.meleeCd = 2.2; g.audio.charge(this.pos.x, this.pos.y + 1, this.pos.z, this.isPlayer); }
        else if (!charging) { this.meleeT = 0.35; this.meleeCd = 0.9; g.combat.melee(this, false); }
      }
    }
  }
  switchWeapon() {
    if (this.switchT > 0 || this.throwT > 0 || this.chargeT > 0) return false;
    this.slot = 1 - this.slot;
    this.switchT = this.weapon.side ? 0.4 : 0.55;
    this.reloadT = 0;
    this.adsT = 0;
    this.bloom = 0;
    this.fireCd = Math.max(this.fireCd, 0);
    if (this.isPlayer) this.game.audio.reload(0.3);
    return true;
  }
  // Тело без сознания: летит и скользит по инерции, падает, упирается в стены и тормозит о землю
  bodyPhysics(dt) {
    const w = this.game.world, p = this.pos, v = this.vel;
    const moving = Math.abs(v.x) + Math.abs(v.z) > 0.03;
    if (moving) {
      p.x += v.x * dt; p.z += v.z * dt;
      w.pushCircle(p, 0.3, p.y, p.y + 0.7, _push);
      p.x = clamp(p.x, -PLAY, PLAY); p.z = clamp(p.z, -PLAY, PLAY);
      const fr = Math.exp(-dt * (this.onGround ? 5.5 : 0.25));
      v.x *= fr; v.z *= fr;
    } else { v.x = 0; v.z = 0; }
    if (moving || v.y !== 0 || !this.onGround) this.applyGravity(dt);
  }
  applyGravity(dt) {
    const w = this.game.world, p = this.pos;
    this.vel.y -= GRAV * dt;
    // Парашют раскрывается за полсекунды и держит спуск около 5 м/с
    if (this.chute > 0) {
      this.chute = Math.min(1, this.chute + dt * 1.5);
      const v = lerp(-20, -5.2, this.chute);
      if (this.vel.y < v) this.vel.y += (v - this.vel.y) * Math.min(1, dt * 7);
    }
    let ny = p.y + this.vel.y * dt;
    const ground = w.groundAt(p.x, p.z, p.y);
    if (ny <= ground) {
      if (!this.onGround && this.vel.y < -11 && this.state === 'alive') {
        this.game.combat.damage(this, (-this.vel.y - 11) * 9, null, 'fall', false, 0, 0, false);
      }
      ny = ground; this.vel.y = 0; this.onGround = true; this.chute = 0;
    } else if (this.onGround && this.vel.y <= 0 && ny - ground < 0.5) {
      ny = ground; this.vel.y = 0;
    } else this.onGround = false;
    p.y = ny;
  }
  startReload() {
    const wpn = this.weapon;
    if (this.reloadT > 0 || this.mag >= wpn.mag || this.reserve <= 0 || this.switchT > 0) return;
    this.reloadT = wpn.shellReload ? wpn.reload * 1.3 : wpn.reload * (this.mag === 0 ? 1.15 : 1);
    this.adsT = Math.min(this.adsT, 0.3);
    if (this.isPlayer) this.game.audio.reload(this.reloadT);
  }
  useGadget() {
    const g = this.game;
    if (this.gadgets <= 0 || this.gadgetCd > 0 || this.throwT > 0) return false;
    const id = this.cls.gadget;
    if (id === 'at') { g.combat.throwProjectile(this, 'at'); this.throwT = 0.7; }
    else if (id === 'flare') { g.combat.throwProjectile(this, 'flare'); this.throwT = 0.5; }
    else if (id === 'medkit' || id === 'ammo') { g.combat.placeDeployable(this, id); this.throwT = 0.5; }
    this.gadgets--;
    this.gadgetCd = 1.2;
    return true;
  }
  // Бросок на землю с разбега
  dive(prone) {
    const g = this.game, own = this.isPlayer && !this.bot, l = Math.hypot(this.vel.x, this.vel.z) || 1, v = prone ? 7.6 : 7.2;
    this.vel.x *= v / l; this.vel.z *= v / l;
    this.adsT = 0;
    g.audio.dive(this.pos.x, this.pos.y, this.pos.z, own);
    for (let i = 0; i < 3; i++) g.effects.dust(this.pos.x + this.vel.x * 0.06 * i, this.pos.y + 0.12, this.pos.z + this.vel.z * 0.06 * i, 0.45);
    if (own) g.shake(prone ? 0.3 : 0.15);
  }
  // Кучность зависит от стойки: лёжа — лучше всего, с колена — хорошо, стоя — средне, на бегу — плохо
  get stance() { return this.proneT > 0.5 ? (BIPOD.has(this.weapon.id) && !this.moving ? 'rest' : 'prone') : this.crouchT > 0.5 ? 'crouch' : 'stand'; }
  stanceMul(k) {
    const low = this.proneT > 0 && BIPOD.has(this.weapon.id) && !this.moving ? STANCE.rest : STANCE.prone;
    return lerp(lerp(1, STANCE.crouch[k], this.crouchT), low[k], this.proneT);
  }
  // Во сколько раз отдача больше или меньше обычной
  get recoilMul() {
    let k = this.stanceMul('recoil') * lerp(1, 0.84, this.adsT);
    if (this.runK > 0) k *= lerp(1, STANCE.run.recoil, this.runK); else if (this.moving) k *= STANCE.walk.recoil;
    if (!this.onGround) k *= STANCE.air.recoil;
    return k;
  }
  // Текущий разброс в радианах
  spread() {
    const w = this.weapon, v = Math.min(1, Math.hypot(this.vel.x, this.vel.z) / 4.3);
    let s = lerp(w.hip, w.ads, this.adsT) + this.bloom;
    // Шаг сбивает прицел тем сильнее, чем быстрее идёшь; бег — ещё сильнее
    if (!this.mount) s += w.moveAdd * v * lerp(1, 0.55, this.adsT);
    s *= this.stanceMul('spread');
    if (this.runK > 0) s = s * lerp(1, STANCE.run.spread, this.runK) + STANCE.run.add * this.runK * lerp(1, 0.6, this.adsT);
    if (!this.onGround) s = s * STANCE.air.spread + STANCE.air.add;
    if (this.mount) s *= 1.15 + Math.abs(this.mount.speed) * 0.045;
    if (this.bot) s *= this.game.diff.spreadMul;
    return s * DEG;
  }
  aimDir(out) { return dirFromYawPitch(this.yaw, this.pitch, out); }
  // Точка дула в мире для трассеров и вспышек: если бойца только что рисовали — там, где нарисован ствол, иначе по прицельной линии
  muzzle(out) {
    const g = GUN[this.weapon.id], r = this.rig;
    if (r && r.hold && this.state === 'alive' && Math.abs(this.game.time - r.t) < 0.12) return out.set(g.muzzle[0], g.muzzle[1], g.muzzle[2]).applyQuaternion(r.gq).add(r.gp);
    const f = dirFromYawPitch(this.yaw, this.pitch, _tmp), L = 0.34 - g.muzzle[2];
    return out.set(this.pos.x + f.x * L + Math.cos(this.yaw) * 0.1, this.eyeY - 0.07 + f.y * L, this.pos.z + f.z * L - Math.sin(this.yaw) * 0.1);
  }
}
