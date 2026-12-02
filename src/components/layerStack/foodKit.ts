/* Procedural 3D food kit for the "3D Layer Stack" studio mode.
 *
 * Every ingredient of a dish is generated as real geometry (a seared patty with an irregular
 * edge, a sesame brioche dome, a draped cheese slice, ruffled lettuce, pasta strands swept along
 * splines, glass vessels with separate liquid layers, ...). Builders are deterministic for a
 * given seed, so a dish always looks the same.
 *
 * Units: a typical layer has radius ~1. Each builder returns a Layer whose object sits on
 * y = 0 and whose `height` is the thickness it adds to the stack when assembled.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

// =================================================================================================
// Randomness, noise and small math helpers
// =================================================================================================
export function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function hashString(str: string) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export interface Noise {
  n3(x: number, y: number, z: number): number;
  fbm(x: number, y: number, z: number, octaves?: number): number;
  /** noise around a circle — continuous across t = 0 / 2π */
  ring(t: number, freq: number, offset?: number): number;
}

export function createNoise(seed: number): Noise {
  const r = mulberry32(seed);
  const perm = new Uint8Array(256);
  for (let i = 0; i < 256; i++) perm[i] = i;
  for (let i = 255; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    const t = perm[i];
    perm[i] = perm[j];
    perm[j] = t;
  }
  const p = new Uint8Array(512);
  for (let i = 0; i < 512; i++) p[i] = perm[i & 255];
  const val = new Float32Array(256);
  for (let i = 0; i < 256; i++) val[i] = r() * 2 - 1;
  const fade = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);
  const h = (x: number, y: number, z: number) => val[p[p[p[x] + y] + z]];
  const n3 = (x: number, y: number, z: number) => {
    const X = Math.floor(x);
    const Y = Math.floor(y);
    const Z = Math.floor(z);
    const fx = x - X;
    const fy = y - Y;
    const fz = z - Z;
    const xi = X & 255;
    const yi = Y & 255;
    const zi = Z & 255;
    const xj = (xi + 1) & 255;
    const yj = (yi + 1) & 255;
    const zj = (zi + 1) & 255;
    const u = fade(fx);
    const w = fade(fy);
    const s = fade(fz);
    const x1 = h(xi, yi, zi) + (h(xj, yi, zi) - h(xi, yi, zi)) * u;
    const x2 = h(xi, yj, zi) + (h(xj, yj, zi) - h(xi, yj, zi)) * u;
    const x3 = h(xi, yi, zj) + (h(xj, yi, zj) - h(xi, yi, zj)) * u;
    const x4 = h(xi, yj, zj) + (h(xj, yj, zj) - h(xi, yj, zj)) * u;
    const y1 = x1 + (x2 - x1) * w;
    const y2 = x3 + (x4 - x3) * w;
    return y1 + (y2 - y1) * s;
  };
  const fbm = (x: number, y: number, z: number, octaves = 4) => {
    let sum = 0;
    let amp = 0.5;
    let fr = 1;
    let norm = 0;
    for (let i = 0; i < octaves; i++) {
      sum += amp * n3(x * fr + i * 17.13, y * fr - i * 3.7, z * fr + i * 5.1);
      norm += amp;
      amp *= 0.5;
      fr *= 2.03;
    }
    return sum / norm;
  };
  const ring = (t: number, freq: number, offset = 0) =>
    n3(Math.cos(t) * freq + offset * 3.1 + 50, Math.sin(t) * freq + offset * 1.7 + 50, offset * 0.73 + 11);
  return { n3, fbm, ring };
}

const TAU = Math.PI * 2;
const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
const smooth = (e0: number, e1: number, x: number) => {
  const t = clamp01((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
};
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const UP = new THREE.Vector3(0, 1, 0);

// colours (THREE.Color keeps linear values; vertex colours are linear too)
const col = (h: string) => new THREE.Color(h);
const WHITE = new THREE.Color(1, 1, 1);
function mixc(a: THREE.Color | string, b: THREE.Color | string, t: number) {
  const ca = typeof a === 'string' ? col(a) : a.clone();
  return ca.lerp(typeof b === 'string' ? col(b) : b, clamp01(t));
}
function shade(c: THREE.Color, k: number) {
  return c.clone().multiplyScalar(k);
}

// sRGB byte helpers for canvas textures
type RGB = [number, number, number];
function rgbOf(h: string): RGB {
  const n = parseInt(h.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
function mixRGB(a: RGB, b: RGB, t: number): RGB {
  const k = clamp01(t);
  return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
}
function scaleRGB(a: RGB, k: number): RGB {
  return [Math.min(255, a[0] * k), Math.min(255, a[1] * k), Math.min(255, a[2] * k)];
}

// =================================================================================================
// Build context and result types
// =================================================================================================
export interface Ctx {
  rnd: () => number;
  noise: Noise;
}

export interface Anchor {
  label: number;
  at: THREE.Vector3;
  radius: number;
}

export interface Layer {
  object: THREE.Object3D;
  height: number;
  radius: number;
  sink?: number;
  anchors?: Anchor[];
}

function layer(object: THREE.Object3D, height: number, radius: number): Layer {
  return { object, height, radius };
}

function group(...children: THREE.Object3D[]) {
  const g = new THREE.Group();
  children.forEach((c) => g.add(c));
  return g;
}

const rr = (k: Ctx, a: number, b: number) => a + (b - a) * k.rnd();
const pick = <T,>(k: Ctx, arr: T[]) => arr[Math.floor(k.rnd() * arr.length) % arr.length];

// =================================================================================================
// Materials and textures
// =================================================================================================
interface MatOpts {
  color?: string | THREE.Color;
  map?: THREE.Texture | null;
  vc?: boolean;
  rough?: number;
  metal?: number;
  clear?: number;
  clearRough?: number;
  sheen?: number;
  sheenColor?: string;
  sheenRough?: number;
  side?: THREE.Side;
  transparent?: boolean;
  opacity?: number;
  emissive?: string;
  emissiveIntensity?: number;
  depthWrite?: boolean;
  env?: number;
}

function mat(o: MatOpts) {
  const m = new THREE.MeshPhysicalMaterial({
    color: o.color === undefined ? 0xffffff : o.color,
    map: o.map ?? null,
    vertexColors: !!o.vc,
    roughness: o.rough ?? 0.55,
    metalness: o.metal ?? 0,
    clearcoat: o.clear ?? 0,
    clearcoatRoughness: o.clearRough ?? 0.3,
    sheen: o.sheen ?? 0,
    sheenColor: new THREE.Color(o.sheenColor ?? '#ffffff'),
    sheenRoughness: o.sheenRough ?? 0.5,
    side: o.side ?? THREE.FrontSide,
    transparent: !!o.transparent,
    opacity: o.opacity ?? 1,
    emissive: new THREE.Color(o.emissive ?? '#000000'),
    emissiveIntensity: o.emissiveIntensity ?? 1,
    envMapIntensity: o.env ?? 1,
  });
  if (o.depthWrite !== undefined) m.depthWrite = o.depthWrite;
  return m;
}

function pixelTex(size: number, fn: (u: number, v: number) => RGB) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d') as CanvasRenderingContext2D;
  const img = ctx.createImageData(size, size);
  const d = img.data;
  for (let j = 0; j < size; j++) {
    for (let i = 0; i < size; i++) {
      const v = fn((i + 0.5) / size, 1 - (j + 0.5) / size);
      const p = (j * size + i) * 4;
      d[p] = v[0];
      d[p + 1] = v[1];
      d[p + 2] = v[2];
      d[p + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

/** bread crumb / toast face; outside the face it is white so vertex colours show through */
function crumbTexture(
  k: Ctx,
  o: { base: string; toast: string; toastAmt?: number; crust?: string; crustW?: number; square?: boolean; pores?: number; size?: number }
) {
  const N = k.noise;
  const base = rgbOf(o.base);
  const toast = rgbOf(o.toast);
  const crust = rgbOf(o.crust ?? o.toast);
  const cw = o.crustW ?? 0;
  const pores = o.pores ?? 1;
  return pixelTex(o.size ?? 512, (u, v) => {
    const x = u * 2 - 1;
    const y = v * 2 - 1;
    const d = o.square
      ? 1 - Math.pow(Math.pow(Math.abs(x), 6) + Math.pow(Math.abs(y), 6), 1 / 6)
      : 1 - Math.hypot(x, y);
    if (d < -0.03) return [255, 255, 255];
    const n1 = N.fbm(x * 2.6, y * 2.6, 3.3, 3);
    let c = mixRGB(base, toast, smooth(-0.15, 0.45, n1) * (o.toastAmt ?? 0.5));
    const p = N.n3(x * 38, y * 38, 7.7);
    if (p > 0.38) c = scaleRGB(c, 1 - 0.32 * pores * smooth(0.38, 0.7, p));
    else if (p < -0.55) c = scaleRGB(c, 1.06);
    if (cw > 0) c = mixRGB(c, crust, smooth(cw, 0, d));
    return c;
  });
}

function tomatoTexture() {
  const S = 512;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d') as CanvasRenderingContext2D;
  g.fillStyle = '#ffffff';
  g.fillRect(0, 0, S, S);
  const cx = S / 2;
  g.fillStyle = '#b71d14';
  g.beginPath();
  g.arc(cx, cx, S * 0.5, 0, TAU);
  g.fill();
  g.fillStyle = '#d9341f';
  g.beginPath();
  g.arc(cx, cx, S * 0.465, 0, TAU);
  g.fill();
  const rot = 0.4;
  for (let q = 0; q < 4; q++) {
    const a0 = rot + (q / 4) * TAU + 0.2;
    const a1 = rot + ((q + 1) / 4) * TAU - 0.2;
    const grad = g.createRadialGradient(cx, cx, S * 0.1, cx, cx, S * 0.4);
    grad.addColorStop(0, '#f7896a');
    grad.addColorStop(1, '#ef5a40');
    g.fillStyle = grad;
    g.beginPath();
    g.arc(cx, cx, S * 0.39, a0, a1);
    g.arc(cx, cx, S * 0.13, a1, a0, true);
    g.closePath();
    g.fill();
    for (let s = 0; s < 6; s++) {
      const a = lerp(a0 + 0.12, a1 - 0.12, s / 5);
      const rad = S * (0.27 + (s % 2) * 0.05);
      g.fillStyle = '#f3d98e';
      g.beginPath();
      g.ellipse(cx + Math.cos(a) * rad, cx + Math.sin(a) * rad, S * 0.018, S * 0.01, a, 0, TAU);
      g.fill();
    }
  }
  g.fillStyle = '#f3a088';
  g.beginPath();
  g.arc(cx, cx, S * 0.1, 0, TAU);
  g.fill();
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

/** citrus / cucumber / kiwi wheel faces */
function wheelTexture(kind: 'lemon' | 'lime' | 'orange' | 'cucumber' | 'kiwi') {
  const S = 256;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d') as CanvasRenderingContext2D;
  const cx = S / 2;
  const P: Record<string, { rind: string; pith: string; flesh: string; flesh2: string; seg: string }> = {
    lemon: { rind: '#e9c21f', pith: '#f7efce', flesh: '#f4e27a', flesh2: '#f9ecaa', seg: '#fbf4d8' },
    lime: { rind: '#3f8a1e', pith: '#e6efc8', flesh: '#b9d65a', flesh2: '#d4e68b', seg: '#eef5d3' },
    orange: { rind: '#e8740f', pith: '#f8e2bf', flesh: '#f59a24', flesh2: '#fbb94d', seg: '#fde6bd' },
    cucumber: { rind: '#2f5d1c', pith: '#cfe3a6', flesh: '#e2efc4', flesh2: '#f0f7de', seg: '#d6e9b0' },
    kiwi: { rind: '#6b4a2a', pith: '#7fbf3c', flesh: '#62a92c', flesh2: '#9ad04f', seg: '#f6f3dc' },
  };
  const p = P[kind];
  g.fillStyle = '#ffffff';
  g.fillRect(0, 0, S, S);
  g.fillStyle = p.rind;
  g.beginPath();
  g.arc(cx, cx, S * 0.5, 0, TAU);
  g.fill();
  g.fillStyle = p.pith;
  g.beginPath();
  g.arc(cx, cx, S * 0.45, 0, TAU);
  g.fill();
  if (kind === 'kiwi') {
    const grad = g.createRadialGradient(cx, cx, S * 0.08, cx, cx, S * 0.44);
    grad.addColorStop(0, p.flesh2);
    grad.addColorStop(1, p.flesh);
    g.fillStyle = grad;
    g.beginPath();
    g.arc(cx, cx, S * 0.44, 0, TAU);
    g.fill();
    g.fillStyle = p.seg;
    g.beginPath();
    g.ellipse(cx, cx, S * 0.12, S * 0.09, 0.3, 0, TAU);
    g.fill();
    g.fillStyle = '#1b1712';
    for (let i = 0; i < 46; i++) {
      const a = (i / 46) * TAU;
      const rad = S * (0.15 + (i % 3) * 0.012);
      g.beginPath();
      g.ellipse(cx + Math.cos(a) * rad, cx + Math.sin(a) * rad, S * 0.012, S * 0.006, a, 0, TAU);
      g.fill();
    }
  } else if (kind === 'cucumber') {
    g.fillStyle = p.flesh;
    g.beginPath();
    g.arc(cx, cx, S * 0.42, 0, TAU);
    g.fill();
    g.fillStyle = p.seg;
    for (let q = 0; q < 3; q++) {
      const a = (q / 3) * TAU + 0.5;
      g.beginPath();
      g.ellipse(cx + Math.cos(a) * S * 0.12, cx + Math.sin(a) * S * 0.12, S * 0.1, S * 0.06, a, 0, TAU);
      g.fill();
    }
  } else {
    const segs = 9;
    for (let q = 0; q < segs; q++) {
      const a0 = (q / segs) * TAU + 0.04;
      const a1 = ((q + 1) / segs) * TAU - 0.04;
      const grad = g.createRadialGradient(cx, cx, S * 0.04, cx, cx, S * 0.42);
      grad.addColorStop(0, p.flesh2);
      grad.addColorStop(1, p.flesh);
      g.fillStyle = grad;
      g.beginPath();
      g.moveTo(cx + Math.cos((a0 + a1) / 2) * S * 0.04, cx + Math.sin((a0 + a1) / 2) * S * 0.04);
      g.arc(cx, cx, S * 0.42, a0, a1);
      g.closePath();
      g.fill();
    }
    g.fillStyle = p.seg;
    g.beginPath();
    g.arc(cx, cx, S * 0.04, 0, TAU);
    g.fill();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

function speckTexture(k: Ctx, base: string, speck: string, density = 0.3, size = 256, light?: string) {
  const b = rgbOf(base);
  const s = rgbOf(speck);
  const l = light ? rgbOf(light) : null;
  return pixelTex(size, (u, v) => {
    const n = k.noise.n3(u * 70, v * 70, 2.2);
    const m = k.noise.fbm(u * 6, v * 6, 8.8, 3);
    let c = scaleRGB(b, 0.92 + 0.16 * m);
    if (n > 1 - density * 1.6) c = mixRGB(c, s, 0.85);
    if (l && n < -0.62) c = mixRGB(c, l, 0.7);
    return c;
  });
}

// =================================================================================================
// Geometry primitives
// =================================================================================================
type ColorFn = (x: number, y: number, z: number, f: number, part: 0 | 1 | 2) => THREE.Color;

interface SlabOpts {
  outline: (t: number) => number;
  top: (x: number, z: number, f: number, t: number) => number;
  bottom?: (x: number, z: number, f: number, t: number) => number;
  rings?: number;
  segs?: number;
  sideRows?: number;
  bulge?: number;
  color?: ColorFn;
  uvR?: number;
}

/** Closed polar "slab": top surface, side wall and bottom, all from height functions. The
 *  workhorse for patties, buns, sauces, slices, rice mounds, liquid layers, ... */
export function slab(o: SlabOpts) {
  const R = o.rings ?? 18;
  const S = o.segs ?? 96;
  const SR = o.sideRows ?? 4;
  const bottom = o.bottom ?? (() => 0);
  const uvR = o.uvR ?? 1.2;
  const pos: number[] = [];
  const colr: number[] = [];
  const uv: number[] = [];
  const push = (x: number, y: number, z: number, f: number, part: 0 | 1 | 2) => {
    pos.push(x, y, z);
    uv.push(x / (2 * uvR) + 0.5, z / (2 * uvR) + 0.5);
    const c = o.color ? o.color(x, y, z, f, part) : WHITE;
    colr.push(c.r, c.g, c.b);
  };
  const ang = new Float32Array(S);
  const out = new Float32Array(S);
  for (let s = 0; s < S; s++) {
    ang[s] = (s / S) * TAU;
    out[s] = o.outline(ang[s]);
  }
  push(0, o.top(0, 0, 0, 0), 0, 0, 0);
  const rings: number[] = [];
  let idx = 1;
  for (let r = 1; r <= R; r++) {
    rings.push(idx);
    const f = r / R;
    for (let s = 0; s < S; s++) {
      const t = ang[s];
      const x = Math.cos(t) * out[s] * f;
      const z = Math.sin(t) * out[s] * f;
      push(x, o.top(x, z, f, t), z, f, 0);
    }
    idx += S;
  }
  for (let j = 1; j < SR; j++) {
    rings.push(idx);
    const q = j / SR;
    for (let s = 0; s < S; s++) {
      const t = ang[s];
      const xe = Math.cos(t) * out[s];
      const ze = Math.sin(t) * out[s];
      const yt = o.top(xe, ze, 1, t);
      const yb = bottom(xe, ze, 1, t);
      const k = 1 + (o.bulge ?? 0) * Math.sin(Math.PI * q);
      push(xe * k, yt + (yb - yt) * q, ze * k, 1, 1);
    }
    idx += S;
  }
  for (let r = R; r >= 1; r--) {
    rings.push(idx);
    const f = r / R;
    for (let s = 0; s < S; s++) {
      const t = ang[s];
      const x = Math.cos(t) * out[s] * f;
      const z = Math.sin(t) * out[s] * f;
      push(x, bottom(x, z, f, t), z, f, 2);
    }
    idx += S;
  }
  const bc = idx;
  push(0, bottom(0, 0, 0, 0), 0, 0, 2);
  const ind: number[] = [];
  const first = rings[0];
  for (let s = 0; s < S; s++) ind.push(0, first + ((s + 1) % S), first + s);
  for (let i = 0; i < rings.length - 1; i++) {
    const A = rings[i];
    const B = rings[i + 1];
    for (let s = 0; s < S; s++) {
      const s1 = (s + 1) % S;
      ind.push(A + s, A + s1, B + s1, A + s, B + s1, B + s);
    }
  }
  const last = rings[rings.length - 1];
  for (let s = 0; s < S; s++) ind.push(last + s, last + ((s + 1) % S), bc);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(colr, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(ind);
  g.computeVertexNormals();
  return g;
}

/** Revolve a profile [r, y] (bottom → top along the outside, then back down the inside for
 *  vessels) with optional per-angle radius modulation (facets, flutes, scallops). */
export function revolve(
  profile: [number, number][],
  segs = 72,
  mod?: (t: number, y: number, i: number) => number,
  color?: (r: number, y: number, t: number, i: number) => THREE.Color
) {
  const P = profile.length;
  const pos: number[] = [];
  const colr: number[] = [];
  const uv: number[] = [];
  for (let i = 0; i < P; i++) {
    const [r0, y] = profile[i];
    for (let s = 0; s < segs; s++) {
      const t = (s / segs) * TAU;
      const r = r0 * (mod ? mod(t, y, i) : 1);
      pos.push(Math.cos(t) * r, y, Math.sin(t) * r);
      uv.push(s / segs, i / (P - 1));
      const c = color ? color(r, y, t, i) : WHITE;
      colr.push(c.r, c.g, c.b);
    }
  }
  const ind: number[] = [];
  for (let i = 0; i < P - 1; i++) {
    for (let s = 0; s < segs; s++) {
      const a = i * segs + s;
      const b = i * segs + ((s + 1) % segs);
      const c = (i + 1) * segs + s;
      const d = (i + 1) * segs + ((s + 1) % segs);
      ind.push(a, c, d, a, d, b);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(colr, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(ind);
  g.computeVertexNormals();
  return g;
}

/** Sweep a round or flat cross-section along a curve (pasta, noodles, drizzles, prawns, stems). */
export function sweep(
  curve: THREE.Curve<THREE.Vector3>,
  o: {
    segs?: number;
    radial?: number;
    r: (s: number) => number;
    flat?: number;
    caps?: boolean;
    color?: (s: number, a: number) => THREE.Color;
  }
) {
  const N = o.segs ?? 48;
  const M = o.radial ?? 8;
  const frames = curve.computeFrenetFrames(N, false);
  const pos: number[] = [];
  const colr: number[] = [];
  const uv: number[] = [];
  const P = new THREE.Vector3();
  for (let i = 0; i <= N; i++) {
    const s = i / N;
    curve.getPointAt(s, P);
    const n = frames.normals[i];
    const b = frames.binormals[i];
    const rad = o.r(s);
    for (let j = 0; j < M; j++) {
      const a = (j / M) * TAU;
      let cx = Math.cos(a);
      let cy = Math.sin(a);
      let w = rad;
      let h = rad;
      if (o.flat) {
        cx = Math.sign(cx) * Math.pow(Math.abs(cx), 0.45);
        cy = Math.sign(cy) * Math.pow(Math.abs(cy), 0.45);
        h = rad * o.flat;
      }
      pos.push(P.x + n.x * cy * h + b.x * cx * w, P.y + n.y * cy * h + b.y * cx * w, P.z + n.z * cy * h + b.z * cx * w);
      uv.push(s, j / M);
      const c = o.color ? o.color(s, a) : WHITE;
      colr.push(c.r, c.g, c.b);
    }
  }
  const ind: number[] = [];
  for (let i = 0; i < N; i++) {
    for (let j = 0; j < M; j++) {
      const a = i * M + j;
      const b = i * M + ((j + 1) % M);
      const c = (i + 1) * M + j;
      const d = (i + 1) * M + ((j + 1) % M);
      ind.push(a, c, d, a, d, b);
    }
  }
  if (o.caps !== false) {
    const c0 = pos.length / 3;
    curve.getPointAt(0, P);
    pos.push(P.x, P.y, P.z);
    uv.push(0, 0.5);
    let c = o.color ? o.color(0, 0) : WHITE;
    colr.push(c.r, c.g, c.b);
    const c1 = c0 + 1;
    curve.getPointAt(1, P);
    pos.push(P.x, P.y, P.z);
    uv.push(1, 0.5);
    c = o.color ? o.color(1, 0) : WHITE;
    colr.push(c.r, c.g, c.b);
    for (let j = 0; j < M; j++) {
      ind.push(c0, j, (j + 1) % M);
      ind.push(c1, N * M + ((j + 1) % M), N * M + j);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(colr, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(ind);
  g.computeVertexNormals();
  return g;
}

/** displace every vertex along its normal */
function displace(g: THREE.BufferGeometry, fn: (x: number, y: number, z: number) => number) {
  g.computeVertexNormals();
  const p = g.attributes.position as THREE.BufferAttribute;
  const n = g.attributes.normal as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    const y = p.getY(i);
    const z = p.getZ(i);
    const d = fn(x, y, z);
    p.setXYZ(i, x + n.getX(i) * d, y + n.getY(i) * d, z + n.getZ(i) * d);
  }
  p.needsUpdate = true;
  g.computeVertexNormals();
  return g;
}

/** colour every vertex of a geometry */
function paint(g: THREE.BufferGeometry, fn: (x: number, y: number, z: number, nx: number, ny: number, nz: number) => THREE.Color) {
  if (!g.attributes.normal) g.computeVertexNormals();
  const p = g.attributes.position as THREE.BufferAttribute;
  const n = g.attributes.normal as THREE.BufferAttribute;
  const arr = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) {
    const c = fn(p.getX(i), p.getY(i), p.getZ(i), n.getX(i), n.getY(i), n.getZ(i));
    arr[i * 3] = c.r;
    arr[i * 3 + 1] = c.g;
    arr[i * 3 + 2] = c.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return g;
}

/** a leaf: tapered, curled blade with a lighter midrib */
function leafGeo(L: number, W: number, base: string, o: { curl?: number; bend?: number; tip?: number; vein?: string; lobes?: number; edge?: string } = {}) {
  const segL = 12;
  const segW = 6;
  const g = new THREE.PlaneGeometry(1, 1, segL, segW);
  const p = g.attributes.position as THREE.BufferAttribute;
  const cBase = col(base);
  const cVein = col(o.vein ?? '#c8e59a');
  const cEdge = o.edge ? col(o.edge) : shade(cBase, 0.85);
  const arr = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) {
    const u = p.getX(i) + 0.5;
    const v = p.getY(i) * 2;
    let hw = (W / 2) * Math.pow(Math.sin(Math.PI * Math.min(1, u * 0.98 + 0.01)), o.tip ?? 0.8) * (1 - 0.25 * u);
    if (o.lobes) hw *= 0.75 + 0.25 * Math.abs(Math.sin(u * Math.PI * o.lobes));
    const x = u * L - L * 0.12;
    const z = v * hw;
    const y = (o.curl ?? 0.35) * hw * v * v + (o.bend ?? 0.12) * L * u * u;
    p.setXYZ(i, x, y, z);
    const mid = smooth(0.14, 0, Math.abs(v));
    const c = mixc(mixc(cBase, cEdge, smooth(0.6, 1, Math.abs(v))), cVein, mid * 0.6);
    arr[i * 3] = c.r;
    arr[i * 3 + 1] = c.g;
    arr[i * 3 + 2] = c.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  g.computeVertexNormals();
  return g;
}

function scatter(
  geo: THREE.BufferGeometry,
  material: THREE.Material,
  n: number,
  place: (i: number, o: THREE.Object3D, c: THREE.Color) => void
) {
  const mesh = new THREE.InstancedMesh(geo, material, n);
  const o = new THREE.Object3D();
  const c = new THREE.Color();
  for (let i = 0; i < n; i++) {
    o.position.set(0, 0, 0);
    o.rotation.set(0, 0, 0);
    o.scale.set(1, 1, 1);
    c.setRGB(1, 1, 1);
    place(i, o, c);
    o.updateMatrix();
    mesh.setMatrixAt(i, o.matrix);
    mesh.setColorAt(i, c);
  }
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  mesh.computeBoundingBox();
  mesh.computeBoundingSphere();
  return mesh;
}

interface Area {
  r: number;
  spots?: [number, number][];
  spotR?: number;
  y?: number;
  dome?: number;
  jitterY?: number;
}

/** random point over a disc / mound, or around one of several spots */
function samplePos(k: Ctx, a: Area, minR = 0): [number, number, number] {
  let cx = 0;
  let cz = 0;
  let R = a.r;
  if (a.spots && a.spots.length) {
    const s = pick(k, a.spots);
    cx = s[0];
    cz = s[1];
    R = a.spotR ?? 0.3;
  }
  const rho = lerp(minR, R, Math.sqrt(k.rnd()));
  const t = k.rnd() * TAU;
  const f = R > 0 ? rho / R : 0;
  const y = (a.y ?? 0) + (a.dome ?? 0) * (1 - f * f) + (a.jitterY ?? 0) * k.rnd();
  return [cx + Math.cos(t) * rho, y, cz + Math.sin(t) * rho];
}

const outlineCircle = (k: Ctx, r: number, amt = 0.02, freq = 2, off = 0) => (t: number) =>
  r * (1 + amt * k.noise.ring(t, freq, off));
const superellipse = (half: number, n: number) => (t: number) =>
  half / Math.pow(Math.pow(Math.abs(Math.cos(t)), n) + Math.pow(Math.abs(Math.sin(t)), n), 1 / n);

// =================================================================================================
// Vessels
// =================================================================================================
function plate(k: Ctx, o: any = {}): Layer {
  const r = o.r ?? 1.38;
  const base = col(o.color ?? '#23272e');
  const prof: [number, number][] = [
    [0, 0],
    [r * 0.6, 0],
    [r * 0.64, 0.014],
    [r * 0.7, 0.024],
    [r * 0.93, 0.07],
    [r, 0.112],
    [r * 0.985, 0.128],
    [r * 0.95, 0.122],
    [r * 0.86, 0.085],
    [r * 0.72, 0.052],
    [r * 0.45, 0.046],
    [0, 0.046],
  ];
  const g = revolve(prof, 96, undefined, (rad, y, t) => {
    const n = k.noise.fbm(Math.cos(t) * rad * 3, y * 5, Math.sin(t) * rad * 3, 3);
    return shade(base, 0.92 + 0.14 * n);
  });
  const m = new THREE.Mesh(g, mat({ vc: true, rough: o.matte ? 0.6 : 0.28, clear: o.matte ? 0.2 : 0.8, clearRough: 0.15 }));
  const out = group(m);
  if (o.rim !== false) {
    const rim = new THREE.Mesh(
      new THREE.TorusGeometry(r * 0.988, 0.008, 8, 160),
      mat({ color: o.rimColor ?? '#d7aa4e', metal: 1, rough: 0.28 })
    );
    rim.rotation.x = Math.PI / 2;
    rim.position.y = 0.127;
    out.add(rim);
  }
  return layer(out, 0.046, r);
}

function bowl(k: Ctx, o: any = {}): Layer {
  const r = o.r ?? 1.12;
  const d = o.depth ?? 0.62;
  const base = col(o.color ?? '#2b2e34');
  const prof: [number, number][] = [
    [0, 0],
    [r * 0.42, 0],
    [r * 0.47, 0.02],
    [r * 0.52, 0.05],
    [r * 0.8, d * 0.36],
    [r * 0.96, d * 0.8],
    [r, d],
    [r * 0.985, d + 0.022],
    [r * 0.955, d + 0.004],
    [r * 0.925, d * 0.8],
    [r * 0.77, d * 0.38],
    [r * 0.5, 0.13],
    [0, 0.12],
  ];
  const g = revolve(prof, 96, undefined, (rad, y, t) => {
    const n = k.noise.fbm(Math.cos(t) * rad * 4, y * 6, Math.sin(t) * rad * 4, 3);
    const sp = k.noise.n3(Math.cos(t) * rad * 40, y * 40, Math.sin(t) * rad * 40);
    let c = shade(base, 0.9 + 0.18 * n);
    if (sp > 0.6) c = shade(c, 1.35);
    return c;
  });
  const out = group(new THREE.Mesh(g, mat({ vc: true, rough: 0.42, clear: 0.55, clearRough: 0.25 })));
  if (o.rim) {
    const rim = new THREE.Mesh(new THREE.TorusGeometry(r * 0.992, 0.01, 8, 160), mat({ color: '#d7aa4e', metal: 1, rough: 0.3 }));
    rim.rotation.x = Math.PI / 2;
    rim.position.y = d + 0.014;
    out.add(rim);
  }
  return layer(out, 0.12, r);
}

const GLASS_SHAPES: Record<string, { outer: [number, number][]; inner: [number, number][]; floor: number; band?: [number, number] }> = {
  highball: {
    outer: [[0, 0], [0.47, 0], [0.5, 0.03], [0.5, 1.9], [0.495, 1.95]],
    inner: [[0.47, 1.95], [0.465, 1.9], [0.465, 0.16], [0.43, 0.13], [0, 0.13]],
    floor: 0.13,
    band: [0.04, 1.9],
  },
  tumbler: {
    outer: [[0, 0], [0.5, 0], [0.54, 0.04], [0.56, 1.3], [0.555, 1.34]],
    inner: [[0.53, 1.34], [0.525, 1.3], [0.505, 0.14], [0.46, 0.11], [0, 0.11]],
    floor: 0.11,
    band: [0.05, 1.3],
  },
  sundae: {
    outer: [[0, 0], [0.5, 0], [0.52, 0.02], [0.49, 0.05], [0.13, 0.07], [0.075, 0.12], [0.07, 0.46], [0.18, 0.55], [0.42, 0.66], [0.56, 0.86], [0.6, 1.4], [0.62, 2.2], [0.615, 2.24]],
    inner: [[0.59, 2.24], [0.585, 2.2], [0.565, 1.4], [0.525, 0.88], [0.38, 0.71], [0.12, 0.645], [0, 0.64]],
    floor: 0.64,
    band: [0.7, 2.2],
  },
  shake: {
    outer: [[0, 0], [0.46, 0], [0.47, 0.03], [0.44, 0.05], [0.1, 0.07], [0.06, 0.12], [0.06, 0.3], [0.2, 0.38], [0.45, 0.55], [0.56, 0.82], [0.6, 1.7], [0.595, 1.74]],
    inner: [[0.57, 1.74], [0.565, 1.7], [0.525, 0.84], [0.41, 0.6], [0.16, 0.45], [0, 0.43]],
    floor: 0.43,
    band: [0.4, 1.7],
  },
  jar: {
    outer: [[0, 0], [0.64, 0], [0.71, 0.06], [0.72, 1.32], [0.68, 1.4], [0.68, 1.56], [0.67, 1.58]],
    inner: [[0.645, 1.58], [0.645, 1.42], [0.69, 1.34], [0.69, 0.1], [0.62, 0.075], [0, 0.075]],
    floor: 0.075,
  },
};

/** glass vessel: thin transparent walls with fresnel reflections; facets or flutes optional */
function glass(k: Ctx, o: any = {}): Layer {
  const shape = GLASS_SHAPES[o.shape ?? 'highball'];
  const scale = o.scale ?? 1;
  const prof = [...shape.outer, ...shape.inner].map(([r, y]) => [r * scale, y * scale] as [number, number]);
  const band = shape.band;
  const mod = (t: number, y: number) => {
    let m = 1;
    if (band && y > band[0] * scale && y < band[1] * scale) {
      if (o.facets) m *= 1 + 0.035 * Math.pow(Math.abs(Math.cos((t * o.facets) / 2)), 3);
      if (o.flutes) m *= 1 + 0.05 * Math.abs(Math.sin((t * o.flutes) / 2));
    }
    if (o.shape === 'jar' && y > 1.42 * scale && y < 1.56 * scale) m *= 1 + 0.012 * Math.sin(y * 140);
    return m;
  };
  const g = revolve(prof, 96, mod);
  g.deleteAttribute('color');
  const m = mat({
    color: o.tint ?? '#f4fbff',
    rough: 0.03,
    clear: 1,
    clearRough: 0.03,
    transparent: true,
    opacity: 0.2,
    depthWrite: false,
    side: THREE.DoubleSide,
    env: 2.6,
  });
  const mesh = new THREE.Mesh(g, m);
  mesh.renderOrder = 20;
  mesh.userData.noShadow = true;
  const out = group(mesh);
  const lip = new THREE.Mesh(
    new THREE.TorusGeometry(prof[shape.outer.length - 1][0], 0.012 * scale, 6, 120),
    mat({ color: '#ffffff', rough: 0.05, transparent: true, opacity: 0.45, clear: 1, depthWrite: false })
  );
  lip.rotation.x = Math.PI / 2;
  lip.position.y = prof[shape.outer.length - 1][1];
  lip.renderOrder = 21;
  out.add(lip);
  const L = layer(out, shape.floor * scale, shape.outer.reduce((a, p) => Math.max(a, p[0]), 0) * scale);
  (L as any).innerR = (y: number) => {
    // inner radius of the glass at height y (for liquid layers)
    const inner = shape.inner.map(([r, yy]) => [r * scale, yy * scale]);
    for (let i = 0; i < inner.length - 1; i++) {
      const [r0, y0] = inner[i];
      const [r1, y1] = inner[i + 1];
      if ((y <= y0 && y >= y1) || (y >= y0 && y <= y1)) return lerp(r0, r1, (y - y0) / (y1 - y0 || 1));
    }
    return inner[2][0];
  };
  return L;
}

function ramekin(k: Ctx, o: any = {}): Layer {
  const r = o.r ?? 0.27;
  const h = o.h ?? 0.2;
  const prof: [number, number][] = [
    [0, 0], [r * 0.85, 0], [r * 0.95, 0.02], [r, h * 0.5], [r, h], [r * 0.95, h + 0.01], [r * 0.88, h * 0.95], [r * 0.86, 0.05], [0, 0.045],
  ];
  const cup = new THREE.Mesh(revolve(prof, 48), mat({ color: o.cup ?? '#f2efe8', rough: 0.25, clear: 0.8 }));
  const sauceTop = slab({
    outline: () => r * 0.86,
    top: (x, z) => h * 0.82 + 0.006 * k.noise.fbm(x * 9, z * 9, 2),
    bottom: () => 0.05,
    rings: 6,
    segs: 48,
    sideRows: 1,
    uvR: r,
  });
  const tex = o.specks ? speckTexture(k, o.color ?? '#f4f1e6', o.specks, 0.18, 128) : null;
  const sauceM = new THREE.Mesh(sauceTop, mat({ color: tex ? '#ffffff' : o.color ?? '#f4f1e6', map: tex, rough: 0.2, clear: 0.9 }));
  const out = group(cup, sauceM);
  return layer(out, h + 0.02, r);
}

function steamer(k: Ctx, o: any = {}): Layer {
  const r = o.r ?? 1.28;
  const h = o.h ?? 0.4;
  const wall: [number, number][] = [
    [r - 0.06, 0], [r, 0], [r, h], [r - 0.02, h + 0.02], [r - 0.05, h], [r - 0.05, 0.02],
  ];
  const g = revolve(wall, 128, undefined, (rad, y, t) => {
    const slat = Math.abs(Math.sin(t * 60)) > 0.92 ? 0.78 : 1;
    const band = y < 0.06 || y > h - 0.07 ? 0.82 : 1;
    const n = k.noise.n3(Math.cos(t) * 6, y * 30, Math.sin(t) * 6);
    return shade(col('#b39770'), slat * band * (0.92 + 0.12 * n));
  });
  const w = new THREE.Mesh(g, mat({ vc: true, rough: 0.7 }));
  const floor = slab({
    outline: () => r - 0.05,
    top: () => 0.05,
    bottom: () => 0.01,
    rings: 10,
    segs: 96,
    sideRows: 1,
    color: (x, y, z) => shade(col('#ad9068'), Math.abs(Math.sin(x * 26)) > 0.9 ? 0.72 : 0.95 + 0.08 * k.noise.n3(x * 3, z * 30, 4)),
  });
  const liner = slab({ outline: () => r - 0.12, top: () => 0.062, bottom: () => 0.052, rings: 6, segs: 96, sideRows: 1 });
  const out = group(w, new THREE.Mesh(floor, mat({ vc: true, rough: 0.75 })), new THREE.Mesh(liner, mat({ color: '#f1ede2', rough: 0.85 })));
  return layer(out, 0.065, r);
}

function skillet(k: Ctx, o: any = {}): Layer {
  const r = o.r ?? 1.25;
  const prof: [number, number][] = [
    [0, 0], [r * 0.85, 0], [r * 0.95, 0.04], [r, 0.22], [r * 0.97, 0.24], [r * 0.93, 0.2], [r * 0.84, 0.07], [0, 0.065],
  ];
  const g = revolve(prof, 96, undefined, (rad, y, t) => shade(col('#2a2a2d'), 0.85 + 0.25 * k.noise.fbm(Math.cos(t) * 5, y * 8, Math.sin(t) * 5)));
  const pan = new THREE.Mesh(g, mat({ vc: true, rough: 0.55, metal: 0.4 }));
  const handle = new THREE.Mesh(new RoundedBoxGeometry(0.7, 0.07, 0.16, 2, 0.03), mat({ color: '#29292c', rough: 0.5, metal: 0.4 }));
  handle.position.set(r + 0.32, 0.19, 0);
  handle.rotation.z = 0.12;
  return layer(group(pan, handle), 0.065, r);
}

function waffleBowl(k: Ctx, o: any = {}): Layer {
  const r = o.r ?? 0.95;
  const d = o.depth ?? 0.55;
  const prof: [number, number][] = [
    [0, 0], [r * 0.3, 0], [r * 0.6, d * 0.2], [r * 0.88, d * 0.65], [r, d], [r * 0.95, d + 0.02], [r * 0.92, d * 0.95], [r * 0.8, d * 0.62], [r * 0.55, d * 0.24], [0, 0.05],
  ];
  const g = revolve(
    prof,
    128,
    (t, y) => (y > d * 0.8 ? 1 + 0.05 * Math.sin(t * 9) * smooth(d * 0.8, d, y) : 1),
    (rad, y, t) => {
      const a = t * 9;
      const lines = Math.max(
        Math.pow(Math.abs(Math.sin(a + y * 14)), 24),
        Math.pow(Math.abs(Math.sin(a - y * 14)), 24)
      );
      return mixc(mixc('#dba24f', '#e8bd6c', k.noise.n3(Math.cos(t) * 4, y * 4, Math.sin(t) * 4)), '#9c5b1c', lines * 0.85);
    }
  );
  return layer(group(new THREE.Mesh(g, mat({ vc: true, rough: 0.5, clear: 0.25 }))), 0.06, r);
}

// =================================================================================================
// Breads and bases
// =================================================================================================
function bunBottom(k: Ctx, o: any = {}): Layer {
  const r = o.r ?? 1.0;
  const h = o.h ?? 0.26;
  const tex = crumbTexture(k, { base: '#efd29a', toast: '#c98a3c', toastAmt: 0.75 });
  const g = slab({
    outline: outlineCircle(k, r, 0.015, 2.2, 1),
    top: (x, z) => h + 0.006 * k.noise.fbm(x * 6, z * 6, 1.3),
    bottom: (x, z, f) => 0.03 * Math.pow(f, 8),
    rings: 14,
    segs: 112,
    sideRows: 6,
    bulge: 0.04,
    uvR: r,
    color: (x, y, z, f, part) =>
      part === 0 ? WHITE : mixc('#d18c3c', '#9a571d', 1 - y / h + 0.25 * k.noise.n3(x * 3, y * 7, z * 3)),
  });
  return layer(new THREE.Mesh(g, mat({ map: tex, vc: true, rough: 0.58, sheen: 0.2, sheenColor: '#ffe2b0' })), h, r);
}

function bunTop(k: Ctx, o: any = {}): Layer {
  const r = o.r ?? 1.04;
  const h = o.h ?? 0.62;
  const base = 0.1;
  const domeY = (f: number) => base + (h - base) * Math.pow(Math.max(0, 1 - Math.pow(f, 2.3)), 0.55);
  const topFn = (x: number, z: number, f: number) => domeY(f) + 0.014 * k.noise.fbm(x * 2.5, z * 2.5, 4.1);
  const outline = outlineCircle(k, r, 0.018, 2, 2);
  const g = slab({
    outline,
    top: topFn,
    rings: 28,
    segs: 128,
    sideRows: 4,
    bulge: 0.02,
    color: (x, y, z, f, part) => {
      if (part === 2) return col('#efd8a6');
      const tt = clamp01((y - base) / (h - base));
      let c = mixc('#e9b66e', '#c57527', smooth(0, 0.35, tt));
      c = mixc(c, '#93460f', smooth(0.35, 0.98, tt));
      if (part === 1) c = mixc('#f1d29a', '#dda15a', y / base);
      return shade(c, 0.93 + 0.14 * k.noise.n3(x * 5, y * 5, z * 5));
    },
  });
  const bun = new THREE.Mesh(g, mat({ vc: true, rough: 0.36, clear: 0.6, clearRough: 0.25 }));
  const out = group(bun);
  const nSeeds = o.seeds ?? 90;
  if (nSeeds > 0) {
    const sg = new THREE.SphereGeometry(1, 10, 6);
    sg.scale(0.034, 0.011, 0.018);
    const e = 0.01;
    out.add(
      scatter(sg, mat({ rough: 0.5, sheen: 0.3 }), nSeeds, (i, d, c) => {
        const f = Math.sqrt(k.rnd()) * 0.8;
        const t = k.rnd() * TAU;
        const x = Math.cos(t) * f * r;
        const z = Math.sin(t) * f * r;
        const y = topFn(x, z, f);
        const fx = Math.hypot(x + e, z) / r;
        const fz = Math.hypot(x, z + e) / r;
        const n = new THREE.Vector3(-(topFn(x + e, z, fx) - y) / e, 1, -(topFn(x, z + e, fz) - y) / e).normalize();
        d.position.set(x, y + 0.004, z);
        d.quaternion.setFromUnitVectors(UP, n);
        d.rotateY(k.rnd() * Math.PI);
        c.copy(k.rnd() < 0.12 ? col('#d6af6b') : col('#f3e5c0')).multiplyScalar(0.92 + k.rnd() * 0.12);
      })
    );
  }
  return layer(out, h, r);
}

function toast(k: Ctx, o: any = {}): Layer {
  const s = o.s ?? 0.98;
  const h = o.h ?? 0.16;
  const tex = crumbTexture(k, { square: true, base: '#ecc98a', toast: '#c4832f', toastAmt: 0.7, crust: '#8d4f1d', crustW: 0.1 });
  const g = slab({
    outline: (t) => superellipse(s, 5)(t) * (1 + 0.01 * k.noise.ring(t, 3, 4)),
    top: (x, z) => h + 0.006 * k.noise.fbm(x * 5, z * 5, 2),
    bottom: (x, z) => 0.004 * k.noise.fbm(x * 5, z * 5, 6),
    rings: 16,
    segs: 128,
    sideRows: 4,
    bulge: 0.03,
    uvR: s * 1.02,
    color: (x, y, z, f, part) => (part === 0 ? WHITE : mixc('#ad682a', '#7c4419', k.noise.n3(x * 4, y * 9, z * 4) * 0.5 + 0.5)),
  });
  return layer(new THREE.Mesh(g, mat({ map: tex, vc: true, rough: 0.62 })), h, s * 1.12);
}

function waffle(k: Ctx, o: any = {}): Layer {
  const s = o.s ?? 0.96;
  const h = o.h ?? 0.24;
  const grid = o.grid ?? 4;
  const cell = (2 * s) / grid;
  const pocket = (x: number, z: number) => {
    const u = (x + s) / cell;
    const v = (z + s) / cell;
    const fu = u - Math.floor(u) - 0.5;
    const fv = v - Math.floor(v) - 0.5;
    return smooth(0.43, 0.33, Math.max(Math.abs(fu), Math.abs(fv)));
  };
  const outline = o.round ? outlineCircle(k, s, 0.03, 2, 5) : (t: number) => superellipse(s, 7)(t) * (1 + 0.012 * k.noise.ring(t, 3, 5));
  const g = slab({
    outline,
    top: (x, z, f) => h - 0.11 * pocket(x, z) * smooth(1.0, 0.92, f) + 0.006 * k.noise.fbm(x * 5, z * 5, 7),
    rings: 46,
    segs: 184,
    sideRows: 4,
    bulge: 0.04,
    color: (x, y, z, f, part) => {
      if (part !== 0) return mixc('#c27b32', '#a2611f', k.noise.n3(x * 4, y * 8, z * 4) * 0.5 + 0.5);
      const pk = pocket(x, z) * smooth(1.0, 0.92, f);
      let c = mixc('#b46e28', '#e2ab55', pk);
      const sp = k.noise.n3(x * 11, z * 11, 3.3);
      if (sp > 0.45) c = mixc(c, '#7d3e10', smooth(0.45, 0.75, sp) * 0.8);
      return shade(c, 0.94 + 0.1 * k.noise.n3(x * 20, z * 20, 9));
    },
  });
  return layer(new THREE.Mesh(g, mat({ vc: true, rough: 0.46, clear: 0.35, clearRough: 0.35 })), h, s * 1.1);
}

function parota(k: Ctx, o: any = {}): Layer {
  const r = o.r ?? 0.95;
  const h = o.h ?? 0.085;
  const spiral = (x: number, z: number, t: number) => Math.sin((TAU * Math.hypot(x, z)) / 0.085 - t);
  const g = slab({
    outline: (t) => r * (1 + 0.04 * k.noise.ring(t, 2.5, 6) + 0.018 * Math.sin(t * 26 + 2 * k.noise.ring(t, 3, 2))),
    top: (x, z, f, t) => h * (0.85 + 0.15 * (1 - f * f)) + 0.011 * spiral(x, z, t) * (0.5 + 0.5 * f) + 0.007 * k.noise.fbm(x * 4, z * 4, 3),
    bottom: (x, z) => 0.004 * k.noise.fbm(x * 4, z * 4, 9),
    rings: 34,
    segs: 160,
    sideRows: 3,
    bulge: 0.15,
    color: (x, y, z, f, part) => {
      if (part !== 0) return col('#d39a45');
      const t = Math.atan2(z, x);
      let c = mixc('#e7bb67', '#c98a3c', spiral(x, z, t) * 0.5 + 0.5);
      const b = k.noise.fbm(x * 5, z * 5, 4);
      c = mixc(c, '#9a571c', smooth(0.25, 0.6, b) * 0.75);
      return c;
    },
  });
  return layer(new THREE.Mesh(g, mat({ vc: true, rough: 0.45, clear: 0.45, clearRough: 0.3 })), h + 0.012, r);
}

function rotiPile(k: Ctx, o: any = {}): Layer {
  const r = o.r ?? 0.9;
  const h = o.h ?? 0.36;
  const strip = new RoundedBoxGeometry(0.34, 0.022, 0.11, 1, 0.01);
  const area: Area = { r, y: 0.03, dome: h };
  const pile = scatter(strip, mat({ rough: 0.55, clear: 0.25 }), o.n ?? 170, (i, d, c) => {
    const [x, y, z] = samplePos(k, area);
    d.position.set(x, y * rr(k, 0.35, 1), z);
    d.rotation.set(rr(k, -0.6, 0.6), k.rnd() * Math.PI, rr(k, -0.6, 0.6));
    d.scale.set(rr(k, 0.6, 1.2), 1, rr(k, 0.8, 1.2));
    c.copy(col(pick(k, ['#dba851', '#c8893a', '#e6c07c', '#b9732c', '#d39a49'])));
  });
  const veg = scatter(new THREE.BoxGeometry(0.05, 0.05, 0.05), mat({ rough: 0.45, clear: 0.4 }), 60, (i, d, c) => {
    const [x, y, z] = samplePos(k, area);
    d.position.set(x, y * rr(k, 0.4, 1) + 0.02, z);
    d.rotation.set(k.rnd() * 3, k.rnd() * 3, k.rnd() * 3);
    d.scale.set(rr(k, 0.7, 1.6), rr(k, 0.5, 1), rr(k, 0.7, 1.3));
    c.copy(col(pick(k, ['#e8681a', '#4f8f2c', '#f0c35a', '#7aa53a'])));
  });
  return layer(group(pile, veg), h + 0.06, r);
}

function bao(k: Ctx, o: any = {}): Layer {
  const spots: [number, number, number][] = o.spots ?? [[0, 0, 0]];
  const upper = o.part === 'upper';
  const rx = o.rx ?? 0.44;
  const rz = o.rz ?? 0.3;
  const out = new THREE.Group();
  for (const [sx, sz, rot] of spots) {
    const g = slab({
      outline: (t) => 1 / Math.sqrt(Math.pow(Math.cos(t) / rx, 2) + Math.pow(Math.sin(t) / rz, 2)),
      top: (x, z, f) => (upper ? 0.05 + 0.13 * Math.sqrt(Math.max(0, 1 - Math.pow(f, 2.4))) : 0.085 + 0.025 * (1 - f * f)) + 0.006 * k.noise.fbm(x * 6, z * 6, 4),
      bottom: (x, z, f) => 0.03 * Math.pow(f, 4),
      rings: 12,
      segs: 88,
      sideRows: 5,
      bulge: 0.22,
      color: (x, y, z) => shade(col('#f7f2e8'), 0.95 + 0.06 * k.noise.n3(x * 6, y * 6, z * 6)),
    });
    const m = new THREE.Mesh(g, mat({ vc: true, rough: 0.78, sheen: 0.7, sheenColor: '#ffffff', sheenRough: 0.6 }));
    m.position.set(sx, 0, sz);
    m.rotation.y = rot;
    out.add(m);
  }
  return layer(out, upper ? 0.2 : 0.12, 1.0);
}

// =================================================================================================
// Proteins
// =================================================================================================
function patty(k: Ctx, o: any = {}): Layer {
  const r = o.r ?? 0.98;
  const h = o.h ?? 0.23;
  const g = slab({
    outline: (t) => r * (1 + 0.05 * k.noise.ring(t, 1.7) + 0.03 * k.noise.ring(t, 5.5, 3) + 0.012 * k.noise.ring(t, 14, 7)),
    top: (x, z, f) => h * (0.9 + 0.1 * (1 - f * f)) + 0.02 * k.noise.fbm(x * 3, z * 3, 2) + 0.008 * k.noise.n3(x * 14, z * 14, 5),
    bottom: (x, z) => 0.012 * k.noise.fbm(x * 3, z * 3, 9),
    rings: 24,
    segs: 144,
    sideRows: 6,
    bulge: 0.07,
    color: (x, y, z, f, part) => {
      const n = k.noise.fbm(x * 4, y * 4 + 3, z * 4, 3);
      const m = k.noise.n3(x * 16, y * 16, z * 16);
      let c = mixc('#4c2814', '#2e170c', smooth(-0.1, 0.35, n));
      c = mixc(c, '#7a4422', smooth(0.45, 0.8, m));
      c = mixc(c, '#190c06', smooth(0.35, 0.6, n) * 0.6);
      if (part === 1) c = mixc(c, '#5d3219', 0.35);
      return c;
    },
  });
  return layer(new THREE.Mesh(g, mat({ vc: true, rough: 0.56, clear: 0.35, clearRough: 0.45 })), h + 0.025, r * 1.05);
}

function chickenSlices(k: Ctx, o: any = {}): Layer {
  const n = o.n ?? 5;
  const len = o.len ?? 0.95;
  const w = o.w ?? 0.3;
  const th = o.th ?? 0.07;
  const out = new THREE.Group();
  const geo = displace(new RoundedBoxGeometry(len, th, w * 0.75, 3, 0.03), (x, y, z) => 0.006 * k.noise.n3(x * 12, y * 12, z * 12));
  paint(geo, (x, y, z, nx, ny) => {
    if (ny > 0.55) {
      const stripe = smooth(0.7, 0.95, Math.sin((x * 0.7 + z * 0.7) * 30));
      let c = mixc('#d49a52', '#b06d2a', k.noise.n3(x * 6, 1, z * 6) * 0.5 + 0.5);
      c = mixc(c, '#4f250c', stripe * 0.85);
      if (o.herb && k.noise.n3(x * 55, 2, z * 55) > 0.74) c = col('#40602a');
      return c;
    }
    return mixc('#efe2c9', '#e3cfaf', k.noise.n3(x * 8, y * 8, z * 8) * 0.5 + 0.5);
  });
  const m = mat({ vc: true, rough: 0.5, clear: 0.3, clearRough: 0.4 });
  const spread = o.spread ?? 0.95;
  for (let i = 0; i < n; i++) {
    const s = new THREE.Mesh(geo, m);
    const t = n === 1 ? 0 : i / (n - 1) - 0.5;
    // slices lean on each other like a fanned, carved breast
    const lean = o.lean ?? -0.42;
    s.position.set(t * 0.12, th / 2 + 0.03 + (lean === 0 ? i * 0.004 : 0), t * spread);
    s.rotation.set(lean, (o.angle ?? 0.35) + rr(k, -0.06, 0.06), 0);
    out.add(s);
  }
  return layer(out, th + 0.05, Math.max(len, spread) * 0.65);
}

function wingGeos(k: Ctx) {
  const drum = sweep(new THREE.CatmullRomCurve3([new THREE.Vector3(-0.22, 0, 0), new THREE.Vector3(0, 0.01, 0.02), new THREE.Vector3(0.22, 0, 0)]), {
    segs: 28,
    radial: 14,
    r: (s) => 0.036 + 0.07 * smooth(0.05, 0.6, s) * (1 - 0.45 * smooth(0.85, 1, s)),
  });
  displace(drum, (x, y, z) => 0.009 * k.noise.n3(x * 26, y * 26, z * 26));
  const flat = sweep(new THREE.LineCurve3(new THREE.Vector3(-0.18, 0, 0), new THREE.Vector3(0.18, 0, 0)), {
    segs: 20,
    radial: 14,
    flat: 0.45,
    r: (s) => 0.08 * Math.pow(Math.sin(Math.PI * clamp01(s * 0.96 + 0.02)), 0.45),
  });
  displace(flat, (x, y, z) => 0.008 * k.noise.n3(x * 26, y * 26, z * 26));
  return [drum, flat];
}

function wings(k: Ctx, o: any = {}): Layer {
  const glazes: Record<string, [string, string, string]> = {
    gochujang: ['#8f2410', '#b83c1c', '#3f0c04'],
    bbq: ['#5a1f0c', '#7a3016', '#230a03'],
  };
  const [a, b, dark] = glazes[o.glaze ?? 'gochujang'];
  const [drum, flat] = wingGeos(k);
  for (const g of [drum, flat]) {
    paint(g, (x, y, z) => {
      const n = k.noise.fbm(x * 9, y * 9, z * 9, 3);
      let c = mixc(a, b, n * 0.5 + 0.5);
      c = mixc(c, dark, smooth(0.25, 0.55, k.noise.n3(x * 22, y * 22, z * 22)) * 0.7);
      return c;
    });
  }
  const m = mat({ vc: true, rough: 0.26, clear: 1, clearRough: 0.16 });
  const boneGeo = new THREE.CapsuleGeometry(0.018, 0.04, 3, 8);
  boneGeo.rotateZ(Math.PI / 2);
  boneGeo.translate(-0.235, 0, 0);
  const boneMat = mat({ color: '#efe3cc', rough: 0.45, clear: 0.3 });
  const out = new THREE.Group();
  const n = o.n ?? 8;
  const R = o.r ?? 0.72;
  for (let i = 0; i < n; i++) {
    const isDrum = i % 2 === 0;
    const piece = new THREE.Mesh(isDrum ? drum : flat, m);
    if (isDrum) piece.add(new THREE.Mesh(boneGeo, boneMat));
    piece.scale.setScalar(o.scale ?? 1.5);
    const upper = i >= n - 3;
    const t = (i / n) * TAU + rr(k, -0.3, 0.3);
    const rad = upper ? rr(k, 0, 0.3) : rr(k, 0.3, R);
    piece.position.set(Math.cos(t) * rad, upper ? 0.24 : 0.1, Math.sin(t) * rad);
    piece.rotation.set(rr(k, -0.25, 0.25), k.rnd() * TAU, rr(k, -0.2, 0.2));
    out.add(piece);
  }
  return layer(out, 0.36, R + 0.3);
}

function roastChicken(k: Ctx, o: any = {}): Layer {
  const peri = o.tone === 'peri';
  const skin = peri ? ['#b8441c', '#8a2a0f', '#3b1206', '#c92a12'] : ['#b8702a', '#7e3f12', '#4a2109', '#2e4a1a'];
  const body = new THREE.SphereGeometry(1, 96, 64);
  const p = body.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    let x = p.getX(i) * 0.78;
    let y = p.getY(i) * 0.5;
    const z = p.getZ(i) * 0.6;
    if (y > 0) y += 0.07 * Math.exp(-z * z * 26) * (1 - Math.pow(x / 0.78, 2));
    if (y < -0.08) y = -0.08 + (y + 0.08) * 0.35;
    x *= 1 - 0.12 * smooth(0.3, 0.78, -x) * (y < 0 ? 1 : 0.4);
    p.setXYZ(i, x, y + 0.3, z);
  }
  displace(body, (x, y, z) => 0.016 * k.noise.fbm(x * 4, y * 4, z * 4));
  const skinColor = (x: number, y: number, z: number) => {
    const n = k.noise.fbm(x * 5, y * 5, z * 5, 3);
    let c = mixc(skin[0], skin[1], smooth(0.35, 0.8, y) * 0.8 + n * 0.3);
    c = mixc(c, skin[2], smooth(0.3, 0.6, k.noise.n3(x * 14, y * 14, z * 14)) * 0.65);
    if (k.noise.n3(x * 60, y * 60, z * 60) > 0.62) c = col(skin[3]);
    if (y < 0.12) c = mixc(c, peri ? '#d46a34' : '#d79a4c', 0.5);
    return c;
  };
  paint(body, skinColor);
  const m = mat({ vc: true, rough: 0.33, clear: 0.85, clearRough: 0.22 });
  const out = group(new THREE.Mesh(body, m));
  for (const side of [-1, 1]) {
    const leg = sweep(
      new THREE.CatmullRomCurve3([
        new THREE.Vector3(-0.25, 0.28, side * 0.38),
        new THREE.Vector3(-0.55, 0.46, side * 0.46),
        new THREE.Vector3(-0.74, 0.66, side * 0.4),
      ]),
      { segs: 30, radial: 18, r: (s) => 0.2 * (1 - s * 0.72) + 0.02 }
    );
    displace(leg, (x, y, z) => 0.012 * k.noise.fbm(x * 5, y * 5, z * 5));
    paint(leg, skinColor);
    out.add(new THREE.Mesh(leg, m));
    const knob = new THREE.Mesh(new THREE.SphereGeometry(0.045, 12, 8), mat({ color: '#f1e6cf', rough: 0.5 }));
    knob.position.set(-0.78, 0.71, side * 0.39);
    out.add(knob);
    const wing = sweep(
      new THREE.CatmullRomCurve3([
        new THREE.Vector3(0.3, 0.38, side * 0.44),
        new THREE.Vector3(0.48, 0.28, side * 0.54),
        new THREE.Vector3(0.56, 0.14, side * 0.46),
      ]),
      { segs: 20, radial: 14, r: (s) => 0.085 * (1 - s * 0.5) }
    );
    paint(wing, skinColor);
    out.add(new THREE.Mesh(wing, m));
  }
  out.scale.setScalar(o.scale ?? 1.05);
  return layer(out, 0.86, 0.95);
}

function prawnGeo(k: Ctx, o: { r?: number; color?: [string, string] } = {}) {
  const R = o.r ?? 0.13;
  const pts: THREE.Vector3[] = [];
  for (let i = 0; i <= 10; i++) {
    const a = lerp(0.15 * Math.PI, 1.55 * Math.PI, i / 10);
    const rad = R * (1 - 0.25 * (i / 10));
    pts.push(new THREE.Vector3(Math.cos(a) * rad, 0, Math.sin(a) * rad));
  }
  const [c1, c2] = o.color ?? ['#e4572c', '#f6c3a4'];
  const g = sweep(new THREE.CatmullRomCurve3(pts), {
    segs: 44,
    radial: 12,
    r: (s) => (0.058 * (1 - s) + 0.014) * (1 + 0.07 * Math.max(0, Math.sin(s * Math.PI * 14))),
    color: (s, a) => {
      const band = Math.max(0, Math.sin(s * Math.PI * 14));
      let c = mixc(c1, c2, band * 0.55);
      if (Math.sin(a) > 0.6) c = shade(c, 0.85);
      return c;
    },
  });
  const tail = new THREE.ConeGeometry(0.045, 0.09, 6, 1);
  tail.scale(1, 1, 0.35);
  tail.rotateZ(Math.PI / 2);
  const endA = 1.55 * Math.PI;
  tail.translate(Math.cos(endA) * R * 0.75 + 0.03, 0, Math.sin(endA) * R * 0.75);
  tail.deleteAttribute('uv');
  g.deleteAttribute('uv');
  paint(tail, () => col('#c53a1a'));
  return mergeGeometries([g, tail]) as THREE.BufferGeometry;
}

function prawns(k: Ctx, o: any = {}): Layer {
  const g = prawnGeo(k);
  const area: Area = { r: o.r ?? 0.6, spots: o.spots, y: o.y ?? 0.05, dome: o.dome ?? 0.05 };
  const mesh = scatter(g, mat({ vc: true, rough: 0.3, clear: 0.9, clearRough: 0.18 }), o.n ?? 6, (i, d) => {
    const [x, y, z] = samplePos(k, area);
    d.position.set(x, y, z);
    d.rotation.set(rr(k, -0.3, 0.3), k.rnd() * TAU, rr(k, -0.3, 0.3));
    d.scale.setScalar(rr(k, 0.9, 1.15));
  });
  return layer(mesh, 0.16, area.r + 0.15);
}

function prawnSkewers(k: Ctx, o: any = {}): Layer {
  const n = o.n ?? 2;
  const g = prawnGeo(k);
  const out = new THREE.Group();
  const pm = mat({ vc: true, rough: 0.3, clear: 0.9, clearRough: 0.18 });
  for (let s = 0; s < n; s++) {
    const z = n === 1 ? 0 : (s / (n - 1) - 0.5) * 0.7;
    const stick = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 2.1, 8), mat({ color: '#d9b989', rough: 0.7 }));
    stick.rotation.z = Math.PI / 2;
    stick.position.set(0, 0.12, z);
    out.add(stick);
    for (let i = 0; i < 4; i++) {
      const pr = new THREE.Mesh(g, pm);
      pr.position.set(-0.6 + i * 0.4, 0.12, z);
      pr.rotation.set(Math.PI / 2, 0, rr(k, -0.2, 0.2));
      pr.scale.setScalar(1.3);
      out.add(pr);
    }
  }
  return layer(out, 0.26, 1.05);
}

function lobster(k: Ctx, o: any = {}): Layer {
  const g = slab({
    outline: outlineCircle(k, 0.13, 0.05, 2, 3),
    top: (x, z) => 0.075 + 0.005 * k.noise.n3(x * 30, z * 30, 2),
    rings: 8,
    segs: 48,
    sideRows: 3,
    bulge: 0.1,
    color: (x, y, z, f, part) => {
      if (part === 1 || f > 0.72) return mixc('#d9442a', '#f6c7b2', Math.max(0, Math.sin(y * 90)) * 0.5);
      return mixc('#fbf3e9', '#f3d3c4', f);
    },
  });
  const area: Area = { r: o.r ?? 0.55, y: o.y ?? 0.02, dome: o.dome ?? 0.06 };
  const mesh = scatter(g, mat({ vc: true, rough: 0.35, clear: 0.7 }), o.n ?? 6, (i, d) => {
    const t = (i / (o.n ?? 6)) * TAU + rr(k, -0.2, 0.2);
    const rad = rr(k, 0.15, area.r);
    d.position.set(Math.cos(t) * rad, (area.y ?? 0) + (area.dome ?? 0) * (1 - (rad / area.r) ** 2), Math.sin(t) * rad);
    d.rotation.set(rr(k, -0.35, 0.35), k.rnd() * TAU, rr(k, -0.35, 0.35));
  });
  return layer(mesh, 0.15, area.r + 0.15);
}

/** generic rounded chunks (chicken pieces, meat, brownie, mango, feta, ...) */
function chunks(k: Ctx, o: any = {}): Layer {
  const s = o.size ?? 0.12;
  const geo = displace(new RoundedBoxGeometry(s, s * (o.flat ?? 0.85), s * 0.9, 2, s * 0.22), (x, y, z) => (o.rough ?? 0.012) * k.noise.n3(x * 30, y * 30, z * 30));
  const colors: string[] = o.colors ?? ['#d9b48a'];
  const area: Area = { r: o.r ?? 0.7, spots: o.spots, spotR: o.spotR, y: o.y ?? 0.04, dome: o.dome ?? 0.06, jitterY: o.jitterY ?? 0.04 };
  const mesh = scatter(geo, mat({ rough: o.matRough ?? 0.45, clear: o.gloss ?? 0.4, clearRough: 0.25 }), o.n ?? 16, (i, d, c) => {
    const [x, y, z] = samplePos(k, area);
    d.position.set(x, y, z);
    d.rotation.set(k.rnd() * TAU, k.rnd() * TAU, k.rnd() * TAU);
    d.scale.setScalar(rr(k, 0.75, 1.25));
    c.copy(col(pick(k, colors))).multiplyScalar(rr(k, 0.9, 1.08));
  });
  return layer(mesh, (o.y ?? 0.04) + (o.dome ?? 0.06) + s, area.r + s);
}

function mushrooms(k: Ctx, o: any = {}): Layer {
  const disc = slab({
    outline: (t) => 1 / Math.sqrt(Math.pow(Math.cos(t) / 0.11, 2) + Math.pow(Math.sin(t) / 0.075, 2)),
    top: (x, z) => 0.045 + 0.004 * k.noise.n3(x * 40, z * 40, 1),
    rings: 6,
    segs: 40,
    sideRows: 3,
    bulge: 0.15,
    color: (x, y, z, f, part) => {
      if (part === 0) return Math.abs(Math.sin((x + z) * 60)) > 0.85 || Math.abs(Math.sin((x - z) * 60)) > 0.85 ? col('#3a1a0a') : mixc('#6b3517', '#8a4a22', f);
      return col('#e9d8bd');
    },
  });
  const area: Area = { r: 0.25, spots: o.spots, spotR: 0.2, y: o.y ?? 0.0, jitterY: 0.04 };
  const mesh = scatter(disc, mat({ vc: true, rough: 0.25, clear: 1, clearRough: 0.12 }), o.n ?? 12, (i, d) => {
    const [x, y, z] = samplePos(k, area);
    d.position.set(x, y, z);
    d.rotation.set(rr(k, -0.4, 0.4), k.rnd() * TAU, rr(k, -0.4, 0.4));
  });
  return layer(mesh, 0.1, 1.0);
}

function egg(k: Ctx, o: any = {}): Layer {
  const r = o.r ?? 0.55;
  const white = slab({
    outline: (t) => r * (1 + 0.14 * k.noise.ring(t, 1.5, 8) + 0.04 * k.noise.ring(t, 6, 2)),
    top: (x, z, f) => 0.035 * (1 - f * f * 0.6) + 0.006 * k.noise.fbm(x * 8, z * 8, 3),
    rings: 14,
    segs: 112,
    sideRows: 2,
    bulge: 0.3,
    color: (x, y, z, f) => mixc('#fbfaf4', '#c98d3f', smooth(0.82, 1, f) * (0.5 + 0.5 * k.noise.n3(x * 20, 0, z * 20))),
  });
  const yolk = new THREE.Mesh(new THREE.SphereGeometry(0.18, 32, 16, 0, TAU, 0, Math.PI / 2), mat({ color: '#f4a10e', rough: 0.12, clear: 1, clearRough: 0.05 }));
  yolk.scale.set(1, 0.65, 1);
  yolk.position.set(0.05, 0.03, -0.04);
  return layer(group(new THREE.Mesh(white, mat({ vc: true, rough: 0.3, clear: 0.7 })), yolk), 0.15, r);
}

// =================================================================================================
// Dairy, sauces and desserts
// =================================================================================================
function cheese(k: Ctx, o: any = {}): Layer {
  const s = o.size ?? 1.0;
  const th = o.th ?? 0.028;
  const support = o.support ?? 0.95;
  const dr = o.droop ?? 1;
  const g = slab({
    outline: (t) => superellipse(s, 6)(t) * (1 + 0.02 * k.noise.ring(t, 3, 9)),
    top: () => th,
    bottom: () => 0,
    rings: 26,
    segs: 128,
    sideRows: 2,
    color: (x, y, z) => shade(col(o.color ?? '#f2a51e'), 0.96 + 0.06 * k.noise.n3(x * 8, 0, z * 8)),
  });
  const p = g.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    const z = p.getZ(i);
    const rho = Math.hypot(x, z);
    if (rho > support) {
      const d = rho - support;
      const t = Math.atan2(z, x);
      const drop = dr * (0.5 * d + 1.1 * d * d) * (1 + 0.45 * k.noise.ring(t, 4, 3));
      const pull = 1 - 0.35 * Math.min(d, 0.3);
      p.setXYZ(i, x * pull, p.getY(i) - drop, z * pull);
    }
  }
  g.computeVertexNormals();
  g.rotateY(o.rot ?? k.rnd() * TAU);
  const m = new THREE.Mesh(g, mat({ vc: true, rough: 0.3, clear: 0.6, clearRough: 0.2, sheen: 0.8, sheenColor: '#ffd98a', sheenRough: 0.5, side: THREE.DoubleSide }));
  return layer(m, th + 0.004, s * 1.12);
}

function sauce(k: Ctx, o: any = {}): Layer {
  const r = o.r ?? 0.82;
  const h = o.h ?? 0.035;
  const drips = o.drips ?? 0;
  const g = slab({
    outline: (t) => r * (1 + (o.wobble ?? 0.12) * k.noise.ring(t, 1.4, 2) + 0.05 * k.noise.ring(t, 4, 5)),
    top: (x, z, f) => (o.dome ?? 0) * (1 - f * f) + h * Math.sqrt(Math.max(0, 1 - Math.pow(f, 6))) + 0.004 * k.noise.fbm(x * 6, z * 6, 4) + 0.002,
    bottom: (x, z, f) => (o.dome ?? 0) * (1 - f * f),
    rings: 18,
    segs: 128,
    sideRows: 3,
    bulge: 0.25,
    uvR: r * 1.2,
    color: (x, y, z) => shade(col(o.color ?? '#e8cf86'), 0.95 + 0.08 * k.noise.n3(x * 5, y * 5, z * 5)),
  });
  if (drips > 0) {
    const p = g.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i);
      const z = p.getZ(i);
      const f = Math.hypot(x, z) / r;
      if (f > 0.8) {
        const t = Math.atan2(z, x);
        const tongue = Math.max(0, k.noise.ring(t, 5, 7) - 0.15);
        p.setY(i, p.getY(i) - drips * tongue * smooth(0.8, 1.05, f) * 0.6);
      }
    }
    g.computeVertexNormals();
  }
  const tex = o.specks ? speckTexture(k, o.color ?? '#e8cf86', o.specks, o.speckDensity ?? 0.12, 256) : null;
  const m = new THREE.Mesh(
    g,
    mat({ vc: true, map: tex, rough: o.rough ?? 0.22, clear: o.gloss ?? 0.8, clearRough: 0.12, transparent: !!o.opacity, opacity: o.opacity ?? 1, env: 0.55 })
  );
  return layer(m, h + (o.dome ?? 0) + 0.004, r);
}

function drizzle(k: Ctx, o: any = {}): Layer {
  const r = o.r ?? 0.8;
  const out = new THREE.Group();
  const strands = o.strands ?? 3;
  const m = mat({ color: o.color ?? '#3a1a0c', rough: 0.2, clear: 0.8, clearRough: 0.1, env: 0.55 });
  for (let s = 0; s < strands; s++) {
    const phi = (s / strands) * Math.PI + rr(k, -0.3, 0.3);
    const ph = k.rnd() * TAU;
    const pts: THREE.Vector3[] = [];
    const steps = 14;
    for (let j = 0; j <= steps; j++) {
      const t = j / steps;
      const along = (-1 + 2 * t) * r * 0.9;
      const lat = r * 0.32 * Math.sin(t * Math.PI * (o.waves ?? 4) + ph);
      const x = Math.cos(phi) * along - Math.sin(phi) * lat;
      const z = Math.sin(phi) * along + Math.cos(phi) * lat;
      const f = Math.min(1, Math.hypot(x, z) / r);
      pts.push(new THREE.Vector3(x, (o.y ?? 0.03) + (o.dome ?? 0) * (1 - f * f) + 0.01 * k.rnd(), z));
    }
    if (o.spiral) {
      pts.length = 0;
      for (let j = 0; j <= 40; j++) {
        const t = j / 40;
        const a = t * TAU * 2.2 + ph;
        const rad = r * (0.15 + 0.8 * t);
        pts.push(new THREE.Vector3(Math.cos(a) * rad, (o.y ?? 0.03) + (o.dome ?? 0) * (1 - t * t), Math.sin(a) * rad));
      }
    }
    const th = o.thick ?? 0.016;
    out.add(new THREE.Mesh(sweep(new THREE.CatmullRomCurve3(pts), { segs: o.spiral ? 160 : 90, radial: 8, r: (u) => th * (0.55 + 0.45 * Math.sin(Math.PI * u)) }), m));
    if (o.spiral) break;
  }
  return layer(out, (o.y ?? 0.03) + (o.dome ?? 0) + 0.03, r);
}

function burrata(k: Ctx, o: any = {}): Layer {
  const g = new THREE.SphereGeometry(o.r ?? 0.33, 48, 32);
  const p = g.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const y = p.getY(i);
    p.setY(i, y < 0 ? y * 0.55 : y * 0.85);
  }
  displace(g, (x, y, z) => 0.012 * k.noise.fbm(x * 6, y * 6, z * 6));
  g.translate(0, (o.r ?? 0.33) * 0.55, 0);
  const ball = new THREE.Mesh(g, mat({ color: '#f8f6ef', rough: 0.28, clear: 0.7, clearRough: 0.2, sheen: 0.4 }));
  const knot = new THREE.Mesh(new THREE.SphereGeometry(0.06, 16, 10), mat({ color: '#f3f0e6', rough: 0.35 }));
  knot.scale.set(1, 0.6, 1);
  knot.position.set(0, (o.r ?? 0.33) * 1.38, 0);
  const cream = sauce(k, { r: 0.28, color: '#f1e8d2', h: 0.03, wobble: 0.3 }).object;
  cream.position.set(0.22, 0.02, 0.12);
  return layer(group(ball, knot, cream), (o.r ?? 0.33) * 1.45, 0.4);
}

/** piped swirl: whipped cream, whipped ricotta */
function swirl(k: Ctx, o: any = {}): Layer {
  const r = o.r ?? 0.42;
  const h = o.h ?? 0.5;
  const prof: [number, number][] = [];
  for (let i = 0; i <= 16; i++) {
    const t = i / 16;
    prof.push([r * Math.pow(1 - t, 0.85) * (1 - 0.1 * Math.sin(t * Math.PI)), h * t]);
  }
  prof.unshift([0, 0]);
  const g = revolve(prof, 72, (t, y) => 1 + 0.12 * Math.sin(t * 6 + y * 26));
  return layer(new THREE.Mesh(g, mat({ color: o.color ?? '#fbf7ee', rough: 0.55, sheen: 0.5, sheenColor: '#ffffff' })), h, r);
}

function scoop(k: Ctx, o: any = {}): Layer {
  const R = o.r ?? 0.4;
  const g = new THREE.SphereGeometry(R, 64, 48);
  const p = g.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    let y = p.getY(i);
    const z = p.getZ(i);
    const t = Math.atan2(z, x);
    const yr = y / R;
    let rad = 1 + 0.06 * k.noise.fbm(x * 5, y * 5, z * 5) + (o.smooth ? 0.01 : 0.025) * Math.sin(t * 14 + yr * 6) * smooth(-0.2, 0.6, yr);
    if (yr < -0.45) {
      rad *= 1 + 0.16 * smooth(-0.45, -0.75, yr) * (1 + 0.5 * k.noise.ring(t, 5, 4));
      y = -0.45 * R + (y + 0.45 * R) * 0.25;
    }
    p.setXYZ(i, x * rad, y, z * rad);
  }
  g.computeVertexNormals();
  g.translate(0, R * 0.5, 0);
  const c0 = col(o.color ?? '#f3e6c4');
  const bits = o.bits ? col(o.bits) : null;
  paint(g, (x, y, z) => {
    let c = shade(c0, 0.92 + 0.1 * k.noise.n3(x * 9, y * 9, z * 9));
    if (bits && k.noise.n3(x * 34, y * 34, z * 34) > 0.6) c = bits.clone();
    return c;
  });
  return layer(new THREE.Mesh(g, mat({ vc: true, rough: o.smooth ? 0.32 : 0.6, clear: o.smooth ? 0.4 : 0.05, sheen: 0.3 })), R * 1.4, R * 1.1);
}

function butterPats(k: Ctx, o: any = {}): Layer {
  const geo = new RoundedBoxGeometry(0.22, 0.06, 0.16, 2, 0.02);
  const area: Area = { r: o.r ?? 0.45, y: o.y ?? 0.03 };
  const mesh = scatter(geo, mat({ color: '#f6e6a0', rough: 0.25, clear: 0.8 }), o.n ?? 3, (i, d) => {
    const [x, y, z] = samplePos(k, area);
    d.position.set(x, y, z);
    d.rotation.set(rr(k, -0.15, 0.15), k.rnd() * TAU, 0);
  });
  return layer(mesh, 0.09, area.r + 0.15);
}

function lavaCake(k: Ctx, o: any = {}): Layer {
  const r = o.r ?? 0.46;
  const h = o.h ?? 0.5;
  const g = slab({
    outline: outlineCircle(k, r, 0.025, 2, 4),
    top: (x, z, f) => h + 0.03 * (1 - f * f) + 0.008 * k.noise.fbm(x * 9, z * 9, 2),
    rings: 14,
    segs: 96,
    sideRows: 8,
    bulge: 0.04,
    color: (x, y, z, f, part) => {
      let c = mixc('#3d1e10', '#2a130a', k.noise.n3(x * 9, y * 9, z * 9) * 0.5 + 0.5);
      if (part === 0 && k.noise.n3(x * 40, 1, z * 40) > 0.25) c = col('#f3efe8');
      if (part === 1 && x > r * 0.7 && Math.abs(z) < r * 0.4 && y < h * 0.6) c = col('#1c0a04');
      return c;
    },
  });
  const cake = new THREE.Mesh(g, mat({ vc: true, rough: 0.62 }));
  const ooze = sauce(k, { r: 0.24, color: '#2a1206', h: 0.04, wobble: 0.4, gloss: 1 }).object;
  ooze.position.set(r + 0.12, 0, 0);
  const out = group(cake, ooze);
  if (o.at) out.position.set(o.at[0], 0, o.at[1]);
  return layer(out, h + 0.04, r + 0.3);
}

function kunafa(k: Ctx, o: any = {}): Layer {
  const half = o.half ?? 0.36;
  const h = o.h ?? 0.24;
  const g = slab({
    outline: (t) => superellipse(half, 6)(t),
    top: (x, z) => h + 0.012 * k.noise.n3(x * 50, 3, z * 4),
    rings: 14,
    segs: 112,
    sideRows: 4,
    bulge: 0.04,
    color: (x, y, z) => mixc('#e2a948', '#b9782a', smooth(-0.3, 0.6, k.noise.n3(x * 70, y * 30, z * 6))),
  });
  const cream = slab({
    outline: (t) => superellipse(half * 0.92, 6)(t),
    top: () => h + 0.06,
    bottom: () => h,
    rings: 8,
    segs: 112,
    sideRows: 2,
    bulge: 0.2,
    color: (x, y, z) => (k.noise.n3(x * 40, 1, z * 40) > 0.4 ? col('#5d7d28') : col('#a7b85c')),
  });
  const out = group(new THREE.Mesh(g, mat({ vc: true, rough: 0.5, clear: 0.4 })), new THREE.Mesh(cream, mat({ vc: true, rough: 0.45, clear: 0.3 })));
  if (o.at) out.position.set(o.at[0], 0, o.at[1]);
  return layer(out, h + 0.07, half * 1.3);
}

function wafers(k: Ctx, o: any = {}): Layer {
  const out = new THREE.Group();
  const spots: [number, number][] = o.spots ?? [[0, 0]];
  for (const [x, z] of spots) {
    const g = new THREE.CylinderGeometry(0.035, 0.035, 0.6, 16, 12);
    paint(g, (px, py) => (Math.sin(py * 60 + Math.atan2(px, 1) * 4) > 0.3 ? col('#8a5428') : col('#dca460')));
    const m = new THREE.Mesh(g, mat({ vc: true, rough: 0.5 }));
    m.position.set(x + 0.12, 0.28, z - 0.05);
    m.rotation.z = -0.35;
    out.add(m);
  }
  return layer(out, 0.2, 0.9);
}

// =================================================================================================
// Produce
// =================================================================================================
function lettuce(k: Ctx, o: any = {}): Layer {
  const r = o.r ?? 1.12;
  const topFn = (x: number, z: number, f: number, t: number) =>
    0.035 + Math.pow(f, 1.6) * 0.09 * Math.sin(t * 9 + 2.5 * k.noise.ring(t, 2.5, 1.2)) + 0.012 * k.noise.fbm(x * 5, z * 5, 3);
  const g = slab({
    outline: (t) => r * (1 + 0.08 * k.noise.ring(t, 3.5, 4) + 0.035 * Math.sin(t * 21 + 2 * k.noise.ring(t, 2, 4))),
    top: topFn,
    bottom: (x, z, f, t) => topFn(x, z, f, t) - 0.014,
    rings: 22,
    segs: 176,
    sideRows: 2,
    color: (x, y, z, f) => {
      const t = Math.atan2(z, x);
      let c = mixc('#d3e88c', '#86bd45', smooth(0.1, 0.6, f));
      c = mixc(c, '#3f7f22', smooth(0.6, 1, f));
      const vein = Math.pow(Math.abs(Math.sin(t * 13 + 3 * k.noise.ring(t, 2, 6))), 30);
      return mixc(c, '#e5f3b8', vein * 0.5 * (1 - f));
    },
  });
  return layer(new THREE.Mesh(g, mat({ vc: true, rough: 0.42, clear: 0.25, sheen: 0.5, sheenColor: '#eaffc8', side: THREE.DoubleSide })), 0.1, r);
}

function tomatoSlices(k: Ctx, o: any = {}): Layer {
  const n = o.n ?? 3;
  const r = o.r ?? 0.42;
  const spread = o.spread ?? 0.45;
  const tex = tomatoTexture();
  const out = new THREE.Group();
  const m = mat({ map: tex, vc: true, rough: 0.22, clear: 0.9, clearRough: 0.1 });
  for (let i = 0; i < n; i++) {
    const g = slab({
      outline: outlineCircle(k, r, 0.03, 2, i),
      top: (x, z) => 0.075 + 0.004 * k.noise.n3(x * 9, z * 9, i),
      rings: 10,
      segs: 80,
      sideRows: 2,
      bulge: 0.03,
      uvR: r,
      color: (x, y, z, f, part) => (part === 0 ? WHITE : col('#c22217')),
    });
    const s = new THREE.Mesh(g, m);
    const a = (i / n) * TAU + 0.4;
    s.position.set(Math.cos(a) * spread, i * 0.006, Math.sin(a) * spread);
    s.rotation.y = k.rnd() * TAU;
    out.add(s);
  }
  return layer(out, 0.09, spread + r);
}

function cherryTomatoes(k: Ctx, o: any = {}): Layer {
  const s = o.size ?? 0.09;
  const area: Area = { r: o.r ?? 0.7, spots: o.spots, y: o.y ?? 0.02, dome: o.dome ?? 0.05 };
  const pos: [number, number, number][] = [];
  const n = o.n ?? 7;
  for (let i = 0; i < n; i++) pos.push(samplePos(k, area, area.spots ? 0 : area.r * 0.35));
  const ball = new THREE.SphereGeometry(1, 24, 16);
  ball.scale(s, s * 0.9, s);
  const reds = ['#d8261b', '#e33a1e', '#c41d16', '#ea4b23'];
  const toms = scatter(ball, mat({ rough: 0.14, clear: 1, clearRough: 0.06 }), n, (i, d, c) => {
    d.position.set(pos[i][0], pos[i][1] + s * 0.9, pos[i][2]);
    c.copy(col(pick(k, reds)));
  });
  const star = new THREE.Shape();
  for (let i = 0; i <= 10; i++) {
    const a = (i / 10) * TAU;
    const rad = i % 2 ? 0.012 : 0.04;
    if (i === 0) star.moveTo(Math.cos(a) * rad, Math.sin(a) * rad);
    else star.lineTo(Math.cos(a) * rad, Math.sin(a) * rad);
  }
  const sg = new THREE.ShapeGeometry(star);
  sg.rotateX(-Math.PI / 2);
  const calyx = scatter(sg, mat({ color: '#3d7a22', rough: 0.5, side: THREE.DoubleSide }), n, (i, d) => {
    d.position.set(pos[i][0], pos[i][1] + s * 1.78, pos[i][2]);
    d.rotation.y = k.rnd() * TAU;
  });
  return layer(group(toms, calyx), (o.y ?? 0.02) + (o.dome ?? 0.05) + s * 1.9, area.r + s);
}

function greens(k: Ctx, o: any = {}): Layer {
  const r = o.r ?? 0.95;
  const kinds: [string, number, number, string, number][] = [
    ['#2d6b22', 0.32, 0.2, '#9bcf6a', 0],
    ['#3f7f27', 0.3, 0.17, '#a8d978', 0],
    ['#4c8a2c', 0.34, 0.1, '#b4dc85', 3],
  ];
  const out = new THREE.Group();
  const area: Area = { r, y: o.y ?? 0.02, dome: o.dome ?? 0.22 };
  const n = o.n ?? 130;
  kinds.forEach(([c, L, W, vein, lobes], ki) => {
    const g = leafGeo(L, W, c, { vein, lobes, curl: 0.5, bend: 0.1 });
    out.add(
      scatter(g, mat({ vc: true, rough: 0.45, clear: 0.2, sheen: 0.3, sheenColor: '#dfffc0', side: THREE.DoubleSide }), Math.round(n / 3), (i, d, cc) => {
        const [x, y, z] = samplePos(k, area);
        d.position.set(x, y + k.rnd() * 0.05, z);
        d.rotation.set(rr(k, -0.6, 0.6), k.rnd() * TAU, rr(k, -0.6, 0.6));
        d.scale.setScalar(rr(k, 0.8, 1.2));
        cc.setScalar(rr(k, 0.85, 1.1));
      })
    );
  });
  return layer(out, (o.y ?? 0.02) + (o.dome ?? 0.22) + 0.06, r);
}

const LEAF_KINDS: Record<string, [number, number, string, any]> = {
  basil: [0.2, 0.13, '#2e7d22', { vein: '#8fd06a', curl: 0.5 }],
  mint: [0.15, 0.1, '#3d9a35', { vein: '#a7e08a', curl: 0.4 }],
  parsley: [0.11, 0.1, '#3a8a2a', { vein: '#9ad37a', lobes: 2, curl: 0.3 }],
  curry: [0.13, 0.05, '#1f4a17', { vein: '#5e8f3d', edge: '#3a2a10', curl: 0.3 }],
  kaffir: [0.2, 0.085, '#24521c', { vein: '#6fa04f', lobes: 1, curl: 0.25 }],
  cilantro: [0.09, 0.09, '#3f8f2f', { vein: '#a8db86', lobes: 3, curl: 0.3 }],
  pandan: [0.5, 0.05, '#2f6e22', { vein: '#6fa84a', curl: 0.4, bend: 0.25 }],
  rose: [0.09, 0.07, '#c42d58', { vein: '#e57d9a', curl: 0.6, tip: 0.5 }],
  bokchoy: [0.36, 0.24, '#3f7d2a', { vein: '#eef5d8', curl: 0.4 }],
};

function leaves(k: Ctx, o: any = {}): Layer {
  const [L, W, c, opt] = LEAF_KINDS[o.kind ?? 'basil'];
  const g = leafGeo(L * (o.size ?? 1), W * (o.size ?? 1), o.color ?? c, opt);
  const area: Area = { r: o.r ?? 0.6, spots: o.spots, spotR: o.spotR, y: o.y ?? 0.03, dome: o.dome ?? 0.04, jitterY: o.jitterY ?? 0.03 };
  const mesh = scatter(g, mat({ vc: true, rough: 0.32, clear: 0.5, clearRough: 0.25, side: THREE.DoubleSide }), o.n ?? 8, (i, d, cc) => {
    const [x, y, z] = samplePos(k, area);
    d.position.set(x, y, z);
    d.rotation.set(rr(k, -0.5, 0.5), k.rnd() * TAU, rr(k, -0.4, 0.4));
    d.scale.setScalar(rr(k, 0.8, 1.2));
    cc.setScalar(rr(k, 0.85, 1.1));
  });
  return layer(mesh, (o.y ?? 0.03) + (o.dome ?? 0.04) + 0.05, area.r + L * 0.5);
}

function sprigs(k: Ctx, o: any = {}): Layer {
  const out = new THREE.Group();
  const n = o.n ?? 3;
  const needleGeo = new THREE.CapsuleGeometry(0.008, 0.07, 2, 6);
  const nm = mat({ color: o.color ?? '#2f5a2a', rough: 0.5 });
  const area: Area = { r: o.r ?? 0.6, y: o.y ?? 0.05, dome: o.dome ?? 0.05 };
  for (let s = 0; s < n; s++) {
    const [x, y, z] = samplePos(k, area);
    const yaw = k.rnd() * TAU;
    const len = rr(k, 0.4, 0.55);
    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(len * 0.5, 0.04, 0.03),
      new THREE.Vector3(len, 0.02, -0.02),
    ]);
    const sp = new THREE.Group();
    sp.add(new THREE.Mesh(sweep(curve, { segs: 16, radial: 6, r: () => 0.007 }), mat({ color: '#5d4a26', rough: 0.6 })));
    const P = new THREE.Vector3();
    sp.add(
      scatter(needleGeo, nm, 36, (i, d) => {
        const u = 0.08 + (i / 36) * 0.9;
        curve.getPointAt(u, P);
        d.position.copy(P);
        d.rotation.set((i % 2 ? 1 : -1) * 1.0, 0, 0.6 + rr(k, -0.2, 0.2));
      })
    );
    sp.position.set(x, y, z);
    sp.rotation.y = yaw;
    out.add(sp);
  }
  return layer(out, (o.y ?? 0.05) + (o.dome ?? 0.05) + 0.08, area.r + 0.3);
}

function crescentGeo(len: number, wid: number, colorFn: (v: number) => THREE.Color) {
  const shape = new THREE.Shape();
  shape.moveTo(0, 0);
  shape.quadraticCurveTo(len * 0.5, wid * 1.35, len, wid * 0.12);
  shape.quadraticCurveTo(len * 0.5, wid * 0.45, 0, 0);
  const g = new THREE.ExtrudeGeometry(shape, { depth: 0.05, bevelEnabled: true, bevelThickness: 0.012, bevelSize: 0.01, bevelSegments: 2, curveSegments: 24 });
  g.rotateX(-Math.PI / 2);
  paint(g, (x, y, z) => {
    const t = clamp01(x / len);
    const outer = 2 * (1 - t) * t * wid * 1.35 + t * t * wid * 0.12;
    const inner = 2 * (1 - t) * t * wid * 0.45 + t * t * wid * 0.12;
    const v = clamp01((-z - inner) / Math.max(0.001, outer - inner));
    return colorFn(v);
  });
  return g;
}

function fan(k: Ctx, o: any, colorFn: (v: number) => THREE.Color, len: number, wid: number): Layer {
  const g = crescentGeo(len, wid, colorFn);
  const n = o.n ?? 6;
  const out = new THREE.Group();
  const m = mat({ vc: true, rough: 0.32, clear: 0.6, clearRough: 0.2 });
  const spots: [number, number][] = o.spots ?? [[0, 0]];
  spots.forEach(([sx, sz], si) => {
    for (let i = 0; i < n; i++) {
      const s = new THREE.Mesh(g, m);
      s.position.set(sx - len * 0.4 + i * 0.045, 0.012 + i * 0.008, sz + (i - n / 2) * 0.03);
      s.rotation.y = (o.angle ?? 0.6) + si * 2 + (i - n / 2) * 0.09;
      out.add(s);
    }
  });
  return layer(out, 0.12, Math.max(len, o.r ?? 0.5));
}

function avocadoFan(k: Ctx, o: any = {}): Layer {
  return fan(k, o, (v) => (v > 0.88 ? col('#2f3d17') : v > 0.62 ? mixc('#8fbf40', '#5d8f27', (v - 0.62) / 0.26) : mixc('#e4eb9e', '#b9d466', v / 0.62)), o.len ?? 0.55, o.wid ?? 0.15);
}

function appleFan(k: Ctx, o: any = {}): Layer {
  return fan(k, o, (v) => (v > 0.84 ? col('#b4241b') : mixc('#f7efd6', '#f1e2b9', v)), o.len ?? 0.58, o.wid ?? 0.16);
}

function strawberryGeo(k: Ctx, half: boolean) {
  const prof: [number, number][] = [];
  for (let i = 0; i <= 14; i++) {
    const t = i / 14;
    const y = t * 0.3;
    const r = 0.11 * Math.pow(Math.sin(Math.PI * Math.min(1, t * 0.82 + 0.02)), 0.75) * (0.55 + 0.45 * t);
    prof.push([r, y]);
  }
  prof.unshift([0, 0]);
  prof.push([0, 0.3]);
  const g = revolve(prof, half ? 24 : 32, undefined, (r, y, t) => {
    const seed = Math.sin(t * 9) * Math.sin(y * 70) > 0.82;
    return seed ? col('#f2d06b') : mixc('#d01f1f', '#e8423a', y / 0.3);
  });
  if (half) {
    g.scale(1, 1, 0.5);
    paint(g, (x, y, z, nx, ny, nz) => (nz > 0.6 ? mixc('#f6d2cc', '#d9281f', clamp01(Math.hypot(x, y - 0.15) / 0.11)) : col('#d01f1f')));
  }
  return g;
}

function berries(k: Ctx, o: any = {}): Layer {
  const out = new THREE.Group();
  const area: Area = { r: o.r ?? 0.6, spots: o.spots, spotR: o.spotR, y: o.y ?? 0.02, dome: o.dome ?? 0.05, jitterY: 0.02 };
  if (o.straw) {
    const g = strawberryGeo(k, !!o.halves);
    out.add(
      scatter(g, mat({ vc: true, rough: 0.22, clear: 0.9, clearRough: 0.1 }), o.straw, (i, d) => {
        const [x, y, z] = samplePos(k, area);
        d.position.set(x, y, z);
        if (o.halves) d.rotation.set(-Math.PI / 2 + rr(k, -0.2, 0.2), k.rnd() * TAU, 0);
        else d.rotation.set(Math.PI / 2 + rr(k, -0.4, 0.4), k.rnd() * TAU, 0);
      })
    );
  }
  if (o.blue) {
    const g = new THREE.SphereGeometry(0.052, 16, 12);
    g.scale(1, 0.86, 1);
    out.add(
      scatter(g, mat({ rough: 0.72, sheen: 0.5, sheenColor: '#9fb0d8' }), o.blue, (i, d, c) => {
        const [x, y, z] = samplePos(k, area);
        d.position.set(x, y + 0.045, z);
        c.copy(col(pick(k, ['#2b3557', '#33406a', '#252c49'])));
      })
    );
  }
  if (o.rasp) {
    const parts: THREE.BufferGeometry[] = [];
    for (let ring = 0; ring < 5; ring++) {
      const yy = 0.02 + ring * 0.03;
      const rad = 0.045 * Math.sin(Math.PI * (0.25 + ring * 0.15)) + 0.01;
      const count = 7 - Math.floor(ring / 2);
      for (let j = 0; j < count; j++) {
        const a = (j / count) * TAU + ring * 0.4;
        const s = new THREE.SphereGeometry(0.019, 8, 6);
        s.translate(Math.cos(a) * rad, yy, Math.sin(a) * rad);
        parts.push(s);
      }
    }
    const top = new THREE.SphereGeometry(0.02, 8, 6);
    top.translate(0, 0.16, 0);
    parts.push(top);
    const g = mergeGeometries(parts) as THREE.BufferGeometry;
    out.add(
      scatter(g, mat({ rough: 0.35, clear: 0.6 }), o.rasp, (i, d, c) => {
        const [x, y, z] = samplePos(k, area);
        d.position.set(x, y, z);
        d.rotation.set(rr(k, -0.5, 0.5), k.rnd() * TAU, rr(k, -0.5, 0.5));
        c.copy(col(pick(k, ['#b8173a', '#cc2448', '#a3112f'])));
      })
    );
  }
  return layer(out, (o.y ?? 0.02) + (o.dome ?? 0.05) + 0.16, area.r + 0.1);
}

function citrus(k: Ctx, o: any = {}): Layer {
  const kind = o.kind ?? 'lemon';
  const r = o.size ?? 0.2;
  const tex = wheelTexture(kind);
  const out = new THREE.Group();
  const spots: [number, number][] = o.spots ?? [[0, 0]];
  const rind = { lemon: '#f1cf2d', lime: '#4d9a24', orange: '#ef7d12', cucumber: '#2f5d1c', kiwi: '#7a5634' }[kind as string] as string;
  for (const [x, z] of spots) {
    if (o.style === 'half') {
      const dome = new THREE.Mesh(new THREE.SphereGeometry(r, 32, 16, 0, TAU, Math.PI / 2, Math.PI / 2), mat({ color: rind, rough: 0.45, clear: 0.4 }));
      dome.scale.y = 0.85;
      const face = new THREE.Mesh(new THREE.CircleGeometry(r * 0.99, 48), mat({ map: tex, rough: 0.35, clear: 0.6 }));
      face.rotation.x = -Math.PI / 2;
      face.position.y = 0.001;
      const half = group(dome, face);
      if (o.charred) {
        const char = new THREE.Mesh(new THREE.CircleGeometry(r * 0.8, 32), mat({ color: '#2a1a0c', transparent: true, opacity: 0.55, rough: 0.6 }));
        char.rotation.x = -Math.PI / 2;
        char.position.y = 0.003;
        half.add(char);
      }
      half.position.set(x, r * 0.85, z);
      half.rotation.set(rr(k, -0.5, -0.2), k.rnd() * TAU, 0);
      out.add(half);
    } else {
      const g = new THREE.CylinderGeometry(r, r, 0.03, 48);
      const wheel = new THREE.Mesh(g, [mat({ color: rind, rough: 0.4 }), mat({ map: tex, rough: 0.3, clear: 0.7 }), mat({ map: tex, rough: 0.3, clear: 0.7 })]);
      wheel.position.set(x, 0.05, z);
      wheel.rotation.set(rr(k, -0.6, 0.6), k.rnd() * TAU, rr(k, -0.3, 0.3));
      out.add(wheel);
    }
  }
  return layer(out, o.style === 'half' ? r * 1.2 : 0.12, 0.9);
}

function slices(k: Ctx, o: any = {}): Layer {
  // flat produce slices with a face texture: kiwi, cucumber, courgette
  const kind = o.kind ?? 'kiwi';
  const r = o.size ?? 0.16;
  const tex = wheelTexture(kind === 'courgette' ? 'cucumber' : kind);
  const g = new THREE.CylinderGeometry(r, r, 0.035, 36);
  const rind = kind === 'kiwi' ? '#6b4a2a' : '#2f5d1c';
  const area: Area = { r: o.r ?? 0.6, spots: o.spots, spotR: o.spotR, y: o.y ?? 0.03, dome: o.dome ?? 0.04 };
  const mesh = scatter(g, mat({ map: tex, rough: 0.3, clear: 0.7 }), o.n ?? 5, (i, d) => {
    const [x, y, z] = samplePos(k, area);
    d.position.set(x, y, z);
    d.rotation.set(rr(k, -0.35, 0.35), k.rnd() * TAU, rr(k, -0.35, 0.35));
  });
  const edge = scatter(new THREE.TorusGeometry(r, 0.012, 6, 36), mat({ color: rind, rough: 0.5 }), 0, () => {});
  return layer(group(mesh, edge), (o.y ?? 0.03) + (o.dome ?? 0.04) + 0.06, area.r + r);
}

function potatoes(k: Ctx, o: any = {}): Layer {
  const g = new THREE.SphereGeometry(1, 24, 16);
  displace(g, (x, y, z) => 0.12 * k.noise.fbm(x * 1.6, y * 1.6, z * 1.6));
  paint(g, (x, y, z) => {
    const spiced = o.tone === 'spiced';
    let c = mixc(spiced ? '#c06a2a' : '#c9913f', spiced ? '#8a3a14' : '#8a5520', smooth(0, 0.5, k.noise.fbm(x * 3, y * 3, z * 3)));
    if (k.noise.n3(x * 12, y * 12, z * 12) > 0.6) c = col(spiced ? '#3a5f1f' : '#2f4a1a');
    return c;
  });
  const n = o.n ?? 9;
  const R = o.ringR ?? 0.98;
  const mesh = scatter(g, mat({ vc: true, rough: 0.42, clear: 0.55, clearRough: 0.3 }), n, (i, d) => {
    const t = (i / n) * TAU + rr(k, -0.15, 0.15);
    const rad = R * rr(k, 0.9, 1.05);
    d.position.set(Math.cos(t) * rad, 0.12, Math.sin(t) * rad);
    d.scale.set(rr(k, 0.14, 0.18), rr(k, 0.11, 0.14), rr(k, 0.13, 0.17));
    d.rotation.y = k.rnd() * TAU;
  });
  return layer(mesh, 0.24, R + 0.2);
}

function garlic(k: Ctx, o: any = {}): Layer {
  const out = new THREE.Group();
  const spots: [number, number][] = o.spots ?? [[0, 0]];
  for (const [x, z] of spots) {
    const prof: [number, number][] = [];
    for (let i = 0; i <= 12; i++) {
      const t = i / 12;
      prof.push([0.15 * Math.pow(Math.sin(Math.PI * Math.min(1, t * 0.9 + 0.05)), 0.7), t * 0.24]);
    }
    prof.unshift([0, 0]);
    prof.push([0, 0.24]);
    const g = revolve(prof, 40, (t) => 1 + 0.12 * Math.abs(Math.sin(t * 4)), (r, y) => mixc('#f1e6cc', '#b27a3a', smooth(0.14, 0.24, y)));
    const m = new THREE.Mesh(g, mat({ vc: true, rough: 0.45, clear: 0.4 }));
    m.position.set(x, 0, z);
    out.add(m);
  }
  return layer(out, 0.24, 1.0);
}

function bokChoy(k: Ctx, o: any = {}): Layer {
  const out = new THREE.Group();
  const n = o.n ?? 3;
  const leafG = leafGeo(0.38, 0.24, '#3f7d2a', { vein: '#e6efcf', curl: 0.4, bend: 0.1 });
  for (let i = 0; i < n; i++) {
    const a = (i / n) * TAU + 0.5;
    const piece = new THREE.Group();
    const stem = new THREE.Mesh(new RoundedBoxGeometry(0.28, 0.07, 0.16, 2, 0.03), mat({ color: '#eaf1d4', rough: 0.35, clear: 0.6 }));
    stem.position.set(0, 0.035, 0);
    piece.add(stem);
    for (let j = 0; j < 3; j++) {
      const lf = new THREE.Mesh(leafG, mat({ vc: true, rough: 0.35, clear: 0.5, side: THREE.DoubleSide }));
      lf.position.set(0.12, 0.05 + j * 0.012, (j - 1) * 0.05);
      lf.rotation.set(0, (j - 1) * 0.35, 0.1);
      piece.add(lf);
    }
    piece.position.set(Math.cos(a) * (o.ringR ?? 0.5), 0, Math.sin(a) * (o.ringR ?? 0.5));
    piece.rotation.y = -a;
    out.add(piece);
  }
  return layer(out, 0.14, 1.0);
}

function fries(k: Ctx, o: any = {}): Layer {
  const g = new RoundedBoxGeometry(0.07, 0.07, 1, 2, 0.015);
  paint(g, (x, y, z) => (Math.abs(z) > 0.42 ? col('#b07a35') : mixc('#efc163', '#e1a647', k.noise.n3(x * 9, y * 9, z * 9) * 0.5 + 0.5)));
  const r = o.r ?? 0.9;
  const area: Area = { r, y: 0.04, dome: o.dome ?? 0.4 };
  const mesh = scatter(g, mat({ vc: true, rough: 0.55, clear: 0.2 }), o.n ?? 70, (i, d, c) => {
    const [x, y, z] = samplePos(k, area);
    d.position.set(x, y * rr(k, 0.4, 1), z);
    d.rotation.set(rr(k, -0.7, 0.7), k.rnd() * TAU, rr(k, -0.4, 0.4));
    d.scale.set(1, 1, rr(k, 0.38, 0.62));
    c.setScalar(rr(k, 0.9, 1.08));
  });
  return layer(mesh, (o.dome ?? 0.4) + 0.1, r);
}

// =================================================================================================
// Grains, pasta, noodles
// =================================================================================================
function quinoa(k: Ctx, o: any = {}): Layer {
  const r = o.r ?? 0.85;
  const dome = o.dome ?? 0.1;
  const base = new THREE.Mesh(
    slab({ outline: outlineCircle(k, r, 0.06, 2, 3), top: (x, z, f) => 0.03 + dome * (1 - f * f), rings: 12, segs: 96, sideRows: 2, bulge: 0.2 }),
    mat({ color: '#cdb28a', rough: 0.8 })
  );
  const grain = new THREE.SphereGeometry(0.017, 6, 4);
  grain.scale(1, 0.6, 1);
  const area: Area = { r: r * 0.98, y: 0.03, dome };
  const grains = scatter(grain, mat({ rough: 0.6 }), o.n ?? 1400, (i, d, c) => {
    const [x, y, z] = samplePos(k, area);
    d.position.set(x, y + 0.008, z);
    d.rotation.set(k.rnd() * 3, k.rnd() * 3, k.rnd() * 3);
    const u = k.rnd();
    c.copy(col(u < 0.5 ? '#efe3c6' : u < 0.8 ? '#9a3b25' : '#2b2420')).multiplyScalar(rr(k, 0.9, 1.1));
  });
  return layer(group(base, grains), 0.03 + dome + 0.02, r);
}

function rice(k: Ctx, o: any = {}): Layer {
  const r = o.r ?? 0.55;
  const h = o.h ?? 0.45;
  const domeF = (f: number) => 0.02 + h * Math.sqrt(Math.max(0, 1 - Math.pow(f, 2.2)));
  const base = new THREE.Mesh(
    slab({ outline: outlineCircle(k, r, 0.04, 2, 5), top: (x, z, f) => domeF(f), rings: 18, segs: 96, sideRows: 2, bulge: 0.1 }),
    mat({ color: '#f1ede3', rough: 0.7 })
  );
  const grain = new THREE.CapsuleGeometry(0.012, 0.035, 2, 6);
  const grains = scatter(grain, mat({ rough: 0.45, sheen: 0.3, clear: 0.2 }), o.n ?? 900, (i, d, c) => {
    const f = Math.sqrt(k.rnd()) * 0.98;
    const t = k.rnd() * TAU;
    d.position.set(Math.cos(t) * f * r, domeF(f) + 0.006, Math.sin(t) * f * r);
    d.rotation.set(k.rnd() * 3, k.rnd() * 3, k.rnd() * 3);
    c.setScalar(rr(k, 0.93, 1.03));
  });
  const out = group(base, grains);
  if (o.at) out.position.set(o.at[0], 0, o.at[1]);
  return layer(out, h + 0.04, r);
}

/** a nest of strands: linguine, spaghetti, la mian noodles, faluda sev, tagliatelle (flat) */
function strands(k: Ctx, o: any = {}): Layer {
  const r = o.r ?? 0.8;
  const h = o.h ?? 0.32;
  const n = o.n ?? 60;
  const th = o.thick ?? 0.014;
  const flat = o.flat ?? 0;
  const colors: string[] = o.colors ?? ['#f1d58e'];
  const geos: THREE.BufferGeometry[] = [];
  for (let s = 0; s < n; s++) {
    const pts: THREE.Vector3[] = [];
    let a = k.rnd() * TAU;
    let rad = rr(k, 0.1, r * 0.9);
    const c = col(pick(k, colors)).multiplyScalar(rr(k, 0.92, 1.06));
    for (let j = 0; j < 9; j++) {
      a += rr(k, 0.5, 0.95);
      rad = Math.min(r * 0.95, Math.max(0.05, rad + rr(k, -0.18, 0.18)));
      const f = rad / r;
      pts.push(new THREE.Vector3(Math.cos(a) * rad, 0.02 + h * (1 - f * f) * rr(k, 0.35, 1), Math.sin(a) * rad));
    }
    const g = sweep(new THREE.CatmullRomCurve3(pts), { segs: 56, radial: flat ? 8 : 6, r: () => (flat ? th * 3.2 : th), flat: flat || undefined, caps: true, color: () => c });
    g.deleteAttribute('uv');
    geos.push(g);
  }
  const merged = mergeGeometries(geos) as THREE.BufferGeometry;
  const m = new THREE.Mesh(
    merged,
    mat({ vc: true, rough: o.rough ?? 0.34, clear: o.gloss ?? 0.6, clearRough: 0.2, transparent: !!o.opacity, opacity: o.opacity ?? 1, side: flat ? THREE.DoubleSide : THREE.FrontSide })
  );
  return layer(m, h + 0.06, r);
}

function penne(k: Ctx, o: any = {}): Layer {
  const g = new THREE.CylinderGeometry(0.045, 0.045, 0.22, 20, 1, true);
  const p = g.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    const z = p.getZ(i);
    const t = Math.atan2(z, x);
    const m = 1 + 0.06 * Math.sin(t * 14);
    p.setXYZ(i, x * m, p.getY(i) + x * 0.9, z * m);
  }
  g.computeVertexNormals();
  const r = o.r ?? 0.8;
  const area: Area = { r, y: 0.05, dome: o.dome ?? 0.26 };
  const mesh = scatter(g, mat({ rough: 0.35, clear: 0.6, side: THREE.DoubleSide }), o.n ?? 55, (i, d, c) => {
    const [x, y, z] = samplePos(k, area);
    d.position.set(x, y * rr(k, 0.4, 1), z);
    d.rotation.set(k.rnd() * TAU, k.rnd() * TAU, k.rnd() * TAU);
    c.copy(col(pick(k, o.colors ?? ['#c8361f', '#b92c18', '#d9632f', '#e19a45'])));
  });
  return layer(mesh, (o.dome ?? 0.26) + 0.12, r);
}

function oats(k: Ctx, o: any = {}): Layer {
  const r = o.r ?? 0.9;
  const dome = o.dome ?? 0.12;
  const g = slab({
    outline: outlineCircle(k, r, 0.04, 2, 6),
    top: (x, z, f) => 0.06 + dome * (1 - f * f) + 0.02 * k.noise.fbm(x * 6, z * 6, 2),
    rings: 20,
    segs: 128,
    sideRows: 2,
    bulge: 0.2,
    color: (x, y, z) => {
      let c = mixc('#e7d6b4', '#cdb184', k.noise.n3(x * 14, y * 14, z * 14) * 0.5 + 0.5);
      if (k.noise.n3(x * 30, 1, z * 30) > 0.55) c = col('#a7774a');
      return c;
    },
  });
  const flake = new THREE.CylinderGeometry(0.035, 0.035, 0.008, 8);
  flake.scale(1, 1, 0.7);
  const area: Area = { r: r * 0.95, y: 0.06, dome };
  const flakes = scatter(flake, mat({ rough: 0.7 }), 260, (i, d, c) => {
    const [x, y, z] = samplePos(k, area);
    d.position.set(x, y + 0.015, z);
    d.rotation.set(rr(k, -0.6, 0.6), k.rnd() * TAU, rr(k, -0.6, 0.6));
    c.copy(col(pick(k, ['#d9bf8f', '#c9a774', '#e8d6ad'])));
  });
  return layer(group(new THREE.Mesh(g, mat({ vc: true, rough: 0.7, clear: 0.15 })), flakes), 0.06 + dome + 0.04, r);
}

// =================================================================================================
// Drinks
// =================================================================================================
function liquid(k: Ctx, o: any = {}): Layer {
  const h = o.h ?? 0.4;
  const fit: ((yl: number) => number) | undefined = o._fitR;
  const rAt = (yl: number) => (fit ? Math.max(0.03, fit(yl) - 0.014) : o.r ?? 0.46);
  const r = rAt(h * 0.5);
  const c0 = col(o.color ?? '#f39a1c');
  const c1 = o.color2 ? col(o.color2) : shade(c0, 1.12);
  const prof: [number, number][] = [[0, 0]];
  for (let i = 0; i <= 10; i++) prof.push([rAt((i / 10) * h), (i / 10) * h]);
  prof.push([0, h]);
  const g = revolve(prof, 72, undefined, (rad, y, t) =>
    mixc(c0, c1, y / h + 0.08 * k.noise.n3(Math.cos(t) * rad * 8, y * 8, Math.sin(t) * rad * 8))
  );
  const m = new THREE.Mesh(
    g,
    mat({
      vc: true,
      rough: o.rough ?? 0.12,
      clear: 0.6,
      clearRough: 0.1,
      transparent: !!o.opacity,
      opacity: o.opacity ?? 1,
      depthWrite: o.opacity ? false : undefined,
      emissive: o.glow ?? '#000000',
      emissiveIntensity: 0.25,
    })
  );
  const out = group(m);
  if (o.bubbles) {
    const b = new THREE.SphereGeometry(0.012, 6, 4);
    out.add(
      scatter(b, mat({ color: '#ffffff', rough: 0.05, clear: 1, transparent: true, opacity: 0.7 }), o.bubbles, (i, d) => {
        const yy = k.rnd() * h;
        const rho = rAt(yy) * 0.9 * Math.sqrt(k.rnd());
        const t = k.rnd() * TAU;
        d.position.set(Math.cos(t) * rho, yy, Math.sin(t) * rho);
        d.scale.setScalar(rr(k, 0.5, 1.4));
      })
    );
  }
  if (o.seeds) {
    const s = new THREE.SphereGeometry(0.011, 6, 4);
    out.add(
      scatter(s, mat({ color: o.seedColor ?? '#141210', rough: 0.3 }), o.seeds, (i, d) => {
        const yy = k.rnd() * h;
        const rho = rAt(yy) * 0.92 * Math.sqrt(k.rnd());
        const t = k.rnd() * TAU;
        d.position.set(Math.cos(t) * rho, yy, Math.sin(t) * rho);
      })
    );
  }
  if (o.swirl) {
    const swirlCurve: THREE.Vector3[] = [];
    for (let j = 0; j <= 50; j++) {
      const t = j / 50;
      const a = t * TAU * 3;
      const yy = h * (0.1 + 0.85 * t);
      swirlCurve.push(new THREE.Vector3(Math.cos(a) * rAt(yy) * 0.75, yy, Math.sin(a) * rAt(yy) * 0.75));
    }
    out.add(new THREE.Mesh(sweep(new THREE.CatmullRomCurve3(swirlCurve), { segs: 160, radial: 8, r: () => 0.03 }), mat({ color: o.swirl, rough: 0.3, clear: 0.6 })));
  }
  if (o.at) out.position.set(o.at[0], 0, o.at[1]);
  return layer(out, h, r);
}

function ice(k: Ctx, o: any = {}): Layer {
  const g = new RoundedBoxGeometry(0.2, 0.2, 0.2, 3, 0.04);
  const r = o.r ?? 0.3;
  const area: Area = { r, spots: o.spots, spotR: o.spotR, y: 0.1, jitterY: o.h ?? 0.25 };
  const mesh = scatter(g, mat({ color: '#eaf6ff', rough: 0.06, clear: 1, clearRough: 0.04, transparent: true, opacity: 0.5, depthWrite: false, env: 2 }), o.n ?? 5, (i, d) => {
    const [x, y, z] = samplePos(k, area);
    d.position.set(x, y, z);
    d.rotation.set(k.rnd() * 3, k.rnd() * 3, k.rnd() * 3);
    d.scale.setScalar(rr(k, 0.85, 1.15));
  });
  mesh.renderOrder = 15;
  mesh.userData.noShadow = true;
  return layer(mesh, (o.h ?? 0.25) + 0.2, r + 0.12);
}

function straw(k: Ctx, o: any = {}): Layer {
  const g = new THREE.CylinderGeometry(0.03, 0.03, o.len ?? 2.4, 16, 24);
  paint(g, (x, y) => (Math.sin(y * 18 + Math.atan2(x, 1) * 2) > 0 ? col(o.c1 ?? '#1b1b1f') : col(o.c2 ?? '#1b1b1f')));
  const m = new THREE.Mesh(g, mat({ vc: true, rough: 0.35, clear: 0.6 }));
  m.position.set(o.x ?? 0.15, (o.len ?? 2.4) / 2 - 0.4, o.z ?? 0.05);
  m.rotation.z = -0.22;
  return layer(group(m), 0.2, 0.4);
}

// =================================================================================================
// Small garnish bits (seeds, rings, flakes, specks, nuts)
// =================================================================================================
const BIT_GEOS: Record<string, () => THREE.BufferGeometry> = {
  seed: () => {
    const g = new THREE.SphereGeometry(1, 8, 6);
    g.scale(0.03, 0.01, 0.017);
    return g;
  },
  ring: () => new THREE.TorusGeometry(0.026, 0.008, 6, 14),
  stick: () => new THREE.CylinderGeometry(0.008, 0.008, 0.09, 6),
  speck: () => new THREE.TetrahedronGeometry(0.012),
  dust: () => {
    const g = new THREE.CircleGeometry(0.012, 5);
    g.rotateX(-Math.PI / 2);
    return g;
  },
  flake: () => {
    const g = new THREE.TetrahedronGeometry(0.03);
    g.scale(1, 0.3, 0.7);
    return g;
  },
  sliver: () => new THREE.BoxGeometry(0.08, 0.008, 0.022),
  shred: () => new THREE.BoxGeometry(0.15, 0.012, 0.022),
  chip: () => new THREE.DodecahedronGeometry(0.022),
  aril: () => {
    const g = new THREE.SphereGeometry(1, 12, 8);
    g.scale(0.032, 0.028, 0.026);
    return g;
  },
  walnut: () => {
    const g = new THREE.SphereGeometry(1, 20, 14, 0, TAU, 0, Math.PI / 2);
    const k = createNoise(77);
    displace(g, (x, y, z) => 0.18 * Math.abs(k.n3(x * 5, y * 5, z * 5)));
    g.scale(0.075, 0.05, 0.06);
    return g;
  },
  pecan: () => {
    const g = new THREE.SphereGeometry(1, 20, 12, 0, TAU, 0, Math.PI / 2);
    const p = g.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < p.count; i++) p.setY(i, p.getY(i) * (1 + 0.15 * Math.sin(p.getZ(i) * 12)));
    g.computeVertexNormals();
    g.scale(0.095, 0.04, 0.05);
    return g;
  },
  cashew: () => {
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i <= 8; i++) {
      const a = lerp(0.1 * Math.PI, 0.95 * Math.PI, i / 8);
      pts.push(new THREE.Vector3(Math.cos(a) * 0.05, 0, Math.sin(a) * 0.05));
    }
    const g = sweep(new THREE.CatmullRomCurve3(pts), { segs: 20, radial: 10, r: (s) => 0.026 * (0.7 + 0.3 * Math.sin(Math.PI * s)) });
    g.deleteAttribute('color');
    return g;
  },
  olive: () => {
    const g = new THREE.SphereGeometry(1, 16, 12);
    g.scale(0.07, 0.05, 0.05);
    return g;
  },
  cube: () => new RoundedBoxGeometry(0.1, 0.09, 0.1, 2, 0.02),
  petal: () => leafGeo(0.09, 0.07, '#ffffff', { curl: 0.6, tip: 0.5 }),
  curl: () => {
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i <= 8; i++) {
      const a = (i / 8) * Math.PI * 1.4;
      pts.push(new THREE.Vector3(i * 0.012, Math.sin(a) * 0.02, Math.cos(a) * 0.02));
    }
    const g = sweep(new THREE.CatmullRomCurve3(pts), { segs: 16, radial: 6, r: () => 0.012, flat: 0.25 });
    g.deleteAttribute('color');
    return g;
  },
};

function bits(k: Ctx, o: any = {}): Layer {
  const geo = BIT_GEOS[o.shape ?? 'seed']();
  if (geo.attributes.color) geo.deleteAttribute('color');
  const colors: string[] = o.colors ?? ['#f2e3bd'];
  const area: Area = { r: o.r ?? 0.7, spots: o.spots, spotR: o.spotR, y: o.y ?? 0.02, dome: o.dome ?? 0.03, jitterY: o.jitterY ?? 0.03 };
  const m = mat({ rough: o.rough ?? 0.45, clear: o.gloss ?? 0.2, clearRough: 0.25, side: o.shape === 'petal' || o.shape === 'dust' ? THREE.DoubleSide : THREE.FrontSide, emissive: o.glow, emissiveIntensity: 0.35 });
  const mesh = scatter(geo, m, o.n ?? 60, (i, d, c) => {
    const [x, y, z] = samplePos(k, area);
    d.position.set(x, y, z);
    if (o.flatOn) d.rotation.set(rr(k, -0.3, 0.3), k.rnd() * TAU, rr(k, -0.3, 0.3));
    else d.rotation.set(k.rnd() * TAU, k.rnd() * TAU, k.rnd() * TAU);
    d.scale.setScalar(rr(k, 0.75, 1.25) * (o.scale ?? 1));
    c.copy(col(pick(k, colors))).multiplyScalar(rr(k, 0.9, 1.08));
  });
  mesh.userData.small = true;
  return layer(mesh, (o.y ?? 0.02) + (o.dome ?? 0.03) + (o.jitterY ?? 0.03) + 0.04, area.r);
}

/** several builders forming one layer (e.g. bacon jam = sauce + chunks; feta + olives) */
function combo(k: Ctx, o: any = {}): Layer {
  const out = new THREE.Group();
  let height = 0;
  let radius = 0;
  for (const part of o.parts ?? []) {
    const L = KIT[part.kind](k, { ...(part.o ?? {}), _fitR: o._fitR });
    const lift = part.y ?? 0;
    if (part.at) L.object.position.set(part.at[0], L.object.position.y + lift, part.at[1]);
    else L.object.position.y += lift;
    out.add(L.object);
    height = Math.max(height, L.height + lift);
    radius = Math.max(radius, L.radius + (part.at ? Math.hypot(part.at[0], part.at[1]) : 0));
  }
  return layer(out, height, radius);
}

// =================================================================================================
// Registry
// =================================================================================================
export type Builder = (k: Ctx, o: any) => Layer;

export const KIT: Record<string, Builder> = {
  plate,
  bowl,
  glass,
  ramekin,
  steamer,
  skillet,
  waffleBowl,
  bunBottom,
  bunTop,
  toast,
  waffle,
  parota,
  rotiPile,
  bao,
  patty,
  chickenSlices,
  wings,
  roastChicken,
  prawns,
  prawnSkewers,
  lobster,
  chunks,
  mushrooms,
  egg,
  cheese,
  sauce,
  drizzle,
  burrata,
  swirl,
  scoop,
  butterPats,
  lavaCake,
  kunafa,
  wafers,
  lettuce,
  tomatoSlices,
  cherryTomatoes,
  greens,
  leaves,
  sprigs,
  avocadoFan,
  appleFan,
  berries,
  citrus,
  slices,
  potatoes,
  garlic,
  bokChoy,
  fries,
  quinoa,
  rice,
  strands,
  penne,
  oats,
  liquid,
  ice,
  straw,
  bits,
  combo,
};

// =================================================================================================
// Stack assembly
// =================================================================================================
export interface LayerSpec {
  kind: string;
  /** index into the dish's ingredient list for the callout */
  label?: number;
  /** for multi-item rows: one label per item */
  labels?: number[];
  /** suffix for the callout, e.g. "×2" */
  times?: string;
  o?: any;
  /** replicate across x (drinks served as a pair / trio) with per-item option overrides */
  row?: { n: number; dx: number; each?: any[] };
  at?: [number, number];
  sink?: number;
  /** sits beside the stack (dip cup, potatoes around a chicken): does not raise the layers above */
  side?: boolean;
  /** liquids / contents that take the inner shape of the glass below */
  fit?: boolean;
}

export interface Recipe {
  layers: LayerSpec[];
}

export interface StackLayer {
  object: THREE.Group;
  base: number;
  height: number;
  radius: number;
  anchors: Anchor[];
  times?: string;
}

export function buildStack(seedKey: string, recipe: Recipe) {
  const root = new THREE.Group();
  const layers: StackLayer[] = [];
  let y = 0;
  let vessel: { innerR: (y: number) => number; base: number } | null = null;
  recipe.layers.forEach((spec, i) => {
    const k: Ctx = { rnd: mulberry32(hashString(`${seedKey}:${i}:${spec.kind}`)), noise: createNoise(hashString(`${seedKey}#${i}`)) };
    const builder = KIT[spec.kind];
    if (!builder) return;
    const holder = new THREE.Group();
    const anchors: Anchor[] = [];
    let height = 0;
    let radius = 0;
    const base = Math.max(0, y - (spec.sink ?? 0));
    const v = vessel;
    const fitOpts = spec.fit && v ? { _fitR: (yl: number) => v.innerR(base - v.base + yl) } : {};
    if (spec.row) {
      const { n, dx, each } = spec.row;
      for (let j = 0; j < n; j++) {
        const L = builder(k, { ...(spec.o ?? {}), ...((each && each[j]) || {}), ...fitOpts });
        if ((L as any).innerR) vessel = { innerR: (L as any).innerR, base };
        const x = (j - (n - 1) / 2) * dx;
        L.object.position.x += x;
        holder.add(L.object);
        height = Math.max(height, L.height);
        radius = Math.max(radius, Math.abs(x) + L.radius);
        const lab = spec.labels ? spec.labels[j] : j === 0 ? spec.label : undefined;
        if (lab !== undefined && lab >= 0) anchors.push({ label: lab, at: new THREE.Vector3(x, L.height * 0.55, 0), radius: L.radius });
      }
    } else {
      const L = builder(k, { ...(spec.o ?? {}), ...fitOpts });
      if ((L as any).innerR) vessel = { innerR: (L as any).innerR, base };
      holder.add(L.object);
      height = L.height;
      radius = L.radius;
      if (spec.at) L.object.position.set(spec.at[0], L.object.position.y, spec.at[1]);
      const cx = spec.at ? spec.at[0] : 0;
      const cz = spec.at ? spec.at[1] : 0;
      if (spec.labels) {
        // a layer holding several items side by side (e.g. lava cake + kunafa)
        spec.labels.forEach((lab, j) => {
          const at = (spec.o?.anchorAt ?? [])[j] ?? [cx, cz];
          anchors.push({ label: lab, at: new THREE.Vector3(at[0], height * 0.55, at[1]), radius: spec.o?.anchorR ?? 0.35 });
        });
      } else if (spec.label !== undefined) {
        anchors.push({ label: spec.label, at: new THREE.Vector3(cx, height * 0.55, cz), radius: spec.at ? Math.min(radius, 0.4) : radius });
      }
    }
    holder.position.y = base;
    root.add(holder);
    layers.push({ object: holder, base, height, radius, anchors, times: spec.times });
    if (!spec.side) y = base + height;
  });
  root.traverse((obj) => {
    const m = obj as THREE.Mesh;
    if (m.isMesh) {
      m.castShadow = !m.userData.noShadow;
      m.receiveShadow = !m.userData.small && !m.userData.noShadow;
    }
  });
  return { root, layers };
}

export function disposeObject(obj: THREE.Object3D) {
  const seen = new Set<any>();
  obj.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    if (m.geometry && !seen.has(m.geometry)) {
      seen.add(m.geometry);
      m.geometry.dispose();
    }
    const mats = Array.isArray(m.material) ? m.material : [m.material];
    for (const mt of mats) {
      if (!mt || seen.has(mt)) continue;
      seen.add(mt);
      for (const key of ['map', 'bumpMap', 'roughnessMap', 'alphaMap']) {
        const t = (mt as any)[key];
        if (t && !seen.has(t)) {
          seen.add(t);
          t.dispose();
        }
      }
      mt.dispose();
    }
  });
}
