import * as pondMod from './clay/scenes/lily-pond.js';
import * as islandMod from './clay/scenes/balloon-hill.js';
import * as wordsMod from './clay/scenes/clay-letters.js';

const CUSTOM_LIGHTS = {
  sunny: [0xfff0cc, 3.1, [3.2, 4.4, 2.8], 0xe8f4ff, 0xd9b88c, 1.35, 0xfff6dc, 1.25, 1.05],
  dramatic: [0xffc896, 3.4, [-4.5, 2.8, 1.5], 0x5d6a99, 0x3b2824, 0.5, 0xff9e7a, 1.9, 0.96]
};

export function resolveLightDef(lightPreset, kit) {
  if (kit?.LIGHTS && lightPreset in kit.LIGHTS) return lightPreset;
  if (lightPreset in CUSTOM_LIGHTS) return CUSTOM_LIGHTS[lightPreset];
  return 'studio';
}

function disposeObjectTree(root) {
  if (!root) return;
  const geos = new Set();
  const mats = new Set();
  const texs = new Set();
  const rts = new Set();
  const lights = new Set();
  const insts = [];

  root.traverse((obj) => {
    if (obj.geometry) geos.add(obj.geometry);
    if (obj.material) {
      if (Array.isArray(obj.material)) {
        for (const m of obj.material) if (m) mats.add(m);
      } else {
        mats.add(obj.material);
      }
    }
    if (obj.isInstancedMesh) insts.push(obj);
    if (obj.isLight) {
      if (obj.shadow?.map) rts.add(obj.shadow.map);
      if (obj.shadow?.mapPass) rts.add(obj.shadow.mapPass);
      lights.add(obj);
    }
  });

  for (const m of mats) {
    for (const v of Object.values(m)) {
      if (v?.isTexture) texs.add(v);
    }
    if (m.uniforms) {
      for (const u of Object.values(m.uniforms)) {
        if (u?.value?.isTexture) texs.add(u.value);
      }
    }
  }

  for (const o of insts) {
    try { o.dispose(); } catch {}
  }
  for (const rt of rts) {
    try { rt.dispose(); } catch {}
  }
  for (const t of texs) {
    try { t.dispose(); } catch {}
  }
  for (const g of geos) {
    try { g.dispose(); } catch {}
  }
  for (const m of mats) {
    try { m.dispose(); } catch {}
  }
  for (const l of lights) {
    try { l.dispose?.(); } catch {}
  }

  root.removeFromParent();
}

function applySkyTint(set, skyColor, lightPreset) {
  const mat = set?.backdrop?.material;
  if (!mat || skyColor == null) return;
  if (lightPreset === 'night') {
    mat.color.set(skyColor).multiplyScalar(0.32);
    if (mat.emissive) {
      mat.emissive.set(0x0d1a33);
      mat.emissiveIntensity = 0.08;
    }
    return;
  }
  mat.color.set(skyColor);
  if (mat.emissive) {
    mat.emissive.set(skyColor);
    mat.emissiveIntensity = 0.08;
  }
}

function hideHostActors(host) {
  if (!host?.star) return;
  if (host.star.group) {
    host.star.group.visible = false;
  }
  if (Array.isArray(host.star.away)) {
    for (const obj of host.star.away) {
      if (obj) obj.visible = false;
    }
  }
}

export function buildSet({
  setId = 'paper',
  wordsText = 'HELLO',
  backdropColor = '#f3ecdf',
  lightPreset = 'studio',
  scene,
  camera,
  aspect = 16 / 9,
  kit,
  THREE
}) {
  const beforeChildren = new Set(scene.children);
  const setGroup = new THREE.Group();
  setGroup.name = `claySetGroup:${setId}`;

  const rawLight = lightPreset || 'studio';
  let set = null;
  let host = null;
  let baseBackdropColor = backdropColor;
  let recastSky = null;
  const baseCamera = {
    pos: new THREE.Vector3(),
    target: new THREE.Vector3(0, 0.85, 0),
    fov: camera?.fov ?? 30
  };
  let refitImpl = () => {};

  function applyFraming(a, opts) {
    kit.frame(camera, a, opts);
    const tall = a < 1;
    const t = (tall && opts.tallTarget) ? opts.tallTarget : (opts.target || [0, 0.85, 0]);
    baseCamera.pos.copy(camera.position);
    baseCamera.target.set(t[0], t[1], t[2]);
    baseCamera.fov = camera.fov;
    camera.updateMatrixWorld();
  }

  try {
    if (setId === 'pond') {
      const meta = pondMod.meta || {};
      recastSky = meta.recast?.sky ?? null;
      baseBackdropColor = recastSky ?? meta.set?.backdrop ?? 0xcfe2ea;
      set = kit.claySet(scene, {
        ...(meta.set || {}),
        backdrop: baseBackdropColor,
        light: resolveLightDef(rawLight, kit)
      });
      host = pondMod.build({ THREE, kit, scene, camera, aspect, set }) || {};
      host.star?.dress?.();
      hideHostActors(host);
      applySkyTint(set, recastSky, rawLight);

      // Wrap pond props so water surface sits right around y = 0 for standing puppets.
      const pondProps = new THREE.Group();
      pondProps.name = 'pondPropsGroup';
      for (const child of [...scene.children]) {
        if (!beforeChildren.has(child) && child !== set.root) {
          scene.remove(child);
          pondProps.add(child);
        }
      }
      pondProps.position.y = -0.12;
      if (set.backdrop) set.backdrop.position.y -= 0.12;
      setGroup.add(pondProps);

      refitImpl = (a) => {
        applyFraming(a, {
          target: [0, 0.82, 0],
          dir: [0, 0.32, 1],
          tallDir: [0, 0.56, 1],
          width: a >= 1 ? 4.6 : 3.4,
          height: a >= 1 ? 2.9 : 3.2,
          fov: 30,
          tallFov: 38
        });
      };
      refitImpl(aspect);
    } else if (setId === 'island') {
      const meta = islandMod.meta || {};
      recastSky = meta.recast?.sky ?? null;
      baseBackdropColor = recastSky ?? meta.set?.backdrop ?? 0x9fd3ea;
      set = kit.claySet(scene, {
        ...(meta.set || {}),
        backdrop: baseBackdropColor,
        light: resolveLightDef(rawLight, kit)
      });
      host = islandMod.build({ THREE, kit, scene, camera, aspect, set }) || {};
      host.star?.dress?.();
      hideHostActors(host);
      applySkyTint(set, recastSky, rawLight);

      // Wrap floating island props in a group so update() animations (balloon, birds) stay aligned
      // when shifted down to place the grassy hilltop at y = 0.
      const propsGroup = new THREE.Group();
      propsGroup.name = 'islandPropsGroup';
      for (const child of [...scene.children]) {
        if (!beforeChildren.has(child) && child !== set.root) {
          scene.remove(child);
          propsGroup.add(child);
        }
      }
      let liftOffset = 0;
      if (host.star?.group) {
        propsGroup.updateMatrixWorld(true);
        const pos = new THREE.Vector3();
        host.star.group.getWorldPosition(pos);
        liftOffset = pos.y;
      }
      if (Math.abs(liftOffset) > 1e-4) {
        propsGroup.position.y = -liftOffset;
        if (set.backdrop) {
          set.backdrop.position.y -= liftOffset;
        }
      }
      setGroup.add(propsGroup);

      refitImpl = (a) => {
        applyFraming(a, {
          target: [0.15, 0.9, 0],
          dir: [0, 0.16, 1],
          tallDir: [0, 0.22, 1],
          width: a >= 1 ? 5.2 : 4.2,
          height: a >= 1 ? 3.2 : 3.6,
          fov: 30,
          tallFov: 38
        });
      };
      refitImpl(aspect);
    } else if (setId === 'words') {
      const meta = wordsMod.meta || {};
      baseBackdropColor = meta.set?.backdrop ?? 0xe6d3bf;
      set = kit.claySet(scene, {
        ...(meta.set || {}),
        backdrop: baseBackdropColor,
        light: resolveLightDef(rawLight, kit)
      });
      const say = String(wordsText ?? 'HELLO').trim() || 'HELLO';
      host = wordsMod.build({ THREE, kit, scene, camera, aspect, say, set }) || {};
      host.star?.dress?.();
      hideHostActors(host);

      const view = host.star?.view || {};
      refitImpl = (a) => {
        applyFraming(a, {
          target: [0, Math.max(0.95, (view.target?.[1] ?? 1.0) * 0.92), 0.1],
          dir: [0, 0.22, 1],
          tallDir: [0, 0.42, 1],
          width: Math.max(4.6, view.width ?? 4.6),
          height: Math.max(3.1, view.height ?? 3.1),
          fov: 30,
          tallFov: 38
        });
      };
      refitImpl(aspect);
    } else {
      set = kit.claySet(scene, {
        backdrop: backdropColor,
        size: 17,
        pool: 0.22,
        lampSize: 0.11,
        shadowSize: 4.5,
        light: resolveLightDef(rawLight, kit)
      });
      refitImpl = (a) => {
        applyFraming(a, {
          target: [0, 0.85, 0],
          dir: [0, 0.18, 1],
          tallDir: [0, 0.28, 1],
          width: a >= 1 ? 4.2 : 3.2,
          height: a >= 1 ? 2.6 : 3.1,
          fov: 30,
          tallFov: 38
        });
      };
      refitImpl(aspect);
    }
  } catch (err) {
    for (const child of [...scene.children]) {
      if (!beforeChildren.has(child)) {
        scene.remove(child);
        setGroup.add(child);
      }
    }
    disposeObjectTree(setGroup);
    throw err;
  }

  for (const child of [...scene.children]) {
    if (!beforeChildren.has(child)) {
      scene.remove(child);
      setGroup.add(child);
    }
  }
  scene.add(setGroup);

  const origSetLight = set.setLight.bind(set);
  let currentLight = rawLight;
  set.setLight = (nextPreset) => {
    currentLight = nextPreset || 'studio';
    origSetLight(resolveLightDef(currentLight, kit));
    if (recastSky != null) {
      applySkyTint(set, recastSky, currentLight);
    }
  };
  set.setBackdrop = (color) => {
    baseBackdropColor = color;
    if (setId === 'paper' && set?.backdrop?.material) {
      set.backdrop.material.color.set(color);
      if (set.backdrop.material.sheenColor) {
        set.backdrop.material.sheenColor.set(color).lerp(new THREE.Color(0xffffff), 0.55);
      }
    }
  };
  set.getLightPreset = () => currentLight;
  set.getBackdropColor = () => baseBackdropColor;

  return {
    set,
    setGroup,
    baseCamera,
    update(t, frame) {
      host?.update?.(t, frame);
    },
    refit(nextAspect) {
      refitImpl(nextAspect);
    },
    dispose() {
      disposeObjectTree(setGroup);
    }
  };
}

export function applyCameraPose(camera, baseCamera, camPose = { zoom: 1, panX: 0, panY: 0 }) {
  if (!camera || !baseCamera) return;
  const rawZoom = Number(camPose?.zoom);
  const zoom = Math.max(0.5, Math.min(2.6, Number.isFinite(rawZoom) && rawZoom > 0 ? rawZoom : 1));
  const panX = Number.isFinite(Number(camPose?.panX)) ? Number(camPose.panX) : 0;
  const panY = Number.isFinite(Number(camPose?.panY)) ? Number(camPose.panY) : 0;

  const basePos = baseCamera.pos;
  const baseTarget = baseCamera.target;
  const baseFov = Number.isFinite(baseCamera.fov) ? baseCamera.fov : 30;
  const nextX = basePos.x + panX;
  const nextY = basePos.y + panY;
  const nextZ = basePos.z;
  const tx = baseTarget.x + panX;
  const ty = baseTarget.y + panY;
  const tz = baseTarget.z;
  const nextFov = Math.max(8, Math.min(75, baseFov / zoom));
  const aspect = camera.aspect;

  const last = camera.userData?.__lastCamPose;
  if (
    last &&
    last.x === nextX &&
    last.y === nextY &&
    last.z === nextZ &&
    last.tx === tx &&
    last.ty === ty &&
    last.tz === tz &&
    last.fov === nextFov &&
    last.aspect === aspect &&
    camera.position.x === nextX &&
    camera.position.y === nextY &&
    camera.position.z === nextZ &&
    camera.fov === nextFov
  ) {
    return;
  }

  camera.position.set(nextX, nextY, nextZ);
  camera.fov = nextFov;
  camera.lookAt(tx, ty, tz);
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld();

  if (last) {
    last.x = nextX; last.y = nextY; last.z = nextZ;
    last.tx = tx; last.ty = ty; last.tz = tz;
    last.fov = nextFov; last.aspect = aspect;
  } else if (camera.userData) {
    camera.userData.__lastCamPose = { x: nextX, y: nextY, z: nextZ, tx, ty, tz, fov: nextFov, aspect };
  }
}

function drawSmoothStroke(ctx, stroke) {
  const pts = stroke?.points;
  if (!Array.isArray(pts) || pts.length === 0) return;

  ctx.save();
  const isEraser = stroke.tool === 'eraser';
  ctx.globalCompositeOperation = isEraser ? 'destination-out' : 'source-over';
  ctx.globalAlpha = isEraser ? 1 : (stroke.opacity ?? 1);
  ctx.strokeStyle = stroke.color || '#2e2b30';
  ctx.fillStyle = stroke.color || '#2e2b30';
  ctx.lineWidth = Math.max(1, stroke.size || 12);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  if (pts.length === 1) {
    ctx.beginPath();
    ctx.arc(pts[0][0], pts[0][1], Math.max(0.5, (stroke.size || 12) / 2), 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    return;
  }

  ctx.beginPath();
  ctx.moveTo(pts[0][0], pts[0][1]);
  if (pts.length === 2) {
    ctx.lineTo(pts[1][0], pts[1][1]);
  } else {
    for (let i = 1; i < pts.length - 1; i++) {
      const mx = (pts[i][0] + pts[i + 1][0]) / 2;
      const my = (pts[i][1] + pts[i + 1][1]) / 2;
      ctx.quadraticCurveTo(pts[i][0], pts[i][1], mx, my);
    }
    const last = pts[pts.length - 1];
    ctx.lineTo(last[0], last[1]);
  }
  ctx.stroke();
  ctx.restore();
}

export function createBehindPlane({ width = 960, height = 540, camera, THREE }) {
  const zPlane = -1.65;
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  const ctx = canvas.getContext('2d');

  // Keep strokes on a separate layer so eraser strokes don't cut holes through an imported background image.
  const strokesCanvas = document.createElement('canvas');
  strokesCanvas.width = canvas.width;
  strokesCanvas.height = canvas.height;
  const strokesCtx = strokesCanvas.getContext('2d');

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = false;

  const geometry = new THREE.PlaneGeometry(1, 1);
  const material = new THREE.MeshBasicMaterial({
    map: texture,
    transparent: true,
    depthWrite: false,
    toneMapped: false
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'clayBehindPlane';
  mesh.visible = false;
  mesh.renderOrder = -1;

  const BEHIND_OVERSCAN = 1.45;
  const scratchDir = new THREE.Vector3();
  let lastKey = null;
  let lastBg = null;
  let lastStrokesRef = null;
  let lastStrokesLen = -1;
  let lastStrokeRef = null;
  let lastStrokePtsLen = -1;
  let lastW = 0;
  let lastH = 0;
  let dirty = true;

  function fitToCamera(cam) {
    if (!cam) return;
    cam.updateMatrixWorld();
    cam.getWorldDirection(scratchDir);
    const dist = Math.abs(scratchDir.z) > 1e-4 ? (zPlane - cam.position.z) / scratchDir.z : 10;
    const clampedDist = Math.max(0.5, Math.abs(dist));
    const vFov = THREE.MathUtils.degToRad(cam.fov);
    const planeH = 2 * clampedDist * Math.tan(vFov / 2);
    const planeW = planeH * cam.aspect;
    const cx = cam.position.x + scratchDir.x * dist;
    const cy = cam.position.y + scratchDir.y * dist;
    mesh.position.set(cx, cy, zPlane);
    mesh.quaternion.copy(cam.quaternion);
    mesh.scale.set(planeW * BEHIND_OVERSCAN, planeH * BEHIND_OVERSCAN, 1);
  }

  function redraw(frame, bgImage, stageW, stageH, { force = false } = {}) {
    const strokes = frame?.behindStrokes || [];
    const hasBg = Boolean(bgImage && (bgImage.complete ? bgImage.naturalWidth > 0 : bgImage.width > 0));
    const hasStrokes = strokes.length > 0;

    if (!hasBg && !hasStrokes) {
      mesh.visible = false;
      lastBg = null;
      lastStrokesRef = null;
      lastStrokesLen = 0;
      lastStrokeRef = null;
      lastStrokePtsLen = 0;
      lastKey = 'empty';
      dirty = false;
      return;
    }

    const w = Math.max(1, Math.round(stageW || canvas.width));
    const h = Math.max(1, Math.round(stageH || canvas.height));
    const tailStroke = hasStrokes ? strokes[strokes.length - 1] : null;
    const tailPtsLen = tailStroke?.points?.length ?? 0;

    if (
      !force &&
      !dirty &&
      lastKey !== 'empty' &&
      lastBg === (hasBg ? bgImage : null) &&
      lastStrokesRef === strokes &&
      lastStrokesLen === strokes.length &&
      lastStrokeRef === tailStroke &&
      lastStrokePtsLen === tailPtsLen &&
      lastW === w &&
      lastH === h
    ) {
      mesh.visible = true;
      return;
    }

    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
      strokesCanvas.width = w;
      strokesCanvas.height = h;
    }

    ctx.clearRect(0, 0, w, h);

    if (hasBg) {
      const iw = bgImage.naturalWidth || bgImage.width;
      const ih = bgImage.naturalHeight || bgImage.height;
      const scale = Math.max(w / iw, h / ih);
      const dw = iw * scale;
      const dh = ih * scale;
      const dx = (w - dw) / 2;
      const dy = (h - dh) / 2;
      ctx.drawImage(bgImage, dx, dy, dw, dh);
    }

    if (hasStrokes) {
      strokesCtx.clearRect(0, 0, w, h);
      for (const stroke of strokes) {
        drawSmoothStroke(strokesCtx, stroke);
      }
      ctx.drawImage(strokesCanvas, 0, 0);
    }

    texture.needsUpdate = true;
    mesh.visible = true;
    lastBg = hasBg ? bgImage : null;
    lastStrokesRef = strokes;
    lastStrokesLen = strokes.length;
    lastStrokeRef = tailStroke;
    lastStrokePtsLen = tailPtsLen;
    lastW = w;
    lastH = h;
    lastKey = 'drawn';
    dirty = false;
  }

  function markDirty() {
    dirty = true;
  }

  function dispose() {
    mesh.removeFromParent();
    geometry.dispose();
    material.dispose();
    texture.dispose();
  }

  if (camera) fitToCamera(camera);

  return {
    mesh,
    canvas,
    ctx,
    texture,
    fitToCamera,
    redraw,
    markDirty,
    dispose
  };
}
