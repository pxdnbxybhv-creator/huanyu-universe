// 屏幕标签：按优先级贪心避让的 DOM 标签池。
const POOL = 44;
// 估算文字宽度：汉字等宽，拉丁字母约 0.58 字宽
const textW = (s, px) => { let n = 0; for (const ch of s) n += ch.charCodeAt(0) > 0x2e80 ? 1 : 0.58; return n * px; };
export class Labels {
  constructor(root) {
    this.root = root; this.max = 30; this.enabled = true; this.shown = new Map(); this.free = []; this.next = 0; this.cands = [];
    this.avoid = [];                                        // 界面占用的矩形 [左,上,右,下]，标签会绕开
    for (let i = 0; i < POOL; i++) {
      const el = document.createElement('div'); el.className = 'lbl'; el.innerHTML = '<i></i><b></b><span></span>';
      root.appendChild(el); this.free.push(el);
    }
  }
  /** cands: [{t, x, y, px}]，x/y 为 CSS 像素，px 为目标的屏幕半径 */
  update(cands, now, selected) {
    this.cands = cands;
    const by = new Map(cands.map((c) => [c.t.id, c]));
    if (now >= this.next) {
      this.next = now + 130;
      const keep = new Set(), boxes = [...this.avoid];
      if (this.enabled) {
        const sorted = [...cands].sort((a, b) => this.score(b, selected) - this.score(a, selected));
        for (const c of sorted) {
          if (keep.size >= this.max) break;
          const w = textW(c.t.name, 13.5) + (c.t.sub ? textW(c.t.sub, 11.5) + 6 : 0) + 20, h = 20, off = Math.min(c.px, 160);
          const b = [c.x + off * 0.7 - 6, c.y - off * 0.7 - h / 2 - 4, c.x + off * 0.7 + w, c.y - off * 0.7 + h / 2 + 4];
          if (boxes.some((o) => b[0] < o[2] && b[2] > o[0] && b[1] < o[3] && b[3] > o[1])) continue;
          boxes.push(b); keep.add(c.t.id);
        }
      }
      for (const [id, el] of this.shown) if (!keep.has(id)) { el.classList.remove('on', 'sel'); this.shown.delete(id); this.free.push(el); }
      for (const id of keep) {
        if (this.shown.has(id)) continue;
        const el = this.free.shift(); if (!el) break;
        const t = by.get(id).t; el.children[1].textContent = t.name; el.children[2].textContent = t.sub ?? '';
        el.dataset.kind = t.kind ?? ''; el.classList.add('on'); this.shown.set(id, el);
      }
    }
    for (const [id, el] of this.shown) {
      const c = by.get(id); if (!c) { el.classList.remove('on'); continue; }
      const off = Math.min(c.px, 160) * 0.7;
      el.style.transform = `translate3d(${(c.x + off).toFixed(1)}px,${(c.y - off).toFixed(1)}px,0)`;
      el.classList.toggle('sel', selected?.id === id);
    }
  }
  score(c, sel) { return (c.t.priority ?? 10) + (this.shown.has(c.t.id) ? 6 : 0) + (sel?.id === c.t.id ? 1000 : 0); }
  /** 命中测试：标签文字或目标圆盘附近 */
  hit(x, y, tol = 30) {
    let best = null, bd = Infinity;
    for (const [id, el] of this.shown) {
      const r = el.getBoundingClientRect();
      if (x > r.left - 8 && x < r.right + 8 && y > r.top - 8 && y < r.bottom + 8) return this.cands.find((c) => c.t.id === id)?.t ?? null;
    }
    for (const c of this.cands) {
      const q = Math.hypot(c.x - x, c.y - y) - Math.min(c.px, 400);
      const s = Math.max(q, 0) - (c.t.priority ?? 10) * 0.05;
      if (q < tol && s < bd) { bd = s; best = c.t; }
    }
    return best;
  }
}
