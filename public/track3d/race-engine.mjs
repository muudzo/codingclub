export const TOTAL_LAPS = 3;

export const DIFFICULTIES = Object.freeze({
  chill: Object.freeze({
    label: 'Chill',
    aiTopSpeed: 34,
    aiAccel: 22,
    cornerFactor: 0.88,
    rubberBand: 0.08,
  }),
  club: Object.freeze({
    label: 'Club',
    aiTopSpeed: 41,
    aiAccel: 27,
    cornerFactor: 0.94,
    rubberBand: 0.12,
  }),
  pro: Object.freeze({
    label: 'Pro',
    aiTopSpeed: 47,
    aiAccel: 32,
    cornerFactor: 1.0,
    rubberBand: 0.15,
  }),
});

export const RACER_PRESETS = Object.freeze([
  Object.freeze({
    id: 'player',
    name: 'You',
    isPlayer: true,
    color: '#7d0c14',
    accent: '#f4f4f4',
  }),
  Object.freeze({
    id: 'ai-1',
    name: 'Cobalt',
    isPlayer: false,
    color: '#2d6cdf',
    accent: '#f4f4f4',
    speedBias: 1.02,
    preferredLane: -0.28,
  }),
  Object.freeze({
    id: 'ai-2',
    name: 'Coral',
    isPlayer: false,
    color: '#e86a58',
    accent: '#f4f4f4',
    speedBias: 0.98,
    preferredLane: 0.28,
  }),
  Object.freeze({
    id: 'ai-3',
    name: 'Mint',
    isPlayer: false,
    color: '#2f9e6f',
    accent: '#f4f4f4',
    speedBias: 0.94,
    preferredLane: 0.0,
  }),
]);

const MAX_DT = 0.05;
const COUNTDOWN_SECONDS = 3.0;
const GRID_OFFSETS = [6, 8.5, 11, 13.5];
const GRID_LANE_SIGNS = [-1, 1, -1, 1];
const GRID_LATERAL_RATIO = 0.18;

const PLAYER_PHYSICS = Object.freeze({
  baseTopSpeed: 45,
  boostTopSpeed: 60,
  accel: 30,
  brake: 42,
  reverseMax: -12,
  coastDrag: 9.5,
  boostDecayRate: 2.5,
  steerRate: 2.35,
  maxHeadingOffset: 0.85,
  selfCenterRate: 2.1,
  activeSteerCenterRate: 0.55,
  steerVisualRate: 7.5,
  wallHeadingDamp: 0.35,
  wallSpeedScrub: 0.92,
  wallMargin: 1.15,
  minMaxLat: 2.2,
});

const AI_CONFIG = Object.freeze({
  lookaheadDistances: [10, 22, 36],
  minCornerSpeed: 16,
  curvatureScale: 7.5,
  rubberBandRange: 80,
  decel: 34,
  boostSpeedBonus: 12,
  overtakeRange: 12,
  overtakeLatWindow: 2.6,
  overtakeShift: 2.6,
  laneSteerGain: 0.34,
  maxHeadingOffset: 0.55,
  headingBlendRate: 5.5,
});

const BOOST_CONFIG = Object.freeze({
  sThreshold: 4.5,
  lateralThreshold: 3.5,
  duration: 1.4,
  retriggerThreshold: 1.0,
  speedKick: 6,
});

const SEPARATION_CONFIG = Object.freeze({
  sThreshold: 3.2,
  lateralThreshold: 2.1,
  pushRate: 4.8,
});

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function wrapS(s, totalLength) {
  if (!Number.isFinite(totalLength) || totalLength <= 0) return 0;
  const wrapped = s % totalLength;
  return wrapped < 0 ? wrapped + totalLength : wrapped;
}

function cyclicDeltaS(fromS, toS, totalLength) {
  if (!Number.isFinite(totalLength) || totalLength <= 0) return 0;
  let diff = wrapS(toS, totalLength) - wrapS(fromS, totalLength);
  const half = totalLength * 0.5;
  if (diff > half) diff -= totalLength;
  if (diff < -half) diff += totalLength;
  return diff;
}

function getMaxLateral(trackData) {
  const roadWidth = Number.isFinite(trackData?.roadWidth) ? trackData.roadWidth : 12;
  return Math.max(PLAYER_PHYSICS.minMaxLat, roadWidth * 0.5 - PLAYER_PHYSICS.wallMargin);
}

function readVec3(item) {
  if (!item) return { x: 0, y: 0, z: 0 };
  if (Array.isArray(item)) {
    return {
      x: Number(item[0]) || 0,
      y: Number(item[1]) || 0,
      z: Number(item[2]) || 0,
    };
  }
  if ('tx' in item || 'ty' in item || 'tz' in item) {
    return {
      x: Number(item.tx) || 0,
      y: Number(item.ty) || 0,
      z: Number(item.tz) || 0,
    };
  }
  return {
    x: Number(item.x) || 0,
    y: Number(item.y) || 0,
    z: Number(item.z) || 0,
  };
}

function computeRightNormalXZ(tx, tz) {
  const len = Math.hypot(tx, tz);
  if (len < 1e-6) return { nx: -1, nz: 0 };
  return { nx: -tz / len, nz: tx / len };
}

function readNormalXZ(item, tx, tz) {
  if (!item) return computeRightNormalXZ(tx, tz);
  let nx;
  let nz;
  if (Array.isArray(item)) {
    nx = Number(item[0]) || 0;
    nz = item.length >= 3 ? Number(item[2]) || 0 : Number(item[1]) || 0;
  } else if ('nx' in item || 'nz' in item) {
    nx = Number(item.nx) || 0;
    nz = Number(item.nz) || 0;
  } else {
    nx = Number(item.x) || 0;
    nz = Number(item.z) || 0;
  }
  const len = Math.hypot(nx, nz);
  if (len < 1e-6) return computeRightNormalXZ(tx, tz);
  return { nx: nx / len, nz: nz / len };
}

function findSegmentIndex(lengths, targetS, pointCount) {
  let lo = 0;
  let hi = Math.min(lengths.length - 1, pointCount - 1);
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (lengths[mid] <= targetS) {
      lo = mid;
    } else {
      hi = mid - 1;
    }
  }
  return lo;
}

export function samplePose(trackData, s) {
  if (trackData && typeof trackData.sampleAt === 'function') {
    const sample = trackData.sampleAt(s);
    const tx = Number(sample.tx) || 0;
    const ty = Number(sample.ty) || 0;
    const tz = Number(sample.tz) || 0;
    const norm = readNormalXZ(
      { nx: sample.nx, nz: sample.nz },
      tx,
      tz,
    );
    return {
      x: Number(sample.x) || 0,
      y: Number(sample.y) || 0,
      z: Number(sample.z) || 0,
      tx,
      ty,
      tz,
      nx: norm.nx,
      nz: norm.nz,
      curvature: Number(sample.curvature) || 0,
      yaw: Number.isFinite(sample.yaw) ? sample.yaw : Math.atan2(tx, tz),
    };
  }

  const points = trackData?.points;
  const totalLength = Number(trackData?.totalLength) || 0;
  if (!Array.isArray(points) || points.length === 0) {
    return { x: 0, y: 0, z: 0, tx: 0, ty: 0, tz: 1, nx: -1, nz: 0, curvature: 0, yaw: 0 };
  }

  const count = points.length;
  const targetS = wrapS(s, totalLength > 0 ? totalLength : count);
  const lengths = Array.isArray(trackData.lengths) && trackData.lengths.length >= count
    ? trackData.lengths
    : null;

  let i0;
  let i1;
  let t;

  if (lengths && totalLength > 0) {
    i0 = findSegmentIndex(lengths, targetS, count);
    const hasClosingLength = lengths.length > count;
    const segStart = lengths[i0];
    const segEnd = i0 + 1 < lengths.length ? lengths[i0 + 1] : totalLength;
    i1 = i0 + 1 < count ? i0 + 1 : (hasClosingLength ? 0 : (i0 + 1) % count);
    const span = segEnd - segStart;
    t = span > 1e-6 ? clamp((targetS - segStart) / span, 0, 1) : 0;
  } else {
    const denom = totalLength > 0 ? totalLength : count;
    const scaled = (targetS / denom) * count;
    i0 = Math.floor(scaled) % count;
    i1 = (i0 + 1) % count;
    t = scaled - Math.floor(scaled);
  }

  const p0 = readVec3(points[i0]);
  const p1 = readVec3(points[i1]);
  const x = lerp(p0.x, p1.x, t);
  const y = lerp(p0.y, p1.y, t);
  const z = lerp(p0.z, p1.z, t);

  const tangents = trackData.tangents;
  let tx;
  let ty;
  let tz;
  if (Array.isArray(tangents) && tangents.length === count) {
    const t0 = readVec3(tangents[i0]);
    const t1 = readVec3(tangents[i1]);
    tx = lerp(t0.x, t1.x, t);
    ty = lerp(t0.y, t1.y, t);
    tz = lerp(t0.z, t1.z, t);
  } else {
    tx = p1.x - p0.x;
    ty = p1.y - p0.y;
    tz = p1.z - p0.z;
  }
  const tLen = Math.hypot(tx, ty, tz);
  if (tLen > 1e-6) {
    tx /= tLen;
    ty /= tLen;
    tz /= tLen;
  } else {
    tx = 0;
    ty = 0;
    tz = 1;
  }

  const normals = trackData.normals;
  let nx;
  let nz;
  if (Array.isArray(normals) && normals.length === count) {
    const n0 = readNormalXZ(normals[i0], tx, tz);
    const n1 = readNormalXZ(normals[i1], tx, tz);
    const mixX = lerp(n0.nx, n1.nx, t);
    const mixZ = lerp(n0.nz, n1.nz, t);
    const nLen = Math.hypot(mixX, mixZ);
    if (nLen > 1e-6) {
      nx = mixX / nLen;
      nz = mixZ / nLen;
    } else {
      const fallback = computeRightNormalXZ(tx, tz);
      nx = fallback.nx;
      nz = fallback.nz;
    }
  } else {
    const fallback = computeRightNormalXZ(tx, tz);
    nx = fallback.nx;
    nz = fallback.nz;
  }

  const curvatures = trackData.curvatures;
  const curvature = Array.isArray(curvatures) && curvatures.length === count
    ? lerp(Number(curvatures[i0]) || 0, Number(curvatures[i1]) || 0, t)
    : 0;

  return {
    x,
    y,
    z,
    tx,
    ty,
    tz,
    nx,
    nz,
    curvature,
    yaw: Math.atan2(tx, tz),
  };
}

export function formatRaceTime(seconds) {
  const safe = Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
  const totalCentiseconds = Math.round(safe * 100);
  const minutes = Math.floor(totalCentiseconds / 6000);
  const secs = Math.floor((totalCentiseconds % 6000) / 100);
  const centis = totalCentiseconds % 100;
  return `${minutes}:${String(secs).padStart(2, '0')}.${String(centis).padStart(2, '0')}`;
}

function updateRacerPose(racer, trackData, dt = 0) {
  const sample = samplePose(trackData, racer.s);
  const pitch = -Math.asin(clamp(sample.ty, -0.5, 0.5));
  const roll = clamp(
    racer.steerAngle * 0.14 * (racer.speed / PLAYER_PHYSICS.baseTopSpeed),
    -0.18,
    0.18,
  );
  racer.pose = {
    x: sample.x + sample.nx * racer.lateral,
    y: sample.y,
    z: sample.z + sample.nz * racer.lateral,
    yaw: sample.yaw - racer.headingOffset,
    pitch,
    roll,
  };
  if (dt > 0) {
    racer.wheelSpin += racer.speed * dt * 1.4;
  }
}

function updateStandings(state) {
  const sorted = [...state.racers].sort((a, b) => {
    const timeA = a.finished ? a.finishTime : Infinity;
    const timeB = b.finished ? b.finishTime : Infinity;
    if (timeA !== timeB) return timeA - timeB;
    return b.totalDistance - a.totalDistance;
  });

  sorted.forEach((racer, index) => {
    racer.position = index + 1;
  });

  state.standings = sorted;
  const player = state.racers.find((racer) => racer.isPlayer);
  state.playerPosition = player ? player.position : 1;
}

export function createRaceState(trackData, { difficulty = 'club', laps = TOTAL_LAPS } = {}) {
  const diffKey = DIFFICULTIES[difficulty] ? difficulty : 'club';
  const totalLaps = Math.max(1, Math.floor(Number.isFinite(laps) ? laps : TOTAL_LAPS));
  const totalLength = Number(trackData?.totalLength) || 100;
  const maxLat = getMaxLateral(trackData);
  const roadWidth = Number.isFinite(trackData?.roadWidth) ? trackData.roadWidth : 12;
  const gridLateral = clamp(roadWidth * GRID_LATERAL_RATIO, 0, maxLat * 0.85);

  const racers = RACER_PRESETS.map((preset, index) => {
    const gridOffset = GRID_OFFSETS[index] ?? 6 + index * 2.5;
    const laneSign = GRID_LANE_SIGNS[index] ?? (index % 2 === 0 ? -1 : 1);
    const lateral = laneSign * gridLateral;
    const s = wrapS(totalLength - gridOffset, totalLength);
    const aiProfile = preset.isPlayer
      ? null
      : {
          speedBias: preset.speedBias,
          preferredLane: preset.preferredLane,
        };

    const racer = {
      id: preset.id,
      name: preset.name,
      isPlayer: preset.isPlayer,
      color: preset.color,
      accent: preset.accent,
      s,
      lateral,
      speed: 0,
      headingOffset: 0,
      steerAngle: 0,
      lap: 0,
      totalDistance: -gridOffset,
      finished: false,
      finishTime: null,
      boostTimer: 0,
      wheelSpin: 0,
      position: index + 1,
      pose: { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0 },
      aiProfile,
    };

    updateRacerPose(racer, trackData, 0);
    return racer;
  });

  const state = {
    phase: 'countdown',
    countdown: COUNTDOWN_SECONDS,
    elapsed: 0,
    difficulty: diffKey,
    totalLaps,
    racers,
    standings: [],
    playerPosition: 1,
    wrongWay: false,
  };

  updateStandings(state);
  return state;
}

function applyCoastDrag(speed, dragRate, dt) {
  const drop = dragRate * dt;
  if (Math.abs(speed) <= drop) return 0;
  return speed - Math.sign(speed) * drop;
}

function stepPlayerRacer(racer, trackData, input, maxLat, dt) {
  if (input.reset) {
    racer.lateral = 0;
    racer.headingOffset = 0;
    racer.steerAngle = 0;
    racer.speed = 0;
    racer.boostTimer = 0;
    return;
  }

  racer.boostTimer = Math.max(0, racer.boostTimer - dt);
  const isBoosted = racer.boostTimer > 0;
  const topSpeed = isBoosted ? PLAYER_PHYSICS.boostTopSpeed : PLAYER_PHYSICS.baseTopSpeed;

  if (input.throttle > 0) {
    const accelRate = PLAYER_PHYSICS.accel * (isBoosted ? 1.25 : 1) * input.throttle;
    if (racer.speed < topSpeed) {
      racer.speed = Math.min(topSpeed, racer.speed + accelRate * dt);
    } else {
      racer.speed -= (racer.speed - topSpeed) * Math.min(1, dt * PLAYER_PHYSICS.boostDecayRate);
    }
  }

  if (input.brake > 0) {
    if (racer.speed > 0.5) {
      racer.speed = Math.max(0, racer.speed - PLAYER_PHYSICS.brake * input.brake * dt);
    } else {
      racer.speed = Math.max(
        PLAYER_PHYSICS.reverseMax,
        racer.speed - PLAYER_PHYSICS.accel * 0.65 * input.brake * dt,
      );
    }
  }

  if (input.throttle === 0 && input.brake === 0) {
    racer.speed = applyCoastDrag(racer.speed, PLAYER_PHYSICS.coastDrag, dt);
  }

  racer.speed = clamp(
    racer.speed,
    PLAYER_PHYSICS.reverseMax,
    PLAYER_PHYSICS.boostTopSpeed + BOOST_CONFIG.speedKick,
  );

  const steerInput = input.right - input.left;
  racer.steerAngle += (steerInput - racer.steerAngle) * Math.min(1, dt * PLAYER_PHYSICS.steerVisualRate);

  const speedSteerScale = clamp(Math.abs(racer.speed) / 14, 0.15, 1);
  const reverseSign = racer.speed >= -0.1 ? 1 : -1;
  if (Math.abs(steerInput) > 0.01) {
    racer.headingOffset += steerInput * reverseSign * PLAYER_PHYSICS.steerRate * speedSteerScale * dt;
  }

  const centerRate = Math.abs(steerInput) > 0.01
    ? PLAYER_PHYSICS.activeSteerCenterRate
    : PLAYER_PHYSICS.selfCenterRate;
  const speedCenterScale = clamp(Math.abs(racer.speed) / 25, 0, 1);
  racer.headingOffset *= Math.max(0, 1 - centerRate * speedCenterScale * dt);
  racer.headingOffset = clamp(
    racer.headingOffset,
    -PLAYER_PHYSICS.maxHeadingOffset,
    PLAYER_PHYSICS.maxHeadingOffset,
  );

  const ds = racer.speed * Math.cos(racer.headingOffset) * dt;
  const dLat = racer.speed * Math.sin(racer.headingOffset) * dt;

  racer.s = wrapS(racer.s + ds, trackData.totalLength);
  racer.totalDistance += ds;
  racer.lateral += dLat;

  if (Math.abs(racer.lateral) > maxLat) {
    racer.lateral = Math.sign(racer.lateral) * maxLat;
    racer.headingOffset *= PLAYER_PHYSICS.wallHeadingDamp;
    racer.speed *= PLAYER_PHYSICS.wallSpeedScrub;
  }
}

function stepAiRacer(racer, racers, player, trackData, diff, maxLat, dt) {
  racer.boostTimer = Math.max(0, racer.boostTimer - dt);

  let maxCurvature = 0;
  for (const lookahead of AI_CONFIG.lookaheadDistances) {
    const sample = samplePose(trackData, racer.s + lookahead);
    const absCurvature = Math.abs(sample.curvature);
    if (absCurvature > maxCurvature) {
      maxCurvature = absCurvature;
    }
  }

  const bias = racer.aiProfile?.speedBias ?? 1;
  let effectiveTop = diff.aiTopSpeed * bias;

  if (player) {
    const gap = player.totalDistance - racer.totalDistance;
    const band = clamp(gap / AI_CONFIG.rubberBandRange, -1, 1);
    effectiveTop *= 1 + band * diff.rubberBand;
  }

  const curvatureFactor = AI_CONFIG.curvatureScale / Math.max(0.5, diff.cornerFactor);
  let targetSpeed = Math.max(
    AI_CONFIG.minCornerSpeed,
    effectiveTop / (1 + maxCurvature * curvatureFactor),
  );
  if (racer.boostTimer > 0) {
    targetSpeed += AI_CONFIG.boostSpeedBonus;
  }

  if (racer.speed < targetSpeed) {
    const accelRate = diff.aiAccel * (racer.boostTimer > 0 ? 1.3 : 1);
    racer.speed = Math.min(targetSpeed, racer.speed + accelRate * dt);
  } else {
    racer.speed = Math.max(targetSpeed, racer.speed - AI_CONFIG.decel * dt);
  }

  let targetLat = (racer.aiProfile?.preferredLane ?? 0) * maxLat;
  let closestBlocker = null;
  let closestDelta = Infinity;

  for (const other of racers) {
    if (other === racer) continue;
    const deltaS = cyclicDeltaS(racer.s, other.s, trackData.totalLength);
    if (deltaS <= 0 || deltaS > AI_CONFIG.overtakeRange) continue;
    if (other.speed > racer.speed + 2) continue;
    if (Math.abs(other.lateral - racer.lateral) >= AI_CONFIG.overtakeLatWindow) continue;
    if (deltaS < closestDelta) {
      closestDelta = deltaS;
      closestBlocker = other;
    }
  }

  if (closestBlocker) {
    const shiftDir = closestBlocker.lateral >= 0 ? -1 : 1;
    targetLat = closestBlocker.lateral + shiftDir * AI_CONFIG.overtakeShift;
  }

  const safeLaneLimit = maxLat * 0.88;
  targetLat = clamp(targetLat, -safeLaneLimit, safeLaneLimit);

  const desiredHeading = clamp(
    (targetLat - racer.lateral) * AI_CONFIG.laneSteerGain,
    -AI_CONFIG.maxHeadingOffset,
    AI_CONFIG.maxHeadingOffset,
  );
  racer.headingOffset += (desiredHeading - racer.headingOffset) * Math.min(1, dt * AI_CONFIG.headingBlendRate);
  racer.steerAngle = clamp(racer.headingOffset / AI_CONFIG.maxHeadingOffset, -1, 1);

  const ds = racer.speed * Math.cos(racer.headingOffset) * dt;
  const dLat = racer.speed * Math.sin(racer.headingOffset) * dt;

  racer.s = wrapS(racer.s + ds, trackData.totalLength);
  racer.totalDistance += ds;
  racer.lateral = clamp(racer.lateral + dLat, -maxLat, maxLat);
}

function applyBoostPads(racers, trackData, diff) {
  const boostPads = trackData?.features?.boostPads;
  if (!Array.isArray(boostPads) || boostPads.length === 0) return;

  for (const racer of racers) {
    for (const pad of boostPads) {
      const ds = Math.abs(cyclicDeltaS(racer.s, Number(pad.s) || 0, trackData.totalLength));
      const dLat = Math.abs(racer.lateral - (Number(pad.lateral) || 0));
      if (ds < BOOST_CONFIG.sThreshold && dLat < BOOST_CONFIG.lateralThreshold) {
        const shouldKick = racer.boostTimer < BOOST_CONFIG.retriggerThreshold;
        racer.boostTimer = Math.max(racer.boostTimer, BOOST_CONFIG.duration);
        if (shouldKick) {
          const maxCap = racer.isPlayer
            ? PLAYER_PHYSICS.boostTopSpeed
            : diff.aiTopSpeed * (racer.aiProfile?.speedBias ?? 1) + AI_CONFIG.boostSpeedBonus;
          racer.speed = Math.min(maxCap, racer.speed + BOOST_CONFIG.speedKick);
        }
        break;
      }
    }
  }
}

function separateRacers(racers, trackData, maxLat, dt) {
  for (let i = 0; i < racers.length; i += 1) {
    for (let j = i + 1; j < racers.length; j += 1) {
      const a = racers[i];
      const b = racers[j];
      const ds = Math.abs(cyclicDeltaS(a.s, b.s, trackData.totalLength));
      if (ds >= SEPARATION_CONFIG.sThreshold) continue;

      const dLat = b.lateral - a.lateral;
      const absDLat = Math.abs(dLat);
      if (absDLat >= SEPARATION_CONFIG.lateralThreshold) continue;

      const dir = absDLat > 1e-4 ? Math.sign(dLat) : (i % 2 === 0 ? 1 : -1);
      const overlap = SEPARATION_CONFIG.lateralThreshold - absDLat;
      const nudge = Math.min(overlap * 0.5, SEPARATION_CONFIG.pushRate * dt);
      a.lateral = clamp(a.lateral - dir * nudge, -maxLat, maxLat);
      b.lateral = clamp(b.lateral + dir * nudge, -maxLat, maxLat);
    }
  }
}

function projectRemainingFinishTimes(state, trackData) {
  const raceDistance = state.totalLaps * trackData.totalLength;
  const unfinished = state.racers
    .filter((racer) => !racer.finished)
    .sort((a, b) => b.totalDistance - a.totalDistance);

  let minProjectedTime = state.elapsed + 0.01;
  for (const racer of unfinished) {
    const remainingDist = Math.max(0, raceDistance - racer.totalDistance);
    const projectedSpeed = Math.max(20, racer.speed);
    const projectedTime = Math.max(minProjectedTime, state.elapsed + remainingDist / projectedSpeed);
    racer.finishTime = projectedTime;
    minProjectedTime = projectedTime + 0.01;
  }
}

function stepFinishedCoast(state, trackData, maxLat, dt) {
  state.wrongWay = false;
  for (const racer of state.racers) {
    racer.boostTimer = Math.max(0, racer.boostTimer - dt);
    racer.speed = applyCoastDrag(racer.speed, PLAYER_PHYSICS.coastDrag * 1.4, dt);
    racer.headingOffset *= Math.max(0, 1 - 3 * dt);
    racer.steerAngle *= Math.max(0, 1 - 4 * dt);

    const ds = racer.speed * Math.cos(racer.headingOffset) * dt;
    const dLat = racer.speed * Math.sin(racer.headingOffset) * dt;
    racer.s = wrapS(racer.s + ds, trackData.totalLength);
    racer.lateral = clamp(racer.lateral + dLat, -maxLat, maxLat);
    updateRacerPose(racer, trackData, dt);
  }
}

export function stepRace(state, trackData, input, dt) {
  const clampedDt = clamp(Number.isFinite(dt) ? dt : 0, 0, MAX_DT);
  const maxLat = getMaxLateral(trackData);

  if (state.phase === 'countdown') {
    state.countdown -= clampedDt;
    if (state.countdown <= 0) {
      state.countdown = 0;
      state.phase = 'racing';
      for (const racer of state.racers) {
        racer.lap = 1;
      }
    }
    for (const racer of state.racers) {
      updateRacerPose(racer, trackData, 0);
    }
    return state;
  }

  if (state.phase === 'finished') {
    stepFinishedCoast(state, trackData, maxLat, clampedDt);
    return state;
  }

  const safeInput = {
    throttle: clamp(Number(input?.throttle) || 0, 0, 1),
    brake: clamp(Number(input?.brake) || 0, 0, 1),
    left: clamp(Number(input?.left) || 0, 0, 1),
    right: clamp(Number(input?.right) || 0, 0, 1),
    reset: Boolean(input?.reset),
  };

  state.elapsed += clampedDt;
  const diff = DIFFICULTIES[state.difficulty] || DIFFICULTIES.club;
  const player = state.racers.find((racer) => racer.isPlayer) || null;

  for (const racer of state.racers) {
    if (racer.isPlayer) {
      stepPlayerRacer(racer, trackData, safeInput, maxLat, clampedDt);
    } else {
      stepAiRacer(racer, state.racers, player, trackData, diff, maxLat, clampedDt);
    }
  }

  applyBoostPads(state.racers, trackData, diff);
  separateRacers(state.racers, trackData, maxLat, clampedDt);

  const raceDistance = state.totalLaps * trackData.totalLength;
  for (const racer of state.racers) {
    racer.lap = Math.min(
      state.totalLaps,
      Math.floor(Math.max(0, racer.totalDistance) / trackData.totalLength) + 1,
    );
    if (!racer.finished && racer.totalDistance >= raceDistance) {
      racer.finished = true;
      racer.finishTime = state.elapsed;
    }
    updateRacerPose(racer, trackData, clampedDt);
  }

  state.wrongWay = Boolean(player && player.speed < -2.5);

  if (player && player.finished) {
    state.phase = 'finished';
    projectRemainingFinishTimes(state, trackData);
  }

  updateStandings(state);
  return state;
}
