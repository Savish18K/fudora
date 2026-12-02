#!/usr/bin/env node
// Step 2 of the 3D pop-up video pipeline: render the Three.js pop-up menu book scene
// (scene/scene.js) frame by frame in headless Chrome and encode the frames to H.264 MP4.
//
//   public/assets/videos/<key>.mp4               one looping 3D pop-up clip per dish
//   public/assets/videos/360/<key>.mp4           one 360° turntable clip per dish (the dish
//                                                piece revolves exactly once, so the app can
//                                                scrub the video as a rotation angle)
//   public/assets/aistudio/fudora_3d_menu_book.mp4   page-turning reel of every dish
//
// Usage:
//   node render.mjs                      render every pop-up + 360° clip + the reel
//   node render.mjs --only wagyu_burger  render selected dishes (comma separated)
//   node render.mjs --popup-only         just the pop-up clips
//   node render.mjs --turntable-only     just the 360° turntable clips
//   node render.mjs --reel-only          render just the reel
//   node render.mjs --no-reel            skip the reel
//   node render.mjs --preview 0,45,90 --only wagyu_burger [--preview-dir dir]
//                                        write PNG stills of the given frames instead of video
//   node render.mjs --reel-only --preview 0,20,40
// Options: --size 1280x720  --supersample 1.5  --fps 30  --crf 21  --reel-crf 23  --out-dir <dir>
//          --allow-sleep   do not ask the OS to stay awake while rendering (see keepAwake below)
//
// Requires Google Chrome / Chromium / Edge (set CHROME_PATH to override auto-detection) and the
// cut-outs produced by prepare-cutouts.mjs.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import puppeteer from 'puppeteer-core';
import ffmpegPath from 'ffmpeg-static';
import { tsImport } from 'tsx/esm/api';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '../..');
const CUTOUTS_DIR = path.join(HERE, 'cutouts');
const DISHES_DIR = path.join(REPO, 'public/assets/dishes');
const VIDEOS_DIR = path.join(REPO, 'public/assets/videos');
const VIDEOS_360_DIR = path.join(REPO, 'public/assets/videos/360');
const REEL_PATH = path.join(REPO, 'public/assets/aistudio/fudora_3d_menu_book.mp4');
export const REEL_SEGMENT_SECONDS = 2.5;
const REEL_PART_DISHES = 4; // dishes per independently rendered reel part
const REEL_PARTS_DIR = path.join(HERE, '.cache/reel-parts');

// ---------------------------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------------------------
const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const opt = (name, fallback = null) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const [OUT_W, OUT_H] = opt('--size', '1280x720').split('x').map(Number);
const SUPERSAMPLE = Number(opt('--supersample', '1.5'));
const FPS = Number(opt('--fps', '30'));
const CRF = opt('--crf', '21');
const REEL_CRF = opt('--reel-crf', '23');
const RENDER_W = Math.round((OUT_W * SUPERSAMPLE) / 2) * 2;
const RENDER_H = Math.round((OUT_H * SUPERSAMPLE) / 2) * 2;
const only = opt('--only');
const previewFrames = opt('--preview');
const previewDir = opt('--preview-dir', path.join(HERE, 'preview'));
const outDirOverride = opt('--out-dir');

// ---------------------------------------------------------------------------------------------
// Dish manifest, derived from the app's own menu data so page text always matches the app
// ---------------------------------------------------------------------------------------------
// Several menu items share one video; those clips carry a collection title instead of one name.
const SHARED_LABELS = {
  pasta_varieties: 'Artisan Pasta Selection',
  truffle_italian: 'Black Truffle & Burrata Pasta',
  chicken_wings: 'Crispy Glazed Chicken Wings',
  roasted_chicken: 'Whole Roasted Chicken',
  mediterranean_salad: 'Superfood Salad Bowls',
  barista_oat_milk: 'Barista Oat Milk Lattes',
};

export async function loadManifest() {
  const data = await tsImport(pathToFileURL(path.join(REPO, 'src/data/vexmoData.ts')).href, import.meta.url);
  const items = data.VEXMO_MENU_ITEMS;
  const byKey = new Map();
  for (const item of items) {
    if (!item.videoUrl) continue;
    const key = path.basename(item.videoUrl, '.mp4');
    if (!byKey.has(key)) byKey.set(key, []);
    byKey.get(key).push(item);
  }
  const dishes = [];
  for (const [key, group] of byKey) {
    const minPrice = Math.min(...group.map((g) => g.priceInr));
    const single = group.length === 1;
    dishes.push({
      key,
      label: single ? group[0].name : SHARED_LABELS[key] || group[0].category,
      category: group[0].category,
      priceText: single ? `LKR ${minPrice}` : `from LKR ${minPrice}`,
      metaText: single ? `${group[0].calories} kcal · ${group[0].proteinGrams}g protein` : `${group.length} varieties`,
      tagCaption: group[0].category.toUpperCase(),
      hot: group.some((g) => g.thermalZone === 'HOT_HOLD'),
      itemIds: group.map((g) => g.id),
    });
  }
  const menu = dishes.map((d) => ({ key: d.key, label: d.label, priceText: d.priceText.replace('from ', '') }));
  return { dishes, menu };
}

// ---------------------------------------------------------------------------------------------
// Static server for the scene page (ES modules cannot be imported from file://)
// ---------------------------------------------------------------------------------------------
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
};
const ROUTES = [
  ['/scene/', path.join(HERE, 'scene')],
  ['/three/', path.join(HERE, 'node_modules/three')],
  ['/cutouts/', CUTOUTS_DIR],
  ['/dishes/', DISHES_DIR],
];

function startServer() {
  const server = http.createServer((req, res) => {
    const urlPath = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (urlPath === '/favicon.ico') {
      res.writeHead(204);
      res.end();
      return;
    }
    for (const [prefix, dir] of ROUTES) {
      if (!urlPath.startsWith(prefix)) continue;
      const file = path.normalize(path.join(dir, urlPath.slice(prefix.length)));
      if (!file.startsWith(dir) || !fs.existsSync(file) || !fs.statSync(file).isFile()) break;
      res.writeHead(200, {
        'Content-Type': MIME[path.extname(file)] || 'application/octet-stream',
        'Cache-Control': 'no-store',
      });
      fs.createReadStream(file).pipe(res);
      return;
    }
    res.writeHead(404);
    res.end('not found');
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve({ server, origin: `http://127.0.0.1:${server.address().port}` }));
  });
}

function findChrome() {
  const candidates = [
    process.env.CHROME_PATH,
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ].filter(Boolean);
  const found = candidates.find((c) => fs.existsSync(c));
  if (!found) throw new Error('Chrome/Chromium/Edge not found. Set CHROME_PATH to the browser executable.');
  return found;
}

// ---------------------------------------------------------------------------------------------
// Capture + encode
// ---------------------------------------------------------------------------------------------
function startEncoder(outFile, crf, sharpen = false) {
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  // Encode next to the target and rename when complete, so a crashed render never leaves a
  // truncated video in public/.
  const tmpFile = `${outFile.slice(0, -'.mp4'.length)}.rendering.mp4`;
  const ff = spawn(
    ffmpegPath,
    [
      '-y', '-v', 'error',
      '-f', 'image2pipe', '-framerate', String(FPS), '-c:v', 'png', '-i', '-',
      // supersampled frames are scaled down with Lanczos = clean anti-aliased edges
      '-vf',
      `scale=${OUT_W}:${OUT_H}:flags=lanczos+accurate_rnd+full_chroma_int:out_color_matrix=bt709:out_range=tv` +
        (sharpen ? ',unsharp=5:5:0.4:3:3:0' : '') +
        ',format=yuv420p',
      '-c:v', 'libx264', '-preset', 'slow', '-crf', String(crf), '-profile:v', 'high', '-level', '4.0',
      '-g', String(FPS), '-keyint_min', String(FPS),
      '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv',
      '-movflags', '+faststart', '-an',
      tmpFile,
    ],
    { stdio: ['pipe', 'inherit', 'inherit'] }
  );
  const done = new Promise((resolve, reject) => {
    ff.on('error', reject);
    ff.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg exited with code ${code}`))));
  });
  done.catch(() => {}); // surfaced through finish(); avoids an unhandled rejection on abort()
  ff.stdin.on('error', () => {}); // EPIPE when ffmpeg dies early; reported through `done`
  const write = (buf) =>
    new Promise((resolve, reject) => {
      ff.stdin.write(buf, (err) => (err ? reject(err) : resolve()));
    });
  return {
    write,
    async finish() {
      ff.stdin.end();
      await done;
      fs.renameSync(tmpFile, outFile);
    },
    async abort() {
      ff.stdin.destroy();
      ff.kill();
      await done.catch(() => {});
      fs.rmSync(tmpFile, { force: true });
    },
  };
}

// Join already-encoded parts into one MP4 (stream copy, no quality loss).
function concatParts(parts, outFile) {
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  const listFile = path.join(path.dirname(parts[0]), 'parts.txt');
  fs.writeFileSync(listFile, parts.map((p) => `file '${p.replace(/\\/g, '/')}'`).join('\n'));
  const tmpFile = `${outFile.slice(0, -'.mp4'.length)}.rendering.mp4`;
  return new Promise((resolve, reject) => {
    const ff = spawn(
      ffmpegPath,
      ['-y', '-v', 'error', '-f', 'concat', '-safe', '0', '-i', listFile, '-c', 'copy', '-movflags', '+faststart', tmpFile],
      { stdio: ['ignore', 'inherit', 'inherit'] }
    );
    ff.on('error', reject);
    ff.on('close', (code) => {
      if (code !== 0) return reject(new Error(`ffmpeg concat exited with code ${code}`));
      fs.renameSync(tmpFile, outFile);
      resolve();
    });
  });
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// A frame normally takes a fraction of a second. If the browser's GPU process hangs, fail fast
// so the job can be retried in a fresh browser instead of waiting minutes for Chrome's own
// watchdog to notice.
const FRAME_TIMEOUT_MS = 45000;
const withTimeout = (promise, ms, what) => {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${what} timed out after ${ms / 1000}s`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
};

// Close a browser that may be hung: ask politely, then kill its whole process tree (a hung GPU
// or renderer child must not outlive it).
async function closeBrowser(browser) {
  if (!browser) return;
  const proc = browser.process();
  await Promise.race([browser.close().catch(() => {}), sleep(5000)]);
  if (!proc || proc.exitCode !== null) return;
  try {
    if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(proc.pid), '/T', '/F'], { stdio: 'ignore' });
    else proc.kill('SIGKILL');
  } catch {
    // already gone
  }
}

// Rendering takes minutes and a system that idle-sleeps mid-render loses its GPU context (the
// frame in progress dies and everything stalls until the machine is woken). While this script
// runs, hold the operating system's standard "busy, do not idle-sleep" request; it is released
// automatically when the script exits. The display may still turn off. Opt out: --allow-sleep.
function keepAwake() {
  if (flag('--allow-sleep')) return () => {};
  let helper = null;
  try {
    if (process.platform === 'win32') {
      const script = [
        "$sig = '[DllImport(\"kernel32.dll\")] public static extern uint SetThreadExecutionState(uint esFlags);'",
        '$api = Add-Type -MemberDefinition $sig -Name Awake -Namespace FudoraRender -PassThru',
        '[void]$api::SetThreadExecutionState([uint32]2147483649)', // ES_CONTINUOUS | ES_SYSTEM_REQUIRED
        `try { Wait-Process -Id ${process.pid} } catch {}`,
      ].join('; ');
      helper = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
        stdio: 'ignore',
        windowsHide: true,
      });
    } else if (process.platform === 'darwin') {
      helper = spawn('caffeinate', ['-i', '-w', String(process.pid)], { stdio: 'ignore' });
    }
    helper?.on('error', () => {});
    helper?.unref();
  } catch {
    // best effort only
  }
  return () => {
    try {
      helper?.kill();
    } catch {
      // already gone
    }
  };
}

// Grab the WebGL canvas as PNG straight from its drawing buffer (deterministic, no compositor).
const grabFrameUnguarded = (page, i) =>
  page.evaluate(async (frame) => {
    await window.renderFrame(frame);
    const canvas = document.getElementById('stage');
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let binary = '';
    const CHUNK = 0x8000;
    for (let o = 0; o < bytes.length; o += CHUNK) binary += String.fromCharCode.apply(null, bytes.subarray(o, o + CHUNK));
    return btoa(binary);
  }, i);
const grabFrame = (page, i) => withTimeout(grabFrameUnguarded(page, i), FRAME_TIMEOUT_MS, `frame ${i}`);

async function openScene(browser, origin, config) {
  const page = await browser.newPage();
  await page.setViewport({ width: RENDER_W, height: RENDER_H, deviceScaleFactor: 1 });
  page.on('pageerror', (err) => console.error('[page error]', err.message));
  page.on('console', (msg) => {
    if (msg.type() === 'error' || msg.type() === 'warn') console.error(`[page ${msg.type()}]`, msg.text());
  });
  await page.goto(`${origin}/scene/index.html`, { waitUntil: 'load', timeout: 60000 });
  await page.waitForFunction('window.sceneLoaded === true', { timeout: 60000 });
  // building the scene decodes the photos and compiles the shaders
  const info = await withTimeout(page.evaluate((cfg) => window.initScene(cfg), config), 120000, 'scene setup');
  return { page, info };
}

// Renders frames [range.start, range.end) of the scene (default: the whole timeline) to outFile.
async function renderJob(browser, origin, config, outFile, crf, label, range = null) {
  const started = Date.now();
  const { page, info } = await openScene(browser, origin, config);
  const first = range ? range.start : 0;
  const last = range ? Math.min(range.end, info.totalFrames) : info.totalFrames;
  try {
    if (previewFrames) {
      fs.mkdirSync(previewDir, { recursive: true });
      for (const f of previewFrames.split(',').map(Number)) {
        const png = Buffer.from(await grabFrame(page, f), 'base64');
        const file = path.join(previewDir, `${label}_${String(f).padStart(4, '0')}.png`);
        fs.writeFileSync(file, png);
        console.log(`  still -> ${file}`);
      }
      console.log(`${label}: ${info.totalFrames} frames total, GPU: ${info.gpu}`);
      return;
    }
    const encoder = startEncoder(outFile, crf, config.sharpen === true);
    try {
      for (let i = first; i < last; i++) {
        await encoder.write(Buffer.from(await grabFrame(page, i), 'base64'));
        if (i % 30 === 0) process.stdout.write(`\r${label}: frame ${i}/${info.totalFrames}   `);
      }
    } catch (err) {
      await encoder.abort();
      throw err;
    }
    await encoder.finish();
    const sizeMb = (fs.statSync(outFile).size / 1e6).toFixed(2);
    process.stdout.write(
      `\r${label}: ${last - first} frames -> ${path.relative(REPO, outFile)} (${sizeMb} MB, ${((Date.now() - started) / 1000).toFixed(0)}s)\n`
    );
  } finally {
    // never wait on a hung page
    await Promise.race([page.close().catch(() => {}), sleep(5000)]);
  }
}

async function main() {
  const { dishes, menu } = await loadManifest();
  const missing = dishes.filter(
    (d) => !fs.existsSync(path.join(CUTOUTS_DIR, `${d.key}_alpha.png`)) || !fs.existsSync(path.join(CUTOUTS_DIR, `${d.key}_depth.png`))
  );
  const wanted = only ? dishes.filter((d) => only.split(',').includes(d.key)) : dishes;
  if (only && wanted.length !== only.split(',').length) {
    throw new Error(`Unknown dish key in --only. Known keys: ${dishes.map((d) => d.key).join(', ')}`);
  }
  // `--reel-only --only a,b,c` renders a short test reel of just those dishes
  const popupWanted = !flag('--reel-only') && !flag('--turntable-only');
  const turntableWanted = !flag('--reel-only') && !flag('--popup-only');
  const reelWanted = flag('--reel-only') || (!flag('--no-reel') && !only && !flag('--popup-only') && !flag('--turntable-only'));
  const reelDishes = flag('--reel-only') && only ? wanted : dishes;
  const blocking = missing.filter((d) => wanted.includes(d) || (reelWanted && reelDishes.includes(d)));
  if (blocking.length) {
    throw new Error(`Missing cut-outs for: ${blocking.map((d) => d.key).join(', ')}. Run "node prepare-cutouts.mjs" first.`);
  }

  const { server, origin } = await startServer();
  const releaseAwake = keepAwake();
  const launch = () =>
    puppeteer.launch({
      executablePath: findChrome(),
      headless: true,
      timeout: 180000,
      protocolTimeout: 600000,
      args: [
        `--window-size=${RENDER_W},${RENDER_H}`,
        '--force-device-scale-factor=1',
        '--hide-scrollbars',
        '--no-first-run',
        '--no-default-browser-check',
        // real GPU in headless mode (falls back to whatever adapter exists)
        '--use-gl=angle',
        '--use-angle=d3d11',
        '--enable-gpu',
        '--ignore-gpu-blocklist',
        '--force_high_performance_gpu',
        '--disable-background-timer-throttling',
        '--disable-renderer-backgrounding',
      ],
    });
  const launchWithRetry = async () => {
    for (let attempt = 1; ; attempt++) {
      try {
        return await launch();
      } catch (err) {
        if (attempt >= 3) throw err;
        await sleep(3000);
      }
    }
  };
  let browser = await launchWithRetry();
  // A headless browser or its GPU process occasionally dies mid-render: retry in a fresh one.
  const runJob = async (config, outFile, crf, label, range = null) => {
    for (let attempt = 1; ; attempt++) {
      try {
        await renderJob(browser, origin, config, outFile, crf, label, range);
        return;
      } catch (err) {
        if (attempt >= 5) throw err;
        console.error(`\n${label}: attempt ${attempt} failed (${String(err.message).split('\n')[0]}); restarting the browser`);
        await closeBrowser(browser);
        await sleep(2000);
        browser = await launchWithRetry();
      }
    }
  };
  const base = {
    width: RENDER_W,
    height: RENDER_H,
    fps: FPS,
    menu,
    assetBase: '/cutouts',
    photoBase: '/dishes',
    reelSegmentSeconds: REEL_SEGMENT_SECONDS,
  };
  try {
    if (popupWanted || turntableWanted) {
      for (const dish of wanted) {
        if (popupWanted) {
          const outFile = path.join(outDirOverride || VIDEOS_DIR, `${dish.key}.mp4`);
          await runJob({ ...base, mode: 'single', dishes: [dish] }, outFile, CRF, dish.key);
        }
        if (turntableWanted) {
          const outFile = path.join(outDirOverride ? path.join(outDirOverride, '360') : VIDEOS_360_DIR, `${dish.key}.mp4`);
          await runJob({ ...base, mode: 'turntable', sharpen: true, dishes: [dish] }, outFile, CRF, `${dish.key} 360°`);
        }
      }
    }
    if (reelWanted) {
      const outFile = outDirOverride ? path.join(outDirOverride, path.basename(REEL_PATH)) : REEL_PATH;
      const reelConfig = { ...base, mode: 'reel', dishes: reelDishes };
      if (previewFrames) {
        await runJob(reelConfig, outFile, REEL_CRF, 'reel');
      } else {
        // The reel is long, so it is rendered in short parts (each retried on its own if the
        // browser dies) that are joined without re-encoding: every part starts on a keyframe.
        const framesPerPart = REEL_PART_DISHES * Math.round(REEL_SEGMENT_SECONDS * FPS);
        const totalFrames = reelDishes.length * Math.round(REEL_SEGMENT_SECONDS * FPS);
        fs.rmSync(REEL_PARTS_DIR, { recursive: true, force: true });
        fs.mkdirSync(REEL_PARTS_DIR, { recursive: true });
        const parts = [];
        for (let start = 0; start < totalFrames; start += framesPerPart) {
          const part = path.join(REEL_PARTS_DIR, `part${String(parts.length).padStart(2, '0')}.mp4`);
          const label = `reel part ${parts.length + 1}/${Math.ceil(totalFrames / framesPerPart)}`;
          await runJob(reelConfig, part, REEL_CRF, label, { start, end: start + framesPerPart });
          parts.push(part);
        }
        await concatParts(parts, outFile);
        fs.rmSync(REEL_PARTS_DIR, { recursive: true, force: true });
        console.log(`reel: ${totalFrames} frames -> ${path.relative(REPO, outFile)} (${(fs.statSync(outFile).size / 1e6).toFixed(2)} MB)`);
        console.log('Reel segment start times (seconds):');
        reelDishes.forEach((d, i) => console.log(`  ${(i * REEL_SEGMENT_SECONDS).toFixed(1).padStart(5)}  ${d.key}  [${d.itemIds.join(', ')}]`));
      }
    }
  } finally {
    await closeBrowser(browser);
    releaseAwake();
    server.closeAllConnections?.();
    server.close();
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
