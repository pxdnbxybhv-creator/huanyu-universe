// 对数尺度尺：10⁷ → 10²⁷ 米。像计算尺一样，每一格是一个数量级，格内刻度按对数排布。
import { h, svg, text, flag } from './dom.js';
import { STATIONS } from './content.js';
import { dist } from './format.js';

const LO = 6.55, HI = 27.42;

export class Ruler {
  constructor(app) {
    this.app = app; this.e = app.engine; this.H = 0; this.y = -1; this.drag = null; this.want = null; this.tapAt = 0;
    this.svg = svg('svg', { class: 'ticks', 'aria-hidden': 'true' });
    this.fine = this.svg.appendChild(svg('path', { class: 'fine' })); this.major = this.svg.appendChild(svg('path', { class: 'major' }));
    this.st = STATIONS.map((s) => ({ ...s, el: h('button.st', { 'aria-label': `前往${s.name}尺度`, onclick: () => { if (performance.now() - this.tapAt > 600) this.go(s); } }, h('span', null, s.name)) }));
    this.cursor = h('div.cur', { 'aria-hidden': 'true' }, this.read = h('div.read', null, this.rn = h('b'), this.rd = h('span')));
    // 原生滑杆只给 VoiceOver / 键盘使用
    this.input = h('input.vo', { type: 'range', min: '6.5', max: '27.3', step: '0.5', 'aria-label': '观察尺度', oninput: () => { this.app.engine.emit('interrupt'); this.e.zoomTo(+this.input.value, { duration: 0.8 }); } });
    this.el = h('div#ruler', { role: 'group', 'aria-label': '尺度尺' }, h('div.hot'), this.svg, this.dead = h('div.dead', { 'aria-hidden': 'true' }), this.st.map((s) => s.el), this.cursor, this.input);
    this.el.addEventListener('pointerdown', (e) => this.down(e)); this.el.addEventListener('pointermove', (e) => this.move(e));
    for (const t of ['pointerup', 'pointercancel', 'lostpointercapture']) this.el.addEventListener(t, (e) => this.up(e));
    this.el.addEventListener('wheel', (e) => { e.preventDefault(); this.e.gestures.wheel(e); }, { passive: false });
    new ResizeObserver(([r]) => this.layout(r.contentRect.height)).observe(this.el);
    this.e.on('state', () => this.state());
  }
  py(v) { return ((HI - v) / (HI - LO)) * this.H; }
  val(y) { return HI - (y / this.H) * (HI - LO); }

  layout(H) {
    if (!H || H === this.H) return; this.H = H; this.y = -1;
    const x = 56, line = (v, w) => `M${x} ${this.py(v).toFixed(1)}h${-w}`; let a = '', b = '';
    for (let d = 7; d <= 27; d++) {
      a += line(d, d % 5 ? 20 : 29);
      if (d < 27) for (const m of H > 520 ? [2, 3, 4, 5, 6, 8] : [2, 5]) b += line(d + Math.log10(m), m === 5 ? 12 : 8);
    }
    this.major.setAttribute('d', a); this.fine.setAttribute('d', b); this.svg.setAttribute('height', H); this.svg.setAttribute('width', x);
    // 放不下的驿站名按重要性隐去
    const used = [], gap = H > 520 ? 27 : 23;
    for (const s of [...this.st].sort((p, q) => q.w - p.w)) {
      const y = this.py(s.logD), ok = used.every((u) => Math.abs(u - y) >= gap);
      if (ok) used.push(y); s.y = y; s.on = ok; s.el.hidden = !ok; s.el.style.transform = `translateY(${y.toFixed(1)}px)`;
    }
  }

  down(e) {
    if (e.button || !this.H || this.drag) return;
    e.preventDefault(); try { this.el.setPointerCapture(e.pointerId); } catch { /* 合成事件 */ }
    this.top = this.el.getBoundingClientRect().top; const y = e.clientY - this.top, c = this.py(this.e.cam.logD);
    this.drag = { id: e.pointerId, y0: y, y, t: performance.now(), off: Math.abs(c - y) < 26 ? c - y : 0, moved: false };
  }
  move(e) {
    const d = this.drag; if (!d || e.pointerId !== d.id) return;
    d.y = e.clientY - this.top;
    if (!d.moved) {
      if (Math.abs(d.y - d.y0) < 5) return;
      d.moved = true; this.e.emit('interrupt'); this.e.cam.cancel(); this.cur = this.e.cam.logD; flag(this.el, 'dragging', true);
    }
    this.want = Math.max(LO, Math.min(27.35, this.val(d.y + d.off)));
  }
  up(e) {
    const d = this.drag; if (!d || e.pointerId !== d.id) return; this.drag = null; this.tapAt = performance.now();
    flag(this.el, 'dragging', false);
    if (d.moved) { if (this.blocked) this.app.blocked(); return; }
    if (e.type !== 'pointerup') return;
    // 轻点：离驿站近就飞过去，否则缩放到该处
    let best = null; for (const s of this.st) if (s.on && Math.abs(s.y - d.y) < (best ? Math.abs(best.y - d.y) : 17)) best = s;
    const hitName = e.target?.closest?.('.st'), s = best ?? this.st.find((q) => q.el === hitName);
    if (s) this.go(s); else { this.e.emit('interrupt'); const v = this.val(d.y); this.app.nav.rehome(v); if (v < this.e.cam.minLogD() - 0.1) this.app.blocked(); this.e.zoomTo(v); }
  }
  go(s) { this.e.emit('interrupt'); this.app.nav.toStation(s); }

  /** 每帧：跟手（指数趋近，约 60 毫秒追上手指）+ 只用 transform 更新游标 */
  frame(dt) {
    const c = this.e.cam;
    if (this.want != null) {
      this.cur += (this.want - this.cur) * (1 - Math.exp(-dt * 20)); this.blocked = this.app.nav.setScale(this.cur);
      if (!this.drag && Math.abs(this.want - this.cur) < 0.004) this.want = null;
      if (this.blocked && !this.drag) this.want = null;
    }
    if (c.flight || c.held) { if (!this.drag) this.want = null; }
    const y = Math.round(this.py(Math.max(LO, Math.min(HI, c.logD))) * 4) / 4;
    if (y !== this.y && this.H) { this.y = y; this.cursor.style.transform = `translate3d(0,${y}px,0)`; }
  }
  state() {
    const c = this.e.cam, v = c.logD; let near = null, nd = 99;
    for (const s of this.st) { const d = Math.abs(s.logD - v); if (d < nd) { nd = d; near = s; } }
    for (const s of this.st) flag(s.el, 'here', s === near && nd < 1.3);
    if (this.drag?.moved) { text(this.rn, this.app.hud.place.name); text(this.rd, dist(10 ** v)); }
    const lo = c.minLogD(), y = this.H ? Math.min(this.H, this.py(Math.max(LO, lo))) : 0;
    if (Math.abs((this.dy ?? -9) - y) > 1) { this.dy = y; this.dead.style.top = `${y.toFixed(0)}px`; }
    const iv = v.toFixed(1); if (this.iv !== iv && document.activeElement !== this.input) { this.iv = iv; this.input.value = iv; this.input.setAttribute('aria-valuetext', `${this.app.hud.place.name}，视距 ${dist(10 ** v)}`); }
  }
}
