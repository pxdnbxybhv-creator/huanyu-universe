#!/usr/bin/env node
// 生成 offline.json：设置里“下载全部以便离线观看”用的文件清单。增删或重做数据后、提交之前运行一次：
//   node tools/make_offline_list.mjs
import fs from 'node:fs'; import path from 'node:path'; import crypto from 'node:crypto'; import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), files = [], sum = crypto.createHash('sha1');
const walk = (d) => { for (const e of fs.readdirSync(path.join(ROOT, d), { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
  const p = `${d}/${e.name}`; if (e.name.startsWith('.') || /^_|\.(md|LICENSE|py|npy)$/.test(e.name)) continue;
  if (e.isDirectory()) walk(p); else { const b = fs.readFileSync(path.join(ROOT, p)); sum.update(p).update(b); files.push([p, b.length]); } } };
for (const d of ['css', 'icons', 'vendor', 'js', 'data', 'textures']) if (fs.existsSync(path.join(ROOT, d))) walk(d);
for (const f of ['index.html', 'manifest.webmanifest']) { const b = fs.readFileSync(path.join(ROOT, f)); sum.update(b); files.push([f, b.length]); }
fs.writeFileSync(path.join(ROOT, 'offline.json'), JSON.stringify({ v: sum.digest('hex').slice(0, 12), files }));
console.log(`offline.json：${files.length} 个文件，${(files.reduce((s, f) => s + f[1], 0) / 1048576).toFixed(1)} MB`);
