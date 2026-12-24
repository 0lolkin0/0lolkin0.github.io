# Съёмочная площадка: быстрый рендер того, что собрано, чтобы проверять модели глазами (Cycles, процессор)
import bpy, math
from mathutils import Vector

def clear():
    bpy.ops.wm.read_factory_settings(use_empty=True)

def studio(target=(0, 0, 0), dist=0.5, yaw=90, pitch=12, fov=28, size=(1200, 600), samples=48, bg=0.18, transparent=False, exposure=0.0):
    """Камера вокруг точки target. Оси игры: x вправо, y вверх, ствол по −z. yaw 0 — сзади, 90 — справа, 180 — спереди."""
    sc = bpy.context.scene
    sc.render.engine = 'CYCLES'
    sc.cycles.device = 'CPU'; sc.cycles.samples = samples; sc.cycles.use_denoising = True
    try: sc.cycles.denoiser = 'OPENIMAGEDENOISE'
    except Exception: pass
    sc.render.threads_mode = 'FIXED'; sc.render.threads = 3
    sc.render.resolution_x, sc.render.resolution_y = size; sc.render.resolution_percentage = 100
    sc.render.film_transparent = transparent
    sc.view_settings.view_transform = 'AgX'; sc.view_settings.exposure = exposure
    for o in [o for o in sc.objects if o.type in ('CAMERA', 'LIGHT')]: bpy.data.objects.remove(o)
    w = bpy.data.worlds.new('w'); sc.world = w; w.use_nodes = True
    w.node_tree.nodes['Background'].inputs[0].default_value = (bg, bg, bg * 1.05, 1)
    t = Vector(target); a, p = math.radians(yaw), math.radians(pitch)
    d = Vector((math.sin(a) * math.cos(p), math.sin(p), math.cos(a) * math.cos(p)))
    cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam')); sc.collection.objects.link(cam)
    cam.data.angle = math.radians(fov); cam.data.clip_start = 0.005; cam.location = t + d * dist
    look(cam, t); sc.camera = cam
    def area(loc, power, sz, col=(1, 1, 1)):
        l = bpy.data.lights.new('a', 'AREA'); l.energy = power; l.size = sz; l.color = col
        o = bpy.data.objects.new('a', l); sc.collection.objects.link(o); o.location = t + Vector(loc) * dist; look(o, t)
    r = Vector((math.cos(a), 0, -math.sin(a)))
    k = dist * dist
    area(d * 0.6 + r * -0.9 + Vector((0, 1.1, 0)), 26 * k, dist * 0.9)
    area(d * 0.5 + r * 1.2 + Vector((0, 0.3, 0)), 9 * k, dist * 0.7, (1, 0.93, 0.85))
    area(d * -0.9 + Vector((0, 0.9, 0)), 16 * k, dist * 1.2, (0.85, 0.92, 1))
    return cam

def look(o, t):
    z = (o.location - Vector(t)).normalized(); up = Vector((0, 1, 0))
    if abs(z.dot(up)) > 0.99: up = Vector((0, 0, -1))
    x = up.cross(z).normalized(); y = z.cross(x)
    from mathutils import Matrix
    o.matrix_world = Matrix(((x.x, y.x, z.x, o.location.x), (x.y, y.y, z.y, o.location.y), (x.z, y.z, z.z, o.location.z), (0, 0, 0, 1)))

def shot(path):
    bpy.context.scene.render.filepath = path; bpy.context.scene.render.image_settings.file_format = 'PNG'
    bpy.ops.render.render(write_still=True)

def mat(name, color, metal=0.0, rough=0.5):
    m = bpy.data.materials.get(name)
    if m: return m
    m = bpy.data.materials.new(name); m.use_nodes = True
    b = m.node_tree.nodes['Principled BSDF']
    b.inputs['Base Color'].default_value = (*color, 1); b.inputs['Metallic'].default_value = metal; b.inputs['Roughness'].default_value = rough
    return m
