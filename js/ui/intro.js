// 开场：黑场标题 + 真实加载进度（同一把对数尺），首屏图层就绪即可进入。
import { h, text, flag, store, icon } from './dom.js';
import { LAYER_NAME, HINTS } from './content.js';
import { mb } from './format.js';

const FIRST = ['solar', 'stars'];

export class Intro {
  constructor(app, loading) {
    this.app = app; this.e = app.engine; this.failed = new Set(); this.done = false; this.t0 = performance.now(); this.lastGot = this.t0;
    this.el = document.getElementById('intro') ?? h('div#intro'); this.el.replaceChildren();
    const ticks = Array.from({ length: 21 }, (_, i) => h('i' + (i % 5 ? '' : '.m')));
    this.ticks = ticks;
    this.el.append(h('div.box', null, h('h1', { 'aria-label': '寰宇' }, h('span', null, '寰'), h('span', null, '宇')), h('p.tag', null, '从地球，到可观测宇宙的边缘'),
      h('div.gauge', { 'aria-hidden': 'true' }, h('div.tk', null, ticks), h('span', null, '10', h('sup', null, '7'), ' 米'), h('span', null, '10', h('sup', null, '27'), ' 米')),
      this.msg = h('p.msg', { role: 'status' }, '正在载入'),
      this.acts = h('div.acts', null, h('button.act', { onclick: () => this.enter('tour') }, '开始导览'), h('button.act.ghost', { onclick: () => this.enter('free') }, '自由探索')),
      h('p.credit', null, '完全免费 · 作者：落鸿 · 保留所有权利')));
    this.fail = h('div.fail', { hidden: true, role: 'alert' }, this.failText = h('span'), h('button.txt', { onclick: () => this.retry() }, '重试')); app.root.append(this.fail);
    this.e.gestures.enabled = false; for (const b of this.acts.children) b.disabled = true;
    const only = new URLSearchParams(location.search).get('only'); this.names = only ? only.split(',').filter(Boolean) : Object.keys(LAYER_NAME);
    this.e.on('progress', (p) => { this.p = p; if (p.got !== this.got) { this.got = p.got; this.lastGot = performance.now(); } this.update(); }); this.e.on('layer', () => this.update());
    this.p = this.e.loader.progress(); loading.then(() => { this.done = true; this.update(); });
    this.timer = setInterval(() => this.update(), 600); this.update();
  }
  ready(n) { return !!this.e.layer(n)?.ready; }
  update() {
    // main.js 把失败的图层记在 window.__errors（“图层名: 错误”）
    for (const s of window.__errors ?? []) { const n = s.split(':')[0]; if (this.names.includes(n) && !this.ready(n) && !this.retrying?.has(n)) this.failed.add(n); }
    for (const n of [...this.failed]) if (this.ready(n)) this.failed.delete(n);
    const left = this.names.filter((n) => !this.ready(n) && !this.failed.has(n)), need = this.names.filter((n) => FIRST.includes(n)), wait = need.filter((n) => left.includes(n));
    const p = this.p, stalled = performance.now() - this.lastGot > 20000, slow = performance.now() - this.t0 > 25000;
    if (!this.entered) {
      const r = this.done ? 1 : Math.min(0.98, (p.ratio * 0.75) + 0.25 * (1 - left.length / this.names.length)); this.r = Math.max(this.r ?? 0, r);
      this.ticks.forEach((t, i) => flag(t, 'on', i <= this.r * 20 + 0.001));
      if ((!wait.length || this.done || slow) && !this.can) { this.can = true; for (const b of this.acts.children) b.disabled = false; flag(this.el, 'ready', true); this.stage(); }
      text(this.msg, wait.length && !this.can ? `正在载入${wait.map((n) => LAYER_NAME[n]).join('与')}${p.got ? `　${mb(p.got)} MB` : ''}` : left.length ? `可以出发了，${left.map((n) => LAYER_NAME[n] ?? n).join('、')}会在途中继续载入` : this.failed.size ? '部分内容没有载入成功，可以先进去看看' : '全部就绪');
    } else this.app.hud.loading(left, p.ratio);
    const bad = [...this.failed];
    this.fail.hidden = !(bad.length || (stalled && left.length && !this.done));
    text(this.failText, bad.length ? `${bad.map((n) => LAYER_NAME[n] ?? n).join('、')}没有载入成功` : '网络似乎停住了');
    if (this.done && !bad.length && !left.length && this.entered) { clearInterval(this.timer); this.fail.hidden = true; this.app.hud.loading([], 1); }
  }
  async retry() {
    if (!this.failed.size) return location.reload();
    const list = [...this.failed]; this.failed.clear(); this.retrying ??= new Set(); list.forEach((n) => this.retrying.add(n)); this.lastGot = performance.now(); this.update();
    await Promise.all(list.map(async (n) => {
      const i = this.e.layers.findIndex((l) => l.id === n && !l.ready); if (i >= 0) this.e.layers.splice(i, 1);
      try { const m = await import(`../layers/${n}.js?r=${Date.now()}`); await this.e.addLayer(new m.default()); } catch (e) { console.warn('重试失败', n, e); this.failed.add(n); }
    }));
    this.update();
  }
  /** 开场构图：地球的弧线从画面下缘升起 */
  stage() {
    const e = this.e, c = e.cam, t = e.targets.get('earth'); if (!t || this.app.skipIntro) return;
    c.target = t; c.logD = Math.max(7.25, c.minLogD(t)); c.yaw = (t.approach?.(e.jd) ?? this.app.nav.view(t, { sun: 0.85 })).yaw ?? c.yaw; c.pitch = 0; c.pan = [0, 0, 0]; c.update(0, e.jd);
    c.panBy(0, (e.aspect < 1 ? 1.12 : 1.26) * Math.tan((e.fov * Math.PI) / 360)); this.app.spinTo(0.012);
  }
  enter(mode) {
    if (this.entered) return; this.entered = true; this.e.gestures.enabled = true; const app = this.app;
    flag(this.el, 'out', true); flag(document.body, 'intro', false); setTimeout(() => this.el.remove(), 1100); this.update();
    app.spinTo(app.spin ? 0.03 : 0);
    if (mode === 'tour') app.tour.start(); else if (mode === 'free') { this.e.cam.target ??= app.nav.home; app.nav.goHome(); if (!store.get('hints')) setTimeout(() => app.showHints(), 900); }
  }
}

export function hints(onclose) {
  const el = h('div#hints', { role: 'dialog', 'aria-label': '操作手势' }, h('div.box', null, HINTS.map(([i, a, b]) => h('div.hint', null, icon(i, 40), h('b', null, a), h('span', null, b))), h('button.act', { onclick: onclose }, '知道了')));
  el.addEventListener('pointerup', (e) => { if (e.target === el) onclose(); }); return el;
}
