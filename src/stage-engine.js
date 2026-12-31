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
  const s = Math.max(0.12, width / 960);
  const style = cap?.style === 'shout' || cap?.style === 'caption' ? cap.style : 'speech';
  const fontSize = Math.max(4, Math.round((Number(cap?.fontSize) || 20) * s));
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
    ? wrapCaptionLines(ctx, cap?.text || '', maxTextW)
    : String(cap?.text || '').split('\n');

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

  const cx = Math.max(0.05, Math.min(0.95, Number(cap?.x) || 0.5)) * width;
  const cy = Math.max(0.05, Math.min(0.95, Number(cap?.y) || 0.22)) * height;
  const x = cx - boxW / 2;
  const y = cy - boxH / 2;
  const tailH = style === 'speech' && cap?.tailDir !== 'none' ? 14 * s : 0;

  return {
    id: cap?.id ?? null,
    style,
    tailDir: cap?.tailDir === 'right' ? 'right' : cap?.tailDir === 'none' ? 'none' : 'left',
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

export function drawCaptionsOnCanvas(ctx, captions, width, height, { selectedId = null, showSelection = false } = {}) {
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
    ctx.shadowColor = 'rgba(15, 18, 25, 0.24)';
    ctx.shadowBlur = Math.max(1, 10 * s);
    ctx.shadowOffsetY = Math.max(0.5, 3 * s);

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

export class ClayStageEngine {
  constructor({ webglCanvas, onionCanvas }) {
    this.webglCanvas = webglCanvas;
    this.onionCanvas = onionCanvas;
    this.onionCtx = onionCanvas ? onionCanvas.getContext('2d') : null;

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(30, 16 / 9, 0.25, 80);

    this.renderer = new THREE.WebGLRenderer({
      canvas: webglCanvas,
      antialias: true,
      alpha: true,
      preserveDrawingBuffer: true
    });
    kit.setupRenderer(this.renderer, null);
    this.renderer.shadowMap.autoUpdate = false;

    this.cssWidth = webglCanvas.clientWidth || webglCanvas.width || 960;
    this.cssHeight = webglCanvas.clientHeight || webglCanvas.height || 540;
    this.dpr = Math.min(typeof window !== 'undefined' ? (window.devicePixelRatio || 1) : 1, 2);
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
    this.raycaster = new THREE.Raycaster();
    this.lastProject = null;
    this.lastFrameIndex = 0;
    this.lastBoilFrame = 0;
    this.lastCamPose = { zoom: 1, panX: 0, panY: 0 };
    this.disposed = false;
  }

  resize(width, height) {
    if (this.disposed) return;
    const w = Math.max(1, Math.round(width));
    const h = Math.max(1, Math.round(height));
    const dpr = Math.min(typeof window !== 'undefined' ? (window.devicePixelRatio || 1) : 1, 2);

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
      this.renderer.shadowMap.needsUpdate = true;
      this.invalidateOnionCache();
    } else if (lightChanged) {
      this.renderer.shadowMap.needsUpdate = true;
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
      _lastFlipped: false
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
      const sig = recipeSignature(actor);
      const existing = this.actorEntries.get(actor.id);
      if (existing && existing.signature === sig) {
        existing.actor = actor;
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

    if (changed) {
      this.invalidateOnionCache();
      this.renderer.shadowMap.needsUpdate = true;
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
    d.pose({ ...p, x: 0, y: 0 });
    d.group.position.set(0, 0, 0);

    const originX = d.origin?.[0] ?? 0;
    const wx = worldOffset ? worldOffset.x : (p.x ?? 0);
    const wy = worldOffset ? worldOffset.y : (p.y ?? 0);
    const wz = worldOffset ? worldOffset.z : (p.z ?? 0);
    entry.wrapper.position.set(originX + wx, wy, wz);

    const flipped = Boolean(p.flipX);
    const totalScale = Math.max(0.05, (entry.actor.scale ?? 1) * (p.scale ?? 1));
    entry.wrapper.scale.set(totalScale * (flipped ? -1 : 1), totalScale, totalScale);
    this._setEntryDoubleSide(entry, flipped);
    entry.wrapper.visible = p.visible !== false;
  }

  _applyPosesForFrame(project, frameIndex, nextIndex = frameIndex, tweenT = 0) {
    const frames = project?.frames || [];
    if (!frames.length) return;
    const posesMap = {};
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
    for (const entry of this.actorEntries.values()) {
      const pose = posesMap[entry.actorId] || DEFAULT_POSE;
      const worldOffset = resolveActorWorldOffset(posesMap, entry.actorId);
      this._applyActorPose(entry, pose, worldOffset);
    }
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

    const projectAt = (i, j, t, isKey) => {
      const posesMap = {};
      if (Array.isArray(project?.cast)) {
        for (const actor of project.cast) {
          if (actor?.id) posesMap[actor.id] = interpolatePose(frames, i, j, t, actor.id);
        }
      }
      if (!(actorId in posesMap)) {
        posesMap[actorId] = interpolatePose(frames, i, j, t, actorId);
      }
      const p = posesMap[actorId] || DEFAULT_POSE;
      const off = resolveActorWorldOffset(posesMap, actorId);
      const wx = originX + off.x;
      const wy = off.y + midH * (p.scale ?? 1);
      const wz = off.z;
      const [sx, sy] = this.worldToCanvasCss(wx, wy, wz);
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
    const savedClearColor = this.renderer.getClearColor(new THREE.Color());
    const savedClearAlpha = this.renderer.getClearAlpha();
    const savedShadowAuto = this.renderer.shadowMap.autoUpdate;

    // Save current actor wrapper states & poses
    const savedStates = [];
    for (const entry of this.actorEntries.values()) {
      savedStates.push({
        entry,
        pose: { ...entry.doodle.current() },
        pos: entry.wrapper.position.clone(),
        scale: entry.wrapper.scale.clone(),
        visible: entry.wrapper.visible,
        flipped: Boolean(entry._lastFlipped)
      });
    }

    this._applyPosesForFrame(project, frameIndex, frameIndex, 0);
    if (project.stage?.boil) {
      kit.boil(boilKey);
    } else {
      kit.boil(0);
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
      st.entry.doodle.pose({ ...st.pose, x: 0, y: 0 });
      st.entry.doodle.group.position.set(0, 0, 0);
      st.entry.wrapper.position.copy(st.pos);
      st.entry.wrapper.scale.copy(st.scale);
      st.entry.wrapper.visible = st.visible;
      this._setEntryDoubleSide(st.entry, st.flipped);
    }

    this.onionCache.set(key, cacheCanvas);
    if (this.onionCache.size > MAX_ONION_CACHE) {
      const oldestKey = this.onionCache.keys().next().value;
      this.onionCache.delete(oldestKey);
    }
    return cacheCanvas;
  }

  _clearOnion() {
    if (!this.onionCtx || !this.onionCanvas) return;
    this.onionCtx.clearRect(0, 0, this.onionCanvas.width, this.onionCanvas.height);
  }

  _renderOnionSkin(project, frameIndex, showOnion) {
    if (!this.onionCtx || !this.onionCanvas) return;
    this._clearOnion();
    if (!showOnion || !project?.frames?.length) return;

    const onion = project?.stage?.onion || {};
    const beforeCount = Math.max(0, Math.min(3, Math.round(onion.before ?? 1)));
    const afterCount = Math.max(0, Math.min(2, Math.round(onion.after ?? 0)));
    const baseOpacity = Math.max(0.05, Math.min(0.85, onion.opacity ?? 0.35));
    if (beforeCount === 0 && afterCount === 0) return;

    const w = this.onionCanvas.width;
    const h = this.onionCanvas.height;
    if (this.onionScratch.width !== w || this.onionScratch.height !== h) {
      this.onionScratch.width = w;
      this.onionScratch.height = h;
    }

    const totalFrames = project.frames.length;
    const boilEnabled = Boolean(project.stage?.boil);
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
  }

  applyFrame(project, frameIndex, {
    nextIndex = frameIndex,
    tweenT = 0,
    boilFrame = frameIndex,
    showOnion = false
  } = {}) {
    if (this.disposed || !project) return;
    this.lastProject = project;
    const frames = project.frames || [];
    const safeIdx = Math.max(0, Math.min(Math.max(0, frames.length - 1), frameIndex));
    this.lastFrameIndex = safeIdx;
    this.lastBoilFrame = boilFrame;

    this.syncStage(project, safeIdx);
    this.syncCast(project.cast);

    const camPose = interpolateCamera(frames, safeIdx, nextIndex, tweenT);
    this.lastCamPose = camPose;
    if (this.setBundle?.baseCamera) {
      applyCameraPose(this.camera, this.setBundle.baseCamera, camPose);
    }

    // Capture onion skin before final main-frame render so webglCanvas ends with the current crisp frame.
    if (showOnion) {
      this._renderOnionSkin(project, safeIdx, true);
    } else {
      this._clearOnion();
    }

    const frame = frames[safeIdx];
    const fps = project.stage?.fps || 12;
    this.setBundle?.update(safeIdx / fps, boilFrame);

    this._applyPosesForFrame(project, safeIdx, nextIndex, tweenT);

    if (project.stage?.boil) {
      kit.boil(boilFrame);
    } else {
      kit.boil(0);
    }

    this.behindPlane?.redraw(frame, this.bgImage, project.stage.width, project.stage.height);

    this.renderer.shadowMap.needsUpdate = true;
    this.renderer.setClearColor(0x000000, 1);
    if (this.lens) {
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
      showOnion: false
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
      showOnion: false
    });
    return this.captureThumbnail(width, height);
  }

  invalidateOnionCache(frameIndex = null) {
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

  _clientToNdc(clientX, clientY) {
    const rect = this.webglCanvas.getBoundingClientRect();
    const w = Math.max(1, rect.width);
    const h = Math.max(1, rect.height);
    const x = ((clientX - rect.left) / w) * 2 - 1;
    const y = -(((clientY - rect.top) / h) * 2 - 1);
    return { x, y, rect };
  }

  pickActorAtClient(clientX, clientY) {
    if (this.disposed || !this.actorEntries.size) return null;
    this.camera.updateMatrixWorld();
    const { x, y } = this._clientToNdc(clientX, clientY);
    this.raycaster.setFromCamera(new THREE.Vector2(x, y), this.camera);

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

    const localVec = hit.point.clone();
    entry.doodle.hull.worldToLocal(localVec);
    const localPoint = [localVec.x, localVec.y + (entry.doodle.foot ?? 0), localVec.z];

    let hitNormal = [0, 0, 1];
    if (hit.face?.normal) {
      const n = hit.face.normal.clone().normalize();
      hitNormal = [n.x, n.y, n.z];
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

  clientToStagePlane(clientX, clientY, zPlane = 0) {
    this.camera.updateMatrixWorld();
    const { x, y } = this._clientToNdc(clientX, clientY);
    this.raycaster.setFromCamera(new THREE.Vector2(x, y), this.camera);
    const plane = new THREE.Plane(new THREE.Vector3(0, 0, 1), -zPlane);
    const target = new THREE.Vector3();
    const ok = this.raycaster.ray.intersectPlane(plane, target);
    if (!ok) return [0, 0];
    return [target.x, target.y];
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

  clientToBehindPixel(clientX, clientY) {
    const pw = this.behindPlane?.canvas?.width || this.lastProject?.stage?.width || 960;
    const ph = this.behindPlane?.canvas?.height || this.lastProject?.stage?.height || 540;
    if (this.behindPlane?.mesh) {
      this.camera.updateMatrixWorld();
      this.behindPlane.mesh.updateMatrixWorld(true);
      const { x, y } = this._clientToNdc(clientX, clientY);
      this.raycaster.setFromCamera(new THREE.Vector2(x, y), this.camera);
      const normal = new THREE.Vector3(0, 0, 1).applyQuaternion(this.behindPlane.mesh.quaternion).normalize();
      const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(normal, this.behindPlane.mesh.position);
      const hitPt = new THREE.Vector3();
      if (this.raycaster.ray.intersectPlane(plane, hitPt)) {
        this.behindPlane.mesh.worldToLocal(hitPt);
        const u = Math.max(0, Math.min(1, hitPt.x + 0.5));
        const v = Math.max(0, Math.min(1, 0.5 - hitPt.y));
        return [u * pw, v * ph];
      }
    }
    const rect = this.webglCanvas.getBoundingClientRect();
    const w = Math.max(1, rect.width);
    const h = Math.max(1, rect.height);
    const u = (clientX - rect.left) / w;
    const v = (clientY - rect.top) / h;
    return [u * pw, v * ph];
  }

  worldToCanvasCss(x, y, z = 0) {
    this.camera.updateMatrixWorld();
    const v = new THREE.Vector3(x, y, z).project(this.camera);
    const w = this.webglCanvas.clientWidth || this.cssWidth || 960;
    const h = this.webglCanvas.clientHeight || this.cssHeight || 540;
    return [
      ((v.x + 1) / 2) * w,
      ((1 - v.y) / 2) * h
    ];
  }

  projectActorBounds(actorId) {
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
    const w = 1 / Math.sqrt(Math.max(0.2, s));
    const left = (d.left ?? -0.5) * w;
    const right = (d.right ?? 0.5) * w;
    const h = (d.height ?? 1.2) * s;

    // Sample local bounding box corners in wrapper space (feet at y = 0)
    const corners = [
      [left, 0, -0.3],
      [right, 0, -0.3],
      [left, 0, 0.3],
      [right, 0, 0.3],
      [left, h, -0.3],
      [right, h, -0.3],
      [left, h, 0.3],
      [right, h, 0.3]
    ];

    const worldPt = new THREE.Vector3();
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    for (const [cx, cy, cz] of corners) {
      worldPt.set(cx, cy, cz).applyMatrix4(entry.wrapper.matrixWorld);
      const [sx, sy] = this.worldToCanvasCss(worldPt.x, worldPt.y, worldPt.z);
      if (sx < x0) x0 = sx;
      if (sx > x1) x1 = sx;
      if (sy < y0) y0 = sy;
      if (sy > y1) y1 = sy;
    }

    if (!Number.isFinite(x0)) return null;
    const footWorld = new THREE.Vector3(0, 0, 0).applyMatrix4(entry.wrapper.matrixWorld);
    const topWorld = new THREE.Vector3(0, h, 0).applyMatrix4(entry.wrapper.matrixWorld);
    const [footX, footY] = this.worldToCanvasCss(footWorld.x, footWorld.y, footWorld.z);
    const [, topY] = this.worldToCanvasCss(topWorld.x, topWorld.y, topWorld.z);

    return {
      x0,
      y0,
      x1,
      y1,
      cx: footX,
      cy: (y0 + y1) / 2,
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
