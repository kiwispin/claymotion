// Automatic 2D clay silhouette bone analyzer.
// Uses exact Euclidean Distance Transform + Torso-Core Geodesic Protrusion Detection
// in actor-local rest space (matching claydoodle.js origin = [(minX + maxX)/2, minY]).

const GRID_MAX = 72;
const GRID_PAD = 2;
const INF = 1e20;
const SQRT2 = Math.SQRT2;

function round3(n) {
  return Math.round((Number(n) || 0) * 1000) / 1000;
}

function clamp(v, lo, hi) {
  return v < lo ? lo : (v > hi ? hi : v);
}

function polyBounds(pts) {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (let i = 0; i < pts.length; i++) {
    const x = pts[i][0];
    const y = pts[i][1];
    if (x < x0) x0 = x;
    if (y < y0) y0 = y;
    if (x > x1) x1 = x;
    if (y > y1) y1 = y;
  }
  return [x0, y0, x1, y1];
}

function polyArea(pts) {
  let sum = 0;
  for (let i = 0, n = pts.length; i < n; i++) {
    const [x1, y1] = pts[i];
    const [x2, y2] = pts[(i + 1) % n];
    sum += x1 * y2 - x2 * y1;
  }
  return Math.abs(sum) * 0.5;
}

function isClosedStroke(points) {
  if (points.length < 3) return false;
  const b = polyBounds(points);
  const w = b[2] - b[0];
  const h = b[3] - b[1];
  const size = Math.hypot(w, h);
  if (size < 1e-4) return false;
  const a = points[0];
  const z = points[points.length - 1];
  const gap = Math.hypot(a[0] - z[0], a[1] - z[1]);
  const area = polyArea(points);
  if (gap < Math.min(w, h) * 0.8 && area > w * h * 0.56) return true;
  return gap < size * 0.34 && area > size * size * 0.06;
}

function cleanPoints(raw) {
  const out = [];
  for (let i = 0; i < raw.length; i++) {
    const p = raw[i];
    if (!p || p.length < 2) continue;
    const x = Number(p[0]);
    const y = Number(p[1]);
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    if (out.length) {
      const prev = out[out.length - 1];
      if (Math.hypot(x - prev[0], y - prev[1]) < 1e-6) continue;
    }
    out.push([x, y]);
  }
  return out;
}

function pointInPolygon(x, y, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i][0];
    const yi = poly[i][1];
    const xj = poly[j][0];
    const yj = poly[j][1];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) {
      inside = !inside;
    }
  }
  return inside;
}

function pointToSegmentDistSq(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  if (len2 < 1e-12) return (px - ax) ** 2 + (py - ay) ** 2;
  const t = clamp(((px - ax) * dx + (py - ay) * dy) / len2, 0, 1);
  const ex = px - (ax + dx * t);
  const ey = py - (ay + dy * t);
  return ex * ex + ey * ey;
}

function pointToPolylineDist(px, py, line) {
  if (!line.length) return Infinity;
  if (line.length === 1) return Math.hypot(px - line[0][0], py - line[0][1]);
  let best = Infinity;
  for (let i = 1; i < line.length; i++) {
    const d2 = pointToSegmentDistSq(
      px, py,
      line[i - 1][0], line[i - 1][1],
      line[i][0], line[i][1]
    );
    if (d2 < best) best = d2;
  }
  return Math.sqrt(best);
}

// Rasterize polygon using nonzero winding rule onto a compact grid.
function rasterizePolygon(poly, nx, ny, x0, y0, cell) {
  const n = poly.length;
  const edges = new Array(n);
  for (let i = 0; i < n; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % n];
    edges[i] = [a[0], a[1], b[0], b[1]];
  }
  const inside = new Uint8Array(nx * ny);
  const xs = [];
  for (let j = 0; j < ny; j++) {
    const y = y0 + j * cell + cell * 1e-3;
    xs.length = 0;
    for (let e = 0; e < n; e++) {
      const [ax, ay, bx, by] = edges[e];
      if ((ay > y) !== (by > y)) {
        const ix = ax + ((y - ay) * (bx - ax)) / (by - ay);
        xs.push([ix, by > ay ? 1 : -1]);
      }
    }
    if (!xs.length) continue;
    xs.sort((p, q) => p[0] - q[0]);
    let w = 0;
    let k = 0;
    const rowOff = j * nx;
    for (let i = 0; i < nx; i++) {
      const x = x0 + i * cell;
      while (k < xs.length && xs[k][0] < x) {
        w += xs[k][1];
        k++;
      }
      if (w !== 0) inside[rowOff + i] = 1;
    }
  }
  return inside;
}

// 1D squared Euclidean Distance Transform (Felzenszwalb & Huttenlocher, O(n)).
function edt1d(f, n, out, v, z) {
  let k = 0;
  v[0] = 0;
  z[0] = -INF;
  z[1] = INF;
  for (let q = 1; q < n; q++) {
    let s;
    for (;;) {
      const vk = v[k];
      s = ((f[q] + q * q) - (f[vk] + vk * vk)) / (2 * q - 2 * vk);
      if (s <= z[k]) {
        k--;
      } else {
        break;
      }
    }
    k++;
    v[k] = q;
    z[k] = s;
    z[k + 1] = INF;
  }
  k = 0;
  for (let q = 0; q < n; q++) {
    while (z[k + 1] < q) k++;
    const d = q - v[k];
    out[q] = d * d + f[v[k]];
  }
}

// Exact 2D Euclidean Distance Transform for interior pixels (in world units).
function computeInteriorEDT(inside, nx, ny, cell) {
  const total = nx * ny;
  const dt = new Float32Array(total);
  for (let i = 0; i < total; i++) {
    dt[i] = inside[i] ? INF : 0;
  }
  const maxDim = Math.max(nx, ny);
  const f = new Float32Array(maxDim);
  const out = new Float32Array(maxDim);
  const v = new Int32Array(maxDim);
  const z = new Float32Array(maxDim + 1);

  // Transform columns
  for (let x = 0; x < nx; x++) {
    for (let y = 0; y < ny; y++) f[y] = dt[y * nx + x];
    edt1d(f, ny, out, v, z);
    for (let y = 0; y < ny; y++) dt[y * nx + x] = out[y];
  }
  // Transform rows
  for (let y = 0; y < ny; y++) {
    const row = y * nx;
    for (let x = 0; x < nx; x++) f[x] = dt[row + x];
    edt1d(f, nx, out, v, z);
    for (let x = 0; x < nx; x++) {
      dt[row + x] = inside[row + x] ? Math.sqrt(out[x]) * cell : 0;
    }
  }
  return dt;
}

// Compact binary min-heap for fast geodesic Dijkstra.
class MinHeap {
  constructor() {
    this.keys = [];
    this.vals = [];
  }
  get size() {
    return this.keys.length;
  }
  push(key, val) {
    const keys = this.keys;
    const vals = this.vals;
    let i = keys.length;
    keys.push(key);
    vals.push(val);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (keys[p] <= key) break;
      keys[i] = keys[p];
      vals[i] = vals[p];
      i = p;
    }
    keys[i] = key;
    vals[i] = val;
  }
  pop() {
    const keys = this.keys;
    const vals = this.vals;
    const topVal = vals[0];
    const lastKey = keys.pop();
    const lastVal = vals.pop();
    const n = keys.length;
    if (n > 0) {
      let i = 0;
      for (;;) {
        let l = (i << 1) + 1;
        if (l >= n) break;
        const r = l + 1;
        if (r < n && keys[r] < keys[l]) l = r;
        if (keys[l] >= lastKey) break;
        keys[i] = keys[l];
        vals[i] = vals[l];
        i = l;
      }
      keys[i] = lastKey;
      vals[i] = lastVal;
    }
    return topVal;
  }
}

const DX8 = [-1, 0, 1, -1, 1, -1, 0, 1];
const DY8 = [-1, -1, -1, 0, 0, 1, 1, 1];
const COST8 = [SQRT2, 1, SQRT2, 1, 1, SQRT2, 1, SQRT2];

function selectTorsoCore(inside, dist, nx, ny, coreThreshold, rCore) {
  const total = nx * ny;
  const thr = coreThreshold * rCore;
  const visited = new Uint8Array(total);
  const compId = new Int32Array(total).fill(-1);
  const comps = [];
  const queue = [];

  for (let i = 0; i < total; i++) {
    if (!inside[i] || dist[i] < thr || visited[i]) continue;
    const cid = comps.length;
    let count = 0;
    let maxD = 0;
    let sumX = 0;
    let sumY = 0;
    let sumW = 0;
    visited[i] = 1;
    compId[i] = cid;
    queue.length = 0;
    queue.push(i);
    let head = 0;
    while (head < queue.length) {
      const idx = queue[head++];
      const x = idx % nx;
      const y = (idx / nx) | 0;
      const d = dist[idx];
      count++;
      if (d > maxD) maxD = d;
      sumX += x * d;
      sumY += y * d;
      sumW += d;
      for (let k = 0; k < 8; k++) {
        const ax = x + DX8[k];
        const ay = y + DY8[k];
        if (ax < 0 || ax >= nx || ay < 0 || ay >= ny) continue;
        const ni = ay * nx + ax;
        if (visited[ni] || !inside[ni] || dist[ni] < thr) continue;
        visited[ni] = 1;
        compId[ni] = cid;
        queue.push(ni);
      }
    }
    comps.push({ cid, count, maxD, sumX, sumY, sumW });
  }

  const core = new Uint8Array(total);
  if (!comps.length) return { core, cxIdx: nx / 2, cyIdx: ny / 2 };

  // Find thickest component (tie-break by area).
  let primary = comps[0];
  for (let i = 1; i < comps.length; i++) {
    const c = comps[i];
    if (c.maxD > primary.maxD + 1e-6 || (Math.abs(c.maxD - primary.maxD) <= 1e-6 && c.count > primary.count)) {
      primary = c;
    }
  }

  // Keep primary torso component plus any comparably thick major torso lobe (e.g. snowman / seated torso).
  const keepSet = new Uint8Array(comps.length);
  keepSet[primary.cid] = 1;
  for (const c of comps) {
    if (c.maxD >= 0.84 * rCore && c.count >= 0.35 * primary.count) {
      keepSet[c.cid] = 1;
    }
  }

  let totalW = 0;
  let totalX = 0;
  let totalY = 0;
  for (const c of comps) {
    if (!keepSet[c.cid]) continue;
    totalW += c.sumW;
    totalX += c.sumX;
    totalY += c.sumY;
  }
  for (let i = 0; i < total; i++) {
    if (compId[i] >= 0 && keepSet[compId[i]]) core[i] = 1;
  }

  return {
    core,
    cxIdx: totalW > 0 ? totalX / totalW : nx / 2,
    cyIdx: totalW > 0 ? totalY / totalW : ny / 2
  };
}

function computeGeodesic(inside, core, nx, ny, cell) {
  const total = nx * ny;
  const geo = new Float32Array(total).fill(INF);
  const parent = new Int32Array(total).fill(-1);
  const heap = new MinHeap();

  for (let i = 0; i < total; i++) {
    if (core[i]) {
      geo[i] = 0;
      heap.push(0, i);
    }
  }

  while (heap.size > 0) {
    const u = heap.pop();
    const gu = geo[u];
    const ux = u % nx;
    const uy = (u / nx) | 0;
    for (let k = 0; k < 8; k++) {
      const dx = DX8[k];
      const dy = DY8[k];
      const vx = ux + dx;
      const vy = uy + dy;
      if (vx < 0 || vx >= nx || vy < 0 || vy >= ny) continue;
      const v = vy * nx + vx;
      if (!inside[v]) continue;
      // Avoid leaking diagonally across a pinched exterior corner.
      if (dx !== 0 && dy !== 0 && !inside[uy * nx + vx] && !inside[vy * nx + ux]) continue;
      const nd = gu + COST8[k] * cell;
      if (nd + 1e-6 < geo[v]) {
        geo[v] = nd;
        parent[v] = u;
        heap.push(nd, v);
      }
    }
  }
  return { geo, parent };
}

// Trace from tip pixel back to torso core, gently preferring higher EDT (medial axis).
function traceMedialPath(tipIdx, geo, dist, parent, core, nx, ny, rCore, visited) {
  const path = [tipIdx];
  visited[tipIdx] = 1;
  let cur = tipIdx;
  const maxSteps = nx * ny;

  for (let step = 0; step < maxSteps; step++) {
    if (core[cur] || geo[cur] <= 1e-6) break;
    const cx = cur % nx;
    const cy = (cur / nx) | 0;
    const gCur = geo[cur];
    let best = -1;
    let bestScore = -INF;

    for (let k = 0; k < 8; k++) {
      const ax = cx + DX8[k];
      const ay = cy + DY8[k];
      if (ax < 0 || ax >= nx || ay < 0 || ay >= ny) continue;
      const ni = ay * nx + ax;
      if (visited[ni] || geo[ni] >= gCur - 1e-6 || geo[ni] >= INF * 0.5) continue;
      const drop = (gCur - geo[ni]) / COST8[k];
      const centerBonus = dist[ni] / (rCore || 1);
      // Prefer moving inward while hugging the thickest ridge of the limb.
      const score = drop + centerBonus * 0.55;
      if (score > bestScore) {
        bestScore = score;
        best = ni;
      }
    }

    if (best < 0 || visited[best]) {
      const p = parent[cur];
      if (p < 0 || visited[p]) break;
      best = p;
    }
    visited[best] = 1;
    path.push(best);
    cur = best;
  }
  for (let i = 0; i < path.length; i++) visited[path[i]] = 0;
  return path; // [tip, ..., root]
}

// Check if straight line between two pixels stays inside the silhouette and remains near tip geodesic height.
function isSameWideTip(idxA, idxB, inside, geo, nx) {
  const ax = idxA % nx;
  const ay = (idxA / nx) | 0;
  const bx = idxB % nx;
  const by = (idxB / nx) | 0;
  const steps = Math.max(Math.abs(bx - ax), Math.abs(by - ay), 1);
  const gRef = Math.min(geo[idxA], geo[idxB]);
  let minGeo = INF;
  for (let s = 1; s < steps; s++) {
    const t = s / steps;
    const x = Math.round(ax + (bx - ax) * t);
    const y = Math.round(ay + (by - ay) * t);
    const idx = y * nx + x;
    if (!inside[idx]) return false;
    if (geo[idx] < minGeo) minGeo = geo[idx];
  }
  return minGeo >= gRef * 0.72;
}

function collectExistingLimbPolylines(ops, originX, originY, bodyPoly, span) {
  const existing = [];
  let seenFirstStroke = false;

  for (let i = 0; i < ops.length; i++) {
    const op = ops[i];
    if (!op || typeof op !== 'object') continue;

    if (Array.isArray(op.limb) && op.limb.length >= 2) {
      const pts = cleanPoints(op.limb);
      if (pts.length >= 2) existing.push(pts);
      continue;
    }

    if (Array.isArray(op.stroke) && op.stroke.length >= 2) {
      if (!seenFirstStroke) {
        seenFirstStroke = true;
        continue;
      }
      const pts = cleanPoints(op.stroke);
      if (pts.length < 2) continue;
      // Subsequent strokes in actor ops are already in actor-local space (matching claydoodle.js local: true).
      let outsideCount = 0;
      let maxFromOrigin = 0;
      for (const [px, py] of pts) {
        if (!pointInPolygon(px, py, bodyPoly)) outsideCount++;
        maxFromOrigin = Math.max(maxFromOrigin, Math.hypot(px, py));
      }
      // Only treat attached strokes that protrude outside the body silhouette (not inner face details / spots).
      if (outsideCount > 0 && outsideCount / pts.length >= 0.25 && maxFromOrigin > span * 0.08) {
        existing.push(pts);
      }
    }
  }
  return existing;
}

function ensurePointInside(px, py, towardX, towardY, bodyPoly) {
  if (pointInPolygon(px, py, bodyPoly)) return [px, py];
  for (let step = 1; step <= 12; step++) {
    const t = step / 12;
    const x = px + (towardX - px) * t;
    const y = py + (towardY - py) * t;
    if (pointInPolygon(x, y, bodyPoly)) return [x, y];
  }
  return [towardX, towardY];
}

function classifyAndNameBones(candidates, cx, cy, bodyBox) {
  const bodyMinY = bodyBox[1];
  const bodyH = Math.max(bodyBox[3] - bodyBox[1], 1e-4);
  const bodyW = Math.max(bodyBox[2] - bodyBox[0], 1e-4);

  const buckets = {
    leg: [],
    side: [],
    top: [],
    other: []
  };

  for (const b of candidates) {
    const rx = b.root[0];
    const ry = b.root[1];
    const tx = b.tip[0];
    const ty = b.tip[1];
    const dx = tx - rx;
    const dy = ty - ry;
    const len = Math.max(Math.hypot(dx, dy), 1e-5);

    const isDownward = ty < ry && ty < bodyMinY + bodyH * 0.35 && (-dy) >= 0.35 * len;
    const isSide = Math.abs(dx) >= 0.4 * len || (ty >= bodyMinY + bodyH * 0.2 && ty <= cy + bodyH * 0.38);
    const isTop = ty > cy + bodyH * 0.3 && dy > 0.25 * len;

    if (isDownward) {
      b._kind = 'leg';
      buckets.leg.push(b);
    } else if (isTop && Math.abs(dx) < 0.65 * len) {
      b._kind = 'top';
      buckets.top.push(b);
    } else if (isSide) {
      b._kind = 'side';
      buckets.side.push(b);
    } else {
      b._kind = 'other';
      buckets.other.push(b);
    }
  }

  const usedIds = new Set();
  const makeUniqueId = (base) => {
    if (!usedIds.has(base)) {
      usedIds.add(base);
      return base;
    }
    let n = 2;
    while (usedIds.has(`${base}-${n}`)) n++;
    const id = `${base}-${n}`;
    usedIds.add(id);
    return id;
  };

  // Name legs
  buckets.leg.sort((a, b) => a.tip[0] - b.tip[0]);
  if (buckets.leg.length === 1) {
    const b = buckets.leg[0];
    const left = b.tip[0] < cx;
    b.name = left ? 'Left leg' : 'Right leg';
    b.id = makeUniqueId(left ? 'auto-leg-l' : 'auto-leg-r');
  } else if (buckets.leg.length === 2) {
    buckets.leg[0].name = 'Left leg';
    buckets.leg[0].id = makeUniqueId('auto-leg-l');
    buckets.leg[1].name = 'Right leg';
    buckets.leg[1].id = makeUniqueId('auto-leg-r');
  } else {
    buckets.leg.forEach((b, i) => {
      b.name = `Leg ${i + 1}`;
      b.id = makeUniqueId(`auto-leg-${i + 1}`);
    });
  }

  // Name side limbs (arms / tail)
  buckets.side.sort((a, b) => a.tip[0] - b.tip[0]);
  if (buckets.side.length === 1) {
    const b = buckets.side[0];
    const isTailLike = b.root[1] <= cy + bodyH * 0.12 && Math.abs(b.root[0] - cx) >= bodyW * 0.08;
    if (isTailLike) {
      b.name = 'Tail';
      b.id = makeUniqueId('auto-tail');
    } else {
      const left = b.tip[0] < cx;
      b.name = left ? 'Left arm' : 'Right arm';
      b.id = makeUniqueId(left ? 'auto-arm-l' : 'auto-arm-r');
    }
  } else if (buckets.side.length === 2 && buckets.side[0].tip[0] < cx && buckets.side[1].tip[0] >= cx) {
    buckets.side[0].name = 'Left arm';
    buckets.side[0].id = makeUniqueId('auto-arm-l');
    buckets.side[1].name = 'Right arm';
    buckets.side[1].id = makeUniqueId('auto-arm-r');
  } else {
    let lCount = 0;
    let rCount = 0;
    buckets.side.forEach((b) => {
      const left = b.tip[0] < cx;
      if (left) {
        lCount++;
        b.name = lCount === 1 ? 'Left arm' : `Left arm ${lCount}`;
        b.id = makeUniqueId(lCount === 1 ? 'auto-arm-l' : `auto-arm-l-${lCount}`);
      } else {
        rCount++;
        b.name = rCount === 1 ? 'Right arm' : `Right arm ${rCount}`;
        b.id = makeUniqueId(rCount === 1 ? 'auto-arm-r' : `auto-arm-r-${rCount}`);
      }
    });
  }

  // Name upper protrusions (ears / top)
  buckets.top.sort((a, b) => a.tip[0] - b.tip[0]);
  if (buckets.top.length === 1) {
    const b = buckets.top[0];
    if (Math.abs(b.tip[0] - cx) < bodyW * 0.12) {
      b.name = 'Top';
      b.id = makeUniqueId('auto-top');
    } else {
      const left = b.tip[0] < cx;
      b.name = left ? 'Left ear' : 'Right ear';
      b.id = makeUniqueId(left ? 'auto-ear-l' : 'auto-ear-r');
    }
  } else if (buckets.top.length === 2) {
    buckets.top[0].name = 'Left ear';
    buckets.top[0].id = makeUniqueId('auto-ear-l');
    buckets.top[1].name = 'Right ear';
    buckets.top[1].id = makeUniqueId('auto-ear-r');
  } else {
    buckets.top.forEach((b, i) => {
      b.name = `Top ${i + 1}`;
      b.id = makeUniqueId(`auto-top-${i + 1}`);
    });
  }

  buckets.other.forEach((b, i) => {
    b.name = `Limb ${i + 1}`;
    b.id = makeUniqueId(`auto-limb-${i + 1}`);
  });

  // Output stable order: legs, side, top, other (sorted by prominence within original order).
  return candidates.map((b) => ({
    id: b.id,
    name: b.name,
    root: [round3(b.root[0]), round3(b.root[1])],
    tip: [round3(b.tip[0]), round3(b.tip[1])],
    radius: round3(b.radius)
  }));
}

/**
 * Automatically detect silhouette limb bones from an actor's ops array.
 * Returns [{ id, name, root: [x, y], tip: [x, y], radius }] in actor-local rest space
 * matching claydoodle.js d.setBones().
 */
export function analyzeSilhouetteBones(ops, options = {}) {
  if (!Array.isArray(ops) || !ops.length) return [];

  const maxBones = Number.isFinite(Number(options?.maxBones))
    ? Math.max(0, Math.min(16, Math.round(Number(options.maxBones))))
    : 6;
  if (maxBones === 0) return [];

  const coreThreshold = Number.isFinite(Number(options?.coreThreshold))
    ? clamp(Number(options.coreThreshold), 0.35, 0.85)
    : 0.6;

  // 1. Find primary closed body stroke (matching claydoodle.js origin convention).
  let bodyRaw = null;
  for (let i = 0; i < ops.length; i++) {
    const op = ops[i];
    if (op && Array.isArray(op.stroke) && op.stroke.length >= 3) {
      const cleaned = cleanPoints(op.stroke);
      if (cleaned.length >= 3 && (isClosedStroke(cleaned) || cleaned.length >= 8)) {
        bodyRaw = cleaned;
        break;
      }
      // Match claydoodle.js: if the very first stroke is an open short line, do not auto-rig it as a body.
      return [];
    }
  }
  if (!bodyRaw || bodyRaw.length < 3) return [];

  const rawBox = polyBounds(bodyRaw);
  const width = rawBox[2] - rawBox[0];
  const height = rawBox[3] - rawBox[1];
  const span = Math.max(width, height);
  if (span < 0.08 || polyArea(bodyRaw) < span * span * 0.03) return [];

  const originX = (rawBox[0] + rawBox[2]) * 0.5;
  const originY = rawBox[1];
  const bodyPoly = bodyRaw.map(([x, y]) => [x - originX, y - originY]);
  const localBox = polyBounds(bodyPoly);

  // 2. Rasterize silhouette onto a compact square-cell grid.
  const cell = span / (GRID_MAX - 1);
  const nx = Math.max(8, Math.ceil(width / cell) + 1 + GRID_PAD * 2);
  const ny = Math.max(8, Math.ceil(height / cell) + 1 + GRID_PAD * 2);
  const x0 = localBox[0] - GRID_PAD * cell;
  const y0 = localBox[1] - GRID_PAD * cell;

  const inside = rasterizePolygon(bodyPoly, nx, ny, x0, y0, cell);

  // 3. Exact 2D Euclidean Distance Transform inside the silhouette.
  const dist = computeInteriorEDT(inside, nx, ny, cell);
  let rCore = 0;
  for (let i = 0; i < dist.length; i++) {
    if (dist[i] > rCore) rCore = dist[i];
  }
  if (rCore < 1.5 * cell) return [];

  // 4. Identify central torso core region.
  const { core, cxIdx, cyIdx } = selectTorsoCore(inside, dist, nx, ny, coreThreshold, rCore);
  const cx = x0 + cxIdx * cell;
  const cy = y0 + cyIdx * cell;

  // 5. Run inside-silhouette geodesic Dijkstra outward from the torso core.
  const { geo, parent } = computeGeodesic(inside, core, nx, ny, cell);

  // 6. Find protrusion tip candidates with meaningful geodesic distance.
  // Round blobs/circles have geo <= ~0.68 * rCore; real limbs stick well past the core.
  const minGeo = Math.max(0.24 * span, 0.95 * rCore);
  const rawCandidates = [];
  for (let y = 1; y < ny - 1; y++) {
    const row = y * nx;
    for (let x = 1; x < nx - 1; x++) {
      const idx = row + x;
      if (!inside[idx] || core[idx]) continue;
      const g = geo[idx];
      if (g < minGeo || g >= INF * 0.5) continue;

      // Local maximum check over 8-connected reachable neighbors (with small tie tolerance).
      let isMax = true;
      for (let k = 0; k < 8; k++) {
        const ni = (y + DY8[k]) * nx + (x + DX8[k]);
        if (inside[ni] && geo[ni] < INF * 0.5 && geo[ni] > g + 1e-5) {
          isMax = false;
          break;
        }
      }
      if (isMax) rawCandidates.push(idx);
    }
  }
  if (!rawCandidates.length) return [];

  // Sort by descending geodesic length, breaking ties by thicker inscribed radius.
  rawCandidates.sort((a, b) => (geo[b] - geo[a]) || (dist[b] - dist[a]));

  // Non-maximum suppression with valley/silhouette awareness so wide paws collapse to 1 tip
  // while distinct adjacent limbs (like two legs or octopus tentacles) stay separate.
  const nmsHard = 0.14 * span;
  const nmsSoft = Math.max(0.2 * span, 0.72 * rCore);
  const acceptedTips = [];
  for (const idx of rawCandidates) {
    const tx = x0 + (idx % nx) * cell;
    const ty = y0 + ((idx / nx) | 0) * cell;
    let suppressed = false;
    for (const prev of acceptedTips) {
      const px = x0 + (prev % nx) * cell;
      const py = y0 + ((prev / nx) | 0) * cell;
      const d = Math.hypot(tx - px, ty - py);
      if (d < nmsHard) {
        suppressed = true;
        break;
      }
      if (d < nmsSoft && isSameWideTip(idx, prev, inside, geo, nx)) {
        suppressed = true;
        break;
      }
    }
    if (!suppressed) acceptedTips.push(idx);
  }

  // 7. Trace each tip back to torso core boundary and build bone segments.
  const existingLimbs = collectExistingLimbPolylines(ops, originX, originY, bodyPoly, span);
  const dedupThresh = 0.22 * span;
  const bones = [];
  const visitedBuf = new Uint8Array(nx * ny);

  for (const tipIdx of acceptedTips) {
    const path = traceMedialPath(tipIdx, geo, dist, parent, core, nx, ny, rCore, visitedBuf);
    if (path.length < 3) continue;

    // Raw coordinates along medial path [tip ... root]
    const coords = path.map((idx) => [
      x0 + (idx % nx) * cell,
      y0 + ((idx / nx) | 0) * cell,
      dist[idx],
      geo[idx]
    ]);

    const rawTip = coords[0];
    const coreRoot = coords[coords.length - 1];
    const rawGeo = rawTip[3];

    // Exact circle-zero protrusion excess: on a disk, geo ~= (rootDist - tipDist), so excess ~= 0.
    const distDrop = coreRoot[2] - rawTip[2];
    const excess = rawGeo - distDrop;
    if (excess < 0.38 * rCore) continue;

    // Compute average limb half-width along the path (excluding very tip).
    let sumR = 0;
    let countR = 0;
    const startIdx = Math.min(1, coords.length - 1);
    const endIdx = Math.max(startIdx + 1, coords.length - 1);
    for (let i = startIdx; i < endIdx; i++) {
      sumR += coords[i][2];
      countR++;
    }
    const avgLimbHalfWidth = countR > 0 ? sumR / countR : rCore * 0.35;
    if (rawGeo / Math.max(avgLimbHalfWidth, cell) < 3.2) continue;

    // Pull tip slightly inward from the raw outer edge so it seats cleanly inside the silhouette.
    const tipInset = Math.min(Math.max(0.65 * rawTip[2], 0.8 * cell), rawGeo * 0.24);
    let tipIdxInCoords = 0;
    for (let i = 1; i < coords.length - 1; i++) {
      tipIdxInCoords = i;
      if (Math.hypot(coords[i][0] - rawTip[0], coords[i][1] - rawTip[1]) >= tipInset) {
        break;
      }
    }
    const tipPt = coords[tipIdxInCoords];

    // Refine root from torso core boundary outward toward the actual shoulder/hip waist pinch
    // so bending the limb pivots cleanly without dragging the torso belly.
    let rootIdxInCoords = coords.length - 1;
    const shoulderMaxAdvance = Math.floor(coords.length * 0.45);
    const shoulderTargetR = Math.min(coreRoot[2] * 0.78, rCore * 0.48);
    const minLenAfterShift = Math.max(0.16 * span, 0.45 * rCore);
    const chordHitsOutside = (cand) => {
      for (const t of [0.4, 0.55]) {
        const cx = cand[0] + (tipPt[0] - cand[0]) * t;
        const cy = cand[1] + (tipPt[1] - cand[1]) * t;
        if (!pointInPolygon(cx, cy, bodyPoly)) return true;
      }
      return false;
    };
    for (let i = coords.length - 1; i >= Math.max(tipIdxInCoords + 2, coords.length - 1 - shoulderMaxAdvance); i--) {
      const cand = coords[i];
      const segLen = Math.hypot(tipPt[0] - cand[0], tipPt[1] - cand[1]);
      if (segLen < minLenAfterShift) break;
      rootIdxInCoords = i;
      if (cand[2] <= shoulderTargetR && !chordHitsOutside(cand)) break;
    }
    const rootPt = coords[rootIdxInCoords];

    // Ensure both root and tip lie strictly inside the body polygon.
    const midIdx = Math.floor((tipIdxInCoords + rootIdxInCoords) * 0.5);
    const midPath = coords[midIdx];
    const [rx, ry] = ensurePointInside(rootPt[0], rootPt[1], midPath[0], midPath[1], bodyPoly);
    const [tx, ty] = ensurePointInside(tipPt[0], tipPt[1], midPath[0], midPath[1], bodyPoly);

    const len = Math.hypot(tx - rx, ty - ry);
    if (len < Math.max(0.14 * span, 0.1)) continue;

    // Recompute average half-width on the refined [tip ... root] limb segment.
    let limbSumR = 0;
    let limbCountR = 0;
    for (let i = tipIdxInCoords; i <= rootIdxInCoords; i++) {
      limbSumR += coords[i][2];
      limbCountR++;
    }
    const refinedHalfWidth = limbCountR > 0 ? limbSumR / limbCountR : avgLimbHalfWidth;

    const mx = (rx + tx) * 0.5;
    const my = (ry + ty) * 0.5;

    // Deduplicate against existing pulled limbs (op.limb) and protruding separate stroke pieces.
    let duplicatesExisting = false;
    for (const limbLine of existingLimbs) {
      const dTip = pointToPolylineDist(tx, ty, limbLine);
      const dMid = pointToPolylineDist(mx, my, limbLine);
      const dRawTip = pointToPolylineDist(rawTip[0], rawTip[1], limbLine);
      if (dTip < dedupThresh || dMid < dedupThresh * 0.85 || dRawTip < dedupThresh) {
        duplicatesExisting = true;
        break;
      }
    }
    if (duplicatesExisting) continue;

    const radius = clamp(refinedHalfWidth * 1.6, 0.14, 0.38);
    bones.push({
      root: [rx, ry],
      tip: [tx, ty],
      radius,
      prominence: rawGeo
    });
  }

  if (!bones.length) return [];

  // Keep the most prominent protrusions, collapsing any two bones that share the same
  // root and point in nearly the same direction into the same rounded head/snout.
  bones.sort((a, b) => b.prominence - a.prominence);
  const selected = [];
  for (const cand of bones) {
    if (selected.length >= maxBones) break;
    const cdx = cand.tip[0] - cand.root[0];
    const cdy = cand.tip[1] - cand.root[1];
    const clen = Math.max(Math.hypot(cdx, cdy), 1e-6);
    let duplicate = false;
    for (const prev of selected) {
      const tipDist = Math.hypot(cand.tip[0] - prev.tip[0], cand.tip[1] - prev.tip[1]);
      const rootDist = Math.hypot(cand.root[0] - prev.root[0], cand.root[1] - prev.root[1]);
      if (tipDist < 0.18 * span && rootDist < 0.1 * span) {
        const pdx = prev.tip[0] - prev.root[0];
        const pdy = prev.tip[1] - prev.root[1];
        const plen = Math.max(Math.hypot(pdx, pdy), 1e-6);
        const cosAng = (cdx * pdx + cdy * pdy) / (clen * plen);
        if (cosAng > 0.88) { // < ~28 degrees
          duplicate = true;
          break;
        }
      }
    }
    if (!duplicate) selected.push(cand);
  }

  return classifyAndNameBones(selected, cx, cy, localBox);
}
