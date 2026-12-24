// Модели оружия и рук: собраны в Blender (исходники — папка models/front-1918), здесь распаковываются из models/guns.bin.
// Вершина: место, нормаль, цвет, материал (металл, шероховатость, узор, потёртая кромка) и затенение
import * as THREE from './three.module.min.js';

let PACK = null, BUF = null, OFF = 0;
export const arsenal = () => PACK;
export const hasGun = (id) => !!(PACK && PACK.guns[id]);
export const gunMeta = (id) => (hasGun(id) ? PACK.guns[id].meta : null);

export async function loadArsenal(url = 'models/guns.bin') {
  try {
    const r = await fetch(url);
    if (!r.ok) throw new Error('models: ' + r.status);
    const z = await r.arrayBuffer();
    BUF = new Uint8Array(await inflate(z));
    const n = new DataView(BUF.buffer, BUF.byteOffset).getUint32(0, true);
    PACK = JSON.parse(new TextDecoder().decode(BUF.subarray(4, 4 + n)));
    OFF = 4 + n;
  } catch (e) { console.error('Модели оружия не загрузились', e); }
  return PACK;
}
// Встроенная распаковка браузера; в старых (iOS до 16.4) — своя
export async function inflate(buf) {
  if (typeof DecompressionStream === 'function') {
    try { return await new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer(); } catch (_) {}
  }
  return tinyInflate(new Uint8Array(buf).subarray(2)).buffer;
}
function tinyInflate(s) {
  let out = new Uint8Array(s.length * 5), op = 0, p = 0, bit = 0, hold = 0;
  const need = (n) => { if (op + n > out.length) { const o = new Uint8Array((op + n) * 2); o.set(out); out = o; } };
  const bits = (n) => { while (bit < n) { hold |= s[p++] << bit; bit += 8; } const v = hold & ((1 << n) - 1); hold >>>= n; bit -= n; return v; };
  const tree = (L) => { const cnt = new Uint16Array(16), off = new Uint16Array(16), sym = new Uint16Array(L.length); for (const l of L) cnt[l]++; cnt[0] = 0; for (let i = 1; i < 16; i++) off[i] = off[i - 1] + cnt[i - 1]; for (let i = 0; i < L.length; i++) if (L[i]) sym[off[L[i]]++] = i; return { cnt, sym }; };
  const get = (t) => { let code = 0, first = 0, idx = 0; for (let l = 1; l < 16; l++) { code |= bits(1); const c = t.cnt[l]; if (code - c < first) return t.sym[idx + code - first]; idx += c; first = (first + c) << 1; code <<= 1; } throw new Error('inflate'); };
  const LB = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258], LE = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
  const DB = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577], DE = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
  let last = 0, fl = null, fd = null;
  while (!last) {
    last = bits(1);
    const type = bits(2);
    if (type === 0) { hold = 0; bit = 0; const n = s[p] | (s[p + 1] << 8); p += 4; need(n); out.set(s.subarray(p, p + n), op); op += n; p += n; continue; }
    let lt, dt;
    if (type === 1) {
      if (!fl) { const L = new Uint8Array(288); L.fill(8, 0, 144); L.fill(9, 144, 256); L.fill(7, 256, 280); L.fill(8, 280, 288); fl = tree(L); fd = tree(new Uint8Array(30).fill(5)); }
      lt = fl; dt = fd;
    } else {
      const nl = bits(5) + 257, nd = bits(5) + 1, nc = bits(4) + 4, C = new Uint8Array(19), L = new Uint8Array(nl + nd);
      for (let i = 0; i < nc; i++) C[[16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15][i]] = bits(3);
      const ct = tree(C);
      for (let i = 0; i < nl + nd;) { const c = get(ct); if (c < 16) L[i++] = c; else { const v = c === 16 ? L[i - 1] : 0; let n = c === 16 ? 3 + bits(2) : c === 17 ? 3 + bits(3) : 11 + bits(7); while (n--) L[i++] = v; } }
      lt = tree(L.subarray(0, nl)); dt = tree(L.subarray(nl));
    }
    for (;;) {
      const c = get(lt);
      if (c < 256) { need(1); out[op++] = c; } else if (c === 256) break; else {
        const n = LB[c - 257] + bits(LE[c - 257]), d = get(dt), dist = DB[d] + bits(DE[d]);
        need(n); for (let i = 0; i < n; i++, op++) out[op] = out[op - dist];
      }
    }
  }
  return out.slice(0, op);
}

const CACHE = new Map();
// Геометрия части оружия, начало координат — в её оси. solid — затенение умножить на цвет (для общего материала солдат)
export function gunPart(id, name, solid = false) {
  const key = id + '/' + name + (solid ? '*' : '');
  if (CACHE.has(key)) return CACHE.get(key);
  const G = PACK && PACK.guns[id], h = G && G.parts[name];
  if (!h) return null;
  const n = h.n, m = h.i, B = BUF, base = OFF + h.at, S = h.s * 0.001, piv = h.p;
  const plane = (k) => { const a = base + k * 3 * n, o = new Int32Array(n); let v = 0; for (let i = 0; i < n; i++) { const z = B[a + i] | (B[a + n + i] << 8) | (B[a + 2 * n + i] << 16); v += (z >>> 1) ^ -(z & 1); o[i] = v; } return o; };
  const X = plane(0), Y = plane(1), Z = plane(2), U = plane(3), V = plane(4), at = base + 15 * n;
  const pos = new Float32Array(n * 3), nor = new Int16Array(n * 4), col = solid ? new Float32Array(n * 3) : new Uint16Array(n * 4), pb = new Uint8Array(n * 4);
  const ox = (h.o[0] - piv[0]) * 0.001, oy = (h.o[1] - piv[1]) * 0.001, oz = (h.o[2] - piv[2]) * 0.001;
  for (let i = 0; i < n; i++) {
    pos[i * 3] = X[i] * S + ox; pos[i * 3 + 1] = Y[i] * S + oy; pos[i * 3 + 2] = Z[i] * S + oz;
    let x = U[i] / 900, y = V[i] / 900; const z = 1 - Math.abs(x) - Math.abs(y);
    if (z < 0) { const t = (1 - Math.abs(y)) * (x >= 0 ? 1 : -1); y = (1 - Math.abs(x)) * (y >= 0 ? 1 : -1); x = t; }
    const l = 32767 / Math.hypot(x, y, z); nor[i * 4] = x * l; nor[i * 4 + 1] = y * l; nor[i * 4 + 2] = z * l;
    const c = G.pal[B[at + i]], ao = B[at + n + i], e = B[at + 2 * n + i];
    if (solid) { const k = 0.35 + 0.65 * ao / 255; col[i * 3] = c[0] * k; col[i * 3 + 1] = c[1] * k; col[i * 3 + 2] = c[2] * k; } else { col[i * 4] = c[0] * 65535; col[i * 4 + 1] = c[1] * 65535; col[i * 4 + 2] = c[2] * 65535; col[i * 4 + 3] = ao * 257; }
    pb[i * 4] = c[3] * 255; pb[i * 4 + 1] = c[4] * 255; pb[i * 4 + 2] = solid ? SOLID_PAT[Math.round(c[5] * 15)] : Math.round(c[5] * 15) * 17; pb[i * 4 + 3] = e;
  }
  const it = at + 3 * n, idx = n > 65535 ? new Uint32Array(m) : new Uint16Array(m);
  let hw = 0;
  for (let i = 0; i < m; i++) { const v = hw - (B[it + i] | (B[it + m + i] << 8)); idx[i] = v; if (v >= hw) hw = v + 1; }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 4, true));
  g.setAttribute('color', solid ? new THREE.BufferAttribute(col, 3) : new THREE.BufferAttribute(col, 4, true));
  g.setAttribute('aPbr', new THREE.BufferAttribute(pb, 4, true));
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  g.computeBoundingSphere();
  CACHE.set(key, g);
  return g;
}
// Узоры общего материала солдат: 1 — сталь, 2 — дерево, 3 — гладкое, 4 — кожа (число — доля от 255, как в util.js)
const SOLID_PAT = [191, 64, 128, 191, 255, 0, 128, 64, 64, 64, 191, 64, 191, 64, 191, 191];
export const partPivot = (id, name) => { const p = PACK.guns[id].parts[name].p; return [p[0] * 0.001, p[1] * 0.001, p[2] * 0.001]; };
export const gunParts = (id) => Object.keys(PACK.guns[id].parts).filter((k) => !k.startsWith('lod'));
