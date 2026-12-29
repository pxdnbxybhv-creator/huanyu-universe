// 太阳系：真实尺寸、真实距离、真实时间。1 场景单位 = 1 AU；行星位置在 JS 双精度里算好再放进场景。
import * as THREE from 'three';
import { AU, DEG, clamp, smoothstep, eqToWorld, eclToWorld } from '../core/frames.js';
import * as S from './solar/shaders.js';
import * as G from './solar/geo.js';
import { SUN, PLANETS, MOONS, MINOR, PROBES, FEATURES } from './solar/bodies.js';
import { PlanetOrbit, LunarOrbit, MoonOrbit, ConicOrbit, iauFrame, moonFrame, spinFrame, lockedFrame, norm, dot, cross } from './solar/ephem.js';

const km = 1e3 / AU, YEAR = 365.25, RAD = 180 / Math.PI, TEX = 'textures/solar/';
const PLANET_IDS = new Set(PLANETS.map((p) => p.id));
const PREMUL = { transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor };
const ADD = { transparent: true, depthWrite: false, blending: THREE.AdditiveBlending };
const hash = (s) => { let h = 2166136261; for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return h >>> 0; };
const V = (a) => new THREE.Vector3(...a);
const U = (o) => Object.fromEntries(Object.entries(o).map(([k, value]) => [k, { value }]));
const fmtKm = (m) => { const k = m / 1e3; return k >= 1e8 ? `${(k / 1e8).toFixed(2)} 亿公里` : k >= 1e4 ? `${(k / 1e4).toFixed(k < 1e6 ? 2 : 0)} 万公里` : `${k.toFixed(0)} 公里`; };
const fmtLight = (m) => { const s = m / 299792458; return s < 60 ? `${s.toFixed(1)} 秒` : s < 3600 ? `${Math.floor(s / 60)} 分 ${Math.round(s % 60)} 秒` : `${Math.floor(s / 3600)} 小时 ${Math.round((s % 3600) / 60)} 分`; };

export default class Solar {
  id = 'solar'; unit = AU;
  options = [
    { key: 'orbits', label: '轨道线', type: 'toggle', default: true, hint: '行星、卫星与矮行星的轨道' },
    { key: 'small', label: '小行星与柯伊伯带', type: 'toggle', default: true, hint: '11 万颗有真实轨道根数的小天体（JPL 小天体数据库）' },
    { key: 'probes', label: '深空探测器', type: 'toggle', default: true, hint: '旅行者、先驱者、新视野号等的位置与航迹' },
    { key: 'helio', label: '日球层', type: 'toggle', default: true, hint: '太阳风与星际介质的分界面（示意形状）' },
    { key: 'oort', label: '奥尔特云', type: 'toggle', default: true, hint: '理论推测，尚未被直接观测到' },
  ];
  on = { orbits: true, small: true, probes: true, helio: true, oort: true };
  setOption(k, v) { this.on[k] = v; }

  async load(engine) {
    const L = engine.loader; this.L = L; this.r = engine.renderer; this.bodies = []; this.by = {}; this.gap = 1; this.spin = 0;
    const t = (p, o) => L.texture(TEX + p, { repeat: true, aniso: 8, ...o });
    const [el, probes, day, aux, nrm] = await Promise.all([
      L.json('data/solar_elements.json'), L.bin('data/solar_probes.bin', 43232),
      t('earth_day.webp', { sizeHint: 1.0e6 }), t('earth_aux.jpg', { srgb: false, sizeHint: 2.0e6 }), t('earth_nrm.jpg', { srgb: false, sizeHint: 1.0e6 })]);
    this.sphere = new THREE.SphereGeometry(1, 128, 96); this.sphereLo = new THREE.SphereGeometry(1, 72, 48); this.texCache = new Map(); this.rocks = {};
    this.#bodies(el); this.#sun(); this.#earth(day, aux, nrm); this.#glints(); this.#orbits(); this.#probes(el, new Float32Array(probes)); this.#shells();
    // 每种着色器变体先建一个代表，随图层一起在后台编译，飞近时不再卡顿
    for (const id of ['moon', 'jupiter', 'saturn', 'mars', 'phobos', 'deimos', 'eris']) this.#build(this.by[id]);
    this.#line(this.by.earth); this.#tail(this.by.halley); this.by.earth.line.visible = this.by.halley.tail.visible = false;
    for (const x of [day, aux, nrm]) await this.#upload(x);
    // 首屏之后再取：小天体根数、8K 地球
    this.idle = (async () => {
      const wait = (ms) => new Promise((r) => setTimeout(r, ms));
      await wait(1200); try { this.#small(await L.bin('data/solar_small.bin')); } catch (e) { console.error(e); }
      await wait(1500); if (engine.renderer.capabilities.maxTextureSize < 8192 || engine.quality.mode === 'low') return;
      try { const big = await t('earth_day_8k.webp'); while (engine.cam.flight) await wait(300); await this.#upload(big); const u = this.by.earth.u.tDay, old = u.value; u.value = big; old.dispose(); } catch (e) { console.warn('8K 地球贴图未加载', e); }
    })();
  }

  // ———————————————————————————— 天体 ————————————————————————————
  #bodies(el) {
    const add = (d, parent, orbit, type) => {
      const b = { d, id: d.id, parent, orbit, type, R: d.R * km, jd: NaN, p: [0, 0, 0], rel: [0, 0, 0], dist: 1, rpx: 0, seed: hash(d.id) };
      const eq = (d.eq ?? d.R) / d.R, f = d.flat ?? 0; b.shape = d.sh ?? [eq, eq * (1 - f), eq];
      if (d.pole) b.pole = eqToWorld(...((a, x) => [Math.cos(x) * Math.cos(a), Math.cos(x) * Math.sin(a), Math.sin(x)])(d.pole[0] * DEG, d.pole[1] * DEG));
      else if (d.spinH) { const h = b.seed, a = (h % 997) / 997 * 6.283, i = ((h >> 10) % 991) / 991 * 1.1; b.pole = eclToWorld(Math.sin(i) * Math.cos(a), Math.sin(i) * Math.sin(a), Math.cos(i)); }
      this.bodies.push(b); this.by[d.id] = b; return b;
    };
    for (const d of PLANETS) add(d, null, new PlanetOrbit(d.id), 'planet');
    for (const d of MINOR) if (d.id === 'haumea') d.pole = [285.1, -10.6]; else if (d.id === 'chariklo') d.pole = [151, 41.5]; else if (d.id === 'quaoar') d.pole = [259.8, 54];
    for (const d of MINOR) add(d, null, new ConicOrbit(el.small[d.el]), 'minor');
    for (const d of MOONS) add(d, this.by[d.p], d.id === 'moon' ? new LunarOrbit() : new MoonOrbit(el.sat[d.hz], d.T, d.circ), 'moon');
    this.by.sun = { id: 'sun', R: SUN.R * km, p: [0, 0, 0], dist: 1, rpx: 1 };
    // 交食：互相投影的遮挡体
    const occ = { earth: ['moon'], moon: ['earth'], jupiter: ['io', 'europa', 'ganymede', 'callisto'], saturn: ['titan', 'rhea', 'dione', 'tethys'], pluto: ['charon'], neptune: ['triton'], uranus: ['titania', 'oberon', 'ariel', 'umbriel'] };
    for (const b of this.bodies) b.occ = (occ[b.id] ?? (b.parent ? [b.parent.id] : [])).map((k) => this.by[k]);
  }
  /** 天体中心的日心世界坐标（AU，双精度）；同一 jd 只算一次 */
  posAU(b, jd) {
    if (b.jd === jd) return b.p;
    const r = b.orbit.pos(jd);
    if (b.parent) { const q = this.posAU(b.parent, jd); b.rel = r; b.p = [q[0] + r[0], q[1] + r[1], q[2] + r[2]]; }
    else if (b.id === 'earth') { const m = this.by.moon.orbit.raw(jd), k = 0.0121505856; b.p = [r[0] - m[0] * k, r[1] - m[1] * k, r[2] - m[2] * k]; }   // 地月质心 → 地球
    else b.p = r;
    b.jd = jd; return b.p;
  }
  frameOf(b, jd) {
    const d = b.d;
    if (b.id === 'moon') return moonFrame(jd);
    if (d.lockTo) { const c = this.by[d.lockTo]; this.posAU(c, jd); return lockedFrame(c.rel.map((v) => -v), c.orbit.P, c.orbit.Q, false); }
    if (d.spin) return iauFrame(d.spin, jd + this.spin);
    if (b.type === 'planet') return iauFrame(b.id, jd + this.spin);
    if (b.parent && !d.spinH) { this.posAU(b, jd); return lockedFrame(b.rel, b.orbit.P, b.orbit.Q, d.flip); }
    return spinFrame(b.pole, d.spinH ?? 10, jd + this.spin);
  }
  /** 逐张上传，张与张之间让出主线程，避免合成一个长任务 */
  #upload(t) { this.q = (this.q ?? Promise.resolve()).then(() => new Promise((r) => setTimeout(() => { this.r.initTexture(t); r(t); }, 0))); return this.q; }
  tex(path, srgb = true, aniso = 8) {
    if (!this.texCache.has(path)) { const e = { t: null }; this.texCache.set(path, e); this.L.texture(TEX + path, { repeat: true, aniso, srgb }).then((t) => this.#upload(t)).then((t) => { e.t = t; }).catch((x) => console.error(x)); }
    return this.texCache.get(path);
  }
  /** 贴图按需取：天体变大或被选为飞行目标时 */
  #want(b) {
    b.asked = true; const d = b.d;
    if (d.map) b.map = this.tex(d.map, !d.moon); if (d.nrm) b.nrm = this.tex(d.nrm, false); if (b.ringPath) b.ringTex = this.tex(b.ringPath, true, 1);
  }
  /** 第一次足够大时才建网格 */
  #build(b) {
    const d = b.d, rock = !!(d.rock || d.rockShape), proc = d.rock || d.ice, g = new THREE.Group(); b.group = g; b.white ??= this.white;
    const geo = rock ? (this.rocks[b.id] ??= G.rockGeometry(d.rock || 1, b.seed % 1000)) : (b.type === 'planet' ? this.sphere : this.sphereLo);
    const occ = Array.from({ length: 4 }, () => new THREE.Vector4());
    const common = { uR: b.R, uShape: (rock && !d.sh) || d.atm ? V([1, 1, 1]) : V(b.shape), sun: V([1, 0, 0]), cam: V([0, 0, 3]), pole: V([0, 1, 0]), fade: 1, occ, sunA: 0.004 };
    if ((rock && !d.sh) || d.atm) b.shape = [1, 1, 1];           // 有大气壳的按球处理，避免壳与表面之间露缝
    const defs = {}; if (d.moon) defs.MOON = 1; if (proc) defs.ROCK = 1; if (d.nrm) defs.NRM = 1;
    const u = b.u = U({ ...common, tMap: this.white, tRing: this.white, tint: V(d.tint ?? [1, 1, 1]), umbra: V(b.id === 'moon' ? [.075, .017, .006] : [.004, .004, .004]), px: new THREE.Vector2(1 / 1024, 1 / 512), ringR: new THREE.Vector2(1.2, 2.4),
      ready: 0, gas: d.gas ?? 0, bump: d.bump ?? 0, sat: d.sat ?? 1, rough: d.ice ? .35 : 1, detail: 0, haze: d.haze ?? 0, hazeC: V(d.hazeC ?? [0, 0, 0]), mapK: d.haz ? .22 : 1, tNrm: this.white, uS: d.lum ?? (d.gas ? .86 : 1.0) });
    if (d.ring || b.id === 'saturn' || G.hasRing(b.id)) {
      const sat = b.id === 'saturn'; if (sat) defs.RING = 1;
      const rt = sat ? { tex: null, r: G.SATURN_RING } : G.ringTexture(d.ring ?? b.id); b.ringPath = sat ? 'saturn_ring.png' : null;
      const rr = rt.r.map((x) => x / d.R); u.ringR.value.set(...rr);
      const m = b.ringMat = new THREE.ShaderMaterial({ vertexShader: S.RING_VS, fragmentShader: S.RING_FS, side: THREE.DoubleSide, ...PREMUL,
        uniforms: { ...U({ tRing: rt.tex ?? this.white, tint: V(sat ? [1.05, .97, .85] : [1, 1, 1]), ringR: new THREE.Vector2(...rr), flat_: b.shape[1] / b.shape[0], ready: sat ? 0 : 1, eqR: b.shape[0], gain: sat ? 1.45 : .8 }), uR: u.uR, sun: u.sun, cam: u.cam, pole: u.pole, fade: u.fade } });
      const mesh = new THREE.Mesh(G.ringGeometry(rr[0], rr[1]), m); mesh.renderOrder = 1; mesh.frustumCulled = false; b.ring = mesh; mesh.scale.setScalar(b.R); g.add(mesh);
    }
    const mat = new THREE.ShaderMaterial({ defines: defs, vertexShader: S.bodyVS(rock), fragmentShader: S.BODY_FS, uniforms: u });
    b.mesh = new THREE.Mesh(geo, mat); b.mesh.frustumCulled = false; b.mesh.scale.set(b.R * b.shape[0], b.R * b.shape[1], b.R * b.shape[2]); g.add(b.mesh);
    if (d.atm) this.#atmo(b, d.atm);
    if (!d.map) u.ready.value = 1;
    g.visible = false; this.root.add(g);
  }
  #atmo(b, a) {
    const u = b.u, m = new THREE.ShaderMaterial({ vertexShader: S.ATMO_VS, fragmentShader: S.ATMO_FS, side: THREE.BackSide, ...PREMUL,
      uniforms: { ...U({ uTau: V(a.tau), uMie: a.mie, uH: a.H, uTop: a.top, gain: a.gain }), uR: u.uR, sun: u.sun, cam: u.cam, fade: u.fade, occ: u.occ, sunA: u.sunA } });
    const mesh = new THREE.Mesh(this.sphere, m); mesh.scale.setScalar(b.R * a.top); mesh.renderOrder = 3; mesh.frustumCulled = false; b.group.add(mesh); b.atm = mesh;
  }
  #earth(day, aux, nrm) {
    const b = this.by.earth, g = b.group = new THREE.Group(), occ = Array.from({ length: 4 }, () => new THREE.Vector4());
    const a = { H: .0042, top: 1.021, tau: [.052, .118, .275], mie: .022, gain: 1.55 };
    const u = b.u = U({ uR: b.R, uShape: V([1, 1, 1]), sun: V([1, 0, 0]), cam: V([0, 0, 3]), pole: V([0, 1, 0]), fade: 1, occ, sunA: .00465, tDay: day, tAux: aux, tNrm: nrm, detail: 0, ready: 1, time: 0, uTau: V(a.tau), uMie: a.mie, uH: a.H, uTop: a.top });
    b.shape = [1, 1, 1];                                              // 扁率 0.3% 肉眼不可见，按球处理以保证大气积分精确
    b.mesh = new THREE.Mesh(this.sphere, new THREE.ShaderMaterial({ vertexShader: S.bodyVS(false), fragmentShader: S.EARTH_FS, uniforms: u })); b.mesh.frustumCulled = false; b.mesh.scale.setScalar(b.R); g.add(b.mesh);
    this.#atmo(b, a); this.root.add(g);
  }
  #sun() {
    this.white = new THREE.DataTexture(new Uint8Array([150, 150, 150, 255]), 1, 1); this.white.needsUpdate = true;
    const R = SUN.R * km;
    this.sunMat = new THREE.ShaderMaterial({ vertexShader: S.SUN_VS, fragmentShader: S.SUN_FS, uniforms: U({ time: 0, fade: 1, lod: 0, gain: 2 }) });
    this.sun = new THREE.Mesh(this.sphere, this.sunMat); this.sun.scale.setScalar(R); this.sun.frustumCulled = false; this.root.add(this.sun);
    this.glowMat = new THREE.ShaderMaterial({ vertexShader: S.GLOW_VS, fragmentShader: S.GLOW_FS, ...ADD, uniforms: U({ half_: 100, focal: 1, res: new THREE.Vector2(), Rpx: 1, corona: 0, star: 1, starR: 4, fade: 1, time: 0, axis: new THREE.Vector2(0, 1) }) });
    this.glow = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.glowMat); this.glow.frustumCulled = false; this.glow.renderOrder = -5; this.root.add(this.glow);
  }

  // ———————————————————————————— 光点 ————————————————————————————
  #glints() {
    const n = this.bodies.length + PROBES.length, g = new THREE.BufferGeometry();
    this.gPos = new Float32Array(n * 3); this.gCol = new Float32Array(n * 4); this.gSize = new Float32Array(n);
    for (const [k, a, s] of [['position', this.gPos, 3], ['col', this.gCol, 4], ['size', this.gSize, 1]]) { const at = new THREE.BufferAttribute(a, s); at.setUsage(THREE.DynamicDrawUsage); g.setAttribute(k, at); }
    this.glint = new THREE.Points(g, new THREE.ShaderMaterial({ vertexShader: S.GLINT_VS, fragmentShader: S.GLINT_FS, ...ADD })); this.glint.frustumCulled = false; this.glint.renderOrder = 4; this.glintScene = new THREE.Group(); this.glintScene.add(this.glint); this.scene.add(this.glintScene);
  }
  // ———————————————————————————— 轨道 ————————————————————————————
  #orbits() {
    this.orbGeo = G.orbitGeometry(); this.res = new THREE.Vector2(1, 1);
    this.lineMat = (vs, fs, u) => { const m = new THREE.ShaderMaterial({ vertexShader: vs, fragmentShader: fs, ...ADD, side: THREE.DoubleSide, uniforms: U({ amp: 0, width: 1, ...u }) }); m.uniforms.res = { value: this.res }; return m; };
  }
  #line(b) {
    const c = b.d.line ?? b.d.dot.map((v) => v * .45), m = this.lineMat(S.ORBIT_VS, S.ORBIT_FS, { P: new THREE.Vector3(), Q: new THREE.Vector3(), a: 1, b: 1, E0: 0, color: V(c), tail: 0 });
    b.line = new THREE.Mesh(this.orbGeo, m); b.line.frustumCulled = false; b.line.renderOrder = -3; this.root.add(b.line);
  }
  // ———————————————————————————— 小天体 ————————————————————————————
  #small(buf) {
    const n = this.nSmall = buf.byteLength / 16, a = new Int16Array(buf), q = new Int16Array(n * 4), e = new Uint16Array(n * 4), w = new Uint16Array(buf);
    for (let i = 0; i < n; i++) for (let k = 0; k < 4; k++) { q[i * 4 + k] = a[i * 8 + k]; e[i * 4 + k] = w[i * 8 + 4 + k]; }
    const g = new THREE.BufferGeometry(); g.setAttribute('aq', new THREE.BufferAttribute(q, 4, true)); g.setAttribute('ael', new THREE.BufferAttribute(e, 4, true)); g.setAttribute('position', new THREE.BufferAttribute(new Int8Array(n * 4), 4));
    this.smallMat = new THREE.ShaderMaterial({ vertexShader: S.SMALL_VS, fragmentShader: S.DOT_FS, ...ADD, uniforms: U({ t: 0, focal: 1, pr: 1, fade: 1, ampIn: 1, ampOut: 1 }) });
    this.smallPts = new THREE.Points(g, this.smallMat); this.smallPts.frustumCulled = false; this.smallPts.renderOrder = -4; this.root.add(this.smallPts);
  }
  // ———————————————————————————— 探测器 ————————————————————————————
  #probes(el, a) {
    this.probes = PROBES.map((d) => {
      const [off, n] = el.probes[d.k], mat = this.lineMat(S.TRAIL_VS, S.TRAIL_FS, { color: V([.42, .56, .60]), now: 0, span: 1500 });
      const line = new THREE.Mesh(G.trailGeometry(a, off, n), mat); line.frustumCulled = false; line.renderOrder = -3; this.root.add(line);
      return { d, a, off, n, line, t0: a[off * 4], t1: a[(off + n - 1) * 4], p: [0, 0, 0], jd: NaN, alive: true };
    });
    for (const p of this.probes) this.by[p.d.id] = p;
    // 星际天体：双曲线航迹
    for (const b of this.bodies) if (b.d.kind === 'interstellar') {
      const tp = b.orbit.tp, N = 220, f = new Float32Array(N * 4);
      for (let i = 0; i < N; i++) { const s = (i / (N - 1)) * 2 - 1, t = Math.sign(s) * Math.abs(s) ** 3 * 6000, r = b.orbit.pos(tp + t); f.set([tp + t - 2451545, ...r], i * 4); }
      b.trail = new THREE.Mesh(G.trailGeometry(f, 0, N), this.lineMat(S.TRAIL_VS, S.TRAIL_FS, { color: V(b.d.line), now: 0, span: 900 })); b.trail.frustumCulled = false; b.trail.renderOrder = -3; this.root.add(b.trail);
    }
  }
  probeAU(p, jd) {
    if (p.jd === jd) return p.p; p.jd = jd;
    const { a, off, n } = p, t = jd - 2451545; let lo = 0, hi = n - 1;
    p.alive = t >= p.t0 && (!p.d.end || jd < p.d.end);
    if (t >= p.t1) { lo = n - 2; hi = n - 1; } else if (t <= p.t0) hi = 1; else while (hi - lo > 1) { const m = (lo + hi) >> 1; if (a[(off + m) * 4] <= t) lo = m; else hi = m; }
    const i = (off + lo) * 4, j = (off + hi) * 4, k = t <= p.t0 ? 0 : (t - a[i]) / (a[j] - a[i]);            // 末段线性外推 → 匀速飞离
    p.p = [1, 2, 3].map((c) => a[i + c] + (a[j + c] - a[i + c]) * k); return p.p;
  }
  // ———————————————————————————— 日球层与奥尔特云 ————————————————————————————
  #shells() {
    const mk = (g, c, s) => { const m = new THREE.Mesh(g, new THREE.ShaderMaterial({ vertexShader: S.HELIO_VS, fragmentShader: S.HELIO_FS, side: THREE.DoubleSide, ...ADD, uniforms: U({ color: V(c), amp: 0, time: 0, scale: s }) })); m.frustumCulled = false; m.renderOrder = -6; this.root.add(m); return m; };
    this.hp = mk(G.helioGeometry(G.HELIO_R0, .62, 430), [.34, .52, .92], 1 / 120); this.ts = mk(G.helioGeometry(87, -.42, 0), [.62, .50, .72], 1 / 120);
    this.oortMat = new THREE.ShaderMaterial({ vertexShader: S.OORT_VS, fragmentShader: S.DOT_FS, ...ADD, uniforms: U({ focal: 1, pr: 1, fade: 0 }) });
    this.oort = new THREE.Points(G.oortGeometry(), this.oortMat); this.oort.frustumCulled = false; this.root.add(this.oort);
  }
  #tail(b) {
    const g = new THREE.PlaneGeometry(1, 1.06, 1, 1); g.translate(0, .47, 0);
    b.tail = new THREE.Mesh(g, new THREE.ShaderMaterial({ vertexShader: S.TAIL_VS, fragmentShader: S.TAIL_FS, ...ADD, side: THREE.DoubleSide, uniforms: U({ dir: V([1, 0, 0]), len: 1, amp: 0, time: 0 }) }));
    b.tail.frustumCulled = false; b.tail.renderOrder = -2; this.root.add(b.tail);
  }

  // ———————————————————————————— 每帧 ————————————————————————————
  /** 引擎每帧最先调用：顺便推进星历，保证 clip/标签/网格使用同一时刻 */
  visibility(f) {
    const v = 1 - smoothstep(16.0, 16.8, f.logR); if (v > .002) this.#ephem(f); return v;
  }
  #ephem(f) {
    // 快进时公转严格按时间走，但自转限速为每秒 1/6 圈（按地球日计），否则星球表面只剩频闪；回到慢速即恢复真实相位
    const dj = f.jd - (this.jd0 ?? f.jd), cap = f.dt / 6; this.jd0 = f.jd;
    this.spin = Math.abs(dj) <= cap || Math.abs(dj) > 200 * Math.max(f.dt, .001) * 365 ? 0 : this.spin + Math.sign(dj) * cap - dj;
    const jd = f.jd, c = f.cam; this.c = [c[0] / AU, c[1] / AU, c[2] / AU]; const C = this.c; let gap = 1e9;
    for (const b of this.bodies) {
      // 远处天体在实时速率下不必每帧重算；快进时始终逐帧
      if (!(Math.abs(jd - b.jd) < (b.dist > .02 ? 2e-4 : 0))) this.posAU(b, jd);
      b.dist = Math.hypot(b.p[0] - C[0], b.p[1] - C[1], b.p[2] - C[2]); b.rpx = (b.R / b.dist) * f.focal; gap = Math.min(gap, b.dist - b.R * 1.06);
    }
    const s = this.by.sun; s.dist = Math.hypot(...C); s.rpx = (s.R / s.dist) * f.focal; gap = Math.min(gap, s.dist - s.R * 1.01);
    for (const p of this.probes) { this.probeAU(p, jd); p.dist = Math.hypot(p.p[0] - C[0], p.p[1] - C[1], p.p[2] - C[2]); }
    this.gap = Math.max(gap, 1e-14);
  }
  clip(f) { const d = f.d / AU; return [Math.max(Math.min(this.gap * .2, d * .05), 1e-13), Math.max(400, d * 60, this.by.sun.dist * 4)]; }

  update(f, cam3) {
    const { pr, focal, jd, t } = f, fade = this.fade, ld = f.logD, C = this.c, sel = this.engine.selected?.id, foc = f.target?.id;
    this.res.set(f.w * pr, f.h * pr);
    // —— 太阳 ——
    const s = this.by.sun, R = s.rpx, su = this.sunMat.uniforms, gu = this.glowMat.uniforms, lr = f.logR;
    this.sun.visible = R > .6 * pr; su.time.value = t; su.fade.value = fade; su.lod.value = smoothstep(14 * pr, 70 * pr, R); su.gain.value = 5.2 + (.92 - 5.2) * smoothstep(4 * pr, 46 * pr, R);
    gu.res.value.copy(this.res); gu.Rpx.value = Math.max(R, .5); gu.corona.value = smoothstep(3 * pr, 16 * pr, R) * (1.2 - .72 * smoothstep(20 * pr, 90 * pr, R)); gu.time.value = t;
    const far = smoothstep(12.4, 16, lr); gu.star.value = (2.1 - 1.0 * far) * (1 - smoothstep(12 * pr, 60 * pr, R)); gu.starR.value = Math.max(R * 1.25, (5.2 - 3.6 * far) * pr); gu.half_.value = Math.max(R * 6.5, (86 - 58 * far) * pr); gu.fade.value = fade;
    const px = this.sunPole ??= V(iauFrame('sun', jd)[1]), ri = this.v1 ??= new THREE.Vector3(), up = this.v2 ??= new THREE.Vector3(); ri.set(1, 0, 0).applyQuaternion(cam3.quaternion); up.set(0, 1, 0).applyQuaternion(cam3.quaternion); gu.axis.value.set(px.dot(ri), px.dot(up));
    if (this.sun.visible) this.#orient(this.sun, iauFrame('sun', jd + this.spin));

    // —— 天体 ——
    const N = this.bodies.length; let gi = 0;
    for (let i = 0; i < N; i++) {
      const b = this.bodies[i], d = b.d, vis = b.rpx > .45 * pr;
      if ((vis || foc === b.id) && !b.group) this.#build(b);
      if (b.group) { b.group.visible = vis; if (vis) this.#body(b, f, fade); }
      if (!b.asked && b.group && (vis || foc === b.id)) this.#want(b);
      // 光点：太小看不出圆面时
      let a = (1 - smoothstep(.9 * pr, 2.2 * pr, b.rpx)) * fade, sz = 7;
      if (b.type === 'planet') { a *= 1.25 * (1 - smoothstep(13.6, 14.6, lr)); sz = 8.5; }
      else if (b.type === 'moon') { const ap = (b.orbit.a / b.parent.dist) * focal / pr; a *= smoothstep(9, 30, ap) * (d.pr > 50 ? .85 : .5); sz = d.pr > 50 ? 6.5 : 5; }
      else { const hot = sel === b.id || foc === b.id; a *= hot ? 1 : (d.pr >= 40 ? .62 : .42) * smoothstep(10.6, 11.4, ld) * (1 - smoothstep(13.4, 14.3, lr)); sz = hot ? 7.5 : d.kind === 'dwarf' ? 6.5 : 5.2; }
      this.#dot(i, b.p, d.dot, a, sz * pr);
      // 轨道线
      if (b.orbit.a < 1e5) this.#orbitLine(b, f, fade, sel === b.id || foc === b.id);
      if (d.kind === 'comet' || b.id === 'atlas3i' || b.id === 'borisov') this.#comet(b, f, fade);
      if (b.trail) { const hot = sel === b.id || foc === b.id, A = (hot ? .8 : .17) * smoothstep(11, 11.7, ld) * (1 - smoothstep(13.3, 14, ld)) * fade * (this.on.orbits || hot ? 1 : 0); b.trail.visible = A > .004; if (b.trail.visible) this.#trailU(b.trail, A, jd, pr); }
    }
    for (let i = 0; i < this.probes.length; i++) {
      const p = this.probes[i], hot = sel === p.d.id || foc === p.d.id, ok = p.alive && (this.on.probes || hot), inner = !!p.d.end;
      const A = ok ? fade * (hot ? 1 : inner ? smoothstep(10.6, 11.2, ld) * (1 - smoothstep(12.2, 12.9, ld)) * .8 : smoothstep(11.8, 12.5, ld) * (1 - smoothstep(14.2, 14.9, ld))) : 0;
      this.#dot(N + i, p.p, [.62, .95, 1], A * .85, 5.6 * pr);
      const la = A * (hot ? .75 : inner ? 0 : .22 * smoothstep(12.0, 12.6, ld)) * (hot ? smoothstep(9.8, 10.8, ld) : 1); p.line.visible = la > .004; if (p.line.visible) this.#trailU(p.line, la, jd, pr);
    }
    for (const k of ['position', 'col', 'size']) this.glint.geometry.attributes[k].needsUpdate = true;

    // —— 小天体 ——
    const m = this.smallMat?.uniforms, ai = smoothstep(10.5, 11.3, ld) * (1 - smoothstep(13.1, 13.9, ld)), ao = smoothstep(11.5, 12.4, ld) * (1 - smoothstep(14.1, 14.9, ld));
    if (this.smallPts) this.smallPts.visible = this.on.small && Math.max(ai, ao) * fade > .004;
    if (this.smallPts?.visible) { m.t.value = jd - 2461200.5; m.focal.value = focal; m.pr.value = pr; m.fade.value = fade; m.ampIn.value = ai; m.ampOut.value = ao; this.smallPts.geometry.setDrawRange(0, Math.floor(this.nSmall * f.quality.points)); }
    // —— 日球层 / 奥尔特云 ——
    const ah = this.on.helio ? smoothstep(13.1, 13.75, ld) * (1 - smoothstep(14.3, 14.95, ld)) * fade : 0;
    this.hp.visible = this.ts.visible = ah > .004; this.hp.material.uniforms.amp.value = ah * .25; this.ts.material.uniforms.amp.value = ah * .075; this.hp.material.uniforms.time.value = this.ts.material.uniforms.time.value = t;
    const ot = this.on.oort ? smoothstep(14.2, 15.1, ld) * fade : 0; this.oort.visible = ot > .004; const o = this.oortMat.uniforms; o.fade.value = ot; o.focal.value = focal; o.pr.value = pr; if (this.oort.visible) this.oort.geometry.setDrawRange(0, Math.floor(40000 * f.quality.points));
  }
  #dot(i, p, col, a, size) {
    const C = this.c, P = this.gPos, K = this.gCol; P[i * 3] = p[0] - C[0]; P[i * 3 + 1] = p[1] - C[1]; P[i * 3 + 2] = p[2] - C[2];
    K[i * 4] = col[0]; K[i * 4 + 1] = col[1]; K[i * 4 + 2] = col[2]; K[i * 4 + 3] = a > .004 ? a : 0; this.gSize[i] = a > .004 ? size : 0;
  }
  #orient(o, F) { const m = this.m4 ??= new THREE.Matrix4(), [x, y, z] = F; m.set(x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0, 0, 0, 0, 1); o.quaternion.setFromRotationMatrix(m); }
  #body(b, f, fade) {
    const p = b.p, C = this.c, u = b.u, r = Math.hypot(p[0], p[1], p[2]), F = this.frameOf(b, f.jd), g = b.group;
    g.position.set(p[0], p[1], p[2]); this.#orient(b.mesh, F); if (b.ring) b.ring.quaternion.copy(b.mesh.quaternion);
    u.sun.value.set(-p[0] / r, -p[1] / r, -p[2] / r); u.cam.value.set((C[0] - p[0]) / b.R, (C[1] - p[1]) / b.R, (C[2] - p[2]) / b.R); u.pole.value.set(...F[1]); u.fade.value = fade; u.sunA.value = (SUN.R * km) / r;
    b.F = F;
    for (let i = 0; i < b.occ.length; i++) { const q = b.occ[i]; u.occ.value[i].set((q.p[0] - p[0]) / b.R, (q.p[1] - p[1]) / b.R, (q.p[2] - p[2]) / b.R, q.R / b.R); }
    u.detail.value = smoothstep(500 * f.pr, 1400 * f.pr, b.rpx);
    if (u.time) u.time.value = f.t;
    if (b.atm) b.atm.visible = b.rpx > 5 * f.pr; if (b.ring) b.ring.visible = b.rpx > .8 * f.pr;
    if (b.nrm?.t) u.tNrm.value = b.nrm.t;
    if (b.map?.t && (!b.nrm || b.nrm.t)) { if (u.tMap.value !== b.map.t) { u.tMap.value = b.map.t; const i = b.map.t.image; u.px.value.set(1.5 / i.width, 1.5 / i.height); } u.ready.value = Math.min(1, u.ready.value + f.dt * 2.2); }
    if (b.ringTex?.t) { const q = b.ringMat.uniforms; u.tRing.value = q.tRing.value = b.ringTex.t; q.ready.value = Math.min(1, q.ready.value + f.dt * 2.2); }
  }
  #orbitLine(b, f, fade, hot) {
    const ld = f.logD, la = Math.log10(b.orbit.a * AU); let A;
    if (b.type === 'planet') A = .62 * smoothstep(la - 1.8, la - .9, ld) * (1 - smoothstep(la + 1.25, la + 2.1, ld));
    else if (b.type === 'moon') A = b.parent.dist > b.orbit.a * 40 ? 0 : (b.d.pr >= 50 ? .38 : .22) * smoothstep(la - 1.5, la - .5, ld) * (1 - smoothstep(la + .75, la + 1.4, ld));
    else A = b.d.orbit || hot ? .27 * smoothstep(Math.min(la, 13.2) - 1.7, Math.min(la, 13.2) - .8, ld) * (1 - smoothstep(la + .9, la + 1.7, ld)) : 0;
    if (hot && b.type !== 'planet') A = Math.max(A, .8 * smoothstep(la - 1.7, la - .8, ld) * (1 - smoothstep(la + 1.2, la + 2, ld)));
    A *= fade * (this.on.orbits || hot ? 1 : 0) * (hot ? 1.5 : 1);
    if (A < .005) { if (b.line) b.line.visible = false; return; }
    if (!b.line) this.#line(b);
    const u = b.line.material.uniforms, o = b.orbit; b.line.visible = true; b.line.position.set(b.p[0], b.p[1], b.p[2]);
    u.P.value.set(...o.P); u.Q.value.set(...o.Q); u.a.value = o.a; u.b.value = o.a * Math.sqrt(1 - o.e * o.e); u.E0.value = o.E; u.amp.value = A; u.width.value = (hot ? 1.4 : 1.15) * f.pr; u.tail.value = hot ? .22 : .10;
  }
  #trailU(m, A, jd, pr) { const u = m.material.uniforms; u.amp.value = A; u.now.value = jd - 2451545; u.width.value = 1.15 * pr; }
  #comet(b, f, fade) {
    const r = Math.hypot(...b.p), act = 1 - smoothstep(3, 6.5, r), L = .55 / Math.max(r, .3), px = (L / b.dist) * f.focal; if (act < .01 || px < 3 * f.pr || b.dist < 2e-6) { if (b.tail) b.tail.visible = false; return; }
    if (!b.tail) this.#tail(b); const u = b.tail.material.uniforms; b.tail.visible = true; b.tail.position.set(...b.p); u.dir.value.set(b.p[0] / r, b.p[1] / r, b.p[2] / r); u.len.value = L; u.time.value = f.t;
    u.amp.value = fade * act * Math.min(1.6, 1.1 / r) * smoothstep(3, 20, px / f.pr) * smoothstep(1e-5, 4e-4, b.dist);
  }

  // ———————————————————————————— 视角建议 ————————————————————————————
  /** 飞近某天体时的 yaw/pitch：看到受光面、有晨昏线；有环的让环张开。Earth 见 heroYawPitch */
  approach(b, jd) {
    const p = b.type ? this.posAU(b, jd) : [0, 0, 0], X = eclToWorld(1, 0, 0), Y = eclToWorld(0, 1, 0), Z = eclToWorld(0, 0, 1), s = norm(p.map((v) => -v));
    const ys = Math.atan2(dot(s, X), -dot(s, Y)), pole = b.id === 'moon' ? null : this.frameOf(b, jd)[1], ring = b.id === 'saturn' || b.id === 'uranus' || b.d.ring, sp = dot(s, pole ?? Z);
    let best = -1e9, out;
    for (let dy = -100; dy <= 100; dy += 4) for (let pi = -.5; pi <= .55; pi += .05) {
      const y = ys + dy * DEG, cp = Math.cos(pi), dir = [0, 1, 2].map((k) => cp * Math.sin(y) * X[k] - cp * Math.cos(y) * Y[k] + Math.sin(pi) * Z[k]), ph = Math.acos(clamp(dot(dir, s), -1, 1)) * RAD;
      let v = -(((ph - (b.id === 'earth' ? 80 : 52)) / (b.id === 'earth' ? 20 : 22)) ** 2) - (pi - .2) ** 2 * 2;
      if (b.id === 'earth') v += this.#asia(jd, dir) * 1.5 - Math.abs(pi - .22) * 1.2;
      else if (ring) { const e = dot(dir, pole) * (sp < 0 ? -1 : 1); v -= ((e - .34) / .12) ** 2; }
      if (v > best) { best = v; out = { yaw: y, pitch: pi }; }
    }
    return out;
  }
  #asia(jd, dir) { const F = iauFrame('earth', jd), a = 100 * DEG, l = 28 * DEG, c = Math.cos(l), n = [0, 1, 2].map((k) => c * Math.cos(a) * F[0][k] + Math.sin(l) * F[1][k] - c * Math.sin(a) * F[2][k]); return smoothstep(-.1, .8, dot(n, dir)); }
  /** 开场构图：半明半暗的地球，尽量让东亚朝向镜头 */
  heroYawPitch(jd) { return this.approach(this.by.earth, jd); }

  // ———————————————————————————— 目标 ————————————————————————————
  targets() {
    const eng = this.engine, out = [], M = (b) => (jd) => { const p = b.off !== undefined ? this.probeAU(b, jd) : this.posAU(b, jd); return [p[0] * AU, p[1] * AU, p[2] * AU]; };
    const live = (t, b, base) => Object.defineProperty(t, 'facts', { enumerable: true, get: () => {
      const jd = eng.jd, p = M(b)(jd), e = M(this.by.earth)(jd), d = Math.hypot(p[0] - e[0], p[1] - e[1], p[2] - e[2]), r = Math.hypot(...p), f = base.map(([k, v]) => [k, v === '@dist' ? `${(r / AU).toFixed(2)} AU（${fmtKm(r)}）` : v === '@light' ? fmtLight(d) : v]);
      if (b.id !== 'earth' && !b.parent && !(b.off !== undefined)) f.push(['此刻距太阳', `${(r / AU).toFixed(r / AU < 10 ? 3 : 1)} AU`], ['此刻距地球', `${fmtKm(d)}`]);
      if (b.id === 'moon') f.push(['此刻距地球', fmtKm(d)]); return f; } });
    out.push({ ...pick(SUN), kind: 'star', pos: [0, 0, 0], radius: 6.957e8, minD: 9.2e8, viewLogD: 9.52, show: [9.0, 16.6], priority: 96, origin: 'observed' });
    for (const b of this.bodies) {
      const d = b.d, R = d.R * 1e3, lr = Math.log10(R), max = d.sh ? Math.max(...d.sh) : 1, t = { ...pick(d), pos: M(b), radius: R, minD: R * max * (b.id === 'earth' ? 1.22 : 1.32), viewLogD: d.view ?? Math.max(lr + .56, 2.7), origin: 'observed', approach: (jd) => this.approach(b, jd) };
      if (b.type === 'planet') { const A = { mercury: 10.76, venus: 11.03, earth: 11.18, mars: 11.36, jupiter: 11.89, saturn: 12.16, uranus: 12.46, neptune: 12.65 }[b.id]; Object.assign(t, { kind: 'planet', priority: { earth: 95, jupiter: 90, saturn: 90, mars: 86, venus: 84, neptune: 83, uranus: 82, mercury: 80 }[b.id], show: [b.id === 'earth' ? 7.85 : 7.9, A + 1.55] }); }
      else if (b.type === 'moon') {
        const a = b.orbit.a * AU, la = Math.log10(a), par = b.parent, lim = b.orbit.a * (d.pr > 50 ? 34 : 18);
        Object.assign(t, { kind: 'moon', priority: d.pr, show: [Math.min(4, lr), la + (d.pr > 50 ? 1.35 : .95)], visible: () => par.dist < lim && b.rpx < eng.h });
      } else Object.assign(t, { kind: d.kind ?? 'dwarf', priority: d.pr, show: [d.st ?? (d.kind === 'dwarf' ? 11.8 : d.kind === 'asteroid' ? 11.2 : 11.9), d.sh2 ?? (d.kind === 'asteroid' ? (d.pr >= 34 ? 12.2 : 11.9) : 13.7)] });
      out.push(live(t, b, d.facts)); this[`t_${b.id}`] = t;
    }
    for (const p of this.probes) { const d = p.d; p.id = d.id; out.push(live({ ...pick(d), kind: 'probe', pos: M(p), radius: 20, minD: 3e8, viewLogD: d.end ? 11.2 : 12.7, show: [d.st ?? 12.1, d.sh2], priority: d.pr, origin: 'observed', visible: () => this.on.probes && p.alive, validAt: (jd) => jd - 2451545 >= p.t0 && (!d.end || jd < d.end) }, p, d.facts)); }
    // 地表特征：焦点在地表，最近视距保证镜头不会钻进星球
    for (const [id, bid, name, en, lat, lon, dia, desc, facts] of FEATURES) {
      const b = this.by[bid], R = b.d.R * 1e3, c = Math.cos(lat * DEG), loc = [c * Math.cos(lon * DEG), Math.sin(lat * DEG), -c * Math.sin(lon * DEG)];
      const n = (jd) => { const F = this.frameOf(b, jd); return [0, 1, 2].map((k) => loc[0] * F[0][k] + loc[1] * F[1][k] + loc[2] * F[2][k]); };
      const pos = (jd) => { const p = this.posAU(b, jd), v = n(jd); return p.map((x, k) => x * AU + v[k] * R * 1.001); };
      const X = eclToWorld(1, 0, 0), Y = eclToWorld(0, 1, 0), Z = eclToWorld(0, 0, 1);
      out.push({ id, name, en, sub: b.d.name, kind: 'surface', pos, radius: Math.min(dia * 500, R * .3), minD: R * 2.03, viewLogD: Math.log10(R * 2.1), show: [Math.log10(R) + .1, Math.log10(R) + .85], priority: 30, desc, facts, origin: 'observed',
        approach: (jd) => { const v = n(jd); return { yaw: Math.atan2(dot(v, X), -dot(v, Y)), pitch: Math.asin(clamp(dot(v, Z), -1, 1)) }; },
        visible: (f) => { if (b.rpx < 60 * f.pr) return false; const p = pos(f.jd), v = n(f.jd), e = [0, 1, 2].map((k) => f.cam[k] - p[k]); return dot(v, e) > .22 * Math.hypot(...e); } });
    }
    // 区域
    const E = (l, b, r) => eclToWorld(r * Math.cos(b * DEG) * Math.cos(l * DEG), r * Math.cos(b * DEG) * Math.sin(l * DEG), r * Math.sin(b * DEG)).map((v) => v * AU);
    out.push({ id: 'mainbelt', name: '小行星带', en: 'Asteroid Belt', sub: '2.1–3.3 AU', alias: ['主带'], kind: 'region', pos: E(215, 0, 2.7), radius: .6 * AU, minD: 3e9, viewLogD: 12.02, show: [11.55, 12.35], priority: 52, origin: 'observed', visible: () => this.on.small,
      desc: '火星与木星轨道之间散布着上百万颗直径超过 1 公里的小行星，但总质量只有月球的 3%，彼此平均相距上百万公里，飞船穿过时几乎不会相遇。画面中每个点都是一颗有真实轨道的小行星。', facts: [['范围', '约 2.1–3.3 AU'], ['已编目', '超过 140 万颗'], ['总质量', '约月球的 3%'], ['画面显示', '约 8.6 万颗（绝对星等 H ≤ 15.25）']] });
    out.push({ id: 'trojans', name: '特洛伊小行星', en: 'Jupiter Trojans', sub: '木星 L4/L5', kind: 'region', pos: (jd) => { const p = this.posAU(this.by.jupiter, jd), h = eclToWorld(0, 0, 1), q = cross(h, p), c = Math.cos(60 * DEG), s = Math.sin(60 * DEG); return p.map((v, k) => (v * c + q[k] * s) * AU); }, radius: 1 * AU, minD: 5e9, viewLogD: 12.3, show: [11.85, 12.55], priority: 34, origin: 'observed', visible: () => this.on.small,
      desc: '与木星共用轨道、分别领先和落后约 60° 的两大群小行星，被太阳与木星的引力共同困在拉格朗日点附近，已有 45 亿年历史。', facts: [['领先群（希腊）', 'L4'], ['落后群（特洛伊）', 'L5'], ['已知数量', '超过 1.5 万颗']] });
    out.push({ id: 'kuiper', name: '柯伊伯带', en: 'Kuiper Belt', sub: '30–50 AU', alias: ['柯伊柏带'], kind: 'region', pos: E(125, 0, 43), radius: 8 * AU, minD: 1e11, viewLogD: 13.2, show: [12.8, 13.75], priority: 58, origin: 'observed', visible: () => this.on.small,
      desc: '海王星轨道外由冰质小天体组成的宽阔圆盘，是短周期彗星的主要来源，冥王星是其中最著名的成员。图中为已发现天体的真实轨道；某些方向更稠密，是因为望远镜巡天覆盖不均匀，而非真实分布。', facts: [['范围', '约 30–50 AU'], ['已发现', '约 1 万颗（含鲁宾天文台近期成果）'], ['估计总数', '直径超过 100 公里的约 10 万颗']] });
    out.push({ id: 'heliopause', name: '日球层顶', en: 'Heliopause', sub: '约 120 AU', alias: ['日球层', '太阳风层'], kind: 'region', pos: G.HELIO_NOSE.map((v) => v * G.HELIO_R0 * AU), radius: 40 * AU, minD: 1e12, viewLogD: 13.95, show: [13.45, 14.5], priority: 56, origin: 'artistic', visible: () => this.on.helio,
      desc: '太阳风与星际介质压力平衡的边界，越过它就进入星际空间。两艘旅行者号分别在 121.6 和 119 AU 处穿越；内层是太阳风骤减为亚声速的终端激波。距离来自实测，整体形状（钝头加长尾）仍有争议，这里为示意。', facts: [['旅行者 1 号穿越', '2012 年，121.6 AU'], ['旅行者 2 号穿越', '2018 年，119 AU'], ['终端激波', '约 84–94 AU'], ['数据性质', '距离实测，形状示意']] });
    out.push({ id: 'oort', name: '奥尔特云', en: 'Oort Cloud', sub: '理论推测', kind: 'region', pos: E(60, 35, 42000), radius: 2e4 * AU, minD: 1e14, viewLogD: 16.15, show: [15.3, 16.6], priority: 60, origin: 'artistic', visible: () => this.on.oort,
      desc: '理论推测包裹整个太阳系的巨大冰质天体球壳，长周期彗星的故乡，外缘延伸到约 1.5 光年处，那里太阳的引力已勉强敌过银河系潮汐力。由于太遥远，至今没有任何一颗成员被直接看到，图中分布按理论模型随机生成。', facts: [['内侧（希尔斯云）', '约 2000–20000 AU'], ['外侧球壳', '约 2 万–10 万 AU'], ['估计天体数', '数千亿到上万亿颗'], ['数据性质', '理论示意，非观测']] });
    return out;
  }
  dispose() {}
}
const pick = ({ id, name, en, sub, alias, desc }) => ({ id, name, en, ...(sub ? { sub } : {}), ...(alias ? { alias } : {}), desc });
