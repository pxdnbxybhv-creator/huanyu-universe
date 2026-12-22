#!/usr/bin/env node
// 界面自测：node tools/test_ui.mjs [only=层,层]   默认用占位图层 _example，约 40 秒；换成真实图层会因软件渲染而慢几倍。
// 请加锁运行：flock /tmp/universe-chrome.lock node tools/test_ui.mjs
import { serve, launch } from './shot.mjs';

const only = process.argv[2]?.replace(/^only=/, '') ?? '_example';
const srv = await serve(), br = await launch(); let bad = 0; const errs = [];
const ok = (name, pass, info = '') => { if (!pass) bad++; console.log(`${pass ? '通过' : '失败'}  ${name}${info === '' ? '' : `  (${info})`}`); };

async function open(q, w, h, extra = {}) {
  const cx = await br.newContext({ viewport: { width: w, height: h }, hasTouch: true, deviceScaleFactor: 1, ...extra }), pg = await cx.newPage();
  pg.on('pageerror', (e) => errs.push(e.message)); pg.on('console', (m) => { if (m.type() === 'error' && !/404|GPU/.test(m.text())) errs.push(m.text().slice(0, 300)); });
  await pg.goto(`${srv.url}?${q}`); await pg.waitForFunction('window.__ready && window.__ui', null, { timeout: 90000 });
  const cdp = await cx.newCDPSession(pg), T = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y], id) => ({ x, y, id })) });
  pg.tap2 = async (x, y) => { await T('touchStart', [[x, y]]); await T('touchEnd', []); };
  pg.dragT = async (x0, y0, x1, y1, n = 8) => { await T('touchStart', [[x0, y0]]); for (let i = 1; i <= n; i++) { await T('touchMove', [[x0 + ((x1 - x0) * i) / n, y0 + ((y1 - y0) * i) / n]]); await pg.waitForTimeout(30); } await T('touchEnd', []); };
  pg.box = (s) => pg.evaluate((q) => { const r = document.querySelector(q)?.getBoundingClientRect(); return r && { x: r.x, y: r.y, w: r.width, h: r.height, cx: r.x + r.width / 2, cy: r.y + r.height / 2 }; }, s);
  pg.wait = (f, t = 8000) => pg.waitForFunction(f, null, { timeout: t }).then(() => true, () => false);
  return pg;
}
const V = (pg, js) => pg.evaluate(js);

// —— 1. iPad 横屏：尺度尺、选中、卡片、沉浸 ——
let p = await open(`only=${only}&intro=0`, 1194, 834);
await p.waitForTimeout(400);
{
  await V(p, 'engine.setLogD(18.4)'); await p.waitForTimeout(300);
  const r = await p.box('#ruler'), x = r.x + r.w - 20, y = await V(p, '__ui.ruler.py(engine.cam.logD)') + r.y, a = await V(p, 'engine.cam.logD');
  await p.dragT(x, y, x, y - 120); await p.waitForTimeout(500); const b = await V(p, 'engine.cam.logD'), want = a + (120 / r.h) * 20.87;
  ok('拖动尺度尺改变尺度，且跟手', Math.abs(b - want) < 0.12, `${a.toFixed(2)} → ${b.toFixed(2)}，期望 ${want.toFixed(2)}`);
  const s = await p.box('.st:nth-of-type(7)') ?? null, l = await V(p, `(()=>{const b=[...document.querySelectorAll('.st')].find(b=>b.textContent==='银河系').getBoundingClientRect();return [b.x+b.width/2,b.y+b.height/2]})()`);
  await p.tap2(...l); ok('点驿站飞过去', await p.wait('engine.cam.flight===null && Math.abs(engine.cam.logD-21.15)<0.3', 12000), (await V(p, 'engine.cam.logD')).toFixed(2));
}
{
  // 选一个屏幕中部、没有被界面盖住的标签，点它
  await V(p, `(()=>{const t=[...engine.targets.values()].filter(t=>t.show&&(!t.visible||t.visible(engine.frame))).sort((a,b)=>(b.priority??0)-(a.priority??0))[0]; engine.cam.cancel(); engine.cam.target=t; engine.cam.pan=[0,0,0]; engine.cam.logD=(t.show[0]+t.show[1])/2})()`);
  await p.waitForTimeout(1200); const q = await V(p, `(()=>{for(const [id,el] of engine.labels.shown){const r=el.children[1].getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;if(x>400&&x<1000&&y>140&&y<690)return {id,x,y}}})()`), id = q?.id;
  await p.tap2(q.x, q.y); await p.waitForTimeout(600); const c = await p.box('#card.on');
  ok('轻点目标出现信息卡', !!c && (await V(p, 'engine.selected?.id')) === id, id); ok('横屏信息卡不遮住画面中心', c && c.x + c.w < 1194 * 0.42);
  await p.tap2(q.x + 330, 700); await p.waitForTimeout(500); ok('点空白处收起', !(await V(p, 'engine.selected')) || (await V(p, 'engine.selected.id')) !== id);
}
{
  await V(p, 'document.activeElement.blur()'); const m = await V(p, `(()=>{const b=[...document.querySelectorAll('#menu button')].at(-1).getBoundingClientRect();return [b.x+b.width/2,b.y+b.height/2]})()`);
  await p.tap2(...m); await p.waitForTimeout(700); const hid = await V(p, `getComputedStyle(document.querySelector('#ruler')).visibility==='hidden'`);
  await p.dragT(500, 500, 560, 520); await p.waitForTimeout(200); const still = await V(p, '__ui.immersive');
  await p.tap2(600, 420); await p.waitForTimeout(700); ok('隐藏界面 → 拖动不打扰 → 轻点恢复', hid && still && !(await V(p, '__ui.immersive')) && (await V(p, `getComputedStyle(document.querySelector('#ruler')).visibility==='visible'`)));
}
{
  await V(p, `__ui.openPanel('catalog')`); await p.waitForTimeout(500); const n = await V(p, `document.querySelectorAll('.row').length`), first = await V(p, `document.querySelector('.row b')?.textContent`);
  await p.fill('.search input', first ?? ''); await p.waitForTimeout(200); const hit = await V(p, `document.querySelector('.row b')?.textContent`);
  await p.fill('.search input', '不存在的天体'); const none = await V(p, `!!document.querySelector('.list .note')`); await p.fill('.search input', first ?? '');
  await p.click('.row'); await p.waitForTimeout(400); ok('目录与搜索', n > 0 && hit === first && none && !!(await V(p, 'engine.selected')) && !(await V(p, '__ui.panelOpen')), `${n} 项，搜“${first}”`);
  await V(p, `__ui.openPanel('settings')`); await p.waitForTimeout(400); const sw = await V(p, `(()=>{const b=[...document.querySelectorAll('.set[role=switch]')][0];const a=engine.labels.enabled;b.click();const r=a!==engine.labels.enabled;b.click();return r})()`);
  ok('设置开关', sw, `${await V(p, `document.querySelectorAll('.set,.rng').length`)} 项`); await V(p, '__ui.closePanel()');
}
// —— 2. 导览 ——
{
  await V(p, '__ui.tour.start(0)'); ok('导览到达第一站', await p.wait(`__ui.tour.phase==='dwell'`, 15000), await V(p, '__ui.tour.t.textContent'));
  await p.click('#tour [aria-label="下一站"]'); await p.waitForTimeout(300); ok('下一站', (await V(p, '__ui.tour.i')) === 1);
  await p.dragT(500, 300, 580, 330); await p.waitForTimeout(300); ok('手势打断并暂停', !(await V(p, '__ui.tour.playing')) && !(await V(p, 'engine.cam.flight')) && (await V(p, '__ui.touring')));
  await p.click('#tour .big'); await p.waitForTimeout(300); ok('继续：飞回这一站', (await V(p, '__ui.tour.playing')) && !!(await V(p, '!!engine.cam.flight||__ui.tour.phase==="dwell"')));
  await V(p, '__ui.tour.go(99)'); await p.waitForTimeout(600); ok('最后一站之后自动结束', !(await V(p, '__ui.touring')) && (await V(p, 'document.querySelector("#tour").hidden')));
}
await p.context().close();

// —— 3. 窄屏：开场、手势提示、抽屉 ——
p = await open('only=_example&intro=1', 375, 834);
{
  ok('开场就绪后可进入', await p.wait('__ui.intro.can', 30000)); await p.waitForTimeout(1200); await p.click('#intro .ghost'); ok('首次进入有手势提示', await p.wait('__ui.hintEl', 4000));
  await p.click('#hints .act'); await p.waitForTimeout(500); ok('提示关闭且记住', !(await V(p, '__ui.hintEl')) && (await V(p, `localStorage.getItem('huanyu.hints')`)) === '1');
  await V(p, 'engine.cam.cancel();engine.select([...engine.targets.values()][0])'); await p.waitForTimeout(600); const c = await p.box('#card.on'), o = await V(p, 'document.documentElement.scrollWidth<=innerWidth');
  ok('窄屏为底部抽屉、无横向溢出', c && Math.abs(c.y + c.h - 834) < 2 && c.w === 375 && o, c && `高 ${c.h.toFixed(0)}`);
  await p.dragT(180, c.y + 30, 180, c.y + 150); await p.waitForTimeout(500); ok('下滑关闭抽屉', !(await V(p, 'engine.selected')));
  const small = await V(p, `[...document.querySelectorAll('#ui button')].filter(b=>b.offsetParent&&!b.closest('[hidden]')).map(b=>[b.textContent||b.getAttribute('aria-label'),b.offsetWidth,b.offsetHeight]).filter(([,w,h])=>w<40||h<42)`);
  ok('触控目标尺寸', !small.length, JSON.stringify(small));
}
await p.context().close();

// —— 4. 沙盒 iframe（无 service worker / localStorage）与“减少动态效果” ——
{
  const cx = await br.newContext({ viewport: { width: 800, height: 600 }, reducedMotion: 'reduce' }), g = await cx.newPage(); g.on('pageerror', (e) => errs.push('沙盒: ' + e.message));
  await g.route('**/sandbox.html', (r) => r.fulfill({ contentType: 'text/html', headers: { 'access-control-allow-origin': '*' }, body: `<iframe sandbox="allow-scripts" style="width:780px;height:580px" src="${srv.url}?only=_example&intro=0"></iframe>` }));
  await g.route((u) => u.href.startsWith(srv.url) && !u.href.includes('sandbox.html'), async (r) => { const s = await r.fetch(); r.fulfill({ response: s, headers: { ...s.headers(), 'access-control-allow-origin': '*' } }); });
  await g.goto(srv.url + 'sandbox.html'); const f = g.frames()[1]; const up = await f.waitForFunction('window.__ui', null, { timeout: 30000 }).then(() => true, () => false);
  ok('沙盒 iframe 中照常启动', up); if (up) { const T = await f.evaluate(`(()=>{__ui.nav.toStation({logD:21,ids:[]});return engine.cam.flight.T})()`); ok('减少动态效果：飞行缩短', T <= 0.6, `${T} 秒`); }
  await cx.close();
}
ok('没有脚本错误', !errs.length, errs.slice(0, 5).join(' | '));
await br.close(); srv.close(); console.log(bad ? `\n${bad} 项失败` : '\n全部通过'); process.exit(bad ? 1 : 0);
