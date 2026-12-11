export const SKETCH_WIDTH = 800;
export const SKETCH_HEIGHT = 500;
export const WORLD_SCALE = 0.25;
export const DEFAULT_ROAD_WIDTH = 14;
export const MIN_TRACK_LENGTH = 80;
export const TRACK_SAMPLES = 240;

const LINE_CHAIN_TOLERANCE_PX = 35;
const CROSSING_MIN_INDEX_GAP = 16;
const BRIDGE_PEAK_HEIGHT = 7.5;
const BRIDGE_MIN_CLEARANCE = 5.2;
const BRIDGE_RAMP_MIN_SAMPLES = 24;
const BRIDGE_RAMP_MAX_SAMPLES = 44;
const BRIDGE_PILLAR_MIN_Y = 1.8;
const BRIDGE_PILLAR_STEP = 6;
const ROAD_FEATURE_FACTOR = 0.72;
const INVALID_TRACK_REASON = 'Draw a larger loop, circle, or box to build your race track.';

function round1(value) {
  return Math.round(value * 10) / 10;
}

function buildStarterFigure8Points(segments = 35) {
  const points = [];
  const startAngle = -Math.PI / 4;
  for (let i = 0; i <= segments; i += 1) {
    const t = startAngle + (i / segments) * Math.PI * 2;
    const x = round1(400 + 295 * Math.cos(t));
    const y = round1(250 + 185 * Math.sin(2 * t));
    points.push([x, y]);
  }
  return points;
}

export const STARTER_CIRCUIT_STROKES = [
  {
    tool: 'pen',
    color: '#7d0c14',
    width: 5,
    points: buildStarterFigure8Points(35),
  },
  // Two boost pads placed directly along the straightaways
  { tool: 'rect', color: '#9c6b19', width: 5, from: [586, 422], to: [630, 448] },
  { tool: 'rect', color: '#9c6b19', width: 5, from: [170, 52], to: [214, 78] },
  // Two grandstands outside the track
  { tool: 'rect', color: '#4a5568', width: 9, from: [352, 24], to: [448, 66] },
  { tool: 'rect', color: '#7d0c14', width: 9, from: [352, 434], to: [448, 476] },
  // Four stylized trees placed in the infield and outer meadow
  { tool: 'circle', color: '#1f1c1c', width: 5, from: [228, 232], to: [264, 268] },
  { tool: 'circle', color: '#4a5568', width: 5, from: [536, 232], to: [572, 268] },
  { tool: 'circle', color: '#9c6b19', width: 2, from: [44, 52], to: [78, 86] },
  { tool: 'circle', color: '#7d0c14', width: 2, from: [722, 414], to: [756, 448] },
];

function isFinitePointPair(pair) {
  return (
    Array.isArray(pair) &&
    pair.length >= 2 &&
    Number.isFinite(Number(pair[0])) &&
    Number.isFinite(Number(pair[1]))
  );
}

function canvasToWorld(x, y) {
  return {
    x: (Number(x) - SKETCH_WIDTH / 2) * WORLD_SCALE,
    z: (Number(y) - SKETCH_HEIGHT / 2) * WORLD_SCALE,
  };
}

function dist2D(a, b) {
  return Math.hypot(b.x - a.x, b.z - a.z);
}

function dist3D(a, b) {
  return Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
}

function closedPolylinePerimeter(pts) {
  if (pts.length < 2) return 0;
  let total = 0;
  for (let i = 0; i < pts.length; i += 1) {
    total += dist2D(pts[i], pts[(i + 1) % pts.length]);
  }
  return total;
}

function deduplicatePoints(pts, minDist = 0.15) {
  const out = [];
  for (const pt of pts) {
    if (out.length === 0 || dist2D(out[out.length - 1], pt) >= minDist) {
      out.push(pt);
    }
  }
  if (out.length > 2 && dist2D(out[0], out[out.length - 1]) < minDist * 3) {
    out.pop();
  }
  return out;
}

function sampleCircleWorld(from, to, count = 48) {
  const x1 = Number(from[0]);
  const y1 = Number(from[1]);
  const x2 = Number(to[0]);
  const y2 = Number(to[1]);
  const cx = (x1 + x2) / 2;
  const cy = (y1 + y2) / 2;
  const r = Math.hypot(x2 - x1, y2 - y1) / 2;
  if (r < 1) return [];
  const pts = [];
  for (let i = 0; i < count; i += 1) {
    const angle = (i / count) * Math.PI * 2;
    pts.push(canvasToWorld(cx + Math.cos(angle) * r, cy + Math.sin(angle) * r));
  }
  return pts;
}

function sampleRoundedRectWorld(from, to, totalPoints = 32) {
  const x1 = Number(from[0]);
  const y1 = Number(from[1]);
  const x2 = Number(to[0]);
  const y2 = Number(to[1]);
  const minX = Math.min(x1, x2);
  const maxX = Math.max(x1, x2);
  const minY = Math.min(y1, y2);
  const maxY = Math.max(y1, y2);
  const w = maxX - minX;
  const h = maxY - minY;
  if (w < 2 || h < 2) return [];

  const r = Math.min(w, h) * 0.16;
  const corners = [
    { cx: maxX - r, cy: minY + r, start: -Math.PI / 2, end: 0 },
    { cx: maxX - r, cy: maxY - r, start: 0, end: Math.PI / 2 },
    { cx: minX + r, cy: maxY - r, start: Math.PI / 2, end: Math.PI },
    { cx: minX + r, cy: minY + r, start: Math.PI, end: (Math.PI * 3) / 2 },
  ];

  // Build dense rounded-rect contour, then uniformly resample to totalPoints
  const contour = [];
  const arcSteps = 6;
  for (const corner of corners) {
    for (let s = 0; s <= arcSteps; s += 1) {
      const a = corner.start + (s / arcSteps) * (corner.end - corner.start);
      contour.push(canvasToWorld(corner.cx + Math.cos(a) * r, corner.cy + Math.sin(a) * r));
    }
  }
  return resampleClosed2D(deduplicatePoints(contour, 0.05), totalPoints);
}

function resampleClosed2D(pts, count) {
  if (pts.length < 2) return pts.slice();
  const n = pts.length;
  const cum = [0];
  for (let i = 0; i < n; i += 1) {
    cum.push(cum[i] + dist2D(pts[i], pts[(i + 1) % n]));
  }
  const total = cum[n];
  if (total < 1e-6) return pts.slice(0, count);

  const out = [];
  let seg = 0;
  for (let k = 0; k < count; k += 1) {
    const target = (k / count) * total;
    while (seg < n - 1 && cum[seg + 1] < target) {
      seg += 1;
    }
    const segLen = cum[seg + 1] - cum[seg];
    const t = segLen > 1e-6 ? (target - cum[seg]) / segLen : 0;
    const a = pts[seg];
    const b = pts[(seg + 1) % n];
    out.push({
      x: a.x + (b.x - a.x) * t,
      z: a.z + (b.z - a.z) * t,
    });
  }
  return out;
}

function chainLineStrokes(lineEntries) {
  const used = new Set();
  const chains = [];
  const tolSq = LINE_CHAIN_TOLERANCE_PX * LINE_CHAIN_TOLERANCE_PX;

  const pxDistSq = (a, b) => {
    const dx = a[0] - b[0];
    const dy = a[1] - b[1];
    return dx * dx + dy * dy;
  };

  for (const entry of lineEntries) {
    if (used.has(entry.index)) continue;
    used.add(entry.index);
    const pts = [entry.from, entry.to];
    const indices = [entry.index];
    let widthSum = entry.width;

    let extended = true;
    while (extended) {
      extended = false;
      for (const other of lineEntries) {
        if (used.has(other.index)) continue;
        const head = pts[0];
        const tail = pts[pts.length - 1];
        if (pxDistSq(tail, other.from) <= tolSq) {
          pts.push(other.to);
          used.add(other.index);
          indices.push(other.index);
          widthSum += other.width;
          extended = true;
        } else if (pxDistSq(tail, other.to) <= tolSq) {
          pts.push(other.from);
          used.add(other.index);
          indices.push(other.index);
          widthSum += other.width;
          extended = true;
        } else if (pxDistSq(head, other.to) <= tolSq) {
          pts.unshift(other.from);
          used.add(other.index);
          indices.push(other.index);
          widthSum += other.width;
          extended = true;
        } else if (pxDistSq(head, other.from) <= tolSq) {
          pts.unshift(other.to);
          used.add(other.index);
          indices.push(other.index);
          widthSum += other.width;
          extended = true;
        }
      }
    }

    const worldPts = deduplicatePoints(
      pts.map(([x, y]) => canvasToWorld(x, y)),
      0.2,
    );
    if (worldPts.length >= 3) {
      chains.push({
        kind: 'lineChain',
        points: worldPts,
        perimeter: closedPolylinePerimeter(worldPts),
        width: widthSum / indices.length,
        color: entry.color,
        sourceIndices: new Set(indices),
      });
    }
  }
  return chains;
}

function mapStrokeWidthToRoadWidth(strokeWidth) {
  const w = Number(strokeWidth);
  if (!Number.isFinite(w)) return DEFAULT_ROAD_WIDTH;
  if (w <= 2) return 11.5;
  if (w <= 5) return 14;
  return 17.5;
}

function catmullRomCentripetal(p0, p1, p2, p3, u) {
  const alpha = 0.5;
  const d01 = Math.max(1e-4, Math.pow(dist2D(p0, p1), alpha));
  const d12 = Math.max(1e-4, Math.pow(dist2D(p1, p2), alpha));
  const d23 = Math.max(1e-4, Math.pow(dist2D(p2, p3), alpha));

  const t0 = 0;
  const t1 = t0 + d01;
  const t2 = t1 + d12;
  const t3 = t2 + d23;
  const t = t1 + u * (t2 - t1);

  const lerpPt = (a, b, ta, tb) => {
    const k = (t - ta) / (tb - ta);
    return {
      x: a.x + (b.x - a.x) * k,
      z: a.z + (b.z - a.z) * k,
    };
  };

  const a1 = lerpPt(p0, p1, t0, t1);
  const a2 = lerpPt(p1, p2, t1, t2);
  const a3 = lerpPt(p2, p3, t2, t3);
  const b1 = lerpPt(a1, a2, t0, t2);
  const b2 = lerpPt(a2, a3, t1, t3);
  return lerpPt(b1, b2, t1, t2);
}

function taubinSmoothClosed2D(pts, iterations = 8, lambda = 0.45, mu = -0.47) {
  let curr = pts.map(p => ({ x: p.x, z: p.z }));
  const n = curr.length;
  if (n < 5) return curr;

  const step = (src, weight) => {
    const out = new Array(n);
    for (let i = 0; i < n; i += 1) {
      const prev = src[(i - 1 + n) % n];
      const p = src[i];
      const next = src[(i + 1) % n];
      const avgX = (prev.x + next.x) * 0.5;
      const avgZ = (prev.z + next.z) * 0.5;
      out[i] = {
        x: p.x + (avgX - p.x) * weight,
        z: p.z + (avgZ - p.z) * weight,
      };
    }
    return out;
  };

  for (let iter = 0; iter < iterations; iter += 1) {
    curr = step(curr, lambda);
    curr = step(curr, mu);
  }
  return curr;
}

function relaxSharpTurnsClosed2D(pts, maxCurvature, maxPasses = 120) {
  let curr = pts.map(p => ({ x: p.x, z: p.z }));
  const n = curr.length;
  if (n < 12) return curr;

  for (let pass = 0; pass < maxPasses; pass += 1) {
    let anySharp = false;
    const nextPts = curr.map(p => ({ x: p.x, z: p.z }));

    for (let i = 0; i < n; i += 1) {
      const prev1 = curr[(i - 1 + n) % n];
      const p = curr[i];
      const next1 = curr[(i + 1) % n];
      const prev2 = curr[(i - 2 + n) % n];
      const next2 = curr[(i + 2) % n];

      const v1x = p.x - prev1.x;
      const v1z = p.z - prev1.z;
      const v2x = next1.x - p.x;
      const v2z = next1.z - p.z;
      const len1 = Math.hypot(v1x, v1z);
      const len2 = Math.hypot(v2x, v2z);
      if (len1 < 1e-4 || len2 < 1e-4) continue;

      const dot = Math.max(-1, Math.min(1, (v1x * v2x + v1z * v2z) / (len1 * len2)));
      const turnAngle = Math.acos(dot);
      const ds = (len1 + len2) * 0.5;
      const localCurv = turnAngle / Math.max(0.25, ds);

      const w1x = p.x - prev2.x;
      const w1z = p.z - prev2.z;
      const w2x = next2.x - p.x;
      const w2z = next2.z - p.z;
      const wLen1 = Math.hypot(w1x, w1z);
      const wLen2 = Math.hypot(w2x, w2z);
      const wDot = wLen1 > 1e-4 && wLen2 > 1e-4
        ? Math.max(-1, Math.min(1, (w1x * w2x + w1z * w2z) / (wLen1 * wLen2)))
        : 1;
      const wideCurv = Math.acos(wDot) / Math.max(0.5, (wLen1 + wLen2) * 0.5);

      const effectiveCurv = Math.max(localCurv, wideCurv);
      if (effectiveCurv > maxCurvature) {
        anySharp = true;
        const excess = Math.min(1, (effectiveCurv - maxCurvature) / maxCurvature);
        const blend = 0.38 + 0.42 * excess;
        if (effectiveCurv > maxCurvature * 1.4) {
          const prev4 = curr[(i - 4 + n) % n];
          const next4 = curr[(i + 4) % n];
          const avgX = (prev4.x + prev2.x + prev1.x + next1.x + next2.x + next4.x) / 6;
          const avgZ = (prev4.z + prev2.z + prev1.z + next1.z + next2.z + next4.z) / 6;
          nextPts[i].x = p.x + (avgX - p.x) * blend;
          nextPts[i].z = p.z + (avgZ - p.z) * blend;
        } else {
          const avgX = (prev2.x + prev1.x + next1.x + next2.x) * 0.25;
          const avgZ = (prev2.z + prev1.z + next1.z + next2.z) * 0.25;
          nextPts[i].x = p.x + (avgX - p.x) * blend;
          nextPts[i].z = p.z + (avgZ - p.z) * blend;
        }
      }
    }

    curr = nextPts;
    if (!anySharp) break;
    if (pass % 3 === 2) {
      curr = resampleClosed2D(curr, n);
    }
  }

  return resampleClosed2D(curr, n);
}

function smoothAndResampleClosedLoop(rawPts, sampleCount, roadWidth = DEFAULT_ROAD_WIDTH) {
  let control = deduplicatePoints(rawPts, 0.25);
  if (control.length > 64) {
    control = resampleClosed2D(control, 64);
  }
  // Subdivide any very long closing/straight jumps so Catmull-Rom doesn't bulge
  const subdivided = [];
  const maxStep = 14;
  for (let i = 0; i < control.length; i += 1) {
    const a = control[i];
    const b = control[(i + 1) % control.length];
    const segLen = dist2D(a, b);
    const steps = Math.max(1, Math.ceil(segLen / maxStep));
    for (let s = 0; s < steps; s += 1) {
      const f = s / steps;
      subdivided.push({
        x: a.x + (b.x - a.x) * f,
        z: a.z + (b.z - a.z) * f,
      });
    }
  }
  control = subdivided;

  const n = control.length;
  const stepsPerSeg = Math.max(8, Math.ceil((sampleCount * 5) / Math.max(1, n)));
  const dense = [];
  for (let i = 0; i < n; i += 1) {
    const p0 = control[(i - 1 + n) % n];
    const p1 = control[i];
    const p2 = control[(i + 1) % n];
    const p3 = control[(i + 2) % n];
    for (let s = 0; s < stepsPerSeg; s += 1) {
      dense.push(catmullRomCentripetal(p0, p1, p2, p3, s / stepsPerSeg));
    }
  }

  let resampled = resampleClosed2D(dense, sampleCount);
  // Taubin fairing removes rigid kinks and jagged hand-drawn overlaps without shrinking the loop
  resampled = taubinSmoothClosed2D(resampled, 8, 0.44, -0.46);
  resampled = resampleClosed2D(resampled, sampleCount);

  // Enforce a safe turning radius larger than road half-width + curb so the 3D ribbon never folds
  const minTurnRadius = roadWidth * 0.78 + 2.0;
  const maxCurvature = 1 / minTurnRadius;
  resampled = relaxSharpTurnsClosed2D(resampled, maxCurvature, 120);
  // Gentle final fairing pass so transitions between straightaways and relaxed bends feel fluid
  resampled = taubinSmoothClosed2D(resampled, 4, 0.32, -0.33);
  return resampleClosed2D(resampled, sampleCount);
}

function signedArea2D(pts) {
  let area2 = 0;
  for (let i = 0; i < pts.length; i += 1) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    area2 += a.x * b.z - b.x * a.z;
  }
  return area2 * 0.5;
}

function cyclicDistance(i, j, n) {
  const diff = Math.abs(i - j);
  return Math.min(diff, n - diff);
}

function segmentsIntersect2D(a, b, c, d) {
  const rX = b.x - a.x;
  const rZ = b.z - a.z;
  const sX = d.x - c.x;
  const sZ = d.z - c.z;
  const denom = rX * sZ - rZ * sX;
  if (Math.abs(denom) < 1e-8) return null;

  const qpX = c.x - a.x;
  const qpZ = c.z - a.z;
  const t = (qpX * sZ - qpZ * sX) / denom;
  const u = (qpX * rZ - qpZ * rX) / denom;
  const eps = 1e-5;
  if (t >= -eps && t <= 1 + eps && u >= -eps && u <= 1 + eps) {
    return { t: Math.max(0, Math.min(1, t)), u: Math.max(0, Math.min(1, u)) };
  }
  return null;
}

function circularMeanIndex(indices, n) {
  let sinSum = 0;
  let cosSum = 0;
  for (const idx of indices) {
    const angle = (idx / n) * Math.PI * 2;
    sinSum += Math.sin(angle);
    cosSum += Math.cos(angle);
  }
  const meanAngle = Math.atan2(sinSum, cosSum);
  const wrapped = ((meanAngle / (Math.PI * 2)) * n + n) % n;
  return wrapped;
}

function applyOverpassBridges(points, roadWidth) {
  const n = points.length;
  const rawOverlaps = [];
  const proximityDist = roadWidth * 1.05;
  const proximityDistSq = proximityDist * proximityDist;

  // Dynamic minimum sample gap based on road width so adjacent curve points aren't flagged
  const sampleSpacing = closedPolylinePerimeter(points) / Math.max(1, n);
  const minIndexGap = Math.max(
    CROSSING_MIN_INDEX_GAP,
    Math.ceil((roadWidth * 1.9) / Math.max(0.5, sampleSpacing)),
  );

  // 1. Detect both exact centerline crossings AND near-overlapping road passes
  for (let i = 0; i < n; i += 1) {
    const a = points[i];
    const b = points[(i + 1) % n];
    for (let j = i + minIndexGap; j < n; j += 1) {
      if (cyclicDistance(i, j, n) < minIndexGap) continue;
      const c = points[j];
      const d = points[(j + 1) % n];
      const hit = segmentsIntersect2D(a, b, c, d);
      if (hit) {
        rawOverlaps.push({ i: i + hit.t, j: j + hit.u, exact: true });
        continue;
      }
      const dx = c.x - a.x;
      const dz = c.z - a.z;
      if (dx * dx + dz * dz < proximityDistSq) {
        rawOverlaps.push({ i, j, exact: false });
      }
    }
  }

  if (rawOverlaps.length === 0) {
    return { hasBridge: false, bridgePillars: [] };
  }

  // 2. Group adjacent overlap detections using circular-safe clustering
  const clusters = [];
  for (const hit of rawOverlaps) {
    let matched = null;
    for (const cluster of clusters) {
      if (
        cyclicDistance(hit.i, cluster.iAvg, n) < 16 &&
        cyclicDistance(hit.j, cluster.jAvg, n) < 16
      ) {
        matched = cluster;
        break;
      }
    }
    if (matched) {
      matched.iItems.push(hit.i);
      matched.jItems.push(hit.j);
      matched.iAvg = circularMeanIndex(matched.iItems, n);
      matched.jAvg = circularMeanIndex(matched.jItems, n);
    } else {
      clusters.push({
        iAvg: hit.i,
        jAvg: hit.j,
        iItems: [hit.i],
        jItems: [hit.j],
      });
    }
  }

  // 3. Build smooth plateau + wide cosine ramps for every overlapping pass
  const targetY = new Float64Array(n);
  const pinnedMinY = new Float64Array(n);
  const keptGround = new Uint8Array(n);

  // Mark lower passes first so consecutive crossings never lift both sides to the same height
  for (const cluster of clusters) {
    const lowerCenter = Math.round(cluster.iAvg) % n;
    const upperCenter = Math.round(cluster.jAvg) % n;

    // Pick which pass goes over: prefer lifting the pass that isn't already pinned as ground
    let liftItems = cluster.jItems;
    let groundItems = cluster.iItems;
    if (keptGround[upperCenter] && !keptGround[lowerCenter]) {
      liftItems = cluster.iItems;
      groundItems = cluster.jItems;
    }

    for (const idxRaw of groundItems) {
      const idx = ((Math.round(idxRaw) % n) + n) % n;
      keptGround[idx] = 1;
    }

    // Compute plateau half-span of the lifted overlap zone
    const liftCenter = circularMeanIndex(liftItems, n);
    let maxSpan = 2;
    for (const idxRaw of liftItems) {
      const d = cyclicDistance(idxRaw, liftCenter, n);
      if (d > maxSpan) maxSpan = d;
    }
    const sep = cyclicDistance(cluster.iAvg, cluster.jAvg, n);
    const plateauHalf = Math.min(Math.ceil(maxSpan) + 3, Math.max(4, Math.floor(sep * 0.35)));
    const rampSpan = Math.max(
      BRIDGE_RAMP_MIN_SAMPLES,
      Math.min(BRIDGE_RAMP_MAX_SAMPLES, Math.floor(Math.max(BRIDGE_RAMP_MIN_SAMPLES, sep - plateauHalf - 4))),
    );

    // Check existing lower-pass height so multi-level crossings still maintain clearance
    let groundMaxY = 0;
    for (const idxRaw of groundItems) {
      const idx = ((Math.round(idxRaw) % n) + n) % n;
      if (targetY[idx] > groundMaxY) groundMaxY = targetY[idx];
    }
    const desiredPeak = Math.min(BRIDGE_PEAK_HEIGHT * 1.65, groundMaxY + BRIDGE_PEAK_HEIGHT);
    const centerIdx = ((Math.round(liftCenter) % n) + n) % n;

    for (let offset = -(plateauHalf + rampSpan); offset <= plateauHalf + rampSpan; offset += 1) {
      const idx = (centerIdx + offset + n) % n;
      const absOff = Math.abs(offset);
      let h;
      if (absOff <= plateauHalf) {
        h = desiredPeak;
        if (groundMaxY + BRIDGE_MIN_CLEARANCE > pinnedMinY[idx]) {
          pinnedMinY[idx] = groundMaxY + BRIDGE_MIN_CLEARANCE;
        }
      } else {
        const u = (absOff - plateauHalf) / rampSpan;
        h = desiredPeak * 0.5 * (1 + Math.cos(Math.PI * u));
      }
      if (h > targetY[idx]) {
        targetY[idx] = h;
      }
    }
  }

  // 4. Enforce smooth maximum grade via circular forward/backward envelope sweeps (O(N), guaranteed)
  const maxStepDy = Math.max(0.22, sampleSpacing * 0.165);
  let yArr = Array.from(targetY);

  // Two full cyclic sweeps guarantee every rise/fall ramp respects maxStepDy without lowering bridges
  for (let sweep = 0; sweep < 2; sweep += 1) {
    for (let i = 0; i < n; i += 1) {
      const nextIdx = (i + 1) % n;
      if (yArr[nextIdx] < yArr[i] - maxStepDy) {
        yArr[nextIdx] = yArr[i] - maxStepDy;
      }
    }
    for (let i = n - 1; i >= 0; i -= 1) {
      const prevIdx = (i - 1 + n) % n;
      if (yArr[prevIdx] < yArr[i] - maxStepDy) {
        yArr[prevIdx] = yArr[i] - maxStepDy;
      }
    }
  }

  // Smooth elevation profile (C² fluidity) while preserving bridge clearance at crossings
  for (let pass = 0; pass < 8; pass += 1) {
    const nextY = new Array(n);
    for (let i = 0; i < n; i += 1) {
      const prev = yArr[(i - 1 + n) % n];
      const curr = yArr[i];
      const next = yArr[(i + 1) % n];
      let smoothed = prev * 0.25 + curr * 0.5 + next * 0.25;
      if (smoothed < pinnedMinY[i]) smoothed = pinnedMinY[i];
      nextY[i] = Math.max(0, smoothed);
    }
    yArr = nextY;
  }

  // Final quick grade polish pass in case pinning created a tiny lip
  for (let sweep = 0; sweep < 2; sweep += 1) {
    for (let i = 0; i < n; i += 1) {
      const nextIdx = (i + 1) % n;
      if (yArr[nextIdx] < yArr[i] - maxStepDy) {
        yArr[nextIdx] = yArr[i] - maxStepDy;
      }
    }
    for (let i = n - 1; i >= 0; i -= 1) {
      const prevIdx = (i - 1 + n) % n;
      if (yArr[prevIdx] < yArr[i] - maxStepDy) {
        yArr[prevIdx] = yArr[i] - maxStepDy;
      }
    }
  }

  for (let i = 0; i < n; i += 1) {
    points[i].y = yArr[i] < 0.03 ? 0 : yArr[i];
  }

  // 5. Collect support pillars every ~6 samples where elevated, skipping directly over lower roadway
  const bridgePillars = [];
  const lowerClearance = roadWidth * 0.78;
  for (let i = 0; i < n; i += BRIDGE_PILLAR_STEP) {
    const p = points[i];
    if (p.y <= BRIDGE_PILLAR_MIN_Y) continue;
    let blocksLowerRoad = false;
    for (let k = 0; k < n; k += 1) {
      if (cyclicDistance(i, k, n) < minIndexGap) continue;
      if (points[k].y >= p.y - 2.0) continue;
      if (dist2D(p, points[k]) < lowerClearance) {
        blocksLowerRoad = true;
        break;
      }
    }
    if (!blocksLowerRoad) {
      bridgePillars.push({ x: p.x, y: p.y, z: p.z });
    }
  }

  return { hasBridge: true, bridgePillars };
}

function wrapAngle(angle) {
  let a = angle;
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

function computeTrackFrames(points) {
  const n = points.length;
  const lengths = new Array(n);
  lengths[0] = 0;
  for (let i = 1; i < n; i += 1) {
    lengths[i] = lengths[i - 1] + dist3D(points[i - 1], points[i]);
  }
  const totalLength = lengths[n - 1] + dist3D(points[n - 1], points[0]);

  const tangents = new Array(n);
  const normals = new Array(n);
  for (let i = 0; i < n; i += 1) {
    const prev = points[(i - 1 + n) % n];
    const next = points[(i + 1) % n];
    const dx = next.x - prev.x;
    const dy = next.y - prev.y;
    const dz = next.z - prev.z;
    const len = Math.hypot(dx, dy, dz) || 1;
    const tx = dx / len;
    const ty = dy / len;
    const tz = dz / len;
    tangents[i] = { x: tx, y: ty, z: tz };

    const horizLen = Math.hypot(-tz, tx) || 1;
    normals[i] = { x: -tz / horizLen, y: 0, z: tx / horizLen };
  }

  const curvatures = new Array(n);
  for (let i = 0; i < n; i += 1) {
    const prevIdx = (i - 1 + n) % n;
    const nextIdx = (i + 1) % n;
    const yawPrev = Math.atan2(tangents[prevIdx].x, tangents[prevIdx].z);
    const yawNext = Math.atan2(tangents[nextIdx].x, tangents[nextIdx].z);
    const dYaw = wrapAngle(yawNext - yawPrev);
    const ds = dist3D(points[prevIdx], points[i]) + dist3D(points[i], points[nextIdx]);
    curvatures[i] = ds > 1e-6 ? dYaw / ds : 0;
  }

  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const p of points) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.z < minZ) minZ = p.z;
    if (p.z > maxZ) maxZ = p.z;
  }

  return {
    lengths,
    totalLength,
    tangents,
    normals,
    curvatures,
    bounds: { minX, maxX, minZ, maxZ },
  };
}

function projectPointOntoTrack(cx, cz, points, lengths, totalLength, tangents) {
  const n = points.length;
  let bestDistSq = Infinity;
  let best = null;

  for (let i = 0; i < n; i += 1) {
    const j = (i + 1) % n;
    const a = points[i];
    const b = points[j];
    const abX = b.x - a.x;
    const abZ = b.z - a.z;
    const abLenSq = abX * abX + abZ * abZ;
    const t = abLenSq > 1e-8 ? Math.max(0, Math.min(1, ((cx - a.x) * abX + (cz - a.z) * abZ) / abLenSq)) : 0;
    const px = a.x + abX * t;
    const py = a.y + (b.y - a.y) * t;
    const pz = a.z + abZ * t;
    const dx = cx - px;
    const dz = cz - pz;
    const dSq = dx * dx + dz * dz;

    if (dSq < bestDistSq) {
      bestDistSq = dSq;
      const segStart = lengths[i];
      const segEnd = j === 0 ? totalLength : lengths[j];
      const s = segStart + (segEnd - segStart) * t;

      const ta = tangents[i];
      const tb = tangents[j];
      const txRaw = ta.x + (tb.x - ta.x) * t;
      const tzRaw = ta.z + (tb.z - ta.z) * t;
      const hLen = Math.hypot(txRaw, tzRaw) || 1;
      const tx = txRaw / hLen;
      const tz = tzRaw / hLen;
      const nx = -tz;
      const nz = tx;
      const lateral = dx * nx + dz * nz;

      best = {
        dist: Math.sqrt(dSq),
        s,
        lateral,
        x: px,
        y: py,
        z: pz,
        nx,
        nz,
        yaw: Math.atan2(tx, tz),
      };
    }
  }
  return best;
}

function buildingHeightForWidth(strokeWidth) {
  const w = Number(strokeWidth);
  if (!Number.isFinite(w) || w <= 2) return 6.5;
  if (w <= 5) return 10.5;
  return 15.5;
}

function classifySecondaryStrokes(strokes, primaryIndices, trackCtx) {
  const { points, lengths, totalLength, tangents, roadWidth, bridgePillars } = trackCtx;
  const features = {
    boostPads: [],
    buildings: [],
    trees: [],
    walls: [],
    bridgePillars,
  };
  const onRoadThreshold = roadWidth * ROAD_FEATURE_FACTOR;

  for (let idx = 0; idx < strokes.length; idx += 1) {
    if (primaryIndices.has(idx)) continue;
    const stroke = strokes[idx];
    if (!stroke || typeof stroke !== 'object') continue;
    const color = typeof stroke.color === 'string' && stroke.color ? stroke.color : '#4a5568';
    const width = Number.isFinite(Number(stroke.width)) ? Number(stroke.width) : 5;

    if (stroke.tool === 'rect' && isFinitePointPair(stroke.from) && isFinitePointPair(stroke.to)) {
      const a = canvasToWorld(stroke.from[0], stroke.from[1]);
      const b = canvasToWorld(stroke.to[0], stroke.to[1]);
      const cx = (a.x + b.x) / 2;
      const cz = (a.z + b.z) / 2;
      const w = Math.abs(b.x - a.x);
      const d = Math.abs(b.z - a.z);
      if (w < 0.5 && d < 0.5) continue;

      const proj = projectPointOntoTrack(cx, cz, points, lengths, totalLength, tangents);
      if (proj && proj.dist <= onRoadThreshold) {
        const clampedLat = Math.max(-roadWidth * 0.3, Math.min(roadWidth * 0.3, proj.lateral));
        features.boostPads.push({
          kind: 'boostPad',
          s: proj.s,
          lateral: clampedLat,
          width: Math.min(roadWidth * 0.72, Math.max(3.6, Math.min(w, d))),
          length: Math.min(18, Math.max(6.5, Math.max(w, d))),
          color,
          x: proj.x + proj.nx * clampedLat,
          y: proj.y,
          z: proj.z + proj.nz * clampedLat,
          yaw: proj.yaw,
        });
      } else {
        features.buildings.push({
          x: cx,
          y: 0,
          z: cz,
          width: Math.max(4, w),
          depth: Math.max(4, d),
          height: buildingHeightForWidth(width),
          color,
        });
      }
      continue;
    }

    if (stroke.tool === 'circle' && isFinitePointPair(stroke.from) && isFinitePointPair(stroke.to)) {
      const a = canvasToWorld(stroke.from[0], stroke.from[1]);
      const b = canvasToWorld(stroke.to[0], stroke.to[1]);
      const cx = (a.x + b.x) / 2;
      const cz = (a.z + b.z) / 2;
      const radius = Math.hypot(b.x - a.x, b.z - a.z) / 2;
      if (radius < 0.4) continue;

      const proj = projectPointOntoTrack(cx, cz, points, lengths, totalLength, tangents);
      if (proj && proj.dist <= onRoadThreshold) {
        const clampedLat = Math.max(-roadWidth * 0.25, Math.min(roadWidth * 0.25, proj.lateral));
        features.boostPads.push({
          kind: 'turboGate',
          s: proj.s,
          lateral: clampedLat,
          radius: Math.min(roadWidth * 0.65, Math.max(3.8, radius)),
          color,
          x: proj.x + proj.nx * clampedLat,
          y: proj.y,
          z: proj.z + proj.nz * clampedLat,
          yaw: proj.yaw,
        });
      } else {
        const clampedRadius = Math.max(1.8, Math.min(10, radius));
        const extraHeight = width > 5 ? 3 : width <= 2 ? 0 : 1.5;
        features.trees.push({
          x: cx,
          y: 0,
          z: cz,
          radius: clampedRadius,
          height: 4.8 + clampedRadius * 1.15 + extraHeight,
          color,
        });
      }
      continue;
    }

    if (stroke.tool === 'pen' && Array.isArray(stroke.points)) {
      const worldPts = deduplicatePoints(
        stroke.points.filter(isFinitePointPair).map(([x, y]) => canvasToWorld(x, y)),
        0.4,
      );
      const wallClearance = roadWidth * 0.78;
      let run = [];
      const flushRun = () => {
        if (run.length >= 2) {
          features.walls.push({
            points: run.map(p => ({ x: p.x, y: 0, z: p.z })),
            width: width > 5 ? 2.2 : width <= 2 ? 1.1 : 1.6,
            height: width > 5 ? 3.2 : width <= 2 ? 1.6 : 2.3,
            color,
          });
        }
        run = [];
      };
      for (const p of worldPts) {
        const proj = projectPointOntoTrack(p.x, p.z, points, lengths, totalLength, tangents);
        if (proj && proj.dist <= wallClearance) {
          flushRun();
        } else {
          run.push(p);
        }
      }
      flushRun();
      continue;
    }

    if (stroke.tool === 'line' && isFinitePointPair(stroke.from) && isFinitePointPair(stroke.to)) {
      const a = canvasToWorld(stroke.from[0], stroke.from[1]);
      const b = canvasToWorld(stroke.to[0], stroke.to[1]);
      const segLen = dist2D(a, b);
      if (segLen >= 0.6) {
        const wallClearance = roadWidth * 0.78;
        const steps = Math.max(2, Math.ceil(segLen / 3));
        let run = [];
        const flushRun = () => {
          if (run.length >= 2) {
            features.walls.push({
              points: [
                { x: run[0].x, y: 0, z: run[0].z },
                { x: run[run.length - 1].x, y: 0, z: run[run.length - 1].z },
              ],
              width: width > 5 ? 2.2 : width <= 2 ? 1.1 : 1.6,
              height: width > 5 ? 3.2 : width <= 2 ? 1.6 : 2.3,
              color,
            });
          }
          run = [];
        };
        for (let s = 0; s <= steps; s += 1) {
          const f = s / steps;
          const pt = { x: a.x + (b.x - a.x) * f, z: a.z + (b.z - a.z) * f };
          const proj = projectPointOntoTrack(pt.x, pt.z, points, lengths, totalLength, tangents);
          if (proj && proj.dist <= wallClearance) {
            flushRun();
          } else {
            run.push(pt);
          }
        }
        flushRun();
      }
    }
  }

  return features;
}

export function buildTrackData(strokes) {
  if (!Array.isArray(strokes) || strokes.length === 0) {
    return { ok: false, reason: INVALID_TRACK_REASON };
  }

  const primaryCandidates = [];
  const lineEntries = [];

  for (let i = 0; i < strokes.length; i += 1) {
    const stroke = strokes[i];
    if (!stroke || typeof stroke !== 'object') continue;
    const color = typeof stroke.color === 'string' && stroke.color ? stroke.color : '#7d0c14';
    const width = Number.isFinite(Number(stroke.width)) ? Number(stroke.width) : 5;

    if (stroke.tool === 'pen' && Array.isArray(stroke.points)) {
      const mapped = stroke.points.filter(isFinitePointPair).map(([x, y]) => canvasToWorld(x, y));
      const clean = deduplicatePoints(mapped, 0.15);
      if (clean.length >= 3) {
        primaryCandidates.push({
          kind: 'pen',
          points: clean,
          perimeter: closedPolylinePerimeter(clean),
          width,
          color,
          sourceIndices: new Set([i]),
        });
      }
    } else if (stroke.tool === 'circle' && isFinitePointPair(stroke.from) && isFinitePointPair(stroke.to)) {
      const pts = sampleCircleWorld(stroke.from, stroke.to, 48);
      if (pts.length >= 12) {
        primaryCandidates.push({
          kind: 'circle',
          points: pts,
          perimeter: closedPolylinePerimeter(pts),
          width,
          color,
          sourceIndices: new Set([i]),
        });
      }
    } else if (stroke.tool === 'rect' && isFinitePointPair(stroke.from) && isFinitePointPair(stroke.to)) {
      const pts = sampleRoundedRectWorld(stroke.from, stroke.to, 32);
      if (pts.length >= 12) {
        primaryCandidates.push({
          kind: 'rect',
          points: pts,
          perimeter: closedPolylinePerimeter(pts),
          width,
          color,
          sourceIndices: new Set([i]),
        });
      }
    } else if (stroke.tool === 'line' && isFinitePointPair(stroke.from) && isFinitePointPair(stroke.to)) {
      lineEntries.push({
        index: i,
        from: [Number(stroke.from[0]), Number(stroke.from[1])],
        to: [Number(stroke.to[0]), Number(stroke.to[1])],
        width,
        color,
      });
    }
  }

  let chosen = null;
  for (const candidate of primaryCandidates) {
    if (candidate.perimeter >= MIN_TRACK_LENGTH && (!chosen || candidate.perimeter > chosen.perimeter)) {
      chosen = candidate;
    }
  }

  if (!chosen && lineEntries.length >= 2) {
    const lineChains = chainLineStrokes(lineEntries);
    for (const chain of lineChains) {
      if (chain.perimeter >= MIN_TRACK_LENGTH && (!chosen || chain.perimeter > chosen.perimeter)) {
        chosen = chain;
      }
    }
  }

  if (!chosen) {
    return { ok: false, reason: INVALID_TRACK_REASON };
  }

  const roadWidth = mapStrokeWidthToRoadWidth(chosen.width);
  let resampled = smoothAndResampleClosedLoop(chosen.points, TRACK_SAMPLES, roadWidth);
  const area = signedArea2D(resampled);
  if (Math.abs(area) > 1e-2 && area < 0) {
    resampled = resampled.slice().reverse();
  }

  const points = resampled.map(p => ({ x: p.x, y: 0, z: p.z }));
  const { hasBridge, bridgePillars } = applyOverpassBridges(points, roadWidth);
  const { lengths, totalLength, tangents, normals, curvatures, bounds } = computeTrackFrames(points);

  if (!Number.isFinite(totalLength) || totalLength < MIN_TRACK_LENGTH * 0.8) {
    return { ok: false, reason: INVALID_TRACK_REASON };
  }

  const features = classifySecondaryStrokes(strokes, chosen.sourceIndices, {
    points,
    lengths,
    totalLength,
    tangents,
    roadWidth,
    bridgePillars,
  });

  const rawCenterline2D = points.map(p => ({ x: p.x, z: p.z }));

  return {
    ok: true,
    points,
    tangents,
    normals,
    curvatures,
    lengths,
    totalLength,
    roadWidth,
    hasBridge,
    features,
    bounds,
    rawCenterline2D,
    primaryColor: chosen.color,
  };
}

export function sampleTrackAt(trackData, s) {
  const { points, tangents, curvatures, lengths, totalLength } = trackData;
  const n = points.length;
  const wrapped = ((s % totalLength) + totalLength) % totalLength;

  // Binary search for segment i where lengths[i] <= wrapped < lengths[i + 1]
  let low = 0;
  let high = n - 1;
  while (low < high) {
    const mid = (low + high + 1) >> 1;
    if (lengths[mid] <= wrapped) {
      low = mid;
    } else {
      high = mid - 1;
    }
  }

  const i = low;
  const j = (i + 1) % n;
  const segStart = lengths[i];
  const segEnd = i + 1 < n ? lengths[i + 1] : totalLength;
  const t = segEnd > segStart ? (wrapped - segStart) / (segEnd - segStart) : 0;

  const a = points[i];
  const b = points[j];
  const x = a.x + (b.x - a.x) * t;
  const y = a.y + (b.y - a.y) * t;
  const z = a.z + (b.z - a.z) * t;

  const ta = tangents[i];
  const tb = tangents[j];
  const txRaw = ta.x + (tb.x - ta.x) * t;
  const tyRaw = ta.y + (tb.y - ta.y) * t;
  const tzRaw = ta.z + (tb.z - ta.z) * t;
  const tLen = Math.hypot(txRaw, tyRaw, tzRaw) || 1;
  const tx = txRaw / tLen;
  const ty = tyRaw / tLen;
  const tz = tzRaw / tLen;

  const horizLen = Math.hypot(-tz, tx) || 1;
  const nx = -tz / horizLen;
  const nz = tx / horizLen;

  const curvature = curvatures[i] + (curvatures[j] - curvatures[i]) * t;
  const yaw = Math.atan2(tx, tz);

  return { x, y, z, tx, ty, tz, nx, nz, curvature, yaw };
}

// --- 3D Scene Builder (receives THREE as a parameter; no top-level import) ---

function pushQuad(positions, indices, v0, v1, v2, v3) {
  const base = positions.length / 3;
  positions.push(v0[0], v0[1], v0[2], v1[0], v1[1], v1[2], v2[0], v2[1], v2[2], v3[0], v3[1], v3[2]);
  indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
}

function buildGeometryFromBuffers(THREE, positions, indices) {
  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setIndex(indices);
  geom.computeVertexNormals();
  return geom;
}

function createGroundAndGrid(THREE, bounds) {
  const group = new THREE.Group();
  group.name = 'ground';

  const cx = (bounds.minX + bounds.maxX) / 2;
  const cz = (bounds.minZ + bounds.maxZ) / 2;

  // Sunlit drafting-meadow ground plane
  const groundMat = new THREE.MeshStandardMaterial({
    color: '#d8e0c9',
    roughness: 0.96,
    metalness: 0.0,
  });
  const ground = new THREE.Mesh(new THREE.CircleGeometry(460, 64), groundMat);
  ground.rotation.x = -Math.PI / 2;
  ground.position.set(cx, -0.15, cz);
  ground.receiveShadow = true;
  group.add(ground);

  // Subtle architectural drafting grid
  const gridHalf = 170;
  const gridStep = 10;
  const lineVerts = [];
  for (let offset = -gridHalf; offset <= gridHalf; offset += gridStep) {
    lineVerts.push(cx - gridHalf, -0.11, cz + offset, cx + gridHalf, -0.11, cz + offset);
    lineVerts.push(cx + offset, -0.11, cz - gridHalf, cx + offset, -0.11, cz + gridHalf);
  }
  const gridGeom = new THREE.BufferGeometry();
  gridGeom.setAttribute('position', new THREE.Float32BufferAttribute(lineVerts, 3));
  const gridMat = new THREE.LineBasicMaterial({
    color: '#aeb99e',
    transparent: true,
    opacity: 0.38,
  });
  group.add(new THREE.LineSegments(gridGeom, gridMat));

  // Subtle horizon rings for depth perception
  const ringMat = new THREE.MeshBasicMaterial({
    color: '#c4ceb3',
    side: THREE.DoubleSide,
    transparent: true,
    opacity: 0.55,
  });
  for (const r of [145, 215, 300]) {
    const ring = new THREE.Mesh(new THREE.RingGeometry(r, r + 1.2, 72), ringMat);
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(cx, -0.1, cz);
    group.add(ring);
  }

  return group;
}

function createRoadAndCurbs(THREE, trackData) {
  const { points, normals, roadWidth } = trackData;
  const n = points.length;
  const halfW = roadWidth / 2;
  const topLift = 0.06;
  const deckThickness = 0.7;

  const asphaltPos = [];
  const asphaltIdx = [];
  const deckPos = [];
  const deckIdx = [];
  const dashPos = [];
  const dashIdx = [];
  const curbRedPos = [];
  const curbRedIdx = [];
  const curbCreamPos = [];
  const curbCreamIdx = [];
  const railPos = [];
  const railIdx = [];

  const curbInner = halfW;
  const curbOuter = halfW + 1.2;
  const railOffset = halfW + 1.48;
  const dashHalf = 0.24;

  const sampleEdge = (idx, offset, yDelta) => {
    const p = points[idx];
    const nm = normals[idx];
    return [p.x + nm.x * offset, p.y + yDelta, p.z + nm.z * offset];
  };

  for (let i = 0; i < n; i += 1) {
    const j = (i + 1) % n;

    // Top asphalt ribbon (+Y upward facing: L_i -> R_i -> R_j -> L_j)
    const l0 = sampleEdge(i, -halfW, topLift);
    const l1 = sampleEdge(j, -halfW, topLift);
    const r1 = sampleEdge(j, halfW, topLift);
    const r0 = sampleEdge(i, halfW, topLift);
    pushQuad(asphaltPos, asphaltIdx, l0, r0, r1, l1);

    // Underside (-Y) + left (-normal) and right (+normal) side fascia for solid bridges
    const bl0 = sampleEdge(i, -halfW, topLift - deckThickness);
    const bl1 = sampleEdge(j, -halfW, topLift - deckThickness);
    const br1 = sampleEdge(j, halfW, topLift - deckThickness);
    const br0 = sampleEdge(i, halfW, topLift - deckThickness);
    pushQuad(deckPos, deckIdx, bl0, bl1, br1, br0);
    pushQuad(deckPos, deckIdx, l0, l1, bl1, bl0);
    pushQuad(deckPos, deckIdx, r0, br0, br1, r1);

    // Dashed cream centerline (+Y upward facing, every other pair of segments)
    if (Math.floor(i / 2) % 2 === 0) {
      const dl0 = sampleEdge(i, -dashHalf, topLift + 0.03);
      const dl1 = sampleEdge(j, -dashHalf, topLift + 0.03);
      const dr1 = sampleEdge(j, dashHalf, topLift + 0.03);
      const dr0 = sampleEdge(i, dashHalf, topLift + 0.03);
      pushQuad(dashPos, dashIdx, dl0, dr0, dr1, dl1);
    }

    // Alternating oxblood & cream rumble curbs (+Y upward facing) on both edges
    const useRed = Math.floor(i / 2) % 2 === 0;
    const cPos = useRed ? curbRedPos : curbCreamPos;
    const cIdx = useRed ? curbRedIdx : curbCreamIdx;

    // Left curb (outer -> inner -> innerNext -> outerNext)
    pushQuad(
      cPos,
      cIdx,
      sampleEdge(i, -curbOuter, topLift + 0.01),
      sampleEdge(i, -curbInner, topLift + 0.14),
      sampleEdge(j, -curbInner, topLift + 0.14),
      sampleEdge(j, -curbOuter, topLift + 0.01),
    );
    // Right curb (inner -> outer -> outerNext -> innerNext)
    pushQuad(
      cPos,
      cIdx,
      sampleEdge(i, curbInner, topLift + 0.14),
      sampleEdge(i, curbOuter, topLift + 0.01),
      sampleEdge(j, curbOuter, topLift + 0.01),
      sampleEdge(j, curbInner, topLift + 0.14),
    );

    // Low outer/bridge guardrails smoothly rising on overpasses
    const railTop0 = 0.65 + 0.5 * Math.min(1, points[i].y / 2.2);
    const railTop1 = 0.65 + 0.5 * Math.min(1, points[j].y / 2.2);
    const railBottom = 0.25;
    for (const sign of [-1, 1]) {
      const o = sign * railOffset;
      const g0 = sampleEdge(i, o, railBottom);
      const g1 = sampleEdge(j, o, railBottom);
      const t1 = sampleEdge(j, o, railTop1);
      const t0 = sampleEdge(i, o, railTop0);
      if (sign > 0) {
        pushQuad(railPos, railIdx, g0, g1, t1, t0);
        pushQuad(railPos, railIdx, t0, t1, g1, g0);
      } else {
        pushQuad(railPos, railIdx, g1, g0, t0, t1);
        pushQuad(railPos, railIdx, t1, t0, g0, g1);
      }
    }
  }

  const group = new THREE.Group();
  group.name = 'road';

  const asphaltMesh = new THREE.Mesh(
    buildGeometryFromBuffers(THREE, asphaltPos, asphaltIdx),
    new THREE.MeshStandardMaterial({ color: '#2d3138', roughness: 0.85, metalness: 0.06 }),
  );
  asphaltMesh.receiveShadow = true;
  group.add(asphaltMesh);

  const deckMesh = new THREE.Mesh(
    buildGeometryFromBuffers(THREE, deckPos, deckIdx),
    new THREE.MeshStandardMaterial({ color: '#cbc4b8', roughness: 0.9, metalness: 0.02 }),
  );
  deckMesh.castShadow = true;
  deckMesh.receiveShadow = true;
  group.add(deckMesh);

  const dashMesh = new THREE.Mesh(
    buildGeometryFromBuffers(THREE, dashPos, dashIdx),
    new THREE.MeshStandardMaterial({ color: '#f4f4f4', roughness: 0.72 }),
  );
  group.add(dashMesh);

  const redCurbMesh = new THREE.Mesh(
    buildGeometryFromBuffers(THREE, curbRedPos, curbRedIdx),
    new THREE.MeshStandardMaterial({ color: '#7d0c14', roughness: 0.76 }),
  );
  redCurbMesh.receiveShadow = true;
  group.add(redCurbMesh);

  const creamCurbMesh = new THREE.Mesh(
    buildGeometryFromBuffers(THREE, curbCreamPos, curbCreamIdx),
    new THREE.MeshStandardMaterial({ color: '#f4f4f4', roughness: 0.76 }),
  );
  creamCurbMesh.receiveShadow = true;
  group.add(creamCurbMesh);

  const railMesh = new THREE.Mesh(
    buildGeometryFromBuffers(THREE, railPos, railIdx),
    new THREE.MeshStandardMaterial({ color: '#e8e2d6', roughness: 0.72, metalness: 0.08 }),
  );
  railMesh.castShadow = true;
  group.add(railMesh);

  return group;
}

function createBridgePillars(THREE, pillars) {
  const group = new THREE.Group();
  group.name = 'bridgePillars';
  if (!pillars || pillars.length === 0) return group;

  const columnMat = new THREE.MeshStandardMaterial({ color: '#c4bcb0', roughness: 0.88 });
  const footingMat = new THREE.MeshStandardMaterial({ color: '#8f887d', roughness: 0.92 });

  for (const pillar of pillars) {
    const columnHeight = Math.max(0.8, pillar.y - 0.55);
    const col = new THREE.Mesh(new THREE.CylinderGeometry(0.85, 1.05, columnHeight, 12), columnMat);
    col.position.set(pillar.x, columnHeight / 2 - 0.15, pillar.z);
    col.castShadow = true;
    col.receiveShadow = true;
    group.add(col);

    const footing = new THREE.Mesh(new THREE.CylinderGeometry(1.35, 1.5, 0.45, 12), footingMat);
    footing.position.set(pillar.x, 0.06, pillar.z);
    footing.receiveShadow = true;
    group.add(footing);
  }
  return group;
}

function createStartFinishGantry(THREE, trackData) {
  const start = sampleTrackAt(trackData, 0);
  const group = new THREE.Group();
  group.name = 'startFinishGantry';
  group.position.set(start.x, start.y, start.z);
  group.rotation.y = start.yaw;

  const halfSpan = trackData.roadWidth / 2 + 1.9;
  const pillarHeight = 9.2;
  const redMat = new THREE.MeshStandardMaterial({ color: '#7d0c14', roughness: 0.65 });
  const creamMat = new THREE.MeshStandardMaterial({ color: '#f4f4f4', roughness: 0.7 });
  const inkMat = new THREE.MeshStandardMaterial({ color: '#1f1c1c', roughness: 0.75 });

  // Twin side pillars with plinth bases
  const pillarGeom = new THREE.BoxGeometry(1.05, pillarHeight, 1.05);
  const plinthGeom = new THREE.BoxGeometry(1.65, 1.0, 1.65);
  for (const side of [-1, 1]) {
    const pillar = new THREE.Mesh(pillarGeom, redMat);
    pillar.position.set(side * halfSpan, pillarHeight / 2, 0);
    pillar.castShadow = true;
    group.add(pillar);

    const plinth = new THREE.Mesh(plinthGeom, creamMat);
    plinth.position.set(side * halfSpan, 0.5, 0);
    plinth.castShadow = true;
    group.add(plinth);
  }

  // Overhead checkered banner crossbar
  const bannerWidth = halfSpan * 2 + 1.6;
  const bannerBacking = new THREE.Mesh(new THREE.BoxGeometry(bannerWidth, 1.9, 0.7), redMat);
  bannerBacking.position.set(0, pillarHeight - 0.85, 0);
  bannerBacking.castShadow = true;
  group.add(bannerBacking);

  const cols = 10;
  const rows = 2;
  const tileW = (bannerWidth - 1.2) / cols;
  const tileH = 0.74;
  const tileGeom = new THREE.BoxGeometry(tileW * 0.98, tileH * 0.96, 0.84);
  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      const tile = new THREE.Mesh(tileGeom, (r + c) % 2 === 0 ? inkMat : creamMat);
      tile.position.set(
        -(bannerWidth - 1.2) / 2 + tileW * (c + 0.5),
        pillarHeight - 1.22 + r * tileH,
        0,
      );
      group.add(tile);
    }
  }

  // Painted checkered start line on asphalt
  const roadTiles = 8;
  const roadTileW = trackData.roadWidth / roadTiles;
  const lineGeom = new THREE.BoxGeometry(roadTileW * 0.98, 0.04, 1.15);
  for (let row = 0; row < 2; row += 1) {
    for (let c = 0; c < roadTiles; c += 1) {
      const square = new THREE.Mesh(lineGeom, (row + c) % 2 === 0 ? creamMat : inkMat);
      square.position.set(
        -trackData.roadWidth / 2 + roadTileW * (c + 0.5),
        0.09,
        (row - 0.5) * 1.15,
      );
      group.add(square);
    }
  }

  return group;
}

function createBoostFeatures(THREE, boostPads, trackData) {
  const group = new THREE.Group();
  group.name = 'boostPads';
  if (!boostPads || boostPads.length === 0) return group;

  const goldGlowMat = new THREE.MeshStandardMaterial({
    color: '#f2b830',
    emissive: '#9c6b19',
    emissiveIntensity: 0.7,
    roughness: 0.38,
    metalness: 0.15,
  });
  const baseMat = new THREE.MeshStandardMaterial({ color: '#1f1c1c', roughness: 0.78 });

  for (const pad of boostPads) {
    const sample = sampleTrackAt(trackData, pad.s);
    const pitch = -Math.asin(Math.max(-0.9, Math.min(0.9, sample.ty)));
    const holder = new THREE.Group();
    holder.position.set(pad.x, pad.y, pad.z);
    holder.rotation.order = 'YXZ';
    holder.rotation.set(pitch, pad.yaw, 0);

    if (pad.kind === 'turboGate') {
      const r = pad.radius || 4.8;
      const arch = new THREE.Mesh(new THREE.TorusGeometry(r, 0.42, 10, 24, Math.PI), goldGlowMat);
      arch.position.y = 0.2;
      arch.castShadow = true;
      holder.add(arch);

      const pylonGeom = new THREE.CylinderGeometry(0.55, 0.7, 1.4, 10);
      for (const side of [-1, 1]) {
        const pylon = new THREE.Mesh(pylonGeom, baseMat);
        pylon.position.set(side * r, 0.7, 0);
        holder.add(pylon);
      }

      const glowStrip = new THREE.Mesh(new THREE.BoxGeometry(r * 1.85, 0.08, 1.6), goldGlowMat);
      glowStrip.position.y = 0.09;
      holder.add(glowStrip);
    } else {
      const w = pad.width || 4.8;
      const l = pad.length || 9.5;
      const plate = new THREE.Mesh(new THREE.BoxGeometry(w, 0.08, l), baseMat);
      plate.position.y = 0.09;
      holder.add(plate);

      // Three glowing forward-pointing chevron bars
      const armLen = w * 0.42;
      const barGeom = new THREE.BoxGeometry(armLen, 0.07, 0.65);
      for (const zOffset of [-l * 0.28, 0, l * 0.28]) {
        for (const side of [-1, 1]) {
          const bar = new THREE.Mesh(barGeom, goldGlowMat);
          bar.position.set(side * (armLen * 0.36), 0.13, zOffset);
          bar.rotation.y = side * 0.52;
          holder.add(bar);
        }
      }
    }

    group.add(holder);
  }
  return group;
}

function createBuildings(THREE, buildings) {
  const group = new THREE.Group();
  group.name = 'buildings';
  if (!buildings || buildings.length === 0) return group;

  const trimMat = new THREE.MeshStandardMaterial({ color: '#f4f4f4', roughness: 0.75 });
  const plinthMat = new THREE.MeshStandardMaterial({ color: '#b7b0a4', roughness: 0.9 });
  const windowMat = new THREE.MeshStandardMaterial({ color: '#2b303a', roughness: 0.45 });

  for (const b of buildings) {
    const building = new THREE.Group();
    building.position.set(b.x, b.y, b.z);

    const wallMat = new THREE.MeshStandardMaterial({ color: b.color || '#4a5568', roughness: 0.78 });

    const plinth = new THREE.Mesh(new THREE.BoxGeometry(b.width + 1.1, 0.9, b.depth + 1.1), plinthMat);
    plinth.position.y = 0.35;
    plinth.receiveShadow = true;
    building.add(plinth);

    const body = new THREE.Mesh(new THREE.BoxGeometry(b.width, b.height, b.depth), wallMat);
    body.position.y = b.height / 2 + 0.5;
    body.castShadow = true;
    body.receiveShadow = true;
    building.add(body);

    // Cream architectural cornice & stepped roof cap
    const cornice = new THREE.Mesh(new THREE.BoxGeometry(b.width + 0.9, 0.65, b.depth + 0.9), trimMat);
    cornice.position.y = b.height + 0.75;
    cornice.castShadow = true;
    building.add(cornice);

    const roofCap = new THREE.Mesh(new THREE.BoxGeometry(b.width * 0.76, 1.0, b.depth * 0.76), wallMat);
    roofCap.position.y = b.height + 1.45;
    roofCap.castShadow = true;
    building.add(roofCap);

    // Ribbon window band around mid-height
    const band = new THREE.Mesh(
      new THREE.BoxGeometry(b.width + 0.16, Math.max(1.1, b.height * 0.18), b.depth + 0.16),
      windowMat,
    );
    band.position.y = b.height * 0.62 + 0.5;
    building.add(band);

    group.add(building);
  }
  return group;
}

function foliagePaletteForColor(color) {
  switch ((color || '').toLowerCase()) {
    case '#7d0c14':
      return ['#8f242b', '#a8363c'];
    case '#9c6b19':
      return ['#b88428', '#cf9c3a'];
    case '#4a5568':
      return ['#4e6e68', '#62857e'];
    default:
      return ['#3d6b4c', '#51835f'];
  }
}

function createTrees(THREE, trees) {
  const group = new THREE.Group();
  group.name = 'trees';
  if (!trees || trees.length === 0) return group;

  const trunkMat = new THREE.MeshStandardMaterial({ color: '#6e4c2e', roughness: 0.92 });

  for (const tree of trees) {
    const holder = new THREE.Group();
    holder.position.set(tree.x, tree.y, tree.z);

    const trunkH = Math.max(2.0, tree.height * 0.34);
    const trunkR = Math.max(0.45, tree.radius * 0.22);
    const trunk = new THREE.Mesh(new THREE.CylinderGeometry(trunkR * 0.78, trunkR, trunkH, 8), trunkMat);
    trunk.position.y = trunkH / 2 - 0.1;
    trunk.castShadow = true;
    holder.add(trunk);

    const [darkTone, lightTone] = foliagePaletteForColor(tree.color);
    const tier1Mat = new THREE.MeshStandardMaterial({ color: darkTone, roughness: 0.82 });
    const tier2Mat = new THREE.MeshStandardMaterial({ color: lightTone, roughness: 0.8 });

    const tier1H = tree.height * 0.44;
    const tier1 = new THREE.Mesh(new THREE.ConeGeometry(tree.radius, tier1H, 9), tier1Mat);
    tier1.position.y = trunkH + tier1H * 0.4;
    tier1.castShadow = true;
    tier1.receiveShadow = true;
    holder.add(tier1);

    const tier2H = tree.height * 0.38;
    const tier2 = new THREE.Mesh(new THREE.ConeGeometry(tree.radius * 0.74, tier2H, 9), tier2Mat);
    tier2.position.y = trunkH + tier1H * 0.78 + tier2H * 0.32;
    tier2.castShadow = true;
    holder.add(tier2);

    const crownH = tree.height * 0.26;
    const crown = new THREE.Mesh(new THREE.ConeGeometry(tree.radius * 0.45, crownH, 9), tier1Mat);
    crown.position.y = trunkH + tier1H * 0.78 + tier2H * 0.7 + crownH * 0.25;
    crown.castShadow = true;
    holder.add(crown);

    group.add(holder);
  }
  return group;
}

function createWalls(THREE, walls) {
  const group = new THREE.Group();
  group.name = 'walls';
  if (!walls || walls.length === 0) return group;

  const capMat = new THREE.MeshStandardMaterial({ color: '#f4f4f4', roughness: 0.75 });

  for (const wall of walls) {
    if (!Array.isArray(wall.points) || wall.points.length < 2) continue;
    const wallMat = new THREE.MeshStandardMaterial({ color: wall.color || '#4a5568', roughness: 0.82 });
    const w = wall.width || 1.6;
    const h = wall.height || 2.3;

    for (let i = 0; i < wall.points.length - 1; i += 1) {
      const a = wall.points[i];
      const b = wall.points[i + 1];
      const segLen = dist2D(a, b);
      if (segLen < 0.2) continue;

      const segGroup = new THREE.Group();
      segGroup.position.set((a.x + b.x) / 2, 0, (a.z + b.z) / 2);
      segGroup.rotation.y = Math.atan2(b.x - a.x, b.z - a.z);

      const body = new THREE.Mesh(new THREE.BoxGeometry(w, h, segLen + w * 0.3), wallMat);
      body.position.y = h / 2 - 0.1;
      body.castShadow = true;
      body.receiveShadow = true;
      segGroup.add(body);

      const cap = new THREE.Mesh(new THREE.BoxGeometry(w + 0.24, 0.24, segLen + w * 0.35), capMat);
      cap.position.y = h - 0.02;
      segGroup.add(cap);

      group.add(segGroup);
    }
  }
  return group;
}

export function createTrackSceneGroup(THREE, trackData) {
  const root = new THREE.Group();
  root.name = 'trackScene';
  if (!trackData || !trackData.ok) return root;

  root.add(createGroundAndGrid(THREE, trackData.bounds));
  root.add(createRoadAndCurbs(THREE, trackData));
  root.add(createBridgePillars(THREE, trackData.features.bridgePillars));
  root.add(createStartFinishGantry(THREE, trackData));
  root.add(createBoostFeatures(THREE, trackData.features.boostPads, trackData));
  root.add(createBuildings(THREE, trackData.features.buildings));
  root.add(createTrees(THREE, trackData.features.trees));
  root.add(createWalls(THREE, trackData.features.walls));

  return root;
}
