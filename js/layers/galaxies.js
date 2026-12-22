// 真实星系巡天：2MRS（全天，4.3 万）+ SDSS 主样本（68 万）+ 亮红星系/BOSS（40 万）+ 类星体（25 万）+ 线性理论引力流线。
// 数据与处理见 docs/SOURCES.galaxies.md，脚本 tools/data_galaxies.py。
import * as THREE from 'three';
import { MPC, KPC, clamp, smoothstep, redshiftAt, lookbackGyr } from '../core/frames.js';
import { POINT, SPRITE } from '../core/glsl.js';
import { SpriteQuads, SPRITE_VERT, SPRITE_FRAG, farMag, readBin, unquant } from '../galaxy/SpriteQuads.js';

const CAT = ['', 'NGC ', 'IC ', 'UGC ', 'M', 'UGCA '];
const lyStr = (mpc) => { const v = mpc * 3.26156e6; return v >= 1e8 ? `${(v / 1e8).toPrecision(3)} 亿光年` : `${Math.round(v / 1e4)} 万光年`; };
const add = { transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending, glslVersion: THREE.GLSL3 };
// —— 曝光控制：按径向分布估计各壳层在屏幕上的列密度，超过目标亮度时压低单点亮度 ——
const NB = 24, LB = (i) => 2 ** (4 + ((i + 0.5) * 10) / NB);
const EXPO = `uniform float ex[${NB}];float expo(vec3 p){float x=clamp(log2(max(length(p),1.))-4.,0.,9.98)*${(NB / 10).toFixed(2)}-.5;int i=int(clamp(floor(x),0.,${NB - 2}.));return mix(ex[i],ex[i+1],clamp(x-float(i),0.,1.));}`;
function exposure(out, hist, d, focal, area, mean, target, sky, pts) {
  for (let i = 0; i < NB; i++) {
    const b = LB(i) * 0.6; let c = 0;
    for (let j = i; j < NB; j++) { const r = LB(j), e = Math.max(d, r * 0.8) / focal; c += (hist[j] / (6.2832 * r * r * sky * Math.sqrt(1 - Math.min(0.96, (b * b) / (r * r))))) * e * e; }
    out[i] = 1 / (1 + (c * pts * area * mean) / target);
  }
}
const rnd = (i) => { const x = Math.sin(i * 12.9898 + 4.1414) * 43758.5453; return x - Math.floor(x); };

export default class Galaxies {
  id = 'galaxies'; unit = MPC;
  options = [
    { key: 'tmrs', label: '2MRS 星系', type: 'toggle', default: true, hint: '2MASS 红移巡天：全天约 4.3 万个近邻星系的真实位置' },
    { key: 'sdss', label: 'SDSS 星系', type: 'toggle', default: true, hint: '斯隆数字巡天：约 109 万个光谱星系，两个扇形是望远镜看过的天区' },
    { key: 'qso', label: '类星体', type: 'toggle', default: true, hint: 'SDSS 光谱类星体 25 万个，最远红移超过 6' },
    { key: 'flow', label: '引力流线', type: 'toggle', default: true, hint: '由 2MRS 按线性理论重建（示意）：星系被引向何方。蓝白＝拉尼亚凯亚流域，暖色＝流域之外' },
    { key: 'marks', label: '结构标注', type: 'toggle', default: true, hint: '星系团、超团、长城、空洞与类星体的名称' },
  ];
  on = { tmrs: true, sdss: true, qso: true, flow: true, marks: true };

  visibility(f) {
    return smoothstep(21.35, 22.5, Math.max(f.logD, f.logR)) * (1 - smoothstep(26.95, 27.3, f.logD));
  }

  async load(engine) {
    this.engine = engine; const L = engine.loader;
    const [buf, atlas, tg, heroes] = await Promise.all([L.bin('data/galaxies_2mrs.bin', 697000), L.texture('textures/galaxies_atlas.jpg', { srgb: false, sizeHint: 160000 }), L.json('data/galaxies_targets.json'), L.json('data/localgroup_heroes.json')]);
    atlas.minFilter = THREE.LinearMipmapLinearFilter; this.atlas = atlas; this.tg = tg;
    this.#build2mrs(readBin(buf), heroes); this.#buildVoids(tg.filter((t) => t.k === 'void'));
    // 其余数据后台加载，不挡住首屏
    this.later = (async () => {
      await new Promise((r) => setTimeout(r, 50));
      const idle = () => new Promise((r) => setTimeout(r, 30));              // 分段执行，给手势留出响应时间
      await L.bin('data/galaxies_flow.bin', 693000).then((b) => this.#buildFlow(readBin(b)));
      await idle(); this.sdss = await L.bin('data/galaxies_sdss.bin', 5484000).then((b) => this.#buildSdss(readBin(b)));
      await idle(); this.boss = await L.bin('data/galaxies_boss.bin', 3221000).then((b) => this.#buildSdss(readBin(b)));
      await idle(); await L.bin('data/galaxies_qso.bin', 1750000).then((b) => this.#buildQso(readBin(b)));
    })().catch((e) => console.error('巡天数据加载失败', e));
  }

  // —— 2MRS ——
  #build2mrs(h, heroes) {
    const n = this.n = h.n, P = this.P = unquant(h.pos, h.R); this.h = h;
    const N = this.N = new Int8Array(n * 4), hero = new Map(heroes.filter((x) => x.code).map((x) => [x.code, x])); this.heroAt = new Map();
    const Rk = this.Rk = new Float32Array(n), v = new THREE.Vector3(), a = new THREE.Vector3(), b = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0), xx = new THREE.Vector3(1, 0, 0);
    const A = new Uint8Array(n * 4), B = new Uint8Array(n * 4);
    for (let i = 0; i < n; i++) {
      const H = hero.get(h.code[i]); let isH = 0;
      if (H) { P[i * 3] = H.p[0] / 1e3; P[i * 3 + 1] = H.p[1] / 1e3; P[i * 3 + 2] = H.p[2] / 1e3; isH = 255; this.heroAt.set(i, H.id); }
      Rk[i] = 0.5 * 300 ** (h.size[i] / 255);
      // 盘面法向：由观测轴比定倾角，绕视线的方位角随机
      v.set(P[i * 3], P[i * 3 + 1], P[i * 3 + 2]).normalize(); a.crossVectors(Math.abs(v.y) < 0.95 ? up : xx, v).normalize(); b.crossVectors(v, a);
      const q = h.ba[i] / 255, ci = Math.sqrt(clamp((q * q - 0.04) / 0.96, 0, 1)), si = Math.sqrt(1 - ci * ci), ph = rnd(i) * 6.2832;
      for (let k = 0; k < 3; k++) N[i * 4 + k] = 127 * (-ci * v.getComponent(k) + si * (Math.cos(ph) * a.getComponent(k) + Math.sin(ph) * b.getComponent(k)));
      N[i * 4 + 3] = isH ? 127 : 0;
      A[i * 4] = h.cell[i]; A[i * 4 + 1] = h.size[i]; A[i * 4 + 2] = h.lum[i]; A[i * 4 + 3] = h.dens[i];
      B[i * 4] = h.type[i]; B[i * 4 + 1] = rnd(i + 0.5) * 255;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(P, 3)); g.setAttribute('aN', new THREE.BufferAttribute(N, 4, true)); g.setAttribute('aA', new THREE.BufferAttribute(A, 4)); g.setAttribute('aB', new THREE.BufferAttribute(B, 4));
    this.u2 = { atlas: { value: this.atlas }, fade: { value: 1 }, focal: { value: 1 }, pr: { value: 1 }, dref: { value: 1 }, gain: { value: 1 }, hero: { value: 1 }, big: { value: 40 }, small: { value: 1 }, mag: { value: 1 }, cp: { value: 1 }, nb: { value: 1 }, ex: { value: new Float32Array(NB).fill(1) } };
    const m = new THREE.ShaderMaterial({
      ...add, uniforms: this.u2,
      vertexShader: `${SPRITE_VERT}${POINT}${EXPO}
in vec4 aN,aA,aB;uniform float fade,focal,pr,dref,gain,hero,big,small,mag,cp,nb;out vec4 vM;out vec3 vE,vC;out float vCell,vMix;
vec3 typeColor(float t){ // t=-6..11：红序（椭圆/透镜）→ 蓝云（晚型旋涡/不规则）
  vec3 a=vec3(1.,.70,.42),b=vec3(1.,.84,.64),c=vec3(.74,.84,1.),d=vec3(.52,.72,1.);
  return t<0.?mix(a,b,smoothstep(-4.,0.,t)*.5):t<4.?mix(mix(a,b,.6),c,t/4.):mix(c,d,clamp((t-4.)/5.,0.,1.));}
void main(){
  vec4 v=modelViewMatrix*vec4(position,1.);gl_Position=projectionMatrix*v;float D=length(v.xyz),L=aA.z/255.,de=aA.w/255.;
  float R=.0005*mag*pow(300.,aA.y/255.),t=2.*R*focal/D;                  // 真实角直径（像素）
  float k=clamp(dref/D,.012,2.6);
  float lum=exp2((L-.62)*9.);                                         // 约 L^0.75
  float mn=pr*small*(1.15+1.35*clamp(lum,0.,2.6)*min(1.,k))*mix(.85,1.25,de);
  float g,px=max(t,mn);
  vMix=smoothstep(3.5*pr,9.*pr,t);
  float cue=pow(k,cp);
  float far=(.10+.42*min(lum,3.))*cue*mix(.28,2.3,smoothstep(.25,.85,de))*gain*expo(position);
  float near=1.15*nb*(1.-smoothstep(big*.75,big,t));
  float s=mix(far*(px>mn*1.01?mn*mn/(px*px)*2.:1.),near,vMix);
  if(aN.w>.5)s*=hero;
  vC=mix(typeColor(aB.x/14.-6.),vec3(1.),vMix)*s*fade;
  vCell=aA.x;discFrame(normalize((viewMatrix*vec4(aN.xyz,0.)).xyz),-normalize(v.xyz),vCell,vM,vE);
  gl_PointSize=min(px,big*1.3);if(s*fade<.002)gl_Position=vec4(2,2,2,1);
}`,
      fragmentShader: `${SPRITE_FRAG}
in vec4 vM;in vec3 vE,vC;in float vCell,vMix;out vec4 o;
void main(){vec2 v=vec2(gl_PointCoord.x*2.-1.,1.-gl_PointCoord.y*2.);float r=dot(v,v);if(r>1.)discard;
 float k=1.-r;vec3 c=vec3(k*k);if(vMix>.01)c=mix(c,galaxySprite(v,vM,vE,vCell),vMix);o=vec4(c*vC,1.);}`,
    });
    this.p2 = new THREE.Points(g, m); this.p2.frustumCulled = false; this.root.add(this.p2);
    this.quads = new SpriteQuads(this.atlas, 72); this.root.parent.add(this.quads.mesh); this.near = []; this.scanT = 0;
  }

  // 空洞的极淡轮廓（球面剪影，始终正对相机），属于“结构标注”
  #buildVoids(v) {
    const P = [], A = [], S = []; for (const t of v) for (let i = 0; i < 120; i++) for (const j of [i, i + 1]) { const a = (j / 120) * 6.28319; P.push(...t.p); A.push(Math.cos(a), Math.sin(a), t.R, i % 2); S.push(...t.show); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(P), 3)); g.setAttribute('aA', new THREE.BufferAttribute(new Float32Array(A), 4)); g.setAttribute('aS', new THREE.BufferAttribute(new Float32Array(S), 2));
    this.uV = { fade: { value: 0 }, D: { value: 24 } };
    this.voids = new THREE.LineSegments(g, new THREE.ShaderMaterial({ ...add, uniforms: this.uV, vertexShader: `in vec4 aA;in vec2 aS;uniform float fade,D;out float vA;
void main(){vec4 c=modelViewMatrix*vec4(position,1.);float L=length(c.xyz),s=aA.z/L;float w=smoothstep(aS.x-.15,aS.x+.25,D)*(1.-smoothstep(aS.y-.25,aS.y+.1,D))*fade*(1.-aA.w);vA=.075*w;
 if(s>.95||w<.01){gl_Position=vec4(2,2,2,1);return;}vec3 n=c.xyz/L,r=normalize(cross(vec3(0,1,0),n)),u=cross(n,r);gl_Position=projectionMatrix*vec4(c.xyz-n*aA.z*s+(r*aA.x+u*aA.y)*aA.z*sqrt(1.-s*s),1.);}`,
      fragmentShader: `in float vA;out vec4 o;void main(){o=vec4(vec3(.55,.70,.95)*vA,1.);}` })); this.voids.frustumCulled = false; this.root.add(this.voids);
  }
  #cloud(h, R, frag, vert, uniforms, colName, col) {
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(unquant(h.pos, R), 3)); g.setAttribute(colName, new THREE.BufferAttribute(col, 2, true));
    const p = new THREE.Points(g, new THREE.ShaderMaterial({ ...add, uniforms, vertexShader: vert, fragmentShader: frag })); p.frustumCulled = false; p.visible = false; p.n = h.n; this.root.add(p); return p;
  }
  #buildSdss(h) {
    const c = new Uint8Array(h.n * 2); for (let i = 0; i < h.n; i++) { c[i * 2] = h.red[i]; c[i * 2 + 1] = h.dens[i]; }
    const uS = { fade: { value: 0 }, pr: { value: 1 }, dref: { value: 1 }, gain: { value: 1 }, ex: { value: new Float32Array(NB).fill(1) } };
    const c0 = this.#cloud(h, h.R, `${SPRITE} in vec3 vC;out vec4 o;void main(){o=vec4(vC*softDot(gl_PointCoord),1.);}`, `
${EXPO}in vec2 aC;uniform float fade,pr,dref,gain;out vec3 vC;
void main(){vec4 v=modelViewMatrix*vec4(position,1.);gl_Position=projectionMatrix*v;float D=length(v.xyz),de=aC.y,k=clamp(dref/D,.05,2.2);
 vec3 c=aC.x<.5?mix(vec3(.46,.66,1.),vec3(.96,.92,.92),aC.x*2.):mix(vec3(.96,.92,.92),vec3(1.,.66,.38),aC.x*2.-1.);
 float s=mix(.14,3.0,smoothstep(.22,.88,de));gl_PointSize=pr*clamp(1.45+.55*smoothstep(.4,.9,de)+1.1*(k-1.),1.35,3.4);
 vC=c*s*pow(k,1.15)*gain*fade*expo(position);if(fade*k<.004)gl_Position=vec4(2,2,2,1);}`, uS, 'aC', c); c0.u = uS; c0.hist = h.hist; return c0;
  }
  #buildQso(h) {
    const c = new Uint8Array(h.n * 2); for (let i = 0; i < h.n; i++) { c[i * 2] = h.lum[i]; c[i * 2 + 1] = rnd(i) * 255; }
    this.uQ = { fade: { value: 0 }, pr: { value: 1 }, dref: { value: 1 }, gain: { value: 1 }, ex: { value: new Float32Array(NB).fill(1) } };
    this.qso = this.#cloud(h, h.R, `${SPRITE} in vec3 vC;out vec4 o;void main(){float s=starDot(gl_PointCoord);o=vec4(vC*s,1.);}`, `
${EXPO}in vec2 aC;uniform float fade,pr,dref,gain;out vec3 vC;
void main(){vec4 v=modelViewMatrix*vec4(position,1.);gl_Position=projectionMatrix*v;float D=length(v.xyz),k=clamp(dref/D,.05,2.);
 vec3 c=mix(vec3(.50,.68,1.),vec3(.86,.93,1.),aC.y);gl_PointSize=pr*(1.7+1.5*aC.x*min(k,1.3));vC=c*(.35+1.5*aC.x*aC.x)*pow(k,1.1)*gain*fade*expo(position);if(fade<.004)gl_Position=vec4(2,2,2,1);}`, this.uQ, 'aC', c); this.qso.hist = h.hist;
  }

  // 折角大于约 5° 的地方用 Catmull–Rom 细分，近看也平滑
  #smooth(P, h) {
    const out = [], cnt = new Uint16Array(h.n), spd = []; let v = 0;
    for (let l = 0; l < h.n; l++) {
      const c = h.cnt[l], at = (i, k) => P[(v + clamp(i, 0, c - 1)) * 3 + k];
      for (let i = 0; i < c; i++) {
        out.push(at(i, 0), at(i, 1), at(i, 2)); spd.push(h.spd[v + i]); cnt[l]++; if (i === c - 1) break;
        let turn = 1; for (const j of [i, i + 1]) { let d = 0, a = 0, b = 0; for (let k = 0; k < 3; k++) { const x = at(j, k) - at(j - 1, k), y = at(j + 1, k) - at(j, k); d += x * y; a += x * x; b += y * y; } if (a > 0 && b > 0) turn = Math.min(turn, d / Math.sqrt(a * b)); }
        const m = turn > 0.996 ? 1 : turn > 0.975 ? 2 : turn > 0.9 ? 3 : 5;
        for (let s = 1; s < m; s++) { const t = s / m, t2 = t * t, t3 = t2 * t; for (let k = 0; k < 3; k++) { const a = at(i - 1, k), b = at(i, k), e = at(i + 1, k), f = at(i + 2, k); out.push(0.5 * (2 * b + (e - a) * t + (2 * a - 5 * b + 4 * e - f) * t2 + (3 * b - a - 3 * e + f) * t3)); } spd.push(h.spd[v + i] + (h.spd[v + i + 1] - h.spd[v + i]) * t); cnt[l]++; }
      }
      v += c;
    }
    return { P: new Float32Array(out), cnt, spd, verts: spd.length };
  }
  // —— 引力流线：每段一个实例化窄带，亮点沿弧长流向汇聚处 ——
  #buildFlow(h) {
    const { P, cnt, spd, verts } = this.#smooth(unquant(h.pos, h.R), h), S = verts - h.n, a = new Float32Array(S * 3), b = new Float32Array(S * 3), s = new Float32Array(S * 4), q = new Uint8Array(S * 4); let o = 0, v = 0;
    for (let l = 0; l < h.n; l++) {
      const c = cnt[l]; let len = 0; const cum = [0];
      for (let i = 1; i < c; i++) { const k = (v + i) * 3; len += Math.hypot(P[k] - P[k - 3], P[k + 1] - P[k - 2], P[k + 2] - P[k - 1]); cum.push(len); }
      const sd = rnd(l) * 255;
      for (let i = 0; i < c - 1; i++, o++) {
        const k = (v + i) * 3; for (let j = 0; j < 3; j++) { a[o * 3 + j] = P[k + j]; b[o * 3 + j] = P[k + 3 + j]; }
        s[o * 4] = cum[i]; s[o * 4 + 1] = cum[i + 1]; s[o * 4 + 2] = len; s[o * 4 + 3] = rnd(l + 0.3) * 97;
        q[o * 4] = h.in[l] * 255; q[o * 4 + 1] = spd[v + i]; q[o * 4 + 2] = spd[v + i + 1]; q[o * 4 + 3] = sd;
      }
      v += c;
    }
    const g = new THREE.InstancedBufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([0, -1, 0, 1, -1, 0, 1, 1, 0, 0, 1, 0]), 3)); g.setIndex([0, 1, 2, 0, 2, 3]);
    g.setAttribute('iA', new THREE.InstancedBufferAttribute(a, 3)); g.setAttribute('iB', new THREE.InstancedBufferAttribute(b, 3)); g.setAttribute('iS', new THREE.InstancedBufferAttribute(s, 4)); g.setAttribute('iQ', new THREE.InstancedBufferAttribute(q, 4, true)); g.instanceCount = S;
    this.uF = { fade: { value: 0 }, px: { value: new THREE.Vector2() }, w: { value: 1.4 }, t: { value: 0 }, dref: { value: 1 } };
    this.flow = new THREE.Mesh(g, new THREE.ShaderMaterial({
      ...add, side: THREE.DoubleSide, uniforms: this.uF, vertexShader: `
in vec3 iA,iB;in vec4 iS,iQ;uniform vec2 px;uniform float w,t,dref,fade;out vec3 vC;out float vX,vS;out vec2 vP;
void main(){vec4 va=modelViewMatrix*vec4(iA,1.),vb=modelViewMatrix*vec4(iB,1.);float nz=-dref*.02;
 if(va.z>nz&&vb.z>nz){gl_Position=vec4(2,2,2,1);return;}
 if(va.z>nz)va=mix(va,vb,(nz-va.z)/(vb.z-va.z));if(vb.z>nz)vb=mix(vb,va,(nz-vb.z)/(va.z-vb.z));
 vec4 a=projectionMatrix*va,b=projectionMatrix*vb;vec2 d=(b.xy/b.w-a.xy/a.w)*px;float l=length(d);d=l>1e-3?d/l:vec2(1,0);
 vec4 c=position.x<.5?a:b;c.xy+=vec2(-d.y,d.x)*position.y*(w*.5+.6)/px*c.w;gl_Position=c;vX=position.y*(w*.5+.6);
 vS=mix(iS.x,iS.y,position.x);float sp=mix(iQ.y,iQ.z,position.x),D=length(position.x<.5?va.xyz:vb.xyz),k=clamp(dref/D,.15,1.8),u=vS/iS.z;
 vec3 col=mix(vec3(1.,.55,.30)*.78,vec3(.50,.74,1.),iQ.x);
 vC=col*(.30+1.1*sp)*pow(k,1.3)*fade*smoothstep(0.,.35,u)*mix(.16,1.,smoothstep(0.,52.,iS.z-vS));vP=vec2(iS.w,iS.z);}`,
      fragmentShader: `
in vec3 vC;in float vX,vS;in vec2 vP;uniform float w,t;out vec4 o;
void main(){float e=clamp(w*.5+.6-abs(vX),0.,1.);
 float f=fract((vS-t*5.5+vP.x)/46.);float p=pow(f,7.);        // 每 46 Mpc 一颗拖尾亮点
 o=vec4(vC*e*(.42+2.6*p),1.);}`,
    })); this.flow.frustumCulled = false; this.flow.visible = false; this.flow.renderOrder = 3; this.root.add(this.flow);
  }

  update(f, cam) {
    const D = f.logD, d = Math.max(f.d / MPC, 1.2), pr = f.pr, fade = this.fade, pts = f.quality.points, u = this.u2; this.frameD = D;
    // 2MRS：越退越远时让位给 SDSS，但保留近域的骨架
    this.p2.visible = this.on.tmrs; const lg = this.engine.layer('localgroup');
    u.fade.value = fade * (1 - 0.5 * smoothstep(25.9, 26.6, D)); u.focal.value = f.focal; u.pr.value = pr; u.dref.value = d; u.big.value = 34 * pr;
    u.gain.value = 0.95 * 10 ** (-0.55 * Math.max(0, D - 24.45)) * (1 + 1.6 * (1 - smoothstep(23.4, 24.4, D))); u.mag.value = farMag(D); u.nb.value = 1 + 0.7 * smoothstep(22.8, 23.4, D) * (1 - smoothstep(24.0, 24.6, D)); u.cp.value = 0.46 + 0.79 * smoothstep(23.4, 24.5, D); u.small.value = 1 - 0.30 * smoothstep(24.6, 25.8, D); u.hero.value = lg?.ready && lg.enabled ? 1 - smoothstep(0.1, 0.6, lg.fade) : 1;
    exposure(u.ex.value, this.h.hist, d, f.focal, 1.8 * pr * pr, 0.9 * u.gain.value, 0.20, 0.9, 1);
    this.p2.geometry.setDrawRange(0, Math.floor(this.n * Math.max(0.6, pts)));
    const sets = this.sets ??= [['sdss', 24.2, 24.95, 0.24, 0.24], ['boss', 24.9, 25.6, 0.30, 0.20]];
    for (const [key, a, b, g, target] of sets) {
      const c = this[key]; if (!c) continue; const s = c.u, v = fade * smoothstep(a, b, D); c.visible = this.on.sdss && v > 0.003; if (!c.visible) continue;
      s.fade.value = v; s.pr.value = pr; s.dref.value = d; s.gain.value = g; exposure(s.ex.value, c.hist, d, f.focal, 1.0 * pr * pr, g * 0.9, target, 0.2, pts); c.geometry.setDrawRange(0, Math.floor(c.n * pts));
    }
    if (this.qso) {
      const s = this.uQ, v = fade * smoothstep(25.3, 26.0, D); this.qso.visible = this.on.qso && v > 0.003;
      if (this.qso.visible) { s.fade.value = v; s.pr.value = pr; s.dref.value = d; s.gain.value = 0.55; exposure(s.ex.value, this.qso.hist, d, f.focal, 0.6 * pr * pr, 0.35, 0.24, 0.2, pts); this.qso.geometry.setDrawRange(0, Math.floor(this.qso.n * pts)); }
    }
    if (this.flow) {
      const s = this.uF, v = fade * smoothstep(24.05, 24.35, D) * (1 - smoothstep(24.86, 25.36, D)); this.flow.visible = this.on.flow && v > 0.003;
      s.fade.value = v * 0.17; s.px.value.set(f.w * pr / 2, f.h * pr / 2); s.w.value = 1.05 * pr; s.t.value = f.t; s.dref.value = d;
    }
    this.voids.visible = this.on.marks; this.uV.fade.value = fade; this.uV.D.value = D;
    this.#nearQuads(f, d);
  }
  // 屏幕上足够大的 2MRS 星系改用方片（点精灵有尺寸上限，且中心出屏会消失）
  #nearQuads(f, d) {
    const u2 = this.u2;
    const q = this.quads, r = this.root.position, x = r.x, y = r.y, z = r.z; q.begin();
    if (!this.on.tmrs || f.logD > 23.9) { q.end(); return; }
    const P = this.P, foc = f.focal, thr = 25 * f.pr, mag = farMag(f.logD);
    if (f.t > this.scanT) {
      this.scanT = f.t + 0.12; const near = this.near; near.length = 0;
      for (let i = 0, k = 0; i < this.n; i++, k += 3) { const a = P[k] + x, b = P[k + 1] + y, c = P[k + 2] + z, D2 = a * a + b * b + c * c, t = 0.002 * mag * this.Rk[i] * foc; if (t * t > thr * thr * 0.7 * D2) near.push(i); }
      if (near.length > 72) near.sort((a, b) => this.Rk[b] - this.Rk[a]);
    }
    const guest = this.engine.layer('localgroup')?.guestIndex ?? -1, gf = this.engine.layer('localgroup')?.guestFade ?? 0, hero = this.u2.hero.value;
    for (const i of this.near) {
      const k = i * 3, a = P[k] + x, b = P[k + 1] + y, c = P[k + 2] + z, D = Math.sqrt(a * a + b * b + c * c), t = (0.002 * mag * this.Rk[i] * foc) / D;
      let g = smoothstep(thr, thr * 1.36, t) * 1.15 * u2.nb.value * this.fade * (this.N[i * 4 + 3] ? hero : 1); if (i === guest) g *= 1 - gf;
      this.nv ??= [0, 0, 0]; for (let j = 0; j < 3; j++) this.nv[j] = this.N[i * 4 + j] / 127;
      q.add(a, b, c, (mag * this.Rk[i]) / 1e3, this.nv, this.h.cell[i], g, null);
    }
    q.end();
  }

  // —— 目标与拾取 ——
  targets() {
    const vis = () => this.on.marks;
    return this.tg.map((t) => {
      const p = t.p.map((v) => v * MPC), big = t.k === 'structure' || t.k === 'void', R = t.R * MPC, kpc = t.k === 'galaxy' || t.k === 'quasar' || t.k === 'burst';
      return { id: t.id, name: t.n, en: t.en, sub: t.sub, alias: [t.sub, t.id], kind: t.k, pos: p, radius: kpc ? 20 * KPC : big ? R * 0.04 : R * 0.12, minD: kpc ? 30 * MPC : R * (big ? 0.5 : 0.35), viewLogD: kpc ? 25.7 : Math.log10(R * (big ? 3.4 : 5)), show: t.show, priority: t.pr, visible: vis, desc: t.desc, facts: t.facts, origin: 'observed' };
    });
  }
  name(i) {
    const c = this.h.code[i], k = c >>> 28, m = c & 0xfffffff; if (k === 6) return `ESO ${Math.floor(m / 1000)}-${m % 1000}`; if (k) return CAT[k] + m;
    return `2MRS #${i + 1}`;
  }
  pick(x, y, f) {
    if (!this.on.tmrs || f.logD > 25.9) return null;
    const P = this.P, e = this.engine, c = f.cam.map((v) => v / MPC), q = f.quat, foc = e.focal, cx = e.w / 2, cy = e.h / 2, dref = Math.max(f.d / MPC, 1.2); let best = -1, bs = 1e9, bp = 0;
    // 旋转矩阵（世界→相机）
    const m = this.rm ??= new THREE.Matrix4(); m.makeRotationFromQuaternion(q).transpose(); const M = m.elements;
    for (let i = 0, k = 0; i < this.n; i++, k += 3) {
      const a = P[k] - c[0], b = P[k + 1] - c[1], g = P[k + 2] - c[2], z = -(M[2] * a + M[6] * b + M[10] * g); if (z <= 0 || z > dref * 6) continue;
      const sx = cx + ((M[0] * a + M[4] * b + M[8] * g) / z) * foc - x, sy = cy - ((M[1] * a + M[5] * b + M[9] * g) / z) * foc - y, r = Math.hypot(sx, sy), px = Math.max(0, r - (this.Rk[i] / 1e3 / z) * foc); if (px > 22) continue;
      const s = px + 5 * Math.log2(1 + z / dref) - this.h.lum[i] / 40; if (s < bs) { bs = s; best = i; bp = px; }
    }
    if (best < 0) return null; const hid = this.heroAt.get(best), ht = hid && e.targets.get(hid);
    return { target: ht ?? this.tempTarget(best), px: bp };
  }
  tempTarget(i) {
    const P = this.P, h = this.h, r = Math.hypot(P[i * 3], P[i * 3 + 1], P[i * 3 + 2]), z = redshiftAt(r), T = h.type[i] / 14 - 6, nm = this.name(i), R = this.Rk[i], MK = -(h.lum[i] / 255) * 12 - 16;
    const ty = T < -3.5 ? 'E' : T < -0.5 ? 'S0' : T < 1.5 ? 'Sa' : T < 3.5 ? 'Sb' : T < 5.5 ? 'Sc' : T < 8 ? 'Scd' : 'Irr', cn = { E: '椭圆星系', S0: '透镜状星系', Irr: '不规则星系' }[ty] ?? `旋涡星系（约 ${ty} 型）`;
    return { id: `2mrs-${i}`, name: nm, sub: '2MRS 星系', kind: 'galaxy', layer: 'galaxies', pos: [P[i * 3] * MPC, P[i * 3 + 1] * MPC, P[i * 3 + 2] * MPC], radius: R * KPC, minD: R * 0.6 * KPC, priority: 10, origin: 'observed',
      gal: { index: i, type: ty, R, normal: [0, 1, 2].map((k) => this.N[i * 4 + k] / 127), seed: 100 + (i % 9973), cell: h.cell[i] },
      desc: '2MASS 红移巡天（2MRS）中的一个真实星系。位置、距离与大小来自观测；近看时的旋臂等细节按其形态类型生成，仅作示意。',
      facts: [['共动距离', lyStr(r)], ['对应红移', `z ≈ ${z.toFixed(4)}`], ['光行时间', `${(lookbackGyr(z) * 10).toPrecision(3)} 亿年`], ['形态', cn], ['K 波段绝对星等', MK.toFixed(1)], ['半径', `约 ${(R * 0.326156).toPrecision(2)} 万光年`]] };
  }
  setOption(k, v) { this.on[k] = v; }
}
