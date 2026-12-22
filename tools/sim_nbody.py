#!/usr/bin/env python3
"""粒子-网格（PM）宇宙学 N 体模拟。

平直 ΛCDM（Planck 2018，与 js/core/frames.js 的 COSMO 一致）+ Eisenstein–Hu 1998 转移函数（含重子声学振荡）
→ 2LPT 初始条件（z=49）→ KDK 蛙跳积分到 z=0。全程单精度，峰值内存约 2.5 GB（256³ 粒子 / 512³ 网格）。

用法：python tools/sim_nbody.py <名称> <盒长 Mpc> <输出目录> --snaps 0,0.5,1 [--np 256 --ng 512 --steps 60 --seed 1]
输出：<目录>/<名称>_z<红移>.npy（uint16 量化的位置，形状 (Np³,3)，65536 = 盒长，按初始晶格顺序）
      <目录>/<名称>_pk.json（各快照功率谱、线性理论、σ8 检验）
"""
import argparse, json, os, time
os.environ.setdefault('NUMBA_NUM_THREADS', '3')
import numpy as np, scipy.fft as sf
from numba import njit, prange

H, OM, OL, OB, NS, S8 = 0.6766, 0.3111, 0.6889, 0.04897, 0.9665, 0.8102
W = int(os.environ['NUMBA_NUM_THREADS'])


def E(a): return np.sqrt(OM / a**3 + OL)

def growth(a):
    """线性增长因子 D(a)，归一到 D(1)=1"""
    def g(a):
        x = np.linspace(1e-5, a, 4000); f = (x * E(x))**-3.0
        return E(a) * np.sum((f[1:] + f[:-1]) * np.diff(x)) / 2
    return g(a) / g(1.0)

def f1(a): return (OM / a**3 / E(a)**2)**0.55

def eh98(k):
    """Eisenstein & Hu 1998 完整转移函数；k 单位 1/Mpc"""
    om, ob, th = OM * H * H, OB * H * H, 2.7255 / 2.7
    zeq = 2.5e4 * om * th**-4; keq = 7.46e-2 * om * th**-2
    b1 = 0.313 * om**-0.419 * (1 + 0.607 * om**0.674); b2 = 0.238 * om**0.223
    zd = 1291 * om**0.251 / (1 + 0.659 * om**0.828) * (1 + b1 * ob**b2)
    R = lambda z: 31.5 * ob * th**-4 * (1e3 / z)
    Rd, Req = R(zd), R(zeq)
    s = 2 / (3 * keq) * np.sqrt(6 / Req) * np.log((np.sqrt(1 + Rd) + np.sqrt(Rd + Req)) / (1 + np.sqrt(Req)))
    ks = 1.6 * ob**0.52 * om**0.73 * (1 + (10.4 * om)**-0.95)
    q = k / (13.41 * keq); fb, fc = OB / OM, 1 - OB / OM
    a1 = (46.9 * om)**0.670 * (1 + (32.1 * om)**-0.532); a2 = (12 * om)**0.424 * (1 + (45 * om)**-0.582)
    ac = a1**(-fb) * a2**(-fb**3)
    bb1 = 0.944 / (1 + (458 * om)**-0.708); bb2 = (0.395 * om)**-0.0266
    bc = 1 / (1 + bb1 * (fc**bb2 - 1))
    def T0(q, a, b):
        C = 14.2 / a + 386 / (1 + 69.9 * q**1.08); L = np.log(np.e + 1.8 * b * q); return L / (L + C * q * q)
    f = 1 / (1 + (k * s / 5.4)**4)
    Tc = f * T0(q, 1, bc) + (1 - f) * T0(q, ac, bc)
    y = (1 + zeq) / (1 + zd)
    G = y * (-6 * np.sqrt(1 + y) + (2 + 3 * y) * np.log((np.sqrt(1 + y) + 1) / (np.sqrt(1 + y) - 1)))
    ab = 2.07 * keq * s * (1 + Rd)**-0.75 * G
    beb = 0.5 + fb + (3 - 2 * fb) * np.sqrt((17.2 * om)**2 + 1); bn = 8.41 * om**0.435
    st = s / (1 + (bn / (k * s))**3)**(1 / 3)
    Tb = (T0(q, 1, 1) / (1 + (k * s / 5.2)**2) + ab / (1 + (beb / (k * s))**3) * np.exp(-(k / ks)**1.4)) * np.sinc(k * st / np.pi)
    return fb * Tb + fc * Tc

def top(x): return 3 * (np.sin(x) - x * np.cos(x)) / x**3

_k = np.logspace(-5, 2, 6000)
def _sig(P, R): y = _k**3 * P / (2 * np.pi**2) * top(_k * R)**2; return np.sqrt(np.sum((y[1:] + y[:-1]) / 2 * np.diff(np.log(_k))))
_P0 = _k**NS * eh98(_k)**2
_A = (S8 / _sig(_P0, 8 / H))**2
def plin(k): return _A * k**NS * eh98(k)**2           # z=0 线性功率谱，Mpc³


@njit(fastmath=True, cache=True)
def deposit(x, n, rho):
    rho[:] = 0
    for i in range(x.shape[0]):
        a, b, c = x[i, 0], x[i, 1], x[i, 2]
        i0, j0, k0 = int(a), int(b), int(c); u, v, w = a - i0, b - j0, c - k0
        i0 %= n; j0 %= n; k0 %= n
        i1 = i0 + 1 if i0 + 1 < n else 0; j1 = j0 + 1 if j0 + 1 < n else 0; k1 = k0 + 1 if k0 + 1 < n else 0
        U, V, Z = 1 - u, 1 - v, 1 - w
        rho[i0, j0, k0] += U * V * Z; rho[i0, j0, k1] += U * V * w; rho[i0, j1, k0] += U * v * Z; rho[i0, j1, k1] += U * v * w
        rho[i1, j0, k0] += u * V * Z; rho[i1, j0, k1] += u * V * w; rho[i1, j1, k0] += u * v * Z; rho[i1, j1, k1] += u * v * w

@njit(parallel=True, fastmath=True, cache=True)
def kick(x, p, phi, n, fac):
    """四阶差分求 -∇φ，CIC 插值回粒子"""
    c1, c2 = np.float32(2 / 3 * fac), np.float32(-1 / 12 * fac)
    for i in prange(x.shape[0]):
        a, b, c = x[i, 0], x[i, 1], x[i, 2]
        i0, j0, k0 = int(a), int(b), int(c); u, v, w = a - i0, b - j0, c - k0
        gx = gy = gz = np.float32(0)
        for di in range(2):
            wi = u if di else 1 - u; ii = (i0 + di) % n
            for dj in range(2):
                wj = v if dj else 1 - v; jj = (j0 + dj) % n
                for dk in range(2):
                    q = wi * wj * (w if dk else 1 - w); kk = (k0 + dk) % n
                    gx += q * (c1 * (phi[(ii + 1) % n, jj, kk] - phi[ii - 1, jj, kk]) + c2 * (phi[(ii + 2) % n, jj, kk] - phi[ii - 2, jj, kk]))
                    gy += q * (c1 * (phi[ii, (jj + 1) % n, kk] - phi[ii, jj - 1, kk]) + c2 * (phi[ii, (jj + 2) % n, kk] - phi[ii, jj - 2, kk]))
                    gz += q * (c1 * (phi[ii, jj, (kk + 1) % n] - phi[ii, jj, kk - 1]) + c2 * (phi[ii, jj, (kk + 2) % n] - phi[ii, jj, kk - 2]))
        p[i, 0] -= gx; p[i, 1] -= gy; p[i, 2] -= gz

@njit(parallel=True, fastmath=True, cache=True)
def drift(x, p, n, fac):
    f = np.float32(fac); N = np.float32(n)
    for i in prange(x.shape[0]):
        for c in range(3):
            y = x[i, c] + p[i, c] * f
            if y >= N: y -= N
            if y < 0: y += N
            if y >= N: y = np.float32(0)
            x[i, c] = y

@njit(parallel=True, fastmath=True, cache=True)
def green(F, k2, fac):
    n0, n1, n2 = F.shape
    for i in prange(n0):
        for j in range(n1):
            for k in range(n2):
                s = k2[i] + k2[j] + k2[k]
                F[i, j, k] *= np.float32(-fac / s) if s > 0 else np.float32(0)

@njit(cache=True)
def spectrum(F, ki, W2, nb):
    P = np.zeros(nb); C = np.zeros(nb); K = np.zeros(nb); n0, n1, n2 = F.shape
    for i in range(n0):
        for j in range(n1):
            for k in range(n2):
                m = np.sqrt(ki[i]**2 + ki[j]**2 + ki[k]**2); b = int(m + 0.5)
                if 0 < b < nb:
                    w = 1.0 if k == 0 or k == n0 // 2 else 2.0
                    P[b] += w * (F[i, j, k].real**2 + F[i, j, k].imag**2) / (W2[i] * W2[j] * W2[k]); C[b] += w; K[b] += w * m
    return P, C, K


def ics(n, L, a, seed):
    """2LPT 位移与速度（晶格单位 = 盒长/n）。返回 ψ、dψ/dt' · a²（H0 t 为时间单位）"""
    rng = np.random.default_rng(seed)
    wn = rng.standard_normal((n, n, n), dtype=np.float32)
    F = sf.rfftn(wn, workers=W, overwrite_x=True); del wn
    ki = np.fft.fftfreq(n, 1 / n).astype(np.float32); kz = np.arange(n // 2 + 1, dtype=np.float32); kf = 2 * np.pi / L
    k2 = (ki[:, None, None]**2 + ki[None, :, None]**2 + kz[None, None, :]**2)
    km = np.sqrt(k2) * kf; km[0, 0, 0] = 1
    lk = np.linspace(np.log(kf * .5), np.log(kf * n * 1.8), 4000)
    amp = np.exp(np.interp(np.log(km), lk, 0.5 * np.log(plin(np.exp(lk)))))
    F *= (amp * np.sqrt(n**3 / L**3)).astype(np.float32); F[0, 0, 0] = 0; del amp, km   # δ(k) at z=0
    k2[0, 0, 0] = 1; F /= k2                                                               # φ(k)：ψ = i k δ/k²
    K = [ki[:, None, None], ki[None, :, None], kz[None, None, :]]
    cell = L / n; toCell = 1 / kf / cell
    ny = [np.where(np.abs(q) == n // 2, 0, q) for q in K]                                 # 奈奎斯特面的 ik 置零
    inv = lambda G: sf.irfftn(G, s=(n, n, n), workers=W, overwrite_x=True).astype(np.float32)
    D, f = growth(a), f1(a); D2 = -3 / 7 * D * D * (OM / a**3 / E(a)**2)**(-1 / 143); f2 = 2 * (OM / a**3 / E(a)**2)**(6 / 11)
    psi = np.empty((n**3, 3), np.float32); vel = np.empty_like(psi)
    v0 = a * a * E(a)                                                                     # p = a² dx/dt'，dx/dt' = E f D ψ
    for c in range(3):
        d = inv(1j * ny[c] * F).ravel() * toCell; psi[:, c] = D * d; vel[:, c] = v0 * f * D * d
    # 二阶源项 Σ(φ_ii φ_jj − φ_ij²)
    diag = [inv(-K[c]**2 * F) for c in range(3)]
    src = diag[0] * diag[1] + diag[0] * diag[2] + diag[1] * diag[2]; del diag
    for i, j in ((0, 1), (0, 2), (1, 2)): t = inv(-ny[i] * ny[j] * F); src -= t * t
    S = sf.rfftn(src, workers=W) / k2; S[0, 0, 0] = 0; del src
    # F = -φ1；src 对符号不敏感。x2 = D2 ∇φ2，∇²φ2 = src → φ2(k) = -src/k²
    for c in range(3):
        d = inv(-1j * ny[c] * S).ravel() * toCell; psi[:, c] += D2 * d; vel[:, c] += v0 * f2 * D2 * d
    return psi, vel


def run(o):
    n, ng, L = o.np, o.ng, o.L; t0 = time.time(); r = ng / n
    a0 = 1 / 50; snaps = sorted({1 / (1 + float(z)) for z in o.snaps.split(',')})
    # 步长：早期按 ln a，晚期按 a（取两者的混合变量均匀）
    s = lambda a: np.log(a) * 0.5 + a * 2.2
    g = np.linspace(a0, 1, 20001); A = np.interp(np.linspace(s(a0), s(1), o.steps + 1), s(g), g)
    for q in snaps:                                                                      # 对齐快照时刻
        if q > a0: A[np.argmin(np.abs(A - q))] = q
    A = np.unique(A); print(f'{o.name}: L={L} Mpc, {n}³ 粒子, {ng}³ 网格, {len(A)-1} 步', flush=True)
    psi, p = ics(n, L, a0, o.seed); p *= r
    q = np.arange(n, dtype=np.float32); x = np.empty((n**3, 3), np.float32)
    x[:, 0] = np.repeat(q, n * n); x[:, 1] = np.tile(np.repeat(q, n), n); x[:, 2] = np.tile(q, n * n)
    print('ψ rms(格)', float(psi.std()), f'IC {time.time()-t0:.0f}s', flush=True)
    x += psi; x *= r; x %= ng; x[x >= ng] = 0; del psi
    rho = np.empty((ng,) * 3, np.float32); mean = (n / ng)**3
    kn = 2 * np.pi * np.fft.fftfreq(ng); k2 = (kn**2).astype(np.float32); out = {'L': L, 'np': n, 'ng': ng, 'steps': len(A) - 1, 'seed': o.seed, 'snaps': {}}

    def field():
        deposit(x, ng, rho); F = sf.rfftn(rho, workers=W); F /= np.float32(mean); return F
    def snap(a, F):
        z = 1 / a - 1; tag = f'{z:.2f}'
        np.save(f'{o.out}/{o.name}_z{tag}.npy', np.minimum(x * (65536 / ng) + 0.5, 131071).astype(np.uint32).astype(np.uint16))
        ki = np.fft.fftfreq(ng, 1 / ng); Wc = np.sinc(ki / ng)**4
        P, C, K = spectrum(F, ki, Wc, n // 2); C[0] = 1
        k = K / C * 2 * np.pi / L; P = P / C / ng**6 * L**3; k = k[1:]; P = P[1:]   # 晶格初始条件在大尺度没有泊松噪声，不做扣除
        D2 = growth(a)**2; pl = plin(k) * D2; lo = k < 0.06
        # σ8：模拟只含 k>2π/L 的模式，与同样截断的线性理论比较
        dk = np.gradient(k); sg = lambda q: float(np.sqrt(np.sum(k * k * q * top(k * 8 / H)**2 * dk) / (2 * np.pi**2)))
        out['snaps'][tag] = {'k': k.tolist(), 'P': P.tolist(), 'Plin': pl.tolist(), 's8_sim': sg(P), 's8_lin_box': sg(pl), 'D': float(growth(a)),
                             'ratio_lowk': float(np.sum(P[lo] * k[lo]**2) / np.sum(pl[lo] * k[lo]**2)) if lo.any() else None}
        json.dump(out, open(f'{o.out}/{o.name}_pk.json', 'w'))
        print(f'  快照 z={tag}  σ8 模拟 {sg(P):.3f} / 线性(同盒) {sg(pl):.3f}  低 k P/Plin={out["snaps"][tag]["ratio_lowk"]}', flush=True)

    integ = lambda e, a, b: float(np.sum((lambda v: (v[1:] + v[:-1]) / 2)((lambda y: y**-e / E(y))(np.linspace(a, b, 200)))) * (b - a) / 199)
    F = field()
    if any(abs(q - A[0]) < 1e-6 for q in snaps): snap(A[0], F)
    for i in range(len(A) - 1):
        a, b = A[i], A[i + 1]; m = np.sqrt(a * b); t = time.time()
        green(F, k2, 1.5 * OM); phi = sf.irfftn(F, s=(ng,) * 3, workers=W, overwrite_x=True); del F
        kick(x, p, phi, ng, integ(2, a, m) if i == 0 else integ(2, mp, a) + integ(2, a, m)); del phi
        drift(x, p, ng, integ(3, a, b)); mp = m
        F = field()
        print(f'  步 {i+1}/{len(A)-1} a={b:.4f} z={1/b-1:.2f} {time.time()-t:.1f}s', flush=True)
        for q in snaps:
            if abs(q - b) < 1e-9: snap(b, F)
    print(f'完成 {time.time()-t0:.0f}s', flush=True)


if __name__ == '__main__':
    ap = argparse.ArgumentParser(); ap.add_argument('name'); ap.add_argument('L', type=float); ap.add_argument('out')
    ap.add_argument('--snaps', default='0'); ap.add_argument('--np', type=int, default=256); ap.add_argument('--ng', type=int, default=512)
    ap.add_argument('--steps', type=int, default=60); ap.add_argument('--seed', type=int, default=1)
    o = ap.parse_args(); os.makedirs(o.out, exist_ok=True); run(o)
