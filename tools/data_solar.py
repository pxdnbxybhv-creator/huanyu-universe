#!/usr/bin/env python3
"""太阳系图层数据处理：贴图、小天体根数、探测器轨迹。
用法：python3 tools/data_solar.py <原始下载目录> [textures|small|probes|elements ...]
原始文件的下载地址见 docs/SOURCES.solar.md；目录结构：tex/ gibs/ dem/ usgs/ sbdb/ hz/（hz/sat, hz/com）。
"""
import sys, json, re, math, os
from pathlib import Path
import numpy as np

ROOT = Path(__file__).resolve().parent.parent
RAW = Path(sys.argv[1]); WHAT = sys.argv[2:] or ['textures', 'small', 'probes', 'elements']
AU_KM = 149597870.7
JD0 = 2461200.5                       # 小天体统一历元 (2026-06-09 TDB)
K = 0.01720209895                     # 高斯引力常数

# —— 坐标：黄道(J2000) → 世界（与 js/core/frames.js 完全一致）——
G = np.array([[-0.0548755604162154, -0.8734370902348850, -0.4838350155487132],
              [0.4941094278755837, -0.4448296299600112, 0.7469822444972189],
              [-0.8676661490190047, -0.1980763734312015, 0.4559837761750669]])
eps = math.radians(23.4392911)
ECL2EQ = np.array([[1, 0, 0], [0, math.cos(eps), -math.sin(eps)], [0, math.sin(eps), math.cos(eps)]])
GAL2W = np.array([[1, 0, 0], [0, 0, 1], [0, -1, 0]])
ECL2W = GAL2W @ G @ ECL2EQ


def textures():
    from PIL import Image, ImageFilter
    Image.MAX_IMAGE_PIXELS = None
    T, U, O = RAW / 'tex', RAW / 'usgs', ROOT / 'textures/solar'; O.mkdir(parents=True, exist_ok=True)
    L = Image.LANCZOS
    def op(p, w, mode=None):
        i = Image.open(p)
        if i.width > w * 6: i = i.resize((i.width // (i.width // (w * 3)), i.height // (i.width // (w * 3))), Image.BOX)
        if mode: i = i.convert(mode)
        return i.resize((w, w // 2), L)
    def save(im, name, q, **k):
        p = O / name; im.save(p, quality=q, **({'method': 6} if name.endswith('webp') else {'optimize': True}), **k); print(f'{name:22s}{im.size} {p.stat().st_size/1024:8.0f} KB')

    def normals(dem, W, R, s, sea=None):
        """高程(m, 0° 居中) → 切平面法线 (东, 北) 编码到 0..255；s=起伏夸张系数"""
        H = W // 2; dem = np.asarray(Image.fromarray(dem.astype(np.float32)).resize((W, H), L))
        if sea is not None: dem = np.maximum(dem, sea)
        lat = (0.5 - (np.arange(H) + .5) / H) * math.pi; m = R * 2 * math.pi / W
        dx = (np.roll(dem, -1, 1) - np.roll(dem, 1, 1)) / (2 * m * np.maximum(np.cos(lat), .06))[:, None]
        dy = np.gradient(dem, axis=0) / m; n = 1 / np.sqrt(1 + (dx * s) ** 2 + (dy * s) ** 2)
        return (-dx * s * n * .5 + .5) * 255, (dy * s * n * .5 + .5) * 255
    pk = lambda *c: Image.fromarray(np.stack(c, -1).clip(0, 255).astype(np.uint8))
    X, D = RAW / 'gibs', RAW / 'dem'
    def mosaic(pre, step, la0, w):                                                   # NASA GIBS WMS 瓦片拼接
        n = 360 // step; im = Image.new('RGB', (n * 2048, n * 1024))
        for r in range(n // 2):
            for c in range(n): im.paste(Image.open(X / f'{pre}_{la0 - r * step}_{-180 + c * step}').convert('RGB'), (c * 2048, r * 2048))
        return im.resize((w, w // 2), L)

    # 地球：NASA Blue Marble（含海底地形）4096 首屏 + 8192 懒加载；打包图 R=云 G=城市灯光 B=海洋掩膜（4:4:4 防止通道串色）
    day = mosaic('bm', 45, 45, 8192); save(day, 'earth_day_8k.webp', 90); save(day.resize((4096, 2048), L), 'earth_day.webp', 86)
    night = np.asarray(mosaic('bk', 90, 0, 4096)).astype(np.float32)                   # Black Marble 2016：扣除蓝紫色月光底，只留灯光
    lum = np.clip((night[..., 0] * .6 + night[..., 1] * .6 - night[..., 2] * .45 - 14) * 1.25, 0, 255)
    cloud = np.asarray(op(T / '8k_earth_clouds.jpg', 4096, 'L')).astype(np.float32)
    # 海洋掩膜：Solar System Scope 白天图的海面是纯色 (30,59,117)，在 8k 上按色差判定再缩小，海岸线锐利
    d8 = np.asarray(Image.open(T / '8k_earth_daymap.jpg').convert('RGB')).astype(np.float32) - np.float32([30, 59, 117])
    ocean = np.asarray(Image.fromarray((np.clip(1.6 - np.abs(d8).max(-1) / 14, 0, 1) * 255).astype(np.uint8)).resize((4096, 2048), L)).astype(np.float32)
    save(pk(cloud, lum, ocean), 'earth_aux.jpg', 74, subsampling=0)
    et = np.asarray(Image.open(D / 'etopo.tif')).astype(np.float32)                   # ETOPO 2022
    save(pk(*normals(et, 4096, 6371000, 14, sea=0), np.full((2048, 4096), 255)), 'earth_nrm.jpg', 74, subsampling=0)

    # 月球：LRO 彩色图 + LOLA 高程。打包 R,G=法线 B=反照率（月面几乎无色，JS 里统一乘暖灰）；水星同理（MESSENGER DEM）
    W = 4096
    dem = np.roll(np.fromfile(sorted(T.glob('ldem16_*'))[0], '<i2').reshape(2880, 5760).astype(np.float32) * 0.5, 2880, 1)
    save(pk(*normals(dem, W, 1737400, 1.7), np.asarray(Image.open(T / 't1').convert('L').resize((W, W // 2), L)).astype(np.float32)), 'moon.jpg', 80, subsampling=0)
    dem = np.roll(np.load(D / 'merc.npy').astype(np.float32), 11520, 1)
    save(pk(*normals(dem, W, 2439400, 2.2), np.asarray(op(T / '8k_mercury.jpg', W, 'L')).astype(np.float32)), 'mercury.jpg', 76, subsampling=0)
    dem = np.roll(np.fromfile(D / 'mola16.img', '>i2').reshape(2880, 5760).astype(np.float32), 2880, 1)   # MOLA MEGDR
    save(pk(*normals(dem, W, 3389500, 5), np.full((W // 2, W), 255)), 'mars_nrm.jpg', 74, subsampling=0)

    for name, w, q in [('mars', 4096, 84), ('jupiter', 4096, 90), ('saturn', 4096, 93), ('uranus', 512, 95), ('neptune', 1024, 95)]:
        src = T / (f'8k_{name}.jpg' if w == 4096 else f'2k_{name}.jpg')
        a = np.asarray(op(src, w, 'RGB')).astype(np.float32); y = (a @ np.float32([.3, .59, .11]))[..., None]
        if name == 'mars': a = (y + (a - y) * .62) * np.float32([1.04, .98, .86]) * 1.05            # 原图过饱和 → 近似真彩的黄褐色
        if name == 'jupiter': a = (y + (a - y) * .85) * np.float32([1.03, 1.0, .93])
        if name == 'neptune': a = np.float32([128, 172, 208]) * (1 + (y / y.mean() - 1) * .55)       # Irwin+2024 重校准的淡蓝真彩
        save(Image.fromarray(a.clip(0, 255).astype(np.uint8)), f'{name}.webp', q)
    save(op(T / '2k_venus_atmosphere.jpg', 1024, 'RGB'), 'venus.webp', 94)

    # USGS/NASA 全球镶嵌图（多为灰度；JS 中乘以实测平均色）
    def gray(name, f, w, q, fill=None):
        i = Image.open(U / f); a = np.asarray(op(U / f, w, 'RGB' if i.mode == 'RGB' else 'L')).astype(np.float32)
        if name == 'vesta': a = a.max(-1)                                            # 地形伪彩图 → 取明度得到晕渲
        if name == 'triton': g = a.mean(-1, keepdims=True); a = np.where(g < 6, 0, (g + (a - g) * .25) * np.float32([1.05, 1, .97]))
        if name == 'callisto': a = a * 1.5
        print(name, '中央经线', i.tag_v2.get(34736, (0, 0))[1]); shift = 180 if i.tag_v2.get(34736, (0, 0))[1] == 180 else 0                 # GeoTIFF 中央经线 → 统一为 0° 居中
        if shift: a = np.roll(a, shift * w // 360, 1)
        k = a.mean(-1) if a.ndim == 3 else a
        if fill is not None:                                                         # 未拍摄区域（黑）用平均亮度平滑填补
            hole = k < fill; mean = a[~hole].mean(0) * .82
            mk = np.asarray(Image.fromarray((hole * 255).astype(np.uint8)).filter(ImageFilter.MaxFilter(5)).filter(ImageFilter.GaussianBlur(w / 220))).astype(np.float32) / 255
            mk = np.where(hole, 1, mk)
            a = a * (1 - (mk[..., None] if a.ndim == 3 else mk)) + mean * (mk[..., None] if a.ndim == 3 else mk)
        save(Image.fromarray(a.clip(0, 255).astype(np.uint8)), f'{name}.webp', q)
    gray('io', 'Io_GalileoSSI-Voyager_Global_Mosaic_ClrMerge_1km.tif', 2048, 86)
    gray('europa', 'Europa_Voyager_GalileoSSI_global_mosaic_500m.tif', 2048, 74, fill=4)
    gray('ganymede', 'Ganymede_Voyager_GalileoSSI_Global_ClrMosaic_1435m.tif', 2048, 84, fill=4)
    gray('callisto', 'Callisto_Voyager_GalileoSSI_global_mosaic_1km.tif', 2048, 78, fill=5)
    gray('titan', 'Titan_ISS_P19658_Mosaic_Global_4km.tif', 2048, 72, fill=3)
    gray('enceladus', 'Enceladus_Cassini_ISS_Global_Mosaic_100m_HPF.tif', 2048, 62)
    gray('triton', 'Triton_Voyager2_ClrMosaic_GlobalFill_600m.tif', 2048, 70, fill=6)
    gray('pluto', 'Pluto_NewHorizons_Global_Mosaic_300m_Jul2017_8bit.tif', 2048, 85, fill=6)
    gray('charon', 'Charon_NewHorizons_Global_Mosaic_300m_Jul2017_8bit.tif', 2048, 66, fill=6)
    gray('ceres', 'Ceres_Dawn_FC_DLR_global_20ppd_Oct2015.tif', 2048, 66)
    gray('vesta', 'Vesta_Dawn_HAMO_ClrShade_DLR_Global_48ppd.tif', 1024, 66)
    gray('tethys', 'Tethys_Cassini_mosaic_global_293m.tif', 1024, 76, fill=4)
    gray('dione', 'Dione_Cassini_Voyager_mosaic_global_154m.tif', 1024, 76, fill=4)
    gray('rhea', 'Rhea_Cassini_Voyager_mosaic_global_417m.tif', 1024, 76, fill=4)
    gray('iapetus', 'Iapetus_Cassini_Voyager_mosaic_global_783m.tif', 1024, 76, fill=4)
    gray('phobos', 'Phobos_Viking_Mosaic_40ppd_DLRcontrol.tif', 1024, 66)

    # 土星环：沿径向取平均；原图径向刻度不均匀，用已知环缘（NASA PDS）分段线性校准，重采样到 74000–140600 km
    r = np.asarray(Image.open(T / '8k_saturn_ring_alpha.png')).astype(np.float32).mean(0)
    km = 74000 + (np.arange(2048) + .5) / 2048 * 66600
    x = np.interp(km, [74490, 74658, 91975, 117507, 122340, 133410, 133740, 136775, 140180], [560, 580, 2400, 5504, 5784, 7318, 7350, 7704, 8112])
    # 颜色只取大尺度（原图逐像素有彩色噪点），细节全部由不透明度与亮度承担
    out = np.stack([np.interp(x, np.arange(8192), np.convolve(np.pad(r[:, c], (300, 300), 'edge'), np.hanning(k := 4 if c == 3 else 220) / np.hanning(k).sum(), 'same')[300:-300]) for c in range(4)], -1)
    lum = np.interp(x, np.arange(8192), np.convolve(r[:, :3].mean(-1), np.ones(6) / 6, 'same')); out[:, :3] *= (lum / np.maximum(out[:, :3].mean(-1), 1))[:, None] ** .8
    Image.fromarray(np.repeat(out[None], 2, 0).clip(0, 255).astype(np.uint8), 'RGBA').save(O / 'saturn_ring.png', optimize=True)
    print('总计 %.2f MB' % (sum(p.stat().st_size for p in O.iterdir()) / 1048576))


def quat_of(i, om, w):
    """轨道系(P=X,Q=Y,W=Z) → 世界坐标 的四元数 (x,y,z,w)，角度为弧度数组"""
    ci, si, co, so, cw, sw = np.cos(i), np.sin(i), np.cos(om), np.sin(om), np.cos(w), np.sin(w)
    P = np.stack([co * cw - so * sw * ci, so * cw + co * sw * ci, sw * si], -1) @ ECL2W.T
    Q = np.stack([-co * sw - so * cw * ci, -so * sw + co * cw * ci, cw * si], -1) @ ECL2W.T
    N = np.cross(P, Q); m = np.stack([P, Q, N], -1)                                   # 列向量
    t = np.stack([1 + m[:, 0, 0] - m[:, 1, 1] - m[:, 2, 2], 1 - m[:, 0, 0] + m[:, 1, 1] - m[:, 2, 2],
                  1 - m[:, 0, 0] - m[:, 1, 1] + m[:, 2, 2], 1 + m[:, 0, 0] + m[:, 1, 1] + m[:, 2, 2]], -1)
    k = t.argmax(1); q = np.empty((len(k), 4)); R = m
    S = [np.stack([t[:, 0], R[:, 0, 1] + R[:, 1, 0], R[:, 0, 2] + R[:, 2, 0], R[:, 2, 1] - R[:, 1, 2]], -1),
         np.stack([R[:, 0, 1] + R[:, 1, 0], t[:, 1], R[:, 1, 2] + R[:, 2, 1], R[:, 0, 2] - R[:, 2, 0]], -1),
         np.stack([R[:, 0, 2] + R[:, 2, 0], R[:, 1, 2] + R[:, 2, 1], t[:, 2], R[:, 1, 0] - R[:, 0, 1]], -1),
         np.stack([R[:, 2, 1] - R[:, 1, 2], R[:, 0, 2] - R[:, 2, 0], R[:, 1, 0] - R[:, 0, 1], t[:, 3]], -1)]
    for j in range(4): q[k == j] = S[j][k == j]
    return q / np.linalg.norm(q, axis=1, keepdims=True)


# 类别编号：0 内带 1 主带 2 外带 3 特洛伊 4 近地 5 海外 6 半人马 7 彗星
def small():
    rows, seen = [], set()
    def add(f, cls, keep=lambda r: True):
        for r in json.load(open(RAW / 'sbdb' / f))['data']:
            pdes, _, ep, e, a, i, om, w, ma, H, c, n = r
            if None in (ep, e, a, i, om, w, ma) or pdes in seen: continue
            e, a = float(e), float(a)
            if not (0 <= e < .985 and .3 < a < 1900) or not keep((e, a, H, c)): continue
            seen.add(pdes); k = cls(a, c); H = float(H) if H is not None else (15 if k == 7 else 9)
            M = math.radians(float(ma)) + K * a ** -1.5 * (JD0 - float(ep))
            rows.append((a, e, math.radians(float(i)), math.radians(float(om)), math.radians(float(w)), M % (2 * math.pi), H, k))
    add('mba.json', lambda a, c: 0 if a < 2.5 else 1 if a < 2.82 else 2)
    add('tjn.json', lambda a, c: 3, lambda r: float(r[2]) <= 14.8)
    add('neo.json', lambda a, c: 4)
    add('tno.json', lambda a, c: 6 if c == 'CEN' else 5)
    add('comall.json', lambda a, c: 7, lambda r: r[3] in ('JFC', 'JFc', 'HTC', 'ETc', 'CTc') and r[0] < .975)
    d = np.array(rows); rng = np.random.default_rng(42); d = d[rng.permutation(len(d))]
    q = np.round(quat_of(d[:, 2], d[:, 3], d[:, 4]) * 32767).astype('<i2')
    la = np.round((np.log(d[:, 0]) - math.log(.3)) / (math.log(2000) - math.log(.3)) * 65535).astype('<u2')
    e = np.round(d[:, 1] * 65535).astype('<u2'); M = (np.round(d[:, 5] / (2 * math.pi) * 65536).astype(np.int64) % 65536).astype('<u2')
    # 尺寸等级：同类中越亮(H 小)越大
    cl = d[:, 7].astype(int); s = np.zeros(len(d))
    for k in range(8):
        h = d[cl == k, 6]; lo, hi = np.percentile(h, 1), np.percentile(h, 99); s[cl == k] = np.clip((hi - h) / (hi - lo), 0, 1) if hi - lo > .1 else .4
    out = np.zeros(len(d), dtype=[('q', '<i2', 4), ('a', '<u2'), ('e', '<u2'), ('M', '<u2'), ('c', 'u1'), ('s', 'u1')])
    out['q'] = q; out['a'] = la; out['e'] = e; out['M'] = M; out['c'] = cl; out['s'] = np.round(s * 255)
    out.tofile(ROOT / 'data/solar_small.bin'); print('小天体', len(d), np.bincount(cl), out.nbytes)


def vec(f):
    t = open(f).read().split('$$SOE')[1].split('$$EOE')[0].strip().splitlines()
    return np.array([[float(x.split(',')[0])] + [float(v) for v in x.split(',')[2:5]] for x in t])


def probes():
    meta, blob, off = {}, [], 0
    for k in ['v1', 'v2', 'p10', 'p11', 'nh', 'psp', 'juice', 'clipper', 'lucy']:
        a = vec(RAW / 'hz' / f'{k}.txt'); keep = [0]
        # 自适应抽稀：线性插值误差 < 1.5e-3·r 即可跳过
        i = 0
        while i < len(a) - 1:
            j = i + 1
            while j + 1 < len(a) and j - i < 60:
                m = np.arange(i + 1, j + 1); t = ((a[m, 0] - a[i, 0]) / (a[j + 1, 0] - a[i, 0]))[:, None]
                err = np.linalg.norm(a[i, 1:] + (a[j + 1, 1:] - a[i, 1:]) * t - a[m, 1:], axis=1)
                if (err > 1.2e-3 * np.linalg.norm(a[m, 1:], axis=1) + 2e-4).any(): break
                j += 1
            keep.append(j); i = j
        b = a[keep]; w = b[:, 1:] @ ECL2W.T
        blob.append(np.concatenate([b[:, :1] - 2451545.0, w], 1).astype('<f4')); meta[k] = [off, len(b)]; off += len(b)
    np.concatenate(blob).tofile(ROOT / 'data/solar_probes.bin'); print('探测器', meta, off * 16)
    return meta


def hz_el(f):
    v = open(f).read().split('$$SOE')[1].split('$$EOE')[0].strip().split(',')
    f = [float(v[0])] + [float(x) for x in v[2:14]]   # JD EC QR IN OM W Tp N MA TA A AD PR
    return dict(jd=f[0], e=f[1], q=f[2], i=f[3], om=f[4], w=f[5], tp=f[6], n=f[7], a=f[10])


def elements():
    r = lambda x, n=8: float(f'{x:.{n}g}')
    out = {'probes': probes(), 'sat': {}, 'small': {}}
    for p in sorted((RAW / 'hz/sat').glob('*.txt')):
        e = hz_el(p); jd = e['jd']; out['sat'][p.stem] = [r(e['a'] * AU_KM), r(e['e'], 6), r(e['i'], 8), r(e['om'], 8), r(e['w'], 8), r((e['n'] * (jd - e['tp'])) % 360, 8), jd]
    for p in sorted((RAW / 'hz/com').glob('*.txt')):
        e = hz_el(p); out['small'][p.stem] = [r(e['q'], 9), r(e['e'], 9), r(e['i']), r(e['om']), r(e['w']), r(e['tp'], 11)]
    for p in sorted((RAW / 'sbdb/one').glob('*.json')):
        if p.stem in out['small'] or p.stem in ('1I', '2I', '3I'): continue
        d = json.load(open(p)); v = {x['name']: x['value'] for x in d['orbit']['elements']}
        out['small'][p.stem] = [r(float(v['q']), 9), r(float(v['e']), 9)] + [r(float(v[k])) for k in ('i', 'om', 'w')] + [r(float(v['tp']), 11)]
    s = json.dumps(out, separators=(',', ':')); (ROOT / 'data/solar_elements.json').write_text(s); print('根数', len(out['sat']), len(out['small']), len(s))


for w in WHAT: globals()[w]()
