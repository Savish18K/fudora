// FUDORA 3D pop-up menu book — deterministic Three.js scene.
//
// The page exposes:
//   window.initScene(config)  -> Promise<{ totalFrames, duration, gpu }>
//   window.renderFrame(i)     -> Promise; renders frame i (pure function of i, no wall clock)
//
// Two modes:
//   single    — a closed slate menu book opens, the dish pops up out of the fold,
//               the camera orbits it, then everything folds away again (seamless loop).
//   reel      — the book stays open; a page turns for every dish and the next dish pops up.
//   turntable — the standing dish piece rotates exactly once on a gold studio pedestal
//               (angle is a linear function of time, so scrubbing the video maps 1:1 to
//               the rotation angle shown in the app's 360° studio).
//
// The dish itself is real geometry: the photo cut-out is displaced by its depth map into a
// relief mesh, so it shows true parallax and casts a real shadow when the camera moves.

import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

// ---------------------------------------------------------------------------------------------
// Book dimensions (world units)
// ---------------------------------------------------------------------------------------------
const PAGE_W = 1.34; // width of one page (x)
const PAGE_D = 1.9; // depth of a page (z)
const SLAB_T = 0.05; // thickness of each cover board
const HINGE_Z = -0.3; // where the pop-up pieces are hinged to the spread
const PAGE_TEX_W = 1024;
const PAGE_TEX_H = Math.round((PAGE_TEX_W * PAGE_D) / PAGE_W);

const COLORS = {
  slateTop: '#2f3a4c',
  slateBottom: '#202836',
  gold: '#e3b55a',
  goldBright: '#f6d68b',
  ink: '#e9edf3',
  inkSoft: '#aeb9c9',
};

// ---------------------------------------------------------------------------------------------
// Small maths helpers
// ---------------------------------------------------------------------------------------------
const clamp01 = (x) => Math.min(1, Math.max(0, x));
const lerp = (a, b, k) => a + (b - a) * k;
const seg = (t, a, b) => clamp01((t - a) / (b - a));
const easeInOut = (x) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);
const easeIn = (x) => x * x * x;
const smooth = (x) => x * x * (3 - 2 * x);
// Damped spring 0 -> 1 with ~8% overshoot: gives the pop-up its paper "snap".
const spring = (x) => {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  return 1 - Math.exp(-6.5 * x) * Math.cos(x * Math.PI * 2.6);
};

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hashString(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

function loadImage(url) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Failed to load image ${url}`));
    img.src = url;
  });
}

// ---------------------------------------------------------------------------------------------
// Procedural textures
// ---------------------------------------------------------------------------------------------
function canvasTexture(canvas, renderer, { srgb = true } = {}) {
  const tex = new THREE.CanvasTexture(canvas);
  if (srgb) tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = renderer.capabilities.getMaxAnisotropy();
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.needsUpdate = true;
  return tex;
}

function paintSlate(ctx, w, h, seed) {
  const rnd = mulberry32(seed);
  const g = ctx.createLinearGradient(0, 0, w * 0.35, h);
  g.addColorStop(0, COLORS.slateTop);
  g.addColorStop(1, COLORS.slateBottom);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);

  // mineral speckle
  for (let i = 0; i < 5200; i++) {
    const x = rnd() * w;
    const y = rnd() * h;
    const s = rnd() * 1.8 + 0.4;
    const light = rnd() > 0.5;
    ctx.fillStyle = light
      ? `rgba(190,205,225,${0.02 + rnd() * 0.05})`
      : `rgba(5,8,14,${0.04 + rnd() * 0.09})`;
    ctx.fillRect(x, y, s, s);
  }
  // cleavage veins
  ctx.lineCap = 'round';
  for (let i = 0; i < 16; i++) {
    let x = rnd() * w;
    let y = rnd() * h;
    ctx.beginPath();
    ctx.moveTo(x, y);
    const steps = 6 + Math.floor(rnd() * 8);
    const dir = rnd() * Math.PI * 2;
    for (let s = 0; s < steps; s++) {
      x += Math.cos(dir + (rnd() - 0.5) * 1.2) * (30 + rnd() * 60);
      y += Math.sin(dir + (rnd() - 0.5) * 1.2) * (30 + rnd() * 60);
      ctx.lineTo(x, y);
    }
    ctx.strokeStyle = `rgba(200,214,235,${0.025 + rnd() * 0.04})`;
    ctx.lineWidth = 0.8 + rnd() * 1.4;
    ctx.stroke();
  }
  // soft vignette so the board edges feel worn
  const v = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.35, w / 2, h / 2, Math.max(w, h) * 0.75);
  v.addColorStop(0, 'rgba(0,0,0,0)');
  v.addColorStop(1, 'rgba(0,0,0,0.32)');
  ctx.fillStyle = v;
  ctx.fillRect(0, 0, w, h);
}

function goldFrame(ctx, w, h, inset) {
  ctx.strokeStyle = COLORS.gold;
  ctx.globalAlpha = 0.85;
  ctx.lineWidth = 4;
  ctx.strokeRect(inset, inset, w - inset * 2, h - inset * 2);
  ctx.globalAlpha = 0.45;
  ctx.lineWidth = 1.5;
  ctx.strokeRect(inset + 12, inset + 12, w - (inset + 12) * 2, h - (inset + 12) * 2);
  ctx.globalAlpha = 1;
}

function fitText(ctx, text, maxWidth, startPx, minPx, fontOf) {
  let px = startPx;
  for (; px > minPx; px -= 2) {
    ctx.font = fontOf(px);
    if (ctx.measureText(text).width <= maxWidth) break;
  }
  ctx.font = fontOf(px);
  return px;
}

function wrapLines(ctx, text, maxWidth, maxLines) {
  const words = text.split(/\s+/);
  const lines = [];
  let line = '';
  for (const word of words) {
    const probe = line ? `${line} ${word}` : word;
    if (ctx.measureText(probe).width <= maxWidth || !line) {
      line = probe;
    } else {
      lines.push(line);
      line = word;
    }
  }
  if (line) lines.push(line);
  if (lines.length > maxLines) return null;
  return lines;
}

function spaced(ctx, text, x, y, spacingPx, align = 'left') {
  // letter-spaced text (canvas letterSpacing is not universally reliable)
  const chars = [...text];
  const widths = chars.map((ch) => ctx.measureText(ch).width);
  const total = widths.reduce((a, b) => a + b, 0) + spacingPx * (chars.length - 1);
  let cx = align === 'center' ? x - total / 2 : align === 'right' ? x - total : x;
  const prevAlign = ctx.textAlign;
  ctx.textAlign = 'left';
  chars.forEach((ch, i) => {
    ctx.fillText(ch, cx, y);
    cx += widths[i] + spacingPx;
  });
  ctx.textAlign = prevAlign;
}

const SERIF = (px, weight = 700) => `${weight} ${px}px Georgia, 'Times New Roman', serif`;
const SANS = (px, weight = 600) => `${weight} ${px}px 'Segoe UI', 'Helvetica Neue', Arial, sans-serif`;

// Left page: printed menu list along the near edge, the current dish highlighted in gold.
function paintLeftPage(dish, menu) {
  const w = PAGE_TEX_W;
  const h = PAGE_TEX_H;
  const c = makeCanvas(w, h);
  const ctx = c.getContext('2d');
  paintSlate(ctx, w, h, 101);
  goldFrame(ctx, w, h, 36);

  // menu list: printed along the near edge of the page, in front of the pop-up
  const listTop = Math.round(h * 0.735);
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = COLORS.ink;
  ctx.font = SERIF(50);
  spaced(ctx, 'FUDORA', 92, listTop - 40, 10);
  const brandW = ctx.measureText('FUDORA').width + 10 * 5;
  ctx.fillStyle = COLORS.goldBright;
  spaced(ctx, 'MENU', 92 + brandW + 26, listTop - 40, 10);
  ctx.fillStyle = 'rgba(227,181,90,0.7)';
  ctx.fillRect(92, listTop - 22, w - 184, 2);

  const idx = Math.max(0, menu.findIndex((m) => m.key === dish.key));
  const rows = 5;
  const start = Math.max(0, Math.min(menu.length - rows, idx - 2));
  const rowH = 64;
  for (let r = 0; r < rows && start + r < menu.length; r++) {
    const m = menu[start + r];
    const y = listTop + 44 + r * rowH;
    const current = m.key === dish.key;
    if (current) {
      ctx.fillStyle = 'rgba(227,181,90,0.16)';
      ctx.fillRect(78, y - 44, w - 156, 58);
      ctx.fillStyle = COLORS.gold;
      ctx.fillRect(78, y - 44, 7, 58);
    }
    ctx.fillStyle = current ? COLORS.goldBright : COLORS.ink;
    ctx.globalAlpha = current ? 1 : 0.86;
    const priceText = m.priceText;
    ctx.font = SANS(34, 700);
    const priceW = ctx.measureText(priceText).width;
    ctx.textAlign = 'right';
    ctx.fillText(priceText, w - 96, y);
    ctx.textAlign = 'left';
    const nameMax = w - 96 - priceW - 40 - 104;
    let name = m.label;
    ctx.font = SANS(36, current ? 700 : 600);
    if (ctx.measureText(name).width > nameMax) {
      while (name.length > 6 && ctx.measureText(`${name}…`).width > nameMax) name = name.slice(0, -1).trimEnd();
      name = `${name}…`;
    }
    ctx.fillText(name, 104, y);
    const nameW = ctx.measureText(name).width;
    // dotted leader
    ctx.fillStyle = current ? 'rgba(246,214,139,0.8)' : 'rgba(174,185,201,0.55)';
    for (let x = 104 + nameW + 14; x < w - 96 - priceW - 14; x += 12) ctx.fillRect(x, y - 6, 4, 4);
    ctx.globalAlpha = 1;
  }
  return c;
}

// Right page: category caption, dish title and nutrition line printed in front of the pop-up.
function paintRightPage(dish) {
  const w = PAGE_TEX_W;
  const h = PAGE_TEX_H;
  const c = makeCanvas(w, h);
  const ctx = c.getContext('2d');
  paintSlate(ctx, w, h, 202);
  goldFrame(ctx, w, h, 36);

  // the printed caption for this dish runs along the near edge, in front of the pop-up
  const top = Math.round(h * 0.722);
  ctx.textAlign = 'left';
  ctx.fillStyle = COLORS.gold;
  ctx.font = SANS(32, 700);
  spaced(ctx, `3D POP-UP · ${dish.category.toUpperCase()}`, 92, top, 5);

  const maxW = w - 184;
  const bandBottom = h - 92;
  let lines = null;
  let px = 78;
  for (; px >= 38; px -= 2) {
    ctx.font = SERIF(px);
    lines = wrapLines(ctx, dish.label, maxW, 3);
    // caption + title lines + rule + meta line must fit above the gold frame
    if (lines && top + 30 + lines.length * px * 1.14 + 62 <= bandBottom) break;
    lines = null;
  }
  if (!lines) {
    px = 38;
    ctx.font = SERIF(px);
    lines = (wrapLines(ctx, dish.label, maxW, 12) || [dish.label]).slice(0, 3);
  }
  ctx.fillStyle = COLORS.ink;
  let y = top + 30 + px * 0.86;
  for (const line of lines) {
    ctx.fillText(line, 92, y);
    y += px * 1.14;
  }
  const ruleY = y - px * 0.68;
  ctx.fillStyle = 'rgba(227,181,90,0.7)';
  ctx.fillRect(92, ruleY, maxW, 2);
  ctx.fillStyle = COLORS.inkSoft;
  ctx.font = SANS(34, 600);
  ctx.fillText(dish.metaText || '', 92, ruleY + 46);
  return c;
}

// Front cover of the closed book.
function paintCover() {
  const w = PAGE_TEX_W;
  const h = PAGE_TEX_H;
  const c = makeCanvas(w, h);
  const ctx = c.getContext('2d');
  paintSlate(ctx, w, h, 303);
  goldFrame(ctx, w, h, 44);
  goldFrame(ctx, w, h, 84);

  const cx = w / 2;
  // diamond crest
  ctx.save();
  ctx.translate(cx, h * 0.3);
  ctx.rotate(Math.PI / 4);
  ctx.strokeStyle = COLORS.gold;
  ctx.lineWidth = 6;
  ctx.strokeRect(-70, -70, 140, 140);
  ctx.lineWidth = 2;
  ctx.strokeRect(-52, -52, 104, 104);
  ctx.restore();
  ctx.fillStyle = COLORS.goldBright;
  ctx.textAlign = 'center';
  ctx.font = SERIF(84);
  ctx.fillText('F', cx, h * 0.3 + 30);

  ctx.fillStyle = COLORS.ink;
  ctx.font = SERIF(150);
  spaced(ctx, 'FUDORA', cx, h * 0.52, 22, 'center');
  ctx.fillStyle = COLORS.gold;
  ctx.fillRect(cx - 260, h * 0.555, 520, 4);
  ctx.fillStyle = COLORS.goldBright;
  ctx.font = SANS(44, 700);
  spaced(ctx, '3D POP-UP MENU', cx, h * 0.62, 12, 'center');
  ctx.fillStyle = COLORS.inkSoft;
  ctx.font = SANS(30, 600);
  spaced(ctx, 'PREMIUM CAFÉ · SRI LANKA', cx, h * 0.675, 8, 'center');
  return c;
}

function paintWood() {
  const w = 1024;
  const h = 1024;
  const c = makeCanvas(w, h);
  const ctx = c.getContext('2d');
  const rnd = mulberry32(77);
  ctx.fillStyle = '#2a1a10';
  ctx.fillRect(0, 0, w, h);
  // planks run along x
  const plankH = h / 4;
  for (let p = 0; p < 4; p++) {
    const base = 30 + rnd() * 13;
    ctx.fillStyle = `rgb(${base + 15},${base * 0.6 + 6},${base * 0.38 + 3})`;
    ctx.fillRect(0, p * plankH, w, plankH);
    for (let i = 0; i < 240; i++) {
      const y = p * plankH + rnd() * plankH;
      const len = 120 + rnd() * 700;
      const x = rnd() * w - 200;
      ctx.strokeStyle = rnd() > 0.5 ? `rgba(20,10,4,${0.05 + rnd() * 0.13})` : `rgba(190,130,80,${0.03 + rnd() * 0.07})`;
      ctx.lineWidth = 0.6 + rnd() * 2.2;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.bezierCurveTo(x + len * 0.3, y + (rnd() - 0.5) * 9, x + len * 0.6, y + (rnd() - 0.5) * 9, x + len, y + (rnd() - 0.5) * 5);
      ctx.stroke();
    }
    ctx.fillStyle = 'rgba(8,4,2,0.75)';
    ctx.fillRect(0, p * plankH, w, 3);
  }
  return c;
}

// Out-of-focus café behind the table: warm bokeh discs on a dark gradient.
function paintBackdrop() {
  const w = 2048;
  const h = 1024;
  const c = makeCanvas(w, h);
  const ctx = c.getContext('2d');
  const rnd = mulberry32(909);
  const g = ctx.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, '#0d0907');
  g.addColorStop(0.45, '#2a1a10');
  g.addColorStop(0.8, '#1b110b');
  g.addColorStop(1, '#0f0a07');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);

  // big soft window / wall glows
  for (let i = 0; i < 9; i++) {
    const x = rnd() * w;
    const y = h * (0.25 + rnd() * 0.4);
    const r = 160 + rnd() * 260;
    const rg = ctx.createRadialGradient(x, y, 0, x, y, r);
    const warm = rnd() > 0.3;
    rg.addColorStop(0, warm ? 'rgba(255,170,90,0.20)' : 'rgba(120,150,190,0.14)');
    rg.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = rg;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }
  // bokeh discs
  ctx.globalCompositeOperation = 'lighter';
  for (let i = 0; i < 150; i++) {
    const x = rnd() * w;
    const y = h * (0.2 + rnd() * 0.5);
    const r = 8 + rnd() * 20;
    const palette = [
      [255, 196, 120],
      [255, 160, 80],
      [255, 226, 180],
      [255, 140, 60],
      [200, 220, 255],
    ];
    const [cr, cg, cb] = palette[Math.floor(rnd() * palette.length)];
    const a = 0.1 + rnd() * 0.32;
    const rg = ctx.createRadialGradient(x, y, 0, x, y, r);
    rg.addColorStop(0, `rgba(${cr},${cg},${cb},${a})`);
    rg.addColorStop(0.72, `rgba(${cr},${cg},${cb},${a * 0.85})`);
    rg.addColorStop(0.9, `rgba(${cr},${cg},${cb},${a * 1.15})`);
    rg.addColorStop(1, `rgba(${cr},${cg},${cb},0)`);
    ctx.fillStyle = rg;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalCompositeOperation = 'source-over';
  return c;
}

// Cream paper fan that stands behind the dish (classic pop-up backdrop card).
function paintBackCard(dish) {
  const w = 1400;
  const h = 900;
  const c = makeCanvas(w, h);
  const ctx = c.getContext('2d');
  const rnd = mulberry32(hashString(dish.key) ^ 0x51ed);
  const cx = w / 2;
  const baseY = h;
  const R = h - 24;

  ctx.save();
  ctx.beginPath();
  ctx.ellipse(cx, baseY, w / 2 - 14, R, 0, Math.PI, 0);
  ctx.closePath();
  ctx.clip();

  const g = ctx.createRadialGradient(cx, baseY, 40, cx, baseY, R);
  g.addColorStop(0, '#fff6e2');
  g.addColorStop(0.7, '#f1e2c4');
  g.addColorStop(1, '#e2cda4');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);

  // sunburst rays
  const rays = 26;
  for (let i = 0; i < rays; i++) {
    if (i % 2) continue;
    const a0 = Math.PI + (i / rays) * Math.PI;
    const a1 = Math.PI + ((i + 1) / rays) * Math.PI;
    ctx.beginPath();
    ctx.moveTo(cx, baseY);
    ctx.lineTo(cx + Math.cos(a0) * w, baseY + Math.sin(a0) * w);
    ctx.lineTo(cx + Math.cos(a1) * w, baseY + Math.sin(a1) * w);
    ctx.closePath();
    ctx.fillStyle = 'rgba(214,160,70,0.22)';
    ctx.fill();
  }
  // paper fibre
  for (let i = 0; i < 2600; i++) {
    ctx.fillStyle = rnd() > 0.5 ? 'rgba(255,255,255,0.10)' : 'rgba(120,90,50,0.05)';
    ctx.fillRect(rnd() * w, rnd() * h, 1 + rnd() * 2.4, 1 + rnd() * 1.4);
  }
  ctx.restore();

  // gold foil rim
  ctx.lineWidth = 16;
  ctx.strokeStyle = '#c9963d';
  ctx.beginPath();
  ctx.ellipse(cx, baseY, w / 2 - 22, R - 8, 0, Math.PI, 0);
  ctx.stroke();
  ctx.lineWidth = 4;
  ctx.strokeStyle = '#f4d58c';
  ctx.beginPath();
  ctx.ellipse(cx, baseY, w / 2 - 44, R - 30, 0, Math.PI, 0);
  ctx.stroke();
  return c;
}

// Little folded price tent that stands in front of the dish.
function paintPriceTag(dish) {
  const w = 640;
  const h = 360;
  const c = makeCanvas(w, h);
  const ctx = c.getContext('2d');
  const r = 26;
  ctx.beginPath();
  ctx.roundRect(6, 6, w - 12, h - 12, r);
  ctx.fillStyle = '#f7ecd6';
  ctx.fill();
  ctx.lineWidth = 10;
  ctx.strokeStyle = '#c9963d';
  ctx.stroke();
  ctx.lineWidth = 3;
  ctx.strokeStyle = '#8a6a2c';
  ctx.beginPath();
  ctx.roundRect(28, 28, w - 56, h - 56, r - 10);
  ctx.stroke();

  ctx.textAlign = 'center';
  ctx.fillStyle = '#8a5a14';
  const caption = dish.tagCaption || 'FUDORA';
  let capPx = 44;
  let capGap = 8;
  for (; capPx > 22; capPx -= 2) {
    ctx.font = SANS(capPx, 700);
    capGap = Math.max(2, Math.round(capPx * 0.16));
    if (ctx.measureText(caption).width + capGap * (caption.length - 1) <= w - 120) break;
  }
  spaced(ctx, caption, w / 2, 112, capGap, 'center');
  ctx.fillStyle = '#1d2533';
  fitText(ctx, dish.priceText, w - 110, 132, 60, (px) => SERIF(px));
  ctx.fillText(dish.priceText, w / 2, 250);
  return c;
}

// Printed back of the dish piece: cream card with a diagonal gold FUDORA monogram pattern.
// Painted mirrored, because it is rendered on the back face of the relief plane.
function paintCardBack() {
  const w = 1024;
  const h = 768;
  const c = makeCanvas(w, h);
  const ctx = c.getContext('2d');
  ctx.translate(w, 0);
  ctx.scale(-1, 1);
  const g = ctx.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, '#f6ecd8');
  g.addColorStop(1, '#e7d7b6');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
  const rnd = mulberry32(4242);
  for (let i = 0; i < 1800; i++) {
    ctx.fillStyle = rnd() > 0.5 ? 'rgba(255,255,255,0.12)' : 'rgba(120,90,50,0.05)';
    ctx.fillRect(rnd() * w, rnd() * h, 1 + rnd() * 2.2, 1 + rnd() * 1.3);
  }
  ctx.save();
  ctx.translate(w / 2, h / 2);
  ctx.rotate(-0.42);
  ctx.fillStyle = 'rgba(201,150,61,0.34)';
  ctx.font = SANS(30, 700);
  ctx.textAlign = 'center';
  for (let row = -6; row <= 6; row++) {
    const offset = (row % 2) * 160;
    for (let col = -4; col <= 4; col++) spaced(ctx, 'FUDORA', col * 320 + offset, row * 110, 6, 'center');
  }
  ctx.restore();
  // centre diamond crest
  ctx.save();
  ctx.translate(w / 2, h / 2);
  ctx.fillStyle = 'rgba(246,236,216,0.92)';
  ctx.beginPath();
  ctx.arc(0, 0, 128, 0, Math.PI * 2);
  ctx.fill();
  ctx.rotate(Math.PI / 4);
  ctx.strokeStyle = '#c9963d';
  ctx.lineWidth = 6;
  ctx.strokeRect(-64, -64, 128, 128);
  ctx.lineWidth = 2;
  ctx.strokeRect(-48, -48, 96, 96);
  ctx.rotate(-Math.PI / 4);
  ctx.fillStyle = '#a97e2f';
  ctx.font = SERIF(84);
  ctx.textAlign = 'center';
  ctx.fillText('F', 0, 30);
  ctx.restore();
  return c;
}

function softPuffTexture(renderer) {
  const s = 256;
  const c = makeCanvas(s, s);
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
  g.addColorStop(0, 'rgba(255,255,255,0.9)');
  g.addColorStop(0.35, 'rgba(255,255,255,0.42)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, s, s);
  return canvasTexture(c, renderer);
}

// ---------------------------------------------------------------------------------------------
// Dish relief: photo cut-out displaced by its depth map into real geometry
// ---------------------------------------------------------------------------------------------
let cardBackTexture = null; // shared by every dish piece

async function buildDishRelief(dish, renderer, assetBase, photoBase, { volume = false } = {}) {
  // photo (the app's own dish image) + matte + depth map from prepare-cutouts.mjs
  const [img, alphaImg, depthImg] = await Promise.all([
    loadImage(`${photoBase}/${dish.key}.jpg`),
    loadImage(`${assetBase}/${dish.key}_alpha.png`),
    loadImage(`${assetBase}/${dish.key}_depth.png`),
  ]);
  const iw = img.naturalWidth;
  const ih = img.naturalHeight;

  const src = makeCanvas(iw, ih);
  const sctx = src.getContext('2d', { willReadFrequently: true });
  sctx.drawImage(img, 0, 0);
  const photoData = sctx.getImageData(0, 0, iw, ih);
  const rgba = photoData.data;
  const acan = makeCanvas(iw, ih);
  const actx = acan.getContext('2d', { willReadFrequently: true });
  actx.drawImage(alphaImg, 0, 0, iw, ih);
  const matte = actx.getImageData(0, 0, iw, ih).data;
  for (let i = 0; i < iw * ih; i++) rgba[i * 4 + 3] = matte[i * 4];
  sctx.putImageData(photoData, 0, 0);

  const dcan = makeCanvas(iw, ih);
  const dctx = dcan.getContext('2d', { willReadFrequently: true });
  dctx.drawImage(depthImg, 0, 0, iw, ih);
  const depthPx = dctx.getImageData(0, 0, iw, ih).data;

  // bounding box of the cut-out
  let x0 = iw;
  let y0 = ih;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < ih; y++) {
    for (let x = 0; x < iw; x++) {
      if (rgba[(y * iw + x) * 4 + 3] > 96) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
  }
  if (x1 < 0) throw new Error(`Cut-out for ${dish.key} is empty`);
  const pad = 4;
  x0 = Math.max(0, x0 - pad);
  y0 = Math.max(0, y0 - pad);
  x1 = Math.min(iw - 1, x1 + pad);
  y1 = Math.min(ih - 1, y1 + pad);
  const bw = x1 - x0 + 1;
  const bh = y1 - y0 + 1;

  // Colour texture: the crop, with foreground colours bled outwards under the transparent
  // pixels so bilinear/mip filtering never pulls in dark fringe at the silhouette.
  const crop = makeCanvas(bw, bh);
  const cctx = crop.getContext('2d');
  cctx.drawImage(src, x0, y0, bw, bh, 0, 0, bw, bh);
  const bleed = makeCanvas(bw, bh);
  const bctx = bleed.getContext('2d');
  bctx.drawImage(crop, 0, 0);
  bctx.globalCompositeOperation = 'destination-over';
  for (const radius of [1, 2, 4, 8, 16]) {
    for (let a = 0; a < 8; a++) {
      const ang = (a / 8) * Math.PI * 2;
      bctx.drawImage(bleed, Math.cos(ang) * radius, Math.sin(ang) * radius);
    }
  }
  const bleedData = bctx.getImageData(0, 0, bw, bh);
  const cropData = cctx.getImageData(0, 0, bw, bh).data;
  for (let i = 0; i < bw * bh; i++) bleedData.data[i * 4 + 3] = cropData[i * 4 + 3];
  const colorCanvas = makeCanvas(bw, bh);
  colorCanvas.getContext('2d').putImageData(bleedData, 0, 0);
  // putImageData keeps straight alpha; three uploads it un-premultiplied
  const map = canvasTexture(colorCanvas, renderer);
  map.premultiplyAlpha = false;

  // World size: fit the cut-out into the pop-up box.
  const MAX_W = 1.72;
  const MAX_H = 1.2;
  const unitsPerPx = Math.min(MAX_W / bw, MAX_H / bh);
  const width = bw * unitsPerPx;
  const height = bh * unitsPerPx;

  // Relief grid
  const gx = Math.max(48, Math.round(230 * Math.min(1, bw / Math.max(bw, bh)) + 0));
  const gy = Math.max(48, Math.round((gx * bh) / bw));
  const nx = gx + 1;
  const ny = gy + 1;
  const dGrid = new Float32Array(nx * ny);
  const mask = new Uint8Array(nx * ny);
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const px = Math.min(iw - 1, Math.round(x0 + (i / gx) * (bw - 1)));
      const py = Math.min(ih - 1, Math.round(y0 + (j / gy) * (bh - 1)));
      const k = (py * iw + px) * 4;
      dGrid[j * nx + i] = depthPx[k] / 255;
      mask[j * nx + i] = rgba[k + 3] > 128 ? 1 : 0;
    }
  }

  // Normalise depth over the foreground only (robust percentiles).
  const fg = [];
  for (let i = 0; i < dGrid.length; i++) if (mask[i]) fg.push(dGrid[i]);
  fg.sort((a, b) => a - b);
  const lo = fg[Math.floor(fg.length * 0.1)] ?? 0;
  const hi = fg[Math.floor(fg.length * 0.985)] ?? 1;
  const range = Math.max(1e-4, hi - lo);
  for (let i = 0; i < dGrid.length; i++) dGrid[i] = clamp01((dGrid[i] - lo) / range);

  // Push foreground depth outwards into the background cells so silhouette vertices keep the
  // depth of the food instead of being dragged back to the photo's background.
  let known = Uint8Array.from(mask);
  for (let pass = 0; pass < Math.max(nx, ny); pass++) {
    let changed = false;
    const nextKnown = Uint8Array.from(known);
    const nextD = Float32Array.from(dGrid);
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++) {
        const id = j * nx + i;
        if (known[id]) continue;
        let sum = 0;
        let cnt = 0;
        for (let dj = -1; dj <= 1; dj++) {
          for (let di = -1; di <= 1; di++) {
            const ii = i + di;
            const jj = j + dj;
            if (ii < 0 || jj < 0 || ii >= nx || jj >= ny) continue;
            const nid = jj * nx + ii;
            if (known[nid]) {
              sum += dGrid[nid];
              cnt++;
            }
          }
        }
        if (cnt) {
          nextD[id] = sum / cnt;
          nextKnown[id] = 1;
          changed = true;
        }
      }
    }
    dGrid.set(nextD);
    known = nextKnown;
    if (!changed) break;
  }

  // Smooth the relief. Steps between objects (a burger and the cup behind it) become short
  // ramps instead of cliffs, which keeps the stretched texture on them unobtrusive.
  const tmp = new Float32Array(dGrid.length);
  for (let pass = 0; pass < 5; pass++) {
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++) {
        let sum = 0;
        let wsum = 0;
        for (let dj = -1; dj <= 1; dj++) {
          for (let di = -1; di <= 1; di++) {
            const ii = Math.min(nx - 1, Math.max(0, i + di));
            const jj = Math.min(ny - 1, Math.max(0, j + dj));
            const wgt = di === 0 && dj === 0 ? 4 : di === 0 || dj === 0 ? 2 : 1;
            sum += dGrid[jj * nx + ii] * wgt;
            wsum += wgt;
          }
        }
        tmp[j * nx + i] = sum / wsum;
      }
    }
    dGrid.set(tmp);
  }

  // The pop-up book uses a bas-relief; the 360° turntable uses a fuller body.
  // Volume thickness follows the piece's HEIGHT, so a low bowl becomes a low thick disc and a
  // tall glass a slender prism — never a body deeper than the dish is tall.
  const depthScale = volume
    ? Math.min(0.5, Math.max(0.24, height * 0.34))
    : Math.min(0.44, Math.max(0.24, width * 0.27));

  // For a closed volume the depth tapers to zero at the silhouette rim, so the mirrored front
  // and back shells meet along the outline like an inflated cushion (no open paper edge).
  let fade = null;
  let distToEdge = null;
  if (volume) {
    const INF = 1e9;
    const dist = new Float32Array(nx * ny).fill(INF);
    let queue = [];
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++) {
        const id = j * nx + i;
        const border = i === 0 || j === 0 || i === nx - 1 || j === ny - 1;
        if (!mask[id] || border) {
          dist[id] = mask[id] ? 1 : 0;
          queue.push(id);
        }
      }
    }
    while (queue.length) {
      const next = [];
      for (const id of queue) {
        const i = id % nx;
        const j = (id - i) / nx;
        for (const [ni, nj] of [[i - 1, j], [i + 1, j], [i, j - 1], [i, j + 1]]) {
          if (ni < 0 || nj < 0 || ni >= nx || nj >= ny) continue;
          const nid = nj * nx + ni;
          if (dist[nid] > dist[id] + 1) {
            dist[nid] = dist[id] + 1;
            next.push(nid);
          }
        }
      }
      queue = next;
    }
    const K = Math.max(6, Math.round(Math.min(gx, gy) * 0.14));
    fade = new Float32Array(nx * ny);
    for (let i = 0; i < nx * ny; i++) fade[i] = clamp01(dist[i] / K);
    distToEdge = dist;
  }

  // Quarter-round edge profile: the surface leaves the rim perpendicular to the base plane, so
  // the front and back shells meet with CONTINUOUS normals — a rounded cushion edge instead of
  // a creased seam line around the silhouette.
  const rounded = (f) => Math.sqrt(Math.max(0, 1 - (1 - f) * (1 - f)));
  const depthAt = (id) => (0.08 + 0.92 * dGrid[id]) * rounded(fade[id]) * depthScale;

  const geo = new THREE.PlaneGeometry(width, height, gx, gy);
  geo.translate(0, height / 2, 0); // hinge along the bottom edge
  const pos = geo.attributes.position;
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const id = j * nx + i;
      // PlaneGeometry rows run top -> bottom, same as image rows
      pos.setZ(id, volume ? depthAt(id) : dGrid[id] * depthScale);
    }
  }
  pos.needsUpdate = true;

  if (volume) {
    // Wrap the rounded edge in clean texture: rim-band vertices pull their UVs towards the
    // interior of the silhouette, so the edge shows nearby food instead of stretched outline
    // pixels — and the mirrored back samples the same pixels at the rim, so the seam between
    // the two shells is colour-continuous and vanishes.
    // Only the outermost few cells are re-pointed — just enough to skip the photo's noisy
    // outline pixels — so the face of the dish keeps its exact texture.
    const band = Math.min(6, Math.max(3, Math.round(Math.min(gx, gy) * 0.03)));
    const dClamped = (i, j) => {
      const ii = Math.min(nx - 1, Math.max(0, i));
      const jj = Math.min(ny - 1, Math.max(0, j));
      return Math.min(band + 3, distToEdge[jj * nx + ii]);
    };
    const uv = geo.attributes.uv;
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++) {
        const d = distToEdge[j * nx + i];
        if (d < 1 || d > band) continue; // outside stays cut by alpha; the face stays as shot
        const gradX = dClamped(i + 1, j) - dClamped(i - 1, j);
        const gradY = dClamped(i, j + 1) - dClamped(i, j - 1);
        const len = Math.hypot(gradX, gradY);
        if (len < 0.5) continue;
        const pull = (band - d + 1) * 0.8;
        const si = Math.min(gx, Math.max(0, i + (gradX / len) * pull));
        const sj = Math.min(gy, Math.max(0, j + (gradY / len) * pull));
        uv.setXY(j * nx + i, Math.min(0.99, Math.max(0.01, si / gx)), Math.min(0.99, Math.max(0.01, 1 - sj / gy)));
      }
    }
    uv.needsUpdate = true;

    // Make the body WATERTIGHT: every vertex outside the silhouette collapses onto its nearest
    // rim point (position, z = 0 and UV copied from that rim vertex). The area outside the
    // outline becomes a zero-width skirt lying exactly on the rim curve, shared by the front
    // and the mirrored back shell — so the two halves are geometrically sealed and no crack or
    // stitch line can ever show, from any angle. The outline itself comes from this geometry,
    // so the volume no longer needs alpha cut-out at all.
    const anchor = new Int32Array(nx * ny).fill(-1);
    let frontier = [];
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++) {
        const id = j * nx + i;
        if (distToEdge[id] >= 1) {
          anchor[id] = id;
          const outsideNeighbour =
            (i > 0 && !distToEdge[id - 1]) ||
            (i < nx - 1 && !distToEdge[id + 1]) ||
            (j > 0 && !distToEdge[id - nx]) ||
            (j < ny - 1 && !distToEdge[id + nx]);
          if (outsideNeighbour) frontier.push(id);
        }
      }
    }
    while (frontier.length) {
      const next = [];
      for (const id of frontier) {
        const i = id % nx;
        const j = (id - i) / nx;
        for (const nid of [i > 0 ? id - 1 : -1, i < nx - 1 ? id + 1 : -1, j > 0 ? id - nx : -1, j < ny - 1 ? id + nx : -1]) {
          if (nid < 0 || distToEdge[nid] >= 1 || anchor[nid] !== -1) continue;
          anchor[nid] = anchor[id];
          next.push(nid);
        }
      }
      frontier = next;
    }
    for (let id = 0; id < nx * ny; id++) {
      if (distToEdge[id] >= 1 || anchor[id] < 0) continue;
      pos.setXYZ(id, pos.getX(anchor[id]), pos.getY(anchor[id]), 0);
      uv.setXY(id, uv.getX(anchor[id]), uv.getY(anchor[id]));
    }
    pos.needsUpdate = true;
  }
  geo.computeVertexNormals();

  // Back shell of the volume: the same surface mirrored in z (so the back of the spin shows the
  // dish again), with the winding reversed so its normals face backwards.
  let backShellGeo = null;
  if (volume) {
    backShellGeo = geo.clone();
    const bpos = backShellGeo.attributes.position;
    for (let v = 0; v < bpos.count; v++) bpos.setZ(v, -bpos.getZ(v) * 0.8);
    bpos.needsUpdate = true;
    const idx = backShellGeo.index.array;
    for (let t = 0; t < idx.length; t += 3) {
      const tmp = idx[t + 1];
      idx[t + 1] = idx[t + 2];
      idx[t + 2] = tmp;
    }
    backShellGeo.index.needsUpdate = true;
    backShellGeo.computeVertexNormals();
  }

  const material = new THREE.MeshStandardMaterial({
    map,
    emissive: 0xffffff,
    emissiveMap: map,
    emissiveIntensity: 0.62,
    color: 0x8f8f8f,
    roughness: 0.62,
    metalness: 0,
    alphaTest: 0.5,
    side: THREE.DoubleSide,
  });
  material.alphaToCoverage = !volume;
  if (volume) material.alphaTest = 0; // the watertight geometry carries the outline
  material.envMapIntensity = 0.35;

  const mesh = new THREE.Mesh(geo, material);
  mesh.castShadow = true;
  mesh.receiveShadow = false;
  mesh.customDepthMaterial = new THREE.MeshDepthMaterial({
    depthPacking: THREE.RGBADepthPacking,
    map,
    alphaTest: volume ? 0 : 0.5,
    side: THREE.DoubleSide,
  });

  const group = new THREE.Group();
  group.add(mesh);

  let backing = null;
  let backGeo = null;
  let backMat = null;
  if (volume) {
    // closed body: the mirrored back shell completes the food volume
    backing = new THREE.Mesh(backShellGeo, material);
    backing.castShadow = true;
    backing.customDepthMaterial = mesh.customDepthMaterial;
    group.add(backing);
  } else {
    // Printed card backing just behind the relief, so the pop-up piece reads as printed card.
    if (!cardBackTexture) cardBackTexture = canvasTexture(paintCardBack(), renderer);
    backGeo = new THREE.PlaneGeometry(width, height);
    backGeo.translate(0, height / 2, -0.004);
    backMat = new THREE.MeshStandardMaterial({
      map: cardBackTexture,
      alphaMap: map,
      alphaTest: 0.5,
      roughness: 0.9,
      side: THREE.BackSide,
    });
    // alphaMap reads the green channel; use the alpha-carrying map through a tiny shader patch
    backMat.onBeforeCompile = (shader) => {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <alphamap_fragment>',
        'diffuseColor.a *= texture2D( alphaMap, vAlphaMapUv ).a;'
      );
    };
    backing = new THREE.Mesh(backGeo, backMat);
    group.add(backing);
  }

  // top-of-food anchor for the steam (highest opaque row, centre of mass in x)
  let topRow = 0;
  outer: for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      if (mask[j * nx + i]) {
        topRow = j;
        break outer;
      }
    }
  }
  return {
    group,
    width,
    height,
    depthScale,
    steamY: height * (1 - topRow / gy) * 0.78,
    dispose() {
      geo.dispose();
      backGeo?.dispose();
      backShellGeo?.dispose();
      material.dispose();
      backMat?.dispose();
      mesh.customDepthMaterial.dispose();
      map.dispose();
    },
  };
}

// ---------------------------------------------------------------------------------------------
// Scene assembly
// ---------------------------------------------------------------------------------------------
let ctxState = null;

window.initScene = async function initScene(config) {
  const { width, height, fps, mode, dishes, menu, assetBase = '/cutouts', photoBase = '/dishes' } = config;
  const canvas = document.getElementById('stage');
  canvas.width = width;
  canvas.height = height;
  canvas.style.width = `${width}px`;
  canvas.style.height = `${height}px`;

  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    alpha: false,
    preserveDrawingBuffer: true,
    powerPreference: 'high-performance',
  });
  renderer.setPixelRatio(1);
  renderer.setSize(width, height, false);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.toneMappingExposure = 1.0;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x0d0907);

  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = 0.42;

  const camera = new THREE.PerspectiveCamera(34, width / height, 0.1, 60);

  // --- lights ---
  scene.add(new THREE.HemisphereLight(0xffe2bd, 0x1a1410, 0.55));
  const key = new THREE.DirectionalLight(0xfff0dc, 2.5);
  key.position.set(-2.6, 5.2, 3.4);
  key.target.position.set(0, 0.3, -0.2);
  key.castShadow = true;
  key.shadow.mapSize.set(4096, 4096);
  key.shadow.camera.left = -3.2;
  key.shadow.camera.right = 3.2;
  key.shadow.camera.top = 3.2;
  key.shadow.camera.bottom = -3.2;
  key.shadow.camera.near = 0.5;
  key.shadow.camera.far = 14;
  key.shadow.bias = -0.0006;
  key.shadow.normalBias = 0.012;
  key.shadow.radius = 5;
  scene.add(key, key.target);
  const rim = new THREE.DirectionalLight(0xffb066, 0.9);
  rim.position.set(3.5, 2.4, -3.5);
  scene.add(rim);
  const fill = new THREE.PointLight(0xffc890, 6, 9, 2);
  fill.position.set(1.8, 1.6, 2.6);
  scene.add(fill);

  // --- table + café backdrop ---
  // The table is finite: beyond its far edge the camera sees the out-of-focus café, which
  // slides against the book as the camera orbits (strong depth cue).
  const woodTex = canvasTexture(paintWood(), renderer);
  woodTex.wrapS = woodTex.wrapT = THREE.RepeatWrapping;
  woodTex.repeat.set(3.4, 1.2);
  const woodTop = new THREE.MeshStandardMaterial({ map: woodTex, roughness: 0.55, metalness: 0.0, envMapIntensity: 0.55 });
  const woodSide = new THREE.MeshStandardMaterial({ color: 0x24150c, roughness: 0.7 });
  const table = new THREE.Mesh(new THREE.BoxGeometry(18, 0.18, 5.9), [woodSide, woodSide, woodTop, woodSide, woodSide, woodSide]);
  table.position.set(0, -0.09, 0.3);
  table.receiveShadow = true;
  scene.add(table);

  const backdropTex = canvasTexture(paintBackdrop(), renderer);
  const backdrop = new THREE.Mesh(
    new THREE.PlaneGeometry(40, 20),
    new THREE.MeshBasicMaterial({ map: backdropTex, fog: false, toneMapped: false })
  );
  backdrop.position.set(0, 1.5, -10.5);
  scene.add(backdrop);

  // --- the slate menu book ---
  const edgeMat = new THREE.MeshStandardMaterial({ color: 0x1a202b, roughness: 0.7 });
  const pageEdgeMat = new THREE.MeshStandardMaterial({ color: 0xd9ccb1, roughness: 0.9 });
  const pageMat = (tex) => new THREE.MeshStandardMaterial({ map: tex, roughness: 0.78, metalness: 0.02, envMapIntensity: 0.5 });

  const coverTex = canvasTexture(paintCover(), renderer);
  coverTex.center.set(0.5, 0.5);
  coverTex.rotation = Math.PI; // the cover face is the underside of the left board

  const slabGeo = new THREE.BoxGeometry(PAGE_W, SLAB_T, PAGE_D);
  const rightPageMat = pageMat(null);
  const leftPageMat = pageMat(null);
  const coverMat = pageMat(coverTex);
  const backCoverMat = new THREE.MeshStandardMaterial({ color: 0x1d2430, roughness: 0.75 });

  // BoxGeometry material order: +x, -x, +y, -y, +z, -z
  const rightSlab = new THREE.Mesh(slabGeo, [edgeMat, edgeMat, rightPageMat, backCoverMat, pageEdgeMat, pageEdgeMat]);
  rightSlab.position.set(PAGE_W / 2, SLAB_T / 2, 0);
  rightSlab.castShadow = true;
  rightSlab.receiveShadow = true;
  scene.add(rightSlab);

  const leftPivot = new THREE.Group();
  leftPivot.position.set(0, SLAB_T, 0);
  const leftSlab = new THREE.Mesh(slabGeo, [edgeMat, edgeMat, leftPageMat, coverMat, pageEdgeMat, pageEdgeMat]);
  leftSlab.position.set(-PAGE_W / 2, -SLAB_T / 2, 0);
  leftSlab.castShadow = true;
  leftSlab.receiveShadow = true;
  leftPivot.add(leftSlab);
  scene.add(leftPivot);

  const spine = new THREE.Mesh(
    new THREE.BoxGeometry(0.03, SLAB_T * 0.9, PAGE_D - 0.01),
    new THREE.MeshStandardMaterial({ color: 0x161c27, roughness: 0.65 })
  );
  spine.position.set(0, SLAB_T * 0.45, 0);
  scene.add(spine);

  // --- 360° studio turntable (turntable mode) ---
  const isTurntable = mode === 'turntable';
  const spinner = new THREE.Group();
  const PED_TOP = 0.14;
  if (isTurntable) {
    rightSlab.visible = false;
    leftPivot.visible = false;
    spine.visible = false;
    scene.add(spinner);

    const darkMat = new THREE.MeshStandardMaterial({ color: 0x141922, roughness: 0.38, metalness: 0.18, envMapIntensity: 0.7 });
    const goldMat = new THREE.MeshStandardMaterial({ color: 0xe3b55a, roughness: 0.28, metalness: 0.85, envMapIntensity: 1.1 });

    const top = new THREE.Mesh(new THREE.CylinderGeometry(0.94, 1.0, PED_TOP, 72), darkMat);
    top.position.y = PED_TOP / 2;
    top.castShadow = true;
    top.receiveShadow = true;
    spinner.add(top);

    const rim = new THREE.Mesh(new THREE.TorusGeometry(0.95, 0.02, 12, 96), goldMat);
    rim.rotation.x = Math.PI / 2;
    rim.position.y = PED_TOP - 0.004;
    spinner.add(rim);

    // degree ticks around the platter edge (make the rotation readable)
    const tickGeo = new THREE.BoxGeometry(0.014, 0.004, 0.05);
    const longTickGeo = new THREE.BoxGeometry(0.02, 0.004, 0.09);
    for (let i = 0; i < 36; i++) {
      const a = (i / 36) * Math.PI * 2;
      const tick = new THREE.Mesh(i % 9 === 0 ? longTickGeo : tickGeo, goldMat);
      tick.position.set(Math.sin(a) * 0.85, PED_TOP + 0.002, Math.cos(a) * 0.85);
      tick.rotation.y = a;
      spinner.add(tick);
    }

    const plinth = new THREE.Mesh(
      new THREE.CylinderGeometry(1.14, 1.22, 0.06, 72),
      new THREE.MeshStandardMaterial({ color: 0x0d1118, roughness: 0.5, metalness: 0.1 })
    );
    plinth.position.y = 0.03;
    plinth.castShadow = true;
    plinth.receiveShadow = true;
    scene.add(plinth);
  }

  // --- turning leaf (reel mode) ---
  const LEAF_SX = 36;
  const LEAF_SZ = 4;
  const makeLeafGeo = (mirrorU) => {
    const g = new THREE.BufferGeometry();
    const n = (LEAF_SX + 1) * (LEAF_SZ + 1);
    const positions = new Float32Array(n * 3);
    const uvs = new Float32Array(n * 2);
    const index = [];
    for (let j = 0; j <= LEAF_SZ; j++) {
      for (let i = 0; i <= LEAF_SX; i++) {
        const id = j * (LEAF_SX + 1) + i;
        const u = i / LEAF_SX;
        uvs[id * 2] = mirrorU ? 1 - u : u;
        uvs[id * 2 + 1] = 1 - j / LEAF_SZ;
      }
    }
    for (let j = 0; j < LEAF_SZ; j++) {
      for (let i = 0; i < LEAF_SX; i++) {
        const a = j * (LEAF_SX + 1) + i;
        const b = a + 1;
        const c = a + (LEAF_SX + 1);
        const d = c + 1;
        index.push(a, c, b, b, c, d);
      }
    }
    g.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    g.setIndex(index);
    return g;
  };
  const leafFrontMat = pageMat(null);
  leafFrontMat.side = THREE.FrontSide;
  const leafBackMat = pageMat(null);
  leafBackMat.side = THREE.BackSide;
  const leafFront = new THREE.Mesh(makeLeafGeo(false), leafFrontMat);
  const leafBack = new THREE.Mesh(makeLeafGeo(true), leafBackMat);
  for (const m of [leafFront, leafBack]) {
    m.castShadow = true;
    m.receiveShadow = true;
    m.visible = false;
    m.frustumCulled = false;
    scene.add(m);
  }
  function poseLeaf(theta) {
    // theta: 0 = lying on the right page, PI = lying on the left page. The free edge lags
    // behind the spine edge, which bends the sheet like real card stock.
    const curl = 0.95 * Math.sin(theta);
    const xs = new Float32Array(LEAF_SX + 1);
    const ys = new Float32Array(LEAF_SX + 1);
    let x = 0;
    let y = SLAB_T + 0.004;
    const dr = PAGE_W / LEAF_SX;
    xs[0] = x;
    ys[0] = y;
    for (let i = 1; i <= LEAF_SX; i++) {
      const r = (i - 0.5) / LEAF_SX;
      const phi = theta - curl * Math.pow(r, 1.4) * (theta < Math.PI / 2 ? 1 : 0.85);
      x += Math.cos(phi) * dr;
      y += Math.max(-0.002, Math.sin(phi) * dr);
      xs[i] = x;
      ys[i] = Math.max(SLAB_T + 0.004, y);
    }
    for (const mesh of [leafFront, leafBack]) {
      const p = mesh.geometry.attributes.position;
      for (let j = 0; j <= LEAF_SZ; j++) {
        const z = -PAGE_D / 2 + (j / LEAF_SZ) * PAGE_D;
        for (let i = 0; i <= LEAF_SX; i++) p.setXYZ(j * (LEAF_SX + 1) + i, xs[i], ys[i], z);
      }
      p.needsUpdate = true;
      mesh.geometry.computeVertexNormals();
    }
  }

  // --- per-dish pop-up sets ---
  const puffTex = softPuffTexture(renderer);
  const pageTexCache = new Map();
  function pageTextures(index) {
    if (pageTexCache.has(index)) return pageTexCache.get(index);
    const dish = dishes[index];
    const entry = {
      left: canvasTexture(paintLeftPage(dish, menu), renderer),
      right: canvasTexture(paintRightPage(dish), renderer),
    };
    pageTexCache.set(index, entry);
    if (pageTexCache.size > 4) {
      const oldest = pageTexCache.keys().next().value;
      const old = pageTexCache.get(oldest);
      old.left.dispose();
      old.right.dispose();
      pageTexCache.delete(oldest);
    }
    return entry;
  }

  // Pop-up sets are built on demand and released once off stage, so the reel never holds more
  // than two dishes (the one folding away and the one popping up) in memory.
  async function buildPopup(dish) {
    const relief = await buildDishRelief(dish, renderer, assetBase, photoBase, { volume: isTurntable });
    const root = new THREE.Group();
    root.position.set(0, SLAB_T + 0.002, HINGE_Z);
    scene.add(root);

    // back fan card
    const cardW = Math.min(2.1, Math.max(1.25, relief.width + 0.5));
    const cardH = Math.max(1.0, Math.min(1.36, relief.height + 0.14));
    const cardTex = canvasTexture(paintBackCard(dish), renderer);
    cardTex.premultiplyAlpha = false;
    const cardGeo = new THREE.PlaneGeometry(cardW, cardH);
    cardGeo.translate(0, cardH / 2, 0);
    const cardMat = new THREE.MeshStandardMaterial({
      map: cardTex,
      alphaTest: 0.5,
      roughness: 0.86,
      side: THREE.DoubleSide,
      envMapIntensity: 0.3,
    });
    cardMat.alphaToCoverage = true;
    const card = new THREE.Mesh(cardGeo, cardMat);
    card.castShadow = true;
    card.receiveShadow = true;
    card.customDepthMaterial = new THREE.MeshDepthMaterial({
      depthPacking: THREE.RGBADepthPacking,
      map: cardTex,
      alphaTest: 0.5,
      side: THREE.DoubleSide,
    });
    const cardHinge = new THREE.Group();
    cardHinge.position.set(0, 0, -0.3);
    cardHinge.add(card);
    root.add(cardHinge);

    // dish relief
    const dishHinge = new THREE.Group();
    dishHinge.add(relief.group);
    root.add(dishHinge);

    // price tent
    const tagTex = canvasTexture(paintPriceTag(dish), renderer);
    const tagW = 0.42;
    const tagH = (tagW * 360) / 640;
    const tagGeo = new THREE.PlaneGeometry(tagW, tagH);
    tagGeo.translate(0, tagH / 2, 0);
    const tag = new THREE.Mesh(
      tagGeo,
      new THREE.MeshStandardMaterial({ map: tagTex, roughness: 0.8, side: THREE.DoubleSide, alphaTest: 0.5, envMapIntensity: 0.3 })
    );
    tag.material.side = THREE.FrontSide;
    tag.castShadow = true;
    tag.receiveShadow = true;
    const tagBack = new THREE.Mesh(tagGeo, new THREE.MeshStandardMaterial({ color: 0xe9dcc2, roughness: 0.9, side: THREE.BackSide }));
    const tagHinge = new THREE.Group();
    tagHinge.position.set(PAGE_W - 0.27, 0, 0.3 - HINGE_Z);
    tagHinge.rotation.y = -0.32;
    const tagTilt = new THREE.Group();
    tagTilt.add(tag);
    tagTilt.add(tagBack);
    tagHinge.add(tagTilt);
    root.add(tagHinge);

    // steam for hot dishes
    const steam = [];
    if (dish.hot) {
      const rnd = mulberry32(hashString(dish.key) ^ 0xabc);
      for (let i = 0; i < 16; i++) {
        const mat = new THREE.SpriteMaterial({
          map: puffTex,
          color: 0xfff4e6,
          transparent: true,
          opacity: 0,
          depthWrite: false,
          fog: false,
        });
        const sprite = new THREE.Sprite(mat);
        sprite.renderOrder = 5;
        root.add(sprite);
        steam.push({
          sprite,
          phase: rnd(),
          x: (rnd() - 0.5) * relief.width * 0.42,
          z: relief.depthScale * (0.35 + rnd() * 0.4),
          sway: 0.05 + rnd() * 0.09,
          swayFreq: (Math.PI / 3) * (1 + Math.floor(rnd() * 2)), // full periods per 6 s clip
          size: 0.2 + rnd() * 0.2,
          speed: rnd() < 0.5 ? 1 / 3 : 2 / 3, // life period divides the 6 s clip
        });
      }
    }

    root.visible = false;
    return {
      dish,
      root,
      relief,
      cardHinge,
      dishHinge,
      tagHinge,
      tagTilt,
      steam,
      dispose() {
        scene.remove(root);
        relief.dispose();
        cardGeo.dispose();
        cardMat.dispose();
        card.customDepthMaterial.dispose();
        cardTex.dispose();
        tagGeo.dispose();
        tag.material.dispose();
        tagBack.material.dispose();
        tagTex.dispose();
        for (const s of steam) s.sprite.material.dispose();
      },
    };
  }

  const popupCache = new Map(); // dish index -> pop-up set
  async function ensurePopups(indices) {
    for (const [index, popup] of popupCache) {
      if (!indices.includes(index)) {
        popup.dispose();
        popupCache.delete(index);
      }
    }
    for (const index of indices) {
      if (!popupCache.has(index)) popupCache.set(index, await buildPopup(dishes[index]));
    }
  }

  const LEAN = 0.2; // resting lean-back of the upright pieces (radians)
  function posePopup(p, k, timeSec) {
    // k: 0 = folded flat into the book, 1 = standing (may overshoot slightly)
    if (k <= 0.004) {
      p.root.visible = false;
      return;
    }
    p.root.visible = true;
    const kc = clamp01(k);
    // staggered layers: back card leads, dish follows, price tent last
    const cardK = spring(clamp01(k * 1.25));
    const dishK = k;
    const tagK = clamp01((k - 0.35) / 0.65);
    p.cardHinge.rotation.x = lerp(-Math.PI / 2, -LEAN * 0.6, Math.min(1.06, cardK * (k > 1 ? k : 1)));
    p.cardHinge.scale.setScalar(lerp(0.6, 1, smooth(clamp01(k * 1.4))));
    p.dishHinge.rotation.x = lerp(-Math.PI / 2, -LEAN, dishK);
    p.dishHinge.scale.setScalar(lerp(0.55, 1, smooth(kc)));
    p.tagTilt.rotation.x = lerp(-Math.PI / 2, -0.3, spring(tagK) * (0.6 + 0.4 * kc));
    p.tagTilt.scale.setScalar(lerp(0.4, 1, smooth(tagK)));

    for (const s of p.steam) {
      const life = (timeSec * s.speed * 0.5 + s.phase) % 1;
      const rise = life * 0.95;
      const yBase = p.relief.steamY * Math.cos(LEAN);
      s.sprite.position.set(
        s.x + Math.sin(timeSec * s.swayFreq + s.phase * 12) * s.sway * (0.4 + life),
        yBase + rise,
        s.z - p.relief.steamY * Math.sin(LEAN) * 0.4
      );
      const size = s.size * (0.6 + life * 1.5);
      s.sprite.scale.set(size, size * 1.35, 1);
      s.sprite.material.opacity = Math.sin(life * Math.PI) * 0.2 * smooth(clamp01((k - 0.8) / 0.2));
    }
  }

  // --- timelines ---
  const SINGLE_DUR = 6.0;
  const REEL_SEG = config.reelSegmentSeconds || 2.0;
  const duration = mode === 'reel' ? dishes.length * REEL_SEG : SINGLE_DUR;
  const totalFrames = Math.round(duration * fps);

  const target = new THREE.Vector3();
  function setCamera(radius, elevation, azimuth, tx, ty, tz) {
    target.set(tx, ty, tz);
    camera.position.set(
      tx + radius * Math.cos(elevation) * Math.sin(azimuth),
      ty + radius * Math.sin(elevation),
      tz + radius * Math.cos(elevation) * Math.cos(azimuth)
    );
    camera.lookAt(target);
  }

  function setPages(leftTex, rightTex) {
    if (leftPageMat.map !== leftTex) {
      leftPageMat.map = leftTex;
      leftPageMat.needsUpdate = true;
    }
    if (rightPageMat.map !== rightTex) {
      rightPageMat.map = rightTex;
      rightPageMat.needsUpdate = true;
    }
  }

  function poseSingle(t) {
    const p = popupCache.get(0);
    const tex = pageTextures(0);
    setPages(tex.left, tex.right);
    leafFront.visible = leafBack.visible = false;

    const open = easeInOut(seg(t, 0.2, 1.15)) * (1 - easeInOut(seg(t, 5.2, 5.86)));
    leftPivot.rotation.z = -Math.PI * (1 - open);

    const popIn = spring(seg(t, 0.82, 1.82));
    const popOut = 1 - easeIn(seg(t, 4.86, 5.3));
    posePopup(p, popIn * popOut, t);

    // camera: high 3/4 view of the closed book -> low hero angle -> slow orbit
    const k = smooth(open);
    const u = seg(t, 1.25, 5.05);
    const azimuth = 0.3 * Math.sin(u * Math.PI * 2) * smooth(seg(t, 1.25, 1.7)) * (1 - smooth(seg(t, 4.7, 5.05)));
    const radius = lerp(4.6, 4.05, k) - 0.06 * Math.sin(u * Math.PI);
    const elevation = lerp(0.72, 0.4, k) + 0.035 * Math.sin(u * Math.PI * 2 + 1.1);
    setCamera(
      radius,
      elevation,
      azimuth + lerp(0.1, 0, k),
      lerp(PAGE_W * 0.42, 0, k),
      lerp(0.08, 0.47, k),
      lerp(0.05, 0.12, k)
    );
  }

  // which dishes are on stage at time t: [current, the previous one folding away]
  function reelStage(t) {
    const n = dishes.length;
    const i = Math.min(n - 1, Math.floor(t / REEL_SEG));
    return { i, prev: (i - 1 + n) % n, tau: t - i * REEL_SEG };
  }

  // place the standing dish piece on the pedestal once it exists
  function layoutTurntable(p) {
    if (p.onTurntable) return;
    p.onTurntable = true;
    spinner.add(p.root);
    // scale each piece towards a common hero size so tall drinks and wide platters both fill
    // the frame, keeping the widest ones just inside the platter rim
    const scale = Math.min(1.6, Math.max(1, Math.min(1.5 / p.relief.height, 2.05 / p.relief.width)));
    p.root.scale.setScalar(scale);
    p.turntableScale = scale;
    p.root.position.set(0, PED_TOP, (-0.02 - p.relief.depthScale * 0.1) * scale); // volume is near-symmetric in z
    p.cardHinge.visible = false; // no sunburst card in the studio
    p.tagHinge.position.set(Math.min(0.84 / scale, p.relief.width / 2 + 0.14), 0, Math.min(0.72 / scale, 0.25 + p.relief.depthScale));
    p.tagHinge.rotation.y = -0.55;
  }

  function poseTurntable(t) {
    const p = popupCache.get(0);
    layoutTurntable(p);
    posePopup(p, 1, t);
    p.tagTilt.rotation.x = -0.1; // the tent stands nearly upright so it reads from every angle
    // exactly one revolution per clip, in the direction a rightward drag in the app expects
    // (the front face follows the pointer): scrubbing the video = turning the dish
    spinner.rotation.y = (t / duration) * Math.PI * 2;
    setCamera(2.78, 0.29, 0, 0, 0.66, 0);
  }

  function poseReel(t) {
    const { i, prev, tau } = reelStage(t);
    const cur = pageTextures(i);
    const old = pageTextures(prev);
    leftPivot.rotation.z = 0;

    const turn = easeInOut(seg(tau, 0.14, 0.84));
    const turning = turn > 0 && turn < 1;
    if (turn < 1) {
      // old spread still on the left; the next right page is revealed under the lifting leaf
      setPages(old.left, turn <= 0 ? old.right : cur.right);
    } else {
      setPages(cur.left, cur.right);
    }
    leafFront.visible = leafBack.visible = turning;
    if (turning) {
      if (leafFrontMat.map !== old.right) {
        leafFrontMat.map = old.right;
        leafFrontMat.needsUpdate = true;
      }
      if (leafBackMat.map !== cur.left) {
        leafBackMat.map = cur.left;
        leafBackMat.needsUpdate = true;
      }
      poseLeaf(turn * Math.PI);
    }

    if (prev !== i) posePopup(popupCache.get(prev), 1 - easeIn(seg(tau, 0.0, 0.26)), t);
    posePopup(popupCache.get(i), spring(seg(tau, 0.74, 1.5)), t);

    const azimuth = 0.22 * Math.sin((t / (REEL_SEG * 2)) * Math.PI * 2);
    const radius = 4.1 - 0.05 * Math.sin((tau / REEL_SEG) * Math.PI);
    const elevation = 0.41 + 0.03 * Math.sin((t / REEL_SEG) * Math.PI);
    setCamera(radius, elevation, azimuth, 0, 0.47, 0.12);
  }

  // load whatever the frame at time t needs (async), then render it (sync, deterministic)
  async function prepare(t) {
    if (mode === 'reel') {
      const { i, prev } = reelStage(t);
      await ensurePopups(prev === i ? [i] : [prev, i]);
    } else {
      await ensurePopups([0]);
    }
  }
  function renderAt(t) {
    if (mode === 'reel') poseReel(t);
    else if (isTurntable) poseTurntable(t);
    else poseSingle(t);
    renderer.render(scene, camera);
  }

  ctxState = { renderer, scene, camera, fps, totalFrames, prepare, renderAt, duration };

  // warm up: compile programs and upload textures before the first captured frame
  const warmUpAt = mode === 'reel' ? 1.6 : 3.0;
  await prepare(warmUpAt);
  renderAt(warmUpAt);

  const gl = renderer.getContext();
  const dbg = gl.getExtension('WEBGL_debug_renderer_info');
  return {
    totalFrames,
    duration,
    gpu: dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : 'unknown',
  };
};

window.renderFrame = async function renderFrame(i) {
  if (!ctxState) throw new Error('initScene() has not completed');
  // frame N wraps to frame 0, so the loop is seamless
  const t = (i % ctxState.totalFrames) / ctxState.fps;
  await ctxState.prepare(t);
  ctxState.renderAt(t);
  const gl = ctxState.renderer.getContext();
  gl.finish();
  return true;
};

window.sceneLoaded = true;
