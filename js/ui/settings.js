// 设置面板：图层选项自动生成 + 画质 / 标签 / 自转 / 沉浸 / 全屏 + 数据说明。
import { h, icon, originMark, store } from './dom.js';
import { SOURCES, LAYER_NAME } from './content.js';
import { Offline } from './offline.js';

const inBar = (o) => o.layer === 'cosmicweb' && (o.key === 'evolve' || o.key === 'age' || o.needs === 'evolve');      // 由“宇宙演化”播放条控制

function toggle(label, get, set, hint) {
  const b = h('button.set', { role: 'switch', onclick: () => { set(!get()); upd(); } }, h('span', null, label, hint ? h('small', null, hint) : null), h('i.sw', { 'aria-hidden': 'true' }));
  const upd = () => b.setAttribute('aria-checked', String(!!get())); upd(); b.upd = upd; return b;
}
function range(o, set) {
  const f = (v) => (o.step >= 1 ? String(Math.round(v)) : (+v).toFixed(o.step && o.step < 0.1 ? 2 : 1)) + (o.unit ? ` ${o.unit}` : ''), out = h('output', null, f(o.value));
  const i = h('input', { type: 'range', min: String(o.min ?? 0), max: String(o.max ?? 1), step: String(o.step ?? 'any'), 'aria-label': o.label, oninput: () => { set(+i.value); fill(); } });
  const fill = () => { out.textContent = f(i.value); i.style.setProperty('--p', `${((i.value - i.min) / (i.max - i.min)) * 100}%`); };
  i.value = o.value; fill(); return h('label.rng', null, h('span', null, o.label, o.hint ? h('small', null, o.hint) : null), out, i);
}
const group = (name, ...kids) => h('section.grp', null, h('h3', null, name), kids);
const link = (label, fn) => h('button.set.go', { onclick: fn }, h('span', null, label), icon('chevron', 18));

export class Settings {
  constructor(app) {
    this.app = app; this.e = app.engine; this.el = h('div.settings'); this.off = new Offline();
    this.e.on('layer', () => { if (this.open) this.render(); });
    const q = store.get('quality'); if (q === 'high' || q === 'low') this.e.setQuality(q);
    if (store.get('labels') === '0') this.e.labels.enabled = false;
  }
  shown() { this.open = true; this.render(); this.off.refresh(); }
  quality() {
    const Q = [['auto', '自动'], ['high', '高'], ['low', '省电']];
    const el = h('div.seg', { role: 'radiogroup', 'aria-label': '画质' }, Q.map(([k, n]) => h('button', { role: 'radio', 'aria-checked': String(this.e.quality.mode === k), onclick: () => { this.e.setQuality(k); store.set('quality', k); [...el.children].forEach((b, i) => b.setAttribute('aria-checked', String(Q[i][0] === k))); } }, n)));
    return h('div.set.flat', null, h('span', null, '画质', h('small', null, '自动会按流畅程度调节清晰度')), el);
  }
  render() {
    const e = this.e, app = this.app, by = new Map(), top = this.el.parentElement?.scrollTop ?? 0;
    for (const o of e.options) if (!inBar(o) && (!o.needs || e.layer(o.layer)?.values[o.needs])) (by.get(o.layer) ?? by.set(o.layer, []).get(o.layer)).push(o);
    const fs = document.documentElement, alone = navigator.standalone || matchMedia('(display-mode: standalone),(display-mode: fullscreen)').matches;
    // iPad 网页全屏会与下滑手势冲突，左上角还有系统按钮：改为建议添加到主屏幕
    const ios = navigator.maxTouchPoints > 1 && /iPad|iPhone|Macintosh/.test(navigator.userAgent), canFs = !!(document.fullscreenEnabled || document.webkitFullscreenEnabled) && !alone && !ios;
    this.el.replaceChildren(
      group('画面', this.quality(),
        toggle('天体名称', () => e.labels.enabled, (v) => { e.labels.enabled = v; store.set('labels', v ? '1' : '0'); }),
        toggle('缓慢自转', () => app.spin, (v) => app.setSpin(v)),
        canFs ? toggle('全屏', () => !!(document.fullscreenElement || document.webkitFullscreenElement), (v) => { try { const r = v ? (fs.requestFullscreen ?? fs.webkitRequestFullscreen).call(fs) : (document.exitFullscreen ?? document.webkitExitFullscreen).call(document); r?.catch?.(() => {}); } catch { /* 不支持就算了 */ } }) : null,
        ios && !alone ? h('div.set.flat', null, h('span', null, '想要全屏观看', h('small', null, '点 Safari 的分享按钮，选“添加到主屏幕”，再从主屏幕打开'))) : null,
        link('隐藏界面，只看宇宙', () => app.setImmersive(true))),
      ...['solar', 'stars', 'milkyway', 'localgroup', 'galaxies', 'cosmicweb', 'horizon', ...by.keys()].filter((l, i, a) => by.has(l) && a.indexOf(l) === i).map((l) =>
        group(LAYER_NAME[l] ?? l, by.get(l).map((o) => (o.type === 'range' ? range(o, (v) => e.setOption(l, o.key, v)) : toggle(o.label, () => e.layer(l)?.values[o.key], (v) => { e.setOption(l, o.key, v); if (by.get(l).some((x) => x.needs === o.key) || e.options.some((x) => x.layer === l && x.needs === o.key)) this.render(); }, o.hint))))),
      group('关于', this.off.el, link('数据来源与说明', () => app.openPanel('sources')), link('操作手势', () => { app.closePanel(); app.showHints(true); })),
    );
    if (this.el.parentElement) this.el.parentElement.scrollTop = top;
  }
}

export function sourcesPage() {
  const S = SOURCES;
  return h('div.sources', null, h('p.lead', null, S.lead), S.origins.map(([o, s]) => h('div.or', null, originMark(o), h('p', null, s))),
    h('h3', null, '数据从哪里来'), h('dl', null, S.list.map(([k, v]) => h('div', null, h('dt', null, k), h('dd', null, v)))),
    h('h3', null, '看的时候请记得'), S.notes.map((n) => h('p.n', null, n)),
    h('h3', null, '版权'), h('p.n', null, S.rights),
    h('p.n.links', null, [['LICENSE', '完整许可'], ['vendor/three.LICENSE', 'three.js MIT'], ['docs/SOURCES.solar.md', '太阳系出处'], ['docs/SOURCES.milkyway.md', '银河系出处'], ['docs/SOURCES.galaxies.md', '星系出处'], ['docs/SOURCES.cosmicweb.md', '宇宙网出处']].map(([p, label]) => h('a', { href: new URL('../../' + p, import.meta.url).href, target: '_blank', rel: 'noopener' }, label))));
}
