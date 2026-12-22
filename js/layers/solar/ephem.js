// 星历：行星（JPL Approximate Positions）、月球（Meeus 截断级数）、卫星/小天体（二体根数）、自转（IAU WGCCRE）。
import { eclToWorld, eqToWorld, DEG, AU } from '../../core/frames.js';

const TAU = 2 * Math.PI, K = 0.01720209895;            // AU^1.5/天
const sin = Math.sin, cos = Math.cos;
export const mod = (x, m) => x - m * Math.floor(x / m);

// a, e, I, L, ϖ, Ω 及其每世纪变率（J2000 黄道）
const T1 = { // 1800–2050
  mercury: [0.38709927, 0.20563593, 7.00497902, 252.25032350, 77.45779628, 48.33076593, 0.00000037, 0.00001906, -0.00594749, 149472.67411175, 0.16047689, -0.12534081],
  venus: [0.72333566, 0.00677672, 3.39467605, 181.97909950, 131.60246718, 76.67984255, 0.00000390, -0.00004107, -0.00078890, 58517.81538729, 0.00268329, -0.27769418],
  earth: [1.00000261, 0.01671123, -0.00001531, 100.46457166, 102.93768193, 0, 0.00000562, -0.00004392, -0.01294668, 35999.37244981, 0.32327364, 0],
  mars: [1.52371034, 0.09339410, 1.84969142, -4.55343205, -23.94362959, 49.55953891, 0.00001847, 0.00007882, -0.00813131, 19140.30268499, 0.44441088, -0.29257343],
  jupiter: [5.20288700, 0.04838624, 1.30439695, 34.39644051, 14.72847983, 100.47390909, -0.00011607, -0.00013253, -0.00183714, 3034.74612775, 0.21252668, 0.20469106],
  saturn: [9.53667594, 0.05386179, 2.48599187, 49.95424423, 92.59887831, 113.66242448, -0.00125060, -0.00050991, 0.00193609, 1222.49362201, -0.41897216, -0.28867794],
  uranus: [19.18916464, 0.04725744, 0.77263783, 313.23810451, 170.95427630, 74.01692503, -0.00196176, -0.00004397, -0.00242939, 428.48202785, 0.40805281, 0.04240589],
  neptune: [30.06992276, 0.00859048, 1.77004347, -55.12002969, 44.96476227, 131.78422574, 0.00026291, 0.00005105, 0.00035372, 218.45945325, -0.32241464, -0.00508664],
};
const T2 = { // 公元前 3000–公元 3000，末 4 项为 b,c,s,f 修正
  mercury: [0.38709843, 0.20563661, 7.00559432, 252.25166724, 77.45771895, 48.33961819, 0, 0.00002123, -0.00590158, 149472.67486623, 0.15940013, -0.12214182],
  venus: [0.72332102, 0.00676399, 3.39777545, 181.97970850, 131.76755713, 76.67261496, -0.00000026, -0.00005107, 0.00043494, 58517.81560260, 0.05679648, -0.27274174],
  earth: [1.00000018, 0.01673163, -0.00054346, 100.46691572, 102.93005885, -5.11260389, -0.00000003, -0.00003661, -0.01337178, 35999.37306329, 0.31795260, -0.24123856],
  mars: [1.52371243, 0.09336511, 1.85181869, -4.56813164, -23.91744784, 49.71320984, 0.00000097, 0.00009149, -0.00724757, 19140.29934243, 0.45223625, -0.26852431],
  jupiter: [5.20248019, 0.04853590, 1.29861416, 34.33479152, 14.27495244, 100.29282654, -0.00002864, 0.00018026, -0.00322699, 3034.90371757, 0.18199196, 0.13024619, -0.00012452, 0.06064060, -0.35635438, 38.35125],
  saturn: [9.54149883, 0.05550825, 2.49424102, 50.07571329, 92.86136063, 113.63998702, -0.00003065, -0.00032044, 0.00451969, 1222.11494724, 0.54179478, -0.25015002, 0.00025899, -0.13434469, 0.87320147, 38.35125],
  uranus: [19.18797948, 0.04685740, 0.77298127, 314.20276625, 172.43404441, 73.96250215, -0.00020455, -0.00001550, -0.00180155, 428.49512595, 0.09266985, 0.05739699, 0.00058331, -0.97731848, 0.17689245, 7.67025],
  neptune: [30.06952752, 0.00895439, 1.77005520, 304.22289287, 46.68158724, 131.78635853, 0.00006447, 0.00000818, 0.00022400, 218.46515314, 0.01009938, -0.00606302, -0.00041348, 0.68346318, -0.10162547, 7.67025],
};

export function kepler(M, e) {
  M -= TAU * Math.round(M / TAU);
  let E = e < 0.8 ? M + e * sin(M) : Math.sign(M || 1) * Math.PI;
  for (let i = 0; i < 40; i++) { const d = (E - e * sin(E) - M) / (1 - e * cos(E)); E -= d; if (Math.abs(d) < 1e-13) break; }
  return E;
}
/** 根数 → 世界坐标系里的近点方向 P、半通径方向 Q */
export function basis(i, om, w) {
  const ci = cos(i), si = sin(i), co = cos(om), so = sin(om), cw = cos(w), sw = sin(w);
  return [eclToWorld(co * cw - so * sw * ci, so * cw + co * sw * ci, sw * si), eclToWorld(-co * sw - so * cw * ci, -so * sw + co * cw * ci, cw * si)];
}

/** 轨道状态 {a,e,P,Q,E}：供位置计算与轨道线共用（长度单位由 a 决定）*/
export class Orbit {
  constructor(a, e, P, Q) { this.a = a; this.e = e; this.P = P; this.Q = Q; this.E = 0; this.r = [0, 0, 0]; }
  at(E) {
    const { a, e, P, Q, r } = this, x = a * (cos(E) - e), y = a * Math.sqrt(1 - e * e) * sin(E);
    this.E = E; for (let k = 0; k < 3; k++) r[k] = x * P[k] + y * Q[k]; return r;
  }
}

export class PlanetOrbit extends Orbit {
  constructor(name) { super(1, 0, [1, 0, 0], [0, 1, 0]); this.name = name; }
  set(T, t, w, acc) {
    const v = T[this.name]; let L = v[3] + v[9] * t; const wb = v[4] + v[10] * t, O = v[5] + v[11] * t;
    let M = L - wb; if (v.length > 12) M += v[12] * t * t + v[13] * cos(v[15] * t * DEG) + v[14] * sin(v[15] * t * DEG);
    this.a = v[0] + v[6] * t; this.e = v[1] + v[7] * t; [this.P, this.Q] = basis((v[2] + v[8] * t) * DEG, O * DEG, (wb - O) * DEG);
    this.at(kepler(M * DEG, this.e)); for (let k = 0; k < 3; k++) acc[k] += w * this.r[k];
  }
  pos(jd) {
    const t = (jd - 2451545) / 36525, out = [0, 0, 0];
    // 两套根数在 1800、2050 年附近平滑过渡
    const s = Math.min(1, Math.max(0, Math.max(t - 0.4, -1.9 - t) / 0.2)), w2 = s * s * (3 - 2 * s), tc = Math.max(-50, Math.min(30, t));
    if (w2 > 0) this.set(T2, tc === t ? t : t, w2, out);
    if (w2 < 1) this.set(T1, t, 1 - w2, out);
    this.r = out; return out;
  }
}

/** 二体小天体：q(AU), e, i, Ω, ω(度), 过近日点时刻 tp(JD)。椭圆、抛物线、双曲线通用 */
export class ConicOrbit extends Orbit {
  constructor([q, e, i, om, w, tp]) {
    const [P, Q] = basis(i * DEG, om * DEG, w * DEG); super(e < 1 ? q / (1 - e) : Infinity, e, P, Q); this.q = q; this.tp = tp;
    this.period = e < 1 ? TAU / K * this.a ** 1.5 : Infinity;
  }
  pos(jd) {
    const dt = jd - this.tp, { q, e, P, Q } = this;
    if (e < 0.985) return this.at(kepler((dt / this.period) * TAU, e)).slice();
    // 普适变量：q χ + e χ³ S(αχ²) = k·dt
    const al = (1 - e) / q, B = K * dt, sg = B < 0 ? -1 : 1, m = 3 * Math.abs(B) / e, h = 2 * q / e;
    const w = Math.cbrt(m + Math.sqrt(m * m + h * h * h)); let x = sg * (w - h / w), S, C;          // 抛物线初值
    for (let i = 0; i < 60; i++) {
      const z = al * x * x;
      if (z > 1e-3) { const s = Math.sqrt(z); C = (1 - cos(s)) / z; S = (s - sin(s)) / (s * z); }
      else if (z < -1e-3) { const s = Math.sqrt(-z); C = (Math.cosh(s) - 1) / -z; S = (Math.sinh(s) - s) / (s * -z); }
      else { C = 0.5 - z / 24; S = 1 / 6 - z / 120; }
      const f = q * x + e * x * x * x * S - B, d = f / (q + e * x * x * C); x -= d; if (Math.abs(d) < 1e-12 * (1 + Math.abs(x))) break;
    }
    const z = al * x * x, s = Math.sqrt(Math.abs(z));
    if (Math.abs(z) < 1e-3) { C = 0.5 - z / 24; S = 1 / 6 - z / 120; } else if (z > 0) { C = (1 - cos(s)) / z; S = (s - sin(s)) / (s * z); } else { C = (Math.cosh(s) - 1) / -z; S = (Math.sinh(s) - s) / (s * -z); }
    const X = q - x * x * C, Y = Math.sqrt(q * (1 + e)) * (B - x * x * x * S) / q;
    this.E = e < 1 ? s * Math.sign(x) : 0;
    return [0, 1, 2].map((k) => X * P[k] + Y * Q[k]);
  }
}

/** 卫星：平均轨道（历元吻切根数 + 公认恒星周期），长度 AU */
export class MoonOrbit extends Orbit {
  constructor([aKm, e, i, om, w, M, jd], period, circ) {
    let [P, Q] = basis(i * DEG, om * DEG, w * DEG); super((aKm * 1e3) / AU, e, P, Q); this.M0 = M * DEG; this.jd0 = jd; this.period = period;
    if (circ) { const r = this.at(kepler(this.M0, e)).slice(), n = norm(r), h = norm(cross(P, Q)); this.P = n; this.Q = cross(h, n); this.a = circ * 1e3 / AU; this.e = 0; this.M0 = 0; }
  }
  pos(jd) { return this.at(kepler(this.M0 + (TAU * mod(jd - this.jd0, this.period)) / this.period, this.e)).slice(); }
}

export const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const norm = (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

// —— 月球：Meeus《天文算法》47 章主要项（黄经误差约 0.02°）——  [D, M, M', F, 黄经, 距离]
const LR = [[0, 0, 1, 0, 6288774, -20905355], [2, 0, -1, 0, 1274027, -3699111], [2, 0, 0, 0, 658314, -2955968], [0, 0, 2, 0, 213618, -569925], [0, 1, 0, 0, -185116, 48888],
  [0, 0, 0, 2, -114332, -3149], [2, 0, -2, 0, 58793, 246158], [2, -1, -1, 0, 57066, -152138], [2, 0, 1, 0, 53322, -170733], [2, -1, 0, 0, 45758, -204586], [0, 1, -1, 0, -40923, -129620],
  [1, 0, 0, 0, -34720, 108743], [0, 1, 1, 0, -30383, 104755], [2, 0, 0, -2, 15327, 10321], [0, 0, 1, 2, -12528, 0], [0, 0, 1, -2, 10980, 79661], [4, 0, -1, 0, 10675, -34782], [0, 0, 3, 0, 10034, -23210],
  [4, 0, -2, 0, 8548, -21636], [2, 1, -1, 0, -7888, 24208], [2, 1, 0, 0, -6766, 30824], [1, 0, -1, 0, -5163, -8379], [1, 1, 0, 0, 4987, -16675], [2, -1, 1, 0, 4036, -12831]];
const LB = [[0, 0, 0, 1, 5128122], [0, 0, 1, 1, 280602], [0, 0, 1, -1, 277693], [2, 0, 0, -1, 173237], [2, 0, -1, 1, 55413], [2, 0, -1, -1, 46271], [2, 0, 0, 1, 32573], [0, 0, 2, 1, 17198],
  [2, 0, 1, -1, 9266], [0, 0, 2, -1, 8822], [2, -1, 0, -1, 8216], [2, 0, -2, -1, 4324], [2, 0, 1, 1, 4200], [2, 1, 0, -1, -3359]];
export class LunarOrbit extends Orbit {
  constructor() { super(384400e3 / AU, 0.0549, [1, 0, 0], [0, 1, 0]); }
  raw(jd) {
    const T = (jd - 2451545) / 36525, Lp = 218.3164477 + 481267.88123421 * T, D = (297.8501921 + 445267.1114034 * T) * DEG, M = (357.5291092 + 35999.0502909 * T) * DEG,
      Mp = (134.9633964 + 477198.8675055 * T) * DEG, F = (93.272095 + 483202.0175233 * T) * DEG;
    let l = 0, r = 0, b = 0;
    for (const v of LR) { const a = v[0] * D + v[1] * M + v[2] * Mp + v[3] * F; l += v[4] * sin(a); r += v[5] * cos(a); }
    for (const v of LB) b += v[4] * sin(v[0] * D + v[1] * M + v[2] * Mp + v[3] * F);
    const lon = (Lp + l * 1e-6 - 1.396971 * T) * DEG, lat = b * 1e-6 * DEG, R = (385000.56 + r * 1e-3) * 1e3 / AU, c = cos(lat);   // 扣除岁差 → J2000 黄道
    return eclToWorld(R * c * cos(lon), R * c * sin(lon), R * sin(lat));
  }
  pos(jd) {
    // 轨道线用当前位置+速度方向构造的瞬时圆轨道
    const r = this.raw(jd), v = this.raw(jd + 0.05), n = norm(r), h = norm(cross(r, v)); this.a = Math.hypot(...r); this.e = 0; this.P = n; this.Q = cross(h, n); this.E = 0; return r;
  }
}

// —— 自转 ——  返回 [x轴(本初子午线), y轴(北极), z轴] 世界坐标单位向量
// IAU WGCCRE：[α0, δ0, W0, Ẇ(度/天)]
const IAU = {
  sun: [286.13, 63.87, 84.176, 14.1844], mercury: [281.0103, 61.4155, 329.5988, 6.1385108], venus: [272.76, 67.16, 160.2, -1.4813688], earth: [0, 90, 190.147, 360.9856235],
  mars: [317.681, 52.887, 176.63, 350.89198226], jupiter: [268.057, 64.495, 284.95, 870.536], saturn: [40.589, 83.537, 38.9, 810.7939024], uranus: [257.311, -15.175, 203.81, -501.1600928],
  neptune: [299.36, 43.46, 249.978, 541.1397757], ceres: [291.418, 66.764, 170.65, 952.1532], vesta: [309.031, 42.235, 285.39, 1617.3329428], pluto: [132.993, -6.163, 302.695, 56.3625225],
  bennu: [85.65, -60.17, 140.688, 2011.1457], eros: [11.35, 17.22, 326.07, 1639.38864745],
};
export function iauFrame(name, jd) {
  const d = jd - 2451545; let [a, dl, W, w] = IAU[name]; W = mod(W + mod(w * d, 360), 360);
  if (name === 'earth') { const T = d / 36525; a = -0.641 * T; dl = 90 - 0.557 * T; }
  return poleFrame(a, dl, W);
}
export function moonFrame(jd) {
  const d = jd - 2451545, T = d / 36525, E1 = (125.045 - 0.0529921 * d) * DEG, E2 = (250.089 - 0.1059842 * d) * DEG;
  return poleFrame(269.9949 + 0.0031 * T - 3.8787 * sin(E1) - 0.1204 * sin(E2), 66.5392 + 0.013 * T + 1.5419 * cos(E1) + 0.0239 * cos(E2), mod(38.3213 + 13.17635815 * d + 3.561 * sin(E1) + 0.1208 * sin(E2), 360));
}
function poleFrame(a, dl, W) {
  a *= DEG; dl *= DEG; W *= DEG;
  const p = [cos(dl) * cos(a), cos(dl) * sin(a), sin(dl)], q = [-sin(a), cos(a), 0], m = cross(p, q), c = cos(W), s = sin(W);   // q = 赤道升交点
  const x = eqToWorld(c * q[0] + s * m[0], c * q[1] + s * m[1], c * q[2] + s * m[2]), y = eqToWorld(...p);
  return [x, y, cross(x, y)];
}
/** 绕给定极轴匀速自转（极轴为世界坐标）*/
export function spinFrame(pole, periodH, jd) {
  const r = Math.abs(pole[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0], u = norm(cross(r, pole)), v = cross(pole, u), a = TAU * mod((jd - 2451545) * 24 / periodH, 1), c = cos(a), s = sin(a);
  const x = u.map((q, i) => c * q + s * v[i]); return [x, pole, cross(x, pole)];
}
/** 潮汐锁定：本初子午线朝向母星 */
export function lockedFrame(rel, P, Q, flip) {
  let y = norm(cross(P, Q)); if (flip) y = y.map((v) => -v);
  let x = norm(rel).map((v) => -v); const z = norm(cross(x, y)); x = cross(y, z); return [x, y, z];
}
