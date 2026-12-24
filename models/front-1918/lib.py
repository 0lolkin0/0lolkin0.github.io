# Сборка оружия в Blender: профили со скруглениями, выдавливание, тела вращения, лофты, вырезы, фаски, рифление.
# Размеры в миллиметрах. u — вперёд по стволу, v — вверх, x — вправо. Ось ствола: v = 0, x = 0.
# В игру уходит x = x, y = v, z = -u (метры). Всё построено с нуля по общеизвестным размерам образцов.
import bpy, bmesh, math
import numpy as np
from mathutils import Vector, Matrix
from mathutils.bvhtree import BVHTree

MM = 0.001
LOD = 0   # 0 — от первого лица, 1 — рядом, 2 — вдали
def lseg(n): return n if LOD == 0 else max(6, int(n * 0.3)) if LOD == 1 else max(5, int(n * 0.16))
# Материал: цвет sRGB, металл, шероховатость, узор (номер узора разбирает шейдер игры), ослабление потёртости
P = dict(plain=0, blued=1, wood=2, woodg=14, skin=3, leather=4, cloth=5, chk=6, steel=7, brass=8, iron=9, rubber=10, copper=11, glass=12, knurl=13)
MATS = {
    'blued':  (0x545b66, 1.0, 0.27, P['blued']),   # воронёная сталь
    'blued2': (0x5d5f63, 1.0, 0.40, P['blued']),   # старое матовое воронение
    'iron':   (0x5a5a56, 1.0, 0.52, P['iron']),    # литьё, штамповка
    'black':  (0x2e2e30, 0.9, 0.50, P['iron']),
    'steel':  (0xb4b3ad, 1.0, 0.24, P['steel']),   # белый металл: затворы
    'steel2': (0x86857f, 1.0, 0.34, P['steel']),
    'steel3': (0x84827d, 1.0, 0.36, P['plain']),    # закалённая сталь без воронения: курки, спуски
    'nitre':  (0x33699c, 1.0, 0.24, P['blued']),   # синее каление
    'straw':  (0x876e42, 1.0, 0.30, P['blued']),   # соломенный цвет побежалости
    'brass':  (0xc79f4c, 1.0, 0.26, P['brass']),
    'brass2': (0x9f7c3a, 1.0, 0.36, P['brass']),
    'copper': (0xb06a42, 1.0, 0.30, P['copper']),
    'lead':   (0x6f6f6c, 0.9, 0.50, P['iron']),
    'wood':   (0x6b4730, 0.0, 0.40, P['wood']),    # орех под маслом
    'wood2':  (0x583826, 0.0, 0.42, P['wood']),
    'gwood':  (0x67422c, 0.0, 0.40, P['woodg']),   # рукоять: волокна вдоль неё
    'gwood2': (0x553524, 0.0, 0.42, P['woodg']),
    'beech':  (0x805a3c, 0.0, 0.44, P['wood']),
    'chk':    (0x5e3820, 0.0, 0.46, P['chk']),     # насечка на рукояти
    'rubber': (0x201c1a, 0.0, 0.48, P['rubber']),
    'leather':(0x5a3a22, 0.0, 0.50, P['leather']),
    'canvas': (0x7a7050, 0.0, 0.92, P['cloth']),
    'uniform':(0xbdbdbd, 0.0, 0.92, P['cloth']),   # окрашивается в цвет формы уже в игре
    'lining': (0x8f8a80, 0.0, 0.95, P['cloth']),
    'hole':   (0x050505, 0.0, 0.95, P['plain']),
    'white':  (0xe9e4d0, 0.0, 0.45, P['plain']),
    'red':    (0x7c2318, 0.0, 0.45, P['plain']),
    'paint':  (0x4b5040, 0.3, 0.52, P['iron']),
    'knurl':  (0x5d5f63, 1.0, 0.42, P['knurl']),   # сетчатая накатка
    'glass':  (0x20303c, 0.0, 0.05, P['glass']),
}

# ---------- Плоские контуры ----------
def arc(cu, cv, r, a0, a1, n=None):
    n = n or max(2, int(abs(a1 - a0) / (9 if LOD == 0 else 30)))
    return [(cu + r * math.cos(math.radians(a0 + (a1 - a0) * i / n)), cv + r * math.sin(math.radians(a0 + (a1 - a0) * i / n))) for i in range(n + 1)]

def fillet(pts, step=15):
    if LOD: step = 40 if LOD == 1 else 80
    """Многоугольник [(u, v[, r])]: у вершины с r угол скругляется радиусом r."""
    out = []; n = len(pts)
    for i, p in enumerate(pts):
        r = p[2] if len(p) > 2 else 0
        if not r: out.append((p[0], p[1])); continue
        a = Vector(pts[i - 1][:2]); b = Vector(p[:2]); c = Vector(pts[(i + 1) % n][:2])
        d1 = (a - b); d2 = (c - b); l1, l2 = d1.length, d2.length
        d1.normalize(); d2.normalize()
        ang = math.acos(max(-1, min(1, d1.dot(d2))))
        if ang > math.pi - 0.02 or ang < 0.02: out.append((b.x, b.y)); continue
        t = min(r / math.tan(ang / 2), l1 * 0.49, l2 * 0.49); r = t * math.tan(ang / 2)
        o = b + (d1 + d2).normalized() * (r / math.sin(ang / 2))
        s, e = b + d1 * t - o, b + d2 * t - o
        a0, a1 = math.atan2(s.y, s.x), math.atan2(e.y, e.x); da = (a1 - a0 + math.pi) % (2 * math.pi) - math.pi
        k = max(2, int(abs(math.degrees(da)) / step))
        for q in range(k + 1): t2 = a0 + da * q / k; out.append((o.x + r * math.cos(t2), o.y + r * math.sin(t2)))
    # без совпадающих точек
    res = []
    for q in out:
        if not res or math.dist(q, res[-1]) > 1e-3: res.append(q)
    if math.dist(res[0], res[-1]) < 1e-3: res.pop()
    return res

def spline(pts, n=6, closed=False):
    """Гладкая кривая через точки (Кэтмулл — Ром)."""
    out = []; m = len(pts)
    for i in range(m if closed else m - 1):
        p = [np.array(pts[(i + k) % m] if closed else pts[min(m - 1, max(0, i + k))], float) for k in (-1, 0, 1, 2)]
        for q in range(n):
            t = q / n
            out.append(tuple(0.5 * (2 * p[1] + (p[2] - p[0]) * t + (2 * p[0] - 5 * p[1] + 4 * p[2] - p[3]) * t * t + (3 * p[1] - p[0] - 3 * p[2] + p[3]) * t ** 3)))
    if not closed: out.append(tuple(pts[-1]))
    return out

# ---------- Объекты ----------
def V(u, v, x): return Vector((x, v, -u))
def new(name, bm):
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new(name); bm.to_mesh(me); bm.free()
    o = bpy.data.objects.new(name, me); bpy.context.scene.collection.objects.link(o)
    return o

def ext(pts, w, x=0, name='e'):
    """Боковой профиль, выдавленный на ширину w вокруг плоскости x."""
    pts = fillet(pts); bm = bmesh.new()
    a = [bm.verts.new(V(u, v, x - w / 2)) for u, v in pts]; b = [bm.verts.new(V(u, v, x + w / 2)) for u, v in pts]
    bm.faces.new(a); bm.faces.new(b[::-1]); n = len(pts)
    for i in range(n): bm.faces.new((a[i], b[i], b[(i + 1) % n], a[(i + 1) % n]))
    return new(name, bm)

def exty(pts, h, v=0, name='e'):
    """Контур в плане [(u, x)], выдавленный по высоте вокруг v."""
    pts = fillet(pts); bm = bmesh.new()
    a = [bm.verts.new(V(u, v - h / 2, x)) for u, x in pts]; b = [bm.verts.new(V(u, v + h / 2, x)) for u, x in pts]
    bm.faces.new(a); bm.faces.new(b[::-1]); n = len(pts)
    for i in range(n): bm.faces.new((a[i], b[i], b[(i + 1) % n], a[(i + 1) % n]))
    return new(name, bm)

def extu(pts, l, u=0, name='e'):
    """Сечение поперёк ствола [(x, v)], вытянутое вдоль ствола на l, середина в u."""
    pts = fillet(pts); bm = bmesh.new()
    a = [bm.verts.new(V(u - l / 2, v, x)) for x, v in pts]; b = [bm.verts.new(V(u + l / 2, v, x)) for x, v in pts]
    bm.faces.new(a); bm.faces.new(b[::-1]); n = len(pts)
    for i in range(n): bm.faces.new((a[i], b[i], b[(i + 1) % n], a[(i + 1) % n]))
    return new(name, bm)

def box(w, h, l, u, v, x=0, name='b'):
    return ext([(u - l / 2, v - h / 2), (u + l / 2, v - h / 2), (u + l / 2, v + h / 2), (u - l / 2, v + h / 2)], w, x, name)

def rev(pts, v=0, x=0, seg=40, name='r', closed=False):
    """Тело вращения вокруг оси, параллельной стволу: [(u, r)]. closed — профиль-кольцо (труба)."""
    seg = lseg(seg); bm = bmesh.new(); rings = []
    for u, r in pts:
        if r < 1e-4: rings.append([bm.verts.new(V(u, v, x))])
        else: rings.append([bm.verts.new(V(u, v + r * math.sin(2 * math.pi * k / seg), x + r * math.cos(2 * math.pi * k / seg))) for k in range(seg)])
    idx = list(range(len(rings) - 1)) + ([len(rings) - 1] if closed else [])
    for i in idx:
        a, b = rings[i], rings[(i + 1) % len(rings)]
        for k in range(seg):
            q = (k + 1) % seg
            if len(a) == 1 and len(b) == 1: continue
            if len(a) == 1: bm.faces.new((a[0], b[k], b[q]))
            elif len(b) == 1: bm.faces.new((a[k], b[0], a[q]))
            else: bm.faces.new((a[k], b[k], b[q], a[q]))
    if not closed:
        for r in (rings[0], rings[-1]):
            if len(r) > 2: bm.faces.new(r)
    return new(name, bm)

def tube(u0, u1, r, r1=None, v=0, x=0, seg=40, name='t'):
    return rev([(u0, r), (u1, r if r1 is None else r1)], v, x, seg, name)
def pipe(u0, u1, r, ri, v=0, x=0, seg=40):
    return rev([(u0, r), (u1, r), (u1, ri), (u0, ri)], v, x, seg, 'p', True)

def pin(u, v, r, x0, x1, seg=24, name='pin'):
    """Цилиндр поперёк оружия."""
    seg = lseg(seg); bm = bmesh.new()
    a = [bm.verts.new(V(u + r * math.cos(2 * math.pi * k / seg), v + r * math.sin(2 * math.pi * k / seg), x0)) for k in range(seg)]
    b = [bm.verts.new(V(u + r * math.cos(2 * math.pi * k / seg), v + r * math.sin(2 * math.pi * k / seg), x1)) for k in range(seg)]
    bm.faces.new(a); bm.faces.new(b[::-1])
    for i in range(seg): bm.faces.new((a[i], b[i], b[(i + 1) % seg], a[(i + 1) % seg]))
    return new(name, bm)

def post(u, x, r, v0, v1, r1=None, seg=24):
    """Вертикальный цилиндр."""
    seg = lseg(seg); bm = bmesh.new(); r1 = r if r1 is None else r1
    a = [bm.verts.new(V(u + r * math.cos(2 * math.pi * k / seg), v0, x + r * math.sin(2 * math.pi * k / seg))) for k in range(seg)]
    b = [bm.verts.new(V(u + r1 * math.cos(2 * math.pi * k / seg), v1, x + r1 * math.sin(2 * math.pi * k / seg))) for k in range(seg)]
    bm.faces.new(a); bm.faces.new(b[::-1])
    for i in range(seg): bm.faces.new((a[i], b[i], b[(i + 1) % seg], a[(i + 1) % seg]))
    return new('post', bm)

def ball(r, u, v, x, su=1, sv=1, sx=1, seg=28):
    seg = lseg(seg); bm = bmesh.new(); bmesh.ops.create_uvsphere(bm, u_segments=seg, v_segments=seg // 2, radius=r)
    for q in bm.verts: q.co = Vector((q.co.x * sx + x, q.co.z * sv + v, q.co.y * su - u))
    return new('ball', bm)

def wire(pts, r, seg=12, closed=False, flat=None, name='w'):
    """Пруток радиуса r вдоль ломаной [(u, v, x)]. flat=(a, b) — сечение прямоугольное: вдоль X и поперёк."""
    if LOD: pts = list(pts)[::3 if LOD == 1 else 5] + ([] if closed else [pts[-1]]); seg = 4
    P3 = [V(*p) for p in pts]; bm = bmesh.new(); rings = []; n = len(P3)
    prev = None
    for i, p in enumerate(P3):
        t = (P3[(i + 1) % n] - P3[i - 1]) if closed else (P3[min(n - 1, i + 1)] - P3[max(0, i - 1)])
        t.normalize(); s = Vector((1, 0, 0))
        if prev is not None: s = prev
        s = (s - t * s.dot(t));
        if s.length < 1e-4: s = Vector((0, 1, 0)) - t * t.y
        s.normalize(); prev = s; q = t.cross(s)
        if flat:
            a, b = flat[0] / 2, flat[1] / 2; c = min(a, b) * 0.45
            sec = [(a - c, b), (a, b - c), (a, -b + c), (a - c, -b), (-a + c, -b), (-a, -b + c), (-a, b - c), (-a + c, b)]
            rings.append([bm.verts.new(p + s * h + q * k) for h, k in sec])
        else: rings.append([bm.verts.new(p + s * (r * math.cos(2 * math.pi * k / seg)) + q * (r * math.sin(2 * math.pi * k / seg))) for k in range(seg)])
    m = len(rings[0])
    for i in range(n if closed else n - 1):
        a, b = rings[i], rings[(i + 1) % n]
        for k in range(m): bm.faces.new((a[k], b[k], b[(k + 1) % m], a[(k + 1) % m]))
    if not closed: bm.faces.new(rings[0]); bm.faces.new(rings[-1][::-1])
    return new(name, bm)

def loft(sts, seg=40, name='l', sub=1):
    """Тело по сечениям вдоль ствола. Сечение: (u, верх v, низ v, полуширина, степень верха, степень низа[, сдвиг x]).
    Степень 2 — овал, 4 и больше — скруглённый прямоугольник. Самое широкое место — на высоте середины."""
    seg = lseg(seg); R = [tuple(s) + ((0,) if len(s) == 6 else ()) for s in sts]
    if LOD: sub = 1
    if sub > 1: R = spline(R, sub)
    bm = bmesh.new(); rings = []
    for u, t, b, w, nt, nb, cx in R:
        m = (t + b) / 2; h = max(1e-3, (t - b) / 2); ring = []
        for k in range(seg):
            a = 2 * math.pi * k / seg; c, s = math.cos(a), math.sin(a); n = nt if s >= 0 else nb
            ring.append(bm.verts.new(V(u, m + math.copysign(abs(s) ** (2 / n), s) * h, cx + math.copysign(abs(c) ** (2 / n), c) * w)))
        rings.append(ring)
    for a, b in zip(rings, rings[1:]):
        for k in range(seg): bm.faces.new((a[k], b[k], b[(k + 1) % seg], a[(k + 1) % seg]))
    bm.faces.new(rings[0][::-1]); bm.faces.new(rings[-1])
    return new(name, bm)

def sweep(frames, seg=36, name='s', sub=1):
    """Рукоять: сечения поперёк наклонной оси. Кадр: (u, v центра, угол оси от вертикали назад в градусах, полуширина, вперёд, назад, степень спереди, степень сзади)."""
    seg = lseg(seg); R = spline(frames, sub) if sub > 1 and not LOD else frames
    bm = bmesh.new(); rings = []
    for u, v, ang, w, f, bk, nf, nb in R:
        a = math.radians(ang); fu, fv = math.cos(a), -math.sin(a); ring = []   # направление «вперёд» поперёк оси рукояти
        for k in range(seg):
            q = 2 * math.pi * k / seg; c, s = math.cos(q), math.sin(q); n = nf if s >= 0 else nb; d = f if s >= 0 else bk
            y = math.copysign(abs(s) ** (2 / n), s) * d; xx = math.copysign(abs(c) ** (2 / n), c) * w
            ring.append(bm.verts.new(V(u + fu * y, v + fv * y, xx)))
        rings.append(ring)
    for a, b in zip(rings, rings[1:]):
        for k in range(seg): bm.faces.new((a[k], b[k], b[(k + 1) % seg], a[(k + 1) % seg]))
    bm.faces.new(rings[0][::-1]); bm.faces.new(rings[-1])
    return new(name, bm)

def spring(u0, u1, r, wire_r, turns, v=0, x=0, seg=14, wseg=6):
    if LOD: return tube(min(u0, u1), max(u0, u1), r, v=v, x=x, seg=8)
    n = int(turns * seg); return wire([(u0 + (u1 - u0) * i / n, v + r * math.sin(2 * math.pi * i / seg), x + r * math.cos(2 * math.pi * i / seg)) for i in range(n + 1)], wire_r, wseg)

# ---------- Операции ----------
def bake(o):
    """Применяет модификаторы."""
    dg = bpy.context.evaluated_depsgraph_get(); me = bpy.data.meshes.new_from_object(o.evaluated_get(dg), preserve_all_data_layers=True, depsgraph=dg)
    o.modifiers.clear(); old = o.data; o.data = me; bpy.data.meshes.remove(old); return o

def _bool(o, cutters, op):
    for c in cutters:
        m = o.modifiers.new('b', 'BOOLEAN'); m.operation = op; m.solver = 'EXACT'; m.object = c
        bake(o); bpy.data.objects.remove(c)
    bm = bmesh.new(); bm.from_mesh(o.data)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=0.004)
    bmesh.ops.dissolve_limit(bm, angle_limit=0.006, verts=bm.verts, edges=bm.edges)
    bm.to_mesh(o.data); bm.free()
    return o
def cut(o, *cutters): return _bool(o, cutters, 'DIFFERENCE')
def uni(o, *others): return _bool(o, others, 'UNION')
def both(o, *others): return _bool(o, others, 'INTERSECT')

def bev(o, w=0.35, seg=2, angle=28):
    """Фаска по рёбрам острее angle. Полоски фаски запоминаются: на них видна потёртость."""
    if LOD: return o
    if w < 0.9: seg = min(seg, 2)
    m = o.modifiers.new('v', 'BEVEL'); m.width = w; m.segments = seg; m.limit_method = 'ANGLE'; m.angle_limit = math.radians(angle); m.use_clamp_overlap = True; m.miter_outer = 'MITER_ARC'
    o.data.materials.clear(); o.data.materials.append(None); o.data.materials.append(None); m.material = 1
    bake(o); return o

def move(o, u=0, v=0, x=0): o.data.transform(Matrix.Translation(V(u, v, x))); return o
def rot(o, deg, u=0, v=0, axis='x'):
    """Поворот вокруг поперечной оси через (u, v): плюс — передний конец вверх."""
    p = V(u, v, 0); ax = {'x': Vector((1, 0, 0)), 'y': Vector((0, 1, 0)), 'z': Vector((0, 0, -1))}[axis]
    o.data.transform(Matrix.Translation(p) @ Matrix.Rotation(math.radians(deg), 4, ax) @ Matrix.Translation(-p)); return o
def rotx(o, deg, u, v, x, axis):
    p = V(u, v, x); ax = {'x': Vector((1, 0, 0)), 'y': Vector((0, 1, 0)), 'z': Vector((0, 0, -1))}[axis]
    o.data.transform(Matrix.Translation(p) @ Matrix.Rotation(math.radians(deg), 4, ax) @ Matrix.Translation(-p)); return o
def mirror(o):
    bm = bmesh.new(); bm.from_mesh(o.data)
    for q in bm.verts: q.co.x = -q.co.x
    bmesh.ops.reverse_faces(bm, faces=bm.faces); bm.to_mesh(o.data); bm.free(); return o
def copy(o):
    c = o.copy(); c.data = o.data.copy(); bpy.context.scene.collection.objects.link(c); return c
def smooth_mesh(o, levels=1):
    m = o.modifiers.new('s', 'SUBSURF'); m.levels = levels; bake(o); return o

# Винт с прорезью: головка на боку x (со знаком стороны)
def screw(u, v, x, r, side=1, depth=0.9, slot=30):
    h = pin(u, v, r, x - side * 1.5, x + side * depth) if side > 0 else pin(u, v, r, x + depth * side, x - side * 1.5)
    if LOD: return h
    s = ext([(u - r * 1.3, v - r * 0.16), (u + r * 1.3, v - r * 0.16), (u + r * 1.3, v + r * 0.16), (u - r * 1.3, v + r * 0.16)], 1.0, x + side * (depth))
    rot(s, slot, u, v); return bev(cut(h, s), min(0.25, r * 0.09), 1)

# ---------- Сборка и выгрузка ----------
class Gun:
    def __init__(s, name): s.name = name; s.parts = {}; s.meta = {}; s.cur = 'body'
    def part(s, name, pivot=(0, 0, 0)):
        s.cur = name; s.parts.setdefault(name, dict(objs=[], pivot=pivot)); return s
    def add(s, o, mat, tess=0, auto=32, wear=1.0):
        """Кладёт объект в текущую часть. tess — максимальная длина ребра (мм), auto — угол гладкой штриховки."""
        if LOD:
            d = max(o.dimensions) if len(o.data.vertices) else 0
            bb = np.array([q.co for q in o.data.vertices]); d = float(np.linalg.norm(bb.max(0) - bb.min(0))) if len(bb) else 0
            if d < (9 if LOD == 1 else 26) or (mat in ('brass', 'copper') and d < (30 if LOD == 1 else 120)): bpy.data.objects.remove(o); return None
            tess = 0; auto = 45
        s.parts.setdefault(s.cur, dict(objs=[], pivot=(0, 0, 0)))
        s.parts[s.cur]['objs'].append(dict(o=o, mat=mat, tess=tess, auto=auto, wear=wear)); return o

def corner_data(e, pivot):
    """Углы треугольников объекта: позиции, нормали, материал, потёртость."""
    o = e['o']; me = o.data; bm = bmesh.new(); bm.from_mesh(me)
    bmesh.ops.triangulate(bm, faces=[f for f in bm.faces if len(f.verts) > 4], quad_method='BEAUTY', ngon_method='BEAUTY')
    if e['tess']:
        L = e['tess'] * 2.4   # большие грани делим, чтобы затенение легло плавно
        for _ in range(3):
            es = [x for x in bm.edges if x.calc_length() > L]
            if not es: break
            bmesh.ops.subdivide_edges(bm, edges=es, cuts=1, use_grid_fill=True); bmesh.ops.triangulate(bm, faces=[f for f in bm.faces if len(f.verts) > 4])
    bmesh.ops.triangulate(bm, faces=bm.faces); bm.normal_update()
    ca = math.cos(math.radians(e['auto']))
    n = len(bm.faces); pos = np.empty((n * 3, 3)); nor = np.empty((n * 3, 3)); edge = np.zeros(n * 3)
    bevf = {f.index: (f.material_index == 1) for f in bm.faces}
    vb = {}
    for vt in bm.verts:
        fl = [bevf[f.index] for f in vt.link_faces]; k = 1.0 if fl and all(fl) else 0.45 if any(fl) else 0.0
        if k and vt.link_edges:
            q = sum((x.other_vert(vt).co - vt.co).normalized().dot(vt.normal) for x in vt.link_edges) / len(vt.link_edges)
            if q > 0.02: k = 0.0
        vb[vt.index] = k
    fn = {f.index: f.normal.copy() for f in bm.faces}; fa = {f.index: f.calc_area() for f in bm.faces}
    k = 0
    for f in bm.faces:
        N = fn[f.index]; isb = bevf[f.index]
        for l in f.loops:
            vt = l.vert; s = Vector((0, 0, 0))
            for g in vt.link_faces:
                m = fn[g.index]
                # гладкость: плоские грани тянут нормаль на себя сильнее, чем узкие фаски
                if m.dot(N) > ca: s += m * (fa[g.index] * (0.12 if bevf[g.index] and not isb else 1.0) + 1e-9)
            s = s.normalized() if s.length > 1e-12 else N
            pos[k] = vt.co; nor[k] = s; edge[k] = vb[vt.index] * e['wear'] if isb else 0.0; k += 1
    bm.free()
    return pos, nor, edge

def srgb2lin(h):
    c = np.array([(h >> 16) & 255, (h >> 8) & 255, h & 255]) / 255
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)

def hemi(n, seed=3):
    """Направления полусферы с весом косинуса."""
    i = np.arange(n) + 0.5; r = np.sqrt(i / n); t = math.pi * (1 + 5 ** 0.5) * i
    return np.stack([r * np.cos(t), r * np.sin(t), np.sqrt(1 - r * r)], 1)

def ao(points, normals, tree, dist, rays=40):
    D = hemi(rays); out = np.empty(len(points))
    for i, (p, n) in enumerate(zip(points, normals)):
        n = Vector(n); t = n.orthogonal().normalized(); b = n.cross(t); o = Vector(p) + n * 0.12; occ = 0.0
        for dx, dy, dz in D:
            h = tree.ray_cast(o, t * dx + b * dy + n * dz, dist)
            if h[0] is not None: occ += 1 - (h[3] / dist) ** 0.7
        out[i] = 1 - occ / rays
    return out

def collect(gun, aodist=26, rays=36, skip_ao=()):
    """Все части → массивы вершин с индексами. AO считается по собранному оружию."""
    raw = {}; allv, allf, off = [], [], 0
    for name, p in gun.parts.items():
        P3, N3, C, B = [], [], [], []
        for e in p['objs']:
            pos, nor, edge = corner_data(e, p['pivot'])
            col, metal, rough, pat = MATS[e['mat']]
            P3.append(pos); N3.append(nor); c = np.tile(srgb2lin(col), (len(pos), 1)); C.append(c)
            B.append(np.stack([np.full(len(pos), metal), np.full(len(pos), rough), np.full(len(pos), pat / 15), edge], 1))
        if not P3: continue
        pos, nor, col, pb = map(np.concatenate, (P3, N3, C, B))
        key = np.concatenate([np.round(pos * 400), np.round(nor * 80), np.round(col * 500), np.round(pb * 60)], 1).astype(np.int64)
        _, first, inv = np.unique(key, axis=0, return_index=True, return_inverse=True); inv = inv.reshape(-1)
        raw[name] = dict(pos=pos[first], nor=nor[first], col=col[first], pb=pb[first], idx=inv.reshape(-1, 3), pivot=p['pivot'])
        if name not in skip_ao: allv.append(pos[first]); allf.append(raw[name]['idx'] + off); off += len(first)
    tree = BVHTree.FromPolygons([tuple(v) for v in np.concatenate(allv)], [tuple(map(int, f)) for f in np.concatenate(allf)], all_triangles=True)
    for name, r in raw.items(): r['ao'] = ao(r['pos'], r['nor'], tree, aodist, rays)
    return raw

from shapely.geometry import Polygon
def inset(pts, d):
    """Контур, сдвинутый внутрь на d мм (отрицательное — наружу)."""
    p = Polygon(fillet(pts)).buffer(-d, join_style=1, quad_segs=5)
    if p.geom_type != 'Polygon': p = max(p.geoms, key=lambda g: g.area)
    return list(p.exterior.coords)[:-1]
def circ(u, v, r, n=28): return [(u + r * math.cos(2 * math.pi * i / n), v + r * math.sin(2 * math.pi * i / n)) for i in range(n)]
def ring(u, v, x, r, w, n=30, seg=8): return wire([(u + r * math.cos(2 * math.pi * i / n), v + r * math.sin(2 * math.pi * i / n), x) for i in range(n)], w, seg, True)
def round_(profile, mat='brass', tip='copper', v=0, x=0, u=0):
    """Патрон вдоль ствола: profile = (длина гильзы, радиус, радиус дульца, где плечо, длина пули)."""
    L, r, rn, sh, b = profile; out = []
    c = rev([(0, 0), (0, r * 0.94), (0.6, r), (1.4, r), (1.8, r * 0.86), (2.4, r * 0.98), (sh, r * 0.96), (sh + (3 if rn < r * 0.95 else 0.5), rn), (L, rn), (L, 0)], seg=20)
    p = rev([(L, rn * 0.95), (L + b * 0.35, rn * 0.93), (L + b * 0.7, rn * 0.68), (L + b * 0.93, rn * 0.3), (L + b, 0)], seg=20)
    return [(move(c, u, v, x), mat), (move(p, u, v, x), tip)]

# ---------- Ложа ----------
class Stock:
    """Ложа по сечениям (u, верх, низ, полуширина, степень верха, степень низа). Кольца и накладки повторяют её форму."""
    def __init__(s, sts, sub=5, seg=44): s.R = [tuple(q) + ((0,) if len(q) == 6 else ()) for q in sts]; s.sub = sub; s.seg = seg; s.D = np.array(spline(s.R, 8))
    def at(s, u, grow=0, top=None, topw=None):
        q = [float(np.interp(u, s.D[:, 0], s.D[:, k])) for k in range(7)]
        return (u, (q[1] if top is None else top) + grow, q[2] - grow, q[3] + grow, q[4] if topw is None else topw, q[5], q[6])
    def body(s, seg=None): return loft(s.R, seg or s.seg, sub=s.sub)
    def band(s, u0, u1, grow=1.2, top=None, topw=None, n=2, slope=0):
        """Кольцо вокруг цевья: top — верх кольца (над стволом), slope — наклон переднего края."""
        us = np.linspace(u0, u1, n + 1); o = loft([s.at(u, grow, top, topw) for u in us], 52)
        if slope:
            for q in o.data.vertices: q.co.z += slope * (q.co.y - (top or 0)) * 0.1
        return o

def swivel(u, v, w=26, h=15, r=1.7):
    """Антабка: скоба под ремень."""
    pts = [(u, v, -w * 0.18), (u, v - h * 0.3, -w * 0.46), (u, v - h, -w * 0.5), (u, v - h, w * 0.5), (u, v - h * 0.3, w * 0.46), (u, v, w * 0.18)]
    return wire(pts, r, 10)

def guard(pts, w=10, t=3.2, n=5): return bev(wire([(u, v, 0) for u, v in spline(pts, n)], 2, flat=(w, t)), 0.5, 2, 40)
def trig(u, v, h=22, w=6.5): return bev(ext([(u - 4, v), (u + 5, v, 1), (u + 6.6, v - h * .28, 5), (u + 3.4, v - h * .62, 6), (u + 5, v - h * .94, 1.4), (u + 2.2, v - h, 1), (u - 0.6, v - h * .62, 6), (u + 0.4, v - h * .28, 4), (u - 4, v - 4, 2)], w), 0.6, 2)

def bolt_mauser(g, R=8.9, u0=40, u1=150, hand=(1, -0.75), L=62, knob=9.6, mat='steel', flat=False):
    """Поворотный затвор: стебель, рукоять с шаром, муфта с флажком предохранителя, выбрасыватель."""
    b = rev([(u0 - 6, 0), (u0 - 6, R + 1.2), (u0 + 8, R + 1.2), (u0 + 9.4, R), (u1 - 1.4, R), (u1, R - 1.4), (u1, 0)], seg=40); g.add(bev(b, 0.35, 2), mat, tess=14, auto=40)
    hx, hv = hand; n = math.hypot(hx, hv); hx /= n; hv /= n
    P0 = (u0 + 1, hv * 5, hx * 5); P = [P0, (u0 + 1, hv * 13, hx * 13), (u0 + 0.5, hv * (L * .55) - 1, hx * (L * .55) + 1), (u0 - 1.5, hv * L, hx * L)]
    sp = spline(P, 6); arm = []
    P3 = [V(*q) for q in sp]; bm = bmesh.new(); rings = []; seg = lseg(20)
    for i, p in enumerate(P3):
        t = (P3[min(len(P3) - 1, i + 1)] - P3[max(0, i - 1)]).normalized(); s = Vector((0, 0, 1)); s = (s - t * s.dot(t)).normalized(); q = t.cross(s); k = i / (len(P3) - 1); r = 5.8 * (1 - k) + 3.7 * k
        rings.append([bm.verts.new(p + s * (r * 1.12 * math.cos(2 * math.pi * j / seg)) + q * (r * math.sin(2 * math.pi * j / seg))) for j in range(seg)])
    for a, c in zip(rings, rings[1:]):
        for j in range(seg): bm.faces.new((a[j], c[j], c[(j + 1) % seg], a[(j + 1) % seg]))
    bm.faces.new(rings[0]); bm.faces.new(rings[-1][::-1]); arm = new('arm', bm)
    kn = ball(knob, u0 - 2, hv * (L + knob * .72), hx * (L + knob * .72), seg=32)
    if flat: cut(kn, box(40, 40, 40, u0 - 2, hv * (L + knob * .72) - knob * 0.62 - 20, hx * (L + knob * .72)))
    uni(arm, kn); g.add(bev(arm, 0.4, 2, 45), mat, tess=9, auto=60)
    # Муфта, ударник, флажок предохранителя
    sh = rev([(u0 - 34, 0), (u0 - 34, 6.4), (u0 - 32, 7.6), (u0 - 20, 8.2), (u0 - 17, 11.4), (u0 - 14, 12.4), (u0 - 7, 12.4), (u0 - 6, 10.6), (u0 - 5, 0)], seg=36); g.add(bev(sh, 0.4, 2), mat, tess=12, auto=40)
    g.add(bev(rev([(u0 - 46, 0), (u0 - 46, 4), (u0 - 44, 5.4), (u0 - 34, 5.6), (u0 - 34, 0)], seg=28), 0.4, 2), 'steel2', auto=40)
    fl = ext([(u0 - 22, 8), (u0 - 12, 8), (u0 - 12, 14, 1), (u0 - 15, 23, 3.4), (u0 - 21, 23, 3.4), (u0 - 23, 14, 2)], 3.0, -1); g.add(bev(fl, 0.5, 2), 'blued2')
    g.add(bev(tube(u0 - 23, u0 - 8, 3.6, v=9.4, x=-1, seg=20), 0.4, 1), 'blued2')
    ex = extu([(math.cos(a) * (R + 1.7), math.sin(a) * (R + 1.7)) for a in np.linspace(-0.12, 0.62, 7)] + [(math.cos(a) * (R - 0.6), math.sin(a) * (R - 0.6)) for a in np.linspace(0.62, -0.12, 7)], u1 - u0 - 32, (u1 + u0) / 2 + 13); g.add(bev(ex, 0.25, 1), 'steel2', tess=16)

def receiver_mauser(u0=-22, bridge=(48, 84), ring_=(150, 197), r=17.2, R=9.2):
    """Ствольная коробка: кольцо, перемычка с направляющими обоймы, окно справа-сверху, хвостовик."""
    o = tube(ring_[0] - 8, ring_[1], r, seg=48); uni(o, tube(bridge[0], ring_[0], r - 1, seg=48))
    uni(o, extu([(-r + 1.4, -13), (r - 1.4, -13), (r - 1.4, 0), (-r + 1.4, 0)], ring_[1] - bridge[0] - 2, (ring_[1] + bridge[0]) / 2))
    tg = ext([(bridge[0] + 6, -13.5), (bridge[0] + 6, -3), (u0 + 22, -5, 8), (u0, -9.5, 2), (u0, -13.5)], 17); uni(o, tg)
    cut(o, tube(u0 - 6, ring_[0] - 2, R, seg=36))
    cut(o, ext([(bridge[1], 30), (ring_[0] - 8, 30), (ring_[0] - 8, 5, 5), (bridge[1], 5, 4)], 60)); cut(o, ext([(bridge[1], 30), (ring_[0] - 8, 30), (ring_[0] - 8, -3.4, 4), (bridge[1], -3.4, 4)], 40, 20.5))
    gd = ext([(bridge[1] - 9, 10), (bridge[1], 10), (bridge[1], 22, 1.5), (bridge[1] - 9, 22, 3)], 22); cut(gd, box(12.4, 20, 30, bridge[1], 24)); cut(gd, tube(0, 300, R + .2, seg=36)); uni(o, gd)
    return bev(o, 0.45, 2)

def blade(u, top, base, w=2.0, l=9, mat='blued'):
    w = max(w, 2.7)   # чуть толще настоящей: иначе с метра её не видно на экране
    """Мушка: тонкая призма со светлым кончиком. Возвращает список деталей."""
    o = ext([(u - l * .62, base), (u + l * .62, base), (u + l * .3, top, 0.6), (u - l * .3, top, 0.6)], w)
    k = .32 * l / max(1, top - base); d = ext([(u - l * .3 - 4.6 * k - 0.3, top - 4.6), (u - l * .3 + 0.6, top - 4.6), (u - l * .3 + 0.6, top + 0.02), (u - l * .3 - 0.3, top + 0.02)], w * 0.72)   # белёная вершина
    return [(bev(o, 0.2, 1), mat), (d, 'white')]
def notch_v(u, top, base, w=13, gap=1.6, deep=3.4, l=4):
    o = ext([(u - l / 2, base), (u + l / 2, base), (u + l / 2, top, 0.4), (u - l / 2, top, 0.4)], w); cut(o, extu([(-gap, top + 1), (0, top - deep), (gap, top + 1)], 40, u)); return bev(o, 0.25, 1)
def notch_u(u, top, base, w=13, gap=1.4, deep=3, l=4):
    o = ext([(u - l / 2, base), (u + l / 2, base), (u + l / 2, top, 0.4), (u - l / 2, top, 0.4)], w); cut(o, extu([(-gap, top + 1), (-gap, top - deep, gap * 0.9), (gap, top - deep, gap * 0.9), (gap, top + 1)], 40, u)); return bev(o, 0.25, 1)
def hood(u, v0, v1, r=9.6, l=17, t=1.3):
    """Намушник: полукольцо над мушкой."""
    pts = [(-r, v0)] + [(r * math.cos(math.radians(a)), v1 - r + r * math.sin(math.radians(a))) for a in range(180, -1, -15)] + [(r, v0)]
    inn = [(r - t, v0)] + [((r - t) * math.cos(math.radians(a)), v1 - r + (r - t) * math.sin(math.radians(a))) for a in range(0, 181, 15)] + [(-r + t, v0)]
    return bev(extu(pts + inn, l, u), 0.25, 1)

def joined(objs):
    """Несколько непересекающихся тел одним объектом — вырезать разом быстрее."""
    bm = bmesh.new()
    for o in objs: bm.from_mesh(o.data); bpy.data.objects.remove(o)
    return new('joined', bm)
def leg(a, b, r0, r1, seg=16):
    """Конус между двумя точками (u, v, x)."""
    A, B = V(*a), V(*b); t = (B - A).normalized(); s = t.orthogonal().normalized(); q = t.cross(s); seg = lseg(seg); bm = bmesh.new()
    R = [[bm.verts.new(p + s * (r * math.cos(2 * math.pi * k / seg)) + q * (r * math.sin(2 * math.pi * k / seg))) for k in range(seg)] for p, r in ((A, r0), (B, r1))]
    for k in range(seg): bm.faces.new((R[0][k], R[1][k], R[1][(k + 1) % seg], R[0][(k + 1) % seg]))
    bm.faces.new(R[0]); bm.faces.new(R[1][::-1]); return new('leg', bm)
def bipod(g, u, v, spread=150, drop=300, fwd=40, w=16, mat='blued2'):
    g.add(bev(box(w * 2, 12, 26, u, v), 0.8, 2), mat); g.add(bev(pin(u, v, 5, -w * 1.25, w * 1.25), 0.5, 2), mat)
    for s in (-1, 1):
        a, b = (u, v - 2, s * w * .8), (u + fwd, v - drop, s * spread); g.add(leg(a, b, 6.4, 5), mat, auto=50)
        g.add(leg((a[0] + (b[0] - a[0]) * .3, a[1] + (b[1] - a[1]) * .3, a[2] + (b[2] - a[2]) * .3), (a[0] + (b[0] - a[0]) * .36, a[1] + (b[1] - a[1]) * .36, a[2] + (b[2] - a[2]) * .36), 8, 8), mat, auto=50)
        f = exty([(u + fwd - 22, s * spread - 13, 5), (u + fwd + 16, s * spread - 13, 5), (u + fwd + 16, s * spread + 13, 5), (u + fwd - 22, s * spread + 13, 5)], 4, v - drop); g.add(bev(f, 0.8, 2), mat); g.add(leg((u + fwd, v - drop, s * spread), (u + fwd + 4, v - drop - 17, s * spread), 4, 1.2), mat, auto=50)
    a = (u + fwd * .42, v - drop * .42, -spread * .45); g.add(leg(a, (a[0], a[1], -a[2]), 2.6, 2.6, 12), mat, auto=50)
def tangent(g, u0, u1, base, H, w=13, gap=1.6, deep=3.2):
    """Секторный прицел: основание, планка с насечкой, хомутик и прорезь на заднем конце."""
    g.add(bev(ext([(u0 - 3, base), (u1 + 5, base), (u1 + 5, base + 4, 1.5), (u0 - 3, base + 4, 1)], w + 1.4), 0.4, 2), 'blued', tess=10)
    for s in (-1, 1): g.add(bev(ext([(u0 + 4, base + 3), (u1, base + 3), (u1 - 4, base + 6, 3), ((u0 + u1) / 2, H - 5, 14), (u0 + 8, H - 4.5, 4), (u0 + 4, H - 8, 2)], 2, s * (w / 2 + .3)), 0.35, 1), 'blued', tess=10)
    lf = ext([(u0 - 1, H - 8, 1), (u0 + 3.6, H - 8), (u1, base + 4.5), (u1, base + 7.4, 1), (u0 + 5, H - 3.6, 3), (u0 + 3.6, H, 0.4), (u0 - .4, H, 0.4)], w - 1.6); cut(lf, extu([(-gap, H + 1), (0, H - deep), (gap, H + 1)], 30, u0)); g.add(bev(lf, 0.25, 1), 'blued2', tess=9)
    k = 0.45; m = (u0 + (u1 - u0) * k, H - 6 + (base + 6 - H + 6) * k); g.add(bev(box(w + 1.6, 4.4, 8, m[0], m[1] + 1.6), 0.4, 2), 'steel2')
    for s in (-1, 1): g.add(bev(pin(m[0], m[1] + 1.4, 3, min(s * w / 2, s * (w / 2 + 3)), max(s * w / 2, s * (w / 2 + 3))), 0.3, 1), 'steel2')
def knurl(g, u, v, r, x, mat, step=1.15, h=0.35):
    """Сетка насечки на круглой головке: тонкие валики крест-накрест."""
    if LOD: return
    s = 1 if x > 0 else -1
    for t in (35, -35):
        n = int(r / step)
        for i in range(-n, n + 1):
            d = i * step; l = math.sqrt(max(0, r * r - d * d)) * 2
            if l > 1: o = box(h * 2, h * 1.2, l, u, v + d, x); rot(o, t + 90 if False else t, u, v); g.add(o, mat, auto=60)

def engrave(text, size, u, v, x, side=-1, depth=0.22, deg=0, face='side'):
    """Тело надписи для вырезания. face: side — на боку (side −1 слева, 1 справа), top — сверху, читается сзади."""
    cu = bpy.data.curves.new('t', 'FONT'); cu.body = text; cu.size = size; cu.align_x = 'CENTER'; cu.align_y = 'CENTER'; cu.extrude = depth; cu.resolution_u = 2 if LOD == 0 else 1
    o = bpy.data.objects.new('t', cu); bpy.context.collection.objects.link(o); me = bpy.data.meshes.new_from_object(o.evaluated_get(bpy.context.evaluated_depsgraph_get())); bpy.data.objects.remove(o)
    bm = bmesh.new(); bm.from_mesh(me); bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5); bmesh.ops.recalc_face_normals(bm, faces=bm.faces); q = new('text', bm)
    M = Matrix.Rotation(math.radians(deg), 4, 'Z')
    if face == 'side': M = Matrix.Rotation(math.radians(90 * side), 4, 'Y') @ M
    else: M = Matrix.Rotation(math.radians(-90), 4, 'X') @ M
    q.data.transform(M); return move(q, u, v, x)
