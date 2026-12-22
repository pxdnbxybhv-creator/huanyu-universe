// 横跨 20 个数量级的相机：焦点（双精度，米）+ 对数距离 + 朝向。
import * as THREE from 'three';
import { clamp, smoothstep, eclToWorld } from './frames.js';

// 绝对下限容得下贝努这样的小天体；没有目标时停在 LOGD_FREE
export const LOGD_MIN = 2.6, LOGD_FREE = 6.3, LOGD_MAX = 27.35;

const _v = new THREE.Vector3(), _up = new THREE.Vector3(), _m = new THREE.Matrix4(), _q = new THREE.Quaternion();
const O = new THREE.Vector3();

const fGal = new THREE.Quaternion();
const fEcl = (() => {
  const x = new THREE.Vector3(...eclToWorld(1, 0, 0)), y = new THREE.Vector3(...eclToWorld(0, 0, 1));
  return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, new THREE.Vector3().crossVectors(x, y)));
})();

const len3 = (a) => Math.hypot(a[0], a[1], a[2]);
const wrap = (a) => a - 2 * Math.PI * Math.round(a / (2 * Math.PI));
const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);

export class CosmicCamera {
  constructor() {
    this.yaw = 0.6; this.pitch = 0.35; this.roll = 0; this.logD = 7.6;
    this.vy = 0; this.vp = 0; this.vz = 0; this.vr = 0;     // 惯性
    this.pan = [0, 0, 0];
    this.focus = [0, 0, 0]; this.pos = [0, 0, 0]; this.dir = new THREE.Vector3();
    this.quat = new THREE.Quaternion(); this.frame = new THREE.Quaternion();
    this.target = null; this.flight = null; this.autoRotate = 0; this.held = false;
  }
  get d() { return 10 ** this.logD; }
  targetPos(t, jd) { return t ? (typeof t.pos === 'function' ? t.pos(jd) : t.pos) : [0, 0, 0]; }
  minLogD(t = this.target) { return t ? Math.log10(t.minD ?? (t.radius ? t.radius * 1.35 : 1e7)) : LOGD_FREE; }

  orbit(dx, dy) { this.yaw -= dx; this.pitch = clamp(this.pitch + dy, -1.55, 1.55); }
  /** 屏幕平移（以视距为单位） */
  panBy(dx, dy) {
    if (this.flight) return;
    const x = _v.set(1, 0, 0).applyQuaternion(this.quat), y = _up.set(0, 1, 0).applyQuaternion(this.quat), d = this.d;
    for (let i = 0; i < 3; i++) this.pan[i] += d * (-dx * x.getComponent(i) + dy * y.getComponent(i));
  }
  stopInertia() { this.vy = this.vp = this.vz = this.vr = 0; }

  /** 飞往目标，返回 Promise<{cancelled}>。沿 van Wijk–Nuij 最优缩放平移路径。 */
  flyTo(target, { logD, yaw, pitch, duration, jd }) {
    this.cancel(); this.stopInertia();
    const A = [...this.focus], B = this.targetPos(target, jd);
    const w0 = this.d, w1 = 10 ** logD, U = Math.hypot(B[0] - A[0], B[1] - A[1], B[2] - A[2]);
    const RHO = 0.95, r2 = RHO * RHO; let S, at;
    if (U < 1e-9 * Math.max(w0, w1) || U < 1) {
      const k = Math.log(w1 / w0); S = Math.abs(k) / RHO;
      at = (s) => ({ w: w0 * Math.exp((S ? s / S : 1) * k), fromB: S ? 1 - s / S : 0 });
    } else {
      const b = (w, W, sg) => (W * W - w * w + sg * r2 * r2 * U * U) / (2 * w * r2 * U);
      const ra = -Math.asinh(b(w0, w1, 1)), rb = -Math.asinh(-b(w1, w0, 1)); // rb 对应终点
      S = (rb - ra) / RHO;
      // 从较近的一端求值，避免 1e18 量级比值下的相消误差
      at = (s) => {
        const a = RHO * s + ra, w = w0 * Math.exp(lnCosh(ra) - lnCosh(a));
        const u0 = (w0 / r2) * (Math.exp(lnCosh(ra)) * Math.tanh(a) - Math.sinh(ra));
        const u1 = (w1 / r2) * (Math.sinh(rb) - Math.exp(lnCosh(rb)) * Math.tanh(a));
        return { w, fromB: Math.abs(u1) < Math.abs(u0) ? u1 / U : 1 - u0 / U };
      };
    }
    const T = duration ?? clamp(1.1 + S * 0.36, 1.4, 9);
    const y0 = this.yaw, p0 = this.pitch, rl = this.roll;
    return new Promise((res) => {
      this.flight = {
        t: 0, T, S, at, A, target, logD, res, rl, y0, p0,
        dy: yaw == null ? 0 : wrap(yaw - y0), dp: pitch == null ? 0 : pitch - p0,
      };
      this.target = target;
    });
  }
  cancel() {
    const f = this.flight; if (!f) return;
    this.flight = null;
    // 停在半空：把当前焦点折算成相对目标的平移量
    const b = this.targetPos(this.target, this.jd ?? 0);
    this.pan = this.focus.map((v, i) => v - b[i]);
    f.res({ cancelled: true });
  }

  update(dt, jd) {
    this.jd = jd;
    const b = this.targetPos(this.target, jd), f = this.flight;
    if (f) {
      f.t = Math.min(f.T, f.t + dt);
      const e = ease(f.t / f.T), p = f.at(e * f.S), k = clamp(p.fromB, 0, 1);
      this.logD = Math.log10(p.w);
      for (let i = 0; i < 3; i++) this.focus[i] = b[i] + (f.A[i] - b[i]) * k;
      this.yaw = f.y0 + f.dy * e; this.pitch = f.p0 + f.dp * e; this.roll = f.rl * (1 - e);
      if (f.t >= f.T) { this.flight = null; this.logD = f.logD; this.pan = [0, 0, 0]; for (let i = 0; i < 3; i++) this.focus[i] = b[i]; f.res({ cancelled: false }); }
    } else {
      if (!this.held) {
        const k = Math.exp(-dt * 3.6);
        this.orbit(this.vy * dt, this.vp * dt); this.logD += this.vz * dt; this.roll += this.vr * dt;
        this.vy *= k; this.vp *= k; this.vz *= Math.exp(-dt * 5); this.vr *= k;
      }
      const lo = this.minLogD(), hi = LOGD_MAX;
      if (this.logD < lo) { this.logD = this.held ? Math.max(this.logD, lo - 0.02) : lo + (this.logD - lo) * Math.exp(-dt * 10); this.vz = Math.max(this.vz, 0); }
      if (this.logD > hi) { this.logD = hi; this.vz = Math.min(this.vz, 0); }
      // 平移量随缩放收敛，因此放大时总会回到目标上
      const n = len3(this.pan), lim = 1.6 * this.d;
      if (n > lim) for (let i = 0; i < 3; i++) this.pan[i] *= lim / n;
      for (let i = 0; i < 3; i++) this.focus[i] = b[i] + this.pan[i];
    }
    if (this.autoRotate && !this.held && !f) this.yaw += this.autoRotate * dt;

    const R = Math.log10(Math.max(this.d, len3(this.focus), 1));
    this.frame.slerpQuaternions(fEcl, fGal, smoothstep(14.2, 17.2, R));
    const cp = Math.cos(this.pitch);
    this.dir.set(cp * Math.sin(this.yaw), Math.sin(this.pitch), cp * Math.cos(this.yaw)).applyQuaternion(this.frame);
    _up.set(0, 1, 0).applyQuaternion(this.frame);
    _m.lookAt(this.dir, O, _up); this.quat.setFromRotationMatrix(_m);
    if (this.roll) this.quat.multiply(_q.setFromAxisAngle(_v.set(0, 0, 1), this.roll));
    const d = this.d;
    this.pos[0] = this.focus[0] + d * this.dir.x; this.pos[1] = this.focus[1] + d * this.dir.y; this.pos[2] = this.focus[2] + d * this.dir.z;
  }
}
function lnCosh(x) { const a = Math.abs(x); return a + Math.log1p(Math.exp(-2 * a)) - Math.LN2; }
