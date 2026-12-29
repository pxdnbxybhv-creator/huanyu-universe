#!/usr/bin/env node
// 全尺度冒烟测试（约 1 分钟）：flock /tmp/universe-chrome.lock node tools/test_smoke.mjs [选项]
//   --size 1210x834  --dpr 1  --only 层,层  --logd 7.4,21.2  --shots 目录  --json 文件  --mem（逐层内存表）  --lax（不模拟 Metal 的 pow）
// 依次停在各个尺度，断言：无页面/着色器/GL 错误；点数不超预算；HDR 目标里没有 NaN/Inf；画面不全黑、不大面积过曝。
// 严格模式（默认）模拟 iPad：ANGLE 的 Metal 后端把 pow 译成 powr，底数为负即 NaN；软件渲染器则会悄悄给出“正确”结果。
import fs from 'node:fs'; import path from 'node:path';
import { serve, launch } from './shot.mjs';

const argv = process.argv.slice(2), arg = (k, d) => { const i = argv.indexOf(`--${k}`); return i < 0 ? d : argv[i + 1]; };
const [W, H] = arg('size', '605x417').split('x').map(Number), DPR = +arg('dpr', 1), LAX = argv.includes('--lax'), SHOTS = arg('shots');
const BUDGET = { points: 3e6, calls: 260, dark: 0.0012, blown: 0.12, gpuMB: 1100 };   // 基准机：iPad Pro 11″ 2025（M5）
// [log10 视距, 目标] —— 目标缺省为太阳
const STOPS = [[7.4, 'earth'], [9, 'earth'], [11], [13], [15], [17], [18.5], [20.5, 'mw'], [21.2, 'mw'], [22, 'mw'], [23], [24.5], [25.5], [26.3], [27.1]];
const pick = arg('logd')?.split(',').map(Number), stops = pick ? pick.map((v) => STOPS.find((s) => s[0] === v) ?? [v]) : STOPS;

/** 在页面脚本之前注入：Metal 语义的 pow、显存计数、长任务 */
const hook = (lax) => {
  const P = WebGL2RenderingContext.prototype, src = P.shaderSource, M = (window.__mem = { tex: 0, buf: 0, rb: 0, peak: 0 });
  const NaNf = 'uintBitsToFloat(0x7fc00000u)', ty = ['float', 'vec2', 'vec3', 'vec4'];
  const lib = ty.map((t, i) => { const c = i ? [...'xyzw'].slice(0, i + 1).map((k) => `mtlp(a.${k},b.${k})`).join(',') : ''; return `highp ${t} mtlp(highp ${t} a,highp ${t} b){return ${i ? `${t}(${c})` : `a<0.?${NaNf}:pow(a,b)`};}`; }).join('\n');
  if (!lax) P.shaderSource = function (s, t) { if (/\bpow\s*\(/.test(t)) { const v = t.match(/^\s*#version[^\n]*\n/)?.[0] ?? ''; let r = t.slice(v.length); const ext = r.match(/^(?:\s*#extension[^\n]*\n)*/)[0]; r = r.slice(ext.length); t = `${v}${ext}${lib}\n#define pow(a,b) mtlp(a,b)\n${r}`; } return src.call(this, s, t); };
  const bpp = (f) => ({ [0x8229]: 1, [0x822b]: 2, [0x8051]: 3, [0x8058]: 4, [0x8c43]: 4, [0x8c41]: 3, [0x881a]: 8, [0x8814]: 16, [0x822d]: 2, [0x822f]: 4, [0x822e]: 4, [0x8230]: 8, [0x8c3a]: 4, [0x81a6]: 4, [0x81a5]: 2, [0x88f0]: 4, [0x8cac]: 4, [0x1908]: 4, [0x1907]: 3 })[f] ?? 4;
  const cur = {}, wrap = (n, f) => { const o = P[n]; P[n] = function (...a) { const r = o.apply(this, a); try { f(this, a, r); } catch { /* 计数失败不影响测试 */ } return r; }; };
  const put = (o, kind, b) => { if (!o) return; M[kind] += b - (o.__b ?? 0); o.__b = b; o.__k = kind; M.peak = Math.max(M.peak, M.tex + M.buf + M.rb); };
  wrap('bindTexture', (g, a) => { cur[a[0]] = a[1]; }); wrap('bindBuffer', (g, a) => { cur[a[0]] = a[1]; }); wrap('bindRenderbuffer', (g, a) => { cur.rb = a[1]; });
  const mip = (l, w, h, d = 1) => { let s = 0; for (let i = 0; i < l; i++) s += Math.max(1, w >> i) * Math.max(1, h >> i) * Math.max(1, d >> i); return s; };
  wrap('texStorage2D', (g, a) => put(cur[a[0]], 'tex', mip(a[1], a[3], a[4]) * bpp(a[2]) * (a[0] === g.TEXTURE_CUBE_MAP ? 6 : 1)));
  wrap('texStorage3D', (g, a) => put(cur[a[0]], 'tex', mip(a[1], a[3], a[4], a[0] === g.TEXTURE_2D_ARRAY ? 1 : a[5]) * (a[0] === g.TEXTURE_2D_ARRAY ? a[5] : 1) * bpp(a[2])));
  wrap('texImage2D', (g, a) => { if (a.length >= 8 && !a[1] && typeof a[3] === 'number') put(cur[a[0]], 'tex', a[3] * a[4] * bpp(a[2])); });
  wrap('bufferData', (g, a) => put(cur[a[0]], 'buf', a[1]?.byteLength ?? a[1] ?? 0));
  wrap('renderbufferStorage', (g, a) => put(cur.rb, 'rb', a[2] * a[3] * bpp(a[1]))); wrap('renderbufferStorageMultisample', (g, a) => put(cur.rb, 'rb', Math.max(1, a[1]) * a[3] * a[4] * bpp(a[2])));
  for (const n of ['deleteTexture', 'deleteBuffer', 'deleteRenderbuffer']) wrap(n, (g, a) => { if (a[0]?.__k) put(a[0], a[0].__k, 0); });
  window.__long = []; try { new PerformanceObserver((l) => l.getEntries().forEach((e) => window.__long.push([Math.round(e.startTime), Math.round(e.duration)]))).observe({ type: 'longtask', buffered: true }); } catch { /* Safari 没有 longtask */ }
};

/** 在页面里：停在某尺度，手动推进几帧，读回 HDR 与画面统计 */
const visit = async ({ logD, id, steps, allowMissing }) => {
  const e = window.engine, c = e.cam, gl = e.renderer.getContext(); e.running = false; if (e.quality.mode !== 'high') e.setQuality('high');
  c.cancel(); c.stopInertia(); c.pan = [0, 0, 0]; const t = e.targets.get(id); if (!t && !allowMissing) throw new Error(`尺度 ${logD} 缺少真实导航目标 ${id}`); c.target = t ?? c.target ?? null; c.logD = logD; c.yaw = 0.6; c.pitch = 0.45; c.roll = 0;
  let now = window.__now ?? performance.now(); const t0 = performance.now();
  for (let i = 0; i < steps; i++) { now += 100; e.last = now - 100; e.step(now); await new Promise((r) => setTimeout(r, i < 2 ? 60 : 0)); }   // 每步 0.1 秒：淡入与分帧生成都来得及
  now += 100; e.last = now - 100; e.step(now); window.__now = now;
  const cv = document.createElement('canvas'); cv.width = 320; cv.height = 220; const x = cv.getContext('2d', { willReadFrequently: true }); x.drawImage(e.canvas, 0, 0, 320, 220);
  const px = x.getImageData(0, 0, 320, 220).data; let sum = 0, blown = 0, lit = 0; const n = px.length / 4;
  for (let i = 0; i < px.length; i += 4) { const l = (0.2126 * px[i] + 0.7152 * px[i + 1] + 0.0722 * px[i + 2]) / 255; sum += l; if (l > 0.94) blown++; if (l > 0.03) lit++; }
  const scan = (rt) => { // 半浮点指数位全 1 即 NaN / Inf
    const w = rt.width, h = rt.height, b = new Uint16Array(w * h * 4); e.renderer.readRenderTargetPixels(rt, 0, 0, w, h, b); let bad = 0, at = null, max = 0;
    for (let i = 0; i < b.length; i++) { const v = b[i] & 0x7fff; if (v >= 0x7c00) { bad++; at ??= [(i >> 2) % w, Math.floor((i >> 2) / w), 'rgba'[i & 3], (v & 0x3ff) ? 'NaN' : 'Inf']; } else if (v > max) max = v; }
    return { bad, at, max: (1 + (max & 1023) / 1024) * 2 ** ((max >> 10) - 15) };
  };
  const hdr = scan(e.post.main), bloom = scan(e.post.levels.at(-1)), errs = []; let er; while ((er = gl.getError()) && errs.length < 8) errs.push('0x' + er.toString(16));
  const bad = e.renderer.info.programs.filter((p) => p.program && !gl.getProgramParameter(p.program, gl.LINK_STATUS)).length, i = e.renderer.info.render;
  return { logD, targetId: c.target?.id, actualLogD: c.logD, points: i.points, tris: i.triangles, calls: i.calls, mean: sum / n, blown: blown / n, lit: lit / n, hdr, bloom, errs, badPrograms: bad, programs: e.renderer.info.programs.length, ms: Math.round(performance.now() - t0), layers: e.layers.filter((l) => l.fade > 0.002).map((l) => l.id), mem: { ...window.__mem } };
};

/** 在页面里：沿对象图找出每个图层持有的几何、贴图、渲染目标与类型化数组（字节） */
const memory = () => {
  const seen = new Set(), out = {}, big = [];
  const bpt = (t) => (t.type === 1016 ? 2 : t.type === 1015 ? 4 : 1) * ({ 1028: 1, 1030: 2 }[t.format] ?? 4), tex = (t) => { const i = t.image ?? {}, n = (i.width ?? 1) * (i.height ?? 1) * (i.depth ?? 1) * bpt(t); return t.generateMipmaps ? (i.depth > 1 ? n * 8 / 7 : n * 4 / 3) : n; };
  for (const l of window.engine.layers) {
    const o = out[l.id] = { 顶点: 0, 贴图: 0, 离屏: 0, JS数组: 0 };
    const queue = [l], next = (v) => { if (v && typeof v === 'object' && !seen.has(v)) { seen.add(v); queue.push(v); } };
    while (queue.length) {
      const v = queue.shift(); if (v === window.engine || v === window.engine.loader || v === window.engine.renderer || v instanceof Node || (v !== l && window.engine.layers.includes(v))) continue;
      if (ArrayBuffer.isView(v)) { const b = v.buffer; if (!seen.has(b)) { seen.add(b); o.JS数组 += b.byteLength; } }
      else if (v.isRenderTarget) { o.离屏 += tex(v.texture); seen.add(v.texture); }
      else if (v.isTexture) { const n = tex(v); o.贴图 += n; if (n > 15e6) big.push(`${l.id} 贴图 ${v.image?.width}×${v.image?.height}${v.image?.depth > 1 ? '×' + v.image.depth : ''} ${(n / 1048576).toFixed(0)}MB`); next(v.image?.data); }
      else if (v.isBufferAttribute || v.isInterleavedBuffer) { if (v.array) { o.顶点 += v.array.byteLength; next(v.array); } }
      else if (v instanceof Map || v instanceof Set) v.forEach(next);
      else if (Array.isArray(v)) { if (v.length < 5000) v.forEach(next); }
      else Object.values(v).forEach(next);
    }
  }
  return { out, big };
};

const srv = await serve(), br = await launch(), rows = [], fail = [];
try {
  const pg = await br.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: DPR }), log = new Set();
  pg.on('console', (m) => { if (['error', 'warning'].includes(m.type()) && !/GPU stall|swiftshader|willReadFrequently|KHR_parallel_shader_compile/i.test(m.text())) log.add(`[${m.type()}] ${m.text().slice(0, 700)}`); });
  pg.on('pageerror', (e) => log.add(`[pageerror] ${e.stack?.slice(0, 700)}`)); pg.on('requestfailed', (r) => log.add(`[failed] ${r.url()}: ${r.failure()?.errorText ?? 'unknown'}`));
  pg.on('response', (r) => { if (r.status() >= 400 && !/favicon/.test(r.url())) log.add(`[${r.status()}] ${r.url()}`); });
  await pg.addInitScript(hook, LAX);
  const t0 = Date.now(); await pg.goto(`${srv.url}?ui=0${arg('only') ? `&only=${arg('only')}` : ''}`); await pg.waitForFunction('window.__ready', null, { timeout: 90000 });
  await pg.evaluate(() => { window.engine.running = false; }); await pg.waitForTimeout(1500);   // 后台数据（巡天等）再等一会
  const boot = await pg.evaluate('({err:__errors,long:__long.filter(x=>x[1]>200),targets:engine.targets.size,layers:engine.layers.map(l=>l.id)})');
  console.log(`载入 ${Date.now() - t0}ms  图层 ${boot.layers.join(' ')}  目标 ${boot.targets}  >200ms 长任务 ${boot.long.length} 个，最长 ${Math.max(0, ...boot.long.map((x) => x[1]))}ms（软件渲染，仅供参考）`);
  boot.err.forEach((e) => fail.push(`图层错误 ${e.slice(0, 400)}`));
  for (const [logD, id] of stops) {
    const r = await pg.evaluate(visit, { logD, id: id ?? 'sun', steps: 3, allowMissing: !!arg('only') }); rows.push(r);
    if (SHOTS) { fs.mkdirSync(SHOTS, { recursive: true }); await pg.screenshot({ path: path.join(SHOTS, `d${logD}.png`) }); }
    const f = (ok, m) => { if (!ok) fail.push(`logD ${logD}: ${m}`); };
    if (!arg('only')) { f(r.targetId === (id ?? 'sun'), `目标 ${r.targetId} 并非 ${id ?? 'sun'}`); f(Math.abs(r.actualLogD - logD) < .03, `实际视距 ${r.actualLogD} 与要求不符`); }
    f(!r.errs.length, `GL 错误 ${r.errs}`); f(!r.badPrograms, `${r.badPrograms} 个着色器程序链接失败`);
    f(r.points <= BUDGET.points, `点数 ${r.points} 超出预算 ${BUDGET.points}`); f(r.calls <= BUDGET.calls, `绘制调用 ${r.calls} 过多`);
    f(!r.hdr.bad, `HDR 目标有 ${r.hdr.bad} 个 NaN/Inf 分量，首个在 ${r.hdr.at}`); f(!r.bloom.bad, `泛光最末级被 NaN/Inf 污染（${r.bloom.bad}）→ 真机整屏发黑`);
    f(r.mean > BUDGET.dark && r.lit > 0.001, `画面几乎全黑（均值 ${r.mean.toFixed(4)}）`); f(r.blown < BUDGET.blown, `过曝面积 ${(r.blown * 100).toFixed(1)}%`);
    console.log(`logD ${String(logD).padEnd(5)} 点 ${(r.points / 1e3).toFixed(0).padStart(4)}k  三角 ${(r.tris / 1e3).toFixed(0).padStart(4)}k  调用 ${String(r.calls).padStart(3)}  亮度 ${r.mean.toFixed(3)}  亮区 ${(r.lit * 100).toFixed(0).padStart(3)}%  过曝 ${(r.blown * 100).toFixed(1)}%  HDR峰 ${r.hdr.max.toPrecision(3)}  NaN ${r.hdr.bad}  显存 ${((r.mem.tex + r.mem.buf + r.mem.rb) / 1048576).toFixed(0)}MB  ${r.ms}ms  ${r.layers.join('+')}`);
  }
  const m = rows.at(-1)?.mem; if (m) { const MB = (x) => (x / 1048576).toFixed(0); console.log(`WebGL 分配：贴图 ${MB(m.tex)}  顶点 ${MB(m.buf)}  渲染缓冲 ${MB(m.rb)}  峰值 ${MB(m.peak)} MB（画布 ${W}×${H}@${DPR}）`); if (m.peak / 1048576 > BUDGET.gpuMB) fail.push(`WebGL 分配峰值 ${MB(m.peak)} MB 超出 ${BUDGET.gpuMB} MB`); }
  if (argv.includes('--mem')) {
    const q = await pg.evaluate(memory), MB = (x) => (x / 1048576).toFixed(1).padStart(7); console.log('逐层内存（MB；离屏按当前画布）'); for (const [k, v] of Object.entries(q.out)) console.log(`  ${k.padEnd(11)}${Object.entries(v).map(([a, b]) => `${a}${MB(b)}`).join('  ')}`); q.big.forEach((b) => console.log('   ', b));
  }
  for (const l of log) { if (/\[(error|pageerror|failed|\d+)\]/.test(l) || /WebGL|GL_|shader/i.test(l)) fail.push(l); else console.log('  ', l); }
  if (arg('json')) fs.writeFileSync(arg('json'), JSON.stringify({ boot, rows }, null, 1));
} catch (e) { fail.push(`测试中断：${e.message.slice(0, 600)}`); }
await br.close(); srv.close();
if (fail.length) { console.log(`\n✗ ${fail.length} 项未通过`); fail.forEach((f) => console.log('  ✗', f)); process.exit(1); }
console.log('\n✓ 全部通过'); process.exit(0);
