import { drawCaptionsOnCanvas, computeCaptionLayout } from './stage-engine.js';

export const HANDLE_KINDS = ['move', 'squash', 'lean', 'sway', 'turn', 'step'];

const HANDLE_LABELS = {
  move: 'Move',
  squash: 'Squash / Bend',
  lean: 'Tilt',
  turn: 'Turn 3D',
  sway: 'Wave / Sway',
  step: 'Walk step'
};

const HANDLE_STYLES = {
  move: { color: '#f97316', radius: 10, hitRadius: 18 },
  squash: { color: '#2563eb', radius: 9, hitRadius: 17 },
  lean: { color: '#0284c7', radius: 8, hitRadius: 17 },
  sway: { color: '#16a34a', radius: 9, hitRadius: 17 },
  turn: { color: '#7c3aed', radius: 9, hitRadius: 17 },
  step: { color: '#d97706', radius: 9, hitRadius: 17 }
};

function getHandlePositions(bounds) {
  if (!bounds || !bounds.visible) return {};
  const cx = bounds.cx;
  const cy = bounds.cy;
  const topY = bounds.topY;
  const footY = bounds.footY;
  const rightX = Math.max(bounds.x1, cx + 24) + 18;
  const leftX = Math.min(bounds.x0, cx - 24) - 18;
  const out = {
    move: [cx, footY],
    squash: [cx, topY - 4],
    lean: [cx, topY - 34],
    sway: [rightX, cy],
    turn: [leftX, cy]
  };
  if (bounds.hasLegs) {
    out.step = [cx + Math.max(28, (bounds.x1 - bounds.x0) * 0.28), footY - 4];
  }
  return out;
}

function formatReadout(handle, pose) {
  if (!handle || !pose) return '';
  switch (handle) {
    case 'move':
      return `Move  ${(pose.x ?? 0).toFixed(2)}, ${(pose.y ?? 0).toFixed(2)}`;
    case 'squash':
      return `Squash  ${(pose.squash ?? 1).toFixed(2)}`;
    case 'lean':
      return `Lean  ${Math.round(((pose.lean ?? 0) * 180) / Math.PI)}°`;
    case 'sway':
      return `Sway  ${(pose.sway ?? 0).toFixed(2)}`;
    case 'turn':
      return `Turn  ${Math.round(((pose.turn ?? 0) * 180) / Math.PI)}°`;
    case 'step':
      return `Step  ${(pose.step ?? 0).toFixed(2)}`;
    default:
      return '';
  }
}

function drawRoundedRect(ctx, x, y, w, h, r) {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

function drawPill(ctx, text, cx, y, bg = 'rgba(24, 24, 30, 0.86)', fg = '#ffffff') {
  if (!text) return;
  ctx.save();
  ctx.font = '600 12px system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
  const metrics = ctx.measureText(text);
  const padX = 11;
  const h = 24;
  const w = Math.ceil(metrics.width + padX * 2);
  const x = cx - w / 2;
  drawRoundedRect(ctx, x, y - h / 2, w, h, h / 2);
  ctx.fillStyle = bg;
  ctx.fill();
  ctx.fillStyle = fg;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, cx, y + 0.5);
  ctx.restore();
}

function drawStrokePreview(ctx, stroke, isLive = false) {
  const pts = stroke?.points;
  if (!Array.isArray(pts) || pts.length === 0) return;

  const color = stroke.color || '#db3f28';
  const width = Math.max(2, stroke.width || 6);

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  const trace = () => {
    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    if (pts.length === 1) {
      ctx.lineTo(pts[0][0] + 0.1, pts[0][1]);
    } else if (pts.length === 2) {
      ctx.lineTo(pts[1][0], pts[1][1]);
    } else {
      for (let i = 1; i < pts.length - 1; i++) {
        const mx = (pts[i][0] + pts[i + 1][0]) / 2;
        const my = (pts[i][1] + pts[i + 1][1]) / 2;
        ctx.quadraticCurveTo(pts[i][0], pts[i][1], mx, my);
      }
      const last = pts[pts.length - 1];
      ctx.lineTo(last[0], last[1]);
    }
  };

  // Soft outer halo for crayon visibility against any backdrop
  trace();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.55)';
  ctx.lineWidth = width + 4;
  ctx.stroke();

  // Main ink stroke
  trace();
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.globalAlpha = isLive ? 0.92 : 0.78;
  ctx.stroke();

  // Subtle dashed crayon texture pass
  trace();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.25)';
  ctx.lineWidth = Math.max(1, width * 0.45);
  ctx.setLineDash([4, 6]);
  ctx.stroke();

  ctx.restore();
}

function drawLivePull(ctx, livePull) {
  const pts = livePull?.points;
  if (!Array.isArray(pts) || pts.length < 2) return;
  const color = livePull.color || '#db3f28';

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // Elastic guide line
  ctx.beginPath();
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) {
    ctx.lineTo(pts[i][0], pts[i][1]);
  }
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.8)';
  ctx.lineWidth = 14;
  ctx.stroke();

  ctx.strokeStyle = color;
  ctx.lineWidth = 10;
  ctx.globalAlpha = 0.75;
  ctx.stroke();

  ctx.setLineDash([6, 6]);
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 2;
  ctx.stroke();

  // Tip knob
  const last = pts[pts.length - 1];
  ctx.setLineDash([]);
  ctx.globalAlpha = 1;
  ctx.beginPath();
  ctx.arc(last[0], last[1], 7, 0, Math.PI * 2);
  ctx.fillStyle = color;
  ctx.fill();
  ctx.lineWidth = 2.5;
  ctx.strokeStyle = '#ffffff';
  ctx.stroke();

  ctx.restore();
}

function drawBehindCursor(ctx, cursor) {
  if (!cursor) return;
  const { x, y, size = 14, tool = 'brush', color = '#2e2b30' } = cursor;
  const r = Math.max(3, size / 2);

  ctx.save();
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  if (tool === 'eraser') {
    ctx.fillStyle = 'rgba(255, 255, 255, 0.35)';
    ctx.fill();
    ctx.strokeStyle = '#1f2937';
    ctx.lineWidth = 1.5;
    ctx.setLineDash([4, 3]);
    ctx.stroke();
  } else {
    ctx.fillStyle = color;
    ctx.globalAlpha = 0.25;
    ctx.fill();
    ctx.globalAlpha = 0.9;
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2.5;
    ctx.stroke();
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.25;
    ctx.stroke();
  }
  ctx.restore();
}

function drawHandle(ctx, kind, x, y, isActive, isHover) {
  const style = HANDLE_STYLES[kind];
  if (!style) return;
  const scale = isActive ? 1.25 : isHover ? 1.12 : 1;
  const r = style.radius * scale;

  ctx.save();
  // Lightweight flat offset shadow avoids expensive per-handle WebKit shadowBlur passes at 2x DPR
  ctx.fillStyle = isActive ? 'rgba(0, 0, 0, 0.24)' : 'rgba(0, 0, 0, 0.16)';
  const shY = y + (isActive ? 2.5 : 2);
  if (kind === 'turn') {
    const dr = r * 1.15 + 1;
    ctx.beginPath();
    ctx.moveTo(x, shY - dr);
    ctx.lineTo(x + dr, shY);
    ctx.lineTo(x, shY + dr);
    ctx.lineTo(x - dr, shY);
    ctx.closePath();
    ctx.fill();
  } else {
    ctx.beginPath();
    ctx.arc(x, shY, r + 1, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.fillStyle = style.color;
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = isActive ? 3 : 2.25;

  if (kind === 'turn') {
    ctx.beginPath();
    ctx.moveTo(x, y - r * 1.15);
    ctx.lineTo(x + r * 1.15, y);
    ctx.lineTo(x, y + r * 1.15);
    ctx.lineTo(x - r * 1.15, y);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  } else {
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }

  // Crisp inner glyph for kid-friendly readability
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.92)';
  ctx.lineWidth = 1.5;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  if (kind === 'move') {
    ctx.beginPath();
    ctx.moveTo(x - 4, y);
    ctx.lineTo(x + 4, y);
    ctx.moveTo(x, y - 4);
    ctx.lineTo(x, y + 4);
    ctx.stroke();
  } else if (kind === 'squash') {
    ctx.beginPath();
    ctx.moveTo(x, y - 4);
    ctx.lineTo(x, y + 4);
    ctx.moveTo(x - 2.5, y - 1.8);
    ctx.lineTo(x, y - 4);
    ctx.lineTo(x + 2.5, y - 1.8);
    ctx.stroke();
  } else if (kind === 'lean') {
    ctx.beginPath();
    ctx.arc(x, y + 1, 3.8, Math.PI * 1.15, Math.PI * 1.85);
    ctx.stroke();
  } else if (kind === 'sway') {
    ctx.beginPath();
    ctx.moveTo(x - 3.5, y + 1);
    ctx.quadraticCurveTo(x, y - 3.5, x + 3.5, y + 1);
    ctx.stroke();
  } else if (kind === 'turn') {
    ctx.beginPath();
    ctx.arc(x, y, 3.2, -0.4, Math.PI * 1.3);
    ctx.stroke();
  } else if (kind === 'step') {
    ctx.beginPath();
    ctx.moveTo(x - 3, y - 2.5);
    ctx.lineTo(x - 1, y + 2.5);
    ctx.lineTo(x + 3.2, y + 2.5);
    ctx.stroke();
  }

  ctx.restore();
}

function drawMotionPath(ctx, motionPath) {
  const pts = motionPath?.points;
  if (!Array.isArray(pts) || pts.length < 2) return;

  ctx.save();
  ctx.beginPath();
  ctx.moveTo(pts[0].sx, pts[0].sy);
  for (let i = 1; i < pts.length; i++) {
    ctx.lineTo(pts[i].sx, pts[i].sy);
  }
  ctx.strokeStyle = 'rgba(37, 99, 235, 0.5)';
  ctx.lineWidth = 2;
  ctx.setLineDash([5, 5]);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.stroke();
  ctx.setLineDash([]);

  for (const pt of pts) {
    if (!pt.isKey) continue;
    const isCur = Boolean(pt.isCurrent);
    ctx.beginPath();
    ctx.arc(pt.sx, pt.sy, isCur ? 5 : 3.8, 0, Math.PI * 2);
    ctx.fillStyle = isCur ? 'rgba(37, 99, 235, 0.2)' : '#ffffff';
    ctx.fill();
    ctx.strokeStyle = '#2563eb';
    ctx.lineWidth = isCur ? 2.4 : 1.8;
    ctx.stroke();
  }
  ctx.restore();
}

const PIPE_PALETTES = {
  bone: {
    shadow: '#047857',
    base: '#10b981',
    light: '#6ee7b7',
    tip: '#a7f3d0'
  },
  pull: {
    shadow: '#c2410c',
    base: '#f59e0b',
    light: '#fde047',
    tip: '#fef08a'
  },
  piece: {
    shadow: '#6d28d9',
    base: '#a855f7',
    light: '#d8b4fe',
    tip: '#ede9fe'
  },
  spine: {
    shadow: '#0369a1',
    base: '#38bdf8',
    light: '#bae6fd',
    tip: '#e0f2fe'
  },
  head: {
    shadow: '#0369a1',
    base: '#38bdf8',
    light: '#bae6fd',
    tip: '#e0f2fe'
  }
};

const BONE_COLORS = {
  spine: PIPE_PALETTES.spine.base,
  head: PIPE_PALETTES.head.base,
  pull: PIPE_PALETTES.pull.base,
  piece: PIPE_PALETTES.piece.base,
  bone: PIPE_PALETTES.bone.base
};

// Reusable scratch buffers for zero-churn arc-length spline resampling (<0.5ms/frame)
let _denseCap = 256;
let _denseX = new Float32Array(_denseCap);
let _denseY = new Float32Array(_denseCap);
let _denseS = new Float32Array(_denseCap);

let _sampleCap = 256;
const _wireSamples = {
  x: new Float32Array(_sampleCap),
  y: new Float32Array(_sampleCap),
  tx: new Float32Array(_sampleCap),
  ty: new Float32Array(_sampleCap),
  nx: new Float32Array(_sampleCap),
  ny: new Float32Array(_sampleCap),
  s: new Float32Array(_sampleCap),
  u: new Float32Array(_sampleCap),
  count: 0,
  totalLen: 0
};

function ensureDenseCapacity(need) {
  if (need <= _denseCap) return;
  let next = _denseCap;
  while (next < need) next *= 2;
  const nx = new Float32Array(next);
  const ny = new Float32Array(next);
  const ns = new Float32Array(next);
  nx.set(_denseX);
  ny.set(_denseY);
  ns.set(_denseS);
  _denseX = nx;
  _denseY = ny;
  _denseS = ns;
  _denseCap = next;
}

function ensureSampleCapacity(need) {
  if (need <= _sampleCap) return;
  let next = _sampleCap;
  while (next < need) next *= 2;
  _wireSamples.x = new Float32Array(next);
  _wireSamples.y = new Float32Array(next);
  _wireSamples.tx = new Float32Array(next);
  _wireSamples.ty = new Float32Array(next);
  _wireSamples.nx = new Float32Array(next);
  _wireSamples.ny = new Float32Array(next);
  _wireSamples.s = new Float32Array(next);
  _wireSamples.u = new Float32Array(next);
  _sampleCap = next;
}

function bristleHash(k, salt) {
  const v = Math.sin(k * 12.9898 + salt * 78.233) * 43758.5453;
  return v - Math.floor(v);
}

const BONE_HIT_RADIUS = 18;
const WIRE_SEG_HIT_RADIUS = 14;

function isBendableWire(kind) {
  return kind === 'pull' || kind === 'piece' || kind === 'bone';
}

function bonePriority(kind) {
  return isBendableWire(kind) ? 2 : 1;
}

function getBoneScreenNodes(b) {
  if (!b) return null;
  if (Array.isArray(b.screenNodes) && b.screenNodes.length >= 2) {
    const out = [];
    for (let i = 0; i < b.screenNodes.length; i++) {
      const p = b.screenNodes[i];
      if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y)) return null;
      out.push({ x: p.x, y: p.y });
    }
    return out;
  }
  if (
    Number.isFinite(b.x0) && Number.isFinite(b.y0) &&
    Number.isFinite(b.x1) && Number.isFinite(b.y1)
  ) {
    return [{ x: b.x0, y: b.y0 }, { x: b.x1, y: b.y1 }];
  }
  return null;
}

function getSplineSegmentBezier(nodes, i) {
  const n = nodes.length;
  const p0 = nodes[Math.max(0, i - 1)];
  const p1 = nodes[i];
  const p2 = nodes[i + 1];
  const p3 = nodes[Math.min(n - 1, i + 2)];
  const segLen = Math.hypot(p2.x - p1.x, p2.y - p1.y);
  const maxHandle = segLen * 0.45;

  let t1x = (p2.x - p0.x) / 6;
  let t1y = (p2.y - p0.y) / 6;
  const l1 = Math.hypot(t1x, t1y);
  if (l1 > maxHandle && l1 > 1e-6) {
    const k = maxHandle / l1;
    t1x *= k;
    t1y *= k;
  }

  let t2x = (p3.x - p1.x) / 6;
  let t2y = (p3.y - p1.y) / 6;
  const l2 = Math.hypot(t2x, t2y);
  if (l2 > maxHandle && l2 > 1e-6) {
    const k = maxHandle / l2;
    t2x *= k;
    t2y *= k;
  }

  return {
    p1x: p1.x, p1y: p1.y,
    c1x: p1.x + t1x, c1y: p1.y + t1y,
    c2x: p2.x - t2x, c2y: p2.y - t2y,
    p2x: p2.x, p2y: p2.y
  };
}

function evalCubicBezier(bez, u) {
  const m = 1 - u;
  const m2 = m * m;
  const u2 = u * u;
  const a = m2 * m;
  const b = 3 * m2 * u;
  const c = 3 * m * u2;
  const d = u2 * u;
  return [
    a * bez.p1x + b * bez.c1x + c * bez.c2x + d * bez.p2x,
    a * bez.p1y + b * bez.c1y + c * bez.c2y + d * bez.p2y
  ];
}

function traceWireSpline(ctx, nodes) {
  if (!nodes || nodes.length < 2) return;
  ctx.beginPath();
  ctx.moveTo(nodes[0].x, nodes[0].y);
  if (nodes.length === 2) {
    ctx.lineTo(nodes[1].x, nodes[1].y);
    return;
  }
  for (let i = 0; i < nodes.length - 1; i++) {
    const bez = getSplineSegmentBezier(nodes, i);
    ctx.bezierCurveTo(bez.c1x, bez.c1y, bez.c2x, bez.c2y, bez.p2x, bez.p2y);
  }
}

function sampleWireCurve(nodes, spacing = 3.0) {
  _wireSamples.count = 0;
  _wireSamples.totalLen = 0;
  if (!nodes || nodes.length < 2) return _wireSamples;

  const stepPx = Math.max(1.2, spacing);
  let denseCount = 0;
  let totalLen = 0;

  ensureDenseCapacity(4);
  _denseX[0] = nodes[0].x;
  _denseY[0] = nodes[0].y;
  _denseS[0] = 0;
  denseCount = 1;

  if (nodes.length === 2) {
    const dx = nodes[1].x - nodes[0].x;
    const dy = nodes[1].y - nodes[0].y;
    const len = Math.hypot(dx, dy);
    if (len < 1e-3) return _wireSamples;
    _denseX[1] = nodes[1].x;
    _denseY[1] = nodes[1].y;
    _denseS[1] = len;
    denseCount = 2;
    totalLen = len;
  } else {
    for (let i = 0; i < nodes.length - 1; i++) {
      const bez = getSplineSegmentBezier(nodes, i);
      const chord = Math.hypot(bez.p2x - bez.p1x, bez.p2y - bez.p1y);
      const subSteps = Math.max(8, Math.min(32, Math.ceil(chord / 4)));
      ensureDenseCapacity(denseCount + subSteps + 1);
      for (let st = 1; st <= subSteps; st++) {
        let px;
        let py;
        if (st === subSteps) {
          px = bez.p2x;
          py = bez.p2y;
        } else {
          const u = st / subSteps;
          const m = 1 - u;
          const m2 = m * m;
          const u2 = u * u;
          const a = m2 * m;
          const b = 3 * m2 * u;
          const c = 3 * m * u2;
          const d = u2 * u;
          px = a * bez.p1x + b * bez.c1x + c * bez.c2x + d * bez.p2x;
          py = a * bez.p1y + b * bez.c1y + c * bez.c2y + d * bez.p2y;
        }
        const segLen = Math.hypot(px - _denseX[denseCount - 1], py - _denseY[denseCount - 1]);
        if (segLen < 1e-4) continue;
        totalLen += segLen;
        _denseX[denseCount] = px;
        _denseY[denseCount] = py;
        _denseS[denseCount] = totalLen;
        denseCount++;
      }
    }
  }

  if (denseCount < 2 || totalLen < 1e-3) return _wireSamples;

  const baseCount = Math.floor(totalLen / stepPx) + 1;
  const needEndCap = totalLen - (baseCount - 1) * stepPx > stepPx * 0.35;
  const outCount = Math.max(2, baseCount + (needEndCap ? 1 : 0));
  ensureSampleCapacity(outCount);

  const sxArr = _wireSamples.x;
  const syArr = _wireSamples.y;
  const txArr = _wireSamples.tx;
  const tyArr = _wireSamples.ty;
  const nxArr = _wireSamples.nx;
  const nyArr = _wireSamples.ny;
  const sArr = _wireSamples.s;
  const uArr = _wireSamples.u;

  const invTotal = 1 / totalLen;
  let di = 0;

  for (let k = 0; k < outCount; k++) {
    const targetS = (k === outCount - 1 && (needEndCap || outCount === 2))
      ? totalLen
      : Math.min(totalLen, k * stepPx);
    while (di < denseCount - 2 && _denseS[di + 1] < targetS) {
      di++;
    }
    const s0 = _denseS[di];
    const s1 = _denseS[di + 1];
    const span = s1 - s0;
    const f = span > 1e-6 ? Math.max(0, Math.min(1, (targetS - s0) / span)) : 0;
    sxArr[k] = _denseX[di] + (_denseX[di + 1] - _denseX[di]) * f;
    syArr[k] = _denseY[di] + (_denseY[di + 1] - _denseY[di]) * f;
    sArr[k] = targetS;
    uArr[k] = targetS * invTotal;
  }

  let lastTx = 1;
  let lastTy = 0;
  for (let k = 0; k < outCount; k++) {
    const i0 = k === 0 ? 0 : k - 1;
    const i1 = k === outCount - 1 ? outCount - 1 : k + 1;
    const dx = sxArr[i1] - sxArr[i0];
    const dy = syArr[i1] - syArr[i0];
    const d = Math.hypot(dx, dy);
    if (d > 1e-5) {
      lastTx = dx / d;
      lastTy = dy / d;
    }
    txArr[k] = lastTx;
    tyArr[k] = lastTy;
    nxArr[k] = -lastTy;
    nyArr[k] = lastTx;
  }

  _wireSamples.count = outCount;
  _wireSamples.totalLen = totalLen;
  return _wireSamples;
}

function hitTestBeadPass(sx, sy, bones, tightOnly) {
  let best = null;
  let bestPrio = -1;
  let bestDist = Infinity;

  for (let i = 0; i < bones.length; i++) {
    const b = bones[i];
    const nodes = getBoneScreenNodes(b);
    if (!nodes) continue;
    const bendable = isBendableWire(b.kind);
    if (tightOnly && !bendable) continue;
    const prio = bonePriority(b.kind);
    const lastIdx = nodes.length - 1;
    for (let m = 1; m <= lastIdx; m++) {
      const p = nodes[m];
      let hitR = BONE_HIT_RADIUS;
      if (tightOnly) {
        const lenPrev = Math.hypot(p.x - nodes[m - 1].x, p.y - nodes[m - 1].y);
        if (m === lastIdx) {
          hitR = Math.min(13, lenPrev * 0.38);
        } else {
          const lenNext = Math.hypot(nodes[m + 1].x - p.x, nodes[m + 1].y - p.y);
          hitR = Math.min(10.5, Math.min(lenPrev, lenNext) * 0.32);
        }
      }
      const dist = Math.hypot(sx - p.x, sy - p.y);
      if (dist > hitR) continue;
      // Tiny tie-break favors tip bead when two beads sit right on top of each other
      const effDist = m === lastIdx ? dist - 0.5 : dist;
      if (prio > bestPrio || (prio === bestPrio && effDist < bestDist)) {
        bestPrio = prio;
        bestDist = effDist;
        best = {
          ...b,
          nodeIndex: m,
          segmentIndex: m - 1,
          segmentT: 1,
          hitKind: 'bead',
          hx: p.x,
          hy: p.y
        };
      }
    }
  }
  return best;
}

export function hitTestBone(sx, sy, skeleton) {
  const bones = skeleton?.bones;
  if (!Array.isArray(bones) || !bones.length) return null;

  // Pass 1: tight direct bead hit for bendable wires so adjacent beads (~31px apart) leave room to grab the wire between them
  const tightBeadHit = hitTestBeadPass(sx, sy, bones, true);
  if (tightBeadHit) return tightBeadHit;

  // Pass 2: spline segment hit across all bendable wires so kids can grab & bend ANYWHERE between beads
  let bestSegDist = Infinity;
  let bestSegHit = null;
  const SUB_STEPS = 4;

  for (let i = 0; i < bones.length; i++) {
    const b = bones[i];
    if (!isBendableWire(b?.kind)) continue;
    const nodes = getBoneScreenNodes(b);
    if (!nodes) continue;

    for (let j = 0; j < nodes.length - 1; j++) {
      if (nodes.length === 2) {
        const ax = nodes[0].x;
        const ay = nodes[0].y;
        const vx = nodes[1].x - ax;
        const vy = nodes[1].y - ay;
        const len2 = vx * vx + vy * vy;
        const rawT = len2 > 1e-6 ? ((sx - ax) * vx + (sy - ay) * vy) / len2 : 0.5;
        const t = Math.max(0.08, Math.min(1, rawT));
        const hx = ax + vx * t;
        const hy = ay + vy * t;
        const dist = Math.hypot(sx - hx, sy - hy);
        if (dist <= WIRE_SEG_HIT_RADIUS && dist < bestSegDist) {
          bestSegDist = dist;
          bestSegHit = {
            ...b,
            nodeIndex: -1,
            segmentIndex: j,
            segmentT: t,
            hitKind: 'wire',
            hx,
            hy
          };
        }
        continue;
      }

      const bez = getSplineSegmentBezier(nodes, j);
      let prevX = bez.p1x;
      let prevY = bez.p1y;
      for (let s = 1; s <= SUB_STEPS; s++) {
        const u0 = (s - 1) / SUB_STEPS;
        const u1 = s / SUB_STEPS;
        const [curX, curY] = s === SUB_STEPS ? [bez.p2x, bez.p2y] : evalCubicBezier(bez, u1);
        const vx = curX - prevX;
        const vy = curY - prevY;
        const len2 = vx * vx + vy * vy;
        const localT = len2 > 1e-6 ? Math.max(0, Math.min(1, ((sx - prevX) * vx + (sy - prevY) * vy) / len2)) : 0;
        const u = u0 + (u1 - u0) * localT;
        const clampedU = j === 0 ? Math.max(0.08, u) : u;
        const [hx, hy] = clampedU === u ? [prevX + vx * localT, prevY + vy * localT] : evalCubicBezier(bez, clampedU);
        const dist = Math.hypot(sx - hx, sy - hy);
        if (dist <= WIRE_SEG_HIT_RADIUS && dist < bestSegDist) {
          bestSegDist = dist;
          bestSegHit = {
            ...b,
            nodeIndex: -1,
            segmentIndex: j,
            segmentT: clampedU,
            hitKind: 'wire',
            hx,
            hy
          };
        }
        prevX = curX;
        prevY = curY;
      }
    }
  }
  if (bestSegHit) return bestSegHit;

  // Pass 3: generous outer bead fallback (18px) for near-misses past tip beads and spine/head beads
  return hitTestBeadPass(sx, sy, bones, false);
}

function formatBoneAngleDeg(rad) {
  const deg = Math.round(((Number(rad) || 0) * 180) / Math.PI);
  if (deg === 0) return '0°';
  return deg > 0 ? `+${deg}°` : `${deg}°`;
}

function clampPillPos(x, y, cssW, cssH, padX = 48, padY = 18) {
  return [
    Math.max(padX, Math.min(Math.max(padX, cssW - padX), x)),
    Math.max(padY, Math.min(Math.max(padY, cssH - padY), y))
  ];
}

function evalNodeCurvePoint(nodes, segIndex, segT) {
  if (!nodes || nodes.length < 2) return null;
  const j = Math.max(0, Math.min(nodes.length - 2, segIndex | 0));
  const u = Math.max(0, Math.min(1, Number(segT) || 0));
  if (nodes.length === 2) {
    return [
      nodes[0].x + (nodes[1].x - nodes[0].x) * u,
      nodes[0].y + (nodes[1].y - nodes[0].y) * u
    ];
  }
  return evalCubicBezier(getSplineSegmentBezier(nodes, j), u);
}

function drawPinchRing(ctx, x, y, color, isActive) {
  const r = isActive ? 5.6 : 4.8;
  ctx.save();
  // Dark contrast outer halo
  ctx.beginPath();
  ctx.arc(x, y, r + 1.1, 0, Math.PI * 2);
  ctx.strokeStyle = 'rgba(15, 23, 42, 0.62)';
  ctx.lineWidth = 2.0;
  ctx.stroke();

  // Translucent tactile pinch ring
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fillStyle = isActive ? 'rgba(255, 255, 255, 0.44)' : 'rgba(255, 255, 255, 0.3)';
  ctx.fill();
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = isActive ? 1.8 : 1.5;
  ctx.stroke();

  // Center wire tint dot
  ctx.beginPath();
  ctx.arc(x, y, isActive ? 2.1 : 1.7, 0, Math.PI * 2);
  ctx.fillStyle = color;
  ctx.fill();
  ctx.restore();
}

function drawRootMetalPin(ctx, x, y, bendable) {
  const r = bendable ? 2.6 : 2.2;
  ctx.beginPath();
  ctx.arc(x, y, r + 0.85, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(15, 23, 42, 0.46)';
  ctx.fill();

  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fillStyle = '#1e293b';
  ctx.fill();
  ctx.strokeStyle = '#e2e8f0';
  ctx.lineWidth = 1.25;
  ctx.stroke();

  // Tiny metallic catchlight on the twisted eye-loop
  ctx.beginPath();
  ctx.arc(x - 0.7, y - 0.7, 0.65, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.88)';
  ctx.fill();
}

function drawPipeCleaner(ctx, nodes, samples, palette, { bendable = true, isActive = false, isHover = false, isDraft = false } = {}) {
  const count = samples?.count || 0;
  if (count < 2) return;

  const hot = isActive || isHover;
  const totalLen = samples.totalLen;
  const sxArr = samples.x;
  const syArr = samples.y;
  const txArr = samples.tx;
  const tyArr = samples.ty;
  const nxArr = samples.nx;
  const nyArr = samples.ny;
  const sArr = samples.s;

  const baseHalfLen = bendable ? (hot ? 4.7 : 3.8) : (hot ? 3.2 : 2.5);
  const taperZone = bendable ? 4.5 : 3.5;
  const halfPi = Math.PI * 0.5;
  const twistFreq = 0.62;
  const spacingEst = bendable ? 1.8 : 2.1;

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.setLineDash([]);
  if (isDraft) {
    ctx.globalAlpha = 0.88;
  } else if (!bendable && !hot) {
    ctx.globalAlpha = 0.72;
  }

  // Pass A — Soft dark contrast silhouette backing (flat strokes, ZERO shadowBlur)
  ctx.save();
  ctx.translate(0, 0.8);
  traceWireSpline(ctx, nodes);
  ctx.strokeStyle = 'rgba(15, 23, 42, 0.30)';
  ctx.lineWidth = bendable ? (hot ? 4.0 : 3.3) : (hot ? 2.8 : 2.2);
  ctx.stroke();
  ctx.restore();

  ctx.beginPath();
  for (let k = 0; k < count; k++) {
    const sx = sxArr[k];
    const sy = syArr[k] + 0.8;
    const tx = txArr[k];
    const ty = tyArr[k];
    const nx = nxArr[k];
    const ny = nyArr[k];
    const s = sArr[k];

    const dEnd = Math.min(s, totalLen - s);
    const endTaper = dEnd < taperZone ? (0.35 + 0.65 * Math.sin((dEnd / taperZone) * halfPi)) : 1;
    let endFan = 0;
    if (s < taperZone) endFan = -0.34 * (1 - s / taperZone);
    else if (totalLen - s < taperZone) endFan = 0.34 * (1 - (totalLen - s) / taperZone);

    const spiralL = 0.5 + 0.5 * Math.sin(s * twistFreq);

    for (let si = 0; si < 2; si++) {
      const side = si === 0 ? 1 : -1;
      const spiral = si === 0 ? spiralL : (1 - spiralL);
      const hLen = bristleHash(k, side * 1.7 + 3.1);
      const hAng = bristleHash(k, side * 2.9 + 7.3);
      const lean = (hAng - 0.5) * 0.56 + endFan;
      const c = Math.cos(lean);
      const sn = Math.sin(lean);
      const dx = side * nx * c + tx * sn;
      const dy = side * ny * c + ty * sn;
      const len = baseHalfLen * endTaper * (0.82 + 0.26 * spiral) * (0.90 + 0.20 * hLen) + 0.3;
      ctx.moveTo(sx, sy);
      ctx.lineTo(sx + dx * len, sy + dy * len);
    }
  }
  ctx.strokeStyle = 'rgba(15, 23, 42, 0.34)';
  ctx.lineWidth = bendable ? 1.35 : 1.1;
  ctx.stroke();

  // Pass B — Dense velvety shadow bed & crisscrossed deep-tone bristles
  traceWireSpline(ctx, nodes);
  ctx.strokeStyle = palette.shadow;
  ctx.lineWidth = bendable ? (hot ? 3.5 : 2.9) : (hot ? 2.4 : 1.9);
  ctx.stroke();

  ctx.beginPath();
  for (let k = 0; k < count; k++) {
    const sx = sxArr[k];
    const sy = syArr[k];
    const tx = txArr[k];
    const ty = tyArr[k];
    const nx = nxArr[k];
    const ny = nyArr[k];
    const s = sArr[k];

    const dEnd = Math.min(s, totalLen - s);
    const endTaper = dEnd < taperZone ? (0.35 + 0.65 * Math.sin((dEnd / taperZone) * halfPi)) : 1;
    let endFan = 0;
    if (s < taperZone) endFan = -0.36 * (1 - s / taperZone);
    else if (totalLen - s < taperZone) endFan = 0.36 * (1 - (totalLen - s) / taperZone);

    const spiralL = 0.5 + 0.5 * Math.sin(s * twistFreq);

    for (let si = 0; si < 2; si++) {
      const side = si === 0 ? 1 : -1;
      const spiral = si === 0 ? spiralL : (1 - spiralL);
      const hLen = bristleHash(k, side * 4.3 + 11.7);
      const hAng = bristleHash(k, side * 5.9 + 19.3);
      const lean = (hAng - 0.5) * 0.64 + endFan;
      const c = Math.cos(lean);
      const sn = Math.sin(lean);
      const dx = side * nx * c + tx * sn;
      const dy = side * ny * c + ty * sn;
      const len = baseHalfLen * endTaper * (0.90 + 0.16 * (1 - spiral)) * (0.88 + 0.24 * hLen);
      const ox = sx - side * nx * 0.3;
      const oy = sy - side * ny * 0.3;
      ctx.moveTo(ox, oy);
      ctx.lineTo(sx + dx * len, sy + dy * len);
    }
  }
  ctx.strokeStyle = palette.shadow;
  ctx.lineWidth = bendable ? 1.15 : 0.92;
  ctx.stroke();

  // Pass C — Main rich chenille plush fuzz (organically offset along tangent for velvety fullness)
  traceWireSpline(ctx, nodes);
  ctx.strokeStyle = palette.base;
  ctx.lineWidth = bendable ? (hot ? 2.6 : 2.1) : (hot ? 1.8 : 1.4);
  ctx.stroke();

  ctx.beginPath();
  for (let k = 0; k < count; k++) {
    const tx = txArr[k];
    const ty = tyArr[k];
    const nx = nxArr[k];
    const ny = nyArr[k];
    const s = sArr[k];
    const hShift = bristleHash(k, 13.7);
    const tShift = (k > 0 && k < count - 1) ? ((hShift - 0.5) * spacingEst * 0.9) : 0;
    const sx = sxArr[k] + tx * tShift;
    const sy = syArr[k] + ty * tShift;

    const dEnd = Math.min(s, totalLen - s);
    const endTaper = dEnd < taperZone ? (0.35 + 0.65 * Math.sin((dEnd / taperZone) * halfPi)) : 1;
    let endFan = 0;
    if (s < taperZone) endFan = -0.34 * (1 - s / taperZone);
    else if (totalLen - s < taperZone) endFan = 0.34 * (1 - (totalLen - s) / taperZone);

    const spiralL = 0.5 + 0.5 * Math.sin(s * twistFreq);

    for (let si = 0; si < 2; si++) {
      const side = si === 0 ? 1 : -1;
      const spiral = si === 0 ? spiralL : (1 - spiralL);
      const hLen = bristleHash(k, side * 1.7 + 3.1);
      const hAng = bristleHash(k, side * 2.9 + 7.3);
      const lean = (hAng - 0.5) * 0.56 + endFan;
      const c = Math.cos(lean);
      const sn = Math.sin(lean);
      const dx = side * nx * c + tx * sn;
      const dy = side * ny * c + ty * sn;
      const len = baseHalfLen * endTaper * (0.78 + 0.30 * spiral) * (0.88 + 0.24 * hLen);
      const ox = sx - side * nx * 0.25;
      const oy = sy - side * ny * 0.25;
      ctx.moveTo(ox, oy);
      ctx.lineTo(sx + dx * len, sy + dy * len);
    }
  }
  ctx.strokeStyle = palette.base;
  ctx.lineWidth = bendable ? 1.2 : 0.96;
  ctx.stroke();

  // Pass D1 — Outer twisted spiral highlight tufts catching studio light (anti-phase L/R helix)
  ctx.beginPath();
  for (let k = 0; k < count; k++) {
    const sx = sxArr[k];
    const sy = syArr[k];
    const tx = txArr[k];
    const ty = tyArr[k];
    const nx = nxArr[k];
    const ny = nyArr[k];
    const s = sArr[k];

    const dEnd = Math.min(s, totalLen - s);
    const endTaper = dEnd < taperZone ? (0.35 + 0.65 * Math.sin((dEnd / taperZone) * halfPi)) : 1;
    let endFan = 0;
    if (s < taperZone) endFan = -0.30 * (1 - s / taperZone);
    else if (totalLen - s < taperZone) endFan = 0.30 * (1 - (totalLen - s) / taperZone);

    const spiralL = 0.5 + 0.5 * Math.sin(s * twistFreq);

    for (let si = 0; si < 2; si++) {
      const side = si === 0 ? 1 : -1;
      const spiral = si === 0 ? spiralL : (1 - spiralL);
      if (spiral <= 0.22) continue;
      const ridge = (spiral - 0.22) / 0.78;
      const hLen = bristleHash(k, side * 6.7 + 23.9);
      const hAng = bristleHash(k, side * 8.1 + 31.3);
      const lean = 0.24 * side + (hAng - 0.5) * 0.30 + endFan;
      const c = Math.cos(lean);
      const sn = Math.sin(lean);
      const dx = side * nx * c + tx * sn;
      const dy = side * ny * c + ty * sn;
      const r0 = 0.45;
      const len = baseHalfLen * endTaper * (0.42 + 0.62 * ridge) * (0.90 + 0.18 * hLen);
      ctx.moveTo(sx + dx * r0, sy + dy * r0);
      ctx.lineTo(sx + dx * len, sy + dy * len);
    }
  }
  ctx.strokeStyle = palette.light;
  ctx.lineWidth = bendable ? 0.95 : 0.76;
  ctx.stroke();

  // Pass E — Recessed twisted metallic silver wire core peeking through the exact center spline
  traceWireSpline(ctx, nodes);
  ctx.strokeStyle = 'rgba(30, 41, 59, 0.56)';
  ctx.lineWidth = bendable ? 1.15 : 0.9;
  ctx.stroke();

  traceWireSpline(ctx, nodes);
  ctx.strokeStyle = 'rgba(226, 232, 240, 0.86)';
  ctx.lineWidth = bendable ? 0.72 : 0.58;
  ctx.stroke();

  traceWireSpline(ctx, nodes);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.88)';
  ctx.lineWidth = bendable ? 0.65 : 0.52;
  ctx.setLineDash([1.7, 2.1]);
  ctx.stroke();
  ctx.setLineDash([]);

  // Pass D2a — Woven spiral chenille yarn crossing diagonally OVER the wire core on twist ridges
  // so the silver wire authentically peeks between fuzzy twisted puffs rather than sitting on top
  ctx.beginPath();
  for (let k = 0; k < count; k++) {
    const sx = sxArr[k];
    const sy = syArr[k];
    const tx = txArr[k];
    const ty = tyArr[k];
    const nx = nxArr[k];
    const ny = nyArr[k];
    const s = sArr[k];

    const twistWave = Math.sin(s * twistFreq);
    if (twistWave <= 0.25) continue;

    const dEnd = Math.min(s, totalLen - s);
    const endTaper = dEnd < taperZone ? (0.35 + 0.65 * Math.sin((dEnd / taperZone) * halfPi)) : 1;
    const ridge = (twistWave - 0.25) / 0.75;
    const hAng = bristleHash(k, 41.3);
    const hLen = bristleHash(k, 53.1);
    const lean = 0.34 + (hAng - 0.5) * 0.24;
    const c = Math.cos(lean);
    const sn = Math.sin(lean);
    const dx = nx * c + tx * sn;
    const dy = ny * c + ty * sn;
    const spanA = baseHalfLen * endTaper * (0.28 + 0.22 * ridge) * (0.9 + 0.16 * hLen);
    const spanB = baseHalfLen * endTaper * (0.48 + 0.34 * ridge) * (0.9 + 0.16 * hLen);
    ctx.moveTo(sx - dx * spanA, sy - dy * spanA);
    ctx.lineTo(sx + dx * spanB, sy + dy * spanB);
  }
  ctx.strokeStyle = palette.light;
  ctx.lineWidth = bendable ? 0.92 : 0.72;
  ctx.stroke();

  // Pass D2b — Soft luminous tip glints on peak spiral twist crests
  ctx.beginPath();
  for (let k = 0; k < count; k++) {
    const sx = sxArr[k];
    const sy = syArr[k];
    const tx = txArr[k];
    const ty = tyArr[k];
    const nx = nxArr[k];
    const ny = nyArr[k];
    const s = sArr[k];

    const dEnd = Math.min(s, totalLen - s);
    const endTaper = dEnd < taperZone ? (0.35 + 0.65 * Math.sin((dEnd / taperZone) * halfPi)) : 1;
    let endFan = 0;
    if (s < taperZone) endFan = -0.30 * (1 - s / taperZone);
    else if (totalLen - s < taperZone) endFan = 0.30 * (1 - (totalLen - s) / taperZone);

    const spiralL = 0.5 + 0.5 * Math.sin(s * twistFreq);

    for (let si = 0; si < 2; si++) {
      const side = si === 0 ? 1 : -1;
      const spiral = si === 0 ? spiralL : (1 - spiralL);
      if (spiral <= 0.58) continue;
      const peak = (spiral - 0.58) / 0.42;
      const ridge = (spiral - 0.22) / 0.78;
      const hLen = bristleHash(k, side * 6.7 + 23.9);
      const hAng = bristleHash(k, side * 8.1 + 31.3);
      const lean = 0.24 * side + (hAng - 0.5) * 0.24 + endFan;
      const c = Math.cos(lean);
      const sn = Math.sin(lean);
      const dx = side * nx * c + tx * sn;
      const dy = side * ny * c + ty * sn;
      const fullLen = baseHalfLen * endTaper * (0.42 + 0.62 * ridge) * (0.90 + 0.18 * hLen);
      const rStart = fullLen * 0.36;
      const rEnd = fullLen * (0.82 + 0.18 * peak);
      ctx.moveTo(sx + dx * rStart, sy + dy * rStart);
      ctx.lineTo(sx + dx * rEnd, sy + dy * rEnd);
    }
  }
  ctx.strokeStyle = palette.tip;
  ctx.lineWidth = bendable ? 0.78 : 0.62;
  ctx.stroke();

  ctx.restore();
}

function drawBoneShape(ctx, b, isActive, isHover, activeBoneHit, hoverBoneHit) {
  const nodes = getBoneScreenNodes(b);
  if (!nodes) return;
  const kind = b.kind;
  const bendable = isBendableWire(kind);
  const palette = PIPE_PALETTES[kind] || PIPE_PALETTES.bone;
  const color = palette.base;
  const hot = isActive || isHover;
  const lastIdx = nodes.length - 1;

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // Fuzzy craft chenille pipe-cleaner body along exact arc-length resampled spline
  const samples = sampleWireCurve(nodes, bendable ? 1.8 : 2.1);
  drawPipeCleaner(ctx, nodes, samples, palette, { bendable, isActive, isHover, isDraft: false });

  // Root anchor twisted-wire metal eye-loop / pin at nodes[0]
  const root = nodes[0];
  drawRootMetalPin(ctx, root.x, root.y, bendable);

  // Clean interior bend rings along nodes 1 .. M-2 (compact at rest so fuzz shines; blooms on hover/drag)
  if (bendable && lastIdx >= 2) {
    for (let m = 1; m < lastIdx; m++) {
      const p = nodes[m];
      const beadHot =
        (isActive && activeBoneHit?.hitKind === 'bead' && activeBoneHit.nodeIndex === m) ||
        (isHover && hoverBoneHit?.hitKind === 'bead' && hoverBoneHit.nodeIndex === m);

      if (beadHot) {
        const beadR = 5.6;
        ctx.beginPath();
        ctx.arc(p.x, p.y, beadR + 1.2, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(15, 23, 42, 0.5)';
        ctx.fill();

        ctx.beginPath();
        ctx.arc(p.x, p.y, beadR, 0, Math.PI * 2);
        ctx.fillStyle = color;
        ctx.fill();
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1.9;
        ctx.stroke();

        ctx.beginPath();
        ctx.arc(p.x, p.y, 1.7, 0, Math.PI * 2);
        ctx.fillStyle = '#ffffff';
        ctx.fill();
      } else {
        const ringR = hot ? 2.9 : 2.5;
        ctx.beginPath();
        ctx.arc(p.x, p.y, ringR + 0.85, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(15, 23, 42, 0.45)';
        ctx.lineWidth = 1.2;
        ctx.stroke();

        ctx.beginPath();
        ctx.arc(p.x, p.y, ringR, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(255, 255, 255, 0.34)';
        ctx.fill();
        ctx.strokeStyle = '#f8fafc';
        ctx.lineWidth = 1.25;
        ctx.stroke();

        ctx.beginPath();
        ctx.arc(p.x, p.y, 1.0, 0, Math.PI * 2);
        ctx.fillStyle = color;
        ctx.fill();
      }
    }
  }

  // Tip grab bead at nodes[M-1] (compact at rest so plush chenille tip shows through; blooms cleanly on hover/drag)
  const tip = nodes[lastIdx];
  const tipHot =
    (isActive && (!activeBoneHit || (activeBoneHit.hitKind === 'bead' && activeBoneHit.nodeIndex === lastIdx))) ||
    (isHover && (!hoverBoneHit || (hoverBoneHit.hitKind === 'bead' && hoverBoneHit.nodeIndex === lastIdx)));
  const tipR = bendable ? (tipHot ? 6.6 : 3.9) : (tipHot ? 6.0 : 3.4);

  ctx.beginPath();
  ctx.arc(tip.x, tip.y, tipR + 1.0, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(15, 23, 42, 0.5)';
  ctx.fill();

  ctx.beginPath();
  ctx.arc(tip.x, tip.y, tipR, 0, Math.PI * 2);
  ctx.fillStyle = color;
  ctx.fill();
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = tipHot ? 2.0 : 1.5;
  ctx.stroke();

  if (tipHot) {
    ctx.beginPath();
    ctx.arc(tip.x, tip.y, 2.0, 0, Math.PI * 2);
    ctx.fillStyle = '#ffffff';
    ctx.fill();
  } else {
    ctx.beginPath();
    ctx.arc(tip.x, tip.y, 1.15, 0, Math.PI * 2);
    ctx.fillStyle = '#e2e8f0';
    ctx.fill();
  }

  // Tactile pinch ring when hovering or dragging directly on a wire segment between beads
  if (bendable) {
    if (isActive && activeBoneHit?.id === b.id && activeBoneHit?.hitKind === 'wire') {
      const livePt = evalNodeCurvePoint(nodes, activeBoneHit.segmentIndex, activeBoneHit.segmentT);
      if (livePt) drawPinchRing(ctx, livePt[0], livePt[1], color, true);
    } else if (isHover && !isActive && hoverBoneHit?.id === b.id && hoverBoneHit?.hitKind === 'wire') {
      if (Number.isFinite(hoverBoneHit.hx) && Number.isFinite(hoverBoneHit.hy)) {
        drawPinchRing(ctx, hoverBoneHit.hx, hoverBoneHit.hy, color, false);
      }
    }
  }

  ctx.restore();
}

function drawSkeleton(ctx, skeleton, activeBoneId, hoverBoneId, cssW, cssH, activeBoneHit = null, hoverBoneHit = null) {
  const bones = skeleton?.bones;
  if (!Array.isArray(bones) || !bones.length) return;

  const effActiveId = activeBoneId || activeBoneHit?.id || null;
  const effHoverId = hoverBoneId || hoverBoneHit?.id || null;

  // Draw spine/head under bendable wires, and draw hovered/active wire last on top
  const ordered = [];
  let activeBone = null;
  let hoverBone = null;
  for (let i = 0; i < bones.length; i++) {
    const b = bones[i];
    if (!b) continue;
    if (b.id === effActiveId) {
      activeBone = b;
      continue;
    }
    if (b.id === effHoverId) {
      hoverBone = b;
      continue;
    }
    ordered.push(b);
  }
  ordered.sort((a, b) => bonePriority(a.kind) - bonePriority(b.kind));
  if (hoverBone) ordered.push(hoverBone);
  if (activeBone) ordered.push(activeBone);

  for (let i = 0; i < ordered.length; i++) {
    const b = ordered[i];
    drawBoneShape(ctx, b, b.id === effActiveId, b.id === effHoverId, activeBoneHit, hoverBoneHit);
  }

  if (activeBone) {
    const nodes = getBoneScreenNodes(activeBone);
    let ax = activeBone.x1;
    let ay = activeBone.y1;
    if (nodes && activeBoneHit?.id === activeBone.id) {
      if (activeBoneHit.hitKind === 'bead' && nodes[activeBoneHit.nodeIndex]) {
        ax = nodes[activeBoneHit.nodeIndex].x;
        ay = nodes[activeBoneHit.nodeIndex].y;
      } else if (activeBoneHit.hitKind === 'wire') {
        const pt = evalNodeCurvePoint(nodes, activeBoneHit.segmentIndex, activeBoneHit.segmentT);
        if (pt) {
          ax = pt[0];
          ay = pt[1];
        }
      }
    }
    const angVal = isBendableWire(activeBone.kind)
      ? (Number.isFinite(activeBone.totalAngle) ? activeBone.totalAngle : activeBone.angle)
      : activeBone.angle;
    const label = `${activeBone.name || 'Wire'}  ${formatBoneAngleDeg(angVal)}`;
    const [px, py] = clampPillPos(ax, ay - 26, cssW, cssH, 56, 18);
    drawPill(ctx, label, px, py, 'rgba(15, 23, 42, 0.9)', '#ffffff');
  } else if (hoverBone) {
    const ax = hoverBoneHit?.id === hoverBone.id && Number.isFinite(hoverBoneHit.hx) ? hoverBoneHit.hx : hoverBone.x1;
    const ay = hoverBoneHit?.id === hoverBone.id && Number.isFinite(hoverBoneHit.hy) ? hoverBoneHit.hy : hoverBone.y1;
    const isWireSeg = hoverBoneHit?.id === hoverBone.id && hoverBoneHit?.hitKind === 'wire';
    const label = isWireSeg ? `${hoverBone.name || 'Wire'} · bend` : (hoverBone.name || 'Wire');
    const [px, py] = clampPillPos(ax, ay - 24, cssW, cssH, 48, 18);
    drawPill(ctx, label, px, py, 'rgba(15, 23, 42, 0.86)', '#ffffff');
  }
}

function drawBoneDraft(ctx, draft, cssW, cssH) {
  if (!draft) return;
  let nodes = null;
  if (Array.isArray(draft.points) && draft.points.length >= 2) {
    nodes = [];
    for (let i = 0; i < draft.points.length; i++) {
      const pt = draft.points[i];
      const x = Array.isArray(pt) ? pt[0] : pt?.x;
      const y = Array.isArray(pt) ? pt[1] : pt?.y;
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      nodes.push({ x, y });
    }
    if (nodes.length < 2) nodes = null;
  }
  if (!nodes) {
    const { x0, y0, x1, y1 } = draft;
    if (!Number.isFinite(x0) || !Number.isFinite(y0) || !Number.isFinite(x1) || !Number.isFinite(y1)) return;
    nodes = [{ x: x0, y: y0 }, { x: x1, y: y1 }];
  }

  const palette = PIPE_PALETTES.bone;
  const color = palette.base;
  const first = nodes[0];
  const last = nodes[nodes.length - 1];

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  const samples = sampleWireCurve(nodes, 1.8);
  drawPipeCleaner(ctx, nodes, samples, palette, { bendable: true, isActive: true, isHover: false, isDraft: true });

  // Root anchor metal eye-loop
  ctx.globalAlpha = 0.92;
  drawRootMetalPin(ctx, first.x, first.y, true);

  // Subtle tip grab bead
  ctx.beginPath();
  ctx.arc(last.x, last.y, 5.2, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(15, 23, 42, 0.48)';
  ctx.fill();

  ctx.beginPath();
  ctx.arc(last.x, last.y, 4.1, 0, Math.PI * 2);
  ctx.fillStyle = color;
  ctx.fill();
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 1.6;
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(last.x, last.y, 1.2, 0, Math.PI * 2);
  ctx.fillStyle = '#e2e8f0';
  ctx.fill();

  ctx.globalAlpha = 1;
  const [px, py] = clampPillPos(last.x, last.y - 24, cssW, cssH, 48, 18);
  drawPill(ctx, 'New wire', px, py, 'rgba(15, 23, 42, 0.88)', '#ffffff');
  ctx.restore();
}

export class StageOverlay {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas ? canvas.getContext('2d') : null;
    this.cssWidth = canvas?.clientWidth || 960;
    this.cssHeight = canvas?.clientHeight || 540;
    this.dpr = 1;
  }

  resize(cssWidth, cssHeight, dpr = 1) {
    this.cssWidth = Math.max(1, Math.round(cssWidth));
    this.cssHeight = Math.max(1, Math.round(cssHeight));
    this.dpr = Math.max(1, dpr);
    if (this.canvas) {
      this.canvas.width = Math.round(this.cssWidth * this.dpr);
      this.canvas.height = Math.round(this.cssHeight * this.dpr);
    }
  }

  hitTestBone(sx, sy, skeleton) {
    return hitTestBone(sx, sy, skeleton);
  }

  hitTestHandle(sx, sy, bounds) {
    const positions = getHandlePositions(bounds);
    let bestKind = null;
    let bestDist = Infinity;

    for (const kind of HANDLE_KINDS) {
      const pos = positions[kind];
      if (!pos) continue;
      const dist = Math.hypot(sx - pos[0], sy - pos[1]);
      const hitR = HANDLE_STYLES[kind].hitRadius;
      if (dist <= hitR && dist < bestDist) {
        bestDist = dist;
        bestKind = kind;
      }
    }
    return bestKind;
  }

  hitTestCaption(sx, sy, captions, cssW = this.cssWidth, cssH = this.cssHeight) {
    if (!Array.isArray(captions) || !captions.length) return null;
    for (let i = captions.length - 1; i >= 0; i--) {
      const cap = captions[i];
      if (!cap?.id) continue;
      const lay = computeCaptionLayout(this.ctx, cap, cssW, cssH);
      const pad = 6;
      if (
        sx >= lay.x - pad &&
        sx <= lay.x + lay.w + pad &&
        sy >= lay.y - pad &&
        sy <= lay.y + lay.h + lay.tailH + pad
      ) {
        return cap.id;
      }
    }
    return null;
  }

  render({
    bounds = null,
    pose = null,
    activeHandle = null,
    hoverHandle = null,
    pendingStrokes = null,
    liveStroke = null,
    livePull = null,
    behindCursor = null,
    motionPath = null,
    captions = null,
    selectedCaptionId = null,
    skeleton = null,
    showBones = false,
    activeBoneId = null,
    hoverBoneId = null,
    activeBoneHit = null,
    hoverBoneHit = null,
    boneDraft = null,
    tool = 'pose',
    playing = false,
    statusPill = null,
    interactive = false
  } = {}) {
    if (!this.ctx || !this.canvas) return;
    const ctx = this.ctx;
    ctx.save();
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, this.cssWidth, this.cssHeight);

    if (Array.isArray(pendingStrokes) && pendingStrokes.length > 0) {
      for (const stroke of pendingStrokes) {
        drawStrokePreview(ctx, stroke, false);
      }
    }

    if (liveStroke) {
      drawStrokePreview(ctx, liveStroke, true);
    }

    if (livePull) {
      drawLivePull(ctx, livePull);
    }

    if (behindCursor && !playing) {
      drawBehindCursor(ctx, behindCursor);
    }

    if (Array.isArray(captions) && captions.length > 0) {
      drawCaptionsOnCanvas(ctx, captions, this.cssWidth, this.cssHeight, {
        selectedId: selectedCaptionId,
        showSelection: tool === 'text' && !playing,
        interactive
      });
    }

    if (!playing && tool === 'pose' && motionPath?.points?.length > 1) {
      drawMotionPath(ctx, motionPath);
    }

    if (tool === 'pose' && !playing && bounds?.visible) {
      const pad = 8;
      const bx = bounds.x0 - pad;
      const by = bounds.y0 - pad;
      const bw = Math.max(24, bounds.x1 - bounds.x0 + pad * 2);
      const bh = Math.max(24, bounds.y1 - bounds.y0 + pad * 2);

      // Soft blue selection box
      ctx.save();
      drawRoundedRect(ctx, bx, by, bw, bh, 12);
      ctx.fillStyle = 'rgba(37, 99, 235, 0.04)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(37, 99, 235, 0.45)';
      ctx.lineWidth = 1.5;
      ctx.setLineDash([5, 5]);
      ctx.stroke();
      ctx.restore();

      const positions = getHandlePositions(bounds);

      // Connecting stems & curved lean track
      ctx.save();
      ctx.strokeStyle = 'rgba(37, 99, 235, 0.42)';
      ctx.lineWidth = 1.5;
      if (positions.squash && positions.lean) {
        ctx.beginPath();
        ctx.moveTo(positions.squash[0], positions.squash[1]);
        ctx.lineTo(positions.lean[0], positions.lean[1]);
        ctx.stroke();

        // Subtle arc indicating tilt direction
        ctx.beginPath();
        ctx.arc(positions.squash[0], positions.squash[1] + 22, 54, Math.PI * 1.38, Math.PI * 1.62);
        ctx.setLineDash([3, 3]);
        ctx.strokeStyle = 'rgba(2, 132, 199, 0.45)';
        ctx.stroke();
        ctx.setLineDash([]);
      }
      if (positions.sway) {
        ctx.strokeStyle = 'rgba(22, 163, 74, 0.4)';
        ctx.beginPath();
        ctx.moveTo(bounds.x1 + pad, bounds.cy);
        ctx.lineTo(positions.sway[0], positions.sway[1]);
        ctx.stroke();
      }
      if (positions.turn) {
        ctx.strokeStyle = 'rgba(124, 58, 237, 0.4)';
        ctx.beginPath();
        ctx.moveTo(bounds.x0 - pad, bounds.cy);
        ctx.lineTo(positions.turn[0], positions.turn[1]);
        ctx.stroke();
      }
      if (positions.step && positions.move) {
        ctx.strokeStyle = 'rgba(217, 119, 6, 0.42)';
        ctx.beginPath();
        ctx.moveTo(positions.move[0], positions.move[1]);
        ctx.lineTo(positions.step[0], positions.step[1]);
        ctx.stroke();
      }
      ctx.restore();

      for (const kind of HANDLE_KINDS) {
        const pos = positions[kind];
        if (!pos) continue;
        drawHandle(ctx, kind, pos[0], pos[1], activeHandle === kind, hoverHandle === kind);
      }

      if (activeHandle && pose) {
        const readout = formatReadout(activeHandle, pose);
        const anchor = positions[activeHandle] || [bounds.cx, bounds.topY - 40];
        const pillY = Math.max(20, anchor[1] - 28);
        drawPill(ctx, readout, anchor[0], pillY);
      } else if (hoverHandle && HANDLE_LABELS[hoverHandle]) {
        const anchor = positions[hoverHandle];
        if (anchor) {
          const label = HANDLE_LABELS[hoverHandle];
          let tipX = anchor[0];
          let tipY = Math.max(18, anchor[1] - 28);
          if (hoverHandle === 'sway') {
            tipX = Math.min(this.cssWidth - 52, anchor[0] + 54);
            tipY = anchor[1];
          } else if (hoverHandle === 'turn') {
            tipX = Math.max(46, anchor[0] - 46);
            tipY = anchor[1];
          } else if (hoverHandle === 'move') {
            tipY = Math.min(this.cssHeight - 18, anchor[1] + 28);
          } else if (hoverHandle === 'step') {
            tipX = Math.min(this.cssWidth - 48, anchor[0] + 48);
            tipY = anchor[1];
          }
          drawPill(ctx, label, tipX, tipY, 'rgba(20, 23, 30, 0.88)', '#ffffff');
        }
      }
    }

    if (showBones && skeleton?.bones?.length && !playing) {
      drawSkeleton(ctx, skeleton, activeBoneId, hoverBoneId, this.cssWidth, this.cssHeight, activeBoneHit, hoverBoneHit);
    }

    if (boneDraft && !playing) {
      drawBoneDraft(ctx, boneDraft, this.cssWidth, this.cssHeight);
    }

    if (statusPill) {
      drawPill(ctx, statusPill, this.cssWidth / 2, 22, 'rgba(30, 27, 36, 0.82)', '#ffffff');
    }

    ctx.restore();
  }
}
