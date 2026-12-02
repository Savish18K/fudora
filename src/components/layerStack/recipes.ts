/* Layer recipes for the "3D Layer Stack" studio mode: one per menu item, bottom → top, in the
 * order the dish is really assembled. `label` is the index into the item's `ingredients` list,
 * so every callout points at the layer that actually is that ingredient. */
import type { LayerSpec, Recipe } from './foodKit';

const darkPlate = { kind: 'plate', o: { color: '#23272e' } };
const stoneBowl = { kind: 'bowl', o: { color: '#2b2e34' } };

const basil = (n = 7, r = 0.45, o: any = {}): LayerSpec => ({ kind: 'leaves', o: { kind: 'basil', n, r, ...o } });
const parm = (n = 24, r = 0.6): any => ({ kind: 'bits', o: { shape: 'curl', colors: ['#f1e2b3', '#ead69e', '#f6ebc6'], n, r, scale: 1.7, gloss: 0.15 } });
const truffle = (n = 14, r = 0.5): any => ({
  kind: 'bits',
  o: { shape: 'flake', colors: ['#2e2018', '#3b2a1f', '#241811'], n, r, scale: 2.2, flatOn: true, gloss: 0.3 },
});
const seeds = (colors: string[], n: number, r: number, o: any = {}): any => ({ kind: 'bits', o: { shape: 'seed', colors, n, r, flatOn: true, ...o } });
const scallions = (n: number, r: number, o: any = {}): any => ({ kind: 'bits', o: { shape: 'ring', colors: ['#4f9b2f', '#7cbf4a', '#b9dc8e'], n, r, ...o } });
const chili = (n: number, r: number, o: any = {}): any => ({ kind: 'bits', o: { shape: 'flake', colors: ['#b3200f', '#8e170a', '#c9361a'], n, r, scale: 0.6, ...o } });
const mint = (n: number, r: number, o: any = {}): any => ({ kind: 'leaves', o: { kind: 'mint', n, r, ...o } });

const BAO_SPOTS: [number, number, number][] = [
  [0, -0.5, 0.2],
  [0.44, 0.26, 2.3],
  [-0.44, 0.26, 4.4],
];
const BAO_XZ = BAO_SPOTS.map(([x, z]) => [x, z] as [number, number]);

const tagliatelle = { kind: 'strands', o: { flat: 0.28, thick: 0.018, n: 36, r: 0.8, h: 0.3, colors: ['#f3d68f', '#efcd7d', '#f6dea3'], gloss: 0.5 } };

export const RECIPES: Record<string, Recipe> = {
  'wagyu-smash-burger': {
    layers: [
      { kind: 'bunBottom', label: 3 },
      { kind: 'sauce', label: 4, o: { r: 0.86, color: '#ead79a', specks: '#2a2018', speckDensity: 0.14, h: 0.03 } },
      { kind: 'lettuce' },
      { kind: 'tomatoSlices' },
      { kind: 'patty', label: 0, times: '×2' },
      { kind: 'cheese', label: 1, sink: 0.02 },
      { kind: 'patty' },
      { kind: 'cheese', sink: 0.02 },
      {
        kind: 'combo',
        label: 2,
        o: {
          parts: [
            { kind: 'sauce', o: { r: 0.78, color: '#6a2410', h: 0.05, wobble: 0.2 } },
            { kind: 'chunks', o: { n: 26, size: 0.07, colors: ['#5c1d0e', '#7a2c12', '#3e1208', '#a2602a'], r: 0.68, y: 0.03, dome: 0.02, gloss: 1, jitterY: 0.02 } },
          ],
        },
      },
      { kind: 'bunTop' },
    ],
  },

  'pasta-lobster-linguine': {
    layers: [
      { kind: 'plate', o: { color: '#f1eee7' } },
      { kind: 'sauce', label: 2, o: { r: 0.95, color: '#ec8a3c', h: 0.04 } },
      { kind: 'strands', label: 0, o: { r: 0.78, h: 0.32, n: 64, thick: 0.013, colors: ['#f3cf7f', '#f0b25e', '#eca24e'], gloss: 0.7 } },
      { kind: 'lobster', label: 1, o: { n: 6, r: 0.55 } },
      { kind: 'cherryTomatoes', label: 3, o: { n: 6, r: 0.62 } },
      { ...basil(7, 0.45), label: 4 },
    ],
  },

  'pasta-arrabbiata-penne': {
    layers: [
      darkPlate,
      { kind: 'sauce', label: 1, o: { r: 0.95, color: '#b7301c', h: 0.04 } },
      { kind: 'penne', label: 0, o: { n: 60, r: 0.78, dome: 0.26 } },
      { kind: 'swirl', label: 2, o: { r: 0.26, h: 0.2, color: '#fbf8f0' } },
      { ...parm(24, 0.6), label: 3 },
      {
        kind: 'combo',
        label: 4,
        o: { parts: [chili(60, 0.7), { kind: 'drizzle', o: { color: '#b49a2c', strands: 2, thick: 0.01, r: 0.7 } }] },
      },
    ],
  },

  'black-truffle-burrata-pasta': {
    layers: [
      darkPlate,
      { ...tagliatelle, label: 0 },
      { kind: 'cherryTomatoes', label: 4, o: { n: 6, r: 0.7 } },
      { kind: 'burrata', label: 1 },
      { ...parm(22, 0.55), label: 3 },
      { ...truffle(14, 0.5), label: 2 },
      basil(4, 0.4),
    ],
  },

  'italian-truffle-special': {
    layers: [darkPlate, { ...tagliatelle, label: 0 }, { kind: 'burrata', label: 1 }, { ...parm(22, 0.55), label: 3 }, { ...truffle(16, 0.5), label: 2 }, basil(5, 0.4)],
  },

  'wings-korean-gochujang': {
    layers: [
      darkPlate,
      { kind: 'ramekin', label: 4, side: true, at: [0.92, 0.55], o: { color: '#f4f1e6', specks: '#5d8a3a' } },
      { kind: 'wings', label: 0, o: { glaze: 'gochujang', n: 10, r: 0.78 } },
      { kind: 'drizzle', label: 1, o: { color: '#a8220f', strands: 3, thick: 0.014, r: 0.6, dome: 0.06 } },
      { ...seeds(['#f2e3bd', '#1c1816'], 120, 0.65, { dome: 0.06 }), label: 2 },
      { ...scallions(40, 0.6, { dome: 0.06 }), label: 3 },
    ],
  },

  'wings-smoky-bbq': {
    layers: [
      darkPlate,
      { kind: 'ramekin', label: 3, side: true, at: [0.92, 0.55], o: { color: '#eef0e0', specks: '#4c7a2a' } },
      { kind: 'wings', label: 0, o: { glaze: 'bbq', n: 10, r: 0.78 } },
      { kind: 'drizzle', label: 1, o: { color: '#3d1407', strands: 3, thick: 0.014, r: 0.6, dome: 0.06 } },
      { kind: 'citrus', label: 2, o: { kind: 'lemon', style: 'half', charred: true, spots: [[0.55, -0.45], [-0.6, 0.3]] } },
    ],
  },

  'roast-chicken-herb-butter': {
    layers: [
      { kind: 'plate', o: { r: 1.5, color: '#262a30' } },
      { kind: 'sauce', label: 4, o: { r: 1.1, color: '#6a3412', h: 0.03 } },
      { kind: 'potatoes', label: 2, side: true, o: { n: 10, ringR: 1.02 } },
      {
        kind: 'combo',
        label: 3,
        side: true,
        at: [0.76, 0.56],
        o: {
          parts: [
            { kind: 'garlic', o: { spots: [[0.76, 0.56]] } },
            { kind: 'citrus', o: { kind: 'lemon', style: 'half', charred: true, spots: [[-0.82, 0.48], [0.12, -1.0]] } },
          ],
        },
      },
      { kind: 'roastChicken', label: 0, o: { tone: 'herb' } },
      {
        kind: 'combo',
        label: 1,
        sink: 0.12,
        o: { parts: [{ kind: 'butterPats', o: { n: 3, r: 0.3 } }, { kind: 'sprigs', o: { n: 3, r: 0.45 } }] },
      },
    ],
  },

  'roast-chicken-peri-tandoori': {
    layers: [
      { kind: 'plate', o: { r: 1.5, color: '#262a30' } },
      {
        kind: 'combo',
        label: 3,
        side: true,
        o: {
          parts: [
            { kind: 'potatoes', o: { tone: 'spiced', n: 9, ringR: 1.02 } },
            { kind: 'sauce', at: [0.15, 1.05], o: { r: 0.24, color: '#e9eedb', specks: '#3e7a2a', speckDensity: 0.2 } },
          ],
        },
      },
      { kind: 'roastChicken', label: 0, o: { tone: 'peri' } },
      { kind: 'drizzle', label: 1, sink: 0.25, o: { color: '#c2340f', strands: 3, r: 0.7, dome: 0.12, thick: 0.016 } },
      {
        kind: 'combo',
        label: 2,
        o: {
          parts: [
            { kind: 'citrus', o: { kind: 'lemon', style: 'half', charred: true, spots: [[0.5, 0.35], [-0.45, -0.3]] } },
            { kind: 'sprigs', o: { n: 3, r: 0.55 } },
          ],
        },
      },
    ],
  },

  'salad-mediterranean-avocado': {
    layers: [
      stoneBowl,
      { kind: 'greens', label: 4, o: { r: 0.95, dome: 0.18, n: 120 } },
      { kind: 'quinoa', label: 1, o: { r: 0.82, dome: 0.08 } },
      { kind: 'avocadoFan', label: 0, o: { n: 6 } },
      {
        kind: 'combo',
        label: 2,
        o: { parts: [{ kind: 'bits', o: { shape: 'aril', colors: ['#a40f22', '#c4162c', '#8a0b1b'], n: 70, r: 0.75, gloss: 1, glow: '#3a0008' } }, { kind: 'cherryTomatoes', o: { n: 6, r: 0.7 } }] },
      },
      {
        kind: 'combo',
        label: 3,
        o: {
          parts: [
            { kind: 'chunks', o: { colors: ['#f6f3ea', '#efeadc'], size: 0.1, n: 14, r: 0.7, gloss: 0.05, matRough: 0.85, rough: 0.02 } },
            { kind: 'bits', o: { shape: 'olive', colors: ['#3b1f2b', '#4a2533'], n: 9, r: 0.7, gloss: 1 } },
          ],
        },
      },
      {
        kind: 'combo',
        o: { parts: [{ kind: 'bits', o: { shape: 'walnut', colors: ['#9a6634', '#7d4d22'], n: 12, r: 0.7 } }, { kind: 'drizzle', o: { color: '#d8b54a', strands: 2, thick: 0.008, r: 0.75 } }] },
      },
    ],
  },

  'salad-protein-harvest': {
    layers: [
      stoneBowl,
      { kind: 'greens', label: 3, o: { r: 0.95, dome: 0.18, n: 120 } },
      { kind: 'quinoa', label: 1, o: { r: 0.82, dome: 0.08 } },
      { kind: 'avocadoFan', o: { n: 5, angle: 2.4 } },
      { kind: 'chickenSlices', label: 0, o: { herb: true, n: 5 } },
      {
        kind: 'combo',
        label: 2,
        o: {
          parts: [
            { kind: 'bits', o: { shape: 'aril', colors: ['#a40f22', '#c4162c', '#8a0b1b'], n: 60, r: 0.72, gloss: 1, glow: '#3a0008' } },
            { kind: 'bits', o: { shape: 'walnut', colors: ['#9a6634', '#7d4d22'], n: 10, r: 0.7 } },
          ],
        },
      },
      { kind: 'drizzle', o: { color: '#e2b84a', strands: 2, thick: 0.008, r: 0.75 } },
    ],
  },

  'faluda-royal-rose': {
    layers: [
      { kind: 'glass', o: { shape: 'sundae', facets: 12 } },
      { kind: 'liquid', label: 1, fit: true, o: { h: 0.32, color: '#a90f33', color2: '#c51d44' } },
      { kind: 'liquid', label: 2, fit: true, o: { h: 0.24, color: '#d9cbc8', color2: '#e6dcda', seeds: 110 } },
      { kind: 'strands', label: 3, o: { r: 0.46, h: 0.18, n: 40, thick: 0.007, colors: ['#f6e4d6', '#f1d6c6', '#fbeee4'], gloss: 0.5 } },
      { kind: 'liquid', fit: true, sink: 0.08, o: { h: 0.32, color: '#f2d6d2', color2: '#f7e5e1' } },
      { kind: 'scoop', label: 0, sink: 0.12, o: { r: 0.36, color: '#c9cf8d', bits: '#6d8a2d' } },
      {
        kind: 'combo',
        label: 4,
        o: {
          parts: [
            { kind: 'bits', o: { shape: 'sliver', colors: ['#f1e2c3', '#e7cfa4'], n: 30, r: 0.34, dome: 0.04 } },
            { kind: 'bits', o: { shape: 'chip', colors: ['#8fae3d', '#6d8a2d'], n: 40, r: 0.34, scale: 0.6 } },
            { kind: 'bits', o: { shape: 'petal', colors: ['#c42d58', '#a51d44'], n: 14, r: 0.34 } },
          ],
        },
      },
    ],
  },

  'icecream-belgian-gelato': {
    layers: [
      { kind: 'waffleBowl', label: 3 },
      { kind: 'scoop', label: 2, o: { color: '#f6b33c', smooth: true, r: 0.38 } },
      { kind: 'scoop', label: 1, sink: 0.12, o: { color: '#b9c77a', bits: '#7a9a34', r: 0.37 } },
      { kind: 'scoop', label: 0, sink: 0.12, o: { color: '#4a2a1a', bits: '#2a160c', r: 0.37 } },
      { kind: 'drizzle', sink: 0.1, o: { color: '#2a140b', r: 0.4, dome: 0.06, strands: 2, thick: 0.014 } },
      {
        kind: 'combo',
        label: 4,
        o: { parts: [{ kind: 'berries', o: { rasp: 6, r: 0.42 } }, { kind: 'bits', o: { shape: 'chip', colors: ['#c79a5e', '#a87a44'], n: 30, r: 0.42 } }] },
      },
    ],
  },

  'juice-valencia-pomegranate': {
    layers: [
      { kind: 'glass', row: { n: 3, dx: 1.2 }, o: { shape: 'highball' } },
      {
        kind: 'liquid',
        fit: true,
        labels: [0, 1, 2],
        row: { n: 3, dx: 1.2, each: [{ color: '#f39a1c', color2: '#f8b545' }, { color: '#a3122a', color2: '#c42240' }, { color: '#6f9a2c', color2: '#8db544' }] },
        o: { h: 1.25 },
      },
      { kind: 'ice', label: 3, sink: 0.5, row: { n: 3, dx: 1.2 }, o: { n: 4, r: 0.25 } },
      {
        kind: 'combo',
        row: {
          n: 3,
          dx: 1.2,
          each: [
            { parts: [{ kind: 'citrus', o: { kind: 'orange', size: 0.2, spots: [[0.12, 0.05]] } }, mint(5, 0.14)] },
            { parts: [{ kind: 'citrus', o: { kind: 'lime', size: 0.18, spots: [[0.12, 0.05]] } }, { kind: 'bits', o: { shape: 'aril', colors: ['#a40f22', '#c4162c'], n: 18, r: 0.2, gloss: 1 } }] },
            { parts: [{ kind: 'slices', o: { kind: 'cucumber', n: 2, r: 0.18, size: 0.17 } }, mint(4, 0.14)] },
          ],
        },
      },
    ],
  },

  'shake-fudge-caramel': {
    layers: [
      { kind: 'glass', row: { n: 2, dx: 1.3 }, o: { shape: 'shake', flutes: 14 } },
      { kind: 'liquid', fit: true, label: 0, row: { n: 2, dx: 1.3, each: [{ color: '#5a3320', color2: '#6e4129' }, { color: '#f2b5c0', color2: '#f7cdd3' }] }, o: { h: 0.95 } },
      {
        kind: 'sauce',
        labels: [1, 2],
        row: { n: 2, dx: 1.3, each: [{ color: '#c47a1e' }, { color: '#b5162a' }] },
        o: { r: 0.5, h: 0.03, drips: 0.25 },
      },
      { kind: 'swirl', label: 3, row: { n: 2, dx: 1.3 }, o: { r: 0.42, h: 0.45 } },
      {
        kind: 'combo',
        row: {
          n: 2,
          dx: 1.3,
          each: [
            {
              parts: [
                { kind: 'chunks', o: { colors: ['#3a1f13', '#4a2a19'], size: 0.12, n: 5, r: 0.25, y: 0.02, dome: 0.02, gloss: 0.6 } },
                { kind: 'drizzle', o: { color: '#2a140b', r: 0.3, y: 0.05, strands: 2, thick: 0.012 } },
                { kind: 'wafers' },
              ],
            },
            { parts: [{ kind: 'berries', o: { straw: 3, r: 0.22 } }, { kind: 'drizzle', o: { color: '#b5162a', r: 0.3, y: 0.05, strands: 2, thick: 0.012 } }, { kind: 'wafers' }] },
          ],
        },
      },
    ],
  },

  'oatmilk-iced-matcha': {
    layers: [
      { kind: 'glass', row: { n: 2, dx: 1.3 }, o: { shape: 'tumbler' } },
      { kind: 'liquid', fit: true, label: 0, row: { n: 2, dx: 1.3 }, o: { h: 0.5, color: '#f1ece2', color2: '#f7f3ec' } },
      {
        kind: 'liquid',
        fit: true,
        labels: [1, 2],
        row: { n: 2, dx: 1.3, each: [{ color: '#7c9b3c', color2: '#94b04a' }, { color: '#8a5a34', color2: '#a06d40', swirl: '#efe3cf' }] },
        o: { h: 0.45 },
      },
      { kind: 'ice', label: 3, sink: 0.35, row: { n: 2, dx: 1.3 }, o: { n: 4, r: 0.27 } },
      {
        kind: 'bits',
        row: { n: 2, dx: 1.3, each: [{ colors: ['#6d8f32', '#7fa23a'] }, { colors: ['#8a4b22', '#6b3818'] }] },
        o: { shape: 'dust', n: 70, r: 0.36, flatOn: true },
      },
    ],
  },

  'oatmilk-vanilla-cinnamon-coldbrew': {
    layers: [
      { kind: 'glass', o: { shape: 'tumbler' } },
      { kind: 'liquid', fit: true, label: 0, o: { h: 0.42, color: '#f1ece2', color2: '#f7f3ec' } },
      { kind: 'liquid', fit: true, label: 1, o: { h: 0.32, color: '#f3e7c9', color2: '#f8efd8', seeds: 70 } },
      { kind: 'liquid', fit: true, label: 2, o: { h: 0.3, color: '#d9b27e', color2: '#e5c391', swirl: '#a8703b' } },
      { kind: 'ice', sink: 0.3, o: { n: 5, r: 0.28 } },
      {
        kind: 'combo',
        label: 3,
        o: {
          parts: [
            { kind: 'bits', o: { shape: 'dust', colors: ['#8a4b22', '#6b3818'], n: 120, r: 0.38, flatOn: true } },
            { kind: 'straw', o: { len: 0.8, c1: '#7a3d17', c2: '#94511f', x: 0.1 } },
          ],
        },
      },
    ],
  },

  'healthy-bircher-muesli': {
    layers: [
      stoneBowl,
      { kind: 'sauce', label: 1, o: { r: 0.84, color: '#efe6d4', h: 0.04 } },
      { kind: 'oats', label: 0, o: { r: 0.76, dome: 0.2 } },
      { kind: 'appleFan', label: 3, o: { n: 7 } },
      { kind: 'berries', o: { blue: 14, rasp: 6, r: 0.62 } },
      {
        kind: 'combo',
        label: 2,
        o: {
          parts: [
            { kind: 'bits', o: { shape: 'pecan', colors: ['#7c3f19', '#8f4c1f'], n: 8, r: 0.6, gloss: 0.5, flatOn: true } },
            seeds(['#5c7a2e', '#6e8c35'], 30, 0.6, { scale: 1.5 }),
          ],
        },
      },
      { kind: 'drizzle', label: 4, o: { color: '#e0a21f', r: 0.72, strands: 3, thick: 0.013, dome: 0.04 } },
    ],
  },

  'healthy-mango-chia': {
    layers: [
      { kind: 'glass', o: { shape: 'jar' } },
      { kind: 'liquid', fit: true, label: 0, o: { h: 0.45, color: '#5d6066', color2: '#6f7278', seeds: 280 } },
      { kind: 'liquid', fit: true, label: 1, o: { h: 0.3, color: '#f6f1e7', color2: '#fbf8f1' } },
      { kind: 'liquid', fit: true, label: 2, o: { h: 0.3, color: '#f7a41e', color2: '#fbb63c', rough: 0.2 } },
      { kind: 'chunks', o: { colors: ['#f8a11c', '#ffb733'], size: 0.1, n: 14, r: 0.5, gloss: 0.8 } },
      {
        kind: 'combo',
        label: 3,
        o: {
          parts: [
            { kind: 'slices', o: { kind: 'kiwi', n: 3, r: 0.4 } },
            { kind: 'bits', o: { shape: 'curl', colors: ['#f4ede0', '#d8a868'], n: 20, r: 0.45, scale: 1.4 } },
          ],
        },
      },
    ],
  },

  'char-siu-bao-buns': {
    layers: [
      { kind: 'steamer' },
      { kind: 'bao', label: 0, o: { part: 'lower', spots: BAO_SPOTS } },
      { kind: 'mushrooms', label: 1, o: { spots: BAO_XZ, n: 12 } },
      { kind: 'bits', label: 2, o: { shape: 'shred', colors: ['#e8681a', '#f5efe3', '#f08a2a'], n: 60, spots: BAO_XZ, spotR: 0.2 } },
      {
        kind: 'combo',
        label: 4,
        o: { parts: [scallions(30, 0.2, { spots: BAO_XZ, spotR: 0.2 }), chili(40, 0.2, { spots: BAO_XZ, spotR: 0.2, colors: ['#8e170a', '#b3200f', '#5a1206'] })] },
      },
      { kind: 'bao', o: { part: 'upper', spots: BAO_SPOTS } },
      { ...seeds(['#1c1816'], 60, 0.2, { spots: BAO_XZ, spotR: 0.18 }), label: 3 },
    ],
  },

  'thai-green-curry': {
    layers: [
      { kind: 'bowl', o: { r: 1.1, rim: true, color: '#1f2227' } },
      { kind: 'sauce', label: 2, o: { r: 0.95, color: '#8f9f37', h: 0.08, specks: '#d9a02a', speckDensity: 0.1 } },
      {
        kind: 'combo',
        label: 4,
        o: {
          parts: [
            { kind: 'slices', o: { kind: 'courgette', n: 6, r: 0.7 } },
            { kind: 'bits', o: { shape: 'shred', colors: ['#f0e2a8', '#e6d28d'], n: 18, r: 0.7, scale: 1.4 } },
            { kind: 'chunks', o: { colors: ['#efe2c8', '#e3d3b0'], size: 0.12, n: 10, r: 0.65 } },
          ],
        },
      },
      { kind: 'drizzle', label: 0, o: { color: '#fbf7ef', r: 0.75, strands: 3, thick: 0.018, waves: 3 } },
      { kind: 'rice', label: 3, o: { r: 0.5, h: 0.42 } },
      { kind: 'combo', label: 1, o: { parts: [basil(8, 0.45), { kind: 'bits', o: { shape: 'ring', colors: ['#c81e10'], n: 10, r: 0.4 } }] } },
      { kind: 'leaves', label: 5, o: { kind: 'kaffir', n: 4, r: 0.5 } },
    ],
  },

  'sri-lankan-cheese-koththu': {
    layers: [
      darkPlate,
      {
        kind: 'combo',
        label: 1,
        o: {
          parts: [
            { kind: 'sauce', o: { r: 0.95, color: '#8f3d17', h: 0.04 } },
            { kind: 'chunks', o: { colors: ['#9a4419', '#7f3512'], size: 0.12, n: 12, r: 0.75, y: 0.02, dome: 0.02 } },
          ],
        },
      },
      { kind: 'rotiPile', label: 0 },
      { kind: 'sauce', label: 2, sink: 0.12, o: { r: 0.65, color: '#f4ecd2', h: 0.03, drips: 0.35, dome: 0.05 } },
      { kind: 'combo', label: 3, o: { parts: [{ kind: 'leaves', o: { kind: 'curry', n: 14, r: 0.6 } }, { kind: 'leaves', o: { kind: 'pandan', n: 2, r: 0.4 } }] } },
      { kind: 'egg', label: 4 },
    ],
  },

  'malabar-coin-parota': {
    layers: [
      darkPlate,
      { kind: 'ramekin', label: 4, side: true, at: [0.95, 0.55], o: { color: '#eef0df', specks: '#4c7a2a', r: 0.3 } },
      {
        kind: 'combo',
        label: 2,
        o: {
          parts: [
            { kind: 'sauce', o: { r: 0.9, color: '#4a2412', h: 0.05, specks: '#140c08', speckDensity: 0.2 } },
            { kind: 'chunks', o: { colors: ['#5a2a14', '#45200f'], size: 0.11, n: 12, r: 0.72, y: 0.03, dome: 0.02 } },
          ],
        },
      },
      { kind: 'parota', label: 0, times: '×2' },
      { kind: 'parota', o: { r: 0.9 } },
      { kind: 'drizzle', label: 1, o: { color: '#f2c450', r: 0.7, strands: 2, thick: 0.012 } },
      {
        kind: 'combo',
        label: 3,
        o: { parts: [{ kind: 'bits', o: { shape: 'curl', colors: ['#f4ede0', '#e2c48f'], n: 24, r: 0.6, scale: 1.5 } }, { kind: 'leaves', o: { kind: 'curry', n: 8, r: 0.55 } }] },
      },
    ],
  },

  'szechuan-dragon-noodles': {
    layers: [
      { kind: 'bowl', o: { color: '#1d2026', rim: true } },
      { kind: 'sauce', label: 2, o: { r: 0.95, color: '#a3200f', h: 0.05, specks: '#3a0a04', speckDensity: 0.15 } },
      { kind: 'strands', label: 0, o: { r: 0.8, h: 0.3, n: 50, thick: 0.022, colors: ['#c9773a', '#b8622b', '#d68b4a'], gloss: 0.9 } },
      { kind: 'bokChoy', label: 4 },
      { kind: 'prawns', label: 1, o: { n: 6, r: 0.55 } },
      {
        kind: 'combo',
        label: 3,
        o: {
          parts: [
            { kind: 'bits', o: { shape: 'cashew', colors: ['#e4c48c', '#c9964f'], n: 12, r: 0.6, gloss: 0.5 } },
            chili(40, 0.65),
            seeds(['#f2e3bd'], 60, 0.65),
          ],
        },
      },
    ],
  },

  'club-sandwich': {
    layers: [
      { kind: 'toast', label: 0, times: '×3', o: { s: 0.95 } },
      { kind: 'sauce', label: 5, o: { r: 0.85, color: '#f3ead0', h: 0.03 } },
      { kind: 'lettuce', label: 3, o: { r: 1.08 } },
      { kind: 'tomatoSlices', label: 4 },
      { kind: 'toast', o: { s: 0.95 } },
      { kind: 'chickenSlices', label: 1, o: { herb: true, n: 6, len: 1.05, spread: 1.15, lean: 0, angle: 0 } },
      { kind: 'cheese', label: 2, sink: 0.02, o: { color: '#f2c463', size: 0.95 } },
      { kind: 'toast', o: { s: 0.95 } },
    ],
  },

  'loaded-fries': {
    layers: [
      { kind: 'skillet' },
      { kind: 'fries', label: 0, o: { r: 0.9, n: 80, dome: 0.42 } },
      { kind: 'sauce', label: 1, sink: 0.25, o: { r: 0.8, color: '#f2b232', h: 0.04, drips: 0.5, dome: 0.1 } },
      { kind: 'bits', label: 2, o: { shape: 'shred', colors: ['#f29b1a', '#e8870f'], n: 70, r: 0.7, dome: 0.05 } },
      { ...scallions(50, 0.7), label: 3 },
      { kind: 'bits', label: 4, o: { shape: 'speck', colors: ['#1d1611', '#2a221b'], n: 120, r: 0.7 } },
    ],
  },

  'prawn-skewers': {
    layers: [
      { kind: 'plate', o: { color: '#2a2e35' } },
      { kind: 'citrus', label: 4, side: true, o: { kind: 'lemon', style: 'half', charred: true, spots: [[0.8, -0.6], [-0.85, 0.6]] } },
      { kind: 'prawnSkewers', label: 0 },
      {
        kind: 'combo',
        label: 1,
        o: { parts: [{ kind: 'butterPats', o: { n: 2, r: 0.3 } }, { kind: 'drizzle', o: { color: '#f3d36a', r: 0.7, strands: 2, thick: 0.012 } }] },
      },
      { kind: 'bits', label: 3, o: { shape: 'dust', colors: ['#b8331a', '#c9441f'], n: 160, r: 0.75, flatOn: true } },
      { kind: 'leaves', label: 2, o: { kind: 'parsley', n: 14, r: 0.7 } },
    ],
  },

  'blue-lagoon': {
    layers: [
      { kind: 'glass', o: { shape: 'highball', facets: 14 } },
      { kind: 'liquid', fit: true, label: 0, o: { h: 0.62, color: '#0a4fc4', color2: '#1b6fe0', glow: '#06265c' } },
      { kind: 'liquid', fit: true, label: 2, o: { h: 0.45, color: '#5fb6f0', color2: '#a6dbf7', bubbles: 60 } },
      { kind: 'liquid', fit: true, label: 3, o: { h: 0.3, color: '#f2e27a', color2: '#f8eea8', bubbles: 30 } },
      { kind: 'ice', label: 4, sink: 0.4, o: { n: 5, r: 0.26 } },
      {
        kind: 'combo',
        label: 1,
        o: { parts: [{ kind: 'citrus', o: { kind: 'lemon', size: 0.22, spots: [[0.15, 0]] } }, mint(6, 0.15), { kind: 'straw', o: { len: 1.5 } }] },
      },
    ],
  },

  'dessert-molten-lava': {
    layers: [
      darkPlate,
      { kind: 'sauce', o: { r: 0.62, color: '#3a1a0c', h: 0.02, wobble: 0.35 } },
      {
        kind: 'combo',
        labels: [0, 1],
        o: {
          parts: [
            { kind: 'lavaCake', o: { at: [-0.42, 0.05] } },
            { kind: 'kunafa', o: { at: [0.55, -0.1] } },
          ],
          anchorAt: [
            [-0.42, 0.05],
            [0.55, -0.1],
          ],
          anchorR: 0.45,
        },
      },
      { kind: 'scoop', label: 2, o: { r: 0.36, color: '#f3e6c4', bits: '#2a1a10' } },
      { kind: 'berries', label: 3, o: { straw: 4, halves: true, blue: 10, rasp: 6, r: 0.8 } },
    ],
  },

  'belgian-waffles': {
    layers: [
      darkPlate,
      { kind: 'waffle', label: 0 },
      { kind: 'sauce', label: 1, sink: 0.04, o: { r: 0.75, color: '#2c140a', h: 0.04, drips: 0.5, dome: 0.02 } },
      { kind: 'berries', label: 2, o: { straw: 5, halves: true, r: 0.7 } },
      { kind: 'berries', label: 3, o: { blue: 16, r: 0.7 } },
      { kind: 'scoop', label: 4, o: { r: 0.3, color: '#f6e6a8', bits: '#2a1a10' } },
    ],
  },
};

// ---------------------------------------------------------------------------------------------
// Fallback for menu items without a hand-written recipe: a plate with one coloured layer per
// ingredient, coloured from keywords in the ingredient name.
// ---------------------------------------------------------------------------------------------
const KEYWORD_COLORS: [RegExp, string][] = [
  [/chocolate|cocoa|fudge|brownie/i, '#4a2a1a'],
  [/mango|saffron|orange|turmeric/i, '#f39a1c'],
  [/pistachio|matcha|basil|mint|spinach|kale|herb|leaf|greens/i, '#6f9a2c'],
  [/tomato|chili|chilli|paprika|pomegranate|strawberr|raspberr|rose/i, '#c2301c'],
  [/cheese|cheddar|cream|milk|yogurt|ricotta|vanilla|coconut/i, '#f3e7c9'],
  [/rice|noodle|pasta|bread|bun|roti|parota|waffle|oat/i, '#e8c27e'],
  [/chicken|prawn|beef|pork|lobster|meat/i, '#b5642a'],
];

export function recipeFor(item: { id: string; ingredients: string[] }): Recipe {
  const r = RECIPES[item.id];
  if (r) return r;
  const layers: LayerSpec[] = [darkPlate];
  item.ingredients.slice(0, 6).forEach((ing, i) => {
    const hit = KEYWORD_COLORS.find(([re]) => re.test(ing));
    layers.push({ kind: 'sauce', label: i, o: { r: 0.9 - i * 0.08, color: hit ? hit[1] : '#d9b48a', h: 0.08, wobble: 0.15 } });
  });
  return { layers };
}
