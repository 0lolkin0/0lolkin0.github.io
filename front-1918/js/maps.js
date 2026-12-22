// Карты: рельеф, флаги, постройки, окопы и проволока. Команда 0 — на юге (+Z), команда 1 — на севере (−Z)
const P = Math.PI;

export const THEMES = {
  autumn: {
    skyTop: 0x6f8296, skyHorizon: 0xc2baa8, fog: 0xaba493, fogNear: 35, fogFar: 270,
    cloudLight: 0xd9d3c6, cloudDark: 0x76746f, cloudCover: 0.42,
    sun: 0xfff0d2, sunIntensity: 1.9, sunDir: [-0.45, 0.7, -0.35], hemiSky: 0xc6c9cb, hemiGround: 0x5b4a37, hemiIntensity: 1.25,
    grass: 0x67753f, grass2: 0x7d8248, mud: 0x5f4b37, mud2: 0x4d3c2c, dark: 0x352a20, road: 0x7d6a52,
    stone: 0x9a9284, brick: 0x8c6a55, roof: 0x6e3f30, wood: 0x6b5238, woodDark: 0x4a3826, canvas: 0x8f8668,
    leaves: [0x6f7a3a, 0x8d8a3e, 0x9a7a35], water: 0x3d4a4c, weather: 'rain',
    dust: 0x5a4a36, dustK: 0.45, cloudShade: 0.3, grade: { exp: 1.2, con: 0.3, sat: 1.12, low: [-0.006, 0.0, 0.012], high: [0.02, 0.008, -0.016] },
  },
  winter: {
    skyTop: 0x6f8fb4, skyHorizon: 0xccd7e2, fog: 0xbdc9d6, fogNear: 40, fogFar: 300, fogDensity: 0.0034,
    cloudLight: 0xf2f4f6, cloudDark: 0x9ba2ab, cloudCover: 0.36,
    sun: 0xffedd2, sunIntensity: 2.1, sunDir: [0.5, 0.45, -0.5], hemiSky: 0xbfd2e8, hemiGround: 0x8d929a, hemiIntensity: 0.85,
    grass: 0xe6ecf1, grass2: 0xd5dde5, mud: 0xb4b3ae, mud2: 0x8e877f, dark: 0x6a6058, road: 0xa79f95,
    stone: 0x8c8a86, brick: 0x7d6b60, roof: 0xdfe5ea, wood: 0x6a5137, woodDark: 0x4a3826, canvas: 0xb8b29c,
    leaves: [0x2f4a35, 0x3a5640, 0x29402f], water: 0x7c8c96, weather: 'snow',
    dust: 0xeaf1f7, dustK: 0.92, cloudShade: 0.24, grade: { exp: 0.84, con: 0.42, sat: 1.12, low: [-0.012, 0.0, 0.03], high: [0.018, 0.008, -0.01] },
  },
  // Рассвет в лесу: низкое тёплое солнце, длинные тени, туман между стволами, листопад
  forest: {
    skyTop: 0x7f9bb8, skyHorizon: 0xf0d9b0, fog: 0xcfc09c, fogNear: 28, fogFar: 245,
    cloudLight: 0xfff0d8, cloudDark: 0xa39a8e, cloudCover: 0.5,
    sun: 0xffd9a0, sunIntensity: 2.4, sunDir: [-0.62, 0.36, -0.42], hemiSky: 0xc9d4d6, hemiGround: 0x4a4a32, hemiIntensity: 1.15,
    grass: 0x55702f, grass2: 0x6f8238, mud: 0x54432f, mud2: 0x45372a, dark: 0x2e2a1e, road: 0x77664c,
    stone: 0x8f8a7c, brick: 0x8a6650, roof: 0x5a4332, wood: 0x6b5238, woodDark: 0x4a3826, canvas: 0x8f8668,
    leaves: [0x4f7a32, 0x64883a, 0x7d8f3a, 0xa08a34], water: 0x3f4d48, weather: 'leaves', wind: 0.8, fogDensity: 0.0052,
    dust: 0x55652b, dustK: 0.62, cloudShade: 0.25, grade: { exp: 1.14, con: 0.32, sat: 1.1, low: [-0.008, 0.004, 0.014], high: [0.022, 0.01, -0.02] },
  },
  // Послеполуденная пустыня: глубокое небо, пыльный горизонт, жёсткие тени; временами налетает песчаная буря
  desert: {
    skyTop: 0x3f78b4, skyHorizon: 0xe9d6b2, fog: 0xdcc59a, fogNear: 55, fogFar: 360,
    cloudLight: 0xfff8ea, cloudDark: 0xd8c6a6, cloudCover: 0.66,
    sun: 0xffe9c4, sunIntensity: 2.7, sunDir: [0.56, 0.56, -0.4], hemiSky: 0xbfd4e6, hemiGround: 0xa9824f, hemiIntensity: 1.2,
    grass: 0xd0a96e, grass2: 0xc2955b, mud: 0xa47c4b, mud2: 0x8f6c46, dark: 0x6b4f33, road: 0xa88860,
    stone: 0xb59c74, brick: 0xa8764e, roof: 0x8a5a3c, wood: 0x7b5f41, woodDark: 0x54402c, canvas: 0xc2b189,
    leaves: [0x6d8a3e, 0x7e9446, 0x86904a], water: 0x5f8a8c, weather: 'sand', wind: 1.2, fogDensity: 0.0042,
    dust: 0xc7a267, dustK: 0.66, cloudShade: 0.34, grade: { exp: 1.04, con: 0.3, sat: 1.06, low: [-0.004, 0.002, 0.018], high: [0.016, 0.006, -0.012] },
  },
};

// Время суток: поверх темы карты меняется только свет — солнце или луна, небо, дымка и цвет кадра. Земля, дома и погода
// остаются своими. lum — яркость того, что светом сцены не освещается (дым, снег в воздухе), glow — зарево вокруг солнца,
// air — сила его лучей в дымке, view — насколько далеко видят бойцы
const DUSK = {
  time: 'dusk', lum: 0.85, view: 0.95, glow: 2, air: 1.1,
  skyTop: 0x4f6390, skyHorizon: 0xf0a468, fog: 0xc2967a, cloudLight: 0xffb684, cloudDark: 0x6b5e70, cloudCover: 0.45,
  sun: 0xff9a50, sunIntensity: 2.7, hemiSky: 0xa2aac8, hemiGround: 0x5c4638, hemiIntensity: 0.95,
};
const NIGHT = {
  time: 'night', lum: 0.26, fire: 0.5, view: 0.72, glow: 0.3, air: 0.2,
  skyTop: 0x0c1730, skyHorizon: 0x2a3c5a, fog: 0x1e2b41, cloudLight: 0x44546f, cloudDark: 0x121925, cloudCover: 0.5,
  sun: 0xa9c1ee, sunIntensity: 1.05, hemiSky: 0x6c8cc4, hemiGround: 0x232c3a, hemiIntensity: 1.5, star: 1,
};
const TIMES = {
  dusk: {
    autumn: { ...DUSK, sunDir: [-0.86, 0.27, -0.43], grade: { exp: 1.18, con: 0.32, sat: 1.12, low: [-0.004, -0.002, 0.022], high: [0.028, 0.006, -0.018] } },
    winter: { ...DUSK, sunDir: [0.84, 0.25, -0.48], skyTop: 0x5b70a0, skyHorizon: 0xf2b490, fog: 0xc3a4a6, sun: 0xffa468, sunIntensity: 2.3, hemiSky: 0xa9b6dc, hemiGround: 0x8a8798, hemiIntensity: 0.8,
      grade: { exp: 0.92, con: 0.4, sat: 1.1, low: [-0.006, -0.002, 0.03], high: [0.026, 0.006, -0.012] } },
    forest: { ...DUSK, sunDir: [0.8, 0.25, 0.52], skyTop: 0x4b5a86, skyHorizon: 0xe78e60, fog: 0xa58273, sun: 0xff8846, cloudCover: 0.48,
      grade: { exp: 1.24, con: 0.32, sat: 1.08, low: [-0.004, 0, 0.022], high: [0.026, 0.004, -0.016] } },
    desert: { ...DUSK, sunDir: [-0.82, 0.25, -0.5], skyTop: 0x495e98, skyHorizon: 0xf3a05f, fog: 0xd29a6c, sun: 0xff9248, sunIntensity: 3, cloudLight: 0xffbe8c, cloudDark: 0x8a6f78, cloudCover: 0.58,
      grade: { exp: 1.05, con: 0.32, sat: 1.06, low: [-0.002, -0.002, 0.024], high: [0.024, 0.004, -0.014] } },
  },
  night: {
    autumn: { ...NIGHT, sunDir: [0.5, 0.6, -0.58], cloudCover: 0.42, grade: { night: 0.8, exp: 2, con: 0.22, sat: 1, low: [-0.004, 0.002, 0.02], high: [0.004, 0.002, 0] } },
    winter: { ...NIGHT, sunDir: [-0.5, 0.52, -0.64], fog: 0x2c3b54, skyHorizon: 0x34486a, sunIntensity: 0.8, hemiSky: 0x5f7db0, hemiGround: 0x323b4c, hemiIntensity: 0.8, cloudCover: 0.56, star: 0.7,
      grade: { night: 0.7, exp: 1.35, con: 0.32, sat: 1, low: [-0.006, 0.002, 0.026], high: [0.002, 0.002, 0] } },
    forest: { ...NIGHT, sunDir: [0.55, 0.62, 0.5], fog: 0x1d2c36, skyHorizon: 0x2a4152, sunIntensity: 1.25, grade: { night: 0.85, exp: 2.1, con: 0.22, sat: 0.95, low: [-0.004, 0.003, 0.018], high: [0.004, 0.002, 0] } },
    desert: { ...NIGHT, sunDir: [-0.45, 0.66, -0.56], skyTop: 0x0a1535, skyHorizon: 0x33425f, fog: 0x2b3448, cloudCover: 0.74, star: 0.65, grade: { night: 0.7, exp: 1.6, con: 0.28, sat: 1, low: [-0.004, 0.002, 0.022], high: [0.004, 0.002, 0] } },
  },
};
export const isTime = (t) => t === 'day' || !!TIMES[t];
export const themeAt = (theme, time) => ({ ...THEMES[theme], ...(TIMES[time] && TIMES[time][theme]) });
export const timeName = (theme, time) => ({ dusk: 'закат', night: 'ночь' })[time] || ({ forest: 'рассвет', winter: 'ясное утро', desert: 'полдень' })[theme] || 'день';

// Зигзаг окопа поперёк карты
function zigzag(z, x0, x1, step, amp, phase = 0) {
  const pts = [];
  let k = phase;
  for (let x = x0; x <= x1 + 0.01; x += step) {
    pts.push([x, z + (k % 2 ? amp : -amp)]);
    k++;
  }
  return pts;
}
function wireLine(z, ranges) {
  return ranges.map(([a, b]) => ({ pts: [[a, z], [b, z]] }));
}

export const MAPS = {
  field: {
    id: 'field', name: 'Изрытое поле', theme: 'autumn', place: 'Западный фронт, осень 1918',
    desc: 'Изрытая воронками долина между двумя линиями окопов. В центре — разрушенная деревня с церковью.',
    noiseAmp: 3.2,
    hills: [
      { x: 0, z: 0, r: 42, h: 3.2 }, { x: 78, z: 30, r: 26, h: 3.6 }, { x: -78, z: -30, r: 26, h: 3.6 },
      { x: -110, z: 40, r: 30, h: 5 }, { x: 110, z: -40, r: 30, h: 5 }, { x: 40, z: -110, r: 30, h: 3 }, { x: -40, z: 110, r: 30, h: 3 },
    ],
    hq: [{ x: 0, z: 124, yaw: 0 }, { x: 0, z: -124, yaw: P }],
    tankSpawn: [{ x: 20, z: 118, yaw: 0 }, { x: -20, z: -118, yaw: P }],
    flags: [
      { id: 'A', name: 'Ферма', x: -62, z: 74, r: 14 },
      { id: 'B', name: 'Батарея', x: 60, z: 38, r: 15 },
      { id: 'C', name: 'Деревня', x: 0, z: 0, r: 17 },
      { id: 'D', name: 'Окопы', x: -60, z: -38, r: 15 },
      { id: 'E', name: 'Мельница', x: 62, z: -74, r: 14 },
    ],
    tempo: 0.8, // открытое поле: защитникам дают больше сил, иначе их сметают
    roads: [
      [[4, 140], [8, 100], [10, 78], [3, 40], [0, 0], [-5, -40], [-2, -80], [-6, -100], [-4, -140]],
      [[10, 78], [-25, 76], [-62, 74]],
      [[-2, -80], [30, -77], [62, -74]],
      [[0, 0], [30, 18], [60, 38]],
      [[0, 0], [-30, -20], [-60, -38]],
    ],
    trenches: [
      { pts: zigzag(102, -138, 138, 13, 3), side: -1 },
      { pts: zigzag(-102, -138, 138, 13, 3, 1), side: 1 },
      { pts: [[-30, 104], [-28, 116], [-12, 122]], side: 0 },
      { pts: [[34, 101], [30, 112], [14, 122]], side: 0 },
      { pts: [[30, -101], [28, -116], [12, -122]], side: 0 },
      { pts: [[-34, -103], [-30, -112], [-14, -122]], side: 0 },
      // Сеть окопов у флага D
      { pts: [[-84, -30], [-72, -27], [-60, -30], [-48, -26], [-36, -32]], side: 1 },
      { pts: [[-76, -52], [-64, -48], [-52, -52], [-42, -47]], side: -1 },
      { pts: [[-60, -30], [-61, -40], [-64, -48]], side: 0 },
      // Полукольцо у батареи B
      { pts: [[44, 50], [54, 54], [66, 52], [76, 46]], side: -1 },
      { pts: [[42, 26], [54, 22], [68, 25]], side: 1 },
    ],
    wires: [
      ...wireLine(91, [[-136, -95], [-80, -40], [-25, 18], [32, 75], [92, 136]]),
      ...wireLine(-91, [[-136, -92], [-76, -34], [-18, 26], [40, 82], [96, 136]]),
      { pts: [[-86, -20], [-70, -16], [-52, -18]] },
      { pts: [[-78, -62], [-60, -60], [-42, -60]] },
      { pts: [[38, 62], [58, 66], [80, 58]] },
      { pts: [[16, 30], [26, 40]] }, { pts: [[-16, -30], [-26, -40]] },
    ],
    structures: [
      // A — ферма
      { t: 'house', x: -68, z: 80, yaw: 0.25, w: 9, d: 7, h: 4.6, ruin: 0.35, mat: 'stone', roof: true },
      { t: 'barn', x: -52, z: 70, yaw: 0.2, w: 8, d: 12, h: 5.2 },
      { t: 'hay', x: -72, z: 64 }, { t: 'hay', x: -75, z: 68 }, { t: 'hay', x: -46, z: 84 },
      { t: 'cart', x: -60, z: 86, yaw: 1.2 },
      { t: 'well', x: -61, z: 75 },
      { t: 'fence', pts: [[-80, 60], [-80, 90], [-56, 92]] },
      { t: 'wall', x: -48, z: 60, yaw: 0.1, len: 12, h: 1.2 },
      { t: 'sandbags', x: -64, z: 62, yaw: 0, len: 6 }, { t: 'sandbags', x: -56, z: 88, yaw: 0.3, len: 5 },
      { t: 'crates', x: -70, z: 72 },
      // B — батарея
      { t: 'gun', x: 52, z: 36, yaw: -0.2 }, { t: 'gun', x: 64, z: 34, yaw: 0.1 }, { t: 'gun', x: 72, z: 42, yaw: 0.35 },
      { t: 'ring', x: 52, z: 36, r: 3.6 }, { t: 'ring', x: 64, z: 34, r: 3.6 }, { t: 'ring', x: 72, z: 42, r: 3.6 },
      { t: 'bunker', x: 58, z: 46, yaw: P, w: 6, d: 5 },
      { t: 'crates', x: 46, z: 42 }, { t: 'crates', x: 70, z: 30 }, { t: 'shells', x: 60, z: 30 },
      { t: 'house', x: 40, z: 30, yaw: -0.3, w: 6, d: 6, h: 3.8, ruin: 0.7, mat: 'brick' },
      // C — деревня
      { t: 'church', x: 0, z: -6, yaw: 0.05 },
      { t: 'house', x: -19, z: 10, yaw: 0.1, w: 8, d: 7, h: 5, ruin: 0.5, mat: 'stone', roof: true },
      { t: 'house', x: 19, z: 12, yaw: -0.15, w: 7, d: 9, h: 4.6, ruin: 0.6, mat: 'brick' },
      { t: 'house', x: -18, z: -20, yaw: 0.05, w: 7, d: 7, h: 4.4, ruin: 0.55, mat: 'brick' },
      { t: 'house', x: 20, z: -18, yaw: 0.2, w: 8, d: 6, h: 4.8, ruin: 0.45, mat: 'stone', roof: true },
      { t: 'house', x: -4, z: 22, yaw: -0.05, w: 6, d: 6, h: 4.2, ruin: 0.8, mat: 'stone' },
      { t: 'wall', x: -10, z: 16, yaw: 0, len: 7, h: 1.3 }, { t: 'wall', x: 11, z: -28, yaw: 0.2, len: 8, h: 1.3 },
      { t: 'wall', x: 30, z: 0, yaw: P / 2, len: 10, h: 1.1 }, { t: 'wall', x: -30, z: -2, yaw: P / 2, len: 9, h: 1.1 },
      { t: 'cart', x: 9, z: 18, yaw: 0.4 }, { t: 'crates', x: -9, z: -26 }, { t: 'well', x: 10, z: 4 },
      { t: 'sandbags', x: -6, z: 8, yaw: 0, len: 5 }, { t: 'sandbags', x: 7, z: -20, yaw: 0, len: 5 },
      // D — окопы
      { t: 'bunker', x: -58, z: -40, yaw: 0, w: 7, d: 5 },
      { t: 'sandbags', x: -70, z: -38, yaw: 0.1, len: 6 }, { t: 'sandbags', x: -48, z: -40, yaw: -0.2, len: 6 },
      { t: 'crates', x: -66, z: -44 }, { t: 'gun', x: -44, z: -44, yaw: P + 0.3 },
      { t: 'house', x: -78, z: -44, yaw: 0.4, w: 6, d: 6, h: 3.6, ruin: 0.85, mat: 'brick' },
      // E — мельница
      { t: 'windmill', x: 66, z: -80 },
      { t: 'house', x: 52, z: -72, yaw: -0.2, w: 8, d: 7, h: 4.6, ruin: 0.35, mat: 'stone', roof: true },
      { t: 'barn', x: 74, z: -66, yaw: -0.15, w: 7, d: 10, h: 4.8 },
      { t: 'hay', x: 56, z: -86 }, { t: 'hay', x: 60, z: -90 }, { t: 'cart', x: 64, z: -68, yaw: -1 },
      { t: 'fence', pts: [[44, -92], [76, -94], [82, -78]] },
      { t: 'sandbags', x: 62, z: -62, yaw: 0, len: 6 }, { t: 'crates', x: 70, z: -76 },
      // Нейтральная полоса
      { t: 'gun', x: -24, z: 50, yaw: 0.8, wreck: true }, { t: 'gun', x: 26, z: -46, yaw: 2.3, wreck: true },
      { t: 'house', x: -100, z: 6, yaw: 0.6, w: 6, d: 6, h: 3.4, ruin: 0.9, mat: 'brick' },
      { t: 'house', x: 100, z: -4, yaw: -0.4, w: 6, d: 6, h: 3.4, ruin: 0.9, mat: 'stone' },
      { t: 'sandbags', x: -30, z: 40, yaw: 0.4, len: 5 }, { t: 'sandbags', x: 32, z: -38, yaw: -0.3, len: 5 },
      { t: 'sandbags', x: 92, z: 70, yaw: 0, len: 6 }, { t: 'sandbags', x: -92, z: -70, yaw: 0, len: 6 },
      { t: 'tankwreck', x: 30, z: 60, yaw: 2.2 }, { t: 'tankwreck', x: -32, z: -62, yaw: -0.6 },
    ],
    craters: { count: 190, zMin: -96, zMax: 96 },
    trees: [
      { type: 'dead', count: 55, zMin: -95, zMax: 95 },
      { type: 'poplar', count: 55, zMin: 104, zMax: 141 },
      { type: 'poplar', count: 55, zMin: -141, zMax: -104 },
      { type: 'birch', count: 26, zMin: 100, zMax: 141 }, { type: 'birch', count: 26, zMin: -141, zMax: -100 },
      { type: 'oak', count: 34, xMin: 118, xMax: 141, zMin: -141, zMax: 141 },
      { type: 'oak', count: 34, xMin: -141, xMax: -118, zMin: -141, zMax: 141 },
      { type: 'willow', count: 6, xMin: -100, xMax: -40, zMin: 55, zMax: 100 }, { type: 'willow', count: 6, xMin: 40, xMax: 100, zMin: -100, zMax: -55 },
      { type: 'bush', count: 60, zMin: 60, zMax: 141 }, { type: 'bush', count: 60, zMin: -141, zMax: -60 }, { type: 'bush', count: 26, zMin: -60, zMax: 60 },
      { type: 'sapling', count: 22, zMin: 96, zMax: 141 }, { type: 'sapling', count: 22, zMin: -141, zMax: -96 },
    ],
    stumps: 26, fallen: 10,
    puddles: 0.35,
  },

  winter: {
    id: 'winter', name: 'Зимний перевал', theme: 'winter', place: 'Горный фронт, зима 1917',
    desc: 'Заснеженный перевал в горах: лесопилка, старая каменная крепость на холме и хутор в ельнике.',
    noiseAmp: 4.5,
    hills: [
      { x: 0, z: 0, r: 38, h: 7 }, { x: -145, z: 0, r: 60, h: 22 }, { x: 145, z: 0, r: 60, h: 22 },
      { x: -120, z: 90, r: 35, h: 12 }, { x: 120, z: -90, r: 35, h: 12 }, { x: 120, z: 95, r: 30, h: 9 }, { x: -120, z: -95, r: 30, h: 9 },
      { x: 60, z: 50, r: 22, h: 3 }, { x: -60, z: -50, r: 22, h: 3 },
    ],
    hq: [{ x: 0, z: 124, yaw: 0 }, { x: 0, z: -124, yaw: P }],
    tankSpawn: [{ x: -18, z: 116, yaw: 0 }, { x: 18, z: -116, yaw: P }],
    flags: [
      { id: 'A', name: 'Лесопилка', x: -56, z: 72, r: 14 },
      { id: 'B', name: 'Блокгауз', x: 58, z: 50, r: 14 },
      { id: 'C', name: 'Крепость', x: 0, z: 0, r: 16 },
      { id: 'D', name: 'Хутор', x: -58, z: -50, r: 15 },
      { id: 'E', name: 'Часовня', x: 56, z: -72, r: 14 },
    ],
    sectors: [['A', 'B'], ['C'], ['D'], ['E']], // хутор и часовня далеко друг от друга: берут по одному
    roads: [
      [[-2, 140], [6, 96], [2, 50], [0, 18], [0, -18], [-3, -50], [-6, -96], [2, -140]],
      [[6, 96], [-24, 82], [-56, 72]],
      [[-6, -96], [24, -82], [56, -72]],
      [[2, 50], [30, 52], [58, 50]],
      [[-3, -50], [-30, -52], [-58, -50]],
    ],
    trenches: [
      { pts: zigzag(100, -110, 110, 14, 2.5), side: -1 },
      { pts: zigzag(-100, -110, 110, 14, 2.5, 1), side: 1 },
      { pts: [[30, 30], [20, 36], [-12, 34], [-28, 26]], side: -1 },
      { pts: [[-30, -30], [-20, -36], [12, -34], [28, -26]], side: 1 },
    ],
    wires: [
      ...wireLine(88, [[-110, -60], [-40, 10], [30, 80]]),
      ...wireLine(-88, [[-90, -30], [-10, 40], [60, 110]]),
      { pts: [[34, 22], [44, 30]] }, { pts: [[-34, -22], [-44, -30]] },
    ],
    structures: [
      // A — лесопилка
      { t: 'cabin', x: -60, z: 78, yaw: 0.2, w: 9, d: 6, h: 4 },
      { t: 'shed', x: -46, z: 66, yaw: 0.2, w: 10, d: 6, h: 4 },
      { t: 'logs', x: -66, z: 64, yaw: 0.3 }, { t: 'logs', x: -50, z: 80, yaw: 1.5 }, { t: 'logs', x: -42, z: 74, yaw: 0.1 },
      { t: 'crates', x: -58, z: 70 }, { t: 'sandbags', x: -54, z: 60, yaw: 0, len: 6 },
      // B — блокгауз
      { t: 'blockhouse', x: 58, z: 50, yaw: -0.2 },
      { t: 'sandbags', x: 46, z: 42, yaw: 0.5, len: 5 }, { t: 'sandbags', x: 70, z: 40, yaw: -0.5, len: 5 },
      { t: 'logs', x: 68, z: 60, yaw: 0.8 }, { t: 'crates', x: 50, z: 58 },
      // C — крепость
      { t: 'fort', x: 0, z: 0, yaw: 0 },
      // D — хутор
      { t: 'cabin', x: -62, z: -54, yaw: -0.1, w: 8, d: 6, h: 4 },
      { t: 'cabin', x: -48, z: -42, yaw: 0.3, w: 6, d: 5, h: 3.6 },
      { t: 'barn', x: -70, z: -40, yaw: 0.1, w: 7, d: 9, h: 4.6 },
      { t: 'fence', pts: [[-80, -64], [-44, -66], [-40, -56]] }, { t: 'cart', x: -56, z: -44, yaw: 0.7 },
      { t: 'well', x: -58, z: -48 }, { t: 'sandbags', x: -52, z: -34, yaw: 0, len: 5 },
      // E — часовня
      { t: 'chapel', x: 58, z: -74, yaw: -0.15 },
      { t: 'wall', x: 46, z: -64, yaw: -0.2, len: 10, h: 1.3 }, { t: 'wall', x: 68, z: -86, yaw: 0.4, len: 9, h: 1.3 },
      { t: 'crates', x: 48, z: -80 }, { t: 'sandbags', x: 60, z: -60, yaw: 0, len: 6 },
      // Разное
      { t: 'gun', x: -22, z: 52, yaw: 0.6, wreck: true }, { t: 'gun', x: 24, z: -52, yaw: 2.6, wreck: true },
      { t: 'tankwreck', x: 34, z: 70, yaw: 1.4 }, { t: 'tankwreck', x: -36, z: -70, yaw: -1.2 },
      { t: 'cabin', x: -96, z: 20, yaw: 1.1, w: 6, d: 5, h: 3.6 }, { t: 'cabin', x: 96, z: -20, yaw: -1.4, w: 6, d: 5, h: 3.6 },
    ],
    craters: { count: 90, zMin: -92, zMax: 92 },
    trees: [
      { type: 'pine', count: 95, xMin: -141, xMax: -78, zMin: -141, zMax: 141 }, { type: 'spruce', count: 70, xMin: -141, xMax: -78, zMin: -141, zMax: 141 },
      { type: 'pine', count: 95, xMin: 78, xMax: 141, zMin: -141, zMax: 141 }, { type: 'spruce', count: 70, xMin: 78, xMax: 141, zMin: -141, zMax: 141 },
      { type: 'pine', count: 65, xMin: -78, xMax: 78, zMin: -141, zMax: 141 }, { type: 'spruce', count: 50, xMin: -78, xMax: 78, zMin: -141, zMax: 141 },
      { type: 'deadpine', count: 30, zMin: -90, zMax: 90 },
    ],
    rocks: 55, stumps: 34, fallen: 14,
    puddles: 0,
  },

  forest: {
    id: 'forest', name: 'Туманный лес', theme: 'forest', place: 'Приграничье, сентябрь 1918',
    desc: 'Рассвет в старом лесу: охотничий дом, лагерь, вышка на перекрёстке и укреплённая высота в центре.',
    sectors: [['A'], ['B'], ['C'], ['D', 'E']], // в лесу бьются накоротке: две точки разом атакующим не удержать
    noiseAmp: 3.6, mud: 0.35,
    hills: [
      { x: 0, z: 0, r: 34, h: 6.5 }, { x: -90, z: 20, r: 40, h: 6 }, { x: 90, z: -20, r: 40, h: 6 },
      { x: 70, z: 90, r: 30, h: 4 }, { x: -70, z: -90, r: 30, h: 4 }, { x: -120, z: 100, r: 30, h: 7 }, { x: 120, z: -100, r: 30, h: 7 },
    ],
    hq: [{ x: 0, z: 124, yaw: 0 }, { x: 0, z: -124, yaw: P }],
    tankSpawn: [{ x: 18, z: 118, yaw: 0 }, { x: -18, z: -118, yaw: P }],
    flags: [
      { id: 'A', name: 'Охотничий дом', x: -58, z: 68, r: 14 },
      { id: 'B', name: 'Вышка', x: 60, z: 42, r: 14 },
      { id: 'C', name: 'Высота', x: 0, z: 0, r: 16 },
      { id: 'D', name: 'Лагерь', x: -60, z: -42, r: 14 },
      { id: 'E', name: 'Хутор', x: 58, z: -68, r: 14 },
    ],
    roads: [
      [[2, 140], [6, 104], [-8, 70], [-4, 36], [0, 0], [4, -36], [8, -70], [-6, -104], [-2, -140]],
      [[-8, 70], [-30, 72], [-58, 68]],
      [[8, -70], [30, -72], [58, -68]],
      [[-4, 36], [26, 44], [60, 42]],
      [[4, -36], [-26, -44], [-60, -42]],
    ],
    trenches: [
      { pts: zigzag(104, -90, 90, 13, 2.5), side: -1 },
      { pts: zigzag(-104, -90, 90, 13, 2.5, 1), side: 1 },
      // Кольцо окопов вокруг высоты
      { pts: [[-16, 10], [-8, 17], [6, 18], [16, 10]], side: -1 },
      { pts: [[16, -10], [8, -17], [-6, -18], [-16, -10]], side: 1 },
      { pts: [[-16, 10], [-19, 0], [-16, -10]], side: 0 },
    ],
    wires: [
      ...wireLine(92, [[-88, -40], [-10, 44]]),
      ...wireLine(-92, [[-44, 10], [40, 88]]),
      { pts: [[-24, 22], [-10, 28]] }, { pts: [[24, -22], [10, -28]] },
    ],
    structures: [
      // A — охотничий дом
      { t: 'cabin', x: -62, z: 72, yaw: 0.15, w: 10, d: 7, h: 4.2 },
      { t: 'shed', x: -48, z: 62, yaw: 0.15, w: 7, d: 5, h: 3.2 },
      { t: 'logs', x: -70, z: 60, yaw: 0.4 }, { t: 'well', x: -54, z: 76 }, { t: 'cart', x: -66, z: 82, yaw: 1.0 },
      { t: 'fence', pts: [[-78, 58], [-78, 86], [-50, 88]] }, { t: 'crates', x: -56, z: 64 },
      { t: 'sandbags', x: -50, z: 74, yaw: 1.3, len: 5 },
      // B — вышка на перекрёстке
      { t: 'tower', x: 60, z: 42, yaw: 0.2 },
      { t: 'sandbags', x: 52, z: 36, yaw: 0.4, len: 6 }, { t: 'sandbags', x: 68, z: 48, yaw: -0.3, len: 6 },
      { t: 'tent', x: 67, z: 33, yaw: 0.3 }, { t: 'crates', x: 54, z: 49 }, { t: 'logs', x: 73, z: 41, yaw: 1.2 },
      // C — высота
      { t: 'bunker', x: 0, z: 0, yaw: 0, w: 7, d: 5 },
      { t: 'sandbags', x: -8, z: 7, yaw: 0.6, len: 5 }, { t: 'sandbags', x: 8, z: -7, yaw: 0.6, len: 5 },
      { t: 'gun', x: 10, z: 8, yaw: 0.4 }, { t: 'gun', x: -10, z: -8, yaw: P + 0.4 }, { t: 'shells', x: 6, z: 11 }, { t: 'shells', x: -6, z: -11 },
      { t: 'crates', x: -11, z: -2 },
      // D — лагерь
      { t: 'tent', x: -65, z: -37, yaw: 0.2 }, { t: 'tent', x: -58, z: -49, yaw: -0.4 }, { t: 'tent', x: -52, z: -37, yaw: 1.2 }, { t: 'tent', x: -69, z: -48, yaw: 0.9 },
      { t: 'crates', x: -60, z: -42 }, { t: 'cart', x: -49, z: -47, yaw: 0.3 }, { t: 'logs', x: -72, z: -33, yaw: 0.2 },
      { t: 'sandbags', x: -56, z: -31, yaw: 0, len: 6 },
      // E — хутор
      { t: 'cabin', x: 62, z: -72, yaw: -0.1, w: 8, d: 6, h: 4 }, { t: 'barn', x: 50, z: -61, yaw: 0.1, w: 7, d: 10, h: 4.8 },
      { t: 'hay', x: 69, z: -61 }, { t: 'hay', x: 72, z: -65 }, { t: 'well', x: 56, z: -76 },
      { t: 'fence', pts: [[44, -84], [74, -86], [80, -60]] }, { t: 'sandbags', x: 58, z: -57, yaw: 0, len: 5 },
      // Лес
      { t: 'tankwreck', x: 30, z: 66, yaw: 2.0 }, { t: 'tankwreck', x: -30, z: -66, yaw: -1.0 },
      { t: 'cabin', x: 100, z: 10, yaw: 0.8, w: 6, d: 5, h: 3.6 }, { t: 'cabin', x: -100, z: -10, yaw: -0.8, w: 6, d: 5, h: 3.6 },
      { t: 'logs', x: 27, z: 20, yaw: 0.9 }, { t: 'logs', x: -27, z: -20, yaw: 0.9 },
    ],
    craters: { count: 40, zMin: -60, zMax: 60 },
    trees: [
      { type: 'pine', count: 150 }, { type: 'spruce', count: 130 }, { type: 'birch', count: 150 }, { type: 'oak', count: 60 },
      { type: 'willow', count: 10 }, { type: 'sapling', count: 110 }, { type: 'bush', count: 220 }, { type: 'dead', count: 14, zMin: -40, zMax: 40 },
    ],
    rocks: 24, stumps: 60, fallen: 26,
    puddles: 0.2,
  },
};
MAPS.desert = {
  id: 'desert', name: 'Сухое русло', theme: 'desert', place: 'Ближневосточный фронт, весна 1918',
  desc: 'Долина пересохшей реки: колодец в пальмовой роще, караван-сарай, глинобитное селение, древние колонны и полустанок. Налетают песчаные бури.',
  noiseAmp: 2.4, dunes: 3.4,
  hills: [
    { x: 0, z: 0, r: 30, h: 2.6 }, { x: -58, z: -46, r: 26, h: 3.2 }, { x: 122, z: 20, r: 34, h: 6 }, { x: -122, z: -10, r: 34, h: 6 },
    { x: 118, z: 108, r: 34, h: 7 }, { x: -118, z: -122, r: 30, h: 6 },
  ],
  hq: [{ x: 0, z: 124, yaw: 0 }, { x: 0, z: -124, yaw: P }],
  tankSpawn: [{ x: 19, z: 117, yaw: 0 }, { x: -19, z: -117, yaw: P }],
  flags: [
    { id: 'A', name: 'Колодец', x: -62, z: 64, r: 15 },
    { id: 'B', name: 'Караван-сарай', x: 60, z: 40, r: 15 },
    { id: 'C', name: 'Селение', x: 0, z: 0, r: 17 },
    { id: 'D', name: 'Развалины', x: -58, z: -46, r: 15 },
    { id: 'E', name: 'Полустанок', x: 60, z: -68, r: 15 },
  ],
  pads: [{ x: 61, z: -69, w: 46, d: 18, m: 9 }, { x: 0, z: 0, w: 40, d: 40, m: 16 }],
  // Русло тянется с запада на юго-восток, железная дорога — за северными точками
  wadi: { pts: [[-150, 6], [-112, 22], [-84, 30], [-52, 28], [-30, 38], [-4, 48], [18, 66], [38, 76], [66, 76], [96, 84], [150, 74]], w: 9.5, d: 2.3 },
  oasis: { x: -62, z: 66, r: 38 },
  rails: [{
    pts: [[150, -46], [112, -62], [84, -75], [60, -82], [20, -89], [-40, -91], [-100, -84], [-150, -70]], poles: -1,
    cars: [
      { t: 'loco', x: 45, z: -85 }, { t: 'box', x: 45, z: -85, d: -12.2, red: true }, { t: 'flat', x: 45, z: -85, d: -20.2 }, { t: 'box', x: 45, z: -85, d: -28.2 },
      { t: 'box', x: 100, z: -67, off: 4.6, turn: 0.55, burnt: true }, { t: 'flat', x: -46, z: -91 }, { t: 'box', x: -46, z: -91, d: 9, off: 3.8, turn: -0.5, tilt: 0.12, red: true },
    ],
  }],
  roads: [
    [[2, 140], [8, 104], [10, 76], [6, 50], [2, 22], [0, 0], [-4, -24], [-6, -56], [-2, -90], [-4, -140]],
    [[10, 76], [-24, 70], [-62, 64]],
    [[6, 50], [30, 42], [47, 40]],
    [[-4, -24], [-30, -34], [-58, -46]],
    [[-6, -56], [24, -62], [60, -68]],
    [[60, -68], [92, -50], [112, -8], [100, 30], [73, 40]],
  ],
  trenches: [
    { pts: zigzag(104, -66, 66, 13, 2.5), side: -1 },
    { pts: zigzag(-105, -66, 66, 13, 2.5, 1), side: 1 },
    { pts: [[-30, 19], [-19, 23], [-8, 21]], side: -1 }, { pts: [[30, -19], [19, -23], [8, -21]], side: 1 },
  ],
  wires: [
    ...wireLine(93, [[-62, -28], [24, 60]]), ...wireLine(-77, [[-30, 14]]),
    { pts: [[-38, -8], [-30, -14]] }, { pts: [[34, 14], [28, 22]] }, { pts: [[-40, 52], [-34, 60]] },
  ],
  structures: [
    // A — колодец в пальмовой роще, стоянка кочевников
    { t: 'well', x: -66, z: 60 }, { t: 'blacktent', x: -74, z: 70, yaw: 0.5 }, { t: 'blacktent', x: -57, z: 77, yaw: -0.3 }, { t: 'blacktent', x: -52, z: 54, yaw: 1.7 },
    { t: 'pots', x: -69, z: 63 }, { t: 'pots', x: -55, z: 61 }, { t: 'cart', x: -48, z: 68, yaw: 0.6 }, { t: 'awning', x: -72, z: 54, yaw: 2.4 },
    { t: 'adobe', x: -86, z: 60, yaw: 0.35, w: 6.5, d: 5.5, h: 3.1, stairs: true }, { t: 'sandbags', x: -62, z: 50, yaw: 0.1, len: 6 }, { t: 'sandbags', x: -44, z: 60, yaw: 1.4, len: 5 },
    // B — караван-сарай
    { t: 'caravan', x: 60, z: 40, yaw: 0 }, { t: 'sandbags', x: 60, z: 60, yaw: 0, len: 6 }, { t: 'sandbags', x: 56, z: 20, yaw: 0.1, len: 6 }, { t: 'crates', x: 80, z: 34 }, { t: 'cart', x: 42, z: 55, yaw: 1.1 },
    { t: 'adobe', x: 84, z: 56, yaw: -0.3, w: 6, d: 6, h: 3.2, ruin: 0.6 },
    // C — селение вокруг рыночной площади
    { t: 'adobe', x: -14, z: 11, yaw: 0.08, w: 8, d: 7, h: 3.4, stairs: true, white: true }, { t: 'adobe', x: 14, z: 12, yaw: -0.12, w: 7, d: 8, h: 3.3, stairs: true },
    { t: 'adobe', x: -17, z: -8, yaw: 0.14, w: 7, d: 7, h: 3.2, dome: true, white: true }, { t: 'adobe', x: 17, z: -7, yaw: 0.05, w: 8, d: 6.5, h: 3.4, stairs: true, white: true },
    { t: 'adobe', x: -29, z: 3, yaw: -0.2, w: 6, d: 6, h: 3.1, ruin: 0.55 }, { t: 'adobe', x: 30, z: 4, yaw: 0.24, w: 6.5, d: 6, h: 3.1, stairs: true },
    { t: 'adobe', x: -9, z: -26, yaw: -0.06, w: 7, d: 6, h: 3.2, ruin: 0.5 }, { t: 'adobe', x: 12, z: -30, yaw: 0.1, w: 6.5, d: 6, h: 3.2, stairs: true },
    { t: 'adobe', x: 8, z: 33, yaw: 0.12, w: 7, d: 6, h: 3.2, ruin: 0.5, white: true }, { t: 'adobe', x: -14, z: 32, yaw: -0.1, w: 6, d: 6, h: 3.1, dome: true },
    { t: 'watch', x: -30, z: -17, yaw: 0.1 },
    { t: 'awning', x: -5, z: 7, yaw: 2.9, color: 0 }, { t: 'awning', x: 6, z: 6, yaw: 3.3, color: 2 }, { t: 'awning', x: 6, z: -8, yaw: 0.2, color: 3 }, { t: 'awning', x: -7, z: -8, yaw: -0.2, color: 0 },
    { t: 'pots', x: 9, z: -1 }, { t: 'cart', x: -9, z: 1, yaw: 0.5 }, { t: 'well', x: 4, z: -15 }, { t: 'crates', x: 22, z: 22 },
    { t: 'wall', x: -22, z: 22, yaw: 0.1, len: 8, h: 1.3 }, { t: 'wall', x: 25, z: -18, yaw: 0.3, len: 8, h: 1.3 },
    { t: 'sandbags', x: 0, z: 22, yaw: 0, len: 5 }, { t: 'sandbags', x: 1, z: -22, yaw: 0, len: 5 },
    // D — развалины храма
    { t: 'temple', x: -58, z: -46, yaw: 0.32 }, { t: 'sandbags', x: -46, z: -32, yaw: 0.4, len: 5 }, { t: 'sandbags', x: -72, z: -58, yaw: 0.4, len: 5 }, { t: 'crates', x: -44, z: -52 },
    { t: 'wall', x: -76, z: -36, yaw: 1.2, len: 9, h: 1.2 }, { t: 'blacktent', x: -42, z: -64, yaw: 0.2 },
    // E — полустанок
    { t: 'platform', x: 61.6, z: -77.6, yaw: -0.22, w: 18, d: 3.6 }, { t: 'adobe', x: 47, z: -66, yaw: -0.12, w: 9, d: 6.5, h: 3.5, stairs: true, white: true },
    { t: 'waterTower', x: 38, z: -79, yaw: 2.97 }, { t: 'crates', x: 66, z: -72 }, { t: 'crates', x: 74, z: -66 }, { t: 'sandbags', x: 60, z: -58, yaw: 0, len: 6 }, { t: 'sandbags', x: 76, z: -74, yaw: 1.2, len: 5 },
    { t: 'shells', x: 54, z: -72 }, { t: 'adobe', x: 82, z: -58, yaw: 0.4, w: 6, d: 5.5, h: 3.1, ruin: 0.5 },
    // Разное
    { t: 'gun', x: -26, z: 62, yaw: 0.6, wreck: true }, { t: 'gun', x: 28, z: -46, yaw: 2.6, wreck: true }, { t: 'tankwreck', x: 34, z: 60, yaw: 1.9 }, { t: 'tankwreck', x: -32, z: -58, yaw: -0.8 },
    { t: 'adobe', x: 102, z: 8, yaw: 0.5, w: 6.5, d: 6, h: 3.2, stairs: true }, { t: 'adobe', x: -102, z: -12, yaw: -0.5, w: 6.5, d: 6, h: 3.2, stairs: true },
    { t: 'sandbags', x: 92, z: 62, yaw: 0, len: 6 }, { t: 'sandbags', x: -92, z: -62, yaw: 0, len: 6 }, { t: 'sandbags', x: -30, z: 46, yaw: 0.3, len: 5 }, { t: 'sandbags', x: 36, z: -36, yaw: -0.3, len: 5 },
  ],
  craters: { count: 60, zMin: -92, zMax: 92 },
  trees: [
    { type: 'palm', count: 40, xMin: -92, xMax: -36, zMin: 38, zMax: 98 }, { type: 'palm', count: 8, xMin: -40, xMax: 40, zMin: -36, zMax: 42 },
    { type: 'palm', count: 9, xMin: 40, xMax: 96, zMin: 14, zMax: 70 }, { type: 'palm', count: 8, xMin: 30, xMax: 96, zMin: -72, zMax: -42 },
    { type: 'palm', count: 10, zMin: 108, zMax: 141 }, { type: 'palm', count: 10, zMin: -141, zMax: -108 }, { type: 'palm', count: 14, xMin: -141, xMax: -90, zMin: -10, zMax: 50 },
    { type: 'cactus', count: 16, xMin: -44, xMax: 44, zMin: -44, zMax: 46 }, { type: 'cactus', count: 14, xMin: -100, xMax: 100, zMin: -100, zMax: 100 },
    { type: 'bush', count: 60 }, { type: 'bush', count: 30, xMin: -96, xMax: -34, zMin: 34, zMax: 100 }, { type: 'dead', count: 10, zMin: -80, zMax: 80 },
  ],
  rocks: 60, stumps: 0, fallen: 0,
  puddles: 0,
};
export const MAP_LIST = Object.values(MAPS);
