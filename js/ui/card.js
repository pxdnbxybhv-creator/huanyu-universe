// 选中目标的信息卡：横屏在左侧，竖屏/窄屏是底部抽屉（可下滑关闭、上滑展开）。
import { h, iconBtn, originMark, flag, text } from './dom.js';
import { dist, duration, lightToEarth } from './format.js';

// 仅对有实际位置的天体/星系中心估算，不对星座、模拟节点、区域或动态示意标签计算。
const LIGHT_KIND = new Set(['star', 'planet', 'moon', 'dwarf', 'asteroid', 'comet', 'interstellar', 'probe', 'galaxy', 'cluster', 'nebula', 'blackhole', 'quasar', 'burst']);
export class Card {
  constructor(app) {
    this.app = app; this.e = app.engine;
    this.el = h('article#card', { hidden: true, 'aria-label': '天体介绍' },
      this.head = h('div.head', null, h('div.grip', { 'aria-hidden': 'true' }), this.title = h('h2', { tabindex: '-1' }), this.sub = h('p.en'), iconBtn('close', '关闭介绍', () => this.e.select(null), '.x')),
      this.body = h('div.body', null, this.desc = h('p.desc'), this.facts = h('dl.facts')),
      h('div.foot', null, this.origin = h('span.oslot'), this.goBtn = h('button.act', { onclick: () => this.go() }, '前往')));
    this.e.on('select', (t) => this.show(t)); this.e.on('state', () => this.t && this.sync());
    const H = this.head; H.addEventListener('pointerdown', (e) => this.down(e)); H.addEventListener('pointermove', (e) => this.move(e));
    for (const k of ['pointerup', 'pointercancel', 'lostpointercapture']) H.addEventListener(k, (e) => this.up(e));
  }
  go() { this.app.userAction(); this.app.nav.fly(this.t); }
  show(t) {
    const was = !!this.t; this.t = t; clearTimeout(this.tm);
    if (!t) { flag(this.el, 'on', false); this.tm = setTimeout(() => { this.el.hidden = true; }, 260); flag(document.body, 'card-open', false); return; }
    text(this.title, t.name ?? t.en ?? t.id); text(this.sub, [t.en, t.sub].filter((s, i, a) => s && s !== t.name && a.indexOf(s) === i).join('　'));
    text(this.desc, t.desc ?? ''); this.desc.hidden = !t.desc;
    const f = [...(t.facts ?? [])]; if (!f.some(([k]) => /距/.test(k)) && Array.isArray(t.pos)) { const d = this.app.nav.range(t); if (d > 1e9) f.unshift(['距离', dist(d)]); }
    // 优先保留有出处/专业含义的既有回溯时间或探测器单程信号时间。
    if (this.earthLightEligible() && !f.some(([k]) => /光行时间|回溯时间|光行时|信号单程/.test(k))) {
      f.unshift(['光至地球（约）', this.earthLight() ?? '—']);
    }
    this.facts.replaceChildren(...f.map(([k, v]) => h('div', null, h('dt', null, k), h('dd', null, String(v))))); this.facts.hidden = !f.length;
    this.origin.replaceChildren(originMark(t.origin) ?? ''); this.body.scrollTop = 0; this.el.style.transform = ''; flag(this.el, 'full', false);
    this.el.hidden = false; if (!was) this.el.getBoundingClientRect();
    flag(this.el, 'on', true); flag(document.body, 'card-open', true); this.sync();
  }
  earthLightEligible() {
    const t = this.t, earth = this.e.targets.get('earth');
    return !!(t && earth && t !== earth && LIGHT_KIND.has(t.kind) &&
      (t.origin === 'observed' || ['mw', 'sgra'].includes(t.id)));
  }
  earthLight() {
    const t = this.t, earth = this.e.targets.get('earth');
    if (!this.earthLightEligible() || (t.validAt && !t.validAt(this.e.jd))) return null;
    const a = this.app.nav.pos(t), b = this.app.nav.pos(earth);
    if (!a || !b) return null;
    const seconds = lightToEarth(Math.hypot(...a.map((v, i) => v - b[i])));
    return seconds !== null ? duration(seconds) : null;
  }
  sync() {
    const c = this.e.cam, there = c.target === this.t && !c.flight && Math.hypot(...c.pan) < c.d * 0.05 && Math.abs(c.logD - this.e.defaultLogD(this.t)) < 0.3;
    // “此刻距地球”之类的数值随模拟时间变化
    if (this.t.facts && performance.now() - (this.ft ?? 0) > 700 && Math.abs(this.e.timeRate) > 0.01) { this.ft = performance.now(); const m = new Map(this.t.facts); for (const d of this.facts.children) { const v = m.get(d.firstChild.textContent); if (v != null) text(d.lastChild, String(v)); } }
    if (performance.now() - (this.lt ?? -1000) > 700) {
      this.lt = performance.now();
      const row = [...this.facts.children].find((d) => d.firstChild.textContent === '光至地球（约）');
      if (row) text(row.lastChild, this.earthLight() ?? '—');
    }
    text(this.goBtn, there ? '已在这里' : c.target === this.t && c.flight ? '正在前往' : '前往'); if (this.goBtn.disabled !== there) this.goBtn.disabled = there;
  }
  drawer() { return getComputedStyle(this.el).getPropertyValue('--drawer').trim() === '1'; }
  down(e) { if (e.target.closest('button') || !this.drawer()) return; this.d = { id: e.pointerId, y: e.clientY, dy: 0, t: performance.now() }; try { this.head.setPointerCapture(e.pointerId); } catch { /* */ } this.el.style.transition = 'none'; }
  move(e) { const d = this.d; if (!d || d.id !== e.pointerId) return; d.dy = e.clientY - d.y; this.el.style.transform = `translateY(${Math.max(d.dy, -14)}px)`; }
  up() {
    const d = this.d; if (!d) return; this.d = null; this.el.style.transition = ''; this.el.style.transform = '';
    const v = d.dy / Math.max(1, performance.now() - d.t);
    if (d.dy > 70 || (v > 0.5 && d.dy > 20)) this.e.select(null);
    else if (d.dy < -24 || Math.abs(d.dy) < 5) flag(this.el, 'full', d.dy < -5 || !this.el._full);
    else if (d.dy > 24) flag(this.el, 'full', false);
  }
}
