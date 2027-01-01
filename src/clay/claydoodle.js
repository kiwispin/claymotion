// claydoodle.js: a drawing becomes a clay creature.
//
//   const d = kit.doodle([{ points: [[0, 0], [0.4, 1], ...], color: 0xe2542f }]);
//   scene.add(d.group);
//   d.pose({ squash: 0.9, bend: 0.1 });       // any time, on twos like everything else
//
// A stroke is a line somebody drew, as [x, y] points in world units with y up. A stroke that comes back to where it
// started is filled and swells up like a cushion; an open one is rolled as a coil. The first stroke is the body and
// gets eyes. Later strokes are more clay stuck onto it: legs, ears, a tail, a stripe across the belly.
//
// Every mesh keeps its shape at rest and is bent on the processor for each pose. Somebody who
// holds still is not bent again. Shadows, picking and model export all see the bent shape with no shader of their own.
// With { gpu: true } the vertex shader bends it instead (section 7), and d.bake() gives the processor the bent shape.

import * as THREE from 'three';
import { sd, op, clay, handmade, sculpt, noise3 } from './claykit.js';
import { STICKERS } from './claystickers.js';

const { min, max, abs, hypot, sqrt, sin, cos, PI } = Math;
const clamp = (v, a, b) => max(a, min(b, v));

// ---------------------------------------------------------------------------------------------------------------
// 1. The line. A hand shakes and a mouse steps, so even out the spacing and take the jitter off, keeping corners.

export function tidy(points, step) {
  const pts = [points[0]];
  let left = step;
  for (let i = 1; i < points.length; i++) {
    let [ax, ay] = points[i - 1]; const [bx, by] = points[i];
    let l = hypot(bx - ax, by - ay);
    while (l >= left) { const t = left / l; ax += (bx - ax) * t; ay += (by - ay) * t; pts.push([ax, ay]); l -= left; left = step; }
    left -= l;
  }
  pts.push(points.at(-1));
  for (let pass = 0; pass < 5; pass++) for (let i = 1; i < pts.length - 1; i++) {
    pts[i] = [0, 1].map((k) => pts[i][k] * 0.5 + (pts[i - 1][k] + pts[i + 1][k]) * 0.25);
  }
  return pts;
}

const box = (pts) => { const b = [Infinity, Infinity, -Infinity, -Infinity]; for (const [x, y] of pts) { b[0] = min(b[0], x); b[1] = min(b[1], y); b[2] = max(b[2], x); b[3] = max(b[3], y); } return b; };
const area = (p) => abs(p.reduce((s, [x, y], i) => { const [u, v] = p[(i + 1) % p.length]; return s + x * v - u * y; }, 0)) / 2;

// People rarely close a shape exactly: a gap up to a third of its size still means "this is a thing", as long as it
// holds some area.
export function isClosed(points) {
  const b = box(points), size = hypot(b[2] - b[0], b[3] - b[1]), [a, z] = [points[0], points.at(-1)];
  const gap = hypot(a[0] - z[0], a[1] - z[1]), w = b[2] - b[0], h = b[3] - b[1];
  if (gap < min(w, h) * 0.8 && area(points) > w * h * 0.56) return true;                        // four fifths of a circle: a child's circle
  return gap < size * 0.34 && area(points) > size * size * 0.06;
}

// ---------------------------------------------------------------------------------------------------------------
// 2. The swelling. A sheet held at the outline and blown up from inside has a height whose square solves
//    laplacian(u) = -4 with u = 0 along the outline: a circle gives exactly a ball, and any other shape gives the
//    cushion it would make, with no ridges down the middle.

function inside(polys, g) {
  const edges = polys.flatMap((p) => p.map((a, i) => [a, p[(i + 1) % p.length]])), out = new Uint8Array(g.nx * g.ny);
  for (let j = 0; j < g.ny; j++) {
    const y = g.y0 + j * g.cell + g.cell * 1e-3, xs = [];
    for (const [a, b] of edges) if ((a[1] > y) !== (b[1] > y)) xs.push([a[0] + ((y - a[1]) * (b[0] - a[0])) / (b[1] - a[1]), b[1] > a[1] ? 1 : -1]);
    xs.sort((p, q) => p[0] - q[0]);
    for (let i = 0, n = 0, w = 0; i < g.nx; i++) { const x = g.x0 + i * g.cell; while (n < xs.length && xs[n][0] < x) w += xs[n++][1]; out[i + g.nx * j] = w !== 0 ? 1 : 0; }
  }
  return out;
}

function outlineDistance(polys, g) {
  const d = new Float32Array(g.nx * g.ny).fill(1e9);
  for (const p of polys) for (let i = 0; i < p.length; i++) {
    const [ax, ay] = p[i], [bx, by] = p[(i + 1) % p.length], ex = bx - ax, ey = by - ay, l = ex * ex + ey * ey || 1e-9, reach = 6 * g.cell + sqrt(l);
    const cx = (ax + bx) / 2, cy = (ay + by) / 2;
    for (let j = max(0, Math.floor((cy - reach - g.y0) / g.cell)); j <= min(g.ny - 1, Math.ceil((cy + reach - g.y0) / g.cell)); j++)
      for (let k = max(0, Math.floor((cx - reach - g.x0) / g.cell)); k <= min(g.nx - 1, Math.ceil((cx + reach - g.x0) / g.cell)); k++) {
        const x = g.x0 + k * g.cell - ax, y = g.y0 + j * g.cell - ay, t = clamp((x * ex + y * ey) / l, 0, 1), q = k + g.nx * j;
        d[q] = min(d[q], hypot(x - ex * t, y - ey * t));
      }
  }
  return d;
}

// 1D squared Euclidean distance transform (Felzenszwalb & Huttenlocher) so exterior distance stays smooth and
// exact everywhere in the padded grid instead of hitting a flat clamp that breaks cushion()'s gradient.
function edt1d(f, n, out, v, z) {
  let k = 0; v[0] = 0; z[0] = -1e20; z[1] = 1e20;
  for (let q = 1; q < n; q++) {
    let s;
    do {
      const r = v[k];
      s = ((f[q] + q * q) - (f[r] + r * r)) / (2 * (q - r));
    } while (s <= z[k] && --k >= 0);
    k++; v[k] = q; z[k] = s; z[k + 1] = 1e20;
  }
  k = 0;
  for (let q = 0; q < n; q++) {
    while (z[k + 1] < q) k++;
    const dx = q - v[k];
    out[q] = dx * dx + f[v[k]];
  }
}

function fillExteriorDistance(d, mask, nx, ny, cell) {
  const n = max(nx, ny), big = 1e12, f = new Float32Array(n), out = new Float32Array(n), v = new Int32Array(n), z = new Float32Array(n + 1);
  const g = new Float32Array(nx * ny);
  // Seed from cells inside the expanded shape so distances outside measure cleanly from its true boundary.
  for (let i = 0; i < nx; i++) {
    for (let j = 0; j < ny; j++) f[j] = mask[i + nx * j] ? 0 : big;
    edt1d(f, ny, out, v, z);
    for (let j = 0; j < ny; j++) g[i + nx * j] = out[j];
  }
  for (let j = 0; j < ny; j++) {
    const row = nx * j;
    for (let i = 0; i < nx; i++) f[i] = g[row + i];
    edt1d(f, nx, out, v, z);
    for (let i = 0; i < nx; i++) {
      const q = row + i;
      if (mask[q]) continue;
      // Exact sub-cell outlineDistance is valid near the expanded rim; blend smoothly to exact grid EDT further out
      // so there is neither a discontinuity nor a flat plateau where pulled limbs cross the rim.
      const edtD = max(0, sqrt(out[i]) - 0.5) * cell;
      if (d[q] < 1e8) {
        const t = clamp((d[q] - cell * 1.0) / (cell * 1.5), 0, 1), w = t * t * (3 - 2 * t);
        d[q] = d[q] * (1 - w) + edtD * w;
      } else {
        d[q] = edtD;
      }
    }
  }
}

const SKIN_DX8 = [-1, 0, 1, -1, 1, -1, 0, 1];
const SKIN_DY8 = [-1, -1, -1, 0, 0, 1, 1, 1];
const SKIN_COST8 = [Math.SQRT2, 1, Math.SQRT2, 1, 1, Math.SQRT2, 1, Math.SQRT2];
const SKIN_FAN = [-0.45, -0.22, 0, 0.22, 0.45];

function smoothstep01(e0, e1, x) {
  const d = e1 - e0;
  if (d <= 1e-7) return x >= e1 ? 1 : 0;
  const t = clamp((x - e0) / d, 0, 1);
  return t * t * (3 - 2 * t);
}

function parseJointAngles(raw, segCount) {
  const n = max(1, segCount | 0);
  const out = new Array(n).fill(0);
  if (Array.isArray(raw)) {
    const len = min(n, raw.length);
    for (let i = 0; i < len; i++) {
      const v = Number(raw[i]);
      if (Number.isFinite(v)) out[i] = v;
    }
  } else {
    const v = Number(raw);
    if (Number.isFinite(v)) out[0] = v;
  }
  return out;
}

function isJointActive(raw) {
  if (Array.isArray(raw)) {
    for (let i = 0; i < raw.length; i++) {
      const v = Number(raw[i]);
      if (Number.isFinite(v) && abs(v) > 1e-4) return true;
    }
    return false;
  }
  const v = Number(raw);
  return Number.isFinite(v) && abs(v) > 1e-4;
}

function formatJointKey(raw) {
  if (Array.isArray(raw)) {
    const parts = [];
    for (let i = 0; i < raw.length; i++) {
      const v = Number(raw[i]);
      parts.push((Number.isFinite(v) ? v : 0).toFixed(4));
    }
    return '[' + parts.join(',') + ']';
  }
  return Number(raw).toFixed(4);
}

function resamplePolyline2D(pts, count) {
  const m = max(2, count | 0);
  const len = pts.length;
  const start = [pts[0][0], pts[0][1]];
  const end = [pts[len - 1][0], pts[len - 1][1]];
  const cum = new Float64Array(len);
  for (let i = 1; i < len; i++) {
    cum[i] = cum[i - 1] + hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
  }
  const totalArc = cum[len - 1];
  const nodes = new Array(m);
  nodes[0] = start;
  nodes[m - 1] = end;
  if (totalArc <= 1e-7) {
    for (let k = 1; k < m - 1; k++) {
      const f = k / (m - 1);
      nodes[k] = [start[0] + (end[0] - start[0]) * f, start[1] + (end[1] - start[1]) * f];
    }
    return { nodes, totalArc };
  }
  let seg = 0;
  for (let k = 1; k < m - 1; k++) {
    const target = (k / (m - 1)) * totalArc;
    while (seg < len - 2 && cum[seg + 1] < target) seg++;
    const segLen = cum[seg + 1] - cum[seg];
    const t = segLen > 1e-9 ? clamp((target - cum[seg]) / segLen, 0, 1) : 0;
    nodes[k] = [
      pts[seg][0] + (pts[seg + 1][0] - pts[seg][0]) * t,
      pts[seg][1] + (pts[seg + 1][1] - pts[seg][1]) * t
    ];
  }
  return { nodes, totalArc };
}

function cascadeNodes2D(restNodes, angles) {
  const M = restNodes.length;
  const out = new Array(M);
  for (let i = 0; i < M; i++) out[i] = [restNodes[i][0], restNodes[i][1]];
  const K = min(M - 1, angles.length);
  for (let j = K - 1; j >= 0; j--) {
    const a = angles[j];
    if (abs(a) <= 1e-6) continue;
    const ax = restNodes[j][0], ay = restNodes[j][1];
    const c = cos(a), q = sin(a);
    for (let m = j + 1; m < M; m++) {
      const dx = out[m][0] - ax, dy = out[m][1] - ay;
      out[m][0] = ax + dx * c - dy * q;
      out[m][1] = ay + dx * q + dy * c;
    }
  }
  return out;
}

function projectPolylineArc2D(pts, cum, x, y) {
  let bestD2 = Infinity, bestS = 0;
  for (let i = 1; i < pts.length; i++) {
    const ax = pts[i - 1][0], ay = pts[i - 1][1];
    const ex = pts[i][0] - ax, ey = pts[i][1] - ay;
    const l2 = ex * ex + ey * ey;
    const t = l2 > 1e-12 ? clamp(((x - ax) * ex + (y - ay) * ey) / l2, 0, 1) : 0;
    const dx = x - (ax + ex * t), dy = y - (ay + ey * t);
    const d2 = dx * dx + dy * dy;
    if (d2 < bestD2) {
      bestD2 = d2;
      bestS = cum[i - 1] + (cum[i] - cum[i - 1]) * t;
    }
  }
  return { s: bestS, d2: bestD2 };
}

function buildPieceWireRig(piece) {
  if (!piece?.attach || !piece.path || piece.path.length < 2 || !piece.base) return null;
  const path = piece.path, attach = piece.attach;
  let attachIdx = 0, bestAD2 = Infinity;
  for (let i = 0; i < path.length; i++) {
    const dx = path[i][0] - attach[0], dy = path[i][1] - attach[1], d2 = dx * dx + dy * dy;
    if (d2 < bestAD2) { bestAD2 = d2; attachIdx = i; }
  }
  const fwd = [];
  for (let i = attachIdx; i < path.length; i++) fwd.push([path[i][0], path[i][1]]);
  const bwd = [];
  for (let i = attachIdx; i >= 0; i--) bwd.push([path[i][0], path[i][1]]);
  const arcOf = (arr) => {
    let s = 0;
    for (let i = 1; i < arr.length; i++) s += hypot(arr[i][0] - arr[i - 1][0], arr[i][1] - arr[i - 1][1]);
    return s;
  };
  const fwdArc = arcOf(fwd), bwdArc = arcOf(bwd);
  const mainPts = fwdArc >= bwdArc ? fwd : bwd;
  const otherPts = fwdArc >= bwdArc ? bwd : fwd;
  if (mainPts.length < 2) return null;
  const mainCum = new Float64Array(mainPts.length);
  for (let i = 1; i < mainPts.length; i++) {
    mainCum[i] = mainCum[i - 1] + hypot(mainPts[i][0] - mainPts[i - 1][0], mainPts[i][1] - mainPts[i - 1][1]);
  }
  const totalArc = mainCum[mainPts.length - 1];
  if (totalArc < 1e-4) return null;
  const otherCum = otherPts.length >= 2 ? new Float64Array(otherPts.length) : null;
  if (otherCum) {
    for (let i = 1; i < otherPts.length; i++) {
      otherCum[i] = otherCum[i - 1] + hypot(otherPts[i][0] - otherPts[i - 1][0], otherPts[i][1] - otherPts[i - 1][1]);
    }
  }
  const M = totalArc < 0.28 ? 3 : totalArc <= 0.72 ? 4 : 5;
  const { nodes: restNodes } = resamplePolyline2D(mainPts, M);
  const K = M - 1;
  const segLen = totalArc / K;
  const rCoil = max(piece.r || 0.05, 0.025);
  const h0 = clamp(rCoil * 1.4, 0.035, min(totalArc * 0.30, segLen * 0.85));
  const hInt = clamp(rCoil * 1.05, 0.035, max(0.035, segLen * 0.65));

  const base = piece.base, n = base.length / 3;
  const split = piece.mesh?.geometry?.split, n0 = split ? split.from : n;
  const sMain = new Float32Array(n);
  const sOther = piece.both && otherCum ? new Float32Array(n) : null;
  const isMain = new Uint8Array(n);
  for (let i = 0; i < n0; i++) {
    const x = base[i * 3], y = base[i * 3 + 1];
    const pm = projectPolylineArc2D(mainPts, mainCum, x, y);
    if (otherCum && otherPts.length >= 2) {
      const po = projectPolylineArc2D(otherPts, otherCum, x, y);
      if (po.d2 < pm.d2 - 1e-9) {
        sMain[i] = 0;
        if (sOther) sOther[i] = po.s;
        isMain[i] = 0;
        continue;
      }
    }
    sMain[i] = pm.s;
    isMain[i] = 1;
  }
  if (split) {
    const ends = split.ends;
    for (let e = 0, k = n0; k < n; e += 2, k++) {
      const ea = ends[e], eb = ends[e + 1];
      sMain[k] = 0.5 * (sMain[ea] + sMain[eb]);
      if (sOther) sOther[k] = 0.5 * (sOther[ea] + sOther[eb]);
      isMain[k] = (isMain[ea] || isMain[eb]) ? 1 : 0;
    }
  }
  const segWeights = new Array(K);
  const w0 = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const s = isMain[i] ? sMain[i] : (sOther ? sOther[i] : 0);
    w0[i] = smoothstep01(0, h0, s);
  }
  segWeights[0] = w0;
  const segCenters = [0];
  const segHalfWidths = [h0];
  for (let j = 1; j < K; j++) {
    const sj = j * segLen;
    segCenters.push(sj);
    segHalfWidths.push(hInt);
    const wj = new Float32Array(n);
    const lo = sj - hInt, hi = sj + hInt;
    for (let i = 0; i < n; i++) {
      if (w0[i] > 1e-4 && sMain[i] > lo) {
        wj[i] = w0[i] * smoothstep01(lo, hi, sMain[i]);
      }
    }
    segWeights[j] = wj;
  }
  return {
    restNodes,
    segWeights,
    totalArc,
    mainPts,
    mainCum,
    otherPts: sOther ? otherPts : null,
    otherCum: sOther ? otherCum : null,
    both: Boolean(piece.both),
    segCenters,
    segHalfWidths
  };
}

// Compact 2D silhouette occupancy + interior Euclidean Distance Transform grid for rigid-limb branch skinning.
// Built once per body sculpt and cached on body._skinGrid.
function buildBodySkinGrid(body, hasPulls = false) {
  const base = body.base;
  const split = body.mesh.geometry.split;
  const n0 = split ? split.from : base.length / 3;
  const end0 = n0 * 3;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i < end0; i += 3) {
    const x = base[i], y = base[i + 1];
    if (x < x0) x0 = x; if (x > x1) x1 = x;
    if (y < y0) y0 = y; if (y > y1) y1 = y;
  }
  const w = max(x1 - x0, 1e-3), h = max(y1 - y0, 1e-3), span = max(w, h);
  const res = 56, pad = 2, cell = span / (res - 1);
  const nx = Math.ceil(w / cell) + 1 + pad * 2, ny = Math.ceil(h / cell) + 1 + pad * 2;
  const gx0 = x0 - pad * cell, gy0 = y0 - pad * cell, total = nx * ny;
  const occ = new Uint8Array(total);
  const s = body.swell;
  if (s) {
    for (let j = 0; j < ny; j++) {
      const sy = Math.round((gy0 + j * cell - s.y0) / s.cell);
      if (sy < 0 || sy >= s.ny) continue;
      const row = j * nx, srow = sy * s.nx;
      for (let i = 0; i < nx; i++) {
        const sx = Math.round((gx0 + i * cell - s.x0) / s.cell);
        if (sx >= 0 && sx < s.nx && s.u[srow + sx] > 0) occ[row + i] = 1;
      }
    }
  }
  const stampEnd = (!s || hasPulls) ? base.length : end0;
  const invCell = 1 / cell;
  for (let i = 0; i < stampEnd; i += 3) {
    const ix = Math.round((base[i] - gx0) * invCell), iy = Math.round((base[i + 1] - gy0) * invCell);
    if (ix >= 1 && ix < nx - 1 && iy >= 1 && iy < ny - 1) occ[iy * nx + ix] = 1;
  }
  const tmp = occ.slice();
  for (let j = 1; j < ny - 1; j++) {
    const row = j * nx;
    for (let i = 1; i < nx - 1; i++) {
      const q = row + i;
      if (!tmp[q] && (tmp[q - 1] + tmp[q + 1] + tmp[q - nx] + tmp[q + nx]) >= 3) occ[q] = 1;
    }
  }
  const dt = new Float32Array(total), big = 1e12;
  for (let i = 0; i < total; i++) dt[i] = occ[i] ? big : 0;
  const maxD = max(nx, ny);
  const f = new Float32Array(maxD), out = new Float32Array(maxD), v = new Int32Array(maxD), z = new Float32Array(maxD + 1);
  for (let x = 0; x < nx; x++) {
    for (let y = 0; y < ny; y++) f[y] = dt[y * nx + x];
    edt1d(f, ny, out, v, z);
    for (let y = 0; y < ny; y++) dt[y * nx + x] = out[y];
  }
  let rCore = 0;
  for (let y = 0; y < ny; y++) {
    const row = y * nx;
    for (let x = 0; x < nx; x++) f[x] = dt[row + x];
    edt1d(f, nx, out, v, z);
    for (let x = 0; x < nx; x++) {
      const val = occ[row + x] ? sqrt(out[x]) * cell : 0;
      dt[row + x] = val;
      if (val > rCore) rCore = val;
    }
  }
  return { nx, ny, gx0, gy0, cell, occ, dt, rCore, total };
}

// Compute multi-node pipe-cleaner wire rigs via pivot-centered V-barrier + harmonic Laplace collar solve:
// segment 0 keeps the exact proven V-cut A--R--B + 32-SOR harmonic collar (w_branch), while interior beads
// j = 1..K-1 blend smoothly along a geodesic arc-length field sGrid centered right at each bead restNodes[j].
function computeWireRigs(body, bones, hasPulls = false, eyes = [], otherTips = []) {
  const grid = body._skinGrid ??= buildBodySkinGrid(body, hasPulls);
  const { nx, ny, gx0, gy0, cell, occ, dt, rCore, total } = grid;
  const base = body.base, n = base.length / 3;
  const split = body.mesh.geometry.split, n0 = split ? split.from : n;
  const invCell = 1 / cell, INF = 1e20;

  let hKeys = new Float32Array(max(256, total * 4)), hVals = new Int32Array(hKeys.length), hSize = 0;
  const hPush = (key, val) => {
    if (hSize === hKeys.length) {
      const nk = new Float32Array(hKeys.length * 2), nv = new Int32Array(hVals.length * 2);
      nk.set(hKeys); nv.set(hVals); hKeys = nk; hVals = nv;
    }
    let i = hSize++;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (hKeys[p] <= key) break;
      hKeys[i] = hKeys[p]; hVals[i] = hVals[p]; i = p;
    }
    hKeys[i] = key; hVals[i] = val;
  };
  const hPop = () => {
    const top = hVals[0], last = --hSize;
    if (last > 0) {
      const lk = hKeys[last], lv = hVals[last];
      let i = 0;
      for (;;) {
        let l = (i << 1) + 1;
        if (l >= last) break;
        const r = l + 1;
        if (r < last && hKeys[r] < hKeys[l]) l = r;
        if (hKeys[l] >= lk) break;
        hKeys[i] = hKeys[l]; hVals[i] = hVals[l]; i = l;
      }
      hKeys[i] = lk; hVals[i] = lv;
    }
    return top;
  };

  const toCell = (x, y) => {
    const ix = clamp(Math.round((x - gx0) * invCell), 1, nx - 2);
    const iy = clamp(Math.round((y - gy0) * invCell), 1, ny - 2);
    if (occ[iy * nx + ix]) return iy * nx + ix;
    let best = -1, bd = Infinity;
    for (let r = 1; r <= 12 && best < 0; r++) {
      for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
        const ax = ix + dx, ay = iy + dy;
        if (ax < 1 || ax >= nx - 1 || ay < 1 || ay >= ny - 1 || !occ[ay * nx + ax]) continue;
        const dd = dx * dx + dy * dy;
        if (dd < bd) { bd = dd; best = ay * nx + ax; }
      }
    }
    return best >= 0 ? best : iy * nx + ix;
  };

  const isInsideOcc = (x, y) => {
    const ix = Math.round((x - gx0) * invCell), iy = Math.round((y - gy0) * invCell);
    return ix >= 1 && ix < nx - 1 && iy >= 1 && iy < ny - 1 && occ[iy * nx + ix] === 1;
  };

  const castRayExit = (wx, wy, dx, dy) => {
    const step = cell * 0.45, maxS = max(nx, ny) * cell;
    for (let s = step; s < maxS; s += step) {
      const x = wx + dx * s, y = wy + dy * s;
      const ix = Math.round((x - gx0) * invCell), iy = Math.round((y - gy0) * invCell);
      if (ix < 0 || ix >= nx || iy < 0 || iy >= ny || !occ[iy * nx + ix]) return { x, y, dist: s };
    }
    return { x: wx + dx * maxS, y: wy + dy * maxS, dist: maxS };
  };

  const castSide = (wx, wy, tx, ty, sgn) => {
    const nx0 = -ty * sgn, ny0 = tx * sgn;
    let best = null;
    for (let ai = 0; ai < SKIN_FAN.length; ai++) {
      const ang = SKIN_FAN[ai], c = cos(ang), s = sin(ang);
      const h = castRayExit(wx, wy, nx0 * c - ny0 * s, nx0 * s + ny0 * c);
      if (!best || h.dist < best.dist) best = h;
    }
    return best;
  };

  const dist = new Float32Array(total), visited = new Uint8Array(total), parent = new Int32Array(total);
  const barrier = new Uint8Array(total), owner = new Int8Array(total), bfsQ = new Int32Array(total);
  const dPos = new Float32Array(total), dNeg = new Float32Array(total);
  const pinned = new Uint8Array(total), wGrid = new Float32Array(total), wTmp = new Float32Array(total);
  const sGrid = new Float32Array(total);

  const drawBarrierSeg = (ax, ay, bx, by, tipX, tipY) => {
    const d = hypot(bx - ax, by - ay), steps = max(2, Math.ceil(d / (cell * 0.35)));
    const tipGuard2 = (cell * 1.4) ** 2;
    let pix = -1, piy = -1;
    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      const ix = Math.round((ax + (bx - ax) * t - gx0) * invCell);
      const iy = Math.round((ay + (by - ay) * t - gy0) * invCell);
      if (ix < 0 || ix >= nx || iy < 0 || iy >= ny) continue;
      const ex = gx0 + ix * cell - tipX, ey = gy0 + iy * cell - tipY;
      if (ex * ex + ey * ey < tipGuard2) continue;
      barrier[iy * nx + ix] = 1;
      if (pix >= 0 && pix !== ix && piy !== iy && pix < nx) barrier[iy * nx + pix] = 1;
      pix = ix; piy = iy;
    }
  };

  const allTipCells = bones.map((b) => toCell(b.tip[0], b.tip[1]));
  const extraTipCells = otherTips.map((t) => toCell(t[0], t[1]));
  const maxFx = nx - 1.001, maxFy = ny - 1.001;
  const sampleGrid = (arr, wx, wy) => {
    const fx = clamp((wx - gx0) * invCell, 0, maxFx);
    const fy = clamp((wy - gy0) * invCell, 0, maxFy);
    const ix = fx | 0, iy = fy | 0, a = fx - ix, b2 = fy - iy;
    const q = iy * nx + ix;
    return (arr[q] * (1 - a) + arr[q + 1] * a) * (1 - b2) + (arr[q + nx] * (1 - a) + arr[q + nx + 1] * a) * b2;
  };

  return bones.map((b, bi) => {
    const [rx, ry] = b.root, [tx, ty] = b.tip, L = hypot(tx - rx, ty - ry);
    const w = new Float32Array(n);
    if (L < 1e-3) return { weights: w, restNodes: [[rx, ry], [tx, ty]], segWeights: [w], totalArc: 0 };
    const rootIdx = toCell(rx, ry), tipIdx = allTipCells[bi];
    const tipX = gx0 + (tipIdx % nx) * cell, tipY = gy0 + ((tipIdx / nx) | 0) * cell;

    // 1. Trace EDT-weighted medial centerline path from root to tip inside the silhouette.
    dist.fill(INF); visited.fill(0); parent.fill(-1); hSize = 0;
    dist[rootIdx] = 0; hPush(0, rootIdx);
    const invRCore = 1 / (rCore || 1);
    while (hSize > 0) {
      const u = hPop();
      if (visited[u]) continue;
      visited[u] = 1;
      if (u === tipIdx) break;
      const du = dist[u], ux = u % nx, uy = (u / nx) | 0;
      for (let k = 0; k < 8; k++) {
        const dx = SKIN_DX8[k], dy = SKIN_DY8[k], vx = ux + dx, vy = uy + dy;
        if (vx < 0 || vx >= nx || vy < 0 || vy >= ny) continue;
        const v = vy * nx + vx;
        if (!occ[v] || visited[v]) continue;
        if (dx !== 0 && dy !== 0 && !occ[uy * nx + vx] && !occ[vy * nx + ux]) continue;
        const nd = du + SKIN_COST8[k] * cell * (1 + 2.5 / (0.12 + dt[v] * invRCore));
        if (nd < dist[v]) { dist[v] = nd; parent[v] = u; hPush(nd, v); }
      }
    }
    const path = [];
    if (parent[tipIdx] >= 0 || tipIdx === rootIdx) {
      let cur = tipIdx;
      while (cur >= 0) { path.push(cur); cur = parent[cur]; }
      path.reverse();
    } else {
      path.push(rootIdx, tipIdx);
    }
    const pLen = path.length;
    const px = new Float32Array(pLen), py = new Float32Array(pLen), arc = new Float32Array(pLen);
    for (let i = 0; i < pLen; i++) {
      const idx = path[i];
      px[i] = gx0 + (idx % nx) * cell;
      py[i] = gy0 + ((idx / nx) | 0) * cell;
      if (i > 0) arc[i] = arc[i - 1] + hypot(px[i] - px[i - 1], py[i] - py[i - 1]);
    }
    const totalArc = max(arc[pLen - 1], L);

    const tangentAt = (i) => {
      const i0 = max(0, i - 2), i1 = min(pLen - 1, i + 2);
      const dx = px[i1] - px[i0], dy = py[i1] - py[i0], l = hypot(dx, dy) || 1;
      return [dx / l, dy / l];
    };
    let sumR = 0, cntR = 0;
    for (let i = 0; i < pLen; i++) {
      if (arc[i] >= 0.35 * totalArc && arc[i] <= 0.80 * totalArc) { sumR += dt[path[i]]; cntR++; }
    }
    const rLimb = max(cell * 1.8, cntR ? sumR / cntR : dt[path[pLen >> 1]]);

    // 2. Independently find first-exit anatomical creases A (left) and B (right) closest to pivot R.
    const maxSearchArc = 0.45 * totalArc;
    const pickCrease = (sgn) => {
      const samples = [];
      for (let i = 0; i < pLen && arc[i] <= maxSearchArc; i++) {
        const [ux, uy] = tangentAt(i);
        const hit = castSide(px[i], py[i], ux, uy, sgn);
        samples.push({ i, hit, dFromR: hypot(hit.x - rx, hit.y - ry), wallDist: hit.dist });
      }
      if (!samples.length) {
        const [ux, uy] = tangentAt(0);
        return castSide(rx, ry, ux, uy, sgn);
      }
      let minWall = Infinity;
      for (let si = 0; si < samples.length; si++) if (samples[si].wallDist < minWall) minWall = samples[si].wallDist;
      const wallThresh = max(rLimb * 1.45, minWall * 1.22);
      let best = samples.find((s) => s.wallDist <= wallThresh) || samples[0];
      for (let si = 0; si < samples.length; si++) {
        const s = samples[si];
        if (s.wallDist <= wallThresh * 1.25 && s.dFromR < best.dFromR) best = s;
      }
      return best.hit;
    };
    const A = pickCrease(1), B = pickCrease(-1);
    const [u0x, u0y] = tangentAt(0);

    // 3. Draw thin watertight V-barrier A -- R -- B passing directly through pivot R.
    barrier.fill(0);
    drawBarrierSeg(A.x, A.y, rx, ry, tipX, tipY);
    drawBarrierSeg(rx, ry, B.x, B.y, tipX, tipY);

    // 4. Multi-seed BFS flood fill: tip (1) vs torso behind R + all other bone/pull tips (0).
    owner.fill(-1);
    let qh = 0, qt = 0;
    owner[tipIdx] = 1; bfsQ[qt++] = tipIdx;
    let torsoSeedCount = 0;
    const addTorsoSeed = (idx) => {
      if (idx >= 0 && idx !== tipIdx && occ[idx] && !barrier[idx] && owner[idx] < 0) {
        owner[idx] = 0; bfsQ[qt++] = idx; torsoSeedCount++;
      }
    };
    const rix = Math.round((rx - gx0) * invCell), riy = Math.round((ry - gy0) * invCell);
    let backBest = -1, backBd = Infinity;
    for (let r = 1; r <= 8 && backBest < 0; r++) {
      for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
        const ax = rix + dx, ay = riy + dy;
        if (ax < 1 || ax >= nx - 1 || ay < 1 || ay >= ny - 1) continue;
        const idx = ay * nx + ax;
        if (!occ[idx] || barrier[idx] || idx === tipIdx) continue;
        const proj = (gx0 + ax * cell - rx) * u0x + (gy0 + ay * cell - ry) * u0y;
        if (proj >= -cell * 0.4) continue;
        const dd = dx * dx + dy * dy;
        if (dd < backBd) { backBd = dd; backBest = idx; }
      }
    }
    addTorsoSeed(backBest);
    for (let oj = 0; oj < allTipCells.length; oj++) {
      if (oj !== bi) addTorsoSeed(allTipCells[oj]);
    }
    for (let ej = 0; ej < extraTipCells.length; ej++) {
      addTorsoSeed(extraTipCells[ej]);
    }
    if (torsoSeedCount === 0) {
      let farIdx = -1, farD2 = -1;
      for (let i = 0; i < total; i++) {
        if (!occ[i] || barrier[i] || i === tipIdx) continue;
        const ex = gx0 + (i % nx) * cell - tipX, ey = gy0 + ((i / nx) | 0) * cell - tipY, d2 = ex * ex + ey * ey;
        if (d2 > farD2) { farD2 = d2; farIdx = i; }
      }
      addTorsoSeed(farIdx);
    }
    while (qh < qt) {
      const u = bfsQ[qh++], ou = owner[u], ux = u % nx, uy = (u / nx) | 0;
      for (let k = 0; k < 8; k++) {
        const dx = SKIN_DX8[k], dy = SKIN_DY8[k], vx = ux + dx, vy = uy + dy;
        if (vx < 0 || vx >= nx || vy < 0 || vy >= ny) continue;
        const v = vy * nx + vx;
        if (!occ[v] || barrier[v] || owner[v] >= 0) continue;
        if (dx !== 0 && dy !== 0 && (!occ[uy * nx + vx] || barrier[uy * nx + vx]) && (!occ[vy * nx + ux] || barrier[vy * nx + ux])) continue;
        owner[v] = ou; bfsQ[qt++] = v;
      }
    }

    // 5. Socket-bounded signed geodesic collar distances from barrier A -- R -- B.
    const hFwd = clamp(rLimb * 0.78, cell * 2.1, min(0.13, totalArc * 0.34));
    const hBack = clamp(rLimb * 0.72, cell * 2.0, min(0.12, totalArc * 0.32));
    const rSocket = max(hypot(A.x - rx, A.y - ry), hypot(B.x - rx, B.y - ry), rLimb) + cell * 0.2;
    const runGeo = (targetOwner, limit, outDist, maxRadFromR = Infinity) => {
      outDist.fill(INF); visited.fill(0); hSize = 0;
      for (let i = 0; i < total; i++) {
        if (!occ[i] || !barrier[i]) continue;
        outDist[i] = 0; hPush(0, i);
      }
      const r2Max = maxRadFromR * maxRadFromR;
      while (hSize > 0) {
        const u = hPop();
        if (visited[u]) continue;
        visited[u] = 1;
        const du = outDist[u];
        if (du >= limit) break;
        const ux = u % nx, uy = (u / nx) | 0;
        for (let k = 0; k < 8; k++) {
          const dx = SKIN_DX8[k], dy = SKIN_DY8[k], vx = ux + dx, vy = uy + dy;
          if (vx < 0 || vx >= nx || vy < 0 || vy >= ny) continue;
          const v = vy * nx + vx;
          if (!occ[v] || visited[v] || owner[v] !== targetOwner) continue;
          if (dx !== 0 && dy !== 0 && !occ[uy * nx + vx] && !occ[vy * nx + ux]) continue;
          if (r2Max < 1e18) {
            const ex = gx0 + vx * cell - rx, ey = gy0 + vy * cell - ry;
            if (ex * ex + ey * ey > r2Max) continue;
          }
          const nd = du + SKIN_COST8[k] * cell;
          if (nd < outDist[v] && nd < limit) { outDist[v] = nd; hPush(nd, v); }
        }
      }
    };
    runGeo(1, hFwd, dPos);
    runGeo(0, hBack, dNeg, rSocket);

    // 6. Harmonic Laplace collar solve (∇²w = 0, Neumann on outline) over unpinned socket cells.
    pinned.fill(0); wGrid.fill(0);
    const invSpan = 1 / (hBack + hFwd);
    const freeCells = [];
    for (let i = 0; i < total; i++) {
      if (!occ[i]) continue;
      if (owner[i] === 1 && dPos[i] >= hFwd) {
        wGrid[i] = 1; pinned[i] = 1;
      } else if (owner[i] === 0 && dNeg[i] >= hBack) {
        wGrid[i] = 0; pinned[i] = 1;
      } else {
        const sd = barrier[i] ? 0 : (owner[i] === 1 ? dPos[i] : -dNeg[i]);
        wGrid[i] = clamp((sd + hBack) * invSpan, 0, 1);
        freeCells.push(i);
      }
    }
    for (let ei = 0; ei < eyes.length; ei++) {
      const e = eyes[ei];
      if (!e?.p) continue;
      const ex = e.p[0], ey = e.p[1], er = e.r;
      if (hypot(rx - ex, ry - ey) < er * 1.55) continue;
      const pinR2 = (er * 1.05) ** 2;
      for (let k = 0; k < freeCells.length; k++) {
        const q = freeCells[k];
        if (owner[q] === 1) continue;
        const dx = gx0 + (q % nx) * cell - ex, dy = gy0 + ((q / nx) | 0) * cell - ey;
        if (dx * dx + dy * dy <= pinR2) { wGrid[q] = 0; pinned[q] = 1; }
      }
    }
    for (let oj = 0; oj < allTipCells.length; oj++) {
      if (oj !== bi) { wGrid[allTipCells[oj]] = 0; pinned[allTipCells[oj]] = 1; }
    }
    for (let ej = 0; ej < extraTipCells.length; ej++) {
      const ec = extraTipCells[ej];
      if (ec !== tipIdx) { wGrid[ec] = 0; pinned[ec] = 1; }
    }
    const omega = 1.65;
    for (let iter = 0; iter < 32; iter++) {
      for (let k = 0; k < freeCells.length; k++) {
        const q = freeCells[k];
        if (pinned[q]) continue;
        let sum = 0, cnt = 0;
        if (occ[q - 1]) { sum += wGrid[q - 1]; cnt++; }
        if (occ[q + 1]) { sum += wGrid[q + 1]; cnt++; }
        if (occ[q - nx]) { sum += wGrid[q - nx]; cnt++; }
        if (occ[q + nx]) { sum += wGrid[q + nx]; cnt++; }
        if (cnt) wGrid[q] = clamp(wGrid[q] + omega * (sum / cnt - wGrid[q]), 0, 1);
      }
    }
    // Extrapolate 1 cell beyond occ so rim vertices sample cleanly without edge drop-off.
    wTmp.set(wGrid);
    for (let j = 1; j < ny - 1; j++) {
      const row = j * nx;
      for (let i = 1; i < nx - 1; i++) {
        const q = row + i;
        if (occ[q]) continue;
        let sum = 0, cnt = 0;
        for (let k = 0; k < 8; k++) {
          const ni = (j + SKIN_DY8[k]) * nx + (i + SKIN_DX8[k]);
          if (occ[ni]) { sum += wGrid[ni]; cnt++; }
        }
        if (cnt) wTmp[q] = sum / cnt;
      }
    }
    wGrid.set(wTmp);

    // 7. Bilinearly sample w_branch (segment 0) onto coarse mesh vertices and propagate to refine() midpoints.
    for (let i = 0; i < n0; i++) {
      const val = sampleGrid(wGrid, base[i * 3], base[i * 3 + 1]);
      if (val > 1e-4) w[i] = val;
    }
    if (split) {
      const ends = split.ends;
      for (let e = 0, k = n0; k < n; e += 2, k++) w[k] = 0.5 * (w[ends[e]] + w[ends[e + 1]]);
    }

    // 8. Resample M evenly-spaced restNodes along the smooth centerline (user curve / pull path / medial axis).
    const hasUserCurve = Array.isArray(b.points) && b.points.length >= 3;
    let centerPts;
    if (hasUserCurve) {
      centerPts = [[rx, ry]];
      for (let i = 1; i < b.points.length - 1; i++) {
        const pt = b.points[i];
        if (isInsideOcc(pt[0], pt[1])) {
          centerPts.push([pt[0], pt[1]]);
        } else {
          const ci = toCell(pt[0], pt[1]);
          centerPts.push([gx0 + (ci % nx) * cell, gy0 + ((ci / nx) | 0) * cell]);
        }
      }
      centerPts.push([tx, ty]);
    } else if (Array.isArray(b.path) && b.path.length >= 2) {
      centerPts = [[rx, ry]];
      for (let i = 1; i < b.path.length - 1; i++) {
        const pt = b.path[i];
        if (isInsideOcc(pt[0], pt[1])) {
          centerPts.push([pt[0], pt[1]]);
        } else {
          const ci = toCell(pt[0], pt[1]);
          centerPts.push([gx0 + (ci % nx) * cell, gy0 + ((ci / nx) | 0) * cell]);
        }
      }
      centerPts.push([tx, ty]);
    } else {
      centerPts = [[rx, ry]];
      for (let i = 1; i < pLen - 1; i++) centerPts.push([px[i], py[i]]);
      centerPts.push([tx, ty]);
      for (let pass = 0; pass < 3; pass++) {
        for (let i = 1; i < centerPts.length - 1; i++) {
          const sx = centerPts[i][0] * 0.5 + (centerPts[i - 1][0] + centerPts[i + 1][0]) * 0.25;
          const sy = centerPts[i][1] * 0.5 + (centerPts[i - 1][1] + centerPts[i + 1][1]) * 0.25;
          if (isInsideOcc(sx, sy)) { centerPts[i][0] = sx; centerPts[i][1] = sy; }
        }
      }
    }
    let centerArc = 0;
    for (let i = 1; i < centerPts.length; i++) {
      centerArc += hypot(centerPts[i][0] - centerPts[i - 1][0], centerPts[i][1] - centerPts[i - 1][1]);
    }
    const wireArc = max(centerArc, L);
    let M = wireArc < 0.28 ? 3 : wireArc <= 0.72 ? 4 : 5;
    if (hasUserCurve) M = max(M, min(6, b.points.length));
    const { nodes: restNodes } = resamplePolyline2D(centerPts, M);
    const K = M - 1;

    // 9. Compute centerline-orthogonal geodesic arc-length field sGrid across ALL of owner === 1:
    // multi-source Dijkstra from the smooth centerline centerPts inside owner === 1 gives every limb cell
    // the exact centerline arc-length of its geodesically closest centerline point (perpendicular to curved
    // tails and slanted shoulders, never leaking outside owner === 1), followed by light in-limb smoothing.
    const sDist = dPos; // reuse scratch Float32Array(total)
    sDist.fill(INF); sGrid.fill(0); visited.fill(0); hSize = 0;
    let cumArc = 0;
    const seedCenterPt = (wx, wy, sVal) => {
      const ix = clamp(Math.round((wx - gx0) * invCell), 1, nx - 2);
      const iy = clamp(Math.round((wy - gy0) * invCell), 1, ny - 2);
      const q = iy * nx + ix;
      if (occ[q] && (owner[q] === 1 || barrier[q])) {
        if (sDist[q] > 0) {
          sDist[q] = 0; sGrid[q] = sVal; hPush(0, q);
        }
      }
    };
    seedCenterPt(centerPts[0][0], centerPts[0][1], 0);
    for (let i = 1; i < centerPts.length; i++) {
      const ax = centerPts[i - 1][0], ay = centerPts[i - 1][1];
      const bx = centerPts[i][0], by = centerPts[i][1];
      const segL = hypot(bx - ax, by - ay);
      const steps = max(1, Math.ceil(segL / (cell * 0.45)));
      for (let st = 1; st <= steps; st++) {
        const f = st / steps;
        seedCenterPt(ax + (bx - ax) * f, ay + (by - ay) * f, cumArc + segL * f);
      }
      cumArc += segL;
    }
    if (hSize === 0 && occ[tipIdx]) {
      sDist[tipIdx] = 0; sGrid[tipIdx] = wireArc; hPush(0, tipIdx);
    }
    while (hSize > 0) {
      const u = hPop();
      if (visited[u]) continue;
      visited[u] = 1;
      const du = sDist[u], su = sGrid[u], ux = u % nx, uy = (u / nx) | 0;
      for (let k = 0; k < 8; k++) {
        const dx = SKIN_DX8[k], dy = SKIN_DY8[k], vx = ux + dx, vy = uy + dy;
        if (vx < 0 || vx >= nx || vy < 0 || vy >= ny) continue;
        const v = vy * nx + vx;
        if (!occ[v] || visited[v] || owner[v] !== 1) continue;
        if (dx !== 0 && dy !== 0 && !occ[uy * nx + vx] && !occ[vy * nx + ux]) continue;
        const nd = du + SKIN_COST8[k] * cell;
        if (nd < sDist[v]) { sDist[v] = nd; sGrid[v] = su; hPush(nd, v); }
      }
    }
    // Collect owner === 1 cells once for fast smoothing and per-bead harmonic Laplace solves.
    const limbCells = [];
    for (let i = 0; i < total; i++) {
      if (occ[i] && owner[i] === 1) limbCells.push(i);
    }
    // Gentle in-limb smoothing removes Voronoi seams on concave bends while preserving endpoints.
    for (let iter = 0; iter < 6; iter++) {
      for (let k = 0; k < limbCells.length; k++) {
        const q = limbCells[k];
        if (sDist[q] === 0) continue; // keep centerline cells exact
        let sum = 0, cnt = 0;
        if (occ[q - 1] && (owner[q - 1] === 1 || barrier[q - 1])) { sum += sGrid[q - 1]; cnt++; }
        if (occ[q + 1] && (owner[q + 1] === 1 || barrier[q + 1])) { sum += sGrid[q + 1]; cnt++; }
        if (occ[q - nx] && (owner[q - nx] === 1 || barrier[q - nx])) { sum += sGrid[q - nx]; cnt++; }
        if (occ[q + nx] && (owner[q + nx] === 1 || barrier[q + nx])) { sum += sGrid[q + nx]; cnt++; }
        if (cnt) sGrid[q] = sGrid[q] * 0.5 + (sum / cnt) * 0.5;
      }
    }

    // Solve per-bead harmonic Laplace collar segWeights[j] (j = 1..K-1) centered right at restNodes[j]:
    // harmonic weights minimize max |∇w| over [sj - hj, sj + hj] with Neumann BC on the silhouette,
    // preventing inner-crease triangle flips even on thick clay hips/elbows while hitting 0/1 at adjacent beads.
    const segLen = wireArc / K;
    const segWeights = new Array(K);
    segWeights[0] = w;
    for (let j = 1; j < K; j++) {
      const sj = (j / K) * wireArc;
      const beadCell = toCell(restNodes[j][0], restNodes[j][1]);
      const rAtBead = max(rLimb, dt[beadCell]);
      const hj = clamp(rAtBead * 0.90, cell * 2.2, max(cell * 2.2, segLen * 0.88));
      const lo = sj - hj, hi = sj + hj, invBand = 1 / (hi - lo);

      wGrid.fill(0);
      const bandCells = [];
      for (let k = 0; k < limbCells.length; k++) {
        const q = limbCells[k];
        const sq = sGrid[q];
        if (sq >= hi) {
          wGrid[q] = 1;
        } else if (sq <= lo) {
          wGrid[q] = 0;
        } else {
          wGrid[q] = clamp((sq - lo) * invBand, 0, 1);
          bandCells.push(q);
        }
      }
      for (let iter = 0; iter < 24; iter++) {
        for (let k = 0; k < bandCells.length; k++) {
          const q = bandCells[k];
          let sum = 0, cnt = 0;
          if (occ[q - 1]) { sum += wGrid[q - 1]; cnt++; }
          if (occ[q + 1]) { sum += wGrid[q + 1]; cnt++; }
          if (occ[q - nx]) { sum += wGrid[q - nx]; cnt++; }
          if (occ[q + nx]) { sum += wGrid[q + nx]; cnt++; }
          if (cnt) wGrid[q] = clamp(wGrid[q] + omega * (sum / cnt - wGrid[q]), 0, 1);
        }
      }
      // Extrapolate 1 cell beyond occ so rim vertices sample cleanly without edge drop-off.
      wTmp.set(wGrid);
      for (let jj = 1; jj < ny - 1; jj++) {
        const row = jj * nx;
        for (let ii = 1; ii < nx - 1; ii++) {
          const q = row + ii;
          if (occ[q]) continue;
          let sum = 0, cnt = 0;
          for (let k = 0; k < 8; k++) {
            const ni = (jj + SKIN_DY8[k]) * nx + (ii + SKIN_DX8[k]);
            if (occ[ni]) { sum += wGrid[ni]; cnt++; }
          }
          if (cnt) wTmp[q] = sum / cnt;
        }
      }
      wGrid.set(wTmp);

      const wj = new Float32Array(n);
      for (let i = 0; i < n0; i++) {
        const wb = w[i];
        if (wb > 1e-4) {
          const val = wb * sampleGrid(wGrid, base[i * 3], base[i * 3 + 1]);
          if (val > 1e-4) wj[i] = val;
        }
      }
      if (split) {
        const ends = split.ends;
        for (let e = 0, k = n0; k < n; e += 2, k++) {
          wj[k] = 0.5 * (wj[ends[e]] + wj[ends[e + 1]]);
        }
      }
      segWeights[j] = wj;
    }

    return { weights: w, restNodes, segWeights, totalArc: wireArc };
  });
}

// Polygons (world units) -> { u, at(x, y) }: u is the squared half-thickness, positive inside.
function swell(polys, resolution = 120) {
  const b = box(polys.flat()), size = max(b[2] - b[0], b[3] - b[1]), cell = size / resolution, pad = 11;       // wide enough for u to level out all the way round, or the four sides come out grubby
  const g = { cell, x0: b[0] - pad * cell, y0: b[1] - pad * cell, nx: Math.ceil((b[2] - b[0]) / cell) + pad * 2 + 1, ny: Math.ceil((b[3] - b[1]) / cell) + pad * 2 + 1 };
  const { nx, ny } = g, mask = inside(polys, g), d = outlineDistance(polys, g), u = new Float32Array(nx * ny);
  // a little more clay all along the line, so an ear or a corner ends in a rolled tip and not in a blade
  for (let q = 0; q < d.length; q++) { const s = (mask[q] ? -d[q] : d[q]) - cell * 4; mask[q] = s < 0 ? 1 : 0; d[q] = abs(s); }
  fillExteriorDistance(d, mask, nx, ny, cell);
  let slope = size * 0.35;                                  // how steeply u falls outside: as steep as just inside
  const outside = () => { for (let q = 0; q < u.length; q++) if (!mask[q]) u[q] = -slope * d[q]; };
  outside();
  const w = 2 / (1 + PI / (0.6 * max(nx, ny))), h2 = 4 * cell * cell;
  const relax = (rounds) => { for (let r = 0; r < rounds; r++) for (let odd = 0; odd < 2; odd++) for (let j = 1; j < ny - 1; j++) for (let i = 1 + ((j + odd) & 1), q = i + nx * j; i < nx - 1; i += 2, q += 2) if (mask[q]) u[q] += w * ((u[q - 1] + u[q + 1] + u[q - nx] + u[q + nx] + h2) / 4 - u[q]); };
  relax(90);
  let sum = 0, n = 0; for (let q = 0; q < u.length; q++) if (mask[q] && d[q] < cell * 1.5 && d[q] > cell * 0.4) { sum += u[q] / d[q]; n++; }
  if (n) { slope = sum / n; outside(); relax(40); }
  return { ...g, u, slope, bounds: [b[0] - cell * 4, b[1] - cell * 4, b[2] + cell * 4, b[3] + cell * 4], peak: u.reduce((a, v) => max(a, v), 0) };
}

// u and its slope at a point, smooth enough (a quadratic spline over nine cells) that the clay shows no facets.
function sampleSwell(s) {
  const out = [0, 0, 0], { u, nx, ny, cell } = s;
  return (x, y) => {
    let fx = (x - s.x0) / cell, fy = (y - s.y0) / cell; const ox = fx, oy = fy;
    fx = clamp(fx, 1, nx - 2.001); fy = clamp(fy, 1, ny - 2.001);
    const i = Math.round(fx), j = Math.round(fy), a = fx - i, b = fy - j;
    const wx0 = 0.5 * (0.5 - a) ** 2, wx1 = 0.75 - a * a, wx2 = 0.5 * (0.5 + a) ** 2, wy0 = 0.5 * (0.5 - b) ** 2, wy1 = 0.75 - b * b, wy2 = 0.5 * (0.5 + b) ** 2;
    const q = i + nx * j, r0 = q - nx, r2 = q + nx;
    const v0 = wx0 * u[r0 - 1] + wx1 * u[r0] + wx2 * u[r0 + 1], v1 = wx0 * u[q - 1] + wx1 * u[q] + wx2 * u[q + 1], v2 = wx0 * u[r2 - 1] + wx1 * u[r2] + wx2 * u[r2 + 1];
    const dx = (r) => (a - 0.5) * u[r - 1] - 2 * a * u[r] + (a + 0.5) * u[r + 1];
    out[0] = wy0 * v0 + wy1 * v1 + wy2 * v2;
    out[1] = (wy0 * dx(r0) + wy1 * dx(q) + wy2 * dx(r2)) / cell;
    out[2] = ((b - 0.5) * v0 - 2 * b * v1 + (b + 0.5) * v2) / cell;
    const gx = ox - fx, gy = oy - fy, l = hypot(gx, gy);
    if (l > 0) {
      out[0] -= s.slope * l * cell;
      out[1] = -(s.slope * gx) / l;
      out[2] = -(s.slope * gy) / l;
    }
    return out;
  };
}

// The cushion as a true unit-speed Taubin distance estimate for F(x, y, z) = (z / depth)^2 - u(x, y).
// Dividing by |∇_{x,y,z} F| keeps |∇f| ≈ 1 at both the front face and the side rim so op.blend() and AO stay clean.
function cushion(at, depth = 0.85, slope = 0) {
  const minG2 = slope * slope;
  const invD = 1 / depth;
  return (x, y, z) => {
    const zz = z * invD, [u, ux, uy] = at(x, y);
    let g2 = ux * ux + uy * uy;
    if (u < 0 && minG2 > 0) {
      // Keep the denominator well-behaved across exterior concave medial axes where ∇u cancels to 0.
      const k = clamp(-u / (slope * 0.03 + 1e-6), 0, 1);
      g2 = max(g2, minG2 * k);
    }
    const dFdz = 2 * zz * invD;
    return (zz * zz - u) / sqrt(dFdz * dFdz + g2 + 1e-7);
  };
}

// ---------------------------------------------------------------------------------------------------------------
// 3. Pieces: one stroke, one lump of clay.

const SURFACE = { detail: 1, prints: 0.25, boil: 0, shine: 0.45, tint: 0.7, grip: 0.3, hand: 1 };

// The sculpt is coarse enough to be quick; its edge would show as short straight lines on a sharp screen. Split every
// triangle in four and lift the new points onto the curve their normals describe. Crumbs left in thin tips go too.
function refine(g) {
  const srcPos = g.attributes.position.array, srcNrm = g.attributes.normal.array, srcCol = g.attributes.color?.array;
  const old = g.index.array, n = srcPos.length / 3;
  const up = Int32Array.from({ length: n }, (_, i) => i), root = (i) => { while (up[i] !== i) i = up[i] = up[up[i]]; return i; };
  for (let i = 0; i < old.length; i += 3) { const a = root(old[i]); up[root(old[i + 1])] = a; up[root(old[i + 2])] = a; }
  const count = new Int32Array(n); for (let i = 0; i < n; i++) count[root(i)]++;
  let most = 0; for (let i = 0; i < n; i++) if (count[i] > most) most = count[i];
  const threshold = most * 0.2, triCount = old.length / 3, hasCol = Boolean(srcCol);
  // Upper bound on vertices is n + 3*triCount (actual ~ n + 1.5*triCount); pre-allocate TypedArrays to avoid boxing.
  const maxVerts = n + triCount * 3;
  const p = new Float32Array(maxVerts * 3), m = new Float32Array(maxVerts * 3), cArr = hasCol ? new Float32Array(maxVerts * 3) : null;
  p.set(srcPos); m.set(srcNrm); if (hasCol) cArr.set(srcCol);
  const idx = new Uint32Array(old.length * 4), mids = new Map();
  let vLen = n, iLen = 0;
  const mid = (a, b) => {
    const key = a < b ? a * n + b : b * n + a; let k = mids.get(key); if (k !== undefined) return k;
    k = vLen++; mids.set(key, k);
    const a3 = a * 3, b3 = b * 3, k3 = k * 3;
    const pa0 = p[a3], pa1 = p[a3 + 1], pa2 = p[a3 + 2], pb0 = p[b3], pb1 = p[b3 + 1], pb2 = p[b3 + 2];
    const ma0 = m[a3], ma1 = m[a3 + 1], ma2 = m[a3 + 2], mb0 = m[b3], mb1 = m[b3 + 1], mb2 = m[b3 + 2];
    const q0 = (pa0 + pb0) / 2, q1 = (pa1 + pb1) / 2, q2 = (pa2 + pb2) / 2;
    const vx = ma0 + mb0, vy = ma1 + mb1, vz = ma2 + mb2, l = hypot(vx, vy, vz) || 1;
    const da = (q0 - pa0) * ma0 + (q1 - pa1) * ma1 + (q2 - pa2) * ma2;
    const db = (q0 - pb0) * mb0 + (q1 - pb1) * mb1 + (q2 - pb2) * mb2;
    p[k3] = q0 - 0.375 * (da * ma0 + db * mb0); p[k3 + 1] = q1 - 0.375 * (da * ma1 + db * mb1); p[k3 + 2] = q2 - 0.375 * (da * ma2 + db * mb2);
    m[k3] = vx / l; m[k3 + 1] = vy / l; m[k3 + 2] = vz / l;
    if (hasCol) { cArr[k3] = (cArr[a3] + cArr[b3]) / 2; cArr[k3 + 1] = (cArr[a3 + 1] + cArr[b3 + 1]) / 2; cArr[k3 + 2] = (cArr[a3 + 2] + cArr[b3 + 2]) / 2; }
    return k;
  };
  for (let i = 0; i < old.length; i += 3) {
    const a = old[i], b = old[i + 1], c = old[i + 2]; if (count[root(a)] < threshold) continue;
    const x = mid(a, b), y = mid(b, c), z = mid(c, a);
    idx[iLen++] = a; idx[iLen++] = x; idx[iLen++] = z;
    idx[iLen++] = x; idx[iLen++] = b; idx[iLen++] = y;
    idx[iLen++] = z; idx[iLen++] = y; idx[iLen++] = c;
    idx[iLen++] = x; idx[iLen++] = y; idx[iLen++] = z;
  }
  const fine = new THREE.BufferGeometry();
  fine.setAttribute('position', new THREE.BufferAttribute(p.slice(0, vLen * 3), 3));
  fine.setAttribute('normal', new THREE.BufferAttribute(m.slice(0, vLen * 3), 3));
  if (hasCol) fine.setAttribute('color', new THREE.BufferAttribute(cArr.slice(0, vLen * 3), 3));
  fine.setIndex(new THREE.BufferAttribute(vLen <= 65535 ? new Uint16Array(idx.subarray(0, iLen)) : idx.slice(0, iLen), 1));
  g.dispose();
  const ends = new Uint32Array(mids.size * 2); for (const [key, k] of mids) { ends[(k - n) * 2] = Math.floor(key / n); ends[(k - n) * 2 + 1] = key % n; }
  fine.split = { from: n, ends };                           // the new points and the two each lies between, for bending
  return fine;
}

// Soften baked ambient occlusion before refine(): one neighbor-smoothing pass kills single-cell speckles, and a
// smooth warm floor prevents deep crevices (like a pulled limb's armpit) from multiplying bright clay into muddy
// brown/black while preserving gentle handcrafted 3D shading. Applies to both JS and WASM sculpt paths.
function softenOcclusion(g) {
  const colAttr = g.attributes.color;
  const idxAttr = g.index;
  if (!colAttr || !idxAttr) return g;
  const col = colAttr.array, idx = idxAttr.array, n = col.length / 3;
  const sum = new Float32Array(n), deg = new Uint16Array(n);
  for (let i = 0; i < idx.length; i += 3) {
    const a = idx[i], b = idx[i + 1], c = idx[i + 2];
    const va = col[a * 3], vb = col[b * 3], vc = col[c * 3];
    sum[a] += vb + vc; deg[a] += 2;
    sum[b] += va + vc; deg[b] += 2;
    sum[c] += va + vb; deg[c] += 2;
  }
  for (let i = 0; i < n; i++) {
    const o = i * 3, self = col[o];
    const raw = deg[i] ? self * 0.6 + (sum[i] / deg[i]) * 0.4 : self;
    const a = clamp(0.55 + 0.45 * clamp(raw, 0, 1), 0.55, 1);
    col[o] = a; col[o + 1] = a * 0.992; col[o + 2] = a * 0.978;
  }
  return g;
}

function makePiece(shape, bounds, color, { seed, scale, detail }) {
  const span = min(bounds[3] - bounds[0], bounds[4] - bounds[1], bounds[5] - bounds[2]);
  const f = handmade(shape, { seed, size: max(0.1, span * 0.45), amount: span * 0.02, dents: 0, bounds });
  const geometry = refine(softenOcclusion(sculpt(f, bounds, { detail, ao: 0.65, aoReach: max(0.06, span * 0.3), floor: null, maxSamples: 9e5 })));
  geometry.setAttribute('rest', geometry.attributes.position.clone());
  const mesh = new THREE.Mesh(geometry, clay(color, { ...SURFACE, scale, offset: seed * 1.37, vertexColors: true, rest: true }));
  mesh.material.shadowSide = THREE.FrontSide;               // back faces would leave a rim of light where a foot meets the table
  mesh.castShadow = mesh.receiveShadow = true;
  return mesh;
}

// The ground a patch lies on. Where the clay under it ends, at a notch or over an edge, the patch carries on level
// instead of falling off a cliff, which would tear it.
function drape(surface, { x0, y0, nx, ny, cell }) {
  let h = new Float32Array(nx * ny), next; for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) h[i + nx * j] = surface(x0 + i * cell, y0 + j * cell);
  const at = (a, i, j) => a[clamp(i, 0, nx - 1) + nx * clamp(j, 0, ny - 1)], floor = surface.peak * 0.35;
  for (let pass = 0; pass < 10; pass++) { next = h.slice(); for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) { const q = i + nx * j, m = (at(h, i - 1, j) + at(h, i + 1, j) + at(h, i, j - 1) + at(h, i, j + 1)) / 4; next[q] = max(pass < 6 ? h[q] : 0, m, floor); } h = next; }
  return Object.assign((x, y) => { const fx = clamp((x - x0) / cell, 0, nx - 1.001), fy = clamp((y - y0) / cell, 0, ny - 1.001), i = Math.floor(fx), j = Math.floor(fy), a = fx - i, b = fy - j, q = i + nx * j; return (h[q] * (1 - a) + h[q + 1] * a) * (1 - b) + (h[q + nx] * (1 - a) + h[q + nx + 1] * a) * b; }, { peak: surface.peak });
}

// How deep the body is at (x, y): where things pressed onto its front sit.
const front = (at, depth) => (x, y) => { const u = at(x, y)[0]; return u > 0 ? depth * sqrt(u) : 0; };

// ---------------------------------------------------------------------------------------------------------------
// 4. Finger marks: a dent, or the groove a finger leaves when it is dragged, with the clay it moved in a low lip
//    along the sides. They change the shape at rest, so they stay through every pose.

function markShift(m, x, y, z, out) {
  let best = 1e9, bi = 0;
  for (let i = 0; i < m.path.length; i++) { const [px, py, pz] = m.path[i].p, d = (x - px) ** 2 + (y - py) ** 2 + (z - pz) ** 2; if (d < best) { best = d; bi = i; } }
  const reach = m.r * 2.6; if (best > reach * reach) return false;
  const { p, n } = m.path[bi], dx = x - p[0], dy = y - p[1], dz = z - p[2], h = dx * n[0] + dy * n[1] + dz * n[2];
  const r = hypot(dx - n[0] * h, dy - n[1] * h, dz - n[2] * h) / m.r, side = 1 - THREE.MathUtils.smoothstep(abs(h) / m.r, 1, 2.2);
  const k = m.depth * side * (-Math.exp(-(r ** 3) * 1.6) + 0.3 * Math.exp(-(((r - 1.35) / 0.34) ** 2)));
  out[0] += n[0] * k; out[1] += n[1] * k; out[2] += n[2] * k;
  return true;
}

// ---------------------------------------------------------------------------------------------------------------
// 5. Eyes: two pellets of white clay with a dark one pressed into each, and a lid of the body's own clay.

function makeEye(r, coat, seed, brow = 0, { ring, dot } = {}) {
  const lump = (geo, amount) => { const p = geo.attributes.position; for (let i = 0; i < p.count; i++) { const k = 1 + amount * noise3(p.getX(i) / r * 1.3, p.getY(i) / r * 1.3, p.getZ(i) / r * 1.3, seed); p.setXYZ(i, p.getX(i) * k, p.getY(i) * k, p.getZ(i) * k); } geo.computeVertexNormals(); return geo; };
  const white = new THREE.Mesh(lump(new THREE.SphereGeometry(r, 28, 20), 0.05), clay(ring === undefined || isPlain(ring) || ring === coat ? 0xf6f0e2 : ring, { detail: 0.5, prints: 0, boil: 0, shine: 0.7, scale: 1 / r }));
  const pupil = new THREE.Mesh(lump(new THREE.SphereGeometry(r * 0.5, 22, 16), 0.04), new THREE.MeshPhysicalMaterial({ color: dot === undefined || dot === ring || isPlain(dot) ? 0x17120f : dot, roughness: 0.32, clearcoat: 0.5, clearcoatRoughness: 0.25 }));
  const lid = new THREE.Mesh(lump(new THREE.SphereGeometry(r * 1.06, 28, 14, 0, PI * 2, 0, PI / 2), 0.03), clay(coat, { ...SURFACE, detail: 0.2, prints: 0, scale: 1 / r, side: THREE.DoubleSide }));
  const g = new THREE.Group(), cap = new THREE.Group(); white.scale.z = 0.8; cap.scale.z = 0.84; cap.add(lid); g.add(white, pupil, cap);
  let hair = null;
  if (brow) {                                              // a short roll of dark clay laid along the top of the eye
    const w = r * 0.95, k = r * 0.17; hair = makePiece(sd.coil([-1, -0.7, -0.35, 0, 0.35, 0.7, 1].map((u) => [u * w, (1 - u * u) * r * 0.16, (1 - u * u) * r * 0.1]), k, k * 0.75), [-w - k * 1.6, -k * 1.6, -k * 1.6, w + k * 1.6, r * 0.16 + k * 1.6, r * 0.1 + k * 1.6], isDark(coat) ? 0xe2cda4 : 0x2e2b30, { seed, scale: 1 / r, detail: 3.4 / k });
    g.add(hair);
  }
  g.traverse((o) => { if (o.isMesh) o.castShadow = o.receiveShadow = true; });
  return { group: g, white, pupil, lid, hair, side: Math.sign(brow), r };
}

const isDark = (c) => { const { r, g, b } = new THREE.Color(c); return r + g + b < 0.12; };
// Black, white, grey or bone: what eyes are drawn in, whatever the clay under them.
const isPlain = (c) => { const n = new THREE.Color(c).getHex(), v = [n >> 16, (n >> 8) & 255, n & 255]; return isDark(c) || max(...v) - min(...v) < 75; };

// look is [x, y] in -1..1; shut goes from 0 (wide open) to 1 (closed).
function poseEye(e, look, shut, mouth) {
  const a = clamp(look[0], -1, 1) * 0.62, b = clamp(look[1], -1, 1) * 0.55, r = e.r * (1 - 0.14 * clamp(shut, 0, 1));                  // the pupil sinks a little under the lid, or it pokes through
  e.pupil.position.set(sin(a) * cos(b) * r * 0.74, sin(b) * r * 0.74, cos(a) * cos(b) * r * 0.62);
  e.pupil.rotation.set(-b, a, 0, 'YXZ'); e.pupil.scale.set(1, 1, 0.5);
  e.lid.rotation.x = -0.55 + shut * 1.95; e.lid.visible = shut > 0.02; e.pupil.visible = shut < 0.8;
  if (e.hair) { const up = mouth === 'oh' ? 0.3 : mouth === 'frown' ? -0.12 : 0; e.hair.position.set(0, e.r * (1.12 + up - 0.16 * shut), e.r * 0.42); e.hair.rotation.z = e.side * (mouth === 'frown' ? 0.42 : mouth === 'oh' ? 0.12 : -0.06); }
}

const MOUTHS = {
  // a mouth wide open: along the top, back round the bottom, and once through the middle to fill it
  laugh: (u) => { const t = (u + 1) * 1.5; return t < 1 ? [t * 1.5 - 0.75, 0.1] : t < 2 ? [0.75 * cos((t - 1) * PI), 0.1 - 0.52 * sin((t - 1) * PI)] : [(t - 2) * 0.9 - 0.5, -0.12]; },
  smile: (u) => [u, 0.34 * u * u - 0.12], little: (u) => [u * 0.5, 0.24 * u * u - 0.05], smirk: (u) => [u * 0.8 + 0.12, 0.2 * u * u + 0.2 * u - 0.1], wavy: (u) => [u * 0.8, 0.09 * sin(u * 6)], grin: (u) => [u * 1.12, 0.5 * u * u - 0.22], flat: (u) => [u * 0.7, 0.05 * u], frown: (u) => [u * 0.8, -0.3 * u * u + 0.1], oh: (u) => [0.3 * cos((u + 1) * PI), 0.36 * sin((u + 1) * PI) - 0.1],
};

// A head on a neck: a lump high up, joined to the rest by something clearly thinner than itself.
function headOf(s) {
  const { u, nx, ny } = s, [, y0, , y1] = s.bounds;
  for (let j = ny - 4; s.y0 + j * s.cell > y0 + (y1 - y0) * 0.55; j -= 2) for (let i = 3; i < nx - 3; i += 2) {
    const q = i + nx * j, h = u[q]; if (h < s.peak * 0.05 || h >= s.peak * 0.8) continue;
    let top = true; for (let b = -3; b <= 3 && top; b++) for (let a = -3; a <= 3; a++) if (u[q + a + nx * b] > h) { top = false; break; }
    if (!top) continue;
    const seen = new Set([q]), todo = [q]; let apart = true;                // spread over clay at least half as deep: is anything deeper within reach?
    while (todo.length && apart) { const p = todo.pop(); for (const n of [p - 1, p + 1, p - nx, p + nx]) if (u[n] > h * 0.55 && !seen.has(n)) { if (u[n] > h * 1.02) { apart = false; break; } seen.add(n); todo.push(n); } }
    if (apart) return { x: s.x0 + i * s.cell, y: s.y0 + j * s.cell + sqrt(h) * 0.12, r: sqrt(h) };
  }
  return null;
}

// Something long seen from the side, a fish or a whale, narrows before its tail. Its face belongs at the other end:
// this is how far along, or null for a shape that does not say which end is which.
function noseOf(s) {
  const [x0, y0, x1, y1] = s.bounds; if (x1 - x0 < 1.3 * (y1 - y0)) return null;
  const thick = Array.from({ length: s.nx }, (_, i) => { let m = 0; for (let j = 0; j < s.ny; j++) m = max(m, s.u[i + s.nx * j]); return sqrt(m); }), most = thick.indexOf(max(...thick));
  const tail = (dir) => { let low = thick[most]; for (let i = most; i >= 0 && i < s.nx; i += dir) { if (thick[i] > low * 1.12 + 0.01) return true; if (thick[i] > 0) low = min(low, thick[i]); } return false; };
  const [l, r] = [tail(-1), tail(1)]; if (l === r) return null;
  const dir = l ? 1 : -1; let i = most; while (thick[i + dir] > thick[most] * 0.66) i += dir;
  return s.x0 + i * s.cell;
}

// A heart, a star, a house: the same on both sides, near enough. Its face belongs in the middle, not on the thicker lobe.
function isEven(s) {
  const mid = (s.bounds[0] + s.bounds[2]) / 2; let same = 0, all = 0;
  for (let j = 1; j < s.ny; j += 2) for (let i = 0; i < s.nx; i += 2) { if (s.u[i + s.nx * j] <= 0) continue; const k = Math.round(2 * (mid - s.x0) / s.cell - i); all++; if (k >= 0 && k < s.nx && s.u[k + s.nx * j] > 0) same++; }
  return same > all * 0.9;
}

// Where a face goes: on the head if there is one, else high up where the clay is thick enough to hold two eyes.
function facePlace(s, taken = () => false) {
  let best = null; const [x0, y0, x1, y1] = s.bounds, rBody = sqrt(s.peak), nose = noseOf(s), even = isEven(s), centre = even ? 4 : 0.22;
  const head = headOf(s); if (head && !taken(head) && !(even && abs(head.x - (x0 + x1) / 2) > (x1 - x0) * 0.12)) return head;
  for (let j = 2; j < s.ny - 2; j += 2) for (let i = 2; i < s.nx - 2; i += 2) {
    const u = s.u[i + s.nx * j]; if (u <= 0) continue;
    const x = s.x0 + i * s.cell, y = s.y0 + j * s.cell, reach = Math.round(sqrt(u) * 0.5 / s.cell);
    const r = sqrt(max(0, min(u, 1.6 * s.u[clamp(i - reach, 0, s.nx - 1) + s.nx * j], 1.6 * s.u[clamp(i + reach, 0, s.nx - 1) + s.nx * j])));   // room for an eye on each side
    const score = min(r, rBody * 0.8) / rBody + 1.35 * (y - y0) / (y1 - y0) - centre * abs(x - (x0 + x1) / 2) / (x1 - x0) - (nose === null ? 0 : 1.6 * abs(x - nose) / (x1 - x0));
    if ((!best || score > best.score) && !taken({ x, y, r })) best = { x, y, r, score };
  }
  return best;
}

// ---------------------------------------------------------------------------------------------------------------
// 6. Ready-made pieces (claystickers.js), sculpted flat on their own before they are laid on anybody.

function sculptParts(name, seed) {
  return (STICKERS[name].parts?.() ?? []).map((p, i) => {
    let { f, box: b, line: edge, depth = 0.6, z = 0 } = p;
    if (edge) { const s = swell([edge], 64), f0 = cushion(sampleSwell(s), depth, s.slope), k = s.cell * 3, t = depth * sqrt(s.peak); f = z ? op.move(f0, 0, 0, z) : f0; b = [s.bounds[0] - k, s.bounds[1] - k, z - t - k, s.bounds[2] + k, s.bounds[3] + k, z + t + k]; }
    const mesh = makePiece(f, b, 0xffffff, { seed: seed + i * 5, scale: 3.4, detail: clamp(6 / min(b[3] - b[0], b[4] - b[1], b[5] - b[2]), edge ? 56 : 34, edge ? 60 : 52) }), g = mesh.geometry; mesh.material.dispose();
    return { g, color: p.color, tone: p.tone, gloss: p.gloss, pos: g.attributes.position.array, nrm: g.attributes.normal.array };
  });
}

function partMesh(part, main, offset = 0) {
  const g = part.g.clone(), color = new THREE.Color(part.color ?? main).multiplyScalar(part.tone ?? 1); g.split = part.g.split;
  const mat = part.gloss ? new THREE.MeshPhysicalMaterial({ color, roughness: 0.3, clearcoat: 0.6, clearcoatRoughness: 0.25, vertexColors: true }) : clay(color, { ...SURFACE, scale: 3.4, detail: 0.7, offset, vertexColors: true, rest: true });
  mat.shadowSide = THREE.FrontSide; const mesh = new THREE.Mesh(g, mat); mesh.castShadow = mesh.receiveShadow = true; return mesh;
}

// A piece by itself, one unit wide, for a picture of it or a set of your own. d.stick() puts one on a creature.
export function sticker(name, { color = STICKERS[name].color, seed = 1 } = {}) {
  const { how, at } = STICKERS[name], g = new THREE.Group();
  if (how === 'eyes') { for (const [x, y, r] of at) { const e = makeEye(r, 0xffffff, seed + x, 0, { dot: color }); poseEye(e, [0, 0], 0); e.group.position.set(x, y, 0); g.add(e.group); } return g; }
  const parts = sculptParts(name, seed);
  for (const side of how === 'pair' ? [-1, 1] : [1]) {
    const one = new THREE.Group(); parts.forEach((p, i) => { const m = partMesh(p, color, seed + i * 2.1); if (side < 0) m.material.side = m.material.shadowSide = THREE.DoubleSide; one.add(m); });
    if (how === 'pair') { one.scale.x = side; one.position.x = side * (name === 'shoes' ? 0.62 : 0.45); } g.add(one);
  }
  for (const p of parts) p.g.dispose(); return g;
}

// ---------------------------------------------------------------------------------------------------------------
// 7. Bending on the graphics card, for kit.doodle(strokes, { gpu: true }). The shape at rest sits in attributes of
//    its own, sent again only when a mark changes it, and the vertex shader does what bend() does further down, step
//    for step: stride, walk, swing, sway, swell, squash, ripple, twist and bend. A pose is then a few numbers, not a
//    hundred thousand points to move and send again. The shader bends every point from where it lies at rest, the
//    points refine() put between two others too, where the processor puts those back between their two ends; the two
//    part by up to 0.054 on a creature 1.56 tall in the strongest poses. d.bake() bends as the shader does. Which
//    limb a point of a body goes with is one more attribute, so a program reads no more than the 8 attributes every
//    WebGL1 device has, however many limbs. GLSL ES 1.0, so headless-gl's WebGL1 runs it as well.

const GLSL_BEND = `
uniform vec4 uBendA;   // squash, 1 / sqrt(squash), foot, height after the squash
uniform vec4 uBendB;   // bend, twist, ripple, ripple waves per unit
uniform vec4 uBendC;   // phase, sway, step, lift
uniform vec4 uBendM;   // this piece: swell, 1 to bend here (0 while the processor does), side it walks on (0: no leg), 1 if it sways
uniform vec4 uBendL;   // where it hangs from: x, y, how far it reaches, 1 if drawn through
uniform vec4 uBendP;   // the limb pulled out of the body that a sticker moves with: x, y, how much it walks times the side it
                       // walks on, how much it waves
attribute vec3 clayRest; attribute vec3 clayRestN;   // the shape at rest: position and normal hold what was baked
#ifdef CLAY_PULLS
attribute vec4 clayPull;   // the same as uBendP for each point of a body with limbs pulled out of it
#endif
vec2 clayTread(vec2 p, vec2 at, float side, float k) {
  vec2 d = p - at; float a = uBendC.z * side * 0.34 * k, c = cos(a), q = sin(a), up = max(0.0, uBendC.w * side) * 0.24 * k;
  return vec2(at.x + d.x * c - d.y * q, at.y + (d.x * q + d.y * c) * (1.0 - up));
}
void clayTurn(inout vec3 p, inout vec3 n, vec2 at, float a) {
  vec2 d = p.xy - at; float c = cos(a), q = sin(a);
  p.xy = vec2(at.x + d.x * c - d.y * q, at.y + d.x * q + d.y * c); n.xy = vec2(n.x * c - n.y * q, n.x * q + n.y * c);
}
void clayBend(inout vec3 p, inout vec3 n) {
  vec4 pull = uBendP;
#ifdef CLAY_PULLS
  pull = clayPull;
#endif
  bool go = uBendC.z != 0.0 || uBendC.w != 0.0;
  float sway = uBendC.y, far = max(uBendL.z, 1e-6); bool both = uBendL.w > 0.5;
  if (go && pull.z != 0.0) p.xy = clayTread(p.xy, pull.xy, pull.z < 0.0 ? -1.0 : 1.0, abs(pull.z));
  if (go && uBendM.z != 0.0) { vec2 d = p.xy - uBendL.xy; p.xy = clayTread(p.xy, uBendL.xy, both ? (d.x < 0.0 ? -1.0 : 1.0) : uBendM.z, min(1.0, 1.6 * length(d) / far)); }
  if (sway != 0.0 && pull.w != 0.0) clayTurn(p, n, pull.xy, sway * pull.w * (pull.x < 0.0 ? -1.0 : 1.0));
  if (sway != 0.0 && uBendM.w != 0.0) { vec2 d = p.xy - uBendL.xy; clayTurn(p, n, uBendL.xy, sway * (both ? 0.6 : 1.0) * ((both ? d.x : uBendL.x) < 0.0 ? -1.0 : 1.0) * min(1.0, length(d) / far)); }
  float s = uBendA.x, sw = uBendA.y, H = uBendA.w, k = uBendB.x, twist = uBendB.y, ripple = uBendB.z;
  p.z *= uBendM.x; n.z /= max(uBendM.x, 0.05);
  p.x *= sw; p.z *= sw; p.y = (p.y - uBendA.z) * s; n.x /= sw; n.z /= sw; n.y /= s;
  if (ripple != 0.0) p.y += ripple * (1.0 + sin(p.x * uBendB.w + uBendC.x)) * 0.5;
  float t = clamp(p.y / H, -0.2, 1.4);
  if (twist != 0.0) { float a = twist * t, c = cos(a), q = sin(a); p.xz = vec2(p.x * c + p.z * q, p.z * c - p.x * q); n.xz = vec2(n.x * c + n.z * q, n.z * c - n.x * q); }
  if (abs(k) > 1e-4) { float a = k * t, c = cos(a), q = sin(a), r = H / k; p.xy = vec2(r * (1.0 - c) + p.x * c, r * q - p.x * q); n.xy = vec2(n.x * c + n.y * q, n.y * c - n.x * q); }
  n = normalize(n);
}
`;

// Teach a material to bend. The surface bends its normal with the point, so light, the boil and the shadow it takes
// all see the bent shape; the shadow pass only needs the point. Programs are shared by every material that bends.
// While the processor bends the piece instead (a sticker that is landing), position and normal are drawn as they are.
function bendable(m, u, pulls, depth) {
  const compile = m.onBeforeCompile, key = m.customProgramCacheKey;
  m.defines = { ...m.defines, CLAY_BEND: '', ...(pulls ? { CLAY_PULLS: '' } : {}) };
  m.onBeforeCompile = (shader, renderer) => {
    compile.call(m, shader, renderer);
    Object.assign(shader.uniforms, u);
    const vs = shader.vertexShader.replace('#include <common>', `#include <common>\n${GLSL_BEND}`);
    shader.vertexShader = depth
      ? vs.replace('#include <begin_vertex>', '#include <begin_vertex>\nif (uBendM.y > 0.5) { transformed = clayRest; vec3 clayN = clayRestN; clayBend(transformed, clayN); }')
      : vs.replace('#include <beginnormal_vertex>', '#include <beginnormal_vertex>\nvec3 clayBent = vec3(position);\nif (uBendM.y > 0.5) { clayBent = clayRest; objectNormal = clayRestN; clayBend(clayBent, objectNormal); }')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\ntransformed = clayBent;');
  };
  m.customProgramCacheKey = () => key.call(m) + ':bend' + (pulls ? 'p' : '');
  return m;
}

// [x0, y0, z0, x1, y1, z1] around the points of a flat array.
function extent(a) {
  const b = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
  for (let i = 0; i < a.length; i += 3) for (let k = 0; k < 3; k++) { const v = a[i + k]; if (v < b[k]) b[k] = v; if (v > b[k + 3]) b[k + 3] = v; }
  return b;
}

// The box [u0, v0, u1, v1] holds after a turn about (cu, cv) by any angle from lo to hi, the offset in v then scaled
// by each of fs (a leg drawn up as it lifts: the least and the most). A turned box is spanned by its turned corners,
// and each corner moves along an arc whose ends and quarter turns are its extremes.
function turnBox([u0, v0, u1, v1], cu, cv, lo, hi, fs = [1]) {
  const out = [Infinity, Infinity, -Infinity, -Infinity];
  for (const u of [u0, u1]) for (const v of [v0, v1]) {
    const r = hypot(u - cu, v - cv), phi = Math.atan2(v - cv, u - cu), at = [lo, hi];
    for (let m = Math.ceil((phi + lo) / (PI / 2)); m * PI / 2 <= phi + hi; m++) at.push(m * PI / 2 - phi);
    for (const a of at) {
      const x = cu + r * cos(phi + a), y = r * sin(phi + a);
      out[0] = min(out[0], x); out[2] = max(out[2], x); for (const f of fs) { out[1] = min(out[1], cv + y * f); out[3] = max(out[3], cv + y * f); }
    }
  }
  return out;
}

// The least and the most distance from (cx, cy) to a point of the box [x0, y0, x1, y1].
const reachOf = ([x0, y0, x1, y1], cx, cy) => [hypot(max(x0 - cx, 0, cx - x1), max(y0 - cy, 0, cy - y1)), max(hypot(x0 - cx, y0 - cy), hypot(x0 - cx, y1 - cy), hypot(x1 - cx, y0 - cy), hypot(x1 - cx, y1 - cy))];

// A box sure to hold everything the shader can make of what lies in box b, without bending a single point: for
// culling, shadows and picking. turns are the limbs' turns in the order the shader makes them: the arguments of
// turnBox() after the box, or a function of the box so far that gives them. The twist turns about the middle line,
// and the bend moves each point along an arc as well.
function bentBox(b, { swell, squash: s, foot, height, bend: k, twist, ripple, phase, wide, turns }) {
  let [x0, y0, z0, x1, y1, z1] = b;
  for (const turn of turns) [x0, y0, x1, y1] = turnBox([x0, y0, x1, y1], ...(typeof turn === 'function' ? turn([x0, y0, x1, y1]) : turn));
  const w = 1 / sqrt(s), H = height * s || 1;
  [z0, z1] = [min(z0 * swell, z1 * swell) * w, max(z0 * swell, z1 * swell) * w]; x0 *= w; x1 *= w; y0 = (y0 - foot) * s; y1 = (y1 - foot) * s;
  if (ripple) {                                            // the hump's height over the piece's width: the sine at its ends and its peaks between
    const lo = x0 * wide + phase, hi = x1 * wide + phase, at = [lo, hi]; for (let m = Math.ceil(lo / PI - 0.5); (m + 0.5) * PI <= hi; m++) at.push((m + 0.5) * PI);
    const h = at.map((a) => ripple * (1 + sin(a)) / 2); y0 += min(...h); y1 += max(...h);
  }
  const t = (y) => clamp(y / H, -0.2, 1.4);
  if (twist) { const a0 = twist * t(y0), a1 = twist * t(y1); [x0, z0, x1, z1] = turnBox([x0, z0, x1, z1], 0, 0, -max(a0, a1), -min(a0, a1)); }
  if (abs(k) > 1e-4) {
    const a0 = min(k * t(y0), k * t(y1)), a1 = max(k * t(y0), k * t(y1)), r = H / k, at = [a0, a1];
    for (let m = Math.ceil(a0 / (PI / 2)); m * PI / 2 <= a1; m++) at.push(m * PI / 2);
    let u0 = Infinity, v0 = Infinity, u1 = -Infinity, v1 = -Infinity;
    for (const x of [x0, x1]) for (const a of at) { const c = cos(a), q = sin(a), u = r * (1 - c) + x * c, v = r * q - x * q; u0 = min(u0, u); u1 = max(u1, u); v0 = min(v0, v); v1 = max(v1, v); }
    [x0, y0, x1, y1] = [u0, v0, u1, v1];
  }
  return [x0, y0, z0, x1, y1, z1];
}

// ---------------------------------------------------------------------------------------------------------------
// 8. The creature.

export const REST = { squash: 1, bend: 0, twist: 0, lean: 0, turn: 0, x: 0, y: 0, sway: 0, swell: 1, eyes: 1, look: [0, 0], shut: 0, mouth: 'smile', step: 0, lift: 0, ripple: 0, phase: 0, joints: {} };

// gpu: bend in the vertex shader. position and normal of a mesh then hold what was last baked, not what is drawn;
// d.bake() bends them as the shader does for anything that reads them, and picking and model export call it themselves.
export function doodle(strokes = [], { seed = 1, line = 0.055, eyes = true, gpu = false } = {}) {
  const group = new THREE.Group(), hull = new THREE.Group(); group.add(hull);
  const d = { group, hull, pieces: [], eyes: [], mouths: {}, marks: [], pulls: [], bones: [], stuck: [], done: [], origin: null, foot: 0, height: 1, width: 1, seed, coat: 0xd9472f, gpu };
  let body = null;
  const _bendOut = new Float64Array(6);

  // What every piece of this creature bends by, shared by all its materials, and set once a pose.
  const shared = { uBendA: { value: new THREE.Vector4(1, 1, 0, 1) }, uBendB: { value: new THREE.Vector4() }, uBendC: { value: new THREE.Vector4() } };
  let posed = 0;                                             // counts the poses that changed the clay: what is baked is of one
  const ball = new THREE.Sphere();
  // Picking. three.js tests the bounding box after the sphere, and a piece keeps its box at rest for refit(), so it
  // stays out of this. With the shader the arrays get the bent shape first, of a piece the ray can reach only.
  function raycast(raycaster, hits) {
    const g = this.geometry, box = g.boundingBox, b = this.userData.bend;
    if (b?.u.uBendM.value.y > 0) {
      ball.copy(g.boundingSphere).applyMatrix4(this.matrixWorld);
      if (ball.isEmpty() || !raycaster.ray.intersectsSphere(ball)) return;
      bake(this.userData.piece ?? this.userData.lump);
    }
    g.boundingBox = null;
    try { THREE.Mesh.prototype.raycast.call(this, raycaster, hits); } finally { g.boundingBox = box; }
  }
  // The shader reads the shape at rest from attributes of its own, so position and normal can hold the bent shape for
  // picking and export without being bent a second time.
  const wire = (mesh, pulls = false) => {
    const u = { ...shared, uBendM: { value: new THREE.Vector4(1, 1, 0, 0) }, uBendL: { value: new THREE.Vector4(0, 0, 1, 0) }, uBendP: { value: new THREE.Vector4() } };
    bendable(mesh.material, u, pulls, false);
    const depth = bendable(new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking }), u, pulls, true), far = bendable(new THREE.MeshDistanceMaterial(), u, pulls, true);
    mesh.customDepthMaterial = depth; mesh.customDistanceMaterial = far;
    mesh.material.addEventListener('dispose', () => { depth.dispose(); far.dispose(); });
    const g = mesh.geometry, { position, normal } = g.attributes;
    g.setAttribute('clayRest', new THREE.BufferAttribute(position.array.slice(), 3)); g.setAttribute('clayRestN', new THREE.BufferAttribute(normal.array.slice(), 3));
    mesh.userData.bend = { u, from: null, box: null, pulls: pulls ? '' : null, baked: -1 };
    g.boundingSphere ??= new THREE.Sphere();
  };
  if (gpu) group.userData.clayBake = () => d.bake();

  const refit = () => {
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const p of d.pieces) { const b = p.mesh.geometry.boundingBox; x0 = min(x0, b.min.x); x1 = max(x1, b.max.x); y0 = min(y0, b.min.y); y1 = max(y1, b.max.y); }
    const floor = y0, tall = y1 - y0;                        // of the clay itself: shoes are no legs, and a hat makes nobody's legs longer
    for (const s of d.stuck) for (const { mesh } of s.lumps) { const b = mesh.userData.box; x0 = min(x0, b[0]); y0 = min(y0, b[1]); x1 = max(x1, b[2]); y1 = max(y1, b[3]); }
    d.foot = y0; d.height = y1 - y0; d.width = x1 - x0; d.left = x0; d.right = x1;
    for (const p of d.pieces) p.trunk = p === d.head || d.pieces.some((q) => q.over === p);   // a spine that carries arms and legs stays put, or they would come off
    for (const p of d.pieces) p.leg = p.attach && p.reach && p.low < floor + tall * 0.06;
    // Legs step in turn, from left to right.
    d.legs = [...d.pieces, ...d.pulls].filter((p) => p.leg && p.attach && p !== body && !p.trunk).sort((a, b) => a.attach[0] - b.attach[0]); d.legs.forEach((p, i) => { p.turn = i % 2 ? 1 : -1; });
    d.arms = [...d.pieces.filter((p) => p.attach && p.path && !p.trunk && !p.leg), ...d.pulls.filter((p) => !p.leg)].length;
  };

  // Take a fresh sculpt into use: keep the resting shape, put the marks back, let go of the old one.
  const install = (piece, mesh) => {
    if (piece.mesh) { hull.remove(piece.mesh); piece.mesh.geometry.dispose(); piece.mesh.material.dispose(); }
    const g = mesh.geometry; g.computeBoundingBox();
    Object.assign(piece, { mesh, base: g.attributes.position.array.slice(), baseN: g.attributes.normal.array.slice(), low: g.boundingBox.min.y });
    mesh.userData.piece = piece; mesh.raycast = raycast; hull.add(mesh); if (piece === body) { body._skinGrid = null; loosen(); computeBoneWeights(); } remark(piece);
    if (gpu) wire(mesh, piece === body && Boolean(body.swing));
  };

  const makePullDefs = () => d.pulls.map((p, k) => ({
    id: 'pull-' + k,
    root: p.attach,
    tip: p.path.at(-1),
    path: p.line,
    radius: p.r * 1.4
  }));

  // Precompute multi-node wire rigs on the body for custom bones so curved/thick limbs bend smoothly.
  const computeBoneWeights = () => {
    if (!body) return;
    if (!d.bones.length) { body.boneWeights = null; body.boneRigs = null; return; }
    body.boneRigs = computeWireRigs(
      body,
      d.bones,
      d.pulls.length > 0,
      d.head ? [] : d.eyes,
      d.pulls.map((p) => p.path.at(-1))
    );
    body.boneWeights = body.boneRigs.map((r) => r.weights);
  };

  d.setBones = (bones = []) => {
    const next = [];
    const seen = new Set();
    if (Array.isArray(bones)) {
      for (const b of bones) {
        if (!b) continue;
        let pts = null;
        if (Array.isArray(b.points) && b.points.length >= 2) {
          const clean = [];
          for (const pt of b.points) {
            if (!Array.isArray(pt) || pt.length < 2) continue;
            const x = Number(pt[0]), y = Number(pt[1]);
            if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
            if (clean.length === 0 || hypot(x - clean.at(-1)[0], y - clean.at(-1)[1]) > 1e-5) {
              clean.push([x, y]);
            }
            if (clean.length >= 12) break;
          }
          if (clean.length >= 2) pts = clean;
        }
        let rx, ry, tx, ty;
        if (pts) {
          [rx, ry] = pts[0];
          [tx, ty] = pts.at(-1);
        } else {
          if (!Array.isArray(b.root) || b.root.length < 2 || !Array.isArray(b.tip) || b.tip.length < 2) continue;
          rx = Number(b.root[0]); ry = Number(b.root[1]); tx = Number(b.tip[0]); ty = Number(b.tip[1]);
          if (!Number.isFinite(rx) || !Number.isFinite(ry) || !Number.isFinite(tx) || !Number.isFinite(ty)) continue;
        }
        const id = String(b.id || `bone-${next.length + 1}`).trim();
        if (!id || seen.has(id)) continue;
        seen.add(id);
        const entry = {
          id,
          name: String(b.name || 'Bone').trim().slice(0, 32) || 'Bone',
          root: [rx, ry],
          tip: [tx, ty],
          radius: clamp(Number.isFinite(Number(b.radius)) ? Number(b.radius) : 0.28, 0.08, 1.2)
        };
        if (pts) entry.points = pts;
        next.push(entry);
      }
    }
    d.bones = next;
    computeBoneWeights();
    if (body && d.pulls.length) {
      body.pullRigs = computeWireRigs(
        body,
        makePullDefs(),
        true,
        d.head ? [] : d.eyes,
        d.bones.map((b) => b.tip)
      );
      body.pullJointWeights = body.pullRigs.map((r) => r.weights);
    }
    if (body && d.stuck.length) {
      for (const s of d.stuck) for (const l of s.lumps) {
        if (l.host === body && l.near < 0 && d.bones.length) l.near = nearestPoint(s.at[0], s.at[1]);
      }
    }
    bent = '';
    d.pose();
    return d.bones;
  };

  // Which of the body's points belong to a limb that was pulled out of it, and how far along, so it can wave.
  const loosen = () => {
    body.swing = body.stride = body.pullJointWeights = body.pullRigs = null; if (!d.pulls.length) return;
    const n = body.base.length / 3; body.swing = new Float32Array(n); const tread = body.stride = new Float32Array(n), from = body.from = new Uint8Array(n);
    d.pulls.forEach((p, k) => {
      const firstOut = p.path.findIndex(([x, y]) => !(body.surface?.(x, y) > 0));
      const out = max(0, firstOut - 1);
      let a = p.path[out], line = p.path.slice(out);
      if (firstOut > 0 && body.surface) {
        const [ax, ay] = p.path[out], [bx, by] = p.path[firstOut];
        if (body.surface(ax, ay) > 0 && !(body.surface(bx, by) > 0)) {
          let lo = 0, hi = 1;
          for (let s = 0; s < 10; s++) {
            const mid = (lo + hi) * 0.5;
            if (body.surface(ax + (bx - ax) * mid, ay + (by - ay) * mid) > 0) lo = mid;
            else hi = mid;
          }
          // Walk back along p.path from the exact body outline crossing by a consistent 0.25 * p.r
          // (independent of drag point spacing) so shoulder pivots sit cleanly at the anatomical socket.
          let rem = p.r * 0.25;
          let prev = [ax + (bx - ax) * lo, ay + (by - ay) * lo];
          a = [...p.path[0]];
          for (let i = firstOut - 1; i >= 0; i--) {
            const q = p.path[i], segLen = hypot(prev[0] - q[0], prev[1] - q[1]);
            if (segLen >= rem) {
              const f = rem / (segLen || 1);
              a = [prev[0] + (q[0] - prev[0]) * f, prev[1] + (q[1] - prev[1]) * f];
              break;
            }
            rem -= segLen;
            prev = q;
          }
          line = [a, ...p.path.slice(firstOut)];
        }
      }
      p.attach = a;
      p.line = line;
      p.reach = max(0.05, ...line.map((q) => hypot(q[0] - a[0], q[1] - a[1])));
      p.leg = p.path.at(-1)[1] < body.bounds[1];               // legs hold still while the arms wave, and the other way round
      const w = p.leg ? tread : body.swing;
      const run = [0]; for (let i = 1; i < line.length; i++) run.push(run[i - 1] + hypot(line[i][0] - line[i - 1][0], line[i][1] - line[i - 1][1]));
      // An arm that runs down along the body is stuck to it, and waving it would tear a sheet of clay out of its side.
      const free = ([x, y], i) => min(...body.trace.map(([u, v]) => hypot(u - x, v - y))) >= min(p.r * 1.7, run[i] * 0.45);
      if (!p.leg && !line.every(free)) return;
      const whole = max(run.at(-1), 0.05), ease = THREE.MathUtils.smoothstep;
      for (let i = 0; i < n; i++) {                        // every edge of the weight fades, or the clay would tear along it
        const x = body.base[i * 3], y = body.base[i * 3 + 1]; let near = Infinity, along = 0;
        for (let j = 1; j < line.length; j++) {
          const [ux, uy] = line[j - 1], vx = line[j][0] - ux, vy = line[j][1] - uy, t = clamp(((x - ux) * vx + (y - uy) * vy) / (vx * vx + vy * vy || 1), 0, 1), q = hypot(x - ux - vx * t, y - uy - vy * t);
          if (q < near) { near = q; along = run[j - 1] + (run[j] - run[j - 1]) * t; }
        }
        const v = ease(along / whole, 0, 0.8) * (1 - ease(near / p.r, 1.7, 3)) * (1 - ease(body.surface?.(x, y) ?? 0, 0, p.r));
        if (v > w[i]) { w[i] = v; from[i] = k; }
      }
    });
    // Connected-branch multi-node wire rigs for direct pose.joints['pull:k'] manipulation (cannot jump across air to ears/head).
    body.pullRigs = computeWireRigs(
      body,
      makePullDefs(),
      true,
      d.head ? [] : d.eyes,
      d.bones.map((b) => b.tip)
    );
    body.pullJointWeights = body.pullRigs.map((r) => r.weights);
  };

  // A finger never takes the smile off a face: marks fade out where the mouth is.
  let mouthAt = null, own = null;
  const clear = (x, y, z) => (mouthAt && z > 0 ? THREE.MathUtils.smoothstep(hypot((x - mouthAt[0]) / mouthAt[2], (y - mouthAt[1]) / mouthAt[3]), 0.9, 1.9) : 1);
  const remark = (piece) => {
    if (piece.kind === 'mouth') { piece.shape = piece.base; piece.shapeN = piece.baseN; return; }
    const pos = piece.shape = piece.base.slice(), nrm = piece.shapeN = piece.baseN.slice(), out = [0, 0, 0], hit = [];
    for (const m of d.marks) for (let i = 0; i < pos.length; i += 3) {
      out[0] = out[1] = out[2] = 0;
      if (markShift(m, piece.base[i], piece.base[i + 1], piece.base[i + 2], out)) { const k = clear(piece.base[i], piece.base[i + 1], piece.base[i + 2]); pos[i] += out[0] * k; pos[i + 1] += out[1] * k; pos[i + 2] += out[2] * k; hit.push(i); }
    }
    if (!hit.length) return;
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setIndex(piece.mesh.geometry.index); g.computeVertexNormals();
    const n = g.attributes.normal.array; for (const i of hit) { nrm[i] = n[i]; nrm[i + 1] = n[i + 1]; nrm[i + 2] = n[i + 2]; }
  };

  const build = (piece) => {
    const [x0, y0, z0, x1, y1, z1] = piece.bounds, size = max(x1 - x0, y1 - y0);
    let f = piece.f, b = piece.bounds;
    if (piece === body && d.pulls.length) {                 // limbs pulled out of the body are the same clay: one sculpt
      f = op.blend(0.09 * size, f, ...d.pulls.map((p) => p.f));
      b = d.pulls.reduce((a, p) => a.map((v, i) => (i < 3 ? min(v, p.bounds[i]) : max(v, p.bounds[i]))), b);
    }
    install(piece, makePiece(f, b, piece.color, { seed: d.seed + d.pieces.indexOf(piece), scale: clamp(4.6 / size, 2.6, 4.4), detail: max(clamp(66 / size, 30, 110), piece.r < 0.03 ? 1.1 / piece.r : 0) }));      // a thin line sculpted coarsely falls to pieces
  };

  // What a line is drawn on: the last lump put on that has nearly all of it, so a knob goes on the door and the door on
  // whichever part of the house it was drawn on.
  const host = (pts, most) => d.pieces.findLast((p) => p.surface && pts.filter(([x, y]) => p.surface(x, y) > 0).length >= pts.length * most);

  const cushionPiece = (pts, color) => {
    const s = swell([pts]), at = sampleSwell(s), b = s.bounds, on = host(pts, 0.85), lift = on && drape(on.surface, s);
    const depth = on ? 0.42 : 0.82, z = depth * sqrt(s.peak), pad = s.cell * 3, f0 = cushion(at, depth, s.slope);
    let f = f0, zTop = z;
    const sunk = (x, y) => { const h = lift(x, y); return h - min(h * 0.03, z * 0.35); };                  // pressed in a little, but a small dot not right out of sight
    if (on) { f = (x, y, zz) => f0(x, y, zz - sunk(x, y)) * 0.8; zTop = z + lift.peak; }
    // Drawn half over something: it is stuck on in front, or it would sink into what it was drawn on.
    const under = on ? null : host(pts, 0.3), fwd = under ? under.surface.peak * 0.75 : 0; if (fwd) { f = (x, y, zz) => f0(x, y, zz - fwd); zTop = z + fwd; }
    const flat = body ? 0 : (b[3] - b[1]) * 0.022;          // the first piece is pressed onto the table, so it stands
    return { kind: 'cushion', under, f, bounds: [b[0] - pad, b[1] + (flat || -pad), on ? 0 : fwd - z - pad, b[2] + pad, b[3] + pad, zTop + pad], color, on, swell: s, depth, surface: Object.assign(on ? (x, y) => (at(x, y)[0] > 0 ? sunk(x, y) + front(at, depth)(x, y) : 0) : fwd ? (x, y) => (at(x, y)[0] > 0 ? fwd + front(at, depth)(x, y) : 0) : front(at, depth), { peak: zTop }) };
  };

  const coilPiece = (pts, color, width = 1) => {
    const b = box(pts), r = (body ? line : line * 1.35) * width;
    const on = host(pts, 1), held = pts.map(([x, y]) => (on ?? body)?.surface?.(x, y) ?? 0);
    let path = pts.map(([x, y], i) => [x, y, on ? held[i] + r * 0.15 : held[i] * 0.75]);
    for (let pass = 0; pass < 3 && !on; pass++) path = path.map((p, i) => [p[0], p[1], (p[2] * 2 + (path[i - 1] ?? p)[2] + (path[i + 1] ?? p)[2]) / 4]);
    const rr = on ? r * 0.62 : r, z = max(...path.map((p) => p[2]));
    return { kind: 'coil', f: sd.coil(path, rr, rr * (body && !on ? 0.82 : 1)), bounds: [b[0] - rr * 1.4, b[1] - rr * (body ? 1.4 : 0.9), min(0, ...path.map((p) => p[2])) - rr * 1.4, b[2] + rr * 1.4, b[3] + rr * 1.4, z + rr * 1.4], color, on, path, r: rr };
  };

  // Where a new line meets what is there already: [the piece, the place along the line]. Hands leave gaps, so a line
  // that ends just short of its neighbour is drawn on until it touches.
  const joint = (pts) => {
    let best = null;
    for (const piece of d.pieces) if (piece.trace) pts.forEach(([x, y], i) => {
      const deep = piece.surface?.(x, y) ?? 0; let gap = deep > 0 ? -deep : Infinity, to = null;
      if (!deep) for (const q of piece.trace) { const g = hypot(q[0] - x, q[1] - y); if (g < gap) { gap = g; to = q; } }
      if (!best || gap < best.gap) best = { piece, i, gap, to };
    });
    if (best && best.gap > line * 0.4 && best.gap < 0.24) {
      if (best.i < 2) { pts.unshift(best.to); best.i = 0; } else if (best.i > pts.length - 3) { pts.push(best.to); best.i = pts.length - 1; }
    }
    return best;
  };
  // It swings from there: one arm, or two if it was drawn straight through.
  const hang = (piece, { piece: over, i } = {}) => {
    if (piece.on || !over) return; piece.over = over; if (!piece.path) return;
    const from = piece.attach = piece.path[i]; piece.both = min(i, piece.path.length - 1 - i) > piece.path.length * 0.2;
    piece.reach = max(...piece.path.map((p) => hypot(p[0] - from[0], p[1] - from[1])));
    piece.wireRig = buildPieceWireRig(piece);
    piece.wireNodes = piece.wireRig?.restNodes ?? null;
  };

  // No two people press eyes in the same way: how far apart, how alike, whether there are brows, and the mouth it
  // wears when nothing is happening all come with the seed.
  const pick = (n, k) => abs(Math.floor(sin(seed * 12.9898 + k * 78.233) * 43758.5453)) % n;
  const look = { apart: [1.04, 1.04, 1.32, 1.6][pick(4, 1)], uneven: [0.05, 0.05, 0.12, 0.24][pick(4, 2)] * (pick(2, 6) ? 1 : -1), brows: pick(5, 3) < 2, rest: ['smile', 'laugh', 'little', 'smirk', 'grin', 'little', 'laugh', 'smile'][pick(8, 4)] };

  // What has been drawn on the clay decides about the face. Dots become its eyes, as many as were drawn, where they
  // were drawn, as big and in the same colours; the line under them stays its mouth. Anything else, a door or a button, is left in view.
  // Somebody who drew the body first has the face move to the head when that is drawn: a round thing of its own, up at one end.
  const headPiece = () => { const all = d.pieces.filter((p) => {
    if (p === body || !p.swell || p.on) return false; const [x0, y0, x1, y1] = p.swell.bounds, [a, b, c, e] = body.swell.bounds, w = x1 - x0, h = y1 - y0;
    return (y0 + y1) / 2 > b + (e - b) * 0.62 && w < h * 1.8 && h < w * 1.8 && w * h > (c - a) * (e - b) * 0.12 && w * h < (c - a) * (e - b) * 1.2 && area(p.trace) > w * h * 0.5;       // hair is hollow underneath
  }); return all.length === 1 ? all[0] : undefined; };                                     // two or three alike are ears or petals
  // Hair that was drawn first is the body, but the face goes on what is under it.
  const underHair = () => {
    const solid = (p) => { const [a, b, c, e] = p.swell.bounds; return area(p.trace) / ((c - a) * (e - b)); }; if (!body.swell || solid(body) > 0.5) return undefined;
    return d.pieces.filter((p) => p !== body && p.swell && !p.on && solid(p) > 0.6 && area(p.trace) > area(body.trace) && over(body, p) > 0.15).sort((a, b) => area(b.trace) - area(a.trace))[0];
  };
  const drawnFace = () => {
    const bald = underHair(), other = bald ?? headPiece(), seat = bald ?? body;
    for (const host of [other, body, ...d.pieces.filter((p) => p !== body && p !== other && p.swell && !p.on)]) {
      const f = host && faceOn(host); if (!f) continue;
      // Eyes across the edge of a face and the hair behind it belong to whichever has more of them.
      const hold = (on) => f.hide.filter((p) => p.swell).reduce((n, p) => n + over(p, on), 0), rival = d.pieces.filter((p) => p !== host && p.swell && !p.on && hold(p) > hold(host) * 1.05).map(faceOn).find((g) => g?.eyes.length >= f.eyes.length);
      return rival ?? f;
    }
    // A mouth and no eyes: they go above it. A line or a whole shape, wide and low down, with nothing else like it (those are stripes).
    const [x0, y0, x1, y1] = seat.swell?.bounds ?? [], on = d.pieces.filter((p) => p.on === seat), wide = on.filter((p) => { const b = box(p.trace), w = b[2] - b[0]; return w > (x1 - x0) * 0.2 && w > (b[3] - b[1]) * 1.3; }), b = wide.length === 1 && box(wide[0].trace);
    if (b && b[2] - b[0] < (x1 - x0) * 0.75 && b[3] < y0 + (y1 - y0) * 0.6 && b[1] > y0 + (y1 - y0) * 0.15 && abs(b[0] + b[2] - x0 - x1) < (x1 - x0) * 0.6) return { mouth: mouthOf(wide[0]), taken: on.filter((p) => p !== wide[0]), on: bald };
    return { taken: d.pieces.filter((p) => p.on === seat), on: other };
  };
  const mouthOf = (p) => { const m = box(p.trace); return { piece: p, x: (m[0] + m[2]) / 2, y: (m[1] + m[3]) / 2, w: (m[2] - m[0]) / 2, h: (m[3] - m[1]) / 2 }; };
  const plain = (c) => c === undefined || isDark(c) || new THREE.Color(c).getHSL({}).s < 0.35;
  const over = (p, on) => p.trace.filter(([x, y]) => on.surface?.(x, y) > 0).length / p.trace.length;
  const sitsOn = (p, on) => { for (let q = p.on; q; q = q.on) if (q === on) return true; return false; };
  const faceOn = (on) => {
    const [x0, y0, x1, y1] = on.swell?.bounds ?? on.bounds, size = max(x1 - x0, y1 - y0), put = d.pieces.filter((p) => sitsOn(p, on));
    const dot = (p) => { const [a, b, c, e] = p.swell.bounds, w = c - a, h = e - b; return { p, x: (a + c) / 2, y: (b + e) / 2, r: max(w, h) / 2, round: w < h * 1.7 && h < w * 1.7 }; };
    const round = (ps) => ps.filter((p) => p.swell).map(dot).filter((q) => q.r < size * 0.3 && q.round), dots = round(put);
    // What lies in a ring: a pupil, perhaps with a glint in it. Two things side by side are nostrils or the holes of a button.
    const within = (a) => { const all = dots.filter((c) => c !== a && inside(c, a)).sort((p, q) => q.r - p.r); return all.every((c, i) => !i || inside(c, all[i - 1])) ? all : []; };
    const outer = dots.filter((q) => !dots.some((o) => o !== q && inside(q, o))), high = (q) => q.y > y0 + (y1 - y0) * 0.5;
    const level = (a, b) => abs(a.y - b.y) < max(size * 0.12, (a.r + b.r) * 0.35) && max(a.r, b.r) < 2.2 * min(a.r, b.r) && abs(a.x - b.x) > (a.r + b.r) * 0.7;
    // Big round eyes, the way cartoons have them: two alike, black or white, side by side in the upper part, touching or
    // not. One of them may hang over the edge of the face; two that do are ears.
    const hung = round(d.pieces.filter((p) => p !== on && p.swell && !put.includes(p) && isPlain(p.color) && over(p, on) > 0.3)), many = [...outer, ...hung];
    const alike = (a, b) => (a.p.color === b.p.color || within(a).length > 0) && level(a, b) && max(a.r, b.r) < 1.7 * min(a.r, b.r) && abs(a.x - b.x) < (a.r + b.r) * 2.2;
    const bold = many.filter((a) => outer.includes(a) || over(a.p, on) > 0.6).flatMap((a) => many.filter((b) => b !== a && isPlain(a.p.color) && isPlain(b.p.color) && min(a.r, b.r) > size * 0.07 && min(a.y, b.y) > y0 + (y1 - y0) * 0.42 && alike(a, b) && !many.some((c) => c !== a && c !== b && alike(a, c) && alike(b, c))).map((b) => [a, b])).sort((p, q) => q[0].y + q[1].y - p[0].y - p[1].y)[0];
    let eyesAt = outer.filter((q) => within(q).length);                             // a dot in a ring is an eye, however many there are
    if (bold && !eyesAt.some((q) => !bold.includes(q) && q.y > min(bold[0].y, bold[1].y) - min(bold[0].r, bold[1].r))) eyesAt = bold;       // what is under those two is a muzzle, with a nose or a mouth in it
    if (!eyesAt.length) {
      const small = outer.filter((q) => q.r < size * 0.17), pairs = small.flatMap((a, i) => small.slice(i + 1).map((b) => [a, b])).filter(([a, b]) => level(a, b) && !small.some((c) => c !== a && c !== b && abs(c.y - a.y) < size * 0.1));
      // Black or white dots are eyes wherever they are. Coloured ones may be spots: they are eyes only as a pair high up, with no other dot of their colour about.
      const black = small.filter((q) => plain(q.p.color)), one = black.length === 1 && high(black[0]) ? black[0] : null;
      const pair = pairs.filter(([a, b]) => (plain(a.p.color) && plain(b.p.color)) || (high(a) && high(b) && small.filter((q) => q.p.color === a.p.color).length < 3)).sort((p, q) => q[0].y + q[0].r - p[0].y - p[0].r)[0];
      eyesAt = pair && !(one && one.y > pair[0].y) ? pair : one ? [one] : [];       // one alone, black and high up: seen from the side
    }
    if (!eyesAt.length) return null; eyesAt = [...eyesAt].sort((a, b) => a.x - b.x);
    const low = min(...eyesAt.map((q) => q.y)), mid = eyesAt.reduce((t, q) => t + q.x, 0) / eyesAt.length, hide = eyesAt.flatMap((q) => [q.p, ...within(q).map((c) => c.p), ...d.pieces.filter((p) => sitsOn(p, q.p))]);
    const under = put.filter((p) => !hide.includes(p)).map((p) => mouthOf(p)).filter((m) => m.y + m.h * 0.5 < low && m.w > m.h * 0.7 && abs(m.x - mid) < (eyesAt.length > 1 ? eyesAt.at(-1).x - eyesAt[0].x : size * 0.35)).sort((a, b) => b.w - a.w)[0];
    return { eyes: eyesAt.map((q) => ({ x: q.x, y: q.y, r: q.r, ring: within(q)[0] ? q.p.color : undefined, dot: (within(q).find((c) => c.r < q.r * 0.8) ?? within(q)[0])?.p.color ?? q.p.color })), mouth: under, hide, inWay: put.filter((p) => !hide.includes(p)), on: on === body ? undefined : on };
  };
  const inside = (c, a) => hypot(c.x - a.x, c.y - a.y) + c.r < a.r * 1.1;
  // Eyes and a mouth out of the sticker box are the face: whatever was there, drawn or ours, makes way for them.
  const withStickers = (f) => {
    const all = (test) => d.stuck.filter((s) => test(STICKERS[s.sticker])), pairs = all((s) => s.how === 'eyes'), said = all((s) => s.mouth).at(-1), spot = (s) => { const [mx, my] = s.at; return { x: mx, y: my + s.size * STICKERS[s.sticker].frame[0], w: s.size * 0.5, h: s.size * 0.27 }; };
    const now = { ...f, low: d.stuck.filter((s) => s.sticker === 'nose' || s.sticker === 'moustache').map((s) => ({ x: s.at[0], w: s.size * 0.5, y: s.at[1] - s.size * (s.sticker === 'nose' ? 0.43 : 0.16) })) };
    if (said) { now.said = spot(said); if (f.mouth) now.hide = [...(f.hide ?? []), f.mouth.piece]; now.mouth = undefined; }
    if (pairs.length) {
      now.eyes = pairs.flatMap((s) => STICKERS[s.sticker].at.map(([u, v, q]) => { const c = cos(s.turn), k = sin(s.turn); return { x: s.at[0] + (u * c - v * k) * s.size, y: s.at[1] + (u * k + v * c) * s.size, r: q * s.size, dot: s.color, stuck: d.stuck.indexOf(s) }; }));
      const seat = under(now.eyes[0].x, now.eyes[0].y), root = seat?.on ? d.pieces.find((p) => sitsOn(seat, p) && !p.on) : seat; if (root) now.on = root === body ? undefined : root; now.inWay ??= []; now.taken = [];
    }
    return now;
  };
  let faced = null;
  const reface = () => {
    if (!eyes || !body?.surface) return;
    const now = withStickers(drawnFace()); d.head = now.on; if (d.head) d.head.trunk = true; const key = JSON.stringify([now.eyes, now.mouth && [now.mouth.x, now.mouth.y, now.mouth.w, d.pieces.indexOf(now.mouth.piece)], now.taken?.map((p) => p.bounds), now.inWay?.map((p) => p.bounds), now.on?.bounds, now.said, now.low]); for (const p of d.pieces) p.mesh.visible = !now.hide?.includes(p);
    if (key === faced) return; faced = key;
    for (const e of d.eyes.splice(0)) { hull.remove(e.group); e.group.traverse((o) => { o.geometry?.dispose(); o.material?.dispose(); }); }
    for (const m of Object.values(d.mouths)) { hull.remove(m.mesh); m.mesh.geometry.dispose(); m.mesh.material.dispose(); }
    d.mouths = {}; d.say = mouthAt = own = null; face(now);
  };

  const face = ({ eyes: drawn, mouth, taken = [], inWay = [], on = body, said, low = [] } = {}) => {
    let x, y, r, put, { apart } = look;
    if (on.surface) {
      const covered = (q) => { const e = clamp(q.r * 0.3, 0.035, 0.17); return taken.some(({ bounds: b }) => b[3] > q.x - e * 2.2 && b[0] < q.x + e * 2.2 && b[4] > q.y - e * 2.5 && b[1] < q.y + e * 1.1); };
      const f = (taken.length && facePlace(on.swell, covered)) || facePlace(on.swell); r = clamp(f.r * 0.3, 0.035, 0.17); x = f.x; y = f.y;
      // both eyes on the clay: measure it at their height, move over if they hang off one side, and shrink if they still would
      const edge = (s, at) => { let q = 0; while (q < r * 9 && on.surface(x + s * q, at) > 0) q += r * 0.12; return q; }, rows = [y - r * 0.4, y, y + r * 0.6], [L, R] = [-1, 1].map((s) => min(...rows.map((at) => edge(s, at)))), need = r * 2.45;
      if (L + R < need * 2) { x += (R - L) / 2; r = max(0.03, r * (L + R) / (need * 2)); } else if (L < need) x += need - L; else if (R < need) x -= need - R;
      const [l, q] = [-1, 1].map((s) => min(...[y - r * 0.4, y, y + r * 0.6].map((at) => edge(s, at)))); apart = clamp(min(l, q) / r - 1.35, 1.04, apart);
      put = (ex, ey) => {
        const e = r * 0.5, h = on.surface;
        if (!(h(ex, ey) > r * 0.4)) {                       // over the edge of the face: as far forward as the clay beside it
          const [a, b, c, q] = on.swell.bounds, tx = (a + c) / 2 - ex, ty = (b + q) / 2 - ey, l = hypot(tx, ty) || 1, k = min(l, r * 0.7) / l; return [[ex, ey, max(h(ex + tx * k, ey + ty * k), h(ex, ey)) + r * 0.12], new THREE.Vector3(-tx / l * 0.15, 0, 1).normalize()];
        }
        const n = new THREE.Vector3(h(ex - e, ey) - h(ex + e, ey), h(ex, ey - e) - h(ex, ey + e), 2 * e); n.z += n.length() * 0.8; return [[ex, ey, h(ex, ey) + r * 0.12], n.normalize()]; };
    } else {                                               // a coil looks out of its higher end, or its peak if it has one
      const a = on.path[0], b = on.path.at(-1), top = on.path.reduce((m, p) => (p[1] > m[1] ? p : m)), peak = top[1] - max(a[1], b[1]) > (on.bounds[4] - on.bounds[1]) * 0.35, end = peak ? top : a[1] >= b[1] ? a : b; r = clamp(on.r * 0.85, 0.035, 0.17); apart = 1.04; [x, y] = end; y += on.r * 0.5;
      put = (ex, ey) => [[ex, ey, on.r * 0.75], new THREE.Vector3(0, 0, 1)];
    }
    while (apart > 1.04 && on.surface && [-1, 1].some((s) => on.surface(x + s * r * (apart + 0.85), y) <= r * 0.5)) apart = max(1.04, apart - 0.14);   // both on the head
    if (drawn) {
      const gap = min(...drawn.slice(1).map((q, i) => hypot(q.x - drawn[i].x, q.y - drawn[i].y)), Infinity), most = max(...drawn.map((q) => q.r)), full = drawn[0].stuck !== undefined ? most : clamp(max(most, min(r * (drawn.length > 1 ? 0.8 : 1.2), gap * 0.36)), 0.03, gap * 0.52);
      x = drawn.reduce((t, q) => t + q.x, 0) / drawn.length; y = min(...drawn.map((q) => q.y)); r = full;
      drawn.forEach((q, i) => { const e = makeEye(q.stuck === undefined ? full * max(0.55, q.r / most) : q.r, on.color, seed + i, 0, q); e.group.userData.stuck = d.stuck[q.stuck]; [e.p, e.n] = put(q.x, q.y); for (const p of d.pieces) if (p.mesh.visible && !p.on && p.surface) e.p[2] = max(e.p[2], p.surface(q.x, q.y) + r * 0.12); d.eyes.push(e); hull.add(e.group); });
    } else {
      if (mouth) { x = mouth.x; const nose = taken.map((p) => box(p.trace)).filter((b) => b[0] < x + r && b[2] > x - r && b[1] > mouth.y).map((b) => b[3] + r * 0.7); y = min(max(mouth.y + mouth.h + r * 1.5, ...nose), on.swell.bounds[3] - r * 1.2); }      // beside the top of a nose, if there is one
      if (mouth) apart = min(apart, 1.2);
      if (said && y - r * 1.2 < said.y + said.h && y + r * 1.2 > said.y - said.h && abs(said.x - x) < said.w + r * 2) y = min(said.y + said.h + r * 1.15, (on.swell?.bounds ?? [0, 0, 0, Infinity])[3] - r * 1.1);
      for (const s of [-1, 1]) { const e = makeEye(r * (1 - s * look.uneven), on.color, seed + s, look.brows && !mouth ? s : 0); [e.p, e.n] = put(x + s * r * apart, y + (s < 0 ? r * 0.06 : 0)); d.eyes.push(e); hull.add(e.group); }
    }
    if (said) { mouthAt = [said.x, said.y, said.w * 1.1, said.h * 1.2]; own = said; return; }
    if (!on.surface) return;
    if (mouth) x = mouth.x;
    let my = mouth ? mouth.y : y - r * (drawn?.length === 1 ? 1.65 : 2.05); if (!mouth) for (const q of low) if (abs(q.x - x) < q.w + r && q.y < my + r * 0.5 && q.y > my - r * 2) my = q.y - r * 0.5;      // under a nose or a moustache that was stuck on
    const reach = (s) => { let q = 0; while (q < r * 3 && on.surface(x + s * q, my - r * 0.3) > r * 0.4) q += r * 0.1; return q; }, [ml, mr] = [reach(-1), reach(1)];
    const w = min(mouth ? clamp(mouth.w, r * 0.6, r * 1.6) : r * 1.15, (ml + mr) / 2.5); x += ml < w * 1.25 ? w * 1.25 - ml : mr < w * 1.25 ? mr - w * 1.25 : 0;       // all of the mouth on the clay
    const dark = mouth && !mouth.piece.swell ? new THREE.Color(mouth.piece.color) : isDark(on.color) ? new THREE.Color(0xb9a489) : new THREE.Color(on.color).multiplyScalar(0.22);
    if (w < r * 0.4) return;
    // Under eyes that were drawn there may be a door or a beak. A mouth of ours across it would spoil it, so there is none.
    if (!mouth && inWay.some((p) => { const b = box(p.trace); return b[0] < x + w && b[2] > x - w && b[1] < my + r * 0.4 && b[3] > my - r * 0.5; })) return;
    mouthAt = [x, my, mouth ? mouth.w * 1.1 : w * 1.25, mouth ? max(mouth.h, r * 0.85) : r * 0.85]; own = mouth?.piece;
    d.say = (name) => {                                    // a mouth is made the first time it is needed, then kept
      if (d.mouths[name] || own) return;                                                  // the mouth that was drawn is the one it wears
      const at = MOUTHS[name === 'smile' ? look.rest : name], path = Array.from({ length: 25 }, (_, i) => { const [u, v] = at(i / 12 - 1), px = x + u * w, py = my + v * w; return [px, py, on.surface(px, py) + r * 0.02]; });
      const b = box(path), k = r * 0.17, zs = path.map((p) => p[2]);
      const mesh = makePiece(sd.coil(path, k), [b[0] - k * 1.5, b[1] - k * 1.5, min(...zs) - k * 1.5, b[2] + k * 1.5, b[3] + k * 1.5, max(...zs) + k * 1.5], dark, { seed, scale: 1 / r, detail: 3 / k });
      const piece = { kind: 'mouth', name }; install(piece, mesh); d.mouths[name] = piece;
    };
  };

  // ---- ready-made pieces (claystickers.js), pressed on where somebody put them.
  // How far forward the clay is at (x, y), whatever it is part of: drawn pieces, coils and limbs that were pulled out.
  const along = (path, r, x, y) => { let best = 0; for (let i = 0; i < path.length; i++) { const [ax, ay, az = 0] = path[max(i - 1, 0)], [bx, by, bz = 0] = path[i], ex = bx - ax, ey = by - ay, t = clamp(((x - ax) * ex + (y - ay) * ey) / (ex * ex + ey * ey || 1), 0, 1), q = hypot(x - ax - ex * t, y - ay - ey * t) / r; if (q < 1) best = max(best, az + (bz - az) * t + r * sqrt(1 - q * q)); } return best; };
  const depthOf = (p, x, y) => (p.surface ? p.surface(x, y) : p.path ? along(p.path, p.r, x, y) : 0);
  d.top = (x, y) => { let z = 0; for (const p of d.pieces) if (p.mesh.visible) z = max(z, depthOf(p, x, y)); for (const p of d.pulls) z = max(z, along(p.path, p.r, x, y)); return z; };
  const under = (x, y) => { let best = null, z = 0; for (const p of d.pieces) { const h = depthOf(p, x, y); if (h > 0 && h >= z) { z = h; best = p; } } return best ?? (d.pulls.some((p) => along(p.path, p.r, x, y) > 0) ? body : null); };
  // The clay nearest to (x, y), a little way in from its edge, or the same place if it is on the clay.
  d.nearest = (x, y, inset = 0.03) => {
    if (d.top(x, y) > 0) return [x, y]; let best = null, gap = Infinity;
    for (const p of [...d.pieces.filter((q) => q.trace).map((q) => q.trace), ...d.pulls.map((q) => q.path)]) for (const [u, v] of p) { const g = hypot(u - x, v - y); if (g < gap) { gap = g; best = [u, v]; } }
    if (!best) return [x, y]; const [u, v] = best, l = gap || 1; for (const s of [inset, inset / 2, 0]) { const q = [u + (u - x) / l * s, v + (v - y) / l * s]; if (d.top(...q) > 0) return q; } return best;
  };
  const cast = new Map();                                    // what each kind of piece looks like before it is put anywhere, sculpted once for this creature
  const partsOf = (name) => { if (!cast.has(name)) cast.set(name, sculptParts(name, seed)); return cast.get(name); };
  // Where every copy of a piece goes: { x, y, z, side, host, size }. side -1 is its mirror picture.
  const spots = (s) => {
    const { how } = STICKERS[s.sticker], [x, y] = s.at, middle = (p) => (p?.swell && !p.on ? (p.bounds[2] + p.bounds[5]) / 2 : 0);
    if (s.sticker === 'ears') {
      const seat = under(x, y) ?? d.head ?? body, h = seat.on ? body : seat, [a, , c] = h.swell?.bounds ?? h.bounds, walk = (q) => { let u = x; while (u > a && u < c && depthOf(h, u, y) > 0) u += q * 0.01; return u; };
      return [-1, 1].map((q) => ({ x: walk(q) + q * s.size * 0.16, y, z: middle(h), side: q, host: h }));
    }
    if (s.sticker === 'shoes') {
      const low0 = min(...d.pieces.map((p) => p.low)), mid = body.swell ? (body.swell.bounds[0] + body.swell.bounds[2]) / 2 : 0, near = low0 + (max(...d.pieces.map((p) => p.mesh.geometry.boundingBox.max.y)) - low0) * 0.1;
      const ends = [...d.pieces.filter((p) => p.path && !p.on), ...d.pulls].flatMap((l) => [l.path[0], l.path.at(-1)].filter((q) => q[1] - l.r < near).map(([u, v, z = 0]) => ({ x: u + (u < mid ? -1 : 1) * s.size * 0.05, y: v - s.size * 0.02, z, side: u < mid ? -1 : 1, host: d.pulls.includes(l) ? body : l })));
      if (ends.length) return ends;
      const b = body.swell?.bounds ?? body.bounds, [a, low, c, high] = body.swell ? b : [b[0], b[1], b[3], b[4]], feet = []; let run = null;      // whatever of it touches the table is a foot; if that is one broad bottom, it gets two shoes
      const bottom = (u) => { for (let v = low; v < high; v += 0.01) if (depthOf(body, u, v) > 0) return v; return Infinity; };
      for (let u = a; u <= c + 0.01; u += 0.01) { if (bottom(u) < low + (high - low) * 0.09) (run ??= [u, u])[1] = u; else if (run) { feet.push(run); run = null; } } if (run) feet.push(run);
      const wide = c - a, at = feet.length > 1 ? feet.slice(0, 6).map(([p, q]) => (p + q) / 2) : [-1, 1].map((q) => (feet[0] ? (feet[0][0] + feet[0][1]) / 2 : (a + c) / 2) + q * max(s.size * 0.55, wide * 0.2)), k = feet.length > 1 ? min(s.size, 1.2 * min(...at.slice(1).map((v, i) => v - at[i]))) : s.size;
      return at.map((u) => ({ x: u, y: min(bottom(u), low + (high - low) * 0.25) - k * 0.12, z: 0, side: u < (a + c) / 2 ? -1 : 1, host: body, size: k }));
    }
    let host = under(x, y); if (!host && how === 'wear') for (let v = y; !host && v > y - s.size; v -= 0.02) host = under(x, v);
    if (!host) host = under(...d.nearest(x, y)) ?? body; for (let p = host; p.on; p = p.on) host = p.on;
    return [{ x, y, z: middle(host), side: 1, host }];
  };
  const settle = (s) => {
    const def = STICKERS[s.sticker], parts = partsOf(s.sticker), places = def.how === 'eyes' ? [] : spots(s);
    for (const l of s.lumps.splice(places.length * parts.length)) { hull.remove(l.mesh); l.mesh.geometry.dispose(); l.mesh.material.dispose(); }
    places.forEach((q, n) => {
      const k = q.size ?? s.size, c = cos(s.turn) * k, w = sin(s.turn) * k, mirror = q.side; let ground = null, lift = (def.lift ?? 0) * k, zAt = q.z;
      if (def.how === 'lay') {                              // the clay under it, evened out, so it lies on a bump rather than breaking over it
        const reach = k * 0.75, cell = reach / 8, [mx, my] = [q.x - w * def.frame[0], q.y + c * def.frame[0]]; let peak = 0; for (let j = -8; j <= 8; j += 2) for (let i = -8; i <= 8; i += 2) peak = max(peak, d.top(mx + i * cell, my + j * cell));
        ground = drape(Object.assign((x, y) => d.top(x, y), { peak: peak || 0.05 }), { x0: mx - reach - cell, y0: my - reach - cell, nx: 19, ny: 19, cell });
        if (def.stiff) { let a = 0, bx = 0, by = 0, xx = 0, m = 0; for (let j = -3; j <= 3; j++) for (let i = -5; i <= 5; i++) { const u = i * k * 0.09, v = j * k * 0.06, h = ground(mx + u, my + v); a += h; bx += h * u; by += h * v; xx += u * u; m++; } a /= m; const bend = min(1.6 / k, 6) * 0.12, ty = clamp(by / (m * (k * 0.12) ** 2), -0.5, 0.5), tx = clamp(bx / xx, -0.6, 0.6); ground = (x, y) => a + tx * (x - mx) + ty * (y - my) - bend * (x - mx) ** 2; for (const e of d.eyes) if (hypot(e.p[0] - mx, (e.p[1] - my) * 1.6) < k * 0.5) lift = max(lift, e.p[2] + e.r * (s.sticker === 'shades' ? 0.92 : 0.5) - ground(e.p[0], e.p[1])); }
      } else if (def.how === 'wear') for (const { pos } of parts.slice(0, 1)) for (let i = 0; i < pos.length; i += 9) if (abs(pos[i]) < 0.22 && pos[i + 2] > 0.05 && pos[i + 1] < 0.12) {      // worn low it goes over the forehead, and not into it
        const x = q.x + pos[i] * c - pos[i + 1] * w, y = q.y + pos[i] * w + pos[i + 1] * c, h = d.top(x, y); if (h > 0) zAt = max(zAt, h + k * 0.02 - pos[i + 2] * k);
      }
      const near = q.host === body && (d.pulls.length || d.bones.length) ? nearestPoint(q.x, q.y) : -1;
      parts.forEach((part, m) => {
        const at = n * parts.length + m; let l = s.lumps[at];
        if (!l) {
          const mesh = partMesh(part, s.color ?? def.color, seed * 1.37 + m * 2.1); mesh.userData.stuck = s; mesh.raycast = raycast; hull.add(mesh); l = s.lumps[at] = { kind: 'sticker', part, mesh, side: 1 };
          mesh.userData.lump = l; if (gpu) wire(mesh);
        }
        if (l.side !== mirror) { const ix = l.mesh.geometry.index.array; for (let i = 0; i < ix.length; i += 3) { const t = ix[i]; ix[i] = ix[i + 1]; ix[i + 1] = t; } l.mesh.geometry.index.needsUpdate = true; l.side = mirror; }
        const { pos, nrm } = part, a = l.base ??= new Float32Array(pos.length), b = l.baseN ??= new Float32Array(pos.length), box = [Infinity, Infinity, -Infinity, -Infinity], e = k * 0.04, cu = c / k, wu = w / k;
        for (let i = 0; i < pos.length; i += 3) {
          const u = pos[i] * mirror, v = pos[i + 1], x = q.x + u * c - v * w, y = q.y + u * w + v * c; let nx = nrm[i] * mirror * cu - nrm[i + 1] * wu, ny = nrm[i] * mirror * wu + nrm[i + 1] * cu, nz = nrm[i + 2], z = zAt;
          if (ground) { z = ground(x, y) + lift; nx -= nz * (ground(x + e, y) - ground(x - e, y)) / (2 * e); ny -= nz * (ground(x, y + e) - ground(x, y - e)) / (2 * e); const r = hypot(nx, ny, nz) || 1; nx /= r; ny /= r; nz /= r; }
          a[i] = x; a[i + 1] = y; a[i + 2] = z + pos[i + 2] * k; b[i] = nx; b[i + 1] = ny; b[i + 2] = nz;
          if (x < box[0]) box[0] = x; if (y < box[1]) box[1] = y; if (x > box[2]) box[2] = x; if (y > box[3]) box[3] = y;
        }
        l.mesh.userData.box = box; l.host = q.host; l.near = near; remark(l);
      });
    });
  };
  // The body's own point nearest to a place: what is stuck to an arm that was pulled out swings with that arm.
  const nearestPoint = (x, y) => { let best = -1, gap = Infinity; const a = body.base, n = body.mesh.geometry.split?.from ?? a.length / 3; for (let i = 0; i < n; i++) { const g = (a[i * 3] - x) ** 2 + (a[i * 3 + 1] - y) ** 2; if (g < gap) { gap = g; best = i; } } return best; };
  const settleAll = () => { if (d.stuck.length) { for (const s of d.stuck) settle(s); refit(); } };
  // { sticker, at, size, turn, color }, in the creature's own space. Returns what restick() and unstick() take.
  d.stick = ({ sticker, at, size, turn = 0, color }, index = d.done.length) => {
    if (!STICKERS[sticker]) throw new Error(`no sticker called ${sticker}`); const s = { sticker, at: [...at], size, turn, color, lumps: [], pop: 1 };
    d.stuck.push(s); d.done.splice(index, 0, { stuck: s }); reface(); settle(s); if (STICKERS[sticker].how === 'eyes') settleAll(); refit(); d.pose(); return s;
  };
  d.restick = (s, change = {}) => {
    if ('color' in change && change.color !== s.color) for (const l of s.lumps.splice(0)) { hull.remove(l.mesh); l.mesh.geometry.dispose(); l.mesh.material.dispose(); }
    Object.assign(s, change); reface(); settleAll(); refit(); d.pose();
  };
  // Several at once, as when a word makes room for one more letter: [[stuck, { at, size }], ...], each laid again only once.
  d.arrange = (changes) => { for (const [s, to] of changes) Object.assign(s, to); reface(); settleAll(); refit(); d.pose(); };
  d.unstick = (s) => {
    for (const l of s.lumps.splice(0)) { hull.remove(l.mesh); l.mesh.geometry.dispose(); l.mesh.material.dispose(); }
    d.stuck.splice(d.stuck.indexOf(s), 1); const at = d.done.findIndex((o) => o.stuck === s); if (at >= 0) d.done.splice(at, 1); reface(); settleAll(); refit(); d.pose(); return at;
  };

  // local: the points are already in the creature's own space (a stroke added to one that has been standing about).
  // width: how thick a line is, against an ordinary one. A filled shape has its outline for that.
  d.add = ({ points, color = d.coat, local = false, width = 1 }) => {
    const b = box(points), size = hypot(b[2] - b[0], b[3] - b[1]);
    if (!d.origin) { d.origin = [(b[0] + b[2]) / 2, b[1]]; d.coat = color; }
    const closed = isClosed(points), pts = tidy(local ? points : points.map(([x, y]) => [x - d.origin[0], y - d.origin[1]]), max(size / 70, 0.012));
    const met = body ? joint(closed ? [...pts] : pts) : null;
    // A head drawn just short of its body is brought up to it, or it would float there.
    if (closed && met?.to && met.gap < 0.16) { const [x, y] = pts[min(met.i, pts.length - 1)], k = (met.gap + line) / met.gap; pts.forEach((p, n) => { pts[n] = [p[0] + (met.to[0] - x) * k, p[1] + (met.to[1] - y) * k]; }); }
    const piece = closed ? cushionPiece(pts, color) : coilPiece(pts, color, width); piece.trace = pts;
    d.pieces.push(piece); body ??= piece; build(piece); if (met) hang(piece, met); refit();
    if (piece === body) { if (eyes) face(); } else { d.done.push({ piece }); reface(); settleAll(); }
    d.pose();
    return piece;
  };

  // Pull a limb out of the body along a path of [x, y]. While it grows it is a piece of its own; done melts it in.
  let stretching = null;
  const limb = (path) => {
    const b0 = body.bounds, size = max(b0[3] - b0[0], b0[4] - b0[1]), len = path.reduce((s, p, i) => s + (i ? hypot(p[0] - path[i - 1][0], p[1] - path[i - 1][1]) : 0), 0);
    const down = (q) => q.at(-1)[1] < b0[1], twin = down(path) && d.pulls.find((p) => down(p.path)), r0 = twin ? twin.r : size * 0.12 / sqrt(1 + len / size), r1 = r0 * 0.72, b = box(path), z = r0 * 1.5;
    return { path, f: op.blend(r0 * 0.6, sd.coil(path.map(([x, y]) => [x, y, 0]), r0, r1), sd.sphere(...path.at(-1), 0, r1 * 1.18)), bounds: [b[0] - z, b[1] - z, -z, b[2] + z, b[3] + z, z], r: r0 };
  };
  d.pull = (path, done = false) => {
    if (stretching) { hull.remove(stretching.mesh); stretching.mesh.geometry.dispose(); stretching.mesh.material.dispose(); d.pieces.splice(d.pieces.indexOf(stretching), 1); stretching = null; }
    if (path.length < 2) return;
    const p = limb(path);
    if (done) { d.pulls.push(p); d.done.push({ pull: p }); refit(); build(body); refit(); settleAll(); } else {
      stretching = { kind: 'limb', color: d.coat }; d.pieces.push(stretching);
      install(stretching, makePiece(p.f, p.bounds, d.coat, { seed, scale: 3, detail: clamp(3 / p.r, 30, 70) })); refit();
    }
    d.pose();
  };

  d.mark = (m) => { d.marks.push(m); d.done.push({ mark: m }); d.remark(); return m; };
  d.remark = () => { bent = ''; posed++; for (const p of [...d.pieces, ...d.stuck.flatMap((s) => s.lumps)]) { remark(p); if (gpu) rest(p); } };

  // ---- bending. Everything below works on points in the creature's own space, feet at y = foot.
  let P = { ...REST };
  const bend = (piece) => {
    const s = P.squash, w = 1 / sqrt(s), H = d.height * s || 1, k = P.bend, sw = piece?.attach && !piece.leg && !piece.trunk ? P.sway : 0;
    const go = P.step || P.lift, walk = go && piece?.leg && !piece.trunk;
    const tread = (x, y, leg, k) => {                        // from the hip: forward or back, and the one in the air is drawn up a little, as a knee would
      const [ax, ay] = leg.attach, dx = x - ax, dy = y - ay, side = leg.both ? (dx < 0 ? -1 : 1) : leg.turn ?? 1, a = P.step * side * 0.34 * k, c = cos(a), q = sin(a), up = max(0, P.lift * side) * 0.24 * k;
      return [ax + dx * c - dy * q, ay + (dx * q + dy * c) * (1 - up)];
    };
    // This runs for every point of every creature, twelve times a second, so what is the same for all of them is
    // worked out here, and nothing below makes an array or calls hypot(), which is many times slower than sqrt().
    const { sway, twist, ripple, phase } = P, thick = P.swell * (piece?.pop ?? 1), flat = max(thick, 0.05), wide = 9 / (d.width || 1), foot = d.foot, curl = abs(k) > 1e-4;
    const stride = go ? piece?.stride : null, swing = sway ? piece?.swing : null, both = sw ? piece.both : false, [px = 0, py = 0] = piece?.attach ?? [], far = piece?.reach ?? 1, turn = sw * (both ? 0.6 : 1);
    const joints = P.joints;
    const collectActiveWire = (rig, raw) => {
      if (!rig || !isJointActive(raw)) return null;
      const K = rig.segWeights.length;
      const angles = parseJointAngles(raw, K);
      const segs = [];
      for (let j = K - 1; j >= 0; j--) {
        if (abs(angles[j]) > 1e-4) {
          segs.push({ ax: rig.restNodes[j][0], ay: rig.restNodes[j][1], angle: angles[j], weights: rig.segWeights[j], segIndex: j });
        }
      }
      if (!segs.length) return null;
      return { mask: segs.length === 1 ? segs[0].weights : rig.segWeights[0], segs };
    };
    let activePulls = null;
    if (joints && piece === body && body?.pullRigs) {
      for (let pk = 0; pk < d.pulls.length; pk++) {
        const entry = collectActiveWire(body.pullRigs[pk], joints['pull:' + pk]);
        if (entry) (activePulls ??= []).push(entry);
      }
    }
    let activePieceWire = null;
    let pieceJFallback = 0;
    if (joints && piece && piece !== body && piece.attach && piece.reach && !piece.trunk) {
      const idx = d.pieces.indexOf(piece);
      if (idx >= 0) {
        const raw = joints['piece:' + idx];
        if (isJointActive(raw)) {
          if (piece.wireRig) {
            const entry = collectActiveWire(piece.wireRig, raw);
            if (entry) activePieceWire = { rig: piece.wireRig, segs: entry.segs };
          } else {
            const a = parseJointAngles(raw, 1)[0];
            if (abs(a) > 1e-4) pieceJFallback = a;
          }
        }
      }
    }
    let activeBones = null;
    if (joints && piece === body && body?.boneRigs) {
      for (let bi = 0; bi < d.bones.length; bi++) {
        const entry = collectActiveWire(body.boneRigs[bi], joints['bone:' + d.bones[bi].id]);
        if (entry) (activeBones ??= []).push(entry);
      }
    }
    return (x, y, z, nx, ny, nz, out, i = -1) => {
      let v;
      if (activePulls && i >= 0) {
        for (let pi = 0; pi < activePulls.length; pi++) {
          const ap = activePulls[pi];
          if (ap.mask[i] <= 1e-4) continue;
          const segs = ap.segs;
          for (let si = 0; si < segs.length; si++) {
            const seg = segs[si], pw = seg.weights[i];
            if (pw > 1e-4) {
              const a = seg.angle * pw, dx = x - seg.ax, dy = y - seg.ay, c = cos(a), q = sin(a);
              x = seg.ax + dx * c - dy * q; y = seg.ay + dx * q + dy * c; v = nx * c - ny * q; ny = nx * q + ny * c; nx = v;
            }
          }
        }
      }
      if (activePieceWire) {
        const segs = activePieceWire.segs;
        if (i >= 0) {
          for (let si = 0; si < segs.length; si++) {
            const seg = segs[si], pw = seg.weights[i];
            if (pw > 1e-4) {
              const a = seg.angle * pw, dx = x - seg.ax, dy = y - seg.ay, c = cos(a), q = sin(a);
              x = seg.ax + dx * c - dy * q; y = seg.ay + dx * q + dy * c; v = nx * c - ny * q; ny = nx * q + ny * c; nx = v;
            }
          }
        } else {
          // Sticker attached to a drawn coil piece (near === -1): evaluate arc-length at rest (x, y).
          const rig = activePieceWire.rig;
          const pm = projectPolylineArc2D(rig.mainPts, rig.mainCum, x, y);
          let mainSide = true, sOtherVal = 0;
          if (rig.otherPts && rig.otherCum) {
            const po = projectPolylineArc2D(rig.otherPts, rig.otherCum, x, y);
            if (po.d2 < pm.d2 - 1e-9) { mainSide = false; sOtherVal = po.s; }
          }
          const w0 = smoothstep01(0, rig.segHalfWidths[0], mainSide ? pm.s : (rig.both ? sOtherVal : 0));
          if (w0 > 1e-4) {
            for (let si = 0; si < segs.length; si++) {
              const seg = segs[si], j = seg.segIndex;
              let pw;
              if (j === 0) pw = w0;
              else if (!mainSide) pw = 0;
              else pw = w0 * smoothstep01(rig.segCenters[j] - rig.segHalfWidths[j], rig.segCenters[j] + rig.segHalfWidths[j], pm.s);
              if (pw > 1e-4) {
                const a = seg.angle * pw, dx = x - seg.ax, dy = y - seg.ay, c = cos(a), q = sin(a);
                x = seg.ax + dx * c - dy * q; y = seg.ay + dx * q + dy * c; v = nx * c - ny * q; ny = nx * q + ny * c; nx = v;
              }
            }
          }
        }
      } else if (pieceJFallback) {
        const dx = x - px, dy = y - py, tJ = min(1, sqrt(dx * dx + dy * dy) / max(far * 0.30, 1e-4));
        const a = pieceJFallback * (tJ * tJ * (3 - 2 * tJ)), c = cos(a), q = sin(a);
        x = px + dx * c - dy * q; y = py + dx * q + dy * c; v = nx * c - ny * q; ny = nx * q + ny * c; nx = v;
      }
      if (activeBones && i >= 0) {
        for (let bi = 0; bi < activeBones.length; bi++) {
          const ab = activeBones[bi];
          if (ab.mask[i] <= 1e-4) continue;
          const segs = ab.segs;
          for (let si = 0; si < segs.length; si++) {
            const seg = segs[si], bw = seg.weights[i];
            if (bw > 1e-4) {
              const a = seg.angle * bw, dx = x - seg.ax, dy = y - seg.ay, c = cos(a), q = sin(a);
              x = seg.ax + dx * c - dy * q; y = seg.ay + dx * q + dy * c; v = nx * c - ny * q; ny = nx * q + ny * c; nx = v;
            }
          }
        }
      }
      if (stride && i >= 0 && stride[i]) { const q = tread(x, y, d.pulls[piece.from[i]], stride[i]); x = q[0]; y = q[1]; }
      if (walk) { const q = tread(x, y, piece, min(1, 1.6 * sqrt((x - px) * (x - px) + (y - py) * (y - py)) / far)); x = q[0]; y = q[1]; }
      if (swing && i >= 0 && swing[i]) { const at = d.pulls[piece.from[i]].attach, ax = at[0], ay = at[1], a = sway * swing[i] * (ax < 0 ? -1 : 1), dx = x - ax, dy = y - ay, c = cos(a), q = sin(a); x = ax + dx * c - dy * q; y = ay + dx * q + dy * c; v = nx * c - ny * q; ny = nx * q + ny * c; nx = v; }
      if (sw) { const dx = x - px, dy = y - py, a = turn * ((both ? dx : px) < 0 ? -1 : 1) * min(1, sqrt(dx * dx + dy * dy) / far), c = cos(a), q = sin(a); x = px + dx * c - dy * q; y = py + dx * q + dy * c; v = nx * c - ny * q; ny = nx * q + ny * c; nx = v; }
      z *= thick; nz /= flat;
      x *= w; z *= w; y = (y - foot) * s; nx /= w; nz /= w; ny /= s;
      if (ripple) y += ripple * (1 + sin(x * wide + phase)) / 2;             // a hump that travels along something long
      const t = y / H < -0.2 ? -0.2 : y / H > 1.4 ? 1.4 : y / H;
      if (twist) { const a = twist * t, c = cos(a), q = sin(a); v = x * c + z * q; z = z * c - x * q; x = v; v = nx * c + nz * q; nz = nz * c - nx * q; nx = v; }
      if (curl) { const a = k * t, c = cos(a), q = sin(a); y = (H / k) * q - x * q; x = (H / k) * (1 - c) + x * c; v = nx * c + ny * q; ny = ny * c - nx * q; nx = v; }
      const l = sqrt(nx * nx + ny * ny + nz * nz) || 1; out[0] = x; out[1] = y; out[2] = z; out[3] = nx / l; out[4] = ny / l; out[5] = nz / l;
    };
  };
  const bendMesh = (piece, host = piece, near = -1) => {
    const g = piece.mesh.geometry, { position, normal } = g.attributes, pos = position.array, nrm = normal.array, a = piece.shape, b = piece.shapeN, f = bend(host), o = _bendOut;
    let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
    // Three points in four only lie between two others, so those are put back between them by refine()'s own rule, a
    // tenth of the work of bending them.
    const split = g.split, whole = split ? split.from * 3 : a.length;
    for (let i = 0, n = 0; i < whole; i += 3, n++) {
      f(a[i], a[i + 1], a[i + 2], b[i], b[i + 1], b[i + 2], o, host === piece ? n : near); const x = o[0], y = o[1], z = o[2];
      pos[i] = x; pos[i + 1] = y; pos[i + 2] = z; nrm[i] = o[3]; nrm[i + 1] = o[4]; nrm[i + 2] = o[5];
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; if (z < z0) z0 = z; if (z > z1) z1 = z;
    }
    if (split) for (let e = 0, i = whole; i < a.length; e += 2, i += 3) {
      const p = split.ends[e] * 3, q = split.ends[e + 1] * 3, ax = nrm[p], ay = nrm[p + 1], az = nrm[p + 2], bx = nrm[q], by = nrm[q + 1], bz = nrm[q + 2];
      const hx = (pos[q] - pos[p]) / 2, hy = (pos[q + 1] - pos[p + 1]) / 2, hz = (pos[q + 2] - pos[p + 2]) / 2, da = 0.375 * (hx * ax + hy * ay + hz * az), db = -0.375 * (hx * bx + hy * by + hz * bz);
      pos[i] = pos[p] + hx - da * ax - db * bx; pos[i + 1] = pos[p + 1] + hy - da * ay - db * by; pos[i + 2] = pos[p + 2] + hz - da * az - db * bz;
      const nx = ax + bx, ny = ay + by, nz = az + bz, l = sqrt(nx * nx + ny * ny + nz * nz) || 1; nrm[i] = nx / l; nrm[i + 1] = ny / l; nrm[i + 2] = nz / l;
    }
    position.needsUpdate = normal.needsUpdate = true;
    const ball = (g.boundingSphere ??= new THREE.Sphere()); ball.center.set((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2); ball.radius = hypot(x1 - x0, y1 - y0, z1 - z0) / 2;
  };
  // A piece that was just pressed on: it lands too big or too small round its own middle, and settles.
  const swellUp = ({ mesh }, k) => { const g = mesh.geometry, p = g.attributes.position.array, { center: c } = g.boundingSphere; for (let i = 0; i < p.length; i += 3) { p[i] = c.x + (p[i] - c.x) * k; p[i + 1] = c.y + (p[i + 1] - c.y) * k; p[i + 2] = c.z + (p[i + 2] - c.z) * k; } };
  // The processor bends it after all, and the shader draws position and normal as they are until the next gpuBend().
  const cpuBend = (piece, host = piece, near = -1) => { bendMesh(piece, host, near); const b = piece.mesh.userData.bend; b.u.uBendM.value.y = 0; b.baked = posed; };
  // Bend every point into position and normal, as the shader does: none is put back between two others, so picking and
  // export find the clay where it is drawn. Nothing is sent to the graphics card, which bends from the shape at rest.
  const bake = (piece, host = piece.kind === 'sticker' ? piece.host : piece, near = piece.kind === 'sticker' ? piece.near : -1) => {
    const b = piece.mesh.userData.bend; if (b.u.uBendM.value.y < 0.5 || b.baked === posed) return;
    const { position, normal } = piece.mesh.geometry.attributes, pos = position.array, nrm = normal.array, a = piece.shape, n = piece.shapeN, f = bend(host), o = _bendOut;
    for (let i = 0, k = 0; i < a.length; i += 3, k++) {
      f(a[i], a[i + 1], a[i + 2], n[i], n[i + 1], n[i + 2], o, host === piece ? k : near);
      pos[i] = o[0]; pos[i + 1] = o[1]; pos[i + 2] = o[2]; nrm[i] = o[3]; nrm[i + 1] = o[4]; nrm[i + 2] = o[5];
    }
    b.baked = posed;
  };
  // The shape at rest the shader bends from, sent again when a mark has changed it.
  const rest = (piece) => {
    const b = piece.mesh.userData.bend; if (b.from === piece.shape) return;
    const { clayRest, clayRestN } = piece.mesh.geometry.attributes; clayRest.array = piece.shape; clayRestN.array = piece.shapeN;
    clayRest.needsUpdate = clayRestN.needsUpdate = true; b.from = piece.shape; b.box = extent(piece.shape);
  };
  // The same in the shader: the resting shape, sent once, and what this piece moves by.
  const gpuBend = (piece, host = piece, near = -1) => {
    const g = piece.mesh.geometry, b = piece.mesh.userData.bend, { uBendM: { value: M }, uBendL: { value: L }, uBendP: { value: Q } } = b.u;
    rest(piece);
    const go = Boolean(P.step || P.lift), walk = Boolean(host.leg && !host.trunk), sways = Boolean(host.attach && !host.leg && !host.trunk), [px = 0, py = 0] = host.attach ?? [];
    M.set(P.swell * (host.pop ?? 1), 1, walk ? host.turn ?? 1 : 0, sways ? 1 : 0); L.set(px, py, host.reach ?? 1, host.both ? 1 : 0);
    // How far each turn can go, for the bounds: the arguments of turnBox() after the box. k is the most a point goes
    // with the limb, or exactly how much when all of them go alike.
    const limb = (p) => [p.attach[0], p.attach[1], p.turn ?? 1, p.attach[0] < 0 ? -1 : 1], pack = (p, s, v) => [p.attach[0], p.attach[1], s * (p.turn ?? 1), v], span = (a, exact) => (exact ? [a, a] : [min(0, a), max(0, a)]);
    const tread = ([x, y, side], k, exact) => { const f = 1 - max(0, P.lift * side) * 0.24 * k; return [x, y, ...span(P.step * side * 0.34 * k, exact), exact ? [f] : [f, 1]]; };
    const wave = ([x, y, , side], k, exact) => [x, y, ...span(P.sway * k * side, exact)];
    let box = b.box; const turns = [];
    Q.set(0, 0, 0, 0);
    if (b.pulls !== null) {                                  // a body with limbs pulled out of it: each point knows which one it goes with
      const key = d.pulls.map((p) => limb(p)).join();
      if (b.pulls !== key || b.weights !== host.swing || b.marked !== host.shape) {
        // New weights go into the array already there: three.js frees the buffers of the attributes a geometry holds
        // when it is disposed, so one put in another's place would leave the old buffer on the graphics card.
        const n = host.base.length / 3, was = g.getAttribute('clayPull'), keep = was?.count === n, at = keep ? was.array : new Float32Array(n * 4), a = host.shape;
        const parts = d.pulls.map(() => ({ box: [Infinity, Infinity, -Infinity, -Infinity], most: [0, 0] })), still = [Infinity, Infinity, -Infinity, -Infinity];
        for (let i = 0; i < n; i++) {
          const k = host.from[i], s = host.stride[i], v = host.swing[i]; at.set(pack(d.pulls[k], s, v), i * 4);
          const part = s || v ? parts[k] : null, q = part ? part.box : still, x = a[i * 3], y = a[i * 3 + 1];
          if (x < q[0]) q[0] = x; if (y < q[1]) q[1] = y; if (x > q[2]) q[2] = x; if (y > q[3]) q[3] = y;
          if (part) { part.most[0] = max(part.most[0], s); part.most[1] = max(part.most[1], v); }
        }
        if (keep) was.needsUpdate = true; else g.setAttribute('clayPull', new THREE.BufferAttribute(at, 4));
        Object.assign(b, { pulls: key, weights: host.swing, marked: host.shape, parts, still });
      }
      if (go || P.sway) {                                    // what each limb moves, turned by itself, and the rest as it is
        let [x0, y0, x1, y1] = b.still;
        d.pulls.forEach((p, k) => {
          const { box: q0, most: [s, v] } = b.parts[k]; if (q0[0] > q0[2]) return; let q = q0;
          if (go && s) q = turnBox(q, ...tread(limb(p), s)); if (P.sway && v) q = turnBox(q, ...wave(limb(p), v));
          x0 = min(x0, q[0]); y0 = min(y0, q[1]); x1 = max(x1, q[2]); y1 = max(y1, q[3]);
        });
        if (x0 <= x1) box = [x0, y0, box[2], x1, y1, box[5]];
      }
    } else if (near >= 0 && host.stride) {                   // a sticker on such a body goes with the point under it, all of it alike
      const p = limb(d.pulls[host.from[near]]), sw = host.stride[near], sv = host.swing[near]; Q.set(...pack(d.pulls[host.from[near]], sw, sv));
      if (go && sw) turns.push(tread(p, sw, true)); if (P.sway && sv) turns.push(wave(p, sv, true));
    }
    // A limb drawn as a line of its own turns more the farther a point is from where it hangs, and one drawn through
    // turns each half its own way.
    const far = max(host.reach ?? 1, 1e-6), sides = (q) => (!host.both ? [null] : q[2] < px ? [-1] : q[0] >= px ? [1] : [-1, 1]);
    const most = (rate, f) => (q) => {
      const k = reachOf(q, px, py).map((v) => min(1, rate * v / far)), out = [px, py, Infinity, -Infinity, []];
      for (const side of sides(q)) for (const v of k) { const [a, g] = f(side, v); out[2] = min(out[2], a); out[3] = max(out[3], a); if (g !== undefined) out[4].push(g); }
      if (!out[4].length) out.pop(); return out;
    };
    const legSide = host.turn ?? 1, armSide = px < 0 ? -1 : 1, swing = P.sway * (host.both ? 0.6 : 1);
    if (go && walk) turns.push(most(1.6, (side, k) => { side ??= legSide; return [P.step * side * 0.34 * k, 1 - max(0, P.lift * side) * 0.24 * k]; }));
    if (P.sway && sways) turns.push(most(1, (side, k) => [swing * (side ?? armSide) * k]));
    const [x0, y0, z0, x1, y1, z1] = bentBox(box, { ...P, swell: M.x, foot: d.foot, height: d.height, wide: 9 / (d.width || 1), turns }), e = 1e-3 * (1 + max(x1 - x0, y1 - y0, z1 - z0));
    const s = g.boundingSphere; s.center.set((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2); s.radius = hypot(x1 - x0, y1 - y0, z1 - z0) / 2 + e;
  };
  // Bend everything on the processor now, every point as the shader does, so that the arrays of every mesh hold what
  // is drawn: for reading points, picking or export. The shader goes on drawing; nothing is sent to the graphics card.
  d.bake = () => {
    if (!gpu) return d;
    for (const p of [...d.pieces, ...d.stuck.flatMap((s) => s.lumps), ...Object.values(d.mouths)]) bake(p);   // hidden mouths too: an animated export shows them later
    return d;
  };
  const FRONT = new THREE.Vector3(0, 0, 1);
  let bent = '';
  const hasActiveJoint = (joints) => {
    if (!joints) return false;
    for (const k in joints) if (isJointActive(joints[k])) return true;
    return false;
  };
  const pieceUsesCpuJoint = (piece, joints) => {
    if (!piece || !joints) return false;
    if (piece === body) {
      for (let k = 0; k < d.pulls.length; k++) if (isJointActive(joints['pull:' + k])) return true;
      for (let bi = 0; bi < d.bones.length; bi++) if (isJointActive(joints['bone:' + d.bones[bi].id])) return true;
      return false;
    }
    if (piece.attach && piece.reach && !piece.trunk) {
      const idx = d.pieces.indexOf(piece);
      if (idx >= 0 && isJointActive(joints['piece:' + idx])) return true;
    }
    return false;
  };
  d.pose = (next) => {
    const again = !next; next ??= P;
    P = { ...REST, ...next, joints: next.joints && typeof next.joints === 'object' ? next.joints : {} };
    const jointsKey = hasActiveJoint(P.joints)
      ? Object.keys(P.joints).filter((k) => isJointActive(P.joints[k])).sort().map((k) => `${k}:${formatJointKey(P.joints[k])}`).join('|')
      : '';
    // Somebody who holds still and only looks around needs no bending. pose() by itself is for clay that has changed.
    const as = [P.squash, P.bend, P.sway, P.twist, P.step, P.lift, P.swell, P.ripple, P.ripple && P.phase, jointsKey, ...d.pieces.map((p) => p.pop), ...d.stuck.map((s) => s.pop)].join();
    if (again || as !== bent) {
      posed++;
      if (gpu) { const s = P.squash; shared.uBendA.value.set(s, 1 / sqrt(s), d.foot, d.height * s || 1); shared.uBendB.value.set(P.bend, P.twist, P.ripple, 9 / (d.width || 1)); shared.uBendC.value.set(P.phase, P.sway, P.step, P.lift); }
      for (const p of d.pieces) {
        const useCpu = !gpu || (Boolean(jointsKey) && pieceUsesCpuJoint(p, P.joints));
        if (!useCpu) gpuBend(p);
        else if (gpu) cpuBend(p);
        else bendMesh(p);
      }
      // A sticker still landing grows round the middle of its bent shape, which only the processor knows.
      for (const s of d.stuck) for (const l of s.lumps) {
        const hostCpu = Boolean(jointsKey) && pieceUsesCpuJoint(l.host, P.joints);
        if (gpu && s.pop === 1 && !hostCpu) gpuBend(l, l.host, l.near);
        else { (gpu ? cpuBend : bendMesh)(l, l.host, l.near); if (s.pop !== 1) swellUp(l, s.pop); }
      }
    }
    bent = as;
    const face = bend(null), o = _bendOut;
    for (const e of d.eyes) { const q = [...e.p]; const m = [0, 0, 0]; for (const k of d.marks) markShift(k, ...e.p, m); face(q[0] + m[0], q[1] + m[1], q[2] + m[2], e.n.x, e.n.y, e.n.z, o); e.group.position.set(o[0], o[1], o[2]); e.group.quaternion.setFromUnitVectors(FRONT, new THREE.Vector3(o[3], o[4], o[5])); e.group.scale.setScalar(max(0.01, P.eyes * (e.group.userData.stuck?.pop ?? 1))); poseEye(e, P.look, P.shut, P.mouth); }
    if (P.eyes > 0.6 && !d.held) d.say?.(P.mouth);
    for (const [name, m] of Object.entries(d.mouths)) { m.mesh.visible = name === P.mouth && P.eyes > 0.6; if (m.mesh.visible) (gpu ? gpuBend : bendMesh)(m); }
    group.position.set((d.origin?.[0] ?? 0) + P.x, P.y, 0); hull.rotation.set(0, P.turn, P.lean);
  };
  // Returns the puppet's rig skeleton in d.hull local space (midplane z = 0, post-bend(), pre-hull.rotation/wrapper).
  d.getSkeleton = () => {
    const out = [];
    if (!body) return out;
    const f = bend(null), o = _bendOut;
    const mapPt = (x, y, z = 0) => { f(x, y, z, 0, 0, 1, o); return [o[0], o[1], o[2]]; };
    const joints = P.joints || {};
    const midY = d.foot + d.height * 0.55;
    const topY = d.foot + d.height * 0.96;
    const spineRoot = mapPt(0, d.foot, 0), spineTip = mapPt(0, midY, 0), spineAng = Number(P.bend) || 0;
    out.push({
      id: 'spine',
      name: 'Spine',
      kind: 'spine',
      root: spineRoot,
      tip: spineTip,
      nodes: [spineRoot, spineTip],
      restNodes: [[0, d.foot], [0, midY]],
      angles: [spineAng],
      angle: spineAng,
      totalAngle: spineAng,
      restAngle: 0,
      removable: false
    });
    const headRoot = mapPt(0, midY, 0), headTip = mapPt(0, topY, 0), headAng = Number(P.lean) || 0;
    out.push({
      id: 'head',
      name: 'Head',
      kind: 'head',
      root: headRoot,
      tip: headTip,
      nodes: [headRoot, headTip],
      restNodes: [[0, midY], [0, topY]],
      angles: [headAng],
      angle: headAng,
      totalAngle: headAng,
      restAngle: 0,
      removable: false
    });
    let pullLegN = 0, pullArmN = 0;
    d.pulls.forEach((p, k) => {
      if (!p.attach || !p.reach || !p.path?.length) return;
      const tipRaw = p.path.at(-1);
      const id = 'pull:' + k;
      const rig = body.pullRigs?.[k];
      const restNodes = rig?.restNodes?.length >= 2
        ? rig.restNodes.map(([x, y]) => [x, y])
        : [[p.attach[0], p.attach[1]], [tipRaw[0], tipRaw[1]]];
      const K = restNodes.length - 1;
      const angles = parseJointAngles(joints[id], K);
      const posed2D = cascadeNodes2D(restNodes, angles);
      const nodes = posed2D.map(([nx, ny]) => mapPt(nx, ny, 0));
      let totalAngle = 0;
      for (let j = 0; j < angles.length; j++) totalAngle += angles[j];
      const restAngle = Math.atan2(restNodes.at(-1)[1] - restNodes[0][1], restNodes.at(-1)[0] - restNodes[0][0]);
      const label = p.leg ? `Leg ${++pullLegN}` : `Limb ${++pullArmN}`;
      out.push({
        id,
        name: label,
        kind: 'pull',
        root: nodes[0],
        tip: nodes.at(-1),
        nodes,
        restNodes,
        angles,
        angle: angles[0],
        totalAngle,
        restAngle,
        removable: false
      });
    });
    let pieceLegN = 0, pieceArmN = 0;
    d.pieces.forEach((p, idx) => {
      if (p === body || !p.attach || !p.reach || p.trunk) return;
      const pts = p.path || p.trace;
      let tipRaw = [p.attach[0], p.attach[1] + p.reach];
      if (pts?.length) {
        let bestD = -1;
        for (const pt of pts) {
          const dd = (pt[0] - p.attach[0]) ** 2 + (pt[1] - p.attach[1]) ** 2;
          if (dd > bestD) { bestD = dd; tipRaw = pt; }
        }
      }
      const id = 'piece:' + idx;
      const restNodes = p.wireRig?.restNodes?.length >= 2
        ? p.wireRig.restNodes.map(([x, y]) => [x, y])
        : [[p.attach[0], p.attach[1]], [tipRaw[0], tipRaw[1]]];
      const K = restNodes.length - 1;
      const angles = parseJointAngles(joints[id], K);
      const posed2D = cascadeNodes2D(restNodes, angles);
      const endRest = restNodes.at(-1);
      const swayAng = !p.leg ? (Number(P.sway) || 0) * (p.both ? 0.6 : 1) * ((p.both ? endRest[0] - p.attach[0] : p.attach[0]) < 0 ? -1 : 1) : 0;
      if (abs(swayAng) > 1e-6) {
        const ax = restNodes[0][0], ay = restNodes[0][1], c = cos(swayAng), q = sin(swayAng);
        for (let m = 1; m < posed2D.length; m++) {
          const dx = posed2D[m][0] - ax, dy = posed2D[m][1] - ay;
          posed2D[m][0] = ax + dx * c - dy * q;
          posed2D[m][1] = ay + dx * q + dy * c;
        }
      }
      const nodes = posed2D.map(([nx, ny]) => mapPt(nx, ny, 0));
      let totalAngle = 0;
      for (let j = 0; j < angles.length; j++) totalAngle += angles[j];
      const restAngle = Math.atan2(endRest[1] - restNodes[0][1], endRest[0] - restNodes[0][0]);
      const label = p.leg ? `Leg ${++pieceLegN}` : `Limb ${++pieceArmN}`;
      out.push({
        id,
        name: label,
        kind: 'piece',
        root: nodes[0],
        tip: nodes.at(-1),
        nodes,
        restNodes,
        angles,
        angle: angles[0],
        totalAngle,
        restAngle,
        removable: false
      });
    });
    for (let bi = 0; bi < d.bones.length; bi++) {
      const b = d.bones[bi];
      const id = 'bone:' + b.id;
      const rig = body.boneRigs?.[bi];
      const restNodes = rig?.restNodes?.length >= 2
        ? rig.restNodes.map(([x, y]) => [x, y])
        : [[b.root[0], b.root[1]], [b.tip[0], b.tip[1]]];
      const K = restNodes.length - 1;
      const angles = parseJointAngles(joints[id], K);
      const posed2D = cascadeNodes2D(restNodes, angles);
      const nodes = posed2D.map(([nx, ny]) => mapPt(nx, ny, 0));
      let totalAngle = 0;
      for (let j = 0; j < angles.length; j++) totalAngle += angles[j];
      const restAngle = Math.atan2(b.tip[1] - b.root[1], b.tip[0] - b.root[0]);
      out.push({
        id,
        name: b.name,
        kind: 'bone',
        boneId: b.id,
        root: nodes[0],
        tip: nodes.at(-1),
        nodes,
        restNodes,
        angles,
        angle: angles[0],
        totalAngle,
        restAngle,
        removable: true
      });
    }
    return out;
  };
  // Take back the last thing that was done to it. Returns false when only the body is left.
  d.undo = () => {
    const last = d.done.pop(); if (!last) return false;
    if (last.mark) { d.marks.splice(d.marks.indexOf(last.mark), 1); d.remark(); }
    if (last.pull) { d.pulls.splice(d.pulls.indexOf(last.pull), 1); build(body); refit(); settleAll(); }
    if (last.stuck) d.unstick(last.stuck);
    if (last.piece) { hull.remove(last.piece.mesh); last.piece.mesh.geometry.dispose(); last.piece.mesh.material.dispose(); d.pieces.splice(d.pieces.indexOf(last.piece), 1); refit(); reface(); settleAll(); }
    d.pose(); return true;
  };
  d.current = () => P;
  d.dispose = () => { for (const parts of cast.values()) for (const { g } of parts) g.dispose(); group.removeFromParent(); group.traverse((m) => { m.geometry?.dispose(); m.material?.dispose?.(); }); };
  Object.defineProperty(d, 'body', { get: () => body });
  for (const s of strokes) d.add(s);
  return d;
}
