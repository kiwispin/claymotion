import * as THREE from 'three';
import * as claykit from './clay/claykit.js';
import * as claytext from './clay/claytext.js';
import * as claydoodle from './clay/claydoodle.js';
import { alive, ACTS } from './clay/clayalive.js';
import { clayLens } from './clay/claypost.js';
import { buildSet, createBehindPlane, applyCameraPose } from './sets.js';
import {
  DEFAULT_POSE,
  interpolatePose,
  interpolateCamera,
  resolveFrameSet,
  resolveActorWorldOffset,
  recipeSignature,
  resolveClayColor
} from './models.js';

const kit = { ...claykit, ...claytext, ...claydoodle, alive, ACTS };

const ONION_BEFORE_COLOR = '#2563eb';
const ONION_AFTER_COLOR = '#10b981';
const MAX_ONION_CACHE = 48;
const MAX_SET_CACHE = 4;
const SHADOW_DRAG_INTERVAL_MS = 64;

const _captionLayoutCache = new WeakMap();

function resolveStageDpr() {
  if (typeof window === 'undefined') return 1;
  const raw = window.devicePixelRatio || 1;
  const isCoarse =
    Boolean(window.matchMedia?.('(pointer: coarse)')?.matches) ||
    (typeof navigator !== 'undefined' && navigator.maxTouchPoints > 1);
  return Math.min(raw, isCoarse ? 1.5 : 2);
}

function nowMs() {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

function wrapCaptionLines(ctx, text, maxWidth) {
  const raw = String(text ?? '').replace(/\r/g, '');
  if (!raw.trim()) return [''];
  const paragraphs = raw.split('\n');
  const lines = [];
  for (const para of paragraphs) {
    const words = para.trim().split(/\s+/).filter(Boolean);
    if (!words.length) {
      lines.push('');
      continue;
    }
    let current = '';
    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      if (ctx.measureText(candidate).width <= maxWidth) {
        current = candidate;
      } else if (!current) {
        // Hard-break overly long single word
        let chunk = '';
        for (const ch of word) {
          const next = chunk + ch;
          if (chunk && ctx.measureText(next).width > maxWidth) {
            lines.push(chunk);
            chunk = ch;
          } else {
            chunk = next;
          }
        }
        current = chunk;
      } else {
        lines.push(current);
        current = word;
      }
    }
    if (current) lines.push(current);
  }
  return lines.length ? lines : [''];
}

function traceRoundedRect(ctx, x, y, w, h, r) {
  const rad = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

export function computeCaptionLayout(ctx, cap, width, height) {
  const isObj = cap && typeof cap === 'object';
  const style = cap?.style === 'shout' || cap?.style === 'caption' ? cap.style : 'speech';
  const tailDir = cap?.tailDir === 'right' ? 'right' : cap?.tailDir === 'none' ? 'none' : 'left';
  const rawText = String(cap?.text ?? '');
  const rawFontSize = Number(cap?.fontSize) || 20;
  const rawX = Number(cap?.x) || 0.5;
  const rawY = Number(cap?.y) || 0.22;
  const cacheSig = isObj && ctx
    ? `${width}|${height}|${style}|${tailDir}|${rawFontSize}|${rawX}|${rawY}|${rawText}`
    : null;
  if (cacheSig) {
    const cached = _captionLayoutCache.get(cap);
    if (cached && cached.sig === cacheSig) return cached.layout;
  }

  const s = Math.max(0.12, width / 960);
  const fontSize = Math.max(4, Math.round(rawFontSize * s));
  const lineHeight = fontSize * 1.24;
  const font = `${style === 'shout' ? 800 : 700} ${fontSize}px Inter, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;

  if (ctx) {
    ctx.save();
    ctx.font = font;
  }
  const maxTextW = style === 'caption'
    ? Math.max(40, width * 0.72)
    : Math.max(36, Math.min(width * 0.48, 360 * s));

  const lines = ctx
    ? wrapCaptionLines(ctx, rawText, maxTextW)
    : rawText.split('\n');

  let textW = 0;
  for (const line of lines) {
    const mw = ctx ? ctx.measureText(line).width : line.length * fontSize * 0.56;
    if (mw > textW) textW = mw;
  }
  if (ctx) ctx.restore();

  const padX = (style === 'shout' ? 22 : style === 'caption' ? 18 : 16) * s;
  const padY = (style === 'shout' ? 16 : style === 'caption' ? 9 : 11) * s;
  const boxW = Math.max(42 * s, textW + padX * 2);
  const boxH = Math.max(28 * s, lines.length * lineHeight + padY * 2);

  const cx = Math.max(0.05, Math.min(0.95, rawX)) * width;
  const cy = Math.max(0.05, Math.min(0.95, rawY)) * height;
  const x = cx - boxW / 2;
  const y = cy - boxH / 2;
  const tailH = style === 'speech' && tailDir !== 'none' ? 14 * s : 0;

  const layout = {
    id: cap?.id ?? null,
    style,
    tailDir,
    cx,
    cy,
    x,
    y,
    w: boxW,
    h: boxH,
    tailH,
    font,
    fontSize,
    lineHeight,
    lines,
    scale: s
  };
  if (cacheSig) {
    _captionLayoutCache.set(cap, { sig: cacheSig, layout });
  }
  return layout;
}

function traceSpeechBubble(ctx, lay) {
  const { x, y, w, h, tailH, tailDir, scale: s } = lay;
  const r = Math.min(16 * s, w / 2, h / 2);

  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);

  if (tailH > 0 && tailDir === 'right') {
    const baseR = x + w - Math.max(r + 4 * s, w * 0.22);
    const baseL = Math.max(x + r + 2 * s, baseR - 14 * s);
    const tipX = Math.min(x + w - 4 * s, baseR + 10 * s);
    ctx.lineTo(baseR, y + h);
    ctx.quadraticCurveTo(baseR + 2 * s, y + h + tailH * 0.55, tipX, y + h + tailH);
    ctx.quadraticCurveTo(baseL + 4 * s, y + h + tailH * 0.45, baseL, y + h);
  } else if (tailH > 0 && tailDir === 'left') {
    const baseL = x + Math.max(r + 4 * s, w * 0.22);
    const baseR = Math.min(x + w - r - 2 * s, baseL + 14 * s);
    const tipX = Math.max(x + 4 * s, baseL - 10 * s);
    ctx.lineTo(baseR, y + h);
    ctx.quadraticCurveTo(baseR - 4 * s, y + h + tailH * 0.45, tipX, y + h + tailH);
    ctx.quadraticCurveTo(baseL - 2 * s, y + h + tailH * 0.55, baseL, y + h);
  }

  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function traceShoutBurst(ctx, lay) {
  const { cx, cy, w, h, scale: s } = lay;
  const rx = w * 0.56 + 6 * s;
  const ry = h * 0.62 + 6 * s;
  const spikes = 14;
  ctx.beginPath();
  for (let i = 0; i < spikes * 2; i++) {
    const ang = (i / (spikes * 2)) * Math.PI * 2 - Math.PI / 2;
    const isOuter = i % 2 === 0;
    const wobble = isOuter ? (1.14 + ((i * 7) % 3) * 0.04) : 0.84;
    const px = cx + Math.cos(ang) * rx * wobble;
    const py = cy + Math.sin(ang) * ry * wobble;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
}

export function drawCaptionsOnCanvas(ctx, captions, width, height, { selectedId = null, showSelection = false, interactive = false } = {}) {
  if (!ctx || !Array.isArray(captions) || !captions.length) return;
  for (const cap of captions) {
    if (!cap) continue;
    const text = String(cap.text ?? '');
    if (!text.trim() && !(showSelection && selectedId === cap.id)) continue;
    const lay = computeCaptionLayout(ctx, cap, width, height);
    const s = lay.scale;
    const fill = cap.color || '#ffffff';
    const textColor = cap.textColor || '#1d2125';
    const strokeW = Math.max(1, 2.2 * s);

    ctx.save();
    if (!interactive) {
      ctx.shadowColor = 'rgba(15, 18, 25, 0.24)';
      ctx.shadowBlur = Math.max(1, 10 * s);
      ctx.shadowOffsetY = Math.max(0.5, 3 * s);
    }

    if (lay.style === 'shout') {
      traceShoutBurst(ctx, lay);
      ctx.fillStyle = fill;
      ctx.fill();
      ctx.shadowColor = 'transparent';
      ctx.lineWidth = strokeW * 1.15;
      ctx.strokeStyle = '#1d2125';
      ctx.lineJoin = 'round';
      ctx.stroke();
    } else if (lay.style === 'caption') {
      traceRoundedRect(ctx, lay.x, lay.y, lay.w, lay.h, 10 * s);
      ctx.fillStyle = fill;
      ctx.fill();
      ctx.shadowColor = 'transparent';
      ctx.lineWidth = strokeW * 0.9;
      ctx.strokeStyle = 'rgba(29, 33, 37, 0.85)';
      ctx.stroke();
    } else {
      traceSpeechBubble(ctx, lay);
      ctx.fillStyle = fill;
      ctx.fill();
      ctx.shadowColor = 'transparent';
      ctx.lineWidth = strokeW;
      ctx.strokeStyle = '#1d2125';
      ctx.lineJoin = 'round';
      ctx.stroke();
    }

    // Text
    ctx.font = lay.font;
    ctx.fillStyle = textColor;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const totalTextH = lay.lines.length * lay.lineHeight;
    const startY = lay.cy - totalTextH / 2 + lay.lineHeight / 2;
    for (let i = 0; i < lay.lines.length; i++) {
      ctx.fillText(lay.lines[i], lay.cx, startY + i * lay.lineHeight);
    }

    if (showSelection && selectedId && cap.id === selectedId) {
      const pad = Math.max(4, 6 * s);
      const sx = lay.x - pad;
      const sy = lay.y - pad;
      const sw = lay.w + pad * 2;
      const sh = lay.h + lay.tailH + pad * 2;
      traceRoundedRect(ctx, sx, sy, sw, sh, 8 * s);
      ctx.strokeStyle = '#2563eb';
      ctx.lineWidth = Math.max(1.5, 2 * s);
      ctx.setLineDash([6 * s, 4 * s]);
      ctx.stroke();
    }

    ctx.restore();
  }
}

const JOINT_EPS = 1e-5;

function jointValuesEqual(va, vb) {
  const aIsArr = Array.isArray(va);
  const bIsArr = Array.isArray(vb);
  if (!aIsArr && !bIsArr) {
    const na = Number.isFinite(Number(va)) ? Number(va) : 0;
    const nb = Number.isFinite(Number(vb)) ? Number(vb) : 0;
    return Math.abs(na - nb) <= JOINT_EPS;
  }
  const lenA = aIsArr ? Math.min(va.length, 6) : 1;
  const lenB = bIsArr ? Math.min(vb.length, 6) : 1;
  const len = Math.max(lenA, lenB);
  for (let i = 0; i < len; i++) {
    const ea = aIsArr
      ? (Number.isFinite(Number(va[i])) ? Number(va[i]) : 0)
      : (i === 0 && Number.isFinite(Number(va)) ? Number(va) : 0);
    const eb = bIsArr
      ? (Number.isFinite(Number(vb[i])) ? Number(vb[i]) : 0)
      : (i === 0 && Number.isFinite(Number(vb)) ? Number(vb) : 0);
    if (Math.abs(ea - eb) > JOINT_EPS) return false;
  }
  return true;
}

function jointsEqual(a, b) {
  if (a === b) return true;
  if (a) {
    for (const k in a) {
      if (!Object.prototype.hasOwnProperty.call(a, k)) continue;
      const vb = b && Object.prototype.hasOwnProperty.call(b, k) ? b[k] : 0;
      if (!jointValuesEqual(a[k], vb)) return false;
    }
  }
  if (b) {
    for (const k in b) {
      if (!Object.prototype.hasOwnProperty.call(b, k)) continue;
      if (a && Object.prototype.hasOwnProperty.call(a, k)) continue;
      if (!jointValuesEqual(0, b[k])) return false;
    }
  }
  return true;
}

function cloneJointEntry(raw) {
  if (Array.isArray(raw)) {
    const limit = Math.min(raw.length, 6);
    if (limit === 0) return null;
    const arr = new Array(limit);
    let hasNonZero = false;
    for (let i = 0; i < limit; i++) {
      const n = Number(raw[i]);
      const v = Number.isFinite(n) ? n : 0;
      arr[i] = v;
      if (Math.abs(v) > JOINT_EPS) hasNonZero = true;
    }
    return hasNonZero ? arr : null;
  }
  const v = Number(raw);
  return Number.isFinite(v) && Math.abs(v) > JOINT_EPS ? v : null;
}

function copyJointsInto(target, src) {
  for (const k in target) {
    if (Object.prototype.hasOwnProperty.call(target, k)) {
      delete target[k];
    }
  }
  if (src) {
    for (const k in src) {
      if (!Object.prototype.hasOwnProperty.call(src, k)) continue;
      const cloned = cloneJointEntry(src[k]);
      if (cloned !== null) {
        target[k] = cloned;
      }
    }
  }
  return target;
}

function cloneJoints(src) {
  const out = {};
  if (!src || typeof src !== 'object') return out;
  for (const k in src) {
    if (!Object.prototype.hasOwnProperty.call(src, k)) continue;
    const cloned = cloneJointEntry(src[k]);
    if (cloned !== null) {
      out[k] = cloned;
    }
  }
  return out;
}

export class ClayStageEngine {
  constructor({ webglCanvas, onionCanvas }) {
    this.webglCanvas = webglCanvas;
    this.onionCanvas = onionCanvas;
    this.onionCtx = onionCanvas ? onionCanvas.getContext('2d') : null;

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(30, 16 / 9, 0.25, 80);

    this.renderer = new THREE.WebGLRenderer({
      canvas: webglCanvas,
      antialias: false,
      alpha: true,
      preserveDrawingBuffer: true
    });
    kit.setupRenderer(this.renderer, null);
    this.renderer.shadowMap.autoUpdate = false;

    this.cssWidth = webglCanvas.clientWidth || webglCanvas.width || 960;
    this.cssHeight = webglCanvas.clientHeight || webglCanvas.height || 540;
    this.dpr = resolveStageDpr();
    this.renderer.setPixelRatio(this.dpr);
    this.renderer.setSize(this.cssWidth, this.cssHeight, false);

    if (this.onionCanvas) {
      this.onionCanvas.width = Math.max(1, Math.round(this.cssWidth * this.dpr));
      this.onionCanvas.height = Math.max(1, Math.round(this.cssHeight * this.dpr));
    }

    this.lens = clayLens(this.renderer, this.scene, this.camera, {
      focus: 0.45,
      band: 0.34,
      blur: 1.4,
      vignette: 0.14,
      grain: 0.02
    });

    this.actorsGroup = new THREE.Group();
    this.actorsGroup.name = 'clayActorsGroup';
    this.scene.add(this.actorsGroup);

    this.actorEntries = new Map();
    this.setCache = new Map();
    this.setBundle = null;
    this.setStateKey = null;
    this.currentAspect = 16 / 9;
    this.currentLightPreset = null;
    this.currentBackdropColor = null;

    this.exportCanvas = document.createElement('canvas');
    this.exportCtx = this.exportCanvas.getContext('2d');

    this.behindPlane = createBehindPlane({
      width: 960,
      height: 540,
      camera: this.camera,
      THREE
    });
    this.scene.add(this.behindPlane.mesh);

    this.bgImageUrl = null;
    this.bgImage = null;
    this.bgImageToken = 0;

    this.onionCache = new Map();
    this.onionScratch = document.createElement('canvas');
    this.onionScratchCtx = this.onionScratch.getContext('2d');
    this._onionRevision = 0;
    this._onionDrawKey = null;
    this._onionIsClear = true;
    this.raycaster = new THREE.Raycaster();
    this._vec2 = new THREE.Vector2();
    this._vec3A = new THREE.Vector3();
    this._vec3B = new THREE.Vector3();
    this._plane = new THREE.Plane();
    this._tmpColor = new THREE.Color();
    this._poseScratch = { ...DEFAULT_POSE, x: 0, y: 0, look: [0, 0] };
    this._lastCastRef = null;
    this._lastCastLen = -1;
    this._lastBoilVal = null;
    this._lastSetUpdateFrame = -1;
    this._lastSetUpdateBoil = -1;
    this._shadowsDirty = true;
    this._lastShadowUpdateMs = 0;
    this.isInteractive = false;
    this._lastInteractive = false;
    this._lensInteractiveActive = false;
    this._savedPassEnabled = null;
    this.lastProject = null;
    this.lastFrameIndex = 0;
    this.lastBoilFrame = 0;
    this.lastCamPose = { zoom: 1, panX: 0, panY: 0 };
    this.disposed = false;
  }

  setInteractive(active) {
    this.isInteractive = Boolean(active);
  }

  renderFrame(project, frameIndex, opts) {
    return this.applyFrame(project, frameIndex, opts);
  }

  resize(width, height) {
    if (this.disposed) return;
    const w = Math.max(1, Math.round(width));
    const h = Math.max(1, Math.round(height));
    const dpr = resolveStageDpr();

    this.cssWidth = w;
    this.cssHeight = h;
    this.dpr = dpr;

    const aspect = w / h;
    this.currentAspect = aspect;
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();

    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(w, h, false);

    if (this.onionCanvas) {
      this.onionCanvas.width = Math.max(1, Math.round(w * dpr));
      this.onionCanvas.height = Math.max(1, Math.round(h * dpr));
    }

    for (const bundle of this.setCache.values()) {
      bundle.refit(aspect);
    }
    if (this.setBundle?.baseCamera) {
      applyCameraPose(this.camera, this.setBundle.baseCamera, { zoom: 1, panX: 0, panY: 0 });
    }
    this.behindPlane?.fitToCamera(this.camera);
    this.lens?.setSize();
    this.invalidateOnionCache();
    this._shadowsDirty = true;
    this.renderer.shadowMap.needsUpdate = true;
  }

  _fitBehindToActiveBase() {
    if (!this.behindPlane || !this.setBundle?.baseCamera) return;
    applyCameraPose(this.camera, this.setBundle.baseCamera, { zoom: 1, panX: 0, panY: 0 });
    this.behindPlane.fitToCamera(this.camera);
  }

  syncStage(project, frameIndex = this.lastFrameIndex) {
    if (this.disposed || !project?.stage) return;
    const stage = project.stage;
    const aspect = Math.max(0.25, (stage.width || this.cssWidth || 960) / Math.max(1, stage.height || this.cssHeight || 540));
    const aspectChanged = Math.abs(aspect - this.currentAspect) > 1e-3;
    this.currentAspect = aspect;

    const { setId, lightPreset } = resolveFrameSet(project, frameIndex);
    const wordsText = setId === 'words' ? (String(stage.wordsText ?? 'HELLO').trim() || 'HELLO') : '';
    const backdropColor = stage.backdropColor;
    const cacheKey = `${setId}:${wordsText}:${backdropColor}`;

    if (aspectChanged) {
      for (const bundle of this.setCache.values()) {
        bundle.refit(aspect);
      }
    }

    let activeBundle = this.setCache.get(cacheKey) || null;
    let switchedSet = false;

    if (activeBundle) {
      // Touch LRU order
      this.setCache.delete(cacheKey);
      this.setCache.set(cacheKey, activeBundle);
      if (this.setStateKey !== cacheKey || this.setBundle !== activeBundle) {
        switchedSet = true;
      }
    } else {
      activeBundle = buildSet({
        setId,
        wordsText: stage.wordsText,
        backdropColor,
        lightPreset,
        scene: this.scene,
        camera: this.camera,
        aspect,
        kit,
        THREE
      });
      this.setCache.set(cacheKey, activeBundle);
      switchedSet = true;

      // Evict least-recently-used set bundle when cache exceeds MAX_SET_CACHE
      if (this.setCache.size > MAX_SET_CACHE) {
        const oldestKey = this.setCache.keys().next().value;
        if (oldestKey !== cacheKey) {
          const oldest = this.setCache.get(oldestKey);
          this.setCache.delete(oldestKey);
          try { oldest?.dispose?.(); } catch {}
        }
      }
    }

    for (const [k, bundle] of this.setCache.entries()) {
      if (bundle?.setGroup) {
        bundle.setGroup.visible = k === cacheKey;
      }
    }

    this.setBundle = activeBundle;
    this.setStateKey = cacheKey;

    let lightChanged = false;
    if (activeBundle.set?.getLightPreset?.() !== lightPreset) {
      activeBundle.set.setLight(lightPreset);
      lightChanged = true;
    }
    this.currentLightPreset = lightPreset;
    this.currentBackdropColor = backdropColor;
    this.renderer.toneMappingExposure = activeBundle.set?.exposure ?? 1;

    if (switchedSet || aspectChanged) {
      this._fitBehindToActiveBase();
      this._shadowsDirty = true;
      this.invalidateOnionCache();
    } else if (lightChanged) {
      this._shadowsDirty = true;
      this.invalidateOnionCache();
    }
  }

  _buildActorEntry(actor) {
    const d = kit.doodle([], {
      seed: actor.seed ?? 17,
      eyes: actor.eyes !== false,
      gpu: true
    });

    const ops = Array.isArray(actor.ops) ? actor.ops : [];
    for (const op of ops) {
      if (!op || typeof op !== 'object') continue;
      if (Array.isArray(op.stroke) && op.stroke.length >= 2) {
        d.add({
          points: op.stroke,
          color: resolveClayColor(op.color, 0xdb3f28),
          width: op.width ?? 1,
          local: d.pieces.length > 0
        });
      } else if (Array.isArray(op.limb) && op.limb.length >= 2 && d.body) {
        d.pull(op.limb, true);
      } else if (op.sticker && d.body) {
        d.stick({
          sticker: op.sticker,
          at: op.at || [0, 0],
          size: op.size ?? 0.4,
          turn: op.turn ?? 0,
          color: op.color !== undefined ? resolveClayColor(op.color, 0x2e2b30) : undefined
        });
      } else if (op.mark && d.body) {
        d.mark(op.mark);
      }
    }

    if (Array.isArray(actor.bones) && actor.bones.length && typeof d.setBones === 'function') {
      d.setBones(actor.bones);
    }

    d.group.position.set(0, 0, 0);
    const wrapper = new THREE.Group();
    wrapper.name = `actorWrapper:${actor.id}`;
    wrapper.userData.actorId = actor.id;
    wrapper.add(d.group);
    this.actorsGroup.add(wrapper);

    return {
      actorId: actor.id,
      signature: recipeSignature(actor),
      actor,
      doodle: d,
      wrapper,
      _lastOpsRef: actor.ops,
      _lastOpsLen: Array.isArray(actor.ops) ? actor.ops.length : 0,
      _lastBonesRef: actor.bones,
      _lastBonesLen: Array.isArray(actor.bones) ? actor.bones.length : 0,
      _lastSeed: actor.seed,
      _lastEyes: actor.eyes !== false,
      _lastFlipped: false,
      _hasPoseCache: false,
      _lastSquash: 1,
      _lastBend: 0,
      _lastSway: 0,
      _lastTwist: 0,
      _lastStep: 0,
      _lastLift: 0,
      _lastSwell: 1,
      _lastRipple: 0,
      _lastPhase: 0,
      _lastTurn: 0,
      _lastLean: 0,
      _lastPoseEyes: 1,
      _lastShut: 0,
      _lastMouth: 'smile',
      _lastLookX: 0,
      _lastLookY: 0,
      _poseLook: [0, 0],
      _lastJoints: {},
      _hasWrapperCache: false,
      _lastWx: 0,
      _lastWy: 0,
      _lastWz: 0,
      _lastScale: 1,
      _lastVisible: true
    };
  }

  _disposeActorEntry(entry) {
    if (!entry) return;
    try {
      entry.doodle?.dispose?.();
    } catch {}
    entry.wrapper?.removeFromParent();
  }

  syncCast(cast = []) {
    if (this.disposed) return;
    const list = Array.isArray(cast) ? cast : [];
    const seen = new Set();
    let changed = false;

    for (const actor of list) {
      if (!actor?.id) continue;
      seen.add(actor.id);
      const existing = this.actorEntries.get(actor.id);
      const opsLen = Array.isArray(actor.ops) ? actor.ops.length : 0;
      const bonesLen = Array.isArray(actor.bones) ? actor.bones.length : 0;
      const actorEyes = actor.eyes !== false;
      // Fast path: avoid JSON.stringify(recipeSignature) when actor recipe fields are unchanged
      if (
        existing &&
        existing.actor === actor &&
        existing._lastOpsRef === actor.ops &&
        existing._lastOpsLen === opsLen &&
        existing._lastBonesRef === actor.bones &&
        existing._lastBonesLen === bonesLen &&
        existing._lastSeed === actor.seed &&
        existing._lastEyes === actorEyes
      ) {
        continue;
      }
      const sig = recipeSignature(actor);
      if (existing && existing.signature === sig) {
        existing.actor = actor;
        existing._lastOpsRef = actor.ops;
        existing._lastOpsLen = opsLen;
        existing._lastBonesRef = actor.bones;
        existing._lastBonesLen = bonesLen;
        existing._lastSeed = actor.seed;
        existing._lastEyes = actorEyes;
        continue;
      }
      if (existing) {
        this._disposeActorEntry(existing);
        this.actorEntries.delete(actor.id);
      }
      const entry = this._buildActorEntry(actor);
      this.actorEntries.set(actor.id, entry);
      changed = true;
    }

    for (const [id, entry] of this.actorEntries.entries()) {
      if (!seen.has(id)) {
        this._disposeActorEntry(entry);
        this.actorEntries.delete(id);
        changed = true;
      }
    }

    this._lastCastRef = cast;
    this._lastCastLen = list.length;

    if (changed) {
      this.invalidateOnionCache();
      this._shadowsDirty = true;
    }
  }

  _setEntryDoubleSide(entry, flipped) {
    if (entry._lastFlipped === flipped) return;
    entry._lastFlipped = flipped;
    entry.doodle.group.traverse((obj) => {
      if (!obj.isMesh || !obj.material) return;
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of mats) {
        if (!m) continue;
        if (m.userData.__origSide === undefined) {
          m.userData.__origSide = m.side;
        }
        const nextSide = flipped ? THREE.DoubleSide : m.userData.__origSide;
        if (m.side !== nextSide) {
          m.side = nextSide;
          m.needsUpdate = true;
        }
      }
    });
  }

  _applyActorPose(entry, pose, worldOffset = null) {
    const p = pose || DEFAULT_POSE;
    const d = entry.doodle;

    const squash = p.squash ?? 1;
    const bend = p.bend ?? 0;
    const sway = p.sway ?? 0;
    const twist = p.twist ?? 0;
    const step = p.step ?? 0;
    const lift = p.lift ?? 0;
    const swell = p.swell ?? 1;
    const ripple = p.ripple ?? 0;
    const phase = p.phase ?? 0;
    const turn = p.turn ?? 0;
    const lean = p.lean ?? 0;
    const poseEyes = p.eyes ?? 1;
    const shut = p.shut ?? 0;
    const mouth = p.mouth ?? 'smile';
    const lookX = Array.isArray(p.look) ? (p.look[0] ?? 0) : 0;
    const lookY = Array.isArray(p.look) ? (p.look[1] ?? 0) : 0;
    const joints = p.joints && typeof p.joints === 'object' ? p.joints : null;

    let changed = false;

    const poseChanged =
      !entry._hasPoseCache ||
      entry._lastSquash !== squash ||
      entry._lastBend !== bend ||
      entry._lastSway !== sway ||
      entry._lastTwist !== twist ||
      entry._lastStep !== step ||
      entry._lastLift !== lift ||
      entry._lastSwell !== swell ||
      entry._lastRipple !== ripple ||
      entry._lastPhase !== phase ||
      entry._lastTurn !== turn ||
      entry._lastLean !== lean ||
      entry._lastPoseEyes !== poseEyes ||
      entry._lastShut !== shut ||
      entry._lastMouth !== mouth ||
      entry._lastLookX !== lookX ||
      entry._lastLookY !== lookY ||
      !jointsEqual(entry._lastJoints, joints);

    if (poseChanged) {
      const ps = this._poseScratch;
      ps.x = 0;
      ps.y = 0;
      ps.z = 0;
      ps.squash = squash;
      ps.bend = bend;
      ps.sway = sway;
      ps.twist = twist;
      ps.step = step;
      ps.lift = lift;
      ps.swell = swell;
      ps.ripple = ripple;
      ps.phase = phase;
      ps.turn = turn;
      ps.lean = lean;
      ps.eyes = poseEyes;
      ps.shut = shut;
      ps.mouth = mouth;
      // Per-entry look array prevents shallow-copy aliasing inside claydoodle's P = { ...REST, ...next }
      entry._poseLook[0] = lookX;
      entry._poseLook[1] = lookY;
      ps.look = entry._poseLook;
      // Shallow copy per-entry joints so pose.joints is never mutated or aliased across actors
      copyJointsInto(entry._lastJoints, joints);
      ps.joints = cloneJoints(entry._lastJoints);
      d.pose(ps);
      d.group.position.set(0, 0, 0);

      entry._hasPoseCache = true;
      entry._lastSquash = squash;
      entry._lastBend = bend;
      entry._lastSway = sway;
      entry._lastTwist = twist;
      entry._lastStep = step;
      entry._lastLift = lift;
      entry._lastSwell = swell;
      entry._lastRipple = ripple;
      entry._lastPhase = phase;
      entry._lastTurn = turn;
      entry._lastLean = lean;
      entry._lastPoseEyes = poseEyes;
      entry._lastShut = shut;
      entry._lastMouth = mouth;
      entry._lastLookX = lookX;
      entry._lastLookY = lookY;
      changed = true;
    }

    const originX = d.origin?.[0] ?? 0;
    const wx = originX + (worldOffset ? worldOffset.x : (p.x ?? 0));
    const wy = worldOffset ? worldOffset.y : (p.y ?? 0);
    const wz = worldOffset ? worldOffset.z : (p.z ?? 0);
    const flipped = Boolean(p.flipX);
    const totalScale = Math.max(0.05, (entry.actor.scale ?? 1) * (p.scale ?? 1));
    const visible = p.visible !== false;

    const wrapperChanged =
      !entry._hasWrapperCache ||
      entry._lastWx !== wx ||
      entry._lastWy !== wy ||
      entry._lastWz !== wz ||
      entry._lastScale !== totalScale ||
      entry._lastFlipped !== flipped ||
      entry._lastVisible !== visible;

    if (wrapperChanged) {
      entry.wrapper.position.set(wx, wy, wz);
      entry.wrapper.scale.set(totalScale * (flipped ? -1 : 1), totalScale, totalScale);
      if (entry._lastFlipped !== flipped) {
        this._setEntryDoubleSide(entry, flipped);
      }
      entry.wrapper.visible = visible;

      entry._hasWrapperCache = true;
      entry._lastWx = wx;
      entry._lastWy = wy;
      entry._lastWz = wz;
      entry._lastScale = totalScale;
      entry._lastVisible = visible;
      changed = true;
    }

    return changed;
  }

  _applyPosesForFrame(project, frameIndex, nextIndex = frameIndex, tweenT = 0) {
    const frames = project?.frames || [];
    if (!frames.length) return false;
    const isExact = frameIndex === nextIndex || tweenT <= 0;
    let posesMap = null;
    if (isExact) {
      posesMap = frames[Math.max(0, Math.min(frames.length - 1, frameIndex))]?.poses || null;
    } else {
      posesMap = {};
      if (Array.isArray(project?.cast)) {
        for (const actor of project.cast) {
          if (actor?.id) {
            posesMap[actor.id] = interpolatePose(frames, frameIndex, nextIndex, tweenT, actor.id);
          }
        }
      }
      for (const entry of this.actorEntries.values()) {
        if (!(entry.actorId in posesMap)) {
          posesMap[entry.actorId] = interpolatePose(frames, frameIndex, nextIndex, tweenT, entry.actorId);
        }
      }
    }
    let anyChanged = false;
    for (const entry of this.actorEntries.values()) {
      const pose = posesMap?.[entry.actorId] || DEFAULT_POSE;
      const worldOffset = pose.parentId
        ? resolveActorWorldOffset(posesMap, entry.actorId)
        : null;
      if (this._applyActorPose(entry, pose, worldOffset)) {
        anyChanged = true;
      }
    }
    return anyChanged;
  }

  getActorWorldPos(project, frameIndex, actorId) {
    const frames = project?.frames || [];
    if (!frames.length || !actorId) return { x: 0, y: 0, z: 0 };
    const safeIdx = Math.max(0, Math.min(frames.length - 1, frameIndex));
    const framePoses = frames[safeIdx]?.poses || {};
    return resolveActorWorldOffset(framePoses, actorId);
  }

  getMotionPathPoints(project, actorId, currentFrameIndex, radius = 4) {
    const frames = project?.frames || [];
    if (!frames.length || !actorId) return { points: [] };
    this.camera.updateMatrixWorld();

    const entry = this.actorEntries.get(actorId);
    const originX = entry?.doodle?.origin?.[0] ?? 0;
    const midH = ((entry?.doodle?.height ?? 1.2) * 0.5) * (entry?.actor?.scale ?? 1);
    const start = Math.max(0, currentFrameIndex - radius);
    const end = Math.min(frames.length - 1, currentFrameIndex + radius);
    const points = [];
    const cssW = this.webglCanvas.clientWidth || this.cssWidth || 960;
    const cssH = this.webglCanvas.clientHeight || this.cssHeight || 540;

    const projectAt = (i, j, t, isKey) => {
      let wx = originX;
      let wy = midH;
      let wz = 0;
      let ox = 0;
      let oy = 0;
      let oz = 0;
      let pScale = 1;

      if (i === j || t <= 0) {
        const framePoses = frames[i]?.poses;
        const p = framePoses?.[actorId] || DEFAULT_POSE;
        pScale = p.scale ?? 1;
        if (p.parentId) {
          const off = resolveActorWorldOffset(framePoses, actorId);
          ox = off.x; oy = off.y; oz = off.z;
        } else {
          ox = p.x ?? 0; oy = p.y ?? 0; oz = p.z ?? 0;
        }
      } else {
        const p = interpolatePose(frames, i, j, t, actorId);
        pScale = p.scale ?? 1;
        ox = p.x ?? 0; oy = p.y ?? 0; oz = p.z ?? 0;
        let parentId = p.parentId || null;
        if (parentId) {
          const visited = new Set([actorId]);
          while (parentId && !visited.has(parentId)) {
            visited.add(parentId);
            const pp = interpolatePose(frames, i, j, t, parentId);
            ox += Number(pp.x) || 0;
            oy += Number(pp.y) || 0;
            oz += Number(pp.z) || 0;
            parentId = pp.parentId || null;
          }
        }
      }

      wx = originX + ox;
      wy = oy + midH * pScale;
      wz = oz;
      const [sx, sy] = this.worldToCanvasCss(wx, wy, wz, cssW, cssH);
      points.push({ sx, sy, isKey, isCurrent: isKey && i === currentFrameIndex, frameIndex: i });
    };

    for (let i = start; i <= end; i++) {
      projectAt(i, i, 0, true);
      if (i < end && frames[i]?.curve === 'curved') {
        projectAt(i, i + 1, 0.33, false);
        projectAt(i, i + 1, 0.67, false);
      }
    }
    return { points };
  }

  _getOnionCacheKey(frameIndex, boilKey) {
    const c = this.lastCamPose;
    const camKey = c ? `${c.zoom.toFixed(2)},${c.panX.toFixed(2)},${c.panY.toFixed(2)}` : '1,0,0';
    return `${frameIndex}:${boilKey}:${camKey}`;
  }

  _captureOnionFrame(project, frameIndex, boilKey) {
    const key = this._getOnionCacheKey(frameIndex, boilKey);
    const existing = this.onionCache.get(key);
    if (
      existing &&
      existing.width === this.webglCanvas.width &&
      existing.height === this.webglCanvas.height
    ) {
      // Touch LRU order
      this.onionCache.delete(key);
      this.onionCache.set(key, existing);
      return existing;
    }

    const w = Math.max(1, this.webglCanvas.width);
    const h = Math.max(1, this.webglCanvas.height);

    const savedSetVis = this.setBundle?.setGroup ? this.setBundle.setGroup.visible : true;
    const savedBehindVis = this.behindPlane?.mesh ? this.behindPlane.mesh.visible : false;
    const savedClearColor = this.renderer.getClearColor(this._tmpColor);
    const savedClearAlpha = this.renderer.getClearAlpha();
    const savedShadowAuto = this.renderer.shadowMap.autoUpdate;

    // Save current actor wrapper states & poses without cloning Vector3s
    const savedStates = [];
    for (const entry of this.actorEntries.values()) {
      const pos = entry.wrapper.position;
      const sc = entry.wrapper.scale;
      const curPose = entry.doodle.current();
      savedStates.push({
        entry,
        pose: {
          ...curPose,
          look: Array.isArray(curPose.look) ? [curPose.look[0], curPose.look[1]] : [0, 0],
          joints: cloneJoints(curPose.joints)
        },
        px: pos.x, py: pos.y, pz: pos.z,
        sx: sc.x, sy: sc.y, sz: sc.z,
        visible: entry.wrapper.visible,
        flipped: Boolean(entry._lastFlipped)
      });
    }

    this._applyPosesForFrame(project, frameIndex, frameIndex, 0);
    const targetBoil = project.stage?.boil ? boilKey : 0;
    if (this._lastBoilVal !== targetBoil) {
      kit.boil(targetBoil);
      this._lastBoilVal = targetBoil;
    }

    if (this.setBundle?.setGroup) this.setBundle.setGroup.visible = false;
    if (this.behindPlane?.mesh) this.behindPlane.mesh.visible = false;
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.clear();
    this.renderer.render(this.scene, this.camera);

    const cacheCanvas = existing || document.createElement('canvas');
    cacheCanvas.width = w;
    cacheCanvas.height = h;
    const cctx = cacheCanvas.getContext('2d');
    cctx.clearRect(0, 0, w, h);
    cctx.drawImage(this.webglCanvas, 0, 0, w, h);

    // Restore scene visibility, clear state, and current poses
    if (this.setBundle?.setGroup) this.setBundle.setGroup.visible = savedSetVis;
    if (this.behindPlane?.mesh) this.behindPlane.mesh.visible = savedBehindVis;
    this.renderer.setClearColor(savedClearColor, savedClearAlpha);
    this.renderer.shadowMap.autoUpdate = savedShadowAuto;
    for (const st of savedStates) {
      st.entry.doodle.pose({ ...st.pose, x: 0, y: 0, joints: cloneJoints(st.pose.joints) });
      st.entry.doodle.group.position.set(0, 0, 0);
      st.entry.wrapper.position.set(st.px, st.py, st.pz);
      st.entry.wrapper.scale.set(st.sx, st.sy, st.sz);
      st.entry.wrapper.visible = st.visible;
      this._setEntryDoubleSide(st.entry, st.flipped);
      st.entry._hasPoseCache = false;
      st.entry._hasWrapperCache = false;
    }

    this.onionCache.set(key, cacheCanvas);
    if (this.onionCache.size > MAX_ONION_CACHE) {
      const oldestKey = this.onionCache.keys().next().value;
      this.onionCache.delete(oldestKey);
    }
    return cacheCanvas;
  }

  _clearOnion() {
    if (!this.onionCtx || !this.onionCanvas || this._onionIsClear) return;
    this.onionCtx.clearRect(0, 0, this.onionCanvas.width, this.onionCanvas.height);
    this._onionIsClear = true;
    this._onionDrawKey = null;
  }

  _renderOnionSkin(project, frameIndex, showOnion) {
    if (!this.onionCtx || !this.onionCanvas) return;
    if (!showOnion || !project?.frames?.length) {
      this._clearOnion();
      return;
    }

    const onion = project?.stage?.onion || {};
    const beforeCount = Math.max(0, Math.min(3, Math.round(onion.before ?? 1)));
    const afterCount = Math.max(0, Math.min(2, Math.round(onion.after ?? 0)));
    const baseOpacity = Math.max(0.05, Math.min(0.85, onion.opacity ?? 0.35));
    if (beforeCount === 0 && afterCount === 0) {
      this._clearOnion();
      return;
    }

    const w = this.onionCanvas.width;
    const h = this.onionCanvas.height;
    const boilEnabled = Boolean(project.stage?.boil);
    const c = this.lastCamPose;
    const camKey = c ? `${c.zoom.toFixed(2)},${c.panX.toFixed(2)},${c.panY.toFixed(2)}` : '1,0,0';
    const drawKey = `${frameIndex}|${beforeCount}|${afterCount}|${baseOpacity.toFixed(2)}|${boilEnabled ? 1 : 0}|${camKey}|${w}x${h}|${this._onionRevision}`;
    if (!this._onionIsClear && this._onionDrawKey === drawKey) {
      return;
    }

    this.onionCtx.clearRect(0, 0, w, h);
    if (this.onionScratch.width !== w || this.onionScratch.height !== h) {
      this.onionScratch.width = w;
      this.onionScratch.height = h;
    }

    const totalFrames = project.frames.length;
    const items = [];

    for (let step = beforeCount; step >= 1; step--) {
      const idx = frameIndex - step;
      if (idx >= 0 && idx < totalFrames) {
        items.push({
          idx,
          color: ONION_BEFORE_COLOR,
          alpha: baseOpacity * (1 / (0.85 + step * 0.45))
        });
      }
    }
    for (let step = afterCount; step >= 1; step--) {
      const idx = frameIndex + step;
      if (idx >= 0 && idx < totalFrames) {
        items.push({
          idx,
          color: ONION_AFTER_COLOR,
          alpha: baseOpacity * (1 / (0.85 + step * 0.45))
        });
      }
    }

    const sctx = this.onionScratchCtx;
    for (const item of items) {
      const boilKey = boilEnabled ? item.idx : 0;
      const cached = this._captureOnionFrame(project, item.idx, boilKey);
      sctx.save();
      sctx.globalCompositeOperation = 'source-over';
      sctx.globalAlpha = 1;
      sctx.clearRect(0, 0, w, h);
      sctx.drawImage(cached, 0, 0, w, h);
      sctx.globalCompositeOperation = 'source-atop';
      sctx.globalAlpha = 0.72;
      sctx.fillStyle = item.color;
      sctx.fillRect(0, 0, w, h);
      sctx.restore();

      this.onionCtx.save();
      this.onionCtx.globalAlpha = item.alpha;
      this.onionCtx.drawImage(this.onionScratch, 0, 0, w, h);
      this.onionCtx.restore();
    }

    this._onionDrawKey = drawKey;
    this._onionIsClear = false;
  }

  _setLensInteractive(isDrag) {
    const passes = this.lens?.composer?.passes;
    if (!passes || passes.length < 5) return;
    if (isDrag) {
      if (this._lensInteractiveActive) return;
      this._savedPassEnabled = [
        passes[1].enabled,
        passes[2].enabled,
        passes[4].enabled
      ];
      // Disable H-tilt blur, V-tilt blur, and FINISH (FXAA/grain/vignette) during drag.
      // Keeping RenderPass -> OutputPass preserves the exact HalfFloat RT + compiled clay
      // shader program cache key (eliminates multi-second WebGL shader recompilation spikes
      // and avoids any tone-mapping/color shift between drag and drop).
      passes[1].enabled = false;
      passes[2].enabled = false;
      passes[4].enabled = false;
      this._lensInteractiveActive = true;
    } else {
      if (!this._lensInteractiveActive) return;
      const saved = this._savedPassEnabled;
      if (saved) {
        passes[1].enabled = saved[0];
        passes[2].enabled = saved[1];
        passes[4].enabled = saved[2];
      }
      this._lensInteractiveActive = false;
    }
  }

  applyFrame(project, frameIndex, {
    nextIndex = frameIndex,
    tweenT = 0,
    boilFrame = frameIndex,
    showOnion = false,
    interactive = this.isInteractive
  } = {}) {
    if (this.disposed || !project) return;
    const isDrag = Boolean(interactive);
    const exitingInteractive = this._lastInteractive && !isDrag;
    this._lastInteractive = isDrag;

    const prevFrameIndex = this.lastFrameIndex;
    const prevStage = this.lastProject?.stage;
    this.lastProject = project;
    const frames = project.frames || [];
    const safeIdx = Math.max(0, Math.min(Math.max(0, frames.length - 1), frameIndex));
    this.lastFrameIndex = safeIdx;
    this.lastBoilFrame = boilFrame;

    // During interactive drag on the same frame/stage/cast, skip redundant sync traversals
    if (!isDrag || !this.setBundle || safeIdx !== prevFrameIndex || prevStage !== project.stage) {
      this.syncStage(project, safeIdx);
    }
    if (!isDrag || project.cast !== this._lastCastRef || (project.cast?.length ?? 0) !== this._lastCastLen) {
      this.syncCast(project.cast);
    }

    const camPose = interpolateCamera(frames, safeIdx, nextIndex, tweenT);
    this.lastCamPose = camPose;
    if (this.setBundle?.baseCamera) {
      applyCameraPose(this.camera, this.setBundle.baseCamera, camPose);
    }

    // During active drag, onion frames are static — leave existing onionCanvas intact!
    if (!isDrag) {
      if (showOnion) {
        this._renderOnionSkin(project, safeIdx, true);
      } else {
        this._clearOnion();
      }
    }

    const frame = frames[safeIdx];
    const fps = project.stage?.fps || 12;
    const frameTime = safeIdx / fps;
    if (!isDrag || safeIdx !== this._lastSetUpdateFrame || boilFrame !== this._lastSetUpdateBoil) {
      this.setBundle?.update(frameTime, boilFrame);
      this._lastSetUpdateFrame = safeIdx;
      this._lastSetUpdateBoil = boilFrame;
    }

    const posesChanged = this._applyPosesForFrame(project, safeIdx, nextIndex, tweenT);
    if (posesChanged) {
      this._shadowsDirty = true;
    }

    const boilTarget = project.stage?.boil ? boilFrame : 0;
    if (this._lastBoilVal !== boilTarget) {
      kit.boil(boilTarget);
      this._lastBoilVal = boilTarget;
    }

    // Memoized inside createBehindPlane: zero draw/upload when behind layer is unchanged,
    // while still updating live strokes when painting with the Behind brush tool.
    this.behindPlane?.redraw(frame, this.bgImage, project.stage.width, project.stage.height);

    const now = nowMs();
    if (exitingInteractive) {
      this._shadowsDirty = true;
    }
    if (this._shadowsDirty && (!isDrag || now - this._lastShadowUpdateMs >= SHADOW_DRAG_INTERVAL_MS)) {
      this.renderer.shadowMap.needsUpdate = true;
      this._shadowsDirty = false;
      this._lastShadowUpdateMs = now;
    }

    this.renderer.setClearColor(0x000000, 1);
    if (this.lens) {
      this._setLensInteractive(isDrag);
      this.lens.render(boilFrame);
    } else {
      this.renderer.render(this.scene, this.camera);
    }
  }

  renderExportFrame(project, frameIndex, { nextIndex = frameIndex, tweenT = 0 } = {}) {
    this._clearOnion();
    this.applyFrame(project, frameIndex, {
      nextIndex,
      tweenT,
      boilFrame: frameIndex,
      showOnion: false,
      interactive: false
    });
    const frames = project?.frames || [];
    const safeIdx = Math.max(0, Math.min(Math.max(0, frames.length - 1), frameIndex));
    const captions = frames[safeIdx]?.captions;
    if (Array.isArray(captions) && captions.length > 0) {
      const w = Math.max(1, this.webglCanvas.width);
      const h = Math.max(1, this.webglCanvas.height);
      if (this.exportCanvas.width !== w || this.exportCanvas.height !== h) {
        this.exportCanvas.width = w;
        this.exportCanvas.height = h;
      }
      this.exportCtx.clearRect(0, 0, w, h);
      this.exportCtx.drawImage(this.webglCanvas, 0, 0, w, h);
      drawCaptionsOnCanvas(this.exportCtx, captions, w, h);
      return this.exportCanvas;
    }
    return this.webglCanvas;
  }

  captureThumbnail(width = 144, height = 81) {
    const thumb = document.createElement('canvas');
    thumb.width = Math.max(1, Math.round(width));
    thumb.height = Math.max(1, Math.round(height));
    const ctx = thumb.getContext('2d');
    ctx.fillStyle = '#e8dfd1';
    ctx.fillRect(0, 0, thumb.width, thumb.height);
    ctx.drawImage(this.webglCanvas, 0, 0, thumb.width, thumb.height);
    const captions = this.lastProject?.frames?.[this.lastFrameIndex]?.captions;
    if (Array.isArray(captions) && captions.length > 0) {
      drawCaptionsOnCanvas(ctx, captions, thumb.width, thumb.height);
    }
    return thumb.toDataURL('image/jpeg', 0.78);
  }

  captureFrameThumbnail(project, frameIndex, width = 144, height = 81) {
    this.applyFrame(project, frameIndex, {
      nextIndex: frameIndex,
      tweenT: 0,
      boilFrame: frameIndex,
      showOnion: false,
      interactive: false
    });
    return this.captureThumbnail(width, height);
  }

  invalidateOnionCache(frameIndex = null) {
    this._onionRevision++;
    this._onionDrawKey = null;
    if (frameIndex == null) {
      this.onionCache.clear();
      return;
    }
    const prefix = `${frameIndex}:`;
    for (const key of [...this.onionCache.keys()]) {
      if (key.startsWith(prefix)) {
        this.onionCache.delete(key);
      }
    }
  }

  getActorInfo(actorId) {
    const entry = this.actorEntries.get(actorId);
    if (!entry) return null;
    return { wrapper: entry.wrapper, doodle: entry.doodle, actor: entry.actor };
  }

  _clientToNdc(clientX, clientY, cachedRect = null) {
    const rect = cachedRect || this.webglCanvas.getBoundingClientRect();
    const w = Math.max(1, rect.width);
    const h = Math.max(1, rect.height);
    const x = ((clientX - rect.left) / w) * 2 - 1;
    const y = -(((clientY - rect.top) / h) * 2 - 1);
    return { x, y, rect };
  }

  pickActorAtClient(clientX, clientY, cachedRect = null) {
    if (this.disposed || !this.actorEntries.size) return null;
    this.camera.updateMatrixWorld();
    const { x, y } = this._clientToNdc(clientX, clientY, cachedRect);
    this._vec2.set(x, y);
    this.raycaster.setFromCamera(this._vec2, this.camera);

    const targets = [];
    for (const entry of this.actorEntries.values()) {
      if (entry.wrapper.visible) {
        entry.wrapper.updateMatrixWorld(true);
        targets.push(entry.wrapper);
      }
    }
    if (!targets.length) return null;

    const hits = this.raycaster.intersectObjects(targets, true);
    const hit = hits.find((h) => h.object?.visible);
    if (!hit) return null;

    // Walk up to find actor wrapper, eye, and sticker metadata
    let actorId = null;
    let stuck = null;
    let cursor = hit.object;
    while (cursor) {
      if (!stuck && cursor.userData?.stuck) stuck = cursor.userData.stuck;
      if (cursor.userData?.actorId) {
        actorId = cursor.userData.actorId;
        break;
      }
      cursor = cursor.parent;
    }
    if (!actorId) return null;

    const entry = this.actorEntries.get(actorId);
    if (!entry) return null;

    const isEye = entry.doodle.eyes.some((eye) => {
      let c = hit.object;
      while (c) {
        if (c === eye.group) return true;
        if (c === entry.doodle.hull) return false;
        c = c.parent;
      }
      return false;
    });

    this._vec3A.copy(hit.point);
    entry.doodle.hull.worldToLocal(this._vec3A);
    const localPoint = [this._vec3A.x, this._vec3A.y + (entry.doodle.foot ?? 0), this._vec3A.z];

    let hitNormal = [0, 0, 1];
    if (hit.face?.normal) {
      this._vec3B.copy(hit.face.normal).normalize();
      hitNormal = [this._vec3B.x, this._vec3B.y, this._vec3B.z];
    }

    return {
      actorId,
      hitPoint: [hit.point.x, hit.point.y, hit.point.z],
      hitNormal,
      localPoint,
      isEye,
      stuck
    };
  }

  clientToStagePlane(clientX, clientY, zPlane = 0, cachedRect = null) {
    this.camera.updateMatrixWorld();
    const { x, y } = this._clientToNdc(clientX, clientY, cachedRect);
    this._vec2.set(x, y);
    this.raycaster.setFromCamera(this._vec2, this.camera);
    this._vec3B.set(0, 0, 1);
    this._plane.set(this._vec3B, -zPlane);
    const ok = this.raycaster.ray.intersectPlane(this._plane, this._vec3A);
    if (!ok) return [0, 0];
    return [this._vec3A.x, this._vec3A.y];
  }

  worldToActorLocal(actorId, wx, wy) {
    const entry = this.actorEntries.get(actorId);
    if (!entry) return [wx, wy];
    const rawSx = entry.wrapper.scale.x || 1;
    const sx = Math.abs(rawSx) < 0.05 ? (rawSx < 0 ? -0.05 : 0.05) : rawSx;
    const sy = Math.max(0.05, entry.wrapper.scale.y || 1);
    const lx = (wx - entry.wrapper.position.x) / sx;
    const ly = (wy - entry.wrapper.position.y) / sy + (entry.doodle.foot ?? 0);
    return [lx, ly];
  }

  clientToActorBoneLocal(actorId, clientX, clientY, cachedRect = null) {
    const entry = this.actorEntries.get(actorId);
    if (!entry) return [0, 0];
    this.camera.updateMatrixWorld();
    entry.wrapper.updateMatrixWorld(true);
    const d = entry.doodle;
    const hull = d.hull || entry.wrapper;
    const { x, y } = this._clientToNdc(clientX, clientY, cachedRect);
    this._vec2.set(x, y);
    this.raycaster.setFromCamera(this._vec2, this.camera);

    // Intersect the actor hull's local Z=0 plane so wrapper pos, scale/flipX, turn, and lean are all respected.
    this._vec3B.set(0, 0, 1).transformDirection(hull.matrixWorld);
    this._vec3A.set(0, 0, 0).applyMatrix4(hull.matrixWorld);
    if (Math.abs(this._vec3B.z) < 0.15) {
      this._vec3B.set(0, 0, 1);
      this._plane.set(this._vec3B, -entry.wrapper.position.z);
    } else {
      this._plane.setFromNormalAndCoplanarPoint(this._vec3B, this._vec3A);
    }
    const ok = this.raycaster.ray.intersectPlane(this._plane, this._vec3A);
    if (!ok) return [0, 0];

    hull.worldToLocal(this._vec3A);
    const pose = d.current();
    const s = Math.max(0.2, pose?.squash ?? 1);
    const w = 1 / Math.sqrt(s);
    const k = pose?.bend ?? 0;
    let ux = this._vec3A.x;
    let uy = this._vec3A.y;

    // Undo spine bend arc when posed with non-zero bend so drawn bones land under the pointer
    if (Math.abs(k) > 1e-4) {
      const H = (d.height || 1) * s || 1;
      const r = H / k;
      const sign = k > 0 ? 1 : -1;
      const dx = r - ux;
      const dy = uy;
      const a = Math.atan2(dy * sign, dx * sign);
      const rMinusU = Math.hypot(dx, dy) * sign;
      ux = r - rMinusU;
      uy = r * a;
    }

    const lx = ux / w;
    const ly = uy / s + (d.foot ?? 0);
    return [lx, ly];
  }

  projectActorSkeleton(actorId, cachedRect = null) {
    const entry = this.actorEntries.get(actorId);
    if (!entry || !entry.wrapper.visible || typeof entry.doodle?.getSkeleton !== 'function') {
      return null;
    }
    const rawBones = entry.doodle.getSkeleton();
    if (!Array.isArray(rawBones) || !rawBones.length) {
      return { actorId, flipX: Boolean(entry._lastFlipped), bones: [] };
    }

    const cssW = (cachedRect && cachedRect.width) || this.webglCanvas.clientWidth || this.cssWidth || 960;
    const cssH = (cachedRect && cachedRect.height) || this.webglCanvas.clientHeight || this.cssHeight || 540;
    this.camera.updateMatrixWorld();
    entry.wrapper.updateMatrixWorld(true);
    const mWorld = (entry.doodle.hull || entry.wrapper).matrixWorld;
    const cam = this.camera;
    const p0 = this._vec3A;
    const bones = new Array(rawBones.length);

    for (let i = 0; i < rawBones.length; i++) {
      const b = rawBones[i];
      const rawNodes = Array.isArray(b.nodes) && b.nodes.length >= 2
        ? b.nodes
        : [b.root, b.tip];
      const screenNodes = new Array(rawNodes.length);
      for (let n = 0; n < rawNodes.length; n++) {
        const pt = rawNodes[n];
        p0.set(pt[0] ?? 0, pt[1] ?? 0, pt[2] ?? 0).applyMatrix4(mWorld).project(cam);
        screenNodes[n] = {
          x: ((p0.x + 1) * 0.5) * cssW,
          y: ((1 - p0.y) * 0.5) * cssH
        };
      }
      const first = screenNodes[0];
      const last = screenNodes[screenNodes.length - 1];
      const angle = Number(b.angle) || 0;
      const angles = Array.isArray(b.angles) ? b.angles : [angle];
      const totalAngle = Number.isFinite(Number(b.totalAngle)) ? Number(b.totalAngle) : angle;
      bones[i] = {
        id: b.id,
        name: b.name,
        kind: b.kind,
        boneId: b.boneId ?? null,
        removable: Boolean(b.removable),
        angle,
        angles,
        totalAngle,
        restAngle: Number(b.restAngle) || 0,
        nodes: rawNodes,
        restNodes: Array.isArray(b.restNodes) ? b.restNodes : null,
        screenNodes,
        x0: first.x,
        y0: first.y,
        x1: last.x,
        y1: last.y
      };
    }

    return {
      actorId,
      flipX: Boolean(entry._lastFlipped),
      bones
    };
  }

  clientToBehindPixel(clientX, clientY, cachedRect = null) {
    const pw = this.behindPlane?.canvas?.width || this.lastProject?.stage?.width || 960;
    const ph = this.behindPlane?.canvas?.height || this.lastProject?.stage?.height || 540;
    if (this.behindPlane?.mesh) {
      this.camera.updateMatrixWorld();
      this.behindPlane.mesh.updateMatrixWorld(true);
      const { x, y } = this._clientToNdc(clientX, clientY, cachedRect);
      this._vec2.set(x, y);
      this.raycaster.setFromCamera(this._vec2, this.camera);
      this._vec3B.set(0, 0, 1).applyQuaternion(this.behindPlane.mesh.quaternion).normalize();
      this._plane.setFromNormalAndCoplanarPoint(this._vec3B, this.behindPlane.mesh.position);
      if (this.raycaster.ray.intersectPlane(this._plane, this._vec3A)) {
        this.behindPlane.mesh.worldToLocal(this._vec3A);
        const u = Math.max(0, Math.min(1, this._vec3A.x + 0.5));
        const v = Math.max(0, Math.min(1, 0.5 - this._vec3A.y));
        return [u * pw, v * ph];
      }
    }
    const rect = cachedRect || this.webglCanvas.getBoundingClientRect();
    const w = Math.max(1, rect.width);
    const h = Math.max(1, rect.height);
    const u = (clientX - rect.left) / w;
    const v = (clientY - rect.top) / h;
    return [u * pw, v * ph];
  }

  worldToCanvasCss(x, y, z = 0, cssW = 0, cssH = 0) {
    this.camera.updateMatrixWorld();
    const v = this._vec3A.set(x, y, z).project(this.camera);
    const w = cssW || this.webglCanvas.clientWidth || this.cssWidth || 960;
    const h = cssH || this.webglCanvas.clientHeight || this.cssHeight || 540;
    return [
      ((v.x + 1) / 2) * w,
      ((1 - v.y) / 2) * h
    ];
  }

  projectActorBounds(actorId, cachedRect = null) {
    const entry = this.actorEntries.get(actorId);
    if (!entry) return null;
    if (!entry.wrapper.visible) {
      return {
        x0: 0, y0: 0, x1: 0, y1: 0,
        cx: 0, cy: 0, footY: 0, topY: 0,
        hasLegs: Boolean(entry.doodle.legs?.length),
        visible: false
      };
    }

    this.camera.updateMatrixWorld();
    entry.wrapper.updateMatrixWorld(true);
    const d = entry.doodle;
    const pose = d.current();
    const s = pose.squash ?? 1;
    const wScale = 1 / Math.sqrt(Math.max(0.2, s));
    const left = (d.left ?? -0.5) * wScale;
    const right = (d.right ?? 0.5) * wScale;
    const height = (d.height ?? 1.2) * s;

    const cssW = (cachedRect && cachedRect.width) || this.webglCanvas.clientWidth || this.cssWidth || 960;
    const cssH = (cachedRect && cachedRect.height) || this.webglCanvas.clientHeight || this.cssHeight || 540;
    const mWorld = entry.wrapper.matrixWorld;
    const pt = this._vec3A;
    const cam = this.camera;

    // Project 8 local bounding box corners in-place with zero per-corner allocations
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    for (let i = 0; i < 8; i++) {
      pt.set(
        i & 1 ? right : left,
        i & 2 ? height : 0,
        i & 4 ? 0.3 : -0.3
      ).applyMatrix4(mWorld).project(cam);
      const sx = ((pt.x + 1) * 0.5) * cssW;
      const sy = ((1 - pt.y) * 0.5) * cssH;
      if (sx < x0) x0 = sx;
      if (sx > x1) x1 = sx;
      if (sy < y0) y0 = sy;
      if (sy > y1) y1 = sy;
    }

    if (!Number.isFinite(x0)) return null;
    pt.set(0, 0, 0).applyMatrix4(mWorld).project(cam);
    const footX = ((pt.x + 1) * 0.5) * cssW;
    const footY = ((1 - pt.y) * 0.5) * cssH;
    pt.set(0, height, 0).applyMatrix4(mWorld).project(cam);
    const topY = ((1 - pt.y) * 0.5) * cssH;

    return {
      x0,
      y0,
      x1,
      y1,
      cx: footX,
      cy: (y0 + y1) * 0.5,
      footY,
      topY: Math.min(y0, topY),
      hasLegs: Boolean(d.legs?.length),
      visible: true
    };
  }

  setBackgroundImageUrl(dataUrl, onLoaded) {
    this.bgImageUrl = dataUrl || null;
    const token = ++this.bgImageToken;
    if (!this.bgImageUrl) {
      this.bgImage = null;
      if (this.lastProject) {
        this.behindPlane?.redraw(
          this.lastProject.frames?.[this.lastFrameIndex],
          null,
          this.lastProject.stage?.width,
          this.lastProject.stage?.height
        );
      }
      onLoaded?.(null);
      return;
    }

    const img = new Image();
    img.onload = () => {
      if (this.disposed || token !== this.bgImageToken) return;
      this.bgImage = img;
      if (this.lastProject) {
        this.behindPlane?.redraw(
          this.lastProject.frames?.[this.lastFrameIndex],
          this.bgImage,
          this.lastProject.stage?.width,
          this.lastProject.stage?.height
        );
      }
      onLoaded?.(img);
    };
    img.onerror = () => {
      if (this.disposed || token !== this.bgImageToken) return;
      this.bgImage = null;
      onLoaded?.(null);
    };
    img.src = this.bgImageUrl;
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.bgImageToken++;
    this.onionCache.clear();
    for (const entry of this.actorEntries.values()) {
      this._disposeActorEntry(entry);
    }
    this.actorEntries.clear();
    for (const bundle of this.setCache.values()) {
      try { bundle?.dispose?.(); } catch {}
    }
    this.setCache.clear();
    this.setBundle = null;
    this.behindPlane?.dispose();
    this.behindPlane = null;
    this.lens?.composer?.dispose?.();
    this.lens = null;
    this.renderer?.dispose?.();
  }
}
