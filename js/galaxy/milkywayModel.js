// 银河系结构参数：太阳距银心 8.18 kpc；旋臂取自 Reid et al. 2019 (ApJ 885, 131) 表 2，
// 有视差数据的方位角区间直接用其对数螺旋，其余部分外推并接到棒端（示意）。
const D = Math.PI / 180;
export const MW = { R0: 8.18, R: 16, barAngle: 28 * D };

// 每条旋臂的节点 [β(度), R(kpc), 强度]。β：以银心为中心、太阳方向为 0、沿自转方向增加。
export const ARMS = [
  { id: 'norma', name: '矩尺臂', en: 'Norma Arm', width: 0.55, strength: 0.85, nodes: [[54, 3.57], [18, 4.46], [5, 4.48], [-60, 5.45], [-130, 6.65], [-215, 8.50]] },
  { id: 'outer', name: '外臂', en: 'Outer Arm', width: 0.62, strength: 0.75, nodes: [[176, 7.70], [145, 8.50], [71, 10.5], [18, 12.24], [-16, 12.63], [-70, 14.2], [-120, 16.0]] },
  { id: 'sctcen', name: '盾牌-半人马臂', en: 'Scutum–Centaurus Arm', width: 0.62, strength: 1.15, nodes: [[104, 3.63], [60, 4.27], [23, 4.91], [0, 5.43], [-60, 7.06], [-120, 9.2], [-180, 11.9], [-235, 15.0], [-280, 17.0]] },
  { id: 'sgrcar', name: '人马-船底臂', en: 'Sagittarius–Carina Arm', width: 0.52, strength: 0.85, nodes: [[200, 4.70], [150, 5.45], [97, 5.91], [24, 6.04], [2, 6.80], [-13, 7.45], [-60, 9.3], [-120, 11.9], [-180, 14.7], [-215, 16.4]] },
  { id: 'local', name: '本地臂（猎户臂）', en: 'Local (Orion) Arm', width: 0.42, strength: 0.62, nodes: [[62, 6.92], [34, 7.56], [9, 8.26], [-8, 8.77], [-28, 9.45]] },
  { id: 'perseus', name: '英仙臂', en: 'Perseus Arm', width: 0.62, strength: 1.15, nodes: [[232, 5.15], [210, 5.63], [160, 6.45], [115, 7.26], [40, 8.87], [0, 10.07], [-23, 10.83], [-80, 12.9], [-130, 15.1], [-160, 16.6]] },
  { id: '3kn', name: '近三千秒差距臂', en: 'Near 3-kpc Arm', width: 0.26, strength: 0.42, nodes: [[95, 3.95], [15, 3.52], [-70, 3.25]] },
  { id: '3kf', name: '远三千秒差距臂', en: 'Far 3-kpc Arm', width: 0.26, strength: 0.42, nodes: [[275, 3.95], [195, 3.52], [110, 3.25]] },
];
/** 银心坐标 (β, R) → 以太阳为原点的世界坐标（kpc） */
export const betaToWorld = (beta, R, y = 0) => [MW.R0 - R * Math.cos(beta * D), y, -R * Math.sin(beta * D)];
/** 旋臂在 β 处的半径（对数插值） */
export function armRadius(arm, beta) {
  const n = arm.nodes; for (let i = 0; i < n.length - 1; i++) if (beta <= n[i][0] && beta >= n[i + 1][0]) { const t = (beta - n[i][0]) / (n[i + 1][0] - n[i][0]); return Math.exp(Math.log(n[i][1]) * (1 - t) + Math.log(n[i + 1][1]) * t); }
  return null;
}
export const mwParams = (o = {}) => ({
  type: 'SBb', R: MW.R, normal: [0, 1, 0], xAxis: [1, 0, 0], seed: 12, mapSize: 2048, ext: 1.3, points: 900000, pointGain: 0.36,
  bar: { len: 4.6 / MW.R, width: 1.15 / MW.R, angle: MW.barAngle, L: 1.1 },
  bulge: { L: 2.0, a: 0.062, flat: [1.45, 0.72, 0.85] }, core: { L: 3.0, a: 0.008 },
  arms: { n: 0, pitch: 12 }, young: { L: 0.95, h: 0.42, floc: 0.30, hole: 0.17 }, disc: { L: 0.31, h: 0.29, hz: 0.019 }, hii: { L: 0.9 },
  dust: { tau: 3.6, h: 0.62, hz: 0.0065, lanes: 1, fil: 0.8, hole: 0.12 },
  armTable: ARMS.map((a) => ({ width: a.width / MW.R, strength: a.strength, nodes: [...a.nodes].reverse().map(([b, r]) => [(b + 180) * D, r / MW.R]) })),
  ...o,
});
