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

const BONE_COLORS = {
  spine: '#38bdf8',
  head: '#38bdf8',
  pull: '#f97316',
  piece: '#a855f7',
  bone: '#10b981'
};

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
  const r = isActive ? 7 : 6;
  ctx.save();
  // Dark contrast outer halo
  ctx.beginPath();
  ctx.arc(x, y, r + 1.5, 0, Math.PI * 2);
  ctx.strokeStyle = 'rgba(15, 23, 42, 0.5)';
  ctx.lineWidth = 2.4;
  ctx.stroke();

  // Translucent tactile pinch ring
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fillStyle = isActive ? 'rgba(255, 255, 255, 0.42)' : 'rgba(255, 255, 255, 0.28)';
  ctx.fill();
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = isActive ? 2.2 : 1.8;
  ctx.stroke();

  // Center wire tint dot
  ctx.beginPath();
  ctx.arc(x, y, isActive ? 2.6 : 2.1, 0, Math.PI * 2);
  ctx.fillStyle = color;
  ctx.fill();
  ctx.restore();
}

function drawBoneShape(ctx, b, isActive, isHover, activeBoneHit, hoverBoneHit) {
  const nodes = getBoneScreenNodes(b);
  if (!nodes) return;
  const kind = b.kind;
  const bendable = isBendableWire(kind);
  const color = BONE_COLORS[kind] || BONE_COLORS.bone;
  const hot = isActive || isHover;
  const lastIdx = nodes.length - 1;

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // 1. Soft dark contrast halo (flat stroke, zero shadowBlur for 60fps on iPad Mini)
  traceWireSpline(ctx, nodes);
  ctx.setLineDash([]);
  ctx.strokeStyle = 'rgba(15, 23, 42, 0.56)';
  ctx.lineWidth = bendable ? (hot ? 9 : 7.5) : (hot ? 7.2 : 5.8);
  ctx.stroke();

  // 2. Vibrant pipe-cleaner wire body
  traceWireSpline(ctx, nodes);
  ctx.strokeStyle = color;
  ctx.globalAlpha = isActive ? 1 : isHover ? 0.96 : (bendable ? 0.9 : 0.78);
  ctx.lineWidth = bendable ? (hot ? 5.2 : 4.2) : (hot ? 4 : 3);
  ctx.stroke();

  // 3. Delicate chenille / twisted-wire ribbing along the exact same spline
  traceWireSpline(ctx, nodes);
  ctx.globalAlpha = 1;
  ctx.strokeStyle = bendable ? 'rgba(255, 255, 255, 0.42)' : 'rgba(255, 255, 255, 0.3)';
  ctx.lineWidth = bendable ? 2.4 : 1.7;
  ctx.setLineDash([2.5, 4.5]);
  ctx.stroke();
  ctx.setLineDash([]);

  // Root anchor pin at nodes[0]
  const root = nodes[0];
  const rootR = bendable ? 4.5 : 4.2;
  ctx.beginPath();
  ctx.arc(root.x, root.y, rootR, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(15, 23, 42, 0.82)';
  ctx.fill();
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 1.6;
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(root.x, root.y, 1.8, 0, Math.PI * 2);
  ctx.fillStyle = color;
  ctx.fill();

  // Soft bend beads along every interior node 1 .. M-2
  if (bendable && lastIdx >= 2) {
    for (let m = 1; m < lastIdx; m++) {
      const p = nodes[m];
      const beadHot =
        (isActive && activeBoneHit?.hitKind === 'bead' && activeBoneHit.nodeIndex === m) ||
        (isHover && hoverBoneHit?.hitKind === 'bead' && hoverBoneHit.nodeIndex === m);
      const beadR = beadHot ? 7.5 : (hot ? 6.6 : 5.5);

      ctx.beginPath();
      ctx.arc(p.x, p.y, beadR + 1.3, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(15, 23, 42, 0.48)';
      ctx.fill();

      ctx.beginPath();
      ctx.arc(p.x, p.y, beadR, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = beadHot ? 2.3 : 1.8;
      ctx.stroke();

      if (beadHot) {
        ctx.beginPath();
        ctx.arc(p.x, p.y, 2, 0, Math.PI * 2);
        ctx.fillStyle = '#ffffff';
        ctx.fill();
      }
    }
  }

  // Tip grab bead at nodes[M-1]
  const tip = nodes[lastIdx];
  const tipR = bendable ? (hot ? 9.5 : 7.5) : (hot ? 8.5 : 7);
  ctx.beginPath();
  ctx.arc(tip.x, tip.y, tipR + 1.5, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(15, 23, 42, 0.52)';
  ctx.fill();

  ctx.beginPath();
  ctx.arc(tip.x, tip.y, tipR, 0, Math.PI * 2);
  ctx.fillStyle = color;
  ctx.fill();
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = isActive ? 2.6 : 2.1;
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(tip.x, tip.y, hot ? 2.8 : 2.2, 0, Math.PI * 2);
  ctx.fillStyle = '#ffffff';
  ctx.fill();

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

  const color = BONE_COLORS.bone;
  const first = nodes[0];
  const last = nodes[nodes.length - 1];

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.setLineDash([7, 5]);

  traceWireSpline(ctx, nodes);
  ctx.strokeStyle = 'rgba(15, 23, 42, 0.56)';
  ctx.lineWidth = 7.5;
  ctx.stroke();

  traceWireSpline(ctx, nodes);
  ctx.strokeStyle = color;
  ctx.lineWidth = 4.2;
  ctx.stroke();

  ctx.setLineDash([2.5, 4.5]);
  traceWireSpline(ctx, nodes);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.45)';
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.setLineDash([]);

  // Root anchor pin
  ctx.beginPath();
  ctx.arc(first.x, first.y, 4.5, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(15, 23, 42, 0.82)';
  ctx.fill();
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 1.6;
  ctx.stroke();

  // Tip grab bead
  ctx.beginPath();
  ctx.arc(last.x, last.y, 7, 0, Math.PI * 2);
  ctx.fillStyle = color;
  ctx.fill();
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 2;
  ctx.stroke();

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
