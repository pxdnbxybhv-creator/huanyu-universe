// GalaxyVolume：可参数化的星系体渲染（发射 + 吸收），供 milkyway / galaxies 等图层复用。
//
// 用法（长度一律用图层的场景单位，例如 KPC）：
//   import { GalaxyVolume, discNormal } from '../galaxy/GalaxyVolume.js';
//   const g = new GalaxyVolume({ type:'Sb', R:33, normal:discNormal(10.68,41.27,38,77), seed:7, arms:{n:2,pitch:9} });
//   this.root.add(g.object);                         // 只需加入场景；不要给 g.object 设置位移/旋转
//   update(f,cam){ g.update(f, cam, centerRel, fade) }  // centerRel: THREE.Vector3 = 星系中心相对相机的位置（场景单位）
//   prepass(r,f,cam){ g.prepass(r,f,cam) }
//   g.dispose()
//
// 参数见 DEFAULTS / PRESETS。盘面局部坐标：y=法向（normal），x/z 在盘面内，
// 从 +normal 一侧俯视时星系顺时针自转、旋臂为曳尾臂；flip:true 反向。
// 原理：先在 GPU 上生成一张盘面密度贴图（年轻恒星 / 老年盘 / 尘埃 / HII），再做 26–76 步（随 quality 与视角变化）的光线步进；
// 每一步对垂直剖面 sech² 与核球作解析积分，因此正视、侧视、身处盘内都不会出现采样噪点。
import * as THREE from 'three';
import { radecToWorld, clamp, smoothstep, lerp } from '../core/frames.js';
import { SPRITE } from '../core/glsl.js';

export const DEFAULTS = {
  type: 'Sbc',
  R: 15,                      // 可见盘半径（场景单位）
  normal: [0, 1, 0],          // 盘面法向（世界方向）；自转在 +normal 一侧看为顺时针
  xAxis: null,                // 可选：盘面 x 轴（世界方向），默认自动取
  spin: 0,                    // 绕法向额外旋转（弧度），让棒/旋臂对准观测
  flip: false,                // 反转自转方向
  seed: 1, gain: 1, mapSize: 1024, ext: 1.3,
  tint: [1, 1, 1],
  disc: { L: 0.40, h: 0.30, hz: 0.022, inner: [1.0, 0.68, 0.44], outer: [0.74, 0.80, 1.0] },   // 老年恒星盘：面亮度、标长、标高、内外颜色
  young: { L: 0.80, h: 0.40, hz: 0.007, color: [0.42, 0.62, 1.0], floc: 0.35, hole: 0.16 },       // 年轻蓝色恒星；floc=臂间絮状成分
  hii: { L: 1.0, hz: 0.005, color: [1.0, 0.30, 0.36] },
  dust: { tau: 2.6, h: 0.75, hz: 0.0075, lanes: 1, fil: 0.75, hole: 0.10 },                       // 正视光深（V 波段，尘带处）
  bulge: { L: 2.4, a: 0.055, flat: [1, 0.8, 1], color: [1.0, 0.73, 0.47] },
  core: { L: 3.5, a: 0.010, color: [1.0, 0.84, 0.62] },
  halo: { L: 0.05, a: 0.30, flat: 0.7, color: [1.0, 0.83, 0.66] },
  bar: null,                  // {len:0.33, width:0.10, angle:0, L:0.8}
  arms: { n: 2, pitch: 14, width: 0.050, strength: 1, r0: 0.16, r1: 1.05, irr: 0.35, phase: 0, minor: 0.35 },   // minor=在主臂之间插入的次级臂强度
  armTable: null,             // 自定义旋臂：[{nodes:[[phi,R/Rgal],...] , width, strength}]，phi 单调递增
  warp: 1,                    // 盘面湍动幅度
  lop: 0,                     // 不规则程度（Irr/潮汐扰动）
  points: 60000, pointGain: 1,
};
export const PRESETS = {
  Sa: { bulge: { L: 3.4, a: 0.11, flat: [1, 0.7, 1] }, disc: { L: 0.7, h: 0.32 }, young: { L: 0.45, floc: 0.2 }, hii: { L: 0.3 }, dust: { tau: 1.2, fil: 0.5 }, arms: { n: 2, pitch: 7, width: 0.045, strength: 0.7, minor: 0.5 } },
  Sab: { bulge: { L: 3.0, a: 0.09 }, young: { L: 0.6, floc: 0.25 }, hii: { L: 0.45 }, arms: { n: 2, pitch: 9 } },
  Sb: { bulge: { L: 2.7, a: 0.075 }, young: { L: 0.8, floc: 0.3 }, hii: { L: 0.7 }, arms: { n: 2, pitch: 12 } },
  Sbc: {},
  Sc: { bulge: { L: 1.5, a: 0.035 }, disc: { L: 0.42, h: 0.33 }, young: { L: 1.25, floc: 0.4, hole: 0.05 }, hii: { L: 1.5 }, arms: { n: 2, pitch: 20, width: 0.055, r0: 0.07 } },
  Scd: { bulge: { L: 0.7, a: 0.025 }, core: { L: 1.2 }, disc: { L: 0.36, h: 0.36 }, young: { L: 1.2, floc: 0.75, hole: 0.02 }, hii: { L: 1.8 }, dust: { tau: 1.0, lanes: 0.6 }, arms: { n: 2, pitch: 27, width: 0.07, r0: 0.04, irr: 0.8, minor: 0.7 } },
  SBb: { bar: { len: 0.33, width: 0.085, angle: 0, L: 0.9 }, bulge: { L: 2.4, a: 0.06 }, young: { L: 0.8 }, arms: { n: 2, pitch: 13, r0: 0.32 } },
  SBc: { bar: { len: 0.24, width: 0.06, angle: 0, L: 0.7 }, bulge: { L: 1.3, a: 0.035 }, young: { L: 1.2, floc: 0.45 }, hii: { L: 1.5 }, arms: { n: 2, pitch: 20, r0: 0.23 } },
  S0: { bulge: { L: 3.2, a: 0.12 }, disc: { L: 0.8, h: 0.30, hz: 0.035 }, young: { L: 0.02 }, hii: { L: 0 }, dust: { tau: 0.25, lanes: 0, fil: 0.4 }, arms: { n: 0 }, points: 20000 },
  E: { elliptical: true, disc: { L: 0 }, young: { L: 0 }, hii: { L: 0 }, dust: { tau: 0 }, arms: { n: 0 }, bulge: { L: 0.62, a: 0.13, flat: [1, 0.86, 0.94], color: [1.0, 0.78, 0.56] }, core: { L: 3.2, a: 0.026, color: [1.0, 0.82, 0.60] }, halo: { L: 0.045, a: 0.36, flat: 0.88, color: [1.0, 0.82, 0.66] }, points: 16000 },
  Irr: { bulge: { L: 0.30, a: 0.20, flat: [1, 0.35, 0.42], color: [1.0, 0.86, 0.70] }, core: { L: 0 }, halo: { L: 0.02 }, disc: { L: 0.30, h: 0.34, hz: 0.05 }, young: { L: 0.9, h: 0.33, hz: 0.025, floc: 0.35, hole: 0 }, hii: { L: 2.0, hz: 0.02 }, dust: { tau: 0.55, lanes: 0, fil: 0.7, hole: 0, hz: 0.02 }, arms: { n: 0 }, lop: 1 },
};
const merge = (a, b) => { const o = { ...a }; for (const k in b ?? {}) { const v = b[k]; o[k] = v && typeof v === 'object' && !Array.isArray(v) && a[k] && typeof a[k] === 'object' && !Array.isArray(a[k]) ? merge(a[k], v) : v; } return o; };
export const galaxyParams = (p) => merge(merge(DEFAULTS, PRESETS[p.type ?? DEFAULTS.type]), p);

/** 由天球位置、长轴位置角、倾角求盘面法向（世界方向）。near:+1/-1 选择哪一侧靠近我们：+1 表示法向朝我们且偏向“位置角+90°”一侧。 */
export function discNormal(raDeg, decDeg, paDeg, incDeg, near = 1) {
  const D = Math.PI / 180, r = raDeg * D, d = decDeg * D;
  const L = radecToWorld(raDeg, decDeg), E0 = [-Math.sin(r), Math.cos(r), 0], N0 = [-Math.sin(d) * Math.cos(r), -Math.sin(d) * Math.sin(r), Math.cos(d)];
  const toW = (v) => { const l = Math.hypot(...v), dec = Math.asin(v[2] / l) / D, ra = Math.atan2(v[1], v[0]) / D; return radecToWorld(ra, dec, l); };
  const E = toW(E0), N = toW(N0), p = paDeg * D, i = incDeg * D;
  return [0, 1, 2].map((k) => -Math.cos(i) * L[k] + near * Math.sin(i) * (-Math.sin(p) * N[k] + Math.cos(p) * E[k]));
}
/** 盘面长轴的世界方向（可作 xAxis，使棒角从长轴量起） */
export function majorAxis(raDeg, decDeg, paDeg) {
  const a = discNormal(raDeg, decDeg, paDeg - 90, 90, 1); return a;
}

function rng(seed) { let a = (seed * 2654435761) >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

// —— 旋臂表：每臂一行 512 个采样 (lnR, 宽度, 强度, 未用) ——
const ARM_N = 512, ARM_MAX = 10;
function buildArms(p) {
  const data = new Float32Array(ARM_N * ARM_MAX * 4), info = []; let list = p.armTable;
  if (!list) {
    list = []; const a = p.arms, r = rng(p.seed + 11), n = a.n | 0;
    const add = (phase, str, w, r0, r1, pitch) => {
      const nodes = [], t = Math.tan((pitch * Math.PI) / 180), tot = Math.log(r1 / r0) / t, K = Math.max(6, Math.round(tot / 0.5));
      const f1 = r() * 6.28, f2 = r() * 6.28; // 沿 phi 增加方向 R 减小（曳尾）
      for (let i = 0; i <= K; i++) { const u = i / K, ph = phase - tot * (1 - u); const w1 = a.irr * 0.10 * (Math.sin(u * tot * 1.1 + f1) + 0.6 * Math.sin(u * tot * 2.3 + f2)); nodes.push([ph, r0 * Math.exp(tot * (1 - u) * t) * (1 + w1 * smoothstep(0, 0.25, 1 - u))]); }
      list.push({ nodes, width: w, strength: str });
    };
    for (let i = 0; i < n; i++) {
      const ph = a.phase + (i / n) * 2 * Math.PI + (r() - 0.5) * a.irr * 0.5;
      add(ph, a.strength * (1 - 0.25 * a.irr * r()), a.width, a.r0, a.r1 * (0.92 + 0.12 * r()), a.pitch * (1 + (r() - 0.5) * 0.25 * a.irr));
      if (a.minor > 0 && n <= 4) add(ph + Math.PI / n + (r() - 0.5) * 0.5, a.strength * a.minor * (0.7 + 0.6 * r()), a.width * 0.8, Math.max(a.r0 * 1.5, 0.28), a.r1 * (0.8 + 0.2 * r()), a.pitch * (0.9 + 0.35 * r()));
    }
  }
  list = list.slice(0, ARM_MAX);
  list.forEach((arm, k) => {
    const nd = arm.nodes, a0 = nd[0][0], a1 = nd[nd.length - 1][0]; let j = 0;
    const lr = nd.map((q) => Math.log(q[1]));
    // 节点间用 Catmull-Rom，避免折点生硬
    for (let i = 0; i < ARM_N; i++) {
      const ph = a0 + ((a1 - a0) * i) / (ARM_N - 1); while (j < nd.length - 2 && ph > nd[j + 1][0]) j++;
      const h = nd[j + 1][0] - nd[j][0], t = (ph - nd[j][0]) / h, m = (q) => { const l = Math.max(q - 1, 0), r2 = Math.min(q + 1, nd.length - 1); return ((lr[r2] - lr[l]) / (nd[r2][0] - nd[l][0])) * h; };
      const t2 = t * t, t3 = t2 * t, v = (2 * t3 - 3 * t2 + 1) * lr[j] + (t3 - 2 * t2 + t) * m(j) + (-2 * t3 + 3 * t2) * lr[j + 1] + (t3 - t2) * m(j + 1);
      const u = i / (ARM_N - 1), e = smoothstep(0, 0.14, u) * smoothstep(1, 0.95, u), o = (k * ARM_N + i) * 4;
      const st = nd[j][2] != null ? lerp(nd[j][2], nd[j + 1][2], t) : 1;
      data[o] = v; data[o + 1] = arm.width; data[o + 2] = arm.strength * e * st; data[o + 3] = 1;
    }
    info.push(new THREE.Vector2(a0, a1 - a0));
  });
  const n = info.length; while (info.length < ARM_MAX) info.push(new THREE.Vector2(0, 1));
  const tex = new THREE.DataTexture(data, ARM_N, ARM_MAX, THREE.RGBAFormat, THREE.FloatType); tex.needsUpdate = true;
  return { tex, info, n };
}

// —— 可平铺的 3D 噪声（所有实例共用）——
let NOI3 = null;
export function noise3D() {
  if (NOI3) return NOI3;
  const N = 48, d = new Uint8Array(N * N * N * 2), r = rng(77);
  const lat = (n) => { const a = new Float32Array(n * n * n); for (let i = 0; i < a.length; i++) a[i] = r() * 2 - 1; return a; };
  const add = (out, n, amp, ridge) => {
    const L = lat(n), s = n / N;
    for (let z = 0, o = 0; z < N; z++) { const fz = z * s, z0 = fz | 0, z1 = (z0 + 1) % n, tz = sm(fz - z0);
      for (let y = 0; y < N; y++) { const fy = y * s, y0 = fy | 0, y1 = (y0 + 1) % n, ty = sm(fy - y0), a = (z0 * n + y0) * n, b = (z0 * n + y1) * n, c = (z1 * n + y0) * n, e = (z1 * n + y1) * n;
        for (let x = 0; x < N; x++, o++) { const fx = x * s, x0 = fx | 0, x1 = (x0 + 1) % n, tx = sm(fx - x0);
          const v0 = (L[a + x0] + (L[a + x1] - L[a + x0]) * tx) * (1 - ty) + (L[b + x0] + (L[b + x1] - L[b + x0]) * tx) * ty;
          const v1 = (L[c + x0] + (L[c + x1] - L[c + x0]) * tx) * (1 - ty) + (L[e + x0] + (L[e + x1] - L[e + x0]) * tx) * ty;
          const v = v0 + (v1 - v0) * tz; out[o] += amp * (ridge ? 1 - 2 * Math.abs(v) : v); } } }
  };
  const sm = (t) => t * t * (3 - 2 * t), A = new Float32Array(N * N * N), B = new Float32Array(N * N * N);
  add(A, 4, 0.5); add(A, 8, 0.32); add(A, 16, 0.2); add(A, 24, 0.12);
  add(B, 4, 0.5, 1); add(B, 8, 0.32, 1); add(B, 16, 0.2, 1); add(B, 24, 0.1, 1);
  // 两个通道都归一到 均值 0.5、标准差 0.17（R=团块 fbm，G=脊状 fbm）
  [A, B].forEach((a, k) => { let m = 0, v = 0; for (const x of a) m += x; m /= a.length; for (const x of a) v += (x - m) ** 2; const q = 0.17 / Math.sqrt(v / a.length); for (let i = 0; i < a.length; i++) d[i * 2 + k] = clamp((0.5 + (a[i] - m) * q) * 255, 0, 255); });
  const t = NOI3 = new THREE.Data3DTexture(d, N, N, N); t.format = THREE.RGFormat; t.type = THREE.UnsignedByteType; t.unpackAlignment = 1;
  t.wrapS = t.wrapT = t.wrapR = THREE.RepeatWrapping; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.generateMipmaps = true; t.needsUpdate = true;
  return t;
}

const PS = 256;
const QUAD = /* glsl */`out vec2 vUv;void main(){vUv=position.xy*.5+.5;gl_Position=vec4(position.xy,0.,1.);}`;

// ———————————————————————————— 盘面密度贴图 ————————————————————————————
const MAP_FRAG = /* glsl */`
precision highp float; precision highp sampler2D;
in vec2 vUv; out vec4 o;
float sq(float x){return x*x;}   // Metal 的 pow 对负底数返回 NaN，平方一律用乘法
uniform sampler2D arms; uniform vec2 aInfo[${ARM_MAX}]; uniform int nArm;
uniform float ext,seed,warp,lop,shear,floc,yHole,dHole,lanes,fil,hyoung,hdust,texel;
uniform vec4 bar;   // len,width,cos,sin
uniform float barL;
float h21(vec2 p){vec3 q=fract(vec3(p.xyx)*vec3(.1031,.1030,.0973));q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}
vec2 h22(vec2 p){vec3 q=fract(vec3(p.xyx)*vec3(.1031,.1030,.0973));q+=dot(q,q.yzx+33.33);return fract((q.xx+q.yz)*q.zy);}
float gn(vec2 p){vec2 i=floor(p),f=p-i,u=f*f*f*(f*(f*6.-15.)+10.);
 #define G(c) dot(normalize(h22(i+c+seed*17.3)*2.-1.+1e-4),f-c)
 return mix(mix(G(vec2(0,0)),G(vec2(1,0)),u.x),mix(G(vec2(0,1)),G(vec2(1,1)),u.x),u.y)*1.4;}
const mat2 M=mat2(.8,.6,-.6,.8);
float fbm(vec2 p,int n){float a=.5,s=0.;for(int i=0;i<n;i++){s+=a*gn(p);p=M*p*2.07+13.7;a*=.52;}return s;}
float ridge(vec2 p,int n){float a=.5,s=0.,w=1.;for(int i=0;i<n;i++){float v=1.-abs(gn(p));v*=v;v*=v;s+=a*v*w;w=clamp(v*1.6,0.,1.);p=M*p*2.13+7.1;a*=.55;}return s;}
vec2 rot(vec2 p,float a){float c=cos(a),s=sin(a);return vec2(c*p.x-s*p.y,s*p.x+c*p.y);}
void arm(vec2 p,float R,float ph,out float crest,out float lane,out float wide,out float up){
 crest=0.;lane=0.;wide=0.;up=0.;float lr=log(R);
 float jit=fbm(p*9.+3.,3);
 for(int a=0;a<nArm;a++){
  float x=ph-aInfo[a].x;x-=6.2831853*floor(x/6.2831853);
  for(int k=0;k<4;k++){
   float u=(x+6.2831853*float(k))/aInfo[a].y;if(u>=1.)break;
   float f=u*float(${ARM_N - 1});int i=int(f);vec4 A=mix(texelFetch(arms,ivec2(i,a),0),texelFetch(arms,ivec2(min(i+1,${ARM_N - 1}),a),0),fract(f));
   float d=R*(lr-A.x)*.97;float w=A.y*(.75+.45*R);
   float q=d/w;
   float amp=A.z*(1.+.9*gn(vec2(u*aInfo[a].y*1.7,float(a)*7.+seed)));   // 沿臂的强弱起伏
   crest+=amp*exp(-.5*q*q*(q<0.?1.7:.8));
   wide+=amp*exp(-.18*q*q);
   float l=(q+.80+jit*.75)/.24,l2=(q+1.55+jit*1.3)/.17,l3=(q-.45+jit*1.2)/.12;lane+=min(1.3,A.z*1.2)*(exp(-.5*l*l)+.55*exp(-.5*l2*l2)+.40*exp(-.5*l3*l3));
   up+=A.z*smoothstep(-1.1,-.5,q)*exp(-max(q,0.)*.9);                  // 下游（外侧）羽状物所在
  }}
}
// 泊松圆斑：HII 区与星协
float blobs(vec2 p,float s,float dens,float sharp){vec2 g=p*s,i=floor(g);float v=0.;
 for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){vec2 c=i+vec2(x,y);vec2 r=h22(c+seed*3.1);float k=h21(c+seed*5.7+9.);
  if(k<dens){vec2 d=g-c-r;float b=.10+.33*h21(c+71.);d+=.10*vec2(gn(g*3.+c),gn(g*3.-c));v+=(.35+.65*h21(c+33.))*exp(-dot(d,d)/(b*b)*sharp);}}
 return v;}
void main(){
 vec2 p=(vUv*2.-1.)*ext; float R0=length(p);
 vec2 w1=vec2(fbm(p*2.3+seed,3),fbm(p*2.3+seed+40.,3));
 vec2 w2=vec2(fbm(p*8.+seed,4),fbm(p*8.+seed+20.,4));
 vec2 q=p+warp*(w1*.045+w2*.016)*smoothstep(.02,.35,R0);
 if(lop>0.)q=mix(q,vec2(q.x*.82,q.y*1.35),lop)+lop*vec2(.12+.55*fbm(p*1.3+5.,3),.06+.55*fbm(p*1.3+50.,3));
 float R=max(length(q),1e-3),ph=atan(q.y,q.x);
 float cr,ln,wd,up;arm(q,R,ph,cr,ln,wd,up);
 float lnR=log(R+.02);
 vec2 s1=rot(q,shear*lnR), s2=rot(q,min(1.55,shear*1.5)*lnR), s3=rot(q,shear*.62*lnR);       // 沿臂剪切 / 羽状刺 / 中间
 float a1=fbm(s1*5.+2.,6), a2=fbm(s1*13.+9.,5), a3=ridge(s2*5.5+4.,6), a4=ridge(s3*3.6+31.,6);
 float iso=fbm(q*16.+seed*2.,5);
 float edge=smoothstep(ext*.985,ext*.62,R0)*(lop>0.?smoothstep(1.25,.45,mix(0.,R,min(lop,1.))):1.);
 // —— 棒 ——
 float bO=0.,bLane=0.,bDes=0.;
 if(bar.x>0.){
  vec2 b=vec2(bar.z*p.x+bar.w*p.y,-bar.w*p.x+bar.z*p.y);b+=w2*.010;
  float L=bar.x,W=bar.y,ax=abs(b.x),sy=b.y*sign(b.x);
  float m=pow(ax/L,2.6)+pow(abs(b.y)/W,2.6);
  bO=barL*(exp(-m*1.25)+.35*exp(-pow(ax/(L*1.05),6.)-sq(b.y/(W*.45))));
  float lc=W*(.62-.50*pow(ax/L,1.5))*smoothstep(.02,.35*L,ax);           // 前导侧的偏置尘带
  float l=(sy-lc)/(W*.13*(1.+1.*ax/L));
  bLane=exp(-.5*l*l)*smoothstep(1.12*L,.85*L,ax)*(.65+.8*a4);
  bDes=exp(-pow(length(vec2(b.x/(L*.92),b.y/(L*.80))),6.));                // 棒扫过的缺气区
 }
 float ring=exp(-.5*sq((R0-.035)/.010));
 // —— 年轻恒星 ——
 float cl=smoothstep(-.28,.55,a1*.9+iso*.75+a2*.45);                          // 团块化
 float yH=yHole>0.?1.-exp(-pow(R/yHole,3.)):1.;
 float young=cr*(.16+1.25*cl*cl)+floc*(.10+.9*pow(clamp(a2*.8+iso*.6+.28,0.,1.),1.6))*(.45+.55*wd)*1.1+up*.16*pow(a3,1.5)*2.2;
 if(lop>0.)young+=lop*2.2*pow(clamp(fbm(q*3.3+11.,5)*1.3+.18,0.,1.),1.5);
 young*=yH*(1.-.88*bDes);young+=bar.x>0.?ring*.55:0.;
 float ob=blobs(q,42.,clamp(cr*.55+floc*.10*wd+lop*.2,0.,.8),1.3)*.55+blobs(q+3.,85.,clamp(cr*.5+floc*.14*wd+lop*.25,0.,.8),1.)*.5;
 young+=ob*(.25+cl)*yH*(1.-.9*bDes);
 // —— 尘埃 ——
 float dH=dHole>0.?1.-exp(-sq(R/dHole)):1.;
 float fl=pow(clamp(a4*1.05-.12,0.,1.),1.8)*1.5;
 float spur=sq(clamp(a3*1.1-.16,0.,1.))*up*1.35;
 float dust=lanes*ln*(.22+1.5*a4*a4+.5*a3*a3)*(.60+.60*cl+iso*.9)+fil*(fl*(.30+.62*wd)+spur)+.10*(1.+a1);
 if(lop>0.)dust+=lop*.9*a4*a4;
 dust*=dH*(1.-.90*bDes);dust+=bLane*.95+(bar.x>0.?ring*.5:0.);
 dust*=1.+.55*iso;
 // —— HII ——
 float hz=clamp(cr*1.15-.30*ln,0.,1.)*(1.-.93*bDes)*yH;
 float hii=blobs(q+7.,30.,hz*.20+lop*.08+floc*.02*wd,1.7)*1.0+blobs(q+17.,64.,hz*.30+floc*.05*wd+lop*.12,1.5)*.8+blobs(q+27.,130.,hz*.32+floc*.05*wd+lop*.12,1.1)*.55;
 // —— 老年盘 ——
 float old=.62+.50*wd+.18*a1-.10*bDes+bO;
 if(lop>0.)old*=.55+1.1*clamp(fbm(q*2.+3.,4)+.5,0.,1.);
 o=vec4(sqrt(clamp(young*.36,0.,1.)),sqrt(clamp(old*.22,0.,1.)),sqrt(clamp(dust*.36,0.,1.)),sqrt(clamp(hii*.6,0.,1.)))*sqrt(edge);
}`;

// ———————————————————————————— 光线步进 ————————————————————————————
const COMMON = /* glsl */`
float colm(float a,float b,float ry,float dt,float h){float d=(b-a)/h;
 if(abs(d)<.06){float s=1./cosh(clamp((a+b)*.5/h,-20.,20.));return s*s*dt/(2.*h);}
 return abs((tanh(clamp(b/h,-15.,15.))-tanh(clamp(a/h,-15.,15.)))/(2.*ry));}`;
const VOL_FRAG = /* glsl */`
precision highp float; precision highp sampler2D; precision highp sampler3D;
in vec2 vUv; out vec4 o;
uniform mat3 uRot; uniform vec3 uCam; uniform vec4 uRect; uniform vec2 uTan; uniform vec2 uSteps; uniform float uPix;
uniform sampler2D map; uniform sampler3D noi; uniform float ext,mapN;
uniform vec3 cOldIn,cOldOut,cYoung,cHii; uniform vec4 L; /* old,young,hii,dust */ uniform vec4 H; /* 标高 */ uniform vec3 RL; /* 标长 old,young,dust */
uniform vec3 bInv[3]; uniform vec3 bCol[3]; uniform float bPow[3]; uniform vec2 bRot; uniform vec4 uDet; /* f1,f2,w1,w2 */
uniform float inside,compress;
${COMMON}
float F(float s,float c,float k){float q=c+s*s;return k<4.?s/(c*sqrt(q)):s*(3.*c+2.*s*s)/(3.*c*c*q*sqrt(q));}
float ign(vec2 p){return fract(52.9829189*fract(dot(p,vec2(.06711056,.00583715))));}
void main(){
 vec2 ndc=uRect.xy+vUv*uRect.zw; vec3 rd=normalize(uRot*vec3(ndc*uTan,-1.)), ro=uCam;
 float Rs=ext*1.12, bq=dot(ro,rd), cq=dot(ro,ro)-Rs*Rs, dq=bq*bq-cq; o=vec4(0,0,0,1);
 if(dq<=0.)return; dq=sqrt(dq); float t0=max(-bq-dq,0.),t1=-bq+dq; if(t1<=0.)return;
 float imp=length(ro-rd*bq)/Rs, lim=1.-smoothstep(.55,.99,bq<0.?imp:length(ro)/Rs);
 // 核球/晕：每个分量换到缩放空间，密度沿射线有解析原函数
 vec3 so[3],sd[3];float cc[3],sm[3],il[3],nm[3];
 vec3 ro2=vec3(bRot.x*ro.x+bRot.y*ro.z,ro.y,-bRot.y*ro.x+bRot.x*ro.z),rd2=vec3(bRot.x*rd.x+bRot.y*rd.z,rd.y,-bRot.y*rd.x+bRot.x*rd.z);
 for(int k=0;k<3;k++){vec3 a=ro2*bInv[k],b=rd2*bInv[k];float l=length(b);b/=l;float s=dot(a,b);vec3 e=a-b*s;cc[k]=1.+dot(e,e);sm[k]=s;il[k]=l;nm[k]=bInv[k].y/l/(bPow[k]<4.?2.:1.3333);}
 float ady=max(abs(rd.y),1e-4),yr=rd.y<0.?-ady:ady;
 float D=clamp(H.w*1.6/ady,H.w*1.6,mix(1.6,.12,inside)), tc=clamp(-ro.y/yr,t0,t1);
 if(inside>.5&&ady<.35)tc=mix(t0,tc,smoothstep(.02,.35,ady));
 float ua=asinh((t0-tc)/D),ub=asinh((t1-tc)/D);
 float slant=max(inside,smoothstep(.75,.12,ady)); int N=int(mix(uSteps.x,uSteps.y,slant)+.5); float fn=float(N);
 float j=(ign(gl_FragCoord.xy)-.5)*mix(.35,.9,slant);
 float dim=pow(clamp(ady*1.25+.035,0.,1.),.42),dimO=pow(clamp(ady*1.25+.035,0.,1.),.24);vec3 T=vec3(1),C=vec3(0); float ta=t0,tpu=mapN/(2.*ext); vec3 Fa;for(int k=0;k<3;k++)Fa[k]=F(ta*il[k]+sm[k],cc[k],bPow[k]);
 for(int i=1;i<=96;i++){ if(i>N)break;
  float u=mix(ua,ub,i==N?1.:(float(i)+j)/fn),tb=i==N?t1:clamp(tc+D*sinh(u),ta,t1),dt=tb-ta,tm=.5*(ta+tb);
  vec3 p=ro+rd*tm; float r=length(p.xz); vec3 Fb,em=vec3(0);
  for(int k=0;k<3;k++){Fb[k]=F(tb*il[k]+sm[k],cc[k],bPow[k]);em+=bCol[k]*max(Fb[k]-Fa[k],0.)*nm[k];} em*=lim;
  float ya=ro.y+rd.y*ta,yb=ro.y+rd.y*tb,ym=min(abs(ya),abs(yb));if(ya*yb<0.)ym=0.;
  vec3 tau=vec3(0);
  if(r<ext&&ym<H.x*9.){
   float lod=log2(max(tm*uPix,dt*length(rd.xz)*.30)*tpu);
   vec4 m=textureLod(map,p.xz/(2.*ext)+.5,max(lod,0.));m*=m;
   float fd=max(dt*.5,tm*uPix);
   vec2 n=textureLod(noi,p*vec3(5.,9.,5.),log2(fd*5.*48.)).rg;
   vec2 n2=textureLod(noi,p*uDet.x,log2(fd*uDet.x*48.)).rg,n3=textureLod(noi,p.zxy*uDet.y,log2(fd*uDet.y*48.)).rg;
   float hf=textureLod(noi,p.zyx*uDet.y*2.17+.31,log2(fd*uDet.y*2.17*48.)).g-.5;
   float det=(n.y-.5)*1.7+(n2.y-.5)*uDet.z*2.6+(n3.y-.5)*max(uDet.w,.35)*2.4+hf*1.3, soft=(n2.x-.5)*uDet.z+(n3.x-.5)*uDet.w;
   float yo=(n.x-.5)*H.w*2.6+(n2.x-.5)*uDet.z*H.w*1.6;                      // 尘埃层的起伏与“烟囱”
   float hd=H.w*(1.+.6*r),ho=H.x*(1.+.5*r),hy=H.y*(1.+.8*r);
   float cD=colm(ya+yo,yb+yo,rd.y,dt,hd),cO=colm(ya,yb,rd.y,dt,ho),cY=colm(ya+yo*.4,yb+yo*.4,rd.y,dt,hy),cH=colm(ya,yb,rd.y,dt,H.z);
   float rq=max(r-.02,0.);cO=(cO*.84+colm(ya,yb,rd.y,dt,ho*2.8)*.16)*dimO;cY*=dim;cH*=dim;
   em+=mix(cOldIn,cOldOut,smoothstep(.12,.95,r))*(L.x*4.5*m.g*exp(-rq/RL.x)*cO);
   em+=cYoung*(L.y*2.8*m.r*exp(-rq/RL.y)*cY*max(1.+soft*1.6,.1))+cHii*(L.z*1.7*m.a*exp(-rq/(RL.y*1.3))*cH*max(1.+soft*2.,.1));
   tau=vec3(.62,.95,1.42)*(L.w*2.8*m.b*exp(-rq/RL.z)*cD*(det>0.?1.+det*1.35+det*det*1.1:max(1.+det*1.25,.05)));
  }
  vec3 e=exp(-tau);C+=T*em*mix(vec3(1),(1.-e)/max(tau,1e-3),step(1e-3,tau));T*=e;ta=tb;Fa=Fb;
 }
 C/=1.+compress*max(C.r,max(C.g,C.b));
 o=vec4(C,dot(T,vec3(.3,.5,.2)));
}`;

const COMP_VERT = /* glsl */`uniform vec4 uRect;uniform vec2 uUv;out vec2 vUv;void main(){vUv=(position.xy*.5+.5)*uUv;gl_Position=vec4(uRect.xy+(position.xy*.5+.5)*uRect.zw,.9999,1.);}`;
const COMP_FRAG = /* glsl */`
precision highp float;uniform sampler2D t;uniform vec2 uUv,uTs;uniform float fade,gain;uniform vec3 tint;in vec2 vUv;out vec4 o;
vec4 S(vec2 u){return texture(t,clamp(u,uTs*.5,uUv-uTs*.5));}
void main(){ // 双三次（4 次双线性）放大，低分辨率也平滑
 vec2 p=vUv/uTs-.5,f=fract(p);p-=f;vec2 f2=f*f,f3=f2*f,w0=(1.-f)*(1.-f)*(1.-f)/6.,w1=(4.-6.*f2+3.*f3)/6.,w3=f3/6.,w2=1.-w0-w1-w3;
 vec2 g0=w0+w1,g1=w2+w3,a=(p-.5+w1/g0+.0)*uTs,b=(p+1.5+w3/g1+.0)*uTs;a+=uTs*0.;
 vec4 c=(S(a)*g0.x+S(vec2(b.x,a.y))*g1.x)*g0.y+(S(vec2(a.x,b.y))*g0.x+S(b)*g1.x)*g1.y;
 c=mix(c,S(vUv),.35);                                                      // 保留一点锐度
 o=vec4(max(c.rgb,0.)*tint*gain*fade,mix(1.,c.a,fade));}`;

const PT_VERT = /* glsl */`
precision highp float;precision highp sampler2D;${COMMON}
in vec3 position;in vec4 aCol;in float aMag;uniform mat4 projectionMatrix;uniform mat3 uToView;uniform vec3 uCam;uniform sampler2D map;
uniform float ext,sc,focal,fade,bright,tauL,hd,RLd,pr;out vec3 vC;
void main(){vec3 p=position*ext;vec3 v=uToView*(p-uCam)*sc;gl_Position=projectionMatrix*vec4(v,1.);
 float dist=max(-v.z,1e-4*sc);float L=pow(2.,aMag*9.)*bright;
 // 到相机一路上的尘埃光深（5 段）
 vec3 d=uCam-p;float len=length(d);vec3 r=d/len;float lim=abs(r.y)>1e-3?min(len,(hd*4.+abs(p.y))/abs(r.y)):len;lim=min(lim,1.2);float tau=0.,ta=0.;
 for(int i=1;i<=5;i++){float tb=lim*float(i*i)/25.,dt=tb-ta;vec3 q=p+r*(ta+tb)*.5;float m=textureLod(map,q.xz/(2.*ext)+.5,3.).b;tau+=m*m*exp(-length(q.xz)/RLd)*colm(p.y+r.y*ta,p.y+r.y*tb,r.y,dt,hd);ta=tb;}
 vec3 T=exp(-vec3(.62,.95,1.42)*tau*2.8*tauL);
 float z=dist/sc;                                                           // 星系半径为单位的距离
 float mn=max(1.7,.9*pr),E0=focal*.0011/(z*mn),E=L*E0*E0;float s=mn*min(pow(max(E,1.),.16),2.6);gl_PointSize=s;float g=min(E*mn*mn/(s*s),2.6);
 float near=smoothstep(.004,.07,z);
 vC=aCol.rgb*aCol.rgb*T*g*fade*near*(1.+1.5*aCol.a);}`;
const PT_FRAG = /* glsl */`precision highp float;${SPRITE}in vec3 vC;out vec4 o;void main(){o=vec4(vC*starDot(gl_PointCoord)*1.6,1.);}`;

const triGeo = () => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3)); return g; };
const quadGeo = () => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, -1, 0, 1, 1, 0, -1, 1, 0]), 3)); return g; };
const raw = (vertexShader, fragmentShader, uniforms, extra) => new THREE.RawShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: vertexShader.startsWith('precision') || vertexShader.includes('in vec3 position') ? vertexShader : `precision highp float;in vec3 position;${vertexShader}`, fragmentShader, uniforms, depthTest: false, depthWrite: false, toneMapped: false, ...extra });
const U = (v) => ({ value: v });
const ortho = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
const _m = new THREE.Matrix4(), _q = new THREE.Matrix3(), _v = new THREE.Vector3();

export class GalaxyVolume {
  constructor(params = {}) {
    const p = this.p = galaxyParams(params); this.object = new THREE.Group(); this.object.matrixAutoUpdate = false; this.ready = false; this.cache = new Float64Array(24);
    // 局部基：X、Y=法向、Z（右手系）
    const Y = new THREE.Vector3(...p.normal).normalize(), X = p.xAxis ? new THREE.Vector3(...p.xAxis) : (Math.abs(Y.x) < 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 0, 1));
    X.addScaledVector(Y, -X.dot(Y)).normalize(); X.applyAxisAngle(Y, -p.spin); const Z = new THREE.Vector3().crossVectors(X, Y).multiplyScalar(p.flip ? 1 : 1); // X×Y=Z
    if (p.flip) Z.negate();
    this.X = X; this.Y = Y; this.Z = Z;
    this.toLocal = new THREE.Matrix3().set(X.x, X.y, X.z, Y.x, Y.y, Y.z, Z.x, Z.y, Z.z);
    this.fromLocal = this.toLocal.clone().transpose();
    this.cam = new THREE.Vector3(); this.center = new THREE.Vector3(); this.gain = p.gain; this.showPoints = true; this.detail = p.detail ?? 1;
    const c = (a, s = 1) => new THREE.Vector3(...a).multiplyScalar(s), b = p.bulge, k = p.core, h = p.halo, bar = p.bar, inv = (a, f) => new THREE.Vector3(1 / (a * f[0]), 1 / (a * f[1]), 1 / (a * f[2]));
    this.u = {
      uRot: U(new THREE.Matrix3()), uCam: U(this.cam), uRect: U(new THREE.Vector4()), uTan: U(new THREE.Vector2()), uSteps: U(new THREE.Vector2(14, 34)), uPix: U(0.002), map: U(null), noi: U(null), ext: U(p.ext), mapN: U(p.mapSize),
      cOldIn: U(c(p.disc.inner)), cOldOut: U(c(p.disc.outer)), cYoung: U(c(p.young.color)), cHii: U(c(p.hii.color)),
      L: U(new THREE.Vector4(p.disc.L, p.young.L, p.hii.L, p.dust.tau)), H: U(new THREE.Vector4(p.disc.hz, p.young.hz, p.hii.hz, p.dust.hz)), RL: U(new THREE.Vector3(p.disc.h, p.young.h, p.dust.h)),
      bInv: U([inv(b.a, b.flat), inv(k.a, [1, 0.85, 1]), inv(h.a, [1, h.flat, 1])]), bCol: U([c(b.color, b.L), c(k.color, k.L), c(h.color, h.L)]), bPow: U([p.elliptical ? 3 : 5, 3, 3]),
      bRot: U(new THREE.Vector2(Math.cos(bar?.angle ?? 0), Math.sin(bar?.angle ?? 0))), uDet: U(new THREE.Vector4(16, 32, 0, 0)), inside: U(0), compress: U(p.compress ?? 0.10),
    };
    this.volMat = raw(QUAD, VOL_FRAG, this.u, { blending: THREE.NoBlending });
    this.quad = new THREE.Mesh(triGeo(), this.volMat); this.quad.frustumCulled = false; this.qs = new THREE.Scene(); this.qs.add(this.quad);
    this.cu = { t: U(null), uRect: this.u.uRect, uUv: U(new THREE.Vector2(1, 1)), uTs: U(new THREE.Vector2()), fade: U(1), gain: U(1), tint: U(c(p.tint)) };
    // 结果 = 星系发光 + 背景 × 透过率（尘埃会挡住身后的天体）
    this.comp = new THREE.Mesh(quadGeo(), raw(COMP_VERT, COMP_FRAG, this.cu, { transparent: true, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.SrcAlphaFactor }));
    this.comp.frustumCulled = false; this.comp.renderOrder = -10; this.comp.visible = false; this.object.add(this.comp);
  }

  // —— 首次使用时在 GPU 上生成密度贴图与分辨出的恒星点 ——
  /** 生成密度贴图与恒星点。常规情况下由 prepass 懒调用（同步）；大型实例请在加载阶段 await initAsync(r)，分帧完成不卡顿。 */
  init(r) {
    if (this.ready) return; const c = this.#map(r); this.ready = true;
    if (this.p.points > 0) { const px = new Uint8Array(PS * PS * 4), rt = this.#small(r, c); if (rt) { r.readRenderTargetPixels(rt, 0, 0, PS, PS, px); rt.dispose(); } const g = this.#points(px, c.has); while (!g.next().done); }
    c.end();
  }
  async initAsync(r, chunk = 120000) {
    if (this.ready) return; const next = () => new Promise((ok) => requestAnimationFrame(ok)), c = this.#map(r); this.ready = true; const px = new Uint8Array(PS * PS * 4), rt = this.p.points > 0 ? this.#small(r, c) : null; c.end(); await next();
    if (rt) { try { await r.readRenderTargetPixelsAsync(rt, 0, 0, PS, PS, px); } catch { r.readRenderTargetPixels(rt, 0, 0, PS, PS, px); } rt.dispose(); await next(); }
    if (this.p.points > 0) { const g = this.#points(px, c.has, chunk); while (!g.next().done) await next(); }
  }
  #map(r) {
    const p = this.p, has = p.disc.L > 0 || p.young.L > 0, old = r.getRenderTarget(), S = has ? p.mapSize : 4;
    this.map = new THREE.WebGLRenderTarget(S, S, { type: THREE.UnsignedByteType, format: THREE.RGBAFormat, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: true, depthBuffer: false, anisotropy: 4 });
    const A = buildArms(p), b = p.bar;
    const m = this.mapU = { arms: U(A.tex), aInfo: U(A.info), nArm: U(A.n), ext: U(p.ext), seed: U(p.seed % 97), warp: U(p.warp), lop: U(p.lop), shear: U(p.arms.n || p.armTable ? clamp(0.8 / Math.tan(((p.arms.pitch ?? 14) * Math.PI) / 180), 1, 5.5) : p.lop > 0 ? 0 : 0.35), floc: U(p.young.floc), yHole: U(p.young.hole), dHole: U(p.dust.hole), lanes: U(p.dust.lanes), fil: U(p.dust.fil), hyoung: U(p.young.h), hdust: U(p.dust.h), texel: U((2 * p.ext) / S), bar: U(new THREE.Vector4(b?.len ?? 0, b?.width ?? 0.1, Math.cos(b?.angle ?? 0), Math.sin(b?.angle ?? 0))), barL: U(b?.L ?? 0) };
    const mat = raw(QUAD, MAP_FRAG, m, { blending: THREE.NoBlending });
    this.quad.material = mat; r.setRenderTarget(this.map); r.render(this.qs, ortho);
    this.u.map.value = this.map.texture; this.u.mapN.value = S; this.u.noi.value = noise3D(); this.quad.material = this.volMat; r.setRenderTarget(old); this.cache[0] = NaN;
    return { has, mat, end: () => { mat.dispose(); A.tex.dispose(); } };
  }
  #small(r, c) {   // 256² 小图供抽样
    if (!c.has) return null; const old = r.getRenderTarget(), rt = new THREE.WebGLRenderTarget(PS, PS, { type: THREE.UnsignedByteType, depthBuffer: false });
    this.quad.material = c.mat; r.setRenderTarget(rt); r.render(this.qs, ortho); this.quad.material = this.volMat; r.setRenderTarget(old); return rt;
  }
  *#points(px, has, chunk = Infinity) {
    const p = this.p, S = PS, n = p.points, R = rng(p.seed + 5);
    const cdf = [new Float32Array(S * S + 1), new Float32Array(S * S + 1), new Float32Array(S * S + 1)];
    if (has) {
      for (let i = 0; i < S * S; i++) {
        const x = (((i % S) + 0.5) / S * 2 - 1) * p.ext, z = ((((i / S) | 0) + 0.5) / S * 2 - 1) * p.ext, q = Math.hypot(x, z), s = (k) => (px[i * 4 + k] / 255) ** 2;
        const w = [s(1) * Math.exp(-q / (p.disc.h * 1.25)) * p.disc.L, s(0) ** 1.25 * Math.exp(-q / (p.young.h * 1.3)) * p.young.L, s(3) * Math.exp(-q / (p.young.h * 1.5)) * p.hii.L];
        for (let k = 0; k < 3; k++) cdf[k][i + 1] = cdf[k][i] + w[k];
      }
    }
    const pos = new Int16Array(n * 3), col = new Uint8Array(n * 4), mag = new Uint8Array(n), g = () => { let s = 0; for (let i = 0; i < 4; i++) s += R(); return (s - 2) * 1.73; };
    const sech = () => { const u = R() * 1.98 - 0.99; return Math.atanh(u); }, pick = (c) => { const t = R() * c[S * S]; let lo = 0, hi = S * S; while (hi - lo > 1) { const m = (lo + hi) >> 1; if (c[m] <= t) lo = m; else hi = m; } return lo; };
    const ca = Math.cos(p.bar?.angle ?? 0), sa = Math.sin(p.bar?.angle ?? 0), T = [[1, 0.70, 0.42], [1, 0.80, 0.56], [1, 0.90, 0.76], [0.98, 0.95, 0.92], [0.80, 0.88, 1], [0.66, 0.78, 1], [0.56, 0.70, 1]];
    const yf = has ? clamp(0.62 * Math.min(1, p.young.L + 0.1), 0, 0.62) : 0, hf = has && p.hii.L > 0 ? 0.022 * Math.min(1.6, p.hii.L) : 0, bf = has ? 0.06 : 1;
    for (let i = 0; i < n; i++) {
      if (i && i % chunk === 0) yield i;
      const u = R(); let x, y, z, c, m = Math.min(1, -Math.log(1 - R() * 0.9999) * 0.125), a = 0;
      if (u < bf) { // 晕与球状星团
        const a0 = p.elliptical ? p.core.a * 2 : 0.09, k = a0 * Math.tan(R() * 1.478) , ct = R() * 2 - 1, ph = R() * 6.283, st = Math.sqrt(1 - ct * ct);
        x = k * st * Math.cos(ph); z = k * st * Math.sin(ph) * (p.elliptical ? p.bulge.flat[2] : 1); y = k * ct * (p.elliptical ? p.bulge.flat[1] : 0.8); c = T[(R() * 3) | 0]; m *= 0.75;
      } else {
        const t = u < bf + hf ? 2 : u < bf + hf + yf ? 1 : 0, j = pick(cdf[t]);
        x = (((j % S) + R()) / S * 2 - 1) * p.ext; z = ((((j / S) | 0) + R()) / S * 2 - 1) * p.ext; y = sech() * [p.disc.hz, p.young.hz, p.hii.hz][t] * 0.9;
        const q = Math.hypot(x, z);
        if (t === 2) { c = R() < 0.3 ? [1, 0.62, 0.66] : [1, 0.40, 0.46]; m = 0.22 + m; a = 1; } else if (t === 1) { c = T[3 + Math.min(3, (R() * 4.4) | 0)]; m = m * 1.12; } else c = T[Math.min(4, (R() * (2.6 + 2 * q)) | 0)];
      }
      const f = 32767 / p.ext; pos[i * 3] = clamp(x * f, -32767, 32767); pos[i * 3 + 1] = clamp(y * f, -32767, 32767); pos[i * 3 + 2] = clamp(z * f, -32767, 32767);
      for (let k = 0; k < 3; k++) col[i * 4 + k] = Math.sqrt(clamp(c[k] + g() * 0.02, 0, 1)) * 255; col[i * 4 + 3] = a * 255; mag[i] = clamp(m, 0, 1) * 255;
    }
    if (chunk < n) yield n;
    const cnt = new Uint32Array(257), ord = new Uint32Array(n); for (let i = 0; i < n; i++) cnt[256 - mag[i]]++; for (let i = 1; i < 257; i++) cnt[i] += cnt[i - 1]; for (let i = n - 1; i >= 0; i--) ord[--cnt[256 - mag[i]]] = i;
    const re = (a, k) => { const b = new a.constructor(a.length); for (let i = 0; i < n; i++) for (let j = 0, o = ord[i] * k; j < k; j++) b[i * k + j] = a[o + j]; return b; };
    const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(re(pos, 3), 3, true)); geo.setAttribute('aCol', new THREE.BufferAttribute(re(col, 4), 4, true)); geo.setAttribute('aMag', new THREE.BufferAttribute(re(mag, 1), 1, true));
    this.pu = { uToView: U(new THREE.Matrix3()), uCam: this.u.uCam, map: this.u.map, ext: this.u.ext, sc: U(p.R), focal: U(1), fade: U(1), bright: U(1), tauL: U(p.dust.tau), hd: U(p.dust.hz), RLd: U(p.dust.h), pr: U(1) };
    this.pts = new THREE.Points(geo, raw(PT_VERT, PT_FRAG, this.pu, { transparent: true, blending: THREE.AdditiveBlending })); this.pts.frustumCulled = false; this.pts.renderOrder = -5; this.object.add(this.pts);
  }

  /** 屏幕上的半径（设备像素）。小于约 30 像素时建议改用精灵。 */
  pixelRadius(f) { return (this.p.R / Math.max(this.center.length(), 1e-9)) * f.focal; }
  /** 局部坐标（以 R 为单位）→ 相对星系中心的世界方向向量（场景单位） */
  localToWorld(x, y, z, out = new THREE.Vector3()) { return out.set(x, y, z).applyMatrix3(this.fromLocal).multiplyScalar(this.p.R); }

  /** center：星系中心相对相机的位置（THREE.Vector3，场景单位）。相机焦点不在星系中心时，可先设 g.viewDist=视距（场景单位）让点与细节按近景曝光 */
  update(f, cam3, center, fade = 1) {
    const p = this.p, u = this.u; this.center.copy(center); this.fade = fade;
    this.object.visible = fade > 0.002; if (!this.object.visible) return;
    this.cam.copy(center).negate().applyMatrix3(this.toLocal).divideScalar(p.R);
    _q.setFromMatrix4(_m.makeRotationFromQuaternion(cam3.quaternion)); u.uRot.value.copy(this.toLocal).multiply(_q);
    const ty = Math.tan((cam3.fov * Math.PI) / 360), tx = ty * cam3.aspect; u.uTan.value.set(tx, ty);
    // 包围球在屏幕上的矩形
    const Rs = p.R * p.ext * 1.12, D = center.length(), rc = u.uRect.value, q = cam3.quaternion; _v.copy(center).applyQuaternion({ x: -q.x, y: -q.y, z: -q.z, w: q.w });
    this.visible = true;
    if (D < Rs * 1.25) rc.set(-1, -1, 2, 2);
    else {
      const z = -_v.z, s = Rs / Math.sqrt(D * D - Rs * Rs);
      if (z < -Rs) this.visible = false;
      if (z < Rs * 1.3) rc.set(-1, -1, 2, 2);
      else { const k = (D / z) * 1.06, cx = _v.x / z / tx, cy = _v.y / z / ty, ax = (s * k * D / z) / tx, ay = (s * k * D / z) / ty, x0 = clamp(cx - ax, -1, 1), x1 = clamp(cx + ax, -1, 1), y0 = clamp(cy - ay, -1, 1), y1 = clamp(cy + ay, -1, 1); if (x1 - x0 < 1e-3 || y1 - y0 < 1e-3) this.visible = false; rc.set(x0, y0, x1 - x0, y1 - y0); }
    }
    this.comp.visible = this.visible && this.ready; this.cu.fade.value = fade; this.cu.gain.value = this.gain;
    if (this.pts) {
      this.pts.visible = this.showPoints && this.visible; const c = this.pu; c.focal.value = f.focal; c.pr.value = f.pr; c.fade.value = fade * this.gain; c.uToView.value.copy(u.uRot.value).transpose();
      const px = this.pixelRadius(f); c.bright.value = p.pointGain * clamp(px / 900, 0.15, 1.0);
      this.pts.geometry.setDrawRange(0, Math.floor(p.points * f.quality.points * clamp(px / 260, 0.15, 1)));
    }
    const vd = Math.min((this.viewDist ?? D) / p.R, D / p.R + 1); if (this.pts) this.pu.bright.value *= clamp(vd / 0.9, 0.02, 1) ** 1.7;
    // 细节噪声：随离盘面的距离换倍频，近看始终有细节
    const dd = clamp(vd, 0.004, 1), lv = Math.log2(3.2 / Math.min(dd, 0.6)), k0 = Math.floor(lv), t = lv - k0; u.uDet.value.set(2 ** (k0 + 1), 2 ** (k0 + 2), 0.75 * (1 - t) + 0.25, 0.75 * t);
    u.inside.value = smoothstep(0.9, 0.55, Math.hypot(this.cam.x, this.cam.z)) * smoothstep(0.12, 0.03, Math.abs(this.cam.y));
  }

  prepass(r, f, cam3) {
    if (!this.object.visible) return; if (!this.ready) this.init(r);
    if (!this.visible) return; this.comp.visible = true;
    const u = this.u, rc = u.uRect.value, qs = f.quality.scale ?? 1, W = f.w * f.pr, H = f.h * f.pr;
    const el = Math.abs(this.cam.y) / Math.max(this.cam.length(), 1e-6), slant = Math.max(u.inside.value, smoothstep(0.6, 0.15, el));
    const sc = lerp(0.85, 0.66, slant) * lerp(0.62, 1, clamp((qs - 0.55) / 0.45, 0, 1)) * (f.quality.mode === 'low' ? 0.75 : 1), cap = Math.sqrt(2.6e6 / Math.max(1, W * H * sc * sc * rc.z * rc.w / 4)), s = sc * Math.min(1, cap);
    const w = Math.max(8, Math.ceil((W * rc.z) / 2 * s)), h = Math.max(8, Math.ceil((H * rc.w) / 2 * s));
    u.uSteps.value.set(Math.round(lerp(12, 26, qs) * this.detail), Math.round(lerp(26, 76, qs) * this.detail)); u.uPix.value = (2 * u.uTan.value.y) / H / s;
    if (!this.rt || this.rt.width < w || this.rt.height < h || this.rt.width * this.rt.height > 5 * w * h) {
      this.rt?.dispose(); this.rt = new THREE.WebGLRenderTarget(Math.ceil(w * 1.15), Math.ceil(h * 1.15), { type: THREE.HalfFloatType, format: THREE.RGBAFormat, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false }); this.cache[0] = NaN;
    }
    // 视角没变就不重算
    const e = u.uRot.value.elements, k = this.cache, c = this.cam; let same = true; const put = (i, v) => { if (k[i] !== v) { same = false; k[i] = v; } };
    put(0, c.x); put(1, c.y); put(2, c.z); for (let i = 0; i < 9; i++) put(3 + i, e[i]); put(12, rc.x); put(13, rc.y); put(14, rc.z); put(15, rc.w); put(16, w); put(17, h); put(18, u.uSteps.value.y); put(19, u.uTan.value.x);
    if (!same) { this.rt.viewport.set(0, 0, w, h); this.rt.scissor.set(0, 0, w, h); this.quad.material = this.volMat; r.setRenderTarget(this.rt); r.render(this.qs, ortho); }
    const cu = this.cu; cu.t.value = this.rt.texture; cu.uUv.value.set(w / this.rt.width, h / this.rt.height); cu.uTs.value.set(1 / this.rt.width, 1 / this.rt.height);
  }
  dispose() { this.map?.dispose(); this.rt?.dispose(); this.comp.geometry.dispose(); this.quad.geometry.dispose(); this.volMat.dispose(); this.comp.material.dispose(); this.pts?.geometry.dispose(); this.pts?.material.dispose(); this.ready = false; }
}
