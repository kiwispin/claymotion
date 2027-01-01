import { curvePoint, easeProgress, EASES } from './motion-curve.js';

export const CLAY_PALETTE = [
  { name: 'tomato', label: 'Tomato', hex: '#db3f28', value: 0xdb3f28 },
  { name: 'mustard', label: 'Mustard', hex: '#f0ae27', value: 0xf0ae27 },
  { name: 'leaf', label: 'Leaf', hex: '#4b9a4a', value: 0x4b9a4a },
  { name: 'sky', label: 'Sky', hex: '#3b84cc', value: 0x3b84cc },
  { name: 'plum', label: 'Plum', hex: '#7a4690', value: 0x7a4690 },
  { name: 'pink', label: 'Pink', hex: '#f08fa9', value: 0xf08fa9 },
  { name: 'bone', label: 'Cream', hex: '#e2cda4', value: 0xe2cda4 },
  { name: 'liquorice', label: 'Liquorice', hex: '#2e2b30', value: 0x2e2b30 },
  { name: 'terracotta', label: 'Terracotta', hex: '#c86a42', value: 0xc86a42 },
  { name: 'mint', label: 'Mint', hex: '#5ab89a', value: 0x5ab89a },
  { name: 'peach', label: 'Peach', hex: '#f4a27e', value: 0xf4a27e },
  { name: 'coral', label: 'Coral', hex: '#ee6f68', value: 0xee6f68 },
  { name: 'navy', label: 'Navy', hex: '#2f4b7c', value: 0x2f4b7c },
  { name: 'slate', label: 'Slate', hex: '#707b8a', value: 0x707b8a }
];

export const CLAY_COLORS_BY_NAME = Object.fromEntries(
  CLAY_PALETTE.map((c) => [c.name, c.value])
);

export function resolveClayColor(color, fallback = 0xdb3f28) {
  if (typeof color === 'number' && Number.isFinite(color)) return color & 0xffffff;
  if (typeof color === 'string') {
    const trimmed = color.trim().toLowerCase();
    if (trimmed in CLAY_COLORS_BY_NAME) return CLAY_COLORS_BY_NAME[trimmed];
    const hex = trimmed.startsWith('#') ? trimmed.slice(1) : trimmed;
    if (/^[0-9a-f]{6}$/.test(hex)) return parseInt(hex, 16);
    if (/^[0-9a-f]{3}$/.test(hex)) {
      return parseInt(hex.split('').map((ch) => ch + ch).join(''), 16);
    }
  }
  return fallback;
}

export function hexFromColor(color, fallback = '#db3f28') {
  if (typeof color === 'string' && /^#[0-9a-f]{6}$/i.test(color.trim())) {
    return color.trim().toLowerCase();
  }
  const num = resolveClayColor(color, -1);
  if (num < 0) return fallback;
  return '#' + num.toString(16).padStart(6, '0');
}

export const MOUTHS = ['smile', 'laugh', 'flat', 'frown', 'oh'];
export const SET_IDS = ['paper', 'pond', 'island', 'words'];
export const LIGHT_PRESETS = ['studio', 'morning', 'sunny', 'night', 'dramatic'];
export const FRAME_SOUNDS = ['', 'plop', 'thup', 'squeak', 'boing', 'pop'];
export const CAPTION_STYLES = ['speech', 'shout', 'caption'];
export const DEFAULT_CAMERA = Object.freeze({ zoom: 1, panX: 0, panY: 0 });
export const ASPECT_PRESETS = [
  { id: '16:9', label: '16:9', width: 960, height: 540 },
  { id: '4:3', label: '4:3', width: 800, height: 600 },
  { id: '1:1', label: '1:1', width: 720, height: 720 }
];

export const QUICK_ACTS = [
  { id: 'hop', label: 'Hop' },
  { id: 'wave', label: 'Wave' },
  { id: 'walk', label: 'Walk' },
  { id: 'dance', label: 'Dance' },
  { id: 'giggle', label: 'Giggle' },
  { id: 'sneeze', label: 'Sneeze' },
  { id: 'bow', label: 'Bow' },
  { id: 'spin', label: 'Spin' },
  { id: 'cheer', label: 'Cheer' },
  { id: 'shiver', label: 'Shiver' },
  { id: 'yawn', label: 'Yawn' },
  { id: 'look', label: 'Look' }
];

export const DEFAULT_POSE = Object.freeze({
  visible: true,
  x: 0,
  y: 0,
  z: 0,
  scale: 1,
  squash: 1,
  bend: 0,
  lean: 0,
  turn: 0,
  twist: 0,
  sway: 0,
  step: 0,
  lift: 0,
  look: [0, 0],
  shut: 0,
  mouth: 'smile',
  eyes: 1,
  swell: 1,
  flipX: false,
  parentId: null,
  joints: Object.freeze({})
});

export const STARTER_CAT_SKETCH = [
  [8, 64], [12, 40], [10, 20], [11, 7], [20, 14], [28, 20], [36, 20], [45, 12],
  [53, 5], [54, 20], [54, 34], [59, 47], [68, 51], [76, 48], [83, 38], [87, 28],
  [94, 28], [95, 37], [90, 52], [80, 62], [65, 67], [62, 80], [61, 96], [48, 96],
  [47, 75], [28, 75], [26, 97], [13, 96], [13, 74], [8, 65]
];

let uidCounter = 1;
export function makeId(prefix = 'id') {
  return `${prefix}-${Date.now().toString(36)}-${(uidCounter++).toString(36)}`;
}

function isFiniteAngle(val) {
  if (val === null || val === undefined || val === '' || typeof val === 'boolean') return false;
  return Number.isFinite(Number(val));
}

function clampAngle3(val) {
  const n = Math.max(-2.6, Math.min(2.6, Number(val)));
  return round3(n);
}

export function sanitizeJoints(raw) {
  const out = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [k, v] of Object.entries(raw)) {
    const key = String(k || '').trim();
    if (!key || key === '__proto__' || key === 'constructor' || key === 'prototype') continue;
    if (Array.isArray(v)) {
      if (v.length === 0) continue;
      const limit = Math.min(v.length, 6);
      const arr = [];
      let hasFinite = false;
      for (let i = 0; i < limit; i++) {
        if (isFiniteAngle(v[i])) {
          hasFinite = true;
          arr.push(clampAngle3(v[i]));
        } else {
          arr.push(0);
        }
      }
      if (!hasFinite) continue;
      out[key] = arr;
      continue;
    }
    if (!isFiniteAngle(v)) continue;
    out[key] = clampAngle3(v);
  }
  return out;
}

export function cloneBone(bone) {
  if (!bone || typeof bone !== 'object') return null;
  let points = null;
  if (Array.isArray(bone.points)) {
    const clean = [];
    for (let i = 0; i < bone.points.length && clean.length < 12; i++) {
      const pt = bone.points[i];
      if (!Array.isArray(pt) || pt.length < 2) continue;
      const px = Number(pt[0]);
      const py = Number(pt[1]);
      if (!Number.isFinite(px) || !Number.isFinite(py)) continue;
      clean.push([round3(px), round3(py)]);
    }
    if (clean.length >= 2) {
      points = clean;
    }
  }
  const id = typeof bone.id === 'string' && bone.id.trim()
    ? bone.id.trim().slice(0, 48)
    : makeId('bone');
  const name = String(bone.name || 'Bone').trim().slice(0, 32) || 'Bone';
  const radius = clampNum(bone.radius, 0.08, 1.2, 0.28);
  if (points) {
    return {
      id,
      name,
      root: [points[0][0], points[0][1]],
      tip: [points[points.length - 1][0], points[points.length - 1][1]],
      radius,
      points
    };
  }
  if (!Array.isArray(bone.root) || bone.root.length < 2) return null;
  if (!Array.isArray(bone.tip) || bone.tip.length < 2) return null;
  const rx = Number(bone.root[0]);
  const ry = Number(bone.root[1]);
  const tx = Number(bone.tip[0]);
  const ty = Number(bone.tip[1]);
  if (!Number.isFinite(rx) || !Number.isFinite(ry) || !Number.isFinite(tx) || !Number.isFinite(ty)) {
    return null;
  }
  return {
    id,
    name,
    root: [round3(rx), round3(ry)],
    tip: [round3(tx), round3(ty)],
    radius
  };
}

export function createDefaultPose(overrides = {}) {
  const look = Array.isArray(overrides.look) && overrides.look.length >= 2
    ? [clampNum(overrides.look[0], -1, 1, 0), clampNum(overrides.look[1], -1, 1, 0)]
    : [0, 0];
  return {
    visible: overrides.visible !== undefined ? Boolean(overrides.visible) : DEFAULT_POSE.visible,
    x: clampNum(overrides.x, -12, 12, DEFAULT_POSE.x),
    y: clampNum(overrides.y, -4, 8, DEFAULT_POSE.y),
    z: clampNum(overrides.z, -4, 4, DEFAULT_POSE.z),
    scale: clampNum(overrides.scale, 0.2, 3, DEFAULT_POSE.scale),
    squash: clampNum(overrides.squash, 0.5, 1.6, DEFAULT_POSE.squash),
    bend: clampNum(overrides.bend, -0.75, 0.75, DEFAULT_POSE.bend),
    lean: clampNum(overrides.lean, -1.2, 1.2, DEFAULT_POSE.lean),
    turn: clampNum(overrides.turn, -Math.PI * 2, Math.PI * 2, DEFAULT_POSE.turn),
    twist: clampNum(overrides.twist, -1.2, 1.2, DEFAULT_POSE.twist),
    sway: clampNum(overrides.sway, -1.4, 1.4, DEFAULT_POSE.sway),
    step: clampNum(overrides.step, -1.2, 1.2, DEFAULT_POSE.step),
    lift: clampNum(overrides.lift, -1.2, 1.2, DEFAULT_POSE.lift),
    look,
    shut: clampNum(overrides.shut, 0, 1, DEFAULT_POSE.shut),
    mouth: MOUTHS.includes(overrides.mouth) ? overrides.mouth : DEFAULT_POSE.mouth,
    eyes: clampNum(overrides.eyes, 0, 1.5, DEFAULT_POSE.eyes),
    swell: clampNum(overrides.swell, 0.05, 1.5, DEFAULT_POSE.swell),
    flipX: Boolean(overrides.flipX),
    parentId: typeof overrides.parentId === 'string' && overrides.parentId.trim()
      ? overrides.parentId.trim()
      : null,
    joints: sanitizeJoints(overrides.joints)
  };
}

export function clonePose(pose) {
  return createDefaultPose(pose || {});
}

export function clampNum(val, min, max, fallback = 0) {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function round3(n) {
  const r = Math.round(n * 1000) / 1000;
  return r === 0 ? 0 : r;
}

export function createActor({ id = makeId('actor'), name = 'Clay Puppet', seed = 17, scale = 1, eyes = true, ops = [], bones = [] } = {}) {
  const safeBones = [];
  if (Array.isArray(bones)) {
    const seen = new Set();
    for (const raw of bones) {
      const b = cloneBone(raw);
      if (!b || seen.has(b.id)) continue;
      seen.add(b.id);
      safeBones.push(b);
    }
  }
  return {
    id,
    name: String(name || 'Clay Puppet').slice(0, 48),
    seed: Number.isFinite(Number(seed)) ? Math.round(Number(seed)) : 17,
    scale: clampNum(scale, 0.2, 3, 1),
    eyes: eyes !== false,
    ops: Array.isArray(ops) ? ops.map(cloneOp).filter(Boolean) : [],
    bones: safeBones
  };
}

export function cloneOp(op) {
  if (!op || typeof op !== 'object') return null;
  if (Array.isArray(op.stroke) && op.stroke.length >= 2) {
    return {
      stroke: op.stroke.map(([x, y]) => [round3(Number(x) || 0), round3(Number(y) || 0)]),
      color: typeof op.color === 'string' ? op.color : resolveClayColor(op.color, 0xdb3f28),
      width: clampNum(op.width, 0.2, 4, 1)
    };
  }
  if (Array.isArray(op.limb) && op.limb.length >= 2) {
    return {
      limb: op.limb.map(([x, y]) => [round3(Number(x) || 0), round3(Number(y) || 0)])
    };
  }
  if (op.sticker && typeof op.sticker === 'string') {
    const out = {
      sticker: op.sticker,
      at: [round3(Number(op.at?.[0]) || 0), round3(Number(op.at?.[1]) || 0)],
      size: clampNum(op.size, 0.05, 3, 0.4),
      turn: clampNum(op.turn, -Math.PI * 2, Math.PI * 2, 0)
    };
    if (op.color !== undefined) {
      out.color = typeof op.color === 'string' ? op.color : resolveClayColor(op.color, 0x2e2b30);
    }
    return out;
  }
  if (op.mark && typeof op.mark === 'object' && Array.isArray(op.mark.path)) {
    return {
      mark: {
        r: clampNum(op.mark.r, 0.02, 0.8, 0.14),
        depth: clampNum(op.mark.depth, 0.001, 0.2, 0.025),
        path: op.mark.path.map((pt) => ({
          p: [round3(Number(pt.p?.[0]) || 0), round3(Number(pt.p?.[1]) || 0), round3(Number(pt.p?.[2]) || 0)],
          n: [round3(Number(pt.n?.[0]) || 0), round3(Number(pt.n?.[1]) || 0), round3(Number(pt.n?.[2]) || 1)]
        }))
      }
    };
  }
  return null;
}

export function cloneBehindStroke(s) {
  if (!s || !Array.isArray(s.points) || s.points.length < 1) return null;
  return {
    tool: s.tool === 'eraser' ? 'eraser' : 'brush',
    color: typeof s.color === 'string' ? s.color : '#2e2b30',
    size: clampNum(s.size, 1, 120, 12),
    opacity: clampNum(s.opacity, 0.05, 1, 1),
    points: s.points.map(([x, y]) => [Math.round(Number(x) || 0), Math.round(Number(y) || 0)])
  };
}

export function createDefaultCamera(overrides = {}) {
  return {
    zoom: clampNum(overrides?.zoom, 0.5, 2.6, DEFAULT_CAMERA.zoom),
    panX: clampNum(overrides?.panX, -2.5, 2.5, DEFAULT_CAMERA.panX),
    panY: clampNum(overrides?.panY, -1.5, 2.0, DEFAULT_CAMERA.panY)
  };
}

export function cloneCaption(c) {
  if (!c || typeof c !== 'object') return null;
  const style = CAPTION_STYLES.includes(c.style) ? c.style : 'speech';
  const defaultTail = style === 'caption' ? 'none' : 'left';
  const tailDir = c.tailDir === 'left' || c.tailDir === 'right' || c.tailDir === 'none'
    ? c.tailDir
    : defaultTail;
  return {
    id: typeof c.id === 'string' && c.id.trim() ? c.id.trim() : makeId('cap'),
    text: String(c.text ?? '').trim().slice(0, 120),
    x: clampNum(c.x, 0.05, 0.95, 0.5),
    y: clampNum(c.y, 0.05, 0.95, 0.22),
    style,
    tailDir,
    color: hexFromColor(c.color, '#ffffff'),
    textColor: hexFromColor(c.textColor, '#1d2125'),
    fontSize: Math.round(clampNum(c.fontSize, 12, 48, 20))
  };
}

export function createFrame({
  id = makeId('frame'),
  hold = 1,
  ease = 'even',
  curve = 'straight',
  poses = {},
  behindStrokes = [],
  camera = DEFAULT_CAMERA,
  setId = null,
  lightPreset = null,
  sound = '',
  captions = []
} = {}) {
  const safePoses = {};
  if (poses && typeof poses === 'object') {
    for (const [actorId, p] of Object.entries(poses)) {
      safePoses[actorId] = createDefaultPose(p);
    }
  }
  return {
    id,
    hold: Math.round(clampNum(hold, 1, 12, 1)),
    ease: EASES.includes(ease) ? ease : 'even',
    curve: curve === 'curved' ? 'curved' : 'straight',
    poses: safePoses,
    behindStrokes: Array.isArray(behindStrokes) ? behindStrokes.map(cloneBehindStroke).filter(Boolean) : [],
    camera: createDefaultCamera(camera),
    setId: SET_IDS.includes(setId) ? setId : null,
    lightPreset: LIGHT_PRESETS.includes(lightPreset) ? lightPreset : null,
    sound: FRAME_SOUNDS.includes(sound) ? sound : '',
    captions: Array.isArray(captions) ? captions.map(cloneCaption).filter(Boolean) : []
  };
}

export function createDefaultStage(overrides = {}) {
  return {
    width: Math.round(clampNum(overrides.width, 320, 1920, 960)),
    height: Math.round(clampNum(overrides.height, 240, 1920, 540)),
    fps: Math.round(clampNum(overrides.fps, 1, 24, 12)),
    loop: overrides.loop !== false,
    tween: Boolean(overrides.tween),
    boil: overrides.boil !== false,
    setId: SET_IDS.includes(overrides.setId) ? overrides.setId : 'paper',
    wordsText: String(overrides.wordsText ?? 'HELLO').slice(0, 32),
    lightPreset: LIGHT_PRESETS.includes(overrides.lightPreset) ? overrides.lightPreset : 'studio',
    backdropColor: hexFromColor(overrides.backdropColor, '#f3ecdf'),
    backgroundImage: typeof overrides.backgroundImage === 'string' && overrides.backgroundImage.startsWith('data:image/')
      ? overrides.backgroundImage
      : null,
    onion: {
      enabled: Boolean(overrides.onion?.enabled),
      before: Math.round(clampNum(overrides.onion?.before, 0, 3, 1)),
      after: Math.round(clampNum(overrides.onion?.after, 0, 2, 0)),
      opacity: clampNum(overrides.onion?.opacity, 0.1, 0.85, 0.35)
    }
  };
}

export function sketchToActorOps(sketchLines, { color = 'tomato', colors = null, widths = null, x = 0, height = 1.35 } = {}) {
  const lines = Array.isArray(sketchLines) && sketchLines.length
    ? sketchLines
    : [STARTER_CAT_SKETCH];
  const worldLines = lines.map((pts) =>
    pts.map(([px, py]) => [
      round3(x + ((px - 50) / 100) * height),
      round3(((97 - py) / 100) * height)
    ])
  );
  const body = worldLines[0];
  let x0 = Infinity;
  let x1 = -Infinity;
  let y0 = Infinity;
  for (const [bx, by] of body) {
    if (bx < x0) x0 = bx;
    if (bx > x1) x1 = bx;
    if (by < y0) y0 = by;
  }
  const originX = (x0 + x1) / 2;
  const originY = y0;

  return worldLines.map((pts, index) => ({
    stroke: index === 0
      ? pts
      : pts.map(([px, py]) => [round3(px - originX), round3(py - originY)]),
    color: index === 0
      ? (color ?? colors?.[0] ?? 'tomato')
      : (colors?.[index] ?? color ?? 'tomato'),
    width: widths?.[index] ?? (index === 0 ? 1 : 0.85)
  }));
}

export const STARTER_CAT_BONES = Object.freeze([
  Object.freeze({ id: 'tail', name: 'Tail', root: [0.25, 0.54], tip: [0.54, 0.9], radius: 0.28 }),
  Object.freeze({ id: 'leg-l', name: 'Left leg', root: [-0.435, 0.31], tip: [-0.448, 0.04], radius: 0.2 }),
  Object.freeze({ id: 'leg-r', name: 'Right leg', root: [0.048, 0.31], tip: [0.042, 0.04], radius: 0.2 })
]);

export function createStarterProject() {
  const cat = createActor({
    id: 'actor-cat',
    name: 'Clay Cat',
    seed: 46,
    scale: 1,
    eyes: true,
    ops: sketchToActorOps([STARTER_CAT_SKETCH], { color: 'tomato', x: 0, height: 1.4 }),
    bones: STARTER_CAT_BONES.map((b) => ({ ...b, root: [...b.root], tip: [...b.tip] }))
  });
  const frame1 = createFrame({
    id: 'frame-1',
    hold: 1,
    poses: {
      [cat.id]: createDefaultPose({ x: 0, y: 0, z: 0 })
    }
  });
  return {
    version: 1,
    name: 'Untitled Clay Film',
    stage: createDefaultStage(),
    cast: [cat],
    frames: [frame1]
  };
}

export function createEmptyProject() {
  return {
    version: 1,
    name: 'Untitled Clay Film',
    stage: createDefaultStage(),
    cast: [],
    frames: [createFrame({ id: makeId('frame'), hold: 1, poses: {} })]
  };
}

export function recipeSignature(actor) {
  if (!actor) return '';
  return JSON.stringify({
    seed: actor.seed,
    eyes: actor.eyes !== false,
    ops: actor.ops || [],
    bones: Array.isArray(actor.bones)
      ? actor.bones.map((b) => (
        b && typeof b === 'object'
          ? (Array.isArray(b.points) && b.points.length >= 2
            ? { id: b.id, name: b.name, root: b.root, tip: b.tip, radius: b.radius, points: b.points }
            : { id: b.id, name: b.name, root: b.root, tip: b.tip, radius: b.radius })
          : b
      ))
      : []
  });
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function getActorPoseSafe(frame, actorId) {
  return frame?.poses?.[actorId] ? frame.poses[actorId] : DEFAULT_POSE;
}

export function interpolatePose(frames, frameIndex, nextIndex, rawT, actorId) {
  const count = frames.length;
  if (!count) return createDefaultPose();
  const i1 = Math.max(0, Math.min(count - 1, frameIndex));
  const i2 = Math.max(0, Math.min(count - 1, nextIndex));
  const f1 = frames[i1];
  const f2 = frames[i2];
  const p1 = getActorPoseSafe(f1, actorId);
  if (i1 === i2 || rawT <= 0) return clonePose(p1);
  const p2 = getActorPoseSafe(f2, actorId);
  if (rawT >= 1) return clonePose(p2);

  const t = easeProgress(f1.ease || 'even', rawT);
  let x;
  let y;
  if (f1.curve === 'curved') {
    const p0 = getActorPoseSafe(frames[Math.max(0, i1 - 1)], actorId);
    const p3 = getActorPoseSafe(frames[Math.min(count - 1, i2 + 1)], actorId);
    const pt = curvePoint(p0, p1, p2, p3, t);
    x = pt.x;
    y = pt.y;
  } else {
    x = lerp(p1.x, p2.x, t);
    y = lerp(p1.y, p2.y, t);
  }

  const joints = {};
  const j1 = p1.joints && typeof p1.joints === 'object' ? p1.joints : null;
  const j2 = p2.joints && typeof p2.joints === 'object' ? p2.joints : null;
  if (j1 || j2) {
    const keys = new Set([
      ...(j1 ? Object.keys(j1) : []),
      ...(j2 ? Object.keys(j2) : [])
    ]);
    for (const k of keys) {
      const rawA = j1?.[k];
      const rawB = j2?.[k];
      if (Array.isArray(rawA) || Array.isArray(rawB)) {
        const lenA = Array.isArray(rawA) ? rawA.length : (isFiniteAngle(rawA) ? 1 : 0);
        const lenB = Array.isArray(rawB) ? rawB.length : (isFiniteAngle(rawB) ? 1 : 0);
        const len = Math.min(6, Math.max(lenA, lenB));
        if (len === 0) continue;
        const arr = new Array(len);
        for (let i = 0; i < len; i++) {
          const va = Array.isArray(rawA)
            ? (isFiniteAngle(rawA[i]) ? Number(rawA[i]) : 0)
            : (i === 0 && isFiniteAngle(rawA) ? Number(rawA) : 0);
          const vb = Array.isArray(rawB)
            ? (isFiniteAngle(rawB[i]) ? Number(rawB[i]) : 0)
            : (i === 0 && isFiniteAngle(rawB) ? Number(rawB) : 0);
          arr[i] = lerp(va, vb, t);
        }
        joints[k] = arr;
      } else {
        const a = isFiniteAngle(rawA) ? Number(rawA) : 0;
        const b = isFiniteAngle(rawB) ? Number(rawB) : 0;
        joints[k] = lerp(a, b, t);
      }
    }
  }

  return createDefaultPose({
    visible: p1.visible && p2.visible ? true : (t < 0.5 ? p1.visible : p2.visible),
    x,
    y,
    z: lerp(p1.z ?? 0, p2.z ?? 0, t),
    scale: lerp(p1.scale ?? 1, p2.scale ?? 1, t),
    squash: lerp(p1.squash ?? 1, p2.squash ?? 1, t),
    bend: lerp(p1.bend ?? 0, p2.bend ?? 0, t),
    lean: lerp(p1.lean ?? 0, p2.lean ?? 0, t),
    turn: lerp(p1.turn ?? 0, p2.turn ?? 0, t),
    twist: lerp(p1.twist ?? 0, p2.twist ?? 0, t),
    sway: lerp(p1.sway ?? 0, p2.sway ?? 0, t),
    step: lerp(p1.step ?? 0, p2.step ?? 0, t),
    lift: lerp(p1.lift ?? 0, p2.lift ?? 0, t),
    look: [
      lerp(p1.look?.[0] ?? 0, p2.look?.[0] ?? 0, t),
      lerp(p1.look?.[1] ?? 0, p2.look?.[1] ?? 0, t)
    ],
    shut: lerp(p1.shut ?? 0, p2.shut ?? 0, t),
    mouth: t < 0.5 ? (p1.mouth || 'smile') : (p2.mouth || 'smile'),
    eyes: lerp(p1.eyes ?? 1, p2.eyes ?? 1, t),
    swell: lerp(p1.swell ?? 1, p2.swell ?? 1, t),
    flipX: t < 0.5 ? Boolean(p1.flipX) : Boolean(p2.flipX),
    parentId: t < 0.5 ? (p1.parentId ?? null) : (p2.parentId ?? null),
    joints
  });
}

export function interpolateCamera(frames, frameIndex, nextIndex, rawT) {
  const count = frames?.length || 0;
  if (!count) return createDefaultCamera();
  const i1 = Math.max(0, Math.min(count - 1, frameIndex));
  const i2 = Math.max(0, Math.min(count - 1, nextIndex));
  const f1 = frames[i1];
  const f2 = frames[i2];
  const c1 = createDefaultCamera(f1?.camera);
  if (i1 === i2 || rawT <= 0) return c1;
  const c2 = createDefaultCamera(f2?.camera);
  if (rawT >= 1) return c2;

  const t = easeProgress(f1?.ease || 'even', rawT);
  let panX;
  let panY;
  if (f1?.curve === 'curved') {
    const c0 = createDefaultCamera(frames[Math.max(0, i1 - 1)]?.camera);
    const c3 = createDefaultCamera(frames[Math.min(count - 1, i2 + 1)]?.camera);
    const pt = curvePoint(
      { x: c0.panX, y: c0.panY },
      { x: c1.panX, y: c1.panY },
      { x: c2.panX, y: c2.panY },
      { x: c3.panX, y: c3.panY },
      t
    );
    panX = pt.x;
    panY = pt.y;
  } else {
    panX = lerp(c1.panX, c2.panX, t);
    panY = lerp(c1.panY, c2.panY, t);
  }

  return createDefaultCamera({
    zoom: lerp(c1.zoom, c2.zoom, t),
    panX,
    panY
  });
}

export function resolveFrameSet(project, frameIndex) {
  const frame = project?.frames?.[frameIndex];
  return {
    setId: frame?.setId || project?.stage?.setId || 'paper',
    lightPreset: frame?.lightPreset || project?.stage?.lightPreset || 'studio'
  };
}

export function resolveActorWorldOffset(framePoses, actorId) {
  let x = 0;
  let y = 0;
  let z = 0;
  const visited = new Set();
  let currentId = actorId;
  while (currentId && !visited.has(currentId)) {
    visited.add(currentId);
    const pose = framePoses?.[currentId];
    if (!pose) break;
    x += Number(pose.x) || 0;
    y += Number(pose.y) || 0;
    z += Number(pose.z) || 0;
    currentId = pose.parentId || null;
  }
  return { x, y, z };
}

export function recolorActorOps(actor, newColor, { allPieces = false } = {}) {
  const ops = Array.isArray(actor?.ops) ? actor.ops.map(cloneOp).filter(Boolean) : [];
  if (!ops.length) return ops;
  const hex = hexFromColor(newColor);
  if (allPieces) {
    for (const op of ops) {
      if (Array.isArray(op.stroke)) {
        op.color = hex;
      }
    }
  } else if (ops[0]) {
    ops[0].color = hex;
  }
  return ops;
}

export function reverseFrames(frames) {
  if (!Array.isArray(frames)) return [];
  return frames.slice().reverse().map((frame) => createFrame({
    id: frame.id,
    hold: frame.hold,
    ease: frame.ease,
    curve: frame.curve,
    poses: cloneFramePoses(frame.poses),
    behindStrokes: Array.isArray(frame.behindStrokes)
      ? frame.behindStrokes.map(cloneBehindStroke).filter(Boolean)
      : [],
    camera: createDefaultCamera(frame.camera),
    setId: frame.setId ?? null,
    lightPreset: frame.lightPreset ?? null,
    sound: frame.sound ?? '',
    captions: Array.isArray(frame.captions)
      ? frame.captions.map(cloneCaption).filter(Boolean)
      : []
  }));
}

export function cloneFramePoses(poses = {}) {
  const out = {};
  for (const [id, pose] of Object.entries(poses)) {
    out[id] = clonePose(pose);
  }
  return out;
}

export function stampActIntoFrames(project, { actorId, startFrameIndex, actName, actsTable, mirror = false, strideDx = 0 } = {}) {
  const rows = actsTable?.[actName];
  if (!Array.isArray(rows) || !rows.length) {
    return { added: 0, updated: 0, endFrameIndex: startFrameIndex };
  }
  const actorExists = project.cast.some((a) => a.id === actorId);
  if (!actorExists) {
    return { added: 0, updated: 0, endFrameIndex: startFrameIndex };
  }
  const start = Math.max(0, Math.min(project.frames.length - 1, startFrameIndex));
  const baseFrame = project.frames[start];
  const basePose = clonePose(baseFrame.poses[actorId]);
  const sign = mirror ? -1 : 1;

  let added = 0;
  let updated = 0;

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i] || {};
    const targetIndex = start + i;
    let frame = project.frames[targetIndex];
    if (!frame) {
      const prev = project.frames[targetIndex - 1] || baseFrame;
      frame = createFrame({
        id: makeId('frame'),
        hold: 1,
        ease: 'even',
        curve: 'straight',
        poses: cloneFramePoses(prev.poses),
        behindStrokes: prev.behindStrokes.map(cloneBehindStroke).filter(Boolean),
        camera: createDefaultCamera(prev.camera),
        setId: prev.setId ?? null,
        lightPreset: prev.lightPreset ?? null,
        sound: '',
        captions: Array.isArray(prev.captions)
          ? prev.captions.map(cloneCaption).filter(Boolean)
          : []
      });
      project.frames.push(frame);
      added += 1;
    } else {
      updated += 1;
    }

    const dxRow = (Number(row.x) || 0) * sign + strideDx * i * sign;
    const dyRow = Number(row.y) || 0;
    const leanRow = ((Number(row.lean) || 0) + (Number(row.roll) || 0)) * sign;

    frame.poses[actorId] = createDefaultPose({
      ...basePose,
      x: basePose.x + dxRow,
      y: basePose.y + dyRow,
      squash: row.squash !== undefined ? row.squash : basePose.squash,
      bend: (row.bend !== undefined ? row.bend : 0) * sign,
      lean: leanRow,
      turn: (row.turn !== undefined ? row.turn : 0) * sign,
      twist: (row.twist !== undefined ? row.twist : 0) * sign,
      sway: (row.sway !== undefined ? row.sway : 0) * sign,
      step: row.step !== undefined ? row.step : basePose.step,
      lift: row.lift !== undefined ? row.lift : basePose.lift,
      look: row.look
        ? [row.look[0] * sign, row.look[1]]
        : basePose.look,
      shut: row.shut !== undefined ? row.shut : basePose.shut,
      mouth: row.mouth !== undefined ? row.mouth : basePose.mouth,
      eyes: row.eyes !== undefined ? row.eyes : basePose.eyes,
      swell: row.swell !== undefined ? row.swell : basePose.swell
    });
  }

  return { added, updated, endFrameIndex: start + rows.length - 1 };
}
