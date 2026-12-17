import type { FeatureTrack, Frame, OpticsParams, Vec2, Vec3, Vertex } from '../types/domain';
import { clamp, isFiniteNumber, norm2, sub2, TAU, wrapAngle } from './math';
import { fitPoint, projectPoint, projectPointDerivative, type ObservationEntry } from './optics';

export interface WeightedTrack {
  o: Record<number, Vec2>;
  w: number;
}

interface TripleLink {
  a: number;
  b: number;
  d: number;
  w: number;
}

type TripleRow = [uA: number, uB: number, uC: number, weight: number];
type AngleFitRow = [point3D: Vec3, observation: Vec2, weight: number];

export interface CameraSolveInput {
  frames: readonly Pick<Frame, 'angle' | 'locked'>[];
  features: readonly FeatureTrack[];
  vertices: readonly Vertex[];
  direction: 1 | -1;
  loop: boolean;
  optics: OpticsParams;
}

export interface CameraSolveOutput {
  angles: (number | null)[];
  qualities: number[];
  errors: (number | null)[];
}

export function collectSolveTracks(
  features: readonly FeatureTrack[],
  vertices: readonly Vertex[],
): WeightedTrack[] {
  const list: WeightedTrack[] = features.map((track) => ({ o: track.o, w: 1 }));

  for (const vertex of vertices) {
    const combined: Record<number, Vec2> = {};
    for (const [idx, point] of Object.entries(vertex.auto)) {
      const frameIdx = Number(idx);
      if (!vertex.hidden[frameIdx]) combined[frameIdx] = point;
    }
    for (const [idx, point] of Object.entries(vertex.obs)) {
      const frameIdx = Number(idx);
      if (!vertex.hidden[frameIdx]) combined[frameIdx] = point;
    }
    list.push({ o: combined, w: 2 });

    const manual: Record<number, Vec2> = {};
    for (const [idx, point] of Object.entries(vertex.obs)) {
      const frameIdx = Number(idx);
      if (!vertex.hidden[frameIdx]) manual[frameIdx] = point;
    }
    list.push({ o: manual, w: 24 });
  }

  return list.filter((track) => Object.keys(track.o).length >= 2);
}

/**
 * Estimates relative rotation angles (a->b, b->c) from 3-view horizontal tracks
 * using the orthographic/weak-perspective linear relation u_b = A * u_a + B * u_c.
 */
export function estimateTripleAngles(
  rows: readonly TripleRow[],
  eps: number,
): [deltaAB: number, deltaBC: number, weight: number] | null {
  if (rows.length < 3) return null;

  let best: [number, number] | null = null;
  let bestScore = 0;
  const countRows = rows.length;

  for (let k = 0; k < Math.min(90, countRows * countRows); k++) {
    const p = rows[(k * 17 + 3) % countRows];
    const q = rows[(k * 31 + Math.floor(k / countRows) + 1) % countRows];
    const det = p[0] * q[2] - q[0] * p[2];
    if (Math.abs(det) < 0.0003) continue;

    const A = (p[1] * q[2] - q[1] * p[2]) / det;
    const B = (p[0] * q[1] - q[0] * p[1]) / det;
    if (!isFiniteNumber(A + B) || Math.abs(A) > 8 || Math.abs(B) > 8) continue;

    let score = 0;
    for (const row of rows) {
      const err = Math.abs(row[1] - A * row[0] - B * row[2]);
      if (err < eps) score += row[3] * (1 - (0.5 * err) / eps);
    }
    if (score > bestScore) {
      bestScore = score;
      best = [A, B];
    }
  }
  if (!best) return null;

  let [A, B] = best;
  let inlierCount = 0;
  let totalWeight = 0;
  let rmsSum = 0;
  let det = 0;

  for (let iter = 0; iter < 2; iter++) {
    let aa = 0;
    let ab = 0;
    let bb = 0;
    let au = 0;
    let bu = 0;
    inlierCount = 0;
    totalWeight = 0;
    rmsSum = 0;

    for (const row of rows) {
      const residual = row[1] - A * row[0] - B * row[2];
      if (Math.abs(residual) > eps) continue;
      const w = row[3];
      aa += w * row[0] * row[0];
      ab += w * row[0] * row[2];
      bb += w * row[2] * row[2];
      au += w * row[0] * row[1];
      bu += w * row[2] * row[1];
      inlierCount++;
      totalWeight += w;
      rmsSum += w * residual * residual;
    }

    det = aa * bb - ab * ab;
    if (inlierCount < 3 || det < 0.00001 || det / (aa * bb) < 0.002) return null;
    A = (au * bb - bu * ab) / det;
    B = (bu * aa - au * ab) / det;
  }

  if (inlierCount < 3 || Math.abs(A * B) < 0.0001) return null;
  const cosAngle = (1 - A * A - B * B) / (2 * A * B);
  if (cosAngle > 1.015 || cosAngle < -1.015) return null;

  const d0 = Math.acos(clamp(cosAngle, -1, 1));
  const candidates = [d0, TAU - d0];
  const allWeight = rows.reduce((sum, row) => sum + row[3], 0);

  for (const totalDelta of candidates) {
    let deltaAB = Math.atan2(B * Math.sin(totalDelta), A + B * Math.cos(totalDelta));
    if (deltaAB < 0) deltaAB += TAU;
    const deltaBC = totalDelta - deltaAB;

    if (
      deltaAB > 0.012 &&
      deltaBC > 0.012 &&
      deltaAB < Math.PI - 0.012 &&
      deltaBC < Math.PI - 0.012
    ) {
      const support = totalWeight / allWeight;
      if (support < 0.46) continue;
      const weight =
        (Math.min(totalWeight, 100) * support * Math.min(1, Math.sin(totalDelta / 2) * 3)) /
        (1 + (Math.sqrt(rmsSum / totalWeight) / eps) * 3);
      return [deltaAB, deltaBC, weight];
    }
  }
  return null;
}

export function fitFrameAngle(
  optics: OpticsParams,
  rows: readonly AngleFitRow[],
): { angle: number; rms: number } | null {
  let aa = 0;
  let ab = 0;
  let bb = 0;
  let au = 0;
  let bu = 0;

  for (const [p, q, w] of rows) {
    const a = p[0];
    const b = -p[2];
    aa += w * a * a;
    ab += w * a * b;
    bb += w * b * b;
    au += w * a * q[0];
    bu += w * b * q[0];
  }

  const det = aa * bb - ab * ab;
  if (det < 0.0001 || det / (aa * bb) < 0.002) return null;

  const cos = (au * bb - bu * ab) / det;
  const sin = (bu * aa - au * ab) / det;
  if (Math.hypot(cos, sin) < 0.5) return null;

  let angle = Math.atan2(sin, cos);
  for (let iter = 0; iter < 10; iter++) {
    let num = 0;
    let den = 0;
    for (const [p, q, baseWeight] of rows) {
      const pred = projectPoint(optics, p, angle);
      const [du, dv] = projectPointDerivative(optics, p, angle);
      const ru = q[0] - pred[0];
      const rv = q[1] - pred[1];
      const w = baseWeight * Math.min(1, 0.02 / Math.max(Math.hypot(ru, rv), 1e-8));
      if (!isFiniteNumber(ru + rv + du + dv)) continue;
      num += w * (du * ru + dv * rv);
      den += w * (du * du + dv * dv);
    }
    if (den) angle += clamp(num / den, -0.2, 0.2);
  }

  const errors = rows
    .map(([p, q]) => norm2(sub2(projectPoint(optics, p, angle), q)))
    .sort((a, b) => a - b);
  return { angle, rms: errors[Math.floor(errors.length * 0.65)] };
}

export function solveCameraAngles(input: CameraSolveInput): CameraSolveOutput {
  const { frames, features, vertices, direction, loop, optics } = input;
  const frameCount = frames.length;
  if (!frameCount) {
    return { angles: [], qualities: [], errors: [] };
  }

  const tracks = collectSolveTracks(features, vertices);
  const byFrame: Map<number, Vec2>[] = Array.from({ length: frameCount }, () => new Map());
  tracks.forEach((track, trackIndex) => {
    for (const [idxStr, obs] of Object.entries(track.o)) {
      const frameIndex = Number(idxStr);
      if (byFrame[frameIndex]) byFrame[frameIndex].set(trackIndex, obs);
    }
  });

  const links: TripleLink[] = [];
  const adjacency: TripleLink[][] = Array.from({ length: frameCount }, () => []);
  const seenTriples = new Set<string>();
  const eps = 0.014;

  const addLink = (a: number, b: number, d: number, w: number): void => {
    if (!(w > 0)) return;
    const edge: TripleLink = { a, b, d, w };
    links.push(edge);
    adjacency[a].push(edge);
    adjacency[b].push(edge);
  };

  const testTriple = (rawA: number, rawB: number, rawC: number): void => {
    if (rawA >= rawB || rawB >= rawC || rawC - rawA >= frameCount) return;
    let a = rawA;
    let b = rawB;
    let c = rawC;
    if (a < 0 || c >= frameCount) {
      if (!loop) return;
      a = (a + frameCount) % frameCount;
      b = (b + frameCount) % frameCount;
      c = (c + frameCount) % frameCount;
    }

    const key = `${a},${b},${c}`;
    if (seenTriples.has(key)) return;
    seenTriples.add(key);

    const rows: TripleRow[] = [];
    const maxVerticalDrift = 0.055 + optics.perspective * 0.3;

    for (const [trackIndex, p] of byFrame[b]) {
      const q = byFrame[a].get(trackIndex);
      const r = byFrame[c].get(trackIndex);
      if (!q || !r) continue;
      if (Math.max(Math.abs(q[1] - p[1]), Math.abs(r[1] - p[1])) > maxVerticalDrift) continue;

      const track = tracks[trackIndex];
      if (Math.max(q[0], p[0], r[0]) - Math.min(q[0], p[0], r[0]) < 0.012 && track.w === 1) {
        continue;
      }
      rows.push([q[0], p[0], r[0], track.w]);
    }

    const estimated = estimateTripleAngles(rows, eps);
    if (estimated) {
      const [deltaAB, deltaBC, w] = estimated;
      addLink(a, b, deltaAB, w * 0.8);
      addLink(b, c, deltaBC, w * 0.8);
      addLink(a, c, deltaAB + deltaBC, w);
    }
  };

  const gaps = [
    ...new Set(
      [
        1,
        2,
        3,
        5,
        Math.round(frameCount / 18),
        Math.round(frameCount / 12),
        Math.round(frameCount / 9),
        Math.round(frameCount / 6),
        Math.round(frameCount / 4),
      ].filter((d) => d > 0 && d < frameCount),
    ),
  ];

  for (let i = 0; i < frameCount; i++) {
    for (const gap of gaps) {
      testTriple(i - gap, i, i + gap);
      testTriple(i, i + 1, i + gap);
      testTriple(i - gap, i - 1, i);
    }
  }

  // Manual observations may be sparse and deliberately far apart.
  const manualFrames = [
    ...new Set(vertices.flatMap((v) => Object.keys(v.obs).map(Number))),
  ].sort((a, b) => a - b);

  for (let a = 0; a < manualFrames.length; a++) {
    for (let b = a + 1; b < manualFrames.length; b++) {
      for (let c = b + 1; c < manualFrames.length; c++) {
        if (manualFrames.length <= 24 || c - b <= 3 || b - a <= 3) {
          testTriple(manualFrames[a], manualFrames[b], manualFrames[c]);
        }
      }
    }
  }

  const angles: (number | null)[] = Array(frameCount).fill(null);
  const locked: boolean[] = Array(frameCount).fill(false);
  const confidence: number[] = Array(frameCount).fill(0);

  for (let i = 0; i < frameCount; i++) {
    const frame = frames[i];
    if (i === 0 || (frame.locked && isFiniteNumber(frame.angle))) {
      angles[i] = i === 0 ? 0 : frame.angle! * direction;
      locked[i] = true;
      confidence[i] = Infinity;
    }
  }

  // Highest-confidence connected observations seed the graph; disconnected components stay unknown.
  for (let step = 0; step < frameCount; step++) {
    let bestEdge: TripleLink | null = null;
    let bestScore = 0;
    for (const edge of links) {
      const angleA = angles[edge.a];
      const angleB = angles[edge.b];
      if ((angleA == null) === (angleB == null)) continue;
      if (edge.w > bestScore) {
        bestScore = edge.w;
        bestEdge = edge;
      }
    }
    if (!bestEdge) break;

    const unknownIndex = angles[bestEdge.a] == null ? bestEdge.a : bestEdge.b;
    angles[unknownIndex] =
      unknownIndex === bestEdge.a
        ? angles[bestEdge.b]! - bestEdge.d
        : angles[bestEdge.a]! + bestEdge.d;
    confidence[unknownIndex] = bestEdge.w;
  }

  // Robust pose-graph relaxation over relative angle links.
  for (let iter = 0; iter < 70; iter++) {
    for (let i = 1; i < frameCount; i++) {
      if (angles[i] == null || locked[i]) continue;
      let sum = 0;
      let weightSum = 0;
      for (const edge of adjacency[i]) {
        const j = edge.a === i ? edge.b : edge.a;
        const neighborAngle = angles[j];
        if (neighborAngle == null) continue;
        const target = neighborAngle + (edge.a === i ? -edge.d : edge.d);
        const residual = wrapAngle(target - angles[i]!);
        const w = edge.w * Math.min(1, 0.14 / Math.max(Math.abs(residual), 1e-6));
        sum += w * residual;
        weightSum += w;
      }
      if (weightSum) angles[i] = angles[i]! + (sum / weightSum) * 0.7;
    }
  }

  const reconstructTracks = (): (Vec3 | null)[] =>
    tracks.map((track) => {
      const entries: ObservationEntry[] = [];
      for (const [idxStr, obs] of Object.entries(track.o)) {
        const frameAngle = angles[Number(idxStr)];
        if (frameAngle != null) {
          entries.push([frameAngle, obs[0], obs[1], track.w]);
        }
      }
      return fitPoint(optics, entries);
    });

  // Register further frames directly against reconstructed tracks, with robust reprojection error.
  for (let pass = 0; pass < 4; pass++) {
    const points = reconstructTracks();
    let changed = false;

    for (let i = 1; i < frameCount; i++) {
      if (angles[i] != null) continue;
      const rows: AngleFitRow[] = [];
      for (const [trackIndex, obs] of byFrame[i]) {
        const pt = points[trackIndex];
        if (pt && (optics.perspective || Math.abs(pt[1] - optics.imageOffset - obs[1]) < 0.04)) {
          rows.push([pt, obs, tracks[trackIndex].w]);
        }
      }
      if (rows.length < 3) continue;

      const fit = fitFrameAngle(optics, rows);
      if (fit && fit.rms < 0.025) {
        angles[i] = fit.angle;
        confidence[i] = rows.length;
        changed = true;
      }
    }
    if (!changed) break;
  }

  // Joint robust refinement of the connected camera/shape problem. Locked cameras remain exact.
  for (let iter = 0; iter < 32; iter++) {
    const points = reconstructTracks();
    for (let i = 1; i < frameCount; i++) {
      const currentAngle = angles[i];
      if (currentAngle == null || locked[i]) continue;

      let num = 0;
      let den = 0;
      for (const [trackIndex, obs] of byFrame[i]) {
        const pt = points[trackIndex];
        if (!pt) continue;
        const pred = projectPoint(optics, pt, currentAngle);
        const [du, dv] = projectPointDerivative(optics, pt, currentAngle);
        const ru = obs[0] - pred[0];
        const rv = obs[1] - pred[1];
        const w = tracks[trackIndex].w * Math.min(1, 0.016 / Math.max(Math.hypot(ru, rv), 1e-6));
        if (!isFiniteNumber(ru + rv + du + dv)) continue;
        num += w * (du * ru + dv * rv);
        den += w * (du * du + dv * dv);
      }

      if (den > 0.001) {
        angles[i] = currentAngle + clamp(num / den, -0.07, 0.07) * 0.65;
      }
    }
  }

  const outAngles: (number | null)[] = Array(frameCount).fill(null);
  const outQualities: number[] = Array(frameCount).fill(0);
  for (let i = 0; i < frameCount; i++) {
    if (i === 0) {
      outAngles[0] = 0;
      outQualities[0] = confidence[0];
    } else {
      const angle = angles[i] == null ? null : wrapAngle(angles[i]! * direction);
      outAngles[i] = angle;
      outQualities[i] = angle == null ? 0 : confidence[i];
    }
  }

  const fitted = reconstructTracks();
  const outErrors: (number | null)[] = Array(frameCount).fill(null);
  for (let i = 0; i < frameCount; i++) {
    const angle = angles[i];
    const frameErrors: number[] = [];
    if (angle != null) {
      for (const [trackIndex, obs] of byFrame[i]) {
        const pt = fitted[trackIndex];
        if (!pt) continue;
        const projected = projectPoint(optics, pt, angle);
        frameErrors.push(Math.hypot(obs[0] - projected[0], obs[1] - projected[1]));
      }
    }
    frameErrors.sort((a, b) => a - b);
    outErrors[i] = frameErrors.length ? frameErrors[Math.floor(frameErrors.length / 2)] : null;
  }

  return { angles: outAngles, qualities: outQualities, errors: outErrors };
}

export function computeFrameReprojectionErrors(
  optics: OpticsParams,
  frames: readonly Pick<Frame, 'angle'>[],
  features: readonly FeatureTrack[],
  vertices: readonly Vertex[],
): (number | null)[] {
  const tracks = collectSolveTracks(features, vertices);
  const perFrameErrors: number[][] = frames.map(() => []);

  for (const track of tracks) {
    const entries: ObservationEntry[] = [];
    for (const [idxStr, obs] of Object.entries(track.o)) {
      const frame = frames[Number(idxStr)];
      if (frame && isFiniteNumber(frame.angle)) {
        entries.push([frame.angle!, obs[0], obs[1], track.w]);
      }
    }
    const xyz = fitPoint(optics, entries);
    if (!xyz) continue;

    for (const [idxStr, obs] of Object.entries(track.o)) {
      const frameIndex = Number(idxStr);
      const frame = frames[frameIndex];
      if (!frame || !isFiniteNumber(frame.angle)) continue;
      const err = norm2(sub2(projectPoint(optics, xyz, frame.angle!), obs));
      if (isFiniteNumber(err)) perFrameErrors[frameIndex].push(err);
    }
  }

  return perFrameErrors.map((errors) => {
    errors.sort((a, b) => a - b);
    return errors.length ? errors[errors.length >> 1] : null;
  });
}
