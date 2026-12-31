import * as THREE from 'three';
import { mountStage } from './clay/mount-stage.js';
import * as claykit from './clay/claykit.js';
import * as claytext from './clay/claytext.js';
import * as claydoodle from './clay/claydoodle.js';
import * as claystickers from './clay/claystickers.js';
import { alive, ACTS } from './clay/clayalive.js';
import { COLORS, STICKER_NAMES, SET, view, perform, fall, aloft, bob, crayonWidth } from './clay/scenes/doodle.js';
import { mend, colourIn, blob } from './clay/mend.js';
import { SKETCHES } from './clay/sketches.js';
import { thup, plop, squeak } from './clay/sound.js';
import { STARTER_CAT_SKETCH } from './models.js';
import { simplifyPoints } from './play-bridge.js';

const kit = { ...claykit, ...claytext, ...claydoodle, ...claystickers, alive, ACTS };

const { hypot, max, min, round, PI, sin, cos, abs } = Math;

const COLOR_NAMES = Object.keys(COLORS);
const COLOR_LABELS = {
  tomato: 'Tomato',
  mustard: 'Mustard',
  leaf: 'Leaf',
  sky: 'Sky',
  plum: 'Plum',
  pink: 'Pink',
  bone: 'Cream',
  liquorice: 'Liquorice'
};
const COLOR_HEX = Object.fromEntries(
  COLOR_NAMES.map((k) => [k, '#' + COLORS[k].toString(16).padStart(6, '0')])
);

const MOST_CREATURES = 7;
const MOST_OPS = 30;
const BASE_TALL = 3.3;

const STICKER_LABELS = {
  eyes: 'Eyes',
  glasses: 'Glasses',
  nose: 'Nose',
  moustache: 'Moustache',
  smile: 'Mouth',
  ears: 'Ears',
  tophat: 'Top hat',
  bow: 'Bow tie',
  star: 'Star',
  heart: 'Heart',
  shades: 'Sunglasses',
  bunny: 'Bunny ears',
  crown: 'Crown',
  tie: 'Tie',
  flower: 'Flower',
  shoes: 'Shoes',
  party: 'Party hat',
  eye: 'One eye'
};

const STICKER_LIKES = {
  eyes: 'look',
  eye: 'look',
  glasses: 'look',
  shades: 'dance',
  tophat: 'bow',
  crown: 'bow',
  party: 'dance',
  bunny: 'hop',
  shoes: 'hop',
  bow: 'wave',
  tie: 'wave',
  star: 'hop',
  flower: 'dance'
};

const INSTEAD = {
  tomato: 'pink',
  mustard: 'tomato',
  sky: 'mustard',
  pink: 'mustard',
  leaf: 'mustard',
  liquorice: 'bone',
  bone: 'pink',
  plum: 'mustard'
};

const RAINBOW = ['tomato', 'mustard', 'sky', 'leaf', 'pink', 'plum'];
const PIECE_NAMES = STICKER_NAMES.slice(0, STICKER_NAMES.indexOf('A'));
const ABC_NAMES = STICKER_NAMES.slice(STICKER_NAMES.indexOf('A'));

const HINTS = [
  'Draw anything on the paper.',
  'Poke clay to squish, or drag off the edge to pull a limb.',
  'Add legs, press on a sticker, or draw a friend.',
  ''
];

const contrastColor = (name) => (name === 'liquorice' ? 'bone' : 'liquorice');
const tidy = (v) => +Number(v || 0).toFixed(3);
const isLetterName = (name) => Boolean(kit.STICKERS[name]?.letter);
const isLooseName = (name) => isLetterName(name) || ['star', 'heart', 'flower'].includes(name);
const labelOfSticker = (name) => kit.STICKERS[name]?.letter ?? STICKER_LABELS[name] ?? name;
const colorNameOfHex = (hex) => COLOR_NAMES.find((k) => COLORS[k] === hex);

const spanOf = (pts) => {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const [x, y] of pts) {
    if (x < x0) x0 = x;
    if (y < y0) y0 = y;
    if (x > x1) x1 = x;
    if (y > y1) y1 = y;
  }
  return [x0, y0, x1, y1];
};

const sizeOf = (pts) => {
  const [x0, y0, x1, y1] = spanOf(pts);
  return max(x1 - x0, y1 - y0);
};

const toLineDist = ([x, y], line) => {
  let best = Infinity;
  for (let i = 1; i < line.length; i++) {
    const [ax, ay] = line[i - 1];
    const [bx, by] = line[i];
    const ex = bx - ax;
    const ey = by - ay;
    const t = min(1, max(0, ((x - ax) * ex + (y - ay) * ey) / (ex * ex + ey * ey || 1)));
    const d = hypot(x - ax - ex * t, y - ay - ey * t);
    if (d < best) best = d;
  }
  return best;
};

const segCross = (p, q, a, b) => {
  const side = (u, v, w) => (v[0] - u[0]) * (w[1] - u[1]) - (v[1] - u[1]) * (w[0] - u[0]);
  return side(p, q, a) * side(p, q, b) < 0 && side(a, b, p) * side(a, b, q) < 0;
};

const holdsBox = (a, b) => {
  if (!a.closed) return false;
  const [x0, y0, x1, y1] = spanOf(a.points);
  const [u0, v0, u1, v1] = spanOf(b.points);
  return u0 > x0 && u1 < x1 && v0 > y0 && v1 < y1;
};

const isHollow = ({ points: p }) => {
  const [a, b, c, d] = spanOf(p);
  const area = abs(p.reduce((s, [x, y], i) => {
    const [u, v] = p[(i + 1) % p.length];
    return s + x * v - u * y;
  }, 0)) / 2;
  return area < (c - a) * (d - b) * 0.5;
};

const wrapsHead = (t, l) => {
  const [a, b, c, d] = spanOf(t.points);
  const [x0, y0, x1, y1] = spanOf(l.points);
  return d > y1 && min(d, y1) - max(b, y0) > (d - b) * 0.3 && min(c, x1) - max(a, x0) > (x1 - x0) * 0.6;
};

const lineReach = (a, b) =>
  (a.closed && b.closed && a.color !== b.color ? 0.06 : 0.15) +
  [a, b].reduce((s, l) => s + (l.closed ? 0 : max(0, crayonWidth(l.width) - crayonWidth()) / 2), 0);

const linesNear = (a, b) =>
  a.points.some((p) => toLineDist(p, b.points) < lineReach(a, b)) ||
  b.points.some((p) => toLineDist(p, a.points) < lineReach(a, b)) ||
  holdsBox(a, b) ||
  holdsBox(b, a) ||
  a.points.some((q, i) => i && b.points.some((v, k) => k && segCross(a.points[i - 1], q, b.points[k - 1], v)));

const linesApart = (a, b) => {
  const p = spanOf(a.points);
  const q = spanOf(b.points);
  const big = max(sizeOf(a.points), sizeOf(b.points));
  return big > 0.3 && hypot(max(0, p[0] - q[2], q[0] - p[2]), max(0, p[1] - q[3], q[1] - p[3])) > 0.9 * big;
};

const asDrawnOp = (stroke, color, width = 1) => ({
  stroke,
  color,
  ...(width !== 1 && !kit.isClosed(stroke) ? { width } : {})
});

/** Crisp offline inline SVG icons for all 18 clay stickers (zero external sprites). */
function stickerSvg(name, overrideColorHex = null) {
  const def = kit.STICKERS[name];
  if (!def) return '';
  if (def.letter) {
    const fill = overrideColorHex || ('#' + (def.color ?? 0x2e2b30).toString(16).padStart(6, '0'));
    return `<svg viewBox="0 0 36 36" aria-hidden="true"><text x="18" y="25" text-anchor="middle" font-family="Inter, system-ui, sans-serif" font-size="22" font-weight="800" fill="${fill}" stroke="rgba(0,0,0,0.12)" stroke-width="0.6">${def.letter}</text></svg>`;
  }
  const c = overrideColorHex || ('#' + (def.color ?? 0x2e2b30).toString(16).padStart(6, '0'));
  const cream = '#f6efe2';
  const pink = '#f08fa9';
  const red = '#db3f28';
  const yellow = '#f0ae27';
  const dark = '#2e2b30';
  const inner = {
    eyes: `<ellipse cx="12" cy="18" rx="6" ry="7.2" fill="${cream}" stroke="${dark}" stroke-width="1.3"/><circle cx="13.2" cy="18.2" r="2.8" fill="${dark}"/><ellipse cx="24" cy="18" rx="6" ry="7.2" fill="${cream}" stroke="${dark}" stroke-width="1.3"/><circle cx="22.8" cy="18.2" r="2.8" fill="${dark}"/>`,
    eye: `<ellipse cx="18" cy="18" rx="8.5" ry="9.5" fill="${cream}" stroke="${dark}" stroke-width="1.4"/><circle cx="19" cy="18" r="4" fill="${dark}"/><circle cx="17.6" cy="16.2" r="1.3" fill="#fff"/>`,
    glasses: `<circle cx="11" cy="19" r="6" fill="none" stroke="${c}" stroke-width="2.6"/><circle cx="25" cy="19" r="6" fill="none" stroke="${c}" stroke-width="2.6"/><path d="M17 18.2c.8-1.2 1.2-1.2 2 0" fill="none" stroke="${c}" stroke-width="2.4" stroke-linecap="round"/><path d="M5 17.5L3 16M31 17.5l2-1.5" stroke="${c}" stroke-width="2.2" stroke-linecap="round"/>`,
    shades: `<path d="M4.5 14h11v4.5c0 3.2-2.2 5-5.5 5s-5.5-1.8-5.5-5z" fill="${c}" stroke="${dark}" stroke-width="1"/><path d="M20.5 14h11v4.5c0 3.2-2.2 5-5.5 5s-5.5-1.8-5.5-5z" fill="${c}" stroke="${dark}" stroke-width="1"/><path d="M3.5 14.5h29" stroke="${c}" stroke-width="2.2" stroke-linecap="round"/><path d="M7.5 16.5l2.5 2.5M23.5 16.5l2.5 2.5" stroke="${cream}" stroke-width="1.4" stroke-linecap="round" opacity="0.7"/>`,
    nose: `<ellipse cx="18" cy="18" rx="8.8" ry="7.6" fill="${c}"/><ellipse cx="15" cy="15.2" rx="2.6" ry="1.6" fill="#fff" opacity="0.35"/>`,
    moustache: `<path d="M18 17c-2.6-3.2-8.2-3.6-11.2 1.2-1.4 2.2-3.6 1.5-4-.2 1.2 5.4 6.8 6.4 11.4 2.7 1.6-1.3 2.8-1.3 3.8-1.3s2.2 0 3.8 1.3c4.6 3.7 10.2 2.7 11.4-2.7-.4 1.7-2.6 2.4-4 .2-3-4.8-8.6-4.4-11.2-1.2z" fill="${c}"/>`,
    smile: `<path d="M6 14c4 1 20 1 24 0-1.2 9.5-6 13-12 13S7.2 23.5 6 14z" fill="${c}"/><path d="M9.5 15.2h17l-.8 3.2h-15.4z" fill="${cream}"/><ellipse cx="18" cy="23.4" rx="5.5" ry="2.6" fill="${pink}"/>`,
    ears: `<ellipse cx="10.5" cy="18.5" rx="5.8" ry="9" transform="rotate(-14 10.5 18.5)" fill="${c}"/><ellipse cx="10.8" cy="19" rx="2.8" ry="5" transform="rotate(-14 10.8 19)" fill="#000" opacity="0.16"/><ellipse cx="25.5" cy="18.5" rx="5.8" ry="9" transform="rotate(14 25.5 18.5)" fill="${c}"/><ellipse cx="25.2" cy="19" rx="2.8" ry="5" transform="rotate(14 25.2 19)" fill="#000" opacity="0.16"/>`,
    tophat: `<rect x="10" y="7" width="16" height="17" rx="2.4" fill="${c}"/><rect x="10" y="18.5" width="16" height="4" fill="${red}"/><rect x="4.5" y="23" width="27" height="4.8" rx="2.4" fill="${c}"/>`,
    bow: `<path d="M18 18L6 10.5c-1.8 3.5-1.8 11.5 0 15L18 18z" fill="${c}"/><path d="M18 18l12-7.5c1.8 3.5 1.8 11.5 0 15L18 18z" fill="${c}"/><rect x="14.6" y="14.2" width="6.8" height="7.6" rx="2.5" fill="${c}" stroke="${dark}" stroke-width="0.9"/><circle cx="10" cy="16" r="1.4" fill="${cream}"/><circle cx="11.5" cy="21" r="1.2" fill="${cream}"/><circle cx="26" cy="16" r="1.4" fill="${cream}"/><circle cx="24.5" cy="21" r="1.2" fill="${cream}"/>`,
    star: `<polygon points="18,4 22.1,12.5 31.4,13.7 24.6,20.2 26.3,29.5 18,25 9.7,29.5 11.4,20.2 4.6,13.7 13.9,12.5" fill="${c}" stroke="rgba(0,0,0,0.12)" stroke-width="0.8" stroke-linejoin="round"/>`,
    heart: `<path d="M18 30C12 25 5 20.5 5 13.5 5 9.4 8.2 6.5 12 6.5c2.5 0 4.8 1.4 6 3.5 1.2-2.1 3.5-3.5 6-3.5 3.8 0 7 2.9 7 7 0 7-7 11.5-13 16.5z" fill="${c}"/>`,
    bunny: `<ellipse cx="12.5" cy="17.5" rx="5" ry="12.5" transform="rotate(-10 12.5 17.5)" fill="${c}" stroke="rgba(0,0,0,0.12)" stroke-width="0.8"/><ellipse cx="12.5" cy="17.8" rx="2.3" ry="8" transform="rotate(-10 12.5 17.8)" fill="${pink}"/><ellipse cx="23.5" cy="17.5" rx="5" ry="12.5" transform="rotate(10 23.5 17.5)" fill="${c}" stroke="rgba(0,0,0,0.12)" stroke-width="0.8"/><ellipse cx="23.5" cy="17.8" rx="2.3" ry="8" transform="rotate(10 23.5 17.8)" fill="${pink}"/>`,
    crown: `<path d="M6 26L4.5 12l6.8 6L18 9l6.7 9 6.8-6L30 26z" fill="${c}" stroke="rgba(0,0,0,0.12)" stroke-width="0.8" stroke-linejoin="round"/><circle cx="4.5" cy="11" r="2.2" fill="${c}"/><circle cx="18" cy="8.2" r="2.3" fill="${c}"/><circle cx="31.5" cy="11" r="2.2" fill="${c}"/><circle cx="18" cy="22" r="2.2" fill="${red}"/><circle cx="11.5" cy="22.4" r="1.6" fill="${red}"/><circle cx="24.5" cy="22.4" r="1.6" fill="${red}"/>`,
    tie: `<polygon points="14,5 22,5 20.5,11 15.5,11" fill="${c}"/><polygon points="15.5,11 20.5,11 23,25.5 18,31 13,25.5" fill="${c}"/><path d="M15 16l6-1.5M14.5 21l7-1.6M14 25.5l8-1.6" stroke="${cream}" stroke-width="1.6" stroke-linecap="round"/>`,
    flower: `<circle cx="18" cy="9.5" r="5" fill="${c}"/><circle cx="25.5" cy="13.8" r="5" fill="${c}"/><circle cx="25.5" cy="22.2" r="5" fill="${c}"/><circle cx="18" cy="26.5" r="5" fill="${c}"/><circle cx="10.5" cy="22.2" r="5" fill="${c}"/><circle cx="10.5" cy="13.8" r="5" fill="${c}"/><circle cx="18" cy="18" r="4.8" fill="${yellow}"/>`,
    shoes: `<path d="M4 21c0-3.5 3.5-5.5 7-4l3.5 1.5c1.5.7 2.2 2 2.2 3.8V24H4z" fill="${c}"/><rect x="3.5" y="23.2" width="13.8" height="3.2" rx="1.5" fill="${cream}"/><path d="M19.3 21c0-3.5 3.5-5.5 7-4l3.5 1.5c1.5.7 2.2 2 2.2 3.8V24H19.3z" fill="${c}"/><rect x="18.8" y="23.2" width="13.8" height="3.2" rx="1.5" fill="${cream}"/>`,
    party: `<polygon points="18,6 28.5,29 7.5,29" fill="${c}" stroke="rgba(0,0,0,0.1)" stroke-width="0.8" stroke-linejoin="round"/><path d="M12.5 21.5l11-4M10.2 26l16-5.5" stroke="${yellow}" stroke-width="2.2" stroke-linecap="round"/><circle cx="18" cy="6.5" r="3.4" fill="${pink}"/>`
  };
  return `<svg viewBox="0 0 36 36" aria-hidden="true">${inner[name] || ''}</svg>`;
}

const GRIP_ICONS = {
  smaller: ['Smaller', 'M5 12h14'],
  bigger: ['Bigger', 'M5 12h14M12 5v14'],
  turn: ['Turn', 'M19 12a7 7 0 1 1-2.2-5.1M19 3.5v4h-4'],
  off: ['Take it off', 'M6 6l12 12M18 6L6 18']
};

const DUETS = [
  function* copycat(a, b, toB) {
    const act = a.d.pulls.length ? 'wave' : 'hop';
    yield* glance(a, b, toB);
    for (let i = 0; i < 2; i++) {
      a.life.play(act, { mirror: toB < 0 });
      yield* beats(7);
      b.life.play(act, { mirror: toB > 0 });
      yield* beats(9);
    }
  },
  function* push(a, b, toB) {
    a.life.play('shove', { mirror: toB < 0 });
    yield* beats(3);
    b.life.play('topple', { mirror: toB < 0 });
    yield* beats(24);
    b.life.play('huff');
    yield* beats(3);
    a.life.play('giggle');
    yield* beats(8);
  },
  function* sneeze(a, b, toB) {
    a.life.play('sneeze', { mirror: toB < 0 });
    yield* beats(8);
    b.life.play('spring');
    yield* beats(12);
    b.life.play('look', { mirror: toB > 0 });
    yield* beats(10);
  },
  function* together(a, b, toB) {
    yield* glance(a, b, toB);
    a.life.play('dance');
    b.life.play('dance', { mirror: true });
    yield* beats(14);
    a.life.play('hop');
    b.life.play('hop');
    yield* beats(12);
  }
];

function* beats(n) {
  for (let i = 0; i < n; i++) yield;
}

function* glance(a, b, toB) {
  a.life.freeze({ look: [toB, 0.1], bend: 0.05 * toB });
  b.life.freeze({ look: [-toB, 0.1], bend: -0.05 * toB });
  yield* beats(6);
  a.life.hold = null;
  b.life.hold = null;
}

/**
 * Interactive live clay drawing sandbox adapted from fournarin/claymation.
 * Lives cleanly inside #play-shell with zero CDN URLs, zero external sprite sheets,
 * and zero global document listeners leaking outside Play Mode.
 */
export class PlaySandbox {
  constructor({ rootEl, onSendToStudio, onStatus, onCountChange } = {}) {
    this.rootEl = rootEl;
    this.onSendToStudio = typeof onSendToStudio === 'function' ? onSendToStudio : () => {};
    this.onStatus = typeof onStatus === 'function' ? onStatus : () => {};
    this.onCountChange = typeof onCountChange === 'function' ? onCountChange : () => {};

    this._el = {};
    this._stage = null;
    this._live = null;
    this._pen = null;
    this._ro = null;
    this._abort = null;
    this._mounted = false;
    this._disposed = false;
    this._active = false;
    this._held = false;

    this._calm = typeof matchMedia === 'function'
      ? matchMedia('(prefers-reduced-motion: reduce)')
      : { matches: false };

    this._ray = new THREE.Raycaster();
    this._ndc = new THREE.Vector2();
    this._sheetPlane = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0);
    this._tablePlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    this._v3 = new THREE.Vector3();
    this._eyesVec = new THREE.Vector3();

    this._tall = BASE_TALL;
    this._color = 'tomato';
    this._chosen = false;
    this._picked = false;
    this._thick = 1;
    this._begun = false;

    this._beings = [];
    this._moves = [];
    this._sheet = [];
    this._inked = new Set();
    this._rising = [];
    this._history = [];
    this._grains = {};

    this._hand = null;
    this._pointer = null;
    this._seenPointer = 0;
    this._crowded = false;
    this._restingTimer = 0;
    this._fillingTimer = 0;
    this._notingTimer = 0;
    this._pace = 800;
    this._lifted = 0;
    this._began = 0;

    this._quiet = 40;
    this._duetTurn = 0;
    this._floats = 0;
    this._duet = null;
    this._duetPair = [];

    this._nextSketch = Math.floor(Math.random() * SKETCHES.length);
    this._drawingOne = false;

    this._stickerPaint = null;
    this._stickerChosen = null;
    this._stickerIdle = 0;
    this._stickerWord = null;
    this._stickerCarry = null;
    this._stickerSkipClick = false;
    this._stickerAbc = false;
    this._stickerButtons = [];
    this._stickerChipButtons = [];
    this._resumeRaf = 0;
  }

  _queryElements() {
    const r = this.rootEl;
    if (!r) throw new Error('PlaySandbox requires rootEl');
    this._el = {
      table: r.querySelector('#play-table'),
      bench: r.querySelector('#play-bench'),
      setCanvas: r.querySelector('#play-set'),
      ink: r.querySelector('#play-ink'),
      prompt: r.querySelector('#play-prompt'),
      hint: r.querySelector('#play-hint'),
      stickersBtn: r.querySelector('#play-stickers-btn'),
      stickerTray: r.querySelector('#play-sticker-tray'),
      stickerGrip: r.querySelector('#play-sticker-grip'),
      linesBtn: r.querySelector('#play-lines-btn'),
      thickPop: r.querySelector('#play-thick-pop'),
      thick: r.querySelector('#play-thick'),
      lumps: r.querySelector('#play-lumps'),
      undo: r.querySelector('#play-undo'),
      clear: r.querySelector('#play-clear'),
      drawOne: r.querySelector('#play-draw-one'),
      savePic: r.querySelector('#play-save-pic'),
      toStudio: r.querySelector('#play-to-studio')
    };
    if (!this._el.setCanvas || !this._el.ink) {
      throw new Error('PlaySandbox is missing #play-set or #play-ink inside rootEl');
    }
    this._pen = this._el.ink.getContext('2d');
  }

  async mount() {
    if (this._mounted || this._disposed) return;
    this._queryElements();
    this._abort = new AbortController();
    const { signal } = this._abort;

    this._buildLumpsUI();
    this._buildStickerUI();
    this._bindControls(signal);

    const self = this;
    const setScene = {
      meta: { seconds: 0, loop: false, still: 0, ...SET },
      build(ctx) {
        const { scene, camera, aspect } = ctx;
        view(kit, camera, aspect, self._tall);
        const palette = COLOR_NAMES.map((name, i) => {
          const f = kit.handmade((x, y, z) => hypot(x, (y - 0.1) * 1.35, z) - 0.12, {
            seed: i + 2,
            size: 0.16,
            amount: 0.02
          });
          const mesh = new THREE.Mesh(
            kit.sculpt(f, [-0.17, 0, -0.17, 0.17, 0.24, 0.17], { detail: 70 }),
            kit.clay(COLORS[name], {
              hand: 1,
              scale: 7,
              vertexColors: true,
              boil: 0,
              shine: 0.45,
              grip: 0.3,
              offset: i * 3.1
            })
          );
          mesh.rotation.y = i * 2.1;
          mesh.castShadow = true;
          mesh.receiveShadow = true;
          scene.add(mesh);
          return { name, m: mesh };
        });

        self._live = {
          ctx,
          palette,
          update() {
            self._tick();
          },
          resize(a) {
            view(kit, camera, a, self._tall);
            self._sizeInk();
            self._layPalette();
          }
        };
        return self._live;
      }
    };

    this._stage = await mountStage({
      scene: setScene,
      canvas: this._el.setCanvas,
      maxPixels: 3.6e6
    });

    if (this._disposed) {
      this._stage.dispose();
      this._stage = null;
      return;
    }

    this._ro = new ResizeObserver(() => {
      if (!this._active || this._disposed) return;
      this._syncLayout();
    });
    this._ro.observe(this._el.setCanvas);
    if (window.visualViewport) {
      window.visualViewport.addEventListener('resize', () => {
        if (!this._active || this._disposed) return;
        this._syncPlayPopovers();
      }, { signal });
    }

    this._bindCanvasPointerEvents(signal);

    this._setThick(Number(this._el.thick?.value) || 10);
    this._chooseColor(this._color, true);
    this._sizeInk();
    this._layPalette();
    this._updateControlsState();
    this._tellHint();

    // Spawn starter red clay cat (seed: 46, guest: true) with birth animation
    const starter = this._spawnStarterCat();
    if (starter && !this._chosen) {
      this._chooseColor('sky', true);
    }

    this._mounted = true;
    this._active = true;
    this._stage.play();
    this._notifyCount();

    if (this._calm.matches) {
      for (const b of this._beings) b.life.step();
      this._refresh();
    }
  }

  _spawnStarterCat() {
    const w = this._el.setCanvas.clientWidth || 960;
    const h = this._el.setCanvas.clientHeight || 540;
    const wide = w > h;
    const catX = wide ? 1.25 : 0.55;
    const catH = wide ? 1.4 : 1.05;
    const rawPts = STARTER_CAT_SKETCH.map(([px, py]) => [
      catX + ((px - 50) / 100) * catH,
      ((97 - py) / 100) * catH
    ]);
    const stroke = simplifyPoints(rawPts, 0.004);
    const cat = this._birth([{ stroke, color: 'tomato' }], { seed: 46 });
    cat.guest = true;
    cat.name = 'a cat';
    this._updateControlsState();
    return cat;
  }

  _buildLumpsUI() {
    const lumps = this._el.lumps;
    if (!lumps) return;
    lumps.innerHTML = '';
    COLOR_NAMES.forEach((name, i) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'play-lump';
      btn.dataset.color = name;
      btn.setAttribute('role', 'radio');
      btn.setAttribute('aria-label', COLOR_LABELS[name]);
      btn.setAttribute('aria-checked', String(name === this._color));
      btn.title = `${COLOR_LABELS[name]} (${i + 1})`;
      btn.tabIndex = name === this._color ? 0 : -1;
      btn.style.setProperty('--lump-color', COLOR_HEX[name]);
      lumps.append(btn);
    });
  }

  _buildStickerUI() {
    const tray = this._el.stickerTray;
    const grip = this._el.stickerGrip;
    if (tray) {
      tray.innerHTML = '';

      // Top bar inside tray: Stickers/ABC tab switch + colour tint chips
      const head = document.createElement('div');
      head.className = 'play-tray-head';

      const tabs = document.createElement('div');
      tabs.className = 'play-tray-tabs';

      const tabPieces = document.createElement('button');
      tabPieces.type = 'button';
      tabPieces.className = 'play-tray-tab active';
      tabPieces.textContent = 'Shapes';
      tabPieces.setAttribute('aria-pressed', 'true');

      const tabAbc = document.createElement('button');
      tabAbc.type = 'button';
      tabAbc.className = 'play-tray-tab';
      tabAbc.textContent = 'ABC';
      tabAbc.setAttribute('aria-pressed', 'false');

      tabs.append(tabPieces, tabAbc);

      const eraseBtn = document.createElement('button');
      eraseBtn.type = 'button';
      eraseBtn.className = 'play-tray-erase';
      eraseBtn.title = 'Take off the last letter';
      eraseBtn.setAttribute('aria-label', 'Take off the last letter');
      eraseBtn.innerHTML = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 4H8l-7 8 7 8h13a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2z"/><line x1="18" y1="9" x2="12" y2="15"/><line x1="12" y1="9" x2="18" y2="15"/></svg>';
      eraseBtn.hidden = true;
      eraseBtn.onclick = () => this._eraseLastLetter();

      head.append(tabs, eraseBtn);

      const colorsRow = document.createElement('div');
      colorsRow.className = 'play-tray-colors';
      colorsRow.setAttribute('role', 'group');
      colorsRow.setAttribute('aria-label', 'Sticker colour');

      this._stickerChipButtons = [];
      const ownChip = document.createElement('button');
      ownChip.type = 'button';
      ownChip.className = 'play-tray-chip play-tray-chip-own active';
      ownChip.dataset.tint = '';
      ownChip.textContent = 'Own';
      ownChip.title = 'Sticker’s own colour';
      ownChip.setAttribute('aria-pressed', 'true');
      ownChip.onclick = () => this._setStickerPaint(null);
      colorsRow.append(ownChip);
      this._stickerChipButtons.push(ownChip);

      for (const cname of COLOR_NAMES) {
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = 'play-tray-chip';
        chip.dataset.tint = cname;
        chip.title = COLOR_LABELS[cname];
        chip.setAttribute('aria-label', COLOR_LABELS[cname]);
        chip.setAttribute('aria-pressed', 'false');
        chip.style.background = COLOR_HEX[cname];
        chip.onclick = () => this._setStickerPaint(this._stickerPaint === cname ? null : cname);
        colorsRow.append(chip);
        this._stickerChipButtons.push(chip);
      }

      const gridPieces = document.createElement('div');
      gridPieces.className = 'play-tray-grid';

      const gridAbc = document.createElement('div');
      gridAbc.className = 'play-tray-grid play-tray-grid-abc';
      gridAbc.hidden = true;

      this._stickerButtons = [];

      const addItem = (grid, name, isAbc) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = isAbc ? 'play-sticker-item play-sticker-abc' : 'play-sticker-item';
        btn.dataset.name = name;
        const lbl = labelOfSticker(name);
        btn.title = lbl;
        btn.setAttribute('aria-label', lbl);
        if (!isAbc) btn.setAttribute('aria-pressed', 'false');
        btn.innerHTML = stickerSvg(name, null);
        grid.append(btn);
        this._stickerButtons.push(btn);
      };

      for (const name of PIECE_NAMES) addItem(gridPieces, name, false);
      for (const name of ABC_NAMES) addItem(gridAbc, name, true);

      const switchTab = (abc) => {
        this._stickerAbc = abc;
        gridPieces.hidden = abc;
        gridAbc.hidden = !abc;
        eraseBtn.hidden = !abc;
        tabPieces.classList.toggle('active', !abc);
        tabPieces.setAttribute('aria-pressed', String(!abc));
        tabAbc.classList.toggle('active', abc);
        tabAbc.setAttribute('aria-pressed', String(abc));
        tray.scrollTop = 0;
      };
      tabPieces.onclick = () => switchTab(false);
      tabAbc.onclick = () => switchTab(true);

      tray.append(head, colorsRow, gridPieces, gridAbc);
    }

    if (grip) {
      grip.innerHTML = '';
      for (const [what, [label, path]] of Object.entries(GRIP_ICONS)) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'play-grip-btn';
        btn.dataset.what = what;
        btn.title = label;
        btn.setAttribute('aria-label', label);
        btn.innerHTML = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${path}"/></svg>`;
        btn.onclick = () => this._handleGripAction(what);
        grip.append(btn);
      }
    }
  }

  _setStickerPaint(colorName) {
    this._stickerPaint = colorName || null;
    const hex = this._stickerPaint ? COLOR_HEX[this._stickerPaint] : null;
    for (const chip of this._stickerChipButtons) {
      const on = (chip.dataset.tint || null) === this._stickerPaint;
      chip.classList.toggle('active', on);
      chip.setAttribute('aria-pressed', String(on));
    }
    for (const btn of this._stickerButtons) {
      btn.innerHTML = stickerSvg(btn.dataset.name, hex);
    }
    if (this._stickerChosen && !this._stickerChosen.b.gone) {
      const { b, s } = this._stickerChosen;
      this._changeSticker(b, s, { color: this._stickerPaint ?? undefined });
      this._stickerIdle = performance.now();
    }
  }

  _bindControls(signal) {
    const el = this._el;

    if (el.lumps) {
      el.lumps.addEventListener('click', (e) => {
        const btn = e.target.closest('button[data-color]');
        if (!btn) return;
        this._begin();
        this._chooseColor(btn.dataset.color, false);
      }, { signal });

      el.lumps.addEventListener('keydown', (e) => {
        const d = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
        if (!d) return;
        e.preventDefault();
        const all = [...el.lumps.children];
        const idx = all.findIndex((q) => q.dataset.color === this._color);
        const target = all[(idx + d + all.length) % all.length];
        if (target) {
          target.focus();
          this._begin();
          this._chooseColor(target.dataset.color, false);
        }
      }, { signal });
    }

    if (el.stickersBtn && el.stickerTray) {
      el.stickersBtn.addEventListener('click', () => {
        const open = el.stickerTray.hidden;
        if (open && el.thickPop && !el.thickPop.hidden) {
          el.thickPop.hidden = true;
          el.linesBtn?.setAttribute('aria-expanded', 'false');
        }
        this._stickerWord = null;
        el.stickerTray.hidden = !open;
        el.stickersBtn.setAttribute('aria-expanded', String(open));
        el.stickersBtn.classList.toggle('active', open);
        this._syncPlayPopovers();
        this._begin();
        this._letStickerGrip();
        if (open) this._syncStickerTrayState();
        if (open && !this._beings.some((b) => b.d.stuck.length)) {
          this._note('Tap or drag a sticker onto your clay!');
        }
      }, { signal });

      el.stickerTray.addEventListener('pointerdown', (e) => {
        const btn = e.target.closest('button[data-name]');
        this._stickerSkipClick = false;
        if (!btn || e.button || this._stickerCarry) return;
        this._stickerCarry = {
          id: e.pointerId,
          name: btn.dataset.name,
          x: e.clientX,
          y: e.clientY,
          up: e.pointerType === 'touch' ? 42 : 0,
          el: null,
          who: null,
          at: null,
          px: 44
        };
      }, { signal });

      el.stickerTray.addEventListener('click', (e) => {
        const btn = e.target.closest('button[data-name]');
        if (btn && !this._stickerSkipClick) {
          this.applySticker(btn.dataset.name);
        }
      }, { signal });

      el.stickerTray.addEventListener('dragstart', (e) => e.preventDefault(), { signal });
    }

    if (el.linesBtn && el.thickPop) {
      el.linesBtn.addEventListener('click', () => {
        const open = el.thickPop.hidden;
        if (open && el.stickerTray && !el.stickerTray.hidden) {
          el.stickerTray.hidden = true;
          el.stickersBtn?.setAttribute('aria-expanded', 'false');
          el.stickersBtn?.classList.remove('active');
        }
        el.thickPop.hidden = !open;
        el.linesBtn.setAttribute('aria-expanded', String(open));
        el.linesBtn.classList.toggle('active', open);
        this._syncPlayPopovers();
        this._begin();
      }, { signal });
    }

    if (el.thick) {
      el.thick.addEventListener('input', () => {
        this._begin();
        this._setThick(Number(el.thick.value));
      }, { signal });
    }

    el.undo?.addEventListener('click', () => this.undo(), { signal });
    el.clear?.addEventListener('click', () => this.clear(), { signal });
    el.drawOne?.addEventListener('click', () => this.drawOneForMe(), { signal });
    el.savePic?.addEventListener('click', () => this.savePicture(), { signal });
    el.toStudio?.addEventListener('click', () => {
      this.finishPending();
      this.onSendToStudio(this.getCreatures());
    }, { signal });
  }

  _bindCanvasPointerEvents(signal) {
    const canvas = this._el.setCanvas;

    const onDown = (e) => {
      if (!this._active || e.button || this._hand) return;
      canvas.setPointerCapture?.(e.pointerId);
      this._pointer = e;
      this._seenPointer = performance.now();
      this._begin();
      this._hush();
      this._lieDown();

      const sheetPt = this._onSheet(e);
      const held = this._sheet.length ? null : this._waiting(sheetPt);
      const hit = this._sheet.length || held ? null : this._touched(e);

      this._busyDrawing();
      if (hit) hit.b.guest = false;
      this._letStickerGrip();

      if (hit?.stuck) {
        this._hand = this._grabSticker(e, hit);
        return;
      }

      const eye = hit && !hit.piece && hit.b.ops.length < MOST_OPS ? hit.b : null;
      if (hit && !eye && hit.b.ops.length < MOST_OPS) {
        this._poke(e, hit);
        return;
      }

      for (const b of this._beings) {
        if (!this._isMoving(b)) b.life.freeze({ sway: 0, squash: 1 });
      }
      this._began = performance.now();
      if (this._sheet.length) {
        this._pace = min(1900, max(this._pace, (this._began - this._lifted) * 1.8));
      }
      this._hand = {
        kind: 'draw',
        id: e.pointerId,
        points: [sheetPt],
        color: !this._chosen ? (held?.fresh ?? this._sheet)[0]?.color ?? this._color : this._color,
        on: eye,
        eye,
        held,
        loose: 0,
        width: this._thick
      };
      this._inked.add(this._hand);
      this._paint();
    };

    const onMove = (e) => {
      if (!this._active) return;
      this._pointer = e;
      this._seenPointer = performance.now();

      if (!this._hand || e.pointerId !== this._hand.id) {
        if (e.pointerType === 'mouse') {
          canvas.classList.toggle('over', Boolean(this._touched(e)));
        }
        return;
      }
      if (e.pointerType === 'mouse' && !e.buttons) {
        if (++this._hand.loose > 2) onUp(e);
        return;
      }
      this._hand.loose = 0;
      const list = e.getCoalescedEvents?.() ?? [];
      const moves = list.length ? list : [e];
      if (this._hand.kind === 'press') {
        this._pressMove(moves);
        return;
      }
      if (this._hand.kind === 'pull') {
        this._pullMove(moves);
        return;
      }
      if (this._hand.kind === 'sticker') {
        this._movePlacedSticker(this._hand, e);
        return;
      }
      for (const m of moves) {
        const p = this._onSheet(m);
        const last = this._hand.points.at(-1);
        if (hypot(p[0] - last[0], p[1] - last[1]) > 0.012) {
          this._hand.points.push([p[0], max(-0.35, p[1])]);
        }
      }
      this._paint();
    };

    const onUp = (e) => {
      if (!this._hand || e.pointerId !== this._hand.id) return;
      const h = this._hand;
      this._hand = null;
      this._letGoPause();
      this._lifted = performance.now();
      const freeAll = () => {
        for (const b of this._beings) {
          if (!this._isMoving(b)) b.life.hold = null;
        }
      };

      if (h.kind === 'draw') {
        this._inked.delete(h);
        const len = h.points.reduce(
          (s, p, i) => s + (i ? hypot(p[0] - h.points[i - 1][0], p[1] - h.points[i - 1][1]) : 0),
          0
        );
        freeAll();
        if (h.eye && len <= 0.16) {
          h.eye.life.play('huff');
          squeak();
          this._paint();
          return;
        }
        if (sizeOf(h.points) > 0.04) {
          this._drawn(h.points, h.color, h.on, h.held, h.width);
          return;
        }
        // Single tap on empty paper -> clay pea with eyes
        if (h.held?.fresh) this._backToPaper(h.held, { points: h.points });
        const [x, y] = h.points[0];
        const r = this._sheet.length ? 0.05 * h.width : 0.17 * Math.sqrt(h.width);
        const up = this._sheet.length ? y : max(y, r);
        if (!this._ownerOf(h.points)) {
          this._drawn(
            Array.from({ length: 18 }, (_, i) => [x + cos(i * 0.37) * r, up + sin(i * 0.37) * r]),
            h.color,
            null,
            null,
            h.width
          );
          return;
        }
        this._paint();
        if (this._sheet.length) this._startGraceTimer();
        return;
      }

      const { b } = h;
      b.life.hold = null;
      if (h.kind === 'sticker') {
        this._dropPlacedSticker(h);
        return;
      }
      if (h.kind === 'press') {
        const now = performance.now();
        const { most, ...mark } = h.mark;
        b.poked = now - (b.last ?? 0) < 2600 ? (b.poked || 0) + 1 : 1;
        b.last = now;
        mark.depth = tidy(min(h.mark.depth * 0.4, mark.r * 0.14));
        this._recordOp(b, { mark });
        this._moves.push(this._easeDent(b, h.mark, mark.depth));
        if (h.age > 9) b.life.play('spring');
        else if (b.poked >= 4) {
          b.poked = 0;
          b.life.play('topple', { mirror: h.mark.path[0].p[0] > 0 });
        } else {
          b.life.play(h.mark.path.length > 8 || b.poked === 3 ? 'huff' : 'giggle');
        }
      } else {
        const path = this._levelLimb(simplifyPoints(h.path, 0.012), b.d, h.foot);
        const foot = b.d.foot;
        if (path.length > 1) {
          b.d.pull(path, true);
          this._recordOp(b, { limb: path });
        }
        b.script = this._settle(b, null, b.d.foot - foot);
        plop();
      }
      if (this._calm.matches) this._refresh();
    };

    canvas.addEventListener('pointerdown', onDown, { signal });
    canvas.addEventListener('pointermove', onMove, { signal });
    canvas.addEventListener('pointerup', onUp, { signal });
    canvas.addEventListener('pointercancel', onUp, { signal });
    canvas.addEventListener('lostpointercapture', onUp, { signal });

    // Route sticker tray drag moves/drops through rootEl (scoped strictly to Play shell, NOT document!)
    const onTrayMove = (e) => {
      if (!this._active || !this._stickerCarry || e.pointerId !== this._stickerCarry.id) return;
      this._pointer = e;
      this._seenPointer = performance.now();
      this._moveTrayCarry(e);
    };
    const onTrayUp = (e) => {
      if (!this._stickerCarry || e.pointerId !== this._stickerCarry.id) return;
      this._finishTrayCarry(e);
    };
    this.rootEl.addEventListener('pointermove', onTrayMove, { signal, passive: false });
    this.rootEl.addEventListener('pointerup', onTrayUp, { signal });
    this.rootEl.addEventListener('pointercancel', onTrayUp, { signal });
  }

  // ---- Coordinate helpers
  _aim(e) {
    const r = this._el.setCanvas.getBoundingClientRect();
    const w = max(1, r.width);
    const h = max(1, r.height);
    this._ndc.set(((e.clientX - r.left) / w) * 2 - 1, 1 - ((e.clientY - r.top) / h) * 2);
    this._ray.setFromCamera(this._ndc, this._stage.camera);
  }

  _onSheet(e) {
    this._aim(e);
    const p = this._ray.ray.intersectPlane(this._sheetPlane, this._v3);
    return p ? [p.x, p.y] : [0, 0];
  }

  _toScreen(x, y) {
    const w = this._el.setCanvas.clientWidth || 1;
    const h = this._el.setCanvas.clientHeight || 1;
    this._v3.set(x, y, 0).project(this._stage.camera);
    return [((this._v3.x + 1) / 2) * w, ((1 - this._v3.y) / 2) * h];
  }

  _unitPx() {
    const a = this._toScreen(0, 0);
    const b = this._toScreen(0, 1);
    return max(10, a[1] - b[1]);
  }

  _local(b, [x, y]) {
    return [x - b.d.origin[0] - b.life.at[0], y - b.life.at[1] + b.d.foot];
  }

  _halfWidth() {
    const box = this._el.setCanvas.getBoundingClientRect();
    if (!box.width || !box.height) return 2.2;
    return max(0.5, -this._onSheet({ clientX: box.left, clientY: box.top + box.height / 2 })[0]);
  }

  _layPalette() {
    if (!this._live || !this._stage || !this._el.lumps) return;
    const r = this._el.setCanvas.getBoundingClientRect();
    if (r.width < 10 || r.height < 10) return;

    this._live.palette.forEach(({ name, m }, i) => {
      const b = this._el.lumps.children[i];
      if (!b) return;
      const q = b.getBoundingClientRect();
      if (!q.width || !q.height) return;
      const on = name === this._color;
      this._aim({ clientX: q.left + q.width / 2, clientY: q.top + q.height * 0.72 });
      const p = this._ray.ray.intersectPlane(this._tablePlane, this._v3);
      if (!p) return;
      const dist = p.distanceTo(this._stage.camera.position);
      const frustumH = 2 * Math.tan((this._stage.camera.fov * PI) / 360) * dist;
      const k = ((q.width / r.height) * 1.02 * frustumH) / 0.3;
      m.position.copy(p);
      m.position.y -= k * 0.05;
      m.scale.set(k * (on ? 1.18 : 1), k * (on ? 0.58 : 1), k * (on ? 1.18 : 1));
    });
  }

  _sizeInk() {
    const canvas = this._el.setCanvas;
    const ink = this._el.ink;
    if (!canvas || !ink || !this._pen) return;
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    if (!w || !h) return;
    const dpr = min(window.devicePixelRatio || 1, 2);
    ink.width = round(w * dpr);
    ink.height = round(h * dpr);
    this._pen.setTransform(dpr, 0, 0, dpr, 0, 0);
    this._grains = {};
    this._paint();
  }

  _syncPlayPopovers() {
    const el = this._el;
    if (!el) return;
    const trayOpen = Boolean(el.stickerTray && !el.stickerTray.hidden);
    el.table?.classList.toggle('play-tray-open', trayOpen);
    if (!el.table) return;
    const tableRect = el.table.getBoundingClientRect();
    if (trayOpen && el.stickerTray) {
      const trayRect = el.stickerTray.getBoundingClientRect();
      const benchTop = el.bench ? el.bench.getBoundingClientRect().top : tableRect.bottom;
      const availH = Math.max(160, Math.min(440, Math.floor(benchTop - trayRect.top - 10)));
      const availW = Math.max(200, Math.floor(tableRect.right - trayRect.left - 12));
      el.stickerTray.style.maxHeight = `${availH}px`;
      el.stickerTray.style.maxWidth = `${availW}px`;
    } else if (el.stickerTray) {
      el.stickerTray.style.maxHeight = '';
      el.stickerTray.style.maxWidth = '';
    }
    if (el.thickPop && !el.thickPop.hidden) {
      const popRect = el.thickPop.getBoundingClientRect();
      const availW = Math.max(160, Math.floor(tableRect.right - popRect.left - 12));
      el.thickPop.style.maxWidth = `${availW}px`;
    } else if (el.thickPop) {
      el.thickPop.style.maxWidth = '';
    }
  }

  _syncLayout() {
    if (!this._stage) return;
    const w = this._el.setCanvas.clientWidth;
    const h = this._el.setCanvas.clientHeight;
    if (w < 4 || h < 4) return;
    this._sizeInk();
    this._stage.resize(w, h);
    this._layPalette();
    this._syncPlayPopovers();
    this._refresh();
  }

  _refresh() {
    if (!this._stage) return;
    this._stage.renderer.shadowMap.needsUpdate = true;
    this._stage.redraw();
  }

  // ---- Wax-grain crayon ink
  _grain(name) {
    const key = COLORS[name] !== undefined ? name : 'tomato';
    if (this._grains[key]) return this._grains[key];
    const c = document.createElement('canvas');
    c.width = 160;
    c.height = 160;
    const g = c.getContext('2d');
    const im = g.createImageData(160, 160);
    const n = COLORS[key];
    for (let i = 0; i < im.data.length; i += 4) {
      im.data[i] = n >> 16;
      im.data[i + 1] = (n >> 8) & 255;
      im.data[i + 2] = n & 255;
      im.data[i + 3] = Math.random() < 0.16 ? 90 : 215 + Math.random() * 40;
    }
    g.putImageData(im, 0, 0);
    return (this._grains[key] = this._pen.createPattern(c, 'repeat'));
  }

  _paint() {
    if (!this._pen || !this._el.setCanvas) return;
    const w = this._el.setCanvas.clientWidth;
    const h = this._el.setCanvas.clientHeight;
    if (!w || !h) return;
    this._pen.clearRect(0, 0, w, h);
    for (const l of this._inked) this._crayonLine(l);
  }

  _crayonLine({ points, color, upTo = points.length, fill = 0, width = 1 }) {
    if (!points || points.length < 2) return;
    const pen = this._pen;
    pen.strokeStyle = this._grain(color);
    pen.fillStyle = this._grain(color);
    pen.lineWidth = this._unitPx() * crayonWidth(width);
    pen.lineCap = 'round';
    pen.lineJoin = 'round';
    pen.beginPath();
    const slice = points.slice(0, upTo);
    slice.forEach(([x, y], i, arr) => {
      const [sx, sy] = this._toScreen(x, y);
      if (!i) {
        pen.moveTo(sx, sy);
        return;
      }
      const [nx, ny] = i < arr.length - 1 ? this._toScreen(arr[i + 1][0], arr[i + 1][1]) : [sx, sy];
      pen.quadraticCurveTo(sx, sy, (sx + nx) / 2, (sy + ny) / 2);
    });
    if (fill) {
      pen.globalAlpha = fill;
      pen.fill();
      pen.globalAlpha = 1;
    }
    pen.stroke();
  }

  _dryInk() {
    const before = this._inked.size;
    for (const l of this._inked) {
      if (l.of && (l.of.gone || !l.of.script)) this._inked.delete(l);
    }
    if (this._inked.size < before) this._paint();
  }

  _wipe(lines = []) {
    for (const l of lines) this._inked.delete(l);
    this._paint();
  }

  // ---- Main animation tick (runs on twos via mountStage Clock)
  _tick() {
    this._sculptOn(40);
    this._followStickerGrip();
    if (this._crowded && !this._moves.length && (this._rested() || this._calm.matches)) {
      this._seeAll();
    }
    this._workHand();
    for (const b of this._beings) {
      if (b.up && !b.script && !this._calm.matches) {
        b.life.at[1] = bob(b.up, this._floats++ / max(1, this._beings.length));
      }
    }
    this._dryInk();
    this._updateEyeGaze();
    this._updateCompany();

    for (const m of [...this._moves]) {
      if (m.next().done) {
        const idx = this._moves.indexOf(m);
        if (idx >= 0) this._moves.splice(idx, 1);
      }
    }
    for (const b of [...this._beings]) {
      if (b === this._hand?.held) continue;
      if (b.script && b.script.next().done) b.script = null;
      if (!b.gone) b.life.step();
    }
    this._layPalette();

    if (this._hand?.kind === 'draw' && !this._moves.length && !this._beings.some((b) => this._isMoving(b))) {
      this._held = true;
      this._stage?.pause();
    }
  }

  _letGoPause() {
    if (this._held) {
      this._held = false;
      if (this._active && !this._disposed) this._stage?.play();
    }
  }

  _isMoving(b) {
    return Boolean(b.script && !b.hangs);
  }

  _rested() {
    return !this._hand && !this._sheet.length && performance.now() - this._lifted > (this._pace > 1200 ? 7000 : 4200);
  }

  // ---- Creatures & raising
  *_until(b) {
    while (b.life.busy) yield;
  }

  *_arrive(b, from, lines) {
    b.d.group.visible = true;
    b.life.at[1] = from;
    b.life.play('born');
    yield;
    this._wipe(lines);
    yield* this._until(b);
    yield* this._land(b, from);
  }

  *_land(b, from) {
    b.hangs = true;
    while (!this._rested()) yield;
    b.hangs = false;
    this._makeRoom(b, this._extent(b));
    if (b.up) {
      b.life.play('look');
      yield* this._until(b);
      b.landed = performance.now();
      return;
    }
    if (from > 0.02) {
      b.life.freeze({ squash: 1.08, sway: 0.6, look: [0, -0.6], mouth: 'oh' });
      for (const y of fall(from)) {
        b.life.at[1] = y;
        yield;
      }
      b.life.hold = null;
    }
    thup(0.8);
    b.life.play('drop');
    yield* this._until(b);
    b.landed = performance.now();
    if (this._beings.length > 1) {
      b.life.play('look', { mirror: b.d.origin[0] > 0 });
    } else {
      b.life.play('wave');
    }
  }

  *_settle(b, piece, from, lines = []) {
    for (const k of [0.15, 0.7, 1.35, 0.92, 1]) {
      if (piece) piece.pop = k;
      b.life.at[1] = b.up + from * max(0, 1 - k);
      yield;
      if (k === 0.15 && lines.length) this._wipe(lines);
    }
    b.life.at[1] = b.up;
    b.life.hold = null;
    b.life.play('giggle');
    yield* this._until(b);
  }

  *_goHome(b) {
    if (b.gone) return;
    const idx = this._beings.indexOf(b);
    if (idx >= 0) this._beings.splice(idx, 1);
    b.gone = true;
    b.script = null;
    const way = b.d.origin[0] < 0 ? -1 : 1;
    const end = this._halfWidth() + b.d.width;
    for (let i = 1; abs(b.d.origin[0]) < end && i < 60; i++) {
      b.d.origin[0] += way * 0.24;
      b.life.freeze({ look: [way, 0], bend: way * 0.12 });
      b.life.at[1] = 0.14 * abs(sin(i * 0.9));
      b.life.step();
      yield;
    }
    b.d.dispose();
    this._notifyCount();
  }

  _birth(ops, { seed = 1 + Math.floor(Math.random() * 250), quick = false, lines, made, name } = {}) {
    if (this._beings.length >= MOST_CREATURES) {
      const victim = this._beings.find((q) => q.guest) ?? this._beings[0];
      if (victim) this._moves.push(this._goHome(victim));
    }
    const d = made ?? kit.doodle([], { seed, gpu: true });
    const b = {
      d,
      seed,
      name: name || '',
      guest: false,
      ops: [],
      life: kit.alive(d, { seed, calm: this._calm.matches })
    };
    for (const o of ops) {
      if (!made) {
        const s = perform(d, o);
        if (o.sticker && s) s.op = o;
      }
      b.ops.push(o);
    }
    const low = max(0, min(...ops[0].stroke.map((p) => p[1])) + d.foot);
    b.low = low;
    b.up = aloft(ops, d);
    this._stage.scene.add(d.group);
    this._beings.push(b);
    if (quick || this._calm.matches) {
      b.life.at[1] = b.up;
      if (lines) this._wipe(lines);
      d.pose();
    } else {
      for (const l of lines ?? []) l.of = b;
      d.group.visible = false;
      b.life.at[1] = low;
      b.script = this._arrive(b, low, lines);
    }
    this._notifyCount();
    return b;
  }

  _leave(b) {
    if (!b) return;
    b.gone = true;
    this._dryInk();
    b.d.dispose();
    const idx = this._beings.indexOf(b);
    if (idx >= 0) this._beings.splice(idx, 1);
    this._notifyCount();
  }

  _extent(b) {
    return [b.d.origin[0] + b.d.left, b.d.origin[0] + b.d.right];
  }

  *_shuffle(b, dx) {
    const from = b.d.origin[0];
    const stroke = b.ops[0].stroke;
    b.ops[0] = { ...b.ops[0], stroke: stroke.map(([x, y]) => [x + dx, y]) };
    const n = this._calm.matches ? 1 : min(8, 3 + round(abs(dx) * 4));
    for (let i = 1; i <= n; i++) {
      b.d.origin[0] = from + (dx * i) / n;
      b.life.at[1] = b.up + (i < n && !b.up ? 0.12 * abs(sin((i / n) * PI * 2)) : 0);
      yield;
    }
  }

  _makeRoom(who, [x0, x1]) {
    if (who.up) {
      this._crowded = true;
      return;
    }
    const gap = 0.12;
    const mid = (x0 + x1) / 2;
    const rest = this._beings.filter((b) => b !== who && !b.up).map((b) => ({ b, e: this._extent(b) }));
    let lo = x0;
    let hi = x1;
    const left = rest.filter(({ e }) => (e[0] + e[1]) / 2 <= mid).sort((p, q) => q.e[1] - p.e[1]);
    const right = rest.filter(({ e }) => (e[0] + e[1]) / 2 > mid).sort((p, q) => p.e[0] - q.e[0]);
    for (const { b, e } of left) {
      const dx = min(0, lo - gap - e[1]);
      if (dx) this._moves.push(this._shuffle(b, dx));
      lo = e[0] + dx;
    }
    for (const { b, e } of right) {
      const dx = max(0, hi + gap - e[0]);
      if (dx) this._moves.push(this._shuffle(b, dx));
      hi = e[1] + dx;
    }
    this._crowded = true;
  }

  *_dolly(to) {
    const from = this._tall;
    const n = this._calm.matches ? 1 : 6;
    for (let i = 1; i <= n; i++) {
      while (!this._rested() && !this._calm.matches) yield;
      this._tall = from + (to - from) * (1 - (1 - i / n) ** 2);
      const w = this._el.setCanvas.clientWidth || 1;
      const h = this._el.setCanvas.clientHeight || 1;
      view(kit, this._stage.camera, w / h, this._tall);
      yield;
    }
  }

  _headroom() {
    return max(0, ...this._beings.map((b) => (b.up ? (b.up + b.d.height) / 0.92 : b.d.height / 0.68)));
  }

  _stepBack(need) {
    const half = this._halfWidth();
    const to = min(9, max(BASE_TALL, this._headroom(), (this._tall * need) / max(0.4, half)));
    if (abs(to - this._tall) > 0.12) this._moves.push(this._dolly(to));
  }

  _seeAll() {
    this._crowded = false;
    if (this._beings.length) {
      this._stepBack(max(...this._beings.map((b) => max(...this._extent(b).map(abs)))) + 0.15);
    }
  }

  _roomFor(w) {
    const at = this._beings.map((b) => this._extent(b)).sort((a, b) => a[0] - b[0]);
    const h = this._halfWidth();
    if (!at.length) return 0;
    const lo = at[0][0];
    const hi = at.at(-1)[1];
    const gap = at.findIndex((e, i) => i && e[0] - at[i - 1][1] > w + 0.24);
    if (gap > 0) return (at[gap - 1][1] + at[gap][0]) / 2;
    const left = lo + h;
    const right = h - hi;
    return left >= right
      ? max(lo - w / 2 - 0.15, -h + left / 2)
      : min(hi + w / 2 + 0.15, h - right / 2);
  }

  _levelLimb(path, d, foot = d.foot) {
    const low = path.at(-1)[1];
    const top = path[0][1];
    const legs =
      d.pulls.some((q) => q.path.at(-1)[1] < d.body.bounds[1]) ||
      d.pieces.some((q) => q !== d.body && q.path && q.bounds[1] < d.body.bounds[1]);
    if (!legs || low > d.body.bounds[1] || top - low < 0.05 || abs(low - foot) > 0.6 * (top - foot)) {
      return path;
    }
    const k = (top - foot - 0.07) / (top - low);
    return path.map(([x, y]) => [x, top - (top - y) * k]);
  }

  _solidAt(b, p) {
    const [x, y] = this._local(b, p);
    return (
      b.d.pieces.some((q) =>
        q.surface ? q.surface(x, y) > 0 : q.path?.some((c) => hypot(c[0] - x, c[1] - y) < q.r * 1.6)
      ) || b.d.pulls.some((q) => q.path.some((c) => hypot(c[0] - x, c[1] - y) < q.r))
    );
  }

  _ownerOf(points, name = null) {
    let best = null;
    let most = 0;
    for (const b of this._beings) {
      const mine = b === this._history.at(-1)?.b && this._began - this._lifted < 9000;
      if (b.guest || sizeOf(points) > (mine ? 1.5 : 0.75) * max(b.d.width, b.d.height)) continue;
      const on = points.filter((p) => this._solidAt(b, p)).length / points.length;
      const ends = [0, points.length - 1];
      let joined = points;
      let touch = on > 0.6 || ends.some((i) => this._solidAt(b, points[i])) || (mine && on > 0 && on < 0.6);
      const other = name && this._chosen && name !== b.ops[0].color && kit.isClosed(points);
      if (!touch && !on && !other) {
        for (const end of ends) {
          for (const reach of mine ? [0.06, 0.12, 0.19, 0.28, 0.38] : [0.06, 0.12, 0.19]) {
            for (let k = 0; k < 12 && !touch; k++) {
              const pt = [
                points[end][0] + reach * cos(k * 0.5236),
                points[end][1] + reach * sin(k * 0.5236)
              ];
              if (this._solidAt(b, pt)) {
                touch = true;
                if (!kit.isClosed(points)) joined = end ? [...points, pt] : [pt, ...points];
              }
            }
          }
        }
      }
      if (touch && on + 0.01 > most) {
        most = on + 0.01;
        best = [b, joined];
      }
    }
    return best;
  }

  _asItStands(b) {
    const dx = b.d.origin[0] - b.born[0];
    const dy = b.life.at[1] - b.born[1];
    return b.fresh.map((l) => ({ ...l, points: l.points.map(([x, y]) => [x + dx, y + dy]) }));
  }

  _beside(lines, [x, y]) {
    const [x0, y0, x1, y1] = spanOf(lines.flatMap((l) => l.points));
    const m = 0.6 * max(x1 - x0, y1 - y0);
    return x > x0 - m && x < x1 + m && y > y0 - m && y < y1 + m;
  }

  _waiting(p) {
    return this._beings.findLast((b) => {
      if (!b.fresh || b.landed < performance.now() - 9000) return false;
      const stands = this._asItStands(b);
      const far = hypot(b.d.origin[0] - b.born[0], b.life.at[1] - b.born[1]) > 0.05;
      if (far && this._beside(b.fresh, p) && !stands.some((l) => linesNear(l, { points: [p] }))) {
        b.d.origin[0] = b.born[0];
        b.life.at[1] = b.born[1];
        b.life.hold = null;
        b.landed = undefined;
        b.script = this._land(b, b.born[1]);
        b.d.pose();
        this._refresh();
        return true;
      }
      return !b.landed && this._beside(stands, p);
    });
  }

  _backToPaper(b, line) {
    const lines = this._asItStands(b);
    if (![...lines, ...mend(lines)].some((l) => linesNear(l, line))) return;
    this._pace = 1900;
    this._sheet.push(...lines);
    for (const l of lines) {
      l.fill = l.closed ? 0.85 : 0;
      this._inked.add(l);
    }
    this._history = this._history.filter((h) => h.b !== b);
    this._leave(b);
  }

  _busyDrawing() {
    clearTimeout(this._restingTimer);
    clearInterval(this._fillingTimer);
    this._restingTimer = 0;
    this._fillingTimer = 0;
  }

  _startGraceTimer() {
    this._busyDrawing();
    if (!this._sheet.length) return;
    const from = performance.now();
    if (!this._calm.matches) {
      this._fillingTimer = setInterval(() => {
        const k = min(1, (performance.now() - from) / this._pace);
        for (const l of this._sheet) if (l.closed) l.fill = k * 0.85;
        this._paint();
      }, 83);
    }
    this._restingTimer = setTimeout(() => this._rise(), this._pace);
  }

  _sculptOn(budget = Infinity) {
    const from = performance.now();
    while (this._rising.length) {
      const job = this._rising[0];
      if (job.i < job.ops.length) {
        perform(job.d, job.ops[job.i++]);
      } else {
        this._rising.shift();
        job.done();
      }
      if (performance.now() - from > budget) return;
    }
  }

  _lieDown() {
    for (const { lines, d } of this._rising.splice(0)) {
      d.dispose();
      this._sheet.push(...lines);
    }
  }

  _rise(tagName = '') {
    this._busyDrawing();
    const left = this._sheet.splice(0);
    if (!left.length) return;
    const order = [...left];
    const groups = [];
    while (left.length) {
      const g = [left.shift()];
      for (let i = 0; i < g.length; i++) {
        for (let k = left.length - 1; k >= 0; k--) {
          if (linesNear(g[i], left[k])) g.push(...left.splice(k, 1));
        }
      }
      groups.push(g);
    }
    for (const g of [...groups]) {
      if (!groups.includes(g) || g.length <= 1) continue;
      for (const whole of mend(colourIn(g)).filter((l) => l.closed && !g.includes(l))) {
        for (const o of groups.filter((q) => q !== g && q.every((l) => holdsBox(whole, l)))) {
          g.push(...groups.splice(groups.indexOf(o), 1)[0]);
        }
      }
    }
    for (const g of [...groups]) {
      const [x0, y0, x1, y1] = spanOf(g.flatMap((l) => l.points));
      const mid = (x0 + x1) / 2;
      if (g.length > 1 || max(x1 - x0, y1 - y0) > 0.28) continue;
      const under = groups.find((o) => {
        if (o === g || o[0].color !== g[0].color) return false;
        const [a, b, c, d] = spanOf(o.flatMap((l) => l.points));
        return mid > a - 0.08 && mid < c + 0.08 && c - a < d - b && d < y0 && y0 - d < (d - b) * 0.8;
      });
      if (under) {
        under.push(...g);
        groups.splice(groups.indexOf(g), 1);
      }
    }
    for (const g of groups) {
      g.sort((a, b) => order.indexOf(a) - order.indexOf(b));
      if (this._beings.length + this._rising.length < MOST_CREATURES || this._beings.some((b) => b.guest)) {
        this._raiseGroup(g, tagName);
      } else {
        this._wipe(g);
        this._note('Seven fit on the table. Undo one, or clear to draw more.');
      }
    }
  }

  _raiseGroup(all, tagName = '') {
    const lines = mend(colourIn(all), contrastColor);
    const closed = lines.filter((l) => l.closed);
    const biggest = max(0, ...closed.map((l) => sizeOf(l.points)));
    const heads = closed.filter((l) => sizeOf(l.points) > biggest * 0.45 && !closed.some((o) => o !== l && holdsBox(o, l)));
    const top = (l) => spanOf(l.points)[3];
    const bulk = heads.reduce((a, l) => (!a || sizeOf(l.points) > sizeOf(a.points) ? l : a), null);
    const [, low, , high] = bulk ? spanOf(bulk.points) : [];
    const above = (l) => l === bulk || (spanOf(l.points)[1] + top(l)) / 2 > low + (high - low) * 0.78;
    const middle = heads.find((l) => closed.filter((o) => o !== l && linesNear(o, l)).length > 3);
    const hairy = heads.find((l) =>
      heads.some(
        (t) => t !== l && wrapsHead(t, l) && !lines.some((o) => holdsBox(t, o)) && (isHollow(t) || lines.some((o) => holdsBox(l, o)))
      )
    );
    const body =
      hairy ??
      middle ??
      (heads.length
        ? heads.filter(above).reduce((a, l) => (top(l) > top(a) ? l : a))
        : lines.reduce((a, l) => (sizeOf(l.points) > sizeOf(a.points) ? l : a)));

    for (const l of closed) {
      if (
        l.color === 'liquorice' &&
        lines.some((o) => o !== l && o.color === l.color && holdsBox(l, o)) &&
        closed.some((o) => o !== l && o.color !== l.color && holdsBox(o, l))
      ) {
        l.color = 'bone';
      }
    }
    for (const l of lines) {
      const on = !l.limb && lines.find((o) => o !== l && o.color === l.color && holdsBox(o, l));
      if (on) l.color = contrastColor(on.color);
    }

    const [x0, y0, x1] = spanOf(body.points);
    const origin = [(x0 + x1) / 2, y0];
    const ordered = [body, ...lines.filter((l) => l !== body).sort((a, b) => lines.indexOf(a) - lines.indexOf(b))];
    const drawnAs = all.map((l) => ({ ...l }));
    const seed = 1 + Math.floor(Math.random() * 250);
    const ops = ordered.map((l) =>
      asDrawnOp(
        l === body ? l.points : l.points.map(([x, y]) => [x - origin[0], y - origin[1]]),
        l.color,
        l.width
      )
    );
    const d = kit.doodle([], { seed, gpu: true });
    this._rising.push({
      lines: all,
      ops,
      d,
      i: 0,
      done: () => {
        const b = this._birth(ops, { seed, lines: all, made: d, name: tagName });
        this._stand(b, drawnAs);
      }
    });
    if (this._calm.matches) this._sculptOn();
  }

  _stand(made, drawnAs) {
    if (!made.script) this._makeRoom(made, this._extent(made));
    this._picked = false;
    this._history.push({ b: made, made: true });
    for (let i = 1; i < made.ops.length; i++) this._history.push({ b: made });
    made.fresh = !this._calm.matches && drawnAs;
    made.born = [made.d.origin[0], made.low];
    this._pace = max(800, this._pace * 0.8);
    plop();
    this._updateControlsState();
    this._tellHint();
    if (!this._chosen) {
      this._chooseColor(COLOR_NAMES[(COLOR_NAMES.indexOf(this._color) + 1 + Math.floor(Math.random() * 5)) % 6], true);
    }
  }

  _recordOp(b, op) {
    b.fresh = null;
    b.ops.push(op);
    this._history.push({ b });
    if (this._history.length > 200) this._history.shift();
    this._crowded = true;
    this._updateControlsState();
    this._tellHint();
  }

  _drawn(raw, name = this._color, on = null, held = null, width = this._thick) {
    const line = simplifyPoints(raw);
    if (held?.fresh) this._backToPaper(held, { points: line, closed: kit.isClosed(line), color: name, width });
    const own = this._sheet.length ? null : on ? [on, line] : this._ownerOf(line, name);
    const b = own?.[0];
    if (b && !this._chosen) name = b.ops[0].color;
    if (b && name === b.ops[0].color && line.every((p) => this._solidAt(b, p))) {
      name = contrastColor(name);
    }
    if (b && b.ops.length < MOST_OPS) {
      const localPts = (line.every((p) => this._solidAt(b, p)) ? blob({ points: line, closed: false }).points : own[1]).map(
        (p) => this._local(b, p)
      );
      const op = asDrawnOp(simplifyPoints(localPts), name, width);
      const ink = { points: line, color: name, of: b, width };
      const foot = b.d.foot;
      const piece = perform(b.d, op);
      this._inked.add(ink);
      this._paint();
      piece.pop = 0.05;
      this._recordOp(b, op);
      b.life.freeze({ look: [0, -0.4], sway: 0 });
      b.script = this._settle(b, piece, b.d.foot - foot, [ink]);
      plop();
      return;
    }
    const l = { points: line, color: name, closed: kit.isClosed(line), width };
    if (this._sheet.length && this._sheet.every((o) => linesApart(o, l))) this._rise();
    this._sheet.push(l);
    this._inked.add(l);
    this._paint();
    if (this._sheet.length >= 24) this._rise();
    else this._startGraceTimer();
  }

  // ---- Pressing dents & pulling limbs
  _things() {
    return this._beings.flatMap((b) => [
      ...b.d.pieces.map((p) => p.mesh),
      ...b.d.eyes.map((e) => e.group),
      ...b.d.stuck.flatMap((s) => s.lumps.map((l) => l.mesh))
    ]);
  }

  _touched(e) {
    this._aim(e);
    const hit = this._ray.intersectObjects(this._things(), true)[0];
    if (!hit) return null;
    let stuck;
    const b = this._beings.find((q) => {
      let o = hit.object;
      while (o) {
        stuck ??= o.userData?.stuck;
        if (o === q.d.group) return true;
        o = o.parent;
      }
      return false;
    });
    if (!b) return null;
    return { ...hit, b, piece: hit.object.userData?.piece, stuck };
  }

  _atRest({ face, piece, point, object }) {
    const g = object.geometry.attributes;
    const w = new THREE.Vector3();
    const at = object.worldToLocal(point.clone());
    const tri = [face.a, face.b, face.c].map((i) => new THREE.Vector3().fromBufferAttribute(g.position, i));
    THREE.Triangle.getBarycoord(at, tri[0], tri[1], tri[2], w);
    const mix = (arr) => [0, 1, 2].map((k) => arr[face.a * 3 + k] * w.x + arr[face.b * 3 + k] * w.y + arr[face.c * 3 + k] * w.z);
    const n = mix(piece.baseN);
    const l = hypot(...n) || 1;
    return { p: mix(piece.base).map(tidy), n: n.map((v) => tidy(v / l)) };
  }

  _smoothOldMarks(b, { r, path: [{ p }] }) {
    for (const op of b.ops.filter((o) => o.mark && hypot(...o.mark.path[0].p.map((v, k) => v - p[k])) < r * 1.7)) {
      const same = (m) => m?.path === op.mark.path;
      const at = b.d.marks.findIndex(same);
      if (at < 0) continue;
      b.d.marks.splice(at, 1);
      const dIdx = b.d.done.findIndex((o) => same(o.mark));
      if (dIdx >= 0) b.d.done.splice(dIdx, 1);
      const oIdx = b.ops.indexOf(op);
      if (oIdx >= 0) b.ops.splice(oIdx, 1);
      const hIdx = this._history.findLastIndex((q) => q.b === b && !q.made && !q.back);
      if (hIdx >= 0) this._history.splice(hIdx, 1);
    }
  }

  _poke(e, h) {
    const { b } = h;
    const size = max(b.d.width, b.d.height);
    const r = min(0.17, 0.07 + size * 0.07);
    const mark = { r, depth: r * 0.32, path: [this._atRest(h)], most: min(r * 0.55, size * 0.09) };
    b.script = null;
    b.life.at[1] = b.up;
    this._smoothOldMarks(b, mark);
    const dx = h.point.x - b.d.group.position.x;
    const dy = h.point.y / (b.d.height || 1);
    b.life.freeze({
      squash: 0.965,
      bend: -Math.sign(dx || 1) * 0.05 * min(1, dy + 0.3),
      shut: dy > 0.5 ? 0.5 : 0.2,
      mouth: 'oh',
      sway: 0
    });
    b.d.mark(mark);
    this._hand = {
      kind: 'press',
      b,
      mark,
      id: e.pointerId,
      age: 0,
      foot: b.d.foot,
      points: this._picked && this._color !== b.ops[0].color ? [this._onSheet(e)] : null
    };
    thup();
    navigator.vibrate?.(9);
    b.life.step();
    this._refresh();
  }

  _pressMove(moves) {
    const { b, mark, points } = this._hand;
    let out = null;
    if (points) {
      for (const m of moves) points.push(this._onSheet(m));
      if (sizeOf(points) < 0.07) return;
      b.d.undo();
      b.life.freeze({ sway: 0, squash: 1 });
      this._hand = { kind: 'draw', id: this._hand.id, points, color: this._color, on: b, width: this._thick };
      this._inked.add(this._hand);
      this._paint();
      return;
    }
    for (const m of moves) {
      const h = this._touched(m);
      if (!h?.piece || h.b !== b) {
        out = m;
        break;
      }
      const spot = this._atRest(h);
      const last = mark.path.at(-1).p;
      if (hypot(...spot.p.map((v, k) => v - last[k])) > mark.r * 0.4 && mark.path.length < 60) {
        mark.path.push(spot);
        this._hand.dirty = true;
      }
    }
    if (!out) return;
    // Dragged off the edge -> switch seamlessly to pulling a blended 3D limb
    b.d.undo();
    const a = mark.path[0].p;
    const z = mark.path.at(-1).p;
    Object.assign(this._hand, {
      kind: 'pull',
      path:
        mark.path.length > 1 && hypot(a[0] - z[0], a[1] - z[1]) > 0.12
          ? [[(a[0] + z[0]) / 2, (a[1] + z[1]) / 2], [z[0], z[1]]]
          : [[a[0] * 0.8, a[1]], [a[0], a[1]]]
    });
    squeak();
    this._pullMove(moves.slice(moves.indexOf(out)));
  }

  _pullMove(moves) {
    const { b, path } = this._hand;
    const most = max(b.d.width, b.d.height, 0.6) * 1.8;
    for (const m of moves) {
      const [px, py] = this._onSheet(m);
      const p = [px - b.d.origin[0] - b.life.at[0], py - b.life.at[1] + this._hand.foot];
      const last = path.at(-1);
      const step = hypot(p[0] - last[0], p[1] - last[1]);
      if (step > 0.045 && (this._hand.length ?? 0) < most) {
        this._hand.length = (this._hand.length ?? 0) + step;
        path.push(p);
        this._hand.dirty = true;
      }
    }
    const [x] = path.at(-1);
    b.life.hold = {
      squash: 1 + min(0.1, (this._hand.length ?? 0) * 0.05),
      bend: Math.sign(x || 1) * min(0.14, (this._hand.length ?? 0) * 0.09),
      look: [Math.sign(x || 1) * 0.9, 0.2],
      mouth: 'oh',
      shut: 0,
      sway: 0
    };
  }

  *_easeDent(b, mark, to) {
    for (let i = 0; i < 9 && !b.gone; i++) {
      mark.depth += (to - mark.depth) * 0.36;
      if (i === 8) mark.depth = to;
      b.d.remark();
      yield;
    }
  }

  _workHand() {
    if (!this._hand || this._hand.kind === 'draw') return;
    if (this._hand.kind === 'sticker') {
      this._workPlacedSticker(this._hand);
      return;
    }
    const { b, mark } = this._hand;
    if (this._hand.kind === 'press') {
      this._hand.age++;
      const d = min(mark.most, mark.r * (0.32 + this._hand.age * 0.03));
      if (d !== mark.depth || this._hand.dirty) {
        mark.depth = d;
        b.d.remark();
      }
      const k = min(1, this._hand.age / 18);
      if (b.life.hold) {
        b.life.hold.squash = 0.965 - 0.2 * k;
        b.life.hold.sway = k * 0.5 * (this._hand.age % 2 ? 1 : -1);
        b.life.hold.shut = max(b.life.hold.shut || 0, k * 0.8);
        if (k > 0.5) b.life.hold.bend = (this._hand.age % 2 ? 0.03 : -0.03) * k;
      }
    } else if (this._hand.dirty) {
      b.d.pull(simplifyPoints(this._hand.path, 0.012));
    }
    this._hand.dirty = false;
  }

  // ---- Autonomous gaze & two-creature duets
  _updateEyeGaze() {
    const watch = this._pointer && performance.now() - this._seenPointer < 2600;
    const p = watch ? this._onSheet(this._pointer) : null;
    for (const b of this._beings) {
      if (!p) {
        b.life.look = null;
        continue;
      }
      this._eyesVec.copy(b.d.eyes[0]?.group.position ?? this._eyesVec).add(b.d.group.position);
      const x = p[0] - this._eyesVec.x;
      const y = p[1] - this._eyesVec.y;
      const m = max(0.5, hypot(x, y));
      b.life.look = [x / m, y / m];
      if (b.life.hold && this._hand?.kind === 'draw') b.life.hold.look = b.life.look;
    }
  }

  _updateCompany() {
    const free = this._beings.filter((b) => !b.script && !b.up && b.d.group.visible);
    if (this._duet && (this._hand || this._sheet.length || this._duetPair.some((b) => b.gone || b.script))) {
      this._duet = null;
      this._quiet = 30;
      for (const b of this._duetPair) {
        if (!b.script && this._hand?.b !== b && this._hand?.kind !== 'draw') b.life.hold = null;
      }
    }
    if (this._duet) {
      if (this._duet.next().done) {
        this._duet = null;
        this._quiet = 50 + Math.random() * 40;
      }
      return;
    }
    if (this._calm.matches || this._hand || this._sheet.length || free.length < 2 || --this._quiet > 0) {
      return;
    }
    const row = free.sort((p, q) => p.d.origin[0] - q.d.origin[0]);
    const i = Math.floor(Math.random() * (row.length - 1));
    this._duetPair = Math.random() < 0.5 ? [row[i], row[i + 1]] : [row[i + 1], row[i]];
    const dir = Math.sign(this._duetPair[1].d.origin[0] - this._duetPair[0].d.origin[0]) || 1;
    this._duet = DUETS[this._duetTurn++ % DUETS.length](this._duetPair[0], this._duetPair[1], dir);
  }

  // ---- Stickers
  _lastActiveCreature() {
    const h = this._history.findLast((item) => this._beings.includes(item.b));
    return h?.b ?? this._beings.at(-1) ?? null;
  }

  _stickerTarget() {
    return (
      (this._stickerWord?.b && !this._stickerWord.b.gone && this._stickerWord.b) ||
      (this._stickerChosen && !this._stickerChosen.b.gone && this._stickerChosen.b) ||
      this._lastActiveCreature()
    );
  }

  _syncStickerTrayState() {
    if (!this._stickerButtons?.length) return;
    const who = this._stickerTarget();
    const worn = new Set((who?.d?.stuck ?? []).map((s) => s.sticker));
    for (const btn of this._stickerButtons) {
      const name = btn.dataset.name;
      if (!name || isLetterName(name)) continue;
      const on = worn.has(name);
      const lbl = labelOfSticker(name);
      btn.classList.toggle('active', on);
      btn.setAttribute('aria-pressed', String(on));
      btn.title = on ? `${lbl} (click to remove)` : lbl;
    }
  }

  _rainbowStickerColor(b, name) {
    const last = b.d.stuck.filter((s) => isLetterName(s.sticker)).at(-1);
    const before = last && (last.op?.color ?? colorNameOfHex(kit.STICKERS[last.sticker].color));
    const own = colorNameOfHex(kit.STICKERS[name].color);
    let i = max(0, RAINBOW.indexOf(own));
    const coat = colorNameOfHex(b.d.coat);
    while ([before, coat].includes(RAINBOW[i % 6])) i++;
    return RAINBOW[i % 6] === own ? undefined : RAINBOW[i % 6];
  }

  _stickerShade(b, name) {
    if (this._stickerPaint) return this._stickerPaint;
    if (isLetterName(name)) return this._rainbowStickerColor(b, name);
    const own = colorNameOfHex(kit.STICKERS[name].color);
    const coat = colorNameOfHex(b.d.coat);
    if (own === coat && kit.STICKERS[name].how !== 'eyes') return INSTEAD[coat];
    return undefined;
  }

  _stickerSpot(d, name, p, fit) {
    const [mid] = kit.STICKERS[name].frame;
    const at = [p[0], p[1] - mid * fit.size];
    if (name === 'shoes') return fit.at;
    if (!isLooseName(name) && hypot(at[0] - fit.at[0], at[1] - fit.at[1]) < max(fit.size * 0.3, 0.07)) {
      return fit.at;
    }
    if (name === 'ears') return d.nearest(at[0], at[1]);
    if (kit.STICKERS[name].how === 'wear' && [0, 0.15, 0.3].some((k) => d.top(at[0], at[1] - k * fit.size) > 0)) {
      return at;
    }
    return d.nearest(at[0], at[1], fit.size * 0.2);
  }

  _putSticker(b, name, localPos = null) {
    if (b.ops.length >= MOST_OPS) {
      this._note('That puppet has enough pieces! Undo one or pick another friend.');
      return;
    }
    if (!localPos && isLetterName(name)) {
      this._writeLetter(b, name);
      return;
    }
    const { d } = b;
    const fit = kit.fitting(d, name);
    const prevLetter = isLetterName(name) && d.stuck.filter((s) => isLetterName(s.sticker)).at(-1);
    if (prevLetter) fit.size = prevLetter.size;
    const color = this._stickerShade(b, name);
    const op = {
      sticker: name,
      at: (localPos ? this._stickerSpot(d, name, localPos, fit) : fit.at).map(tidy),
      size: tidy(fit.size),
      turn: tidy(fit.turn),
      ...(color ? { color } : {})
    };
    const foot = d.foot;
    b.guest = false;
    const s = d.stick({ ...op, color: color ? COLORS[color] : undefined });
    s.op = op;
    this._recordOp(b, op);
    b.life.hold = null;
    if (b.d.group.visible) {
      s.pop = 0.4;
      b.script = this._settle(b, s, d.foot - foot);
    }
    const like = STICKER_LIKES[name];
    b.after = like || null;
    plop();
    if (this._calm.matches) {
      s.pop = 1;
      d.pose();
      this._refresh();
    }
    this._note(`${labelOfSticker(name)} added`);
    this._pickSticker(b, s);
  }

  _speltLetters(b) {
    if (this._stickerWord?.b !== b || b.gone) return [];
    return this._stickerWord.ops
      .map((o) => b.d.stuck.find((s) => s.op === o))
      .filter(Boolean);
  }

  _writeLetter(b, name) {
    const { d } = b;
    const were = this._speltLetters(b);
    const y = were.length ? this._stickerWord.y : undefined;
    const spots = kit.spelling(d, [...were.map((s) => s.sticker), name], { y }).map((q) => ({
      at: q.at.map(tidy),
      size: tidy(q.size)
    }));
    const color = this._stickerShade(b, name);
    const op = {
      sticker: name,
      ...spots.pop(),
      turn: 0,
      ...(color ? { color } : {})
    };
    const old = were.map((s) => [s.op, { at: [...s.at], size: s.size }]);
    const foot = d.foot;
    if (old.length) {
      const list = were.map((s, i) => [s, spots[i]]);
      for (const [s, to] of list) {
        Object.assign(s.op, to);
        s.pop = 1;
      }
      d.arrange(list);
    }
    b.guest = false;
    const s = d.stick({ ...op, color: color ? COLORS[color] : undefined });
    s.op = op;
    b.ops.push(op);
    b.life.hold = null;
    this._stickerWord = { b, ops: [...were.map((q) => q.op), op], y: y ?? op.at[1] };
    this._history.push({
      b,
      back: () => {
        const at = b.ops.indexOf(op);
        const mine = b.d.stuck.find((q) => q.op === op);
        if (at >= 0) b.ops.splice(at, 1);
        if (mine) b.d.unstick(mine);
        const restore = old
          .map(([q, to]) => [b.d.stuck.find((n) => n.op === q), to])
          .filter(([n]) => n);
        for (const [st, to] of restore) {
          Object.assign(st.op, to);
          st.pop = 1;
        }
        if (restore.length) b.d.arrange(restore);
        b.script = this._settle(b, null, 0);
      }
    });
    this._letStickerGrip();
    if (b.d.group.visible) {
      s.pop = 0.4;
      b.script = this._settle(b, s, d.foot - foot);
    }
    plop();
    this._updateControlsState();
    this._note(`${labelOfSticker(name)} added`);
  }

  _eraseLastLetter() {
    const b =
      this._stickerWord?.b && !this._stickerWord.b.gone
        ? this._stickerWord.b
        : this._lastActiveCreature();
    if (!b) return;
    const were = this._speltLetters(b);
    const s = were.at(-1) ?? b.d.stuck.filter((q) => isLetterName(q.sticker)).at(-1);
    if (!s) return;
    this._begin();
    this.finishPending();
    this._letStickerGrip();
    if (were.length < 2) {
      this._stickerWord = null;
      this._removeSticker(b, s);
      return;
    }
    const rest = were.slice(0, -1);
    const old = rest.map((q) => [q.op, { at: [...q.at], size: q.size }]);
    const op = s.op;
    const i = b.ops.indexOf(op);
    const foot = b.d.foot;
    const gone = { at: [...s.at], size: s.size };
    const at = b.d.unstick(s);
    if (i >= 0) b.ops.splice(i, 1);
    const newSpots = kit.spelling(b.d, rest.map((r) => r.sticker), { y: this._stickerWord.y });
    const list = rest.map((q, n) => [q, { at: newSpots[n].at.map(tidy), size: tidy(newSpots[n].size) }]);
    for (const [st, to] of list) {
      Object.assign(st.op, to);
      st.pop = 1;
    }
    b.d.arrange(list);
    this._stickerWord = { ...this._stickerWord, ops: rest.map((q) => q.op) };
    this._history.push({
      b,
      back: () => {
        const restore = old
          .map(([o, to]) => [b.d.stuck.find((n) => n.op === o), to])
          .filter(([n]) => n);
        for (const [st, to] of restore) {
          Object.assign(st.op, to);
          st.pop = 1;
        }
        if (restore.length) b.d.arrange(restore);
        const n = b.d.stick({ ...op, ...gone, color: op.color ? COLORS[op.color] : undefined }, at);
        n.op = op;
        b.ops.splice(min(max(0, i), b.ops.length), 0, op);
        b.script = this._settle(b, n, 0);
      }
    });
    b.script = this._settle(b, null, b.d.foot - foot);
    plop();
    this._updateControlsState();
    this._note(`${labelOfSticker(op.sticker)} removed`);
  }

  _whoseAt(p, reach) {
    let best = null;
    let gap = reach;
    for (const b of this._beings) {
      if (b.gone) continue;
      const [x, y] = this._local(b, p);
      const [u, v] = b.d.nearest(x, y, 0);
      const g = hypot(u - x, v - y);
      if (g < gap || (g === 0 && gap === 0)) {
        gap = g;
        best = b;
      }
    }
    return best;
  }

  _placeStickerAlone(name, [x, y]) {
    if (this._beings.length >= MOST_CREATURES && !this._beings.some((b) => b.guest)) {
      this._note('Seven fit on the table. Undo one, or clear to add more.');
      return;
    }
    const { line, color } = kit.STICKERS[name];
    const own = isLooseName(name) && line;
    const r = own ? 0.95 : isLetterName(name) ? 0.62 : 0.42;
    const c = own ? this._stickerPaint ?? colorNameOfHex(color) ?? this._color : this._color;
    const ring = own
      ? [...line, line[0]]
      : Array.from({ length: 28 }, (_, i) => [0.9 * cos((i / 27) * PI * 2), sin((i / 27) * PI * 2)]);
    const low = min(...ring.map((q) => q[1])) * r;
    const b = this._birth(
      [{ stroke: ring.map(([u, v]) => [tidy(x + u * r), tidy(max(y, -low) + v * r)]), color: c }],
      { name: own ? name : '' }
    );
    this._stand(b, null);
    if (!own) this._putSticker(b, name);
  }

  _moveTrayCarry(e) {
    const c = this._stickerCarry;
    if (!c) return;
    if (!c.el) {
      if (hypot(e.clientX - c.x, e.clientY - c.y) < 7) return;
      this._begin();
      this.finishPending();
      this._letStickerGrip();
      const el = document.createElement('div');
      el.className = 'play-carried-sticker';
      el.innerHTML = stickerSvg(c.name, this._stickerPaint ? COLOR_HEX[this._stickerPaint] : null);
      this.rootEl.append(el);
      c.el = el;
      squeak();
    }
    e.preventDefault();
    this._pointer = e;
    this._seenPointer = performance.now();
    const p = this._onSheet({ clientX: e.clientX, clientY: e.clientY - c.up });
    const who = this._whoseAt(p, 0.45);
    c.at = p;
    c.who = who;
    const d = (who ?? this._lastActiveCreature())?.d;
    const size = d ? kit.fitting(d, c.name).size : 0.4;
    c.px = max(30, min(96, size * kit.STICKERS[c.name].frame[1] * this._unitPx()));
    const rootRect = this.rootEl.getBoundingClientRect();
    c.el.style.width = `${c.px}px`;
    c.el.style.height = `${c.px}px`;
    c.el.style.transform = `translate(${e.clientX - rootRect.left - c.px / 2}px, ${e.clientY - rootRect.top - c.up - c.px / 2}px) rotate(${who ? 0 : -5}deg)`;
    if (who) {
      c.el.innerHTML = stickerSvg(
        c.name,
        this._stickerShade(who, c.name) ? COLOR_HEX[this._stickerShade(who, c.name)] : null
      );
    }
  }

  _finishTrayCarry(e) {
    const c = this._stickerCarry;
    this._stickerCarry = null;
    if (!c?.el) return;
    c.el.remove();
    this._stickerSkipClick = true;
    setTimeout(() => { this._stickerSkipClick = false; }, 60);
    const r = this._el.setCanvas.getBoundingClientRect();
    const inTray = this._el.stickerTray && (() => {
      const tr = this._el.stickerTray.getBoundingClientRect();
      return tr.width && e.clientX >= tr.left && e.clientX <= tr.right && e.clientY >= tr.top && e.clientY <= tr.bottom;
    })();
    if (e.type === 'pointercancel' || inTray || e.clientY > r.bottom || e.clientY < r.top) return;
    if (c.who && !c.who.gone) {
      this._putSticker(c.who, c.name, this._local(c.who, c.at));
    } else if (c.at) {
      this._placeStickerAlone(c.name, c.at);
    }
  }

  _sameSticker(s) {
    return { at: [...s.at], size: s.size, turn: s.turn, color: s.op?.color };
  }

  _changeSticker(b, s, to, from = this._sameSticker(s)) {
    if (isLetterName(s.sticker)) this._stickerWord = null;
    const apply = (v) => {
      const { color, ...rest } = v;
      if (s.op) {
        Object.assign(s.op, v);
        if (!color) delete s.op.color;
      }
      b.d.restick(s, { ...rest, color: color ? COLORS[color] : undefined });
    };
    const foot = b.d.foot;
    apply({ ...from, ...to });
    this._history.push({
      b,
      back: () => {
        apply(from);
        b.script = this._settle(b, null, 0);
      }
    });
    b.script = this._settle(b, s, b.d.foot - foot);
    this._updateControlsState();
    if (this._calm.matches) {
      s.pop = 1;
      b.d.pose();
      this._refresh();
    }
  }

  _removeSticker(b, s) {
    if (isLetterName(s.sticker)) this._stickerWord = null;
    const op = s.op;
    const i = b.ops.indexOf(op);
    const foot = b.d.foot;
    this._letStickerGrip();
    const at = b.d.unstick(s);
    if (i >= 0) b.ops.splice(i, 1);
    plop();
    this._history.push({
      b,
      back: () => {
        const n = b.d.stick({ ...op, color: op.color ? COLORS[op.color] : undefined }, at);
        n.op = op;
        b.ops.splice(min(max(0, i), b.ops.length), 0, op);
        b.script = this._settle(b, n, 0);
      }
    });
    b.script = this._settle(b, null, b.d.foot - foot);
    this._updateControlsState();
    this._note(`${labelOfSticker(op.sticker)} removed`);
    if (this._calm.matches) this._refresh();
  }

  _grabSticker(e, { b, stuck: s }) {
    b.script = null;
    b.life.at[1] = b.up;
    for (const q of b.d.stuck) q.pop = 1;
    b.life.freeze({ sway: 0, squash: 1, mouth: 'oh' });
    const p = this._local(b, this._onSheet(e));
    return {
      kind: 'sticker',
      id: e.pointerId,
      b,
      s,
      from: this._sameSticker(s),
      off: [p[0] - s.at[0], p[1] - s.at[1]],
      x: e.clientX,
      y: e.clientY
    };
  }

  _movePlacedSticker(h, e) {
    if (!h.went && hypot(e.clientX - h.x, e.clientY - h.y) < 7) return;
    if (!h.went) {
      h.went = true;
      h.b.d.held = true;
      squeak();
    }
    const p = this._local(h.b, this._onSheet(e));
    h.at = [p[0] - h.off[0], p[1] - h.off[1]];
    h.dirty = true;
  }

  _stickerTooFar({ b, s, at, off }) {
    const { how, frame: [mid] } = kit.STICKERS[s.sticker];
    const pair = how === 'pair';
    const x = at[0] + (pair ? off[0] : 0);
    const y = at[1] + (pair ? off[1] : how === 'wear' ? 0 : mid * s.size);
    const [u, v] = b.d.nearest(x, y, 0);
    return hypot(u - x, v - y) > (pair ? 0.4 : max(0.22, s.size * 0.6));
  }

  _workPlacedSticker(h) {
    if (!h.dirty) return;
    h.dirty = false;
    h.gone = this._stickerTooFar(h);
    if (h.s.sticker !== 'shoes') h.b.d.restick(h.s, { at: h.at });
    h.s.pop = h.gone ? 0.6 : 1.06;
  }

  _dropPlacedSticker(h) {
    const { b, s } = h;
    b.d.held = false;
    s.pop = 1;
    if (!h.went) {
      b.script = this._settle(b, s, 0);
      plop();
      this._pickSticker(b, s);
      return;
    }
    h.dirty = true;
    this._workPlacedSticker(h);
    s.pop = 1;
    if (h.gone) {
      b.d.restick(s, { at: h.from.at });
      this._removeSticker(b, s);
      return;
    }
    const mid = kit.STICKERS[s.sticker].frame[0] * s.size;
    const at = this._stickerSpot(b.d, s.sticker, [h.at[0], h.at[1] + mid], {
      ...kit.fitting(b.d, s.sticker),
      size: s.size,
      at: [9, 9]
    }).map(tidy);
    this._changeSticker(b, s, { at: s.sticker === 'shoes' ? h.from.at : at }, h.from);
    plop();
    this._pickSticker(b, s);
  }

  _handleGripAction(what) {
    if (!this._stickerChosen) return;
    const { b, s } = this._stickerChosen;
    this._stickerIdle = performance.now();
    if (what === 'off') {
      this._removeSticker(b, s);
      return;
    }
    if (what === 'turn') {
      this._changeSticker(b, s, { turn: tidy((((s.turn + PI / 8 + PI) % (PI * 2)) - PI)) });
    } else {
      const nextSize = tidy(max(0.06, min(1.6, s.size * (what === 'bigger' ? 1.2 : 1 / 1.2))));
      this._changeSticker(b, s, { size: nextSize });
    }
    plop();
  }

  _pickSticker(b, s) {
    const grip = this._el.stickerGrip;
    if (!grip) return;
    this._stickerChosen = { b, s };
    this._stickerIdle = performance.now();
    const turnBtn = grip.querySelector('[data-what="turn"]');
    if (turnBtn) turnBtn.hidden = ['shoes', 'ears', 'eye'].includes(s.sticker);
    grip.hidden = false;
    this._followStickerGrip();
    this._syncStickerTrayState();
  }

  _letStickerGrip() {
    this._stickerChosen = null;
    if (this._el.stickerGrip) this._el.stickerGrip.hidden = true;
    this._syncStickerTrayState();
  }

  _followStickerGrip() {
    for (const b of this._beings) {
      if (b.after && !b.script) {
        b.life.play(b.after);
        b.after = null;
      }
    }
    const grip = this._el.stickerGrip;
    if (!this._stickerChosen || !grip) return;
    const { b, s } = this._stickerChosen;
    if (
      b.gone ||
      !b.d.stuck.includes(s) ||
      (performance.now() - this._stickerIdle > 7000 && !grip.matches(':focus-within, :hover'))
    ) {
      this._letStickerGrip();
      return;
    }
    const { d } = b;
    const [x, y] = this._toScreen(d.origin[0] + (d.left + d.right) / 2, b.up);
    const w = grip.offsetWidth || 140;
    const h = grip.offsetHeight || 40;
    const cw = this._el.setCanvas.clientWidth || 960;
    const ch = this._el.setCanvas.clientHeight || 540;
    const tx = round(max(12, min(cw - w - 12, x - w / 2)));
    const ty = round(max(12, min(ch - h - 96, y + 12)));
    grip.style.transform = `translate(${tx}px, ${ty}px)`;
  }

  // ---- UI state helpers
  _begin() {
    if (this._begun) return;
    this._begun = true;
    this._el.prompt?.classList.add('started');
  }

  _chooseColor(name, quietly = false) {
    if (!COLORS[name]) return;
    this._color = name;
    if (!quietly) {
      if (this._el.stickerTray && !this._el.stickerTray.hidden) {
        this._setStickerPaint(this._stickerPaint === name ? null : name);
      }
      this._chosen = true;
      this._picked = true;
      this._lifted = performance.now();
      if (this._sheet.length) this._startGraceTimer();
      plop();
      this._note(`${COLOR_LABELS[name]} clay`);
    }
    if (this._el.lumps) {
      for (const b of this._el.lumps.children) {
        const on = b.dataset.color === name;
        b.setAttribute('aria-checked', String(on));
        b.tabIndex = on ? 0 : -1;
      }
    }
    this.rootEl?.style.setProperty('--play-now', COLOR_HEX[name]);
    this._layPalette();
    this._refresh();
  }

  _setThick(val) {
    const clamped = max(1, min(40, Math.round(Number(val) || 10)));
    if (this._el.thick) this._el.thick.value = String(clamped);
    this._thick = clamped / 10;
    this._el.linesBtn?.style.setProperty('--play-thick', String(clamped));
  }

  _note(text) {
    clearTimeout(this._notingTimer);
    if (this._el.hint) {
      this._el.hint.textContent = text;
      this._el.hint.hidden = !text;
    }
    this.onStatus(text);
    this._notingTimer = setTimeout(() => {
      this._notingTimer = 0;
      this._tellHint();
    }, 5200);
  }

  _hush() {
    if (this._notingTimer) {
      clearTimeout(this._notingTimer);
      this._notingTimer = 0;
      this._tellHint();
    }
  }

  _tellHint() {
    if (this._notingTimer || !this._el.hint) return;
    if (!this._begun && !this._history.length) {
      this._el.hint.textContent = '';
      this._el.hint.hidden = true;
      return;
    }
    const limbed = this._beings.some((b) => !b.guest && (b.d.pulls.length || b.d.pieces.some((p) => p.over)));
    const at = min(this._history.length, 3);
    const text = at === 2 && limbed ? 'Now draw it a friend!' : HINTS[at];
    this._el.hint.textContent = text;
    this._el.hint.hidden = !text;
  }

  _updateControlsState() {
    if (this._el.undo) this._el.undo.disabled = !this._history.length && !this._sheet.length;
    if (this._el.clear) this._el.clear.disabled = !this._beings.length && !this._sheet.length;
    if (this._el.toStudio) this._el.toStudio.disabled = false;
    this._syncStickerTrayState();
  }

  _notifyCount() {
    this.onCountChange(this._beings.length);
  }

  // ---- Public API
  showHint(msg) {
    this._note(msg);
  }

  isActive() {
    return this._active && this._mounted && !this._disposed;
  }

  pause() {
    this._active = false;
    cancelAnimationFrame(this._resumeRaf);
    this._busyDrawing();
    this._stage?.pause();
    if (this._stickerCarry?.el) {
      this._stickerCarry.el.remove();
      this._stickerCarry = null;
    }
  }

  resume() {
    if (this._disposed || !this._mounted) return;
    this._active = true;
    this._held = false;
    cancelAnimationFrame(this._resumeRaf);
    this._resumeRaf = requestAnimationFrame(() => {
      if (!this._active || this._disposed) return;
      this._syncLayout();
      this._stage?.play();
    });
  }

  finishPending() {
    this._busyDrawing();
    if (this._sheet.length) this._rise();
    this._sculptOn();
    this._letGoPause();
  }

  getCreatures() {
    this.finishPending();
    return this._beings.map((b) => ({
      name: b.name || (b.seed === 46 && b.guest ? 'Clay Cat' : ''),
      seed: b.seed,
      guest: Boolean(b.guest),
      ops: b.ops.map((o) => {
        if (o.stroke) return { stroke: o.stroke.map(([x, y]) => [x, y]), color: o.color, ...(o.width !== undefined ? { width: o.width } : {}) };
        if (o.limb) return { limb: o.limb.map(([x, y]) => [x, y]) };
        if (o.sticker) return { sticker: o.sticker, at: [...o.at], size: o.size, turn: o.turn ?? 0, ...(o.color ? { color: o.color } : {}) };
        if (o.mark) return { mark: { r: o.mark.r, depth: o.mark.depth, path: o.mark.path.map((pt) => ({ p: [...pt.p], n: [...pt.n] })) } };
        return o;
      })
    }));
  }

  applySticker(name) {
    if (!this._mounted || this._disposed || !kit.STICKERS[name]) return;
    this._begin();
    this.finishPending();
    const who = this._stickerTarget();
    if (who) {
      if (!isLetterName(name)) {
        const existing = who.d.stuck.findLast((s) => s.sticker === name);
        if (existing) {
          this._removeSticker(who, existing);
          return;
        }
      }
      this._putSticker(who, name);
    } else {
      this._placeStickerAlone(name, [this._roomFor(1), 0.6]);
    }
  }

  async drawOneForMe() {
    if (this._drawingOne || !this._mounted || this._disposed) return;
    this._begin();
    this.finishPending();
    this._drawingOne = true;
    this._el.drawOne?.setAttribute('aria-disabled', 'true');
    if (this._el.drawOne) this._el.drawOne.disabled = true;

    const sketch = SKETCHES[this._nextSketch++ % SKETCHES.length];
    const h = 1.35;
    const x = this._roomFor(h);
    this._note(`Drawing ${sketch.name}…`);

    if (abs(x) + h / 2 + 0.1 > this._halfWidth()) {
      this._stepBack(abs(x) + h / 2 + 0.1);
      await new Promise((res) => setTimeout(res, this._calm.matches ? 50 : 540));
    }
    if (this._disposed || !this._active) {
      this._drawingOne = false;
      this._el.drawOne?.removeAttribute('aria-disabled');
      if (this._el.drawOne) this._el.drawOne.disabled = false;
      return;
    }

    const worn = this._beings.map((b) => b.ops[0]?.color);
    let curColor = this._color;
    if (!this._chosen || worn.includes(curColor)) {
      curColor = COLOR_NAMES.slice(0, 6).find((n) => !worn.includes(n)) ?? curColor;
    }

    for (let i = 0; i < sketch.lines.length; i++) {
      if (this._disposed || !this._active) break;
      this._busyDrawing();
      const rawLine = sketch.lines[i];
      const curvePts = new THREE.CatmullRomCurve3(
        rawLine.map(([a, b]) => new THREE.Vector3(x + ((a - 50) / 100) * h, ((97 - b) / 100) * h, 0)),
        false,
        'centripetal'
      )
        .getPoints(rawLine.length * 5)
        .map((p) => [p.x, p.y]);
      const lineColor = i
        ? COLOR_NAMES[(COLOR_NAMES.indexOf(curColor) + (i > 1 && sketch.lines.length > 3 ? 2 : 1)) % 6]
        : curColor;
      curColor = lineColor;

      if (!this._calm.matches) {
        for (let k = 3; k <= curvePts.length; k += 5) {
          if (this._disposed || !this._active) break;
          const preview = { points: curvePts, color: lineColor, upTo: k, width: 1 };
          this._inked.add(preview);
          this._paint();
          this._inked.delete(preview);
          await new Promise((res) => setTimeout(res, 24));
        }
      }
      const l = { points: simplifyPoints(curvePts), color: lineColor, closed: kit.isClosed(curvePts), width: 1 };
      this._sheet.push(l);
      this._inked.add(l);
      this._paint();
      await new Promise((res) => setTimeout(res, this._calm.matches ? 0 : 120));
    }

    this._rise(sketch.name);
    this._sculptOn();
    this._letGoPause();

    this._drawingOne = false;
    this._el.drawOne?.removeAttribute('aria-disabled');
    if (this._el.drawOne) this._el.drawOne.disabled = false;
    this._note(`${sketch.name[0].toUpperCase()}${sketch.name.slice(1)} is on the table!`);
  }

  undo() {
    this._lieDown();
    if (this._sheet.length) {
      this._busyDrawing();
      this._wipe([this._sheet.pop()]);
      plop();
      this._startGraceTimer();
      this._updateControlsState();
      return;
    }
    const top = this._history.at(-1);
    if (top?.cleared) {
      const { who, guest, names } = this._history.pop().cleared;
      this._history = who
        .map((w, i) => {
          const b = this._birth(w.ops, { seed: w.seed, quick: true, name: names[i] });
          b.guest = guest[i];
          return { b, made: true };
        })
        .filter(({ b }) => !b.guest);
      plop();
      this._crowded = true;
      this._updateControlsState();
      this._refresh();
      return;
    }
    const last = this._history.pop();
    if (!last) return;
    if (!this._beings.includes(last.b)) {
      this.undo();
      return;
    }
    plop();
    this._letStickerGrip();
    if (last.back) {
      last.back();
    } else if (last.made) {
      this._leave(last.b);
    } else {
      last.b.d.undo();
      last.b.ops.pop();
      last.b.script = this._settle(last.b, null, 0);
    }
    if (this._beings.length) this._crowded = true;
    this._updateControlsState();
    this._refresh();
  }

  clear() {
    this._lieDown();
    this._busyDrawing();
    this._sheet.length = 0;
    this._inked.clear();
    this._wipe();
    if (!this._beings.length) {
      this._updateControlsState();
      return;
    }
    this._history = [{
      cleared: {
        who: this.getCreatures().map(({ seed, ops }) => ({ seed, ops })),
        guest: this._beings.map((b) => Boolean(b.guest)),
        names: this._beings.map((b) => b.name || '')
      }
    }];
    this._letStickerGrip();
    for (const b of [...this._beings]) this._leave(b);
    this._note('A clean sheet. Undo brings them back.');
    plop();
    if (this._tall > BASE_TALL) this._moves.push(this._dolly(BASE_TALL));
    this._updateControlsState();
    this._refresh();
  }

  savePicture() {
    if (!this._stage || !this._el.setCanvas) return;
    this._stage.redraw();
    const out = document.createElement('canvas');
    out.width = this._el.setCanvas.width;
    out.height = this._el.setCanvas.height;
    const g = out.getContext('2d');
    g.drawImage(this._el.setCanvas, 0, 0);
    if (this._el.ink.width && this._el.ink.height) {
      g.drawImage(this._el.ink, 0, 0, out.width, out.height);
    }
    out.toBlob((blobData) => {
      if (!blobData) return;
      const url = URL.createObjectURL(blobData);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'claymotion-play.png';
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      this._note('Saved claymotion-play.png');
    }, 'image/png');
  }

  handleKeyDown(e) {
    if (!this._active || !this._mounted || this._disposed) return false;
    if (e.isComposing) return false;
    const inField = e.target?.isContentEditable || e.target?.closest?.('input, textarea, select, dialog, [contenteditable]:not([contenteditable="false"])');

    // Escape closes open popovers cleanly
    if (e.key === 'Escape') {
      if (this._el.stickerTray && !this._el.stickerTray.hidden) {
        this._el.stickersBtn?.click();
        this._el.stickersBtn?.focus();
        e.preventDefault();
        return true;
      }
      if (this._el.thickPop && !this._el.thickPop.hidden) {
        this._el.linesBtn?.click();
        this._el.linesBtn?.focus();
        e.preventDefault();
        return true;
      }
      if (this._stickerChosen) {
        this._letStickerGrip();
        e.preventDefault();
        return true;
      }
      return false;
    }

    // Undo (Ctrl/Cmd+Z)
    if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'z' && !inField) {
      e.preventDefault();
      this.undo();
      return true;
    }

    if (e.metaKey || e.ctrlKey || e.altKey || e.repeat) return false;
    if (inField && e.target !== this._el.thick) return false;

    // ABC typing while sticker tray is open on the ABC tab
    if (this._el.stickerTray && !this._el.stickerTray.hidden && this._stickerAbc) {
      if (e.key === 'Backspace') {
        e.preventDefault();
        this._eraseLastLetter();
        return true;
      }
      const upper = e.key.toUpperCase();
      const sName = /^[A-Z]$/.test(upper) ? upper : /^[0-9]$/.test(upper) ? `n${upper}` : null;
      if (sName) {
        e.preventDefault();
        this.applySticker(sName);
        return true;
      }
    }

    // 1-8 clay colour keys
    if (/^[1-8]$/.test(e.key)) {
      const name = COLOR_NAMES[Number(e.key) - 1];
      if (name) {
        e.preventDefault();
        this._begin();
        this._chooseColor(name, false);
        return true;
      }
    }

    // [ and ] line thickness keys
    if (e.key === '[' || e.key === ']') {
      e.preventDefault();
      this._begin();
      const cur = Number(this._el.thick?.value) || 10;
      this._setThick(cur + (e.key === '[' ? -3 : 3));
      this._note(`Lines ${this._thick.toFixed(1)} thick`);
      return true;
    }

    return false;
  }

  dispose() {
    if (this._disposed) return;
    this._disposed = true;
    this._active = false;
    cancelAnimationFrame(this._resumeRaf);
    this._busyDrawing();
    clearTimeout(this._notingTimer);
    this._ro?.disconnect();
    this._ro = null;
    this._abort?.abort();
    this._abort = null;
    if (this._stickerCarry?.el) {
      this._stickerCarry.el.remove();
      this._stickerCarry = null;
    }
    this._lieDown();
    for (const b of [...this._beings]) this._leave(b);
    this._stage?.dispose();
    this._stage = null;
    this._live = null;
  }
}
