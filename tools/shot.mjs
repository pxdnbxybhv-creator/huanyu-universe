#!/usr/bin/env node
// 截图 / 冒烟测试：node tools/shot.mjs out.png "only=stars&logd=18&ui=0" [宽x高] [等待毫秒]
// 多组：node tools/shot.mjs --batch list.json   （[{out, q, size, wait}]，同一浏览器内依次执行）
import { createRequire } from 'node:module';
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
const require = createRequire(import.meta.url);
let pw; try { pw = require('playwright'); } catch { pw = require('/opt/node22/lib/node_modules/playwright'); }
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MIME = { html: 'text/html', js: 'text/javascript', mjs: 'text/javascript', css: 'text/css', json: 'application/json', jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp', svg: 'image/svg+xml', webmanifest: 'application/manifest+json' };
export const serve = () => new Promise((ok) => { const s = http.createServer((q, r) => {
  const p = path.join(ROOT, decodeURIComponent(new URL(q.url, 'http://x').pathname)), f = p.endsWith('/') ? p + 'index.html' : p;
  if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); return r.end(); }
  r.writeHead(200, { 'content-type': MIME[f.split('.').pop()] ?? 'application/octet-stream', 'content-length': fs.statSync(f).size, 'cache-control': 'no-store' }); fs.createReadStream(f).pipe(r);
}).listen(0, '127.0.0.1', () => ok({ url: `http://127.0.0.1:${s.address().port}/`, close: () => s.close() })); });
export const launch = () => pw.chromium.launch({ ...(process.env.CHROMIUM_EXECUTABLE ? { executablePath: process.env.CHROMIUM_EXECUTABLE } : {}), args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const a = process.argv.slice(2);
  const jobs = a[0] === '--batch' ? JSON.parse(fs.readFileSync(a[1])) : [{ out: a[0], q: a[1] ?? '', size: a[2], wait: a[3] }];
  const srv = await serve(), br = await launch(); let bad = 0;
  for (const j of jobs) {
    const [w, h] = (j.size ?? '1024x768').split('x').map(Number);
    const pg = await br.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: +(j.dpr ?? 1) }); const log = [];
    pg.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') log.push(`[${m.type()}] ${m.text().slice(0, 1200)}`); });
    pg.on('pageerror', (e) => log.push(`[pageerror] ${e.stack}`)); pg.on('requestfailed', (r) => log.push(`[failed] ${r.url()}: ${r.failure()?.errorText ?? 'unknown'}`));
    const t0 = Date.now();
    try {
      await pg.goto(srv.url + '?' + j.q); await pg.waitForFunction('window.__ready', null, { timeout: 90000 });
      await pg.waitForTimeout(+(j.wait ?? 1500)); if (j.eval) console.log('eval →', JSON.stringify(await pg.evaluate(j.eval)));
      await pg.screenshot({ path: j.out, timeout: 60000 });
      const i = await pg.evaluate('({err:__errors,tick:engine.tick,ms:Math.round(engine.ema),logD:engine.cam.logD,labels:engine.labels.shown.size,layers:engine.layers.map(l=>l.id+":"+(l.fade??0).toFixed(2)),calls:engine.renderer.info.render.calls,pts:engine.renderer.info.render.points,tri:engine.renderer.info.render.triangles})');
      console.log(j.out, `${Date.now() - t0}ms`, JSON.stringify(i)); if (i.err.length) bad++;
    } catch (e) { bad++; console.log('FAIL', j.out, e.message.slice(0, 400)); }
    for (const l of [...new Set(log)].filter((l) => !/GPU stall|swiftshader/i.test(l)).slice(0, 12)) console.log('  ', l);
    await pg.close();
  }
  await br.close(); srv.close(); process.exit(bad ? 1 : 0);
}
