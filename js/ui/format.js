// 数字、距离、时间的中文习惯写法。
import { AU, LY, MPC, COSMO, redshiftAt, lookbackGyr } from '../core/frames.js';

const C = 299792458, YEAR = 31557600;

/** 约三位有效数字，位数稳定（不会在缩放时左右跳动） */
export const sig3 = (x) => (x < 9.995 ? x.toFixed(2) : x < 99.95 ? x.toFixed(1) : String(Math.round(x)));
/** 1234 → "1234"，25400 → "2.54 万"，1.3e8 → "1.30 亿" */
export function cn(x) {
  if (x >= 9.995e11) return sig3(x / 1e12) + ' 万亿';
  if (x >= 9.9995e7) return sig3(x / 1e8) + ' 亿';
  if (x >= 9999.5) return sig3(x / 1e4) + ' 万';
  return sig3(x);
}
const join = (n, u) => (/[万亿]$/.test(n) ? n + u : n + ' ' + u);

export function dist(m) {
  if (m < 999.5) return `${Math.round(m)} 米`;
  if (m < 9.9995e6) return join(sig3(m / 1e3), '千米');
  if (m < 0.5 * AU) return sig3(m / 1e7) + ' 万千米';
  if (m < 0.5 * LY) return join(cn(m / AU), '天文单位');
  return join(cn(m / LY), '光年');
}
export function duration(s) {
  if (s < 0.01) return join((s * 1000).toFixed(1), '毫秒');
  if (s < 99.5) return join(sig3(s), '秒');
  if (s < 5940) return join(sig3(s / 60), '分钟');
  if (s < 2 * 86400) return join(sig3(s / 3600), '小时');
  if (s < 0.95 * YEAR) return join(sig3(s / 86400), '天');
  return join(cn(s / YEAR), '年');
}

const UNITS = [[1, '米'], [1e3, '千米'], [1e7, '万千米'], [1e11, '亿千米'], [AU, '天文单位'], [1e4 * AU, '万天文单位'], [LY, '光年'], [1e4 * LY, '万光年'], [1e8 * LY, '亿光年']];
/** 地图式比例尺：给定每像素多少米与最大像素宽，返回 {label, px} */
export function scaleBar(mpp, maxPx) {
  const L = mpp * maxPx; let u = UNITS[0];
  for (const v of UNITS) if (v[0] <= L) u = v;
  const x = Math.max(L / u[0], 1e-9), p = 10 ** Math.floor(Math.log10(x) + 1e-9), k = x / p >= 5 ? 5 : x / p >= 2 ? 2 : 1, n = k * p;
  return { label: `${n < 1 ? +n.toPrecision(1) : Math.round(n)} ${u[1]}`, px: (n * u[0]) / mpp };
}

// 光从现在出发、在膨胀的空间里走完给定共动距离要多久（平直 ΛCDM）。u = 1/a
const CHI = [0], TIME = [0], NU = 1500, UMIN = 1e-3;
{
  const cH = (299792.458 / COSMO.H0) * 3261563.777, tH = 977.792e9 / COSMO.H0, k = Math.log(UMIN) / NU;
  for (let i = 1; i <= NU; i++) {
    const u = Math.exp(k * (i - 0.5)), E = Math.sqrt(COSMO.Om * u ** 3 + COSMO.OL);
    CHI[i] = CHI[i - 1] + (cH * u * -k) / E; TIME[i] = TIME[i - 1] + (tH * -k) / E;
  }
}
/** 光横穿 m 米所需秒数；超出事件视界返回 Infinity */
export function lightCrossing(m) {
  const ly = m / LY; if (ly < 3e7) return m / C;
  if (ly >= CHI[NU]) return Infinity;
  let a = 0, b = NU; while (b - a > 1) { const c = (a + b) >> 1; if (CHI[c] <= ly) a = c; else b = c; }
  return (TIME[a] + ((TIME[b] - TIME[a]) * (ly - CHI[a])) / (CHI[b] - CHI[a])) * YEAR;
}

/** 到地球的近似回溯光行时；远处共动距离用 ΛCDM 回溯积分，而非今天的距离 / c。 */
export function lightToEarth(m) {
  if (!Number.isFinite(m) || m <= 0) return null;
  const ly = m / LY;
  if (ly <= 2e7) return m / C;
  const cosmological = lookbackGyr(redshiftAt(m / MPC)) * 1e9 * YEAR;
  if (ly >= 4e7) return cosmological;
  // 平滑过渡，避免从近邻近似切到宇宙学积分时数值突然倒退。
  const a = (ly - 2e7) / 2e7, w = a * a * (3 - 2 * a);
  return m / C * (1 - w) + cosmological * w;
}

/** 宇宙年龄（十亿年）→ 红移 */
export function zAtAge(gyr) {
  const { Om, OL, H0 } = COSMO, x = 1.5 * Math.sqrt(OL) * gyr * (H0 / 977.792);
  return Math.max(0, (Math.sqrt(OL / Om) / Math.sinh(Math.max(x, 1e-6))) ** (2 / 3) - 1);
}

const p2 = (n) => String(n).padStart(2, '0');
export function dateOf(jd) {
  const d = new Date((jd - 2440587.5) * 864e5); if (isNaN(d)) return { date: '—', time: '' };
  const y = d.getFullYear();
  return { date: `${y > 0 ? y : '公元前 ' + (1 - y)} 年 ${d.getMonth() + 1} 月 ${d.getDate()} 日`, time: `${p2(d.getHours())}:${p2(d.getMinutes())}` };
}
export const mb = (b) => (b / 1048576).toFixed(1);
