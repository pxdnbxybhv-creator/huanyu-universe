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
loading.then(async () => {
  engine.cam.target ??= home();
  if (Q.has('jd')) engine.jd = num('jd');
  if (Q.has('target') || Q.has('logd')) {
    const t = engine.targets.get(Q.get('target')) ?? home(), c = engine.cam;
    c.target = t; c.logD = num('logd', engine.defaultLogD(t)); c.yaw = num('yaw', c.yaw); c.pitch = num('pitch', c.pitch);
  }
  for (const kv of (Q.get('opt') ?? '').split(',').filter(Boolean)) { const [l, k, v] = kv.split(/[.:]/); engine.setOption(l, k, v === '1' || v === 'true' ? true : v === '0' || v === 'false' ? false : isNaN(+v) ? v : +v); }
  if (Q.has('sel')) engine.select(Q.get('sel'));
  window.__ready = true;
});
