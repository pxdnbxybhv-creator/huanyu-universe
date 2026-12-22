// 导览“从地球到宇宙尽头”。任何手势都可以随时接管，画面停在原处等你继续。
import { h, iconBtn, setIcon, text, flag, reducedMotion } from './dom.js';
import { TOUR } from './content.js';

export class Tour {
  constructor(app) {
    this.app = app; this.e = app.engine; this.i = 0; this.token = 0; this.phase = 'idle';
    this.el = h('section#tour', { hidden: true, 'aria-label': '导览' },
      this.cap = h('div.cap', { 'aria-live': 'polite' }, this.t = h('h2'), this.s = h('p')),
      h('div.ctl', null,
        this.prog = h('div.prog', { 'aria-hidden': 'true' }, TOUR.map(() => h('i', null, h('u')))),
        this.count = h('span.count'),
        iconBtn('prev', '上一站', () => this.go(this.i - 1)), this.play = iconBtn('pause', '暂停', () => this.toggle(), '.big'), iconBtn('next', '下一站', () => this.go(this.i + 1)),
        h('button.txt', { onclick: () => this.stop() }, '退出导览')));
    this.bars = [...this.prog.querySelectorAll('u')];
    this.e.on('interrupt', () => { if (this.app.touring) this.pause(); });
    document.addEventListener('visibilitychange', () => { if (!document.hidden && this.app.touring) this.awake(); });
  }
  start(i = 0) {
    this.app.setTouring(true); this.app.time.set(0, 1, false); clearTimeout(this.off); this.el.hidden = false; this.el.getBoundingClientRect(); flag(this.el, 'on', true); this.awake(); this.go(i);
  }
  /** 导览时别让屏幕自己熄灭（不支持就算了） */
  async awake() { try { this.lock?.release?.(); this.lock = await navigator.wakeLock?.request('screen'); if (!this.app.touring) this.lock?.release?.(); } catch { this.lock = null; } }
  stop() {
    this.token++; this.phase = 'idle'; this.playing = false; flag(this.el, 'on', false); this.off = setTimeout(() => { this.el.hidden = true; }, 400);
    this.app.setTouring(false); this.lock?.release?.(); this.lock = null;
  }
  /** 第 i 站的目标与视距；图层还没到就以地球为中心退到同样的尺度 */
  place(i) {
    const st = TOUR[i], e = this.e, f = this.app.nav.find(st.ids), t = f ?? this.app.nav.home;
    return [t, Math.max((f && st.own ? e.defaultLogD(f) : st.logD) + (e.aspect < 1 ? 0.13 : 0), e.cam.minLogD(t) + 0.02), !!f];
  }
  /** 飞往第 i 站 */
  async go(i) {
    if (i >= TOUR.length) return this.stop();
    i = Math.max(0, i); const me = ++this.token, st = TOUR[i], nav = this.app.nav, e = this.e;
    this.i = i; this.playing = true; this.phase = 'fly'; this.clock = 0; this.ui(); flag(this.cap, 'on', false); this.app.spinTo(0);
    const [t, logD, found] = this.place(i), v = nav.view(t, found ? st.view : { pitch: st.view.pitch, yaw: st.view.yaw });
    const p = nav.fly(t, { logD, ...v, duration: st.dur });
    this.capAt = reducedMotion() ? 0.1 : Math.max(0.6, (e.cam.flight?.T ?? 2) * 0.62); this.shown = false;
    const r = await p; if (me !== this.token) return;
    if (r.cancelled) { this.showCap(); this.pause(); return; }
    this.arrived();
  }
  arrived() { this.showCap(); this.phase = 'dwell'; this.dwell = 4 + TOUR[this.i].s.length * 0.165; if (this.playing) this.app.spinTo(0.022); }
  showCap() { if (this.shown) return; this.shown = true; const st = TOUR[this.i]; text(this.t, st.t); text(this.s, st.s); flag(this.cap, 'on', true); }
  pause() { if (!this.playing) return; this.playing = false; this.app.spinTo(0); this.ui(); }
  toggle() {
    if (this.playing) { this.pause(); if (this.e.cam.flight) this.e.cam.cancel(); return; }
    // 被手势带离之后，“继续”会先飞回这一站
    const c = this.e.cam, [t, logD] = this.place(this.i), away = this.phase !== 'dwell' || Math.abs(c.logD - logD) > 0.45 || Math.hypot(...c.pan) > c.d * 0.35 || c.target !== t;
    if (away) return this.go(this.i);
    this.playing = true; this.app.spinTo(0.022); this.ui();
  }
  ui() {
    text(this.count, `${this.i + 1} / ${TOUR.length}`); setIcon(this.play, this.playing ? 'pause' : 'play');
    this.play.setAttribute('aria-label', this.playing ? '暂停' : '继续'); this.bars.forEach((b, k) => { b.style.transform = `scaleX(${k < this.i ? 1 : 0})`; });
  }
  frame(dt) {
    if (!this.app.touring) return;
    if (this.phase === 'fly' && !this.shown) { this.clock += dt; if (this.clock > this.capAt) this.showCap(); }
    if (this.phase !== 'dwell' || !this.playing) return;
    this.clock2 = this.dt0 === this.token ? this.clock2 + dt : 0; this.dt0 = this.token;
    this.bars[this.i].style.transform = `scaleX(${Math.min(1, this.clock2 / this.dwell).toFixed(4)})`;
    if (this.clock2 >= this.dwell) { if (this.i === TOUR.length - 1) this.stop(); else this.go(this.i + 1); }
  }
}
