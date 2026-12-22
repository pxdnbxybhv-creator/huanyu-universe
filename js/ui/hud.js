// 左上：身在何处；左下：比例尺、视距、光横穿画面的时间；以及选中目标的准星。
import { h, svg, text, flag } from './dom.js';
import { PLACES, LAYER_NAME } from './content.js';
import { dist, duration, scaleBar, lightCrossing } from './format.js';
import { distance } from './nav.js';

export class Hud {
  constructor(app) {
    this.app = app; this.e = app.engine; this.place = { name: '', line: '' };
    this.placeEl = h('header#place', null, this.nm = h('h1'), this.ln = h('p'), this.load = h('p.load', { hidden: true }), this.live = h('div.sr', { 'aria-live': 'polite' }));
    this.scale = h('section#scale', { 'aria-label': '比例尺' },
      h('div.bar', { 'aria-hidden': 'true' }, this.b0 = h('i.b0'), this.b1 = h('i.b1'), this.b2 = h('i.b2')), this.bl = h('div.bl'),
      h('dl', null, h('dt', null, '视距'), this.vd = h('dd'), h('dt', null, '光横穿画面'), this.vl = h('dd')));
    const ring = (cross) => { const s = svg('svg', { viewBox: '-30 -30 60 60', width: 60, height: 60 }); s.append(svg('circle', { r: cross ? 20 : 15 })); if (cross) s.append(svg('path', { d: 'M0-20v-6M0 20v6M-20 0h-6M20 0h6' })); return s; };
    this.ret = h('div#reticle', { 'aria-hidden': 'true' }, ring(true)); this.hov = h('div#hover', { 'aria-hidden': 'true' }, ring(false), this.hovN = h('span'));
    this.e.on('state', (f) => this.state(f));
  }
  /** 根据视距与焦点判断“现在在哪儿” */
  where(f) {
    const c = this.e.cam, p = PLACES.find((q) => f.logD < q.to), t = c.target, d = c.d;
    const base = f.logD < 10.2 ? this.app.nav.pos(this.app.nav.home) : [0, 0, 0];
    const away = distance(c.focus, base) > 1.2 * d;                // 家园已不在画面里
    if (!away) return p;
    return { name: t?.name && !c.flight ? t.name : c.flight ? '途中' : '深空', line: p.far };
  }
  state(f) {
    const p = this.place = this.where(f), c = this.e.cam;
    if (p.name !== this.shown) {
      this.shown = p.name; text(this.nm, p.name); text(this.ln, p.line);
      clearTimeout(this.lv); this.lv = setTimeout(() => text(this.live, `当前尺度：${this.place.name}`), 1400);   // 稳定下来再播报
    } else text(this.ln, p.line);
    const mpp = c.d / this.e.focal, s = scaleBar(mpp, Math.min(168, this.e.w * 0.3));
    text(this.bl, s.label); text(this.vd, dist(c.d));
    const lt = lightCrossing(mpp * this.e.w); text(this.vl, lt === Infinity ? '永远不能：空间膨胀得更快' : `需要 ${duration(lt)}`);
  }
  frame() {
    const e = this.e, mpp = e.cam.d / e.focal;
    if (mpp !== this.mpp) {
      this.mpp = mpp; const px = scaleBar(mpp, Math.min(168, e.w * 0.3)).px;
      this.b0.style.transform = `scaleX(${(px / 100).toFixed(4)})`; this.b2.style.transform = `translateX(${(px - 1).toFixed(1)}px)`; this.b1.style.transform = `translateX(${(px / 2).toFixed(1)}px)`;
    }
    const t = e.selected, p = t && !this.app.touring && e.project(e.cam.targetPos(t, e.jd)); let on = false;
    if (p && p.x > -40 && p.y > -40 && p.x < e.w + 40 && p.y < e.h + 40) {
      const r = ((t.radius || 0) / p.z) * e.focal, R = Math.max(15, r + 8); on = r < 22;             // 目标已经很大时不再需要准星
      if (on) this.ret.style.transform = `translate3d(${p.x.toFixed(1)}px,${p.y.toFixed(1)}px,0) scale(${(R / 20).toFixed(3)})`;
    }
    flag(this.ret, 'on', on); this.hover();
  }
  hover() {
    const e = this.e, now = performance.now(), pt = this.app.touring || this.app.immersive || e.cam.flight ? null : this.point;
    if (!pt) this.ht = null; else if (pt !== this.lp && now - (this.hn ?? 0) > 110) { this.lp = pt; this.hn = now; this.ht = e.pick(...pt); }
    const t = this.ht && this.ht !== e.selected ? this.ht : null, p = t && e.project(e.cam.targetPos(t, e.jd)), on = !!p && ((t.radius || 0) / p.z) * e.focal < 60;
    if (on) { this.hov.style.transform = `translate3d(${p.x.toFixed(1)}px,${p.y.toFixed(1)}px,0)`; text(this.hovN, e.labels.shown?.has(t.id) ? '' : t.name ?? t.en ?? ''); }
    flag(this.hov, 'on', on); flag(e.canvas, 'hit', !!this.ht);
  }
  /** 后台加载进度 */
  loading(names, ratio) {
    if (!names.length) { this.load.hidden = true; return; }
    this.load.hidden = false; text(this.load, `正在载入${names.map((n) => LAYER_NAME[n] ?? n).join('、')}${ratio < 0.995 ? ` ${Math.round(ratio * 100)}%` : ''}`);
  }
}
