// 恒星图层：HYG 星表约 11 万颗真实恒星 + 背景银河光带 + 星座连线 + 近距离恒星球体。
import * as THREE from 'three';
import { PC, lbToWorld, clamp, smoothstep } from '../core/frames.js';
import { NOISE } from '../core/glsl.js';

const RSUN = 6.957e8, DEG = Math.PI / 180, U = (value) => ({ value });
/** 色温 → 线性 sRGB（最大分量归一，略增饱和） */
export function starColor(T, sat = 1.25) {
  T = clamp(T, 1700, 25000); const t = 1000 / T;
  const x = T < 4000 ? -0.2661239 * t ** 3 - 0.234358 * t * t + 0.8776956 * t + 0.17991 : -3.0258469 * t ** 3 + 2.1070379 * t * t + 0.2226347 * t + 0.24039;
  const y = T < 2222 ? -1.1063814 * x ** 3 - 1.3481102 * x * x + 2.18555832 * x - 0.20219683 : T < 4000 ? -0.9549476 * x ** 3 - 1.37418593 * x * x + 2.09137015 * x - 0.16748867 : 3.081758 * x ** 3 - 5.8733867 * x * x + 3.75112997 * x - 0.37001483;
  const X = x / y, Z = (1 - x - y) / y; let c = [3.2406 * X - 1.5372 - 0.4986 * Z, -0.9689 * X + 1.8758 + 0.0415 * Z, 0.0557 * X - 0.204 + 1.057 * Z].map((v) => Math.max(v, 0));
  const l = 0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2]; c = c.map((v) => Math.max(l + (v - l) * sat, 0.02)); const m = Math.max(...c); return c.map((v) => v / m);
}
export const bvToT = (bv) => 4600 * (1 / (0.92 * bv + 1.7) + 1 / (0.92 * bv + 0.62));
const bolCorr = (T) => { const x = Math.log10(clamp(T, 2300, 45000)); return x < 3.7 ? -0.190537291496456e5 + 0.155144866764412e5 * x - 0.421278819301717e4 * x * x + 0.381476328422343e3 * x ** 3 : x < 3.9 ? -0.370510203809015e5 + 0.385672629965804e5 * x - 0.150651486316025e5 * x * x + 0.261724637119416e4 * x ** 3 - 0.170623810323864e3 * x ** 4 : -0.118115450538963e6 + 0.137145973583929e6 * x - 0.636233812100225e5 * x * x + 0.147412923562646e5 * x ** 3 - 0.170587278406872e4 * x ** 4 + 0.78873172180499e2 * x ** 5; };
const sig = (v) => (v >= 1e4 ? String(+(v / 1e4).toPrecision(3)) + ' 万' : v >= 100 ? Math.round(v).toLocaleString('en') : String(+v.toPrecision(3)));
const ly = (pc) => { const d = pc * 3.261563777; return d < 100 ? `${d.toFixed(2)} 光年` : d < 1e4 ? `${Math.round(d)} 光年` : `${(d / 1e4).toFixed(2)} 万光年`; };
const spDesc = (T) => (T > 30000 ? '炽热的蓝色' : T > 10000 ? '蓝白色' : T > 7300 ? '白色' : T > 6000 ? '黄白色' : T > 5200 ? '黄色' : T > 3900 ? '橙色' : '红色');

const STAR_VERT = /* glsl */`
attribute vec3 color;attribute float aM;uniform float focal,fade,pr,mRef,wSun,wHide,sMul;uniform int hideId;varying vec3 vC;varying vec2 vK;
void main(){
 vec4 v=modelViewMatrix*vec4(position,1.);gl_Position=projectionMatrix*v;
 float d=max(length(v.xyz),1e-9),m=aM+5.*log(d)/2.302585-5.;
 float e=pow(10.,-.4*.72*(m-mRef))*fade;
 if(gl_VertexID==0)e*=wSun;if(gl_VertexID==hideId)e*=wHide;
 if(e<.006||v.z>0.){gl_Position=vec4(2.,2.,2.,1.);gl_PointSize=0.;return;}
 float s=1.7*pr*sMul,px=min(s*pow(max(e,1.),.34),11.*pr),I=min(e*s*s/(px*px),7.);
 float g=smoothstep(3.,14.,e);float tot=px*(1.+3.6*g);                        // 亮星附带柔和光晕
 gl_PointSize=tot;vK=vec2(tot/px,g);vC=color*I*1.05;}`;
const STAR_FRAG = /* glsl */`
varying vec3 vC;varying vec2 vK;
void main(){vec2 q=gl_PointCoord*2.-1.;float r2=dot(q,q);if(r2>1.)discard;float a=r2*vK.x*vK.x,w=1.-r2;
 float core=exp(-a*3.2)*1.35,halo=vK.y*.055*w*w/(1.+a*.55);
 gl_FragColor=vec4(vC*(core+halo)+vec3(core*core*.18)*vC.g*vK.y,1.);}`;

const SKY_VERT = /* glsl */`varying vec2 vUv;varying float vB;void main(){vUv=uv;vB=position.y;vec4 p=projectionMatrix*vec4(mat3(viewMatrix)*position*10.,1.);gl_Position=vec4(p.xy,p.w*.99999,p.w);}`;
const SKY_FRAG = /* glsl */`uniform sampler2D t;uniform float fade;varying vec2 vUv;varying float vB;
void main(){vec3 c=texture2D(t,vUv).rgb;c*=c;float l=dot(c,vec3(.3,.55,.15));
 c=mix(vec3(l),c,1.08);c=max(c,0.)*(.45+.55*smoothstep(.0,.12,l));
 c*=smoothstep(.766,.70,abs(vB));gl_FragColor=vec4(c*fade,1.);}`;

const BODY_VERT = /* glsl */`uniform float ext;uniform vec3 c;uniform float rad;varying vec2 q;void main(){q=position.xy*ext;vec4 v=viewMatrix*vec4(c,1.);v.xy+=q*rad;gl_Position=projectionMatrix*v;gl_Position.z=0.;}`;
const BODY_FRAG = /* glsl */`${NOISE}
uniform vec3 col,colHot;uniform float t,fade,ext,cell,rough,glow,px,lum;uniform mat3 rot;varying vec2 q;
void main(){float r=length(q);float aa=1.5/px;float disc=1.-smoothstep(1.-aa,1.+aa*.3,r);vec3 o=vec3(0);
 if(r<1.){float mu=sqrt(1.-r*r);vec3 n=rot*vec3(q,mu);
  vec3 w=vec3(vnoise(n*cell*.7+t*.02),vnoise(n*cell*.7+9.),vnoise(n*cell*.7+23.))-.5;
  float g=fbm(n*cell+w*1.4+vec3(0,t*.03,0)),g2=fbm(n*cell*3.7+g*2.5+vec3(t*.05,0,0)),g3=px>120.?vnoise(n*cell*17.+g2*3.+t*.12):.5;
  float s=clamp(.5+(g-.47)*2.3+(g2-.47)*1.7+(g3-.5)*.35,0.,1.);                    // 对流元：大尺度翻腾 + 米粒
  float ld=1.-.72*(1.-mu)-.16*(1.-mu)*(1.-mu);                                    // 临边昏暗：越靠边看到的层越高、越冷
  vec3 lim=col*col*mix(vec3(1),col,.6);vec3 c=mix(lim,mix(col,colHot,.35+.65*s*rough+(1.-rough)*.35),smoothstep(-.1,.75,mu));
  float spot=smoothstep(.60,.80,fbm(n*cell*.55+31.))*rough*.6*smoothstep(.1,.5,mu);
  o=c*ld*(1.-spot)*mix(1.,.40+1.1*s,rough*.85)*lum;}
 float h=max(r-1.,0.),a=atan(q.y,q.x+1e-6);float ray=.55+.9*vnoise(vec3(cos(a)*2.6,sin(a)*2.6,t*.04+h*.35))*vnoise(vec3(cos(a)*7.,sin(a)*7.,3.-t*.03));
 vec3 cor=col*(.55*exp(-h*22.)+.13*exp(-h*4.2)*ray*1.6+.018/(1.+h*h*3.))*glow*smoothstep(ext,ext*.4,r);
 o=o*disc+cor*(1.-disc);gl_FragColor=vec4(o*fade,disc*fade);}`;

export default class Stars {
  id = 'stars'; unit = PC; range = [0, 1, 19.2, 19.9];
  options = [
    { key: 'lines', label: '星座连线', type: 'toggle', default: false, hint: '以地球视角连成的 88 星座；飞离太阳后，连线会随恒星的真实三维位置散开' },
    { key: 'band', label: '银河光带', type: 'toggle', default: true },
    { key: 'mag', label: '恒星亮度', type: 'range', default: 0, min: -2, max: 3, step: 0.1, hint: '调高可看到更多暗星' },
  ];
  #mag = 0;
  async load(engine) {
    const [buf, meta, sky] = await Promise.all([engine.loader.bin('data/stars.bin', 2188400), engine.loader.json('data/stars_meta.json'), engine.loader.texture('textures/sky/milkyway.jpg', { srgb: false, repeat: true, aniso: 2, sizeHint: 9e5 })]);
    const n = this.n = meta.n; this.meta = meta;
    const P = this.P = new Float32Array(buf, 0, n * 3), H = this.H = new Uint32Array(buf, n * 12, n), M = this.M = new Int16Array(buf, n * 16, n), B = this.B = new Int16Array(buf, n * 18, n);
    const col = new Uint8Array(n * 3), lut = []; for (let i = 0; i < 80; i++) lut.push(starColor(bvToT(-0.4 + i * 0.05)).map((v) => Math.round(v * 255)));
    const mag = new Float32Array(n);
    for (let i = 0; i < n; i++) { const c = lut[clamp(Math.round((B[i] / 1000 + 0.4) * 20), 0, 79)]; col[i * 3] = c[0]; col[i * 3 + 1] = c[1]; col[i * 3 + 2] = c[2]; mag[i] = M[i] / 1000; }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(P, 3)); g.setAttribute('color', new THREE.BufferAttribute(col, 3, true)); g.setAttribute('aM', new THREE.BufferAttribute(mag, 1));
    const add = { transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending };
    this.su = { focal: U(1), fade: U(1), pr: U(1), mRef: U(3), wSun: U(0), wHide: U(1), hideId: U(-1), sMul: U(1) };
    this.pts = new THREE.Points(g, new THREE.ShaderMaterial({ uniforms: this.su, vertexShader: STAR_VERT, fragmentShader: STAR_FRAG, ...add })); this.pts.frustumCulled = false; this.root.add(this.pts);

    // 背景银河：|b|≤50° 的球带，方向固定（无穷远）
    const nx = 128, ny = 28, sp = [], uv = [], ix = [];
    for (let j = 0; j <= ny; j++) for (let i = 0; i <= nx; i++) { const u = i / nx, v = j / ny, p = lbToWorld((0.5 - u) * 360, (v - 0.5) * 100); sp.push(...p); uv.push(u, v); }
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) { const a = j * (nx + 1) + i; ix.push(a, a + 1, a + nx + 1, a + 1, a + nx + 2, a + nx + 1); }
    const sg = new THREE.BufferGeometry(); sg.setAttribute('position', new THREE.Float32BufferAttribute(sp, 3)); sg.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); sg.setIndex(ix);
    this.sky = new THREE.Mesh(sg, new THREE.ShaderMaterial({ uniforms: { t: U(sky), fade: U(1) }, vertexShader: SKY_VERT, fragmentShader: SKY_FRAG, side: THREE.DoubleSide, ...add })); this.sky.frustumCulled = false; this.sky.renderOrder = -5; this.scene.add(this.sky); this.band = true;

    // 星座连线
    const lp = [], ln = meta.cons.map((c) => c.seg); for (const s of ln) for (const i of s) lp.push(P[i * 3], P[i * 3 + 1], P[i * 3 + 2]);
    const lg = new THREE.BufferGeometry(); lg.setAttribute('position', new THREE.Float32BufferAttribute(lp, 3));
    this.lines = new THREE.LineSegments(lg, new THREE.ShaderMaterial({ uniforms: { fade: U(0) }, vertexShader: 'void main(){gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}', fragmentShader: 'uniform float fade;void main(){gl_FragColor=vec4(vec3(.30,.46,.66)*fade,1.);}', ...add })); this.lines.frustumCulled = false; this.lines.visible = false; this.root.add(this.lines); this.lineOn = false; this.lineA = 0;

    // 近距离恒星球体
    this.bu = { c: U(new THREE.Vector3()), rad: U(1), ext: U(5), col: U(new THREE.Vector3(1, 1, 1)), colHot: U(new THREE.Vector3(1, 1, 1)), t: U(0), fade: U(1), cell: U(4), rough: U(0.7), glow: U(1), lum: U(1), px: U(10), rot: U(new THREE.Matrix3()) };
    this.body = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({ uniforms: this.bu, vertexShader: BODY_VERT, fragmentShader: BODY_FRAG, transparent: true, depthWrite: false, depthTest: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor })); this.body.frustumCulled = false; this.body.visible = false; this.body.renderOrder = 10; this.scene.add(this.body);
    this.made = new Map();
    // 4K 先用，空闲后换 8K
    if (engine.renderer.capabilities.maxTextureSize >= 8192) setTimeout(() => { if (engine.quality.mode === 'low') return; engine.loader.texture('textures/sky/milkyway_8k.jpg', { srgb: false, repeat: true, aniso: 4 }).then((t) => { const u = this.sky.material.uniforms.t, o = u.value; engine.renderer.initTexture(t); u.value = t; o.dispose(); }).catch(() => {}); }, 6000);
  }

  posOf(i) { return [this.P[i * 3] * PC, this.P[i * 3 + 1] * PC, this.P[i * 3 + 2] * PC]; }
  #facts(o) {
    const f = [['距离', ly(o.d)], ['视星等', o.m.toFixed(2)], ['绝对星等', o.M.toFixed(2)], ['表面温度', `${o.T.toLocaleString('en')} K`], ['半径', o.R < 1e-3 ? `约 ${(o.R * 695700).toFixed(0)} 公里` : `${sig(o.R)}${o.R >= 1e4 ? '' : ' '}倍太阳`], ...(o.L < 1e-4 ? [] : [['光度', `${sig(o.L)}${o.L >= 1e4 ? '' : ' '}倍太阳`]])];
    if (o.sp) f.splice(3, 0, ['光谱型', o.sp]); if (o.exo) f.unshift(['已知行星', `${o.exo} 颗`]); return f;
  }
  #target(o) {
    const pos = this.posOf(o.i), radius = o.R * RSUN, self = this;
    return { id: o.en ? `star-${o.en.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}` : `star-${o.i}`, name: o.cn, en: o.en, sub: o.sub, alias: o.al, kind: 'star', pos, radius, minD: Math.max(radius * 2.1, 2.5e6), viewLogD: Math.log10(Math.max(radius * 6.5, 5e6)), show: [13.6, 19.6], priority: o.pr, desc: o.desc, facts: this.#facts(o), origin: 'observed', star: { i: o.i, R: o.R, T: o.T, M: o.M },
      visible(f) { const c = f.cam, d = Math.hypot(pos[0] - c[0], pos[1] - c[1], pos[2] - c[2]) / PC, m = o.M + 5 * Math.log10(d + 1e-9) - 5; return m < 1.9 + self.#mag * 0.5 || d * PC < f.d * 1.6 || (o.d < 4.6 && f.logD > 15.8 && f.logD < 17.9); } };
  }
  targets() {
    const out = this.meta.stars.map((o) => this.#target(o)); for (const t of out) this.made.set(t.star.i, t);
    for (const c of this.meta.cons) {
      const ds = [...new Set(c.seg)].map((i) => Math.hypot(this.P[i * 3], this.P[i * 3 + 1], this.P[i * 3 + 2])).sort((a, b) => a - b), md = ds[ds.length >> 1], self = this;
      const far = Math.max(...ds), near = ds[0];
      out.push({ id: `con-${c.id}`, name: c.cn, en: c.en, kind: 'constellation', pos: c.dir.map((v) => v * md * PC), radius: md * 0.12 * PC, show: [6.3, 18.6], priority: 26, viewLogD: 17.2, minD: 1e16, visible: () => self.lineOn, origin: 'observed',
        desc: `${c.cn}是从地球方向看到的投影图案。连线上的恒星实际远近悬殊：最近约 ${ly(near)}，最远约 ${ly(far)}，离开太阳系后这个图形便会散开。`, facts: [['连线恒星', `${ds.length} 颗`], ['最近', ly(near)], ['最远', ly(far)]] });
    }
    return out;
  }
  visibility(f) { return (1 - smoothstep(19.2, 19.9, f.logD)) * (1 - smoothstep(21, 21.4, f.logR)); }
  setOption(k, v) { if (k === 'lines') this.lineOn = v; if (k === 'band') this.band = v; if (k === 'mag') this.#mag = v; }

  update(f, cam) {
    const s = this.su; s.focal.value = f.focal; s.pr.value = Math.max(f.pr, 0.8); s.fade.value = this.fade;
    s.mRef.value = 3.9 + this.#mag + 4.6 * smoothstep(17.4, 19.4, f.logD); s.wSun.value = smoothstep(15.9, 16.7, f.logR);
    this.pts.geometry.setDrawRange(0, Math.floor(this.n * clamp(f.quality.points, 0.25, 1)));
    const sk = 1 - smoothstep(17.9, 18.8, f.logR); this.sky.visible = this.band && sk > 0.003; this.sky.material.uniforms.fade.value = (0.19 + 0.12 * smoothstep(13, 16.5, f.logD)) * sk * this.fade;
    this.lineA += ((this.lineOn ? 1 : 0) - this.lineA) * Math.min(1, f.dt * 4); const la = this.lineA * (1 - smoothstep(18.3, 19.3, f.logD)) * 0.34 * this.fade;
    this.lines.visible = la > 0.004; this.lines.material.uniforms.fade.value = la;
    this.#body(f, cam);
  }
  #body(f, cam) {
    // 在当前目标与上一个目标之间，画视直径更大的那个
    const rp = (t) => { if (!t?.star) return 0; const p = t.pos, c = f.cam; return (t.radius / Math.hypot(p[0] - c[0], p[1] - c[1], p[2] - c[2])) * f.focal; };
    let t = f.target, px = rp(t); const px2 = rp(this.last); if (px2 > px) { t = this.last; px = px2; }
    const s = this.su; s.hideId.value = -1; this.body.visible = px > 0.6; if (px > 0.6) this.last = t; if (!this.body.visible) return;
    const u = this.bu, o = t.star, c = f.cam, w = smoothstep(0.7, 5, px); s.hideId.value = o.i; s.wHide.value = 1 - w;
    u.c.value.set((t.pos[0] - c[0]) / PC, (t.pos[1] - c[1]) / PC, (t.pos[2] - c[2]) / PC); u.rad.value = t.radius / PC;
    const giant = o.R > 60, big = f.h * f.pr * 0.5; u.ext.value = clamp(big / px * 1.6, 1.25, 7); u.px.value = px;
    if (this.bodyId !== o.i) { this.bodyId = o.i; const a = starColor(o.T * 0.94, 1.65), b = starColor(Math.min(o.T * 1.07 + 60, 30000), 1.35); u.col.value.set(...a); u.colHot.value.set(...b); u.lum.value = 0.62 + 1.0 * smoothstep(3300, 9500, o.T); u.glow.value = 0.55 + 0.45 * smoothstep(3300, 7000, o.T); u.cell.value = giant ? 1.6 : o.R > 8 ? 3 : 7; u.rough.value = o.T > 9000 ? 0.25 : o.T > 7000 ? 0.45 : giant ? 1 : 0.8; }
    u.t.value = f.t; u.fade.value = w * this.fade; const e = u.rot.value, q = cam.quaternion; e.setFromMatrix4((this._m ??= new THREE.Matrix4()).makeRotationFromQuaternion(q));
  }

  /** 点选任意一颗星表恒星 */
  pick(x, y, f) {
    const c = f.cam, q = f.quat, P = this.P, foc = f.focal / f.pr, cx = c[0] / PC, cy = c[1] / PC, cz = c[2] / PC, R = new THREE.Matrix3().setFromMatrix4(new THREE.Matrix4().makeRotationFromQuaternion(q)).elements;
    const X = x - f.w / 2, Y = f.h / 2 - y, lim = this.su.mRef.value + 3.6; let best = -1, bs = 1e9, bp = 99;
    for (let i = f.logR > 16.5 ? 0 : 1; i < this.n; i++) {
      const dx = P[i * 3] - cx, dy = P[i * 3 + 1] - cy, dz = P[i * 3 + 2] - cz, vz = -(R[6] * dx + R[7] * dy + R[8] * dz); if (vz <= 0) continue;
      const sx = ((R[0] * dx + R[1] * dy + R[2] * dz) / vz) * foc - X; if (sx > 24 || sx < -24) continue; const sy = ((R[3] * dx + R[4] * dy + R[5] * dz) / vz) * foc - Y; if (sy > 24 || sy < -24) continue;
      const m = this.M[i] / 1000 + 2.5 * Math.log10(dx * dx + dy * dy + dz * dz + 1e-18) - 5; if (m > lim) continue;
      const p = Math.hypot(sx, sy), s = p + (m - this.su.mRef.value) * 3.5; if (s < bs) { bs = s; best = i; bp = p; }
    }
    if (best < 0 || bp > 24) return null;
    return { target: this.starTarget(best), px: bp };
  }
  starTarget(i) {
    if (i === 0) return this.engine.targets.get('sun') ?? null;
    let t = this.made.get(i); if (t) return t;
    const M = this.M[i] / 1000, bv = this.B[i] / 1000, T = Math.round(bvToT(bv)), L = 10 ** (-0.4 * (M + bolCorr(T) - 4.74)), R = Math.sqrt(L) * (5772 / T) ** 2, d = Math.hypot(this.P[i * 3], this.P[i * 3 + 1], this.P[i * 3 + 2]), hip = this.H[i];
    const kind = R > 60 && L > 5e3 ? '超巨星' : R > 7 ? '巨星' : R < 0.03 ? '白矮星' : T < 3900 ? '红矮星' : '恒星', nm = hip ? `HIP ${hip}` : `恒星 #${i}`;
    t = this.#target({ i, cn: nm, en: '', sub: kind, al: [], R, T, L, d, m: M + 5 * Math.log10(d) - 5, M, sp: '', pr: 20, desc: `HYG 星表中的一颗${kind === '红矮星' ? '' : spDesc(T)}${kind}，距太阳 ${ly(d)}。温度由色指数 B−V=${bv.toFixed(2)} 推得，半径由光度与温度估算。` });
    this.made.set(i, t); t.layer = 'stars'; return t;
  }
}
