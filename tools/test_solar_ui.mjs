#!/usr/bin/env node
// 真实太阳系 UI：光行时卡片、书签与时间暂停。node tools/test_solar_ui.mjs
import assert from 'node:assert/strict';
import { serve, launch } from './shot.mjs';
import { SKY_EVENTS } from '../js/ui/content.js';
const srv = await serve(), br = await launch();
try {
  const pg = await br.newPage({ viewport: { width: 1194, height: 834 }, deviceScaleFactor: 1 });
  const errors = []; pg.on('pageerror', (e) => errors.push(e.message));
  await pg.goto(srv.url + '?only=solar&intro=0');
  await pg.waitForFunction('window.__ready && window.__ui', null, { timeout: 90000 });
  const light = async (id) => pg.evaluate((id) => {
    engine.select(id); return [...document.querySelectorAll('#card .facts div')].filter((d) => d.firstChild.textContent === '光至地球（约）').map((d) => d.lastChild.textContent);
  }, id);
  const sun = await light('sun'), moon = await light('moon');
  assert.equal(sun.length, 1); assert.match(sun[0], /分钟/);
  assert.equal(moon.length, 1); assert.match(moon[0], /秒/);
  assert.equal((await light('earth')).length, 0);
  const planet = await pg.evaluate(() => { engine.select('mars'); return [...document.querySelectorAll('#card .facts div')].map((d) => [d.firstChild.textContent, d.lastChild.textContent]); });
  assert.equal(planet.filter(([k]) => k === '光至地球（约）').length, 1);
  assert.ok(!planet.find(([k, v]) => k === '此刻距地球' && /光行/.test(v)));
  console.log('✓ 天体卡片 单独光行时：太阳', sun[0], '月球', moon[0]);
  await pg.evaluate(() => engine.select(null));
  await pg.waitForFunction(() => !document.querySelector('#time').hidden, null, { timeout: 30000 });
  for (let i = 0; i < SKY_EVENTS.length; i++) {
    await pg.evaluate(() => engine.select(null));
    await pg.selectOption('#time .events', String(i));
    const v = SKY_EVENTS[i];
    await pg.waitForFunction(({ id, jd }) => engine.selected?.id === id && Math.abs(engine.jd - jd) < 1e-8 && engine.timeRate === 0, v);
    assert.equal(await pg.locator('#time .events').inputValue(), '');
    console.log('✓ 书签', v.name, '精确定位并暂停');
  }
  assert.deepEqual(errors, []);
} finally { await br.close(); srv.close(); }
