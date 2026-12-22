import { Engine } from './core/engine.js';

// 从外到内；顺序只影响加载先后。
const LAYERS = ['solar', 'stars', 'milkyway', 'localgroup', 'galaxies', 'cosmicweb', 'horizon'];

const Q = new URLSearchParams(location.search);          // 调试参数，见 docs/CONTRACT.md
const engine = new Engine(document.getElementById('gl'), document.getElementById('labels'));
window.engine = engine;

const names = Q.has('only') ? Q.get('only').split(',').filter(Boolean) : LAYERS;
const errors = window.__errors = [];
const loading = Promise.all(names.map(async (n) => {
  try { const m = await import(`./layers/${n}.js`); await engine.addLayer(new m.default()); }
  catch (e) { errors.push(`${n}: ${e.stack || e}`); console.error('图层加载失败', n, e); }
}));

const home = () => engine.targets.get('earth') ?? { id: 'origin', name: '太阳系', pos: [0, 0, 0], radius: 7e8, minD: 2e6 };
const num = (k, d) => (Q.has(k) ? +Q.get(k) : d);

if (Q.get('ui') !== '0') {
  import('./ui/ui.js').then((m) => m.start(engine, loading)).catch((e) => { errors.push(`ui: ${e.stack || e}`); console.error(e); });
}
engine.start();

// iPadOS 在后台可能回收 WebGL 上下文；恢复后带着当前视角重新载入最稳妥。
const SAVE = 'huanyu.resume';
const save = () => { const c = engine.cam; sessionStorage.setItem(SAVE, JSON.stringify({ at: Date.now(), target: c.target?.id, logD: c.logD, yaw: c.yaw, pitch: c.pitch })); };
const relaunch = () => {
  let loop = true; try { const old = JSON.parse(sessionStorage.getItem(SAVE) ?? 'null'); loop = !!old && Date.now() - old.at < 30000; save(); } catch { /* 沙盒里没有存储：不敢自动重载，交给用户 */ }
  if (!loop) return location.reload();
  if (document.getElementById('lost')) return;                                 // 半分钟内反复丢失：别陷入重载循环，也别留一块黑屏
  const b = document.createElement('button'); b.id = 'lost'; b.textContent = '图形内存被系统回收了，轻点重新载入'; b.onclick = () => location.reload();
  b.style.cssText = 'position:fixed;inset:0;margin:auto;width:300px;height:56px;z-index:99;background:#ece8df;color:#0b0b0c;border-radius:2px;pointer-events:auto'; document.body.appendChild(b);
};
engine.on('contextrestored', relaunch);
// Safari 有时只报丢失、从不恢复（尤其在后台被回收后）：回到前台 3 秒仍没恢复就自己来
let gone = false, lt; const arm = () => { clearTimeout(lt); if (gone && !document.hidden) lt = setTimeout(relaunch, 3000); };
engine.canvas.addEventListener('webglcontextlost', () => { gone = true; arm(); }); document.addEventListener('visibilitychange', arm);
if (Q.get('fps') === '1') {
  const el = document.createElement('pre'); el.style.cssText = 'position:fixed;right:12px;bottom:12px;margin:0;font:12px/1.4 ui-monospace,monospace;color:#fff;pointer-events:none;z-index:99';
  document.body.appendChild(el);
  engine.on('state', () => { const i = engine.renderer.info.render, q = engine.quality; el.textContent = `${(1000 / engine.ema).toFixed(0)} fps  ×${engine.pr.toFixed(2)}  点 ${(i.points / 1e3) | 0}k  三角 ${(i.triangles / 1e3) | 0}k  调用 ${i.calls}  点数比 ${q.points.toFixed(2)}`; });
}
loading.then(async () => {
  if (!engine.cam.target) { const t = engine.cam.target = home(); engine.cam.logD = engine.defaultLogD(t); Object.assign(engine.cam, t.approach?.(engine.jd)); }
  if (Q.has('jd')) engine.jd = num('jd');
  if (Q.has('target') || Q.has('logd')) {
    const t = engine.targets.get(Q.get('target')) ?? home(), c = engine.cam;
    c.target = t; c.logD = num('logd', engine.defaultLogD(t)); if (Q.has('target')) Object.assign(c, t.approach?.(engine.jd)); c.yaw = num('yaw', c.yaw); c.pitch = num('pitch', c.pitch);
  }
  for (const kv of (Q.get('opt') ?? '').split(',').filter(Boolean)) { const [, l, k, v] = kv.match(/^([^.]+)\.([^:]+):(.*)$/) ?? []; engine.setOption(l, k, v === '1' || v === 'true' ? true : v === '0' || v === 'false' ? false : isNaN(+v) ? v : +v); }
  if (Q.has('sel')) engine.select(Q.get('sel'));
  try {
    const v = JSON.parse(sessionStorage.getItem(SAVE) ?? 'null');
    if (v?.logD && Date.now() - v.at < 60000 && !Q.has('target')) { const c = engine.cam; c.target = engine.targets.get(v.target) ?? home(); c.logD = v.logD; c.yaw = v.yaw; c.pitch = v.pitch; engine.resumed = true; }
  } catch { /* 沙盒内可能没有 sessionStorage */ }
  window.__ready = true;
});
