// Режим «Штурм»: карта поделена на полосы обороны. Атакующие берут их по очереди и идут волнами по свистку,
// подкрепления у них ограничены. Перед каждым приступом по обороне бьёт артиллерия.
// Обороняющимся достаточно продержаться: выбить у врага подкрепления или дождаться конца времени
import { rand, pick, clamp } from './util.js';
import { Airship } from './vehicles.js';

export const SECTOR_BONUS = 0.3;    // доля начальных подкреплений, которую атакующие получают за взятую полосу
const WAVE = 11;                    // раз в сколько секунд поднимается волна атакующих
const GUNS = 85;                    // приступ буксует столько секунд — по полосе снова бьёт артиллерия
const HOLD = 26;                    // столько секунд после отхода новая полоса закрыта: обороне нужно занять позиции

export class Assault {
  constructor(game, att, sectorTime) {
    this.g = game;
    this.att = att; this.def = 1 - att;
    this.sectorTime = sectorTime;
    const ids = game.world.def.sectors || [['A', 'B'], ['C'], ['D', 'E']];
    const order = att === 0 ? ids : ids.slice().reverse();
    this.list = order.map((s) => s.map((id) => game.flags.find((f) => f.id === id)).filter(Boolean));
    this.cur = 0;
    this.waveT = WAVE;
    this.airUsed = false;
    this.barrage = 0; this.shellT = 0;
    this.lock = 0;
    this.overtime = false;
    this.tempo = game.world.def.tempo || 1; // во сколько раз дольше обычного возвращаются в строй защитники
    this.gunsT = GUNS;
    for (const f of game.flags) { f.owner = this.def; f.control = this.def === 0 ? 1 : -1; }
    this.open(9);
  }
  get flags() { return this.list[this.cur] || []; }
  get left() { return this.list.length - this.cur; }
  get used() { return clamp(1 - this.g.timeLeft / this.sectorTime, 0, 1); } // какая доля времени на полосу уже прошла
  get done() { return this.cur >= this.list.length; }
  open(barrage) {
    const act = this.flags;
    for (const f of this.g.flags) f.active = act.includes(f);
    this.g.activeFlags = act.slice();
    this.barrage = barrage;
  }
  goal(team) {
    const names = this.flags.map((f) => `${f.id} «${f.name}»`).join(' и ');
    return `Полоса ${this.cur + 1} из ${this.list.length}: ${team === this.att ? 'захватите' : 'удержите'} ${names}`;
  }
  // Высадка: атакующим — взятые позиции, обороняющимся — свои флаги, пока рядом нет врага
  canSpawn(f, team) {
    if (f.owner !== team || f.cnt[1 - team] > 0) return false;
    if (team === this.att) return true;
    // Высадиться прямо на позиции можно, пока рядом нет атакующих; чем дольше идёт приступ, тем легче отрезать подход
    const R = !f.active ? 24 : this.lock > 0 ? 14 : 38 + 42 * clamp((this.used - 0.2) / 0.35, 0, 1);
    return !this.g.soldiers.some((s) => s.team !== team && s.state === 'alive' && (s.pos.x - f.x) ** 2 + (s.pos.z - f.z) ** 2 < R * R);
  }
  // Чем дольше держится полоса, тем труднее обороне пополняться: резервы на исходе
  respawnK(s) {
    if (s.team !== this.def || s.isPlayer) return 1;
    return this.tempo * (1 + clamp((this.used - 0.25) / 0.45, 0, 1));
  }
  update(dt) {
    const g = this.g, mine = g.player.team === this.att;
    // Артподготовка: снаряды ложатся вокруг флагов обороны
    if (this.lock > 0) {
      this.lock -= dt;
      // Обстрел накрывает новую полосу перед самым приступом, а свисток поднимает людей в атаку
      if (this.lock < 9 && this.lock + dt >= 9) this.barrage = 8;
      if (this.lock <= 0) { this.recall(); g.audio.whistle(mine ? 0.4 : 0.2); g.hud.announce(mine ? 'В атаку!' : 'Приступ начался — держим полосу!', mine); }
    }
    // Приступ захлебнулся — новая артподготовка, и снова вперёд
    if (this.lock <= 0 && !this.done && (this.gunsT -= dt) <= 0) {
      this.gunsT = GUNS; this.barrage = 7; this.recall();
      g.hud.announce(mine ? 'Артиллерия бьёт по врагу — вперёд!' : 'Обстрел! Укройтесь и держите полосу!', mine);
      g.audio.whistle(mine ? 0.4 : 0.2);
    }
    if (this.barrage > 0) {
      this.barrage -= dt; this.shellT -= dt;
      if (this.shellT <= 0 && this.flags.length) {
        this.shellT = rand(0.16, 0.5);
        const f = pick(this.flags), a = Math.random() * 6.283, d = Math.sqrt(Math.random()) * (f.r + 16);
        const x = f.x + Math.sin(a) * d, z = f.z + Math.cos(a) * d;
        // По самому флагу и рядом со своими не бьём
        if (!g.soldiers.some((s) => s.state === 'alive' && (s.pos.x - x) ** 2 + (s.pos.z - z) ** 2 < (s.team === this.att ? 200 : 9))) {
          g.combat.explode(x, g.world.groundAt(x, z, 60) + 0.2, z, 6.5, 62, null, 'arty', 60, 1.5, this.att);
        }
      }
    }
    this.waveT -= dt;
    if (this.waveT <= 0) {
      this.waveT = WAVE;
      this.wave = true;
    } else this.wave = false;
    if (!this.done && this.flags.every((f) => f.owner === this.att)) this.advance();
    // Дирижабль приходит на помощь атакующим, если приступ захлёбывается
    const T = g.teams[this.att];
    if (!this.airUsed && T.tickets < g.maxTickets * 0.34 && !this.done) {
      this.airUsed = true;
      g.vehicles.push(new Airship(g, this.att));
      g.hud.announce(mine ? 'На подмогу летит наш дирижабль!' : 'Враг вызвал дирижабль!', mine);
      g.audio.announce(mine);
    }
  }
  advance() {
    const g = this.g, mine = g.player.team === this.att, lost = this.flags;
    for (const s of g.soldiers) if (s.team === this.att && s.state === 'alive' && lost.some((f) => (s.pos.x - f.x) ** 2 + (s.pos.z - f.z) ** 2 < 45 * 45)) g.addScore(s, 150, 'Полоса взята');
    this.cur++;
    if (this.done) return;
    g.teams[this.att].tickets += g.maxTickets * SECTOR_BONUS;
    // Полосу взяли с ходу — на следующей врага ждут свежие резервы; взяли с трудом — оборона измотана
    const used = this.used;
    this.tempo = clamp(this.tempo * (used < 0.4 ? 0.8 : used > 0.7 ? 1.2 : 1), 0.55, 1.5);
    this.gunsT = GUNS;
    g.timeLeft = this.sectorTime;
    this.overtime = false;
    this.open(0);
    this.lock = HOLD;
    g.hud.announce(mine ? 'Полоса взята! ' + this.goal(this.att) : 'Мы отходим! ' + this.goal(this.def), mine);
    g.audio.capture(mine);
    g.onSector(this.cur);
    // Павшие защитники сразу поднимаются на новой полосе, атакующие собираются у взятых флагов
    for (const s of g.soldiers) if (s.team === this.def && s.state === 'dead' && !s.isPlayer) s.respawnT = Math.min(s.respawnT, rand(0.5, 3));
    this.recall();
  }
  // Боты заново выбирают цель
  recall() {
    for (const s of this.g.soldiers) if (s.bot) { s.bot.objT = 0; if (s.bot.goalRef && s.bot.goalRef.pole) s.bot.goal = null; }
  }
  // Пока новая полоса закрыта, атакующие ждут свистка у последнего взятого флага
  rally(s) {
    if (this.lock <= 2 || s.team !== this.att || !this.cur) return null;
    let best = null, bd = Infinity;
    for (const f of this.list[this.cur - 1]) {
      const d = Math.hypot(f.x - s.pos.x, f.z - s.pos.z);
      if (d < bd) { bd = d; best = f; }
    }
    return best;
  }
  // Время вышло, но у флага ещё дерутся — бой не кончается, пока атакующие держатся в круге
  result() {
    if (this.done) return this.att;
    if (this.g.teams[this.att].tickets <= 0) return this.def;
    if (this.g.timeLeft <= 0) {
      this.overtime = this.flags.some((f) => f.cnt[this.att] > 0 && (f.owner !== this.def || Math.abs(f.control) < 0.98));
      if (!this.overtime) return this.def;
      this.g.timeLeft = 0;
    }
    return -1;
  }
}
