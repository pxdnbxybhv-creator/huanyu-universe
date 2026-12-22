// 带进度汇总的资源加载器。所有资源路径都相对站点根目录。
import * as THREE from 'three';

const BASE = new URL('../../', import.meta.url);

export class Loader {
  constructor() { this.items = new Map(); this.onprogress = null; this.tex = new THREE.ImageBitmapLoader(); }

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

  /** 贴图。opts: {srgb=true, repeat=false, aniso=4, mipmaps=true} */
  async texture(path, opts = {}) {
    const { srgb = true, repeat = false, aniso = 4, mipmaps = true, sizeHint = 0 } = opts;
    const buf = await this.bin(path, sizeHint);
    const type = path.endsWith('.png') ? 'image/png' : path.endsWith('.webp') ? 'image/webp' : 'image/jpeg';
    const blob = new Blob([buf], { type });
    let img;
    try { img = await createImageBitmap(blob, { imageOrientation: 'flipY', premultiplyAlpha: 'none', colorSpaceConversion: 'none' }); }
    catch { img = null; }
    let t;
    if (img) { t = new THREE.Texture(img); t.flipY = false; }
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
