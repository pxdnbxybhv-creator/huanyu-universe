// 离线：注册 service worker；按 offline.json 清单把全部内容存到这台设备。
import { h, text, store } from './dom.js';
import { mb } from './format.js';

const BASE = new URL('../../', import.meta.url);
// 与 service worker 使用同一个首页缓存键（站点根 URL，而非 index.html）。
const cacheURL = (p) => new URL(p === 'index.html' ? './' : p, BASE).href;
/** 不允许 service worker 的环境（沙盒 iframe、http、无痕）返回 null */
const worker = () => { try { return isSecureContext && globalThis.caches ? navigator.serviceWorker ?? null : null; } catch { return null; } };

export function register(loading, onupdate) {
  watch(onupdate);
  const sw = worker(); if (!sw || new URLSearchParams(location.search).has('only')) return;
  loading.then(() => sw.register(new URL('sw.js', BASE), { updateViaCache: 'none' })).then(() => sw.ready).then((r) => {
    // 首次访问时资源先于 service worker 载入，补存一份
    r.active?.postMessage({ type: 'warm', urls: performance.getEntriesByType('resource').map((x) => x.name).filter((u) => u.startsWith(BASE.href)) });
  }).catch(() => {});
}

/** 添加到主屏幕后可能连开好几天：回到前台且隔了半小时以上时，看看有没有新版本 */
function watch(onupdate) {
  const get = () => fetch(new URL('offline.json', BASE), { cache: 'no-cache' }).then((r) => (r.ok ? r.json() : null)).then((j) => j?.v, () => null);
  let v = null, t = Date.now(); setTimeout(async () => { v = await get(); }, 15000);
  document.addEventListener('visibilitychange', async () => {
    if (document.hidden || Date.now() - t < 18e5) return; t = Date.now(); const n = await get(); if (v && n && n !== v) onupdate?.(); v ??= n;
    try { (await worker()?.getRegistration())?.update(); } catch { /* 静默 */ }
  });
}

export class Offline {
  constructor() {
    this.b = h('b'); this.s = h('small'); this.bar = h('i.fill');
    this.el = h('button.set.dl', { hidden: true, onclick: () => (this.run ? this.stop() : this.start()) }, h('span', null, this.b, this.s, h('i.track', { 'aria-hidden': 'true' }, this.bar)));
  }
  async list() { const r = await fetch(new URL('offline.json', BASE), { cache: 'no-cache' }); if (!r.ok) throw new Error('没有清单'); return r.json(); }
  async cache() {
    const k = this.L?.cache ?? 'huanyu-v1';
    return (await caches.keys()).includes(k) ? caches.open(k) : null;
  }
  say(a, b, p) { text(this.b, a); text(this.s, b); this.bar.style.transform = `scaleX(${p ?? 0})`; this.bar.parentElement.hidden = p == null; }

  /** 打开设置时刷新状态 */
  async refresh() {
    if (!worker() || this.run) return;
    try {
      const L = (this.L = await this.list()), c = await this.cache(), have = new Set(c ? (await c.keys()).map((q) => q.url) : []);
      const all = L.files.reduce((n, f) => n + f[1], 0), left = L.files.filter(([p]) => !have.has(cacheURL(p))).reduce((n, f) => n + f[1], 0);
      this.el.hidden = false; if (this.run) return;
      if (!left && store.get('offline') === L.v) this.say('已可离线观看', `${mb(all)} MB 已存在这台设备上`);
      else if (!left) this.say('核对离线内容', '内容有过更新，点一下补齐');
      else this.say('下载全部以便离线观看', left < all * 0.98 ? `还差 ${mb(left)} MB，共 ${mb(all)} MB` : `共 ${mb(all)} MB，建议使用无线局域网`);
    } catch { this.el.hidden = true; }
  }
  stop() { this.run?.abort(); this.run = null; this.refresh(); }
  async start() {
    const L = this.L; if (!L) return; const ac = (this.run = new AbortController()), all = L.files.reduce((n, f) => n + f[1], 0); let got = 0, bad = 0, shown = 0;
    const show = () => { const t = performance.now(); if (t - shown < 120) return; shown = t; this.say('正在下载，点一下可暂停', `${mb(got)} / ${mb(all)} MB`, Math.min(1, got / all)); };
    this.say('正在下载，点一下可暂停', `0 / ${mb(all)} MB`, 0); navigator.storage?.persist?.().catch(() => {});
    try {
      const c = await this.cache() ?? await caches.open(L.cache ?? 'huanyu-v1'), q = [...L.files];
      const work = async () => {
        for (let f; (f = q.shift()) && !ac.signal.aborted;) {
          const url = cacheURL(f[0]); let n = 0;
          try {
            // 完整离线包必须实取网络内容，且实际写入缓存成功；普通浏览仍走 SW 的弱网回退。
            const r = await fetch(url, { cache: 'reload', headers: { 'X-Huanyu-Offline': '1' }, signal: ac.signal });
            if (!r.ok) throw new Error(r.status);
            const copy = r.clone(), body = await r.arrayBuffer(); n = body.byteLength;
            if (n !== f[1]) { copy.body?.cancel().catch(() => {}); throw new Error(`长度不符：${n}/${f[1]}`); }
            if (f[2]) {
              const sha = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', body)), (v) => v.toString(16).padStart(2, '0')).join('');
              if (sha !== f[2]) { copy.body?.cancel().catch(() => {}); throw new Error('内容与当前离线清单不符'); }
            }
            if (ac.signal.aborted) { copy.body?.cancel().catch(() => {}); return; }
            await c.put(url, copy); got += n; show();
          } catch (e) { if (ac.signal.aborted) return; bad++; got += f[1]; console.warn('离线下载', f[0], e); }
        }
      };
      await Promise.all([work(), work(), work(), work()]);
      if (ac.signal.aborted) return;
      this.run = null; if (!bad) store.set('offline', L.v);
      if (bad) this.say('有几项没有下载成功', '检查网络或储存空间后再点一次'); else this.refresh(); // c.put 已全部完成
    } catch (e) { this.run = null; console.warn(e); this.say('没能完成下载', '可能是存储空间不足，稍后再试'); }
  }
}
