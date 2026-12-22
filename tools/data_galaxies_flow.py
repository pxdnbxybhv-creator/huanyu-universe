"""引力流线：由 2MRS 的 K 波段光度密度场按线性理论重建本动速度场，再积分流线（示意）。

步骤：光度 × 选择函数加权 → 银道隐带镜像填补 → 高斯平滑 → 维纳式随距离衰减 → v_k = i k/k² · H0 β δ_k → 流线。
全场另加 2M++ 重建得到的剩余整体流 159 km/s（Carrick et al. 2015，指向 l=304°, b=6°），用来与微波背景偶极对照。
与 Tully et al. (2014) 相同思路：拉尼亚凯亚流域用“扣除外部潮汐”的局域场（只计约 130 Mpc 内的源）界定；
流线在 r<100 Mpc 用局域场，向外平滑过渡到全场（因此外围可见沙普利的牵引）。
"""
import numpy as np, numba as nb
from scipy.special import gammaincc
from data_galaxies import RAW, H0, KLIM, KSTAR, ALPHA, schechter_ratio, redshift, quant, write_bin, lb_unit

BETA = 0.43            # f/b；2MRS 与速度场比较的典型值（Carrick et al. 2015；Davis et al. 2011）
SIG = 7.5              # Mpc，≈5 Mpc/h
N, L = 256, 640.0      # 网格与盒长（Mpc），含零填充
RMAX = 235.0
VEXT = 159.0 * lb_unit(304, 6)


@nb.njit(fastmath=True)
def cic(P, w, n, cell):
    g = np.zeros((n, n, n), np.float32)
    for i in range(len(P)):
        x, y, z = P[i, 0] / cell + n / 2, P[i, 1] / cell + n / 2, P[i, 2] / cell + n / 2
        a, b, c = int(x), int(y), int(z); u, v, t = x - a, y - b, z - c
        if a < 0 or b < 0 or c < 0 or a >= n - 1 or b >= n - 1 or c >= n - 1: continue
        for d in range(8):
            i1, j1, k1 = d & 1, (d >> 1) & 1, d >> 2
            g[a + i1, b + j1, c + k1] += w[i] * (u if i1 else 1 - u) * (v if j1 else 1 - v) * (t if k1 else 1 - t)
    return g


@nb.njit(fastmath=True)
def samp(V, p, n, cell):
    x, y, z = p[0] / cell + n / 2, p[1] / cell + n / 2, p[2] / cell + n / 2
    a, b, c = int(x), int(y), int(z); out = np.zeros(3)
    if a < 0 or b < 0 or c < 0 or a >= n - 1 or b >= n - 1 or c >= n - 1: return out
    u, v, t = x - a, y - b, z - c
    for d in range(8):
        i1, j1, k1 = d & 1, (d >> 1) & 1, d >> 2; w = (u if i1 else 1 - u) * (v if j1 else 1 - v) * (t if k1 else 1 - t)
        for k in range(3): out[k] += w * V[k, a + i1, b + j1, c + k1]
    return out


@nb.njit(fastmath=True)
def trace(V, p0, n, cell, ds, nmax, vmin, sgn):
    P = np.zeros((nmax, 3)); S = np.zeros(nmax); p = p0.copy(); m = 0; back = 0
    pd = np.zeros(3)
    for i in range(nmax):
        v = samp(V, p, n, cell); s = np.sqrt((v ** 2).sum())
        P[m] = p; S[m] = s; m += 1
        if s < vmin: break
        h = p + sgn * v / s * ds / 2; v2 = samp(V, h, n, cell); s2 = np.sqrt((v2 ** 2).sum())
        if s2 < vmin: break
        d = sgn * v2 / s2
        if i > 0 and (d * pd).sum() < 0.0: break                # 绕着汇点来回 → 到达
        pd = d; p = p + d * ds
    return P[:m], S[:m]


def lum_weight(MK, r):
    """L_i / 该距离上可见光度的比例（Schechter 光度分布的不完全 Γ 函数）。"""
    x = 10 ** (-0.4 * (KLIM - 5 * np.log10(r * (1 + redshift(r)) * 1e5) - KSTAR))
    return np.minimum(10 ** (-0.4 * (MK - KSTAR)), 8) / np.maximum(gammaincc(ALPHA + 2, x), 0.01)


def density():
    d = np.load(RAW / '2mrs_pos.npz', allow_pickle=True); n, r = d['n'], d['r']; m = (r < RMAX) & (r > 1.5); n, r, K = n[m], r[m], d['K'][m]
    w = lum_weight(K - 5 * np.log10(r * (1 + redshift(r)) * 1e5), r)
    # 隐带填补：|b|<bz 内以 |b|=bz 为镜面反射
    b = np.degrees(np.arcsin(n[:, 1])); l = np.degrees(np.arctan2(-n[:, 2], n[:, 0])); dl = np.abs((l + 180) % 360 - 180); bz = np.where(dl < 30, 8.5, 5.5)
    q = (np.abs(b) > bz) & (np.abs(b) < 2 * bz); nz = lb_unit(l[q], np.sign(b[q]) * (2 * bz[q] - np.abs(b[q])))
    keep = np.abs(b) >= bz; P = np.concatenate([(n * r[:, None])[keep], nz * r[q][:, None]]); W = np.concatenate([w[keep], w[q]])
    cell = L / N; g = cic(P, W, N, cell); ax = (np.arange(N) - N / 2) * cell; R = np.sqrt(ax[:, None, None] ** 2 + ax[None, :, None] ** 2 + ax[None, None, :] ** 2)
    # 径向归一（20 Mpc 壳层均值）：抹平选择函数误差造成的壳层偏差
    e = np.arange(0, RMAX + 20, 20.0); ib = np.digitize(R, e) - 1; prof = np.array([g[ib == i].mean() if (ib == i).any() else 0 for i in range(len(e))]); prof[:3] = prof[:4].mean(); prof[prof == 0] = prof[prof > 0][-1]
    delta = np.where(R < RMAX, g / np.interp(R, e + 10, prof) - 1, 0)
    k = 2 * np.pi * np.fft.fftfreq(N, cell); kz = 2 * np.pi * np.fft.rfftfreq(N, cell); K2 = k[:, None, None] ** 2 + k[None, :, None] ** 2 + kz[None, None, :] ** 2
    ds = np.fft.irfftn(np.fft.rfftn(delta) * np.exp(-K2 * SIG ** 2 / 2), s=(N,) * 3)
    # 散粒噪声 → 维纳式权重 S/(S+N)
    ng = np.maximum(schechter_ratio(KLIM - 5 * np.log10(np.maximum(R, 5) * (1 + redshift(R)) * 1e5)), 1e-4) * 0.035
    noise = 1 / (ng * (4 * np.pi * SIG ** 2) ** 1.5); ds = np.clip(ds, -1, 6) * 0.35 / (0.35 + noise); K2[0, 0, 0] = 1
    return ds, R, (k, kz, K2), cell


def velocity(ds, ks, rt, tw, R, ext=0.0):
    k, kz, K2 = ks; dk = np.fft.rfftn(ds * np.clip((rt - R) / tw, 0, 1))
    V = np.stack([np.fft.irfftn(1j * kk / K2 * dk, s=(N,) * 3) for kk in (k[:, None, None], k[None, :, None], kz[None, None, :])]) * H0 * BETA
    return (V + ext * VEXT[:, None, None, None]).astype('f4')


def name_at(p):
    A = dict(室女=(283.8, 74.5, 16.5), 半人马=(302.4, 21.6, 50), 长蛇=(269.6, 26.5, 54), 矩尺=(325.3, -7.3, 72), 英仙=(150.6, -13.3, 76), 沙普利=(312, 30.7, 205), 后发=(58, 88, 103), 天炉=(236.7, -53.6, 19.3), 狮子A1367=(234.8, 73, 98), 双鱼=(126.8, -30.3, 72), 武仙=(31.6, 44.5, 158), 孔雀=(332, -24, 62), 南极壁=(0, -60, 200))
    r = [(np.linalg.norm(p - lb_unit(l, b) * d), k) for k, (l, b, d) in A.items()]; return min(r)


def flow():
    ds, R, ks, cell = density(); V1 = velocity(ds, ks, RMAX, 40, R, 1.0); V0 = velocity(ds, ks, 135, 45, R)
    v0 = samp(V1, np.zeros(3), N, cell); s0 = np.linalg.norm(v0); u = v0 / s0
    print('本星系群处速度 %.0f km/s，方向 l=%.0f b=%.0f（观测：627 km/s，l=276 b=30）' % (s0, np.degrees(np.arctan2(-u[2], u[0])) % 360, np.degrees(np.arcsin(u[1]))))
    s = np.clip((R - 95) / 50, 0, 1); s = (s * s * (3 - 2 * s)).astype('f4'); V = V0 + s * (V1 - V0)
    end = lambda V, p: trace(V, p, N, cell, 1.2, 600, 6.0, 1.0)
    for nm, W in (('全场', V1), ('局域场', V0), ('混合', V)): e = end(W, np.zeros(3) + 1e-3)[0][-1]; q = e / np.linalg.norm(e); print('  银河系汇点', nm, 'r=%.0f l=%.0f b=%.0f' % (np.linalg.norm(e), np.degrees(np.arctan2(-q[2], q[0])) % 360, np.degrees(np.arcsin(q[1]))), name_at(e))
    rng = np.random.default_rng(3); n = 9500; p = rng.normal(size=(n, 3)); p /= np.linalg.norm(p, axis=1)[:, None]; p *= (rng.random(n) ** (1 / 2.5) * 185)[:, None]
    q = rng.normal(size=(8000, 3)); q /= np.linalg.norm(q, axis=1)[:, None]; q = q * (rng.random(8000) ** (1 / 3) * 88)[:, None] + np.array([29., -4., 27.]); nb0 = n; p = np.concatenate([p, q])   # 流域附近加密种子
    lines = [end(V, q) for q in p]; E = np.array([l[0][-1] for l in lines]); E0 = np.array([end(V0, q)[0][-1] for q in p])
    from scipy.cluster.hierarchy import fcluster, linkage
    lab = fcluster(linkage(E, 'single'), 6.0, 'distance'); c = np.bincount(lab)
    for i in np.argsort(-c)[:18]: m = E[lab == i].mean(0); print('  汇', c[i], np.round(m), 'r=%.0f' % np.linalg.norm(m), name_at(m))
    # 拉尼亚凯亚：局域场中最终汇入巨引源区（矩尺–半人马–长蛇）的点
    ga = np.array([lb_unit(325.3, -7.3) * 70, lb_unit(302.4, 21.6) * 52, lb_unit(312, 27) * 66, lb_unit(269.6, 26.5) * 56])
    dg = np.min(np.linalg.norm(E0[:, None] - ga[None], axis=2), axis=1); inside = dg < 20
    print('拉尼亚凯亚：','占比', inside[:nb0].mean(), '质心', p[inside].mean(0), '离散', p[inside].std(0), '银河系在内', np.min(np.linalg.norm(end(V0, np.zeros(3) + 1e-3)[0][-1] - ga, axis=1)) < 20)
    use = inside | (np.arange(len(p)) < nb0); idx = np.flatnonzero(use); pack([lines[i] for i in idx], inside[idx], c[lab][idx], rng)


def pack(lines, inside, basin, rng, target=3800):
    out = []
    for (P, S), a, b in zip(lines, inside, basin):
        ln = 1.2 * (len(P) - 1)
        if ln < 22 or b < 16: continue
        out.append((P, S, a, ln))
    out = [out[i] for i in rng.permutation(len(out))]; hi = [o for o in out if o[2]]; lo = [o for o in out if not o[2]]; k = min(len(hi), int(target * .40)); out = hi[:k] + lo[:target - k]; out = [out[i] for i in rng.permutation(len(out))]
    pos, meta, starts = [], [], []; t = 0
    for P, S, a, ln in out:
        m = max(6, min(72, int(ln / 3.0))); s = np.linspace(0, len(P) - 1, m); Q = np.stack([np.interp(s, np.arange(len(P)), P[:, k]) for k in range(3)], 1); q = np.interp(s, np.arange(len(P)), S)
        pos.append(Q); meta.append(np.stack([np.clip(q / 900, 0, 1) * 255, np.full(m, 255 if a else 0)], 1)); starts.append(m); t += m
    print('流线', len(out), '拉尼亚凯亚内', k, '顶点', t)
    write_bin('galaxies_flow.bin', dict(n=len(out), verts=t, R=320), ('pos', quant(np.concatenate(pos), 320).ravel()), ('cnt', np.array(starts, 'u1')), ('in', np.array([1 if o[2] else 0 for o in out], 'u1')), ('spd', np.round(np.concatenate(meta)[:, 0]).astype('u1')))


STEPS = {'flow': flow}
