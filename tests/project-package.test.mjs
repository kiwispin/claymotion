import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  crc32,
  isZipBytes,
  isClmFileName,
  createStoredZip,
  packageProjectBytes,
  parseProjectBytes
} from '../src/project-package.js';
import {
  createStarterProject,
  createActor,
  createFrame,
  createDefaultPose,
  cloneCaption
} from '../src/models.js';
import { normalizeProject } from '../src/project.js';

// Minimal 1x1 red PNG as base64 data URL
const TINY_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

function readZipCentralEntries(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const eocdOffset = bytes.length - 22;
  assert.equal(view.getUint32(eocdOffset, true), 0x06054b50, 'EOCD signature');
  const count = view.getUint16(eocdOffset + 10, true);
  const centralSize = view.getUint32(eocdOffset + 12, true);
  const centralOffset = view.getUint32(eocdOffset + 16, true);
  const decoder = new TextDecoder();
  const entries = [];
  let cursor = centralOffset;
  for (let i = 0; i < count; i++) {
    assert.equal(view.getUint32(cursor, true), 0x02014b50, 'central header signature');
    const method = view.getUint16(cursor + 10, true);
    const crc = view.getUint32(cursor + 16, true);
    const compSize = view.getUint32(cursor + 20, true);
    const uncompSize = view.getUint32(cursor + 24, true);
    const nameLen = view.getUint16(cursor + 28, true);
    const extraLen = view.getUint16(cursor + 30, true);
    const commentLen = view.getUint16(cursor + 32, true);
    const localOffset = view.getUint32(cursor + 42, true);
    const name = decoder.decode(bytes.subarray(cursor + 46, cursor + 46 + nameLen));
    assert.equal(view.getUint32(localOffset, true), 0x04034b50, 'local header signature');
    const localNameLen = view.getUint16(localOffset + 26, true);
    const localExtraLen = view.getUint16(localOffset + 28, true);
    const dataOffset = localOffset + 30 + localNameLen + localExtraLen;
    entries.push({
      name,
      method,
      crc,
      crcOffsetInCentral: cursor + 16,
      compSize,
      uncompSize,
      dataOffset,
      data: bytes.subarray(dataOffset, dataOffset + compSize)
    });
    cursor += 46 + nameLen + extraLen + commentLen;
  }
  assert.equal(cursor, centralOffset + centralSize);
  return entries;
}

describe('project-package (.clm ZIP)', () => {
  it('detects ZIP magic bytes and .clm file extensions', () => {
    assert.equal(isZipBytes(new Uint8Array([0x50, 0x4b, 0x03, 0x04])), true);
    assert.equal(isZipBytes(new Uint8Array([0x7b, 0x22, 0x76, 0x22])), false);
    assert.equal(isZipBytes(null), false);
    assert.equal(isClmFileName('my-film.clm'), true);
    assert.equal(isClmFileName('MY-FILM.CLM'), true);
    assert.equal(isClmFileName('my-film.json'), false);
  });

  it('round-trips a project without a background image', async () => {
    const project = createStarterProject();
    project.name = 'Classroom Cat Film';
    project.stage.setId = 'pond';
    project.stage.fps = 10;
    project.stage.backgroundImage = null;

    const packed = await packageProjectBytes(project);
    assert.equal(isZipBytes(packed), true);

    const entries = readZipCentralEntries(packed);
    assert.deepEqual(entries.map((e) => e.name), ['project.json']);

    const restored = await parseProjectBytes(packed);
    assert.equal(restored.version, 1);
    assert.equal(restored.name, 'Classroom Cat Film');
    assert.equal(restored.stage.setId, 'pond');
    assert.equal(restored.stage.fps, 10);
    assert.equal(restored.stage.backgroundImage, null);
    assert.equal(restored.cast.length, 1);
    assert.equal(restored.cast[0].name, 'Clay Cat');
    assert.equal(restored.frames.length, 1);
  });

  it('round-trips a project WITH a PNG background image packed at media/background.png', async () => {
    const project = createStarterProject();
    project.name = 'Painted Backdrop';
    project.stage.backgroundImage = TINY_PNG_DATA_URL;

    const packed = await packageProjectBytes(project);
    const entries = readZipCentralEntries(packed);
    const names = entries.map((e) => e.name);
    assert.deepEqual(names, ['project.json', 'media/background.png']);

    const bgEntry = entries.find((e) => e.name === 'media/background.png');
    assert.equal(bgEntry.method, 0);
    const expectedPngBytes = new Uint8Array(
      Buffer.from(TINY_PNG_DATA_URL.split(',')[1], 'base64')
    );
    assert.deepEqual(bgEntry.data, expectedPngBytes);
    assert.equal(bgEntry.crc, crc32(expectedPngBytes));

    const restored = await parseProjectBytes(packed);
    assert.equal(restored.name, 'Painted Backdrop');
    assert.equal(restored.stage.backgroundImage, TINY_PNG_DATA_URL);
  });

  it('falls back to parsing raw JSON bytes', async () => {
    const project = createStarterProject();
    project.name = 'Legacy Raw JSON';
    const raw = new TextEncoder().encode(JSON.stringify(project));
    assert.equal(isZipBytes(raw), false);

    const restored = await parseProjectBytes(raw);
    assert.equal(restored.name, 'Legacy Raw JSON');
    assert.equal(restored.cast.length, 1);
  });

  it('rejects malformed JSON bytes', async () => {
    const bad = new TextEncoder().encode('{ not valid json');
    await assert.rejects(() => parseProjectBytes(bad), /not valid JSON/i);
  });

  it('rejects a .clm ZIP archive missing project.json', async () => {
    const blob = await createStoredZip([
      { name: 'readme.txt', data: new TextEncoder().encode('hello') }
    ]);
    const bytes = new Uint8Array(await blob.arrayBuffer());
    await assert.rejects(() => parseProjectBytes(bytes), /missing project\.json/i);
  });

  it('rejects invalid project version inside a .clm ZIP', async () => {
    const futureProject = { ...createStarterProject(), version: 99 };
    const blob = await createStoredZip([
      { name: 'project.json', data: new TextEncoder().encode(JSON.stringify(futureProject)) }
    ]);
    const bytes = new Uint8Array(await blob.arrayBuffer());
    await assert.rejects(() => parseProjectBytes(bytes), /Unsupported ClayMotion project version/i);

    const zeroProject = { ...createStarterProject(), version: 0 };
    const blobZero = await createStoredZip([
      { name: 'project.json', data: new TextEncoder().encode(JSON.stringify(zeroProject)) }
    ]);
    const zeroBytes = new Uint8Array(await blobZero.arrayBuffer());
    await assert.rejects(
      () => parseProjectBytes(zeroBytes),
      /Unsupported ClayMotion project version/i
    );
  });

  it('rejects corrupted CRC on project.json and on stored media/background.png', async () => {
    const project = createStarterProject();
    project.stage.backgroundImage = TINY_PNG_DATA_URL;
    const packed = await packageProjectBytes(project);

    // Corrupt central directory CRC for project.json
    const badProjectCrc = packed.slice();
    const projEntry = readZipCentralEntries(badProjectCrc).find((e) => e.name === 'project.json');
    badProjectCrc[projEntry.crcOffsetInCentral] ^= 0xff;
    await assert.rejects(() => parseProjectBytes(badProjectCrc), /corrupted/i);

    // Corrupt a payload byte inside stored media/background.png
    const badBgPayload = packed.slice();
    const bgEntry = readZipCentralEntries(badBgPayload).find((e) => e.name === 'media/background.png');
    badBgPayload[bgEntry.dataOffset] ^= 0x01;
    await assert.rejects(() => parseProjectBytes(badBgPayload), /corrupted/i);
  });

  it('round-trips captions, sound, camera, setId, lightPreset, flipX, and parentId in a .clm ZIP', async () => {
    const project = createStarterProject();
    const prop = createActor({
      id: 'actor-ball',
      name: 'Ball',
      seed: 9,
      scale: 0.8,
      eyes: false,
      ops: [{ stroke: [[0, 0], [0.5, 0], [0.5, 0.5], [0, 0]], color: 'coral', width: 1 }]
    });
    project.cast.push(prop);
    project.frames = [
      createFrame({
        id: 'f1',
        hold: 2,
        ease: 'inout',
        curve: 'curved',
        camera: { zoom: 1.6, panX: -0.4, panY: 0.25 },
        setId: 'pond',
        lightPreset: 'morning',
        sound: 'boing',
        captions: [
          cloneCaption({
            id: 'cap-1',
            text: 'Watch this jump!',
            x: 0.35,
            y: 0.18,
            style: 'shout',
            tailDir: 'right',
            color: '#fef08a',
            textColor: '#1d2125',
            fontSize: 24
          }),
          cloneCaption({
            id: 'cap-2',
            text: 'Scene 2',
            x: 0.5,
            y: 0.85,
            style: 'caption',
            tailDir: 'none',
            color: '#1d2125',
            textColor: '#ffffff',
            fontSize: 18
          })
        ],
        poses: {
          'actor-cat': createDefaultPose({ x: 0.5, y: 0.2, flipX: true, parentId: null }),
          'actor-ball': createDefaultPose({ x: 0.2, y: 0.8, flipX: false, parentId: 'actor-cat' })
        }
      })
    ];

    const packed = await packageProjectBytes(project);
    const restored = await parseProjectBytes(packed);
    const rf = restored.frames[0];

    assert.deepEqual(rf.camera, { zoom: 1.6, panX: -0.4, panY: 0.25 });
    assert.equal(rf.setId, 'pond');
    assert.equal(rf.lightPreset, 'morning');
    assert.equal(rf.sound, 'boing');
    assert.equal(rf.captions.length, 2);
    assert.deepEqual(rf.captions[0], {
      id: 'cap-1',
      text: 'Watch this jump!',
      x: 0.35,
      y: 0.18,
      style: 'shout',
      tailDir: 'right',
      color: '#fef08a',
      textColor: '#1d2125',
      fontSize: 24
    });
    assert.deepEqual(rf.captions[1], {
      id: 'cap-2',
      text: 'Scene 2',
      x: 0.5,
      y: 0.85,
      style: 'caption',
      tailDir: 'none',
      color: '#1d2125',
      textColor: '#ffffff',
      fontSize: 18
    });
    assert.equal(rf.poses['actor-cat'].flipX, true);
    assert.equal(rf.poses['actor-cat'].parentId, null);
    assert.equal(rf.poses['actor-ball'].flipX, false);
    assert.equal(rf.poses['actor-ball'].parentId, 'actor-cat');
  });

  it('backward-compatibly normalizes older v1 JSON lacking Tier 1-3 fields', async () => {
    const legacyV1 = {
      version: 1,
      name: 'Old Classroom Film',
      stage: {
        width: 960,
        height: 540,
        fps: 12,
        setId: 'paper',
        lightPreset: 'studio'
      },
      cast: [
        {
          id: 'old-cat',
          name: 'Old Cat',
          seed: 12,
          scale: 1,
          eyes: true,
          ops: [{ stroke: [[0, 0], [0.5, 0.5], [0, 0.5], [0, 0]], color: 'tomato', width: 1 }]
        }
      ],
      frames: [
        {
          id: 'legacy-frame-1',
          hold: 1,
          ease: 'even',
          curve: 'straight',
          poses: {
            'old-cat': {
              visible: true,
              x: 0.25,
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
              swell: 1
            }
          },
          behindStrokes: []
        }
      ]
    };

    const rawBytes = new TextEncoder().encode(JSON.stringify(legacyV1));
    const restoredRaw = await parseProjectBytes(rawBytes);

    const zipBlob = await createStoredZip([{ name: 'project.json', data: rawBytes }]);
    const restoredZip = await parseProjectBytes(new Uint8Array(await zipBlob.arrayBuffer()));

    for (const restored of [restoredRaw, restoredZip]) {
      assert.equal(restored.version, 1);
      assert.equal(restored.name, 'Old Classroom Film');
      const f = restored.frames[0];
      assert.deepEqual(f.camera, { zoom: 1, panX: 0, panY: 0 });
      assert.equal(f.setId, null);
      assert.equal(f.lightPreset, null);
      assert.equal(f.sound, '');
      assert.deepEqual(f.captions, []);
      assert.equal(f.poses['old-cat'].x, 0.25);
      assert.equal(f.poses['old-cat'].flipX, false);
      assert.equal(f.poses['old-cat'].parentId, null);
    }
  });

  it('prunes self-referencing and unknown parentId references during normalizeProject', () => {
    const raw = createStarterProject();
    raw.frames[0].poses['actor-cat'].parentId = 'actor-cat';
    const selfFixed = normalizeProject(raw);
    assert.equal(selfFixed.frames[0].poses['actor-cat'].parentId, null);

    raw.frames[0].poses['actor-cat'].parentId = 'does-not-exist';
    const missingFixed = normalizeProject(raw);
    assert.equal(missingFixed.frames[0].poses['actor-cat'].parentId, null);
  });

  it('round-trips actor.bones and pose.joints in a .clm ZIP and stays backward-compatible with v1 files', async () => {
    const project = createStarterProject();
    project.cast[0].bones.push({
      id: 'ear-l',
      name: 'Left ear',
      root: [-0.45, 1.05],
      tip: [-0.55, 1.24],
      radius: 0.16
    });
    project.frames[0].poses['actor-cat'].joints = {
      'bone:tail': 0.55,
      'bone:leg-l': -0.32,
      'bone:ear-l': 0.18,
      'pull:0': 0.25
    };

    const packed = await packageProjectBytes(project);
    const restored = await parseProjectBytes(packed);
    assert.equal(restored.cast[0].bones.length, 4);
    assert.deepEqual(restored.cast[0].bones[3], {
      id: 'ear-l',
      name: 'Left ear',
      root: [-0.45, 1.05],
      tip: [-0.55, 1.24],
      radius: 0.16
    });
    assert.deepEqual(restored.frames[0].poses['actor-cat'].joints, {
      'bone:tail': 0.55,
      'bone:leg-l': -0.32,
      'bone:ear-l': 0.18,
      'pull:0': 0.25
    });

    // Legacy v1 project lacking actor.bones and pose.joints
    const legacy = {
      version: 1,
      name: 'No Bones v1',
      stage: { width: 960, height: 540, fps: 12 },
      cast: [
        {
          id: 'old-cat',
          name: 'Old Cat',
          seed: 5,
          scale: 1,
          eyes: true,
          ops: [{ stroke: [[0, 0], [0.5, 0], [0.5, 0.5], [0, 0]], color: 'tomato', width: 1 }]
        }
      ],
      frames: [
        {
          id: 'f1',
          hold: 1,
          poses: { 'old-cat': { x: 0.1 } }
        }
      ]
    };
    const legacyBytes = new TextEncoder().encode(JSON.stringify(legacy));
    const parsedLegacy = await parseProjectBytes(legacyBytes);
    assert.deepEqual(parsedLegacy.cast[0].bones, []);
    assert.deepEqual(parsedLegacy.frames[0].poses['old-cat'].joints, {});
    assert.equal(parsedLegacy.frames[0].poses['old-cat'].x, 0.1);
  });

  it('round-trips multi-angle array pose.joints and curved actor.bones[].points in a .clm ZIP', async () => {
    const project = createStarterProject();
    project.cast[0].bones.push({
      id: 'wire-coil',
      name: 'Curved Coil',
      root: [0, 0],
      tip: [0.5, 0.5],
      radius: 0.22,
      points: [[0.1, 0.3], [0.25, 0.55], [0.4, 0.45], [0.55, 0.8]]
    });
    project.frames[0].poses['actor-cat'].joints = {
      'bone:tail': [0.4, -0.7, 0.5],
      'bone:wire-coil': [0.2, 0.5, -0.4, 0.3],
      'bone:leg-l': -0.25
    };

    const packed = await packageProjectBytes(project);
    const restored = await parseProjectBytes(packed);
    const wire = restored.cast[0].bones.find((b) => b.id === 'wire-coil');
    assert.deepEqual(wire, {
      id: 'wire-coil',
      name: 'Curved Coil',
      root: [0.1, 0.3],
      tip: [0.55, 0.8],
      radius: 0.22,
      points: [[0.1, 0.3], [0.25, 0.55], [0.4, 0.45], [0.55, 0.8]]
    });
    assert.deepEqual(restored.frames[0].poses['actor-cat'].joints, {
      'bone:tail': [0.4, -0.7, 0.5],
      'bone:wire-coil': [0.2, 0.5, -0.4, 0.3],
      'bone:leg-l': -0.25
    });
  });
});
