// 预渲染星系图集（textures/galaxies_atlas.jpg，4×4 格）的带朝向精灵：
// 每个星系是一张对着相机的方片，片元里按真实盘面法向把正视图“压扁”成倾斜盘，侧视时补核球与尘埃带。
import * as THREE from 'three';
import { smoothstep } from '../core/frames.js';

/** 视距约 10^23.2–10^24.5 米时把星系画得比真实略大（最多约 2.3 倍），否则形态小于 2–3 个像素无法辨认 */
export const farMag = (logD) => 1 + 1.3 * smoothstep(22.95, 23.4, logD) * (1 - smoothstep(24.2, 24.9, logD));

/** 顶点着色器片段：由视图空间法向 N、盘面 X 轴求屏幕→盘面坐标的 2×2 矩阵 */
export const SPRITE_VERT = /* glsl */`
void discFrame(vec3 nV,vec3 toCam,float cell,out vec4 m,out vec3 e){
  vec3 up=abs(toCam.y)<.95?vec3(0,1,0):vec3(1,0,0),rt=normalize(cross(up,toCam)),u=cross(toCam,rt);
  vec2 p=vec2(dot(nV,rt),dot(nV,u));float s=length(p),ci=dot(nV,toCam);vec2 mi=s>1e-4?p/s:vec2(0,1),ma=vec2(mi.y,-mi.x);
  vec3 X=normalize(cross(nV,abs(nV.y)<.9?vec3(0,1,0):vec3(1,0,0))),Z=cross(X,nV),M=rt*ma.x+u*ma.y,W=cross(nV,M);
  float q0=cell<.5?.62:cell>11.5&&cell<14.5?.34:.13,sg=ci<0.?-1.:1.,q=sg*sqrt(q0*q0+(1.-q0*q0)*ci*ci);
  // 屏幕向量 v → (dot(v,ma), dot(v,mi)/q) → 盘面 (X,Z)
  vec2 a=vec2(dot(M,X),dot(M,Z)),b=vec2(dot(W,X),dot(W,Z))/q;
  m=vec4(a*ma.x+b*mi.x,a*ma.y+b*mi.y);e=vec3(mi,abs(ci));
}`;
export const SPRITE_FRAG = /* glsl */`
uniform sampler2D atlas;
vec3 galaxySprite(vec2 v,vec4 m,vec3 e,float cell){
  vec2 u=m.xy*v.x+m.zw*v.y;float r=dot(u,u);vec3 c=vec3(0);
  vec2 cc=vec2(mod(cell,4.),floor(cell*.25+.001));vec2 q=u*.492;
  vec2 uv=vec2((cc.x+.5+q.x)*.25,1.-(cc.y+.5+q.y)*.25);
  vec2 dx=dFdx(uv),dy=dFdy(uv);
  if(r<1.){c=textureGrad(atlas,uv,dx,dy).rgb;c*=c;}
  if(cell>.5&&(cell<11.5||cell>14.5)){
    float b=dot(v,e.xy),a=dot(v,vec2(e.y,-e.x)),eo=1.-smoothstep(.12,.55,e.z);
    c*=mix(1.,.62,eo);
    float bz=cell<3.5?.13:cell<7.5?.085:.045;float rb=length(vec2(a,b*1.25))/bz;
    c+=vec3(1.,.80,.55)*exp(-rb*1.3)*.75*eo;
    float l=(b+.012)/.028,lane=exp(-l*l)*smoothstep(.95,.5,abs(a))*(1.-smoothstep(.06,.30,e.z))*step(1.5,cell);
    c*=1.-lane*vec3(.62,.74,.84);
  }
  return c;
}`;

/** 少量大精灵：每帧用相对相机的双精度位置更新 */
export class SpriteQuads {
  constructor(atlas, max) {
    this.max = max; const g = this.geo = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3)); g.setIndex([0, 1, 2, 0, 2, 3]);
    const at = (name, n) => { const a = new THREE.InstancedBufferAttribute(new Float32Array(max * n), n); a.setUsage(THREE.DynamicDrawUsage); g.setAttribute(name, a); return a; };
    this.c = at('iC', 4); this.nrm = at('iN', 4); this.tint = at('iT', 4); g.instanceCount = 0;
    this.mat = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3, transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending, uniforms: { atlas: { value: atlas } },
      vertexShader: `${SPRITE_VERT}
in vec4 iC,iN,iT;out vec2 vV;out vec4 vM;out vec3 vE;out vec4 vT;out float vCell;
void main(){vec3 p=(viewMatrix*vec4(iC.xyz,0.)).xyz,tc=-normalize(p);vec3 up=abs(tc.y)<.95?vec3(0,1,0):vec3(1,0,0),rt=normalize(cross(up,tc)),u=cross(tc,rt);
 vCell=iN.w;discFrame(normalize((viewMatrix*vec4(iN.xyz,0.)).xyz),tc,vCell,vM,vE);vT=iT;vV=position.xy;
 gl_Position=projectionMatrix*vec4(p+(rt*position.x+u*position.y)*iC.w,1.);}`,
      fragmentShader: `${SPRITE_FRAG}
in vec2 vV;in vec4 vM;in vec3 vE;in vec4 vT;in float vCell;out vec4 o;
void main(){vec3 c=galaxySprite(vV,vM,vE,vCell);o=vec4(c*vT.rgb*vT.a,1.);}`,
    });
    this.mesh = new THREE.Mesh(g, this.mat); this.mesh.frustumCulled = false; this.k = 0;
  }
  begin() { this.k = 0; }
  /** x,y,z：相对相机的位置（场景单位）；R 半径；n 法向；cell 图集格 */
  add(x, y, z, R, n, cell, gain, tint) {
    const i = this.k; if (i >= this.max || !(gain > 1e-4)) return; this.k++;
    this.c.setXYZW(i, x, y, z, R); this.nrm.setXYZW(i, n[0], n[1], n[2], cell); this.tint.setXYZW(i, tint?.[0] ?? 1, tint?.[1] ?? 1, tint?.[2] ?? 1, gain);
  }
  end() { this.geo.instanceCount = this.k; this.mesh.visible = this.k > 0; if (this.k) for (const a of [this.c, this.nrm, this.tint]) { a.clearUpdateRanges(); a.addUpdateRange(0, this.k * 4); a.needsUpdate = true; } }
}

/** 读取 tools/data_galaxies.py 的 write_bin 容器 */
export function readBin(buf) {
  const n = new Uint32Array(buf, 0, 1)[0], h = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, n))), T = { i2: Int16Array, u4: Uint32Array, u1: Uint8Array, u2: Uint16Array, f4: Float32Array };
  for (const [k, [t, off, len]] of Object.entries(h.cols)) h[k] = new T[t](buf, 4 + n + off, len);
  return h;
}
/** 平方根压扩的 Int16 → Float32 */
export function unquant(q, R) { const o = new Float32Array(q.length), s = R / (32767 * 32767); for (let i = 0; i < q.length; i++) { const v = q[i]; o[i] = v * Math.abs(v) * s; } return o; }
