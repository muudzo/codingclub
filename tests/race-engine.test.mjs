import test from 'node:test';
import assert from 'node:assert/strict';
import {
  TOTAL_LAPS,
  DIFFICULTIES,
  RACER_PRESETS,
  formatRaceTime,
  samplePose,
  createRaceState,
  stepRace,
} from '../public/track3d/race-engine.mjs';
import {
  STARTER_CIRCUIT_STROKES,
  buildTrackData,
} from '../public/track3d/track-builder.mjs';

function makeTestOvalTrack({ rx = 70, rz = 25, segments = 240, roadWidth = 14 } = {}) {
  const points = [];
  const tangents = [];
  const normals = [];
  const curvatures = [];
  const lengths = [];

  for (let i = 0; i < segments; i += 1) {
    const theta = (i / segments) * Math.PI * 2;
    const x = rx * Math.cos(theta);
    const z = rz * Math.sin(theta);
    const y = Math.sin(theta * 2) * 1.2;

    const dx = -rx * Math.sin(theta);
    const dz = rz * Math.cos(theta);
    const dy = Math.cos(theta * 2) * 2.4;
    const tLen = Math.hypot(dx, dy, dz);
    const tx = dx / tLen;
    const ty = dy / tLen;
    const tz = dz / tLen;

    const horizLen = Math.hypot(tx, tz) || 1;
    const nx = -tz / horizLen;
    const nz = tx / horizLen;

    const ddx = -rx * Math.cos(theta);
    const ddz = -rz * Math.sin(theta);
    const horizSpeed = Math.hypot(dx, dz);
    const curvature = Math.abs(dx * ddz - dz * ddx) / (horizSpeed ** 3);

    points.push({ x, y, z });
    tangents.push({ x: tx, y: ty, z: tz });
    normals.push({ nx, nz });
    curvatures.push(curvature);
  }

  let running = 0;
  for (let i = 0; i < segments; i += 1) {
    lengths.push(running);
    const p0 = points[i];
    const p1 = points[(i + 1) % segments];
    running += Math.hypot(p1.x - p0.x, p1.y - p0.y, p1.z - p0.z);
  }

  const totalLength = running;
  const trackData = {
    points,
    tangents,
    normals,
    curvatures,
    lengths,
    totalLength,
    roadWidth,
    features: { boostPads: [] },
  };

  const padS = 30;
  const padPose = samplePose(trackData, padS);
  trackData.features.boostPads.push({
    s: padS,
    lateral: 0,
    width: 4,
    length: 7,
    x: padPose.x,
    y: padPose.y,
    z: padPose.z,
    yaw: padPose.yaw,
  });

  return trackData;
}

function advanceSteps(state, trackData, input, totalSeconds, dt = 0.05) {
  const steps = Math.round(totalSeconds / dt);
  for (let i = 0; i < steps; i += 1) {
    stepRace(state, trackData, input, dt);
  }
  return state;
}

test('exports constants and formats race times cleanly', () => {
  assert.equal(TOTAL_LAPS, 3);
  assert.equal(RACER_PRESETS.length, 4);
  assert.deepEqual(Object.keys(DIFFICULTIES), ['chill', 'club', 'pro']);

  assert.equal(formatRaceTime(0), '0:00.00');
  assert.equal(formatRaceTime(-12.5), '0:00.00');
  assert.equal(formatRaceTime(Number.NaN), '0:00.00');
  assert.equal(formatRaceTime(64.23), '1:04.23');
  assert.equal(formatRaceTime(59.999), '1:00.00');
  assert.equal(formatRaceTime(125.05), '2:05.05');
});

test('createRaceState initializes 4 racers on staggered grid in countdown with valid poses', () => {
  const track = makeTestOvalTrack();
  const state = createRaceState(track, { difficulty: 'club', laps: TOTAL_LAPS });

  assert.equal(state.phase, 'countdown');
  assert.equal(state.countdown, 3.0);
  assert.equal(state.elapsed, 0);
  assert.equal(state.difficulty, 'club');
  assert.equal(state.totalLaps, 3);
  assert.equal(state.racers.length, 4);
  assert.equal(state.standings.length, 4);
  assert.equal(state.playerPosition, 1);
  assert.equal(state.wrongWay, false);

  const player = state.racers.find((racer) => racer.isPlayer);
  assert.ok(player);
  assert.equal(player.id, 'player');
  assert.equal(player.aiProfile, null);

  for (const racer of state.racers) {
    assert.equal(racer.speed, 0);
    assert.equal(racer.lap, 0);
    assert.equal(racer.finished, false);
    assert.equal(racer.finishTime, null);
    assert.ok(racer.totalDistance < 0, 'grid racers start behind s = 0');
    assert.ok(racer.s > track.totalLength - 20 && racer.s < track.totalLength);
    assert.ok(Math.abs(racer.lateral) < track.roadWidth * 0.5);
    for (const key of ['x', 'y', 'z', 'yaw', 'pitch', 'roll']) {
      assert.ok(Number.isFinite(racer.pose[key]), `pose.${key} should be finite`);
    }
  }
});

test('countdown transitions to racing after 3.1s and clamps large dt', () => {
  const track = makeTestOvalTrack();
  const state = createRaceState(track);

  // Single huge dt should be clamped to 0.05s, not finish countdown instantly
  stepRace(state, track, { throttle: 1 }, 10);
  assert.equal(state.phase, 'countdown');
  assert.ok(state.countdown > 2.9 && state.countdown < 3.0);

  // Remaining ~3.05s transitions cleanly to racing
  advanceSteps(state, track, { throttle: 0 }, 3.1, 0.05);
  assert.equal(state.phase, 'racing');
  assert.equal(state.countdown, 0);
  assert.ok(state.elapsed > 0);
});

test('player accelerates, steers, clamps safely against walls, and resets cleanly', () => {
  const track = makeTestOvalTrack();
  const state = createRaceState(track);
  advanceSteps(state, track, {}, 3.05, 0.05);
  assert.equal(state.phase, 'racing');

  const player = state.racers.find((racer) => racer.isPlayer);
  const startDist = player.totalDistance;

  // Accelerate straight
  advanceSteps(state, track, { throttle: 1 }, 1.5, 0.05);
  assert.ok(player.speed > 35, `expected strong acceleration, got ${player.speed}`);
  assert.ok(player.totalDistance > startDist + 20);
  assert.ok(player.wheelSpin > 0);

  // Steer hard right into the wall repeatedly — must never exceed roadWidth / 2
  const halfRoad = track.roadWidth * 0.5;
  for (let i = 0; i < 60; i += 1) {
    stepRace(state, track, { throttle: 1, right: 1 }, 0.05);
    assert.ok(
      Math.abs(player.lateral) <= halfRoad,
      `lateral ${player.lateral} exceeded halfRoad ${halfRoad}`,
    );
  }
  assert.ok(player.lateral > 0, 'steering right should move to positive lateral');
  assert.ok(player.speed > 10, 'scraping wall should scrub gently without getting stuck');

  // Reset snaps player back to centerline at zero speed
  stepRace(state, track, { reset: true }, 0.05);
  assert.equal(player.lateral, 0);
  assert.equal(player.headingOffset, 0);
  assert.equal(player.speed, 0);
  assert.equal(player.boostTimer, 0);
});

test('boost pad grants speed kick and sets boostTimer > 0', () => {
  const track = makeTestOvalTrack();
  const state = createRaceState(track);
  advanceSteps(state, track, {}, 3.05, 0.05);

  const player = state.racers.find((racer) => racer.isPlayer);
  const pad = track.features.boostPads[0];

  // Position player approaching the boost pad at steady cruise speed
  player.s = pad.s - 2.0;
  player.lateral = pad.lateral;
  player.headingOffset = 0;
  player.speed = 34;
  player.boostTimer = 0;

  const speedBefore = player.speed;
  stepRace(state, track, { throttle: 1 }, 0.05);

  assert.ok(player.boostTimer > 0, 'boostTimer should be active after hitting pad');
  assert.ok(
    player.speed >= speedBefore + 5,
    `expected immediate boost speed kick from ${speedBefore}, got ${player.speed}`,
  );

  // Continue throttling while boosted should allow exceeding base top speed of 45
  advanceSteps(state, track, { throttle: 1 }, 0.8, 0.05);
  assert.ok(player.speed > 45, `boosted speed ${player.speed} should exceed base top speed 45`);
});

test('AI racers advance around the oval, slow on high-curvature corners, and complete laps', () => {
  const track = makeTestOvalTrack();
  const state = createRaceState(track, { difficulty: 'pro', laps: 2 });
  advanceSteps(state, track, {}, 3.05, 0.05);

  const ai = state.racers.find((racer) => racer.id === 'ai-1');
  const straightSpeeds = [];
  const cornerSpeeds = [];

  for (let i = 0; i < 600; i += 1) {
    stepRace(state, track, { throttle: 0 }, 0.05);
    assert.ok(
      Math.abs(ai.lateral) <= track.roadWidth * 0.5,
      `AI lateral ${ai.lateral} stayed within road bounds`,
    );

    if (i > 40) {
      let maxCurv = 0;
      for (const ahead of [10, 22, 36]) {
        maxCurv = Math.max(maxCurv, Math.abs(samplePose(track, ai.s + ahead).curvature));
      }
      if (maxCurv < 0.015) {
        straightSpeeds.push(ai.speed);
      } else if (maxCurv > 0.08) {
        cornerSpeeds.push(ai.speed);
      }
    }
  }

  assert.ok(straightSpeeds.length > 10, 'expected straight samples');
  assert.ok(cornerSpeeds.length > 10, 'expected high-curvature corner samples');

  const avgStraight = straightSpeeds.reduce((sum, v) => sum + v, 0) / straightSpeeds.length;
  const avgCorner = cornerSpeeds.reduce((sum, v) => sum + v, 0) / cornerSpeeds.length;

  assert.ok(
    avgCorner < avgStraight - 4,
    `expected AI to slow in corners (corner avg ${avgCorner.toFixed(1)} vs straight avg ${avgStraight.toFixed(1)})`,
  );
  assert.ok(ai.totalDistance > track.totalLength * 1.5, 'AI should complete laps cleanly');
  assert.ok(ai.lap >= 2, `expected AI on lap >= 2, got ${ai.lap}`);
});

test('completing totalLaps transitions race to finished with sorted standings', () => {
  const track = makeTestOvalTrack({ rx: 35, rz: 18, segments: 180 });
  const state = createRaceState(track, { difficulty: 'chill', laps: 2 });
  advanceSteps(state, track, {}, 3.05, 0.05);

  let steps = 0;
  while (state.phase !== 'finished' && steps < 1000) {
    stepRace(state, track, { throttle: 1 }, 0.05);
    steps += 1;
  }

  assert.equal(state.phase, 'finished', 'race should finish within 50s');
  const player = state.racers.find((racer) => racer.isPlayer);
  assert.equal(player.finished, true);
  assert.ok(Number.isFinite(player.finishTime) && player.finishTime > 0);
  assert.equal(player.lap, 2);

  assert.equal(state.standings.length, 4);
  for (let i = 0; i < state.standings.length; i += 1) {
    const entry = state.standings[i];
    assert.equal(entry.position, i + 1);
    assert.ok(Number.isFinite(entry.finishTime) && entry.finishTime > 0);
    assert.match(formatRaceTime(entry.finishTime), /^\d+:\d{2}\.\d{2}$/);
    if (i > 0) {
      assert.ok(
        state.standings[i - 1].finishTime <= entry.finishTime,
        'standings must be sorted by finishTime ascending',
      );
    }
  }

  const playerRank = state.standings.findIndex((racer) => racer.isPlayer) + 1;
  assert.equal(state.playerPosition, playerRank);

  // Post-finish stepping preserves elapsed and finish times while karts coast safely
  const frozenElapsed = state.elapsed;
  const frozenPlayerTime = player.finishTime;
  advanceSteps(state, track, { throttle: 1 }, 0.5, 0.05);
  assert.equal(state.phase, 'finished');
  assert.equal(state.elapsed, frozenElapsed);
  assert.equal(player.finishTime, frozenPlayerTime);
});

test('samplePose delegates to trackData.sampleAt when provided', () => {
  let calledWith = null;
  const customTrack = {
    totalLength: 200,
    roadWidth: 14,
    sampleAt(s) {
      calledWith = s;
      return {
        x: 10,
        y: 2,
        z: 30,
        tx: 0,
        ty: 0,
        tz: 1,
        nx: -1,
        nz: 0,
        curvature: 0.04,
      };
    },
  };

  const pose = samplePose(customTrack, 42);
  assert.equal(calledWith, 42);
  assert.equal(pose.x, 10);
  assert.equal(pose.y, 2);
  assert.equal(pose.z, 30);
  assert.equal(pose.curvature, 0.04);
  assert.equal(pose.yaw, 0);
});

test('integration: STARTER_CIRCUIT_STROKES from track-builder runs a full 3-lap race with AI', () => {
  const track = buildTrackData(STARTER_CIRCUIT_STROKES);
  assert.equal(track.ok, true);
  assert.equal(track.hasBridge, true);
  const state = createRaceState(track, { difficulty: 'club', laps: 3 });
  advanceSteps(state, track, {}, 3.1, 0.05);
  assert.equal(state.phase, 'racing');

  let steps = 0;
  let sawElevatedPose = false;
  while (state.phase !== 'finished' && steps < 2500) {
    stepRace(state, track, { throttle: 1 }, 0.05);
    if (state.racers.some(r => r.pose.y > 2.5)) sawElevatedPose = true;
    steps += 1;
  }

  assert.equal(state.phase, 'finished', 'starter circuit race should finish cleanly');
  assert.equal(sawElevatedPose, true, 'racers should climb over the figure-8 overpass bridge');
  assert.equal(state.standings.length, 4);
  for (const r of state.racers) {
    assert.ok(Number.isFinite(r.pose.x) && Number.isFinite(r.pose.y) && Number.isFinite(r.pose.z));
  }
});
