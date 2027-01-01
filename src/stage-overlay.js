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

    if (statusPill) {
      drawPill(ctx, statusPill, this.cssWidth / 2, 22, 'rgba(30, 27, 36, 0.82)', '#ffffff');
    }

    ctx.restore();
  }
}
