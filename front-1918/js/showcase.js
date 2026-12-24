// Витрина: одно оружие на отдельном холсте. Медленно поворачивается, слушается мыши и пальца, по щелчку показывает работу затвора.
// Рисует и картинки для карточек. Свой WebGL‑контекст создаётся при первом показе
import * as THREE from './three.module.min.js';
import { GunRig } from './gunrig.js';
import { gunMaterial } from './gunmat.js';
import { gunMeta, gunPart, gunParts } from './arsenal.js';
import { clamp } from './util.js';

const ease = (t) => t * t * (3 - 2 * t), es = (k, a, b) => ease(clamp((k - a) / (b - a), 0, 1));
export class Showcase {
  constructor(canvas) {
    this.cv = canvas;
    const r = (this.r = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: true, powerPreference: 'high-performance' }));
    r.toneMapping = THREE.ACESFilmicToneMapping; r.toneMappingExposure = 1.12;
    this.scene = new THREE.Scene();
    this.cam = new THREE.PerspectiveCamera(22, 1, 0.05, 20);
    this.mat = gunMaterial(null, { env: 1.15 });
    // Освещение мастерской: мягкий верхний свет, тёплый ключевой слева и холодная кромка сзади
    const env = new THREE.Scene(), pm = new THREE.PMREMGenerator(r);
    env.add(new THREE.Mesh(new THREE.SphereGeometry(20, 32, 16), new THREE.ShaderMaterial({ side: THREE.BackSide, vertexShader: 'varying vec3 p; void main() { p = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: 'varying vec3 p; void main() { vec3 d = normalize(p); float top = smoothstep(0.25, 0.95, d.y), side = smoothstep(0.80, 0.97, dot(d, normalize(vec3(-0.75, 0.35, 0.55)))), rim = smoothstep(0.86, 0.98, dot(d, normalize(vec3(0.7, 0.2, -0.65)))); vec3 c = mix(vec3(0.045, 0.04, 0.034), vec3(0.17, 0.165, 0.16), smoothstep(-0.4, 0.5, d.y)); float front = smoothstep(0.15, 0.95, dot(d, normalize(vec3(0.1, 0.42, 1.0)))); c += vec3(1.5, 1.42, 1.3) * top * 0.8 + vec3(0.62, 0.6, 0.58) * front + vec3(3.4, 2.7, 1.9) * side + vec3(1.0, 1.5, 2.3) * rim; gl_FragColor = vec4(c, 1.0); }' })));
    this.scene.environment = pm.fromScene(env, 0.03, 1, 60).texture; pm.dispose();
    const key = new THREE.DirectionalLight(0xffe6c4, 2.3), rim = new THREE.DirectionalLight(0xa8c8ff, 1.2); key.position.set(-2, 3, 2.4); rim.position.set(2.5, 1.2, -2.2);
    this.scene.add(key, rim, new THREE.HemisphereLight(0xcfd8e6, 0x3a3024, 0.55));
    this.turn = new THREE.Group(); this.scene.add(this.turn);
    this.rigs = {}; this.thumbs = {};
    this.yaw = 0; this.pitch = 0; this.vy = 0; this.idle = 0; this.act = -1; this.t = 0;
    let drag = null, moved = 0;
    canvas.addEventListener('pointerdown', (e) => { drag = [e.clientX, e.clientY]; moved = 0; canvas.setPointerCapture(e.pointerId); });
    canvas.addEventListener('pointermove', (e) => { if (!drag) return; const dx = e.clientX - drag[0], dy = e.clientY - drag[1]; drag = [e.clientX, e.clientY]; moved += Math.abs(dx) + Math.abs(dy); this.yaw += dx * 0.009; this.vy = dx * 0.5; this.pitch = clamp(this.pitch + dy * 0.006, -0.7, 0.7); this.idle = 0; });
    const up = () => { if (drag && moved < 6) this.demo(); drag = null; };
    canvas.addEventListener('pointerup', up); canvas.addEventListener('pointercancel', () => { drag = null; });
    this.dragging = () => !!drag;
  }
  rig(id, optic) {
    const k = id + (optic ? 'o' : '');
    if (!this.rigs[k]) {
      const g = new GunRig(id, this.mat, optic), box = new THREE.Box3();
      g.updateMatrixWorld(true);
      for (const n of gunParts(id)) if (!(gunMeta(id).hide || []).includes(n)) { const q = gunPart(id, n); if (!q.boundingBox) q.computeBoundingBox(); box.union(q.boundingBox.clone().translate(g.p[n].getWorldPosition(new THREE.Vector3()))); }
      if (optic) box.max.y += 0.03;
      const c = box.getCenter(new THREE.Vector3()), s = box.getSize(new THREE.Vector3());
      g.position.set(0, -c.y, -c.z);
      const o = new THREE.Group(); o.add(g); this.turn.add(o);
      this.rigs[k] = { o, g, len: s.z, high: s.y };
    }
    return this.rigs[k];
  }
  show(id, optic = false) {
    const same = this.cur && this.cur.g.gid === id;
    for (const k in this.rigs) this.rigs[k].o.visible = false;
    this.cur = this.rig(id, optic); this.cur.o.visible = true; this.id = id;
    if (!same) { this.yaw = 0; this.pitch = 0; this.t = 0; this.demo(0.45); }
  }
  // Показать, как работает механизм; wait — через сколько секунд
  demo(wait = 0) { this.act = -wait; this.shot = (this.shot || 0) + 1; }
  frame(rig, w, h, yaw, pitch, fill = 0.9) {
    const a = w / h; this.cam.aspect = a;
    const t = Math.tan((this.cam.fov * Math.PI) / 360), d = Math.max(rig.len / (2 * t * a * fill), rig.high / (2 * t * fill * 0.86)) + 0.06;
    this.cam.position.set(0, 0, d); this.cam.lookAt(0, 0, 0); this.cam.updateProjectionMatrix();
    // Ствол — влево: слева у пистолетов предохранитель, защёлка и клейма
    this.turn.rotation.set(pitch, Math.PI / 2 + yaw, 0, 'XYZ');
  }
  resize() {
    const w = this.cv.clientWidth, h = this.cv.clientHeight, pr = Math.min(2, devicePixelRatio || 1);
    if (!w || !h) return false;
    if (this.w !== w || this.h !== h || this.pr !== pr) { this.w = w; this.h = h; this.pr = pr; this.r.setPixelRatio(pr); this.r.setSize(w, h, false); }
    return true;
  }
  update(dt) {
    if (!this.cur || !this.resize()) return;
    this.t += dt; this.idle += dt;
    if (!this.dragging()) {
      this.yaw += this.vy * dt; this.vy *= Math.exp(-dt * 3);
      if (this.idle > 2.5) { const k = 1 - Math.exp(-dt * 1.6), T = Math.PI * 2; this.yaw += (Math.sin(this.t * 0.55) * 0.42 + Math.round(this.yaw / T) * T - this.yaw) * k; this.pitch += (0.1 + Math.sin(this.t * 0.37) * 0.07 - this.pitch) * k; }
    }
    if (this.act !== -1e9) this.act += dt;
    this.play(this.cur.g, this.act);
    this.frame(this.cur, this.w, this.h, this.yaw, this.pitch);
    this.r.render(this.scene, this.cam);
  }
  // Один неторопливый цикл автоматики или перезаряжания
  play(g, t) {
    const s = g.state, M = g.M, B = M.bolt || {}, n = this.shot || 0; let end = 1.1;
    Object.assign(s, { bolt: 0, turn: 0, pump: 0, trigger: 0, hammer: 1, kick: undefined });
    if (t < 0) t = 0;
    s.trigger = es(t, 0, 0.08) - es(t, 0.25, 0.4);
    if (M.toggle) { s.bolt = es(t, 0.1, 0.42) - es(t, 0.78, 0.95); s.kick = es(t, 0.08, 0.16) - es(t, 0.8, 0.95); } else if (B.kind === 'turn' || B.kind === 'pull') { s.turn = es(t, 0.1, 0.28) - es(t, 1.0, 1.18); s.bolt = es(t, 0.26, 0.58) - es(t, 0.68, 1.02); end = 1.3; } else if (B.kind === 'pump') { s.pump = es(t, 0.12, 0.42) - es(t, 0.56, 0.86); s.hammer = t > 0 && t < 0.4 ? es(t, 0.16, 0.4) : 1; } else { s.bolt = es(t, 0.1, 0.3) - es(t, 0.5, 0.72); s.hammer = M.hammer ? 1 : t > 0.02 && t < 0.3 ? 0 : 1; }
    if (M.cyl) { s.hammer = t > 0 && t < 0.75 ? (t < 0.12 ? 0 : es(t, 0.3, 0.7)) : 1; s.cyl = -(n - 1 + es(t, 0.3, 0.7)); s.bolt = 0; }
    if (M.magspin) s.pan = -(n - 1 + es(t, 0.1, 0.4)) * 0.26;
    if (t > end) s.bolt = s.turn = s.pump = 0;
    g.pose(s);
  }
  // Картинка для карточки: вид сбоку
  thumb(id, w = 264, h = 104) {
    if (this.thumbs[id]) return this.thumbs[id];
    const pw = this.w, ph = this.h, rig = this.rig(id, false), vis = this.cur;
    for (const k in this.rigs) this.rigs[k].o.visible = false;
    rig.o.visible = true;
    Object.assign(rig.g.state, { bolt: 0, turn: 0, pump: 0, trigger: 0, hammer: 1 }); rig.g.pose(rig.g.state);
    this.r.setPixelRatio(2); this.r.setSize(w, h, false); this.frame(rig, w, h, 0.0, 0.05, 1.02); this.r.render(this.scene, this.cam);
    this.thumbs[id] = this.cv.toDataURL('image/png');
    rig.o.visible = false; if (vis) vis.o.visible = true;
    this.w = 0; if (pw && ph) this.resize();
    return this.thumbs[id];
  }
}
