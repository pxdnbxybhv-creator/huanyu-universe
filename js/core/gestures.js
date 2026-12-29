// 触摸 / 触控板 / 鼠标 / 键盘 → 相机。
// 单指：环绕   双指张合：缩放   双指平移：平移   双指旋转：翻滚   轻点：选中   双击：前往
export class Gestures {
  constructor(el, cam, cb) {
    this.el = el; this.cam = cam; this.cb = cb; this.pts = new Map(); this.lastTap = 0; this.enabled = true;
    el.style.touchAction = 'none';
    const on = (t, f, o) => el.addEventListener(t, f, o);
    on('pointerdown', (e) => this.down(e)); on('pointermove', (e) => this.move(e));
    for (const t of ['pointerup', 'pointercancel', 'lostpointercapture']) on(t, (e) => this.up(e));
    document.addEventListener('visibilitychange', () => { if (document.hidden) { this.pts.clear(); cam.held = false; cam.stopInertia(); } });
    on('wheel', (e) => this.wheel(e), { passive: false });
    // Safari 专有的 gesture* 事件：阻止页面缩放；触控板的双指张合也只走这里（没有触点，也没有 ctrl+wheel）
    for (const t of ['gesturestart', 'gesturechange', 'gestureend']) document.addEventListener(t, (e) => {
      e.preventDefault(); if (t === 'gestureend' || !(e.scale > 0)) return;
      if (t === 'gesturechange' && this.enabled && !this.pts.size && e.target === el) { cb.interrupt?.(); cam.cancel(); cam.logD -= Math.log10(e.scale / this.gs) * 1.55; }
      this.gs = e.scale;
    }, { passive: false });
    on('contextmenu', (e) => e.preventDefault());
    addEventListener('keydown', (e) => this.key(e));
  }
  take() { this.cb.interrupt?.(); this.cam.cancel(); this.cam.stopInertia(); }
  k() { return 3.4 / Math.min(this.el.clientWidth, this.el.clientHeight); }
  pair() {
    const [a, b] = [...this.pts.values()];
    return { cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2, r: Math.hypot(a.x - b.x, a.y - b.y) || 1, a: Math.atan2(b.y - a.y, b.x - a.x) };
  }
  down(e) {
    if (!this.enabled) return;
    try { this.el.setPointerCapture(e.pointerId); } catch { /* 合成事件没有真实指针 */ }
    if (e.isPrimary) for (const [id, p] of this.pts) if (p.type === e.pointerType) this.pts.delete(id);   // 系统手势偷走 pointerup 时会留下“幽灵手指”
    this.pts.set(e.pointerId, { x: e.clientX, y: e.clientY, type: e.pointerType, button: e.button });
    this.cam.held = true; this.cb.interrupt?.();
    if (this.pts.size === 1) { this.start = { x: e.clientX, y: e.clientY, t: performance.now(), moved: false }; this.tm = performance.now(); this.wasFlying = !!this.cam.flight; }
    else if (this.pts.size === 2) { this.take(); this.start.moved = true; this.p = this.pair(); this.twist = 0; this.tm = this.tv = performance.now(); this.dz = 0; }
  }
  move(e) {
    const q = this.pts.get(e.pointerId); if (!q) return;
    const dx = e.clientX - q.x, dy = e.clientY - q.y; q.x = e.clientX; q.y = e.clientY;
    const now = performance.now(), dt = Math.max(0.004, (now - this.tm) / 1000), c = this.cam; this.tm = now;
    if (this.pts.size === 1) {
      if (!this.start.moved) {
        if (Math.hypot(e.clientX - this.start.x, e.clientY - this.start.y) < 7) return;
        this.start.moved = true; this.take();
      }
      const k = this.k();
      if (e.buttons === 2 || e.shiftKey) { c.panBy(dx * k * 0.35, dy * k * 0.35); return; }
      c.orbit(dx * k, dy * k);
      const m = 0.35; c.vy = c.vy * (1 - m) + (dx * k / dt) * m; c.vp = c.vp * (1 - m) + (dy * k / dt) * m;
    } else if (this.pts.size === 2) {
      const p = this.pair(), o = this.p, k = this.k(); this.p = p;
      const dz = -Math.log10(p.r / o.r) * 1.55;
      c.logD += dz; this.dz += dz;                              // 两指的 move 在同一帧里先后到达，单看一次的 dt≈0 会把惯性高估数倍
      if (now - this.tv > 7) { c.vz = c.vz * 0.6 + (this.dz / ((now - this.tv) / 1000)) * 0.4; this.dz = 0; this.tv = now; }
      c.panBy((p.cx - o.cx) * k * 0.3, (p.cy - o.cy) * k * 0.3);
      let da = p.a - o.a; da -= 2 * Math.PI * Math.round(da / (2 * Math.PI)); this.twist += da;
      if (Math.abs(this.twist) > 0.22) c.roll += da;
    }
  }
  up(e) {
    const p = this.pts.get(e.pointerId); if (!this.pts.delete(e.pointerId)) return;
    const c = this.cam;
    if (this.pts.size === 1) { c.vy = c.vp = 0; this.tm = performance.now(); return; }
    if (this.pts.size) { this.p = this.pair(); return; }
    c.held = false;
    const now = performance.now();
    if (now - this.tm > 90) { c.vy = c.vp = c.vz = 0; }
    if (e.type === 'pointerup' && (p.type !== 'mouse' || (p.button === 0 && e.button === 0)) && !this.start.moved && now - this.start.t < 450) {
      const dbl = now - this.lastTap < 340 && Math.hypot(e.clientX - this.lx, e.clientY - this.ly) < 40;
      this.lastTap = dbl ? 0 : now; this.lx = e.clientX; this.ly = e.clientY;
      if (dbl) this.cb.doubleTap?.(e.clientX, e.clientY); else if (!this.wasFlying) this.cb.tap?.(e.clientX, e.clientY);
    }
  }
  wheel(e) {
    e.preventDefault(); if (!this.enabled) return;
    this.cb.interrupt?.(); this.cam.cancel();
    const u = e.deltaMode === 1 ? 16 : 1, k = e.ctrlKey ? 0.012 : 0.0016;
    if (!e.ctrlKey && e.shiftKey) { this.cam.panBy(-e.deltaX * 0.002, -e.deltaY * 0.002); return; }
    this.cam.vz = Math.max(-6, Math.min(6, this.cam.vz + e.deltaY * u * k * 4));
  }
  key(e) {
    if (!this.enabled || e.metaKey || e.ctrlKey || e.altKey || /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName)) return;
    const c = this.cam, s = 1.3, m = { ArrowLeft: () => { c.vy -= s; }, ArrowRight: () => { c.vy += s; }, ArrowUp: () => { c.vp += s; }, ArrowDown: () => { c.vp -= s; }, '=': () => { c.vz -= 2.2; }, '+': () => { c.vz -= 2.2; }, '-': () => { c.vz += 2.2; } }[e.key];
    if (m) { this.cb.interrupt?.(); c.cancel(); m(); e.preventDefault(); }
  }
}
