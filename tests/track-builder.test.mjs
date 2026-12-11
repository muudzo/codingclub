import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { validateSketchPayload } from '../src/lib/sketches.mjs';
import {
  DEFAULT_ROAD_WIDTH,
  MIN_TRACK_LENGTH,
  SKETCH_HEIGHT,
  SKETCH_WIDTH,
  STARTER_CIRCUIT_STROKES,
  TRACK_SAMPLES,
  WORLD_SCALE,
  buildTrackData,
  createTrackSceneGroup,
  sampleTrackAt,
} from '../public/track3d/track-builder.mjs';

test('exports expected track constants', () => {
  assert.equal(SKETCH_WIDTH, 800);
  assert.equal(SKETCH_HEIGHT, 500);
  assert.equal(WORLD_SCALE, 0.25);
  assert.equal(DEFAULT_ROAD_WIDTH, 14);
  assert.equal(MIN_TRACK_LENGTH, 80);
  assert.equal(TRACK_SAMPLES, 240);
});

test('rejects empty, malformed, and tiny strokes with a helpful reason', () => {
  for (const bad of [null, undefined, [], [null, {}], [{ tool: 'pen', points: [[100, 100]] }]]) {
    const res = buildTrackData(bad);
    assert.equal(res.ok, false);
    assert.equal(typeof res.reason, 'string');
    assert.ok(res.reason.length > 0);
  }

  const tinyCircle = buildTrackData([
    { tool: 'circle', color: '#7d0c14', width: 5, from: [390, 240], to: [410, 260] },
  ]);
  assert.equal(tinyCircle.ok, false);
  assert.match(tinyCircle.reason, /larger loop/i);

  const tinyRect = buildTrackData([
    { tool: 'rect', color: '#7d0c14', width: 5, from: [100, 100], to: [130, 130] },
  ]);
  assert.equal(tinyRect.ok, false);
});

test('STARTER_CIRCUIT_STROKES is a valid sketch and builds a figure-8 circuit with bridge and features', () => {
  const validated = validateSketchPayload({
    title: 'Starter Figure 8',
    author: 'Club',
    strokes: STARTER_CIRCUIT_STROKES,
  });
  assert.equal(validated.ok, true, validated.error);

  const track = buildTrackData(STARTER_CIRCUIT_STROKES);
  assert.equal(track.ok, true);
  assert.equal(track.points.length, TRACK_SAMPLES);
  assert.equal(track.tangents.length, TRACK_SAMPLES);
  assert.equal(track.normals.length, TRACK_SAMPLES);
  assert.equal(track.curvatures.length, TRACK_SAMPLES);
  assert.equal(track.lengths.length, TRACK_SAMPLES);
  assert.equal(track.rawCenterline2D.length, TRACK_SAMPLES);
  assert.ok(track.totalLength > 150, `expected totalLength > 150, got ${track.totalLength}`);
  assert.equal(track.hasBridge, true);
  assert.equal(track.roadWidth, 14);
  assert.equal(track.primaryColor, '#7d0c14');

  const maxY = Math.max(...track.points.map(p => p.y));
  const minY = Math.min(...track.points.map(p => p.y));
  assert.ok(maxY >= 6.5 && maxY <= 7.51, `expected bridge peak around 7.5, got ${maxY}`);
  assert.equal(minY, 0);

  assert.equal(track.features.boostPads.length, 2);
  assert.equal(track.features.buildings.length, 2);
  assert.equal(track.features.trees.length, 4);
  assert.ok(track.features.bridgePillars.length > 0, 'expected bridge support pillars');
  assert.ok(track.bounds.minX < track.bounds.maxX);
  assert.ok(track.bounds.minZ < track.bounds.maxZ);
});

test('circle-only, rect-only, and chained-line drawings convert into valid closed circuits', () => {
  const circleTrack = buildTrackData([
    { tool: 'circle', color: '#4a5568', width: 5, from: [200, 75], to: [600, 425] },
  ]);
  assert.equal(circleTrack.ok, true);
  assert.equal(circleTrack.points.length, TRACK_SAMPLES);
  assert.equal(circleTrack.hasBridge, false);
  assert.ok(circleTrack.totalLength > 200);

  const rectTrack = buildTrackData([
    { tool: 'rect', color: '#1f1c1c', width: 5, from: [120, 80], to: [680, 420] },
  ]);
  assert.equal(rectTrack.ok, true);
  assert.equal(rectTrack.points.length, TRACK_SAMPLES);
  assert.equal(rectTrack.hasBridge, false);
  assert.ok(rectTrack.totalLength > 300);

  const lineBoxTrack = buildTrackData([
    { tool: 'line', color: '#7d0c14', width: 5, from: [150, 100], to: [650, 100] },
    { tool: 'line', color: '#7d0c14', width: 5, from: [655, 105], to: [650, 400] },
    { tool: 'line', color: '#7d0c14', width: 5, from: [645, 405], to: [150, 400] },
    { tool: 'line', color: '#7d0c14', width: 5, from: [148, 395], to: [152, 102] },
  ]);
  assert.equal(lineBoxTrack.ok, true);
  assert.equal(lineBoxTrack.points.length, TRACK_SAMPLES);
  assert.equal(lineBoxTrack.features.walls.length, 0);
});

test('primary stroke width maps to narrower and wider roadWidth values', () => {
  const makeCircle = width =>
    buildTrackData([
      { tool: 'circle', color: '#7d0c14', width, from: [200, 80], to: [600, 420] },
    ]);

  assert.equal(makeCircle(2).roadWidth, 11.5);
  assert.equal(makeCircle(5).roadWidth, 14);
  assert.equal(makeCircle(9).roadWidth, 17.5);
});

test('sampleTrackAt wraps cleanly at negative and > totalLength distances and returns unit vectors', () => {
  const track = buildTrackData(STARTER_CIRCUIT_STROKES);
  assert.equal(track.ok, true);

  const atZero = sampleTrackAt(track, 0);
  const atFull = sampleTrackAt(track, track.totalLength);
  const atDouble = sampleTrackAt(track, track.totalLength * 2 + 25);
  const atTwentyFive = sampleTrackAt(track, 25);
  const atNegative = sampleTrackAt(track, -25);
  const atWrappedNeg = sampleTrackAt(track, track.totalLength - 25);

  assert.ok(Math.hypot(atZero.x - atFull.x, atZero.y - atFull.y, atZero.z - atFull.z) < 1e-6);
  assert.ok(Math.hypot(atDouble.x - atTwentyFive.x, atDouble.z - atTwentyFive.z) < 1e-6);
  assert.ok(Math.hypot(atNegative.x - atWrappedNeg.x, atNegative.z - atWrappedNeg.z) < 1e-6);

  for (const s of [-50, 0, 17.3, track.totalLength * 0.5, track.totalLength * 1.37]) {
    const sample = sampleTrackAt(track, s);
    const tMag = Math.hypot(sample.tx, sample.ty, sample.tz);
    const nMag = Math.hypot(sample.nx, sample.nz);
    const horizDot = sample.tx * sample.nx + sample.tz * sample.nz;

    assert.ok(Math.abs(tMag - 1) < 1e-6, `tangent magnitude should be 1, got ${tMag}`);
    assert.ok(Math.abs(nMag - 1) < 1e-6, `normal magnitude should be 1, got ${nMag}`);
    assert.ok(Math.abs(horizDot) < 1e-6, `normal should be orthogonal to tangent in XZ, got ${horizDot}`);
    assert.ok(Math.abs(sample.yaw - Math.atan2(sample.tx, sample.tz)) < 1e-9);
    assert.ok(Number.isFinite(sample.curvature));
  }
});

test('secondary strokes classify into boostPads, turboGates, buildings, trees, and walls', () => {
  // Large rectangular circuit centered at (400, 250): x in [120..680], y in [90..410]
  const strokes = [
    { tool: 'rect', color: '#7d0c14', width: 5, from: [120, 90], to: [680, 410] },
    // On top straightaway (y = 90) -> rect boostPad
    { tool: 'rect', color: '#9c6b19', width: 5, from: [370, 78], to: [430, 102] },
    // On bottom straightaway (y = 410) -> circle turboGate
    { tool: 'circle', color: '#9c6b19', width: 5, from: [380, 392], to: [420, 428] },
    // Center infield (400, 250) -> off-road building
    { tool: 'rect', color: '#4a5568', width: 9, from: [360, 215], to: [440, 285] },
    // Far corner (40, 40) -> off-road tree
    { tool: 'circle', color: '#1f1c1c', width: 2, from: [24, 24], to: [56, 56] },
    // Secondary line -> wall
    { tool: 'line', color: '#4a5568', width: 5, from: [240, 220], to: [300, 280] },
  ];

  const track = buildTrackData(strokes);
  assert.equal(track.ok, true);
  assert.equal(track.features.boostPads.length, 2);

  const rectPad = track.features.boostPads.find(p => p.kind !== 'turboGate');
  const turboGate = track.features.boostPads.find(p => p.kind === 'turboGate');
  assert.ok(rectPad, 'expected rect boost pad');
  assert.ok(turboGate, 'expected circle turbo gate');
  assert.ok(Number.isFinite(rectPad.s) && Number.isFinite(rectPad.yaw));
  assert.ok(Number.isFinite(turboGate.radius));

  assert.equal(track.features.buildings.length, 1);
  assert.ok(track.features.buildings[0].height > 12);
  assert.equal(track.features.trees.length, 1);
  assert.equal(track.features.walls.length, 1);
  assert.equal(track.features.walls[0].points.length, 2);
});

test('createTrackSceneGroup builds a Three.js Group with road, gantry, bridge pillars, and scenery', () => {
  const track = buildTrackData([
    ...STARTER_CIRCUIT_STROKES,
    { tool: 'line', color: '#4a5568', width: 5, from: [60, 230], to: [60, 280] },
    { tool: 'circle', color: '#9c6b19', width: 5, from: [680, 238], to: [710, 262] },
  ]);
  assert.equal(track.ok, true);

  const sceneGroup = createTrackSceneGroup(THREE, track);
  assert.ok(sceneGroup instanceof THREE.Group);

  const childNames = new Set(sceneGroup.children.map(child => child.name));
  for (const expected of [
    'ground',
    'road',
    'bridgePillars',
    'startFinishGantry',
    'boostPads',
    'buildings',
    'trees',
    'walls',
  ]) {
    assert.ok(childNames.has(expected), `missing child group "${expected}"`);
  }

  const roadGroup = sceneGroup.getObjectByName('road');
  assert.ok(roadGroup.children.length >= 6);
  const asphaltNormals = roadGroup.children[0].geometry.getAttribute('normal');
  let sumNy = 0;
  for (let i = 0; i < asphaltNormals.count; i += 1) {
    sumNy += asphaltNormals.getY(i);
  }
  const avgNy = sumNy / asphaltNormals.count;
  assert.ok(avgNy > 0.95, `expected upward-facing asphalt normals (avgNy > 0.95), got ${avgNy}`);
  assert.ok(sceneGroup.getObjectByName('bridgePillars').children.length > 0);
  assert.ok(sceneGroup.getObjectByName('boostPads').children.length >= 3);
  assert.ok(sceneGroup.getObjectByName('buildings').children.length === 2);
  assert.ok(sceneGroup.getObjectByName('trees').children.length === 4);
  assert.ok(sceneGroup.getObjectByName('walls').children.length > 0);
});

test('overlapping pen loops, near-parallel passes, and crossed lines stay fluid with zero folded edges or road-blocking walls', () => {
  const cases = [
    {
      name: 'overlappingPenLoop',
      strokes: [
        {
          tool: 'pen',
          color: '#7d0c14',
          width: 5,
          points: [
            [140, 260], [220, 120], [420, 110], [560, 210], [360, 260],
            [340, 250], [580, 240], [660, 360], [460, 410], [310, 270],
            [240, 390], [110, 340], [150, 240], [180, 180],
          ],
        },
        { tool: 'pen', color: '#1f1c1c', width: 5, points: [[260, 140], [440, 360]] },
      ],
    },
    {
      name: 'nearParallelPasses',
      strokes: [
        {
          tool: 'pen',
          color: '#7d0c14',
          width: 5,
          points: [
            [120, 120], [680, 120], [680, 230], [220, 230],
            [220, 255], [680, 255], [680, 400], [120, 400],
          ],
        },
      ],
    },
    {
      name: 'crossedLines',
      strokes: [
        { tool: 'line', color: '#7d0c14', width: 5, from: [120, 120], to: [680, 380] },
        { tool: 'line', color: '#7d0c14', width: 5, from: [680, 380], to: [680, 120] },
        { tool: 'line', color: '#7d0c14', width: 5, from: [680, 120], to: [120, 380] },
        { tool: 'line', color: '#7d0c14', width: 5, from: [120, 380], to: [120, 120] },
      ],
    },
  ];

  for (const { name, strokes } of cases) {
    const track = buildTrackData(strokes);
    assert.equal(track.ok, true, `${name}: expected valid track`);
    const n = track.points.length;
    const halfW = track.roadWidth / 2;

    let maxCurv = 0;
    let foldedEdges = 0;
    let maxSlope = 0;
    let sameLevelOverlaps = 0;

    for (let i = 0; i < n; i += 1) {
      maxCurv = Math.max(maxCurv, Math.abs(track.curvatures[i]));
      const j = (i + 1) % n;
      const dx = track.points[j].x - track.points[i].x;
      const dz = track.points[j].z - track.points[i].z;
      const dy = track.points[j].y - track.points[i].y;
      const ds = Math.hypot(dx, dz) || 1;
      maxSlope = Math.max(maxSlope, Math.abs(dy / ds));

      for (const offset of [-halfW, halfW]) {
        const ex = (track.points[j].x + track.normals[j].x * offset) - (track.points[i].x + track.normals[i].x * offset);
        const ez = (track.points[j].z + track.normals[j].z * offset) - (track.points[i].z + track.normals[i].z * offset);
        if (ex * dx + ez * dz <= 0) foldedEdges += 1;
      }

      for (let k = i + 20; k < n; k += 1) {
        if (Math.min(Math.abs(i - k), n - Math.abs(i - k)) < 20) continue;
        const d2 = Math.hypot(track.points[i].x - track.points[k].x, track.points[i].z - track.points[k].z);
        if (d2 < track.roadWidth * 0.85 && Math.abs(track.points[i].y - track.points[k].y) < 3.0) {
          sameLevelOverlaps += 1;
        }
      }
    }

    assert.equal(foldedEdges, 0, `${name}: expected 0 folded road edges, got ${foldedEdges}`);
    assert.equal(sameLevelOverlaps, 0, `${name}: expected 0 same-level overlaps, got ${sameLevelOverlaps}`);
    assert.ok(maxCurv <= 0.14, `${name}: expected smooth curvature <= 0.14, got ${maxCurv}`);
    assert.ok(maxSlope <= 0.22, `${name}: expected gentle bridge slope <= 0.22, got ${maxSlope}`);

    // Any remaining walls must stay clear of the asphalt roadway
    for (const wall of track.features.walls) {
      for (const wp of wall.points) {
        for (const tp of track.points) {
          const dist = Math.hypot(wp.x - tp.x, wp.z - tp.z);
          assert.ok(dist >= track.roadWidth * 0.6, `${name}: wall point intruded onto road (dist=${dist})`);
        }
      }
    }
  }
});
