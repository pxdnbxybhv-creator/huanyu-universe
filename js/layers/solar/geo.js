// 几何体与小贴图：不规则小天体、行星环、日球层顶、奥尔特云、轨道带。
import * as THREE from 'three';
import { eclToWorld, DEG } from '../../core/frames.js';

const h3 = (x, y, z) => { const s = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453; return s - Math.floor(s); };
function vn(x, y, z) {
  const i = Math.floor(x), j = Math.floor(y), k = Math.floor(z), f = x - i, g = y - j, h = z - k, u = f * f * (3 - 2 * f), v = g * g * (3 - 2 * g), w = h * h * (3 - 2 * h), L = (a, b, t) => a + (b - a) * t;
  return L(L(L(h3(i, j, k), h3(i + 1, j, k), u), L(h3(i, j + 1, k), h3(i + 1, j + 1, k), u), v), L(L(h3(i, j, k + 1), h3(i + 1, j, k + 1), u), L(h3(i, j + 1, k + 1), h3(i + 1, j + 1, k + 1), u), v), w);
}
const fbm = (x, y, z) => vn(x, y, z) * .5 + vn(x * 2.1 + 5, y * 2.1, z * 2.1) * .25 + vn(x * 4.3, y * 4.3 + 9, z * 4.3) * .13 + vn(x * 9, y * 9, z * 9 + 3) * .06;
export function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

/** type: 1 土豆 2 双瓣 3 细长 4 陀螺；形状为半径函数 r(方向)，法线由差分得到，无接缝 */
export function rockGeometry(type, seed, seg = 72) {
  const R = rng(seed * 7919 + 13), o = R() * 50, cr = Array.from({ length: 26 }, () => { const z = R() * 2 - 1, a = R() * 6.283, s = Math.sqrt(1 - z * z), r = .06 + .34 * R() ** 3; return [s * Math.cos(a), z, s * Math.sin(a), r]; });
  const lobe = (x, c, r) => { const b = x * c, d = b * b - c * c + r * r; return d > 0 ? b + Math.sqrt(d) : 0; };
  const f = (x, y, z) => {
    let r = 1;
    if (type === 2) { const a = lobe(x, .52, .60), b = lobe(x, -.56, .585); r = Math.pow(a ** 8 + b ** 8, 1 / 8); r += (fbm(x * 2.4 + o, y * 2.4, z * 2.4) - .47) * .16; }
    else if (type === 4) { r = 1.03 - .19 * Math.abs(y) ** .85 + .035 * Math.exp(-((y / .13) ** 2)) + (fbm(x * 4 + o, y * 4, z * 4) - .47) * .13; }
    else { r = 1 + (fbm(x * 1.5 + o, y * 1.5, z * 1.5) - .47) * (type === 3 ? .55 : .42); }
    for (const c of cr) { const d = Math.acos(Math.min(1, x * c[0] + y * c[1] + z * c[2])) / c[3]; if (d < 1.35) r += c[3] * (type === 4 ? .08 : .26) * (d < 1 ? (d * d - 1) * .55 + .12 * d ** 6 : .12 * (1 - (d - 1) / .35)); }
    return r;
  };
  const g = new THREE.SphereGeometry(1, seg, Math.round(seg * .67)), p = g.attributes.position, n = g.attributes.normal, a = new THREE.Vector3(), t = new THREE.Vector3(), b = new THREE.Vector3(), A = new THREE.Vector3(), B = new THREE.Vector3(), e = .012;
  const at = (v, out) => { v.normalize(); return out.copy(v).multiplyScalar(f(v.x, v.y, v.z)); };
  for (let i = 0; i < p.count; i++) {
    a.fromBufferAttribute(p, i).normalize(); t.set(Math.abs(a.y) < .9 ? 0 : 1, Math.abs(a.y) < .9 ? 1 : 0, 0).cross(a).normalize(); b.crossVectors(a, t);
    const c = at(a.clone(), new THREE.Vector3()); at(A.copy(a).addScaledVector(t, e), A); at(B.copy(a).addScaledVector(b, e), B); A.sub(c); B.sub(c); A.cross(B).normalize();
    p.setXYZ(i, c.x, c.y, c.z); n.setXYZ(i, A.x, A.y, A.z);
  }
  return g;
}

// —— 行星环：内外半径(km) + 径向一维纹理 ——  [半径, 宽度, 不透明度]
const RINGS = {
  uranus: { r: [41200, 51800], c: [150, 152, 156], l: [[41837, 14, .30], [42234, 14, .32], [42570, 16, .34], [44718, 22, .52], [45661, 24, .52], [47175, 14, .30], [47627, 16, .48], [48300, 18, .46], [50023, 12, .10], [51149, 62, .82]], s: [[41800, 51200, .012]] },
  neptune: { r: [40500, 64500], c: [150, 140, 134], l: [[53200, 90, .30], [57200, 60, .06], [62932, 70, .40]], s: [[41000, 43000, .022], [53200, 57200, .018]] },
  jupiter: { r: [120000, 131000], c: [190, 150, 120], l: [], s: [[122500, 129000, .035]] },
  haumea: { r: [2180, 2400], c: [200, 200, 205], l: [[2287, 70, .5]], s: [] },
  chariklo: { r: [380, 415], c: [180, 170, 160], l: [[391, 6.5, .8], [405, 3.2, .45]], s: [] },
  quaoar: { r: [2450, 4150], c: [180, 165, 150], l: [[2520, 14, .3], [4057, 60, .35]], s: [] },
};
export const SATURN_RING = [74000, 140600];
export function ringTexture(name) {
  const d = RINGS[name], n = 2048, a = new Float32Array(n), px = new Uint8Array(n * 4), [r0, r1] = d.r, k = (r1 - r0) / n;
  for (const [x, y, v] of d.s) for (let i = 0; i < n; i++) { const r = r0 + (i + .5) * k; if (r > x && r < y) a[i] = Math.max(a[i], v); }
  for (const [x, w, v] of d.l) for (let i = 0; i < n; i++) { const r = r0 + (i + .5) * k; a[i] = Math.max(a[i], v * Math.exp(-(((r - x) / (w * .6)) ** 4))); }
  for (let i = 0; i < n; i++) { px.set([d.c[0], d.c[1], d.c[2], a[i] * 255], i * 4); }
  const t = new THREE.DataTexture(px, n, 1, THREE.RGBAFormat); t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.anisotropy = 8; t.needsUpdate = true;
  return { tex: t, r: d.r };
}
export const hasRing = (n) => n in RINGS;
export function ringGeometry(a, b, seg = 192) { const g = new THREE.RingGeometry(a, b, seg, 1); g.rotateX(-Math.PI / 2); return g; }

/** 轨道带：ts=(s,±1) */
export function orbitGeometry(n = 288) {
  const ts = new Float32Array((n + 1) * 4), ix = []; for (let i = 0; i <= n; i++) { ts.set([i / n, -1, i / n, 1], i * 4); if (i < n) { const k = i * 2; ix.push(k, k + 1, k + 2, k + 2, k + 1, k + 3); } }
  const g = new THREE.BufferGeometry(); g.setAttribute('ts', new THREE.BufferAttribute(ts, 2)); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array((n + 1) * 6), 3)); g.setIndex(ix); return g;
}
/** 折线带：pts=[t,x,y,z]*n（AU，世界坐标） */
export function trailGeometry(a, off, n) {
  const P = new Float32Array(n * 6), T = new Float32Array(n * 8), S = new Float32Array(n * 2), ix = [];
  for (let i = 0; i < n; i++) {
    const o = (off + i) * 4, p = (off + Math.max(0, i - 1)) * 4, q = (off + Math.min(n - 1, i + 1)) * 4;
    for (let k = 0; k < 2; k++) { P.set([a[o + 1], a[o + 2], a[o + 3]], i * 6 + k * 3); T.set([a[q + 1] - a[p + 1], a[q + 2] - a[p + 2], a[q + 3] - a[p + 3], a[o]], i * 8 + k * 4); S[i * 2 + k] = k * 2 - 1; }
    if (i < n - 1) { const k = i * 2; ix.push(k, k + 1, k + 2, k + 2, k + 1, k + 3); }
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(P, 3)); g.setAttribute('tan_', new THREE.BufferAttribute(T, 4)); g.setAttribute('side', new THREE.BufferAttribute(S, 1)); g.setIndex(ix); return g;
}

/** 日球层顶（钝头 + 拖尾）；迎风方向：黄经 255.7°、黄纬 5.1° */
export const HELIO_NOSE = (() => { const l = 255.7 * DEG, b = 5.1 * DEG; return eclToWorld(Math.cos(b) * Math.cos(l), Math.cos(b) * Math.sin(l), Math.sin(b)); })();
export const HELIO_R0 = 120;
export function helioGeometry(r0, alpha, max) {
  const n = new THREE.Vector3(...HELIO_NOSE), g = new THREE.SphereGeometry(1, 96, 64), p = g.attributes.position, v = new THREE.Vector3();
  // alpha<0：卵形终端激波
  for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i).normalize(); const c = v.dot(n), r = alpha < 0 ? r0 * (1 - alpha * ((1 - c) / 2) ** 1.5) : Math.min(max, r0 * (2 / (1.0001 + c)) ** alpha); p.setXYZ(i, v.x * r, v.y * r, v.z * r); }
  g.computeVertexNormals(); return g;
}

/** 奥尔特云：内侧盘状（希尔斯云）→ 外侧球壳，纯理论示意 */
export function oortGeometry(n = 40000) {
  const R = rng(7), P = new Float32Array(n * 3), S = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const u = R(), inner = R() < .42, r = inner ? 2500 * (20000 / 2500) ** u : 16000 * (100000 / 16000) ** (u ** 1.15), a = R() * 6.2831853;
    let z = R() * 2 - 1; if (inner) z *= .22 + .6 * u; const s = Math.sqrt(1 - z * z), w = eclToWorld(s * Math.cos(a) * r, s * Math.sin(a) * r, z * r); P.set(w, i * 3); S[i] = R();
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(P, 3)); g.setAttribute('s', new THREE.BufferAttribute(S, 1)); return g;
}
