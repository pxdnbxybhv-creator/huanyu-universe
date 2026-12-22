// 从模拟密度场抽样出中景/远景点云（CPU 密集）。优先在 Worker 里跑，避免卡住开场动画；不支持时由主线程直接调用。
import { redshiftAt, smoothstep, clamp } from '../core/frames.js';
export const LB = 2400, RFAR = 11500, VN = 256, SUN_B = [0.21, 0.58, 0.34];
export const rng = (a) => () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const densCode = (r) => clamp(Math.log10(Math.max(r, 0.1) / 0.1) / 4, 0, 1) * 65408;  // 与 tools/data_cosmicweb.py 的密度码一致

/** 在盒 B 的密度场里做泊松抽样：期望数 ∝ ρ^pow（上限 cap），返回打乱的 Uint16×4。每个点代表一片星系 */
export function sampleField(V, n, pow, cap, floor, seed) {
  const R = rng(seed), N = VN, w = new Float64Array(256), dc = new Uint16Array(256), h = new Uint32Array(256); let W = 0;
  for (let i = 0; i < V.length; i++) h[V[i]]++;
  for (let v = 0; v < 256; v++) { const r = 0.6 * 10 ** ((v / 255) * 1.9); w[v] = v < 3 ? floor : (Math.min(r, cap) / cap) ** pow; dc[v] = densCode(v < 3 ? 0.35 : r); W += w[v] * h[v]; }
  for (let v = 0; v < 256; v++) w[v] *= n / W;
  const o = new Uint16Array(n * 4); let m = 0, acc = 0;
  for (let i = 0, a = 0; a < N; a++) for (let b = 0; b < N; b++) for (let c = 0; c < N; c++, i++) {   // 系统抽样：一次遍历即可
    acc += w[V[i]];
    while (acc >= 1 && m < n) { acc -= 1; const j = m++ * 4; o[j] = (a + R()) * 255.99; o[j + 1] = (b + R()) * 255.99; o[j + 2] = (c + R()) * 255.99; o[j + 3] = dc[V[i]]; }
  }
  for (let i = m - 1; i > 0; i--) { const k = (R() * (i + 1)) | 0, a = i * 4, b = k * 4; for (let c = 0; c < 4; c++) { const t = o[a + c]; o[a + c] = o[b + c]; o[b + c] = t; } }
  return o.subarray(0, m * 4);
}
/** 远景：过去光锥。把有偏抽样点随机平铺到各个周期，按数密度 n(r) ∝ r^-1.1 × 恒星形成衰减取舍；
 *  星系是有偏示踪物（偏袒因子 ∝ 1/D），所以成团的反差随时代大致不变 */
export function sampleFar(P, n) {
  const o = new Uint16Array(n * 4), R = rng(29), m = P.length / 4, H = 65535 / (2 * RFAR), K = 1024, RM = 11190, acc = new Float32Array(K + 2);
  for (let i = 0; i <= K; i++) { const r = (i / K) * RM, z = redshiftAt(r); acc[i] = (Math.max(r, 500) / 700) ** -1.1 * (1 - 0.98 * smoothstep(6, 12, z)); }
  // 先按“该周期内的最大接受率”抽周期编号，再在周期内取舍：接受率约 0.6，而不是百分之几
  const tiles = [], cum = []; let W = 0; const near = (t, c) => Math.max(0, t - c, c - t - 1) * LB;
  for (let i = -6; i < 6; i++) for (let j = -6; j < 6; j++) for (let k = -6; k < 6; k++) {
    const r0 = Math.hypot(near(i, SUN_B[0]), near(j, SUN_B[1]), near(k, SUN_B[2])); if (r0 > RM) continue;
    const mx = acc[(r0 / RM * K) | 0]; tiles.push(i, j, k, mx); cum.push(W += mx);
  }
  const G = 4096, guide = new Uint16Array(G + 1); for (let g = 0, t = 0; g <= G; g++) { while (cum[t] < (g / G) * W && t < cum.length - 1) t++; guide[g] = t; }
  for (let i = 0; i < n;) {
    const u = R() * W; let t = guide[(u / W * G) | 0]; while (cum[t] < u) t++;
    const q = t * 4, k = ((R() * m) | 0) * 4, x = (P[k] / 65536 - SUN_B[0] + tiles[q]) * LB, y = (P[k + 1] / 65536 - SUN_B[1] + tiles[q + 1]) * LB, z = (P[k + 2] / 65536 - SUN_B[2] + tiles[q + 2]) * LB;
    const r = Math.sqrt(x * x + y * y + z * z); if (r > RM || r < 500 || R() * tiles[q + 3] > acc[(r / RM * K) | 0]) continue;
    const j = i++ * 4; o[j] = x * H + 32768; o[j + 1] = y * H + 32768; o[j + 2] = z * H + 32768; o[j + 3] = P[k + 3];
  }
  return o;
}

export const makeMid = (V) => sampleField(V, 1000000, 1.35, 9, 0.004, 17);
export const makeFar = (V) => sampleFar(sampleField(V, 1000000, 1.7, 12, 0.0008, 31), 900000);
if (typeof WorkerGlobalScope !== 'undefined' && self instanceof WorkerGlobalScope) {
  self.onmessage = ({ data }) => { const mid = makeMid(data).slice(); self.postMessage({ mid }, [mid.buffer]); const far = makeFar(data); self.postMessage({ far }, [far.buffer]); self.close(); };
}
