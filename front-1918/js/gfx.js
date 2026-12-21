// Графика: процедурные текстуры, материалы (рельеф со смешиванием слоёв, трипланарные детали), небо с облаками,
// трава вокруг камеры. Пост-обработка — в post.js
import * as THREE from './three.module.min.js';
import { rng, clamp, smoothstep, lerp } from './util.js';

// Пресеты качества: предел плотности пикселей (pr — во сколько раз больше CSS-пикселя), тени (размер карты, радиус,
// как часто обновлять), трава, пост-обработка и сглаживание (msaa). На ПК картинка всегда в родном разрешении экрана.
export const QUALITY = [
  { name: 'low', pr: 1.0, shadow: 0, grass: null, post: false, hq: false, clouds: 3 },
  { name: 'medium', pr: 1.25, shadow: 1024, soft: false, shadowR: 45, shadowEvery: 3, grass: { r: 20, d: 0.45, cap: 5000 }, post: false, hq: false, clouds: 4 },
  { name: 'high', pr: 2, shadow: 2048, soft: true, shadowR: 60, shadowEvery: 2, grass: { r: 30, d: 0.8, cap: 14000 }, post: true, msaa: 4, bloom: 0.5, hq: true, clouds: 5 },
  { name: 'ultra', pr: 2, shadow: 4096, soft: true, shadowR: 75, shadowEvery: 1, grass: { r: 42, d: 1.1, cap: 30000 }, post: true, msaa: 4, bloom: 0.75, hq: true, clouds: 6 },
];

// ---------- Бесшовный шум ----------
function noiseLayer(size, cells, seed) {
  const r = rng(seed);
  const L = new Float32Array(cells * cells);
  for (let i = 0; i < L.length; i++) L[i] = r();
  const out = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    const fy = (y / size) * cells, j = Math.floor(fy), v = fy - j, sv = v * v * (3 - 2 * v);
    const j0 = j % cells, j1 = (j + 1) % cells;
    for (let x = 0; x < size; x++) {
      const fx = (x / size) * cells, i = Math.floor(fx), u = fx - i, su = u * u * (3 - 2 * u);
      const i0 = i % cells, i1 = (i + 1) % cells;
      const a = L[j0 * cells + i0], b = L[j0 * cells + i1], c = L[j1 * cells + i0], d = L[j1 * cells + i1];
      out[y * size + x] = a + (b - a) * su + (c - a) * sv + (a - b - c + d) * su * sv;
    }
  }
  return out;
}
function fbm(size, cells, oct, seed, gain = 0.5) {
  const out = new Float32Array(size * size);
  let amp = 1, norm = 0;
  for (let o = 0; o < oct; o++) {
    const n = noiseLayer(size, cells << o, seed + o * 101);
    for (let i = 0; i < out.length; i++) out[i] += n[i] * amp;
    norm += amp; amp *= gain;
  }
  for (let i = 0; i < out.length; i++) out[i] /= norm;
  return out;
}
const hex = (h) => [(h >> 16) & 255, (h >> 8) & 255, h & 255];
const mixc = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
function canvasOf(size) {
  const cv = document.createElement('canvas');
  cv.width = cv.height = size;
  return [cv, cv.getContext('2d')];
}
// Рисует фигуру с переносом через край, чтобы текстура оставалась бесшовной
function wrapDraw(size, x, y, pad, fn) {
  for (const ox of [-size, 0, size]) for (const oy of [-size, 0, size]) {
    if (x + ox < -pad || x + ox > size + pad || y + oy < -pad || y + oy > size + pad) continue;
    fn(x + ox, y + oy);
  }
}
function finishTex(src, srgb, aniso) {
  const t = src instanceof HTMLCanvasElement ? new THREE.CanvasTexture(src) : src;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.anisotropy = aniso;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.needsUpdate = true;
  return t;
}

// ---------- Цветные слои рельефа ----------
function colorField(size, seed, pal, opts = {}) {
  const [cv, c] = canvasOf(size);
  const img = c.createImageData(size, size);
  const n1 = fbm(size, 4, 6, seed), n2 = fbm(size, 3, 4, seed + 7), n3 = fbm(size, 16, 3, seed + 13);
  for (let i = 0; i < size * size; i++) {
    let col = mixc(pal[0], pal[1], clamp((n1[i] - 0.25) * 2, 0, 1));
    if (pal[2]) col = mixc(col, pal[2], clamp((n2[i] - 0.55) * 3, 0, 1) * (opts.patch ?? 0.7));
    const k = 0.88 + n3[i] * 0.24;
    img.data[i * 4] = col[0] * k; img.data[i * 4 + 1] = col[1] * k; img.data[i * 4 + 2] = col[2] * k; img.data[i * 4 + 3] = 255;
  }
  c.putImageData(img, 0, 0);
  return [cv, c, n1];
}
function speckle(c, size, r, n, colors, rmin, rmax, alpha = 1) {
  const K = size / 512; // размеры заданы для текстуры 512: на других уровнях детализации пятна той же величины
  for (let i = 0; i < n / K; i++) {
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
const TERRAIN_RECIPES = {
  grass(size, seed) {
    const [cv, c] = colorField(size, seed, [hex(0x39441f), hex(0x6a7234), hex(0x8a7d3c)]);
    const r = rng(seed + 3);
    strokes(c, size, r, size * size / 22, ['#4e5a26', '#5f6a2c', '#7a7d38', '#3a4420', '#8f8746', '#6b7a32'], 3, 9, 1.4, 0.9, 0.75);
    speckle(c, size, r, size * 2, ['#4a3a28', '#5d4a34'], 0.6, 1.8, 0.6);
    return cv;
  },
  mud(size, seed) {
    const [cv, c, n] = colorField(size, seed, [hex(0x2f241a), hex(0x6b5640), hex(0x40352c)], { patch: 0.9 });
    const r = rng(seed + 5);
    strokes(c, size, r, size / 2, ['rgba(25,18,12,0.9)', 'rgba(60,46,32,0.9)'], 20, 70, 3, 3.2, 0.35);
    speckle(c, size, r, size * 3, ['#7d6a55', '#8a7a68', '#5a4a3a', '#3b3026'], 0.8, 2.6, 0.8);
    speckle(c, size, r, size / 3, ['rgba(20,24,26,0.5)'], 6, 18, 0.35);
    return cv;
  },
  dirt(size, seed) {
    const [cv, c] = colorField(size, seed, [hex(0x5a4a38), hex(0x8b7a60), hex(0x6f6a5a)]);
    const r = rng(seed + 9);
    speckle(c, size, r, size * 8, ['#9a8a72', '#4a3d30', '#b0a088', '#6a6258'], 0.6, 2.2, 0.85);
    return cv;
  },
  rock(size, seed) {
    const [cv, c] = colorField(size, seed, [hex(0x4c4844), hex(0x8a857c), hex(0x66694a)], { patch: 0.4 });
    const r = rng(seed + 11);
    strokes(c, size, r, size / 3, ['rgba(30,28,26,0.9)'], 15, 60, 1.6, 3.2, 0.6);
    speckle(c, size, r, size * 3, ['#9d978d', '#3c3936'], 0.6, 2, 0.7);
    return cv;
  },
  snow(size, seed) {
    const [cv, c] = colorField(size, seed, [hex(0xbfcad6), hex(0xf2f6fa), hex(0xdde6ee)], { patch: 0.5 });
    const r = rng(seed + 13);
    speckle(c, size, r, size * 4, ['#ffffff', '#e3ebf2'], 0.5, 1.4, 0.8);
    return cv;
  },
  slush(size, seed) {
    const [cv, c] = colorField(size, seed, [hex(0x8d8984), hex(0xd6dce1), hex(0x6f6256)], { patch: 0.8 });
    const r = rng(seed + 17);
    speckle(c, size, r, size, ['#5a4e42', '#7a6e62', '#e8edf2'], 2, 7, 0.5);
    return cv;
  },
  // Песок с ветровой рябью: гребни изгибаются и сливаются, между ними темнее; редкие мелкие камешки
  sand(size, seed) {
    const [cv, c] = colorField(size, seed, [hex(0xb48a56), hex(0xd6b07a), hex(0xc99a62)], { patch: 0.5 });
    const w1 = fbm(size, 3, 3, seed + 21), w2 = fbm(size, 5, 2, seed + 33), g = noiseLayer(size, size >> 1, seed + 40), img = c.getImageData(0, 0, size, size), d = img.data;
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const i = y * size + x, ph = (y / size) * 26 + (w1[i] - 0.5) * 7 + Math.sin((x / size) * Math.PI * 4) * 0.5;
      const f = ph - Math.floor(ph), rip = f < 0.68 ? f / 0.68 : (1 - f) / 0.32, amp = smoothstep(0.3, 0.62, w2[i]);
      const k = 1 + (rip - 0.55) * 0.24 * amp + (g[i] - 0.5) * 0.13;
      d[i * 4] *= k; d[i * 4 + 1] *= k * 0.995; d[i * 4 + 2] *= k * 0.985;
    }
    c.putImageData(img, 0, 0);
    speckle(c, size, rng(seed + 5), size / 2, ['#8d6a42', '#e6cb9c', '#7a5c3c'], 0.6, 1.7, 0.7);
    return cv;
  },
  // Дно русла: растрескавшийся ил — многоугольные плитки с загнутыми краями
  clay(size, seed) {
    const [cv, c] = colorField(size, seed, [hex(0x9a7850), hex(0xbf9b6c), hex(0xa98660)], { patch: 0.6 });
    const r = rng(seed + 7), n = 11, P = [], wob = fbm(size, 9, 3, seed + 3), img = c.getImageData(0, 0, size, size), d = img.data, S = size / n;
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
    }
    c.putImageData(img, 0, 0);
    speckle(c, size, r, size, ['#c9a97c', '#7d6040'], 0.6, 1.8, 0.6);
    return cv;
  },
  gravel(size, seed) {
    const [cv, c] = colorField(size, seed, [hex(0x8f7350), hex(0xb79468), hex(0xa58a66)]);
    const r = rng(seed + 9);
    // Камешки с тенью под нижним краем
    for (let i = 0; i < 1500; i++) {
      const x = r() * size, y = r() * size, w = (1 + r() * r() * r() * 6) * size / 512, h = w * (0.6 + r() * 0.35), a = r() * 3, col = ['#c8b08a', '#8a7355', '#a98f6a', '#6f5b44', '#d6c19c'][Math.floor(r() * 5)];
      wrapDraw(size, x, y, w + 3, (px, py) => {
        c.fillStyle = 'rgba(50,34,18,0.45)'; c.beginPath(); c.ellipse(px + w * 0.18, py + w * 0.3, w, h, a, 0, 6.3); c.fill();
        c.fillStyle = col; c.beginPath(); c.ellipse(px, py, w, h, a, 0, 6.3); c.fill();
        if (w > 3 * size / 512) { c.fillStyle = 'rgba(255,240,210,0.25)'; c.beginPath(); c.ellipse(px - w * 0.2, py - h * 0.3, w * 0.55, h * 0.4, a, 0, 6.3); c.fill(); }
      });
    }
    speckle(c, size, r, size * 4, ['#a98c64', '#6d573e', '#c9b088'], 0.5, 1.4, 0.8);
    return cv;
  },
  ochre(size, seed) {
    const [cv, c] = colorField(size, seed, [hex(0x86643f), hex(0xc29a66), hex(0xa57c50)], { patch: 0.6 });
    const r = rng(seed + 11), img = c.getImageData(0, 0, size, size), d = img.data, w = fbm(size, 4, 4, seed + 2);
    // Слоистость песчаника
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) { const i = y * size + x, k = 1 + Math.sin(((y / size) * 14 + w[i] * 3.5) * Math.PI * 2) * 0.09; d[i * 4] *= k; d[i * 4 + 1] *= k; d[i * 4 + 2] *= k; }
    c.putImageData(img, 0, 0);
    strokes(c, size, r, size / 5, ['rgba(70,46,26,0.9)'], 12, 50, 1.5, 3.2, 0.5);
    speckle(c, size, r, size * 2, ['#d3b283', '#6f5335'], 0.6, 2, 0.6);
    return cv;
  },
};

// Нормали из «высоты» — общие неровности земли
function normalTexture(size, seed, strength = 2.5) {
  const h = fbm(size, 8, 5, seed, 0.55);
  const r = rng(seed + 1);
  for (let k = 0; k < size * 3; k++) {
    const cx = Math.floor(r() * size), cy = Math.floor(r() * size), rad = 1 + r() * 2.5;
    for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) {
      const d = Math.hypot(dx, dy);
      if (d > rad) continue;
      const i = ((cy + dy + size) % size) * size + ((cx + dx + size) % size);
      h[i] += (1 - d / rad) * 0.08;
    }
  }
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const i = y * size + x;
    const hx = h[y * size + ((x + 1) % size)] - h[y * size + ((x - 1 + size) % size)];
    const hy = h[((y + 1) % size) * size + x] - h[((y - 1 + size) % size) * size + x];
    let nx = -hx * strength * size / 64, ny = -hy * strength * size / 64, nz = 1;
    const l = Math.hypot(nx, ny, nz);
    nx /= l; ny /= l; nz /= l;
    data[i * 4] = (nx * 0.5 + 0.5) * 255; data[i * 4 + 1] = (ny * 0.5 + 0.5) * 255; data[i * 4 + 2] = (nz * 0.5 + 0.5) * 255; data[i * 4 + 3] = 255;
  }
  return new THREE.DataTexture(data, size, size);
}

// ---------- Серые детали для построек (среднее ≈ 0.5, умножаются на цвет вершин) ----------
function grayTex(size, fill) {
  const data = new Uint8Array(size * size * 4);
  fill((x, y, v) => {
    const i = (y * size + x) * 4, b = clamp(v, 0, 1) * 255;
    data[i] = b; data[i + 1] = b; data[i + 2] = b; data[i + 3] = 255;
  });
  return new THREE.DataTexture(data, size, size);
}
const DETAIL_RECIPES = {
  stone(size, seed) {
    const n = fbm(size, 8, 4, seed), r = rng(seed);
    const rows = 8, rh = size / rows;
    const blocks = [];
    for (let j = 0; j < rows; j++) {
      let x = r() * 30;
      const off = x;
      while (x < size + off) { const w = 40 + r() * 60; blocks.push([j, x, Math.min(w, size + off - x), 0.42 + r() * 0.2]); x += w; }
    }
    return grayTex(size, (set) => {
      for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) set(x, y, 0.5);
      for (const [j, bx, bw, br] of blocks) {
        for (let y = Math.floor(j * rh); y < Math.floor((j + 1) * rh); y++) for (let k = 0; k < bw; k++) {
          const x = Math.floor(bx + k) % size;
          const ey = Math.min(y - j * rh, (j + 1) * rh - y), ex = Math.min(k, bw - k);
          const edge = Math.min(ey, ex);
          let v = br + (n[y * size + x] - 0.5) * 0.35;
          if (edge < 2.5) v = 0.22 + edge * 0.04;
          else if (edge < 5) v *= 0.92;
          set(x, y, v);
        }
      }
    });
  },
  brick(size, seed) {
    const n = fbm(size, 16, 3, seed), r = rng(seed);
    const rh = size / 16, bw = size / 4;
    const tint = [];
    for (let i = 0; i < 64; i++) tint.push(0.42 + r() * 0.16);
    return grayTex(size, (set) => {
      for (let y = 0; y < size; y++) {
        const row = Math.floor(y / rh), off = row % 2 ? bw / 2 : 0, ly = y - row * rh;
        for (let x = 0; x < size; x++) {
          const xx = (x + off) % size, col = Math.floor(xx / bw), lx = xx - col * bw;
          let v = tint[(row * 4 + col) % 64] + (n[y * size + x] - 0.5) * 0.25;
          if (ly < 2 || lx < 2) v = 0.66 + (n[y * size + x] - 0.5) * 0.1;
          set(x, y, v);
        }
      }
    });
  },
  wood(size, seed) {
    const r = rng(seed);
    const g = noiseLayer(size, 64, seed);
    const n = fbm(size, 4, 4, seed + 3);
    const planks = [];
    let x = 0;
    while (x < size) { const w = 36 + r() * 30; planks.push([x, Math.min(w, size - x), 0.42 + r() * 0.16]); x += w; }
    return grayTex(size, (set) => {
      for (const [px, pw, pb] of planks) for (let k = 0; k < pw; k++) {
        const xx = Math.floor(px + k);
        for (let y = 0; y < size; y++) {
          let v = pb + (g[((y * 7) % size) * size + xx] - 0.5) * 0.12 + Math.sin((xx + n[y * size + xx] * 30) * 0.9) * 0.05;
          v += (n[y * size + xx] - 0.5) * 0.15;
          if (k < 2 || k > pw - 2) v = 0.18;
          set(xx, y, v);
        }
      }
    });
  },
  roof(size, seed) {
    const n = fbm(size, 8, 3, seed), r = rng(seed);
    const rh = size / 12, tw = size / 8;
    const t = [];
    for (let i = 0; i < 96; i++) t.push(0.42 + r() * 0.18);
    return grayTex(size, (set) => {
      for (let y = 0; y < size; y++) {
        const row = Math.floor(y / rh), ly = (y - row * rh) / rh, off = row % 2 ? tw / 2 : 0;
        for (let x = 0; x < size; x++) {
          const xx = (x + off) % size, col = Math.floor(xx / tw), lx = (xx - col * tw) / tw;
          const curve = Math.abs(lx - 0.5) * 2;
          let v = t[(row * 8 + col) % 96] * (0.75 + 0.35 * ly) + (n[y * size + x] - 0.5) * 0.2;
          if (ly > 1 - 0.12 * (1 - curve * curve)) v *= 0.55;
          if (lx < 0.03) v *= 0.7;
          set(x, y, v);
        }
      }
    });
  },
  cloth(size, seed) {
    const n = fbm(size, 8, 4, seed);
    return grayTex(size, (set) => {
      for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
        const weave = (Math.sin(x * 1.6) * Math.sin(y * 1.6)) * 0.05;
        let v = 0.5 + weave + (n[y * size + x] - 0.5) * 0.3;
        if (y % 64 < 2) v *= 0.75;
        set(x, y, v);
      }
    });
  },
  metal(size, seed) {
    const n = fbm(size, 6, 5, seed), m = fbm(size, 24, 2, seed + 5);
    return grayTex(size, (set) => {
      for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
        let v = 0.5 + (n[y * size + x] - 0.5) * 0.45 + (m[y * size + x] - 0.5) * 0.12;
        const rx = x % 64, ry = y % 64;
        const d = Math.hypot(rx - 8, ry - 8);
        if (d < 3) v = 0.7 - d * 0.08;
        if (rx < 1 || ry < 1) v *= 0.7;
        set(x, y, v);
      }
    });
  },
  concrete(size, seed) {
    const n = fbm(size, 6, 5, seed), r = rng(seed);
    const holes = [];
    for (let i = 0; i < 160; i++) holes.push([r() * size, r() * size, 0.8 + r() * 2]);
    return grayTex(size, (set) => {
      for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
        let v = 0.5 + (n[y * size + x] - 0.5) * 0.35;
        if (y % 96 < 2) v *= 0.8;
        set(x, y, v);
      }
      for (const [hx, hy, hr] of holes) for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) {
        if (Math.hypot(dx, dy) < hr) set(Math.floor(hx + dx + size) % size, Math.floor(hy + dy + size) % size, 0.25);
      }
    });
  },
  bark(size, seed) {
    const n = noiseLayer(size, 32, seed), m = fbm(size, 4, 4, seed + 2);
    return grayTex(size, (set) => {
      for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
        const a = n[Math.floor(y / 8) % size * size + x];
        set(x, y, 0.5 + (a - 0.5) * 0.7 + (m[y * size + x] - 0.5) * 0.3);
      }
    });
  },
  leaves(size, seed) {
    const n = fbm(size, 16, 4, seed), m = fbm(size, 4, 3, seed + 9);
    return grayTex(size, (set) => {
      for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
        const v = n[y * size + x];
        set(x, y, 0.32 + smoothstep(0.35, 0.65, v) * 0.42 + (m[y * size + x] - 0.5) * 0.25);
      }
    });
  },
  // Глиняная обмазка: соломинки, трещины и места, где штукатурка отвалилась и виден сырцовый кирпич
  adobe(size, seed) {
    const n = fbm(size, 5, 5, seed), m = fbm(size, 3, 4, seed + 4), q = fbm(size, 22, 2, seed + 8), r = rng(seed), v = new Float32Array(size * size), rh = size / 10, bw = size / 5;
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const i = y * size + x, row = Math.floor(y / rh), lx = (x + (row % 2 ? bw / 2 : 0)) % bw, ly = y - row * rh, fell = smoothstep(0.69, 0.705, m[i]);
      const brick = Math.min(lx, ly) < size / 70 ? 0.29 : 0.43 + (q[i] - 0.5) * 0.3, edge = smoothstep(0.66, 0.69, m[i]) * 0.07;
      v[i] = lerp(0.53 + (n[i] - 0.5) * 0.34 + (q[i] - 0.5) * 0.1 + edge, brick, fell);
    }
    const [cv, c] = canvasOf(size), img = c.createImageData(size, size), k1 = size / 512;
    for (let i = 0; i < v.length; i++) { const b = clamp(v[i], 0, 1) * 255; img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = b; img.data[i * 4 + 3] = 255; }
    c.putImageData(img, 0, 0);
    strokes(c, size, r, 900, ['rgba(255,255,255,0.5)', 'rgba(40,40,40,0.5)'], 4, 13, 1.1, 3.2, 0.45);
    // Трещины: ломаная линия, которая почти не сворачивает; от неё отходят короткие ветви
    c.lineJoin = 'round';
    for (let k = 0; k < 7; k++) {
      let x = r() * size, y = r() * size, a = Math.PI / 2 + (r() - 0.5) * 1.6; const pts = [[x, y]];
      for (let j = 0; j < 9; j++) { a += (r() - 0.5) * 0.9; const L = size * (0.018 + r() * 0.03); x += Math.cos(a) * L; y += Math.sin(a) * L; pts.push([x, y]); }
      const x0 = pts[0][0], y0 = pts[0][1];
      wrapDraw(size, x0, y0, size * 0.5, (px, py) => {
        for (const [w, col] of [[3.2, 'rgba(255,255,255,0.10)'], [1.3, 'rgba(25,25,25,0.6)']]) {
          c.strokeStyle = col; c.lineWidth = w * k1; c.beginPath();
          pts.forEach(([qx, qy], j) => (j ? c.lineTo(qx - x0 + px, qy - y0 + py) : c.moveTo(px, py))); c.stroke();
        }
      });
    }
    return cv;
  },
  // Выветренный песчаник: слои, каверны и потёки
  sandstone(size, seed) {
    const n = fbm(size, 4, 5, seed), w = fbm(size, 3, 3, seed + 6), p = fbm(size, 26, 2, seed + 9);
    return grayTex(size, (set) => {
      for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
        const i = y * size + x, pit = smoothstep(0.68, 0.82, p[i]) * smoothstep(0.42, 0.62, w[i]);
        set(x, y, 0.53 + (n[i] - 0.5) * 0.5 + (p[i] - 0.5) * 0.1 + Math.sin(((y / size) * 17 + w[i] * 1.6) * Math.PI * 2) * 0.014 - pit * 0.2);
      }
    });
  },
  fabric(size, seed) {
    const n = fbm(size, 8, 4, seed);
    return grayTex(size, (set) => {
      for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
        const tw = ((x + y) % 4 < 2 ? 0.03 : -0.03);
        set(x, y, 0.5 + tw + (n[y * size + x] - 0.5) * 0.22);
      }
    });
  },
};

// ---------- Листва ----------
// Светлые листья/хвоя на прозрачном фоне: оттенок задаёт цвет экземпляра дерева
function foliageTexture(kind) {
  const S = 256;
  const [cv, c] = canvasOf(S);
  const r = rng(kind === 'needles' ? 71 : 37);
  c.clearRect(0, 0, S, S);
  if (kind === 'palm') {
    // Перистый лист: внизу текстуры — черешок, вверху — кончик; узкие доли свисают к концу
    c.lineCap = 'round';
    for (let i = 0; i < 92; i++) {
      const t = i / 92, y = S * (0.985 - t * 0.93), sd = i % 2 ? 1 : -1, L = S * 0.49 * Math.pow(Math.sin(Math.PI * Math.min(1, 0.1 + t * 0.94)), 0.55) * (0.88 + r() * 0.14);
      if (t < 0.05) continue;
      const up = S * (0.1 + t * 0.1), g = 170 + r() * 75;
      c.fillStyle = `rgb(${g * (0.86 + r() * 0.12)},${g},${g * 0.66})`;
      c.beginPath(); c.moveTo(S / 2, y + 2.6); c.quadraticCurveTo(S / 2 + sd * L * 0.55, y - up * 0.62, S / 2 + sd * L, y - up); c.quadraticCurveTo(S / 2 + sd * L * 0.5, y - up * 0.3, S / 2, y - 2.6); c.fill();
    }
    c.strokeStyle = '#d8c98a'; c.lineWidth = 5; c.beginPath(); c.moveTo(S / 2, S); c.lineTo(S / 2, S * 0.5); c.stroke();
    c.lineWidth = 2.6; c.beginPath(); c.moveTo(S / 2, S * 0.5); c.lineTo(S / 2, S * 0.05); c.stroke();
  } else if (kind === 'needles') {
    for (let k = 0; k < 9; k++) {
      const x0 = S * (0.15 + r() * 0.7), y0 = S * (0.1 + r() * 0.3), len = S * (0.45 + r() * 0.35), ang = Math.PI / 2 + (r() - 0.5) * 0.7;
      c.strokeStyle = '#8a7a62'; c.lineWidth = 2.5;
      const x1 = x0 + Math.cos(ang) * len, y1 = y0 + Math.sin(ang) * len;
      c.beginPath(); c.moveTo(x0, y0); c.lineTo(x1, y1); c.stroke();
      for (let i = 0; i < 46; i++) {
        const t = i / 46, px = x0 + (x1 - x0) * t, py = y0 + (y1 - y0) * t, side = i % 2 ? 1 : -1, nl = S * 0.09 * (1 - t * 0.5);
        const na = ang + side * (0.9 + r() * 0.3);
        const g = 170 + r() * 70;
        c.strokeStyle = `rgb(${g * 0.85},${g},${g * 0.8})`; c.lineWidth = 1.6;
        c.beginPath(); c.moveTo(px, py); c.lineTo(px + Math.cos(na) * nl, py + Math.sin(na) * nl); c.stroke();
      }
    }
  } else {
    for (let i = 0; i < 260; i++) {
      const a = r() * Math.PI * 2, d = Math.sqrt(r()) * S * 0.44;
      const x = S / 2 + Math.cos(a) * d, y = S / 2 + Math.sin(a) * d, l = 9 + r() * 10, w = l * 0.45, rot = r() * Math.PI * 2;
      const g = 165 + r() * 90;
      c.fillStyle = `rgb(${g * 0.92},${g},${g * 0.78})`;
      c.save(); c.translate(x, y); c.rotate(rot);
      c.beginPath(); c.moveTo(-l, 0); c.quadraticCurveTo(0, -w, l, 0); c.quadraticCurveTo(0, w, -l, 0); c.fill();
      c.strokeStyle = 'rgba(60,70,40,0.35)'; c.lineWidth = 0.8; c.beginPath(); c.moveTo(-l, 0); c.lineTo(l, 0); c.stroke();
      c.restore();
    }
  }
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// Высота микрорельефа материалов, м
const TP_BUMP = { adobe: 0.03, sandstone: 0.035, stone: 0.05, brick: 0.05, wood: 0.03, roof: 0.045, cloth: 0.012, concrete: 0.035, metal: 0.012, bark: 0.055, fabric: 0.006, leaves: 0 };

// Качание листвы: крона ходит целиком (сильнее к верхушке), листья мелко трепещут. fip — место дерева
export const FOLIAGE_WIND = `
  float fph = fip.x * 0.37 + fip.z * 0.29;
  float fsw = sin(uTime * 1.1 + fph) * 0.6 + sin(uTime * 2.3 + fph * 1.7) * 0.3;
  float ffl = sin(uTime * 4.6 + position.x * 3.1 + position.y * 2.3 + position.z * 3.7 + fph);
  float fk = max(position.y, 0.0);
  transformed.x += (fsw * 0.013 * fk + ffl * 0.02) * uWind;
  transformed.z += (fsw * 0.009 * fk + ffl * 0.014) * uWind;
  transformed.y += ffl * 0.008 * uWind;`;

// ---------- Менеджер ----------
export class Gfx {
  // tex — детализация текстур: 0 — низкая, 1 — высокая, 2 — ультра (вдвое больше)
  constructor(renderer, quality, tex = 1) {
    this.renderer = renderer;
    this.q = quality;
    this.texK = tex >= 2 ? 2 : tex <= 0 ? 0.5 : 1;
    this.aniso = Math.min(16, renderer.capabilities.getMaxAnisotropy());
    this.cache = {};
    this.time = { value: 0 };
    this.wind = { value: 1 };
    this.mats = {};
  }
  terrainTex(kind) {
    const key = 't_' + kind;
    if (!this.cache[key]) this.cache[key] = finishTex(TERRAIN_RECIPES[kind](Math.round(512 * this.texK), 1000 + kind.length * 37), true, this.aniso);
    return this.cache[key];
  }
  detail(kind) {
    const key = 'd_' + kind;
    if (!this.cache[key]) this.cache[key] = finishTex(DETAIL_RECIPES[kind](Math.round((kind === 'fabric' ? 128 : kind === 'adobe' || kind === 'sandstone' ? 512 : 256) * this.texK), 500 + kind.charCodeAt(0) * 7), false, this.aniso);
    return this.cache[key];
  }
  foliage(kind) {
    const key = 'f_' + kind;
    if (this.mats[key]) return this.mats[key];
    const m = new THREE.MeshLambertMaterial({ map: foliageTexture(kind), alphaTest: 0.5, side: THREE.DoubleSide, vertexColors: true });
    // Нормали листвы смотрят наружу от центра кроны — обе стороны карточки освещаются одинаково
    m.onBeforeCompile = (sh) => {
      sh.uniforms.uTime = this.time; sh.uniforms.uWind = this.wind;
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nuniform float uTime; uniform float uWind;')
        .replace('#include <begin_vertex>', `#include <begin_vertex>
          #ifdef USE_INSTANCING
            vec3 fip = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]);
          #else
            vec3 fip = vec3(0.0);
          #endif
          ${FOLIAGE_WIND}`);
      sh.fragmentShader = sh.fragmentShader.replace('#include <normal_fragment_begin>', THREE.ShaderChunk.normal_fragment_begin.replaceAll('normal *= faceDirection;', ''));
    };
    m.customProgramCacheKey = () => 'foliage';
    m.foliage = true;
    this.mats[key] = m;
    return m;
  }
  groundNormal() {
    if (!this.cache.gn) this.cache.gn = finishTex(normalTexture(256, 77), false, this.aniso);
    return this.cache.gn;
  }

  // Трипланарный материал: вершинный цвет × серая деталь (в мировых или локальных координатах)
  triplanar(kind, opts = {}) {
    const key = kind + (opts.local ? '_L' : '_W') + (opts.instColor ? '_i' : '') + (opts.key || '');
    if (this.mats[key] && !opts.unique) return this.mats[key];
    const m = new THREE.MeshStandardMaterial({
      vertexColors: true, roughness: opts.roughness ?? 0.9, metalness: opts.metalness ?? 0,
      flatShading: !!opts.flat, side: opts.side ?? THREE.FrontSide,
    });
    m.envMapIntensity = opts.env ?? 0.6;
    const tex = this.detail(kind);
    const scale = opts.scale ?? 0.5, strength = opts.strength ?? 1;
    // Микрорельеф: из той же серой детали строится высота — камень, кирпич и доски получают объём под светом
    const bump = this.q >= 1 ? (opts.bump ?? TP_BUMP[kind] ?? 0.02) : 0;
    m.defines = { TP_LOCAL: opts.local ? 1 : 0, TP_BUMP: bump > 0 ? 1 : 0 };
    m.onBeforeCompile = (sh) => {
      sh.uniforms.tpMap = { value: tex };
      sh.uniforms.tpScale = { value: scale };
      sh.uniforms.tpStrength = { value: strength };
      sh.uniforms.tpBump = { value: bump };
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vTpPos;\nvarying vec3 vTpN;')
        .replace('#include <begin_vertex>', `#include <begin_vertex>
          #if TP_LOCAL == 1
            vTpPos = transformed; vTpN = objectNormal;
          #else
            vec4 tpW = vec4(transformed, 1.0);
            vec3 tpN = objectNormal;
            #ifdef USE_INSTANCING
              tpW = instanceMatrix * tpW; tpN = mat3(instanceMatrix) * tpN;
            #endif
            vTpPos = (modelMatrix * tpW).xyz; vTpN = normalize(mat3(modelMatrix) * tpN);
          #endif`);
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform sampler2D tpMap; uniform float tpScale; uniform float tpStrength; uniform float tpBump;\nvarying vec3 vTpPos;\nvarying vec3 vTpN;')
        .replace('#include <map_fragment>', `
          vec3 tpw = pow(abs(normalize(vTpN)), vec3(4.0)); tpw /= (tpw.x + tpw.y + tpw.z + 1e-4);
          vec3 tpP = vTpPos * tpScale;
          float tpv = texture2D(tpMap, tpP.zy).r * tpw.x + texture2D(tpMap, tpP.xz).r * tpw.y + texture2D(tpMap, tpP.xy).r * tpw.z;
          diffuseColor.rgb *= mix(1.0, tpv * 2.0, tpStrength);`)
        .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
          #if TP_BUMP == 1
          {
            vec2 tpdH = vec2(dFdx(tpv), dFdy(tpv)) * tpBump;
            vec3 tpSx = dFdx(-vViewPosition), tpSy = dFdy(-vViewPosition);
            vec3 tpR1 = cross(tpSy, normal), tpR2 = cross(normal, tpSx);
            float tpDet = dot(tpSx, tpR1);
            normal = normalize(abs(tpDet) * normal - sign(tpDet) * (tpdH.x * tpR1 + tpdH.y * tpR2));
          }
          #endif`)
        .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = clamp(roughnessFactor * mix(1.12, 0.8, tpv), 0.04, 1.0);');
    };
    if (!opts.unique) this.mats[key] = m;
    return m;
  }

  // Рельеф: четыре слоя по весам вершин + цвет вершин как общий оттенок и затенение
  terrain(layers, opts = {}) {
    const texs = layers.map((k) => this.terrainTex(k));
    const hq = QUALITY[this.q].hq;
    const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, metalness: 0, normalMap: hq ? this.groundNormal() : null });
    m.normalScale.set(0.9, 0.9);
    m.defines = { TERRAIN_HQ: hq ? 1 : 0 };
    m.envMapIntensity = 0.45;
    const rough = opts.rough || [0.95, 0.7, 0.9, 0.85];
    m.onBeforeCompile = (sh) => {
      sh.uniforms.tL0 = { value: texs[0] }; sh.uniforms.tL1 = { value: texs[1] };
      sh.uniforms.tL2 = { value: texs[2] }; sh.uniforms.tL3 = { value: texs[3] };
      sh.uniforms.uRough = { value: new THREE.Vector4(...rough) };
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nattribute vec4 splat;\nvarying vec4 vSplat;\nvarying vec2 vGround;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvSplat = splat;\nvGround = position.xz;');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform sampler2D tL0; uniform sampler2D tL1; uniform sampler2D tL2; uniform sampler2D tL3; uniform vec4 uRough;\nvarying vec4 vSplat;\nvarying vec2 vGround;')
        .replace('#include <map_fragment>', `
          vec2 uvA = vGround * 0.21;
          vec4 sw = vSplat / max(1e-3, dot(vSplat, vec4(1.0)));
          #if TERRAIN_HQ == 1
            vec2 uvB = vGround * 0.043 + vec2(0.37, 0.11);
            vec3 c0 = mix(texture2D(tL0, uvA).rgb, texture2D(tL0, uvB).rgb, 0.4);
            vec3 c1 = mix(texture2D(tL1, uvA).rgb, texture2D(tL1, uvB).rgb, 0.4);
          #else
            vec3 c0 = texture2D(tL0, uvA).rgb;
            vec3 c1 = texture2D(tL1, uvA).rgb;
          #endif
          vec3 c2 = texture2D(tL2, uvA).rgb;
          vec3 c3 = texture2D(tL3, uvA * 0.7).rgb;
          vec3 tcol = c0 * sw.x + c1 * sw.y + c2 * sw.z + c3 * sw.w;
          // Крупные пятна разной яркости скрывают повторение текстур
          tcol *= mix(0.84, 1.12, texture2D(tL3, vGround * 0.013 + vec2(0.21, 0.63)).g);
          float tLum = dot(tcol, vec3(0.3, 0.59, 0.11));
          diffuseColor.rgb *= tcol;`)
        .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
          {
            // Микрорельеф земли из яркости слоёв: комья, камешки и колеи отбрасывают блики и тени
            vec2 tdH = vec2(dFdx(tLum), dFdy(tLum)) * 0.11;
            vec3 tSx = dFdx(-vViewPosition), tSy = dFdy(-vViewPosition);
            vec3 tR1 = cross(tSy, normal), tR2 = cross(normal, tSx);
            float tDet = dot(tSx, tR1);
            normal = normalize(abs(tDet) * normal - sign(tDet) * (tdH.x * tR1 + tdH.y * tR2));
          }`)
        .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = clamp(dot(sw, uRough) * mix(1.08, 0.86, tLum), 0.05, 1.0);');
    };
    return m;
  }
}

// ---------- Небо ----------
const SKY_VS = `
varying vec3 vDir;
void main() {
  vDir = normalize(position);
  vec4 p = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * p;
  gl_Position.z = gl_Position.w * 0.99999;
}`;
const SKY_FS = `
uniform vec3 uTop; uniform vec3 uHorizon; uniform vec3 uGround; uniform vec3 uSunDir; uniform vec3 uSun;
uniform vec3 uCloudLight; uniform vec3 uCloudDark; uniform float uTime; uniform float uCover;
varying vec3 vDir;
float h21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p); vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(h21(i), h21(i + vec2(1, 0)), u.x), mix(h21(i + vec2(0, 1)), h21(i + vec2(1, 1)), u.x), u.y);
}
float fbm(vec2 p) {
  float s = 0.0, a = 0.5;
  for (int i = 0; i < CLOUD_OCT; i++) { s += vnoise(p) * a; p = p * 2.03 + vec2(1.7, 9.2); a *= 0.5; }
  return s;
}
void main() {
  vec3 d = normalize(vDir);
  float h = d.y;
  vec3 col = mix(uHorizon, uTop, pow(smoothstep(-0.02, 0.65, h), 0.75));
  col = mix(col, uGround, smoothstep(0.0, -0.2, h));
  float s = max(dot(d, normalize(uSunDir)), 0.0);
  col += uSun * (pow(s, 900.0) * 6.0 + pow(s, 40.0) * 0.18 + pow(s, 6.0) * 0.08);
  if (h > -0.01) {
    vec2 p = d.xz / (h + 0.18) * 0.9 + vec2(uTime * 0.006, uTime * 0.0025);
    float n = fbm(p * 1.4);
    float c = smoothstep(uCover, uCover + 0.32, n) * smoothstep(-0.01, 0.12, h);
    float lit = smoothstep(0.25, 0.9, fbm(p * 2.2 + 3.1)) * 0.6 + pow(s, 3.0) * 0.5;
    vec3 cc = mix(uCloudDark, uCloudLight, clamp(lit, 0.0, 1.0));
    col = mix(col, cc, c * 0.92);
  }
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;
export function makeSky(T, quality) {
  const c = (h) => new THREE.Color(h);
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uTop: { value: c(T.skyTop) }, uHorizon: { value: c(T.skyHorizon) }, uGround: { value: c(T.fog).multiplyScalar(0.8) },
      uSunDir: { value: new THREE.Vector3(...T.sunDir).normalize() }, uSun: { value: c(T.sun) },
      uCloudLight: { value: c(T.cloudLight || 0xe8e4dc) }, uCloudDark: { value: c(T.cloudDark || 0x8a8a88) },
      uTime: { value: 0 }, uCover: { value: T.cloudCover ?? 0.45 },
    },
    defines: { CLOUD_OCT: QUALITY[quality].clouds },
    vertexShader: SKY_VS, fragmentShader: SKY_FS, side: THREE.BackSide, depthWrite: false, fog: false,
  });
  const m = new THREE.Mesh(new THREE.SphereGeometry(500, 32, 16), mat);
  m.renderOrder = 2; // после всей сцены: пиксели неба за землёй и домами не считаются
  m.frustumCulled = false;
  return m;
}

// ---------- Трава ----------
// Атлас травяного покрова 2×2: 0 — трава, 1 — высокая трава с метёлками, 2 — цветы (маки, ромашки, васильки),
// 3 — папоротник. Зимой вместо цветов и папоротника — сухие стебли и репейник
function grassAtlas(dry) {
  const S = 256;
  const [cv, c] = canvasOf(S * 2);
  const r = rng(dry ? 91 : 19);
  c.clearRect(0, 0, S * 2, S * 2);
  const cols = dry ? ['#b9a578', '#a38f62', '#cdbb8e', '#8f7d55'] : ['#d8e0a8', '#c2cc8a', '#e4e6b4', '#aab877', '#cfd59a'];
  const blade = (x0, h, lean, w, col) => {
    c.fillStyle = col;
    c.beginPath();
    c.moveTo(x0 - w, S);
    c.quadraticCurveTo(x0 + lean * 0.3, S - h * 0.6, x0 + lean, S - h);
    c.quadraticCurveTo(x0 + lean * 0.3 + w * 0.5, S - h * 0.6, x0 + w, S);
    c.closePath();
    c.fill();
  };
  // Ячейка (cx, cy) в координатах текстуры: низ ячейки — земля
  const cell = (cx, cy, draw, shade = 0.35) => {
    c.save();
    c.beginPath(); c.rect(cx * S, (1 - cy) * S, S, S); c.clip();
    c.translate(cx * S, (1 - cy) * S);
    draw();
    const g = c.createLinearGradient(0, 0, 0, S);
    g.addColorStop(0, 'rgba(255,255,255,0)'); g.addColorStop(1, `rgba(0,0,0,${shade})`);
    c.globalCompositeOperation = 'source-atop';
    c.fillStyle = g; c.fillRect(0, 0, S, S);
    c.restore();
  };
  cell(0, 0, () => {
    for (let i = 0; i < (dry ? 26 : 70); i++) blade(S * 0.1 + r() * S * 0.8, S * (0.45 + r() * 0.5), (r() - 0.5) * S * 0.35, 2 + r() * 4, cols[Math.floor(r() * cols.length)]);
  });
  cell(1, 0, () => {
    // Высокие стебли с метёлками
    for (let i = 0; i < (dry ? 16 : 30); i++) {
      const x0 = S * 0.12 + r() * S * 0.76, h = S * (0.7 + r() * 0.26), lean = (r() - 0.5) * S * 0.22;
      blade(x0, h, lean, 1.2 + r() * 1.8, cols[Math.floor(r() * cols.length)]);
      if (r() < 0.7) {
        c.fillStyle = dry ? '#d8c79a' : '#e9dfae';
        for (let k = 0; k < 7; k++) {
          const t = k / 7;
          c.beginPath(); c.ellipse(x0 + lean * (1 - t * 0.12) + (k % 2 ? 3 : -3), S - h + t * S * 0.16, 2.6, 5.5, (k % 2 ? 0.5 : -0.5), 0, Math.PI * 2); c.fill();
        }
      }
    }
    for (let i = 0; i < 18; i++) blade(S * 0.1 + r() * S * 0.8, S * (0.3 + r() * 0.3), (r() - 0.5) * S * 0.3, 2 + r() * 3, cols[Math.floor(r() * cols.length)]);
  });
  cell(0, 1, () => {
    if (dry) {
      // Репейник и сухие зонтики
      for (let i = 0; i < 9; i++) {
        const x0 = S * 0.15 + r() * S * 0.7, h = S * (0.5 + r() * 0.4), lean = (r() - 0.5) * S * 0.18;
        c.strokeStyle = '#8a7650'; c.lineWidth = 2;
        c.beginPath(); c.moveTo(x0, S); c.quadraticCurveTo(x0 + lean * 0.4, S - h * 0.6, x0 + lean, S - h); c.stroke();
        c.fillStyle = i % 2 ? '#6e5a3a' : '#9a845a';
        for (let k = 0; k < 9; k++) { const a = (k / 9) * Math.PI * 2; c.beginPath(); c.arc(x0 + lean + Math.cos(a) * 7, S - h + Math.sin(a) * 7, 3.2, 0, Math.PI * 2); c.fill(); }
      }
      return;
    }
    for (let i = 0; i < 26; i++) blade(S * 0.1 + r() * S * 0.8, S * (0.25 + r() * 0.3), (r() - 0.5) * S * 0.3, 2 + r() * 3, ['#7f9a52', '#6f8a46', '#93a85e'][i % 3]);
    for (let i = 0; i < 10; i++) {
      const x0 = S * (0.14 + r() * 0.72), h = S * (0.5 + r() * 0.38), lean = (r() - 0.5) * S * 0.2;
      c.strokeStyle = '#6f8a46'; c.lineWidth = 2.2;
      c.beginPath(); c.moveTo(x0, S); c.quadraticCurveTo(x0 + lean * 0.4, S - h * 0.6, x0 + lean, S - h); c.stroke();
      const bx = x0 + lean, by = S - h, rad = S * (0.05 + r() * 0.03), kind = r();
      const col = kind < 0.72 ? ['#e23a26', '#c92a1c', '#f0553a'][i % 3] : kind < 0.87 ? '#f4f0e6' : '#5f7fd0';
      c.fillStyle = col;
      for (let k = 0; k < 5; k++) {
        const a = (k / 5) * Math.PI * 2 + r();
        c.beginPath(); c.ellipse(bx + Math.cos(a) * rad * 0.55, by + Math.sin(a) * rad * 0.55, rad * 0.75, rad * 0.55, a, 0, Math.PI * 2); c.fill();
      }
      c.fillStyle = kind < 0.72 ? '#221a14' : '#e8c23a';
      c.beginPath(); c.arc(bx, by, rad * 0.3, 0, Math.PI * 2); c.fill();
    }
  }, 0.2);
  cell(1, 1, () => {
    // Вайи папоротника (зимой — голые прутья)
    for (let i = 0; i < (dry ? 10 : 9); i++) {
      const a0 = -Math.PI / 2 + (i / 8 - 0.5) * 1.9 + (r() - 0.5) * 0.2, len = S * (0.55 + r() * 0.35);
      const x0 = S * 0.5 + (r() - 0.5) * S * 0.12;
      const ex = x0 + Math.cos(a0) * len, ey = S + Math.sin(a0) * len, mx = x0 + Math.cos(a0) * len * 0.5, my = S + Math.sin(a0) * len * 0.5 - S * 0.1;
      c.strokeStyle = dry ? '#8f7d55' : '#a9bd72'; c.lineWidth = 2;
      c.beginPath(); c.moveTo(x0, S); c.quadraticCurveTo(mx, my, ex, ey); c.stroke();
      if (dry) continue;
      for (let k = 2; k < 22; k++) {
        const t = k / 22, it = 1 - t;
        const px = it * it * x0 + 2 * it * t * mx + t * t * ex, py = it * it * S + 2 * it * t * my + t * t * ey;
        const tx = 2 * it * (mx - x0) + 2 * t * (ex - mx), ty = 2 * it * (my - S) + 2 * t * (ey - my), tl = Math.hypot(tx, ty) || 1;
        const nx = -ty / tl, ny = tx / tl, ll = S * 0.085 * Math.sin(Math.PI * Math.min(1, t * 1.15)) + 3;
        c.fillStyle = k % 2 ? '#cfe0a0' : '#b9cf86';
        for (const sd of [-1, 1]) {
          c.beginPath(); c.ellipse(px + nx * sd * ll * 0.5, py + ny * sd * ll * 0.5, ll * 0.55, 2.6, Math.atan2(ny * sd, nx * sd), 0, Math.PI * 2); c.fill();
        }
      }
    }
  }, 0.25);
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}
export class Grass {
  // cfg — уровень травы из GRASS_LEVELS (post.js): радиус, плотность, предел
  constructor(scene, world, cfg, gfx, receiveShadow = true) {
    this.world = world;
    this.dry = world.def.theme === 'winter' || !!world.desert;
    this.enabled = !!cfg;
    if (!cfg) return;
    this.R = cfg.r; this.density = cfg.d * (world.desert ? 0.7 : this.dry ? 0.35 : 1); this.cap = cfg.cap;
    const g = new THREE.BufferGeometry();
    const pos = [], uv = [], nor = [], idx = [];
    for (let k = 0; k < 3; k++) {
      const a = (k / 3) * Math.PI, cx = Math.cos(a) * 0.32, cz = Math.sin(a) * 0.32;
      const b = pos.length / 3;
      pos.push(-cx, 0, -cz, cx, 0, cz, cx, 0.55, cz, -cx, 0.55, -cz);
      uv.push(0, 0, 1, 0, 1, 1, 0, 1);
      for (let i = 0; i < 4; i++) nor.push(0, 1, 0);
      idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
    }
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    g.setIndex(idx);
    // Ламберт дешевле PBR, а для травы разницы не видно
    this.aType = new THREE.InstancedBufferAttribute(new Float32Array(this.cap), 1);
    g.setAttribute('aType', this.aType);
    const mat = new THREE.MeshLambertMaterial({ map: grassAtlas(this.dry), alphaTest: 0.45, side: THREE.DoubleSide });
    this.uCam = { value: new THREE.Vector3() };
    this.uR = { value: this.R };
    const time = gfx.time;
    mat.onBeforeCompile = (sh) => {
      sh.uniforms.uTime = time; sh.uniforms.uCam = this.uCam; sh.uniforms.uR = this.uR;
      // Нормаль травинки всегда «вверх» с обеих сторон: иначе изнанка у Ламберта получается чёрной
      sh.fragmentShader = sh.fragmentShader.replace('#include <normal_fragment_begin>', THREE.ShaderChunk.normal_fragment_begin.replaceAll('normal *= faceDirection;', ''));
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nuniform float uTime; uniform vec3 uCam; uniform float uR; attribute float aType;')
        .replace('#include <uv_vertex>', '#include <uv_vertex>\nvMapUv = vMapUv * 0.5 + vec2(mod(aType, 2.0), floor(aType * 0.5)) * 0.5;')
        .replace('#include <begin_vertex>', `#include <begin_vertex>
          vec3 ip = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]);
          float gd = distance(ip.xz, uCam.xz);
          float fade = 1.0 - smoothstep(uR * 0.65, uR, gd);
          transformed.y *= fade;
          float hh = max(transformed.y, 0.0);
          float wv = sin(uTime * 1.7 + ip.x * 0.31 + ip.z * 0.23) + 0.5 * sin(uTime * 3.3 + ip.x * 0.9);
          transformed.x += wv * 0.09 * hh; transformed.z += wv * 0.05 * hh;`);
    };
    mat.customProgramCacheKey = () => 'grass';
    this.mesh = new THREE.InstancedMesh(g, mat, this.cap);
    this.mesh.count = 0;
    this.mesh.frustumCulled = false;
    this.mesh.receiveShadow = receiveShadow;
    this.mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(this.cap * 3), 3);
    scene.add(this.mesh);
    this.chunks = new Map();
    this.cx = 1e9; this.cz = 1e9;
    this.CS = 10;
  }
  chunk(i, j) {
    const key = i * 1000 + j;
    let ch = this.chunks.get(key);
    if (ch) return ch;
    const w = this.world, CS = this.CS, r = rng((i * 73856093) ^ (j * 19349663));
    const n = Math.round(CS * CS * this.density);
    const mats = [], cols = [], types = [];
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), p = new THREE.Vector3(), s = new THREE.Vector3();
    for (let k = 0; k < n; k++) {
      const x = i * CS + r() * CS, z = j * CS + r() * CS;
      const gw = w.grassAt(x, z);
      if (gw < 0.35 || r() > gw) continue;
      const y = w.height(x, z);
      if (w.groundAt(x, z, y + 0.3) > y + 0.1) continue;
      // Вид травы: высокая растёт куртинами, цветы — полянами, папоротник — в лесу
      const type = w.coverAt(x, z, r());
      const sc = (0.7 + r() * 0.75) * (type === 3 ? 1.35 : type === 2 ? 0.95 : 1);
      const sh = type === 1 ? 1.75 : type === 3 ? 0.85 : 1;
      e.set((r() - 0.5) * 0.2, r() * Math.PI * 2, (r() - 0.5) * 0.2);
      q.setFromEuler(e);
      m4.compose(p.set(x, y - 0.03, z), q, s.set(sc, sc * (0.8 + r() * 0.6) * sh, sc));
      mats.push(...m4.elements);
      types.push(type);
      const v = 0.75 + r() * 0.35;
      if (type === 2 && !this.dry) cols.push(0.82 * v, 0.82 * v, 0.82 * v); // у цветов свои краски
      else { const t = w.tintAt(x, z); cols.push(t[0] * v, t[1] * v, t[2] * v); }
    }
    ch = { mats: new Float32Array(mats), cols: new Float32Array(cols), types: new Float32Array(types) };
    this.chunks.set(key, ch);
    return ch;
  }
  // Трава в области пересчитывается (после взрыва её там меньше или нет вовсе)
  invalidate(x, z, r) {
    if (!this.enabled) return;
    const CS = this.CS;
    for (let j = Math.floor((z - r) / CS); j <= Math.floor((z + r) / CS); j++) {
      for (let i = Math.floor((x - r) / CS); i <= Math.floor((x + r) / CS); i++) this.chunks.delete(i * 1000 + j);
    }
    this.cx = 1e9;
  }
  update(cam) {
    if (!this.enabled) return;
    this.uCam.value.copy(cam);
    const cx = Math.floor(cam.x / this.CS), cz = Math.floor(cam.z / this.CS);
    if (cx === this.cx && cz === this.cz) return;
    this.cx = cx; this.cz = cz;
    const rr = Math.ceil(this.R / this.CS);
    const M = this.mesh.instanceMatrix.array, C = this.mesh.instanceColor.array;
    let n = 0;
    for (let dj = -rr; dj <= rr; dj++) for (let di = -rr; di <= rr; di++) {
      if (Math.hypot(di, dj) > rr + 0.8) continue;
      const ch = this.chunk(cx + di, cz + dj);
      const cnt = ch.cols.length / 3;
      const take = Math.min(cnt, this.cap - n);
      if (take <= 0) continue;
      M.set(ch.mats.subarray(0, take * 16), n * 16);
      C.set(ch.cols.subarray(0, take * 3), n * 3);
      this.aType.array.set(ch.types.subarray(0, take), n);
      n += take;
    }
    this.mesh.count = n;
    this.mesh.instanceMatrix.needsUpdate = true;
    this.mesh.instanceColor.needsUpdate = true;
    this.aType.needsUpdate = true;
  }
}
