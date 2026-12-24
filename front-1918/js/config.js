import { pbr } from './util.js';
// Баланс и справочники: стороны, классы, оружие, сложность, звания
// Личное оружие по порядку на экране выбора
export const SIDEARMS = ['p08', 'm1911', 'c96', 'c93', 'nagant'];
export const TEAMS = [
  {
    id: 0, name: 'Антанта', adj: 'Антанты',
    uniform: 0x7e7552, uniformDark: 0x5f5838, puttee: 0x6d6646, helmet: 'brodie', helmetColor: 0x5c5a3b,
    tank: 0x6f6a47, tankDark: 0x4b4831, banner: 0x3f6fb5, sidearm: 'm1911', sidearms: ['m1911', 'nagant'],
  },
  {
    id: 1, name: 'Центральные державы', adj: 'Центральных держав',
    uniform: 0x666b5e, uniformDark: 0x4a4f45, puttee: 0x50554a, helmet: 'stahl', helmetColor: 0x585f58,
    tank: 0x5f6658, tankDark: 0x3f453b, banner: 0xa33b31, sidearm: 'p08', sidearms: ['p08', 'p08', 'c96', 'c93'],
  },
];

// Форма и окраска техники под театр военных действий: в пустыне — песочная, в горах — выгоревшая с белёными касками
const DRESS = {
  winter: [
    { uniform: 0x8b8268, uniformDark: 0x665d45, puttee: 0x7b735a, helmetColor: 0x9c9a8c, tank: 0x8f8f82, tankDark: 0x5d5d54 },
    { uniform: 0x757b7c, uniformDark: 0x535858, puttee: 0x62686a, helmetColor: 0xa3a8a8, tank: 0x858c8c, tankDark: 0x545a5b },
  ],
  desert: [
    { uniform: 0xb3965f, uniformDark: 0x8b7245, puttee: 0x9f8656, helmetColor: 0xa48a58, tank: 0xb0925c, tankDark: 0x7e673f },
    { uniform: 0x8b8a70, uniformDark: 0x666552, puttee: 0x77765f, helmetColor: 0x7f7d63, tank: 0x948b6a, tankDark: 0x656049 },
  ],
};
const BASE_DRESS = TEAMS.map((t) => ({ ...t }));
export function dressTeams(theme) {
  TEAMS.forEach((t, i) => { for (const k of ['uniform', 'uniformDark', 'puttee', 'helmetColor', 'tank', 'tankDark']) t[k] = ((DRESS[theme] || [])[i] || BASE_DRESS[i])[k]; t.cold = theme === 'winter'; t.hot = theme === 'desert'; pbr(t.helmetColor, 0.12, 0.6, 4); });
}

// Разброс — в градусах (половина угла конуса). Урон: [вблизи, вдали], спад между fall[0] и fall[1] метров
export const WEAPONS = {
  smg: {
    id: 'smg', cal: '9 мм', name: 'Пистолет-пулемёт обр. 1918', short: 'ПП-18', auto: true, rpm: 560,
    dmg: [24, 14], fall: [10, 38], range: 220, mag: 32, reserve: 160, reload: 2.3,
    hip: 2.4, ads: 0.9, moveAdd: 1.3, bloom: 0.22, bloomMax: 2.0, recover: 7,
    recoil: 0.5, recoilYaw: 0.32, head: 1.6, ironZoom: 1.45, sights: ['iron', 'opt2'], adsTime: 0.16, speedMul: 1.0, snd: 'smg', tracerEvery: 2,
  },
  semi: {
    id: 'semi', cal: '7,92 мм', name: 'Самозарядная винтовка обр. 1916', short: 'СВ-16', auto: false, rpm: 270,
    dmg: [46, 34], fall: [25, 75], range: 320, mag: 10, reserve: 70, reload: 2.7,
    hip: 2.8, ads: 0.25, moveAdd: 1.5, bloom: 0.55, bloomMax: 2.4, recover: 5,
    recoil: 1.2, recoilYaw: 0.35, head: 1.85, ironZoom: 1.8, sights: ['iron', 'opt3'], adsTime: 0.24, speedMul: 1.0, snd: 'rifle', tracerEvery: 1,
    kick: 0.045, shake: 0.05,
  },
  lmg: {
    id: 'lmg', cal: '7,7 мм', name: 'Ручной пулемёт обр. 1915', short: 'РП-15', auto: true, rpm: 480,
    dmg: [27, 20], fall: [20, 60], range: 320, mag: 47, reserve: 188, reload: 4.0,
    hip: 3.6, ads: 1.0, moveAdd: 1.9, bloom: 0.1, bloomMax: 1.4, recover: 3,
    recoil: 0.45, recoilYaw: 0.42, head: 1.6, ironZoom: 1.55, sights: ['iron', 'opt2'], adsTime: 0.3, speedMul: 0.92, snd: 'lmg', tracerEvery: 2,
    bigFlash: true, heavy: true,
  },
  bolt: {
    id: 'bolt', cal: '7,92 мм', name: 'Снайперская винтовка обр. 1898', short: 'СН-98', auto: false, rpm: 50,
    dmg: [80, 75], fall: [80, 160], sweet: [45, 85], range: 520, mag: 5, reserve: 35, reload: 3.2,
    hip: 6.5, ads: 0.0, moveAdd: 2.6, bloom: 0, bloomMax: 0, recover: 10,
    recoil: 4.0, recoilYaw: 0.6, head: 2.2, ironZoom: 2.0, sights: ['sc6', 'sc10', 'iron'], adsTime: 0.34, speedMul: 1.0, snd: 'sniper', tracerEvery: 1,
    kick: 0.08, shake: 0.12, bigFlash: true, cycle: true, sniper: true,
  },
  // Дополнительное основное оружие классов
  shotgun: {
    id: 'shotgun', cal: '12‑й калибр', name: 'Окопное ружьё обр. 1897', short: 'ОР-97', auto: false, rpm: 78, pellets: 10, pelletSpread: 3.1,
    dmg: [13, 4], fall: [7, 24], range: 70, mag: 5, reserve: 35, reload: 0.5, shellReload: true,
    hip: 1.1, ads: 0.5, moveAdd: 0.6, bloom: 0, bloomMax: 0, recover: 10,
    recoil: 3.4, recoilYaw: 0.9, head: 1.3, ironZoom: 1.25, sights: ['iron'], adsTime: 0.18, speedMul: 1.0, snd: 'shotgun', tracerEvery: 1,
    kick: 0.1, shake: 0.14, bigFlash: true, cycle: true, close: true,
  },
  auto: {
    id: 'auto', cal: '6,5 мм', name: 'Автоматическая винтовка обр. 1916', short: 'АВ-16', auto: true, rpm: 380,
    dmg: [31, 22], fall: [18, 60], range: 300, mag: 25, reserve: 125, reload: 2.9,
    hip: 3.0, ads: 0.4, moveAdd: 1.6, bloom: 0.3, bloomMax: 2.2, recover: 5,
    recoil: 0.85, recoilYaw: 0.5, head: 1.7, ironZoom: 1.6, sights: ['iron', 'opt2'], adsTime: 0.24, speedMul: 0.98, snd: 'rifle2', tracerEvery: 2,
    kick: 0.03, shake: 0.03,
  },
  hmg: {
    id: 'hmg', cal: '7,92 мм', name: 'Станковый пулемёт на сошках обр. 1908', short: 'СП-08', auto: true, rpm: 520,
    dmg: [28, 22], fall: [25, 70], range: 340, mag: 100, reserve: 200, reload: 5.6,
    hip: 4.6, ads: 1.3, moveAdd: 2.4, bloom: 0.07, bloomMax: 1.2, recover: 2.5,
    recoil: 0.42, recoilYaw: 0.5, head: 1.6, ironZoom: 1.5, sights: ['iron', 'opt2'], adsTime: 0.42, speedMul: 0.84, snd: 'hmg', tracerEvery: 2,
    kick: 0.02, bigFlash: true, heavy: true,
  },
  carbine: {
    id: 'carbine', cal: '8 мм', name: 'Кавалерийский карабин обр. 1895', short: 'КК-95', auto: false, rpm: 82,
    dmg: [72, 55], fall: [35, 110], range: 380, mag: 5, reserve: 45, reload: 2.4,
    hip: 3.2, ads: 0.05, moveAdd: 1.6, bloom: 0, bloomMax: 0, recover: 10,
    recoil: 2.6, recoilYaw: 0.5, head: 2.0, ironZoom: 1.9, sights: ['iron', 'opt3'], adsTime: 0.2, speedMul: 1.03, snd: 'rifle', tracerEvery: 1,
    kick: 0.07, shake: 0.1, cycle: true,
  },
  // Противотанковое ружьё: один патрон, пробивает броню; точно бьёт только с колена или лёжа
  atr: {
    id: 'atr', cal: '13,2 мм', name: 'Противотанковое ружьё обр. 1918', short: 'ПТР-18', auto: false, rpm: 30,
    dmg: [130, 110], fall: [80, 200], range: 420, mag: 1, reserve: 16, reload: 2.5, vehicleDmg: 150,
    hip: 9, ads: 0.7, moveAdd: 4, bloom: 0, bloomMax: 0, recover: 10,
    recoil: 7, recoilYaw: 1.2, head: 1.5, ironZoom: 1.7, sights: ['iron'], adsTime: 0.5, speedMul: 0.86, snd: 'atr', tracerEvery: 1,
    kick: 0.12, shake: 0.28, bigFlash: true, sniper: true, heavy: true,
  },
  // Оружие особых бойцов: берётся только с площадок у флагов
  flame: {
    id: 'flame', name: 'Ранцевый огнемёт', short: 'Огнемёт', auto: true, rpm: 720, flame: true, elite: true,
    dmg: [10, 5.5], fall: [5, 14], range: 15, mag: 150, reserve: 150, reload: 3.4,
    hip: 1.0, ads: 0.6, moveAdd: 0.4, bloom: 0, bloomMax: 0, recover: 10,
    recoil: 0.04, recoilYaw: 0.05, head: 1, ironZoom: 1.1, sights: ['iron'], adsTime: 0.2, speedMul: 1.0, snd: 'flame', tracerEvery: 1, close: true,
  },
  belt: {
    id: 'belt', cal: '7,92 мм', name: 'Тяжёлый пулемёт с лентой', short: 'ТП-18', auto: true, rpm: 540, elite: true,
    dmg: [27, 20], fall: [22, 65], range: 320, mag: 200, reserve: 200, reload: 6.0,
    hip: 2.3, ads: 1.1, moveAdd: 0.9, bloom: 0.05, bloomMax: 0.9, recover: 3,
    recoil: 0.34, recoilYaw: 0.4, head: 1.6, ironZoom: 1.35, sights: ['iron'], adsTime: 0.4, speedMul: 1.0, snd: 'hmg', tracerEvery: 2,
    kick: 0.018, bigFlash: true, heavy: true,
  },
  gl: {
    id: 'gl', cal: '40 мм', name: 'Барабанный гранатомёт обр. 1917', short: 'БГ-17', auto: false, rpm: 72, elite: true,
    proj: { type: 'gl', speed: 46, dmg: 92, radius: 4.4, vehicle: 130 },
    dmg: [92, 92], fall: [10, 20], range: 160, mag: 5, reserve: 20, reload: 0.75, shellReload: true,
    hip: 1.6, ads: 0.5, moveAdd: 0.8, bloom: 0.5, bloomMax: 2, recover: 4,
    recoil: 2.6, recoilYaw: 0.6, head: 1, ironZoom: 1.3, sights: ['iron'], adsTime: 0.24, speedMul: 1.0, snd: 'thump', tracerEvery: 1,
    kick: 0.09, shake: 0.1, bigFlash: true,
  },
  // Личное оружие: берут любой из пяти. P08 — ровный во всём, M1911 — тяжёлая пуля, C96 — дальность и ёмкость,
  // C93 — самый точный, но неповоротливый, наган — семь мощных выстрелов и долгая зарядка по одному
  p08: {
    id: 'p08', name: 'Пистолет P08', short: 'P08', auto: false, rpm: 330, side: true, cal: '9 мм',
    dmg: [31, 18], fall: [12, 34], range: 140, mag: 8, reserve: 48, reload: 1.9,
    hip: 1.5, ads: 0.3, moveAdd: 0.8, bloom: 0.42, bloomMax: 2.0, recover: 7.5,
    recoil: 1.25, recoilYaw: 0.35, head: 2.0, ironZoom: 1.35, sights: ['iron'], adsTime: 0.13, speedMul: 1.05, snd: 'pistol', tracerEvery: 1,
  },
  m1911: {
    id: 'm1911', name: 'Пистолет M1911', short: 'M1911', auto: false, rpm: 270, side: true, cal: '11,43 мм',
    dmg: [40, 22], fall: [9, 27], range: 130, mag: 7, reserve: 42, reload: 1.8,
    hip: 1.5, ads: 0.36, moveAdd: 0.9, bloom: 0.62, bloomMax: 2.3, recover: 6.5,
    recoil: 2.0, recoilYaw: 0.5, head: 1.9, ironZoom: 1.35, sights: ['iron'], adsTime: 0.13, speedMul: 1.05, snd: 'pistol', tracerEvery: 1, kick: 0.045,
  },
  c96: {
    id: 'c96', name: 'Пистолет C96', short: 'C96', auto: false, rpm: 360, side: true, cal: '7,63 мм',
    dmg: [27, 19], fall: [17, 50], range: 190, mag: 10, reserve: 50, reload: 2.3,
    hip: 1.9, ads: 0.26, moveAdd: 1.0, bloom: 0.44, bloomMax: 2.2, recover: 7,
    recoil: 1.15, recoilYaw: 0.42, head: 2.0, ironZoom: 1.4, sights: ['iron'], adsTime: 0.16, speedMul: 1.03, snd: 'pistol', tracerEvery: 1,
  },
  c93: {
    id: 'c93', name: 'Пистолет C93', short: 'C93', auto: false, rpm: 260, side: true, cal: '7,65 мм',
    dmg: [32, 23], fall: [19, 54], range: 200, mag: 8, reserve: 40, reload: 2.2,
    hip: 2.3, ads: 0.16, moveAdd: 1.1, bloom: 0.36, bloomMax: 1.9, recover: 7,
    recoil: 0.95, recoilYaw: 0.28, head: 2.0, ironZoom: 1.45, sights: ['iron'], adsTime: 0.2, speedMul: 1.02, snd: 'pistol', tracerEvery: 1,
  },
  nagant: {
    id: 'nagant', name: 'Револьвер системы Нагана обр. 1895', short: 'Наган', auto: false, rpm: 168, side: true, cal: '7,62 мм',
    dmg: [44, 28], fall: [13, 36], range: 150, mag: 7, reserve: 42, reload: 3.7,
    hip: 1.45, ads: 0.34, moveAdd: 0.8, bloom: 0.55, bloomMax: 2.2, recover: 6,
    recoil: 1.75, recoilYaw: 0.4, head: 2.0, ironZoom: 1.35, sights: ['iron'], adsTime: 0.13, speedMul: 1.05, snd: 'pistol', tracerEvery: 1, kick: 0.04,
  },
};

// Кучность по стойке: spread — во сколько раз меняется разброс, recoil — отдача. Лёжа ствол лежит на земле, стоя гуляет
// в руках, на бегу прицелиться нельзя. rest — у пулемётов с сошками и ПТР, когда они стоят на земле (лёжа)
export const STANCE = {
  stand: { spread: 1, recoil: 1 },
  crouch: { spread: 0.66, recoil: 0.72 },
  prone: { spread: 0.4, recoil: 0.45 },
  rest: { spread: 0.3, recoil: 0.26 },
  walk: { recoil: 1.15 },
  run: { spread: 1.7, add: 3.4, recoil: 1.55 },
  air: { spread: 2, add: 1.5, recoil: 1.4 },
};
export const BIPOD = new Set(['lmg', 'hmg', 'atr']);

// Прицелы. zoom — кратность; у открытого прицела кратность берётся из оружия (ironZoom)
export const SIGHTS = {
  iron: { id: 'iron', name: 'Открытый прицел', optic: false },
  opt2: { id: 'opt2', name: 'Оптика ×2', optic: true, zoom: 2, reticle: 'post' },
  opt3: { id: 'opt3', name: 'Оптика ×3', optic: true, zoom: 3, reticle: 'post' },
  sc6: { id: 'sc6', name: 'Оптика ×6', optic: true, zoom: 6, reticle: 'cross' },
  sc10: { id: 'sc10', name: 'Оптика ×10', optic: true, zoom: 10, reticle: 'cross' },
};
export function sightZoom(w, sightId) {
  const s = SIGHTS[sightId] || SIGHTS.iron;
  return s.optic ? s.zoom : w.ironZoom;
}

export const GADGETS = {
  at: { id: 'at', name: 'Противотанковая граната', short: 'ПТ-граната' },
  // refill — через сколько секунд сумка снова полна: аптечки и патроны не кончаются насовсем
  medkit: { id: 'medkit', name: 'Медицинская сумка', short: 'Аптечка', refill: 22 },
  ammo: { id: 'ammo', name: 'Ящик с патронами', short: 'Патроны', refill: 22 },
  flare: { id: 'flare', name: 'Сигнальная ракета', short: 'Ракета' },
};

export const CLASSES = [
  {
    id: 'assault', name: 'Штурмовик', weapon: 'smg', weapons: ['smg', 'shotgun'], gadget: 'at', gadgetCount: 2, grenades: 2, speed: 1.0,
    desc: 'Ближний бой и охота на танки. Пистолет-пулемёт или окопное ружьё, противотанковые гранаты.',
  },
  {
    id: 'medic', name: 'Медик', weapon: 'semi', weapons: ['semi', 'auto'], gadget: 'medkit', gadgetCount: 2, grenades: 1, speed: 1.0, revive: true,
    desc: 'Поднимает раненых и ставит аптечки. Самозарядная или автоматическая винтовка.',
  },
  {
    id: 'support', name: 'Поддержка', weapon: 'lmg', weapons: ['lmg', 'hmg'], gadget: 'ammo', gadgetCount: 2, grenades: 2, speed: 0.93,
    desc: 'Ручной или станковый пулемёт и ящики с патронами для товарищей.',
  },
  {
    id: 'scout', name: 'Разведчик', weapon: 'bolt', weapons: ['bolt', 'carbine', 'atr'], gadget: 'flare', gadgetCount: 3, grenades: 1, speed: 1.0,
    desc: 'Снайперская винтовка, карабин или противотанковое ружьё; ракеты подсвечивают врагов.',
  },
];
export const CLASS_BY_ID = Object.fromEntries(CLASSES.map((c) => [c.id, c]));

// Особые бойцы. bullet / head / blast — какая доля урона от пуль, выстрелов в голову и взрывов доходит до тела
export const ELITES = {
  flamer: {
    id: 'flamer', name: 'Огнемётчик', weapon: 'flame', hp: 300, speed: 0.95, bullet: 0.85, head: 0.65, blast: 0.75, gas: true, noProne: true, grenades: 2,
    hint: 'Струя огня бьёт на 14 метров и достаёт за бруствером. Газ вам не страшен.',
  },
  guard: {
    id: 'guard', name: 'Броненосец', weapon: 'belt', hp: 400, speed: 0.78, bullet: 0.7, head: 0.5, blast: 0.6, noProne: true, grenades: 1, scale: 1.05,
    hint: 'Стальной панцирь держит пули, пулемёт бьёт с бедра. Но бегать в нём тяжело.',
  },
  grenadier: {
    id: 'grenadier', name: 'Гренадер', weapon: 'gl', hp: 240, speed: 0.97, bullet: 0.9, head: 0.8, blast: 0.7, grenades: 4,
    hint: 'Пять гранат в барабане. Стреляйте навесом: граната летит по дуге.',
  },
};

export const GRENADE = {
  frag: { dmg: 115, radius: 7, fuse: 3.0, speed: 17 },
  at: { dmg: 90, radius: 3.5, vehicle: 340, speed: 14 },
  flare: { radius: 38, time: 12, speed: 30 },
  // Газ: облако травит всех без противогаза; дым: закрывает обзор
  gas: { radius: 7.5, time: 16, speed: 16, fuse: 2.0, dps: 17 },
  smoke: { radius: 8.5, time: 20, speed: 16, fuse: 1.5 },
};
export const GRENADE_TYPES = [
  { id: 'frag', name: 'Осколочная', short: 'Гранаты' },
  { id: 'gas', name: 'Газовая', short: 'Газ' },
  { id: 'smoke', name: 'Дымовая', short: 'Дым' },
];

export const DIFFICULTY = [
  { id: 0, name: 'Новобранец', reaction: [0.75, 1.2], aimErr: 7.5, converge: 1.5, floor: 0.9, turn: 3.2, spreadMul: 1.5, dmgMul: 0.7, fov: 100, view: 75, burst: [2, 4] },
  { id: 1, name: 'Солдат', reaction: [0.45, 0.8], aimErr: 5.5, converge: 0.95, floor: 0.55, turn: 4.6, spreadMul: 1.2, dmgMul: 0.88, fov: 115, view: 90, burst: [3, 6] },
  { id: 2, name: 'Ветеран', reaction: [0.25, 0.5], aimErr: 3.8, converge: 0.6, floor: 0.32, turn: 6.5, spreadMul: 1.0, dmgMul: 1.0, fov: 125, view: 110, burst: [4, 8] },
];

export const RANKS = [
  [0, 'Рядовой'], [1500, 'Ефрейтор'], [4000, 'Младший унтер-офицер'], [8000, 'Унтер-офицер'],
  [14000, 'Фельдфебель'], [22000, 'Прапорщик'], [32000, 'Подпоручик'], [45000, 'Поручик'],
  [60000, 'Штабс-капитан'], [80000, 'Капитан'], [105000, 'Подполковник'], [135000, 'Полковник'],
];
export function rankFor(xp) {
  let i = 0;
  while (i + 1 < RANKS.length && xp >= RANKS[i + 1][0]) i++;
  const next = RANKS[i + 1];
  return { index: i, name: RANKS[i][1], from: RANKS[i][0], to: next ? next[0] : RANKS[i][0], next: next ? next[1] : null };
}

export const SCORE = {
  kill: 100, head: 25, assist: 40, revive: 100, capture: 200, neutralize: 80, defend: 50,
  tank: 500, elite: 100, horse: 40, heal: 10, resupply: 10, spot: 15, spotAssist: 20, airship: 800, vehicleDamage: 20,
};

export const NAMES = [
  ['Смит', 'Дюбуа', 'Томпсон', 'Моро', 'Бейкер', 'Леруа', 'Хьюз', 'Бернар', 'Кларк', 'Фурнье', 'Росси', 'Уокер',
    'Марсо', 'Эванс', 'Конти', 'Гарнье', 'Тейлор', 'Риччи', 'Райт', 'Мартен', 'Харрис', 'Бруно', 'Купер', 'Ламбер'],
  ['Мюллер', 'Шмидт', 'Хофман', 'Ковач', 'Вебер', 'Фишер', 'Бауэр', 'Новак', 'Вагнер', 'Хубер', 'Шульц', 'Келлер',
    'Беккер', 'Хорват', 'Кох', 'Лехнер', 'Майер', 'Рихтер', 'Фогель', 'Шнайдер', 'Брандт', 'Гросс', 'Зайлер', 'Винтер'],
];
export const SQUAD_NAMES = ['Альфа', 'Браво', 'Чарли', 'Дельта'];

export const DEFAULT_SETTINGS = {
  map: 'field', time: 'random', mode: 'conquest', role: 'att', team: 0, bots: 12, difficulty: 1, length: 1,
  sens: 1.0, mouseSens: 1.0, aimAssist: 0.6, quality: 'auto', volume: 0.8, vibration: true, fov: 75, leftFire: true, invertY: false, showFps: false, gfx: null,
};
// Пара слов об оружии для экрана «Арсенал»
export const WEAPON_ABOUT = {
  smg: 'Короткие очереди в упор. Вдали пули теряют силу, зато в траншее равных ему нет.',
  shotgun: 'Картечь валит с одного выстрела вблизи, а дальше двадцати метров почти бесполезна. Патроны досылаются по одному, зарядку можно прервать выстрелом.',
  semi: 'Десять точных выстрелов подряд без передёргивания затвора. Оружие средней дистанции.',
  auto: 'Лёгкая автоматическая винтовка с передней рукоятью: двадцать пять патронов и умеренная отдача.',
  lmg: 'Диск на сорок семь патронов и широкий радиатор ствола. Лёжа на сошках почти не уводит.',
  hmg: 'Водяное охлаждение и лента на сто патронов. Неповоротливый, но прижимает к земле целый фланг.',
  bolt: 'Дальняя и самая точная. На 45–85 метрах хватает одного попадания в корпус.',
  carbine: 'Затвор прямого хода: перезаряжается движением «назад — вперёд», поэтому стреляет чаще обычной винтовки.',
  atr: 'Однозарядное ружьё под патрон в палец толщиной. Пробивает броню; стрелять лучше с колена или лёжа.',
  p08: 'После каждого выстрела рычаги затвора складываются вверх. Ровный во всём: темп, точность, удобная рукоять.',
  m1911: 'Тяжёлая пуля: вблизи хватает трёх попаданий. Отдача сильнее, а в магазине семь патронов.',
  c96: 'Рукоять-«черенок», магазин перед спуском, обойма на десять патронов вставляется сверху. Самый скорострельный из пистолетов.',
  c93: 'Предок P08 с длинным стволом. Самый точный в прицеле и дальнобойный, но неповоротливый: от бедра бьёт вразброс.',
  nagant: 'Семь зарядов: при взводе барабан надвигается на ствол и запирает газы. Самая сильная пуля, но патроны вставляют по одному.',
  flame: 'Струя огня на полтора десятка метров. Берётся из ящиков у флагов в середине карты.',
  belt: 'Тяжёлый пулемёт с лентой на двести патронов в придачу к панцирю. Берётся из ящиков у флагов.',
  gl: 'Барабан на пять гранат: летят по дуге и рвутся от удара. Берётся из ящиков у флагов.',
};
// Названия оружия для ленты убийств
export const WNAME = {
  smg: 'ПП-18', semi: 'СВ-16', lmg: 'РП-15', bolt: 'СН-98', p08: 'P08', m1911: 'M1911', c96: 'C96', c93: 'C93', nagant: 'наган', frag: 'граната', at: 'ПТ-граната',
  shotgun: 'ОР-97', auto: 'АВ-16', hmg: 'СП-08', carbine: 'КК-95', atr: 'ПТР-18', gas: 'газ', gun: 'орудие', car: 'броневик', blast: 'взрыв боеприпасов',
  flame: 'огнемёт', belt: 'ТП-18', gl: 'гранатомёт', sabre: 'сабля', horse: 'копыта',
  plane: 'самолёт', bomb: 'авиабомба', flak: 'зенитка', crash: 'крушение',
  melee: 'штык', arty: 'артиллерия', rubble: 'обвал', crush: 'гусеницы', tmg: 'пулемёт танка', tank: 'танк', mg: 'пулемёт', airship: 'дирижабль', fall: 'падение', flare: 'ракета',
};
export const MATCH_LENGTH = [
  { name: 'Короткий', tickets: 130, tdm: 50, time: 10 * 60 },
  { name: 'Обычный', tickets: 230, tdm: 90, time: 18 * 60 },
  { name: 'Долгий', tickets: 400, tdm: 150, time: 30 * 60 },
];

export const MODE_NAMES = { conquest: 'Захват', assault: 'Штурм', tdm: 'Схватка' };
export const MODE_DESC = {
  conquest: 'Захват: держите больше флагов, чтобы враг терял подкрепления.',
  assault: 'Штурм: атакующие берут полосы обороны одну за другой, пока не кончились подкрепления. Обороне нужно выстоять.',
  tdm: 'Схватка: побеждает сторона, первой выбившая врага.',
};
// Советы на экране загрузки; pc — только для компьютера
export const TIPS = [
  { text: 'Ночью бойцы видят хуже, но под осветительной ракетой заметны все. Пережидайте её в тени или в окопе.' },
  { text: 'Пометьте врага — его увидит весь отряд. За помощь в уничтожении помеченного дают очки.' },
  { text: 'Танк слабее всего сзади: броня кормы пропускает больше урона.' },
  { text: 'Подбитый танк и самолёт чинят изнутри: отъезжайте в укрытие и держите R (на телефоне — кнопку с ключом).' },
  { text: 'Лёжа вы стреляете точнее, а попасть в вас труднее. Пулемёт на сошках почти не уводит.' },
  { text: 'Дымовая граната закрывает обзор и ботам: бросьте её перед тем, как поднимать раненого.' },
  { text: 'Газ не разбирает своих и чужих. Противогаз спасает, но в прицел через него не посмотреть.' },
  { text: 'Стена не навсегда: снаряды и взрывчатка пробивают в домах проходы. А если выбить опоры снизу, рухнет и то, что стояло сверху.' },
  { text: 'В арсенале видно, со скольких попаданий бьёт каждое оружие и где его урон начинает падать.' },
  { text: 'Пистолет выбирают отдельно, и он общий для всех классов: пять моделей в арсенале на экране высадки.' },
  { text: 'Точнее всего стреляют лёжа, потом с колена, потом стоя. На бегу пули летят куда попало.' },
  { text: 'Кружок у дробовика — вся его дробь. Если враг заполняет кружок, хватит одного выстрела.' },
  { text: 'Воронка — готовое укрытие. Земля в ней опускается по‑настоящему, и пули летят поверху.' },
  { text: 'Проигрывающей стороне на помощь приходит дирижабль. Его можно сбить из зенитки или с самолёта.' },
  { text: 'Со своего дирижабля можно прыгнуть с парашютом: выберите его на экране высадки и правьте куполом к флагу.' },
  { text: 'Самолёт выбирают на экране высадки, как танк. Он летит туда, куда вы смотрите, а жёлтый круг на земле показывает, куда упадёт бомба.' },
  { text: 'Самолёт горит? Прыгайте: парашют раскроется сам, а стрелять можно и под куполом.' },
  { text: 'Снаряд зенитки рвётся рядом с самолётом. Цельтесь не в машину, а в жёлтый круг перед ней.' },
  { text: 'У флагов в середине карты стоят ящики с особым снаряжением: огнемётом, тяжёлым пулемётом с бронёй или гранатомётом. Они отмечены жёлтым ромбом.' },
  { text: 'Верхом до флага вдвое быстрее. На галопе конь сбивает врагов с ног, а сабля рубит с одного удара.' },
  { text: 'В штурме за каждую взятую полосу атакующие получают подкрепления, поэтому обороне важно продержаться подольше.' },
  { text: 'В метель и ливень боты видят хуже. Это лучшее время для обхода с фланга.' },
  { text: 'К полевой пушке или пулемётному гнезду может встать любой боец — подойдите и займите место.' },
  { text: 'Медик поднимает раненых шприцем. Раненый ждёт пятнадцать секунд.' },
  { text: 'Для дальних выстрелов цельтесь выше: пуля падает по дороге.' },
  { text: 'Флаг захватывается тем быстрее, чем больше ваших бойцов стоит в круге.' },
  { text: 'Клавиша 3 — аптечка у медика и ящик с патронами у поддержки.', pc: true },
  { text: 'Под огнём не тормозите: на бегу Alt — нырок на землю, C — подкат.', pc: true },
  { text: 'Клавиша Q или средняя кнопка мыши помечает врага, на которого вы смотрите.', pc: true },
  { text: 'M открывает большую карту, Tab — счёт боя.', pc: true },
];
