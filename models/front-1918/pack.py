# Упаковка моделей для игры: python pack.py [оружие ...] — собирает каждое, считает затенение и кладёт в кэш;
# python pack.py --link — складывает кэш в front-1918/models/guns.bin (сжатый) и js/gundata.js (точки хвата, прицелы)
import sys, os, json, zlib, time, struct, importlib
HERE = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, HERE)
import numpy as np
CACHE = os.environ.get('GUN_CACHE', '/tmp/guncache'); GAME = os.path.join(HERE, '..', '..', 'front-1918')
SEP = ['p08', 'm1911', 'c96', 'c93', 'nagant']

NQ = 900   # точность нормалей: около 0,06 градуса, зато сжимается вдвое лучше
def octa(n):
    n = n / np.maximum(1e-9, np.abs(n).sum(1, keepdims=True)); x, y, z = n.T
    s = lambda a: np.where(a >= 0, 1.0, -1.0)
    ox = np.where(z >= 0, x, (1 - np.abs(y)) * s(x)); oy = np.where(z >= 0, y, (1 - np.abs(x)) * s(y))
    return np.stack([ox, oy], 1)

def order(idx, n):
    """Вершины — в порядке первого появления: индексы идут почти подряд и хорошо сжимаются."""
    f = idx.reshape(-1); seen = -np.ones(n, int); c = 0; out = np.empty(len(f), int)
    for i, a in enumerate(f):
        if seen[a] < 0: seen[a] = c; c += 1
        out[i] = seen[a]
    return out, np.argsort(np.where(seen < 0, n + 1, seen))[:c]

def encode(part, pal):
    """Часть → байты: позиции int16 (по осям, разностями), нормали, материал, затенение, кромки, индексы."""
    P, N, C, B, A, I = part['pos'], part['nor'], part['col'], part['pb'], part['ao'], part['idx']
    # соседние треугольники рядом: сортировка по центру вдоль ствола
    order_t = np.argsort(np.round(P[I].mean(1)[:, 2] / 2.0) * 1e4 + P[I].mean(1)[:, 1], kind='stable'); I = I[order_t]
    f, perm = order(I, len(P)); P, N, C, B, A = P[perm], N[perm], C[perm], B[perm], A[perm]
    lo, hi = P.min(0), P.max(0); s = max(0.035, float((hi - lo).max()) / 65000); o = (lo + hi) / 2
    q = np.round((P - o) / s).astype(np.int32); on = np.round(octa(N) * NQ).astype(np.int32)
    mat = np.empty(len(P), np.uint8)
    for i in range(len(P)):
        k = tuple(np.round(C[i], 4)) + tuple(np.round(B[i][:3], 3)); mat[i] = pal.setdefault(k, len(pal))
    d = lambda a: np.diff(a, prepend=0)
    zz = lambda a: ((a << 1) ^ (a >> 31)).astype(np.uint32)
    planes = [zz(d(q[:, k])) for k in range(3)] + [zz(d(on[:, k])) for k in range(2)]
    hw = np.maximum.accumulate(np.concatenate([[0], f[:-1] + 1])); ix = (np.maximum(hw, 0) - f).astype(np.uint32)
    blob = b''
    for a in planes: blob += (a & 255).astype(np.uint8).tobytes() + ((a >> 8) & 255).astype(np.uint8).tobytes() + ((a >> 16) & 255).astype(np.uint8).tobytes()
    blob += mat.tobytes() + np.round(np.clip(A, 0, 1) * 255).astype(np.uint8).tobytes() + np.round(np.clip(B[:, 3], 0, 1) * 255).astype(np.uint8).tobytes()
    blob += (ix & 255).astype(np.uint8).tobytes() + ((ix >> 8) & 255).astype(np.uint8).tobytes()
    assert ix.max() < 65536
    u, v, x = part['pivot']
    return dict(n=len(P), i=len(f), o=[round(float(k), 4) for k in o], s=s, p=[x, v, -u]), blob

def thin(M, target):
    """Упрощённая модель для чужих рук: лишние треугольники схлопываются, цвет и материал берутся у ближайшей исходной вершины."""
    import bpy
    from mathutils.kdtree import KDTree
    key = np.round(M['pos'] * 50).astype(np.int64); _, first, inv = np.unique(key, axis=0, return_index=True, return_inverse=True); inv = inv.reshape(-1)
    P = M['pos'][first]; F = inv[M['idx']]; F = F[(F[:, 0] != F[:, 1]) & (F[:, 1] != F[:, 2]) & (F[:, 0] != F[:, 2])]
    me = bpy.data.meshes.new('t'); me.from_pydata([tuple(map(float, p)) for p in P], [], [tuple(map(int, f)) for f in F]); me.validate(); o = bpy.data.objects.new('t', me); bpy.context.scene.collection.objects.link(o)
    if len(F) > target: m = o.modifiers.new('d', 'DECIMATE'); m.ratio = target / len(F); m.use_collapse_triangulate = True
    me = o.evaluated_get(bpy.context.evaluated_depsgraph_get()).data
    # материал треугольника — у ближайшей по месту и нормали вершины исходника
    t = KDTree(len(M['pos'])); [t.insert(tuple(map(float, p)), i) for i, p in enumerate(M['pos'])]; t.balance()
    pos, nor, col, pb, ao = [], [], [], [], []
    fn = [np.array(f.normal) for f in me.polygons]; vf = [[] for _ in me.vertices]
    for f in me.polygons:
        for v in f.vertices: vf[v].append(f.index)
    area = [f.area for f in me.polygons]
    for f in me.polygons:
        c = f.center; n0 = fn[f.index]; best = min(t.find_n(tuple(c), 14), key=lambda q: q[2] + 6 * (1 - float(np.dot(M['nor'][q[1]], n0))))[1]
        for v in f.vertices:
            s = sum((fn[k] * area[k] for k in vf[v] if np.dot(fn[k], n0) > 0.72), np.zeros(3)); l = np.linalg.norm(s); p = me.vertices[v].co
            pos.append(tuple(p)); nor.append(s / l if l > 1e-9 else n0); col.append(M['col'][best]); pb.append(M['pb'][best] * (1, 1, 1, 0)); ao.append(np.mean([M['ao'][q[1]] for q in t.find_n(tuple(p), 4)]))
    pos, nor, col, pb, ao = map(np.array, (pos, nor, col, pb, ao))
    key = np.concatenate([np.round(pos * 50), np.round(nor * 30), np.round(col * 500), np.round(pb * 60)], 1).astype(np.int64)
    _, first, inv = np.unique(key, axis=0, return_index=True, return_inverse=True)
    return dict(pos=pos[first], nor=nor[first], col=col[first], pb=pb[first], ao=ao[first], idx=inv.reshape(-1, 3))

def make(name):
    import studio; studio.clear()
    import lib
    from lib import np as _np
    t = time.time(); out = dict(parts={}, blobs=[]); pal = {}
    def build(lod):
        studio.clear(); lib.LOD = lod
        if name in SEP: return importlib.import_module(name).build()
        return importlib.import_module('guns').BUILD[name]()
    g = build(0); raw = lib.collect(g, skip_ao=g.meta.get('skip_ao', ()))
    tri = 0
    for pn, p in raw.items(): h, b = encode(p, pal); out['parts'][pn] = h; out['blobs'].append(b); tri += h['i'] // 3
    os.makedirs(CACHE, exist_ok=True); json.dump({k: dict(v=np.round(r['pos'], 2).tolist(), f=r['idx'].tolist()) for k, r in raw.items()}, open(os.path.join(CACHE, name + '.mesh.json'), 'w'))   # для подбора хвата
    out['meta'] = g.meta; stats = [f'{tri} тр., {sum(h["n"] for h in out["parts"].values())} верш.']
    for lod in (1, 2):
        g = build(lod); raw = lib.collect(g, rays=20, aodist=40)
        hide = g.meta.get('hide', ()); K = [k for k in raw if k not in hide]; off = 0; M = dict(pos=[], nor=[], col=[], pb=[], ao=[], idx=[])
        for k in K:
            r = raw[k]
            for f in ('pos', 'nor', 'col', 'pb', 'ao'): M[f].append(r[f])
            M['idx'].append(r['idx'] + off); off += len(r['pos'])
        M = {k: np.concatenate(v) for k, v in M.items()}; M = thin(M, (1900, 420)[lod - 1]); M['pivot'] = (0, 0, 0)
        h, b = encode(M, pal); out['parts']['lod%d' % lod] = h; out['blobs'].append(b); stats.append(f'{h["i"] // 3}')
    out['pal'] = [list(map(float, k)) for k in pal]
    os.makedirs(CACHE, exist_ok=True)
    blob = b''.join(out.pop('blobs')); open(os.path.join(CACHE, name + '.bin'), 'wb').write(blob); json.dump(out, open(os.path.join(CACHE, name + '.json'), 'w'))
    print(f'{name}: {" / ".join(stats)}; {len(blob) // 1024} КБ, сжато {len(zlib.compress(blob, 9)) // 1024} КБ; {time.time() - t:.1f} с', flush=True)

def link():
    head = dict(guns={}); body = b''
    for f in sorted(os.listdir(CACHE)):
        if not f.endswith('.json') or f.endswith('.mesh.json') or f.endswith('.pose.json') or f.endswith('.hands.json'): continue
        n = f[:-5]; j = json.load(open(os.path.join(CACHE, f))); b = open(os.path.join(CACHE, n + '.bin'), 'rb').read(); at = len(body)
        for p in j['parts'].values(): p['at'] = at; at += p['n'] * 18 + p['i'] * 2
        assert at - len(body) == len(b), (n, at - len(body), len(b)); body += b
        head['guns'][n] = dict(parts=j['parts'], pal=[[round(v, 4) for v in q] for q in j['pal']], meta=j['meta'])
    hj = json.dumps(head, separators=(',', ':')).encode(); hj += b' ' * (-len(hj) % 4)
    raw = struct.pack('<I', len(hj)) + hj + body; z = zlib.compress(raw, 9)
    os.makedirs(os.path.join(GAME, 'models'), exist_ok=True); open(os.path.join(GAME, 'models', 'guns.bin'), 'wb').write(z)
    print('guns.bin:', len(raw) // 1024, 'КБ →', len(z) // 1024, 'КБ;', ', '.join(head['guns']))

if __name__ == '__main__':
    if '--link' in sys.argv: link()
    else:
        for n in sys.argv[1:]: make(n)
