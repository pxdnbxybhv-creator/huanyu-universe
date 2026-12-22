"""星系精灵图集：用 js/galaxy/GalaxyVolume.js 对 16 种形态做正视渲染（见 SOURCES），拼成 4×4、每格 512 像素的图集。
输入 $GALAXIES_RAW/../atlas/c{i}.f32（浏览器中导出的线性 RGB 浮点图）；存储为 sqrt 编码的 4:4:4 JPEG。"""
import numpy as np
from PIL import Image
from data_galaxies import RAW, ROOT

NAMES = 'E S0 Sa SBa Sb SBb Sab Sbc Sc SBc Sc2 Scd Sm Irr Irr2 Ring'.split()


def sprites():
    S = 512; A = np.zeros((4 * S, 4 * S, 3)); y, x = (np.mgrid[0:S, 0:S] + .5) / S * 2 - 1; r = np.hypot(x, y); rng = np.random.default_rng(5)
    for i in range(16):
        a = np.fromfile(RAW.parent / 'atlas' / f'c{i}.f32', 'f4').reshape(S, S, 3).astype(float); a = np.maximum(a, 0)
        edge = 0.96 if i < 12 or i == 15 else 0.92
        if 12 <= i <= 14:                                        # 不规则星系：柔和、偏心、破碎的外缘
            ph = np.arctan2(y, x); q = r * (1 + 0.16 * np.sin(2 * ph + i) + 0.10 * np.sin(3 * ph + 2.1 * i) + 0.05 * np.sin(5 * ph + i)); a *= np.exp(-(q / 0.56) ** 2.4)[..., None]
        if i == 0: a *= np.clip(1.15 - r, 0, 1)[..., None] ** 1.5
        w = np.clip((edge - r) / 0.22, 0, 1); a *= (w * w * (3 - 2 * w))[..., None]
        a /= np.percentile(a.max(-1), 99.6); a = a / (1 + 0.30 * a); lum = a.sum() / 3 / S / S
        A[(i // 4) * S:(i // 4 + 1) * S, (i % 4) * S:(i % 4 + 1) * S] = np.sqrt(np.clip(a, 0, 1)); print(NAMES[i], '平均 %.3f' % lum, end='  ')
    out = ROOT / 'textures' / 'galaxies_atlas.jpg'; Image.fromarray(np.round(A * 255).astype('u1')).save(out, quality=86, subsampling=0); print('\n', out.stat().st_size)


STEPS = {'sprites': sprites}
