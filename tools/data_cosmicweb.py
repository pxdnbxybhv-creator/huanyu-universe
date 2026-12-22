#!/usr/bin/env python3
"""把 sim_nbody.py 的快照打包成 js/layers/cosmicweb.js 用的小文件。

用法：python tools/data_cosmicweb.py <模拟输出目录> [near vol evo meta]
点云文件每点 6 字节（3×uint16 小端）：每个分量低 13 位为坐标，高 3 位拼成 9 位密度码 d = hx<<6|hy<<3|hz，
d/511 = log10(ρ/ρ̄ / 0.1) / 4（即 0.1 … 1000 倍平均密度）。点已随机打乱，可直接截断。
"""
import sys, os, json, numpy as np
from numba import njit
from scipy import ndimage as ndi
from PIL import Image
D = sys.argv[1]; what = sys.argv[2:] or ['near', 'vol', 'evo', 'meta']
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'); OUT = f'{ROOT}/data'
LA, LB, LC = 600., 2400., 320.
H0, OM, OL, OR = 67.66, .3111, .6889, 9.1e-5; CK = 299792.458

@njit(fastmath=True, cache=True)
def cic(x, n):
    rho = np.zeros((n, n, n), np.float32); s = np.float32(n / 65536)
    for i in range(x.shape[0]):
        a, b, c = x[i, 0] * s, x[i, 1] * s, x[i, 2] * s; i0, j0, k0 = int(a), int(b), int(c); u, v, w = a - i0, b - j0, c - k0
        i1, j1, k1 = (i0 + 1) % n, (j0 + 1) % n, (k0 + 1) % n
        rho[i0, j0, k0] += (1-u)*(1-v)*(1-w); rho[i0, j0, k1] += (1-u)*(1-v)*w; rho[i0, j1, k0] += (1-u)*v*(1-w); rho[i0, j1, k1] += (1-u)*v*w
        rho[i1, j0, k0] += u*(1-v)*(1-w); rho[i1, j0, k1] += u*(1-v)*w; rho[i1, j1, k0] += u*v*(1-w); rho[i1, j1, k1] += u*v*w
    return rho

@njit(fastmath=True, cache=True)
def sample(rho, x, n):
    out = np.empty(x.shape[0], np.float32); s = np.float32(n / 65536)
    for i in range(x.shape[0]):
        a, b, c = x[i, 0] * s, x[i, 1] * s, x[i, 2] * s; i0, j0, k0 = int(a), int(b), int(c); u, v, w = a - i0, b - j0, c - k0; t = 0.
        for d in range(8):
            p, q, r = d & 1, d >> 1 & 1, d >> 2
            t += (u if p else 1-u) * (v if q else 1-v) * (w if r else 1-w) * rho[(i0+p) % n, (j0+q) % n, (k0+r) % n]
        out[i] = t
    return out

def dens(x, n, sm):
    """CIC 密度场（均值=1），高斯平滑 sm 个网格"""
    r = cic(x, n); r *= n**3 / len(x); return ndi.gaussian_filter(r, sm, mode='wrap') if sm else r
code = lambda rho: np.clip(np.log10(np.maximum(rho, .1) / .1) / 4 * 511, 0, 511).round().astype(np.uint16)
def pack(u, d, name):
    """u: 0..1 坐标"""
    q = np.minimum(np.floor(u * 8192), 8191).astype(np.uint16); o = np.empty((len(u), 3), '<u2')
    for c, sh in enumerate((6, 3, 0)): o[:, c] = q[:, c] | ((d >> sh & 7) << 13)
    o.tofile(f'{OUT}/{name}'); print(name, len(u), '点', os.path.getsize(f'{OUT}/{name}') / 1e6, 'MB')
rng = np.random.default_rng(7)
def pick(w, n):
    """按权重不放回抽 n 个（泊松近似），返回已打乱的下标"""
    p = w * (n / w.sum())
    for _ in range(6): c = np.minimum(p, 1); p *= n / c.sum()
    i = np.flatnonzero(rng.random(len(p)) < p); rng.shuffle(i); return i[:n]
load = lambda n, z: np.load(f'{D}/{n}_z{z}.npy')
bias = lambda r, a, hi: np.minimum(np.maximum(r, .05), hi)**a       # 抽样权重：偏向纤维，限制晕核独占

if 'near' in what:
    x = load('A', '0.00'); r = dens(x, 256, .6); d = sample(r, x, 256)
    i = pick(bias(d, .9, 12) / np.maximum(d / 15, 1)**.95, 1000000); pack(x[i] / 65536, code(d[i]), 'web_near.bin')
if 'vol' in what:
    # 三维密度场（对数编码）→ 灰度切片图集；网页端还原为 3D 纹理，中景/远景点云也由它抽样
    for n, sm, lo, dec, q in (('A', .55, .45, 2.6, 62), ('B', .6, .6, 1.9, 62)):
        N = 256; r = dens(load(n, '0.00'), N, sm); v = np.clip(np.log10(np.maximum(r, lo) / lo) / dec, 0, 1)
        print(n, 'ρ 分位', np.percentile(r, [1, 10, 50, 90, 99, 99.9])); lv = np.round(v * 255) / 255; sig = []
        for _ in range(6): sig.append(float(lv.std())); m = len(lv) // 2; lv = lv.reshape(m, 2, m, 2, m, 2).mean((1, 3, 5))
        print('  编码均值', v.mean(), '各 mip 级 σ', np.round(sig, 4))
        for part in range(2):
            im = np.zeros((8 * N, 16 * N), np.uint8)
            for k in range(128): im[k // 16 * N:(k // 16 + 1) * N, k % 16 * N:(k % 16 + 1) * N] = (v[k + part * 128] * 255).round()   # 每片 [行=y, 列=z]，片号=x
            f = f'{ROOT}/textures/web_vol_{n.lower()}{part}.webp'; Image.fromarray(im, 'L').save(f, quality=q, method=5); e = np.asarray(Image.open(f).convert('L'), np.float32) - im
            print(f, os.path.getsize(f) / 1e6, 'MB  编码误差 rms', e.std(), '偏差', e.mean())
@njit(cache=True)
def subset(m, st, seed):
    """与 cosmicweb.js 相同的 mulberry32：先 Fisher–Yates 打乱 m³ 个晶胞，再在每个 st³ 晶胞里随机取一个粒子（避免早期出现晶格纹）"""
    M = np.uint64(0xffffffff); a = np.uint64(seed); n = m**3; out = np.arange(n); q = np.empty((n, 3), np.int64)
    def step(a):
        a = (a + np.uint64(0x6d2b79f5)) & M; t = ((a ^ (a >> np.uint64(15))) * (np.uint64(1) | a)) & M
        t = ((t + (((t ^ (t >> np.uint64(7))) * (np.uint64(61) | t)) & M)) & M) ^ t
        return a, float(t ^ (t >> np.uint64(14))) / 4294967296.0
    for i in range(n - 1, 0, -1):
        a, r = step(a); k = int(r * (i + 1)); t = out[i]; out[i] = out[k]; out[k] = t
    for i in range(n):
        a, r = step(a); o = int(r * st**3); c = out[i]
        q[i, 0] = c // (m * m) * st + o // (st * st); q[i, 1] = c // m % m * st + o // st % st; q[i, 2] = c % m * st + o % st
    return q
if 'evo' in what:
    import glob
    Dg = json.load(open(f'{D}/C_pk.json')); n, Dg = Dg['np'], Dg['snaps']; st = 3; m = n // st; zs = sorted(Dg, key=float, reverse=True); SEED = 4242
    q = subset(m, st, SEED); I = q[:, 0] * n * n + q[:, 1] * n + q[:, 2]; assert len(np.unique(I)) == m**3; ql = q / n; disp, dn = [], []
    for z in zs:
        x = load('C', z); r = dens(x, 256, .6); dn.append(sample(r, x[I], 256)); u = x[I] / 65536. - ql; u -= np.round(u)
        if disp: u -= np.round(u - disp[-1] * Dg[z]['D'] / prev)
        disp.append(u); prev = Dg[z]['D']; print(z, 'rms 位移 Mpc', u.std() * LC, '最大', np.abs(u).max() * LC)
    for f in glob.glob(f'{OUT}/web_evo*'): os.remove(f)
    base = disp[-1]; S0 = np.abs(base).max() * 1.0001; b = np.round(base / S0 * 32767).astype('<i2'); base = b / 32767 * S0
    meta = dict(L=LC, m=m, st=st, seed=SEED, scale=float(S0), z=[], D=[], rs=[], files=[]); b.tofile(f'{OUT}/web_evo_base.bin')
    for k, z in enumerate(zs):                                                                 # 位移 = D(z)·ψ(z=0) + 残差(Int8)；第 4 字节为局域密度
        f = f'web_evo_{k:02d}.bin'; Dz = Dg[z]['D']; res = disp[k] - base * Dz; rs = max(np.percentile(np.abs(res), 99.97), 1e-6)
        o = np.empty((len(res), 4), np.uint8); o[:, :3] = np.clip(np.round(res / rs * 127), -127, 127).astype(np.int8).view(np.uint8); o[:, 3] = np.clip(np.log10(np.maximum(dn[k], .1) / .1) / 4 * 255, 0, 255).round()
        o.tofile(f'{OUT}/{f}'); meta['z'].append(float(z)); meta['D'].append(float(Dz)); meta['rs'].append(float(rs)); meta['files'].append(f); print(f, '残差幅度 Mpc', rs * LC, '步长', rs * LC / 127)
    json.dump(meta, open(f'{OUT}/web_evo.json', 'w')); print('演化数据合计', sum(os.path.getsize(f) for f in glob.glob(f'{OUT}/web_evo*')) / 1e6, 'MB')
if 'meta' in what:
    # 在盒 A 里找几个典型结构（节点/纤维/空洞/超团复合体），换算成以太阳为原点的世界坐标（Mpc）
    cx, sx, cy, sy, cz, sz = [f(t) for t in (.61, 1.13, .37) for f in (np.cos, np.sin)]
    R = np.array([[1, 0, 0], [0, cx, -sx], [0, sx, cx]]) @ np.array([[cy, 0, sy], [0, 1, 0], [-sy, 0, cy]]) @ np.array([[cz, -sz, 0], [sz, cz, 0], [0, 0, 1]])
    sun = np.array([.437, .312, .655]); N = 200; h = LA / N; r = dens(load('A', '0.00'), N, 0); out = {}
    g = (np.indices((N,) * 3).reshape(3, -1).T + .5) / N; rel = (g - sun + .5) % 1 - .5
    rel = rel * LA; dist = np.linalg.norm(rel, axis=1); ok = ((dist > 300) & (dist < 390) & (np.abs(rel) < 298).all(1)).reshape((N,) * 3)
    def put(k, i, **e): p = R @ rel[i]; out[k] = dict(pos=[round(float(c), 1) for c in p], dist=round(float(dist[i])), **e); print(k, out[k])
    s3 = ndi.gaussian_filter(r, 2.5 / h, mode='wrap'); i = int(np.argmax(np.where(ok, s3, 0))); near = np.linalg.norm((g - g[i] + .5) % 1 - .5, axis=1).reshape(r.shape) * LA
    M = float(r[near < 6].sum() * h**3 * 39.7e9 * 1e0); put('node', i, rho=float(s3.flat[i]), mass=M)                 # ρ̄_m = 3.97e10 M☉/Mpc³
    s15 = ndi.gaussian_filter(r, 14 / h, mode='wrap'); i = int(np.argmin(np.where(ok, s15, 9))); put('void', i, rho=float(s15.flat[i]))
    l = ndi.gaussian_filter(np.log(np.maximum(r, .02)), 4 / h, mode='wrap'); H = np.empty(l.shape + (3, 3), np.float32); G = np.gradient(l)
    for a in range(3):
        q = np.gradient(G[a])
        for b in range(3): H[..., a, b] = q[b]
    ev = np.linalg.eigvalsh(H); s4 = ndi.gaussian_filter(r, 4 / h, mode='wrap'); sc = np.where(ok & (s4 > 3) & (s4 < 9), -ev[..., 1] - 2.5 * np.abs(ev[..., 2]), -9)
    i = int(np.argmax(sc)); put('filament', i, rho=float(s4.flat[i]))
    json.dump(out, open(f'{D}/meta.json', 'w'), indent=1)
