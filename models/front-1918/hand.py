# Рука бойца: сетка — базовая модель MakeHuman (CC0), здесь она приводится к удобному виду, получает кости и веса.
# Каноническая поза правой руки: запястье в нуле, пальцы вперёд (-z), ладонь вниз (-y), большой палец слева (-x). Миллиметры.
import json, os, math
import numpy as np
D = os.environ.get('MH_DIR', '/tmp/mh') + '/'
FING = ['1', '2', '3', '4', '5']
BONES = ['wrist', 'fore', 'mc2', 'mc3', 'mc4', 'mc5'] + [f'f{a}{b}' for a in FING for b in '123']
PAR = {'wrist': None, 'fore': 'wrist', 'mc2': 'wrist', 'mc3': 'wrist', 'mc4': 'wrist', 'mc5': 'wrist', 'f11': 'wrist', 'f12': 'f11', 'f13': 'f12'}
for a in '2345': PAR[f'f{a}1'] = 'mc' + a; PAR[f'f{a}2'] = f'f{a}1'; PAR[f'f{a}3'] = f'f{a}2'
MHN = {'wrist': 'wrist.R', 'mc2': 'metacarpal1.R', 'mc3': 'metacarpal2.R', 'mc4': 'metacarpal3.R', 'mc5': 'metacarpal4.R', **{f'f{a}{b}': f'finger{a}-{b}.R' for a in FING for b in '123'}}

def norm(v): return v / np.linalg.norm(v)
def rot(ax, a):
    """Поворот на угол a (радианы) вокруг оси."""
    x, y, z = norm(np.asarray(ax, float)); c, s = math.cos(a), math.sin(a); C = 1 - c
    return np.array([[c + x * x * C, x * y * C - z * s, x * z * C + y * s], [y * x * C + z * s, c + y * y * C, y * z * C - x * s], [z * x * C - y * s, z * y * C + x * s, c + z * z * C]])

def load(scale=0.94, bulk=1.06):
    v, faces = [], []; grp = None
    for l in open(D + 'base.obj'):
        t = l.split()
        if not t: continue
        if t[0] == 'v': v.append(tuple(map(float, t[1:4])))
        elif t[0] == 'g': grp = t[1]
        elif t[0] == 'f' and grp == 'body': faces.append([int(a.split('/')[0]) - 1 for a in t[1:]])
    v = np.array(v)
    for name, k in (('caucasian-male-young.target', 1.0), ('universal-male-young-averagemuscle-averageweight.target', .45), ('universal-male-young-maxmuscle-averageweight.target', .55)):
        for l in open(D + name):
            if l[0] != '#' and l.strip(): a = l.split(); v[int(a[0])] += k * np.array(list(map(float, a[1:4])))
    v *= 100 * scale
    sk = json.load(open(D + 'default.mhskel')); W = json.load(open(D + 'default_weights.mhw'))['weights']; J = {k: np.mean(v[i], 0) for k, i in sk['joints'].items()}
    head = {b: J[sk['bones'][m]['head']] for b, m in MHN.items()}; tail = {b: J[sk['bones'][m]['tail']] for b, m in MHN.items()}
    head['fore'] = head['wrist'].copy(); elbow = J[sk['bones']['lowerarm01.R']['head']]
    # Оси: вперёд — к середине пястных суставов, вбок — от указательного к мизинцу
    m = np.mean([head[f'f{a}1'] for a in '2345'], 0); f = norm(m - head['wrist']); x = head['f51'] - head['f21']; x = norm(x - f * x.dot(f)); y = np.cross(-f, x); R = np.stack([x, y, -f]); o = head['wrist'].copy()
    T = lambda p: (np.asarray(p) - o) @ R.T
    B = {'wrist': 0, 'fore': 1}
    wt = np.zeros((len(v), len(BONES)))
    for b, mn in MHN.items():
        for i, w in W[mn]: wt[i, BONES.index(b)] += w
    for mn in ('lowerarm01.R', 'lowerarm02.R'):
        for i, w in W[mn]: wt[i, 1] += w
    s = wt.sum(1); keep = [q for q in faces if min(s[i] for i in q) > 0.5]; used = sorted({i for q in keep for i in q}); mp = {i: k for k, i in enumerate(used)}
    V = T(v[used]); wt = wt[used] / s[used][:, None]; F = [[mp[i] for i in q] for q in keep]; head = {b: T(p) for b, p in head.items()}; tail = {b: T(p) for b, p in tail.items()}; elbow = T(elbow)
    # Пальцы бойца чуть толще: раздуваем поперёк кости
    for a in FING:
        for b in '123':
            bn = f'f{a}{b}'; k = BONES.index(bn); d = norm(tail[bn] - head[bn]); q = V - head[bn]; ax = (q @ d)[:, None] * d; V += (q - ax) * (bulk - 1) * wt[:, k:k + 1]
    # Ось сгибания каждого пальца — нормаль к плоскости, в которой он согнут в покое
    axis = {}
    for a in FING:
        p = [head[f'f{a}1'], head[f'f{a}2'], head[f'f{a}3'], tail[f'f{a}3']]; n = np.cross(p[1] - p[0], p[2] - p[1]) + np.cross(p[2] - p[1], p[3] - p[2]); n = norm(n)
        if a != '1': n = norm(n * .45 + np.array([-1., 0, {'2': .05, '3': 0, '4': -.08, '5': -.16}[a]]) * .55)   # пальцы сгибаются почти параллельно
        for b in '123': axis[f'f{a}{b}'] = n
    for a in '2345': axis['mc' + a] = axis[f'f{a}1']
    axis['wrist'] = axis['fore'] = np.array([1., 0, 0])
    return dict(V=V, F=F, W=wt, head=head, tail=tail, axis=axis, elbow=elbow)

class Hand:
    """Прямая кинематика: углы сгибания и отведения (градусы) → матрицы костей."""
    def __init__(s, H, left=False):
        s.H = H; s.left = left; M = np.diag([-1., 1, 1]) if left else np.eye(3); s.M = M; s.V = H['V'] @ M; s.W = H['W']; s.head = {k: v @ M for k, v in H['head'].items()}; s.tail = {k: v @ M for k, v in H['tail'].items()}; s.elbow = H['elbow'] @ M
        s.ax = {k: (v @ M) * (-1 if left else 1) for k, v in H['axis'].items()}   # у зеркальной руки поворот в ту же сторону — ось меняет знак
        s.F = [q[::-1] for q in H['F']] if left else H['F']
        # направление отведения: вокруг тыльной нормали пальца
        s.ab = {}
        for a in FING: d = norm(s.tail[f'f{a}1'] - s.head[f'f{a}1']); s.ab[f'f{a}1'] = norm(np.cross(s.ax[f'f{a}1'], d))
    def mats(s, th, fore=None):
        """th: {кость: угол | (сгиб, отведение[, скручивание])}. Возвращает {кость: (R, t)} в осях кисти."""
        out = {}
        for b in BONES:
            p = PAR[b]; q = th.get(b, 0); R = np.eye(3)
            if b == 'fore': R = fore if fore is not None else np.eye(3)
            elif b == 'wrist': pass
            else:
                q = q if isinstance(q, (tuple, list)) else (q,)
                if len(q) > 2 and q[2]: R = rot(norm(s.tail[b] - s.head[b]), math.radians(q[2]) * (-1 if s.left else 1)) @ R
                if q[0]: R = rot(s.ax[b], math.radians(q[0])) @ R
                if len(q) > 1 and q[1]: R = rot(s.ab[b], math.radians(q[1]) * (-1 if s.left else 1)) @ R
            if p is None: out[b] = (R, s.head[b])
            else: Rp, tp = out[p]; out[b] = (Rp @ R, Rp @ (s.head[b] - s.head[p]) + tp)
        return out
    def skin(s, m, idx=None):
        V = s.V if idx is None else s.V[idx]; W = s.W if idx is None else s.W[idx]; out = np.zeros_like(V)
        for k, b in enumerate(BONES):
            w = W[:, k]
            if w.any(): R, t = m[b]; out += w[:, None] * ((V - s.head[b]) @ R.T + t)
        return out
