// Процедурные текстуры: всё рисуется при загрузке, готовых картинок в игре нет.
// Земля — цвет и высота (альфа) плюс общие карты уклонов; постройки — яркость, уклоны и маска второго цвета
// (раствор между кирпичами, ржавчина, мох); листва — с мипами, в которых листья не редеют вдали
import * as THREE from './three.module.min.js';
import { rng, clamp, smoothstep, lerp } from './util.js';

// ---------- Бесшовный шум ----------
function noiseLayer(size, cells, seed) {
  const r = rng(seed);
  const L = new Float32Array(cells * cells);
  for (let i = 0; i < L.length; i++) L[i] = r();
  const out = new Float32Array(size * size);
  // Столбцы одинаковы для всех строк — считаем их один раз
  const I0 = new Int32Array(size), I1 = new Int32Array(size), SU = new Float32Array(size);
  for (let x = 0; x < size; x++) {
    const fx = (x / size) * cells, i = Math.floor(fx), u = fx - i;
    I0[x] = i % cells; I1[x] = (i + 1) % cells; SU[x] = u * u * (3 - 2 * u);
  }
  for (let y = 0; y < size; y++) {
    const fy = (y / size) * cells, j = Math.floor(fy), v = fy - j, sv = v * v * (3 - 2 * v);
    const j0 = (j % cells) * cells, j1 = ((j + 1) % cells) * cells, row = y * size;
    for (let x = 0; x < size; x++) {
      const su = SU[x], a = L[j0 + I0[x]], b = L[j0 + I1[x]], c = L[j1 + I0[x]], d = L[j1 + I1[x]];
      out[row + x] = a + (b - a) * su + (c - a) * sv + (a - b - c + d) * su * sv;
    }
  }
  return out;
}
function fbm(size, cells, oct, seed, gain = 0.5) {
  const out = new Float32Array(size * size);
  let amp = 1, norm = 0;
  for (let o = 0; o < oct && (cells << o) <= size; o++) {
    const n = noiseLayer(size, cells << o, seed + o * 101);
    for (let i = 0; i < out.length; i++) out[i] += n[i] * amp;
    norm += amp; amp *= gain;
  }
  for (let i = 0; i < out.length; i++) out[i] /= norm;
  return out;
}
const hex = (h) => [(h >> 16) & 255, (h >> 8) & 255, h & 255];
const mixc = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
function canvasOf(size, read = false) {
  const cv = document.createElement('canvas');
  cv.width = cv.height = size;
  return [cv, cv.getContext('2d', { willReadFrequently: read })];
}
// Рисует фигуру с переносом через край, чтобы текстура оставалась бесшовной
function wrapDraw(size, x, y, pad, fn) {
  for (const ox of [-size, 0, size]) for (const oy of [-size, 0, size]) {
    if (x + ox < -pad || x + ox > size + pad || y + oy < -pad || y + oy > size + pad) continue;
    fn(x + ox, y + oy);
  }
}
export function dataTex(data, size, srgb, aniso) {
  const t = new THREE.DataTexture(data, size, size);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.anisotropy = aniso;
  t.generateMipmaps = true;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.needsUpdate = true;
  return t;
}
function blur3(size, h) {
  const t = new Float32Array(h.length), o = new Float32Array(h.length);
  for (let y = 0; y < size; y++) for (let x = 0, r = y * size; x < size; x++) t[r + x] = h[r + ((x + size - 1) % size)] * 0.25 + h[r + x] * 0.5 + h[r + ((x + 1) % size)] * 0.25;
  for (let y = 0; y < size; y++) {
    const r = y * size, a = ((y + size - 1) % size) * size, b = ((y + 1) % size) * size;
    for (let x = 0; x < size; x++) o[r + x] = t[a + x] * 0.25 + t[r + x] * 0.5 + t[b + x] * 0.25;
  }
  return o;
}
// Уклоны поверхности из карты высот — в два канала RGBA (127 — ровно). k — высота единицы в пикселях, делённая на два
function putSlopes(data, off, size, h, k) {
  for (let y = 0; y < size; y++) {
    const up = ((y + 1) % size) * size, dn = ((y + size - 1) % size) * size, row = y * size;
    for (let x = 0; x < size; x++) {
      const dx = (h[row + ((x + 1) % size)] - h[row + ((x + size - 1) % size)]) * k, dy = (h[up + x] - h[dn + x]) * k;
      const l = 127 / Math.sqrt(dx * dx + dy * dy + 1), i = (row + x) * 4 + off;
      data[i] = 127.5 + dx * l; data[i + 1] = 127.5 + dy * l;
    }
  }
}
// Камешки: полушария высотой до amp поверх карты высот; tone(i, k) — красит пиксель (k — высота камешка 0..1)
function pebbles(size, r, n, rmin, rmax, h, amp, tone) {
  for (let q = 0; q < n; q++) {
    const cx = r() * size, cy = r() * size, t = r(), rad = rmin + (rmax - rmin) * t * t * t, sq = 0.65 + r() * 0.35, a = r() * Math.PI, ca = Math.cos(a), sa = Math.sin(a), v = r(), R = Math.ceil(rad) + 1;
    for (let y = -R; y <= R; y++) for (let x = -R; x <= R; x++) {
      const u = (x * ca + y * sa) / rad, w = (-x * sa + y * ca) / (rad * sq), d = u * u + w * w;
      if (d > 1) continue;
      const i = ((Math.floor(cy) + y + size) % size) * size + ((Math.floor(cx) + x + size) % size), k = Math.sqrt(1 - d);
      h[i] += k * amp * Math.min(1, rad / 5);
      if (tone) tone(i, k, v);
    }
  }
}

// ---------- Слои рельефа ----------
function colorField(size, seed, pal, opts = {}) {
  const [cv, c] = canvasOf(size, true);
  const img = c.createImageData(size, size);
  const n1 = fbm(size, 4, 6, seed), n2 = fbm(size, 3, 4, seed + 7), n3 = fbm(size, 16, 4, seed + 13, 0.65);
  for (let i = 0; i < size * size; i++) {
    let col = mixc(pal[0], pal[1], clamp((n1[i] - 0.25) * 2, 0, 1));
    if (pal[2]) col = mixc(col, pal[2], clamp((n2[i] - 0.55) * 3, 0, 1) * (opts.patch ?? 0.7));
    const k = 0.84 + n3[i] * 0.32;
    img.data[i * 4] = col[0] * k; img.data[i * 4 + 1] = col[1] * k; img.data[i * 4 + 2] = col[2] * k; img.data[i * 4 + 3] = 255;
  }
  c.putImageData(img, 0, 0);
  return [cv, c, n1, n3];
}
// n, размеры — для текстуры 512: на других уровнях детализации узор той же величины
function speckle(c, size, r, n, colors, rmin, rmax, alpha = 1) {
  const K = size / 512;
  for (let i = 0; i < n; i++) {
    const x = r() * size, y = r() * size, rad = (rmin + r() * (rmax - rmin)) * K;
    c.globalAlpha = alpha * (0.5 + r() * 0.5);
    c.fillStyle = colors[Math.floor(r() * colors.length)];
    wrapDraw(size, x, y, rad + 2, (px, py) => { c.beginPath(); c.arc(px, py, rad, 0, Math.PI * 2); c.fill(); });
  }
  c.globalAlpha = 1;
}
function strokes(c, size, r, n, colors, lmin, lmax, wid, angSpread, alpha = 0.7) {
  const K = size / 512;
  c.lineCap = 'round';
  for (let i = 0; i < n; i++) {
    const x = r() * size, y = r() * size, len = (lmin + r() * (lmax - lmin)) * K;
    const a = -Math.PI / 2 + (r() - 0.5) * angSpread * 2;
    c.strokeStyle = colors[Math.floor(r() * colors.length)];
    c.globalAlpha = alpha * (0.5 + r() * 0.5);
    c.lineWidth = wid * K * (0.6 + r() * 0.8);
    wrapDraw(size, x, y, len + 2, (px, py) => { c.beginPath(); c.moveTo(px, py); c.lineTo(px + Math.cos(a) * len, py + Math.sin(a) * len); c.stroke(); });
  }
  c.globalAlpha = 1;
}
// Камешки с тенью под нижним краем и светлым верхом
function stones(c, size, r, n, colors, wmax, shadow = 'rgba(30,22,14,0.5)', light = 'rgba(255,245,225,0.22)') {
  const K = size / 512;
  for (let i = 0; i < n; i++) {
    const x = r() * size, y = r() * size, t = r(), w = (1 + t * t * t * wmax) * K, h = w * (0.6 + r() * 0.35), a = r() * 3;
    const col = colors[Math.floor(r() * colors.length)];
    wrapDraw(size, x, y, w + 3, (px, py) => {
      c.fillStyle = shadow; c.beginPath(); c.ellipse(px + w * 0.18, py + w * 0.3, w, h, a, 0, 6.3); c.fill();
      c.fillStyle = col; c.beginPath(); c.ellipse(px, py, w, h, a, 0, 6.3); c.fill();
      if (w > 3 * K) { c.fillStyle = light; c.beginPath(); c.ellipse(px - w * 0.2, py - h * 0.3, w * 0.55, h * 0.4, a, 0, 6.3); c.fill(); }
    });
  }
}
// Каждый рецепт отдаёт { cv — холст с цветом, H — размах рельефа (м), lum — доля яркости в высоте, relief — своя высота }
const TERRAIN_RECIPES = {
  // Дёрн: мелкая перепутанная трава, под ней земля, местами клевер и прелые листья
  grass(size, seed) {
    const [cv, c, n1, n3] = colorField(size, seed, [hex(0x3a3a20), hex(0x59612f), hex(0x716638)]);
    const r = rng(seed + 3), K = size / 512, all = Math.PI, rel = new Float32Array(size * size);
    speckle(c, size, r, 700, ['#4a3a28', '#5d4a34', '#3a2f20'], 0.8, 2.4, 0.6);
    strokes(c, size, r, 2600, ['#2c3218', '#3a4020', '#463c22'], 5, 14, 1.3, all, 0.6);
    strokes(c, size, r, 5200, ['#4d5a28', '#5c682f', '#6a7336', '#566430', '#7a7a3c'], 4, 11, 0.95, all, 0.8);
    strokes(c, size, r, 750, ['#8f8448', '#9a8a54', '#837542'], 5, 12, 0.85, all, 0.7);
    for (let i = 0; i < 260; i++) {
      const x = r() * size, y = r() * size, a0 = r() * 6.3, q = (1.5 + r() * 1.3) * K;
      if (n1[(y | 0) * size + (x | 0)] < 0.5) continue;
      c.fillStyle = ['#50692f', '#5f7a38', '#46602c'][i % 3];
      wrapDraw(size, x, y, 8 * K, (px, py) => { for (let k = 0; k < 3; k++) { const a = a0 + k * 2.09; c.beginPath(); c.arc(px + Math.cos(a) * q, py + Math.sin(a) * q, q * 0.92, 0, 6.3); c.fill(); } });
    }
    for (let i = 0; i < rel.length; i++) rel[i] = n1[i] * 0.45 + n3[i] * 0.55;
    return { cv, H: 0.07, lum: 0.42, relief: rel };
  },
  mud(size, seed) {
    const [cv, c, n1] = colorField(size, seed, [hex(0x2f241a), hex(0x6b5640), hex(0x40352c)], { patch: 0.9 });
    const r = rng(seed + 5);
    strokes(c, size, r, 90, ['rgba(38,28,20,0.9)', 'rgba(74,58,42,0.9)'], 14, 46, 2, 3.2, 0.3);
    speckle(c, size, r, 1500, ['#7d6a55', '#8a7a68', '#5a4a3a', '#3b3026'], 0.8, 2.6, 0.8);
    stones(c, size, r, 210, ['#6d604f', '#574b3e', '#766a5a', '#4a3f34'], 4.5);
    return { cv, H: 0.11, lum: 0.4, relief: n1 };
  },
  dirt(size, seed) {
    const [cv, c, n1] = colorField(size, seed, [hex(0x5a4a38), hex(0x8b7a60), hex(0x6f6a5a)]);
    const r = rng(seed + 9);
    speckle(c, size, r, 3000, ['#9a8a72', '#4a3d30', '#a59478', '#6a6258'], 0.6, 2.0, 0.8);
    stones(c, size, r, 620, ['#8b7c66', '#74674f', '#7f7668', '#635747'], 4);
    return { cv, H: 0.06, lum: 0.65, relief: n1 };
  },
  rock(size, seed) {
    const [cv, c] = colorField(size, seed, [hex(0x4c4844), hex(0x8a857c), hex(0x66694a)], { patch: 0.4 });
    const r = rng(seed + 11), a = fbm(size, 5, 5, seed + 40), rel = new Float32Array(size * size);
    // Скала: сколы-гребни
    for (let i = 0; i < rel.length; i++) rel[i] = 1 - Math.abs(a[i] - 0.5) * 3;
    strokes(c, size, r, 170, ['rgba(30,28,26,0.9)'], 15, 60, 1.6, 3.2, 0.6);
    speckle(c, size, r, 1500, ['#9d978d', '#3c3936'], 0.6, 2, 0.7);
    return { cv, H: 0.2, lum: 0.4, relief: rel };
  },
  // Снег: наст с застругами от ветра и мелкими комками
  snow(size, seed) {
    const [cv, c] = colorField(size, seed, [hex(0xc4cfdc), hex(0xe9eff5), hex(0xd6dfe9)], { patch: 0.5 });
    const r = rng(seed + 13), w = fbm(size, 4, 4, seed + 3), g = fbm(size, 22, 3, seed + 8), rel = new Float32Array(size * size);
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const i = y * size + x, ph = (y / size) * 9 + (x / size) * 2 + (w[i] - 0.5) * 7, f = ph - Math.floor(ph);
      rel[i] = (f < 0.75 ? f / 0.75 : (1 - f) / 0.25) * smoothstep(0.35, 0.7, w[(i + 4111) % rel.length]) * 0.55 + g[i] * 0.45;
    }
    speckle(c, size, r, 1500, ['#ffffff', '#dfe8f0'], 0.5, 1.4, 0.7);
    // Комки наста: пологие и редкие, а кое-где — сдутая ветром корка поблёскивает голубым
    pebbles(size, r, 60, 4 * size / 512, 15 * size / 512, rel, 0.12);
    return { cv, H: 0.15, lum: 0.1, relief: rel };
  },
  slush(size, seed) {
    const [cv, c] = colorField(size, seed, [hex(0x9c9893), hex(0xd3d9de), hex(0xa8a29a)], { patch: 0.6 });
    const r = rng(seed + 17), a = fbm(size, 7, 6, seed + 4, 0.62), b = fbm(size, 30, 3, seed + 6, 0.6), img = c.getImageData(0, 0, size, size), d = img.data, rel = new Float32Array(size * size);
    // Проталины с рваным краем: в них видна мокрая земля
    for (let i = 0; i < rel.length; i++) {
      const t = a[i] + (b[i] - 0.5) * 0.35, k = smoothstep(0.43, 0.36, t) * 0.85, e = smoothstep(0.5, 0.43, t) * (1 - k), q = i * 4, g = 0.8 + b[i] * 0.4;
      d[q] = lerp(d[q] * (1 - e * 0.18), 92 * g, k); d[q + 1] = lerp(d[q + 1] * (1 - e * 0.2), 78 * g, k); d[q + 2] = lerp(d[q + 2] * (1 - e * 0.22), 64 * g, k);
      rel[i] = smoothstep(0.34, 0.56, t) * 0.7 + b[i] * 0.3;
    }
    c.putImageData(img, 0, 0);
    speckle(c, size, r, 700, ['#5a4e42', '#6f6458', '#eef2f5'], 0.6, 1.7, 0.6);
    stones(c, size, r, 50, ['#6f6458', '#7d756a'], 3.5, 'rgba(50,44,38,0.4)');
    return { cv, H: 0.09, lum: 0.15, relief: rel };
  },
  // Песок с ветровой рябью: гребни изгибаются и сливаются, между ними темнее; редкие мелкие камешки
  sand(size, seed) {
    const [cv, c] = colorField(size, seed, [hex(0xb48a56), hex(0xd6b07a), hex(0xc99a62)], { patch: 0.5 });
    const w1 = fbm(size, 3, 3, seed + 21), w2 = fbm(size, 5, 2, seed + 33), g = noiseLayer(size, size >> 1, seed + 40), img = c.getImageData(0, 0, size, size), d = img.data, rel = new Float32Array(size * size);
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const i = y * size + x, ph = (y / size) * 26 + (w1[i] - 0.5) * 7 + Math.sin((x / size) * Math.PI * 4) * 0.5;
      const f = ph - Math.floor(ph), rip = f < 0.68 ? f / 0.68 : (1 - f) / 0.32, amp = smoothstep(0.3, 0.62, w2[i]);
      const k = 1 + (rip - 0.55) * 0.15 * amp + (g[i] - 0.5) * 0.13;
      d[i * 4] *= k; d[i * 4 + 1] *= k * 0.995; d[i * 4 + 2] *= k * 0.985;
      rel[i] = rip * amp * 0.8 + g[i] * 0.12 + w1[i] * 0.1;
    }
    c.putImageData(img, 0, 0);
    speckle(c, size, rng(seed + 5), 256, ['#8d6a42', '#e6cb9c', '#7a5c3c'], 0.6, 1.7, 0.7);
    return { cv, H: 0.05, lum: 0.12, relief: rel };
  },
  // Дно русла: растрескавшийся ил — многоугольные плитки с загнутыми краями
  clay(size, seed) {
    const [cv, c] = colorField(size, seed, [hex(0x9a7850), hex(0xbf9b6c), hex(0xa98660)], { patch: 0.6 });
    const r = rng(seed + 7), n = 11, P = [], wob = fbm(size, 9, 3, seed + 3), img = c.getImageData(0, 0, size, size), d = img.data, S = size / n, rel = new Float32Array(size * size);
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) P.push([(i + 0.15 + r() * 0.7) * S, (j + 0.15 + r() * 0.7) * S, 0.9 + r() * 0.2]);
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const k = y * size + x, wx = x + (wob[k] - 0.5) * S * 0.9, wy = y + (wob[(k + 977) % (size * size)] - 0.5) * S * 0.9, ci = Math.floor(wx / S), cj = Math.floor(wy / S);
      let a = 1e9, b = 1e9, tone = 1;
      for (let q = -2; q <= 2; q++) for (let p = -2; p <= 2; p++) {
        const ii = ci + p, jj = cj + q, pt = P[((jj % n) + n) % n * n + ((ii % n) + n) % n];
        const dx = pt[0] + Math.floor(ii / n) * size - wx, dy = pt[1] + Math.floor(jj / n) * size - wy, ds = Math.sqrt(dx * dx + dy * dy);
        if (ds < a) { b = a; a = ds; tone = pt[2]; } else if (ds < b) b = ds;
      }
      const e = (b - a) / S, v = tone * (e < 0.07 ? 0.42 + e * 3 : e < 0.2 ? 1.1 - (e - 0.07) * 0.9 : 0.98);
      d[k * 4] *= v; d[k * 4 + 1] *= v; d[k * 4 + 2] *= v;
      rel[k] = smoothstep(0.02, 0.1, e) * (0.75 + 0.25 * smoothstep(0.5, 0.12, e)) + wob[k] * 0.25;
    }
    c.putImageData(img, 0, 0);
    speckle(c, size, r, 512, ['#c9a97c', '#7d6040'], 0.6, 1.8, 0.6);
    return { cv, H: 0.055, lum: 0.1, relief: rel };
  },
  gravel(size, seed) {
    const [cv, c, n1] = colorField(size, seed, [hex(0x8f7350), hex(0xb79468), hex(0xa58a66)]);
    const r = rng(seed + 9);
    stones(c, size, r, 1700, ['#b59c74', '#957c5a', '#a68b64', '#846b4c', '#bfa67c'], 3.2, 'rgba(60,42,24,0.4)');
    speckle(c, size, r, 2000, ['#a98c64', '#6d573e', '#c9b088'], 0.5, 1.4, 0.8);
    return { cv, H: 0.06, lum: 0.7, relief: n1 };
  },
  ochre(size, seed) {
    const [cv, c] = colorField(size, seed, [hex(0x86643f), hex(0xc29a66), hex(0xa57c50)], { patch: 0.6 });
    const r = rng(seed + 11), img = c.getImageData(0, 0, size, size), d = img.data, w = fbm(size, 4, 4, seed + 2), rel = new Float32Array(size * size);
    // Слоистость песчаника
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const i = y * size + x, s = Math.sin(((y / size) * 14 + w[i] * 3.5) * Math.PI * 2), k = 1 + s * 0.09;
      d[i * 4] *= k; d[i * 4 + 1] *= k; d[i * 4 + 2] *= k; rel[i] = s * 0.35 + w[i];
    }
    c.putImageData(img, 0, 0);
    strokes(c, size, r, 100, ['rgba(70,46,26,0.9)'], 12, 50, 1.5, 3.2, 0.5);
    speckle(c, size, r, 1024, ['#d3b283', '#6f5335'], 0.6, 2, 0.6);
    return { cv, H: 0.12, lum: 0.35, relief: rel };
  },
};
// Слой земли: RGBA (в альфе высота) и сама высота — для карты уклонов
export function terrainLayer(kind, size, seed) {
  const { cv, H, lum, relief } = TERRAIN_RECIPES[kind](size, seed);
  const src = cv.getContext('2d').getImageData(0, 0, size, size).data, n = size * size, data = new Uint8Array(src.buffer.slice(0)), h = new Float32Array(n);
  let m = 0, s = 0;
  for (let i = 0; i < n; i++) { const v = (data[i * 4] * 0.3 + data[i * 4 + 1] * 0.59 + data[i * 4 + 2] * 0.11) / 255; h[i] = v; m += v; s += v * v; }
  m /= n; s = Math.sqrt(Math.max(1e-6, s / n - m * m));
  for (let i = 0; i < n; i++) h[i] = clamp(0.5 + (h[i] - m) / (s * 5), 0, 1) * lum + relief[i] * (1 - lum);
  const b = blur3(size, h);
  for (let i = 0; i < n; i++) data[i * 4 + 3] = clamp(b[i], 0, 1) * 255;
  return { data, h: b, H };
}
// Уклоны двух слоёв в одной текстуре: первый — в красном и зелёном, второй — в синем и альфе. tile — метров в повторе
export function slopePair(size, a, b, tile) {
  const d = new Uint8Array(size * size * 4);
  putSlopes(d, 0, size, a.h, a.H * size / (2 * tile));
  putSlopes(d, 2, size, b.h, b.H * size / (2 * tile));
  return d;
}

// Песчинки и крошка вблизи: яркость (красный), уклоны (зелёный, синий)
export function gritData(size) {
  const n = fbm(size, 20, 4, 771, 0.7), h = new Float32Array(size * size), v = new Float32Array(size * size), r = rng(772);
  for (let i = 0; i < h.length; i++) { h[i] = n[i] * 0.9; v[i] = 0.5 + (n[i] - 0.5) * 0.55; }
  pebbles(size, r, 2100, 1.5 * size / 512, 8.5 * size / 512, h, 0.4, (i, k, t) => { v[i] = lerp(v[i], 0.33 + t * 0.23 + k * 0.05, 0.7); });
  const d = new Uint8Array(size * size * 4), hb = blur3(size, h);
  putSlopes(d, 1, size, hb, size * 0.011);
  for (let i = 0; i < h.length; i++) d[i * 4] = clamp(v[i], 0, 1) * 255;
  for (let i = 0; i < h.length; i++) d[i * 4 + 3] = clamp(hb[i], 0, 1) * 255;
  return d;
}
// Четыре независимых шума: пятна грязи, потёки, тени облаков, мелкая рябь
export function noiseData(size) {
  const L = [fbm(size, 4, 5, 881, 0.55), fbm(size, 8, 5, 882, 0.6), fbm(size, 3, 4, 883, 0.45), fbm(size, 16, 4, 884, 0.6)], d = new Uint8Array(size * size * 4);
  L.forEach((n, q) => {
    let lo = 1, hi = 0;
    for (let i = 0; i < n.length; i++) { if (n[i] < lo) lo = n[i]; if (n[i] > hi) hi = n[i]; }
    for (let i = 0; i < n.length; i++) d[i * 4 + q] = clamp((n[i] - lo) / (hi - lo), 0, 1) * 255;
  });
  return d;
}

// ---------- Детали построек ----------
// Рецепт заполняет яркость v (0.5 — цвет вершины без изменений), высоту h (0..1) и маску второго цвета a.
// H — размах рельефа в долях размера повтора текстуры
const wrapI = (i, n) => ((i % n) + n) % n;
// Кладка: ряды разной высоты, блоки разной длины, кривые швы и скруглённые углы
function masonry(size, seed, o) {
  const r = rng(seed), wob = fbm(size, 7, 4, seed + 1), n = fbm(size, 9, 5, seed + 2, 0.6), fine = fbm(size, 48, 2, seed + 3), k1 = size / 256;
  const rows = [], N = o.rows;
  let acc = 0;
  for (let j = 0; j < N; j++) { const h = 1 + (r() - 0.5) * o.rowVar; rows.push(h); acc += h; }
  let y0 = 0;
  const R = rows.map((h, j) => {
    const y = y0, hh = (h / acc) * size, xs = [], off = o.brick ? (j % 2 ? 0.5 : 0) * (size / o.brick) + r() * 2 : r() * 40 * k1;
    y0 += hh;
    let x = 0;
    while (x < size - 1) { let w = o.brick ? size / o.brick : (o.wmin + r() * (o.wmax - o.wmin)) * k1; if (size - x - w < o.wmin * k1 * 0.8) w = size - x; xs.push([x, w, r(), r()]); x += w; }
    return { y, h: hh, off, xs };
  });
  const v = new Float32Array(size * size), h = new Float32Array(size * size), a = new Float32Array(size * size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const i = y * size + x, wy = wrapI(y + (wob[i] - 0.5) * o.warp * k1, size), row = R.find((q) => wy >= q.y && wy < q.y + q.h) || R[N - 1];
    const wx = wrapI(x + row.off + (wob[(i + 7919) % wob.length] - 0.5) * o.warp * k1, size);
    let b = row.xs[row.xs.length - 1];
    for (const q of row.xs) if (wx < q[0] + q[1]) { b = q; break; }
    // Расстояние до края блока со скруглёнными углами
    const rad = o.round * k1, ex = Math.min(wx - b[0], b[0] + b[1] - wx), ey = Math.min(wy - row.y, row.y + row.h - wy);
    const e = ex < rad && ey < rad ? rad - Math.hypot(rad - ex, rad - ey) : Math.min(ex, ey), J = o.joint * k1, chip = (n[i] - 0.5) * o.chip * k1;
    const in_ = smoothstep(J * 0.55, J * 1.6, e + chip), tone = o.tone[0] + b[2] * (o.tone[1] - o.tone[0]) - (b[3] < 0.08 ? 0.12 : 0);
    v[i] = lerp(0.46 + (fine[i] - 0.5) * 0.3, tone + (n[i] - 0.5) * o.rough + (fine[i] - 0.5) * 0.16, in_);
    h[i] = in_ * (0.8 + b[3] * 0.2) + (n[i] - 0.5) * 0.35 * in_ + (fine[i] - 0.5) * 0.12;
    a[i] = 1 - in_;
  }
  return { v, h, a, H: o.H };
}
const DETAIL_RECIPES = {
  stone: (size, seed) => masonry(size, seed, { rows: 8, rowVar: 0.55, wmin: 34, wmax: 92, warp: 7, round: 7, joint: 2.6, chip: 6, tone: [0.4, 0.62], rough: 0.42, H: 0.012 }),
  brick: (size, seed) => masonry(size, seed, { rows: 16, rowVar: 0, brick: 4, wmin: 20, wmax: 60, warp: 2.4, round: 2.6, joint: 1.5, chip: 3.4, tone: [0.36, 0.62], rough: 0.3, H: 0.0075 }),
  // Доски: волокна, сучки, щели, шляпки гвоздей; второй цвет — серое выветренное дерево
  wood(size, seed) {
    const r = rng(seed), k1 = size / 256, n = fbm(size, 4, 4, seed + 3), g = noiseLayer(size, 64, seed), g2 = noiseLayer(size, size >> 1, seed + 5), m = fbm(size, 3, 4, seed + 8);
    const v = new Float32Array(size * size), h = new Float32Array(size * size), a = new Float32Array(size * size), planks = [];
    let x = 0;
    while (x < size - 2) { let w = (30 + r() * 26) * k1; if (size - x - w < 24 * k1) w = size - x; planks.push({ x, w, b: 0.42 + r() * 0.16, o: r() * 99, end: r() * size, kx: r() * w, ky: r() * size, kr: (3 + r() * 4) * k1, knot: r() < 0.55 }); x += w; }
    for (const p of planks) for (let q = Math.floor(p.x); q < Math.min(size, Math.ceil(p.x + p.w)); q++) for (let y = 0; y < size; y++) {
      const i = y * size + q, k = q - p.x, e = Math.min(k, p.w - k), dy = Math.min(Math.abs(y - p.end), size - Math.abs(y - p.end));
      let u = q / k1 + n[wrapI(y, size) * size + q] * 26, kn = 0;
      if (p.knot) { const kx = k - p.kx, ky = Math.min(Math.abs(y - p.ky), size - Math.abs(y - p.ky)) * 0.55, d = Math.hypot(kx, ky) / p.kr; kn = Math.exp(-d * d * 0.9); u += 9 * Math.exp(-d * 0.55) * Math.sign(kx || 1); }
      const grain = Math.sin(u * 0.95 + p.o) * 0.5 + Math.sin(u * 2.3 + p.o * 2) * 0.3, fib = g[wrapI(y >> 3, size) * size + q] - 0.5, fine = g2[wrapI(y >> 2, size) * size + q] - 0.5;
      const gap = Math.min(smoothstep(0.6 * k1, 2 * k1, e), smoothstep(0.3 * k1, 1.6 * k1, dy));
      v[i] = lerp(0.14, p.b + grain * 0.06 + fib * 0.14 + fine * 0.12 + (n[i] - 0.5) * 0.16 - kn * 0.2, gap);
      h[i] = gap * (0.85 + (p.b - 0.5)) + grain * 0.05 + fine * 0.1 - kn * 0.08;
      a[i] = clamp((m[i] - 0.42) * 2.4 + fib * 0.7, 0, 0.8) * gap;
    }
    // Гвозди у торцов досок
    for (const p of planks) for (const s of [-1, 1]) for (const f of [0.25, 0.75]) {
      const cx = p.x + p.w * f, cy = p.end + s * 7 * k1;
      for (let dy = -3 * k1; dy <= 3 * k1; dy++) for (let dx = -3 * k1; dx <= 3 * k1; dx++) { const d = Math.hypot(dx, dy) / (1.7 * k1); if (d < 1) { const i = wrapI(Math.round(cy + dy), size) * size + wrapI(Math.round(cx + dx), size); v[i] = 0.2; h[i] += 0.25 * (1 - d); } }
    }
    return { v, h, a, H: 0.008 };
  },
  // Черепица внахлёст: выпуклые плитки, тень под нижним краем; второй цвет — мох и копоть
  roof(size, seed) {
    const n = fbm(size, 8, 4, seed), m = fbm(size, 4, 4, seed + 6, 0.6), r = rng(seed), rh = size / 12, tw = size / 8, t = [];
    for (let i = 0; i < 96; i++) t.push([0.4 + r() * 0.22, (r() - 0.5) * 0.12, r() < 0.04 ? 1 : 0]);
    const v = new Float32Array(size * size), h = new Float32Array(size * size), a = new Float32Array(size * size);
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const i = y * size + x, row = Math.floor(y / rh), off = row % 2 ? tw / 2 : 0, xx = (x + off) % size, col = Math.floor(xx / tw), lx = (xx - col * tw) / tw, q = t[(row * 8 + col) % 96];
      const cur = Math.abs(lx - 0.5) * 2, ly = clamp((y - row * rh) / rh + q[1] * 0.5, 0, 1), lip = 1 - 0.12 * (1 - cur * cur);
      const low = ly > lip ? 1 : 0, side = smoothstep(0.02, 0.07, Math.min(lx, 1 - lx));
      v[i] = (q[0] * (0.82 + 0.25 * ly) + (n[i] - 0.5) * 0.26) * (low ? 0.45 : 1) * (0.7 + 0.3 * side) * (q[2] ? 0.4 : 1);
      h[i] = low ? 0.1 : (0.35 + ly * 0.5 + Math.sqrt(Math.max(0, 1 - cur * cur)) * 0.25) * (q[2] ? 0.3 : 1) * (0.75 + 0.25 * side) + (n[i] - 0.5) * 0.08;
      a[i] = clamp((m[i] - 0.52) * 4 + (low ? 0.4 : 0) - side * 0.15, 0, 0.75);
    }
    return { v, h, a, H: 0.013 };
  },
  cloth(size, seed) {
    const n = fbm(size, 5, 4, seed), w = fbm(size, 8, 4, seed + 4), v = new Float32Array(size * size), h = new Float32Array(size * size), a = new Float32Array(size * size);
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const i = y * size + x, weave = ((x + (y & 1) * 2) % 4 < 2 ? 0.03 : -0.03) + ((y % 4) < 2 ? 0.018 : -0.018), fold = 1 - Math.abs(w[i] - 0.5) * 5;
      v[i] = 0.5 + weave + (n[i] - 0.5) * 0.3 + clamp(fold, 0, 1) * 0.05;
      h[i] = weave * 1.6 + clamp(fold, 0, 1) * 0.5 + n[i] * 0.4;
      if (y % (size >> 2) < 2) { v[i] *= 0.75; h[i] -= 0.3; }
      a[i] = clamp((n[i] - 0.6) * 3, 0, 0.5);
    }
    return { v, h, a, H: 0.006 };
  },
  // Крашеный металл: вмятины, царапины, сколы краски до ржавчины и потёки от них
  metal(size, seed) {
    const n = fbm(size, 5, 5, seed), m = fbm(size, 24, 3, seed + 5), q = fbm(size, 7, 5, seed + 9, 0.65), [cv, c] = canvasOf(size, true), r = rng(seed + 1);
    c.fillStyle = '#808080'; c.fillRect(0, 0, size, size);
    strokes(c, size, r, 240, ['rgba(235,235,235,0.8)', 'rgba(50,50,50,0.8)'], 5, 34, 0.9, 3.2, 0.5);
    const s = c.getImageData(0, 0, size, size).data, v = new Float32Array(size * size), h = new Float32Array(size * size), a = new Float32Array(size * size);
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const i = y * size + x, scr = s[i * 4] / 255 - 0.5, chip = smoothstep(0.645, 0.665, q[i]);
      let run = 0;
      for (let d = 1; d <= 5; d++) run = Math.max(run, smoothstep(0.65, 0.7, q[wrapI(y - d * (size >> 6), size) * size + x]) * (1 - d / 6)); // потёк ниже скола
      v[i] = 0.5 + (n[i] - 0.5) * 0.36 + (m[i] - 0.5) * 0.12 + scr * 0.3 - chip * 0.06;
      h[i] = 0.6 + (n[i] - 0.5) * 0.5 + scr * 0.2 - chip * 0.22 + (m[i] - 0.5) * 0.08;
      a[i] = clamp(chip * (0.65 + m[i] * 0.5) + run * 0.4, 0, 0.95);
    }
    return { v, h, a, H: 0.004 };
  },
  // Бетон: следы досок опалубки, раковины, трещины, ржавые потёки
  concrete(size, seed) {
    const n = fbm(size, 6, 5, seed), f = fbm(size, 40, 3, seed + 2), st = noiseLayer(size, 32, seed + 4), w = fbm(size, 3, 4, seed + 6), r = rng(seed), k1 = size / 256, bh = size / 6;
    const v = new Float32Array(size * size), h = new Float32Array(size * size), a = new Float32Array(size * size), b = [];
    for (let i = 0; i < 6; i++) b.push((r() - 0.5) * 0.08);
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const i = y * size + x, row = Math.floor(y / bh), e = Math.min(y - row * bh, (row + 1) * bh - y), seam = smoothstep(0.4 * k1, 1.8 * k1, e), crack = smoothstep(0.012, 0.003, Math.abs(w[i] - 0.5)) * smoothstep(0.5, 0.62, n[(i + 5003) % n.length]);
      v[i] = 0.5 + b[row] + (n[i] - 0.5) * 0.34 + (f[i] - 0.5) * 0.16 - (1 - seam) * 0.1 - crack * 0.22;
      h[i] = 0.6 + b[row] * 1.6 + (n[i] - 0.5) * 0.35 + (f[i] - 0.5) * 0.22 - (1 - seam) * 0.3 - crack * 0.5;
      a[i] = clamp((st[(wrapI(y >> 4, size)) * size + x] - 0.62) * 2 + (n[i] - 0.6) * 1.5, 0, 0.6);
    }
    for (let q = 0; q < 190; q++) {
      const cx = r() * size, cy = r() * size, rad = (0.8 + r() * r() * 3) * k1;
      for (let dy = -4 * k1; dy <= 4 * k1; dy++) for (let dx = -4 * k1; dx <= 4 * k1; dx++) { const d = Math.hypot(dx, dy) / rad; if (d < 1) { const i = wrapI(Math.floor(cy + dy), size) * size + wrapI(Math.floor(cx + dx), size); v[i] = 0.3; h[i] -= 0.6 * Math.sqrt(1 - d * d); } }
    }
    return { v, h, a, H: 0.007 };
  },
  // Кора: продольные борозды, которые сходятся и расходятся; второй цвет — мох и лишайник
  bark(size, seed) {
    const w = fbm(size, 4, 4, seed + 2), m = fbm(size, 5, 4, seed + 7, 0.6), f = noiseLayer(size, size >> 1, seed + 5), v = new Float32Array(size * size), h = new Float32Array(size * size), a = new Float32Array(size * size);
    const g1 = noiseLayer(size, 32, seed), g2 = noiseLayer(size, 64, seed + 1);
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const i = y * size + x, wx = wrapI(Math.round(x + (w[i] - 0.5) * size * 0.16), size), yy = wrapI(y >> 3, size) * size, y2 = wrapI(y >> 2, size) * size;
      const ridge = 1 - Math.abs(g1[yy + wx] - 0.5) * 3.2, cr = smoothstep(0.1, 0.6, ridge) * 0.7 + (g2[y2 + wx] - 0.5) * 0.5;
      v[i] = 0.34 + cr * 0.32 + (w[i] - 0.5) * 0.2 + (f[i] - 0.5) * 0.1;
      h[i] = cr + (f[i] - 0.5) * 0.12;
      a[i] = clamp((m[i] - 0.55) * 4, 0, 0.7);
    }
    return { v, h, a, H: 0.018 };
  },
  // Валун: сколы и трещины, зернистая поверхность; второй цвет — пятна лишайника
  boulder(size, seed) {
    const n = fbm(size, 4, 6, seed), w = fbm(size, 3, 4, seed + 3), f = fbm(size, 34, 3, seed + 5), m = fbm(size, 7, 5, seed + 9, 0.6), v = new Float32Array(size * size), h = new Float32Array(size * size), a = new Float32Array(size * size);
    for (let i = 0; i < v.length; i++) {
      const j = (i + 7919) % v.length, step = Math.floor(n[i] * 9) / 9, chip = smoothstep(0, 0.35, (n[i] * 9) % 1), cr = smoothstep(0.016, 0.003, Math.abs(w[i] - 0.5)) * smoothstep(0.45, 0.6, n[j]);
      v[i] = 0.5 + (w[j] - 0.5) * 0.34 + (f[i] - 0.5) * 0.24 + (chip - 0.6) * 0.07 - cr * 0.24;
      h[i] = step * 0.75 + chip * 0.09 + n[i] * 0.3 + (f[i] - 0.5) * 0.16 - cr * 0.3;
      a[i] = clamp((m[i] - 0.56) * 5, 0, 0.75);
    }
    return { v, h, a, H: 0.03 };
  },
  leaves(size, seed) {
    const n = fbm(size, 16, 4, seed), m = fbm(size, 4, 3, seed + 9), v = new Float32Array(size * size), a = new Float32Array(size * size);
    for (let i = 0; i < v.length; i++) v[i] = 0.32 + smoothstep(0.35, 0.65, n[i]) * 0.42 + (m[i] - 0.5) * 0.25;
    return { v, h: n, a, H: 0.012 };
  },
  // Глиняная обмазка: соломинки, трещины и места, где штукатурка отвалилась и виден сырцовый кирпич
  adobe(size, seed) {
    const n = fbm(size, 5, 5, seed), m = fbm(size, 4, 6, seed + 4, 0.62), q = fbm(size, 22, 3, seed + 8), lim = m.slice().sort()[Math.floor(m.length * 0.955)], r = rng(seed), rh = size / 10, bw = size / 5, k1 = size / 512;
    const v = new Float32Array(size * size), h = new Float32Array(size * size), a = new Float32Array(size * size);
    const [cv, c] = canvasOf(size, true);
    c.fillStyle = '#808080'; c.fillRect(0, 0, size, size);
    strokes(c, size, r, 900, ['rgba(255,255,255,0.5)', 'rgba(40,40,40,0.5)'], 4, 13, 1.1, 3.2, 0.45);
    // Трещины: ломаная линия, которая почти не сворачивает
    c.lineJoin = 'round';
    for (let k = 0; k < 7; k++) {
      let x = r() * size, y = r() * size, ang = Math.PI / 2 + (r() - 0.5) * 1.6; const pts = [[x, y]];
      for (let j = 0; j < 9; j++) { ang += (r() - 0.5) * 0.9; const L = size * (0.018 + r() * 0.03); x += Math.cos(ang) * L; y += Math.sin(ang) * L; pts.push([x, y]); }
      const x0 = pts[0][0], y0 = pts[0][1];
      wrapDraw(size, x0, y0, size * 0.5, (px, py) => {
        for (const [w, col] of [[3.2, 'rgba(255,255,255,0.10)'], [1.3, 'rgba(25,25,25,0.6)']]) {
          c.strokeStyle = col; c.lineWidth = w * k1; c.beginPath();
          pts.forEach(([qx, qy], j) => (j ? c.lineTo(qx - x0 + px, qy - y0 + py) : c.moveTo(px, py))); c.stroke();
        }
      });
    }
    const s = c.getImageData(0, 0, size, size).data;
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const i = y * size + x, row = Math.floor(y / rh), lx = (x + (row % 2 ? bw / 2 : 0)) % bw, ly = y - row * rh, fell = smoothstep(lim, lim + 0.012, m[i]);
      const e = Math.min(lx, bw - lx, ly, rh - ly), joint = smoothstep(size / 160, size / 60, e), ink = s[i * 4] / 255 - 0.5;
      v[i] = lerp(0.53 + (n[i] - 0.5) * 0.34 + (q[i] - 0.5) * 0.14 + ink * 0.9, 0.3 + joint * 0.16 + (q[i] - 0.5) * 0.3, fell);
      h[i] = lerp(1 + (n[i] - 0.5) * 0.7 + (q[i] - 0.5) * 0.12 + ink * 0.35, joint * 0.35 + (q[i] - 0.5) * 0.2, fell);
      a[i] = fell * (0.5 + joint * 0.4);
    }
    return { v, h, a, H: 0.011 };
  },
  // Выветренный песчаник: слои, каверны и потёки
  sandstone(size, seed) {
    const n = fbm(size, 4, 5, seed), w = fbm(size, 3, 3, seed + 6), p = fbm(size, 26, 3, seed + 9), v = new Float32Array(size * size), h = new Float32Array(size * size), a = new Float32Array(size * size);
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const i = y * size + x, pit = smoothstep(0.66, 0.8, p[i]) * smoothstep(0.42, 0.62, w[i]), lay = Math.sin(((y / size) * 17 + w[i] * 1.6) * Math.PI * 2);
      v[i] = 0.53 + (n[i] - 0.5) * 0.46 + (p[i] - 0.5) * 0.12 + lay * 0.014 - pit * 0.2;
      h[i] = 0.7 + (n[i] - 0.5) * 0.6 + (p[i] - 0.5) * 0.25 + lay * 0.06 - pit * 0.6;
      a[i] = clamp((n[(i + 3001) % n.length] - 0.55) * 3, 0, 0.6);
    }
    return { v, h, a, H: 0.01 };
  },
  // Солома: перепутанные стебли, больше сверху вниз
  hay(size, seed) {
    const [cv, c] = canvasOf(size, true), r = rng(seed), n = fbm(size, 4, 4, seed + 1), v = new Float32Array(size * size), h = new Float32Array(size * size), a = new Float32Array(size * size);
    c.fillStyle = '#4a4a4a'; c.fillRect(0, 0, size, size);
    strokes(c, size, r, 2600, ['#2c2c2c', '#6a6a6a', '#8c8c8c', '#a8a8a8'], 18, 60, 2.4, 0.8, 0.9);
    strokes(c, size, r, 1100, ['#5a5a5a', '#b4b4b4', '#d0d0d0'], 14, 46, 1.8, 3.2, 0.9);
    const s = c.getImageData(0, 0, size, size).data;
    for (let i = 0; i < v.length; i++) { const q = s[i * 4] / 255; v[i] = 0.16 + q * 0.62 + (n[i] - 0.5) * 0.3; h[i] = q + n[i] * 0.4; }
    return { v, h, a, H: 0.022 };
  },
  // Сукно: саржевое плетение и складки
  fabric(size, seed) {
    const n = fbm(size, 8, 4, seed), v = new Float32Array(size * size), h = new Float32Array(size * size), a = new Float32Array(size * size);
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const i = y * size + x, q = (x + y) % 4, tw = q < 2 ? 0.03 : -0.03;
      v[i] = 0.5 + tw + (n[i] - 0.5) * 0.22; h[i] = (q === 0 || q === 1 ? 0.3 : 0) + n[i];
    }
    return { v, h, a, H: 0.006 };
  },
};
// Готовая деталь: яркость, уклоны по двум осям, маска второго цвета
export function detailData(kind, size, seed) {
  const { v, h, a, H } = DETAIL_RECIPES[kind](size, seed), d = new Uint8Array(size * size * 4);
  putSlopes(d, 1, size, kind === 'fabric' ? h : blur3(size, h), H * size / 2);
  for (let i = 0; i < v.length; i++) { d[i * 4] = clamp(v[i], 0, 1) * 255; d[i * 4 + 3] = clamp(a[i], 0, 1) * 255; }
  return d;
}

// ---------- Листва и трава ----------
// Текстура с вырезанным фоном: под прозрачными местами — цвет соседних листьев (иначе по краю шла бы чёрная кайма),
// а в уменьшенных копиях прозрачность подправлена так, чтобы доля непрозрачных пикселей не падала
function cutoutTex(cv, ref, cells = 1) {
  const S = cv.width, src = cv.getContext('2d').getImageData(0, 0, S, S).data;
  // Холст перевёрнут по вертикали относительно развёртки
  let cur = new Float32Array(S * S * 4);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) { const a = (y * S + x) * 4, b = ((S - 1 - y) * S + x) * 4, k = src[b + 3] / 255; cur[a] = src[b] * k; cur[a + 1] = src[b + 1] * k; cur[a + 2] = src[b + 2] * k; cur[a + 3] = k; }
  const mips = [], cover = [];
  for (let size = S, level = 0; size >= 1; size >>= 1, level++) {
    if (level) {
      const n = new Float32Array(size * size * 4), w = size * 2;
      for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) for (let q = 0; q < 4; q++) {
        const a = (y * 2 * w + x * 2) * 4 + q; n[(y * size + x) * 4 + q] = (cur[a] + cur[a + 4] + cur[a + w * 4] + cur[a + w * 4 + 4]) / 4;
      }
      cur = n;
    }
    // Каждая ячейка атласа считается сама по себе
    const C = Math.min(cells, size), cs = size / C, out = new Uint8Array(size * size * 4);
    for (let cy = 0; cy < C; cy++) for (let cx = 0; cx < C; cx++) {
      let R = 0, G = 0, B = 0, A = 0, cnt = 0; const al = [];
      for (let y = cy * cs; y < (cy + 1) * cs; y++) for (let x = cx * cs; x < (cx + 1) * cs; x++) { const i = (y * size + x) * 4; R += cur[i]; G += cur[i + 1]; B += cur[i + 2]; A += cur[i + 3]; if (cur[i + 3] > ref) cnt++; if (level) al.push(cur[i + 3]); }
      A = A || 1; R /= A; G /= A; B /= A;
      let k = 1;
      const id = cy * cells + cx;
      if (!level) cover[id] = cnt / (cs * cs);
      else if (cs > 2) { al.sort((p, q) => q - p); const t = al[Math.min(al.length - 1, Math.floor(cover[id] * al.length))]; k = clamp(ref / Math.max(t, 0.02), 1, 4); }
      for (let y = cy * cs; y < (cy + 1) * cs; y++) for (let x = cx * cs; x < (cx + 1) * cs; x++) {
        const i = (y * size + x) * 4, a = cur[i + 3], f = Math.min(1, a * 4);
        out[i] = lerp(R, a > 0 ? cur[i] / a : R, f); out[i + 1] = lerp(G, a > 0 ? cur[i + 1] / a : G, f); out[i + 2] = lerp(B, a > 0 ? cur[i + 2] / a : B, f); out[i + 3] = Math.min(1, a * k) * 255;
      }
    }
    mips.push({ data: out, width: size, height: size });
  }
  const t = new THREE.DataTexture(mips[0].data, S, S);
  t.mipmaps = mips; t.generateMipmaps = false;
  t.colorSpace = THREE.SRGBColorSpace;
  t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter;
  t.anisotropy = 4;
  t.needsUpdate = true;
  return t;
}
// Светлые листья или хвоя на прозрачном фоне: оттенок задаёт цвет экземпляра дерева
export function foliageTexture(kind, S = 512) {
  const [cv, c] = canvasOf(S, true), r = rng(kind === 'needles' ? 71 : 37), K = S / 256;
  if (kind === 'palm') {
    // Перистый лист: внизу текстуры — черешок, вверху — кончик; узкие доли свисают к концу
    c.lineCap = 'round';
    for (let i = 0; i < 104; i++) {
      const t = i / 104, y = S * (0.985 - t * 0.93), sd = i % 2 ? 1 : -1, L = S * 0.49 * Math.pow(Math.sin(Math.PI * Math.min(1, 0.1 + t * 0.94)), 0.55) * (0.88 + r() * 0.14);
      if (t < 0.05) continue;
      const up = S * (0.1 + t * 0.1), g = 170 + r() * 75;
      c.fillStyle = `rgb(${g * (0.86 + r() * 0.12)},${g},${g * 0.66})`;
      c.beginPath(); c.moveTo(S / 2, y + 2.6 * K); c.quadraticCurveTo(S / 2 + sd * L * 0.55, y - up * 0.62, S / 2 + sd * L, y - up); c.quadraticCurveTo(S / 2 + sd * L * 0.5, y - up * 0.3, S / 2, y - 2.6 * K); c.fill();
    }
    c.strokeStyle = '#d8c98a'; c.lineWidth = 5 * K; c.beginPath(); c.moveTo(S / 2, S); c.lineTo(S / 2, S * 0.5); c.stroke();
    c.lineWidth = 2.6 * K; c.beginPath(); c.moveTo(S / 2, S * 0.5); c.lineTo(S / 2, S * 0.05); c.stroke();
  } else if (kind === 'needles') {
    // Еловая лапа: ось сверху вниз, от неё в стороны веточки, все густо покрыты хвоей
    c.lineCap = 'round';
    const twig = (x0, y0, x1, y1, nl, dark) => {
      const len = Math.hypot(x1 - x0, y1 - y0), ang = Math.atan2(y1 - y0, x1 - x0), n = Math.max(6, Math.round(len / (2.1 * K)));
      c.strokeStyle = '#7d6a4e'; c.lineWidth = 2.2 * K; c.beginPath(); c.moveTo(x0, y0); c.lineTo(x1, y1); c.stroke();
      for (let i = 0; i < n * 2; i++) {
        const t = i / (n * 2), px = x0 + (x1 - x0) * t, py = y0 + (y1 - y0) * t, sd = i % 2 ? 1 : -1, na = ang + sd * (0.55 + r() * 0.5), L = nl * (1 - t * 0.45) * (0.8 + r() * 0.4), g = (150 + r() * 95) * dark;
        c.strokeStyle = `rgb(${g * 0.84},${g},${g * 0.78})`; c.lineWidth = 1.7 * K;
        c.beginPath(); c.moveTo(px, py); c.lineTo(px + Math.cos(na) * L, py + Math.sin(na) * L); c.stroke();
      }
    };
    for (let k = 0; k < 3; k++) {
      const x0 = S * (0.5 + (k - 1) * 0.27), y0 = S * (0.02 + r() * 0.05), y1 = S * (0.84 + r() * 0.12), lean = (r() - 0.5) * S * 0.1;
      for (let i = 0; i < 17; i++) {
        const t = 0.03 + (i / 17) * 0.9, sd = i % 2 ? 1 : -1, px = x0 + lean * t, py = y0 + (y1 - y0) * t, L = S * 0.2 * (1 - t * 0.55) * (0.8 + r() * 0.4), a = Math.PI / 2 - sd * (0.85 + r() * 0.35);
        twig(px, py, px + Math.cos(a) * L, py + Math.sin(a) * L, S * 0.05, 0.8 + r() * 0.2);
      }
      twig(x0, y0, x0 + lean, y1, S * 0.055, 1);
    }
  } else {
    // Ветка с листьями: веточки от центра, вдоль них листья с жилкой; ближние светлее дальних
    c.lineCap = 'round';
    const leaf = (x, y, rot, l, g) => {
      c.save(); c.translate(x, y); c.rotate(rot);
      c.fillStyle = `rgb(${g * 0.92},${g},${g * 0.74})`;
      c.beginPath(); c.moveTo(0, 0); c.bezierCurveTo(l * 0.25, -l * 0.42, l * 0.72, -l * 0.3, l, 0); c.bezierCurveTo(l * 0.72, l * 0.3, l * 0.25, l * 0.42, 0, 0); c.fill();
      c.fillStyle = 'rgba(40,55,20,0.16)'; c.beginPath(); c.moveTo(0, 0); c.bezierCurveTo(l * 0.25, l * 0.42, l * 0.72, l * 0.3, l, 0); c.closePath(); c.fill();
      c.strokeStyle = 'rgba(245,250,215,0.4)'; c.lineWidth = 0.8 * K; c.beginPath(); c.moveTo(0, 0); c.lineTo(l * 0.92, 0); c.stroke();
      c.restore();
    };
    for (let pass = 0; pass < 2; pass++) for (let k = 0; k < 15; k++) {
      let a = (k / 15) * Math.PI * 2 + r() * 0.5, x = S / 2 + (r() - 0.5) * S * 0.2, y = S / 2 + (r() - 0.5) * S * 0.2; const L = S * (0.3 + r() * 0.16);
      c.strokeStyle = '#7a6a48'; c.lineWidth = 1.8 * K;
      for (let i = 0; i < 9; i++) {
        const nx = x + Math.cos(a) * L / 9, ny = y + Math.sin(a) * L / 9;
        c.beginPath(); c.moveTo(x, y); c.lineTo(nx, ny); c.stroke();
        x = nx; y = ny; a += (r() - 0.5) * 0.5;
        if (x < 14 * K || y < 14 * K || x > S - 14 * K || y > S - 14 * K) break;
        for (const sd of [-1, 1]) leaf(x, y, a + sd * (0.7 + r() * 0.5), (8.5 + r() * 6) * K, (pass ? 185 : 140) + r() * 65);
      }
      leaf(x, y, a, 12 * K, 235);
    }
  }
  return cutoutTex(cv, 0.5);
}

// Атлас травяного покрова 2×2: 0 — трава, 1 — высокая трава с метёлками, 2 — цветы (маки, ромашки, васильки),
// 3 — папоротник. Зимой и в пустыне вместо цветов и папоротника — репейник и голые прутья
// Полотнище: яркость ткани в красном канале, рисунок (светлым по цвету команды) — в зелёном. label — буква точки
export function bannerTex(label) {
  const W = 256, H = 160, cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const c = cv.getContext('2d', { willReadFrequently: true }), r = rng(40 + (label ? label.charCodeAt(0) : 0));
  c.fillStyle = '#000'; c.fillRect(0, 0, W, H);
  c.fillStyle = '#fff'; c.fillRect(0, 12, W, 9); c.fillRect(0, H - 21, W, 9);
  c.lineWidth = 7; c.strokeStyle = '#fff'; c.beginPath(); c.moveTo(W / 2, H / 2 - 52); c.lineTo(W / 2 + 60, H / 2); c.lineTo(W / 2, H / 2 + 52); c.lineTo(W / 2 - 60, H / 2); c.closePath(); c.stroke();
  if (label) { c.font = '700 54px Georgia, serif'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(label, W / 2, H / 2 + 3); }
  else for (const s of [-1, 1]) { c.save(); c.translate(W / 2, H / 2); c.rotate(s * 0.72); c.fillRect(-3.5, -30, 7, 56); c.fillRect(-11, 12, 22, 5); c.restore(); }
  const im = c.getImageData(0, 0, W, H), d = im.data, n = fbm(256, 5, 5, 71), g = fbm(256, 40, 2, 72);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = (y * W + x) * 4, m = d[i] / 255, q = y * 256 + x, weave = ((x % 3) + (y % 3)) * 0.012;
    d[i] = clamp(0.8 + (n[q] - 0.5) * 0.45 + (g[q] - 0.5) * 0.14 - weave - (x < 6 || x > W - 4 || y < 3 || y > H - 4 ? 0.16 : 0), 0, 1) * 255;
    d[i + 1] = m * clamp(0.9 + (g[q] - 0.5) * 0.7, 0, 1) * 255; d[i + 2] = 0; d[i + 3] = 255;
  }
  // Пара дырок от пуль
  for (let k = 0; k < 4; k++) { const hx = 30 + r() * (W - 50), hy = 28 + r() * (H - 56), R = 1.5 + r() * 2.5; for (let y = -4; y <= 4; y++) for (let x = -4; x <= 4; x++) if (x * x + y * y < R * R) d[((Math.round(hy) + y) * W + Math.round(hx) + x) * 4 + 3] = 0; }
  c.putImageData(im, 0, 0);
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.NoColorSpace; t.anisotropy = 4;
  return t;
}
export function grassAtlas(dry, S = 512) {
  const [cv, c] = canvasOf(S * 2, true), r = rng(dry ? 91 : 19), K = S / 256;
  const cols = dry ? ['#bfae84', '#a8966a', '#d2c296', '#94825a'] : ['#d8e0a8', '#c2cc8a', '#e4e6b4', '#aab877', '#cfd59a'];
  // Травинка: тонкая, изогнутая дугой; растёт из середины пучка и клонится наружу
  const blade = (x0, h, lean, w, col) => {
    c.fillStyle = col;
    const b = dry ? 1 : 0.4;
    c.beginPath(); c.moveTo(x0 - w * b, S);
    c.quadraticCurveTo(x0 + lean * 0.16 - w * 0.75, S - h * 0.62, x0 + lean, S - h);
    c.quadraticCurveTo(x0 + lean * 0.16 + w * 1.05, S - h * 0.58, x0 + w * b, S);
    c.closePath(); c.fill();
  };
  const tuft = (n, h0, h1, wid, pal, spread = 0.2) => {
    for (let i = 0; i < n; i++) {
      const q = (r() + r() + r()) / 1.5 - 1, x0 = S * (0.5 + q * spread), h = S * (h0 + r() * (h1 - h0)) * (1 - Math.abs(q) * 0.25);
      blade(x0, h, clamp(q * S * 0.42 + (r() - 0.5) * S * 0.3, -x0 + S * 0.03, S * 0.97 - x0), (wid * (0.6 + r() * 0.8)) * K, pal[Math.floor(r() * pal.length)]);
    }
  };
  // Ячейка (cx, cy) в координатах текстуры: низ ячейки — земля
  const cell = (cx, cy, draw, shade = 0.5) => {
    c.save();
    c.beginPath(); c.rect(cx * S, (1 - cy) * S, S, S); c.clip();
    c.translate(cx * S, (1 - cy) * S);
    draw();
    const g = c.createLinearGradient(0, S * 0.35, 0, S);
    g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, `rgba(20,18,6,${shade})`);
    c.globalCompositeOperation = 'source-atop';
    c.fillStyle = g; c.fillRect(0, 0, S, S);
    c.restore();
  };
  cell(0, 0, () => {
    if (dry) return tuft(44, 0.35, 0.95, 1.5, cols);
    // Луговая трава: стебли ровно по всей ширине, соседние пучки сливаются в сплошной покров
    for (let i = 0; i < 112; i++) {
      const u = (i + r()) / 112, x0 = S * (0.05 + 0.9 * u), edge = 0.55 + 0.45 * Math.sin(u * Math.PI), h = S * (0.3 + 0.62 * Math.pow(r(), 1.3)) * edge;
      blade(x0, h, clamp((r() - 0.5) * S * 0.42, -x0 + S * 0.02, S * 0.98 - x0), (1.1 + r() * 1.2) * K, cols[Math.floor(r() * cols.length)]);
    }
  }, dry ? 0.28 : 0.24);
  cell(1, 0, () => {
    // Высокие стебли с метёлками
    for (let i = 0; i < (dry ? 15 : 24); i++) {
      const x0 = S * (0.36 + r() * 0.28), h = S * (0.66 + r() * 0.3), lean = (r() - 0.5) * S * 0.5, tx = clamp(x0 + lean, S * 0.06, S * 0.94);
      blade(x0, h, tx - x0, (0.8 + r() * 0.7) * K, cols[Math.floor(r() * cols.length)]);
      if (r() < 0.75) for (let k = 0; k < 15; k++) {
        const t = k / 15, u = 1 - t * 0.24, px = x0 + (tx - x0) * (0.32 * u * (1 - u) + u * u);
        c.fillStyle = dry ? (k % 3 ? '#c4bfae' : '#a8a18e') : (k % 3 ? '#c6c9ba' : '#a9ad9a');
        c.beginPath(); c.ellipse(px + (k % 2 ? 2.2 : -2.2) * K, S - h * (2 * u - u * u) + (k % 2) * K, 1.5 * K, 3.6 * K, k % 2 ? 0.5 : -0.5, 0, Math.PI * 2); c.fill();
      }
    }
    tuft(dry ? 16 : 34, 0.25, 0.55, 1.7, cols);
  });
  cell(0, 1, () => {
    if (dry) {
      // Репейник и сухие зонтики
      tuft(12, 0.15, 0.4, 1.4, cols);
      for (let i = 0; i < 8; i++) {
        const x0 = S * (0.38 + r() * 0.24), h = S * (0.45 + r() * 0.42), lean = clamp((r() - 0.5) * S * 0.6, -S * 0.3, S * 0.3), bx = x0 + lean, by = S - h;
        c.strokeStyle = '#8a7650'; c.lineWidth = 1.7 * K;
        c.beginPath(); c.moveTo(x0, S); c.quadraticCurveTo(x0 + lean * 0.2, S - h * 0.6, bx, by); c.stroke();
        c.strokeStyle = i % 2 ? '#7a6442' : '#a48e62'; c.lineWidth = 1.1 * K;
        for (let k = 0; k < 13; k++) { const a = -Math.PI / 2 + (k / 12 - 0.5) * 2.6, L = (9 + (k % 3) * 2) * K; c.beginPath(); c.moveTo(bx, by); c.lineTo(bx + Math.cos(a) * L, by + Math.sin(a) * L); c.stroke(); c.fillStyle = c.strokeStyle; c.beginPath(); c.arc(bx + Math.cos(a) * L, by + Math.sin(a) * L, 1.5 * K, 0, 6.3); c.fill(); }
      }
      return;
    }
    tuft(44, 0.2, 0.6, 1.9, ['#8fa95e', '#7f9a52', '#a3b86c']);
    for (let i = 0; i < 10; i++) {
      const x0 = S * (0.36 + r() * 0.28), h = S * (0.5 + r() * 0.38), lean = clamp((r() - 0.5) * S * 0.7, S * 0.12 - x0, S * 0.88 - x0);
      c.strokeStyle = '#6f8a46'; c.lineWidth = 1.5 * K;
      c.beginPath(); c.moveTo(x0, S); c.quadraticCurveTo(x0 + lean * 0.2, S - h * 0.6, x0 + lean, S - h); c.stroke();
      const bx = x0 + lean, by = S - h, rad = S * (0.025 + r() * 0.014), kind = r(), poppy = kind < 0.7, n = poppy ? 5 : 11;
      const col = poppy ? ['#cf3322', '#b52618', '#dd4a30'][i % 3] : kind < 0.87 ? '#f4f0e6' : '#5f7fd0';
      for (let k = 0; k < n; k++) {
        const a = (k / n) * Math.PI * 2 + r() * 0.3;
        c.fillStyle = col; c.globalAlpha = 1;
        c.beginPath(); c.ellipse(bx + Math.cos(a) * rad * 0.6, by + Math.sin(a) * rad * 0.5, rad * (poppy ? 0.75 : 0.6), rad * (poppy ? 0.55 : 0.18), a, 0, Math.PI * 2); c.fill();
        if (poppy) { c.fillStyle = 'rgba(80,6,4,0.35)'; c.beginPath(); c.ellipse(bx + Math.cos(a) * rad * 0.35, by + Math.sin(a) * rad * 0.3, rad * 0.35, rad * 0.25, a, 0, Math.PI * 2); c.fill(); }
      }
      c.fillStyle = poppy ? '#221a14' : '#e8c23a';
      c.beginPath(); c.arc(bx, by, rad * 0.26, 0, Math.PI * 2); c.fill();
    }
  }, 0.35);
  cell(1, 1, () => {
    if (!dry) {
      // Одна вайя папоротника во всю ячейку: перья вдоль стебля, каждое — из мелких долей
      for (let k = 3; k < 27; k++) {
        const t = k / 27, y = S * (1 - t * 0.97), L = S * 0.47 * Math.pow(Math.sin(Math.PI * Math.min(1, 0.1 + t * 0.93)), 0.8) + 2 * K, sd = k % 2 ? 1 : -1, g = 175 + r() * 55;
        for (const q of [-1, 1]) for (let j = 1; j <= 16; j++) {
          const u = j / 16, px = S / 2 + q * L * u, py = y - L * 0.32 * u * u - sd * K, ll = (1 - u * 0.75) * S * 0.0165 + K;
          c.fillStyle = `rgb(${g * 0.86},${g},${g * 0.6})`;
          c.beginPath(); c.ellipse(px, py, ll * 0.62, ll, q * 0.35, 0, 6.3); c.fill();
        }
      }
      c.strokeStyle = '#a8a468'; c.lineWidth = 2.4 * K; c.beginPath(); c.moveTo(S / 2, S); c.lineTo(S / 2, S * 0.04); c.stroke();
      return;
    }
    // Зимой — голые прутья
    for (let i = 0; i < 9; i++) {
      const a0 = -Math.PI / 2 + (i / 8 - 0.5) * 1.9 + (r() - 0.5) * 0.2, len = S * (0.55 + r() * 0.35);
      const x0 = S * 0.5 + (r() - 0.5) * S * 0.12, ex = clamp(x0 + Math.cos(a0) * len, S * 0.05, S * 0.95), ey = S + Math.sin(a0) * len, mx = (x0 + ex) / 2, my = S + Math.sin(a0) * len * 0.5 - S * 0.1;
      c.strokeStyle = '#8f7d55'; c.lineWidth = 1.6 * K;
      c.beginPath(); c.moveTo(x0, S); c.quadraticCurveTo(mx, my, ex, ey); c.stroke();
      c.lineWidth = K;
      for (let k = 3; k < 9; k++) { const t = k / 9, it = 1 - t, px = it * it * x0 + 2 * it * t * mx + t * t * ex, py = it * it * S + 2 * it * t * my + t * t * ey, a = a0 + (k % 2 ? 0.7 : -0.7), L = S * 0.13 * it + 5; c.beginPath(); c.moveTo(px, py); c.lineTo(px + Math.cos(a) * L, py + Math.sin(a) * L); c.stroke(); }
    }
  }, dry ? 0.4 : 0.15);
  return cutoutTex(cv, 0.45, 2);
}
