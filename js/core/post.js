// HDR 渲染目标 → 金字塔泛光 → 色调映射。专为平铺式 GPU（iPad）控制了采样数。
import * as THREE from 'three';

const VERT = /* glsl */`out vec2 vUv;void main(){vUv=position.xy*.5+.5;gl_Position=vec4(position.xy,0.,1.);}`;
const mat = (frag, uniforms, extra = {}) => new THREE.ShaderMaterial({
  glslVersion: THREE.GLSL3, vertexShader: VERT, fragmentShader: `out vec4 o;in vec2 vUv;\n${frag}`,
  uniforms, depthTest: false, depthWrite: false, toneMapped: false, ...extra,
});

// 一个 NaN 像素经泛光会染黑一大片。Metal 默认开快速数学，isnan()/max() 对 NaN 不可靠，因此按位判断：NaN→0，Inf→64
const FINITE = /* glsl */`float fin1(float x){uint u=floatBitsToUint(x)&0x7fffffffu;return u>0x7f800000u?0.:u==0x7f800000u?64.:x;}
vec3 fin(vec3 c){return vec3(fin1(c.r),fin1(c.g),fin1(c.b));}`;
const DOWN = /* glsl */`
uniform sampler2D t;uniform vec2 px;uniform float first;
${FINITE}
vec3 S(vec2 d){return clamp(fin(texture(t,vUv+d*px).rgb),0.,40.);}
void main(){
  vec3 a=S(vec2(-1,-1))+S(vec2(1,-1))+S(vec2(-1,1))+S(vec2(1,1));
  vec3 b=S(vec2(0));
  vec3 c=(a+b*4.)/8.;
  if(first>.5){float l=max(c.r,max(c.g,c.b));c*=l/(l+.35);}
  o=vec4(c,1.);
}`;
const UP = /* glsl */`
uniform sampler2D t;uniform vec2 px;uniform float w;
vec3 S(vec2 d){return texture(t,vUv+d*px).rgb;}
void main(){
  vec3 c=S(vec2(-1,0))+S(vec2(1,0))+S(vec2(0,-1))+S(vec2(0,1));
  c=c*2.+S(vec2(-1,-1))+S(vec2(1,-1))+S(vec2(-1,1))+S(vec2(1,1));
  o=vec4(c/12.*w,1.);
}`;
const FINAL = /* glsl */`
uniform sampler2D t,b;uniform float bloom,exposure,time,vig;
vec3 aces(vec3 x){return clamp((x*(2.51*x+.03))/(x*(2.43*x+.59)+.14),0.,1.);}
${FINITE}
float h(vec2 p){vec3 q=fract(vec3(p.xyx)*.1031);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}
void main(){
  vec3 c=clamp(fin(texelFetch(t,ivec2(gl_FragCoord.xy),0).rgb),0.,400.)+texture(b,vUv).rgb*bloom;
  c*=exposure;
  vec2 q=vUv-.5;c*=1.-vig*dot(q,q);
  // 过亮处向白色收敛，保留色相的同时避免单通道削顶
  float l=max(c.r,max(c.g,c.b));c=mix(c,vec3(l),smoothstep(1.5,12.,l)*.55);
  c=aces(c*.82);
  c=mix(c*12.92,1.055*pow(c,vec3(1./2.4))-.055,step(.0031308,c));
  c+=(h(gl_FragCoord.xy+fract(time)*61.)-.5)/255.;
  o=vec4(c,1.);
}`;

export class Post {
  constructor(renderer) {
    this.r = renderer;
    this.scene = new THREE.Scene();
    this.cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
    this.tri = new THREE.Mesh(g); this.tri.frustumCulled = false; this.scene.add(this.tri);
    this.down = mat(DOWN, { t: { value: null }, px: { value: new THREE.Vector2() }, first: { value: 0 } });
    this.up = mat(UP, { t: { value: null }, px: { value: new THREE.Vector2() }, w: { value: 1 } },
      { blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, transparent: true });
    this.final = mat(FINAL, { t: { value: null }, b: { value: null }, bloom: { value: 0.42 }, exposure: { value: 1 }, time: { value: 0 }, vig: { value: 0.5 } });
    this.levels = [];
  }
  setSize(w, h, samples) {
    if (this.w === w && this.h === h && this.samples === samples) return;
    this.w = w; this.h = h; this.samples = samples;
    this.main?.dispose(); this.levels.forEach((l) => l.dispose());
    const o = { type: THREE.HalfFloatType, format: THREE.RGBAFormat, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false };
    this.main = new THREE.WebGLRenderTarget(w, h, { ...o, samples, depthBuffer: true, resolveDepthBuffer: false });
    this.levels = [];
    let a = w, b = h;
    for (let i = 0; i < 6; i++) {
      a = Math.max(2, a >> 1); b = Math.max(2, b >> 1);
      this.levels.push(new THREE.WebGLRenderTarget(a, b, { ...o, depthBuffer: false }));
    }
  }
  #pass(m, target) { this.tri.material = m; this.r.setRenderTarget(target); this.r.render(this.scene, this.cam); }
  finish(time) {
    const { r, levels } = this, ac = r.autoClear; r.autoClear = false;
    let src = this.main;
    levels.forEach((l, i) => {
      this.down.uniforms.t.value = src.texture; this.down.uniforms.px.value.set(1 / src.width, 1 / src.height);
      this.down.uniforms.first.value = i ? 0 : 1; this.#pass(this.down, l); src = l;
    });
    for (let i = levels.length - 1; i > 0; i--) {
      const s = levels[i];
      this.up.uniforms.t.value = s.texture; this.up.uniforms.px.value.set(1 / s.width, 1 / s.height);
      this.up.uniforms.w.value = 0.85; this.#pass(this.up, levels[i - 1]);
    }
    const u = this.final.uniforms;
    u.t.value = this.main.texture; u.b.value = levels[0].texture; u.time.value = time;
    this.#pass(this.final, null); r.autoClear = ac;
  }
}
