// Особые наборы: ящики с тяжёлым снаряжением у флагов в середине карты. Кто первым взял, тот огнемётчик,
// броненосец или гренадер — до гибели. Пустой ящик через полторы-две минуты пополняют
import * as THREE from './three.module.min.js';
import { GeoBuilder, rand, TAU } from './util.js';
import { ELITES } from './config.js';
import { addWeaponGeo } from './models.js';

const FIRST = [45, 70], AGAIN = [95, 120];
const HOLD_BOTS = 12; // столько секунд новый набор ждёт игрока: боты его не трогают

// Ящик с откинутой крышкой и подставкой
function crateGeo() {
  const b = new GeoBuilder(), w = 0x6f5a3a, d = 0x57462c, iron = 0x34322c;
  b.box(1.15, 0.05, 0.6, 0, 0.09, 0, d);
  for (const s of [-1, 1]) {
    b.box(1.15, 0.34, 0.04, 0, 0.26, s * 0.28, w);
    b.box(0.04, 0.34, 0.56, s * 0.555, 0.26, 0, w);
    b.box(0.06, 0.36, 0.05, s * 0.4, 0.26, 0.3, d); b.box(0.06, 0.36, 0.05, s * 0.4, 0.26, -0.3, d);
    b.box(0.1, 0.08, 0.62, s * 0.4, 0.04, 0, d);
    b.cyl(0.012, 0.012, 0.16, 6, s * 0.6, 0.3, 0, 0x8a7a58, Math.PI / 2);
    b.box(0.05, 0.05, 0.06, s * 0.3, 0.42, 0.31, iron);
  }
  b.box(1.17, 0.04, 0.6, 0, 0.7, -0.38, w, 0, 1.25, 0);
  for (const s of [-1, 1]) b.box(0.06, 0.05, 0.6, s * 0.4, 0.7, -0.4, d, 0, 1.25, 0);
  return b;
}
// Содержимое: оружие поперёк ящика, баллоны, панцирь или мешок с гранатами и жёлтый вымпел
function loadGeo(id) {
  const b = new GeoBuilder(), k = ELITES[id];
  const w = new GeoBuilder();
  addWeaponGeo(w, k.weapon, 0, 0, 0);
  const g = w.build();
  g.rotateY(Math.PI / 2); g.translate(0.3, 0.52, 0.05);
  b.add(g, GeoBuilder.mat(0, 0, 0), 0xffffff, 0);
  // Цвета оружия переносим из его модели
  b.col.length = 0; b.col.push(...g.attributes.color.array);
  if (id === 'flamer') for (const s of [-1, 1]) { b.cyl(0.082, 0.082, 0.4, 12, -0.2 + s * 0.1, 0.3, -0.12, 0x6b3a2a, 0, 0, 0); b.cyl(0.03, 0.03, 0.06, 8, -0.2 + s * 0.1, 0.52, -0.12, 0x9a7d43); }
  else if (id === 'guard') { b.sphere(0.24, -0.25, 0.4, -0.1, 0x63645c, 1, 0.9, 0.5, 2); for (let i = 0; i < 3; i++) b.box(0.3, 0.1, 0.03, 0.15, 0.34 + i * 0.05, -0.16 + i * 0.03, 0x55574e, 0, -0.4); }
  else for (let i = 0; i < 5; i++) b.cyl(0.03, 0.03, 0.12, 8, -0.36 + i * 0.08, 0.36, -0.12, 0x9a7d43, 0.3);
  b.cyl(0.018, 0.022, 2.3, 7, 0.5, 1.3, -0.24, 0x5a4a34);
  return b.build();
}

export class Kits {
  constructor(game) {
    this.g = game;
    this.list = [];
    this.mat = game.gfx.triplanar('wood', { local: true, scale: 1.4, roughness: 0.85, strength: 0.7, key: 'kit' });
    this.crate = crateGeo().build();
    const cloth = new THREE.PlaneGeometry(0.62, 0.34, 4, 1);
    cloth.translate(0.31, 0, 0);
    this.cloth = cloth;
    this.clothMat = new THREE.MeshLambertMaterial({ color: 0xe0b23c, side: THREE.DoubleSide });
    // Середина карты: три флага, ближайших к линии между штабами
    const w = game.world, flags = w.def.flags.slice().sort((a, b) => Math.abs(a.z) - Math.abs(b.z)).slice(0, 3);
    const ids = Object.keys(ELITES).sort(() => Math.random() - 0.5);
    const taken = game.tanks.filter((t) => t.cfg.static).map((t) => t.pos);
    flags.forEach((f, i) => {
      const sp = game.emplacementSpot(f, i + 1.7, 5, taken);
      if (!sp) return;
      const y = w.height(sp.x, sp.z), kit = ELITES[ids[i % ids.length]];
      const root = new THREE.Group();
      root.position.set(sp.x, y, sp.z);
      root.rotation.y = sp.yaw;
      const box = new THREE.Mesh(this.crate, this.mat), load = new THREE.Mesh(loadGeo(kit.id), this.mat), flag = new THREE.Mesh(cloth, this.clothMat);
      for (const m of [box, load, flag]) { m.castShadow = true; m.receiveShadow = true; root.add(m); }
      flag.position.set(0.5, 2.25, -0.24);
      load.visible = flag.visible = false;
      game.scene.add(root);
      this.list.push({ x: sp.x, y, z: sp.z, kit, flag: f, root, load, cloth: flag, ready: false, t: rand(FIRST[0], FIRST[1]), readyAt: 0, bot: null });
    });
    this.told = false;
  }
  clear() {
    for (const k of this.list) { this.g.scene.remove(k.root); k.load.geometry.dispose(); }
    this.crate.dispose(); this.cloth.dispose();
    this.list = [];
  }
  update(dt) {
    const g = this.g;
    for (const k of this.list) {
      if (k.ready) { k.cloth.rotation.y = 0.5 + Math.sin(g.time * 2.3 + k.x) * 0.35; k.cloth.rotation.z = Math.sin(g.time * 3.1 + k.z) * 0.06; continue; }
      k.t -= dt;
      if (k.t > 0) continue;
      k.ready = true; k.readyAt = g.time;
      k.load.visible = k.cloth.visible = true;
      if (!this.told) { this.told = true; g.hud.announce('У флагов появилось особое снаряжение', true, 'Ищите жёлтый вымпел и ящик'); }
    }
  }
  nearest(p, r) {
    let best = null, bd = r;
    for (const k of this.list) {
      if (!k.ready) continue;
      const d = Math.hypot(k.x - p.x, k.z - p.z);
      if (d < bd && Math.abs(p.y - k.y) < 3) { bd = d; best = k; }
    }
    return best;
  }
  // Боту: свободный набор рядом, если рядом нет игрока и за ним ещё никто не идёт
  forBot(s) {
    const g = this.g, k = this.nearest(s.pos, 28), pl = g.player;
    if (!k || g.time - k.readyAt < HOLD_BOTS) return null;
    if (k.bot && k.bot !== s && k.bot.state === 'alive' && k.bot.bot.wantKit === k) return null;
    if (pl && pl.state === 'alive' && !pl.elite && Math.hypot(pl.pos.x - k.x, pl.pos.z - k.z) < 22) return null;
    k.bot = s;
    return k;
  }
  take(s, k) {
    if (!k.ready || s.elite || s.state !== 'alive' || s.vehicle) return false;
    const g = this.g;
    k.ready = false; k.t = rand(AGAIN[0], AGAIN[1]); k.bot = null;
    k.load.visible = k.cloth.visible = false;
    s.becomeElite(k.kit);
    g.audio.reload(0.8);
    if (s.isPlayer) g.hud.announce('Вы — ' + k.kit.name.toLowerCase(), true, k.kit.hint);
    return true;
  }
}
