// 导航辅助：回家、按驿站飞行、受光面与“从家这一侧看”的视角。
import { eclToWorld } from '../core/frames.js';
import { reducedMotion } from './dom.js';

const EX = eclToWorld(1, 0, 0), EY = eclToWorld(0, 0, 1);
const EZ = [EX[1] * EY[2] - EX[2] * EY[1], EX[2] * EY[0] - EX[0] * EY[2], EX[0] * EY[1] - EX[1] * EY[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], len = (a) => Math.hypot(a[0], a[1], a[2]);
export const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const ORIGIN = { id: 'origin', name: '太阳系', pos: [0, 0, 0], radius: 7e8, minD: 2e6 };
// 以太阳或结构中心为焦点的“容器型”目标：放大时应当顺势回到地球，而不是撞上它们的最近视距
const CONTAINER = /^(sun|oort.*|mw|milky-?way|local-?group|laniakea|local-supercluster|virgo-supercluster|cosmic-?web|observable-universe|cmb|horizon|origin)$/;

export class Nav {
  constructor(engine) { this.e = engine; }
  get home() { return this.e.targets.get('earth') ?? ORIGIN; }
  pos(t) { return this.e.cam.targetPos(t, this.e.jd); }
  /** 候选可以是目标 id，也可以是准确的中文名或编号 */
  find(ids) {
    const T = this.e.targets; for (const i of ids ?? []) { const t = T.get(i); if (t) return t; }
    for (const i of ids ?? []) for (const t of T.values()) if (t.name === i || t.sub === i || t.alias?.includes(i)) return t;
    return null;
  }
  /** 目标离太阳的距离（米） */
  range(t) { return len(this.pos(t)); }

  view(t, v = {}) {
    if (v.sun != null && t.approach) return {};                                  // 图层给出了最佳角度，交给引擎
    const p = this.pos(t), n = len(p); let { yaw, pitch } = v;
    if (n > 1 && v.sun != null) { const s = [-p[0] / n, -p[1] / n, -p[2] / n]; yaw = Math.atan2(dot(s, EX), dot(s, EZ)) + v.sun; }
    if (n > 1 && v.home != null) { yaw = Math.atan2(-p[0], -p[2]) + v.home; pitch ??= Math.max(-1.2, Math.min(1.2, Math.asin(-p[1] / n) * 0.8 + 0.06)); }
    return { yaw, pitch };
  }
  /** 统一出口：处理“减少动态效果” */
  fly(t, o = {}) {
    o = Object.fromEntries(Object.entries(o).filter(([, v]) => v != null)); if (reducedMotion()) o.duration = 0.5;
    return this.e.flyTo(t, o);
  }
  toStation(s) {
    const t = this.find(s.ids) ?? this.home, v = s.lit ? this.view(t, { sun: 0.7 }) : {};
    const c = this.e.cam, near = c.target === t && Math.abs(c.logD - s.logD) < 3;                 // 就在附近：不必转身
    return this.fly(t, { logD: Math.max(s.logD, c.minLogD(t)), yaw: near ? c.yaw : v.yaw, pitch: s.pitch ?? (near ? c.pitch : v.pitch) });
  }
  goHome() { return this.fly(this.home, this.view(this.home, { sun: 0.6, pitch: 0.25 })); }

  /** 无缝换到以地球为焦点（画面不跳）：仅当地球已在视野附近 */
  rehome(v) {
    const c = this.e.cam, h = this.home, t = c.target; if (!t || t === h || c.flight) return false;
    const gap = distance(c.focus, this.pos(h));
    if (gap > 1.5 * c.d) return false;                                          // 地球已在画面之外：说明是有意停在别处
    if (v > (CONTAINER.test(t.id) ? Math.log10(gap + 1) + 0.6 : c.minLogD())) return false;
    c.pan = c.focus.map((x, i) => x - this.pos(h)[i]); c.target = h; return true;
  }
  /** 双指或滚轮放大到“容器型”目标的最近视距时，不要撞墙，顺势转向地球 */
  rescue() {
    const c = this.e.cam; if (c.flight || !(c.held || c.vz < -0.01) || !c.target || c.target === this.home || !CONTAINER.test(c.target.id)) return;
    if (c.logD < c.minLogD() + 0.08) this.rehome(-1);
  }
  /** 拖尺：立即设定尺度；返回是否被当前目标的最近视距挡住 */
  setScale(v) { this.e.cam.cancel(); this.rehome(v); this.e.setLogD(v); return v < this.e.cam.minLogD() - 0.05; }
}
