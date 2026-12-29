// 时间：太阳系尺度的日期与快慢；宇宙网尺度的“宇宙演化”播放条。
import { h, icon, iconBtn, setIcon, text, flag } from './dom.js';
import { jdNow, AU, eclToWorld } from '../core/frames.js';
import { dateOf, zAtAge } from './format.js';
import { EPOCHS, SKY_EVENTS } from './content.js';

const REAL = 1 / 86400, RATES = [[REAL, '实时', '实时'], [1, '日/秒', '每秒一天'], [30.4375, '月/秒', '每秒一个月'], [365.25, '年/秒', '每秒一年']];
const JMIN = 990575, JMAX = 2816787;      // 公元前 2000 年 – 公元 3000 年：轨道根数的有效范围

export class TimeBar {
  constructor(app) {
    this.app = app; this.e = app.engine; this.speed = 0; this.dir = 1; this.paused = false;
    const seg = (label, aria, fn) => h('button', { 'aria-label': aria, onclick: fn }, label);
    this.sky = h('section#time', { 'aria-label': '时间', hidden: true },
      h('div.when', null, this.date = h('b'), this.clock = h('span'), this.now = h('button.txt', { onclick: () => { this.e.jd = jdNow(); this.set(0, 1, false); } }, '回到现在')),
      h('div.seg', null, this.rev = seg(icon('rewind', 20), '倒退', () => this.set(this.dir > 0 && !this.speed ? 1 : this.speed, -this.dir, false)), this.hold = seg(icon('pause', 20), '暂停', () => this.set(this.speed, this.dir, !this.paused)),
        this.rate = RATES.map(([, n, a], i) => seg(n, a, () => this.set(i, i ? this.dir : 1, false)))),
      this.events = h('select.events', { 'aria-label': '历史天象书签（近似星历）', title: '历史天象书签（近似星历，不用于精密预报）', onchange: (e) => {
        const i = e.target.value; if (i !== '') this.event(SKY_EVENTS[+i]); e.target.value = '';
      } }, h('option', { value: '' }, '历史天象书签…'), ...SKY_EVENTS.map((v, i) => h('option', { value: String(i) }, v.name))));
    this.evo = h('section#evolve', { 'aria-label': '宇宙演化', hidden: true },
      this.start = h('button.act.ghost', { onclick: () => this.setEvolve(true) }, icon('play', 20), '宇宙演化：138 亿年'),
      this.panel = h('div.evo', { hidden: true },
        h('div.ehead', null, this.en = h('b'), this.ea = h('span'), iconBtn('close', '退出宇宙演化', () => this.setEvolve(false), '.x')), this.et = h('p'),
        h('div.erow', null, this.play = iconBtn('play', '播放', () => this.toggle()), this.track = h('input', { type: 'range', step: 'any', 'aria-label': '宇宙年龄', oninput: () => { this.playing = false; this.age(+this.track.value); } })), this.extra = h('div.eopt')));
    this.e.on('state', (f) => this.state(f)); this.e.on('layer', () => { this.oa = undefined; }); this.sync();
  }

  // —— 太阳系时间 ——
  event(v) {
    const t = this.e.targets.get(v?.id); if (!t) return;
    this.app.userAction(); this.e.jd = v.jd; this.set(0, 1, true);
    const view = { logD: v.logD };
    if (v.sunward != null) {
      const p = this.app.nav.pos(t), n = Math.hypot(...p), d = p.map((x) => -x / n);
      const X = eclToWorld(1, 0, 0), Y = eclToWorld(0, 1, 0), Z = eclToWorld(0, 0, 1);
      const dot = (a, b) => a.reduce((sum, x, i) => sum + x * b[i], 0);
      view.yaw = Math.atan2(dot(d, X), -dot(d, Y)) + v.sunward;
      view.pitch = Math.asin(Math.max(-1, Math.min(1, dot(d, Z))));
    }
    this.e.select(t); this.app.nav.fly(t, view);
  }
  set(speed, dir, paused) { Object.assign(this, { speed, dir, paused }); this.e.timeRate = paused ? 0 : RATES[speed][0] * dir; this.sync(); }
  sync() {
    this.rate.forEach((b, i) => b.setAttribute('aria-pressed', String(!this.paused && i === this.speed)));
    this.rev.setAttribute('aria-pressed', String(!this.paused && this.dir < 0)); this.hold.setAttribute('aria-pressed', String(this.paused));
  }
  state(f) {
    const e = this.e, c = e.cam, near = Math.hypot(...c.focus) < 200 * AU, solar = !!e.layer('solar')?.ready && f.logD < 14.1 && near;
    if (this.sky.hidden === solar) this.sky.hidden = !solar;
    if (solar) {
      if ((e.jd < JMIN && e.timeRate < 0) || (e.jd > JMAX && e.timeRate > 0)) this.set(this.speed, this.dir, true);
      const d = dateOf(e.jd); text(this.date, d.date); text(this.clock, Math.abs(e.timeRate) < 0.2 ? d.time : ''); this.now.hidden = Math.abs(e.jd - jdNow()) < 0.01 && this.speed === 0;
    }
    if (this.oa === undefined) { const o = e.options.filter((x) => x.layer === 'cosmicweb'); this.oe = o.find((x) => x.key === 'evolve'); this.oa = o.find((x) => x.key === 'age') ?? null; if (this.oa) { this.track.min = this.oa.min; this.track.max = this.oa.max; this.extras(o.filter((x) => x.needs === 'evolve' && x.type === 'toggle' && x !== this.oa)); } }
    const l = e.layer('cosmicweb'), show = !!(this.oa && this.oe && l?.ready) && (l.fade > 0.25 || (this.on && f.logD > 23.8)) && !this.app.touring;
    if (this.evo.hidden === show) { this.evo.hidden = !show; if (!show) this.playing = false; }
    if (!show && this.on && !this.app.touring && f.logD < 23.6) this.setEvolve(false);
    if (show && this.on) this.info();
  }

  // —— 宇宙演化 ——
  setEvolve(on) {
    this.on = on; this.e.setOption('cosmicweb', 'evolve', on); this.start.hidden = on; this.panel.hidden = !on; this.playing = on;
    if (on) this.age(+this.oa.min); else this.age(+this.oa.max, true); if (on) this.info();
    if (on && !this.app.touring) this.e.zoomTo(this.e.aspect < 1 ? 25.3 : 25.14, { duration: 1.8 });   // 让模拟球恰好占满画面
  }
  /** 依附于“演化”的附加开关（如“显示空间膨胀”） */
  extras(list) {
    this.extra.hidden = !list.length;
    this.extra.replaceChildren(...list.map((o) => { const b = h('button.set', { role: 'switch', 'aria-checked': String(!!o.value), onclick: () => { const v = !this.e.layer(o.layer).values[o.key]; this.e.setOption(o.layer, o.key, v); b.setAttribute('aria-checked', String(v)); } }, h('span', null, o.label), h('i.sw', { 'aria-hidden': 'true' })); return b; }));
  }
  toggle() { if (!this.playing && this.a >= this.oa.max - 0.01) this.age(+this.oa.min); this.playing = !this.playing; this.info(); }
  age(v) { this.a = v; this.e.setOption('cosmicweb', 'age', v); this.track.value = v; this.track.style.setProperty('--p', `${((v - this.oa.min) / (this.oa.max - this.oa.min)) * 100}%`); }
  info() {
    const r = this.e.layer('cosmicweb')?.evolveReady ?? 1, a = this.a, ep = EPOCHS.find((x) => a < x[0]), z = zAtAge(a);
    text(this.en, r < 1 ? '正在载入演化数据' : ep[1]); text(this.et, r < 1 ? `已完成 ${Math.round(r * 100)}%，稍候自动播放。` : ep[2]);
    text(this.ea, `宇宙年龄 ${a < 0.995 ? `${(a * 10).toFixed(1)} 亿年` : `${(a * 10).toFixed(0)} 亿年`}　红移 ${z < 0.02 ? '0' : z.toFixed(z < 10 ? 1 : 0)}`);
    setIcon(this.play, this.playing ? 'pause' : 'play'); this.play.setAttribute('aria-label', this.playing ? '暂停' : '播放'); flag(this.panel, 'wait', r < 1);
  }
  frame(dt) {
    const busy = !!(this.on && this.playing); if (this.busy !== busy) this.e.busy = this.busy = busy;       // 播放时不要进入省电隔帧
    if (!this.on || !this.playing || (this.e.layer('cosmicweb')?.evolveReady ?? 1) < 1) return;
    const { min, max } = this.oa, v = Math.min(+max, this.a + ((max - min) / 32) * dt * (0.45 + 1.1 * (this.a / max)));   // 早期放慢：变化最剧烈
    this.age(v); if (v >= max) this.playing = false;
  }
}
