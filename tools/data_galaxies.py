#!/usr/bin/env python3
"""真实星系巡天数据处理（2MRS / SDSS / 类星体 / 引力流线 / 本星系群 / 星系精灵图集）。

用法：python tools/data_galaxies.py [fetch|2mrs|sdss|flow|local|sprites|all]
原始下载目录由环境变量 GALAXIES_RAW 指定（不入库）。来源与许可见 docs/SOURCES.galaxies.md。
"""
import csv, json, os, subprocess, sys, time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import numpy as np

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / 'data'
RAW = Path(os.environ.get('GALAXIES_RAW', '/tmp/claude-0/s/469296057029/scratchpad/galaxies/raw'))
C = 299792.458
H0, OM, OL, OR = 67.66, 0.3111, 0.6889, 9.1e-5          # 与 js/core/frames.js 一致（Planck 2018）
D2R = np.pi / 180

# ---------------------------------------------------------------- 坐标与宇宙学
G = np.array([[-0.0548755604162154, -0.8734370902348850, -0.4838350155487132],
              [0.4941094278755837, -0.4448296299600112, 0.7469822444972189],
              [-0.8676661490190047, -0.1980763734312015, 0.4559837761750669]])


def eq_to_world(v):
    g = np.asarray(v) @ G.T
    return np.stack([g[..., 0], g[..., 2], -g[..., 1]], -1)


def unit(ra, dec):
    ra, dec = np.asarray(ra, float) * D2R, np.asarray(dec, float) * D2R
    return eq_to_world(np.stack([np.cos(dec) * np.cos(ra), np.cos(dec) * np.sin(ra), np.sin(dec)], -1))


def lb_unit(l, b):
    l, b = np.asarray(l, float) * D2R, np.asarray(b, float) * D2R
    return np.stack([np.cos(b) * np.cos(l), np.sin(b), -np.cos(b) * np.sin(l)], -1)


_z = np.expm1(np.linspace(0, np.log(1 + 20), 20001))
_f = 1 / np.sqrt(OR * (1 + _z) ** 4 + OM * (1 + _z) ** 3 + OL)
_d = np.concatenate([[0], np.cumsum((_f[1:] + _f[:-1]) / 2 * np.diff(_z))]) * C / H0


def comoving(z):
    z = np.asarray(z, float)
    return np.where(z >= 0, np.interp(z, _z, _d), z * C / H0)


def redshift(d):
    return np.interp(d, _d, _z)


V_CMB = 369.82 * lb_unit(264.021, 48.253)                 # 太阳相对 CMB（Planck 2018）
V_LG = 299.0 * lb_unit(98.4, -5.9)                        # 太阳相对本星系群（Tully et al. 2008）


def cosmological_z(z_hel, n):
    """日心红移 → 宇宙学红移的估计：近处用本星系群系，cz>6000 km/s 用 CMB 系，中间平滑过渡。"""
    cz = z_hel * C
    w = np.clip((cz - 3000) / 3000, 0, 1); w = w * w * (3 - 2 * w)
    v = (1 - w)[..., None] * V_LG + w[..., None] * V_CMB
    return (1 + z_hel) * (1 + (n @ np.eye(3) * v).sum(-1) / C) - 1


# ---------------------------------------------------------------- 量化：带符号平方根压扩（近处精度高）
def quant(p, R):
    q = np.sign(p) * np.sqrt(np.clip(np.abs(p) / R, 0, 1)) * 32767
    return np.round(q).astype('<i2')


def write_bin(name, header, *arrays):
    """自描述容器：uint32 JSON 长度 + JSON（含每列 dtype/偏移）+ 4 字节对齐的各列。"""
    cols, blobs, off = {}, [], 0
    for key, a in arrays:
        b = a.tobytes(); cols[key] = [a.dtype.str.strip('<|'), off, int(a.size)]
        b += b'\0' * (-len(b) % 4); blobs.append(b); off += len(b)
    head = json.dumps({**header, 'cols': cols}, separators=(',', ':'), ensure_ascii=False).encode()
    head += b' ' * (-len(head) % 4)
    with open(DATA / name, 'wb') as f:
        f.write(np.uint32(len(head)).tobytes()); f.write(head); f.write(b''.join(blobs))
    print(f'{name}: {(DATA / name).stat().st_size / 1e6:.2f} MB', {k: header[k] for k in header if not isinstance(header[k], (list, dict))})


# ---------------------------------------------------------------- 下载
def curl(url, out, params=None, post=False, tries=4, ok=lambda b: True):
    out = Path(out)
    if out.exists() and out.stat().st_size and ok(out.read_bytes()[:400]):
        return True
    for k in range(tries):
        cmd = ['curl', '-sSL', '-m', '600', url, '-o', f'{out}.tmp']
        if params:
            cmd += [] if post else ['-G']
            for a, b in params.items(): cmd += ['--data-urlencode', f'{a}={b}']
        subprocess.run(cmd)
        t = Path(f'{out}.tmp')
        if t.exists() and ok(t.read_bytes()[:400]): t.rename(out); return True
        time.sleep(4 * (k + 1))
    print('下载失败', out); return False


def sdss_jobs():
    for p in range(266, 3001, 40): yield 'leg', p, p + 39, 'GALAXY', ''
    for p in range(3520, 12601, 100): yield 'boss', p, p + 99, 'GALAXY', 'and fiberID%4=0'
    for p in range(266, 3001, 200): yield 'qso', p, p + 199, 'QSO', ''
    for p in range(3520, 12601, 200): yield 'qso', p, p + 199, 'QSO', 'and fiberID%3=0'


def fetch():
    (RAW / 'sdss').mkdir(parents=True, exist_ok=True)
    cols = 'name,ra,dec,ks_mag_0_tot,hmag_0_tot,jmag_0_tot,log_tot_semimajor_axis,axis_ratio,morph_type,radial_velocity,alt_name'
    curl('https://heasarc.gsfc.nasa.gov/xamin/vo/tap/sync', RAW / '2mrs.xml', post=True, params=dict(
        REQUEST='doQuery', LANG='ADQL', FORMAT='votable', MAXREC=100000, QUERY=f'SELECT {cols} FROM twomassrsc'))
    curl('https://ned.ipac.caltech.edu/Archive/Distances/NED30.5.1-D-17.1.2-20200415.csv', RAW / 'nedd.csv')
    curl('https://raw.githubusercontent.com/apace7/local_volume_database/main/data/dwarf_all.csv', RAW / 'lvdb_dwarf_all.csv')
    curl('https://raw.githubusercontent.com/mattiaverga/OpenNGC/master/database_files/NGC.csv', RAW / 'openngc.csv')

    def one(j):
        n, a, b, cl, ex = j
        q = ('select ra,dec,z,round(spectroFlux_g,2) fg,round(spectroFlux_r,2) fr,round(spectroFlux_i,2) fi,legacy_target1 t '
             f"from SpecObj where class='{cl}' and zWarning=0 and plate between {a} and {b} {ex}")
        r = curl('https://skyserver.sdss.org/dr18/SkyServerWS/SearchTools/SqlSearch', RAW / 'sdss' / f'{n}_{a}.csv',
                 dict(cmd=q, format='csv'), ok=lambda s: s.startswith(b'#Table1'))
        time.sleep(0.5); return r
    with ThreadPoolExecutor(3) as ex: print('SDSS 分块', sum(ex.map(one, sdss_jobs())))


# ---------------------------------------------------------------- 朋友的朋友分组 + “上帝之指”压缩
def fof_groups(n, r, bperp, blos, shell=16.0):
    """各向异性 FoF：横向连接长度 bperp(r)（数组），视向 blos（Mpc）。按径向分壳做 4 维近邻搜索。"""
    from scipy.spatial import cKDTree
    from scipy.sparse import coo_matrix
    from scipy.sparse.csgraph import connected_components
    I, J = [], []
    for a in np.arange(0, r.max(), shell):
        m = np.flatnonzero((r >= a) & (r < a + shell + blos))
        if len(m) < 2: continue
        bp = np.median(bperp[m]); rc = np.median(r[m])
        t = cKDTree(np.c_[n[m] * rc / bp, r[m] / blos])
        p = t.query_pairs(1.0, output_type='ndarray'); I.append(m[p[:, 0]]); J.append(m[p[:, 1]])
    i, j = np.concatenate(I), np.concatenate(J)
    return connected_components(coo_matrix((np.ones(len(i), bool), (i, j)), shape=(len(n),) * 2), directed=False)[1]


def compress_fog(n, r, lab, nmin=4, floor=0.12, slack=1.25):
    """把团成员的视向弥散压缩到与横向弥散相当（温和：允许 slack 倍，且不低于 floor）。"""
    r = r.copy(); order = np.argsort(lab, kind='stable'); L = lab[order]
    cut = np.flatnonzero(np.diff(L)) + 1; done = 0
    for g in np.split(order, cut):
        if len(g) < nmin: continue
        c = n[g].mean(0); c /= np.linalg.norm(c); rc = np.median(r[g])
        perp = np.linalg.norm(n[g] - c * (n[g] @ c)[:, None], axis=1) * rc
        sp, sl = np.sqrt(np.mean(perp ** 2) / 2), np.std(r[g])
        if sl > slack * sp: r[g] = rc + (r[g] - rc) * max(floor, slack * sp / sl); done += len(g)
    return r, done


# ---------------------------------------------------------------- 2MRS
KSTAR, ALPHA, KLIM = -24.1, -1.02, 11.75                   # K 波段 Schechter（H0≈68）


def schechter_ratio(Mlim, Mfaint=-20.0):
    """N(<Mlim)/N(<Mfaint)，数量选择函数。"""
    M = np.linspace(-28, Mfaint, 3000); x = 10 ** (-0.4 * (M - KSTAR)); p = x ** (ALPHA + 1) * np.exp(-x)
    cum = np.concatenate([[0], np.cumsum((p[1:] + p[:-1]) / 2 * np.diff(M))])
    return np.interp(np.minimum(Mlim, Mfaint), M, cum) / cum[-1]


GOOD = ('Cepheids', 'TRGB', 'SBF', 'SNIa', 'Maser', 'Horizontal Branch', 'RR Lyrae', 'GCLF', 'PNLF')


def ned_distances():
    out = {}
    with open(RAW / 'nedd.csv', encoding='latin-1') as f:
        for row in csv.reader(f):
            if len(row) < 13 or row[0] or not row[1].isdigit(): continue
            try: d = float(row[6])
            except ValueError: continue
            if d <= 0 or d > 60: continue
            yr = float(row[12] or 0)
            tier = 0 if row[7] in GOOD[:5] else 1 if row[7].startswith(GOOD) else 2 if 'Tully' in row[7] else 9
            if tier < 9: out.setdefault(' '.join(row[3].split()), []).append((tier, d, yr))
    res = {}
    for k, v in out.items():
        t = min(x[0] for x in v); s = [x[1] for x in v if x[0] == t and (x[2] >= 18 or t == 2)] or [x[1] for x in v if x[0] == t]
        res[k] = (float(np.median(s)), t)
    return res


def openngc():
    with open(next(p for p in (RAW / 'openngc.csv', RAW.parent.parent / 'probe/a_openngc.csv') if p.exists())) as f:
        R = [r for r in csv.DictReader(f, delimiter=';') if r['Type'] in ('G', 'GPair', 'GTrpl', 'GGroup') and r['RA']]
    hms = lambda s, k: (-1 if s[0] == '-' else 1) * sum(abs(float(x)) / 60 ** i for i, x in enumerate(s.split(':'))) * k
    for r in R: r['ra'], r['dec'] = hms(r['RA'], 15), hms(r['Dec'], 1)
    return R


def parse_type(s):
    """ZCAT 形态码 → (T, bar)。未知返回 (nan, '')。"""
    s = s.strip().split('_')[0]; num = ''.join(c for c in s if c in '-0123456789'); bar = next((c for c in s if c in 'ABX'), '')
    try: t = int(num)
    except ValueError: return np.nan, bar
    return (np.nan if t in (15, 16, 19, 98, 99) else 4.0 if t == 20 else float(t)), bar


def name_code(alt, name):
    """NGC/IC/UGC/M/ESO/PGC 名字压成 uint32：高 4 位为星表，低 28 位为编号；0 = 按坐标命名。"""
    a = alt.replace('_', ' ').split()
    if not a: return 0
    cat = {'NGC': 1, 'IC': 2, 'UGC': 3, 'MESSIER': 4, 'UGCA': 5}.get(a[0])
    if cat and len(a) > 1:
        num = ''.join(ch for ch in a[1] if ch.isdigit())
        if num: return (cat << 28) | int(num)
    if a[0] == 'ESO' and len(a) > 1:                         # ESO 001-_G_006
        d = ''.join(ch if ch.isdigit() else ' ' for ch in alt[3:]).split()
        if len(d) >= 2: return (6 << 28) | (int(d[0]) * 1000 + int(d[1]))
    return 0


def load_2mrs():
    from astropy.io.votable import parse_single_table
    from scipy.spatial import cKDTree
    t = parse_single_table(RAW / '2mrs.xml').to_table()
    v = np.ma.filled(t['radial_velocity'].astype(float), np.nan); t = t[np.isfinite(v)]; v = v[np.isfinite(v)]
    S = {k: np.array(np.ma.filled(t[k].astype(float), np.nan)) for k in ('ra', 'dec', 'ks_mag_0_tot', 'jmag_0_tot', 'log_tot_semimajor_axis', 'axis_ratio')}
    n = unit(S['ra'], S['dec']); alt = [str(x) for x in t['alt_name']]; name = [str(x) for x in t['name']]
    T, bar = map(np.array, zip(*[parse_type(str(x)) for x in t['morph_type']]))
    # OpenNGC 交叉（补 NGC/IC 编号）
    O = openngc(); tr = cKDTree(unit([o['ra'] for o in O], [o['dec'] for o in O])); dd, ii = tr.query(n)
    codes = np.zeros(len(n), 'u4')
    for i in range(len(n)):
        codes[i] = name_code(alt[i], name[i])
        if (codes[i] >> 28) not in (1, 2, 4) and dd[i] < 40 / 206265:
            o = O[ii[i]]['Name']; num = int(''.join(c for c in o if c.isdigit())[:4]); codes[i] = ((1 if o.startswith('N') else 2) << 28) | num
    # 已知距离
    ned = ned_distances(); known = np.full(len(n), np.nan); tier = np.full(len(n), 9)
    onames = {}
    for o in O: onames[o['Name']] = o
    for i in range(len(n)):
        keys = [' '.join(alt[i].replace('_', ' ').split())]
        c, num = codes[i] >> 28, codes[i] & 0xFFFFFFF
        if c in (1, 2): keys.append(f"{'NGC' if c == 1 else 'IC'} {num:04d}"); o = onames.get(f"{'NGC' if c == 1 else 'IC'}{num:04d}"); keys += [f"MESSIER {int(o['M']):03d}"] if o and o['M'] else []
        if c == 3: keys.append(f'UGC {num:05d}')
        for k in keys:
            if k in ned: known[i], tier[i] = ned[k]; break
    z = cosmological_z(v / C, n); d = comoving(np.maximum(z, 0))
    use = np.isfinite(known) & (known < 45) & (v < 4000) & ((tier < 2) | (known < 12)) & (np.abs(known - d) < np.maximum(8, 0.6 * d))
    return dict(n=n, v=v, z=z, d=d, known=np.where(use, known, np.nan), T=T, bar=bar, codes=codes, alt=alt, name=name, **S)


def twomrs():
    g = load_2mrs(); n, d = g['n'], g['d'].copy(); K = g['ks_mag_0_tot']
    print('2MRS', len(n), '已知距离', np.isfinite(g['known']).sum())
    d = np.maximum(d, 0.7); Mlim = KLIM - 5 * np.log10(d * (1 + redshift(d)) * 1e5)
    phi = np.maximum(schechter_ratio(Mlim), 1e-3); ref = schechter_ratio(np.array([KLIM - 5 * np.log10(1000 / 68 * 1e5)]))[0]
    s = np.minimum((phi / ref) ** (-1 / 3), 4.2); bp = 0.72 * s; bp = np.maximum(bp, 0.35)
    lab = fof_groups(n, d, bp, 5.2)
    # 群距离：有 ≥2 个可靠距离的群整体平移到已知距离
    kn = g['known']; cnt = np.bincount(lab); moved = 0
    r, done = compress_fog(n, d, lab)
    for L in np.flatnonzero(cnt >= 2):
        m = np.flatnonzero(lab == L); k = m[np.isfinite(kn[m])]
        if len(k) >= 2 and np.median(d[m]) < 45:
            r0 = np.median(kn[k]); c = np.median(r[m]); r[m] = np.maximum(r0 + (r[m] - c) * min(1, r0 / max(c, 1)), 0.3); moved += len(m)
    solo = np.isfinite(kn) & ((cnt[lab] < 2) | (kn < 9)); r[solo] = kn[solo]
    big = np.argsort(-cnt)[:14]
    print('FoG 压缩成员', done, '群平移', moved, '最大群', [(int(cnt[b]), round(float(np.median(r[lab == b])), 1), [g['alt'][i] for i in np.flatnonzero(lab == b)[np.argsort(K[lab == b])][:1]]) for b in big])
    ok = (r < 520) & (r > 0.3); idx = np.flatnonzero(ok)
    np.savez(RAW / '2mrs_pos.npz', n=n[idx], r=r[idx], K=K[idx], codes=g['codes'][idx], lab=lab[idx], ra=g['ra'][idx], dec=g['dec'][idx], v=g['v'][idx], z=g['z'][idx], T=g['T'][idx], bar=g['bar'][idx], alt=np.array(g['alt'])[idx])
    rng = np.random.default_rng(7); P = (n * r[:, None])[idx]; r = r[idx]; K = K[idx]; T = g['T'][idx].copy(); bar = g['bar'][idx]
    MK = K - 5 * np.log10(r * (1 + redshift(r)) * 1e5)
    R = np.radians(10 ** g['log_tot_semimajor_axis'][idx] / 3600) * r * 1e3      # kpc
    R = np.where(np.isfinite(R) & (R > 0.3), R, 14 * 10 ** (-0.14 * (MK + 24)))
    R = np.clip(R, 0.6, 140); ba = np.nan_to_num(g['axis_ratio'][idx], nan=0.7)
    # 局部密度（选择函数加权的近邻数）→ 亮度权重与未分类星系的形态推定
    dens = local_density(P, r, lambda x: np.maximum(schechter_ratio(KLIM - 5 * np.log10(np.maximum(x, 1) * (1 + redshift(x)) * 1e5)), 2e-3))
    unk = ~np.isfinite(T); pe = np.clip(0.30 + 0.16 * dens + 0.10 * (-24.2 - MK), 0.08, 0.92) * np.clip((ba - 0.28) / 0.3, 0, 1)
    u = rng.random(len(T)); T[unk] = np.where(u[unk] < pe[unk], np.where(rng.random(unk.sum()) < .5, -5, -2), rng.integers(0, 6, unk.sum()))
    cell = sprite_cell(T, bar, rng)
    order = np.argsort(rng.random(len(r)) * np.clip(0.4 + 0.6 * r / 60, 0.4, 1)); order = np.r_[order]          # 随机，近处略优先
    near = r[order] < 14; order = np.r_[order[near], order[~near]]
    write_bin('galaxies_2mrs.bin', dict(n=len(r), R=520, hist=np.histogram(np.log2(r), 24, (4, 14))[0].tolist()),
              ('pos', quant(P[order], 520).ravel()), ('code', g['codes'][idx][order].astype('<u4')),
              ('cell', cell[order].astype('u1')), ('size', np.round(np.clip(np.log(R[order] / 0.5) / np.log(300), 0, 1) * 255).astype('u1')),
              ('lum', np.round(np.clip((-MK[order] - 16) / 12, 0, 1) * 255).astype('u1')), ('ba', np.round(np.clip(ba[order], 0, 1) * 255).astype('u1')),
              ('type', np.round((np.clip(T[order], -6, 11) + 6) * 14).astype('u1')), ('dens', np.round(np.clip((dens[order] + 1.5) / 4.5, 0, 1) * 255).astype('u1')))


def sprite_cell(T, bar, rng):
    """形态 → 图集格子（见 sprites()）。"""
    c = np.zeros(len(T), int); b = np.isin(bar, ['B', 'X']); u = rng.integers(0, 1 << 30, len(T))
    for lo, hi, plain, barred in ((-9, -3.5, [0], [0]), (-3.5, -0.5, [1], [1]), (-0.5, 1.5, [2], [3]), (1.5, 3.5, [4, 6], [5]), (3.5, 5.5, [7, 8, 10], [9]), (5.5, 7.5, [11, 10], [9, 11]), (7.5, 9.5, [12], [12]), (9.5, 99, [13, 14], [13])):
        m = (T > lo) & (T <= hi) if lo > -9 else T <= hi
        for sel, opts in ((m & ~b, plain), (m & b, barred)): c[sel] = np.array(opts)[u[sel] % len(opts)]
    c[(u % 211 == 0) & (T > 0)] = 15
    return c


def local_density(P, r, phi, k=6):
    """第 k 近邻密度相对同距离平均密度的对数（10 为底）。"""
    from scipy.spatial import cKDTree
    q = cKDTree(P).query(P, k + 1, workers=-1)[0][:, -1]; rho = k / (4.19 * np.maximum(q, 0.15) ** 3)
    lr = np.log(np.maximum(r, 3)); b = np.linspace(lr.min(), lr.max() + 1e-6, 40); i = np.digitize(lr, b) - 1
    med = np.array([np.median(rho[i == j]) if (i == j).sum() > 20 else np.nan for j in range(40)]); g = np.isfinite(med)
    return np.log10(rho / np.exp(np.interp(lr, (b[:40])[g], np.log(med[g]))))


# ---------------------------------------------------------------- SDSS
def read_sdss(prefix):
    A = []
    for p in sorted((RAW / 'sdss').glob(f'{prefix}_*.csv')):
        with open(p) as f: lines = f.read().split('\n')[2:]
        a = np.array([l.split(',') for l in lines if l.count(',') == 6], dtype=float)
        if len(a): A.append(a)
    return np.concatenate(A)


def sdss():
    rng = np.random.default_rng(11); L = read_sdss('leg'); B = read_sdss('boss'); Q = read_sdss('qso'); print('SDSS 原始', len(L), len(B), len(Q))
    tgt = L[:, 6].astype('i8'); main = (tgt & (64 | 128 | 256)) != 0
    A = L[main & (L[:, 2] > 0.004) & (L[:, 2] < 0.28)]; lrg = L[~main & (L[:, 2] > 0.16) & (L[:, 2] < 0.55)]
    B = B[(B[:, 2] > 0.05) & (B[:, 2] < 1.0)]
    n = unit(A[:, 0], A[:, 1]); z = cosmological_z(A[:, 2], n); r = comoving(np.maximum(z, 1e-4))
    # 平均数密度 → FoF 连接长度
    h, e = np.histogram(r, 60, (0, 1150)); area = 7900 / 41253 * 4 * np.pi; nb = np.interp(r, (e[1:] + e[:-1]) / 2, h / (area / 3 * (e[1:] ** 3 - e[:-1] ** 3)))
    bp = np.clip(0.16 * np.maximum(nb, 1e-6) ** (-1 / 3), 0.35, 1.7); lab = fof_groups(n, r, bp, 6.0, 24.0); r2, done = compress_fog(n, r, lab, floor=0.1, slack=1.2)
    print('主样本', len(r), 'FoG 压缩', done, '最大群', np.sort(np.bincount(lab))[-5:])
    dens = local_density(n * r2[:, None], r2, None, 8)
    pick = lambda m, k: rng.permutation(m)[:k]
    # 主样本全取；亮红星系 + BOSS/eBOSS（下载时已按光纤号 1/4 抽样）
    F = np.concatenate([lrg, B]); nF = unit(F[:, 0], F[:, 1]); rF = comoving(cosmological_z(F[:, 2], nF))
    gr = lambda X: np.nan_to_num(2.5 * np.log10(np.maximum(X[:, 4], .05) / np.maximum(X[:, 3], .05)), nan=.8)
    red = np.clip((gr(A) - (0.44 + 2.2 * A[:, 2])) / 0.40, 0, 1)                         # 0=蓝云 1=红序
    dF = local_density(nF * rF[:, None], rF, None, 6); redF = np.clip(0.93 + 0.10 * rng.standard_normal(len(F)), 0, 1)
    pack_points('galaxies_sdss.bin', n * r2[:, None], 1200, red, dens, rng)
    pack_points('galaxies_boss.bin', nF * rF[:, None], 3600, redF, dF, rng)
    Q = Q[(Q[:, 2] > 0.1) & (Q[:, 2] < 7.2)]; q = pick(len(Q), 250000); Q = Q[q]; nq = unit(Q[:, 0], Q[:, 1]); rq = comoving(Q[:, 2])
    print('类星体', len(Q), 'z 分位', np.percentile(Q[:, 2], [5, 50, 95, 99.9]))
    write_bin('galaxies_qso.bin', dict(n=len(Q), R=9200, hist=np.histogram(np.log2(rq), 24, (4, 14))[0].tolist()), ('pos', quant(nq * rq[:, None], 9200).ravel()), ('lum', np.round(np.clip(np.log10(np.maximum(Q[:, 4], .3) / .3) / 2.5, 0, 1) * 255).astype('u1')))


def pack_points(name, P, R, red, de, rng):
    ok = np.linalg.norm(P, axis=1) < R; P, red, de = P[ok], red[ok], de[ok]; o = rng.permutation(len(P)); r = np.linalg.norm(P, axis=1)
    hist = np.histogram(np.log2(r), 24, (4, 14))[0]                                     # 径向分布，供前端按列密度做曝光控制
    write_bin(name, dict(n=len(P), R=R, hist=hist.tolist()), ('pos', quant(P[o], R).ravel()), ('red', np.round(red[o] * 255).astype('u1')), ('dens', np.round(np.clip((de[o] + 1.5) / 4.5, 0, 1) * 255).astype('u1')))


if __name__ == '__main__':
    import importlib.util
    DATA.mkdir(exist_ok=True); cmd = sys.argv[1:] or ['all']
    steps = {'fetch': fetch, '2mrs': twomrs, 'sdss': sdss}
    for extra in ('galaxies_flow', 'galaxies_local', 'galaxies_sprites'):
        p = ROOT / 'tools' / f'data_{extra}.py'
        if p.exists():
            sys.modules.setdefault('data_galaxies', sys.modules['__main__'])
            s = importlib.util.spec_from_file_location(extra, p); m = importlib.util.module_from_spec(s); s.loader.exec_module(m); steps.update(m.STEPS)
    for c in (steps if cmd == ['all'] else cmd): t0 = time.time(); print('==', c); steps[c](); print(f'   {time.time() - t0:.1f}s')
