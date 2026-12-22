// 带进度汇总的资源加载器。所有资源路径都相对站点根目录。
import * as THREE from 'three';

const BASE = new URL('../../', import.meta.url);
const BMP = { imageOrientation: 'flipY', premultiplyAlpha: 'none', colorSpaceConversion: 'none' };
// 较旧的 Safari 会悄悄忽略 imageOrientation，结果地球上下颠倒；用一张 1×2 的图实测一次
const FLIPS = (async () => { try {
  const c = document.createElement('canvas'); c.width = 1; c.height = 2; const x = c.getContext('2d'); x.fillStyle = '#f00'; x.fillRect(0, 0, 1, 1); x.fillStyle = '#00f'; x.fillRect(0, 1, 1, 1);
  const i = await createImageBitmap(await new Promise((r) => c.toBlob(r)), BMP); x.drawImage(i, 0, 0); i.close?.(); return x.getImageData(0, 0, 1, 1).data[2] > 128;
} catch { return false; } })();

export class Loader {
  constructor() { this.items = new Map(); this.texs = new Map(); this.onprogress = null; this.tex = new THREE.ImageBitmapLoader(); }

  #track(key, got, total, done) {
    this.items.set(key, { got, total, done });
    if (this.onprogress) this.onprogress(this.progress());
  }
  progress() {
    let got = 0, total = 0, pending = 0;
    for (const i of this.items.values()) { got += i.got; total += Math.max(i.total, i.got); if (!i.done) pending++; }
    return { got, total, pending, ratio: total ? got / total : 0 };
  }

  /** 读取二进制文件；sizeHint（字节）让进度条准确 */
  async bin(path, sizeHint = 0) {
    this.#track(path, 0, sizeHint, false);
    try {
      const res = await fetch(new URL(path, BASE));
      if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`);
      const total = +res.headers.get('content-length') || sizeHint;
      if (!res.body) { const b = await res.arrayBuffer(); this.#track(path, b.byteLength, b.byteLength, true); return b; }
      const reader = res.body.getReader(), chunks = []; let got = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value); got += value.length; this.#track(path, got, Math.max(total, got), false);
      }
      const out = new Uint8Array(got); let o = 0;
      for (const c of chunks) { out.set(c, o); o += c.length; }
      this.#track(path, got, got, true);
      return out.buffer;
    } catch (e) { this.#track(path, 0, 0, true); throw e; }
  }

  async json(path) { return JSON.parse(new TextDecoder().decode(await this.bin(path))); }

  /** 贴图。opts: {srgb=true, repeat=false, aniso=4, mipmaps=true}；同一张图多个图层共用一份 */
  texture(path, opts = {}) {
    const k = path + JSON.stringify([opts.srgb, opts.repeat, opts.aniso, opts.mipmaps]);
    if (!this.texs.has(k)) this.texs.set(k, this.#texture(path, opts).catch((e) => { this.texs.delete(k); throw e; }));
    return this.texs.get(k);
  }
  async #texture(path, opts) {
    const { srgb = true, repeat = false, aniso = 4, mipmaps = true, sizeHint = 0 } = opts;
    const buf = await this.bin(path, sizeHint);
    const type = path.endsWith('.png') ? 'image/png' : path.endsWith('.webp') ? 'image/webp' : 'image/jpeg';
    const blob = new Blob([buf], { type });
    let img;
    try { img = (await FLIPS) ? await createImageBitmap(blob, BMP) : null; } catch { img = null; }
    let t;
    if (img) { // 上传后立即释放解码位图（8K 一张就是 128 MB）
      t = new THREE.Texture(img); t.flipY = false; const size = { width: img.width, height: img.height }; t.onUpdate = () => { t.onUpdate = null; t.source.data = size; img.close(); };
    }
    else {
      const el = new Image(); el.src = URL.createObjectURL(blob); await el.decode(); URL.revokeObjectURL(el.src);
      t = new THREE.Texture(el);
    }
    t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    t.wrapS = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
    t.anisotropy = aniso; t.generateMipmaps = mipmaps;
    t.minFilter = mipmaps ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter;
    t.needsUpdate = true;
    return t;
  }
}
