import {
  ASPECT_PRESETS,
  CAPTION_STYLES,
  CLAY_PALETTE,
  FRAME_SOUNDS,
  MOUTHS,
  QUICK_ACTS,
  SET_IDS,
  clampNum,
  cloneBehindStroke,
  cloneCaption,
  cloneFramePoses,
  clonePose,
  createActor,
  createDefaultCamera,
  createDefaultPose,
  createEmptyProject,
  createFrame,
  createStarterProject,
  hexFromColor,
  interpolateCamera,
  makeId,
  recolorActorOps,
  resolveActorWorldOffset,
  resolveClayColor,
  resolveFrameSet,
  reverseFrames,
  sketchToActorOps,
  stampActIntoFrames
} from './models.js';
import { CLAY_PROPS } from './props.js';
import {
  MAX_ACTORS,
  MAX_BACKGROUND_DATA_LENGTH,
  MAX_FRAMES,
  normalizeProject,
  serializeProjectJson
} from './project.js';
import {
  isClmFileName,
  packageProjectBytes,
  parseProjectBytes
} from './project-package.js';
import {
  createTabGuard,
  readStoredProject,
  writeStoredProject,
  writeUnreadableBackup
} from './storage.js';
import { HistoryStack } from './history.js';
import {
  exportGIF,
  exportMP4,
  exportPNG,
  exportPngZip,
  exportWebM
} from './exporters.js';
import { ClayStageEngine } from './stage-engine.js';
import { StageOverlay } from './stage-overlay.js';
import { colourIn, mend } from './clay/mend.js';
import { SKETCHES } from './clay/sketches.js';
import { playFrameSound, plop, setSound, soundOn, squeak, thup } from './clay/sound.js';
import { ACTS } from './clay/clayalive.js';
import { STICKERS, fitting } from './clay/claystickers.js';
import { isClosed } from './clay/claydoodle.js';
import { PlaySandbox } from './play-sandbox.js';
import { playCreaturesToActors, mergePlayActorsIntoProject } from './play-bridge.js';
import { analyzeSilhouetteBones } from './auto-rig.js';

const THEME_KEY = 'claymotion_theme';
const MODE_KEY = 'claymotion_mode';
const ZOOM_STEPS = [0.25, 0.33, 0.5, 0.67, 0.75, 1, 1.25, 1.5, 2];
const AUTO_RAISE_MS = 900;
const AUTOSAVE_MS = 650;

const $ = (id) => document.getElementById(id);

const MOUTH_LABELS = {
  smile: 'Smile',
  laugh: 'Laugh',
  flat: 'Flat',
  frown: 'Frown',
  oh: 'Oh'
};

const STICKER_LABELS = {
  eyes: 'Eyes',
  glasses: 'Glasses',
  nose: 'Nose',
  moustache: 'Stache',
  smile: 'Smile',
  ears: 'Ears',
  tophat: 'Top Hat',
  bow: 'Bow',
  star: 'Star',
  heart: 'Heart',
  shades: 'Shades',
  bunny: 'Bunny',
  crown: 'Crown',
  tie: 'Tie',
  flower: 'Flower',
  shoes: 'Shoes',
  party: 'Party Hat',
  eye: 'One Eye'
};

const STICKER_KEYS = Object.keys(STICKERS).filter((k) => !STICKERS[k].letter);

const CAPTION_COLORS = [
  { label: 'White', hex: '#ffffff', textColor: '#1d2125' },
  { label: 'Cream', hex: '#fef3c7', textColor: '#1d2125' },
  { label: 'Yellow', hex: '#fef08a', textColor: '#1d2125' },
  { label: 'Sky', hex: '#bae6fd', textColor: '#0f172a' },
  { label: 'Pink', hex: '#fbcfe8', textColor: '#1d2125' },
  { label: 'Dark', hex: '#1d2125', textColor: '#f8fafc' }
];

const isStudioLike = (m = state.mode) => m === 'studio' || m === 'pro';

function normalizeAngle(rad) {
  let a = rad;
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

function nextBoneName(actor) {
  const existing = new Set((actor?.bones || []).map((b) => String(b.name || '').toLowerCase()));
  let idx = (actor?.bones?.length || 0) + 1;
  while (existing.has(`wire ${idx}`) || existing.has(`bone ${idx}`)) idx += 1;
  return `Wire ${idx}`;
}

function isBendableWireKind(kind) {
  return kind === 'pull' || kind === 'piece' || kind === 'bone';
}

function cleanZero(n) {
  const r = round3(n);
  return Object.is(r, -0) || Math.abs(r) < 1e-4 ? 0 : r;
}

function parseWireAngles(raw, segCount) {
  const count = Math.max(1, Math.min(6, segCount | 0));
  const out = new Array(count).fill(0);
  if (Array.isArray(raw)) {
    for (let i = 0; i < count; i++) {
      out[i] = clampNum(raw[i], -2.6, 2.6, 0);
    }
  } else if (Number.isFinite(Number(raw))) {
    out[0] = clampNum(raw, -2.6, 2.6, 0);
  }
  return out;
}

function wireTotalAngle(raw, bone = null) {
  if (Array.isArray(raw)) {
    let sum = 0;
    for (let i = 0; i < raw.length; i++) {
      const v = Number(raw[i]);
      if (Number.isFinite(v)) sum += v;
    }
    return sum;
  }
  if (raw !== undefined && raw !== null && Number.isFinite(Number(raw))) {
    return Number(raw);
  }
  if (bone && Number.isFinite(Number(bone.totalAngle))) return Number(bone.totalAngle);
  if (bone && Array.isArray(bone.angles)) {
    let sum = 0;
    for (let i = 0; i < bone.angles.length; i++) {
      const v = Number(bone.angles[i]);
      if (Number.isFinite(v)) sum += v;
    }
    return sum;
  }
  return Number(bone?.angle) || 0;
}

function wireHasBend(raw) {
  if (Array.isArray(raw)) {
    return raw.some((v) => Number.isFinite(Number(v)) && Math.abs(Number(v)) > 1e-4);
  }
  return Number.isFinite(Number(raw)) && Math.abs(Number(raw)) > 1e-4;
}

function distributeCurlAngles(totalRad, segCount) {
  const count = Math.max(1, Math.min(6, segCount | 0));
  const rad = Number(totalRad) || 0;
  if (count <= 1) return cleanZero(clampNum(rad, -2.6, 2.6, 0));
  if (Math.abs(rad) < 1e-4) return new Array(count).fill(0);

  let weights;
  if (count === 2) {
    weights = [0.55, 0.45];
  } else if (count === 3) {
    weights = [0.45, 0.35, 0.25];
  } else {
    weights = Array.from({ length: count }, (_, i) => 1 - 0.45 * (i / (count - 1)));
  }
  const sumW = weights.reduce((s, w) => s + w, 0) || 1;
  return weights.map((w) => cleanZero(clampNum((rad * w) / sumW, -2.1, 2.1, 0)));
}

function evalWireFK(restNodes, angles) {
  const M = restNodes.length;
  const pts = new Array(M);
  pts[0] = [Number(restNodes[0][0]) || 0, Number(restNodes[0][1]) || 0];
  let cum = 0;
  for (let j = 0; j < M - 1; j++) {
    cum += Number(angles[j]) || 0;
    const c = Math.cos(cum);
    const s = Math.sin(cum);
    const dx = (Number(restNodes[j + 1][0]) || 0) - (Number(restNodes[j][0]) || 0);
    const dy = (Number(restNodes[j + 1][1]) || 0) - (Number(restNodes[j][1]) || 0);
    pts[j + 1] = [
      pts[j][0] + dx * c - dy * s,
      pts[j][1] + dx * s + dy * c
    ];
  }
  return pts;
}

function solvePipeCleanerIK({
  restNodes,
  angles,
  segIndex,
  segT = 1,
  targetX,
  targetY,
  buckleSign = 1
}) {
  const K = restNodes.length - 1;
  if (K <= 0) return [];
  const s = Math.max(0, Math.min(K - 1, segIndex | 0));
  const t = s === 0 ? Math.max(0.25, Math.min(1, Number(segT) || 1)) : Math.max(0.05, Math.min(1, Number(segT) || 1));
  const out = parseWireAngles(angles, K);
  const MAX_SEG = 2.1;

  // Single active segment (bead 1 or segment 0): swing directly around root, keeping downstream intact
  if (s === 0) {
    const pts = evalWireFK(restNodes, out);
    const qx = pts[0][0] + t * (pts[1][0] - pts[0][0]) - pts[0][0];
    const qy = pts[0][1] + t * (pts[1][1] - pts[0][1]) - pts[0][1];
    const tx = targetX - pts[0][0];
    const ty = targetY - pts[0][1];
    if (Math.hypot(qx, qy) > 1e-5 && Math.hypot(tx, ty) > 1e-5) {
      const delta = normalizeAngle(Math.atan2(ty, tx) - Math.atan2(qy, qx));
      out[0] = clampNum(out[0] + delta, -MAX_SEG, MAX_SEG, 0);
    }
    return out;
  }

  // Gently break straight collinear inward compression so pushing a straight wire bows smoothly
  let maxAbs = 0;
  for (let j = 0; j <= s; j++) maxAbs = Math.max(maxAbs, Math.abs(out[j]));
  if (maxAbs < 0.04) {
    const pts = evalWireFK(restNodes, out);
    const qx = pts[s][0] + t * (pts[s + 1][0] - pts[s][0]);
    const qy = pts[s][1] + t * (pts[s + 1][1] - pts[s][1]);
    const rQ = Math.hypot(qx - pts[0][0], qy - pts[0][1]);
    const rT = Math.hypot(targetX - pts[0][0], targetY - pts[0][1]);
    const angDiff = Math.abs(
      normalizeAngle(
        Math.atan2(targetY - pts[0][1], targetX - pts[0][0]) -
        Math.atan2(qy - pts[0][1], qx - pts[0][0])
      )
    );
    if (rT < rQ * 0.94 && angDiff < 0.08) {
      const sign = buckleSign >= 0 ? 1 : -1;
      out[0] = clampNum(out[0] + 0.06 * sign, -MAX_SEG, MAX_SEG, 0);
      out[1] = clampNum(out[1] - 0.1 * sign, -MAX_SEG, MAX_SEG, 0);
    }
  }

  // Smooth damped multi-iteration 2D CCD IK over upstream joints [0 .. s] only
  const ITERS = 15;
  for (let iter = 0; iter < ITERS; iter++) {
    let converged = false;
    for (let j = s; j >= 0; j--) {
      const pts = evalWireFK(restNodes, out);
      const qx = pts[s][0] + t * (pts[s + 1][0] - pts[s][0]);
      const qy = pts[s][1] + t * (pts[s + 1][1] - pts[s][1]);
      if (Math.hypot(targetX - qx, targetY - qy) < 1e-4) {
        converged = true;
        break;
      }
      const px = pts[j][0];
      const py = pts[j][1];
      const vx = qx - px;
      const vy = qy - py;
      const wx = targetX - px;
      const wy = targetY - py;
      if (Math.hypot(vx, vy) < 1e-4 || Math.hypot(wx, wy) < 1e-4) continue;

      const delta = normalizeAngle(Math.atan2(wy, wx) - Math.atan2(vy, vx));
      const frac = j / s; // 0 at root -> 1 at distal active joint
      const stiff = 0.55 + 0.45 * frac;
      const headRoom = clampNum(1 - (Math.abs(out[j]) / MAX_SEG) * 0.42, 0.35, 1, 1);
      const step = clampNum(delta * 0.44 * stiff * headRoom, -0.32, 0.32, 0);
      out[j] = clampNum(out[j] + step, -MAX_SEG, MAX_SEG, 0);
    }
    if (converged) break;
  }

  return out;
}

function pointToSegmentDist(px, py, ax, ay, bx, by) {
  const vx = bx - ax;
  const vy = by - ay;
  const len2 = vx * vx + vy * vy;
  if (len2 <= 1e-10) return Math.hypot(px - ax, py - ay);
  const t = Math.max(0, Math.min(1, ((px - ax) * vx + (py - ay) * vy) / len2));
  return Math.hypot(px - (ax + vx * t), py - (ay + vy * t));
}

function simplifyWirePoints(rawPts, maxPts = 6) {
  if (!Array.isArray(rawPts) || rawPts.length < 2) return [];
  const pts = [];
  for (let i = 0; i < rawPts.length; i++) {
    const p = rawPts[i];
    if (!Array.isArray(p) || !Number.isFinite(p[0]) || !Number.isFinite(p[1])) continue;
    const prev = pts[pts.length - 1];
    if (!prev || i === rawPts.length - 1 || Math.hypot(p[0] - prev[0], p[1] - prev[1]) >= 0.015) {
      pts.push([cleanZero(p[0]), cleanZero(p[1])]);
    }
  }
  if (pts.length < 2) return [];
  const first = pts[0];
  const last = pts[pts.length - 1];
  const chordLen = Math.hypot(last[0] - first[0], last[1] - first[1]);

  let maxDev = 0;
  for (let i = 1; i < pts.length - 1; i++) {
    const d = pointToSegmentDist(pts[i][0], pts[i][1], first[0], first[1], last[0], last[1]);
    if (d > maxDev) maxDev = d;
  }
  const straightTol = Math.max(0.03, chordLen * 0.08);
  if (pts.length === 2 || maxDev < straightTol) {
    return [first, last];
  }

  // Iteratively keep the highest-deviation interior points (greedy RDP up to maxPts)
  const keepIdx = [0, pts.length - 1];
  const refineTol = Math.max(0.02, chordLen * 0.045);
  while (keepIdx.length < maxPts) {
    let bestIdx = -1;
    let bestDist = 0;
    for (let s = 0; s < keepIdx.length - 1; s++) {
      const i0 = keepIdx[s];
      const i1 = keepIdx[s + 1];
      const a = pts[i0];
      const b = pts[i1];
      for (let k = i0 + 1; k < i1; k++) {
        const d = pointToSegmentDist(pts[k][0], pts[k][1], a[0], a[1], b[0], b[1]);
        if (d > bestDist) {
          bestDist = d;
          bestIdx = k;
        }
      }
    }
    if (bestIdx < 0 || (keepIdx.length >= 3 && bestDist < refineTol)) break;
    keepIdx.push(bestIdx);
    keepIdx.sort((a, b) => a - b);
  }

  return keepIdx.map((idx) => pts[idx]);
}

const state = {
  mode: 'studio',
  playSandbox: null,
  playMountPromise: null,
  pendingTransferActors: null,

  // Pro mode pipe-cleaner wire rigging
  showBones: true,
  activeBoneId: null,
  hoverBoneId: null,
  activeBoneHit: null,
  hoverBoneHit: null,
  boneDraft: null,
  cachedSkeleton: null,
  lastBoneTap: null,
  lastWireStraightenAt: 0,

  project: createStarterProject(),
  currentFrameIndex: 0,
  selectedActorId: null,
  tool: 'pose',
  lastForegroundTool: 'pose',
  playing: false,
  panelsHidden: false,
  zoomMode: 'fit',
  zoom: 1,
  effectiveZoom: 1,
  dirty: false,
  autosavePaused: false,
  autosaveTimer: null,
  saveSeq: 0,
  unreadableBackup: null,

  // Drawing / sculpting options
  clayColor: '#db3f28',
  strokeWidth: 1,
  autoEyes: true,
  drawOnSelected: false,

  // Behind 2D layer options
  behindTool: 'brush',
  behindColor: '#2e2b30',
  behindSize: 16,

  // Stickers options
  selectedSticker: 'tophat',
  stickerColor: '#2e2b30',
  stickerSize: 0.4,
  stickerTurn: 0,

  // Library modal
  libraryTab: 'creatures',
  libraryColor: '#db3f28',
  libraryColorTouched: false,

  // Captions / speech bubbles
  selectedCaptionId: null,

  // Pending paper ink strokes before raising into 3D clay
  pendingStrokes: [],
  autoRaiseTimer: null,

  // Active pointer interaction
  drag: null,
  hoverHandle: null,
  behindCursor: null,
  statusPill: null,
  overlayRect: null,
  overlayMoveRafId: null,
  pendingDragMove: null,
  pendingHoverMove: null,

  // Thumbnails
  thumbCache: new Map(),
  dirtyThumbs: new Set(),
  thumbTimer: null,

  // Playback loop
  rafId: null,
  playFrameIndex: 0,
  playFrameStart: 0,
  playBoilIndex: 0,
  lastPlayedSoundFrame: -1,

  // History
  history: new HistoryStack(80),

  // Confirm modal resolver
  confirmResolver: null,

  // Export busy flag
  exporting: false,

  // Toast timer
  toastTimer: null,

  // Tab guard
  tabGuard: null,

  // Overlay/viewport sizing
  displayWidth: 960,
  displayHeight: 540
};

// Cached DOM references
const dom = {};
function cacheDom() {
  const ids = [
    'topbar', 'mode-switcher', 'mode-play', 'mode-studio', 'mode-pro', 'play-shell',
    'file-menu-btn', 'file-menu', 'menu-new', 'menu-open', 'menu-save', 'menu-library', 'menu-reverse', 'menu-whats-new',
    'project-file-input', 'project-name', 'save-indicator', 'save-dot', 'save-text',
    'btn-undo', 'btn-redo', 'btn-sound', 'btn-theme', 'btn-help',
    'export-menu-btn', 'export-menu', 'export-mp4', 'export-webm', 'export-gif', 'export-png', 'export-zip',
    'tool-pose', 'tool-rig', 'tool-draw', 'tool-pull', 'tool-dent', 'tool-stickers', 'tool-text', 'tool-library', 'tool-behind',
    'canvas-shell', 'canvas-area', 'stage-viewport', 'stage-webgl', 'stage-onion', 'stage-overlay',
    'draw-action-bar', 'btn-finish-clay', 'btn-undo-ink', 'btn-clear-ink',
    'zoom-out', 'zoom-label', 'zoom-in', 'zoom-fit', 'btn-show-bones', 'panels-toggle', 'panels-show', 'toast',
    'tab-puppet', 'tab-stage', 'panel-puppet', 'panel-stage',
    'sec-draw-opts', 'clay-color-grid', 'clay-custom-color', 'clay-color-dot',
    'stroke-width', 'stroke-width-val', 'chk-auto-eyes', 'chk-draw-on-selected',
    'sec-behind-opts', 'behind-tool-brush', 'behind-tool-eraser', 'behind-color-grid',
    'behind-custom-color', 'behind-brush-size', 'behind-brush-size-val', 'btn-clear-behind',
    'sec-stickers', 'sticker-grid', 'sticker-letter-input', 'btn-add-letter',
    'sticker-color-grid', 'sticker-size', 'sticker-size-val', 'sticker-turn', 'sticker-turn-val',
    'btn-unstick-last',
    'sec-text', 'btn-add-caption', 'caption-editor', 'caption-text',
    'caption-style-buttons', 'caption-tail-buttons', 'caption-size', 'caption-size-val',
    'caption-color-grid', 'btn-del-caption',
    'sec-pose', 'sec-bones', 'bone-list', 'btn-reset-bones', 'btn-auto-rig', 'btn-add-bone-mode', 'btn-clear-custom-bones',
    'actor-select-list', 'actor-name-input', 'chk-actor-visible',
    'btn-flip-actor', 'recolor-input', 'btn-recolor-all', 'pose-parent', 'fine-pose-details', 'pose-legs-wrap',
    'pose-z', 'pose-z-val', 'pose-scale', 'pose-scale-val', 'pose-squash', 'pose-squash-val',
    'pose-bend', 'pose-bend-val', 'pose-lean', 'pose-lean-val', 'pose-turn', 'pose-turn-val',
    'pose-twist', 'pose-twist-val', 'pose-sway', 'pose-sway-val', 'pose-step', 'pose-step-val',
    'pose-lift', 'pose-lift-val', 'btn-reset-pose', 'gaze-pad', 'gaze-dot',
    'pose-shut', 'pose-shut-val', 'mouth-buttons', 'chk-act-mirror', 'acts-grid',
    'btn-undo-sculpt', 'btn-dup-actor', 'btn-del-actor', 'sec-pose-empty',
    'set-cards', 'words-row', 'words-input', 'btn-apply-words',
    'light-buttons', 'btn-set-all-frames', 'backdrop-color-grid', 'backdrop-custom-color',
    'bg-image-input', 'btn-upload-bg', 'btn-clear-bg', 'aspect-buttons',
    'cam-zoom', 'cam-zoom-val', 'cam-pan-x', 'cam-pan-x-val', 'cam-pan-y', 'cam-pan-y-val', 'btn-cam-reset',
    'frame-hold-dec', 'frame-hold-val', 'frame-hold-inc', 'curve-straight', 'curve-curved', 'ease-buttons',
    'frame-sound-select', 'btn-test-sound',
    'frame-counter', 'pb-first', 'pb-prev', 'pb-play', 'pb-next', 'pb-last',
    'fps-slider', 'fps-val', 'btn-loop', 'btn-tween', 'btn-boil',
    'btn-onion', 'btn-onion-more', 'onion-menu',
    'onion-before-dec', 'onion-before-val', 'onion-before-inc',
    'onion-after-dec', 'onion-after-val', 'onion-after-inc',
    'onion-opacity', 'onion-opacity-val',
    'btn-dup-frame', 'btn-add-frame', 'btn-move-left', 'btn-move-right', 'btn-del-frame', 'frame-strip',
    'library-modal', 'lib-tab-creatures', 'lib-tab-props', 'library-color-grid', 'library-grid', 'library-close',
    'play-transfer-modal', 'transfer-title', 'transfer-body', 'transfer-add', 'transfer-replace', 'transfer-cancel',
    'confirm-modal', 'confirm-title', 'confirm-body', 'confirm-save-first', 'confirm-cancel', 'confirm-ok',
    'export-modal', 'export-title', 'export-status', 'export-bar', 'export-close',
    'help-modal', 'help-close',
    'whats-new-modal', 'whats-new-close',
    'recovery-modal', 'recovery-download', 'recovery-discard'
  ];
  for (const id of ids) {
    dom[id] = $(id);
  }
}

let engine = null;
let overlay = null;

// ============================================================================
// Helpers
// ============================================================================

function currentFrame() {
  if (!state.project.frames.length) {
    state.project.frames.push(createFrame({ id: makeId('frame'), hold: 1, poses: {} }));
  }
  state.currentFrameIndex = Math.max(0, Math.min(state.project.frames.length - 1, state.currentFrameIndex));
  return state.project.frames[state.currentFrameIndex];
}

function selectedActor() {
  return state.project.cast.find((a) => a.id === state.selectedActorId) || null;
}

function ensurePose(frame, actorId) {
  if (!frame.poses[actorId]) {
    frame.poses[actorId] = createDefaultPose();
  }
  return frame.poses[actorId];
}

function round3(n) {
  return Math.round(n * 1000) / 1000;
}

function formatSketchTitle(raw) {
  const cleaned = String(raw || 'Puppet').replace(/^(a|an)\s+/i, '').trim();
  return cleaned
    .split(/\s+/)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}

function contrastColor(hex) {
  const n = resolveClayColor(hex, 0xdb3f28);
  const lum = (((n >> 16) & 255) * 299 + ((n >> 8) & 255) * 587 + (n & 255) * 114) / 1000;
  return lum < 120 ? '#f1e6cf' : '#2e2b30';
}

function safeFileStem(name) {
  return String(name || 'claymotion')
    .trim()
    .replace(/[<>:"/\\|?*\x00-\x1f]+/g, '-')
    .replace(/\s+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60) || 'claymotion';
}

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

function toast(msg, duration = 2400) {
  const el = dom['toast'];
  if (!el) return;
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(state.toastTimer);
  state.toastTimer = setTimeout(() => {
    el.classList.remove('show');
  }, duration);
}

function setModalOpen(el, open) {
  if (!el) return;
  el.hidden = !open;
  el.classList.toggle('show', open);
}

function isModalOpen(el) {
  return Boolean(el && !el.hidden);
}

let activeMenu = null;

function clearMenuPosition(menuEl) {
  if (!menuEl) return;
  menuEl.style.left = '';
  menuEl.style.top = '';
  menuEl.style.right = '';
  menuEl.style.bottom = '';
  menuEl.style.maxWidth = '';
  menuEl.style.maxHeight = '';
}

function positionMenu(menuEl, btnEl, { align = 'left', placement = 'below' } = {}) {
  if (!menuEl || !btnEl || menuEl.hidden) return;
  const margin = 8;
  const gap = 6;
  const vv = window.visualViewport;
  const vpLeft = vv ? vv.offsetLeft : 0;
  const vpTop = vv ? vv.offsetTop : 0;
  const vpW = vv ? vv.width : window.innerWidth;
  const vpH = vv ? vv.height : window.innerHeight;
  const maxW = Math.max(160, Math.floor(vpW - margin * 2));

  menuEl.style.right = 'auto';
  menuEl.style.bottom = 'auto';
  menuEl.style.maxWidth = `${maxW}px`;
  menuEl.style.maxHeight = '';

  const btnRect = btnEl.getBoundingClientRect();
  const menuRect = menuEl.getBoundingClientRect();
  const mw = Math.min(menuRect.width || 204, maxW);
  const mh = menuRect.height || 0;

  let left = btnRect.left;
  if (align === 'right') left = btnRect.right - mw;
  else if (align === 'center') left = btnRect.left + btnRect.width / 2 - mw / 2;
  left = Math.max(vpLeft + margin, Math.min(vpLeft + vpW - mw - margin, left));

  const spaceBelow = vpTop + vpH - margin - (btnRect.bottom + gap);
  const spaceAbove = (btnRect.top - gap) - (vpTop + margin);

  let effectivePlacement = placement;
  if (placement === 'below' && spaceBelow < Math.min(mh, 220) && spaceAbove > spaceBelow) {
    effectivePlacement = 'above';
  } else if (placement === 'above' && spaceAbove < Math.min(mh, 220) && spaceBelow > spaceAbove) {
    effectivePlacement = 'below';
  }

  let top;
  let maxH;
  if (effectivePlacement === 'above') {
    maxH = Math.max(120, Math.floor(spaceAbove));
    const shownH = Math.min(mh, maxH);
    top = Math.max(vpTop + margin, btnRect.top - gap - shownH);
  } else {
    maxH = Math.max(120, Math.floor(spaceBelow));
    top = Math.max(vpTop + margin, Math.min(vpTop + vpH - margin - 120, btnRect.bottom + gap));
  }

  menuEl.style.left = `${Math.round(left)}px`;
  menuEl.style.top = `${Math.round(top)}px`;
  menuEl.style.maxHeight = `${maxH}px`;
}

function closeAllMenus() {
  if (dom['file-menu']) {
    dom['file-menu'].hidden = true;
    dom['file-menu'].classList.remove('open');
    clearMenuPosition(dom['file-menu']);
  }
  if (dom['file-menu-btn']) dom['file-menu-btn'].setAttribute('aria-expanded', 'false');

  if (dom['export-menu']) {
    dom['export-menu'].hidden = true;
    dom['export-menu'].classList.remove('open');
    clearMenuPosition(dom['export-menu']);
  }
  if (dom['export-menu-btn']) dom['export-menu-btn'].setAttribute('aria-expanded', 'false');

  if (dom['onion-menu']) {
    dom['onion-menu'].hidden = true;
    dom['onion-menu'].classList.remove('open');
    clearMenuPosition(dom['onion-menu']);
  }
  if (dom['btn-onion-more']) dom['btn-onion-more'].setAttribute('aria-expanded', 'false');
  activeMenu = null;
}

function toggleMenu(menuEl, btnEl, opts = { align: 'left', placement: 'below' }) {
  if (!menuEl || !btnEl) return;
  const opening = menuEl.hidden;
  closeAllMenus();
  if (opening) {
    menuEl.hidden = false;
    menuEl.classList.add('open');
    btnEl.setAttribute('aria-expanded', 'true');
    activeMenu = { menuEl, btnEl, opts };
    positionMenu(menuEl, btnEl, opts);
    requestAnimationFrame(() => {
      if (activeMenu?.menuEl === menuEl && !menuEl.hidden) {
        positionMenu(menuEl, btnEl, opts);
      }
    });
  }
}

function updateSaveIndicator(mode, text) {
  const dot = dom['save-dot'];
  const label = dom['save-text'];
  const wrap = dom['save-indicator'];
  if (wrap) wrap.dataset.state = mode;
  if (dot) dot.dataset.state = mode;
  if (label) label.textContent = text;
}

function setDirty(isDirty = true) {
  state.dirty = isDirty;
  if (state.autosavePaused) {
    updateSaveIndicator('paused', 'Paused (other tab)');
    return;
  }
  if (!isDirty) {
    updateSaveIndicator('saved', 'Saved');
    return;
  }
  updateSaveIndicator('dirty', 'Saving…');
  clearTimeout(state.autosaveTimer);
  state.autosaveTimer = setTimeout(() => {
    persistDraft();
  }, AUTOSAVE_MS);
}

async function persistDraft() {
  if (state.autosavePaused) return;
  const seq = ++state.saveSeq;
  updateSaveIndicator('saving', 'Saving…');
  try {
    const payload = {
      version: 1,
      name: state.project.name,
      projectJson: serializeProjectJson(state.project),
      updatedAt: Date.now()
    };
    await writeStoredProject(payload);
    if (seq === state.saveSeq && !state.autosavePaused) {
      updateSaveIndicator('saved', 'Saved');
    }
  } catch (err) {
    console.warn('Autosave failed:', err);
    if (seq === state.saveSeq) {
      updateSaveIndicator('error', 'Not saved');
    }
  }
}

// ============================================================================
// History (Undo / Redo)
// ============================================================================

function pushUndoSnapshot() {
  try {
    state.history.push(serializeProjectJson(state.project), {
      frameIndex: state.currentFrameIndex,
      selectedActorId: state.selectedActorId
    });
    updateUndoRedoButtons();
  } catch (err) {
    console.warn('Undo snapshot failed:', err);
  }
}

function updateUndoRedoButtons() {
  if (dom['btn-undo']) dom['btn-undo'].disabled = !state.history.canUndo();
  if (dom['btn-redo']) dom['btn-redo'].disabled = !state.history.canRedo();
}

function applySnapshotEntry(entry) {
  if (!entry) return;
  const parsed = normalizeProject(JSON.parse(entry.json));
  state.project = parsed;
  state.currentFrameIndex = clampNum(
    entry.meta?.frameIndex ?? state.currentFrameIndex,
    0,
    Math.max(0, parsed.frames.length - 1),
    0
  );
  const keepId = entry.meta?.selectedActorId ?? state.selectedActorId;
  state.selectedActorId = parsed.cast.some((a) => a.id === keepId)
    ? keepId
    : (parsed.cast[0]?.id || null);

  state.dirtyThumbs.clear();
  for (const f of parsed.frames) state.dirtyThumbs.add(f.id);

  engine?.invalidateOnionCache();
  engine?.setBackgroundImageUrl(parsed.stage.backgroundImage || null, () => {
    renderCurrentFrame();
  });
  engine?.syncStage(parsed);
  engine?.syncCast(parsed.cast);
  resizeStageViewport();
  renderCurrentFrame();
  syncAllUI();
  scheduleThumbnailCapture();
  setDirty(true);
}

function undo() {
  if (state.playing) stopPlayback();
  if (state.pendingStrokes.length > 0) {
    undoPendingInk();
    return;
  }
  const currentJson = serializeProjectJson(state.project);
  const prev = state.history.undo(currentJson, {
    frameIndex: state.currentFrameIndex,
    selectedActorId: state.selectedActorId
  });
  if (!prev) return;
  applySnapshotEntry(prev);
  updateUndoRedoButtons();
  toast('Undid last change', 1400);
}

function redo() {
  if (state.playing) stopPlayback();
  const currentJson = serializeProjectJson(state.project);
  const next = state.history.redo(currentJson, {
    frameIndex: state.currentFrameIndex,
    selectedActorId: state.selectedActorId
  });
  if (!next) return;
  applySnapshotEntry(next);
  updateUndoRedoButtons();
  toast('Redid change', 1400);
}

// ============================================================================
// Viewport Sizing & Rendering
// ============================================================================

function computeEffectiveZoom() {
  const shell = dom['canvas-shell'] || dom['canvas-area'];
  const stageW = state.project.stage.width || 960;
  const stageH = state.project.stage.height || 540;
  if (!shell) return state.zoom;

  const rect = shell.getBoundingClientRect();
  const availW = Math.max(240, rect.width - 36);
  const availH = Math.max(160, rect.height - 64);
  const fitZoom = Math.min(availW / stageW, availH / stageH, 1.5);
  return state.zoomMode === 'fit' ? Math.max(0.15, fitZoom) : state.zoom;
}

function resizeStageViewport() {
  if (!dom['stage-viewport'] || !engine || !overlay) return;
  state.overlayRect = null;
  const stageW = state.project.stage.width || 960;
  const stageH = state.project.stage.height || 540;
  const zoom = computeEffectiveZoom();
  state.effectiveZoom = zoom;

  const displayW = Math.max(160, Math.round(stageW * zoom));
  const displayH = Math.max(90, Math.round(stageH * zoom));
  state.displayWidth = displayW;
  state.displayHeight = displayH;

  dom['stage-viewport'].style.width = `${displayW}px`;
  dom['stage-viewport'].style.height = `${displayH}px`;

  if (dom['zoom-label']) {
    dom['zoom-label'].textContent = `${Math.round(zoom * 100)}%`;
  }

  engine.resize(stageW, stageH);
  overlay.resize(displayW, displayH, Math.min(window.devicePixelRatio || 1, 2));
  renderOverlay();
}

function setZoomManual(nextZoom) {
  state.zoomMode = 'manual';
  state.zoom = clampNum(nextZoom, 0.25, 2.5, 1);
  resizeStageViewport();
  renderCurrentFrame();
}

function stepZoom(dir) {
  const cur = state.effectiveZoom;
  if (dir > 0) {
    const next = ZOOM_STEPS.find((z) => z > cur + 0.02) ?? ZOOM_STEPS[ZOOM_STEPS.length - 1];
    setZoomManual(next);
  } else {
    const next = [...ZOOM_STEPS].reverse().find((z) => z < cur - 0.02) ?? ZOOM_STEPS[0];
    setZoomManual(next);
  }
}

function currentBounds() {
  if (!engine || !state.selectedActorId) return null;
  return engine.projectActorBounds(state.selectedActorId, state.overlayRect);
}

const EMPTY_ARRAY = Object.freeze([]);

function renderOverlay({ interactive = false } = {}) {
  if (!overlay) return;
  const frame = currentFrame();
  const actor = selectedActor();
  const pose = actor ? frame.poses[actor.id] : null;
  const bounds = !state.playing && state.tool === 'pose' ? currentBounds() : null;

  let liveStroke = null;
  if (state.drag?.kind === 'draw' && state.drag.cssPoints.length > 0) {
    liveStroke = {
      points: state.drag.cssPoints,
      color: state.clayColor,
      width: Math.max(3, state.strokeWidth * 7)
    };
  }

  const pendingCssStrokes = state.pendingStrokes.length > 0
    ? state.pendingStrokes.map((s) => ({
        points: s.points.map(([wx, wy]) => engine.worldToCanvasCss(wx, wy, 0)),
        color: s.color,
        width: Math.max(3, (s.width ?? 1) * 7)
      }))
    : EMPTY_ARRAY;

  let livePull = null;
  if (state.drag?.kind === 'pull' && state.drag.cssPoints.length > 0) {
    livePull = {
      points: state.drag.cssPoints,
      color: state.drag.color || state.clayColor
    };
  }

  const behindCursor = state.tool === 'behind' && state.behindCursor && !state.playing
    ? {
        x: state.behindCursor.x,
        y: state.behindCursor.y,
        size: state.behindSize * (state.displayWidth / Math.max(1, state.project.stage.width)),
        tool: state.behindTool,
        color: state.behindColor
      }
    : null;

  const isDraggingPose =
    state.drag?.kind === 'body' || state.drag?.kind === 'handle' || state.drag?.kind === 'bone';
  const isDraggingMove =
    state.drag?.kind === 'body' ||
    (state.drag?.kind === 'handle' && state.drag.handle === 'move');

  let motionPath = null;
  if (
    state.tool === 'pose' &&
    !state.playing &&
    state.selectedActorId &&
    state.project.frames.length > 1
  ) {
    if (isDraggingMove || (interactive && isDraggingPose && !state.drag?.cachedMotionPath)) {
      motionPath = null;
    } else if (isDraggingPose && state.drag?.cachedMotionPath) {
      motionPath = state.drag.cachedMotionPath;
    } else if (typeof engine?.getMotionPathPoints === 'function') {
      motionPath = engine.getMotionPathPoints(state.project, state.selectedActorId, state.currentFrameIndex, 4);
    }
  }

  const showBonesNow = state.mode === 'pro' && Boolean(state.showBones);
  let skeleton = null;
  if (
    showBonesNow &&
    !state.playing &&
    state.selectedActorId &&
    (state.tool === 'pose' || state.tool === 'rig') &&
    typeof engine?.projectActorSkeleton === 'function'
  ) {
    skeleton = engine.projectActorSkeleton(state.selectedActorId, state.overlayRect);
  }
  state.cachedSkeleton = skeleton;

  overlay.render({
    bounds,
    pose,
    activeHandle: state.drag?.kind === 'handle' ? state.drag.handle : null,
    hoverHandle: state.hoverHandle,
    skeleton,
    showBones: showBonesNow,
    activeBoneId: state.activeBoneId,
    hoverBoneId: state.hoverBoneId,
    activeBoneHit: state.activeBoneHit,
    hoverBoneHit: state.hoverBoneHit,
    boneDraft: state.boneDraft,
    pendingStrokes: pendingCssStrokes,
    liveStroke,
    livePull,
    behindCursor,
    tool: state.tool,
    playing: state.playing,
    statusPill: state.statusPill,
    motionPath,
    captions: Array.isArray(frame.captions) ? frame.captions : [],
    selectedCaptionId: state.selectedCaptionId,
    interactive
  });
}

function renderCurrentFrame({
  boilFrame = state.currentFrameIndex,
  nextIndex = state.currentFrameIndex,
  tweenT = 0,
  interactive = false
} = {}) {
  if (!engine) return;
  engine.applyFrame(state.project, state.currentFrameIndex, {
    nextIndex,
    tweenT,
    boilFrame,
    showOnion: !state.playing && Boolean(state.project.stage.onion?.enabled),
    interactive
  });
  renderOverlay({ interactive });
}

// ============================================================================
// Dirty-Frame Thumbnails
// ============================================================================

function markFrameDirty(frameIndex = state.currentFrameIndex) {
  const frame = state.project.frames[frameIndex];
  if (!frame) return;
  state.dirtyThumbs.add(frame.id);
  engine?.invalidateOnionCache(frameIndex);
  scheduleThumbnailCapture();
}

function markAllFramesDirty() {
  for (const f of state.project.frames) state.dirtyThumbs.add(f.id);
  engine?.invalidateOnionCache();
  scheduleThumbnailCapture();
}

function scheduleThumbnailCapture(delayMs = 160) {
  if (state.playing || state.thumbTimer) return;
  state.thumbTimer = setTimeout(() => {
    state.thumbTimer = null;
    captureDirtyThumbnail();
  }, delayMs);
}

function captureDirtyThumbnail() {
  if (!engine || !isStudioLike() || state.playing || state.drag || state.exporting) return;
  const frames = state.project.frames;
  const cur = currentFrame();
  if (!cur) return;

  // Prune stale frame IDs no longer in the project
  const validIds = new Set(frames.map((f) => f.id));
  for (const id of [...state.dirtyThumbs]) {
    if (!validIds.has(id)) state.dirtyThumbs.delete(id);
  }

  // Capture current frame first if dirty or uncached
  if (state.dirtyThumbs.has(cur.id) || !state.thumbCache.has(cur.id)) {
    try {
      const url = engine.captureThumbnail(144, 81);
      if (url) {
        state.thumbCache.set(cur.id, url);
        state.dirtyThumbs.delete(cur.id);
        updateThumbImage(cur.id, url);
      }
    } catch (err) {
      console.warn('Thumbnail capture failed:', err);
    }
  }

  // Drain up to 4 other dirty/uncached frames per slice
  let capturedOthers = 0;
  const maxBatch = 4;
  for (let i = 0; i < frames.length && capturedOthers < maxBatch; i++) {
    const f = frames[i];
    if (f.id === cur.id) continue;
    if (!state.dirtyThumbs.has(f.id) && state.thumbCache.has(f.id)) continue;
    try {
      const url = engine.captureFrameThumbnail(state.project, i, 144, 81);
      if (url) {
        state.thumbCache.set(f.id, url);
        state.dirtyThumbs.delete(f.id);
        updateThumbImage(f.id, url);
      }
      capturedOthers += 1;
    } catch (err) {
      console.warn('Background thumbnail capture failed:', err);
      state.dirtyThumbs.delete(f.id);
      break;
    }
  }

  if (capturedOthers > 0) {
    renderCurrentFrame();
  }

  const hasRemaining = frames.some((f) => state.dirtyThumbs.has(f.id) || !state.thumbCache.has(f.id));
  if (hasRemaining) {
    scheduleThumbnailCapture(24);
  }
}

function updateThumbImage(frameId, dataUrl) {
  const img = dom['frame-strip']?.querySelector(`img[data-frame-id="${frameId}"]`);
  if (img && img.src !== dataUrl) {
    img.src = dataUrl;
  }
}

// ============================================================================
// Tool Switching
// ============================================================================

function setTool(nextTool) {
  const valid = ['pose', 'rig', 'draw', 'pull', 'dent', 'stickers', 'text', 'behind'];
  if (!valid.includes(nextTool)) return;
  if (nextTool === 'rig' && state.mode !== 'pro') nextTool = 'pose';

  if (state.tool === 'draw' && nextTool !== 'draw' && state.pendingStrokes.length > 0) {
    finishPendingClay();
  }

  state.tool = nextTool;
  if (nextTool !== 'behind') state.lastForegroundTool = nextTool;
  cancelPendingOverlayMove();
  state.hoverHandle = null;
  state.activeBoneId = null;
  state.hoverBoneId = null;
  state.activeBoneHit = null;
  state.hoverBoneHit = null;
  state.boneDraft = null;
  state.statusPill = null;
  state.behindCursor = null;

  const map = {
    pose: dom['tool-pose'],
    rig: dom['tool-rig'],
    draw: dom['tool-draw'],
    pull: dom['tool-pull'],
    dent: dom['tool-dent'],
    stickers: dom['tool-stickers'],
    text: dom['tool-text'],
    behind: dom['tool-behind']
  };
  for (const [k, btn] of Object.entries(map)) {
    if (!btn) continue;
    btn.classList.toggle('active', k === nextTool);
    if (k === 'behind') {
      btn.setAttribute('aria-pressed', nextTool === 'behind' ? 'true' : 'false');
    } else {
      btn.setAttribute('aria-pressed', k === nextTool ? 'true' : 'false');
    }
  }

  if (dom['stage-overlay']) {
    dom['stage-overlay'].dataset.tool = nextTool;
  }

  switchPanelTab('puppet');
  syncRightPanelVisibility();
  renderOverlay();
}

function toggleBehindMode() {
  if (state.tool === 'behind') {
    setTool(state.lastForegroundTool || 'pose');
  } else {
    setTool('behind');
  }
}

function switchPanelTab(tab) {
  const isStage = tab === 'stage';
  if (dom['tab-puppet']) {
    dom['tab-puppet'].classList.toggle('active', !isStage);
    dom['tab-puppet'].setAttribute('aria-selected', isStage ? 'false' : 'true');
  }
  if (dom['tab-stage']) {
    dom['tab-stage'].classList.toggle('active', isStage);
    dom['tab-stage'].setAttribute('aria-selected', isStage ? 'true' : 'false');
  }
  if (dom['panel-puppet']) dom['panel-puppet'].hidden = isStage;
  if (dom['panel-stage']) dom['panel-stage'].hidden = !isStage;
}

function syncRightPanelVisibility() {
  if (dom['sec-draw-opts']) dom['sec-draw-opts'].hidden = state.tool !== 'draw';
  if (dom['sec-behind-opts']) dom['sec-behind-opts'].hidden = state.tool !== 'behind';
  if (dom['sec-stickers']) dom['sec-stickers'].hidden = state.tool !== 'stickers';
  if (dom['sec-text']) dom['sec-text'].hidden = state.tool !== 'text';

  const hasActor = Boolean(selectedActor());
  const showBonesSec = hasActor && (state.tool === 'pose' || state.tool === 'rig');
  if (dom['sec-pose']) dom['sec-pose'].hidden = !hasActor;
  if (dom['sec-bones']) dom['sec-bones'].hidden = !showBonesSec;
  if (dom['sec-pose-empty']) dom['sec-pose-empty'].hidden = hasActor;
}

// ============================================================================
// Pending Paper Ink & Raising 3D Clay
// ============================================================================

function updateDrawActionBar() {
  if (!dom['draw-action-bar']) return;
  const hasInk = state.pendingStrokes.length > 0;
  dom['draw-action-bar'].hidden = !hasInk;
  dom['draw-action-bar'].classList.toggle('show', hasInk);
}

function resetAutoRaiseTimer() {
  clearTimeout(state.autoRaiseTimer);
  if (!state.pendingStrokes.length) return;
  state.autoRaiseTimer = setTimeout(() => {
    finishPendingClay();
  }, AUTO_RAISE_MS);
}

function undoPendingInk() {
  clearTimeout(state.autoRaiseTimer);
  if (!state.pendingStrokes.length) return;
  state.pendingStrokes.pop();
  updateDrawActionBar();
  renderOverlay();
  if (state.pendingStrokes.length) resetAutoRaiseTimer();
}

function clearPendingInk() {
  clearTimeout(state.autoRaiseTimer);
  state.pendingStrokes = [];
  updateDrawActionBar();
  renderOverlay();
}

function finishPendingClay() {
  clearTimeout(state.autoRaiseTimer);
  if (!state.pendingStrokes.length) return;
  if (state.project.cast.length >= MAX_ACTORS) {
    toast(`Maximum ${MAX_ACTORS} puppets reached.`);
    clearPendingInk();
    return;
  }

  const lines = state.pendingStrokes
    .filter((s) => Array.isArray(s.points) && s.points.length >= 2)
    .map((s) => ({
      points: s.points,
      color: s.color,
      width: s.width,
      closed: isClosed(s.points)
    }));

  clearPendingInk();
  if (!lines.length) return;

  let mended;
  try {
    mended = mend(colourIn(lines), contrastColor).filter(
      (l) => Array.isArray(l.points) && l.points.length >= 2
    );
  } catch (err) {
    console.warn('mend failed, using raw lines:', err);
    mended = lines;
  }
  if (!mended.length) return;

  // Put a closed body stroke first if one exists
  const bodyIdx = mended.findIndex((l) => l.closed);
  if (bodyIdx > 0) {
    const [bodyLine] = mended.splice(bodyIdx, 1);
    mended.unshift(bodyLine);
  }

  // Ensure closed lines actually close when sent to claydoodle
  const normalizedLines = mended.map((l) => {
    const pts = l.points.map(([x, y]) => [round3(x), round3(y)]);
    if (l.closed && !isClosed(pts) && pts.length >= 3) {
      pts.push([pts[0][0], pts[0][1]]);
    }
    return { ...l, points: pts };
  });

  const bodyPts = normalizedLines[0].points;
  let x0 = Infinity;
  let x1 = -Infinity;
  let y0 = Infinity;
  for (const [bx, by] of bodyPts) {
    if (bx < x0) x0 = bx;
    if (bx > x1) x1 = bx;
    if (by < y0) y0 = by;
  }
  const originX = (x0 + x1) / 2;
  const originY = y0;

  // First stroke stays at its drawn X with its bottom shifted to floor y=0.
  // Subsequent strokes are stored in actor-local space relative to (originX, originY).
  const ops = normalizedLines.map((l, idx) => ({
    stroke: idx === 0
      ? l.points.map(([px, py]) => [round3(px), round3(py - originY)])
      : l.points.map(([px, py]) => [round3(px - originX), round3(py - originY)]),
    color: l.color || state.clayColor,
    width: clampNum(l.width ?? state.strokeWidth, 0.2, 4, 1)
  }));

  pushUndoSnapshot();
  const count = state.project.cast.length + 1;
  const actor = createActor({
    id: makeId('actor'),
    name: `Clay Puppet ${count}`,
    seed: Math.floor(Math.random() * 9000) + 10,
    scale: 1,
    eyes: state.autoEyes,
    ops,
    bones: state.autoEyes ? analyzeSilhouetteBones(ops) : []
  });
  state.project.cast.push(actor);
  for (const frame of state.project.frames) {
    frame.poses[actor.id] = createDefaultPose({ x: 0, y: 0, z: 0 });
  }
  state.selectedActorId = actor.id;

  engine.syncCast(state.project.cast);
  markAllFramesDirty();
  renderCurrentFrame();
  syncAllUI();
  setDirty(true);
  plop();
  toast(`Raised ${actor.name}!`);
}

// ============================================================================
// Pointer Interaction on #stage-overlay
// ============================================================================

function getOverlayRect(forceRefresh = false) {
  if (forceRefresh || !state.overlayRect) {
    const el = dom['stage-overlay'];
    if (!el) {
      return {
        left: 0,
        top: 0,
        width: state.displayWidth || 1,
        height: state.displayHeight || 1
      };
    }
    state.overlayRect = el.getBoundingClientRect();
  }
  return state.overlayRect;
}

function getOverlayCssPoint(event, forceRefresh = false) {
  const rect = getOverlayRect(forceRefresh);
  return [event.clientX - rect.left, event.clientY - rect.top];
}

function cancelPendingOverlayMove() {
  if (state.overlayMoveRafId !== null) {
    cancelAnimationFrame(state.overlayMoveRafId);
    state.overlayMoveRafId = null;
  }
  state.pendingDragMove = null;
  state.pendingHoverMove = null;
}

function scheduleOverlayMoveFlush() {
  if (state.overlayMoveRafId !== null) return;
  state.overlayMoveRafId = requestAnimationFrame(() => {
    state.overlayMoveRafId = null;
    flushPendingOverlayMove();
  });
}

function flushPendingOverlayMove() {
  if (!engine || !overlay) {
    state.pendingDragMove = null;
    state.pendingHoverMove = null;
    return;
  }
  if (state.pendingDragMove) {
    const sample = state.pendingDragMove;
    state.pendingDragMove = null;
    state.pendingHoverMove = null;
    applyOverlayDragMove(sample);
    return;
  }
  if (state.pendingHoverMove) {
    const sample = state.pendingHoverMove;
    state.pendingHoverMove = null;
    applyOverlayHoverMove(sample);
  }
}

function getHitLocalNormal(_actorId, hitNormal) {
  if (!hitNormal) return [0, 0, 1];
  // stage-engine.js returns hit.face.normal in object-local space
  const l = Math.hypot(hitNormal[0], hitNormal[1], hitNormal[2]) || 1;
  return [round3(hitNormal[0] / l), round3(hitNormal[1] / l), round3(hitNormal[2] / l)];
}

function straightenWire(actorId, bone) {
  const actor = state.project.cast.find((a) => a.id === actorId);
  if (!actor || !bone) return false;
  const frame = currentFrame();
  const pose = ensurePose(frame, actor.id);

  let changed = false;
  if (bone.kind === 'spine') {
    if (Math.abs(Number(pose.bend) || 0) > 1e-4) {
      pushUndoSnapshot();
      pose.bend = 0;
      changed = true;
    }
  } else if (bone.kind === 'head') {
    if (Math.abs(Number(pose.lean) || 0) > 1e-4) {
      pushUndoSnapshot();
      pose.lean = 0;
      changed = true;
    }
  } else {
    const raw = pose.joints?.[bone.id];
    const hasKey = Boolean(pose.joints && Object.prototype.hasOwnProperty.call(pose.joints, bone.id));
    if (wireHasBend(raw) || hasKey) {
      pushUndoSnapshot();
      const nextJoints = { ...(pose.joints || {}) };
      delete nextJoints[bone.id];
      pose.joints = nextJoints;
      changed = true;
    }
  }

  state.lastWireStraightenAt = performance.now();
  if (changed) {
    markFrameDirty(state.currentFrameIndex);
    setDirty(true);
    renderCurrentFrame({ interactive: false });
    syncPoseControls();
    syncBoneControls();
  } else {
    renderOverlay();
  }
  thup(0.55);
  toast(`Straightened ${bone.name || 'wire'}`);
  return true;
}

function onOverlayDoubleClick(e) {
  if (!engine || !overlay || state.playing) return;
  if (performance.now() - state.lastWireStraightenAt < 400) return;
  if (
    state.mode !== 'pro' ||
    !state.showBones ||
    (state.tool !== 'pose' && state.tool !== 'rig') ||
    !state.selectedActorId ||
    typeof overlay.hitTestBone !== 'function'
  ) {
    return;
  }
  const [sx, sy] = getOverlayCssPoint(e, true);
  const skel = state.cachedSkeleton?.actorId === state.selectedActorId
    ? state.cachedSkeleton
    : (typeof engine.projectActorSkeleton === 'function'
        ? (state.cachedSkeleton = engine.projectActorSkeleton(state.selectedActorId, state.overlayRect))
        : null);
  const boneHit = overlay.hitTestBone(sx, sy, skel);
  if (!boneHit) return;
  e.preventDefault();
  straightenWire(state.selectedActorId, boneHit);
}

function onOverlayPointerDown(e) {
  if (e.button !== 0 || !engine || !overlay) return;
  if (state.playing) stopPlayback();
  cancelPendingOverlayMove();
  closeAllMenus();
  try {
    dom['stage-overlay'].setPointerCapture?.(e.pointerId);
  } catch {}
  const [sx, sy] = getOverlayCssPoint(e, true);

  if (
    state.mode === 'pro' &&
    state.showBones &&
    (state.tool === 'pose' || state.tool === 'rig') &&
    typeof overlay.hitTestBone === 'function'
  ) {
    const skel = state.cachedSkeleton?.actorId === state.selectedActorId
      ? state.cachedSkeleton
      : (typeof engine.projectActorSkeleton === 'function' && state.selectedActorId
          ? (state.cachedSkeleton = engine.projectActorSkeleton(state.selectedActorId, state.overlayRect))
          : null);
    const boneHit = overlay.hitTestBone(sx, sy, skel);
    if (boneHit && state.selectedActorId) {
      // Touch double-tap straightens the wire cleanly (dblclick doesn't fire reliably on touch-action:none)
      const now = performance.now();
      if (
        e.pointerType === 'touch' &&
        state.lastBoneTap &&
        state.lastBoneTap.boneId === boneHit.id &&
        now - state.lastBoneTap.time < 360 &&
        Math.hypot(sx - state.lastBoneTap.x, sy - state.lastBoneTap.y) < 26
      ) {
        state.lastBoneTap = null;
        straightenWire(state.selectedActorId, boneHit);
        return;
      }
      state.lastBoneTap = { time: now, x: sx, y: sy, boneId: boneHit.id };

      const frame = currentFrame();
      const pose = ensurePose(frame, state.selectedActorId);
      const restNodes = Array.isArray(boneHit.restNodes) && boneHit.restNodes.length >= 2
        ? boneHit.restNodes
        : null;
      const useWireIK =
        isBendableWireKind(boneHit.kind) &&
        restNodes !== null &&
        restNodes.length >= 3 &&
        typeof engine.clientToActorBoneLocal === 'function';

      let angles = null;
      let segIndex = 0;
      let segT = 1;
      let grabOffset = [0, 0];
      let buckleSign = 1;

      if (useWireIK) {
        const segCount = restNodes.length - 1;
        const rawJoint = pose.joints?.[boneHit.id] ?? boneHit.angles;
        angles = parseWireAngles(rawJoint, segCount);
        segIndex = clampNum(
          Number.isFinite(boneHit.segmentIndex) ? boneHit.segmentIndex : segCount - 1,
          0,
          segCount - 1,
          segCount - 1
        );
        segT = boneHit.hitKind === 'wire'
          ? clampNum(boneHit.segmentT, 0.08, 1, 0.5)
          : 1;
        const fkPts = evalWireFK(restNodes, angles);
        const qx = fkPts[segIndex][0] + segT * (fkPts[segIndex + 1][0] - fkPts[segIndex][0]);
        const qy = fkPts[segIndex][1] + segT * (fkPts[segIndex + 1][1] - fkPts[segIndex][1]);
        const ptr0 = engine.clientToActorBoneLocal(state.selectedActorId, e.clientX, e.clientY, state.overlayRect);
        if (Array.isArray(ptr0) && Number.isFinite(ptr0[0]) && Number.isFinite(ptr0[1])) {
          grabOffset = [qx - ptr0[0], qy - ptr0[1]];
        }
        const tipRest = restNodes[restNodes.length - 1];
        buckleSign = (tipRest[0] - restNodes[0][0]) >= 0 ? 1 : -1;
      }

      state.activeBoneId = boneHit.id;
      state.activeBoneHit = boneHit;
      state.hoverBoneId = null;
      state.hoverBoneHit = null;
      state.hoverHandle = null;
      state.drag = {
        kind: 'bone',
        pointerId: e.pointerId,
        actorId: state.selectedActorId,
        bone: boneHit,
        startSx: sx,
        startSy: sy,
        startAngle: Number(boneHit.angle) || 0,
        startPointerAngle: Math.atan2(sy - boneHit.y0, sx - boneHit.x0),
        flipX: Boolean(skel?.flipX),
        useWireIK,
        restNodes,
        angles,
        segIndex,
        segT,
        grabOffset,
        buckleSign,
        undoPushed: false,
        moved: false,
        mutated: false
      };
      renderOverlay({ interactive: true });
      return;
    }
  }

  if (state.mode === 'pro' && state.tool === 'rig') {
    const hit = engine.pickActorAtClient(e.clientX, e.clientY, state.overlayRect);
    if (hit && hit.actorId !== state.selectedActorId) {
      selectActor(hit.actorId);
    }
    const actorId = hit?.actorId || state.selectedActorId;
    if (!actorId) {
      toast('Select or click a puppet first to draw a wire.');
      return;
    }
    state.boneDraft = { points: [[sx, sy]], x0: sx, y0: sy, x1: sx, y1: sy };
    state.drag = {
      kind: 'rig-draw',
      pointerId: e.pointerId,
      actorId,
      x0: sx,
      y0: sy,
      x1: sx,
      y1: sy,
      clientX0: e.clientX,
      clientY0: e.clientY,
      clientX1: e.clientX,
      clientY1: e.clientY,
      cssPoints: [[sx, sy]],
      clientPoints: [[e.clientX, e.clientY]]
    };
    renderOverlay({ interactive: true });
    return;
  }

  if (state.tool === 'pose') {
    const bounds = currentBounds();
    const actor = selectedActor();
    if (actor && bounds?.visible) {
      const handle = overlay.hitTestHandle(sx, sy, bounds);
      if (handle) {
        pushUndoSnapshot();
        const frame = currentFrame();
        const pose = clonePose(ensurePose(frame, actor.id));
        const cachedMotionPath =
          handle !== 'move' &&
          state.project.frames.length > 1 &&
          typeof engine?.getMotionPathPoints === 'function'
            ? engine.getMotionPathPoints(state.project, actor.id, state.currentFrameIndex, 4)
            : null;
        state.drag = {
          kind: 'handle',
          pointerId: e.pointerId,
          handle,
          actorId: actor.id,
          startSx: sx,
          startSy: sy,
          startWorld: engine.clientToStagePlane(e.clientX, e.clientY, pose.z, state.overlayRect),
          startPose: pose,
          cachedMotionPath,
          mutated: false
        };
        renderOverlay({ interactive: true });
        return;
      }
    }

    const hit = engine.pickActorAtClient(e.clientX, e.clientY, state.overlayRect);
    if (hit) {
      selectActor(hit.actorId);
      const frame = currentFrame();
      const pose = clonePose(ensurePose(frame, hit.actorId));
      state.drag = {
        kind: 'body',
        pointerId: e.pointerId,
        actorId: hit.actorId,
        startSx: sx,
        startSy: sy,
        startWorld: engine.clientToStagePlane(e.clientX, e.clientY, pose.z, state.overlayRect),
        startPose: pose,
        undoPushed: false,
        mutated: false
      };
    } else {
      selectActor(null);
    }
    return;
  }

  if (state.tool === 'draw') {
    clearTimeout(state.autoRaiseTimer);
    let attachActorId = null;
    if (state.pendingStrokes.length === 0) {
      const sel = selectedActor();
      if (state.drawOnSelected && sel) {
        attachActorId = sel.id;
      } else {
        const hit = engine.pickActorAtClient(e.clientX, e.clientY, state.overlayRect);
        if (hit) {
          attachActorId = hit.actorId;
          selectActor(hit.actorId);
        }
      }
    }
    const zPlane = attachActorId
      ? (currentFrame().poses[attachActorId]?.z ?? 0)
      : 0;
    const [wx, wy] = engine.clientToStagePlane(e.clientX, e.clientY, zPlane, state.overlayRect);
    const localPts = attachActorId
      ? [engine.worldToActorLocal(attachActorId, wx, wy)]
      : null;

    state.drag = {
      kind: 'draw',
      pointerId: e.pointerId,
      attachActorId,
      zPlane,
      worldPoints: [[wx, wy]],
      localPoints: localPts,
      cssPoints: [[sx, sy]]
    };
    renderOverlay();
    return;
  }

  if (state.tool === 'pull') {
    const hit = engine.pickActorAtClient(e.clientX, e.clientY, state.overlayRect);
    const targetActorId = hit?.actorId || state.selectedActorId;
    if (!targetActorId) {
      toast('Select or click a puppet first to pull a limb.');
      return;
    }
    selectActor(targetActorId);
    const frame = currentFrame();
    const zPlane = frame.poses[targetActorId]?.z ?? 0;
    const [wx, wy] = engine.clientToStagePlane(e.clientX, e.clientY, zPlane, state.overlayRect);
    const startLocal = hit?.localPoint
      ? [hit.localPoint[0], hit.localPoint[1]]
      : engine.worldToActorLocal(targetActorId, wx, wy);
    const targetActor = state.project.cast.find((a) => a.id === targetActorId);
    const color = targetActor?.ops?.[0]?.color || state.clayColor;
    state.drag = {
      kind: 'pull',
      pointerId: e.pointerId,
      actorId: targetActorId,
      zPlane,
      color: hexFromColor(color, state.clayColor),
      localPoints: [startLocal],
      cssPoints: [[sx, sy]]
    };
    squeak();
    renderOverlay();
    return;
  }

  if (state.tool === 'dent') {
    const hit = engine.pickActorAtClient(e.clientX, e.clientY, state.overlayRect);
    if (!hit) {
      toast('Drag directly across a puppet to press a dent.');
      return;
    }
    selectActor(hit.actorId);
    const p = [round3(hit.localPoint[0]), round3(hit.localPoint[1]), round3(hit.localPoint[2])];
    const n = getHitLocalNormal(hit.actorId, hit.hitNormal);
    state.drag = {
      kind: 'dent',
      pointerId: e.pointerId,
      actorId: hit.actorId,
      path: [{ p, n }]
    };
    state.statusPill = 'Pressing clay…';
    thup(0.75);
    renderOverlay();
    return;
  }

  if (state.tool === 'stickers') {
    const hit = engine.pickActorAtClient(e.clientX, e.clientY, state.overlayRect);
    if (!hit) {
      toast('Click on a puppet to press a sticker onto it.');
      return;
    }
    selectActor(hit.actorId);
    placeStickerOnActor(hit.actorId, state.selectedSticker, {
      at: [hit.localPoint[0], hit.localPoint[1]],
      size: state.stickerSize,
      turn: state.stickerTurn,
      color: state.stickerColor
    });
    return;
  }

  if (state.tool === 'text') {
    const frame = currentFrame();
    if (!Array.isArray(frame.captions)) frame.captions = [];
    const hitId = typeof overlay.hitTestCaption === 'function'
      ? overlay.hitTestCaption(sx, sy, frame.captions, state.displayWidth, state.displayHeight)
      : null;
    if (hitId) {
      const cap = frame.captions.find((c) => c.id === hitId);
      state.selectedCaptionId = hitId;
      syncCaptionControls();
      if (cap) {
        state.drag = {
          kind: 'caption',
          pointerId: e.pointerId,
          captionId: hitId,
          startSx: sx,
          startSy: sy,
          startX: cap.x,
          startY: cap.y,
          undoPushed: false,
          moved: false,
          mutated: false
        };
      }
      renderOverlay();
      return;
    }
    const nx = round3(clampNum(sx / Math.max(1, state.displayWidth), 0.05, 0.95, 0.5));
    const ny = round3(clampNum(sy / Math.max(1, state.displayHeight), 0.05, 0.95, 0.22));
    addCaption({ x: nx, y: ny });
    if (dom['caption-text']) {
      dom['caption-text'].focus();
      dom['caption-text'].select?.();
    }
    return;
  }

  if (state.tool === 'behind') {
    pushUndoSnapshot();
    const frame = currentFrame();
    const [px, py] = engine.clientToBehindPixel(e.clientX, e.clientY, state.overlayRect);
    const stroke = {
      tool: state.behindTool,
      color: state.behindColor,
      size: state.behindSize,
      opacity: 1,
      points: [[Math.round(px), Math.round(py)]]
    };
    frame.behindStrokes.push(stroke);
    state.drag = {
      kind: 'behind',
      pointerId: e.pointerId,
      stroke
    };
    state.behindCursor = { x: sx, y: sy };
    renderCurrentFrame({ interactive: true });
  }
}

function applyOverlayHoverMove(sample) {
  if (state.drag || !engine || !overlay) return;
  const [sx, sy] = getOverlayCssPoint(sample, false);

  if (state.tool === 'behind') {
    state.behindCursor = { x: sx, y: sy };
    renderOverlay();
    return;
  }

  if ((state.tool === 'pose' || state.tool === 'rig') && !state.playing) {
    if (state.mode === 'pro' && state.showBones && typeof overlay.hitTestBone === 'function') {
      const nextBone = overlay.hitTestBone(sx, sy, state.cachedSkeleton);
      const nextBoneId = nextBone?.id || null;
      const prevHit = state.hoverBoneHit;
      const pinchMoved =
        nextBone?.hitKind === 'wire' &&
        (prevHit?.hitKind !== 'wire' ||
          Math.hypot((nextBone.hx ?? 0) - (prevHit?.hx ?? -999), (nextBone.hy ?? 0) - (prevHit?.hy ?? -999)) >= 1.5);
      const changed =
        nextBoneId !== state.hoverBoneId ||
        nextBone?.hitKind !== prevHit?.hitKind ||
        nextBone?.nodeIndex !== prevHit?.nodeIndex ||
        pinchMoved;
      if (changed) {
        state.hoverBoneId = nextBoneId;
        state.hoverBoneHit = nextBone || null;
        if (nextBoneId) state.hoverHandle = null;
        dom['stage-overlay'].style.cursor = nextBoneId
          ? 'grab'
          : (state.hoverHandle ? 'grab' : (state.tool === 'rig' ? 'crosshair' : ''));
        renderOverlay();
      }
      if (nextBoneId) return;
    } else if (state.hoverBoneId || state.hoverBoneHit) {
      state.hoverBoneId = null;
      state.hoverBoneHit = null;
    }

    if (state.tool === 'pose') {
      const nextHover = overlay.hitTestHandle(sx, sy, currentBounds());
      if (nextHover !== state.hoverHandle) {
        state.hoverHandle = nextHover;
        dom['stage-overlay'].style.cursor = nextHover ? 'grab' : '';
        renderOverlay();
      }
    }
  }
}

function applyOverlayDragMove(sample) {
  const d = state.drag;
  if (!d || d.pointerId !== sample.pointerId || !engine || !overlay) return;
  const [sx, sy] = getOverlayCssPoint(sample, false);

  if (state.tool === 'behind') {
    state.behindCursor = { x: sx, y: sy };
  }

  if (d.kind === 'bone') {
    if (!d.moved && Math.hypot(sx - d.startSx, sy - d.startSy) < 3) return;
    if (!d.undoPushed) {
      pushUndoSnapshot();
      d.undoPushed = true;
    }
    const frame = currentFrame();
    const pose = ensurePose(frame, d.actorId);
    if (d.bone.kind === 'spine') {
      // claydoodle bend > 0 curves the spine toward +X (clockwise on screen)
      const delta = normalizeAngle(Math.atan2(sy - d.bone.y0, sx - d.bone.x0) - d.startPointerAngle);
      const worldDelta = -delta * (d.flipX ? -1 : 1);
      pose.bend = round3(clampNum(d.startAngle - worldDelta * 0.65, -0.75, 0.75, 0));
      state.statusPill = `Spine: ${Math.round((pose.bend * 180) / Math.PI)}°`;
    } else if (d.bone.kind === 'head') {
      // hull.rotation.z (lean) > 0 rotates +Y toward -X (counter-clockwise on screen)
      const delta = normalizeAngle(Math.atan2(sy - d.bone.y0, sx - d.bone.x0) - d.startPointerAngle);
      const worldDelta = -delta * (d.flipX ? -1 : 1);
      pose.lean = round3(clampNum(d.startAngle + worldDelta, -1.2, 1.2, 0));
      state.statusPill = `Head: ${Math.round((pose.lean * 180) / Math.PI)}°`;
    } else if (d.useWireIK && d.restNodes) {
      const ptr = engine.clientToActorBoneLocal(d.actorId, sample.clientX, sample.clientY, state.overlayRect);
      if (Array.isArray(ptr) && Number.isFinite(ptr[0]) && Number.isFinite(ptr[1])) {
        const targetX = ptr[0] + d.grabOffset[0];
        const targetY = ptr[1] + d.grabOffset[1];
        const nextAngles = solvePipeCleanerIK({
          restNodes: d.restNodes,
          angles: d.angles,
          segIndex: d.segIndex,
          segT: d.segT,
          targetX,
          targetY,
          buckleSign: d.buckleSign
        });
        d.angles = nextAngles;
        const rounded = nextAngles.map(cleanZero);
        const nextJoints = { ...(pose.joints || {}) };
        if (rounded.every((a) => Math.abs(a) < 1e-4)) {
          delete nextJoints[d.bone.id];
        } else {
          nextJoints[d.bone.id] = rounded;
        }
        pose.joints = nextJoints;
        const totalDeg = Math.round((wireTotalAngle(rounded) * 180) / Math.PI);
        state.statusPill = `${d.bone.name || 'Wire'} — bend anywhere (${totalDeg > 0 ? '+' : ''}${totalDeg}°)`;
      }
    } else {
      const delta = normalizeAngle(Math.atan2(sy - d.bone.y0, sx - d.bone.x0) - d.startPointerAngle);
      const worldDelta = -delta * (d.flipX ? -1 : 1);
      const nextAngle = round3(clampNum(d.startAngle + worldDelta, -2.6, 2.6, 0));
      const nextJoints = { ...(pose.joints || {}) };
      if (Math.abs(nextAngle) < 1e-4) delete nextJoints[d.bone.id];
      else nextJoints[d.bone.id] = nextAngle;
      pose.joints = nextJoints;
      state.statusPill = `${d.bone.name || 'Wire'}: ${nextAngle >= 0 ? '+' : ''}${Math.round((nextAngle * 180) / Math.PI)}°`;
    }
    d.moved = true;
    d.mutated = true;
    renderCurrentFrame({ interactive: true });
    return;
  }

  if (d.kind === 'rig-draw') {
    d.x1 = sx;
    d.y1 = sy;
    d.clientX1 = sample.clientX;
    d.clientY1 = sample.clientY;
    const lastCss = d.cssPoints[d.cssPoints.length - 1];
    if (!lastCss || Math.hypot(sx - lastCss[0], sy - lastCss[1]) >= 10) {
      d.cssPoints.push([sx, sy]);
      d.clientPoints.push([sample.clientX, sample.clientY]);
    }
    const previewPts =
      lastCss && Math.hypot(sx - lastCss[0], sy - lastCss[1]) > 1
        ? [...d.cssPoints, [sx, sy]]
        : d.cssPoints;
    state.boneDraft = { points: previewPts, x0: d.x0, y0: d.y0, x1: sx, y1: sy };
    renderOverlay({ interactive: true });
    return;
  }

  if (d.kind === 'handle' || d.kind === 'body') {
    const frame = currentFrame();
    const pose = ensurePose(frame, d.actorId);
    const dxPx = sx - d.startSx;
    const dyPx = sy - d.startSy;

    if (d.kind === 'body') {
      if (!d.moved && Math.hypot(dxPx, dyPx) < 3) return;
      if (!d.undoPushed) {
        pushUndoSnapshot();
        d.undoPushed = true;
      }
    }

    const kind = d.kind === 'body' ? 'move' : d.handle;
    if (kind === 'move') {
      const [wx, wy] = engine.clientToStagePlane(sample.clientX, sample.clientY, d.startPose.z, state.overlayRect);
      let dx = wx - d.startWorld[0];
      let dy = wy - d.startWorld[1];
      if (sample.shiftKey) {
        if (Math.abs(dx) >= Math.abs(dy)) dy = 0;
        else dx = 0;
      }
      const nx = clampNum(d.startPose.x + dx, -12, 12, d.startPose.x);
      let ny = clampNum(d.startPose.y + dy, -4, 8, d.startPose.y);
      const snapped = Math.abs(ny) < 0.08;
      if (snapped) ny = 0;
      pose.x = round3(nx);
      pose.y = round3(ny);
      state.statusPill = `x: ${pose.x.toFixed(2)}  y: ${pose.y.toFixed(2)}${snapped ? ' (floor)' : ''}`;
    } else if (kind === 'squash') {
      pose.squash = round3(clampNum(d.startPose.squash + (d.startSy - sy) / 140, 0.5, 1.6, 1));
      state.statusPill = `Squash: ${pose.squash.toFixed(2)}`;
    } else if (kind === 'lean') {
      pose.lean = round3(clampNum(d.startPose.lean - dxPx / 120, -1.2, 1.2, 0));
      state.statusPill = `Lean: ${Math.round((pose.lean * 180) / Math.PI)}°`;
    } else if (kind === 'sway') {
      pose.sway = round3(clampNum(d.startPose.sway + (dxPx * 0.65 - dyPx * 0.35) / 80, -1.4, 1.4, 0));
      state.statusPill = `Sway: ${pose.sway.toFixed(2)}`;
    } else if (kind === 'turn') {
      pose.turn = round3(clampNum(d.startPose.turn + dxPx / 80, -Math.PI, Math.PI, 0));
      state.statusPill = `Turn: ${Math.round((pose.turn * 180) / Math.PI)}°`;
    } else if (kind === 'step') {
      pose.step = round3(clampNum(d.startPose.step + dxPx / 90, -1.2, 1.2, 0));
      pose.lift = round3(clampNum(d.startPose.lift + (d.startSy - sy) / 90, -1.2, 1.2, 0));
      state.statusPill = `Step: ${pose.step.toFixed(2)}  Lift: ${pose.lift.toFixed(2)}`;
    }

    d.moved = true;
    d.mutated = true;
    renderCurrentFrame({ interactive: true });
    return;
  }

  if (d.kind === 'draw') {
    const lastCss = d.cssPoints[d.cssPoints.length - 1];
    if (Math.hypot(sx - lastCss[0], sy - lastCss[1]) < 3) return;
    const [wx, wy] = engine.clientToStagePlane(sample.clientX, sample.clientY, d.zPlane, state.overlayRect);
    d.worldPoints.push([wx, wy]);
    d.cssPoints.push([sx, sy]);
    if (d.attachActorId) {
      d.localPoints.push(engine.worldToActorLocal(d.attachActorId, wx, wy));
    }
    renderOverlay({ interactive: true });
    return;
  }

  if (d.kind === 'pull') {
    const [wx, wy] = engine.clientToStagePlane(sample.clientX, sample.clientY, d.zPlane, state.overlayRect);
    const pt = engine.worldToActorLocal(d.actorId, wx, wy);
    const prev = d.localPoints[d.localPoints.length - 1];
    if (Math.hypot(pt[0] - prev[0], pt[1] - prev[1]) < 0.045) return;
    d.localPoints.push(pt);
    d.cssPoints.push([sx, sy]);
    state.statusPill = `Pulling limb (${d.localPoints.length})`;
    renderOverlay({ interactive: true });
    return;
  }

  if (d.kind === 'dent') {
    const hit = engine.pickActorAtClient(sample.clientX, sample.clientY, state.overlayRect);
    if (!hit || hit.actorId !== d.actorId) return;
    const p = [round3(hit.localPoint[0]), round3(hit.localPoint[1]), round3(hit.localPoint[2])];
    const last = d.path[d.path.length - 1].p;
    if (Math.hypot(p[0] - last[0], p[1] - last[1], p[2] - last[2]) < 0.04) return;
    const n = getHitLocalNormal(hit.actorId, hit.hitNormal);
    d.path.push({ p, n });
    state.statusPill = `Pressing dent (${d.path.length})`;
    renderOverlay({ interactive: true });
    return;
  }

  if (d.kind === 'caption') {
    const frame = currentFrame();
    const cap = Array.isArray(frame.captions)
      ? frame.captions.find((c) => c.id === d.captionId)
      : null;
    if (!cap) return;
    const dxPx = sx - d.startSx;
    const dyPx = sy - d.startSy;
    if (!d.moved && Math.hypot(dxPx, dyPx) < 2) return;
    if (!d.undoPushed) {
      pushUndoSnapshot();
      d.undoPushed = true;
    }
    cap.x = round3(clampNum(d.startX + dxPx / Math.max(1, state.displayWidth), 0.05, 0.95, d.startX));
    cap.y = round3(clampNum(d.startY + dyPx / Math.max(1, state.displayHeight), 0.05, 0.95, d.startY));
    d.moved = true;
    d.mutated = true;
    renderOverlay({ interactive: true });
    return;
  }

  if (d.kind === 'behind') {
    const [px, py] = engine.clientToBehindPixel(sample.clientX, sample.clientY, state.overlayRect);
    const rx = Math.round(px);
    const ry = Math.round(py);
    const last = d.stroke.points[d.stroke.points.length - 1];
    if (Math.hypot(rx - last[0], ry - last[1]) < 2) return;
    d.stroke.points.push([rx, ry]);
    renderCurrentFrame({ interactive: true });
  }
}

function onOverlayPointerMove(e) {
  if (!engine || !overlay) return;
  if (state.drag) {
    if (state.drag.pointerId !== e.pointerId) return;
    state.pendingDragMove = {
      clientX: e.clientX,
      clientY: e.clientY,
      shiftKey: Boolean(e.shiftKey),
      pointerId: e.pointerId,
      pointerType: e.pointerType
    };
    scheduleOverlayMoveFlush();
    return;
  }

  // Skip hover hit-testing & overlay redraws for touch input when not dragging
  if (e.pointerType === 'touch') return;
  if (state.tool !== 'behind' && !((state.tool === 'pose' || state.tool === 'rig') && !state.playing)) return;

  state.pendingHoverMove = {
    clientX: e.clientX,
    clientY: e.clientY,
    pointerType: e.pointerType
  };
  scheduleOverlayMoveFlush();
}

function onOverlayPointerUp(e) {
  const d = state.drag;
  if (!d) {
    state.overlayRect = null;
    return;
  }
  if (d.pointerId !== e.pointerId) return;

  // Flush the final queued drag move synchronously so the puppet lands cleanly
  // at the dropped position (on pointercancel, keep last valid move coords).
  const queuedMove = state.pendingDragMove?.pointerId === e.pointerId ? state.pendingDragMove : null;
  cancelPendingOverlayMove();
  if (queuedMove) {
    const finalSample =
      e.type === 'pointerup' && Number.isFinite(e.clientX) && Number.isFinite(e.clientY)
        ? {
            clientX: e.clientX,
            clientY: e.clientY,
            shiftKey: Boolean(e.shiftKey),
            pointerId: e.pointerId,
            pointerType: e.pointerType
          }
        : queuedMove;
    applyOverlayDragMove(finalSample);
  }

  const overlayRectForRelease = state.overlayRect;
  try {
    dom['stage-overlay'].releasePointerCapture?.(e.pointerId);
  } catch {}
  state.drag = null;
  state.statusPill = null;
  state.overlayRect = null;

  if (d.kind === 'bone') {
    state.activeBoneId = null;
    state.activeBoneHit = null;
    if (d.mutated) {
      state.lastBoneTap = null;
      markFrameDirty(state.currentFrameIndex);
      setDirty(true);
      renderCurrentFrame({ interactive: false });
      syncPoseControls();
      syncBoneControls();
    } else {
      renderOverlay();
    }
    return;
  }

  if (d.kind === 'rig-draw') {
    state.boneDraft = null;
    const allCss = Array.isArray(d.cssPoints) ? [...d.cssPoints] : [[d.x0, d.y0]];
    const lastCss = allCss[allCss.length - 1];
    if (!lastCss || Math.hypot(d.x1 - lastCss[0], d.y1 - lastCss[1]) > 1) {
      allCss.push([d.x1, d.y1]);
    }
    let pathLenPx = 0;
    for (let i = 1; i < allCss.length; i++) {
      pathLenPx += Math.hypot(allCss[i][0] - allCss[i - 1][0], allCss[i][1] - allCss[i - 1][1]);
    }
    if (e.type !== 'pointercancel' && pathLenPx >= 16 && typeof engine?.clientToActorBoneLocal === 'function') {
      const allClient = Array.isArray(d.clientPoints) ? [...d.clientPoints] : [[d.clientX0, d.clientY0]];
      const lastCli = allClient[allClient.length - 1];
      if (!lastCli || Math.hypot(d.clientX1 - lastCli[0], d.clientY1 - lastCli[1]) > 1) {
        allClient.push([d.clientX1, d.clientY1]);
      }
      const localPts = allClient
        .map(([cx, cy]) => engine.clientToActorBoneLocal(d.actorId, cx, cy, overlayRectForRelease))
        .filter((p) => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]));
      const pts = simplifyWirePoints(localPts, 6);
      let localArc = 0;
      for (let i = 1; i < pts.length; i++) {
        localArc += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
      }
      if (pts.length >= 2 && localArc > 0.02) {
        addBone(d.actorId, {
          root: pts[0],
          tip: pts[pts.length - 1],
          points: pts.length > 2 ? pts : undefined,
          radius: 0.28
        });
        return;
      }
    }
    renderOverlay();
    return;
  }

  if (d.kind === 'handle' || d.kind === 'body') {
    if (d.mutated) {
      markFrameDirty(state.currentFrameIndex);
      setDirty(true);
      syncPoseControls();
      syncBoneControls();
      renderCurrentFrame({ interactive: false });
    } else {
      renderOverlay();
    }
    return;
  }

  if (d.kind === 'draw') {
    if (d.attachActorId && d.localPoints && d.localPoints.length >= 2) {
      const actor = state.project.cast.find((a) => a.id === d.attachActorId);
      if (actor) {
        pushUndoSnapshot();
        actor.ops.push({
          stroke: d.localPoints.map(([x, y]) => [round3(x), round3(y)]),
          color: state.clayColor,
          width: state.strokeWidth
        });
        engine.syncCast(state.project.cast);
        markAllFramesDirty();
        renderCurrentFrame();
        setDirty(true);
        plop();
        toast(`Added clay stroke to ${actor.name}`);
      }
    } else if (d.worldPoints.length >= 2) {
      state.pendingStrokes.push({
        points: d.worldPoints,
        color: state.clayColor,
        width: state.strokeWidth
      });
      updateDrawActionBar();
      resetAutoRaiseTimer();
    }
    renderOverlay();
    return;
  }

  if (d.kind === 'pull') {
    const actor = state.project.cast.find((a) => a.id === d.actorId);
    const len = d.localPoints.reduce(
      (s, p, i) => (i ? s + Math.hypot(p[0] - d.localPoints[i - 1][0], p[1] - d.localPoints[i - 1][1]) : 0),
      0
    );
    if (actor && d.localPoints.length >= 2 && len >= 0.1) {
      const pts = d.localPoints.map(([x, y]) => [round3(x), round3(y)]);
      // Level second legs so pulled feet rest cleanly on the table
      const existingLegs = actor.ops.filter((op) => Array.isArray(op.limb) && op.limb.length >= 2);
      const endPt = pts[pts.length - 1];
      if (endPt[1] < 0.18 && existingLegs.length > 0) {
        const prevFootY = existingLegs.find((op) => op.limb[op.limb.length - 1][1] < 0.18)?.limb?.at(-1)?.[1];
        if (prevFootY !== undefined && Math.abs(endPt[1] - prevFootY) < 0.18) {
          pts[pts.length - 1] = [endPt[0], round3(prevFootY)];
        }
      }
      pushUndoSnapshot();
      actor.ops.push({ limb: pts });
      engine.syncCast(state.project.cast);
      markAllFramesDirty();
      renderCurrentFrame();
      syncBoneControls();
      setDirty(true);
      plop();
      toast(`Pulled clay limb on ${actor.name}`);
    }
    renderOverlay();
    return;
  }

  if (d.kind === 'dent') {
    const actor = state.project.cast.find((a) => a.id === d.actorId);
    if (actor && d.path.length >= 1) {
      pushUndoSnapshot();
      actor.ops.push({
        mark: {
          r: 0.14,
          depth: 0.032,
          path: d.path
        }
      });
      engine.syncCast(state.project.cast);
      markAllFramesDirty();
      renderCurrentFrame();
      setDirty(true);
      thup(1);
    }
    renderOverlay();
    return;
  }

  if (d.kind === 'caption') {
    if (d.mutated) {
      markFrameDirty(state.currentFrameIndex);
      setDirty(true);
    }
    renderOverlay();
    return;
  }

  if (d.kind === 'behind') {
    markFrameDirty(state.currentFrameIndex);
    setDirty(true);
    renderCurrentFrame({ interactive: false });
  }
}

function onOverlayPointerLeave() {
  if (!state.drag) {
    cancelPendingOverlayMove();
  }
  if (state.tool === 'behind') {
    state.behindCursor = null;
    renderOverlay();
  } else if ((state.hoverHandle || state.hoverBoneId || state.hoverBoneHit) && !state.drag) {
    state.hoverHandle = null;
    state.hoverBoneId = null;
    state.hoverBoneHit = null;
    dom['stage-overlay'].style.cursor = '';
    renderOverlay();
  }
}

// ============================================================================
// Actor & Sticker & Act Actions
// ============================================================================

function selectActor(actorId) {
  const nextId = actorId && state.project.cast.some((a) => a.id === actorId)
    ? actorId
    : null;
  if (nextId === state.selectedActorId) return;
  state.selectedActorId = nextId;
  state.activeBoneId = null;
  state.hoverBoneId = null;
  state.activeBoneHit = null;
  state.hoverBoneHit = null;
  state.cachedSkeleton = null;
  syncRightPanelVisibility();
  syncActorListUI();
  syncPoseControls();
  syncBoneControls();
  renderOverlay();
}

function setJoint(actorId, boneId, radiansOrArray, { pushUndo = false, render = true, sync = true, dirty = true } = {}) {
  const actor = state.project.cast.find((a) => a.id === actorId);
  if (!actor || !boneId) return null;
  const pose = ensurePose(currentFrame(), actor.id);

  let result;
  if (boneId === 'spine') {
    const val = Array.isArray(radiansOrArray) ? Number(radiansOrArray[0]) : Number(radiansOrArray);
    if (!Number.isFinite(val)) return null;
    if (pushUndo) pushUndoSnapshot();
    result = cleanZero(clampNum(val, -0.75, 0.75, 0));
    pose.bend = result;
  } else if (boneId === 'head') {
    const val = Array.isArray(radiansOrArray) ? Number(radiansOrArray[0]) : Number(radiansOrArray);
    if (!Number.isFinite(val)) return null;
    if (pushUndo) pushUndoSnapshot();
    result = cleanZero(clampNum(val, -1.2, 1.2, 0));
    pose.lean = result;
  } else if (Array.isArray(radiansOrArray)) {
    const clean = radiansOrArray
      .slice(0, 6)
      .map((v) => cleanZero(clampNum(v, -2.6, 2.6, 0)));
    if (!clean.length) return null;
    if (pushUndo) pushUndoSnapshot();
    const nextJoints = { ...(pose.joints || {}) };
    if (clean.every((a) => Math.abs(a) < 1e-4)) {
      delete nextJoints[boneId];
      result = clean;
    } else {
      nextJoints[boneId] = clean;
      result = clean;
    }
    pose.joints = nextJoints;
  } else {
    const val = Number(radiansOrArray);
    if (!Number.isFinite(val)) return null;
    if (pushUndo) pushUndoSnapshot();
    result = cleanZero(clampNum(val, -2.6, 2.6, 0));
    const nextJoints = { ...(pose.joints || {}) };
    if (Math.abs(result) < 1e-4) delete nextJoints[boneId];
    else nextJoints[boneId] = result;
    pose.joints = nextJoints;
  }

  if (render) renderCurrentFrame();
  if (sync) {
    syncPoseControls();
    syncBoneControls();
  }
  if (dirty) {
    markFrameDirty(state.currentFrameIndex);
    setDirty(true);
  }
  return result;
}

function addBone(actorId, boneSpec = {}) {
  const actor = state.project.cast.find((a) => a.id === actorId);
  if (!actor) return null;
  let cleanPoints = null;
  if (Array.isArray(boneSpec.points) && boneSpec.points.length >= 2) {
    const pts = [];
    for (let i = 0; i < boneSpec.points.length && pts.length < 12; i++) {
      const p = boneSpec.points[i];
      if (!Array.isArray(p) || !Number.isFinite(Number(p[0])) || !Number.isFinite(Number(p[1]))) continue;
      pts.push([cleanZero(Number(p[0])), cleanZero(Number(p[1]))]);
    }
    if (pts.length >= 2) cleanPoints = pts;
  }
  const root = cleanPoints ? cleanPoints[0] : boneSpec.root;
  const tip = cleanPoints ? cleanPoints[cleanPoints.length - 1] : boneSpec.tip;
  if (
    !Array.isArray(root) || !Array.isArray(tip) ||
    !Number.isFinite(Number(root[0])) || !Number.isFinite(Number(root[1])) ||
    !Number.isFinite(Number(tip[0])) || !Number.isFinite(Number(tip[1]))
  ) {
    return null;
  }
  const bone = {
    id: String(boneSpec.id || makeId('b')),
    name: String(boneSpec.name || nextBoneName(actor)).slice(0, 32),
    root: [cleanZero(Number(root[0])), cleanZero(Number(root[1]))],
    tip: [cleanZero(Number(tip[0])), cleanZero(Number(tip[1]))],
    radius: round3(clampNum(boneSpec.radius ?? 0.28, 0.08, 1.2, 0.28))
  };
  if (cleanPoints && cleanPoints.length > 2) {
    bone.points = cleanPoints;
  }
  pushUndoSnapshot();
  actor.bones = [...(Array.isArray(actor.bones) ? actor.bones : []), bone];
  engine?.syncCast(state.project.cast);
  markAllFramesDirty();
  renderCurrentFrame({ interactive: false });
  syncBoneControls();
  setDirty(true);
  plop();
  toast(`Added wire ${bone.name}`);
  return bone;
}

function removeBone(actorId, boneId) {
  const actor = state.project.cast.find((a) => a.id === actorId);
  if (!actor || !Array.isArray(actor.bones)) return false;
  const rawId = String(boneId || '').replace(/^bone:/, '');
  const idx = actor.bones.findIndex((b) => b.id === rawId);
  if (idx < 0) return false;
  const removed = actor.bones[idx];
  const jointKey = `bone:${rawId}`;

  pushUndoSnapshot();
  actor.bones = actor.bones.filter((_, i) => i !== idx);
  for (const frame of state.project.frames) {
    const p = frame.poses?.[actor.id];
    if (p?.joints && jointKey in p.joints) {
      const nextJoints = { ...p.joints };
      delete nextJoints[jointKey];
      p.joints = nextJoints;
    }
  }
  if (state.activeBoneId === jointKey) {
    state.activeBoneId = null;
    state.activeBoneHit = null;
  }
  if (state.hoverBoneId === jointKey) {
    state.hoverBoneId = null;
    state.hoverBoneHit = null;
  }
  engine?.syncCast(state.project.cast);
  markAllFramesDirty();
  renderCurrentFrame({ interactive: false });
  syncBoneControls();
  setDirty(true);
  thup(0.6);
  toast(`Removed wire ${removed.name || rawId}`);
  return true;
}

function resetBones(actorId = state.selectedActorId) {
  const actor = state.project.cast.find((a) => a.id === actorId);
  if (!actor) return;
  const pose = ensurePose(currentFrame(), actor.id);
  pushUndoSnapshot();
  pose.joints = {};
  pose.bend = 0;
  pose.lean = 0;
  markFrameDirty(state.currentFrameIndex);
  renderCurrentFrame({ interactive: false });
  syncPoseControls();
  syncBoneControls();
  setDirty(true);
  toast('Straightened all wires');
}

function clearCustomBones(actorId = state.selectedActorId) {
  const actor = state.project.cast.find((a) => a.id === actorId);
  if (!actor) return;
  if (!Array.isArray(actor.bones) || actor.bones.length === 0) {
    toast('No custom wires on this puppet yet.');
    return;
  }
  pushUndoSnapshot();
  actor.bones = [];
  for (const frame of state.project.frames) {
    const p = frame.poses?.[actor.id];
    if (p?.joints) {
      const nextJoints = {};
      for (const [k, v] of Object.entries(p.joints)) {
        if (!k.startsWith('bone:')) nextJoints[k] = v;
      }
      p.joints = nextJoints;
    }
  }
  state.activeBoneId = null;
  state.hoverBoneId = null;
  state.activeBoneHit = null;
  state.hoverBoneHit = null;
  engine?.syncCast(state.project.cast);
  markAllFramesDirty();
  renderCurrentFrame({ interactive: false });
  syncBoneControls();
  setDirty(true);
  thup(0.6);
  toast('Cleared custom wires');
}

function autoRigSelectedActor(actorId = state.selectedActorId) {
  const actor = state.project.cast.find((a) => a.id === actorId);
  if (!actor) return [];
  const nextBones = analyzeSilhouetteBones(actor.ops);
  const validBoneJoints = new Set(nextBones.map((b) => `bone:${b.id}`));

  pushUndoSnapshot();
  actor.bones = nextBones;
  for (const frame of state.project.frames) {
    const p = frame.poses?.[actor.id];
    if (p?.joints && typeof p.joints === 'object') {
      const nextJoints = {};
      for (const [k, v] of Object.entries(p.joints)) {
        if (!k.startsWith('bone:') || validBoneJoints.has(k)) {
          nextJoints[k] = v;
        }
      }
      p.joints = nextJoints;
    }
  }
  if (state.activeBoneId?.startsWith('bone:') && !validBoneJoints.has(state.activeBoneId)) {
    state.activeBoneId = null;
    state.activeBoneHit = null;
  }
  if (state.hoverBoneId?.startsWith('bone:') && !validBoneJoints.has(state.hoverBoneId)) {
    state.hoverBoneId = null;
    state.hoverBoneHit = null;
  }
  state.cachedSkeleton = null;

  engine?.syncCast(state.project.cast);
  markAllFramesDirty();
  renderCurrentFrame({ interactive: false });
  syncBoneControls();
  setDirty(true);
  plop();
  toast(
    nextBones.length > 0
      ? `Auto-wired ${nextBones.length} clay ${nextBones.length === 1 ? 'wire' : 'wires'}`
      : 'No extra limbs detected — use Wire (R) to draw one'
  );
  return nextBones;
}

function getSkeleton(actorId = state.selectedActorId) {
  if (!engine || !actorId) return null;
  if (typeof engine.projectActorSkeleton === 'function') {
    return engine.projectActorSkeleton(actorId, state.overlayRect);
  }
  return engine.getActorInfo(actorId)?.doodle?.getSkeleton?.() || null;
}

function syncBoneToggleButton() {
  const btn = dom['btn-show-bones'];
  if (!btn) return;
  const on = Boolean(state.showBones);
  btn.classList.toggle('on', on);
  btn.classList.toggle('active', on);
  btn.setAttribute('aria-pressed', on ? 'true' : 'false');
}

function toggleShowBones() {
  state.showBones = !state.showBones;
  if (!state.showBones) {
    state.activeBoneId = null;
    state.hoverBoneId = null;
    state.activeBoneHit = null;
    state.hoverBoneHit = null;
    state.cachedSkeleton = null;
  }
  syncBoneToggleButton();
  renderOverlay();
}

function syncBoneControls() {
  syncBoneToggleButton();
  const list = dom['bone-list'];
  if (!list) return;
  const actor = selectedActor();
  if (!actor) {
    list.innerHTML = '';
    list.dataset.bonesSig = '';
    return;
  }
  const frame = currentFrame();
  const pose = ensurePose(frame, actor.id);
  const rawSkel = getSkeleton(actor.id);
  const bones = Array.isArray(rawSkel?.bones)
    ? rawSkel.bones
    : (Array.isArray(rawSkel) ? rawSkel : []);

  const segCountOf = (b) => {
    if (Array.isArray(b.restNodes) && b.restNodes.length >= 2) return b.restNodes.length - 1;
    if (Array.isArray(b.screenNodes) && b.screenNodes.length >= 2) return b.screenNodes.length - 1;
    if (Array.isArray(b.angles) && b.angles.length >= 1) return b.angles.length;
    return 1;
  };

  const sig = `${actor.id}::${bones.map((b) => `${b.id}:${b.name}:${b.kind}:${b.removable ? 1 : 0}`).join('|')}`;
  if (list.dataset.bonesSig !== sig) {
    list.innerHTML = '';
    list.dataset.bonesSig = sig;
    if (bones.length === 0) {
      const empty = document.createElement('p');
      empty.className = 'panel-hint';
      empty.textContent = 'No clay wires yet — use Wire (R) to draw one on this puppet.';
      list.appendChild(empty);
    } else {
      for (const bone of bones) {
        const row = document.createElement('div');
        row.className = 'bone-row';
        row.dataset.boneId = bone.id;
        row.dataset.segCount = String(segCountOf(bone));

        const bendable = isBendableWireKind(bone.kind);
        const minDeg = bone.kind === 'spine' ? -43 : (bone.kind === 'head' ? -68 : -160);
        const maxDeg = bone.kind === 'spine' ? 43 : (bone.kind === 'head' ? 68 : 160);
        const badgeKind = bone.kind === 'spine' || bone.kind === 'head'
          ? 'spine'
          : (bone.kind === 'bone' ? 'custom' : (bone.kind === 'piece' ? 'piece' : 'pull'));

        const head = document.createElement('div');
        head.className = 'bone-row-head';

        const titleWrap = document.createElement('span');
        titleWrap.className = 'bone-row-title';
        const badge = document.createElement('span');
        badge.className = `bone-badge bone-badge-${badgeKind}`;
        badge.dataset.kind = badgeKind;
        const nameEl = document.createElement('span');
        nameEl.className = 'bone-row-name';
        nameEl.textContent = bone.name || bone.id;
        titleWrap.appendChild(badge);
        titleWrap.appendChild(nameEl);

        const rightWrap = document.createElement('span');
        rightWrap.className = 'bone-row-actions';
        const valEl = document.createElement('span');
        valEl.className = 'bone-row-val';
        rightWrap.appendChild(valEl);

        const resetBtn = document.createElement('button');
        resetBtn.type = 'button';
        resetBtn.className = 'bone-reset-btn';
        resetBtn.title = `Straighten ${bone.name || 'wire'}`;
        resetBtn.setAttribute('aria-label', `Straighten ${bone.name || 'wire'}`);
        resetBtn.textContent = '↺';
        resetBtn.hidden = true;
        resetBtn.addEventListener('click', () => straightenWire(actor.id, bone));
        rightWrap.appendChild(resetBtn);

        if (bone.removable) {
          const delBtn = document.createElement('button');
          delBtn.type = 'button';
          delBtn.className = 'bone-del-btn';
          delBtn.title = `Remove ${bone.name || 'wire'}`;
          delBtn.setAttribute('aria-label', `Remove ${bone.name || 'wire'}`);
          delBtn.textContent = '×';
          delBtn.addEventListener('click', () => removeBone(actor.id, bone.boneId || bone.id));
          rightWrap.appendChild(delBtn);
        }

        head.appendChild(titleWrap);
        head.appendChild(rightWrap);

        const slider = document.createElement('input');
        slider.type = 'range';
        slider.className = 'bone-slider';
        slider.min = String(minDeg);
        slider.max = String(maxDeg);
        slider.step = '1';
        slider.setAttribute('aria-label', `${bone.name || bone.id} curl`);
        let pushed = false;
        slider.addEventListener('pointerdown', () => { pushed = false; });
        slider.addEventListener('input', () => {
          if (!pushed) {
            pushUndoSnapshot();
            pushed = true;
          }
          const deg = Number(slider.value) || 0;
          const rad = (deg * Math.PI) / 180;
          valEl.textContent = `${deg > 0 ? '+' : ''}${Math.round(deg)}°`;
          resetBtn.hidden = Math.abs(deg) < 1;
          const segs = Math.max(1, Number(row.dataset.segCount) || 1);
          const nextVal = bendable && segs > 1 ? distributeCurlAngles(rad, segs) : rad;
          setJoint(actor.id, bone.id, nextVal, { pushUndo: false, render: true, sync: false, dirty: false });
          if (bone.kind === 'spine' || bone.kind === 'head') syncPoseControls();
        });
        slider.addEventListener('change', () => {
          pushed = false;
          markFrameDirty(state.currentFrameIndex);
          setDirty(true);
        });

        row.appendChild(head);
        row.appendChild(slider);
        list.appendChild(row);
      }
    }
  }

  for (const bone of bones) {
    const row = list.querySelector(`.bone-row[data-bone-id="${CSS.escape ? CSS.escape(bone.id) : bone.id}"]`);
    if (!row) continue;
    row.dataset.segCount = String(segCountOf(bone));
    const rawJoint = pose.joints?.[bone.id];
    const rad = bone.kind === 'spine'
      ? (Number(pose.bend) || 0)
      : bone.kind === 'head'
        ? (Number(pose.lean) || 0)
        : wireTotalAngle(rawJoint, bone);
    const isBent = bone.kind === 'spine'
      ? Math.abs(Number(pose.bend) || 0) > 1e-4
      : bone.kind === 'head'
        ? Math.abs(Number(pose.lean) || 0) > 1e-4
        : wireHasBend(rawJoint);
    const deg = Math.round((rad * 180) / Math.PI);
    const slider = row.querySelector('input[type="range"]');
    const valEl = row.querySelector('.bone-row-val');
    const resetBtn = row.querySelector('.bone-reset-btn');
    if (slider && document.activeElement !== slider) {
      const minV = Number(slider.min);
      const maxV = Number(slider.max);
      slider.value = String(clampNum(deg, minV, maxV, 0));
    }
    if (valEl) valEl.textContent = `${deg > 0 ? '+' : ''}${deg}°`;
    if (resetBtn) resetBtn.hidden = !isBent;
    row.classList.toggle('active', state.activeBoneId === bone.id);
  }

  if (dom['btn-clear-custom-bones']) {
    dom['btn-clear-custom-bones'].disabled = !(Array.isArray(actor.bones) && actor.bones.length > 0);
  }
}

function placeStickerOnActor(actorId, stickerName, custom = null) {
  const actor = state.project.cast.find((a) => a.id === actorId);
  const def = STICKERS[stickerName];
  if (!actor || !def) return;
  const info = engine.getActorInfo(actorId);

  let at = custom?.at;
  let size = custom?.size ?? state.stickerSize;
  let turn = custom?.turn ?? state.stickerTurn;
  if (!at && info?.doodle) {
    try {
      const fit = fitting(info.doodle, stickerName);
      at = fit.at;
      size = fit.size;
      turn = fit.turn;
    } catch {
      at = [0, 0.7];
    }
  }
  at = at || [0, 0.7];

  pushUndoSnapshot();
  const op = {
    sticker: stickerName,
    at: [round3(at[0]), round3(at[1])],
    size: round3(clampNum(size, 0.05, 3, 0.4)),
    turn: round3(clampNum(turn, -Math.PI * 2, Math.PI * 2, 0)),
    color: custom?.color || state.stickerColor
  };
  actor.ops.push(op);
  engine.syncCast(state.project.cast);
  markAllFramesDirty();
  renderCurrentFrame();
  setDirty(true);
  plop();
  toast(`Pressed ${STICKER_LABELS[stickerName] || def.letter || stickerName}`);
}

function unstickLastSticker() {
  const actor = selectedActor();
  if (!actor) return;
  for (let i = actor.ops.length - 1; i >= 0; i--) {
    if (actor.ops[i].sticker) {
      pushUndoSnapshot();
      actor.ops.splice(i, 1);
      engine.syncCast(state.project.cast);
      markAllFramesDirty();
      renderCurrentFrame();
      setDirty(true);
      thup(0.65);
      toast('Removed last sticker');
      return;
    }
  }
  toast('No stickers on this puppet yet.');
}

function undoLastSculptOp() {
  const actor = selectedActor();
  if (!actor) return;
  if (actor.ops.length <= 1) {
    toast('Only the body clay is left.');
    return;
  }
  pushUndoSnapshot();
  actor.ops.pop();
  engine.syncCast(state.project.cast);
  markAllFramesDirty();
  renderCurrentFrame();
  setDirty(true);
  thup(0.6);
  toast('Undid last sculpt step');
}

function duplicateSelectedActor() {
  const actor = selectedActor();
  if (!actor) return;
  if (state.project.cast.length >= MAX_ACTORS) {
    toast(`Maximum ${MAX_ACTORS} puppets reached.`);
    return;
  }
  pushUndoSnapshot();
  const copy = createActor({
    id: makeId('actor'),
    name: `${actor.name} Copy`,
    seed: actor.seed + 7,
    scale: actor.scale,
    eyes: actor.eyes,
    ops: actor.ops,
    bones: actor.bones
  });
  state.project.cast.push(copy);
  for (const frame of state.project.frames) {
    const srcPose = frame.poses[actor.id] || createDefaultPose();
    frame.poses[copy.id] = createDefaultPose({ ...srcPose, x: clampNum(srcPose.x + 1.05, -12, 12, 1.05) });
  }
  state.selectedActorId = copy.id;
  engine.syncCast(state.project.cast);
  markAllFramesDirty();
  renderCurrentFrame();
  syncAllUI();
  setDirty(true);
  plop();
  toast(`Duplicated ${actor.name}`);
}

function deleteSelectedActor() {
  const actor = selectedActor();
  if (!actor) return;
  pushUndoSnapshot();
  for (const frame of state.project.frames) {
    // Detach any children cleanly while preserving their world position
    for (const [otherId, p] of Object.entries(frame.poses)) {
      if (otherId !== actor.id && p?.parentId === actor.id) {
        const off = resolveActorWorldOffset(frame.poses, otherId);
        const parentOff = resolveActorWorldOffset(frame.poses, actor.id);
        p.x = round3(clampNum(off.x, -12, 12, p.x));
        p.y = round3(clampNum(off.y, -4, 8, p.y));
        p.z = round3(clampNum(off.z, -4, 4, p.z));
        if (!Number.isFinite(p.x)) p.x = parentOff.x;
        p.parentId = null;
      }
    }
    delete frame.poses[actor.id];
  }
  state.project.cast = state.project.cast.filter((a) => a.id !== actor.id);
  state.selectedActorId = state.project.cast[0]?.id || null;
  engine.syncCast(state.project.cast);
  markAllFramesDirty();
  renderCurrentFrame();
  syncAllUI();
  setDirty(true);
  toast(`Removed ${actor.name}`);
}

function toggleFlip(actorId = state.selectedActorId) {
  const actor = state.project.cast.find((a) => a.id === actorId);
  if (!actor) return false;
  pushUndoSnapshot();
  const pose = ensurePose(currentFrame(), actor.id);
  pose.flipX = !pose.flipX;
  markFrameDirty(state.currentFrameIndex);
  renderCurrentFrame();
  syncPoseControls();
  setDirty(true);
  return pose.flipX;
}

function recolorActor(actorId = state.selectedActorId, hex = dom['recolor-input']?.value) {
  const actor = state.project.cast.find((a) => a.id === actorId);
  if (!actor) return null;
  const cleanHex = hexFromColor(hex, state.clayColor);
  const strokeColors = new Set(
    (actor.ops || [])
      .filter((o) => Array.isArray(o.stroke))
      .map((o) => hexFromColor(o.color, cleanHex))
  );
  const isMultiColor = strokeColors.size > 1;
  pushUndoSnapshot();
  actor.ops = recolorActorOps(actor, cleanHex, { allPieces: !isMultiColor });
  engine.syncCast(state.project.cast);
  markAllFramesDirty();
  renderCurrentFrame();
  syncActorListUI();
  syncPoseControls();
  setDirty(true);
  plop();
  toast(`Recoloured ${actor.name}`);
  return cleanHex;
}

function wouldCreateParentCycle(framePoses, childId, candidateParentId) {
  let cur = candidateParentId;
  const visited = new Set([childId]);
  while (cur) {
    if (visited.has(cur)) return true;
    visited.add(cur);
    cur = framePoses[cur]?.parentId || null;
  }
  return false;
}

function setParent(actorId = state.selectedActorId, newParentId = '') {
  const actor = state.project.cast.find((a) => a.id === actorId);
  if (!actor) return false;
  const frame = currentFrame();
  const pose = ensurePose(frame, actor.id);
  const nextId = newParentId && newParentId !== actor.id && state.project.cast.some((a) => a.id === newParentId)
    ? newParentId
    : null;

  if (nextId && wouldCreateParentCycle(frame.poses, actor.id, nextId)) {
    toast('Cannot attach a puppet to its own child.');
    syncPoseControls();
    return false;
  }
  if ((pose.parentId || null) === nextId) return true;

  pushUndoSnapshot();
  const before = typeof engine?.getActorWorldPos === 'function'
    ? engine.getActorWorldPos(state.project, state.currentFrameIndex, actor.id)
    : resolveActorWorldOffset(frame.poses, actor.id);
  pose.parentId = nextId;
  const after = typeof engine?.getActorWorldPos === 'function'
    ? engine.getActorWorldPos(state.project, state.currentFrameIndex, actor.id)
    : resolveActorWorldOffset(frame.poses, actor.id);

  pose.x = round3(clampNum(pose.x - (after.x - before.x), -12, 12, pose.x));
  pose.y = round3(clampNum(pose.y - (after.y - before.y), -4, 8, pose.y));
  pose.z = round3(clampNum(pose.z - (after.z - before.z), -4, 4, pose.z));

  markFrameDirty(state.currentFrameIndex);
  renderCurrentFrame();
  syncPoseControls();
  setDirty(true);
  if (nextId) {
    const parentName = state.project.cast.find((a) => a.id === nextId)?.name || 'puppet';
    toast(`Attached ${actor.name} to ${parentName}`);
  } else {
    toast(`Detached ${actor.name}`);
  }
  return true;
}

function getSelectedCaption() {
  const frame = currentFrame();
  if (!Array.isArray(frame.captions)) frame.captions = [];
  if (!state.selectedCaptionId) return null;
  return frame.captions.find((c) => c.id === state.selectedCaptionId) || null;
}

function addCaption(opts = {}) {
  const frame = currentFrame();
  if (!Array.isArray(frame.captions)) frame.captions = [];
  pushUndoSnapshot();
  const cap = cloneCaption({
    id: makeId('cap'),
    text: opts.text ?? 'Hello!',
    x: opts.x ?? 0.5,
    y: opts.y ?? 0.22,
    style: CAPTION_STYLES.includes(opts.style) ? opts.style : 'speech',
    tailDir: ['left', 'right', 'none'].includes(opts.tailDir) ? opts.tailDir : 'left',
    color: opts.color ?? '#ffffff',
    textColor: opts.textColor ?? '#1d2125',
    fontSize: opts.fontSize ?? 20
  });
  frame.captions.push(cap);
  state.selectedCaptionId = cap.id;
  syncCaptionControls();
  markFrameDirty(state.currentFrameIndex);
  renderCurrentFrame();
  setDirty(true);
  plop();
  return cap;
}

function deleteSelectedCaption() {
  const frame = currentFrame();
  if (!Array.isArray(frame.captions)) return;
  const idx = frame.captions.findIndex((c) => c.id === state.selectedCaptionId);
  if (idx < 0) return;
  pushUndoSnapshot();
  frame.captions.splice(idx, 1);
  state.selectedCaptionId = frame.captions[0]?.id || null;
  syncCaptionControls();
  markFrameDirty(state.currentFrameIndex);
  renderCurrentFrame();
  setDirty(true);
  toast('Removed speech bubble');
}

function setCamera(patch = {}) {
  const frame = currentFrame();
  pushUndoSnapshot();
  frame.camera = createDefaultCamera({
    ...(frame.camera || createDefaultCamera()),
    ...patch
  });
  markFrameDirty(state.currentFrameIndex);
  renderCurrentFrame();
  syncCameraControls();
  setDirty(true);
  return frame.camera;
}

function reverseFilm() {
  closeAllMenus();
  if (state.playing) stopPlayback();
  if (state.project.frames.length < 2) {
    toast('Add at least 2 frames to reverse your film.');
    return;
  }
  pushUndoSnapshot();
  state.project.frames = reverseFrames(state.project.frames);
  state.currentFrameIndex = Math.max(0, state.project.frames.length - 1 - state.currentFrameIndex);
  markAllFramesDirty();
  renderCurrentFrame();
  syncAllUI();
  setDirty(true);
  plop();
  toast('Reversed film order');
}

function resetPose() {
  const actor = selectedActor();
  if (!actor) return;
  pushUndoSnapshot();
  const frame = currentFrame();
  frame.poses[actor.id] = createDefaultPose();
  markFrameDirty(state.currentFrameIndex);
  renderCurrentFrame();
  syncPoseControls();
  syncBoneControls();
  setDirty(true);
  toast('Pose reset');
}

function applyQuickAct(actMeta) {
  const actor = selectedActor();
  if (!actor) {
    toast('Select a puppet first.');
    return;
  }
  if (!ACTS[actMeta.id]) return;
  pushUndoSnapshot();
  const res = stampActIntoFrames(state.project, {
    actorId: actor.id,
    startFrameIndex: state.currentFrameIndex,
    actName: actMeta.id,
    actsTable: ACTS,
    mirror: Boolean(dom['chk-act-mirror']?.checked),
    strideDx: actMeta.stride || 0
  });
  markAllFramesDirty();
  renderCurrentFrame();
  syncTimelineUI();
  syncPoseControls();
  syncBoneControls();
  setDirty(true);
  plop();
  toast(`${actMeta.label}: ${res.added} new, ${res.updated} updated`);
}

// ============================================================================
// Starter Clay Library Modal
// ============================================================================

function findSpawnSpot() {
  const frame = currentFrame();
  const cx = frame.camera?.panX ?? 0;
  const used = state.project.cast
    .filter((a) => frame.poses[a.id]?.visible !== false)
    .map((a) => {
      const info = engine?.getActorInfo(a.id);
      const base = info?.doodle?.origin?.[0] ?? 0;
      const world = resolveActorWorldOffset(frame.poses, a.id);
      return { x: base + world.x, z: world.z };
    });

  const rows = [
    { z: 0, xs: [0, -0.95, 0.95, -1.45, 1.45] },
    { z: 0.28, xs: [-0.5, 0.5, -1.15, 1.15, 0] },
    { z: -0.35, xs: [0.5, -0.5, 1.15, -1.15, 0] }
  ];

  for (const row of rows) {
    for (const dx of row.xs) {
      const x = cx + dx;
      const z = row.z;
      if (used.every((u) => Math.hypot(u.x - x, (u.z - z) * 1.4) >= 0.85)) {
        return { x, z };
      }
    }
  }

  // Crowded fallback: stay on stage at the slot furthest from existing actors.
  const z = ((state.project.cast.length % 3) - 1) * 0.16;
  const fallbackXs = [-1.2, -0.6, 0, 0.6, 1.2].map((dx) => cx + dx);
  let bestX = cx;
  let bestDist = -1;
  for (const x of fallbackXs) {
    const minDist = used.length
      ? Math.min(...used.map((u) => Math.hypot(u.x - x, (u.z - z) * 1.4)))
      : Infinity;
    if (minDist > bestDist) {
      bestDist = minDist;
      bestX = x;
    }
  }
  return { x: bestX, z };
}

function buildSketchSvg(sketch, colorHex) {
  const svgParts = sketch.lines.map((pts, idx) => {
    const d = pts.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${x} ${y}`).join(' ');
    const strokeHex = idx === 0
      ? colorHex
      : (sketch.colors?.[idx] ? hexFromColor(sketch.colors[idx], colorHex) : colorHex);
    const first = pts[0];
    const last = pts[pts.length - 1];
    const closed = pts.length >= 4 && Math.hypot(first[0] - last[0], first[1] - last[1]) < 4;
    if (idx === 0 || (sketch.colors && closed)) {
      return `<path d="${d} Z" fill="${strokeHex}" stroke="#1f1b18" stroke-width="${idx === 0 ? 2.5 : 1.8}" stroke-linejoin="round" stroke-linecap="round"/>`;
    }
    const w = (sketch.widths?.[idx] ?? 0.9) * 5.8;
    return `<path d="${d}" fill="none" stroke="${strokeHex}" stroke-width="${w.toFixed(1)}" stroke-linejoin="round" stroke-linecap="round"/>` +
           `<path d="${d}" fill="none" stroke="#1f1b18" stroke-width="1.4" stroke-linejoin="round" stroke-linecap="round" opacity="0.35"/>`;
  });
  return `<svg viewBox="-6 -6 112 112" width="68" height="68" aria-hidden="true">${svgParts.join('')}</svg>`;
}

function setLibraryTab(tab) {
  state.libraryTab = tab === 'props' ? 'props' : 'creatures';
  state.libraryColorTouched = false;
  if (dom['lib-tab-creatures']) {
    const active = state.libraryTab === 'creatures';
    dom['lib-tab-creatures'].classList.toggle('active', active);
    dom['lib-tab-creatures'].setAttribute('aria-selected', active ? 'true' : 'false');
    dom['lib-tab-creatures'].setAttribute('aria-pressed', active ? 'true' : 'false');
  }
  if (dom['lib-tab-props']) {
    const active = state.libraryTab === 'props';
    dom['lib-tab-props'].classList.toggle('active', active);
    dom['lib-tab-props'].setAttribute('aria-selected', active ? 'true' : 'false');
    dom['lib-tab-props'].setAttribute('aria-pressed', active ? 'true' : 'false');
  }
  renderLibraryGrid();
}

function renderLibraryGrid() {
  const grid = dom['library-grid'];
  if (!grid) return;
  grid.innerHTML = '';

  if (state.libraryTab === 'props') {
    CLAY_PROPS.forEach((prop, index) => {
      const colorHex = state.libraryColorTouched ? state.libraryColor : hexFromColor(prop.color, '#db3f28');
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'library-card';
      btn.dataset.propIndex = String(index);
      btn.innerHTML = `${buildSketchSvg(prop, colorHex)}<span>${escapeHtml(prop.name)}</span>`;
      btn.addEventListener('click', () => {
        insertProp(index, colorHex);
        closeLibrary();
      });
      grid.appendChild(btn);
    });
    return;
  }

  SKETCHES.forEach((sketch, index) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'library-card';
    btn.dataset.sketchIndex = String(index);
    btn.innerHTML = `${buildSketchSvg(sketch, state.libraryColor)}<span>${formatSketchTitle(sketch.name)}</span>`;
    btn.addEventListener('click', () => {
      insertSketch(index, state.libraryColor);
      closeLibrary();
    });
    grid.appendChild(btn);
  });
}

function openLibrary() {
  closeAllMenus();
  setLibraryTab(state.libraryTab || 'creatures');
  setModalOpen(dom['library-modal'], true);
}

function closeLibrary() {
  setModalOpen(dom['library-modal'], false);
}

function insertProp(index, color = null) {
  const prop = CLAY_PROPS[index];
  if (!prop) return null;
  if (state.project.cast.length >= MAX_ACTORS) {
    toast(`Maximum ${MAX_ACTORS} puppets reached.`);
    return null;
  }
  const propColor = color || prop.color || state.libraryColor;
  pushUndoSnapshot();
  const spawn = findSpawnSpot();
  const actor = createActor({
    id: makeId('actor'),
    name: prop.name,
    seed: 101 + index * 17 + state.project.cast.length * 7,
    scale: 1,
    eyes: false,
    ops: sketchToActorOps(prop.lines, {
      color: propColor,
      colors: prop.colors || null,
      widths: prop.widths || null,
      x: 0,
      height: 1.25
    })
  });
  state.project.cast.push(actor);
  for (const frame of state.project.frames) {
    frame.poses[actor.id] = createDefaultPose({ x: round3(spawn.x), y: 0, z: round3(spawn.z) });
  }
  state.selectedActorId = actor.id;
  setTool('pose');
  engine.syncCast(state.project.cast);
  markAllFramesDirty();
  renderCurrentFrame();
  syncAllUI();
  setDirty(true);
  plop();
  toast(`Added ${actor.name}!`);
  return actor;
}

function insertSketch(index, color = state.libraryColor) {
  const sketch = SKETCHES[index];
  if (!sketch) return null;
  if (state.project.cast.length >= MAX_ACTORS) {
    toast(`Maximum ${MAX_ACTORS} puppets reached.`);
    return null;
  }
  pushUndoSnapshot();
  const spawn = findSpawnSpot();
  const ops = sketchToActorOps(sketch.lines, { color, x: 0, height: 1.35 });
  const actor = createActor({
    id: makeId('actor'),
    name: formatSketchTitle(sketch.name),
    seed: 17 + index * 13 + state.project.cast.length * 7,
    scale: 1,
    eyes: true,
    ops,
    bones: analyzeSilhouetteBones(ops)
  });
  state.project.cast.push(actor);
  for (const frame of state.project.frames) {
    frame.poses[actor.id] = createDefaultPose({ x: round3(spawn.x), y: 0, z: round3(spawn.z) });
  }
  state.selectedActorId = actor.id;
  setTool('pose');
  engine.syncCast(state.project.cast);
  markAllFramesDirty();
  renderCurrentFrame();
  syncAllUI();
  setDirty(true);
  plop();
  toast(`Added ${actor.name}!`);
  return actor;
}

// ============================================================================
// Timeline & Frames & Playback
// ============================================================================

function selectFrame(index) {
  if (state.playing) stopPlayback();
  const maxIdx = Math.max(0, state.project.frames.length - 1);
  state.currentFrameIndex = clampNum(index, 0, maxIdx, 0);
  renderCurrentFrame();
  syncTimelineUI();
  syncPoseControls();
  syncBoneControls();
  syncStageControls();
  syncFrameMotionControls();
  syncCaptionControls();
  const cur = currentFrame();
  if (cur && (state.dirtyThumbs.has(cur.id) || !state.thumbCache.has(cur.id))) {
    scheduleThumbnailCapture(24);
  }
}

function addFrame() {
  if (state.playing) stopPlayback();
  if (state.project.frames.length >= MAX_FRAMES) {
    toast(`Maximum ${MAX_FRAMES} frames reached.`);
    return;
  }
  pushUndoSnapshot();
  const prev = currentFrame();
  const nextFrame = createFrame({
    id: makeId('frame'),
    hold: 1,
    ease: prev.ease || 'even',
    curve: prev.curve || 'straight',
    camera: prev.camera ? createDefaultCamera(prev.camera) : createDefaultCamera(),
    setId: prev.setId ?? null,
    lightPreset: prev.lightPreset ?? null,
    sound: '',
    captions: Array.isArray(prev.captions) ? prev.captions.map((c) => cloneCaption(c)) : [],
    poses: cloneFramePoses(prev.poses),
    behindStrokes: prev.behindStrokes.map(cloneBehindStroke).filter(Boolean)
  });
  const insertAt = state.currentFrameIndex + 1;
  state.project.frames.splice(insertAt, 0, nextFrame);
  state.currentFrameIndex = insertAt;
  markFrameDirty(insertAt);
  renderCurrentFrame();
  syncTimelineUI();
  syncStageControls();
  syncFrameMotionControls();
  syncCaptionControls();
  setDirty(true);
  plop();
}

function duplicateFrame() {
  addFrame();
}

function moveFrame(dir) {
  if (state.playing) stopPlayback();
  const from = state.currentFrameIndex;
  const to = from + dir;
  if (to < 0 || to >= state.project.frames.length) return;
  pushUndoSnapshot();
  const [moved] = state.project.frames.splice(from, 1);
  state.project.frames.splice(to, 0, moved);
  state.currentFrameIndex = to;
  engine.invalidateOnionCache();
  renderCurrentFrame();
  syncTimelineUI();
  setDirty(true);
}

function deleteFrame() {
  if (state.playing) stopPlayback();
  if (state.project.frames.length <= 1) {
    toast('A film needs at least one frame.');
    return;
  }
  pushUndoSnapshot();
  const [removed] = state.project.frames.splice(state.currentFrameIndex, 1);
  if (removed) {
    state.thumbCache.delete(removed.id);
    state.dirtyThumbs.delete(removed.id);
  }
  state.currentFrameIndex = Math.min(state.currentFrameIndex, state.project.frames.length - 1);
  engine.invalidateOnionCache();
  renderCurrentFrame();
  syncTimelineUI();
  syncPoseControls();
  syncBoneControls();
  syncFrameMotionControls();
  setDirty(true);
}

function startPlayback() {
  if (state.playing || state.project.frames.length === 0) return;
  if (state.pendingStrokes.length > 0) finishPendingClay();
  cancelPendingOverlayMove();
  closeAllMenus();
  state.playing = true;
  state.playFrameIndex = state.currentFrameIndex;
  state.playFrameStart = performance.now();
  state.playBoilIndex = state.currentFrameIndex;
  state.lastPlayedSoundFrame = state.playFrameIndex;
  if (state.project.frames[state.playFrameIndex]?.sound) {
    playFrameSound(state.project.frames[state.playFrameIndex].sound);
  }
  updatePlayButtonUI();

  const tick = (now) => {
    if (!state.playing) return;
    const frames = state.project.frames;
    const fps = Math.max(1, Number(state.project.stage.fps) || 12);
    const tween = Boolean(state.project.stage.tween);
    const loop = Boolean(state.project.stage.loop);

    let frame = frames[state.playFrameIndex] || frames[0];
    let frameMs = (1000 / fps) * Math.max(1, Number(frame.hold) || 1);
    let elapsed = now - state.playFrameStart;

    while (elapsed >= frameMs) {
      elapsed -= frameMs;
      if (state.playFrameIndex + 1 < frames.length) {
        state.playFrameIndex += 1;
        state.playFrameStart = now - elapsed;
        state.playBoilIndex += 1;
      } else if (loop && frames.length > 1) {
        state.playFrameIndex = 0;
        state.playFrameStart = now - elapsed;
        state.playBoilIndex += 1;
      } else {
        state.currentFrameIndex = frames.length - 1;
        stopPlayback();
        return;
      }
      frame = frames[state.playFrameIndex];
      frameMs = (1000 / fps) * Math.max(1, Number(frame.hold) || 1);
    }

    const hasNext = state.playFrameIndex + 1 < frames.length || (loop && frames.length > 1);
    const nextIndex = state.playFrameIndex + 1 < frames.length ? state.playFrameIndex + 1 : 0;
    const tweenT = tween && hasNext ? clampNum(elapsed / frameMs, 0, 1, 0) : 0;

    if (state.playFrameIndex !== state.lastPlayedSoundFrame) {
      state.lastPlayedSoundFrame = state.playFrameIndex;
      const snd = frames[state.playFrameIndex]?.sound;
      if (snd) playFrameSound(snd);
    }

    state.currentFrameIndex = state.playFrameIndex;
    engine.applyFrame(state.project, state.playFrameIndex, {
      nextIndex: tween && hasNext ? nextIndex : state.playFrameIndex,
      tweenT,
      boilFrame: state.playBoilIndex,
      showOnion: false
    });
    if (dom['frame-counter']) {
      dom['frame-counter'].textContent = `${state.playFrameIndex + 1} / ${frames.length}`;
    }
    renderOverlay();
    state.rafId = requestAnimationFrame(tick);
  };

  state.rafId = requestAnimationFrame(tick);
}

function stopPlayback() {
  state.playing = false;
  state.lastPlayedSoundFrame = -1;
  if (state.rafId) {
    cancelAnimationFrame(state.rafId);
    state.rafId = null;
  }
  updatePlayButtonUI();
  renderCurrentFrame();
  syncTimelineUI();
  syncPoseControls();
  syncBoneControls();
  syncStageControls();
  syncFrameMotionControls();
  syncCaptionControls();
}

function togglePlay() {
  if (state.playing) stopPlayback();
  else startPlayback();
}

function updatePlayButtonUI() {
  const btn = dom['pb-play'];
  if (!btn) return;
  btn.classList.toggle('playing', state.playing);
  btn.setAttribute('aria-pressed', state.playing ? 'true' : 'false');
  btn.title = state.playing ? 'Pause (P or Enter)' : 'Play (P or Enter)';
}

// ============================================================================
// Stage Set / Lighting / Aspect / Background
// ============================================================================

function setSet(setId) {
  if (!SET_IDS.includes(setId)) return;
  const frame = currentFrame();
  pushUndoSnapshot();
  frame.setId = setId;
  if (state.project.frames.length === 1 && state.currentFrameIndex === 0) {
    state.project.stage.setId = setId;
  }
  engine.syncStage(state.project);
  if (state.project.frames.length === 1) markAllFramesDirty();
  else markFrameDirty(state.currentFrameIndex);
  renderCurrentFrame();
  syncStageControls();
  setDirty(true);
}

function setLight(lightPreset) {
  const frame = currentFrame();
  pushUndoSnapshot();
  frame.lightPreset = lightPreset;
  if (state.project.frames.length === 1 && state.currentFrameIndex === 0) {
    state.project.stage.lightPreset = lightPreset;
  }
  engine.syncStage(state.project);
  if (state.project.frames.length === 1) markAllFramesDirty();
  else markFrameDirty(state.currentFrameIndex);
  renderCurrentFrame();
  syncStageControls();
  setDirty(true);
}

function setBackdropColor(hex) {
  const clean = hexFromColor(hex, '#f3ecdf');
  state.project.stage.backdropColor = clean;
  engine.syncStage(state.project);
  markAllFramesDirty();
  renderCurrentFrame();
  syncStageControls();
  setDirty(true);
}

function setAspect(aspectId) {
  const preset = ASPECT_PRESETS.find((p) => p.id === aspectId);
  if (!preset) return;
  pushUndoSnapshot();
  state.project.stage.width = preset.width;
  state.project.stage.height = preset.height;
  engine.syncStage(state.project);
  resizeStageViewport();
  markAllFramesDirty();
  renderCurrentFrame();
  syncStageControls();
  setDirty(true);
}

// ============================================================================
// File Save / Open / New / Exports
// ============================================================================

function openConfirmModal({ title, body, okLabel = 'Continue', showSaveFirst = false }) {
  return new Promise((resolve) => {
    if (dom['confirm-title']) dom['confirm-title'].textContent = title;
    if (dom['confirm-body']) dom['confirm-body'].textContent = body;
    if (dom['confirm-ok']) dom['confirm-ok'].textContent = okLabel;
    if (dom['confirm-save-first']) dom['confirm-save-first'].hidden = !showSaveFirst;
    state.confirmResolver = resolve;
    setModalOpen(dom['confirm-modal'], true);
  });
}

function resolveConfirmModal(choice) {
  setModalOpen(dom['confirm-modal'], false);
  const fn = state.confirmResolver;
  state.confirmResolver = null;
  fn?.(choice);
}

async function confirmDiscardIfDirty() {
  if (!state.dirty) return true;
  const choice = await openConfirmModal({
    title: 'Save your clay film first?',
    body: 'You have unsaved changes. Save a .clm file before continuing, or discard them.',
    okLabel: 'Discard changes',
    showSaveFirst: true
  });
  if (choice === 'save') {
    await saveProjectFile();
    return true;
  }
  return choice === 'ok';
}

async function saveProjectFile() {
  try {
    const bytes = await packageProjectBytes(state.project);
    const blob = new Blob([bytes], { type: 'application/octet-stream' });
    downloadBlob(blob, `${safeFileStem(state.project.name)}.clm`);
    state.dirty = false;
    updateSaveIndicator('saved', 'Saved');
    persistDraft();
    toast('Saved .clm project!');
  } catch (err) {
    console.error(err);
    toast(`Save failed: ${err.message}`, 3600);
  }
}

async function openProjectFromFile(file) {
  if (!file) return;
  const proceed = await confirmDiscardIfDirty();
  if (!proceed) return;
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const loaded = await parseProjectBytes(bytes);
    loadProject(loaded, { resetHistory: true, markDirty: true });
    toast(`Opened ${loaded.name}${isClmFileName(file.name) ? '' : ' (JSON)'}`);
  } catch (err) {
    console.error(err);
    toast(`Could not open file: ${err.message}`, 4000);
  }
}

function loadProject(nextProject, { resetHistory = false, markDirty = false } = {}) {
  if (state.playing) stopPlayback();
  cancelPendingOverlayMove();
  state.overlayRect = null;
  clearPendingInk();
  state.project = normalizeProject(nextProject);
  state.currentFrameIndex = 0;
  state.selectedActorId = state.project.cast[0]?.id || null;
  state.thumbCache.clear();
  state.dirtyThumbs.clear();
  for (const f of state.project.frames) state.dirtyThumbs.add(f.id);
  if (resetHistory) state.history.clear();
  updateUndoRedoButtons();

  engine?.invalidateOnionCache();
  engine?.setBackgroundImageUrl(state.project.stage.backgroundImage || null, () => {
    renderCurrentFrame();
  });
  engine?.syncStage(state.project);
  engine?.syncCast(state.project.cast);
  resizeStageViewport();
  renderCurrentFrame();
  syncAllUI();
  setDirty(markDirty);
  scheduleThumbnailCapture();
}

async function newProject() {
  closeAllMenus();
  const proceed = await confirmDiscardIfDirty();
  if (!proceed) return;
  loadProject(createStarterProject(), { resetHistory: true, markDirty: false });
  persistDraft();
  toast('Started a new clay film');
}

async function runExport(format) {
  if (state.exporting || !engine) return;
  closeAllMenus();
  if (state.playing) stopPlayback();
  if (state.pendingStrokes.length > 0) finishPendingClay();

  state.exporting = true;
  const titles = {
    mp4: 'Exporting MP4 Video',
    webm: 'Exporting WebM Video',
    gif: 'Exporting Animated GIF',
    png: 'Exporting Current Frame PNG',
    zip: 'Exporting PNG Sequence (ZIP)'
  };
  if (dom['export-title']) dom['export-title'].textContent = titles[format] || 'Exporting';
  if (dom['export-status']) dom['export-status'].textContent = 'Preparing stage…';
  if (dom['export-bar']) dom['export-bar'].style.width = '0%';
  if (dom['export-close']) dom['export-close'].disabled = true;
  setModalOpen(dom['export-modal'], true);

  const onProgress = (fraction, message) => {
    if (dom['export-bar']) dom['export-bar'].style.width = `${Math.round(clampNum(fraction, 0, 1, 0) * 100)}%`;
    if (dom['export-status'] && message) dom['export-status'].textContent = message;
  };

  try {
    if (format === 'png') {
      await exportPNG(engine, state.project, state.currentFrameIndex);
      onProgress(1, 'PNG downloaded!');
    } else if (format === 'zip') {
      await exportPngZip(engine, state.project, { onProgress });
      onProgress(1, 'PNG sequence ZIP downloaded!');
    } else if (format === 'gif') {
      await exportGIF(engine, state.project, { maxWidth: 640, onProgress });
      onProgress(1, 'GIF downloaded!');
    } else if (format === 'webm') {
      await exportWebM(engine, state.project, { onProgress });
      onProgress(1, 'WebM video downloaded!');
    } else if (format === 'mp4') {
      const res = await exportMP4(engine, state.project, { onProgress });
      onProgress(1, `${res.ext?.toUpperCase() || 'MP4'} video downloaded!`);
    }
    plop();
  } catch (err) {
    console.error('Export failed:', err);
    if (dom['export-status']) dom['export-status'].textContent = `Export failed: ${err.message}`;
  } finally {
    state.exporting = false;
    if (dom['export-close']) dom['export-close'].disabled = false;
    renderCurrentFrame();
  }
}

// ============================================================================
// Theme, Sound, Panels
// ============================================================================

function applyTheme(mode) {
  const isLight = mode === 'light';
  if (isLight) {
    document.documentElement.setAttribute('data-theme', 'light');
  } else {
    document.documentElement.removeAttribute('data-theme');
  }
  try {
    localStorage.setItem(THEME_KEY, isLight ? 'light' : 'dark');
  } catch {}
  if (dom['btn-theme']) {
    dom['btn-theme'].title = isLight ? 'Switch to Night desk theme' : 'Switch to Paper light theme';
    dom['btn-theme'].setAttribute('aria-pressed', isLight ? 'true' : 'false');
  }
}

function setTheme(mode) {
  applyTheme(mode);
}

function toggleTheme() {
  const isLight = document.documentElement.getAttribute('data-theme') === 'light';
  applyTheme(isLight ? 'dark' : 'light');
}

function syncSoundButton() {
  const on = soundOn();
  if (!dom['btn-sound']) return;
  dom['btn-sound'].setAttribute('aria-pressed', on ? 'true' : 'false');
  dom['btn-sound'].classList.toggle('on', on);
  dom['btn-sound'].classList.toggle('muted', !on);
  dom['btn-sound'].title = on ? 'Mute studio sounds' : 'Turn studio sounds on';
}

function togglePanels() {
  state.panelsHidden = !state.panelsHidden;
  document.body.classList.toggle('panels-hidden', state.panelsHidden);
  if (dom['panels-show']) dom['panels-show'].hidden = !state.panelsHidden;
  requestAnimationFrame(() => {
    resizeStageViewport();
    renderCurrentFrame();
  });
}

// ============================================================================
// Dynamic Palette / Picker Builders
// ============================================================================

function buildColorGrid(container, colors, activeHex, onPick) {
  if (!container) return;
  container.innerHTML = '';
  for (const c of colors) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'color-swatch';
    btn.style.background = c.hex;
    btn.title = c.label;
    btn.dataset.color = c.hex;
    btn.setAttribute('aria-label', c.label);
    btn.classList.toggle('active', c.hex.toLowerCase() === activeHex.toLowerCase());
    btn.addEventListener('click', () => onPick(c.hex));
    container.appendChild(btn);
  }
}

function updateActiveSwatch(container, hex) {
  if (!container) return;
  const target = hexFromColor(hex, '').toLowerCase();
  container.querySelectorAll('.color-swatch').forEach((btn) => {
    btn.classList.toggle('active', (btn.dataset.color || '').toLowerCase() === target);
  });
}

function buildStaticPickers() {
  buildColorGrid(dom['clay-color-grid'], CLAY_PALETTE, state.clayColor, (hex) => {
    state.clayColor = hex;
    if (dom['clay-custom-color']) dom['clay-custom-color'].value = hex;
    if (dom['clay-color-dot']) dom['clay-color-dot'].style.background = hex;
    updateActiveSwatch(dom['clay-color-grid'], hex);
  });

  buildColorGrid(dom['behind-color-grid'], CLAY_PALETTE, state.behindColor, (hex) => {
    state.behindColor = hex;
    state.behindTool = 'brush';
    if (dom['behind-custom-color']) dom['behind-custom-color'].value = hex;
    updateActiveSwatch(dom['behind-color-grid'], hex);
    syncBehindControls();
  });

  buildColorGrid(dom['sticker-color-grid'], CLAY_PALETTE, state.stickerColor, (hex) => {
    state.stickerColor = hex;
    updateActiveSwatch(dom['sticker-color-grid'], hex);
  });

  const backdropPalette = [
    { label: 'Warm Paper', hex: '#f3ecdf' },
    { label: 'Soft Cream', hex: '#efe4d0' },
    { label: 'Sky Blue', hex: '#d8e7f6' },
    { label: 'Mint Card', hex: '#d9eee5' },
    { label: 'Blush Pink', hex: '#f6dfe4' },
    { label: 'Sunny Card', hex: '#f9ebc6' },
    { label: 'Studio Slate', hex: '#d7dce3' },
    { label: 'Night Desk', hex: '#282c36' }
  ];
  buildColorGrid(dom['backdrop-color-grid'], backdropPalette, state.project.stage.backdropColor, (hex) => {
    pushUndoSnapshot();
    setBackdropColor(hex);
  });

  buildColorGrid(dom['library-color-grid'], CLAY_PALETTE, state.libraryColor, (hex) => {
    state.libraryColor = hex;
    state.libraryColorTouched = true;
    updateActiveSwatch(dom['library-color-grid'], hex);
    renderLibraryGrid();
  });

  buildColorGrid(dom['caption-color-grid'], CAPTION_COLORS, '#ffffff', (hex) => {
    const cap = getSelectedCaption();
    if (!cap) return;
    const preset = CAPTION_COLORS.find((c) => c.hex.toLowerCase() === hex.toLowerCase());
    pushUndoSnapshot();
    cap.color = hex;
    cap.textColor = preset?.textColor || contrastColor(hex);
    updateActiveSwatch(dom['caption-color-grid'], hex);
    markFrameDirty(state.currentFrameIndex);
    renderCurrentFrame();
    setDirty(true);
  });

  // Sticker cards
  if (dom['sticker-grid']) {
    dom['sticker-grid'].innerHTML = '';
    for (const key of STICKER_KEYS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'sticker-btn';
      btn.dataset.sticker = key;
      btn.textContent = STICKER_LABELS[key] || key;
      btn.classList.toggle('active', state.selectedSticker === key);
      btn.addEventListener('click', () => {
        state.selectedSticker = key;
        dom['sticker-grid'].querySelectorAll('.sticker-btn').forEach((b) => {
          b.classList.toggle('active', b.dataset.sticker === key);
        });
        const sel = selectedActor();
        if (sel) {
          placeStickerOnActor(sel.id, key);
        }
      });
      dom['sticker-grid'].appendChild(btn);
    }
  }

  // Mouth buttons
  if (dom['mouth-buttons']) {
    dom['mouth-buttons'].innerHTML = '';
    for (const mouth of MOUTHS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'mouth-btn';
      btn.dataset.mouth = mouth;
      btn.textContent = MOUTH_LABELS[mouth] || mouth;
      btn.addEventListener('click', () => {
        const actor = selectedActor();
        if (!actor) return;
        pushUndoSnapshot();
        ensurePose(currentFrame(), actor.id).mouth = mouth;
        markFrameDirty(state.currentFrameIndex);
        renderCurrentFrame();
        syncPoseControls();
        setDirty(true);
      });
      dom['mouth-buttons'].appendChild(btn);
    }
  }

  // One-tap Acts grid
  if (dom['acts-grid']) {
    dom['acts-grid'].innerHTML = '';
    for (const act of QUICK_ACTS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'chip-btn act-btn';
      btn.dataset.act = act.id;
      btn.textContent = act.label;
      btn.addEventListener('click', () => applyQuickAct(act));
      dom['acts-grid'].appendChild(btn);
    }
  }
}

// ============================================================================
// UI Synchronization
// ============================================================================

function syncAllUI() {
  if (dom['project-name']) dom['project-name'].value = state.project.name || 'Untitled Clay Film';
  if (dom['clay-color-dot']) dom['clay-color-dot'].style.background = state.clayColor;
  if (dom['clay-custom-color']) dom['clay-custom-color'].value = state.clayColor;
  if (dom['stroke-width']) dom['stroke-width'].value = String(state.strokeWidth);
  if (dom['stroke-width-val']) dom['stroke-width-val'].textContent = `${state.strokeWidth.toFixed(1)}×`;
  if (dom['chk-auto-eyes']) dom['chk-auto-eyes'].checked = state.autoEyes;
  if (dom['chk-draw-on-selected']) dom['chk-draw-on-selected'].checked = state.drawOnSelected;

  if (dom['sticker-size']) dom['sticker-size'].value = String(state.stickerSize);
  if (dom['sticker-size-val']) dom['sticker-size-val'].textContent = state.stickerSize.toFixed(2);
  const stickerDeg = Math.round((state.stickerTurn * 180) / Math.PI);
  if (dom['sticker-turn']) dom['sticker-turn'].value = String(stickerDeg);
  if (dom['sticker-turn-val']) dom['sticker-turn-val'].textContent = `${stickerDeg}°`;

  syncBehindControls();
  syncRightPanelVisibility();
  syncActorListUI();
  syncPoseControls();
  syncBoneControls();
  syncCaptionControls();
  syncStageControls();
  syncFrameMotionControls();
  syncTimelineUI();
  updateUndoRedoButtons();
  syncSoundButton();
  updateDrawActionBar();
}

function syncBehindControls() {
  if (dom['behind-tool-brush']) {
    dom['behind-tool-brush'].classList.toggle('active', state.behindTool === 'brush');
  }
  if (dom['behind-tool-eraser']) {
    dom['behind-tool-eraser'].classList.toggle('active', state.behindTool === 'eraser');
  }
  if (dom['behind-brush-size']) dom['behind-brush-size'].value = String(state.behindSize);
  if (dom['behind-brush-size-val']) dom['behind-brush-size-val'].textContent = String(Math.round(state.behindSize));
  if (dom['behind-custom-color']) dom['behind-custom-color'].value = state.behindColor;
}

function syncActorListUI() {
  const list = dom['actor-select-list'];
  if (!list) return;
  list.innerHTML = '';
  for (const actor of state.project.cast) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'actor-chip';
    btn.classList.toggle('active', actor.id === state.selectedActorId);
    const dotColor = hexFromColor(actor.ops?.[0]?.color, '#db3f28');
    btn.innerHTML = `<span class="actor-dot" style="background:${dotColor}"></span><span>${escapeHtml(actor.name)}</span>`;
    btn.addEventListener('click', () => selectActor(actor.id));
    list.appendChild(btn);
  }
}

function escapeHtml(text) {
  return String(text || '').replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  }[ch]));
}

function syncPoseControls() {
  const actor = selectedActor();
  if (!actor) return;
  const frame = currentFrame();
  const pose = ensurePose(frame, actor.id);

  if (dom['actor-name-input'] && document.activeElement !== dom['actor-name-input']) {
    dom['actor-name-input'].value = actor.name;
  }
  if (dom['chk-actor-visible']) dom['chk-actor-visible'].checked = pose.visible !== false;

  if (dom['btn-flip-actor']) {
    const flipped = Boolean(pose.flipX);
    dom['btn-flip-actor'].classList.toggle('active', flipped);
    dom['btn-flip-actor'].classList.toggle('on', flipped);
    dom['btn-flip-actor'].setAttribute('aria-pressed', flipped ? 'true' : 'false');
  }

  if (dom['recolor-input'] && document.activeElement !== dom['recolor-input']) {
    dom['recolor-input'].value = hexFromColor(actor.ops?.[0]?.color, state.clayColor);
  }

  const info = engine?.getActorInfo(actor.id);
  if (dom['pose-legs-wrap']) {
    dom['pose-legs-wrap'].hidden = !(info?.doodle?.legs?.length > 0);
  }

  if (dom['pose-parent']) {
    const sel = dom['pose-parent'];
    const validParents = state.project.cast.filter(
      (other) => other.id !== actor.id && !wouldCreateParentCycle(frame.poses, actor.id, other.id)
    );
    const sig = validParents.map((p) => `${p.id}:${p.name}`).join('|');
    if (sel.dataset.optionsSig !== sig) {
      sel.innerHTML = '';
      const noneOpt = document.createElement('option');
      noneOpt.value = '';
      noneOpt.textContent = 'None';
      sel.appendChild(noneOpt);
      for (const other of validParents) {
        const opt = document.createElement('option');
        opt.value = other.id;
        opt.textContent = other.name;
        sel.appendChild(opt);
      }
      sel.dataset.optionsSig = sig;
    }
    const desired = pose.parentId && validParents.some((p) => p.id === pose.parentId)
      ? pose.parentId
      : '';
    if (sel.value !== desired) sel.value = desired;
  }

  const sliders = [
    ['pose-z', 'pose-z-val', pose.z, (v) => v.toFixed(2)],
    ['pose-scale', 'pose-scale-val', pose.scale, (v) => `${v.toFixed(2)}×`],
    ['pose-squash', 'pose-squash-val', pose.squash, (v) => v.toFixed(2)],
    ['pose-bend', 'pose-bend-val', pose.bend, (v) => v.toFixed(2)],
    ['pose-lean', 'pose-lean-val', pose.lean, (v) => `${Math.round((v * 180) / Math.PI)}°`],
    ['pose-turn', 'pose-turn-val', pose.turn, (v) => `${Math.round((v * 180) / Math.PI)}°`],
    ['pose-twist', 'pose-twist-val', pose.twist, (v) => v.toFixed(2)],
    ['pose-sway', 'pose-sway-val', pose.sway, (v) => v.toFixed(2)],
    ['pose-step', 'pose-step-val', pose.step, (v) => v.toFixed(2)],
    ['pose-lift', 'pose-lift-val', pose.lift, (v) => v.toFixed(2)],
    ['pose-shut', 'pose-shut-val', pose.shut, (v) => `${Math.round(v * 100)}%`]
  ];
  for (const [id, valId, val, fmt] of sliders) {
    if (dom[id]) dom[id].value = String(val);
    if (dom[valId]) dom[valId].textContent = fmt(Number(val) || 0);
  }

  if (dom['gaze-dot']) {
    const gx = clampNum(pose.look?.[0] ?? 0, -1, 1, 0);
    const gy = clampNum(pose.look?.[1] ?? 0, -1, 1, 0);
    dom['gaze-dot'].style.left = `${(gx * 0.42 + 0.5) * 100}%`;
    dom['gaze-dot'].style.top = `${(-gy * 0.42 + 0.5) * 100}%`;
  }

  if (dom['mouth-buttons']) {
    dom['mouth-buttons'].querySelectorAll('[data-mouth]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.mouth === pose.mouth);
    });
  }
}

function syncCaptionControls() {
  const cap = getSelectedCaption();
  if (!cap && state.selectedCaptionId) {
    state.selectedCaptionId = null;
  }
  if (dom['caption-editor']) dom['caption-editor'].hidden = !cap;
  if (!cap) return;

  if (dom['caption-text'] && document.activeElement !== dom['caption-text']) {
    dom['caption-text'].value = cap.text || '';
  }
  if (dom['caption-style-buttons']) {
    dom['caption-style-buttons'].querySelectorAll('[data-caption-style]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.captionStyle === cap.style);
    });
  }
  if (dom['caption-tail-buttons']) {
    dom['caption-tail-buttons'].querySelectorAll('[data-caption-tail]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.captionTail === cap.tailDir);
    });
  }
  if (dom['caption-size']) dom['caption-size'].value = String(cap.fontSize || 20);
  if (dom['caption-size-val']) dom['caption-size-val'].textContent = `${Math.round(cap.fontSize || 20)}px`;
  updateActiveSwatch(dom['caption-color-grid'], cap.color || '#ffffff');
}

function syncCameraControls() {
  const cam = currentFrame().camera || createDefaultCamera();
  if (dom['cam-zoom']) dom['cam-zoom'].value = String(cam.zoom);
  if (dom['cam-zoom-val']) dom['cam-zoom-val'].textContent = `${Number(cam.zoom).toFixed(2)}×`;
  if (dom['cam-pan-x']) dom['cam-pan-x'].value = String(cam.panX);
  if (dom['cam-pan-x-val']) dom['cam-pan-x-val'].textContent = Number(cam.panX).toFixed(2);
  if (dom['cam-pan-y']) dom['cam-pan-y'].value = String(cam.panY);
  if (dom['cam-pan-y-val']) dom['cam-pan-y-val'].textContent = Number(cam.panY).toFixed(2);
}

function syncStageControls() {
  const stage = state.project.stage;
  const resolved = resolveFrameSet(state.project, state.currentFrameIndex);
  if (dom['set-cards']) {
    dom['set-cards'].querySelectorAll('[data-set]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.set === resolved.setId);
    });
  }
  if (dom['words-row']) dom['words-row'].hidden = resolved.setId !== 'words';
  if (dom['words-input'] && document.activeElement !== dom['words-input']) {
    dom['words-input'].value = stage.wordsText || 'HELLO';
  }
  if (dom['light-buttons']) {
    dom['light-buttons'].querySelectorAll('[data-light]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.light === resolved.lightPreset);
    });
  }
  if (dom['backdrop-custom-color']) dom['backdrop-custom-color'].value = stage.backdropColor;
  updateActiveSwatch(dom['backdrop-color-grid'], stage.backdropColor);

  const curAspect = ASPECT_PRESETS.find((p) => p.width === stage.width && p.height === stage.height)?.id || '16:9';
  if (dom['aspect-buttons']) {
    dom['aspect-buttons'].querySelectorAll('[data-aspect]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.aspect === curAspect);
    });
  }
  if (dom['btn-clear-bg']) dom['btn-clear-bg'].disabled = !stage.backgroundImage;
  syncCameraControls();
}

function syncFrameMotionControls() {
  const frame = currentFrame();
  if (dom['frame-hold-val']) dom['frame-hold-val'].textContent = String(frame.hold);
  if (dom['curve-straight']) dom['curve-straight'].classList.toggle('active', frame.curve !== 'curved');
  if (dom['curve-curved']) dom['curve-curved'].classList.toggle('active', frame.curve === 'curved');
  if (dom['ease-buttons']) {
    dom['ease-buttons'].querySelectorAll('[data-ease]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.ease === (frame.ease || 'even'));
    });
  }
  if (dom['frame-sound-select']) {
    dom['frame-sound-select'].value = FRAME_SOUNDS.includes(frame.sound) ? frame.sound : '';
  }
}

function syncTimelineUI() {
  const stage = state.project.stage;
  const frames = state.project.frames;
  if (dom['frame-counter']) {
    dom['frame-counter'].textContent = `${state.currentFrameIndex + 1} / ${frames.length}`;
  }
  if (dom['fps-slider']) dom['fps-slider'].value = String(stage.fps);
  if (dom['fps-val']) dom['fps-val'].textContent = String(stage.fps);

  if (dom['btn-loop']) {
    const on = Boolean(stage.loop);
    dom['btn-loop'].classList.toggle('active', on);
    dom['btn-loop'].classList.toggle('on', on);
    dom['btn-loop'].setAttribute('aria-pressed', on ? 'true' : 'false');
  }
  if (dom['btn-tween']) {
    const on = Boolean(stage.tween);
    dom['btn-tween'].classList.toggle('active', on);
    dom['btn-tween'].classList.toggle('on', on);
    dom['btn-tween'].setAttribute('aria-pressed', on ? 'true' : 'false');
  }
  if (dom['btn-boil']) {
    const on = Boolean(stage.boil);
    dom['btn-boil'].classList.toggle('active', on);
    dom['btn-boil'].classList.toggle('on', on);
    dom['btn-boil'].setAttribute('aria-pressed', on ? 'true' : 'false');
  }
  if (dom['btn-onion']) {
    const on = Boolean(stage.onion?.enabled);
    dom['btn-onion'].classList.toggle('active', on);
    dom['btn-onion'].classList.toggle('on', on);
    dom['btn-onion'].setAttribute('aria-pressed', on ? 'true' : 'false');
  }
  if (dom['onion-before-val']) dom['onion-before-val'].textContent = String(stage.onion?.before ?? 1);
  if (dom['onion-after-val']) dom['onion-after-val'].textContent = String(stage.onion?.after ?? 0);
  if (dom['onion-opacity']) dom['onion-opacity'].value = String(stage.onion?.opacity ?? 0.35);
  if (dom['onion-opacity-val']) dom['onion-opacity-val'].textContent = `${Math.round((stage.onion?.opacity ?? 0.35) * 100)}%`;

  if (dom['btn-move-left']) dom['btn-move-left'].disabled = state.currentFrameIndex <= 0;
  if (dom['btn-move-right']) dom['btn-move-right'].disabled = state.currentFrameIndex >= frames.length - 1;
  if (dom['btn-del-frame']) dom['btn-del-frame'].disabled = frames.length <= 1;

  // Frame strip
  const strip = dom['frame-strip'];
  if (!strip) return;
  strip.innerHTML = '';
  frames.forEach((f, i) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'frame-thumb';
    btn.classList.toggle('active', i === state.currentFrameIndex);
    btn.dataset.frameIndex = String(i);
    btn.setAttribute('aria-label', `Frame ${i + 1}`);

    const img = document.createElement('img');
    img.dataset.frameId = f.id;
    img.alt = '';
    const cached = state.thumbCache.get(f.id);
    if (cached) img.src = cached;
    btn.appendChild(img);

    const num = document.createElement('span');
    num.className = 'frame-num';
    num.textContent = String(i + 1);
    btn.appendChild(num);

    if (f.hold > 1) {
      const holdBadge = document.createElement('span');
      holdBadge.className = 'frame-hold-badge';
      holdBadge.textContent = `${f.hold}×`;
      btn.appendChild(holdBadge);
    }

    btn.addEventListener('click', () => selectFrame(i));
    strip.appendChild(btn);
  });

  const activeEl = strip.querySelector('.frame-thumb.active');
  activeEl?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

// ============================================================================
// Play Mode & Play -> Studio Transfer
// ============================================================================

async function setMode(nextMode, { persist = true } = {}) {
  if (nextMode !== 'play' && nextMode !== 'studio' && nextMode !== 'pro') return;
  const prevMode = state.mode;
  state.mode = nextMode;
  document.documentElement.dataset.mode = nextMode;
  document.body.dataset.mode = nextMode;

  const isPlay = nextMode === 'play';
  const isPro = nextMode === 'pro';
  if (dom['mode-play']) {
    dom['mode-play'].classList.toggle('active', isPlay);
    dom['mode-play'].setAttribute('aria-selected', isPlay ? 'true' : 'false');
  }
  if (dom['mode-studio']) {
    const active = nextMode === 'studio';
    dom['mode-studio'].classList.toggle('active', active);
    dom['mode-studio'].setAttribute('aria-selected', active ? 'true' : 'false');
  }
  if (dom['mode-pro']) {
    dom['mode-pro'].classList.toggle('active', isPro);
    dom['mode-pro'].setAttribute('aria-selected', isPro ? 'true' : 'false');
  }
  if (dom['play-shell']) {
    dom['play-shell'].hidden = !isPlay;
  }

  state.activeBoneId = null;
  state.hoverBoneId = null;
  state.activeBoneHit = null;
  state.hoverBoneHit = null;
  state.boneDraft = null;
  state.cachedSkeleton = null;

  if (isPro && prevMode !== 'pro') {
    state.showBones = true;
    if (dom['fine-pose-details']) dom['fine-pose-details'].open = true;
    syncBoneToggleButton();
  } else if (!isPro && state.tool === 'rig') {
    setTool('pose');
  }

  if (persist) {
    try {
      localStorage.setItem(MODE_KEY, nextMode);
    } catch {}
  }

  if (isPlay) {
    if (state.playing) stopPlayback();
    cancelPendingOverlayMove();
    state.overlayRect = null;
    closeAllMenus();
    clearTimeout(state.thumbTimer);
    state.thumbTimer = null;

    if (!state.playSandbox) {
      if (!state.playMountPromise) {
        const sandbox = new PlaySandbox({
          rootEl: dom['play-shell'],
          onSendToStudio: handleSendPlayToStudio,
          onStatus: (msg) => { if (state.mode !== 'play') toast(msg); },
          onCountChange: () => {}
        });
        state.playSandbox = sandbox;
        state.playMountPromise = sandbox.mount()
          .then(() => {
            if (state.mode !== 'play') {
              sandbox.pause();
            }
          })
          .catch((err) => {
            console.error('Play Mode mount failed:', err);
            state.playSandbox = null;
            toast('Could not start Play Mode.');
          })
          .finally(() => {
            state.playMountPromise = null;
          });
      }
      await state.playMountPromise;
    } else {
      state.playSandbox.resume();
    }
  } else {
    state.playSandbox?.pause();
    requestAnimationFrame(() => {
      if (!isStudioLike()) return;
      resizeStageViewport();
      renderCurrentFrame();
      syncAllUI();
      scheduleThumbnailCapture();
    });
  }
}

function notifyPlayOrStudio(msg) {
  if (state.mode === 'play' && typeof state.playSandbox?.showHint === 'function') {
    state.playSandbox.showHint(msg);
    return;
  }
  toast(msg);
}

function closeTransferModal() {
  state.pendingTransferActors = null;
  setModalOpen(dom['play-transfer-modal'], false);
}

function handleSendPlayToStudio(creatures) {
  const rawCreatures = Array.isArray(creatures) ? creatures : [];
  const previewActors = playCreaturesToActors(rawCreatures, []);
  if (!previewActors.length) {
    notifyPlayOrStudio('Draw a clay creature first!');
    return;
  }

  if (!state.dirty && state.project.frames.length === 1) {
    applyPlayActorsToStudio(rawCreatures, 'replace');
    return;
  }

  state.pendingTransferActors = rawCreatures;
  const count = previewActors.length;
  if (dom['transfer-title']) {
    dom['transfer-title'].textContent = count === 1
      ? 'Send 1 clay puppet to Studio?'
      : `Send ${count} clay puppets to Studio?`;
  }
  if (dom['transfer-body']) {
    dom['transfer-body'].textContent =
      'Studio already has a film in progress. Add these puppets into your current film, or start a fresh Studio film with them (you can undo with Ctrl+Z).';
  }
  setModalOpen(dom['play-transfer-modal'], true);
}

function applyPlayActorsToStudio(creatures, mode = 'replace') {
  const rawCreatures = Array.isArray(creatures) ? creatures : [];
  if (!rawCreatures.length) return;
  if (mode === 'add' && state.project.cast.length >= MAX_ACTORS) {
    notifyPlayOrStudio(`Maximum ${MAX_ACTORS} puppets reached in Studio.`);
    return;
  }

  const actors = playCreaturesToActors(
    rawCreatures,
    mode === 'replace' ? [] : state.project.cast
  );
  if (!actors.length) {
    notifyPlayOrStudio('Draw a clay creature first!');
    return;
  }

  pushUndoSnapshot();
  const prevIds = new Set(state.project.cast.map((a) => a.id));
  const merged = mergePlayActorsIntoProject(state.project, actors, {
    mode,
    currentFrameIndex: state.currentFrameIndex
  });

  if (mode === 'replace') {
    clearPendingInk();
    state.currentFrameIndex = 0;
    state.thumbCache.clear();
  }

  state.project = merged;
  const newActors = mode === 'replace'
    ? merged.cast
    : merged.cast.filter((a) => !prevIds.has(a.id));
  state.selectedActorId = newActors[0]?.id || merged.cast[0]?.id || null;

  setTool('pose');
  setMode('studio');

  engine?.invalidateOnionCache();
  engine?.setBackgroundImageUrl(state.project.stage.backgroundImage || null, () => {
    renderCurrentFrame();
  });
  engine?.syncStage(state.project);
  engine?.syncCast(state.project.cast);
  markAllFramesDirty();
  resizeStageViewport();
  renderCurrentFrame();
  syncAllUI();
  setDirty(true);
  plop();

  const sentCount = newActors.length || actors.length;
  toast(`Sent ${sentCount} clay puppet${sentCount === 1 ? '' : 's'} to Studio — press Space to add frames!`, 3400);
}

// ============================================================================
// Event Wiring
// ============================================================================

function bindPoseSlider(id, key, fmt) {
  const input = dom[id];
  if (!input) return;
  let pushed = false;
  input.addEventListener('pointerdown', () => { pushed = false; });
  input.addEventListener('input', () => {
    const actor = selectedActor();
    if (!actor) return;
    if (!pushed) {
      pushUndoSnapshot();
      pushed = true;
    }
    const val = Number(input.value);
    ensurePose(currentFrame(), actor.id)[key] = val;
    const valEl = dom[`${id}-val`];
    if (valEl) valEl.textContent = fmt(val);
    if (key === 'bend' || key === 'lean') syncBoneControls();
    renderCurrentFrame();
  });
  input.addEventListener('change', () => {
    pushed = false;
    markFrameDirty(state.currentFrameIndex);
    setDirty(true);
  });
}

function bindCameraSlider(id, key, fmt) {
  const input = dom[id];
  if (!input) return;
  let pushed = false;
  input.addEventListener('pointerdown', () => { pushed = false; });
  input.addEventListener('input', () => {
    const frame = currentFrame();
    if (!pushed) {
      pushUndoSnapshot();
      pushed = true;
    }
    const cam = createDefaultCamera(frame.camera);
    cam[key] = Number(input.value);
    frame.camera = createDefaultCamera(cam);
    const valEl = dom[`${id}-val`];
    if (valEl) valEl.textContent = fmt(frame.camera[key]);
    renderCurrentFrame();
  });
  input.addEventListener('change', () => {
    pushed = false;
    markFrameDirty(state.currentFrameIndex);
    setDirty(true);
  });
}

function wireEvents() {
  // Mode switcher
  dom['mode-play']?.addEventListener('click', () => { setMode('play'); });
  dom['mode-studio']?.addEventListener('click', () => { setMode('studio'); });
  dom['mode-pro']?.addEventListener('click', () => { setMode('pro'); });

  // Topbar menus
  dom['file-menu-btn']?.addEventListener('click', (e) => {
    e.stopPropagation();
    toggleMenu(dom['file-menu'], dom['file-menu-btn'], { align: 'left', placement: 'below' });
  });
  dom['export-menu-btn']?.addEventListener('click', (e) => {
    e.stopPropagation();
    toggleMenu(dom['export-menu'], dom['export-menu-btn'], { align: 'right', placement: 'below' });
  });
  dom['btn-onion-more']?.addEventListener('click', (e) => {
    e.stopPropagation();
    toggleMenu(dom['onion-menu'], dom['btn-onion-more'], { align: 'center', placement: 'above' });
  });

  document.addEventListener('click', (e) => {
    const target = e.target;
    if (
      !target.closest?.('#file-menu') &&
      !target.closest?.('#file-menu-btn') &&
      !target.closest?.('#export-menu') &&
      !target.closest?.('#export-menu-btn') &&
      !target.closest?.('#onion-menu') &&
      !target.closest?.('#btn-onion-more')
    ) {
      closeAllMenus();
    }
  });

  dom['menu-new']?.addEventListener('click', newProject);
  dom['menu-open']?.addEventListener('click', () => {
    closeAllMenus();
    dom['project-file-input']?.click();
  });
  dom['menu-save']?.addEventListener('click', () => {
    closeAllMenus();
    saveProjectFile();
  });
  dom['menu-library']?.addEventListener('click', openLibrary);
  dom['menu-reverse']?.addEventListener('click', reverseFilm);
  dom['menu-whats-new']?.addEventListener('click', () => {
    closeAllMenus();
    setModalOpen(dom['whats-new-modal'], true);
  });
  dom['project-file-input']?.addEventListener('change', (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file) openProjectFromFile(file);
  });

  dom['project-name']?.addEventListener('input', () => {
    state.project.name = dom['project-name'].value.slice(0, 80);
    setDirty(true);
  });

  dom['btn-undo']?.addEventListener('click', undo);
  dom['btn-redo']?.addEventListener('click', redo);
  dom['btn-sound']?.addEventListener('click', () => {
    setSound(!soundOn());
    syncSoundButton();
    if (soundOn()) plop();
  });
  dom['btn-theme']?.addEventListener('click', toggleTheme);
  dom['btn-help']?.addEventListener('click', () => {
    closeAllMenus();
    setModalOpen(dom['help-modal'], true);
  });

  dom['export-mp4']?.addEventListener('click', () => runExport('mp4'));
  dom['export-webm']?.addEventListener('click', () => runExport('webm'));
  dom['export-gif']?.addEventListener('click', () => runExport('gif'));
  dom['export-png']?.addEventListener('click', () => runExport('png'));
  dom['export-zip']?.addEventListener('click', () => runExport('zip'));

  // Left tool rail
  dom['tool-pose']?.addEventListener('click', () => setTool('pose'));
  dom['tool-rig']?.addEventListener('click', () => setTool('rig'));
  dom['tool-draw']?.addEventListener('click', () => setTool('draw'));
  dom['tool-pull']?.addEventListener('click', () => setTool('pull'));
  dom['tool-dent']?.addEventListener('click', () => setTool('dent'));
  dom['tool-stickers']?.addEventListener('click', () => setTool('stickers'));
  dom['tool-text']?.addEventListener('click', () => setTool('text'));
  dom['tool-library']?.addEventListener('click', openLibrary);
  dom['tool-behind']?.addEventListener('click', toggleBehindMode);

  // Pro bone controls
  dom['btn-show-bones']?.addEventListener('click', toggleShowBones);
  dom['btn-reset-bones']?.addEventListener('click', () => resetBones());
  dom['btn-auto-rig']?.addEventListener('click', () => autoRigSelectedActor());
  dom['btn-add-bone-mode']?.addEventListener('click', () => setTool('rig'));
  dom['btn-clear-custom-bones']?.addEventListener('click', () => clearCustomBones());

  // Floating draw action bar
  dom['btn-finish-clay']?.addEventListener('click', finishPendingClay);
  dom['btn-undo-ink']?.addEventListener('click', undoPendingInk);
  dom['btn-clear-ink']?.addEventListener('click', clearPendingInk);

  // Zoom & panels
  dom['zoom-out']?.addEventListener('click', () => stepZoom(-1));
  dom['zoom-in']?.addEventListener('click', () => stepZoom(1));
  dom['zoom-fit']?.addEventListener('click', () => {
    state.zoomMode = 'fit';
    resizeStageViewport();
    renderCurrentFrame();
  });
  dom['zoom-label']?.addEventListener('click', () => setZoomManual(1));
  dom['panels-toggle']?.addEventListener('click', togglePanels);
  dom['panels-show']?.addEventListener('click', togglePanels);

  // Right panel tabs
  dom['tab-puppet']?.addEventListener('click', () => switchPanelTab('puppet'));
  dom['tab-stage']?.addEventListener('click', () => switchPanelTab('stage'));

  // Draw options
  dom['clay-custom-color']?.addEventListener('input', (e) => {
    state.clayColor = hexFromColor(e.target.value, '#db3f28');
    if (dom['clay-color-dot']) dom['clay-color-dot'].style.background = state.clayColor;
    updateActiveSwatch(dom['clay-color-grid'], state.clayColor);
  });
  dom['stroke-width']?.addEventListener('input', (e) => {
    state.strokeWidth = clampNum(e.target.value, 0.4, 2.5, 1);
    if (dom['stroke-width-val']) dom['stroke-width-val'].textContent = `${state.strokeWidth.toFixed(1)}×`;
  });
  dom['chk-auto-eyes']?.addEventListener('change', (e) => {
    state.autoEyes = e.target.checked;
  });
  dom['chk-draw-on-selected']?.addEventListener('change', (e) => {
    state.drawOnSelected = e.target.checked;
  });

  // Behind options
  dom['behind-tool-brush']?.addEventListener('click', () => {
    state.behindTool = 'brush';
    syncBehindControls();
  });
  dom['behind-tool-eraser']?.addEventListener('click', () => {
    state.behindTool = 'eraser';
    syncBehindControls();
  });
  dom['behind-custom-color']?.addEventListener('input', (e) => {
    state.behindColor = hexFromColor(e.target.value, '#2e2b30');
    state.behindTool = 'brush';
    updateActiveSwatch(dom['behind-color-grid'], state.behindColor);
    syncBehindControls();
  });
  dom['behind-brush-size']?.addEventListener('input', (e) => {
    state.behindSize = clampNum(e.target.value, 2, 120, 16);
    if (dom['behind-brush-size-val']) dom['behind-brush-size-val'].textContent = String(Math.round(state.behindSize));
  });
  dom['btn-clear-behind']?.addEventListener('click', () => {
    const frame = currentFrame();
    if (!frame.behindStrokes.length) return;
    pushUndoSnapshot();
    frame.behindStrokes = [];
    markFrameDirty(state.currentFrameIndex);
    renderCurrentFrame();
    setDirty(true);
    toast('Cleared behind drawing on this frame');
  });

  // Sticker options
  dom['btn-add-letter']?.addEventListener('click', () => {
    const raw = (dom['sticker-letter-input']?.value || '').trim();
    if (!raw) return;
    const ch = raw.charAt(0).toUpperCase();
    const key = /^[0-9]$/.test(ch) ? `n${ch}` : (/^[A-Z]$/.test(ch) ? ch : null);
    if (!key || !STICKERS[key]) {
      toast('Enter a single letter (A–Z) or digit (0–9).');
      return;
    }
    state.selectedSticker = key;
    const sel = selectedActor();
    if (sel) {
      placeStickerOnActor(sel.id, key);
    } else {
      toast(`Selected "${ch}" — click a puppet to place it.`);
    }
  });
  dom['sticker-letter-input']?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      dom['btn-add-letter']?.click();
    }
  });
  dom['sticker-size']?.addEventListener('input', (e) => {
    state.stickerSize = clampNum(e.target.value, 0.1, 1.5, 0.45);
    if (dom['sticker-size-val']) dom['sticker-size-val'].textContent = state.stickerSize.toFixed(2);
  });
  dom['sticker-turn']?.addEventListener('input', (e) => {
    const deg = clampNum(e.target.value, -180, 180, 0);
    state.stickerTurn = (deg * Math.PI) / 180;
    if (dom['sticker-turn-val']) dom['sticker-turn-val'].textContent = `${Math.round(deg)}°`;
  });
  dom['btn-unstick-last']?.addEventListener('click', unstickLastSticker);

  // Speech bubbles / captions
  dom['btn-add-caption']?.addEventListener('click', () => {
    addCaption({ x: 0.5, y: 0.22 });
    if (dom['caption-text']) {
      dom['caption-text'].focus();
      dom['caption-text'].select?.();
    }
  });
  if (dom['caption-text']) {
    let pushedCaptionUndo = false;
    dom['caption-text'].addEventListener('focus', () => { pushedCaptionUndo = false; });
    dom['caption-text'].addEventListener('input', () => {
      const cap = getSelectedCaption();
      if (!cap) return;
      if (!pushedCaptionUndo) {
        pushUndoSnapshot();
        pushedCaptionUndo = true;
      }
      cap.text = dom['caption-text'].value.slice(0, 120);
      markFrameDirty(state.currentFrameIndex);
      renderCurrentFrame();
      setDirty(true);
    });
    dom['caption-text'].addEventListener('blur', () => { pushedCaptionUndo = false; });
  }
  dom['caption-style-buttons']?.querySelectorAll('[data-caption-style]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const cap = getSelectedCaption();
      const style = btn.dataset.captionStyle;
      if (!cap || !CAPTION_STYLES.includes(style)) return;
      pushUndoSnapshot();
      cap.style = style;
      syncCaptionControls();
      markFrameDirty(state.currentFrameIndex);
      renderCurrentFrame();
      setDirty(true);
    });
  });
  dom['caption-tail-buttons']?.querySelectorAll('[data-caption-tail]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const cap = getSelectedCaption();
      const tail = btn.dataset.captionTail;
      if (!cap || !['left', 'right', 'none'].includes(tail)) return;
      pushUndoSnapshot();
      cap.tailDir = tail;
      syncCaptionControls();
      markFrameDirty(state.currentFrameIndex);
      renderCurrentFrame();
      setDirty(true);
    });
  });
  if (dom['caption-size']) {
    let pushedSizeUndo = false;
    dom['caption-size'].addEventListener('pointerdown', () => { pushedSizeUndo = false; });
    dom['caption-size'].addEventListener('input', () => {
      const cap = getSelectedCaption();
      if (!cap) return;
      if (!pushedSizeUndo) {
        pushUndoSnapshot();
        pushedSizeUndo = true;
      }
      cap.fontSize = Math.round(clampNum(dom['caption-size'].value, 12, 48, 20));
      if (dom['caption-size-val']) dom['caption-size-val'].textContent = `${cap.fontSize}px`;
      renderCurrentFrame();
    });
    dom['caption-size'].addEventListener('change', () => {
      pushedSizeUndo = false;
      markFrameDirty(state.currentFrameIndex);
      setDirty(true);
    });
  }
  dom['btn-del-caption']?.addEventListener('click', deleteSelectedCaption);

  // Actor properties & pose controls
  dom['actor-name-input']?.addEventListener('input', () => {
    const actor = selectedActor();
    if (!actor) return;
    actor.name = dom['actor-name-input'].value.slice(0, 48) || 'Clay Puppet';
    syncActorListUI();
    setDirty(true);
  });
  dom['chk-actor-visible']?.addEventListener('change', (e) => {
    const actor = selectedActor();
    if (!actor) return;
    pushUndoSnapshot();
    ensurePose(currentFrame(), actor.id).visible = e.target.checked;
    markFrameDirty(state.currentFrameIndex);
    renderCurrentFrame();
    setDirty(true);
  });
  dom['btn-flip-actor']?.addEventListener('click', () => toggleFlip());
  dom['btn-recolor-all']?.addEventListener('click', () => {
    recolorActor(state.selectedActorId, dom['recolor-input']?.value);
  });
  dom['pose-parent']?.addEventListener('change', (e) => {
    setParent(state.selectedActorId, e.target.value);
  });

  bindPoseSlider('pose-z', 'z', (v) => v.toFixed(2));
  bindPoseSlider('pose-scale', 'scale', (v) => `${v.toFixed(2)}×`);
  bindPoseSlider('pose-squash', 'squash', (v) => v.toFixed(2));
  bindPoseSlider('pose-bend', 'bend', (v) => v.toFixed(2));
  bindPoseSlider('pose-lean', 'lean', (v) => `${Math.round((v * 180) / Math.PI)}°`);
  bindPoseSlider('pose-turn', 'turn', (v) => `${Math.round((v * 180) / Math.PI)}°`);
  bindPoseSlider('pose-twist', 'twist', (v) => v.toFixed(2));
  bindPoseSlider('pose-sway', 'sway', (v) => v.toFixed(2));
  bindPoseSlider('pose-step', 'step', (v) => v.toFixed(2));
  bindPoseSlider('pose-lift', 'lift', (v) => v.toFixed(2));
  bindPoseSlider('pose-shut', 'shut', (v) => `${Math.round(v * 100)}%`);

  dom['btn-reset-pose']?.addEventListener('click', resetPose);
  dom['btn-undo-sculpt']?.addEventListener('click', undoLastSculptOp);
  dom['btn-dup-actor']?.addEventListener('click', duplicateSelectedActor);
  dom['btn-del-actor']?.addEventListener('click', deleteSelectedActor);

  // Gaze pad
  if (dom['gaze-pad']) {
    let gazing = false;
    const setGazeFromEvent = (e) => {
      const actor = selectedActor();
      if (!actor) return;
      const rect = dom['gaze-pad'].getBoundingClientRect();
      const nx = clampNum(((e.clientX - rect.left) / rect.width - 0.5) / 0.42, -1, 1, 0);
      const ny = clampNum((0.5 - (e.clientY - rect.top) / rect.height) / 0.42, -1, 1, 0);
      ensurePose(currentFrame(), actor.id).look = [round3(nx), round3(ny)];
      renderCurrentFrame();
      syncPoseControls();
    };
    dom['gaze-pad'].addEventListener('pointerdown', (e) => {
      gazing = true;
      pushUndoSnapshot();
      dom['gaze-pad'].setPointerCapture?.(e.pointerId);
      setGazeFromEvent(e);
    });
    dom['gaze-pad'].addEventListener('pointermove', (e) => {
      if (gazing) setGazeFromEvent(e);
    });
    dom['gaze-pad'].addEventListener('pointerup', () => {
      if (!gazing) return;
      gazing = false;
      markFrameDirty(state.currentFrameIndex);
      setDirty(true);
    });
  }

  // Stage controls
  dom['set-cards']?.querySelectorAll('[data-set]').forEach((btn) => {
    btn.addEventListener('click', () => setSet(btn.dataset.set));
  });
  dom['btn-apply-words']?.addEventListener('click', () => {
    const text = (dom['words-input']?.value || 'HELLO').trim().slice(0, 32) || 'HELLO';
    const frame = currentFrame();
    pushUndoSnapshot();
    state.project.stage.wordsText = text;
    frame.setId = 'words';
    if (state.project.frames.length === 1 && state.currentFrameIndex === 0) {
      state.project.stage.setId = 'words';
    }
    engine.syncStage(state.project);
    markAllFramesDirty();
    renderCurrentFrame();
    syncStageControls();
    setDirty(true);
  });
  dom['words-input']?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      dom['btn-apply-words']?.click();
    }
  });
  dom['light-buttons']?.querySelectorAll('[data-light]').forEach((btn) => {
    btn.addEventListener('click', () => setLight(btn.dataset.light));
  });
  dom['btn-set-all-frames']?.addEventListener('click', () => {
    const resolved = resolveFrameSet(state.project, state.currentFrameIndex);
    pushUndoSnapshot();
    state.project.stage.setId = resolved.setId;
    state.project.stage.lightPreset = resolved.lightPreset;
    for (const f of state.project.frames) {
      f.setId = null;
      f.lightPreset = null;
    }
    engine.syncStage(state.project);
    markAllFramesDirty();
    renderCurrentFrame();
    syncStageControls();
    setDirty(true);
    toast('Applied set & lighting to all frames');
  });
  bindCameraSlider('cam-zoom', 'zoom', (v) => `${v.toFixed(2)}×`);
  bindCameraSlider('cam-pan-x', 'panX', (v) => v.toFixed(2));
  bindCameraSlider('cam-pan-y', 'panY', (v) => v.toFixed(2));
  dom['btn-cam-reset']?.addEventListener('click', () => {
    setCamera({ zoom: 1, panX: 0, panY: 0 });
  });
  dom['backdrop-custom-color']?.addEventListener('input', (e) => {
    setBackdropColor(e.target.value);
  });
  dom['btn-upload-bg']?.addEventListener('click', () => dom['bg-image-input']?.click());
  dom['bg-image-input']?.addEventListener('change', (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      toast('Please choose an image file (PNG, JPG, WebP, or GIF).');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result || '');
      if (dataUrl.length > MAX_BACKGROUND_DATA_LENGTH) {
        toast('That image is too large. Try a smaller picture (under 6 MB).');
        return;
      }
      pushUndoSnapshot();
      state.project.stage.backgroundImage = dataUrl;
      engine.setBackgroundImageUrl(dataUrl, () => {
        markAllFramesDirty();
        renderCurrentFrame();
      });
      syncStageControls();
      setDirty(true);
      toast('Background image added');
    };
    reader.readAsDataURL(file);
  });
  dom['btn-clear-bg']?.addEventListener('click', () => {
    if (!state.project.stage.backgroundImage) return;
    pushUndoSnapshot();
    state.project.stage.backgroundImage = null;
    engine.setBackgroundImageUrl(null, () => {
      markAllFramesDirty();
      renderCurrentFrame();
    });
    syncStageControls();
    setDirty(true);
  });
  dom['aspect-buttons']?.querySelectorAll('[data-aspect]').forEach((btn) => {
    btn.addEventListener('click', () => setAspect(btn.dataset.aspect));
  });

  // Frame hold / curve / ease
  dom['frame-hold-dec']?.addEventListener('click', () => {
    const frame = currentFrame();
    if (frame.hold <= 1) return;
    pushUndoSnapshot();
    frame.hold -= 1;
    syncFrameMotionControls();
    syncTimelineUI();
    setDirty(true);
  });
  dom['frame-hold-inc']?.addEventListener('click', () => {
    const frame = currentFrame();
    if (frame.hold >= 12) return;
    pushUndoSnapshot();
    frame.hold += 1;
    syncFrameMotionControls();
    syncTimelineUI();
    setDirty(true);
  });
  dom['curve-straight']?.addEventListener('click', () => {
    pushUndoSnapshot();
    currentFrame().curve = 'straight';
    syncFrameMotionControls();
    setDirty(true);
  });
  dom['curve-curved']?.addEventListener('click', () => {
    pushUndoSnapshot();
    currentFrame().curve = 'curved';
    syncFrameMotionControls();
    setDirty(true);
  });
  dom['ease-buttons']?.querySelectorAll('[data-ease]').forEach((btn) => {
    btn.addEventListener('click', () => {
      pushUndoSnapshot();
      currentFrame().ease = btn.dataset.ease;
      syncFrameMotionControls();
      setDirty(true);
    });
  });
  dom['frame-sound-select']?.addEventListener('change', (e) => {
    const val = FRAME_SOUNDS.includes(e.target.value) ? e.target.value : '';
    pushUndoSnapshot();
    currentFrame().sound = val;
    setDirty(true);
  });
  dom['btn-test-sound']?.addEventListener('click', () => {
    playFrameSound(currentFrame().sound || 'plop');
  });

  // Playback & timeline controls
  dom['pb-first']?.addEventListener('click', () => selectFrame(0));
  dom['pb-prev']?.addEventListener('click', () => selectFrame(state.currentFrameIndex - 1));
  dom['pb-play']?.addEventListener('click', togglePlay);
  dom['pb-next']?.addEventListener('click', () => selectFrame(state.currentFrameIndex + 1));
  dom['pb-last']?.addEventListener('click', () => selectFrame(state.project.frames.length - 1));

  dom['fps-slider']?.addEventListener('input', (e) => {
    state.project.stage.fps = Math.round(clampNum(e.target.value, 1, 24, 12));
    if (dom['fps-val']) dom['fps-val'].textContent = String(state.project.stage.fps);
    setDirty(true);
  });
  dom['btn-loop']?.addEventListener('click', () => {
    state.project.stage.loop = !state.project.stage.loop;
    syncTimelineUI();
    setDirty(true);
  });
  dom['btn-tween']?.addEventListener('click', () => {
    state.project.stage.tween = !state.project.stage.tween;
    syncTimelineUI();
    setDirty(true);
  });
  dom['btn-boil']?.addEventListener('click', () => {
    state.project.stage.boil = !state.project.stage.boil;
    engine.invalidateOnionCache();
    renderCurrentFrame();
    syncTimelineUI();
    setDirty(true);
  });
  dom['btn-onion']?.addEventListener('click', () => {
    state.project.stage.onion.enabled = !state.project.stage.onion.enabled;
    renderCurrentFrame();
    syncTimelineUI();
    setDirty(true);
  });
  dom['onion-before-dec']?.addEventListener('click', () => {
    state.project.stage.onion.before = Math.max(0, state.project.stage.onion.before - 1);
    renderCurrentFrame();
    syncTimelineUI();
    setDirty(true);
  });
  dom['onion-before-inc']?.addEventListener('click', () => {
    state.project.stage.onion.before = Math.min(3, state.project.stage.onion.before + 1);
    renderCurrentFrame();
    syncTimelineUI();
    setDirty(true);
  });
  dom['onion-after-dec']?.addEventListener('click', () => {
    state.project.stage.onion.after = Math.max(0, state.project.stage.onion.after - 1);
    renderCurrentFrame();
    syncTimelineUI();
    setDirty(true);
  });
  dom['onion-after-inc']?.addEventListener('click', () => {
    state.project.stage.onion.after = Math.min(2, state.project.stage.onion.after + 1);
    renderCurrentFrame();
    syncTimelineUI();
    setDirty(true);
  });
  dom['onion-opacity']?.addEventListener('input', (e) => {
    state.project.stage.onion.opacity = clampNum(Number(e.target.value), 0.1, 0.85, 0.35);
    renderCurrentFrame();
    syncTimelineUI();
    setDirty(true);
  });

  dom['btn-dup-frame']?.addEventListener('click', duplicateFrame);
  dom['btn-add-frame']?.addEventListener('click', addFrame);
  dom['btn-move-left']?.addEventListener('click', () => moveFrame(-1));
  dom['btn-move-right']?.addEventListener('click', () => moveFrame(1));
  dom['btn-del-frame']?.addEventListener('click', deleteFrame);

  // Overlay pointer events
  const ov = dom['stage-overlay'];
  if (ov) {
    ov.addEventListener('pointerdown', onOverlayPointerDown);
    ov.addEventListener('pointermove', onOverlayPointerMove);
    ov.addEventListener('pointerup', onOverlayPointerUp);
    ov.addEventListener('pointercancel', onOverlayPointerUp);
    ov.addEventListener('pointerleave', onOverlayPointerLeave);
    ov.addEventListener('dblclick', onOverlayDoubleClick);
  }

  // Modals
  dom['lib-tab-creatures']?.addEventListener('click', () => setLibraryTab('creatures'));
  dom['lib-tab-props']?.addEventListener('click', () => setLibraryTab('props'));
  dom['library-close']?.addEventListener('click', closeLibrary);
  dom['library-modal']?.addEventListener('click', (e) => {
    if (e.target === dom['library-modal']) closeLibrary();
  });

  dom['transfer-add']?.addEventListener('click', () => {
    const actors = state.pendingTransferActors;
    closeTransferModal();
    if (actors?.length) applyPlayActorsToStudio(actors, 'add');
  });
  dom['transfer-replace']?.addEventListener('click', () => {
    const actors = state.pendingTransferActors;
    closeTransferModal();
    if (actors?.length) applyPlayActorsToStudio(actors, 'replace');
  });
  dom['transfer-cancel']?.addEventListener('click', closeTransferModal);
  dom['play-transfer-modal']?.addEventListener('click', (e) => {
    if (e.target === dom['play-transfer-modal']) closeTransferModal();
  });

  dom['confirm-save-first']?.addEventListener('click', () => resolveConfirmModal('save'));
  dom['confirm-cancel']?.addEventListener('click', () => resolveConfirmModal('cancel'));
  dom['confirm-ok']?.addEventListener('click', () => resolveConfirmModal('ok'));
  dom['confirm-modal']?.addEventListener('click', (e) => {
    if (e.target === dom['confirm-modal']) resolveConfirmModal('cancel');
  });

  dom['export-close']?.addEventListener('click', () => {
    if (!state.exporting) setModalOpen(dom['export-modal'], false);
  });
  dom['help-close']?.addEventListener('click', () => setModalOpen(dom['help-modal'], false));
  dom['help-modal']?.addEventListener('click', (e) => {
    if (e.target === dom['help-modal']) setModalOpen(dom['help-modal'], false);
  });
  dom['whats-new-close']?.addEventListener('click', () => setModalOpen(dom['whats-new-modal'], false));
  dom['whats-new-modal']?.addEventListener('click', (e) => {
    if (e.target === dom['whats-new-modal']) setModalOpen(dom['whats-new-modal'], false);
  });

  dom['recovery-download']?.addEventListener('click', () => {
    const raw = state.unreadableBackup !== null
      ? JSON.stringify(state.unreadableBackup, null, 2)
      : '';
    if (raw) {
      downloadBlob(new Blob([raw], { type: 'application/json' }), 'claymotion-unreadable-backup.json');
    }
    setModalOpen(dom['recovery-modal'], false);
  });
  dom['recovery-discard']?.addEventListener('click', () => {
    state.unreadableBackup = null;
    setModalOpen(dom['recovery-modal'], false);
  });

  // Keyboard shortcuts
  window.addEventListener('keydown', onKeyDown);

  // Resize observer & visualViewport sync (keeps iPad Safari bars/keyboard from shifting menus off-screen)
  const syncViewportAndMenus = ({ resetScroll = false } = {}) => {
    state.overlayRect = null;
    if (resetScroll && (window.scrollX !== 0 || window.scrollY !== 0)) {
      window.scrollTo(0, 0);
    }
    if (activeMenu && !activeMenu.menuEl.hidden) {
      positionMenu(activeMenu.menuEl, activeMenu.btnEl, activeMenu.opts);
    }
    if (!isStudioLike()) return;
    resizeStageViewport();
    renderCurrentFrame();
  };
  window.addEventListener('resize', () => syncViewportAndMenus({ resetScroll: true }));
  window.addEventListener('orientationchange', () => {
    state.overlayRect = null;
    setTimeout(() => syncViewportAndMenus({ resetScroll: true }), 120);
  });
  if (window.visualViewport) {
    window.visualViewport.addEventListener('resize', () => syncViewportAndMenus({ resetScroll: true }));
    window.visualViewport.addEventListener('scroll', () => syncViewportAndMenus({ resetScroll: false }));
  }
  document.addEventListener('focusout', (e) => {
    const t = e.target;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT')) {
      setTimeout(() => {
        if (window.scrollX !== 0 || window.scrollY !== 0) window.scrollTo(0, 0);
        if (activeMenu && !activeMenu.menuEl.hidden) {
          positionMenu(activeMenu.menuEl, activeMenu.btnEl, activeMenu.opts);
        }
      }, 150);
    }
  });
  if (typeof ResizeObserver === 'function' && dom['canvas-shell']) {
    const ro = new ResizeObserver(() => {
      state.overlayRect = null;
      if (!isStudioLike()) return;
      resizeStageViewport();
      renderCurrentFrame();
    });
    ro.observe(dom['canvas-shell']);
  }

  // Unsaved warning
  window.addEventListener('beforeunload', (e) => {
    if (state.dirty && !state.autosavePaused) {
      e.preventDefault();
      e.returnValue = '';
    }
  });
}

function isTypingTarget(target) {
  if (!target) return false;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
}

function onKeyDown(e) {
  if (state.mode === 'play') {
    if (e.key === 'Escape') {
      closeAllMenus();
      if (isModalOpen(dom['play-transfer-modal'])) closeTransferModal();
      else if (isModalOpen(dom['help-modal'])) setModalOpen(dom['help-modal'], false);
      else if (isModalOpen(dom['whats-new-modal'])) setModalOpen(dom['whats-new-modal'], false);
      else if (isModalOpen(dom['library-modal'])) closeLibrary();
      else if (isModalOpen(dom['confirm-modal'])) resolveConfirmModal('cancel');
      else if (isModalOpen(dom['export-modal']) && !state.exporting) setModalOpen(dom['export-modal'], false);
      else state.playSandbox?.handleKeyDown(e);
      return;
    }

    if (
      isModalOpen(dom['play-transfer-modal']) ||
      isModalOpen(dom['help-modal']) ||
      isModalOpen(dom['whats-new-modal']) ||
      isModalOpen(dom['library-modal']) ||
      isModalOpen(dom['confirm-modal']) ||
      isModalOpen(dom['export-modal']) ||
      isModalOpen(dom['recovery-modal'])
    ) {
      return;
    }

    if (!e.ctrlKey && !e.metaKey && !isTypingTarget(e.target) && (e.key === '?' || (e.shiftKey && e.key === '/'))) {
      e.preventDefault();
      setModalOpen(dom['help-modal'], true);
      return;
    }

    state.playSandbox?.handleKeyDown(e);
    return;
  }

  if (e.key === 'Escape') {
    closeAllMenus();
    if (isModalOpen(dom['play-transfer-modal'])) closeTransferModal();
    else if (isModalOpen(dom['library-modal'])) closeLibrary();
    else if (isModalOpen(dom['help-modal'])) setModalOpen(dom['help-modal'], false);
    else if (isModalOpen(dom['whats-new-modal'])) setModalOpen(dom['whats-new-modal'], false);
    else if (isModalOpen(dom['confirm-modal'])) resolveConfirmModal('cancel');
    else if (isModalOpen(dom['export-modal']) && !state.exporting) setModalOpen(dom['export-modal'], false);
    return;
  }

  if (e.ctrlKey || e.metaKey) {
    const k = e.key.toLowerCase();
    if (k === 'z') {
      if (isTypingTarget(e.target)) return;
      e.preventDefault();
      if (e.shiftKey) redo();
      else undo();
      return;
    }
    if (k === 'y') {
      if (isTypingTarget(e.target)) return;
      e.preventDefault();
      redo();
      return;
    }
    if (k === 's') {
      e.preventDefault();
      saveProjectFile();
      return;
    }
    if (k === 'o') {
      e.preventDefault();
      dom['project-file-input']?.click();
      return;
    }
    return;
  }

  if (isTypingTarget(e.target)) return;
  if (
    isModalOpen(dom['play-transfer-modal']) ||
    isModalOpen(dom['library-modal']) ||
    isModalOpen(dom['confirm-modal']) ||
    isModalOpen(dom['export-modal']) ||
    isModalOpen(dom['whats-new-modal'])
  ) {
    return;
  }

  if (e.key === 'Tab') {
    e.preventDefault();
    togglePanels();
    return;
  }

  if (e.key === '?' || (e.shiftKey && e.key === '/')) {
    e.preventDefault();
    setModalOpen(dom['help-modal'], true);
    return;
  }

  if (e.code === 'Space') {
    e.preventDefault();
    addFrame();
    return;
  }

  if (e.key === 'Enter') {
    e.preventDefault();
    if (state.pendingStrokes.length > 0) finishPendingClay();
    else togglePlay();
    return;
  }

  const lower = e.key.toLowerCase();
  if (lower === 'p') {
    e.preventDefault();
    togglePlay();
  } else if (lower === 'v') {
    setTool('pose');
  } else if (lower === 'r' && state.mode === 'pro') {
    setTool('rig');
  } else if (lower === 'g' && state.mode === 'pro') {
    toggleShowBones();
  } else if (lower === 'b') {
    setTool('draw');
  } else if (lower === 'l') {
    setTool('pull');
  } else if (lower === 'd') {
    setTool('dent');
  } else if (lower === 's') {
    setTool('stickers');
  } else if (lower === 't') {
    setTool('text');
  } else if (lower === 'h') {
    toggleBehindMode();
  } else if (e.key === 'ArrowLeft') {
    e.preventDefault();
    selectFrame(state.currentFrameIndex - 1);
  } else if (e.key === 'ArrowRight') {
    e.preventDefault();
    selectFrame(state.currentFrameIndex + 1);
  } else if (e.key === 'Home') {
    e.preventDefault();
    selectFrame(0);
  } else if (e.key === 'End') {
    e.preventDefault();
    selectFrame(state.project.frames.length - 1);
  }
}

// ============================================================================
// Startup
// ============================================================================

async function loadInitialProject() {
  let record;
  try {
    record = await readStoredProject();
    if (!record) return { project: createStarterProject(), restored: false };

    let rawProject = null;
    if (typeof record === 'string') {
      rawProject = JSON.parse(record);
    } else if (typeof record?.projectJson === 'string') {
      rawProject = JSON.parse(record.projectJson);
    } else if (record && typeof record === 'object' && Array.isArray(record.cast)) {
      rawProject = record;
    } else {
      throw new Error('Stored draft format was unrecognized.');
    }

    return { project: normalizeProject(rawProject), restored: true };
  } catch (err) {
    console.warn('Could not load stored draft:', err);
    try {
      if (record !== undefined) {
        state.unreadableBackup = record;
        await writeUnreadableBackup(record);
        setModalOpen(dom['recovery-modal'], true);
      }
    } catch {}
    return { project: createStarterProject(), restored: false };
  }
}

function registerServiceWorker() {
  if (
    import.meta.env?.PROD &&
    (location.protocol === 'http:' || location.protocol === 'https:') &&
    'serviceWorker' in navigator
  ) {
    navigator.serviceWorker.register('./sw.js').catch((err) => {
      console.warn('Service worker registration skipped:', err);
    });
  }
}

function exposeDebugHandle() {
  window.app = {
    get project() { return state.project; },
    get frameIndex() { return state.currentFrameIndex; },
    get selectedActorId() { return state.selectedActorId; },
    get tool() { return state.tool; },
    get playing() { return state.playing; },
    get dirty() { return state.dirty; },
    get theme() { return document.documentElement.getAttribute('data-theme') || 'dark'; },
    get engine() { return engine; },
    get overlay() { return overlay; },
    get playSandbox() { return state.playSandbox; },
    getMode: () => state.mode,
    setMode,
    sendPlayToStudio: handleSendPlayToStudio,
    setTool,
    toggleBehindMode,
    selectActor,
    selectFrame,
    addFrame,
    duplicateFrame,
    moveFrame,
    deleteFrame,
    togglePlay,
    startPlayback,
    stopPlayback,
    setSet,
    setLight,
    setBackdropColor,
    setAspect,
    setTheme,
    openLibrary,
    closeLibrary,
    insertSketch,
    insertProp,
    addCaption,
    setCamera,
    toggleFlip,
    setParent,
    recolorActor,
    reverseFilm,
    finishPendingClay,
    resetPose,
    resetBones,
    setJoint,
    addBone,
    removeBone,
    autoRigActor: autoRigSelectedActor,
    getSkeleton,
    undo,
    redo,
    newProject: () => loadProject(createEmptyProject(), { resetHistory: true, markDirty: false }),
    exportPNG: () => runExport('png'),
    exportGIF: () => runExport('gif'),
    render: () => renderCurrentFrame()
  };
}

async function init() {
  cacheDom();

  // Initialize theme button tooltip/state from boot script
  const bootLight = document.documentElement.getAttribute('data-theme') === 'light';
  applyTheme(bootLight ? 'light' : 'dark');

  // Create WebGL stage & overlay
  engine = new ClayStageEngine({
    webglCanvas: dom['stage-webgl'],
    onionCanvas: dom['stage-onion']
  });
  overlay = new StageOverlay(dom['stage-overlay']);

  buildStaticPickers();
  wireEvents();
  updatePlayButtonUI();

  // Load saved draft or starter project
  const initial = await loadInitialProject();
  loadProject(initial.project, { resetHistory: true, markDirty: false });
  updateSaveIndicator('saved', 'Saved');

  // Decide initial mode: ?mode= -> localStorage -> restored draft (studio) / fresh session (play)
  let initialMode = initial.restored ? 'studio' : 'play';
  try {
    const urlMode = new URLSearchParams(location.search).get('mode');
    if (urlMode === 'play' || urlMode === 'studio' || urlMode === 'pro') {
      initialMode = urlMode;
    } else {
      const savedMode = localStorage.getItem(MODE_KEY);
      if (savedMode === 'play' || savedMode === 'studio' || savedMode === 'pro') {
        initialMode = savedMode;
      }
    }
  } catch {}
  await setMode(initialMode, { persist: false });

  // Multi-tab autosave guard
  state.tabGuard = createTabGuard(() => {
    state.autosavePaused = true;
    clearTimeout(state.autosaveTimer);
    updateSaveIndicator('paused', 'Paused (other tab)');
    toast('Another ClayMotion tab opened — autosave paused here.');
  });

  registerServiceWorker();
  exposeDebugHandle();
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', () => { init(); });
} else {
  init();
}
