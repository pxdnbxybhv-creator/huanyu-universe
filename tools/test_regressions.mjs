#!/usr/bin/env node
// 独立于 WebGL 的定向回归测试：node tools/test_regressions.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import crypto from 'node:crypto';
import vm from 'node:vm';
import { spawnSync } from 'node:child_process';
import { Gestures } from '../js/core/gestures.js';
import { Offline } from '../js/ui/offline.js';
import { lightToEarth } from '../js/ui/format.js';
import { AU, LY } from '../js/core/frames.js';
import { SKY_EVENTS } from '../js/ui/content.js';
import { LunarOrbit, PlanetOrbit, ConicOrbit, norm, dot, cross } from '../js/layers/solar/ephem.js';

const root = new URL('../', import.meta.url);
const read = (p) => fs.readFileSync(new URL(p, root), 'utf8');
const close = (a, b, tol) => assert.ok(Math.abs(a - b) < tol, `${a} != ${b}`);
function check(name, fn) { return Promise.resolve().then(fn).then(() => console.log('✓', name)); }

// 使用实际 sw.js 和可控时钟，以免靠等五秒的时间竞态来测试。
await check('service worker：快速响应取消超时；慢响应保留离线回退', async () => {
  let now = 0, token = 0, timers = new Map(), deferred = null, cachePut = 0;
  const old = new Response('old'), requests = [];
  const ctx = vm.createContext({
    self: { registration: { scope: 'https://example.test/' }, addEventListener() {} },
    caches: { open: async () => ({ match: async () => old, put: async () => { cachePut++; } }) },
    URL, Date: { now: () => now }, setTimeout: (fn) => { const n = ++token; timers.set(n, fn); return n; }, clearTimeout: (n) => timers.delete(n),
    fetch: () => new Promise((resolve) => { deferred = resolve; }),
  });
  vm.runInContext(read('sw.js') + '\nglobalThis.serveTest = serve;', ctx);
  const begin = () => ctx.serveTest({ waitUntil(p) { requests.push(p); } }, { url: 'https://example.test/data.bin' });
  const flush = async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); };
  let p = begin(); await flush(); assert.equal(timers.size, 1);
  deferred(new Response('fresh')); assert.equal(await (await p).text(), 'fresh'); assert.equal(timers.size, 0);
  now = 7000; p = begin(); await flush(); assert.equal(timers.size, 1, '不能误判弱网');
  const f = timers.values().next().value; now += 5000; f(); assert.equal(await (await p).text(), 'old');
  deferred(new Response('background')); await Promise.all(requests); assert.equal(cachePut, 2); assert.equal(timers.size, 0);
});

await check('离线状态：必须存在规范化的首页缓存键', async () => {
  const set = [new URL('offline.json', root).href];
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { serviceWorker: {} } });
  globalThis.caches = {}; globalThis.isSecureContext = true;
  globalThis.localStorage = { getItem: () => 'v1' };
  let title = '';
  const self = { list: async () => ({ v: 'v1', files: [['index.html', 12], ['offline.json', 20]] }), cache: async () => ({ keys: async () => set.map((url) => ({ url })) }), el: {}, say(s) { title = s; } };
  await Offline.prototype.refresh.call(self); assert.equal(title, '下载全部以便离线观看');
  set.push(root.href); await Offline.prototype.refresh.call(self); assert.equal(title, '已可离线观看');
});

await check('离线清单：逐个文件长度、SHA-256、版权与来源文档', () => {
  const f = JSON.parse(read('offline.json'));
  assert.ok(/^huanyu-v/.test(f.cache));
  for (const name of ['index.html', 'LICENSE', 'vendor/three.LICENSE', 'docs/SOURCES.solar.md', 'docs/SOURCES.cosmicweb.md']) assert.ok(f.files.some(([p]) => p === name), name);
  for (const [p, n, hash] of f.files) {
    const b = fs.readFileSync(new URL(p, root)); assert.equal(b.byteLength, n, p); assert.equal(crypto.createHash('sha256').update(b).digest('hex'), hash, p);
  }
});
await check('离线包：校验/存储失败不标记已完整，全部成功才标记版本', async () => {
  const bytes = new Uint8Array([1, 2]), sha = crypto.createHash('sha256').update(bytes).digest('hex');
  const L = { cache: 'huanyu-v1', v: 'verified', files: [['index.html', 2, sha]] };
  let marked = null, writes = 0, report = '', requested;
  globalThis.localStorage = { setItem: (k, v) => { marked = v; } };
  globalThis.fetch = async (url, opt) => { requested = opt; return new Response(bytes); };
  const self = { L, cache: async () => ({ put: async () => { writes++; } }), say(s) { report = s; }, refresh() {} };
  self.L = { ...L, files: [['index.html', 2, 'wrong']] }; await Offline.prototype.start.call(self);
  assert.equal(marked, null); assert.equal(writes, 0); assert.match(report, /没有下载成功/);
  self.L = L; self.cache = async () => ({ put: async () => { throw new Error('quota'); } }); await Offline.prototype.start.call(self);
  assert.equal(marked, null); assert.match(report, /没有下载成功/);
  self.cache = async () => ({ put: async () => { writes++; } }); await Offline.prototype.start.call(self);
  assert.equal(marked, 'verified'); assert.equal(writes, 1);
  assert.equal(requested.headers['X-Huanyu-Offline'], '1');
});

await check('渲染调度：静止初始视角正常省电，拖动尺度尺唤醒', () => {
  let now = 0, queue = [], steps = 0;
  class Empty {}
  class Camera { constructor() { this.logD = 7.4; this.vy = this.vp = this.vz = 0; } minLogD() { return 3; } cancel() {} stopInertia() {} }
  const ctx = vm.createContext({
    THREE: { WebGLRenderer: class { constructor() { this.info = {}; this.debug = {}; } }, PerspectiveCamera: Empty, LinearSRGBColorSpace: 1, NoToneMapping: 0 },
    Post: Empty, Loader: Empty, Labels: Empty, Gestures: Empty, CosmicCamera: Camera,
    LOGD_MAX: 28, clamp: (v, a, b) => Math.max(a, Math.min(b, v)), jdNow: () => 0,
    location: { search: '' }, performance: { now: () => now },
    ResizeObserver: class { observe() {} }, document: { addEventListener() {} },
    requestAnimationFrame: (f) => queue.push(f),
  });
  const code = read('js/core/engine.js').replace(/^import .*$/gm, '').replace('export class Engine', 'class Engine');
  vm.runInContext(code + '\nglobalThis.Engine = Engine;', ctx);
  ctx.Engine.prototype.resize = () => {};
  const e = new ctx.Engine({ addEventListener() {} }, {});
  e.step = () => steps++;
  const frames = (n) => { const begin = steps; for (let i = 0; i < n; i++) { now += 16; queue.shift()(now); } return steps - begin; };
  e.start(); assert.equal(frames(8), 8);
  now = 5000; assert.equal(frames(8), 4);
  e.setLogD(8); assert.equal(frames(8), 8);
  now = 10000; assert.equal(frames(8), 4);
  e.cam.held = true; assert.equal(frames(8), 8);
});

await check('鼠标：仅左键轻点选择；右键、中键不触发；触摸保留', () => {
  globalThis.document = { addEventListener() {} }; globalThis.addEventListener = () => {};
  const el = { style: {}, addEventListener() {}, setPointerCapture() {} };
  const cam = { held: false, stopInertia() {} }; let taps = 0, doubles = 0;
  const g = new Gestures(el, cam, { tap: () => taps++, doubleTap: () => doubles++ });
  const tap = (button, pointerType = 'mouse') => { const e = { pointerId: 1, pointerType, button, clientX: 10, clientY: 15, isPrimary: true }; g.down(e); g.up({ ...e, type: 'pointerup' }); };
  tap(2); tap(1); assert.equal(taps + doubles, 0);
  g.lastTap = -Infinity; tap(0); assert.equal(taps, 1);
  g.lastTap = -Infinity; tap(0, 'touch'); assert.equal(taps, 2);
});

await check('文件加载：完整读取、并发总进度、失败时释放 pending', async () => {
  const src = read('js/core/loader.js').replace("import * as THREE from 'three';", '').replace('import.meta.url', JSON.stringify('https://example.test/js/core/loader.js')).replace('export class Loader', 'class Loader');
  const b = Uint8Array.from([1, 2, 3, 4]).buffer;
  let fetcher = async () => ({ ok: true, headers: { get: () => '4' }, arrayBuffer: async () => b, body: { getReader: () => assert.fail('不应再读 JS 分块') } });
  const ctx = vm.createContext({ URL, THREE: { ImageBitmapLoader: class {} }, fetch: (...a) => fetcher(...a) });
  vm.runInContext(src + '\nglobalThis.Loader = Loader;', ctx);
  const l = new ctx.Loader(), history = []; l.onprogress = (v) => history.push(v);
  const pending = [];
  fetcher = async () => ({ ok: true, headers: { get: () => '4' }, arrayBuffer: () => new Promise((resolve, reject) => pending.push({ resolve, reject })) });
  const p1 = l.bin('a.bin', 4), p2 = l.bin('b.bin', 4), rejected = assert.rejects(p2, /body abort/);
  for (let i = 0; i < 8; i++) await Promise.resolve();
  assert.equal(l.progress().pending, 2); assert.equal(l.progress().total, 8);
  pending[0].resolve(b); assert.equal(await p1, b); assert.equal(l.progress().pending, 1); assert.equal(l.progress().got, 4);
  pending[1].reject(new Error('body abort')); await rejected; assert.equal(l.progress().pending, 0);
  fetcher = async () => ({ ok: true, headers: { get: () => '4' }, arrayBuffer: async () => b });
  assert.equal(await l.bin('b.bin', 4), b); assert.equal(l.progress().pending, 0); assert.equal(l.progress().ratio, 1);
  assert.ok(history.some((v) => v.pending === 2 && v.total === 8));
});

await check('光行时：日地 499 秒；仙女座约 250 万年；共动距离不能直接除光速', () => {
  close(lightToEarth(AU), 499, 1); close(lightToEarth(2.5e6 * LY) / 31557600, 2.5e6, 25);
  const t = lightToEarth(10e9 * LY) / 31557600; assert.ok(t > 5e9 && t < 10e9);
  assert.equal(lightToEarth(0), null);
  for (let d = 19e6; d < 41e6; d += 1e5) assert.ok(lightToEarth(d * LY) < lightToEarth((d + 1e5) * LY));
});

await check('书签：日地月相对几何与 3I/ATLAS 近日点符合当前轨道模型', () => {
  for (const [i, v] of SKY_EVENTS.slice(0, 2).entries()) {
    const e = new PlanetOrbit('earth').pos(v.jd), m = new LunarOrbit().pos(v.jd);
    const align = dot(norm(e), norm(m)); assert.ok(i === 0 ? align < -.999 : align > .999);
    assert.ok(Math.hypot(...cross(norm(e), m)) * AU / 1e3 < 3000);
  }
  const a = JSON.parse(read('data/solar_elements.json')).small.C_2025_N1;
  close(SKY_EVENTS[2].jd, a[5], 1e-8); close(Math.hypot(...new ConicOrbit(a).pos(a[5])), 1.35, .01);
});

await check('CMB：缺少 Planck 时明确报错，不默认 WMAP', () => {
  const p = spawnSync('python', [new URL('tools/data_cmb.py', root).pathname, root.pathname], { encoding: 'utf8' });
  assert.equal(p.status, 2); assert.match(p.stderr, /缺少完整 Planck/); assert.match(p.stderr, /不会使用 WMAP/);
});
