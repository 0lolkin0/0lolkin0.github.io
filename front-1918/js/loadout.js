// Арсенал: выбор оружия с моделью, характеристиками и графиком урона. Открывается из меню и с экрана высадки
import { WEAPONS, CLASSES, ELITES, SIDEARMS, SIGHTS, WEAPON_ABOUT } from './config.js';
import { Showcase } from './showcase.js';
import { clamp, lerp } from './util.js';

const $ = (id) => document.getElementById(id);
const full = (w) => (w.pellets || 1);
// Урон одного выстрела на дистанции (у ружья — если попала вся дробь)
export function damageAt(w, m) {
  if (w.sweet && m >= w.sweet[0] && m <= w.sweet[1]) return 100;
  const k = clamp((m - w.fall[0]) / (w.fall[1] - w.fall[0]), 0, 1), e = k * k * (3 - 2 * k);
  return lerp(w.dmg[0], w.dmg[1], e) * full(w);
}
const hits = (d) => Math.max(1, Math.ceil(100 / d - 1e-6));
const plural = (n, a, b, c) => { const d = n % 10, h = n % 100; return d === 1 && h !== 11 ? a : d >= 2 && d <= 4 && (h < 12 || h > 14) ? b : c; };
const num = (v, d = 0) => v.toFixed(d).replace('.', ',');
// Ширина круга попаданий на 50 метрах, см
const circle = (deg, m = 50) => Math.tan((deg * Math.PI) / 180) * m * 200;
// Полоски: чем длиннее, тем лучше. [название, доля 0…1, подпись]
function bars(w) {
  const near = damageAt(w, 0), rl = w.shellReload ? w.reload * w.mag : w.reload, ads = Math.max(w.ads + (w.pellets ? w.pelletSpread : 0), 0.02), hip = w.hip + (w.pellets ? w.pelletSpread : 0);
  return [
    ['Урон', near / 130, num(near)],
    ['Темп стрельбы', Math.sqrt(w.rpm / 700), `${w.rpm} в минуту`],
    ['Точность в прицеле', 1 - Math.sqrt(ads / 3.8), circle(ads) > 150 ? `${num(circle(ads) / 100, 1)} м на 50 м` : `${num(circle(ads))} см на 50 м`],
    ['Кучность от бедра', 1 - Math.sqrt(hip / 11), `${num(circle(hip) / 100, 1)} м на 50 м`],
    ['Управляемость', 1 - Math.sqrt(w.recoil / 8.5), `отдача ${num(w.recoil, 1)}°`],
    ['Дальность', w.pellets ? w.fall[1] / 165 : Math.sqrt(w.fall[1] / 210), `до ${w.fall[1]} м`],
    ['Быстрая перезарядка', 1 - rl / 7.2, `${num(rl, 1)} с`],
    ['Вскидка', 1 - (w.adsTime - 0.08) / 0.5, `${num(w.adsTime, 2)} с`],
  ].map((b) => [b[0], clamp(b[1], 0.04, 1), b[2]]);
}

export class Loadout {
  constructor(game) {
    this.g = game; this.open_ = false;
    $('arsTabs').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) { game.audio.ui(); this.tab = b.dataset.t; this.view = null; this.render(); } });
    $('arsClose').onclick = () => { game.audio.ui(); this.close(); };
    $('arsTake').onclick = () => { game.audio.ui(); this.take(); };
    addEventListener('keydown', (e) => { if (this.open_ && e.code === 'Escape') { e.stopImmediatePropagation(); e.preventDefault(); this.close(); } }, true);
  }
  show() {
    if (this.sc === undefined) { try { this.sc = new Showcase($('arsCv')); } catch (e) { console.warn('Витрина недоступна', e); this.sc = null; } }
    return this.sc;
  }
  // Что выбрано сейчас
  main(cls) { const c = CLASSES.find((x) => x.id === cls), w = this.g.save.loadout[cls]; return c.weapons.includes(w) ? w : c.weapon; }
  get side() { const s = this.g.save.side; return SIDEARMS.includes(s) ? s : this.g.player ? this.g.player.pickSide() : 'p08'; }
  sight(id) { const w = WEAPONS[id], s = this.g.save.sights[id]; return s && w.sights.includes(s) ? s : w.sights[0]; }
  get list() { return this.tab === 'side' ? SIDEARMS : this.tab === 'elite' ? Object.values(ELITES).map((e) => e.weapon) : CLASSES.find((c) => c.id === this.tab).weapons; }
  get equipped() { return this.tab === 'side' ? this.side : this.tab === 'elite' ? null : this.main(this.tab); }
  open(tab, onClose) {
    this.tab = tab; this.view = null; this.onClose = onClose; this.open_ = true;
    $('arsenal').hidden = false; this.show(); this.render();
    let last = performance.now();
    const loop = (t) => { if (!this.open_) return; requestAnimationFrame(loop); const dt = Math.min(0.05, (t - last) / 1000); last = t; if (this.sc) this.sc.update(dt); };
    requestAnimationFrame(loop);
  }
  close() { this.open_ = false; $('arsenal').hidden = true; if (this.onClose) this.onClose(); }
  take() {
    const g = this.g, id = this.view; if (this.tab === 'elite') return;
    if (this.tab === 'side') g.save.side = id; else g.save.loadout[this.tab] = id;
    const p = g.player; if (p) p.setClass(p.cls.id, g.save.loadout[p.cls.id]);
    g.persist(); this.render();
  }
  render() {
    const id = (this.view ||= this.equipped || this.list[0]), w = WEAPONS[id], eq = this.equipped, sc = this.sc;
    $('arsTabs').innerHTML = [...CLASSES.map((c) => [c.id, c.name]), ['side', 'Пистолеты'], ['elite', 'Особое']].map(([k, n]) => `<button data-t="${k}" class="${k === this.tab ? 'on' : ''}">${n}</button>`).join('');
    const box = $('arsList'); box.innerHTML = '';
    for (const x of this.list) {
      const b = document.createElement('button'); b.className = 'gunCard' + (x === id ? ' sel' : '');
      b.innerHTML = `${sc ? `<img alt="" src="${sc.thumb(x)}">` : ''}<b>${WEAPONS[x].short}</b>${x === eq ? '<i>в руках</i>' : ''}`;
      b.onclick = () => { this.g.audio.ui(); if (this.view === x && x !== eq) this.take(); this.view = x; this.render(); };
      box.appendChild(b);
    }
    $('arsName').textContent = w.name;
    $('arsType').textContent = [w.cal, w.pellets ? `${w.pellets} картечин` : '', w.cycle ? (id === 'shotgun' ? 'помповое' : 'ручная перезарядка') : w.auto ? 'автоматический огонь' : 'одиночный огонь', `${w.mag} ${plural(w.mag, 'патрон', 'патрона', 'патронов')} + ${w.reserve} в запасе`].filter(Boolean).join(' · ');
    $('arsAbout').textContent = WEAPON_ABOUT[id] || '';
    // Прицелы: сразу видны на модели
    const cur = this.sight(id), ss = $('arsSights'); ss.innerHTML = '';
    if (w.sights.length > 1) for (const s of w.sights) { const b = document.createElement('button'), S = SIGHTS[s]; b.textContent = S.optic ? S.name : `Открытый ×${num(w.ironZoom, 2).replace(/0$/, '')}`; b.className = s === cur ? 'on' : ''; b.onclick = () => { this.g.audio.ui(); this.g.save.sights[id] = s; this.g.persist(); this.render(); }; ss.appendChild(b); }
    if (sc) sc.show(id, SIGHTS[cur].optic);
    // Главное — сколько попаданий нужно
    const n0 = hits(damageAt(w, 0)), n1 = hits(damageAt(w, w.fall[1])), nh = hits(w.dmg[0] * full(w) * w.head), T = (n, l) => `<div><b>${n}</b><span>${plural(n, 'попадание', 'попадания', 'попаданий')}<br>${l}</span></div>`;
    $('arsHits').innerHTML = w.flame ? '<div><b>огонь</b><span>жжёт, пока цель<br>в струе</span></div>' : w.proj ? `<div><b>${w.proj.dmg}</b><span>урона взрывом<br>в ${num(w.proj.radius, 1)} м</span></div>` : T(n0, 'вблизи') + T(n1, `дальше ${w.fall[1]} м`) + T(nh, 'в голову');
    const B = bars(w), E = eq && eq !== id ? bars(WEAPONS[eq]) : null;
    $('arsBars').innerHTML = B.map(([n, k, v], i) => `<div class="bar"><span>${n}</span><em>${v}</em><u><s style="width:${(k * 100).toFixed(1)}%"></s>${E ? `<o style="left:${(E[i][1] * 100).toFixed(1)}%"></o>` : ''}</u></div>`).join('') + (E ? `<p class="hint"><o></o> — так у «${WEAPONS[eq].short}», что в руках</p>` : '');
    $('arsPlot').innerHTML = '';
    if (!w.flame && !w.proj) this.plot($('arsPlot'), w);
    const tk = $('arsTake'); tk.hidden = this.tab === 'elite'; tk.disabled = id === eq; tk.textContent = id === eq ? 'Уже в руках' : 'Взять';
    $('arsElite').hidden = this.tab !== 'elite';
  }
  // График: урон выстрела по дистанции. Деления по высоте — сколько попаданий хватит
  plot(box, w) {
    const X = this.tab === 'side' ? 70 : w.pellets ? 40 : w.fall[1] > 110 ? 220 : 130, top = Math.max(105, damageAt(w, 0) * 1.05), W = 320, H = 150, L = 26, R = 34, T = 12, Bt = 20;
    const px = (m) => L + (m / X) * (W - L - R), py = (d) => T + (1 - Math.min(d, top) / top) * (H - T - Bt); let path = '';
    for (let i = 0; i <= 160; i++) { const m = (X * i) / 160; path += `${i ? 'L' : 'M'}${px(m).toFixed(1)} ${py(damageAt(w, m)).toFixed(1)}`; }
    const ticks = [1, 2, 3, 5], step = X > 150 ? 50 : X > 80 ? 30 : X > 50 ? 20 : 10;
    const d0 = damageAt(w, 0), d1 = damageAt(w, X), y0 = py(d0);
    box.innerHTML = `<h4>Урон по дистанции</h4><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Урон одного выстрела: ${num(d0)} вблизи, ${num(d1)} на ${X} метрах">
      ${ticks.map((n) => `<line x1="${L}" x2="${W - R}" y1="${py(100 / n)}" y2="${py(100 / n)}" class="gr"/><text x="${L - 6}" y="${py(100 / n) + 3.5}" text-anchor="end">${n}</text>`).join('')}
      <line x1="${L}" x2="${W - R}" y1="${py(0)}" y2="${py(0)}" class="ax"/>
      ${Array.from({ length: Math.floor(X / step) + 1 }, (_, i) => `<text x="${px(i * step)}" y="${H - 6}" text-anchor="middle">${i * step}${i * step + step > X ? ' м' : ''}</text>`).join('')}
      <path d="${path}L${px(X)} ${py(0)}L${px(0)} ${py(0)}Z" class="fill"/><path d="${path}" class="ln"/>
      <text x="${px(0) + 4}" y="${y0 < 22 ? y0 + 15 : y0 - 6}" class="val">${num(d0)}</text><text x="${W - R + 5}" y="${py(d1) + 4}" class="val">${num(d1)}</text>
      <g class="hv" hidden><line y1="${T}" y2="${py(0)}" class="cr"/><circle r="4.5"/></g><rect x="${L}" y="0" width="${W - L - R}" height="${H}" fill="transparent"/></svg><p class="cap"><span>слева — сколько попаданий хватит</span><output></output></p>`;
    const svg = box.querySelector('svg'), hv = box.querySelector('.hv'), out = box.querySelector('output');
    svg.addEventListener('pointermove', (e) => { const r = svg.getBoundingClientRect(), m = clamp((((e.clientX - r.left) / r.width) * W - L) / (W - L - R), 0, 1) * X, d = damageAt(w, m), n = hits(d); hv.removeAttribute('hidden'); hv.querySelector('line').setAttribute('x1', px(m)); hv.querySelector('line').setAttribute('x2', px(m)); hv.querySelector('circle').setAttribute('cx', px(m)); hv.querySelector('circle').setAttribute('cy', py(d)); out.textContent = `${Math.round(m)} м: урон ${num(d)}, ${n} ${plural(n, 'попадание', 'попадания', 'попаданий')}`; });
    svg.addEventListener('pointerleave', () => { hv.setAttribute('hidden', ''); out.textContent = ''; });
  }
  // Карточки на экране высадки: что в руках у класса, с картинкой и главными цифрами
  cards(box, cls) {
    box.innerHTML = ''; this.show();
    for (const [tab, id, cap] of [[cls, this.main(cls), 'Основное'], ['side', this.side, 'Пистолет']]) {
      const w = WEAPONS[id], b = document.createElement('button'), S = SIGHTS[this.sight(id)]; b.className = 'kitCard'; b.title = 'Открыть арсенал: модель, характеристики, выбор';
      b.innerHTML = `<small>${cap}</small>${this.sc ? `<img alt="" src="${this.sc.thumb(id)}">` : ''}<b>${w.short}</b><span>урон ${num(damageAt(w, 0))}–${num(damageAt(w, w.fall[1]))} · ${w.mag} патр.${S.optic ? ' · ' + S.name.replace('Оптика ', '') : ''}</span><em>Сменить</em>`;
      b.onclick = () => { this.g.audio.ui(); this.open(tab, () => this.g.renderClassList()); };
      box.appendChild(b);
    }
  }
}
