// 图层范例（不在正式列表里）：?only=_example
import * as THREE from 'three';
import { PC, lbToWorld } from '../core/frames.js';
import { POINT, SPRITE } from '../core/glsl.js';

export default class Example {
  id = '_example'; unit = PC; range = [15, 16, 19, 20];
  options = [{ key: 'on', label: '示例点云', type: 'toggle', default: true }];
  async load() {
    const n = 20000, p = new Float32Array(n * 3), c = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { for (let k = 0; k < 3; k++) { p[i * 3 + k] = (Math.random() + Math.random() + Math.random() - 1.5) * 300; c[i * 3 + k] = 0.3 + Math.random() * 0.7; } }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(p, 3)); g.setAttribute('color', new THREE.BufferAttribute(c, 3));
    this.mat = new THREE.ShaderMaterial({
      uniforms: { fade: { value: 1 }, focal: { value: 1 } }, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      vertexShader: `${POINT} attribute vec3 color;uniform float focal,fade;varying vec3 c;void main(){vec4 v=modelViewMatrix*vec4(position,1.);gl_Position=projectionMatrix*v;float g;gl_PointSize=pointPx(2.*focal/-v.z,2.,g);c=color*g*fade;}`,
      fragmentShader: `${SPRITE} varying vec3 c;void main(){gl_FragColor=vec4(c*softDot(gl_PointCoord)*2.,1.);}`,
    });
    this.pts = new THREE.Points(g, this.mat); this.pts.frustumCulled = false; this.n = n; this.root.add(this.pts);
  }
  targets() { return [{ id: 'ex', name: '示例目标', en: 'Example', kind: 'star', pos: lbToWorld(30, 10, 100 * PC), radius: 5 * PC, show: [16, 20], priority: 50 }]; }
  update(f) { this.mat.uniforms.fade.value = this.fade; this.mat.uniforms.focal.value = f.focal; this.pts.geometry.setDrawRange(0, this.n * f.quality.points); }
  setOption(k, v) { if (k === 'on') this.pts.visible = v; }
}
