// 引擎：把不同尺度的图层（各自的单位）叠加渲染成一个连续可缩放的宇宙。
import * as THREE from 'three';
import { CosmicCamera, LOGD_MIN, LOGD_MAX } from './camera.js';
import { Gestures } from './gestures.js';
import { Labels } from './labels.js';
import { Loader } from './loader.js';
import { Post } from './post.js';
import { clamp, trapezoid, jdNow } from './frames.js';

export class Engine {
  constructor(canvas, labelRoot) {
    this.canvas = canvas; this.listeners = {};
    const r = this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false, depth: false, stencil: false, powerPreference: 'high-performance' });
    r.autoClear = false; r.outputColorSpace = THREE.LinearSRGBColorSpace; r.toneMapping = THREE.NoToneMapping; r.info.autoReset = false; r.debug.checkShaderErrors = /[?&]debug/.test(location.search);
    this.post = new Post(r); this.loader = new Loader();
    this.cam = new CosmicCamera(); this.camera3 = new THREE.PerspectiveCamera(50, 1, 0.1, 100);
    this.labels = new Labels(labelRoot);
    this.layers = []; this.targets = new Map(); this.selected = null;
    this.jd = jdNow(); this.timeRate = 1 / 86400;            // 模拟时间：每秒前进多少天（默认实时）
    this.quality = { mode: 'auto', scale: 1, points: 1 };
    this.frame = { quality: this.quality, focus: this.cam.focus, cam: this.cam.pos, quat: this.cam.quat };
    this.t = 0; this.restAt = performance.now() + 4000; this.ema = 16; this.slow = 0; this.fast = 0; this.locked = 0; this.running = false; this.tick = 0;
    this.gestures = new Gestures(canvas, this.cam, {
      tap: (x, y) => this.select(this.pick(x, y)),
      doubleTap: (x, y) => { const t = this.pick(x, y); if (t) { this.select(t); this.flyTo(t); } else this.zoomTo(this.cam.logD - 0.8, { duration: 0.7 }); },
      interrupt: () => this.emit('interrupt'),
    });
    this.loader.onprogress = (p) => this.emit('progress', p);
    // 台前调度/分屏拖动会连续触发：先只更新投影，尺寸稳定后再重建渲染目标（一次约 250 MB）
    new ResizeObserver(() => { this.measure(); clearTimeout(this.rz); this.rz = setTimeout(() => this.resize(), 120); }).observe(canvas); this.resize();
    document.addEventListener('visibilitychange', () => { this.last = 0; });
    canvas.addEventListener('webglcontextrestored', () => this.emit('contextrestored'));
  }

  // —— 事件：'state'(约 12Hz) 'select' 'arrive' 'progress' 'interrupt' 'layer' 'option' ——
  on(ev, fn) { (this.listeners[ev] ??= new Set()).add(fn); return () => this.listeners[ev].delete(fn); }
  emit(ev, data) { this.listeners[ev]?.forEach((f) => { try { f(data); } catch (e) { console.error(e); } }); }

  // —— 图层 ——
  async addLayer(layer) {
    layer.engine = this; layer.scene ??= new THREE.Scene(); layer.root ??= new THREE.Group(); layer.scene.add(layer.root);
    layer.scene.matrixWorldAutoUpdate = true; layer.fade = 0; layer.ready = false; layer.enabled ??= true;
    this.layers.push(layer); this.layers.sort((a, b) => b.unit - a.unit);
    await layer.load(this);
    // 着色器在后台并行编译完再上场，避免第一次出现时同步编译卡住
    const scenes = Object.values(layer).filter((v) => v?.isScene);
    await Promise.race([Promise.all(scenes.map((s) => this.renderer.compileAsync(s, this.camera3))), new Promise((r) => setTimeout(r, 8000))]).catch(() => {});
    for (const t of layer.targets?.() ?? []) this.addTarget(t, layer);
    layer.values = Object.fromEntries((layer.options ?? []).map((o) => [o.key, o.default]));
    layer.ready = true; this.hold = performance.now() + 3000; this.emit('layer', layer);
  }
  addTarget(t, layer) { t.layer ??= layer?.id; this.targets.set(t.id, t); }
  layer(id) { return this.layers.find((l) => l.id === id); }
  /** 所有图层登记的可调选项：[{layer, key, label, type, ...}] */
  get options() { return this.layers.filter((l) => l.ready).flatMap((l) => (l.options ?? []).map((o) => ({ ...o, layer: l.id, value: l.values[o.key] }))); }
  setOption(layerId, key, value) {
    const l = this.layer(layerId); if (!l) return;
    l.values[key] = value; l.setOption?.(key, value); this.emit('option', { layer: layerId, key, value });
  }

  // —— 导航 ——
  target(t) { return typeof t === 'string' ? this.targets.get(t) : t; }
  defaultLogD(t) { return t.viewLogD ?? Math.log10(Math.max(t.minD ?? 0, (t.radius || 1e7) * (this.aspect < 1 ? 5.2 : 3.6))); }
  flyTo(t, o = {}) {
    t = this.target(t); if (!t) return Promise.resolve({ cancelled: true, missing: true });
    const logD = clamp(o.logD ?? this.defaultLogD(t), LOGD_MIN, LOGD_MAX);
    return this.cam.flyTo(t, { ...t.approach?.(this.jd), ...o, logD, jd: this.jd }).then((r) => { if (!r.cancelled) this.emit('arrive', t); return r; });
  }
  /** 只改变尺度，保持焦点（默认回到以地球/太阳为中心） */
  zoomTo(logD, o = {}) {
    const t = this.target(o.target) ?? this.cam.target;
    return this.cam.flyTo(t, { ...o, logD: clamp(logD, this.cam.minLogD(t), LOGD_MAX), jd: this.jd });
  }
  /** 拖动尺度尺时用：立即设定 */
  setLogD(v) {
    this.cam.cancel(); this.cam.stopInertia();
    const next = clamp(v, this.cam.minLogD(), LOGD_MAX);
    if (next !== this.cam.logD) this.restAt = performance.now() + 4000; // 尺度尺直接修改相机时，也要从省电状态唤醒。
    this.cam.logD = next;
  }
  select(t) { t = this.target(t) ?? null; this.selected = t; this.emit('select', t); return t; }
  search(q, n = 20) {
    q = q.trim().toLowerCase(); if (!q) return [];
    const out = [];
    for (const t of this.targets.values()) {
      const hay = [t.name, t.en, t.sub, ...(t.alias ?? [])].filter(Boolean).map((s) => s.toLowerCase());
      let s = 0; for (const h of hay) s = Math.max(s, h === q ? 100 : h.startsWith(q) ? 60 : h.includes(q) ? 30 : 0);
      if (s) out.push([s + (t.priority ?? 10) * 0.2, t]);
    }
    return out.sort((a, b) => b[0] - a[0]).slice(0, n).map((x) => x[1]);
  }

  // —— 投影与拾取 ——
  /** 世界坐标（米）→ {x,y,z}：CSS 像素与视线深度（米）；在身后返回 null */
  project(p) {
    const c = this.cam.pos, q = this.cam.quat, x = p[0] - c[0], y = p[1] - c[1], z = p[2] - c[2];
    const ix = q.w * x - q.y * z + q.z * y, iy = q.w * y - q.z * x + q.x * z, iz = q.w * z - q.x * y + q.y * x, iw = q.x * x + q.y * y + q.z * z;
    const vx = ix * q.w + iw * q.x + iy * q.z - iz * q.y, vy = iy * q.w + iw * q.y + iz * q.x - ix * q.z, vz = -(iz * q.w + iw * q.z + ix * q.y - iy * q.x);
    if (vz <= 0) return null;
    return { x: this.w / 2 + (vx / vz) * this.focal, y: this.h / 2 - (vy / vz) * this.focal, z: vz };
  }
  pick(x, y) {
    const b = this.canvas.getBoundingClientRect(); x -= b.left; y -= b.top;
    const t = this.labels.hit(x + b.left, y + b.top); if (t) return t;
    let best = null;
    for (const l of this.layers) if (l.ready && l.fade > 0.25 && l.pick) { const r = l.pick(x, y, this.frame); if (r && (!best || r.px < best.px)) best = r; }
    return best && best.px < 26 ? best.target : null;
  }

  // —— 渲染循环 ——
  measure() {
    const w = this.w = Math.max(2, this.canvas.clientWidth), h = this.h = Math.max(2, this.canvas.clientHeight);
    this.aspect = w / h;
    // 竖屏时加大垂直视场，让水平方向不至于太窄
    this.fov = this.aspect >= 1 ? 48 : clamp(48 / this.aspect ** 0.55, 48, 70);
    this.focal = h / 2 / Math.tan((this.fov * Math.PI) / 360);
    this.camera3.fov = this.fov; this.camera3.aspect = this.aspect;
  }
  resize() {
    this.measure(); const { w, h, quality: q } = this;
    const base = Math.min(devicePixelRatio || 1, 2), cap = Math.sqrt(4.2e6 / (w * h));
    this.pr = Math.max(0.6, Math.min(base, cap) * q.scale);
    const W = Math.round(w * this.pr), H = Math.round(h * this.pr);
    this.renderer.setSize(W, H, false);
    this.post.setSize(W, H, this.msaa ?? (q.scale < 0.8 ? 2 : 4));   // 自动画质降档后同时减半多重采样
  }
  setQuality(mode) {
    const q = this.quality; q.mode = mode;
    if (mode === 'high') { q.scale = 1; q.points = 1; } if (mode === 'low') { q.scale = 0.6; q.points = 0.45; } if (mode === 'auto') { q.scale = 1; q.points = 1; }
    this.slow = this.fast = 0; this.resize();
  }
  #adapt(ms) {
    const q = this.quality; if (q.mode !== 'auto' || ms > 400 || performance.now() < (this.hold ?? 0)) return;
    this.ema += (Math.min(ms, 80) - this.ema) * 0.06;
    // 低电量模式与跨域 iframe 会把 rAF 锁在 30 帧：降到底仍是 33 毫秒，说明与画质无关 → 恢复画质并改用 33 毫秒作基准
    const tick = (this.tickMs ??= 16.7);
    if (tick > 20 && this.ema < 24) this.tickMs = 16.7;
    if (tick < 20 && q.scale <= 0.56 && this.ema > 31 && this.ema < 36 && ++this.locked > 40) { this.tickMs = 33.4; this.locked = this.slow = 0; q.scale = q.points = 1; this.resize(); return; }
    if (this.ema > tick * 1.44) { this.fast = 0; if (++this.slow > 45) { this.slow = 0; this.ceil = q.scale; this.ceilAt = this.cam.logD; if (q.scale > 0.56) { q.scale = Math.max(0.55, q.scale * 0.85); this.resize(); } else if (q.points > 0.35) q.points = Math.max(0.3, q.points * 0.8); this.ema = tick * 1.02; this.dropped = this.t; } }
    else if (this.ema < tick * 1.08) { this.slow = 0; if (++this.fast > 600 && this.t - (this.dropped ?? -99) > 40) { this.fast = 0; if (q.points < 1) q.points = Math.min(1, q.points * 1.25); else if (q.scale < 1) { const up = Math.min(1, q.scale * 1.12); if (up < this.ceil * 0.99 || Math.abs(this.cam.logD - this.ceilAt) > 1 || this.t - this.dropped > 240) { q.scale = up; this.resize(); } } } }
    else this.slow = Math.max(0, this.slow - 1);
  }
  start() { if (this.running) return; this.running = true; this.last = 0; this.restAt = performance.now() + 4000; const loop = (now) => { if (!this.running) return; requestAnimationFrame(loop); if (!this.#resting(now)) this.step(now); }; requestAnimationFrame(loop); }

  /** 画面静止数秒后隔帧渲染，省电、降温 */
  #resting(now) {
    const c = this.cam, still = !c.held && !c.flight && !c.autoRotate && Math.abs(c.vy) + Math.abs(c.vp) + Math.abs(c.vz) < 0.002 && Math.abs(this.timeRate) < 0.01 && !this.busy;
    if (!still) this.restAt = now + 4000;
    if (now < this.restAt) return false;
    return (this.skipped = !this.skipped);
  }

  step(now) {
    const ms = this.last ? now - this.last : 16; this.last = now; const dt = Math.min(ms, 100) / 1000;
    if (!document.hidden && !(now > this.restAt)) this.#adapt(ms);
    this.t += dt; this.jd += this.timeRate * dt; this.tick++;
    this.cam.update(dt, this.jd);
    const c = this.cam, f = this.frame, R = Math.hypot(c.pos[0], c.pos[1], c.pos[2]);
    Object.assign(f, { t: this.t, dt, d: c.d, logD: c.logD, logR: Math.log10(R + 1), jd: this.jd, w: this.w, h: this.h, pr: this.pr, fov: this.fov, focal: this.focal * this.pr, target: c.target, flying: !!c.flight });
    const r = this.renderer, cam3 = this.camera3; r.info.reset();
    const vis = [];
    for (const l of this.layers) {
      if (!l.ready || !l.enabled) { l.fade = 0; continue; }
      l.fade = l.visibility ? l.visibility(f) : trapezoid(f.logD, ...l.range);
      l.root.visible = l.fade > 0.002; if (!l.root.visible) continue;
      const o = l.origin ?? [0, 0, 0];
      l.root.position.set((o[0] - c.pos[0]) / l.unit, (o[1] - c.pos[1]) / l.unit, (o[2] - c.pos[2]) / l.unit);
      vis.push(l);
    }
    const setCam = (l) => {
      const [n, a] = l.clip?.(f) ?? [(f.d / l.unit) * 1e-3, Math.max((f.d / l.unit) * 1e4, 1e5)];
      cam3.near = n; cam3.far = a; cam3.quaternion.copy(c.quat); cam3.position.set(0, 0, 0); cam3.updateProjectionMatrix(); cam3.updateMatrixWorld();
    };
    for (const l of vis) { setCam(l); l.update?.(f, cam3); l.prepass?.(r, f, cam3); }
    r.setRenderTarget(this.post.main); r.setClearColor(0x000000, 1); r.clear(true, true, false);
    // three 在每次 render() 结尾都会解析多重采样，平铺式 GPU 因此每层都要把整屏 4× 半浮点颜色与深度写回显存再读入（M5 上每帧约 1.2 GB）。
    // 渲染各层时让它以为没有多重采样，最后用一个空场景统一解析一次；深度在解析前作废，不必写回
    const rt = this.post.main, n = rt.samples, gl = r.getContext(); rt.samples = 0;
    for (const l of vis) { setCam(l); r.clearDepth(); r.render(l.scene, cam3); }
    gl.invalidateFramebuffer(gl.FRAMEBUFFER, [gl.DEPTH_ATTACHMENT]); rt.samples = n; r.render(this.empty ??= new THREE.Scene(), cam3);
    this.post.finish(this.t);
    this.#labels(now);
    if (this.tick % 5 === 0) this.emit('state', f);
  }
  #labels(now) {
    const f = this.frame, out = [], m = 4;
    for (const t of this.targets.values()) {
      const s = t.show; if (!s || f.logD < s[0] || f.logD > s[1]) { if (t !== this.selected || !s || f.logD < s[0] - 1 || f.logD > s[1] + 2) continue; }
      const l = this.layer(t.layer); if (l && (!l.enabled || !l.ready)) continue;
      if (t.visible && !t.visible(f)) continue;
      const p = this.project(this.cam.targetPos(t, this.jd)); if (!p) continue;
      if (p.x < -m || p.y < -m || p.x > this.w + m || p.y > this.h + m) continue;
      const px = ((t.radius || 0) / p.z) * this.focal;
      if (px > this.h * 1.1 && t !== this.selected) continue;
      out.push({ t, x: p.x, y: p.y, px });
    }
    this.labels.update(out, now, this.selected);
  }
}
