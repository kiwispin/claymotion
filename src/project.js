import {
  createActor,
  createDefaultPose,
  createDefaultStage,
  createFrame,
  makeId
} from './models.js';

export const PROJECT_FORMAT_VERSION = 1;
export const MAX_PROJECT_FILE_BYTES = 25 * 1024 * 1024;
export const MAX_BACKGROUND_DATA_LENGTH = 8 * 1024 * 1024;
export const MAX_ACTORS = 24;
export const MAX_FRAMES = 1200;

export function normalizeProject(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('This file is not a valid ClayMotion project.');
  }
  const version = Number(raw.version ?? 1);
  if (!Number.isFinite(version) || version < 1 || version > PROJECT_FORMAT_VERSION) {
    throw new Error(`Unsupported ClayMotion project version (${raw.version}).`);
  }
  const name = String(raw.name || 'Untitled Clay Film').trim().slice(0, 80) || 'Untitled Clay Film';
  const stage = createDefaultStage(raw.stage || {});
  if (stage.backgroundImage && stage.backgroundImage.length > MAX_BACKGROUND_DATA_LENGTH) {
    throw new Error('The background image in this project is too large.');
  }

  if (!Array.isArray(raw.cast)) {
    throw new Error('Project is missing its cast list.');
  }
  if (raw.cast.length > MAX_ACTORS) {
    throw new Error(`Too many puppets in this project (maximum ${MAX_ACTORS}).`);
  }
  const seenIds = new Set();
  const cast = raw.cast.map((actorRaw, i) => {
    const id = typeof actorRaw?.id === 'string' && actorRaw.id.trim()
      ? actorRaw.id.trim()
      : makeId(`actor-${i + 1}`);
    if (seenIds.has(id)) {
      throw new Error(`Duplicate puppet id "${id}" in project.`);
    }
    seenIds.add(id);
    return createActor({ ...actorRaw, id });
  });

  if (!Array.isArray(raw.frames) || raw.frames.length === 0) {
    throw new Error('Project must contain at least one frame.');
  }
  if (raw.frames.length > MAX_FRAMES) {
    throw new Error(`Too many frames in this project (maximum ${MAX_FRAMES}).`);
  }

  const frames = raw.frames.map((frameRaw, i) => {
    const poses = {};
    for (const actor of cast) {
      const pose = createDefaultPose(frameRaw?.poses?.[actor.id] || {});
      if (!pose.parentId || pose.parentId === actor.id || !seenIds.has(pose.parentId)) {
        pose.parentId = null;
      }
      poses[actor.id] = pose;
    }
    return createFrame({
      id: typeof frameRaw?.id === 'string' && frameRaw.id.trim() ? frameRaw.id.trim() : makeId(`frame-${i + 1}`),
      hold: frameRaw?.hold ?? 1,
      ease: frameRaw?.ease ?? 'even',
      curve: frameRaw?.curve ?? 'straight',
      poses,
      behindStrokes: frameRaw?.behindStrokes || [],
      camera: frameRaw?.camera,
      setId: frameRaw?.setId ?? null,
      lightPreset: frameRaw?.lightPreset ?? null,
      sound: frameRaw?.sound ?? '',
      captions: frameRaw?.captions || []
    });
  });

  return {
    version: PROJECT_FORMAT_VERSION,
    name,
    stage,
    cast,
    frames
  };
}

export function serializeProjectJson(project) {
  const clean = normalizeProject(project);
  return JSON.stringify(clean);
}

export function cloneProject(project) {
  return JSON.parse(serializeProjectJson(project));
}
