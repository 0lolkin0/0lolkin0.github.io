# Руки для игры: сетка правой кисти с предплечьем (левая — её отражение), кости, позы хвата и затенение от контакта с оружием.
# python hands.py --ao <оружие ...> — затенение; python hands.py --link — всё вместе в front-1918/models/hands.bin
import sys, os, json, math, zlib, struct
HERE = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, HERE)
import numpy as np
from hand import *
CACHE = os.environ.get('GUN_CACHE', '/tmp/guncache'); GAME = os.path.join(HERE, '..', '..', 'front-1918')

def mesh():
    """Сглаженная сетка: вершины, треугольники, веса, цвет кожи с ногтями, доля «пути к кончикам пальцев» для перчаток."""
    import bpy, studio; studio.clear(); H = load(); me = bpy.data.meshes.new('h'); me.from_pydata([tuple(p) for p in H['V']], [], H['F']); o = bpy.data.objects.new('h', me); bpy.context.scene.collection.objects.link(o)
    for k, b in enumerate(BONES):
        g = o.vertex_groups.new(name=b)
        for i, w in enumerate(H['W'][:, k]):
            if w > 1e-4: g.add([i], float(w), 'REPLACE')
    m = o.modifiers.new('s', 'SUBSURF'); m.levels = 1; dg = bpy.context.evaluated_depsgraph_get(); e = bpy.data.meshes.new_from_object(o.evaluated_get(dg), preserve_all_data_layers=True, depsgraph=dg); V = np.array([q.co for q in e.vertices]); W = np.zeros((len(V), len(BONES)))
    for i, q in enumerate(e.vertices):
        for g in q.groups: W[i, g.group] = g.weight
    F = []; [F.extend([(p.vertices[0], p.vertices[1], p.vertices[2]), (p.vertices[0], p.vertices[2], p.vertices[3])] if len(p.vertices) == 4 else [tuple(p.vertices)]) for p in e.polygons]; F = np.array(F)
    # порядок: сначала кисть с запястьем, потом остальное предплечье (под рукавом его не рисуем)
    z = V[F][:, :, 2].max(1); o2 = np.argsort(z > 62, kind='stable'); F = F[o2]; near = int((z <= 62).sum()); seen = -np.ones(len(V), int); c = 0
    for i in F.reshape(-1):
        if seen[i] < 0: seen[i] = c; c += 1
    inv = np.argsort(np.where(seen < 0, 10 ** 9, seen))[:c]; V, W, F = V[inv], W[inv], seen[F]
    n = np.zeros_like(V); a = np.cross(V[F[:, 1]] - V[F[:, 0]], V[F[:, 2]] - V[F[:, 0]]); [np.add.at(n, F[:, k], a) for k in range(3)]; n /= np.linalg.norm(n, axis=1)[:, None]
    # Цвет: основа, костяшки и подушечки краснее, ногти светлее
    s2l = lambda h: np.array([(((h >> k) & 255) / 255) ** 2.2 for k in (16, 8, 0)]); base = s2l(0xa98268); red = s2l(0xa36b57); palm = s2l(0xb58a72); nail = s2l(0xc6a08c); C = np.tile(base, (len(V), 1)); T = np.zeros(len(V)); hd, tl = H['head'], H['tail']
    mix = lambda c, k: (C * (1 - k[:, None]) + c * k[:, None])
    C = mix(palm, np.clip(-n[:, 1] * 1.2 - .1, 0, .8) * (V[:, 2] < 5))
    for a in FING:
        for b in '123':
            bn = f'f{a}{b}'; r = np.linalg.norm(V - hd[bn], axis=1); C = mix(red, np.clip(1 - r / 15, 0, 1) * (.75 if b != '1' or a == '1' else .5))
        d = norm(tl[f'f{a}3'] - hd[f'f{a}3']); L = np.linalg.norm(tl[f'f{a}3'] - hd[f'f{a}3']); q = V - hd[f'f{a}3']; t = q @ d / L; dors = -np.cross(H['axis'][f'f{a}3'], d); side = np.cross(d, dors); w = W[:, BONES.index(f'f{a}3')]
        C = mix(red, np.clip((t - .55) * 1.6, 0, .55) * (w > .5)); nm = (w > .6) & (t > (.42 if a != '1' else .36)) & (n @ dors > .52) & (np.abs(q @ side) < (6.6 if a == '1' else 5.0)); C[nm] = nail * (0.94 + .06 * t[nm])[:, None]
        # доля пути: 0 — запястье, 0,5 — основание пальца, 1 — кончик
        for k, b in enumerate('123'): db = norm(tl[f'f{a}{b}'] - hd[f'f{a}{b}']); lb = np.linalg.norm(tl[f'f{a}{b}'] - hd[f'f{a}{b}']); wb = W[:, BONES.index(f'f{a}{b}')]; tt = np.clip((V - hd[f'f{a}{b}']) @ db / lb, 0, 1); T += wb * (.5 + (k + tt) / 6)
    pw = W[:, [BONES.index(b) for b in ('wrist', 'mc2', 'mc3', 'mc4', 'mc5')]].sum(1); T += pw * np.clip(.42 - .4 * (V[:, 2] + 95) / 95, .05, .5); nailm = np.linalg.norm(C - nail, axis=1) < .03
    # четыре главные кости на вершину
    top = np.argsort(-W, 1)[:, :4]; tw = np.take_along_axis(W, top, 1); tw /= tw.sum(1, keepdims=True)
    return dict(V=V, N=n, F=F, near=near, C=C, T=T, nail=nailm, SI=top, SW=tw, W=W, H=H)

def poses():
    P = {}
    for f in sorted(os.listdir(CACHE)):
        if f.endswith('.pose.json'): P[f[:-10]] = json.load(open(os.path.join(CACHE, f)))
    return P
def q2m(q): x, y, z, w = q; return np.array([[1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)], [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)], [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)]])
def posed(M, p, left):
    """Сетка руки в позе p (как её увидит игра)."""
    S = np.diag([-1., 1, 1]) if left else np.eye(3); V = M['V'] @ S; hd = {k: v @ S for k, v in M['H']['head'].items()}; T = {}
    for b in BONES:
        q = np.eye(3) if b in ('wrist', 'fore') else q2m(p['j'][b]); a = PAR[b]
        if a is None: T[b] = (q, hd[b])
        else: R, t = T[a]; T[b] = (R @ q, R @ (hd[b] - hd[a]) + t)
    out = np.zeros_like(V)
    for k, b in enumerate(BONES): w = M['W'][:, k:k + 1]; R, t = T[b]; out += w * ((V - hd[b]) @ R.T + t)
    return out @ q2m(p['q']).T + np.array(p['p'])

def ao(names):
    import bpy, lib; from mathutils.bvhtree import BVHTree
    M = mesh(); P = poses(); n_near = int(M['F'][:M['near']].max()) + 1
    for nm in names:
        p = P[nm]; meta = json.load(open(os.path.join(CACHE, nm + '.json')))['meta']; G = json.load(open(os.path.join(CACHE, nm + '.mesh.json'))); VV, FF, off = [], [], 0
        for k, g in G.items():
            if k in meta.get('hide', ()): continue
            VV.append(np.array(g['v'])); FF.append(np.array(g['f']) + off); off += len(g['v'])
        hv = {}
        for s in 'RL': hv[s] = posed(M, p[s], s == 'L'); f = M['F'][:M['near']]; VV.append(hv[s]); FF.append((f[:, ::-1] if s == 'L' else f) + off); off += len(hv[s])
        V, F = np.concatenate(VV), np.concatenate(FF); tr = BVHTree.FromPolygons(V.tolist(), F.tolist(), all_triangles=True); out = {}
        for s in 'RL':
            v = hv[s][:n_near]; f = M['F'][:M['near']]; f = f[:, ::-1] if s == 'L' else f; n = np.zeros_like(hv[s]); a = np.cross(hv[s][f[:, 1]] - hv[s][f[:, 0]], hv[s][f[:, 2]] - hv[s][f[:, 0]]); [np.add.at(n, f[:, k], a) for k in range(3)]; n = n[:n_near]; n /= np.maximum(1e-9, np.linalg.norm(n, axis=1))[:, None]
            q = lib.ao(v + n * .5, n, tr, 45, 28); out[s] = np.round(np.clip(q, 0, 1) * 255).astype(int).tolist()
        json.dump(out, open(os.path.join(CACHE, nm + '.ao.json'), 'w')); print(nm, 'затенение рук', round(float(np.mean(out['R'])) / 255, 2), round(float(np.mean(out['L'])) / 255, 2), flush=True)

def link():
    M = mesh(); P = poses(); n = len(M['V']); nn = int(M['F'][:M['near']].max()) + 1; lo, hi = M['V'].min(0), M['V'].max(0); s = float((hi - lo).max()) / 65000
    head = dict(n=n, i=len(M['F']) * 3, near=M['near'] * 3, nn=nn, o=lo.round(4).tolist(), s=s, bones=[dict(n=b, p=BONES.index(PAR[b]) if PAR[b] else -1, h=M['H']['head'][b].round(3).tolist()) for b in BONES], elbow=M['H']['elbow'].round(2).tolist(), poses={}, ao=[])
    body = np.round((M['V'] - lo) / s).astype('<u2').tobytes() + np.round(M['N'] * 127).astype(np.int8).tobytes() + np.round(np.clip(M['C'], 0, 1) ** (1 / 2.2) * 255).astype(np.uint8).tobytes() + np.round(np.clip(M['T'], 0, 1) * 255).astype(np.uint8).tobytes() + M['nail'].astype(np.uint8).tobytes() + M['SI'].astype(np.uint8).tobytes() + np.round(M['SW'] * 255).astype(np.uint8).tobytes()
    if len(body) % 2: body += b'\0'
    body += M['F'].astype('<u2').tobytes()
    for k, p in P.items():
        a = json.load(open(os.path.join(CACHE, k + '.ao.json'))) if os.path.exists(os.path.join(CACHE, k + '.ao.json')) else None; f = lambda q: dict(p=q['p'], q=[round(v, 4) for v in q['q']], j=[[round(v, 4) for v in q['j'][b]] for b in BONES[2:]]); head['poses'][k] = {x: f(p[x]) for x in p if isinstance(p[x], dict) and 'q' in p[x]}; head['poses'][k]['pull'] = {b: [round(v, 4) for v in q] for b, q in p['pull'].items()}; head['poses'][k]['kind'] = p.get('kind')
        if a: head['ao'].append(k); body += bytes(a['R']) + bytes(a['L'])
    hj = json.dumps(head, separators=(',', ':')).encode(); hj += b' ' * (-len(hj) % 4); z = zlib.compress(struct.pack('<I', len(hj)) + hj + body, 9); open(os.path.join(GAME, 'models', 'hands.bin'), 'wb').write(z); print('hands.bin:', n, 'верш.', len(M['F']), 'тр. (кисть', M['near'], ');', len(P), 'поз;', len(z) // 1024, 'КБ')

if __name__ == '__main__':
    if '--ao' in sys.argv: ao([a for a in sys.argv[1:] if a[0] != '-'])
    else: link()
