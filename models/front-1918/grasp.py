# Хват: кисть подгоняется к оружию так, чтобы ладонь и подушечки пальцев легли на поверхность, а внутрь ничего не вошло.
# python grasp.py <оружие ...> — считает позы правой и левой рук и кладёт их в кэш рядом с моделями
import sys, os, json, math, time
HERE = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, HERE)
import numpy as np
from scipy.optimize import least_squares
from hand import *
CACHE = os.environ.get('GUN_CACHE', '/tmp/guncache')

# ---------- Поле расстояний до оружия ----------
class Field:
    def __init__(s, lo, hi, step=2.0): s.lo = np.array(lo, float); s.st = step; s.n = np.ceil((np.array(hi) - s.lo) / step).astype(int) + 1; s.g = np.full(tuple(s.n), 60.0)
    def fill(s, tree, cap=40):
        from mathutils import Vector
        ax = [s.lo[k] + np.arange(s.n[k]) * s.st for k in range(3)]
        for i, x in enumerate(ax[0]):
            for j, y in enumerate(ax[1]):
                for k, z in enumerate(ax[2]):
                    p = Vector((x, y, z)); h = tree.find_nearest(p, cap)
                    if h[0] is not None: d = p - h[0]; s.g[i, j, k] = min(s.g[i, j, k], -h[3] if d.dot(h[1]) < 0 else h[3])
        return s
    def __call__(s, P):
        q = (P - s.lo) / s.st; m = s.n - 1.001; c = np.clip(q, 0, m); out = np.linalg.norm(q - c, axis=1) * s.st; i = c.astype(int); f = c - i; g = s.g; x, y, z = i.T; fx, fy, fz = f.T
        a = g[x, y, z] * (1 - fx) + g[x + 1, y, z] * fx; b = g[x, y + 1, z] * (1 - fx) + g[x + 1, y + 1, z] * fx; c0 = g[x, y, z + 1] * (1 - fx) + g[x + 1, y, z + 1] * fx; d = g[x, y + 1, z + 1] * (1 - fx) + g[x + 1, y + 1, z + 1] * fx
        return (a * (1 - fy) + b * fy) * (1 - fz) + (c0 * (1 - fy) + d * fy) * fz + out

def gun_tree(name, lo, hi, parts=None, voxel=1.4):
    """Единая оболочка оружия (воксельная), чтобы внутренние стенки деталей не путали знак расстояния."""
    import bpy, studio; from mathutils.bvhtree import BVHTree
    P = json.load(open(os.path.join(CACHE, name + '.mesh.json'))); V, F, off = [], [], 0
    for k, p in P.items():
        if parts and k not in parts: continue
        v = np.array(p['v']); f = np.array(p['f']); V.append(v); F.append(f + off); off += len(v)   # целиком: у обрезанной сетки нет внутренности
    V = np.concatenate(V); F = np.concatenate(F); studio.clear(); me = bpy.data.meshes.new('g'); me.from_pydata([tuple(map(float, q)) for q in V], [], [tuple(map(int, q)) for q in F]); o = bpy.data.objects.new('g', me); bpy.context.scene.collection.objects.link(o)
    m = o.modifiers.new('r', 'REMESH'); m.mode = 'VOXEL'; m.voxel_size = voxel; e = o.evaluated_get(bpy.context.evaluated_depsgraph_get()).data
    n = len(e.vertices); co = np.empty(n * 3); e.vertices.foreach_get('co', co); co = co.reshape(-1, 3); q = np.empty(len(e.loops), int); e.loops.foreach_get('vertex_index', q); q = q.reshape(-1, 4) if len(q) == 4 * len(e.polygons) else np.array([list(p.vertices)[:3] for p in e.polygons]); c = co[q].mean(1)
    q = q[np.all((c > np.array(lo) - 45) & (c < np.array(hi) + 45), 1)]; return BVHTree.FromPolygons(co.tolist(), q.tolist())

# ---------- Подбор ----------
LIM = {}   # пределы углов: (сгиб от, до, отведение ±, скручивание ±)
for a in '2345': LIM[f'f{a}1'] = (-12, 88, 14, 0); LIM[f'f{a}2'] = (2, 108, 0, 0); LIM[f'f{a}3'] = (0, 74, 0, 0)
LIM['f11'] = (-34, 46, 40, 36); LIM['f12'] = (-12, 58, 0, 0); LIM['f13'] = (-14, 72, 0, 0); LIM['mc4'] = (0, 9, 0, 0); LIM['mc5'] = (0, 16, 0, 0)

class Grasp:
    def __init__(s, hand, field):
        s.h = hand; s.f = field; V, W = hand.V, hand.W; n = np.zeros_like(V)
        for q in hand.F:
            a = np.cross(V[q[1]] - V[q[0]], V[q[2]] - V[q[0]])
            for i in q: n[i] += a
        s.N = n / np.maximum(1e-9, np.linalg.norm(n, axis=1))[:, None]; dom = W.argmax(1); s.skin_i = [i for i in range(len(V)) if dom[i] != 1 and V[i][2] < 12]
        s.sets = {}
        for a in FING:
            for b in '123':
                bn = f'f{a}{b}'; d = norm(hand.tail[bn] - hand.head[bn]); pal = np.cross(hand.ax[bn], d); k = BONES.index(bn); s.sets[bn] = [i for i in range(len(V)) if W[i, k] > .55 and s.N[i].dot(pal) > .55]
        pw = [BONES.index(b) for b in ('wrist', 'mc2', 'mc3', 'mc4', 'mc5')]; s.sets['palm'] = [i for i in range(len(V)) if W[i, pw].sum() > .6 and -92 < V[i][2] < -14 and s.N[i][1] < -.55]
        s.sets['thenar'] = [i for i in range(len(V)) if W[i, BONES.index('f11')] > .5 and s.N[i][1] < -.3]
        s.names = [b for b in BONES if b in LIM]; s.lay = []
        for b in s.names:
            lo, hi, ab, tw = LIM[b]; s.lay.append((b, 0, lo, hi))
            if ab: s.lay.append((b, 1, -ab, ab))
            if tw: s.lay.append((b, 2, -tw, tw))
    def angles(s, x):
        th = {}
        for (b, k, _, _), v in zip(s.lay, x): q = list(th.get(b, (0, 0, 0))); q[k] = v; th[b] = tuple(q)
        return th
    def base(s, x, R0, t0):
        r = np.radians(x[3:6]); a = np.linalg.norm(r); return (rot(r, a) if a > 1e-9 else np.eye(3)) @ R0, t0 + x[:3]
    def solve(s, R0, t0, contact, targets=(), prior=None, fixed=(), move=(14, 24), it=60, pen=2.2):
        """contact: {набор: вес}; targets: [(набор точек, точка в осях оружия, вес[, направление, вес направления])]."""
        h = s.h; idx = s.skin_i; pos = {i: k for k, i in enumerate(idx)}; ctr = np.array(t0, float)
        C = [(np.array([pos[i] for i in s.sets[k] if i in pos]), math.sqrt(w / max(1, len(s.sets[k])))) for k, w in contact.items()]
        JT = [(q[0][1:], np.array(q[1], float), math.sqrt(q[2])) for q in targets if isinstance(q[0], str) and q[0][0] == '@']; targets = [q for q in targets if not (isinstance(q[0], str) and q[0][0] == '@')]
        T = [(np.array([pos[i] for i in s.sets[q[0]] if i in pos]) if isinstance(q[0], str) else np.array([pos[i] for i in q[0]]), np.array(q[1], float), math.sqrt(q[2]), q[3] if len(q) > 3 else None, math.sqrt(q[4]) if len(q) > 4 else 0, q[0]) for q in targets]
        p0 = np.array([(prior or {}).get(b, (0, 0, 0))[k] if isinstance((prior or {}).get(b, 0), tuple) else ((prior or {}).get(b, 0) if k == 0 else 0) for b, k, _, _ in s.lay], float); lo = np.array([l[2] for l in s.lay], float); hi = np.array([l[3] for l in s.lay], float); p0 = np.clip(p0, lo + .5, hi - .5)
        for b in fixed:
            for i, l in enumerate(s.lay):
                if l[0] == b: lo[i] = p0[i] - .02; hi[i] = p0[i] + .02
        X0 = np.concatenate([np.zeros(6), p0]); LO = np.concatenate([[-move[0]] * 3, [-move[1]] * 3, lo]); HI = np.concatenate([[move[0]] * 3, [move[1]] * 3, hi]); Vh = h.V[idx]; Wh = h.W[idx]
        def pts(x): R, t = s.base(x[:6], R0, ctr); m = h.mats(s.angles(x[6:])); P = np.zeros_like(Vh); [np.add(P, Wh[:, k:k + 1] * ((Vh - h.head[b]) @ m[b][0].T + m[b][1]), out=P) for k, b in enumerate(BONES) if b != 'fore']; return P @ R.T + t, R, t, m
        PAIRS = [('2', '3'), ('3', '4'), ('4', '5')]
        def res(x):
            P, R, t, m = pts(x); d = s.f(P); out = [np.clip(-d - .3, 0, 30) * pen / 3.0]
            for i, w in C: q = np.clip(d[i], -2, 60); out.append(np.where(q < 8, q, 8 + (q - 8) * .45) * w * .55)   # дальние точки тянет слабее, но тянет
            for i, q, w, dr, wd, nm in T:
                out.append((P[i].mean(0) - q) * w * .3)
                if dr is not None: bn = nm; dd = R @ m[bn][0] @ norm(h.tail[bn] - h.head[bn]); out.append((dd - np.array(dr)) * wd * 4)
            for b, q, w in JT: out.append((R @ m[b][1] + t - q) * w * .3)
            # соседние пальцы не входят друг в друга
            J = {}
            for a in '2345':
                for b in '23': J[a + b] = m[f'f{a}{b}'][1]
                J[a + '4'] = m[f'f{a}3'][0] @ (h.tail[f'f{a}3'] - h.head[f'f{a}3']) + m[f'f{a}3'][1]
            sep = []
            for a, b in PAIRS:
                for k, r in (('2', 18.4), ('3', 16.6), ('4', 14.8)): sep.append(max(0, r - np.linalg.norm(J[a + k] - J[b + k])) * .8)
            tt = [m['f12'][1], m['f13'][1], m['f13'][0] @ (h.tail['f13'] - h.head['f13']) + m['f13'][1]]
            for q in (tt[1], tt[2], (tt[1] + tt[2]) / 2):
                for a in '234':
                    A = [m[f'f{a}1'][1], J[a + '2'], J[a + '3'], J[a + '4']]
                    for u, w in zip(A, A[1:]): dv = w - u; k = np.clip((q - u).dot(dv) / dv.dot(dv), 0, 1); sep.append(max(0, 18.0 - np.linalg.norm(q - u - k * dv)) * .5)
            out.append(np.array(sep)); out.append((x[6:] - p0) * .018); out.append(x[:3] * .03); out.append(x[3:6] * .035)
            return np.concatenate(out)
        r = least_squares(res, X0, bounds=(LO, HI), max_nfev=it, diff_step=1e-3, x_scale=np.concatenate([[4.] * 3, [6.] * 3, [12.] * len(p0)]), method='trf'); x = r.x; P, R, t, m = pts(x); d = s.f(P)
        info = dict(cost=float(r.cost), pen=float(max(0, -d.min())), deep=int((d < -1.2).sum()), touch={k: round(float(np.median(d[C[i][0]])), 1) for i, k in enumerate(contact)})
        return dict(R=R, t=t, th=s.angles(x[6:]), info=info)

def basis(xh, yh):
    """Оси кисти в осях оружия: xh — от указательного к мизинцу (у левой наоборот), yh — тыл кисти."""
    x = norm(np.asarray(xh, float)); y = np.asarray(yh, float); y = norm(y - x * x.dot(y)); return np.stack([x, y, np.cross(x, y)], 1)
def G(u, v, x=0): return np.array([x, v, -u], float)

# ---------- Виды хвата ----------
RELAX = {'f21': 30, 'f22': 40, 'f23': 25, 'f31': 40, 'f32': 48, 'f33': 30, 'f41': 45, 'f42': 50, 'f43': 32, 'f51': 48, 'f52': 50, 'f53': 32, 'f11': (4, 0, 0), 'f12': 14, 'f13': 18}
WRAP = {'palm': .8, 'thenar': .5, 'f31': 1.2, 'f32': 1.6, 'f33': 1.6, 'f41': 1.2, 'f42': 1.6, 'f43': 1.6, 'f51': 1.0, 'f52': 1.3, 'f53': 1.3, 'f12': .8, 'f13': 1.4}

def pad(H, b, k0=.35, k1=.95):
    """Подушечка: точки ладонной стороны фаланги на отрезке k0..k1 её длины."""
    h = H.h; d = norm(h.tail[b] - h.head[b]); L = np.linalg.norm(h.tail[b] - h.head[b]); return [i for i in H.sets[b] if k0 < (h.V[i] - h.head[b]).dot(d) / L < k1]

def thumb_to(H, tip, along, tip_w=1.0):
    """Углы большого пальца, при которых его конец приходит в точку (оси кисти), а последние фаланги смотрят вдоль along."""
    h = H.h; along = norm(np.asarray(along, float)); lay = [l for l in H.lay if l[0].startswith('f1')]; best = None
    def th(x): d = {}; [d.setdefault(b, [0, 0, 0]).__setitem__(k, v) for (b, k, _, _), v in zip(lay, x)]; return {b: tuple(q) for b, q in d.items()}
    def f(x):
        m = h.mats(th(x)); e = m['f13'][0] @ (h.tail['f13'] - h.head['f13']) + m['f13'][1]; d = norm(e - m['f12'][1]); return np.concatenate([(e - tip) * .1 * tip_w, (d - along) * 2, x * .006])
    for x0 in ([0, 0, 0, 10, 10], [20, 25, 10, 5, 5], [-20, -25, -10, 5, 5], [20, -25, 10, 20, 20], [-20, 25, 20, 10, 10]):
        r = least_squares(f, np.array(x0, float), bounds=([l[2] for l in lay], [l[3] for l in lay]), max_nfev=60)
        if best is None or r.cost < best.cost: best = r
    return th(best.x)

def web_of(H):
    """Перепонка между большим и указательным пальцами: ею рука упирается в рукоять сзади. Находим лучом изнутри кисти наружу."""
    from mathutils import Vector; from mathutils.bvhtree import BVHTree
    h = H.h; tr = BVHTree.FromPolygons([tuple(v) for v in h.V], [tuple(q) for q in h.F]); o = h.head['wrist'] * .45 + h.head['f21'] * .3 + h.head['f12'] * .25; d = norm((h.head['f13'] + h.head['f22']) / 2 - o); p = tr.ray_cast(Vector(o), Vector(d))[0]
    c = np.array(p); e = np.linalg.norm(h.V - c, axis=1); return [int(i) for i in np.argsort(e)[:8]], c

def right_grip(H, M, psi=20, tilt=None, thumb=None, along=(-.2, .1, -1), knuckle=None, kw_=1.6, **kw):
    """Правая рука на рукояти или шейке приклада: перепонка упирается сзади, костяшки — сбоку, пальцы обхватывают спереди, большой — слева."""
    gu, gv, A = M['grip'][:3]; a = math.radians(A); down = np.array([0, -math.cos(a), math.sin(a)]); fwd = np.array([0, -math.sin(a), -math.cos(a)]); p = math.radians(psi)
    R = basis(down, np.array([1., 0, 0]) * math.cos(p) - fwd * math.sin(p)); tilt = A - 13 if tilt is None else tilt; R = rot([1, 0, 0], math.radians(tilt)) @ R   # кисть почти на одной линии с предплечьем, рукоять ложится в ладонь наискось
    kn = knuckle or M.get('knuckle') or (M['web'][0] + 47, M['web'][1] - 4, 25); K = G(*kn); t = K - R @ H.h.head['f21']; tr = M['trigger']
    T = [('@f21', K, kw_), (pad(H, 'f23', .3, 1.0), G(tr[0] + M.get('tf', 2.5), tr[1], M.get('tx', 1)), 6.0)]
    pr = dict(RELAX); pr.update({'f21': (22, -6, 0), 'f22': 40, 'f23': 24}); th = np.array(thumb if thumb is not None else M['thumb'], float); th = G(*th)
    pr.update(thumb_to(H, R.T @ (th - t), R.T @ np.array(along, float))); pr.update(kw.get('prior', {})); T.append((pad(H, 'f13', .2, 1.0), th, 2.4))
    c = dict(WRAP); c.update(kw.get('contact', {})); return H.solve(R, t, c, T, pr, it=kw.get('it', 45), move=kw.get('move', (18, 30)))

def box_of(pts, m=70): P = np.array(pts); return P.min(0) - m, P.max(0) + m

def dump(res, hand):
    q = lambda R: [round(float(v), 5) for v in mat2quat(R)]
    m = hand.mats(res['th']); out = dict(p=[round(float(v), 2) for v in res['t']], q=q(res['R']), j={})
    for b in BONES:
        if b in ('wrist', 'fore'): continue
        out['j'][b] = q(m[PAR[b]][0].T @ m[b][0])
    return out
def mat2quat(R):
    w = math.sqrt(max(0, 1 + R[0, 0] + R[1, 1] + R[2, 2])) / 2
    if w > 1e-3: return ((R[2, 1] - R[1, 2]) / (4 * w), (R[0, 2] - R[2, 0]) / (4 * w), (R[1, 0] - R[0, 1]) / (4 * w), w)
    i = int(np.argmax(np.diag(R))); j, k = (i + 1) % 3, (i + 2) % 3; r = math.sqrt(max(1e-12, 1 + R[i, i] - R[j, j] - R[k, k])); q = [0, 0, 0, 0]; q[i] = r / 2; q[j] = (R[j, i] + R[i, j]) / (2 * r); q[k] = (R[k, i] + R[i, k]) / (2 * r); q[3] = (R[k, j] - R[j, k]) / (2 * r); return tuple(q)

def left_under(H, C, halfw, halfh, roll=24, yaw=16, pitch=0, thumb=None, span=0, **kw):
    """Левая рука под цевьём: ладонь вверх, пальцы заходят справа, большой — слева. C — середина цевья в осях оружия."""
    p = math.radians(roll); R = basis([0, 0, -1.], [math.sin(p), -math.cos(p), 0]); R = rot([0, 1, 0], math.radians(yaw)) @ rot([1, 0, 0], math.radians(pitch)) @ R
    big = max(halfw, halfh); ph = np.array([2., -11 - halfh, -88 + min(18, max(0, big - 24)) * .9]); t = C - R @ ph
    pr = dict(RELAX); k = min(1, 24 / big); pr.update({f'f{a}1': (30 * k + 12, 0, 0) for a in '2345'}); pr.update({f'f{a}2': 46 * k + 8 for a in '2345'}); pr.update({f'f{a}3': 24 * k + 4 for a in '2345'})
    th = np.array(thumb, float) if thumb is not None else C + np.array([-halfw - 9, halfh * .25, -26.]); pr.update(thumb_to(H, R.T @ (th - t), R.T @ np.array(kw.pop('along', (.1, .5, -.85)), float))); pr.update(kw.get('prior', {}))
    c = dict(WRAP); c.update({'f21': 1.2, 'f22': 1.6, 'f23': 1.6, 'palm': 1.3}); c.update(kw.get('contact', {})); return H.solve(R, t, c, [(pad(H, 'f13', .2, 1.0), th, 1.4)] + kw.get('targets', []), pr, it=kw.get('it', 45), move=kw.get('move', (16, 26)))

def left_fist(H, C, A=0, psi=-18, tilt=0, thumb=None, **kw):
    """Левая рука на вертикальной рукояти: кулак, большой палец ложится справа поверх пальцев."""
    a = math.radians(A); up = np.array([0, math.cos(a), -math.sin(a)]); fwd = np.array([0, -math.sin(a), -math.cos(a)]); p = math.radians(psi)
    R = basis(up, np.array([-1., 0, 0]) * math.cos(p) - fwd * math.sin(p) * -1); R = rot([1, 0, 0], math.radians(tilt)) @ R; ph = np.array([4., -29, -78]); t = C - R @ ph
    th = np.array(thumb, float) if thumb is not None else C + np.array([20., 26, -4]); pr = dict(RELAX); pr.update({f'f{a}1': (46, 0, 0) for a in '2345'}); pr.update({f'f{a}2': 58 for a in '2345'}); pr.update({f'f{a}3': 34 for a in '2345'})
    pr.update(thumb_to(H, R.T @ (th - t), R.T @ np.array(kw.pop('along', (.8, -.1, -.6)), float))); pr.update(kw.get('prior', {})); c = dict(WRAP); c.update({'f21': 1.2, 'f22': 1.6, 'f23': 1.6}); c.update(kw.get('contact', {})); return H.solve(R, t, c, [(pad(H, 'f13', .2, 1.0), th, 1.6)], pr, it=kw.get('it', 45), move=kw.get('move', (16, 28)))

def left_support(H, M, psi=-8, tilt=8, thumb=None, knuckle=None, **kw):
    """Левая рука поддерживает пистолет: пальцы ложатся поверх пальцев правой, большой — вдоль рамки слева."""
    p = math.radians(psi); R = basis([0, 1., 0], np.array([-1., 0, 0]) * math.cos(p) + np.array([0, 0, -1.]) * math.sin(p) * -1); R = rot([1, 0, 0], math.radians(tilt)) @ R
    tr = M['trigger']; K = G(*(knuckle or (tr[0] - 16, tr[1] - 20, -42))); t = K - R @ H.h.head['f21']; th = G(*(thumb or (tr[0] + 8, tr[1] + 12, -24)))
    pr = dict(RELAX); pr.update({f'f{a}1': (40, 0, 0) for a in '2345'}); pr.update({f'f{a}2': 52 for a in '2345'}); pr.update({f'f{a}3': 26 for a in '2345'}); pr.update(thumb_to(H, R.T @ (th - t), R.T @ np.array(kw.pop('along', (.12, -.05, -1)), float))); pr.update(kw.get('prior', {}))
    c = dict(WRAP); c.update({'f21': 1.2, 'f22': 1.6, 'f23': 1.6, 'palm': .7, 'thenar': .4}); c.update(kw.get('contact', {})); return H.solve(R, t, c, [('@f21', K, .8), (pad(H, 'f13', .2, 1.0), th, 1.6)], pr, it=kw.get('it', 45), move=kw.get('move', (20, 30)))

# ---------- Как держат каждый образец ----------
RIFLE = dict(tilt=52, psi=-2, along=(-.5, -.2, -.8))
HOLD = {
    'p08':    dict(r=dict(web=(-1, -30), thumb=(48, -27, -20)), l=('support', {})),
    'm1911':  dict(r=dict(web=(-3, -31), thumb=(46, -17, -19)), l=('support', {})),
    'c93':    dict(r=dict(web=(45, -27), thumb=(92, -24, -20)), l=('support', {})),
    'c96':    dict(r=dict(web=(-12, -47), thumb=(24, -34, -19)), l=('support', dict(knuckle=(24, -82, -40), thumb=(56, -46, -24)))),
    'nagant': dict(r=dict(web=(-53, -43), thumb=(-9, -38, -19)), l=('support', {})),
    'bolt':    dict(r=dict(grip=(-34, -33, 80), knuckle=(-1, -34, 28), thumb=(-22, -14, -20), **RIFLE), l=('under', dict(C=(330, -14), hw=22, hh=17))),
    'carbine': dict(r=dict(grip=(-34, -33, 80), knuckle=(-1, -34, 28), thumb=(-22, -14, -20), **RIFLE), l=('under', dict(C=(330, -13), hw=20, hh=16))),
    'semi':    dict(r=dict(grip=(-34, -35, 80), knuckle=(-1, -36, 28), thumb=(-26, -15, -20), **RIFLE), l=('under', dict(C=(350, -18), hw=22, hh=20))),
    'auto':    dict(r=dict(grip=(-38, -42, 80), knuckle=(-2, -42, 28), thumb=(-34, -20, -20), **RIFLE), l=('fist', dict(C=(235, -88), A=-5))),
    'smg':     dict(r=dict(grip=(-38, -37, 80), knuckle=(-1, -38, 29), thumb=(-40, -13, -20), **RIFLE), l=('under', dict(C=(160, -22), hw=24, hh=20))),
    'shotgun': dict(r=dict(grip=(-52, -30, 82), knuckle=(0, -38, 28), thumb=(-50, -8, -20), **RIFLE), l=('under', dict(C=(352, -22), hw=22, hh=24))),
    'gl':      dict(r=dict(grip=(-40, -42, 80), knuckle=(-10, -50, 29), thumb=(-42, -18, -21), **RIFLE), l=('under', dict(C=(308, -34), hw=25, hh=26))),
    'atr':     dict(r=dict(grip=(-3, -96, 17), web=(-22, -66), thumb=(20, -66, -24)), l=('under', dict(C=(430, -22), hw=29, hh=26))),
    'lmg':     dict(r=dict(grip=(0, -90, 15), web=(-14, -52), thumb=(26, -58, -20)), l=('under', dict(C=(400, -8), hw=50, hh=52))),
    'hmg':     dict(r=dict(grip=(-3, -126, 14), web=(-18, -88), thumb=(22, -96, -20)), l=('under', dict(C=(390, 0), hw=46, hh=46))),
    'belt':    dict(r=dict(grip=(-3, -126, 14), web=(-18, -88), thumb=(22, -96, -20)), l=('fist', dict(C=(404, -92), A=0))),
    'flame':   dict(r=dict(grip=(-8, -80, 14), web=(-22, -44), thumb=(18, -48, -20)), l=('fist', dict(C=(406, -80), A=0))),
}

def run(name):
    t0 = time.time(); M = json.load(open(os.path.join(CACHE, name + '.json')))['meta']; hd = HOLD[name]; H0 = load(); hr, hl = Hand(H0), Hand(H0, True); m = dict(M); m.update(hd['r']); r = hd['r']
    gp = G(*m['grip'][:2]); tr = G(*M['trigger'][:2]); lo, hi = box_of([gp, tr], 64); F = Field(lo, hi, 2.2).fill(gun_tree(name, lo, hi)); g = Grasp(hr, F); kw = {k: v for k, v in r.items() if k in ('tilt', 'along', 'knuckle')}; best = None
    for psi in ([r['psi'], r['psi'] + 10] if 'psi' in r else [8, 22]):
        q = right_grip(g, m, psi=psi, thumb=r['thumb'], **kw)
        if best is None or q['info']['cost'] < best['info']['cost']: best = q
    R = g.solve(best['R'], best['t'], WRAP, [(pad(g, 'f23', .3, 1.0), G(tr[2] * -1 + 2.5, tr[1], 1), 6.0), (pad(g, 'f13', .2, 1.0), G(*r['thumb']), 1.6)], best['th'], it=25, move=(8, 12), pen=5)
    # Спуск нажат: доворачиваем только указательный
    out = dict(R=dump(R, hr)); th2 = dict(R['th']); f = lambda k, d: (th2[k][0] + d,) + tuple(th2[k][1:]); th2['f22'] = f('f22', 9); th2['f23'] = f('f23', 7); out['pull'] = {b: v for b, v in dump(dict(R=R['R'], t=R['t'], th=th2), hr)['j'].items() if b in ('f22', 'f23')}
    kind, a = hd['l']; info = [R['info']]
    PR = hr.skin(hr.mats(R['th'])) @ R['R'].T + R['t']
    if kind == 'support':
        from mathutils.bvhtree import BVHTree
        lo, hi = box_of([G(M['trigger'][0], M['trigger'][1] - 20, -10)], 118); F = Field(lo, hi, 2.8).fill(gun_tree(name, lo, hi)); keep = [q for q in hr.F if max(hr.V[i][2] for i in q) < 60]; F.fill(BVHTree.FromPolygons([tuple(v) for v in PR], [tuple(q) for q in keep])); g = Grasp(hl, F); L = min((left_support(g, M, tilt=q, **a) for q in (12, -4)), key=lambda r: r['info']['cost']); fn = lambda p, i: g.solve(p['R'], p['t'], dict(WRAP, f21=1.2, f22=1.6, f23=1.6), [], p['th'], it=i, move=(8, 12), pen=5)
    else:
        C = G(*a['C']); lo, hi = box_of([C], 96 if kind == 'fist' else 104); F = Field(lo, hi, 2.6).fill(gun_tree(name, lo, hi, voxel=1.8)); g = Grasp(hl, F); L = min((left_under(g, C, a['hw'], a['hh'], **dict(dict(roll=q), **{k: v for k, v in a.items() if k in ('roll', 'yaw', 'thumb', 'pitch')})) for q in (30, 14)), key=lambda r: r['info']['cost']) if kind == 'under' else left_fist(g, C, a.get('A', 0), **{k: v for k, v in a.items() if k in ('psi', 'tilt', 'thumb')})
        fn = lambda p, i: g.solve(p['R'], p['t'], dict(WRAP, f21=1.2, f22=1.6, f23=1.6, palm=1.2), [], p['th'], it=i, move=(8, 12), pen=5)
    L = fn(L, 25); info.append(L['info']); out['L'] = dump(L, hl); out['kind'] = kind; json.dump(out, open(os.path.join(CACHE, name + '.pose.json'), 'w'))
    PL = hl.skin(hl.mats(L['th'])) @ L['R'].T + L['t']; json.dump(dict(r=(PR * .001).round(5).tolist(), l=(PL * .001).round(5).tolist(), fr=hr.F, fl=hl.F), open(os.path.join(CACHE, name + '.hands.json'), 'w'))
    for w, i in zip('ПЛ', info): print(name, w, 'цена', round(i['cost'], 1), 'внутрь', round(i['pen'], 1), 'мм,', i['deep'], 'точек; касание', {k: v for k, v in i['touch'].items() if v > 5})
    print(name, round(time.time() - t0, 1), 'с', flush=True)

# ---------- Перезарядка: левая держит магазин, обойму или патрон, правая — рукоять затвора ----------
def left_rod(H, C, axis, dors, r=12, thumb=None, **kw):
    """Левая кисть обхватывает стержень: axis — от мизинца к указательному, dors — куда смотрит тыл кисти."""
    R = basis(axis, dors); t = C - R @ np.array([4., -14 - r, -82]); th = np.array(thumb, float) if thumb is not None else C + R @ np.array([20., -18 - 2 * r, -72])
    pr = dict(RELAX); pr.update({f'f{a}1': (44, 0, 0) for a in '2345'}); pr.update({f'f{a}2': 56 for a in '2345'}); pr.update({f'f{a}3': 32 for a in '2345'}); pr.update(thumb_to(H, R.T @ (th - t), np.array([-.2, -.2, -1.])))
    c = dict(WRAP); c.update({'f21': 1.2, 'f22': 1.6, 'f23': 1.6}); c.update(kw.get('contact', {})); return H.solve(R, t, c, [(pad(H, 'f13', .2, 1.0), th, 1.2)], pr, it=kw.get('it', 45), move=(18, 28))
S_ = math.sin; C_ = math.cos
def ax_(A): a = math.radians(A); return [0, C_(a), -S_(a)]      # вверх вдоль рукояти с наклоном A
MAGS = {   # (точка хвата, ось, тыл кисти, радиус)
    'p08': ((-12, -106), ax_(35), (-.75, -.55, .3), 9), 'm1911': ((19, -112), ax_(12), (-.75, -.55, .3), 9), 'c93': ((66, -106), ax_(4), (-.75, -.55, .3), 9),
    'c96': ((104, 92), ax_(0), (-1, .15, .25), 13), 'bolt': ((118, 62), ax_(0), (-1, .15, .25), 16), 'carbine': ((118, 52), ax_(0), (-1, .15, .25), 16),
    'semi': ((133, -92), ax_(0), (-1, -.1, .2), 22), 'auto': ((154, -134), ax_(-14), (-1, -.1, .2), 22), 'smg': ((232, 0, -150), [1., 0, 0], (0, -1, .25), 11),
    'lmg': ((118, 58, -88), [0, 0, -1.], (-.35, -1, 0), 20), 'hmg': ((228, -112, 82), [0, 0, -1.], (.1, -1, 0), 26), 'belt': ((228, -150, 72), [0, 0, -1.], (-.1, -1, 0), 30),
    'shotgun': ((139, 0), [0, 0, -1.], (.45, -.89, 0), 11), 'gl': ((112, 0), [0, 0, -1.], (.45, -.89, 0), 22), 'atr': ((184, 12), [0, 0, 1.], (.34, .94, 0), 11), 'nagant': ((112, 0), [0, 0, -1.], (.45, -.89, 0), 6)}
def right_knob(H, K, r=9.5):
    """Правая берёт шарик рукояти затвора: снизу-спереди два пальца, сзади большой."""
    f = norm(np.array([-.62, .10, -.78])); d = norm(np.array([.70, .45, -.50])); R = basis(np.cross(d, -f), d); C = G(*K); t = C - R @ np.array([-30., -34, -128]); pr = dict(RELAX); pr.update({'f21': (36, 0, 0), 'f22': 42, 'f23': 22, 'f31': 44, 'f32': 48, 'f33': 24, 'f41': 56, 'f42': 60, 'f51': 60, 'f52': 62})
    F_ = C + (R @ np.array([0, 0, -1.])) * (r + 1); B_ = C - (R @ np.array([0, 0, -1.])) * (r + 1); pr.update(thumb_to(H, R.T @ (B_ - t), [.2, -.1, -1]))
    return H.solve(R, t, {'f22': .5, 'f32': .4}, [(pad(H, 'f23', .2, .95), F_ + R @ np.array([-2., -1, 0]), 7), (pad(H, 'f33', .2, .95), F_ + R @ np.array([9., -2, 3]), 3), (pad(H, 'f13', .2, 1.), B_, 7)], pr, it=60, move=(40, 40))

def extra(name):
    """Дополнительные позы дописываются в файл поз оружия."""
    t0 = time.time(); M = json.load(open(os.path.join(CACHE, name + '.json')))['meta']; f = os.path.join(CACHE, name + '.pose.json'); out = json.load(open(f)); H0 = load(); msg = []; show = {}
    if name in MAGS:
        c, ax, d, r = MAGS[name]; C = G(*c); lo, hi = box_of([C], 105); hl = Hand(H0, True); g = Grasp(hl, Field(lo, hi, 2.6).fill(gun_tree(name, lo, hi, parts=['mag'], voxel=1.2))); q = left_rod(g, C, ax, d, r); q = g.solve(q['R'], q['t'], dict(WRAP, f21=1.2, f22=1.6, f23=1.6), [], q['th'], it=20, move=(8, 12), pen=5); out['LM'] = dump(q, hl); msg.append('магазин %.0f/%.1f' % (q['info']['cost'], q['info']['pen'])); show['l'] = hl.skin(hl.mats(q['th'])) @ q['R'].T + q['t']; show['fl'] = hl.F
    K = (M.get('bolt') or {}).get('knob')
    if K and M['bolt']['kind'] in ('turn', 'pull'):
        C = G(*K); lo, hi = box_of([C], 110); hr = Hand(H0); g = Grasp(hr, Field(lo, hi, 2.4).fill(gun_tree(name, lo, hi))); q = right_knob(g, K, 13 if name == 'atr' else 9.5); out['RB'] = dump(q, hr); msg.append('затвор %.0f/%.1f' % (q['info']['cost'], q['info']['pen'])); show['r'] = hr.skin(hr.mats(q['th'])) @ q['R'].T + q['t']; show['fr'] = hr.F
    json.dump(out, open(f, 'w')); json.dump(dict(r=(show.get('r', np.zeros((1, 3))) * .001).round(5).tolist(), l=(show.get('l', np.zeros((1, 3))) * .001).round(5).tolist(), fr=show.get('fr', []), fl=show.get('fl', [])), open(os.path.join(CACHE, name + '.x.hands.json'), 'w')); print(name, '; '.join(msg), round(time.time() - t0, 1), 'с', flush=True)

if __name__ == '__main__':
    if '--extra' in sys.argv: [extra(n) for n in sys.argv[1:] if n[0] != '-']; sys.exit()
    for n in sys.argv[1:]: run(n)
