// 银河系图层：GalaxyVolume 体渲染 + 真实星团/恒星形成区 + 著名星云近景 + 人马座 A* 与 S 星。
import * as THREE from 'three';
import { KPC, PC, LY, clamp, smoothstep, radecToWorld } from '../core/frames.js';
import { GalaxyVolume, noise3D } from '../galaxy/GalaxyVolume.js';
import { MW, ARMS, mwParams, betaToWorld, armRadius } from '../galaxy/milkywayModel.js';
import { NEBULAE, NEB_VERT, NEB_BLEND, nebulaMaterial } from '../galaxy/nebulae.js';
import { starColor } from './stars.js';

const U = (value) => ({ value }), K = PC / KPC, D = Math.PI / 180;
const ADD = { transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending };
const RG = 1.27e10;                                     // 人马座 A* 史瓦西半径（430 万太阳质量），米
const GC = [MW.R0 * KPC, 0, 0];

// —— 着色器 ——
// 星点通用：相对亮度 aL（线性光度，1=典型）、参考距离 refD；与距离平方成反比
const CLOUD_VERT = /* glsl */`attribute vec3 color;attribute float aL;uniform float pr,fade,refD,scale,gain;varying vec3 vC;
void main(){vec4 v=modelViewMatrix*vec4(position*scale,1.);gl_Position=projectionMatrix*v;float d=max(length(v.xyz),1e-12);
 float e=pow(aL*refD*refD/(d*d),.72)*gain;if(e<.006||v.z>0.){gl_Position=vec4(2.,2.,2.,1.);gl_PointSize=0.;return;}
 float s=1.6*pr,px=min(s*pow(max(e,1.),.34),9.*pr);gl_PointSize=px*1.5;vC=color*min(e*s*s/(px*px),5.)*fade;}`;
const CLOUD_FRAG = /* glsl */`varying vec3 vC;void main(){vec2 q=gl_PointCoord*2.-1.;float r=dot(q,q);if(r>1.)discard;gl_FragColor=vec4(vC*exp(-r*5.)*(1.-r)*1.5,1.);}`;
// 伴随相机、无限平铺的盘面场星：位置取模，按星系密度贴图加权
const FIELD_VERT = /* glsl */`precision highp sampler2D;attribute vec3 color;attribute float aL;uniform float pr,fade,L,refD,ext,R;uniform vec3 cam,camGal;uniform sampler2D map;varying vec3 vC;
void main(){vec3 o=(fract(position-cam)-.5)*L;vec4 v=viewMatrix*vec4(o,1.);gl_Position=projectionMatrix*v;float d=length(o);
 vec3 g=(camGal+o)/R;vec4 m=textureLod(map,g.xz/(2.*ext)+.5,1.);m*=m;float r=length(g.xz);
 float h=.022*(1.+.4*r);float den=(.20+m.g*3.+m.r*2.6*step(.55,fract(aL*17.)))*exp(-r/.33)*2.2/pow(cosh(min(abs(g.y)/h,9.)),1.6)+.9*exp(-length(g*vec3(1.,1.6,1.))*9.);
 float keep=step(fract(aL*7.31+position.x*3.7),den*1.4);
 float e=pow(aL*refD*refD/(d*d+1e-12),.72)*keep*smoothstep(.5,.34,d/L)*smoothstep(.0,.03,d/L);
 if(e<.008||v.z>0.){gl_Position=vec4(2.,2.,2.,1.);gl_PointSize=0.;return;}
 float s=1.55*pr,px=min(s*pow(max(e,1.),.34),6.*pr);gl_PointSize=px*1.5;vC=color*min(e*s*s/(px*px),3.)*fade;}`;
// 星团/恒星形成区的整体光斑
const OBJ_VERT = /* glsl */`attribute vec3 color;attribute float aR,aK;uniform float focal,pr,fade;uniform vec3 on;varying vec3 vC;
void main(){vec4 v=modelViewMatrix*vec4(position,1.);gl_Position=projectionMatrix*v;float z=-v.z;float px=aR*focal/max(z,1e-9);float mn=2.3*pr;float s=clamp(px,mn,7.*pr);float w=aK<.5?on.x:aK<1.5?on.y:on.z;
 float near=1.-smoothstep(10.*pr,40.*pr,px);if(z<0.||w*near<.01){gl_Position=vec4(2.,2.,2.,1.);gl_PointSize=0.;return;}gl_PointSize=s*1.5;vC=color*fade*w*near*(px<mn?.45+.55*px/mn:1.);}`;
const BH_FRAG = /* glsl */`precision highp float;precision highp sampler3D;in vec2 ndc;out vec4 o;uniform vec2 tanF;uniform sampler3D noi;uniform float t,fade,steps;uniform mat3 rot;uniform vec3 ro;
// 长度单位=史瓦西半径。光子轨迹：a = -1.5 h² r / r^5；吸积流为几何厚、光学薄（类似 EHT 模型）
vec4 flow(vec3 p,vec3 v,float ds){float r=length(p.xz),R=length(p),H=.15*r+.02,y=p.y/H;if(abs(y)>2.2||r>15.)return vec4(0);float e=exp(-y*y);
 float dens=e*smoothstep(1.7,3.1,R)*pow(max(R,2.)/3.,-1.7)*smoothstep(15.,8.,r);
 float om=.62/pow(max(r,1.6),1.5),a=atan(p.z,p.x)-t*om*1.4;                                      // 开普勒较差自转
 vec3 u=vec3(cos(a)*r,p.y*1.6,sin(a)*r);float n=textureLod(noi,u*.075,0.).r*.6+textureLod(noi,u*.19+.4,0.).g*.6;
 float sh=smoothstep(.30,.95,n);dens*=.18+1.9*sh*sh;
 float b=sqrt(clamp(.5/(max(r,2.)-.9),0.,.55));vec3 w=vec3(-p.z,0.,p.x)/max(r,.01)*b;             // 多普勒增亮与引力红移
 float g=sqrt(max(1.-1./max(R,1.02),0.))*sqrt(1.-b*b)/(1.+dot(w,v));float D=pow(max(g,0.),2.7);
 float T=pow(max(R,2.)/3.,-.55)*g;vec3 c=mix(vec3(1.,.24,.05),vec3(1.,.62,.28),clamp(T*1.1-.15,0.,1.));c=mix(c,vec3(1.,.90,.76),clamp(T*1.2-.75,0.,1.));
 return vec4(c*dens*D*ds*.62,dens*ds*.20);}
void main(){vec3 v=normalize(rot*vec3(ndc*tanF,-1.));float tc=-dot(ro,v);vec3 pc=ro+v*tc;float rq=length(pc);if(rq>17.||tc<-17.)discard;
 vec3 p=ro+v*max(length(ro)-18.,0.),h=cross(p,v);float h2=dot(h,h);vec3 C=vec3(0);float T=1.;bool cap=false;int n=int(steps);
 for(int i=0;i<140;i++){if(i>=n)break;float r2=dot(p,p),r=sqrt(r2);if(r<1.01){cap=true;break;}if(r>19.&&dot(p,v)>0.)break;
  float ds=clamp((r-.9)*.13,.035,.75);vec4 f=flow(p,v,ds);C+=T*f.rgb;T*=exp(-f.a);v+=-1.5*h2*p/(r2*r2*r)*ds;p+=v*ds;}
 if(cap)T=0.;float w=smoothstep(17.,12.,rq);o=vec4(C*fade*w,mix(1.,T,w*fade));}`;
const NEB_COMP = /* glsl */`uniform sampler2D t;uniform vec2 ts;varying vec2 vUv;void main(){vec4 a=texture2D(t,vUv)*.5+.125*(texture2D(t,vUv+ts*vec2(1,1))+texture2D(t,vUv+ts*vec2(-1,1))+texture2D(t,vUv+ts*vec2(1,-1))+texture2D(t,vUv+ts*vec2(-1,-1)));gl_FragColor=a;}`;

function rng(a) { return () => { a = (a + 0x6d2b79f5) >>> 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const sph = (r, R) => { const c = R() * 2 - 1, p = R() * 6.2831853, s = Math.sqrt(1 - c * c); return [r * s * Math.cos(p), r * c, r * s * Math.sin(p)]; };
const cloudGeo = (n, gen) => { const p = new Float32Array(n * 3), c = new Float32Array(n * 3), l = new Float32Array(n); for (let i = 0; i < n; i++) { const o = gen(i); p.set(o.p, i * 3); c.set(o.c, i * 3); l[i] = o.l; } const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(p, 3)); g.setAttribute('color', new THREE.BufferAttribute(c, 3)); g.setAttribute('aL', new THREE.BufferAttribute(l, 1)); return g; };

export default class MilkyWay {
  id = 'milkyway'; unit = KPC;
  options = [
    { key: 'arms', label: '旋臂标注', type: 'toggle', default: true, hint: '标出旋臂走向（Reid 等 2019 年的视差测量拟合，远侧为外推）' },
    { key: 'neb', label: '星云', type: 'toggle', default: true },
    { key: 'clusters', label: '真实星团与恒星形成区', type: 'toggle', default: true, hint: '盖亚疏散星团、球状星团与甚长基线干涉测得视差的恒星形成区' },
  ];
  on = { arms: true, neb: true, clusters: true };

  async load(engine) {
    const [obj, gcs, ss] = await Promise.all([engine.loader.bin('data/milkyway_objects.bin', 52704), engine.loader.json('data/milkyway_globulars.json'), engine.loader.json('data/milkyway_sstars.json')]);
    this.gcs = gcs; this.v = new THREE.Vector3();
    const g = this.g = new GalaxyVolume(mwParams()); this.root.add(g.object); await g.initAsync(engine.renderer);
    // 真实星团：疏散（按年龄着色）、球状、恒星形成区（脉泽视差）
    const a = new Float32Array(obj), n = a.length / 6, p = new Float32Array(n * 3), c = new Float32Array(n * 3), r = new Float32Array(n), k = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const o = i * 6, ty = a[o + 4], age = a[o + 5]; p.set(a.subarray(o, o + 3), i * 3); r[i] = Math.max(a[o + 3], 3) * K * (ty === 1 ? 2.2 : 1.6); k[i] = ty;
      const s = ty === 1 ? [0.62, 0.48, 0.30] : ty === 2 ? [0.80, 0.26, 0.30] : (() => { const T = starColor(clamp(13500 - (age - 6.6) * 3300, 5400, 13500), 1.4), b = 0.55 - 0.13 * (age - 7); return T.map((v) => v * clamp(b, 0.16, 0.6)); })(); c.set(s, i * 3);
    }
    const og = new THREE.BufferGeometry(); og.setAttribute('position', new THREE.BufferAttribute(p, 3)); og.setAttribute('color', new THREE.BufferAttribute(c, 3)); og.setAttribute('aR', new THREE.BufferAttribute(r, 1)); og.setAttribute('aK', new THREE.BufferAttribute(k, 1));
    this.ou = { focal: U(1), pr: U(1), fade: U(1), on: U(new THREE.Vector3(1, 1, 1)) };
    this.objs = new THREE.Points(og, new THREE.ShaderMaterial({ uniforms: this.ou, vertexShader: OBJ_VERT, fragmentShader: CLOUD_FRAG, ...ADD })); this.objs.frustumCulled = false; this.root.add(this.objs);
    // 场星（两级边长交叉淡化）
    const R = rng(5), T = [3300, 3900, 4600, 5400, 6200, 7600, 9500, 14000, 22000];
    const fg = cloudGeo(26000, () => { const u = R(), i = Math.min(8, Math.floor(R() * R() * 9.5)); return { p: [R(), R(), R()], c: starColor(T[i], 1.3), l: Math.min(0.10 / (u + 0.004) ** 0.85, 9) }; });
    this.fields = [0, 1].map(() => { const u = { pr: U(1), fade: U(0), L: U(1), refD: U(1), ext: g.u.ext, R: U(MW.R), cam: U(new THREE.Vector3()), camGal: U(new THREE.Vector3()), map: g.u.map }; const m = new THREE.Points(fg, new THREE.ShaderMaterial({ uniforms: u, vertexShader: FIELD_VERT, fragmentShader: CLOUD_FRAG, ...ADD })); m.frustumCulled = false; this.scene.add(m); return m; });
    // 球状星团与疏散星团近景（共用几何，画最近的几个）
    const gg = cloudGeo(16000, () => { const u = R() * 0.985, x = 0.62 * Math.sqrt(1 / (u ** (-2 / 3) - 1 + 1e-6)), q = R(), hb = q > 0.90, rgb = q < 0.12; return { p: sph(Math.min(x * 0.9, 9), R), c: starColor(hb ? 9500 : rgb ? 4100 : 5000 + 1400 * R(), 1.25), l: rgb ? 3 + 9 * R() * R() : hb ? 2.2 : 0.12 + 0.5 * R() * R() }; });
    const cg = cloudGeo(700, () => { const q = R(), x = 0.55 * Math.sqrt(1 / ((R() * 0.97) ** (-2 / 3) - 1 + 1e-6)); return { p: sph(Math.min(x, 4) * 0.6, R), c: starColor(q < 0.04 ? 3900 : q < 0.5 ? 14000 + 9000 * R() : 6500 + 4000 * R(), 1.3), l: 0.15 + 14 * R() ** 7 }; });
    const mk = (geo) => { const u = { pr: U(1), fade: U(0), refD: U(1), scale: U(1), gain: U(1) }; const m = new THREE.Points(geo, new THREE.ShaderMaterial({ uniforms: u, vertexShader: CLOUD_VERT, fragmentShader: CLOUD_FRAG, ...ADD })); m.frustumCulled = false; m.visible = false; m.renderOrder = 4; this.root.add(m); return m; };
    this.gcCloud = mk(gg); this.ocClouds = [mk(cg), mk(cg)]; this.nsc = mk(gg);
    this.ocs = NEBULAE.filter((q) => ['hii', 'trif', 'ring', 'oc'].includes(q.type)).map((q) => ({ p: q.pc.map((v) => v * K), r: q.r * K * (q.type === 'oc' ? 0.8 : 0.42) }));
    this.gcp = gcs.map((q) => ({ p: q.p, r: Math.max(q.r, 1.5) * K, id: q.id }));
    // 星云
    this.nebs = NEBULAE.filter((q) => q.type !== 'oc' && q.type !== 'none').map((q) => ({ ...q, p: q.pc.map((v) => v * K), rk: q.r * K, mat: null })); this.nscene = new THREE.Scene(); this.ncam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1); this.nq = new THREE.PlaneGeometry(2, 2);
    this.ncomp = new THREE.Mesh(this.nq, new THREE.ShaderMaterial({ uniforms: { t: U(null), ts: U(new THREE.Vector2()) }, vertexShader: 'varying vec2 vUv;void main(){vUv=position.xy*.5+.5;gl_Position=vec4(position.xy,0.,1.);}', fragmentShader: NEB_COMP, depthTest: false, depthWrite: false, transparent: true, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.SrcAlphaFactor })); this.ncomp.frustumCulled = false; this.ncomp.renderOrder = 3; this.ncomp.visible = false; this.scene.add(this.ncomp);
    // 旋臂标注线
    const lp = [], la = []; this.armT = [];
    for (const arm of ARMS) { const b0 = arm.nodes[0][0], b1 = arm.nodes[arm.nodes.length - 1][0], m = Math.ceil((b0 - b1) / 2); let prev = null; for (let i = 0; i <= m; i++) { const u = i / m, b = b0 + (b1 - b0) * u, q = betaToWorld(b, armRadius(arm, b)); if (prev && i % 3) { lp.push(...prev, ...q); const e = smoothstep(0, 0.08, u) * smoothstep(1, 0.9, u); la.push(e, e); } prev = q; } }
    const ag = new THREE.BufferGeometry(); ag.setAttribute('position', new THREE.Float32BufferAttribute(lp, 3)); ag.setAttribute('aA', new THREE.Float32BufferAttribute(la, 1));
    this.armL = new THREE.LineSegments(ag, new THREE.ShaderMaterial({ uniforms: { fade: U(0) }, vertexShader: 'attribute float aA;varying float a;void main(){a=aA;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}', fragmentShader: 'uniform float fade;varying float a;void main(){gl_FragColor=vec4(vec3(.55,.72,.9)*fade*a,1.);}', ...ADD })); this.armL.frustumCulled = false; this.armL.renderOrder = 6; this.root.add(this.armL);
    // 太阳位置标记
    this.sun = new THREE.Points(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0], 3)), new THREE.ShaderMaterial({ uniforms: { pr: U(1), fade: U(0) }, vertexShader: 'uniform float pr;void main(){gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);gl_PointSize=15.*pr;}', fragmentShader: 'uniform float fade;void main(){vec2 q=gl_PointCoord*2.-1.;float r=length(q);if(r>1.)discard;gl_FragColor=vec4(vec3(1.,.82,.45)*(exp(-r*r*40.)*2.5+.55*exp(-(r-.72)*(r-.72)*123.))*fade,1.);}', ...ADD })); this.sun.frustumCulled = false; this.sun.renderOrder = 7; this.root.add(this.sun);
    this.#center(ss);
  }

  // —— 银心：黑洞阴影、S 星及其轨道 ——
  #center(ss) {
    this.gc = new THREE.Group(); this.scene.add(this.gc);
    this.bhMat = new THREE.RawShaderMaterial({ glslVersion: THREE.GLSL3, uniforms: { rect: U(new THREE.Vector4()), tanF: U(new THREE.Vector2()), rot: U(new THREE.Matrix3()), ro: U(new THREE.Vector3(0, 0, 50)), noi: U(noise3D()), t: U(0), fade: U(1), steps: U(120) }, vertexShader: NEB_VERT, fragmentShader: BH_FRAG, transparent: true, depthTest: false, depthWrite: false, ...NEB_BLEND });
    this.bhMesh = new THREE.Mesh(this.nq, this.bhMat); this.bhMesh.frustumCulled = false; this.bhMesh.renderOrder = 99; this.tilt = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(-0.10, 0, 0.20));
    // 天球切平面基：N、E 与视线方向（世界坐标）
    const ra = 266.4168 * D, de = -29.0078 * D, w = (v) => { const l = Math.hypot(...v); return radecToWorld(Math.atan2(v[1], v[0]) / D, Math.asin(v[2] / l) / D, l); };
    const E = w([-Math.sin(ra), Math.cos(ra), 0]), Nn = w([-Math.sin(de) * Math.cos(ra), -Math.sin(de) * Math.sin(ra), Math.cos(de)]), Z = w([Math.cos(de) * Math.cos(ra), Math.cos(de) * Math.sin(ra), Math.sin(de)]);
    const asec = (MW.R0 * 1000 * PC * D) / 3600; this.sst = ss.map(([name, a, e, i, O, om, tp, P]) => {
      const cO = Math.cos(O * D), sO = Math.sin(O * D), co = Math.cos(om * D), so = Math.sin(om * D), ci = Math.cos(i * D), si = Math.sin(i * D), A = a * asec;
      const v = (x, y, z) => [0, 1, 2].map((k) => (Nn[k] * x + E[k] * y + Z[k] * z) * A);
      return { name, e, tp, P, p: v(cO * co - sO * so * ci, sO * co + cO * so * ci, so * si), q: v(-cO * so - sO * co * ci, -sO * so + cO * co * ci, co * si) };
    });
    const S = this.scale0 = asec * 0.4, lp = [], lc = []; // 轨道局部单位
    for (const o of this.sst) { let prev; for (let k = 0; k <= 160; k++) { const q = this.#kepler(o, (k / 160) * 2 * Math.PI, S); if (prev) { lp.push(...prev, ...q); const b = o.name === 'S2' ? [0.9, 0.62, 0.30] : [0.20, 0.30, 0.46]; lc.push(...b, ...b); } prev = q; } }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(lp, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(lc, 3));
    this.orb = new THREE.LineSegments(g, new THREE.ShaderMaterial({ uniforms: { fade: U(1) }, vertexShader: 'attribute vec3 color;varying vec3 c;void main(){c=color;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}', fragmentShader: 'uniform float fade;varying vec3 c;void main(){gl_FragColor=vec4(c*fade,1.);}', ...ADD })); this.orb.frustumCulled = false; this.gc.add(this.orb);
    const sg = new THREE.BufferGeometry(); this.sp = new Float32Array(this.sst.length * 3); sg.setAttribute('position', new THREE.BufferAttribute(this.sp, 3));
    this.spts = new THREE.Points(sg, new THREE.ShaderMaterial({ uniforms: { fade: U(1), pr: U(1) }, vertexShader: 'uniform float pr;varying float a;void main(){a=1.;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);gl_PointSize=11.*pr;}', fragmentShader: 'uniform float fade;void main(){vec2 q=gl_PointCoord*2.-1.;float r=dot(q,q);if(r>1.)discard;gl_FragColor=vec4((vec3(.62,.76,1.)*exp(-r*7.)*.6+vec3(.95,.97,1.)*exp(-r*40.)*2.2)*(1.-r)*fade,1.);}', ...ADD })); this.spts.frustumCulled = false; this.gc.add(this.spts);
    this.gc.scale.setScalar(S / KPC);
  }
  #kepler(o, E, S = 1) { const x = (Math.cos(E) - o.e) / S, y = (Math.sqrt(1 - o.e * o.e) * Math.sin(E)) / S; return [o.p[0] * x + o.q[0] * y, o.p[1] * x + o.q[1] * y, o.p[2] * x + o.q[2] * y]; }
  #anom(o, jd) { const yr = 2000 + (jd - 2451545) / 365.25; let M = (((yr - o.tp) / o.P) % 1) * 2 * Math.PI, E = M + o.e * Math.sin(M); for (let i = 0; i < 9; i++) E -= (E - o.e * Math.sin(E) - M) / (1 - o.e * Math.cos(E)); return E; }

  /** 由“离太阳多远”决定：近处让位给 stars 的真实天空照片，远处淡出为一个光点 */
  visibility(f) { return smoothstep(17.9, 18.8, f.logR) * (1 - smoothstep(22.6, 23.2, Math.max(f.logD, f.logR))); }
  setOption(k, v) { this.on[k] = v; }

  update(f, cam) {
    const o = this.root.position, F = this.fade, g = this.g, d = f.d / KPC, pr = Math.max(f.pr, 0.8);
    // 从盘内看按真实星空压低曝光，飞出盘面后逐渐提亮
    const out = smoothstep(18.6, 20.6, Math.max(f.logD, Math.log10(Math.abs(f.cam[1]) + 1) - 0.35)); const gcr = Math.hypot(f.cam[0] - GC[0], f.cam[1], f.cam[2]) / KPC;
    const eye = 0.19 / (1 + 5 * Math.exp(-gcr / 0.7)); g.gain = eye * (1 - out) + out;
    // 与 localgroup 的银河系精灵交接：屏幕半径（CSS 像素，R=17.5 kpc）22→45 之间互补淡化；对方读取的是 layer.fade，所以这里不改 this.fade
    const FV = F * smoothstep(22, 45, (17.5 / Math.max(Math.hypot(MW.R0 + o.x, o.y, o.z), 1e-9)) * (f.focal / f.pr));
    g.viewDist = d; g.update(f, cam, this.v.set(MW.R0 + o.x, o.y, o.z), FV);
    // 点云光斑
    const ou = this.ou; ou.focal.value = f.focal; ou.pr.value = pr; const near = smoothstep(18.2, 19.2, f.logD), far = 1 - smoothstep(20.2, 20.9, f.logD) * 0.92; ou.fade.value = FV * 0.9; ou.on.value.set(near * far, near * (1 - smoothstep(21.6, 22.3, f.logD) * 0.7), near * far); this.objs.visible = this.on.clusters && near > 0.01;
    // 场星
    const lv = Math.log2(clamp(d * 9, 0.06, 7)), k0 = Math.floor(lv), t = lv - k0, fa = F * 0.7 * (1 - smoothstep(20.3, 21.0, f.logD)) * smoothstep(18.4, 19.4, Math.max(f.logD, f.logR - 0.6));
    this.fields.forEach((m, i) => { const L = 2 ** (k0 + i + 1), u = m.material.uniforms, w = i ? t : 1 - t; m.visible = fa * w > 0.01 && g.ready; u.fade.value = fa * w; u.L.value = L; u.refD.value = Math.max(d, L * 0.10) * 0.55; u.pr.value = pr; const c = u.cam.value; c.set((f.cam[0] / KPC / L) % 1, (f.cam[1] / KPC / L) % 1, (f.cam[2] / KPC / L) % 1); u.camGal.value.set(-(MW.R0 + o.x), -o.y, -o.z); m.geometry.setDrawRange(0, 26000 * f.quality.points); });
    // 近处的星团
    this.#clouds(f, d, pr);
    // 标注
    const aa = F * smoothstep(20.1, 20.6, f.logD) * (1 - smoothstep(21.7, 22.2, f.logD)); this.armA = (this.armA ?? 0) + ((this.on.arms ? 1 : 0) - (this.armA ?? 0)) * Math.min(1, f.dt * 5);
    this.armL.visible = aa * this.armA > 0.01; this.armL.material.uniforms.fade.value = aa * this.armA * 0.20;
    const sf = F * smoothstep(19.6, 20.3, f.logD) * (1 - smoothstep(22.2, 22.8, f.logD)); this.sun.visible = sf > 0.01; this.sun.material.uniforms.fade.value = sf; this.sun.material.uniforms.pr.value = pr;
    // 银心
    const c = [(GC[0] - f.cam[0]) / KPC, -f.cam[1] / KPC, -f.cam[2] / KPC], dc = Math.hypot(...c) * KPC, lc = Math.log10(dc), sp = (RG / dc) * f.focal;
    this.bhA = F * smoothstep(0.12, 0.5, sp); this.bhC = c;
    const s2 = smoothstep(17.0, 16.2, lc) * F; this.gc.visible = s2 > 0.01;
    if (this.gc.visible) { this.gc.position.set(...c); for (let i = 0; i < this.sst.length; i++) this.sp.set(this.#kepler(this.sst[i], this.#anom(this.sst[i], f.jd), this.scale0), i * 3); this.spts.geometry.attributes.position.needsUpdate = true; this.spts.material.uniforms.fade.value = s2 * smoothstep(12.2, 13.2, lc); this.spts.material.uniforms.pr.value = pr; this.orb.material.uniforms.fade.value = s2 * 0.42 * smoothstep(12.2, 13.6, lc); }
    const ns = smoothstep(18.9, 18.0, lc) * smoothstep(13.0, 14.5, lc), nu = this.nsc.material.uniforms; this.nsc.visible = ns > 0.01; if (ns > 0.01) { this.nsc.position.set(MW.R0, 0, 0); nu.scale.value = 4 * K; nu.refD.value = Math.max(d, 0.4 * K) * 0.8; nu.fade.value = ns * F; nu.pr.value = pr; nu.gain.value = 0.8; }
    this.#nebulae(f, cam);
  }
  #clouds(f, d, pr) {
    const cx = f.cam[0] / KPC, cy = f.cam[1] / KPC, cz = f.cam[2] / KPC, foc = f.focal, near = (list, k) => { const s = []; for (const q of list) { const x = Math.hypot(q.p[0] - cx, q.p[1] - cy, q.p[2] - cz), px = (q.r / Math.max(x, 1e-12)) * foc; if (px > 5 * pr) s.push([px, q, x]); } return s.sort((a, b) => b[0] - a[0]).slice(0, k); };
    const set = (m, s, n) => { m.visible = !!s && this.on.clusters; if (!m.visible) return; const [px, q, x] = s, u = m.material.uniforms; m.position.set(...q.p); u.scale.value = q.r; u.refD.value = Math.max(x, q.r * 0.6) * 0.8; u.pr.value = pr; u.fade.value = this.fade * smoothstep(5 * pr, 22 * pr, px); u.gain.value = clamp(px / (60 * pr), 0.25, 1) * n; };
    set(this.gcCloud, near(this.gcp, 1)[0], 1.25); const oc = near(this.ocs, 2); this.ocClouds.forEach((m, i) => set(m, oc[i], 1.8));
  }
  /** 相机坐标系下的包围球 → NDC 矩形；不可见返回 null */
  #rect(x, y, z, R, cam, tx, ty) {
    const q = cam.quaternion, D = Math.hypot(x, y, z), v = this.v.set(x, y, z).applyQuaternion(this._qi.set(-q.x, -q.y, -q.z, q.w)), zc = -v.z; if (zc < -R) return null; if (D < R * 1.3 || zc < R * 1.2) return [-1, -1, 2, 2];
    const s = (R / Math.sqrt(D * D - R * R)) * (D / zc) ** 2 * 1.05, X = v.x / zc / tx, Y = v.y / zc / ty, x0 = clamp(X - s / tx, -1, 1), x1 = clamp(X + s / tx, -1, 1), y0 = clamp(Y - s / ty, -1, 1), y1 = clamp(Y + s / ty, -1, 1);
    return x1 <= x0 || y1 <= y0 ? null : [x0, y0, x1 - x0, y1 - y0];
  }
  #nebulae(f, cam) {
    const act = (this.nact ??= []); act.length = 0; const ty = Math.tan((cam.fov * Math.PI) / 360), tx = ty * cam.aspect; this.nt = [tx, ty]; this._qi ??= new THREE.Quaternion();
    this.bhR = this.bhA > 0.01 ? this.#rect(...this.bhC, (17 * RG) / KPC, cam, tx, ty) : null;
    if (this.on.neb) for (const n of this.nebs) {
      const x = n.p[0] - f.cam[0] / KPC, y = n.p[1] - f.cam[1] / KPC, z = n.p[2] - f.cam[2] / KPC, D = Math.hypot(x, y, z), px = (n.rk / D) * f.focal; if (px < 4 * f.pr) continue;
      const rc = this.#rect(x, y, z, n.rk * 1.37, cam, tx, ty); if (!rc) continue; n.D = D; n.px = px; n.rc = rc; n.rel = [-x / n.rk, -y / n.rk, -z / n.rk]; act.push(n);
    }
    if (act.length > 5) { act.sort((a, b) => b.px - a.px); act.length = 5; } act.sort((a, b) => b.D - a.D);
  }
  prepass(r, f, cam) {
    this.g.prepass(r, f, cam); const act = this.nact, bh = !!this.bhR; this.ncomp.visible = act.length > 0 || bh; if (!this.ncomp.visible) return;
    const s = (bh ? 0.72 : 0.56) * clamp(f.quality.scale + 0.15, 0.6, 1) * (f.quality.mode === 'low' ? 0.7 : 1), w = Math.max(16, Math.round(f.w * f.pr * s)), h = Math.max(16, Math.round(f.h * f.pr * s)); let dirty = bh;
    if (!this.nrt || this.nrt.width !== w || this.nrt.height !== h) { this.nrt?.dispose(); this.nrt = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter }); dirty = true; }
    // 视角没变就不重算
    const sig = this.nsig ??= new Float64Array(8), q = cam.quaternion, now = [f.cam[0], f.cam[1], f.cam[2], q.x, q.y, q.z, this.fade, act.length]; for (let i = 0; i < 8; i++) if (sig[i] !== now[i]) { sig[i] = now[i]; dirty = true; }
    if (dirty) {
      const ch = this.nscene.children; ch.length = 0; const m = (this._m4 ??= new THREE.Matrix4()).makeRotationFromQuaternion(q);
      act.forEach((n, i) => {
        if (!n.mat) { n.mat = nebulaMaterial(n.type, n.seed); n.mesh = new THREE.Mesh(this.nq, n.mat); n.mesh.frustumCulled = false; }
        const u = n.mat.uniforms; u.rect.value.set(...n.rc); u.tanF.value.set(...this.nt); u.rot.value.setFromMatrix4(m); u.ro.value.set(...n.rel); u.pix.value = (2 * this.nt[1]) / h; u.steps.value = Math.round((n.px > 80 * f.pr ? 44 : 22) * clamp(f.quality.scale, 0.5, 1)); u.fade.value = this.fade * smoothstep(4 * f.pr, 14 * f.pr, n.px) * (0.35 + 0.65 * smoothstep(30, 200, n.px / f.pr)); n.mesh.renderOrder = i; ch.push(n.mesh);
      });
      if (bh) { const u = this.bhMat.uniforms, c = this.bhC; u.rect.value.set(...this.bhR); u.tanF.value.set(...this.nt); u.rot.value.setFromMatrix4(m.premultiply(this.tilt)); u.ro.value.set(-c[0], -c[1], -c[2]).multiplyScalar(KPC / RG).applyMatrix4(this.tilt); u.t.value = f.t; u.fade.value = this.bhA; u.steps.value = Math.round(130 * clamp(f.quality.scale, 0.55, 1)); ch.push(this.bhMesh); }
      r.setRenderTarget(this.nrt); r.setClearColor(0, 1); r.clear(true, false, false); r.render(this.nscene, this.ncam);
    }
    const u = this.ncomp.material.uniforms; u.t.value = this.nrt.texture; u.ts.value.set(0.7 / w, 0.7 / h);
  }

  targets() {
    const kly = (r) => `${(r * 3261.56).toFixed(0)} 光年`, S = this, T = [
      { id: 'mw', name: '银河系', en: 'Milky Way', sub: '我们的星系', alias: ['银河', 'Galaxy'], kind: 'galaxy', pos: GC, radius: 15.3 * KPC, viewLogD: 21.08, minD: 1e19, show: [20.95, 23.4], priority: 95, origin: 'artistic', desc: '一个直径约 10 万光年的棒旋星系，含一千亿到四千亿颗恒星，太阳只是其中之一。中央是一根约 3 万光年长的恒星棒，数条旋臂由此盘绕而出。我们身在其中，从未有人拍到过它的全貌——这里的旋臂依据射电视差实测重建，远侧为推测。', facts: [['直径', '约 10 万光年'], ['恒星', '1000–4000 亿颗'], ['总质量', '约 1 万亿倍太阳（含暗物质）'], ['类型', '棒旋 SBbc'], ['自转', '太阳处约 236 km/s'], ['年龄', '约 130 亿年']] },
      { id: 'sgra', name: '人马座 A*', en: 'Sagittarius A*', sub: '银心超大质量黑洞', alias: ['Sgr A*', '银心黑洞', '黑洞'], kind: 'blackhole', pos: GC, radius: 2.6 * RG, minD: 9 * RG, viewLogD: Math.log10(30 * RG), show: [10.5, 20.9], priority: 80, origin: 'simulated', desc: '银河系中心的超大质量黑洞，质量约为太阳的 430 万倍，事件视界却只比水星轨道的五分之一略大。2022 年事件视界望远镜公布了它的首张照片；它周围的恒星被以每秒数千公里的速度甩动，由此证实其存在（2020 年诺贝尔物理学奖）。', facts: [['质量', '约 430 万倍太阳'], ['视界直径', '约 2500 万公里'], ['阴影视直径', '约 50 微角秒'], ['距离', '约 2.67 万光年']] },
      { id: 'sstars', name: 'S 星团', en: 'S-star cluster', sub: '绕黑洞飞驰的恒星', alias: ['S2', 'S0-2'], kind: 'cluster', pos: GC, radius: 3e14, minD: 5e13, viewLogD: 14.95, show: [14.0, 16.4], priority: 50, origin: 'observed', visible: (f) => f.logR > 20, desc: '贴着银心黑洞运行的数十颗年轻恒星，轨道来自近三十年的望远镜跟踪。橙色轨道是 S2：每 16 年绕行一圈，最近时只有 120 个天文单位，速度达光速的 2.5%。', facts: [['S2 周期', '16.0 年'], ['S2 近心距', '约 120 天文单位'], ['S2 最高速度', '约 7700 km/s']] },
      { id: 'mw-bulge', name: '银心与核球', en: 'Galactic Bulge', sub: '距我们 2.7 万光年', alias: ['银心', '核球', 'Galactic Center'], kind: 'region', pos: [MW.R0 * KPC, 0.25 * KPC, 0], radius: 1.8 * KPC, viewLogD: 20.35, show: [19.9, 21.35], priority: 66, origin: 'artistic', desc: '银河系的心脏：约一百亿颗以年老恒星为主的盒状/花生状核球，尘埃遮挡使我们几乎无法用可见光直接看到它，需要红外与射电望远镜。', facts: [['距离', '8.18 kpc（约 2.67 万光年）'], ['恒星质量', '约 150–200 亿倍太阳']] },
      { id: 'mw-bar', name: '银河系长棒', en: 'Galactic Bar', sub: '长约 3 万光年', alias: ['中央棒', '银棒'], kind: 'region', pos: betaToWorld(28, 3.6).map((v) => v * KPC), radius: 2.5 * KPC, viewLogD: 20.6, show: [20.2, 21.3], priority: 40, origin: 'artistic', desc: '横贯银心的恒星棒，与太阳—银心连线夹角约 28–30°，近端朝向我们的左侧（银经 l≈30°）。它像搅拌棒一样驱动气体流向银心并激起旋臂。', facts: [['半长', '约 5 kpc（1.6 万光年）'], ['倾角', '约 28–30°'], ['图案速度', '约 40 km/s/kpc']] },
      { id: 'sun-here', name: '太阳系在这里', en: 'You are here', sub: '本地臂内侧', alias: ['我们的位置', '太阳位置'], kind: 'marker', pos: [0, 0, 0], radius: 1e17, viewLogD: 19.6, show: [19.5, 22.2], priority: 90, origin: 'observed', desc: '太阳位于猎户臂（本地臂）内侧，距银心约 2.67 万光年，在银道面上方约 55 光年。它以约 236 km/s 绕银心运行，转一圈约 2.2 亿年——上一次在这个位置时，恐龙刚刚登场。', facts: [['银心距', '约 2.67 万光年'], ['公转速度', '约 236 km/s'], ['银河年', '约 2.2 亿年']] },
    ];
    const AD = { norma: [-30, '从棒端附近发出的内侧旋臂，向外可能与外臂相连。'], outer: [40, '可见盘外缘的旋臂，距银心约 11–13 千秒差距，恒星形成活动稀疏。'], sctcen: [-75, '银河系两条主要旋臂之一，从棒的近端发出，恒星密集。'], sgrcar: [-40, '太阳内侧的邻臂，礁湖、三叶、鹰状与船底座星云都坐落其上。'], local: [22, '太阳所在的旋臂段，长约 2 万多光年，猎户座大星云、昴星团和天鹅座恒星形成区都在这里。'], perseus: [60, '太阳外侧的主要旋臂，英仙座双星团与蟹状星云就在它附近。'], '3kn': [30, '环绕中央棒的近侧气体臂，因距银心约 3 千秒差距而得名，正以约 50 km/s 向外膨胀。'], '3kf': [205, '2008 年才被发现的对称伙伴，位于银心背面。'] };
    for (const a of ARMS) { const [b, desc] = AD[a.id], R = armRadius(a, b); T.push({ id: `arm-${a.id}`, name: a.name, en: a.en, kind: 'arm', alias: a.id === 'local' ? ['猎户臂', 'Orion Spur'] : [], pos: betaToWorld(b, R).map((v) => v * KPC), radius: a.width * KPC, viewLogD: 20.55, minD: 2e19, show: a.id.startsWith('3k') ? [20.3, 20.95] : [20.25, 21.75], priority: a.id === 'local' ? 48 : 44, visible: () => S.on.arms, desc, origin: 'observed', facts: [['标注处银心距', kly(R / 1)], ['依据', 'Reid 等 2019 年视差拟合']] }); }
    for (const n of NEBULAE) T.push({ ...n.target });
    const G = { 'NGC 5139': ['omegacen', '半人马座 ω', 'Omega Centauri', 'NGC 5139', 52, '银河系最大、最亮的球状星团，约一千万颗恒星挤在 150 光年内。它很可能是被银河系吞并的矮星系的残核，中心或藏有中等质量黑洞。', ['ω Cen']], 'NGC 104': ['47tuc', '杜鹃座 47', '47 Tucanae', 'NGC 104', 46, '全天第二亮的球状星团，核心极其致密，已发现数十颗毫秒脉冲星。', ['47 Tuc']], 'NGC 6205': ['m13', '武仙座大星团', 'Hercules Globular Cluster', 'M13', 48, '北天最壮观的球状星团，约 30 万颗古老恒星。1974 年阿雷西博望远镜向它发送了人类的问候，电波将在两万多年后抵达。', ['M13', 'NGC 6205']], 'NGC 6656': ['m22', 'M22 球状星团', 'Messier 22', 'NGC 6656', 32, '离地球最近的球状星团之一，位于人马座核球方向。', ['M22']], 'NGC 6121': ['m4', 'M4 球状星团', 'Messier 4', 'NGC 6121', 32, '距离仅约 7000 光年，就在心宿二旁边，拥有已知最古老的行星之一。', ['M4']], 'NGC 5272': ['m3', 'M3 球状星团', 'Messier 3', 'NGC 5272', 30, '含有数百颗变星，是研究最充分的球状星团之一。', ['M3']], 'NGC 5904': ['m5', 'M5 球状星团', 'Messier 5', 'NGC 5904', 28, '约 130 亿岁，银河系最古老的居民之一。', ['M5']], 'NGC 7078': ['m15', 'M15 球状星团', 'Messier 15', 'NGC 7078', 30, '核心已经坍缩，是银河系中心最致密的球状星团之一。', ['M15']], 'NGC 6397': ['ngc6397', 'NGC 6397', 'NGC 6397', '近邻球状星团', 26, '第二近的球状星团，约 7500 光年，核心可能聚集着数百颗大质量白矮星等致密天体。', []], 'NGC 2419': ['ngc2419', '星系际流浪者', 'Intergalactic Wanderer', 'NGC 2419', 30, '距我们约 27 万光年，远在大麦哲伦云之外，却仍被银河系引力牵着。', ['NGC 2419']], 'NGC 6341': ['m92', 'M92 球状星团', 'Messier 92', 'NGC 6341', 24, '武仙座中被 M13 掩盖光芒的古老星团，年龄约 130 亿年以上，是已知最古老的球状星团之一。', ['M92']] };
    for (const g of this.gcs) { const m = G[g.id], r = Math.max(g.r, 1.5) * PC; const base = { kind: 'cluster', pos: g.p.map((v) => v * KPC), radius: r * 2.2, viewLogD: Math.log10(r * 6), minD: r * 0.3, origin: 'observed', facts: [['类型', '球状星团'], ['距离', `${(g.d * 3261.56 / 1e4).toFixed(2)} 万光年`], ['银心距', `${(g.rgc * 3261.56 / 1e4).toFixed(2)} 万光年`], ['半光半径', `${(g.r * 3.2616).toFixed(0)} 光年`], ...(g.Mv ? [['绝对星等', g.Mv.toFixed(1)]] : []), ...(g.feh ? [['金属丰度', `[Fe/H] ${g.feh.toFixed(2)}`]] : [])] };
      T.push(m ? { ...base, id: m[0], name: m[1], en: m[2], sub: m[3], priority: m[4], desc: m[5], alias: [...new Set([...m[6], g.id, g.alt])].filter(Boolean), show: [16.5, m[4] > 40 ? 21.2 : 20.9] } : { ...base, id: 'gc-' + g.id.toLowerCase().replace(/\s+/g, ''), name: g.alt && /^M \d/.test(g.alt) ? g.alt.replace(' ', '') + ' 球状星团' : g.id, en: g.id, alias: [...new Set([g.id, g.alt])].filter(Boolean), priority: 8, desc: `银河系${g.rgc < 3.5 ? '核球区' : '晕中'}的一个球状星团，${g.Mv != null && g.Mv > -3 ? '极其暗淡，只剩几百到几千颗恒星' : '由数万至数百万颗约百亿岁的恒星组成'}，距太阳约 ${(g.d * 3261.56 / 1e4).toFixed(1)} 万光年。` }); }
    return T;
  }
}
