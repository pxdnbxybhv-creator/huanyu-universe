# 本星系群与星系巡天图层：数据来源、处理与近似

脚本：`tools/data_galaxies.py`（入口）+ `data_galaxies_flow.py`、`data_galaxies_local.py`、`data_galaxies_sprites.py`。
运行：`GALAXIES_RAW=<下载目录> python tools/data_galaxies.py [fetch|2mrs|sdss|flow|local|sprites|all]`（需 numpy/scipy/numba/astropy/pillow）。
下载日期：2026-12-22。原始文件不入库，仓库里只有派生的量化位置与属性。

## 来源

| 数据 | 来源 | 许可 / 引用要求 |
|---|---|---|
| 2MASS Redshift Survey（2MRS）44,599 个星系，取有红移的 43,526 个 | Huchra et al. 2012, ApJS 199, 26；经 NASA HEASARC TAP（表 `twomassrsc`，https://heasarc.gsfc.nasa.gov/）查询 | 须引用上文及各红移的原始文献。原始星表发布页（tdc-www.harvard.edu/2mrs）**请求不要再分发其数据文件**；本项目不含原始文件，只含重新计算、压缩、量化后的三维位置与绘图属性 |
| SDSS DR18 光谱星系 1,088,067 个（主样本 685,464 + 亮红星系/BOSS/eBOSS 402,603）、类星体 250,000 个 | SkyServer SqlSearch（`SpecObj`，zWarning=0），https://skyserver.sdss.org/dr18/ | SDSS 数据公开可用，需致谢 SDSS 与 Alfred P. Sloan 基金会等（https://www.sdss.org/collaboration/citing-sdss/ ） |
| Local Volume Database（LVDB）矮星系 | Pace 2024（arXiv:2411.07424），https://github.com/apace7/local_volume_database ；汇编自 McConnachie 2012 及其后文献 | CC0 1.0；建议引用 LVDB 与原始文献 |
| 星系红移无关距离 | NED-D v17.1（Steer et al. 2017, AJ 153, 37），https://ned.ipac.caltech.edu/Library/Distances/ | NASA/IPAC NED 致谢；只使用其数值（574 个星系的中位距离） |
| 著名星系的坐标、直径、位置角、形态 | OpenNGC，https://github.com/mattiaverga/OpenNGC | CC BY-SA 4.0（`data/localgroup_heroes.json` 中的这些数值源自它） |
| 著名星系的距离与倾角、星系团/超团/类星体条目 | 逐条取自文献常用值（如 M104、M51：McQuinn 2016；M101：Beaton 2019；M106 水脉泽：Reid 2019；NGC 6946：Anand 2018；PHANGS：Anand 2021）；文字为本项目原创 | — |
| 星系精灵图集 `textures/galaxies_atlas.jpg` | 由本项目的 `js/galaxy/GalaxyVolume.js` 正视渲染 16 种形态得到 | 本项目 |

致谢文本：This research has made use of data and/or services provided by HEASARC, NED (NASA/IPAC, Caltech), and SDSS (www.sdss.org).

## 处理

- **参考系**：日心红移按 cz < 3000 km/s 用本星系群系（Tully et al. 2008），> 6000 km/s 用 CMB 系（Planck 2018 偶极），中间平滑过渡；再按 Planck 2018 平直 ΛCDM 换成共动距离。
- **近域距离**：cz < 4000 km/s 且 NED-D 有造父变星 / TRGB / SBF / Ia 超新星等可靠距离者，用其中位值；含 ≥2 个可靠距离的群整体平移到该距离。
- **“上帝之指”**：各向异性 FoF 分组（连接长度随选择函数放大），把团成员的视向弥散压缩到不超过横向弥散的约 1.2 倍（保留相对次序）。2MRS 处理约 1.1 万个、SDSS 主样本约 17 万个成员。因此团内单个星系的径向位置不精确。
- **形态**：2MRS 约 2.5 万个星系有观测形态，其余按轴比、K 波段光度和局部密度随机推定；倾角来自观测轴比，盘面绕视线的方位角为随机（星表未给位置角）。亮度按局部密度增强，便于看清纤维与空洞。
- **SDSS**：Legacy 主样本（z < 0.28）全取；Legacy 亮红星系全取，BOSS/eBOSS 星系按光纤号取 1/4；类星体从下载的 30.6 万（Legacy 全部 + BOSS/eBOSS 1/3）中随机取 25 万。颜色取自光谱合成 g−r 相对红序的位置。扇形边界是巡天天区，不是宇宙的边界。
- **引力流线（示意）**：2MRS 的 K 波段光度密度场 → 银道隐带镜像填补 → 7.5 Mpc 高斯平滑、维纳式衰减 → 线性理论 v = H₀β∇∇⁻²δ（β = 0.43），外加 2M++ 重建的剩余整体流 159 km/s（Carrick et al. 2015）。得到的本星系群速度为 522 km/s、指向 l≈270°, b≈30°（微波背景观测值 627 km/s、276°, 30°）。
  拉尼亚凯亚流域按 Tully et al. 2014 的思路，用扣除约 130 Mpc 以外源的局域场界定：最终汇入矩尺–半人马–长蛇一带的流线标为“流域内”。它是独立的粗略重建，不等于原文的 Cosmicflows 边界。

- **数据文件**：`galaxies_*.bin` 为自描述容器（uint32 头长 + JSON 头 + 各列），位置为带符号平方根压扩的 Int16（近处精度约 1 kpc，远处约 10–60 kpc），点已随机打乱。共约 12 MB，除 2MRS 外均在首屏之后后台加载。
- **显示**：为便于辨认，视距 10²³–10²⁴·⁵ 米时星系画得比真实大最多约 2.3 倍；10²¹·⁶–10²³·⁴ 米时银河系、M31、M33 有最小屏幕尺寸；单点亮度按各壳层的屏幕列密度自动压低，不代表真实面亮度。

## 已知近似

- 银道面 |b| ≲ 5–8° 的空带是银河系尘埃造成的遮挡（隐带），真实宇宙在那里并不空。
- 图层显示的是各天体“现在”的共动位置（由红移推算），没有做光行时间演化修正。
- 体渲染星系的倾角与位置角取自观测；旋臂数目、缠绕方向与细节为按形态类型生成的示意（仅 M31、M51 核对了旋转方向）。
- 武仙–北冕座长城、巨型类星体群的真实性仍有争议，条目中已注明。
- 类星体纪录 J1504+6252（EUCL J150452.29+625224.4，z = 8.129）据 arXiv:2611.31385（A&A 715, A356, 2026）。
- “已确认最远星系”为 MoM-z14（z = 14.44，Naidu et al. 2026，Open J. Astrophys. 9；arXiv:2505.11263），截至 2026-12-22 未检索到更高红移的光谱确认。
