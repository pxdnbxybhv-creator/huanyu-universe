# 恒星与银河系：数据来源与近似

| 用途 | 来源 | 版本 / 获取日期 | 许可 | 处理 |
|---|---|---|---|---|
| 11 万颗恒星的位置、亮度、颜色、光谱型 | HYG Database（David Nash / astronexus）<https://github.com/astronexus/HYG-Database>，文件 `hyg/CURRENT/hygdata_v41.csv`（新家：<https://codeberg.org/astronexus/hyg>） | v4.1 / 2026-12-22 | CC BY-SA 4.0 | 去掉无视差的约 1 万条；赤道直角坐标旋转到世界坐标；按亮度/光度排序。`data/stars.bin`、`data/stars_meta.json` 作为衍生数据同样以 CC BY-SA 4.0 提供 |
| 星座连线 | Stellarium “modern” 星空文化 `skycultures/modern/index.json` <https://github.com/Stellarium/stellarium> | master / 2026-12-22 | 文本与数据 CC BY-SA 4.0 | 只用 HIP 编号连线；中文名为通行译名 |
| 背景银河光带 | NASA/Goddard SVS “Deep Star Maps 2020” <https://svs.gsfc.nasa.gov/4851/>，`milkyway_2020_4k_gal.exr`、`milkyway_2020_8k_gal.exr`（银道坐标） | 2020 / 2026-12-22 | NASA 公有领域素材；致谢 NASA/GSFC Scientific Visualization Studio，Gaia DR2: ESA/Gaia/DPAC | 裁取 \|b\|≤50°，抑制残余点源、低亮度处平滑、压缩高光、sqrt 编码。用大小麦哲伦云的已知银经银纬核对过方位 |
| 系外行星宿主 | NASA Exoplanet Archive `pscomppars` <https://exoplanetarchive.ipac.caltech.edu/> | 2026-12-22 | 公开数据，请致谢 | 取坐标、距离、温度、半径、行星数 |
| 旋臂 | Reid et al. 2019, ApJ 885, 131，表 2（对数螺旋 + 折点） | — | 论文参数 | 有视差的方位角区间直接采用；其余外推，并接到棒端 |
| 大质量恒星形成区 | 同上，表 1（VizieR J/ApJ/885/131），视差相对误差 <25% 的 179 个 | 2026-12-22 | VizieR 学术使用，请引用原文 | 1/视差 作距离 |
| 疏散星团 1867 个 | Cantat-Gaudin et al. 2020, A&A 640, A1（VizieR J/A+A/640/A1，Gaia DR2） | 2026-12-22 | 同上 | 位置、r50、年龄（决定颜色） |
| 球状星团 157 个 | Harris 1996, AJ 112, 1487（2010 版）<https://physics.mcmaster.ca/~harris/mwgc.dat> | 2010 版 | 公开星表，请引用 | 位置、距离、半光半径、Mv、[Fe/H] |
| S 星轨道 25 条 | Gillessen et al. 2017, ApJ 837, 30，表 3（VizieR J/ApJ/837/30） | 2026-12-22 | 同上 | 开普勒轨道按模拟时间推进；以 8.18 kpc 换算大小 |
| 太阳—银心距离 | GRAVITY Collaboration 2019（8.178 kpc） | — | — | 取 8.18 kpc，人马座 A* 放在 (l,b)=(0,0) |

生成脚本：`tools/data_stars.py`（`--sky8k` 另出 8K 天空）、`tools/data_milkyway.py`。

## 已知近似与艺术处理
- **恒星**：B−V 用 Ballesteros (2012) 换算色温；O/B 型星改用光谱型定温度（避开星际红化）。命名恒星的半径、温度优先取文献值，其余由光度与温度估算。未改正星际消光；亮度按 flux^0.72 压缩显示。连线所需但星表缺视差的 7 颗星使用估计距离。双星伴星不单独画。恒星表面的米粒与黑子为程序生成。
- **银河系整体**是依据上述参数生成的示意模型，不是照片。长棒取 28°、半长 4.6 kpc；尘带、羽状物、星协、HII 斑点的细节为程序噪声。为了在屏幕上同时看清核球与外盘，恒星盘标长比实测（约 2.6 kpc）取得更长，侧视与盘内视角的曝光也作了压缩。约 90 万个亮点代表恒星与星协，按密度随机抽样，并非真实恒星。
- **盘内的场星**是跟随相机的无限平铺星场，按密度贴图加权，仅表达密度感；真实恒星只有 HYG 的约 11 万颗。
- **星云**的位置、距离、大小为文献值，三维形状与纹理为示意；颜色按谱线取向（Hα 红、[O III] 青绿、反射蓝、同步辐射蓝白）。
- **人马座 A\***：史瓦西度规下逐像素积分光线弯曲，未计自旋；吸积流为几何厚、光学薄的示意模型，颜色为伪彩。
