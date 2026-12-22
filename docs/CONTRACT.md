# 图层开发契约

目标：在 iPad Safari（WebGL2，触屏）上流畅运行的、从地球到可观测宇宙边缘（10⁷ → 10²⁷ 米）
连续缩放的宇宙模型。纯静态网站：原生 ES 模块 + `vendor/three.module.min.js`（r180），**没有构建步骤**，
运行时**不得请求任何外部网址**。界面与文案全部为简体中文（专名附英文）。

先读：`js/core/engine.js`、`js/core/frames.js`、`js/core/glsl.js`、`js/core/labels.js`、`js/layers/_example.js`。

## 坐标
太阳为原点；世界坐标 +X=银心，+Y=北银极，+Z=l 270°。数据文件**直接存世界坐标**。
Python 侧请照抄 `frames.js` 的矩阵：`gal=G·eq; world=(gx, gz, -gy)`。河外距离一律用共动距离
（Planck 2018，`comovingMpc(z)`）。

## 图层类
`js/layers/<id>.js` 默认导出一个类：

| 成员 | 说明 |
|---|---|
| `id` | 与文件名一致 |
| `unit` | 1 场景单位 = 多少米。引擎按 unit 从大到小依次绘制，层间清深度 |
| `range=[a,b,c,d]` | 以 log10(视距/米) 表示的梯形淡入淡出；或实现 `visibility(frame)→0..1`（有 `frame.logD` 与相机到太阳距离 `frame.logR`）|
| `origin` | 可选，图层原点的世界坐标（米） |
| `async load(engine)` | 用 `engine.loader.bin/json/texture`（路径如 `data/x.bin`）加载，物体挂到 `this.root`（单位：unit）。引擎令相机恒在 (0,0,0)，每帧设置 `root.position`（双精度）|
| `update(frame, camera3)` | 每帧；`this.fade` 是当前透明度，**必须乘进输出亮度**；点数按 `frame.quality.points`(0.3–1) 用 `setDrawRange` 截断 → 点必须预先随机打乱或按重要性排序 |
| `prepass(renderer, frame, camera3)` | 可选，渲染到自己的离屏目标（低分辨率体渲染等）。结束后不必恢复 RT |
| `clip(frame)→[near,far]` | 可选（场景单位）|
| `targets()` | 可点击/可搜索/带标签的目标数组 |
| `options` + `setOption(key,val)` | `[{key,label,type:'toggle'\|'range',default,min,max,step,hint}]`，UI 自动生成控件。隐藏内容=跳过绘制 |
| `pick(x,y,frame)→{target,px}` | 可选，命中非标签点云（CSS 像素；可用 `engine.project(米坐标)`）|

`frame`: `{t,dt,d,logD,logR,focus[3],cam[3],quat,jd,w,h,pr,fov,focal(设备像素),quality,target,flying}`，米制双精度。

目标对象：
```js
{ id:'m31', name:'仙女座星系', en:'Andromeda Galaxy', sub:'M31', alias:['M31','NGC 224'], kind:'galaxy',
  pos:[x,y,z] /*米*/ 或 (jd)=>[x,y,z],  radius: 米,
  show:[logDmin, logDmax],   // 标签显示的视距范围
  priority: 0..100,          // 标签避让优先级（地球/太阳/银河系≈95，普通 10–40）
  viewLogD, minD,            // 可选：前往时的视距、最近视距（米）
  approach: (jd)=>({yaw,pitch}), // 可选：前往时采用的观看角度（受光面、环面等）
  desc:'两三句有信息量的中文介绍', facts:[['距离','254 万光年'], …],
  origin:'observed'|'simulated'|'artistic' }   // 诚实标注数据性质
```
没有 `show` 的目标只可搜索。`name` ≤10 个汉字，`sub` 会显示在标签上，要短。

## 画面准则
- 输出是**线性 HDR**（半浮点 RT，加法混合），之后统一泛光 + ACES。稀疏处 0.05–0.3，主体 0.3–1，最亮核心 2–6。
  大量重叠点会累加：以截图为准调亮度，**黑要黑**，要有层次，不要雾蒙蒙一片，也不要整片过曝发白。
- 点精灵用 `glsl.js` 的 `pointPx()`，保证远处通量守恒、不闪烁。最小直径约 1.5–2 设备像素。
- 追求照片级/科研可视化质感，不要霓虹、不要彩虹色。颜色有物理依据（恒星色温、星系颜色、尘埃红化）。
- `transparent:true, depthWrite:false, blending:AdditiveBlending`；会遮挡别人的实体（行星）写深度。
- 与相邻尺度的图层自然衔接：交叉淡化区约 0.6–1 个数量级。

## 性能预算
**目标设备：iPad Pro 11 英寸 2025（M5，12GB 内存，2420×1668，CSS 1210×834 / 834×1210，DPR 2）。画质优先，按这台机器的能力做满**：
单帧点数总和 ≤ 300 万（每图层 ≤ 150 万）；体渲染步数可到 64–96，离屏 RT 可到 0.6–1 倍分辨率；贴图可到 8192 宽。
仍需：`frame.quality.points`(0.3–1) 与 `quality.scale` 降低时能平滑降级（自动画质兜底）；避免上千个大精灵同时铺满全屏；
不在每帧分配对象；几何/贴图一次上传。数据量化为 Int16/Uint8/Uint16，不要 JSON 存大数组。
首屏（太阳系+恒星）必需数据 ≤ 12MB，其余后台懒加载；全站合计 ≤ 100MB，单文件 ≤ 25MB。大贴图可先载 2K/4K 再换 8K。

## 数据
处理脚本放 `tools/data_<名>.py`（可重复运行；原始下载放各自 scratch 目录，不入库），产物放 `data/`、`textures/`。
每个来源在 `docs/SOURCES.<你的模块>.md` 写明：名称、网址、版本/日期、许可、做了哪些处理与近似。

## 调试与截图
`node tools/shot.mjs out.png "only=<层,层>&logd=21&yaw=0.6&pitch=0.4&target=<id>&ui=0&opt=层.键:1" 1024x768 1500`
多张用 `--batch list.json`（`[{out,q,size,wait,eval}]`，一次浏览器启动跑完）。机器只有 4 核且多人共用，
截图**必须**加锁：`flock /tmp/universe-chrome.lock node tools/shot.mjs …`。软件渲染很慢，这里的帧率不代表 iPad。
用 Read 工具亲眼看截图并迭代，直到好看为止。

## 协作边界
只改自己名下的文件。`js/core/`、`js/main.js`、`index.html`、`tools/shot.mjs`、本文件归主控；
需要改动时在最终报告里提出（或用 SendMessage 告诉主控）。不要 `git commit`，由主控统一提交。
