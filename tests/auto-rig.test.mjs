import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { analyzeSilhouetteBones } from '../src/auto-rig.js';
import { STARTER_CAT_SKETCH, STARTER_CAT_BONES, sketchToActorOps } from '../src/models.js';
import { SKETCHES } from '../src/clay/sketches.js';
import { doodle } from '../src/clay/claydoodle.js';

function getLocalBodyPoly(ops) {
  const body = ops[0].stroke;
  let x0 = Infinity;
  let x1 = -Infinity;
  let y0 = Infinity;
  for (const [x, y] of body) {
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (y < y0) y0 = y;
  }
  const ox = (x0 + x1) * 0.5;
  const oy = y0;
  return body.map(([x, y]) => [x - ox, y - oy]);
}

function pointInPoly(x, y, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) {
      inside = !inside;
    }
  }
  return inside;
}

function pointToSegDist(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy || 1e-12;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2));
  return Math.hypot(px - (ax + dx * t), py - (ay + dy * t));
}

function assertValidBones(bones, poly, label) {
  const seenIds = new Set();
  for (const b of bones) {
    assert.equal(typeof b.id, 'string', `${label}: bone.id must be string`);
    assert.ok(b.id.length > 0, `${label}: bone.id must be non-empty`);
    assert.equal(seenIds.has(b.id), false, `${label}: duplicate bone id ${b.id}`);
    seenIds.add(b.id);
    assert.equal(typeof b.name, 'string', `${label}: bone.name must be string`);
    assert.ok(b.name.length > 0, `${label}: bone.name must be non-empty`);
    assert.ok(Number.isFinite(b.root[0]) && Number.isFinite(b.root[1]), `${label}: finite root`);
    assert.ok(Number.isFinite(b.tip[0]) && Number.isFinite(b.tip[1]), `${label}: finite tip`);
    assert.ok(Number.isFinite(b.radius) && b.radius >= 0.14 && b.radius <= 0.38, `${label}: radius ${b.radius} in [0.14, 0.38]`);
    assert.equal(pointInPoly(b.root[0], b.root[1], poly), true, `${label} ${b.name} root ${JSON.stringify(b.root)} must sit inside silhouette`);
    assert.equal(pointInPoly(b.tip[0], b.tip[1], poly), true, `${label} ${b.name} tip ${JSON.stringify(b.tip)} must sit inside silhouette`);
  }
}

describe('analyzeSilhouetteBones', () => {
  it('returns [] for empty, invalid, short open, or degenerate ops', () => {
    assert.deepEqual(analyzeSilhouetteBones(null), []);
    assert.deepEqual(analyzeSilhouetteBones([]), []);
    assert.deepEqual(analyzeSilhouetteBones([{ sticker: 'star', at: [0, 0.5], size: 0.3, turn: 0 }]), []);
    assert.deepEqual(analyzeSilhouetteBones([{ stroke: [[0, 0], [1, 0]], color: 'tomato' }]), []);
    assert.deepEqual(analyzeSilhouetteBones([{ stroke: [[0, 0], [0.5, 0], [1, 0], [1.5, 0]], color: 'tomato' }]), []);
    assert.deepEqual(analyzeSilhouetteBones(sketchToActorOps([STARTER_CAT_SKETCH], { height: 1.4 }), { maxBones: 0 }), []);
  });

  it('returns 0 bones for plain circles, ovals, and squares', () => {
    const circle = Array.from({ length: 32 }, (_, i) => {
      const a = (i / 31) * Math.PI * 2;
      return [50 + Math.cos(a) * 40, 50 + Math.sin(a) * 40];
    });
    const oval = Array.from({ length: 32 }, (_, i) => {
      const a = (i / 31) * Math.PI * 2;
      return [50 + Math.cos(a) * 28, 50 + Math.sin(a) * 44];
    });
    const square = [[10, 10], [90, 10], [90, 90], [10, 90], [10, 10]];

    assert.deepEqual(analyzeSilhouetteBones(sketchToActorOps([circle], { height: 1.4 })), []);
    assert.deepEqual(analyzeSilhouetteBones(sketchToActorOps([oval], { height: 1.4 })), []);
    assert.deepEqual(analyzeSilhouetteBones(sketchToActorOps([square], { height: 1.4 })), []);
  });

  it('rigs STARTER_CAT_SKETCH with Tail, Left leg, and Right leg cleanly inside silhouette', () => {
    const ops = sketchToActorOps([STARTER_CAT_SKETCH], { color: 'tomato', height: 1.4 });
    const poly = getLocalBodyPoly(ops);
    const bones = analyzeSilhouetteBones(ops);

    assert.ok(bones.length >= 3 && bones.length <= 6, `expected 3..6 bones, got ${bones.length}`);
    assertValidBones(bones, poly, 'STARTER_CAT');

    const names = bones.map((b) => b.name);
    assert.ok(names.includes('Tail'), `expected Tail bone, got ${names}`);
    assert.ok(names.includes('Left leg'), `expected Left leg bone, got ${names}`);
    assert.ok(names.includes('Right leg'), `expected Right leg bone, got ${names}`);

    const tail = bones.find((b) => b.name === 'Tail');
    assert.ok(tail.tip[0] > 0.35 && tail.tip[1] > 0.65, `expected Tail tip on right side, got ${JSON.stringify(tail.tip)}`);
  });

  it('keeps Cat right tail/legs when a left arm is pulled and deduplicates overlapping pulled limbs', () => {
    const catOps = sketchToActorOps([STARTER_CAT_SKETCH], { color: 'tomato', height: 1.4 });

    // Pulled left arm (exact user screenshot scenario)
    const leftPull = [[-0.38, 0.55], [-0.62, 0.62], [-0.78, 0.72]];
    const withLeftPull = [...catOps, { limb: leftPull }];
    const bonesLeft = analyzeSilhouetteBones(withLeftPull);
    assertValidBones(bonesLeft, getLocalBodyPoly(withLeftPull), 'STARTER_CAT + left pull');
    assert.ok(bonesLeft.some((b) => b.name === 'Tail'));
    assert.ok(bonesLeft.some((b) => b.name === 'Left leg'));
    assert.ok(bonesLeft.some((b) => b.name === 'Right leg'));

    // Ensure NO auto-bone duplicates the pulled left arm
    for (const b of bonesLeft) {
      let minDist = Infinity;
      for (let i = 1; i < leftPull.length; i++) {
        minDist = Math.min(minDist, pointToSegDist(b.tip[0], b.tip[1], leftPull[i - 1][0], leftPull[i - 1][1], leftPull[i][0], leftPull[i][1]));
      }
      assert.ok(minDist > 0.25, `bone ${b.name} unexpectedly overlaps pulled left arm (dist=${minDist})`);
    }

    // Pulled overlapping right arm/tail should suppress the Tail auto-bone while keeping legs
    const rightPull = [[0.25, 0.54], [0.45, 0.72], [0.58, 0.92]];
    const withRightPull = [...catOps, { limb: rightPull }];
    const bonesRight = analyzeSilhouetteBones(withRightPull);
    assert.ok(!bonesRight.some((b) => b.name === 'Tail'), 'overlapping right pull should suppress Tail auto-bone');
    assert.ok(bonesRight.some((b) => b.name === 'Left leg'));
    assert.ok(bonesRight.some((b) => b.name === 'Right leg'));
  });

  it('detects arms and legs on a synthetic person silhouette', () => {
    const person = [
      [42, 8], [50, 4], [58, 8], [60, 18], [56, 26], [62, 30], [88, 32], [90, 40], [64, 42],
      [64, 60], [66, 95], [56, 95], [52, 66], [48, 66], [44, 95], [34, 95], [36, 60],
      [36, 42], [10, 40], [12, 32], [38, 30], [44, 26], [40, 18], [42, 8]
    ];
    const ops = sketchToActorOps([person], { height: 1.5 });
    const bones = analyzeSilhouetteBones(ops);
    assertValidBones(bones, getLocalBodyPoly(ops), 'Synthetic Person');

    const names = bones.map((b) => b.name);
    assert.ok(names.includes('Left leg'), `missing Left leg in ${names}`);
    assert.ok(names.includes('Right leg'), `missing Right leg in ${names}`);
    assert.ok(names.includes('Left arm'), `missing Left arm in ${names}`);
    assert.ok(names.includes('Right arm'), `missing Right arm in ${names}`);
  });

  it('detects all 4 legs on a synthetic dog and all 8 arms on an octopus with maxBones=8', () => {
    const dog4 = [
      [5, 42], [8, 30], [18, 22], [28, 25], [34, 36], [72, 38], [82, 25], [92, 16], [95, 22], [88, 38],
      [86, 62], [88, 92], [78, 92], [75, 65], [66, 65], [63, 92], [54, 92], [54, 62],
      [36, 62], [34, 92], [25, 92], [24, 65], [16, 65], [14, 92], [6, 92], [6, 58], [5, 42]
    ];
    const dogOps = sketchToActorOps([dog4], { height: 1.4 });
    const dogBones = analyzeSilhouetteBones(dogOps);
    assertValidBones(dogBones, getLocalBodyPoly(dogOps), '4-legged dog');
    assert.ok(dogBones.filter((b) => /leg/i.test(b.name)).length === 4, `expected 4 dog legs, got ${dogBones.map((b) => b.name)}`);

    const octo = [];
    for (let i = 0; i <= 16; i++) {
      const a = (i / 16) * Math.PI * 2;
      const r = i % 2 === 0 ? 45 : 19;
      octo.push([50 + Math.cos(a) * r, 50 + Math.sin(a) * r]);
    }
    const octoOps = sketchToActorOps([octo], { height: 1.4 });
    const octoBones = analyzeSilhouetteBones(octoOps, { maxBones: 8 });
    assertValidBones(octoBones, getLocalBodyPoly(octoOps), '8-arm octopus');
    assert.equal(octoBones.length, 8, `expected all 8 octopus arms, got ${octoBones.length}`);
  });

  it('produces valid in-bounds bones within 25ms across all SKETCHES and respects maxBones cap', () => {
    // Warm up JIT once before measuring individual sketch timings.
    analyzeSilhouetteBones(sketchToActorOps([STARTER_CAT_SKETCH], { height: 1.4 }));

    for (const sk of SKETCHES) {
      const ops = sketchToActorOps(sk.lines, { height: 1.4 });
      const poly = getLocalBodyPoly(ops);
      const t0 = performance.now();
      const bones = analyzeSilhouetteBones(ops);
      const dt = performance.now() - t0;

      assert.ok(dt < 25, `sketch "${sk.name}" took ${dt.toFixed(2)}ms (budget < 25ms)`);
      assert.ok(bones.length <= 6, `sketch "${sk.name}" exceeded default maxBones=6`);
      assertValidBones(bones, poly, sk.name);
    }

    const star = SKETCHES.find((s) => s.name === 'a star');
    const capped = analyzeSilhouetteBones(sketchToActorOps(star.lines, { height: 1.4 }), { maxBones: 3 });
    assert.equal(capped.length, 3);
  });
});

function nearestCoarseVert(body, qx, qy) {
  const base = body.base;
  const n0 = body.mesh.geometry.split ? body.mesh.geometry.split.from : base.length / 3;
  let best = 0;
  let bestD2 = Infinity;
  for (let i = 0; i < n0; i++) {
    const dx = base[i * 3] - qx;
    const dy = base[i * 3 + 1] - qy;
    const d2 = dx * dx + dy * dy;
    if (d2 < bestD2) {
      bestD2 = d2;
      best = i;
    }
  }
  return best;
}

describe('rigid-limb branch skinning', () => {
  it('rotates Clay Cat curved Tail rigidly (both starter and auto-rigged) without fan stretching or torso drift', () => {
    const catOps = sketchToActorOps([STARTER_CAT_SKETCH], { color: 'tomato', height: 1.4 });
    const autoBones = analyzeSilhouetteBones(catOps);
    const legacyAutoBones = [
      { id: 'auto-tail', name: 'Tail', root: [0.08, 0.544], tip: [0.57, 0.943], radius: 0.153 },
      ...autoBones.filter((b) => b.id !== 'auto-tail')
    ];

    const configs = [
      { label: 'STARTER_CAT_BONES', bones: STARTER_CAT_BONES, tailId: 'tail' },
      { label: 'AUTO_BONES', bones: autoBones, tailId: 'auto-tail' },
      { label: 'LEGACY_AUTO_BONES', bones: legacyAutoBones, tailId: 'auto-tail' }
    ];

    for (const cfg of configs) {
      const d = doodle([{ points: catOps[0].stroke, color: 0xdb3f28 }], { seed: 46, eyes: true });
      d.setBones(cfg.bones);

      const vTip = nearestCoarseVert(d.body, 0.55, 0.92);
      const vTopMid = nearestCoarseVert(d.body, 0.41, 0.78);
      const vBotMid = nearestCoarseVert(d.body, 0.53, 0.63);
      const vLowerBelly = nearestCoarseVert(d.body, 0.42, 0.52);
      const vTorso = nearestCoarseVert(d.body, -0.18, 0.65);
      const vCheek = nearestCoarseVert(d.body, 0.10, 0.80);
      const vRightEye = nearestCoarseVert(d.body, -0.062, 0.978);
      const vRightLeg = nearestCoarseVert(d.body, 0.06, 0.15);
      const pos = d.body.mesh.geometry.attributes.position.array;
      const dist2 = (a, b) => Math.hypot(pos[a * 3] - pos[b * 3], pos[a * 3 + 1] - pos[b * 3 + 1]);

      d.pose({ joints: {} });
      const w0 = dist2(vTopMid, vBotMid);
      const tipElbow0 = dist2(vTip, vBotMid);
      const tipLower0 = dist2(vTip, vLowerBelly);
      const torso0 = [pos[vTorso * 3], pos[vTorso * 3 + 1]];
      const cheek0 = [pos[vCheek * 3], pos[vCheek * 3 + 1]];
      const eye0 = [pos[vRightEye * 3], pos[vRightEye * 3 + 1]];
      const leg0 = [pos[vRightLeg * 3], pos[vRightLeg * 3 + 1]];

      const tailBone = d.bones.find((b) => b.id === cfg.tailId);
      const vBoneTip = nearestCoarseVert(d.body, tailBone.tip[0], tailBone.tip[1]);

      for (const ang of [0.85, -0.85]) {
        d.pose({ joints: { [`bone:${cfg.tailId}`]: ang } });
        const w1 = dist2(vTopMid, vBotMid);
        const tipElbow1 = dist2(vTip, vBotMid);
        const tipLower1 = dist2(vTip, vLowerBelly);

        assert.ok(
          Math.abs(w1 / w0 - 1) < 0.08,
          `${cfg.label} ang=${ang}: tail thickness drifted ${((w1 / w0 - 1) * 100).toFixed(2)}%`
        );
        assert.ok(
          Math.abs(tipElbow1 / tipElbow0 - 1) < 0.08,
          `${cfg.label} ang=${ang}: tip-to-elbow drifted ${((tipElbow1 / tipElbow0 - 1) * 100).toFixed(2)}%`
        );
        assert.ok(
          Math.abs(tipLower1 / tipLower0 - 1) < 0.08,
          `${cfg.label} ang=${ang}: tip-to-lower-belly drifted ${((tipLower1 / tipLower0 - 1) * 100).toFixed(2)}%`
        );

        assert.ok(Math.hypot(pos[vTorso * 3] - torso0[0], pos[vTorso * 3 + 1] - torso0[1]) < 1e-3, `${cfg.label}: torso moved`);
        assert.ok(Math.hypot(pos[vCheek * 3] - cheek0[0], pos[vCheek * 3 + 1] - cheek0[1]) < 1e-3, `${cfg.label}: cheek moved`);
        assert.ok(Math.hypot(pos[vRightEye * 3] - eye0[0], pos[vRightEye * 3 + 1] - eye0[1]) < 1e-3, `${cfg.label}: eye area moved`);
        assert.ok(Math.hypot(pos[vRightLeg * 3] - leg0[0], pos[vRightLeg * 3 + 1] - leg0[1]) < 1e-3, `${cfg.label}: right leg moved`);

        // Green rig tip handle stays glued to rotated clay tail tip
        const skel = d.getSkeleton().find((s) => s.id === `bone:${cfg.tailId}`);
        assert.ok(skel, `${cfg.label}: missing skeleton bone`);
        const skelGap = Math.hypot(pos[vBoneTip * 3] - skel.tip[0], pos[vBoneTip * 3 + 1] - skel.tip[1]);
        assert.ok(skelGap < 0.03, `${cfg.label}: skeleton tip gap ${skelGap.toFixed(4)} too large`);
      }
      d.dispose();
    }
  });

  function measureTriDeform(body, weights) {
    const base = body.base;
    const baseN = body.baseN;
    const pos = body.mesh.geometry.attributes.position.array;
    const idx = body.mesh.geometry.index.array;
    let maxEdgeStretch = 0;
    let flippedFrontTris = 0;
    for (let k = 0; k < idx.length; k += 3) {
      const a = idx[k], b = idx[k + 1], c = idx[k + 2];
      if (weights[a] + weights[b] + weights[c] < 0.01) continue;
      for (const [u, v] of [[a, b], [b, c], [c, a]]) {
        const d0 = Math.hypot(base[u * 3] - base[v * 3], base[u * 3 + 1] - base[v * 3 + 1], base[u * 3 + 2] - base[v * 3 + 2]);
        const d1 = Math.hypot(pos[u * 3] - pos[v * 3], pos[u * 3 + 1] - pos[v * 3 + 1], pos[u * 3 + 2] - pos[v * 3 + 2]);
        if (d0 < 1e-5) continue;
        const r = d1 / d0;
        if (r > maxEdgeStretch) maxEdgeStretch = r;
      }
      if (baseN[a * 3 + 2] + baseN[b * 3 + 2] + baseN[c * 3 + 2] > 1.5) {
        const a0 = (base[b * 3] - base[a * 3]) * (base[c * 3 + 1] - base[a * 3 + 1]) - (base[b * 3 + 1] - base[a * 3 + 1]) * (base[c * 3] - base[a * 3]);
        const a1 = (pos[b * 3] - pos[a * 3]) * (pos[c * 3 + 1] - pos[a * 3 + 1]) - (pos[b * 3 + 1] - pos[a * 3 + 1]) * (pos[c * 3] - pos[a * 3]);
        if (a0 * a1 < 0) flippedFrontTris++;
      }
    }
    return { maxEdgeStretch, flippedFrontTris };
  }

  it('isolates Cat legs/ears and preserves synthetic Person arm width without cross-limb bleed', () => {
    const person = [
      [42, 8], [50, 4], [58, 8], [60, 18], [56, 26], [62, 30], [88, 32], [90, 40], [64, 42],
      [64, 60], [66, 95], [56, 95], [52, 66], [48, 66], [44, 95], [34, 95], [36, 60],
      [36, 42], [10, 40], [12, 32], [38, 30], [44, 26], [40, 18], [42, 8]
    ];
    const ops = sketchToActorOps([person], { height: 1.5 });
    const bones = analyzeSilhouetteBones(ops);
    const d = doodle([{ points: ops[0].stroke, color: 0x3b84cc }], { seed: 7, eyes: false });
    d.setBones(bones);

    const tipVerts = bones.map((b) => nearestCoarseVert(d.body, b.tip[0], b.tip[1]));
    for (let bi = 0; bi < bones.length; bi++) {
      const bw = d.body.boneWeights[bi];
      assert.ok(bw[tipVerts[bi]] > 0.98, `${bones[bi].name} tip weight ${bw[tipVerts[bi]]} must be ~1.0`);
      for (let oj = 0; oj < bones.length; oj++) {
        if (oj === bi) continue;
        assert.equal(bw[tipVerts[oj]], 0, `${bones[bi].name} bled onto ${bones[oj].name} tip`);
      }
    }

    // Verify right arm rotates rigidly without pinching/ballooning
    const rightArm = bones.find((b) => b.name === 'Right arm');
    const vArmUpper = nearestCoarseVert(d.body, 0.42, 0.93);
    const vArmLower = nearestCoarseVert(d.body, 0.42, 0.80);
    const pos = d.body.mesh.geometry.attributes.position.array;
    const dist2 = (a, b) => Math.hypot(pos[a * 3] - pos[b * 3], pos[a * 3 + 1] - pos[b * 3 + 1]);
    d.pose({ joints: {} });
    const armW0 = dist2(vArmUpper, vArmLower);
    d.pose({ joints: { [`bone:${rightArm.id}`]: 0.85 } });
    const armW1 = dist2(vArmUpper, vArmLower);
    assert.ok(Math.abs(armW1 / armW0 - 1) < 0.08, `Person Right arm width drifted ${((armW1 / armW0 - 1) * 100).toFixed(2)}%`);
    d.dispose();
  });

  it('rotates a pulled left arm (pull:0) rigidly with zero bleed onto Clay Cat left ear or eye (including fast 2-point pulls)', () => {
    const catOps = sketchToActorOps([STARTER_CAT_SKETCH], { color: 'tomato', height: 1.4 });
    const pullCases = [
      { label: 'multi-point pull', path: [[-0.22, 0.62], [-0.52, 0.72], [-0.78, 0.80]] },
      { label: 'fast 2-point pull', path: [[-0.22, 0.70], [-0.78, 0.80]] }
    ];

    for (const tc of pullCases) {
      const d = doodle([{ points: catOps[0].stroke, color: 0xdb3f28 }], { seed: 46, eyes: true });
      d.pull(tc.path, true);
      d.setBones(analyzeSilhouetteBones([...catOps, { limb: tc.path }]));

      // Shoulder attach should sit near the left body rim (not deep inside the chest/mouth)
      assert.ok(d.pulls[0].attach[0] < -0.45, `${tc.label}: attach ${JSON.stringify(d.pulls[0].attach)} too deep in torso`);

      const pw = d.body.pullJointWeights[0];
      const vArmTip = nearestCoarseVert(d.body, -0.78, 0.80);
      const vArmTop = nearestCoarseVert(d.body, -0.78, 0.86);
      const vArmBot = nearestCoarseVert(d.body, -0.78, 0.70);
      const vLeftShoulderRim = nearestCoarseVert(d.body, -0.612, 0.953);
      const vLeftEarBase = nearestCoarseVert(d.body, -0.59, 1.04);
      const vLeftEarTip = nearestCoarseVert(d.body, -0.536, 1.215);
      const vLeftEye = nearestCoarseVert(d.body, -0.343, 0.984);

      assert.ok(pw[vArmTip] > 0.98, `${tc.label}: pulled arm tip weight ${pw[vArmTip]} must be ~1.0`);
      assert.ok(pw[vLeftShoulderRim] < 0.12, `${tc.label}: pulled arm bled onto left shoulder rim (w=${pw[vLeftShoulderRim]})`);
      assert.ok(pw[vLeftEarBase] < 0.02, `${tc.label}: pulled arm bled onto left ear base (w=${pw[vLeftEarBase]})`);
      assert.equal(pw[vLeftEarTip], 0, `${tc.label}: pulled arm bled onto left ear tip (w=${pw[vLeftEarTip]})`);
      assert.equal(pw[vLeftEye], 0, `${tc.label}: pulled arm bled onto left eye (w=${pw[vLeftEye]})`);

      const pos = d.body.mesh.geometry.attributes.position.array;
      const dist2 = (a, b) => Math.hypot(pos[a * 3] - pos[b * 3], pos[a * 3 + 1] - pos[b * 3 + 1]);
      d.pose({ joints: {} });
      const w0 = dist2(vArmTop, vArmBot);
      const earBase0 = [pos[vLeftEarBase * 3], pos[vLeftEarBase * 3 + 1]];
      const earTip0 = [pos[vLeftEarTip * 3], pos[vLeftEarTip * 3 + 1]];
      const eye0 = [pos[vLeftEye * 3], pos[vLeftEye * 3 + 1]];

      for (const ang of [0.75, -0.75]) {
        d.pose({ joints: { 'pull:0': ang } });
        const w1 = dist2(vArmTop, vArmBot);
        assert.ok(Math.abs(w1 / w0 - 1) < 0.05, `${tc.label}: pulled arm width drifted ${((w1 / w0 - 1) * 100).toFixed(2)}% at ang=${ang}`);
        assert.ok(Math.hypot(pos[vLeftEarBase * 3] - earBase0[0], pos[vLeftEarBase * 3 + 1] - earBase0[1]) < 1e-3, `${tc.label}: left ear base moved`);
        assert.ok(Math.hypot(pos[vLeftEarTip * 3] - earTip0[0], pos[vLeftEarTip * 3 + 1] - earTip0[1]) < 1e-3, `${tc.label}: left ear tip moved`);
        assert.ok(Math.hypot(pos[vLeftEye * 3] - eye0[0], pos[vLeftEye * 3 + 1] - eye0[1]) < 1e-3, `${tc.label}: left eye moved`);
        const { flippedFrontTris } = measureTriDeform(d.body, pw);
        assert.ok(flippedFrontTris <= 10, `${tc.label}: too many flipped front tris (${flippedFrontTris}) at ang=${ang}`);

        const skel = d.getSkeleton().find((s) => s.id === 'pull:0');
        assert.ok(skel, `${tc.label}: missing pull:0 skeleton entry`);
        const skelGap = Math.hypot(pos[vArmTip * 3] - skel.tip[0], pos[vArmTip * 3 + 1] - skel.tip[1]);
        assert.ok(skelGap < 0.03, `${tc.label}: pull:0 skeleton tip gap ${skelGap.toFixed(4)} too large`);
      }
      d.dispose();
    }
  });

  it('rotates an arched pulled arm without mid-arm kink, frozen shoulder hump, or flipped triangles', () => {
    const catOps = sketchToActorOps([STARTER_CAT_SKETCH], { color: 'tomato', height: 1.4 });
    const armPath = [[-0.45, 0.72], [-0.62, 0.80], [-0.82, 0.88], [-0.95, 0.86]];
    const d = doodle([{ points: catOps[0].stroke, color: 0xdb3f28 }], { seed: 46, eyes: true });
    d.pull(armPath, true);
    d.setBones(STARTER_CAT_BONES);

    const p = d.pulls[0];
    const pw = d.body.pullJointWeights[0];
    const base = d.body.base;
    const n0 = d.body.mesh.geometry.split.from;
    const [rx, ry] = p.attach, [tx, ty] = p.path.at(-1);
    const dx = tx - rx, dy = ty - ry, L = Math.hypot(dx, dy);
    const ux = dx / L, uy = dy / L;
    let midSum = 0, midCnt = 0;
    for (let i = 0; i < n0; i++) {
      const x = base[i * 3], y = base[i * 3 + 1];
      const t = ((x - rx) * ux + (y - ry) * uy) / L;
      const perp = Math.abs((x - rx) * -uy + (y - ry) * ux);
      if (t >= 0.45 && t <= 0.55 && perp < 0.12) { midSum += pw[i]; midCnt++; }
    }
    assert.ok(midCnt > 0, 'expected mid-arm vertices');
    const midAvgW = midSum / midCnt;
    assert.ok(midAvgW > 0.80, `mid-arm average weight ${midAvgW.toFixed(3)} too low (would leave frozen shoulder hump)`);

    const vArmTip = nearestCoarseVert(d.body, -0.95, 0.86);
    const vArmTop = nearestCoarseVert(d.body, -0.95, 0.94);
    const vArmBot = nearestCoarseVert(d.body, -0.95, 0.78);
    const vLeftEarTip = nearestCoarseVert(d.body, -0.536, 1.215);
    const vLeftEye = nearestCoarseVert(d.body, -0.343, 0.984);
    const pos = d.body.mesh.geometry.attributes.position.array;
    const dist2 = (a, b) => Math.hypot(pos[a * 3] - pos[b * 3], pos[a * 3 + 1] - pos[b * 3 + 1]);

    d.pose({ joints: {} });
    const w0 = dist2(vArmTop, vArmBot);
    const earTip0 = [pos[vLeftEarTip * 3], pos[vLeftEarTip * 3 + 1]];
    const eye0 = [pos[vLeftEye * 3], pos[vLeftEye * 3 + 1]];

    for (const ang of [0.85, -0.85]) {
      d.pose({ joints: { 'pull:0': ang } });
      const { maxEdgeStretch, flippedFrontTris } = measureTriDeform(d.body, pw);
      assert.ok(flippedFrontTris <= 2, `arched pulled arm had ${flippedFrontTris} flipped front tris at ang=${ang}`);
      assert.ok(maxEdgeStretch < 2.8, `arched pulled arm maxEdgeStretch ${maxEdgeStretch.toFixed(2)}x too high at ang=${ang}`);
      const w1 = dist2(vArmTop, vArmBot);
      assert.ok(Math.abs(w1 / w0 - 1) < 0.05, `arched pulled arm distal width drifted ${((w1 / w0 - 1) * 100).toFixed(2)}% at ang=${ang}`);
      assert.ok(Math.hypot(pos[vLeftEarTip * 3] - earTip0[0], pos[vLeftEarTip * 3 + 1] - earTip0[1]) < 1e-3, 'left ear tip moved');
      assert.ok(Math.hypot(pos[vLeftEye * 3] - eye0[0], pos[vLeftEye * 3 + 1] - eye0[1]) < 1e-3, 'left eye moved');
      const skel = d.getSkeleton().find((s) => s.id === 'pull:0');
      assert.ok(skel, 'missing pull:0 skeleton entry');
      const skelGap = Math.hypot(pos[vArmTip * 3] - skel.tip[0], pos[vArmTip * 3 + 1] - skel.tip[1]);
      assert.ok(skelGap < 0.03, `pull:0 skeleton tip gap ${skelGap.toFixed(4)} too large`);
    }
    d.dispose();
  });

  it('bends Starter Cat tail, leg-l, and leg-r cleanly with zero flipped front triangles', () => {
    const catOps = sketchToActorOps([STARTER_CAT_SKETCH], { color: 'tomato', height: 1.4 });
    const d = doodle([{ points: catOps[0].stroke, color: 0xdb3f28 }], { seed: 46, eyes: true });
    d.setBones(STARTER_CAT_BONES);
    for (let bi = 0; bi < d.bones.length; bi++) {
      const b = d.bones[bi];
      const bw = d.body.boneWeights[bi];
      for (const ang of [0.85, -0.85]) {
        d.pose({ joints: { [`bone:${b.id}`]: ang } });
        const { flippedFrontTris } = measureTriDeform(d.body, bw);
        assert.equal(flippedFrontTris, 0, `Starter Cat ${b.id} had ${flippedFrontTris} flipped front tris at ang=${ang}`);
      }
    }
    d.dispose();
  });

  it('curls Cat Tail ([0.5, -0.7, 0.6]) and Pulled Left Arm ([0.4, -0.75, 0.5]) into smooth S-curves with glued beads and zero bleed', () => {
    const catOps = sketchToActorOps([STARTER_CAT_SKETCH], { color: 'tomato', height: 1.4 });
    const armPath = [[-0.45, 0.72], [-0.62, 0.80], [-0.82, 0.88], [-0.95, 0.86]];
    const d = doodle([{ points: catOps[0].stroke, color: 0xdb3f28 }], { seed: 46, eyes: true });
    d.pull(armPath, true);
    d.setBones(STARTER_CAT_BONES);

    const pos = d.body.mesh.geometry.attributes.position.array;
    const vLeftEarTip = nearestCoarseVert(d.body, -0.536, 1.215);
    const vLeftEye = nearestCoarseVert(d.body, -0.343, 0.984);
    const vRightEye = nearestCoarseVert(d.body, -0.062, 0.978);
    const vTorso = nearestCoarseVert(d.body, -0.18, 0.65);

    d.pose({ joints: {} });
    const ear0 = [pos[vLeftEarTip * 3], pos[vLeftEarTip * 3 + 1]];
    const lEye0 = [pos[vLeftEye * 3], pos[vLeftEye * 3 + 1]];
    const rEye0 = [pos[vRightEye * 3], pos[vRightEye * 3 + 1]];
    const torso0 = [pos[vTorso * 3], pos[vTorso * 3 + 1]];

    // 1. Cat Tail S-curve
    const tailIdx = d.bones.findIndex((b) => b.id === 'tail');
    const tailRig = d.body.boneRigs[tailIdx];
    assert.equal(tailRig.restNodes.length, 4, 'Cat Tail should have 4 restNodes (3 segments)');
    assert.equal(tailRig.segWeights.length, 3, 'Cat Tail should have 3 segWeights');

    d.pose({ joints: { 'bone:tail': [0.5, -0.7, 0.6] } });
    const tailSkel = d.getSkeleton().find((s) => s.id === 'bone:tail');
    assert.ok(tailSkel && tailSkel.nodes.length === 4, 'tail skeleton must return 4 posed nodes');
    assert.deepEqual(tailSkel.angles, [0.5, -0.7, 0.6]);
    assert.ok(Math.abs(tailSkel.totalAngle - 0.4) < 1e-6);
    for (let m = 1; m < tailRig.restNodes.length; m++) {
      const vBead = nearestCoarseVert(d.body, tailRig.restNodes[m][0], tailRig.restNodes[m][1]);
      const gap = Math.hypot(pos[vBead * 3] - tailSkel.nodes[m][0], pos[vBead * 3 + 1] - tailSkel.nodes[m][1]);
      assert.ok(gap < 0.035, `Cat Tail node[${m}] skelGap ${gap.toFixed(4)} exceeded 0.035`);
    }
    const tailDeform = measureTriDeform(d.body, tailRig.weights);
    assert.ok(tailDeform.flippedFrontTris <= 4, `Cat Tail S-curve had ${tailDeform.flippedFrontTris} flipped front tris`);
    assert.ok(Math.hypot(pos[vLeftEarTip * 3] - ear0[0], pos[vLeftEarTip * 3 + 1] - ear0[1]) < 1e-3, 'tail curl moved left ear');
    assert.ok(Math.hypot(pos[vRightEye * 3] - rEye0[0], pos[vRightEye * 3 + 1] - rEye0[1]) < 1e-3, 'tail curl moved right eye');
    assert.ok(Math.hypot(pos[vTorso * 3] - torso0[0], pos[vTorso * 3 + 1] - torso0[1]) < 1e-3, 'tail curl moved torso');

    // 2. Pulled Left Arm S-curve
    const pullRig = d.body.pullRigs[0];
    assert.equal(pullRig.restNodes.length, 4, 'Pulled Left Arm should have 4 restNodes (3 segments)');
    assert.equal(pullRig.segWeights.length, 3, 'Pulled Left Arm should have 3 segWeights');

    d.pose({ joints: { 'pull:0': [0.4, -0.75, 0.5] } });
    const pullSkel = d.getSkeleton().find((s) => s.id === 'pull:0');
    assert.ok(pullSkel && pullSkel.nodes.length === 4, 'pull:0 skeleton must return 4 posed nodes');
    assert.deepEqual(pullSkel.angles, [0.4, -0.75, 0.5]);
    assert.ok(Math.abs(pullSkel.totalAngle - 0.15) < 1e-6);
    for (let m = 1; m < pullRig.restNodes.length; m++) {
      const vBead = nearestCoarseVert(d.body, pullRig.restNodes[m][0], pullRig.restNodes[m][1]);
      const gap = Math.hypot(pos[vBead * 3] - pullSkel.nodes[m][0], pos[vBead * 3 + 1] - pullSkel.nodes[m][1]);
      assert.ok(gap < 0.035, `Pulled Left Arm node[${m}] skelGap ${gap.toFixed(4)} exceeded 0.035`);
    }
    const pullDeform = measureTriDeform(d.body, pullRig.weights);
    assert.ok(pullDeform.flippedFrontTris <= 4, `Pulled Left Arm S-curve had ${pullDeform.flippedFrontTris} flipped front tris`);
    assert.ok(Math.hypot(pos[vLeftEarTip * 3] - ear0[0], pos[vLeftEarTip * 3 + 1] - ear0[1]) < 1e-3, 'arm curl moved left ear');
    assert.ok(Math.hypot(pos[vLeftEye * 3] - lEye0[0], pos[vLeftEye * 3 + 1] - lEye0[1]) < 1e-3, 'arm curl moved left eye');
    d.dispose();
  });

  it('bends pure mid-limb elbow ([0, 0.85, 0]) while keeping upper arm (t < 0.25) nearly stationary', () => {
    const catOps = sketchToActorOps([STARTER_CAT_SKETCH], { color: 'tomato', height: 1.4 });
    const armPath = [[-0.45, 0.72], [-0.62, 0.80], [-0.82, 0.88], [-0.95, 0.86]];
    const d = doodle([{ points: catOps[0].stroke, color: 0xdb3f28 }], { seed: 46, eyes: true });
    d.pull(armPath, true);
    d.setBones(STARTER_CAT_BONES);

    const pos = d.body.mesh.geometry.attributes.position.array;
    const base = d.body.base;
    const n0 = d.body.mesh.geometry.split.from;
    const pullRig = d.body.pullRigs[0];

    d.pose({ joints: {} });
    const restPos = pos.slice();

    d.pose({ joints: { 'pull:0': [0, 0.85, 0] } });
    const [rx, ry] = pullRig.restNodes[0];
    const [tx, ty] = pullRig.restNodes.at(-1);
    const dx = tx - rx, dy = ty - ry, L = Math.hypot(dx, dy);
    const ux = dx / L, uy = dy / L;

    let upperMax = 0, upperSum = 0, upperCnt = 0;
    let distalSum = 0, distalCnt = 0;
    for (let i = 0; i < n0; i++) {
      if (pullRig.weights[i] < 0.2) continue;
      const t = ((base[i * 3] - rx) * ux + (base[i * 3 + 1] - ry) * uy) / L;
      const move = Math.hypot(pos[i * 3] - restPos[i * 3], pos[i * 3 + 1] - restPos[i * 3 + 1]);
      if (t > 0.02 && t < 0.25) { upperMax = Math.max(upperMax, move); upperSum += move; upperCnt++; }
      if (t > 0.65) { distalSum += move; distalCnt++; }
    }
    assert.ok(upperCnt > 10 && distalCnt > 10, 'expected upper-arm and distal vertices');
    const upperAvg = upperSum / upperCnt;
    const distalAvg = distalSum / distalCnt;
    assert.ok(upperAvg < 0.015 && upperMax < 0.03, `upper arm moved too much on pure elbow bend (avg=${upperAvg.toFixed(4)}, max=${upperMax.toFixed(4)})`);
    assert.ok(distalAvg > 0.14, `forearm+hand barely moved on pure elbow bend (avg=${distalAvg.toFixed(4)})`);

    const skel = d.getSkeleton().find((s) => s.id === 'pull:0');
    for (let m = 1; m < pullRig.restNodes.length; m++) {
      const vBead = nearestCoarseVert(d.body, pullRig.restNodes[m][0], pullRig.restNodes[m][1]);
      const gap = Math.hypot(pos[vBead * 3] - skel.nodes[m][0], pos[vBead * 3 + 1] - skel.nodes[m][1]);
      assert.ok(gap < 0.035, `elbow bend node[${m}] skelGap ${gap.toFixed(4)} exceeded 0.035`);
    }
    const { flippedFrontTris } = measureTriDeform(d.body, pullRig.weights);
    assert.ok(flippedFrontTris <= 4, `pure elbow bend had ${flippedFrontTris} flipped front tris`);
    d.dispose();
  });

  it('preserves exact scalar backward compatibility (0.85 === [0.85, 0, 0]) and supports curved b.points + drawn coils', () => {
    const catOps = sketchToActorOps([STARTER_CAT_SKETCH], { color: 'tomato', height: 1.4 });
    const d = doodle([{ points: catOps[0].stroke, color: 0xdb3f28 }], { seed: 46, eyes: true });
    d.setBones(STARTER_CAT_BONES);

    d.pose({ joints: { 'bone:tail': 0.85 } });
    const posScalar = d.body.mesh.geometry.attributes.position.array.slice();
    const skelScalar = d.getSkeleton().find((s) => s.id === 'bone:tail');

    d.pose({ joints: { 'bone:tail': [0.85, 0, 0] } });
    const posArray = d.body.mesh.geometry.attributes.position.array.slice();
    const skelArray = d.getSkeleton().find((s) => s.id === 'bone:tail');

    let maxDiff = 0;
    for (let i = 0; i < posScalar.length; i++) maxDiff = Math.max(maxDiff, Math.abs(posScalar[i] - posArray[i]));
    assert.equal(maxDiff, 0, `scalar 0.85 and [0.85, 0, 0] differed by ${maxDiff}`);
    assert.deepEqual(skelScalar.nodes, skelArray.nodes);
    assert.deepEqual(skelScalar.angles, skelArray.angles);

    // Custom curved wire via b.points syncs root/tip and builds 5 restNodes
    const customPts = [[0.25, 0.54], [0.34, 0.59], [0.43, 0.67], [0.50, 0.78], [0.54, 0.90]];
    d.setBones([{ id: 'curvy', name: 'Curvy Tail', points: customPts }]);
    assert.deepEqual(d.bones[0].root, [0.25, 0.54]);
    assert.deepEqual(d.bones[0].tip, [0.54, 0.90]);
    assert.equal(d.body.boneRigs[0].restNodes.length, 5);
    d.pose({ joints: { 'bone:curvy': [0.3, -0.5, 0.4, -0.4] } });
    const curvySkel = d.getSkeleton().find((s) => s.id === 'bone:curvy');
    assert.equal(curvySkel.nodes.length, 5);
    assert.equal(measureTriDeform(d.body, d.body.boneRigs[0].weights).flippedFrontTris, 0);

    // Drawn separate coil (piece:1) gets multi-node wireNodes and bends cleanly
    d.add({ points: [[-0.45, 0.65], [-0.65, 0.72], [-0.85, 0.78], [-1.05, 0.72]], color: 0x3b84cc, local: true });
    const coilPiece = d.pieces[1];
    assert.ok(Array.isArray(coilPiece.wireNodes) && coilPiece.wireNodes.length >= 3, 'drawn coil should expose wireNodes');
    d.pose({ joints: { 'piece:1': [0.4, -0.7, 0.5] } });
    const coilSkel = d.getSkeleton().find((s) => s.id === 'piece:1');
    assert.ok(coilSkel && coilSkel.nodes.length === coilPiece.wireNodes.length);
    const coilPos = coilPiece.mesh.geometry.attributes.position.array;
    for (let m = 1; m < coilSkel.restNodes.length; m++) {
      const vBead = nearestCoarseVert(coilPiece, coilSkel.restNodes[m][0], coilSkel.restNodes[m][1]);
      const gap = Math.hypot(coilPos[vBead * 3] - coilSkel.nodes[m][0], coilPos[vBead * 3 + 1] - coilSkel.nodes[m][1]);
      assert.ok(gap < 0.035, `drawn coil node[${m}] skelGap ${gap.toFixed(4)} exceeded 0.035`);
    }
    assert.equal(measureTriDeform(coilPiece, coilPiece.wireRig.segWeights[0]).flippedFrontTris, 0);

    // Spine and head keep nodes: [root, tip] and angles: [angle]
    const spine = d.getSkeleton().find((s) => s.id === 'spine');
    const head = d.getSkeleton().find((s) => s.id === 'head');
    assert.equal(spine.nodes.length, 2);
    assert.equal(spine.angles.length, 1);
    assert.equal(head.nodes.length, 2);
    assert.equal(head.angles.length, 1);
    d.dispose();
  });
});
