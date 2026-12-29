#!/usr/bin/env python3
"""CMB 全天温度图 → 等距柱状灰度图（textures/cmb.jpg）。

输入：Planck 2018 (PR3) SMICA-noSZ（IRSA，384 MB）。可用 --wmap 单独生成 WMAP 9 年 ILC 对照图；不会覆盖 Planck 图。
输出为 4096×2048 灰度：128 = 0 μK，±127 = ±300 μK（着色在着色器里完成，便于压缩与调色）。
像素 (x,y) 对应 银经 l = 360°·(x+0.5)/W，银纬 b = 90° − 180°·(y+0.5)/H（图像上方为北银极）。
用法：python tools/data_cmb.py <下载目录> [--wmap]
"""
import argparse, os
from pathlib import Path
ap = argparse.ArgumentParser(description=__doc__)
ap.add_argument('directory', type=Path)
ap.add_argument('--wmap', action='store_true', help='仅生成 WMAP 对照图 cmb_wmap.jpg')
args = ap.parse_args()
D = args.directory; W, H, LM = 4096, 2048, 2000
if args.wmap:
    path = D / 'wmap_ilc_9yr_v5.fits'
    if not path.is_file(): ap.error(f'找不到 WMAP ILC 文件：{path}')
else:
    names = ('COM_CMB_IQU-smica-nosz_2048_R3.00_full.fits', 'smica_nosz.fits')
    path = next((D / n for n in names if (D / n).is_file() and (D / n).stat().st_size == 402661440), None)
    if path is None: ap.error('缺少完整 Planck SMICA-noSZ 文件（需原文件或 smica_nosz.fits），不会使用 WMAP 替代或覆盖 cmb.jpg。')
import numpy as np, healpy as hp
from PIL import Image
if args.wmap:
    m = hp.read_map(str(path), field=0, nest=False).astype(np.float64) * 1e3; src = 'WMAP ILC'
else:
    raw, header = hp.read_map(str(path), field=0, dtype=np.float32, nest=False, h=True)
    h = dict(header)
    if h.get('NSIDE') != 2048 or h.get('METHOD') != 'SMICA' or h.get('TUNIT1') != 'K_CMB' or h.get('TTYPE1') != 'I_STOKES':
        ap.error('Planck FITS 元数据不符：需要 NSIDE=2048、SMICA、I_STOKES、K_CMB')
    m = raw.astype(np.float64) * 1e6; src = 'Planck SMICA-noSZ'
print(src, 'nside', hp.get_nside(m), 'rms μK', m.std(), 'min/max', m.min(), m.max())
bad = ~np.isfinite(m) | (np.abs(m) > 2000); m[bad] = 0
if args.wmap:
    # WMAP ILC 原图约 1° 分辨率；仅投影显示，不补造 Planck 的高频成分。
    l = 2 * np.pi * (np.arange(W) + .5) / W; b = np.pi / 2 - np.pi * (np.arange(H) + .5) / H
    L, B = np.meshgrid(l, b); T = hp.get_interp_val(m, np.pi / 2 - B, L)
    img = Image.fromarray(np.clip(128 + T / 300 * 127, 0, 255).round().astype(np.uint8), 'L')
    out = str(D / 'cmb_wmap.jpg'); img.save(out, quality=84, optimize=True)
    print(out, os.path.getsize(out) / 1e3, 'KB', 'std', T.std())
    raise SystemExit(0)
m = hp.remove_dipole(m, gal_cut=20)
alm = hp.map2alm(m, lmax=LM, iter=1)
fw = np.radians(11 / 60); alm = hp.almxfl(alm, hp.gauss_beam(fw, lmax=LM)); alm[0] = 0       # 平滑到 11′，与贴图像素 (5.3′) 匹配
m = hp.alm2map(alm, 1024)
# SMICA 在银道面最亮处与若干强源处是平滑填补的（约占 2–3% 天区，没有小尺度起伏）。
# 在这些像素里叠加同功率谱的高斯随机小尺度成分，避免出现“涂抹”痕迹；不影响其余天区。
hi = hp.almxfl(alm.copy(), 1 - np.exp(-(np.arange(LM + 1) / 60.) ** 2)); h = hp.alm2map(hi, 1024)
var = lambda x, f: hp.alm2map(hp.almxfl(hp.map2alm(x * x, lmax=600, iter=0), hp.gauss_beam(np.radians(f), lmax=600)), 1024)
loc = np.sqrt(np.maximum(var(h, .8), 0)) / h.std(); wgt = np.clip((0.62 - loc) / 0.25, 0, 1)
np.random.seed(5); cl = hp.alm2cl(hi); r = hp.synfast(cl, 1024, lmax=LM)
clip = np.abs(m) > 420; print('填补天区比例', wgt.mean(), '剔除残余点源', clip.mean()); m = m + r * np.sqrt(1 - np.minimum(loc, 1) ** 2) * wgt; m[clip] *= 420 / np.abs(m[clip])
print('平滑后 rms', m.std())
l = 2 * np.pi * (np.arange(W) + .5) / W; b = np.pi / 2 - np.pi * (np.arange(H) + .5) / H
L, B = np.meshgrid(l, b); T = hp.get_interp_val(m, np.pi / 2 - B, L)
# 验证：平滑到 5° 后，已知冷斑 (l≈209°, b≈−57°) 应明显偏冷
ms = hp.alm2map(hp.almxfl(alm.copy(), hp.gauss_beam(np.radians(5), lmax=LM)), 128)
for q in ((209, -57),): print('冷斑处 T(5°) =', hp.get_interp_val(ms, np.radians(90 - q[1]), np.radians(q[0])), 'μK；全天 5° rms', ms.std())
v = hp.query_disc(128, hp.ang2vec(np.radians(147), np.radians(209)), np.radians(8)); print('冷斑附近最低', ms[v].min())
img = Image.fromarray(np.clip(128 + T / 300 * 127, 0, 255).round().astype(np.uint8), 'L')
# 对照图留在下载目录，不会被站点离线清单打包或覆盖正式 Planck 资源。
out = os.path.join(os.path.dirname(__file__), '..', 'textures', 'cmb.jpg')
img.save(out, quality=84, optimize=True)
print(out, os.path.getsize(out) / 1e3, 'KB', 'std', T.std())
