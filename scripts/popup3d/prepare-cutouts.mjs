#!/usr/bin/env node
// Step 1 of the 3D pop-up video pipeline: for every dish photo in public/assets/dishes produce
//   cutouts/<key>_alpha.png  matte of the plated dish (8-bit, photo resolution, white = dish)
//   cutouts/<key>_depth.png  monocular depth map (8-bit, near = bright)
//
// The Three.js scene (scene/scene.js) cuts the photo out with the matte and displaces it by the
// depth map, which turns the flat photo into a real relief mesh. Everything runs locally on the
// CPU. Two ONNX models are downloaded once into .cache/ on first use:
//   matting: onnx-community/BiRefNet_lite-ONNX       (MIT)
//   depth:   onnx-community/depth-anything-v2-small  (Apache-2.0)
//
// The raw model mattes are cached in .cache/mattes/, so the cheap clean-up / per-dish refinement
// below can be tuned and re-run (--refine) without waiting for the matting model again.
//
// Usage: node prepare-cutouts.mjs [--only key1,key2] [--force] [--refine] [--sheet out.png]
//   --force    recompute everything, including the model passes
//   --refine   redo only the matte clean-up from the cached raw mattes
//   --sheet    write a contact sheet (photo | cut-out on magenta | depth) for visual review
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { env, pipeline, RawImage } from '@huggingface/transformers';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DISHES_DIR = path.resolve(HERE, '../../public/assets/dishes');
const OUT_DIR = path.join(HERE, 'cutouts');
const RAW_DIR = path.join(HERE, '.cache/mattes');
env.cacheDir = path.join(HERE, '.cache');

const MATTING_MODEL = 'onnx-community/BiRefNet_lite-ONNX';
const DEPTH_MODEL = 'onnx-community/depth-anything-v2-small';
const DEPTH_WIDTH = 600; // stored depth-map width; the relief grid is far coarser than this

const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const opt = (name, fallback = null) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const only = opt('--only');
const sheetPath = opt('--sheet');
const force = flag('--force');
const refineAll = flag('--refine');

// Per-dish matte refinements, for photos where dark cookware on a dark table confuses the
// matting model. Ellipses are [centreX, centreY, radiusX, radiusY] as fractions of the photo
// (a round plate or bowl rim seen in perspective is an ellipse).
//   keepRatio  min area (relative to the biggest blob) for a detached blob to stay (default 0.22)
//   clip       keep only what lies inside this ellipse (drops cutlery lying next to a bowl)
//   union      ellipses added to the matte, to complete a plate or bowl the model only half kept;
//              `{ ellipse, below }` adds just the part of the ellipse under the row `below`
//   peel       {maxLuma, minSaturation}: strip dark or grey pixels inwards from the outline until
//              colourful food is reached (removes the remnants of a cast-iron pan)
const PER_DISH = {
  mediterranean_salad: { clip: [0.537, 0.515, 0.372, 0.33], union: [[0.537, 0.515, 0.362, 0.322]] },
  molten_lava_dessert: { union: [[0.497, 0.507, 0.452, 0.342], [0.497, 0.54, 0.44, 0.34]] },
  bircher_muesli: { union: [[0.515, 0.45, 0.39, 0.298], { ellipse: [0.515, 0.45, 0.388, 0.415], below: 0.45 }] },
  thai_curry: { union: [[0.778, 0.455, 0.198, 0.138]] },
  loaded_fries: { peel: { maxLuma: 0.25, minSaturation: 0.22 } },
};

// ---------------------------------------------------------------------------------------------
// Matte clean-up
// ---------------------------------------------------------------------------------------------
function labelComponents(bin, W, H) {
  const labels = new Int32Array(W * H);
  const areas = [0];
  const touchesBorder = [false];
  const stack = new Int32Array(W * H);
  let count = 0;
  for (let s = 0; s < W * H; s++) {
    if (!bin[s] || labels[s]) continue;
    count++;
    let sp = 0;
    let area = 0;
    let border = false;
    stack[sp++] = s;
    labels[s] = count;
    while (sp) {
      const p = stack[--sp];
      area++;
      const x = p % W;
      const y = (p - x) / W;
      if (x === 0 || y === 0 || x === W - 1 || y === H - 1) border = true;
      if (x > 0 && bin[p - 1] && !labels[p - 1]) {
        labels[p - 1] = count;
        stack[sp++] = p - 1;
      }
      if (x < W - 1 && bin[p + 1] && !labels[p + 1]) {
        labels[p + 1] = count;
        stack[sp++] = p + 1;
      }
      if (y > 0 && bin[p - W] && !labels[p - W]) {
        labels[p - W] = count;
        stack[sp++] = p - W;
      }
      if (y < H - 1 && bin[p + W] && !labels[p + W]) {
        labels[p + W] = count;
        stack[sp++] = p + W;
      }
    }
    areas.push(area);
    touchesBorder.push(border);
  }
  return { labels, areas, touchesBorder, count };
}

const THRESHOLD = 110;

// Keep the main blob of the matte (plus comparably large ones), drop stray islands such as
// cutlery or crumbs, and fill small enclosed holes. Soft edges of kept blobs are preserved.
function keepMainBlobs(alpha, W, H, keepRatio = 0.22, holeMaxFraction = 0.015) {
  const n = W * H;
  const bin = new Uint8Array(n);
  for (let i = 0; i < n; i++) bin[i] = alpha[i] >= THRESHOLD ? 1 : 0;
  const fg = labelComponents(bin, W, H);
  if (!fg.count) return alpha;
  let best = 1;
  for (let l = 2; l <= fg.count; l++) if (fg.areas[l] > fg.areas[best]) best = l;
  const keep = new Uint8Array(fg.count + 1);
  for (let l = 1; l <= fg.count; l++) keep[l] = l === best || fg.areas[l] >= keepRatio * fg.areas[best] ? 1 : 0;

  // soft edge pixels below the threshold survive only right next to a kept blob
  const near = new Uint8Array(n);
  const R = 5;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const p = y * W + x;
      const l = fg.labels[p];
      if (!l || !keep[l]) continue;
      const interior = x > 0 && x < W - 1 && y > 0 && y < H - 1 && bin[p - 1] && bin[p + 1] && bin[p - W] && bin[p + W];
      if (interior) continue;
      for (let yy = Math.max(0, y - R); yy <= Math.min(H - 1, y + R); yy++) {
        for (let xx = Math.max(0, x - R); xx <= Math.min(W - 1, x + R); xx++) near[yy * W + xx] = 1;
      }
    }
  }
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const l = fg.labels[i];
    if (l) out[i] = keep[l] ? alpha[i] : 0;
    else out[i] = near[i] ? alpha[i] : 0;
  }
  // fill small enclosed holes
  const inv = new Uint8Array(n);
  for (let i = 0; i < n; i++) inv[i] = out[i] >= THRESHOLD ? 0 : 1;
  const bg = labelComponents(inv, W, H);
  for (let i = 0; i < n; i++) {
    const l = bg.labels[i];
    if (l && !bg.touchesBorder[l] && bg.areas[l] <= holeMaxFraction * n) out[i] = 255;
  }
  return out;
}

const insideEllipse = (x, y, W, H, [cx, cy, rx, ry]) => {
  const dx = (x / W - cx) / rx;
  const dy = (y / H - cy) / ry;
  return dx * dx + dy * dy <= 1;
};

// Strip dark or grey (unsaturated) pixels inwards from the outline until colourful food is reached.
function peelOutline(alpha, rgb, W, H, { maxLuma = 0.25, minSaturation = 0.2 }) {
  const out = Uint8Array.from(alpha);
  const n = W * H;
  const peelable = (p) => {
    const r = rgb[p * 3] / 255;
    const g = rgb[p * 3 + 1] / 255;
    const b = rgb[p * 3 + 2] / 255;
    const max = Math.max(r, g, b);
    const luma = r * 0.299 + g * 0.587 + b * 0.114;
    const saturation = max > 0 ? (max - Math.min(r, g, b)) / max : 0;
    return luma < maxLuma || saturation < minSaturation;
  };
  const isEdge = (p) => {
    const x = p % W;
    const y = (p - x) / W;
    return (
      x === 0 || y === 0 || x === W - 1 || y === H - 1 ||
      out[p - 1] < THRESHOLD || out[p + 1] < THRESHOLD || out[p - W] < THRESHOLD || out[p + W] < THRESHOLD
    );
  };
  let queue = [];
  for (let p = 0; p < n; p++) if (out[p] >= THRESHOLD && isEdge(p)) queue.push(p);
  while (queue.length) {
    const next = [];
    for (const p of queue) {
      if (out[p] < THRESHOLD || !peelable(p) || !isEdge(p)) continue;
      out[p] = 0;
      const x = p % W;
      const y = (p - x) / W;
      if (x > 0) next.push(p - 1);
      if (x < W - 1) next.push(p + 1);
      if (y > 0) next.push(p - W);
      if (y < H - 1) next.push(p + W);
    }
    queue = next.filter((p) => out[p] >= THRESHOLD);
  }
  return out;
}

// Binary opening + closing with a small disc: removes hair-thin spurs and notches left by the
// refinements above so the outline is smooth card-like edge.
function smoothOutline(alpha, W, H, radius) {
  const n = W * H;
  const bin = new Uint8Array(n);
  for (let i = 0; i < n; i++) bin[i] = alpha[i] >= THRESHOLD ? 1 : 0;
  const offsets = [];
  for (let dy = -radius; dy <= radius; dy++) {
    for (let dx = -radius; dx <= radius; dx++) if (dx * dx + dy * dy <= radius * radius) offsets.push([dx, dy]);
  }
  const morph = (src, erode) => {
    const dst = new Uint8Array(n);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        let v = erode ? 1 : 0;
        for (const [dx, dy] of offsets) {
          const xx = Math.min(W - 1, Math.max(0, x + dx));
          const yy = Math.min(H - 1, Math.max(0, y + dy));
          const s = src[yy * W + xx];
          if (erode ? !s : s) {
            v = erode ? 0 : 1;
            break;
          }
        }
        dst[y * W + x] = v;
      }
    }
    return dst;
  };
  const opened = morph(morph(bin, true), false);
  const closed = morph(morph(opened, false), true);
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i++) out[i] = closed[i] ? Math.max(alpha[i], bin[i] ? alpha[i] : 255) : Math.min(alpha[i], THRESHOLD - 40);
  return out;
}

function refineMatte(key, rawAlpha, rgb, W, H) {
  const cfg = PER_DISH[key] || {};
  let alpha = keepMainBlobs(rawAlpha, W, H, cfg.keepRatio);
  let touched = false;
  if (cfg.clip) {
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (!insideEllipse(x, y, W, H, cfg.clip)) alpha[y * W + x] = 0;
    touched = true;
  }
  if (cfg.union) {
    for (const entry of cfg.union) {
      const ellipse = Array.isArray(entry) ? entry : entry.ellipse;
      const firstRow = Array.isArray(entry) ? 0 : Math.round((entry.below ?? 0) * H);
      for (let y = firstRow; y < H; y++) for (let x = 0; x < W; x++) if (insideEllipse(x, y, W, H, ellipse)) alpha[y * W + x] = 255;
    }
    touched = true;
  }
  if (cfg.peel) {
    alpha = peelOutline(alpha, rgb, W, H, cfg.peel);
    touched = true;
  }
  if (touched) {
    alpha = smoothOutline(alpha, W, H, 3);
    alpha = keepMainBlobs(alpha, W, H, cfg.keepRatio);
  }
  return alpha;
}

// ---------------------------------------------------------------------------------------------
// Contact sheet for visual review
// ---------------------------------------------------------------------------------------------
async function buildSheet(keys, file) {
  const CW = 380;
  const PAD = 6;
  const cells = [];
  let CH = 0;
  for (const key of keys) {
    const src = path.join(DISHES_DIR, `${key}.jpg`);
    const meta = await sharp(src).metadata();
    const ch = Math.round((CW * meta.height) / meta.width);
    CH = Math.max(CH, ch);
    const alpha = await sharp(path.join(OUT_DIR, `${key}_alpha.png`)).resize(CW, ch).extractChannel(0).toBuffer();
    // (sharp applies flatten/removeAlpha at fixed pipeline stages, hence the two steps)
    const cut = await sharp(src).resize(CW, ch).joinChannel(alpha).png().toBuffer();
    cells.push([
      await sharp(src).resize(CW, ch).png().toBuffer(),
      await sharp(cut).flatten({ background: '#ff00ff' }).png().toBuffer(),
      await sharp(path.join(OUT_DIR, `${key}_depth.png`)).resize(CW, ch).png().toBuffer(),
    ]);
  }
  const composite = [];
  cells.forEach((row, r) =>
    row.forEach((input, c) => composite.push({ input, left: PAD + c * (CW + PAD), top: PAD + r * (CH + PAD) }))
  );
  await sharp({
    create: {
      width: PAD + 3 * (CW + PAD),
      height: PAD + cells.length * (CH + PAD),
      channels: 3,
      background: '#202020',
    },
  })
    .composite(composite)
    .png()
    .toFile(file);
}

const writeGrey = async (data, W, H, file, resizeWidth = null) => {
  let img = sharp(Buffer.from(data.buffer, data.byteOffset, data.byteLength), { raw: { width: W, height: H, channels: 1 } });
  if (resizeWidth && resizeWidth < W) img = img.resize(resizeWidth);
  // write atomically so an interrupted run never leaves a half-written file behind
  await img.png({ compressionLevel: 9 }).toFile(`${file}.tmp`);
  fs.renameSync(`${file}.tmp`, file);
};

// ---------------------------------------------------------------------------------------------
async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.mkdirSync(RAW_DIR, { recursive: true });
  let keys = fs
    .readdirSync(DISHES_DIR)
    .filter((f) => f.endsWith('.jpg'))
    .map((f) => f.replace(/\.jpg$/, ''))
    .sort();
  if (only) keys = keys.filter((k) => only.split(',').includes(k));

  const photo = (k) => path.join(DISHES_DIR, `${k}.jpg`);
  const rawFile = (k) => path.join(RAW_DIR, `${k}.png`);
  const alphaFile = (k) => path.join(OUT_DIR, `${k}_alpha.png`);
  const depthFile = (k) => path.join(OUT_DIR, `${k}_depth.png`);

  const needRaw = keys.filter((k) => force || !fs.existsSync(rawFile(k)));
  const needDepth = keys.filter((k) => force || !fs.existsSync(depthFile(k)));
  const needAlpha = keys.filter((k) => force || refineAll || needRaw.includes(k) || !fs.existsSync(alphaFile(k)));
  console.log(
    `${keys.length} dishes: ${needRaw.length} model mattes, ${needDepth.length} depth maps, ${needAlpha.length} refined mattes to compute`
  );

  // Pass 1 — raw mattes (the slow one: roughly 1-4 minutes per photo on a laptop CPU).
  if (needRaw.length) {
    let t = Date.now();
    const segmenter = await pipeline('background-removal', MATTING_MODEL, { dtype: 'fp32' });
    console.log(`matting model ready in ${((Date.now() - t) / 1000).toFixed(1)}s`);
    for (const key of needRaw) {
      t = Date.now();
      const image = await RawImage.read(photo(key));
      const cut = await segmenter(image);
      const n = image.width * image.height;
      const raw = new Uint8Array(n);
      for (let i = 0; i < n; i++) raw[i] = cut.data[i * 4 + 3];
      await writeGrey(raw, image.width, image.height, rawFile(key));
      console.log(`${key}: matte ${((Date.now() - t) / 1000).toFixed(1)}s`);
    }
    await segmenter.dispose();
  }

  // Pass 2 — depth maps (a few seconds per photo).
  if (needDepth.length) {
    let t = Date.now();
    const depther = await pipeline('depth-estimation', DEPTH_MODEL, { dtype: 'fp32' });
    console.log(`depth model ready in ${((Date.now() - t) / 1000).toFixed(1)}s`);
    for (const key of needDepth) {
      t = Date.now();
      const image = await RawImage.read(photo(key));
      const { depth } = await depther(image);
      await writeGrey(depth.data, depth.width, depth.height, depthFile(key), DEPTH_WIDTH);
      console.log(`${key}: depth ${((Date.now() - t) / 1000).toFixed(1)}s`);
    }
    await depther.dispose();
  }

  // Pass 3 — clean-up and per-dish refinement of the mattes (fast).
  for (const key of needAlpha) {
    const { data: rgb, info } = await sharp(photo(key)).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    const W = info.width;
    const H = info.height;
    const raw = await sharp(rawFile(key)).resize(W, H, { fit: 'fill' }).extractChannel(0).raw().toBuffer();
    const alpha = refineMatte(key, new Uint8Array(raw), rgb, W, H);
    let coverage = 0;
    for (let i = 0; i < W * H; i++) if (alpha[i] > 127) coverage++;
    await writeGrey(alpha, W, H, alphaFile(key));
    console.log(`${key}: cut-out covers ${((coverage / (W * H)) * 100).toFixed(1)}% of the photo${PER_DISH[key] ? ' (refined)' : ''}`);
  }

  if (sheetPath) {
    await buildSheet(keys, sheetPath);
    console.log(`contact sheet -> ${sheetPath}`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
