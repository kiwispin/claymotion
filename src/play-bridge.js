import {
  createActor,
  createDefaultPose,
  createFrame,
  hexFromColor,
  makeId,
  resolveClayColor
} from './models.js';
import { MAX_ACTORS, cloneProject, normalizeProject } from './project.js';
import { analyzeSilhouetteBones } from './auto-rig.js';

const MAX_SIMPLIFIED_POINTS = 200;

function round3(n) {
  return Math.round((Number(n) || 0) * 1000) / 1000;
}

/**
 * Ramer-Douglas-Peucker polyline simplification matching claymation's recipe.js,
 * keeping corners and capping cleanly to <= 200 points.
 * Always returns copied [x, y] pairs and preserves <= 2-point inputs.
 */
export function simplifyPoints(points, eps = 0.006) {
  if (!Array.isArray(points)) return [];
  if (points.length <= 2) {
    return points.map((p) => [Number(p?.[0]) || 0, Number(p?.[1]) || 0]);
  }

  const pts = points.map((p) => [Number(p?.[0]) || 0, Number(p?.[1]) || 0]);
  const safeEps = Number.isFinite(eps) && eps > 0 ? eps : 0.006;

  let curEps = safeEps;
  let result = pts;

  for (let pass = 0; pass < 12; pass++) {
    const keep = new Uint8Array(pts.length);
    keep[0] = 1;
    keep[pts.length - 1] = 1;
    const stack = [[0, pts.length - 1]];

    while (stack.length) {
      const [a, b] = stack.pop();
      const ax = pts[a][0];
      const ay = pts[a][1];
      const dx = pts[b][0] - ax;
      const dy = pts[b][1] - ay;
      const len = Math.hypot(dx, dy);
      let far = curEps;
      let at = -1;

      for (let i = a + 1; i < b; i++) {
        const ex = pts[i][0] - ax;
        const ey = pts[i][1] - ay;
        const dist = len < 1e-6
          ? Math.hypot(ex, ey)
          : Math.abs(ex * dy - ey * dx) / len;
        if (dist > far) {
          far = dist;
          at = i;
        }
      }

      if (at > a && at < b) {
        keep[at] = 1;
        stack.push([a, at], [at, b]);
      }
    }

    const filtered = [];
    for (let i = 0; i < pts.length; i++) {
      if (keep[i]) filtered.push([pts[i][0], pts[i][1]]);
    }
    result = filtered;
    if (result.length <= MAX_SIMPLIFIED_POINTS) break;
    curEps *= 1.6;
  }

  if (result.length > MAX_SIMPLIFIED_POINTS) {
    // Hard cap safety net while preserving start and end points.
    const capped = [result[0]];
    const step = (result.length - 1) / (MAX_SIMPLIFIED_POINTS - 1);
    for (let i = 1; i < MAX_SIMPLIFIED_POINTS - 1; i++) {
      capped.push(result[Math.round(i * step)]);
    }
    capped.push(result[result.length - 1]);
    result = capped;
  }

  return result.map(([x, y]) => [round3(x), round3(y)]);
}

function cleanColorValue(color) {
  if (color === undefined || color === null || color === '') return undefined;
  if (typeof color === 'string') {
    const trimmed = color.trim().toLowerCase();
    // Preserve named palette strings cleanly if resolvable, else normalize to hex.
    const resolved = resolveClayColor(trimmed, -1);
    if (resolved >= 0) {
      return /^[a-z]+$/.test(trimmed) ? trimmed : hexFromColor(resolved);
    }
    return undefined;
  }
  if (typeof color === 'number' && Number.isFinite(color)) {
    return hexFromColor(color);
  }
  return undefined;
}

function titleCaseName(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  // Turn sketch names like "a cat" or "an owl" into "Clay Cat" / "Clay Owl"
  const stripped = s.replace(/^(a|an)\s+/i, '');
  return stripped
    .split(/\s+/)
    .map((w) => (w ? w[0].toUpperCase() + w.slice(1) : ''))
    .join(' ')
    .trim();
}

function pickUniqueName(baseName, usedNames) {
  const base = String(baseName || '').trim() || 'Clay Friend';
  if (!usedNames.has(base.toLowerCase())) {
    usedNames.add(base.toLowerCase());
    return base;
  }
  let n = 2;
  while (usedNames.has(`${base} ${n}`.toLowerCase())) n++;
  const chosen = `${base} ${n}`;
  usedNames.add(chosen.toLowerCase());
  return chosen;
}

/**
 * Converts Play Mode creature records [{ name?, seed, ops }] into valid createActor() items.
 */
export function playCreaturesToActors(creatures, existingCast = []) {
  if (!Array.isArray(creatures) || !creatures.length) return [];

  const usedIds = new Set();
  const usedNames = new Set();
  if (Array.isArray(existingCast)) {
    for (const actor of existingCast) {
      if (actor?.id) usedIds.add(actor.id);
      if (actor?.name) usedNames.add(String(actor.name).trim().toLowerCase());
    }
  }

  let friendIdx = 1;
  const actors = [];

  for (const creature of creatures) {
    if (!creature || typeof creature !== 'object') continue;
    const rawOps = Array.isArray(creature.ops) ? creature.ops : [];
    const ops = [];

    for (const op of rawOps) {
      if (!op || typeof op !== 'object') continue;

      if (Array.isArray(op.stroke) && op.stroke.length >= 2) {
        const strokeColor = cleanColorValue(op.color) ?? 'tomato';
        ops.push({
          stroke: simplifyPoints(op.stroke),
          color: strokeColor,
          width: op.width !== undefined ? Number(op.width) : 1
        });
      } else if (Array.isArray(op.limb) && op.limb.length >= 2) {
        ops.push({
          limb: simplifyPoints(op.limb, 0.008)
        });
      } else if (op.sticker && typeof op.sticker === 'string') {
        const stickerOp = {
          sticker: op.sticker,
          at: [round3(op.at?.[0]), round3(op.at?.[1])],
          size: Number.isFinite(Number(op.size)) ? Number(op.size) : 0.4,
          turn: Number.isFinite(Number(op.turn)) ? Number(op.turn) : 0
        };
        const stickerColor = cleanColorValue(op.color);
        if (stickerColor !== undefined) {
          stickerOp.color = stickerColor;
        }
        ops.push(stickerOp);
      } else if (op.mark && typeof op.mark === 'object' && Array.isArray(op.mark.path)) {
        ops.push({
          mark: {
            r: Number.isFinite(Number(op.mark.r)) ? Number(op.mark.r) : 0.14,
            depth: Number.isFinite(Number(op.mark.depth)) ? Number(op.mark.depth) : 0.025,
            path: op.mark.path.map((pt) => ({
              p: [round3(pt?.p?.[0]), round3(pt?.p?.[1]), round3(pt?.p?.[2])],
              n: [
                round3(pt?.n?.[0] ?? 0),
                round3(pt?.n?.[1] ?? 0),
                round3(pt?.n?.[2] ?? 1)
              ]
            }))
          }
        });
      }
    }

    if (!ops.length) continue;

    const seed = Number.isFinite(Number(creature.seed)) ? Math.round(Number(creature.seed)) : 17;
    let baseName = '';
    if (creature.name && String(creature.name).trim()) {
      const cleaned = titleCaseName(creature.name);
      baseName = /^clay\b/i.test(cleaned) ? cleaned : `Clay ${cleaned}`;
    } else if (seed === 46 && creature.guest) {
      baseName = 'Clay Cat';
    } else if (seed === 46 && !usedNames.has('clay cat')) {
      baseName = 'Clay Cat';
    } else {
      while (usedNames.has(`clay friend ${friendIdx}`)) friendIdx++;
      baseName = `Clay Friend ${friendIdx++}`;
    }

    const name = pickUniqueName(baseName, usedNames);

    let id = makeId('play-actor');
    while (usedIds.has(id)) id = makeId('play-actor');
    usedIds.add(id);

    const eyes = creature.eyes !== false;
    const bones = eyes ? analyzeSilhouetteBones(ops) : [];

    actors.push(createActor({
      id,
      name,
      seed,
      scale: Number.isFinite(Number(creature.scale)) ? Number(creature.scale) : 1,
      eyes,
      ops,
      bones
    }));
  }

  return actors;
}

/**
 * Merges Play-created actors into a Studio project either by replacing with a fresh 1-frame
 * project or appending to the existing cast (respecting MAX_ACTORS).
 */
export function mergePlayActorsIntoProject(project, actors, { mode = 'replace', currentFrameIndex = 0 } = {}) {
  const safeActors = Array.isArray(actors) ? actors.slice(0, MAX_ACTORS) : [];

  if (mode === 'replace') {
    const poses = {};
    for (const actor of safeActors) {
      poses[actor.id] = createDefaultPose({ x: 0, y: 0, z: 0, visible: true });
    }
    return normalizeProject({
      version: 1,
      name: project?.name || 'Untitled Clay Film',
      stage: project?.stage || {},
      cast: safeActors,
      frames: [createFrame({ id: makeId('frame'), hold: 1, poses })]
    });
  }

  const next = cloneProject(project);
  const available = Math.max(0, MAX_ACTORS - next.cast.length);
  const existingIds = new Set(next.cast.map((a) => a.id));
  const added = [];

  for (const actor of safeActors) {
    if (added.length >= available) break;
    const id = existingIds.has(actor.id) ? makeId('play-actor') : actor.id;
    existingIds.add(id);
    const cloned = { ...actor, id };
    next.cast.push(cloned);
    added.push(cloned);
  }

  const safeStart = Math.max(0, Math.round(Number(currentFrameIndex) || 0));
  for (let i = 0; i < next.frames.length; i++) {
    const frame = next.frames[i];
    if (!frame.poses || typeof frame.poses !== 'object') frame.poses = {};
    for (const actor of added) {
      frame.poses[actor.id] = createDefaultPose({
        x: 0,
        y: 0,
        z: 0,
        visible: safeStart > 0 ? i >= safeStart : true
      });
    }
  }

  return normalizeProject(next);
}
