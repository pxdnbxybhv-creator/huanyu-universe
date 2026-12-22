// 界面小工具：建节点、细线图标、安全的本地存储。
const SVGNS = 'http://www.w3.org/2000/svg';

/** h('button.cls#id', {onclick, 'aria-label':…}, ...children) */
export function h(spec, props, ...kids) {
  const [, tag, rest] = spec.match(/^([a-z0-9]*)(.*)$/i), el = document.createElement(tag || 'div');
  for (const m of rest.matchAll(/([.#])([\w-]+)/g)) if (m[1] === '#') el.id = m[2]; else el.classList.add(m[2]);
  if (el.tagName === 'BUTTON') el.type = 'button';
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'html') el.innerHTML = v;
    else if (k in el && typeof v !== 'string') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...kids.flat(9).filter((k) => k != null && k !== false));
  return el;
}
export function svg(tag, attrs, ...kids) {
  const el = document.createElementNS(SVGNS, tag);
  for (const [k, v] of Object.entries(attrs ?? {})) el.setAttribute(k, v);
  el.append(...kids); return el;
}
/** 只有内容真的变了才碰 DOM */
export function text(el, s) { if (el._t !== s) { el._t = s; el.textContent = s; } }
export function flag(el, cls, on) { on = !!on; if (el['_' + cls] !== on) { el['_' + cls] = on; el.classList.toggle(cls, on); } }

const P = {
  close: 'M5.5 5.5l13 13M18.5 5.5l-13 13',
  back: 'M14.5 5L7.5 12l7 7',
  chevron: 'M9.5 5l7 7-7 7',
  search: 'M10.5 4.5a6 6 0 1 0 0 12 6 6 0 0 0 0-12zM15 15l5 5',
  play: 'M8 5.2v13.6L19 12z',
  pause: 'M9 5.5v13M15 5.5v13',
  prev: 'M17.5 5.5L9 12l8.5 6.5zM6.5 5.5v13',
  next: 'M6.5 5.5L15 12l-8.5 6.5zM17.5 5.5v13',
  rewind: 'M11.5 6.5L4.5 12l7 5.5zM19.5 6.5l-7 5.5 7 5.5z',
  // 手势图示：触点为圆，轨迹为线
  g1: 'M12 9.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5M3 12c0-3 4-5.2 9-5.2S21 9 21 12M21 12l-2.4-1.3M21 12l1-2.6M3 12l2.4-1.3M3 12L2 9.4',
  g2: 'M8.6 13.2a2.2 2.2 0 1 0 0 4.4 2.2 2.2 0 0 0 0-4.4M15.4 6.4a2.2 2.2 0 1 0 0 4.4 2.2 2.2 0 0 0 0-4.4M5.6 18.4L2.8 21.2M2.8 18.6v2.6h2.6M18.4 5.6l2.8-2.8M18.6 2.8h2.6v2.6',
  g3: 'M8.5 6.4a2.2 2.2 0 1 0 0 4.4 2.2 2.2 0 0 0 0-4.4M15.5 6.4a2.2 2.2 0 1 0 0 4.4 2.2 2.2 0 0 0 0-4.4M4 17h16M4 17l2.4-2M4 17l2.4 2M20 17l-2.4-2M20 17l-2.4 2',
  g4: 'M12 9.6a2.4 2.4 0 1 0 0 4.8 2.4 2.4 0 0 0 0-4.8M12 5a7 7 0 1 0 0 14 7 7 0 0 0 0-14',
  g5: 'M12 10.2a1.8 1.8 0 1 0 0 3.6 1.8 1.8 0 0 0 0-3.6M12 7a5 5 0 1 0 0 10 5 5 0 0 0 0-10M12 3.4a8.6 8.6 0 1 0 0 17.2 8.6 8.6 0 0 0 0-17.2',
  ruler: 'M16 3v18M16 4h-5M16 8h-3M16 12h-5M16 16h-3M16 20h-5M8.5 12L4 9.4v5.2z',
};
export function icon(name, size = 24) {
  const s = svg('svg', { viewBox: '0 0 24 24', width: size, height: size, 'aria-hidden': 'true', class: 'ic' });
  s.append(svg('path', { d: P[name] })); return s;
}
export const setIcon = (btn, name) => { if (btn._i !== name) { btn._i = name; btn.querySelector('svg.ic')?.replaceWith(icon(name)); } };
export const iconBtn = (name, label, onclick, cls = '') => h('button.ib' + cls, { 'aria-label': label, title: label, onclick }, icon(name));

/** 数据性质的小记号：实心=观测，虚线=模拟，半圆=示意 */
export const ORIGIN = { observed: '真实观测', simulated: '数值模拟', artistic: '艺术示意' };
export function originMark(o) {
  if (!ORIGIN[o]) return null;
  const s = svg('svg', { viewBox: '0 0 12 12', width: 11, height: 11, 'aria-hidden': 'true' });
  s.append(svg('circle', { cx: 6, cy: 6, r: 4.4, fill: o === 'observed' ? 'currentColor' : 'none', stroke: 'currentColor', 'stroke-width': 1.1, ...(o === 'simulated' ? { 'stroke-dasharray': '1.7 1.75' } : {}) }));
  if (o === 'artistic') s.append(svg('path', { d: 'M6 1.6a4.4 4.4 0 0 1 0 8.8z', fill: 'currentColor' }));
  return h('span.origin', { 'data-o': o }, s, ORIGIN[o]);
}

// 本地存储可能被沙盒或无痕模式禁用
export const store = {
  get(k) { try { return localStorage.getItem('huanyu.' + k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem('huanyu.' + k, v); } catch { /* 静默 */ } },
};
const rm = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)');
export const reducedMotion = () => !!rm?.matches;
