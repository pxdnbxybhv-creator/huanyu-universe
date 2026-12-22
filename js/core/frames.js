// 单位、坐标系与宇宙学换算。
//
// 全局“世界坐标系”以太阳为原点、单位为米、双精度：
//   +X 指向银河系中心 (l=0,b=0)   +Y 指向北银极   +Z 指向 l=270°（即 -Y_gal）
// 这样 Three.js 的 “Y 朝上” 正好等于 “银道面水平”。

export const AU = 1.495978707e11;
export const LY = 9.4607304725808e15;
export const PC = 3.0856775814913673e16;
export const KPC = PC * 1e3;
export const MPC = PC * 1e6;
export const GPC = PC * 1e9;
export const DEG = Math.PI / 180;
export const J2000 = 2451545.0;

// ICRS(J2000) → 银道直角坐标
const G = [
  [-0.0548755604162154, -0.8734370902348850, -0.4838350155487132],
  [0.4941094278755837, -0.4448296299600112, 0.7469822444972189],
  [-0.8676661490190047, -0.1980763734312015, 0.4559837761750669],
];
const EPS = 23.4392911 * DEG;

export const galToWorld = (x, y, z) => [x, z, -y];

export function eqToWorld(x, y, z) {
  return galToWorld(
    G[0][0] * x + G[0][1] * y + G[0][2] * z,
    G[1][0] * x + G[1][1] * y + G[1][2] * z,
    G[2][0] * x + G[2][1] * y + G[2][2] * z,
  );
}

export function eclToWorld(x, y, z) {
  const c = Math.cos(EPS), s = Math.sin(EPS);
  return eqToWorld(x, y * c - z * s, y * s + z * c);
}

// 赤经赤纬（度）+ 距离 → 世界坐标（与 dist 同单位）
export function radecToWorld(raDeg, decDeg, dist = 1) {
  const a = raDeg * DEG, d = decDeg * DEG, c = Math.cos(d);
  return eqToWorld(dist * c * Math.cos(a), dist * c * Math.sin(a), dist * Math.sin(d));
}

// 银经银纬（度）+ 距离 → 世界坐标
export function lbToWorld(lDeg, bDeg, dist = 1) {
  const l = lDeg * DEG, b = bDeg * DEG, c = Math.cos(b);
  return galToWorld(dist * c * Math.cos(l), dist * c * Math.sin(l), dist * Math.sin(b));
}

// —— 平直 ΛCDM（Planck 2018）——
export const COSMO = { H0: 67.66, Om: 0.3111, OL: 0.6889, Or: 9.1e-5 };
const C_KMS = 299792.458;
const HUBBLE_GYR = 977.792 / COSMO.H0;
const E = (z) => Math.sqrt(COSMO.Or * (1 + z) ** 4 + COSMO.Om * (1 + z) ** 3 + COSMO.OL);

const N = 2048, UMAX = Math.log(1 + 1200);
const TZ = new Float64Array(N + 1), TD = new Float64Array(N + 1), TT = new Float64Array(N + 1);
for (let i = 1; i <= N; i++) {
  const u0 = ((i - 1) / N) * UMAX, u1 = (i / N) * UMAX, um = (u0 + u1) / 2;
  const f = (u) => Math.exp(u) / E(Math.exp(u) - 1), g = (u) => 1 / E(Math.exp(u) - 1), h = UMAX / N;
  TZ[i] = Math.exp(u1) - 1;
  TD[i] = TD[i - 1] + (h / 6) * (f(u0) + 4 * f(um) + f(u1));
  TT[i] = TT[i - 1] + (h / 6) * (g(u0) + 4 * g(um) + g(u1));
}
function interp(xs, ys, x) {
  if (x <= xs[0]) return ys[0];
  if (x >= xs[N]) return ys[N];
  let lo = 0, hi = N;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (xs[m] <= x) lo = m; else hi = m; }
  return ys[lo] + ((ys[hi] - ys[lo]) * (x - xs[lo])) / (xs[hi] - xs[lo]);
}
/** 红移 → 共动距离 (Mpc) */
export const comovingMpc = (z) => (C_KMS / COSMO.H0) * interp(TZ, TD, z);
/** 共动距离 (Mpc) → 红移 */
export const redshiftAt = (mpc) => interp(TD, TZ, (mpc * COSMO.H0) / C_KMS);
/** 红移 → 回溯时间（十亿年） */
export const lookbackGyr = (z) => HUBBLE_GYR * interp(TZ, TT, z);
/** 红移 → 宇宙年龄（十亿年） */
export const ageGyr = (z) => {
  // ∫_0^a da/(aE)；物质+Λ 解析式，z<100 时误差 <1%
  const { Om, OL } = COSMO;
  return (HUBBLE_GYR * 2) / (3 * Math.sqrt(OL)) * Math.asinh(Math.sqrt(OL / Om) * (1 + z) ** -1.5);
};
/** 可观测宇宙半径（共动，Mpc）与最后散射面半径 */
export const R_HORIZON_MPC = 14260;
export const R_CMB_MPC = 13990;

export const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
export const lerp = (a, b, t) => a + (b - a) * t;
export const smoothstep = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
/** 梯形淡入淡出：a→b 淡入，c→d 淡出 */
export const trapezoid = (x, a, b, c, d) => smoothstep(a, b, x) * (1 - smoothstep(c, d, x));

export const jdNow = () => Date.now() / 86400000 + 2440587.5;
