// 著名星云/星团目录（真实坐标与距离）与星云体渲染材质。颜色与形态为示意，按类型取物理依据：
// Hα/[N II] 红、[O III] 青绿、反射星云蓝、同步辐射蓝白。
import * as THREE from 'three';
import { PC, radecToWorld } from '../core/frames.js';
import { noise3D } from './GalaxyVolume.js';

// [id, 中文, 英文, 副标题, 别名, 类型, ra, dec, 距离pc, 半径pc, 种子, 优先级, 介绍, facts]
const N = [
  ['m42', '猎户座大星云', 'Orion Nebula', 'M42', ['M42', 'NGC 1976'], 'hii', 83.822, -5.391, 412, 3.7, 3, 60, '离我们最近的大质量恒星诞生地，肉眼可见的“猎户佩剑”。中心四颗年轻的“猎户四边形”恒星用紫外线点亮了整团气体，周围藏着上千颗刚出生的恒星与原行星盘。', [['跨度', '约 24 光年'], ['年龄', '约 200 万年']]],
  ['m1', '蟹状星云', 'Crab Nebula', 'M1 · 1054 年超新星遗迹', ['M1', 'NGC 1952', '天关客星'], 'crab', 83.633, 22.0145, 2000, 1.7, 5, 58, '公元 1054 年，宋代司天监记录了“天关客星”——一颗白昼可见的超新星，蟹状星云就是它的残骸。中心的脉冲星每秒自转 30 圈，驱动整个星云发光，气体仍以每秒 1500 公里膨胀。', [['跨度', '约 11 光年'], ['中心天体', '脉冲星 33 毫秒']]],
  ['m16', '鹰状星云', 'Eagle Nebula', 'M16 · 创生之柱', ['M16', 'NGC 6611', '创生之柱'], 'hii', 274.70, -13.81, 1740, 10, 8, 52, '哈勃与韦布拍摄的“创生之柱”所在地：数光年高的尘埃柱正被年轻恒星的辐射蚀刻，柱中孕育着新的恒星。', [['跨度', '约 70 光年'], ['创生之柱', '高约 4–5 光年']]],
  ['ngc3372', '船底座星云', 'Carina Nebula', 'NGC 3372', ['NGC 3372', '海山二'], 'hii', 161.265, -59.684, 2350, 35, 11, 54, '银河系最大、最亮的恒星形成区之一，跨度是猎户座大星云的十倍以上，内部有濒临爆发的海山二和数十颗 O 型巨星。', [['跨度', '约 230–460 光年']]],
  ['m45', '昴星团', 'Pleiades', 'M45 · 七姐妹', ['M45', '七姐妹', 'Seven Sisters'], 'ref', 56.75, 24.117, 136, 3.6, 13, 60, '肉眼可见的年轻疏散星团，约一亿岁，成员上千颗。蓝色辉光来自星团正好穿过的一片尘埃云对星光的反射。这里的亮星均为真实三维位置。', [['年龄', '约 1 亿年'], ['成员', '1000 余颗']]],
  ['hyades', '毕星团', 'Hyades', '最近的疏散星团', ['Melotte 25', 'Hyades'], 'none', 66.75, 15.87, 47, 6, 0, 46, '离太阳最近的疏散星团，构成金牛的 V 字形脸庞，约 6.5 亿岁。它是天文学家校准恒星距离的基石。', [['年龄', '约 6.5 亿年']]],
  ['m8', '礁湖星云', 'Lagoon Nebula', 'M8', ['M8', 'NGC 6523'], 'hii', 270.92, -24.38, 1325, 15, 17, 42, '人马座中肉眼可见的发射星云，一条黑暗的尘埃“礁湖”横贯其间。', [['跨度', '约 110 光年']]],
  ['m20', '三叶星云', 'Trifid Nebula', 'M20', ['M20', 'NGC 6514'], 'trif', 270.60, -23.03, 1260, 4.5, 19, 38, '集发射、反射、暗星云于一身：红色的电离氢被三道尘埃带分割，旁边是散射星光的蓝色反射星云。', []],
  ['m17', '欧米伽星云', 'Omega Nebula', 'M17 · 天鹅星云', ['M17', 'NGC 6618', '天鹅星云'], 'hii', 275.196, -16.171, 1980, 7, 23, 36, '银河系最亮、质量最大的恒星形成区之一，藏着约 800 颗年轻恒星组成的星团。', []],
  ['rosette', '玫瑰星云', 'Rosette Nebula', 'NGC 2237', ['NGC 2237', 'Caldwell 49'], 'ring', 97.98, 4.94, 1550, 20, 29, 42, '中心的年轻星团 NGC 2244 用星风吹出一个空洞，使星云状如一朵盛开的玫瑰。', [['跨度', '约 130 光年']]],
  ['ngc7000', '北美洲星云', 'North America Nebula', 'NGC 7000', ['NGC 7000'], 'hii', 314.75, 44.33, 795, 13, 31, 34, '轮廓酷似北美大陆的巨大电离氢云，位于天津四附近，视面积超过十个满月。', []],
  ['horsehead', '马头星云', 'Horsehead Nebula', '巴纳德33', ['Barnard 33', 'IC 434'], 'dark', 85.25, -2.458, 400, 2.2, 37, 40, '浓密的冷尘埃在红色辉光前投下马头形的剪影，内部正在形成低质量恒星。', []],
  ['m57', '环状星云', 'Ring Nebula', 'M57', ['M57', 'NGC 6720'], 'pn', 283.396, 33.029, 790, 0.30, 41, 40, '一颗类太阳恒星临终时抛出的外壳，中央留下炽热的白矮星——这也是太阳约 70–80 亿年后的样子。', [['大小', '约 2 光年']]],
  ['helix', '螺旋星云', 'Helix Nebula', 'NGC 7293 · 上帝之眼', ['NGC 7293', '上帝之眼'], 'pn', 337.41, -20.837, 200, 0.45, 43, 42, '离地球最近的行星状星云之一，因形似巨眼而被称为“上帝之眼”。内缘有数万个彗星状的气体结。', [['跨度', '约 3 光年']]],
  ['m27', '哑铃星云', 'Dumbbell Nebula', 'M27', ['M27', 'NGC 6853'], 'pn', 299.90, 22.72, 389, 0.44, 47, 32, '人类发现的第一个行星状星云（1764 年，梅西耶）。', []],
  ['catseye', '猫眼星云', "Cat's Eye Nebula", 'NGC 6543', ['NGC 6543'], 'pn', 269.64, 66.633, 1000, 0.10, 53, 32, '结构最复杂的行星状星云之一，层层嵌套的气壳记录了垂死恒星每隔约 1500 年一次的脉动。', []],
  ['veil', '面纱星云', 'Veil Nebula', '天鹅座环', ['Cygnus Loop', 'NGC 6960', 'NGC 6992'], 'snr', 312.75, 30.9, 735, 18, 59, 40, '约一两万年前一颗大质量恒星爆炸留下的激波，如薄纱般的丝缕是激波扫过星际气体时的辉光。', [['跨度', '约 120 光年']]],
  ['casa', '仙后座 A', 'Cassiopeia A', '超新星遗迹', ['Cas A', '3C 461'], 'snr', 350.85, 58.815, 3400, 2.6, 61, 38, '约 1680 年前后抵达地球的超新星之光所留下的遗迹，是太阳系外最强的射电源；中心有一颗仅三百余岁的中子星。', []],
  ['velasnr', '船帆座超新星遗迹', 'Vela Supernova Remnant', '约 1.1 万年前爆发', ['Vela SNR'], 'snr', 128.5, -45.8, 287, 18, 67, 34, '约 1.1 万年前爆发的超新星遗迹，内含每秒转动 11 圈的船帆座脉冲星。', []],
  ['m44', '鬼星团', 'Beehive Cluster', 'M44 · 蜂巢星团', ['M44', '蜂巢星团', 'Praesepe'], 'oc', 130.1, 19.67, 187, 4.5, 71, 34, '中国古称“积尸气”，肉眼看如一团朦胧白雾；伽利略用望远镜首次将它分解为恒星。', [['年龄', '约 6–7 亿年']]],
  ['double', '英仙座双星团', 'Double Cluster', 'NGC 869 / 884', ['NGC 869', 'NGC 884', 'h Persei'], 'oc', 35.1, 57.13, 2300, 12, 73, 36, '两个只有约 1400 万岁的年轻星团比肩而立，坐落在英仙臂上，满是炽热的蓝超巨星。', [['年龄', '约 1400 万年']]],
  ['m7', '托勒密星团', 'Ptolemy Cluster', 'M7', ['M7', 'NGC 6475'], 'oc', 268.46, -34.79, 280, 4, 79, 28, '公元 130 年托勒密就记录过的疏散星团，在天蝎尾端清晰可见。', []],
  ['jewelbox', '珠宝盒星团', 'Jewel Box', 'NGC 4755', ['NGC 4755'], 'oc', 193.4, -60.37, 1950, 3, 83, 30, '南十字座旁色彩斑斓的年轻星团，一颗红超巨星点缀在一群蓝星之中。', []],
];
const KIND = { hii: '发射星云', crab: '超新星遗迹', ref: '疏散星团', none: '疏散星团', trif: '发射/反射星云', ring: '发射星云', dark: '暗星云', pn: '行星状星云', snr: '超新星遗迹', oc: '疏散星团' };
const lyf = (pc) => { const d = pc * 3.261563777; return d < 1e4 ? `${Math.round(d).toLocaleString('en')} 光年` : `${(d / 1e4).toFixed(2)} 万光年`; };
export const NEBULAE = N.map(([id, name, en, sub, alias, type, ra, dec, d, r, seed, pr, desc, facts]) => ({ id, name, en, sub, alias, type, d, r, seed, pc: radecToWorld(ra, dec, d),
  target: { id, name, en, sub, alias, kind: 'nebula', pos: radecToWorld(ra, dec, d * PC), radius: r * PC, minD: r * PC * 0.25, viewLogD: Math.log10(r * PC * 3.0), priority: pr, show: [Math.max(14, Math.log10(r * PC * 0.2)), pr > 50 ? 20.7 : pr > 38 ? 20.3 : 19.9], desc, facts: [['类型', KIND[type]], ['距离', lyf(d)], ...facts], origin: type === 'none' || type === 'oc' ? 'observed' : 'artistic' } }));

// 类型参数：c1 核心、c2 主体、c3 外缘；s=(壳层, 丝状, 尘埃, 中心空腔)；k=(亮度, 团块度, 湍动, 蓝色连续谱)
const P = {
  hii: { c1: [0.42, 0.92, 0.90], c2: [1.0, 0.36, 0.36], c3: [0.78, 0.12, 0.13], s: [0.0, 0.60, 1.35, 0.20], k: [1.0, 1.0, 1.0, 0.0], f: [1, 1, 1] },
  trif: { c1: [1.0, 0.75, 0.8], c2: [1.0, 0.30, 0.36], c3: [0.22, 0.38, 0.85], s: [0.0, 0.3, 1.5, 0.10], k: [1.0, 0.9, 0.8, 0.35], f: [1, 1, 1] },
  ring: { c1: [0.45, 0.80, 0.85], c2: [1.0, 0.32, 0.36], c3: [0.70, 0.12, 0.15], s: [0.75, 0.5, 0.9, 0.45], k: [1.1, 1.0, 0.9, 0.0], f: [1, 1, 0.9] },
  dark: { c1: [1.0, 0.35, 0.32], c2: [0.85, 0.22, 0.22], c3: [0.35, 0.10, 0.12], s: [0.0, 0.2, 4.2, 0.0], k: [0.8, 0.5, 1.2, 0.05], f: [1, 1, 1] },
  crab: { c1: [0.55, 0.72, 1.0], c2: [1.0, 0.50, 0.24], c3: [0.80, 0.24, 0.16], s: [0.40, 1.6, 0.25, 0.0], k: [0.95, 0.9, 1.1, 0.75], f: [1, 0.72, 0.82] },
  snr: { c1: [0.25, 0.75, 0.95], c2: [1.0, 0.30, 0.26], c3: [0.35, 0.60, 1.0], s: [1.0, 2.0, 0.0, 0.70], k: [1.1, 1.2, 0.8, 0.03], f: [1, 0.9, 1] },
  pn: { c1: [0.22, 0.75, 0.80], c2: [0.55, 0.95, 0.62], c3: [1.0, 0.30, 0.20], s: [0.9, 0.35, 0.15, 0.42], k: [1.0, 0.35, 0.35, 0.0], f: [1, 0.78, 0.82] },
  ref: { c1: [0.45, 0.65, 1.0], c2: [0.30, 0.50, 1.0], c3: [0.16, 0.30, 0.75], s: [0.0, 1.0, 0.25, 0.0], k: [0.34, 1.3, 1.3, 0.12], f: [1, 1, 1] },
};
const V3 = (a) => new THREE.Vector3(...a), V4 = (a) => new THREE.Vector4(...a), U = (value) => ({ value });

export const NEB_VERT = `precision highp float;in vec3 position;uniform vec4 rect;out vec2 ndc;void main(){ndc=rect.xy+(position.xy*.5+.5)*rect.zw;gl_Position=vec4(ndc,0.,1.);}`;
/** 离屏合成：颜色 = 自身发光 + 后方×透过率；alpha 累乘透过率 */
export const NEB_BLEND = { blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.SrcAlphaFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.SrcAlphaFactor };
/** 一个星云 = 屏幕上的一个方形片，片元内沿视线步进球体积（在低分辨率 RT 中绘制） */
export function nebulaMaterial(type, seed) {
  const p = P[type]; return new THREE.RawShaderMaterial({
    glslVersion: THREE.GLSL3, depthTest: false, depthWrite: false, transparent: true, side: THREE.DoubleSide,
    ...NEB_BLEND,
    uniforms: { rect: U(new THREE.Vector4()), tanF: U(new THREE.Vector2()), rot: U(new THREE.Matrix3()), ro: U(new THREE.Vector3()), noi: U(noise3D()), c1: U(V3(p.c1)), c2: U(V3(p.c2)), c3: U(V3(p.c3)), s: U(V4(p.s)), k: U(V4(p.k)), inv: U(new THREE.Vector3(1 / p.f[0], 1 / p.f[1], 1 / p.f[2])), seed: U(seed * 0.137), steps: U(22), fade: U(1), pix: U(0.01) },
    vertexShader: NEB_VERT,
    fragmentShader: `precision highp float;precision highp sampler3D;in vec2 ndc;out vec4 o;
uniform vec2 tanF;uniform mat3 rot;uniform vec3 ro,c1,c2,c3,inv;uniform vec4 s,k;uniform sampler3D noi;uniform float seed,steps,fade,pix;
float ign(vec2 p){return fract(52.9829189*fract(dot(p,vec2(.06711056,.00583715))));}
vec4 den(vec3 p,float lod){vec3 pe=p*inv;vec2 a=textureLod(noi,p*.36+seed,0.).rg;vec3 w=(vec3(a.x,textureLod(noi,p.yzx*.41+seed+.3,0.).r,a.y)-.5)*k.z;
  vec2 e=textureLod(noi,(p+w*.32)*.92+seed*3.,max(lod-1.7,0.)).rg;vec2 g=textureLod(noi,(p+w*.42)*2.6+seed*7.,lod).rg;vec2 h=textureLod(noi,(p+w*.42).zxy*6.7+seed*5.,lod+1.36).rg;h=mix(h,textureLod(noi,(p+w*.42).yzx*17.+seed*11.,lod+2.7).rg,.38);
  float r=length(pe+w*.30)+(a.x-.5)*.5*k.z;
  float env=mix(smoothstep(1.10,.30,r),exp(-(r-.74)*(r-.74)*44.),s.x);
  float cav=s.w>.01?mix(.10,1.,smoothstep(s.w*.45,s.w*1.1,r)):1.;
  float cl=clamp((e.x-.5)*2.3+(g.x-.5)*1.6+(h.x-.5)*1.5+.36,0.,1.),fil=pow(clamp((e.y-.5)*1.15+(g.y-.5)*1.0+(h.y-.5)*1.05+.55,0.,1.),4.);
  float d=env*cav*(mix(1.,cl*cl*3.2,min(k.y,1.))*(1.-min(s.y,1.)*.72)+fil*s.y*2.4);
  float du=s.z*mix(env,smoothstep(1.2,.6,r),.4)*pow(clamp((e.y-.5)*1.5+(g.x-.5)*1.1+(h.y-.5)*1.2+.20+.22*smoothstep(.1,.8,r),0.,1.),2.)*smoothstep(.06,.40,r)*9.;
  return vec4(d,du,r+(g.x-.5)*.35,e.x);}
float dustLite(vec3 p,float lod){vec2 e=textureLod(noi,p*.92+seed*3.,max(lod-1.7,0.)).rg;float r=length(p*inv);   // 简化版，只采 2 次
  vec2 g=textureLod(noi,p*2.6+seed*7.,lod).rg;float d=clamp((e.y-.5)*1.5+(g.x-.5)*1.1+.20+.22*smoothstep(.1,.8,r),0.,1.);return s.z*smoothstep(1.2,.5,r)*d*d*smoothstep(.06,.40,r)*9.;}
void main(){vec3 rd=normalize(rot*vec3(ndc*tanF,-1.));const float RS=1.35;float b=dot(ro,rd),q=b*b-dot(ro,ro)+RS*RS;if(q<=0.)discard;q=sqrt(q);
 float t0=max(-b-q,0.),t1=-b+q;if(t1<=0.)discard;int n=int(steps);float dt=(t1-t0)/steps,t=t0+dt*ign(gl_FragCoord.xy);
 float T=1.;vec3 C=vec3(0);float lod=max(0.,log2(max(pix*max(length(ro)-1.,.1),dt*.10)*48.*2.6));
 for(int i=0;i<60;i++){if(i>=n)break;vec3 p=ro+rd*t;t+=dt;float l=length(p);if(l>1.34)continue;vec4 v=den(p,lod);
  float s1=dustLite(p-p/max(l,.05)*.10,lod+.5);                                   // 朝中心热星一侧的遮挡 → 受光面更亮
  float lit=exp(-s1*.10)*(1.+1.3*clamp((v.y-s1)*.22,0.,1.));float ex=1./(.44+l*l*2.4);
  vec3 col=mix(c1,c2,smoothstep(.08,.55,v.z));col=mix(col,c3,smoothstep(.50,1.0,v.z));
  vec3 em=col*v.x*ex*lit+c1*k.w*exp(-l*l*5.)*(.35+v.w)*1.3;float A=exp(-v.y*dt);
  C+=T*em*dt*k.x*.80;T*=A;}
 float mx=max(C.r,max(C.g,C.b));C*=1.25/(1.25+mx*.85);                                // 按最亮通道压缩：核心不泛白，留住颜色与丝缕
 float gl=exp(-max(length(ro-rd*b),0.)*3.2)*.03*k.x;C+=c2*gl*smoothstep(1.35,.6,length(ro-rd*b));
 o=vec4(C*fade,mix(1.,T,fade));}`,
  });
}
