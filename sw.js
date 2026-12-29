// 离线支持。策略：每次都向服务器核对（带 ETag 的条件请求，没变只花一个来回），
// 变了就用新的，没变或断网就用缓存。这样既能离线打开，又绝不会把人卡在旧版本，也不会新代码配旧数据。
// data/ 与 textures/ 只在第一次用到时缓存，安装阶段只存启动所需的几个小文件。
const VERSION = '1';                       // 想强制清空所有人的缓存时加一
const CACHE = `huanyu-v${VERSION}`;
const SLOW = 5000;
const SHELL = ['./', 'css/app.css', 'manifest.webmanifest', 'icons/icon-180.png', 'icons/icon-192.png', 'vendor/three.module.min.js', 'vendor/three.core.min.js', 'js/main.js'];
const key = (u) => { u = new URL(u); u.search = ''; u.hash = ''; if (u.pathname.endsWith('/index.html')) u.pathname = u.pathname.slice(0, -10); return u.href; };

self.addEventListener('install', (e) => {
  self.skipWaiting();
  e.waitUntil(caches.open(CACHE).then((c) => Promise.allSettled(SHELL.map((p) => save(c, new URL(p, self.registration.scope).href)))));
});
self.addEventListener('activate', (e) => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k.startsWith('huanyu-') && k !== CACHE) await caches.delete(k);
  await self.clients.claim();
})()));

async function save(c, url) {
  const k = key(url); if (await c.match(k)) return;
  const r = await fetch(url); if (r.ok && r.status === 200) await c.put(k, r);
}
// 页面载入完成后送来已用过的资源清单：首次访问时它们先于 service worker 载入，补存一份
self.addEventListener('message', (e) => {
  if (e.data?.type !== 'warm') return;
  e.waitUntil((async () => {
    const c = await caches.open(CACHE);
    for (const u of new Set(e.data.urls)) if (u.startsWith(self.registration.scope)) await save(c, u).catch(() => {});
  })());
});

self.addEventListener('fetch', (e) => {
  const q = e.request;
  if (q.method !== 'GET' || !q.url.startsWith(self.registration.scope) || q.headers.has('range') || q.headers.get('x-huanyu-offline') === '1') return;
  e.respondWith(serve(e, q));
});

let slowUntil = 0;                         // 弱网时只等一次：模块逐层发现，每层都等会叠加成十几秒
async function serve(e, q) {
  const c = await caches.open(CACHE).catch(() => null); if (!c) return fetch(q);
  const k = key(q.url), old = await c.match(k);
  const fresh = (async () => {
    const h = {}, tag = old?.headers.get('etag'), lm = old?.headers.get('last-modified');
    if (tag) h['If-None-Match'] = tag; else if (lm) h['If-Modified-Since'] = lm;
    const t0 = Date.now(), r = await fetch(q.url, { headers: h, cache: old ? 'no-store' : 'no-cache', credentials: 'same-origin' });
    if (Date.now() - t0 < 3000) slowUntil = 0;
    if (r.status === 304 && old) return old.clone();
    if (r.ok && r.status === 200) { const copy = r.clone(); e.waitUntil(c.put(k, copy).catch(() => {})); return r; }   // 存不下（空间不足）也不影响使用
    return old && r.status >= 500 ? old.clone() : r;
  })();
  if (!old) return fresh;
  // 有缓存时只等有限的时间：网络差也能打开，新版本在后台存好，下次就用
  e.waitUntil(fresh.catch(() => {}));
  if (Date.now() < slowUntil) return old.clone();
  let timer;
  try {
    return await Promise.race([fresh.catch(() => old.clone()), new Promise((r) => {
      timer = setTimeout(() => { slowUntil = Date.now() + 60000; r(old.clone()); }, SLOW);
    })]);
  } finally { clearTimeout(timer); } // 网络先返回时，不能让过期计时器把正常网络标成弱网
}
