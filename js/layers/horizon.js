// 可观测宇宙的边缘：宇宙微波背景天球（真实 Planck 数据）、粒子视界、宇宙黎明与各时代的等红移球面。
// 整层是一个全屏三角形里的解析求交，边缘天然抗锯齿。
import * as THREE from 'three';
import { GPC, smoothstep, comovingMpc, lookbackGyr, ageGyr } from '../core/frames.js';

const R_H = 14.26, R_LS = 13.99;
const EPOCHS = [['z05', 0.5], ['z1', 1], ['z2', 2], ['z3', 3], ['z6', 6], ['z10', 10]];
const ER = EPOCHS.map(([, z]) => comovingMpc(z) / 1000);

const FRAG = /* glsl */`
precision highp float;varying vec2 vUv;
uniform mat3 uView;uniform vec2 uTan;uniform vec3 uCam;uniform float uPix,fade,uCmb,uIn,uRing,uDawn,uT,uSharp;
uniform sampler2D uMap;uniform float uR[${ER.length}];
const float PI=3.14159265;
// Planck 官方色标的克制版：蓝 → 浅蓝 → 米白 → 橙 → 暗红
vec3 pal(float x){
  vec3 a=vec3(.015,.07,.30),b=vec3(.13,.36,.66),c=vec3(.80,.74,.64),d=vec3(.86,.38,.10),e=vec3(.42,.055,.02);
  x=clamp(x,0.,1.);return x<.28?mix(a,b,x/.28):x<.5?mix(b,c,(x-.28)/.22):x<.74?mix(c,d,(x-.5)/.24):mix(d,e,(x-.74)/.26);
}
float cmb(vec3 n,float px){ // n：世界方向（+X=l0°，+Y=北银极，+Z=l270°）
  float l=atan(-n.z,n.x),b=asin(clamp(n.y,-1.,1.));
  return textureLod(uMap,vec2(l/(2.*PI),b/PI+.5),max(log2(px/.00153)+uSharp,0.)).r;
}
void main(){
  vec2 q=vUv*2.-1.;vec3 d=normalize(uView*vec3(q*uTan,-1.));
  float b=dot(uCam,d),cc=dot(uCam,uCam);vec3 pc=uCam-b*d;float imp=length(pc);  // imp：视线到我们的最近距离
  float aa=max(-b,.5)*uPix;                                                      // 一个像素对应的 Gpc
  bool inside=cc<${(R_LS * R_LS).toFixed(4)};vec3 o=vec3(0.);
  float q2=${(R_LS * R_LS).toFixed(4)}-imp*imp,cov=inside?1.:clamp((${R_LS.toFixed(2)}-imp)/(aa*1.4)+.5,0.,1.);   // 轮廓处按像素覆盖率平滑
  if(cov>0.){
    float s=sqrt(max(q2,0.)),mu=min(s/${R_LS.toFixed(2)},1.);      // 夹住舍入误差：负底数的 pow 在 Metal 上是 NaN
    // 远侧
    float t=-b+s;
    if(t>0.){
      vec3 n=(uCam+d*t)/${R_LS.toFixed(2)};float g=cmb(n,t*uPix/${R_LS.toFixed(2)}/max(mu,.2));
      vec3 c=pal((g-.5)*1.05+.5);
      float w=1.-mu,rim=w*w*w;
      c*=mix(min(abs(g-.5)*4.2,1.3),1.,w*w);o+=c*(inside?uIn*1.8:(.014+.10*rim)*uCmb)*cov;
    }
    t=-b-s;
    if(!inside&&t>0.){
      vec3 n=(uCam+d*t)/${R_LS.toFixed(2)};float g=cmb(n,t*uPix/${R_LS.toFixed(2)}/max(mu,.2));
      vec3 c=pal((g-.5)*1.05+.5);
      // 薄壳：越靠近边缘视线穿过的壳层越长，因此中央通透、边缘增亮
      float w=1.-mu,w2=w*w,rim=.022+.115*w2+.62*w2*w2*w;
      c*=mix(min(abs(g-.5)*4.2,1.3),1.,min(w*1.7,1.));                                     // 中央只显出起伏，平均色透明，保持通透
      o+=c*rim*uCmb*cov;
      o+=vec3(.95,.42,.16)*w2*w2*w2*w2*w*.8*uCmb*cov;                                   // 余晖
    }
  }
  if(!inside&&b<0.){
    // 粒子视界（465 亿光年）：最后散射面之外极薄的一层
    float e=(imp-${R_H.toFixed(2)})/max(aa*.9,.012);
    o+=vec3(.42,.56,.86)*exp(-e*e)*.30*uCmb;
    float h=max(imp-${R_LS.toFixed(2)},0.);o+=vec3(.55,.26,.12)*exp(-h*3.2)*.10*uCmb*(1.-cov);
  }
  // 宇宙黎明：约 1.8–5 亿年间第一代恒星点亮的薄雾层（z≈9–17，9.6–11.1 Gpc）
  if(uDawn>0.){
    float x=(imp-10.1)/1.15;o+=vec3(.10,.17,.34)*(exp(-x*x)*.085+.035*(1.-smoothstep(8.,11.6,imp)))*uDawn*(inside?.4:1.);
  }
  // 等红移球面的轮廓线
  if(uRing>0.)for(int i=0;i<${ER.length};i++){
    float e=(imp-uR[i])/max(aa*.8,.004);float side=b<0.?1.:0.;
    o+=vec3(.55,.70,.95)*(exp(-e*e)*.34+.045*exp(-abs(imp-uR[i])/(uR[i]*.02)))*uRing*side*step(uR[i]*1.02,length(uCam));
  }
  gl_FragColor=vec4(o*fade,1.);
}`;

export default class Horizon {
  id = 'horizon'; unit = GPC; range = [25.95, 26.55, 28, 29];
  options = [
    { key: 'cmb', label: '宇宙微波背景', type: 'range', min: 0, max: 2, step: 0.05, default: 1, hint: 'Planck 卫星实测的 138 亿年前的光' },
    { key: 'epochs', label: '时代刻度', type: 'toggle', default: false, hint: '等红移球面：越远的地方，看到的越古老' },
  ];
  cmb = 1; epochs = false; ring = 0;

  async load(engine) {
    this.engine = engine;
    const map = await engine.loader.texture('textures/cmb.jpg', { srgb: false, repeat: true, aniso: 1, sizeHint: 1.55e6 });
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
    const v = (x) => ({ value: x });
    this.mat = new THREE.ShaderMaterial({
      vertexShader: 'varying vec2 vUv;void main(){vUv=position.xy*.5+.5;gl_Position=vec4(position.xy,0.,1.);}', fragmentShader: FRAG,
      uniforms: { uView: v(new THREE.Matrix3()), uTan: v(new THREE.Vector2()), uCam: v(new THREE.Vector3()), uPix: v(1), fade: v(1), uCmb: v(1), uIn: v(0), uRing: v(0), uDawn: v(1), uT: v(0), uSharp: v(0.8), uMap: v(map), uR: v(ER) },
      transparent: true, depthWrite: false, depthTest: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
    });
    this.mesh = new THREE.Mesh(g, this.mat); this.mesh.frustumCulled = false; this.root.add(this.mesh);
  }
  update(f, cam3) {
    const u = this.mat.uniforms, tan = Math.tan((f.fov * Math.PI) / 360);
    u.uView.value.setFromMatrix4(cam3.matrixWorld); u.uTan.value.set((tan * f.w) / f.h, tan); u.uPix.value = 1 / f.focal;
    u.uCam.value.set(f.cam[0] / GPC, f.cam[1] / GPC, f.cam[2] / GPC); u.fade.value = this.fade;
    u.uCmb.value = this.cmb; u.uIn.value = this.cmb * 0.045 * smoothstep(26.15, 27.0, f.logR);
    this.ring += ((this.epochs ? 1 : 0) - this.ring) * Math.min(1, f.dt * 4); u.uRing.value = this.ring < 0.01 ? 0 : this.ring;
    const c3 = this.engine.camera3.matrixWorld.elements; this.right = [c3[0], c3[1], c3[2]]; this.up = [c3[4], c3[5], c3[6]];
  }
  setOption(k, v) { if (k === 'cmb') this.cmb = v; else if (k === 'epochs') this.epochs = v; }

  /** 球面标签贴在当前视角的轮廓上（ang：从正上方起顺时针的角度）；被选为目的地时回到球心 */
  limb(id, r, ang) {
    const s = Math.sin(ang) * r * GPC, c = Math.cos(ang) * r * GPC, out = [0, 0, 0];
    return () => {
      if (!this.right || this.engine.cam.target?.id === id) { out[0] = out[1] = out[2] = 0; return out; }
      for (let i = 0; i < 3; i++) out[i] = this.right[i] * s + this.up[i] * c; return out;
    };
  }
  targets() {
    const PI = Math.PI, Gly = (z) => (comovingMpc(z) * 3.26156e-3 * 10).toFixed(0), yi = (gyr) => (gyr >= 1 ? `${(gyr * 10).toFixed(0)} 亿年` : `${(gyr * 10).toFixed(1)} 亿年`);
    const epoch = {
      z05: ['太阳系诞生之前', '太阳要再过几亿年才会从一团星云中形成。宇宙膨胀刚由减速转为加速不久，暗能量正逐渐占据上风。'],
      z1: ['星系正在成形', '宇宙只有今天一半大。大型旋涡星系逐渐定型，星系团正在聚集。'],
      z2: ['宇宙正午', '恒星形成最旺盛的年代，星系里诞生恒星的速度是今天的十倍，类星体也最为活跃。'],
      z3: ['类星体时代', '超大质量黑洞疯狂吞噬物质，在百亿光年外仍清晰可见。'],
      z6: ['再电离接近尾声', '第一批星系的紫外光几乎把弥漫宇宙的中性氢全部重新电离，宇宙对紫外光变得透明。'],
      z10: ['最初的星系', '詹姆斯·韦布空间望远镜正在这里寻找第一代星系。它们又小又亮，数量比预想的多。'],
    };
    const T = [
      { id: 'observable-universe', name: '可观测宇宙', en: 'Observable Universe', sub: '半径 465 亿光年', alias: ['宇宙', '粒子视界', '宇宙边缘', 'universe', 'horizon'], kind: 'universe', pos: this.limb('observable-universe', R_H, -0.62), radius: 0.2 * GPC, minD: 2e26, show: [26.72, 28], priority: 96, viewLogD: 27.07, origin: 'observed',
        desc: '以我们为中心、半径 465 亿光年的球：自大爆炸以来，只有这个范围内的光来得及抵达地球。它并不是宇宙的边界——外面仍有宇宙，很可能延伸到远得多的地方，甚至无限；只是那里的光还在路上。宇宙中每个观测者都有自己的一颗“可观测宇宙”。',
        facts: [['半径（今天）', '465 亿光年（14.26 Gpc）'], ['直径', '约 930 亿光年'], ['年龄', '137.9 ± 0.2 亿年'], ['星系数量', '估计数千亿至约 2 万亿个'], ['成分', '暗能量 68.9% · 暗物质 26.2% · 普通物质 4.9%'], ['普通物质总质量', '约 1.5×10⁵³ 千克'], ['为何大于 138 亿光年', '光在赶路时，空间本身也在膨胀']] },
      { id: 'cmb', name: '宇宙微波背景', en: 'Cosmic Microwave Background', sub: '大爆炸 38 万年后的光', alias: ['CMB', '微波背景', '3K 背景辐射', '普朗克'], kind: 'universe', pos: this.limb('cmb', R_LS, 0.72), radius: 0.2 * GPC, minD: 1.5e26, show: [26.55, 28], priority: 90, viewLogD: 27.0, origin: 'observed',
        desc: '宇宙中最古老的光。大爆炸约 38 万年后，炽热等离子体冷却成中性原子，光第一次得以自由穿行；它走了 138 亿年，从可见光被拉长成微波，均匀地充满整个天空。球面上的斑纹是 Planck 卫星实测的温度起伏：橙红略热、蓝色略冷，相差仅约十万分之几——今天所有的星系和宇宙网，都由这些微小的种子长成。',
        facts: [['今天的温度', '2.7255 K'], ['发出时温度', '约 2970 K'], ['红移', 'z ≈ 1090'], ['温度起伏', '均方根约 100 μK（约 1/30000）'], ['光子密度', '每立方厘米约 411 个'], ['数据', 'ESA Planck 2018，SMICA-noSZ 全天图']] },
      { id: 'last-scattering', name: '最后散射面', en: 'Surface of Last Scattering', sub: '456 亿光年', alias: ['最后散射', '复合时期', 'recombination'], kind: 'universe', pos: this.limb('last-scattering', R_LS, 1.75), radius: 0.2 * GPC, minD: 1.5e26, show: [26.85, 28], priority: 58, viewLogD: 26.95, origin: 'observed',
        desc: '我们用光能看到的最远处。在它之前，宇宙像一团发光的浓雾，光子不断被自由电子散射；雾散的那一刻，光子最后一次被散射，便一路飞向我们。想看得更远，只能依靠中微子或引力波。',
        facts: [['今天的距离', '约 456 亿光年（13.99 Gpc）'], ['当时的距离', '仅约 4200 万光年'], ['宇宙年龄', '约 38 万年'], ['厚度', '约 5000 万光年（共动）'], ['此后宇宙膨胀', '约 1090 倍']] },
      { id: 'dark-ages', name: '黑暗时代', en: 'Cosmic Dark Ages', sub: '还没有一颗恒星', alias: ['宇宙黑暗时代', 'dark ages'], kind: 'universe', pos: this.limb('dark-ages', 12.7, 2.55), radius: 0.2 * GPC, minD: 1.5e26, show: [26.82, 28], priority: 56, viewLogD: 26.95, origin: 'observed',
        desc: '微波背景与第一代恒星之间的漫长黑夜。宇宙中只有氢、氦和暗物质，没有任何发光的天体；引力在黑暗中悄悄把物质聚拢。至今没有人直接看见过这段时期——唯一的线索是中性氢的 21 厘米射电信号，科学家希望从月球背面去聆听它。',
        facts: [['时间', '大爆炸后 38 万年 – 约 1 亿年'], ['红移', 'z ≈ 1090 – 30'], ['气体温度', '从约 3000 K 降到几十 K'], ['画面', '网与外壳之间的暗带']] },
      { id: 'cosmic-dawn', name: '宇宙黎明', en: 'Cosmic Dawn', sub: '第一代恒星点亮', alias: ['第一代恒星', '再电离', '第三星族星', 'first stars', 'reionization'], kind: 'universe', pos: this.limb('cosmic-dawn', 10.3, -2.35), radius: 0.2 * GPC, minD: 1.5e26, show: [26.72, 28], priority: 60, viewLogD: 26.9, origin: 'artistic',
        desc: '黑暗中亮起第一批恒星：它们几乎只由氢和氦构成，质量可能是太阳的几十到几百倍，几百万年便燃尽。它们的紫外光在中性氢里吹出一个个电离泡，最终连成一片，让宇宙重新透明。韦布望远镜已看到大爆炸后不到 3 亿年的星系。',
        facts: [['时间', '大爆炸后约 1 亿 – 10 亿年'], ['红移', 'z ≈ 30 – 6'], ['已确认的最远星系', 'MoM-z14，z ≈ 14.4（大爆炸后约 2.8 亿年）'], ['画面', '外层蓝色薄雾为示意']] },
    ];
    EPOCHS.forEach(([id, z], i) => T.push({
      id: `epoch-${id}`, name: `${yi(lookbackGyr(z))}前`, en: `Redshift ${z}`, sub: `z = ${z}`, alias: [epoch[id][0], `红移${z}`, `z=${z}`], kind: 'epoch', pos: this.limb(`epoch-${id}`, ER[i], 0.12 + (i % 2 ? 0.34 : 0)), radius: 0.2 * GPC, minD: 1e26, show: [Math.log10(ER[i] * GPC) - 0.1, 28], priority: 50 - i, viewLogD: Math.min(27, Math.log10(ER[i] * GPC * 2.9)),
      visible: () => this.epochs || this.engine.selected?.id === `epoch-${id}`, origin: 'observed',
      desc: `${epoch[id][0]}。来自这个球面的光走了 ${yi(lookbackGyr(z))}才到达地球，我们看到的是宇宙年龄约 ${yi(ageGyr(z))}时的模样。${epoch[id][1]}`,
      facts: [['红移', `z = ${z}`], ['回溯时间', yi(lookbackGyr(z))], ['当时宇宙年龄', yi(ageGyr(z))], ['今天的距离', `${Gly(z)} 亿光年`], ['当时的宇宙尺度', `今天的 ${(100 / (1 + z)).toFixed(0)}%`]],
    }));
    return T;
  }
}
