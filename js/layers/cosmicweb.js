// 宇宙网：真正的 N 体模拟（tools/sim_nbody.py）。
//   近景 盒 A（600 Mpc，周期平铺）→ 中景 盒 B（2400 Mpc）→ 远景 光锥点云 + 按时代分层的宇宙网球壳。
//   “宇宙演化”模式：盒 C（320 Mpc，68 万粒子 × 14 个快照，懒加载）。
import * as THREE from 'three';
import { MPC, smoothstep, clamp, ageGyr, redshiftAt } from '../core/frames.js';
import { POINT, SPRITE } from '../core/glsl.js';
import { LB, RFAR, VN, SUN_B, rng, makeMid, makeFar } from './cosmicweb_worker.js';

const LA = 600;
// 模拟晶格 → 世界坐标的固定旋转（避免周期边界与银道坐标轴对齐而看出重复）
const ROT = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(0.61, 1.13, 0.37));
const E = ROT.elements, R3 = new THREE.Matrix3().setFromMatrix4(ROT), R3T = R3.clone().transpose();
const toSim = (x, y, z) => [E[0] * x + E[1] * y + E[2] * z, E[4] * x + E[5] * y + E[6] * z, E[8] * x + E[9] * y + E[10] * z];
const toWorld = (x, y, z) => [E[0] * x + E[4] * y + E[8] * z, E[1] * x + E[5] * y + E[9] * z, E[2] * x + E[6] * y + E[10] * z];
const SUN_A = [0.437, 0.312, 0.655];
const fr = (x) => x - Math.floor(x);
const tick = () => new Promise((r) => setTimeout(r));

const COLOR = /* glsl */`
vec3 webColor(float t){ // t：0 空洞 … 0.5 纤维 … 1 星系团；冷 → 暖
  vec3 a=vec3(.20,.33,.60),b=vec3(.50,.62,.86),c=vec3(1.,.80,.56);
  return t<.55?mix(a,b,t/.55):mix(b,c,(t-.55)/.45);
}`;

const PT_VERT = /* glsl */`
${POINT}${COLOR}
attribute vec3 aP;attribute float aD;
uniform mat3 uR;uniform vec3 uC,uF,uCam;uniform float uL,focal,fade,uD,uSize,uFar,uGainN,uSlab,uEnd,uTap;uniform vec3 uMk;
varying vec3 c;
void main(){
  vec3 w;float k=1.,size=uSize;
  if(uFar>.5){ // 光锥点：以太阳为原点
    vec3 p=(aP-.5)*uL;w=uR*p-uCam;float r=length(p);
    size*=pow(max(r,600.)/3000.,.42);k=smoothstep(500.,1300.,r);
  }else{       // 周期盒：以焦点为中心取模
    vec3 s=fract(aP-uC+.5)-.5;k=1.-smoothstep(.62,1.,length(s)*2.);w=uR*s*uL+uF;
  }
  float rs=length(w+uCam);k*=mix(uMk.x,1.,smoothstep(uMk.y,uMk.z,rs));
  vec4 v=viewMatrix*vec4(w,0.);v.w=1.;gl_Position=projectionMatrix*v;
  float z=-v.z;if(z<=0.||k<.003){gl_Position=vec4(2.,2.,2.,1.);gl_PointSize=1.;c=vec3(0.);return;}
  k*=clamp((uEnd-float(gl_VertexID))/uTap,0.,1.);                       // 交叉淡化时少画点：点逐个淡入淡出，不跳变
  float t=clamp((aD-.27)/.52,0.,1.);
  float g;float px=size*(.8+.5*t)*focal/z;gl_PointSize=min(pointPx(px,1.7,g),14.);
  float q=(z/uD-1.)/uSlab;k*=smoothstep(.06,.4,z/uD)*(.07+.93*exp(-q*q)); // 焦平面附近增亮：抑制前后重叠，让网络清晰
  c=webColor(t)*(.16+.75*t+.7*t*t*t)*uGainN*g*k*fade;
}`;
const PT_FRAG = /* glsl */`${SPRITE}varying vec3 c;void main(){gl_FragColor=vec4(c*starDot(gl_PointCoord),1.);}`;

const FS = /* glsl */`varying vec2 vUv;void main(){vUv=position.xy*.5+.5;gl_Position=vec4(position.xy,0.,1.);}`;
const RAY = /* glsl */`
varying vec2 vUv;uniform mat3 uView;uniform vec2 uTan;
vec3 ray(){vec2 q=vUv*2.-1.;return normalize(uView*vec3(q*uTan,-1.));}`;

// 三维纹理里存的是对数密度；还原成 (ρ/ρ̄ − 阈值)，空洞即为 0
const DEC = /* glsl */`
float rA(float v){return .45*(exp2(v*8.637)-1.);}   // 盒 A：0.45 × 10^(2.6 v)
float rB(float v){return .60*(exp2(v*6.312)-1.);}   // 盒 B：0.60 × 10^(1.9 v)`;

// 弥散辉光：沿视线对密度投影（焦平面附近权重最高），再按投影平均归一并取对数——与科研可视化里的“对数投影密度图”相同。
// 盒 A 给出细纤维，盒 B 给出更大尺度的环境调制，因此看不出周期重复。
const VOL_FRAG = /* glsl */`
precision highp sampler3D;${RAY}${COLOR}${DEC}
uniform sampler3D uVA,uVB;uniform mat3 uRT;uniform vec3 uCA,uCB,uOA,uF,uCam,uFwd;uniform float uD,uGain,uWA,uWB,uHalf,uPixD,uThin,uMa,uLo;uniform vec3 uMk;
#define N 48
void main(){
  vec3 d=ray();float cf=dot(d,uFwd),acc=0.,W=0.;
  for(int i=0;i<N;i++){
    float u=(float(i)+.5)/float(N)*2.-1.,h=uHalf*u*(.28+.72*u*u),dz=uHalf*(.28+2.16*u*u)*2./float(N);   // 焦平面附近取样更密
    float t=(uD+h)/cf;vec3 p=d*t-uF,q=uRT*p;
    float g=h/uThin,m=dz/(1.+g*g)*(1.-u*u*u*u);W+=m;
    float r=1.,s=max(t*uPixD,dz*.55);
    if(uWA>0.){
      float a=uMa<1.?rA(textureLod(uVA,(q/${LA}.+uCA).zyx,clamp(log2(s/2.34),0.,5.)).r):0.;
      if(uMa>0.)a=mix(a,rA(textureLod(uVA,((uRT*(d*t+uCam))/${LA * 4}.+uOA).zyx,clamp(log2(s/9.36),0.,5.)).r),uMa);
      r*=mix(1.,a*1.9+.02,uWA);}
    if(uWB>0.)r*=mix(1.,rB(textureLod(uVB,(q/${LB}.+uCB).zyx,clamp(log2(s/9.375),0.,3.)).r)*2.3+.06,uWB);
    acc+=r*m*mix(uMk.x,1.,smoothstep(uMk.y,uMk.z,length(d*t+uCam)));
  }
  float y=clamp(log2(max(acc/W,1e-3)*uLo)/5.6,0.,1.);y=max(y-.09,0.)/.91;
  gl_FragColor=vec4(webColor(clamp(y*1.22,0.,1.))*(y*.12+y*y*.6+y*y*y*y*1.3)*uGain,1.);
}`;

// 远景：从外面看整个发光的宇宙。沿视线对“时代球面”（以我们为中心、半径 9.4 → 3.5 Gpc 的 30 层）积分前表面的密度投影，
// 每层亮度随恒星形成史与宇宙黎明变化。花纹固定在世界坐标里，转动时像一颗真实的球，不会闪烁。
// 整个可观测宇宙同框时，真实纤维不足一个像素：花纹用同一次模拟放大 4 → 16 倍示意（在介绍里注明）。
const NS = 30, SR0 = 9400, SR1 = 3500;
const SHELL_FRAG = /* glsl */`
precision highp sampler3D;${RAY}${COLOR}${DEC}
uniform sampler3D uVA,uVB;uniform mat3 uRT;uniform vec3 uCam,uOA,uOB;uniform float uGain,uPix,uMag,uAtt;
uniform float uS[${NS}];
float web(vec3 p,float m,float lod){return rA(textureLod(uVA,(p/(${LA}.*m)+uOA).zyx,clamp(lod-log2(2.34*m),0.,4.)).r)*1.9+.02;}
void main(){
  vec3 d=ray();float b=dot(uCam,d),cc=dot(uCam,uCam),q0=b*b-cc+${SR0}.*${SR0}.;gl_FragColor=vec4(0.,0.,0.,1.);
  if(q0<=0.||b>0.)return;
  float tn=max(-b-sqrt(q0),0.),acc=0.,L=1e-4,W=1e-4;
  for(int i=0;i<${NS};i++){
    float R=mix(${SR0}.,${SR1}.,float(i)/${NS - 1}.),q=b*b-cc+R*R;if(q<=0.)break;
    q=sqrt(q);float t=-b-q;if(t<=60.)continue;float nf=smoothstep(.10,.38,t/length(uCam));
    float mu=q/R,lod=log2(t*uPix/max(mu,.16));vec3 p=uRT*(uCam+d*t);
    float r=rB(textureLod(uVB,(p/${LB}.+uOB).zyx,clamp(lod-3.23,0.,3.)).r)*2.3;
    float g=0.;if(uMag<1.)g+=(1.-uMag)*web(p,4.,lod)*(.35+.65*r);if(uMag>0.)g+=uMag*web(p,16.,lod)*(.8+.2*r);
    float a=exp(-(t-tn)/uAtt)*nf,w=a*uS[i]*smoothstep(.02,.5,mu);
    acc+=g*w;L+=w;W+=a;
  }
  float y=clamp(log2(max(acc/L,1e-3)*2.9)/5.4,0.,1.);y=max(y-.05,0.)/.95;
  gl_FragColor.rgb=webColor(clamp(y*1.12,0.,1.))*(y*.14+y*y*.62+y*y*y*y*1.5)*min(L/W*2.2,1.5)*uGain;
}`;

// 演化：每个粒子按当时的局域密度取自适应核半径（同 SPH），累加成焦平面附近厚片的投影质量密度，再在合成时取对数上色。
const EVO_VERT = /* glsl */`
${POINT}
attribute vec3 aQ,aB;attribute vec4 aR0,aR1;
uniform mat3 uR;uniform vec3 uC,uF;uniform float uL,focal,uD,uS0,uK0,uK1,uD0,uD1,uT,uScale,uJit,uSlab;
varying float c;
float ub(float s){s*=127.;return (s<0.?s+256.:s)/255.;}               // 第 4 字节是无符号密度码
void main(){
  vec3 b=aB*uS0;vec3 u=aQ+mix(b*uD0+aR0.xyz*uK0,b*uD1+aR1.xyz*uK1,uT);
  u+=(fract(aQ*vec3(917.3,733.7,1181.9)+aB.zxy*37.)-.5)*uJit;          // 早期打散初始晶格的规则纹理
  vec3 s=fract(u-uC+.5)-.5;float k=1.-smoothstep(.42,.49,length(s));
  vec3 w=uR*s*uL*uScale+uF;vec4 v=viewMatrix*vec4(w,0.);v.w=1.;gl_Position=projectionMatrix*v;
  float z=-v.z;if(z<=0.||k<.003){gl_Position=vec4(2.,2.,2.,1.);gl_PointSize=1.;c=0.;return;}
  float rho=mix(ub(aR0.w),ub(aR1.w),uT)*4.-1.;                      // log10 ρ/ρ̄
  float h=clamp(7.2*exp2(-rho*1.107),2.1,7.6);                          // 核直径（Mpc）∝ ρ^(-1/3)
  float g,q=(z-uD)/(uSlab*uScale);gl_PointSize=min(pointPx(h*uScale*focal/z,1.7,g),40.);
  c=g/(h*h)*k*(.10+.90*exp(-q*q))*smoothstep(.02,.15,z/uD);
}`;
const EVO_FRAG = /* glsl */`${SPRITE}varying float c;void main(){gl_FragColor=vec4(c*starDot(gl_PointCoord));}`;
const EVO_COMP = /* glsl */`${COLOR}varying vec2 vUv;uniform sampler2D t;uniform float fade,uNorm;
void main(){float m=texture2D(t,vUv).r*uNorm,y=clamp(log2(1.+m*1.1)/5.6,0.,1.2);
gl_FragColor=vec4(webColor(clamp(y*1.25-.03,0.,1.))*(y*.10+y*y*.85+y*y*y*y*1.6)*1.6*fade,1.);}`;

const add = { transparent: true, depthWrite: false, depthTest: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, blendEquation: THREE.AddEquation };
const U = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, { value: v }]));
const v3 = () => new THREE.Vector3();

export default class CosmicWeb {
  id = 'cosmicweb'; unit = MPC; range = [24.5, 25.15, 28, 29];
  options = [
    { key: 'sim', label: '模拟宇宙网', type: 'toggle', default: true, hint: 'N 体模拟；中心约 3 亿光年内让位给真实星系巡天' },
    { key: 'glow', label: '纤维辉光', type: 'range', min: 0, max: 2, step: 0.05, default: 1 },
    { key: 'evolve', label: '宇宙演化', type: 'toggle', default: false, hint: '观看引力如何在 138 亿年里织出宇宙网（约 40 MB，首次打开时加载，边下边可播放）' },
    { key: 'age', label: '宇宙年龄', type: 'range', min: 0.1, max: 13.8, step: 0.01, default: 13.8, unit: '十亿年', needs: 'evolve' },
    { key: 'physical', label: '显示空间膨胀', type: 'toggle', default: false, hint: '按当时的真实尺度显示；关闭时为共动坐标', needs: 'evolve' },
  ];
  evolveReady = 0; evolve = false; age = 13.8; sim = true; glow = 1; physical = false;

  async load(engine) {
    this.engine = engine; const L = engine.loader, B = 6;
    const nearP = L.bin('data/web_near.bin', 1000000 * B), vbP = this.volume('textures/web_vol_b', 1.73e6), va = await vbP.then(() => this.volume('textures/web_vol_a', 1.4e6)), vb = await vbP, near = await nearP;
    this.near = this.points(this.unpack(near), LA, 0.75, 0);
    const { mid, far } = await this.sample(vb.image.data);
    this.mid = this.points(mid, LB, 3.4, 0); await tick(); this.far = this.points(far, RFAR * 2, 17, 1);
    this.pts = [this.near, this.mid, this.far];
    // 离屏弥散成分
    this.rt = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, format: THREE.RGBAFormat, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false, generateMipmaps: false });
    const tri = new THREE.BufferGeometry(); tri.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
    this.tri = tri; this.fsScene = new THREE.Scene(); this.fsCam = new THREE.Camera();
    const fs = (frag, uniforms) => { const m = new THREE.Mesh(tri, new THREE.ShaderMaterial({ vertexShader: FS, fragmentShader: frag, uniforms: { uView: { value: new THREE.Matrix3() }, uTan: { value: new THREE.Vector2() }, ...uniforms }, ...add })); m.frustumCulled = false; return m; };
    this.vol = fs(VOL_FRAG, U({ uVA: va, uVB: vb, uRT: R3T, uCA: v3(), uCB: v3(), uOA: new THREE.Vector3(...SUN_A), uF: v3(), uCam: v3(), uFwd: v3(), uThin: 1, uMa: 0, uLo: 3.5, uMk: v3(), uD: 1, uGain: 1, uWA: 1, uWB: 0, uHalf: 1, uPixD: 1 })); this.fsScene.add(this.vol);
    this.shell = fs(SHELL_FRAG, U({ uVA: va, uVB: vb, uRT: R3T, uCam: v3(), uOA: new THREE.Vector3(...SUN_A), uOB: new THREE.Vector3(...SUN_B), uGain: 1, uPix: 1, uMag: 0, uAtt: 1000, uS: Array.from({ length: NS }, (_, i) => { const z = redshiftAt(SR0 + ((SR1 - SR0) * i) / (NS - 1)); return (0.35 + (0.65 * (1 + z) ** 2.7) / (1 + ((1 + z) / 2.9) ** 5.6) / 5.6) * (1 - smoothstep(6.5, 10.5, z)); }) })); // Madau & Dickinson 2014 恒星形成史
    this.fsScene.add(this.shell);
    this.comp = new THREE.Mesh(tri, new THREE.ShaderMaterial({ vertexShader: FS, fragmentShader: 'varying vec2 vUv;uniform sampler2D t;uniform float fade;void main(){gl_FragColor=vec4(texture2D(t,vUv).rgb*fade,1.);}', uniforms: U({ t: this.rt.texture, fade: 1 }), ...add }));
    this.comp.frustumCulled = false; this.comp.renderOrder = -1; this.root.add(this.comp);
  }

  /** 中景与远景点云由密度场抽样而来；在 Worker 里做，失败则退回主线程 */
  sample(V) {
    return new Promise((ok) => {
      const local = async () => { await tick(); const mid = makeMid(V); await tick(); ok({ mid, far: makeFar(V) }); }, out = {};
      try {
        const w = new Worker(new URL('./cosmicweb_worker.js', import.meta.url), { type: 'module' });
        w.onmessage = ({ data }) => { Object.assign(out, data); if (out.mid && out.far) ok(out); };
        w.onerror = (e) => { e.preventDefault(); w.terminate(); local(); };
        w.postMessage(V);
      } catch { local(); }
    });
  }
  /** 灰度图集（两张，每张 16×8 片，每片 256²）→ 三维纹理 */
  async volume(path, hint) {
    const S = VN * 16, out = new Uint8Array(VN ** 3), cv = document.createElement('canvas'); cv.width = S; cv.height = VN;
    const cx = cv.getContext('2d', { willReadFrequently: true });
    const files = [0, 1].map((k) => this.engine.loader.bin(`${path}${k}.webp`, hint));
    for (const part of [0, 1]) {
      const blob = new Blob([await files[part]], { type: 'image/webp' });
      let img; try { img = await createImageBitmap(blob, { colorSpaceConversion: 'none' }); } catch { img = new Image(); img.src = URL.createObjectURL(blob); await img.decode(); }
      for (let row = 0; row < 8; row++) {                      // 一次只读一行切片，避免巨大的临时缓冲
        cx.drawImage(img, 0, row * VN, S, VN, 0, 0, S, VN); const px = cx.getImageData(0, 0, S, VN).data;
        for (let col = 0; col < 16; col++) {
          const k = part * 128 + row * 16 + col;
          for (let y = 0; y < VN; y++) { let s = (y * S + col * VN) * 4, o = (k * VN + y) * VN; for (let x = 0; x < VN; x++, s += 4) out[o++] = px[s]; }
        }
        await tick();                                          // 让出主线程，开场动画不卡顿
      }
      img.close?.();
    }
    cv.width = cv.height = 1;
    const t = new THREE.Data3DTexture(out, VN, VN, VN); t.format = THREE.RedFormat; t.type = THREE.UnsignedByteType;
    t.wrapS = t.wrapT = t.wrapR = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.unpackAlignment = 1; t.needsUpdate = true;
    t.onUpdate = () => { t.image.data = null; };               // 上传后释放 16.7 MB 的 CPU 副本（上下文丢失时主控会整页重载）
    return t;                                                  // 纹理坐标 (s,t,r) = 模拟坐标 (z,y,x)
  }

  /** 6 字节/点 → Uint16×4（坐标 + 密度码） */
  unpack(buf) {
    const q = new Uint16Array(buf, 0, (buf.byteLength / 6 | 0) * 3), n = q.length / 3, o = new Uint16Array(n * 4);
    for (let i = 0; i < n; i++) {
      const a = q[i * 3], b = q[i * 3 + 1], c = q[i * 3 + 2], j = i * 4;
      o[j] = (a & 8191) * 8 + 4; o[j + 1] = (b & 8191) * 8 + 4; o[j + 2] = (c & 8191) * 8 + 4;
      o[j + 3] = ((a >> 13) << 6 | (b >> 13) << 3 | (c >> 13)) * 128;
    }
    return o;
  }
  points(o, L, size, isFar) {
    const n = o.length / 4;
    const ib = new THREE.InterleavedBuffer(o, 4), g = new THREE.BufferGeometry();
    g.setAttribute('aP', new THREE.InterleavedBufferAttribute(ib, 3, 0, true)); g.setAttribute('aD', new THREE.InterleavedBufferAttribute(ib, 1, 3, true));
    const m = new THREE.ShaderMaterial({ vertexShader: PT_VERT, fragmentShader: PT_FRAG, ...add,
      uniforms: U({ uR: R3, uC: v3(), uF: v3(), uCam: v3(), uL: L, focal: 1, fade: 1, uD: 1, uSize: size, uMk: v3(), uFar: isFar, uGainN: 1, uSlab: 0.2, uEnd: 1e9, uTap: 1 }) });
    const p = new THREE.Points(g, m); p.frustumCulled = false; p.n = n; p.L = L; p.sun = L === LA ? SUN_A : SUN_B; this.root.add(p); return p;
  }

  boxCoord(out, f, sun, L) {                                   // 焦点在周期盒里的坐标（双精度取模后再转单精度）
    const s = toSim(f.focus[0] / MPC, f.focus[1] / MPC, f.focus[2] / MPC);
    return out.set(fr(s[0] / L + sun[0]), fr(s[1] / L + sun[1]), fr(s[2] / L + sun[2]));
  }

  update(f, cam3) {
    const lg = f.logD, d = f.d / MPC, U1 = MPC, x = this.w ??= { F: v3(), C: v3() };
    x.F.set((f.focus[0] - f.cam[0]) / U1, (f.focus[1] - f.cam[1]) / U1, (f.focus[2] - f.cam[2]) / U1); x.C.set(f.cam[0] / U1, f.cam[1] / U1, f.cam[2] / U1);
    const evo = this.evolve && !!this.evo, on = this.sim && !evo;   // 演化数据到位之前，继续显示原来的宇宙网
    if (this.evoComp) this.evoComp.visible = evo; if (evo) this.updateEvo(f, d, x);
    // 中心让位给真实巡天；远到星系层淡出之后，遮罩随之消失
    const mw = smoothstep(25.45, 26.0, lg), mk = (this.mk ??= v3()).set(0.28 + 0.24 * mw, 60 + 190 * mw, 360 + 840 * mw);   // (中心亮度, 起, 止 Mpc)
    const wA = 1 - smoothstep(25.15, 25.6, lg), wB = smoothstep(24.95, 25.5, lg) * (1 - smoothstep(25.85, 26.3, lg)), wF = smoothstep(25.6, 26.15, lg);
    const wPt = [wA, wB, wF];
    this.pts.forEach((p, i) => {
      p.visible = on && wPt[i] > 0.004; if (!p.visible) return;
      const u = p.material.uniforms; u.uF.value.copy(x.F); u.uCam.value.copy(x.C); if (i < 2) this.boxCoord(u.uC.value, f, p.sun, p.L);
      u.focal.value = f.focal; u.fade.value = this.fade; u.uD.value = d; u.uMk.value.copy(mk);
      const w = wPt[i], cnt = Math.ceil(p.n * f.quality.points * w);               // 亮度权重 w 用“画多少点”实现：总通量 ∝ w，本层合计 ≤150 万点
      u.uGainN.value = [1.5, 1.1, 0.6][i] / Math.sqrt(f.quality.points); u.uTap.value = Math.max(1, cnt * 0.3 * (1 - w)); u.uEnd.value = w >= 1 ? 1e9 : cnt;
      p.geometry.setDrawRange(0, cnt);
    });
    this.lift = { d };
    this.comp.visible = on && this.glow > 0; this.showEvo = evo; this.comp.material.uniforms.fade.value = this.fade;
  }

  prepass(r, f, cam3) {
    if (!this.comp.visible && !this.showEvo) return;
    const k = f.pr * (f.pr > 1.2 ? (this.showEvo ? 0.8 : f.logD < 25.9 ? 0.62 : f.logD > 26.48 && f.logD < 26.72 ? 0.55 : 0.72) : 1), W = Math.max(2, Math.round(f.w * k)), H = Math.max(2, Math.round(f.h * k)); // 随 quality.scale 一起降级
    if (this.rt.width !== W || this.rt.height !== H) this.rt.setSize(W, H);
    const l = this.lift, x = this.w, tan = Math.tan((f.fov * Math.PI) / 360);
    r.setRenderTarget(this.rt); r.setClearColor(0x000000, 1); r.clear(true, false, false);
    if (this.showEvo) { this.evo.material.uniforms.focal.value = H / 2 / tan; r.render(this.evoScene, cam3); return; }
    for (const m of this.fsScene.children) { m.material.uniforms.uView.value.setFromMatrix4(cam3.matrixWorld); m.material.uniforms.uTan.value.set((tan * f.w) / f.h, tan); }
    const lg = f.logD, wV = 1 - smoothstep(26.5, 26.72, lg); this.vol.visible = wV > 0.004;
    if (this.vol.visible) {
      const u = this.vol.material.uniforms;
      u.uF.value.copy(x.F); u.uCam.value.copy(x.C); u.uFwd.value.copy(x.F).normalize(); u.uD.value = l.d; u.uHalf.value = Math.min(l.d * 0.32, 1400); u.uThin.value = l.d * (0.08 - 0.045 * smoothstep(25.6, 26.4, lg)); u.uMa.value = smoothstep(25.85, 26.25, lg); u.uMk.value.copy(this.mk); u.uPixD.value = (2 * tan) / H;
      this.boxCoord(u.uCA.value, f, SUN_A, LA); this.boxCoord(u.uCB.value, f, SUN_B, LB);
      u.uWB.value = smoothstep(25.2, 25.7, lg); u.uWA.value = 1;
      u.uGain.value = (0.8 + 0.65 * smoothstep(24.95, 25.4, lg)) * wV * this.glow;
    }
    const wS = smoothstep(26.48, 26.7, lg); this.shell.visible = wS > 0.004;
    if (this.shell.visible) {
      const u = this.shell.material.uniforms; u.uCam.value.copy(x.C); u.uPix.value = (2 * tan) / H; u.uGain.value = 1.9 * wS * this.glow; u.uMag.value = smoothstep(26.4, 26.72, lg);
    }
    r.render(this.fsScene, this.fsCam);
  }

  // —— 宇宙演化 ——
  async loadEvolve() {
    if (this.evoLoading) return; this.evoLoading = true;
    const L = this.engine.loader, M = this.evoMeta = await L.json('data/web_evo.json'), n = M.m ** 3, m = M.m;
    const base = new Int16Array(await L.bin('data/web_evo_base.bin', n * 6)), b4 = new Int16Array(n * 4), qf = new Uint16Array(n * 4);
    // 粒子编号由确定性伪随机数重建（与 tools/data_cosmicweb.py 的 subset() 完全一致），不必下载
    const R = rng(M.seed), perm = new Uint32Array(n), st = M.st, K = 65536 / (m * st); for (let i = 0; i < n; i++) perm[i] = i;
    for (let i = n - 1; i > 0; i--) { const k = Math.floor(R() * (i + 1)), t = perm[i]; perm[i] = perm[k]; perm[k] = t; }
    for (let i = 0; i < n; i++) {
      const c = perm[i], o = Math.floor(R() * st ** 3), j = i * 4;
      qf[j] = (Math.floor(c / (m * m)) * st + Math.floor(o / (st * st))) * K; qf[j + 1] = ((Math.floor(c / m) % m) * st + (Math.floor(o / st) % st)) * K; qf[j + 2] = ((c % m) * st + (o % st)) * K;
      b4[j] = base[i * 3]; b4[j + 1] = base[i * 3 + 1]; b4[j + 2] = base[i * 3 + 2];
    }
    const g = this.evoGeo = new THREE.BufferGeometry();
    g.setAttribute('aQ', new THREE.InterleavedBufferAttribute(new THREE.InterleavedBuffer(qf, 4), 3, 0, true)); g.setAttribute('aB', new THREE.InterleavedBufferAttribute(new THREE.InterleavedBuffer(b4, 4), 3, 0, true));
    this.snap = new Array(M.z.length).fill(null); this.evoAge = M.z.map(ageGyr);
    // 先取首尾与中间，再补齐其余：边下边能看
    const order = [M.z.length - 1, 0, 6, 3, 9, 11, 4, 8, 1, 12, 5, 10, 2, 7, 13, 14, 15].filter((i, k, a) => i < M.z.length && a.indexOf(i) === k); let got = 0;
    const get = async (i) => {
      const a = new Int8Array(await L.bin(`data/${M.files[i]}`, n * 4)), ib = new THREE.InterleavedBuffer(a, 4);
      this.snap[i] = { res: new THREE.InterleavedBufferAttribute(ib, 4, 0, true) }; got++;
      if (got === 2) this.buildEvo(n);
      this.evolveReady = got / order.length; this.seg = null; this.engine.emit('option', { layer: this.id, key: 'evolveReady', value: this.evolveReady });
    };
    await get(order[0]); await get(order[1]);
    for (let i = 2; i < order.length; i += 3) await Promise.all(order.slice(i, i + 3).map(get));
  }
  buildEvo(n) {
    const u = U({ uR: R3, uC: v3(), uF: v3(), uL: this.evoMeta.L, focal: 1, uD: 1, uS0: this.evoMeta.scale, uK0: 0, uK1: 0, uD0: 1, uD1: 1, uT: 0, uJit: 0, uScale: 1, uSlab: 60 });
    const p = new THREE.Points(this.evoGeo, new THREE.ShaderMaterial({ vertexShader: EVO_VERT, fragmentShader: EVO_FRAG, ...add, uniforms: u })); p.frustumCulled = false; p.n = n;
    this.evoScene = new THREE.Scene(); this.evoScene.add(p);
    this.evoComp = new THREE.Mesh(this.tri, new THREE.ShaderMaterial({ vertexShader: FS, fragmentShader: EVO_COMP, uniforms: U({ t: this.rt.texture, fade: 1, uNorm: 1 }), ...add })); this.evoComp.frustumCulled = false; this.evoComp.visible = false; this.root.add(this.evoComp);
    this.evo = p;
  }
  updateEvo(f, d, x) {
    if (!this.evo) return;
    const M = this.evoMeta, A = this.evoAge, N = A.length, age = this.age; let i = 0, j = N - 1;
    for (let k = 0; k < N; k++) if (this.snap[k]) { if (A[k] <= age) i = k; }
    for (let k = N - 1; k > i; k--) if (this.snap[k]) j = k; if (j <= i) j = i;
    if (this.seg !== i * 100 + j) {                            // 换段：只重绑缓冲，不重新上传
      this.seg = i * 100 + j; this.evoGeo.setAttribute('aR0', this.snap[i].res); this.evoGeo.setAttribute('aR1', this.snap[j].res);
    }
    const a = 1 / (1 + redshiftOfAge(age)), D = growth(a), t = i === j ? 0 : clamp((D - M.D[i]) / (M.D[j] - M.D[i]), 0, 1), sc = this.physical ? a : 1;
    const u = this.evo.material.uniforms, q = f.quality.points, slab = 55; u.uF.value.copy(x.F); this.boxCoord(u.uC.value, f, SUN_A, M.L); u.uD.value = d; u.uScale.value = sc; u.uSlab.value = slab; u.uJit.value = (1.3 / M.m) * (1 - D) ** 2;
    u.uD0.value = M.D[i]; u.uD1.value = M.D[j]; u.uK0.value = M.rs[i]; u.uK1.value = M.rs[j]; u.uT.value = t; this.evoGeo.setDrawRange(0, this.evo.n * q);
    const c = this.evoComp.material.uniforms; c.fade.value = this.fade; c.uNorm.value = 1 / ((this.evo.n * q / M.L ** 3) * (slab * 1.77 * 0.9 + 0.1 * M.L * 0.9) * 0.096);   // 归一到平均投影密度 = 1
  }

  setOption(k, v) {
    if (k === 'sim') this.sim = v; else if (k === 'glow') this.glow = v; else if (k === 'age') this.age = v; else if (k === 'physical') this.physical = v;
    else if (k === 'evolve') {
      if (v !== this.evolve) {                                 // 演化模式只看这个盒子：暂时隐藏其他大尺度图层，退出时恢复
        if (v) this.hidden = this.engine.layers.filter((l) => l !== this && l.enabled && ['galaxies', 'localgroup', 'milkyway', 'horizon'].includes(l.id));
        for (const l of this.hidden ?? []) l.enabled = !v; if (!v) this.hidden = null;
      }
      this.evolve = v; if (v) this.loadEvolve().catch((e) => { console.error(e); this.evoLoading = false; }); }
  }
  targets() {
    const M = (p) => p.map((v) => v * MPC), sim = 'simulated', seen = () => !this.showEvo && this.sim;
    return [
      { id: 'cosmicweb', name: '宇宙网', en: 'Cosmic Web', sub: 'N 体模拟', alias: ['宇宙大尺度结构', '纤维结构', 'large-scale structure', 'web'], kind: 'structure', pos: M([-212, 168, 96]), radius: 60 * MPC, minD: 90 * MPC, show: [25.12, 26.25], visible: seen, priority: 62, viewLogD: 25.42, origin: sim,
        desc: '宇宙最大的结构：暗物质在引力作用下织成的三维网络。星系沿纤维排列，在交点聚成星系团，纤维之间是几乎空无一物的巨大空洞。画面来自为本作品专门运行的 N 体模拟——1678 万个粒子从大爆炸后约 5000 万年一直演化到今天。它与真实宇宙统计性质相同，但并非逐一对应的真实天体。',
        facts: [['典型网格', '约 1–4 亿光年'], ['星系所在', '纤维与节点占不到 1/10 体积，却聚集约六成物质'], ['模拟', '256³ 粒子 · 512³ 引力网格 · 2LPT 初始条件'], ['初始涨落', 'Planck 2018 参数，十万分之一量级'], ['数据性质', '模拟（统计上与真实宇宙一致）']] },
      { id: 'sim_node', name: '宇宙网节点', en: 'Cosmic Web Node', sub: '模拟 · 星系团', alias: ['节点', '星系团节点', 'node'], kind: 'structure', pos: M([224.5, 251.6, 105.7]), radius: 6 * MPC, minD: 14 * MPC, show: [24.6, 25.72], visible: seen, priority: 40, viewLogD: 24.95, origin: sim,
        desc: '多条纤维交汇之处，物质沿着纤维源源不断流入，堆积成宇宙中最大的引力束缚天体——星系团。这是模拟中附近最重的一个节点，质量与真实的后发座星系团相当或更大。',
        facts: [['质量', '约 4×10¹⁵ 太阳质量（6 Mpc 内）'], ['中心密度', '超过宇宙平均的数百倍'], ['热气体', '真实星系团中可达 1 亿 K，发出 X 射线'], ['数据性质', '模拟']] },
      { id: 'sim_filament', name: '宇宙纤维', en: 'Cosmic Filament', sub: '模拟', alias: ['纤维', '大尺度纤维', 'filament'], kind: 'structure', pos: M([109.1, 103.0, -265.9]), radius: 18 * MPC, minD: 25 * MPC, show: [24.6, 25.62], visible: seen, priority: 36, viewLogD: 25.0, origin: sim,
        desc: '连接星系团的“高速公路”，长可达数千万至上亿光年，横截面只有几百万光年。宇宙中大部分星系诞生并生活在纤维里；其中稀薄的温热气体藏着长期“失踪”的那部分普通物质。',
        facts: [['长度', '约 0.3–3 亿光年'], ['粗细', '约 500 万–1000 万光年'], ['密度', '平均值的约 5–50 倍'], ['数据性质', '模拟']] },
      { id: 'sim_void', name: '宇宙空洞', en: 'Cosmic Void', sub: '模拟', alias: ['空洞', '巨洞', 'void'], kind: 'structure', pos: M([36.8, -225.4, -197.0]), radius: 24 * MPC, minD: 30 * MPC, show: [24.7, 25.68], visible: seen, priority: 36, viewLogD: 25.1, origin: sim,
        desc: '纤维之间的巨大空隙。这里起初只比周围稀薄一点点，物质不断被四周的引力拉走，于是越来越空，并且膨胀得比宇宙平均更快。空洞占据了宇宙大部分体积。',
        facts: [['直径', '约 1–3 亿光年'], ['密度', '平均值的约 10–20%'], ['占宇宙体积', '约六至八成'], ['真实例子', '牧夫座空洞，直径约 3.3 亿光年'], ['数据性质', '模拟']] },
      { id: 'homogeneity', name: '均匀的尽头', en: 'End of Greatness', sub: '大尺度均匀性', alias: ['宇宙学原理', '均匀性', '宇宙学原理 均匀 各向同性', 'cosmological principle'], kind: 'structure', pos: M([1850, 1500, -900]), radius: 160 * MPC, minD: 400 * MPC, show: [26.02, 26.62], visible: seen, priority: 44, viewLogD: 26.3, origin: sim,
        desc: '继续后退，奇迹发生了：结构不再变大。超过约 3 亿光年后平均下来，宇宙处处看起来都一样，像一块细腻的海绵；更长的“长城”虽然存在，但只是稀疏的统计起伏。这就是宇宙学原理——也是整个现代宇宙学的基石。为了让纤维在这个尺度仍能看清，这里的明暗反差经过增强。',
        facts: [['均匀化尺度', '约 2.5–3.5 亿光年以上'], ['重子声学振荡', '共动 147 Mpc（约 4.8 亿光年）的特征尺'], ['画面处理', '按各尺度起伏增强对比；远处为更早的时代'], ['数据性质', '模拟']] },
    ];
  }
}

// 平直 ΛCDM：年龄 → 红移（解析），线性增长因子（Carroll–Press–Turner 近似，D(1)=1）
const OM = 0.3111, OL = 0.6889, T0 = (977.792 / 67.66) * 2 / (3 * Math.sqrt(OL));
const redshiftOfAge = (t) => (Math.sqrt(OL / OM) / Math.sinh(t / T0)) ** (2 / 3) - 1;
const gCPT = (a) => { const e = OM / a ** 3 + OL, o = OM / a ** 3 / e, l = OL / e; return (2.5 * o * a) / (o ** (4 / 7) - l + (1 + o / 2) * (1 + l / 70)); };
const growth = (a) => gCPT(a) / gCPT(1);
export { toWorld, SUN_A, SUN_B, LA, LB };
