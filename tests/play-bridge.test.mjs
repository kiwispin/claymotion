import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  simplifyPoints,
  playCreaturesToActors,
  mergePlayActorsIntoProject
} from '../src/play-bridge.js';
import {
  STARTER_CAT_SKETCH,
  createActor,
  createDefaultPose,
  createDefaultStage,
  createFrame,
  createStarterProject,
  cloneBehindStroke,
  sketchToActorOps
} from '../src/models.js';
import { MAX_ACTORS, normalizeProject } from '../src/project.js';

describe('simplifyPoints', () => {
  it('handles empty and non-array inputs safely', () => {
    assert.deepEqual(simplifyPoints(null), []);
    assert.deepEqual(simplifyPoints(undefined), []);
    assert.deepEqual(simplifyPoints([]), []);
  });

  it('preserves <= 2-point inputs as fresh copied [x, y] pairs', () => {
    const one = [[0.25, 0.75]];
    const outOne = simplifyPoints(one);
    assert.deepEqual(outOne, [[0.25, 0.75]]);
    assert.notEqual(outOne, one);
    assert.notEqual(outOne[0], one[0]);
    one[0][0] = 99;
    assert.deepEqual(outOne, [[0.25, 0.75]]);

    const two = [[0, 0], [1.5, -0.5]];
    const outTwo = simplifyPoints(two);
    assert.deepEqual(outTwo, [[0, 0], [1.5, -0.5]]);
    assert.notEqual(outTwo, two);
    assert.notEqual(outTwo[0], two[0]);
    assert.notEqual(outTwo[1], two[1]);
    two[1][1] = 42;
    assert.deepEqual(outTwo, [[0, 0], [1.5, -0.5]]);
  });

  it('removes collinear midpoints while preserving endpoints', () => {
    const horizontal = [
      [0, 0],
      [0.2, 0],
      [0.4, 0],
      [0.6, 0],
      [0.8, 0],
      [1, 0]
    ];
    assert.deepEqual(simplifyPoints(horizontal, 0.006), [[0, 0], [1, 0]]);

    const diagonal = [];
    for (let i = 0; i <= 20; i++) {
      diagonal.push([i * 0.1, i * 0.2]);
    }
    assert.deepEqual(simplifyPoints(diagonal, 0.006), [[0, 0], [2, 4]]);
  });

  it('preserves sharp corners and endpoints', () => {
    const lShape = [
      [0, 0],
      [0.25, 0],
      [0.5, 0],
      [1, 0],
      [1, 0.5],
      [1, 1]
    ];
    assert.deepEqual(simplifyPoints(lShape, 0.006), [
      [0, 0],
      [1, 0],
      [1, 1]
    ]);

    const zigzag = [
      [0, 0],
      [0.5, 0.5],
      [1, 0],
      [1.5, 0.5],
      [2, 0]
    ];
    assert.deepEqual(simplifyPoints(zigzag, 0.006), zigzag);
  });

  it('keeps the farthest point when start and end coincide', () => {
    const loop = [
      [0, 0],
      [0.5, 0],
      [1, 0],
      [0.5, 0.5],
      [0, 0]
    ];
    const simplified = simplifyPoints(loop, 0.006);
    assert.deepEqual(simplified[0], [0, 0]);
    assert.deepEqual(simplified[simplified.length - 1], [0, 0]);
    assert.ok(simplified.some(([x, y]) => x === 1 && y === 0));
    assert.ok(simplified.some(([x, y]) => x === 0.5 && y === 0.5));
  });

  it('caps very dense curves to <= 200 points and keeps start/end', () => {
    const dense = [];
    const total = 1500;
    for (let i = 0; i < total; i++) {
      const t = (i / (total - 1)) * Math.PI * 2;
      dense.push([
        Math.cos(t) * (1 + 0.25 * Math.sin(t * 23)),
        Math.sin(t) * (1 + 0.25 * Math.cos(t * 19))
      ]);
    }
    const simplified = simplifyPoints(dense, 0.001);
    assert.ok(simplified.length <= 200, `Expected <= 200 points, got ${simplified.length}`);
    assert.ok(simplified.length > 2);
    assert.ok(Math.abs(simplified[0][0] - dense[0][0]) < 0.002);
    assert.ok(Math.abs(simplified[0][1] - dense[0][1]) < 0.002);
    assert.ok(Math.abs(simplified[simplified.length - 1][0] - dense[total - 1][0]) < 0.002);
    assert.ok(Math.abs(simplified[simplified.length - 1][1] - dense[total - 1][1]) < 0.002);
  });
});

describe('playCreaturesToActors', () => {
  it('returns [] for empty, missing, or op-less creatures', () => {
    assert.deepEqual(playCreaturesToActors([]), []);
    assert.deepEqual(playCreaturesToActors(null), []);
    assert.deepEqual(playCreaturesToActors([{ name: 'Ghost', seed: 1, ops: [] }, null, {}]), []);
  });

  it('converts strokes (with custom width & color names), limbs, stickers, and marks', () => {
    const denseStroke = [];
    for (let i = 0; i < 600; i++) {
      const a = (i / 599) * Math.PI * 2;
      denseStroke.push([Math.cos(a), Math.sin(a)]);
    }

    const actors = playCreaturesToActors([
      {
        name: 'a cat',
        seed: 46,
        scale: 1.2,
        eyes: true,
        ops: [
          { stroke: [[0, 0], [0.5, 0], [1, 0], [1, 1]], color: 'mustard', width: 1.75 },
          { stroke: denseStroke, color: 'SKY', width: 0.6 },
          { stroke: [[0, 0], [0.3, 0.4]], color: '#ff00aa', width: 1.2 },
          { stroke: [[0, 0], [0.3, 0.4]], color: 0x3b84cc },
          { stroke: [[0, 0], [0.3, 0.4]], color: 'not-a-color' },
          { limb: [[0.1, 0.2], [0.2, 0.2], [0.3, 0.2], [0.4, 0.5]] },
          { sticker: 'star', at: [0.1234, 0.5678], size: 0.55, turn: 0.75, color: 'plum' },
          { sticker: 'heart', at: [-0.2, 0.4], size: 0.3, turn: -0.4 },
          {
            mark: {
              r: 0.18,
              depth: 0.04,
              path: [
                { p: [0.1234, 0.5, 0.2], n: [0, 0, 1] },
                { p: [0.2, 0.6, 0.2], n: [0.1, -0.2, 0.9] }
              ]
            }
          }
        ]
      }
    ]);

    assert.equal(actors.length, 1);
    const actor = actors[0];
    assert.equal(actor.name, 'Clay Cat');
    assert.equal(actor.seed, 46);
    assert.equal(actor.scale, 1.2);
    assert.equal(actor.eyes, true);
    assert.equal(actor.ops.length, 9);

    // Collinear midpoint [0.5, 0] removed while custom width & color name preserved
    assert.deepEqual(actor.ops[0], {
      stroke: [[0, 0], [1, 0], [1, 1]],
      color: 'mustard',
      width: 1.75
    });

    // Dense stroke capped & color name normalized lowercase
    assert.ok(actor.ops[1].stroke.length <= 200);
    assert.equal(actor.ops[1].color, 'sky');
    assert.equal(actor.ops[1].width, 0.6);

    // Hex, numeric, and fallback colors
    assert.equal(actor.ops[2].color, '#ff00aa');
    assert.equal(actor.ops[2].width, 1.2);
    assert.equal(actor.ops[3].color, '#3b84cc');
    assert.equal(actor.ops[3].width, 1);
    assert.equal(actor.ops[4].color, 'tomato');

    // Limb simplified
    assert.deepEqual(actor.ops[5], {
      limb: [[0.1, 0.2], [0.3, 0.2], [0.4, 0.5]]
    });

    // Sticker with color
    assert.deepEqual(actor.ops[6], {
      sticker: 'star',
      at: [0.123, 0.568],
      size: 0.55,
      turn: 0.75,
      color: 'plum'
    });

    // Sticker without color omits color property
    assert.deepEqual(actor.ops[7], {
      sticker: 'heart',
      at: [-0.2, 0.4],
      size: 0.3,
      turn: -0.4
    });
    assert.equal('color' in actor.ops[7], false);

    // Mark with r, depth, path
    assert.deepEqual(actor.ops[8], {
      mark: {
        r: 0.18,
        depth: 0.04,
        path: [
          { p: [0.123, 0.5, 0.2], n: [0, 0, 1] },
          { p: [0.2, 0.6, 0.2], n: [0.1, -0.2, 0.9] }
        ]
      }
    });
  });

  it('assigns unique friendly names and preserves sketch names cleanly', () => {
    const simpleOp = [{ stroke: [[0, 0], [1, 1]], color: 'leaf', width: 1 }];
    const existingCast = [
      createActor({ id: 'existing-1', name: 'Clay Cat', seed: 46, ops: simpleOp }),
      createActor({ id: 'existing-2', name: 'Clay Friend 1', seed: 12, ops: simpleOp })
    ];

    const actors = playCreaturesToActors([
      { name: 'an owl', seed: 10, ops: simpleOp },
      { name: 'Clay Owl', seed: 11, ops: simpleOp },
      { seed: 46, guest: true, ops: simpleOp },
      { seed: 99, ops: simpleOp },
      { seed: 100, eyes: false, ops: simpleOp }
    ], existingCast);

    assert.equal(actors.length, 5);
    assert.equal(actors[0].name, 'Clay Owl');
    assert.equal(actors[1].name, 'Clay Owl 2');
    assert.equal(actors[2].name, 'Clay Cat 2');
    assert.equal(actors[3].name, 'Clay Friend 2');
    assert.equal(actors[4].name, 'Clay Friend 3');
    assert.equal(actors[4].eyes, false);

    // All actor IDs must be unique across both existingCast and new actors
    const allIds = [...existingCast.map((a) => a.id), ...actors.map((a) => a.id)];
    assert.equal(new Set(allIds).size, allIds.length);
  });

  it('auto-rigs silhouette limbs on transferred Play Mode creatures without duplicating pulled limbs', () => {
    const catOps = sketchToActorOps([STARTER_CAT_SKETCH], { color: 'tomato', height: 1.4 });
    const leftPull = [[-0.38, 0.55], [-0.62, 0.62], [-0.78, 0.72]];

    const [cat, prop] = playCreaturesToActors([
      {
        name: 'Clay Cat',
        seed: 46,
        eyes: true,
        ops: [...catOps, { limb: leftPull }]
      },
      {
        name: 'Clay Ball',
        seed: 12,
        eyes: false,
        ops: catOps
      }
    ]);

    assert.ok(cat.bones.length >= 3, `expected auto-rigged bones on Clay Cat, got ${cat.bones.length}`);
    assert.ok(cat.bones.some((b) => b.name === 'Tail'));
    assert.ok(cat.bones.some((b) => b.name === 'Left leg'));
    assert.ok(cat.bones.some((b) => b.name === 'Right leg'));
    // Prop with eyes: false stays un-rigged
    assert.deepEqual(prop.bones, []);
  });
});

describe('mergePlayActorsIntoProject', () => {
  function makeSampleActor(id, name, seed = 10) {
    return createActor({
      id,
      name,
      seed,
      ops: [{ stroke: [[0, 0], [0.5, 0], [0.5, 0.8], [0, 0.8]], color: 'sky', width: 1 }]
    });
  }

  function makeRichProject() {
    const base = createStarterProject();
    base.name = 'My Classroom Film';
    base.stage = createDefaultStage({
      setId: 'pond',
      lightPreset: 'sunny',
      backdropColor: '#e9f2f7',
      fps: 8,
      width: 800,
      height: 600
    });
    const stroke0 = cloneBehindStroke({
      tool: 'brush',
      color: '#3b84cc',
      size: 14,
      opacity: 0.9,
      points: [[10, 20], [50, 60]]
    });
    const stroke1 = cloneBehindStroke({
      tool: 'eraser',
      color: '#2e2b30',
      size: 20,
      opacity: 1,
      points: [[30, 30], [40, 40]]
    });
    base.frames = [
      createFrame({
        id: 'f0',
        hold: 2,
        poses: { 'actor-cat': createDefaultPose({ x: -1, y: 0.2 }) },
        behindStrokes: [stroke0]
      }),
      createFrame({
        id: 'f1',
        hold: 1,
        poses: { 'actor-cat': createDefaultPose({ x: 0, y: 0.5 }) },
        behindStrokes: [stroke1]
      }),
      createFrame({
        id: 'f2',
        hold: 1,
        poses: { 'actor-cat': createDefaultPose({ x: 1, y: 0.1 }) },
        behindStrokes: []
      })
    ];
    return base;
  }

  it('mode: "replace" creates a valid 1-frame normalized project preserving name & stage', () => {
    const existing = makeRichProject();
    const incoming = [
      makeSampleActor('p1', 'Clay Frog', 21),
      makeSampleActor('p2', 'Clay Duck', 22)
    ];

    const merged = mergePlayActorsIntoProject(existing, incoming, { mode: 'replace' });
    // Must pass normalizeProject without throwing
    assert.doesNotThrow(() => normalizeProject(merged));
    assert.equal(merged.version, 1);
    assert.equal(merged.name, 'My Classroom Film');
    assert.deepEqual(merged.stage, existing.stage);
    assert.equal(merged.cast.length, 2);
    assert.deepEqual(merged.cast.map((a) => a.id), ['p1', 'p2']);
    assert.equal(merged.frames.length, 1);
    assert.deepEqual(merged.frames[0].behindStrokes, []);
    assert.deepEqual(merged.frames[0].poses.p1, createDefaultPose({ x: 0, y: 0, z: 0, visible: true }));
    assert.deepEqual(merged.frames[0].poses.p2, createDefaultPose({ x: 0, y: 0, z: 0, visible: true }));
    // Original project untouched
    assert.equal(existing.cast.length, 1);
    assert.equal(existing.frames.length, 3);
  });

  it('mode: "add" preserves cast, frames, and behindStrokes, and sets visible: true when currentFrameIndex === 0', () => {
    const existing = makeRichProject();
    const incoming = [makeSampleActor('p1', 'Clay Frog', 21)];

    const merged = mergePlayActorsIntoProject(existing, incoming, {
      mode: 'add',
      currentFrameIndex: 0
    });

    assert.doesNotThrow(() => normalizeProject(merged));
    assert.equal(merged.cast.length, 2);
    assert.equal(merged.cast[0].id, 'actor-cat');
    assert.equal(merged.cast[1].id, 'p1');
    assert.equal(merged.frames.length, 3);

    // Existing poses and behindStrokes preserved
    assert.equal(merged.frames[0].poses['actor-cat'].x, -1);
    assert.equal(merged.frames[1].poses['actor-cat'].y, 0.5);
    assert.equal(merged.frames[2].poses['actor-cat'].x, 1);
    assert.deepEqual(merged.frames[0].behindStrokes, existing.frames[0].behindStrokes);
    assert.deepEqual(merged.frames[1].behindStrokes, existing.frames[1].behindStrokes);

    // New actor visible on every frame when currentFrameIndex === 0
    assert.equal(merged.frames[0].poses.p1.visible, true);
    assert.equal(merged.frames[1].poses.p1.visible, true);
    assert.equal(merged.frames[2].poses.p1.visible, true);

    // Original project was not mutated
    assert.equal(existing.cast.length, 1);
    assert.equal(existing.frames[0].poses.p1, undefined);
  });

  it('mode: "add" hides new actors before currentFrameIndex and shows them on/after when currentFrameIndex > 0', () => {
    const existing = makeRichProject();
    const incoming = [
      makeSampleActor('p1', 'Clay Frog', 21),
      makeSampleActor('actor-cat', 'Clay Cat Clone', 46) // collides with existing cast ID
    ];

    const merged = mergePlayActorsIntoProject(existing, incoming, {
      mode: 'add',
      currentFrameIndex: 1
    });

    assert.doesNotThrow(() => normalizeProject(merged));
    assert.equal(merged.cast.length, 3);
    const addedIds = merged.cast.slice(1).map((a) => a.id);
    assert.equal(new Set(merged.cast.map((a) => a.id)).size, 3);

    for (const id of addedIds) {
      assert.equal(merged.frames[0].poses[id].visible, false);
      assert.equal(merged.frames[1].poses[id].visible, true);
      assert.equal(merged.frames[2].poses[id].visible, true);
    }

    // Existing actor stays visible on all frames
    assert.equal(merged.frames[0].poses['actor-cat'].visible, true);
    assert.equal(merged.frames[1].poses['actor-cat'].visible, true);
    assert.equal(merged.frames[2].poses['actor-cat'].visible, true);
  });

  it('enforces MAX_ACTORS cap gracefully in both add and replace modes', () => {
    const existing = makeRichProject();
    const tooMany = Array.from({ length: MAX_ACTORS + 5 }, (_, i) =>
      makeSampleActor(`bulk-${i}`, `Clay Friend ${i + 1}`, i + 1)
    );

    const replaced = mergePlayActorsIntoProject(existing, tooMany, { mode: 'replace' });
    assert.equal(replaced.cast.length, MAX_ACTORS);
    assert.doesNotThrow(() => normalizeProject(replaced));

    // Existing has 1 actor, so add should only append MAX_ACTORS - 1
    const added = mergePlayActorsIntoProject(existing, tooMany, {
      mode: 'add',
      currentFrameIndex: 0
    });
    assert.equal(added.cast.length, MAX_ACTORS);
    assert.equal(added.cast[0].id, 'actor-cat');
    assert.doesNotThrow(() => normalizeProject(added));

    // Adding to an already full project adds 0 actors gracefully
    const addedAgain = mergePlayActorsIntoProject(added, [makeSampleActor('overflow', 'Overflow', 999)], {
      mode: 'add',
      currentFrameIndex: 0
    });
    assert.equal(addedAgain.cast.length, MAX_ACTORS);
    assert.doesNotThrow(() => normalizeProject(addedAgain));
  });
});
