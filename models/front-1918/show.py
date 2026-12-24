# Быстрый показ модели: python show.py <оружие> <папка> [виды: yaw,pitch,dist,u,v ...]
import sys, os, importlib, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import studio; studio.clear()
from lib import *
name, out = sys.argv[1], sys.argv[2]; t = time.time()
mod = importlib.import_module(name if os.path.exists(os.path.join(os.path.dirname(os.path.abspath(__file__)), name + '.py')) else 'guns')
g = mod.build() if name == mod.__name__ else mod.BUILD[name]()
tri = 0
for pn, p in g.parts.items():
    for e in p['objs']:
        o = e['o']; col, metal, rough, pat = MATS[e['mat']]; c = srgb2lin(col); o.data.materials.clear()
        o.data.materials.append(studio.mat(e['mat'], tuple(c), metal, rough)); o.data.materials.append(studio.mat(e['mat'] + '~', tuple(np.minimum(1, c * 1.5 + (0.12 if metal > 0.5 else 0.01))), metal, rough))
        bpy.context.view_layer.objects.active = o
        o.data.shade_smooth(); m = o.modifiers.new('n', 'WEIGHTED_NORMAL'); m.keep_sharp = True
        o.data.set_sharp_from_angle(angle=math.radians(e['auto'])); o.scale = (MM, MM, MM)
        tri += sum(len(f.vertices) - 2 for f in o.data.polygons)
print(name, 'частей', len(g.parts), 'треугольников', tri, 'сборка', round(time.time() - t, 1), 'с')
views = [tuple(map(float, a.split(','))) for a in sys.argv[3:]] or [(90, 8, 0.55, 90, -45), (-90, 8, 0.55, 90, -45), (35, 25, 0.4, 60, -30), (0, 14, 0.3, 40, -10)]
for i, (y, p, d, u, v) in enumerate(views):
    studio.studio((0, v * MM, -u * MM), d, y, p, 30, (1000, 640), 40); studio.shot(os.path.join(out, f'{name}-{i}.png'))
print('готово', round(time.time() - t, 1), 'с')
