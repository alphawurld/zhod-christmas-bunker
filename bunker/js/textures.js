// textures.js — Poly Haven photo scans (CC0), recoloured at load time to the cabin palette, and the material factory built on them.
//
// Recolour rule (in linear light):  scan / its own average colour * our palette colour.
// The scan keeps every crack, knot and nail; the palette stays ours. Normal and ARM (ambient occlusion, roughness, metal) maps are used as they are.
import * as THREE from 'three';
import { G, U, Q } from './globals.js';
import { surface } from './surface.js';

// palette: linear RGB the set is tinted to; tile: metres covered by one repeat (geometry UVs are in metres); hero: full 2k on desktop
export const SETS = {
  logs:    { palette: [0.50, 0.285, 0.115], tile: 2.2, hero: true, rough: 1.0 },    // honey-coloured logs
  floor:   { palette: [0.34, 0.205, 0.110], tile: 2.0, hero: true, rough: 1.0 },    // warm worn planks
  deck:    { palette: [0.285, 0.205, 0.140], tile: 2.0, hero: true, rough: 1.0 },   // weathered deck boards
  slate:   { palette: [0.095, 0.105, 0.125], tile: 2.4, hero: true, rough: 1.0 },   // blue-grey slate
  stone:   { palette: [0.300, 0.265, 0.230], tile: 1.8, hero: true, rough: 1.0 },   // river stone
  dirt:    { palette: [0.200, 0.140, 0.095], tile: 2.5, rough: 1.0 },
  pebbles: { palette: [0.330, 0.300, 0.260], tile: 1.6, rough: 1.0 },
  granite: { palette: [0.350, 0.340, 0.330], tile: 2.0, rough: 1.0 },
  // the bark sets ship diffuse + normal only (tools/fetch_textures.mjs)
  barkFir:   { palette: [0.150, 0.115, 0.085], tile: 1.0, rough: 0.95, maps: ['diff', 'nor'] },
  barkPine:  { palette: [0.230, 0.145, 0.095], tile: 1.2, rough: 0.95, maps: ['diff', 'nor'] },
  barkMaple: { palette: [0.190, 0.155, 0.125], tile: 1.0, rough: 0.9, maps: ['diff', 'nor'] },
  barkBirch: { palette: [0.780, 0.760, 0.720], tile: 0.8, rough: 0.8, maps: ['diff', 'nor'] },              // chalk white
  snow:    { palette: null, tile: 1.5, rough: 0.7 },
};

const VS = `varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;
const COPY = `uniform sampler2D tMap; varying vec2 vUv; void main() { gl_FragColor = vec4(texture2D(tMap, vUv).rgb, 1.0); }`;
const RECOLOUR = `uniform sampler2D tMap; uniform vec3 uGain; varying vec2 vUv;
void main() { vec3 c = max(texture2D(tMap, vUv).rgb, 0.0) * uGain; gl_FragColor = vec4(c, 1.0); }`;

function loadImage(url) {
  return new Promise((resolve, reject) => {
    const img = new Image(); img.onload = () => resolve(img); img.onerror = () => reject(new Error('Could not load ' + url));
    img.src = url;
  });
}
function downscale(img, size) {
  const c = document.createElement('canvas'); c.width = c.height = size;
  const ctx = c.getContext('2d'); ctx.imageSmoothingQuality = 'high'; ctx.drawImage(img, 0, 0, size, size);
  return c;
}

export const textures = {
  ready: false, sets: {}, renderer: null, quad: null, cam: new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1),
  avg: {},          // average linear colour of each scan (used by the recolour step and by the tests)
  variants: {},     // copies of the maps made for another tile size (see _variant)

  async load(renderer, onProgress) {
    this.renderer = renderer;
    const tri = new THREE.BufferGeometry(); tri.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
    tri.setAttribute('uv', new THREE.BufferAttribute(new Float32Array([0, 0, 2, 0, 0, 2]), 2));
    this.quad = new THREE.Mesh(tri, null); this.quad.frustumCulled = false; this.scene = new THREE.Scene(); this.scene.add(this.quad);
    const aniso = Math.min(Q.low ? 4 : 8, renderer.capabilities.getMaxAnisotropy());
    const names = Object.keys(SETS); let done = 0;
    const mapsOf = (def) => def.maps || (def.palette ? ['diff', 'nor', 'arm'] : ['nor']);
    const total = names.reduce((n, k) => n + mapsOf(SETS[k]).length, 0);
    for (const name of names) {
      const def = SETS[name]; const set = this.sets[name] = { def, tile: def.tile };
      const size = Q.low ? (def.hero ? 1024 : 512) : (def.hero ? 2048 : 1024);
      const base = 'textures/' + name + '/' + name;
      const want = mapsOf(def);
      // one more try for a scan that fails to arrive, and a word on the bar when the connection is slow
      const slow = setTimeout(() => { if (onProgress) onProgress(done / total, 'Still downloading the scans (slow connection)'); }, 12000);
      const imgs = await Promise.all(want.map((m) => loadImage(base + '_' + m + '.jpg').catch(() => loadImage(base + '_' + m + '.jpg')).catch(() => null)));
      clearTimeout(slow);
      for (let i = 0; i < want.length; i++) {
        const m = want[i], img = imgs[i];
        if (!img) { console.warn('texture missing', name, m); continue; }
        if (m === 'diff') {
          const src = new THREE.Texture(img); src.colorSpace = THREE.SRGBColorSpace; src.needsUpdate = true;
          const avg = this._average(src); this.avg[name] = avg;
          set.map = this._recolour(src, def.palette, avg, size, aniso); src.dispose();
        } else {
          const t = new THREE.Texture(img); t.colorSpace = THREE.NoColorSpace;
          t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = aniso; t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter;
          if (img.width > size) { t.image = downscale(img, size); }
          t.needsUpdate = true;
          if (m === 'nor') set.normalMap = t; else set.arm = t;
        }
        done++; if (onProgress) onProgress(done / total);
      }
      for (const k of ['map', 'normalMap', 'arm']) if (set[k]) set[k].repeat.set(1 / def.tile, 1 / def.tile);
    }
    this.ready = true;
  },

  _draw(mat, target) { this.quad.material = mat; this.renderer.setRenderTarget(target); this.renderer.render(this.scene, this.cam); },
  // average colour in linear light, from a tiny downsample
  _average(tex) {
    const rt = new THREE.WebGLRenderTarget(8, 8, { type: THREE.FloatType, depthBuffer: false });
    this._draw(new THREE.ShaderMaterial({ vertexShader: VS, fragmentShader: COPY, uniforms: { tMap: { value: tex } }, depthTest: false, depthWrite: false }), rt);
    const px = new Float32Array(8 * 8 * 4); this.renderer.readRenderTargetPixels(rt, 0, 0, 8, 8, px); rt.dispose();
    const a = [0, 0, 0]; for (let i = 0; i < 64; i++) { a[0] += px[i * 4]; a[1] += px[i * 4 + 1]; a[2] += px[i * 4 + 2]; }
    return a.map((v) => v / 64);
  },
  // scan / average * palette, rendered into an sRGB8 target with mipmaps (so the result can be used directly as a map)
  _recolour(tex, palette, avg, size, aniso) {
    const rt = new THREE.WebGLRenderTarget(size, size, { depthBuffer: false, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter,
      wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping, colorSpace: THREE.SRGBColorSpace, anisotropy: aniso });
    const g = [palette[0] / Math.max(avg[0], 1e-4), palette[1] / Math.max(avg[1], 1e-4), palette[2] / Math.max(avg[2], 1e-4)];
    this._draw(new THREE.ShaderMaterial({ vertexShader: VS, fragmentShader: RECOLOUR, uniforms: { tMap: { value: tex }, uGain: { value: new THREE.Vector3(g[0], g[1], g[2]) } }, depthTest: false, depthWrite: false }), rt);
    this.renderer.setRenderTarget(null);
    rt.texture.userData.gain = g;
    return rt.texture;
  },

  // The same texture with another tile size. A render-target texture must not be cloned (three.js would try to upload its
  // empty image again: the map turns black and the console fills with texSubImage2D errors), so it is copied into a target
  // of its own; an ordinary texture shares its image and its GPU texture with the clone.
  _variant(t, repeat) {
    if (Math.abs(t.repeat.x * repeat - 1) < 1e-4) return t;                    // the same tile size: share it
    const key = t.uuid + '|' + repeat;
    let v = this.variants[key];
    if (!v) {
      if (t.isRenderTargetTexture) {
        const rt = new THREE.WebGLRenderTarget(t.image.width, t.image.height, { depthBuffer: false, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter,
          wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping, colorSpace: THREE.SRGBColorSpace, anisotropy: t.anisotropy });
        this._draw(new THREE.ShaderMaterial({ vertexShader: VS, fragmentShader: COPY, uniforms: { tMap: { value: t } }, depthTest: false, depthWrite: false }), rt);
        this.renderer.setRenderTarget(null);
        v = rt.texture;
      } else { v = t.clone(); v.needsUpdate = true; }
      v.repeat.set(1 / repeat, 1 / repeat);
      this.variants[key] = v;
    }
    return v;
  },

  get(name) { return this.sets[name]; },

  // A weather-aware material from a scan set. UVs are expected in metres.
  //   opts.indoor: dry copy (no snow, rain or frost, almost no sky light); opts.snow / opts.wet / opts.frost: 0..1 response;
  //   opts.repeat: override the tile size in metres; opts.color: extra tint; opts.side; opts.normalScale; plus any MeshStandardMaterial parameter.
  material(name, opts = {}) {
    const set = this.sets[name]; if (!set) throw new Error('unknown texture set ' + name);
    const { indoor = false, snow = 1, wet = 1, frost = 1, repeat, normalScale = 1, envMapIntensity, ...rest } = opts;
    const p = { roughness: set.def.rough, metalness: 0, ...rest };
    const pick = (t) => (repeat && t ? this._variant(t, repeat) : t);
    if (set.map) p.map = pick(set.map);
    if (set.normalMap) { p.normalMap = pick(set.normalMap); p.normalScale = new THREE.Vector2(normalScale, normalScale); }
    if (set.arm) { const a = pick(set.arm); p.aoMap = a; p.roughnessMap = a; p.metalnessMap = a; p.metalness = 1; p.aoMapIntensity = 1; }
    const mat = new THREE.MeshStandardMaterial(p);
    if (envMapIntensity !== undefined) mat.envMapIntensity = envMapIntensity;
    mat.name = 'scan:' + name + (indoor ? ':indoor' : '');
    return surface(mat, { id: name + (indoor ? '-in' : ''), indoor, snow, wet, frost });
  },
};
