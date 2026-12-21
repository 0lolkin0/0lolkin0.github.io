// Кавалерия: кони у штабов. Конь сам держит курс, скачет через канавы, проволоку и низкие стенки и сбивает врагов с ног;
// всадник остаётся обычным бойцом — видит, стреляет, перезаряжается и рубит саблей
import * as THREE from './three.module.min.js';
import { GeoBuilder, clamp, lerp, angleDiff, yawTo, rand, TAU, smoothstep, rayCapsule, lowDetail } from './util.js';
import { TEAMS, SCORE } from './config.js';
import { capsule, profile } from './models.js';
import { dualCount, markRange } from './lod.js';
import { PLAY } from './world.js';

const GRAV = 15, FORE = 0.62; // FORE — на сколько от середины коня стоят круги столкновений (грудь и круп)
const _push = {}, _c = { x: 0, z: 0 };

export const HORSE = {
  mount: true, name: 'Конь', short: 'КОНЬ', use: 'Сесть верхом', inside: 'Вы верхом', hp: 200, radius: 0.75, hitY: 1.1, mass: 0.5, respawn: 35,
  walk: 1.7, trot: 7.2, gallop: 12.5, acc: 6, brake: 10, trample: 115,
};

export class Horse {
  constructor(game, team, spawn, coat) {
    this.game = game;
    this.home = team;
    this.team = team;
    this.spawnPt = spawn;
    this.coat = coat;
    this.kind = 'horse';
    this.type = 'horse';
    this.cfg = HORSE;
    this.maxHp = HORSE.hp;
    this.pos = new THREE.Vector3();
    this.input = { mx: 0, mz: 0, mag: 0, sprint: false, back: false, jump: false };
    this.driver = null;
    this.respawn();
  }
  respawn() {
    const s = this.spawnPt;
    this.pos.set(s.x, this.game.world.height(s.x, s.z), s.z);
    this.yaw = s.yaw; this.speed = 0; this.vy = 0; this.turnV = 0;
    this.pitch = 0; this.roll = 0; this.phase = Math.random() * TAU; this.bob = 0; this.nod = 0; this.beat = 0;
    this.onGround = true; this.airT = 0;
    this.hp = this.maxHp; this.alive = true; this.deadT = 0; this.respawnT = 0;
    this.team = this.home;
    this.freeT = 0; this.graze = 0; this.spookT = 0; this.lastHit = -99;
    this.spottedUntil = 0; this.lastDriverExit = -99;
    this.used = false;
  }
  get state() { return this.alive ? 'alive' : 'dead'; }
  get aimY() { return this.pos.y + HORSE.hitY; }
  get moving() { return Math.abs(this.speed) > 0.5; }
  get forwardX() { return -Math.sin(this.yaw); }
  get forwardZ() { return -Math.cos(this.yaw); }
  get turretYaw() { return this.yaw; }
  setEmitter() {}
  muzzle(out) { return out.set(this.pos.x, this.pos.y + 1.6, this.pos.z); }
  // Пуля в коня: крупный зверь держит несколько попаданий
  bulletDmg(w) { return !w ? 15 : w.vehicleDmg ? 150 : ((w.dmg[0] + w.dmg[1]) / 2) * 0.62; }

  takeOver(s) { return this.driver === s || this.enter(s); }
  enter(s) {
    if (!this.alive || this.driver || s.elite || s.state !== 'alive') return false;
    this.driver = s;
    s.vehicle = this;
    this.team = s.team;
    this.used = true;
    this.freeT = 0; this.spookT = 0;
    s.adsT = 0; s.crouchT = 0; s.proneT = 0; s.sprinting = false; s.chargeT = 0;
    this.input.mag = 0; this.input.sprint = false; this.input.back = false; this.input.jump = false;
    this.seat(s);
    return true;
  }
  // Место в седле: точка на 60 см выше земли поворачивается вместе с конём, от неё отсчитываются таз, глаза и попадания
  seat(s) {
    const back = 0.6 * Math.sin(this.pitch);
    s.pos.set(this.pos.x + Math.sin(this.yaw) * back, this.pos.y + this.bob + 0.6 * Math.cos(this.pitch), this.pos.z + Math.cos(this.yaw) * back);
    s.vel.set(this.forwardX * this.speed, this.vy, this.forwardZ * this.speed);
  }
  exit() {
    const s = this.driver;
    if (!s) return;
    this.driver = null;
    s.vehicle = null;
    this.lastDriverExit = this.game.time;
    this.freeT = 0;
    this.input.mag = 0; this.input.sprint = false; this.input.back = false;
    if (s.state !== 'alive') { s.onGround = false; return; } // убит в седле — падает на скаку
    const w = this.game.world, rx = Math.cos(this.yaw), rz = -Math.sin(this.yaw);
    for (const [side, back] of [[-1.1, 0], [1.1, 0], [-1, 1.4], [1, 1.4], [0, 1.9]]) {
      const x = this.pos.x + rx * side - this.forwardX * back, z = this.pos.z + rz * side - this.forwardZ * back;
      if (w.blockedAt(x, z, this.pos.y, 0.35)) continue;
      s.pos.set(x, w.groundAt(x, z, this.pos.y + 1), z);
      break;
    }
    s.vel.set(this.forwardX * this.speed * 0.4, 0, this.forwardZ * this.speed * 0.4);
    s.onGround = true;
  }

  update(dt) {
    const g = this.game, w = g.world, p = this.pos, inp = this.input, s = this.driver;
    if (!this.alive) {
      this.deadT += dt;
      this.speed *= Math.exp(-dt * 3.5);
      p.x += this.forwardX * this.speed * dt; p.z += this.forwardZ * this.speed * dt;
      this.fallTo(dt);
      this.respawnT -= dt;
      if (this.respawnT <= 0) this.respawn();
      return;
    }
    if (!s) this.loose(dt);
    // Куда и как быстро
    let tgt = 0, turn = 0;
    const top = inp.sprint ? HORSE.gallop : HORSE.trot * clamp(inp.mag, 0.3, 1);
    if (inp.back) tgt = this.speed > 0.6 ? 0 : -HORSE.walk;
    else if (inp.mag > 0.12) {
      const da = angleDiff(this.yaw, yawTo(inp.mx, inp.mz)), ad = Math.abs(da);
      // Перед крутым поворотом конь придерживает шаг
      tgt = top * (ad < 0.7 ? 1 : ad < 1.7 ? 0.62 : 0.24);
      const rate = lerp(3.4, 1.6, clamp(this.speed / HORSE.gallop, 0, 1));
      turn = clamp(da * 5, -rate, rate);
    }
    this.turnV += (turn - this.turnV) * Math.min(1, dt * 8);
    if (this.onGround) this.yaw += this.turnV * dt;
    if (w.inWire(p.x, p.z) && this.airT <= 0) {
      tgt *= 0.3;
      if (this.speed > 3) this.speed *= Math.exp(-dt * 5);
      if (this.speed > 0.4) this.damage(16 * dt, null);
      if (!this.alive) return;
    }
    if (this.onGround) this.speed += clamp(tgt - this.speed, -HORSE.brake * dt, HORSE.acc * dt);
    const fx = this.forwardX, fz = this.forwardZ;
    // Прыжок: по кнопке, перед канавой, проволокой и низкой стенкой — сам
    if (this.onGround) {
      let vy = 0;
      if (inp.jump && this.speed > -0.5) vy = 5.4;
      else if (this.speed > 4) {
        const L = 0.9 + this.speed * 0.17;
        const ax = p.x + fx * (FORE + L), az = p.z + fz * (FORE + L);
        if (this.speed > 6 && p.y - w.height(ax, az) > 0.75) vy = 3.6;
        else if (this.speed > 6 && w.inWire(ax, az)) vy = 4.8;
        else {
          _c.x = ax; _c.z = az;
          w.pushCircle(_c, 0.4, p.y, p.y + 1.6, _push);
          const dh = _push.block ? _push.block.top - p.y : 0;
          if (dh > 0.4 && dh < 1.35) vy = Math.sqrt(2 * GRAV * (dh + 0.25));
        }
      }
      if (vy) { this.vy = vy; this.onGround = false; this.airT = 0.01; }
    }
    inp.jump = false;
    p.x += fx * this.speed * dt; p.z += fz * this.speed * dt;
    this.collide(dt);
    p.x = clamp(p.x, -PLAY + 1, PLAY - 1); p.z = clamp(p.z, -PLAY + 1, PLAY - 1);
    this.fallTo(dt);
    // Наклон по рельефу, в прыжке — вслед за дугой; в повороте конь ложится внутрь
    let tp;
    if (this.onGround) {
      const hf = w.groundAt(p.x + fx * 0.75, p.z + fz * 0.75, p.y + 0.2), hb = w.groundAt(p.x - fx * 0.75, p.z - fz * 0.75, p.y + 0.2);
      tp = clamp(Math.atan2(hf - hb, 1.5), -0.5, 0.5);
    } else tp = clamp(this.vy * 0.065, -0.34, 0.34);
    this.pitch += (tp - this.pitch) * Math.min(1, dt * 9);
    this.roll += (clamp(this.turnV * this.speed * 0.013, -0.22, 0.22) - this.roll) * Math.min(1, dt * 6);
    this.gait(dt);
    if (s) this.trample(s);
  }
  // Без всадника: постоять, пощипать траву, испугавшись — отбежать, а брошенный вдали — вернуться к штабу
  loose(dt) {
    const g = this.game, inp = this.input;
    this.freeT += dt;
    this.spookT -= dt;
    inp.back = false; inp.jump = false; inp.sprint = false;
    inp.mag = this.spookT > 0 ? 1 : 0;
    if (this.spookT > 0) { inp.mx = this.fleeX; inp.mz = this.fleeZ; }
    this.graze = clamp(this.graze + (this.freeT > 5 && this.speed < 0.2 && g.time - this.lastHit > 8 ? dt : -dt * 3) * 0.7, 0, 1);
    if (this.freeT > 6 && this.team !== this.home && this.used) this.team = -1;
    if (this.freeT > 40 && this.used) {
      const c = g.camera.position, far = (x, z) => (c.x - x) ** 2 + (c.z - z) ** 2 > 35 * 35;
      if (Math.hypot(this.pos.x - this.spawnPt.x, this.pos.z - this.spawnPt.z) > 12 && far(this.pos.x, this.pos.z)) this.respawn();
    }
  }
  collide(dt) {
    const w = this.game.world, p = this.pos;
    let blocked = false;
    for (const k of [FORE, -FORE]) {
      const cx = p.x + this.forwardX * k, cz = p.z + this.forwardZ * k;
      _c.x = cx; _c.z = cz;
      w.pushCircle(_c, 0.5, p.y + 0.12, p.y + 2.1, _push);
      if (!_push.hits) continue;
      w.pushCircle(_c, 0.5, p.y + 0.12, p.y + 2.1, _push);
      const mx = _c.x - cx, mz = _c.z - cz;
      p.x += mx; p.z += mz;
      // Упёрся грудью: чем прямее удар, тем сильнее гасит скорость
      if (k > 0 && (mx * this.forwardX + mz * this.forwardZ) < -0.4 * Math.hypot(mx, mz)) blocked = true;
    }
    if (blocked) this.speed *= Math.pow(0.004, dt);
    // Танки и броневики коню не сдвинуть; на полном ходу они его давят
    for (const t of this.game.tanks) {
      const dx = p.x - t.pos.x, dz = p.z - t.pos.z, rr = t.cfg.radius + 0.75, d2 = dx * dx + dz * dz;
      if (d2 >= rr * rr || d2 < 1e-6 || Math.abs(p.y - t.pos.y) > 2.5) continue;
      const d = Math.sqrt(d2);
      p.x = t.pos.x + (dx / d) * rr; p.z = t.pos.z + (dz / d) * rr;
      if (this.speed > 4) this.speed *= Math.pow(0.02, dt);
      if (t.alive && Math.abs(t.speed) > 2.5 && t.team !== this.team && t.team >= 0) this.damage(260 * dt, t.driver);
    }
  }
  fallTo(dt) {
    const p = this.pos, ground = this.game.world.groundAt(p.x, p.z, p.y);
    if (!this.onGround) this.airT += dt;
    this.vy -= GRAV * dt;
    let ny = p.y + this.vy * dt;
    if (ny <= ground) {
      if (!this.onGround) {
        if (this.alive && this.vy < -3) { this.game.effects.dust(p.x, ground + 0.2, p.z); this.sound(1.5); }
        if (this.vy < -13 && this.alive) this.damage((-this.vy - 13) * 14, null);
      }
      // Подъём из окопа и на кочку — плавно, а не рывком
      ny = ground - p.y > 0.06 ? p.y + (ground - p.y) * Math.min(1, dt * 16) : ground;
      this.vy = 0; this.onGround = true; this.airT = 0;
    } else if (this.onGround && this.vy <= 0 && ny - ground < 0.55) {
      ny = Math.max(ground, p.y - Math.max(4, Math.abs(this.speed)) * 1.1 * dt); this.vy = 0;
    } else this.onGround = false;
    p.y = ny;
  }
  // Аллюр: фаза ног идёт за пройденным путём, поэтому копыта не скользят
  gait(dt) {
    const v = Math.abs(this.speed);
    if (this.onGround) this.phase += (Math.sign(this.speed) * v * dt * TAU) / (1.55 + v * 0.33);
    const gal = smoothstep(7.4, 9.6, v), trot = smoothstep(2.2, 3.4, v) * (1 - gal);
    const ph = this.phase;
    const bob = this.onGround ? gal * Math.sin(ph + 0.6) * 0.075 + trot * Math.abs(Math.sin(ph)) * 0.05 : 0;
    this.bob += (bob - this.bob) * Math.min(1, dt * 18);
    this.nod += (gal * Math.sin(ph - 0.7) * 0.13 + (1 - gal) * Math.min(1, v / 2) * Math.sin(ph * 2) * 0.035 - this.nod) * Math.min(1, dt * 14);
    // Стук копыт и пыль
    const n = gal > 0.5 ? 3 : trot > 0.5 ? 2 : 4, b = Math.floor((ph / TAU) * n);
    if (b !== this.beat) {
      this.beat = b;
      if (this.onGround && v > 0.8) {
        this.sound(gal > 0.5 ? 1 : 0.6);
        if (v > 5) {
          const c = this.game.camera.position;
          if ((c.x - this.pos.x) ** 2 + (c.z - this.pos.z) ** 2 < 60 * 60) this.game.effects.dust(this.pos.x - this.forwardX * 0.7 + rand(-0.3, 0.3), this.pos.y + 0.15, this.pos.z - this.forwardZ * 0.7 + rand(-0.3, 0.3));
        }
      }
    }
  }
  sound(k) {
    const own = !!this.driver && this.driver.isPlayer && !this.driver.bot;
    this.game.audio.hoof(this.pos.x, this.pos.y, this.pos.z, own, k);
  }
  // На скаку конь сбивает врага грудью
  trample(rider) {
    if (this.speed < 5) return;
    const g = this.game, x = this.pos.x + this.forwardX * 0.95, z = this.pos.z + this.forwardZ * 0.95;
    for (const o of g.soldiers) {
      if (o.team === rider.team || o.state !== 'alive' || o.vehicle || (o.tramT || 0) > g.time) continue;
      const dx = o.pos.x - x, dz = o.pos.z - z;
      if (dx * dx + dz * dz > 1.15 || Math.abs(o.pos.y - this.pos.y) > 1.7) continue;
      o.tramT = g.time + 1;
      g.combat.damage(o, HORSE.trample * clamp(this.speed / 9, 0.6, 1.1), rider, 'horse', false, this.forwardX * 3 + dx, this.forwardZ * 3 + dz, false);
      g.audio.step(o.pos.x, o.pos.y, o.pos.z, false, 3);
      this.speed *= 0.86;
      if (rider.isPlayer) g.shake(0.35);
    }
  }
  // Пешие не проходят сквозь коня
  pushOut(pos) {
    for (const k of [FORE, -FORE]) {
      const cx = this.pos.x + this.forwardX * k, cz = this.pos.z + this.forwardZ * k;
      const dx = pos.x - cx, dz = pos.z - cz, d2 = dx * dx + dz * dz;
      if (d2 > 0.62 || d2 < 1e-6 || Math.abs(pos.y - this.pos.y) > 1.8) continue;
      const d = Math.sqrt(d2);
      pos.x = cx + (dx / d) * 0.787; pos.z = cz + (dz / d) * 0.787;
    }
  }
  // Попадание: туловище, шея с головой и ноги
  rayHit(ox, oy, oz, dx, dy, dz, maxT) {
    const p = this.pos, fx = this.forwardX, fz = this.forwardZ;
    const lx = p.x - ox, ly = p.y + 1.1 - oy, lz = p.z - oz, tc = lx * dx + ly * dy + lz * dz;
    if (tc < -2 || tc > maxT + 2 || lx * lx + ly * ly + lz * lz - tc * tc > 4) return -1;
    let best = -1;
    const cap = (a, ay, b, by, r) => {
      const t = rayCapsule(ox, oy, oz, dx, dy, dz, p.x + fx * a, p.y + ay, p.z + fz * a, p.x + fx * b, p.y + by, p.z + fz * b, r);
      if (t >= 0 && t <= maxT && (best < 0 || t < best)) best = t;
    };
    cap(-0.6, 1.17, 0.6, 1.17, 0.31);
    cap(0.8, 1.38, 1.35, 1.72, 0.16);
    cap(0.52, 0.12, 0.52, 0.8, 0.17);
    cap(-0.62, 0.12, -0.58, 0.8, 0.17);
    return best;
  }
  damage(amount, attacker) {
    if (!this.alive || amount <= 0) return;
    const g = this.game, s = this.driver;
    amount = Math.min(amount, this.hp);
    this.hp -= amount;
    this.lastHit = g.time;
    if (attacker && attacker.isPlayer && attacker.team !== this.team) g.hud.hitMarker(false, this.hp <= 0, false);
    if (s && s.bot) s.bot.onDamaged(attacker);
    if (s && s.isPlayer && attacker) g.onPlayerHurt(0, attacker, 0, 0);
    if (!s && attacker) {
      // Конь без всадника шарахается прочь от стрельбы
      const dx = this.pos.x - attacker.pos.x, dz = this.pos.z - attacker.pos.z, d = Math.hypot(dx, dz) || 1;
      this.fleeX = dx / d; this.fleeZ = dz / d; this.spookT = 2.6; this.used = true;
    }
    if (this.hp <= 0) this.die(attacker);
  }
  die(attacker) {
    const g = this.game, s = this.driver, p = this.pos;
    this.alive = false;
    this.hp = 0; this.deadT = 0;
    this.respawnT = HORSE.respawn;
    this.side = Math.random() < 0.5 ? -1 : 1;
    g.effects.blood(p.x, p.y + 1.2, p.z, 0, 0.6, 0);
    g.audio.step(p.x, p.y, p.z, false, 4);
    if (attacker && s && attacker.team !== s.team) g.addScore(attacker, SCORE.horse, 'Конь убит');
    if (!s) return;
    this.exit();
    if (s.state !== 'alive') return;
    // Всадник вылетает из седла вперёд
    s.vel.set(this.forwardX * this.speed * 0.7, 2.2, this.forwardZ * this.speed * 0.7);
    s.onGround = false;
    if (Math.abs(this.speed) > 5) g.combat.damage(s, 14, attacker && attacker.team !== s.team ? attacker : null, 'fall', false, 0, 0, false);
    if (s.isPlayer) { g.hud.announce('Коня убили', false); g.shake(0.5); }
  }
}

// ---------- Модель ----------
// Тело, протянутое вдоль кривой в плоскости YZ. sec: [y, z, полуширина, полувысота вверх, полувысота вниз, цвет?]
// Сечения сглаживаются, поэтому круп, холка и шея переходят друг в друга без изломов. x0 — сдвиг вбок,
// arc — [от, до] в радианах от верха: часть окружности (потник, подпруга); grow — насколько отступить наружу
const cat = (a, b, c, d, t) => 0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t * t * t);
const _col = new THREE.Color();
function loft(b, sec, seg, color, { sub = 3, x0 = 0, arc = null, grow = 0, jitter = 0.03, from = 0, to = 1 } = {}) {
  if (GeoBuilder.low) { sub = 1; seg = Math.max(5, Math.round(seg * 0.5)); }
  const n = sec.length, rings = [];
  const N = (n - 1) * sub, i0 = Math.round(N * from), i1 = Math.round(N * to);
  for (let k = i0; k <= i1; k++) {
    const t = k / sub, i = Math.min(n - 2, Math.floor(t)), f = t - i;
    const A = sec[Math.max(0, i - 1)], B = sec[i], C = sec[i + 1], D = sec[Math.min(n - 1, i + 2)];
    const r = [];
    for (let q = 0; q < 5; q++) r.push(cat(A[q], B[q], C[q], D[q], f));
    r.push(f < 0.5 ? B[5] : C[5]);
    rings.push(r);
  }
  const base = b.pos.length / 3, closed = !arc, cols = closed ? seg : seg + 1;
  const P = (r, ty, tz, a) => {
    // a = 0 — верх; нормаль сечения перпендикулярна кривой
    const h = Math.cos(a) >= 0 ? r[3] : r[4], u = (h + grow) * Math.cos(a), v = (Math.max(0.004, r[2]) + grow) * Math.sin(a);
    return [x0 + v, r[0] + u * -tz, r[1] + u * ty];
  };
  const pts = [], T = [];
  for (let k = 0; k < rings.length; k++) {
    const p = rings[Math.max(0, k - 1)], q = rings[Math.min(rings.length - 1, k + 1)];
    let ty = q[0] - p[0], tz = q[1] - p[1];
    const l = Math.hypot(ty, tz) || 1;
    T.push([ty / l, tz / l]);
  }
  for (let k = 0; k < rings.length; k++) for (let j = 0; j < cols; j++) {
    const a = arc ? lerp(arc[0], arc[1], j / seg) : (j / seg) * TAU;
    pts.push(P(rings[k], T[k][0], T[k][1], a));
  }
  const at = (k, j) => pts[clamp(k, 0, rings.length - 1) * cols + (closed ? (j + cols) % cols : clamp(j, 0, cols - 1))];
  for (let k = 0; k < rings.length; k++) for (let j = 0; j < cols; j++) {
    const c = pts[k * cols + j], u0 = at(k - 1, j), u1 = at(k + 1, j), v0 = at(k, j - 1), v1 = at(k, j + 1);
    const ux = u1[0] - u0[0], uy = u1[1] - u0[1], uz = u1[2] - u0[2], vx = v1[0] - v0[0], vy = v1[1] - v0[1], vz = v1[2] - v0[2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz) || 1, r = rings[k];
    const out = (c[0] - x0) * nx + (c[1] - r[0]) * ny + (c[2] - r[1]) * nz < 0 ? -1 : 1;
    nx *= out / l; ny *= out / l; nz *= out / l;
    b.pos.push(c[0], c[1], c[2]); b.norm.push(nx, ny, nz);
    _col.set(r[5] ?? color);
    const m = 1 + (Math.random() * 2 - 1) * jitter;
    b.col.push(_col.r * m, _col.g * m, _col.b * m);
  }
  for (let k = 0; k < rings.length - 1; k++) for (let j = 0; j < (closed ? cols : seg); j++) {
    const a = base + k * cols + j, d = base + k * cols + ((j + 1) % cols), e = a + cols, f = d + cols;
    // Порядок обхода — чтобы лицевая сторона совпала с нормалью
    const A = pts[k * cols + j], B = pts[k * cols + ((j + 1) % cols)], C = pts[(k + 1) * cols + j];
    const nx = (B[1] - A[1]) * (C[2] - A[2]) - (B[2] - A[2]) * (C[1] - A[1]), ny = (B[2] - A[2]) * (C[0] - A[0]) - (B[0] - A[0]) * (C[2] - A[2]), nz = (B[0] - A[0]) * (C[1] - A[1]) - (B[1] - A[1]) * (C[0] - A[0]);
    const q = (a - base) * 3, s = nx * b.norm[b.norm.length - pts.length * 3 + q] + ny * b.norm[b.norm.length - pts.length * 3 + q + 1] + nz * b.norm[b.norm.length - pts.length * 3 + q + 2];
    if (s >= 0) b.idx.push(a, d, e, d, f, e); else b.idx.push(a, e, d, d, e, f);
  }
  return b;
}

// Цвета шерсти — множители: масть задаётся цветом экземпляра
const COAT = 0xffffff, SHADE = 0xe2dedb, POINT = 0x5a5452, DARK = 0x45403e, HOOF = 0x4a4038, STRAP = 0x4a3020;
export const COATS = [0x6e4024, 0x8a4a22, 0x3f281a, 0x6f6a64, 0x54321e, 0x2b2422];
const BODY = [
  [1.2, 0.95, 0.02, 0.03, 0.03], [1.22, 0.9, 0.13, 0.15, 0.16], [1.21, 0.78, 0.235, 0.265, 0.27], [1.2, 0.58, 0.29, 0.335, 0.32], [1.18, 0.34, 0.288, 0.32, 0.3],
  [1.16, 0.08, 0.292, 0.295, 0.325], [1.15, -0.18, 0.298, 0.318, 0.345], [1.16, -0.42, 0.272, 0.375, 0.345], [1.18, -0.62, 0.238, 0.34, 0.31], [1.2, -0.78, 0.178, 0.22, 0.24], [1.21, -0.87, 0.1, 0.12, 0.14], [1.21, -0.91, 0.02, 0.03, 0.03],
];
function bodyGeo() {
  const b = new GeoBuilder();
  loft(b, BODY, 22, COAT, { sub: 3 });
  // Мышцы: лопатки, грудь, круп
  for (const s of [-1, 1]) {
    b.sphere(0.17, s * 0.15, 1.14, -0.56, COAT, 0.8, 1.5, 1.0, 2, 0.02);
    b.sphere(0.13, s * 0.062, 1.06, -0.722, COAT, 1.02, 1.5, 0.95, 2, 0.02);
    b.sphere(0.2, s * 0.135, 1.24, 0.56, COAT, 0.85, 1.3, 1.25, 2, 0.02);
  }
  b.sphere(0.2, 0, 1.12, -0.655, COAT, 1.0, 1.25, 1.06, 2, 0.02);
  return b.build();
}
const NECK = [
  [-0.2, 0.2, 0.06, 0.1, 0.12], [-0.08, 0.06, 0.155, 0.27, 0.27], [0.08, -0.1, 0.14, 0.24, 0.25], [0.27, -0.26, 0.112, 0.19, 0.205], [0.46, -0.4, 0.09, 0.152, 0.165], [0.62, -0.5, 0.078, 0.125, 0.145], [0.7, -0.54, 0.06, 0.09, 0.11], [0.74, -0.56, 0.02, 0.03, 0.03],
];
const HEAD = [
  [0.79, -0.47, 0.015, 0.02, 0.02], [0.765, -0.51, 0.07, 0.07, 0.1], [0.72, -0.585, 0.093, 0.1, 0.155], [0.655, -0.67, 0.094, 0.095, 0.16], [0.585, -0.765, 0.076, 0.082, 0.125], [0.515, -0.86, 0.06, 0.07, 0.085, SHADE], [0.45, -0.95, 0.055, 0.062, 0.066, 0x9a9290], [0.405, -1.015, 0.057, 0.058, 0.06, 0x847a78], [0.375, -1.055, 0.042, 0.042, 0.045, 0x847a78], [0.365, -1.07, 0.01, 0.012, 0.012, 0x847a78],
];
// Шея с головой; точка вращения — основание шеи
function neckGeo() {
  const b = new GeoBuilder();
  loft(b, NECK, 16, COAT, { sub: 3 });
  loft(b, HEAD, 14, COAT, { sub: 3 });
  for (const s of [-1, 1]) {
    // Ганаш, глаз под надбровьем, ноздря, ухо
    b.sphere(0.075, s * 0.042, 0.655, -0.6, COAT, 0.8, 1.15, 1.1, 2, 0.02);
    b.sphere(0.024, s * 0.083, 0.712, -0.675, 0x0b0908, 0.6, 1, 1.1, 1, 0);
    b.sphere(0.03, s * 0.08, 0.742, -0.668, SHADE, 0.7, 0.45, 1.2, 1, 0.02);
    b.sphere(0.016, s * 0.042, 0.418, -1.035, 0x1a1414, 0.7, 1.2, 1, 1, 0);
    loft(b, [[0.78, -0.5, 0.012, 0.022, 0.022], [0.83, -0.505, 0.02, 0.026, 0.022], [0.885, -0.52, 0.015, 0.018, 0.014], [0.935, -0.535, 0.003, 0.003, 0.003]], 8, SHADE, { sub: 2, x0: s * 0.052 });
  }
  // Грива: гребень и пряди на правую сторону, чёлка
  loft(b, [[0.19, 0.08, 0.02, 0.03, 0.06], [0.33, -0.06, 0.026, 0.05, 0.07], [0.5, -0.2, 0.026, 0.055, 0.07], [0.67, -0.34, 0.025, 0.05, 0.07], [0.8, -0.44, 0.024, 0.04, 0.06], [0.84, -0.5, 0.012, 0.02, 0.04]], 8, DARK, { sub: 2, jitter: 0.12 });
  if (!GeoBuilder.low) for (let i = 0; i < 13; i++) {
    const t = i / 12, y = lerp(0.22, 0.8, t), z = lerp(0.05, -0.45, t), len = 0.2 + Math.random() * 0.09;
    capsule(b, 0.02, y + 0.02, z, 0.085 - t * 0.02, y - len * 0.45, z + 0.02 + Math.random() * 0.03, 0.021, DARK, 5, 0.18);
    capsule(b, 0.085 - t * 0.02, y - len * 0.45, z + 0.03, 0.1 - t * 0.025, y - len, z + 0.05 + Math.random() * 0.03, 0.014, DARK, 5, 0.18);
  }
  for (const x of [-0.02, 0.015]) capsule(b, x, 0.82, -0.52, x * 1.6, 0.735, -0.655, 0.016, DARK, 5, 0.15);
  // Узда: налобный ремень, щёчные ремни, капсюль, удила и повод к луке седла
  const ring = (i, w) => {
    const h = HEAD[i], dy = HEAD[i + 1][0] - HEAD[i - 1][0], dz = HEAD[i + 1][1] - HEAD[i - 1][1], l = Math.hypot(dy, dz);
    loft(b, [-w, w].map((d) => [h[0] + (dy / l) * d, h[1] + (dz / l) * d, ...h.slice(2, 5)]), 14, STRAP, { sub: 1, grow: 0.007, jitter: 0.02 });
  };
  ring(2, 0.013); ring(5, 0.013);
  for (const s of [-1, 1]) {
    capsule(b, s * 0.093, 0.77, -0.545, s * 0.07, 0.53, -0.86, 0.008, STRAP, 4, 0.02);
    b.sphere(0.02, s * 0.066, 0.44, -0.945, 0x8a8578, 0.4, 1, 1, 1, 0.02);
    capsule(b, s * 0.07, 0.435, -0.94, s * 0.15, 0.36, -0.3, 0.007, STRAP, 4, 0.02);
    capsule(b, s * 0.15, 0.36, -0.3, s * 0.07, 0.33, 0.28, 0.007, STRAP, 4, 0.02);
  }
  return b.build();
}
function tailGeo() {
  const b = new GeoBuilder();
  loft(b, [[0.02, -0.06, 0.03, 0.03, 0.03], [-0.02, 0.03, 0.04, 0.04, 0.04], [-0.16, 0.1, 0.055, 0.05, 0.05], [-0.4, 0.12, 0.068, 0.06, 0.06], [-0.65, 0.1, 0.06, 0.055, 0.055], [-0.85, 0.07, 0.03, 0.03, 0.03], [-0.92, 0.06, 0.004, 0.004, 0.004]], 9, DARK, { jitter: 0.16 });
  return b.build();
}
// Ноги: верхняя часть вращается в плече или бедре, нижняя — в запястье или скакательном суставе
function legGeos(front) {
  const up = new GeoBuilder(), lo = new GeoBuilder();
  if (front) {
    loft(up, [[0.14, 0.02, 0.05, 0.08, 0.08], [0.04, 0.0, 0.088, 0.14, 0.14], [-0.1, -0.005, 0.078, 0.115, 0.115], [-0.26, 0.0, 0.058, 0.075, 0.075], [-0.42, 0.0, 0.043, 0.05, 0.05, SHADE], [-0.5, 0.0, 0.05, 0.058, 0.055, POINT], [-0.54, 0.0, 0.03, 0.04, 0.04, POINT]], 12, COAT);
  } else {
    loft(up, [[0.18, -0.02, 0.05, 0.1, 0.1], [0.06, 0.0, 0.12, 0.225, 0.225], [-0.12, -0.02, 0.125, 0.215, 0.215], [-0.28, -0.02, 0.1, 0.155, 0.15], [-0.42, 0.05, 0.064, 0.088, 0.085], [-0.52, 0.11, 0.045, 0.058, 0.056, SHADE], [-0.575, 0.135, 0.044, 0.056, 0.06, POINT], [-0.61, 0.14, 0.03, 0.035, 0.04, POINT]], 13, COAT);
  }
  const L = front ? 0.52 : 0.53;
  loft(lo, [[0.05, 0.0, 0.03, 0.035, 0.035], [0.0, 0.0, 0.046, 0.054, 0.054], [-0.09, 0.0, 0.034, 0.042, 0.042], [-0.27, 0.0, 0.031, 0.037, 0.037], [-0.355, 0.004, 0.04, 0.048, 0.046], [-0.41, -0.022, 0.034, 0.038, 0.038], [-0.45, -0.04, 0.042, 0.046, 0.046], [-0.46, -0.04, 0.03, 0.03, 0.03]], 10, POINT);
  loft(lo, [[-0.44, -0.035, 0.02, 0.02, 0.02], [-0.448, -0.037, 0.048, 0.052, 0.052], [-L + 0.006, -0.055, 0.062, 0.07, 0.066], [-L, -0.055, 0.02, 0.02, 0.02]], 10, HOOF, { sub: 1 });
  return [up.build(), lo.build()];
}
// Сбруя: потник в цвет стороны, седло, подпруга, стремена, перемётные сумы, скатка и ножны
function tackGeo(team) {
  const b = new GeoBuilder(), T = TEAMS[team], leather = 0x5a3820, dark = 0x3a2415;
  const span = (z0, z1, o) => { const i0 = 11, zs = BODY.map((s) => s[1]); const f = (z) => { for (let i = 0; i < i0; i++) if (z <= zs[i] && z >= zs[i + 1]) return (i + (zs[i] - z) / (zs[i] - zs[i + 1])) / i0; return 0; }; return { from: f(z0), to: f(z1), ...o }; };
  loft(b, BODY, 18, T.uniformDark, span(0.42, -0.36, { sub: 6, arc: [-1.75, 1.75], grow: 0.014 }));
  loft(b, BODY, 18, leather, span(0.2, -0.27, { sub: 6, arc: [-1.35, 1.35], grow: 0.03 }));
  loft(b, BODY, 18, dark, span(-0.1, -0.2, { sub: 8, grow: 0.022 }));
  loft(b, [[1.56, -0.31, 0.04, 0.05, 0.05], [1.555, -0.27, 0.1, 0.07, 0.06], [1.5, -0.13, 0.15, 0.05, 0.06], [1.49, 0.04, 0.17, 0.045, 0.06], [1.525, 0.18, 0.16, 0.06, 0.06], [1.545, 0.245, 0.09, 0.055, 0.05], [1.545, 0.265, 0.03, 0.02, 0.02]], 14, leather, { sub: 3 });
  for (const s of [-1, 1]) {
    capsule(b, s * 0.29, 1.36, -0.12, s * 0.355, 0.9, -0.3, 0.013, dark, 5, 0.02);
    b.add(new THREE.TorusGeometry(0.062, 0.009, 5, 12), GeoBuilder.mat(s * 0.36, 0.835, -0.32, 0, 0, 0), 0x77736a, 0.02);
    b.box(0.13, 0.3, 0.27, s * 0.33, 1.2, 0.42, 0x6a5b3c, 0, 0, s * 0.1, 0.04);
    b.box(0.14, 0.1, 0.28, s * 0.337, 1.31, 0.42, 0x54462d, 0, 0, s * 0.1, 0.04);
    b.box(0.142, 0.16, 0.03, s * 0.345, 1.25, 0.42, dark, 0, 0, s * 0.1, 0.02);
  }
  capsule(b, -0.3, 1.56, 0.36, 0.3, 1.56, 0.36, 0.075, 0x6f6a55, 10, 0.03);
  for (const x of [-0.18, 0.18]) b.cyl(0.079, 0.079, 0.02, 10, x, 1.56, 0.36, dark, 0, 0, Math.PI / 2, 0.02);
  // Ножны слева под сумой
  b.add(profile([[-0.52, 0.2], ['q', -0.2, 0.02, 0.24, 0.05], [0.24, 0.09], ['q', -0.18, 0.07, -0.5, 0.235]], 0.026, 0.004), GeoBuilder.mat(-0.36, 1.0, 0.12, -0.75, 0, 0), 0x3b3a34, 0.03);
  return b.build();
}

// ---------- Отрисовка ----------
export class HorseRenderer {
  constructor(scene, max, gfx) {
    const mat = gfx ? gfx.triplanar('fabric', { local: true, scale: 4, roughness: 0.62, strength: 0.28, env: 0.55, bump: 0.004, key: 'horse' }) : new THREE.MeshLambertMaterial({ vertexColors: true });
    const tackMat = gfx ? gfx.triplanar('fabric', { local: true, scale: 5, roughness: 0.88, strength: 0.7, env: 0.5 }) : mat;
    this.meshes = [];
    const mk = (geo, n, name, tint) => {
      const m = dualCount(new THREE.InstancedMesh(geo, tint ? mat : tackMat, n));
      m.castShadow = true; m.receiveShadow = true;
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      if (tint) { m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(n * 3).fill(1), 3); m.instanceColor.setUsage(THREE.DynamicDrawUsage); }
      m.name = 'horse:' + name;
      m.n = 0; m.vis = 0;
      m.setCounts(0, 0);
      scene.add(m);
      this.meshes.push(m);
      return m;
    };
    const two = (make, n, name, tint = true) => [mk(make(), n, name, tint), mk(lowDetail(make), n, name + ':far', tint)];
    this.body = two(bodyGeo, max, 'body');
    this.neck = two(neckGeo, max, 'neck');
    this.tail = two(tailGeo, max, 'tail');
    const legs = (front) => { const a = legGeos(front), f = lowDetail(() => legGeos(front)); return [0, 1].map((i) => [mk(a[i], max * 2, 'leg', true), mk(f[i], max * 2, 'leg:far', true)]); };
    [this.fu, this.fl] = legs(true);
    [this.hu, this.hl] = legs(false);
    this.tack = [0, 1].map((t) => two(() => tackGeo(t), max, 'tack', false));
    const O = () => new THREE.Object3D();
    this.root = O(); this.root.rotation.order = 'YXZ';
    this.trunk = O(); this.neckB = O(); this.tailB = O();
    this.root.add(this.trunk);
    this.trunk.add(this.neckB, this.tailB);
    this.neckB.position.set(0, 1.28, -0.62);
    this.tailB.position.set(0, 1.43, 0.86);
    this.legs = [];
    for (const [x, y, z, front] of [[-0.15, 1.02, -0.5, true], [0.15, 1.02, -0.5, true], [-0.15, 1.1, 0.56, false], [0.15, 1.1, 0.56, false]]) {
      const up = O(), lo = O();
      up.position.set(x, y, z);
      lo.position.set(0, front ? -0.5 : -0.57, front ? 0 : 0.133);
      up.add(lo);
      this.trunk.add(up);
      this.legs.push({ up, lo, front, left: x < 0 });
    }
  }
  pose(h, time) {
    const r = this.root, v = Math.abs(h.speed), ph = h.phase;
    r.position.copy(h.pos);
    r.position.y += h.bob;
    r.rotation.set(h.pitch, h.yaw, h.roll);
    const T = this.trunk;
    T.position.set(0, 0, 0); T.rotation.set(0, 0, 0);
    const gal = smoothstep(7.4, 9.6, v), trot = smoothstep(2.2, 3.4, v) * (1 - gal), amp = Math.min(1, v / 1.2);
    // Раскачка корпуса на галопе
    T.rotation.x = gal * Math.sin(ph + 2.1) * 0.055;
    const ridden = !!h.driver;
    let neck = ridden ? -0.3 - gal * 0.16 : -0.04;
    if (ridden && h.driver.adsT > 0.3) neck -= 0.14 * h.driver.adsT;
    neck += h.nod + Math.sin(time * 0.9 + h.coat) * 0.025 * (1 - amp);
    const gz = h.graze * h.graze * (3 - 2 * h.graze);
    neck = lerp(neck, -1.62 + Math.sin(time * 1.7 + h.coat * 2) * 0.05, gz);
    this.neckB.rotation.set(neck, clamp(h.turnV * 0.16, -0.3, 0.3) + Math.sin(time * 0.43 + h.coat * 3) * 0.12 * (1 - amp) * (1 - gz), 0);
    this.tailB.rotation.set(-0.04 - gal * 0.95 - trot * 0.38 + Math.sin(ph * 2) * 0.08 * amp, 0, Math.sin(time * 1.9 + h.coat) * 0.16 * (1 - gal));
    const air = h.onGround ? 0 : Math.min(1, h.airT * 7);
    for (const L of this.legs) {
      // Сдвиг фазы ноги: шаг — четыре такта, рысь — по диагонали, галоп — задние, за ними передние
      const walk = L.front ? (L.left ? 0.25 : 0.75) : L.left ? 0 : 0.5;
      const tr = L.front === L.left ? 0.5 : 0;
      const ga = L.front ? (L.left ? 0.52 : 0.4) : L.left ? 0.12 : 0;
      const o = walk * (1 - trot - gal) + tr * trot + ga * gal;
      const a = ph - o * TAU, c = Math.cos(a), lift = Math.max(0, -Math.sin(a));
      const A = (lerp(0.3, 0.4, trot) * (1 - gal) + 0.62 * gal) * amp, F = (lerp(0.55, 0.95, trot) * (1 - gal) + 1.35 * gal) * amp;
      let up = A * c * (L.front ? 1 : 0.88) + (L.front ? 0.1 : 0.06) * gal, lo = -F * lift * (L.front ? 1 : 0.8);
      if (!L.front && c > 0) lo -= c * gal * 0.3;
      if (air > 0) {
        up = lerp(up, L.front ? (h.vy > 0 ? 0.75 : 0.45) : h.vy > 0 ? -0.55 : 0.1, air);
        lo = lerp(lo, L.front ? (h.vy > 0 ? -1.5 : -0.4) : h.vy > 0 ? -0.15 : -0.6, air);
      }
      L.up.rotation.x = up;
      L.lo.rotation.x = lo;
    }
    if (!h.alive) {
      // Падает на бок: подгибает ноги, шея ложится на землю
      const t = Math.min(1, h.deadT / 0.75), e = t * t * (3 - 2 * t), s = h.side || 1;
      r.rotation.z = lerp(h.roll, s * 1.5, e);
      r.position.y += Math.sin(e * Math.PI) * 0.05 + e * 0.27;
      this.neckB.rotation.set(lerp(neck, -0.5, e), 0, -s * 0.14 * e);
      this.legs.forEach((L, i) => {
        L.up.rotation.x = lerp(L.up.rotation.x, (L.front ? 0.35 : -0.25) + (i % 2 ? 0.18 : -0.1), e);
        L.lo.rotation.x = lerp(L.lo.rotation.x, L.front ? -0.75 + (i % 2) * 0.4 : -0.35 - (i % 2) * 0.2, e);
      });
      this.tailB.rotation.set(-0.05, 0, 0);
    }
    r.updateMatrixWorld(true);
  }
  update(horses, time, view, nearR = 30) {
    const seen = this._seen || (this._seen = []), shade = this._shade || (this._shade = []);
    seen.length = shade.length = 0;
    for (const h of horses) {
      if (!h.alive && h.deadT > 26) continue;
      const p = h.pos, y = p.y + 1.1;
      const vis = view.sees(p.x, y, p.z, 1.9);
      if (!vis && !view.shades(p.x, y, p.z, 1.6, 2)) continue;
      h.lod = view.dist2(p.x, p.z) < nearR * nearR * (h.lod === 0 ? 1.15 : 1) ? 0 : 1;
      (vis ? seen : shade).push(h);
    }
    for (const m of this.meshes) m.n = 0;
    for (const h of seen) this.put(h, time);
    for (const m of this.meshes) m.vis = m.n;
    for (const h of shade) this.put(h, time);
    for (const m of this.meshes) {
      if (m.n) { markRange(m.instanceMatrix, m.n); if (m.instanceColor) markRange(m.instanceColor, m.n); }
      m.setCounts(m.vis, m.n);
    }
  }
  put(h, time) {
    const lv = h.lod;
    this.pose(h, time);
    _col.setHex(COATS[h.coat % COATS.length]);
    const add = (m, bone) => {
      if (m.n >= m.instanceMatrix.count) return;
      if (m.instanceColor) _col.toArray(m.instanceColor.array, m.n * 3);
      m.setMatrixAt(m.n++, bone.matrixWorld);
    };
    add(this.body[lv], this.trunk); add(this.neck[lv], this.neckB); add(this.tail[lv], this.tailB);
    for (const L of this.legs) { add((L.front ? this.fu : this.hu)[lv], L.up); add((L.front ? this.fl : this.hl)[lv], L.lo); }
    add(this.tack[h.team < 0 ? h.home : h.team][lv], this.trunk);
  }
}
