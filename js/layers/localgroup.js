// 本星系群 + 著名近邻星系：真实三维位置与朝向；最大的 1–2 个用体渲染，其余用图集精灵；矮星系为分辨恒星云。
// 数据：LVDB（Pace 2024，含 McConnachie 2012 系列）、OpenNGC、文献距离。见 docs/SOURCES.galaxies.md。
import * as THREE from 'three';
import { MPC, KPC, clamp, smoothstep } from '../core/frames.js';
import { POINT, SPRITE } from '../core/glsl.js';
import { GalaxyVolume, discNormal, majorAxis } from '../galaxy/GalaxyVolume.js';
import { SpriteQuads, farMag, readBin, unquant } from '../galaxy/SpriteQuads.js';

const CELL = { E: 0, S0: 1, Sa: 2, Sab: 6, Sb: 4, Sbc: 7, Sc: 8, Scd: 11, SBb: 5, SBc: 9, Irr: 13 };
const MW = [8.178, 0, 0], MAXVOL = 4;
const HALO = [0.95, 0.86, 0.78];
const rng = (s) => () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

// 以侧面闻名的星系，前往时保留侧视
const EDGE = new Set(['m104', 'ngc891', 'ngc4565', 'ngc4631', 'ngc3628', 'ngc55', 'ngc4945', 'cena']);
/** 观看角度：站在朝向我们的一侧，视线与盘面法线成 deg 度（从地球看，许多星系只露出薄薄的侧面） */
function face(n, pos, deg) {
  const L = Math.hypot(...pos), h = pos.map((v) => -v / L); let k = n[0] * h[0] + n[1] * h[1] + n[2] * h[2];
  const m = k < 0 ? n.map((v) => -v) : n; k = Math.abs(k);
  let t = h.map((v, i) => v - m[i] * k), l = Math.hypot(...t); if (l < 0.05) { t = [m[1], -m[0], 0]; l = Math.hypot(...t) || 1; }
  const a = (deg * Math.PI) / 180, d = m.map((v, i) => v * Math.cos(a) + (t[i] / l) * Math.sin(a));
  return { yaw: Math.atan2(d[0], d[2]), pitch: Math.max(-1.35, Math.min(1.35, Math.asin(d[1]))) };
}

export default class LocalGroup {
  id = 'localgroup'; unit = KPC;
  options = [
    { key: 'dwarfs', label: '矮星系', type: 'toggle', default: true, hint: '本星系群中约 120 个已确认的矮星系，位置、大小、扁率均来自观测' },
    { key: 'guide', label: '空间参考线', type: 'toggle', default: true, hint: '极淡的参考：银道面上的 100/200/300 万光年圆环、星系到银道面的垂线、银河系–仙女座连线，以及本星系群的零速度面（半径约 310 万光年：其内由引力束缚，其外随宇宙膨胀）' },
    { key: 'volume', label: '近看用体渲染', type: 'toggle', default: true, hint: '靠近大星系时启用真实朝向的三维体渲染；关闭可省电' },
  ];
  on = { dwarfs: true, guide: true, volume: true }; guestIndex = -1; guestFade = 0;

  // 相机离开银河系约 3 万光年后出现；视距超过约 2000 万光年时让位给巡天图层
  visibility(f) { return smoothstep(20.85, 21.2, f.logR) * (1 - smoothstep(23.55, 23.95, f.logD)); }

  async load(engine) {
    this.engine = engine; const L = engine.loader;
    const [heroes, dw, vol, atlas] = await Promise.all([L.json('data/localgroup_heroes.json'), L.json('data/localgroup_dwarfs.json'), L.bin('data/localgroup_volume.bin', 12000), L.texture('textures/galaxies_atlas.jpg', { srgb: false, sizeHint: 160000 })]);
    this.quads = new SpriteQuads(atlas, heroes.length + 8); this.root.parent.add(this.quads.mesh);
    this.heroes = heroes.map((h) => {
      const n = discNormal(h.ra, h.dec, h.pa, h.inc, 1);
      return { h, p: h.p, R: h.R, n, cell: h.cell ?? CELL[h.type] ?? 4, tint: h.type === 'E' ? [1, 0.9, 0.76] : [1, 1, 1], gain: (h.prm.gain ?? 1) * (h.type === 'E' ? 0.8 : 1), params: { type: h.type, R: h.R / 1.12, normal: n, xAxis: majorAxis(h.ra, h.dec, h.pa), mapSize: h.R > 15 || h.D < 5 ? 1024 : 512, points: h.D < 1.2 ? 60000 : 24000, ...(h.type === 'E' ? { bulge: { L: 0.45 }, core: { L: 2.4 }, halo: { L: 0.05 }, pointGain: 1.6 } : h.type === 'S0' ? { bulge: { L: 1.7 } } : null), ...h.prm }, vol: null, volFade: 0, used: 0, floor: { m31: 36, m33: 22, lmc: 8, smc: 5 }[h.id] ?? 0, far: h.D < 1.3 ? 0 : h.pr >= 55 ? 13 : h.pr >= 32 ? 9 : 6.5 };
    });
    this.mw = { p: MW, R: 17.5, n: [0, 1, 0], cell: 7, tint: [1, 0.98, 0.95], gain: 1, floor: 32 };
    this.v = new THREE.Vector3(); this.act = []; this.frameNo = 0;
    this.dw = dw; this.#buildDwarfs(dw, readBin(vol)); this.#buildJet(heroes.find((h) => h.id === 'm87')); this.#buildGuide(heroes, dw);
  }

  // —— 矮星系：柔光点 + 分辨恒星 ——
  #buildDwarfs(dw, vol) {
    const n0 = dw.length, n = n0 + vol.n, vp = unquant(vol.pos, vol.R), P = new Float32Array(n * 3), A = new Float32Array(n * 4), sp = [], sc = [], L = new THREE.Vector3(), E = new THREE.Vector3(), N = new THREE.Vector3(), W = new THREE.Vector3(), M = new THREE.Vector3(), K = new THREE.Vector3();
    const glow = (i, rh, Lum, young, far) => { A[i * 4] = rh; A[i * 4 + 1] = clamp(0.30 * Lum ** 0.24, 0.02, 1); A[i * 4 + 2] = (young ? 1 : 0) + (far ? 2 : 0); A[i * 4 + 3] = clamp(0.5 * Lum ** 0.30 / Math.max(0.35, rh ** 0.5), 0.03, 0.9); };
    P.set(vp, n0 * 3); for (let i = 0; i < vol.n; i++) glow(n0 + i, vol.rh[i], 10 ** (-0.4 * (vol.mv[i] + 16)), vol.gas[i], true);
    dw.forEach((d, i) => {
      P.set(d.p.map((v) => v * 1), i * 3); const Lum = 10 ** (-0.4 * (d.mv + 16)); const r = rng(i * 977 + 5), young = d.gas && d.mv < -9;
      glow(i, d.rh, Lum, young, false);
      // 天球上的长轴方向 → 椭球三轴
      M.fromArray(majorAxis(d.ra, d.dec, d.pa)).normalize(); L.fromArray(d.p).normalize(); W.crossVectors(L, M).normalize();
      const q = 1 - clamp(d.e, 0, 0.8), ns = Math.round(clamp(90 + 900 * Lum ** 0.22, 60, 1500)), br = clamp(0.55 * Lum ** 0.10, 0.12, 0.8);
      for (let k = 0; k < ns; k++) {
        const u = r(), rr = d.rh * 0.77 / Math.sqrt(Math.max(1e-3, (u * 0.94 + 0.005) ** (-2 / 3) - 1)), ct = r() * 2 - 1, st = Math.sqrt(1 - ct * ct), ph = r() * 6.2832, a = rr * st * Math.cos(ph), b = rr * st * Math.sin(ph) * q, c = rr * ct * (0.5 + 0.5 * q);
        sp.push(d.p[0] + a * M.x + b * W.x + c * L.x, d.p[1] + a * M.y + b * W.y + c * L.y, d.p[2] + a * M.z + b * W.z + c * L.z);
        const t = r(), m = br * (0.25 + 1.5 * (r() ** 5)), col = young && t < 0.42 ? [0.62, 0.78, 1] : t < 0.62 ? [1, 0.86, 0.66] : t < 0.85 ? [1, 0.72, 0.46] : [0.95, 0.95, 1]; sc.push(col[0] * m, col[1] * m, col[2] * m, d.rh);
      }
    });
    // 打乱，便于按质量截断
    const S = sp.length / 3, r = rng(3), ord = Uint32Array.from({ length: S }, (_, i) => i); for (let i = S - 1; i > 0; i--) { const j = (r() * (i + 1)) | 0; [ord[i], ord[j]] = [ord[j], ord[i]]; }
    const SP = new Float32Array(S * 3), SC = new Float32Array(S * 4); ord.forEach((o, i) => { for (let k = 0; k < 3; k++) SP[i * 3 + k] = sp[o * 3 + k]; for (let k = 0; k < 4; k++) SC[i * 4 + k] = sc[o * 4 + k]; });
    this.u = { fade: { value: 1 }, focal: { value: 1 }, pr: { value: 1 }, d: { value: 1 }, dg: { value: 1 } }; const opt = { uniforms: this.u, transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending };
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(P, 3)); g.setAttribute('aA', new THREE.BufferAttribute(A, 4));
    this.glow = new THREE.Points(g, new THREE.ShaderMaterial({ ...opt, vertexShader: `${POINT} attribute vec4 aA;uniform float fade,focal,pr,d,dg;varying vec3 vC;varying float vS;
void main(){vec4 v=modelViewMatrix*vec4(position,1.);gl_Position=projectionMatrix*v;float D=length(v.xyz),t=6.4*aA.x*focal/D,g;
 float s=max(t,pr*(1.8+4.7*aA.y*(.35+.65*dg)));gl_PointSize=min(s,240.*pr);float k=clamp(d/D,.12,1.6),n=smoothstep(3.*pr,40.*pr,t);
 float fr=step(1.5,aA.z),bl=aA.z-2.*fr;vS=n;float dim=1.-.75*smoothstep(90.*pr,360.*pr,t);
 vC=mix(vec3(1.,.82,.62),vec3(.72,.85,1.),bl)*mix((.42+1.5*aA.y)*k,.42*aA.w,n)*dim*fade*mix(dg,1.,fr)*(t>520.*pr?0.:1.);}`,
      fragmentShader: `varying vec3 vC;varying float vS;void main(){vec2 q=gl_PointCoord*2.-1.;float r=dot(q,q);if(r>1.)discard;float k=1.-r;gl_FragColor=vec4(vC*mix(k*k,exp(-3.6*sqrt(r))*k*1.5,vS),1.);}` }));
    const h = new THREE.BufferGeometry(); h.setAttribute('position', new THREE.BufferAttribute(SP, 3)); h.setAttribute('aC', new THREE.BufferAttribute(SC, 4)); this.nS = S;
    this.stars = new THREE.Points(h, new THREE.ShaderMaterial({ ...opt, vertexShader: `${POINT} attribute vec4 aC;uniform float fade,focal,pr;varying vec3 vC;
void main(){vec4 v=modelViewMatrix*vec4(position,1.);float D=length(v.xyz),t=aC.w*focal/D,a=smoothstep(10.*pr,60.*pr,t)*fade;
 gl_Position=a<.004?vec4(2,2,2,1):projectionMatrix*v;float m=max(aC.r,max(aC.g,aC.b));gl_PointSize=pr*(1.35+1.5*m+min(2.5,.0022*t/pr));vC=aC.rgb*a*1.25;}`,
      fragmentShader: `${SPRITE} varying vec3 vC;void main(){gl_FragColor=vec4(vC*softDot(gl_PointCoord),1.);}` }));
    this.glow.frustumCulled = this.stars.frustumCulled = false; this.root.add(this.glow, this.stars);
  }
  // M87 喷流：约 5000 光年，向西偏北，与视线夹角约 17°
  #buildJet(h) {
    if (!h) return; const a = new THREE.Vector3(...majorAxis(h.ra, h.dec, 288)).normalize(), l = new THREE.Vector3(...h.p).normalize().negate(), t = (17 * Math.PI) / 180;
    const dir = a.multiplyScalar(Math.sin(t)).addScaledVector(l, Math.cos(t)), n = 260, P = new Float32Array(n * 3), C = new Float32Array(n * 2), r = rng(8);
    for (let i = 0; i < n; i++) { const u = r() ** 0.8, s = 0.05 + u * 1.85, w = 0.012 + 0.03 * u; for (let k = 0; k < 3; k++) P[i * 3 + k] = h.p[k] + dir.getComponent(k) * s + (r() + r() - 1) * w; const kn = Math.exp(-16 * (((u * 6.5) % 1) - 0.5) ** 2); C[i * 2] = (0.25 + 1.1 * kn) * (1.1 - 0.7 * u); C[i * 2 + 1] = 0.05 + 0.06 * u; }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(P, 3)); g.setAttribute('aC', new THREE.BufferAttribute(C, 2));
    this.jet = new THREE.Points(g, new THREE.ShaderMaterial({ uniforms: this.u, transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending, vertexShader: `attribute vec2 aC;uniform float fade,focal,pr;varying vec3 vC;void main(){vec4 v=modelViewMatrix*vec4(position,1.);gl_Position=projectionMatrix*v;float D=length(v.xyz),t=2.4*aC.y*focal/D,s=max(t,1.5*pr);gl_PointSize=min(s,64.*pr);vC=vec3(.55,.74,1.)*aC.x*.16*min(1.,t*t/(s*s)*1.5)*fade;}`,
      fragmentShader: `${SPRITE} varying vec3 vC;void main(){gl_FragColor=vec4(vC*softDot(gl_PointCoord),1.);}` })); this.jet.frustumCulled = false; this.jet.renderOrder = 4; this.root.add(this.jet);
  }

  // 空间参考：银道面圆环 + 垂线 + 连线 + 零速度面轮廓（后者始终正对相机）
  #buildGuide(heroes, dw) {
    const P = [], A = [], seg = (a, b, k, l) => { P.push(...a, ...b); A.push(k, 0, k, l); }, LYK = 306.601;       // 100 万光年 = 306.6 kpc
    for (const m of [1, 2, 3]) for (let i = 0; i < 180; i++) { const a = (i / 180) * 6.28319, b = ((i + 1) / 180) * 6.28319, r = m * LYK; seg([MW[0] + r * Math.cos(a), 0, r * Math.sin(a)], [MW[0] + r * Math.cos(b), 0, r * Math.sin(b)], 0.5, 0); }
    for (const h of heroes) if (h.D < 1.3 && h.D > 0.1) { seg(h.p, [h.p[0], 0, h.p[2]], 1.1, Math.abs(h.p[1])); if (h.id === 'm31') seg(MW, h.p, 1.7, h.D * 1e3); }
    for (const d of dw) if (d.d > 320 && d.d < 1250 && d.mv < -11 && d.h !== '仙女座星系') seg(d.p, [d.p[0], 0, d.p[2]], 0.6, Math.abs(d.p[1]));
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(P), 3)); g.setAttribute('aA', new THREE.BufferAttribute(new Float32Array(A), 2)); this.uG = { k: { value: 0 }, d: { value: 1 } };
    const base = { uniforms: this.uG, transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending };
    this.guide = new THREE.LineSegments(g, new THREE.ShaderMaterial({ ...base, vertexShader: `attribute vec2 aA;uniform float d,k;varying float vA,vL;void main(){vec4 v=modelViewMatrix*vec4(position,1.);gl_Position=projectionMatrix*v;vA=aA.x*k*clamp(d/length(v.xyz),.25,1.4);vL=aA.y;}`,
      fragmentShader: `varying float vA,vL;void main(){float q=vL>0.?step(.45,fract(vL/22.)):1.;gl_FragColor=vec4(vec3(.50,.68,.95)*vA*q,1.);}` }));
    const Z = [], c = heroes.find((h) => h.id === 'm31').p, mid = MW.map((v, i) => v * 0.44 + c[i] * 0.56); for (let i = 0; i <= 256; i++) { const a = (i / 256) * 6.28319; Z.push(Math.cos(a), Math.sin(a), 0); }
    const z = new THREE.BufferGeometry(); z.setAttribute('position', new THREE.BufferAttribute(new Float32Array(Z), 3));
    this.zero = new THREE.Line(z, new THREE.ShaderMaterial({ ...base, vertexShader: `uniform float k;varying float vA;void main(){vec4 c=modelViewMatrix*vec4(0.,0.,0.,1.);float D=length(c.xyz),R=960.;vec3 n=normalize(c.xyz),r=normalize(cross(vec3(0,1,0),n)),u=cross(n,r);
 float s=R/D;if(s>.98){gl_Position=vec4(2,2,2,1);vA=0.;return;}float q=sqrt(1.-s*s);gl_Position=projectionMatrix*vec4(c.xyz-n*(R*s)+(r*position.x+u*position.y)*R*q,1.);vA=k*1.1*(1.-smoothstep(.8,.98,s));}`,
      fragmentShader: `varying float vA;void main(){gl_FragColor=vec4(vec3(.95,.72,.45)*vA,1.);}` })); this.zero.position.set(...mid);
    this.guide.frustumCulled = this.zero.frustumCulled = false; this.root.add(this.guide, this.zero);
  }

  update(f, cam) {
    const r = this.root.position, q = this.quads, foc = f.focal, pr = f.pr, u = this.u; this.frameNo++;
    u.fade.value = this.fade; u.focal.value = foc; u.pr.value = pr; u.d.value = Math.max(f.d / KPC, 120); u.dg.value = 1 - 0.7 * smoothstep(22.8, 23.5, f.logD);
    this.glow.visible = this.on.dwarfs; this.stars.visible = this.on.dwarfs && f.logD < 22.6; this.stars.geometry.setDrawRange(0, Math.floor(this.nS * f.quality.points));
    const gk = this.on.guide ? this.fade * smoothstep(21.75, 22.15, f.logD) * (1 - smoothstep(23.0, 23.4, f.logD)) * (1 - smoothstep(23.0, 23.3, f.logR)) : 0; this.guide.visible = this.zero.visible = gk > 0.003; this.uG.k.value = gk * 0.15; this.uG.d.value = f.d / KPC;
    if (this.jet) this.jet.visible = f.target?.id === 'm87' && f.logD < 22;
    // 手动选中的 2MRS 星系也可以“升格”为体渲染
    const tg = f.target, gal = tg?.gal; if (gal && this.guest?.id !== tg.id) { this.#drop(this.guest); this.guest = { id: tg.id, p: tg.pos.map((v) => v / KPC), R: gal.R, n: gal.normal, cell: gal.cell, tint: [1, 1, 1], gain: 0, params: { type: gal.type, ...(gal.type === 'E' ? { bulge: { L: 0.45 }, core: { L: 2.4 }, halo: { L: 0.05 } } : gal.type === 'S0' ? { bulge: { L: 1.7 } } : null), R: gal.R / 1.12, normal: gal.normal, seed: gal.seed, mapSize: 512, points: 20000 }, vol: null, volFade: 0, used: 0 }; }
    this.guestIndex = this.guest ? +this.guest.id.slice(5) : -1;
    // 选出屏幕上最大的若干星系
    const act = this.act; act.length = 0;
    const consider = (g) => {
      const x = g.p[0] + r.x, y = g.p[1] + r.y, z = g.p[2] + r.z, D = Math.sqrt(x * x + y * y + z * z), px = (g.R / D) * foc; g.x = x; g.y = y; g.z = z; g.px = px; g.D = D; g.want = 0;
      if (px > 44 * pr && g.params && this.on.volume) act.push(g);
    };
    for (const g of this.heroes) consider(g); if (this.guest) consider(this.guest); consider(this.mw);
    if (act.length > 1) act.sort((a, b) => b.px - a.px);
    for (let i = 0; i < act.length && i < MAXVOL; i++) if (i === 0 || act[i].px > 90 * pr) act[i].want = smoothstep(44, 80, act[i].px / pr);
    const mw = this.engine.layer('milkyway'), mwOn = mw?.ready && mw.enabled ? mw.fade * smoothstep(22, 45, this.mw.px / pr) : 0;
    q.begin();
    const d = Math.max(f.d / KPC, 1), zoom = smoothstep(21.6, 22.1, f.logD) * (1 - 0.75 * smoothstep(22.7, 23.4, f.logD)), out = smoothstep(22.5, 23.0, f.logD), mag = farMag(f.logD), draw = (g) => {
      const v = this.#volume(g, f, cam); if (g === this.guest) { this.guestFade = v; return; }
      // 远观时把主要星系略放大（软下限），保证能认出旋涡形态；近处为真实大小
      const min = Math.max(2.6, (g.floor ?? 0) * zoom, (g.far ?? 0) * out) * pr, big = Math.hypot(mag, min / g.px), px = g.px * big, cue = clamp((d / g.D) * 2.2, 0.14, 1), boost = 0.85 + 0.45 * (1 - smoothstep(14, 70, px / pr));
      q.add(g.x, g.y, g.z, g.R * big, g.n, g.cell, (1 - v) * g.gain * this.fade * boost * (1 + 0.5 * out) * cue * (g === this.mw ? 1 - mwOn : 1), g.tint);
      // 三大星系外加一层弥散的恒星晕
      if (g.floor > 16 && px < 90 * pr) q.add(g.x, g.y, g.z, g.R * big * 3, g.n, 0, 0.16 * (1 - v) * this.fade * cue * zoom * (g === this.mw ? 1 - 0.6 * mwOn : 1), HALO);
    };
    for (const g of this.heroes) draw(g); draw(this.mw); if (this.guest) draw(this.guest); q.end();
  }
  #volume(g, f, cam) {
    if (!g.params) return 0;
    if (g.want > 0 && !g.vol) { this.#evict(); g.vol = new GalaxyVolume(g.params); this.root.add(g.vol.object); g.volFade = 0; g.used = this.frameNo; }
    if (!g.vol) return 0;
    const k = 1 - Math.exp(-f.dt * 4); g.volFade += (g.want - g.volFade) * (Math.abs(g.want - g.volFade) < 0.004 ? 1 : k); if (g.want > 0) g.used = this.frameNo;
    g.vol.update(f, cam, this.v.set(g.x, g.y, g.z), g.volFade * this.fade);
    return g.volFade;
  }
  // 最近用过的 6 个体渲染留在显存里，来回看时不必重建
  #evict() {
    let n = 0, old = null; for (const g of this.guest ? [...this.heroes, this.guest] : this.heroes) if (g.vol) { n++; if (g.volFade < 0.003 && (!old || g.used < old.used)) old = g; }
    if (n >= 6 && old) this.#drop(old);
  }
  #drop(g) { if (g?.vol) { this.root.remove(g.vol.object); g.vol.dispose(); g.vol = null; g.volFade = 0; } }
  prepass(r, f, cam) {
    // 屏幕上最大的一个用全质量，其余降低分辨率与步数
    const lo = this.lo ??= { quality: { mode: 'low', scale: 0.45, points: 1 } }; lo.w = f.w; lo.h = f.h; lo.pr = f.pr; lo.focal = f.focal; lo.quality.points = f.quality.points;
    for (const g of this.act) if (g.vol) g.vol.prepass(r, g === this.act[0] ? f : lo, cam);
    for (const g of this.heroes) if (g.vol && g.volFade > 0.003 && !this.act.includes(g)) g.vol.prepass(r, lo, cam);
  }

  targets() {
    const out = [], near = (p, k, m = 0.25) => (f) => { const c = f.cam; return Math.hypot(p[0] - c[0], p[1] - c[1], p[2] - c[2]) < k * Math.max(f.d, m * MPC); };
    for (const { h, n } of this.heroes) {
      const pos = h.p.map((v) => v * KPC), lg = h.D < 1.3, R = h.R * KPC;
      out.push({ id: h.id, name: h.n, en: h.en || undefined, sub: h.sub, alias: [...h.al, h.sub, h.id], kind: 'galaxy', pos, radius: R, minD: R * 0.12, viewLogD: Math.log10(R * 3.1), priority: h.pr,
        show: lg ? [h.D < 0.1 ? 20.9 : 21.4, h.D < 0.1 ? 22.7 : h.id === 'm31' ? 24.0 : 23.5] : [21.2, h.pr >= 60 ? 24.05 : h.pr >= 40 ? 23.8 : 23.55], visible: near(pos, lg ? 6 : 3.2), desc: h.desc, facts: h.facts, origin: 'observed',
        approach: h.type === 'E' || h.type === 'Irr' ? undefined : () => face(n, pos, EDGE.has(h.id) ? 83 : 46) });
    }
    this.dw.forEach((d) => {
      const pos = d.p.map((v) => v * KPC), R = Math.max(d.rh * 2.2, 0.06) * KPC, main = d.mv < -13, mid = d.mv < -9.4;
      out.push({ id: `dw-${d.k}`, name: d.n, en: d.en, sub: main ? '矮星系' : undefined, alias: [d.en, d.k.replace(/_/g, ' ')], kind: 'galaxy', pos, radius: R, minD: R * 0.4, viewLogD: Math.log10(R * 4), priority: main ? 34 : mid ? 22 : 10,
        show: [20.4, main ? 22.75 : mid ? 22.3 : 21.75], visible: near(pos, main ? 3.5 : 2.4, 0.05), desc: d.desc,
        facts: [['距离', `${d.d < 306 ? (d.d * 0.326156).toFixed(1) : Math.round(d.d * 0.326156)} 万光年`], ['绝对星等', `M_V = ${d.mv}`], ['半光半径', `${Math.round(d.rh * 3261.56)} 光年`], ['归属', d.h || '本星系群（孤立）']], origin: 'observed' });
    });
    return out;
  }
  setOption(k, v) { this.on[k] = v; }
}
