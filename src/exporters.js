import * as gifencNs from 'gifenc';
import { createStoredZip } from './project-package.js';
import { Muxer, ArrayBufferTarget } from './clay/vendor/mp4-muxer.js';
import { renderOfflineSoundtrack } from './clay/sound.js';

const gifencFallback = gifencNs?.default && typeof gifencNs.default === 'object' ? gifencNs.default : null;
const gifenc = {
  GIFEncoder: gifencNs?.GIFEncoder || gifencFallback?.GIFEncoder || (typeof gifencNs?.default === 'function' ? gifencNs.default : null),
  quantize: gifencNs?.quantize || gifencFallback?.quantize || null,
  applyPalette: gifencNs?.applyPalette || gifencFallback?.applyPalette || null
};

export function createGifSchedules({ fps, delays, smooth }) {
  const safeFps = Math.max(1, Number(fps) || 12);
  let intendedMs = 0;
  let encodedUnits = 0;
  return delays.map((multiplier) => {
    const hold = Math.max(1, Number(multiplier) || 1);
    intendedMs += (1000 / safeFps) * hold;
    // GIF delays are stored in centiseconds (10ms). Browsers clamp <=10ms to 100ms, so floor at 2 (20ms).
    const units = Math.max(2, Math.round(intendedMs / 10) - encodedUnits);
    encodedUnits += units;
    const steps = smooth ? Math.max(1, Math.floor(units / 2)) : 1;
    const base = Math.floor(units / steps);
    const remainder = units % steps;
    return Array.from({ length: steps }, (_, i) => (base + (i < remainder ? 1 : 0)) * 10);
  });
}

export function buildExportTimeline(project, { targetFps = null } = {}) {
  const frames = project.frames || [];
  const baseFps = Math.max(1, Number(project.stage?.fps) || 12);
  const tween = Boolean(project.stage?.tween);
  const outFps = targetFps || (tween ? Math.max(baseFps, 24) : baseFps);
  const subPerBeat = tween ? Math.max(1, Math.round(outFps / baseFps)) : 1;
  const schedule = [];

  for (let i = 0; i < frames.length; i++) {
    const hold = Math.max(1, Math.round(Number(frames[i].hold) || 1));
    const hasNext = i < frames.length - 1 || Boolean(project.stage?.loop && frames.length > 1);
    const nextIndex = i < frames.length - 1 ? i + 1 : 0;

    if (tween && hasNext) {
      const totalSteps = hold * subPerBeat;
      for (let s = 0; s < totalSteps; s++) {
        schedule.push({
          frameIndex: i,
          nextIndex,
          tweenT: s / totalSteps,
          durationMs: (1000 / baseFps) * (hold / totalSteps)
        });
      }
    } else {
      const totalSteps = targetFps ? hold * subPerBeat : hold;
      const stepMs = (1000 / baseFps) * (hold / totalSteps);
      for (let s = 0; s < totalSteps; s++) {
        schedule.push({
          frameIndex: i,
          nextIndex: i,
          tweenT: 0,
          durationMs: stepMs
        });
      }
    }
  }

  return { fps: outFps, schedule };
}

export function pickWebmMimeType(MediaRecorderClass = globalThis.MediaRecorder) {
  if (!MediaRecorderClass) return '';
  const candidates = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];
  return candidates.find((type) => !MediaRecorderClass.isTypeSupported || MediaRecorderClass.isTypeSupported(type)) || '';
}

const breathe = () => new Promise((r) => setTimeout(r, 0));

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

function safeFileStem(name) {
  return String(name || 'claymotion')
    .trim()
    .replace(/[<>:"/\\|?*\x00-\x1f]+/g, '-')
    .replace(/\s+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60) || 'claymotion';
}

export function exportPNG(engine, project, frameIndex) {
  const canvas = engine.renderExportFrame(project, frameIndex, { nextIndex: frameIndex, tweenT: 0 });
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (!blob) {
        reject(new Error('Could not encode PNG image.'));
        return;
      }
      const num = String(frameIndex + 1).padStart(3, '0');
      downloadBlob(blob, `${safeFileStem(project.name)}-frame-${num}.png`);
      resolve({ blob });
    }, 'image/png');
  });
}

export async function exportPngZip(engine, project, { onProgress = () => {} } = {}) {
  const files = [];
  const total = project.frames.length;
  for (let i = 0; i < total; i++) {
    const canvas = engine.renderExportFrame(project, i, { nextIndex: i, tweenT: 0 });
    const blob = await new Promise((resolve, reject) => {
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('PNG frame encoding failed.'))), 'image/png');
    });
    const name = `frame-${String(i + 1).padStart(3, '0')}.png`;
    files.push({ name, data: new Uint8Array(await blob.arrayBuffer()) });
    onProgress((i + 1) / total, `Rendering PNG ${i + 1} of ${total}…`);
    await breathe();
  }
  const zipBlob = await createStoredZip(files);
  downloadBlob(zipBlob, `${safeFileStem(project.name)}-frames.zip`);
  return { blob: zipBlob, count: total };
}

export async function exportGIF(engine, project, { maxWidth = 640, onProgress = () => {} } = {}) {
  const { GIFEncoder, quantize, applyPalette } = gifenc;
  if (!GIFEncoder || !quantize || !applyPalette) {
    throw new Error('GIF encoder is unavailable.');
  }

  const baseW = project.stage.width;
  const baseH = project.stage.height;
  const scale = baseW > maxWidth ? maxWidth / baseW : 1;
  const width = Math.max(16, Math.round(baseW * scale));
  const height = Math.max(16, Math.round(baseH * scale));

  const workCanvas = document.createElement('canvas');
  workCanvas.width = width;
  workCanvas.height = height;
  const ctx = workCanvas.getContext('2d', { willReadFrequently: true });

  const tween = Boolean(project.stage.tween);
  const fps = Math.max(1, Number(project.stage.fps) || 12);
  const delays = project.frames.map((f) => Math.max(1, Number(f.hold) || 1));
  const schedules = createGifSchedules({ fps, delays, smooth: tween });
  const totalOut = schedules.reduce((sum, s) => sum + s.length, 0);

  const gif = GIFEncoder();
  let done = 0;

  for (let i = 0; i < project.frames.length; i++) {
    const stepDelays = schedules[i];
    const hasNext = i < project.frames.length - 1 || Boolean(project.stage.loop && project.frames.length > 1);
    const nextIndex = i < project.frames.length - 1 ? i + 1 : 0;

    for (let s = 0; s < stepDelays.length; s++) {
      const tweenT = tween && hasNext ? s / stepDelays.length : 0;
      const src = engine.renderExportFrame(project, i, { nextIndex: tween && hasNext ? nextIndex : i, tweenT });
      ctx.drawImage(src, 0, 0, width, height);
      const imageData = ctx.getImageData(0, 0, width, height);
      const palette = quantize(imageData.data, 256);
      const index = applyPalette(imageData.data, palette);
      gif.writeFrame(index, width, height, {
        palette,
        delay: stepDelays[s],
        repeat: project.stage.loop ? 0 : -1
      });
      done += 1;
      onProgress(done / totalOut, `Encoding GIF frame ${done} of ${totalOut}…`);
      await breathe();
    }
  }

  gif.finish();
  const bytes = gif.bytes();
  const blob = new Blob([bytes], { type: 'image/gif' });
  downloadBlob(blob, `${safeFileStem(project.name)}.gif`);
  return { blob, width, height, frames: totalOut };
}

export async function exportMP4(engine, project, { onProgress = () => {} } = {}) {
  const width = Math.max(16, project.stage.width & ~1);
  const height = Math.max(16, project.stage.height & ~1);
  const { fps, schedule } = buildExportTimeline(project, { targetFps: 24 });

  const config = {
    codec: 'avc1.640028',
    width,
    height,
    bitrate: 3_600_000,
    framerate: fps
  };
  const supported = typeof VideoEncoder === 'function'
    ? (await VideoEncoder.isConfigSupported(config).catch(() => null))?.supported
    : false;

  if (!supported) {
    onProgress(0, 'MP4 (H.264) not supported here — switching to WebM…');
    return exportWebM(engine, project, { onProgress });
  }

  const workCanvas = document.createElement('canvas');
  workCanvas.width = width;
  workCanvas.height = height;
  const ctx = workCanvas.getContext('2d');

  // Record frame sound events once per frame entry boundary (not repeated on tween substeps).
  const soundEvents = [];
  let lastFrameIndex = -1;
  let elapsedSec = 0;
  for (let i = 0; i < schedule.length; i++) {
    const item = schedule[i];
    if (item.frameIndex !== lastFrameIndex) {
      const soundName = project.frames[item.frameIndex]?.sound || '';
      if (soundName) {
        soundEvents.push({ name: soundName, timeSec: elapsedSec });
      }
      lastFrameIndex = item.frameIndex;
    }
    elapsedSec += (Number(item.durationMs) || 0) / 1000;
  }

  const total = schedule.length;
  const totalSeconds = Math.max(elapsedSec, total / fps);
  const audioConfig = {
    codec: 'mp4a.40.2',
    sampleRate: 48000,
    numberOfChannels: 1,
    bitrate: 96000
  };
  let audioBuffer = null;
  if (
    soundEvents.length > 0
    && typeof AudioEncoder === 'function'
    && typeof AudioData === 'function'
  ) {
    const audioSupported = Boolean(
      (await AudioEncoder.isConfigSupported(audioConfig).catch(() => null))?.supported
    );
    if (audioSupported) {
      audioBuffer = await renderOfflineSoundtrack(soundEvents, totalSeconds).catch(() => null);
    }
  }
  const hasAudio = Boolean(audioBuffer);

  const muxerOptions = {
    target: new ArrayBufferTarget(),
    video: { codec: 'avc', width, height, frameRate: fps },
    fastStart: 'in-memory'
  };
  if (hasAudio) {
    muxerOptions.audio = { codec: 'aac', numberOfChannels: 1, sampleRate: 48000 };
  }
  const muxer = new Muxer(muxerOptions);

  let encodeError = null;
  const encoder = new VideoEncoder({
    output: (chunk, meta) => muxer.addVideoChunk(chunk, meta),
    error: (err) => { encodeError = err; }
  });
  encoder.configure(config);

  try {
    for (let i = 0; i < total; i++) {
      if (encodeError) throw encodeError;
      const item = schedule[i];
      const src = engine.renderExportFrame(project, item.frameIndex, {
        nextIndex: item.nextIndex,
        tweenT: item.tweenT
      });
      ctx.drawImage(src, 0, 0, width, height);
      const frame = new VideoFrame(workCanvas, {
        timestamp: Math.round((i * 1_000_000) / fps),
        duration: Math.round(1_000_000 / fps)
      });
      encoder.encode(frame, { keyFrame: i % 48 === 0 });
      frame.close();
      onProgress((i + 1) / total, `Encoding MP4 frame ${i + 1} of ${total}…`);
      await breathe();
      while (encoder.encodeQueueSize > 8) {
        await new Promise((r) => setTimeout(r, 10));
      }
    }
    await encoder.flush();
    if (encodeError) throw encodeError;
  } finally {
    if (encoder.state !== 'closed') encoder.close();
  }

  if (hasAudio) {
    let audioError = null;
    const audioEncoder = new AudioEncoder({
      output: (chunk, meta) => muxer.addAudioChunk(chunk, meta),
      error: (err) => { audioError = err; }
    });
    audioEncoder.configure(audioConfig);
    try {
      const samples = audioBuffer.getChannelData(0);
      const sampleRate = audioBuffer.sampleRate || 48000;
      const chunkFrames = 4096;
      for (let offset = 0; offset < samples.length; offset += chunkFrames) {
        if (audioError) throw audioError;
        const count = Math.min(chunkFrames, samples.length - offset);
        const data = new Float32Array(count);
        data.set(samples.subarray(offset, offset + count));
        const audioData = new AudioData({
          format: 'f32-planar',
          sampleRate,
          numberOfFrames: count,
          numberOfChannels: 1,
          timestamp: Math.round((offset / sampleRate) * 1_000_000),
          data
        });
        audioEncoder.encode(audioData);
        audioData.close();
      }
      await audioEncoder.flush();
      if (audioError) throw audioError;
    } finally {
      if (audioEncoder.state !== 'closed') audioEncoder.close();
    }
  }

  muxer.finalize();
  const blob = new Blob([muxer.target.buffer], { type: 'video/mp4' });
  downloadBlob(blob, `${safeFileStem(project.name)}.mp4`);
  return { blob, ext: 'mp4', width, height, frames: total };
}

export async function exportWebM(engine, project, { onProgress = () => {} } = {}) {
  const mimeType = pickWebmMimeType();
  if (!mimeType) {
    throw new Error('This browser cannot record video. Try GIF or PNG Sequence instead.');
  }

  const width = Math.max(16, project.stage.width & ~1);
  const height = Math.max(16, project.stage.height & ~1);
  const { fps, schedule } = buildExportTimeline(project, { targetFps: 24 });

  const workCanvas = document.createElement('canvas');
  workCanvas.width = width;
  workCanvas.height = height;
  const ctx = workCanvas.getContext('2d');

  const stream = workCanvas.captureStream(fps);
  const recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 6_000_000 });
  const chunks = [];
  recorder.ondataavailable = (e) => {
    if (e.data && e.data.size > 0) chunks.push(e.data);
  };
  const donePromise = new Promise((resolve) => {
    recorder.onstop = resolve;
  });

  const first = schedule[0];
  if (first) {
    const src = engine.renderExportFrame(project, first.frameIndex, {
      nextIndex: first.nextIndex,
      tweenT: first.tweenT
    });
    ctx.drawImage(src, 0, 0, width, height);
  }

  recorder.start();
  const startTime = performance.now();
  const frameMs = 1000 / fps;
  try {
    for (let i = 0; i < schedule.length; i++) {
      const item = schedule[i];
      const src = engine.renderExportFrame(project, item.frameIndex, {
        nextIndex: item.nextIndex,
        tweenT: item.tweenT
      });
      ctx.drawImage(src, 0, 0, width, height);
      onProgress((i + 1) / schedule.length, `Recording WebM frame ${i + 1} of ${schedule.length}…`);
      const targetAt = startTime + (i + 1) * frameMs;
      await new Promise((r) => setTimeout(r, Math.max(0, targetAt - performance.now())));
    }
  } finally {
    recorder.stop();
  }
  await donePromise;
  const blob = new Blob(chunks, { type: mimeType.split(';')[0] });
  downloadBlob(blob, `${safeFileStem(project.name)}.webm`);
  return { blob, ext: 'webm', width, height, frames: schedule.length };
}
