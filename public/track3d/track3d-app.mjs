import * as THREE from './vendor/three.module.js';
import {
  STARTER_CIRCUIT_STROKES,
  buildTrackData,
  createTrackSceneGroup,
} from './track-builder.mjs';
import {
  DIFFICULTIES,
  TOTAL_LAPS,
  createRaceState,
  formatRaceTime,
  stepRace,
} from './race-engine.mjs';

const SPEED_TO_KMH = 3.2;
const GO_BANNER_DURATION = 0.75;
const DIFFICULTY_KEYS = ['chill', 'club', 'pro'];
const MINIMAP_WIDTH = 170;
const MINIMAP_HEIGHT = 120;
const MINIMAP_PADDING = 16;

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function wrap01(value) {
  const mod = value % 1;
  return mod < 0 ? mod + 1 : mod;
}

function formatOrdinal(rank) {
  const safe = Math.max(1, Math.floor(Number(rank) || 1));
  const mod100 = safe % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${safe}th`;
  const mod10 = safe % 10;
  if (mod10 === 1) return `${safe}st`;
  if (mod10 === 2) return `${safe}nd`;
  if (mod10 === 3) return `${safe}rd`;
  return `${safe}th`;
}

function createEl(tag, options = {}, ...children) {
  const node = document.createElement(tag);
  if (options.className) node.className = options.className;
  if (options.text !== undefined) node.textContent = options.text;
  if (options.type) node.type = options.type;
  if (options.attrs) {
    for (const [key, val] of Object.entries(options.attrs)) {
      if (val !== null && val !== undefined) {
        node.setAttribute(key, String(val));
      }
    }
  }
  if (options.on) {
    for (const [eventName, handler] of Object.entries(options.on)) {
      node.addEventListener(eventName, handler);
    }
  }
  for (const child of children) {
    if (child !== null && child !== undefined) {
      node.appendChild(typeof child === 'string' ? document.createTextNode(child) : child);
    }
  }
  return node;
}

function disposeMaterial(material, seenMaterials, seenTextures) {
  if (!material || seenMaterials.has(material)) return;
  seenMaterials.add(material);
  const textureKeys = [
    'map',
    'normalMap',
    'roughnessMap',
    'metalnessMap',
    'emissiveMap',
    'aoMap',
    'alphaMap',
    'bumpMap',
    'lightMap',
  ];
  for (const key of textureKeys) {
    const tex = material[key];
    if (tex && !seenTextures.has(tex) && typeof tex.dispose === 'function') {
      seenTextures.add(tex);
      tex.dispose();
    }
  }
  if (typeof material.dispose === 'function') {
    material.dispose();
  }
}

function disposeObject3D(root) {
  if (!root) return;
  const seenGeometries = new Set();
  const seenMaterials = new Set();
  const seenTextures = new Set();
  root.traverse((obj) => {
    if (obj.geometry && !seenGeometries.has(obj.geometry) && typeof obj.geometry.dispose === 'function') {
      seenGeometries.add(obj.geometry);
      obj.geometry.dispose();
    }
    if (Array.isArray(obj.material)) {
      for (const mat of obj.material) {
        disposeMaterial(mat, seenMaterials, seenTextures);
      }
    } else if (obj.material) {
      disposeMaterial(obj.material, seenMaterials, seenTextures);
    }
  });
}

function resolveTrackBounds(trackData, trackGroup) {
  const raw = trackData?.bounds;
  if (raw) {
    if (
      Number.isFinite(raw.minX) &&
      Number.isFinite(raw.maxX) &&
      Number.isFinite(raw.minZ) &&
      Number.isFinite(raw.maxZ)
    ) {
      const minY = Number.isFinite(raw.minY) ? raw.minY : -2;
      const maxY = Number.isFinite(raw.maxY) ? raw.maxY : 20;
      return {
        minX: raw.minX,
        maxX: raw.maxX,
        minY,
        maxY,
        minZ: raw.minZ,
        maxZ: raw.maxZ,
      };
    }
    if (raw.min && raw.max) {
      return {
        minX: Number(raw.min.x) || -60,
        maxX: Number(raw.max.x) || 60,
        minY: Number(raw.min.y) || -2,
        maxY: Number(raw.max.y) || 20,
        minZ: Number(raw.min.z) || -60,
        maxZ: Number(raw.max.z) || 60,
      };
    }
  }

  if (trackGroup) {
    const box = new THREE.Box3().setFromObject(trackGroup);
    if (!box.isEmpty()) {
      return {
        minX: box.min.x,
        maxX: box.max.x,
        minY: box.min.y,
        maxY: box.max.y,
        minZ: box.min.z,
        maxZ: box.max.z,
      };
    }
  }

  return { minX: -70, maxX: 70, minY: -2, maxY: 20, minZ: -70, maxZ: 70 };
}

const ROAD_SURFACE_LIFT = 0.06;

function createKartMesh(racer) {
  const group = new THREE.Group();
  group.rotation.order = 'YXZ';

  const bodyMat = new THREE.MeshStandardMaterial({
    color: racer.color || '#7d0c14',
    roughness: 0.34,
    metalness: 0.14,
  });
  const accentMat = new THREE.MeshStandardMaterial({
    color: racer.accent || '#f4f4f4',
    roughness: 0.36,
    metalness: 0.08,
  });
  const darkMat = new THREE.MeshStandardMaterial({
    color: '#222021',
    roughness: 0.78,
    metalness: 0.08,
  });
  const tireMat = new THREE.MeshStandardMaterial({
    color: '#1b1a1c',
    roughness: 0.88,
    metalness: 0.05,
  });
  const rimMat = new THREE.MeshStandardMaterial({
    color: '#e8e6e1',
    roughness: 0.32,
    metalness: 0.55,
  });
  const visorMat = new THREE.MeshStandardMaterial({
    color: '#161b24',
    roughness: 0.14,
    metalness: 0.65,
  });

  const addMesh = (geometry, material, pos, rot = null, castShadow = true) => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(pos[0], pos[1], pos[2]);
    if (rot) mesh.rotation.set(rot[0], rot[1], rot[2]);
    mesh.castShadow = castShadow;
    mesh.receiveShadow = true;
    group.add(mesh);
    return mesh;
  };

  // Floorpan
  addMesh(new THREE.BoxGeometry(1.42, 0.16, 2.55), darkMat, [0, 0.3, -0.02]);

  // Main sculpted chassis
  addMesh(new THREE.BoxGeometry(1.12, 0.44, 2.08), bodyMat, [0, 0.56, -0.05]);

  // Sidepods
  addMesh(new THREE.BoxGeometry(0.32, 0.34, 1.38), bodyMat, [-0.68, 0.48, -0.08]);
  addMesh(new THREE.BoxGeometry(0.32, 0.34, 1.38), bodyMat, [0.68, 0.48, -0.08]);

  // Tapered front nose cone
  addMesh(
    new THREE.CylinderGeometry(0.28, 0.54, 0.96, 8),
    bodyMat,
    [0, 0.5, 1.3],
    [Math.PI / 2, Math.PI / 8, 0],
  );
  addMesh(new THREE.BoxGeometry(1.36, 0.18, 0.24), darkMat, [0, 0.34, 1.48]);

  // Racing stripe along hood & nose
  addMesh(new THREE.BoxGeometry(0.26, 0.05, 1.85), accentMat, [0, 0.79, 0.48], [0.06, 0, 0], false);

  // Rear cowl & twin exhaust tips
  addMesh(new THREE.BoxGeometry(0.92, 0.36, 0.62), bodyMat, [0, 0.78, -0.82]);
  addMesh(new THREE.CylinderGeometry(0.08, 0.1, 0.3, 10), darkMat, [-0.24, 0.56, -1.24], [Math.PI / 2, 0, 0]);
  addMesh(new THREE.CylinderGeometry(0.08, 0.1, 0.3, 10), darkMat, [0.24, 0.56, -1.24], [Math.PI / 2, 0, 0]);

  // Rear spoiler wing
  addMesh(new THREE.BoxGeometry(0.08, 0.44, 0.22), darkMat, [-0.46, 0.96, -1.04]);
  addMesh(new THREE.BoxGeometry(0.08, 0.44, 0.22), darkMat, [0.46, 0.96, -1.04]);
  addMesh(new THREE.BoxGeometry(1.42, 0.1, 0.36), accentMat, [0, 1.18, -1.08], [0.16, 0, 0]);
  addMesh(new THREE.BoxGeometry(0.06, 0.24, 0.42), bodyMat, [-0.72, 1.18, -1.08]);
  addMesh(new THREE.BoxGeometry(0.06, 0.24, 0.42), bodyMat, [0.72, 1.18, -1.08]);

  // Seated helmeted driver
  addMesh(new THREE.CylinderGeometry(0.24, 0.3, 0.44, 12), darkMat, [0, 0.96, -0.18]);
  addMesh(new THREE.SphereGeometry(0.32, 16, 14), accentMat, [0, 1.34, -0.16]);
  addMesh(
    new THREE.SphereGeometry(0.29, 14, 10, -Math.PI * 0.38, Math.PI * 0.76, Math.PI * 0.26, Math.PI * 0.32),
    visorMat,
    [0, 1.35, -0.1],
    [0, 0, 0],
    false,
  );
  // Steering wheel
  addMesh(new THREE.TorusGeometry(0.14, 0.03, 8, 16), darkMat, [0, 0.96, 0.36], [0.5, 0, 0], false);

  // 4 rotating wheels
  const wheelMeshes = [];
  const frontWheelPivots = [];
  const wheelSpecs = [
    { x: -0.84, y: 0.35, z: 0.88, radius: 0.35, width: 0.28, front: true },
    { x: 0.84, y: 0.35, z: 0.88, radius: 0.35, width: 0.28, front: true },
    { x: -0.88, y: 0.4, z: -0.84, radius: 0.4, width: 0.36, front: false },
    { x: 0.88, y: 0.4, z: -0.84, radius: 0.4, width: 0.36, front: false },
  ];

  for (const spec of wheelSpecs) {
    const pivot = new THREE.Group();
    pivot.position.set(spec.x, spec.y, spec.z);

    const spinGroup = new THREE.Group();
    const tire = new THREE.Mesh(
      new THREE.CylinderGeometry(spec.radius, spec.radius, spec.width, 16),
      tireMat,
    );
    tire.rotation.z = Math.PI / 2;
    tire.castShadow = true;
    tire.receiveShadow = true;
    spinGroup.add(tire);

    const hub = new THREE.Mesh(
      new THREE.CylinderGeometry(spec.radius * 0.56, spec.radius * 0.56, spec.width + 0.03, 12),
      rimMat,
    );
    hub.rotation.z = Math.PI / 2;
    spinGroup.add(hub);

    const spoke = new THREE.Mesh(
      new THREE.BoxGeometry(spec.width + 0.05, spec.radius * 0.85, 0.07),
      darkMat,
    );
    spinGroup.add(spoke);

    pivot.add(spinGroup);
    group.add(pivot);
    wheelMeshes.push(spinGroup);
    if (spec.front) {
      frontWheelPivots.push(pivot);
    }
  }

  // Glowing tail boost flame cone
  const boostFlame = new THREE.Group();
  boostFlame.position.set(0, 0.56, -1.42);
  boostFlame.visible = false;

  const outerFlameMat = new THREE.MeshBasicMaterial({
    color: '#ff6f1a',
    transparent: true,
    opacity: 0.88,
  });
  const outerFlame = new THREE.Mesh(new THREE.ConeGeometry(0.32, 1.5, 12), outerFlameMat);
  outerFlame.rotation.x = -Math.PI / 2;
  outerFlame.position.z = -0.7;
  boostFlame.add(outerFlame);

  const innerFlameMat = new THREE.MeshBasicMaterial({
    color: '#fff2a6',
    transparent: true,
    opacity: 0.95,
  });
  const innerFlame = new THREE.Mesh(new THREE.ConeGeometry(0.16, 0.95, 10), innerFlameMat);
  innerFlame.rotation.x = -Math.PI / 2;
  innerFlame.position.z = -0.46;
  boostFlame.add(innerFlame);

  group.add(boostFlame);

  return { group, wheelMeshes, frontWheelPivots, boostFlame };
}

function extractPoint2D(pt) {
  if (!pt) return { x: 0, y: 0 };
  if (Array.isArray(pt)) {
    return { x: Number(pt[0]) || 0, y: Number(pt[1]) || 0 };
  }
  return {
    x: Number(pt.x) || 0,
    y: Number.isFinite(pt.y) ? Number(pt.y) : Number(pt.z) || 0,
  };
}

function createMinimapRenderer(canvas) {
  const ctx = canvas.getContext('2d');
  let screenPoints = [];
  let cumLengths = [];
  let total2DLength = 0;
  let pxScale = 1;

  function setTrack(trackData) {
    const rawSource =
      Array.isArray(trackData?.rawCenterline2D) && trackData.rawCenterline2D.length >= 3
        ? trackData.rawCenterline2D.map(extractPoint2D)
        : Array.isArray(trackData?.points)
          ? trackData.points.map((pt) => ({ x: Number(pt.x) || 0, y: Number(pt.z) || 0 }))
          : [];

    if (rawSource.length < 3) {
      screenPoints = [];
      cumLengths = [];
      total2DLength = 0;
      return;
    }

    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const pt of rawSource) {
      if (pt.x < minX) minX = pt.x;
      if (pt.x > maxX) maxX = pt.x;
      if (pt.y < minY) minY = pt.y;
      if (pt.y > maxY) maxY = pt.y;
    }

    const spanX = Math.max(1, maxX - minX);
    const spanY = Math.max(1, maxY - minY);
    const availW = MINIMAP_WIDTH - MINIMAP_PADDING * 2;
    const availH = MINIMAP_HEIGHT - MINIMAP_PADDING * 2;
    const scale = Math.min(availW / spanX, availH / spanY);
    const offsetX = (MINIMAP_WIDTH - spanX * scale) * 0.5 - minX * scale;
    const offsetY = (MINIMAP_HEIGHT - spanY * scale) * 0.5 - minY * scale;

    screenPoints = rawSource.map((pt) => ({
      x: pt.x * scale + offsetX,
      y: pt.y * scale + offsetY,
    }));

    cumLengths = [0];
    total2DLength = 0;
    for (let i = 0; i < screenPoints.length; i += 1) {
      const a = screenPoints[i];
      const b = screenPoints[(i + 1) % screenPoints.length];
      total2DLength += Math.hypot(b.x - a.x, b.y - a.y);
      cumLengths.push(total2DLength);
    }

    const worldLength = Number(trackData?.totalLength) || 100;
    pxScale = total2DLength / Math.max(1, worldLength);
  }

  function sampleMinimapPosition(u, lateralOffset = 0) {
    if (screenPoints.length < 2 || total2DLength <= 1e-4) {
      return { x: MINIMAP_WIDTH * 0.5, y: MINIMAP_HEIGHT * 0.5 };
    }
    const targetDist = wrap01(u) * total2DLength;
    let lo = 0;
    let hi = screenPoints.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (cumLengths[mid] <= targetDist) {
        lo = mid;
      } else {
        hi = mid - 1;
      }
    }
    const i0 = lo;
    const i1 = (i0 + 1) % screenPoints.length;
    const segStart = cumLengths[i0];
    const segLen = Math.max(1e-5, cumLengths[i0 + 1] - segStart);
    const t = clamp((targetDist - segStart) / segLen, 0, 1);

    const a = screenPoints[i0];
    const b = screenPoints[i1];
    const x = a.x + (b.x - a.x) * t;
    const y = a.y + (b.y - a.y) * t;

    const tx = (b.x - a.x) / segLen;
    const ty = (b.y - a.y) / segLen;
    const nx = -ty;
    const ny = tx;
    const shift = clamp(lateralOffset * pxScale, -4.5, 4.5);

    return { x: x + nx * shift, y: y + ny * shift };
  }

  function draw(state, trackData) {
    if (!ctx) return;
    ctx.clearRect(0, 0, MINIMAP_WIDTH, MINIMAP_HEIGHT);

    if (screenPoints.length < 3) return;

    // Subtle track silhouette outline
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(screenPoints[0].x, screenPoints[0].y);
    for (let i = 1; i < screenPoints.length; i += 1) {
      ctx.lineTo(screenPoints[i].x, screenPoints[i].y);
    }
    ctx.closePath();

    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.lineWidth = 9;
    ctx.strokeStyle = 'rgba(31, 28, 28, 0.22)';
    ctx.stroke();

    ctx.lineWidth = 5.5;
    ctx.strokeStyle = '#605a58';
    ctx.stroke();

    ctx.lineWidth = 1.25;
    ctx.strokeStyle = 'rgba(244, 244, 244, 0.6)';
    ctx.stroke();

    // Start line dot
    const startPt = screenPoints[0];
    ctx.beginPath();
    ctx.arc(startPt.x, startPt.y, 4.5, 0, Math.PI * 2);
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#7d0c14';
    ctx.stroke();

    // Live racer dots (AI first, player on top)
    const totalLength = Number(trackData?.totalLength) || 100;
    const racers = Array.isArray(state?.racers) ? state.racers : [];
    const ordered = [...racers].sort((a, b) => Number(a.isPlayer) - Number(b.isPlayer));

    for (const racer of ordered) {
      const u = Number.isFinite(racer.s) ? racer.s / totalLength : 0;
      const pos = sampleMinimapPosition(u, Number(racer.lateral) || 0);
      const radius = racer.isPlayer ? 5.6 : 4.0;

      ctx.beginPath();
      ctx.arc(pos.x, pos.y, radius, 0, Math.PI * 2);
      ctx.fillStyle = racer.color || '#7d0c14';
      ctx.fill();

      if (racer.isPlayer) {
        ctx.lineWidth = 2.2;
        ctx.strokeStyle = '#ffffff';
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(pos.x, pos.y, radius + 1.2, 0, Math.PI * 2);
        ctx.lineWidth = 1;
        ctx.strokeStyle = 'rgba(31, 28, 28, 0.45)';
        ctx.stroke();
      } else {
        ctx.lineWidth = 1.2;
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)';
        ctx.stroke();
      }
    }

    ctx.restore();
  }

  return { setTrack, draw };
}

function notifyNativeClose() {
  try {
    window.webkit?.messageHandlers?.tateDoodles?.postMessage({ action: 'close' });
  } catch {
    // Ignore host bridge errors when running outside WKWebView.
  }
  try {
    if (window.parent && window.parent !== window) {
      window.parent.postMessage({ type: 'track3d:close', action: 'close' }, window.location.origin);
    }
  } catch {
    // Ignore cross-origin parent restrictions.
  }
}

export function mountTrack3D(
  container,
  { strokes = [], onExit = null, difficulty = 'club', embedded = false } = {},
) {
  let destroyed = false;
  let currentDifficulty = DIFFICULTIES[difficulty] ? difficulty : 'club';
  let cameraMode = 'chase';
  let currentStrokes = Array.isArray(strokes) ? strokes : [];
  let trackData = null;
  let raceState = null;
  let trackGroup = null;
  let kartRigs = new Map();
  let rafId = 0;
  let lastFrameMs = 0;
  let pendingReset = false;
  let goBannerTimer = 0;
  let prevPhase = null;
  let lastCountdownLabel = '';
  let finishShown = false;

  const hudCache = {
    pos: '',
    lap: '',
    time: '',
    speed: '',
    boosting: false,
  };

  const keysHeld = new Set();
  const touchPointers = {
    left: new Set(),
    right: new Set(),
    brake: new Set(),
    throttle: new Set(),
  };

  function handleExit() {
    if (typeof onExit === 'function') {
      onExit();
    } else {
      notifyNativeClose();
    }
  }

  // Clear and build root UI with safe DOM APIs
  container.textContent = '';
  const root = createEl('div', { className: 'track3d-root' });
  const canvas = createEl('canvas', {
    className: 'track3d-canvas',
    attrs: { 'aria-label': '3D race track view' },
  });
  root.appendChild(canvas);

  // Top HUD bar
  const backBtn = createEl('button', {
    className: 'track3d-btn',
    type: 'button',
    text: '← Back to 2D',
    attrs: { 'aria-label': 'Back to 2D sketch studio' },
    on: { click: handleExit },
  });

  const diffButtons = new Map();
  const diffGroup = createEl('div', {
    className: 'track3d-segmented track3d-glass',
    attrs: { role: 'group', 'aria-label': 'AI race difficulty' },
  });

  for (const key of DIFFICULTY_KEYS) {
    const label = DIFFICULTIES[key]?.label || key;
    const btn = createEl('button', {
      className: 'track3d-seg-btn',
      type: 'button',
      text: label,
      attrs: { 'aria-pressed': key === currentDifficulty ? 'true' : 'false' },
      on: {
        click: () => {
          if (currentDifficulty === key) return;
          currentDifficulty = key;
          updateDifficultyButtons();
          restartRace();
        },
      },
    });
    diffButtons.set(key, btn);
    diffGroup.appendChild(btn);
  }

  function updateDifficultyButtons() {
    for (const [key, btn] of diffButtons.entries()) {
      btn.setAttribute('aria-pressed', key === currentDifficulty ? 'true' : 'false');
    }
  }

  const posEl = createEl('span', { className: 'track3d-stat track3d-stat-pos', text: '1st / 4' });
  const lapEl = createEl('span', {
    className: 'track3d-stat track3d-stat-lap',
    text: `Lap 1 / ${TOTAL_LAPS}`,
  });
  const timeEl = createEl('span', { className: 'track3d-stat track3d-stat-time', text: '0:00.00' });
  const speedEl = createEl('span', { className: 'track3d-stat-speed', text: '0 km/h' });

  const telemetryPill = createEl(
    'div',
    {
      className: 'track3d-telemetry track3d-glass',
      attrs: { 'aria-label': 'Race telemetry' },
    },
    posEl,
    createEl('span', { className: 'track3d-divider', attrs: { 'aria-hidden': 'true' } }),
    lapEl,
    createEl('span', {
      className: 'track3d-divider track3d-divider-time',
      attrs: { 'aria-hidden': 'true' },
    }),
    timeEl,
    createEl('span', { className: 'track3d-divider', attrs: { 'aria-hidden': 'true' } }),
    speedEl,
  );

  const cameraLabel = createEl('span', { text: 'Chase' });
  const cameraBtn = createEl(
    'button',
    {
      className: 'track3d-btn',
      type: 'button',
      attrs: { 'aria-label': 'Toggle camera view (C)' },
      on: { click: toggleCamera },
    },
    cameraLabel,
    createEl('span', { className: 'track3d-kbd', text: 'C', attrs: { 'aria-hidden': 'true' } }),
  );

  const resetBtn = createEl(
    'button',
    {
      className: 'track3d-btn',
      type: 'button',
      attrs: { 'aria-label': 'Reset kart onto track (R)' },
      on: {
        click: () => {
          pendingReset = true;
        },
      },
    },
    createEl('span', { text: 'Reset' }),
    createEl('span', { className: 'track3d-kbd', text: 'R', attrs: { 'aria-hidden': 'true' } }),
  );

  const restartBtn = createEl('button', {
    className: 'track3d-btn',
    type: 'button',
    text: 'Restart',
    attrs: { 'aria-label': 'Restart race from countdown' },
    on: { click: restartRace },
  });

  const hudTop = createEl(
    'header',
    { className: 'track3d-hud-top' },
    createEl('div', { className: 'track3d-hud-left' }, backBtn, diffGroup),
    createEl('div', { className: 'track3d-hud-center' }, telemetryPill),
    createEl('div', { className: 'track3d-hud-right' }, cameraBtn, resetBtn, restartBtn),
  );
  root.appendChild(hudTop);

  // Minimap
  const minimapCanvas = createEl('canvas', {
    className: 'track3d-minimap',
    attrs: {
      width: MINIMAP_WIDTH,
      height: MINIMAP_HEIGHT,
      'aria-label': 'Live 2D track minimap',
    },
  });
  const minimapWrap = createEl(
    'div',
    { className: 'track3d-minimap-wrap track3d-glass' },
    minimapCanvas,
  );
  root.appendChild(minimapWrap);
  const minimap = createMinimapRenderer(minimapCanvas);

  // Controls hint
  const hintEl = createEl('div', {
    className: 'track3d-hint track3d-glass',
    text: 'WASD / Arrows to drive · C camera · R reset · Esc back',
    attrs: embedded ? { 'data-embedded': 'true' } : null,
  });
  root.appendChild(hintEl);

  // Touch Controls
  function makeTouchButton(label, actionKey, ariaLabel, extraClass = '') {
    const btn = createEl('button', {
      className: `track3d-touch-btn${extraClass ? ` ${extraClass}` : ''}`,
      type: 'button',
      text: label,
      attrs: { 'aria-label': ariaLabel },
    });

    const release = (event) => {
      touchPointers[actionKey].delete(event.pointerId);
      if (touchPointers[actionKey].size === 0) {
        btn.classList.remove('is-active');
      }
    };

    btn.addEventListener('pointerdown', (event) => {
      event.preventDefault();
      if (typeof btn.setPointerCapture === 'function') {
        try {
          btn.setPointerCapture(event.pointerId);
        } catch {
          // Ignore pointer capture errors on synthetic events.
        }
      }
      touchPointers[actionKey].add(event.pointerId);
      btn.classList.add('is-active');
    });
    btn.addEventListener('pointerup', release);
    btn.addEventListener('pointercancel', release);
    btn.addEventListener('lostpointercapture', release);

    return btn;
  }

  const touchControls = createEl(
    'div',
    { className: 'track3d-touch-controls', attrs: { 'aria-label': 'Touch driving controls' } },
    createEl(
      'div',
      { className: 'track3d-touch-group' },
      makeTouchButton('◀', 'left', 'Steer left'),
      makeTouchButton('▶', 'right', 'Steer right'),
    ),
    createEl(
      'div',
      { className: 'track3d-touch-group' },
      makeTouchButton('BRK', 'brake', 'Brake or reverse'),
      makeTouchButton('GAS', 'throttle', 'Accelerate', 'track3d-touch-gas'),
    ),
  );
  root.appendChild(touchControls);

  // Countdown banner
  const countdownEl = createEl('div', {
    className: 'track3d-countdown',
    attrs: { role: 'status', 'aria-live': 'polite', hidden: '' },
  });
  root.appendChild(countdownEl);

  // Modal layer (empty track, finish podium, or WebGL fallback)
  const modalBackdrop = createEl('div', {
    className: 'track3d-modal-backdrop',
    attrs: { hidden: '' },
  });
  root.appendChild(modalBackdrop);

  container.appendChild(root);

  function hideModal() {
    modalBackdrop.textContent = '';
    modalBackdrop.setAttribute('hidden', '');
  }

  function showModal(cardNode) {
    modalBackdrop.textContent = '';
    modalBackdrop.appendChild(cardNode);
    modalBackdrop.removeAttribute('hidden');
  }

  function showWebGLFallback() {
    hudTop.setAttribute('hidden', '');
    minimapWrap.setAttribute('hidden', '');
    hintEl.setAttribute('hidden', '');
    touchControls.setAttribute('hidden', '');
    countdownEl.setAttribute('hidden', '');

    const card = createEl(
      'div',
      {
        className: 'track3d-modal-card',
        attrs: { role: 'alertdialog', 'aria-label': '3D graphics unavailable' },
      },
      createEl('p', { className: 'track3d-modal-eyebrow', text: '3D Race Track' }),
      createEl('h2', {
        className: 'track3d-modal-title',
        text: "3D graphics aren't available in this browser right now",
      }),
      createEl('p', {
        className: 'track3d-modal-body',
        text: 'WebGL could not be initialized. Try enabling hardware acceleration or opening this page in a modern browser, then head back to your 2D sketch.',
      }),
      createEl(
        'div',
        { className: 'track3d-modal-actions' },
        createEl('button', {
          className: 'track3d-btn track3d-btn-primary',
          type: 'button',
          text: 'Back to 2D',
          on: { click: handleExit },
        }),
      ),
    );
    showModal(card);
  }

  function showInvalidTrackModal(reason) {
    countdownEl.setAttribute('hidden', '');
    const card = createEl(
      'div',
      {
        className: 'track3d-modal-card',
        attrs: { role: 'dialog', 'aria-label': 'Track needs more strokes' },
      },
      createEl('p', { className: 'track3d-modal-eyebrow', text: 'Track Sketch Needed' }),
      createEl('h2', { className: 'track3d-modal-title', text: 'Draw a circuit to race' }),
      createEl('p', {
        className: 'track3d-modal-body',
        text:
          reason ||
          'Draw a continuous loop in 2D to build your custom circuit, or load the starter track to drive right away.',
      }),
      createEl(
        'div',
        { className: 'track3d-modal-actions' },
        createEl('button', {
          className: 'track3d-btn track3d-btn-primary',
          type: 'button',
          text: 'Load Starter Circuit',
          on: {
            click: () => {
              loadStrokes(STARTER_CIRCUIT_STROKES);
            },
          },
        }),
        createEl('button', {
          className: 'track3d-btn track3d-btn-secondary',
          type: 'button',
          text: 'Back to 2D',
          on: { click: handleExit },
        }),
      ),
    );
    showModal(card);
  }

  function showFinishModal(state) {
    const standings = Array.isArray(state.standings) ? state.standings : state.racers;
    const playerPos = state.playerPosition || 1;

    const tbody = createEl('tbody');
    for (const racer of standings) {
      const swatch = createEl('span', { className: 'track3d-racer-swatch' });
      swatch.style.backgroundColor = racer.color || '#7d0c14';
      const racerCell = createEl(
        'span',
        { className: 'track3d-racer-cell' },
        swatch,
        createEl('span', { text: racer.name || 'Racer' }),
      );
      const timeText = Number.isFinite(racer.finishTime)
        ? formatRaceTime(racer.finishTime)
        : formatRaceTime(state.elapsed);

      const row = createEl(
        'tr',
        { className: racer.isPlayer ? 'track3d-standing-row is-player' : 'track3d-standing-row' },
        createEl('td', { text: formatOrdinal(racer.position) }),
        createEl('td', {}, racerCell),
        createEl('td', { text: timeText }),
      );
      tbody.appendChild(row);
    }

    const table = createEl(
      'table',
      { className: 'track3d-standings', attrs: { 'aria-label': 'Final race standings' } },
      createEl(
        'thead',
        {},
        createEl(
          'tr',
          {},
          createEl('th', { text: 'Pos' }),
          createEl('th', { text: 'Racer' }),
          createEl('th', { text: 'Time' }),
        ),
      ),
      tbody,
    );

    const card = createEl(
      'div',
      {
        className: 'track3d-modal-card',
        attrs: { role: 'dialog', 'aria-label': 'Race finished' },
      },
      createEl('p', {
        className: 'track3d-modal-eyebrow',
        text: `${DIFFICULTIES[state.difficulty]?.label || 'Club'} · ${state.totalLaps} Laps`,
      }),
      createEl('h2', {
        className: 'track3d-modal-title',
        text: `You finished ${formatOrdinal(playerPos)}!`,
      }),
      table,
      createEl(
        'div',
        { className: 'track3d-modal-actions' },
        createEl('button', {
          className: 'track3d-btn track3d-btn-primary',
          type: 'button',
          text: 'Race Again',
          on: { click: restartRace },
        }),
        createEl('button', {
          className: 'track3d-btn track3d-btn-secondary',
          type: 'button',
          text: 'Edit Track in 2D',
          on: { click: handleExit },
        }),
      ),
    );
    showModal(card);
  }

  // Initialize Three.js WebGL renderer with graceful fallback
  let renderer = null;
  try {
    renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      powerPreference: 'high-performance',
    });
  } catch {
    showWebGLFallback();
    const onFallbackKey = (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        handleExit();
      }
    };
    window.addEventListener('keydown', onFallbackKey);
    return {
      loadStrokes() {},
      destroy() {
        window.removeEventListener('keydown', onFallbackKey);
        container.textContent = '';
      },
    };
  }

  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.04;
  renderer.outputColorSpace = THREE.SRGBColorSpace;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#dfe9f3');
  scene.fog = new THREE.Fog('#dfe9f3', 140, 340);

  const camera = new THREE.PerspectiveCamera(58, 16 / 9, 0.3, 480);
  const cameraPos = new THREE.Vector3(0, 14, -20);
  const cameraLookAt = new THREE.Vector3(0, 1, 0);
  const desiredCameraPos = new THREE.Vector3();
  const desiredCameraLook = new THREE.Vector3();

  // Sunlit studio lighting
  const hemiLight = new THREE.HemisphereLight(0xfff9f0, 0x7c9a6e, 0.95);
  scene.add(hemiLight);

  const sunLight = new THREE.DirectionalLight(0xfff5e4, 1.35);
  sunLight.castShadow = true;
  sunLight.shadow.mapSize.set(1024, 1024);
  sunLight.shadow.bias = -0.0005;
  sunLight.position.set(60, 110, 45);
  scene.add(sunLight);
  scene.add(sunLight.target);

  const rimLight = new THREE.DirectionalLight(0xcfe0f5, 0.42);
  rimLight.position.set(-70, 55, -60);
  scene.add(rimLight);

  function fitSunShadow(bounds) {
    const cx = (bounds.minX + bounds.maxX) * 0.5;
    const cz = (bounds.minZ + bounds.maxZ) * 0.5;
    const halfW = Math.max(45, (bounds.maxX - bounds.minX) * 0.5 + 24);
    const halfD = Math.max(45, (bounds.maxZ - bounds.minZ) * 0.5 + 24);
    const span = Math.max(halfW, halfD);

    sunLight.position.set(cx + span * 0.65, Math.max(90, span * 1.15), cz + span * 0.45);
    sunLight.target.position.set(cx, 0, cz);
    sunLight.target.updateMatrixWorld();

    sunLight.shadow.camera.left = -span;
    sunLight.shadow.camera.right = span;
    sunLight.shadow.camera.top = span;
    sunLight.shadow.camera.bottom = -span;
    sunLight.shadow.camera.near = 10;
    sunLight.shadow.camera.far = span * 3.4;
    sunLight.shadow.camera.updateProjectionMatrix();
  }

  function resizeRenderer() {
    if (destroyed) return;
    const width = Math.max(1, container.clientWidth || window.innerWidth);
    const height = Math.max(1, container.clientHeight || window.innerHeight);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
  }

  const resizeObserver =
    typeof ResizeObserver === 'function' ? new ResizeObserver(resizeRenderer) : null;
  if (resizeObserver) {
    resizeObserver.observe(container);
  }
  window.addEventListener('resize', resizeRenderer);
  resizeRenderer();

  function clearWorldEntities() {
    if (trackGroup) {
      scene.remove(trackGroup);
      disposeObject3D(trackGroup);
      trackGroup = null;
    }
    for (const rig of kartRigs.values()) {
      scene.remove(rig.group);
      disposeObject3D(rig.group);
    }
    kartRigs = new Map();
  }

  function syncKartMeshes(nowSeconds) {
    if (!raceState) return;
    for (const racer of raceState.racers) {
      const rig = kartRigs.get(racer.id);
      if (!rig) continue;

      const pose = racer.pose;
      rig.group.rotation.order = 'YXZ';
      rig.group.position.set(pose.x, pose.y + ROAD_SURFACE_LIFT, pose.z);
      rig.group.rotation.set(pose.pitch, pose.yaw, pose.roll);

      for (const wheel of rig.wheelMeshes) {
        wheel.rotation.x = racer.wheelSpin;
      }
      const visualSteer = -clamp(racer.steerAngle || 0, -1, 1) * 0.36;
      for (const pivot of rig.frontWheelPivots) {
        pivot.rotation.y = visualSteer;
      }

      if (racer.boostTimer > 0) {
        rig.boostFlame.visible = true;
        const flicker = 0.85 + Math.sin(nowSeconds * 42 + racer.wheelSpin) * 0.22;
        const intensity = clamp(racer.boostTimer * 1.4, 0.55, 1.3);
        rig.boostFlame.scale.set(0.95 * flicker, 0.95 * flicker, intensity * flicker);
      } else {
        rig.boostFlame.visible = false;
      }
    }
  }

  function updateCamera(dt, snap = false) {
    if (!raceState) return;
    const player = raceState.racers.find((racer) => racer.isPlayer) || raceState.racers[0];
    if (!player) return;

    const pose = player.pose;
    const forwardX = Math.sin(pose.yaw);
    const forwardZ = Math.cos(pose.yaw);
    const boosting = player.boostTimer > 0;

    if (cameraMode === 'overhead') {
      desiredCameraPos.set(pose.x, pose.y + 48, pose.z + 26);
      desiredCameraLook.set(pose.x, pose.y + 0.5, pose.z);
    } else {
      const backDist = boosting ? 11.4 : 10.2;
      const height = 4.9;
      desiredCameraPos.set(
        pose.x - forwardX * backDist,
        pose.y + height,
        pose.z - forwardZ * backDist,
      );
      desiredCameraLook.set(
        pose.x + forwardX * 9.5,
        pose.y + 1.55,
        pose.z + forwardZ * 9.5,
      );
    }

    const targetFov = cameraMode === 'overhead' ? 50 : boosting ? 66 : 58;

    if (snap) {
      cameraPos.copy(desiredCameraPos);
      cameraLookAt.copy(desiredCameraLook);
      camera.fov = targetFov;
      camera.updateProjectionMatrix();
    } else {
      const posAlpha = 1 - Math.exp(-7.5 * dt);
      const lookAlpha = 1 - Math.exp(-10.5 * dt);
      cameraPos.lerp(desiredCameraPos, posAlpha);
      cameraLookAt.lerp(desiredCameraLook, lookAlpha);

      const nextFov = camera.fov + (targetFov - camera.fov) * (1 - Math.exp(-6 * dt));
      if (Math.abs(nextFov - camera.fov) > 0.02) {
        camera.fov = nextFov;
        camera.updateProjectionMatrix();
      }
    }

    camera.position.copy(cameraPos);
    camera.lookAt(cameraLookAt);
  }

  function updateHud(dt) {
    if (!raceState) return;
    const player = raceState.racers.find((racer) => racer.isPlayer) || raceState.racers[0];
    const totalRacers = raceState.racers.length || 4;
    const posText = `${formatOrdinal(raceState.playerPosition)} / ${totalRacers}`;
    const displayLap = Math.max(1, Math.min(raceState.totalLaps, player?.lap || 1));
    const lapText = `Lap ${displayLap} / ${raceState.totalLaps}`;
    const timeText = formatRaceTime(raceState.elapsed);
    const kmh = Math.round(Math.abs(player?.speed || 0) * SPEED_TO_KMH);
    const speedText = `${kmh} km/h`;
    const isBoosting = Boolean(player && player.boostTimer > 0);

    if (hudCache.pos !== posText) {
      hudCache.pos = posText;
      posEl.textContent = posText;
    }
    if (hudCache.lap !== lapText) {
      hudCache.lap = lapText;
      lapEl.textContent = lapText;
    }
    if (hudCache.time !== timeText) {
      hudCache.time = timeText;
      timeEl.textContent = timeText;
    }
    if (hudCache.speed !== speedText) {
      hudCache.speed = speedText;
      speedEl.textContent = speedText;
    }
    if (hudCache.boosting !== isBoosting) {
      hudCache.boosting = isBoosting;
      speedEl.classList.toggle('is-boosting', isBoosting);
    }

    // Countdown / GO banner
    if (prevPhase === 'countdown' && raceState.phase === 'racing') {
      goBannerTimer = GO_BANNER_DURATION;
    }
    prevPhase = raceState.phase;

    if (raceState.phase === 'countdown') {
      const countLabel = String(Math.max(1, Math.ceil(raceState.countdown)));
      if (lastCountdownLabel !== countLabel) {
        lastCountdownLabel = countLabel;
        countdownEl.classList.remove('is-go');
        countdownEl.textContent = countLabel;
        countdownEl.removeAttribute('hidden');
        countdownEl.style.animation = 'none';
        void countdownEl.offsetWidth;
        countdownEl.style.animation = '';
      }
    } else if (goBannerTimer > 0) {
      goBannerTimer = Math.max(0, goBannerTimer - dt);
      if (lastCountdownLabel !== 'GO!') {
        lastCountdownLabel = 'GO!';
        countdownEl.classList.add('is-go');
        countdownEl.textContent = 'GO!';
        countdownEl.removeAttribute('hidden');
        countdownEl.style.animation = 'none';
        void countdownEl.offsetWidth;
        countdownEl.style.animation = '';
      }
      if (goBannerTimer === 0) {
        countdownEl.setAttribute('hidden', '');
      }
    } else if (!countdownEl.hasAttribute('hidden')) {
      countdownEl.setAttribute('hidden', '');
    }

    // Finish podium
    if (raceState.phase === 'finished' && !finishShown) {
      finishShown = true;
      showFinishModal(raceState);
    }
  }

  function toggleCamera() {
    cameraMode = cameraMode === 'chase' ? 'overhead' : 'chase';
    cameraLabel.textContent = cameraMode === 'chase' ? 'Chase' : 'Overhead';
  }

  function restartRace() {
    if (!trackData || !trackData.ok) return;
    hideModal();
    finishShown = false;
    pendingReset = false;
    goBannerTimer = 0;
    prevPhase = 'countdown';
    lastCountdownLabel = '';

    raceState = createRaceState(trackData, {
      difficulty: currentDifficulty,
      laps: TOTAL_LAPS,
    });

    for (const rig of kartRigs.values()) {
      scene.remove(rig.group);
      disposeObject3D(rig.group);
    }
    kartRigs = new Map();

    for (const racer of raceState.racers) {
      const rig = createKartMesh(racer);
      scene.add(rig.group);
      kartRigs.set(racer.id, rig);
    }

    syncKartMeshes(0);
    updateCamera(0, true);
    updateHud(0);
    minimap.draw(raceState, trackData);
  }

  function loadStrokes(nextStrokes) {
    if (destroyed) return;
    currentStrokes = Array.isArray(nextStrokes) ? nextStrokes : [];
    clearWorldEntities();
    raceState = null;
    finishShown = false;
    lastCountdownLabel = '';
    goBannerTimer = 0;

    const built = buildTrackData(currentStrokes);
    trackData = built;

    if (!built || !built.ok) {
      minimap.setTrack(null);
      minimap.draw(null, null);
      showInvalidTrackModal(built?.reason);
      renderer.render(scene, camera);
      return;
    }

    hideModal();
    trackGroup = createTrackSceneGroup(THREE, built);
    if (trackGroup) {
      scene.add(trackGroup);
    }

    fitSunShadow(resolveTrackBounds(built, trackGroup));
    minimap.setTrack(built);
    restartRace();
  }

  function sampleInput() {
    const throttle =
      keysHeld.has('ArrowUp') || keysHeld.has('KeyW') || touchPointers.throttle.size > 0 ? 1 : 0;
    const brake =
      keysHeld.has('ArrowDown') || keysHeld.has('KeyS') || touchPointers.brake.size > 0 ? 1 : 0;
    const left =
      keysHeld.has('ArrowLeft') || keysHeld.has('KeyA') || touchPointers.left.size > 0 ? 1 : 0;
    const right =
      keysHeld.has('ArrowRight') || keysHeld.has('KeyD') || touchPointers.right.size > 0 ? 1 : 0;
    const reset = pendingReset;
    pendingReset = false;
    return { throttle, brake, left, right, reset };
  }

  function onKeyDown(event) {
    if (destroyed) return;
    const code = event.code;
    if (event.key === 'Escape') {
      event.preventDefault();
      handleExit();
      return;
    }
    if (code === 'KeyC' && !event.repeat) {
      event.preventDefault();
      toggleCamera();
      return;
    }
    if (code === 'KeyR' && !event.repeat) {
      event.preventDefault();
      pendingReset = true;
      return;
    }
    if (
      code === 'ArrowUp' ||
      code === 'ArrowDown' ||
      code === 'ArrowLeft' ||
      code === 'ArrowRight' ||
      code === 'KeyW' ||
      code === 'KeyA' ||
      code === 'KeyS' ||
      code === 'KeyD'
    ) {
      event.preventDefault();
      keysHeld.add(code);
    }
  }

  function onKeyUp(event) {
    keysHeld.delete(event.code);
  }

  function onWindowBlur() {
    keysHeld.clear();
    for (const set of Object.values(touchPointers)) {
      set.clear();
    }
    for (const btn of touchControls.querySelectorAll('.is-active')) {
      btn.classList.remove('is-active');
    }
  }

  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  window.addEventListener('blur', onWindowBlur);

  function frame(nowMs) {
    if (destroyed) return;
    rafId = window.requestAnimationFrame(frame);

    const dt = lastFrameMs > 0 ? Math.min(0.05, (nowMs - lastFrameMs) / 1000) : 1 / 60;
    lastFrameMs = nowMs;

    if (trackData?.ok && raceState) {
      const input = sampleInput();
      const didReset = input.reset;
      stepRace(raceState, trackData, input, dt);
      syncKartMeshes(nowMs / 1000);
      updateCamera(dt, didReset);
      updateHud(dt);
      minimap.draw(raceState, trackData);
    }

    renderer.render(scene, camera);
  }

  loadStrokes(currentStrokes);
  rafId = window.requestAnimationFrame(frame);

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    if (rafId) {
      window.cancelAnimationFrame(rafId);
      rafId = 0;
    }
    window.removeEventListener('keydown', onKeyDown);
    window.removeEventListener('keyup', onKeyUp);
    window.removeEventListener('blur', onWindowBlur);
    window.removeEventListener('resize', resizeRenderer);
    if (resizeObserver) {
      resizeObserver.disconnect();
    }
    clearWorldEntities();
    renderer.dispose();
    container.textContent = '';
  }

  return { loadStrokes, destroy };
}

export function openRaceOverlay({
  strokes = [],
  onClose = null,
  cssHref = '/track3d/track3d.css',
} = {}) {
  if (!document.querySelector('link[data-track3d-css]')) {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = cssHref;
    link.setAttribute('data-track3d-css', 'true');
    document.head.appendChild(link);
  }

  const previouslyFocused =
    document.activeElement instanceof HTMLElement ? document.activeElement : null;

  const overlay = createEl('div', {
    className: 'track3d-overlay',
    attrs: {
      role: 'dialog',
      'aria-modal': 'true',
      'aria-label': '3D Race Track',
    },
  });

  document.body.classList.add('has-track3d-open');
  document.body.appendChild(overlay);

  let closed = false;
  let controller = null;

  function close() {
    if (closed) return;
    closed = true;
    controller?.destroy();
    overlay.remove();
    document.body.classList.remove('has-track3d-open');
    if (previouslyFocused && previouslyFocused.isConnected) {
      previouslyFocused.focus();
    }
    if (typeof onClose === 'function') {
      onClose();
    }
  }

  controller = mountTrack3D(overlay, {
    strokes,
    onExit: close,
  });

  const firstButton = overlay.querySelector('button');
  if (firstButton instanceof HTMLElement) {
    firstButton.focus();
  }

  return {
    close,
    loadStrokes: (nextStrokes) => controller?.loadStrokes(nextStrokes),
  };
}

// Standalone / macOS WKWebView & iframe auto-boot
if (typeof document !== 'undefined') {
  const standaloneRoot = document.getElementById('track3d-standalone-root');
  if (standaloneRoot) {
    const initialStrokes = Array.isArray(window.__INITIAL_SKETCH_STROKES__)
      ? window.__INITIAL_SKETCH_STROKES__
      : STARTER_CIRCUIT_STROKES;

    const controller = mountTrack3D(standaloneRoot, {
      strokes: initialStrokes,
      embedded: true,
      onExit: notifyNativeClose,
    });

    window.loadSketchForRace = (payload) => {
      const parsed = typeof payload === 'string' ? JSON.parse(payload) : payload;
      const list = Array.isArray(parsed) ? parsed : parsed?.strokes || [];
      controller.loadStrokes(list);
    };

    window.addEventListener('message', (event) => {
      if (event.origin !== window.location.origin) return;
      const data = event.data;
      if (!data || typeof data !== 'object') return;
      if (data.type === 'track3d:load' || data.action === 'load') {
        const list = Array.isArray(data.strokes) ? data.strokes : [];
        controller.loadStrokes(list);
      }
    });

    if (window.parent && window.parent !== window) {
      try {
        window.parent.postMessage({ type: 'track3d:ready' }, window.location.origin);
      } catch {
        // Ignore cross-origin parent restrictions.
      }
    }
  }
}
