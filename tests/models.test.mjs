import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  CLAY_PALETTE,
  QUICK_ACTS,
  FRAME_SOUNDS,
  CAPTION_STYLES,
  DEFAULT_POSE,
  DEFAULT_CAMERA,
  STARTER_CAT_SKETCH,
  STARTER_CAT_BONES,
  resolveClayColor,
  hexFromColor,
  sketchToActorOps,
  createStarterProject,
  createEmptyProject,
  createActor,
  createFrame,
  createDefaultPose,
  createDefaultCamera,
  clonePose,
  cloneBone,
  cloneCaption,
  cloneBehindStroke,
  recipeSignature,
  interpolatePose,
  interpolateCamera,
  resolveFrameSet,
  resolveActorWorldOffset,
  recolorActorOps,
  reverseFrames,
  stampActIntoFrames
} from '../src/models.js';
import { CLAY_PROPS } from '../src/props.js';
import { ACTS } from '../src/clay/clayalive.js';

describe('project factories and clay colors', () => {
  it('createStarterProject returns a valid starter project with Clay Cat', () => {
    const project = createStarterProject();
    assert.equal(project.version, 1);
    assert.equal(typeof project.name, 'string');
    assert.ok(project.stage);
    assert.equal(project.stage.setId, 'paper');
    assert.equal(project.cast.length, 1);
    assert.equal(project.cast[0].id, 'actor-cat');
    assert.equal(project.cast[0].name, 'Clay Cat');
    assert.equal(project.cast[0].eyes, true);
    assert.ok(project.cast[0].ops.length >= 1);
    assert.ok(Array.isArray(project.cast[0].ops[0].stroke));
    assert.equal(project.frames.length, 1);
    assert.ok(project.frames[0].poses['actor-cat']);
    assert.equal(project.frames[0].poses['actor-cat'].visible, true);
  });

  it('createEmptyProject returns an empty cast with one blank frame', () => {
    const project = createEmptyProject();
    assert.equal(project.version, 1);
    assert.deepEqual(project.cast, []);
    assert.equal(project.frames.length, 1);
    assert.deepEqual(project.frames[0].poses, {});
    assert.deepEqual(project.frames[0].behindStrokes, []);
  });

  it('resolveClayColor handles named colors, hex strings, 3-char hex, numbers, and fallbacks', () => {
    assert.equal(resolveClayColor('tomato'), 0xdb3f28);
    assert.equal(resolveClayColor('  SKY  '), 0x3b84cc);
    assert.equal(resolveClayColor('#ff00aa'), 0xff00aa);
    assert.equal(resolveClayColor('00ff88'), 0x00ff88);
    assert.equal(resolveClayColor('#f0a'), 0xff00aa);
    assert.equal(resolveClayColor(0x123456), 0x123456);
    assert.equal(resolveClayColor(0xff123456), 0x123456);
    assert.equal(resolveClayColor('not-a-color', 0xabcdef), 0xabcdef);
    assert.equal(resolveClayColor(null, 0x112233), 0x112233);
    assert.equal(resolveClayColor(NaN, 0x445566), 0x445566);

    for (const swatch of CLAY_PALETTE) {
      assert.equal(resolveClayColor(swatch.name), swatch.value);
      assert.equal(resolveClayColor(swatch.hex), swatch.value);
    }
  });

  it('hexFromColor normalizes valid colors and falls back for invalid inputs', () => {
    assert.equal(hexFromColor('#DB3F28'), '#db3f28');
    assert.equal(hexFromColor('mustard'), '#f0ae27');
    assert.equal(hexFromColor(0x00aaff), '#00aaff');
    assert.equal(hexFromColor('#0af'), '#00aaff');
    assert.equal(hexFromColor(0x00000f), '#00000f');
    assert.equal(hexFromColor('invalid', '#123456'), '#123456');
  });
});

describe('sketchToActorOps', () => {
  it('places body stroke in world space and subsequent strokes relative to body origin', () => {
    const body = [
      [30, 57],
      [70, 57],
      [70, 97],
      [30, 97]
    ];
    const ear = [
      [50, 57],
      [60, 47]
    ];
    const ops = sketchToActorOps([body, ear], { color: 'sky', x: 1.5, height: 1 });

    assert.equal(ops.length, 2);
    assert.equal(ops[0].color, 'sky');
    assert.equal(ops[0].width, 1);
    assert.equal(ops[1].color, 'sky');
    assert.equal(ops[1].width, 0.85);

    // Body world coordinates: x = 1.5 + (px - 50)/100, y = (97 - py)/100
    assert.deepEqual(ops[0].stroke, [
      [1.3, 0.4],
      [1.7, 0.4],
      [1.7, 0],
      [1.3, 0]
    ]);

    // Body origin is midpoint X = (1.3 + 1.7)/2 = 1.5, min Y = 0
    // Ear world coordinates: [1.5, 0.4], [1.6, 0.5] -> relative to (1.5, 0)
    assert.deepEqual(ops[1].stroke, [
      [0, 0.4],
      [0.1, 0.5]
    ]);
  });

  it('subtracts non-zero body bottom Y from subsequent strokes', () => {
    const body = [
      [20, 47],
      [40, 47],
      [40, 87],
      [20, 87]
    ];
    const arm = [
      [30, 67],
      [40, 77]
    ];
    const ops = sketchToActorOps([body, arm], { color: 'leaf', x: 0, height: 2 });

    // Body x0 = -0.6, x1 = -0.2 => originX = -0.4; y0 = 0.2 => originY = 0.2
    assert.deepEqual(ops[0].stroke[0], [-0.6, 1]);
    assert.deepEqual(ops[0].stroke[2], [-0.2, 0.2]);

    // Arm world: [-0.4, 0.6], [-0.2, 0.4] => relative to (-0.4, 0.2)
    assert.deepEqual(ops[1].stroke, [
      [0, 0.4],
      [0.2, 0.2]
    ]);
  });
});

describe('interpolatePose', () => {
  const actorId = 'a1';

  it('linearly interpolates numeric pose properties and look vector', () => {
    const frames = [
      createFrame({
        poses: {
          [actorId]: createDefaultPose({
            x: 0, y: 0, z: -1, scale: 1, squash: 0.8, bend: -0.2, lean: 0,
            turn: 0, twist: -0.5, sway: 0, step: 0, lift: 0, look: [-1, 0],
            shut: 0, eyes: 1, swell: 0.5, mouth: 'smile'
          })
        }
      }),
      createFrame({
        poses: {
          [actorId]: createDefaultPose({
            x: 4, y: 2, z: 1, scale: 2, squash: 1.2, bend: 0.2, lean: 0.6,
            turn: 1, twist: 0.5, sway: 0.8, step: 1, lift: -0.4, look: [1, 1],
            shut: 1, eyes: 0.6, swell: 1.5, mouth: 'oh'
          })
        }
      })
    ];

    const mid = interpolatePose(frames, 0, 1, 0.25, actorId);
    assert.ok(Math.abs(mid.x - 1) < 1e-6);
    assert.ok(Math.abs(mid.y - 0.5) < 1e-6);
    assert.ok(Math.abs(mid.z - -0.5) < 1e-6);
    assert.ok(Math.abs(mid.scale - 1.25) < 1e-6);
    assert.ok(Math.abs(mid.squash - 0.9) < 1e-6);
    assert.ok(Math.abs(mid.bend - -0.1) < 1e-6);
    assert.ok(Math.abs(mid.lean - 0.15) < 1e-6);
    assert.ok(Math.abs(mid.turn - 0.25) < 1e-6);
    assert.ok(Math.abs(mid.twist - -0.25) < 1e-6);
    assert.ok(Math.abs(mid.sway - 0.2) < 1e-6);
    assert.ok(Math.abs(mid.step - 0.25) < 1e-6);
    assert.ok(Math.abs(mid.lift - -0.1) < 1e-6);
    assert.ok(Math.abs(mid.look[0] - -0.5) < 1e-6);
    assert.ok(Math.abs(mid.look[1] - 0.25) < 1e-6);
    assert.ok(Math.abs(mid.shut - 0.25) < 1e-6);
    assert.ok(Math.abs(mid.eyes - 0.9) < 1e-6);
    assert.ok(Math.abs(mid.swell - 0.75) < 1e-6);
  });

  it('uses Catmull-Rom curved arc for x/y when curve is "curved"', () => {
    const frames = [
      createFrame({ poses: { [actorId]: createDefaultPose({ x: 0, y: 0 }) } }),
      createFrame({ curve: 'curved', poses: { [actorId]: createDefaultPose({ x: 1, y: 0 }) } }),
      createFrame({ poses: { [actorId]: createDefaultPose({ x: 2, y: 2 }) } }),
      createFrame({ poses: { [actorId]: createDefaultPose({ x: 3, y: 0 }) } })
    ];

    const curved = interpolatePose(frames, 1, 2, 0.5, actorId);
    const straightFrame = frames.map((f, i) => (i === 1 ? { ...f, curve: 'straight' } : f));
    const linear = interpolatePose(straightFrame, 1, 2, 0.5, actorId);

    assert.ok(Math.abs(curved.x - 1.5) < 1e-6);
    assert.ok(Math.abs(linear.y - 1) < 1e-6);
    // Because p0.y=0, p1.y=0, p2.y=2, p3.y=0: c1 = 0 + (2-0)/6 = 1/3, c2 = 2 - (0-0)/6 = 2
    // At t=0.5: (0 + 3*(1/3) + 3*2 + 2) / 8 = 9/8 = 1.125
    assert.ok(Math.abs(curved.y - 1.125) < 1e-6);
    assert.notEqual(curved.y, linear.y);
  });

  it('applies all four easing modes accurately', () => {
    const make = (ease) => [
      createFrame({ ease, poses: { [actorId]: createDefaultPose({ x: 0 }) } }),
      createFrame({ poses: { [actorId]: createDefaultPose({ x: 1 }) } })
    ];

    assert.ok(Math.abs(interpolatePose(make('even'), 0, 1, 0.25, actorId).x - 0.25) < 1e-6);
    assert.ok(Math.abs(interpolatePose(make('in'), 0, 1, 0.25, actorId).x - 0.0625) < 1e-6);
    assert.ok(Math.abs(interpolatePose(make('out'), 0, 1, 0.25, actorId).x - 0.4375) < 1e-6);
    assert.ok(Math.abs(interpolatePose(make('inout'), 0, 1, 0.25, actorId).x - 0.125) < 1e-6);
    assert.ok(Math.abs(interpolatePose(make('inout'), 0, 1, 0.75, actorId).x - 0.875) < 1e-6);
  });

  it('switches discrete mouth at t >= 0.5', () => {
    const frames = [
      createFrame({ ease: 'even', poses: { [actorId]: createDefaultPose({ mouth: 'smile' }) } }),
      createFrame({ poses: { [actorId]: createDefaultPose({ mouth: 'laugh' }) } })
    ];

    assert.equal(interpolatePose(frames, 0, 1, 0, actorId).mouth, 'smile');
    assert.equal(interpolatePose(frames, 0, 1, 0.499, actorId).mouth, 'smile');
    assert.equal(interpolatePose(frames, 0, 1, 0.5, actorId).mouth, 'laugh');
    assert.equal(interpolatePose(frames, 0, 1, 0.9, actorId).mouth, 'laugh');
    assert.equal(interpolatePose(frames, 0, 1, 1, actorId).mouth, 'laugh');
  });

  it('handles visibility switching and stays true when both frames are visible', () => {
    const hideNext = [
      createFrame({ poses: { [actorId]: createDefaultPose({ visible: true }) } }),
      createFrame({ poses: { [actorId]: createDefaultPose({ visible: false }) } })
    ];
    assert.equal(interpolatePose(hideNext, 0, 1, 0.25, actorId).visible, true);
    assert.equal(interpolatePose(hideNext, 0, 1, 0.5, actorId).visible, false);

    const showNext = [
      createFrame({ poses: { [actorId]: createDefaultPose({ visible: false }) } }),
      createFrame({ poses: { [actorId]: createDefaultPose({ visible: true }) } })
    ];
    assert.equal(interpolatePose(showNext, 0, 1, 0.49, actorId).visible, false);
    assert.equal(interpolatePose(showNext, 0, 1, 0.5, actorId).visible, true);

    const bothHidden = [
      createFrame({ poses: { [actorId]: createDefaultPose({ visible: false }) } }),
      createFrame({ poses: { [actorId]: createDefaultPose({ visible: false }) } })
    ];
    assert.equal(interpolatePose(bothHidden, 0, 1, 0.5, actorId).visible, false);
  });

  it('clamps out-of-range frame indices and rawT values safely', () => {
    assert.deepEqual(interpolatePose([], 0, 1, 0.5, actorId), createDefaultPose());

    const frames = [
      createFrame({ poses: { [actorId]: createDefaultPose({ x: 1, mouth: 'flat' }) } }),
      createFrame({ poses: { [actorId]: createDefaultPose({ x: 5, mouth: 'frown' }) } })
    ];

    assert.equal(interpolatePose(frames, -3, 0, 0.5, actorId).x, 1);
    assert.equal(interpolatePose(frames, 1, 99, 0.5, actorId).x, 5);
    assert.equal(interpolatePose(frames, 0, 1, -0.5, actorId).x, 1);
    assert.equal(interpolatePose(frames, 0, 1, 1.5, actorId).x, 5);
    assert.equal(interpolatePose(frames, 0, 1, 1.5, actorId).mouth, 'frown');
  });
});

describe('stampActIntoFrames', () => {
  function makeProject() {
    const a1 = createActor({ id: 'hero', name: 'Hero', seed: 1, ops: [] });
    const a2 = createActor({ id: 'buddy', name: 'Buddy', seed: 2, ops: [] });
    const stroke = cloneBehindStroke({
      tool: 'brush',
      color: '#3b84cc',
      size: 10,
      opacity: 0.8,
      points: [[10, 20], [30, 40]]
    });
    const f0 = createFrame({
      id: 'f0',
      poses: {
        hero: createDefaultPose({ x: 1, y: 0.2 }),
        buddy: createDefaultPose({ x: -2, y: 0.5, mouth: 'laugh', lean: 0.3 })
      },
      behindStrokes: [stroke]
    });
    return {
      version: 1,
      name: 'Act Test',
      cast: [a1, a2],
      frames: [f0]
    };
  }

  for (const actName of ['hop', 'wave', 'walk']) {
    it(`stamps real ACTS.${actName} into frames while preserving other actors and behindStrokes`, () => {
      const project = makeProject();
      const rows = ACTS[actName];
      assert.ok(Array.isArray(rows) && rows.length > 1);

      const res = stampActIntoFrames(project, {
        actorId: 'hero',
        startFrameIndex: 0,
        actName,
        actsTable: ACTS
      });

      assert.equal(res.updated, 1);
      assert.equal(res.added, rows.length - 1);
      assert.equal(res.endFrameIndex, rows.length - 1);
      assert.equal(project.frames.length, rows.length);

      for (let i = 0; i < project.frames.length; i++) {
        const frame = project.frames[i];
        assert.equal(frame.poses.buddy.x, -2);
        assert.equal(frame.poses.buddy.y, 0.5);
        assert.equal(frame.poses.buddy.mouth, 'laugh');
        assert.equal(frame.poses.buddy.lean, 0.3);
        assert.equal(frame.behindStrokes.length, 1);
        assert.equal(frame.behindStrokes[0].color, '#3b84cc');
        assert.deepEqual(frame.behindStrokes[0].points, [[10, 20], [30, 40]]);
      }

      if (actName === 'hop') {
        const peakY = Math.max(...project.frames.map((f) => f.poses.hero.y));
        assert.ok(peakY > 0.6);
      }
      if (actName === 'wave') {
        const maxSway = Math.max(...project.frames.map((f) => f.poses.hero.sway));
        assert.ok(maxSway >= 0.8);
      }
      if (actName === 'walk') {
        const maxStep = Math.max(...project.frames.map((f) => Math.abs(f.poses.hero.step)));
        assert.ok(maxStep >= 0.9);
      }
    });
  }

  it('applies strideDx, mirror, and maps roll into lean', () => {
    const project = makeProject();
    const customActs = {
      tumble: [
        { x: 0.1, roll: 0.2, lean: 0.05, bend: 0.1, turn: 0.3, twist: 0.2, sway: 0.4, look: [0.5, -0.2] },
        { x: 0.2, roll: 0.4, lean: 0.1, bend: -0.1, turn: 0.2, twist: -0.2, sway: -0.3, look: [-0.4, 0.3] }
      ]
    };

    const res = stampActIntoFrames(project, {
      actorId: 'hero',
      startFrameIndex: 0,
      actName: 'tumble',
      actsTable: customActs,
      mirror: true,
      strideDx: 0.15
    });

    assert.equal(res.added, 1);
    assert.equal(res.updated, 1);

    const f0 = project.frames[0].poses.hero;
    assert.ok(Math.abs(f0.x - (1 - 0.1)) < 1e-6);
    assert.ok(Math.abs(f0.lean - -0.25) < 1e-6);
    assert.ok(Math.abs(f0.bend - -0.1) < 1e-6);
    assert.ok(Math.abs(f0.turn - -0.3) < 1e-6);
    assert.ok(Math.abs(f0.twist - -0.2) < 1e-6);
    assert.ok(Math.abs(f0.sway - -0.4) < 1e-6);
    assert.deepEqual(f0.look, [-0.5, -0.2]);

    const f1 = project.frames[1].poses.hero;
    assert.ok(Math.abs(f1.x - (1 + (0.2 * -1 + 0.15 * 1 * -1))) < 1e-6);
    assert.ok(Math.abs(f1.lean - -0.5) < 1e-6);
    assert.ok(Math.abs(f1.bend - 0.1) < 1e-6);
    assert.deepEqual(f1.look, [0.4, 0.3]);

    // Also verify real ACTS.waddle converts roll into lean
    const waddleProj = makeProject();
    stampActIntoFrames(waddleProj, {
      actorId: 'hero',
      startFrameIndex: 0,
      actName: 'waddle',
      actsTable: ACTS,
      mirror: false,
      strideDx: 0.05
    });
    const rollIndex = ACTS.waddle.findIndex((r) => r.roll);
    assert.ok(rollIndex >= 0);
    assert.ok(Math.abs(waddleProj.frames[rollIndex].poses.hero.lean - ACTS.waddle[rollIndex].roll) < 1e-6);
  });

  it('no-ops gracefully for unknown act or unknown actor', () => {
    const project = makeProject();
    assert.deepEqual(
      stampActIntoFrames(project, { actorId: 'hero', startFrameIndex: 0, actName: 'missing', actsTable: ACTS }),
      { added: 0, updated: 0, endFrameIndex: 0 }
    );
    assert.deepEqual(
      stampActIntoFrames(project, { actorId: 'nobody', startFrameIndex: 0, actName: 'hop', actsTable: ACTS }),
      { added: 0, updated: 0, endFrameIndex: 0 }
    );
    assert.equal(project.frames.length, 1);
  });

  it('QUICK_ACTS walk stays on stage and spin preserves full 2*PI turn', () => {
    const walkProj = createStarterProject();
    const walkMeta = QUICK_ACTS.find((a) => a.id === 'walk');
    assert.ok(walkMeta);
    stampActIntoFrames(walkProj, {
      actorId: walkProj.cast[0].id,
      startFrameIndex: 0,
      actName: walkMeta.id,
      actsTable: ACTS,
      strideDx: walkMeta.stride || 0
    });
    for (const frame of walkProj.frames) {
      const p = frame.poses[walkProj.cast[0].id];
      assert.equal(p.visible, true);
      assert.ok(p.x >= -0.5 && p.x <= 0.5, `walk x out of stage bounds: ${p.x}`);
    }

    const spinProj = createStarterProject();
    const spinMeta = QUICK_ACTS.find((a) => a.id === 'spin');
    assert.ok(spinMeta);
    stampActIntoFrames(spinProj, {
      actorId: spinProj.cast[0].id,
      startFrameIndex: 0,
      actName: spinMeta.id,
      actsTable: ACTS,
      strideDx: spinMeta.stride || 0
    });
    const maxTurn = Math.max(...spinProj.frames.map((f) => f.poses[spinProj.cast[0].id].turn));
    assert.ok(maxTurn > Math.PI * 1.9, `expected full 2*PI spin turn, got ${maxTurn}`);
  });
});

describe('recipeSignature', () => {
  it('detects seed, eyes, and ops changes while ignoring name and pose', () => {
    const base = createActor({
      id: 'a1',
      name: 'Cat',
      seed: 10,
      scale: 1,
      eyes: true,
      ops: [{ stroke: [[0, 0], [1, 1]], color: 'tomato', width: 1 }]
    });
    const baseSig = recipeSignature(base);

    const renamed = { ...base, name: 'Super Cat', scale: 2, pose: createDefaultPose({ x: 3, lean: 0.5 }) };
    assert.equal(recipeSignature(renamed), baseSig);

    const newSeed = { ...base, seed: 11 };
    assert.notEqual(recipeSignature(newSeed), baseSig);

    const newEyes = { ...base, eyes: false };
    assert.notEqual(recipeSignature(newEyes), baseSig);

    const newOps = { ...base, ops: [...base.ops, { sticker: 'star', at: [0, 0.5], size: 0.3, turn: 0 }] };
    assert.notEqual(recipeSignature(newOps), baseSig);

    assert.equal(recipeSignature(null), '');
  });
});

describe('CLAY_PROPS', () => {
  it('exports 8 tabletop clay props with eyes: false and valid sketchToActorOps output', () => {
    assert.equal(CLAY_PROPS.length, 8);
    assert.deepEqual(
      CLAY_PROPS.map((p) => p.name),
      ['Ball', 'Tree', 'House', 'Car', 'Cake', 'Cloud', 'Sun', 'Heart']
    );

    for (const prop of CLAY_PROPS) {
      assert.equal(prop.eyes, false, `${prop.name} must have eyes: false`);
      assert.equal(typeof prop.color, 'string');
      assert.ok(Array.isArray(prop.colors) && prop.colors.length === prop.lines.length, `${prop.name} needs matching colors array`);
      assert.ok(new Set(prop.colors).size >= 2, `${prop.name} must use at least 2 distinct clay colors`);
      assert.ok(Array.isArray(prop.lines) && prop.lines.length >= 1, `${prop.name} needs lines`);

      const body = prop.lines[0];
      assert.ok(body.length >= 4, `${prop.name} body needs enough points`);
      // Body silhouette should be closed
      assert.deepEqual(body[0], body[body.length - 1], `${prop.name} body stroke should be closed`);

      const ops = sketchToActorOps(prop.lines, {
        color: prop.color,
        colors: prop.colors,
        widths: prop.widths,
        x: 0.5,
        height: 1.2
      });
      assert.equal(ops.length, prop.lines.length);
      assert.equal(ops[0].color, prop.color);
      assert.equal(ops[0].width, 1);
      for (let i = 0; i < ops.length; i++) {
        assert.equal(ops[i].color, prop.colors[i], `${prop.name} op ${i} should keep its prop color`);
      }
      const overridden = sketchToActorOps(prop.lines, {
        color: '#2563eb',
        colors: prop.colors,
        widths: prop.widths,
        x: 0,
        height: 1.2
      });
      assert.equal(overridden[0].color, '#2563eb');
      if (overridden.length > 1) {
        assert.equal(overridden[1].color, prop.colors[1]);
      }
      for (const op of ops) {
        assert.ok(Array.isArray(op.stroke) && op.stroke.length >= 2);
        for (const [x, y] of op.stroke) {
          assert.ok(Number.isFinite(x) && Number.isFinite(y), `${prop.name} produced non-finite op coord`);
        }
      }
    }
  });
});

describe('flipX and parentId defaults and interpolation', () => {
  it('exposes flipX: false and parentId: null defaults and normalizes invalid values', () => {
    assert.equal(DEFAULT_POSE.flipX, false);
    assert.equal(DEFAULT_POSE.parentId, null);

    const def = createDefaultPose();
    assert.equal(def.flipX, false);
    assert.equal(def.parentId, null);

    const custom = createDefaultPose({ flipX: 1, parentId: '  actor-parent  ' });
    assert.equal(custom.flipX, true);
    assert.equal(custom.parentId, 'actor-parent');

    const blankParent = createDefaultPose({ flipX: 0, parentId: '   ' });
    assert.equal(blankParent.flipX, false);
    assert.equal(blankParent.parentId, null);
  });

  it('switches flipX and parentId discretely at t >= 0.5', () => {
    const actorId = 'child';
    const frames = [
      createFrame({
        ease: 'even',
        poses: {
          [actorId]: createDefaultPose({ flipX: false, parentId: null })
        }
      }),
      createFrame({
        poses: {
          [actorId]: createDefaultPose({ flipX: true, parentId: 'actor-parent' })
        }
      })
    ];

    assert.equal(interpolatePose(frames, 0, 1, 0, actorId).flipX, false);
    assert.equal(interpolatePose(frames, 0, 1, 0, actorId).parentId, null);
    assert.equal(interpolatePose(frames, 0, 1, 0.499, actorId).flipX, false);
    assert.equal(interpolatePose(frames, 0, 1, 0.499, actorId).parentId, null);
    assert.equal(interpolatePose(frames, 0, 1, 0.5, actorId).flipX, true);
    assert.equal(interpolatePose(frames, 0, 1, 0.5, actorId).parentId, 'actor-parent');
    assert.equal(interpolatePose(frames, 0, 1, 0.9, actorId).flipX, true);
    assert.equal(interpolatePose(frames, 0, 1, 0.9, actorId).parentId, 'actor-parent');
    assert.equal(interpolatePose(frames, 0, 1, 1, actorId).flipX, true);
    assert.equal(interpolatePose(frames, 0, 1, 1, actorId).parentId, 'actor-parent');

    // Easing shifts the discrete switch threshold: ease-in at rawT=0.6 => t=0.36 (< 0.5)
    const easedFrames = [
      createFrame({
        ease: 'in',
        poses: { [actorId]: createDefaultPose({ flipX: false, parentId: 'p1' }) }
      }),
      createFrame({
        poses: { [actorId]: createDefaultPose({ flipX: true, parentId: 'p2' }) }
      })
    ];
    assert.equal(interpolatePose(easedFrames, 0, 1, 0.6, actorId).flipX, false);
    assert.equal(interpolatePose(easedFrames, 0, 1, 0.6, actorId).parentId, 'p1');
    assert.equal(interpolatePose(easedFrames, 0, 1, 0.75, actorId).flipX, true);
    assert.equal(interpolatePose(easedFrames, 0, 1, 0.75, actorId).parentId, 'p2');
  });
});

describe('resolveActorWorldOffset', () => {
  it('resolves unparented actor and single-parent offset', () => {
    const poses = {
      root: createDefaultPose({ x: 1.5, y: 0.5, z: -0.25 }),
      child: createDefaultPose({ x: 0.25, y: 1.0, z: 0.5, parentId: 'root' })
    };

    assert.deepEqual(resolveActorWorldOffset(poses, 'root'), { x: 1.5, y: 0.5, z: -0.25 });
    assert.deepEqual(resolveActorWorldOffset(poses, 'child'), { x: 1.75, y: 1.5, z: 0.25 });
  });

  it('walks multi-level parent chains', () => {
    const poses = {
      grandparent: createDefaultPose({ x: 1, y: 2, z: 0.1 }),
      parent: createDefaultPose({ x: -0.5, y: 1, z: 0.2, parentId: 'grandparent' }),
      child: createDefaultPose({ x: 0.25, y: -0.5, z: 0.3, parentId: 'parent' })
    };

    const world = resolveActorWorldOffset(poses, 'child');
    assert.ok(Math.abs(world.x - 0.75) < 1e-6);
    assert.ok(Math.abs(world.y - 2.5) < 1e-6);
    assert.ok(Math.abs(world.z - 0.6) < 1e-6);
  });

  it('handles missing parent and unknown actor safely', () => {
    const poses = {
      orphan: createDefaultPose({ x: 2, y: 0.5, z: -1, parentId: 'deleted-parent' })
    };

    assert.deepEqual(resolveActorWorldOffset(poses, 'orphan'), { x: 2, y: 0.5, z: -1 });
    assert.deepEqual(resolveActorWorldOffset(poses, 'missing-actor'), { x: 0, y: 0, z: 0 });
    assert.deepEqual(resolveActorWorldOffset(null, 'orphan'), { x: 0, y: 0, z: 0 });
  });

  it('terminates cleanly on parenting cycles (A -> B -> A and self-cycle)', () => {
    const twoCycle = {
      a: createDefaultPose({ x: 1, y: 2, z: 0, parentId: 'b' }),
      b: createDefaultPose({ x: 3, y: 4, z: 0.5, parentId: 'a' })
    };
    assert.deepEqual(resolveActorWorldOffset(twoCycle, 'a'), { x: 4, y: 6, z: 0.5 });
    assert.deepEqual(resolveActorWorldOffset(twoCycle, 'b'), { x: 4, y: 6, z: 0.5 });

    const selfCycle = {
      solo: createDefaultPose({ x: -1, y: 0.5, z: 0.25, parentId: 'solo' })
    };
    assert.deepEqual(resolveActorWorldOffset(selfCycle, 'solo'), { x: -1, y: 0.5, z: 0.25 });
  });
});

describe('interpolateCamera', () => {
  it('defaults and clamps camera fields cleanly', () => {
    assert.deepEqual(DEFAULT_CAMERA, { zoom: 1, panX: 0, panY: 0 });
    assert.deepEqual(createDefaultCamera(), { zoom: 1, panX: 0, panY: 0 });
    assert.deepEqual(createDefaultCamera({ zoom: 9, panX: -10, panY: 5 }), {
      zoom: 2.6,
      panX: -2.5,
      panY: 2.0
    });
    assert.deepEqual(createDefaultCamera({ zoom: 0.1, panX: 10, panY: -9 }), {
      zoom: 0.5,
      panX: 2.5,
      panY: -1.5
    });
  });

  it('linearly interpolates zoom and pan on straight curve', () => {
    const frames = [
      createFrame({ camera: { zoom: 1, panX: 0, panY: 0 } }),
      createFrame({ camera: { zoom: 2, panX: 1.6, panY: -0.8 } })
    ];

    const mid = interpolateCamera(frames, 0, 1, 0.25);
    assert.ok(Math.abs(mid.zoom - 1.25) < 1e-6);
    assert.ok(Math.abs(mid.panX - 0.4) < 1e-6);
    assert.ok(Math.abs(mid.panY - -0.2) < 1e-6);
  });

  it('uses Catmull-Rom curved pan when curve is "curved" while lerping zoom', () => {
    const frames = [
      createFrame({ camera: { zoom: 1, panX: 0, panY: 0 } }),
      createFrame({ curve: 'curved', camera: { zoom: 1, panX: 0.5, panY: 0 } }),
      createFrame({ camera: { zoom: 2, panX: 1.0, panY: 1.0 } }),
      createFrame({ camera: { zoom: 2, panX: 1.5, panY: 0 } })
    ];

    const curved = interpolateCamera(frames, 1, 2, 0.5);
    const straightFrames = frames.map((f, i) => (i === 1 ? { ...f, curve: 'straight' } : f));
    const linear = interpolateCamera(straightFrames, 1, 2, 0.5);

    assert.ok(Math.abs(curved.zoom - 1.5) < 1e-6);
    assert.ok(Math.abs(curved.panX - 0.75) < 1e-6);
    assert.ok(Math.abs(linear.panY - 0.5) < 1e-6);
    // p0.y=0, p1.y=0, p2.y=1, p3.y=0 -> curved midpoint is 0.5625
    assert.ok(Math.abs(curved.panY - 0.5625) < 1e-6);
    assert.notEqual(curved.panY, linear.panY);
  });

  it('applies easing modes and clamps out-of-range inputs', () => {
    const make = (ease) => [
      createFrame({ ease, camera: { zoom: 1, panX: 0, panY: 0 } }),
      createFrame({ camera: { zoom: 2, panX: 1, panY: 0 } })
    ];

    assert.ok(Math.abs(interpolateCamera(make('even'), 0, 1, 0.25).panX - 0.25) < 1e-6);
    assert.ok(Math.abs(interpolateCamera(make('in'), 0, 1, 0.25).panX - 0.0625) < 1e-6);
    assert.ok(Math.abs(interpolateCamera(make('out'), 0, 1, 0.25).panX - 0.4375) < 1e-6);
    assert.ok(Math.abs(interpolateCamera(make('inout'), 0, 1, 0.25).panX - 0.125) < 1e-6);
    assert.ok(Math.abs(interpolateCamera(make('inout'), 0, 1, 0.75).panX - 0.875) < 1e-6);

    assert.deepEqual(interpolateCamera([], 0, 1, 0.5), createDefaultCamera());
    assert.deepEqual(interpolateCamera(make('even'), 0, 1, -1), { zoom: 1, panX: 0, panY: 0 });
    assert.deepEqual(interpolateCamera(make('even'), 0, 1, 2), { zoom: 2, panX: 1, panY: 0 });
  });
});

describe('resolveFrameSet', () => {
  it('prefers per-frame overrides and falls back to stage defaults independently', () => {
    const project = createStarterProject();
    project.stage.setId = 'paper';
    project.stage.lightPreset = 'studio';
    project.frames = [
      createFrame({ id: 'f0', setId: null, lightPreset: null }),
      createFrame({ id: 'f1', setId: 'pond', lightPreset: 'morning' }),
      createFrame({ id: 'f2', setId: 'island', lightPreset: null }),
      createFrame({ id: 'f3', setId: null, lightPreset: 'night' })
    ];

    assert.deepEqual(resolveFrameSet(project, 0), { setId: 'paper', lightPreset: 'studio' });
    assert.deepEqual(resolveFrameSet(project, 1), { setId: 'pond', lightPreset: 'morning' });
    assert.deepEqual(resolveFrameSet(project, 2), { setId: 'island', lightPreset: 'studio' });
    assert.deepEqual(resolveFrameSet(project, 3), { setId: 'paper', lightPreset: 'night' });
    assert.deepEqual(resolveFrameSet(project, 99), { setId: 'paper', lightPreset: 'studio' });
  });
});

describe('recolorActorOps', () => {
  it('recolors body only by default and all stroke ops when allPieces is true without mutating original', () => {
    const actor = createActor({
      id: 'a1',
      name: 'Cat',
      ops: [
        { stroke: [[0, 0], [1, 0], [1, 1]], color: 'tomato', width: 1 },
        { stroke: [[0.2, 0.2], [0.4, 0.5]], color: '#f0ae27', width: 0.85 },
        { limb: [[0.1, 0.1], [0.2, 0.2]] },
        { sticker: 'star', at: [0.5, 0.5], size: 0.3, turn: 0, color: 'leaf' }
      ]
    });
    const snapshot = JSON.stringify(actor);

    const bodyOnly = recolorActorOps(actor, 'sky');
    assert.equal(bodyOnly[0].color, '#3b84cc');
    assert.equal(bodyOnly[1].color, '#f0ae27');
    assert.deepEqual(bodyOnly[2], actor.ops[2]);
    assert.equal(bodyOnly[3].color, 'leaf');

    const allPieces = recolorActorOps(actor, '#5ab89a', { allPieces: true });
    assert.equal(allPieces[0].color, '#5ab89a');
    assert.equal(allPieces[1].color, '#5ab89a');
    assert.deepEqual(allPieces[2], actor.ops[2]);
    assert.equal(allPieces[3].color, 'leaf');

    // Original actor must be completely untouched
    assert.equal(JSON.stringify(actor), snapshot);

    // Mutating returned ops must not affect original actor
    bodyOnly[0].stroke[0][0] = 999;
    assert.equal(actor.ops[0].stroke[0][0], 0);

    // Empty ops safe
    assert.deepEqual(recolorActorOps({ ops: [] }, 'plum'), []);
  });
});

describe('reverseFrames', () => {
  it('reverses frame order while preserving all per-frame fields and cloning nested data', () => {
    assert.ok(FRAME_SOUNDS.includes('boing'));
    assert.ok(CAPTION_STYLES.includes('shout'));

    const f1 = createFrame({
      id: 'f1',
      hold: 2,
      ease: 'in',
      curve: 'curved',
      poses: { cat: createDefaultPose({ x: -1, flipX: false, parentId: null }) },
      behindStrokes: [cloneBehindStroke({ tool: 'brush', color: '#db3f28', size: 8, opacity: 0.9, points: [[1, 2], [3, 4]] })],
      camera: { zoom: 1.2, panX: -0.5, panY: 0.2 },
      setId: 'paper',
      lightPreset: 'studio',
      sound: 'plop',
      captions: [cloneCaption({ id: 'c1', text: 'First!', x: 0.4, y: 0.2, style: 'speech', tailDir: 'left', color: '#ffffff', textColor: '#1d2125', fontSize: 22 })]
    });
    const f2 = createFrame({
      id: 'f2',
      hold: 3,
      ease: 'out',
      curve: 'straight',
      poses: { cat: createDefaultPose({ x: 1.5, flipX: true, parentId: 'tree' }) },
      behindStrokes: [cloneBehindStroke({ tool: 'eraser', color: '#000000', size: 20, opacity: 1, points: [[5, 6]] })],
      camera: { zoom: 1.8, panX: 0.7, panY: -0.3 },
      setId: 'pond',
      lightPreset: 'night',
      sound: 'boing',
      captions: [cloneCaption({ id: 'c2', text: 'Splash!', x: 0.6, y: 0.3, style: 'shout', tailDir: 'right', color: '#fef08a', textColor: '#1d2125', fontSize: 28 })]
    });

    const original = [f1, f2];
    const reversed = reverseFrames(original);

    assert.equal(reversed.length, 2);
    assert.deepEqual(original.map((f) => f.id), ['f1', 'f2']);
    assert.deepEqual(reversed.map((f) => f.id), ['f2', 'f1']);
    assert.deepEqual(reversed[0], f2);
    assert.deepEqual(reversed[1], f1);

    // Ensure deep cloning of nested fields
    reversed[0].camera.zoom = 2.5;
    reversed[0].captions[0].text = 'Changed';
    reversed[0].behindStrokes[0].points[0][0] = 99;
    reversed[0].poses.cat.x = 5;
    assert.equal(f2.camera.zoom, 1.8);
    assert.equal(f2.captions[0].text, 'Splash!');
    assert.equal(f2.behindStrokes[0].points[0][0], 5);
    assert.equal(f2.poses.cat.x, 1.5);

    assert.deepEqual(reverseFrames(null), []);
  });
});

describe('stampActIntoFrames frame metadata cloning', () => {
  it('copies camera, setId, lightPreset, and captions onto new frames with empty sound', () => {
    const project = createStarterProject();
    const actorId = project.cast[0].id;
    project.frames[0] = createFrame({
      id: 'f0',
      poses: project.frames[0].poses,
      camera: { zoom: 1.5, panX: 0.25, panY: -0.1 },
      setId: 'pond',
      lightPreset: 'sunny',
      sound: 'boing',
      captions: [cloneCaption({ id: 'cap1', text: 'Boing!', style: 'shout' })]
    });

    const res = stampActIntoFrames(project, {
      actorId,
      startFrameIndex: 0,
      actName: 'hop',
      actsTable: ACTS
    });

    assert.ok(res.added >= 1);
    assert.equal(project.frames[0].sound, 'boing');
    for (let i = 1; i < project.frames.length; i++) {
      const f = project.frames[i];
      assert.deepEqual(f.camera, { zoom: 1.5, panX: 0.25, panY: -0.1 });
      assert.equal(f.setId, 'pond');
      assert.equal(f.lightPreset, 'sunny');
      assert.equal(f.sound, '');
      assert.equal(f.captions.length, 1);
      assert.equal(f.captions[0].text, 'Boing!');
      assert.notEqual(f.captions[0], project.frames[0].captions[0]);
    }
  });
});

describe('clay bone rigging (pose.joints and actor.bones)', () => {
  it('defaults, sanitizes, clamps, and deep-clones pose.joints', () => {
    assert.deepEqual(DEFAULT_POSE.joints, {});
    const p = createDefaultPose({
      joints: {
        ' bone:tail ': 4.5,
        'bone:leg-l': -9.2,
        'pull:0': 0.75,
        badNan: NaN,
        badInf: Infinity,
        badStr: 'oops',
        '': 1,
        ['__proto__']: 1,
        constructor: 1
      }
    });
    assert.deepEqual(p.joints, {
      'bone:tail': 2.6,
      'bone:leg-l': -2.6,
      'pull:0': 0.75
    });

    const copy = clonePose(p);
    copy.joints['bone:tail'] = 0.2;
    assert.equal(p.joints['bone:tail'], 2.6);
  });

  it('interpolates pose.joints across union of keys, defaulting absent joints to 0', () => {
    const actorId = 'cat';
    const frames = [
      createFrame({
        ease: 'even',
        poses: {
          [actorId]: createDefaultPose({ joints: { 'bone:tail': 0.8, 'bone:leg-l': 0.4 } })
        }
      }),
      createFrame({
        poses: {
          [actorId]: createDefaultPose({ joints: { 'bone:tail': -0.4, 'bone:leg-r': -0.6 } })
        }
      })
    ];

    const mid = interpolatePose(frames, 0, 1, 0.5, actorId);
    assert.ok(Math.abs(mid.joints['bone:tail'] - 0.2) < 1e-6);
    assert.ok(Math.abs(mid.joints['bone:leg-l'] - 0.2) < 1e-6);
    assert.ok(Math.abs(mid.joints['bone:leg-r'] - -0.3) < 1e-6);

    const eased = [
      createFrame({
        ease: 'in',
        poses: { [actorId]: createDefaultPose({ joints: { 'bone:tail': 0 } }) }
      }),
      createFrame({
        poses: { [actorId]: createDefaultPose({ joints: { 'bone:tail': 1 } }) }
      })
    ];
    assert.ok(Math.abs(interpolatePose(eased, 0, 1, 0.5, actorId).joints['bone:tail'] - 0.25) < 1e-6);
  });

  it('normalizes actor.bones, clamps radius, deduplicates IDs, and updates recipeSignature', () => {
    assert.equal(cloneBone(null), null);
    assert.equal(cloneBone({ id: 'x', root: [NaN, 0], tip: [1, 1] }), null);
    assert.equal(cloneBone({ id: 'x', root: [0], tip: [1, 1] }), null);

    const a = createActor({
      id: 'puppet',
      bones: [
        { id: 'tail', name: 'Tail', root: [0.1, 0.2], tip: [0.5, 0.8], radius: 5 },
        { id: 'tail', name: 'Duplicate', root: [0, 0], tip: [1, 1], radius: 0.3 },
        { id: 'ear', name: 'Ear', root: [0, 1], tip: [0.1, 1.3], radius: 0.01 },
        { id: 'def', name: 'DefaultR', root: [0, 0], tip: [0, 0.5] }
      ]
    });
    assert.equal(a.bones.length, 3);
    assert.equal(a.bones[0].radius, 1.2);
    assert.equal(a.bones[1].radius, 0.08);
    assert.equal(a.bones[2].radius, 0.28);

    const withoutBones = createActor({ id: 'puppet', bones: [] });
    assert.notEqual(recipeSignature(a), recipeSignature(withoutBones));
  });

  it('pre-rigs starter Clay Cat with Tail, Left leg, and Right leg inside its local silhouette', () => {
    const project = createStarterProject();
    const cat = project.cast[0];
    assert.equal(cat.name, 'Clay Cat');
    assert.equal(cat.bones.length, 3);
    assert.deepEqual(cat.bones.map((b) => b.id), ['tail', 'leg-l', 'leg-r']);
    assert.deepEqual(cat.bones.map((b) => b.name), ['Tail', 'Left leg', 'Right leg']);
    assert.equal(STARTER_CAT_BONES.length, 3);

    // Compute exact d.origin-subtracted polygon of STARTER_CAT_SKETCH
    const bodyWorld = cat.ops[0].stroke;
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity;
    for (const [wx, wy] of bodyWorld) {
      if (wx < x0) x0 = wx;
      if (wx > x1) x1 = wx;
      if (wy < y0) y0 = wy;
    }
    const ox = (x0 + x1) / 2;
    const oy = y0;
    const poly = bodyWorld.map(([wx, wy]) => [wx - ox, wy - oy]);
    const pointInPoly = (x, y) => {
      let inside = false;
      for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
        const [xi, yi] = poly[i], [xj, yj] = poly[j];
        if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) {
          inside = !inside;
        }
      }
      return inside;
    };

    assert.equal(STARTER_CAT_SKETCH.length, bodyWorld.length);
    for (const b of cat.bones) {
      assert.equal(pointInPoly(b.root[0], b.root[1]), true, `${b.name} root ${JSON.stringify(b.root)} must be inside Clay Cat`);
      assert.equal(pointInPoly(b.tip[0], b.tip[1]), true, `${b.name} tip ${JSON.stringify(b.tip)} must be inside Clay Cat`);
    }
  });

  it('sanitizes multi-angle joint arrays with clamping, rounding, max-6 cap, and scalar preservation', () => {
    const p = createDefaultPose({
      joints: {
        'bone:tail': [0.4004, -0.7126, 3.9, -4.2, 0.1234, 0.5, 0.99],
        'bone:arm': [0, 0.85, 0],
        'bone:scalar': 0.5556,
        'bone:scalar-clamp': -9,
        'bone:empty': [],
        'bone:all-bad': [NaN, Infinity, 'oops', null, false, ''],
        'bone:mixed': [0.3, NaN, -0.2],
        'bone:bool': true,
        'bone:null': null
      }
    });
    assert.deepEqual(p.joints, {
      'bone:tail': [0.4, -0.713, 2.6, -2.6, 0.123, 0.5],
      'bone:arm': [0, 0.85, 0],
      'bone:scalar': 0.556,
      'bone:scalar-clamp': -2.6,
      'bone:mixed': [0.3, 0, -0.2]
    });
    assert.equal(typeof p.joints['bone:scalar'], 'number');

    const copy = clonePose(p);
    copy.joints['bone:tail'][1] = 0;
    assert.equal(p.joints['bone:tail'][1], -0.713);
  });

  it('interpolates array<->array and scalar<->array joints while keeping scalar<->scalar scalar', () => {
    const actorId = 'cat';
    const frames = [
      createFrame({
        ease: 'even',
        poses: {
          [actorId]: createDefaultPose({
            joints: {
              'bone:tail': [0.4, -0.8, 0.6],
              'bone:arm': 0.6,
              'bone:leg-l': [0.2, 0.4],
              'bone:leg-r': 0.4,
              'bone:only-arr': [0, 0.5]
            }
          })
        }
      }),
      createFrame({
        poses: {
          [actorId]: createDefaultPose({
            joints: {
              'bone:tail': [-0.4, 0.4],
              'bone:arm': [0, 0.8, -0.4],
              'bone:leg-l': -0.2,
              'bone:leg-r': -0.4
            }
          })
        }
      })
    ];

    const mid = interpolatePose(frames, 0, 1, 0.5, actorId);
    assert.deepEqual(mid.joints['bone:tail'], [0, -0.2, 0.3]);
    assert.deepEqual(mid.joints['bone:arm'], [0.3, 0.4, -0.2]);
    assert.deepEqual(mid.joints['bone:leg-l'], [0, 0.2]);
    assert.equal(mid.joints['bone:leg-r'], 0);
    assert.equal(typeof mid.joints['bone:leg-r'], 'number');
    assert.deepEqual(mid.joints['bone:only-arr'], [0, 0.25]);
  });

  it('clones curved bone points, syncs root/tip, caps at 12 points, and updates recipeSignature', () => {
    // Plain bone keeps exact 5-key shape without points property
    const straight = cloneBone({ id: 's', name: 'Straight', root: [0.1, 0.2], tip: [0.5, 0.6], radius: 0.22 });
    assert.deepEqual(straight, { id: 's', name: 'Straight', root: [0.1, 0.2], tip: [0.5, 0.6], radius: 0.22 });
    assert.equal('points' in straight, false);

    // Curved bone syncs root/tip to first/last point and rounds to 3 decimals
    const curved = cloneBone({
      id: 'tail',
      name: 'Tail',
      root: [9, 9],
      tip: [8, 8],
      radius: 0.24,
      points: [[0.1004, 0.2006], [0.25, 0.4], [NaN, 0], [0.45, 0.55], [0.6, 0.8]]
    });
    assert.deepEqual(curved.points, [[0.1, 0.201], [0.25, 0.4], [0.45, 0.55], [0.6, 0.8]]);
    assert.deepEqual(curved.root, [0.1, 0.201]);
    assert.deepEqual(curved.tip, [0.6, 0.8]);

    // Caps points at 12 entries
    const many = Array.from({ length: 16 }, (_, i) => [i * 0.1, i * 0.05]);
    const capped = cloneBone({ id: 'coil', name: 'Coil', points: many });
    assert.equal(capped.points.length, 12);
    assert.deepEqual(capped.tip, capped.points[11]);

    // Curved point edit changes recipeSignature even when root/tip stay identical
    const a1 = createActor({
      id: 'a',
      bones: [{ id: 'w', name: 'W', root: [0, 0], tip: [1, 0], points: [[0, 0], [0.5, 0.2], [1, 0]] }]
    });
    const a2 = createActor({
      id: 'a',
      bones: [{ id: 'w', name: 'W', root: [0, 0], tip: [1, 0], points: [[0, 0], [0.5, -0.3], [1, 0]] }]
    });
    assert.notEqual(recipeSignature(a1), recipeSignature(a2));
  });
});
