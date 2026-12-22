// 界面入口：start(engine, loading)。各部件只通过 engine 的公开接口工作，图层缺失时照常运行。
import { h, iconBtn, flag, text, store, reducedMotion } from './dom.js';
import { Nav } from './nav.js';
import { Ruler } from './ruler.js';
import { Hud } from './hud.js';
import { Card } from './card.js';
import { Catalog } from './catalog.js';
import { Settings, sourcesPage } from './settings.js';
import { TimeBar } from './timebar.js';
import { Tour } from './tour.js';
import { Intro, hints } from './intro.js';
import { register } from './offline.js';

class App {
  constructor(engine, loading) {
    this.engine = engine; this.root = document.getElementById('ui'); this.spin = false; this.touring = false; this.spinNow = 0; this.spinGoal = 0;
    const Q = new URLSearchParams(location.search); this.skipIntro = Q.get('intro') === '0' || (Q.get('intro') !== '1' && ['logd', 'target', 'sel'].some((k) => Q.has(k))) || resuming();
    this.nav = new Nav(engine); this.hud = new Hud(this); this.ruler = new Ruler(this); this.card = new Card(this); this.time = new TimeBar(this); this.tour = new Tour(this);
    this.catalog = new Catalog(this); this.settings = new Settings(this);
    this.menu = h('nav#menu', { 'aria-label': '主菜单' }, [['导览', () => this.tour.start()], ['目录', () => this.openPanel('catalog')], ['设置', () => this.openPanel('settings')], ['隐藏', () => this.setImmersive(true), '隐藏界面']].map(([n, f, a]) => h('button', { onclick: f, 'aria-label': a }, n)));
    this.panel = h('aside#panel', { hidden: true, role: 'dialog' }, h('div.phead', null, this.pback = iconBtn('back', '返回设置', () => this.openPanel('settings')), this.ptitle = h('h2', { tabindex: '-1' }), iconBtn('close', '关闭', () => this.closePanel(), '.x')), this.pbody = h('div.pbody'));
    this.toastEl = h('div#toast', { role: 'status', hidden: true });
    this.root.append(h('div.scrim'), this.hud.ret, this.hud.hov, h('div#left', null, this.hud.placeEl, this.card.el), h('div#bottom', null, this.hud.scale, this.time.sky, this.time.evo), this.ruler.el, this.menu, this.tour.el, this.toastEl, this.panel);
    this.intro = new Intro(this, loading); if (!this.skipIntro) flag(document.body, 'intro', true); else this.intro.enter('silent');
    if (engine.selected) this.card.show(engine.selected);
    this.#wire(); this.#loop();
    // 任何一块界面出现、消失、换行都会触发 ResizeObserver；位移动画结束后再量一次
    const watch = new ResizeObserver(() => this.avoidSoon()); for (const el of [this.root, this.menu, this.ruler.el, this.hud.placeEl, this.hud.scale, this.card.el, this.time.sky, this.time.evo, this.tour.cap]) watch.observe(el);
    engine.on('select', () => this.avoidSoon());
  }

  #wire() {
    const e = this.engine, cb = e.gestures.cb, tap = cb.tap, dbl = cb.doubleTap;
    // 沉浸时轻点=恢复界面；导览中轻点=只暂停
    cb.tap = (x, y) => { if (this.immersive) return this.setImmersive(false); if (this.touring) return; tap?.(x, y); };
    cb.doubleTap = (x, y) => { if (this.touring) return; dbl?.(x, y); };
    // 触控板、鼠标与 Apple Pencil 悬停：预告将选中谁
    const cv = e.canvas; cv.addEventListener('pointermove', (p) => { this.hud.point = p.pointerType !== 'touch' && !p.buttons ? [p.clientX, p.clientY] : null; }); cv.addEventListener('pointerleave', () => { this.hud.point = null; }); cv.addEventListener('pointerdown', () => { this.hud.point = null; });
    e.on('state', () => this.nav.rescue());
    e.on('interrupt', () => { if (this.panelOpen && innerWidth < 700) return; if (this.panelOpen) this.closePanel(); this.closeHints(); });
    addEventListener('keydown', (k) => {
      if (k.key === 'Escape') { if (this.immersive) this.setImmersive(false); else if (this.hintEl) this.closeHints(); else if (this.panelOpen) this.closePanel(); else if (this.touring) this.tour.stop(); else e.select(null); }
      else if (k.key === ' ' && this.touring && k.target === document.body) { k.preventDefault(); this.tour.toggle(); }
      else if (k.key === '/' && !/INPUT/.test(document.activeElement?.tagName) && !this.touring) { k.preventDefault(); this.openPanel('catalog'); this.catalog.input.focus(); }
    });
  }
  #loop() {
    let last = 0;
    const f = (now) => {
      requestAnimationFrame(f); const dt = Math.min(0.1, last ? (now - last) / 1000 : 0.016); last = now;
      if (this.spinNow !== this.spinGoal) { const k = 1 - Math.exp(-dt * 1.4); this.spinNow += (this.spinGoal - this.spinNow) * k; if (Math.abs(this.spinNow - this.spinGoal) < 2e-4) this.spinNow = this.spinGoal; this.engine.cam.autoRotate = this.spinNow; }
      this.tour.frame(dt); this.time.frame(dt); this.ruler.frame(dt); this.hud.frame();
    };
    requestAnimationFrame(f);
  }

  avoidSoon() { this.avoidRaf ??= requestAnimationFrame(() => { this.avoidRaf = null; this.avoid(); }); clearTimeout(this.avoidT); this.avoidT = setTimeout(() => this.avoid(), 380); }
  /** 告诉标签系统哪些屏幕区域被界面占用（[左,上,右,下]，CSS 像素）；只在布局变化时测量，不在每帧 */
  avoid() {
    const els = this.immersive ? [] : this.touring ? [this.ruler.el, this.tour.cap] : [this.menu, this.ruler.el, this.hud.placeEl, this.hud.scale, this.card.el, this.time.sky, this.time.evo];
    this.engine.labels.avoid = els.filter((e) => !e.hidden).map((e) => e.getBoundingClientRect()).filter((r) => r.width && r.height).map((r) => [r.left - 6, r.top - 4, r.right + 6, r.bottom + 4]);
  }

  /** 由界面发起的导航：等同手势，会打断导览 */
  userAction() { this.engine.emit('interrupt'); }
  visit(t) { this.closePanel(); if (this.immersive) this.setImmersive(false); this.userAction(); this.engine.select(t); this.nav.fly(t); }
  spinTo(v) { this.spinGoal = reducedMotion() ? 0 : v; }
  setSpin(v) { this.spin = v; this.spinTo(v ? 0.03 : 0); }
  setTouring(on) { this.touring = on; flag(document.body, 'touring', on); this.engine.labels.max = on ? 9 : 30; this.avoidSoon(); if (on) { this.closePanel(); this.closeHints(); this.engine.select(null); if (this.time.on) this.time.setEvolve(false); } else this.spinTo(this.spin ? 0.03 : 0); }

  openPanel(name) {
    const V = { catalog: ['目录', this.catalog], settings: ['设置', this.settings], sources: ['数据来源与说明', { el: this.src ??= sourcesPage() }] }[name]; if (!V) return;
    this.catalog.open = this.settings.open = false; clearTimeout(this.ptm); this.panelOpen = name; text(this.ptitle, V[0]); this.panel.setAttribute('aria-label', V[0]); this.pback.hidden = name !== 'sources';
    this.pbody.replaceChildren(V[1].el); this.pbody.scrollTop = 0; V[1].shown?.(); this.panel.hidden = false; this.panel.getBoundingClientRect(); flag(this.panel, 'on', true); flag(document.body, 'panel-open', true); this.ptitle.focus({ preventScroll: true });
  }
  closePanel() { if (!this.panelOpen) return; this.panelOpen = null; this.catalog.open = this.settings.open = false; document.activeElement?.blur?.(); flag(this.panel, 'on', false); flag(document.body, 'panel-open', false); this.ptm = setTimeout(() => { this.panel.hidden = true; }, 280); }

  setImmersive(on) {
    this.closePanel(); this.immersive = on; flag(document.body, 'immersive', on); this.avoidSoon();
    if (on) { this.engine.select(null); this.toast('轻点屏幕，界面就会回来', 2600); } else this.hideToast();
  }
  showHints() { this.closeHints(); this.hintEl = hints(() => this.closeHints()); this.root.append(this.hintEl); this.hintEl.getBoundingClientRect(); this.hintEl.classList.add('on'); store.set('hints', '1'); }
  closeHints() { const el = this.hintEl; if (!el) return; this.hintEl = null; el.classList.remove('on'); setTimeout(() => el.remove(), 350); }

  toast(msg, ms = 4000, action) {
    clearTimeout(this.tt); this.toastEl.replaceChildren(h('span', null, msg), action ? h('button.txt', { onclick: () => { this.hideToast(); action[1](); } }, action[0]) : ''); this.toastEl.hidden = false; this.toastEl.getBoundingClientRect(); flag(this.toastEl, 'on', true);
    this.tt = setTimeout(() => this.hideToast(), ms);
  }
  hideToast() { clearTimeout(this.tt); flag(this.toastEl, 'on', false); this.tt = setTimeout(() => { this.toastEl.hidden = true; }, 300); }
  /** 尺度尺拖到了当前目标的最近视距 */
  blocked() { const t = this.engine.cam.target; if (t && t !== this.nav.home) this.toast(`已经贴近${t.name}，不能再近了`, 5000, ['飞回地球', () => this.nav.goHome()]); }
}

/** 图形上下文被系统回收后 main.js 会重新载入并恢复视角：这时不要再放一遍开场 */
function resuming() { try { const v = JSON.parse(sessionStorage.getItem('huanyu.resume') ?? 'null'); return !!v && Date.now() - v.at < 60000; } catch { return false; } }

export function start(engine, loading) {
  const app = (window.__ui = new App(engine, loading));
  register(loading, () => app.toast('有新版本', 12000, ['更新', () => location.reload()])); return app;
}
