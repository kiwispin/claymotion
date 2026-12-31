import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createGifSchedules, buildExportTimeline } from '../src/exporters.js';
import { createStoredZip, crc32 } from '../src/project-package.js';
import { createStarterProject, createFrame, cloneCaption } from '../src/models.js';

describe('createGifSchedules', () => {
  it('maintains cumulative centisecond timing with zero drift over 24 frames at 12fps and 8fps', () => {
    const sched12 = createGifSchedules({ fps: 12, delays: Array(24).fill(1), smooth: false });
    assert.equal(sched12.length, 24);
    const total12 = sched12.flat().reduce((sum, ms) => sum + ms, 0);
    assert.equal(total12, 2000);
    assert.ok(sched12.flat().every((ms) => ms % 10 === 0 && ms >= 20));

    const sched8 = createGifSchedules({ fps: 8, delays: Array(24).fill(1), smooth: false });
    assert.equal(sched8.length, 24);
    const total8 = sched8.flat().reduce((sum, ms) => sum + ms, 0);
    assert.equal(total8, 3000);
    assert.ok(sched8.flat().every((ms) => ms % 10 === 0 && ms >= 20));
  });

  it('enforces the 20ms minimum delay floor even at very high FPS', () => {
    const sched = createGifSchedules({ fps: 120, delays: [1, 1, 1, 1], smooth: false });
    assert.deepEqual(sched, [[20], [20], [20], [20]]);
  });

  it('subdivides delays into smooth tween steps while preserving exact total timing', () => {
    const sched6 = createGifSchedules({ fps: 6, delays: [1, 2], smooth: true });
    assert.equal(sched6.length, 2);
    // 1 frame at 6fps = 166.67ms -> 170ms -> 8 steps
    assert.equal(sched6[0].length, 8);
    assert.equal(sched6[0].reduce((a, b) => a + b, 0), 170);
    assert.ok(sched6[0].every((ms) => ms >= 20 && ms % 10 === 0));

    // Cumulative: 3 frames at 6fps = 500ms total
    assert.equal(sched6.flat().reduce((a, b) => a + b, 0), 500);
    assert.ok(sched6[1].length >= 16);
    assert.ok(sched6[1].every((ms) => ms >= 20 && ms % 10 === 0));

    const sched12 = createGifSchedules({ fps: 12, delays: [1, 1, 1], smooth: true });
    assert.equal(sched12.flat().reduce((a, b) => a + b, 0), 250);
    assert.ok(sched12.every((group) => group.length >= 4));
  });
});

describe('buildExportTimeline', () => {
  function makeThreeFrameProject({ fps = 12, tween = false, loop = false } = {}) {
    const project = createStarterProject();
    project.stage.fps = fps;
    project.stage.tween = tween;
    project.stage.loop = loop;
    project.frames = [
      createFrame({ id: 'f1', hold: 1, poses: project.frames[0].poses }),
      createFrame({ id: 'f2', hold: 2, poses: project.frames[0].poses }),
      createFrame({ id: 'f3', hold: 1, poses: project.frames[0].poses })
    ];
    return project;
  }

  it('respects frame holds with tween off', () => {
    const project = makeThreeFrameProject({ fps: 12, tween: false, loop: false });
    const { fps, schedule } = buildExportTimeline(project);
    assert.equal(fps, 12);
    assert.equal(schedule.length, 4);
    assert.deepEqual(
      schedule.map((s) => ({ i: s.frameIndex, next: s.nextIndex, t: s.tweenT })),
      [
        { i: 0, next: 0, t: 0 },
        { i: 1, next: 1, t: 0 },
        { i: 1, next: 1, t: 0 },
        { i: 2, next: 2, t: 0 }
      ]
    );
    const totalMs = schedule.reduce((sum, s) => sum + s.durationMs, 0);
    assert.ok(Math.abs(totalMs - (4 * 1000) / 12) < 1e-6);

    const withTargetFps = buildExportTimeline(project, { targetFps: 24 });
    assert.equal(withTargetFps.fps, 24);
    assert.equal(withTargetFps.schedule.length, 4);
  });

  it('tweens between frames and respects loop off vs loop on', () => {
    const noLoop = makeThreeFrameProject({ fps: 12, tween: true, loop: false });
    const resNoLoop = buildExportTimeline(noLoop);
    assert.equal(resNoLoop.fps, 24);
    // subPerBeat = 2 => frame0: 2 steps, frame1 (hold 2): 4 steps, frame2 (no loop): 1 un-tweened hold step
    assert.equal(resNoLoop.schedule.length, 7);
    assert.deepEqual(
      resNoLoop.schedule.slice(0, 2).map((s) => [s.frameIndex, s.nextIndex, s.tweenT]),
      [
        [0, 1, 0],
        [0, 1, 0.5]
      ]
    );
    assert.deepEqual(
      resNoLoop.schedule.slice(2, 6).map((s) => [s.frameIndex, s.nextIndex, s.tweenT]),
      [
        [1, 2, 0],
        [1, 2, 0.25],
        [1, 2, 0.5],
        [1, 2, 0.75]
      ]
    );
    assert.deepEqual(resNoLoop.schedule[6], {
      frameIndex: 2,
      nextIndex: 2,
      tweenT: 0,
      durationMs: 1000 / 12
    });

    const withLoop = makeThreeFrameProject({ fps: 12, tween: true, loop: true });
    const resLoop = buildExportTimeline(withLoop);
    assert.equal(resLoop.fps, 24);
    assert.equal(resLoop.schedule.length, 8);
    assert.deepEqual(
      resLoop.schedule.slice(6).map((s) => [s.frameIndex, s.nextIndex, s.tweenT]),
      [
        [2, 0, 0],
        [2, 0, 0.5]
      ]
    );
    const totalLoopMs = resLoop.schedule.reduce((sum, s) => sum + s.durationMs, 0);
    assert.ok(Math.abs(totalLoopMs - (4 * 1000) / 12) < 1e-6);
  });
});

describe('createStoredZip', () => {
  it('writes valid PK ZIP magic bytes, central directory, and round-trips entries', async () => {
    const fileA = new Uint8Array([0, 1, 2, 3, 250, 251, 252, 253]);
    const fileBText = 'ClayMotion frame data!';
    const fileBBytes = new TextEncoder().encode(fileBText);
    const blob = await createStoredZip(
      [
        { name: 'frame-001.bin', data: fileA },
        { name: 'notes.txt', data: new Blob([fileBBytes], { type: 'text/plain' }) }
      ],
      new Date('2026-06-15T12:30:00Z')
    );

    assert.equal(blob.type, 'application/zip');
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

    // Local file header magic bytes: PK\x03\x04
    assert.equal(view.getUint32(0, true), 0x04034b50);
    assert.equal(bytes[0], 0x50);
    assert.equal(bytes[1], 0x4b);

    // End of central directory header
    const eocd = bytes.length - 22;
    assert.equal(view.getUint32(eocd, true), 0x06054b50);
    assert.equal(view.getUint16(eocd + 8, true), 2);
    assert.equal(view.getUint16(eocd + 10, true), 2);

    const centralOffset = view.getUint32(eocd + 16, true);
    const decoder = new TextDecoder();
    const extracted = [];
    let cursor = centralOffset;

    for (let i = 0; i < 2; i++) {
      assert.equal(view.getUint32(cursor, true), 0x02014b50);
      const method = view.getUint16(cursor + 10, true);
      const crc = view.getUint32(cursor + 16, true);
      const compSize = view.getUint32(cursor + 20, true);
      const uncompSize = view.getUint32(cursor + 24, true);
      const nameLen = view.getUint16(cursor + 28, true);
      const localOffset = view.getUint32(cursor + 42, true);
      const name = decoder.decode(bytes.subarray(cursor + 46, cursor + 46 + nameLen));

      assert.equal(method, 0);
      assert.equal(compSize, uncompSize);
      assert.equal(view.getUint32(localOffset, true), 0x04034b50);
      const localNameLen = view.getUint16(localOffset + 26, true);
      const localExtraLen = view.getUint16(localOffset + 28, true);
      const dataStart = localOffset + 30 + localNameLen + localExtraLen;
      const payload = bytes.subarray(dataStart, dataStart + compSize);
      assert.equal(crc32(payload), crc);
      extracted.push({ name, payload });
      cursor += 46 + nameLen;
    }

    assert.equal(extracted[0].name, 'frame-001.bin');
    assert.deepEqual(extracted[0].payload, fileA);
    assert.equal(extracted[1].name, 'notes.txt');
    assert.equal(decoder.decode(extracted[1].payload), fileBText);
  });
});

describe('buildExportTimeline with Tier 2-3 frame metadata', () => {
  it('tracks distinct frame entry boundaries for sound/camera/captions frames', () => {
    const project = createStarterProject();
    project.stage.fps = 12;
    project.stage.tween = true;
    project.stage.loop = false;
    project.frames = [
      createFrame({
        id: 'f1',
        hold: 1,
        sound: 'plop',
        camera: { zoom: 1.0, panX: 0, panY: 0 },
        setId: 'paper',
        captions: [cloneCaption({ id: 'c1', text: 'Hi!' })],
        poses: project.frames[0].poses
      }),
      createFrame({
        id: 'f2',
        hold: 2,
        sound: 'boing',
        camera: { zoom: 1.6, panX: 0.4, panY: 0.1 },
        setId: 'pond',
        poses: project.frames[0].poses
      })
    ];

    const { fps, schedule } = buildExportTimeline(project);
    assert.equal(fps, 24);
    // f1 (hold 1, tweened at 24/12=2x): 2 steps; f2 (hold 2, last frame un-looped): 2 hold steps
    assert.equal(schedule.length, 4);

    // Simulate exportMP4 sound event recording (once per entering frameIndex)
    const soundEvents = [];
    let lastSoundFrame = -1;
    let timeMs = 0;
    for (const item of schedule) {
      if (item.frameIndex !== lastSoundFrame) {
        lastSoundFrame = item.frameIndex;
        const sound = project.frames[item.frameIndex]?.sound;
        if (sound) soundEvents.push({ name: sound, timeSec: timeMs / 1000 });
      }
      timeMs += item.durationMs;
    }

    assert.equal(soundEvents.length, 2);
    assert.equal(soundEvents[0].name, 'plop');
    assert.equal(soundEvents[0].timeSec, 0);
    assert.equal(soundEvents[1].name, 'boing');
    assert.ok(Math.abs(soundEvents[1].timeSec - 1 / 12) < 1e-6);
  });
});
