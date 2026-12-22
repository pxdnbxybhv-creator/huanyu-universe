// 目录与搜索。
import { h, icon, text } from './dom.js';
import { dist } from './format.js';

export const CATS = ['太阳系', '恒星', '星座', '星云星团', '星系', '星系团与超团', '宇宙学'];
/** 目标归类：先看 kind，再看所在图层 */
export function category(t) {
  const k = `${t.kind ?? ''}`.toLowerCase(), l = t.layer;
  if (/burst|cmb|cosmo|horizon|universe|quasar|qso|epoch|surface|shell/.test(k) || (l === 'horizon' && !/galaxy/.test(k))) return 6;
  if (/super|void|wall|filament|web|attractor|galaxy-?cluster|galaxy-?group|^group|structure|great/.test(k)) return 5;
  if (/constellation/.test(k)) return 2;
  if (l === 'solar' || /planet|moon|dwarf-?planet|asteroid|comet|spacecraft|probe|^sun|belt|oort/.test(k)) return l === 'stars' ? 1 : 0;
  if (/nebula|globular|open-?cluster|star-?cluster|remnant|snr|cloud/.test(k) && !/galaxy|satellite/.test(k)) return 3;
  if (/cluster/.test(k)) return l === 'stars' || l === 'milkyway' ? 3 : 5;
  if (/galaxy|dwarf|satellite|spiral|elliptical|irregular/.test(k)) return 4;
  if (/star|pulsar|exoplanet|system/.test(k)) return 1;
  if (/black-?hole|core|bulge|arm|halo|disk/.test(k)) return 4;
  return { solar: 0, stars: 1, milkyway: 4, localgroup: 4, galaxies: 5, cosmicweb: 5, horizon: 6 }[l] ?? 4;
}

const tier = (t) => Math.round((t.priority ?? 0) / 20);

export class Catalog {
  constructor(app) {
    this.app = app; this.e = app.engine; this.cat = 0;
    this.input = h('input', { type: 'search', placeholder: '名称、英文名或编号', 'aria-label': '搜索天体', autocomplete: 'off', autocorrect: 'off', spellcheck: 'false', enterkeyhint: 'search',
      oninput: () => this.render(), onblur: () => scrollTo(0, 0), onkeydown: (e) => { if (e.key === 'Enter') { const b = this.list.querySelector('button'); if (b && this.input.value.trim()) b.click(); else this.input.blur(); } } });
    this.tabs = h('div.tabs', { role: 'tablist', 'aria-label': '类别' }, CATS.map((c, i) => h('button', { role: 'tab', onclick: () => { this.cat = i; this.input.value = ''; this.render(); this.list.scrollTop = 0; } }, c)));
    this.list = h('div.list', { role: 'list' });
    this.el = h('div.catalog', null, h('label.search', null, icon('search', 20), this.input), this.tabs, this.list);
    this.e.on('layer', () => { if (this.open) this.render(); });
  }
  shown() { this.open = true; if (this.input.value) this.input.value = ''; this.render(); }
  row(t) {
    const d = this.app.nav.range(t), far = t.kind === 'constellation' || t.id === 'sun' || t.layer === 'solar' && /moon/.test(t.kind ?? '') ? '' : d > 1e9 ? dist(d) : '';
    return h('button.row', { role: 'listitem', onclick: () => { this.input.blur(); this.app.visit(t); } }, h('span.n', null, h('b', null, t.name ?? t.en), h('i', null, t.en && t.en !== t.name ? t.en : t.sub ?? '')), h('span.d', null, far));
  }
  render() {
    const q = this.input.value.trim(), by = CATS.map(() => []);
    for (const t of this.e.targets.values()) by[category(t)].push(t);
    if (!by[this.cat].length) { const i = by.findIndex((a) => a.length); if (i >= 0 && !q) this.cat = i; }
    [...this.tabs.children].forEach((b, i) => { b.setAttribute('aria-selected', String(!q && i === this.cat)); b.hidden = !by[i].length; });
    let items;
    if (q) items = this.e.search(q, 60);
    else {
      const d = new Map(by[this.cat].map((t) => [t, this.app.nav.range(t)]));
      items = by[this.cat].sort(this.cat === 0 ? (a, b) => (b.priority ?? 0) - (a.priority ?? 0) || d.get(a) - d.get(b) : (a, b) => tier(b) - tier(a) || d.get(a) - d.get(b)).slice(0, 400);
    }
    const note = q ? (items.length ? '' : `没有找到“${q}”。试试中文名、英文名，或 M31、NGC 224 这样的编号。`) : items.length ? '' : '目录还在载入，请稍等片刻。';
    this.list.replaceChildren(...items.map((t) => this.row(t)), ...(note ? [h('p.note', null, note)] : []));
  }
}
