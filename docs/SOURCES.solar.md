# 数据来源：太阳系图层

处理脚本：`tools/data_solar.py <原始下载目录>`（textures / small / probes / elements）。全部于 2026-12-22 下载。

## 星历与轨道
| 内容 | 来源 | 说明与近似 |
|---|---|---|
| 八大行星位置 | JPL SSD《Approximate Positions of the Planets》表 1（1800–2050）、表 2（前 3000–3000） https://ssd.jpl.nasa.gov/planets/approx_pos.html | 两表在 1800、2050 年附近平滑过渡。与 Horizons 在 2026-12-22 比对：内行星 <0.003°，外行星 <0.08° |
| 月球 | Meeus《Astronomical Algorithms》第 47 章截断级数（黄经/距离 24 项，黄纬 14 项） | 与 Horizons 相差约 0.01°，足以再现日食、月食时刻 |
| 其他卫星 | JPL Horizons 吻切根数（历元 JD 2461396.5）+ JPL 平均恒星周期 | 二体椭圆，不含轨道面进动；现在附近准确，相隔数十年后相位会漂移。冥卫二、三取圆轨道 |
| 冥王星、彗星、星际天体 | JPL Horizons 吻切根数（同上历元；哈雷用质心根数） | 二体传播；哈雷彗星 2061 年回归时方向误差约 3° |
| 其他矮行星与小行星目标 | JPL Small-Body Database API https://ssd-api.jpl.nasa.gov/doc/sbdb.html | 二体传播 |
| 小天体点云（`data/solar_small.bin`，110,677 颗） | JPL SBDB Query API https://ssd-api.jpl.nasa.gov/doc/sbdb_query.html | 主带 H≤15.25（85,674 颗）、木星特洛伊 H≤14.8、近地 H≤19.5、全部海外天体与半人马（10,401 颗）、短周期彗星。每颗 16 字节：姿态四元数 Int16×4、ln a、e、M 各 Uint16、类别与亮度等级。顶点着色器解开普勒方程；半长轴量化误差约 6×10⁻⁵ |
| 探测器航迹（`data/solar_probes.bin`） | JPL Horizons 状态向量（30/10/2 天步长，自适应抽稀） | 末段线性外推。帕克、JUICE、欧罗巴快船、露西号在星历截止后隐藏 |
| 自转轴与自转 | IAU WGCCRE 2015 报告；无数据的小天体自转轴为随机取向 | 卫星按潮汐锁定处理 |
| 物理参数、卫星数 | JPL SSD Planetary Satellite Discovery Circumstances / Physical Parameters、NASA 情况说明书 | 卫星数为 2026 年 12 月页面值：木星 115、土星 293、天王星 29、海王星 16 |

上表来自 NASA/JPL Solar System Dynamics 的数据，依该站 [FAQ](https://ssd.jpl.nasa.gov/faq.html#permission) 为公有领域；取得日期与处理方法如上，不代表官方背书。影像及其他第三方材料见下表逐项出处。

## 贴图（`textures/solar/`）
| 文件 | 来源 | 许可 | 处理 |
|---|---|---|---|
| earth_day(.webp / _8k.webp) | NASA Blue Marble: Shaded Relief + Bathymetry，经 GIBS WMS 获取 https://gibs.earthdata.nasa.gov | 公有领域 | 拼接、缩放；着色器中压低海底地形，只保留浅海颜色 |
| earth_aux.jpg G 通道 | NASA Black Marble 2016（VIIRS），GIBS | 公有领域 | 扣除月光底色只留灯光 |
| earth_aux.jpg R/B 通道 | Solar System Scope 8k 地球云图、白天图 https://www.solarsystemscope.com/textures/ | CC BY 4.0 | 云为静态图，**不是实时云图**；海洋掩膜由白天图纯色海面提取 |
| earth_nrm.jpg | NOAA ETOPO 2022 60″ https://www.ncei.noaa.gov/products/etopo-global-relief-model | 公有领域 | 高程 → 法线，起伏夸张 14 倍 |
| moon.jpg | NASA SVS CGI Moon Kit（LRO 彩色）https://svs.gsfc.nasa.gov/4720 ；LOLA LDEM_16（MIT/PDS） | 公有领域 | 法线（夸张 1.7 倍）与反照率打包 |
| mercury.jpg | Solar System Scope 8k 水星；USGS MESSENGER 全球 DEM 665 m v2 | CC BY 4.0；公有领域 | 同上（夸张 2.2 倍） |
| mars.webp / mars_nrm.jpg | Solar System Scope 8k 火星；MOLA MEGDR 16 ppd（PDS） | CC BY 4.0；公有领域 | 降饱和到近似真彩；法线夸张 5 倍 |
| jupiter / saturn / uranus / venus / saturn_ring | Solar System Scope | CC BY 4.0 | 木星略降饱和；土星环径向刻度按实测环缘（C/B/A 环、恩克缝、F 环）重新校准并去除彩色噪点 |
| neptune | Solar System Scope | CC BY 4.0 | 按 Irwin 等（2024, MNRAS 527, 11521）重校准结果改为淡蓝 |
| io, europa, ganymede, callisto, titan, enceladus, tethys, dione, rhea, iapetus, triton, pluto, charon, ceres, vesta, phobos | USGS Astrogeology 全球镶嵌图（Voyager / Galileo / Cassini / New Horizons / Dawn / Viking）https://planetarymaps.usgs.gov/mosaic/ | 公有领域 | 缩放；未拍摄区域以平均亮度填补；灰度图乘以近似平均色；灶神星由地形伪彩图取明度 |

## 示意性内容（非观测）
- 奥尔特云：按理论模型（2000–10 万 AU）随机生成。
- 日球层顶、终端激波：距离取旅行者号实测，整体形状为示意。
- 米粒组织、黑子、日冕为程序化生成；太阳活动区不对应当日真实情况。
- 没有全球影像的小天体与卫星（土卫一、天王星卫星、多数小行星和彗星）表面与形状为程序化生成，仅尺寸、轴比、平均反照率取实测。
- 地球大气标高放大约 3 倍以便看清，竖直光学厚度保持真实；行星亮度各自归一化，未按日距平方衰减。
- 天王星、海王星、木星、妊神星、女凯龙星、创神星的环半径真实，窄环宽度适度放宽。
- 木星大红斑经度随贴图固定，不反映其真实漂移。
- 极光带为平均位置示意；快进时间时，行星自转显示速度限制在每秒 1/6 圈以免频闪（公转不受影响）。

## 历史天象书签
- 2024-04-08 日全食食甚 18:17:15 UTC：NASA/GSFC Fred Espenak [eclipse diagram](https://eclipse.gsfc.nasa.gov/SEhistory/SEplot/SE2024Apr08T.pdf)。
- 2025-03-14 月全食食甚约 06:58:42 UTC：NASA/GSFC Fred Espenak [eclipse diagram](https://eclipse.gsfc.nasa.gov/LEplot/LEplot2001/LE2025Mar14T.pdf)。
- 3I/ATLAS 近日点采用本仓库 JPL SBDB 根数（`C_2025_N1`，JD 2460977.9338，约 2025-10-29 10:25 UTC，1.352 AU）。[NASA Science](https://science.nasa.gov/solar-system/comets/3i-atlas/) 将近日点描述为 10 月 30 日附近、约 1.4 AU。
- 本项目简化轨道在前两站给出的月球相对日地轴线偏移约 2300 km、2246 km，几何上能重演日食/月食，但不保证局地食带、食分、精确时刻或观测可见性。书签用来学习天体的相对位置，不用于精密天象预报。
